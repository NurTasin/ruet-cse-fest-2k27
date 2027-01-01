import dotenv from 'dotenv';
import path from 'node:path';

dotenv.config();

export interface AppConfig {
  port: number;
  host: string;
  cityUrl: string;
  cityKey: string;
  dbPath: string;
  llmApiKey: string;
  llmBaseUrl: string;
  llmModel: string;
  llmFallbackApiKey: string;
  llmFallbackBaseUrl: string;
  llmFallbackModel: string;
  llmFallbackInputCostPerM: number;
  llmFallbackOutputCostPerM: number;
  llmMaxConcurrency: number;
  llmInputCostPerM: number;
  llmOutputCostPerM: number;
  visionApiKey: string;
  visionBaseUrl: string;
  visionModel: string;
  workerConcurrency: number;
  sessionSecret: string;
  cookieSameSite: 'lax' | 'none' | 'strict';
  cookieSecure: boolean;
  adminEmail: string;
  adminPassword: string;
  seedDemoBanks: boolean;
  corsOrigin: string;
}

function parseNumberEnv(raw: string | undefined, defaultValue: number): number {
  if (raw === undefined || raw.trim() === '') return defaultValue;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : defaultValue;
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const llmApiKey = process.env.LLM_API_KEY || process.env.DEEPSEEK_API_KEY || '';
  const llmBaseUrl = (
    process.env.LLM_BASE_URL ||
    process.env.DEEPSEEK_BASE_URL ||
    'https://api.deepseek.com'
  ).replace(/\/+$/, '');
  const llmModel = process.env.LLM_MODEL || process.env.DEEPSEEK_MODEL || 'deepseek-chat';
  const llmInputCostPerM = parseNumberEnv(process.env.LLM_INPUT_COST_PER_M, 0.14);
  const llmOutputCostPerM = parseNumberEnv(process.env.LLM_OUTPUT_COST_PER_M, 0.28);

  const disableEnvFallback =
    overrides.llmApiKey === '' &&
    overrides.llmFallbackApiKey === undefined &&
    overrides.llmFallbackModel === undefined;

  const llmFallbackApiKey = disableEnvFallback ? '' : process.env.LLM_FALLBACK_API_KEY || '';
  const llmFallbackBaseUrl = disableEnvFallback
    ? ''
    : (process.env.LLM_FALLBACK_BASE_URL || '').replace(/\/+$/, '');
  const llmFallbackModel = disableEnvFallback ? '' : process.env.LLM_FALLBACK_MODEL || '';
  const llmFallbackInputCostPerM = parseNumberEnv(
    process.env.LLM_FALLBACK_INPUT_COST_PER_M,
    llmInputCostPerM,
  );
  const llmFallbackOutputCostPerM = parseNumberEnv(
    process.env.LLM_FALLBACK_OUTPUT_COST_PER_M,
    llmOutputCostPerM,
  );

  return {
    port: Number(process.env.PORT || 3000),
    host: process.env.HOST || '0.0.0.0',
    cityUrl: (process.env.CITY_URL || 'http://localhost:12027').replace(/\/+$/, ''),
    cityKey: process.env.CITY_KEY || '',
    dbPath: process.env.DB_PATH || path.resolve(process.cwd(), 'data', 'golden-hour.db'),
    llmApiKey,
    llmBaseUrl,
    llmModel,
    llmFallbackApiKey,
    llmFallbackBaseUrl,
    llmFallbackModel,
    llmFallbackInputCostPerM,
    llmFallbackOutputCostPerM,
    llmMaxConcurrency: Math.max(1, Number(process.env.LLM_MAX_CONCURRENCY || 6)),
    llmInputCostPerM,
    llmOutputCostPerM,
    visionApiKey: process.env.VISION_API_KEY || llmApiKey || llmFallbackApiKey,
    visionBaseUrl: (process.env.VISION_BASE_URL || '').replace(/\/+$/, ''),
    visionModel: process.env.VISION_MODEL || '',
    workerConcurrency: Math.max(1, Number(process.env.WORKER_CONCURRENCY || 8)),
    sessionSecret: process.env.SESSION_SECRET || 'golden-hour-dev-secret-change-me',
    cookieSameSite:
      process.env.COOKIE_SAMESITE === 'none' || process.env.COOKIE_SAMESITE === 'strict'
        ? process.env.COOKIE_SAMESITE
        : 'lax',
    cookieSecure: (process.env.COOKIE_SECURE ?? 'false').toLowerCase() === 'true',
    adminEmail: process.env.ADMIN_EMAIL || 'admin@goldenhour.local',
    adminPassword: process.env.ADMIN_PASSWORD || 'admin1234',
    seedDemoBanks: (process.env.SEED_DEMO_BANKS ?? 'true').toLowerCase() !== 'false',
    corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
    ...overrides,
  };
}
