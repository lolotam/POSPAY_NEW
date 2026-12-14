# Quickstart and Verification: Salon 4.8 — Attendance Location, Shifts and Lateness

**Purpose** — Future implementation evidence for [spec.md](spec.md). No implementation or passing run is claimed. Use [data-model.md](data-model.md) and [plan.md](plan.md) for the schema and access matrix.

## 1. Independent environment

1. On the assigned implementation branch confirm 011 clock, window, settings, history and manager contracts are present. Check package versions, installed Next.js guides and the local ui-sdk instructions before implementation. No production data, credentials, shared databases or outbound messages.
2. Build an isolated PGlite instance using `src/lib/db/test-support/replay-migrations.ts`. Replay from empty and from the immediately preceding schema with existing history. Use the real application role and tenant context. Control the database recording clock in test fixtures. Never expose a production clock override.
3. Write tests before each behaviour. Capture the expected failure and then run the targeted suites. For example after adding the suites run `npx jest --ci --runInBand src/lib/attendance/__tests__ src/lib/db/__tests__/attendance-controls-migration.pglite.test.ts`. Run API, UI and deletion suites separately before the full gates.
4. Exercise persistence, retries and rollback on PGlite. For a real blocking race that PGlite cannot reproduce use only a local disposable PostgreSQL database and `*.pg.test.ts`. Follow `src/lib/pos/__tests__/shift-cash-concurrency.pg.test.ts`. Hold transaction A after locks, start B, demonstrate waiting, then commit or abort A and verify B against a fresh read. Reverse order and destroy only the test database.

## 2. Fixtures and isolation

Create active mixed tenant A with salon Kuwait K, Dubai D and a retail branch R, plus salon tenant B. Include inactive branch and activity, owner, company manager, HR, K-only and activity-scoped actors, a person with no grants, an active employee E eligible at K and D, a second employee, an inactive profile, a local-only user and a revoked membership. Include a user with a 4.13 document and no active profile. No real identities or positions.

Exercise every method as intended actor, missing session, wrong tenant, hidden branch, foreign ID, disabled HR where required, ambiguous or inactive membership and after grant revocation. Try personal subject substitution, mixed branch references, list totals, cursor reuse and retained success. Expect no foreign details, audit or mutation. Check active salon in mixed A succeeds and retail R fails even under a salon company label. Verify missing tenant context and cross-tenant composite keys directly under RLS. Keep existing permissions, staff file and POS behaviour unchanged.

Check branch overrides tenant, invalid branch falls back to a valid tenant, both invalid use Asia/Kuwait. At 2026-12-13T20:30:00Z Kuwait is 13 December and Dubai is 14 December. Change device time and display preferences. Original local evidence and arithmetic must stay fixed.

## 3. Areas and clock · US1 · SC-001–003

Use [area settings](contracts/settings.md) and [clock](contracts/clock.md). Start with no area. A valid QR alone must fail. Save a synthetic centre with no radius, reopen at 100 m, replace at 25 and 500 m. Reject 24.99, 500.01, invalid coordinates, stale version and unauthorised branch edits. Audit failure restores prior values.

For each action issue a valid K challenge in an established window. Seed the expected open K interval for Clock Out. Use a fresh eligible window per success. Vary only one condition in each trial.

| Input | Expected |
|---|---|
| Centre at 100 m, accuracy 50 m, age 30 seconds, radius 100 m | Pass. One QR consumption with current positive area version. |
| 100.001 m, accuracy 1 m | Outside even if D includes the reading. |
| 99 m with 50 m uncertainty | Pass on centre alone. |
| Age 30.001 seconds, future reading, accuracy 0 or 50.001 m | Refuse. No interval, closure or consumption change. |
| Valid centre, wrong QR branch or stale open ID | Refuse independently of the location. |
| Area narrowed while waiting or window expires | Validate new bounds and current time. Never extend window. |
| Location denied, no fix, user leaves screen | Stop collection and offer retry or independent manager assistance. |

Run at least 30 adverse/boundary attempts and 20 eligible trials **per action**. Record elapsed time from scan initiation. Require ≥19/20 within 15 seconds per action. Check camera fallback and display. No prompt on display, history or replay. Inspect redacted test logs, stored responses, cache, URLs, analytics, audits and consumptions for absence of employee coordinates or distance. Old QR rows remain unchecked and manual stays manual.

Drop a successful response. Replay the same 011 key and token without location after expiry. Expect original success once. Change expected ID or token and expect 422. Refresh after losing volatile token. Check the next 011 window and independent rate limits. Use distinct fixture actors or advance test time between runs.

## 4. Publication · US2 · SC-004

