import { createApp } from './app.js';
import { loadConfig } from './config/env.js';
import { createLogger } from './logger.js';

function startServer() {
  const config = loadConfig();
  const secrets = [config.GEMINI_API_KEY, config.GROQ_API_KEY, config.SARVAM_API_KEY].filter(Boolean);
  const logger = createLogger({ level: config.LOG_LEVEL, secrets });

  const { app, router } = createApp({ config, logger });

  const server = app.listen(config.PORT, () => {
    logger.info(
      {
        port: config.PORT,
        nodeEnv: config.NODE_ENV,
        providers: router.getProvidersStatus().map((p) => ({ name: p.name, configured: p.configured, model: p.model }))
      },
      `multi-ai-router listening on port ${config.PORT}`
    );
  });

  function shutdown(signal) {
    logger.info({ signal }, 'Shutting down server gracefully');
    server.close(() => {
      logger.info('HTTP server closed');
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 5000).unref();
  }

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  return server;
}

startServer();
