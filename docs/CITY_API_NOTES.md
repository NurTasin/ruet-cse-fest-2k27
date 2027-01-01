# CITY_API_NOTES

> Distilled facts about the Byte City API. **Full source of truth: `testcases/reference/API.md`**
> (plus `API_DOCS.md` and `openapi.json` in the same folder, extracted from `reference.zip`).
> `packages/city-client` types are generated from these.
>
> Note: `testcases/` is gitignored (local evaluator material). Before the event, the team must
> re-copy the reference files into the deployed repo (or keep `API.md` committed separately) so
> the day-of scaffold can read it — see PLAN.md §5 Phase 0.

## Resolved (previously open, PLAN.md §7)

### 1. Event envelope (`POST /events`)

Every event: `{ run_id, n, kind, at }` — `n` is the event's sequence number in the run.
`Authorization: Bearer <CITY_KEY>` on every event, both directions.

| `kind` | Other fields |
| :--- | :--- |
| `BANK_JOINED` | `bank`, `name`, `token` → we answer via `POST /runs/{run}/banks/{bank}/connect` with `{"token"}` (once per run) |
| `RUN_STARTED` | `starts_at`, `ends_at`, `seconds_per_minute` |
| `MESSAGE` | `id` (MSG-…), `bank` (where customer logged in — always true), `customer` (`id`, `name`, `accounts[]`), `text`, `transfer_ref` (nullable), `attachments[]` (PDF file objects) |
| `ACTION_RESULT` | `action_id`, `result` |
| `CALLER_UPDATE` | `message_id`, `info`, `evidence_id`, `text`, `attachments` (a caller answering one of our asks) |
| `TRANSFER_SEEN` | `action_id` of the watch, `account_id`, `transfer` |
| `FREEZE_LAPSED` | `freeze_id`, `account_id`, `amount` (temporary freeze ended unconfirmed) |
| `RULE_CHANGE` | `bank`, `withdrawn` (doc id), `document` (new one, full), `freezes_under_review` (our freezes that must meet the new rule) |
| `RUN_ENDED` | none |
| `CONNECTION_CHECK` | none. `run_id` = `R-0`, `n` = 0. Just answer 200. |

**Retry rule:** city re-sends any event without a 200 within 5 s → our dedup key is
`(run_id, n, kind, id-or-payload-hash)`; store processed `(run_id, n)` in `eventStore`.

### 2. City API endpoints (all under `CITY_URL/v1`, Bearer key; 10 req/s per run, 429 on excess)

Read (instant, no case needed):
- `GET /documents?limit&offset&issuer&format` — bank document library (text or PDF attachment; paged, `next` cursor). Works before any run; **same on the Evaluator** → pre-fetch & index.
- `GET /documents/{id}/file` — PDF of a doc with an `attachment`.
- `GET /runs/{run}` — city time, status (`JOINING`/`RUNNING`/`ENDED`), messages, cases.
- `GET /runs/{run}/inbox?after={n}` — every event after `n`, in order. **Restart catch-up.**
- `GET /runs/{run}/documents?...` — docs as they stand in this run (`withdrawn_at` set when withdrawn tonight; a rule change belongs to that run only).
- `GET /runs/{run}/transfers/{tx}` — one transfer `{ref, at, amount, memo, from_account/bank, to_account/bank}`; `CASH` = cash in/out.
- `GET /runs/{run}/accounts/{acct}` — one account; `view: FULL` (connected bank) or `LIMITED` (others: only `account_id, bank, type, opened, monthly` + our `own_freezes`).
- `GET /runs/{run}/accounts/{acct}/transfers?from&to` — newest first, ≤200.

Cases:
- `POST /runs/{run}/cases` `{"message_ids":[...]}` → `case_id`. A message is in one case only.
- `POST /runs/{run}/cases/{case}/messages` `{"message_id"}` — add another about the same matter.
- `POST /runs/{run}/cases/{case}/actions` — see actions. 202 → `{action_id, ready_at}`; result arrives at `ready_at` as `ACTION_RESULT`.
- `POST /runs/{run}/cases/{case}/close` `{"outcome","message_to_caller","report_to_bank","evidence"}` — final.
- `POST /runs/{run}/messages/{msg}/reply` `{"message"}` — answer a message that needs no case.

Outcomes: `RECOVERED` | `PARTIAL` | `LOST` | `REJECTED` | `DUPLICATE` | `RELEASED` | `RELEASE_REFUSED`.

### 3. The 8 action types (inside a case; each has a city-minute delay)

