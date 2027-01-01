import crypto from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AppDatabase } from '../db/database.js';
import { hashPassword, verifyPassword } from '../db/seed.js';

export const SESSION_COOKIE_NAME = 'gh_session';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

export interface AuthenticatedUser {
  id: number;
  email: string;
  bank_id: string | null;
  role: 'ADMIN' | 'BANK';
  approved_at: string | null;
  suspended: number;
}

export function getSessionUser(db: AppDatabase, request: FastifyRequest): AuthenticatedUser | null {
  const token = request.cookies?.[SESSION_COOKIE_NAME];
  if (!token) return null;

  const row = db
    .prepare(
      `SELECT u.id, u.email, u.bank_id, u.role, u.approved_at, u.suspended, s.expires_at
       FROM sessions s
       JOIN portal_users u ON u.id = s.user_id
       WHERE s.token = ?`,
    )
    .get(token) as (AuthenticatedUser & { expires_at: string }) | undefined;

  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare(`DELETE FROM sessions WHERE token = ?`).run(token);
    return null;
  }

  return {
    id: row.id,
    email: row.email,
    bank_id: row.bank_id,
    role: row.role,
    approved_at: row.approved_at,
    suspended: row.suspended,
  };
}

export interface CookieOptions {
  sameSite?: 'lax' | 'none' | 'strict';
  secure?: boolean;
}

function createSession(
  db: AppDatabase,
  reply: FastifyReply,
  userId: number,
  cookieOpts: CookieOptions = {},
): string {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  db.prepare(`INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)`).run(
    token,
    userId,
    expiresAt,
  );
  reply.setCookie(SESSION_COOKIE_NAME, token, {
    path: '/',
    httpOnly: true,
    sameSite: cookieOpts.sameSite ?? 'lax',
    secure: cookieOpts.secure ?? false,
    expires: new Date(expiresAt),
  });
  return token;
}

export function requireAdmin(db: AppDatabase) {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<AuthenticatedUser | void> => {
    const user = getSessionUser(db, request);
    if (!user) {
      return reply.code(401).send({ error: 'UNAUTHENTICATED', message: 'Sign in required' });
    }
    if (user.role !== 'ADMIN') {
      return reply.code(403).send({ error: 'FORBIDDEN', message: 'Admin access required' });
    }
    (request as FastifyRequest & { portalUser?: AuthenticatedUser }).portalUser = user;
    return user;
  };
}

export function requireApprovedBank(db: AppDatabase) {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<AuthenticatedUser | void> => {
    const user = getSessionUser(db, request);
    if (!user) {
      return reply.code(401).send({ error: 'UNAUTHENTICATED', message: 'Sign in required' });
    }
    if (user.role !== 'BANK' || !user.bank_id) {
      return reply.code(403).send({ error: 'FORBIDDEN', message: 'Bank officer account required' });
    }
    if (user.suspended) {
      return reply.code(403).send({ error: 'ACCOUNT_SUSPENDED', message: 'Your account has been suspended' });
    }
    if (!user.approved_at) {
      return reply.code(403).send({ error: 'PENDING_APPROVAL', message: 'Waiting for admin approval' });
    }

    const bank = db
      .prepare(`SELECT approved, suspended FROM banks WHERE bank_id = ?`)
      .get(user.bank_id) as { approved: number; suspended: number } | undefined;

    if (!bank || bank.suspended) {
      return reply.code(403).send({ error: 'BANK_SUSPENDED', message: `Bank ${user.bank_id} portal access is suspended` });
    }
    if (!bank.approved) {
      return reply.code(403).send({ error: 'BANK_PENDING_APPROVAL', message: `Bank ${user.bank_id} is pending admin approval` });
    }

    (request as FastifyRequest & { portalUser?: AuthenticatedUser }).portalUser = user;
    return user;
  };
}

const AUTH_RATE_WINDOW_MS = 60_000;
const AUTH_RATE_MAX = 30;
const authAttemptsByIp = new Map<string, number[]>();

function checkAuthRateLimit(request: FastifyRequest, reply: FastifyReply): boolean {
  if (process.env.NODE_ENV === 'test') return true;
  const ip = request.ip || 'unknown';
  const now = Date.now();
  if (authAttemptsByIp.size > 500) {
    for (const [key, tsList] of authAttemptsByIp.entries()) {
      const kept = tsList.filter((t) => now - t < AUTH_RATE_WINDOW_MS);
      if (kept.length === 0) authAttemptsByIp.delete(key);
      else authAttemptsByIp.set(key, kept);
    }
  }
  const recent = (authAttemptsByIp.get(ip) ?? []).filter((t) => now - t < AUTH_RATE_WINDOW_MS);
  if (recent.length >= AUTH_RATE_MAX) {
    void reply.code(429).send({
      error: 'RATE_LIMITED',
      message: 'Too many authentication attempts. Please wait a minute and try again.',
    });
    return false;
  }
  recent.push(now);
  authAttemptsByIp.set(ip, recent);
  return true;
}

