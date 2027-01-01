# Architecture Diagrams — bytebank (Golden Hour)

**Team Starora** · RUET CSE Fest 2K27 — Mission 02 (Onsite Final)

![bytebank Golden Hour System Architecture](architecture-overview.svg)

---

## 1. End-to-End System Architecture

```mermaid
flowchart LR
  City["Byte City API (Test Runner / Evaluator)"]
  Intake["Fastify POST /events (Bearer CITY_KEY, dedup, 200 immediate)"]
  Worker["Async Event Worker (concurrency 8, retries 5)"]
  Agent["Case Engine & AI Agent (caseEngine, decide, tools)"]
  LLM["Primary LLM + Backup Fallback (llm.ts) + Vision OCR"]
  Client["packages/city-client (9 req/s bucket, 504/503/429 safe)"]
  Docs["Document Library (97 docs, run_id RULE_CHANGE)"]
  DB[("SQLite WAL (16 tables, persistent + PII masked)")]
  PortalAPI["Portal REST API (/api/auth, /api/bank, /api/admin, /health)"]
  Proxy["Next.js 15 Rewrite Proxy (/api/* & /health)"]
  BankUI["Bank Officers (/login -> /bank/*)"]
  AdminUI["Platform Admin (/ops/login -> /admin/*)"]

  City -->|"POST /events"| Intake
  Intake --> DB
  Intake -->|"200 OK immediately"| City
  DB --> Worker
  Worker --> Agent
  Agent <--> LLM
  Agent <--> Docs
  Agent <--> Client
  Client <-->|"GET/POST /v1/*"| City
  Agent --> DB
  DB --> PortalAPI
  PortalAPI <-->|"Same-origin cookies"| Proxy
  Proxy --> BankUI
  Proxy --> AdminUI
```

---

## 2. Event Intake, Idempotency, Crash Recovery & LLM Fallback

```mermaid
flowchart TD
  Start["Incoming POST /events"] --> Auth{"Valid Bearer CITY_KEY?"}
  Auth -->|"No"| R401["401 Unauthorized (fail-closed in prod)"]
  Auth -->|"Yes"| Check{"CONNECTION_CHECK?"}
  Check -->|"Yes"| R200A["200 OK immediately"]
  Check -->|"No"| Dedup["SHA-256 (run_id | n | kind) INSERT OR IGNORE"]
  Dedup --> R200B["200 OK immediately"]
  Dedup -->|"New event"| Queue["SQLite events.status = 'new'"]

  Queue --> Drain["Worker claims batch -> status = 'processing'"]
  Drain --> Kind{"Event kind"}
  Kind -->|"RULE_CHANGE"| Override["Save run_id-scoped override; mark freezes UNDER_REVIEW"]
  Override --> Reconfirm["Re-confirm freeze under updated basis"]
  Reconfirm --> Done["status = 'done' (masked payload)"]

  Kind -->|"MESSAGE / CALLER_UPDATE / ACTION_RESULT"| RunAgent["Run Case Engine & LLM turn"]
  RunAgent --> LlmTry{"Primary LLM OK?"}
  LlmTry -->|"Yes"| ToolStep["Validate & execute tool"]
  LlmTry -->|"429 / 5xx / timeout / empty"| LlmFB["Auto-fallback to Backup LLM (LLM_FALLBACK_*)"]
  LlmFB --> ToolStep

  ToolStep --> Timeout{"504 BANK_TIMEOUT?"}
  Timeout -->|"Yes"| Reconcile["Reconcile via LIST_REQUESTS / account lookup"]
  Reconcile --> Done
  Timeout -->|"No"| Done

  Drain -->|"Retries exhausted"| Ignored["Dead-letter status = 'ignored' + ignore_reason"]
  Boot["Server restart"] --> Reset["resetInFlightOnBoot(): processing -> new"]
  Reset --> CatchUp["GET /v1/runs/{run_id}/inbox?after={last_n}"]
  CatchUp --> Queue
```

---

## 3. Cross-Bank Fraud Investigation Sequence

