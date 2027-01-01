# Judging Criteria & Submission Details

Reference compiled directly from [Problem-Statement.md](Problem-Statement.md) (Sections 10, 12, 13, 14, and 15) and mapped to this repository.

---

## 1. Round 1 Scoring (100 Marks + 8 Optional)

| Area | Marks | What Judges Look For | Where To Show It In Our System |
| :--- | :---: | :--- | :--- |
| **Problem understanding & solution design** | 15 | Engineering choices, options rejected, honest design limits | [ARCHITECTURE_DIAGRAMS.md](ARCHITECTURE_DIAGRAMS.md), [WHAT_WE_BUILT.md](WHAT_WE_BUILT.md) |
| **Backend architecture & reliability** | 20 | Clear structure, sensible LLM/tool use, crash & error recovery | `intake.ts` (`200` fast ack), `worker.ts` (boot recovery + `/inbox?after=n`), `client.ts` (`504`/`503`/`429`), `caseEngine.ts` (retry + dedup + guards), `29/29` passing tests |
| **Fraud decisions & case handling** | 30 | Sound reasons & evidence, right bank rule, honesty when unsure, care with innocent people's money & data | `prompts.ts` (CN-02 non-owner privacy, merchant protection, no over-freezing), `docs.ts` (active/withdrawn/run-scoped rules), `CaseDetail.tsx` (timeline + evidence + uncertainty) |
| **Working product & user experience** | 15 | Both panels work; officer can easily follow a case | Admin (`/ops/login` -> `/admin/*`) and Bank (`/login` -> `/bank/*`), Markdown docs, Money Map, `Print` ADR, `Cmd+K`, filters, responsive mobile layout |
| **Deployment & live run** | 10 | Service stays online and finishes its work | Live HTTPS/HTTP Event API + Frontend, `GET /health` check, PM2 restart recovery |
| **LLM cost & clean code** | 10 | Money spent only where needed, readable code | `AdminCosts.tsx` (per-case + `Caseless Q&A` cost), duplicate read-tool breaker, cached docs in prompt, clean monorepo TypeScript |

**Round 1 tie-breakers (in order):**
1. Fraud decisions and case handling
2. Deployment and live run
3. Backend architecture and reliability
4. Judges' collective decision

### Optional Tasks (+2 Each, Up To +8)

| Optional Task | Marks | How a Judge Checks It | How To Demo It Here |
| :--- | :---: | :--- | :--- |
| **Linked cases** | +2 | Records connect victims whose money went to the same criminal account | Open `/bank/cases` -> click `Linked` filter -> open case to view clickable `Linked` pills (or check Admin Cases view) |
| **Money map** | +2 | Bank portal draws where stolen money went, bank by bank, and what was frozen | Open `/bank/cases/[id]` -> show `Core` / `Cross-bank` / `>=5k` / `All`, frozen badges, cash exits, `Table` view, and `SVG`/`CSV` export |
| **Officer corrections** | +2 | Officer marks a decision wrong and says why; later similar case uses and shows it | Submit correction in `/bank/cases/[id]` (`Marked wrong` + reason); show injected correction on later cases for the bank (`APPLIED_CORRECTIONS` step + prompt context) |
| **Private logs** | +2 | Searching logs finds no victim phone number | Search backend logs and SQLite records for phone patterns; confirm `[REDACTED_PHONE]` masking (`privacy.ts`, `worker.ts`, `eventStore.ts`) and `PII Masked` badges |

---

## 2. Top 10 Presentation (8 Minutes Total)

- **Format:** **4 minutes to present + 4 minutes Q&A.** No slides or video needed (live deployed links + diagrams in repo).
- **Live event:** ~5 minutes before your turn, organizers start a problem against your deployed backend so partial progress is ready and new messages keep arriving during your demo.
- **Final score formula:** `60% Round 1 (including optional tasks) + 40% Presentation`.

| Presentation Area | Marks | What Judges Look For |
| :--- | :---: | :--- |
| **Engineering decisions** | 30 | Why you built it this way, what you rejected, what you would improve |
| **The live system** | 25 | Deployed system handles the live problem while you present |
| **Fault tolerance** | 20 | What happens when a bank times out, an event repeats, or a decision is wrong |
| **Answers** | 15 | Direct, honest answers backed by the live system or code |
| **Clear story & value** | 10 | Easy to follow, on time, something a real bank would buy |

**Final tie-breakers:** Engineering decisions -> Round 1 score -> Judges' collective decision.

### Suggested 4-Minute Demo Flow
1. **0:00–0:45 (Design & Flow):** Show [ARCHITECTURE_DIAGRAMS.md](ARCHITECTURE_DIAGRAMS.md) — explain `POST /events` immediate `200`, SQLite queue, rate-limited City client, and run-scoped `RULE_CHANGE` isolation.
2. **0:45–2:00 (Live Admin Panel):** Open `/ops/login` -> `/admin` -> live run badge (`s/m`), `Case Pipeline`, `Outcomes`, `Activity` filters + Case Inspector (`GET /api/admin/cases/:id`), `Costs` (incl. `Caseless Q&A`).
3. **2:00–3:15 (Live Bank Portal & Optional Tasks):** Open `/login` (note Admin is hidden!) -> `/bank` -> open an active/cross-bank case -> walk through **Money Map**, `city_ts`/`real_ts` timeline, Markdown doc drawer (`CN-02`), `PII Masked` / `Redacted Balance` badges, `Linked` cases, `Correction` form, and `Notices (Q&A only)`.
4. **3:15–4:00 (Fault Tolerance & Honest Limits):** Show `BANK_TIMEOUT` -> `LIST_REQUESTS` reconciliation, restart recovery (`/inbox?after=n`), rejected freeze adaptation, and honestly state remaining limits below.

