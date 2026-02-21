const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');
const { ethers } = require('ethers');
const nacl = require('tweetnacl');
const bs58 = require('bs58');

const UserModel = require('../models/User');
const WalletModel = require('../models/Wallet');
const { signAccess, signRefresh, verifyRefresh } = require('../config/jwt');
const { getRedis } = require('../config/redis');
const { AppError } = require('../utils/AppError');
const logger = require('../config/logger');

const SALT_ROUNDS = 12;
const NONCE_TTL_SECONDS = 300; // 5 minutes
const APP_DOMAIN = process.env.APP_DOMAIN || 'rizeos.io';
const APP_URI = process.env.APP_URI || 'https://rizeos.io';

class AuthService {
  // ── Email / Password ────────────────────────────────────────────────────────
  async register({ name, email, password, role = 'student' }) {
    const existing = await UserModel.findByEmail(email);
    if (existing) throw new AppError('Email already in use', 409, 'EMAIL_CONFLICT');

    const allowedRoles = ['student', 'recruiter', 'mentor'];
    if (!allowedRoles.includes(role)) throw new AppError('Invalid role', 400);

    const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);
    const user = await UserModel.create({ name, email, passwordHash, role });

    const tokens = this._issueTokens(user);
    return { user: this._safeUser(user), ...tokens };
  }

  async login({ email, password }) {
    const user = await UserModel.findByEmail(email);
    if (!user) throw new AppError('Invalid credentials', 401);
    if (!user.is_active) throw new AppError('Account deactivated', 403);

    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) throw new AppError('Invalid credentials', 401);

    const tokens = this._issueTokens(user);
    await this._storeRefreshToken(user.id, tokens.refresh_token);
    return { user: this._safeUser(user), ...tokens };
  }

  // ── Nonce Generation (EIP-4361 compatible) ────────────────────────────────
  /**
   * Generates a structured, replay-proof sign-in message.
   * Compatible with EIP-4361 (Sign-In with Ethereum) and adaptable for Solana.
   *
   * Anti-replay layers:
   *   1. UUID v4 nonce (unique per request)
   *   2. issuedAt + expirationTime (TTL enforced client AND server)
   *   3. Nonce is single-use — deleted from DB on consume
   *   4. Address is normalized to lowercase before storage and lookup
   */
  async generateNonce(address, chain = 'ethereum') {
    const normalizedAddress = address.toLowerCase();
    const nonce = uuidv4().replace(/-/g, '');
    const issuedAt = new Date().toISOString();
    const expiresAt = new Date(Date.now() + NONCE_TTL_SECONDS * 1000).toISOString();

    // Structured message — user sees this in wallet UI
    const message = this._buildSignMessage({
      address: normalizedAddress,
      chainLabel: chain,
      nonce,
      issuedAt,
      expiresAt,
    });

    await WalletModel.setNonce(normalizedAddress, message);
    return { message, nonce, issuedAt, expiresAt };
  }

  // ── Wallet Login (MetaMask / Phantom) ─────────────────────────────────────
  /**
   * Verifies signature, auto-creates user if new wallet, issues JWT pair.
   * Handles wallet → existing email-account linking if userId passed.
   */
  async walletLogin({ wallet_address, signature, chain }) {
    const normalizedAddress = wallet_address.toLowerCase();

    // 1. Consume nonce (single-use, also validates expiry via DB)
    const storedMessage = await WalletModel.consumeNonce(normalizedAddress);
    if (!storedMessage) {
      throw new AppError(
        'Sign-in request expired or already used. Please request a new nonce.',
        401,
        'NONCE_INVALID'
      );
    }

    // 2. Verify the message hasn't been tampered with via its embedded expiry
    this._assertMessageNotExpired(storedMessage);

    // 3. Verify cryptographic signature
    const verified = chain === 'solana'
      ? this._verifySolana(normalizedAddress, storedMessage, signature)
      : this._verifyEthereum(normalizedAddress, storedMessage, signature);

    if (!verified) {
      throw new AppError('Signature verification failed', 401, 'SIG_INVALID');
    }

    // 4. Upsert user record
    let user = await UserModel.findByWallet(normalizedAddress);
    const isNewUser = !user;

    if (isNewUser) {
      user = await UserModel.create({
        name: `User_${normalizedAddress.slice(2, 8)}`,
        email: null,
        passwordHash: null,
        walletAddress: normalizedAddress,
        role: 'student',
      });
    }

    // 5. Ensure wallet row exists in wallets table
    await WalletModel.link(user.id, { address: normalizedAddress, chain });

    const tokens = this._issueTokens(user);
    await this._storeRefreshToken(user.id, tokens.refresh_token);

    return {
      user: this._safeUser(user),
      is_new_user: isNewUser,
      ...tokens,
    };
  }

  // ── Link Wallet to Existing Authenticated Account ─────────────────────────
  /**
   * Allows an email-authenticated user to add a wallet to their account.
   * The wallet must not already belong to a *different* user.
   */
  async generateLinkNonce(authenticatedUserId, address, chain = 'ethereum') {
    const normalizedAddress = address.toLowerCase();

    // Check the wallet isn't stolen by another account
    const existingWallet = await WalletModel.findByAddress(normalizedAddress);
    if (existingWallet && existingWallet.user_id !== authenticatedUserId) {
      throw new AppError(
        'This wallet address is already linked to another account.',
        409,
        'WALLET_TAKEN'
      );
    }

    const { message, nonce, issuedAt, expiresAt } = await this.generateNonce(address, chain);

    // Tag the nonce with the user intent so we can validate ownership on verify
    await this._tagNonceWithUserId(normalizedAddress, authenticatedUserId);

    return { message, nonce, issuedAt, expiresAt };
  }

  async linkWallet(authenticatedUserId, { wallet_address, signature, chain }) {
    const normalizedAddress = wallet_address.toLowerCase();

    const storedMessage = await WalletModel.consumeNonce(normalizedAddress);
    if (!storedMessage) {
      throw new AppError('Nonce expired or already used.', 401, 'NONCE_INVALID');
    }

    this._assertMessageNotExpired(storedMessage);

    const verified = chain === 'solana'
      ? this._verifySolana(normalizedAddress, storedMessage, signature)
      : this._verifyEthereum(normalizedAddress, storedMessage, signature);

    if (!verified) throw new AppError('Signature verification failed', 401, 'SIG_INVALID');

    // Guard: wallet must not belong to a different user
    const existingWallet = await WalletModel.findByAddress(normalizedAddress);
    if (existingWallet && existingWallet.user_id !== authenticatedUserId) {
      throw new AppError('Wallet already linked to another account.', 409, 'WALLET_TAKEN');
    }

    const wallet = await WalletModel.link(authenticatedUserId, {
      address: normalizedAddress,
      chain,
    });

    // Keep users.wallet_address in sync with primary wallet
    await UserModel.linkWallet(authenticatedUserId, normalizedAddress);

    return wallet;
  }

  // ── Token Refresh ─────────────────────────────────────────────────────────
  async refresh(refreshToken) {
    const decoded = verifyRefresh(refreshToken);
    await this._assertRefreshTokenValid(decoded.sub, refreshToken);

    const user = await UserModel.findById(decoded.sub);
    if (!user || !user.is_active) throw new AppError('User not found', 401);

    const tokens = this._issueTokens(user);
    await this._rotateRefreshToken(user.id, tokens.refresh_token);
    return tokens;
  }

  async logout(userId) {
    try {
      const redis = getRedis();
      await redis.del(`refresh:${userId}`);
    } catch {
      logger.warn('Redis unavailable during logout');
    }
  }

  // ── Private Helpers ────────────────────────────────────────────────────────

  /**
   * EIP-4361 inspired structured message.
   * Human-readable, includes all relevant context so the user knows what they're signing.
   */
  _buildSignMessage({ address, chainLabel, nonce, issuedAt, expiresAt }) {
    return [
      `${APP_DOMAIN} wants you to sign in with your ${chainLabel === 'solana' ? 'Solana' : 'Ethereum'} account:`,
      address,
      '',
      'Sign in to RizeOS — AI + Web3 Career Platform.',
      '',
      `URI: ${APP_URI}`,
      `Version: 1`,
      `Chain: ${chainLabel}`,
      `Nonce: ${nonce}`,
      `Issued At: ${issuedAt}`,
      `Expiration Time: ${expiresAt}`,
    ].join('\n');
  }

  /**
   * Validates the expiry timestamp embedded in the stored message.
   * Secondary defense — primary is DB TTL on wallet_nonces.
   */
  _assertMessageNotExpired(message) {
    const match = message.match(/Expiration Time: (.+)/);
    if (!match) return; // No expiry line = allow (legacy compat)

    const expiry = new Date(match[1].trim());
    if (isNaN(expiry.getTime())) return;

    if (Date.now() > expiry.getTime()) {
      throw new AppError('Sign-in message has expired. Request a new nonce.', 401, 'NONCE_EXPIRED');
    }
  }

  _issueTokens(user) {
    const payload = { sub: user.id, role: user.role };
    return {
      access_token: signAccess(payload),
      refresh_token: signRefresh(payload),
      token_type: 'Bearer',
      expires_in: 900,
    };
  }

  async _storeRefreshToken(userId, token) {
    try {
      const redis = getRedis();
      await redis.setEx(`refresh:${userId}`, 7 * 24 * 3600, token);
    } catch {
      logger.warn('Redis unavailable — refresh token not stored');
    }
  }

  async _assertRefreshTokenValid(userId, token) {
    try {
      const redis = getRedis();
      const stored = await redis.get(`refresh:${userId}`);
      // Detect refresh token reuse (rotation violation)
      if (stored && stored !== token) {
        // Invalidate all sessions for this user as a security measure
        await redis.del(`refresh:${userId}`);
        throw new AppError(
          'Refresh token reuse detected. All sessions invalidated.',
          401,
          'TOKEN_REUSE'
        );
      }
    } catch (err) {
      if (err instanceof AppError) throw err;
      logger.warn('Redis unavailable — skipping refresh token validation');
    }
  }

  async _rotateRefreshToken(userId, newToken) {
    await this._storeRefreshToken(userId, newToken);
  }

  async _tagNonceWithUserId(address, userId) {
    try {
      const redis = getRedis();
      await redis.setEx(`nonce_user:${address}`, NONCE_TTL_SECONDS, userId);
    } catch {
      logger.warn('Redis unavailable — nonce user tag not stored');
    }
  }

  /**
   * Ethereum signature verification using ethers.js v6.
   * Recovers the signer address from (message, signature) and compares.
   */
  _verifyEthereum(address, message, signature) {
    try {
      const recovered = ethers.verifyMessage(message, signature);
      return recovered.toLowerCase() === address.toLowerCase();
    } catch (err) {
      logger.warn('Ethereum signature verification error', { error: err.message });
      return false;
    }
  }

  /**
   * Solana signature verification using TweetNaCl.
   * Phantom signs with the wallet's ed25519 keypair.
   * Signature is expected as a base58-encoded string.
   */
  _verifySolana(address, message, signature) {
    try {
      const msgBytes = new TextEncoder().encode(message);
      // Phantom returns Uint8Array directly; bs58-encoded string from API
      const sigBytes = typeof signature === 'string'
        ? bs58.default ? bs58.default.decode(signature) : bs58.decode(signature)
        : Uint8Array.from(signature);
      const pubKeyBytes = typeof address === 'string'
        ? bs58.default ? bs58.default.decode(address) : bs58.decode(address)
        : Uint8Array.from(address);
      return nacl.sign.detached.verify(msgBytes, sigBytes, pubKeyBytes);
    } catch (err) {
      logger.warn('Solana signature verification error', { error: err.message });
      return false;
    }
  }

  _safeUser(user) {
    const { password_hash, ...safe } = user;
    return safe;
  }
}

module.exports = new AuthService();
