const { asyncHandler } = require('../../utils/asyncHandler');
const careerService = require('../../services/career.service');

exports.getProfile = asyncHandler(async (req, res) => {
  const profile = await careerService.getProfile(req.user.id);
  res.json({ status: 'success', data: profile });
});

exports.upsertProfile = asyncHandler(async (req, res) => {
  const profile = await careerService.upsertProfile(req.user.id, req.body);
  res.json({ status: 'success', data: profile });
});

exports.uploadResume = asyncHandler(async (req, res) => {
  const url = await careerService.uploadResume(req.user.id, req.file);
  res.json({ status: 'success', data: { resume_url: url } });
});

exports.listProjects = asyncHandler(async (req, res) => {
  const projects = await careerService.getProjects(req.user.id);
  res.json({ status: 'success', data: projects });
});

exports.addProject = asyncHandler(async (req, res) => {
  const project = await careerService.addProject(req.user.id, req.body);
  res.status(201).json({ status: 'success', data: project });
});

exports.updateProject = asyncHandler(async (req, res) => {
  const project = await careerService.updateProject(req.user.id, req.params.id, req.body);
  res.json({ status: 'success', data: project });
});

exports.deleteProject = asyncHandler(async (req, res) => {
  await careerService.deleteProject(req.user.id, req.params.id);
  res.status(204).send();
});

exports.addCertification = asyncHandler(async (req, res) => {
  const cert = await careerService.addCertification(req.user.id, req.body);
  res.status(201).json({ status: 'success', data: cert });
});

exports.listCertifications = asyncHandler(async (req, res) => {
  const certs = await careerService.getCertifications(req.user.id);
  res.json({ status: 'success', data: certs });
});

exports.getCareerScore = asyncHandler(async (req, res) => {
  const score = await careerService.computeCareerScore(req.user.id);
  res.json({ status: 'success', data: score });
});
