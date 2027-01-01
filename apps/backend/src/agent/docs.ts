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
  channelNote?: string;
}

const VALID_ISSUERS = new Set(['BCB', 'DOEL', 'NEON', 'OHB', 'SKY', 'CITY']);
const BANK_ISSUERS = new Set(['BCB', 'DOEL', 'NEON', 'OHB', 'SKY']);

function inferBank(issuer: string): string | null {
  const upper = issuer.toUpperCase();
  if (BANK_ISSUERS.has(upper)) return upper;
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

  // CN-01 Sec 1: Only the 5 banks and City Banking Office issue valid rules
  if (!VALID_ISSUERS.has(doc.issuer.toUpperCase())) {
    return {
      topic: 'UNAUTHORIZED',
      requirements: {
        allowsFreeze: false,
        allowsTempFreeze: false,
        isNightRule: false,
        maxAmountWithoutEscalation: null,
        maxAmountWithoutPoliceReport: null,
        requiresStatement: false,
        requiresTrace: false,
        requiresAccountCheck: false,
        requiresApproval: false,
        requiresPoliceReport: false,
      },
      evidenceRequired: [],
    };
  }

  // Require real freeze/fraud-rule language (avoid false positives from non-freeze manuals/policies)
  const explicitNonFreezeTitle =
    /(?:\b(?:schedule of charges|queue tokens?|branch hours|app|cashback|service point|loan guide|insurance claims|card services|card regulations|card guide|account opening|account terms|privacy manual|limits on|cash limits|how to complain|closing the branch books|semester fees|handing over chats|writing names|signboard|dormant|deceased|court-held|complaints|merchant and payroll|terms and conditions|neon cards|neon terms|opening an account)\b|\blimits:)|চার্জের তালিকা|সার্ভিস পয়েন্ট|নববর্ষ|ঈদের সময়সূচি|অ্যাপের নতুন|লেনদেনের নতুন খাতা|এজেন্টের সাইনবোর্ড|ওয়ালেট খোলার|লেনদেন ও জমার সীমা|অভিযোগ নেওয়ার|দোকান, এজেন্ট ও বেতন|ওয়ালেট ব্যবহারের শর্ত|হিসাব খোলার|নিষ্ক্রিয় হিসাব|মৃত গ্রাহকের|আদালতের আদেশে/i.test(
      titleLower,
    );
  const mentionsFreeze =
    !explicitNonFreezeTitle &&
    /\bfreeze(?:s|d|ing)?\b|ফ্রিজ|অস্থায়ী\s*ফ্রিজ|fast\s*freeze|fraud\s*desk|customer\s*protection\s*manual|partner\s*guide\s*to\s*fraud/i.test(
      text,
    );
  const isNightRule =
    /channel[^\n.]{0,30}night|রাতের\s*ডেস্কে|রাতের\s*অনুরোধ|23:30/i.test(text);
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

  getActiveDocsForBank(runId: string, bank: string, asOfDate?: string): IndexedDocumentRow[] {
    const relevant = this.getMergedDocsForRun(runId).filter((doc) => {
      const upper = doc.issuer.toUpperCase();
      if (!VALID_ISSUERS.has(upper)) return false;
      return upper === bank.toUpperCase() || upper === 'CITY';
    });

    const inForce = relevant.filter((doc) => {
      if (doc.withdrawn_at) return false;
      if (asOfDate && doc.effective && doc.effective > asOfDate) return false;
      return true;
    });

    const replacedIds = new Set<string>();
    const enReplaceRe =
      /(?:replaces(?:\s+section\s+\d+\s+of)?|ends\s+the\s+trial\s+under|supersedes)\s+\*{0,2}((?:BC|DW|NB|OH|SK)-[A-Z]\d{2})\*{0,2}/gi;
    const bnReplaceRe =
      /\*{0,2}((?:BC|DW|NB|OH|SK)-[A-Z]\d{2})\*{0,2}\s*(?:বাতিল|এর\s*১\s*নম্বর\s*অংশের\s*জায়গায়|এর\s*পরীক্ষামূলক\s*নিয়মের\s*জায়গায়)/gi;

    for (const doc of inForce) {
      if (doc.replaces) {
        replacedIds.add(doc.replaces);
      }
      if (doc.issuer.toUpperCase() === bank.toUpperCase()) {
        const body = doc.body_text ?? '';
        for (const re of [enReplaceRe, bnReplaceRe]) {
          re.lastIndex = 0;
          let m: RegExpExecArray | null;
          while ((m = re.exec(body)) !== null) {
            const oldId = m[1].toUpperCase();
            if (oldId !== doc.doc_id.toUpperCase()) {
              replacedIds.add(oldId);
            }
          }
        }
      }
    }

    return inForce.filter((doc) => !replacedIds.has(doc.doc_id));
  }

  getActiveFreezeRules(runId: string, bank: string, asOfDate?: string): SelectedFreezeRule[] {
    const bankUpper = bank.toUpperCase();
    const active = this.getActiveDocsForBank(runId, bankUpper, asOfDate).filter(
      (doc) => doc.issuer.toUpperCase() === bankUpper,
    );

    const citeTargetReEn =
      /(?:cite|give)\s+\*{0,2}((?:BC|DW|NB|OH|SK)-[A-Z]\d{2})\*{0,2}\s+(?:as\s+the\s+basis|in\s+every\s+request)/i;
    const citeTargetReBn = /ভিত্তি\s*হিসেবে\s*\*{0,2}((?:BC|DW|NB|OH|SK)-[A-Z]\d{2})\*{0,2}/i;

    const nightNotesByTarget = new Map<string, string>();
    const modifierDocIds = new Set<string>();

    for (const doc of active) {
      const reqs = JSON.parse(doc.freeze_requirements_json || '{}') as FreezeRequirements;
      if (!reqs.isNightRule) continue;
      const body = doc.body_text ?? '';
      const m = citeTargetReEn.exec(body) ?? citeTargetReBn.exec(body);
      const targetId = m ? m[1].toUpperCase() : null;
      if (targetId && targetId !== doc.doc_id.toUpperCase()) {
        modifierDocIds.add(doc.doc_id);
        nightNotesByTarget.set(
          targetId,
          `Use channel='NIGHT' at/after 23:30 until 06:00 (per ${doc.doc_id}); omit channel before 23:30; still cite ${targetId} as basis.`,
        );
      }
    }

    const rules: SelectedFreezeRule[] = [];
    const docMeta = new Map<string, { effective: string; isCircular: boolean }>();

    for (const doc of active) {
      if (modifierDocIds.has(doc.doc_id)) continue;
      const reqs = JSON.parse(doc.freeze_requirements_json || '{}') as FreezeRequirements;
      if (!reqs.allowsFreeze) continue;
      const channelNote = nightNotesByTarget.get(doc.doc_id.toUpperCase());
      const hasNight = Boolean(channelNote) || reqs.isNightRule;
      rules.push({
        docId: doc.doc_id,
        title: doc.title || doc.doc_id,
        issuer: doc.issuer,
        requirements: reqs,
        evidenceRequired: JSON.parse(doc.evidence_required_json || '[]') as string[],
        channel: hasNight ? 'NIGHT' : undefined,
        ...(channelNote ? { channelNote } : {}),
      });
      docMeta.set(doc.doc_id, {
        effective: doc.effective || doc.issued || '',
        isCircular: /-C\d+/i.test(doc.doc_id),
      });
    }

    // CN-01 Sec 3: Circulars (-C) before Manuals (-M), then later effective/issued date, then docId descending
    return rules.sort((a, b) => {
      const am = docMeta.get(a.docId)!;
      const bm = docMeta.get(b.docId)!;
      if (am.isCircular !== bm.isCircular) return am.isCircular ? -1 : 1;
      const effCmp = bm.effective.localeCompare(am.effective);
      if (effCmp !== 0) return effCmp;
      return b.docId.localeCompare(a.docId);
    });
  }

  getRelevantInfoDocsForBank(
    runId: string,
    bank: string,
    queryText: string,
    limit = 4,
  ): IndexedDocumentRow[] {
    const bankUpper = bank.toUpperCase();
    const candidates = this.getMergedDocsForRun(runId).filter((doc) => {
      const upper = doc.issuer.toUpperCase();
      return VALID_ISSUERS.has(upper) && (upper === bankUpper || upper === 'CITY') && !doc.withdrawn_at;
    });
    const tokens = normalizeBanglaDigits(queryText || '')
      .toLowerCase()
      .split(/[\s,.;:!?()'"/\\]+/)
      .filter((t) => t.length >= 3);
    if (tokens.length === 0) return [];

    const scored = candidates
      .map((doc) => {
        const hay = `${doc.doc_id} ${doc.title ?? ''} ${doc.body_text ?? ''}`.toLowerCase();
        let score = doc.issuer.toUpperCase() === bankUpper ? 1 : 0;
        for (const tok of tokens) {
          if (hay.includes(tok)) score += tok.length >= 5 ? 3 : 2;
        }
        return { doc, score };
      })
      .filter((x) => x.score >= 3)
      .sort((a, b) => b.score - a.score || (b.doc.effective || '').localeCompare(a.doc.effective || ''));

    return scored.slice(0, limit).map((x) => x.doc);
  }

  selectFreezeRule(runId: string, bank: string, preferNight = false, asOfDate?: string): SelectedFreezeRule | null {
    const rules = this.getActiveFreezeRules(runId, bank, asOfDate);
    if (rules.length === 0) return null;
    if (preferNight) {
      const nightRule = rules.find((r) => r.channel === 'NIGHT' || r.requirements.isNightRule);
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
