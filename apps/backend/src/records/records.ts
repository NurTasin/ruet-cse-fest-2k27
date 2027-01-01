import type { AppDatabase } from '../db/database.js';
import type { TransferRecord } from '@golden-hour/city-client';
import { maskPhoneNumbers, safeMaskedJson } from './privacy.js';

export type CaseLifecycleStatus = 'OPEN' | 'GATHERING' | 'DECIDING' | 'ACTED' | 'CLOSED';
export type CaseUrgency = 'LOW' | 'NORMAL' | 'HIGH' | 'CRITICAL';

export interface CaseRow {
  id: string;
  run_id: string;
  case_id: string;
  status: CaseLifecycleStatus;
  opened_at: string;
  closed_at: string | null;
  outcome: string | null;
  caller_ids_json: string;
  message_ids_json: string;
  victim_accounts_json: string;
  suspect_accounts_json: string;
  banks_json: string;
  linked_case_ids_json: string;
  cross_bank_reason: string | null;
  urgency: CaseUrgency;
  uncertainty_notes: string | null;
  llm_cost: number;
}

export interface CaseStepInput {
  caseId: string;
  runId: string;
  cityTs?: string | null;
  kind: string;
  tool?: string | null;
  input?: unknown;
  output?: unknown;
  result?: string | null;
  documentIds?: string[];
  evidenceIds?: string[];
  reasoning?: string | null;
  uncertainty?: string | null;
  llmCost?: number;
}

export interface ActionInsertInput {
  runId: string;
  caseId: string;
  actionId?: string | null;
  type: string;
  payload: unknown;
  readyAt?: string | null;
  status?: string;
  idempotencyKey?: string | null;
  timedOut?: boolean;
}

export interface FreezeUpsertInput {
  runId: string;
  caseId: string;
  freezeId?: string | null;
  bank: string;
  accountId: string;
  amount: number;
  basis?: string | null;
  evidence?: string[];
  kind?: string | null;
  status?: string;
  rejectReason?: string | null;
  renewed?: boolean;
}

export interface MessageRowInput {
  runId: string;
  messageId: string;
  caseId?: string | null;
  bank: string;
  customerId: string;
  customerName?: string | null;
  customerAccounts: string[];
  text: string;
  transferRef?: string | null;
  attachments?: unknown[];
  cityTs?: string | null;
}

export function filterRealBanks(banks: string[]): string[] {
  return [...new Set(banks.filter((b) => {
    if (!b) return false;
    const upper = b.toUpperCase();
    return upper !== 'CASH' && upper !== 'UNKNOWN';
  }))];
}

function mergeUnique(existingJson: string | null | undefined, incoming: string[]): string {
  const arr: string[] = existingJson ? (JSON.parse(existingJson) as string[]) : [];
  const set = new Set(arr);
  for (const item of incoming) {
    if (item) set.add(item);
  }
  return JSON.stringify([...set]);
}

export class RecordsService {
  constructor(private readonly db: AppDatabase) {}

  // --- Runs ---

  ensureRun(runId: string, cityUrl: string, status = 'JOINING'): void {
    this.db
      .prepare(`INSERT OR IGNORE INTO runs (run_id, city_url, status) VALUES (?, ?, ?)`)
      .run(runId, cityUrl, status);
  }

  addRunBank(runId: string, bankId: string, bankName?: string): void {
    const row = this.db
      .prepare(`SELECT banks_json FROM runs WHERE run_id = ?`)
      .get(runId) as { banks_json: string } | undefined;
    const banksJson = mergeUnique(row?.banks_json, [bankId]);
    this.db
      .prepare(`UPDATE runs SET banks_json = ? WHERE run_id = ?`)
      .run(banksJson, runId);

    this.db
      .prepare(
        `INSERT INTO banks (bank_id, name, connected, approved, suspended, activity_count)
         VALUES (?, ?, 1, 0, 0, 0)
         ON CONFLICT(bank_id) DO UPDATE SET connected = 1`,
      )
      .run(bankId, bankName || bankId);
  }

  markRunStarted(
    runId: string,
    startsAt: string,
    endsAt: string,
    secondsPerMinute: number,
  ): void {
    this.db
      .prepare(
        `UPDATE runs SET status = 'RUNNING', started_at = ?, ends_at = ?, seconds_per_minute = ?
         WHERE run_id = ?`,
      )
      .run(startsAt, endsAt, secondsPerMinute, runId);
  }

