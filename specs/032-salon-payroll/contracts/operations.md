# Contract — Payroll operations

All paths below are under `/api`. Extend existing routes unless marked new. Use strict salon payloads, decimal strings for money, UUID identities and Gregorian dates. Return private, no-store responses. Resolve company and local actor from the authenticated session. Never accept an actor, tenant or calculated money from the body.

## Access and writes

- Inside `withTenant` or `withTenantTransaction`, bind every query, join, update and FK lookup to the tenant. Require `requireCompanyScreen` on session and fresh `loadBranchScope` for HR. Recheck `requireFreshPermission` for the active local actor, module, membership and effective denies. Recheck after waiting and before replay.
- `viewPayroll` reads HR lists, details and submitted PDFs. `processPayroll` creates, reviews, processes and cancels, including reading source facts. `viewOwnPaySlips` reads only the authenticated local user's submitted rows. Neither payroll right grants `approveLeaveOvertime`, `manageCommissions` or `manageAccounting`.
- Require one UUID `Idempotency-Key` per salon payroll mutation, reused on transport retry. Use `src/lib/idempotency/server.ts` helpers `parseIdempotencyKey`, `hashRequest`, `runIdempotentWrite` and `authorizeReplay` callback. Bind operation scope, tenant, actor, membership, route resources, ID and canonical payload. Keep company keys branchless.
- Persist the successful status and minimal receipt with the effects. Replay only after fresh authority and resource checks. Missing or malformed key 400, different request 422, in progress 503. Roll back the reservation and effects by throwing `AbortWrite` on refusal. A new key cannot bypass business uniqueness.
- Return 401 unauthenticated, 403 permission or company scope, 404 hidden/foreign, 400 invalid input and 409 state conflict with a stable code. Preserve quota and hierarchy refusals. Audit actor, operation, IDs, version and reason in the transaction. Broadcast only after commit, never salaries.

## Route matrix

| Request | Body or query | Successful result |
|---|---|---|
| POST `/payroll-runs` | `payrollMonth`, `payrollYear`, optional `employmentTypes`, `departments`, `branchId` | 201 draft run ID, status, reviewVersion, count and exclusion codes |
| GET `/payroll-runs` and `/payroll-runs/[id]` | Existing list filters or ID | 200 scoped list or run with version, totals, slip summaries and posting outcome |
| POST `/payroll-runs/[id]/review` (new) | `reviewVersion`, `confirmations` array of slipId, factId and revision | 200 replacement version and per-slip change flags |
| GET `/payroll-runs/[id]/pending-items` | No filters | 200 existing company counts only |
| POST `/payroll-runs/[id]/process` | `reviewVersion` | 200 completed run ID, version, submitted count and posting outcome |
| POST `/payroll-runs/[id]/cancel` | `reviewVersion`, `cancellationReason` | 200 cancelled run ID and affected count |
| POST `/salary-slips` | `employeeProfileId`, month and year as above | 201 slip ID, one-member run ID and reviewVersion |
| GET `/salary-slips` and `/salary-slips/[id]` | Existing filters or ID | 200 HR summary or detail with breakdown and permitted review data |
| GET `/my/salary-slips` and `/my/salary-slips/[id]` | Existing filters or ID | 200 own submitted projection without private source IDs |
| GET `/salary-slips/[id]/pdf` and `/my/salary-slips/[id]/pdf` (new) | `locale=ar` or `locale=en` | 200 submitted PDF after the corresponding read guard |

