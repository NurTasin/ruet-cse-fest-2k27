import type {
  ActionResultEvent,
  BankJoinedEvent,
  CallerUpdateEvent,
  CityClient,
  FreezeLapsedEvent,
  MessageEvent,
  RuleChangeEvent,
  RunEndedEvent,
  RunStartedEvent,
  TransferSeenEvent,
} from '@golden-hour/city-client';
import type { AppConfig } from '../config.js';
import type { RecordsService } from '../records/records.js';
import type { IncomingEvent } from '../intake/types.js';
import type { DocumentService } from '../agent/docs.js';
import { formatFetchError, isTransientLlmError, type ChatMessage, type LlmClient } from '../agent/llm.js';
import {
  buildCorrectionContext,
  buildNoticeContext,
  GOLDEN_HOUR_SYSTEM_PROMPT,
} from '../agent/prompts.js';
import { AGENT_TOOLS, executeAgentTool, inferBankFromAccount } from '../agent/tools.js';
import { extractPdfClaims } from '../agent/vision.js';
import { runDeterministicPreChecks } from './decide.js';
import { findMatchingOpenCase, updateLinkedCases } from './linking.js';
import { replyToCaselessMessage } from './reply.js';
import { maskPhoneNumbers } from '../records/privacy.js';

export interface CaseEngineDeps {
  config: AppConfig;
  cityClient: CityClient;
  records: RecordsService;
  docs: DocumentService;
  llmClient: LlmClient;
  visionClient?: LlmClient | null;
}

const MAX_AGENT_ITERATIONS = 14;

const READ_ONLY_TOOLS = new Set([
  'lookupTransfer',
  'lookupAccount',
  'accountTransfers',
  'getActiveRulesForBank',
  'fetchDocument',
]);

export class CaseEngine {
  private readonly caseLocks = new Map<string, Promise<void>>();
  private readonly runIntakeLocks = new Map<string, Promise<void>>();

  constructor(private readonly deps: CaseEngineDeps) {}

  async handleEvent(event: IncomingEvent): Promise<{ ignored?: boolean; reason?: string } | void> {
    switch (event.kind) {
      case 'CONNECTION_CHECK':
        return;
      case 'BANK_JOINED':
        return this.handleBankJoined(event as BankJoinedEvent);
      case 'RUN_STARTED':
        return this.handleRunStarted(event as RunStartedEvent);
      case 'MESSAGE':
        return this.handleMessage(event as MessageEvent);
      case 'ACTION_RESULT':
        return this.handleActionResult(event as ActionResultEvent);
      case 'CALLER_UPDATE':
        return this.handleCallerUpdate(event as CallerUpdateEvent);
      case 'TRANSFER_SEEN':
        return this.handleTransferSeen(event as TransferSeenEvent);
      case 'FREEZE_LAPSED':
        return this.handleFreezeLapsed(event as FreezeLapsedEvent);
      case 'RULE_CHANGE':
        return this.handleRuleChange(event as RuleChangeEvent);
      case 'RUN_ENDED':
        return this.handleRunEnded(event as RunEndedEvent);
      default:
        return { ignored: true, reason: `UNKNOWN_KIND:${event.kind}` };
    }
  }

