/**
 * Token.js — Database access model for token ledger tables
 *
 * All mutations use pg advisory locks keyed on user_id's numeric hash to
 * prevent race conditions between concurrent token spend requests.
 *
 * Advisory lock key derivation:
 *   lock_key = abs(hashtext(user_id::text)) — fits in int4 space
 */

'use strict';

const { query, pool } = require('../config/database');

// ─────────────────────────────────────────────────────────────────────────────
// ── Balance ───────────────────────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────────────────────────

class TokenModel {
  /**
   * Get current balance row for a user.
   * Returns { balance, reserved, available_balance, lifetime_earned, lifetime_spent }.
   *
   * @param {string} userId
   * @param {Object} [client] - optional pg client for transaction context
   */
  static async getBalance(userId, client = null) {
    const q = client || query;
    const fn = client
      ? (sql, params) => client.query(sql, params)
      : query;

    const { rows } = await fn(
      `SELECT user_id,
              balance,
              reserved,
              (balance - reserved) AS available_balance,
              lifetime_earned,
              lifetime_spent,
              updated_at
       FROM token_balances
       WHERE user_id = $1`,
      [userId],
    );

    // Auto-initialize if missing (should be handled by trigger, but defensive)
    if (!rows[0]) {
      const { rows: ins } = await fn(
        `INSERT INTO token_balances (user_id, balance)
         VALUES ($1, 0)
         ON CONFLICT (user_id) DO UPDATE SET updated_at = NOW()
         RETURNING user_id, balance, reserved, (balance - reserved) AS available_balance,
                   lifetime_earned, lifetime_spent, updated_at`,
        [userId],
      );
      return ins[0];
    }
    return rows[0];
  }

  /**
   * Atomically increment balance (credit).
   * Runs inside an advisory lock on the user row.
   *
   * @param {string} userId
   * @param {number} amount       - positive integer
   * @param {Object} [client]     - pg client (pass inside a transaction)
   * @returns {{ new_balance: number, new_lifetime_earned: number }}
   */
  static async incrementBalance(userId, amount, client = null) {
    const fn = client
      ? (sql, params) => client.query(sql, params)
      : query;

    const { rows } = await fn(
      `UPDATE token_balances
       SET balance         = balance + $2,
           lifetime_earned = lifetime_earned + $2,
           updated_at      = NOW()
       WHERE user_id = $1
       RETURNING balance AS new_balance, lifetime_earned AS new_lifetime_earned`,
      [userId, amount],
    );
    if (!rows[0]) throw new Error(`token_balances row not found for user ${userId}`);
    return rows[0];
  }

  /**
   * Atomically decrement balance (debit).
   * Will fail (return null) rather than allow negative balance.
   *
   * @param {string} userId
   * @param {number} amount
   * @param {Object} [client]
   * @returns {{ new_balance: number } | null}  null if insufficient funds
   */
  static async decrementBalance(userId, amount, client = null) {
    const fn = client
      ? (sql, params) => client.query(sql, params)
      : query;

    const { rows } = await fn(
      `UPDATE token_balances
       SET balance        = balance - $2,
           lifetime_spent = lifetime_spent + $2,
           updated_at     = NOW()
       WHERE user_id = $1
         AND (balance - reserved) >= $2
       RETURNING balance AS new_balance, lifetime_spent AS new_lifetime_spent`,
      [userId, amount],
    );
    return rows[0] || null; // null = insufficient available balance
  }

  /**
   * Reserve tokens (increment reserved counter).
   * Used before async operations to lock funds optimistically.
   *
   * @param {string} userId
   * @param {number} amount
   * @param {Object} [client]
   * @returns {boolean} true if reserved successfully
   */
  static async reserveTokens(userId, amount, client = null) {
    const fn = client
      ? (sql, params) => client.query(sql, params)
      : query;

    const { rows } = await fn(
      `UPDATE token_balances
       SET reserved   = reserved + $2,
           updated_at = NOW()
       WHERE user_id = $1
         AND (balance - reserved) >= $2
       RETURNING user_id`,
      [userId, amount],
    );
    return rows.length > 0;
  }

  /**
   * Release reserved tokens (decrement reserved without touching balance).
   */
  static async releaseReserved(userId, amount, client = null) {
    const fn = client
      ? (sql, params) => client.query(sql, params)
      : query;

    await fn(
      `UPDATE token_balances
       SET reserved   = GREATEST(0, reserved - $2),
           updated_at = NOW()
       WHERE user_id = $1`,
      [userId, amount],
    );
  }

