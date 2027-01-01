export type BankId = 'BCB' | 'DOEL' | 'NEON' | 'OHB' | 'SKY' | (string & {});

export type EventKind =
  | 'BANK_JOINED'
  | 'RUN_STARTED'
  | 'MESSAGE'
  | 'ACTION_RESULT'
  | 'CALLER_UPDATE'
  | 'TRANSFER_SEEN'
  | 'FREEZE_LAPSED'
  | 'RULE_CHANGE'
  | 'RUN_ENDED'
  | 'CONNECTION_CHECK';

export interface BaseCityEvent {
  run_id: string;
  n: number;
  kind: string;
  at: string;
}

export interface Attachment {
  id: string;
  name: string;
  content_type: string;
  url: string;
}

export interface CustomerInfo {
  id: string;
  name: string;
  accounts: string[];
}

export interface BankJoinedEvent extends BaseCityEvent {
  kind: 'BANK_JOINED';
  bank: BankId;
  name: string;
  token: string;
}

export interface RunStartedEvent extends BaseCityEvent {
  kind: 'RUN_STARTED';
  starts_at: string;
  ends_at: string;
  seconds_per_minute: number;
}

export interface MessageEvent extends BaseCityEvent {
  kind: 'MESSAGE';
  id: string;
  bank: BankId;
  customer: CustomerInfo;
  text: string;
  transfer_ref: string | null;
  attachments: Attachment[];
}

export interface ActionResultEvent extends BaseCityEvent {
  kind: 'ACTION_RESULT';
  action_id: string;
  result: ActionResult;
}

export interface CallerUpdateEvent extends BaseCityEvent {
  kind: 'CALLER_UPDATE';
  message_id: string;
  info: AskCallerInfo;
  evidence_id: string;
  text: string;
  attachments: Attachment[];
}

export interface TransferRecord {
  ref: string;
  at: string;
  amount: number;
  memo: string;
  from_account: string;
  from_bank: BankId;
  to_account: string;
  to_bank: BankId;
}

export interface TransferSeenEvent extends BaseCityEvent {
  kind: 'TRANSFER_SEEN';
  action_id: string;
  account_id: string;
  transfer: TransferRecord;
}

export interface FreezeLapsedEvent extends BaseCityEvent {
  kind: 'FREEZE_LAPSED';
  freeze_id: string;
  account_id: string;
  amount: number;
}

export interface BankDocument {
  id: string;
  issuer: string;
  title: string;
  issued: string;
  effective: string;
  replaces: string | null;
  withdrawn_at?: string | null;
  body: string | null;
  attachment: Attachment | null;
}

export interface RuleChangeEvent extends BaseCityEvent {
  kind: 'RULE_CHANGE';
  bank: BankId;
  withdrawn: string | null;
  document: BankDocument;
  freezes_under_review: string[];
}

export interface RunEndedEvent extends BaseCityEvent {
  kind: 'RUN_ENDED';
}

export interface ConnectionCheckEvent extends BaseCityEvent {
  kind: 'CONNECTION_CHECK';
}

export interface UnknownCityEvent extends BaseCityEvent {
  [key: string]: unknown;
}

export type CityEvent =
  | BankJoinedEvent
  | RunStartedEvent
  | MessageEvent
  | ActionResultEvent
  | CallerUpdateEvent
  | TransferSeenEvent
  | FreezeLapsedEvent
  | RuleChangeEvent
  | RunEndedEvent
  | ConnectionCheckEvent;

export interface MonthlySummary {
  month: string;
  in: number;
  out: number;
  count: number;
}

export type FreezeStatus = 'STARTING' | 'ACTIVE' | 'UNDER_REVIEW' | 'LAPSED' | 'RELEASED';
export type FreezeKind = 'TEMPORARY' | 'PERMANENT';

export type FreezeRejectReason =
  | 'BASIS_INVALID'
  | 'EVIDENCE_MISSING'
  | 'POLICE_REPORT_REQUIRED'
  | 'OVER_LIMIT'
  | 'WRONG_CHANNEL'
  | 'DUPLICATE_REQUEST'
  | 'INSUFFICIENT_BALANCE'
  | 'FREEZE_ENDED'
  | (string & {});

export interface FreezeRecord {
  freeze_id: string;
  account_id: string;
  bank?: BankId;
  amount: number;
  kind: FreezeKind;
  status: FreezeStatus;
  basis?: string;
  evidence?: string[];
  created_at?: string;
  expires_at?: string | null;
  renewed?: boolean;
}

export interface FullAccountInfo {
  account_id: string;
  bank: BankId;
  view: 'FULL';
  type: string;
  opened: string;
  monthly: MonthlySummary[];
  customer_id: string;
  owner: string;
  phone: string;
  sim_changed: string | null;
  balance: number;
  freezes: FreezeRecord[];
}

export interface LimitedAccountInfo {
  account_id: string;
  bank: BankId;
  view: 'LIMITED';
  type: string;
  opened: string;
  monthly: MonthlySummary[];
  own_freezes?: FreezeRecord[];
  freezes?: FreezeRecord[];
}

export type AccountInfo = FullAccountInfo | LimitedAccountInfo;

export interface AccountTransferItem {
  ref: string;
  at: string;
  dir: 'IN' | 'OUT';
  amount: number;
  other_bank?: BankId;
  other?: string;
  memo?: string;
  dealt_before?: boolean;
}

