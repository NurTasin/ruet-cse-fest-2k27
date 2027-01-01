import { describe, it, expect, afterEach } from 'vitest';
import http from 'node:http';
import { createApp, type AppInstance } from '../src/server.js';
import { maskDeep, maskPhoneNumbers } from '../src/records/privacy.js';
import { runDeterministicPreChecks } from '../src/cases/decide.js';
import { replyToCaselessMessage } from '../src/cases/reply.js';
import { executeAgentTool } from '../src/agent/tools.js';
import { extractRuleMetadata } from '../src/agent/docs.js';

function extractCookie(setCookie: string | string[] | undefined): string {
  if (!setCookie) return '';
  const first = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  return first.split(';')[0];
}

describe('QA hardening regression suite', () => {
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

  it('masks ASCII and Bangla phones without corrupting TX refs or Unix epochs', () => {
    const input =
      'Phones: 01XXX-130417 01XXX130417 +8801712345678 8801712-345678 01712-345-678 0171-2345678 ০১৭১২-৩৪৫৬৭৮ +৮৮০১৭১২৩৪৫৬৭৮ | Safe: TX-1712345678 1767260000 BC-1029 2027-01-01';
    const out = maskPhoneNumbers(input);
    expect(out).not.toContain('130417');
    expect(out).not.toContain('01712345678');
    expect(out).not.toContain('০১৭১২-৩৪৫৬৭৮');
    expect(out).not.toContain('৮৮০১৭১২৩৪৫৬৭৮');
    expect(out).toContain('TX-1712345678');
    expect(out).toContain('1767260000');
    expect(out).toContain('BC-1029');
    expect(out).toContain('2027-01-01');

    const deep = maskDeep({
      phone: '01711-223344',
      phone_number: '01811-223344',
      mobile: '01911-223344',
      contact_phone: '০১৭১২৩৪৫৬৭৮',
      registered_phone: '01XXX-998877',
      tx_ref: 'TX-1712345678',
    });
    expect(deep.phone).toBe('[REDACTED_PHONE]');
    expect(deep.phone_number).toBe('[REDACTED_PHONE]');
    expect(deep.mobile).toBe('[REDACTED_PHONE]');
    expect(deep.contact_phone).toBe('[REDACTED_PHONE]');
    expect(deep.registered_phone).toBe('[REDACTED_PHONE]');
    expect(deep.tx_ref).toBe('TX-1712345678');
  });

  it('prevents caseless fast-path false positives on Banglish fraud & attached disputes', () => {
    const base = {
      run_id: 'R-1',
      n: 1,
      kind: 'MESSAGE' as const,
      at: '2027-01-01T23:00:00+06:00',
      id: 'MSG-1',
      bank: 'BCB',
      customer: { id: 'C-1', name: 'Test', accounts: ['BC-1001'] },
      transfer_ref: null,
      attachments: [],
    };

    const cardBondho = runDeterministicPreChecks({
      event: { ...base, text: 'bhai amar card bondho koro pls, ami pathai nai' },
      transfer: null,
      targetAccount: null,
    });
    expect(cardBondho.likelyOrdinaryQuestion).toBe(false);
    expect(cardBondho.likelyFraudReport).toBe(true);

    const sellerScam = runDeterministicPreChecks({
      event: {
        ...base,
        text: 'online page e order disilam, taka pathanor por page bondho kore dise, amake thokiyese',
      },
      transfer: null,
      targetAccount: null,
    });
    expect(sellerScam.likelyCommercialDispute).toBe(false);
    expect(sellerScam.likelyFraudReport).toBe(true);

    const disputeWithTx = runDeterministicPreChecks({
      event: {
        ...base,
        text: 'late delivery for my order, refund please',
        transfer_ref: 'TX-12345',
      },
      transfer: null,
      targetAccount: null,
    });
    expect(disputeWithTx.likelyCommercialDispute).toBe(false);

    const realHours = runDeterministicPreChecks({
      event: { ...base, text: 'What are your branch opening hours on Thursday?' },
      transfer: null,
      targetAccount: null,
    });
    expect(realHours.likelyOrdinaryQuestion).toBe(true);
  });

  it('makes replyToCaselessMessage idempotent and masks phone numbers', async () => {
    const repliesSent: string[] = [];
    const llmPrompts: string[] = [];
    mockServer = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        res.setHeader('Content-Type', 'application/json');
        const body = Buffer.concat(chunks).toString('utf8');
        if ((req.url ?? '').includes('/reply')) {
          repliesSent.push(JSON.parse(body).message);
          res.end(JSON.stringify({ ok: true }));
          return;
        }
        if ((req.url ?? '').includes('/chat/completions')) {
          llmPrompts.push(body);
          res.end(
            JSON.stringify({
              model: 'test-model',
              choices: [
                {
                  finish_reason: 'stop',
                  message: { content: 'Call us after 9 AM (not 01712-345678).', tool_calls: [] },
                },
              ],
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
    app.records.ensureRun('R-1', `http://127.0.0.1:${port}`, 'RUNNING');

    const { LlmClient } = await import('../src/agent/llm.js');
    const llm = new LlmClient({
      apiKey: 'test-key',
      baseUrl: `http://127.0.0.1:${port}`,
      model: 'test-model',
    });

    const ev = {
      run_id: 'R-1',
      n: 1,
      kind: 'MESSAGE' as const,
      at: '2027-01-01T23:00:00+06:00',
      id: 'MSG-Q1',
      bank: 'BCB',
      customer: { id: 'C-1', name: 'Test', accounts: ['BC-1001'] },
      text: 'Branch hours? My number is 01712-345678',
      transfer_ref: null,
      attachments: [],
    };

    await replyToCaselessMessage({ cityClient: app.cityClient, records: app.records, llmClient: llm, event: ev, reason: 'ORDINARY_QUESTION' });
    await replyToCaselessMessage({ cityClient: app.cityClient, records: app.records, llmClient: llm, event: ev, reason: 'ORDINARY_QUESTION' });

    expect(repliesSent).toHaveLength(1);
    expect(repliesSent[0]).not.toContain('01712-345678');
    expect(llmPrompts[0]).not.toContain('01712-345678');
  });

  it('validates action tool args and avoids tagging non-path transfers as suspects', async () => {
    mockServer = http.createServer((req, res) => {
      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'GET' && (req.url ?? '').endsWith('/transfers/TX-SAL')) {
        res.end(
          JSON.stringify({
            ref: 'TX-SAL',
            at: '2027-01-01T10:00:00+06:00',
            amount: 45000,
            memo: 'Monthly salary',
            from_account: 'OH-EMP1',
            from_bank: 'OHB',
            to_account: 'BC-1001',
            to_bank: 'BCB',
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
      runId: 'R-1',
      caseId: 'K-VAL',
      openedAt: '2027-01-01T23:00:00+06:00',
      victimAccounts: ['BC-1001'],
      banks: ['BCB'],
    });
    const ctx = {
      runId: 'R-1',
      caseId: 'K-VAL',
      cityTs: '2027-01-01T23:01:00+06:00',
      cityClient: app.cityClient,
      records: app.records,
      docs: app.docs,
    };

    const badAsk = await executeAgentTool(ctx, 'action', { type: 'ASK_CALLER', info: 'OTP' });
    expect(String((badAsk.output as { error?: string }).error)).toContain('Invalid ASK_CALLER info');

    const badFreeze = await executeAgentTool(ctx, 'action', {
      type: 'REQUEST_FREEZE',
      account_id: 'NB-1002',
      amount: 5000,
    });
    expect(String((badFreeze.output as { error?: string }).error)).toContain('basis');

    const badType = await executeAgentTool(ctx, 'action', { type: 'NON_EXISTENT' });
    expect(String((badType.output as { error?: string }).error)).toContain('Invalid action type');

    await executeAgentTool(ctx, 'lookupTransfer', { ref: 'TX-SAL' });
    const c = app.records.getCase('R-1', 'K-VAL')!;
    expect(JSON.parse(c.suspect_accounts_json)).toEqual([]);
  });

  it('routes TRANSFER_SEEN via DONE WATCH_ACCOUNT action and serializes concurrent openCase', async () => {
    let openCalls = 0;
    let addMsgCalls = 0;
    mockServer = http.createServer((req, res) => {
      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'POST' && (req.url ?? '').endsWith('/cases')) {
        openCalls += 1;
        setTimeout(() => res.end(JSON.stringify({ case_id: `K-CONC-${openCalls}` })), 40);
        return;
      }
      if (req.method === 'POST' && (req.url ?? '').includes('/messages')) {
        addMsgCalls += 1;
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

    // 1. Concurrent messages from same customer must serialize and open only 1 case
    await Promise.all([
      app.caseEngine.handleEvent({
        run_id: 'R-C',
        n: 1,
        kind: 'MESSAGE',
        at: '2027-01-01T23:00:00+06:00',
        id: 'MSG-A',
        bank: 'BCB',
        customer: { id: 'C-SAME', name: 'Rahima', accounts: ['BC-1111'] },
        text: 'amar taka churi hoyeche please help',
        transfer_ref: null,
        attachments: [],
      }),
      app.caseEngine.handleEvent({
        run_id: 'R-C',
        n: 2,
        kind: 'MESSAGE',
        at: '2027-01-01T23:00:01+06:00',
        id: 'MSG-B',
        bank: 'BCB',
        customer: { id: 'C-SAME', name: 'Rahima', accounts: ['BC-1111'] },
        text: 'taratari freeze koren please',
        transfer_ref: null,
        attachments: [],
      }),
    ]);
    expect(openCalls).toBe(1);
    expect(addMsgCalls).toBe(1);

    // 2. TRANSFER_SEEN routes to K-WATCH2 even though WATCH_ACCOUNT is DONE and K-WATCH1 also lists DW-9999
    app.records.createCase({ runId: 'R-W', caseId: 'K-WATCH1', openedAt: '2027-01-01T23:00:00+06:00', banks: ['DOEL'] });
    app.records.updateCaseMeta('R-W', 'K-WATCH1', { addSuspectAccounts: ['DW-9999'] });
    app.records.createCase({ runId: 'R-W', caseId: 'K-WATCH2', openedAt: '2027-01-01T23:01:00+06:00', banks: ['DOEL'] });
    app.records.updateCaseMeta('R-W', 'K-WATCH2', { addSuspectAccounts: ['DW-9999'] });
    app.records.recordAction({
      runId: 'R-W',
      caseId: 'K-WATCH2',
      actionId: 'ACT-W2',
      type: 'WATCH_ACCOUNT',
      payload: { type: 'WATCH_ACCOUNT', account_id: 'DW-9999', minutes: 20 },
      status: 'DONE',
    });
    app.records.closeCase('R-W', 'K-WATCH2', 'RECOVERED', '2027-01-01T23:15:00+06:00');

    await app.caseEngine.handleEvent({
      run_id: 'R-W',
      n: 10,
      kind: 'TRANSFER_SEEN',
      at: '2027-01-01T23:10:00+06:00',
      action_id: 'ACT-W2',
      account_id: 'DW-9999',
      transfer: {
        ref: 'TX-HOP9',
        at: '2027-01-01T23:10:00+06:00',
        amount: 25000,
        memo: '',
        from_account: 'DW-9999',
        from_bank: 'DOEL',
        to_account: 'NB-7777',
        to_bank: 'NEON',
      },
    });

    expect(app.records.getCaseSteps('R-W', 'K-WATCH2').some((s) => s.kind === 'TRANSFER_SEEN')).toBe(true);
    expect(app.records.getCaseSteps('R-W', 'K-WATCH1').some((s) => s.kind === 'TRANSFER_SEEN')).toBe(false);
  });

  it('sorts active rules by effective date DESC, records withdrawn tombstones, and parses ৳ symbol', () => {
    const meta = extractRuleMetadata(
      {
        id: 'BC-T',
        issuer: 'BCB',
        title: 'Freeze Rule',
        issued: '2026-09-01',
        effective: '2026-09-01',
        replaces: null,
        body: 'Freezes above ৳50,000 require supervisor approval.',
        attachment: null,
      },
      'Freezes above ৳50,000 require supervisor approval.',
    );
    expect(meta.requirements.maxAmountWithoutEscalation).toBe(50000);

    return (async () => {
      app = await createApp({ dbPath: ':memory:', cityKey: 'k', llmApiKey: '' });
      app.docs.upsertDocument(
        '',
        {
          id: 'NB-C10',
          issuer: 'NEON',
          title: 'Older Freeze Rule',
          issued: '2026-05-01',
          effective: '2026-05-01',
          replaces: null,
          body: 'Allows temporary freeze.',
          attachment: null,
        },
        'Allows temporary freeze.',
      );
      app.docs.upsertDocument(
        '',
        {
          id: 'NB-C2',
          issuer: 'NEON',
          title: 'Newer Freeze Rule',
          issued: '2026-10-01',
          effective: '2026-10-01',
          replaces: null,
          body: 'Allows temporary freeze with updated proof.',
          attachment: null,
        },
        'Allows temporary freeze with updated proof.',
      );
      expect(app.docs.getActiveFreezeRules('R-1', 'NEON')[0].docId).toBe('NB-C2');

      app.docs.applyRuleChange('R-1', {
        run_id: 'R-1',
        n: 5,
        kind: 'RULE_CHANGE',
        at: '2027-01-01T23:20:00+06:00',
        bank: 'NEON',
        withdrawn: 'NB-UNSYNCED',
        document: {
          id: 'NB-NEW',
          issuer: 'NEON',
          title: 'Replacement Freeze Rule',
          issued: '2027-01-01',
          effective: '2027-01-01',
          replaces: 'NB-UNSYNCED',
          body: 'New freeze policy.',
          attachment: null,
        },
        freezes_under_review: [],
      });
      expect(app.docs.getDocById('R-1', 'NB-UNSYNCED')?.withdrawn_at).toBeTruthy();
      expect(app.docs.getDocById('R-2', 'NB-UNSYNCED')).toBeNull();
    })();
  });

  it('enforces exact-amount freeze promotion, /auth/me suspension, failure case filtering, linked-case RBAC, and notice limits', async () => {
    app = await createApp({
      dbPath: ':memory:',
      cityKey: 'k',
      adminEmail: 'admin@test.local',
      adminPassword: 'password123',
      llmApiKey: '',
    });

    // Exact amount promotion on concurrent freezes to same account
    app.records.createCase({ runId: 'R-1', caseId: 'K-OK', openedAt: '2027-01-01T23:00:00+06:00', banks: ['BCB'] });
    app.records.closeCase('R-1', 'K-OK', 'RECOVERED', '2027-01-01T23:05:00+06:00');
    app.records.createCase({ runId: 'R-1', caseId: 'K-FAIL', openedAt: '2027-01-01T23:06:00+06:00', banks: ['BCB', 'NEON'] });
    app.records.updateCaseMeta('R-1', 'K-FAIL', {
      addSuspectAccounts: ['NB-8888'],
      uncertaintyNotes: 'NB-8888 bal=95000 Tk unverified',
    });
    app.records.addEvidence('R-1', 'K-FAIL', 'NB-8888', 'ACCOUNT_CHECK', 'NB-8888 available ৳95,000');
    app.records.createCase({ runId: 'R-1', caseId: 'K-OTHER', openedAt: '2027-01-01T23:07:00+06:00', banks: ['OHB', 'NEON'] });
    app.records.updateCaseMeta('R-1', 'K-FAIL', { addLinkedCaseIds: ['K-OTHER'] });

    app.records.upsertFreeze({ runId: 'R-1', caseId: 'K-FAIL', bank: 'NEON', accountId: 'NB-8888', amount: 10000, status: 'STARTING' });
    app.records.upsertFreeze({ runId: 'R-1', caseId: 'K-FAIL', bank: 'NEON', accountId: 'NB-8888', amount: 20000, status: 'STARTING' });
    app.records.upsertFreeze({ runId: 'R-1', caseId: 'K-FAIL', freezeId: 'FZ-10K', bank: 'NEON', accountId: 'NB-8888', amount: 10000, status: 'ACTIVE' });
    const fzRows = app.records.getCaseFreezes('R-1', 'K-FAIL');
    expect(fzRows.find((f) => f.freeze_id === 'FZ-10K')?.amount).toBe(10000);
    expect(fzRows.find((f) => !f.freeze_id)?.amount).toBe(20000);

    const adminLogin = await app.fastify.inject({
      method: 'POST',
      url: '/api/auth/admin/login',
      payload: { email: 'admin@test.local', password: 'password123' },
    });
    const adminCookie = extractCookie(adminLogin.headers['set-cookie']);

    // only_failures=true must exclude clean RECOVERED K-OK
    const failAct = await app.fastify.inject({
      method: 'GET',
      url: '/api/admin/activity?only_failures=true',
      headers: { cookie: adminCookie },
    });
    const failIds = failAct.json().cases.map((c: { case_id: string }) => c.case_id);
    expect(failIds).toContain('K-FAIL');
    expect(failIds).not.toContain('K-OK');

    // BCB sees K-FAIL with foreign balance redacted and K-OTHER marked inaccessible
    const bcbLogin = await app.fastify.inject({
      method: 'POST',
      url: '/api/auth/banks/login',
      payload: { email: 'officer@bcb.local', password: 'bcb1234' },
    });
    const bcbCookie = extractCookie(bcbLogin.headers['set-cookie']);

    const bcbDetail = await app.fastify.inject({
      method: 'GET',
      url: '/api/bank/cases/R-1:K-FAIL',
      headers: { cookie: bcbCookie },
    });
    expect(bcbDetail.statusCode).toBe(200);
    expect(bcbDetail.json().case.linked_case_ids).toEqual(['K-OTHER']);
    expect(bcbDetail.json().case.accessible_linked_case_ids).toEqual([]);
    expect(bcbDetail.json().case.uncertainty_notes).toContain('[REDACTED_FOREIGN_BALANCE]');
    expect(bcbDetail.json().evidence[0].summary).toContain('[REDACTED_FOREIGN_BALANCE]');

    // Notice length cap
    const longNotice = await app.fastify.inject({
      method: 'POST',
      url: '/api/bank/notices',
      headers: { cookie: bcbCookie },
      payload: { body: 'x'.repeat(2500) },
    });
    expect(longNotice.statusCode).toBe(400);

    // Direct user suspension reflected by /api/auth/me
    app.db.prepare(`UPDATE portal_users SET suspended = 1 WHERE email = 'officer@bcb.local'`).run();
    const meRes = await app.fastify.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: bcbCookie },
    });
    expect(meRes.statusCode).toBe(403);
  });

  it('triggers stranded-case recovery when action returns error, and breaks out after closeCase', async () => {
    const llmRequests: Array<{ tool_choice?: string }> = [];
    let callIdx = 0;

    mockServer = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        res.setHeader('Content-Type', 'application/json');
        if ((req.url ?? '').includes('/chat/completions')) {
          llmRequests.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
          callIdx += 1;
          if (callIdx === 1) {
            // Submit an INVALID action (missing basis), then stop -> must still fire recovery!
            res.end(
              JSON.stringify({
                model: 'test-model',
                choices: [
                  {
                    finish_reason: 'tool_calls',
                    message: {
                      content: 'Trying freeze without basis',
                      tool_calls: [
                        {
                          id: 't1',
                          type: 'function',
                          function: {
                            name: 'action',
                            arguments: '{"type":"REQUEST_FREEZE","account_id":"NB-1001","amount":5000}',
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
          if (callIdx === 2) {
            res.end(
              JSON.stringify({
                model: 'test-model',
                choices: [{ finish_reason: 'stop', message: { content: 'Done.', tool_calls: [] } }],
                usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
              }),
            );
            return;
          }
          // Recovery call (callIdx === 3): closeCase AND trailing action in same batch -> trailing action must NOT execute!
          res.end(
            JSON.stringify({
              model: 'test-model',
              choices: [
                {
                  finish_reason: 'tool_calls',
                  message: {
                    content: 'Closing case',
                    tool_calls: [
                      {
                        id: 't-close',
                        type: 'function',
                        function: {
                          name: 'closeCase',
                          arguments: JSON.stringify({
                            outcome: 'REJECTED',
                            message_to_caller: 'Rejected.',
                            report_to_bank: 'Rejected.',
                            evidence: [],
                          }),
                        },
                      },
                      {
                        id: 't-after',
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
        if (req.method === 'POST' && (req.url ?? '').endsWith('/cases')) {
          res.end(JSON.stringify({ case_id: 'K-REC' }));
          return;
        }
        if (req.method === 'POST' && (req.url ?? '').endsWith('/close')) {
          res.end(JSON.stringify({ ok: true }));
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

    await app.caseEngine.handleEvent({
      run_id: 'R-1',
      n: 1,
      kind: 'MESSAGE',
      at: '2027-01-01T23:00:00+06:00',
      id: 'MSG-REC',
      bank: 'BCB',
      customer: { id: 'C-1', name: 'Test', accounts: ['BC-1001'] },
      text: 'someone stole money from me',
      transfer_ref: null,
      attachments: [],
    });

    expect(llmRequests).toHaveLength(3);
    expect(llmRequests[2].tool_choice).toBe('required');
    expect(app.records.getCase('R-1', 'K-REC')?.status).toBe('CLOSED');
    expect(app.records.getCase('R-1', 'K-REC')?.outcome).toBe('REJECTED');
    expect(app.records.getCaseActions('R-1', 'K-REC')).toHaveLength(0);
  });

  it('backfills FREEZE_LAPSED from City API and reconciles REJECTED in LIST_REQUESTS', async () => {
    mockServer = http.createServer((req, res) => {
      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'GET' && (req.url ?? '').endsWith('/v1/runs/R-L/freezes/FZ-MISS')) {
        res.end(
          JSON.stringify({
            freeze_id: 'FZ-MISS',
            account_id: 'NB-3333',
            bank: 'NEON',
            amount: 15000,
            kind: 'TEMPORARY',
            status: 'LAPSED',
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
    app.records.createCase({ runId: 'R-L', caseId: 'K-L', openedAt: '2027-01-01T23:00:00+06:00', banks: ['NEON'] });
    app.records.updateCaseMeta('R-L', 'K-L', { addSuspectAccounts: ['NB-3333'] });
    app.records.closeCase('R-L', 'K-L', 'PARTIAL', '2027-01-01T23:10:00+06:00');

    await app.caseEngine.handleEvent({
      run_id: 'R-L',
      n: 5,
      kind: 'FREEZE_LAPSED',
      at: '2027-01-01T23:15:00+06:00',
      freeze_id: 'FZ-MISS',
      account_id: 'NB-3333',
      amount: 15000,
    });
    const lapsed = app.records.getCaseFreezes('R-L', 'K-L').find((f) => f.freeze_id === 'FZ-MISS');
    expect(lapsed?.status).toBe('LAPSED');
    expect(lapsed?.amount).toBe(15000);

    // LIST_REQUESTS REJECTED updates STARTING row in place without duplicating PENDING rows
    app.records.upsertFreeze({ runId: 'R-L', caseId: 'K-L', bank: 'NEON', accountId: 'NB-4444', amount: 8000, status: 'STARTING' });
    app.records.recordAction({
      runId: 'R-L',
      caseId: 'K-L',
      actionId: 'A-LR2',
      type: 'LIST_REQUESTS',
      payload: { type: 'LIST_REQUESTS' },
      status: 'PENDING',
    });
    await app.caseEngine.handleEvent({
      run_id: 'R-L',
      n: 6,
      kind: 'ACTION_RESULT',
      at: '2027-01-01T23:16:00+06:00',
      action_id: 'A-LR2',
      result: {
        requests: [
          { account_id: 'NB-4444', amount: 8000, basis: 'NB-M03', status: 'REJECTED', reason: 'BASIS_INVALID' },
          { account_id: 'NB-4444', amount: 8000, basis: 'NB-M03', status: 'PENDING' },
        ],
      },
    });
    const nb4444 = app.records.getCaseFreezes('R-L', 'K-L').filter((f) => f.account_id === 'NB-4444');
    expect(nb4444).toHaveLength(1);
    expect(nb4444[0].status).toBe('REJECTED');
    expect(nb4444[0].reject_reason).toBe('BASIS_INVALID');
  });
});
