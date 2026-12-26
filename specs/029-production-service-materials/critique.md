# Critique (astra 6.3 high, read-only, 2026-12-19)

**Verdict — BLOCKED before implementation.** I found 17 issues, including 4 critical, 9 high and 4 medium. The current `analysis.md` reports zero findings, which conflicts with the code and contract review.

I reviewed `781dd629f77562bde791fde38ce20ae0b02c9ac0`. All specification paths below are relative to `specs/029-production-service-materials/` unless stated otherwise.

## Critical

1. **[CRITICAL] Financial and behavioural decisions remain open after planning**

   `spec.md:28,115,320` — Clarifications and Assumptions, `plan.md:33,90`.

   Rejecting confirmation when stock is short is still pending. Engineering decided to write off the full service cost as waste on the first partial refund. Q8 did not explicitly settle this case. Constitution VII, lines 107–109, requires decisions on behaviour and money before planning.

   **Suggested fix**
   Record the owner's partial refund decision and document who had authority to decide Q7 and what they decided. Then update the ACs and analysis.

2. **[CRITICAL] The schema rules out a default warehouse for each branch**

   `contracts/services.md:24–28`, `spec.md:227` — AC-036.

   `src/lib/db/schema.ts:992–994` enforces `uq_warehouses_tenant_default` across the tenant. Branches A and B cannot both have an `isDefault` warehouse. The current code in `src/app/api/appointments/[id]/route.ts:265–281` selects the branch's first active warehouse.

   **Suggested fix**
   Define one workable way to select the reservation warehouse or approve a separate change to the default warehouse constraint. Test two branches, an inactive warehouse and a missing warehouse. Specify rejection codes.

3. **[CRITICAL] The proposed lock order reverses the current order**

   `plan.md:74–77` — Phase 1, `tasks.md:T007`.

   The plan puts appointments in stage 4 before `work_orders` and users. In practice, `booking/transaction.ts:20–39` locks staff, then users, then the appointment. `work-orders/[id]/invoice/route.ts:136,243–250` locks the work order before appointments. Work order cancellation also updates appointments after GL in `work-orders/[id]/route.ts:1172–1216`. These conflicting lock orders risk deadlock.

   **Suggested fix**
   Set one explicit lock order for booking, conversion, invoicing and cancellation. Include staff, waitlist and deposit as required by `LOCK_ORDER.md:17–20`. Add PostgreSQL contention tests for both race orders.

4. **[CRITICAL] Changing a request can let the same operation run twice**

   `contracts/production.md:7–9`, `data-model.md:11,29`, `tasks.md:T008`.

   Including the version and full payload in both `scope` and `fingerprint` gives a changed request a new scope, so it can escape `422 IDEMPOTENCY_CONFLICT`. This conflicts with 027 `data-model.md:35–43` and the actual key in `schema.ts:8622`.

   **Suggested fix**
   Enforce uniqueness on `(tenantId, operationScope, key)`. Bind the outcome to the membership and actor. Include the resource, version and payload in the fingerprint. Require a key for existing workshop routes that lack equivalent replay handling. Test changes to the body, resource and actor, and retries after the HTTP cache expires.

## High

5. **[HIGH] The service-to-invoice link cannot reliably prevent double deductions**

   `contracts/services.md:7,14,32–35`, `data-model.md:18,27`, `tasks.md:T032`.

   The actual salon line key is `(tenantId, appointmentId, position)` in `schema.ts:9897–9906`. However, `booking/read.ts:68–69,110–117` returns POS lines without `position`. Workshop invoices record labour with `itemId: null` in `invoice/route.ts:691–703`. Two identical services for the same customer could be linked incorrectly or treated as direct sales.

   **Suggested fix**
   Carry a stable occurrence ID from the POS draft through `sale_items` and the return. Use a composite FK and appropriate uniqueness constraints. Test two identical services, no deposit, invoicing before completion and a single-line refund.

