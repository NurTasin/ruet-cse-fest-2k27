# bytebank — Golden Hour (RUET CSE Fest 2K27, Mission 02)

Cross-bank AI fraud response SaaS built for Byte City's five banks (`BCB`, `DOEL`, `NEON`, `OHB`, `SKY`).

- **What We Built (Simple Guide):** [docs/WHAT_WE_BUILT.md](docs/WHAT_WE_BUILT.md)
- **Judging & Submission Checklist:** [docs/JUDGING_AND_SUBMISSION.md](docs/JUDGING_AND_SUBMISSION.md)
- **Architecture & Diagrams:** [docs/ARCHITECTURE_DIAGRAMS.md](docs/ARCHITECTURE_DIAGRAMS.md)
- **Rulebook:** [docs/Problem-Statement.md](docs/Problem-Statement.md)
- **City API Notes:** [docs/CITY_API_NOTES.md](docs/CITY_API_NOTES.md)

## Monorepo Layout

```text
├── apps/
│   ├── backend/          # Fastify Events API, SQLite records, LLM agent, Portal REST API
│   └── frontend/         # Next.js 15 + React 19 + Tailwind v4 + Iconify (Admin & Bank Portals)
├── packages/
│   └── city-client/      # Typed Byte City v1 API client with rate limiting & timeout errors
├── docs/                 # Problem statement, API notes, and Mermaid architecture diagrams
└── bytecity-api/         # Mission 01 (Night Watch) read-only reference
```

## Run Locally

```bash
npm install
npm run build
npm test
```

### Start Backend (`:3000`)

Configure `apps/backend/.env` from `apps/backend/.env.example` (set `CITY_URL`, `CITY_KEY`, `LLM_API_KEY`, `ADMIN_PASSWORD`, `SESSION_SECRET`, `CORS_ORIGIN`).

```bash
npm run dev:backend
# or production:
npm run start --workspace=@golden-hour/backend
```

### Start Frontend (`:5173`)

Configure `apps/frontend/.env.local` from `apps/frontend/.env.example` (`BACKEND_URL=http://<backend-host>:3000`).

```bash
npm run dev:frontend
# or production:
npm run start --workspace=@golden-hour/frontend
```

## Stop & Restart Backend (Production / Judges)

- **Direct Node / PM2:**
  ```bash
  pm2 restart golden-hour-backend
  # or stop & start:
  pm2 stop golden-hour-backend && pm2 start apps/backend/dist/index.js --name golden-hour-backend
  ```
- **Recovery behavior:** On boot, SQLite resets any in-flight `processing` events back to `new`, catches up missed events from `GET /v1/runs/{run}/inbox?after={last_n}`, and preserves all cases, steps, freezes, notices, corrections, and LLM costs.

## Portal Routes

- **Bank Officers:** `/login` (Sign In / Sign Up) → `/bank`, `/bank/cases`, `/bank/cases/[id]`, `/bank/freezes`, `/bank/notices`, `/bank/documents`
- **Platform Admin (separate hidden route):** `/ops/login` → `/admin`, `/admin/banks`, `/admin/activity`, `/admin/costs`
  - Unauthenticated requests to `/admin/*` redirect to `/login`.
  - All `/api/admin/*` and `/api/bank/*` routes enforce server-side session RBAC (`requireAdmin` / `requireApprovedBank`).

## Optional Tasks Checklist (+8 Marks)

1. **Linked cases (`+2`):** Open a shared-suspect case in `/bank/cases/[id]` to see clickable `Linked` case pills (computed by `updateLinkedCases` in `apps/backend/src/cases/linking.ts`).
2. **Money map (`+2`):** Open `/bank/cases/[id]` to view the interactive SVG flow graph (`Core` / `Cross-bank` / `≥ ৳5k` / `All` filters, parallel edge bundling, `Graph` / `Table` views, zoom, CSV export).
3. **Officer corrections (`+2`):** Submit a correction in the right-hand `Correction` card on `/bank/cases/[id]`; subsequent similar cases inject saved corrections via `buildCorrectionContext`.
4. **Private logs (`+2`):** Victim phone numbers are masked as `[REDACTED_PHONE]` in `case_steps`, `replies`, `notices`, `corrections`, and worker console output (`apps/backend/src/records/privacy.ts`). Frontend renders masked tokens with a `PII Masked` badge.

## Backend Safety & Reliability Guards

- **Immediate `200` + Async Worker:** Bearer-authenticated `POST /events` persists & deduplicates `(run_id, n, kind)` immediately, returning `200` before LLM or City API work.
- **Fault Recovery:** Boot recovery re-queues in-flight `processing` events and catches up via `GET /v1/runs/{run_id}/inbox?after={last_n}`. `504 BANK_TIMEOUT` is never blindly retried; `LIST_REQUESTS` reconciles first.
- **Agent Guardrails:** Merchant/ordinary-commerce protection, no over-freezing past stolen amount, multi-caller `message_id` scoping, duplicate read-tool breaker, `LIST_REQUESTS` polling blocker, pending-action `closeCase` blocker, stranded-case recovery guard, and Unicode Bangla intent detection.
- **Run Isolation:** `RULE_CHANGE` overrides are scoped per `run_id`. Start the Evaluator deployment with a fresh `DB_PATH` so Test Runner `R-1` records never mix with Evaluator `R-1`.

## Pre-Submission Security Reminder

- Set strong event-only passwords in `apps/backend/.env` before judging submission (rotate default seeded `ADMIN_PASSWORD` and bank demo accounts).
- Keep `CITY_KEY` and `LLM_API_KEY` server-only (never expose in `NEXT_PUBLIC_*`).
- `ui-examples/`, `issue-ss/`, and `testcases/` remain untracked/ignored.
