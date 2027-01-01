import crypto from 'node:crypto';
import type { AppDatabase } from '../db/database.js';
import type { IncomingEvent, StoredEventRow } from './types.js';
import { maskPhoneNumbers } from '../records/privacy.js';

export function computeDedupKey(runId: string, n: number, kind: string): string {
  return crypto.createHash('sha256').update(`${runId}|${n}|${kind}`).digest('hex');
}

export class EventStore {
  constructor(private readonly db: AppDatabase) {}

  insertEvent(event: IncomingEvent): { inserted: boolean; dedupKey: string; rowId?: number } {
    const dedupKey = computeDedupKey(event.run_id, event.n, event.kind);
    const now = new Date().toISOString();

    const result = this.db
      .prepare(
        `INSERT OR IGNORE INTO events
         (dedup_key, run_id, n, kind, payload_json, received_at, status, attempts, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'new', 0, ?)`,
      )
      .run(dedupKey, event.run_id, event.n, event.kind, JSON.stringify(event), now, now);

    return {
      inserted: result.changes > 0,
      dedupKey,
      rowId: result.changes > 0 ? Number(result.lastInsertRowid) : undefined,
    };
  }

  claimNextEvents(limit: number): StoredEventRow[] {
    const tx = this.db.transaction(() => {
      const rows = this.db
        .prepare(
          `SELECT * FROM events
           WHERE status = 'new'
           ORDER BY run_id ASC, n ASC, id ASC
           LIMIT ?`,
        )
        .all(limit) as StoredEventRow[];

      if (rows.length === 0) return [];

      const now = new Date().toISOString();
      const markProcessing = this.db.prepare(
        `UPDATE events SET status = 'processing', attempts = attempts + 1, updated_at = ? WHERE id = ?`,
      );
      for (const row of rows) {
        markProcessing.run(now, row.id);
        row.status = 'processing';
        row.attempts += 1;
      }
      return rows;
    });

    return tx();
  }

  markDone(id: number): void {
    const row = this.db.prepare(`SELECT payload_json FROM events WHERE id = ?`).get(id) as
      | { payload_json: string }
      | undefined;
    const maskedPayload = row ? maskPhoneNumbers(row.payload_json) : null;
    if (maskedPayload !== null) {
      this.db
        .prepare(`UPDATE events SET status = 'done', payload_json = ?, updated_at = ? WHERE id = ?`)
        .run(maskedPayload, new Date().toISOString(), id);
    } else {
      this.db
        .prepare(`UPDATE events SET status = 'done', updated_at = ? WHERE id = ?`)
        .run(new Date().toISOString(), id);
    }
  }

  markIgnored(id: number, reason: string): void {
    const row = this.db.prepare(`SELECT payload_json FROM events WHERE id = ?`).get(id) as
      | { payload_json: string }
      | undefined;
    const maskedPayload = row ? maskPhoneNumbers(row.payload_json) : null;
    if (maskedPayload !== null) {
      this.db
        .prepare(`UPDATE events SET status = 'ignored', ignore_reason = ?, payload_json = ?, updated_at = ? WHERE id = ?`)
        .run(maskPhoneNumbers(reason), maskedPayload, new Date().toISOString(), id);
    } else {
      this.db
        .prepare(`UPDATE events SET status = 'ignored', ignore_reason = ?, updated_at = ? WHERE id = ?`)
        .run(maskPhoneNumbers(reason), new Date().toISOString(), id);
    }
  }

  requeue(id: number): void {
    this.db
      .prepare(`UPDATE events SET status = 'new', updated_at = ? WHERE id = ?`)
      .run(new Date().toISOString(), id);
  }

  resetInFlightOnBoot(): number {
    const result = this.db
      .prepare(`UPDATE events SET status = 'new', updated_at = ? WHERE status = 'processing'`)
      .run(new Date().toISOString());
    return result.changes;
  }

  getMaxEventN(runId: string): number {
    const row = this.db
      .prepare(`SELECT COALESCE(MAX(n), 0) AS max_n FROM events WHERE run_id = ?`)
      .get(runId) as { max_n: number };
    return row.max_n;
  }

  countByStatus(): Record<string, number> {
    const rows = this.db
      .prepare(`SELECT status, COUNT(*) AS cnt FROM events GROUP BY status`)
      .all() as Array<{ status: string; cnt: number }>;
    const out: Record<string, number> = { new: 0, processing: 0, done: 0, ignored: 0 };
    for (const r of rows) {
      out[r.status] = r.cnt;
    }
    return out;
  }
}
