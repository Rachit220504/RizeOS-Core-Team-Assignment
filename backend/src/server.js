require('dotenv').config();
const app = require('./app');
const { connectDB } = require('./config/database');
const { connectRedis } = require('./config/redis');
const logger = require('./config/logger');

const PORT = process.env.PORT || 5000;

async function bootstrap() {
  await connectDB();
  await connectRedis();

  const server = app.listen(PORT, () => {
    logger.info(`RizeOS API running on port ${PORT} [${process.env.NODE_ENV}]`);
  });

  // Start on-chain event listeners (non-blocking — degrades if ethers not installed)
  if (process.env.NODE_ENV !== 'test') {
    const tokenEvents = require('./blockchain/tokenEvents');
    tokenEvents.start().catch((err) => logger.warn({ err }, 'Token event listener startup failed'));

    // Graceful shutdown
    const shutdown = async (signal) => {
      logger.info(`${signal} received — shutting down gracefully`);
      await tokenEvents.stop();
      server.close(() => process.exit(0));
    };
    process.once('SIGTERM', () => shutdown('SIGTERM'));
    process.once('SIGINT',  () => shutdown('SIGINT'));
  }
}

bootstrap().catch((err) => {
  logger.error('Fatal startup error', err);
  process.exit(1);
});
