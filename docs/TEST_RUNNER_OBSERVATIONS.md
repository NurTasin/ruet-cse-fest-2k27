# TEST_RUNNER_OBSERVATIONS

> Filled in while running problems **through the dashboard / API only** — the sanctioned channel
> (conduct rules 3 & 4: never open or decode the container's files; rule 5: never hard-code
> anything specific to a particular problem, person or account into our system).
>
> These are notes about *city behavior*, for human understanding. They must not become
> case-specific shortcuts in `apps/backend`.

## Setup (once, Phase 0)

- [ ] `docker pull naim145/byte-city-test-runner` (+ `--platform linux/amd64` on ARM Macs)
- [ ] `docker run --rm -p 127.0.0.1:12027:12027 --add-host=host.docker.internal:host-gateway …`
- [ ] Register team on `http://localhost:12027` with event URL
      `http://host.docker.internal:<port>/events` (backend listens on `0.0.0.0`)
- [ ] Note `CITY_KEY` (dashboard shows it; same team reference → same key across containers)
- [ ] `GET /v1/documents` round-trips with our key (200, paged, 97 docs — matches `DOCUMENTS_INDEX.md`? any parity gap?)

## Per problem (watch the live log, record what the city *did*)

- [ ] `test-1` → … → `test-6`: for each, note which banks joined, how many messages/cases,
      which freezes were `ACCEPTED` vs `REJECTED` and **why** (the `reason` codes in practice),
      and which document id each bank cited as `basis`.
- [ ] `test-7`, `test-8` (the full ones): same, at slowed clock first, then 9 s/minute.
- [ ] `D1`…`D12`: single-case behavior — does the city accept our `CONFIRM_FREEZE` `basis`/
      `evidence` combos? What does `RULE_CHANGE` look like live, if it fires?
- [ ] Retry/replay behavior: dashboard "Send again" on a sent event → our dedup must hold.
- [ ] Stop backend mid-run → restart → `GET /runs/{run}/inbox?after={n}` catch-up works.
- [ ] `429` backoff: confirm the 10 req/s limit in practice.

## What to note per rejection (feeds the agent, generically)

| Observed `reason` | What we did / what the city wanted | Doc id cited |
| :--- | :--- | :--- |
| `EVIDENCE_MISSING` | | |
| `BASIS_INVALID` | | |
| `POLICE_REPORT_REQUIRED` | | |
| `OVER_LIMIT` | | |
| `WRONG_CHANNEL` | | |
| `DUPLICATE_REQUEST` | | |
| `INSUFFICIENT_BALANCE` | | |

## Standing checks before submission

- [ ] One full run at 9 s per city minute, end to end, no intervention.
- [ ] Live log shows no `BANK_TIMEOUT` handling failures; `LIST_REQUESTS` reconcile after
      timeouts works.
- [ ] Every `RULE_CHANGE` observed got re-confirmed under the new basis where required.
