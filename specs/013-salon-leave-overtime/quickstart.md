# Quickstart and Verification: Salon 4.9 — Leave and Overtime

**Purpose** — Future implementation evidence for [spec.md](spec.md). No implementation or passing run is claimed. Use [data-model.md](data-model.md) and [plan.md](plan.md) for the schema and access matrix.

## 1. Independent environment

1. On the assigned implementation branch confirm 011 plus 012 occurrence, attendance revision, subject locks and period guard are present. Check package versions, installed Next.js guides and the local ui-sdk instructions before implementation. No production data, credentials, shared databases or outbound messages.
2. Build an isolated PGlite instance using `src/lib/db/test-support/replay-migrations.ts`. Replay from empty and from the immediately preceding schema with existing history. Use the real application role and tenant context. Control the database recording clock in test fixtures. Never expose a production clock override.
3. Write tests before each behaviour. Capture the expected failure and then run the targeted suites. For example after adding the suites run `npx jest --ci --runInBand src/lib/leave/__tests__ src/lib/db/__tests__/leave-overtime-migration.pglite.test.ts`. Run API, UI and deletion suites separately before the full gates.
4. Exercise persistence, retries and rollback on PGlite. For a real blocking race that PGlite cannot reproduce use only a local disposable PostgreSQL database and `*.pg.test.ts`. Follow `src/lib/pos/__tests__/shift-cash-concurrency.pg.test.ts`. Hold transaction A after locks, start B, demonstrate waiting, then commit or abort A and verify B against a fresh read. Reverse order and destroy only the test database.

## 2. Fixtures and isolation

Create active mixed tenant A with salon Kuwait K, Dubai D and a retail branch R, plus salon tenant B. Include inactive branch and activity, owner, company manager, HR, K-only and activity-scoped actors, a person with no grants, an active employee E eligible at K and D, a second employee, an inactive profile, a local-only user and a revoked membership. Include a user with a 4.13 document and no active profile. No real identities or positions.

Exercise every method as intended actor, missing session, wrong tenant, hidden branch, foreign ID, disabled HR where required, ambiguous or inactive membership and after grant revocation. Try personal subject substitution, mixed branch references, list totals, cursor reuse and retained success. Expect no foreign details, audit or mutation. Check active salon in mixed A succeeds and retail R fails even under a salon company label. Verify missing tenant context and cross-tenant composite keys directly under RLS. Keep existing permissions, staff file and POS behaviour unchanged.

Check branch overrides tenant, invalid branch falls back to a valid tenant, both invalid use Asia/Kuwait. At 2026-12-13T20:30:00Z Kuwait is 13 December and Dubai is 14 December. Change device time and display preferences. Original local evidence and arithmetic must stay fixed.

## 3. Catalogue and balances · US3 · SC-002–004

Start with no types. Create Annual (paid/limited), Other (unpaid/limited), Special (paid/unlimited) and Unpaid (unpaid/unlimited). Blank or duplicate names fail. As company HR set Annual 10 inclusive of carryover, adjust +2 with a reason, approve 3 then cancel. Expect 10, 12, 9, 12. Refuse reduction below usage, self-allocation, duplicate opening, fraction or cross-year borrowing. Distinguish zero, missing and unlimited. A new year stays unset. After transfer the balance follows E and prior branch details stay private.

Have ten authorised users reconcile an opening, adjustment and pending request. Require nine to explain the available quantity and missing pending debit within one minute. Verify a branch approver sees only permitted totals and a plain employee manager cannot decide.

## 4. Personal request · US1 · SC-001, SC-003

Preview 30 January through 2 February with one rest day, five available. Expect four units, one projected remaining, five still available on submission. Request a day off alone and a range with no assignment. Both count. Include 29 February 2028, reject 29 February 2027 and reversed dates. Test a 23-hour and a 25-hour local day. Both count one. A shift from 31 December through 1 January uses the start date only unless 1 January is independently requested.

On 14 December locally accept submission and eligible cancellation from 7 December. Reject 6 December even if the attendance lookback is 31. Verify future and current dates, a wait across midnight, protected date and zone change. Recheck timely pending decisions without expiring them after seven dates. A repeated withdrawal has one effect. An attempted self-decision fails. Require ≥18 of 20 participants across both languages to submit and find pending status within 90 seconds.

