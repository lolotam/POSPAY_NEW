# Critique (astra 6.3 high, read-only, 2026-12-19)

# Adversarial critique — Station 6.8

**Verdict: BLOCK implementation pending specification fixes.**

31 findings — 6 critical, 17 high, 8 medium.

**Acceptance coverage:** All 25 FRs have a corresponding Given/When/Then row containing at least one three-decimal amount. FR-019 has two. The structural count passes. Behavioral coverage remains insufficient.

All references below are relative to `specs/031-customer-credit-tags-block/` unless otherwise stated.

## Critical

1. **[Critical] Invoice void can silently release committed credit.**  
   **Location:** `contracts/transactions.md:33–42`, `data-model.md:40–42`, T014/T023.  
   `src/app/api/sales/[id]/route.ts:1308–1392` restores sales-order fulfillment and reservations on invoice void. Spec 018 FR-047 explicitly requires this. The credit contract defines no corresponding hold restoration. Voiding a 10.000 invoice against a 30.000 commitment could leave only 20.000 reserved while the entire order remains confirmable.  
   **Fix:** Define atomic restoration of the eligible deferred share, including partial invoices, cancelled orders, intervening limit reductions, blocks and repeated voids. Preserve mandatory financial correction even when restored exposure exceeds the limit.

2. **[Critical] Direct POS work-order invoicing lacks explicit hold substitution.**  
   **Location:** `contracts/api.md:47–49`, `tasks.md` T010/T014.  
   `src/app/api/sales/route.ts:2575–2605,4229–4243` invoices work orders directly. Its locked projection currently omits the work-order customer and financial commitment. T014 names only the dedicated invoice routes. A 30.000 reserved work order could be charged twice against capacity or marked invoiced without consuming its hold correctly.  
   **Fix:** Require the POS adapter to lock and resolve the authoritative work-order customer, reject conflicting buyer IDs, subtract the eligible hold during projection and clear it atomically. Race POS against the dedicated invoice endpoint.

3. **[Critical] Verified order-payment coverage has no authoritative persistence contract.**  
   **Location:** `spec.md` AC-05/07, `contracts/transactions.md:37–40`, `data-model.md:32–42`.  
   AC-05 promises a 25.000 hold on a 30.000 order with 5.000 already paid. Neither order header in `schema.ts:2123–2153,6923–6950` carries that payment allocation. The sales-order invoice explicitly supplies `paid: '0'` and writes `paidAmount: '0'`. No source, ownership, reversal or consumption mechanism for the proposed 5.000 is specified.  
   **Fix:** Identify supported existing payment evidence per order type and its allocation lifecycle. Otherwise reserve the entire unpaid amount and remove unsupported prepaid variants. Never manufacture payment coverage.

4. **[Critical] Offline receipt sequencing can permanently prevent reconciliation.**  
   **Location:** `data-model.md:48–55`, `contracts/transactions.md:50–57`, T026/T027.  
   `Notice.sequence` consumes a unique device sequence. Existing reconciliation in `src/lib/pos/offline/credit-server.ts:85–95` requires the distinct action count to equal `finalSequence`. The action schema does not include a notice operation. Actions 1 and 3 separated by notice 2 would produce count 2 against final sequence 3. The remaining 2.000 could stay reserved indefinitely.  
   **Fix:** Specify whether receipt markers are separate ordered evidence or actual authenticated actions. Update sequence validation, reconciliation, recovery and closure consistently. Add a complete issue–notice–sync–release AC.

5. **[Critical] Offline parent processing can prevent honoring an eligible completed sale.**  
   **Location:** `spec.md` Q7, AC-20/21, `contracts/transactions.md:52–58`.  
   Existing replay processes order creation, edits and sale actions individually. `src/lib/pos/offline/replay.ts:224–237` blocks descendants when a parent remains unresolved. `settlement.ts:30–39` requires a persisted parent order. Applying the unfinished-order rule to an earlier queued `order.create` can prevent its proven completed child from ever posting.  
   **Fix:** Classify the complete authenticated dependency chain before applying block rules. Define how eligible completion materializes its required parents exactly once. Test an entirely offline-created order, subsequent block, reconnect and duplicate sync.

