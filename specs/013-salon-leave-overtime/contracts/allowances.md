# Contract: Company leave types and balances

Use [shared HTTP rules](leave.md#shared-http-rules). Company HR here means company-wide HR managers or the company owner performing HR administration with fresh `manageEmployees`, HR open and `isAttendanceEnabledFor({ tenantId })` for every business type. Resolve effective role and tenant overrides. An ordinary branch manager or a holder of approval alone cannot change a balance. Reject self-allocation and self-adjustment even for owners. Verify the subject has active employment in the company. Follow [owner grant administration](leave.md#access) for `approveLeaveOvertime`.

| Method and route | Authority and inputs | Response |
|---|---|---|
| GET /api/leave/types | Company HR, `cursor?` | Type ID, entered name, paid flag. Employee selections come from My Leave. |
| POST /api/leave/types | C, `leave.type.v1`, `name,paid` | New type ID and classification. Require nonblank unique trimmed name and a boolean. |
| GET /api/leave/allowances | Company HR, `userId,typeId,year,cursor?` | Opening, signed movements in recording order, derived availability and revision or unset. |
| GET /api/my/leave/balances | Authenticated employee, `year,typeId?,cursor?` | Own year and type summary, pending units, authorised history. Keep inaccessible branch details private. |
| POST /api/leave/allowances | C, `leave.allowance.v1`, `userId,typeId,year,openingDays` | One opening per employee/type/year across the company, including carryover. Return ID, revision and available days. |
| POST /api/leave/allowances/[id]/adjustments | C, `leave.adjustment.v1`, `deltaDays,reason,expectedRevision` | One attributable signed entry and new revision/quantity. |

## Invariants

A nonnegative integer opening is deliberate. Zero is distinct from unset. An adjustment requires a nonzero signed whole number and a trimmed reason (1–500 code points). Never expose another branch's movement text or dates through a decision queue. Provide just the applicable company quantity. Every paid or unpaid type needs its own HR-entered annual opening, including carryover. No branch dimension. Missing and exhausted balances both prevent requests. No salary-based defaults, borrowing or automatic annual grants.

Use the [shared subject and advisory allowance locks](../data-model.md#atomic-transition-order), check expected revision, aggregate exactly once. Refuse a duplicate opening, missing balance for an adjustment, stale revision or negative remainder with 409 and leave history unchanged. Debit and credit are internal [decision](leave.md) effects only. Show pending separately from the selected projection. A transfer does not change the balance key.

Example with an opening of 10, adjustment +2, approval of 3 and cancellation of 3 yields 12. A pending request for 5 projects 7 without changing 12.
