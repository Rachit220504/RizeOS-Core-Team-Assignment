const jwt = require('jsonwebtoken');
const { AppError } = require('../utils/AppError');

const ACCESS_SECRET = process.env.JWT_ACCESS_SECRET;
const REFRESH_SECRET = process.env.JWT_REFRESH_SECRET;

if (!ACCESS_SECRET || !REFRESH_SECRET) {
  throw new Error('JWT secrets not configured');
}

function signAccess(payload) {
  return jwt.sign(payload, ACCESS_SECRET, { expiresIn: '15m', algorithm: 'HS256' });
}

function signRefresh(payload) {
  return jwt.sign(payload, REFRESH_SECRET, { expiresIn: '7d', algorithm: 'HS256' });
}

function verifyAccess(token) {
  try {
    return jwt.verify(token, ACCESS_SECRET);
  } catch {
    throw new AppError('Invalid or expired access token', 401);
  }
}

function verifyRefresh(token) {
  try {
    return jwt.verify(token, REFRESH_SECRET);
  } catch {
    throw new AppError('Invalid or expired refresh token', 401);
  }
}

module.exports = { signAccess, signRefresh, verifyAccess, verifyRefresh };
