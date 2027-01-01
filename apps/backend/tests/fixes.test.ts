import { describe, it, expect, afterEach } from 'vitest';
import http from 'node:http';
import { createApp, type AppInstance } from '../src/server.js';
import { executeAgentTool } from '../src/agent/tools.js';

describe('Run 5 regression fixes', () => {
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

  it('allows calling listRequests multiple times without idempotency_key UNIQUE constraint error', async () => {
    let seq = 1;
    mockServer = http.createServer((req, res) => {
      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'POST' && (req.url ?? '').includes('/actions')) {
        res.statusCode = 202;
        res.end(JSON.stringify({ action_id: `A-${seq++}`, ready_at: '2027-01-01T23:05:00+06:00' }));
        return;
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ error: 'NOT_FOUND' }));
    });
    await new Promise<void>((r) => mockServer!.listen(0, '127.0.0.1', () => r()));
    const { port } = mockServer.address() as { port: number };

    app = await createApp({
      dbPath: ':memory:',
      cityUrl: `http://127.0.0.1:${port}`,
      cityKey: 'k',
      llmApiKey: '',
    });
    app.records.createCase({
      runId: 'R-1',
      caseId: 'K-1',
      openedAt: '2027-01-01T23:00:00+06:00',
      banks: ['NEON'],
    });

    const ctx = {
      runId: 'R-1',
      caseId: 'K-1',
      cityTs: '2027-01-01T23:01:00+06:00',
      cityClient: app.cityClient,
      records: app.records,
      docs: app.docs,
    };

    const first = await executeAgentTool(ctx, 'listRequests', {});
    const second = await executeAgentTool(ctx, 'listRequests', {});

    expect((first.output as { action_id?: string }).action_id).toBe('A-1');
    expect((second.output as { action_id?: string }).action_id).toBe('A-2');
    expect(app.records.getCaseActions('R-1', 'K-1')).toHaveLength(2);
  });

  it('deduplicates STARTING -> ACTIVE/REJECTED freeze rows and preserves ACTIVE status on rejected RELEASE_FREEZE', async () => {
    app = await createApp({ dbPath: ':memory:', cityKey: 'k', llmApiKey: '' });
    app.records.createCase({
      runId: 'R-1',
      caseId: 'K-2',
      openedAt: '2027-01-01T23:00:00+06:00',
      banks: ['NEON', 'DOEL'],
    });

    // 1. REQUEST_FREEZE submitted -> STARTING row (freeze_id null)
    app.records.upsertFreeze({
      runId: 'R-1',
      caseId: 'K-2',
      bank: 'NEON',
      accountId: 'NB-7315',
      amount: 20000,
      basis: 'NB-M03',
      status: 'STARTING',
    });
    expect(app.records.getCaseFreezes('R-1', 'K-2')).toHaveLength(1);

    // 2. ACTION_RESULT arrives with FZ-1 -> promotes STARTING row in place (still 1 row!)
    app.records.upsertFreeze({
      runId: 'R-1',
      caseId: 'K-2',
      freezeId: 'FZ-1',
      bank: 'NEON',
      accountId: 'NB-7315',
      amount: 20000,
      basis: 'NB-M03',
      kind: 'PERMANENT',
      status: 'ACTIVE',
    });
    const afterAccept = app.records.getCaseFreezes('R-1', 'K-2');
    expect(afterAccept).toHaveLength(1);
    expect(afterAccept[0].freeze_id).toBe('FZ-1');
    expect(afterAccept[0].status).toBe('ACTIVE');

    // 3. Rejected RELEASE_FREEZE via handleEvent preserves status = 'ACTIVE' and records reject_reason
    app.records.recordAction({
      runId: 'R-1',
      caseId: 'K-2',
      actionId: 'A-18',
      type: 'RELEASE_FREEZE',
      payload: { type: 'RELEASE_FREEZE', freeze_id: 'FZ-1', reason: 'test', evidence: [] },
      status: 'PENDING',
    });
    await app.caseEngine.handleEvent({
      run_id: 'R-1',
      n: 20,
      kind: 'ACTION_RESULT',
      at: '2027-01-01T23:40:00+06:00',
      action_id: 'A-18',
      result: { status: 'REJECTED', reason: 'EVIDENCE_MISSING' },
    });
    const afterReject = app.records.getCaseFreezes('R-1', 'K-2');
    expect(afterReject).toHaveLength(1);
    expect(afterReject[0].status).toBe('ACTIVE');
    expect(String(afterReject[0].reject_reason)).toContain('EVIDENCE_MISSING');

    // 4. Rejected REQUEST_FREEZE updates pending STARTING row in place (no duplicate row)
    app.records.upsertFreeze({
      runId: 'R-1',
      caseId: 'K-2',
      bank: 'DOEL',
      accountId: 'DW-6652',
      amount: 12000,
      basis: 'DW-M02',
      status: 'STARTING',
    });
    app.records.upsertFreeze({
      runId: 'R-1',
      caseId: 'K-2',
      bank: 'DOEL',
      accountId: 'DW-6652',
      amount: 12000,
      basis: 'DW-M02',
      status: 'REJECTED',
      rejectReason: 'BASIS_INVALID',
    });
    const doelRows = app.records.getCaseFreezes('R-1', 'K-2').filter((f) => f.account_id === 'DW-6652');
    expect(doelRows).toHaveLength(1);
    expect(doelRows[0].status).toBe('REJECTED');
    expect(doelRows[0].reject_reason).toBe('BASIS_INVALID');
  });

  it('includes all caller message_ids and already-read documents in runAgentTurn system prompt', async () => {
    const capturedBodies: Array<{ messages: Array<{ role: string; content: string }> }> = [];
    mockServer = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        if ((req.url ?? '').includes('/chat/completions')) {
          capturedBodies.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
          res.setHeader('Content-Type', 'application/json');
          res.end(
            JSON.stringify({
              model: 'test-model',
              choices: [{ finish_reason: 'stop', message: { content: 'Noted.', tool_calls: [] } }],
              usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
            }),
          );
          return;
        }
        res.statusCode = 404;
        res.end('{}');
      });
    });
    await new Promise<void>((r) => mockServer!.listen(0, '127.0.0.1', () => r()));
    const { port } = mockServer.address() as { port: number };

    app = await createApp({
      dbPath: ':memory:',
      cityKey: 'k',
      llmApiKey: 'test-key',
      llmBaseUrl: `http://127.0.0.1:${port}`,
      llmModel: 'test-model',
    });

    app.records.createCase({
      runId: 'R-1',
      caseId: 'K-2',
      openedAt: '2027-01-01T23:00:00+06:00',
      banks: ['DOEL', 'NEON'],
      callerIds: ['C-142', 'C-886'],
      messageIds: ['MSG-496', 'MSG-914'],
    });
    app.records.saveMessage({
      runId: 'R-1',
      messageId: 'MSG-496',
      caseId: 'K-2',
      bank: 'DOEL',
      customerId: 'C-142',
      customerName: 'Abdul Mannan',
      customerAccounts: ['DW-2418'],
      text: 'lottery scam 12000',
      transferRef: 'TX-9008691',
    });
    app.records.saveMessage({
      runId: 'R-1',
      messageId: 'MSG-914',
      caseId: 'K-2',
      bank: 'NEON',
      customerId: 'C-886',
      customerName: 'Bismillah Traders',
      customerAccounts: ['NB-8161'],
      text: 'my shop account is frozen wrongly',
    });
    app.docs.upsertDocument(
      '',
      {
        id: 'CN-03',
        issuer: 'CITY',
        title: 'City Notice 3: Stolen money and wrong freezes',
        issued: '2026-07-12',
        effective: '2026-07-20',
        replaces: null,
        body: 'An honest shopkeeper payment cannot be frozen.',
        attachment: null,
      },
      'An honest shopkeeper payment cannot be frozen.',
    );
    app.records.addCaseStep({
      runId: 'R-1',
      caseId: 'K-2',
      kind: 'DOCUMENT',
      tool: 'fetchDocument',
      input: { doc_id: 'CN-03' },
      documentIds: ['CN-03'],
      result: 'ACTIVE',
    });
    app.records.recordAction({
      runId: 'R-1',
      caseId: 'K-2',
      actionId: 'A-5',
      type: 'ASK_CALLER',
      payload: { type: 'ASK_CALLER', info: 'SOURCE_OF_MONEY', message_id: 'MSG-914' },
      status: 'PENDING',
    });

    await app.caseEngine.handleEvent({
      run_id: 'R-1',
      n: 30,
      kind: 'ACTION_RESULT',
      at: '2027-01-01T23:50:00+06:00',
      action_id: 'A-5',
      result: { status: 'AVAILABLE', evidence_id: 'ST-9', text: 'I am a shopkeeper' },
    });

    expect(capturedBodies.length).toBeGreaterThan(0);
    const sysPrompt = capturedBodies[0].messages[0].content;
    expect(sysPrompt).toContain('MSG-496');
    expect(sysPrompt).toContain('MSG-914');
    expect(sysPrompt).toContain('Bismillah Traders');
    expect(sysPrompt).toContain('CN-03');
    expect(sysPrompt).toContain('An honest shopkeeper payment cannot be frozen.');
    expect(sysPrompt).toContain('ALREADY-READ DOCUMENTS');
    expect(sysPrompt).toContain('PRIOR STEPS');

    const ev = app.records.getCaseEvidence('R-1', 'K-2').find((e) => e.evidence_id === 'ST-9');
    expect(ev?.source_message_id).toBe('MSG-914');
  });
});
