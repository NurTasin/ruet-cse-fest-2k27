import { createApp } from './server.js';

async function main() {
  const app = await createApp();

  if (process.env.NODE_ENV === 'production') {
    if (!app.config.cityKey) {
      throw new Error('CITY_KEY must be set in production (refusing to start with unauthenticated /events).');
    }
    if (!app.config.sessionSecret || app.config.sessionSecret === 'golden-hour-dev-secret-change-me') {
      throw new Error('SESSION_SECRET must be changed from the default dev secret in production.');
    }
    if (app.config.adminPassword === 'admin1234') {
      console.warn('[SECURITY] ADMIN_PASSWORD is using the default dev value in production; rotate it before submission.');
    }
    if (!app.config.llmApiKey) {
      console.warn('[CONFIG] LLM_API_KEY is empty; autonomous agent will run in deterministic fallback mode.');
    }
  }

  // Recover any in-flight events and catch up active runs from City /inbox?after=n
  app.worker.start();
  await app.worker.recoverOnBoot();

  await app.fastify.listen({
    port: app.config.port,
    host: app.config.host,
  });

  const primarySummary = app.config.llmApiKey ? app.config.llmModel : 'disabled';
  const fallbackSummary =
    app.config.llmFallbackApiKey || app.config.llmFallbackModel
      ? app.config.llmFallbackModel || app.config.llmModel
      : 'none';
  console.log(
    `Golden Hour backend listening on http://${app.config.host}:${app.config.port} (CITY_URL=${app.config.cityUrl}, LLM=${primarySummary}, FALLBACK=${fallbackSummary})`,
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
