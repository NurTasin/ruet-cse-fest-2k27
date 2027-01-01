import type { BaseCityEvent, CityEvent } from '@golden-hour/city-client';

export type StoredEventStatus = 'new' | 'processing' | 'done' | 'ignored';

export interface StoredEventRow {
  id: number;
  dedup_key: string;
  run_id: string;
  n: number;
  kind: string;
  payload_json: string;
  received_at: string;
  status: StoredEventStatus;
  ignore_reason: string | null;
  attempts: number;
  updated_at: string;
}

export type IncomingEvent = CityEvent | (BaseCityEvent & Record<string, unknown>);

export type EventHandler = (event: IncomingEvent, stored: StoredEventRow) => Promise<{ ignored?: boolean; reason?: string } | void>;
