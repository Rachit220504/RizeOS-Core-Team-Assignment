/**
 * token.service.js — Payment abstraction layer
 *
 * All token economics flow through this service. Consumers (AI service,
 * job service, recruiter service) call spend() / reserve() without knowing
 * whether a user is on-chain, fiat-funded, or granted free credits.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 *  Core API
 * ─────────────────────────────────────────────────────────────────────────────
 *
 *  getBalance(userId)                         → { balance, reserved, available_balance, ... }
 *  getProductCost(productId, userTier)        → { cost, is_free }
 *  checkBalance(userId, amount)               → throws if insufficient
 *  spend(userId, productId, opts)             → { tx, new_balance }     — atomic debit
 *  reserve(userId, productId, opts)           → { reservation_id }      — optimistic lock
 *  commitReservation(reservationId)           → { tx, new_balance }     — settle reservation
 *  releaseReservation(reservationId)          → void                    — unlock funds
 *  credit(userId, amount, type, meta)         → { tx, new_balance }     — add tokens
 *  purchasePackage(userId, packageId, payment)→ { intent, client_secret }
 *  handleStripeWebhook(event)                 → void                    — idempotent
 *  handleOnChainDeposit(eventData)            → { tx }                  — on-chain bridge
 *  getTransactionHistory(userId, opts)        → tx[]
 *  getProducts(category)                      → product[]
 *  getPackages()                              → package[]
 *
 * ─────────────────────────────────────────────────────────────────────────────
 *  Free tier tracking
 * ─────────────────────────────────────────────────────────────────────────────
 *  Each product has a daily_free_uses count. These are tracked in Redis with
 *  a TTL key:   token:free:{userId}:{productId}:{YYYY-MM-DD}  → count
 *  When count < daily_free_uses, the spend is free (no token debit).
 */

'use strict';

const crypto  = require('crypto');
const logger  = require('../config/logger');
const { AppError } = require('../utils/AppError');
const TokenModel   = require('../models/Token');

// Optional dependencies — degrade gracefully if not configured
let stripe, redis;
try { stripe = require('stripe')(process.env.STRIPE_SECRET_KEY); } catch { logger.warn('Stripe not configured — fiat purchases disabled'); }
try { redis = require('../config/redis'); }                       catch { logger.warn('Redis not configured — free-tier tracking disabled'); }

// ─────────────────────────────────────────────────────────────────────────────
// ── Helpers ───────────────────────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Generate a deterministic idempotency key for a spend operation.
 * Same (userId + productId + referenceId) → same key → idempotent.
 */
function makeIdempotencyKey(userId, productId, referenceId = '') {
  return crypto
    .createHash('sha256')
    .update(`${userId}:${productId}:${referenceId}`)
    .digest('hex')
    .slice(0, 64);
}

/** Today's date string YYYY-MM-DD for free-tier Redis keys */
function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

/** @param {number} n */
function assertPositiveInt(n, label = 'amount') {
  if (!Number.isInteger(n) || n <= 0) throw new AppError(`${label} must be a positive integer`, 400, 'INVALID_AMOUNT');
}

// ─────────────────────────────────────────────────────────────────────────────

class TokenService {
  // ──────────────────────────────────────────────────────────────────────────
  //  Balance & Products
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * Get a user's current token balance.
   */
  async getBalance(userId) {
    return TokenModel.getBalance(userId);
  }

  /**
   * Resolve what a given product costs for a user, accounting for subscription tier.
   *
   * @param {string} productId
   * @param {string} [tier='free']   - 'free'|'basic'|'premium'
   * @returns {{ cost: number, product: Object, is_free_tier: boolean }}
   */
  async getProductCost(productId, tier = 'free') {
    const product = await TokenModel.getProduct(productId);
    if (!product) throw new AppError(`Unknown product: ${productId}`, 404, 'PRODUCT_NOT_FOUND');

    const tierCosts = product.tier_costs || {};
    const cost = tierCosts[tier] ?? product.base_cost;
    return { cost, product, is_free_tier: false };
  }

