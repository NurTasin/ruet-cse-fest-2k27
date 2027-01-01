import { afterEach, describe, expect, it, vi } from 'vitest';
import { LlmClient, LlmError, isTransientLlmError } from '../src/agent/llm.js';
import { loadConfig } from '../src/config.js';
import { createApp, type AppInstance } from '../src/server.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function okCompletion(content: string, model: string, promptTokens = 1000, completionTokens = 500): Response {
  return jsonResponse({
    model,
    choices: [
      {
        finish_reason: 'stop',
        message: { content, tool_calls: [] },
      },
    ],
    usage: {
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      total_tokens: promptTokens + completionTokens,
    },
  });
}

describe('LlmClient primary + backup provider fallback', () => {
  const savedEnv: Record<string, string | undefined> = {};
  let app: AppInstance | null = null;

  const envKeys = [
    'LLM_API_KEY',
    'LLM_BASE_URL',
    'LLM_MODEL',
    'LLM_INPUT_COST_PER_M',
    'LLM_OUTPUT_COST_PER_M',
    'LLM_FALLBACK_API_KEY',
    'LLM_FALLBACK_BASE_URL',
    'LLM_FALLBACK_MODEL',
    'LLM_FALLBACK_INPUT_COST_PER_M',
    'LLM_FALLBACK_OUTPUT_COST_PER_M',
  ];

  afterEach(async () => {
    for (const k of envKeys) {
      if (k in savedEnv) {
        if (savedEnv[k] === undefined) delete process.env[k];
        else process.env[k] = savedEnv[k];
        delete savedEnv[k];
      }
    }
    if (app) {
      await app.fastify.close();
      app = null;
    }
  });

  function snapshotEnv() {
    for (const k of envKeys) {
      if (!(k in savedEnv)) savedEnv[k] = process.env[k];
    }
  }

  it('uses primary when it succeeds and calculates cost with primary rates', async () => {
    const calls: Array<{ url: string; auth: string | null; model: string }> = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { model: string };
      calls.push({
        url: String(input),
        auth: (init?.headers as Record<string, string>)?.Authorization ?? null,
        model: body.model,
      });
      return okCompletion('primary-ok', 'primary-model', 1_000_000, 1_000_000);
    }) as unknown as typeof fetch;

    const client = new LlmClient({
      apiKey: 'pk',
      baseUrl: 'https://primary.test/v1',
      model: 'primary-model',
      inputCostPerM: 0.1,
      outputCostPerM: 0.2,
      fallback: {
        apiKey: 'bk',
        baseUrl: 'https://backup.test/v1',
        model: 'backup-model',
        inputCostPerM: 1.0,
        outputCostPerM: 2.0,
      },
      retryDelaysMs: [1],
      fetchImpl,
    });

    expect(client.isConfigured).toBe(true);
    expect(client.hasFallback).toBe(true);
    const res = await client.chat([{ role: 'user', content: 'hi' }]);

    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual({
      url: 'https://primary.test/v1/chat/completions',
      auth: 'Bearer pk',
      model: 'primary-model',
    });
    expect(res.provider).toBe('primary');
    expect(res.content).toBe('primary-ok');
    expect(res.costUsd).toBe(0.3);
  });

  it('falls back to backup provider on HTTP 503 and 429 using backup credentials, URL, model, and cost rates', async () => {
    for (const status of [503, 429]) {
      const calls: Array<{ url: string; auth: string | null; model: string }> = [];
      const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { model: string };
        const url = String(input);
        calls.push({
          url,
          auth: (init?.headers as Record<string, string>)?.Authorization ?? null,
          model: body.model,
        });
        if (url.startsWith('https://primary.test')) {
          return jsonResponse({ error: 'busy' }, status);
        }
        return okCompletion('backup-ok', 'backup-model', 1_000_000, 1_000_000);
      }) as unknown as typeof fetch;

      const client = new LlmClient({
        apiKey: 'pk',
        baseUrl: 'https://primary.test/v1',
        model: 'primary-model',
        inputCostPerM: 0.1,
        outputCostPerM: 0.2,
        fallback: {
          apiKey: 'bk',
          baseUrl: 'https://backup.test/v1',
          model: 'backup-model',
          inputCostPerM: 1.5,
          outputCostPerM: 2.5,
        },
        retryDelaysMs: [1, 1, 1],
        fetchImpl,
      });

      const res = await client.chat([{ role: 'user', content: 'hi' }]);

      // Primary gets 1 initial attempt + 1 retry (primaryRetryCount default = 1), then backup succeeds
      expect(calls.map((c) => c.url)).toEqual([
        'https://primary.test/v1/chat/completions',
        'https://primary.test/v1/chat/completions',
        'https://backup.test/v1/chat/completions',
      ]);
      expect(calls[2]).toEqual({
        url: 'https://backup.test/v1/chat/completions',
        auth: 'Bearer bk',
        model: 'backup-model',
      });
      expect(res.provider).toBe('fallback');
      expect(res.content).toBe('backup-ok');
      expect(res.costUsd).toBe(4.0);
    }
  });

  it('immediately falls back on non-transient HTTP 401, 402, 404 without retrying primary', async () => {
    for (const status of [401, 402, 404]) {
      const calls: string[] = [];
      const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        calls.push(url);
        if (url.startsWith('https://primary.test')) {
          return jsonResponse({ error: `http-${status}` }, status);
        }
        return okCompletion('backup-ok', 'backup-model');
      }) as unknown as typeof fetch;

      const client = new LlmClient({
        apiKey: 'pk',
        baseUrl: 'https://primary.test',
        model: 'primary-model',
        fallback: {
          apiKey: 'bk',
          baseUrl: 'https://backup.test',
          model: 'backup-model',
        },
        retryDelaysMs: [1, 1],
        fetchImpl,
      });

      const res = await client.chat([{ role: 'user', content: 'hi' }]);
      expect(calls).toEqual([
        'https://primary.test/chat/completions',
        'https://backup.test/chat/completions',
      ]);
      expect(res.provider).toBe('fallback');
      expect(res.content).toBe('backup-ok');
    }
  });

  it('falls back immediately on timeout (AbortError) and retries then falls back on network error', async () => {
    const timeoutCalls: string[] = [];
    const timeoutFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      timeoutCalls.push(url);
      if (url.startsWith('https://primary.test')) {
        const err = new Error('The operation was aborted');
        err.name = 'AbortError';
        throw err;
      }
      return okCompletion('backup-after-timeout', 'backup-model');
    }) as unknown as typeof fetch;

    const timeoutClient = new LlmClient({
      apiKey: 'pk',
      baseUrl: 'https://primary.test',
      model: 'primary-model',
      fallback: { apiKey: 'bk', baseUrl: 'https://backup.test', model: 'backup-model' },
      retryDelaysMs: [1, 1],
      fetchImpl: timeoutFetch,
    });

    const timeoutRes = await timeoutClient.chat([{ role: 'user', content: 'hi' }]);
    expect(timeoutCalls).toEqual([
      'https://primary.test/chat/completions',
      'https://backup.test/chat/completions',
    ]);
    expect(timeoutRes.provider).toBe('fallback');

    const netCalls: string[] = [];
    const netFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      netCalls.push(url);
      if (url.startsWith('https://primary.test')) {
        throw new TypeError('fetch failed');
      }
      return okCompletion('backup-after-net', 'backup-model');
    }) as unknown as typeof fetch;

    const netClient = new LlmClient({
      apiKey: 'pk',
      baseUrl: 'https://primary.test',
      model: 'primary-model',
      fallback: { apiKey: 'bk', baseUrl: 'https://backup.test', model: 'backup-model' },
      retryDelaysMs: [1, 1],
      fetchImpl: netFetch,
    });

    const netRes = await netClient.chat([{ role: 'user', content: 'hi' }]);
    expect(netCalls).toEqual([
      'https://primary.test/chat/completions',
      'https://primary.test/chat/completions',
      'https://backup.test/chat/completions',
    ]);
    expect(netRes.provider).toBe('fallback');
  });

  it('falls back when primary returns HTTP 200 with error payload or empty choices', async () => {
    for (const badBody of [
      { error: { message: 'quota exceeded' } },
      { choices: [] },
    ]) {
      const calls: string[] = [];
      const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        calls.push(url);
        if (url.startsWith('https://primary.test')) {
          return jsonResponse(badBody, 200);
        }
        return okCompletion('backup-ok', 'backup-model');
      }) as unknown as typeof fetch;

      const client = new LlmClient({
        apiKey: 'pk',
        baseUrl: 'https://primary.test',
        model: 'primary-model',
        fallback: { apiKey: 'bk', baseUrl: 'https://backup.test', model: 'backup-model' },
        retryDelaysMs: [1],
        fetchImpl,
      });

      const res = await client.chat([{ role: 'user', content: 'hi' }]);
      expect(calls).toEqual([
        'https://primary.test/chat/completions',
        'https://backup.test/chat/completions',
      ]);
      expect(res.provider).toBe('fallback');
      expect(res.content).toBe('backup-ok');
    }
  });

  it('supports same-provider fallbackModel using primary key and baseUrl', async () => {
    const calls: Array<{ url: string; auth: string | null; model: string }> = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { model: string };
      calls.push({
        url: String(input),
        auth: (init?.headers as Record<string, string>)?.Authorization ?? null,
        model: body.model,
      });
      if (body.model === 'deepseek-reasoner') {
        return jsonResponse({ error: 'overloaded' }, 503);
      }
      return okCompletion('fallback-model-ok', body.model);
    }) as unknown as typeof fetch;

    const client = new LlmClient({
      apiKey: 'same-key',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-reasoner',
      fallbackModel: 'deepseek-chat',
      retryDelaysMs: [1],
      fetchImpl,
    });

    expect(client.hasFallback).toBe(true);
    const res = await client.chat([{ role: 'user', content: 'hi' }]);
    expect(res.provider).toBe('fallback');
    expect(res.model).toBe('deepseek-chat');
    expect(calls[calls.length - 1]).toEqual({
      url: 'https://api.deepseek.com/chat/completions',
      auth: 'Bearer same-key',
      model: 'deepseek-chat',
    });
  });

  it('refuses to leak primary API key to a different host when fallback API key is empty', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const client = new LlmClient({
        apiKey: 'secret-primary-key',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
        fallback: {
          apiKey: '',
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4o-mini',
        },
      });

      expect(client.isConfigured).toBe(true);
      expect(client.hasFallback).toBe(false);
      expect(client.configuredProviders).toHaveLength(1);
      expect(warnSpy).toHaveBeenCalledTimes(1);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('runs in fallback-only mode when primary apiKey is empty and backup is configured', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('https://backup.test/v1/chat/completions');
      expect((init?.headers as Record<string, string>)?.Authorization).toBe('Bearer bk');
      return okCompletion('only-backup', 'backup-model');
    }) as unknown as typeof fetch;

    const client = new LlmClient({
      apiKey: '',
      baseUrl: 'https://primary.test',
      model: 'primary-model',
      fallback: {
        apiKey: 'bk',
        baseUrl: 'https://backup.test/v1',
        model: 'backup-model',
      },
      fetchImpl,
    });

    expect(client.isConfigured).toBe(true);
    expect(client.hasFallback).toBe(false);
    const res = await client.chat([{ role: 'user', content: 'hi' }]);
    expect(res.content).toBe('only-backup');
    expect(res.provider).toBe('fallback');
  });

  it('throws LlmError preserving transient flag when both providers fail', async () => {
    const transientFetch = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).startsWith('https://primary.test')) {
        return jsonResponse({ error: 'unauthorized' }, 401);
      }
      return jsonResponse({ error: 'unavailable' }, 503);
    }) as unknown as typeof fetch;

    const transientClient = new LlmClient({
      apiKey: 'pk',
      baseUrl: 'https://primary.test',
      model: 'primary-model',
      fallback: { apiKey: 'bk', baseUrl: 'https://backup.test', model: 'backup-model' },
      retryDelaysMs: [1],
      fetchImpl: transientFetch,
    });

    let transientErr: unknown;
    try {
      await transientClient.chat([{ role: 'user', content: 'hi' }]);
    } catch (err) {
      transientErr = err;
    }
    expect(transientErr).toBeInstanceOf(LlmError);
    expect(isTransientLlmError(transientErr)).toBe(true);
    expect((transientErr as Error).message).toContain('primary (primary-model)');
    expect((transientErr as Error).message).toContain('fallback (backup-model)');

    const fatalFetch = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).startsWith('https://primary.test')) {
        return jsonResponse({ error: 'unauthorized' }, 401);
      }
      return jsonResponse({ error: 'insufficient balance' }, 402);
    }) as unknown as typeof fetch;

    const fatalClient = new LlmClient({
      apiKey: 'pk',
      baseUrl: 'https://primary.test',
      model: 'primary-model',
      fallback: { apiKey: 'bk', baseUrl: 'https://backup.test', model: 'backup-model' },
      retryDelaysMs: [1],
      fetchImpl: fatalFetch,
    });

    let fatalErr: unknown;
    try {
      await fatalClient.chat([{ role: 'user', content: 'hi' }]);
    } catch (err) {
      fatalErr = err;
    }
    expect(fatalErr).toBeInstanceOf(LlmError);
    expect(isTransientLlmError(fatalErr)).toBe(false);
  });

  it('parses fallback env config (including 0 cost rates), isolates empty llmApiKey overrides, and reports /health status', async () => {
    snapshotEnv();
    process.env.LLM_API_KEY = 'env-primary-key';
    process.env.LLM_BASE_URL = 'https://primary.env/v1/';
    process.env.LLM_MODEL = 'env-primary-model';
    process.env.LLM_INPUT_COST_PER_M = '0';
    process.env.LLM_OUTPUT_COST_PER_M = '0.5';
    process.env.LLM_FALLBACK_API_KEY = 'env-backup-key';
    process.env.LLM_FALLBACK_BASE_URL = 'https://backup.env/v1///';
    process.env.LLM_FALLBACK_MODEL = 'env-backup-model';
    process.env.LLM_FALLBACK_INPUT_COST_PER_M = '0';
    process.env.LLM_FALLBACK_OUTPUT_COST_PER_M = '1.25';

    const cfg = loadConfig();
    expect(cfg.llmInputCostPerM).toBe(0);
    expect(cfg.llmOutputCostPerM).toBe(0.5);
    expect(cfg.llmFallbackApiKey).toBe('env-backup-key');
    expect(cfg.llmFallbackBaseUrl).toBe('https://backup.env/v1');
    expect(cfg.llmFallbackModel).toBe('env-backup-model');
    expect(cfg.llmFallbackInputCostPerM).toBe(0);
    expect(cfg.llmFallbackOutputCostPerM).toBe(1.25);

    const offlineCfg = loadConfig({ llmApiKey: '' });
    expect(offlineCfg.llmApiKey).toBe('');
    expect(offlineCfg.llmFallbackApiKey).toBe('');
    expect(offlineCfg.llmFallbackBaseUrl).toBe('');
    expect(offlineCfg.llmFallbackModel).toBe('');

    app = await createApp({
      dbPath: ':memory:',
      cityKey: 'k',
      llmApiKey: 'pk',
      llmBaseUrl: 'https://primary.test',
      llmModel: 'primary-model',
      llmFallbackApiKey: 'bk',
      llmFallbackBaseUrl: 'https://backup.test',
      llmFallbackModel: 'backup-model',
    });

    const healthRes = await app.fastify.inject({ method: 'GET', url: '/health' });
    expect(healthRes.statusCode).toBe(200);
    const body = healthRes.json() as { llm_configured: boolean; llm_fallback_configured: boolean };
    expect(body.llm_configured).toBe(true);
    expect(body.llm_fallback_configured).toBe(true);
  });
});
