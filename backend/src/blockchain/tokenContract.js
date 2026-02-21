/**
 * tokenContract.js — Smart contract interaction layer
 *
 * Provides a clean abstraction over EVM (Ethereum/Polygon) and Solana
 * on-chain contract calls WITHOUT deploying anything.
 *
 * This module:
 *  1. Defines the RizeToken ABI (ERC-20 + deposit/withdraw extensions)
 *  2. Builds ethers.js Contract instances on demand (read-only + read-write)
 *  3. Exposes call-data builders for unsigned transactions (frontend signs)
 *  4. Provides balance readers for wallet verification
 *  5. Defines Solana program interface via @solana/web3.js
 *
 * ON-CHAIN / OFF-CHAIN SEPARATION CONTRACT
 * ─────────────────────────────────────────────────────────────────────────────
 *
 *  Layer        │ Auth          │ Storage      │ Speed   │ Examples
 *  ─────────────┼───────────────┼──────────────┼─────────┼──────────────────────
 *  Off-chain    │ JWT / session │ PostgreSQL   │ ~1 ms   │ AI spend, boost, views
 *  Bridge       │ Wallet sig    │ Postgres+EVM │ seconds │ Deposit, Withdrawal
 *  On-chain     │ Smart contract│ EVM / Solana │ ~15 s   │ Token purchase, NFT mint
 *
 *  Rule 1: AI feature tokens are ALWAYS deducted off-chain (speed + UX).
 *  Rule 2: On-chain events are the sole source of truth for fiat-equivalent value.
 *  Rule 3: The bridge is unidirectional until proven in production:
 *    Deposit:    on-chain → off-chain   (event → credit)
 *    Withdrawal: off-chain → on-chain   (debit → queue → on-chain transfer)
 *  Rule 4: Off-chain balance can never exceed on-chain deposits + fiat purchases.
 *  Rule 5: Smart contract does NOT know about products or pricing — that is service logic.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 */

'use strict';

const logger = require('../config/logger');
const { AppError } = require('../utils/AppError');

// Lazy-loaded heavy dependencies (not required at startup)
let ethers, Connection, PublicKey, TOKEN_PROGRAM_ID;

function getEthers() {
  if (!ethers) {
    try { ethers = require('ethers'); }
    catch { throw new AppError('ethers.js not installed — run: npm i ethers', 500, 'MISSING_DEP'); }
  }
  return ethers;
}

function getSolanaWeb3() {
  if (!Connection) {
    try {
      const web3 = require('@solana/web3.js');
      Connection  = web3.Connection;
      PublicKey   = web3.PublicKey;
    } catch { throw new AppError('@solana/web3.js not installed', 500, 'MISSING_DEP'); }
  }
  return { Connection, PublicKey };
}

// ─────────────────────────────────────────────────────────────────────────────
// ── Contract Configuration ────────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────────────────────────

/**
 * RizeToken contract addresses per chain.
 * Set via environment variables — no addresses are hardcoded for production.
 */
const CONTRACT_ADDRESSES = {
  ethereum: process.env.RIZE_TOKEN_ADDR_ETHEREUM     || null,
  polygon:  process.env.RIZE_TOKEN_ADDR_POLYGON      || null,
  solana:   process.env.RIZE_TOKEN_ADDR_SOLANA        || null,
};

/**
 * RPC endpoints per chain.
 */
const RPC_URLS = {
  ethereum: process.env.ETH_RPC_URL  || 'https://mainnet.infura.io/v3/YOUR_KEY',
  polygon:  process.env.POLY_RPC_URL || 'https://polygon-rpc.com',
  solana:   process.env.SOL_RPC_URL  || 'https://api.mainnet-beta.solana.com',
};

/**
 * Minimum on-chain confirmations required before crediting off-chain balance.
 * Higher = more secure; lower = faster UX.
 */
const REQUIRED_CONFIRMATIONS = {
  ethereum: 12,
  polygon:  64,
  solana:   32,    // "slots" (Solana uses slots, not blocks)
};

