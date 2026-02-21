const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');
const morgan = require('morgan');
const hpp = require('hpp');

const { rateLimiter, authRateLimiter } = require('./middleware/rateLimiter');
const { errorHandler } = require('./middleware/errorHandler');
const { notFound } = require('./middleware/notFound');
const routes = require('./api/routes');
const logger = require('./config/logger');

const app = express();

// ─── Stripe Webhook (raw body — MUST come before express.json) ───────────────
// This endpoint receives raw bytes for HMAC signature verification.
app.post(
  '/api/v1/tokens/purchase/webhook',
  express.raw({ type: 'application/json' }),
  (req, res, next) => {
    req.rawBody = req.body;  // stash before json() can re-parse
    next();
  },
  require('./api/controllers/token.controller').stripeWebhook,
);

// ─── Security Headers ────────────────────────────────────────────────────────
app.use(helmet());
app.use(hpp());

// ─── CORS ────────────────────────────────────────────────────────────────────
app.use(cors({
  origin: process.env.ALLOWED_ORIGINS?.split(',') || ['http://localhost:3000'],
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  allowedHeaders: ['Content-Type', 'Authorization', 'x-wallet-signature'],
}));

// ─── Body Parsing & Compression ──────────────────────────────────────────────
app.use(compression());
app.use(express.json({ limit: '10kb' }));
app.use(express.urlencoded({ extended: true, limit: '10kb' }));

// ─── HTTP Logging ─────────────────────────────────────────────────────────────
app.use(morgan('combined', { stream: { write: (msg) => logger.http(msg.trim()) } }));

// ─── Global Rate Limit ───────────────────────────────────────────────────────
app.use('/api/', rateLimiter);
app.use('/api/auth/', authRateLimiter);

// ─── Health Check ─────────────────────────────────────────────────────────────
app.get('/health', (req, res) => res.json({ status: 'ok', ts: Date.now() }));

// ─── API Routes ───────────────────────────────────────────────────────────────
app.use('/api/v1', routes);

// ─── Error Handling ───────────────────────────────────────────────────────────
app.use(notFound);
app.use(errorHandler);

module.exports = app;
