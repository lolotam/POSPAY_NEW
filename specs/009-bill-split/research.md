# Research: Restaurant bill split

**Station**: 5.1  
**Date**: 2026-12-12  
**Status**: Revised Phase 0 findings

## 1. Integration baseline

**Decision.** Start implementation after [station 5.0](../002-order-to-kitchen-integrity/plan.md) merges.

The current restaurant order has `sale_id`. The existing sales route checks that pointer and other sales linked through `restaurant_order_id`.

POS `runPostSaleSteps` requests linked completion after a restaurant sale. The Orders writer creates the sale and performs recipe deduction in `src/app/api/restaurant-orders/[id]/route.ts`.

Station 5.0 plans `restaurant-bill.ts`, `restaurant-kitchen.ts`, accepted monetary projections, `expectedUpdatedAt`, running bills, automatic kitchen submission, sale snapshots and protected linked completion.

Those service files are absent from this checkout.

Preserve the merged B9 tender implementation, drawer stock and GL comparison, and linked-tip recovery. Recheck both writers after integration.

**Alternative rejected.** Implementing against the current single-sale drawer would duplicate station 5.0 work and preserve known payment differences.

## 2. Allocation storage

**Decision.** Add `restaurant_bill_parts` and `restaurant_bill_part_lines`. Link each original sale through `sales.restaurant_bill_part_id`.

The restaurant order owns the active allocation and its version. Existing sales, payments, returns, stock and activity records retain their financial responsibilities.

`restaurant_order_items` stores integer quantity and source instructions. It has no persisted seat identity.

**Alternatives rejected.** Separate restaurant orders would manufacture kitchen and table work. Premature unpaid sales would create financial documents during editing. A JSON-only allocation would weaken source and financial ancestry.

Seat assignment requires a separate scope and persistence decision.

## 3. Exact financial authority

**Decision.** Freeze station 5.0's accepted financial projection when confirming a split.

`src/lib/money/money.ts` supplies `toMinor`, `fromMinor`, `roundMoney`, `mulMoney`, `mulDivMoney`, `allocate`, `allocateInclusiveTaxes` and `toDbAmount`.

`src/lib/money/currencies.ts` defines the supported currency precision.

Station 5.0 plans `allocateDiscount` and exact-text line tax calculations.

The current `createSaleSchema` and additional-payment schema coerce monetary inputs to numbers. The POS converts some credit and tip values. The generic sales route also contains a tolerant tax comparison.

Use strict split-specific validation before coercion. Preserve decimal text and integer intermediates through settlement, refunds and GL adapters.

**Alternative rejected.** Independent invoice repricing changes fixed discounts, tax rounding and accepted modifier prices.

## 4. Item and equal allocation

**Decision.** Preserve each eligible source line's original discount. For an item split, divide gross and discount by quantity with capacity limits. Allocate tax over discounted taxable shares. Allocate the original tip proportionally.

For equal division, distribute nonnegative payable contributions through one continuous remainder cursor. Divide discounts separately and reconstruct gross.

Three one-unit contributions divided among three parts must give `1, 1, 1`. Independently restarting the remainder for every component gives `3, 0, 0`.

For Q4, redistribute only the saved unpaid vector. If a residual tax component has no positive discounted basis, allocate it by remaining exact quantities of the same source line.

That exception applies only to inherited residual components. A new original projection still requires valid tax eligibility.

**Alternative rejected.** An artificial balancing line would hide the financial origin of a difference.

See [data-model.md](data-model.md) for the proof and counterexamples.

## 5. Bounded confirmation

**Decision.** Return a canonical server-generated preview digest and require it at confirmation.

The order timestamp alone cannot detect an unexpected change to a derived component if the displayed grand total still matches.

Use `hashRequest`'s canonical hashing approach with a separate preview domain. Bind source facts, quantities, currency, adjustments, components, ordered parts and the version. Rebuild under lock.

Set provisional server bounds of 50 current parts and 2,000 expanded part lines. Measure the worst accepted request before finalizing the PM-owned technical limits.

**Alternative rejected.** A payable-minor-unit limit alone permits 100,000 equal parts on KWD 100.000.

## 6. Quantities and inventory

**Decision.** Store rational quantities separately from finite inventory posting quantities.

`restaurant_order_items.quantity` is an integer. `sale_items.quantity` and `warehouse_stock.current_stock` use scale 3. `items.unit` is free text. `items.trackSerialNumbers` provides an explicit serial constraint.

There is no general whole-unit precision policy established by the inspected item fields.

Use thousandth ticks for regular inventory and whole-unit ticks for serial-tracked inventory. Preserve existing indivisible per-unit side effects, including gift-card product issuance, without inferring policy from a unit label.

The sales writer currently uses cart quantity for inventory, serials and COGS. It computes COGS using `costPrice` multiplied by finite quantity.

The POS return builder reads `sale_items.quantity`. `src/lib/reports/sales.ts` sums the same finite quantity.

Extend both consumers to use rational evidence for split financial quantities. Preserve zero-tick financial lines.