6. **[Critical] Vehicle down payments do not satisfy the promised money controls.**  
   **Location:** `plan.md` Constitution II and Phase 2, `contracts/api.md:47`, T010.  
   `src/app/api/vehicle-sales/route.ts:304–394` derives `paidAmount` from `downPayment`, labels it cash or bank transfer and marks the sale completed. The inspected writer contains no corresponding shift-controlled cash collection, payment-row insertion or ordinary GL posting. A 10.000 down payment could reduce exposure without the financial evidence required by constitution II.  
   **Fix:** Define which verified settlement evidence can reduce vehicle debt. Require drawer, tender, advance and GL reconciliation for cash and financed variants. Escalate any unsupported financial behavior before implementation.

## High

7. **[High] Full-block coverage omits layaways.**  
   **Location:** `contracts/api.md:43–52`, T019.  
   `src/app/api/layaways/route.ts:275–306` creates named commitments, and `[id]/complete/route.ts:499–536` produces a paid sale. Neither appears in the integration matrix. Q4 prohibits new cash sales under full block.  
   **Fix:** Cover creation and completion explicitly. Preserve authorized existing collections, cancellation, forfeiture and refunds. Define review for prepaid unfinished layaways.

8. **[High] Unfinished-order review has no complete resolution lifecycle.**  
   **Location:** `contracts/transactions.md:30`, `contracts/api.md:54`, `data-model.md:38–42`.  
   The contract requires detecting historical blocks even after unblocking. Only sales and work orders receive dedicated review fields and routes. Restaurant orders, held sales, bookings and other affected sources have no defined durable reviewed-version evidence or resolution contract.  
   **Fix:** Specify persistence, authorization, cancellation and resume behavior for every affected source. Verify a resolved block does not reopen after another edit or retry.

9. **[High] Credit-only review rules can contradict Q4.**  
   **Location:** `spec.md` Q4/Q7 and Edge Cases, `contracts/transactions.md:19,30,56`.  
   The contract broadly sends affected existing orders to review even when paid. Q4 permits fully paid trade under credit-only blocking. Q7 explicitly concerns disconnected devices. The proposed rule extends this restriction to ordinary online open orders without a recorded owner decision.  
   **Fix:** Separate online eligible cash fulfillment from offline unfinished-order review. Record an owner decision if online prepaid orders must also be frozen.

10. **[High] Existing customer locks cannot safely be upgraded indiscriminately.**  
    **Location:** `contracts/transactions.md:28–29`, T008/T009/T013.  
    Work-order invoicing chooses `FOR SHARE` for fully paid invoices at `work-orders/[id]/invoice/route.ts:214–225`. Such invoices can now release a positive hold. Taking `FOR UPDATE` later risks concurrent lock-upgrade deadlocks. Sales-order and vehicle invoices currently use `FOR NO KEY UPDATE`, which already serializes their debt writers.  
    **Fix:** Specify the strongest required lock at the first read on each path, including fully paid hold consumption. Preserve compatible existing lock modes where sufficient. Add two simultaneous paid work-order invoices for one buyer to the PostgreSQL race suite.

11. **[High] The shared lock-order contract does not reconcile appointment ordering.**  
    **Location:** `contracts/transactions.md:25–31`, T019.  
    `appointments/[id]/route.ts:198–251` locks the appointment before validating customers. Work-order invoicing uses customer before linked appointments through `lockReferences`. New credit-policy locking changes contention on these paths. The generic stage list does not resolve the difference.  
    **Fix:** Document the complete acquisition order for conversion, appointment editing, invoicing and cancellation. Require discovery and revalidation of linked IDs. Add a concurrent conversion/invoice/customer-policy test.

12. **[High] Cross-branch hold aggregation lacks an executable RLS boundary.**  
    **Location:** `plan.md` Constitution I, `contracts/transactions.md:5–15`, T009/T017.  
    `drizzle/0150_branch_rls_operational.sql:97–99` restricts work orders by branch. Existing R3 explicitly elevates bounded reads in `src/lib/customers/credit-limit.ts`. Ordinary branch-scoped hold queries can omit another branch's commitments. The existing branch-writer ratchet inventories allowed elevation sites.  
    **Fix:** Define one bounded aggregate read covering D, O and H, with explicit tenant/customer predicates and guaranteed scope restoration. Test hidden work-order holds, hidden sales-order holds, foreign tenants and restoration after failure.

13. **[High] Missing-customer behavior is inconsistent across actual writers.**  
    **Location:** `spec.md` AC-02/04, `contracts/api.md:62`.  
    POS currently distinguishes `ON_ACCOUNT_NEEDS_CUSTOMER`, an uncoded legacy credit refusal and `SPLIT_CUSTOMER_REQUIRED` at `sales/route.ts:2404–2462`. Vehicle and sales-order invoices conditionally skip their guard when `customerId` is absent.  
    **Fix:** Specify the exact response per adapter, including legacy partial cash, split tender, guest work invoice and vehicle financing. Require a resolved customer for every positive receivable.

