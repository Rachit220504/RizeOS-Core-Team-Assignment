/**
 * token.controller.js — REST handlers for token monetization endpoints
 *
 * Endpoints:
 *   GET    /tokens/balance                         → user's current balance
 *   GET    /tokens/history                         → paginated transaction history
 *   GET    /tokens/products                        → spend catalog
 *   GET    /tokens/packages                        → purchase bundles
 *   GET    /tokens/free-tier/:productId            → daily free-use status
 *   POST   /tokens/spend                           → debit tokens for a feature
 *   POST   /tokens/purchase/initiate              → create Stripe PaymentIntent
 *   POST   /tokens/purchase/webhook               → Stripe webhook (raw body)
 *   POST   /tokens/deposit/calldata               → unsigned EVM deposit tx
 *   POST   /tokens/deposit/verify                 → verify on-chain deposit
 *   POST   /tokens/withdraw/calldata              → backend-signed withdrawal tx
 *   GET    /tokens/onchain-balance/:chain         → wallet's on-chain RizeToken balance
 *   POST   /tokens/admin/grant            [admin] → grant tokens to a user
 *   GET    /tokens/listener/status        [admin] → event listener health
 */

'use strict';

const { asyncHandler } = require('../../utils/asyncHandler');
const { AppError }     = require('../../utils/AppError');
const tokenService     = require('../../services/token.service');
const tokenContract    = require('../../blockchain/tokenContract');
const tokenEvents      = require('../../blockchain/tokenEvents');

// ── Balance ───────────────────────────────────────────────────────────────────

exports.getBalance = asyncHandler(async (req, res) => {
  const data = await tokenService.getBalance(req.user.id);
  res.json({ status: 'success', data });
});

// ── Transaction history ───────────────────────────────────────────────────────

exports.getHistory = asyncHandler(async (req, res) => {
  const { limit = 20, offset = 0, direction, start_date, end_date } = req.query;
  const data = await tokenService.getTransactionHistory(req.user.id, {
    limit:     Math.min(100, parseInt(limit, 10)),
    offset:    parseInt(offset, 10),
    direction,
    startDate: start_date,
    endDate:   end_date,
  });
  res.json({ status: 'success', data });
});

// ── Product catalog ───────────────────────────────────────────────────────────

exports.getProducts = asyncHandler(async (req, res) => {
  const data = await tokenService.getProducts(req.query.category || null);
  res.json({ status: 'success', data });
});

exports.getPackages = asyncHandler(async (req, res) => {
  const data = await tokenService.getPackages();
  res.json({ status: 'success', data });
});

exports.getFreeTierUsage = asyncHandler(async (req, res) => {
  const { productId } = req.params;
  const data = await tokenService.getFreeTierUsage(req.user.id, productId);
  res.json({ status: 'success', data });
});

// ── Spend ──────────────────────────────────────────────────────────────────────

exports.spend = asyncHandler(async (req, res) => {
  const { product_id, reference_id, reference_type, meta, idempotency_key } = req.body;
  if (!product_id) throw new AppError('product_id is required', 400, 'MISSING_INPUT');

  const data = await tokenService.spend(req.user.id, product_id, {
    tier:            req.user.subscription_tier || 'free',
    referenceId:     reference_id,
    referenceType:   reference_type,
    meta:            meta || {},
    idempotencyKey:  idempotency_key,
  });

  res.json({ status: 'success', data });
});

// ── Fiat Purchase ─────────────────────────────────────────────────────────────

exports.initiatePackagePurchase = asyncHandler(async (req, res) => {
  const { package_id } = req.body;
  if (!package_id) throw new AppError('package_id is required', 400, 'MISSING_INPUT');

  const data = await tokenService.purchasePackage(req.user.id, package_id);
  res.json({ status: 'success', data });
});

/**
 * Stripe webhook — must be registered BEFORE express.json() middleware
 * on the route so the raw body is preserved for signature verification.
 */
exports.stripeWebhook = asyncHandler(async (req, res) => {
  const sig     = req.headers['stripe-signature'];
  const secret  = process.env.STRIPE_WEBHOOK_SECRET;

  if (!secret) throw new AppError('Webhook secret not configured', 500, 'CONFIG_ERROR');

  let event;
  try {
    const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
    event = stripe.webhooks.constructEvent(req.rawBody || req.body, sig, secret);
  } catch (err) {
    throw new AppError(`Webhook signature verification failed: ${err.message}`, 400, 'WEBHOOK_INVALID');
  }

  await tokenService.handleStripeWebhook(event);
  res.json({ received: true });
});