// ─────────────────────────────────────────────────────────────────────────────
// ── RizeToken ABI ─────────────────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Minimal ABI for the RizeToken ERC-20 contract with deposit/withdraw extensions.
 *
 * This ABI describes the contract interface — the contract itself would need to be
 * deployed separately. The backend only interacts with these function signatures.
 *
 * RizeToken inherits standard ERC-20 and adds:
 *  - depositTokens(uint256 amount)             — locks ERC-20 to bridge off-chain
 *  - withdrawTokens(uint256 amount, bytes sig) — backend-signed permit to withdraw
 *  - balanceOfOffChain(address)                — VIEW: reads off-chain balance from oracle
 *  - Events: TokensDeposited, TokensWithdrawn, PlatformSpend
 */
const RIZE_TOKEN_ABI = [
  // ── ERC-20 standard ──
  'function name() view returns (string)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function totalSupply() view returns (uint256)',
  'function balanceOf(address owner) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function transfer(address to, uint256 amount) returns (bool)',
  'function approve(address spender, uint256 amount) returns (bool)',
  'function transferFrom(address from, address to, uint256 amount) returns (bool)',

  // ── ERC-20 Permit (EIP-2612 — gasless approvals) ──
  'function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s)',
  'function nonces(address owner) view returns (uint256)',
  'function DOMAIN_SEPARATOR() view returns (bytes32)',

  // ── Bridge: Deposit (user locks on-chain → credited off-chain) ──
  'function depositTokens(uint256 amount) returns (bool)',

  // ── Bridge: Withdraw (backend signs permit; user submits to unlock) ──
  //  withdrawTokens(uint256 amount, uint256 nonce, uint256 deadline, bytes calldata backendSig)
  'function withdrawTokens(uint256 amount, uint256 nonce, uint256 deadline, bytes calldata backendSig)',

  // ── Platform ──
  'function platformAddress() view returns (address)',
  'function bridgeNonce(address wallet) view returns (uint256)',   // per-wallet nonce for withdrawals

  // ── Events ──
  'event Transfer(address indexed from, address indexed to, uint256 value)',
  'event Approval(address indexed owner, address indexed spender, uint256 value)',
  'event TokensDeposited(address indexed wallet, uint256 amount, uint256 indexed nonce)',
  'event TokensWithdrawn(address indexed wallet, uint256 amount, uint256 indexed nonce)',
  'event PlatformSpend(address indexed wallet, string indexed productId, uint256 amount)',
];

// ─────────────────────────────────────────────────────────────────────────────
// ── EVM Provider / Contract Factory ──────────────────────────────────────────
// ─────────────────────────────────────────────────────────────────────────────

// Provider cache — one per chain to avoid creating a new WebSocketProvider per call
const _providerCache = {};

/**
 * Get (or create) a read-only ethers.js provider for a chain.
 *
 * @param {'ethereum'|'polygon'} chain
 * @returns {ethers.JsonRpcProvider}
 */
function getProvider(chain) {
  if (!_providerCache[chain]) {
    const { ethers: e } = { ethers: getEthers() };
    _providerCache[chain] = new e.JsonRpcProvider(RPC_URLS[chain]);
  }
  return _providerCache[chain];
}

/**
 * Return a read-only Contract instance for a chain.
 *
 * @param {'ethereum'|'polygon'} chain
 */
function getReadContract(chain) {
  const e = getEthers();
  const addr = CONTRACT_ADDRESSES[chain];
  if (!addr) throw new AppError(`RizeToken contract address not set for ${chain}`, 503, 'CONTRACT_NOT_CONFIGURED');
  return new e.Contract(addr, RIZE_TOKEN_ABI, getProvider(chain));
}

/**
 * Return a read-write Contract instance using a backend signer (for signing permit messages only — never holding funds).
 * The private key should be a hot-wallet used solely for signing withdrawal permits.
 */
function getSignerContract(chain) {
  const e = getEthers();
  const addr = CONTRACT_ADDRESSES[chain];
  if (!addr) throw new AppError(`RizeToken contract address not set for ${chain}`, 503, 'CONTRACT_NOT_CONFIGURED');
  if (!process.env.BACKEND_SIGNER_PRIVATE_KEY) throw new AppError('BACKEND_SIGNER_PRIVATE_KEY not configured', 500, 'SIGNER_NOT_CONFIGURED');
  const signer = new e.Wallet(process.env.BACKEND_SIGNER_PRIVATE_KEY, getProvider(chain));
  return new e.Contract(addr, RIZE_TOKEN_ABI, signer);
}

