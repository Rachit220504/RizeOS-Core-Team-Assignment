const { query } = require('../config/database');

class UserModel {
  /**
   * Find user by ID (safe fields only)
   */
  static async findById(id) {
    const { rows } = await query(
      `SELECT id, name, email, role, avatar_url, wallet_address, is_active, 
              email_verified, created_at, updated_at
       FROM users WHERE id = $1`,
      [id]
    );
    return rows[0] || null;
  }

  /**
   * Find user by email (includes password hash for auth)
   */
  static async findByEmail(email) {
    const { rows } = await query(
      `SELECT id, name, email, password_hash, role, is_active, email_verified
       FROM users WHERE email = $1`,
      [email]
    );
    return rows[0] || null;
  }

  /**
   * Find user by wallet address
   */
  static async findByWallet(walletAddress) {
    const { rows } = await query(
      `SELECT id, name, email, role, wallet_address, is_active
       FROM users WHERE wallet_address = $1`,
      [walletAddress]
    );
    return rows[0] || null;
  }

  /**
   * Create a new user
   */
  static async create({ name, email, passwordHash, role = 'student', walletAddress = null }) {
    const { rows } = await query(
      `INSERT INTO users (name, email, password_hash, role, wallet_address)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, name, email, role, wallet_address, created_at`,
      [name, email, passwordHash, role, walletAddress]
    );
    return rows[0];
  }

  /**
   * Update user fields
   */
  static async update(id, fields) {
    const allowed = ['name', 'avatar_url', 'email_verified'];
    const updates = [];
    const values = [];
    let idx = 1;

    for (const [key, val] of Object.entries(fields)) {
      if (allowed.includes(key)) {
        updates.push(`${key} = $${idx++}`);
        values.push(val);
      }
    }

    if (!updates.length) return UserModel.findById(id);
    values.push(id);

    const { rows } = await query(
      `UPDATE users SET ${updates.join(', ')}, updated_at = NOW()
       WHERE id = $${idx} RETURNING id, name, email, role, avatar_url, updated_at`,
      values
    );
    return rows[0];
  }

  /**
   * Link a wallet address to a user
   */
  static async linkWallet(id, walletAddress) {
    await query(
      `UPDATE users SET wallet_address = $1, updated_at = NOW() WHERE id = $2`,
      [walletAddress, id]
    );
  }

  /**
   * Set account active/inactive
   */
  static async setActive(id, isActive) {
    await query(
      `UPDATE users SET is_active = $1, updated_at = NOW() WHERE id = $2`,
      [isActive, id]
    );
  }

  /**
   * Set role (admin action)
   */
  static async setRole(id, role) {
    const { rows } = await query(
      `UPDATE users SET role = $1, updated_at = NOW() WHERE id = $2
       RETURNING id, name, email, role`,
      [role, id]
    );
    return rows[0];
  }

  /**
   * Paginated list (admin)
   */
  static async list({ page = 1, limit = 20, role, search } = {}) {
    const offset = (page - 1) * limit;
    const conditions = ['1=1'];
    const values = [];
    let idx = 1;

    if (role) {
      conditions.push(`role = $${idx++}`);
      values.push(role);
    }
    if (search) {
      conditions.push(`(name ILIKE $${idx} OR email ILIKE $${idx})`);
      values.push(`%${search}%`);
      idx++;
    }

    values.push(limit, offset);
    const { rows } = await query(
      `SELECT id, name, email, role, is_active, created_at FROM users
       WHERE ${conditions.join(' AND ')}
       ORDER BY created_at DESC LIMIT $${idx} OFFSET $${idx + 1}`,
      values
    );
    return rows;
  }

  /**
   * Store/update nonce for wallet sign-in
   */
  static async setNonce(walletAddress, nonce) {
    await query(
      `INSERT INTO wallet_nonces (wallet_address, nonce, expires_at)
       VALUES ($1, $2, NOW() + INTERVAL '5 minutes')
       ON CONFLICT (wallet_address) DO UPDATE
         SET nonce = EXCLUDED.nonce, expires_at = EXCLUDED.expires_at`,
      [walletAddress, nonce]
    );
  }

  /**
   * Consume a nonce (returns it and deletes it)
   */
  static async consumeNonce(walletAddress) {
    const { rows } = await query(
      `DELETE FROM wallet_nonces WHERE wallet_address = $1
         AND expires_at > NOW()
       RETURNING nonce`,
      [walletAddress]
    );
    return rows[0]?.nonce || null;
  }
}

module.exports = UserModel;
