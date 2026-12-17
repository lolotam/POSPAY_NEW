# Contract: Company leave types and balances

Use [shared HTTP rules](leave.md#shared-http-rules). Require active verified identity, company-wide scope, HR module access and `isAttendanceEnabledFor({ tenantId })` for every administrative action. Within that boundary accept either effective role `owner` or `hr_manager` after fresh role resolution, or a fresh effective `manageLeaveBalances` grant. Map this new key to HR for catalogue and allowance administration only. Default off for all roles, actual owner controls role and custom-role grants, no personal source. Resolve custom/base denials through `requireFreshPermission` for the grant path. Neither `manageEmployees` nor `approveLeaveOvertime` alone qualifies. Reject self-allocation and self-adjustment even for owners. Verify active employment for the target. HR authority never confers approval.

| Method and route | Authority and inputs | Response |
|---|---|---|
| GET /api/leave/types | Company HR, `cursor?` | Type ID, entered name, paid and retired flags. Employee selections come from My Leave. |
| POST /api/leave/types | C, `leave.type.v1`, `name,paid` | New type ID and classification. Require nonblank trimmed name unique within the company, case-sensitive including retired names and a boolean. |
| POST /api/leave/types/[id]/retire | C, `leave.type.retire.v1`, scoped type ID, empty body or `{}` | Set `retired` once under lock, audit and return ID and flag. Reject a second distinct change as stale. |
| GET /api/leave/allowances | Company HR, `userId,typeId,year,cursor?` | Opening, signed movements in recording order, derived availability and revision or unset. |
| GET /api/my/leave/balances | Authenticated employee, `year,typeId?,cursor?` | Own year and type summary, pending units, authorised history. Keep inaccessible branch details private. |
| POST /api/leave/allowances | C, `leave.allowance.v1`, `userId,typeId,year,openingDays` | One opening per employee/type/year across the company, including carryover. Return ID, revision and available days. |
| POST /api/leave/allowances/[id]/adjustments | C, `leave.adjustment.v1`, `deltaDays,reason,expectedRevision` | One attributable signed entry and new revision/quantity. |

## Invariants

A nonnegative integer opening is deliberate. Zero is distinct from unset. An adjustment requires a nonzero signed whole number and a trimmed reason (1–500 code points). Never expose another branch's movement text or dates through a decision queue. Provide just the applicable company quantity. Every paid or unpaid type needs its own HR-entered annual opening, including carryover. No branch dimension. Missing and exhausted balances both prevent requests. No salary-based defaults, borrowing or automatic annual grants.

Q6 requires retirement for corrections. Never delete a type. Exclude retired types from new selections, previews, submissions and openings. Preserve pending decisions, cancellation credits, adjustments and history under original definitions. Create a replacement with a distinct name. Recheck retirement under lock before new use.

Use the [shared subject and advisory allowance locks](../data-model.md#atomic-transition-order), check expected revision, aggregate exactly once. Refuse a duplicate opening, missing balance for an adjustment, stale revision or negative remainder with 409 and leave history unchanged. Debit and credit are internal [decision](leave.md) effects only. Show pending separately from the selected projection. A transfer does not change the balance key.

Example with an opening of 10, adjustment +2, approval of 3 and cancellation of 3 yields 12. A pending request for 5 projects 7 without changing 12.

## Prior-year cancellation

Owner card, 2026-12-16. Reverse each original debit against its own year even after carryover has been entered. No automatic new-year opening, adjustment, credit or revision change from reversing a prior-year debit. For a request spanning years, reverse each year's own debit only. HR changes entered carryover manually through the reasoned adjustments endpoint with its own revision, receipt and audit.

Both authorised history projections return one entry per credit keyed by movement ID, including `calendarYear`, `daysReturned`, `balanceBefore`, `balanceAfter` and cancellation time. Match the stored audit values even after later movements. Render the original year independently of the cancellation timestamp with typed `staff.leave.history.cancellationCredit` in `messages/{ar,en}/staff.json`.

- English “Leave cancelled. {daysReturned} days returned to {calendarYear}. Balance changed from {balanceBefore} to {balanceAfter} days.”
- Arabic “أُلغيت الإجازة. أُضيف إلى رصيد سنة {calendarYear} ما يعادل {daysReturned} يومًا، فتغيّر الرصيد من {balanceBefore} إلى {balanceAfter} يومًا.”
