import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AppDatabase } from '../db/database.js';
import type { AuthenticatedUser } from './auth.js';
import { requireApprovedBank } from './auth.js';
import { maskPhoneNumbers } from '../records/privacy.js';
import { inferBankFromAccount } from '../agent/tools.js';

type BankRequest = FastifyRequest & { portalUser?: AuthenticatedUser };

function redactForeignBankDetails(
  text: string | null,
  ownBank: string,
  isCrossBank: boolean,
): string | null {
  if (!text || !isCrossBank) return text;
  // Redact explicit balance/available figures tied to foreign-bank account IDs on cross-bank views
  return text.replace(
    /\b((?:BC|DW|NB|OH|SK)-\d{3,})\b([^\n.]{0,50}?\b(?:bal(?:ance)?|available(?:\s+balance)?)\s*[:=]?\s*(?:Tk\.?|BDT|৳)?\s*)([0-9,]+(?:\.[0-9]+)?)/gi,
    (match, acctId: string, middle: string) => {
      if (inferBankFromAccount(acctId) === ownBank) return match;
      return `${acctId}${middle}[REDACTED_FOREIGN_BALANCE]`;
    },
  );
}

function caseInvolvesBank(
  db: AppDatabase,
  runId: string,
  caseId: string,
  banksJson: string,
  bankId: string,
): boolean {
  const banks = JSON.parse(banksJson || '[]') as string[];
  if (banks.includes(bankId)) return true;
  const freezeHit = db
    .prepare(`SELECT 1 FROM freezes WHERE run_id = ? AND case_id = ? AND bank = ? LIMIT 1`)
    .get(runId, caseId, bankId);
  return Boolean(freezeHit);
}

function buildMoneyMap(
  db: AppDatabase,
  runId: string,
  caseRow: Record<string, unknown>,
  bankId: string,
): {
  nodes: Array<{ id: string; bank: string; role: 'VICTIM' | 'SUSPECT' | 'CASH' | 'INTERMEDIATE'; frozenAmount: number; ownBank: boolean }>;
  edges: Array<{ ref: string; from: string; to: string; amount: number; at: string; crossBank: boolean }>;
} {
  const victims = new Set(JSON.parse(String(caseRow.victim_accounts_json || '[]')) as string[]);
  const suspects = new Set(JSON.parse(String(caseRow.suspect_accounts_json || '[]')) as string[]);
  const allAccounts = [...new Set([...victims, ...suspects])];

  const freezes = db
    .prepare(`SELECT account_id, amount, status FROM freezes WHERE run_id = ? AND case_id = ? AND status IN ('ACTIVE', 'STARTING', 'UNDER_REVIEW')`)
    .all(runId, String(caseRow.case_id)) as Array<{ account_id: string; amount: number; status: string }>;

  const frozenByAcct = new Map<string, number>();
  for (const f of freezes) {
    frozenByAcct.set(f.account_id, (frozenByAcct.get(f.account_id) ?? 0) + f.amount);
  }

  let edges: Array<{ ref: string; from: string; to: string; amount: number; at: string; crossBank: boolean }> = [];
  if (allAccounts.length > 0) {
    const placeholders = allAccounts.map(() => '?').join(',');
    const txs = db
      .prepare(
        `SELECT ref, at, amount, from_account, from_bank, to_account, to_bank
         FROM transfers_cache
         WHERE run_id = ? AND (from_account IN (${placeholders}) OR to_account IN (${placeholders}))
         ORDER BY at ASC`,
      )
      .all(runId, ...allAccounts, ...allAccounts) as Array<{
      ref: string;
      at: string;
      amount: number;
      from_account: string;
      from_bank: string;
      to_account: string;
      to_bank: string;
    }>;

    edges = txs.map((t) => ({
      ref: t.ref,
      from: t.from_account,
      to: t.to_account,
      amount: t.amount,
      at: t.at,
      crossBank: t.from_bank !== t.to_bank,
    }));
  }

  const nodeIds = new Set<string>(allAccounts);
  for (const e of edges) {
    nodeIds.add(e.from);
    nodeIds.add(e.to);
  }

  const nodes = [...nodeIds].map((id) => {
    const bank = id === 'CASH' ? 'CASH' : inferBankFromAccount(id);
    const role: 'VICTIM' | 'SUSPECT' | 'CASH' | 'INTERMEDIATE' =
      id === 'CASH'
        ? 'CASH'
        : victims.has(id)
          ? 'VICTIM'
          : suspects.has(id)
            ? 'SUSPECT'
            : 'INTERMEDIATE';
    return {
      id,
      bank,
      role,
      frozenAmount: frozenByAcct.get(id) ?? 0,
      ownBank: bank === bankId,
    };
  });

  return { nodes, edges };
}

