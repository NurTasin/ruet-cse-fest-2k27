import { createApp } from './server.js';

async function main() {
  const app = await createApp();

  // Recover any in-flight events and catch up active runs from City /inbox?after=n
  app.worker.start();
  await app.worker.recoverOnBoot();

  await app.fastify.listen({
    port: app.config.port,
    host: app.config.host,
  });

  console.log(
    `Golden Hour backend listening on http://${app.config.host}:${app.config.port} (CITY_URL=${app.config.cityUrl})`,
  );

  const shutdown = async (signal: string) => {
    console.log(`Received ${signal}, shutting down gracefully...`);
    await app.fastify.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