```mermaid
sequenceDiagram
  autonumber
  participant C as Byte City (Victim / Events)
  participant I as Intake API + SQLite
  participant W as Worker & CaseEngine
  participant L as Primary / Fallback LLM
  participant B as Byte City Bank API (v1)
  participant O as Bank Officer Portal

  C->>I: POST /events (MESSAGE, Bearer CITY_KEY)
  I->>I: Dedup (run_id, n, kind) + store event
  I-->>C: 200 OK (immediate, no LLM wait)

  W->>I: Claim event + load bank rules, notices & APPLIED_CORRECTIONS
  W->>B: Lookup customer, transaction & transfers (9 req/s cap)
  B-->>W: Verified ownership + money trail (cached in transfers_cache)

  W->>L: Decide action (CN-02 privacy + merchant guard)
  alt Primary LLM fails (timeout / 429 / 5xx / empty)
    L-->>W: Auto-switch to Backup LLM (LLM_FALLBACK_*)
  end
  L-->>W: Tool plan (ASK_CALLER or REQUEST_FREEZE)

  W->>B: POST action (REQUEST_FREEZE, exact stolen amount)
  alt 504 BANK_TIMEOUT
    W->>B: Reconcile via LIST_REQUESTS (no blind retry)
  end
  B-->>W: Action result / freeze_id

  W->>I: Persist case_steps, freezes, linked_case_ids & masked [REDACTED_PHONE]
  W->>B: Send masked customer reply
  O->>I: GET /api/bank/cases/:id (Money Map, timeline, MD docs)
  O->>I: POST correction (Marked wrong / Review note -> future runs)
```

---

## 4. Case Lifecycle & Safety-First Fraud Policy

```mermaid
stateDiagram-v2
  [*] --> OPEN: MESSAGE received (or joined by victim / tx / suspect)
  OPEN --> GATHERING: Lookups (tx / account / transfers) + ASK_CALLER (9 fixed values)
  GATHERING --> DECIDING: CALLER_UPDATE / PDF OCR / OTP received
  DECIDING --> GATHERING: Evidence weak or missing
  DECIDING --> ACTED: Active doc basis + required evidence verified
  ACTED --> GATHERING: Freeze REJECTED (POLICE_REPORT / OVER_LIMIT / etc.) or RULE_CHANGE
  ACTED --> CLOSED: RECOVERED | PARTIAL | LOST | RELEASED | RELEASE_REFUSED
  DECIDING --> CLOSED: REJECTED | DUPLICATE (honest refusal / dispute)
  CLOSED --> [*]
```

---

## 5. SQLite Data Model (16 Persistent Tables)

```mermaid
erDiagram
  RUNS ||--o{ EVENTS : receives
  RUNS ||--o{ CASES : tracks
  RUNS ||--o{ DOCUMENTS : overrides
  RUNS ||--o{ TRANSFERS_CACHE : caches

  CASES ||--o{ CASE_STEPS : logs
  CASES ||--o{ ACTIONS : dispatches
  CASES ||--o{ FREEZES : records
  CASES ||--o{ REPLIES : sends
  CASES ||--o{ CORRECTIONS : collects
  CASES ||--o{ CASE_EVIDENCE : attaches
  CASES ||--o{ CASE_MESSAGES : groups

  BANKS ||--o{ PORTAL_USERS : employs
  BANKS ||--o{ NOTICES : publishes
  PORTAL_USERS ||--o{ SESSIONS : holds

  RUNS {
    text run_id PK
    text status
    real seconds_per_minute
    int last_event_n
  }
  EVENTS {
    int id PK
    text dedup_key UK
    text run_id FK
    int n
    text kind
    text status
  }
  CASES {
    text id PK
    text run_id FK
    text case_id
    text status
    text outcome
    text linked_case_ids_json
    real llm_cost
  }
  CASE_STEPS {
    int id PK
    text case_id FK
    int seq
    text kind
    text city_ts
    text real_ts
    real llm_cost
  }
  FREEZES {
    int id PK
    text run_id FK
    text case_id FK
    text freeze_id
    text bank
    text account_id
    int amount
    text status
  }
  CORRECTIONS {
    int id PK
    text run_id FK
    text case_id FK
    text bank_id
    int marked_wrong
    text why
  }
  DOCUMENTS {
    text doc_id PK
    text run_id PK
    text issuer
    text effective
    text withdrawn_at
  }
  BANKS {
    text bank_id PK
    int approved
    int suspended
  }
  PORTAL_USERS {
    int id PK
    text email UK
    text bank_id FK
    text role
    int suspended
  }
  SESSIONS {
    text token PK
    int user_id FK
    text expires_at
  }
```

