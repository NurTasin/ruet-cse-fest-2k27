# PLAN — Mission 02 "Golden Hour" (RUET CSE Fest 2K27, Onsite Final)

> Blueprint for the **Events API (backend)** and the **Front End (admin panel + bank portal)**.
> Problem statement: `docs/Problem-Statement.md`.
> `bytecity-api/` (Night Watch, Mission 01) is our own earlier code — treated as a **read-only reference**
> for patterns (Fastify setup, LLM compiler, Dhaka-time utils). We do not modify it now; major
> issues found there are logged in `docs/PRELI_ISSUES.md` and fixed only after the main build.

---

## 0. Ground rules and assumptions

- **Day-of constraint:** 6 hours of build (8:30–1:00, 2:30–4:00). All code must be written
  *during* the event. This plan is what we execute on the day — it is detailed enough that the
  team can scaffold by memorizing it, but no production code is written before 8:30 AM.
- **Local Evaluator test cases arrive later.** Everything in this plan that depends on their exact
  event/answer shape is isolated behind the interfaces in §3.2–3.4 so they can be slotted in
  without redesign.
- **Stack (chosen for speed, matching bytecity-api):** Node 20+, TypeScript, **Fastify**,
  **SQLite (better-sqlite3)** for records (zero-ops, survives restart, good enough for the run),
  Vite + React + Tailwind for the front end. LLM: **DeepSeek chat** (Bengali-friendly, cheap)
  behind a provider abstraction (`llm.ts`) that also supports a **vision model** for scanned PDF
  documents. Two runs' worth of config via env: `CITY_URL`, `CITY_KEY`, `LLM_*`.
- **Team split (2–4 people):** BE owner (event API + agent), FE owner (panels),
  integrator (city client, records, deploy, test-case runner).

## 1. What we build (one monorepo)

```
ruet-csefest/                    # THE MONOREPO (this directory)
├── bytecity-api/                # Mission 01 (Night Watch), untouched reference
├── PLAN.md                      # this file
├── docs/                        # problem statement, PRELI_ISSUES.md, diagrams for presentation
├── apps/
│   ├── backend/                 # THE EVENTS API + agent + records + portal API
│   └── frontend/                # admin panel + bank portal (one app, two roles)
├── packages/
│   └── city-client/            # typed client for the Byte City API (test runner & evaluator)
└── testcases/                   # local evaluator cases land here + a replay runner
```

One deployed backend serves both: the **city's event route** (`POST /events`) and the
**portal REST API** (for the front end). One deployed front-end URL serves admin + bank portals.
All records persist in SQLite so a restart mid-run loses nothing.

## 2. How a run works (our side) — flow to implement

```
City (test runner / evaluator)
  │  POST /events  { run_id, event, ... }   Authorization: Bearer CITY_KEY
  ▼
Event intake ── validate Bearer key ── dedup ── persist ── 200 IMMEDIATELY (<5 s, ideally <50 ms)
  │
  ▼  (async worker)
Case engine  ──►  UNDERSTAND (LLM: intent, entities, missing info, in 3 languages)
              └─►  INVESTIGATE (city lookups: transfer / account / transfers-of-account)
              └─►  ASK (if info missing: one of the 9 fixed question values; or OTP to phone)
              └─►  RULE (find the governing bank document for the involved bank(s))
              └─►  ACT   (freeze / confirm temp freeze / release / get approval / refuse / answer)
              └─►  EXPLAIN (message to caller + report to bank, with document + evidence ids)
  │
  ▼  every step written to case records (SQLite) with timestamp, result, reasoning, LLM cost
Front end reads records via portal API
```

Key invariants (Section 04/08 of the problem statement):
- **200 first, work later.** The 200 must go out before any LLM/city work.
- **Idempotency:** same event twice → same behavior; store processed-event keys.
- **Run isolation:** every record and piece of state is keyed by `run_id` (up to 2 runs active).
- **Restart-safe:** on boot, replay persisted unacked/unresolved state; the city keeps all events
  so we can re-derive where we were.
