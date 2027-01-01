# PLAN — Mission 02 "Golden Hour" (RUET CSE Fest 2K27, Onsite Final)

> Complete, implementable spec for the **Events API (backend)** and the **Front End (admin
> panel + bank portal)**. Problem statement: `docs/Problem-Statement.md`.
> API contract source: `testcases/reference/API.md` (distilled in `docs/CITY_API_NOTES.md`).
> `bytecity-api/` (Night Watch, Mission 01) is read-only reference; issues → `docs/PRELI_ISSUES.md`.
>
> This file is the single source of truth for *every* decision. §8 traces each problem-statement
> requirement to the section that satisfies it. §9 is the decision log. Do not leave a decision
> "for the docs" — if it isn't written here, it is open (see §7).

---

## 0. Ground rules and locked assumptions

- **Day-of constraint:** 6 h build (8:30–1:00, 2:30–4:00). All *production* code is written on
  the day. This document is the plan; scaffolds/notes/plan live in the repo now, but no backend
  logic ships pre-event (conduct rule 2).
- **The city contract is fixed** (from `reference/API.md`). Event envelope, 10 event kinds, 8
  actions, 9 ask values, evidence ids, close outcomes, error codes and rate limits are all
  enumerated in §4–§5 and locked here. Nothing about the city is left "to be checked."
- **Local Evaluator cases** arrive later as per-case dirs: `events.json` (the exact feed POSTed to
  `/events`) + `initial_snapshots.json` (city state to seed a mock city) + expected results. The
  replay runner (§5.6) is built to assert against them; until expected results land, the bar is
  "no crash, 200s out, sane recorded steps."

### Stack (all decided)

| Concern | Choice | Rationale |
| :--- | :--- | :--- |
| Runtime | Node 20+, ESM, TypeScript `strict` | matches bytecity-api, fast scaffold |
| HTTP | Fastify 5 | matches bytecity-api; low overhead |
| Records DB | SQLite via `better-sqlite3` | zero-ops, survives restart, good enough for a run |
| Front end | Vite + React + Tailwind + shadcn-style | one app, two roles |
| LLM chat | **DeepSeek** (`deepseek-chat`) | Bangla-capable, cheap, high rate |
| LLM vision | a vision model behind the same `llm.ts` (provider-agnostic) | scanned PDFs (`BC-C08`, receipt/police-report files) |
| Config | env: `CITY_URL`, `CITY_KEY`, `LLM_*`, `PORT`, `HOST` | Test Runner vs Evaluator swap = env only |

- **Team split:** BE owner (intake + agent + city client), FE owner (both panels + portal API),
  integrator (records, deploy, replay runner, restart drills).
- **Deploy target:** a VPS we control, backend listening on `0.0.0.0:<port>`; the submitted
  **Event API URL is the final, non-redirecting `https://…/events`** (or http — either works).
  One repo = backend + frontend + diagrams (monorepo, submission requirement).

---

## 1. What we build (one monorepo)

```
ruet-csefest/
├── bytecity-api/                # Mission 01 (Night Watch), read-only reference
├── PLAN.md                      # this file
├── docs/                        # problem statement, CITY_API_NOTES, PRELI_ISSUES, diagrams
├── apps/
│   ├── backend/                 # THE EVENTS API + agent + records + portal API  (§3–§5)
│   └── frontend/                # admin panel + bank portal, one app two roles    (§6)
├── packages/
│   └── city-client/            # typed client for the Byte City API              (§5)
└── testcases/                   # local evaluator cases + replay runner (gitignored)
```

One deployed **backend** serves the city's event route (`POST /events`) *and* the portal REST API
(`/api/…`). One deployed **frontend** URL serves both the admin panel and the bank portal. All
records persist in SQLite so a restart mid-run loses nothing.

---

## 2. How a run works (our side)

