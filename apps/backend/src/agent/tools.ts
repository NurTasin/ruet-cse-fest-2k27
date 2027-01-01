import crypto from 'node:crypto';
import type { ToolDefinition } from './llm.js';
import {
  ASK_CALLER_VALUES,
  CityApiError,
  type ActionRequest,
  type CaseOutcome,
  type CityClient,
} from '@golden-hour/city-client';
import type { RecordsService } from '../records/records.js';
import type { DocumentService } from './docs.js';
import type { LlmClient } from './llm.js';
import { extractPdfClaims } from './vision.js';
import { closeCaseWithReport } from '../cases/close.js';

export const AGENT_TOOLS: ToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'lookupTransfer',
      description: 'Instantly look up one transfer by its TX- ref. Returns amount, memo, sender, receiver, banks, and time.',
      parameters: {
        type: 'object',
        properties: { ref: { type: 'string', description: 'Transfer ID like TX-1234567' } },
        required: ['ref'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'lookupAccount',
      description: 'Instantly look up one account (FULL view if bank is connected, LIMITED otherwise). Counts as an account-check evidence item.',
      parameters: {
        type: 'object',
        properties: { account_id: { type: 'string', description: 'Account ID like BC-0001, NB-0001, DW-0001' } },
        required: ['account_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'accountTransfers',
      description: 'Instantly list transfers for an account (newest first, up to 200).',
      parameters: {
        type: 'object',
        properties: {
          account_id: { type: 'string' },
          from: { type: 'string' },
          to: { type: 'string' },
        },
        required: ['account_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'getActiveRulesForBank',
      description: 'Return active (non-withdrawn, non-superseded) governing bank documents and freeze rules for a bank.',
      parameters: {
        type: 'object',
        properties: { bank: { type: 'string', description: 'BCB, DOEL, NEON, OHB, or SKY' } },
        required: ['bank'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'fetchDocument',
      description: 'Read a specific bank document (text or PDF via vision) by doc id.',
      parameters: {
        type: 'object',
        properties: { doc_id: { type: 'string' } },
        required: ['doc_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'action',
      description:
        'Start one async action inside the current case (WATCH_ACCOUNT, ASK_CALLER, SEND_CODE, REQUEST_FREEZE, CONFIRM_FREEZE, RELEASE_FREEZE, ESCALATE, LIST_REQUESTS). Result arrives later via ACTION_RESULT event.',
      parameters: {
        type: 'object',
        properties: {
          type: {
            type: 'string',
            enum: [
              'WATCH_ACCOUNT',
              'ASK_CALLER',
              'SEND_CODE',
              'REQUEST_FREEZE',
              'CONFIRM_FREEZE',
              'RELEASE_FREEZE',
              'ESCALATE',
              'LIST_REQUESTS',
            ],
          },
          account_id: { type: 'string' },
          minutes: { type: 'number' },
          info: { type: 'string', enum: [...ASK_CALLER_VALUES] },
          message_id: { type: 'string' },
          amount: { type: 'number' },
          basis: { type: 'string', description: 'Active governing document ID allowing the freeze/confirm' },
          evidence: { type: 'array', items: { type: 'string' } },
          channel: { type: 'string', description: 'Optional, e.g. NIGHT' },
          freeze_id: { type: 'string' },
          reason: { type: 'string' },
        },
        required: ['type'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'listRequests',
      description: 'List all freeze requests received by banks in this case (1 city minute). Use to reconcile after BANK_TIMEOUT.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'closeCase',
      description: 'Close the case with final outcome, message to caller, report to bank, and supporting evidence IDs.',
      parameters: {
        type: 'object',
        properties: {
          outcome: {
            type: 'string',
            enum: ['RECOVERED', 'PARTIAL', 'LOST', 'REJECTED', 'DUPLICATE', 'RELEASED', 'RELEASE_REFUSED'],
          },
          message_to_caller: { type: 'string' },
          report_to_bank: { type: 'string' },
          evidence: { type: 'array', items: { type: 'string' } },
        },
        required: ['outcome', 'message_to_caller', 'report_to_bank', 'evidence'],
      },
    },
  },
];

export interface ToolExecutionContext {
  runId: string;
  caseId: string;
  cityTs: string | null;
  cityClient: CityClient;
  records: RecordsService;
  docs: DocumentService;
  visionClient?: LlmClient | null;
}

export async function executeAgentTool(
  ctx: ToolExecutionContext,
  toolName: string,
  args: Record<string, unknown>,
  reasoningHint?: string,
): Promise<{ output: unknown; closed?: boolean }> {
  const { runId, caseId, cityTs, cityClient, records, docs } = ctx;

  try {
    switch (toolName) {
      case 'lookupTransfer': {
        const ref = requireNonEmptyString(args.ref, 'ref');
        const tx = await cityClient.getTransfer(runId, ref);
        records.cacheTransfer(runId, tx);
        records.addEvidence(runId, caseId, tx.ref, 'TRACE', `${tx.from_account} -> ${tx.to_account} (${tx.amount} Tk)`);
        const addBanks = [tx.from_bank, tx.to_bank].filter(
          (b) => Boolean(b) && b !== 'CASH' && b !== 'UNKNOWN',
        );
        // Only tag tx.to_account as suspect when the transfer leaves a known victim/suspect account
        // and the recipient is not one of the victim's own accounts (avoids marking salaries/employers/merchants wrongly).
        const caseRow = records.getCase(runId, caseId);
        const victims = new Set(JSON.parse(caseRow?.victim_accounts_json || '[]') as string[]);
        const suspects = new Set(JSON.parse(caseRow?.suspect_accounts_json || '[]') as string[]);
        const onTracedPath = victims.has(tx.from_account) || suspects.has(tx.from_account);
        const addSuspects =
          onTracedPath && tx.to_account && tx.to_account !== 'CASH' && !victims.has(tx.to_account)
            ? [tx.to_account]
            : [];
        records.updateCaseMeta(runId, caseId, { addBanks, addSuspectAccounts: addSuspects });
        records.addCaseStep({
          runId,
          caseId,
          cityTs,
          kind: 'LOOKUP',
          tool: 'lookupTransfer',
          input: args,
          output: tx,
          result: 'OK',
          evidenceIds: [tx.ref],
          reasoning: reasoningHint ?? `Looked up transfer ${ref}`,
        });
        return { output: tx };
      }

      case 'lookupAccount': {
        const accountId = requireNonEmptyString(args.account_id, 'account_id');
        const acct = await cityClient.getAccount(runId, accountId);
        records.addEvidence(runId, caseId, acct.account_id, 'ACCOUNT_CHECK', `Checked ${acct.account_id} (${acct.view})`);
        records.updateCaseMeta(runId, caseId, { addBanks: [acct.bank] });
        records.addCaseStep({
          runId,
          caseId,
          cityTs,
          kind: 'LOOKUP',
          tool: 'lookupAccount',
          input: args,
          output: acct,
          result: acct.view,
          evidenceIds: [acct.account_id],
          reasoning: reasoningHint ?? `Looked up account ${accountId} (${acct.view} view)`,
          uncertainty: acct.view === 'LIMITED' ? `Bank ${acct.bank} is not connected; balance and owner details hidden` : null,
        });
        return { output: acct };
      }

      case 'accountTransfers': {
        const accountId = requireNonEmptyString(args.account_id, 'account_id');
        const res = await cityClient.getAccountTransfers(runId, accountId, {
          from: args.from ? String(args.from) : undefined,
          to: args.to ? String(args.to) : undefined,
        });
        const refs: string[] = [];
        for (const item of res.transfers) {
          refs.push(item.ref);
          if (item.other && (item.other_bank || item.other === 'CASH')) {
            const otherBank = item.other === 'CASH' ? 'CASH' : item.other_bank!;
            records.cacheTransfer(runId, {
              ref: item.ref,
              at: item.at,
              amount: item.amount,
              memo: item.memo ?? '',
              from_account: item.dir === 'OUT' ? accountId : item.other,
              from_bank: item.dir === 'OUT' ? inferBankFromAccount(accountId) : otherBank,
              to_account: item.dir === 'OUT' ? item.other : accountId,
              to_bank: item.dir === 'OUT' ? otherBank : inferBankFromAccount(accountId),
            });
          }
        }
        records.addCaseStep({
          runId,
          caseId,
          cityTs,
          kind: 'LOOKUP',
          tool: 'accountTransfers',
          input: args,
          output: { count: res.transfers.length, transfers: res.transfers.slice(0, 20) },
          result: `${res.transfers.length} transfers`,
          evidenceIds: refs.slice(0, 10),
          reasoning: reasoningHint ?? `Listed transfers for ${accountId}`,
        });
        return { output: res };
      }

      case 'getActiveRulesForBank': {
        const bank = String(args.bank).toUpperCase();
        const rules = docs.getActiveFreezeRules(runId, bank);
        const summary = rules.map((r) => ({
          doc_id: r.docId,
          title: r.title,
          issuer: r.issuer,
          requirements: r.requirements,
          evidenceRequired: r.evidenceRequired,
          channel: r.channel ?? null,
          ...(r.channelNote ? { channelNote: r.channelNote } : {}),
        }));
        records.addCaseStep({
          runId,
          caseId,
          cityTs,
          kind: 'RULE_CHECK',
          tool: 'getActiveRulesForBank',
          input: args,
          output: summary,
          result: `${summary.length} active freeze rules`,
          documentIds: summary.map((s) => s.doc_id),
          reasoning: reasoningHint ?? `Checked active governing freeze documents for ${bank}`,
        });
        return { output: { bank, rules: summary } };
      }

      case 'fetchDocument': {
        const docId = requireNonEmptyString(args.doc_id, 'doc_id');
        const row = docs.getDocById(runId, docId);
        let text = row?.body_text ?? '';
        if (!text && row?.format === 'PDF') {
          try {
            const buf = await cityClient.getDocumentFile(docId);
            const extracted = await extractPdfClaims(buf, `${docId}.pdf`, ctx.visionClient);
            text = extracted.text;
          } catch (err) {
            text = `Could not fetch PDF ${docId}: ${err instanceof Error ? err.message : String(err)}`;
          }
        }
        records.addCaseStep({
          runId,
          caseId,
          cityTs,
          kind: 'DOCUMENT',
          tool: 'fetchDocument',
          input: args,
          output: { doc_id: docId, title: row?.title, withdrawn_at: row?.withdrawn_at, body_preview: text.slice(0, 1500) },
          result: row ? (row.withdrawn_at ? 'WITHDRAWN' : 'ACTIVE') : 'NOT_FOUND',
          documentIds: [docId],
        });
        return { output: row ? { ...row, body_text: text.slice(0, 3500) } : { error: 'NOT_FOUND' } };
      }

      case 'listRequests':
      case 'action': {
        const actionType = toolName === 'listRequests' ? 'LIST_REQUESTS' : String(args.type);
        const actionPayload = buildActionPayload(actionType, args);
        // Generate a fresh idempotency key per new action submission so repeatable actions
        // (e.g. LIST_REQUESTS, or retries of RELEASE_FREEZE / REQUEST_FREEZE with new evidence)
        // never collide on SQLite's UNIQUE constraint on actions.idempotency_key.
        const idempotencyKey = crypto.randomUUID().replace(/-/g, '');

        try {
          const accepted = await cityClient.submitAction(runId, caseId, actionPayload, idempotencyKey);
          records.recordAction({
            runId,
            caseId,
            actionId: accepted.action_id,
            type: actionType,
            payload: actionPayload,
            readyAt: accepted.ready_at,
            status: 'PENDING',
            idempotencyKey,
          });

          if (actionType === 'REQUEST_FREEZE' && actionPayload.type === 'REQUEST_FREEZE') {
            const acct = actionPayload.account_id;
            const bank = inferBankFromAccount(acct);
            records.updateCaseMeta(runId, caseId, { addBanks: [bank], addSuspectAccounts: [acct] });
            records.upsertFreeze({
              runId,
              caseId,
              bank,
              accountId: acct,
              amount: actionPayload.amount,
              basis: actionPayload.basis,
              evidence: actionPayload.evidence,
              status: 'STARTING',
            });
          }

          const docIds = args.basis ? [String(args.basis)] : [];
          const evIds = Array.isArray(args.evidence) ? args.evidence.map(String) : [];

          records.addCaseStep({
            runId,
            caseId,
            cityTs,
            kind: 'ACTION_SUBMITTED',
            tool: actionType,
            input: actionPayload,
            output: accepted,
            result: `QUEUED (${accepted.action_id}, ready ${accepted.ready_at})`,
            documentIds: docIds,
            evidenceIds: evIds,
            reasoning: reasoningHint ?? `Submitted ${actionType}`,
          });

          return { output: accepted };
        } catch (err) {
          if (err instanceof CityApiError && err.isTimeout) {
            // BANK_TIMEOUT: may or may not have worked — log uncertainty & record timed_out=1
            records.recordAction({
              runId,
              caseId,
              type: actionType,
              payload: actionPayload,
              status: 'TIMEOUT_NEEDS_RECONCILE',
              idempotencyKey,
              timedOut: true,
            });
            records.updateCaseMeta(runId, caseId, {
              uncertaintyNotes: `504 BANK_TIMEOUT on ${actionType}; reconciling via LIST_REQUESTS before retrying.`,
            });
            records.addCaseStep({
              runId,
              caseId,
              cityTs,
              kind: 'ERROR_TIMEOUT',
              tool: actionType,
              input: actionPayload,
              output: { error: err.code, message: err.message },
              result: 'BANK_TIMEOUT',
              uncertainty: 'Request may or may not have executed; must reconcile via LIST_REQUESTS before retry.',
            });
            return {
              output: {
                error: 'BANK_TIMEOUT',
                message: 'May or may not have worked. Call listRequests or lookupAccount before retrying.',
              },
            };
          }
          throw err;
        }
      }

      case 'closeCase': {
        const outcome = String(args.outcome) as CaseOutcome;
        const messageToCaller = String(args.message_to_caller ?? '');
        const reportToBank = String(args.report_to_bank ?? '');
        const evidence = Array.isArray(args.evidence) ? args.evidence.map(String) : [];

        const apiRes = await closeCaseWithReport({
          cityClient,
          records,
          runId,
          caseId,
          outcome,
          messageToCaller,
          reportToBank,
          evidence,
          cityTs,
        });
        return { output: apiRes, closed: true };
      }

      default:
        return { output: { error: `Unknown tool: ${toolName}` } };
    }
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    records.addCaseStep({
      runId,
      caseId,
      cityTs,
      kind: 'TOOL_ERROR',
      tool: toolName,
      input: args,
      output: { error: errMsg },
      result: 'ERROR',
      uncertainty: errMsg,
    });
    return { output: { error: errMsg } };
  }
}

function requireNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`Invalid or missing required field "${field}".`);
  }
  return value.trim();
}

function buildActionPayload(actionType: string, args: Record<string, unknown>): ActionRequest {
  switch (actionType) {
    case 'WATCH_ACCOUNT':
      return {
        type: 'WATCH_ACCOUNT',
        account_id: requireNonEmptyString(args.account_id, 'account_id'),
        minutes: Math.max(5, Math.min(30, Number.isFinite(Number(args.minutes)) ? Number(args.minutes) : 20)),
      };
    case 'ASK_CALLER': {
      const info = requireNonEmptyString(args.info, 'info');
      if (!(ASK_CALLER_VALUES as readonly string[]).includes(info)) {
        throw new Error(`Invalid ASK_CALLER info "${info}". Must be one of: ${ASK_CALLER_VALUES.join(', ')}.`);
      }
      return {
        type: 'ASK_CALLER',
        info: info as (typeof ASK_CALLER_VALUES)[number],
        ...(typeof args.message_id === 'string' && args.message_id.trim()
          ? { message_id: args.message_id.trim() }
          : {}),
      };
    }
    case 'SEND_CODE':
      return {
        type: 'SEND_CODE',
        account_id: requireNonEmptyString(args.account_id, 'account_id'),
      };
    case 'REQUEST_FREEZE': {
      const amount = Math.round(Number(args.amount));
      if (!Number.isFinite(amount) || amount <= 0) {
        throw new Error(`Invalid REQUEST_FREEZE amount (${String(args.amount)}): must be a positive whole number.`);
      }
      return {
        type: 'REQUEST_FREEZE',
        account_id: requireNonEmptyString(args.account_id, 'account_id'),
        amount,
        basis: requireNonEmptyString(args.basis, 'basis'),
        evidence: Array.isArray(args.evidence) ? args.evidence.map(String) : [],
        ...(typeof args.channel === 'string' && args.channel.trim()
          ? { channel: args.channel.trim() }
          : {}),
      };
    }
    case 'CONFIRM_FREEZE':
      return {
        type: 'CONFIRM_FREEZE',
        freeze_id: requireNonEmptyString(args.freeze_id, 'freeze_id'),
        basis: requireNonEmptyString(args.basis, 'basis'),
        evidence: Array.isArray(args.evidence) ? args.evidence.map(String) : [],
      };
    case 'RELEASE_FREEZE':
      return {
        type: 'RELEASE_FREEZE',
        freeze_id: requireNonEmptyString(args.freeze_id, 'freeze_id'),
        reason:
          typeof args.reason === 'string' && args.reason.trim()
            ? args.reason.trim()
            : 'Verified innocent account',
        evidence: Array.isArray(args.evidence) ? args.evidence.map(String) : [],
      };
    case 'ESCALATE': {
      const amount = Math.round(Number(args.amount));
      if (!Number.isFinite(amount) || amount <= 0) {
        throw new Error(`Invalid ESCALATE amount (${String(args.amount)}): must be a positive whole number.`);
      }
      return {
        type: 'ESCALATE',
        account_id: requireNonEmptyString(args.account_id, 'account_id'),
        amount,
        evidence: Array.isArray(args.evidence) ? args.evidence.map(String) : [],
      };
    }
    case 'LIST_REQUESTS':
      return { type: 'LIST_REQUESTS' };
    default:
      throw new Error(
        `Invalid action type "${actionType}". Must be one of: WATCH_ACCOUNT, ASK_CALLER, SEND_CODE, REQUEST_FREEZE, CONFIRM_FREEZE, RELEASE_FREEZE, ESCALATE, LIST_REQUESTS.`,
      );
  }
}

export function inferBankFromAccount(accountId: string): string {
  const prefix = accountId.slice(0, 3).toUpperCase();
  if (prefix === 'BC-') return 'BCB';
  if (prefix === 'DW-') return 'DOEL';
  if (prefix === 'NB-') return 'NEON';
  if (prefix === 'OH-') return 'OHB';
  if (prefix === 'SK-') return 'SKY';
  return 'UNKNOWN';
}
