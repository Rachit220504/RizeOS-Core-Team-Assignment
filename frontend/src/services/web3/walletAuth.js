/**
 * walletAuth.js — Unified Web3 Authentication Flow
 *
 * Orchestrates:
 *   1. Wallet connection     (MetaMask / Phantom)
 *   2. Nonce request         (backend)
 *   3. Message signing       (wallet)
 *   4. Signature verification (backend)
 *   5. JWT storage
 *   6. Wallet linking        (for existing email accounts)
 *
 * Security notes:
 *   - Nonce is single-use and expires in 5 minutes
 *   - Message contains domain + expiry (EIP-4361 inspired)
 *   - Tokens stored in memory + httpOnly cookie (via backend Set-Cookie)
 *   - access_token kept in memory only (never localStorage)
 */

import {
  connectMetaMask,
  signMessageEthereum,
  getConnectedAccounts,
  isMetaMaskInstalled,
} from './ethereum.js';

import {
  connectPhantom,
  signMessageSolana,
  isPhantomInstalled,
  getPhantomPublicKey,
} from './solana.js';

import authApi from '../../api/auth.api.js';

// ── Wallet types ──────────────────────────────────────────────────────────────
export const WALLET_TYPE = {
  METAMASK: 'metamask',
  PHANTOM:  'phantom',
};

export const CHAIN = {
  ETHEREUM: 'ethereum',
  SOLANA:   'solana',
};

// ── Chain associated with each wallet ────────────────────────────────────────
const WALLET_CHAIN_MAP = {
  [WALLET_TYPE.METAMASK]: CHAIN.ETHEREUM,
  [WALLET_TYPE.PHANTOM]:  CHAIN.SOLANA,
};

// ── Detection ─────────────────────────────────────────────────────────────────

/**
 * Returns which wallets are available in the browser.
 */
export function detectAvailableWallets() {
  return {
    [WALLET_TYPE.METAMASK]: isMetaMaskInstalled(),
    [WALLET_TYPE.PHANTOM]:  isPhantomInstalled(),
  };
}

// ── Full Auth Flow ─────────────────────────────────────────────────────────────

/**
 * Complete wallet sign-in flow for MetaMask or Phantom.
 *
 * Steps:
 *  1. Connect wallet → get address
 *  2. Fetch nonce message from backend
 *  3. User signs message in wallet UI
 *  4. POST signature to backend → receive JWT
 *
 * @param {WALLET_TYPE} walletType
 * @param {{ onStep?: (step: string) => void }} options
 * @returns {{ user, access_token, refresh_token, is_new_user }}
 */
export async function walletSignIn(walletType, { onStep } = {}) {
  const chain = WALLET_CHAIN_MAP[walletType];
  if (!chain) throw new Error(`Unknown wallet type: ${walletType}`);

  let address;

  // ── Step 1: Connect ──────────────────────────────────────────────────────
  onStep?.('connecting');

  if (walletType === WALLET_TYPE.METAMASK) {
    address = await connectMetaMask();
  } else if (walletType === WALLET_TYPE.PHANTOM) {
    address = await connectPhantom();
  }

  if (!address) throw { code: 'NO_ADDRESS', message: 'No wallet address obtained.' };

  // ── Step 2: Get nonce from backend ───────────────────────────────────────
  onStep?.('nonce');

  const { message } = await authApi.getNonce(address, chain);

  // ── Step 3: Sign the message in the wallet ───────────────────────────────
  onStep?.('signing');

  let signature;
  if (walletType === WALLET_TYPE.METAMASK) {
    signature = await signMessageEthereum(address, message);
  } else if (walletType === WALLET_TYPE.PHANTOM) {
    signature = await signMessageSolana(message);
  }

  // ── Step 4: Verify + issue JWT ───────────────────────────────────────────
  onStep?.('verifying');

  const result = await authApi.walletLogin({ wallet_address: address, signature, chain });

  onStep?.('done');
  return result;
}

/**
 * Link a new wallet to an already-authenticated account.
 *
 * The user must be logged in (access_token required).
 * Flow: connect wallet → get link-nonce → sign → verify link
 *
 * @param {WALLET_TYPE} walletType
 * @param {{ onStep?: (step: string) => void }} options
 */
export async function linkWalletToAccount(walletType, { onStep } = {}) {
  const chain = WALLET_CHAIN_MAP[walletType];
  let address;

  onStep?.('connecting');

  if (walletType === WALLET_TYPE.METAMASK) {
    address = await connectMetaMask();
  } else if (walletType === WALLET_TYPE.PHANTOM) {
    address = await connectPhantom();
  }

  if (!address) throw { code: 'NO_ADDRESS', message: 'No wallet address obtained.' };

  onStep?.('nonce');
  const { message } = await authApi.getLinkNonce(address, chain);

  onStep?.('signing');
  let signature;
  if (walletType === WALLET_TYPE.METAMASK) {
    signature = await signMessageEthereum(address, message);
  } else {
    signature = await signMessageSolana(message);
  }

  onStep?.('verifying');
  const wallet = await authApi.linkWallet({ wallet_address: address, signature, chain });

  onStep?.('done');
  return wallet;
}

/**
 * Silently restore a wallet connection on page load (no prompt).
 * Returns the address if previously connected, or null.
 */
export async function restoreWalletConnection(walletType) {
  try {
    if (walletType === WALLET_TYPE.METAMASK) {
      const accounts = await getConnectedAccounts();
      return accounts[0] || null;
    } else if (walletType === WALLET_TYPE.PHANTOM) {
      // onlyIfTrusted = true means no prompt
      const address = await connectPhantom({ silent: true });
      return address;
    }
  } catch {
    return null;
  }
  return null;
}
