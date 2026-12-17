# Quickstart and Verification: Salon 4.10 — Staff appointments and booking

**Purpose** — Use the [dated decisions](spec.md#open-questions-for-the-owner) and the [integration tasks](tasks.md#owner-confirmed-integrations-q5q7q9). Run integration with the real permission and payroll policy bindings. Owner-confirmed 2026-12-17: Q5 delegates `manageServiceAppointments` under Selling, Q7 keeps bookings operational during payroll close, and Q9 includes the non-posting POS draft.

## 1. Independent environment

1. Rebase under PM coordination. Confirm predecessor, migration number, journal, snapshot, installed guides and the slug route and subdomain rewrite. Use synthetic fixtures, no shared database or external messages.
2. Verify [factory coverage](plan.md#verification-strategy) for every PGlite journal path. Run the full replay inventory, including native-loader loops, `migrations-from-empty.pglite.test.ts`, `schema-indexes.pglite.test.ts`, `schema-catalog.pglite.test.ts`, storage and API suites, helpers and ordinary TS/TSX tests. Check registration at construction, preserved parsers/options, no premature SQL installation at a pre-0178 cutoff, successful pending replay via `applyPendingMigrations` and actual `pg_extension` presence at head. Exercise UUID GiST equality and range overlap. A new unregistered direct replay must fail the inventory check. Never strip extension or exclusion SQL.
3. Seed tenants A/B with separate activities, customer, service, operator, employee and branch IDs. Add A branches East/West, scoped and company users, dual-branch employee S, second employee T, active profiles, memberships and published shifts. At Q5 integration include a denied role and disabled module. Always include an inactive activity, retired service and archived customer. Repeat activity fixtures for every business type.
4. Run ordinary operations, locks and direct negative writes under `SET ROLE app_user` with explicit tenant context. Assert current role. Keep admin fixture setup, fault injection and permanent-deletion harness separate. Verify missing/wrong context, both RLS directions, every composite reference, denied UPDATE columns and unchanged existing/global ACLs. Inspect both `relrowsecurity` and `relforcerowsecurity`. Test audit/receipt rollback and tenant deletion via both paths with the neighbour intact.
5. Capture each failing test before the fix. Run isolated suites before full gates, including existing legacy, attendance, leave, scope, payroll and POS tests. No mocked persistence.

## 2. Migration rehearsal · SC-006

- Rehearse [preflight](plan.md#preflight-and-rollout) with no legacy rows, then two overlapping staffless auto rows including recurrence and nullable duration. Preserve every value and legacy behaviour. Absent candidate relation must never cause a missing-relation query on the predecessor.
- In a disposable migration fixture inject rows between table creation and validation using the replay callback. Keep normal SQL unchanged. Run the first preflight query on an unconstrained projection with ±infinity in each date/instant separately. Count each invalid row without `22008`. Test malformed times against CHECKs and valid individually overlapping candidates against the explicit guard. Include an earlier pending sentinel entry. Failure must roll back all pending entries, new tables, sentinel and journal changes. Ensure the error exposes no IDs. Repeat with non-overlap, adjacent endpoints, cancelled/no-show overlap and preinstalled extension.
- Confirm no `NOT VALID` escape, historical cutoff, data update or automatic repair. Verify no ACL delta on existing objects. Run `npm run db:generate` again after the final snapshot and require no schema changes or new migration.
- Run `src/lib/db/__tests__/schema-indexes.pglite.test.ts`. Require ordinary parity and exact [exclusion parity](data-model.md#reservation). On disposable replays independently remove the constraint, change its predicate, add an unexpected exclusion and add an undeclared ordinary index. Each variant must fail the relevant comparison. Restore untouched replay and require both green.

## 3. PGlite booking and lifecycle · US1–US2 · SC-001–003

| Fixture / action | Required observation |
|---|---|
| 09:00 + 30 + 10 | 09:30 customer finish, 09:40 staff release. Same staff 09:39 fails, 09:40 succeeds. Earlier 08:25 + 30 + 10 fails. |
| Same start, full containment, different branch, day crossing, buffer-only overlap | Direct INSERT and UPDATE reject with `23P01` and `service_appointments_staff_excl`. No application precheck. Different employee succeeds. |
| Scheduled, confirmed, arrived, completed | Each blocks. Changing only status to cancelled or no_show releases. Reactivating against replacement fails. A failed UPDATE retains the old row. |
| Null staff, zero duration, negative buffer, invalid wall/offset, nonfinite or shortened bounds | Reject malformed rows even without routes. Reject invalid line positions, wrong tenants and untrimmed/blank reasons. |
| Nonfinite date, start or release, offsets −721, −720, +840, +841 | Each infinity sign in each field fails CHECK with `23514`. Only −720 and +840 of those offsets pass with matching wall data. |
| 09:00 scheduled visit, 12:00 release | For an eligible employee at 09:00:01 confirm then arrive succeeds. On separate scheduled/confirmed rows at 09:00 and 09:02 refuse move/cancel even after transfer. Permit reasoned cancellation just before 09:00. At 12:00 deny new confirmation and allow an adjacent visit. |
| Transferred or terminated performer | Before start permit an authorised reassignment or cancellation. At 09:01 reject move, cancel and new confirm/arrive/complete attempts from their respective source states. No event, version change, phantom attribution or early release. Ordinary POS remains separate. |
| 60 rows, 45 active and 15 released | Include an active evening visit on page two. First 50 return a cursor. Last ten return null. Stable order with equal starts and no missing or repeated IDs. Reject reused cursors under a different branch, filter or user. |
| Navigation read | Verify only the boolean, tenant isolation, unavailable scope and no service or history. No layout lookup. Test company and scoped readers with fixture decisions. |
| DELETE /api/items/[id] | Buffer only (positive and reset to zero), or line only (including cancelled) each gives 400, dependencies and deactivate suggestion. No file or row removed. |
| DELETE /api/customers/[id] | For each scheduled, confirmed, arrived, completed, cancelled and no_show reference with and without offline credit history expect 400 CUSTOMER_HAS_DEPENDENCIES. No archive or hard delete. Test both error formats. With `X-PosPay-Error-Contract: 1` retain `issue.params.dependencies` with `kind: 'appointment'` and correct combined count. For both routes verify foreign tenants and legacy success without references. Inject residual named FK failure separately for 409, never 500. |
| Lost East to West move response | Replay the identical `Idempotency-Key` and body for 200 with replay header, same minimal receipt and one move event. Remove East while retaining West and retry again. Deny without cached bytes or branch IDs. A changed destination under authorised scope gives 422. |
| West v1, East v2, West v3 | West-only viewer sees standalone v1 and v3 snapshots. No hidden data or fabricated v1-to-v3 transition, even across page boundaries. |
| Buffer absent, 0, 1440, -1, 1441, fractional, stale revision, repeated service | Validate individual bounds. 30+20 and 10+5 at 09:00 release at 10:05. Default edits affect new previews only. Verify frozen lengths after a move. |
| Same key replay, different intent, stale version, audit failure, lost response | One success event and receipt per transition. No phantom reservation. Changed intent 422. Revoked scope cannot replay. |
| Hidden West conflict, moving East to West, foreign ID, forged actor or calculated fields | Generic unavailable without hidden time or identity, both scopes required, strict rejection and unchanged rows. A visible collision may show times. |

## 4. Calendar · US3 · SC-004

Test 22:00–02:00 in the branch zone, booking after midnight, release at 02:00 and one minute later. Test zero shift, adjacent shifts, cancelled shift, branch mismatch and an earlier shift covering the previous working date. Verify leave on working date, next touched date, buffer-only date and bound occurrence after transfer. Midnight release excludes the next day. Test pending, rejected, withdrawn and cancelled requests. No balance or notice on blocked approval. Replacing with full coverage succeeds.

Use a tenant in Asia/Kuwait and a different branch zone. Also test America/New_York 2026-03-08 02:30 gap and 2026-11-01 01:30 fold with both valid offsets in a controlled clock fixture. Verify elapsed minutes and stored instants after zone change. Test a year boundary and processing/completed runs with and without linked slips. Compare punches, overtime, payroll and leave tables before/after booking. Confirm 4.8 and 4.9 still make their distinct protection decisions.

- Test `Asia/Beirut` at a midnight gap and `America/Havana` at a midnight fold, including each preceding day. Agenda, carry-in and leave bounds meet exactly at the first valid instant (01:00 after the gap or first 00:00 on the fold). No offset prompt. A bad tenant zone fails even with a valid branch. No implicit Kuwait conversion.
- West leave for 2026-12-20 in captured `America/New_York`, no occurrence, spans 05:00Z to 05:00Z next day. East in `Asia/Kuwait` on Dec 21 at 01:00–02:00 overlaps despite different date labels. Refuse booking after approval and refuse approval after booking. Repeat after changing West's zone. Include buffer-only overlap and exact adjacency with no other matching rule.
- A destructive roster preview and save both return 409 `BOOKING_DEPENDENCY` without a revision or writes. Repeat with a booking inserted between successful preview and save. A wider covering replacement with a new UUID preserves a valid booking preview.
- Attempt deactivation on a non-default branch with another active branch. Scheduled, confirmed, arrived, unresolved and completed visits with release in the future each produce 409 `BRANCH_HAS_LIVE_BOOKINGS` without details or writes. Cancelled, no_show, moved-out and elapsed visits (including exact release), another branch and another tenant do not block. Retest default, last-active, open-shift and active-child protections.

## Concurrency protocol

Use `src/lib/appointments/booking/__tests__/booking.pg.test.ts` and `calendar.pg.test.ts` following `src/lib/leave/__tests__/leave-decisions.pg.test.ts` and `src/lib/attendance/__tests__/roster.pg.test.ts`. Set `SERVICE_APPOINTMENTS_TEST_DATABASE_URL` for the foundation booking suite to an explicitly configured local disposable database. The suite replays the journal into an empty database before seeding, accepts a database with the complete booking schema, and refuses a nonempty database with incomplete migrations. The database name must contain `test`. Use a login that can administer the disposable fixtures and `SET ROLE app_user` on each pinned session. Reject missing, non-local or non-test targets before connection. No secrets in logs. A skipped suite is missing evidence.

1. Use independent pinned connections A, B and observer C. Record backend PIDs, transaction-local tenant and app role. Start READ COMMITTED transactions. Use test-only statement barriers on the actual production writer, never timing sleeps. Keep A open after acquiring the specified lock or writing its uncommitted row.
2. Dispatch B without awaiting completion. C polls `SELECT $1::int = ANY(pg_blocking_pids($2::int)) AS blocked` with A then B PID. Require the exact edge and the expected waiting statement/lock class within a bounded deadline. Fail on premature settlement, timeout, wrong blocker or deadlock. No unrelated setup transaction may hold a lock. For nonblocking controls require B finishes while A is still open.
3. Release A by explicit commit or rollback. Await B, record SQLSTATE or domain result and roll back aborted transactions. Read final state on a fresh connection. Always release barriers, cancel outstanding work and clean isolated fixtures on failure. Record order, edge and final counts without private data.

| Case | A held open | B and expected result after A |
|---|---|---|
| D1 exclusion only | Direct INSERT S 09:00–09:40 including buffer, no user or service lock | Direct INSERT S 09:35 in another branch, different ID. Commit A gives B `23P01`. Rollback A lets B commit. Distinct valid FK fixtures and keys. |
| D2 update | Insert conflicting active row | Direct move, reassignment or cancelled-to-confirmed UPDATE into that interval waits and fails on commit. Original row survives. |
| D3 controls | Same as D1 | Exact adjacency, different staff, cancelled and no_show each finish before A releases. |
| W1 normal route | Actual create after reservation write | Second independent valid create waits on the tenant/staff advisory key then gets 409 `STAFF_UNAVAILABLE`. Repeat with same actor/key for one replay. Different actors share only the subject. |
| W2 lifecycle | Move or cancel before commit | Stale rival status/move waits then fails version check. Independent create on released interval succeeds after commit and fails after rollback. Reverse old/new employee order in two moves to prove sorted locking. |
| H1 leave | Approval after claim write | Booking waits on S and refuses after commit. Reverse order with booking first, approval waits then fails without debit/event. Approval rollback or cancellation before booking permits eligible time. |
| H2 roster | Cancel or replace occurrence | Booking waits then checks new coverage. Reverse order rejects a destructive change and permits equivalent replacement. |
| H3 scope | Scope replacement removing S from East | Booking waits then refuses. Reverse order preserves original East booking, flags it and still blocks West. Repeat with scheduler scope revoked. |
| H4 payroll (Q7 integration) | Booking remains operational (owner-confirmed 2026-12-17) | Hold a payroll write open. Observe the booking audit wait on the storage counter via `pg_blocking_pids` and `pg_locks`. Release the close and verify the booking commits. If the wait exceeds a PostgreSQL timeout, require 503 `BOOKING_PAYROLL_CLOSING`, rollback and a successful retry with the same key. |

Q10b (owner-confirmed 2026-12-17) makes a clean overlap preflight a deploy precondition. Stop if candidates overlap. The `0178` guard also aborts and rolls back if overlap is found during migration. No automatic data correction is authorised.
| H5 defaults | Buffer edit holding item `FOR NO KEY UPDATE` | Unrelated scheduler's old preview waits at `FOR SHARE` then fails revision. Reverse order preserves original booking snapshot. |
| H6 catalogue | Item PUT changes duration, retires service or converts kind | Create waits on item then rejects stale/unavailable input. Reverse order retains snapshot. Rollback permits original intent. |
| H7 employment | Employee profile PUT or DELETE terminates performer | Create and move wait on profile then reject. Reverse order flags retained commitment. Rollback preserves eligibility. |
| H8 customer and item deletion | DELETE holds customer or item row lock before booking dependency reads | Create waits then refuses a missing or archived parent. Repeat for a buffer insert versus item deletion. Reverse order with uncommitted line or buffer makes DELETE wait on item FOR UPDATE before any dependency query. Commit gives 400 with dependencies and deactivate suggestion. For customer expect 400 CUSTOMER_HAS_DEPENDENCIES. Rollback permits otherwise valid deletion. |
| H9 branch | PATCH deactivation holds branch FOR UPDATE before checking for live bookings | Create or inbound move waits on branch FOR SHARE, then rejects the inactive destination on commit, preserving the source. Rollback permits the booking. Reverse order makes PATCH wait, then see the committed booking and return 409 BRANCH_HAS_LIVE_BOOKINGS. A rolled-back booking permits deactivation. |
| H9 zone and activity | PATCH changes the branch zone or activity | A waiting create/move must recheck both active flags, grants and effective zone. A changed destination zone gives 409 PREVIEW_CHANGED, revoked access denies. Reverse order preserves committed instants. Race outbound move or cancellation against deactivation too. Waiting PATCH succeeds only once no live booking remains. |

Repeat W1 for 100 contested pairs with fresh keys and reset fixtures. After each committed pair run the [overlap query](plan.md#candidate-validation) and require zero pairs and exactly one reservation, event and success receipt. For D1–D2 the assertion concerns reservation rows only.

For the foundation negative control, point `SERVICE_APPOINTMENTS_TEST_DATABASE_URL` at a disposable local database and run in PowerShell:

```powershell
$env:SERVICE_APPOINTMENTS_TEST_NO_EXCLUSION = '1'
node node_modules/jest/bin/jest.js --runTestsByPath src/lib/appointments/booking/__tests__/booking.pg.test.ts --maxWorkers=1
Remove-Item Env:SERVICE_APPOINTMENTS_TEST_NO_EXCLUSION
```

The flag runs only the D1 negative control. It removes the exclusion, requires the normal D1 blocker check to fail because B finished while A was open, and verifies that both commits left one overlapping pair. Teardown deletes the fixture and restores the exclusion. If the run is interrupted before teardown, discard the disposable database. Rerun the same Jest command with the flag unset to run the four normal cases.
**Negative controls** — In an isolated disposable copy remove only `service_appointments_staff_excl` and rerun the unchanged D1 test. B must now be able to finish early. Capture the failed blocker assertion and separately demonstrate two committed overlapping rows and a nonzero pair count. A green route test alone does not prove A1. Restore by clean migration replay and rerun green. In separate isolated test variants omit the staff advisory key in W1/W2, the buffer in the candidate end, the user lock in H1/H2 or the branch locks on each side of H9. Require the matching boundary, blocker or outcome assertion to fail. Never change a shared schema or weaken the test.

## 5. Browser and POS · US1–US4 · SC-005

Execute the approved [journey checks 1–17](../../docs/pospay/user-journeys/salon/stations/4.10-appointments-per-staff.md) at 390, 820, 1024 and 1440 in Arabic RTL and English LTR. Record every cell, screenshot and measured hit area. Exercise keyboard-only flow, focus, offset choices, long labels, error recovery, offline refusal, local table scrolling and no page overflow. Confirm 44 × 44 px minimum on all interactive controls. Verify legacy list/detail and work-order behaviour for both auto types and guarded deep links elsewhere. Exercise `/c/[slug]/service-appointments` and `<slug>.<baseDomain>/service-appointments` through the same guard, including 404 without services or scoped history. Check all three navigation consumers for hidden, retired-history, mixed-scope and revoked access. A bare non-tenant host is no booking entry.

- Check the incomplete-day warning, Load more, failure and retry, final evening visit and branch/filter switch during a pending page. Late responses cannot append to another view. Confirm keyboard and screen-reader feedback in both languages.
- In all three shells test first service creation, last retirement or deletion with and without scoped history, remote edits, scope revocation, identity switch, disconnect/reconnect, focus and out-of-order responses without reloading the layout. At Q5 integration verify custom-role grants, overrides, denies, disabled modules and the permission category across all six types, including the gated booking entry and preservation of Selling tab and landing destinations.
- After loss of performer eligibility, check action suppression and release time. Verify an authorised ordinary sale uses only the actual eligible performer and leaves the booking unchanged.

Q9 (owner-confirmed 2026-12-17) includes the handoff. Test arrived and completed visits through the tenant POS, rejecting stale pre-completion versions. Check `needsResolution` refusal with no prefill, denied sales rights, stale version, branch mismatch and existing basket. Refresh twice. Confirm no duplicate lines or postings. Abandon then complete a separate ordinary sale. Verify performer shares and existing server commission logic.

## Release evidence

- Run `branch-writers-ratchet.test.ts`, `branch-scope-ratchet.test.ts`, `company-only-ratchet.test.ts` and `app-role-no-update-lock-ratchet.test.ts`. Verify generated company inventory is current and both buffer methods refuse scoped callers before malformed input or writes.

- Capture `npx tsc --noEmit --incremental false -p .`, `npx eslint .`, `npm run validate:migrations`, `npx jest --ci`, clean generation, real-PG case counts and negative failures. Record exact head and isolated reruns. **Not verified in CI** for any unexecuted case, including local-only races.
- Attach PM numbering, owner answers, rollout preflight, unchanged legacy data and ACL comparison. Apply the heavy tenancy review and independent debate under PIPELINE. No production action in this checklist grants authority to deploy or edit data.
