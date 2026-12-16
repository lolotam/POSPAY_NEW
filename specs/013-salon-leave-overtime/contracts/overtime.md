# Contract: Overtime calculation and decisions

Use [shared HTTP rules and approval authority](leave.md). Use the [same scoped facts reader](period-facts.md#callers-and-query) as period review. One proposal per current eligible occurrence and source revision. Derive it on read. Reads create no decision.

| Method | Request | Scoped response |
|---|---|---|
| GET /api/leave/overtime | `from,to,branchId?,userId?,state?,cursor?` | F. Approver queue and review exceptions ordered by working date and occurrence. |
| GET /api/my/leave/overtime | `from,to,branchId?,cursor?` | F. Own current proposal, decision and outcome. No colleague, approver identity or private attendance reason. |
| POST /api/leave/overtime/[occurrenceId]/decision | Strict union below | B. `leave.overtime.v1`. Return decision ID, state, revision, proposed and approved minutes. |

## Calculation

Use `readAttendanceFacts` from `src/lib/attendance/results.ts`. Require `state === 'complete'`, a non-null `occurrenceId` and known durations. `without_shift` may have a positive `workedUs` but always goes to review with no proposal and no decision route. `review`, `incomplete`, unresolved evidence and pending leave block approval. Exclude `upcoming`, `in_progress`, `missing` and `cancelled`. Approved leave excludes both overtime and absence, with conflicting work flagged.

`projectResults` uses distinct matched visits and returns decimal strings in microseconds. Parse them as exact integers. `workedUs` already excludes `gapsUs`. `scheduledUs` spans the published shift start to end. Gaps are for display only. Ignore grace, late and early adjustments, other dates and rounded display minutes.

```text
proposedMinutes = floor(max(0, workedUs - scheduledUs) / 60000000)
```

Zero creates no task. Return working date, scheduled, worked, gap and proposed quantities, source references, correction marker, `sourceRevision`, status and approved quantity separately. Format hours and minutes for display. Only current approved quantities feed [period facts](period-facts.md).

## Decision payload

| Action | Fields besides `action,sourceRevision` | Effect for 20 proposed |
|---|---|---|
| `approve` | None | Server assigns 20. |
| `partial` | `minutes` integer from 1 through proposed − 1, trimmed required `reason` | 12 approved, 8 unapproved. |
| `reject` | Required trimmed `reason`, no minutes | 0 approved. |

Reasons use 1–500 Unicode code points. Reject fractions, negative, zero or excess approval and changed totals. At full amount use `approve`. Follow [atomic transition order](../data-model.md#atomic-transition-order), including `lockAttendancePeriods` before user locks and `periodsProtected` on the full affected range after waits. Recompute `sourceRevision` from the current result `revision` and ordered dated leave events, including releases. Require different approver and employee, fresh `approveLeaveOvertime` and branch, current positive evidence and open period. Return 409 `SOURCE_CHANGED`, `ALREADY_DECIDED` or `PERIOD_PROTECTED` on stale or conflicting action.

Insert immutable decision and transactional audit. A competing correction invalidates the old contribution immediately on commit through revision mismatch, even at equal minutes. A rolled-back correction changes nothing. Reject an old decision on reread. Recompute a new pending proposal only if still eligible. No automatic reinstatement after cancellation.
