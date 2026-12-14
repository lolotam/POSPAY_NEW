# Contract: Company leave types and balances

Use [shared HTTP rules](leave.md#shared-http-rules). Company HR here means company-wide HR managers or the company owner performing HR administration with fresh `manageEmployees`, HR open and an active salon activity. Resolve effective role and tenant overrides. An ordinary branch manager or a holder of approval alone cannot change a balance. Reject self-allocation and self-adjustment even for owners. Verify the subject has active employment and salon eligibility. Use the existing role permission editor for `approveLeaveOvertime`, never an allowance endpoint.

| Method and route | Authority and inputs | Response |
|---|---|---|
| GET /api/leave/types | Company HR, `cursor?` | Type ID, entered name, paid and limited flags. Employee selections come from My Leave. |
| POST /api/leave/types | C, `leave.type.v1`, `name,paid,limited` | New type ID and classification. Require nonblank unique trimmed name and two booleans. |
| GET /api/leave/allowances | Company HR, `userId,typeId,year,cursor?` | Opening, signed movements in recording order, derived availability and revision or unset/unlimited. |
| GET /api/my/leave/balances | Authenticated employee, `year,typeId?,cursor?` | Own year and type summary, pending units, authorised history. Keep inaccessible branch details private. |
| POST /api/leave/allowances | C, `leave.allowance.v1`, `userId,typeId,year,openingDays` | One opening per limited type/year, including carryover. Return ID, revision and available days. |
| POST /api/leave/allowances/[id]/adjustments | C, `leave.adjustment.v1`, `deltaDays,reason,expectedRevision` | One attributable signed entry and new revision/quantity. |

## Invariants

A nonnegative integer opening is deliberate. Zero is distinct from unset. An adjustment requires a nonzero signed whole number and a trimmed reason (1–500 code points). Never expose another branch's movement text or dates through a decision queue. Provide just the applicable company quantity. Type classification is independent from allowance treatment. Attempts to allocate to an unlimited type fail. No salary-based defaults, borrowing or automatic annual grants.

Lock subject and allowance, check expected revision, aggregate exactly once. Refuse a duplicate opening, missing balance for an adjustment, stale revision or negative remainder with 409 and leave history unchanged. Debit and credit are internal [decision](leave.md) effects only. Show pending separately from the selected projection. A transfer does not change the balance key.

Example with an opening of 10, adjustment +2, approval of 3 and cancellation of 3 yields 12. A pending request for 5 projects 7 without changing 12. Unlimited uses null quantity and an explicit unlimited label.