Use the existing HR year range 2000–2100 and month 1–12. Reject unknown fields including supplied days, amounts or totals before schema defaults. Select active monthly profiles with the existing employment and department filters. A validated optional branch narrows staff by current branch eligibility, including company-wide staff. It never partitions salary or filters the full evidence used for pay.
List existing live slips as skipped. Refuse an empty selection, ambiguous identity, unsupported frequency, missing active Basic structure or invalid formula with an actionable explanation. Never silently lose a calculation failure. Generate document numbers only after preflight. Retain membership on review. A changed roster requires cancellation and recreation.
Review supplies the full set of confirmed candidate identities. Reject duplicates, unknown or changed confirmations. Empty confirmations refresh without deductions for absence. Only processors receive actionable evidence. Refresh the detail after each receipt. Fetch the advisory counts before every submission, including individual submission. Show pending leave and eligible undecided overtime separately. An unavailable warning permits confirmation. An unavailable calculation source cannot be treated as zero.
For new salon slips reject direct `PUT /salary-slips/[id]` money/day edits. Delegate `POST /salary-slips/[id]/{submit,cancel}` to the same run operation for a single member with the same version and reason rules. For a larger run return 409 `USE_PAYROLL_RUN`. Historical submitted documents keep their original ownership and cancellation path. Recreate unsubmitted legacy salon drafts before processing. Never re-post an individually submitted member. Preserve non-salon contracts.

## Serialisation and accounting

1. Take `lockPayrollPeriods` in a separate first lock statement at READ COMMITTED. Verify actor and scope, reserve the key and lock run and slips in ID order. Recheck stored company type under `lockLegacyCommissionCutover` before commission work. Apply the same cutover, `lockStatementStream` and header lock order in statement operations needing those locks. Order streams by employee/currency and headers by ID.
2. Lock source profiles, structures, component rows and advances in stable order. Serialise changes to their membership with their parent lock. Re-read after waits. Compare complete current facts, statement eligibility, profile, components, advances, currency and recomputed totals against the reviewed version before entering processing. Return 409 `PAYROLL_REVIEW_CHANGED` on drift. Never submit unseen changes.
3. Insert allocations and recovery records, update advances and prepare one voucher from the submitted set. In `POST /salon-statements/[id]/pay` recheck live allocation after locking the header. Return 409 `STATEMENT_IN_PAYROLL` with no payment. Exclude allocated rows from `/salon-statements/payable` counts and results. Show allocation on detail without salary data. Preserve existing bank permissions, retry contract, CSV evidence and switch-away guard.
4. Lock accounting settings once. Missing configuration fails closed. For D4 call `postIfEnabled`. ON requires open covering fiscal year, open date, eligible same-company accounts of correct class and currency, and nonempty balanced `createExactGLEntries` result for a nonzero accrual. OFF records `posting skipped: auto-post off`. Record a zero accrual separately without empty entries.
5. Debit salary expense for adjusted gross including commission, debit employer expense for contributions. Credit net salary payable, employee advance receivable for recoveries, component payable accounts for deductions and statutory payable for employer contributions. Omit zero legs. Require applicable mappings, with statutory default only for statutory lines. Use `payroll_run` and run ID once. No `salary_slip` or `commission_payout` voucher for this flow.
6. Atomically submit all members and complete the run. Missing accounts, closed periods or posting failures abort every effect with `ACCOUNTING_CONFIGURATION_REQUIRED`, `ACCOUNTING_PERIOD_CLOSED` or `PAYROLL_POSTING_FAILED`. Do not swallow failures.
7. Cancellation locks in the same order, refuses paid evidence, checks original posting outcome, plans all reversals before ledger writes and reverses posted legs once even if auto-post changed. A missing expected reversal aborts. Release claims, undo recoveries, cancel slips and run together. Draft cancellation creates no financial effects.

## PDF and screens

Return `application/pdf`, `Content-Disposition: attachment` with a safe slip filename, and `Cache-Control: private, no-store`. Render only authorised submitted values. Include frozen labels, dates, currency, slip number, days and basis, adjustments, commission, component totals, advance deduction and remainder, and net. Use embedded fonts, shaped RTL, isolated Latin digits and repeated headers on page breaks. Fail closed on rendering errors without serving partial bytes.
Use translated states for loading, empty selection, exclusions, review changes, retry, confirmed cancellation and posting failure. Keep every table column with internal horizontal scrolling, smaller text on phones, no page overflow and targets at least 44 px below 1024 px.