  /**
   * Check whether a user has enough available tokens.
   * Throws INSUFFICIENT_TOKENS (402) if not.
   */
  async checkBalance(userId, amount) {
    const bal = await TokenModel.getBalance(userId);
    if (bal.available_balance < amount) {
      throw new AppError(
        `Insufficient tokens: need ${amount}, have ${bal.available_balance}`,
        402,
        'INSUFFICIENT_TOKENS',
        { needed: amount, available: bal.available_balance },
      );
    }
    return bal;
  }

  /**
   * Check whether a user has consumed their free daily uses for a product.
   * Uses Redis if available, otherwise always returns false (no free tracking).
   *
   * @param {string} userId
   * @param {Object} product
   * @returns {Promise<boolean>} true if this use is within the free quota
   */
  async _consumeFreeTierUse(userId, product) {
    if (!redis || !product.daily_free_uses) return false;

    const key = `token:free:${userId}:${product.id}:${todayKey()}`;
    try {
      const used = await redis.incr(key);
      if (used === 1) await redis.expire(key, 86400); // TTL = end of day
      return used <= product.daily_free_uses;
    } catch (e) {
      logger.warn({ err: e }, 'Redis free-tier check failed — charging tokens');
      return false;
    }
  }

  /**
   * Get free-tier usage count for today.
   */
  async getFreeTierUsage(userId, productId) {
    if (!redis) return { used: 0, limit: 0 };
    try {
      const product = await TokenModel.getProduct(productId);
      if (!product?.daily_free_uses) return { used: 0, limit: 0 };
      const key = `token:free:${userId}:${productId}:${todayKey()}`;
      const used = parseInt(await redis.get(key) || '0', 10);
      return { used, limit: product.daily_free_uses, remaining: Math.max(0, product.daily_free_uses - used) };
    } catch { return { used: 0, limit: 0 }; }
  }

  // ──────────────────────────────────────────────────────────────────────────
  //  Spend (synchronous debit)
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * Spend tokens for a product feature atomically.
   * Idempotent if `opts.idempotencyKey` is provided.
   *
   * @param {string} userId
   * @param {string} productId         - must exist in token_products
   * @param {Object} [opts]
   * @param {string} [opts.tier]        - subscription tier (for tiered cost)
   * @param {string} [opts.referenceId] - job_id / application_id etc.
   * @param {string} [opts.referenceType]
   * @param {Object} [opts.meta]
   * @param {string} [opts.idempotencyKey]  - caller-controlled dedup key
   * @returns {{ tx: Object, new_balance: number, was_free: boolean }}
   */
  async spend(userId, productId, opts = {}) {
    const {
      tier = 'free',
      referenceId = null,
      referenceType = null,
      meta = {},
      idempotencyKey,
    } = opts;

    // ── Idempotency check ──
    const iKey = idempotencyKey || makeIdempotencyKey(userId, productId, referenceId || '');
    const existing = await TokenModel.findByIdempotencyKey(iKey);
    if (existing) return { tx: existing, new_balance: existing.balance_after, was_free: false };

    // ── Resolve cost + free-tier ──
    const { cost, product } = await this.getProductCost(productId, tier);
    const wasFree = await this._consumeFreeTierUse(userId, product);

    const txType = `spend_${productId}`.slice(0, 50); // fits enum naming convention

    // ── Free tier: record a $0 transaction but don't debit ──
    if (wasFree || cost === 0) {
      const bal = await TokenModel.getBalance(userId);
      const tx = await TokenModel.insertTransaction({
        userId, type: txType, direction: 'debit',
        amount: 0, balanceAfter: Number(bal.balance),
        productId, idempotencyKey: iKey,
        referenceId, referenceType,
        meta: { ...meta, free_tier: true, cost_waived: cost },
      });
      return { tx, new_balance: Number(bal.balance), was_free: true };
    }

    // ── Paid: atomic debit inside advisory lock ──
    return TokenModel.withUserLock(userId, async (client) => {
      const updated = await TokenModel.decrementBalance(userId, cost, client);
      if (!updated) {
        throw new AppError(
          `Insufficient tokens for ${productId} (costs ${cost})`,
          402, 'INSUFFICIENT_TOKENS',
        );
      }
      const tx = await TokenModel.insertTransaction({
        userId, type: txType, direction: 'debit',
        amount: cost, balanceAfter: Number(updated.new_balance),
        productId, idempotencyKey: iKey,
        referenceId, referenceType, meta,
      }, client);
      return { tx, new_balance: Number(updated.new_balance), was_free: false };
    });
  }

