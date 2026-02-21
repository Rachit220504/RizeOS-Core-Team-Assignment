const { createClient } = require('redis');
const logger = require('./logger');

let client;

async function connectRedis() {
  if (!process.env.REDIS_URL) {
    logger.warn('REDIS_URL not set — Redis disabled');
    return;
  }
  client = createClient({ url: process.env.REDIS_URL });
  client.on('error', (err) => logger.error('Redis error', err));
  await client.connect();
  logger.info('Redis connected');
}

function getRedis() {
  if (!client) throw new Error('Redis not initialized');
  return client;
}

async function cache(key, ttlSeconds, fn) {
  if (!client) return fn();
  const cached = await client.get(key);
  if (cached) return JSON.parse(cached);
  const result = await fn();
  await client.setEx(key, ttlSeconds, JSON.stringify(result));
  return result;
}

async function invalidate(pattern) {
  if (!client) return;
  const keys = await client.keys(pattern);
  if (keys.length) await client.del(keys);
}

module.exports = { connectRedis, getRedis, cache, invalidate };
