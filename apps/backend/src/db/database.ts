import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { SCHEMA_SQL } from './schema.js';

export type AppDatabase = Database.Database;

export function openDatabase(dbPath: string): AppDatabase {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.exec(SCHEMA_SQL);
  runMigrations(db);
  return db;
}

function runMigrations(db: AppDatabase): void {
  // Idempotent migration: add replies.llm_cost for existing SQLite databases
  const replyCols = db.prepare(`PRAGMA table_info(replies)`).all() as Array<{ name: string }>;
  if (!replyCols.some((c) => c.name === 'llm_cost')) {
    db.exec(`ALTER TABLE replies ADD COLUMN llm_cost REAL NOT NULL DEFAULT 0`);
  }
}
