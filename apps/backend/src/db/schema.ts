export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS runs (
  run_id TEXT PRIMARY KEY,
  city_url TEXT,
  banks_json TEXT NOT NULL DEFAULT '[]',
  seconds_per_minute REAL,
  started_at TEXT,
  ends_at TEXT,
  ended_at TEXT,
  status TEXT NOT NULL DEFAULT 'JOINING',
  last_event_n INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dedup_key TEXT NOT NULL UNIQUE,
  run_id TEXT NOT NULL,
  n INTEGER NOT NULL,
  kind TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  received_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new',
  ignore_reason TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_events_status_run_n ON events (status, run_id, n);
CREATE INDEX IF NOT EXISTS idx_events_run_n ON events (run_id, n);

CREATE TABLE IF NOT EXISTS cases (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  case_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN',
  opened_at TEXT NOT NULL,
  closed_at TEXT,
  outcome TEXT,
  caller_ids_json TEXT NOT NULL DEFAULT '[]',
  message_ids_json TEXT NOT NULL DEFAULT '[]',
  victim_accounts_json TEXT NOT NULL DEFAULT '[]',
  suspect_accounts_json TEXT NOT NULL DEFAULT '[]',
  banks_json TEXT NOT NULL DEFAULT '[]',
  linked_case_ids_json TEXT NOT NULL DEFAULT '[]',
  cross_bank_reason TEXT,
  urgency TEXT NOT NULL DEFAULT 'NORMAL',
  uncertainty_notes TEXT,
  llm_cost REAL NOT NULL DEFAULT 0,
  UNIQUE (run_id, case_id)
);

CREATE INDEX IF NOT EXISTS idx_cases_run ON cases (run_id);

CREATE TABLE IF NOT EXISTS case_steps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  city_ts TEXT,
  real_ts TEXT NOT NULL,
  kind TEXT NOT NULL,
  tool TEXT,
  input_json TEXT,
  output_json TEXT,
  result TEXT,
  document_ids_json TEXT NOT NULL DEFAULT '[]',
  evidence_ids_json TEXT NOT NULL DEFAULT '[]',
  reasoning TEXT,
  uncertainty TEXT,
  llm_cost REAL NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_case_steps_case_seq ON case_steps (case_id, seq);
CREATE INDEX IF NOT EXISTS idx_case_steps_run ON case_steps (run_id);

CREATE TABLE IF NOT EXISTS actions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT NOT NULL,
  case_id TEXT NOT NULL,
  action_id TEXT,
  type TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  ready_at TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING',
  result_json TEXT,
  idempotency_key TEXT UNIQUE,
  timed_out INTEGER NOT NULL DEFAULT 0,
  reconciled INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_actions_run_action_id ON actions (run_id, action_id);
CREATE INDEX IF NOT EXISTS idx_actions_case ON actions (run_id, case_id);

CREATE TABLE IF NOT EXISTS freezes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT NOT NULL,
  case_id TEXT NOT NULL,
  freeze_id TEXT,
  bank TEXT NOT NULL,
  account_id TEXT NOT NULL,
  amount INTEGER NOT NULL,
  basis TEXT,
  evidence_json TEXT NOT NULL DEFAULT '[]',
  kind TEXT,
  status TEXT NOT NULL DEFAULT 'STARTING',
  reject_reason TEXT,
  created_at TEXT NOT NULL,
  resolved_at TEXT,
  renewed INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_freezes_run_bank ON freezes (run_id, bank);
CREATE INDEX IF NOT EXISTS idx_freezes_freeze_id ON freezes (run_id, freeze_id);
CREATE INDEX IF NOT EXISTS idx_freezes_case ON freezes (run_id, case_id);

CREATE TABLE IF NOT EXISTS replies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT NOT NULL,
  case_id TEXT,
  message_id TEXT,
  to_caller TEXT,
  to_bank TEXT,
  body TEXT NOT NULL,
  sent_at TEXT NOT NULL,
  result TEXT,
  llm_cost REAL NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_replies_run ON replies (run_id);

CREATE TABLE IF NOT EXISTS corrections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT NOT NULL,
  case_id TEXT NOT NULL,
  bank_id TEXT NOT NULL,
  officer TEXT NOT NULL,
  marked_wrong INTEGER NOT NULL DEFAULT 1,
  why TEXT NOT NULL,
  at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_corrections_bank ON corrections (bank_id);
CREATE INDEX IF NOT EXISTS idx_corrections_case ON corrections (run_id, case_id);

CREATE TABLE IF NOT EXISTS documents (
  doc_id TEXT NOT NULL,
  run_id TEXT NOT NULL DEFAULT '',
  issuer TEXT NOT NULL,
  bank TEXT,
  title TEXT,
  issued TEXT,
  effective TEXT,
  replaces TEXT,
  withdrawn_at TEXT,
  format TEXT NOT NULL DEFAULT 'TEXT',
  topic TEXT,
  freeze_requirements_json TEXT NOT NULL DEFAULT '{}',
  evidence_required_json TEXT NOT NULL DEFAULT '[]',
  body_text TEXT,
  file_url TEXT,
  PRIMARY KEY (doc_id, run_id)
);

CREATE INDEX IF NOT EXISTS idx_documents_run_issuer ON documents (run_id, issuer);

CREATE TABLE IF NOT EXISTS notices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bank TEXT NOT NULL,
  body TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_notices_bank ON notices (bank, active);

CREATE TABLE IF NOT EXISTS banks (
  bank_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  connected INTEGER NOT NULL DEFAULT 0,
  approved INTEGER NOT NULL DEFAULT 0,
  suspended INTEGER NOT NULL DEFAULT 0,
  activity_count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS portal_users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  bank_id TEXT,
  role TEXT NOT NULL,
  approved_at TEXT,
  suspended INTEGER NOT NULL DEFAULT 0,
  pw_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  expires_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES portal_users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS transfers_cache (
  run_id TEXT NOT NULL,
  ref TEXT NOT NULL,
  at TEXT,
  amount INTEGER NOT NULL,
  memo TEXT,
  from_account TEXT NOT NULL,
  from_bank TEXT NOT NULL,
  to_account TEXT NOT NULL,
  to_bank TEXT NOT NULL,
  PRIMARY KEY (run_id, ref)
);

CREATE INDEX IF NOT EXISTS idx_transfers_cache_run_from ON transfers_cache (run_id, from_account);
CREATE INDEX IF NOT EXISTS idx_transfers_cache_run_to ON transfers_cache (run_id, to_account);

CREATE TABLE IF NOT EXISTS case_evidence (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT NOT NULL,
  case_id TEXT NOT NULL,
  evidence_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  summary TEXT,
  source_message_id TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (run_id, case_id, evidence_id)
);

CREATE INDEX IF NOT EXISTS idx_case_evidence_case ON case_evidence (run_id, case_id);

CREATE TABLE IF NOT EXISTS case_messages (
  run_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  case_id TEXT,
  bank TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  customer_name TEXT,
  customer_accounts_json TEXT NOT NULL DEFAULT '[]',
  text TEXT NOT NULL,
  transfer_ref TEXT,
  attachments_json TEXT NOT NULL DEFAULT '[]',
  city_ts TEXT,
  PRIMARY KEY (run_id, message_id)
);

CREATE INDEX IF NOT EXISTS idx_case_messages_case ON case_messages (run_id, case_id);
CREATE INDEX IF NOT EXISTS idx_case_messages_customer ON case_messages (run_id, customer_id);
`;