6. **[HIGH] Implementation tasks omit workshop service and part edits**

   `contracts/services.md:27–28,36`, `tasks.md:T026–T027,T032,T042`.

   The routes `work-orders/[id]/services/route.ts` and `parts/route.ts` handle POST/PUT/DELETE independently. The first allows service edits even in the `completed` state at lines 66, 226 and 345. Work order creation also adds services and parts directly in `work-orders/route.ts:438–456`.

   **Suggested fix**
   Include all routes in the tasks. Recalculate reservations atomically on edits. Prevent deletion or modification of consumed lines outside a documented compensation process. Test part edits during completion.

7. **[HIGH] Deleting a work order can orphan a reservation or violate history constraints**

   `data-model.md:25–29,40`, `contracts/services.md:28`.

   `work-orders/[id]/route.ts:1665–1669,1705–1706` detaches the appointment and physically deletes service lines. `appointments/[id]/route.ts:815–823` deletes recurring appointments. This conflicts with retaining occurrence history and enforcing an FK that prevents deletion.

   **Suggested fix**
   Define how to delete linked entities. Release or reassign the reservation before deletion and retain a stable historical reference. Test deleting a draft converted from a confirmed appointment and deleting a series with reservations.

8. **[HIGH] The current contract cannot support cancellation after a salon service starts**

   `spec.md:109,116,258` — AC-069 and AC-047, `contracts/services.md:40`.

   `src/lib/appointments/booking/read.ts:152–160` allows `cancel` only before the appointment and only in the scheduled and confirmed states. After `arrived`, the available action is `complete`. After `completed`, cancellation is unavailable. The contract requires handling consumption during cancellation while preserving existing transitions.

   **Suggested fix**
   Define an authorised path for interruptions after service starts, or limit the scenario to workshops where the transition exists and have the owner decide the salon alternative. Add an AC for each business type.

9. **[HIGH] Early workshop invoicing covers two routes and more states than the plan describes**

   `plan.md:70`, `contracts/services.md:14,32`, `tasks.md:T030,T032`.

   Both `sales/route.ts:231,2575–2596,4229–4239` and `work-orders/[id]/invoice/route.ts:181–187` allow invoicing from `draft`, `confirmed`, `in_progress` and `completed`. The plan covers completing a work order in progress but leaves open whether invoicing a draft or confirmed order counts as ServiceCompleted.

   **Suggested fix**
   Create a transition table for both routes showing when consumption occurs and which permissions it requires in each state. Test direct invoicing racing against POS invoicing and normal completion.

10. **[HIGH] Partial cost compensation may violate 025 and 028**

    `data-model.md:46–49`, `contracts/services.md:48`.

    Splitting by issue share is too vague. 025 FR-082 and 028 §3.6 require cumulative allocation of `min(A,V)` and `abs(V−A)` across the original movement. Selecting the recovered lot does not determine its financial cost. Under 028 FR-022, restocking puts stock at the front of FIFO and a true void restores its original priority. The contract puts all recoveries at the front.

    **Suggested fix**
    Specify the full §3.6 algorithm and distinguish refunds from voids. Add an AC covering a movement across multiple layers, a one-fils difference and a partial refund in an order that differs from FEFO.

11. **[HIGH] Production that covers an existing deficit lacks financial acceptance criteria**

    `data-model.md:48`, `contracts/production.md:44,51`, `tasks.md:T015,T019`.

    A production receipt can settle an existing FIFO deficit under 028 §3.8. No AC verifies the settlement amount, its effect on 5100 and 1140, its separation from 5910 or the ban on reversing quantities used for settlement. The error table also omits `FIFO_SETTLEMENT_ACCOUNT_UNAVAILABLE` and `FIFO_COST_ADJUSTMENT_UNRESOLVED`.

    **Suggested fix**
    Test full and partial deficit coverage at a different cost, a zero settlement, account failure and rejection of a reversal for output used in settlement.

