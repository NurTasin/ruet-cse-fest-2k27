# What We Built and How It Works

**Project:** `bytebank` — Golden Hour (RUET CSE Fest 2K27, Mission 02)  
One AI service for all five Byte City banks (`BCB`, `DOEL`, `NEON`, `OHB`, `SKY`). It receives customer messages, checks bank records and rules, freezes stolen money, protects innocent accounts, and shows every step in a web portal.

---

## 1. Parts of the System

| Part | Folder | Tech | What It Does |
| :--- | :--- | :--- | :--- |
| **City Client** | `packages/city-client` | TypeScript | Calls Byte City v1 API with rate limiting (9 req/s per bucket) and safe error handling (`504` timeout, `503` retry, `429` backoff). |
| **Backend** | `apps/backend` | Fastify, SQLite (`better-sqlite3`), Node.js | Accepts City events, runs the AI agent, stores all records, and serves Admin and Bank APIs. |
| **Frontend** | `apps/frontend` | Next.js 15, React 19, Tailwind v4, Iconify | Web portal for company admins and bank fraud officers. |
| **Diagrams** | `docs/ARCHITECTURE_DIAGRAMS.md` | Mermaid | Visual system flow, event lifecycle, and tradeoffs. |

---

## 2. How the Backend Works (Step by Step)

1. **Receive event fast (`POST /events`)** — `apps/backend/src/intake/intake.ts`
   - Checks `Authorization: Bearer <CITY_KEY>` (returns `401` if wrong; fails closed in production).
   - Saves the event to SQLite with a unique key `(run_id, n, kind)` so duplicate events are ignored (`eventStore.ts`).
   - Returns HTTP `200` immediately before doing any slow API or AI work.
   - Accepts `CONNECTION_CHECK` and unknown event kinds with `200`.

2. **Background worker and crash recovery** — `apps/backend/src/intake/worker.ts`
   - Runs saved events in the background (up to 8 at once, 5 retry attempts with backoff).
   - On server restart, resets stuck `processing` events back to `new` and fetches missed events from `GET /v1/runs/{run_id}/inbox?after={last_n}`.

3. **Understand the message** — `apps/backend/src/cases/decide.ts`, `caseEngine.ts`
   - Works in Bangla, Banglish, and English (Unicode-safe Bangla regexes).
   - Fast-paths ordinary questions (using live bank notices) and merchant/delivery disputes (no freeze, no case needed). Attachments bypass this shortcut.
   - Reads attached PDFs via `pdf-parse`, with vision fallback for scanned PDFs (`vision.ts`).

4. **Check ownership and privacy** — `apps/backend/src/agent/prompts.ts`, `records/privacy.ts`
   - Checks the caller's verified `customer.accounts` before sharing data or acting.
   - Never tells a non-owner if an account exists, who owns it, its balance, type, or transfers (CN-02 rule).
   - Masks phone numbers as `[REDACTED_PHONE]` in logs, steps, replies, notices, corrections, API responses, and completed event payloads.

5. **Find the right bank rule** — `apps/backend/src/agent/docs.ts`
   - Indexes all bank documents once before runs (text and PDFs).
   - Ignores withdrawn or replaced documents.
   - Stores mid-run `RULE_CHANGE` updates per `run_id` only, so runs never mix.
   - Re-confirms freezes placed under review after a rule change (including backfilling missing metadata from `GET /v1/freezes/{id}`).

6. **Investigate and act safely** — `apps/backend/src/cases/caseEngine.ts`, `agent/tools.ts`
   - Looks up transfers, accounts, and transfer history before acting.
   - Uses only the 9 fixed `ASK_CALLER` values with the exact `message_id` for multi-caller cases.
   - Protects innocent merchants and never freezes more than the stolen amount.
   - Never polls `LIST_REQUESTS` needlessly or closes a case while a freeze/escalation is `PENDING`.
   - Reconciles `504 BANK_TIMEOUT` via `LIST_REQUESTS` instead of blindly retrying.
   - Blocks duplicate read-only tool calls and recovers stranded open cases.
   - Re-checks transient LLM errors (429/5xx/network) and retries instead of abandoning the case.
   - Does not classify wrong-freeze complainants as victims and excludes `'CASH'` from `cases.banks_json`.

7. **Keep permanent records** — `apps/backend/src/records/records.ts`, `db/schema.ts`
   - Saves every case, step (`city_ts`, `real_ts`, tool, result, docs, evidence, reasoning, uncertainty), freeze, reply, correction, notice, and LLM cost in SQLite.
   - Tracks caseless Q&A reply cost separately (`caseless_reply_cost`) and includes it in admin total LLM cost.

---

