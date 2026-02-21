const { asyncHandler } = require('../../utils/asyncHandler');
const authService = require('../../services/auth.service');

exports.register = asyncHandler(async (req, res) => {
  const { email, password, name } = req.body;
  const data = await authService.register({ email, password, name });
  res.status(201).json({ status: 'success', data });
});

exports.login = asyncHandler(async (req, res) => {
  const { email, password } = req.body;
  const data = await authService.login({ email, password });
  res.json({ status: 'success', data });
});

exports.walletLogin = asyncHandler(async (req, res) => {
  const { wallet_address, signature, chain } = req.body;
  const data = await authService.walletLogin({ wallet_address, signature, chain });
  res.json({ status: 'success', data });
});

exports.refreshToken = asyncHandler(async (req, res) => {
  const { refresh_token } = req.body;
  const data = await authService.refresh(refresh_token);
  res.json({ status: 'success', data });
});

exports.logout = asyncHandler(async (req, res) => {
  await authService.logout(req.user.id);
  res.json({ status: 'success', message: 'Logged out' });
});

/**
 * GET /api/v1/auth/nonce/:address?chain=ethereum|solana
 * Returns a structured EIP-4361 compatible sign message + metadata.
 */
exports.getNonce = asyncHandler(async (req, res) => {
  const { address } = req.params;
  const chain = req.query.chain || 'ethereum';
  const data = await authService.generateNonce(address, chain);
  res.json({ status: 'success', data });
});

/**
 * POST /api/v1/auth/wallet/link/nonce
 * Authenticated — generate a nonce so an existing user can link a new wallet.
 */
exports.getLinkNonce = asyncHandler(async (req, res) => {
  const { address, chain = 'ethereum' } = req.body;
  const data = await authService.generateLinkNonce(req.user.id, address, chain);
  res.json({ status: 'success', data });
});

/**
 * POST /api/v1/auth/wallet/link
 * Authenticated — verify the signature and permanently link the wallet.
 */
exports.linkWallet = asyncHandler(async (req, res) => {
  const { wallet_address, signature, chain } = req.body;
  const wallet = await authService.linkWallet(req.user.id, { wallet_address, signature, chain });
  res.status(201).json({ status: 'success', data: wallet });
});