14. **[High] AC-08 expects the wrong posting-failure code.**  
    **Location:** `spec.md:55`, `contracts/api.md:78`, T012.  
    Injected posting failure expects `500 CUSTOMER_COMMIT_FAILED`. Specs 026 FR-046 and 028 FR-055 require `500 GL_POSTING_FAILED` or `500 STOCK_POSTING_FAILED` according to failure location. Missing mandatory rounding mapping requires `409 STOCK_ROUNDING_ACCOUNT_UNAVAILABLE`.  
    **Fix:** Split AC-08 into stock persistence, GL posting, unavailable mapping and customer-specific persistence failures. Preserve the inherited codes and prove the original 30.000 hold survives each failure.

15. **[High] Offline allocation uses the wrong HTTP method and refusal precedence.**  
    **Location:** `contracts/api.md:52,72–76`, `spec.md` AC-22.  
    The real allocation route exports **PUT** `/pos/offline/devices/[deviceId]/credit`, not POST. `credit-server.ts:30–63` also returns `CREDIT_RECONCILIATION_REQUIRED` for an active generation before checking a buyer's policy. AC-22 starts with a remaining allowance and promises `CUSTOMER_CREDIT_BLOCKED` for another allocation.  
    **Fix:** Correct the method. Separate active-generation rejection from a fresh eligible device requesting allocation for a blocked customer. Specify precedence and the existing `error` envelope.

16. **[High] Authenticated offline mismatch handling contradicts the existing replay boundary.**  
    **Location:** `contracts/api.md:76–80`, `contracts/transactions.md:55–60`.  
    `replay.ts:105–114` rejects some allocation-binding mismatches with HTTP 409 before action reservation. `settlement.ts:70–76` distinguishes `CREDIT_MISMATCH` from `CREDIT_NOT_AUTHORIZED`. The contract broadly maps authenticated mismatches to review.  
    **Fix:** Separate invalid admission, authenticated business conflicts and settlement failures. Specify which produce transport refusal, persisted review or quarantine. Preserve existing stronger failures.

17. **[High] Null-limit behavior conflicts with unresolved offline exposure.**  
    **Location:** `spec.md` R3/Q3 and AC-02, `contracts/transactions.md:21–23`.  
    Existing `creditCapacity()` refuses a null limit while an unreconciled positive reservation exists. The new contract declares unlimited ordinary capacity without calling out this change. AC-02 excludes holds.  
    **Fix:** Explicitly state the intended rule when clearing a limit with 10.000 reserved, including new ordinary debt, valid prior completion, reconciliation and prohibition of new offline grants. Align implementation and tests with the owner's null-limit decision.

18. **[High] Sales-order status changes can invalidate a live hold without invoicing.**  
    **Location:** `data-model.md:36–42`, `contracts/transactions.md:33–42`, T013.  
    `sales-orders/[id]/route.ts:16–20,223–284` permits direct transitions from confirmed to fulfilled. The proposed hold model permits positive holds only in confirmed or partially fulfilled states. A status-only transition has no defined invoice, quantity or hold disposition.  
    **Fix:** Require authoritative fulfillment evidence before closing a commitment. Reject unsupported status-only completion and test that an attempted transition preserves both reservations.

19. **[High] Customer deletion conflicts with append-only policy history.**  
    **Location:** `data-model.md:18–30,59–70`, T004/T005/T018.  
    `customers/[id]/route.ts:300–366` archives customers with offline allocation history but otherwise attempts physical deletion. New mandatory policy-event FKs can reject deletion. Existing checks also omit sales orders and consider only draft work orders.  
    **Fix:** Define normal customer archival for retained policy history, tag-link handling and active commitment dependencies. Cover deletion racing confirmation and ensure a blocked customer cannot lose its policy through ordinary maintenance.

20. **[High] FIFO cost ownership is absent from order-invoice acceptance criteria.**  
    **Location:** `spec.md` AC-07/08, `contracts/transactions.md:44–46`, T012/T022.  
    Spec 028 FR-014 requires a cost-only `fifo_fulfilment` voucher for each pending sales-order fulfillment. FR-018 separately assigns work-order direct COGS and WIP release. AC-07 checks only debt, holds and physical quantity.  
    **Fix:** Assert exact Dr COGS/Cr Inventory amounts for partial fulfillment, no second cost on collection, WIP release without another Inventory credit, and the correct inverse on void or cancellation.

