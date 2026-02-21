const { asyncHandler } = require('../../utils/asyncHandler');
const jobService = require('../../services/job.service');

exports.listJobs = asyncHandler(async (req, res) => {
  const jobs = await jobService.list(req.query);
  res.json({ status: 'success', data: jobs });
});

exports.getJob = asyncHandler(async (req, res) => {
  const job = await jobService.getById(req.params.id);
  res.json({ status: 'success', data: job });
});

exports.createJob = asyncHandler(async (req, res) => {
  const job = await jobService.create(req.user.id, req.body);
  res.status(201).json({ status: 'success', data: job });
});

exports.updateJob = asyncHandler(async (req, res) => {
  const job = await jobService.update(req.user.id, req.params.id, req.body);
  res.json({ status: 'success', data: job });
});

exports.deleteJob = asyncHandler(async (req, res) => {
  await jobService.remove(req.user.id, req.params.id);
  res.status(204).send();
});

exports.applyToJob = asyncHandler(async (req, res) => {
  const application = await jobService.apply(req.user.id, req.params.id);
  res.status(201).json({ status: 'success', data: application });
});

exports.myApplications = asyncHandler(async (req, res) => {
  const applications = await jobService.getApplicationsByUser(req.user.id);
  res.json({ status: 'success', data: applications });
});
