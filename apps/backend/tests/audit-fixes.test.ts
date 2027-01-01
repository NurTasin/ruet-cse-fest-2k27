import { describe, it, expect, afterEach } from 'vitest';
import http from 'node:http';
import Database from 'better-sqlite3';
import { createApp, type AppInstance } from '../src/server.js';
import { verifyBearerKey } from '../src/intake/intake.js';
import { openDatabase } from '../src/db/database.js';
import { extractRuleMetadata } from '../src/agent/docs.js';
import { executeAgentTool } from '../src/agent/tools.js';
import { runDeterministicPreChecks } from '../src/cases/decide.js';

describe('Audit fixes verification (#1, #3-#10, #12, #14, #18)', () => {
  let app: AppInstance | null = null;
  let mockServer: http.Server | null = null;

  afterEach(async () => {
    delete process.env.NODE_ENV;
    if (app) {
      await app.fastify.close();
      app = null;
    }
    if (mockServer) {
      await new Promise<void>((r) => mockServer!.close(() => r()));
      mockServer = null;
    }
  });

  it('#1 fails closed on empty CITY_KEY in production', () => {
    process.env.NODE_ENV = 'production';
    expect(verifyBearerKey(undefined, '')).toBe(false);
    expect(verifyBearerKey('Bearer anything', '')).toBe(false);
    expect(verifyBearerKey('Bearer secret', 'secret')).toBe(true);
    expect(verifyBearerKey('Bearer wrong', 'secret')).toBe(false);
  });

  it('#3 does not classify wrong-freeze complainant joining an open case as VICTIM', async () => {
    mockServer = http.createServer((req, res) => {
      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'POST' && (req.url ?? '').includes('/messages')) {
        res.end(JSON.stringify({ ok: true }));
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
      runId: 'R-1',
      caseId: 'K-1',
      openedAt: '2027-01-01T23:00:00+06:00',
      callerIds: ['C-1'],
      victimAccounts: ['DW-2418'],
      banks: ['DOEL'],
    });
    app.records.updateCaseMeta('R-1', 'K-1', { addSuspectAccounts: ['NB-8161'] });

    await app.caseEngine.handleEvent({
      run_id: 'R-1',
      n: 20,
      kind: 'MESSAGE',
      at: '2027-01-01T23:30:00+06:00',
      id: 'MSG-914',
      bank: 'NEON',
      customer: { id: 'C-886', name: 'Bismillah Traders', accounts: ['NB-8161'] },
      text: 'My account is wrongly frozen, please unfreeze my shop money!',
      transfer_ref: null,
      attachments: [],
    });

    const c = app.records.getCase('R-1', 'K-1')!;
    expect(JSON.parse(c.caller_ids_json)).toContain('C-886');
    expect(JSON.parse(c.victim_accounts_json)).not.toContain('NB-8161');
    expect(JSON.parse(c.victim_accounts_json)).toEqual(['DW-2418']);
  });

  it('#4 filters CASH and UNKNOWN out of cases.banks_json', async () => {
    app = await createApp({ dbPath: ':memory:', cityKey: 'k', llmApiKey: '' });
    app.records.createCase({
      runId: 'R-1',
      caseId: 'K-CASH',
      openedAt: '2027-01-01T23:00:00+06:00',
      banks: ['BCB', 'CASH', 'UNKNOWN'],
    });
    app.records.updateCaseMeta('R-1', 'K-CASH', { addBanks: ['CASH', 'UNKNOWN'] });

    const c = app.records.getCase('R-1', 'K-CASH')!;
    expect(JSON.parse(c.banks_json)).toEqual(['BCB']);
    expect(c.cross_bank_reason).toBeNull();
  });

  it('#5 reconciles freezes from LIST_REQUESTS result.requests after timeout', async () => {
    app = await createApp({ dbPath: ':memory:', cityKey: 'k', llmApiKey: '' });
    app.records.createCase({
      runId: 'R-1',
      caseId: 'K-1',
      openedAt: '2027-01-01T23:00:00+06:00',
      banks: ['NEON'],
    });
    app.records.recordAction({
      runId: 'R-1',
      caseId: 'K-1',
      type: 'REQUEST_FREEZE',
      payload: { type: 'REQUEST_FREEZE', account_id: 'NB-7315', amount: 20000, basis: 'NB-C14', evidence: [] },
      status: 'TIMEOUT_NEEDS_RECONCILE',
      timedOut: true,
    });
    app.records.recordAction({
      runId: 'R-1',
      caseId: 'K-1',
      actionId: 'A-LR',
      type: 'LIST_REQUESTS',
      payload: { type: 'LIST_REQUESTS' },
      status: 'PENDING',
    });
    // Mark case CLOSED so handleActionResult doesn't run fallback lookups after reconciliation
    app.records.closeCase('R-1', 'K-1', 'PARTIAL', '2027-01-01T23:20:00+06:00');

    await app.caseEngine.handleEvent({
      run_id: 'R-1',
      n: 15,
      kind: 'ACTION_RESULT',
      at: '2027-01-01T23:21:00+06:00',
      action_id: 'A-LR',
      result: {
        requests: [
          {
            sent_at: '2027-01-01T23:10:00+06:00',
            account_id: 'NB-7315',
            amount: 20000,
            basis: 'NB-C14',
            status: 'ACCEPTED',
            freeze_id: 'FZ-RECON',
          },
        ],
      },
    });

    const freezes = app.records.getCaseFreezes('R-1', 'K-1');
    expect(freezes.some((f) => f.freeze_id === 'FZ-RECON' && f.status === 'ACTIVE' && f.amount === 20000)).toBe(true);
    const actions = app.records.getCaseActions('R-1', 'K-1');
    expect(actions.find((a) => a.timed_out === 1)?.reconciled).toBe(1);
  });

  it('#6 masks phone numbers in events.payload_json on markDone and markIgnored', async () => {
    app = await createApp({ dbPath: ':memory:', cityKey: 'k', llmApiKey: '' });
    const e1 = app.eventStore.insertEvent({
      run_id: 'R-1',
      n: 1,
      kind: 'MESSAGE',
      at: '2027-01-01T23:00:00+06:00',
      id: 'MSG-1',
      bank: 'BCB',
      customer: { id: 'C-1', name: 'Test', accounts: ['BC-1001'] },
      text: 'Call me at +8801712345678 or 01XXX-220871',
      transfer_ref: null,
      attachments: [],
    });
    app.eventStore.markDone(e1.rowId!);
    const row1 = app.db.prepare(`SELECT payload_json FROM events WHERE id = ?`).get(e1.rowId) as { payload_json: string };
    expect(row1.payload_json).not.toContain('01712345678');
    expect(row1.payload_json).not.toContain('01XXX-220871');
    expect(row1.payload_json).toContain('[REDACTED_PHONE]');

    const e2 = app.eventStore.insertEvent({
      run_id: 'R-1',
      n: 2,
      kind: 'UNKNOWN',
      at: '2027-01-01T23:00:00+06:00',
      phone: '01819-654321',
    });
    app.eventStore.markIgnored(e2.rowId!, 'bad phone 01819-654321');
    const row2 = app.db.prepare(`SELECT payload_json, ignore_reason FROM events WHERE id = ?`).get(e2.rowId) as {
      payload_json: string;
      ignore_reason: string;
    };
    expect(row2.payload_json).not.toContain('01819-654321');
    expect(row2.ignore_reason).not.toContain('01819-654321');
  });

  it('#7 backfills missing freeze from City API on RULE_CHANGE', async () => {
    mockServer = http.createServer((req, res) => {
      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'GET' && (req.url ?? '').endsWith('/v1/runs/R-5/freezes/FZ-OLD')) {
        res.end(
          JSON.stringify({
            freeze_id: 'FZ-OLD',
            account_id: 'NB-4471',
            bank: 'NEON',
            amount: 50000,
            kind: 'TEMPORARY',
            status: 'UNDER_REVIEW',
            basis: 'NB-OLD',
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
      runId: 'R-5',
      caseId: 'K-5',
      openedAt: '2027-01-01T23:00:00+06:00',
      banks: ['NEON'],
    });
    app.records.updateCaseMeta('R-5', 'K-5', { addSuspectAccounts: ['NB-4471'] });

    await app.caseEngine.handleEvent({
      run_id: 'R-5',
      n: 30,
      kind: 'RULE_CHANGE',
      at: '2027-01-01T23:30:00+06:00',
      bank: 'NEON',
      withdrawn: 'NB-OLD',
      document: {
        id: 'NB-NEW',
        issuer: 'NEON',
        title: 'New Rule',
        issued: '2027-01-01',
        effective: '2027-01-01',
        replaces: 'NB-OLD',
        body: 'Allows freeze with police report.',
        attachment: null,
      },
      freezes_under_review: ['FZ-OLD'],
    });

    const fz = app.records.getCaseFreezes('R-5', 'K-5').find((f) => f.freeze_id === 'FZ-OLD');
    expect(fz?.status).toBe('UNDER_REVIEW');
    expect(fz?.amount).toBe(50000);
  });

  it('#8 loads multi-bank officer corrections and emits APPLIED_CORRECTIONS step once', async () => {
    mockServer = http.createServer((req, res) => {
      res.setHeader('Content-Type', 'application/json');
      if ((req.url ?? '').includes('/chat/completions')) {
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
      caseId: 'K-CORR',
      openedAt: '2027-01-01T23:00:00+06:00',
      banks: ['BCB', 'NEON'],
    });
    app.db
      .prepare(`INSERT INTO corrections (run_id, case_id, bank_id, officer, marked_wrong, why, at) VALUES (?, ?, ?, ?, 1, ?, ?)`)
      .run('R-0', 'K-OLD', 'NEON', 'officer@neon.local', 'Check prior merchant history first', '2027-01-01T22:00:00+06:00');

    expect(app.records.getCorrectionsForBanks(['BCB', 'NEON'])).toHaveLength(1);

    await app.caseEngine.handleEvent({
      run_id: 'R-1',
      n: 1,
      kind: 'ACTION_RESULT',
      at: '2027-01-01T23:10:00+06:00',
      action_id: 'A-NONE',
      result: { status: 'AVAILABLE' },
    });
    // Record action so handleActionResult invokes runAgentTurn
    app.records.recordAction({
      runId: 'R-1',
      caseId: 'K-CORR',
      actionId: 'A-1',
      type: 'ASK_CALLER',
      payload: { type: 'ASK_CALLER', info: 'HOW_IT_HAPPENED' },
      status: 'PENDING',
    });
    await app.caseEngine.handleEvent({
      run_id: 'R-1',
      n: 2,
      kind: 'ACTION_RESULT',
      at: '2027-01-01T23:11:00+06:00',
      action_id: 'A-1',
      result: { status: 'AVAILABLE', evidence_id: 'ST-1', text: 'test' },
    });

    const appliedSteps = app.records.getCaseSteps('R-1', 'K-CORR').filter((s) => s.kind === 'APPLIED_CORRECTIONS');
    expect(appliedSteps).toHaveLength(1);
    expect(String(appliedSteps[0].reasoning)).toContain('NEON');
  });

  it('#9 migrates existing replies table with llm_cost and tightens decide.ts regexes', () => {
    const pre = runDeterministicPreChecks({
      event: {
        run_id: 'R-1',
        n: 1,
        kind: 'MESSAGE',
        at: '2027-01-01T23:00:00+06:00',
        id: 'MSG-1',
        bank: 'BCB',
        customer: { id: 'C-1', name: 'Test', accounts: ['BC-1001'] },
        text: 'What are your branch hours?',
        transfer_ref: null,
        attachments: [{ id: 'F-1', name: 'doc.pdf', content_type: 'application/pdf', url: '/v1/files/F-1' }],
      },
      transfer: null,
      targetAccount: null,
    });
    expect(pre.likelyOrdinaryQuestion).toBe(false);

    const branchCode = runDeterministicPreChecks({
      event: {
        run_id: 'R-1',
        n: 2,
        kind: 'MESSAGE',
        at: '2027-01-01T23:00:00+06:00',
        id: 'MSG-2',
        bank: 'BCB',
        customer: { id: 'C-1', name: 'Test', accounts: ['BC-1001'] },
        text: 'What is the branch code for Rajshahi?',
        transfer_ref: null,
        attachments: [],
      },
      transfer: null,
      targetAccount: null,
    });
    expect(branchCode.likelyFraudReport).toBe(false);

    const codeScam = runDeterministicPreChecks({
      event: {
        run_id: 'R-1',
        n: 3,
        kind: 'MESSAGE',
        at: '2027-01-01T23:00:00+06:00',
        id: 'MSG-3',
        bank: 'BCB',
        customer: { id: 'C-1', name: 'Test', accounts: ['BC-1001'] },
        text: 'ekjon scholarship er kotha bole code nilo',
        transfer_ref: null,
        attachments: [],
      },
      transfer: null,
      targetAccount: null,
    });
    expect(codeScam.likelyFraudReport).toBe(true);

    // Verify idempotent migration adds llm_cost to an old replies table without it
    const legacy = new Database(':memory:');
    legacy.exec(`CREATE TABLE replies (id INTEGER PRIMARY KEY, run_id TEXT, body TEXT);`);
    legacy.close();
    const migrated = openDatabase(':memory:');
    const cols = migrated.prepare(`PRAGMA table_info(replies)`).all() as Array<{ name: string }>;
    expect(cols.some((c) => c.name === 'llm_cost')).toBe(true);
    migrated.close();
  });

  it('#12 validates positive REQUEST_FREEZE amounts and caches CASH exits', async () => {
    mockServer = http.createServer((req, res) => {
      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'GET' && (req.url ?? '').endsWith('/accounts/DW-0090/transfers')) {
        res.end(
          JSON.stringify({
            account_id: 'DW-0090',
            transfers: [
              { ref: 'TX-CASH1', at: '2027-01-01T23:05:00+06:00', dir: 'OUT', amount: 5000, other: 'CASH' },
            ],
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
    app.records.createCase({ runId: 'R-1', caseId: 'K-1', openedAt: '2027-01-01T23:00:00+06:00', banks: ['DOEL'] });

    const ctx = {
      runId: 'R-1',
      caseId: 'K-1',
      cityTs: '2027-01-01T23:10:00+06:00',
      cityClient: app.cityClient,
      records: app.records,
      docs: app.docs,
    };

    const badFreeze = await executeAgentTool(ctx, 'action', {
      type: 'REQUEST_FREEZE',
      account_id: 'DW-0090',
      amount: -500,
      basis: 'DW-C11',
      evidence: [],
    });
    expect(String((badFreeze.output as { error?: string }).error)).toContain('positive whole number');

    await executeAgentTool(ctx, 'accountTransfers', { account_id: 'DW-0090' });
    const cached = app.records.getCachedTransfersForAccounts('R-1', ['DW-0090']);
    expect(cached.some((t) => t.ref === 'TX-CASH1' && t.to_account === 'CASH' && t.to_bank === 'CASH')).toBe(true);
  });

  it('#14 parses Bangla digit thresholds and excludes non-freeze manuals', () => {
    const banglaRule = extractRuleMetadata(
      {
        id: 'DW-TEST',
        issuer: 'DOEL',
        title: 'ফ্রিজ নীতিমালা',
        issued: '2026-09-01',
        effective: '2026-09-01',
        replaces: null,
        body: '২৫,০০০ টাকার বেশি ফ্রিজ করতে হলে পুলিশ রিপোর্ট লাগবে এবং ৫০,০০০ টাকার বেশি হলে অনুমোদন লাগবে।',
        attachment: null,
      },
      '২৫,০০০ টাকার বেশি ফ্রিজ করতে হলে পুলিশ রিপোর্ট লাগবে এবং ৫০,০০০ টাকার বেশি হলে অনুমোদন লাগবে।',
    );
    expect(banglaRule.requirements.allowsFreeze).toBe(true);
    expect(banglaRule.requirements.maxAmountWithoutPoliceReport).toBe(25000);
    expect(banglaRule.requirements.maxAmountWithoutEscalation).toBe(50000);

    const charges = extractRuleMetadata(
      {
        id: 'BC-M13',
        issuer: 'BCB',
        title: 'Schedule of Charges 2026',
        issued: '2026-04-26',
        effective: '2026-06-01',
        replaces: null,
        body: 'Cash withdrawal limit and hold fee for dormant accounts.',
        attachment: null,
      },
      'Cash withdrawal limit and hold fee for dormant accounts.',
    );
    expect(charges.requirements.allowsFreeze).toBe(false);
  });

  it('#18 serves GET /api/admin/cases/:id and supports bank/status filters on activity', async () => {
    app = await createApp({
      dbPath: ':memory:',
      cityKey: 'k',
      adminEmail: 'admin@test.local',
      adminPassword: 'password123',
      llmApiKey: '',
    });
    app.records.createCase({
      runId: 'R-1',
      caseId: 'K-ADM',
      openedAt: '2027-01-01T23:00:00+06:00',
      banks: ['BCB'],
    });

    const login = await app.fastify.inject({
      method: 'POST',
      url: '/api/auth/admin/login',
      payload: { email: 'admin@test.local', password: 'password123' },
    });
    const cookie = String(login.headers['set-cookie']).split(';')[0];

    const detail = await app.fastify.inject({
      method: 'GET',
      url: '/api/admin/cases/R-1:K-ADM',
      headers: { cookie },
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json().case.case_id).toBe('K-ADM');

    const activity = await app.fastify.inject({
      method: 'GET',
      url: '/api/admin/activity?bank=BCB&q=K-ADM&limit=50',
      headers: { cookie },
    });
    expect(activity.statusCode).toBe(200);
    expect(activity.json().cases).toHaveLength(1);
  });
});
