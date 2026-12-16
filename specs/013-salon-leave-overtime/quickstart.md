# Quickstart and Verification: Salon 4.9 — Leave and Overtime

**Purpose** — Future implementation evidence for [spec.md](spec.md). No implementation or passing run is claimed. Use [data-model.md](data-model.md) and [plan.md](plan.md) for the schema and access matrix.

## 1. Independent environment

1. On `feat/salon-4-9` use merged `attendanceOccurrences`, `writeRoster`, `readAttendanceFacts`, `lockAttendancePeriods` and `periodsProtected`. Check package versions, installed Next.js guides and the local ui-sdk instructions before implementation. No production data, credentials, shared databases or outbound messages.
2. Build an isolated PGlite instance using `src/lib/db/test-support/replay-migrations.ts`. Replay from empty and from the immediately preceding schema with existing history. Exercise every write and lock path under `SET ROLE app_user` and explicit tenant context, including missing rows, grant administration, roster conflicts, claim-trigger publication, replay and rollback. Assert `current_user` before service entry. Keep privileged fixture setup and existing permanent-deletion orchestration separate. Verify the application role cannot perform privileged deletion. Control the database recording clock in test fixtures. Never expose a production clock override.
3. Write tests before each behaviour. Capture the expected failure and then run the targeted suites. For example after adding the suites run `npx jest --ci --runInBand src/lib/leave/__tests__ src/lib/db/__tests__/leave-overtime-migration.pglite.test.ts`. Run API, UI and deletion suites separately before the full gates.
4. Exercise persistence, retries and rollback on PGlite. For a real blocking race that PGlite cannot reproduce use only a local disposable PostgreSQL database and `*.pg.test.ts`. Use the protocol below for each case.

## 2. Fixtures and isolation

Create active mixed tenant A with salon Kuwait K, Dubai D and a retail branch R, plus a retail-only tenant B. Include inactive branch and activity, owner, company manager, HR, K-only and activity-scoped actors, a person with no grants, an active employee E eligible at K and D, a second employee, an inactive profile, a local-only user and a revoked membership. Include a user with a 4.13 document and no active profile. No real identities or positions.

Exercise every method as intended actor, missing session, wrong tenant, hidden branch, foreign ID, disabled HR where required, ambiguous or inactive membership and after grant revocation. Try personal subject substitution, mixed branch references, list totals, cursor reuse and retained success. Expect no foreign details, audit or mutation. Check enabled K, D, R and retail-only B succeed within their respective scopes. Exercise every supported business type and deny disabled `isAttendanceEnabledFor` at tenant or activity level. Verify missing tenant context and cross-tenant composite keys directly under RLS. Keep existing permissions, staff file and POS behaviour unchanged.

As actual owner grant a role, then grant a non-manager individually without a role grant. Exercise approval, period read and replay. Apply an effective explicit deny and verify the personal grant cannot bypass it. Remove the denial, disable the personal grant and verify role-only access independently. Test stale version, disabled module, reset, custom-role base changes and non-owner edits. Run both permission keys through T045 and verify they never confer one another.

Check branch overrides tenant, invalid branch falls back to a valid tenant, both invalid use Asia/Kuwait. At 2026-12-13T20:30:00Z Kuwait is 13 December and Dubai is 14 December. Change device time and display preferences. Original local evidence and arithmetic must stay fixed.

## 3. Catalogue and balances · US3 · SC-002–004

Start with no types. Create Annual (paid) and Other (unpaid). Blank or duplicate names fail. As company HR set Annual 10 including 2 carried days, adjust +2 with a reason, approve 3 then cancel. Expect 10, 12, 9, 12. Refuse reduction below usage, self-allocation, duplicate opening, fraction or borrowing across years or types. Other starts unset. Enter zero, then request one unpaid day. Both unset and zero block submission. A new year stays unset. After transfer the balance follows E and prior branch details stay private.

Have ten authorised users reconcile an opening, adjustment and pending request. Require nine to explain the available quantity and missing pending debit within one minute. Verify a branch approver sees only permitted totals and a branch manager without a grant cannot decide.

## 4. Personal request · US1 · SC-001, SC-003