Allocate one accepted source cost proportionally in minor units. Persist cost before the first affected invoice and retain remaining cost through redistribution.

**Alternative rejected.** Storing three `0.333` quantities loses stock and cannot reconstruct exact financial ownership.

## 7. Financial lock ordering

**Decision.** Use one payment-owned hierarchy across ordinary checkout, restaurant settlement and returns.

`src/app/api/sales/route.ts` documents the parent or original sale, customer, gift card, counter, insertion and usage ordering. The writer takes `nextCounterNumber` before inventory locks.

`drizzle/0096_comprehensive_storage_tracking.sql` installs storage tracking triggers. `drizzle/0097_align_storage_byte_estimates.sql` includes kitchen headers and items and updates `tenant_usage`.

An automatic kitchen insert can acquire the tenant usage lock.

Reserve `INV` or `RTN` transactionally before any applicable storage-triggering insertion and before inventory locks. Ensure the transaction acquires the usage lock before inventory. Roll back the counter on failure.

Review station 5.0's automatic submission ordering against the same hierarchy. Preserve ordinary linked completion without an invoice counter.

**Alternative rejected.** Holding inventory or `tenant_usage` while requesting the counter can deadlock against existing checkout.

Prove ordering through K2 races with ordinary sales and shared-stock returns.

## 8. Idempotency and Orders admission

**Decision.** Authorize and resolve replay before current opening, version, availability or payment eligibility checks.

`src/lib/idempotency/server.ts` supplies membership resolution, request hashing, reservation, replay authorization, successful completion and `AbortWrite`.

The helper returns `Idempotent-Replay: true` for successful replay, 422 for a changed request and 503 while the original request is in progress.

`src/lib/pos/checkout-intent.ts` maintains sending, unknown and conflict states.

A replay after shift closure must recover the accepted sale. New money still requires current financial admission.

Station 5.0's Orders contract requires a closed unpaid order for a new invoice. Permit an operational close of an open partially settled split. Preserve issued invoices, unpaid allocations and kitchen work.

**Alternative rejected.** Requiring a current open shift before replay can strand a valid historical invoice.

## 9. Tender eligibility

**Decision.** Apply one operation-aware rule to POS, Orders and later collections.

`src/lib/sales/tenders.ts` distinguishes cash, card, KNET, bank transfer and gift-card money from on-account `credit`.

The original sale request supports `creditAmount`, `loyaltyPointsRedeemed`, gift-card references and ordered `payments`.

`addSalePaymentSchema` accepts the broader recordable method enum. `src/app/api/sales/[id]/payments/route.ts` reads `amount`, `method`, `reference`, `creditAmount` and `addOverpaymentToCredit`. Its monetary branch does not identify and debit a gift card.

For split later collections, allow cash, card, KNET and bank transfer where eligible. Allow balance-backed store credit separately. Reject monetary `credit` and `gift_card`. Do not accept later loyalty redemption or a new receivable as collection.

**Alternative rejected.** Passing every checkout method through the existing later-payment endpoint can settle debt without consuming the corresponding balance.

## 10. D1 customer exposure

**Decision.** Require a positive configured credit limit for a split on-account obligation.

`customers.balance` is spendable customer credit. `customers.credit_limit` is the debt limit.

The current sale writer's `customerRowChanges` condition can leave a pure on-account sale with `FOR KEY SHARE`.

Use `FOR UPDATE` for every applicable customer debt increase. Calculate exposure after taking that lock.

`readSalePaymentAllocationsBatch` and `saleOutstanding` from `src/lib/sales/outstanding.ts` account for direct payments, payment-entry allocations, journal allocations, historical header payments and return receivable reductions.

Use all nonvoid original sales of the customer across the tenant. Include active offline credit reservations when station 5.6 supplies them.