| `type` | Fields | Minutes |
| :--- | :--- | ---: |
| `WATCH_ACCOUNT` | `account_id`, `minutes` (5–30) | 1 |
| `ASK_CALLER` | `info` (9 values, §4), optional `message_id` (whom in a multi-caller case) | 5 |
| `SEND_CODE` | `account_id` → code to registered phone; we see it: `{phone, code}` | 1 |
| `REQUEST_FREEZE` | `account_id`, `amount`, `basis` (document id), `evidence[]`, optional `channel` (`"NIGHT"`) | 6 |
| `CONFIRM_FREEZE` | `freeze_id`, `basis`, `evidence` | 3 |
| `RELEASE_FREEZE` | `freeze_id`, `reason`, `evidence` | 2 |
| `ESCALATE` | `account_id`, `amount`, `evidence` → approval for large freezes | 8 |
| `LIST_REQUESTS` | none — all freeze requests the banks received in this case | 1 |

Freeze result: `{status: ACCEPTED|REJECTED, freeze_id, kind: TEMPORARY|PERMANENT}`;
temporary freezes lapse (`FREEZE_LAPSED`) unless confirmed. Statuses: `STARTING` `ACTIVE`
`UNDER_REVIEW` `LAPSED` `RELEASED`. Reject reasons: `BASIS_INVALID`, `EVIDENCE_MISSING`,
`POLICE_REPORT_REQUIRED`, `OVER_LIMIT`, `WRONG_CHANNEL`, `DUPLICATE_REQUEST`,
`INSUFFICIENT_BALANCE`, `FREEZE_ENDED`.

**Evidence ids:** transfer trace → `TX-…` (can send several); account check → account id
(counts once looked up this run); statement → `ST-…` (any ASK_CALLER answer / CALLER_UPDATE,
**not** the first MSG); approval → `AP-…` (from ESCALATE); police report/file → `F-…`.
Statements & police reports count only in the case of the caller who gave them.

`Idempotency-Key` header supported on actions: same key + different body → 409 `KEY_REUSED`;
bank reuses → returns the first action. `BANK_TIMEOUT` (504): no `action_id`, "may or may not
have worked" → reconcile via `LIST_REQUESTS` / account lookup before retrying.

### 4. The 9 fixed ASK_CALLER values

`TRANSACTION_ID` | `AMOUNT_AND_TIME` | `RECIPIENT` | `PAYMENT_PROOF` | `ONE_TIME_CODE` |
`RECENT_ACTIVITY` | `POLICE_REPORT` | `HOW_IT_HAPPENED` | `SOURCE_OF_MONEY`

Answer shape: `{status: AVAILABLE|LATER|NONE, evidence_id, text, attachments}`. `LATER` →
a `CALLER_UPDATE` follows.

### 5. Documents

- 97 docs across issuers BCB / DOEL / NEON / OHB / SKY + CITY notices + Fraud Control Council
  (see `testcases/reference/DOCUMENTS_INDEX.md`). 6 superseded, 1 scanned PDF (`BC-C08`,
  rendered pages in `documents/scanned_pages/`).
- Each doc: `{id, issuer, title, issued, effective, replaces, body | attachment}`.
  **Only ACTIVE docs may be a freeze `basis`; check `replaces`/`withdrawn_at` for a doc in force.**
- `RULE_CHANGE` mid-run: new doc for that run only; our freezes under the old rule appear in
  `freezes_under_review` → re-confirm under the new basis.
- "Document says X, API answer says Y → believe the API."

### 6. Local evaluator case format (confirmed by D1/D2)

Per case dir:
- `events.json` — the ordered event feed exactly as posted to our `/events` (D1/D2:
  4× `BANK_JOINED` → `RUN_STARTED` → `MESSAGE`).
- `initial_snapshots.json` — city state the evaluator seeds: `accounts{}` (per account: `info`
  = account record + `transfers` = account's transfer list), `transfers{}` (individual transfer
  records), `files[]`.

The replay runner (`testcases/run.ts`, day-of) must: seed a mock city from snapshots, replay
`events.json` into our backend at the event URL, record our API calls (from the mock) and
compare against expected actions/outcomes. The D-case expected answers arrive with the cases.

## Still open on the day (fill in from the live test runner dashboard)

- `POST /runs` body: `{"problem", "team_url", "seconds_per_minute"}` — confirm `problem`
  values (`test-1`…`test-8`, `D1`…`D12`) against the dashboard.
- Whether D-cases arrive as single-`MESSAGE` runs (D1/D2 suggest yes: 4 banks join, one case).
- Exact 429 backoff expectations and `GET /runs/{run}` message/case shapes.