21. **[High] Return-to-waste accounting is insufficiently specified.**  
    **Location:** `spec.md` AC-17/18, `contracts/transactions.md:46`, T022.  
    AC-18 asserts only final stock and 6.000 expense. Specs 027 FR-022/023 and 028 §3 require linked receipt and disposal, original cost ownership, independent physical rounding pairs and no intervening saleable availability.  
    **Fix:** Assert stock `4 → 6 → 4`, Dr Inventory/Cr COGS 6.000, Dr mapped 5500/Cr Inventory 6.000, debt reduction 10.000, exact original entitlement consumption and separate 5910 pairs when applicable. Test original posting suppression and failed disposal rollback.

22. **[High] Order retries can duplicate partial invoices after key cleanup.**  
    **Location:** `contracts/transactions.md:27`, `data-model.md:40`, T014.  
    Existing `idempotency_keys` are purged after seven days by `src/app/api/cron/cleanup-idempotency-keys/route.ts:9–28`. The partial-invoice request schema has no required source version. Replaying an old one-piece invoice after cleanup can consume another available piece.  
    **Fix:** Define mandatory operation identity, expected source revision and durable fulfillment evidence. Test same-key replay before and after ordinary idempotency retention expires.

23. **[High] Generic policy-write protection can lose explicit nulls before validation.**  
    **Location:** `contracts/api.md:16`, T006/T015/T018.  
    `src/lib/validation/helpers.ts:22–33,80` strips null and empty values by default. Existing customer routes call `validateBody` before processing protected fields. Removing `creditLimit` from a permissive Zod schema can also silently discard it. This conflicts with the required refusal of explicit null clears.  
    **Fix:** Detect protected-property presence on the raw request before normalization and unknown-field stripping. Test null, zero, empty string, omitted field and import-column variants separately.

## Medium

24. **[Medium] Policy replay cannot reliably reproduce the original warning.**  
    **Location:** `contracts/api.md:14`, `data-model.md:18–30`.  
    The event stores policy snapshots and reason, but omits the original exposure and warning result. A 50.000 limit below 80.000 exposure may become sufficient after collection. Recomputing the response on retry would change the original result.  
    **Fix:** Persist the authorized response or sufficient immutable decision evidence. Test replay after collection and after a later policy change.

25. **[Medium] POS preview conflates required collection with additional collection.**  
    **Location:** `spec.md` AC-13, `contracts/api.md:18–31`, `contracts/transactions.md:17–21`.  
    The formula subtracts proposed valid tender, while the credit-only rule says full payment is required. A 15.000 basket with 5.000 already entered should clearly display the remaining 10.000 under credit-only.  
    **Fix:** Define cumulative versus additional payment fields consistently. Add partial cash, wallet redemption, applied deposit, source-hold replacement, unlimited and full-block previews.

26. **[Medium] Wallet and invoice debt need an explicit POS regression fixture.**  
    **Location:** `spec.md` AC-01/13, T017/T020.  
    `POSPaymentModal.tsx:1041–1056` displays spendable `customerCredit` derived from the existing store-credit balance. AC-13 contains no simultaneous wallet, order hold or device reservation.  
    **Fix:** Show distinct labels and values. Given debt 44.000, limit 50.000, wallet 9.000, hold 2.000 and offline remainder 1.000, verify available 3.000 independently of wallet redemption. Verify cashier JSON and rendered UI.

27. **[Medium] Collection and reversal coverage does not exercise the actual receivables model.**  
    **Location:** `spec.md` AC-11/16, `data-model.md:46`, T015/T021.  
    AC-11 references a reversal without first posting the payment. `customerUnpaidBalance()` derives invoice debt from payment allocations, reconciliation and linked returns. The accounts-receivable report also includes additional accounting activity outside that definition.  
    **Fix:** Add an explicit sequence covering invoice 80.000, allocated payment 30.000, limit 50.000, reversal restoring 80.000, refusal of 0.001 and subsequent settlement. Include unallocated advances and standalone journal balances to prove the intended distinction.

28. **[Medium] AC-06 assumes editable confirmed sales-order amounts.**  
    **Location:** `spec.md:53`, T011/T013.  
    `sales-orders/[id]/route.ts:255–268,387–388` limits commercial line editing to drafts. The example does not identify which supported writer produces the 40.001 increase and 20.000 reduction.  
    **Fix:** Assign the resize scenario to a genuinely editable work-order path. Add a separate confirmed sales-order edit refusal with unchanged hold and stock reservation.

