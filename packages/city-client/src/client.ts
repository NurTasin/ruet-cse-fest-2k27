import { CityApiError } from './errors.js';
import { TokenBucketRateLimiter, sleep } from './rateLimiter.js';
import type {
  AccountInfo,
  AccountTransfersResponse,
  ActionAcceptedResponse,
  ActionRequest,
  ActionStatusResponse,
  BankDocument,
  CloseCaseRequest,
  DocumentsPage,
  FreezeRecord,
  GetAccountTransfersParams,
  GetDocumentsParams,
  InboxResponse,
  OpenCaseResponse,
  RunState,
  TransferRecord,
} from './types.js';

export interface CityClientOptions {
  baseUrl: string;
  apiKey: string;
  requestsPerSecond?: number;
  maxRetries?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

interface RequestOptions {
  method?: 'GET' | 'POST';
  path: string;
  bucketKey: string;
  body?: unknown;
  headers?: Record<string, string>;
  rawResponse?: boolean;
  retryOnUnavailable?: boolean;
}

export class CityClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly limiter: TokenBucketRateLimiter;
  private readonly maxRetries: number;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: CityClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.apiKey = options.apiKey;
    this.limiter = new TokenBucketRateLimiter(options.requestsPerSecond ?? 9);
    this.maxRetries = options.maxRetries ?? 3;
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private buildUrl(path: string): string {
    if (path.startsWith('http://') || path.startsWith('https://')) {
      return path;
    }
    if (path.startsWith('/v1/')) {
      return `${this.baseUrl}${path}`;
    }
    const normalized = path.startsWith('/') ? path : `/${path}`;
    return `${this.baseUrl}/v1${normalized}`;
  }

  private async request<T>(opts: RequestOptions): Promise<T> {
    const method = opts.method ?? 'GET';
    const url = this.buildUrl(opts.path);
    const bodyStr = opts.body !== undefined ? JSON.stringify(opts.body) : undefined;

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      await this.limiter.acquire(opts.bucketKey);

      const headers: Record<string, string> = {
        Authorization: `Bearer ${this.apiKey}`,
        ...(opts.headers ?? {}),
      };
      if (bodyStr !== undefined) {
        headers['Content-Type'] = 'application/json';
        headers['Content-Length'] = String(Buffer.byteLength(bodyStr, 'utf8'));
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);

      let response: Response;
      try {
        response = await this.fetchImpl(url, {
          method,
          headers,
          body: bodyStr,
          signal: controller.signal,
        });
      } catch (err) {
        clearTimeout(timer);
        if (attempt < this.maxRetries && method === 'GET') {
          await sleep(250 * 2 ** attempt);
          continue;
        }
        throw new CityApiError(
          504,
          { error: 'BANK_TIMEOUT', message: err instanceof Error ? err.message : 'Network error' },
        );
      } finally {
        clearTimeout(timer);
      }

      if (response.ok) {
        if (opts.rawResponse) {
          const buf = Buffer.from(await response.arrayBuffer());
          return buf as unknown as T;
        }
        const text = await response.text();
        if (!text) return {} as T;
        return JSON.parse(text) as T;
      }

      let errorBody: unknown = null;
      const errText = await response.text();
      if (errText) {
        try {
          errorBody = JSON.parse(errText);
        } catch {
          errorBody = { message: errText };
        }
      }

      const apiError = new CityApiError(response.status, errorBody);

      // NEVER blindly retry 504 BANK_TIMEOUT — caller must reconcile first via LIST_REQUESTS
      if (apiError.isTimeout) {
        throw apiError;
      }

      if (apiError.isRateLimited && attempt < this.maxRetries) {
        const retryAfterHeader = response.headers.get('retry-after');
        const retryMs = retryAfterHeader
          ? Number(retryAfterHeader) * 1000
          : 350 * 2 ** attempt;
        await sleep(Number.isFinite(retryMs) && retryMs > 0 ? retryMs : 500);
        continue;
      }

      if (apiError.isUnavailable && opts.retryOnUnavailable !== false && attempt < this.maxRetries) {
        await sleep(400 * 2 ** attempt);
        continue;
      }

      throw apiError;
    }