// ─────────────────────────────────────────────────────────────────────────────
// ── Balance Queries (read-only, no gas) ───────────────────────────────────────
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Get a wallet's on-chain RizeToken balance.
 *
 * @param {string} walletAddress
 * @param {'ethereum'|'polygon'} chain
 * @returns {Promise<{ raw: bigint, formatted: string, decimals: number }>}
 */
async function getOnChainBalance(walletAddress, chain = 'polygon') {
  const e        = getEthers();
  const contract = getReadContract(chain);
  const [raw, decimals] = await Promise.all([
    contract.balanceOf(walletAddress),
    contract.decimals(),
  ]);
  return {
    raw,
    formatted: e.formatUnits(raw, decimals),
    decimals:  Number(decimals),
    chain,
  };
}

/**
 * Get per-wallet bridge nonce (used when building withdrawal permit signatures).
 *
 * @param {string} walletAddress
 * @param {'ethereum'|'polygon'} chain
 * @returns {Promise<bigint>}
 */
async function getBridgeNonce(walletAddress, chain = 'polygon') {
  return getReadContract(chain).bridgeNonce(walletAddress);
}

// ─────────────────────────────────────────────────────────────────────────────
// ── Call-data Builders (frontend signs & submits) ─────────────────────────────
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Build an unsigned transaction for depositTokens(amount).
 * The frontend (MetaMask / WalletConnect) sends this via eth_sendTransaction.
 *
 * Flow:
 *  1. Frontend calls approve(contractAddress, amount) first
 *  2. Frontend calls depositTokens(amount) — this calldata
 *  3. Contract emits TokensDeposited
 *  4. Backend event listener detects → credits off-chain balance
 *
 * @param {string} fromAddress
 * @param {number|bigint} amount        - token units (will be scaled by decimals)
 * @param {'ethereum'|'polygon'} chain
 * @returns {Promise<{ to: string, data: string, value: string, chainId: number }>}
 */
async function prepareDepositCalldata(fromAddress, amount, chain = 'polygon') {
  const e        = getEthers();
  const contract = getReadContract(chain);
  const decimals = await contract.decimals();
  const scaled   = e.parseUnits(String(amount), decimals);

  const data = contract.interface.encodeFunctionData('depositTokens', [scaled]);
  const network = await getProvider(chain).getNetwork();

  return {
    from:    fromAddress,
    to:      CONTRACT_ADDRESSES[chain],
    data,
    value:   '0x0',
    chainId: Number(network.chainId),
    // Estimated gas — frontend should override with eth_estimateGas
    gasLimit: '0x30D40', // 200000
  };
}

/**
 * Build an unsigned approve() transaction.
 * Must be submitted BEFORE depositTokens if allowance is insufficient.
 *
 * @param {string} fromAddress
 * @param {number} amount
 * @param {'ethereum'|'polygon'} chain
 */
async function prepareApproveCalldata(fromAddress, amount, chain = 'polygon') {
  const e        = getEthers();
  const contract = getReadContract(chain);
  const decimals = await contract.decimals();
  const scaled   = e.parseUnits(String(amount), decimals);
  const data     = contract.interface.encodeFunctionData('approve', [CONTRACT_ADDRESSES[chain], scaled]);
  const network  = await getProvider(chain).getNetwork();

  return {
    from:    fromAddress,
    to:      CONTRACT_ADDRESSES[chain],
    data,
    value:   '0x0',
    chainId: Number(network.chainId),
    gasLimit: '0x186A0', // 100000
  };
}

/**
 * Build a withdrawal permit signature (backend signs, user submits).
 *
 * Flow:
 *  1. User requests withdrawal through the API
 *  2. Backend debits off-chain balance + calls this function to produce a signature
 *  3. Backend returns { calldata, signature } to frontend
 *  4. Frontend submits withdrawTokens(amount, nonce, deadline, sig) on-chain
 *  5. Contract verifies backend signature, transfers tokens to user
 *
 * This design means:
 *  - Only users with a valid backend permit can call withdrawTokens
 *  - Backend controls the off-chain accounting; contract enforces token transfer
 *  - No backend private key is ever sent to the user; only the signature
 *
 * @param {string} walletAddress
 * @param {number} amount
 * @param {'ethereum'|'polygon'} chain
 * @returns {Promise<{ calldata: Object, withdrawal_sig: string, nonce: bigint, deadline: number }>}
 */
