const { query } = require('../config/database');

class JobModel {
  static async findById(id) {
    const { rows } = await query(
      `SELECT j.*, u.name AS poster_name,
              COALESCE(json_agg(js.skill_name) FILTER (WHERE js.skill_name IS NOT NULL), '[]') AS required_skills
       FROM jobs j
       JOIN users u ON u.id = j.posted_by
       LEFT JOIN job_skills js ON js.job_id = j.id
       WHERE j.id = $1 AND j.is_active = TRUE
       GROUP BY j.id, u.name`,
      [id]
    );
    return rows[0] || null;
  }

  static async list({ page = 1, limit = 20, skills, remote, employment_type, search } = {}) {
    const offset = (page - 1) * limit;
    const conditions = ['j.is_active = TRUE'];
    const values = [];
    let idx = 1;

    if (remote !== undefined) {
      conditions.push(`j.is_remote = $${idx++}`);
      values.push(remote === 'true' || remote === true);
    }
    if (employment_type) {
      conditions.push(`j.employment_type = $${idx++}`);
      values.push(employment_type);
    }
    if (search) {
      conditions.push(`(j.title ILIKE $${idx} OR j.description ILIKE $${idx} OR j.company_name ILIKE $${idx})`);
      values.push(`%${search}%`);
      idx++;
    }
    if (skills) {
      const skillList = skills.split(',').map((s) => s.trim().toLowerCase());
      conditions.push(
        `j.id IN (SELECT job_id FROM job_skills WHERE skill_name = ANY($${idx++}::text[]))`
      );
      values.push(skillList);
    }

    values.push(limit, offset);
    const { rows } = await query(
      `SELECT j.id, j.title, j.company_name, j.location, j.is_remote,
              j.employment_type, j.salary_min, j.salary_max, j.currency,
              j.created_at,
              COALESCE(json_agg(js.skill_name) FILTER (WHERE js.skill_name IS NOT NULL), '[]') AS required_skills
       FROM jobs j
       LEFT JOIN job_skills js ON js.job_id = j.id
       WHERE ${conditions.join(' AND ')}
       GROUP BY j.id
       ORDER BY j.created_at DESC
       LIMIT $${idx} OFFSET $${idx + 1}`,
      values
    );
    return rows;
  }

  static async create(postedBy, data) {
    const {
      title, description, company_name, location, is_remote,
      employment_type, salary_min, salary_max, currency = 'USD',
      required_skills = [], expires_at,
    } = data;

    const { rows } = await query(
      `INSERT INTO jobs
         (posted_by, title, description, company_name, location, is_remote,
          employment_type, salary_min, salary_max, currency, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       RETURNING *`,
      [postedBy, title, description, company_name, location, is_remote,
       employment_type, salary_min, salary_max, currency, expires_at]
    );
    const job = rows[0];

    if (required_skills.length) {
      const skillRows = required_skills.map((s, i) => `($1, $${i + 2})`).join(', ');
      await query(
        `INSERT INTO job_skills (job_id, skill_name) VALUES ${skillRows}`,
        [job.id, ...required_skills.map((s) => s.toLowerCase())]
      );
    }
    return job;
  }

  static async update(id, postedBy, fields) {
    const allowed = ['title', 'description', 'location', 'is_remote',
                     'employment_type', 'salary_min', 'salary_max', 'expires_at', 'is_active'];
    const updates = [];
    const values = [];
    let idx = 1;

    for (const [k, v] of Object.entries(fields)) {
      if (allowed.includes(k)) {
        updates.push(`${k} = $${idx++}`);
        values.push(v);
      }
    }

    if (!updates.length) return JobModel.findById(id);
    values.push(id, postedBy);

    const { rows } = await query(
      `UPDATE jobs SET ${updates.join(', ')}, updated_at = NOW()
       WHERE id = $${idx} AND posted_by = $${idx + 1} RETURNING *`,
      values
    );
    return rows[0];
  }

  static async remove(id, postedBy) {
    await query(
      `UPDATE jobs SET is_active = FALSE, updated_at = NOW()
       WHERE id = $1 AND posted_by = $2`,
      [id, postedBy]
    );
  }
}

module.exports = JobModel;
