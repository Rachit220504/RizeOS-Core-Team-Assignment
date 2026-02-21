const { validationResult } = require('express-validator');
const { AppError } = require('../utils/AppError');

function validate(req, res, next) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    const messages = errors.array().map((e) => `${e.path}: ${e.msg}`).join('; ');
    throw new AppError(messages, 422);
  }
  next();
}

module.exports = { validate };
