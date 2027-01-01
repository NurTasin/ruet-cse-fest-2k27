# Architecture Diagrams — Mission 02: Golden Hour

> Repository diagrams for RUET CSE Fest 2K27 judging (Section 12).

## 1. End-to-End System Architecture

```mermaid
flowchart LR
  City["Byte City (Test Runner / Evaluator)"]
  Intake["Fastify POST /events (Bearer auth, dedup, 200 immediate)"]
  Worker["Async Event Worker (concurrency cap + retries)"]
  Agent["Case Engine & LLM Agent (DeepSeek + Vision OCR)"]
  Docs["Document Library (97 docs, run-scoped RULE_CHANGE)"]
  DB[("SQLite (WAL, persistent records + PII masking)")]
  PortalAPI["Portal REST API (/api/auth, /api/admin, /api/bank)"]
  FE["Next.js 15 Portal (bytebank UI + /api proxy)"]
  BankUI["Bank Officers (/login -> /bank/*)"]
  AdminUI["Platform Admin (/ops/login -> /admin/*)"]

  City -->|"POST /events"| Intake
  Intake --> DB
  Intake -->|"200 OK < 50ms"| City
  DB --> Worker
  Worker --> Agent
  Agent <-->|"GET/POST /v1/*"| City
  Agent <--> Docs
  Agent --> DB
  DB --> PortalAPI
  PortalAPI <-->|"Same-origin rewrites"| FE
  FE --> BankUI
  FE --> AdminUI
```

## 2. Event Intake, Idempotency & Fault Tolerance

```mermaid
flowchart TD
  Start["Incoming POST /events"] --> Auth{"Valid Bearer CITY_KEY?"}
  Auth -->|"No"| R401["401 Unauthorized"]
  Auth -->|"Yes"| Check{"CONNECTION_CHECK?"}
  Check -->|"Yes"| R200A["200 OK immediately"]
  Check -->|"No"| Dedup["SHA-256 (run_id | n | kind) INSERT OR IGNORE"]
  Dedup --> R200B["200 OK immediately"]
  Dedup -->|"New event"| Queue["SQLite status = 'new'"]
  Queue --> Drain["Worker claims batch -> status = 'processing'"]
  Drain --> Handle{"Handle event"}
  Handle -->|"BANK_TIMEOUT (504)"| Reconcile["Reconcile via LIST_REQUESTS / account lookup"]
  Reconcile --> Done["status = 'done'"]
  Handle -->|"RULE_CHANGE"| Override["Save run-scoped doc override; mark freezes UNDER_REVIEW"]
  Override --> Reconfirm["Re-confirm freeze under new basis"]
  Reconfirm --> Done
  Handle -->|"Retry exhausted"| Ignored["Dead-letter status = 'ignored' + ignore_reason"]
  Handle -->|"OK"| Done
  Boot["Server restart"] --> Reset["resetInFlightOnBoot(): processing -> new"]
  Reset --> CatchUp["GET /runs/{run}/inbox?after={last_n}"]
  CatchUp --> Queue
```

## 3. Case Lifecycle & Safety-First Fraud Decision Policy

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

## 4. Multi-Tenant RBAC & Cross-Bank Visibility Isolation

```mermaid
flowchart LR
  Officer["Bank Officer (/login)"] --> BankAuth["POST /api/auth/banks/login"]
  BankAuth --> Approved{"User & Bank approved, not suspended?"}
  Approved -->|"No"| F403["403 PENDING_APPROVAL / BANK_SUSPENDED (AI keeps running)"]
  Approved -->|"Yes"| BankSQL["SQL scoped by bank_id (requireApprovedBank)"]
  BankSQL --> BankView["Own cases, freezes, notices (Q&A only), read-only docs, Money Map"]

  Admin["Platform Admin (/ops/login)"] --> AdminAuth["POST /api/auth/admin/login"]
  AdminAuth --> AdminGuard["requireAdmin (role === 'ADMIN')"]
  AdminGuard --> AdminView["Approve/suspend banks, activity & failures, LLM costs, system health"]
```

## 5. Key Engineering Decisions & Tradeoffs

| Decision | Chosen Approach | Rejected Alternative | Why / Tradeoff |
| :--- | :--- | :--- | :--- |
| **Intake SLA** | Persist + `200 OK` immediately, async worker | Process LLM inside `POST /events` | City retries after 5s; immediate ack + SHA-256 dedup guarantees zero duplicate freezes |
| **State & durability** | SQLite (WAL) + boot recovery + `/inbox?after={n}` | In-memory Maps only | Survives mid-run crashes/restarts with zero ops overhead |
| **Auth & deploy** | Separate Next.js FE proxying `/api/*` + `/health` to Fastify | Cross-domain `SameSite=Lax` cookies | Keeps cookies same-origin across separate hosts (plus `COOKIE_SAMESITE` env fallback) |
| **Admin isolation** | Hidden `/ops/login` route + `requireAdmin` SQL guard | Admin tab visible on `/login` | Officers never see admin login; server still enforces RBAC on every request |
| **Money Map at scale** | Smart `Core` filter + multi-edge bundling + `Graph/Table` | Naive raw all-node SVG | Real cases carry 40+ nodes / 110+ historical transfers; bundling keeps incident flow legible |
| **Icon & font resilience** | Offline Iconify registry (`addIcon`) + fallback font stack | Build-time font/icon CDN fetches | Deterministic builds and zero missing icons on unstable venue Wi-Fi |
| **Safety asymmetry** | Confidence gate + `ASK_CALLER` before `REQUEST_FREEZE` | Auto-freeze on any complaint | Prevents harming innocent people; records explicit uncertainties for officer review |
| **Privacy (+2)** | Phone masking via `maskPhoneNumbers` in steps/replies/logs | Raw logging | Verified zero raw victim phone numbers in logs or UI timelines |