12. **[HIGH] The 027 waste model does not explicitly cover 029 sources**

    `contracts/production.md:43–46`, `contracts/services.md:48`, `data-model.md:21,28`.

    027 `data-model.md:11,22,55–71` defines waste types and links to kitchen contributions. It does not clearly map production waste or the reclassification of service consumption or finished goods. Using `manual` for production waste could conflict with the right to reverse manual waste independently.

    **Suggested fix**
    Extend 027 sources with typed references to the order or service. Reject independent reversals of sources controlled by the parent record with `WASTE_SOURCE_CONTROLLED`. Check that the loss appears once in reports and GL.

13. **[HIGH] Recipe changes can bypass consumption method safeguards**

    `contracts/production.md:31,42,46`, `tasks.md:T011–T012`.

    `recipes/[id]/route.ts:129,134,181` allows unlinking the item, disabling the recipe and deleting it. `split-issuance.ts:65–75` reads the active recipe and skips missing recipes. Protecting only the method change endpoint still lets an open order settle without ingredients. A pending production draft also blocks method changes, yet there is no way to cancel it.

    **Suggested fix**
    Use the same locks for edits to recipes and ingredients, recipe deletion and disabling item tracking. Pin the revision when the order is placed and define how to cancel a draft. Add an AC for a recipe edit during a split and for an abandoned draft.

## Medium

14. **[MEDIUM] Error codes and precedence are incomplete**

    `contracts/production.md:11–21,35,43`, `contracts/services.md:20`, `spec.md:174,268,283`.

    The contract forbids a target warehouse override yet expects `409 PRODUCTION_WAREHOUSE_MISMATCH` when one is supplied despite strict validation. Distinguish `400 RETURN_ITEM_OVER_QUANTITY` for exceeding the line total, `400 BATCH_RETURN_OVER_QUANTITY` for exceeding a specific lot's quantity and `400 BATCH_REFERENCE_INVALID` for an invalid batch reference. The contract also omits `STOCK_TRACKING_DISABLED` and `STOCK_QUANTITY_OVERFLOW` from 025.

    **Suggested fix**
    Map errors by field and route. Give errors from 018, 025 and 026 precedence over generic errors. Test each case separately.

15. **[MEDIUM] Branch isolation and RLS tests are incomplete**

    `data-model.md:11,25–29`, `spec.md:279–284`, `tasks.md:T003,T005–T006`.

    The design requires forced RLS, but the evidence model does not explicitly require recording the historical branch on each side of a transfer or reassignment, or testing a change in warehouse affiliation. 028 FR-066 and FR-073 require preserving historical scope and providing an authorised tenant erasure path.

    **Suggested fix**
    Record the event branch and original location reference. Test permissions for both branches, warehouse reassignment, revoked replay access, direct database rejection of a cross-tenant FK and erasure of a test tenant while leaving the second tenant intact.

16. **[MEDIUM] Pooling fractional reservations leaves separate completion unresolved**

    `data-model.md:18–20,44`, `contracts/services.md:25,34`.

    Two services each need `2.5000 g` of an item measured in kg. The combined `0.005 kg` can be recorded under 018 FR-080, but the individual `0.0025 kg` cannot. Removing or completing one service leaves a reservation that cannot be represented.

    **Suggested fix**
    Define pooling boundaries based on what can be completed or cancelled independently. Test confirmation followed by removal or partial completion, expecting `UOM_QTY_NOT_REPRESENTABLE` where applicable.

17. **[MEDIUM] The current returns engine has yet to demonstrate the partial refund scenario**

    `spec.md:260` — AC-049, `contracts/services.md:50`.

    Refunding `KWD 5.000` from a single service worth `KWD 15.000` requires a quantity basis. `return-amount.ts:558–565` calculates refunds in proportion to quantity, which `validation/schemas/common.ts:179–186` limits to three decimal places. For an original quantity of one, `0.333` yields `4.995` and `0.334` yields `5.010`.

    **Suggested fix**
    Use a fixture the engine can process or define an amount-based refund path with clear rules for rounding, tender limits and commission.

**Accounting note**

I reviewed `default-coa.ts`. Accounts `1140`, `1170`, `5100`, `5500` are correct. The existing general rounding account is `5900`. Account `5910` relies on 025 FR-081 and must never be replaced with `5900`. The production example of `KWD 10.000 / 24` and the `KWD 0.008` difference are mathematically correct.