---

## 6. Multi-Tenant RBAC, Privacy & Cross-Bank Visibility

```mermaid
flowchart LR
  Officer["Bank Officer (/login · by Starora)"] --> BankAuth["POST /api/auth/banks/login"]
  BankAuth --> Approved{"User & Bank approved, not suspended?"}
  Approved -->|"No"| F403["403 PENDING_APPROVAL / BANK_SUSPENDED (AI keeps running)"]
  Approved -->|"Yes"| BankSQL["SQL scoped by bank_id (requireApprovedBank)"]
  BankSQL --> Mask["Mask PII ([REDACTED_PHONE]) & foreign balances ([REDACTED_FOREIGN_BALANCE])"]
  Mask --> BankView["Own cases, freezes, linked pills (foreign locked), notices (Q&A only), MD docs, Money Map"]

  Admin["Platform Admin (/ops/login · hidden route)"] --> AdminAuth["POST /api/auth/admin/login"]
  AdminAuth --> AdminGuard["requireAdmin (role === 'ADMIN')"]
  AdminGuard --> AdminView["Approve/suspend banks, activity & Case Inspector, LLM + Caseless Q&A costs, health"]
```

---

## 7. Key Engineering Decisions & Tradeoffs

| Decision | Chosen Approach | Rejected Alternative | Why / Tradeoff |
| :--- | :--- | :--- | :--- |
| **Intake SLA** | Persist + `200 OK` immediately, async worker | Process LLM inside `POST /events` | City retries after 5s; immediate ack + SHA-256 dedup prevents duplicate freezes |
| **LLM resilience** | Primary + automatic backup fallback (`LLM_FALLBACK_*`) | Single model provider | Survives rate limits, `5xx`, timeouts, and empty responses without stalling runs |
| **State & durability** | SQLite (WAL) + boot recovery + `/inbox?after={last_n}` | In-memory Maps only | Survives mid-run crashes/restarts with zero ops overhead |
| **Run isolation** | `RULE_CHANGE` scoped per `run_id`; fresh `DB_PATH` for Evaluator | Global mutable rules | Prevents cross-run bleed and Test Runner `R-1` collisions |
| **Auth & deploy** | Next.js rewrite proxy (`/api/*`, `/health`) to Fastify | Cross-domain `SameSite=Lax` cookies | Keeps cookies same-origin across separate hosts (with `COOKIE_SAMESITE` override) |
| **Admin isolation** | Hidden `/ops/login` route + `requireAdmin` SQL guard | Admin tab visible on `/login` | Officers never see admin controls; server enforces RBAC on every route |
| **Money Map at scale** | `Core` filter + parallel-edge bundling + `Graph/Table` | Raw all-node SVG | Real accounts carry 40+ nodes / 100+ edges; bundling highlights theft hops cleanly |
| **Safety & privacy (+2)** | CN-02 check, merchant guard, `[REDACTED_PHONE]` (`privacy.ts` + `eventStore.ts`) | Auto-freeze / raw logs | Protects innocent customers and keeps victim phone numbers out of logs and UI |
| **Corrections (+2)** | `buildCorrectionContext` + `APPLIED_CORRECTIONS` step | Static prompt only | Officers correct mistakes and later bank cases visibly apply the feedback |
| **Offline reliability** | Local Iconify SVG registry + fallback fonts + custom SVG bank logos | Build-time CDN fetches | Deterministic builds and zero missing icons on unstable venue Wi-Fi |