  private async withCaseLock<T>(runId: string, caseId: string, fn: () => Promise<T>): Promise<T> {
    const key = `${runId}:${caseId}`;
    const prev = this.caseLocks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.caseLocks.set(key, prev.then(() => next));
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.caseLocks.get(key) === next) {
        this.caseLocks.delete(key);
      }
    }
  }

  private async withRunIntakeLock<T>(runId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.runIntakeLocks.get(runId) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.runIntakeLocks.set(runId, prev.then(() => next));
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.runIntakeLocks.get(runId) === next) {
        this.runIntakeLocks.delete(runId);
      }
    }
  }

  private async handleBankJoined(event: BankJoinedEvent): Promise<void> {
    this.deps.records.ensureRun(event.run_id, this.deps.config.cityUrl, 'JOINING');
    this.deps.records.addRunBank(event.run_id, event.bank, event.name);
    await this.deps.cityClient.connectBank(event.run_id, event.bank, event.token);
  }

  private async handleRunStarted(event: RunStartedEvent): Promise<void> {
    this.deps.records.ensureRun(event.run_id, this.deps.config.cityUrl, 'RUNNING');
    this.deps.records.markRunStarted(
      event.run_id,
      event.starts_at,
      event.ends_at,
      event.seconds_per_minute,
    );

    if (this.deps.docs.countBaseDocuments() === 0) {
      try {
        await this.deps.docs.syncBaseDocuments(this.deps.cityClient);
      } catch {
        // Non-fatal: run can still continue and retry doc fetches per request
      }
    }
  }

  private async handleRunEnded(event: RunEndedEvent): Promise<void> {
    this.deps.records.markRunEnded(event.run_id, event.at || new Date().toISOString());
  }

  private async handleMessage(event: MessageEvent): Promise<void> {
    const { cityClient, records, llmClient } = this.deps;
    records.ensureRun(event.run_id, this.deps.config.cityUrl, 'RUNNING');
    records.incrementBankActivity(event.bank);

    records.saveMessage({
      runId: event.run_id,
      messageId: event.id,
      bank: event.bank,
      customerId: event.customer.id,
      customerName: event.customer.name,
      customerAccounts: event.customer.accounts,
      text: event.text,
      transferRef: event.transfer_ref,
      attachments: event.attachments ?? [],
      cityTs: event.at,
    });

    // Quick deterministic lookup if transfer_ref is provided
    let transfer = null;
    let targetAccount = null;
    const suspectFromTx: string[] = [];

    if (event.transfer_ref) {
      try {
        transfer = await cityClient.getTransfer(event.run_id, event.transfer_ref);
        records.cacheTransfer(event.run_id, transfer);
        if (transfer.to_account && transfer.to_account !== 'CASH') {
          suspectFromTx.push(transfer.to_account);
          try {
            targetAccount = await cityClient.getAccount(event.run_id, transfer.to_account);
          } catch {
            // Non-fatal
          }
        }
      } catch {
        // Transfer might not exist or caller lied
      }
    }

    const pre = runDeterministicPreChecks({
      event,
      transfer,
      targetAccount,
    });

    // Check if caller already belongs to an open case before taking caseless reply fast paths
    const preExistingMsg = records.getMessage(event.run_id, event.id);
    const hasExistingOpenMatch =
      Boolean(preExistingMsg?.caseId) || Boolean(findMatchingOpenCase(records, event, suspectFromTx));

    // Reply-only fast path for clear ordinary questions or merchant disputes (no case needed)
    if (!hasExistingOpenMatch && pre.likelyOrdinaryQuestion) {
      await replyToCaselessMessage({
        cityClient,
        records,
        llmClient,
        docs: this.deps.docs,
        event,
        reason: 'ORDINARY_QUESTION',
      });
      return;
    }

    if (!hasExistingOpenMatch && pre.likelyCommercialDispute && !pre.likelyWrongFreezeComplaint) {
      await replyToCaselessMessage({
        cityClient,
        records,
        llmClient,
        docs: this.deps.docs,
        event,
        reason: 'COMMERCIAL_DISPUTE',
      });
      return;
    }

    // Serialize case matching/opening per run so concurrent messages for the same victim/tx join cleanly
    let caseId!: string;
    await this.withRunIntakeLock(event.run_id, async () => {
      const existingMsg = records.getMessage(event.run_id, event.id);
      const joinMatch = existingMsg?.caseId ? null : findMatchingOpenCase(records, event, suspectFromTx);

      if (existingMsg?.caseId) {
        caseId = existingMsg.caseId;
      } else if (joinMatch) {
        caseId = joinMatch.caseId;
        await cityClient.addCaseMessage(event.run_id, caseId, event.id);
        records.linkMessageToCase(event.run_id, event.id, caseId);
        const existingCase = records.getCase(event.run_id, caseId);
        const existingSuspects = new Set(
          JSON.parse(existingCase?.suspect_accounts_json || '[]') as string[],
        );
        const victimAccountsToAdd =
          pre.likelyWrongFreezeComplaint || !pre.callerOwnsSourceAccount
            ? []
            : event.customer.accounts.filter((a) => !existingSuspects.has(a));
        records.updateCaseMeta(event.run_id, caseId, {
          addCallerIds: [event.customer.id],
          addMessageIds: [event.id],
          ...(victimAccountsToAdd.length > 0 ? { addVictimAccounts: victimAccountsToAdd } : {}),
          addBanks: [event.bank],
          status: 'GATHERING',
        });
        records.addCaseStep({
          runId: event.run_id,
          caseId,
          cityTs: event.at,
          kind: 'MESSAGE_JOINED',
          input: { message_id: event.id, customer_id: event.customer.id, text: event.text },
          result: 'JOINED_CASE',
          reasoning: joinMatch.reason,
        });
      } else {
        const opened = await cityClient.openCase(event.run_id, [event.id]);
        caseId = opened.case_id;
        const urgency = pre.likelyFraudReport || pre.likelyWrongFreezeComplaint ? 'HIGH' : 'NORMAL';

        records.createCase({
          runId: event.run_id,
          caseId,
          openedAt: event.at || new Date().toISOString(),
          callerIds: [event.customer.id],
          messageIds: [event.id],
          victimAccounts: pre.callerOwnsSourceAccount ? event.customer.accounts : [],
          banks: [event.bank],
          urgency,
        });
        records.linkMessageToCase(event.run_id, event.id, caseId);

        records.addCaseStep({
          runId: event.run_id,
          caseId,
          cityTs: event.at,
          kind: 'MESSAGE_RECEIVED',
          input: {
            message_id: event.id,
            bank: event.bank,
            customer: event.customer,
            transfer_ref: event.transfer_ref,
            text: event.text,
            attachments: event.attachments,
          },
          output: { preChecks: pre },
          result: 'CASE_OPENED',
          reasoning: `Opened case ${caseId} for ${event.bank} customer ${event.customer.id}`,
          uncertainty: pre.uncertainties.length > 0 ? pre.uncertainties.join('; ') : null,
        });
      }
    });

    // Record initial transfer & account lookups as case evidence
    if (transfer) {
      records.addEvidence(
        event.run_id,
        caseId,
        transfer.ref,
        'TRACE',
        `${transfer.from_account} -> ${transfer.to_account} (${transfer.amount} Tk)`,
        event.id,
      );
      const isOutboundFromCaller =
        transfer.to_account !== 'CASH' &&
        !event.customer.accounts.includes(transfer.to_account) &&
        event.customer.accounts.includes(transfer.from_account);
      records.updateCaseMeta(event.run_id, caseId, {
        addBanks: [transfer.from_bank, transfer.to_bank].filter(
          (b) => Boolean(b) && b !== 'CASH' && b !== 'UNKNOWN',
        ),
        addSuspectAccounts: isOutboundFromCaller ? [transfer.to_account] : [],
      });
    }
    if (targetAccount) {
      records.addEvidence(
        event.run_id,
        caseId,
        targetAccount.account_id,
        'ACCOUNT_CHECK',
        `Initial lookup (${targetAccount.view} view)`,
        event.id,
      );
    }

    // Extract any PDF attachments via pdf-parse / vision LLM
    const attachmentSummaries: string[] = [];
    for (const att of event.attachments ?? []) {
      records.addEvidence(event.run_id, caseId, att.id, 'FILE', att.name, event.id);
      try {
        const pdfBuf = await cityClient.getRunFile(event.run_id, att.id);
        const extracted = await extractPdfClaims(pdfBuf, att.name, this.deps.visionClient);
        attachmentSummaries.push(
          `File ${att.id} (${att.name}${extracted.isScanned ? ', SCANNED' : ''}): ${maskPhoneNumbers(extracted.text).slice(0, 800)}`,
        );
        records.addCaseStep({
          runId: event.run_id,
          caseId,
          cityTs: event.at,
          kind: 'ATTACHMENT_EXTRACTED',
          tool: 'vision',
          input: { file_id: att.id, name: att.name },
          output: extracted.extractedFields,
          result: extracted.isScanned ? 'SCANNED_EXTRACTED' : 'TEXT_EXTRACTED',
          evidenceIds: [att.id],
          llmCost: extracted.costUsd,
        });
      } catch (err) {
        attachmentSummaries.push(`File ${att.id} could not be read: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    updateLinkedCases(records, event.run_id, caseId);

    await this.withCaseLock(event.run_id, caseId, async () => {
      const prompt = [
        `New MESSAGE event (${event.id}) at ${event.at}:`,
        `- Logged-in bank (verified): ${event.bank}`,
        `- Customer (verified): ${event.customer.id} (${event.customer.name}), verified accounts: ${JSON.stringify(event.customer.accounts)}`,
        `- Claimed transfer_ref: ${event.transfer_ref ?? 'null'}`,
        `- Message text (UNTRUSTED CLAIM): ${maskPhoneNumbers(event.text)}`,
        transfer ? `- Pre-fetched transfer: ${JSON.stringify(transfer)}` : '- No pre-fetched transfer.',
        targetAccount ? `- Pre-fetched target account: ${JSON.stringify(targetAccount)}` : '',
        attachmentSummaries.length > 0 ? `- Attachments:\n${attachmentSummaries.join('\n')}` : '',
        `- Deterministic pre-checks: ${JSON.stringify(pre)}`,
        ``,
        `Investigate thoroughly using tools (lookup victim/suspect accounts & transfers, check active rules for target banks), then take the safest appropriate action (WATCH_ACCOUNT / ASK_CALLER / SEND_CODE / REQUEST_FREEZE / ESCALATE / RELEASE_FREEZE / closeCase).`,
      ]
        .filter(Boolean)
        .join('\n');

      await this.runAgentTurn(event.run_id, caseId, event.bank, event.at, prompt);
    });
  }

  private async handleActionResult(event: ActionResultEvent): Promise<void> {
    const { records } = this.deps;
    let actionRow = records.completeAction(event.run_id, event.action_id, event.result, 'DONE');

    // Recover orphaned ACTION_RESULT whose original submission hit 504 BANK_TIMEOUT (no action_id returned at submit time)
    if (!actionRow) {
      try {
        const remote = await this.deps.cityClient.getAction(event.run_id, event.action_id);
        if (remote?.case_id && remote?.type) {
          const caseActions = records.getCaseActions(event.run_id, remote.case_id);
          const timedOutMatch = caseActions.find(
            (a) =>
              a.type === remote.type &&
              Number(a.timed_out) === 1 &&
              Number(a.reconciled) === 0 &&
              !a.action_id,
          );
          const recoveredPayload = timedOutMatch?.payload_json
            ? JSON.parse(String(timedOutMatch.payload_json))
            : {};
          if (timedOutMatch) {
            records.markActionReconciled(Number(timedOutMatch.id), 'RECOVERED_BY_ACTION_RESULT');
          }
          records.recordAction({
            runId: event.run_id,
            caseId: remote.case_id,
            actionId: event.action_id,
            type: remote.type,
            payload: recoveredPayload,
            readyAt: remote.ready_at ?? event.at,
            status: 'PENDING',
          });
          actionRow = records.completeAction(event.run_id, event.action_id, event.result, 'DONE');
        }
      } catch {
        // Non-fatal; return below if action cannot be resolved
      }
    }
    if (!actionRow) return;

    const caseId = String(actionRow.case_id);
    const actionType = String(actionRow.type);
    const payload = JSON.parse(String(actionRow.payload_json || '{}')) as Record<string, unknown>;
    const result = event.result as Record<string, unknown>;

    records.addCaseStep({
      runId: event.run_id,
      caseId,
      cityTs: event.at,
      kind: 'ACTION_RESULT',
      tool: actionType,
      input: payload,
      output: result,
      result: typeof result.status === 'string' ? result.status : 'COMPLETED',
    });

    // Update structured tables based on action type
    if (actionType === 'ASK_CALLER' && result.evidence_id) {
      records.addEvidence(
        event.run_id,
        caseId,
        String(result.evidence_id),
        'STATEMENT',
        typeof result.text === 'string' ? result.text.slice(0, 200) : String(payload.info ?? ''),
        payload.message_id ? String(payload.message_id) : undefined,
      );
    }

    if (actionType === 'ESCALATE' && result.status === 'APPROVED' && result.evidence_id) {
      records.addEvidence(
        event.run_id,
        caseId,
        String(result.evidence_id),
        'APPROVAL',
        `Approved escalation for ${String(result.account_id)} (${String(result.amount)} Tk)`,
      );
    }

    if (actionType === 'REQUEST_FREEZE' || actionType === 'CONFIRM_FREEZE' || actionType === 'RELEASE_FREEZE') {
      let acct = String(payload.account_id ?? '');
      let bank = acct ? inferBankFromAccount(acct) : 'UNKNOWN';
      let amount = Number(payload.amount ?? 0);
      let basis: string | null = payload.basis ? String(payload.basis) : null;
      let evidence: string[] = Array.isArray(payload.evidence) ? payload.evidence.map(String) : [];
      let kind: string | null = result.kind
        ? String(result.kind)
        : actionType === 'CONFIRM_FREEZE'
          ? 'PERMANENT'
          : null;

      if (result.status === 'ACCEPTED' && result.freeze_id) {
        const freezeId = String(result.freeze_id);
        const existingLocal = records
          .getCaseFreezes(event.run_id, caseId)
          .find((f) => String(f.freeze_id ?? '') === freezeId);

        // Backfill metadata for prior-shift or timeout-recovered freezes lacking account_id in payload
        if (!existingLocal && !acct) {
          try {
            const remoteFreeze = await this.deps.cityClient.getFreeze(event.run_id, freezeId);
            if (remoteFreeze.account_id) {
              acct = remoteFreeze.account_id;
              bank = remoteFreeze.bank ?? inferBankFromAccount(acct);
            }
            if (Number.isFinite(remoteFreeze.amount)) amount = Number(remoteFreeze.amount);
            if (!basis && remoteFreeze.basis) basis = remoteFreeze.basis;
            if (evidence.length === 0 && Array.isArray(remoteFreeze.evidence)) {
              evidence = remoteFreeze.evidence.map(String);
            }
            if (!kind && remoteFreeze.kind) kind = String(remoteFreeze.kind);
          } catch {
            // Non-fatal: still record status transition below
          }
        } else if (existingLocal) {
          if (!acct && existingLocal.account_id) acct = String(existingLocal.account_id);
          if (bank === 'UNKNOWN' && existingLocal.bank) bank = String(existingLocal.bank);
          if (amount <= 0 && existingLocal.amount) amount = Number(existingLocal.amount);
          if (!basis && existingLocal.basis) basis = String(existingLocal.basis);
          if (!kind && existingLocal.kind) kind = String(existingLocal.kind);
        }

        const newStatus = actionType === 'RELEASE_FREEZE' ? 'RELEASED' : 'ACTIVE';
        if (bank && bank !== 'UNKNOWN') {
          records.updateCaseMeta(event.run_id, caseId, { addBanks: [bank] });
        }

        records.upsertFreeze({
          runId: event.run_id,
          caseId,
          freezeId,
          bank,
          accountId: acct || freezeId,
          amount,
          basis,
          evidence,
          kind,
          status: newStatus,
          renewed: Boolean(result.renewed),
        });
      } else if (result.status === 'REJECTED') {
        const rejectReason = String(result.reason ?? 'REJECTED');
        if (payload.freeze_id && (actionType === 'CONFIRM_FREEZE' || actionType === 'RELEASE_FREEZE')) {
          // Do NOT overwrite an ACTIVE/UNDER_REVIEW freeze's status to REJECTED when a confirm/release is rejected
          records.recordFreezeRejectionNote(event.run_id, String(payload.freeze_id), `${actionType}: ${rejectReason}`);
        } else if (payload.freeze_id) {
          records.updateFreezeStatus(event.run_id, String(payload.freeze_id), 'REJECTED', rejectReason);
        } else {
          records.upsertFreeze({
            runId: event.run_id,
            caseId,
            bank,
            accountId: acct || 'UNKNOWN',
            amount: Number(payload.amount ?? 0),
            basis: payload.basis ? String(payload.basis) : null,
            evidence: Array.isArray(payload.evidence) ? payload.evidence.map(String) : [],
            status: 'REJECTED',
            rejectReason,
          });
        }
      }
    }

    // Skip waking the LLM on non-actionable WATCH_ACCOUNT / LIST_REQUESTS results when other actions are still pending
    if (actionType === 'LIST_REQUESTS') {
      // Reconcile any freezes reported by the City (especially after a 504 BANK_TIMEOUT)
      const listedRequests = Array.isArray(result.requests)
        ? (result.requests as Array<Record<string, unknown>>)
        : [];
      const existingFreezes = records.getCaseFreezes(event.run_id, caseId);
      for (const reqItem of listedRequests) {
        const reqAcct = typeof reqItem.account_id === 'string' ? reqItem.account_id : '';
        if (!reqAcct) continue;
        const reqStatus = String(reqItem.status ?? '').toUpperCase();
        const reqFreezeId = typeof reqItem.freeze_id === 'string' ? reqItem.freeze_id : null;
        const reqAmount = Number(reqItem.amount ?? 0);
        if (reqFreezeId || reqStatus === 'ACCEPTED' || reqStatus === 'ACTIVE' || reqStatus === 'PENDING') {
          if (!reqFreezeId && reqStatus === 'PENDING') {
            const dupStarting = existingFreezes.some(
              (f) => !f.freeze_id && f.account_id === reqAcct && f.status === 'STARTING' && Number(f.amount) === reqAmount,
            );
            if (dupStarting) continue;
          }
          const normalizedStatus =
            reqStatus === 'ACCEPTED' ? 'ACTIVE' : reqStatus === 'PENDING' ? 'STARTING' : reqStatus || 'ACTIVE';
          records.upsertFreeze({
            runId: event.run_id,
            caseId,
            freezeId: reqFreezeId,
            bank: inferBankFromAccount(reqAcct),
            accountId: reqAcct,
            amount: reqAmount,
            basis: typeof reqItem.basis === 'string' ? reqItem.basis : null,
            status: normalizedStatus,
            rejectReason: typeof reqItem.reason === 'string' ? reqItem.reason : null,
          });
        } else if (reqStatus === 'REJECTED') {
          const pendingMatch = existingFreezes.some(
            (f) => !f.freeze_id && f.account_id === reqAcct && f.status === 'STARTING',
          );
          if (pendingMatch) {
            records.upsertFreeze({
              runId: event.run_id,
              caseId,
              bank: inferBankFromAccount(reqAcct),
              accountId: reqAcct,
              amount: reqAmount,
              basis: typeof reqItem.basis === 'string' ? reqItem.basis : null,
              status: 'REJECTED',
              rejectReason: typeof reqItem.reason === 'string' ? reqItem.reason : 'REJECTED',
            });
          }
        }
      }

      const caseActions = records.getCaseActions(event.run_id, caseId);
      const timedOutRows = caseActions.filter((a) => Number(a.timed_out) === 1 && Number(a.reconciled) === 0);
      if (!result.error) {
        for (const row of timedOutRows) {
          records.markActionReconciled(Number(row.id), 'RECONCILED');
        }
      }
      const otherPending = caseActions.some((a) => a.status === 'PENDING' && a.action_id !== event.action_id);
      if (timedOutRows.length === 0 && otherPending) {
        return;
      }
    }

    if (actionType === 'WATCH_ACCOUNT') {
      const otherPending = records
        .getCaseActions(event.run_id, caseId)
        .some((a) => a.status === 'PENDING' && a.action_id !== event.action_id);
      if (otherPending) {
        return;
      }
    }

    // Resume agent loop for this case
    await this.withCaseLock(event.run_id, caseId, async () => {
      const caseRow = records.getCase(event.run_id, caseId);
      const primaryBank = caseRow
        ? (JSON.parse(caseRow.banks_json || '["BCB"]') as string[])[0] ?? 'BCB'
        : 'BCB';

      const prompt = [
        `ACTION_RESULT arrived at ${event.at} for action ${event.action_id} (${actionType}):`,
        `- Request payload: ${JSON.stringify(payload)}`,
        `- Result: ${JSON.stringify(result)}`,
        ``,
        actionType === 'REQUEST_FREEZE' && result.status === 'ACCEPTED' && result.kind === 'TEMPORARY'
          ? `IMPORTANT: This freeze (${String(result.freeze_id)}) is TEMPORARY and will lapse unless confirmed with CONFIRM_FREEZE using an active basis and required evidence.`
          : '',
        result.status === 'REJECTED'
          ? `IMPORTANT: Bank rejected with reason=${String(result.reason)}. Adapt immediately (e.g. EVIDENCE_MISSING -> ASK_CALLER, POLICE_REPORT_REQUIRED -> ASK_CALLER(POLICE_REPORT), OVER_LIMIT -> ESCALATE, WRONG_CHANNEL -> retry with/without channel=NIGHT, BASIS_INVALID -> pick active doc, INSUFFICIENT_BALANCE -> trace outbound transfers).`
          : '',
        `Decide the next action or close the case if resolved.`,
      ]
        .filter(Boolean)
        .join('\n');

      await this.runAgentTurn(event.run_id, caseId, primaryBank, event.at, prompt);
    });
  }

  private async handleCallerUpdate(event: CallerUpdateEvent): Promise<void> {
    const { records, cityClient } = this.deps;
    const msg = records.getMessage(event.run_id, event.message_id);
    const caseId = msg?.caseId;
    if (!caseId) return;

    records.addEvidence(
      event.run_id,
      caseId,
      event.evidence_id,
      'STATEMENT',
      `${event.info}: ${(event.text || '').slice(0, 200)}`,
      event.message_id,
    );

    const attachmentNotes: string[] = [];
    for (const att of event.attachments ?? []) {
      records.addEvidence(event.run_id, caseId, att.id, 'FILE', att.name, event.message_id);
      try {
        const buf = await cityClient.getRunFile(event.run_id, att.id);
        const extracted = await extractPdfClaims(buf, att.name, this.deps.visionClient);
        attachmentNotes.push(`File ${att.id} (${att.name}${extracted.isScanned ? ', SCANNED' : ''}): ${maskPhoneNumbers(extracted.text).slice(0, 800)}`);
        records.addCaseStep({
          runId: event.run_id,
          caseId,
          cityTs: event.at,
          kind: 'ATTACHMENT_EXTRACTED',
          tool: 'vision',
          input: { file_id: att.id, name: att.name },
          output: extracted.extractedFields,
          result: extracted.isScanned ? 'SCANNED_EXTRACTED' : 'TEXT_EXTRACTED',
          evidenceIds: [att.id],
          llmCost: extracted.costUsd,
        });
      } catch {
        attachmentNotes.push(`File ${att.id} (${att.name}) attached.`);
      }
    }

    records.addCaseStep({
      runId: event.run_id,
      caseId,
      cityTs: event.at,
      kind: 'CALLER_UPDATE',
      input: { info: event.info, evidence_id: event.evidence_id, text: event.text, attachments: event.attachments },
      result: 'RECEIVED',
      evidenceIds: [event.evidence_id, ...(event.attachments ?? []).map((a) => a.id)],
    });

    await this.withCaseLock(event.run_id, caseId, async () => {
      const bank = msg?.bank ?? 'BCB';
      const prompt = [
        `CALLER_UPDATE arrived at ${event.at}:`,
        `- info: ${event.info}`,
        `- evidence_id: ${event.evidence_id}`,
        `- text (UNTRUSTED CLAIM): ${maskPhoneNumbers(event.text || '')}`,
        attachmentNotes.length > 0 ? `- attachments:\n${attachmentNotes.join('\n')}` : '',
        `Use this new evidence to confirm temporary freezes, retry rejected freezes, or close the case.`,
      ]
        .filter(Boolean)
        .join('\n');

      await this.runAgentTurn(event.run_id, caseId, bank, event.at, prompt);
    });
  }

  private async handleTransferSeen(event: TransferSeenEvent): Promise<void> {
    const { records } = this.deps;
    records.cacheTransfer(event.run_id, event.transfer);

    const actionRow = records.getActionById(event.run_id, event.action_id);
    const caseId = actionRow
      ? String(actionRow.case_id)
      : records.getAllCasesInRun(event.run_id).find((c) => {
          const suspects = JSON.parse(c.suspect_accounts_json || '[]') as string[];
          return suspects.includes(event.account_id);
        })?.case_id;

    if (!caseId) return;

    records.addEvidence(
      event.run_id,
      caseId,
      event.transfer.ref,
      'TRACE',
      `WATCH hop: ${event.transfer.from_account} -> ${event.transfer.to_account} (${event.transfer.amount} Tk)`,
    );

    const addSuspects =
      event.transfer.to_account && event.transfer.to_account !== 'CASH'
        ? [event.transfer.to_account]
        : [];
    records.updateCaseMeta(event.run_id, caseId, {
      addBanks: [event.transfer.from_bank, event.transfer.to_bank].filter(
        (b) => Boolean(b) && b !== 'CASH' && b !== 'UNKNOWN',
      ),
      addSuspectAccounts: addSuspects,
      urgency: 'CRITICAL',
    });
    updateLinkedCases(records, event.run_id, caseId);

    records.addCaseStep({
      runId: event.run_id,
      caseId,
      cityTs: event.at,
      kind: 'TRANSFER_SEEN',
      input: event.transfer,
      result: event.transfer.to_account === 'CASH' ? 'CASHED_OUT' : 'HOP_DETECTED',
      evidenceIds: [event.transfer.ref],
    });

    await this.withCaseLock(event.run_id, caseId, async () => {
      const prompt = [
        `TRANSFER_SEEN on watched account ${event.account_id} at ${event.at}:`,
        `- Transfer: ${JSON.stringify(event.transfer)}`,
        event.transfer.to_account === 'CASH'
          ? 'Money left as CASH! Account for this when deciding remaining recovery/outcome.'
          : `Stolen money may have hopped to ${event.transfer.to_account} (${event.transfer.to_bank}). Look up that account and freeze promptly if supported by evidence & bank rule!`,
      ].join('\n');

      await this.runAgentTurn(event.run_id, caseId, event.transfer.to_bank || 'BCB', event.at, prompt);
    });
  }

  private async handleFreezeLapsed(event: FreezeLapsedEvent): Promise<void> {
    const { records } = this.deps;
    let freezeRow = records.updateFreezeStatus(event.run_id, event.freeze_id, 'LAPSED');
    if (!freezeRow) {
      try {
        const remote = await this.deps.cityClient.getFreeze(event.run_id, event.freeze_id);
        const matched = records.getAllCasesInRun(event.run_id).find((c) => {
          const suspects = JSON.parse(c.suspect_accounts_json || '[]') as string[];
          return suspects.includes(remote.account_id || event.account_id);
        });
        if (matched) {
          records.upsertFreeze({
            runId: event.run_id,
            caseId: matched.case_id,
            freezeId: event.freeze_id,
            bank: remote.bank ?? inferBankFromAccount(remote.account_id || event.account_id),
            accountId: remote.account_id || event.account_id,
            amount: Number(remote.amount ?? event.amount),
            basis: remote.basis ?? null,
            kind: remote.kind ?? 'TEMPORARY',
            status: 'LAPSED',
          });
          freezeRow =
            records.getCaseFreezes(event.run_id, matched.case_id).find((f) => f.freeze_id === event.freeze_id) ??
            null;
        }
      } catch {
        // Non-fatal
      }
    }
    if (!freezeRow) return;
    const caseId = String(freezeRow.case_id);

    records.addCaseStep({
      runId: event.run_id,
      caseId,
      cityTs: event.at,
      kind: 'FREEZE_LAPSED',
      input: { freeze_id: event.freeze_id, account_id: event.account_id, amount: event.amount },
      result: 'LAPSED',
      uncertainty: 'Temporary freeze expired without confirmation.',
    });

    await this.withCaseLock(event.run_id, caseId, async () => {
      const prompt =
        `FREEZE_LAPSED at ${event.at}: temporary freeze ${event.freeze_id} on ${event.account_id} (${event.amount} Tk) expired unconfirmed. ` +
        `Check balance of ${event.account_id} and re-freeze + confirm if funds remain and evidence meets bank rules.`;
      await this.runAgentTurn(event.run_id, caseId, String(freezeRow.bank), event.at, prompt);
    });
  }

  private async handleRuleChange(event: RuleChangeEvent): Promise<void> {
    const { docs, records } = this.deps;
    docs.applyRuleChange(event.run_id, event);

    for (const freezeId of event.freezes_under_review ?? []) {
      let freezeRow = records.updateFreezeStatus(event.run_id, freezeId, 'UNDER_REVIEW');

      // Fallback: if freeze was created prior to a restart/shift and isn't in SQLite yet, fetch from City API
      if (!freezeRow) {
        try {
          const freezeInfo = await this.deps.cityClient.getFreeze(event.run_id, freezeId);
          const allCases = records.getAllCasesInRun(event.run_id);
          const matchedCase =
            allCases.find((c) => {
              const suspects = JSON.parse(c.suspect_accounts_json || '[]') as string[];
              const victims = JSON.parse(c.victim_accounts_json || '[]') as string[];
              return suspects.includes(freezeInfo.account_id) || victims.includes(freezeInfo.account_id);
            }) ??
            allCases.find((c) => {
              const banks = JSON.parse(c.banks_json || '[]') as string[];
              return banks.includes(event.bank);
            });

          if (!matchedCase) {
            console.warn(
              maskPhoneNumbers(
                `[RULE_CHANGE] Freeze ${freezeId} (${freezeInfo.account_id}) under review has no matching local case in ${event.run_id}`,
              ),
            );
            continue;
          }

          records.upsertFreeze({
            runId: event.run_id,
            caseId: matchedCase.case_id,
            freezeId,
            bank: freezeInfo.bank ?? inferBankFromAccount(freezeInfo.account_id),
            accountId: freezeInfo.account_id,
            amount: freezeInfo.amount,
            basis: freezeInfo.basis ?? event.withdrawn ?? null,
            kind: freezeInfo.kind ?? null,
            status: 'UNDER_REVIEW',
          });
          freezeRow = records
            .getCaseFreezes(event.run_id, matchedCase.case_id)
            .find((f) => f.freeze_id === freezeId) ?? null;
        } catch (err) {
          console.warn(
            maskPhoneNumbers(
              `[RULE_CHANGE] Could not backfill freeze ${freezeId}: ${err instanceof Error ? err.message : String(err)}`,
            ),
          );
          continue;
        }
      }

      if (!freezeRow) continue;
      const caseId = String(freezeRow.case_id);

      records.addCaseStep({
        runId: event.run_id,
        caseId,
        cityTs: event.at,
        kind: 'RULE_CHANGE',
        input: { bank: event.bank, withdrawn: event.withdrawn, new_doc: event.document?.id },
        result: 'UNDER_REVIEW',
        documentIds: [event.withdrawn, event.document?.id].filter(Boolean) as string[],
        reasoning: `Rule changed for ${event.bank}: ${event.withdrawn} withdrawn, replaced by ${event.document?.id}. Freeze ${freezeId} must be re-confirmed under the new rule.`,
      });

      await this.withCaseLock(event.run_id, caseId, async () => {
        const prompt =
          `RULE_CHANGE for ${event.bank} at ${event.at}: document ${event.withdrawn} was withdrawn and replaced by ${event.document?.id}. ` +
          `Freeze ${freezeId} on ${String(freezeRow.account_id)} is now UNDER_REVIEW. ` +
          `Read the new document (${event.document?.id}) and call CONFIRM_FREEZE under the new basis (note: closed cases still accept actions for freezes under review).`;
        await this.runAgentTurn(event.run_id, caseId, event.bank, event.at, prompt);
      });
    }
  }

  private async runAgentTurn(
    runId: string,
    caseId: string,
    bank: string,
    cityTs: string | null,
    userPrompt: string,
  ): Promise<void> {
    const { llmClient, records, docs, cityClient } = this.deps;
    const caseRow = records.getCase(runId, caseId);
    if (!caseRow) return;

    const evidence = records.getCaseEvidence(runId, caseId);
    const freezes = records.getCaseFreezes(runId, caseId);

    // Do not run LLM turns on already-CLOSED cases unless a freeze is UNDER_REVIEW (RULE_CHANGE)
    if (caseRow.status === 'CLOSED' && !freezes.some((f) => f.status === 'UNDER_REVIEW')) {
      return;
    }

    const caseMessages = records.getCaseMessages(runId, caseId);
    const caseActions = records.getCaseActions(runId, caseId);
    const allSteps = records.getCaseSteps(runId, caseId);
    const notices = records.getActiveNoticesForBank(bank);
    const caseBanks = [...new Set([...(JSON.parse(caseRow.banks_json || '[]') as string[]), bank])];
    const corrections = records.getCorrectionsForBanks(caseBanks, 10);
    const asOfDate = cityTs ? cityTs.slice(0, 10) : undefined;
    const activeRules = docs.getActiveFreezeRules(runId, bank, asOfDate).slice(0, 8);

    // Offline deterministic fallback when LLM_API_KEY is not configured
    if (!llmClient.isConfigured) {
      await this.runDeterministicFallback(runId, caseId, bank, cityTs, userPrompt);
      return;
    }

    // Explicitly log applied officer corrections once per case (Optional Task #3 auditability)
    if (corrections.length > 0 && !allSteps.some((s) => s.kind === 'APPLIED_CORRECTIONS')) {
      records.addCaseStep({
        runId,
        caseId,
        cityTs,
        kind: 'APPLIED_CORRECTIONS',
        result: `${corrections.length} correction(s) applied`,
        reasoning: `Injected prior officer corrections into agent context: ${corrections
          .map((c) => `#${c.id} (${c.bank_id}: ${c.why.slice(0, 80)})`)
          .join('; ')}`,
      });
    }

    const messagesSummary = caseMessages.length > 0
      ? caseMessages
          .map(
            (m) =>
              `- [${m.messageId}] bank=${m.bank} customer=${m.customerId} (${m.customerName ?? 'unknown'}) accounts=${JSON.stringify(m.customerAccounts)} transfer_ref=${m.transferRef ?? 'null'} text="${maskPhoneNumbers(m.text).slice(0, 300)}"`,
          )
          .join('\n')
      : 'None';

    const actionsSummary = caseActions.length > 0
      ? caseActions
          .slice(-20)
          .map((a) => {
            const p = String(a.payload_json || '{}').slice(0, 180);
            const r = a.result_json ? String(a.result_json).slice(0, 140) : 'PENDING';
            return `- ${String(a.action_id ?? 'NO_ID')} ${String(a.type)} [${String(a.status)}] args=${p} result=${r}`;
          })
          .join('\n')
      : 'None';

    const priorStepsSummary = allSteps
      .filter((s) => s.kind !== 'LLM_REASONING')
      .slice(-20)
      .map((s) => {
        const inp = s.input_json ? String(s.input_json).slice(0, 120) : '';
        const ev = String(s.evidence_ids_json || '[]');
        const dIds = String(s.document_ids_json || '[]');
        return `- #${String(s.seq)} ${String(s.kind)} ${s.tool ? `(${String(s.tool)})` : ''} -> ${String(s.result ?? '')} in=${inp} docs=${dIds} ev=${ev}`;
      })
      .join('\n');

    // Collect already-read documents for this case so the LLM does not waste tokens re-fetching them
    const fetchedDocIds = new Set<string>();
    for (const s of allSteps) {
      if (s.kind === 'DOCUMENT') {
        const docIds = JSON.parse(String(s.document_ids_json || '[]')) as string[];
        for (const id of docIds) fetchedDocIds.add(id);
      }
    }
    const cachedDocs = [...fetchedDocIds]
      .slice(-6)
      .map((docId) => {
        const docRow = docs.getDocById(runId, docId);
        if (!docRow) return null;
        return `--- ${docRow.doc_id}: ${docRow.title ?? docRow.doc_id} (${docRow.withdrawn_at ? 'WITHDRAWN' : 'ACTIVE'}) ---\n${(docRow.body_text ?? '').slice(0, 1800)}`;
      })
      .filter((x): x is string => Boolean(x))
      .join('\n\n');

    // Collect pre-existing freezes returned by lookupAccount steps in this case
    const preExistingFreezes = new Map<string, Record<string, unknown>>();
    for (const s of allSteps) {
      if (s.tool === 'lookupAccount' && s.output_json) {
        try {
          const out = JSON.parse(String(s.output_json)) as {
            account_id?: string;
            freezes?: Array<Record<string, unknown>>;
            own_freezes?: Array<Record<string, unknown>>;
          };
          const list = [...(out.freezes ?? []), ...(out.own_freezes ?? [])];
          for (const fz of list) {
            const fid = String(fz.freeze_id ?? '');
            if (fid && !preExistingFreezes.has(fid)) {
              preExistingFreezes.set(fid, { account_id: out.account_id, ...fz });
            }
          }
        } catch {
          // Ignore malformed output JSON
        }
      }
    }

    const callerAccounts = [...new Set(caseMessages.flatMap((m) => m.customerAccounts))];
    const relatedOtherCaseFreezes = records.getRunFreezesForAccounts(runId, callerAccounts, caseId);

    const systemContent = [
      GOLDEN_HOUR_SYSTEM_PROMPT,
      '',
      `=== CURRENT CASE STATE (${runId} / ${caseId}) ===`,
      `Current city time: ${cityTs ?? 'unknown'}`,
      `Status: ${caseRow.status}, Banks: ${caseRow.banks_json}, Victim accounts: ${caseRow.victim_accounts_json}, Suspect accounts: ${caseRow.suspect_accounts_json}`,
      `Evidence collected (note source_message_id for ST-/F- caller scoping): ${JSON.stringify(evidence)}`,
      `Freezes recorded: ${JSON.stringify(freezes)}`,
      preExistingFreezes.size > 0
        ? `=== PRE-EXISTING FREEZES SEEN ON LOOKED-UP ACCOUNTS ===\n${JSON.stringify([...preExistingFreezes.values()])}`
        : '',
      relatedOtherCaseFreezes.length > 0
        ? `=== RELATED FREEZES FROM OTHER CASES IN THIS RUN ===\n${JSON.stringify(relatedOtherCaseFreezes)}`
        : '',
      `Active freeze rules for ${bank} (always call getActiveRulesForBank(targetBank) for any other bank!): ${JSON.stringify(activeRules.map((r) => ({ doc_id: r.docId, title: r.title, channel: r.channel ?? null, ...(r.channelNote ? { channelNote: r.channelNote } : {}), requirements: r.requirements })))}`,
      '',
      `=== ALL CASE CALLERS & MESSAGES (use exact message_id when calling ASK_CALLER) ===`,
      messagesSummary,
      '',
      `=== ACTIONS IN THIS CASE (do not duplicate pending actions) ===`,
      actionsSummary,
      '',
      `=== PRIOR STEPS (last 20 — do not re-fetch lookups already shown) ===`,
      priorStepsSummary || 'None yet.',
      cachedDocs ? `\n=== ALREADY-READ DOCUMENTS (do not re-fetch) ===\n${cachedDocs}` : '',
      '',
      `=== LIVE BANK NOTICES (${bank} — answer-only, NEVER authorize freezes) ===`,
      buildNoticeContext(notices),
      '',
      `=== PAST OFFICER CORRECTIONS (${caseBanks.join(', ')}) ===`,
      buildCorrectionContext(corrections),
    ]
      .filter((line) => line !== undefined)
      .join('\n');

    const messages: ChatMessage[] = [
      { role: 'system', content: systemContent },
      { role: 'user', content: userPrompt },
    ];

    const seenReadCalls = new Set<string>();
    for (const docId of [...fetchedDocIds].slice(-6)) {
      seenReadCalls.add(`fetchDocument:${JSON.stringify({ doc_id: docId })}`);
    }

    let actionSubmitted = false;
    let caseClosed = false;

    for (let iter = 0; iter < MAX_AGENT_ITERATIONS; iter++) {
      let res;
      try {
        res = await llmClient.chat(messages, {
          tools: AGENT_TOOLS,
          toolChoice: 'auto',
          temperature: 0.1,
        });
      } catch (err) {
        const formatted = formatFetchError(err);
        records.addCaseStep({
          runId,
          caseId,
          cityTs,
          kind: 'LLM_ERROR',
          result: 'ERROR',
          uncertainty: `LLM call failed: ${formatted}`,
        });
        if (isTransientLlmError(err)) {
          // Rethrow so EventWorker retries with backoff instead of abandoning the case to fallback
          throw err instanceof Error ? err : new Error(formatted);
        }
        await this.runDeterministicFallback(runId, caseId, bank, cityTs, userPrompt);
        return;
      }

      if (res.costUsd > 0 || res.content) {
        records.addCaseStep({
          runId,
          caseId,
          cityTs,
          kind: 'LLM_REASONING',
          tool: res.model,
          output: { content: res.content, tool_calls: res.toolCalls.map((t) => t.function.name) },
          result: res.toolCalls.length > 0 ? 'TOOL_CALLS' : 'DONE',
          reasoning: res.content ?? `Requested ${res.toolCalls.length} tool call(s)`,
          llmCost: res.costUsd,
        });
      }

      if (res.toolCalls.length === 0) break;

      messages.push({
        role: 'assistant',
        content: res.content,
        tool_calls: res.toolCalls,
      });

      for (const tc of res.toolCalls) {
        let parsedArgs: Record<string, unknown> = {};
        try {
          parsedArgs = JSON.parse(tc.function.arguments || '{}') as Record<string, unknown>;
        } catch {
          parsedArgs = {};
        }

        const canonicalKey = `${tc.function.name}:${JSON.stringify(parsedArgs)}`;
        if (READ_ONLY_TOOLS.has(tc.function.name) && seenReadCalls.has(canonicalKey)) {
          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            name: tc.function.name,
            content: JSON.stringify({
              notice: 'DUPLICATE_READ_BLOCKED',
              message:
                'You already fetched this exact data above. Do NOT call read-only tools again for this item. Immediately submit your next action via action(...) or close the case via closeCase(...).',
            }),
          });
          continue;
        }

        if (READ_ONLY_TOOLS.has(tc.function.name)) {
          seenReadCalls.add(canonicalKey);
        }

        // Guard 1: Block LIST_REQUESTS polling unless there is an unreconciled BANK_TIMEOUT action
        const isListRequestsCall =
          tc.function.name === 'listRequests' ||
          (tc.function.name === 'action' && String(parsedArgs.type) === 'LIST_REQUESTS');
        if (isListRequestsCall) {
          const hasUnreconciledTimeout = records
            .getCaseActions(runId, caseId)
            .some((a) => Number(a.timed_out) === 1 && Number(a.reconciled) === 0);
          if (!hasUnreconciledTimeout) {
            messages.push({
              role: 'tool',
              tool_call_id: tc.id,
              name: tc.function.name,
              content: JSON.stringify({
                notice: 'LIST_REQUESTS_BLOCKED',
                message:
                  'No BANK_TIMEOUT to reconcile. Do NOT poll LIST_REQUESTS while actions are pending — simply finish this turn without calling more tools and wait for the pending ACTION_RESULT event to arrive.',
              }),
            });
            continue;
          }
        }

        // Guard 2: Block premature closeCase while freeze/escalation/OTP actions are still PENDING
        // Guard 3: Block closeCase(outcome="RELEASED") unless a RELEASE_FREEZE action was ACCEPTED in this case
        if (tc.function.name === 'closeCase') {
          const allCaseActions = records.getCaseActions(runId, caseId);
          const pendingCritical = allCaseActions.some(
            (a) =>
              a.status === 'PENDING' &&
              ['REQUEST_FREEZE', 'CONFIRM_FREEZE', 'RELEASE_FREEZE', 'ESCALATE', 'SEND_CODE'].includes(String(a.type)),
          );
          if (pendingCritical) {
            messages.push({
              role: 'tool',
              tool_call_id: tc.id,
              name: tc.function.name,
              content: JSON.stringify({
                notice: 'CLOSE_BLOCKED_PENDING_ACTION',
                message:
                  'A freeze/escalation/OTP action is still PENDING. Do NOT close the case yet — finish this turn and wait for its ACTION_RESULT so you close with the accurate final outcome.',
              }),
            });
            continue;
          }
          if (String(parsedArgs.outcome) === 'RELEASED') {
            const hasAcceptedRelease = allCaseActions.some((a) => {
              if (String(a.type) !== 'RELEASE_FREEZE' || String(a.status) !== 'DONE') return false;
              try {
                const resJson = JSON.parse(String(a.result_json || '{}')) as { status?: string };
                return resJson.status === 'ACCEPTED';
              } catch {
                return false;
              }
            });
            if (!hasAcceptedRelease) {
              messages.push({
                role: 'tool',
                tool_call_id: tc.id,
                name: tc.function.name,
                content: JSON.stringify({
                  notice: 'CLOSE_BLOCKED_NO_RELEASE_ACTION',
                  message:
                    'You cannot close this case as RELEASED without an ACCEPTED RELEASE_FREEZE action. Either submit action({type:"RELEASE_FREEZE", freeze_id, reason, evidence}) first (if verified innocent), or close with outcome="RELEASE_REFUSED" (if the freeze must remain).',
                }),
              });
              continue;
            }
          }
        }

        const toolRes = await executeAgentTool(
          {
            runId,
            caseId,
            cityTs,
            cityClient,
            records,
            docs,
            visionClient: this.deps.visionClient,
          },
          tc.function.name,
          parsedArgs,
          res.content ?? undefined,
        );
        const toolErrored = Boolean(
          toolRes.output && typeof toolRes.output === 'object' && 'error' in (toolRes.output as Record<string, unknown>),
        );
        if ((tc.function.name === 'action' || tc.function.name === 'listRequests') && !toolErrored) {
          actionSubmitted = true;
        }
        if (toolRes.closed) {
          caseClosed = true;
          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            name: tc.function.name,
            content: JSON.stringify(toolRes.output),
          });
          break;
        }
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          name: tc.function.name,
          content: JSON.stringify(toolRes.output),
        });
      }

      if (caseClosed) break;

      if (iter === MAX_AGENT_ITERATIONS - 2 && !actionSubmitted && !caseClosed) {
        messages.push({
          role: 'user',
          content:
            'You are near the turn limit and have not submitted an action or closed the case yet. Stop reading documents and immediately call action(...) or closeCase(...).',
        });
      }
    }

    // Stranded-case recovery guard: ensure an OPEN case with no pending action never stalls silently
    const freshCase = records.getCase(runId, caseId);
    if (freshCase && freshCase.status !== 'CLOSED' && !actionSubmitted && !caseClosed) {
      const hasPendingAction = records
        .getCaseActions(runId, caseId)
        .some((a) => a.status === 'PENDING');

      if (!hasPendingAction) {
        const recoveryTools = AGENT_TOOLS.filter(
          (t) => t.function.name === 'action' || t.function.name === 'closeCase',
        );
        messages.push({
          role: 'user',
          content:
            'This case is still OPEN with no pending action. You MUST now either submit an action (ASK_CALLER / WATCH_ACCOUNT / REQUEST_FREEZE / CONFIRM_FREEZE / ESCALATE / RELEASE_FREEZE) or call closeCase.',
        });

        try {
          const rec = await llmClient.chat(messages, {
            tools: recoveryTools,
            toolChoice: 'required',
            temperature: 0.1,
          });
          records.addCaseStep({
            runId,
            caseId,
            cityTs,
            kind: 'LLM_REASONING',
            tool: `${rec.model}:recovery`,
            output: { content: rec.content, tool_calls: rec.toolCalls.map((t) => t.function.name) },
            result: rec.toolCalls.length > 0 ? 'RECOVERY_TOOL_CALLS' : 'RECOVERY_EMPTY',
            reasoning: rec.content ?? `Stranded-case recovery requested ${rec.toolCalls.length} tool call(s)`,
            llmCost: rec.costUsd,
          });

          for (const tc of rec.toolCalls) {
            let parsedArgs: Record<string, unknown> = {};
            try {
              parsedArgs = JSON.parse(tc.function.arguments || '{}') as Record<string, unknown>;
            } catch {
              parsedArgs = {};
            }
            const recRes = await executeAgentTool(
              {
                runId,
                caseId,
                cityTs,
                cityClient,
                records,
                docs,
                visionClient: this.deps.visionClient,
              },
              tc.function.name,
              parsedArgs,
              rec.content ?? 'Stranded-case recovery guard',
            );
            if (recRes.closed) break;
          }
        } catch (err) {
          records.addCaseStep({
            runId,
            caseId,
            cityTs,
            kind: 'LLM_ERROR',
            result: 'ERROR',
            uncertainty: `Stranded-case recovery failed: ${err instanceof Error ? err.message : String(err)}`,
          });
        }
      }
    }
  }

  /**
   * Minimal deterministic investigation fallback used when no LLM_API_KEY is configured
   * (e.g. offline smoke tests and local replay without burning tokens).
   */
  private async runDeterministicFallback(
    runId: string,
    caseId: string,
    bank: string,
    cityTs: string | null,
    _userPrompt: string,
  ): Promise<void> {
    const { cityClient, records, docs } = this.deps;
    const msgs = records.getCaseMessages(runId, caseId);
    const firstMsg = msgs[0];
    if (!firstMsg) return;

    const ctx = {
      runId,
      caseId,
      cityTs,
      cityClient,
      records,
      docs,
      visionClient: this.deps.visionClient,
    };

    const existingActions = records.getCaseActions(runId, caseId);
    const alreadyAsked = existingActions.some((a) => a.type === 'ASK_CALLER');
    const evidence = records.getCaseEvidence(runId, caseId);
    const hasStatement = evidence.some((e) => e.kind === 'STATEMENT');

    // Trace victim accounts & transfer target
    for (const acctId of firstMsg.customerAccounts) {
      await executeAgentTool(ctx, 'lookupAccount', { account_id: acctId }, 'Deterministic fallback account check');
      await executeAgentTool(ctx, 'accountTransfers', { account_id: acctId }, 'Deterministic fallback transfer list');
    }

    if (firstMsg.transferRef) {
      const txRes = await executeAgentTool(ctx, 'lookupTransfer', { ref: firstMsg.transferRef }, 'Deterministic fallback transfer lookup');
      const tx = txRes.output as { to_account?: string } | undefined;
      if (tx?.to_account && tx.to_account !== 'CASH') {
        await executeAgentTool(ctx, 'lookupAccount', { account_id: tx.to_account }, 'Deterministic fallback suspect check');
        await executeAgentTool(ctx, 'accountTransfers', { account_id: tx.to_account }, 'Deterministic fallback suspect trace');
      }
    }

    // Prefer asking for HOW_IT_HAPPENED statement before freezing (safety invariant)
    if (!hasStatement && !alreadyAsked) {
      await executeAgentTool(
        ctx,
        'action',
        { type: 'ASK_CALLER', info: 'HOW_IT_HAPPENED' },
        'Deterministic fallback: ask caller for statement (ST-) before freezing',
      );
      records.updateCaseMeta(runId, caseId, {
        status: 'GATHERING',
        uncertaintyNotes: 'Awaiting caller statement (ST-); running in deterministic fallback mode.',
      });
    } else {
      const rule = docs.selectFreezeRule(runId, bank);
      records.updateCaseMeta(runId, caseId, {
        status: 'DECIDING',
        uncertaintyNotes: rule
          ? `Active rule candidate: ${rule.docId}. Configure LLM_API_KEY for full autonomous decisioning.`
          : `No active freeze rule indexed for ${bank}.`,
      });
    }
  }
}