export function registerAuthRoutes(
  fastify: FastifyInstance,
  db: AppDatabase,
  cookieOpts: CookieOptions = {},
): void {
  fastify.post('/api/auth/admin/login', async (request, reply) => {
    if (!checkAuthRateLimit(request, reply)) return;
    const body = (request.body ?? {}) as { email?: string; password?: string };
    const email = (body.email ?? '').trim().toLowerCase();
    const password = body.password ?? '';

    const user = db
      .prepare(`SELECT * FROM portal_users WHERE email = ? AND role = 'ADMIN'`)
      .get(email) as (AuthenticatedUser & { pw_hash: string }) | undefined;

    if (!user || !verifyPassword(password, user.pw_hash)) {
      return reply.code(401).send({ error: 'INVALID_CREDENTIALS', message: 'Invalid admin email or password' });
    }

    createSession(db, reply, user.id, cookieOpts);
    return reply.send({
      user: { id: user.id, email: user.email, role: user.role, bank_id: null },
    });
  });

  fastify.post('/api/auth/banks/register', async (request, reply) => {
    if (!checkAuthRateLimit(request, reply)) return;
    const body = (request.body ?? {}) as { email?: string; password?: string; bank_id?: string };
    const email = (body.email ?? '').trim().toLowerCase();
    const password = body.password ?? '';
    const bankId = (body.bank_id ?? '').trim().toUpperCase();

    if (!email || !email.includes('@')) {
      return reply.code(400).send({ error: 'INVALID_EMAIL', message: 'Valid email is required' });
    }
    if (password.length < 6) {
      return reply.code(400).send({ error: 'WEAK_PASSWORD', message: 'Password must be at least 6 characters' });
    }
    const bank = db.prepare(`SELECT bank_id FROM banks WHERE bank_id = ?`).get(bankId);
    if (!bank) {
      return reply.code(400).send({ error: 'INVALID_BANK', message: 'Unknown bank id. Choose BCB, DOEL, NEON, OHB, or SKY.' });
    }

    const existing = db.prepare(`SELECT id FROM portal_users WHERE email = ?`).get(email);
    if (existing) {
      return reply.code(409).send({ error: 'EMAIL_EXISTS', message: 'An account with this email already exists' });
    }

    const now = new Date().toISOString();
    const info = db
      .prepare(
        `INSERT INTO portal_users (email, bank_id, role, approved_at, suspended, pw_hash, created_at)
         VALUES (?, ?, 'BANK', NULL, 0, ?, ?)`,
      )
      .run(email, bankId, hashPassword(password), now);

    return reply.code(201).send({
      id: Number(info.lastInsertRowid),
      email,
      bank_id: bankId,
      status: 'PENDING_APPROVAL',
      message: 'Account created. Waiting for admin approval.',
    });
  });

  fastify.post('/api/auth/banks/login', async (request, reply) => {
    if (!checkAuthRateLimit(request, reply)) return;
    const body = (request.body ?? {}) as { email?: string; password?: string };
    const email = (body.email ?? '').trim().toLowerCase();
    const password = body.password ?? '';

    const user = db
      .prepare(`SELECT * FROM portal_users WHERE email = ? AND role = 'BANK'`)
      .get(email) as (AuthenticatedUser & { pw_hash: string }) | undefined;

    if (!user || !verifyPassword(password, user.pw_hash)) {
      return reply.code(401).send({ error: 'INVALID_CREDENTIALS', message: 'Invalid email or password' });
    }
    if (user.suspended) {
      return reply.code(403).send({ error: 'ACCOUNT_SUSPENDED', message: 'Your account is suspended' });
    }
    if (!user.approved_at) {
      return reply.code(403).send({ error: 'PENDING_APPROVAL', message: 'Your account is waiting for admin approval' });
    }

    const bank = db
      .prepare(`SELECT approved, suspended FROM banks WHERE bank_id = ?`)
      .get(user.bank_id) as { approved: number; suspended: number } | undefined;
    if (!bank || bank.suspended) {
      return reply.code(403).send({ error: 'BANK_SUSPENDED', message: `Bank ${user.bank_id} portal access is suspended` });
    }
    if (!bank.approved) {
      return reply.code(403).send({ error: 'BANK_PENDING_APPROVAL', message: `Bank ${user.bank_id} is pending admin approval` });
    }

    createSession(db, reply, user.id, cookieOpts);
    return reply.send({
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        bank_id: user.bank_id,
      },
    });
  });

  fastify.post('/api/auth/logout', async (request, reply) => {
    const token = request.cookies?.[SESSION_COOKIE_NAME];
    if (token) {
      db.prepare(`DELETE FROM sessions WHERE token = ?`).run(token);
    }
    reply.clearCookie(SESSION_COOKIE_NAME, {
      path: '/',
      sameSite: cookieOpts.sameSite ?? 'lax',
      secure: cookieOpts.secure ?? false,
    });
    return reply.send({ ok: true });
  });

  fastify.get('/api/auth/me', async (request, reply) => {
    const user = getSessionUser(db, request);
    if (!user) {
      return reply.code(401).send({ error: 'UNAUTHENTICATED', message: 'Not signed in' });
    }
    if (user.role === 'BANK') {
      if (user.suspended) {
        return reply.code(403).send({ error: 'ACCOUNT_SUSPENDED', message: 'Your account has been suspended' });
      }
      if (!user.approved_at) {
        return reply.code(403).send({ error: 'PENDING_APPROVAL', message: 'Waiting for admin approval' });
      }
      const bank = db
        .prepare(`SELECT approved, suspended FROM banks WHERE bank_id = ?`)
        .get(user.bank_id) as { approved: number; suspended: number } | undefined;
      if (!bank || bank.suspended) {
        return reply.code(403).send({ error: 'BANK_SUSPENDED', message: `Bank ${user.bank_id} portal access is suspended` });
      }
      if (!bank.approved) {
        return reply.code(403).send({ error: 'BANK_PENDING_APPROVAL', message: `Bank ${user.bank_id} is pending admin approval` });
      }
    }
    return reply.send({
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        bank_id: user.bank_id,
      },
    });
  });
}
