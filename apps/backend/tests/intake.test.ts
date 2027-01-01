import { describe, it, expect, afterEach } from 'vitest';
import { createApp, type AppInstance } from '../src/server.js';

describe('Intake API & dedup', () => {
  let app: AppInstance | null = null;

  afterEach(async () => {
    if (app) {
      await app.fastify.close();
      app = null;
    }
  });

  it('rejects invalid or missing Bearer key with 401', async () => {
    app = await createApp({
      dbPath: ':memory:',
      cityKey: 'secret-test-key',
      llmApiKey: '',
    });

    const noAuth = await app.fastify.inject({
      method: 'POST',
      url: '/events',
      payload: { run_id: 'R-0', n: 0, kind: 'CONNECTION_CHECK', at: '2027-01-01T00:00:00+06:00' },
    });
    expect(noAuth.statusCode).toBe(401);

    const badAuth = await app.fastify.inject({
      method: 'POST',
      url: '/events',
      headers: { authorization: 'Bearer wrong' },
      payload: { run_id: 'R-0', n: 0, kind: 'CONNECTION_CHECK', at: '2027-01-01T00:00:00+06:00' },
    });
    expect(badAuth.statusCode).toBe(401);
  });

  it('accepts repeated CONNECTION_CHECK events with 200', async () => {
    app = await createApp({
      dbPath: ':memory:',
      cityKey: 'secret-test-key',
      llmApiKey: '',
    });

    for (let i = 0; i < 3; i++) {
      const res = await app.fastify.inject({
        method: 'POST',
        url: '/events',
        headers: { authorization: 'Bearer secret-test-key' },
        payload: { run_id: 'R-0', n: 0, kind: 'CONNECTION_CHECK', at: '2027-01-01T00:00:00+06:00' },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().ok).toBe(true);
    }
  });

  it('deduplicates repeated (run_id, n, kind) events and returns 200 immediately', async () => {
    app = await createApp({
      dbPath: ':memory:',
      cityKey: 'secret-test-key',
      llmApiKey: '',
    });

    const event = {
      run_id: 'R-1',
      n: 10,
      kind: 'FUTURE_UNKNOWN_KIND',
      at: '2027-01-01T23:00:00+06:00',
    };

    const first = await app.fastify.inject({
      method: 'POST',
      url: '/events',
      headers: { authorization: 'Bearer secret-test-key' },
      payload: event,
    });
    expect(first.statusCode).toBe(200);
    expect(first.json().duplicate).toBe(false);

    const second = await app.fastify.inject({
      method: 'POST',
      url: '/events',
      headers: { authorization: 'Bearer secret-test-key' },
      payload: event,
    });
    expect(second.statusCode).toBe(200);
    expect(second.json().duplicate).toBe(true);

    app.worker.start();
    await app.worker.waitForIdle();

    const counts = app.eventStore.countByStatus();
    expect(counts.ignored).toBe(1);
    expect(counts.done).toBe(0);
  });

  it('reports health status', async () => {
    app = await createApp({ dbPath: ':memory:', cityKey: '', llmApiKey: '' });
    const res = await app.fastify.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe('ok');
  });
});
