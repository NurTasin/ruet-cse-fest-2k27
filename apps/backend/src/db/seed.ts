import crypto from 'node:crypto';
import type { AppDatabase } from './database.js';
import type { AppConfig } from '../config.js';

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const expected = Buffer.from(keyHex, 'hex');
  const actual = crypto.scryptSync(password, salt, 64);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

const DEFAULT_BANKS = [
  { bank_id: 'BCB', name: 'Byte City Bank', defaultApproved: 1 },
  { bank_id: 'DOEL', name: 'Doel Wallet', defaultApproved: 0 },
  { bank_id: 'NEON', name: 'Neon Bank', defaultApproved: 1 },
  { bank_id: 'OHB', name: 'Old Harbour Bank', defaultApproved: 0 },
  { bank_id: 'SKY', name: 'Skyline Bank', defaultApproved: 0 },
];

export function seedDatabase(db: AppDatabase, config: AppConfig): void {
  const now = new Date().toISOString();

  const insertBank = db.prepare(`
    INSERT OR IGNORE INTO banks (bank_id, name, connected, approved, suspended, activity_count)
    VALUES (?, ?, 0, ?, 0, 0)
  `);

  for (const bank of DEFAULT_BANKS) {
    insertBank.run(bank.bank_id, bank.name, config.seedDemoBanks ? bank.defaultApproved : 0);
  }

  const upsertUser = db.prepare(`
    INSERT OR IGNORE INTO portal_users (email, bank_id, role, approved_at, suspended, pw_hash, created_at)
    VALUES (?, ?, ?, ?, 0, ?, ?)
  `);

  // Admin account
  upsertUser.run(
    config.adminEmail.toLowerCase(),
    null,
    'ADMIN',
    now,
    hashPassword(config.adminPassword),
    now,
  );

  // Default approved bank officer accounts for submission/demo (BCB & NEON per PLAN §13)
  if (config.seedDemoBanks) {
    upsertUser.run('officer@bcb.local', 'BCB', 'BANK', now, hashPassword('bcb1234'), now);
    upsertUser.run('officer@neon.local', 'NEON', 'BANK', now, hashPassword('neon1234'), now);
  }
}
