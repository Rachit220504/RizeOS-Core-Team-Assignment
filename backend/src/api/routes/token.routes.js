/**
 * token.routes.js
 *
 * All token monetization endpoints.
 * Stripe webhook must use raw body — registered separately before json() middleware.
 */

'use strict';

const express    = require('express');
const { body, param, query } = require('express-validator');
const ctrl                   = require('../controllers/token.controller');
const { authenticate }       = require('../../middleware/auth');
const { validate }           = require('../../middleware/validate');

const router = express.Router();

// Alias for brevity
const auth = authenticate;

// ── Validation schemas ────────────────────────────────────────────────────────

const spendSchema = [
  body('product_id')
    .notEmpty().withMessage('product_id is required')
    .isLength({ max: 50 }),
  body('reference_id').optional().isUUID(),
  body('reference_type').optional().isString().isLength({ max: 60 }),
  body('idempotency_key').optional().isString().isLength({ max: 128 }),
  body('meta').optional().isObject(),
];

const purchaseSchema = [
  body('package_id')
    .notEmpty().withMessage('package_id is required')
    .isIn(['starter', 'basic', 'popular', 'pro', 'enterprise']),
];

const depositCalldataSchema = [
  body('wallet_address')
    .notEmpty().isString().isLength({ min: 10, max: 100 }),
  body('amount')
    .isFloat({ min: 1 }).toFloat().withMessage('amount must be >= 1'),
  body('chain')
    .optional().isIn(['ethereum', 'polygon']),
];

const withdrawalCalldataSchema = [
  body('wallet_address').notEmpty().isString().isLength({ min: 10, max: 100 }),
  body('amount')
    .isInt({ min: 1 }).toInt().withMessage('amount must be a positive integer'),
  body('chain').optional().isIn(['ethereum', 'polygon']),
];

const verifyDepositSchema = [
  body('tx_hash').notEmpty().isString().isLength({ min: 66, max: 200 }),
  body('wallet_address').notEmpty().isString().isLength({ min: 10, max: 100 }),
  body('expected_amount').optional().isFloat({ min: 0 }).toFloat(),
  body('chain').optional().isIn(['ethereum', 'polygon']),
];

const adminGrantSchema = [
  body('user_id').notEmpty().isUUID(),
  body('amount').isInt({ min: 1, max: 100000 }).toInt(),
  body('type').optional().isIn(['admin_grant', 'signup_bonus', 'referral_reward']),
  body('reason').optional().isString().isLength({ max: 500 }),
];

const historyQuerySchema = [
  query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
  query('offset').optional().isInt({ min: 0 }).toInt(),
  query('direction').optional().isIn(['debit', 'credit']),
  query('start_date').optional().isISO8601(),
  query('end_date').optional().isISO8601(),
];

// ── Routes ────────────────────────────────────────────────────────────────────

// All routes below require a valid JWT
router.use(auth);

// Balance
router.get('/balance',                                    ctrl.getBalance);

// History
router.get('/history',   historyQuerySchema, validate,   ctrl.getHistory);

// Catalog
router.get('/products',                                   ctrl.getProducts);
router.get('/packages',                                   ctrl.getPackages);
router.get('/free-tier/:productId',
  param('productId').isLength({ max: 50 }),
  validate,                                               ctrl.getFreeTierUsage);

// Spend
router.post('/spend',    spendSchema,        validate,   ctrl.spend);

// Purchase — fiat
router.post('/purchase/initiate', purchaseSchema, validate, ctrl.initiatePackagePurchase);
// NOTE: /purchase/webhook is mounted in app.js BEFORE json() middleware with raw body

// On-chain deposit
router.post('/deposit/calldata',  depositCalldataSchema,   validate, ctrl.getDepositCalldata);
router.post('/deposit/verify',    verifyDepositSchema,      validate, ctrl.verifyDeposit);

// On-chain withdrawal
router.post('/withdraw/calldata', withdrawalCalldataSchema, validate, ctrl.getWithdrawalCalldata);

// On-chain balance read
router.get('/onchain-balance/:chain',
  param('chain').isIn(['ethereum', 'polygon']),
  validate,
  ctrl.getOnChainBalance,
);

// Admin
router.post('/admin/grant',       adminGrantSchema, validate, ctrl.adminGrant);
router.get('/listener/status',                              ctrl.getListenerStatus);

module.exports = router;
