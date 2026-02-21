const { query } = require('../config/database');

class WalletModel {
  static async findByAddress(address) {
    const { rows } = await query(
      `SELECT * FROM wallets WHERE address = $1`,
      [address.toLowerCase()]
    );
    return rows[0] || null;
  }

  static async findByUser(userId) {
    const { rows } = await query(
      `SELECT id, address, chain, label, is_primary, linked_at
       FROM wallets WHERE user_id = $1 ORDER BY is_primary DESC`,
      [userId]
    );
    return rows;
  }

  static async link(userId, { address, chain, label = null }) {
    const { rows } = await query(
      `INSERT INTO wallets (user_id, address, chain, label)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (address) DO UPDATE SET user_id = $1, chain = $3
       RETURNING *`,
      [userId, address.toLowerCase(), chain, label]
    );
    return rows[0];
  }

  static async setPrimary(userId, walletId) {
    // Unset all, then set the chosen one
    await query(
      `UPDATE wallets SET is_primary = FALSE WHERE user_id = $1`,
      [userId]
    );
    await query(
      `UPDATE wallets SET is_primary = TRUE WHERE id = $1 AND user_id = $2`,
      [walletId, userId]
    );
  }

  static async unlink(userId, walletId) {
    await query(
      `DELETE FROM wallets WHERE id = $1 AND user_id = $2`,
      [walletId, userId]
    );
  }

  static async setNonce(address, nonce) {
    await query(
      `INSERT INTO wallet_nonces (wallet_address, nonce, expires_at)
       VALUES ($1, $2, NOW() + INTERVAL '5 minutes')
       ON CONFLICT (wallet_address) DO UPDATE
         SET nonce = EXCLUDED.nonce, expires_at = EXCLUDED.expires_at`,
      [address.toLowerCase(), nonce]
    );
  }

  static async consumeNonce(address) {
    const { rows } = await query(
      `DELETE FROM wallet_nonces
       WHERE wallet_address = $1 AND expires_at > NOW()
       RETURNING nonce`,
      [address.toLowerCase()]
    );
    return rows[0]?.nonce || null;
  }
}

module.exports = WalletModel;
