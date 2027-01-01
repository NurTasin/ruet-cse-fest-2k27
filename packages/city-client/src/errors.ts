import type { CityErrorBody } from './types.js';

export class CityApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly field?: string;
  public readonly expected?: string;
  public readonly body: unknown;

  constructor(status: number, body: Partial<CityErrorBody> | unknown, fallbackMessage?: string) {
    const errObj =
      body && typeof body === 'object' ? (body as Partial<CityErrorBody>) : undefined;
    const code = errObj?.error ?? `HTTP_${status}`;
    const message = errObj?.message ?? fallbackMessage ?? `City API error ${status} (${code})`;
    super(message);
    this.name = 'CityApiError';
    this.status = status;
    this.code = code;
    this.field = errObj?.field;
    this.expected = errObj?.expected;
    this.body = body;
  }

  get isTimeout(): boolean {
    return this.status === 504 || this.code === 'BANK_TIMEOUT';
  }

  get isUnavailable(): boolean {
    return this.status === 503 || this.code === 'BANK_UNAVAILABLE';
  }

  get isRateLimited(): boolean {
    return this.status === 429 || this.code === 'SLOW_DOWN';
  }

  get isKeyReused(): boolean {
    return this.status === 409 && this.code === 'KEY_REUSED';
  }
}
