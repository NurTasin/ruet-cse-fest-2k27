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
const FAMILY_REPORT_RE =
  /\b(?:ammur|abbur|ammu|abbu|ma|baba|mother|father|wife|husband|spouse|sister|brother|bhai|bon|chele|meye)\b|মা|বাবা|স্ত্রী|স্বামী|ভাই|বোন/i;

const WRONG_FREEZE_TEXT_RE =
  /\b(?:wrong(?:ly)?\s*froz\w*|account\s*froz\w*|unfreeze|release\s*freeze|atke\s*ache|atke\s*rakhsen|taka\s*tulte\s*parchi\s*na)\b|(?:ভুল\s*ফ্রিজ|আটকে\s*আছে|আটকে\s*রেখেছেন)/i;

function extractReportedAmounts(text: string): number[] {
  const amounts = new Set<number>();
  const hajarRe = /\b(\d{1,3}(?:,\d{3})*|\d+(?:\.\d+)?)\s*(?:hajar|hazar|k)\b/gi;
  let m: RegExpExecArray | null;
  while ((m = hajarRe.exec(text)) !== null) {
    const val = Math.round(Number(m[1].replace(/,/g, '')) * 1000);
    if (Number.isFinite(val) && val >= 5000) amounts.add(val);
  }
  const plainRe = /\b(\d{1,3}(?:,\d{2,3})+|\d{4,7})\b/g;
  while ((m = plainRe.exec(text)) !== null) {
    const val = Math.round(Number(m[1].replace(/,/g, '')));
    if (Number.isFinite(val) && val >= 5000) amounts.add(val);
  }
  return [...amounts];
}

export function findMatchingOpenCase(
  records: RecordsService,
  event: MessageEvent,
  suspectAccountsFromTransfer: string[] = [],
): JoinMatch | null {
  const openCases = records.getOpenCases(event.run_id);
  const text = event.text || '';
  const mentionedAccounts = (text.match(/\b(?:BC|DW|NB|OH|SK)-\d{4}\b/gi) ?? []).map((a) => a.toUpperCase());
  const incomingAccounts = new Set([
    ...event.customer.accounts,
    ...suspectAccountsFromTransfer,
    ...mentionedAccounts,
  ]);
  const isFamilyReport = FAMILY_REPORT_RE.test(text);
  const isWrongFreeze = WRONG_FREEZE_TEXT_RE.test(text);
  const reportedAmounts = isFamilyReport && !isWrongFreeze ? extractReportedAmounts(text) : [];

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
      if (event.customer.accounts.includes(acct) || mentionedAccounts.includes(acct.toUpperCase())) {
        return {
          caseId: c.case_id,
          reason: `Overlapping victim account (${acct})`,
        };
      }
    }

    // Multi-caller family member reporting the exact same stolen Taka amount as an open theft case
    if (reportedAmounts.length > 0) {
      const msgs = records.getCaseMessages(event.run_id, c.case_id);
      const caseIsWrongFreeze = msgs.some((m) => WRONG_FREEZE_TEXT_RE.test(m.text || ''));
      if (!caseIsWrongFreeze) {
        const caseAmounts = new Set<number>();
        for (const m of msgs) {
          for (const amt of extractReportedAmounts(m.text || '')) caseAmounts.add(amt);
        }
        const matchedAmt = reportedAmounts.find((amt) => caseAmounts.has(amt));
        if (matchedAmt) {
          return {
            caseId: c.case_id,
            reason: `Family member report matching open case stolen amount (${matchedAmt} Tk)`,
          };
        }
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