export interface AccountTransfersResponse {
  account_id: string;
  transfers: AccountTransferItem[];
}

export type AskCallerInfo =
  | 'TRANSACTION_ID'
  | 'AMOUNT_AND_TIME'
  | 'RECIPIENT'
  | 'PAYMENT_PROOF'
  | 'ONE_TIME_CODE'
  | 'RECENT_ACTIVITY'
  | 'POLICE_REPORT'
  | 'HOW_IT_HAPPENED'
  | 'SOURCE_OF_MONEY';

export const ASK_CALLER_VALUES: readonly AskCallerInfo[] = [
  'TRANSACTION_ID',
  'AMOUNT_AND_TIME',
  'RECIPIENT',
  'PAYMENT_PROOF',
  'ONE_TIME_CODE',
  'RECENT_ACTIVITY',
  'POLICE_REPORT',
  'HOW_IT_HAPPENED',
  'SOURCE_OF_MONEY',
] as const;

export interface WatchAccountAction {
  type: 'WATCH_ACCOUNT';
  account_id: string;
  minutes: number;
}

export interface AskCallerAction {
  type: 'ASK_CALLER';
  info: AskCallerInfo;
  message_id?: string;
}

export interface SendCodeAction {
  type: 'SEND_CODE';
  account_id: string;
}

export interface RequestFreezeAction {
  type: 'REQUEST_FREEZE';
  account_id: string;
  amount: number;
  basis: string;
  evidence: string[];
  channel?: 'NIGHT' | (string & {});
}

export interface ConfirmFreezeAction {
  type: 'CONFIRM_FREEZE';
  freeze_id: string;
  basis: string;
  evidence: string[];
}

export interface ReleaseFreezeAction {
  type: 'RELEASE_FREEZE';
  freeze_id: string;
  reason: string;
  evidence: string[];
}

export interface EscalateAction {
  type: 'ESCALATE';
  account_id: string;
  amount: number;
  evidence: string[];
}

export interface ListRequestsAction {
  type: 'LIST_REQUESTS';
}

export type ActionRequest =
  | WatchAccountAction
  | AskCallerAction
  | SendCodeAction
  | RequestFreezeAction
  | ConfirmFreezeAction
  | ReleaseFreezeAction
  | EscalateAction
  | ListRequestsAction;

export type ActionType = ActionRequest['type'];

export interface ActionAcceptedResponse {
  action_id: string;
  ready_at: string;
}

export interface WatchAccountResult {
  account_id: string;
  ends_at: string;
}

export interface AskCallerResult {
  status: 'AVAILABLE' | 'LATER' | 'NONE';
  evidence_id?: string | null;
  text?: string | null;
  attachments?: Attachment[];
}

export interface SendCodeResult {
  phone: string;
  code: string;
}

export interface FreezeActionAccepted {
  status: 'ACCEPTED';
  freeze_id: string;
  kind?: FreezeKind;
  renewed?: boolean;
}

export interface FreezeActionRejected {
  status: 'REJECTED';
  reason: FreezeRejectReason;
  message?: string;
}

export interface EscalateApproved {
  status: 'APPROVED';
  evidence_id: string;
  account_id: string;
  amount: number;
}

export interface EscalateRefused {
  status: 'REFUSED';
  reason: string;
}

export interface ListedRequestItem {
  sent_at: string;
  account_id: string;
  amount: number;
  basis: string;
  status: string;
  freeze_id?: string;
  reason?: string;
}

export interface ListRequestsResult {
  requests: ListedRequestItem[];
}

export type ActionResult =
  | WatchAccountResult
  | AskCallerResult
  | SendCodeResult
  | FreezeActionAccepted
  | FreezeActionRejected
  | EscalateApproved
  | EscalateRefused
  | ListRequestsResult
  | Record<string, unknown>;

export interface ActionStatusResponse {
  action_id: string;
  case_id?: string;
  type: ActionType;
  started_at?: string;
  ready_at: string;
  result: ActionResult | null;
}

export type CaseOutcome =
  | 'RECOVERED'
  | 'PARTIAL'
  | 'LOST'
  | 'REJECTED'
  | 'DUPLICATE'
  | 'RELEASED'
  | 'RELEASE_REFUSED';

export interface CloseCaseRequest {
  outcome: CaseOutcome;
  message_to_caller: string;
  report_to_bank: string;
  evidence: string[];
}

export interface OpenCaseResponse {
  case_id: string;
}

export interface DocumentsPage {
  documents: BankDocument[];
  total: number;
  limit: number;
  offset: number;
  next: string | null;
}

export interface RunState {
  run_id: string;
  status: 'JOINING' | 'RUNNING' | 'ENDED' | string;
  city_time?: string;
  starts_at?: string;
  ends_at?: string;
  seconds_per_minute?: number;
  messages?: unknown[];
  cases?: unknown[];
}

export interface InboxResponse {
  events: CityEvent[];
  [key: string]: unknown;
}

export interface CityErrorBody {
  error: string;
  message: string;
  field?: string;
  expected?: string;
}

export interface GetDocumentsParams {
  limit?: number;
  offset?: number;
  issuer?: string;
  format?: 'PDF' | 'TEXT';
}

export interface GetAccountTransfersParams {
  from?: string;
  to?: string;
}