---

## 3. Schedule & Submission Deadline (1 January 2027)

| Time | Event |
| :--- | :--- |
| 8:00 AM | Check-in |
| 8:30 AM | Hackathon starts |
| 1:00 – 2:30 PM | Prayer and lunch break |
| 2:30 – 4:00 PM | Second leg |
| **4:00 PM** | **Submission deadline** (after this you may **restart**, but **not change**, deployed code) |
| After 4:00 PM | Judging and Top 10 presentations |

### Google Form Checklist (Every Required Field)

| Field | What To Submit | Status / Action |
| :--- | :--- | :--- |
| **Team name & reference** | Exact name and reference from registration | Fill in Form |
| **Event API URL** | Full URL with route, e.g. `https://api.<domain>/events` (no redirect; `http` or `https` accepted) | Verify `POST` with `CONNECTION_CHECK` returns `200` |
| **Front-end URL** | Deployed Next.js portal URL | Verify `/login` and `/ops/login` load cleanly |
| **Admin login** | Email + event-only password for `/ops/login` | **Rotate default `admin1234` first** |
| **Bank login 1 (`BCB`)** | Approved email + event-only password for `/login` | **Rotate default `bcb1234` first** |
| **Bank login 2 (`NEON`)** | Approved email + event-only password for `/login` | **Rotate default `neon1234` first** |
| **GitHub monorepo link** | Public/accessible link containing backend, frontend, and diagrams — **must match deployed commit** | **Merge PR to `main` before 4:00 PM** |
| **Stop & restart steps** | Copy from `README.md` (`pm2 stop/start/restart` or hosting restart button) | Paste exact command for your host |
| **Optional tasks done** | List all 4 (`Linked cases`, `Money map`, `Officer corrections`, `Private logs`) + 1-line check path each | Copy from Section 1 table above |

---

## 4. Pre-Submission Security & Config Checklist

- [ ] **Merge `feat/nextjs-bytebank-portal-and-rulebook-fixes` into `main`** so GitHub matches production.
- [ ] **Deploy latest backend** (includes `CITY_KEY` fail-closed, CN-02 non-owner privacy, `LIST_REQUESTS` reconciliation, `RELEASE_FREEZE` backfill, `eventStore` masking, `GET /api/admin/cases/:id`, `caseless_reply_cost`, Bangla regexes, and `29/29` passing tests).
- [ ] **Set production env vars in backend (`apps/backend/.env`):**
  - `CITY_URL=<evaluator URL>` and `CITY_KEY=<evaluator secret key>` (test `GET /v1/documents` with Bearer key first!)
  - `LLM_API_KEY=<active key>` (confirm rate limit handles 9s/city-minute run speed!)
  - `ADMIN_EMAIL` / `ADMIN_PASSWORD` (strong, event-only password)
  - `SESSION_SECRET` (random long secret — do **not** leave default dev secret)
  - `CORS_ORIGIN=https://<exact-frontend-domain>` (never `*` with credentials)
  - `COOKIE_SAMESITE=none` and `COOKIE_SECURE=true` (when frontend and backend are on different HTTPS domains)
  - `DB_PATH=/path/to/fresh-evaluator.db` (**fresh DB** so old Test Runner `R-1` records never mix with Evaluator `R-1`)
- [ ] **Rebuild frontend** after setting `BACKEND_URL` (`next.config.ts` bakes rewrites at build time).
- [ ] **Rotate `BCB` and `NEON` demo passwords** (do not submit `bcb1234` / `neon1234`).
- [ ] **Confirm no secrets or restricted folders committed:** `ui-examples/`, `issue-ss/`, `testcases/`, `.env`, `.env.local`, `*.db` stay untracked/ignored.

---

## 5. Honest Design Decisions & Limits (For Judges' Q&A)

- **Why bank-level approval (not per-user)?** A bank subscribes as one SaaS tenant with multiple officers under it; suspending the bank immediately revokes all its officer sessions while the AI keeps handling cases uninterrupted (§10).
- **Why hide Admin login at `/ops/login`?** Bank officers should never see internal platform controls or links; unauthenticated `/admin/*` redirects to `/login` and every `/api/admin/*` route enforces `requireAdmin` server-side.
- **Why `Core` filter on Money Map?** Real accounts carry dozens of historical background transfers (`39–41` nodes, `100+` edges); `Core` prioritizes victim-to-suspect and latest-date hops so officers spot theft immediately, while `All` shows every cached edge.
- **Why believe API over documents?** Per §05, rules can change mid-run (`RULE_CHANGE`); the backend isolates rule changes per `run_id` and adapts automatically to API reject reasons (`EVIDENCE_MISSING`, `OVER_LIMIT`, `WRONG_CHANNEL`, `BASIS_INVALID`, `POLICE_REPORT_REQUIRED`, `INSUFFICIENT_BALANCE`).
- **Known limits to state honestly:**
  - `runs` uses `run_id` as primary key, so Evaluator requires a fresh `DB_PATH` separate from local Test Runner runs (§15).
  - Cross-bank cases show shared account IDs inside the Money Map for coordinated freezing (explained in the UI banner); explicit foreign balances in step reasoning are redacted (`[REDACTED_FOREIGN_BALANCE]`).
  - Clicking a linked case belonging only to another bank returns `403 FORBIDDEN` by design (proves server-side RBAC).