Set explicit company grace. Use 20–26 December 2026 and the following week, Sundays and Tuesdays, K 20:00–02:00. Expect starts 20, 22, 27 and 29 December, each ending the next date. Reject a disjoint shift on the same working date, D overlap by instant, K 01:30 next date and conflicts among candidates. K 02:00 next date may touch. Hidden conflict reveals no branch. Change a future shift and retire the template. Earlier worked snapshots survive. A failed batch publishes zero rows.

Run 20 exercises including simultaneous publication at K/D, break punches, staff transfer, missing grace, zero grace, an invalid zone and an offset choice. In America/New_York reject 2026-03-08 02:30 and disambiguate 2026-11-01 01:30 by offset. Verify the personal roster shows only E's permitted work. Test a plain employee, scoped manager and display-only actor.

## 5. Results · US3 · SC-005–006

Use exact instants and [result rules](contracts/results.md). Compare personal and manager responses, including repeated reads and both pages of a boundary.

| Shift and configuration | Observed work | Expected |
|---|---|---|
| 09:00–17:00, grace 5 | 09:07–16:49 | 462 worked, 2 late, 6 early |
| Same | 08:55–12:00, 13:00–17:05 | 430 worked, 60 gap, zero exceptions |
| Grace 2 | 09:03:59–16:58 | 1 late, 0 early. Old grace 5 rows unchanged. |
| 31 Dec 22:00–06:00, grace 5 | End 1 Jan 05:52 | 3 early, December occurrence only |
| Two shifts touched by one visit | One spanning visit | Review, never two allocations |
| Open, no evidence after end, or no roster | Separate fixtures | Incomplete, missing or without shift. Never a guessed absence. |

Repeat with QR plus manual endpoints, a positive gap adjustment, zero duration, after-midnight break and incomplete evidence. Reconcile source IDs, exact microseconds and revision changes before display rounding. Ask 10 authorised managers to identify affected person, date and cause. Require 9 within one minute.

## 6. Earlier dates · US4 · SC-007–008

Set database date to 14 December in K, owner lookback 7. Test both a role grant and personal grant without employee management, removal of each source, no grant, explicit denial, HR off and owner self-correction. Only independent authorised actors proceed. At 7 December accept a valid new time. Refuse 6 December, 14 December, zero lookback, future, repeated wall time without valid offset, blank or 501-code-point reason. Accept 1 and 500 code points. Wait over midnight and require re-preview.

Close yesterday's open row yesterday with its ID and one real current consumption. Closing today uses 011. Test an appended missing start after the latest endpoint. Add 11:00–12:00 between 09:00–10:00 and 13:00–14:00 as one adjustment. Verify no 011 window or latest punch change, one audit and one revised result. Reject overlaps with an inaccessible branch, stale close, reversed interval and replacement of evidence.

Test 50 competing, interrupted or repeated operations including duplicate visit, two closes, simultaneous scan/adjustment, failed audit, expired retry and permission revocation. Race payroll processing and slip submission against confirmation across month end. Processing, completion, submitted or paid slip and unknown scope block all changes. Draft alone permits. Verify formal reversal clears all protection before a new change succeeds. No partial state or duplicate success.

## 7. Cross-cutting · SC-009–010

Use the two-tenant fixtures for all routes and both deletion paths. Assert no retained grant, coordinate evidence, correction, occurrence, audit or key of the deleted tenant. Preserve B. Include scanner, settings, permissions, personal roster/results, manager reports and historical review in the viewport matrix. Compare untouched leave, salary, sales and documents.

## Release evidence

- Inspect the one new numbered SQL file, increasing journal timestamp, snapshot, all keys, conditional nullability, CHECK/enum definitions in `src/lib/db/schema.ts`, forced policies, grants and indexes. Check application-role refusals, normal-trigger and account deletion paths with rollback. Keep unrelated account and company data. Replay in the startup transaction. Run `npm run db:generate` and require **no changes**.
- In Arabic RTL and English LTR at 390, 820, 1024 and 1440 px record every changed screen and dialog in loading, empty, success, refusal, retry and long-text states. Verify translations, Gregorian local labels, Latin digits, tenant formatting, keyboard order, explicit state text, internal table scrolling with all columns, no page overflow and ≥44 × 44 px targets below 1024. Confirm ui-sdk replacements preserve props and exports.
- Preserve test output, measured SC counts, anonymised review evidence and before/after invariants. Verify no unintended changes to money, accounting, commissions, payroll, documents or other station data. Run `npx tsc --noEmit --incremental false -p .`, `npx eslint .`, `npm run validate:migrations` and `npx jest --ci`. Report load-only failures and isolated reruns. Use the heavy review in the plan. No deployment in this procedure.
