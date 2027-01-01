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
  fallbackModel?: string;
  maxConcurrency?: number;
  inputCostPerM?: number;
  outputCostPerM?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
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
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly model: string;
  private readonly fallbackModel: string;
  private readonly semaphore: Semaphore;
  private readonly inputCostPerM: number;
  private readonly outputCostPerM: number;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: LlmClientOptions) {
    this.apiKey = opts.apiKey;
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.model = opts.model;
    this.fallbackModel = opts.fallbackModel ?? '';
    this.semaphore = new Semaphore(opts.maxConcurrency ?? 6);
    this.inputCostPerM = opts.inputCostPerM ?? 0.14;
    this.outputCostPerM = opts.outputCostPerM ?? 0.28;
    this.timeoutMs = opts.timeoutMs ?? 45_000;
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

    const modelsToTry = [options.model ?? this.model];
    if (this.fallbackModel && this.fallbackModel !== modelsToTry[0]) {
      modelsToTry.push(this.fallbackModel);
    }

    const release = await this.semaphore.acquire();
    try {
      let lastError: unknown = null;

      for (const model of modelsToTry) {
        for (let attempt = 0; attempt < 3; attempt++) {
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
            const url = this.baseUrl.endsWith('/v1')
              ? `${this.baseUrl}/chat/completions`
              : `${this.baseUrl}/chat/completions`;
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
              if (attempt < 2) {
                await new Promise((r) => setTimeout(r, 400 * 2 ** attempt));
                continue;
              }
              break; // try fallback model
            }

            if (!res.ok) {
              const errText = await res.text().catch(() => '');
              throw new Error(`LLM HTTP ${res.status}: ${errText.slice(0, 400)}`);
            }

            const data = (await res.json()) as {
              model?: string;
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
            if (attempt < 2) {
              await new Promise((r) => setTimeout(r, 350 * 2 ** attempt));
              continue;
            }
          }
        }
      }

      throw lastError instanceof Error ? lastError : new Error(String(lastError));
    } finally {
      release();
    }
  }
}
