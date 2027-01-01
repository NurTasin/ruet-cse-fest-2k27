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

export interface LlmProviderConfig {
  name?: 'primary' | 'fallback' | string;
  apiKey: string;
  baseUrl: string;
  model: string;
  inputCostPerM?: number;
  outputCostPerM?: number;
}

interface ResolvedProvider {
  name: string;
  apiKey: string;
  baseUrl: string;
  model: string;
  inputCostPerM: number;
  outputCostPerM: number;
}

export class LlmError extends Error {
  readonly transient: boolean;

  constructor(message: string, transient: boolean) {
    super(message);
    this.name = 'LlmError';
    this.transient = transient;
  }
}

export interface LlmChatResult {
  content: string | null;
  toolCalls: ToolCall[];
  usage: LlmUsage;
  costUsd: number;
  model: string;
  finishReason: string | null;
  provider?: string;
}

export interface LlmClientOptions {
  apiKey: string;
  baseUrl: string;
  model: string;
  fallbackModel?: string;
  fallback?: Partial<LlmProviderConfig> | null;
  primaryRetryCount?: number;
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
  if (err instanceof LlmError) return err.transient;
  const msg = formatFetchError(err);
  if (/LLM HTTP (400|401|402|403|404)\b/i.test(msg)) return false;
  if (/LLM HTTP (429|5\d\d)\b/i.test(msg)) return true;
  return /fetch failed|AbortError|aborted|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|ENOTFOUND|UND_ERR_|socket hang up|timeout/i.test(
    msg,
  );
}

function isAbortError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return (
    err.name === 'AbortError' ||
    /AbortError|aborted|This operation was aborted/i.test(err.message)
  );
}

