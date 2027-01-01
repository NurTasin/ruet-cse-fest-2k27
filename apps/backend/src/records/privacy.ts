/**
 * Optional Task #4: Private logs
 * Masks Bangladeshi / Byte City phone numbers before writing logs, case_steps, or replies.
 * Matches patterns like:
 *  - 01XXX-130417
 *  - +8801712345678 / 8801712345678
 *  - 01712-345678 / 01712345678
 */
const PHONE_PATTERNS: RegExp[] = [
  /(?<!\d)01[Xx0-9]{3}[\s-][0-9]{6}(?!\d)/g,
  /(?<![\d+])(?:\+?880[\s-]?|\+?88[\s-]?)?0?1[3-9][0-9]{2}[\s-]?[0-9]{6}(?!\d)/g,
  /(?<![\d+])(?:\+?880[\s-]?|\+?88[\s-]?)?0?1[3-9][0-9]{8}(?!\d)/g,
];

export function maskPhoneNumbers(input: string): string {
  let result = input;
  for (const pattern of PHONE_PATTERNS) {
    result = result.replace(pattern, '[REDACTED_PHONE]');
  }
  return result;
}

export function maskDeep<T>(value: T): T {
  if (typeof value === 'string') {
    return maskPhoneNumbers(value) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => maskDeep(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k.toLowerCase() === 'phone' && typeof v === 'string') {
        out[k] = '[REDACTED_PHONE]';
      } else {
        out[k] = maskDeep(v);
      }
    }
    return out as T;
  }
  return value;
}

export function safeMaskedJson(value: unknown): string {
  if (value === undefined || value === null) return 'null';
  try {
    return JSON.stringify(maskDeep(value));
  } catch {
    return JSON.stringify(maskPhoneNumbers(String(value)));
  }
}