export function registerBankRoutes(fastify: FastifyInstance, db: AppDatabase): void {
  const bankGuard = requireApprovedBank(db);

  fastify.get('/api/bank/runs', { preHandler: bankGuard }, async () => {
    const runs = db.prepare(`SELECT run_id, status, started_at, ends_at FROM runs ORDER BY run_id DESC`).all();
    return { runs };
  });

  fastify.get('/api/bank/cases', { preHandler: bankGuard }, async (request) => {
    const user = (request as BankRequest).portalUser!;
    const bankId = user.bank_id!;
    const query = request.query as { run_id?: string };
    const runId = query.run_id?.trim() || null;

    // Server-side bank scoping in SQL: LIKE matches bankId inside JSON array, double-checked below
    const params: unknown[] = [`%"${bankId}"%`, bankId];
    let sql = `
      SELECT DISTINCT c.*
      FROM cases c
      LEFT JOIN freezes f ON f.run_id = c.run_id AND f.case_id = c.case_id
      WHERE (c.banks_json LIKE ? OR f.bank = ?)
    `;
    if (runId) {
      sql += ` AND c.run_id = ?`;
      params.push(runId);
    }
    sql += ` ORDER BY c.opened_at DESC`;

    const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;

    const cases = rows
      .filter((r) => caseInvolvesBank(db, String(r.run_id), String(r.case_id), String(r.banks_json), bankId))
      .map((r) => {
        const banks = JSON.parse(String(r.banks_json || '[]')) as string[];
        const victimAccounts = JSON.parse(String(r.victim_accounts_json || '[]')) as string[];
        const suspectAccounts = JSON.parse(String(r.suspect_accounts_json || '[]')) as string[];
        const ownFreezes = db
          .prepare(`SELECT * FROM freezes WHERE run_id = ? AND case_id = ? AND bank = ?`)
          .all(String(r.run_id), String(r.case_id), bankId);

        const isCrossBank = banks.length > 1;
        return {
          id: r.id,
          run_id: r.run_id,
          case_id: r.case_id,
          status: r.status,
          outcome: r.outcome,
          urgency: r.urgency,
          uncertainty_notes: r.uncertainty_notes,
          llm_cost: Number(Number(r.llm_cost || 0).toFixed(6)),
          opened_at: r.opened_at,
          closed_at: r.closed_at,
          is_cross_bank: isCrossBank,
          cross_bank_reason: r.cross_bank_reason,
          // Strictly filter account IDs to this bank; cross-bank exposes only bank count/summary
          own_victim_accounts: victimAccounts.filter((a) => inferBankFromAccount(a) === bankId),
          own_suspect_accounts: suspectAccounts.filter((a) => inferBankFromAccount(a) === bankId),
          other_banks: isCrossBank ? banks.filter((b) => b !== bankId) : [],
          own_freezes_count: ownFreezes.length,
          linked_case_ids: JSON.parse(String(r.linked_case_ids_json || '[]')),
        };
      });

    return { bank_id: bankId, cases };
  });

  fastify.get('/api/bank/cases/:id', { preHandler: bankGuard }, async (request, reply) => {
    const user = (request as BankRequest).portalUser!;
    const bankId = user.bank_id!;
    const { id } = request.params as { id: string };
    const query = request.query as { run_id?: string };

    // Accept either composite id ("R-1:K-1") or (case_id + ?run_id=R-1)
    let caseRow: Record<string, unknown> | undefined;
    if (id.includes(':')) {
      caseRow = db.prepare(`SELECT * FROM cases WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
    } else if (query.run_id) {
      caseRow = db
        .prepare(`SELECT * FROM cases WHERE run_id = ? AND case_id = ?`)
        .get(query.run_id, id) as Record<string, unknown> | undefined;
    } else {
      caseRow = db
        .prepare(`SELECT * FROM cases WHERE case_id = ? ORDER BY opened_at DESC LIMIT 1`)
        .get(id) as Record<string, unknown> | undefined;
    }

    if (!caseRow) {
      return reply.code(404).send({ error: 'CASE_NOT_FOUND', message: 'Case not found' });
    }

    const runId = String(caseRow.run_id);
    const caseId = String(caseRow.case_id);

    // Server-side authorization check!
    if (!caseInvolvesBank(db, runId, caseId, String(caseRow.banks_json), bankId)) {
      return reply.code(403).send({
        error: 'FORBIDDEN',
        message: `Bank ${bankId} is not involved in case ${caseId}`,
      });
    }

    const banks = JSON.parse(String(caseRow.banks_json || '[]')) as string[];
    const isCrossBank = banks.length > 1;
    const steps = db
      .prepare(`SELECT * FROM case_steps WHERE run_id = ? AND case_id = ? ORDER BY seq ASC`)
      .all(runId, caseId) as Array<Record<string, unknown>>;
    const ownFreezes = db
      .prepare(`SELECT * FROM freezes WHERE run_id = ? AND case_id = ? AND bank = ? ORDER BY id ASC`)
      .all(runId, caseId, bankId);
    const otherBankFreezes = isCrossBank
      ? (db
          .prepare(`SELECT bank, amount, status, kind FROM freezes WHERE run_id = ? AND case_id = ? AND bank != ?`)
          .all(runId, caseId, bankId) as Array<{ bank: string; amount: number; status: string; kind: string }>)
      : [];
    const corrections = db
      .prepare(`SELECT * FROM corrections WHERE run_id = ? AND case_id = ? AND bank_id = ? ORDER BY id DESC`)
      .all(runId, caseId, bankId);
    const evidence = db
      .prepare(`SELECT evidence_id, kind, summary FROM case_evidence WHERE run_id = ? AND case_id = ? ORDER BY id ASC`)
      .all(runId, caseId) as Array<{ evidence_id: string; kind: string; summary: string | null }>;

    const linkedIds = JSON.parse(String(caseRow.linked_case_ids_json || '[]')) as string[];
    const accessibleLinkedIds: string[] = [];
    for (const lid of linkedIds) {
      const target = lid.includes(':')
        ? (db.prepare(`SELECT run_id, case_id, banks_json FROM cases WHERE id = ?`).get(lid) as
            | { run_id: string; case_id: string; banks_json: string }
            | undefined)
        : (db.prepare(`SELECT run_id, case_id, banks_json FROM cases WHERE run_id = ? AND case_id = ?`).get(runId, lid) as
            | { run_id: string; case_id: string; banks_json: string }
            | undefined);
      if (target && caseInvolvesBank(db, target.run_id, target.case_id, target.banks_json, bankId)) {
        accessibleLinkedIds.push(lid);
      }
    }

    const moneyMap = buildMoneyMap(db, runId, caseRow, bankId);

    return {
      case: {
        id: caseRow.id,
        run_id: runId,
        case_id: caseId,
        status: caseRow.status,
        outcome: caseRow.outcome,
        urgency: caseRow.urgency,
        uncertainty_notes: redactForeignBankDetails(
          caseRow.uncertainty_notes ? maskPhoneNumbers(String(caseRow.uncertainty_notes)) : null,
          bankId,
          isCrossBank,
        ),
        llm_cost: Number(Number(caseRow.llm_cost || 0).toFixed(6)),
        opened_at: caseRow.opened_at,
        closed_at: caseRow.closed_at,
        is_cross_bank: isCrossBank,
        cross_bank_reason: caseRow.cross_bank_reason,
        own_victim_accounts: (JSON.parse(String(caseRow.victim_accounts_json || '[]')) as string[]).filter(
          (a) => inferBankFromAccount(a) === bankId,
        ),
        own_suspect_accounts: (JSON.parse(String(caseRow.suspect_accounts_json || '[]')) as string[]).filter(
          (a) => inferBankFromAccount(a) === bankId,
        ),
        connected_banks_summary: otherBankFreezes.map((f) => ({
          bank: f.bank,
          amount: f.amount,
          status: f.status,
          kind: f.kind,
        })),
        linked_case_ids: linkedIds,
        accessible_linked_case_ids: accessibleLinkedIds,
      },
      steps: steps.map((s) => ({
        seq: s.seq,
        city_ts: s.city_ts,
        real_ts: s.real_ts,
        kind: s.kind,
        tool: s.tool,
        result: s.result,
        document_ids: JSON.parse(String(s.document_ids_json || '[]')),
        evidence_ids: JSON.parse(String(s.evidence_ids_json || '[]')),
        reasoning: redactForeignBankDetails(
          s.reasoning ? maskPhoneNumbers(String(s.reasoning)) : null,
          bankId,
          isCrossBank,
        ),
        uncertainty: redactForeignBankDetails(
          s.uncertainty ? maskPhoneNumbers(String(s.uncertainty)) : null,
          bankId,
          isCrossBank,
        ),
        llm_cost: Number(Number(s.llm_cost || 0).toFixed(6)),
      })),
      freezes: ownFreezes,
      evidence: evidence.map((ev) => ({
        ...ev,
        summary: redactForeignBankDetails(
          ev.summary ? maskPhoneNumbers(ev.summary) : null,
          bankId,
          isCrossBank,
        ),
      })),
      corrections,
      money_map: moneyMap,
    };
  });

  fastify.get('/api/bank/freezes', { preHandler: bankGuard }, async (request) => {
    const user = (request as BankRequest).portalUser!;
    const bankId = user.bank_id!;
    const query = request.query as { run_id?: string };
    const params: unknown[] = [bankId];
    let sql = `SELECT * FROM freezes WHERE bank = ?`;
    if (query.run_id?.trim()) {
      sql += ` AND run_id = ?`;
      params.push(query.run_id.trim());
    }
    sql += ` ORDER BY id DESC`;
    return { bank_id: bankId, freezes: db.prepare(sql).all(...params) };
  });

  // --- Notices CRUD (strictly scoped to user's bank; affects next AI answer immediately) ---

  fastify.get('/api/bank/notices', { preHandler: bankGuard }, async (request) => {
    const user = (request as BankRequest).portalUser!;
    const notices = db
      .prepare(`SELECT id, bank, body, updated_at, active FROM notices WHERE bank = ? AND active = 1 ORDER BY updated_at DESC`)
      .all(user.bank_id!);
    return { bank_id: user.bank_id, notices };
  });

  fastify.post('/api/bank/notices', { preHandler: bankGuard }, async (request, reply) => {
    const user = (request as BankRequest).portalUser!;
    const body = (request.body ?? {}) as { body?: string };
    const text = (body.body ?? '').trim();
    if (!text) {
      return reply.code(400).send({ error: 'EMPTY_NOTICE', message: 'Notice text is required' });
    }
    if (text.length > 2000) {
      return reply.code(400).send({ error: 'NOTICE_TOO_LONG', message: 'Notice text must be 2000 characters or fewer' });
    }
    const now = new Date().toISOString();
    const safeText = maskPhoneNumbers(text);
    const info = db
      .prepare(`INSERT INTO notices (bank, body, updated_at, active) VALUES (?, ?, ?, 1)`)
      .run(user.bank_id!, safeText, now);
    return reply.code(201).send({ id: Number(info.lastInsertRowid), bank: user.bank_id, body: safeText, updated_at: now });
  });

  fastify.put('/api/bank/notices/:id', { preHandler: bankGuard }, async (request, reply) => {
    const user = (request as BankRequest).portalUser!;
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { body?: string };
    const text = (body.body ?? '').trim();
    if (!text) {
      return reply.code(400).send({ error: 'EMPTY_NOTICE', message: 'Notice text is required' });
    }
    if (text.length > 2000) {
      return reply.code(400).send({ error: 'NOTICE_TOO_LONG', message: 'Notice text must be 2000 characters or fewer' });
    }

    const existing = db
      .prepare(`SELECT id FROM notices WHERE id = ? AND bank = ? AND active = 1`)
      .get(Number(id), user.bank_id!);
    if (!existing) {
      return reply.code(404).send({ error: 'NOTICE_NOT_FOUND', message: 'Notice not found for your bank' });
    }

    const now = new Date().toISOString();
    const safeText = maskPhoneNumbers(text);
    db.prepare(`UPDATE notices SET body = ?, updated_at = ? WHERE id = ? AND bank = ?`).run(
      safeText,
      now,
      Number(id),
      user.bank_id!,
    );
    return { id: Number(id), bank: user.bank_id, body: safeText, updated_at: now };
  });

  fastify.delete('/api/bank/notices/:id', { preHandler: bankGuard }, async (request, reply) => {
    const user = (request as BankRequest).portalUser!;
    const { id } = request.params as { id: string };
    const result = db
      .prepare(`UPDATE notices SET active = 0, updated_at = ? WHERE id = ? AND bank = ?`)
      .run(new Date().toISOString(), Number(id), user.bank_id!);
    if (result.changes === 0) {
      return reply.code(404).send({ error: 'NOTICE_NOT_FOUND', message: 'Notice not found for your bank' });
    }
    return { ok: true };
  });

  // --- Officer Corrections (Optional Task #3) ---

  fastify.post('/api/bank/cases/:id/correction', { preHandler: bankGuard }, async (request, reply) => {
    const user = (request as BankRequest).portalUser!;
    const bankId = user.bank_id!;
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { marked_wrong?: boolean; why?: string; run_id?: string };
    const why = (body.why ?? '').trim();
    if (!why) {
      return reply.code(400).send({ error: 'REASON_REQUIRED', message: 'Please explain why the decision was wrong or needs review' });
    }
    if (why.length > 2000) {
      return reply.code(400).send({ error: 'REASON_TOO_LONG', message: 'Correction reason must be 2000 characters or fewer' });
    }

    let caseRow: Record<string, unknown> | undefined;
    if (id.includes(':')) {
      caseRow = db.prepare(`SELECT * FROM cases WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
    } else if (body.run_id) {
      caseRow = db
        .prepare(`SELECT * FROM cases WHERE run_id = ? AND case_id = ?`)
        .get(body.run_id, id) as Record<string, unknown> | undefined;
    } else {
      caseRow = db
        .prepare(`SELECT * FROM cases WHERE case_id = ? ORDER BY opened_at DESC LIMIT 1`)
        .get(id) as Record<string, unknown> | undefined;
    }

    if (!caseRow) {
      return reply.code(404).send({ error: 'CASE_NOT_FOUND', message: 'Case not found' });
    }

    const runId = String(caseRow.run_id);
    const caseId = String(caseRow.case_id);
    if (!caseInvolvesBank(db, runId, caseId, String(caseRow.banks_json), bankId)) {
      return reply.code(403).send({ error: 'FORBIDDEN', message: `Bank ${bankId} is not involved in case ${caseId}` });
    }

    const now = new Date().toISOString();
    const safeWhy = maskPhoneNumbers(why);
    const info = db
      .prepare(
        `INSERT INTO corrections (run_id, case_id, bank_id, officer, marked_wrong, why, at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(runId, caseId, bankId, user.email, body.marked_wrong === false ? 0 : 1, safeWhy, now);

    return reply.code(201).send({
      id: Number(info.lastInsertRowid),
      run_id: runId,
      case_id: caseId,
      bank_id: bankId,
      officer: user.email,
      marked_wrong: body.marked_wrong === false ? 0 : 1,
      why: safeWhy,
      at: now,
    });
  });

  // --- Read-only Bank Documents browser ---

  fastify.get('/api/bank/documents', { preHandler: bankGuard }, async (request) => {
    const user = (request as BankRequest).portalUser!;
    const bankId = user.bank_id!;
    const query = request.query as { run_id?: string };
    const runId = query.run_id?.trim() || '';

    const baseRows = db
      .prepare(`SELECT * FROM documents WHERE run_id = '' ORDER BY issuer ASC, doc_id ASC`)
      .all() as Array<Record<string, unknown>>;

    const runOverrides = runId
      ? (db.prepare(`SELECT * FROM documents WHERE run_id = ?`).all(runId) as Array<Record<string, unknown>>)
      : [];

    const byId = new Map<string, Record<string, unknown>>();
    for (const r of baseRows) byId.set(String(r.doc_id), r);
    for (const r of runOverrides) byId.set(String(r.doc_id), r);

    const all = [...byId.values()].filter((d) => {
      const issuer = String(d.issuer || '').toUpperCase();
      return (
        issuer === bankId ||
        issuer === 'CITY' ||
        issuer.includes('FRAUD CONTROL') ||
        issuer.includes('COUNCIL')
      );
    });

    const replaced = new Set<string>();
    for (const d of all) {
      if (d.replaces && !d.withdrawn_at) {
        replaced.add(String(d.replaces));
      }
    }

    return {
      bank_id: bankId,
      documents: all.map((d) => ({
        doc_id: d.doc_id,
        issuer: d.issuer,
        title: d.title,
        issued: d.issued,
        effective: d.effective,
        replaces: d.replaces,
        withdrawn_at: d.withdrawn_at,
        superseded: replaced.has(String(d.doc_id)),
        format: d.format,
        topic: d.topic,
        freeze_requirements: JSON.parse(String(d.freeze_requirements_json || '{}')),
        evidence_required: JSON.parse(String(d.evidence_required_json || '[]')),
        body_text: d.body_text,
        file_url: d.file_url,
      })),
    };
  });
}
