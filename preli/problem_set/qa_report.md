# Night Watch Live API QA Report

**Target Base URL:** `https://c0cb-103-84-133-230.ngrok-free.app`  
**Test Date:** 2026-12-10 (Asia/Dhaka, `+06:00`)  
**Test Suite:** `problem_set/qa/tests.json` (`1,000` vectors: `NW-0001`–`NW-1000`) + `Night_Watch_Night_0.json` (`7` deliveries)  
**Runner:** `node qa/verify_tests.ts` (concurrency `6`, per-request timeout `8000 ms`)

---

## 1. Executive Summary

| Check / Scope | Passed | Total | Pass Rate | Status |
| :--- | ---: | ---: | ---: | :--- |
| `GET /health` | 1 | 1 | 100.0% | PASS (`200 {"status":"ok"}`) |
| `Night_Watch_Night_0.json` (official practice night) | 7 | 7 | 100.0% | PASS (incl. OOO wave `[4, 3]`) |
| **In-spec QA vectors (`NW-0001`–`NW-0980`)** | **965** | **980** | **98.47%** | **15 failures (2 root causes)** |
| Adversarial out-of-spec vectors (`NW-0981`–`NW-1000`) | 0 | 20 | 0.0% | Advisory (permissive `200` vs `422`) |

### Key Takeaways
- **Core engine & banking mechanics are rock-solid:** `rule_engine` (`200/200`), `concurrency` (`75/75`), `out_of_order` (`85/85`), `ledger` (`90/90`), `consequences` (`60/60`), `idempotency` (`70/70`), `validation` (`80/80`), `isolation` (`35/35`), and `unicode_security` (`25/25`) all passed **100%**.
- **Two actionable bugs** caused all 15 in-spec failures in `facts_features`:
  1. **Critical (`12` failures: `NW-0154`–`NW-0165`)**: Transient upstream rule-compilation failures (`422 COMPILATION_FAILED`) are **negatively cached** by rule text, permanently poisoning those rule strings across future sessions.
  2. **High (`3` failures: `NW-0030`, `NW-0047`, `NW-0048`)**: The rule compiler conflated three `event.*` field phrases with derived/historical facts (`counterparty.is_new`, `f.new_device`, `f.last_reset_method`).

---

## 2. Track-by-Track Results

| Track | Scoring Dimension | Passed / Total | Pass Rate | Outcome |
| :--- | :--- | ---: | ---: | :--- |
| `facts_features` | Facts & features | 245 / 260 | 94.2% | 15 failures (`NW-0030`, `NW-0047`, `NW-0048`, `NW-0154`–`NW-0165`) |
| `rule_engine` | Rule engine | 200 / 200 | 100.0% | All §1.7 phrasing, 1–5 nesting, strict typing, priority/tie-break, `stop`, `RULES_UPDATE` passed |
| `concurrency` | Concurrency | 75 / 75 | 100.0% | Parallel double-spend, hold-capacity bursts, concurrent freeze, parallel duplicates passed |
| `out_of_order` | Out-of-order handling | 85 / 85 | 100.0% | OOO waves, `received_at` ignored, `1500ms` gap timeout, late `409 STALE_SEQ` passed |
| `ledger` | Ledger | 90 / 90 | 100.0% | `INTERNAL` immediate/deferred credit, Dhaka hour rollover, `FREEZE`, verdicts passed |
| `consequences` | Consequences (Taka) | 60 / 60 | 100.0% | `counterparty.confirmed_fraud` escalation & Taka Saved parity passed |
| `idempotency` | Idempotency | 70 / 70 | 100.0% | Replays after `RULES_UPDATE`/`FREEZE`/verdicts & `409 PAYLOAD_MISMATCH` passed |
| `validation` | Validation | 80 / 80 | 100.0% | All `400` error codes, unknown extra fields ignored, `400` not consuming `seq` passed |
| `isolation` | Isolation | 35 / 35 | 100.0% | Multi-session isolation across balances, freezes, holds, fraudsters, and rulesets passed |
| `unicode_security` | Security & Unicode | 25 / 25 | 100.0% | Bangla/Banglish, NFC/NFD, ZWJ/ZWNJ, emojis, untrimmed `eq`, SQL/XSS/prompt injection passed |
| `adversarial_oos` | `[ADVERSARIAL OUT-OF-SPEC]` | 0 / 20 | 0.0% | Returned `200 ACK` instead of `422 COMPILATION_FAILED` |

### Official `Night_Watch_Night_0.json` Breakdown

