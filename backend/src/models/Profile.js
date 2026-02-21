const { query, getClient } = require('../config/database');

class ProfileModel {
  static async findByUserId(userId) {
    const { rows } = await query(
      `SELECT p.*, 
              COALESCE(json_agg(DISTINCT s.*) FILTER (WHERE s.id IS NOT NULL), '[]') AS skills,
              COALESCE(json_agg(DISTINCT e.*) FILTER (WHERE e.id IS NOT NULL), '[]') AS experience,
              COALESCE(json_agg(DISTINCT c.*) FILTER (WHERE c.id IS NOT NULL), '[]') AS certifications
       FROM profiles p
       LEFT JOIN skills s ON s.user_id = p.user_id
       LEFT JOIN experiences e ON e.user_id = p.user_id
       LEFT JOIN certifications c ON c.user_id = p.user_id
       WHERE p.user_id = $1
       GROUP BY p.id`,
      [userId]
    );
    return rows[0] || null;
  }

  static async upsert(userId, data) {
    const {
      headline, bio, location, github_url, linkedin_url,
      portfolio_url, resume_url, years_experience, availability,
    } = data;

    const { rows } = await query(
      `INSERT INTO profiles
         (user_id, headline, bio, location, github_url, linkedin_url,
          portfolio_url, resume_url, years_experience, availability)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (user_id) DO UPDATE SET
         headline         = EXCLUDED.headline,
         bio              = EXCLUDED.bio,
         location         = EXCLUDED.location,
         github_url       = EXCLUDED.github_url,
         linkedin_url     = EXCLUDED.linkedin_url,
         portfolio_url    = EXCLUDED.portfolio_url,
         resume_url       = EXCLUDED.resume_url,
         years_experience = EXCLUDED.years_experience,
         availability     = EXCLUDED.availability,
         updated_at       = NOW()
       RETURNING *`,
      [userId, headline, bio, location, github_url, linkedin_url,
       portfolio_url, resume_url, years_experience, availability]
    );
    return rows[0];
  }

  static async setResumeUrl(userId, url) {
    const { rows } = await query(
      `UPDATE profiles SET resume_url = $1, updated_at = NOW()
       WHERE user_id = $2 RETURNING resume_url`,
      [url, userId]
    );
    return rows[0];
  }

  /**
   * Replace all skills for a user atomically
   */
  static async syncSkills(userId, skills) {
    const client = await getClient();
    try {
      await client.query('BEGIN');
      await client.query('DELETE FROM skills WHERE user_id = $1', [userId]);
      for (const skill of skills) {
        await client.query(
          `INSERT INTO skills (user_id, name, level, category)
           VALUES ($1, $2, $3, $4)`,
          [userId, skill.name, skill.level || 'intermediate', skill.category || 'general']
        );
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  static async getCareerScore(userId) {
    const { rows } = await query(
      `SELECT
         (SELECT COUNT(*) FROM skills WHERE user_id = $1)::int        AS skill_count,
         (SELECT COUNT(*) FROM experiences WHERE user_id = $1)::int   AS experience_count,
         (SELECT COUNT(*) FROM certifications WHERE user_id = $1)::int AS cert_count,
         (SELECT COUNT(*) FROM nft_credentials WHERE user_id = $1)::int AS nft_count,
         (SELECT resume_url IS NOT NULL FROM profiles WHERE user_id = $1)::int AS has_resume`,
      [userId]
    );
    const row = rows[0] || {};
    const score = Math.min(100,
      (row.skill_count || 0) * 5 +
      (row.experience_count || 0) * 15 +
      (row.cert_count || 0) * 10 +
      (row.nft_count || 0) * 8 +
      (row.has_resume ? 10 : 0)
    );
    return { score, breakdown: row };
  }
}

module.exports = ProfileModel;
