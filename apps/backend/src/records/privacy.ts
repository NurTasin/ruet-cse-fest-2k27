/**
 * Optional Task #4: Private logs
 * Masks Bangladeshi / Byte City phone numbers before writing logs, case_steps, or replies.
 * Matches patterns like:
 *  - 01XXX-130417 / 01XXX130417 / 017**-123456
 *  - +8801712345678 / 8801712345678 / +880 1712 345678
 *  - 01712-345678 / 01712345678 / 01712-345-678 / 0171-2345678
 *  - Bangla digits: ০১৭১২-৩৪৫৬৭৮ / ০১৭১২৩৪৫৬৭৮ / +৮৮০১৭১২৩৪৫৬৭৮
 * Requires leading 0/০ or 880/৮৮০ prefix so TX-1712345678 and 10-digit Unix epochs stay intact.
 */
const PHONE_PATTERNS: RegExp[] = [
  /(?<![\dA-Za-z])(?:\+?880[\s-]?|\+?88[\s-]?|0)1[Xx0-9*]{3}[\s-]?[0-9*]{6}(?![\d])/g,
  /(?<![\dA-Za-z])(?:\+?880[\s-]?|\+?88[\s-]?|0)1[3-9][0-9]{2}[\s-]?[0-9]{3}[\s-]?[0-9]{3}(?![\d])/g,
  /(?<![\dA-Za-z])(?:\+?880[\s-]?|\+?88[\s-]?|0)1[3-9][0-9][\s-]?[0-9]{3}[\s-]?[0-9]{4}(?![\d])/g,
  /(?<![\d০-৯A-Za-z])(?:\+?৮৮০[\s-]?|\+?৮৮[\s-]?|০)১[৩-৯][০-৯]{2}[\s-]?[০-৯]{3}[\s-]?[০-৯]{3}(?![\d০-৯])/g,
  /(?<![\d০-৯A-Za-z])(?:\+?৮৮০[\s-]?|\+?৮৮[\s-]?|০)১[৩-৯][০-৯][\s-]?[০-৯]{3}[\s-]?[০-৯]{4}(?![\d০-৯])/g,
];

const PHONE_FIELD_NAMES = new Set([
  'phone',
  'phone_number',
  'mobile',
  'contact_phone',
  'registered_phone',
]);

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
      if (PHONE_FIELD_NAMES.has(k.toLowerCase()) && typeof v === 'string' && v.trim().length > 0) {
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