  /**
   * Commit reserved tokens: decrements both reserved and balance atomically.
   * Used when an async operation finishes successfully.
   */
  static async commitReserved(userId, amount, client = null) {
    const fn = client
      ? (sql, params) => client.query(sql, params)
      : query;

    const { rows } = await fn(
      `UPDATE token_balances
       SET balance    = balance - $2,
           reserved   = GREATEST(0, reserved - $2),
           lifetime_spent = lifetime_spent + $2,
           updated_at = NOW()
       WHERE user_id = $1
         AND balance >= $2
       RETURNING balance AS new_balance`,
      [userId, amount],
    );
    return rows[0] || null;
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // ── Transactions ──────────────────────────────────────────────────────────────
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Insert a transaction record.
   *
   * @param {Object} params
   * @param {string} params.userId
   * @param {string} params.type         - token_tx_type enum value
   * @param {string} params.direction    - 'debit' | 'credit'
   * @param {number} params.amount
   * @param {number} params.balanceAfter
   * @param {string} [params.productId]
   * @param {string} [params.idempotencyKey]
   * @param {string} [params.referenceId]
   * @param {string} [params.referenceType]
   * @param {Object} [params.meta]
   * @param {string} [params.chain]
   * @param {string} [params.txHash]
   * @param {number} [params.blockNumber]
   * @param {string} [params.walletAddress]
   * @param {Object} [client]
   */
  static async insertTransaction(params, client = null) {
    const fn = client
      ? (sql, p) => client.query(sql, p)
      : query;

    const {
      userId, type, direction, amount, balanceAfter,
      productId = null, idempotencyKey = null,
      referenceId = null, referenceType = null,
      meta = {}, status = 'completed',
      chain = null, txHash = null, blockNumber = null, walletAddress = null,
    } = params;

    const { rows } = await fn(
      `INSERT INTO token_transactions
         (user_id, type, direction, amount, balance_after, product_id,
          idempotency_key, reference_id, reference_type, meta, status,
          chain, tx_hash, block_number, wallet_address)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       RETURNING *`,
      [
        userId, type, direction, amount, balanceAfter, productId,
        idempotencyKey, referenceId, referenceType,
        JSON.stringify(meta), status,
        chain, txHash, blockNumber, walletAddress,
      ],
    );
    return rows[0];
  }

  /**
   * Get paginated transaction history for a user.
   *
   * @param {string}  userId
   * @param {Object}  [opts]
   * @param {number}  [opts.limit=20]
   * @param {number}  [opts.offset=0]
   * @param {string}  [opts.direction]     - filter by 'debit'|'credit'
   * @param {string}  [opts.category]      - filter by product category
   * @param {string}  [opts.startDate]
   * @param {string}  [opts.endDate]
   */
  static async getHistory(userId, opts = {}) {
    const { limit = 20, offset = 0, direction, startDate, endDate } = opts;
    const params = [userId];
    const conditions = ['tt.user_id = $1'];

    if (direction) {
      params.push(direction);
      conditions.push(`tt.direction = $${params.length}`);
    }
    if (startDate) {
      params.push(startDate);
      conditions.push(`tt.created_at >= $${params.length}`);
    }
    if (endDate) {
      params.push(endDate);
      conditions.push(`tt.created_at <= $${params.length}`);
    }

    params.push(limit, offset);
    const { rows } = await query(
      `SELECT tt.*, tp.name AS product_name, tp.category AS product_category
       FROM token_transactions tt
       LEFT JOIN token_products tp ON tp.id = tt.product_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY tt.created_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    return rows;
  }

  /**
   * Check whether an idempotency key was already processed.
   * Returns the existing transaction or null.
   */
  static async findByIdempotencyKey(key) {
    const { rows } = await query(
      `SELECT * FROM token_transactions WHERE idempotency_key = $1 LIMIT 1`,
      [key],
    );
    return rows[0] || null;
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // ── Reservations ──────────────────────────────────────────────────────────────
  // ─────────────────────────────────────────────────────────────────────────────

  static async createReservation({ userId, amount, productId = null, meta = {}, expiresInMinutes = 15 }, client = null) {
    const fn = client ? (s, p) => client.query(s, p) : query;
    const { rows } = await fn(
      `INSERT INTO token_reservations (user_id, amount, product_id, meta, expires_at)
       VALUES ($1, $2, $3, $4, NOW() + ($5 || ' minutes')::INTERVAL)
       RETURNING *`,
      [userId, amount, productId, JSON.stringify(meta), expiresInMinutes],
    );
    return rows[0];
  }

  static async findReservation(reservationId) {
    const { rows } = await query(
      `SELECT * FROM token_reservations WHERE id = $1`,
      [reservationId],
    );
    return rows[0] || null;
  }

  static async updateReservationStatus(reservationId, status, committedTxId = null, client = null) {
    const fn = client ? (s, p) => client.query(s, p) : query;
    const { rows } = await fn(
      `UPDATE token_reservations
       SET status = $2, committed_tx = $3
       WHERE id = $1
       RETURNING *`,
      [reservationId, status, committedTxId],
    );
    return rows[0] || null;
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // ── Products & Packages ───────────────────────────────────────────────────────
  // ─────────────────────────────────────────────────────────────────────────────

  static async getProduct(productId) {
    const { rows } = await query(
      `SELECT * FROM token_products WHERE id = $1 AND is_active = TRUE`,
      [productId],
    );
    return rows[0] || null;
  }

  static async listProducts(category = null) {
    const params = [];
    let sql = `SELECT * FROM token_products WHERE is_active = TRUE`;
    if (category) {
      params.push(category);
      sql += ` AND category = $1`;
    }
    sql += ` ORDER BY category, base_cost`;
    const { rows } = await query(sql, params);
    return rows;
  }

  static async getPackage(packageId) {
    const { rows } = await query(
      `SELECT * FROM token_packages WHERE id = $1 AND is_active = TRUE`,
      [packageId],
    );
    return rows[0] || null;
  }

  static async listPackages() {
    const { rows } = await query(
      `SELECT * FROM token_packages WHERE is_active = TRUE ORDER BY sort_order`,
    );
    return rows;
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // ── Chain Events ──────────────────────────────────────────────────────────────
  // ─────────────────────────────────────────────────────────────────────────────

  static async upsertChainEvent(params, client = null) {
    const fn = client ? (s, p) => client.query(s, p) : query;
    const {
      walletAddress, eventType, chain, amount, txHash,
      blockNumber = null, requiredConfirms = 12, status = 'detected', rawEvent = {},
    } = params;

    const { rows } = await fn(
      `INSERT INTO token_chain_events
         (wallet_address, event_type, chain, amount, tx_hash, block_number,
          required_confirms, status, raw_event)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (tx_hash) DO UPDATE
         SET status = EXCLUDED.status,
             block_number = COALESCE(EXCLUDED.block_number, token_chain_events.block_number)
       RETURNING *`,
      [walletAddress, eventType, chain, amount, txHash, blockNumber, requiredConfirms, status, JSON.stringify(rawEvent)],
    );
    return rows[0];
  }

  static async findChainEventByTxHash(txHash) {
    const { rows } = await query(
      `SELECT * FROM token_chain_events WHERE tx_hash = $1`,
      [txHash],
    );
    return rows[0] || null;
  }

  static async updateChainEventStatus(id, updates, client = null) {
    const fn = client ? (s, p) => client.query(s, p) : query;
    const { status, userId, confirmedAt, creditedAt, creditedTxId, confirmedBlocks, errorMessage } = updates;
    const { rows } = await fn(
      `UPDATE token_chain_events
       SET status            = COALESCE($2, status),
           user_id           = COALESCE($3, user_id),
           confirmed_at      = COALESCE($4, confirmed_at),
           credited_at       = COALESCE($5, credited_at),
           credited_tx_id    = COALESCE($6, credited_tx_id),
           confirmed_blocks  = COALESCE($7, confirmed_blocks),
           error_message     = COALESCE($8, error_message)
       WHERE id = $1
       RETURNING *`,
      [id, status, userId, confirmedAt, creditedAt, creditedTxId, confirmedBlocks, errorMessage],
    );
    return rows[0] || null;
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // ── Fiat Payments ─────────────────────────────────────────────────────────────
  // ─────────────────────────────────────────────────────────────────────────────

  static async createFiatIntent({ userId, stripeIntentId, packageId, tokensToGrant, amountUsd }) {
    const { rows } = await query(
      `INSERT INTO fiat_payment_intents
         (user_id, stripe_intent_id, package_id, tokens_to_grant, amount_usd)
       VALUES ($1,$2,$3,$4,$5)
       RETURNING *`,
      [userId, stripeIntentId, packageId, tokensToGrant, amountUsd],
    );
    return rows[0];
  }

  static async findFiatIntentByStripeId(stripeIntentId) {
    const { rows } = await query(
      `SELECT * FROM fiat_payment_intents WHERE stripe_intent_id = $1`,
      [stripeIntentId],
    );
    return rows[0] || null;
  }

  static async updateFiatIntentStatus(stripeIntentId, { status, stripeEventId, creditedTxId } = {}) {
    const { rows } = await query(
      `UPDATE fiat_payment_intents
       SET status          = COALESCE($2, status),
           stripe_event_id = COALESCE($3, stripe_event_id),
           credited_tx_id  = COALESCE($4, credited_tx_id),
           updated_at      = NOW()
       WHERE stripe_intent_id = $1
       RETURNING *`,
      [stripeIntentId, status, stripeEventId, creditedTxId],
    );
    return rows[0] || null;
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // ── Advisory Locking ──────────────────────────────────────────────────────────
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Acquire a session-level advisory lock keyed to a userId.
   * Must be called inside a pg client acquired from the pool.
   * Lock is released when the client is returned to the pool.
   *
   * @param {Object} client - pg pool client
   * @param {string} userId
   */
  static async acquireUserLock(client, userId) {
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [userId]);
  }

  /**
   * Run a callback inside a transaction with an advisory lock on the user.
   * This is the preferred way to run all balance-mutating operations.
   *
   * @param {string}   userId
   * @param {Function} fn  - async (client) => result
   * @returns {Promise<*>}
   */
  static async withUserLock(userId, fn) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await TokenModel.acquireUserLock(client, userId);
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }
}

module.exports = TokenModel;
