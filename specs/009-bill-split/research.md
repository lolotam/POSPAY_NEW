# Research: Restaurant bill split

**Station**: 5.1  
**Date**: 2026-12-12  
**Status**: Revised after independent critique and final owner decisions.

## 1. Integration baseline

**Decision.** Start implementation after [station 5.0](../002-order-to-kitchen-integrity/plan.md) merges.

The current restaurant order has `sale_id`. The sales route checks that pointer and other sales linked through `restaurant_order_id`.

POS `runPostSaleSteps` performs linked completion. The current Orders writer creates sales and performs recipe deduction in `src/app/api/restaurant-orders/[id]/route.ts`.

Station 5.0 plans `restaurant-bill.ts`, `restaurant-kitchen.ts`, accepted projections, `expectedUpdatedAt`, running bills, automatic submission, sale snapshots and protected completion.

Those service files are absent from this checkout.

Preserve merged B9, drawer stock and GL parity, and linked-tip recovery. Repeat the POS-versus-Orders comparison with split invoices.

**Alternative rejected.** Implementing against the current single-sale drawer would duplicate planned 5.0 functionality and preserve known differences.

## 2. Allocation storage and scope

**Decision.** Add `restaurant_bill_parts` and `restaurant_bill_part_lines`. Associate each original part sale through `sales.restaurant_bill_part_id`.

The original order owns the allocation and version. Existing sales, payments, returns, inventory and activity records retain their financial responsibilities.

`restaurant_order_items` has integer quantity and source instructions. It has no persisted seat identity.

Q1-A, owner (card), 2026-12-12, confirms item and equal division only. Seat assignment is outside station 5.1.

Q4-A confirms redistribution of the unpaid balance, including direct redistribution of a single unpaid part.

**Alternatives rejected.** Separate restaurant orders would manufacture table and kitchen work. Premature unpaid sales would create financial records during editing. A JSON-only allocation would weaken financial ancestry.

## 3. Exact financial authority

**Decision.** Freeze station 5.0's accepted projection when confirming a split.

`src/lib/money/money.ts` supplies `toMinor`, `fromMinor`, `roundMoney`, `mulMoney`, `mulDivMoney`, `allocate`, `allocateInclusiveTaxes` and `toDbAmount`.

`src/lib/money/currencies.ts` determines currency precision.

Station 5.0 plans `allocateDiscount` and exact-text tax output.

The existing sale and additional-payment schemas coerce some monetary values to numbers. The POS also converts some credit and tip values. The generic sales route contains a tolerant tax comparison.

Validate split amounts before coercion. Preserve exact text and integer intermediates throughout affected adapters.

**Alternative rejected.** Independent invoice repricing repeats adjustments and changes accepted tax rounding.

## 4. Item and equal allocation

**Decision.** Preserve each source line's accepted discount. Divide gross and discount by allocated quantities with capacity limits. Apply tax to discounted eligible shares. Allocate the original tip proportionally.

For equal division, distribute nonnegative payable contributions through one continuous remainder cursor. Divide discounts separately and reconstruct gross.

Three one-unit contributions divided among three parts produce `1, 1, 1`. Restarting the remainder for every component would produce `3, 0, 0`.

For Q4, redistribute only the saved unpaid vector. Allocate inherited positive exclusive tax by exact residual source quantities when the remaining discounted basis is zero.

Preserve source identity and the original component's eligibility.

**Alternative rejected.** A balancing line would hide the financial source of a difference.

See [data-model.md](data-model.md) for the proof.

## 5. Bounded confirmation

**Decision.** Return a server-generated canonical preview digest and require it at confirmation.

An order timestamp and grand total alone cannot prove that every displayed component is unchanged.

Use the canonical hashing approach from `hashRequest` with a separate preview domain. Bind source identities, financial evidence, quantities, ordered parts, components, currency and version.

Use initial technical bounds of 50 active parts, 2,000 allocation lines and 128 digits per rational integer. Measure the largest accepted request before delivery.

**Alternative rejected.** Limiting equal division only by payable minor units would permit 100,000 parts on KWD 100.000.

## 6. Quantities and inventory

**Decision.** Store rational allocations separately from finite inventory quantities.

`restaurant_order_items.quantity` is an integer. `sale_items.quantity` and `warehouse_stock.current_stock` use scale 3. `items.unit` is free text. `items.trackSerialNumbers` supplies an explicit serial constraint.

Use thousandth ticks for regular inventory and whole units for serial-tracked goods and indivisible issuance.

The current sales writer uses cart quantities for inventory, serials and COGS. It multiplies cost price by finite quantity.

The POS return builder reads finite sale quantities. Sales reports aggregate those quantities.

Extend financial consumers to use exact rational evidence. Preserve positive financial shares with zero posting ticks.

Allocate accepted source cost once using exact weights. Save and reuse it through reverse settlement, redistribution and returns.

