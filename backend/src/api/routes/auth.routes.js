const router = require('express').Router();
const { body, query: qv, param } = require('express-validator');
const { validate } = require('../../middleware/validate');
const { authenticate } = require('../../middleware/auth');
const { authRateLimiter } = require('../../middleware/rateLimiter');
const ctrl = require('../controllers/auth.controller');
const {
  registerSchema,
  loginSchema,
  walletLoginSchema,
} = require('../../utils/validators');

// ── POST /api/v1/auth/register ─────────────────────────────────────────────
router.post('/register', [...registerSchema, validate], ctrl.register);

// ── POST /api/v1/auth/login ────────────────────────────────────────────────
router.post('/login', authRateLimiter, [...loginSchema, validate], ctrl.login);

// ── GET  /api/v1/auth/nonce/:address?chain=ethereum|solana ────────────────
// Returns a structured EIP-4361 sign message for the wallet to sign
router.get('/nonce/:address',
  [
    param('address').notEmpty().trim(),
    qv('chain').optional().isIn(['ethereum', 'solana']),
    validate,
  ],
  ctrl.getNonce
);

// ── POST /api/v1/auth/wallet ────────────────────────────────────────────────
// Signature-based login for MetaMask (Ethereum) & Phantom (Solana)
router.post('/wallet', [...walletLoginSchema, validate], ctrl.walletLogin);

// ── POST /api/v1/auth/wallet/link/nonce ────────────────────────────────────
// Authenticated: request a nonce to link a new wallet to an existing account
router.post('/wallet/link/nonce',
  authenticate,
  [
    body('address').notEmpty().trim(),
    body('chain').isIn(['ethereum', 'solana']),
    validate,
  ],
  ctrl.getLinkNonce
);

// ── POST /api/v1/auth/wallet/link ──────────────────────────────────────────
// Authenticated: verify signature and permanently link the wallet
router.post('/wallet/link',
  authenticate,
  [...walletLoginSchema, validate],
  ctrl.linkWallet
);

// ── POST /api/v1/auth/refresh ──────────────────────────────────────────────
router.post('/refresh',
  [body('refresh_token').notEmpty(), validate],
  ctrl.refreshToken
);

// ── POST /api/v1/auth/logout ───────────────────────────────────────────────
router.post('/logout', authenticate, ctrl.logout);

module.exports = router;
