const { query } = require('../config/database');

class ApplicationModel {
  static async create(userId, jobId) {
    const { rows } = await query(
      `INSERT INTO applications (user_id, job_id)
       VALUES ($1, $2)
       ON CONFLICT (user_id, job_id) DO NOTHING
       RETURNING *`,
      [userId, jobId]
    );
    return rows[0] || null;  // null = already applied
  }

  static async findByUserAndJob(userId, jobId) {
    const { rows } = await query(
      `SELECT * FROM applications WHERE user_id = $1 AND job_id = $2`,
      [userId, jobId]
    );
    return rows[0] || null;
  }

  static async listByUser(userId) {
    const { rows } = await query(
      `SELECT a.id, a.status, a.applied_at, a.updated_at,
              j.id AS job_id, j.title, j.company_name, j.location,
              j.is_remote, j.employment_type
       FROM applications a
       JOIN jobs j ON j.id = a.job_id
       WHERE a.user_id = $1
       ORDER BY a.applied_at DESC`,
      [userId]
    );
    return rows;
  }

  static async listByJob(jobId, postedBy) {
    const { rows } = await query(
      `SELECT a.id, a.status, a.applied_at,
              u.id AS user_id, u.name, u.email,
              p.headline, p.resume_url, p.years_experience
       FROM applications a
       JOIN users u ON u.id = a.user_id
       LEFT JOIN profiles p ON p.user_id = a.user_id
       JOIN jobs j ON j.id = a.job_id
       WHERE a.job_id = $1 AND j.posted_by = $2
       ORDER BY a.applied_at DESC`,
      [jobId, postedBy]
    );
    return rows;
  }

  static async updateStatus(id, status, updatedBy) {
    const validStatuses = ['pending', 'reviewing', 'interview', 'offer', 'rejected', 'withdrawn'];
    if (!validStatuses.includes(status)) throw new Error('Invalid status');

    const { rows } = await query(
      `UPDATE applications SET status = $1, updated_at = NOW()
       WHERE id = $2 RETURNING *`,
      [status, id]
    );
    return rows[0];
  }

  static async withdraw(id, userId) {
    await query(
      `UPDATE applications SET status = 'withdrawn', updated_at = NOW()
       WHERE id = $1 AND user_id = $2`,
      [id, userId]
    );
  }
}

module.exports = ApplicationModel;
