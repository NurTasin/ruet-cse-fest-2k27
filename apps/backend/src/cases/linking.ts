import type { MessageEvent } from '@golden-hour/city-client';
import type { CaseRow, RecordsService } from '../records/records.js';

export interface JoinMatch {
  caseId: string;
  reason: string;
}

/**
 * Deterministic case joining: checks open cases in the same run for:
 *  - same victim customer.id
 *  - same transfer_ref
 *  - overlapping suspect or victim account from transfers_cache
 */
export function findMatchingOpenCase(
  records: RecordsService,
  event: MessageEvent,
  suspectAccountsFromTransfer: string[] = [],
): JoinMatch | null {
  const openCases = records.getOpenCases(event.run_id);
  const incomingAccounts = new Set([...event.customer.accounts, ...suspectAccountsFromTransfer]);

  for (const c of openCases) {
    const callerIds = JSON.parse(c.caller_ids_json || '[]') as string[];
    const victimAccounts = JSON.parse(c.victim_accounts_json || '[]') as string[];
    const suspectAccounts = JSON.parse(c.suspect_accounts_json || '[]') as string[];

    if (callerIds.includes(event.customer.id)) {
      return {
        caseId: c.case_id,
        reason: `Same caller customer.id (${event.customer.id})`,
      };
    }

    if (event.transfer_ref) {
      const msgs = records.getCaseMessages(event.run_id, c.case_id);
      if (msgs.some((m) => m.transferRef === event.transfer_ref)) {
        return {
          caseId: c.case_id,
          reason: `Same transfer_ref (${event.transfer_ref})`,
        };
      }
    }

    for (const acct of suspectAccounts) {
      if (incomingAccounts.has(acct)) {
        return {
          caseId: c.case_id,
          reason: `Overlapping suspect account (${acct})`,
        };
      }
    }

    for (const acct of victimAccounts) {
      if (event.customer.accounts.includes(acct)) {
        return {
          caseId: c.case_id,
          reason: `Overlapping victim account (${acct})`,
        };
      }
    }
  }

  return null;
}

/**
 * Optional Task #2: Linked cases
 * Connects distinct cases whose stolen money flowed into the same suspect/criminal account.
 */
export function updateLinkedCases(records: RecordsService, runId: string, caseId: string): string[] {
  const target = records.getCase(runId, caseId);
  if (!target) return [];

  const targetSuspects = new Set(JSON.parse(target.suspect_accounts_json || '[]') as string[]);
  if (targetSuspects.size === 0) return [];

  const allCases: CaseRow[] = records.getAllCasesInRun(runId);
  const linked: string[] = [];

  for (const other of allCases) {
    if (other.case_id === caseId) continue;
    const otherSuspects = JSON.parse(other.suspect_accounts_json || '[]') as string[];
    const overlap = otherSuspects.filter((a) => targetSuspects.has(a));
    if (overlap.length > 0) {
      linked.push(other.case_id);
      records.updateCaseMeta(runId, caseId, { addLinkedCaseIds: [other.case_id] });
      records.updateCaseMeta(runId, other.case_id, { addLinkedCaseIds: [caseId] });
    }
  }

  return linked;
}
