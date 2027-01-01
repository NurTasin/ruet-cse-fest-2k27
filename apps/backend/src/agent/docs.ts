import type { BankDocument, CityClient, RuleChangeEvent } from '@golden-hour/city-client';
import type { AppDatabase } from '../db/database.js';
import type { LlmClient } from './llm.js';
import { extractPdfClaims } from './vision.js';

export interface FreezeRequirements {
  allowsFreeze: boolean;
  allowsTempFreeze: boolean;
  isNightRule: boolean;
  maxAmountWithoutEscalation: number | null;
  maxAmountWithoutPoliceReport: number | null;
  requiresStatement: boolean;
  requiresTrace: boolean;
  requiresAccountCheck: boolean;
  requiresApproval: boolean;
  requiresPoliceReport: boolean;
}

export interface IndexedDocumentRow {
  doc_id: string;
  run_id: string;
  issuer: string;
  bank: string | null;
  title: string | null;
  issued: string | null;
  effective: string | null;
  replaces: string | null;
  withdrawn_at: string | null;
  format: string;
  topic: string | null;
  freeze_requirements_json: string;
  evidence_required_json: string;
  body_text: string | null;
  file_url: string | null;
}

export interface SelectedFreezeRule {
  docId: string;
  title: string;
  issuer: string;
  requirements: FreezeRequirements;
  evidenceRequired: string[];
  channel?: 'NIGHT';
}

function inferBank(issuer: string): string | null {
  const upper = issuer.toUpperCase();
  if (['BCB', 'DOEL', 'NEON', 'OHB', 'SKY'].includes(upper)) return upper;
  return null;
}

const BANGLA_DIGITS: Record<string, string> = {
  '০': '0',
  '১': '1',
  '২': '2',
  '৩': '3',
  '৪': '4',
  '৫': '5',
  '৬': '6',
  '৭': '7',
  '৮': '8',
  '৯': '9',
};

export function normalizeBanglaDigits(input: string): string {
  return input.replace(/[০-৯]/g, (d) => BANGLA_DIGITS[d] ?? d);
}

export function extractRuleMetadata(doc: BankDocument, bodyText: string): {
  topic: string;
  requirements: FreezeRequirements;
  evidenceRequired: string[];
} {
  const titleLower = (doc.title || '').toLowerCase();
  const normalizedBody = normalizeBanglaDigits(bodyText || '');
  const text = `${doc.title || ''}\n${normalizedBody}`.toLowerCase();

  // Require real freeze/fraud-rule language (avoid false positives from bare "hold", "limit", or "directive")
  const explicitNonFreezeTitle =
    /\b(?:schedule of charges|queue tokens?|branch hours|app|cashback|service point|loan guide|insurance claims|card services|account opening|closing the branch books|semester fees|handing over chats|writing names|signboard)\b|চার্জের তালিকা|সার্ভিস পয়েন্ট|নববর্ষ|ঈদের সময়সূচি|অ্যাপের নতুন|লেনদেনের নতুন খাতা|এজেন্টের সাইনবোর্ড/i.test(
      titleLower,
    );
  const mentionsFreeze =
    !explicitNonFreezeTitle &&
    /\bfreeze(?:s|d|ing)?\b|ফ্রিজ|অস্থায়ী\s*ফ্রিজ|fast\s*freeze|emergency\s*directive|fraud\s*desk|customer\s*protection\s*manual|partner\s*guide\s*to\s*fraud/i.test(
      text,
    );
  const isNightRule =
    /\bnight\b|after\s*hours|রাতে|নাইট|22:00|23:00|emergency directive/i.test(text);
  const allowsTempFreeze =
    /\btemporary\b|অস্থায়ী|temp\b|fast freeze/i.test(text);
  const requiresPoliceReport =
    /police\s*report|gd\b|fir\b|পুলিশ\s*রিপোর্ট|সাধারণ\s*ডায়েরি/i.test(text);
  const requiresApproval =
    /escalat|approval|অনুমোদন|supervisor|manager/i.test(text);
  const requiresStatement =
    /statement|caller|বিবরণ|লিখিত|স্বীকারোক্তি|ask_caller/i.test(text) || mentionsFreeze;
  const requiresTrace =
    /trace|transfer\s*id|tx-|লেনদেন|ট্রান্সফার/i.test(text) || mentionsFreeze;
  const requiresAccountCheck =
    /account\s*check|lookup|অ্যাকাউন্ট\s*যাচাই/i.test(text);

  // Extract explicit Taka threshold numbers (English & Bangla digits/phrases)
  let maxAmountWithoutEscalation: number | null = null;
  let maxAmountWithoutPoliceReport: number | null = null;

  const escMatch =
    text.match(/(?:above|over|exceeds?|more than)\s*(?:tk\.?|bdt|৳)?\s*([0-9,]{4,9})[^\n.]{0,60}(?:approv|escalat|অনুমোদন)/i) ??
    text.match(/([0-9,]{4,9})\s*(?:টাকার?|টাকা)?\s*(?:বেশি|উপরে|ঊর্ধ্বে)[^\n।.]{0,60}(?:অনুমোদন|approv|escalat)/i);
  if (escMatch) {
    maxAmountWithoutEscalation = Number(escMatch[1].replace(/,/g, ''));
  }
  const policeMatch =
    text.match(/(?:above|over|exceeds?|more than)\s*(?:tk\.?|bdt|৳)?\s*([0-9,]{4,9})[^\n.]{0,60}(?:police|gd|fir|পুলিশ)/i) ??
    text.match(/([0-9,]{4,9})\s*(?:টাকার?|টাকা)?\s*(?:বেশি|উপরে|ঊর্ধ্বে)[^\n।.]{0,60}(?:পুলিশ|জিডি|police|gd|fir)/i);
  if (policeMatch) {
    maxAmountWithoutPoliceReport = Number(policeMatch[1].replace(/,/g, ''));
  }

  const evidenceRequired: string[] = [];
  if (requiresTrace) evidenceRequired.push('TRACE');
  if (requiresAccountCheck) evidenceRequired.push('ACCOUNT_CHECK');
  if (requiresStatement) evidenceRequired.push('STATEMENT');
  if (requiresPoliceReport) evidenceRequired.push('POLICE_REPORT');
  if (requiresApproval) evidenceRequired.push('APPROVAL');

  let topic = 'GENERAL';
  if (mentionsFreeze) topic = 'FREEZE_RULE';
  else if (/hours|সময়সূচি|branch/i.test(text)) topic = 'BRANCH_HOURS';
  else if (/charge|fee|চার্জ/i.test(text)) topic = 'CHARGES';
  else if (/privacy|গোপনীয়তা|identity/i.test(text)) topic = 'PRIVACY';
  else if (/complaint|অভিযোগ/i.test(text)) topic = 'COMPLAINTS';
  else if (/limit|সীমা/i.test(text)) topic = 'LIMITS';

  return {
    topic,
    requirements: {
      allowsFreeze: mentionsFreeze,
      allowsTempFreeze,
      isNightRule,
      maxAmountWithoutEscalation,
      maxAmountWithoutPoliceReport,
      requiresStatement,
      requiresTrace,
      requiresAccountCheck,
      requiresApproval,
      requiresPoliceReport,
    },
    evidenceRequired,
  };
}

