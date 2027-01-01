import crypto from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { EventStore } from './eventStore.js';
import type { IncomingEvent } from './types.js';
import type { EventWorker } from './worker.js';

export interface IntakeOptions {
  cityKey: string;
  eventStore: EventStore;
  worker: EventWorker;
}

export function verifyBearerKey(header: string | undefined, expectedKey: string): boolean {
  if (!expectedKey) {
    // Fail closed in production; allow unauthenticated local dev/tests when CITY_KEY unset
    return process.env.NODE_ENV !== 'production';
  }
  if (!header || !header.startsWith('Bearer ')) return false;
  const provided = header.slice('Bearer '.length).trim();
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expectedKey, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

const KNOWN_KINDS = new Set([
  'BANK_JOINED',
  'RUN_STARTED',
  'MESSAGE',
  'ACTION_RESULT',
  'CALLER_UPDATE',
  'TRANSFER_SEEN',
  'FREEZE_LAPSED',
  'RULE_CHANGE',
  'RUN_ENDED',
  'CONNECTION_CHECK',
]);

export function registerIntakeRoutes(fastify: FastifyInstance, opts: IntakeOptions): void {
  fastify.post('/events', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!verifyBearerKey(request.headers.authorization, opts.cityKey)) {
      return reply.code(401).send({ error: 'WRONG_KEY', message: 'Invalid or missing Bearer key' });
    }

    const body = request.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return reply.code(400).send({ error: 'INVALID_BODY', message: 'Event body must be a JSON object' });
    }

    const event = body as Partial<IncomingEvent>;
    if (typeof event.kind !== 'string' || typeof event.run_id !== 'string' || typeof event.n !== 'number') {
      // Unknown/malformed event shape still logs & returns 200 to avoid endless retries
      request.log.warn({ kind: event.kind, run_id: event.run_id }, 'Received malformed event envelope');
      return reply.code(200).send({ ok: true, ignored: true });
    }

    // CONNECTION_CHECK always uses run_id='R-0', n=0 — never reject repeats
    if (event.kind === 'CONNECTION_CHECK') {
      return reply.code(200).send({ ok: true, kind: 'CONNECTION_CHECK' });
    }

    const normalized = event as IncomingEvent;
    const { inserted } = opts.eventStore.insertEvent(normalized);

    if (!KNOWN_KINDS.has(normalized.kind)) {
      request.log.info({ kind: normalized.kind, run_id: normalized.run_id, n: normalized.n }, 'Unknown event kind accepted');
    }

    // Return 200 IMMEDIATELY before any LLM or City API work
    if (inserted) {
      setImmediate(() => opts.worker.kick());
    }

    return reply.code(200).send({ ok: true, duplicate: !inserted });
  });
}
