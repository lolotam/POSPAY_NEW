# Research: Restaurant bill split

**Station**: 5.1  
**Date**: 2026-12-12  
**Status**: Phase 0 design findings

## 1. Integration baseline

**Decision.** Extend the merged implementation of [station 5.0](../002-order-to-kitchen-integrity/plan.md) after it lands.

**Evidence.** The current restaurant order stores `sale_id`. The existing sales route checks both the restaurant order's sale reference and other sales linked through `restaurant_order_id`.

The current POS `runPostSaleSteps` submits a linked completion after a restaurant sale. The current Orders writer performs sale creation and recipe deduction in `src/app/api/restaurant-orders/[id]/route.ts`.

Station 5.0 plans the following changes.

- `src/lib/pos/restaurant-bill.ts` for accepted restaurant amounts and order integrity.
- `src/lib/pos/restaurant-kitchen.ts` for transaction-bound submission and departure.
- `expectedUpdatedAt` for command versions.
- `GET /api/restaurant-orders?running=true` for recovery.
- `POST /api/restaurant-orders/{id}/send` for submitted quantities.
- Sale and line snapshots for historical printing.
- A partial unique index for original restaurant sales.
- B9 payment parity and linked-sale recovery.

The two planned service files are absent from the inspected checkout.

**Rationale.** A split requires the same pricing, kitchen and recovery decisions as an ordinary table settlement.

**Alternatives considered.** Building against the current one-sale drawer would duplicate work and preserve the known parity gaps.

## 2. Parts and invoices

**Decision.** Add `restaurant_bill_parts` and `restaurant_bill_part_lines`. Associate each original part sale through `sales.restaurant_bill_part_id`.

**Evidence.** Existing restaurant lines identify accepted menu items, instructions and integer quantities. `sales`, `sale_items`, `payments` and `refunds` already represent the financial documents.

**Rationale.** A part must exist before a sale. It must survive reopening, editing and undo without creating financial movements. Existing sales supply invoice identity, tenders, customer debt, returns and audit links.

**Alternatives considered.**

- Separate restaurant orders would manufacture table and kitchen work.
- Unpaid sales would create premature financial records.
- A single JSON allocation on the order would weaken source-line foreign keys, part uniqueness and return traceability.
- A third split-header table would duplicate the existing restaurant parent and version.

## 3. Financial authority

**Decision.** Use station 5.0's accepted projection as the immutable financial source of the confirmed split.

**Evidence.** `src/lib/money/money.ts` provides `toMinor`, `fromMinor`, `roundMoney`, `mulMoney`, `mulDivMoney`, `allocate`, `allocateInclusiveTaxes` and `toDbAmount`.

`src/lib/money/currencies.ts` determines currency precision.

Station 5.0 plans `allocateDiscount(lineTotals, discount, currency)` and exact-text tax results from `tax-template.ts` and `tax-recalculate.ts`.

The existing `createSaleSchema` coerces several amounts to numbers. The current POS request builder also converts some credit and tip values. The generic sales route contains a tolerance in one server tax comparison.

**Rationale.** The part invoice must reproduce the accepted amount down to the minor unit. Use a dedicated validated split request shape before generic coercion. Preserve exact values through financial adapters.

**Alternatives considered.** Running the ordinary calculation independently against each part would repeat percentage discounts, change tax rounding and lose accepted prices.

## 4. Item allocation

**Decision.** Preserve accepted header allocations per source line. Divide each line's gross and discount by assigned quantity. Allocate tax by discounted taxable shares. Allocate the original tip by each part's discounted subtotal.

**Rationale.** This implements Q2 and FR-015–019. It preserves tax eligibility and avoids charging exempt parts.

Use floor allocation followed by the largest fractional remainders. Resolve ties by part number and stable source identity. Respect discount and included-tax capacity.

**Alternatives considered.** Allocating only the final payable amount would lose line, tax and discount evidence. Allocating the entire header discount again across all parts would change the original eligible-line treatment.

## 5. Equal allocation

**Decision.** Use a continuous cursor across nonnegative payable contributions in stable order.

**Rationale.** Independently assigning every component's extra minor unit to the first part creates unequal totals.

For example, three one-minor-unit components divided among three guests must produce `1, 1, 1`. Independent first-part rounding produces `3, 0, 0`.

The continuous cursor distributes the three remainders to successive parts. Discounts are allocated separately. Restoring each gross share from the discounted amount and discount preserves the original components.

The proof and examples are in [data-model.md](data-model.md).

**Alternatives considered.** A final rounding line would obscure the source of a financial difference. Recomputing tax from each equal invoice would change the accepted tax.

## 6. Quantity, inventory and cost

**Decision.** Store exact rational allocations. Keep a separate deterministic projection for finite inventory quantities and cost.

**Evidence.** In `src/lib/db/schema.ts`, `restaurant_order_items.quantity` is an integer. `sale_items.quantity` uses `numeric(12,3)`. `warehouse_stock.current_stock` also uses scale 3.

