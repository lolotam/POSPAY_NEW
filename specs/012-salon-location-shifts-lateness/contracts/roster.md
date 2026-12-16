# Contract: Shift publication and personal roster

Use [shared HTTP rules and authority](settings.md). All resources are under `/api/attendance` except personal reads. A definition is reusable. Only an occurrence schedules work.

For every business type apply `isAttendanceEnabledFor` to target branches for definitions, staff selection, previews, publication, replacement, cancellation, personal and manager reads and replay. Continue to detect conflicts company-wide without revealing hidden assignments.

| Route | Strict shape and result |
|---|---|
| GET /api/attendance/shifts | `branchId, cursor?`. F. Return authorised definitions and eligible staff selectors. No payroll or document fields. |
| PUT /api/attendance/shifts | `branchId, definitionId?, expectedVersion, name, startTime, endTime, retired`. B, `attendance.shift.v1`. HH:mm in branch time. Reject blank name, equal clocks, branch moves, stale revisions and reuse of retired definitions. |
| POST /api/attendance/roster/preview | Read-only F with branch validation. Accept the intent below without a preview revision. Return local and absolute occurrences, grace, conflicts within scope and `previewRevision`. |
| POST /api/attendance/roster | Same intent plus `previewRevision`. B, `attendance.roster.v1`. Return the first affected occurrence ID as receipt resource plus all affected IDs, including the cancelled ID on replacement, or roll back all. Reauthorise every persisted subject and the actual branch before replay. |
| GET /api/attendance/roster | `branchId, from, to, userId?, cursor?`. F, manager only. Sort by working date, start, ID. |
| GET /api/my/attendance/roster | `from, to, branchId?, cursor?`. F, current user only. Omit conflicts, other staff and audit data. |

## Intent

- `publish` requires `branchId, definitionId, definitionVersion, userIds` (distinct nonempty) and either one `date` or inclusive `from,to,weekdays` (ISO Monday 1 through Sunday 7). Reject invalid dates, duplicate weekdays, reversed or empty expansions.
- `replace` identifies one current `occurrenceId`, branch, replacement definition/version and date for the same subject. `cancel` accepts branch and occurrence ID only. Both recheck future, unstarted and no work. Reject a conflict with approved leave once 013 is present.
- If a local clock repeats, require an explicit offset choice for that occurrence and endpoint on preview and confirmation. Derive candidates server-side. A nonexistent time or non-round-tripping offset fails. A normal clock needs no offset choice. If end clock precedes start, advance one local date before resolving.
- Bind the preview digest to canonical intent, authorised subjects, definition, current policy, zone, offsets, candidate instants, current target and relevant conflicts. Preview reserves nothing. At commit lock subjects deterministically, repeat expansion, test one date per user company-wide and every overlap, including within the batch, then check digest. Return 409 `ROSTER_CONFLICT` generically for hidden work or `STALE_PREVIEW` on changed data. Require new preview.
- Return the published snapshot with working date, both local dates, zone, offsets, instants and grace. Use [results](results.md) for exceptions. A definition edit does not republish. Cancellation preserves evidence and emits a replacement revision. No split shift for breaks.