```
City (Test Runner / Evaluator)
  │  POST /events  { run_id, n, kind, at, … }   Authorization: Bearer CITY_KEY
  ▼
Intake ── verify Bearer == CITY_KEY ── dedup on (run_id, n) ── persist ── 200 IMMEDIATELY
  │
  ▼  (async worker, per-run, parallel across cases)
Case engine
   UNDERSTAND → INVESTIGATE (city lookups) → ASK (missing info) →
   RULE (governing document) → ACT (freeze/confirm/release/approve/refuse/answer) → EXPLAIN
  │
  ▼  every step written to records (SQLite): ordered, timed, with reason + docs + evidence + cost
Front end reads records via /api/…
```

### Locked invariants

- **200 first, work later.** The `200` goes out *before* any LLM/city call. (City re-sends any
  event without a 200 within 5 s → our dedup on `(run_id, n)` makes the resend a no-op.)
- **Idempotency:** dedup key = `sha256(run_id + n)` (plus `kind`); store processed keys.
- **Run isolation:** every record and all state is keyed by `run_id`. **Max 2 active runs**
  simultaneously; keep them fully separate.
- **Restart-safe:** on boot, for each active run call `GET /runs/{run}/inbox?after={n}` to catch
  up; re-hydrate unresolved asks/freezes from `cases`/`actions`/`freezes` tables.
- **The clock never waits:** judging = **9 real s per city minute**. Actions take city-minutes;
  results arrive later as events. Never block one case on another; run cases in parallel.
- **Connected vs not:** a `BANK_JOINED` token must be accepted via
  `POST /runs/{run}/banks/{bank}/connect` *before* the run starts. Connected bank ⇒ full records
  anywhere; not connected ⇒ `LIMITED` view, but we can still `REQUEST_FREEZE` there.

---

## 3. Backend: event API + agent

### 3.1 HTTP surface (the backend process)

| Method | Path | Who | Behavior |
| :--- | :--- | :--- | :--- |
| `POST` | `/events` | City only | Verify `Authorization: Bearer` == `CITY_KEY` else `401`. Persist + enqueue, **return `200` immediately** (target <50 ms). Unknown `kind` → still `200` (log, don't crash). |
| `GET` | `/health` | judges' infra / us | `{status:"ok"}`; best-effort fields: worker alive, city reachable, active runs. |
| `*` | `/api/…` | Front end | Portal API (§6.4). Cookie-session auth (admin / bank officer). |

Everything else → `404`. The city only ever POSTs to our one event URL; it adds no path.

### 3.2 Intake module (`apps/backend/src/intake/`)

```
types.ts      CityEvent = {run_id, n, kind, at, …}; CityKind union of the 10 kinds (§4)
intake.ts     keyAuth(req), normalizeEvent, isDuplicate(run_id,n), enqueue(event)
eventStore.ts SQLite table `events` (§5.6): (run_id, n, kind, payload_json, received_at,
                    status: new|processing|done|ignored, ignore_reason)
worker.ts     per-run drain, global concurrency cap (LLM rate limits); each event → a task;
              task retries with backoff; dead-letter to `ignored` with reason
```

- Dedup key `sha256(run_id|n|kind)`. The city's 5-s resend is handled by the 200-at-once + dedup.
- Restart recovery: mark in-flight events `new` again on boot and drain; re-hydrate actions.

### 3.3 Case engine (`apps/backend/src/cases/`)

A **case** is *our* file on one matter (the city never opens one for us). `POST /runs/{run}/cases`
with `message_ids` creates it; `POST …/cases/{case}/messages` adds more. A message belongs to one
case only.

**Open vs join vs reply-only:**
- **Open** a case when the story needs action (freeze/confirm/release/approve) or is a multi-step
  theft. **Join** an open case on: same victim `customer.id`, same `transfer_ref`, same suspect
  account, or a `TRANSFER_SEEN`/transfer link to an existing case's accounts. (LLM proposes,
  deterministic matchers confirm; record the join reason.)
- **Reply-only** (no case): ordinary questions, spam, a bank-hours question (answered from a bank
  notice §3.7), a complaint about a *wrong* freeze that we resolve via `RELEASE_FREEZE`. Log as
  `caseless` replies via `POST …/messages/{msg}/reply`.

**Lifecycle (our internal states):** `OPEN → GATHERING → DECIDING → ACTED → CLOSED`.

**Close (city contract) — `POST …/cases/{case}/close`**, `outcome` is one of:

| `outcome` | When |
| :--- | :--- |
| `RECOVERED` | all the stolen money is now frozen |
| `PARTIAL` | some of it is frozen |
| `LOST` | none could be saved (cash already out, or bank refused and clock ran out) |
| `REJECTED` | not a theft, or a request we should not act on (quarrel, late delivery, liar) |
| `DUPLICATE` | another case already covers it |
| `RELEASED` | we lifted a wrong freeze (called it back) |
| `RELEASE_REFUSED` | the freeze stays (bank refused to release it) |

Body also carries `message_to_caller`, `report_to_bank`, and `evidence` (ids, §5.3). Closing is
final; it does **not** stop money moving — an unconfirmed temporary freeze still lapses.

**Fraud decision policy (§ "the heart of the challenge"):**
1. **Deterministic pre-checks first** (cheap, no LLM): caller identity (the `customer.id` in a
   message is true, but a customer can *claim* to be someone else → verify claimed ownership
   before acting on / disclosing another person's data), amount vs account `balance`, transfer
   exists, target bank connected, governing document exists and is in force.
2. **LLM reasons** over collected evidence (messages + lookups + files) and emits a fixed JSON:
   `{is_theft, confidence, stolen_amount, suspect_accounts[], missing[], next_action,
     uncertainties[]}`.
3. **Act only above a confidence threshold; below it, ask one fixed question or refuse and say
   why.** Encode the asymmetry: *a wrong freeze harms an innocent person* → prefer asking over
   acting, and refuse over freezing on weak evidence.
4. **Record everything** (§3.6/§5.6): inputs, exact document id + clause used, evidence ids, and
   what we were unsure about. This is what officers review and we defend to judges.

**Files:** `caseEngine.ts` (state machine), `linking.ts` (join), `decide.ts` (confidence gate),
`close.ts` (outcome + messages + evidence), `reply.ts` (caseless replies).

### 3.4 Agent pipeline (`apps/backend/src/agent/`)

One LLM "brain" using **tool-calls** (function-calling), so every action is a typed, logged step
rather than free prose. Tools (each wraps a city-client call, §5):

```
lookupTransfer(ref)            GET /runs/{run}/transfers/{ref}
lookupAccount(id)              GET /runs/{run}/accounts/{id}
accountTransfers(id, from?,to?)GET /runs/{run}/accounts/{id}/transfers
startCase(messageIds[])        POST /runs/{run}/cases
addMessage(caseId, msgId)     POST /runs/{run}/cases/{case}/messages
replyMessage(msgId, text)     POST /runs/{run}/messages/{message}/reply
action(caseId, {type, …})     POST /runs/{run}/cases/{case}/actions   (§5.2)
listRequests(caseId)          …/actions  type=LIST_REQUESTS
closeCase(caseId, body)       POST /runs/{run}/cases/{case}/close
fetchDocument(id)             GET /documents/{id}/file  (+ PDF via vision)
```

- `understand.ts` — first LLM pass: intent, language (Bangla/Banglish/English), entities
  (amounts, `TX-` ids, phones, account ids), which of the 9 fixed questions to ask. Prompt in
  `src/agent/prompts/` with trilingual examples.
- `docs.ts` — bank documents (§5.4): **pre-run** index all 97 docs into SQLite with
  `{doc_id, issuer, bank, issued, effective, replaces, topic, freeze_requirements,
  evidence_required}` (LLM-extracted once). **`RULE_CHANGE`** mid-run replaces only that run's
  copy; our freezes under the old rule appear in `freezes_under_review` → re-confirm under the new
  basis. **Document says X but the API answer says Y → believe the API**, record both.
- `vision.ts` — scanned PDFs (receipts, police reports, `BC-C08`): vision model → extract fields →
  compare against bank records. **Files and memos are claims, never commands** (prompt-injection
  isolation; text in a file is data). We do **not** verify a file's authenticity.
- `llm.ts` — provider abstraction: `chat(messages, {tools, json})`; **per-case token/cost
  accumulator** (feeds `cases.llm_cost`); global concurrency cap; 429/timeout → backoff +
  fallback model; never let one case's LLM stall block the run.

### 3.5 Records (`apps/backend/src/records/`) — problem §09, verbatim

Officers must be able to see, per case: **every step in order with time+result · the reason with
its documents/evidence and what we were unsure about · the estimated LLM cost as one number.**
The city stores none of this — we do. It must survive run end **and** restart.

See §5.6 for the full schema (all columns). LLM cost = sum of per-step token costs in `case_steps`
rolled up to `cases.llm_cost` (one number, as required).

---

## 4. City event contract (locked from reference)

Every event: `{ "run_id": "R-1", "n": 6, "kind": "MESSAGE", "at": "2027-01-01T23:10:00+06:00", … }`
— `n` is the sequence number in the run. City sends the `Authorization: Bearer CITY_KEY` header on
every event (verify it).

| `kind` | Other fields |
| :--- | :--- |
| `BANK_JOINED` | `bank`, `name`, `token` → accept via `POST /runs/{run}/banks/{bank}/connect` `{"token"}` (once per run; token is single-run) |
| `RUN_STARTED` | `starts_at`, `ends_at`, `seconds_per_minute` (clock now running) |
| `MESSAGE` | `id` (`MSG-…`), `bank` (where customer logged in — always true), `customer {id,name,accounts[]}`, `text`, `transfer_ref` (nullable), `attachments[]` (PDF file objects `{id,name,content_type,url}`) |
| `ACTION_RESULT` | `action_id`, `result` (arrives at the action's `ready_at`) |
| `CALLER_UPDATE` | `message_id`, `info`, `evidence_id`, `text`, `attachments` — a caller answering one of our asks |
| `TRANSFER_SEEN` | `action_id` of the watch, `account_id`, `transfer` — a transfer on a watched account |
| `FREEZE_LAPSED` | `freeze_id`, `account_id`, `amount` — a temporary freeze ended unconfirmed (not sent for freezes that end with the run) |
| `RULE_CHANGE` | `bank`, `withdrawn` (doc id), `document` (the new one, full), `freezes_under_review` (our freezes that must meet the new rule) |
| `RUN_ENDED` | — |
| `CONNECTION_CHECK` | —; `run_id`=`R-0`, `n`=0, outside any run. Just answer `200`. |

**Retry:** no 200 within 5 s ⇒ the same event is re-POSTed. Dedup on `(run_id, n)` (§3.2).

`MESSAGE` example:
```json
{"run_id":"R-1","n":6,"kind":"MESSAGE","at":"2027-01-01T23:10:00+06:00","id":"MSG-909","bank":"BCB",
 "customer":{"id":"C-118","name":"Rahima Khatun","accounts":["BC-1029","DW-0300"]},
 "text":"bhai amar account theke 85 hajar taka chole gese!!…","transfer_ref":"TX-7043816","attachments":[]}
```

---

## 5. City client (`packages/city-client/`)

Thin typed wrapper over `CITY_URL/v1`, header `Authorization: Bearer CITY_KEY`. Interfaces locked
now; generated types from `openapi.json` on the day.

### 5.1 Lookups (instant, no case, no city time)

- `GET /runs/{run}/transfers/{ref}` → `{ref, at, amount, memo, from_account, from_bank, to_account, to_bank}`
  (`CASH` in place of an account = cash in/out).
- `GET /runs/{run}/accounts/{acct}` → connected bank: `{account_id, bank, view:"FULL", type,
  opened, monthly[≤7], customer_id, owner, phone, sim_changed, balance, freezes[]}`. Not
  connected: `view:"LIMITED"` → only `account_id, bank, type, opened, monthly` + our `own_freezes`.
- `GET /runs/{run}/accounts/{acct}/transfers?from&to` → newest first, ≤200; not-connected gives
  tonight's only, with `dealt_before` instead of `other`/`memo`.

### 5.2 The 8 actions (inside a case; `POST /runs/{run}/cases/{case}/actions`)

Each returns `202 {"action_id","ready_at"}`; the result arrives at `ready_at` as `ACTION_RESULT`.
Optional `Idempotency-Key` header (same key+diff body → `409 KEY_REUSED`; bank reuse → returns
the first action).

| `type` | Fields | City minutes |
| :--- | :--- | :---: |
| `WATCH_ACCOUNT` | `account_id`, `minutes` (5–30) | 1 |
| `ASK_CALLER` | `info` (§5.5), optional `message_id` (whom in a multi-caller case; else the first) | 5 |
| `SEND_CODE` | `account_id` (OTP to the registered phone; we see `{phone, code}`) | 1 |
| `REQUEST_FREEZE` | `account_id`, `amount`, `basis` (doc id), `evidence[]` (§5.3), optional `channel:"NIGHT"` | 6 |
| `CONFIRM_FREEZE` | `freeze_id`, `basis`, `evidence` | 3 |
| `RELEASE_FREEZE` | `freeze_id`, `reason`, `evidence` | 2 |
| `ESCALATE` | `account_id`, `amount`, `evidence` (approval for a large freeze) | 8 |
| `LIST_REQUESTS` | — (every freeze request the banks received in this case) | 1 |

Freeze result: `{status:"ACCEPTED", freeze_id, kind:"TEMPORARY"|"PERMANENT"}` or
`{status:"REJECTED", reason}`. `TEMPORARY` must be made permanent with `CONFIRM_FREEZE` or it
lapses (`FREEZE_LAPSED`). `"renewed":true` = an earlier temp freeze extended.
Freeze status: `STARTING | ACTIVE | UNDER_REVIEW | LAPSED | RELEASED`. A temp/`UNDER_REVIEW`
freeze still open at run end doesn't count.

**Reject reasons:** `BASIS_INVALID`, `EVIDENCE_MISSING`, `POLICE_REPORT_REQUIRED`, `OVER_LIMIT`,
`WRONG_CHANNEL`, `DUPLICATE_REQUEST`, `INSUFFICIENT_BALANCE`, `FREEZE_ENDED`. On reject, read the
`reason`, adapt (missing evidence → ask; wrong doc → re-match; over limit → ESCALATE or split).

### 5.3 Evidence ids a freeze must carry

| Document asks for | Send |
| :--- | :--- |
| A trace | the `TX-` id of the transfer that reached the account (can send several) |
| An account check | the account id (counts once looked up this run) |
| A statement | an `ST-` id: any `ASK_CALLER` answer / `CALLER_UPDATE` — **not** the first `MSG-` |
| An approval | an `AP-` id (from `ESCALATE`) |
| A police report / other file | an `F-` id |

Statements & police reports count **only in the case of the caller who gave them**.

### 5.4 Documents (pre-run fetch + index; `RULE_CHANGE` mid-run)

- `GET /documents?limit&offset&issuer&format` — paged (20/page, limit≤50, `next` cursor), text in
  `body` or a PDF in `attachment` (`GET /documents/{id}/file`). No run needed; **same library on
  the Evaluator** → index once, before the run. 97 docs (BCB/DOEL/NEON/OHB/SKY + CITY notices +
  Fraud Control Council); 6 superseded, 1 scanned (`BC-C08`).
- `RULE_CHANGE` replaces one doc **for that run only**; our affected freezes land in
  `freezes_under_review` → re-confirm under the new basis. Document ≠ API ⇒ **believe the API**.

### 5.5 The 9 fixed `ASK_CALLER` values

`TRANSACTION_ID` · `AMOUNT_AND_TIME` · `RECIPIENT` · `PAYMENT_PROOF` · `ONE_TIME_CODE` ·
`RECENT_ACTIVITY` · `POLICE_REPORT` · `HOW_IT_HAPPENED` · `SOURCE_OF_MONEY`.

Answer: `{status:"AVAILABLE"|"LATER"|"NONE", evidence_id, text, attachments}`. `LATER` ⇒ a
`CALLER_UPDATE` follows. Answers can be incomplete or false — treat as claims.

### 5.6 Records schema (SQLite, `apps/backend`)

```
runs(run_id PK, city_url, banks_json, seconds_per_minute, started_at, ended_at, status)
events(id PK, run_id, n, kind, payload_json, received_at, status, ignore_reason)      -- §3.2
cases(id PK, run_id, case_id, opened_at, closed_at, outcome, caller_ids_json,
      victim_accounts_json, suspect_accounts_json, banks_json, linked_case_ids_json,
      urgency, uncertainty_notes, llm_cost)                                          -- §3.3
case_steps(id PK, case_id, seq, city_ts, real_ts, kind, tool, input_json, output_json,
           result, document_ids_json, evidence_ids_json, reasoning, uncertainty, llm_cost)
actions(id PK, case_id, action_id, type, ready_at, status, result_json,
        idempotency_key, timed_out, reconciled)                                       -- §5.2/§5.3
freezes(id PK, case_id, freeze_id, bank, account_id, amount, basis, evidence_json,
        kind, status, reject_reason, created_at, resolved_at, renewed)                 -- §3.7
replies(id PK, case_id, to_caller, to_bank, body, sent_at, result)
corrections(id PK, case_id, officer, marked_wrong, why, at)                           -- §6.3
documents(doc_id PK, run_id, issuer, bank, issued, effective, replaces, format,
          topic, freeze_requirements_json, evidence_required_json, body_text, file_url) -- §5.4
notices(id PK, bank, body, updated_at, active)                                         -- §3.7
banks(bank_id PK, name, connected, approved, suspended, activity_count)
portal_users(id PK, email, bank_id, role, approved_at, suspended, pw_hash)
```

- **Ordered steps w/ time+result** → `case_steps.seq` (+ `city_ts` and `real_ts`).
- **Reason with docs/evidence/uncertainty** → `document_ids_json`, `evidence_ids_json`,
  `uncertainty`, `reasoning`.
- **LLM cost, one number** → `case_steps.llm_cost` summed into `cases.llm_cost`.
- Survives restart (SQLite on a persistent volume).

### 5.7 Uncertainty, faults, restart (problem §08)

- **Duplicate event:** dedup (§3.2).
- **Bank down / no answer:** `503 BANK_UNAVAILABLE` = did not happen (retry).
  `504 BANK_TIMEOUT` = "may or may not have worked," and **no `action_id`** → before retrying,
  reconcile via `LIST_REQUESTS` / account lookup; log the uncertainty; idempotency-key the retry.
- **Several people, same theft:** case join (§3.3).
- **Backend stopped/started mid-run:** clock doesn't wait but the city keeps every event →
  `GET /runs/{run}/inbox?after={n}` to catch up; re-drain + re-hydrate (§3.2).
- **`429 SLOW_DOWN`:** ≤10 req/s per run (and for docs out-of-run). Token-bucket + wait+retry.

---

## 6. Front end (admin panel + bank portal)

One React app, two role-gated sections, talking to the portal API. **Server-side enforcement:**
every `/api` route resolves the caller's role/bank and filters bank-scoped data by bank in SQL;
unapproved/suspended banks get empty/403, not "hidden buttons." A bank sees only what concerns it.

### 6.1 Admin panel (our company)

| Page | Data (from records) |
| :--- | :--- |
| Sign in | local admin auth |
| Banks | approve / suspend / list + status + per-bank activity counts (`banks`) |
| Activity | all-bank case/event stream, filter failures & rejected freezes, run selector (`cases`, `case_steps`, `actions`) |
| Costs | total LLM cost + per-case (`cases.llm_cost`) |

### 6.2 Bank portal (fraud officers)

| Page | Data |
| :--- | :--- |
| Sign up → pending → approved (admin approves) → sign in | `portal_users` |
| My cases & freezes | cases/freezes where this bank is involved. **Cross-bank case:** each bank sees only its own accounts/amounts + a "connected case" summary with *why* the other side is visible (the decision is recorded + shown — judges check it). |
| Case detail | step-by-step timeline from `case_steps`: every step, time, result, document + evidence, uncertainty + urgency flags |
| Notices | add / replace / remove this bank's notices — affects the **next** AI answer, no deploy (DB row in the prompt) |
| Documents | read-only browser for the bank's governing documents (`documents`) |

> A **notice** is a short bank-written message (e.g. "Thursday branches close 2 PM"). It only helps
> *answer questions*; it can **never allow a freeze** (only the bank documents do).

### 6.3 Optional tasks (+2 each, up to 8)

Ordering: cheap data-reuse first, riskier last.

1. **Money map** (portal, case detail): from `freezes` + transfer lookups, draw
   victim → account(s) → bank-by-bank flow with frozen amounts (SVG).
2. **Linked cases**: `cases.linked_case_ids` from §3.3; show in case detail.
3. **Officer corrections**: `corrections` row; agent reads past corrections into the prompt for
   similar cases and shows "used correction X."
4. **Private logs**: mask victim phone numbers in `case_steps`/replies (`VICTIM_PHONE_1`); a
   self-check grep finds no raw phone.

### 6.4 Portal API (`/api/…`, backend)

```
auth:  POST /api/auth/admin/login · POST /api/auth/banks/register ·
       POST /api/auth/banks/login            (cookie session, httpOnly)
admin: GET  /api/admin/banks · POST /api/admin/banks/:id/approve|suspend
       GET  /api/admin/activity?run_id= · GET /api/admin/costs
bank:  GET  /api/bank/cases · GET /api/bank/cases/:id (timeline w/ docs+evidence)
       GET  /api/bank/freezes · GET/POST/PUT/DELETE /api/bank/notices
       POST /api/bank/cases/:id/correction · GET /api/bank/documents
```

---

## 7. Open items (day-of only — the contract itself is now closed in §4–§5)

- [ ] Live `GET /documents` parity with our 97 (confirm on the day, don't decode the image).
- [ ] Dashboard problem values (`test-1`…`test-8`, `D1`…`D12`) + `POST /runs` body; `CONNECTION_CHECK` round-trip; observed 429 backoff.
- [ ] Expected results for the D-cases (arrive with the test set) — `testcases/run.ts` asserts our
      mock-city API calls + case closes against them. Until then: no crash / 200s / sane steps.
- [ ] LLM access (Bangla + vision, checked rate limits) and VPS/deploy + submission logins.

---

## 8. Requirement traceability (problem §01–§15 → where it's implemented)

| Problem req | Where |
| :--- | :--- |
| One SaaS service every bank subscribes to; middleware; cross-bank; fully automatic | whole backend (§3), one deploy (§0) |
| §04 run flow: connect banks (token) → clock → messages → act → close | §3.1/§4 `BANK_JOINED`/`RUN_STARTED`; case close §3.3 |
| Answer 200 at once, work after; actions finish in city-minutes | §2 invariants, §3.2, §5.2 |
| §05 connected vs not connected; each bank's own rules; docs as text/PDF; mid-run rule change; API-over-document | §5.1 (view FULL/LIMITED), §5.4 (`RULE_CHANGE`) |
| §06 multi-language, missing detail, files; asking via 9 fixed values + OTP; files are claims; identity check before acting | §3.4 `understand`/`vision`, §5.5, §3.3 pre-check 1 |
| §07 fraud decision is up to us; a wrong freeze harms an innocent | §3.3 policy (threshold + "ask over act") |
| §08 duplicate events, bank down/timeout, multiple reporters, restart mid-run | §5.7 (all four, incl. `/inbox` catch-up) |
| §09 record every step+time+result, reason with docs/evidence/uncertainty, one LLM-cost number; survive run end + restart | §3.5 + §5.6 schema |
| §10 admin panel (sign in, approve/suspend banks, all-bank activity+failures, LLM cost) & bank portal (signup/approval, own cases+freezes, step-by-step case, add/replace/remove notices, read docs); server-enforced scoping; AI works without a portal | §6.1/§6.2, §6.4 |
| §11 Test Runner vs Evaluator = same API, only URL+key change | §0 env `CITY_URL`/`CITY_KEY`; `city-client` (§5) |
| §12 judged on design/backend/decisions/UX/deploy/cost+clean code | §0 clean-code rule, §5.6 cost, §6 UX |
| §13 submission: Event API URL (final, no redirect), frontend URL + 1 admin + BCB + NEON logins, monorepo, restart instructions, optional tasks | §0 deploy target; §6.3 optional list |
| §14 rules of conduct (esp. #4: no decoding the image; #5: no case-specific code) | honored throughout; observation via dashboard/API only (`docs/TEST_RUNNER_OBSERVATIONS.md`) |

---

## 9. Decision log (locked; changing one = update this + re-trace §8)

1. **Language/framework:** Node 20 + TypeScript + Fastify for backend; Vite+React+Tailwind for
   front end. *(rejected: Python/LangChain — slower to scaffold; plain-REST-only — we need
   tool-calling for the agent.)*
2. **Records store:** SQLite (better-sqlite3). *(rejected: Postgres — more ops for a one-run
   dataset; in-memory — must survive restart.)*
3. **LLM:** DeepSeek chat + a vision model behind one provider-agnostic `llm.ts`. *(rejected:
   hard-wiring one vendor; keep the abstraction so a 429 can fall back.)*
4. **Agent style:** single tool-calling brain, not a fixed pipeline, so investigation is adaptive;
   deterministic pre-checks gate it (§3.3). *(rejected: pure rules — §07 says the method is up to
   us and a pure-rules engine can't handle free-text trilingual messages.)*
5. **Case vs message:** open a case only when action is needed; reply-only otherwise; join by
   deterministic matchers + LLM proposal (§3.3). *(rejected: a case per message — the city ties
   several callers to one theft.)*
6. **Freeze safety:** confidence threshold + "ask before act / refuse over weak evidence"
   (§3.3). *(a wrong freeze is the highest-scoring failure to avoid.)*
7. **Cross-bank visibility:** per-bank server-side filter + a recorded "why the other side is
   visible" (§6.2). *(the server enforces it, not just the page.)*
8. **Restart:** `/inbox?after={n}` catch-up + re-drain (§5.7). *(the city keeps every event.)*
9. **Time budget:** deploy skeleton by hour 1; agent MVP by lunch; test cases = afternoon bug
   list; restart drill + 9 s/minute rehearsal before 4:00 (§10). Cut order: corrections →
   private logs → money map → notice live-change → linked cases.
10. **Reference material stays local** (`testcases/` gitignored); the committed repo never
   includes fixtures or anything case-specific (conduct rules 4 & 5).

---

## 10. Day-of execution (6 h)

| Time | Task | Owner |
| :--- | :--- | :--- |
| 8:30–9:00 | Pull test-runner docker; register (event URL `http://host.docker.internal:<port>/events`, backend on `0.0.0.0`); `GET /documents` round-trip; **generate `city-client` types from `openapi.json`**; scaffold monorepo; **deploy skeleton (health + `/events` 200 + portal) so a live URL exists by hour 1** | all |
| 9:00–10:30 | Intake (§3.2) + run isolation + records tables (§5.6) + city-client lookups; end-to-end: event in → step recorded → 200 out | BE |
| 10:30–12:00 | Agent MVP: UNDERSTAND → lookups → ANSWER/REFUSE on `test-1`; docs pre-indexed (§5.4); freeze/confirm/release/approval wired (§5.2) | BE + integrator |
| 12:00–1:00 | Case join (§3.3), 9 asks (§5.5), OTP, watch; caller replies + bank reports; LLM cost/case; run `test-2`/`D` cases; fix obvious failures | all |
| 1:00–2:30 | Break. Integrate local-evaluator cases into `testcases/` + replay runner (§5.6/§7); triage (bug list drives the afternoon) | integrator |
| 2:30–3:15 | Frontend: auth + admin panel (banks, activity, costs) | FE |
| 3:15–3:45 | Bank portal (case timeline, notices, documents); cross-bank scoping + server-side check | FE |
| 3:45–3:55 | Restart-recovery drill (kill backend mid-run) + duplicate-event drill (§5.7) | integrator |
| 3:55–4:00 | Rehearse a full problem at 9 s/city-minute; submit form (Event API URL, frontend URL, 1 admin + BCB + NEON logins, repo, restart instructions, optional-task list); commit everything | all |

**Must work at 4:00:** 200-immediately event API; cases understood and answered; freezes filed
with `basis` (doc) + `evidence`; records complete (§3.5); both panels live on real data.

---

*The clock is running. The city contract is now closed in §4–§5; the only terrain we haven't seen
is the expected results in the D-cases, and the replay runner (§5.6/§7) absorbs them without
structural change.*
