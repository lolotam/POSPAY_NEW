# Research: Restaurant bill split

**Station**: 5.1  
**Date**: 2026-12-12  
**Status**: Revised after analysis round 1.

## 1. Integration baseline

**Decision.** Implement against the merged station 5.0 and payments baseline.

The inspected `restaurant_orders` schema contains `sale_id`. The sales route associates restaurant sales through `restaurant_order_id`.

POS uses `runPostSaleSteps`. The Orders writer is in `src/app/api/restaurant-orders/[id]/route.ts`.

Station 5.0 plans `restaurant-bill.ts`, `restaurant-kitchen.ts`, accepted financial projections, versioned commands, automatic submission and completion recovery.

The inspected checkout does not contain those two planned service files or `src/lib/accounting/post-if-enabled.ts`.

Verify the merged services and G1 evidence. G1 covers B9, tracked-product and GL parity with a passing comparison, and linked-tip recovery.

Verify the general credit-limit concurrency, loyalty correctness and later noncash attribution tickets independently. Reuse their corrected behaviour.

Verify `postIfEnabled` separately. Record the actual merged contracts and revisions.

Building against the current single-sale assumptions would duplicate dependency work.

## 2. Allocation storage

**Decision.** Add `restaurant_bill_parts` and `restaurant_bill_part_lines`.

The original order owns the current allocation and version. Existing sales, payments, inventory, returns and activity records retain their financial responsibilities.

`restaurant_order_items.quantity` is an integer. Preserve original instructions and accepted quantities.

Separate orders would duplicate operational work. Premature sales would create financial records before payment. A JSON-only allocation would weaken financial ancestry.

Q1 permits item and equal division. Q4 permits authorized repartition of unpaid allocations.

## 3. Financial authority

**Decision.** Freeze station 5.0's accepted projection.

`src/lib/money/money.ts` supplies `toMinor`, `fromMinor`, `roundMoney`, `allocate`, `allocateInclusiveTaxes`, `mulDivMoney` and `toDbAmount`.

`src/lib/money/currencies.ts` defines the six supported currencies and their minor units.

The existing sales validation includes numeric coercion. Validate exact split inputs before generic coercion.

Use stable original-line identities, accepted discounts and exact tax evidence. Independent invoice repricing would change accepted rounding.

## 4. Allocation rules

**Decision.** Use distinct item, equal and inherited residual algorithms.

Item division apportions original gross and accepted discount by assigned quantity. Apply capacity-aware largest remainders. Allocate tax by eligible discounted taxable shares. Allocate the original tip proportionally with the defined fallback.

Equal division uses one cursor across nonnegative payable contributions. Divide discounts separately and reconstruct gross.

Three one-unit contributions across three recipients produce `1, 1, 1`. Restarting the cursor for each contribution would produce `3, 0, 0`.

Q4 uses only unpaid quantities, components, ticks and costs. Preserve accepted tax identities. Use exact source quantities when inherited exclusive tax has no remaining discounted weight. Reconstruct included contributions when capacity requires it.

Preserve accepted charge evidence when supplied. Do not calculate a new charge.

See [data-model.md](data-model.md) for the algorithms.

## 5. Bounds and preview integrity

**Decision.** Require a canonical server digest and enforce measurable limits.

An order timestamp and total alone cannot detect substituted components.

Use SHA-256 with a separate preview domain. Bind identities, operation, original financial evidence, ordered parts, exact shares, currency, versions and residual inputs.

The current `src/lib/validation/schemas/sales.ts` caps cart items at 200 and payment and refund tender arrays at 20.

Set station limits of 50 current parts, 2,000 expanded allocation lines, 200 original sources and 128 digits per rational integer. Require every resulting part to fit the financial writer.

The source limit keeps the merged unpaid balance issuable as one invoice.

