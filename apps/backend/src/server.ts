import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import { CityClient } from '@golden-hour/city-client';
import { loadConfig, type AppConfig } from './config.js';
import { openDatabase, type AppDatabase } from './db/database.js';
import { seedDatabase } from './db/seed.js';
import { RecordsService } from './records/records.js';
import { EventStore } from './intake/eventStore.js';
import { EventWorker } from './intake/worker.js';
import { registerIntakeRoutes } from './intake/intake.js';
import { LlmClient } from './agent/llm.js';
import { DocumentService } from './agent/docs.js';
import { CaseEngine } from './cases/caseEngine.js';
import { registerAuthRoutes } from './portal/auth.js';
import { registerAdminRoutes } from './portal/adminRoutes.js';
import { registerBankRoutes } from './portal/bankRoutes.js';

export interface AppInstance {
  fastify: FastifyInstance;
  db: AppDatabase;
  config: AppConfig;
  cityClient: CityClient;
  records: RecordsService;
  eventStore: EventStore;
  worker: EventWorker;
  docs: DocumentService;
  caseEngine: CaseEngine;
}

export async function createApp(overrides: Partial<AppConfig> = {}): Promise<AppInstance> {
  const config = loadConfig(overrides);
  const db = openDatabase(config.dbPath);
  seedDatabase(db, config);

  const cityClient = new CityClient({
    baseUrl: config.cityUrl,
    apiKey: config.cityKey,
  });

  const llmClient = new LlmClient({
    apiKey: config.llmApiKey,
    baseUrl: config.llmBaseUrl,
    model: config.llmModel,
    fallback: {
      apiKey: config.llmFallbackApiKey,
      baseUrl: config.llmFallbackBaseUrl,
      model: config.llmFallbackModel,
      inputCostPerM: config.llmFallbackInputCostPerM,
      outputCostPerM: config.llmFallbackOutputCostPerM,
    },
    maxConcurrency: config.llmMaxConcurrency,
    inputCostPerM: config.llmInputCostPerM,
    outputCostPerM: config.llmOutputCostPerM,
  });

  const visionClient = config.visionModel
    ? new LlmClient({
        apiKey: config.visionApiKey,
        baseUrl: config.visionBaseUrl || config.llmBaseUrl,
        model: config.visionModel,
      })
    : null;

  const records = new RecordsService(db);
  const docs = new DocumentService(db, visionClient);
  const eventStore = new EventStore(db);
  const caseEngine = new CaseEngine({
    config,
    cityClient,
    records,
    docs,
    llmClient,
    visionClient,
  });

  const worker = new EventWorker({
    eventStore,
    records,
    cityClient,
    concurrency: config.workerConcurrency,
    handler: (event) => caseEngine.handleEvent(event),
  });

  const fastify = Fastify({
    logger: process.env.NODE_ENV === 'test' ? false : { level: 'info' },
    bodyLimit: 1024 * 1024, // 1 MB per City API spec
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (isProd && config.corsOrigin === '*') {
    fastify.log.error('Refusing CORS_ORIGIN=* with credentials:true in production; CORS disabled.');
  }
  await fastify.register(cors, {
    origin:
      config.corsOrigin === '*'
        ? isProd
          ? false
          : true
        : config.corsOrigin.split(',').map((s) => s.trim()),
    credentials: true,
  });

  await fastify.register(cookie, {
    secret: config.sessionSecret,
  });

  fastify.get('/health', async () => {
    const activeRuns = records.getActiveRuns();
    return {
      status: 'ok',
      worker_alive: worker.isAlive,
      in_flight: worker.activeInFlight,
      active_runs: activeRuns.map((r) => r.run_id),
      llm_configured: llmClient.isConfigured,
      llm_fallback_configured: llmClient.hasFallback,
      indexed_documents: docs.countBaseDocuments(),
      event_counts: eventStore.countByStatus(),
    };
  });

  registerIntakeRoutes(fastify, {
    cityKey: config.cityKey,
    eventStore,
    worker,
  });

  registerAuthRoutes(fastify, db, {
    sameSite: config.cookieSameSite,
    secure: config.cookieSecure,
  });
  registerAdminRoutes(fastify, db);
  registerBankRoutes(fastify, db);

  fastify.addHook('onClose', async () => {
    worker.stop();
    db.close();
  });

  return {
    fastify,
    db,
    config,
    cityClient,
    records,
    eventStore,
    worker,
    docs,
    caseEngine,
  };
}
