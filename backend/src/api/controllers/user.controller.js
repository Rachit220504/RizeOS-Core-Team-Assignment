const { asyncHandler } = require('../../utils/asyncHandler');
const userService = require('../../services/user.service');

exports.getMe = asyncHandler(async (req, res) => {
  const user = await userService.getById(req.user.id);
  res.json({ status: 'success', data: user });
});

exports.updateMe = asyncHandler(async (req, res) => {
  const user = await userService.update(req.user.id, req.body);
  res.json({ status: 'success', data: user });
});

exports.deleteMe = asyncHandler(async (req, res) => {
  await userService.deactivate(req.user.id);
  res.status(204).send();
});

exports.uploadAvatar = asyncHandler(async (req, res) => {
  const url = await userService.uploadAvatar(req.user.id, req.file);
  res.json({ status: 'success', data: { avatar_url: url } });
});

exports.getPublicProfile = asyncHandler(async (req, res) => {
  const profile = await userService.getPublicProfile(req.params.id);
  res.json({ status: 'success', data: profile });
});

exports.listUsers = asyncHandler(async (req, res) => {
  const users = await userService.list(req.query);
  res.json({ status: 'success', data: users });
});

exports.setRole = asyncHandler(async (req, res) => {
  const user = await userService.setRole(req.params.id, req.body.role);
  res.json({ status: 'success', data: user });
});
