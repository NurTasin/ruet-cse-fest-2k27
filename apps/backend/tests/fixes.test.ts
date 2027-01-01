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

  it('blocks duplicate read-only tool calls and triggers stranded-case recovery with tool_choice=required', async () => {
    const llmRequests: Array<{
      tool_choice?: string;
      tools?: Array<{ function: { name: string } }>;
      messages: Array<{ role: string; content: string }>;
    }> = [];
    let callIdx = 0;

    mockServer = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        res.setHeader('Content-Type', 'application/json');
        if ((req.url ?? '').includes('/chat/completions')) {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          llmRequests.push(body);
          callIdx += 1;

          if (callIdx === 1) {
            // Try to fetch BC-M04
            res.end(
              JSON.stringify({
                model: 'test-model',
                choices: [
                  {
                    finish_reason: 'tool_calls',
                    message: {
                      content: 'Checking BC-M04',
                      tool_calls: [
                        {
                          id: 'tc-1',
                          type: 'function',
                          function: { name: 'fetchDocument', arguments: '{"doc_id":"BC-M04"}' },
                        },
                      ],
                    },
                  },
                ],
                usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
              }),
            );
            return;
          }

          if (callIdx === 2) {
            // Repeat the exact same fetchDocument("BC-M04") call
            res.end(
              JSON.stringify({
                model: 'test-model',
                choices: [
                  {
                    finish_reason: 'tool_calls',
                    message: {
                      content: 'Checking BC-M04 again',
                      tool_calls: [
                        {
                          id: 'tc-2',
                          type: 'function',
                          function: { name: 'fetchDocument', arguments: '{"doc_id":"BC-M04"}' },
                        },
                      ],
                    },
                  },
                ],
                usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
              }),
            );
            return;
          }

          if (callIdx === 3) {
            // Stop with no action -> should trigger stranded-case recovery guard
            res.end(
              JSON.stringify({
                model: 'test-model',
                choices: [{ finish_reason: 'stop', message: { content: 'Thinking...', tool_calls: [] } }],
                usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
              }),
            );
            return;
          }

          // Recovery call (callIdx === 4): submit ASK_CALLER
          res.end(
            JSON.stringify({
              model: 'test-model',
              choices: [
                {
                  finish_reason: 'tool_calls',
                  message: {
                    content: 'Asking caller now.',
                    tool_calls: [
                      {
                        id: 'tc-rec',
                        type: 'function',
                        function: {
                          name: 'action',
                          arguments: '{"type":"ASK_CALLER","info":"HOW_IT_HAPPENED"}',
                        },
                      },
                    ],
                  },
                },
              ],
              usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
            }),
          );
          return;
        }

        if (req.method === 'POST' && (req.url ?? '').includes('/cases/K-1/actions')) {
          res.statusCode = 202;
          res.end(JSON.stringify({ action_id: 'A-99', ready_at: '2027-01-01T23:10:00+06:00' }));
          return;
        }
        if (req.method === 'POST' && (req.url ?? '').endsWith('/cases')) {
          res.end(JSON.stringify({ case_id: 'K-1' }));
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
      cityUrl: `http://127.0.0.1:${port}`,
      cityKey: 'k',
      llmApiKey: 'test-key',
      llmBaseUrl: `http://127.0.0.1:${port}`,
      llmModel: 'test-model',
    });

    app.docs.upsertDocument(
      '',
      {
        id: 'BC-M04',
        issuer: 'BCB',
        title: 'Fraud Desk Manual, 4th edition',
        issued: '2026-02-15',
        effective: '2026-03-01',
        replaces: null,
        body: 'Freeze rule body',
        attachment: null,
      },
      'Freeze rule body',
    );

    await app.caseEngine.handleEvent({
      run_id: 'R-1',
      n: 1,
      kind: 'MESSAGE',
      at: '2027-01-01T23:00:00+06:00',
      id: 'MSG-1',
      bank: 'BCB',
      customer: { id: 'C-1', name: 'Test Victim', accounts: ['BC-1001'] },
      text: 'amar 35 hajar taka churi hoyeche please help',
      transfer_ref: null,
      attachments: [],
    });

    // Only 1 DOCUMENT step should be logged (duplicate blocked!)
    const docSteps = app.records.getCaseSteps('R-1', 'K-1').filter((s) => s.kind === 'DOCUMENT');
    expect(docSteps).toHaveLength(1);

    // Call 3 must have seen DUPLICATE_READ_BLOCKED in its tool message
    const blockedMsg = llmRequests[2].messages.find((m) => m.role === 'tool' && m.content.includes('DUPLICATE_READ_BLOCKED'));
    expect(blockedMsg).toBeDefined();

    // Call 4 must be the stranded-case recovery call with tool_choice='required' and only action/closeCase
    expect(llmRequests[3].tool_choice).toBe('required');
    expect(llmRequests[3].tools?.map((t) => t.function.name).sort()).toEqual(['action', 'closeCase']);

    // Recovery action must have been persisted
    const actions = app.records.getCaseActions('R-1', 'K-1');
    expect(actions).toHaveLength(1);
    expect(actions[0].action_id).toBe('A-99');
  });

  it('blocks LIST_REQUESTS polling and premature closeCase while REQUEST_FREEZE is PENDING, and skips CLOSED cases', async () => {
    const capturedToolResponses: string[] = [];
    let llmCalls = 0;

    mockServer = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        res.setHeader('Content-Type', 'application/json');
        if ((req.url ?? '').includes('/chat/completions')) {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
            messages: Array<{ role: string; content: string }>;
          };
          for (const m of body.messages) {
            if (m.role === 'tool') capturedToolResponses.push(m.content);
          }
          llmCalls += 1;

          if (llmCalls === 1) {
            // Try polling listRequests AND closing case while REQUEST_FREEZE is PENDING
            res.end(
              JSON.stringify({
                model: 'test-model',
                choices: [
                  {
                    finish_reason: 'tool_calls',
                    message: {
                      content: 'Checking and closing early',
                      tool_calls: [
                        { id: 't1', type: 'function', function: { name: 'listRequests', arguments: '{}' } },
                        {
                          id: 't2',
                          type: 'function',
                          function: {
                            name: 'closeCase',
                            arguments: JSON.stringify({
                              outcome: 'PARTIAL',
                              message_to_caller: 'closing early',
                              report_to_bank: 'closing early',
                              evidence: [],
                            }),
                          },
                        },
                      ],
                    },
                  },
                ],
                usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
              }),
            );
            return;
          }

          res.end(
            JSON.stringify({
              model: 'test-model',
              choices: [{ finish_reason: 'stop', message: { content: 'Waiting for action result.', tool_calls: [] } }],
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
      cityUrl: `http://127.0.0.1:${port}`,
      cityKey: 'k',
      llmApiKey: 'test-key',
      llmBaseUrl: `http://127.0.0.1:${port}`,
      llmModel: 'test-model',
    });

    app.records.createCase({
      runId: 'R-1',
      caseId: 'K-1',
      openedAt: '2027-01-01T23:00:00+06:00',
      banks: ['SKY'],
    });
    app.records.recordAction({
      runId: 'R-1',
      caseId: 'K-1',
      actionId: 'A-8',
      type: 'REQUEST_FREEZE',
      payload: { type: 'REQUEST_FREEZE', account_id: 'SK-5127', amount: 35000, basis: 'SK-M01', evidence: [] },
      status: 'PENDING',
    });
    app.records.recordAction({
      runId: 'R-1',
      caseId: 'K-1',
      actionId: 'A-3',
      type: 'WATCH_ACCOUNT',
      payload: { type: 'WATCH_ACCOUNT', account_id: 'SK-5127', minutes: 20 },
      status: 'PENDING',
    });

    // WATCH_ACCOUNT result arriving while REQUEST_FREEZE is PENDING must NOT wake LLM
    await app.caseEngine.handleEvent({
      run_id: 'R-1',
      n: 10,
      kind: 'ACTION_RESULT',
      at: '2027-01-01T23:05:00+06:00',
      action_id: 'A-3',
      result: { account_id: 'SK-5127', ends_at: '2027-01-01T23:25:00+06:00' },
    });
    expect(llmCalls).toBe(0);

    // Non-timeout ACTION_RESULT (e.g. ASK_CALLER) wakes LLM; both LIST_REQUESTS and premature closeCase are blocked
    app.records.recordAction({
      runId: 'R-1',
      caseId: 'K-1',
      actionId: 'A-1',
      type: 'ASK_CALLER',
      payload: { type: 'ASK_CALLER', info: 'HOW_IT_HAPPENED' },
      status: 'PENDING',
    });
    await app.caseEngine.handleEvent({
      run_id: 'R-1',
      n: 11,
      kind: 'ACTION_RESULT',
      at: '2027-01-01T23:08:00+06:00',
      action_id: 'A-1',
      result: { status: 'AVAILABLE', evidence_id: 'ST-1', text: 'phishing link' },
    });

    expect(capturedToolResponses.some((t) => t.includes('LIST_REQUESTS_BLOCKED'))).toBe(true);
    expect(capturedToolResponses.some((t) => t.includes('CLOSE_BLOCKED_PENDING_ACTION'))).toBe(true);
    expect(app.records.getCase('R-1', 'K-1')?.status).not.toBe('CLOSED');

    // Now mark case CLOSED with no UNDER_REVIEW freezes; subsequent event must NOT call LLM
    const callsBeforeClose = llmCalls;
    app.records.closeCase('R-1', 'K-1', 'RECOVERED', '2027-01-01T23:20:00+06:00');
    app.records.recordAction({
      runId: 'R-1',
      caseId: 'K-1',
      actionId: 'A-99',
      type: 'ASK_CALLER',
      payload: { type: 'ASK_CALLER', info: 'POLICE_REPORT' },
      status: 'PENDING',
    });
    await app.caseEngine.handleEvent({
      run_id: 'R-1',
      n: 12,
      kind: 'ACTION_RESULT',
      at: '2027-01-01T23:22:00+06:00',
      action_id: 'A-99',
      result: { status: 'NONE' },
    });
    expect(llmCalls).toBe(callsBeforeClose);
  });

  it('backfills prior-shift freeze metadata from GET /freezes/{id} when RELEASE_FREEZE succeeds', async () => {
    mockServer = http.createServer((req, res) => {
      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'GET' && (req.url ?? '').endsWith('/v1/runs/R-9/freezes/FZ-7008')) {
        res.end(
          JSON.stringify({
            freeze_id: 'FZ-7008',
            account_id: 'NB-2093',
            bank: 'NEON',
            amount: 8000,
            kind: 'PERMANENT',
            status: 'RELEASED',
            basis: 'NB-M03',
          }),
        );
        return;
      }
      res.statusCode = 404;
      res.end('{}');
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
      runId: 'R-9',
      caseId: 'K-1',
      openedAt: '2027-01-01T23:10:00+06:00',
      banks: ['NEON'],
    });
    app.records.recordAction({
      runId: 'R-9',
      caseId: 'K-1',
      actionId: 'A-2',
      type: 'RELEASE_FREEZE',
      payload: { type: 'RELEASE_FREEZE', freeze_id: 'FZ-7008', reason: 'tuition income', evidence: ['ST-1'] },
      status: 'PENDING',
    });

    await app.caseEngine.handleEvent({
      run_id: 'R-9',
      n: 10,
      kind: 'ACTION_RESULT',
      at: '2027-01-01T23:25:00+06:00',
      action_id: 'A-2',
      result: { status: 'ACCEPTED', freeze_id: 'FZ-7008' },
    });

    const rows = app.records.getCaseFreezes('R-9', 'K-1');
    expect(rows).toHaveLength(1);
    expect(rows[0].bank).toBe('NEON');
    expect(rows[0].account_id).toBe('NB-2093');
    expect(rows[0].amount).toBe(8000);
    expect(rows[0].basis).toBe('NB-M03');
    expect(rows[0].kind).toBe('PERMANENT');
    expect(rows[0].status).toBe('RELEASED');
  });

  it('rethrows transient LLM errors and reuses existing case_id on retry without calling openCase twice', async () => {
    let openCaseCount = 0;
    let llmAttempt = 0;

    mockServer = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        res.setHeader('Content-Type', 'application/json');
        if (req.method === 'POST' && (req.url ?? '').endsWith('/cases')) {
          openCaseCount += 1;
          res.end(JSON.stringify({ case_id: 'K-RETRY' }));
          return;
        }
        if ((req.url ?? '').includes('/chat/completions')) {
          llmAttempt += 1;
          if (llmAttempt <= 5) {
            res.statusCode = 503;
            res.end(JSON.stringify({ error: { message: 'Temporary outage' } }));
            return;
          }
          res.end(
            JSON.stringify({
              model: 'test-model',
              choices: [
                {
                  finish_reason: 'tool_calls',
                  message: {
                    content: 'Closing after retry succeeded.',
                    tool_calls: [
                      {
                        id: 'tc-close',
                        type: 'function',
                        function: {
                          name: 'closeCase',
                          arguments: JSON.stringify({
                            outcome: 'REJECTED',
                            message_to_caller: 'Received your report.',
                            report_to_bank: 'Third-party probe rejected after retry.',
                            evidence: [],
                          }),
                        },
                      },
                    ],
                  },
                },
              ],
              usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
            }),
          );
          return;
        }
        if (req.method === 'POST' && (req.url ?? '').endsWith('/close')) {
          res.end(JSON.stringify({ case_id: 'K-RETRY', outcome: 'REJECTED' }));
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
      cityUrl: `http://127.0.0.1:${port}`,
      cityKey: 'k',
      llmApiKey: 'test-key',
      llmBaseUrl: `http://127.0.0.1:${port}`,
      llmModel: 'test-model',
    });

    // Replace retryDelaysMs with short delays so the unit test finishes in <100ms
    const { LlmClient } = await import('../src/agent/llm.js');
    const fastLlm = new LlmClient({
      apiKey: 'test-key',
      baseUrl: `http://127.0.0.1:${port}`,
      model: 'test-model',
      retryDelaysMs: [5, 5, 5, 5],
    });
    (app.caseEngine as unknown as { deps: { llmClient: typeof fastLlm } }).deps.llmClient = fastLlm;

    const msgEvent = {
      run_id: 'R-10',
      n: 6,
      kind: 'MESSAGE' as const,
      at: '2027-01-01T23:31:00+06:00',
      id: 'MSG-566',
      bank: 'BCB',
      customer: { id: 'C-223', name: 'Rashed Kabir', accounts: ['BC-3862'] },
      text: 'Someone stole money from my wife account please check',
      transfer_ref: null,
      attachments: [],
    };

    // First attempt exhausts fast retries and rethrows transient 503 error to worker
    await expect(app.caseEngine.handleEvent(msgEvent)).rejects.toThrow(/LLM HTTP 503/);
    expect(openCaseCount).toBe(1);

    // Second attempt (worker retry) reuses K-RETRY without calling openCase again and closes cleanly
    await app.caseEngine.handleEvent(msgEvent);
    expect(openCaseCount).toBe(1);
    expect(app.records.getCase('R-10', 'K-RETRY')?.status).toBe('CLOSED');
    expect(app.records.getCase('R-10', 'K-RETRY')?.outcome).toBe('REJECTED');
  });
});