  // ──────────────────────────────────────────────────────────────────────────
  //  Reserve / Commit / Release  (async operations)
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * Reserve tokens before an async operation (e.g., LLM call).
   * Tokens are locked but not debited.
   *
   * @param {string} userId
   * @param {string} productId
   * @param {Object} [opts]
   * @returns {{ reservation_id: string, cost: number, was_free: boolean }}
   */
  async reserve(userId, productId, opts = {}) {
    const { tier = 'free', meta = {} } = opts;
    const { cost, product } = await this.getProductCost(productId, tier);

    // Free-tier check — peek without incrementing (we'll increment at commit)
    if (product.daily_free_uses && redis) {
      const key  = `token:free:${userId}:${product.id}:${todayKey()}`;
      const used = parseInt(await redis.get(key).catch(() => '0'), 10);
      if (used < product.daily_free_uses) {
        return { reservation_id: null, cost: 0, was_free: true };
      }
    }

    return TokenModel.withUserLock(userId, async (client) => {
      const reserved = await TokenModel.reserveTokens(userId, cost, client);
      if (!reserved) {
        throw new AppError(`Insufficient tokens for ${productId} (costs ${cost})`, 402, 'INSUFFICIENT_TOKENS');
      }
      const reservation = await TokenModel.createReservation(
        { userId, amount: cost, productId, meta },
        client,
      );
      return { reservation_id: reservation.id, cost, was_free: false };
    });
  }

  /**
   * Commit a reservation — deducts balance and records the transaction.
   *
   * @param {string} reservationId
   * @param {Object} [opts]
   * @returns {{ tx: Object, new_balance: number }}
   */
  async commitReservation(reservationId, opts = {}) {
    const res = await TokenModel.findReservation(reservationId);
    if (!res) throw new AppError('Reservation not found', 404, 'RESERVATION_NOT_FOUND');
    if (res.status !== 'pending') throw new AppError(`Reservation already ${res.status}`, 409, 'RESERVATION_SETTLED');
    if (res.expires_at < new Date()) throw new AppError('Reservation expired', 410, 'RESERVATION_EXPIRED');

    return TokenModel.withUserLock(res.user_id, async (client) => {
      const updated = await TokenModel.commitReserved(res.user_id, res.amount, client);
      if (!updated) throw new AppError('Balance insufficient at commit time', 402, 'INSUFFICIENT_TOKENS');

      const txType = `spend_${res.product_id || 'reserved'}`.slice(0, 50);
      const tx = await TokenModel.insertTransaction({
        userId: res.user_id, type: txType, direction: 'debit',
        amount: res.amount, balanceAfter: Number(updated.new_balance),
        productId: res.product_id,
        meta: { ...((opts.meta || {})), reservation_id: reservationId },
      }, client);

      await TokenModel.updateReservationStatus(reservationId, 'committed', tx.id, client);
      return { tx, new_balance: Number(updated.new_balance) };
    });
  }

  /**
   * Release a reservation — unlocks tokens without charging.
   */
  async releaseReservation(reservationId) {
    const res = await TokenModel.findReservation(reservationId);
    if (!res || res.status !== 'pending') return; // already settled or doesn't exist

    await TokenModel.withUserLock(res.user_id, async (client) => {
      await TokenModel.releaseReserved(res.user_id, res.amount, client);
      await TokenModel.updateReservationStatus(reservationId, 'released', null, client);
    });
  }

  // ──────────────────────────────────────────────────────────────────────────
  //  Credit (add tokens)
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * Credit tokens to a user (purchase, reward, admin grant, refund).
   *
   * @param {string} userId
   * @param {number} amount
   * @param {string} type      - token_tx_type credit variant
   * @param {Object} [meta]
   * @param {Object} [chainFields]  - { chain, txHash, blockNumber, walletAddress }
   * @returns {{ tx: Object, new_balance: number }}
   */
  async credit(userId, amount, type, meta = {}, chainFields = {}) {
    assertPositiveInt(amount);

    return TokenModel.withUserLock(userId, async (client) => {
      const updated = await TokenModel.incrementBalance(userId, amount, client);
      const tx = await TokenModel.insertTransaction({
        userId, type, direction: 'credit',
        amount, balanceAfter: Number(updated.new_balance),
        meta,
        ...chainFields,
      }, client);
      return { tx, new_balance: Number(updated.new_balance) };
    });
  }