  markRunEnded(runId: string, endedAt: string): void {
    this.db
      .prepare(`UPDATE runs SET status = 'ENDED', ended_at = ? WHERE run_id = ?`)
      .run(endedAt, runId);
  }

  updateRunLastEventN(runId: string, n: number): void {
    this.db
      .prepare(
        `UPDATE runs SET last_event_n = CASE WHEN last_event_n < ? THEN ? ELSE last_event_n END
         WHERE run_id = ?`,
      )
      .run(n, n, runId);
  }

  getActiveRuns(): Array<{ run_id: string; last_event_n: number; status: string }> {
    return this.db
      .prepare(`SELECT run_id, last_event_n, status FROM runs WHERE status IN ('JOINING', 'RUNNING')`)
      .all() as Array<{ run_id: string; last_event_n: number; status: string }>;
  }

  incrementBankActivity(bankId: string): void {
    this.db
      .prepare(`UPDATE banks SET activity_count = activity_count + 1 WHERE bank_id = ?`)
      .run(bankId);
  }

  // --- Messages ---

  saveMessage(msg: MessageRowInput): void {
    this.db
      .prepare(
        `INSERT OR IGNORE INTO case_messages
         (run_id, message_id, case_id, bank, customer_id, customer_name, customer_accounts_json, text, transfer_ref, attachments_json, city_ts)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        msg.runId,
        msg.messageId,
        msg.caseId ?? null,
        msg.bank,
        msg.customerId,
        msg.customerName ?? null,
        JSON.stringify(msg.customerAccounts),
        maskPhoneNumbers(msg.text),
        msg.transferRef ?? null,
        safeMaskedJson(msg.attachments ?? []),
        msg.cityTs ?? null,
      );
  }

  linkMessageToCase(runId: string, messageId: string, caseId: string): void {
    this.db
      .prepare(`UPDATE case_messages SET case_id = ? WHERE run_id = ? AND message_id = ?`)
      .run(caseId, runId, messageId);
  }

  getMessage(runId: string, messageId: string): (MessageRowInput & { caseId: string | null }) | null {
    const row = this.db
      .prepare(`SELECT * FROM case_messages WHERE run_id = ? AND message_id = ?`)
      .get(runId, messageId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      runId: String(row.run_id),
      messageId: String(row.message_id),
      caseId: row.case_id ? String(row.case_id) : null,
      bank: String(row.bank),
      customerId: String(row.customer_id),
      customerName: row.customer_name ? String(row.customer_name) : null,
      customerAccounts: JSON.parse(String(row.customer_accounts_json || '[]')) as string[],
      text: String(row.text),
      transferRef: row.transfer_ref ? String(row.transfer_ref) : null,
      attachments: JSON.parse(String(row.attachments_json || '[]')) as unknown[],
      cityTs: row.city_ts ? String(row.city_ts) : null,
    };
  }

  getCaseMessages(runId: string, caseId: string): Array<MessageRowInput & { caseId: string | null }> {
    const rows = this.db
      .prepare(`SELECT * FROM case_messages WHERE run_id = ? AND case_id = ? ORDER BY city_ts ASC`)
      .all(runId, caseId) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      runId: String(row.run_id),
      messageId: String(row.message_id),
      caseId: row.case_id ? String(row.case_id) : null,
      bank: String(row.bank),
      customerId: String(row.customer_id),
      customerName: row.customer_name ? String(row.customer_name) : null,
      customerAccounts: JSON.parse(String(row.customer_accounts_json || '[]')) as string[],
      text: String(row.text),
      transferRef: row.transfer_ref ? String(row.transfer_ref) : null,
      attachments: JSON.parse(String(row.attachments_json || '[]')) as unknown[],
      cityTs: row.city_ts ? String(row.city_ts) : null,
    }));
  }

  // --- Cases ---

  createCase(params: {
    runId: string;
    caseId: string;
    openedAt: string;
    callerIds?: string[];
    messageIds?: string[];
    victimAccounts?: string[];
    banks?: string[];
    urgency?: CaseUrgency;
  }): CaseRow {
    const id = `${params.runId}:${params.caseId}`;
    this.db
      .prepare(
        `INSERT OR IGNORE INTO cases
         (id, run_id, case_id, status, opened_at, caller_ids_json, message_ids_json, victim_accounts_json, suspect_accounts_json, banks_json, linked_case_ids_json, urgency, llm_cost)
         VALUES (?, ?, ?, 'OPEN', ?, ?, ?, ?, '[]', ?, '[]', ?, 0)`,
      )
      .run(
        id,
        params.runId,
        params.caseId,
        params.openedAt,
        JSON.stringify([...new Set(params.callerIds ?? [])]),
        JSON.stringify([...new Set(params.messageIds ?? [])]),
        JSON.stringify([...new Set(params.victimAccounts ?? [])]),
        JSON.stringify(filterRealBanks(params.banks ?? [])),
        params.urgency ?? 'NORMAL',
      );
    return this.getCase(params.runId, params.caseId)!;
  }

  getCase(runId: string, caseId: string): CaseRow | null {
    const row = this.db
      .prepare(`SELECT * FROM cases WHERE run_id = ? AND case_id = ?`)
      .get(runId, caseId) as CaseRow | undefined;
    return row ?? null;
  }

  getOpenCases(runId: string): CaseRow[] {
    return this.db
      .prepare(`SELECT * FROM cases WHERE run_id = ? AND status != 'CLOSED'`)
      .all(runId) as CaseRow[];
  }

  getAllCasesInRun(runId: string): CaseRow[] {
    return this.db
      .prepare(`SELECT * FROM cases WHERE run_id = ? ORDER BY opened_at DESC`)
      .all(runId) as CaseRow[];
  }

  updateCaseMeta(
    runId: string,
    caseId: string,
    patch: {
      status?: CaseLifecycleStatus;
      addCallerIds?: string[];
      addMessageIds?: string[];
      addVictimAccounts?: string[];
      addSuspectAccounts?: string[];
      addBanks?: string[];
      addLinkedCaseIds?: string[];
      crossBankReason?: string;
      urgency?: CaseUrgency;
      uncertaintyNotes?: string;
    },
  ): void {
    const existing = this.getCase(runId, caseId);
    if (!existing) return;

    const banksJson = patch.addBanks
      ? mergeUnique(existing.banks_json, filterRealBanks(patch.addBanks))
      : existing.banks_json;
    const banksArr = filterRealBanks(JSON.parse(banksJson) as string[]);
    const crossBankReason =
      patch.crossBankReason ??
      existing.cross_bank_reason ??
      (banksArr.length > 1
        ? `Stolen funds or accounts span multiple banks (${banksArr.join(', ')}); each bank sees its own accounts/freezes plus a connected cross-bank summary to coordinate freezes.`
        : null);

    this.db
      .prepare(
        `UPDATE cases SET
           status = ?,
           caller_ids_json = ?,
           message_ids_json = ?,
           victim_accounts_json = ?,
           suspect_accounts_json = ?,
           banks_json = ?,
           linked_case_ids_json = ?,
           cross_bank_reason = ?,
           urgency = ?,
           uncertainty_notes = ?
         WHERE run_id = ? AND case_id = ?`,
      )
      .run(
        patch.status ?? existing.status,
        patch.addCallerIds
          ? mergeUnique(existing.caller_ids_json, patch.addCallerIds)
          : existing.caller_ids_json,
        patch.addMessageIds
          ? mergeUnique(existing.message_ids_json, patch.addMessageIds)
          : existing.message_ids_json,
        patch.addVictimAccounts
          ? mergeUnique(existing.victim_accounts_json, patch.addVictimAccounts)
          : existing.victim_accounts_json,
        patch.addSuspectAccounts
          ? mergeUnique(existing.suspect_accounts_json, patch.addSuspectAccounts)
          : existing.suspect_accounts_json,
        banksJson,
        patch.addLinkedCaseIds
          ? mergeUnique(existing.linked_case_ids_json, patch.addLinkedCaseIds)
          : existing.linked_case_ids_json,
        crossBankReason,
        patch.urgency ?? existing.urgency,
        patch.uncertaintyNotes !== undefined
          ? maskPhoneNumbers(patch.uncertaintyNotes)
          : existing.uncertainty_notes,
        runId,
        caseId,
      );
  }

  closeCase(runId: string, caseId: string, outcome: string, closedAt: string): void {
    this.db
      .prepare(
        `UPDATE cases SET status = 'CLOSED', outcome = ?, closed_at = ? WHERE run_id = ? AND case_id = ?`,
      )
      .run(outcome, closedAt, runId, caseId);
  }

  // --- Case Steps (ordered + cost rollup) ---

  addCaseStep(step: CaseStepInput): number {
    const cost = Number(step.llmCost ?? 0);
    const tx = this.db.transaction(() => {
      const row = this.db
        .prepare(`SELECT COALESCE(MAX(seq), 0) AS max_seq FROM case_steps WHERE run_id = ? AND case_id = ?`)
        .get(step.runId, step.caseId) as { max_seq: number };
      const nextSeq = row.max_seq + 1;

      this.db
        .prepare(
          `INSERT INTO case_steps
           (case_id, run_id, seq, city_ts, real_ts, kind, tool, input_json, output_json, result, document_ids_json, evidence_ids_json, reasoning, uncertainty, llm_cost)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          step.caseId,
          step.runId,
          nextSeq,
          step.cityTs ?? null,
          new Date().toISOString(),
          step.kind,
          step.tool ?? null,
          safeMaskedJson(step.input),
          safeMaskedJson(step.output),
          step.result ? maskPhoneNumbers(step.result) : null,
          JSON.stringify([...new Set(step.documentIds ?? [])]),
          JSON.stringify([...new Set(step.evidenceIds ?? [])]),
          step.reasoning ? maskPhoneNumbers(step.reasoning) : null,
          step.uncertainty ? maskPhoneNumbers(step.uncertainty) : null,
          cost,
        );

      if (cost > 0) {
        this.db
          .prepare(`UPDATE cases SET llm_cost = llm_cost + ? WHERE run_id = ? AND case_id = ?`)
          .run(cost, step.runId, step.caseId);
      }

      return nextSeq;
    });

    return tx();
  }

  getCaseSteps(runId: string, caseId: string): Array<Record<string, unknown>> {
    return this.db
      .prepare(`SELECT * FROM case_steps WHERE run_id = ? AND case_id = ? ORDER BY seq ASC`)
      .all(runId, caseId) as Array<Record<string, unknown>>;
  }

  // --- Evidence ---

  addEvidence(
    runId: string,
    caseId: string,
    evidenceId: string,
    kind: string,
    summary?: string,
    sourceMessageId?: string,
  ): void {
    this.db
      .prepare(
        `INSERT OR IGNORE INTO case_evidence
         (run_id, case_id, evidence_id, kind, summary, source_message_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        runId,
        caseId,
        evidenceId,
        kind,
        summary ? maskPhoneNumbers(summary) : null,
        sourceMessageId ?? null,
        new Date().toISOString(),
      );
  }

  getCaseEvidence(
    runId: string,
    caseId: string,
  ): Array<{ evidence_id: string; kind: string; summary: string | null; source_message_id: string | null }> {
    return this.db
      .prepare(
        `SELECT evidence_id, kind, summary, source_message_id FROM case_evidence WHERE run_id = ? AND case_id = ? ORDER BY id ASC`,
      )
      .all(runId, caseId) as Array<{
      evidence_id: string;
      kind: string;
      summary: string | null;
      source_message_id: string | null;
    }>;
  }

  // --- Actions ---

  recordAction(input: ActionInsertInput): number {
    const info = this.db
      .prepare(
        `INSERT INTO actions
         (run_id, case_id, action_id, type, payload_json, ready_at, status, idempotency_key, timed_out, reconciled, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
      )
      .run(
        input.runId,
        input.caseId,
        input.actionId ?? null,
        input.type,
        safeMaskedJson(input.payload),
        input.readyAt ?? null,
        input.status ?? 'PENDING',
        input.idempotencyKey ?? null,
        input.timedOut ? 1 : 0,
        new Date().toISOString(),
      );
    return Number(info.lastInsertRowid);
  }

  completeAction(runId: string, actionId: string, result: unknown, status = 'DONE'): Record<string, unknown> | null {
    const row = this.db
      .prepare(`SELECT * FROM actions WHERE run_id = ? AND action_id = ?`)
      .get(runId, actionId) as Record<string, unknown> | undefined;
    if (!row) return null;

    this.db
      .prepare(`UPDATE actions SET status = ?, result_json = ? WHERE id = ?`)
      .run(status, safeMaskedJson(result), row.id);
    return row;
  }

  getCaseActions(runId: string, caseId: string): Array<Record<string, unknown>> {
    return this.db
      .prepare(`SELECT * FROM actions WHERE run_id = ? AND case_id = ? ORDER BY id ASC`)
      .all(runId, caseId) as Array<Record<string, unknown>>;
  }

  getActionById(runId: string, actionId: string): Record<string, unknown> | null {
    const row = this.db
      .prepare(`SELECT * FROM actions WHERE run_id = ? AND action_id = ? LIMIT 1`)
      .get(runId, actionId) as Record<string, unknown> | undefined;
    return row ?? null;
  }

  getPendingActions(runId: string): Array<Record<string, unknown>> {
    return this.db
      .prepare(`SELECT * FROM actions WHERE run_id = ? AND status = 'PENDING'`)
      .all(runId) as Array<Record<string, unknown>>;
  }

  markActionReconciled(rowId: number, status = 'RECONCILED'): void {
    this.db
      .prepare(`UPDATE actions SET reconciled = 1, status = ? WHERE id = ?`)
      .run(status, rowId);
  }

  // --- Freezes ---

  upsertFreeze(input: FreezeUpsertInput): void {
    const now = new Date().toISOString();

    if (input.freezeId) {
      const existing = this.db
        .prepare(`SELECT id FROM freezes WHERE run_id = ? AND freeze_id = ?`)
        .get(input.runId, input.freezeId) as { id: number } | undefined;

      if (existing) {
        this.db
          .prepare(
            `UPDATE freezes SET
               status = ?,
               kind = COALESCE(?, kind),
               basis = COALESCE(?, basis),
               reject_reason = ?,
               renewed = CASE WHEN ? = 1 THEN 1 ELSE renewed END,
               resolved_at = CASE WHEN ? IN ('LAPSED', 'RELEASED', 'REJECTED') THEN ? ELSE resolved_at END
             WHERE id = ?`,
          )
          .run(
            input.status ?? 'ACTIVE',
            input.kind ?? null,
            input.basis ?? null,
            input.rejectReason ?? null,
            input.renewed ? 1 : 0,
            input.status ?? 'ACTIVE',
            now,
            existing.id,
          );
        return;
      }

      // Deduplicate: promote the matching pending STARTING row (freeze_id IS NULL) in place, preferring exact amount match
      const pending =
        (input.amount > 0
          ? (this.db
              .prepare(
                `SELECT id FROM freezes
                 WHERE run_id = ? AND case_id = ? AND account_id = ? AND amount = ? AND status = 'STARTING' AND freeze_id IS NULL
                 ORDER BY id ASC LIMIT 1`,
              )
              .get(input.runId, input.caseId, input.accountId, input.amount) as { id: number } | undefined)
          : undefined) ??
        (this.db
          .prepare(
            `SELECT id FROM freezes
             WHERE run_id = ? AND case_id = ? AND account_id = ? AND status = 'STARTING' AND freeze_id IS NULL
             ORDER BY id DESC LIMIT 1`,
          )
          .get(input.runId, input.caseId, input.accountId) as { id: number } | undefined);

      if (pending) {
        this.db
          .prepare(
            `UPDATE freezes SET
               freeze_id = ?,
               bank = COALESCE(NULLIF(?, 'UNKNOWN'), bank),
               amount = CASE WHEN ? > 0 THEN ? ELSE amount END,
               basis = COALESCE(?, basis),
               kind = COALESCE(?, kind),
               status = ?,
               reject_reason = ?,
               renewed = CASE WHEN ? = 1 THEN 1 ELSE renewed END,
               resolved_at = CASE WHEN ? IN ('LAPSED', 'RELEASED', 'REJECTED') THEN ? ELSE resolved_at END
             WHERE id = ?`,
          )
          .run(
            input.freezeId,
            input.bank,
            input.amount,
            input.amount,
            input.basis ?? null,
            input.kind ?? null,
            input.status ?? 'ACTIVE',
            input.rejectReason ?? null,
            input.renewed ? 1 : 0,
            input.status ?? 'ACTIVE',
            now,
            pending.id,
          );
        return;
      }
    }

    // If a REQUEST_FREEZE was rejected without a freeze_id, update the pending STARTING row in place
    if (!input.freezeId && input.status === 'REJECTED') {
      const pending =
        (input.amount > 0
          ? (this.db
              .prepare(
                `SELECT id FROM freezes
                 WHERE run_id = ? AND case_id = ? AND account_id = ? AND amount = ? AND status = 'STARTING' AND freeze_id IS NULL
                 ORDER BY id ASC LIMIT 1`,
              )
              .get(input.runId, input.caseId, input.accountId, input.amount) as { id: number } | undefined)
          : undefined) ??
        (this.db
          .prepare(
            `SELECT id FROM freezes
             WHERE run_id = ? AND case_id = ? AND account_id = ? AND status = 'STARTING' AND freeze_id IS NULL
             ORDER BY id DESC LIMIT 1`,
          )
          .get(input.runId, input.caseId, input.accountId) as { id: number } | undefined);

      if (pending) {
        this.db
          .prepare(
            `UPDATE freezes SET
               status = 'REJECTED',
               reject_reason = ?,
               basis = COALESCE(?, basis),
               resolved_at = ?
             WHERE id = ?`,
          )
          .run(input.rejectReason ?? null, input.basis ?? null, now, pending.id);
        return;
      }
    }

    this.db
      .prepare(
        `INSERT INTO freezes
         (run_id, case_id, freeze_id, bank, account_id, amount, basis, evidence_json, kind, status, reject_reason, created_at, renewed)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.runId,
        input.caseId,
        input.freezeId ?? null,
        input.bank,
        input.accountId,
        input.amount,
        input.basis ?? null,
        JSON.stringify(input.evidence ?? []),
        input.kind ?? null,
        input.status ?? 'STARTING',
        input.rejectReason ?? null,
        now,
        input.renewed ? 1 : 0,
      );
  }

  /**
   * Records a rejection reason for a follow-up CONFIRM_FREEZE or RELEASE_FREEZE
   * without clobbering the freeze's current status (e.g. ACTIVE / UNDER_REVIEW).
   */
  recordFreezeRejectionNote(runId: string, freezeId: string, rejectReason: string): Record<string, unknown> | null {
    const row = this.db
      .prepare(`SELECT * FROM freezes WHERE run_id = ? AND freeze_id = ?`)
      .get(runId, freezeId) as Record<string, unknown> | undefined;
    if (!row) return null;

    this.db
      .prepare(`UPDATE freezes SET reject_reason = ? WHERE id = ?`)
      .run(rejectReason, row.id);
    return row;
  }

  updateFreezeStatus(runId: string, freezeId: string, status: string, rejectReason?: string): Record<string, unknown> | null {
    const row = this.db
      .prepare(`SELECT * FROM freezes WHERE run_id = ? AND freeze_id = ?`)
      .get(runId, freezeId) as Record<string, unknown> | undefined;
    if (!row) return null;

    const resolvedAt =
      status === 'LAPSED' || status === 'RELEASED' || status === 'REJECTED'
        ? new Date().toISOString()
        : (row.resolved_at as string | null);

    this.db
      .prepare(`UPDATE freezes SET status = ?, reject_reason = COALESCE(?, reject_reason), resolved_at = ? WHERE id = ?`)
      .run(status, rejectReason ?? null, resolvedAt, row.id);
    return row;
  }

  getCaseFreezes(runId: string, caseId: string): Array<Record<string, unknown>> {
    return this.db
      .prepare(`SELECT * FROM freezes WHERE run_id = ? AND case_id = ? ORDER BY id ASC`)
      .all(runId, caseId) as Array<Record<string, unknown>>;
  }

  getRunFreezesForAccounts(
    runId: string,
    accountIds: string[],
    excludeCaseId?: string,
  ): Array<Record<string, unknown>> {
    if (accountIds.length === 0) return [];
    const placeholders = accountIds.map(() => '?').join(',');
    const params: unknown[] = [runId, ...accountIds];
    let excludeClause = '';
    if (excludeCaseId) {
      excludeClause = ' AND f.case_id != ?';
      params.push(excludeCaseId);
    }
    return this.db
      .prepare(
        `SELECT f.case_id, f.freeze_id, f.account_id, f.amount, f.basis, f.kind, f.status,
                c.outcome AS case_outcome, c.victim_accounts_json
         FROM freezes f
         LEFT JOIN cases c ON c.run_id = f.run_id AND c.case_id = f.case_id
         WHERE f.run_id = ? AND f.account_id IN (${placeholders})${excludeClause}
         ORDER BY f.id ASC`,
      )
      .all(...params) as Array<Record<string, unknown>>;
  }

  // --- Transfers Cache (for linking + money map) ---

  cacheTransfer(runId: string, tx: TransferRecord): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO transfers_cache
         (run_id, ref, at, amount, memo, from_account, from_bank, to_account, to_bank)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        runId,
        tx.ref,
        tx.at,
        tx.amount,
        maskPhoneNumbers(tx.memo || ''),
        tx.from_account,
        tx.from_bank,
        tx.to_account,
        tx.to_bank,
      );
  }

  getCachedTransfersForAccounts(runId: string, accounts: string[]): TransferRecord[] {
    if (accounts.length === 0) return [];
    const placeholders = accounts.map(() => '?').join(',');
    return this.db
      .prepare(
        `SELECT ref, at, amount, memo, from_account, from_bank, to_account, to_bank
         FROM transfers_cache
         WHERE run_id = ? AND (from_account IN (${placeholders}) OR to_account IN (${placeholders}))
         ORDER BY at ASC`,
      )
      .all(runId, ...accounts, ...accounts) as TransferRecord[];
  }

  // --- Replies ---

  hasReplyForMessage(runId: string, messageId: string): boolean {
    const row = this.db
      .prepare(`SELECT 1 FROM replies WHERE run_id = ? AND message_id = ? LIMIT 1`)
      .get(runId, messageId);
    return Boolean(row);
  }

  recordReply(params: {
    runId: string;
    caseId?: string | null;
    messageId?: string | null;
    toCaller?: string | null;
    toBank?: string | null;
    body: string;
    result?: string;
    llmCost?: number;
  }): void {
    this.db
      .prepare(
        `INSERT INTO replies (run_id, case_id, message_id, to_caller, to_bank, body, sent_at, result, llm_cost)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        params.runId,
        params.caseId ?? null,
        params.messageId ?? null,
        params.toCaller ?? null,
        params.toBank ?? null,
        maskPhoneNumbers(params.body),
        new Date().toISOString(),
        params.result ?? 'SENT',
        Number(params.llmCost ?? 0),
      );
  }

  // --- Notices ---

  getActiveNoticesForBank(bank: string): Array<{ id: number; body: string; updated_at: string }> {
    return this.db
      .prepare(`SELECT id, body, updated_at FROM notices WHERE bank = ? AND active = 1 ORDER BY updated_at DESC`)
      .all(bank) as Array<{ id: number; body: string; updated_at: string }>;
  }

  // --- Officer Corrections (Optional Task #3) ---

  getCorrectionsForBank(bank: string, limit = 10): Array<{ id: number; bank_id: string; case_id: string; officer: string; marked_wrong: number; why: string; at: string }> {
    return this.getCorrectionsForBanks([bank], limit);
  }

  getCorrectionsForBanks(banks: string[], limit = 10): Array<{ id: number; bank_id: string; case_id: string; officer: string; marked_wrong: number; why: string; at: string }> {
    const clean = filterRealBanks(banks);
    if (clean.length === 0) return [];
    const placeholders = clean.map(() => '?').join(',');
    return this.db
      .prepare(
        `SELECT id, bank_id, case_id, officer, marked_wrong, why, at
         FROM corrections WHERE bank_id IN (${placeholders}) ORDER BY id DESC LIMIT ?`,
      )
      .all(...clean, limit) as Array<{
      id: number;
      bank_id: string;
      case_id: string;
      officer: string;
      marked_wrong: number;
      why: string;
      at: string;
    }>;
  }

  getCaseCorrections(runId: string, caseId: string): Array<Record<string, unknown>> {
    return this.db
      .prepare(`SELECT * FROM corrections WHERE run_id = ? AND case_id = ? ORDER BY id DESC`)
      .all(runId, caseId) as Array<Record<string, unknown>>;
  }
}