Preview 30 January through 2 February with one rest day, five available. Expect four units, one projected remaining, five still available on submission. Request a day off alone and a range with no assignment. Both count. Include 29 February 2028, reject 29 February 2027 and reversed dates. Test a 23-hour and a 25-hour local day. Both count one. A shift from 31 December through 1 January uses the start date only unless 1 January is independently requested.

On 14 December locally accept submission and eligible cancellation from 7 December. Reject 6 December regardless of the configured attendance lookback. Verify future and current dates, a wait across midnight, protected date and zone change. Recheck timely pending decisions without expiring them after seven dates. A repeated withdrawal has one effect. An attempted self-decision fails. Require ≥18 of 20 participants across both languages to submit and find pending status within 90 seconds.

## 5. Leave decisions and notices · US2 · SC-003–005

Use [leave](contracts/leave.md) and [notices](contracts/notices.md). Reject a K request including D work even with dual access. Submit separate disjoint requests. Block overlap on an unassigned date across types. Reject stale bindings after a roster change. Cancel or withdraw and resubmit. After approval try moving a covered shift or adding one on a covered day off. Both fail until authorised cancellation.

With 3 available, commit K approval of 2 while D waits on a disjoint request for 2. D returns `INSUFFICIENT_DAYS`, stays pending and 1 remains. Run the reverse as a separate fixture with D first. With 31 December off and 1 January scheduled, require 1 in each year. An unset or insufficient second year leaves both unchanged. A successful cancellation credits each original year exactly once. Verify a later year’s entered carryover is unchanged. Race approval/withdrawal, rejection/retry, cancellation/retry, stale adjustment/approval and changed authority. Across 100 operations require zero overdrafts, duplicate movements, decisions or notices.

Expect one private notice per eligible approval, rejection and cancellation. Blank rejection/cancellation fails. Verify translated generic copy, reauthorisation after transfer and dismissal without recreation. Change recipient or membership, fail publication or audit, then verify no partial debit, event, claim or notice. A local-only user still sees their result. Preserve unrelated notices for the same account.

### Concurrency protocol

Apply to **every** station `*.pg.test.ts`, including T032 and T046. No SQL imitation of service logic. Each case invokes real production writers in separate connections with `SET ROLE app_user`, tenant context and distinct retry keys except deliberate retries. Use fresh unique tenant, users, branch IDs, business rows and keys per case and repetition, including reverse schedules. Share only the intended competing resources within a case.

1. Start A and run the real operation inside its transaction. Hold commit after the contested lock using a transaction boundary in the harness. For a route that owns its transaction, pause the test connection before COMMIT without replacing any production query or guard. Record both backend PIDs with `pg_backend_pid()`. Start B without awaiting its completion.
2. From an independent observer poll `pg_stat_activity` for B with `wait_event_type = 'Lock'`, verify the expected statement and A's PID in `pg_blocking_pids(B)`. Bound polling by deadline. Fail on early completion, wrong blocker or timeout. No sleeps, timing guesses or accept-either-outcome assertions.
3. Release A exactly as scripted. Assert B's specific reply and read committed state on a fresh connection, including balances, active dates, decisions, audits, receipts and notices. Define reverse and rollback cases separately with their own exact expectations. Always release connections and clean only this case's data.
4. For each test prove a negative control by temporarily removing its named production guard in an isolated test copy. The blocking or result assertion must fail for the intended reason. Restore the guard and require **10/10 cold** independent runs per case, fresh processes and fixtures, no skips or retry-to-green. Record the guard, observed blocker, failing assertion and all restored results. Additional volume targets SC-004 and SC-007 still apply.

| Race | Fixed schedule and required outcome | Guard to remove for the negative |
|---|---|---|
| Double approval | A approves pending v1 for two days. B waits, then returns 409 `REQUEST_STALE`. One debit, approval, eligible notice and success receipt. | Shared subject lock on B, verify B waits specifically there. |
| Approval vs balance edit | Three available. A reduces by two and commits. B approval for two returns 409 `INSUFFICIENT_DAYS`, pending with one available. In a separate approval-first case the old edit revision fails and one remains. | Post-wait balance or expected-revision check, respectively. |
| Two overlapping requests | Prepare valid previews for both requests against separate funded types. A submits a day off at K. B submits an overlapping range at D using a different type. B returns 409 `DATE_CONFLICT`. Only A holds an active date. No debit. | Shared user lock on submission, verify the blocking statement before the unique index. |
| Overtime approval vs payroll lock | A runs `src/app/api/payroll-runs/[id]/process/route.ts` with `lockPayrollPeriods` and commits `draft` to `completed`. Test an already `processing` run separately. B waits at `lockAttendancePeriods`, returns 409 `PERIOD_PROTECTED` and inserts nothing. In a separate approval-first case payroll waits and a single current approval commits before protection. | Shared barrier on the overtime path. |