29. **[Medium] Tag authorization and filtering lack negative acceptance scenarios.**  
    **Location:** `spec.md` AC-23–25, `contracts/api.md:34–41`, T029.  
    The contract restricts vocabulary reads and assignment differently from customer-list access. It does not clearly resolve who can filter by a known tag ID without vocabulary access.  
    **Fix:** Define filter authorization explicitly. Include unauthorized linking/removal, cross-tenant IDs, duplicate filter IDs, NFC-equivalent names, pagination and stable ordering. Retain identical 10.000 checkout outcomes.

30. **[Medium] Proposed product choices lack dated decision provenance.**  
    **Location:** `spec.md:140–146`, `plan.md` Phase 0, `analysis.md` Next actions.  
    The tag permission mapping, approved display vocabulary and offline receipt design remain proposed choices. `analysis.md` says to validate them later while claiming zero unresolved findings. Constitution VII requires open questions settled before planning.  
    **Fix:** Record dated PM decisions for technical choices. Obtain owner clarification for behavioral changes, particularly online prepaid-order review. Remove the unconditional zero-open-questions claim until resolved.

31. **[Medium] The analysis report overstates acceptance completeness.**  
    **Location:** `analysis.md` Method, Coverage Summary and Metrics, `spec.md:123–125`.  
    Counting rows and task references demonstrates traceability. It does not establish complete behavioral acceptance or executable scenarios. Several requirements exist only as short labels embedded in a single example.  
    **Fix:** Give each FR a standalone normative statement, retain discrete Given/When/Then scenarios, and track positive, negative, replay, rollback, authorization and concurrency coverage where applicable.

## FR-by-FR acceptance audit

Every row has Given/When/Then columns and at least one three-decimal KWD amount. The following table identifies the remaining substantive coverage gaps.

| FR | Current AC | Principal missing acceptance case |
|---|---|---|
| 001 | 01 | Applied wallet, several simultaneous holds |
| 002 | 02 | Null ceiling with outstanding offline reservation |
| 003 | 03 | Allocation, policy and reversal races |
| 004 | 04 | Successful boundary invoice per writer, guest refusal |
| 005 | 05 | Authoritative prepaid evidence, unlimited commitment |
| 006 | 06 | Supported resize path, cancellation replay, reassignment |
| 007 | 07 | Invoice void, POS work-order conversion, fractional residual |
| 008 | 08 | Separate stock, GL and customer persistence failures |
| 009 | 09 | Generic create/import, explicit null, revoked permission |
| 010 | 10 | No-op change, altered retry, rollback of audit insertion |
| 011 | 11 | Actual payment and reversal sequence |
| 012 | 12 | Layaways, waitlist promotion, zero-priced booking |
| 013 | 13 | Proposed tender, wallet, holds, unlimited and stale quote |
| 014 | 14 | Status-to-status transition, repeated block and prior review |
| 015 | 15 | Restricted-branch aggregate and scope restoration |
| 016 | 16 | Tender cap, partial settlement, closed shift, auto-post off |
| 017 | 17 | Expired batch, quarantine, partial return entitlement |
| 018 | 18 | Linked disposal rollback, separate rounding pairs |
| 019 | 19, 26 | Missing 5910, posting suppression, WIP and monetary settlement |
| 020 | 20 | Fully offline parent chain, lost acknowledgment |
| 021 | 21 | Authorized resolution, cancellation, renewed block |
| 022 | 22 | Notice sequence reconciliation, fresh-device allocation |
| 023 | 23 | Unicode normalization and name boundaries |
| 024 | 24 | Unauthorized links, filter permissions, pagination |
| 025 | 25 | Existing loyalty discounts and blocked tagged customer |

**Verified correct:** AC-01 arithmetic, AC-07 nominal substitution arithmetic, AC-13 baseline quote, AC-26's `0.008 KWD` rounding reconciliation, mapped `5500`, and the distinction between physical `5910` and monetary cost-of-sales settlement. The current default chart lacks `5910`, correctly assigned to dependency 025.

**Recommendation:** Resolve findings 1–23 before implementation and rerun the cross-artifact analysis. Expand the ACs around actual state transitions instead of targeting an arbitrary scenario count.

Read-only review completed. No files edited. The Spec Kit prerequisite script attempted a feature-pointer write, which the sandbox denied. The pointer remains absent. No runtime tests or database operations were performed.

## Resolution