async function prepareWithdrawalCalldata(walletAddress, amount, chain = 'polygon') {
  const e        = getEthers();
  const contract = getSignerContract(chain);  // uses backend signer
  const decimals = await contract.decimals();
  const scaled   = e.parseUnits(String(amount), decimals);
  const nonce    = await getBridgeNonce(walletAddress, chain);
  const deadline = Math.floor(Date.now() / 1000) + 3600; // 1 hour window

  // EIP-712 typed data for the withdrawal permit
  const domain = {
    name:              'RizeToken',
    version:           '1',
    chainId:           Number((await getProvider(chain).getNetwork()).chainId),
    verifyingContract: CONTRACT_ADDRESSES[chain],
  };
  const types = {
    WithdrawalPermit: [
      { name: 'wallet',   type: 'address' },
      { name: 'amount',   type: 'uint256' },
      { name: 'nonce',    type: 'uint256' },
      { name: 'deadline', type: 'uint256' },
    ],
  };
  const value = { wallet: walletAddress, amount: scaled, nonce, deadline };

  // Backend signer signs the permit
  const signer = new e.Wallet(
    process.env.BACKEND_SIGNER_PRIVATE_KEY,
    getProvider(chain),
  );
  const withdrawal_sig = await signer.signTypedData(domain, types, value);

  const data = contract.interface.encodeFunctionData('withdrawTokens', [scaled, nonce, deadline, withdrawal_sig]);
  const network = await getProvider(chain).getNetwork();

  return {
    calldata: {
      from:    walletAddress,
      to:      CONTRACT_ADDRESSES[chain],
      data,
      value:   '0x0',
      chainId: Number(network.chainId),
      gasLimit: '0x30D40',
    },
    withdrawal_sig,
    nonce:    nonce.toString(),
    deadline,
    amount:   amount,
    chain,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// ── Transaction Verification ──────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Fetch a transaction receipt and verify it contains a TokensDeposited event
 * for the expected wallet and amount.
 *
 * Used by the event listener AND the REST verification endpoint as defense-in-depth.
 *
 * @param {string} txHash
 * @param {string} expectedWallet
 * @param {number} expectedAmount
 * @param {'ethereum'|'polygon'} chain
 * @returns {Promise<{ valid: boolean, amount: string, blockNumber: number } | null>}
 */
async function verifyDepositTransaction(txHash, expectedWallet, expectedAmount, chain = 'polygon') {
  const e        = getEthers();
  const provider = getProvider(chain);
  const contract = getReadContract(chain);

  const receipt = await provider.getTransactionReceipt(txHash);
  if (!receipt || receipt.status !== 1) return null; // failed tx

  const contractInterface = contract.interface;
  const depositTopic      = contractInterface.getEvent('TokensDeposited').topicHash;

  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== (CONTRACT_ADDRESSES[chain] || '').toLowerCase()) continue;
    if (log.topics[0] !== depositTopic) continue;

    try {
      const parsed = contractInterface.parseLog({ topics: log.topics, data: log.data });
      const logWallet = parsed.args.wallet?.toLowerCase();
      const logAmount = parsed.args.amount;
      const decimals = 18; // cached assumption; can call contract.decimals() if needed

      if (logWallet !== expectedWallet.toLowerCase()) continue;

      const formattedAmount = Number(e.formatUnits(logAmount, decimals));
      if (Math.abs(formattedAmount - expectedAmount) > 0.0001) continue;

      return {
        valid:       true,
        amount:      formattedAmount.toString(),
        raw_amount:  logAmount.toString(),
        block_number: receipt.blockNumber,
        tx_hash:     txHash,
      };
    } catch { continue; }
  }

  return null;
}

// ─────────────────────────────────────────────────────────────────────────────
// ── Solana Interface ──────────────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Get a wallet's SPL token balance on Solana.
 * Uses the Associated Token Account (ATA) pattern.
 *
 * @param {string} walletAddress  - base58 public key
 * @returns {Promise<{ amount: number, decimals: number }>}
 */