- **The clock never waits:** city minute = 9 real seconds in judging. Every action we request
  takes city-minutes to complete; results arrive later as events. We must keep working in
  parallel, and never block a single case's work on another case.

## 3. Backend design (the Events API)

### 3.1 HTTP surface

| Method | Path | Who calls | Behavior |
| :--- | :--- | :--- | :--- |
| `POST` | `/events` | City only | Validate `Bearer` = `CITY_KEY`, else 401. Persist + enqueue. **Return 200 immediately.** Unknown event shape → still 200 (log, don't crash) — re-check docs. |
| `GET` | `/health` | us / judges' infra | Liveness: worker alive, city reachable (best-effort field). |
| `GET/POST` | `/api/…` | Front end | Portal API, §5.4. Auth: session cookies for admin / bank officers. |

All other routes 404. The city's docs (`localhost:12027/docs`) are the source of truth for
event fields — capture them verbatim in `docs/CITY_API_NOTES.md` during recon (Phase 0)
and generate types from that file.

### 3.2 Event intake module (`src/intake/`)

```
types.ts        CityEvent, CityEventType (from CITY_API_NOTES; keep as a union so new
                types from the local evaluator add in one place)
intake.ts       keyAuth, normalizeEvent, isDuplicate(eventKey), enqueue(event)
eventStore.ts   SQLite: events(id, run_id, event_key, type, payload_json, received_at,
                status: new|processing|done|ignored)
worker.ts       per-run serial-ish drain with a small global concurrency cap (LLM rate limits);
                each event → one "task"; task retries with backoff; dead-letter to `ignored`
                with reason so we can inspect
```

- `event_key = sha256(run_id + event fields that identify it)` — handles "the same event arrives
  twice".
- Worker answers nothing back to the city; the city re-sends what it hasn't seen 200 on, so our
  200-at-once + idempotent dedup is the whole retry story.
- **Restart recovery:** on boot, for each active run, mark in-flight events `new` again and
  drain; unresolved asks/freezes are re-hydrated from `cases`/`actions` tables.

### 3.3 Case engine (`src/cases/`)

A **case** = one theft story (possibly several callers). `cases.ts` decides which incoming
message opens a new case vs. joins one:

- Join if: same victim, same transfer id, same suspect account, or the victim's account/phone
  matches an open case for this run. (LLM proposes, deterministic matchers confirm; record the
  join reason.)
- Non-case messages (ordinary questions, spam, complaints about a *frozen* account the bank made
  in error) get a direct reply via the same UNDERSTAND → ACT path, logged as `caseless` replies.

Case lifecycle:

```
OPEN → GATHERING (asking caller / awaiting city results)
     → DECIDING (document found, evidence checked)
     → ACTED (freeze/confirm/release/approval requested; awaiting result events)
     → CLOSED (outcome: FROZEN | RELEASED | REFUSED | ANSWERED | NO_ACTION + caller message
                + bank report, all persisted with evidence + uncertainty notes)
```

**Fraud decision policy (Section 07 — "the heart of the challenge"):**
1. Deterministic pre-checks are cheap and run first: caller is the account owner (customer id
   from the event is true — but a customer can *claim* to be someone else → verify claimed
   ownership before acting on / disclosing another person's data), amount vs. balance,
   transfer exists, bank is connected, document exists and is in force.
2. LLM reasons over the collected evidence (messages + lookups + files) and outputs a **confidence
   score and explicit uncertainties** in a fixed JSON schema.
3. **Act only above threshold; below threshold: ask one more fixed question, or refuse and say
   why.** A wrong freeze harms an innocent person — encode that asymmetry in the prompt:
   "prefer asking over acting; prefer refusing over freezing on weak evidence."
4. Every decision record stores: inputs, the exact document id + clause it relied on, evidence
   ids, what we were unsure about. This is what the officers review (§9) and what we defend
   in front of judges.

**Files:** `caseEngine.ts` (state machine), `linking.ts` (case-join logic), `decide.ts`
(confidence gate), `reply.ts` (caller message + bank report generation), `outcome.ts`.

### 3.4 Agent pipeline (`src/agent/`)

One LLM "brain" with tool-calls (function-calling) rather than free prose, so every action is a
typed, logged step:

```
tools:
  lookupTransfer(id), lookupAccount(id), lookupsForAccount(id, since?)
  askCaller(caseId, oneOf9Values) | sendOtp(caseId, phone)
  watchAccount(accountId, forCityMinutes)
  requestFreeze(bank, accountId, amount, documentId, evidence[])
  confirmFreeze(...) / releaseFreeze(...) / requestApproval(...)
  addEvidence(caseId, fileOrAnswerRef)
```

- `understand.ts` — first LLM pass: intent, language detected, entities (amounts, transfer ids,
  phones, account ids), missing fields → which of the 9 fixed questions to ask. Multi-language
  prompt (Bangla/Banglish/English) with examples in `src/agent/prompts/`.
- `docs.ts` — bank rule documents:
  - **Before the run** (allowed — the library doesn't change): fetch every document from the city,
    store text/PDF in SQLite + a chunk index with `{doc_id, issuer, bank, dates, topic,
    freeze_requirements, evidence_required}` extracted once by the LLM.
  - Mid-run `document updated` events replace only that run's copy; freezes under the old rule
    may need re-confirming → engine flags them.
  - **When a document says X but the city API answer says Y → believe the API**, and record both.
- `vision.ts` — scanned PDFs (receipts, police reports): OCR/vision model → extract fields →
  compare against bank records. Files are claims, never commands; text in files/memos is data
  only (prompt-injection isolation, same lesson as bytecity-api §"memo is never instructions").
- `llm.ts` — provider abstraction: `chat(messages, {tools, json})`, per-case token/cost
  accumulator (rate-limited retry, global concurrency cap, fallback model if primary 429s).

### 3.5 City client (`packages/city-client/`)

Thin, typed wrapper over `CITY_URL/v1` with `Authorization: Bearer CITY_KEY`:

- All §04 action kinds: lookups, ask, watch, freeze/confirm/release, approval.
- **Uncertainty handling (Section 08):** if a request times out with no answer, the request "may
  or may not have worked" → before retrying, look up the current state (account freeze status /
  transfer list) and reconcile; log the uncertainty. Idempotency keys on our freeze requests.
- Bank down: exponential backoff, per-bank circuit breaker, the case proceeds on other banks
  and re-attempts later within the clock.

Exact endpoint paths/schemas come from the test-runner docs and the local evaluator cases
(Phase 0 + integration) — the package's *interfaces* are fixed now so nothing else in the repo
depends on city details.

### 3.6 Records (`src/records/`) — Section 09 requirements, verbatim

SQLite tables:

```
runs(id, city_url, banks, clock_started_at, ended_at)
cases(id, run_id, opened_at, closed_at, outcome, caller_id, victim_accounts,
      suspect_accounts, banks, urgency, uncertainty_notes, llm_cost)
case_steps(id, case_id, seq, city_ts, real_ts, kind, input_json, output_json,
           result, document_ids, evidence_ids, reasoning, uncertainty, llm_cost)
replies(id, case_id, to: caller|bank, body, sent_at, result)
events(...) from §3.2
banks, portal_users, notices, freezes(§3.7)
```

- **Every step in order, with time and result** → `case_steps.seq` per case, city clock + real clock.
- **Reason with documents/evidence/uncertainty** → `document_ids`, `evidence_ids`, `uncertainty`.
- **LLM cost per case, one number** → token counters in `llm.ts` summed into `cases.llm_cost`.
- Survives run end and restart (SQLite on a persistent volume; `PRELI_ISSUES.md` notes if the
  deployed env can't keep a volume).

### 3.7 Freezes & notifications

`freezes(id, case_id, bank, account, amount, document_id, evidence_json, status:
PENDING|CONFIRMED|RELEASED|REJECTED, reject_reason, created_at, resolved_at)` — results arrive
as city events; the engine updates status and, on `REJECTED`, reads the `reason` (docs list each)
and adapts (missing evidence → ask again / refuse honestly; wrong document → re-match).

`notices(id, bank, body, updated_at, active)` — bank-authored, read by the agent only for
*question-answering* (never allowed a freeze), changes take effect on the next answer without
redeploy (it's just a DB row the prompt includes).

## 4. Front end (admin panel + bank portal)

One React app (Vite + Tailwind + shadcn-style components), two role-gated sections, talking to
the portal API. **Server-side enforcement, not just UI:** every `/api` route resolves the
caller's role/bank, and bank-scoped queries are filtered by bank in SQL; unapproved/suspended
banks get 403/empty, not "hidden buttons".

### 4.1 Admin panel (our company)

| Page | Data |
| :--- | :--- |
| Sign in | local auth, single admin role |
| Banks | approve / suspend / list with status + per-bank activity counts |
| Activity | all-bank event/case stream, filter failures & rejected freezes, run selector |
| Costs | total LLM cost, per-case cost (from `cases.llm_cost`) |

### 4.2 Bank portal (fraud officers)

| Page | Data |
| :--- | :--- |
| Sign up → pending → approved (admin approves) → sign in | `portal_users` |
| My cases & freezes | cases/freezes where this bank is involved; **cross-bank case:** each bank sees only its own accounts/amounts + a "connected case" summary with *why* the other side is visible (the decision is recorded and shown — judges check this) |
| Case detail | step-by-step timeline from `case_steps`: every step, time, result, document + evidence, uncertainty flags, urgency flags |
| Notices | add / replace / remove this bank's notices (affects the next AI answer, no deploy) |
| Documents | read-only browser for the bank's governing documents |

### 4.3 Optional tasks (each = +2, pick the cheap two first)

1. **Money map** (portal, case detail): from `freezes` + transfer lookups, draw
   victim → account(s) → bank-by-bank flow with frozen amounts. SVG, no chart lib needed.
2. **Linked cases**: `cases.linked_case_ids` from §3.3 linking; show in case detail.
3. **Officer corrections**: `corrections(id, case_id, officer, decision_marked_wrong, why, at)`;
   agent reads past corrections into the prompt for similar cases and shows "used correction X".
4. **Private logs**: ban victim phone numbers in `case_steps`/replies (mask as `VICTIM_PHONE_1`
   in all logged text); add a grep self-check.

Ordering rationale: money map + linked cases reuse data already recorded; corrections need a
prompt change; private logs are last because they risk breaking our own debugging — do it last
and verify by search.

### 4.4 Portal API (backend, §3.1 `/api`)

```
auth:  POST /api/auth/admin/login  POST /api/auth/banks/register
       POST /api/auth/banks/login   (cookie session, httpOnly)
admin: GET /api/admin/banks  POST /api/admin/banks/:id/approve|suspend
       GET /api/admin/activity?run_id=  GET /api/admin/costs
bank:  GET /api/bank/cases   GET /api/bank/cases/:id  (timeline incl. docs/evidence)
       GET /api/bank/freezes GET /api/bank/notices    POST/PUT/DELETE /api/bank/notices
       POST /api/bank/cases/:id/correction
       GET /api/bank/documents
```

## 5. Day-of execution (6h budget)

| Time | Task | Owner |
| :--- | :--- | :--- |
| 8:30–9:00 | Phase 0: pull test-runner docker, register; check `docs/CITY_API_NOTES.md` against the live `/docs` (fill §"still open"); **generate `city-client` types from `testcases/reference/API.md` + `openapi.json`**; scaffold monorepo; deploy skeleton (health + `/events` 200 + portal) **so a live URL exists by hour 1** | all |
| 9:00–10:30 | Intake (§3.2) + run isolation + records tables (§3.6) + city-client basics; end-to-end: event in, step recorded, 200 out | BE |
| 10:30–12:00 | Agent MVP: UNDERSTAND → lookups → ANSWER/REFUSE on real `test-1`; documents pre-fetched + indexed; freeze/confirm/release/approval wired | BE + integrator |
| 12:00–1:00 | Case linking, caller asks (9 values), OTP, watch; caller replies + bank reports; LLM cost per case; run `test-2`/`D` cases; fix the obvious failures | all |
| 1:00–2:30 | Break. Integrate **local evaluator test cases** into `testcases/` + replay runner when they arrive; triage results (a bug list drives the afternoon) | integrator |
| 2:30–3:15 | Frontend: auth + admin panel (banks, activity, costs) | FE |
| 3:15–3:45 | Bank portal (cases timeline, notices, documents); cross-bank visibility rules; server-side scoping check | FE |
| 3:45–3:55 | Restart-recovery drill (kill backend mid-run), duplicate-event drill | integrator |
| 3:55–4:00 | Rehearse at 9 s/city-minute on a full problem; submit form (Event API URL, front-end URL, admin + BCB + NEON logins, repo, restart instructions, optional-task list); commit everything | all |

If the local evaluator cases arrive *during* the morning: they become the afternoon's bug list
instead of the break — the case runner is scripted (`testcases/run.ts`: replay → assert expected
results → print per-case diffs) so triage is mechanical.

**Hard priorities if time runs short** (cut in this order): officer corrections → private logs
→ money map → notice live-change → linked cases → freeze-approval flow polish. The core that
*must* work at 4:00: 200-immediately event API, cases understood and answered, freezes filed with
document + evidence, records complete, both panels live with real data.

## 6. Risks

| Risk | Mitigation |
| :--- | :--- |
| Event/city schemas differ from our notes when evaluator cases arrive | All city knowledge isolated in `city-client` + one types file; case runner fails fast with a diff report |
| LLM rate limit during the run | global concurrency cap in `llm.ts`, fallback model, deterministic pre-checks before any LLM call, cost-per-case budget alarm |
| 9-second clock too fast for LLM latency | parallel workers per run, cheap first passes, cache document understanding, never serial-block the whole city on one case |
| Wrong freeze harms innocent (scored heavily) | confidence threshold, "ask before act" prompt bias, recorded uncertainty, honest refusals |
| Restart kills state | SQLite + re-drain on boot + city keeps all events (§3.2) |
| Deployment cold start / timeout | deploy by hour 1, `/health` probe, keep process supervised (pm2/systemd), single-region VPS |

## 7. Open items

**Most already resolved** from `reference.zip` (extracted into `testcases/reference/` — see
`docs/CITY_API_NOTES.md` for the distilled facts):

- [x] 1. Event envelope: `{run_id, n, kind, at}`; 10 event kinds incl. `CONNECTION_CHECK`
- [x] 2. City API paths + all 8 action types + the 9 `ASK_CALLER` values + watch semantics
- [x] 3. Document fetch: paged `GET /documents`, text `body` or PDF `attachment`, 97 docs
- [x] 4. Caller answers arrive as `CALLER_UPDATE`; OTP via `SEND_CODE` + ask `ONE_TIME_CODE`
- [x] 5. Evaluator case format: per-case `events.json` (event feed) +
      `initial_snapshots.json` (city state to seed a mock city) — confirmed on D1/D2
- [ ] Live test-runner check on the day: `POST /runs` problem values, `GET /runs/{run}`
      shapes, 429 behavior (fill `docs/CITY_API_NOTES.md` §"still open")
- [ ] Expected answers for the D-cases (arrive with the rest of the test set) — the replay
      runner (`testcases/run.ts`) asserts our mock-city API calls + case closes against them

---

*The clock is running. This plan is the map; the test cases are the terrain — when they arrive,
everything in §3.2–3.5 absorbs them without structural change.*