// ── On-chain Deposit ──────────────────────────────────────────────────────────

exports.getDepositCalldata = asyncHandler(async (req, res) => {
  const { wallet_address, amount, chain = 'polygon' } = req.body;
  if (!wallet_address) throw new AppError('wallet_address is required', 400, 'MISSING_INPUT');
  if (!amount || amount <= 0) throw new AppError('amount must be a positive number', 400, 'MISSING_INPUT');

  const [approveCalldata, depositCalldata] = await Promise.all([
    tokenContract.prepareApproveCalldata(wallet_address, amount, chain),
    tokenContract.prepareDepositCalldata(wallet_address, amount, chain),
  ]);

  res.json({
    status: 'success',
    data: {
      step_1_approve: approveCalldata,
      step_2_deposit: depositCalldata,
      amount,
      chain,
      instructions: 'Submit step_1_approve first if allowance is 0. Then submit step_2_deposit. Backend credits tokens automatically after confirmations.',
    },
  });
});

exports.verifyDeposit = asyncHandler(async (req, res) => {
  const { tx_hash, wallet_address, expected_amount, chain = 'polygon' } = req.body;
  if (!tx_hash) throw new AppError('tx_hash is required', 400, 'MISSING_INPUT');

  const result = await tokenContract.verifyDepositTransaction(tx_hash, wallet_address, expected_amount, chain);
  if (!result) {
    return res.status(422).json({ status: 'error', message: 'Deposit transaction not valid or not yet confirmed', data: null });
  }
  res.json({ status: 'success', data: result });
});

// ── On-chain Withdrawal ───────────────────────────────────────────────────────

exports.getWithdrawalCalldata = asyncHandler(async (req, res) => {
  const { wallet_address, amount, chain = 'polygon' } = req.body;
  if (!wallet_address) throw new AppError('wallet_address is required', 400, 'MISSING_INPUT');
  if (!amount || amount <= 0) throw new AppError('amount must be a positive number', 400, 'MISSING_INPUT');

  // Debit off-chain balance first, then generate signed withdrawal calldata
  const { tx, chain_event_id } = await tokenService.initiateWithdrawal(
    req.user.id, wallet_address, Math.round(amount), chain,
  );

  const calldata = await tokenContract.prepareWithdrawalCalldata(wallet_address, amount, chain);

  res.json({
    status: 'success',
    data:   {
      ...calldata,
      off_chain_tx_id: tx.id,
      chain_event_id,
      note: 'Submit calldata.calldata on-chain. The backend signature expires at the deadline timestamp.',
    },
  });
});

// ── On-chain Balance (wallet view) ────────────────────────────────────────────

exports.getOnChainBalance = asyncHandler(async (req, res) => {
  const { chain } = req.params;
  if (!['ethereum', 'polygon'].includes(chain)) {
    throw new AppError('chain must be ethereum or polygon', 400, 'INVALID_CHAIN');
  }

  // Use the wallet address registered on the authed user's profile
  const { query } = require('../../config/database');
  const { rows } = await query(
    `SELECT address FROM wallets WHERE user_id = $1 AND chain = $2 AND is_primary = TRUE LIMIT 1`,
    [req.user.id, chain],
  );
  if (!rows[0]) throw new AppError(`No ${chain} wallet linked to this account`, 404, 'NO_WALLET');

  const data = await tokenContract.getOnChainBalance(rows[0].address, chain);
  res.json({ status: 'success', data });
});

// ── Admin ─────────────────────────────────────────────────────────────────────

exports.adminGrant = asyncHandler(async (req, res) => {
  if (req.user.role !== 'admin') throw new AppError('Admin access required', 403, 'FORBIDDEN');

  const { user_id, amount, type = 'admin_grant', reason } = req.body;
  if (!user_id || !amount) throw new AppError('user_id and amount are required', 400, 'MISSING_INPUT');

  const data = await tokenService.grantTokens(user_id, Math.round(amount), type, { reason, granted_by: req.user.id });
  res.json({ status: 'success', data });
});

exports.getListenerStatus = asyncHandler(async (req, res) => {
  if (req.user.role !== 'admin') throw new AppError('Admin access required', 403, 'FORBIDDEN');
  res.json({ status: 'success', data: tokenEvents.getStatus() });
});
