# Contract: Period review and 4.12 handoff

## Callers and query

`GET /api/leave/period` is a filtered F read under [approval authority](leave.md). Accept `userId,from,to,branchId?,cursor?`. Dates are inclusive Gregorian dates. Return stable date, branch, occurrence and ID ordering. No payroll permission follows from this API.

`src/lib/leave/period-facts.ts` supplies the same projection to a future verified 4.12 service. Input is an authenticated tenant transaction, authorised user/profile, permitted branch scope, dates, optional narrowing branch and optional previously seen identity/revision pairs for reconciliation. The payroll consumer proves its own payroll rights before entry. Verify all supplied identifiers and filter before returning any data. Never treat a prior cursor or reference as access. Use a consistent snapshot for every source and a single as-of instant. Bind the cursor to caller, filters, date range and a digest of the ordered authorised source IDs, states and revisions. Recompute under a consistent snapshot for each page. If it changed return 409 `PERIOD_CHANGED` and require refresh before combining totals.

## Shape

| Field group | Meaning |
|---|---|
| Identity | Tenant, user, employee profile, branch, local date, preserved zone, typed stable source ID and revision. |
| Schedule | Nullable occurrence ID, start/end instants, exact scheduled and worked durations, whole scheduled, worked, late and early minutes plus completeness. Unknown is null. |
| Evidence | Distinct visit IDs, 012 revision, correction and missing or ambiguous flags. Unmatched sources stay in a separate unresolved collection. |
| Leave | Request ID and revision, type ID, applied paid flag, status, this date's unit (0 or 1). Pending never counts as approved. |
| Attendance | Worked, covered, possible absence or unresolved. Keep conflict, pending and provisional flags. |
| Overtime | Source revision, nullable decision ID, status, proposed minutes and currently approved minutes (zero unless effective). |
| Reconciliation | Stable identity, current revision, previous reference when superseding a known item and zero-contribution tombstones for removed identities. |

## Projection and replacement

1. Read 012 occurrences by working date, plus scoped dated leave evidence. Join on company, employee, branch and start date. One row per occurrence. For a date with leave and no shift use `leave-date:<date-row-id>`. Never duplicate a date alongside its matching occurrence. A shift crossing midnight belongs only to the start month. Never allocate a second unit to the end date without a separate requested day.
2. Approved coverage wins even with attendance. Mark worked-on-leave for review. No absence or overtime. Pending, open, ambiguous and potentially related unmatched visits remain unresolved. Only a finished, definitely missed scheduled occurrence without work, coverage or conflict is a possible absence. A partial visit is not a whole-day absence. Unscheduled work is review only.
3. A source digest includes 012 revision and relevant ordered leave event IDs and versions including rejection, withdrawal and cancellation. A release event still participates even when the corresponding date row is inactive. This rule applies to the overtime queue, decision write and subsequent period reads. The returned result revision also includes current decision identity and quantity. Preserve the revision on unchanged reread. Superseded approvals, pending and rejected minutes contribute zero. Never add the proposal and the approval together.
4. Reconcile by replacing the entire authorised date slice or upserting by stable identity and invalidating prior revisions. Return a cancelled occurrence or released standalone leave date as a zero-contribution tombstone when previously seen and still in scope. A changed branch filter cannot reveal an earlier hidden row. Totals count only current identities, once. No write on read.

Return no reason text, personal location, salary fields, document references, pay rates, payment-day conversion, commissions, deductions or accounting entries. 4.12 owns all later money decisions.