export class DocumentService {
  constructor(
    private readonly db: AppDatabase,
    private readonly visionClient?: LlmClient | null,
  ) {}

  countBaseDocuments(): number {
    const row = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM documents WHERE run_id = ''`)
      .get() as { cnt: number };
    return row.cnt;
  }

  upsertDocument(runId: string, doc: BankDocument, bodyText: string | null): void {
    const meta = extractRuleMetadata(doc, bodyText ?? doc.body ?? '');
    const format = doc.attachment ? 'PDF' : 'TEXT';

    this.db
      .prepare(
        `INSERT OR REPLACE INTO documents
         (doc_id, run_id, issuer, bank, title, issued, effective, replaces, withdrawn_at, format, topic, freeze_requirements_json, evidence_required_json, body_text, file_url)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        doc.id,
        runId,
        doc.issuer,
        inferBank(doc.issuer),
        doc.title,
        doc.issued,
        doc.effective,
        doc.replaces ?? null,
        doc.withdrawn_at ?? null,
        format,
        meta.topic,
        JSON.stringify(meta.requirements),
        JSON.stringify(meta.evidenceRequired),
        bodyText ?? doc.body ?? null,
        doc.attachment?.url ?? null,
      );
  }

  async syncBaseDocuments(cityClient: CityClient): Promise<{ indexed: number; pdfs: number }> {
    const docs = await cityClient.getAllDocuments({ limit: 50 });
    let pdfs = 0;

    for (const doc of docs) {
      let bodyText = doc.body ?? '';
      if (!bodyText && doc.attachment) {
        pdfs += 1;
        try {
          const pdfBuf = await cityClient.getDocumentFile(doc.id);
          const extracted = await extractPdfClaims(pdfBuf, doc.attachment.name, this.visionClient);
          bodyText = extracted.text;
        } catch {
          bodyText = `[PDF attachment: ${doc.attachment.name}]`;
        }
      }
      this.upsertDocument('', doc, bodyText);
    }

    return { indexed: docs.length, pdfs };
  }

  applyRuleChange(runId: string, event: RuleChangeEvent): void {
    const now = event.at || new Date().toISOString();

    if (event.withdrawn) {
      // Copy existing row (run-scoped override if present, else base) into withdrawn record without mutating base library
      const base = this.getDocById(runId, event.withdrawn);

      if (base) {
        this.db
          .prepare(
            `INSERT OR REPLACE INTO documents
             (doc_id, run_id, issuer, bank, title, issued, effective, replaces, withdrawn_at, format, topic, freeze_requirements_json, evidence_required_json, body_text, file_url)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            base.doc_id,
            runId,
            base.issuer,
            base.bank,
            base.title,
            base.issued,
            base.effective,
            base.replaces,
            now,
            base.format,
            base.topic,
            base.freeze_requirements_json,
            base.evidence_required_json,
            base.body_text,
            base.file_url,
          );
      } else {
        this.db
          .prepare(
            `INSERT OR REPLACE INTO documents
             (doc_id, run_id, issuer, bank, title, issued, effective, replaces, withdrawn_at, format, topic, freeze_requirements_json, evidence_required_json, body_text, file_url)
             VALUES (?, ?, ?, ?, ?, NULL, NULL, NULL, ?, 'TEXT', 'FREEZE_RULE', '{}', '[]', NULL, NULL)`,
          )
          .run(event.withdrawn, runId, event.bank, inferBank(event.bank), event.withdrawn, now);
      }
    }

    if (event.document) {
      this.upsertDocument(runId, event.document, event.document.body ?? null);
    }
  }

  getMergedDocsForRun(runId: string, issuerFilter?: string[]): IndexedDocumentRow[] {
    const baseRows = this.db
      .prepare(`SELECT * FROM documents WHERE run_id = ''`)
      .all() as IndexedDocumentRow[];
    const runRows = this.db
      .prepare(`SELECT * FROM documents WHERE run_id = ?`)
      .all(runId) as IndexedDocumentRow[];

    const byId = new Map<string, IndexedDocumentRow>();
    for (const row of baseRows) byId.set(row.doc_id, row);
    for (const row of runRows) byId.set(row.doc_id, row); // run overrides base

    const all = [...byId.values()];
    if (!issuerFilter || issuerFilter.length === 0) return all;
    const set = new Set(issuerFilter.map((i) => i.toUpperCase()));
    return all.filter((d) => set.has(d.issuer.toUpperCase()) || (d.bank && set.has(d.bank.toUpperCase())));
  }

  getActiveDocsForBank(runId: string, bank: string): IndexedDocumentRow[] {
    const relevant = this.getMergedDocsForRun(runId).filter((doc) => {
      const upper = doc.issuer.toUpperCase();
      return (
        upper === bank.toUpperCase() ||
        upper === 'CITY' ||
        upper.includes('FRAUD CONTROL') ||
        upper.includes('COUNCIL')
      );
    });

    const replacedIds = new Set<string>();
    for (const doc of relevant) {
      if (doc.replaces && !doc.withdrawn_at) {
        replacedIds.add(doc.replaces);
      }
    }

    return relevant.filter((doc) => !doc.withdrawn_at && !replacedIds.has(doc.doc_id));
  }

  getActiveFreezeRules(runId: string, bank: string): SelectedFreezeRule[] {
    const active = this.getActiveDocsForBank(runId, bank);
    const rules: SelectedFreezeRule[] = [];

    for (const doc of active) {
      const reqs = JSON.parse(doc.freeze_requirements_json || '{}') as FreezeRequirements;
      if (!reqs.allowsFreeze) continue;
      rules.push({
        docId: doc.doc_id,
        title: doc.title || doc.doc_id,
        issuer: doc.issuer,
        requirements: reqs,
        evidenceRequired: JSON.parse(doc.evidence_required_json || '[]') as string[],
        channel: reqs.isNightRule ? 'NIGHT' : undefined,
      });
    }

    // Prefer bank-specific active rules sorted newest effective date first, then council/emergency directives
    const effById = new Map<string, string>();
    for (const doc of active) {
      effById.set(doc.doc_id, doc.effective || doc.issued || '');
    }
    return rules.sort((a, b) => {
      const aBankMatch = a.issuer.toUpperCase() === bank.toUpperCase() ? 1 : 0;
      const bBankMatch = b.issuer.toUpperCase() === bank.toUpperCase() ? 1 : 0;
      if (aBankMatch !== bBankMatch) return bBankMatch - aBankMatch;
      const effCmp = (effById.get(b.docId) ?? '').localeCompare(effById.get(a.docId) ?? '');
      if (effCmp !== 0) return effCmp;
      return b.docId.localeCompare(a.docId);
    });
  }

  selectFreezeRule(runId: string, bank: string, preferNight = false): SelectedFreezeRule | null {
    const rules = this.getActiveFreezeRules(runId, bank);
    if (rules.length === 0) return null;
    if (preferNight) {
      const nightRule = rules.find((r) => r.requirements.isNightRule);
      if (nightRule) return nightRule;
    }
    return rules[0];
  }

  getDocById(runId: string, docId: string): IndexedDocumentRow | null {
    const runRow = this.db
      .prepare(`SELECT * FROM documents WHERE doc_id = ? AND run_id = ?`)
      .get(docId, runId) as IndexedDocumentRow | undefined;
    if (runRow) return runRow;
    const baseRow = this.db
      .prepare(`SELECT * FROM documents WHERE doc_id = ? AND run_id = ''`)
      .get(docId) as IndexedDocumentRow | undefined;
    return baseRow ?? null;
  }
}
