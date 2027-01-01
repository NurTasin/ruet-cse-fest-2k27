# bytebank — Golden Hour

**Built by Team Starora** · RUET CSE Fest 2K27 — AI Hackathon, Mission 02 (Onsite Final)

A cross-bank AI fraud response SaaS platform built for all five Byte City banks (`BCB`, `DOEL`, `NEON`, `OHB`, `SKY`). It receives live customer messages over HTTP, checks verified bank records and active bank rules, freezes stolen funds autonomously, protects innocent accounts and customer privacy, and gives officers and platform operators a real-time web portal.

---

## Documentation

| Document | Format | Purpose |
| :--- | :---: | :--- |
| [Architecture Diagrams](docs/ARCHITECTURE_DIAGRAMS.md) | Mermaid + [SVG](docs/architecture-overview.svg) | End-to-end system, sequence, state, ER, RBAC, and tradeoff diagrams |
| [Problem Statement](docs/Problem-Statement.md) | Markdown / [PDF](docs/Problem-Statement.pdf) | Official hackathon rulebook |
| [City API Notes](docs/CITY_API_NOTES.md) | Markdown | Byte City v1 API contracts and rate limits |

---

## Monorepo Layout

```text
├── apps/
│   ├── backend/          # Fastify Events API, SQLite queue/records, AI agent, Portal REST API
│   └── frontend/         # Next.js 15 + React 19 + Tailwind v4 + Iconify (Bank & Admin Portals)
├── packages/
│   └── city-client/      # Typed Byte City v1 API client (9 req/s rate limit, 504/503/429 handling)
├── docs/                 # Guides, Byte City PDFs, Mermaid diagrams, rulebook
└── bytecity-api/         # Mission 01 (Night Watch) read-only reference
```

---

## Prerequisites & Setup

- **Node.js `>= 20.0.0`** and **npm**
- Install dependencies, typecheck, run tests, and build all three workspaces:

```bash
npm install
npm run typecheck
npm test          # 48/48 backend tests passing across 7 test suites
npm run build
```

---

## Environment Configuration

### 1. Backend (`apps/backend/.env`)

Copy `apps/backend/.env.example` to `apps/backend/.env` and fill in your values:

| Variable | Required | Description |
| :--- | :---: | :--- |
| `PORT` / `HOST` | No | Server bind address (defaults: `3000` / `0.0.0.0`) |
| `CITY_URL` | Yes | Byte City API base URL (e.g. `http://localhost:12027` or Evaluator URL) |
| `CITY_KEY` | Yes | Bearer key for both Byte City API calls and `POST /events` auth (fails closed in production) |
| `DB_PATH` | Yes | Persistent SQLite file path (default `./data/golden-hour.db`). **Use a fresh `DB_PATH` for Evaluator runs** so `R-1` records never collide with Test Runner runs |
| `LLM_API_KEY` | Yes | Primary OpenAI-compatible API key (DeepSeek chat by default) |
| `LLM_BASE_URL` | No | Primary LLM base URL (default `https://api.deepseek.com`) |
| `LLM_MODEL` | No | Primary model name (default `deepseek-chat`) |
| `LLM_INPUT_COST_PER_M` / `LLM_OUTPUT_COST_PER_M` | No | Primary cost rates per 1M tokens (defaults `0.14` / `0.28`) |
| `LLM_FALLBACK_API_KEY` | No | Backup OpenAI-compatible provider API key (auto-used on primary failure, timeout, HTTP `429`/`5xx`, or empty choice) |
| `LLM_FALLBACK_BASE_URL` | No | Backup LLM base URL (OpenAI, OpenRouter, Gemini OpenAI-compat, Groq, etc.) |
| `LLM_FALLBACK_MODEL` | No | Backup model name (can also use same provider with a different model) |
| `LLM_FALLBACK_INPUT_COST_PER_M` / `LLM_FALLBACK_OUTPUT_COST_PER_M` | No | Backup cost rates per 1M tokens |
| `VISION_API_KEY` / `VISION_BASE_URL` / `VISION_MODEL` | No | Vision model override for scanned PDF attachments |
| `WORKER_CONCURRENCY` / `LLM_MAX_CONCURRENCY` | No | Concurrent event workers (`8`) and LLM calls (`6`) |
| `SESSION_SECRET` | Yes (prod) | Long random secret for signed session cookies |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | Yes (prod) | Platform Admin login for `/ops/login` (rotate default before submission) |
| `SEED_DEMO_BANKS` | No | Seeds initial bank accounts on empty DB (`true` by default; rotate passwords before judging) |
| `CORS_ORIGIN` | Yes (prod) | Exact frontend origin (e.g. `https://app.example.com`; never `*` with credentials) |
| `COOKIE_SAMESITE` / `COOKIE_SECURE` | Cross-domain | Set `COOKIE_SAMESITE=none` and `COOKIE_SECURE=true` only when frontend calls backend across separate HTTPS domains |

