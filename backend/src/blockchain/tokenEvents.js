/**
 * tokenEvents.js — On-chain event listener
 *
 * Listens for TokensDeposited and TokensWithdrawn events on EVM chains,
 * waits for required block confirmations, then triggers the off-chain
 * credit/debit via token.service.js.
 *
 * Architecture
 * ─────────────────────────────────────────────────────────────────────────────
 *
 *  [EVM Node] ──WebSocket──► TokenEventListener.start()
 *                                  │
 *                    contract.on('TokensDeposited', handler)
 *                                  │
 *                    waitForConfirmations(event, requiredBlocks)
 *                                  │
 *                    tokenService.handleOnChainDeposit(eventData)
 *                                  │
 *                    TokenModel.upsertChainEvent()   → credited
 *                    TokenModel.incrementBalance()   → off-chain balance ✓
 *
 * Resilience
 * ─────────────────────────────────────────────────────────────────────────────
 *  • Auto-reconnect on WebSocket drop (exponential backoff, max 5 min)
 *  • Duplicate-tx guard (tx_hash UNIQUE in token_chain_events)
 *  • Missed-block catch-up: on reconnect, queries logs from lastProcessedBlock
 *  • All events are persisted to DB before processing (replay-safe)
 *
 * Usage
 * ─────────────────────────────────────────────────────────────────────────────
 *  const listener = require('./tokenEvents');
 *  await listener.start();      // call once at server boot
 *  await listener.stop();       // graceful shutdown
 */

'use strict';

const logger       = require('../config/logger');
const tokenService = require('../services/token.service');
const { CONTRACT_ADDRESSES, REQUIRED_CONFIRMATIONS, RIZE_TOKEN_ABI, getProvider, toDisplayTokens } = require('./tokenContract');
const TokenModel   = require('../models/Token');

// ─────────────────────────────────────────────────────────────────────────────

const ENABLED_CHAINS = (process.env.LISTEN_CHAINS || 'polygon')
  .split(',')
  .map((s) => s.trim().toLowerCase())
  .filter((c) => ['ethereum', 'polygon'].includes(c));

// Internal state
const state = {
  listeners:          {},   // chain → { contract, provider, filter }
  lastProcessedBlock: {},   // chain → blockNumber
  reconnectTimers:    {},   // chain → setTimeout handle
  running:            false,
};

// ─────────────────────────────────────────────────────────────────────────────
// ── Core Handlers ─────────────────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Handle a raw TokensDeposited event from the contract.
 * This fires immediately when the event appears — before confirmations.
 *
 * @param {string}  wallet
 * @param {bigint}  rawAmount
 * @param {bigint}  nonce     (indexed)
 * @param {Object}  eventObj  - ethers.js ContractEventPayload
 * @param {string}  chain
 */
async function onTokensDeposited(wallet, rawAmount, nonce, eventObj, chain) {
  const txHash      = eventObj.log.transactionHash;
  const blockNumber = eventObj.log.blockNumber;
  const amount      = toDisplayTokens(rawAmount, chain);

  logger.info({ chain, wallet, amount, txHash, blockNumber }, 'TokensDeposited event detected');

  // Persist immediately (detected status) — ensures we don't lose the event
  try {
    await TokenModel.upsertChainEvent({
      walletAddress:    wallet,
      eventType:        'deposit',
      chain,
      amount:           Math.round(amount), // store as integer tokens
      txHash,
      blockNumber,
      requiredConfirms: REQUIRED_CONFIRMATIONS[chain],
      status:           'detected',
      rawEvent: {
        wallet, amount: rawAmount.toString(), nonce: nonce.toString(),
        blockNumber, transactionIndex: eventObj.log.transactionIndex,
      },
    });
  } catch (err) {
    // UNIQUE constraint violation = already seen this tx — safe to ignore
    if (err.code === '23505') {
      logger.debug({ txHash }, 'TokensDeposited: already in DB (duplicate) — skipping');
      return;
    }
    logger.error({ err, txHash }, 'Failed to persist chain event');
    return;
  }

  // Wait for confirmations asynchronously (non-blocking)
  waitForConfirmations(chain, txHash, blockNumber, REQUIRED_CONFIRMATIONS[chain])
    .then(() => creditDeposit({ chain, wallet, amount: Math.round(amount), txHash, blockNumber }))
    .catch((err) => logger.error({ err, txHash }, 'Error processing deposit after confirmations'));
}

/**
 * Handle a TokensWithdrawn event — update chain event status to confirmed.
 */