Measure the largest accepted allocation and oversized rejection using [quickstart §5](quickstart.md#5-item-split-and-confirmation). The budgets are design targets.

## 6. Quantities, stock and cost

**Decision.** Store rational financial quantities separately from finite posting quantities.

The schema supports scale 3 sale and warehouse quantities. `items.trackSerialNumbers` identifies serial tracking. The serial status domain includes `available`, `reserved` and `sold`.

Use thousandth ticks for regular tracked stock and whole units for indivisible issuance.

Three rounded `0.333` quantities lose a thousandth. Use cumulative tick assignment instead.

At first settlement of any share of an indivisible source, lock and reserve its remaining physical units. A zero-tick invoice cannot leave the unit available to another sale.

Keep the reservation attributable to the original source and warehouse. Preserve serial identities. Validate availability inside the shared financial stock path.

The sales writer calculates availability from existing reservation sources. Integrate split reservation checks into locked availability. Do not assume that changing a stock counter alone protects competing issuance.

Use the existing serial helpers where compatible. A reserved serial may be consumed only by its verified owner.

Freeze source cost at first affected settlement. Allocate it by exact shares. Preserve it through reverse settlement, redistribution and returns.

## 7. Financial lock ordering

**Decision.** Use one hierarchy across financial writers.

The sales route documents financial ordering and reserves the document counter before inventory work.

Storage accounting in `drizzle/0096_comprehensive_storage_tracking.sql` and `drizzle/0097_align_storage_byte_estimates.sql` includes triggered usage updates.

Kitchen inserts can acquire `tenant_usage`.

Reserve `INV` or `RTN` before applicable usage-triggering inserts and inventory locks. Preserve existing customer and gift-card ordering.

Verify against ordinary sales, first split settlement and shared-stock returns using genuine K2 races.

## 8. Replay and admission

**Decision.** Resolve authorized replay before mutable admission.

`src/lib/idempotency/server.ts` supplies request hashing, membership checks, reservations, replay authorization and `AbortWrite`.

Successful replay returns `Idempotent-Replay: true`. Preserve existing mismatch and in-progress responses.

`src/lib/pos/checkout-intent.ts` supports recovery of uncertain checkout operations.

Orders requires a closed order for a new collection. Permit operational closure of an open partly settled allocation.

Evidence and resolution commands compare attempt revisions and the stored protected order version. Later collections derive identity and outstanding evidence from the original invoice.

## 9. Tender eligibility

**Decision.** Apply one operation-aware capability rule.

Use `src/lib/sales/tenders.ts` and existing customer, profile, gift-card, balance and advance controls.

Checkout accepts applicable cash, card, KNET, bank transfer, gift cards, on-account settlement, store credit and loyalty.

The inspected additional-payment schema accepts a wider recordable method domain. The split collection adapter must reject methods without an applicable financial operation.

Permit eligible later cash, card, KNET, bank transfer and balance-backed store credit. Reject monetary `credit`, unsupported gift-card collection, manual provider-page payments, new loyalty redemption and added invoice tips.

Test the shared capability rule separately from later-payment route integration.

## 10. D1-B on-account settlement

**Decision.** Preserve ordinary credit admission.

An eligible named customer without a configured limit is unlimited. Preserve configured-limit behaviour.

Customer spendable credit and credit limits are distinct. A receivable covers only the selected invoice.

Use existing invoice outstanding calculations for later collections and returns.

Credit-limit concurrency belongs to the payments prerequisite. Verify its passing regression evidence. Do not introduce a second limit calculation or split-specific credit locking policy.

## 11. D2 loyalty

**Decision.** Reuse corrected eligibility and exact arithmetic.

Preserve the minimum and pre-tip redemption ceiling. Reject excess.

`loyalty_programs.collection_factor` and `conversion_factor` have scale 4. `loyalty_tiers.earn_rate` and `redeem_rate` have scale 2.

Use integer coefficients. Preserve the accepted earning basis after loyalty and including accepted tips.

Use cumulative eligible returns less earlier reversals. One earned point returned in halves reverses zero and then one.

The general correction belongs to the payments baseline. Verify it first. Test split-specific integration separately.

## 12. Standalone terminals

**Decision.** Protect the complete financial preparation before physical collection.

POS collects physical terminal references. A recorded invoice gateway transaction cannot establish the outcome of an unrelated pre-invoice physical collection.

Persist immutable preparation and revisioned evidence separately. Preserve the original operator and authorized resolver.

Require `manageSales`, original branch access and applicable financial authority for uncertain outcomes.

A partly approved plan may have no safe path to completion. Permit `verified_compensated` only with verified evidence that every accepted physical amount was fully reversed or returned externally.

Preserve approval and compensation references, amounts, dates, operator, manager and decision history. Release protection atomically without creating a PosPay sale, refund or payment.

An unresolved or incomplete compensation remains protected.

Use the [station 5.6/5.7 review contract](../006-offline-pos/contracts/review-and-recovery.md) as the M1 precedent for closed-opening reconciliation.

## 13. Shift attribution and cash refunds

**Decision.** Preserve F3 and the corrected collecting-opening baseline.

The inspected additional-payment route assigns an opening to later cash. Its inspected noncash path uses a null pointer.

Verify the general correction before implementation. Extend it to split invoices without altering historical null semantics.

Distinguish explicitly unassigned eligible noncash receipts from historical null rows.

Derive final refund shares before testing cash availability. Require a previously locked applicable opening, readable drawer and sufficient cash for every positive cash share.

## 14. Returns

**Decision.** Calculate cumulative nonnegative contributions.

`computeReturnAmount` handles existing invoice returns. Extend its split path using exact original shares.

Independent cumulative rounding of two gross fils and one discount fils can produce a negative second payable increment.

Calculate discounted net, included tax and exclusive tax cumulatively. Allocate discount separately. Reconstruct gross.

Preserve final eligible tip residuals, existing loyalty entitlement and tender caps.

Reuse `computeRefundedByMethod`, `computeTenderChannels`, `computeReturnRefundPlan`, `computeStoreCreditRefundPlan`, `splitRefundByTender` and `validateRefundSplit`.

## 15. Accounting

**Decision.** Apply constitution 1.1.1 through `postIfEnabled`.

The existing posting functions live in `src/lib/accounting/auto-post.ts`.

The shared helper must be available before implementation. Verify the actual enabled and disabled dispositions and `PostingRequiredError` behaviour.

Pass saved allocated cost to sale and return posting. A free tracked product can require a cost-only voucher.

Count cash once. Post at most once and exactly once with `autoPostSales` enabled.

## 16. Isolation and lifecycle

**Decision.** Enforce complete financial ancestry and explicit tenant qualification.

Use the branch policy patterns in `drizzle/0150_branch_rls_operational.sql` and composite relationship patterns in `drizzle/0158_salon_automatic_commission.sql`.

Validate original order, branch, part, invoice, sale item, return, payment and reservation ancestry.

Keep `cascadeDeleteTenant` unchanged. Use deferred financial checks and direct tenant cascades. Test surviving financial rows and deletion isolation.

## 17. Receipts, reporting and offline operation

**Decision.** Print saved invoice evidence and aggregate operational and financial records independently.

`printReceiptForSale` loads sale detail. Follow [station 5.3](../004-kitchen-ticket-printing/contracts/documents.md).

Preserve `getTableTurnover` operational counts. Use exact financial quantities in sales reporting and finite quantities in stock reporting.

Retain outstanding allocations separately from issued invoice amounts, guest-added tips, loyalty and returns.

Keep split operations online. Preserve conflicting offline evidence for authorized reconciliation.

## 18. Delivery

The inspected migration journal ends at `0159_attachment_branch_scope`. The PM assigns the implementation number after intervening merges.

Deliver one integrated heavy PR. Complete all package evidence and implementation gates before release.

### Open questions

None.
