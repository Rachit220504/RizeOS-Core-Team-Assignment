/**
 * aiCache.js — Dedicated AI response caching layer
 *
 * Design:
 *  - Content-addressed keys: same input → same cache key (SHA-256 hash)
 *  - Per-operation TTLs tuned to result stability
 *  - User-scoped invalidation (clear user's AI cache on profile change)
 *  - Graceful degradation: cache miss/error → falls through to LLM call
 *  - Cache key prefix namespacing: ai:{operation}:{hash}
 */

'use strict';

const crypto = require('crypto');
const { getRedis } = require('../config/redis');
const logger = require('../config/logger');

// ── TTL Constants (seconds) ─────────────────────────────────────────────────
const TTL = {
  PARSE:        86400,      // 24h — same resume text always produces same parse
  SCORE_RESUME: 43200,      // 12h — score can change if model tuned
  JOB_MATCH:    21600,       // 6h  — job posts update frequently
  SKILL_GAP:    43200,      // 12h
  ROADMAP:      43200,      // 12h — roadmaps are expensive to generate
  INTERVIEW_PREP: 86400,    // 24h — role/level combos are stable
  SKILLS_GAP:   43200,      // 12h
};

/**
 * Creates a deterministic SHA-256 hash of the input materials.
 * Accepts any number of string arguments.
 *
 * @param {...string} parts
 * @returns {string} 16-char hex prefix (sufficient for collision avoidance)
 */
function hashContent(...parts) {
  const combined = parts
    .map((p) => (typeof p === 'object' ? JSON.stringify(p) : String(p ?? '')))
    .join('||');
  return crypto.createHash('sha256').update(combined).digest('hex').slice(0, 16);
}

/**
 * Builds a namespaced Redis cache key.
 *
 * @param {string} operation  — e.g. 'parse', 'score', 'match'
 * @param {string} hash       — content hash
 * @param {string} [userId]   — optional user scoping
 * @returns {string}
 */
function buildKey(operation, hash, userId) {
  return userId ? `ai:${operation}:u${userId}:${hash}` : `ai:${operation}:${hash}`;
}

/**
 * Generic AI cache wrapper. Attempts to fetch from Redis; on miss, calls fn()
 * and stores the result.
 *
 * @param {string}   operation  — short operation name
 * @param {string}   hash       — content hash
 * @param {number}   ttl        — TTL in seconds
 * @param {Function} fn         — async function that returns the AI result
 * @param {string}   [userId]   — for user-scoped keys
 * @returns {Promise<{result: any, cached: boolean}>}
 */
async function cacheAI(operation, hash, ttl, fn, userId) {
  const key = buildKey(operation, hash, userId);
  let redis;

  try {
    redis = getRedis();
  } catch {
    // Redis not available — bypass cache
    logger.debug('aiCache: Redis unavailable, bypassing cache');
    const result = await fn();
    return { result, cached: false };
  }

  try {
    const cached = await redis.get(key);
    if (cached) {
      logger.debug(`aiCache: HIT ${key}`);
      return { result: JSON.parse(cached), cached: true };
    }
  } catch (err) {
    logger.warn('aiCache: Redis GET error, bypassing', { err: err.message });
    const result = await fn();
    return { result, cached: false };
  }

  // Cache miss — call LLM
  logger.debug(`aiCache: MISS ${key}`);
  const result = await fn();

  try {
    await redis.setEx(key, ttl, JSON.stringify(result));
  } catch (err) {
    logger.warn('aiCache: Redis SET error, result not cached', { err: err.message });
  }

  return { result, cached: false };
}

/**
 * Invalidates all AI cache keys for a specific user.
 * Called when user profile/skills are updated.
 *
 * @param {string} userId
 */
async function invalidateUserAICache(userId) {
  let redis;
  try { redis = getRedis(); } catch { return; }

  try {
    const pattern = `ai:*:u${userId}:*`;
    const keys = await redis.keys(pattern);
    if (keys.length) {
      await redis.del(keys);
      logger.info(`aiCache: Invalidated ${keys.length} keys for user ${userId}`);
    }
  } catch (err) {
    logger.warn('aiCache: invalidateUserAICache error', { err: err.message });
  }
}

/**
 * Invalidates a specific operation's cache for a user.
 *
 * @param {string} operation
 * @param {string} userId
 */
async function invalidateOperation(operation, userId) {
  let redis;
  try { redis = getRedis(); } catch { return; }

  try {
    const pattern = userId ? `ai:${operation}:u${userId}:*` : `ai:${operation}:*`;
    const keys = await redis.keys(pattern);
    if (keys.length) await redis.del(keys);
  } catch (err) {
    logger.warn('aiCache: invalidateOperation error', { err: err.message });
  }
}

/**
 * Returns cache statistics for monitoring.
 */
async function getCacheStats() {
  let redis;
  try { redis = getRedis(); } catch { return null; }
  try {
    const keys = await redis.keys('ai:*');
    const byOperation = {};
    for (const key of keys) {
      const op = key.split(':')[1] || 'unknown';
      byOperation[op] = (byOperation[op] || 0) + 1;
    }
    return { total: keys.length, byOperation };
  } catch {
    return null;
  }
}

module.exports = {
  hashContent,
  buildKey,
  cacheAI,
  invalidateUserAICache,
  invalidateOperation,
  getCacheStats,
  TTL,
};