The current sales writer uses cart quantities to check stock, update warehouse stock, write movements, validate serials and calculate cost. `computeReturnAmount` parses quantities at thousandth precision.

One third cannot be stored exactly in those columns.

**Rationale.** Financial ownership of a shared dish must remain exact. Inventory must consume the original quantity once. A billing share and an inventory posting quantity can differ at storage precision.

Assign inventory ticks deterministically. Allocate accepted cost in minor units. Preserve exact fractions for rendering, returns and quantity-sensitive reporting. Keep the existing whole-unit and serial restrictions for indivisible goods.

**Alternatives considered.**

- Rounding each third to `0.333` loses one thousandth.
- Writing quantity one on every invoice triples product consumption.
- Moving all tracked-product stock to completion changes the sale writer's responsibility.
- Changing global quantity precision cannot represent every fraction exactly.

## 7. Original and remaining balances

**Decision.** Preserve the accepted order amounts. Keep part-specific loyalty, additional tips, credit and tenders on the corresponding invoice evidence.

**Rationale.** A guest's loyalty redemption changes that guest's invoice. A guest-added tip increases that invoice only. Neither changes the unpaid parts.

Under Q4, merge the exact unpaid allocations. Redistribute the residual component and quantity vectors. Preserve all settled identifiers, amounts and invoice references.

**Alternatives considered.** Subtracting paid sale totals from the original bill fails when a guest redeems loyalty, adds a tip, pays on account or receives a refund.

## 8. Concurrency and idempotency

**Decision.** Serialize financial changes through station 5.0's restaurant parent lock. Use station 1.10 request reservations and database uniqueness as independent protections.

**Evidence.** `src/lib/idempotency/server.ts` supplies `parseIdempotencyKey`, `resolveMembership`, `hashRequest`, `reserveOrReplay`, `runIdempotentWrite`, `finishIdempotency` and `AbortWrite`.

The helper checks user, membership, request hash, route resources and operation branch. Successful replay returns `Idempotent-Replay: true`. Changed request evidence returns 422. A request still in progress returns 503.

`src/lib/pos/checkout-intent.ts` preserves a submitted request and distinguishes sending, unknown and conflict states.

**Rationale.** Two different keys can target the same part. A unique key alone cannot prevent that race. A parent lock also resolves payment versus editing and payment versus cancellation.

A committed payment is recovered by its existing invoice. An unresolved external collection requires a durable guard visible to other devices. A client-side pending flag alone is insufficient.

**Alternatives considered.** Browser locking cannot protect separate registers. Automatic replacement keys can collect a second payment. Holding a database transaction open across an external payment is unsafe.

## 9. Existing tenders and financial rules

**Decision.** Reuse the sale writer and payment helpers. Apply Q5's allowed list before displaying or accepting a method.

**Evidence.** `src/lib/sales/tenders.ts` defines money tenders `cash`, `card`, `knet`, `bank_transfer` and `gift_card`. The on-account tender uses `credit`.

The existing sale request also accepts `creditAmount`, `loyaltyPointsRedeemed`, `giftCardId`, `payments` and `addOverpaymentToCredit`.

`planTenders` validates positive amounts, coverage, noncash excess and change with on-account credit. Store credit and a receivable have different effects.

The current sale writer uses `nextCounterNumber(tx, tenantId, 'INV')` for an original invoice and `RTN` for a return.

`customers.creditLimit` exists. The inspected sale route does not establish enforcement of that field for this workflow. Verify the merged payments path and implement the applicable locked limit check before exposing on-account settlement.

**Rationale.** Each guest requires the same authorization and balance protection as an ordinary sale. Current balances must be checked under lock.

**Alternatives considered.** A split-specific cash table, payment calculator or invoice counter would divide financial responsibility and require duplicate reconciliation.

## 10. Shift cash and posting

**Decision.** Feed existing shift calculations with ordinary invoice and payment records. Reuse the shared accounting posting gate.

**Evidence.** [Owner rule F3](../../docs/pospay/specs/f3-shift-expected-cash.md) defines actual money kept by method.

`loadShiftDrawerEntry` and `computeShiftDrawerSummary` use `computeShiftKeptByMethod`. The engine distinguishes payment rows, legacy headers, change, credited excess, negative return payments and refund fallback.

`POST /api/sales/{id}/payments` currently stamps later cash with the collecting opening. Its noncash branch leaves that pointer null.

`postSaleToGL` in `src/lib/accounting/auto-post.ts` currently returns null when sales auto-posting is disabled or configuration is absent.

The requested `postIfEnabled` helper is absent.

**Rationale.** Preserve the existing shift engine. Verify that every applicable collection affects the correct shift, including later card and KNET collections on split invoices. Preserve authorized noncash collection without an open shift. Never manufacture a cash opening.

Use the shared `postIfEnabled` contract when it lands. Require at most one posting and exactly one when applicable auto-post is enabled, subject to the pending owner clarification. Test enabled posting failures separately from a disabled configuration.

