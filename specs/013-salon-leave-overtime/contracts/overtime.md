# Contract: Overtime calculation and decisions

Use [shared HTTP rules and approval authority](leave.md). Match 012 [attendance facts](../../012-salon-location-shifts-lateness/contracts/results.md) in the caller's transaction. One proposal per current eligible occurrence and source revision. Derive it on read. Reads create no decision.

| Method | Request | Scoped response |
|---|---|---|
| GET /api/leave/overtime | `from,to,branchId?,userId?,state?,cursor?` | F. Manager queue and review exceptions ordered by working date and occurrence. |
| GET /api/my/leave/overtime | `from,to,branchId?,cursor?` | F. Own current proposal, decision and outcome. No colleague, manager identity or private attendance reason. |
| POST /api/leave/overtime/[occurrenceId]/decision | Strict union below | B. `leave.overtime.v1`. Return decision ID, state, revision, proposed and approved minutes. |

## Calculation

Use only an ended, complete, uniquely matched shift. A day without a shift, an open or ambiguous interval, a pending leave conflict and incomplete work are review only. Approved leave excludes overtime and absence, with any work flagged. Missing or zero extra time has no approval task. No cross-date offsets, grace, premium or duplicate deduction.

```text
workedUs = sum(endUs - startUs over distinct allocated complete visits)
proposedMinutes = floor(max(0, workedUs - scheduledUs) / 60000000)
```

Use exact integers before division. Return working date, scheduled, worked, gap and proposed quantities, source references, correction marker, `sourceRevision`, status and approved quantity separately. Format hours and minutes for display. Only current approved quantities feed [period facts](period-facts.md).

## Decision payload

| Action | Fields besides `action,sourceRevision` | Effect for 20 proposed |
|---|---|---|
| `approve` | None | Server assigns 20. |
| `partial` | `minutes` integer from 1 through proposed − 1, trimmed required `reason` | 12 approved, 8 unapproved. |
| `reject` | Required trimmed `reason`, no minutes | 0 approved. |

Reasons use 1–500 Unicode code points. Reject fractions, negative, zero or excess approval and changed totals. At full amount use `approve`. Compare `sourceRevision` after actor/subject locks against 012 facts plus leave event history. Require different approver and employee, fresh permission and branch, current positive evidence and open period. Return 409 `SOURCE_CHANGED`, `ALREADY_DECIDED` or `PERIOD_PROTECTED` on stale or conflicting action.

Insert immutable decision and transactional audit. A competing correction invalidates the old contribution immediately on commit through revision mismatch, even at equal minutes. A rolled-back correction changes nothing. Reject an old decision on reread. Recompute a new pending proposal only if still eligible. No automatic reinstatement after cancellation.
