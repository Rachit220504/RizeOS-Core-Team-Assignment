const logger = require('../config/logger');
const { AppError } = require('../utils/AppError');

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  err.statusCode = err.statusCode || 500;
  err.status = err.status || 'error';

  if (process.env.NODE_ENV === 'development') {
    return res.status(err.statusCode).json({
      status: err.status,
      message: err.message,
      stack: err.stack,
      error: err,
    });
  }

  // Production: don't leak internals
  if (err.isOperational) {
    return res.status(err.statusCode).json({
      status: err.status,
      message: err.message,
    });
  }

  // Unhandled / programming errors
  logger.error('UNHANDLED ERROR', { message: err.message, stack: err.stack });
  return res.status(500).json({ status: 'error', message: 'Something went wrong' });
}

module.exports = { errorHandler };
