import { createApp } from './app.js';

const { app, config, repository, close } = createApp();

const server = app.listen(config.port, () => {
  console.log(
    `SAMADHAN API listening on port ${config.port} (env=${config.nodeEnv}, db=${repository.mode}, rateLimit=${config.rateLimitStore})`,
  );
});

async function shutdown(signal: string) {
  console.log(`Received ${signal}. Gracefully shutting down SAMADHAN API...`);
  server.close(async () => {
    await close();
    process.exit(0);
  });
}

process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});
process.on('SIGINT', () => {
  void shutdown('SIGINT');
});
