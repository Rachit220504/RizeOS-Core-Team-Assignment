const { verifyAccess } = require('../config/jwt');
const { query } = require('../config/database');
const { AppError } = require('../utils/AppError');
const { asyncHandler } = require('../utils/asyncHandler');

const authenticate = asyncHandler(async (req, res, next) => {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    throw new AppError('Authentication required', 401);
  }

  const token = header.split(' ')[1];
  const decoded = verifyAccess(token);

  const { rows } = await query(
    'SELECT id, email, role, wallet_address, is_active FROM users WHERE id = $1',
    [decoded.sub]
  );

  if (!rows[0] || !rows[0].is_active) {
    throw new AppError('User not found or deactivated', 401);
  }

  req.user = rows[0];
  next();
});

const authorize = (...roles) => (req, res, next) => {
  if (!roles.includes(req.user.role)) {
    throw new AppError('Insufficient permissions', 403);
  }
  next();
};

module.exports = { authenticate, authorize };
