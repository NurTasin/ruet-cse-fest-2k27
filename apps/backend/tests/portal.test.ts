import { describe, it, expect, afterEach } from 'vitest';
import { createApp, type AppInstance } from '../src/server.js';
import { maskPhoneNumbers } from '../src/records/privacy.js';
import { runDeterministicPreChecks } from '../src/cases/decide.js';

function extractCookie(setCookie: string | string[] | undefined): string {
  if (!setCookie) return '';
  const first = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  return first.split(';')[0];
}

describe('Portal auth, bank scoping, notices, corrections, and privacy', () => {
  let app: AppInstance | null = null;

  afterEach(async () => {
    if (app) {
      await app.fastify.close();
      app = null;
    }
  });

  it('enforces signup -> pending 403 -> approve -> bank scoping -> suspend 403', async () => {
    app = await createApp({
      dbPath: ':memory:',
      cityKey: 'k',
      adminEmail: 'admin@test.local',
      adminPassword: 'password123',
      seedDemoBanks: false,
      llmApiKey: '',
    });

    // Seed two cases: one BCB-only, one OHB-only, one cross-bank (BCB + NEON)
    app.records.createCase({
      runId: 'R-1',
      caseId: 'K-BCB',
      openedAt: '2027-01-01T23:00:00+06:00',
      banks: ['BCB'],
      victimAccounts: ['BC-1001'],
    });
    app.records.createCase({
      runId: 'R-1',
      caseId: 'K-OHB',
      openedAt: '2027-01-01T23:01:00+06:00',
      banks: ['OHB'],
      victimAccounts: ['OH-2001'],
    });
    app.records.createCase({
      runId: 'R-1',
      caseId: 'K-CROSS',
      openedAt: '2027-01-01T23:02:00+06:00',
      banks: ['BCB', 'NEON'],
      victimAccounts: ['BC-1002'],
    });
    app.records.updateCaseMeta('R-1', 'K-CROSS', { addSuspectAccounts: ['NB-3002'] });
    app.records.addCaseStep({
      runId: 'R-1',
      caseId: 'K-BCB',
      kind: 'LOOKUP',
      tool: 'lookupAccount',
      reasoning: 'Checked victim phone 01XXX-130417 and +8801712345678',
      llmCost: 0.0012,
    });

    // 1. Register BCB officer (pending approval)
    const reg = await app.fastify.inject({
      method: 'POST',
      url: '/api/auth/banks/register',
      payload: { email: 'bcb@bank.local', password: 'password123', bank_id: 'BCB' },
    });
    expect(reg.statusCode).toBe(201);

    // 2. Attempt login before approval -> 403
    const pendingLogin = await app.fastify.inject({
      method: 'POST',
      url: '/api/auth/banks/login',
      payload: { email: 'bcb@bank.local', password: 'password123' },
    });
    expect(pendingLogin.statusCode).toBe(403);

    // 3. Admin signs in and approves BCB
    const adminLogin = await app.fastify.inject({
      method: 'POST',
      url: '/api/auth/admin/login',
      payload: { email: 'admin@test.local', password: 'password123' },
    });
    expect(adminLogin.statusCode).toBe(200);
    const adminCookie = extractCookie(adminLogin.headers['set-cookie']);

    const approve = await app.fastify.inject({
      method: 'POST',
      url: '/api/admin/banks/BCB/approve',
      headers: { cookie: adminCookie },
    });
    expect(approve.statusCode).toBe(200);

    // 4. BCB officer signs in -> sees K-BCB and K-CROSS, NOT K-OHB
    const bcbLogin = await app.fastify.inject({
      method: 'POST',
      url: '/api/auth/banks/login',
      payload: { email: 'bcb@bank.local', password: 'password123' },
    });
    expect(bcbLogin.statusCode).toBe(200);
    const bcbCookie = extractCookie(bcbLogin.headers['set-cookie']);

    const listRes = await app.fastify.inject({
      method: 'GET',
      url: '/api/bank/cases',
      headers: { cookie: bcbCookie },
    });
    expect(listRes.statusCode).toBe(200);
    const caseIds = listRes.json().cases.map((c: { case_id: string }) => c.case_id);
    expect(caseIds).toContain('K-BCB');
    expect(caseIds).toContain('K-CROSS');
    expect(caseIds).not.toContain('K-OHB');

    // Direct access to OHB case must be 403 server-side!
    const forbidden = await app.fastify.inject({
      method: 'GET',
      url: '/api/bank/cases/R-1:K-OHB',
      headers: { cookie: bcbCookie },
    });
    expect(forbidden.statusCode).toBe(403);

    // Private logs check: victim phone masked in recorded case_steps
    const detailRes = await app.fastify.inject({
      method: 'GET',
      url: '/api/bank/cases/R-1:K-BCB',
      headers: { cookie: bcbCookie },
    });
    expect(detailRes.statusCode).toBe(200);
    const reasoning = String(detailRes.json().steps[0].reasoning);
    expect(reasoning).not.toContain('01XXX-130417');
    expect(reasoning).not.toContain('01712345678');
    expect(reasoning).toContain('[REDACTED_PHONE]');
    expect(detailRes.json().case.llm_cost).toBeCloseTo(0.0012, 6);

    // Notices CRUD
    const noticeCreate = await app.fastify.inject({
      method: 'POST',
      url: '/api/bank/notices',
      headers: { cookie: bcbCookie },
      payload: { body: 'On Thursday our branches close at 2 PM.' },
    });
    expect(noticeCreate.statusCode).toBe(201);
    const noticeId = noticeCreate.json().id;
    expect(app.records.getActiveNoticesForBank('BCB')[0].body).toContain('2 PM');

    const noticeDel = await app.fastify.inject({
      method: 'DELETE',
      url: `/api/bank/notices/${noticeId}`,
      headers: { cookie: bcbCookie },
    });
    expect(noticeDel.statusCode).toBe(200);
    expect(app.records.getActiveNoticesForBank('BCB')).toHaveLength(0);

    // Officer correction
    const corr = await app.fastify.inject({
      method: 'POST',
      url: '/api/bank/cases/R-1:K-BCB/correction',
      headers: { cookie: bcbCookie },
      payload: { marked_wrong: true, why: 'Should have asked for police report first.' },
    });
    expect(corr.statusCode).toBe(201);
    expect(app.records.getCorrectionsForBank('BCB')).toHaveLength(1);

    // Admin suspends BCB -> portal session revoked (401/403)
    const suspend = await app.fastify.inject({
      method: 'POST',
      url: '/api/admin/banks/BCB/suspend',
      headers: { cookie: adminCookie },
    });
    expect(suspend.statusCode).toBe(200);

    const afterSuspend = await app.fastify.inject({
      method: 'GET',
      url: '/api/bank/cases',
      headers: { cookie: bcbCookie },
    });
    expect([401, 403]).toContain(afterSuspend.statusCode);
  });

  it('masks various Bangladeshi phone formats without altering IDs or dates', () => {
    expect(maskPhoneNumbers('Call 01XXX-220871 or +8801711223344 or 01819-654321')).toBe(
      'Call [REDACTED_PHONE] or [REDACTED_PHONE] or [REDACTED_PHONE]',
    );
    expect(maskPhoneNumbers('Alt +880 1712 345678 and 01712 345678 TX-7347796 BC-1029 2027-01-01')).toBe(
      'Alt [REDACTED_PHONE] and [REDACTED_PHONE] TX-7347796 BC-1029 2027-01-01',
    );
  });

  it('masks phone numbers in notice and correction API responses', async () => {
    app = await createApp({
      dbPath: ':memory:',
      cityKey: 'k',
      adminEmail: 'admin@test.local',
      adminPassword: 'password123',
      seedDemoBanks: false,
      llmApiKey: '',
    });
    app.records.createCase({
      runId: 'R-1',
      caseId: 'K-MASK',
      openedAt: '2027-01-01T23:00:00+06:00',
      banks: ['BCB'],
      victimAccounts: ['BC-1001'],
    });
    await app.fastify.inject({
      method: 'POST',
      url: '/api/auth/banks/register',
      payload: { email: 'm@bcb.local', password: 'password123', bank_id: 'BCB' },
    });
    const adminLogin = await app.fastify.inject({
      method: 'POST',
      url: '/api/auth/admin/login',
      payload: { email: 'admin@test.local', password: 'password123' },
    });
    await app.fastify.inject({
      method: 'POST',
      url: '/api/admin/banks/BCB/approve',
      headers: { cookie: extractCookie(adminLogin.headers['set-cookie']) },
    });
    const bcbLogin = await app.fastify.inject({
      method: 'POST',
      url: '/api/auth/banks/login',
      payload: { email: 'm@bcb.local', password: 'password123' },
    });
    const bcbCookie = extractCookie(bcbLogin.headers['set-cookie']);

    const noticeRes = await app.fastify.inject({
      method: 'POST',
      url: '/api/bank/notices',
      headers: { cookie: bcbCookie },
      payload: { body: 'Call desk at 01712-345678 for hours.' },
    });
    expect(noticeRes.statusCode).toBe(201);
    expect(noticeRes.json().body).not.toContain('01712-345678');
    expect(noticeRes.json().body).toContain('[REDACTED_PHONE]');

    const corrRes = await app.fastify.inject({
      method: 'POST',
      url: '/api/bank/cases/R-1:K-MASK/correction',
      headers: { cookie: bcbCookie },
      payload: { why: 'Victim reached via +880 1712 345678 earlier.' },
    });
    expect(corrRes.statusCode).toBe(201);
    expect(corrRes.json().why).not.toContain('345678');
    expect(corrRes.json().why).toContain('[REDACTED_PHONE]');
  });

  it('detects Bangla intent patterns without ASCII word-boundary failures', () => {
    const baseEvent = {
      run_id: 'R-1',
      n: 1,
      kind: 'MESSAGE' as const,
      id: 'MSG-1',
      at: '2027-01-01T23:00:00+06:00',
      bank: 'BCB',
      customer: { id: 'C-1', name: 'Test', accounts: ['BC-1001'] },
      transfer_ref: null,
      attachments: [],
    };

    const q = runDeterministicPreChecks({
      event: { ...baseEvent, text: 'বৃহস্পতিবারে ব্যাংক কয়টা পর্যন্ত খোলা থাকে?' },
      transfer: null,
      targetAccount: null,
    });
    expect(q.likelyOrdinaryQuestion).toBe(true);
    expect(q.likelyFraudReport).toBe(false);

    const fraud = runDeterministicPreChecks({
      event: { ...baseEvent, text: 'আমার অ্যাকাউন্ট থেকে টাকা চুরি হয়েছে, আমি কাউকে পাঠাইনি' },
      transfer: null,
      targetAccount: null,
    });
    expect(fraud.likelyFraudReport).toBe(true);
    expect(fraud.likelyOrdinaryQuestion).toBe(false);

    const dispute = runDeterministicPreChecks({
      event: { ...baseEvent, text: 'আমার অর্ডার করা পণ্য এখনও ডেলিভারি হয়নি' },
      transfer: null,
      targetAccount: null,
    });
    expect(dispute.likelyCommercialDispute).toBe(true);
  });

  it('hydrates bank, account_id, amount, and kind on RELEASE_FREEZE when freeze is missing locally', async () => {
    app = await createApp({ dbPath: ':memory:', cityKey: 'k', llmApiKey: '' });
    app.records.createCase({
      runId: 'R-9',
      caseId: 'K-1',
      openedAt: '2027-01-01T23:00:00+06:00',
      banks: ['SKY'],
    });
    app.records.recordAction({
      runId: 'R-9',
      caseId: 'K-1',
      actionId: 'ACT-REL-1',
      type: 'RELEASE_FREEZE',
      payload: { type: 'RELEASE_FREEZE', freeze_id: 'FZ-7008', reason: 'Innocent customer', evidence: ['ST-1'] },
      status: 'PENDING',
    });

    const getFreezeSpy = async () => ({
      freeze_id: 'FZ-7008',
      account_id: 'SK-5127',
      bank: 'SKY' as const,
      amount: 35000,
      kind: 'PERMANENT' as const,
      status: 'RELEASED' as const,
      basis: 'SK-M01',
      evidence: ['TX-1'],
    });
    (app.cityClient as unknown as { getFreeze: typeof getFreezeSpy }).getFreeze = getFreezeSpy;

    await app.caseEngine.handleEvent({
      run_id: 'R-9',
      n: 42,
      kind: 'ACTION_RESULT',
      at: '2027-01-01T23:10:00+06:00',
      action_id: 'ACT-REL-1',
      type: 'RELEASE_FREEZE',
      result: { status: 'ACCEPTED', freeze_id: 'FZ-7008' },
    });

    const freezes = app.records.getCaseFreezes('R-9', 'K-1');
    expect(freezes).toHaveLength(1);
    expect(freezes[0].bank).toBe('SKY');
    expect(freezes[0].account_id).toBe('SK-5127');
    expect(freezes[0].amount).toBe(35000);
    expect(freezes[0].basis).toBe('SK-M01');
    expect(freezes[0].kind).toBe('PERMANENT');
    expect(freezes[0].status).toBe('RELEASED');
  });
});