### 2. Frontend (`apps/frontend/.env.local`)

Copy `apps/frontend/.env.example` to `apps/frontend/.env.local`:

```env
# Server-side proxy target for /api/* and /health (keeps cookies same-origin)
BACKEND_URL=http://127.0.0.1:3000

# Optional: only if calling backend directly from the browser over HTTPS with COOKIE_SAMESITE=none
# NEXT_PUBLIC_API_BASE=https://api.yourteam.com
```

> **Important:** `apps/frontend/next.config.ts` bakes `BACKEND_URL` rewrites at build time. Always re-run `npm run build --workspace=@golden-hour/frontend` after changing `BACKEND_URL`.

---

## Start, Stop & Restart Instructions

### Option A — Development Mode (Local)

```bash
# Terminal 1 — Backend (http://0.0.0.0:3000)
npm run dev:backend

# Terminal 2 — Frontend (http://localhost:5173)
npm run dev:frontend
```

Stop either process with `Ctrl+C`.

### Option B — Production Mode (Direct Node)

```bash
# Build all workspaces once
npm run build

# Start backend (:3000)
npm run start --workspace=@golden-hour/backend

# Start frontend (:5173)
npm run start --workspace=@golden-hour/frontend
```

Stop with `Ctrl+C` (or `kill <PID>`). To restart, stop the process and run the matching `start` command again.

### Option C — Production Mode (PM2 — Recommended for Judges / Deployment)

**Start both services:**

```bash
# Start backend
pm2 start apps/backend/dist/index.js --name golden-hour-backend --cwd apps/backend

# Start frontend
pm2 start npm --name golden-hour-frontend -- run start --workspace=@golden-hour/frontend

# Optional: persist process list across server reboots
pm2 save
```

**Restart (keeps all SQLite data intact):**

```bash
pm2 restart golden-hour-backend
pm2 restart golden-hour-frontend
```

**Stop:**

```bash
pm2 stop golden-hour-backend
pm2 stop golden-hour-frontend
```

**Stop & start clean / check status & logs:**

```bash
pm2 stop golden-hour-backend && pm2 start golden-hour-backend
pm2 status
pm2 logs golden-hour-backend --lines 100
```

> **If hosted on a managed platform (Render / Railway / Fly / VPS panel):** use the platform's **Restart** button/command on the backend service; attach a persistent volume for `DB_PATH` so SQLite records survive restarts.

### Crash & Restart Recovery Behavior

On every backend startup, `apps/backend`:
1. Resets any in-flight `processing` events in SQLite back to `new` so nothing is dropped mid-run.
2. Catches up missed events from `GET /v1/runs/{run_id}/inbox?after={last_n}` for active runs.
3. Preserves all cases, steps, freezes, replies, notices, officer corrections, and LLM costs in SQLite.

### Verify Services Are Running

