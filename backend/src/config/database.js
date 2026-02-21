const { Pool } = require('pg');
const logger = require('./logger');

const pool = new Pool({
  host: process.env.DB_HOST,
  port: parseInt(process.env.DB_PORT || '5432'),
  database: process.env.DB_NAME,
  user: process.env.DB_USER,
  password: process.env.DB_PASS,
  max: parseInt(process.env.DB_POOL_MAX || '20'),
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 2000,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: true } : false,
});

pool.on('error', (err) => logger.error('Unexpected PostgreSQL error', err));

async function connectDB() {
  const client = await pool.connect();
  logger.info('PostgreSQL connected');
  client.release();
}

/**
 * Execute a parameterized query
 * @param {string} text
 * @param {any[]} params
 */
async function query(text, params) {
  const start = Date.now();
  const res = await pool.query(text, params);
  const duration = Date.now() - start;
  logger.debug('DB query', { text, duration, rows: res.rowCount });
  return res;
}

/**
 * Get a client from the pool (for transactions)
 */
async function getClient() {
  const client = await pool.connect();
  const origQuery = client.query.bind(client);
  const origRelease = client.release.bind(client);

  const timeout = setTimeout(() => {
    logger.error('Client checked out for too long!');
    client.release();
  }, 5000);

  client.query = (...args) => { clearTimeout(timeout); return origQuery(...args); };
  client.release = () => { clearTimeout(timeout); origRelease(); };

  return client;
}

module.exports = { pool, connectDB, query, getClient };