**Alternative rejected.** Three `0.333` quantities lose one thousandth and cannot reproduce exact financial shares.

## 7. Financial lock ordering

**Decision.** Coordinate the established financial hierarchy across ordinary sales, returns and both restaurant writers.

`src/app/api/sales/route.ts` documents parent or original sale, customer, gift card, counter, insertion and usage ordering. It takes the document counter before inventory locks.

`drizzle/0096_comprehensive_storage_tracking.sql` installs storage tracking triggers. `drizzle/0097_align_storage_byte_estimates.sql` includes kitchen headers and items and updates `tenant_usage`.

Automatic kitchen insertion can acquire the usage lock.

Reserve `INV` or `RTN` transactionally before applicable usage-triggering kitchen inserts and inventory locks. Preserve rollback on failure.

Keep existing customer lock strength and ordering for the financial operation being performed.

**Alternative rejected.** Holding inventory or `tenant_usage` while requesting the counter can deadlock against ordinary checkout.

Prove the ordering through K2 races with ordinary sales and shared-stock returns.

## 8. Idempotency and Orders admission

**Decision.** Resolve authorized replay before current opening, version, stock or balance admission.

`src/lib/idempotency/server.ts` supplies membership resolution, request hashing, reservations, replay authorization, successful completion and `AbortWrite`.

An authorized recorded replay returns `Idempotent-Replay: true`. Changed evidence returns 422. A request in progress returns 503.

`src/lib/pos/checkout-intent.ts` preserves sending, unknown and conflict states.

A replay after shift closure must recover its original successful invoice.

Station 5.0 requires a closed unpaid order for new Orders collection. Permit operational close of an open partially settled bill. Preserve all allocations, invoices and kitchen work.

**Alternative rejected.** Checking the current opening before replay can strand an accepted historical invoice.

## 9. Existing tenders and reductions

**Decision.** Apply every existing eligible tender separately to each part under its existing rules.

Q5 was decided by the owner on 2026-12-12.

`src/lib/sales/tenders.ts` distinguishes cash, card, KNET, bank transfer and gift-card money from the on-account `credit` tender.

The original sale request also supports `creditAmount`, `loyaltyPointsRedeemed`, applicable gift-card references and ordered `payments`.

Use one operation-aware eligibility rule across POS, Orders and later split-invoice collections.

The current additional-payment schema accepts the wider recordable method enum. Its monetary writer does not identify and debit a gift card.

Preserve the existing eligible checkout methods. For later collections, permit applicable cash, card, KNET, bank transfer and balance-backed store credit. Reject monetary `credit`, unsupported gift-card collection, new loyalty redemption and additional tips on an issued invoice.

**Alternative rejected.** Treating a monetary method label as proof of a gift-card or customer balance movement can reduce an invoice without receiving the corresponding value.

## 10. D1-B on-account settlement

**Decision.** Reuse today's credit check unchanged.

Owner (card), 2026-12-12, relayed by PM.

An eligible named customer with no configured credit limit is unlimited. A configured limit follows the existing financial writer's behaviour.

`customers.balance` represents spendable customer credit. `customers.credit_limit` is a separate field.

Preserve the distinction between store-credit use and accepting a receivable. A receivable covers only the selected invoice. It creates no cash collection.

Use the existing invoice outstanding calculation for subsequent payments and returns.

Verify parity with ordinary checkout. Do not introduce split-specific limit calculations, additional admission locks or changes to unrelated financial writers.

Concurrency locking of the existing credit-limit check belongs to the general payments ticket.

## 11. D2 loyalty

**Decision.** Preserve the current minimum and pre-tip ceiling. Reject excessive redemption. Use exact scaled integers for earning and cumulative reversal.

PM, 2026-12-12.

`POSPaymentModal.tsx` checks `minRedemptionPoints` and compares redemption value with the pre-tip total.

The current sales route calculates redemption before tips and clamps negative totals. Earning uses floating-point conversion and multiplication. Reversal floors each separate return proportion.

`loyalty_programs.collection_factor` and `conversion_factor` use scale 4. `loyalty_tiers.earn_rate` and `redeem_rate` use scale 2.

Use integer coefficients. Preserve the eligible original-sale earning basis of the accepted invoice total after loyalty and including accepted tips.

Calculate reversal using cumulative eligible return amounts less previous reversals.

An invoice earning one point and returned in two equal halves reverses zero points and then one point.

**Alternative rejected.** Independent return flooring can leave earned points after a complete return.

## 12. Standalone terminals

**Decision.** Protect the complete immutable financial intent before standalone card or KNET terminal use.

`POSPaymentModal.tsx` collects terminal references. The existing payment-link check route loads an existing sale and its gateway transactions. It cannot verify a new standalone pre-invoice terminal payment.

