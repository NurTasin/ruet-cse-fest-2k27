import type { AccountInfo, MessageEvent, TransferRecord } from '@golden-hour/city-client';

export const FREEZE_CONFIDENCE_THRESHOLD = 0.78;

export interface PreCheckResult {
  allowed: boolean;
  callerOwnsSourceAccount: boolean;
  transferExists: boolean;
  targetBankConnected: boolean;
  sufficientBalance: boolean;
  likelyCommercialDispute: boolean;
  likelyOrdinaryQuestion: boolean;
  likelyFraudReport: boolean;
  likelyWrongFreezeComplaint: boolean;
  reasons: string[];
  uncertainties: string[];
}

export interface FraudDecision {
  isTheft: boolean;
  confidence: number;
  stolenAmount: number;
  suspectAccounts: string[];
  missing: string[];
  nextAction: 'FREEZE' | 'ASK' | 'WATCH' | 'RELEASE' | 'REJECT' | 'REPLY_ONLY';
  uncertainties: string[];
}

const QUESTION_PATTERNS =
  /\b(?:(?:opening|closing|branch|office)\s*hours?|branches?\s*(?:open|close)|service\s*(?:charge|fee)|transfer\s*(?:charge|fee)|atm\s*(?:charge|fee)|holiday\s*schedule|office\s*timing|koyta\b[^\n.]{0,25}\b(?:khola|bondho)|(?:khola|bondho)\s*thake|balance|koto\s*taka\s*ache|wallet\s*e\s*koto|account\s*e\s*koto|cashback|offer|promo|branch\s*ta|shore\s*gese|notun\s*thikana|moving|address|robibar|sunday|thursday|koyta\s*theke|onek\s*dhonnobad|taka\s*bachaisen|apnader\s*service\s*ta\s*khub\s*bhalo)\b|^\s*(?:happy\s*new\s*year|hello|hi|hey|thanks?|thank\s*you|shukriya|ধন্যবাদ|শুভ\s*নববর্ষ)\b|(?:কয়টা[^\n।]{0,25}(?:খোলা|বন্ধ)|খোলার\s*সময়|বন্ধের\s*সময়|সময়সূচি|সার্ভিস\s*চার্জ|ব্যালেন্স|কত\s*টাকা\s*আছে|ক্যাশব্যাক|শাখা|ঠিকানা|রবিবার)/i;

const DISPUTE_PATTERNS =
  /\b(?:late delivery|wrong item|refund|order|daraz|product|quality|damaged|seller|merchant|quarrel|bhalo hoy nai|ferot)\b|(?:পণ্য|ডেলিভারি|দোকান|অর্ডার)/i;

const WRONG_FREEZE_PATTERNS =
  /\b(?:wrong(?:ly)?\s*froz\w*|account\s*froz\w*|unfreeze|release\s*freeze|hospital|supplier|salary|innocent|amar\s*taka\s*freeze|block\s*kora|block\s*korsen|atke\s*ache|atke\s*rakhsen|taka\s*tulte\s*parchi\s*na)\b|(?:ভুল\s*ফ্রিজ|ফ্রিজ\s*হয়ে\s*গেছে|খুলে\s*দিন|আনফ্রিজ|আটকে\s*আছে|আটকে\s*রেখেছেন)/i;