async function getSolanaTokenBalance(walletAddress) {
  const { Connection: Conn, PublicKey: PK } = getSolanaWeb3();
  const spl = require('@solana/spl-token');
  const connection = new Conn(RPC_URLS.solana, 'confirmed');
  const mintAddress = new PK(CONTRACT_ADDRESSES.solana);
  const owner       = new PK(walletAddress);

  const ata = await spl.getAssociatedTokenAddress(mintAddress, owner);
  try {
    const accountInfo = await spl.getAccount(connection, ata);
    return {
      amount:   Number(accountInfo.amount),
      decimals: 9,   // standard for Solana SPL
      ata:      ata.toBase58(),
    };
  } catch {
    return { amount: 0, decimals: 9, ata: ata.toBase58(), note: 'ata_not_initialized' };
  }
}

/**
 * Build a Solana deposit instruction payload (serialized for frontend signing).
 * Returns base64-encoded transaction for frontend to sign with Phantom.
 *
 * @param {string} fromWallet
 * @param {number} amount        - in smallest SPL units (e.g., lamport-equivalents)
 * @returns {Promise<{ transaction_b64: string, memo: string }>}
 */
async function prepareSolanaDepositTransaction(fromWallet, amount) {
  const { Connection: Conn, PublicKey: PK } = getSolanaWeb3();
  const spl = require('@solana/spl-token');
  const { Transaction, SystemProgram } = require('@solana/web3.js');

  const connection    = new Conn(RPC_URLS.solana, 'confirmed');
  const mintAddress   = new PK(CONTRACT_ADDRESSES.solana);
  const fromPK        = new PK(fromWallet);
  const depositorATA  = await spl.getAssociatedTokenAddress(mintAddress, fromPK);

  // Platform vault ATA
  const platformKey   = new PK(process.env.SOLANA_PLATFORM_WALLET || fromWallet);
  const platformATA   = await spl.getAssociatedTokenAddress(mintAddress, platformKey);

  const ix = spl.createTransferInstruction(
    depositorATA,
    platformATA,
    fromPK,
    BigInt(amount),
  );

  const { blockhash } = await connection.getLatestBlockhash();
  const tx = new Transaction({ recentBlockhash: blockhash, feePayer: fromPK }).add(ix);

  return {
    transaction_b64: tx.serialize({ requireAllSignatures: false }).toString('base64'),
    memo: `rize:deposit:${amount}`,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// ── Utility ───────────────────────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Convert smallest on-chain unit (wei/lamports) to display tokens.
 * Assumes 18 decimals for EVM, 9 for Solana.
 *
 * @param {bigint|string} rawAmount
 * @param {'ethereum'|'polygon'|'solana'} chain
 * @returns {number}
 */
function toDisplayTokens(rawAmount, chain) {
  const decimals = chain === 'solana' ? 9 : 18;
  const e        = getEthers();
  return Number(e.formatUnits(BigInt(rawAmount), decimals));
}

/**
 * Convert display tokens to on-chain raw units.
 *
 * @param {number} displayAmount
 * @param {'ethereum'|'polygon'|'solana'} chain
 * @returns {bigint}
 */
function toRawTokens(displayAmount, chain) {
  const decimals = chain === 'solana' ? 9 : 18;
  const e        = getEthers();
  return e.parseUnits(String(displayAmount), decimals);
}

// ─────────────────────────────────────────────────────────────────────────────

module.exports = {
  // Constants
  CONTRACT_ADDRESSES,
  RPC_URLS,
  REQUIRED_CONFIRMATIONS,
  RIZE_TOKEN_ABI,

  // EVM balance queries
  getOnChainBalance,
  getBridgeNonce,

  // EVM call-data builders (unsigned — frontend signs)
  prepareApproveCalldata,
  prepareDepositCalldata,
  prepareWithdrawalCalldata,

  // EVM verification
  verifyDepositTransaction,

  // Solana
  getSolanaTokenBalance,
  prepareSolanaDepositTransaction,

  // Utilities
  toDisplayTokens,
  toRawTokens,
  getProvider,
  getReadContract,
};