  // ──────────────────────────────────────────────────────────────────────────
  //  Fiat Purchase (Stripe)
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * Initiate a Stripe PaymentIntent for a token package.
   * Returns the client_secret for frontend Stripe.js confirmation.
   *
   * @param {string} userId
   * @param {string} packageId
   * @returns {{ intent_id: string, client_secret: string, tokens: number, amount_usd: number }}
   */
  async purchasePackage(userId, packageId) {
    if (!stripe) throw new AppError('Payments not configured', 503, 'PAYMENTS_UNAVAILABLE');

    const pkg = await TokenModel.getPackage(packageId);
    if (!pkg) throw new AppError('Invalid package', 404, 'PACKAGE_NOT_FOUND');

    const amountCents = Math.round(Number(pkg.price_usd) * 100);
    const tokensToGrant = pkg.tokens + pkg.bonus_tokens;

    const intent = await stripe.paymentIntents.create({
      amount:   amountCents,
      currency: 'usd',
      metadata: { userId, packageId, tokensToGrant: String(tokensToGrant) },
    });

    // Record intent in DB for webhook reconciliation
    await TokenModel.createFiatIntent({
      userId,
      stripeIntentId: intent.id,
      packageId,
      tokensToGrant,
      amountUsd: pkg.price_usd,
    });

    logger.info({ userId, packageId, intentId: intent.id, tokensToGrant }, 'Fiat purchase intent created');

    return {
      intent_id:     intent.id,
      client_secret: intent.client_secret,
      tokens:        tokensToGrant,
      bonus_tokens:  pkg.bonus_tokens,
      amount_usd:    Number(pkg.price_usd),
    };
  }

