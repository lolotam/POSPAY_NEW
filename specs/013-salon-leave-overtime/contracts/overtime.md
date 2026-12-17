# Contract: Overtime calculation and decisions

Use [shared HTTP rules and approval authority](leave.md). Use the same projection and [signed paging rules](period-facts.md#callers-and-query) as period review, with live employee eligibility. One proposal per current eligible occurrence and source revision. Derive it on read. Reads create no decision.

| Method | Request | Scoped response |
|---|---|---|
| GET /api/leave/overtime | `from,to,branchId?,userId?,state?,cursor?` | F. Approver queue and review exceptions ordered by working date and occurrence. |
| GET /api/my/leave/overtime | `from,to,branchId?,cursor?` | F. Own current proposal, decision and outcome. No colleague, approver identity or private attendance reason. |
| POST /api/leave/overtime/[occurrenceId]/decision | Strict union below | B. `leave.overtime.v1`. Return decision ID, state, revision, proposed and approved minutes. |

## Original branch after a transfer

Owner card, 2026-12-16. For work recorded at A before a move to B, use A for management queue visibility, filters, totals, decision, replacement and replay. A distinct approver with current `approveLeaveOvertime` and scope on A can decide. B-only callers see no A rows and receive 404 for an A occurrence. Q2 routes pending leave only.

Use recorded-branch mode in both attendance readers for management overtime and the monthly payroll advisory. Keep current employee, membership, profile, caller scope and active branch/activity checks. Skip only the subject's current assignment to the working branch. Recheck under the existing locks. A transfer alone leaves `sourceRevision` unchanged. Apply Q3 protection to the employee across all affected months. The effective tip contributes once to 4.12 facts on A's original working date.

## Calculation

Export `readAttendanceFactsBatch` from `src/lib/attendance/results.ts` for the queue. Accept the verified transaction, real session, intersected branch scope, bounded dates, optional user/branch filters and server `asOf`. Resolve active subjects and visible branches in bulk, reuse `resultHistory` and `projectResults`, filter before counts and paging, and match `readAttendanceFacts` for single-subject reads. No per-employee calls. Require `state === 'complete'`, a non-null `occurrenceId` and known durations. `without_shift` may have a positive `workedUs` but always goes to review with no proposal and no decision route. `review`, `incomplete`, unresolved evidence and pending leave block approval. Exclude `upcoming`, `in_progress`, `missing` and `cancelled`. Approved leave excludes both overtime and absence, with conflicting work flagged.

`projectResults` uses distinct matched visits and returns decimal strings in microseconds. Parse them as exact integers. `workedUs` already excludes `gapsUs`. `scheduledUs` spans the published shift start to end. Gaps are for display only. Ignore grace, late and early adjustments, other dates and rounded display minutes.

```text
proposedMinutes = floor(max(0, workedUs - scheduledUs) / 60000000)
```

Zero creates no task. Return working date, scheduled, worked, gap and proposed quantities, source references, correction marker, `sourceRevision`, status and approved quantity separately. Format hours and minutes for display. Only current approved quantities feed [period facts](period-facts.md).

Q5 makes no-shift review informational. A 4.8 past correction records visit evidence. When an authorised manager publishes the retroactive shift in 4.8, recompute `sourceRevision`, refuse the old revision and allow a new decision on eligible positive overtime. No override of roster or correction guards.

## Source revision

Pin `sourceRevision` to literal `ot:v1:` followed by 64 lowercase hexadecimal SHA-256 digits. Hash UTF-8 compact JSON of the two-element array `[attendanceRevision, events]` without spaces or trailing newline. Each event is `[requestId,requestVersion,state,eventId]`, with lowercase canonical UUID strings and an integer version. Sort by request ID in ASCII order, numeric version then event ID. Select once per event for the same tenant, subject, branch and working date, retaining released dates. Include **only** `approved` and `cancelled`. No decision, pending, withdrawn or rejected event enters the hash. Freeze the exact serialised fixture and independently computed literal output in a golden test, including reordered rows and a cancelled claim.

After every wait recompute both the digest and current eligibility. Pending leave blocks a decision with 409 `SOURCE_CHANGED` even if the digest matches. Withhold the contribution while unresolved. Withdrawal or rejection clears only that flag and preserves an otherwise valid decision. Approval and cancellation each permanently invalidate the old source. Freeze decisions in protected periods, including replacements. Never rewrite or auto-supersede protected history on read. Flag unexpected evidence mismatch for reconciliation and withhold disputed minutes.

## Decision payload

| Action | Fields besides `action,sourceRevision` | Effect for 20 proposed |
|---|---|---|
| `approve` | None | Server assigns 20. |
| `partial` | `minutes` integer from 1 through proposed − 1, trimmed required `reason` | 12 approved, 8 unapproved. |
| `reject` | Required trimmed `reason`, no minutes | 0 approved. |

Reasons use 1–500 Unicode code points. Reject fractions, negative, zero or excess approval and changed totals. At full amount use `approve`. Follow [atomic transition order](../data-model.md#atomic-transition-order), including `lockAttendancePeriods` before user locks and `employeePeriodsProtected` on the full affected range after waits. Even late in the month, only employees with slips linked to processing or completed runs for an affected month are blocked (Q3). Recompute `sourceRevision` from the current result `revision` and approved and cancelled events only. Require different approver and employee, fresh `approveLeaveOvertime` and branch, current positive evidence and open period. Return 409 `SOURCE_CHANGED`, `ALREADY_DECIDED` or `PERIOD_PROTECTED` on stale or conflicting action.

Insert immutable decision and transactional audit. A competing correction invalidates the old contribution immediately on commit through revision mismatch, even at equal minutes. A rolled-back correction changes nothing. Reject an old decision on reread. Recompute a new pending proposal only if still eligible. No automatic reinstatement after cancellation.

## Correction (Q6)

Use the same decision route with a distinct replacement intent `leave.overtime.replace.v1`. Require `supersedesId`, a trimmed 1–500 character `replacementReason` and the same action-specific fields above, including `reason` for partial or reject. To reverse an approval record a superseding rejection. Require fresh non-self approval authority, open period, matching evidence and the current tip under lock. A stale predecessor returns 409 `ALREADY_DECIDED`. Append exactly one successor, audit and receipt. Preserve earlier decisions. Only the tip counts and its ID changes the period revision.