Use physical terminal results and authorized manager-confirmed reports for uncertain outcomes. Preserve immutable preparation and append actual outcome evidence separately.

Require `manageSales`, original branch access and applicable financial authority for resolution.

Use the [offline terminal and M1 design](../006-offline-pos/contracts/review-and-recovery.md) as the reconciliation precedent.

An already closed opening requires explicit late reconciliation. Never reopen it or change submitted figures.

**Alternatives rejected.** A single-method protection request cannot bind a mixed payment. A browser-only pending flag cannot protect another register.

## 13. Shift attribution and cash refunds

**Decision.** Preserve [F3](../../docs/pospay/specs/f3-shift-expected-cash.md) and correct split-specific attribution.

`loadShiftDrawerEntry` assigns null opening pointers through the original sale. It discovers collections against another opening's invoice through explicit payment pointers.

The additional-payment route currently stamps later cash and leaves noncash pointers null.

For later split-invoice money, stamp the applicable collecting opening. Explicitly mark genuinely unassigned eligible noncash collections.

Preserve unrelated legacy null handling. General non-split attribution remains a separate payments ticket.

The sale cash admission check supplies zero for returns. The subsequent refund cash check is conditional on an existing opening and readable drawer.

Derive final refund shares first. Require the previously locked applicable opening, readable drawer and sufficient cash for every positive cash share.

**Alternative rejected.** Inspecting only user-supplied refund methods misses automatic cash allocations.

## 14. Return arithmetic

**Decision.** Calculate cumulative nonnegative contributions before reconstructing gross.

`computeReturnAmount` reads finite quantities and calculates line and header refund amounts. Its final return uses the remaining invoice total.

Independently rounding two gross fils and one discount fil yields cumulative pairs `(1,0)` and `(1,1)` after one third and two thirds. The second payable increment becomes negative.

Calculate discounted net, included tax and exclusive tax independently. Allocate discounts separately and reconstruct gross. Preserve cumulative loyalty reduction and the final eligible tip residual.

Reuse `computeRefundedByMethod`, `computeTenderChannels`, `computeReturnRefundPlan`, `computeStoreCreditRefundPlan`, `splitRefundByTender` and `validateRefundSplit`.

**Alternative rejected.** A final invoice cap cannot correct a negative intermediate entitlement.

## 15. GL coverage

**Decision.** Apply the shared `postIfEnabled` operation to every applicable split financial posting.

C2 is approved. Constitution 1.1.1 amendment PR is pending merge.

The underlying posting functions live in `src/lib/accounting/auto-post.ts`.

`postSaleToGL` checks `autoPostSales`. The inspected `postPaymentToGL` checks configuration without the equivalent sales setting. `postCreditPaymentToGL` checks sales auto-posting.

The current sales writer can skip zero-price original sales carrying positive tracked cost.

Supply saved allocated cost to sale and return posting. A zero-price tracked part may require a cost-only voucher.

Post at most once and exactly once when auto-post is on. The shared helper owns that rule. Require successful applicable enabled results.

**Alternative rejected.** Checking only positive invoice totals or assuming identical posting guards would leave accounting gaps.

## 16. Isolation and lifecycle

**Decision.** Enforce complete financial ancestry in the database and qualify reused financial statements.

`drizzle/0150_branch_rls_operational.sql` demonstrates restrictive branch policies. `drizzle/0158_salon_automatic_commission.sql` demonstrates composite tenant, branch, sale and line keys.

The inspected financial writers contain some ID-only predicates. The refund list relies on RLS for tenant filtering.

Correct applicable shared statements. Validate original order, part, sale, line, return and branch ancestry.

`cascadeDeleteTenant` removes restaurant records before sales. Preserve deferred financial checks and direct tenant cascades.

**Alternative rejected.** A tenant-only reference cannot reject an unrelated invoice or another branch of the same tenant.

## 17. Receipts, reporting and offline operation

**Decision.** Print saved invoice facts. Aggregate operational and financial records independently.

`printReceiptForSale` loads `/api/sales/{id}`. [Station 5.3](../004-kitchen-ticket-printing/contracts/documents.md) specifies browser formats, authorized payment evidence and COPY marking.

`getTableTurnover` aggregates restaurant orders. Sales reporting distinguishes original invoices and returns.

Use exact financial shares in quantity reports. Keep inventory movements at their finite posting precision.

Keep split creation, changes, settlement and receipts online-only. Preserve conflicting offline evidence through the existing reconciliation path.

## 18. Review disposition

The revised design retains the independent critique's allocation, locking, terminal, shift, return, accounting, lifecycle and recovery corrections.

D1-B follows the final owner decision. Existing credit eligibility is preserved.

The inspected migration journal ends at `0159_attachment_branch_scope`. The PM assigns the implementation migration after intervening merges.

Deliver the complete feature in one heavy PR.

### Open questions

None.
