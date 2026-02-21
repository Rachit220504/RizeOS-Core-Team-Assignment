const { query } = require('../config/database');

class SkillModel {
  static async findByUser(userId) {
    const { rows } = await query(
      `SELECT id, name, level, category, endorsed_count, created_at
       FROM skills WHERE user_id = $1 ORDER BY category, name`,
      [userId]
    );
    return rows;
  }

  static async create(userId, { name, level = 'intermediate', category = 'general' }) {
    const { rows } = await query(
      `INSERT INTO skills (user_id, name, level, category)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id, name) DO UPDATE SET level = EXCLUDED.level, category = EXCLUDED.category
       RETURNING *`,
      [userId, name.toLowerCase().trim(), level, category]
    );
    return rows[0];
  }

  static async delete(userId, skillId) {
    await query(
      `DELETE FROM skills WHERE id = $1 AND user_id = $2`,
      [skillId, userId]
    );
  }

  static async endorse(skillId, endorserId) {
    await query(
      `INSERT INTO skill_endorsements (skill_id, endorser_id)
       VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [skillId, endorserId]
    );
    await query(
      `UPDATE skills SET endorsed_count = endorsed_count + 1 WHERE id = $1`,
      [skillId]
    );
  }

  static async getTopSkills(limit = 20) {
    const { rows } = await query(
      `SELECT name, COUNT(*) AS user_count
       FROM skills GROUP BY name ORDER BY user_count DESC LIMIT $1`,
      [limit]
    );
    return rows;
  }
}

module.exports = SkillModel;
