const JobModel = require('../models/Job');
const ApplicationModel = require('../models/Application');
const { AppError } = require('../utils/AppError');
const { cache, invalidate } = require('../config/redis');

class JobService {
  async list(filters) {
    const cacheKey = `jobs:list:${JSON.stringify(filters)}`;
    return cache(cacheKey, 120, () => JobModel.list(filters));
  }

  async getById(id) {
    const cacheKey = `jobs:${id}`;
    const job = await cache(cacheKey, 300, () => JobModel.findById(id));
    if (!job) throw new AppError('Job not found', 404);
    return job;
  }

  async create(userId, data) {
    const job = await JobModel.create(userId, data);
    await invalidate('jobs:list:*');
    return job;
  }

  async update(userId, jobId, fields) {
    const job = await JobModel.update(jobId, userId, fields);
    if (!job) throw new AppError('Job not found or not yours', 404);
    await invalidate(`jobs:${jobId}`);
    await invalidate('jobs:list:*');
    return job;
  }

  async remove(userId, jobId) {
    await JobModel.remove(jobId, userId);
    await invalidate(`jobs:${jobId}`);
    await invalidate('jobs:list:*');
  }

  async apply(userId, jobId) {
    // Verify job exists
    const job = await JobModel.findById(jobId);
    if (!job) throw new AppError('Job not found', 404);

    const existing = await ApplicationModel.findByUserAndJob(userId, jobId);
    if (existing) throw new AppError('Already applied to this job', 409, 'DUPLICATE_APPLICATION');

    const application = await ApplicationModel.create(userId, jobId);
    return application;
  }

  async getApplicationsByUser(userId) {
    return ApplicationModel.listByUser(userId);
  }

  async getApplicationsByJob(jobId, recruiterUserId) {
    return ApplicationModel.listByJob(jobId, recruiterUserId);
  }

  async updateApplicationStatus(applicationId, status, recruiterId) {
    return ApplicationModel.updateStatus(applicationId, status, recruiterId);
  }
}

module.exports = new JobService();