**Alternatives considered.** Adding part amounts directly to drawer totals would count received money twice. A new GL writer would duplicate existing postings.

## 11. Kitchen and table completion

**Decision.** Submit all outstanding quantities on the first successful part settlement. Preserve the resulting batch ID. Apply station 5.0's dine-in departure rule at the final settlement.

**Evidence.** [Station 5.0 settlement contract](../002-order-to-kitchen-integrity/contracts/settlement-and-reporting.md) uses transaction-bound automatic submission and excludes the automatic batch from immediate dine-in departure.

The current Orders route performs recipe deduction on completion. Its existing catch block can tolerate stock deduction failures.

**Rationale.** Partial financial settlement must leave preparation visible. The first automatic batch must survive the later final settlement until bumped or fully served. Recipe effects need an atomic, repeat-safe completion path.

**Alternatives considered.** Sending a batch per part would divide kitchen work by payment order. Closing the table on the first invoice would lose the remaining bill.

## 12. Returns

**Decision.** Extend the existing sale-linked return path with saved allocation evidence.

**Evidence.** `POST /api/sales` uses `isReturn`, `returnAgainst`, `cartItems[].originalSaleItemId`, `refundMethod` and `refundTenders`. Its idempotency scope is `sale.return`.

`src/lib/sales/return-amount.ts` provides `computeReturnAmount`. It currently uses stored line prices, quantity mills, discount calculations and a final remaining-total correction.

`src/lib/sales/refund-consumption.ts` provides `computeRefundedByMethod`. `tenders.ts` supplies `computeTenderChannels`, `computeReturnRefundPlan`, `computeStoreCreditRefundPlan`, `splitRefundByTender` and `validateRefundSplit`.

The ordinary return path contains a permitted cross-branch case. FR-065 requires a stricter branch match for split invoices.

**Rationale.** A return must retain the original invoice's share, financial treatment and available refundable tender amounts. The existing generic amount calculation needs a saved-share path.

**Alternatives considered.** Returning against the table or current menu would permit quantities and amounts from unrelated invoices.

## 13. Receipts, reporting and offline operation

**Decision.** Use authorized saved-sale reads for every receipt. Aggregate restaurant and financial facts separately. Keep split commands outside offline intake.

**Evidence.** `printReceiptForSale` fetches `/api/sales/{id}`. [Station 5.3](../004-kitchen-ticket-printing/contracts/documents.md) specifies browser receipt formats, tender ordering, saved evidence and COPY marking.

`src/lib/reports/sales.ts` distinguishes original sales and returns. `getTableTurnover` in `src/lib/reports/business-specific.ts` aggregates dine-in orders and `restaurant_orders.total`.

[Station 5.6/5.7](../006-offline-pos/contracts/settlement-and-kitchen.md) plans protected payment attempts, offline reconciliation and one sale per eligible unsplit restaurant order.

**Rationale.** The original bill remains one restaurant visit. A financial report contains every issued invoice and its linked adjustments. A confirmed split has no offline representation in the pilot.

**Alternatives considered.** Rebuilding the receipt from the cart would change historical amounts. Joining all tenders directly to orders would multiply order totals. Treating a split as an offline whole bill could collect it again.

## 14. Permissions and lifecycle

**Decision.** Combine effective restaurant management and checkout permissions. Require `manageSales` for Q4 and `processReturns` for returns.

**Evidence.** `src/lib/auth/roles.ts` defines `createSales`, `manageSales`, `manageRestaurantOrders`, `processReturns` and `voidSales`. Their role memberships differ. A role label alone cannot establish combined authority.

`drizzle/0150_branch_rls_operational.sql` shows restrictive branch RLS. `drizzle/0158_salon_automatic_commission.sql` demonstrates tenant-qualified relationships, tenant policies and restricted grants.

`cascadeDeleteTenant` in `src/lib/billing/delete-tenant.ts` removes restaurant rows before financial rows and finally deletes the tenant.

**Rationale.** Tenant-owned allocation rows need direct tenant cascades. Financial references must permit the existing company deletion transaction to finish while protecting financial records during ordinary operations.

**Alternatives considered.** Application-only ownership checks would weaken database isolation. Adding deletion statements would unnecessarily couple company deletion to the feature.

## 15. Remaining decisions

| Question | Disposition |
|---|---|
| Q1 | pending owner, working default A. Item and equal. |
| Q2 | PM, 2026-12-12. Proportional adjustment allocation and part-only additional tips. |
| Q3 | PM, 2026-12-12. First numbered parts receive equal-split remainder units. |
| Q4 | pending owner, working default A. Manager-only unpaid redistribution. |
| Q5 | pending owner, working default A. All existing eligible tender paths. |
| Constitution II | Proposed 1.1.1 posting clarification awaits owner approval. Reuse the shared helper dependency. |

No additional product option or configurable allocation policy is proposed.
