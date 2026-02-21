const UserModel = require('../models/User');
const ProfileModel = require('../models/Profile');
const { AppError } = require('../utils/AppError');
const storageService = require('./storage.service');

class UserService {
  async getById(id) {
    const user = await UserModel.findById(id);
    if (!user) throw new AppError('User not found', 404);
    return user;
  }

  async update(id, fields) {
    const allowed = ['name', 'avatar_url', 'email_verified'];
    const filtered = Object.fromEntries(
      Object.entries(fields).filter(([k]) => allowed.includes(k))
    );
    return UserModel.update(id, filtered);
  }

  async deactivate(id) {
    await UserModel.setActive(id, false);
  }

  async uploadAvatar(userId, file) {
    if (!file) throw new AppError('No file provided', 400);
    const url = await storageService.upload(file, `avatars/${userId}`);
    await UserModel.update(userId, { avatar_url: url });
    return url;
  }

  async getPublicProfile(id) {
    const user = await UserModel.findById(id);
    if (!user || !user.is_active) throw new AppError('User not found', 404);

    const profile = await ProfileModel.findByUserId(id);
    return { ...user, profile };
  }

  async list({ page = 1, limit = 20, role, search } = {}) {
    return UserModel.list({ page, limit, role, search });
  }

  async setRole(id, role) {
    const validRoles = ['student', 'recruiter', 'mentor', 'admin'];
    if (!validRoles.includes(role)) throw new AppError('Invalid role', 400);
    const user = await UserModel.setRole(id, role);
    if (!user) throw new AppError('User not found', 404);
    return user;
  }
}

module.exports = new UserService();