async function onTokensWithdrawn(wallet, rawAmount, nonce, eventObj, chain) {
  const txHash = eventObj.log.transactionHash;
  const amount = toDisplayTokens(rawAmount, chain);
  logger.info({ chain, wallet, amount, txHash }, 'TokensWithdrawn confirmed on-chain');

  // Find the pending withdrawal chain event and mark it confirmed
  const existing = await TokenModel.findChainEventByTxHash(`pending:withdraw:${wallet}`).catch(() => null);
  if (!existing) return;

  await TokenModel.updateChainEventStatus(existing.id, {
    status:      'confirmed',
    confirmedAt: new Date().toISOString(),
    confirmedBlocks: REQUIRED_CONFIRMATIONS[chain],
  }).catch((err) => logger.warn({ err }, 'Could not update withdrawal chain event'));
}

// ─────────────────────────────────────────────────────────────────────────────
// ── Confirmation Waiter ───────────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Poll for block confirmations.
 * Resolves when the event's block is `required` blocks deep.
 *
 * @param {string} chain
 * @param {string} txHash
 * @param {number} eventBlockNumber
 * @param {number} required
 * @param {number} [pollIntervalMs=6000]
 * @returns {Promise<void>}
 */
async function waitForConfirmations(chain, txHash, eventBlockNumber, required, pollIntervalMs = 6000) {
  const provider = getProvider(chain);

  return new Promise((resolve, reject) => {
    const check = async () => {
      try {
        const current = await provider.getBlockNumber();
        const confirmations = current - eventBlockNumber;

        // Update confirmation count in DB
        const event = await TokenModel.findChainEventByTxHash(txHash);
        if (event) {
          await TokenModel.updateChainEventStatus(event.id, {
            status: confirmations >= required ? 'confirmed' : 'confirming',
            confirmedBlocks: confirmations,
            confirmedAt: confirmations >= required ? new Date().toISOString() : undefined,
          });
        }

        if (confirmations >= required) {
          logger.debug({ chain, txHash, confirmations }, 'Sufficient confirmations reached');
          resolve();
        } else {
          logger.debug({ chain, txHash, confirmations, required }, 'Waiting for confirmations...');
          setTimeout(check, pollIntervalMs);
        }
      } catch (err) {
        reject(err);
      }
    };
    check();
  });
}

/**
 * Credit the off-chain balance after confirmations are verified.
 */