For other races fix A and B similarly. Withdrawal first makes approval stale. A committed cancellation or rejection followed by an identical authorised retry returns the stored result once. Correction first makes a previous approval attempt fail with `SOURCE_CHANGED`. Approval first becomes superseded on committed correction. Rolled-back correction leaves the old evidence eligible. Payroll protection first blocks dated leave approval or cancellation. Never infer contention solely from final row counts.

## 6. Overtime · US4 · SC-006–007

| Evidence | Expected |
|---|---|
| 09:00–17:00 schedule, 09:10–12:00 and 12:30–18:00 | 500 worked, 30 excluded, 480 scheduled, 20 proposed |
| 09:30–17:30 same schedule | No proposal despite late finish |
| Two visits whose fractional remainders total 61 seconds beyond schedule | One whole minute after summing |
| 20 proposed, full, partial 12 with reason or rejection on distinct fixtures | Approved 20, 12 or 0. Preserve original 20 each time. |
| 20 proposed, approval 0, 12.5, 21, missing reduction reason or self-action | Refuse, no decision or contribution |
| `without_shift` even with positive `workedUs`, incomplete, ambiguous, pending leave or approved coverage | Review or covered only, no approvable time |

Change a previously approved source to 35 minutes, then separately test a correction yielding the same 20. A new approval is necessary in both. Test a fall to zero, failed correction, manual and adjustment evidence, approval after coverage cancellation and lost responses. In 50 real correction/approval races require every effective decision to match current evidence. No old contribution returns through a coverage cycle.

## 7. Period reconciliation · US5 · SC-008–010

Place paid, unpaid, rest-day leave, a missed shift, an incomplete interval, ambiguous work, partial attendance and 12 approved extra minutes into one period. Compare [period view and 4.12 facts](contracts/period-facts.md) twice and across adjacent months. Only the clear missed shift is a candidate. Count each covered date once. A leave-only day has no occurrence or overtime. Test cancellation, tombstone replacement, stale paging, branch narrowing, 366 versus 367 days in a single facts query and page sizes 50 versus 51. No private text or monetary fields.

Race payroll processing against approval and cancellation. Verify a processing or completed run, submitted slip, non-null payment time or uncertain match blocks every affected date until formal reopening. Draft alone does not. Compare before/after ledgers, slips, profiles and commissions. Test deletion with a dismissed notice and a second tenant sharing an account. Include personal, HR, approval, overtime, period, role settings and inbox screens in the viewport matrix.

## Release evidence

- Inspect exactly `drizzle/0177_salon_leave_overtime.sql` after 0175 and 0176 integration, increasing journal timestamp, snapshot, all keys, conditional nullability, CHECK/enum definitions in `src/lib/db/schema.ts`, forced policies, grants and indexes. Require unchanged ACLs on all existing and global tables. Check application-role refusals, normal-trigger and account deletion paths with rollback. Keep unrelated account and company data. Replay in the startup transaction. Run `npm run db:generate` and require **no changes**.
- In Arabic RTL and English LTR at 390, 820, 1024 and 1440 px record every changed screen and dialog in loading, empty, success, refusal, retry and long-text states. Verify matching typed `ar`/`en` i18n keys, Gregorian local labels, Latin digits, tenant formatting, keyboard order, explicit state text, internal table scrolling with all columns, no page overflow and ≥44 × 44 px targets at every width using `touchTarget`/`button` from `src/components/attendance/presentation.ts`. Confirm ui-sdk replacements preserve props and exports.
- Preserve test output, measured SC counts, anonymised review evidence and before/after invariants. Verify no unintended changes to money, accounting, commissions, payroll, documents or other station data. Run `npx tsc --noEmit --incremental false -p .`, `npx eslint .`, `npm run validate:migrations` and `npx jest --ci`. Report load-only failures and isolated reruns. Use the heavy review in the plan. No deployment in this procedure.
