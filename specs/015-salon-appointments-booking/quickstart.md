# Quickstart and Verification: Salon 4.10 — Staff appointments and booking

**Purpose** — Evidence required from future implementation. No tests, migrations or production queries ran in this specification pass. Use the [approved decisions](spec.md#decisions) and settle [Q1–Q10](spec.md#open-questions-for-the-owner) first.

## 1. Independent environment

1. Rebase under PM coordination. Confirm predecessor, migration number, journal, snapshot, installed guides and both UI route families. Use synthetic fixtures, no shared database or external messages.
2. Register the PGlite 0.5.16 `btree_gist` module in `src/lib/db/test-support/replay-migrations.ts` before constructing any replay database. Keep the existing Jest loader and parsers. Run empty-to-head and predecessor-to-head through `applyPendingMigrations`. Check extension actually loads, constraint `contype='x'` is validated and immediate, UUID equality and range overlap work and the partial predicate matches [model](data-model.md#reservation). Never strip extension or exclusion SQL.
3. Seed tenants A/B with separate activities, customer, service, operator, employee and branch IDs. Add A branches East/West, scoped and company users, dual-branch employee S, second employee T, active profiles, memberships and published shifts. Include a denied role, disabled module, inactive activity, retired service and archived customer. Repeat activity fixtures for every business type.
4. Run ordinary operations, locks and direct negative writes under `SET ROLE app_user` with explicit tenant context. Assert current role. Keep admin fixture setup, fault injection and permanent-deletion harness separate. Verify missing/wrong context, both RLS directions, every composite reference, denied UPDATE columns and unchanged existing/global ACLs. Inspect both `relrowsecurity` and `relforcerowsecurity`. Test audit/receipt rollback and tenant deletion via both paths with the neighbour intact.
5. Capture each failing test before the fix. Run isolated suites before full gates, including existing legacy, attendance, leave, scope, payroll and POS tests. No mocked persistence.

## 2. Migration rehearsal · SC-006

- Rehearse [preflight](plan.md#preflight-and-rollout) with no legacy rows, then two overlapping staffless auto rows including recurrence and nullable duration. Preserve every value and legacy behaviour. Absent candidate relation must never cause a missing-relation query on the predecessor.
- In a disposable migration fixture inject rows between table creation and validation using the replay callback. Keep normal SQL unchanged. Test malformed times against CHECKs and valid individually overlapping candidates against the explicit guard. Include an earlier pending sentinel entry. Failure must roll back all pending entries, new tables, sentinel and journal changes. Ensure the error exposes no IDs. Repeat with non-overlap, adjacent endpoints, cancelled/no-show overlap and preinstalled extension.
- Confirm no `NOT VALID` escape, historical cutoff, data update or automatic repair. Verify no ACL delta on existing objects. Run `npm run db:generate` again after the final snapshot and require no schema changes or new migration.

## 3. PGlite booking and lifecycle · US1–US2 · SC-001–003

| Fixture / action | Required observation |
|---|---|
| 09:00 + 30 + 10 | 09:30 customer finish, 09:40 staff release. Same staff 09:39 fails, 09:40 succeeds. Earlier 08:25 + 30 + 10 fails. |
| Same start, full containment, different branch, day crossing, buffer-only overlap | Direct INSERT and UPDATE reject with `23P01` and `service_appointments_staff_excl`. No application precheck. Different employee succeeds. |
| Scheduled, confirmed, arrived, completed | Each blocks. Changing only status to cancelled or no_show releases. Reactivating against replacement fails. A failed UPDATE retains the old row. |
| Null staff, zero duration, negative buffer, invalid wall/offset, nonfinite or shortened bounds | Reject malformed rows even without routes. Reject invalid line positions, wrong tenants and untrimmed/blank reasons. |
| Buffer absent, 0, 1440, -1, 1441, fractional, stale revision, repeated service | Validate individual bounds. 30+20 and 10+5 at 09:00 release at 10:05. Default edits affect new previews only. Verify frozen lengths after a move. |
| Same key replay, different intent, stale version, audit failure, lost response | One success event and receipt per transition. No phantom reservation. Changed intent 422. Revoked scope cannot replay. |
| Hidden West conflict, moving East to West, foreign ID, forged actor or calculated fields | Generic unavailable without hidden time or identity, both scopes required, strict rejection and unchanged rows. A visible collision may show times. |

## 4. Calendar · US3 · SC-004

Test 22:00–02:00 in the branch zone, booking after midnight, release at 02:00 and one minute later. Test zero shift, adjacent shifts, cancelled shift, branch mismatch and an earlier shift covering the previous working date. Verify leave on working date, next touched date, buffer-only date and bound occurrence after transfer. Midnight release excludes the next day. Test pending, rejected, withdrawn and cancelled requests. No balance or notice on blocked approval. Replacing with full coverage succeeds.

Use a tenant in Asia/Kuwait and a different branch zone. Also test America/New_York 2026-03-08 02:30 gap and 2026-11-01 01:30 fold with both valid offsets in a controlled clock fixture. Verify elapsed minutes and stored instants after zone change. Test a year boundary and processing/completed runs with and without linked slips. Compare punches, overtime, payroll and leave tables before/after booking. Confirm 4.8 and 4.9 still make their distinct protection decisions.

## Concurrency protocol

Use `src/lib/appointments/booking/__tests__/booking.pg.test.ts` and `calendar.pg.test.ts` following `src/lib/leave/__tests__/leave-decisions.pg.test.ts` and `src/lib/attendance/__tests__/roster.pg.test.ts`. Require an explicitly configured local disposable test database for this run. Reject missing, non-local or non-test targets before connection. No secrets in logs. A skipped suite is missing evidence.

1. Use independent pinned connections A, B and observer C. Record backend PIDs, transaction-local tenant and app role. Start READ COMMITTED transactions. Use test-only statement barriers on the actual production writer, never timing sleeps. Keep A open after acquiring the specified lock or writing its uncommitted row.
2. Dispatch B without awaiting completion. C polls `SELECT $1::int = ANY(pg_blocking_pids($2::int)) AS blocked` with A then B PID. Require the exact edge and the expected waiting statement/lock class within a bounded deadline. Fail on premature settlement, timeout, wrong blocker or deadlock. No unrelated setup transaction may hold a lock. For nonblocking controls require B finishes while A is still open.
3. Release A by explicit commit or rollback. Await B, record SQLSTATE or domain result and roll back aborted transactions. Read final state on a fresh connection. Always release barriers, cancel outstanding work and clean isolated fixtures on failure. Record order, edge and final counts without private data.

| Case | A held open | B and expected result after A |
|---|---|---|
| D1 exclusion only | Direct INSERT S 09:00–09:40 including buffer, no user or service lock | Direct INSERT S 09:35 in another branch, different ID. Commit A gives B `23P01`. Rollback A lets B commit. Distinct valid FK fixtures and keys. |
| D2 update | Insert conflicting active row | Direct move, reassignment or cancelled-to-confirmed UPDATE into that interval waits and fails on commit. Original row survives. |
| D3 controls | Same as D1 | Exact adjacency, different staff, cancelled and no_show each finish before A releases. |
| W1 normal route | Actual create after reservation write | Second independent valid create waits on common user then gets 409. Repeat with same actor/key for one replay. Different actors share only the subject. |
| W2 lifecycle | Move or cancel before commit | Stale rival status/move waits then fails version check. Independent create on released interval succeeds after commit and fails after rollback. Reverse old/new employee order in two moves to prove sorted locking. |
| H1 leave | Approval after claim write | Booking waits on S and refuses after commit. Reverse order with booking first, approval waits then fails without debit/event. Approval rollback or cancellation before booking permits eligible time. |
| H2 roster | Cancel or replace occurrence | Booking waits then checks new coverage. Reverse order rejects a destructive change and permits equivalent replacement. |
| H3 scope | Scope replacement removing S from East | Booking waits then refuses. Reverse order preserves original East booking, flags it and still blocks West. Repeat with scheduler scope revoked. |
| H4 payroll | Exclusive payroll barrier | Booking waits at shared barrier and applies Q7 after commit. Reverse order payroll waits. Check 4.8 and 4.9 protected writers separately and compare payroll facts. |
| H5 defaults | Buffer edit holding item advisory lock | Unrelated scheduler's old preview waits then fails revision. Reverse order preserves original booking snapshot. |

Repeat W1 for 100 contested pairs with fresh keys and reset fixtures. After each committed pair run the [overlap query](plan.md#candidate-validation) and require zero pairs and exactly one reservation, event and success receipt. For D1–D2 the assertion concerns reservation rows only.

**Negative controls** — In an isolated disposable copy remove only `service_appointments_staff_excl` and rerun the unchanged D1 test. B must now be able to finish early. Capture the failed blocker assertion and separately demonstrate two committed overlapping rows and a nonzero pair count. A green route test alone does not prove A1. Restore by clean migration replay and rerun green. Separately omit the buffer in the candidate end, user lock in H1/H2 and period barrier in H4 in isolated test variants. Require the matching boundary, blocker or outcome assertion to fail. Never change a shared schema or weaken the test.

## 5. Browser and POS · US1–US4 · SC-005

Execute [journey checks 1–17](../../docs/pospay/user-journeys/salon/stations/4.10-appointments-per-staff.md) at 390, 820, 1024 and 1440 in Arabic RTL and English LTR. Record every cell, screenshot and measured hit area. Exercise keyboard-only flow, focus, offset choices, long labels, error recovery, offline refusal, local table scrolling and no page overflow. Confirm 44 × 44 px minimum on all interactive controls. Verify legacy list/detail and work-order behaviour for both auto types, guarded deep links elsewhere and same-host tenant routing.

For Q9 use an arrived visit. Check denied sales rights, stale version, branch mismatch and existing basket. Refresh twice. Confirm no duplicate lines or postings. Abandon then complete a separate ordinary sale. Verify performer shares and existing server commission logic.

## Release evidence

- Capture `npx tsc --noEmit --incremental false -p .`, `npx eslint .`, `npm run validate:migrations`, `npx jest --ci`, clean generation, real-PG case counts and negative failures. Record exact head and isolated reruns. **Not verified in CI** for any unexecuted case, including local-only races.
- Attach PM numbering, owner answers, rollout preflight, unchanged legacy data and ACL comparison. Apply the heavy tenancy review and independent debate under PIPELINE. No production action in this checklist grants authority to deploy or edit data.