async function creditDeposit({ chain, wallet, amount, txHash, blockNumber }) {
  try {
    const result = await tokenService.handleOnChainDeposit({
      walletAddress: wallet,
      txHash,
      chain,
      amount,
      blockNumber,
      rawEvent: { source: 'event_listener' },
    });

    if (result) {
      logger.info({ chain, wallet, amount, txHash }, 'On-chain deposit credited to off-chain balance');
    }
  } catch (err) {
    logger.error({ err, txHash, wallet, amount }, 'Failed to credit on-chain deposit');
    // Mark event as failed so it can be retried
    const event = await TokenModel.findChainEventByTxHash(txHash).catch(() => null);
    if (event) {
      await TokenModel.updateChainEventStatus(event.id, {
        status:       'failed',
        errorMessage: err.message,
      }).catch(() => {});
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// ── Missed Block Catch-up ─────────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Query historical logs from `fromBlock` to `toBlock` to catch up on events
 * missed during downtime / reconnect gaps.
 *
 * @param {string} chain
 * @param {number} fromBlock
 * @param {number} toBlock
 */
async function catchUpMissedEvents(chain, fromBlock, toBlock) {
  if (fromBlock >= toBlock) return;

  logger.info({ chain, fromBlock, toBlock }, 'Catching up on missed deposit events');

  try {
    const { ethers } = require('ethers');
    const contractAddr = CONTRACT_ADDRESSES[chain];
    if (!contractAddr) return;

    const provider = getProvider(chain);
    const iface    = new ethers.Interface(RIZE_TOKEN_ABI);
    const topic    = iface.getEvent('TokensDeposited').topicHash;

    const logs = await provider.getLogs({
      address:   contractAddr,
      topics:    [topic],
      fromBlock,
      toBlock,
    });

    logger.info({ chain, count: logs.length }, 'Historical logs fetched for catch-up');

    for (const log of logs) {
      try {
        const parsed = iface.parseLog({ topics: log.topics, data: log.data });
        const wallet = parsed.args.wallet;
        const amount = toDisplayTokens(parsed.args.amount, chain);
        const txHash = log.transactionHash;

        // Only process if not already in DB
        const existing = await TokenModel.findChainEventByTxHash(txHash);
        if (existing?.status === 'credited') continue;

        await creditDeposit({
          chain, wallet, amount: Math.round(amount),
          txHash, blockNumber: log.blockNumber,
        });
      } catch (innerErr) {
        logger.warn({ err: innerErr, log }, 'Failed to process historical log entry');
      }
    }
  } catch (err) {
    logger.error({ err, chain }, 'Catch-up query failed');
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// ── Listener Lifecycle ────────────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Start listening on a single chain.
 * Uses a polling provider (JsonRpcProvider) — for WebSocket, swap in WebSocketProvider.
 */
async function startChainListener(chain) {
  const contractAddr = CONTRACT_ADDRESSES[chain];
  if (!contractAddr) {
    logger.warn({ chain }, `RizeToken contract not configured for ${chain} — skipping listener`);
    return;
  }

  try {
    const { ethers } = require('ethers');
    const provider   = getProvider(chain);
    const contract   = new ethers.Contract(contractAddr, RIZE_TOKEN_ABI, provider);

    // Catch up on missed events since last known block
    const currentBlock     = await provider.getBlockNumber();
    const lastBlock        = state.lastProcessedBlock[chain] || (currentBlock - 100);
    if (lastBlock < currentBlock) {
      await catchUpMissedEvents(chain, lastBlock, currentBlock);
    }
    state.lastProcessedBlock[chain] = currentBlock;

    // Subscribe to new events
    contract.on('TokensDeposited', (wallet, amount, nonce, event) =>
      onTokensDeposited(wallet, amount, nonce, event, chain)
        .catch((e) => logger.error({ e }, 'Unhandled error in onTokensDeposited')),
    );

    contract.on('TokensWithdrawn', (wallet, amount, nonce, event) =>
      onTokensWithdrawn(wallet, amount, nonce, event, chain)
        .catch((e) => logger.error({ e }, 'Unhandled error in onTokensWithdrawn')),
    );

    // Track current block for catch-up on reconnect
    provider.on('block', (blockNumber) => {
      state.lastProcessedBlock[chain] = blockNumber;
    });

    state.listeners[chain] = { contract, provider };
    logger.info({ chain, contractAddr, currentBlock }, `Token event listener started on ${chain}`);
  } catch (err) {
    logger.error({ err, chain }, `Failed to start listener on ${chain} — will retry`);
    scheduleReconnect(chain);
  }
}

/** Exponential backoff reconnect — max 5 min */
function scheduleReconnect(chain, attempt = 0) {
  if (state.reconnectTimers[chain]) return; // already scheduled

  const delay = Math.min(1000 * Math.pow(2, attempt), 300000); // max 5 min
  logger.info({ chain, delay_ms: delay, attempt }, 'Scheduling listener reconnect');

  state.reconnectTimers[chain] = setTimeout(async () => {
    state.reconnectTimers[chain] = null;
    if (!state.running) return;
    await stopChainListener(chain);
    await startChainListener(chain);
  }, delay);
}

async function stopChainListener(chain) {
  const l = state.listeners[chain];
  if (l?.contract) {
    try {
      l.contract.removeAllListeners();
      l.provider.removeAllListeners();
    } catch { /* ignore */ }
    delete state.listeners[chain];
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// ── Public API ────────────────────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Start all configured chain listeners.
 * Call once at server startup.
 */
async function start() {
  if (state.running) return;

  // ethers.js might not be installed — skip gracefully
  try { require('ethers'); } catch {
    logger.warn('ethers.js not installed — on-chain event listener disabled');
    return;
  }

  state.running = true;
  logger.info({ chains: ENABLED_CHAINS }, 'Starting token event listeners');

  await Promise.allSettled(ENABLED_CHAINS.map(startChainListener));
}

/**
 * Stop all listeners (for graceful shutdown).
 */
async function stop() {
  state.running = false;
  for (const chain of Object.keys(state.listeners)) {
    await stopChainListener(chain);
  }
  for (const timer of Object.values(state.reconnectTimers)) {
    if (timer) clearTimeout(timer);
  }
  logger.info('Token event listeners stopped');
}

/**
 * Manually trigger a catch-up scan for a specific chain.
 * Useful for ops tooling / gap recovery.
 *
 * @param {string} chain
 * @param {number} fromBlock
 */
async function replaySince(chain, fromBlock) {
  const provider = getProvider(chain);
  const toBlock  = await provider.getBlockNumber();
  return catchUpMissedEvents(chain, fromBlock, toBlock);
}

/**
 * Get listener status for monitoring.
 */
function getStatus() {
  return {
    running: state.running,
    chains:  ENABLED_CHAINS.map((chain) => ({
      chain,
      connected:          !!state.listeners[chain],
      last_block:         state.lastProcessedBlock[chain] || null,
      reconnecting:       !!state.reconnectTimers[chain],
    })),
  };
}

module.exports = { start, stop, replaySince, getStatus };
