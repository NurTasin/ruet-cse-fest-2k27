export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | Array<Record<string, unknown>> | null;
  name?: string;
  tool_call_id?: string;
  tool_calls?: ToolCall[];
}

export interface ToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface ToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

export interface LlmUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface LlmChatResult {
  content: string | null;
  toolCalls: ToolCall[];
  usage: LlmUsage;
  costUsd: number;
  model: string;
  finishReason: string | null;
}

export interface LlmClientOptions {
  apiKey: string;
  baseUrl: string;
  model: string;
  maxConcurrency?: number;
  inputCostPerM?: number;
  outputCostPerM?: number;
  timeoutMs?: number;
  retryDelaysMs?: number[];
  fetchImpl?: typeof fetch;
}

export function formatFetchError(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const cause = (err as { cause?: { code?: string; message?: string } }).cause;
  if (cause && (cause.code || cause.message)) {
    const detail = [cause.code, cause.message].filter(Boolean).join(': ');
    return `${err.message} (${detail})`;
  }
  return err.message;
}

export function isTransientLlmError(err: unknown): boolean {
  const msg = formatFetchError(err);
  if (/LLM HTTP (400|401|402|403|404)\b/i.test(msg)) return false;
  if (/LLM HTTP (429|5\d\d)\b/i.test(msg)) return true;
  return /fetch failed|AbortError|aborted|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|ENOTFOUND|UND_ERR_|socket hang up|timeout/i.test(
    msg,
  );
}

export interface ChatOptions {
  tools?: ToolDefinition[];
  toolChoice?: 'auto' | 'none' | 'required';
  jsonMode?: boolean;
  temperature?: number;
  model?: string;
  maxTokens?: number;
}

class Semaphore {
  private active = 0;
  private queue: Array<() => void> = [];

  constructor(private readonly max: number) {}

  async acquire(): Promise<() => void> {
    if (this.active < this.max) {
      this.active += 1;
      return () => this.release();
    }
    return new Promise((resolve) => {
      this.queue.push(() => {
        this.active += 1;
        resolve(() => this.release());
      });
    });
  }

  private release(): void {
    this.active = Math.max(0, this.active - 1);
    const next = this.queue.shift();
    if (next) next();
  }
}

export class LlmClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly semaphore: Semaphore;
  private readonly inputCostPerM: number;
  private readonly outputCostPerM: number;
  private readonly timeoutMs: number;
  private readonly retryDelaysMs: number[];
  private readonly fetchImpl: typeof fetch;

  constructor(opts: LlmClientOptions) {
    this.apiKey = (opts.apiKey ?? '').trim();
    this.baseUrl = (opts.baseUrl ?? '').trim().replace(/\/+$/, '');
    this.model = (opts.model ?? '').trim();
    this.semaphore = new Semaphore(opts.maxConcurrency ?? 6);
    this.inputCostPerM = opts.inputCostPerM ?? 0.14;
    this.outputCostPerM = opts.outputCostPerM ?? 0.28;
    this.timeoutMs = opts.timeoutMs ?? 45_000;
    this.retryDelaysMs = opts.retryDelaysMs ?? [500, 1500, 3000, 6000];
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  get isConfigured(): boolean {
    return Boolean(this.apiKey && this.apiKey.trim().length > 0);
  }

  estimateCost(promptTokens: number, completionTokens: number): number {
    const cost =
      (promptTokens / 1_000_000) * this.inputCostPerM +
      (completionTokens / 1_000_000) * this.outputCostPerM;
    return Math.round(cost * 1_000_000) / 1_000_000;
  }

  async chat(messages: ChatMessage[], options: ChatOptions = {}): Promise<LlmChatResult> {
    if (!this.isConfigured) {
      throw new Error('LLM_API_KEY is not configured');
    }

    const model = options.model ?? this.model;
    const url = this.baseUrl.endsWith('/chat/completions')
      ? this.baseUrl
      : `${this.baseUrl}/chat/completions`;

    const release = await this.semaphore.acquire();
    try {
      let lastError: unknown = null;
      const maxAttempts = this.retryDelaysMs.length + 1;

      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        const payload: Record<string, unknown> = {
          model,
          messages,
          temperature: options.temperature ?? 0.1,
        };
        if (options.maxTokens) payload.max_tokens = options.maxTokens;
        if (options.jsonMode) payload.response_format = { type: 'json_object' };
        if (options.tools && options.tools.length > 0) {
          payload.tools = options.tools;
          payload.tool_choice = options.toolChoice ?? 'auto';
        }

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), this.timeoutMs);

        try {
          const res = await this.fetchImpl(url, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${this.apiKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(payload),
            signal: controller.signal,
          });
          clearTimeout(timer);

          if (res.status === 429 || res.status >= 500) {
            const errText = await res.text().catch(() => '');
            lastError = new Error(`LLM HTTP ${res.status}: ${errText.slice(0, 300)}`);
            if (attempt < maxAttempts - 1) {
              await new Promise((r) => setTimeout(r, this.retryDelaysMs[attempt] ?? 1000));
              continue;
            }
            break;
          }

          if (!res.ok) {
            const errText = await res.text().catch(() => '');
            throw new Error(`LLM HTTP ${res.status}: ${errText.slice(0, 400)}`);
          }

          let data: {
            model?: string;
            error?: { message?: string; code?: string | number } | string;
            choices?: Array<{
              finish_reason?: string | null;
              message?: {
                content?: string | null;
                tool_calls?: ToolCall[];
              };
            }>;
            usage?: {
              prompt_tokens?: number;
              completion_tokens?: number;
              total_tokens?: number;
            };
          };
          try {
            data = (await res.json()) as typeof data;
          } catch (parseErr) {
            throw new Error(`LLM invalid JSON response: ${formatFetchError(parseErr)}`);
          }

          if (data.error) {
            const errMsg =
              typeof data.error === 'string'
                ? data.error
                : data.error.message || JSON.stringify(data.error);
            throw new Error(`LLM provider error: ${errMsg.slice(0, 300)}`);
          }

          const choice = data.choices?.[0];
          const promptTokens = data.usage?.prompt_tokens ?? 0;
          const completionTokens = data.usage?.completion_tokens ?? 0;
          const totalTokens = data.usage?.total_tokens ?? promptTokens + completionTokens;

          return {
            content: choice?.message?.content ?? null,
            toolCalls: choice?.message?.tool_calls ?? [],
            usage: { promptTokens, completionTokens, totalTokens },
            costUsd: this.estimateCost(promptTokens, completionTokens),
            model: data.model ?? model,
            finishReason: choice?.finish_reason ?? null,
          };
        } catch (err) {
          clearTimeout(timer);
          lastError = err;
          if (!isTransientLlmError(err)) {
            throw err instanceof Error ? err : new Error(formatFetchError(err));
          }
          if (attempt < maxAttempts - 1) {
            await new Promise((r) => setTimeout(r, this.retryDelaysMs[attempt] ?? 1000));
            continue;
          }
        }
      }

      throw new Error(formatFetchError(lastError));
    } finally {
      release();
    }
  }
}
