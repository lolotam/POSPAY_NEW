# Contract: Period review and 4.12 handoff

## Callers and query

`GET /api/leave/period` is a filtered F read under [approval authority](leave.md). Accept `userId,from,to,branchId?,cursor?`. Dates are inclusive Gregorian dates. Return stable date, branch, occurrence and ID ordering. No payroll permission follows from this API.

`src/lib/leave/period-facts.ts` supplies the same projection to a verified 4.12 service. Require a tenant transaction, actual session, authorised user/profile and permitted branches, dates and optional narrowing filter or previously seen identity/revision pairs. The payroll caller independently proves payroll rights. Management must prove fresh approval rights. Neither prior references nor a cursor grant access.

Export `readHistoricalAttendanceFacts` in `src/lib/attendance/results.ts` backed by a history-preserving variant of `resultHistory` in `history.ts`. Reuse `factsQuery`, overlap matching and `projectResults`. Keep the live readers unchanged for eligibility. Resolve the active caller, current tenant, module, company and activity enablement, intersect fresh caller scope with verified caller permissions and requested filter before reading. Match recorded tenant/user/profile and original branch/activity by tenant-qualified identity. Fail closed on ambiguous identity. Retain historical occurrences, visits, leave-only dates and decisions without filtering on the subject’s current user, profile or account membership status, current `user_scopes`, or branch active flag. Company scope can include inactive branches. Restricted callers need independent current scope on the recorded branch. Never substitute the subject for the caller or grant A history merely from B access. Routing a pending request to a transferred employee’s current approver never relocates the dated evidence or grants that approver access to historical facts in the original branch.

Use one consistent read snapshot per page for attendance and a **single statement** returning scoped leave dates/events and overtime decisions together, including standalone dates and released claims. Bound facts queries with `exceedsRosterDays` (366 inclusive) and pages with `MAX_ATTENDANCE_PAGE_SIZE` (50). Apply the same snapshot rules to overtime queues. For writes reread current evidence after locks at READ COMMITTED.

On page one sample server UTC `asOf` once. Sign a versioned cursor with a server-held key over that instant, tenant, caller, audience, scope, filters, range, last composite sort key and digest of all authorised source IDs, states and revisions. Verify signature and binding before reuse, reject tampering with 400 `INVALID_CURSOR`, reauthorise and reuse the signed instant across batches and pages. Recompute the digest in each fresh snapshot. On changed evidence return 409 `PERIOD_CHANGED` and restart before combining totals. Only unchanged finished dates have stable revisions and totals. Open or future dates are provisional and can change as time advances on refresh.

## Shape

| Field group | Meaning |
|---|---|
| Identity | Tenant, user, employee profile, branch, local date, preserved zone, typed stable source ID and revision. |
| Schedule | Nullable `occurrenceId`, `start.at`, `end.at`, exact `scheduledUs`, `workedUs`, `gapsUs`, whole scheduled, worked, late and early minutes plus completeness. Unknown is null. |
| Evidence | Distinct `visits` by kind and ID, `revision`, `corrected`, `state` and `unresolvedVisitIds`. Unmatched sources stay in a separate unresolved collection. |
| Leave | Request ID and revision, type ID, applied paid flag, status, this date's unit (0 or 1). Pending never counts as approved. |
| Attendance | Worked, covered, possible absence or unresolved. Keep conflict, pending and provisional flags. |
| Overtime | Source revision, nullable decision ID, status, proposed minutes and currently approved minutes (zero unless effective). |
| Reconciliation | Stable identity, current revision, previous reference when superseding a known item and zero-contribution tombstones for removed identities. |

## Projection and replacement

1. Read `attendanceOccurrences` through the projection by `workingDate`, plus scoped dated leave evidence. Join on company, employee, branch and start date. One row per occurrence. For a date with leave and no shift use `leave-date:<date-row-id>`. Never duplicate an active date alongside its matching occurrence. If a previously seen standalone claim has since been released and a shift now occupies that date, return its zero-contribution tombstone alongside the shift. A shift crossing midnight belongs only to the start month. Never allocate a second unit to the end date without a separate requested day.
2. Approved coverage wins even with attendance. Mark worked-on-leave for review. No absence or overtime. Pending, open, ambiguous and potentially related unmatched visits remain unresolved. Only a `missing` scheduled occurrence without work, coverage or conflict is a possible absence. A partial visit is not a whole-day absence. `without_shift` is review only even if `workedMinutes` is positive. Only `complete` results qualify for [overtime](overtime.md#calculation). Exclude `cancelled` from active joins.
3. Match decisions by [overtime source revision](overtime.md#source-revision) and current tip only. Separately include current leave state, released claim transitions, attendance state, decision identity and quantity in the period output revision. Pending leave is a review flag. Withhold final use without changing the underlying approved fact, balance or overtime hash. Rejection and withdrawal clear the flag even in a protected month without revising frozen decisions or payroll. Superseded, pending and rejected minutes contribute zero. Never add proposal and approval.
4. Reconcile by replacing the entire authorised date slice or upserting by stable identity and invalidating prior revisions. Return a cancelled occurrence or released standalone leave date as a zero-contribution tombstone when previously seen and still in scope. A changed branch filter cannot reveal an earlier hidden row. Totals count only current identities, once. No write on read.

Return no reason text, personal location, salary fields, document references, pay rates, payment-day conversion, commissions, deductions or accounting entries. 4.12 owns all later money decisions.

## Pre-processing warning

The advisory count covers the company. Q3 write protection applies only to employees on slips linked to a processing or completed run for the month. Before `handleProcess` posts, fetch `GET /api/payroll-runs/[id]/pending-items` with company scope, fresh `processPayroll`, attendance enablement and tenant-qualified run lookup. Return only `pendingLeaveCount` and `pendingOvertimeCount` with private no-store. For the whole tenant run month count distinct pending requests overlapping the month once each and distinct eligible undecided overtime occurrences by working date once each using the queue rules. Exclude no-shift review and blocked proposals. No names, amounts, implicit approval access or mutation.

Show both counts before confirmation in `src/app/c/[slug]/hr/payroll-runs/[id]/page.tsx`. Warn on nonzero counts. Show unavailable separately from zero. Typed `staff.payrollRunDetail.pendingItems` copy includes “Leave and overtime affect pay starting in 4.12.” / “يبدأ تأثير الإجازات والعمل الإضافي على الراتب في 4.12.” Allow proceeding without resolution. Keep the processing route, locks and calculations unchanged.