## 3. How the Frontend Works

### Admin Panel (Hidden Login: `/ops/login`)
- **Separated from officers:** `/login` has zero Admin buttons or links. Unauthenticated visits to `/admin/*` redirect to `/login`. Admin logout returns to `/ops/login`.
- **Overview (`/admin`):** Case pipeline chart (`Sqrt`/`Linear`), LLM cost summary, system health, dot-matrix sparklines, auto-scrolling key metrics card, clickable case matrix, and outcome breakdown.
- **Banks (`/admin/banks`):** Status filter chips, pending officer banner, bank-level approve (`Approve BANK (+N pending)`) and suspend (closes portal only; AI keeps working).
- **Activity (`/admin/activity`):** Streams for `Freezes`, `Cases`, `Steps`, and `Events` with bank, status, kind, sort, failures-only, `/` search shortcut, and CSV export. Clicking any case opens the full Case Inspector (`GET /api/admin/cases/:id`) with steps, freezes, evidence, corrections, messages, and JSON export.
- **Costs (`/admin/costs`):** Total, average, max case, `Caseless Q&A` cost, `By Bank` bars (excludes `CASH`), sortable/filterable per-case table linking to activity, and CSV export.

### Bank Portal (Officer Login: `/login`)
- **Server-enforced scoping:** New officers sign up (`403 PENDING_APPROVAL` until approved). Approved banks see only their own cases and freezes (`403` on foreign cases). Foreign bank balances in cross-bank step text show as `Redacted Balance`.
- **Overview (`/bank`):** Attention banner (review freezes, unsure/linked cases), bank pipeline, frozen value, accept/cross-bank ratios, outcome pills, quick notice form, recent cases, and auto-scrolling metrics card.
- **Cases (`/bank/cases` & `/bank/cases/[id]`):** Filter/sort/CSV export, `/` search shortcut, printable ADR report (`Print` + `Export ADR` JSON), `PII masked` count, interactive **Money Map** (`Core`/`Cross-bank`/`>=5k`/`All`, theft-hop priority, top/bottom arcs, zoom, `Graph | Table`, `SVG`/`CSV` download), ordered timeline (`city_ts` + `real_ts`, phase/search/`Unsure`/`Errors` filters), clickable doc drawer & evidence scroll, linked case pills, and officer correction form (`Marked wrong | Review note`).
- **Freezes (`/bank/freezes`):** Search, status/kind filters (`Active`, `Temporary`, `Permanent`, `Review`, `Released`, `Issues`), sorting, and CSV export.
- **Notices (`/bank/notices`):** Add, edit, search, and remove bank notices (`Q&A only` — never authorizes freezes). Changes apply to the next AI answer immediately.
- **Documents (`/bank/documents`):** Read-only bank and city documents with safe Markdown rendering (`Formatted | Raw` toggle), topic/issuer/status/PDF filters, counts, and copy ID button.

### Design & Extra UX
- Custom geometric SVG logos for `BCB`, `DOEL`, `NEON`, `OHB`, `SKY`, and `CASH` (`BankLogo.tsx`).
- `Cmd+K` / `Ctrl+K` command palette, `Live · HH:MM:SS` sync badge (turns rose `Degraded` on fetch failure), copy buttons, mobile responsive (`0px` overflow at 390px), offline Iconify icons, and `method="post"` login form.

---

## 4. Optional Tasks (+8 Marks)

1. **Linked cases (`+2`):** Shared suspect accounts link cases (`cases/linking.ts`), shown as clickable pills and filterable in `/bank/cases`.
2. **Money map (`+2`):** Interactive bank-by-bank SVG flow graph with frozen amounts, cross-bank dashes, cash exits, `SVG`, and `CSV` exports (`MoneyMap.tsx`).
3. **Officer corrections (`+2`):** Officers mark wrong decisions or add notes; saved corrections are injected into later LLM turns (`buildCorrectionContext`) and shown on cases.
4. **Private logs (`+2`):** Phone numbers masked across logs, DB tables, replies, API responses, and completed events (`privacy.ts`, `eventStore.ts`), displayed with `PII Masked` badges.

---

## 5. Run, Test, Stop, and Restart

```bash
# Install, typecheck, test, build
npm install
npm run typecheck
npm test        # 29/29 backend tests pass
npm run build

# Start backend (:3000) and frontend (:5173)
npm run start --workspace=@golden-hour/backend
npm run start --workspace=@golden-hour/frontend

# Restart backend with PM2 (data persists in SQLite)
pm2 restart golden-hour-backend
# Or stop and start directly:
pm2 stop golden-hour-backend && pm2 start apps/backend/dist/index.js --name golden-hour-backend
```
