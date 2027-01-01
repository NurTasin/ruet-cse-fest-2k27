import { describe, it, expect, afterEach } from 'vitest';
import http from 'node:http';
import { createApp, type AppInstance } from '../src/server.js';

describe('Restart recovery & run-scoped RULE_CHANGE isolation', () => {
  let app: AppInstance | null = null;
  let mockServer: http.Server | null = null;

  afterEach(async () => {
    if (app) {
      await app.fastify.close();
      app = null;
    }
    if (mockServer) {
      await new Promise<void>((r) => mockServer!.close(() => r()));
      mockServer = null;
    }
  });

  it('re-queues in-flight events and catches up from /inbox?after={n} on boot', async () => {
    const mockEvents = [
      {
        run_id: 'R-9',
        n: 2,
        kind: 'RUN_STARTED',
        at: '2027-01-01T23:00:00+06:00',
        starts_at: '2027-01-01T23:00:00+06:00',
        ends_at: '2027-01-01T23:59:00+06:00',
        seconds_per_minute: 9,
      },
    ];

    let inboxAfterSeen: string | null = null;
    mockServer = http.createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      res.setHeader('Content-Type', 'application/json');
      if (url.pathname === '/v1/runs/R-9/inbox') {
        inboxAfterSeen = url.searchParams.get('after');
        res.end(JSON.stringify({ events: mockEvents }));
        return;
      }
      if (url.pathname === '/v1/documents') {
        res.end(JSON.stringify({ documents: [], total: 0, limit: 50, offset: 0, next: null }));
        return;
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ error: 'NOT_FOUND' }));
    });

    await new Promise<void>((r) => mockServer!.listen(0, '127.0.0.1', () => r()));
    const addr = mockServer.address() as { port: number };

    app = await createApp({
      dbPath: ':memory:',
      cityUrl: `http://127.0.0.1:${addr.port}`,
      cityKey: 'k',
      llmApiKey: '',
    });

    app.records.ensureRun('R-9', `http://127.0.0.1:${addr.port}`, 'JOINING');
    app.records.updateRunLastEventN('R-9', 1);

    // Simulate an event stuck in 'processing' before crash
    const { rowId } = app.eventStore.insertEvent({
      run_id: 'R-9',
      n: 1,
      kind: 'CUSTOM_CHECK',
      at: '2027-01-01T22:59:00+06:00',
    });
    app.db.prepare(`UPDATE events SET status = 'processing' WHERE id = ?`).run(rowId);

    const recovery = await app.worker.recoverOnBoot();
    expect(recovery.requeued).toBe(1);
    expect(recovery.caughtUp).toBe(1);
    expect(inboxAfterSeen).toBe('1');

    app.worker.start();
    await app.worker.waitForIdle();

    const runRow = app.db.prepare(`SELECT status FROM runs WHERE run_id = 'R-9'`).get() as { status: string };
    expect(runRow.status).toBe('RUNNING');
  });

  it('isolates RULE_CHANGE document overrides to that run only', async () => {
    app = await createApp({ dbPath: ':memory:', cityKey: 'k', llmApiKey: '' });

    app.docs.upsertDocument('', {
      id: 'NB-OLD',
      issuer: 'NEON',
      title: 'Old Freeze Rule',
      issued: '2026-01-01',
      effective: '2026-01-10',
      replaces: null,
      body: 'Allows temporary freeze with transfer trace and caller statement.',
      attachment: null,
    }, 'Allows temporary freeze with transfer trace and caller statement.');

    app.docs.applyRuleChange('R-1', {
      run_id: 'R-1',
      n: 5,
      kind: 'RULE_CHANGE',
      at: '2027-01-01T23:20:00+06:00',
      bank: 'NEON',
      withdrawn: 'NB-OLD',
      document: {
        id: 'NB-NEW',
        issuer: 'NEON',
        title: 'New Emergency Freeze Rule',
        issued: '2027-01-01',
        effective: '2027-01-01',
        replaces: 'NB-OLD',
        body: 'Requires police report for freezes over 25000 Tk.',
        attachment: null,
      },
      freezes_under_review: [],
    });

    const r1Rules = app.docs.getActiveFreezeRules('R-1', 'NEON').map((r) => r.docId);
    const r2Rules = app.docs.getActiveFreezeRules('R-2', 'NEON').map((r) => r.docId);

    expect(r1Rules).toContain('NB-NEW');
    expect(r1Rules).not.toContain('NB-OLD');
    expect(r2Rules).toContain('NB-OLD');
    expect(r2Rules).not.toContain('NB-NEW');
  });
});
