const { query } = require('../config/database');
const ProfileModel = require('../models/Profile');
const SkillModel = require('../models/Skill');
const { AppError } = require('../utils/AppError');
const storageService = require('./storage.service');

class CareerService {
  async getProfile(userId) {
    const profile = await ProfileModel.findByUserId(userId);
    return profile || {};
  }

  async upsertProfile(userId, data) {
    const profile = await ProfileModel.upsert(userId, data);

    // Sync skills if provided
    if (Array.isArray(data.skills)) {
      await ProfileModel.syncSkills(userId, data.skills);
    }

    // Sync experience if provided
    if (Array.isArray(data.experience)) {
      await this._syncExperience(userId, data.experience);
    }

    return ProfileModel.findByUserId(userId);
  }

  async uploadResume(userId, file) {
    if (!file) throw new AppError('No file provided', 400);
    const allowed = ['application/pdf', 'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'];
    if (!allowed.includes(file.mimetype)) {
      throw new AppError('Invalid file type. PDF or DOCX only.', 400);
    }
    if (file.size > 5 * 1024 * 1024) {
      throw new AppError('Resume must be under 5MB', 400);
    }
    const url = await storageService.upload(file, `resumes/${userId}`);
    await ProfileModel.setResumeUrl(userId, url);
    return url;
  }

  async getProjects(userId) {
    const { rows } = await query(
      `SELECT * FROM projects WHERE user_id = $1 ORDER BY created_at DESC`,
      [userId]
    );
    return rows;
  }

  async addProject(userId, data) {
    const { title, description, tech_stack = [], url, github_url, start_date, end_date } = data;
    const { rows } = await query(
      `INSERT INTO projects (user_id, title, description, tech_stack, url, github_url, start_date, end_date)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [userId, title, description, tech_stack, url, github_url, start_date, end_date]
    );
    return rows[0];
  }

  async updateProject(userId, projectId, data) {
    const allowed = ['title', 'description', 'tech_stack', 'url', 'github_url', 'start_date', 'end_date'];
    const updates = [];
    const values = [];
    let idx = 1;

    for (const [k, v] of Object.entries(data)) {
      if (allowed.includes(k)) {
        updates.push(`${k} = $${idx++}`);
        values.push(v);
      }
    }
    if (!updates.length) throw new AppError('No valid fields provided', 400);

    values.push(projectId, userId);
    const { rows } = await query(
      `UPDATE projects SET ${updates.join(', ')}, updated_at = NOW()
       WHERE id = $${idx} AND user_id = $${idx + 1} RETURNING *`,
      values
    );
    if (!rows[0]) throw new AppError('Project not found', 404);
    return rows[0];
  }

  async deleteProject(userId, projectId) {
    const { rowCount } = await query(
      `DELETE FROM projects WHERE id = $1 AND user_id = $2`,
      [projectId, userId]
    );
    if (!rowCount) throw new AppError('Project not found', 404);
  }

  async addCertification(userId, { name, issuer, issue_date, expiry_date, credential_url, credential_id }) {
    const { rows } = await query(
      `INSERT INTO certifications (user_id, name, issuer, issue_date, expiry_date, credential_url, credential_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [userId, name, issuer, issue_date, expiry_date, credential_url, credential_id]
    );
    return rows[0];
  }

  async getCertifications(userId) {
    const { rows } = await query(
      `SELECT * FROM certifications WHERE user_id = $1 ORDER BY issue_date DESC`,
      [userId]
    );
    return rows;
  }

  async computeCareerScore(userId) {
    return ProfileModel.getCareerScore(userId);
  }

  async _syncExperience(userId, experiences) {
    await query(`DELETE FROM experiences WHERE user_id = $1`, [userId]);
    for (const exp of experiences) {
      await query(
        `INSERT INTO experiences (user_id, company, title, start_date, end_date, description, is_current)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [userId, exp.company, exp.title, exp.start_date, exp.end_date, exp.description, exp.is_current || false]
      );
    }
  }
}

module.exports = new CareerService();