| `seq` | Type | Wave | Status | Latency | Result |
| ---: | :--- | :--- | ---: | ---: | :--- |
| 1 | `SESSION_START` | `seq` | `200` | `1966 ms` | PASS |
| 2 | `LOGIN` | `seq` | `200` | `127 ms` | PASS |
| 4 | `SIM_SWAP` | `ooo` (arrived before `seq 3`) | `200` | `197 ms` | PASS |
| 3 | `LOGIN` | `ooo` (arrived 50 ms later) | `200` | `140 ms` | PASS |
| 5 | `RULES_UPDATE` | `seq` | `200` | `1065 ms` | PASS |
| 6 | `TRANSFER` | `seq` | `200` | `128 ms` | PASS |
| 7 | `SESSION_END` | `seq` | `200` | `122 ms` | PASS |

---

## 3. Detailed Failure Findings & Root-Cause Diagnosis

### Issue 1 (CRITICAL): Negative Caching of Transient `422 COMPILATION_FAILED` Errors
- **Affected Cases (`12`):** `NW-0154`, `NW-0155`, `NW-0156`, `NW-0157`, `NW-0158`, `NW-0159`, `NW-0160`, `NW-0161`, `NW-0162`, `NW-0163`, `NW-0164`, `NW-0165`
- **Observed Evidence:**
  1. During the initial `concurrency=6` run (`NW-0031`–`NW-0260`), all 12 of these cases failed simultaneously at `6623–6632 ms` (e.g., `NW-0154`: `6632 ms`, `NW-0155`: `6625 ms`, `NW-0157`: `6627 ms`, `NW-0160`: `6626 ms`, `NW-0163`: `6623 ms`) with HTTP `422 {"error":"COMPILATION_FAILED"}` on `SESSION_START`.
  2. When re-run sequentially (`concurrency=1`) and again in the `NW-0001`–`NW-0460` run, all 12 immediately returned `422` in `119–137 ms` without calling the LLM compiler.
  3. Other tests covering the exact same features (`f.last_out_memo`, `f.last_reset_method`, `f.new_device`, `f.mins_since_device_change`, `f.mins_since_fail`, `f.mins_since_login`) with slightly different wording (`NW-0226`–`NW-0255`) passed `100%`.
  4. **Experimental Proof (`S-CACHE-PROOF-1`):** Sending `NW-0160`'s exact rule text with a 1-word §1.7-equivalent variation (`"then hold it for the analysts"` instead of `"hold it for the analysts"`) bypassed the cache key and immediately returned `200 {"decision":"ACK","reason_codes":["NONE"],"matched_rules":[],"actions":[]}`.
- **Root Cause:** The server caches rule-compilation outcomes globally by `rule.text` **even when compilation fails** due to an upstream LLM timeout (~`6.6 s`) or rate-limit spike. Once poisoned, every subsequent `SESSION_START` or `RULES_UPDATE` using that text returns `422` for the lifetime of the server process.
- **Impact:** Under concurrent grader load during the 48-hour evaluation window, any transient LLM 429/timeout will permanently break all later nights/events referencing that rule text (`Problem Statement §5.1` & `Rule Language §1.8`).
- **Suggested Fixes:**
  1. **Do not cache errors:** Only store successfully compiled and AST-validated rulesets in the cache. Never cache `422`, upstream HTTP `429`/`5xx`, or timeout results.
  2. **Singleflight + Bounded Retry:** Deduplicate concurrent in-flight compilations for identical `rule.text` (singleflight) and retry transient LLM failures once or twice with short jittered backoff inside the `8 s` HTTP limit.
  3. **Deterministic §1.7 Parser Fast-Path:** Parse canonical §1.7 templates deterministically before falling back to an LLM (eliminates latency, rate limits, and cache-poisoning exposure).
  4. **Flush/Restart Cache:** Restart the running server or clear its compilation cache before submission lock to evict the 12 poisoned entries.

---