```bash
# Backend health check
curl http://127.0.0.1:3000/health

# Index bank documents manually (also runs automatically before runs)
npm run index:docs
```

---

## Portal Routes & Access Control

Built by **Team Starora** — separate Bank Officer and hidden Platform Admin portals:

- **Bank Officers (`/login`):** Sign In or Sign Up (select bank `BCB`, `DOEL`, `NEON`, `OHB`, or `SKY`).
  - Routes: `/bank`, `/bank/cases`, `/bank/cases/[id]`, `/bank/freezes`, `/bank/notices`, `/bank/documents`
  - New sign-ups stay `403 PENDING_APPROVAL` until their bank/account is approved in the Admin portal.
  - Officers only see cases and freezes involving their own bank (`403` on foreign-only cases).
  - Foreign account balances in step reasoning are redacted as `[REDACTED_FOREIGN_BALANCE]`.
- **Platform Admin (separate hidden route `/ops/login`):**
  - Routes: `/admin` (Overview), `/admin/banks` (Approve/Suspend banks), `/admin/activity` (Streams + Case Inspector `GET /api/admin/cases/:id`), `/admin/costs` (LLM & `Caseless Q&A` costs)
  - Zero Admin links appear on `/login` or `/bank/*`. Unauthenticated requests to `/admin/*` redirect to `/login`.
  - Every `/api/admin/*` and `/api/bank/*` route enforces server-side RBAC (`requireAdmin` / `requireApprovedBank`).

### Default Seeded Portal Credentials

Seeded automatically on an empty database from `apps/backend/src/config.ts` and `apps/backend/src/db/seed.ts` (override Admin via `ADMIN_EMAIL` / `ADMIN_PASSWORD`; set `SEED_DEMO_BANKS=false` to skip demo bank accounts):

| Role | Login Route | Email | Password | Notes |
| :--- | :--- | :--- | :--- | :--- |
| **Platform Admin** | `/ops/login` | `admin@goldenhour.local` | `admin1234` | Hidden route; overridden by `ADMIN_EMAIL` / `ADMIN_PASSWORD` in `apps/backend/.env` |
| **Bank Officer (`BCB`)** | `/login` | `officer@bcb.local` | `bcb1234` | Approved by default (`Byte City Bank`) |
| **Bank Officer (`NEON`)** | `/login` | `officer@neon.local` | `neon1234` | Approved by default (`Neon Bank`) |

> **Security:** These are local/code defaults only. Rotate them to event-only passwords in `apps/backend/.env` (or the live database) for deployed judging, and share live passwords through the official submission form rather than committing them to Git.

---

## Optional Tasks Completed (+8 Marks)

All four optional tasks are implemented and verifiable directly in the portal and backend:

| # | Optional Task | Marks | Implementation | How To Check |
| :-: | :--- | :---: | :--- | :--- |
| 1 | **Linked cases** | +2 | `apps/backend/src/cases/linking.ts` links distinct victims whose stolen money flowed to the same suspect account. | Open `/bank/cases` → click **`Linked`** filter → open a case to see linked case pills. Cross-bank cases owned only by another bank show as locked/restricted (`403` RBAC). |
| 2 | **Money map** | +2 | `apps/frontend/src/components/MoneyMap.tsx` renders an interactive bank-by-bank SVG flow graph with parallel-edge bundling, theft-hop priority, and cash exits. | Open `/bank/cases/[id]` → switch **`Core` / `Cross-bank` / `>=5k` / `All`**, inspect frozen badges, toggle **`Graph` / `Table`**, zoom, or export **`SVG` / `CSV`**. |
| 3 | **Officer corrections** | +2 | Officers flag wrong decisions or add notes; saved corrections are injected into future LLM turns via `buildCorrectionContext` (`apps/backend/src/cases/caseEngine.ts`). | Open `/bank/cases/[id]` → submit **`Marked wrong`** or **`Review note`** with a reason → subsequent similar cases for that bank show an **`APPLIED_CORRECTIONS`** step and apply the note. |
| 4 | **Private logs** | +2 | `apps/backend/src/records/privacy.ts` and `eventStore.ts` mask ASCII and Bangla phone number formats as `[REDACTED_PHONE]` across logs, SQLite tables, replies, notices, corrections, API responses, and completed event payloads. | Search backend logs and SQLite records for phone patterns (none leaked). In the portal, masked values display with **`PII Masked`** badges. |