function extractHost(baseUrl: string): string {
  try {
    return new URL(baseUrl).host;
  } catch {
    return baseUrl;
  }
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
  private readonly providers: ResolvedProvider[];
  private readonly semaphore: Semaphore;
  private readonly inputCostPerM: number;
  private readonly outputCostPerM: number;
  private readonly primaryRetryCount: number;
  private readonly timeoutMs: number;
  private readonly retryDelaysMs: number[];
  private readonly fetchImpl: typeof fetch;

  constructor(opts: LlmClientOptions) {
    const primaryApiKey = (opts.apiKey ?? '').trim();
    const primaryBaseUrl = (opts.baseUrl ?? '').trim().replace(/\/+$/, '');
    const primaryModel = (opts.model ?? '').trim();
    this.inputCostPerM = opts.inputCostPerM ?? 0.14;
    this.outputCostPerM = opts.outputCostPerM ?? 0.28;
    this.primaryRetryCount = Math.max(0, opts.primaryRetryCount ?? 1);
    this.semaphore = new Semaphore(opts.maxConcurrency ?? 6);
    this.timeoutMs = opts.timeoutMs ?? 45_000;
    this.retryDelaysMs = opts.retryDelaysMs ?? [500, 1500, 3000, 6000];
    this.fetchImpl = opts.fetchImpl ?? fetch;

    this.providers = [];

    if (primaryApiKey && primaryBaseUrl && primaryModel) {
      this.providers.push({
        name: 'primary',
        apiKey: primaryApiKey,
        baseUrl: primaryBaseUrl,
        model: primaryModel,
        inputCostPerM: this.inputCostPerM,
        outputCostPerM: this.outputCostPerM,
      });
    }

    const fbApiKey = (opts.fallback?.apiKey ?? '').trim();
    const fbBaseUrl = (opts.fallback?.baseUrl ?? '').trim().replace(/\/+$/, '');
    const fbModel = (opts.fallback?.model ?? opts.fallbackModel ?? '').trim();
    const fbInputCostPerM = opts.fallback?.inputCostPerM ?? this.inputCostPerM;
    const fbOutputCostPerM = opts.fallback?.outputCostPerM ?? this.outputCostPerM;

    if (fbApiKey || fbBaseUrl || fbModel) {
      let resolvedKey = '';
      let resolvedBaseUrl = '';
      let resolvedModel = '';

      if (fbApiKey) {
        resolvedKey = fbApiKey;
        resolvedBaseUrl = fbBaseUrl || primaryBaseUrl;
        resolvedModel = fbModel || primaryModel;
      } else if (fbModel && (!fbBaseUrl || fbBaseUrl === primaryBaseUrl) && primaryApiKey) {
        resolvedKey = primaryApiKey;
        resolvedBaseUrl = primaryBaseUrl;
        resolvedModel = fbModel;
      } else if (fbBaseUrl && fbBaseUrl !== primaryBaseUrl && !fbApiKey) {
        console.warn(
          `[llm] Ignoring fallback provider at ${extractHost(fbBaseUrl)} because LLM_FALLBACK_API_KEY is empty (refusing to send primary API key to a different host).`,
        );
      }

      if (resolvedKey && resolvedBaseUrl && resolvedModel) {
        const isDuplicate = this.providers.some(
          (p) =>
            p.apiKey === resolvedKey &&
            p.baseUrl === resolvedBaseUrl &&
            p.model === resolvedModel,
        );
        if (!isDuplicate) {
          this.providers.push({
            name: 'fallback',
            apiKey: resolvedKey,
            baseUrl: resolvedBaseUrl,
            model: resolvedModel,
            inputCostPerM: fbInputCostPerM,
            outputCostPerM: fbOutputCostPerM,
          });
        }
      }
    }
  }

  get isConfigured(): boolean {
    return this.providers.length > 0;
  }

  get hasFallback(): boolean {
    return this.providers.length > 1;
  }

  get configuredProviders(): Array<{ name: string; model: string; baseUrl: string }> {
    return this.providers.map((p) => ({
      name: p.name,
      model: p.model,
      baseUrl: p.baseUrl,
    }));
  }

  estimateCost(
    promptTokens: number,
    completionTokens: number,
    inputCostPerM = this.inputCostPerM,
    outputCostPerM = this.outputCostPerM,
  ): number {
    const cost =
      (promptTokens / 1_000_000) * inputCostPerM +
      (completionTokens / 1_000_000) * outputCostPerM;
    return Math.round(cost * 1_000_000) / 1_000_000;
  }

  async chat(messages: ChatMessage[], options: ChatOptions = {}): Promise<LlmChatResult> {
    if (!this.isConfigured) {
      throw new Error('LLM_API_KEY is not configured');
    }

    const release = await this.semaphore.acquire();
    try {
      let lastError: unknown = null;
      const providerErrors: Array<{ name: string; model: string; error: unknown }> = [];
      const isSingleProvider = this.providers.length === 1;

      for (let providerIdx = 0; providerIdx < this.providers.length; providerIdx++) {
        const provider = this.providers[providerIdx];
        const hasNextProvider = providerIdx < this.providers.length - 1;
        const model = provider.name === 'primary' ? (options.model ?? provider.model) : provider.model;
        const maxAttempts = hasNextProvider
          ? Math.min(this.primaryRetryCount + 1, this.retryDelaysMs.length + 1)
          : this.retryDelaysMs.length + 1;
        const url = provider.baseUrl.endsWith('/chat/completions')
          ? provider.baseUrl
          : `${provider.baseUrl}/chat/completions`;

        let providerLastError: unknown = null;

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
                Authorization: `Bearer ${provider.apiKey}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify(payload),
              signal: controller.signal,
            });
            clearTimeout(timer);

            if (res.status === 429 || res.status >= 500) {
              const errText = await res.text().catch(() => '');
              providerLastError = new Error(`LLM HTTP ${res.status}: ${errText.slice(0, 300)}`);
              if (attempt < maxAttempts - 1) {
                await new Promise((r) => setTimeout(r, this.retryDelaysMs[attempt] ?? 1000));
                continue;
              }
              break;
            }

            if (!res.ok) {
              const errText = await res.text().catch(() => '');
              const err = new Error(`LLM HTTP ${res.status}: ${errText.slice(0, 400)}`);
              providerLastError = err;
              if (isSingleProvider) {
                throw err;
              }
              break;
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
            if (!choice?.message) {
              throw new Error('LLM returned empty choices/message');
            }

            const promptTokens = data.usage?.prompt_tokens ?? 0;
            const completionTokens = data.usage?.completion_tokens ?? 0;
            const totalTokens = data.usage?.total_tokens ?? promptTokens + completionTokens;

            return {
              content: choice.message.content ?? null,
              toolCalls: choice.message.tool_calls ?? [],
              usage: { promptTokens, completionTokens, totalTokens },
              costUsd: this.estimateCost(
                promptTokens,
                completionTokens,
                provider.inputCostPerM,
                provider.outputCostPerM,
              ),
              model: data.model ?? model,
              finishReason: choice.finish_reason ?? null,
              provider: provider.name,
            };
          } catch (err) {
            clearTimeout(timer);
            providerLastError = err;
            if (hasNextProvider && isAbortError(err)) {
              break;
            }
            if (!isTransientLlmError(err)) {
              if (isSingleProvider) {
                throw err instanceof Error ? err : new Error(formatFetchError(err));
              }
              break;
            }
            if (attempt < maxAttempts - 1) {
              await new Promise((r) => setTimeout(r, this.retryDelaysMs[attempt] ?? 1000));
              continue;
            }
          }
        }

        lastError = providerLastError;
        providerErrors.push({ name: provider.name, model, error: providerLastError });
        if (hasNextProvider) {
          const next = this.providers[providerIdx + 1];
          console.warn(
            `[llm] Provider "${provider.name}" (${model} @ ${extractHost(provider.baseUrl)}) failed: ${formatFetchError(providerLastError)}. Falling back to "${next.name}" (${next.model}).`,
          );
        }
      }

      if (isSingleProvider) {
        throw new Error(formatFetchError(lastError));
      }
      const anyTransient = providerErrors.some((e) => isTransientLlmError(e.error));
      const summary = providerErrors
        .map((e) => `${e.name} (${e.model}): ${formatFetchError(e.error)}`)
        .join('; ');
      throw new LlmError(`All LLM providers failed — ${summary}`, anyTransient);
    } finally {
      release();
    }
  }
}