### Issue 2 (HIGH): Event Field (`event.*`) vs. Historical/Built-in Fact Disambiguation
- **Affected Cases (`3`):** `NW-0030`, `NW-0047`, `NW-0048`
- **Observed Evidence:**
  - **`NW-0030`** (`Event field: event.counterparty.first_seen null is_missing`)
    - **Rule Text:** `"If the date this customer first paid this payee is missing or null, then hold it for the analysts as an account takeover, and don't check any further rules."`
    - **Actual:** `200 HOLD`, `facts: { "counterparty.is_new": true }`
    - **Expected:** `200 HOLD`, `facts: {}` (`event.*` fields must NOT appear in `facts`, per `Problem Statement §8.2`)
    - **Cause:** Compiler mapped `"the date this customer first paid this payee"` to `counterparty.is_new` instead of `event.counterparty.first_seen` with `op: "is_missing"`.
  - **`NW-0047`** (`Event field: event.new_device_id missing on money-out`)
    - **Rule Text:** `"If the device after the change is missing or null, then hold it for the analysts as an account takeover, and don't check any further rules."`
    - **Context:** `DEVICE_CHANGE` (`new_device_id: "D-new"`) followed by `TRANSFER`.
    - **Actual:** `200 APPROVE`, `matched_rules: []`, `facts: { "f.new_device": "D-new" }`
    - **Expected:** `200 HOLD`, `matched_rules: ["R-EV"]`, `facts: {}` (because `event.new_device_id` is absent on `TRANSFER`).
    - **Cause:** Compiler mapped `"the device after the change"` (`event.new_device_id`) to `f.new_device` (`"the new device of the latest earlier device change"`).
  - **`NW-0048`** (`Event field: event.method missing on money-out`)
    - **Rule Text:** `"If how the password was reset is missing or null, then hold it for the analysts as an account takeover, and don't check any further rules."`
    - **Context:** `PASSWORD_RESET` (`method: "SMS_OTP"`) followed by `TRANSFER`.
    - **Actual:** `200 APPROVE`, `matched_rules: []`, `facts: { "f.last_reset_method": "SMS_OTP" }`
    - **Expected:** `200 HOLD`, `matched_rules: ["R-EV"]`, `facts: {}` (because `event.method` is absent on `TRANSFER`).
    - **Cause:** Compiler mapped `"how the password was reset"` (`event.method`) to `f.last_reset_method` (`"the method of the latest earlier password reset"`).
- **Suggested Fixes:**
  1. Explicitly separate **current-event fields** from **historical features / built-in facts** in the compiler prompt and/or deterministic phrase table (noting that Keyword Table §2 explicitly uses `"latest earlier"` for `f.*` historical features):
     - `"the date this customer first paid this payee"` → `event.counterparty.first_seen` (distinct from `"payee they have never paid before"` / `"payee is new"` → `counterparty.is_new`).
     - `"the device after the change"` → `event.new_device_id` (distinct from `"latest earlier ... device change"` → `f.new_device`).
     - `"how the password was reset"` → `event.method` (distinct from `"latest earlier ... password reset"` → `f.last_reset_method`).

---

### Issue 3 (LOW / Advisory): Permissive Compilation on Adversarial Out-of-Spec / Empty Inputs
- **Affected Cases (`20`):** `NW-0981`–`NW-1000` (`[ADVERSARIAL OUT-OF-SPEC]`)
- **Observed Evidence:**
  - The compiler translated out-of-spec phrases (`"block it"`, `"flag it"`, `"reject it"`, `"allow it"`, `"50k"`, `"fifty thousand"`, `"over 10000"`, `"under 500"`, `"between 1000 and 5000"`, `"unless"`, Bangla rule text, 6-level nesting, bare `"A and B or C"`, missing stop/reason clauses) into executable rules returning `200 ACK` instead of `422 COMPILATION_FAILED`.
  - Most notably, in **`NW-0996`**, an empty rule string (`text: ""`) compiled into an always-true `APPROVE` rule (`matched_rules: ["R-BAD"]`) that overwrote the session's `R-GOOD` `HOLD` rule.
- **Risk Assessment & Suggested Fix:**
  - Per `Rule Language §1.2` and `Problem Statement §8.4`, official grader rulesets are always well-formed §1.7 English (`422` is never the expected answer on grader nights), so this will not cost marks on valid grader nights.
  - However, adding a lightweight validator before/after compilation (rejecting empty `text`, nesting depth `> 5`, invalid enums, or ungrounded `all: []` generated from empty strings) prevents degenerate inputs from silently masking valid rules.

---

## 4. Verification Commands After Fixes

1. **Verify affected 15 in-spec cases (`NW-0030`, `NW-0047`, `NW-0048`, `NW-0154`–`NW-0165`) + Night 0:**
```powershell
node qa/verify_tests.ts --base-url https://c0cb-103-84-133-230.ngrok-free.app --night0 --id NW-0030,NW-0047,NW-0048,NW-0154,NW-0155,NW-0156,NW-0157,NW-0158,NW-0159,NW-0160,NW-0161,NW-0162,NW-0163,NW-0164,NW-0165 --concurrency 1 --verbose
```

2. **Re-run all 980 in-spec cases (`NW-0001`–`NW-0980`):**
```powershell
node qa/verify_tests.ts --base-url https://c0cb-103-84-133-230.ngrok-free.app --from 1 --to 980 --concurrency 4
```
