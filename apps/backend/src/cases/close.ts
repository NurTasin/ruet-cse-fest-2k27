import type { CaseOutcome, CityClient } from '@golden-hour/city-client';
import type { RecordsService } from '../records/records.js';
import { maskPhoneNumbers } from '../records/privacy.js';

export async function closeCaseWithReport(params: {
  cityClient: CityClient;
  records: RecordsService;
  runId: string;
  caseId: string;
  outcome: CaseOutcome;
  messageToCaller: string;
  reportToBank: string;
  evidence?: string[];
  cityTs?: string | null;
  reasoning?: string;
}): Promise<Record<string, unknown>> {
  const { cityClient, records, runId, caseId, outcome } = params;
  const existingEvidence = records.getCaseEvidence(runId, caseId).map((e) => e.evidence_id);
  const evidence = [...new Set([...(params.evidence ?? []), ...existingEvidence])];

  const safeCallerMsg = maskPhoneNumbers(params.messageToCaller);
  const safeBankReport = maskPhoneNumbers(params.reportToBank);

  const apiRes = await cityClient.closeCase(runId, caseId, {
    outcome,
    message_to_caller: safeCallerMsg,
    report_to_bank: safeBankReport,
    evidence,
  });

  records.closeCase(runId, caseId, outcome, params.cityTs ?? new Date().toISOString());
  records.recordReply({
    runId,
    caseId,
    body: safeCallerMsg,
    toBank: null,
    result: `CASE_CLOSED:${outcome}`,
  });
  records.addCaseStep({
    runId,
    caseId,
    cityTs: params.cityTs ?? null,
    kind: 'CLOSE_CASE',
    tool: 'closeCase',
    input: { outcome, evidence },
    output: apiRes,
    result: outcome,
    evidenceIds: evidence,
    reasoning: params.reasoning ?? safeBankReport,
  });
  return apiRes;
}
