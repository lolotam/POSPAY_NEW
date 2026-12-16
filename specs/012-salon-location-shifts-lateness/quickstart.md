# Quickstart and Verification: Station 4.8 — Attendance Location, Shifts and Lateness

**Purpose** — Reproduction steps and scoped verification evidence for [spec.md](spec.md). Use [data-model.md](data-model.md) and [plan.md](plan.md) for the schema and access matrix.

## Phase 7 local verification

Batch 6 on 2026-12-16 used synthetic tenant data, PGlite and Jest with explicit paths and `--maxWorkers=1`. Each suite counts once, using its final result after changes.

| Check | Local evidence | Outstanding |
|---|---|---|
| T056 and T009 | 87 cases passed across the five T009 suites. Verified all six business types, independent grants, disabled activity and tenant, revocation and company switch. The dashboard and both shells use the existing lazy navigation request. | Browser measurements below |
| T057 | 1,140 tests passed in 138 distinct suites, including 376 tests in 60 attendance suites and 42 tests in 12 billing deletion, offline and account-company suites. These groups overlap. Both deletion paths passed the normal-trigger and rollback cases. All 38 test files named by 26 checked tasks passed. No load-only rerun. | The owner runs the four PostgreSQL suites for period, clock, roster and historical correction races. |
| T058 | All 71 attendance component cases passed across 14 suites. Arabic and English key sets match for 209 attendance messages, 233 navigation labels and 1,235 settings messages. | No browser, device timing or manager trials in this run. |
| T059 | One new migration. Journal 173 (`0173_offline_pos_credit_decisions`) at `1797370830911` precedes 174 (`0174_salon_attendance_controls`) at `1797370846366`. Linked snapshots, no applied-file changes or SQL transaction wrapper. All 27 CHECK names and predicates match the schema and snapshot, including the correction kind set. No enum changes. | The 0174 snapshot omits `public.pos_offline_credit_decisions` from 0173. |
| T060 | Scoped TypeScript and ESLint passed on 12 changed TS/TSX files. After the rebase, `npm run validate:migrations` passed for 175 files from 0000 to 0174. `npm run db:generate` proposed recreating `pos_offline_credit_decisions`. The generated migration was discarded. | Full gates in CI, independent review and PM merge checks |

**Role and scope checks.** No new writes, row locks or grants in this batch. The grant inventory covers six attendance controls tables and four inherited tables. The upgrade preserves existing table and column grants. The new `area_version` column is insertable and cannot be updated by `app_user`. New `SET ROLE app_user` cases run the actual navigation and results handlers. A recorder without an employee profile sees only past corrections. A scoped result page excludes hidden time, employees and next-page signals. The existing application-role suites exercise policy, direct grants, area saves, QR, manual entry, roster, past corrections and payroll coordination.

**Acceptance limits and findings.** SC-001–010 remain subject to the trials below. No measured viewport combinations (0 of 8), touch dimensions, overflow or column retention are claimed. Jest caught missing links in both languages and missing current-page semantics in the legacy sidebar. Both passed after the fixes. The 4.7 Playwright recovery case in `e2e/tests/attendance/salon-qr-attendance.spec.ts` still lacks a location fixture and expects identical bodies. It needs a single synthetic fix on the initial send and the same intent and key without a reading on retry. Jest excludes that browser suite. The inherited 100 QR and 50 mixed stress cases in `clock-concurrency.pg.test.ts` accept either winner. Do not count them as deterministic interleaving evidence for SC-007.

## Integration evidence

Source review on 2026-12-16 for T001. These are the 4.7 behaviours to preserve. The [owner decision of 2026-12-16](spec.md) covers all business types in 4.8.