**Recommendation**

Close the critical and high findings, update `analysis.md` and rerun the analysis before `/speckit-implement`.

This review was read-only. I did not edit files, run application tests or run migrations.

## Resolution

| Finding | Severity | Issue | Fix location and status |
|---|---|---|---|
| 1 | Critical | Owner decisions | Walid approved Q7 Shortage Option 2 (NON-DEFAULT) and Q8 Partial Refund Option 1 on 2026-12-26. See [Decision boundary](spec.md#decision-boundary), FR-013, AC-049, plan Constitution VII and T001. Design refresh remains required. |
| 2 | Critical | Branch warehouse | [Confirmation](contracts/services.md#confirmation-and-release), AC-036, AC-078, T022/T026. Oldest active site per branch with ID tie-break. |
| 3 | Critical | Lock inversions | [Transaction design](plan.md#phase-1--transaction-design), AC-084, T003/T007. Staff, waitlist and deposit keys precede jobs, sales, users, appointments and deposit rows. Both race orders. |
| 4 | Critical | Replay identity | [Shared rules](contracts/production.md#shared-rules-for-both-contracts), model Replay, AC-085, T005/T008/T016. Constant scope and durable actor-bound outcome. |
| 5 | High | Service billing identity | [Line identity](contracts/services.md#line-identity-and-mutation), model Billing, AC-082/083, T006/T030/T032/T042. Carry exact positions and labour IDs through original and return lines. |
| 6 | High | Workshop mutations | Service contract Interfaces and Line identity, AC-081/084, T003/T023/T026/T027/T031. Refit embedded and independent service and part writes. |
| 7 | High | Parent deletion | Service contract Line identity, model Retention, AC-080, T006/T023/T027. Atomic release or handback and tombstones. |
| 8 | High | Interruption after arrival | Walid approved Salon Interruption Option 3 (NON-DEFAULT) on 2026-12-26: direct `arrived` cancellation releases all holds by default, with later manual waste logging. Workshop interruption is unchanged. See [Cancellation](contracts/services.md#cancellation-and-refund-after-use), AC-047/048/069/090, T038/T042. |
| 9 | High | Early invoice | [Invoice matrix](contracts/services.md#completion-and-billing), AC-083/084, T003/T030/T032. Both routes and four states. |
| 10 | High | Partial compensation | [Linked compensation](data-model.md#linked-compensation), AC-086, T038/T041. Movement-level cumulative allocation, original priority on true void. |
| 11 | High | Output deficit | [Output settlement](contracts/production.md#output-settlement), AC-072 through AC-075, T015/T019/T035/T036. Separate price, settlement, physical rounding and reversal tests. |
| 12 | High | Waste ownership | [Typed sources](data-model.md#waste-ownership), AC-076, T006/T012/T019/T039/T041/T043. Independent reversal denied and reports reconcile. |
| 13 | High | Recipe bypass and draft exit | [Demand protection](contracts/production.md#demand-protection), AC-065/070/071, T009/T011/T012/T014/T018/T020/T021. Pin revisions, guard writers, cancel abandoned drafts. |
| 14 | Medium | Error precedence | [Field matrix](contracts/production.md#shared-rules-for-both-contracts), AC-018/052/077/087, T008/T014/T038. Strict destination rejection, conversion, tracking, line and batch bounds. |
| 15 | Medium | Historical isolation | [Persistence](data-model.md#persistence-and-identity), AC-088/089, T003/T005/T006/T043. Both branch stamps, reassignment, replay, FK, forced RLS and tenant erasure. |
| 16 | Medium | Fractional holds | [Exact quantities](data-model.md#exact-quantities-and-valuation), AC-079, T022/T026/T031. Validate each independent occurrence before pooling. |
| 17 | Medium | Partial refund fixture | AC-049, [service refund](contracts/services.md#cancellation-and-refund-after-use), T038/T041. Two 0.500 quantities yield KWD 7.500 each. Disposition timing remains under finding 1. |
