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
    const query = request.query as { run_id?: string; only_failures?: string };
    const runId = query.run_id?.trim() || null;
    const onlyFailures = query.only_failures === 'true' || query.only_failures === '1';

    const casesParams: unknown[] = [];
    let casesSql = `SELECT * FROM cases`;
    if (runId) {
      casesSql += ` WHERE run_id = ?`;
      casesParams.push(runId);
    }
    casesSql += ` ORDER BY opened_at DESC LIMIT 200`;
    const cases = db.prepare(casesSql).all(...casesParams);

    const freezesParams: unknown[] = [];
    let freezesSql = `SELECT * FROM freezes`;
    const freezeConds: string[] = [];
    if (runId) {
      freezeConds.push(`run_id = ?`);
      freezesParams.push(runId);
    }
    if (onlyFailures) {
      freezeConds.push(`status IN ('REJECTED', 'LAPSED')`);
    }
    if (freezeConds.length > 0) freezesSql += ` WHERE ${freezeConds.join(' AND ')}`;
    freezesSql += ` ORDER BY id DESC LIMIT 200`;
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
    if (stepConds.length > 0) stepsSql += ` WHERE ${stepConds.join(' AND ')}`;
    stepsSql += ` ORDER BY id DESC LIMIT 250`;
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
    eventSql += ` ORDER BY id DESC LIMIT 100`;
    const events = db.prepare(eventSql).all(...eventParams);

    return { cases, freezes, steps, events };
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