- `drizzle/0170_salon_qr_attendance.sql` and `src/lib/db/schema.ts` match the [baseline columns and keys](data-model.md#shipped-47-tables). In `drizzle/meta/_journal.json`, `0174_salon_attendance_controls` follows `0173_offline_pos_credit_decisions`. The `prevId` of `0174_snapshot.json` matches the ID of `0173_snapshot.json`.
- Under `src/app/api/attendance/` the `clock` and `manager-correction` POST handlers call `clock()`. Only the latter requires a key. Its GET uses `correctionOptions`. `display-token` issues an `AQ1` challenge with purpose `'attendance'`. `settings` GET/PUT handles rotation. Under `src/app/api/my/attendance/` the two GET handlers serve `personalStatus` and `attendanceNavigation`.
- In `src/lib/attendance/` the `validatePunch(ctx)` stages call `admitAttendance`, `authorizeAttendance`, `hasRecordedEndpoint` on replay and `validateWindow` or `coordinateWindow` for a new action. Verify [lock order](data-model.md#atomic-transitions-and-derived-results) and the [QR write delta](contracts/clock.md#single-punch-policy). `isAttendanceEnabledFor` currently admits all activity types. The 4.7 `attendance-access.pglite.test.ts` and `attendance-navigation.pglite.test.ts` exercise all six business types.
- Reuse `attendanceFixture` and `setTime` from `src/lib/attendance/test-support/fixtures.ts`, `challenge` and `scan` from `src/lib/attendance/test-support/routes.ts`. Both existing tenants are mixed with a retail company label. Extend fixtures for the additional cases below. The existing `clock.pglite.test.ts` exercises rollback at insert, closure, consumption and receipt completion.

## 1. Independent environment

1. Recheck the baseline if the implementation branch changes. Check package versions, installed Next.js guides and the local ui-sdk instructions before implementation. No production data, credentials, shared databases or outbound messages.
2. Build an isolated PGlite instance using `src/lib/db/test-support/replay-migrations.ts`. Replay from empty, then use `createMigratedPglite` with `until` set to `0172_offline_pos_credit`. Seed legacy QR, manual rows and 011 receipts before `applyPendingMigrations` replays `0173_offline_pos_credit_decisions` and `0174_salon_attendance_controls`. Verify 16 consumption columns before and 17 after, with unchanged historical rows and null `area_version`. Use the real application role and tenant context. Control the database recording clock in test fixtures. Never expose a production clock override.
3. Write tests before each behaviour. Capture the expected failure and then run the targeted suites. For example after adding the suites run `npx jest --ci --runInBand src/lib/attendance/__tests__ src/lib/db/__tests__/attendance-controls-migration.pglite.test.ts`. Run API, UI and deletion suites separately before the full gates.
4. Exercise persistence, retries and rollback on PGlite. For a real blocking race that PGlite cannot reproduce use only a local disposable PostgreSQL database and `*.pg.test.ts`. Follow `src/lib/pos/__tests__/shift-cash-concurrency.pg.test.ts`. Hold transaction A after locks, start B, demonstrate waiting, then commit or abort A and verify B against a fresh read. Reverse order and destroy only the test database.

## 2. Fixtures and isolation

Create active mixed tenant A with Kuwait K, Dubai D, retail R and restaurant P. Include an employee and manager scoped to P. Use tenant B with a separate restaurant branch for isolation. Include inactive branch and activity, owner, company manager, HR, K-only and activity-scoped actors, a person with no grants, an active employee E eligible at K and D, a second employee, an inactive profile, a local-only user and a revoked membership. Include a user with a 4.13 document and no active profile. No real identities or positions.

Exercise every method as intended actor, missing session, wrong tenant, hidden branch, foreign ID, disabled HR where required, ambiguous or inactive membership and after grant revocation. Try personal subject substitution, mixed branch references, list totals, cursor reuse and retained success. Expect no foreign details, audit or mutation. Verify eligible users succeed at K, D, R and P regardless of the company label. Deny an out-of-scope user. Verify missing tenant context and cross-tenant composite keys directly under RLS. Keep existing permissions, staff file and POS behaviour unchanged.

**Restaurant gate and navigation · T007a, T009.** Exercise `isAttendanceEnabledFor` with tenant A and P's verified parent activity. Use a test-only gate override for denial since the shipped helper currently returns true. Disable P alone and verify R remains eligible, P disappears from branch choices and direct access to P fails. Disable the tenant and verify no attendance links or access. Keep database and permission checks real.

For a restaurant user, verify no navigation request before HR or the dashboard attendance panel becomes visible. Open it and inspect `GET /api/my/attendance/navigation`. Confirm the employee sees personal roster/results and the manager sees authorised settings and management views. Check a separate past-correction grant, denial on revocation, and no stale links after a company switch.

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

Exercise keyed and unkeyed fresh checks. Compare the keyed request hash to the original reading-free 011 input. Inspect `pending` after an ambiguous network failure. A retry carries the same key, intent and token only. With no committed receipt the missing reading must fail at every enabled branch. Revoke scope before replay and verify no receipt escapes. Race first area creation and replacement against both actions. Hold each lock through a window boundary and verify the waiting scan uses post-lock database time and the committed version or refuses without consuming.

### Restaurant punch

T027 covers this flow. Configure P with a synthetic area and issue its signed challenge. Refuse an outside reading without opening a record or consuming the window. Submit an in-area Clock In with a fresh key. Verify one open `attendance_records` row and one QR consumption with the current positive `area_version`. Replay without location, then disable P and reject the same replay. Re-enable P and close that ID with a fresh fix in a later window. Verify no change in tenant B.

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