## 5. Leave decisions and notices · US2 · SC-003–005

Use [leave](contracts/leave.md) and [notices](contracts/notices.md). Reject a K request including D work even with dual access. Submit separate disjoint requests. Block overlap on an unassigned date across types. Reject stale bindings after a roster change. Cancel or withdraw and resubmit. After approval try moving a covered shift or adding one on a covered day off. Both fail until authorised cancellation.

With 3 available, race two approvals of 2 at K and D. One wins, one stays pending and 1 remains. With 31 December off and 1 January scheduled, require 1 in each year. An unset or insufficient second year leaves both unchanged. A successful cancellation credits each original year exactly once. Test unlimited with no movement. Race approval/withdrawal, rejection/retry, cancellation/retry, stale adjustment/approval and changed authority. Across 100 operations require zero overdrafts, duplicate movements, decisions or notices.

Expect one private notice per eligible approval, rejection and cancellation. Blank rejection/cancellation fails. Verify translated generic copy, reauthorisation after transfer and dismissal without recreation. Change recipient or membership, fail publication or audit, then verify no partial debit, event, claim or notice. A local-only user still sees their result. Preserve unrelated notices for the same account.

## 6. Overtime · US4 · SC-006–007

| Evidence | Expected |
|---|---|
| 09:00–17:00 schedule, 09:10–12:00 and 12:30–18:00 | 500 worked, 30 excluded, 480 scheduled, 20 proposed |
| 09:30–17:30 same schedule | No proposal despite late finish |
| Two visits whose fractional remainders total 61 seconds beyond schedule | One whole minute after summing |
| 20 proposed, full, partial 12 with reason or rejection on distinct fixtures | Approved 20, 12 or 0. Preserve original 20 each time. |
| 20 proposed, approval 0, 12.5, 21, missing reduction reason or self-action | Refuse, no decision or contribution |
| No shift, incomplete, ambiguous, pending leave or approved coverage | Review or covered only, no approvable time |

Change a previously approved source to 35 minutes, then separately test a correction yielding the same 20. A new approval is necessary in both. Test a fall to zero, failed correction, manual and adjustment evidence, approval after coverage cancellation and lost responses. In 50 real correction/approval races require every effective decision to match current evidence. No old contribution returns through a coverage cycle.

## 7. Period reconciliation · US5 · SC-008–010

Place paid, unpaid, rest-day leave, a missed shift, an incomplete interval, ambiguous work, partial attendance and 12 approved extra minutes into one period. Compare [period view and 4.12 facts](contracts/period-facts.md) twice and across adjacent months. Only the clear missed shift is a candidate. Count each covered date once. A leave-only day has no occurrence or overtime. Test cancellation, tombstone replacement, stale paging and branch narrowing. No private text or monetary fields.

Race payroll processing against approval and cancellation. Verify a processing or completed run, submitted slip, non-null payment time or uncertain match blocks every affected date until formal reopening. Draft alone does not. Compare before/after ledgers, slips, profiles and commissions. Test deletion with a dismissed notice and a second tenant sharing an account. Include personal, HR, approval, overtime, period, role settings and inbox screens in the viewport matrix.

## Release evidence

- Inspect the one new numbered SQL file, increasing journal timestamp, snapshot, all keys, conditional nullability, CHECK/enum definitions in `src/lib/db/schema.ts`, forced policies, grants and indexes. Check application-role refusals, normal-trigger and account deletion paths with rollback. Keep unrelated account and company data. Replay in the startup transaction. Run `npm run db:generate` and require **no changes**.
- In Arabic RTL and English LTR at 390, 820, 1024 and 1440 px record every changed screen and dialog in loading, empty, success, refusal, retry and long-text states. Verify translations, Gregorian local labels, Latin digits, tenant formatting, keyboard order, explicit state text, internal table scrolling with all columns, no page overflow and ≥44 × 44 px targets below 1024. Confirm ui-sdk replacements preserve props and exports.
- Preserve test output, measured SC counts, anonymised review evidence and before/after invariants. Verify no unintended changes to money, accounting, commissions, payroll, documents or other station data. Run `npx tsc --noEmit --incremental false -p .`, `npx eslint .`, `npm run validate:migrations` and `npx jest --ci`. Report load-only failures and isolated reruns. Use the heavy review in the plan. No deployment in this procedure.