const FRAUD_PATTERNS =
  /\b(?:stolen|scam\w*|hack\w*|otp|phish\w*|fraud\w*|theft|unauthorized|without\s+(?:my\s+)?permission|didn'?t\s+send|did\s+not\s+send|never\s+sent|not\s+me|fake\s+(?:page|seller|shop|buyer|agent)|tricked|cheated|thok\w*|protharona|chole\s*gese|churi|taka\s*gese|kichu\s*kori\s*nai|ami\s+(?:pathai|kori)\s*nai|dhore\s*na|(?:otp|verification|security|one[- ]time)\s*code|code\b[^\n.]{0,30}(?:nil\w*|diy\w*|share\w*|send\w*|churi|patha\w*|bol\w*|চুরি))\b|(?:চুরি|কেটে\s*নিয়েছে|কোড|প্রতারণা|প্রতারক|পাঠাইনি|অনুমতি\s*ছাড়া|টাকা\s*নিয়ে|ব্লক\s*করে|চলে\s*গেছে)/i;

export function runDeterministicPreChecks(params: {
  event: MessageEvent;
  transfer: TransferRecord | null;
  targetAccount: AccountInfo | null;
  claimedAccountId?: string | null;
}): PreCheckResult {
  const { event, transfer, targetAccount, claimedAccountId } = params;
  const text = event.text || '';
  const reasons: string[] = [];
  const uncertainties: string[] = [];

  // 1. Caller ownership check: customer.accounts in event is ALWAYS true.
  let callerOwnsSourceAccount = true;
  if (claimedAccountId && !event.customer.accounts.includes(claimedAccountId)) {
    callerOwnsSourceAccount = false;
    reasons.push(`Caller ${event.customer.id} does not own claimed account ${claimedAccountId}`);
  }
  if (
    transfer &&
    transfer.from_account !== 'CASH' &&
    !event.customer.accounts.includes(transfer.from_account) &&
    !event.customer.accounts.includes(transfer.to_account)
  ) {
    callerOwnsSourceAccount = false;
    reasons.push(
      `Transfer ${transfer.ref} (${transfer.from_account} -> ${transfer.to_account}) does not involve caller's verified accounts`,
    );
  }

  // 2. Transfer verification
  const transferExists = Boolean(transfer);
  if (event.transfer_ref && !transfer) {
    uncertainties.push(`Transfer ${event.transfer_ref} could not be retrieved from City API`);
  }

  // 3. Target bank connected & balance check
  const targetBankConnected = targetAccount ? targetAccount.view === 'FULL' : false;
  let sufficientBalance = false;
  if (targetAccount && targetAccount.view === 'FULL') {
    sufficientBalance = targetAccount.balance > 0;
    if (targetAccount.balance <= 0) {
      reasons.push(`Target account ${targetAccount.account_id} has zero available balance`);
    }
  } else if (targetAccount && targetAccount.view === 'LIMITED') {
    // We don't know exact balance on LIMITED view — freeze request is still allowed by City API
    sufficientBalance = true;
    uncertainties.push(
      `Target bank ${targetAccount.bank} is not connected (LIMITED view); balance unknown`,
    );
  }

  // 4. Intent signals (trilingual Bangla / Banglish / English)
  const mentionedAccounts = text.match(/\b(?:BC|DW|NB|OH|SK)-\d{4}\b/gi) ?? [];
  const mentionsThirdPartyAccount = mentionedAccounts.some(
    (acct) => !event.customer.accounts.includes(acct.toUpperCase()),
  );
  const likelyWrongFreezeComplaint = WRONG_FREEZE_PATTERNS.test(text);
  const likelyFraudReport = FRAUD_PATTERNS.test(text);
  const noAttachmentsOrTx = !event.transfer_ref && (event.attachments?.length ?? 0) === 0;
  const likelyCommercialDispute =
    DISPUTE_PATTERNS.test(text) &&
    !likelyFraudReport &&
    !likelyWrongFreezeComplaint &&
    callerOwnsSourceAccount &&
    noAttachmentsOrTx;
  const likelyOrdinaryQuestion =
    QUESTION_PATTERNS.test(text) &&
    !likelyFraudReport &&
    !likelyWrongFreezeComplaint &&
    !mentionsThirdPartyAccount &&
    callerOwnsSourceAccount &&
    noAttachmentsOrTx;

  return {
    allowed: callerOwnsSourceAccount,
    callerOwnsSourceAccount,
    transferExists,
    targetBankConnected,
    sufficientBalance,
    likelyCommercialDispute,
    likelyOrdinaryQuestion,
    likelyFraudReport,
    likelyWrongFreezeComplaint,
    reasons,
    uncertainties,
  };
}

export function shouldGateFreeze(decision: FraudDecision): {
  canFreeze: boolean;
  reason: string;
} {
  if (!decision.isTheft) {
    return { canFreeze: false, reason: 'Decision indicates this is not theft.' };
  }
  if (decision.confidence < FREEZE_CONFIDENCE_THRESHOLD) {
    return {
      canFreeze: false,
      reason: `Confidence ${decision.confidence.toFixed(2)} is below safety threshold ${FREEZE_CONFIDENCE_THRESHOLD}. Prefer asking/verifying over risking a wrong freeze.`,
    };
  }
  if (decision.stolenAmount <= 0) {
    return { canFreeze: false, reason: 'Stolen amount is zero or undetermined.' };
  }
  if (decision.suspectAccounts.length === 0) {
    return { canFreeze: false, reason: 'No target suspect account identified.' };
  }
  return { canFreeze: true, reason: 'Confidence and evidence gates passed.' };
}