---

## Key Backend & Frontend Highlights

- **Fast `200` intake & deduplication:** Bearer-authenticated `POST /events` persists `(run_id, n, kind)` and responds `200` before LLM or City API work. Accepts `CONNECTION_CHECK` and unknown event kinds with `200`.
- **Primary + Backup LLM fallback:** Automatically switches to `LLM_FALLBACK_*` when the primary LLM fails, times out, hits rate limits, returns HTTP `200` error payloads, or returns empty choices (`apps/backend/src/agent/llm.ts`).
- **Safe bank actions & fault tolerance:** `504 BANK_TIMEOUT` reconciles via `LIST_REQUESTS` instead of blind retries; blocks polling `LIST_REQUESTS` and premature `closeCase`; protects innocent merchants and never freezes past stolen amounts; backs off cleanly on transient LLM errors; handles exact-amount freeze promotion.
- **Multilingual & scanned PDFs:** Handles Bangla, Banglish, and English (Unicode-safe Bangla regexes); reads text PDFs via `pdf-parse` with vision fallback for scanned PDFs.
- **Bank rules & run isolation:** Indexes all 97 bank docs (text + PDFs), ignores withdrawn/superseded docs, isolates mid-run `RULE_CHANGE` overrides per `run_id`, and supports `APPLIED_CORRECTIONS`.
- **Portal UX:** Custom inline SVG logos (`BCB`, `DOEL`, `NEON`, `OHB`, `SKY`, `CASH`), offline Iconify icons, Markdown document viewer (`Formatted | Raw`), printable ADR reports (`Print` + JSON export), CSV/SVG exports, `/` search shortcut, `Cmd+K` / `Ctrl+K` palette, `Live · HH:MM:SS` / `Degraded` sync badge, auto-scrolling insight card, and responsive mobile layout.

---

## Troubleshooting

- **Test Runner sends no events (`localhost` trap):** Test Runner runs inside Docker where `localhost` means the container. Register `http://host.docker.internal:3000/events` and keep `HOST=0.0.0.0`.
- **`401 Unauthorized` on `/events`:** Ensure `Authorization: Bearer <CITY_KEY>` matches `CITY_KEY` in `apps/backend/.env`.
- **Frontend calls stale backend URL:** Rebuild `apps/frontend` after changing `BACKEND_URL` in `.env.local`.
- **Old Test Runner `R-1` data mixes with Evaluator `R-1`:** Point `DB_PATH` to a fresh SQLite file before Evaluator starts.
- **Account gets `403 PENDING_APPROVAL`:** Approve the bank/user from `/ops/login` → `/admin/banks`.

---

## Pre-Submission Checklist

- [ ] Merge all final changes to `main` so GitHub matches your live deployment.
- [ ] Set fresh `DB_PATH`, Evaluator `CITY_URL`/`CITY_KEY`, active `LLM_API_KEY` (and optional `LLM_FALLBACK_*`), strong `SESSION_SECRET`, and rotated `ADMIN_PASSWORD`, `BCB`, and `NEON` passwords.
- [ ] Rebuild frontend after updating `BACKEND_URL` and verify `/login` (shows `by Starora`), `/ops/login`, and `POST /events` (`CONNECTION_CHECK` → `200`).
- [ ] Keep `CITY_KEY`, `LLM_API_KEY`, `.env`, `.env.local`, `*.db`, `ui-examples/`, `issue-ss/`, and `testcases/` out of Git.
