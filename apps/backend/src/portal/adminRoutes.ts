import type { FastifyInstance } from 'fastify';
import type { AppDatabase } from '../db/database.js';
import { requireAdmin } from './auth.js';

export function registerAdminRoutes(fastify: FastifyInstance, db: AppDatabase): void {
  const adminGuard = requireAdmin(db);

  fastify.get('/api/admin/runs', { preHandler: adminGuard }, async () => {
    const runs = db
      .prepare(`SELECT * FROM runs ORDER BY COALESCE(started_at, '') DESC, run_id DESC`)
      .all();
    return { runs };
  });

  fastify.get('/api/admin/banks', { preHandler: adminGuard }, async () => {
    const banks = db
      .prepare(`SELECT * FROM banks ORDER BY bank_id ASC`)
      .all() as Array<Record<string, unknown>>;

    const users = db
      .prepare(
        `SELECT id, email, bank_id, role, approved_at, suspended, created_at
         FROM portal_users WHERE role = 'BANK' ORDER BY created_at DESC`,
      )
      .all() as Array<Record<string, unknown>>;

    const freezesByBank = db
      .prepare(
        `SELECT bank, COUNT(*) AS total,
                SUM(CASE WHEN status = 'ACTIVE' THEN 1 ELSE 0 END) AS active,
                SUM(CASE WHEN status = 'REJECTED' THEN 1 ELSE 0 END) AS rejected
         FROM freezes GROUP BY bank`,
      )
      .all() as Array<{ bank: string; total: number; active: number; rejected: number }>;

    const freezeMap = new Map(freezesByBank.map((f) => [f.bank, f]));

    return {
      banks: banks.map((b) => {
        const bankId = String(b.bank_id);
        return {
          ...b,
          connected: Boolean(b.connected),
          approved: Boolean(b.approved),
          suspended: Boolean(b.suspended),
          users: users.filter((u) => u.bank_id === bankId),
          freeze_stats: freezeMap.get(bankId) ?? { bank: bankId, total: 0, active: 0, rejected: 0 },
        };
      }),
    };
  });

  fastify.post('/api/admin/banks/:id/approve', { preHandler: adminGuard }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const bankId = id.toUpperCase();
    const exists = db.prepare(`SELECT bank_id FROM banks WHERE bank_id = ?`).get(bankId);
    if (!exists) {
      return reply.code(404).send({ error: 'BANK_NOT_FOUND', message: `No bank ${bankId}` });
    }

    const now = new Date().toISOString();
    db.prepare(`UPDATE banks SET approved = 1, suspended = 0 WHERE bank_id = ?`).run(bankId);
    db.prepare(
      `UPDATE portal_users SET approved_at = COALESCE(approved_at, ?), suspended = 0 WHERE bank_id = ? AND role = 'BANK'`,
    ).run(now, bankId);

    return { ok: true, bank_id: bankId, status: 'APPROVED' };
  });

  fastify.post('/api/admin/banks/:id/suspend', { preHandler: adminGuard }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const bankId = id.toUpperCase();
    const exists = db.prepare(`SELECT bank_id FROM banks WHERE bank_id = ?`).get(bankId);
    if (!exists) {
      return reply.code(404).send({ error: 'BANK_NOT_FOUND', message: `No bank ${bankId}` });
    }

    db.prepare(`UPDATE banks SET suspended = 1 WHERE bank_id = ?`).run(bankId);
    // Revoke active portal sessions for suspended bank (AI still handles every case!)
    db.prepare(
      `DELETE FROM sessions WHERE user_id IN (SELECT id FROM portal_users WHERE bank_id = ? AND role = 'BANK')`,
    ).run(bankId);

    return { ok: true, bank_id: bankId, status: 'SUSPENDED' };
  });

  fastify.get('/api/admin/activity', { preHandler: adminGuard }, async (request) => {
    const query = request.query as {
      run_id?: string;
      only_failures?: string;
      bank?: string;
      status?: string;
      q?: string;
      limit?: string;
    };
    const runId = query.run_id?.trim() || null;
    const onlyFailures = query.only_failures === 'true' || query.only_failures === '1';
    const bankFilter = query.bank?.trim().toUpperCase() || null;
    const statusFilter = query.status?.trim().toUpperCase() || null;
    const searchQ = query.q?.trim() || null;
    const parsedLimit = Number(query.limit ?? 200);
    const limit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.min(Math.floor(parsedLimit), 1000) : 200;

    const casesParams: unknown[] = [];
    const caseConds: string[] = [];
    if (runId) {
      caseConds.push(`run_id = ?`);
      casesParams.push(runId);
    }
    if (bankFilter) {
      caseConds.push(`banks_json LIKE ?`);
      casesParams.push(`%"${bankFilter}"%`);
    }
    if (statusFilter) {
      caseConds.push(`status = ?`);
      casesParams.push(statusFilter);
    }
    if (onlyFailures) {
      caseConds.push(
        `(outcome IN ('REJECTED', 'LOST', 'RELEASE_REFUSED')
          OR uncertainty_notes IS NOT NULL
          OR EXISTS (
            SELECT 1 FROM freezes fx
            WHERE fx.run_id = cases.run_id AND fx.case_id = cases.case_id AND fx.status IN ('REJECTED', 'LAPSED')
          )
          OR EXISTS (
            SELECT 1 FROM case_steps sx
            WHERE sx.run_id = cases.run_id AND sx.case_id = cases.case_id
              AND (sx.kind IN ('TOOL_ERROR', 'LLM_ERROR', 'ERROR_TIMEOUT', 'FREEZE_LAPSED')
                   OR sx.result IN ('ERROR', 'REJECTED', 'BANK_TIMEOUT', 'LAPSED'))
          ))`,
      );
    }
    if (searchQ) {
      caseConds.push(`(case_id LIKE ? OR id LIKE ? OR outcome LIKE ?)`);
      casesParams.push(`%${searchQ}%`, `%${searchQ}%`, `%${searchQ}%`);
    }
    let casesSql = `SELECT * FROM cases`;
    if (caseConds.length > 0) casesSql += ` WHERE ${caseConds.join(' AND ')}`;
    casesSql += ` ORDER BY opened_at DESC LIMIT ?`;
    casesParams.push(limit);
    const cases = db.prepare(casesSql).all(...casesParams);

    const freezesParams: unknown[] = [];
    let freezesSql = `SELECT * FROM freezes`;
    const freezeConds: string[] = [];
    if (runId) {
      freezeConds.push(`run_id = ?`);
      freezesParams.push(runId);
    }
    if (bankFilter) {
      freezeConds.push(`bank = ?`);
      freezesParams.push(bankFilter);
    }
    if (onlyFailures) {
      freezeConds.push(`status IN ('REJECTED', 'LAPSED')`);
    }
    if (freezeConds.length > 0) freezesSql += ` WHERE ${freezeConds.join(' AND ')}`;
    freezesSql += ` ORDER BY id DESC LIMIT ?`;
    freezesParams.push(limit);
    const freezes = db.prepare(freezesSql).all(...freezesParams);

    const stepsParams: unknown[] = [];
    let stepsSql = `SELECT id, run_id, case_id, seq, city_ts, real_ts, kind, tool, result, reasoning, uncertainty, llm_cost FROM case_steps`;
    const stepConds: string[] = [];
    if (runId) {
      stepConds.push(`run_id = ?`);
      stepsParams.push(runId);
    }
    if (onlyFailures) {
      stepConds.push(`(kind IN ('TOOL_ERROR', 'LLM_ERROR', 'ERROR_TIMEOUT', 'FREEZE_LAPSED') OR result IN ('ERROR', 'REJECTED', 'BANK_TIMEOUT', 'LAPSED'))`);
    }
    if (searchQ) {
      stepConds.push(`(case_id LIKE ? OR reasoning LIKE ? OR tool LIKE ?)`);
      stepsParams.push(`%${searchQ}%`, `%${searchQ}%`, `%${searchQ}%`);
    }
    if (stepConds.length > 0) stepsSql += ` WHERE ${stepConds.join(' AND ')}`;
    stepsSql += ` ORDER BY id DESC LIMIT ?`;
    stepsParams.push(Math.max(limit, 250));
    const steps = db.prepare(stepsSql).all(...stepsParams);

    const eventConds: string[] = [];
    const eventParams: unknown[] = [];
    if (runId) {
      eventConds.push(`run_id = ?`);
      eventParams.push(runId);
    }
    if (onlyFailures) {
      eventConds.push(`status = 'ignored'`);
    }
    let eventSql = `SELECT id, run_id, n, kind, status, ignore_reason, attempts, received_at FROM events`;
    if (eventConds.length > 0) eventSql += ` WHERE ${eventConds.join(' AND ')}`;
    eventSql += ` ORDER BY id DESC LIMIT ?`;
    eventParams.push(Math.min(limit, 500));
    const events = db.prepare(eventSql).all(...eventParams);

    return { cases, freezes, steps, events };
  });

  fastify.get('/api/admin/cases/:id', { preHandler: adminGuard }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const query = request.query as { run_id?: string };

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
    const steps = db
      .prepare(`SELECT * FROM case_steps WHERE run_id = ? AND case_id = ? ORDER BY seq ASC`)
      .all(runId, caseId) as Array<Record<string, unknown>>;
    const freezes = db
      .prepare(`SELECT * FROM freezes WHERE run_id = ? AND case_id = ? ORDER BY id ASC`)
      .all(runId, caseId);
    const evidence = db
      .prepare(`SELECT evidence_id, kind, summary, source_message_id FROM case_evidence WHERE run_id = ? AND case_id = ? ORDER BY id ASC`)
      .all(runId, caseId);
    const corrections = db
      .prepare(`SELECT * FROM corrections WHERE run_id = ? AND case_id = ? ORDER BY id DESC`)
      .all(runId, caseId);
    const messages = db
      .prepare(`SELECT message_id, bank, customer_id, customer_name, transfer_ref, text, city_ts FROM case_messages WHERE run_id = ? AND case_id = ? ORDER BY city_ts ASC`)
      .all(runId, caseId);

    return {
      case: {
        ...caseRow,
        banks: JSON.parse(String(caseRow.banks_json || '[]')),
        victim_accounts: JSON.parse(String(caseRow.victim_accounts_json || '[]')),
        suspect_accounts: JSON.parse(String(caseRow.suspect_accounts_json || '[]')),
        linked_case_ids: JSON.parse(String(caseRow.linked_case_ids_json || '[]')),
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
        reasoning: s.reasoning,
        uncertainty: s.uncertainty,
        llm_cost: Number(Number(s.llm_cost || 0).toFixed(6)),
      })),
      freezes,
      evidence,
      corrections,
      messages,
    };
  });

  fastify.get('/api/admin/costs', { preHandler: adminGuard }, async (request) => {
    const query = request.query as { run_id?: string };
    const runId = query.run_id?.trim() || null;

    const params: unknown[] = [];
    let where = '';
    if (runId) {
      where = ` WHERE run_id = ?`;
      params.push(runId);
    }

    const totalRow = db
      .prepare(`SELECT COALESCE(SUM(llm_cost), 0) AS total_cost, COUNT(*) AS case_count FROM cases${where}`)
      .get(...params) as { total_cost: number; case_count: number };

    const caselessWhere = runId ? ` WHERE case_id IS NULL AND run_id = ?` : ` WHERE case_id IS NULL`;
    const caselessRow = db
      .prepare(`SELECT COALESCE(SUM(llm_cost), 0) AS caseless_cost FROM replies${caselessWhere}`)
      .get(...params) as { caseless_cost: number };

    const perCase = db
      .prepare(
        `SELECT run_id, case_id, status, outcome, banks_json, urgency, llm_cost, opened_at
         FROM cases${where}
         ORDER BY llm_cost DESC, opened_at DESC`,
      )
      .all(...params) as Array<Record<string, unknown>>;

    const caselessCost = Number(caselessRow.caseless_cost || 0);
    return {
      total_llm_cost: Number((totalRow.total_cost + caselessCost).toFixed(6)),
      caseless_reply_cost: Number(caselessCost.toFixed(6)),
      case_count: totalRow.case_count,
      cases: perCase.map((c) => ({
        ...c,
        banks: JSON.parse(String(c.banks_json || '[]')),
        llm_cost: Number(Number(c.llm_cost || 0).toFixed(6)),
      })),
    };
  });
}