    throw new CityApiError(500, { error: 'CITY_ERROR', message: 'Exhausted retries' });
  }

  // --- Documents (out of run or per run) ---

  async getDocuments(params: GetDocumentsParams = {}): Promise<DocumentsPage> {
    const qs = new URLSearchParams();
    if (params.limit !== undefined) qs.set('limit', String(params.limit));
    if (params.offset !== undefined) qs.set('offset', String(params.offset));
    if (params.issuer) qs.set('issuer', params.issuer);
    if (params.format) qs.set('format', params.format);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return this.request<DocumentsPage>({
      path: `/documents${suffix}`,
      bucketKey: 'docs',
    });
  }

  async getAllDocuments(params: Omit<GetDocumentsParams, 'offset'> = {}): Promise<BankDocument[]> {
    const limit = Math.min(params.limit ?? 50, 50);
    let offset = 0;
    const all: BankDocument[] = [];

    while (true) {
      const page = await this.getDocuments({ ...params, limit, offset });
      all.push(...page.documents);
      if (!page.next || page.documents.length === 0) break;
      offset += page.documents.length;
    }

    return all;
  }

  async getRunDocuments(runId: string, params: GetDocumentsParams = {}): Promise<DocumentsPage> {
    const qs = new URLSearchParams();
    if (params.limit !== undefined) qs.set('limit', String(params.limit));
    if (params.offset !== undefined) qs.set('offset', String(params.offset));
    if (params.issuer) qs.set('issuer', params.issuer);
    if (params.format) qs.set('format', params.format);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return this.request<DocumentsPage>({
      path: `/runs/${encodeURIComponent(runId)}/documents${suffix}`,
      bucketKey: `run:${runId}`,
    });
  }

  async getDocumentFile(docId: string): Promise<Buffer> {
    return this.request<Buffer>({
      path: `/documents/${encodeURIComponent(docId)}/file`,
      bucketKey: 'docs',
      rawResponse: true,
    });
  }

  async getRunFile(runId: string, fileId: string): Promise<Buffer> {
    return this.request<Buffer>({
      path: `/runs/${encodeURIComponent(runId)}/files/${encodeURIComponent(fileId)}`,
      bucketKey: `run:${runId}`,
      rawResponse: true,
    });
  }

  // --- Run lifecycle ---

  async connectBank(runId: string, bank: string, token: string): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>({
      method: 'POST',
      path: `/runs/${encodeURIComponent(runId)}/banks/${encodeURIComponent(bank)}/connect`,
      bucketKey: `run:${runId}`,
      body: { token },
    });
  }

  async getRun(runId: string): Promise<RunState> {
    return this.request<RunState>({
      path: `/runs/${encodeURIComponent(runId)}`,
      bucketKey: `run:${runId}`,
    });
  }

  async getInbox(runId: string, after = 0): Promise<InboxResponse> {
    return this.request<InboxResponse>({
      path: `/runs/${encodeURIComponent(runId)}/inbox?after=${encodeURIComponent(String(after))}`,
      bucketKey: `run:${runId}`,
    });
  }

  // --- Instant lookups ---

  async getTransfer(runId: string, ref: string): Promise<TransferRecord> {
    return this.request<TransferRecord>({
      path: `/runs/${encodeURIComponent(runId)}/transfers/${encodeURIComponent(ref)}`,
      bucketKey: `run:${runId}`,
    });
  }

  async getAccount(runId: string, accountId: string): Promise<AccountInfo> {
    return this.request<AccountInfo>({
      path: `/runs/${encodeURIComponent(runId)}/accounts/${encodeURIComponent(accountId)}`,
      bucketKey: `run:${runId}`,
    });
  }

  async getAccountTransfers(
    runId: string,
    accountId: string,
    params: GetAccountTransfersParams = {},
  ): Promise<AccountTransfersResponse> {
    const qs = new URLSearchParams();
    if (params.from) qs.set('from', params.from);
    if (params.to) qs.set('to', params.to);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return this.request<AccountTransfersResponse>({
      path: `/runs/${encodeURIComponent(runId)}/accounts/${encodeURIComponent(accountId)}/transfers${suffix}`,
      bucketKey: `run:${runId}`,
    });
  }

  // --- Messages & Cases ---

  async replyMessage(
    runId: string,
    messageId: string,
    message: string,
  ): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>({
      method: 'POST',
      path: `/runs/${encodeURIComponent(runId)}/messages/${encodeURIComponent(messageId)}/reply`,
      bucketKey: `run:${runId}`,
      body: { message },
    });
  }

  async openCase(runId: string, messageIds: string[]): Promise<OpenCaseResponse> {
    return this.request<OpenCaseResponse>({
      method: 'POST',
      path: `/runs/${encodeURIComponent(runId)}/cases`,
      bucketKey: `run:${runId}`,
      body: { message_ids: messageIds },
    });
  }

  async addCaseMessage(
    runId: string,
    caseId: string,
    messageId: string,
  ): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>({
      method: 'POST',
      path: `/runs/${encodeURIComponent(runId)}/cases/${encodeURIComponent(caseId)}/messages`,
      bucketKey: `run:${runId}`,
      body: { message_id: messageId },
    });
  }

  async submitAction(
    runId: string,
    caseId: string,
    action: ActionRequest,
    idempotencyKey?: string,
  ): Promise<ActionAcceptedResponse> {
    const headers: Record<string, string> = {};
    if (idempotencyKey) {
      headers['Idempotency-Key'] = idempotencyKey;
    }
    return this.request<ActionAcceptedResponse>({
      method: 'POST',
      path: `/runs/${encodeURIComponent(runId)}/cases/${encodeURIComponent(caseId)}/actions`,
      bucketKey: `run:${runId}`,
      body: action,
      headers,
      // On 503 BANK_UNAVAILABLE the request did not happen — safe to retry with same idempotency key
      retryOnUnavailable: true,
    });
  }

  async getAction(runId: string, actionId: string): Promise<ActionStatusResponse> {
    return this.request<ActionStatusResponse>({
      path: `/runs/${encodeURIComponent(runId)}/actions/${encodeURIComponent(actionId)}`,
      bucketKey: `run:${runId}`,
    });
  }

  async getFreeze(runId: string, freezeId: string): Promise<FreezeRecord> {
    return this.request<FreezeRecord>({
      path: `/runs/${encodeURIComponent(runId)}/freezes/${encodeURIComponent(freezeId)}`,
      bucketKey: `run:${runId}`,
    });
  }

  async closeCase(
    runId: string,
    caseId: string,
    body: CloseCaseRequest,
  ): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>({
      method: 'POST',
      path: `/runs/${encodeURIComponent(runId)}/cases/${encodeURIComponent(caseId)}/close`,
      bucketKey: `run:${runId}`,
      body,
    });
  }
}