2026-12-19. The review above records the original draft. Locations below refer to the revised package. API means [contracts/api.md](contracts/api.md), transactions means [contracts/transactions.md](contracts/transactions.md) and model means [data-model.md](data-model.md). The proposed rules for D1–D3 remain subject to owner decisions. [Analysis](analysis.md) separates draft coverage from approval and runtime evidence.

| Finding | Severity | Subject | Fix location |
|---|---|---|---|
| 1 | Critical | Invoice void | AC-07d/e, transactions “Order transitions” (Void), T012/T014/T023 |
| 2 | Critical | POS work substitution | AC-07c, API “Existing writers”, T008/T010/T014 |
| 3 | Critical | Order coverage | P3, AC-05a/b, model “Order commitments”, T011/T013 |
| 4 | Critical | Receipt sequencing | P2, AC-22a/d, model Notice.highWater, transactions “Closure”, T024/T026/T027 |
| 5 | Critical | Offline ancestry | AC-20a/b, transactions “Admission and application” steps 2–3, T024/T027 |
| 6 | Critical | Vehicle evidence (D1 Option 1, owner-approved 2026-12-26) | AC-04c–e, API “Existing writers”, transactions “Vehicle settlement”, T007/T010 |
| 7 | High | Layaways | AC-12b, API “Review matrix”, T016/T019/T021 |
| 8 | High | Automatic online resume (D2 Option 2, NON-DEFAULT, owner-approved 2026-12-26); offline Q7 review unchanged | AC-14b/21a–c, model “Source decisions and archival”, API “Review matrix”, T019/T025/T028 |
| 9 | High | Online paid trade | P4, AC-12a/b, transactions “Review lifecycle”, T016/T019 |
| 10 | High | First lock modes | AC-03c, transactions “Ordered write protocol” step 3, T008/T009 |
| 11 | High | Appointments | AC-03d, transactions “Ordered write protocol” steps 1–2, T008/T019 |
| 12 | High | Branch aggregation | AC-15b, transactions “Bounded company read”, T009/T017 |
| 13 | High | Missing buyer | AC-04a/b, API “Buyer matrix”, T007/T010 |
| 14 | High | Failure codes | AC-08b–e, API “Stable refusal matrix”, T012/T014 |
| 15 | High | Allocation method and precedence | AC-22b, API “Offline boundary”, T024/T027 |
| 16 | High | Replay failures | AC-22c, transactions “Admission and application” steps 1 and 4–5, T024/T027 |
| 17 | High | Null with exposure | P3, AC-02b, transactions “Projection and preview”, T007/T009 |
| 18 | High | Status-only closure | AC-06b, transactions “Order transitions” (Changes), T011/T013 |
| 19 | High | Customer deletion | AC-09c, model “Source decisions and archival”, T004/T005/T008/T018 |
| 20 | High | FIFO ownership | AC-07a/d and AC-19b, transactions “Inventory and accounting”, T012/T022/T023 |
| 21 | High | Waste accounting | AC-18a–c, transactions “Inventory and accounting”, T022/T023 |
| 22 | High | Durable retries | AC-07b, model OrderOperation, API “Existing writers”, T012–T014 |
| 23 | High | Raw policy input | AC-09b, API “Customer maintenance and quote”, T006/T015/T018 |
| 24 | Medium | Warning replay | AC-10b, model PolicyEvent.response, T004/T015/T018 |
| 25 | Medium | Payment preview | AC-13a–d, API “POS projection”, transactions “Projection and preview”, T017/T020 |
| 26 | Medium | Wallet regression | AC-01b/13a, API “POS projection”, T017/T020 |
| 27 | Medium | Receivables | AC-11a/b, model “Existing financial and offline evidence”, T015/T021 |
| 28 | Medium | Editable source | AC-06a–c, transactions “Order transitions”, T011/T013 |
| 29 | Medium | Tag scope and search | P1, AC-23a–25b, API “Tags”, T029–T032 |
| 30 | Medium | D1/D3 Option 1 and D2 Option 2 approved by Walid, 2026-12-26; D3 permits only `contact_management` and `payment_review` | Spec “Decision record — 2026-12-19”, plan status, T001, analysis owner cards |
| 31 | Medium | Acceptance completeness | Spec “Functional Requirements” and six story tables, tasks “AC to test map”, analysis coverage and limitations |

**2026-12-26 resolution update:** Walid approved D1–D3; this supersedes the pending status in the original resolution introduction. Rerun `/speckit-analyze` for D2 Option 2 before implementing T011–T034.