Follow [station 5.6's credit design](../006-offline-pos/research.md). Use a narrowly bounded `withScopeElevated` read and `COMPANY_SCOPE`. Restore scope before writes. Return only the eligibility result to the cashier.

**Alternative rejected.** Reading only the current branch or subtracting `sales.paid_amount` ignores real exposure. A shared lock permits concurrent debt increases.

## 11. D2 loyalty

**Decision.** Preserve the existing pre-tip redemption maximum and minimum. Reject excessive redemption.

`POSPaymentModal.tsx` checks `minRedemptionPoints` and compares redemption value with the pre-tip total.

The sales route currently calculates redemption before tips and clamps negative final totals. Earning uses floating-point conversion and multiplication. Reversal floors each individual return proportion.

`loyalty_programs.collection_factor` and `conversion_factor` use scale 4. `loyalty_tiers.earn_rate` and `redeem_rate` use scale 2.

Use integer rate coefficients. Preserve the existing original-sale earning basis of the accepted invoice total after loyalty and including accepted tips.

Reverse points using cumulative eligible monetary returns less recorded previous reversals.

An invoice earning one point and returned in two equal halves reverses zero points on the first half and one on the second.

**Alternative rejected.** Per-return flooring can leave earned points after a complete return.

## 12. Standalone terminal collection

**Decision.** Protect the complete immutable financial intent before operating a standalone card or KNET terminal.

`POSPaymentModal.tsx` records the terminal reference. The existing payment-link check route loads an existing sale and its gateway transactions. It cannot verify a new pre-invoice standalone terminal charge.

Use the physical terminal result and an authorized manager-confirmed terminal report for uncertain outcomes. Preserve the exact prepared tender plan and append actual terminal evidence separately.

Require `manageSales`, original branch access and applicable financial authority for resolution.

Use the [offline terminal and M1 design](../006-offline-pos/contracts/review-and-recovery.md) as the reconciliation precedent. The online split remains outside offline intake.

A closed opening requires explicit late reconciliation. Never reopen it or change its submitted figures.

**Alternatives rejected.** An unbound single-method protection request cannot protect a mixed payment. A browser pending flag cannot protect another register. A new generic provider abstraction has no current caller.

## 13. Shift and cash refunds

**Decision.** Preserve [F3](../../docs/pospay/specs/f3-shift-expected-cash.md) and correct split-specific attribution.

`loadShiftDrawerEntry` assigns null opening pointers through the sale. It discovers collections against another opening's sale through explicit payment pointers.

The later-payment route currently stamps cash and leaves noncash pointers null.

Stamp the applicable collecting opening for later split-invoice money. Mark a genuinely unassigned noncash collection explicitly. Preserve historical null handling for other records.

The current cash admission check supplies zero for returns. The subsequent refund cash check is conditional on an existing opening and drawer.

Derive final refund shares before deciding whether cash is involved. Require a locked valid opening and readable sufficient drawer for every positive cash share.

**Alternative rejected.** Checking only user-supplied refund methods misses automatic cash allocations.

## 14. Return components

**Decision.** Calculate cumulative nonnegative contributions before reconstructing gross.

`computeReturnAmount` currently reads finite quantity mills and computes line and header refund amounts. It uses a final remaining-total correction.

Independent cumulative rounding of two gross fils and one discount fil gives `(1,0)` after one third and `(1,1)` after two thirds. The second payable increment would be negative.

Calculate net, included tax and exclusive tax separately. Allocate discount independently and restore gross. Preserve a cumulative loyalty reduction and final eligible tip residual.

Use `computeRefundedByMethod`, `computeTenderChannels`, `computeReturnRefundPlan`, `computeStoreCreditRefundPlan`, `splitRefundByTender` and `validateRefundSplit`.

**Alternative rejected.** A final invoice cap cannot repair a negative intermediate component or a duplicated financial share.

## 15. GL coverage

**Decision.** Use the pending shared `postIfEnabled` operation for every applicable split financial path.

The posting functions live in `src/lib/accounting/auto-post.ts`.

`postSaleToGL` checks `autoPostSales`. The inspected `postPaymentToGL` checks configuration without the equivalent sales setting. `postCreditPaymentToGL` checks sales auto-posting.

The current sales writer can skip an original zero-price invoice carrying positive tracked cost. Existing sale and refund posting functions accept COGS.

Pass saved allocated cost into sale and return posting. A zero-price tracked part can require a cost-only voucher.

The shared helper determines posting behaviour. Ensure enabled missing results fail the operation. No second rule belongs in 5.1.

**Alternative rejected.** Testing only positive invoice totals or assuming every posting function enforces identical settings leaves gaps.

## 16. Isolation and lifecycle

**Decision.** Enforce financial ancestry in the database and qualify every reused financial statement explicitly.

`drizzle/0150_branch_rls_operational.sql` demonstrates restrictive branch policies. `drizzle/0158_salon_automatic_commission.sql` contains composite tenant, branch, sale and line keys.

The existing sales writer contains ID-only reads or updates for some gift cards, customers, items and inventory. The refund list relies on RLS for tenant filtering.

Correct applicable shared statements. Match sales, parts, original orders, branches, source lines and return invoices through composite relationships.

`cascadeDeleteTenant` removes restaurant records before sales. Preserve deferred financial checks and direct allocation tenant cascades.

**Alternative rejected.** A tenant-only foreign key cannot reject a same-tenant cross-branch link or an unrelated invoice.

## 17. Receipts, reporting and offline boundaries

**Decision.** Use saved invoice facts and aggregate operational and financial records independently.

`printReceiptForSale` fetches `/api/sales/{id}`. [Station 5.3](../004-kitchen-ticket-printing/contracts/documents.md) defines browser formats, authorized payment evidence and COPY behaviour.

`getTableTurnover` aggregates restaurant orders. Sales reporting separates original invoices and returns.

Preserve exact financial shares in quantity reports. Preserve finite quantities for inventory movement reporting.

Keep split creation, editing, payment and receipts online-only. Reject conflicting offline unsplit actions through the existing reconciliation path.

## 18. Review disposition

All fifteen critique findings are addressed by the revised design and corresponding acceptance cases.

The [plan](plan.md#open-questions) records outstanding recommendations and the approval hold. The inspected migration journal ends at `0159_attachment_branch_scope`. The PM assigns the implementation migration after intervening merges.

No implementation, migration or runtime test was performed during this research revision.