  /**
   * Handle Stripe webhook — idempotent via stripe_event_id.
   * Only call this from the verified webhook endpoint (raw body validated).
   *
   * @param {Object} stripeEvent  - verified Stripe event object
   */
  async handleStripeWebhook(stripeEvent) {
    const eventId = stripeEvent.id;
    const type    = stripeEvent.type;

    if (type !== 'payment_intent.succeeded') return; // ignore other events

    const intent = stripeEvent.data.object;
    const existing = await TokenModel.findFiatIntentByStripeId(intent.id);
    if (!existing) {
      logger.warn({ intentId: intent.id }, 'No matching fiat_payment_intent found for Stripe event');
      return;
    }

    // Idempotency: skip if already processed with this event
    if (existing.stripe_event_id) {
      logger.info({ eventId, intentId: intent.id }, 'Stripe webhook already processed — skipping');
      return;
    }

    if (existing.status === 'succeeded') return; // already credited

    try {
      const { tx } = await this.credit(
        existing.user_id,
        existing.tokens_to_grant,
        'purchase_fiat',
        { stripe_intent_id: intent.id, package_id: existing.package_id },
      );

      await TokenModel.updateFiatIntentStatus(intent.id, {
        status: 'succeeded',
        stripeEventId: eventId,
        creditedTxId: tx.id,
      });

      logger.info({ userId: existing.user_id, tokens: existing.tokens_to_grant, intentId: intent.id }, 'Fiat purchase credited');
    } catch (err) {
      await TokenModel.updateFiatIntentStatus(intent.id, { status: 'failed', stripeEventId: eventId });
      throw err;
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  //  On-chain Deposit Bridge
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * Process a confirmed on-chain deposit event.
   * Called by TokenEventListener after the required block confirmations.
   *
   * @param {Object} eventData
   * @param {string} eventData.walletAddress
   * @param {string} eventData.txHash
   * @param {string} eventData.chain
   * @param {number} eventData.amount        - token units (not wei)
   * @param {number} eventData.blockNumber
   * @param {Object} eventData.rawEvent
   * @returns {{ tx: Object } | null}          null if already processed
   */
  async handleOnChainDeposit(eventData) {
    const { walletAddress, txHash, chain, amount, blockNumber, rawEvent = {} } = eventData;

    // Check for duplicate
    const existing = await TokenModel.findChainEventByTxHash(txHash);
    if (existing?.status === 'credited') {
      logger.info({ txHash }, 'On-chain deposit already credited — skipping');
      return null;
    }

    // Resolve user from wallet
    const { query } = require('../config/database');
    const { rows: walletRows } = await query(
      `SELECT user_id FROM wallets WHERE address = $1 LIMIT 1`,
      [walletAddress],
    );
    const userId = walletRows[0]?.user_id;
    if (!userId) {
      logger.warn({ walletAddress, txHash }, 'On-chain deposit from unregistered wallet — recording without crediting');
      const chainEvent = await TokenModel.upsertChainEvent({ walletAddress, eventType: 'deposit', chain, amount, txHash, blockNumber, status: 'failed', rawEvent });
      await TokenModel.updateChainEventStatus(chainEvent.id, { errorMessage: 'wallet_not_registered' });
      return null;
    }

    // Credit the deposit
    const chainEvent = await TokenModel.upsertChainEvent({
      walletAddress, eventType: 'deposit', chain, amount, txHash, blockNumber, status: 'confirmed', rawEvent,
    });

    try {
      const { tx } = await this.credit(
        userId, amount, 'deposit_onchain',
        { tx_hash: txHash, chain, block_number: blockNumber },
        { chain, txHash, blockNumber, walletAddress },
      );

      await TokenModel.updateChainEventStatus(chainEvent.id, {
        status: 'credited', userId,
        creditedAt: new Date().toISOString(),
        creditedTxId: tx.id,
      });

      logger.info({ userId, amount, txHash, chain }, 'On-chain deposit credited to off-chain balance');
      return { tx };
    } catch (err) {
      await TokenModel.updateChainEventStatus(chainEvent.id, {
        status: 'failed',
        errorMessage: err.message,
        userId,
      });
      throw err;
    }
  }

  /**
   * Initiate a withdrawal (off-chain → on-chain).
   * Debits the off-chain balance; the actual on-chain transfer is queued separately.
   *
   * @param {string} userId
   * @param {string} walletAddress   - destination wallet
   * @param {number} amount          - tokens to withdraw
   * @param {string} chain
   * @returns {{ tx: Object, chain_event_id: string }}
   */
  async initiateWithdrawal(userId, walletAddress, amount, chain) {
    assertPositiveInt(amount);

    return TokenModel.withUserLock(userId, async (client) => {
      const updated = await TokenModel.decrementBalance(userId, amount, client);
      if (!updated) throw new AppError(`Insufficient balance to withdraw ${amount} tokens`, 402, 'INSUFFICIENT_TOKENS');

      const tx = await TokenModel.insertTransaction({
        userId, type: 'withdrawal_onchain', direction: 'debit',
        amount, balanceAfter: Number(updated.new_balance),
        meta: { walletAddress, chain }, status: 'pending',
        chain, walletAddress,
      }, client);

      const chainEvent = await TokenModel.upsertChainEvent({
        walletAddress, eventType: 'withdrawal', chain, amount,
        txHash: `pending:${tx.id}`,  // placeholder until on-chain tx is submitted
        status: 'detected', rawEvent: { initiated_tx_id: tx.id },
      }, client);

      // In production: queue on-chain transfer job here
      // await withdrawalQueue.add({ txId: tx.id, userId, walletAddress, amount, chain });

      return { tx, chain_event_id: chainEvent.id };
    });
  }

  // ──────────────────────────────────────────────────────────────────────────
  //  Admin / Grants
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * Grant tokens to a user (admin, referral, signup bonus).
   */
  async grantTokens(userId, amount, type = 'admin_grant', meta = {}) {
    assertPositiveInt(amount);
    return this.credit(userId, amount, type, meta);
  }

  // ──────────────────────────────────────────────────────────────────────────
  //  History & Catalog
  // ──────────────────────────────────────────────────────────────────────────

  async getTransactionHistory(userId, opts = {}) {
    return TokenModel.getHistory(userId, opts);
  }

  async getProducts(category = null) {
    return TokenModel.listProducts(category);
  }

  async getPackages() {
    return TokenModel.listPackages();
  }
}

module.exports = new TokenService();
