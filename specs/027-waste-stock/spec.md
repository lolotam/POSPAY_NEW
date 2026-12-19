# Feature Specification: Station 6.4 — Waste Reduces Stock

**Feature Branch**: `027-waste-stock`  
**Feature Directory**: `specs/027-waste-stock`  
**Spec Number**: 027  
**Created**: 2026-12-19  
**Status**: Draft — owner decisions pending  
**Station**: 6.4 — Inventory  
**Tier**: Heavy  
**Repository**: `POSPAY_NEW`  
**Repository baseline**: `d9d59a3bc161e82938574fd5b2766c108fbd1427` (`pospay/main`)  
**Input**: Recording waste reduces physical inventory. A customer return can be booked as waste instead of being restored to available stock.

## Scope

A merchant must be able to record damaged, spoiled, expired or otherwise discarded inventory and immediately see the correct remaining quantity, inventory cost, waste expense and movement history.

A cashier processing a customer return must be able to distinguish merchandise that can be resold from merchandise that must be discarded. The customer's financial entitlement remains independent of that decision.

The system must answer six operational questions.

1. What was discarded, in which warehouse, by whom and for what reason?
2. How much physical stock remained immediately after the disposal?
3. Which batches or serial numbers were affected?
4. What was the actual inventory cost of the waste?
5. Which customer return or kitchen withdrawal caused the disposal?
6. Has the disposal subsequently been corrected, and what is its remaining financial effect?

### Binding dependencies

| Station | Authoritative documents | Contract inherited by 6.4 |
|---|---|---|
| 6.1 | `specs/018-units-of-measure/spec.md`, `plan.md` and `tasks.md` | Structured units, exact conversion, physical precision, historical quantities, weighted cost, commercial return allocations and tender limits |
| 6.2 | `specs/025-stock-ledger/spec.md`, `plan.md` and `tasks.md` | Shared posting helper, append-only movements, `balance_after`, posting order, reservations, reconciliation, valuation and dedicated rounding account |
| 6.3 | `pospay/inv/6.3-batches-spec:specs/026-batches-expiry/spec.md` and `plan.md`, revision `76a80b4d66803e3db24c7bb78745e9ecca07cd69` | Batch positions, FEFO, expiry, quarantine, legacy unknown stock, deficit settlement, original allocation restoration and batch reconciliation |
| Project | `.specify/memory/constitution.md` v1.1.1 and `docs/pospay/LOCK_ORDER.md` | Tenant isolation, exact money, transaction ordering, testing, migration and responsive UI obligations |

Station 6.4 explicitly supersedes the **log-only** limitation in 018 FR-083 and plan §5.8 for new physical waste operations after the 6.4 cutover.

All other applicable 018 requirements remain binding.

Station 6.4 extends the 025 writer inventory and the 026 batch allocation contract. It introduces no independent inventory ledger, valuation engine or rounding implementation.

### Current state — verified repository findings

#### Waste storage and processing

| Location | Current behaviour | Required change |
|---|---|---|
| `src/lib/db/schema.ts:3446–3461` | `waste_log` stores tenant, item, four-decimal quantity, free-text unit, reason, notes, cost, actor and timestamp. It has no warehouse, branch, movement or financial posting relationship. | Preserve historical records and establish traceable physical postings for new records. |
| `src/lib/db/schema.ts:6877` | Waste relations expose tenant, item and recording user. | Expose authorised source, location, movement and correction relationships. |
| `src/lib/validation/schemas/waste-log.ts` | Creation accepts a coerced number and a free-text unit defaulting to `pcs`. It permits a 500-character reason while the database column permits 100. | Accept exact structured quantities, validate the applicable unit and location, and resolve the reason-length mismatch. |
| `src/app/api/waste-log/route.ts` GET | Company-only paginated history with item, reason, notes and date search. | Preserve historical visibility and add scoped physical and financial evidence. |
| `src/app/api/waste-log/route.ts` POST | Requires `manageItems` and quota, multiplies `items.costPrice` by the entered quantity, inserts `waste_log` and broadcasts. No stock deduction, batch allocation or GL posting. | Replace the log-only operation with one atomic waste transaction. |
| `src/app/api/waste-log/summary/route.ts` | Requires `manageRestaurantOrders` and company scope. Sums stored costs for today, week and lifetime using database dates. | Establish consistent permissions, tenant-local reporting periods and separate posted, reversed and legacy amounts. |
| `src/app/api/reports/waste-analysis/route.ts` | Restaurant-only `viewReports` report. Treats every negative `adjustment` movement as waste and recalculates its value using the current item cost. | Use authoritative waste evidence and historical cost. Exclude unrelated adjustments. |
| `src/app/c/[slug]/restaurant/waste-log/page.tsx` | Lists, creates, summarises and exports waste entries. | Support warehouse, unit, batch, preview, posting, correction and source history. |
| `src/app/c/[slug]/accounting/reports/waste-analysis/page.tsx` | Displays movement-derived totals, categories, quantities and charts. | Reconcile with posted waste and distinguish quantities by compatible base unit. |

There is no existing dedicated waste reversal route in the inspected baseline.

#### Customer returns and financial processing

| Location | Responsibility affected |
|---|---|
| `src/app/api/sales/route.ts` GET | Return history, original invoice relationships, earlier returns, refunded amounts and methods |
| `src/app/api/sales/route.ts` POST | Customer-return writer, original-sale validation, `processReturns`, active return allowances, work-order references, return invoice numbering, return lines, refunds, stock finalisation, customer credit, loyalty, commissions, GL and idempotency |
| `src/app/api/sales/[id]/route.ts` GET | Original lines, earlier returns, refund consumption, split refund basis and return eligibility |
| `src/app/api/sales/[id]/route.ts` PUT | Sale void and compensation. Direct return voids are already prohibited. |
| `src/app/api/sales/[id]/return-preview/route.ts` | Binding 018/026 customer-return preview contract to extend |
| `src/lib/sales/sale-finalisation.ts` | `finaliseSaleLineStock` currently restores returned stock and marks returned serials as `returned`. |
| `src/lib/sales/return-amount.ts`, `split-return.ts` | Original-line entitlement, commercial components and split return calculations |
| `src/lib/sales/refund-consumption.ts`, `refund-methods.ts`, `tenders.ts` | Refund methods and remaining tender allowances |
| `src/lib/sales/return-replay.ts` | Reauthorisation of stored return outcomes against origin and destination branch access |
| `src/lib/sales/loyalty-return.ts`, `outstanding.ts`, `invoice-tip.ts`, `presentation-total.ts` | Loyalty, outstanding amounts, tips and signed financial presentation |
| `src/lib/validation/schemas/sales.ts` | Return request validation and original-line references |
| `src/lib/branches/inserts.ts`, `operations.ts`, `scope-coverage.ts` | Return invoice, refund, warehouse and branch attribution |
| `src/lib/accounting/auto-post.ts` | Existing return posting reverses COGS by debiting Stock and crediting COGS. Existing stock-adjustment posting uses the configured adjustment account. |
| `src/lib/accounting/gl.ts`, `void-sale-credit.ts`, `void-sale-loyalty.ts` | Accounting locks, original financial reversals and customer effects |
| `src/lib/commissions/posting.ts`, `reversals.ts`, `cancellation.ts` | Commission treatment of returns, including original performer relationships |
| `src/app/api/refunds/route.ts` | Branch-filtered refund reader. This route does not create customer returns. |
| `src/app/api/purchases/[id]/return/route.ts`, `src/app/api/purchases/[id]/route.ts`, `src/app/api/purchases/route.ts` | Supplier-return flows with independent inventory and supplier entitlements. Preserve their existing behaviour. |

The customer return is written through `POST /api/sales`. The `refunds` records are financial consequences of that operation.

#### POS, restaurant and other consumers

| Area | Existing readers and writers to cover |
|---|---|
| Customer-return interfaces | `src/app/c/[slug]/pos/page.tsx`, `src/app/(dashboard)/pos/page.tsx`, `src/components/pos/ReturnLookupModal.tsx`, `CartPanel.tsx`, `POSPaymentModal.tsx`, `ProductGrid.tsx`, `SaleSuccessModal.tsx`, `SalesDashboard.tsx`, `types.ts` |
| POS state and calculations | `src/lib/pos/return-cart.ts`, `sale-state.ts`, `checkout-intent.ts`, `src/lib/utils/pos-calculations.ts`, `src/components/pos/split-payment.ts` |
| Sales history and receipts | Tenant and dashboard sales pages, dashboard sale detail, `src/lib/print/saved-receipt.ts`, customer history and existing invoice consumers |
| Recipe definition and costing | `src/app/api/recipes/route.ts`, `[id]/route.ts`, `[id]/ingredients/route.ts`, `[id]/ingredients/[ingredientId]/route.ts`, `src/lib/recipes/cost.ts`, restaurant recipe screens and `src/lib/validation/schemas/restaurant.ts` |
| Recipe stock consumption | `src/lib/pos/split-issuance.ts` including `deductOrderRecipes`, `src/lib/pos/split-terminal.ts`, `src/app/api/restaurant-orders/[id]/route.ts` and restaurant settlement through `src/app/api/sales/route.ts` |
| Kitchen withdrawal writers | `src/app/api/restaurant-orders/[id]/items/[itemId]/route.ts` PUT and DELETE, order cancellation through `src/app/api/restaurant-orders/[id]/route.ts` PUT, and `withdraw` in `src/lib/pos/restaurant-kitchen.ts` |
| Kitchen withdrawal evidence | `restaurant_order_item_voids`, `recordedWithdrawals`, kitchen order detail, retraction list and acknowledgement routes |
| Restaurant lifecycle | `src/lib/pos/restaurant-bill.ts`, `restaurant-bill-void-split.ts`, `open-table-bills.ts`, `restaurant-kitchen.ts`, restaurant order list/detail and split issuance |
| Void reporting | `src/lib/pos/restaurant-void-summary.ts`, `src/app/api/pos-opening-entries/[id]/route.ts`, `[id]/close/route.ts`, `src/app/api/pos-daily-summary/route.ts`, `SentItemVoids.tsx`, `ShiftCloseModal.tsx` |
| Cash and offline reconciliation | `src/lib/pos/shift-drawer-cash.ts`, `src/lib/pos/offline/review.ts`, `settlement.ts`, `replay.ts`, queue and sale fingerprint handling |
| Sale origin eligibility | Work-order invoice and cancellation, layaway completion, sales-order invoice creation, restaurant invoice creation, sale payment and payment-link routes |
| Financial readers | Accounting payment reconciliation, outstanding invoices, accounts receivable/payable, cash flow, sales dashboard statistics, margin, food cost, peak hours, sales pipeline, supplier performance and `src/lib/reports/{sales,sales-by-staff,tender-amounts,business-specific,inventory}.ts` |
| Payment integration | `src/lib/payments/gateways/tenant-sale-payment.ts`, gateway webhook and refund handling. Payment-only events must never independently dispose of stock. |
| Stock history | `src/app/api/stock-movements/route.ts`, warehouse stock routes, stock movement page, `movement-notes.ts`, inventory reports and 026 batch history |
| Audits and automated readers | `src/lib/audit/{stock-audit,sale-audit,accounting-audit,pos-shift-audit,purchase-audit}.ts`, `src/lib/ai/{chat-tools,anomaly-detector,smart-warnings,system-knowledge}.ts`, workspace metrics and notification rendering |
| Export | `src/app/api/export/route.ts`, `src/lib/import-export/entity-config.ts`, `src/components/import-export/ExportDialog.tsx`, tenant import-export settings and report exports |
| Access and discoverability | `src/lib/navigation/module-sidebar.ts`, `company-only.ts`, `src/lib/branches/scope-coverage.ts`, workspace defaults and labels, business-type configuration and translations |
| Realtime and lifecycle | `src/lib/websocket/events.ts`, broadcast consumers, `src/lib/storage/table-modules.ts`, `src/lib/billing/delete-tenant.ts`, tenant erasure and storage accounting |

Existing kitchen withdrawals store the withdrawn menu quantity and selling value. For example, a withdrawn meal priced at 3.000 KWD may consume ingredients costing only 0.600 KWD. These amounts must remain distinguishable.

### Verified chart of accounts

The following accounts exist in `src/lib/accounting/default-coa.ts` at the inspected baseline.

| Account | Name | Availability | Existing mapping |
|---|---|---|---|
| `1140` | Inventory / Stock | Common chart | `defaultStockAccountId` |
| `5100` | Cost of Goods Sold | Common chart | `defaultCOGSAccountId` |
| `5200` | Operating Expenses | Common group, non-postable | None |
| `5240` | Shrinkage & Loss | Supermarket chart | No dedicated waste mapping |
| `5280` | Waste & Spoilage | Restaurant chart | No dedicated waste mapping |
| `5290` | Miscellaneous Expense | Common chart | `defaultExpenseAccountId` |
| `5500` | Stock Adjustment | Common chart | `defaultStockAdjustmentAccountId` |
| `5800` | Write Off | Common chart | `defaultWriteOffAccountId` |
| `5900` | Round Off | Common chart | `defaultRoundOffAccountId` |

`5280` also represents **Demo Vehicle Expense** in the dealership chart. An account number alone cannot establish the correct waste expense account.

The inspected baseline has no `defaultWasteAccountId` and no `5910` in its chart template. The binding 025 contract introduces dedicated `5910 Stock rounding differences`, mapped through `defaultStockRoundingDifferencesAccountId`.

Station 6.4 must consume that dependency even when the implementation branch has not yet integrated it.

## User Scenarios & Testing *(mandatory)*

### Acceptance conventions

All examples use an authenticated, authorised tenant user, active warehouse and valid accounting configuration unless explicitly overridden.

| Fixture | Starting state |
|---|---|
| F — Flour | 10.000 kg in warehouse A, exact cost 1.200 KWD/kg, gram conversion factor 0.001 |
| M — Milk | 24.000 pieces in A, cost 0.250 KWD each, selling price 0.350 KWD each |
| B — Batch milk | M with L1 containing 10.000, L2 containing 8.000 and legacy unknown containing 6.000 |
| C — Carton | 24 pieces with exact total cost 10.000 KWD, displayed base rate 0.417 KWD |
| R — Return | Original sale of 4 pieces of M for 1.400 KWD, original cost 1.000 KWD, current stock 20.000 |
| K — Kitchen | One meal priced at 3.000 KWD consuming 0.500 kg of F, ingredient cost 0.600 KWD |

Every refusal must preserve starting stock, batch positions, serial status, reservations, commercial documents, waste evidence, refund entitlement, cash, GL and posting sequence unless an example explicitly establishes a previously committed operation.

Every successful read, preview and replay produces **0.000 additional stock change and 0.000 KWD additional financial effect**.

HTTP success responses retain existing compatible conventions. New waste creation and correction operations return HTTP `200`. Stable error codes are mandatory. Existing hierarchy `reason` and document `issue.code` contracts remain supported.

Examples involving pending owner decisions use the recommended option until clarification.

---

### User Story 1 — Record waste and reduce warehouse stock (Priority: P1)

As an inventory manager, I want to record discarded merchandise in its actual warehouse and unit so that the inventory balance and expense immediately reflect the loss.

**Why this priority**

The current workflow records a loss without reducing available inventory. Staff can subsequently sell goods that have already been discarded.

**Independent Test**

Seed F. Record a measured quantity of flour as waste. Verify its warehouse balance, movement, waste record and accounting entry independently.

**Acceptance Scenarios**

1. **Given** F, **When** the manager records 100.0000 g of spoiled flour, **Then** HTTP `200` records 0.100 kg, leaves 9.900 kg, stores `balance_after = 9.900` and recognises 0.120 KWD waste expense.

2. **Given** M, **When** three damaged pieces are discarded, **Then** HTTP `200` leaves 21.000 pieces, records one signed adjustment of `-3.000`, and recognises 0.750 KWD expense.

3. **Given** M with 24.000 available, **When** the manager requests disposal of 25.000 pieces, **Then** HTTP `400 INSUFFICIENT_STOCK` preserves 24.000 pieces and commits 0.000 KWD.

4. **Given** F, **When** the user submits a blank reason for 100.0000 g, **Then** HTTP `400 WASTE_REASON_REQUIRED` preserves 10.000 kg and commits 0.000 KWD.

5. **Given** the first successful request, **When** its accepted identity and payload are retried, **Then** HTTP `200` returns the same waste and movement IDs, stock remains 9.900 kg and total expense remains 0.120 KWD.

---

### User Story 2 — Dispose of expired or damaged batches (Priority: P1)

As a warehouse manager, I want to discard the actual spoiled batch so that the remaining batches stay accurate and expired goods cannot re-enter ordinary sale availability.

**Why this priority**

Expiry tracking becomes operationally incomplete if expired inventory cannot be removed and its loss recognised.

**Independent Test**

Seed B with expired L1, eligible L2 and legacy unknown stock. Dispose of L1 and reconcile every position.

**Acceptance Scenarios**

1. **Given** B with L1 expired, **When** an authorised manager disposes of all 10.000 L1 pieces, **Then** HTTP `200` leaves L1 at zero, L2 at 8.000, unknown at 6.000, warehouse stock at 14.000 and waste expense at 2.500 KWD.

2. **Given** B with L1 expired, **When** an ordinary sale attempts to select one L1 piece, **Then** HTTP `409 BATCH_EXPIRED` preserves 24.000 pieces and commits 0.000 KWD.

3. **Given** B, **When** the manager identifies L2 as damaged and requests disposal of nine pieces, **Then** HTTP `400 BATCH_INSUFFICIENT_STOCK` preserves all 24.000 pieces and commits 0.000 KWD.

4. **Given** only 6.000 legacy unknown pieces remain, **When** an eligible automatic disposal consumes two, **Then** HTTP `200` leaves 4.000 unknown pieces, records 0.500 KWD waste and displays the localised unknown-batch warning.

5. **Given** an inaccessible batch identifier, **When** it is supplied for a three-piece disposal, **Then** HTTP `400 BATCH_REFERENCE_INVALID` discloses no foreign batch information, leaves 24.000 pieces and commits 0.000 KWD.

---

### User Story 3 — Return merchandise directly to waste (Priority: P1)

As a cashier, I want to choose whether returned merchandise can be resold so that the customer receives the correct refund and unusable stock does not become available again.

**Why this priority**

The existing customer-return flow restores tracked goods to inventory regardless of their condition.

**Independent Test**

Use R twice in independent fixtures. Process one return to stock and another to waste. Compare refund, inventory, batch history and accounting.

**Acceptance Scenarios**

1. **Given** R, **When** two pieces are returned to stock, **Then** HTTP `200` refunds 0.700 KWD, restores stock to 22.000, reverses 0.500 KWD COGS and records no waste.

2. **Given** R, **When** two pieces are returned as waste, **Then** HTTP `200` refunds 0.700 KWD, leaves final stock at 20.000, recognises 0.500 KWD waste and consumes two pieces of the original return entitlement.

3. **Given** R, **When** one piece is returned to stock and two are returned as waste in the same request, **Then** HTTP `200` refunds 1.050 KWD, leaves 21.000 pieces, recognises 0.500 KWD waste and leaves one piece worth 0.350 KWD returnable.

4. **Given** R with only 0.500 KWD remaining on the selected tender, **When** two pieces worth 0.700 KWD are returned as waste against that tender, **Then** HTTP `400 REFUND_SPLIT_OVER_CAP` preserves 20.000 pieces and commits no refund or waste.

5. **Given** R, **When** a waste disposition is submitted without its required reason, **Then** HTTP `400 WASTE_REASON_REQUIRED` preserves 20.000 pieces, 1.400 KWD refund entitlement and 0.000 KWD waste expense.

6. **Given** an accepted return of three pieces as waste, **When** a second request claims two of the original four pieces, **Then** HTTP `400 RETURN_ITEM_OVER_QUANTITY` preserves 20.000 stock and the previous 1.050 KWD refund.

---

### User Story 4 — Correct an incorrectly recorded waste entry (Priority: P2)

As an authorised inventory manager, I want to reverse a mistaken waste posting while retaining its original evidence.

**Why this priority**

Incorrect quantities, locations and duplicate human entries must be correctable without destroying inventory or accounting history.

**Independent Test**

Seed a posted waste record and reverse it using the original quantity, location, cost and batch allocation after changing the current item cost.

**Acceptance Scenarios**

1. **Given** three pieces of M were discarded for 0.750 KWD and 21.000 remain, **When** an authorised correction reverses the entry, **Then** HTTP `200` restores 24.000 pieces, records a `+3.000` compensation and reverses exactly 0.750 KWD.

2. **Given** the current item cost subsequently changed to 0.400 KWD, **When** the same original three-piece waste is reversed, **Then** HTTP `200` restores 24.000 pieces and reverses 0.750 KWD without introducing a 0.450 KWD valuation difference.

3. **Given** the waste has already been reversed, **When** a different correction request attempts to reverse it again, **Then** HTTP `409 WASTE_ALREADY_REVERSED` preserves 24.000 stock and zero net waste expense.

4. **Given** an expired L1 disposal worth 2.500 KWD, **When** its eligible correction is posted, **Then** HTTP `200` restores 10.000 L1 pieces as expired and unavailable for sale, and reverses 2.500 KWD.

5. **Given** a waste entry linked to a completed customer return, **When** a standalone waste reversal is requested, **Then** HTTP `409 WASTE_SOURCE_CONTROLLED` preserves the original refund, 20.000 stock and the linked loss.

---

### User Story 5 — Record ingredient waste and handle kitchen withdrawals (Priority: P2)

As a restaurant manager, I want discarded ingredients and prepared meals to be recorded at their actual ingredient cost without consuming ingredients twice.

**Why this priority**

The existing recipe settlement and kitchen withdrawal flows have different accounting and physical meanings.

**Independent Test**

Use K with an independently recorded raw ingredient loss, an unsent cancellation, a sent withdrawal and an order that has already consumed its ingredients.

**Acceptance Scenarios**

1. **Given** F, **When** the kitchen records 250.0000 g of spilled flour, **Then** HTTP `200` leaves 9.750 kg and records 0.300 KWD waste.

2. **Given** K before kitchen submission, **When** the meal is removed from the order, **Then** HTTP `200` leaves 10.000 kg and records 0.000 KWD waste.

3. **Given** K was sent to the kitchen and the ingredients were used but have not been posted, **When** the authorised user confirms disposal during withdrawal, **Then** HTTP `200` leaves 9.500 kg, recognises 0.600 KWD waste and retains the 3.000 KWD kitchen withdrawal value separately.

4. **Given** K already consumed 0.500 kg through settlement, **When** a supported withdrawal classifies that consumption as waste, **Then** HTTP `200` leaves 9.500 kg, records no second deduction and recognises 0.600 KWD once through the appropriate cost reclassification.

5. **Given** only 0.250 kg remains and a confirmed prepared meal needs 0.500 kg, **When** the withdrawal requires a new deduction, **Then** HTTP `400 INSUFFICIENT_STOCK` preserves 0.250 kg, commits 0.000 KWD and retains the existing order and kitchen state.

---

### User Story 6 — Reconcile waste history and accounting (Priority: P2)

As an accountant, I want waste reports to show historical disposal cost and distinguish genuine waste from stock counts, transfer losses and legacy records.

**Why this priority**

The existing Waste Analysis report can classify unrelated adjustments as waste and change historical losses whenever the current item cost changes.

**Independent Test**

Create posted waste, an independent stock-count shortage, a return-to-waste entry, a correction and a historical log-only row. Compare history, summaries, reports, exports and GL.

**Acceptance Scenarios**

1. **Given** a posted 0.750 KWD waste, a 0.500 KWD return-to-waste and an unrelated 1.000 KWD stock-count shortage, **When** the accountant opens Waste Analysis, **Then** HTTP `200` reports 1.250 KWD waste and excludes the 1.000 KWD shortage. Stock remains unchanged by the read.

2. **Given** a historical log-only loss of 0.120 KWD and a new physical loss of 0.300 KWD leaving 9.750 kg, **When** history is loaded, **Then** HTTP `200` identifies both records separately, reports 0.300 KWD posted expense and keeps the warehouse at 9.750 kg.

3. **Given** a posted 0.750 KWD loss subsequently reversed in full, **When** the period covering both events is exported, **Then** HTTP `200` includes both events, gross waste of 0.750 KWD, reversals of 0.750 KWD and net waste of 0.000 KWD.

4. **Given** tenants T1 and T2 with identical item names and separate 24.000-piece balances, **When** T1 requests T2's waste record, **Then** HTTP `404 ROW_NOT_FOUND` reveals no T2 data and both tenants retain their quantities and financial totals.

---

### Edge Cases

| Situation | Required outcome |
|---|---|
| Waste exceeds free stock | Refuse the complete request under 025 negative-stock authority rules. |
| Stock exists in another warehouse | Never borrow inventory from another location. |
| Stock is reserved | Protect all competing commitments and applicable batch shares. |
| Expired batch | Permit authorised disposal by actual batch. Continue blocking ordinary sale. |
| Quarantined batch | Permit authorised disposal without releasing it for ordinary sale. Preserve quarantine history. |
| Batch expires today | Continue 026 tenant-local expiry rules. Disposal remains possible. |
| Unknown batch | Preserve system identity. Use eligible known positions before automatic unknown allocation. Show the required warning. |
| Unidentified physical damage | Require a defensible allocation. Never substitute an unrelated lot for a specifically identified loss. |
| Existing negative deficit | Never dispose of a virtual deficit as physical inventory. |
| Missing batch evidence | Refuse inconsistent or unactivated tracked quantities instead of fabricating positions. |
| Service or untracked product | Refuse physical waste. Preserve valid financial-only returns. |
| Serial-controlled item | Require the exact physical serials and preserve their disposal history. |
| Fractional indivisible item | Refuse the quantity before posting. |
| Four-decimal entered quantity | Preserve the valid input and require exact three-decimal physical representation. |
| Recipe preparation waste percentage | Apply the established recipe calculation once. Never automatically create another waste deduction for its existing allowance. |
| Kitchen withdrawal before preparation | Preserve withdrawal evidence without automatically consuming ingredients. |
| Kitchen withdrawal after preparation | Follow the owner-selected classification rule and prevent duplicate consumption. |
| Sale void after kitchen settlement | Preserve existing restaurant settlement and reopening rules. No inferred second disposal. |
| Customer return after batch expiry | Restore the original allocation as unavailable or immediately dispose of the identified returned share. |
| Partial return in a different unit | Preserve original commercial entitlement and historical conversion evidence. |
| Mixed normal and waste return | Validate their combined original-line quantity and financial entitlement. |
| Current cost changed | Use original cost for linked returns and corrections. |
| Known zero cost | Allow valid physical posting with zero ordinary expense and zero unnecessary GL rows. |
| Missing cost evidence | Fail closed with `409 STOCK_LEDGER_INCONSISTENT`. |
| Legacy waste entry | Keep its original quantity and cost without inventing warehouse, movement, balance or GL evidence. |
| Closed fiscal period | Preserve historical entries and require an eligible current correction period. |
| Duplicate request | Return the authorised stored result without another physical or financial effect. |
| Lost response after commit | Recover by replaying the original operation identity. |
| Storage, stock, batch or GL failure | Roll back the entire operation, including refunds and source transitions. |
| Concurrent sale and disposal | The first successful posting determines the remaining available quantity. |
| Offline or stale client | Revalidate at the authoritative server. Existing offline restrictions remain in force. |

## Requirements *(mandatory)*

### Functional Requirements

#### A. Waste entry and physical stock

**FR-001 — Physical waste posting**

Every accepted new physical waste record MUST reduce inventory in its selected warehouse through the station 6.2 posting contract.

**Acceptance criteria**

- **Given** M, **When** three pieces are recorded as damaged, **Then** HTTP `200` leaves 21.000, stores a `-3.000` adjustment with `balance_after = 21.000`, and records 0.750 KWD cost.
- **Given** the same fixture with the stock posting unavailable, **When** the operation is submitted, **Then** HTTP `500 STOCK_POSTING_FAILED` preserves 24.000 and commits 0.000 KWD.

**FR-002 — Required entry information**

Every manual waste entry MUST identify the item, warehouse, entered quantity, compatible structured unit, reason and operation identity. The server determines tenant, branch, actor, cost and posting time.

Reason text MUST be trimmed and contain between one and 100 characters. Optional notes may contain up to 5,000 characters.

**Acceptance criteria**

- **Given** F, **When** 100.0000 g with a valid reason is submitted, **Then** HTTP `200` leaves 9.900 kg and records 0.120 KWD.
- **Given** F, **When** the reason is blank or exceeds 100 characters, **Then** HTTP `400 WASTE_REASON_REQUIRED` for blank or `400 VALIDATION_FAILED` for excessive length preserves 10.000 kg and commits 0.000 KWD.

**FR-003 — Authoritative warehouse and branch**

Waste MUST belong to one active, authorised warehouse. Its branch MUST be derived from the warehouse and verified against the user's operating scope.

**Acceptance criteria**

- **Given** A contains 24.000 M and B contains 12.000 M, **When** three pieces are discarded in B, **Then** HTTP `200` leaves A at 24.000 and B at 9.000, charges 0.750 KWD to B and stamps B's branch.
- **Given** the same inventory, **When** no warehouse is provided, **Then** HTTP `400 WAREHOUSE_REQUIRED` leaves both balances unchanged and commits 0.000 KWD.
- **Given** a conflicting warehouse and branch, **When** submitted, **Then** HTTP `409 BRANCH_MISMATCH` commits nothing.

**FR-004 — Stock eligibility**

Only eligible stock-tracked physical goods may be manually disposed of.

**Acceptance criteria**

- **Given** an untracked product with a displayed cost of 0.250 KWD, **When** one unit is submitted, **Then** HTTP `400 STOCK_TRACKING_DISABLED` creates zero movements and 0.000 KWD expense.
- **Given** a service priced at 3.000 KWD, **When** manual disposal is requested, **Then** HTTP `400 SERVICE_ITEM` changes physical stock by 0.000 and commits 0.000 KWD.

**FR-005 — Exact positive quantity**

The operation MUST require a strictly positive entered magnitude. The server determines its negative physical direction. Reject unsupported precision and numeric overflow before persistence.

**Acceptance criteria**

- **Given** M, **When** zero or `-3.000` is entered, **Then** HTTP `400 UOM_QTY_INVALID` preserves 24.000 and commits 0.000 KWD.
- **Given** 24.000 pieces, **When** a direct physical quantity exceeds the supported range, **Then** HTTP `400 STOCK_QUANTITY_OVERFLOW` preserves 24.000 and commits 0.000 KWD.
- **Given** an internal adjustment intent with invalid direction, **When** the helper validates it, **Then** HTTP `400 INVALID_STOCK_QUANTITY` commits nothing.

**FR-006 — Available stock and negative-stock authority**

The system MUST enforce 025 FR-077 using physical stock less applicable reservations and commitments.

At baseline, the W06 POS `allowNegativeStock` grant applies only to the eligible POS sale operation. It grants no standalone waste, kitchen disposal or waste-correction authority.

Station 6.4 introduces no additional negative-stock grant.

**Acceptance criteria**

- **Given** five pieces at 0.250 KWD each with two reserved, **When** four are discarded, **Then** HTTP `400 INSUFFICIENT_STOCK` preserves five physical pieces, two reserved and 0.000 KWD new expense.
- **Given** the same fixture, **When** three are discarded, **Then** HTTP `200` leaves two physical pieces, both reserved, and records 0.750 KWD expense.
- **Given** a cashier's active POS profile permits negative sales, **When** that cashier attempts to discard six of five available pieces, **Then** HTTP `400 INSUFFICIENT_STOCK` preserves five and commits 0.000 KWD.

**FR-007 — Shared posting helper**

All waste deductions, return receipts, immediate disposals and physical corrections MUST use `prepareStockPosting(tx, context, intents)` and `postStockMovement(prepared, intent)` under the 025 transaction contract or its integrated equivalent.

Direct quantity updates and independent movement insertion are prohibited.

**Acceptance criteria**

- **Given** 24.000 pieces, **When** two legitimate waste lines of three and two pieces are posted in one operation, **Then** HTTP `200` produces ordered balances of 21.000 and 19.000, total expense of 1.250 KWD and no duplicate movement.
- **Given** a missing declared stock key, **When** posting is attempted, **Then** HTTP `409 STOCK_LEDGER_INCONSISTENT` preserves 24.000 and commits 0.000 KWD.

**FR-008 — Movement identity**

Each physical waste movement MUST have an unambiguous source classification, waste identity, source-line identity, warehouse, actor, exact base quantity, posting position and running balance.

Use the existing signed `adjustment` convention for physical loss and restoration. Distinguish standalone waste, return waste and waste reversal through durable reference identities.

**Acceptance criteria**

- **Given** M, **When** two pieces are discarded, **Then** HTTP `200` history identifies the waste record, `adjustment -2.000`, `balance_after = 22.000` and 0.500 KWD cost.
- **Given** the same request containing client-controlled `balance_after`, posting position or signed movement fields, **When** submitted, **Then** HTTP `400 STOCK_LEDGER_FIELDS_READ_ONLY` preserves 24.000 and commits 0.000 KWD.

#### B. Units of measure and ingredient costing

**FR-009 — Structured consumption units**

Manual waste MUST use a valid 018 consumption mapping for the referenced item. Preserve the entered quantity, unit identity, label, factor and exact converted base quantity.

**Acceptance criteria**

- **Given** F, **When** 250.0000 g is discarded, **Then** HTTP `200` records the factor `0.001`, physical quantity 0.250 kg, balance 9.750 kg and expense 0.300 KWD.
- **Given** a litre mapping incompatible with flour, **When** submitted, **Then** HTTP `400 UOM_INCOMPATIBLE_UNIT` preserves 10.000 kg and commits 0.000 KWD.
- **Given** an inactive or purchase-only mapping, **When** submitted for waste, **Then** HTTP `400 UOM_UNIT_INACTIVE` or `400 UOM_CONTEXT_NOT_ALLOWED` respectively commits nothing.

**FR-010 — Conversion and physical precision**

The system MUST retain exact conversion intermediates and apply the 018 physical precision boundary to every independently posted waste line.

**Acceptance criteria**

- **Given** 1.000 kg costing 4.000 KWD/kg, **When** 2.5000 g is discarded, **Then** HTTP `400 UOM_QTY_NOT_REPRESENTABLE` preserves 1.000 kg and commits 0.000 KWD.
- **Given** the same stock, **When** 5.0000 g is discarded, **Then** HTTP `200` leaves 0.995 kg and recognises 0.020 KWD.
- **Given** an indivisible piece, **When** 0.500 pieces are submitted, **Then** HTTP `400 UOM_QTY_NOT_DIVISIBLE` preserves 24.000 and commits 0.000 KWD.

**FR-011 — Authoritative conversion evidence**

Client-supplied conversion factors, base quantities and computed amounts MUST never override server calculations.

**Acceptance criteria**

- **Given** F, **When** the client asserts that 100 g equals 1.000 kg, **Then** HTTP `400 UOM_BASE_QTY_MISMATCH` preserves 10.000 kg and commits 0.000 KWD.
- **Given** F, **When** the client asserts a factor of `0.01`, **Then** HTTP `400 UOM_FACTOR_MISMATCH` preserves 10.000 kg and commits 0.000 KWD.
- **Given** a valid 0.120 KWD loss, **When** a client submits 1.200 KWD as its computed amount, **Then** HTTP `400 UOM_TOTAL_MISMATCH` commits nothing.

**FR-012 — Recipe ingredient waste**

Raw ingredient waste MUST use the ingredient's own physical stock, warehouse, consumption mapping and cost basis.

Prepared-meal disposal MUST apply the established 018 recipe yield, portion and waste calculations exactly once where ingredient consumption is required.

**Acceptance criteria**

- **Given** a recipe yielding four portions from 1,000 g of flour at 1.200 KWD/kg, **When** two prepared portions require disposal before consumption was posted, **Then** HTTP `200` deducts 0.500 kg, leaves 9.500 kg and recognises 0.600 KWD.
- **Given** 900 g usable flour with an established 10% preparation waste allowance, **When** the complete recipe input is required for disposal, **Then** HTTP `200` deducts exactly 1.000 kg, leaves 9.000 kg and recognises 1.200 KWD once.
- **Given** a missing required ingredient conversion, **When** prepared disposal is requested, **Then** HTTP `400 STOCK_UNIT_CONVERSION_UNAVAILABLE` preserves the complete order and 10.000 kg with 0.000 KWD new expense.

**FR-013 — Ingredient aggregation**

Only exact ingredient contributions without independent commercial, return or serial entitlements may aggregate under the 018 and 025 grouping rules.

**Acceptance criteria**

- **Given** 1.000 kg at 4.000 KWD/kg and two eligible ingredient contributions of 0.0025 kg in one operation, **When** disposal is posted, **Then** HTTP `200` deducts 0.005 kg once, leaves 0.995 kg and recognises 0.020 KWD.
- **Given** two independently submitted manual waste lines of 0.0025 kg, **When** posted together, **Then** HTTP `400 UOM_QTY_NOT_REPRESENTABLE` preserves 1.000 kg and commits 0.000 KWD.

#### C. Batches, expiry and serial numbers

**FR-014 — Batch allocation conservation**

Every physical waste movement for an active batch-tracked item MUST have signed 026 allocation evidence whose sum equals the parent physical effect.

**Acceptance criteria**

- **Given** B with eligible L1 and L2, **When** 12.000 pieces are automatically discarded, **Then** HTTP `200` allocates L1 `-10.000` and L2 `-2.000`, leaves L2 at 6.000 and unknown at 6.000, closes warehouse stock at 12.000 and records 3.000 KWD once.
- **Given** a requested physical loss of 12.000 with supplied allocations totalling 11.000, **When** submitted, **Then** HTTP `400 BATCH_QUANTITY_MISMATCH` preserves 24.000 and commits 0.000 KWD.

**FR-015 — Expired and quarantined disposal**

An authorised physical disposal MUST be able to remove an identified expired or quarantined lot. This exemption applies solely to disposal and eligible compensation.

**Acceptance criteria**

- **Given** an expired L1 containing 10.000 pieces, **When** its manager confirms expiry disposal of four, **Then** HTTP `200` leaves six expired L1 pieces, 20.000 warehouse pieces and 1.000 KWD expense.
- **Given** L2 is quarantined with eight pieces, **When** two are disposed of with the applicable authority, **Then** HTTP `200` leaves six quarantined L2 pieces, 22.000 warehouse pieces and 0.500 KWD expense.
- **Given** the remaining quarantined quantity, **When** it is selected for an ordinary sale, **Then** HTTP `409 BATCH_QUARANTINED` preserves the remaining quantity and commits 0.000 KWD.

**FR-016 — Batch selection and unknown stock**

Automatic disposal of ordinarily eligible inventory MUST follow 026 FEFO ordering and use legacy unknown only after eligible known quantities.

Specific physical loss MUST remain bound to its identified lot. Explicit consumption overrides require the applicable 026 selection permission. System-reserved positions cannot be nominated manually.

**Acceptance criteria**

- **Given** eligible L2 contains eight pieces, unknown contains six and L1 is expired, **When** ten eligible pieces are automatically discarded, **Then** HTTP `200` consumes eight L2 and two unknown, leaves 14.000 warehouse pieces, recognises 2.500 KWD and shows the unknown warning.
- **Given** a direct attempt to nominate the unknown position, **When** submitted, **Then** HTTP `400 BATCH_RESERVED_IDENTITY` preserves 24.000 and commits 0.000 KWD.
- **Given** a user lacking the required explicit selection authority, **When** that user overrides the automatic eligible allocation, **Then** HTTP `403 FORBIDDEN` preserves 24.000 and commits 0.000 KWD.

**FR-017 — Batch consistency and reservations**

Disposal MUST validate physical position totals, tracking state, competing commitments and the free quantity in each selected position under lock.

**Acceptance criteria**

- **Given** warehouse stock of 24.000 and batch positions totalling 23.000, **When** waste is submitted, **Then** HTTP `409 BATCH_BALANCE_INCONSISTENT` preserves the discrepancy and commits 0.000 KWD.
- **Given** L2 contains eight pieces with six bound to another order, **When** three L2 pieces are submitted for disposal, **Then** HTTP `400 BATCH_INSUFFICIENT_STOCK` preserves L2 at eight, warehouse stock at 24.000 and 0.000 KWD new expense.
- **Given** an unresolved 026 activation conflict, **When** disposal is attempted, **Then** HTTP `409 BATCH_BACKFILL_CONFLICT` commits nothing.

**FR-018 — Serial-controlled disposal**

Waste of serial-controlled inventory MUST identify every affected physical serial. Accepted disposal changes the serial status to `scrapped` and creates corresponding serial evidence.

**Acceptance criteria**

- **Given** two available devices costing 25.000 KWD each, **When** serial S1 is discarded, **Then** HTTP `200` leaves one device, marks S1 `scrapped`, preserves S2 as available and recognises 25.000 KWD.
- **Given** two devices requested with one serial, **When** submitted, **Then** HTTP `400 UOM_SERIAL_COUNT_MISMATCH` preserves two devices and commits 0.000 KWD.
- **Given** the named serial belongs to another batch, **When** submitted, **Then** HTTP `400 BATCH_SERIAL_MISMATCH` preserves both devices and commits 0.000 KWD.
- **Given** S1 was already scrapped, **When** another disposal names S1, **Then** HTTP `400 SERIAL_MISMATCH` records no additional loss.

#### D. Customer returns

**FR-019 — Per-line return disposition**

Each eligible physical customer-return line MUST support explicit `restock` or `waste` disposition.

Omitted disposition on an existing compatible request defaults to `restock`. Waste requires an explicit choice and a recorded reason.

**Acceptance criteria**

- **Given** R, **When** an existing client submits two pieces without a disposition, **Then** HTTP `200` restores 22.000 pieces, refunds 0.700 KWD and creates zero waste.
- **Given** R, **When** two pieces are explicitly returned as waste, **Then** HTTP `200` leaves 20.000 pieces, refunds 0.700 KWD and recognises 0.500 KWD waste.
- **Given** R, **When** an unsupported disposition is supplied, **Then** HTTP `400 RETURN_DISPOSITION_INVALID` preserves 20.000 and commits 0.000 KWD.

**FR-020 — Return preview**

The existing customer-return preview contract MUST show the proposed disposition, physical effect, original cost allocation, eligible refund and remaining returnable quantity.

Preview MUST perform no writes and submission MUST revalidate under lock.

**Acceptance criteria**

- **Given** R, **When** two waste pieces are previewed, **Then** HTTP `200` reports 0.700 KWD refund, 0.500 KWD proposed loss, zero net stock increase, two pieces remaining returnable and unchanged current stock of 20.000.
- **Given** another user subsequently returns three pieces to stock, **When** the stale two-piece waste proposal is submitted, **Then** HTTP `400 RETURN_ITEM_OVER_QUANTITY` preserves 23.000 pieces and the existing 1.050 KWD refund.

**FR-021 — Combined entitlement**

Both dispositions MUST consume the same original sale-line entitlement. Every new return line requires its original sale-line identity. Validate repeated lines together before posting.

**Acceptance criteria**

- **Given** R, **When** two pieces are restocked and two discarded, **Then** HTTP `200` refunds 1.400 KWD, leaves 22.000 pieces, recognises 0.500 KWD waste and exhausts the original line.
- **Given** R, **When** three restock and two waste pieces are requested, **Then** HTTP `400 RETURN_ITEM_OVER_QUANTITY` preserves 20.000 and commits 0.000 KWD.
- **Given** R, **When** a return lacks `originalSaleItemId`, **Then** HTTP `400 UOM_ORIGINAL_LINE_REQUIRED` preserves 20.000 and commits 0.000 KWD.

**FR-022 — Atomic return receipt and disposal**

A waste return MUST preserve the original commercial return and its physical allocation evidence while ensuring that the discarded quantity never becomes available to another operation.

The recommended physical sequence is the original 026 linked receipt followed immediately by a source-bound signed waste adjustment in the same transaction.

The disposal MUST consume exactly the returned physical shares. It MUST NOT independently select current FEFO stock.

**Acceptance criteria**

- **Given** R, **When** two pieces are returned as waste, **Then** HTTP `200` records a linked `in 2.000` with balance 22.000 followed by `adjustment -2.000` with balance 20.000. The customer receives 0.700 KWD and waste costs 0.500 KWD.
- **Given** the second movement fails, **When** the enclosing transaction completes, **Then** HTTP `500 STOCK_POSTING_FAILED` leaves stock at 20.000, creates no return or receipt and commits 0.000 KWD.
- **Given** a simultaneous sale attempts to consume those returned pieces, **When** both transactions resolve, **Then** the sale can use only independently available stock. With zero such stock and no applicable authority it receives `400 INSUFFICIENT_STOCK`.

**FR-023 — Original valuation and commercial amounts**

Return waste MUST use the allocated original issue cost, including original unit and split evidence. Current replacement cost and current sale price cannot determine the refund or historical loss.

**Acceptance criteria**

- **Given** R and a current base cost increased to 0.400 KWD, **When** two pieces are returned as waste, **Then** HTTP `200` refunds 0.700 KWD, recognises exactly 0.500 KWD waste, leaves 20.000 pieces and retains 0.500 KWD original COGS for the two unreturned pieces.
- **Given** an eligible original structured sale with incomplete required cost evidence, **When** waste is selected, **Then** HTTP `400 UOM_SNAPSHOT_INVALID` preserves the remaining entitlement, stock and 0.000 KWD new expense.

**FR-024 — Returns in alternative units**

A return in another unit MUST apply 018 original commercial entitlement and exact base conversion. Historical mappings remain authoritative for original-unit reversals.

**Acceptance criteria**

- **Given** a 24-piece carton sold for 7.800 KWD at original cost 6.000 KWD, with 10.000 pieces remaining in stock, **When** three pieces are returned as waste, **Then** HTTP `200` refunds 0.975 KWD, recognises 0.750 KWD waste and leaves 10.000 pieces.
- **Given** the original carton mapping later changed to 20 pieces, **When** the same historical carton is evaluated, **Then** HTTP `200` still applies the original factor of 24 and the original 0.975 KWD entitlement.
- **Given** an unsupported new alternative unit, **When** submitted, **Then** HTTP `400 UOM_CONTEXT_NOT_ALLOWED` preserves 10.000 and commits 0.000 KWD.

**FR-025 — Original batch allocation on returns**

Customer return waste MUST restore and immediately dispose of the original identified batch allocation under 026 FR-024–027.

Eligible historical returns without batch evidence retain the 026 unknown-position treatment.

**Acceptance criteria**

- **Given** an original sale consumed L1 and L2, with current stock 12.000, **When** two identifiable L1 pieces are returned as waste, **Then** HTTP `200` restores and disposes of two L1 pieces, leaves final L1 and warehouse balances unchanged, refunds 0.700 KWD and records 0.500 KWD waste.
- **Given** multiple original allocations remain, **When** the required batch selection is omitted, **Then** HTTP `400 BATCH_RETURN_SELECTION_REQUIRED` preserves 12.000 and commits 0.000 KWD.
- **Given** an exhausted L2 allocation with L1 still open, **When** another L2 piece is claimed, **Then** HTTP `400 BATCH_RETURN_OVER_QUANTITY` commits nothing.
- **Given** a valid pre-batch sale with 12.000 current pieces, **When** two pieces are returned as waste, **Then** HTTP `200` preserves the historical unknown relationship, leaves final stock at 12.000 and refunds 0.700 KWD without inventing a known lot.

**FR-026 — Deficit-origin customer returns**

Waste returns against a previously authorised deficit sale MUST preserve 026 draw ownership, settlement links and effective commercial compensation.

They MUST record the actual returned merchandise as disposed without making unrelated stock available, silently releasing another sale's settlement or treating a virtual deficit as ordinary disposable inventory.

**Acceptance criteria**

- **Given** an authorised sale of five from two pieces created a deficit of three, followed by receipt of five L3 pieces leaving two physical pieces, **When** one settled deficit-origin piece is returned as waste, **Then** HTTP `200` refunds 0.350 KWD, records 0.250 KWD waste, leaves two physical pieces and preserves consistent draw, settlement and L3 histories.
- **Given** the same deficit sale before replenishment and stock `-3.000`, **When** one physically returned piece is immediately discarded, **Then** HTTP `200` preserves final stock `-3.000`, refunds 0.350 KWD and recognises 0.250 KWD once. Commercial compensation and the paired disposal remain distinguishable in deficit evidence.
- **Given** inconsistent original draw ownership, **When** the return is submitted, **Then** HTTP `409 BATCH_BALANCE_INCONSISTENT` preserves the existing stock and commits 0.000 KWD.

**FR-027 — Serial-controlled customer returns**

The returned serial MUST match an eligible original sale serial and its remaining entitlement.

**Acceptance criteria**

- **Given** a device sold for 40.000 KWD at a cost of 25.000 KWD and zero remaining devices, **When** its original serial is returned as waste, **Then** HTTP `200` refunds 40.000 KWD, leaves zero devices, records 25.000 KWD waste and leaves the serial `scrapped`.
- **Given** that serial has already been returned, **When** another return names it, **Then** HTTP `400 RETURN_SERIAL_ALREADY_RETURNED` leaves zero devices and commits 0.000 KWD.
- **Given** a serial from another sale, **When** submitted, **Then** HTTP `400 UOM_SERIAL_INVALID` commits nothing.

**FR-028 — Financial return protections**

Waste disposition MUST preserve existing tender caps, customer credit, taxes, discounts, tips, delivery allocation, loyalty, gift-card rules, commissions and shift requirements.

Changing disposition cannot increase any financial entitlement.

**Acceptance criteria**

- **Given** R with 0.500 KWD cash and 0.900 KWD card entitlement, **When** two waste pieces are refunded as 0.500 KWD cash plus 0.200 KWD card, **Then** HTTP `200` refunds exactly 0.700 KWD, leaves 20.000 stock and recognises 0.500 KWD waste.
- **Given** the same sale, **When** all 0.700 KWD is claimed against cash, **Then** HTTP `400 REFUND_SPLIT_OVER_CAP` commits nothing.
- **Given** an otherwise eligible cash return without the required open shift, **When** submitted, **Then** HTTP `400 OPEN_SHIFT_REQUIRED` preserves 20.000 and commits 0.000 KWD.

**FR-029 — Split bills and original ownership**

A restaurant split return MUST use only the issuing bill's commercial and physical entitlement and historical allocated cost.

**Acceptance criteria**

- **Given** two 3.000 KWD bills owning two and three pieces respectively, with the second bill owning 0.750 KWD original cost, **When** one of the second bill's pieces is returned as waste, **Then** HTTP `200` refunds 1.000 KWD, recognises 0.250 KWD waste and leaves physical inventory unchanged.
- **Given** the same bills, **When** the first bill requests a return against the second bill's line, **Then** HTTP `400 RETURN_LINE_NOT_IN_SALE` changes stock by 0.000 and commits 0.000 KWD.

**FR-030 — Return eligibility and void controls**

A waste disposition is available only for a proven eligible physical return. Preserve existing prohibitions on direct return voids and original-sale voids with active returns.

**Acceptance criteria**

- **Given** R with an active two-piece waste return, **When** the original sale is voided, **Then** HTTP `409 SALE_HAS_ACTIVE_RETURN` preserves 20.000 pieces, 0.700 KWD refund and 0.500 KWD loss.
- **Given** an accepted return invoice, **When** a direct void is requested, **Then** HTTP `400 RETURN_CANNOT_BE_VOIDED` preserves all effects.
- **Given** a 3.000 KWD service-only financial return, **When** physical waste is selected, **Then** HTTP `400 RETURN_WASTE_NOT_APPLICABLE` changes stock by 0.000 and commits 0.000 KWD. The eligible financial-only path remains available.

**FR-031 — Supplier returns and gateway refunds**

Supplier returns, payment-only refunds, chargebacks and independent financial corrections MUST NOT automatically create waste movements.

**Acceptance criteria**

- **Given** ten purchased pieces with supplier cost 1.250 KWD each, **When** two are returned to the supplier, **Then** the existing HTTP `201` supplier return leaves eight pieces, recognises 2.500 KWD supplier credit and creates zero waste.
- **Given** a 0.700 KWD payment-only refund and 20.000 stock, **When** the gateway event is reconciled successfully, **Then** the supported acknowledgement leaves 20.000 and creates 0.000 KWD waste.
- **Given** a supplier-return request containing a customer waste disposition, **When** submitted, **Then** HTTP `400 RETURN_DISPOSITION_INVALID` preserves ten pieces and commits 0.000 KWD.

#### E. Financial posting and rounding

**FR-032 — Waste valuation**

Standalone waste MUST use the exact current 018 weighted-cost basis and applicable cumulative issue allocation.

Costs MUST use exact integer minor-unit arithmetic with half-up line rounding. Store monetary values at scale three. Apply KWD, BHD and OMR precision of three decimals and SAR, AED and QAR precision of two decimals.

**Acceptance criteria**

- **Given** F, **When** 125.0000 g is discarded, **Then** HTTP `200` leaves 9.875 kg and recognises exactly 0.150 KWD.
- **Given** an independently proven zero-cost item with five pieces, **When** two pieces are discarded, **Then** HTTP `200` leaves three pieces, records 0.000 KWD cost and creates no unnecessary zero-value GL entry.
- **Given** five pieces without required valuation evidence, **When** two are discarded, **Then** HTTP `409 STOCK_LEDGER_INCONSISTENT` preserves five and commits 0.000 KWD.

**FR-033 — Waste expense account**

The system MUST resolve the approved tenant-specific waste expense account and Inventory account before any required positive-value waste posting.

[NEEDS CLARIFICATION] Q1 determines the waste expense mapping and provisioning policy across business types.

The recommended behaviour uses an explicit `defaultWasteAccountId` mapping and validates the account's tenant, currency, active status, expense classification and leaf status.

**Acceptance criteria**

- **Given** a restaurant with valid Waste & Spoilage and Inventory mappings, **When** three pieces of M are discarded, **Then** HTTP `200` leaves 21.000 and debits waste expense 0.750 KWD while crediting Inventory 0.750 KWD.
- **Given** a positive-value loss without the approved waste mapping, **When** submitted, **Then** HTTP `409 WASTE_ACCOUNT_UNAVAILABLE` preserves 24.000 and commits 0.000 KWD under the recommended policy.
- **Given** a dealership whose `5280` represents Demo Vehicle Expense, **When** a 0.750 KWD waste is posted, **Then** HTTP `200` uses its explicitly approved loss account and posts 0.000 KWD to Demo Vehicle Expense. Missing valid configuration produces `409 WASTE_ACCOUNT_UNAVAILABLE`.

**FR-034 — Ordinary waste GL posting**

A positive-value standalone waste operation MUST recognise its expense and reduce Inventory exactly once in the same transaction.

The recommended policy treats a physical standalone disposal as an inventory accounting event independent of `autoPostSales` and `autoPostPurchases`.

**Acceptance criteria**

- **Given** M with effective inventory posting configuration, **When** four pieces are discarded, **Then** HTTP `200` leaves 20.000, debits waste expense 1.000 KWD, credits Inventory 1.000 KWD and creates no cash movement.
- **Given** the same fixture with sales auto-posting disabled, **When** standalone disposal is posted, **Then** HTTP `200` leaves 20.000 and recognises the same 1.000 KWD loss once.
- **Given** an accounting failure, **When** the operation reaches its expense posting, **Then** HTTP `500 GL_POSTING_FAILED` preserves 24.000 and commits 0.000 KWD.

**FR-035 — Return-to-waste accounting**

The accounting result MUST preserve the existing financial return and classify the discarded inventory cost as waste exactly once.

When ordinary sale/refund GL posting applies, the linked return reverses original COGS for the returned share. The immediate disposal removes that restored inventory at the same historical cost.

When ordinary sale/refund auto-posting is disabled, the system MUST preserve the existing financial posting policy. The return-related ordinary cost legs are suppressed together and the waste record retains its measured loss for reporting. Required 025 rounding entries remain independent.

**Acceptance criteria**

- **Given** R with ordinary auto-posting enabled, **When** two pieces are returned as waste, **Then** HTTP `200` refunds 0.700 KWD, restores Inventory 0.500 KWD against COGS, then expenses 0.500 KWD against Inventory. Net Inventory change is 0.000 KWD, physical stock remains 20.000 and net COGS decreases by 0.500 KWD.
- **Given** R with ordinary auto-posting disabled, **When** two pieces are returned as waste, **Then** HTTP `200` preserves the 0.700 KWD commercial refund, leaves 20.000 pieces, stores 0.500 KWD waste cost and produces zero ordinary return/disposal GL cost legs. Reporting distinguishes measured loss from posted expense.
- **Given** the second required accounting leg fails, **When** committing the return, **Then** HTTP `500 GL_POSTING_FAILED` preserves 20.000, zero refund and zero new loss.

**FR-036 — Dedicated stock rounding differences**

Only station 6.2 MUST calculate and post movement valuation differences under 025 FR-080–082.

For each movement use its authoritative magnitude `A`, rounded-base extension `V` and physical sign `s`.

```text
D = s × (V − A)
```

| Difference | Debit | Credit |
|---|---|---|
| `D > 0` | Inventory | `5910 Stock rounding differences` |
| `D < 0` | `5910 Stock rounding differences` | Inventory |
| `D = 0` | No rounding voucher | No rounding voucher |

A non-zero pair requires `defaultStockRoundingDifferencesAccountId` and the distinct eligible `defaultStockAccountId`.

No fallback to `5900`, `5500`, COGS, the waste expense account, an account-number lookup or another account is permitted.

**Acceptance criteria**

- **Given** C, **When** all 24 pieces are discarded, **Then** HTTP `200` leaves zero stock, recognises 10.000 KWD ordinary waste expense, debits `5910` by 0.008 KWD and credits Inventory by 10.008 KWD in total.
- **Given** C and a valid `5900` but unavailable `5910` mapping, **When** the same disposal is submitted, **Then** HTTP `409 STOCK_ROUNDING_ACCOUNT_UNAVAILABLE` preserves 24.000 and commits 0.000 KWD.
- **Given** 24 pieces at exact cost 6.000 KWD with zero rounding difference, **When** disposed of, **Then** HTTP `200` leaves zero, recognises 6.000 KWD ordinary loss and creates no rounding rows.

**FR-037 — Rounding on paired returns and corrections**

The 025 compensation contract MUST preserve the original allocated `A`, `V`, difference and relevant original account identities.

A paired waste return MUST post each required movement-level pair independently. Opposite differences cannot be omitted through document-level netting.

**Acceptance criteria**

- **Given** an original 24-piece issue at exact cost 10.000 KWD with an issue rounding debit of 0.008 KWD, **When** all 24 are returned as waste for their original commercial entitlement, **Then** HTTP `200` restores and disposes of 24, leaves final stock unchanged, credits `5910` by 0.008 KWD on the return and debits it by 0.008 KWD on disposal. Ordinary waste cost is 10.000 KWD.
- **Given** the original standalone carton disposal, **When** reversed, **Then** HTTP `200` restores 24.000 pieces, reverses 10.000 KWD waste expense and credits the original rounding account 0.008 KWD.
- **Given** a required original rounding account is unavailable, **When** compensation is attempted, **Then** HTTP `409 STOCK_ROUNDING_ACCOUNT_UNAVAILABLE` preserves the original quantity and financial evidence.

**FR-038 — Financial integrity**

The system MUST use an eligible accounting period, company currency and authorised posting accounts. It MUST prevent duplicate posting, partial vouchers and discrepancies between waste cost, commercial cost and accounting evidence.

**Acceptance criteria**

- **Given** an open accounting period and a 0.750 KWD disposal, **When** posting succeeds, **Then** HTTP `200` records equal debit and credit totals, leaves 21.000 pieces and has one traceable ordinary loss.
- **Given** no eligible posting period, **When** the disposal is submitted, **Then** HTTP `409 WASTE_POSTING_PERIOD_UNAVAILABLE` preserves 24.000 and commits 0.000 KWD.
- **Given** an attempt to substitute another tenant's expense account, **When** submitted, **Then** HTTP `400 VALIDATION_FAILED` preserves 24.000 and commits 0.000 KWD without disclosing the account.

#### F. Corrections and restaurant withdrawals

**FR-039 — Append-only waste correction**

Committed waste evidence MUST remain immutable. A permitted correction creates linked compensating stock, batch, serial and accounting evidence.

[NEEDS CLARIFICATION] Q2 determines the supported correction scope.

The recommended policy supports full reversal of an incorrect standalone entry followed by a separate corrected entry.

**Acceptance criteria**

- **Given** three discarded pieces at 0.750 KWD and stock 21.000, **When** an eligible full reversal is submitted with a reason, **Then** HTTP `200` restores 24.000, reverses 0.750 KWD and retains both records.
- **Given** the same original entry, **When** an unsupported partial reversal of one piece is submitted, **Then** HTTP `400 WASTE_PARTIAL_REVERSAL_UNSUPPORTED` preserves 21.000 and the original 0.750 KWD expense under the recommended policy.
- **Given** a posted entry, **When** a user attempts to overwrite its quantity or cost, **Then** HTTP `409 WASTE_IMMUTABLE` preserves the original quantity and amount.

**FR-040 — Historical compensation**

Correction MUST use original evidence and account identities, preserve batch identity and current availability restrictions, and refuse unsupported stock restoration.

**Acceptance criteria**

- **Given** a reversed 0.250 kg flour loss originally costing 0.300 KWD and a new rate of 2.000 KWD/kg, **When** its correction is posted from 9.750 kg, **Then** HTTP `200` restores 10.000 kg and reverses exactly 0.300 KWD.
- **Given** a scrapped device costing 25.000 KWD with conflicting subsequent ownership evidence, **When** correction is attempted, **Then** HTTP `409 WASTE_REVERSAL_CONFLICT` preserves zero devices and the original 25.000 KWD loss.
- **Given** a legacy log-only entry of 0.120 KWD with 10.000 kg current stock, **When** physical reversal is requested, **Then** HTTP `409 WASTE_LEGACY_NOT_POSTED` preserves 10.000 kg and commits 0.000 KWD.

**FR-041 — Source-controlled corrections**

Corrections of return-linked and kitchen-linked waste MUST preserve their parent document's financial and physical integrity.

A standalone reversal cannot release a customer's return entitlement, recreate an invoice or alter settled kitchen quantities.

**Acceptance criteria**

- **Given** a two-piece return-to-waste with 0.700 KWD refund and 0.500 KWD loss, **When** a standalone reversal is submitted, **Then** HTTP `409 WASTE_SOURCE_CONTROLLED` preserves 20.000 pieces and both financial amounts.
- **Given** a linked kitchen loss of 0.600 KWD and 9.500 kg stock, **When** a user attempts to delete its waste record independently, **Then** HTTP `409 WASTE_SOURCE_CONTROLLED` preserves 9.500 kg and the original expense.

**FR-042 — Kitchen withdrawal classification**

The system MUST distinguish an order withdrawal from actual discarded inventory.

[NEEDS CLARIFICATION] Q3 determines the treatment of items withdrawn after kitchen submission.

The recommended policy requires an explicit prepared-and-discarded decision on eligible sent-item withdrawals.

**Acceptance criteria**

- **Given** K was sent but preparation never started, **When** withdrawal is confirmed without disposal, **Then** HTTP `200` retains the 3.000 KWD withdrawal evidence, leaves 10.000 kg and records 0.000 KWD waste.
- **Given** K was prepared and discarded, **When** confirmed with a valid reason and no previous ingredient deduction, **Then** HTTP `200` leaves 9.500 kg and recognises 0.600 KWD waste.
- **Given** an eligible sent withdrawal requiring a decision, **When** no classification is supplied, **Then** HTTP `400 KITCHEN_WASTE_DECISION_REQUIRED` preserves the order, 10.000 kg and 0.000 KWD waste under the recommended policy.

**FR-043 — Exactly-once restaurant consumption**

Kitchen waste, ordinary restaurant settlement, split settlement, reopen, invoice void and reissue MUST share effective consumption evidence.

A waste movement MUST NOT cause the existing order-level deduction guard to skip unrelated remaining ingredients. Previously consumed shares MUST NOT be deducted again.

**Acceptance criteria**

- **Given** two meals each requiring 0.500 kg and 10.000 kg initial stock, **When** one prepared meal is discarded and the remaining meal is settled, **Then** HTTP `200` on both operations leaves 9.000 kg, recognises 0.600 KWD waste and 0.600 KWD ordinary consumption.
- **Given** K already consumed 0.500 kg, **When** its eligible cost is reclassified as waste, **Then** HTTP `200` leaves 9.500 kg, recognises 0.600 KWD waste and creates zero additional physical movements.
- **Given** that corrected order is reopened and settled again without further ingredient demand, **When** completed, **Then** HTTP `200` leaves 9.500 kg and the cumulative waste remains 0.600 KWD.

**FR-044 — Kitchen withdrawal evidence and failure**

The kitchen withdrawal and any required new disposal MUST succeed or fail together. Existing kitchen retraction notices, acknowledgements and shift withdrawal statistics remain valid.

**Acceptance criteria**

- **Given** K with an eligible withdrawal and available ingredients, **When** a prepared disposal succeeds, **Then** HTTP `200` links the relevant order line, kitchen allocation, correction identity, withdrawal value of 3.000 KWD and waste cost of 0.600 KWD, leaving 9.500 kg.
- **Given** the required disposal fails after preparing withdrawal evidence, **When** posting ends, **Then** HTTP `500 STOCK_POSTING_FAILED` preserves the kitchen allocation, order state, 10.000 kg and 0.000 KWD loss.
- **Given** an already committed withdrawal, **When** its kitchen acknowledgement is repeated, **Then** the supported successful acknowledgement adds 0.000 kg deduction and 0.000 KWD expense.

#### G. Isolation, reliability and reporting

**FR-045 — Tenant isolation and reference validation**

Every waste record and dependent relationship MUST belong to the active tenant. All reads and writes require tenant context, explicit tenant filters, applicable branch filters and database-enforced tenant relationships.

**Acceptance criteria**

- **Given** T1 and T2 each have 24.000 pieces, **When** T1 supplies T2's item in a waste request, **Then** HTTP `404 ITEM_NOT_FOUND` preserves both balances and commits 0.000 KWD.
- **Given** T1 supplies T2's warehouse, **When** submitted, **Then** HTTP `404 WAREHOUSE_NOT_FOUND` preserves both balances and commits 0.000 KWD.
- **Given** a foreign customer-return source line, **When** previewed or submitted through the unit-aware return workflow, **Then** HTTP `400 UOM_REFERENCE_INVALID` exposes no foreign amount or quantity.

**FR-046 — Permissions and branch access**

The system MUST enforce current effective permissions on preview, posting, correction, reporting, export and replay.

Preserve `manageItems` for manual waste and `processReturns` for customer returns. The recommended initial policy additionally requires inventory disposal authority for return-to-waste and kitchen disposal.

Existing company-only access restrictions remain until a complete branch-scoped replacement is established. Historical rows lacking a warehouse remain company-only.

**Acceptance criteria**

- **Given** an unauthenticated user, **When** attempting a three-piece disposal, **Then** HTTP `401 UNAUTHORIZED` preserves 24.000 and commits 0.000 KWD.
- **Given** a user lacking `manageItems`, **When** manual disposal is attempted, **Then** HTTP `403 FORBIDDEN` preserves 24.000 and commits 0.000 KWD.
- **Given** a cashier permitted to process returns but lacking disposal authority, **When** two pieces are returned as waste, **Then** HTTP `403 FORBIDDEN` preserves 20.000 and commits no refund or loss. Ordinary eligible restocking remains available.
- **Given** an explicitly selected inaccessible branch, **When** a waste operation is requested, **Then** HTTP `403 BRANCH_OUT_OF_SCOPE` commits nothing.

**FR-047 — Cross-branch customer returns**

Preserve original sale access, destination branch attribution, required origin-register assignment and existing split restrictions.

Physical waste MUST remain traceable to the actual authorised destination warehouse and originating return entitlement.

**Acceptance criteria**

- **Given** a permitted cross-branch return with A holding 20.000 and B holding 12.000 pieces, **When** two original pieces are returned as waste at B, **Then** HTTP `200` leaves A at 20.000 and B at 12.000, records a 0.700 KWD refund and 0.500 KWD loss at the authorised destination, and retains origin traceability.
- **Given** the required origin register assignment is absent, **When** submitted, **Then** HTTP `403 RETURN_ORIGIN_NOT_ASSIGNED` preserves both stock balances and commits 0.000 KWD.
- **Given** an incompatible split-origin branch, **When** submitted, **Then** HTTP `409 SPLIT_RETURN_BRANCH` commits nothing.

**FR-048 — Idempotency and replay**

Every new standalone waste and waste reversal command MUST carry a stable operation identity. Preserve the existing customer-return idempotency and authorisation contract.

The accepted request fingerprint MUST include disposition, warehouse, original line, entered quantity, unit, physical selections, reason and applicable refund terms.

**Acceptance criteria**

- **Given** an accepted three-piece disposal costing 0.750 KWD, **When** the same operation is replayed, **Then** HTTP `200` returns the stored result, leaves 21.000 and retains one 0.750 KWD loss.
- **Given** a generic 025 posting identity reused with four pieces, **When** submitted, **Then** HTTP `409 IDEMPOTENCY_CONFLICT` preserves 21.000 and the original 0.750 KWD.
- **Given** an existing HTTP idempotency key reused with a changed return disposition, **When** submitted through the existing request-key boundary, **Then** HTTP `422 IDEMPOTENCY_CONFLICT` preserves the original refund and stock.
- **Given** an authorised return replay whose user subsequently lost origin access, **When** requested, **Then** HTTP `403 RETURN_REPLAY_FORBIDDEN` discloses no stored outcome and adds 0.000 KWD.
- **Given** a new manual waste request without a valid required key, **When** submitted, **Then** HTTP `400 INVALID_IDEMPOTENCY_KEY` preserves 24.000 and commits 0.000 KWD.

**FR-049 — Transactional rollback and publication**

Stock, warehouse, batch, serial, waste, return, payment, customer, commission, loyalty, audit and accounting effects MUST share the applicable tenant transaction.

External success notifications and realtime invalidations MUST occur only after commit.

**Acceptance criteria**

- **Given** R, **When** the required waste posting fails after preparing a 0.700 KWD refund, **Then** HTTP `500 STOCK_POSTING_FAILED` preserves 20.000, original entitlement of 1.400 KWD and zero new financial or broadcast effects.
- **Given** M, **When** storage quota prevents posting, **Then** HTTP `402 STORAGE_LIMIT` preserves 24.000 and commits 0.000 KWD.
- **Given** a successful manual two-piece disposal, **When** connected authorised clients refresh after commit, **Then** HTTP `200` history shows 22.000 and 0.500 KWD once.

**FR-050 — Historical compatibility and cutover**

Existing `waste_log` entries MUST remain readable as legacy log-only evidence. Migration MUST NOT automatically deduct their recorded quantities, reconstruct invented locations or create historical GL expense.

**Acceptance criteria**

- **Given** F and an existing 100 g legacy record costing 0.120 KWD, **When** the migration completes twice and history is requested, **Then** HTTP `200` preserves 10.000 kg, one legacy entry, 0.120 KWD historical recorded cost and 0.000 KWD new posted expense.
- **Given** an ambiguous historical unit label or missing warehouse, **When** its history is read, **Then** HTTP `200` identifies the legacy uncertainty and leaves all stock and GL untouched.
- **Given** an old client attempts a new unlocated log-only submission after cutover, **When** processed, **Then** HTTP `400 WAREHOUSE_REQUIRED` preserves 10.000 kg and commits 0.000 KWD.

**FR-051 — Waste history and summary**

History MUST expose authorised waste source, entered and base quantities, location, reason, original cost, actor, timestamp, posting state, correction relationship and linked movement evidence.

Summary totals MUST use tenant-local day and week boundaries and distinguish recorded legacy cost, gross posted waste, reversals and net waste.

**Acceptance criteria**

- **Given** two posted losses of 0.750 and 0.500 KWD and one reversal of 0.750 KWD, **When** the summary is requested, **Then** HTTP `200` reports gross 1.250 KWD, reversal 0.750 KWD and net 0.500 KWD, without changing stock.
- **Given** a 0.120 KWD disposal at 23:59 Kuwait time followed by 0.300 KWD at 00:01, **When** the second local day is selected, **Then** HTTP `200` reports 0.300 KWD for that day and preserves the final stock.
- **Given** a branch-scoped user requesting company-only legacy history, **When** accessed, **Then** HTTP `403 COMPANY_SCOPE_REQUIRED` discloses no historical cost or quantity.

**FR-052 — Waste Analysis classification**

Waste Analysis MUST use explicit waste relationships and immutable measured cost.

Exclude unrelated count shortages, transfer losses, generic adjustments, opening balances, internal reclassifications without a new waste event and ordinary recipe consumption.

**Acceptance criteria**

- **Given** 0.750 KWD posted waste, 1.000 KWD count shortage and 0.500 KWD transfer loss, **When** Waste Analysis is opened, **Then** HTTP `200` reports 0.750 KWD waste, one waste event and zero additional stock changes.
- **Given** the wasted item's current cost later doubles, **When** the same historical period is requested, **Then** HTTP `200` still reports 0.750 KWD.
- **Given** one kilogram and three individual pieces discarded, **When** results are aggregated, **Then** HTTP `200` shows separate quantity totals by compatible base unit and an exact combined monetary total.

**FR-053 — Financial and operational reader consistency**

Sales, customer, tender, loyalty, commission, shift, margin, stock and batch readers MUST retain the original signed financial return effect and distinguish the separate waste loss.

The same customer refund or inventory loss MUST NOT be counted twice.

**Acceptance criteria**

- **Given** R with two pieces returned as waste, **When** authorised financial and operational reports are opened, **Then** HTTP `200` shows a 0.700 KWD refund, 0.700 KWD remaining net sales, 0.500 KWD remaining ordinary COGS, 0.500 KWD waste expense and 20.000 physical stock.
- **Given** a meal withdrawal valued at 3.000 KWD with ingredients costing 0.600 KWD, **When** shift and waste reports are compared, **Then** HTTP `200` retains 3.000 KWD withdrawal value and 0.600 KWD waste cost without a 3.600 KWD expense.

**FR-054 — Export and import boundaries**

Waste export MUST retain original entered quantity, unit, structured base quantity, authorised warehouse and branch, source, reason, historical monetary amount, accounting state, status, movement and correction identities.

Preserve the existing non-importable classification for waste and refunds. Export must not duplicate a refund amount for each waste allocation.

**Acceptance criteria**

- **Given** a 0.100 kg disposal entered as 100 g costing 0.120 KWD with 9.900 kg left, **When** exported, **Then** HTTP `200` preserves both quantities, the exact cost and location without changing stock.
- **Given** one 0.700 KWD refund with two waste allocations, **When** refund records are exported, **Then** HTTP `200` reports 0.700 KWD financial refund in total and unchanged physical stock.
- **Given** a direct waste-history import, **When** submitted, **Then** HTTP `400 IMPORT_ENTITY_NOT_SUPPORTED` preserves 9.900 kg and commits 0.000 KWD.

**FR-055 — Reconciliation and audit**

The system MUST detect missing, duplicated or inconsistent waste movements, batch allocations, serial evidence, original costs, refund links, reversal links and required accounting postings.

Audit is read-only and has zero tolerance for physical or minor-unit discrepancies.

**Acceptance criteria**

- **Given** a valid 0.750 KWD disposal leaving 21.000 pieces, **When** audit runs, **Then** HTTP `200` reports no discrepancy and preserves 21.000 and 0.750 KWD.
- **Given** an isolated corrupted fixture with a missing three-piece movement, **When** audit runs, **Then** HTTP `200` reports the waste and source identity, missing 3.000 quantity and 0.750 KWD expected cost without repairing stock.
- **Given** an isolated 0.001 KWD accounting discrepancy, **When** audit runs, **Then** HTTP `200` reports the exact discrepancy without altering financial evidence.

**FR-056 — Historical protection and tenant erasure**

Normal application users MUST be unable to delete or overwrite committed waste, movements and linked financial history.

Existing privileged tenant-erasure procedures must remove dependent evidence in the correct order without affecting other tenants.

**Acceptance criteria**

- **Given** a warehouse with zero remaining stock and a historical 6.000 KWD waste movement, **When** a normal deletion is attempted, **Then** HTTP `409 RESOURCE_HAS_HISTORY` retains the warehouse and historical evidence.
- **Given** an authorised isolated tenant-erasure test with T1 holding 24.000 pieces and T2 holding 12.000 pieces worth 3.000 KWD, **When** T1 is erased through the established privileged flow, **Then** T2 remains at 12.000 and 3.000 KWD with no missing relationships.

**FR-057 — Arabic-first responsive experience**

All touched waste, return, inventory and report screens MUST support Arabic RTL and English LTR, Latin digits, tenant currency precision and tenant-local dates.

Follow project `ui-sdk` migration rules for touched components and preserve existing compatible public interfaces.

**Acceptance criteria**

- **Given** F, **When** 100 g is previewed and posted at viewport widths 390, 820, 1024 and 1440 px in both directions, **Then** HTTP `200` shows 0.100 kg, 9.900 kg and 0.120 KWD without horizontal page scrolling.
- **Given** a waste history table at 390 px, **When** opened, **Then** HTTP `200` retains every column inside its horizontally scrollable container with touch targets of at least 44 px.
- **Given** an insufficient-stock refusal, **When** either language is selected, **Then** HTTP `400 INSUFFICIENT_STOCK` presents a translated actionable message and preserves the entered data, stock and 0.000 KWD new expense.

**FR-058 — Concurrency and stale-state protection**

Competing operations MUST serialize through the shared source and inventory lock order. No successful request may rely exclusively on an earlier preview.

**Acceptance criteria**

- **Given** five free pieces at 0.250 KWD, **When** two independent users each discard four simultaneously, **Then** one HTTP `200` leaves 1.000 and recognises 1.000 KWD. The other receives `400 INSUFFICIENT_STOCK`.
- **Given** R, **When** two users each attempt to return three pieces from the same original four, **Then** one HTTP `200` refunds 1.050 KWD and the other receives `400 RETURN_ITEM_OVER_QUANTITY`.
- **Given** a waste reversal and two identical submission attempts, **When** they race, **Then** only one effective compensation restores 24.000 and reverses 0.750 KWD.

**FR-059 — Lock failure contract**

Preserve the 025 and 026 transaction failure semantics and existing supported whole-transaction retry rules.

**Acceptance criteria**

- **Given** M and an exhausted lock wait producing `55P03`, **When** waste posting ends, **Then** HTTP `503 STOCK_LOCK_TIMEOUT` preserves 24.000 and commits 0.000 KWD.
- **Given** exhausted retries after `40P01` or `40001`, **When** the request ends, **Then** HTTP `409 STOCK_CONCURRENCY_CONFLICT` preserves the original quantity, document state and 0.000 KWD additional effect.

**FR-060 — Complete integration coverage**

The integrated station MUST inventory every runtime writer and consumer of waste, physical return, refund, kitchen withdrawal and resulting stock movements.

The current-state inventory in this specification is the minimum baseline. Recheck it against the integrated implementations of 018, 025 and 026 before accepting the station.

**Acceptance criteria**

- **Given** the integrated repository, **When** all writing paths are exercised with M, **Then** every accepted three-piece physical loss leaves 21.000 and recognises the applicable 0.750 KWD once through the existing stock posting contract.
- **Given** all identified history and export readers, **When** they are exercised against the same operation, **Then** authorised HTTP `200` results reconcile with 21.000 and 0.750 KWD, and unauthorised requests return the applicable `403` or `404` without data leakage.
- **Given** a runtime path capable of inserting an unposted new physical waste row, **When** integration verification runs, **Then** the station fails acceptance until that path is closed.

### GL Posting Contract

#### Ordinary physical waste

For 3.000 pieces at 0.250 KWD each.

| Account | Debit KWD | Credit KWD |
|---|---:|---:|
| Approved Waste Expense | 0.750 | 0.000 |
| Inventory / Stock | 0.000 | 0.750 |
| **Total** | **0.750** | **0.750** |

Physical stock decreases from 24.000 to 21.000.

#### Customer return to stock

For two pieces originally sold for 0.700 KWD at a cost of 0.500 KWD.

The existing refund process handles the original income, applicable tax, discount, tender and customer effects.

The ordinary cost-side reversal is:

| Account | Debit KWD | Credit KWD |
|---|---:|---:|
| Inventory / Stock | 0.500 | 0.000 |
| Cost of Goods Sold | 0.000 | 0.500 |

Physical stock increases from 20.000 to 22.000.

#### Customer return to waste

The same financial refund and original cost reversal apply when ordinary GL posting is enabled. The linked immediate disposal adds:

| Account | Debit KWD | Credit KWD |
|---|---:|---:|
| Approved Waste Expense | 0.500 | 0.000 |
| Inventory / Stock | 0.000 | 0.500 |

Combined cost-side effect:

| Account | Net debit KWD | Net credit KWD |
|---|---:|---:|
| Approved Waste Expense | 0.500 | 0.000 |
| Cost of Goods Sold | 0.000 | 0.500 |
| Inventory / Stock | 0.000 | 0.000 |

Final physical stock remains 20.000. The customer receives 0.700 KWD.

#### Standalone waste with valuation rounding

For 24 pieces costing exactly 10.000 KWD and displaying 0.417 KWD per piece.

| Account | Debit KWD | Credit KWD |
|---|---:|---:|
| Approved Waste Expense | 10.000 | 0.000 |
| Inventory / Stock — ordinary posting | 0.000 | 10.000 |
| `5910 Stock rounding differences` | 0.008 | 0.000 |
| Inventory / Stock — rounding | 0.000 | 0.008 |
| **Total** | **10.008** | **10.008** |

The waste report records 10.000 KWD ordinary measured loss. The separate 0.008 KWD rounding difference remains traceable to its stock movement.

No waste amount may be recalculated as 10.008 KWD merely because that is the rounded display-rate extension.

#### Reclassification of previously consumed kitchen ingredients

When the original ingredient cost was already recognised in COGS and the owner-selected workflow confirms disposal:

| Account | Debit KWD | Credit KWD |
|---|---:|---:|
| Approved Waste Expense | 0.600 | 0.000 |
| Original recognised consumption expense | 0.000 | 0.600 |

Physical stock change is 0.000 kg. No additional rounding pair is created without a physical movement.

A recorded original consumption account and amount are required. The system must preserve existing financial posting policy where the original cost was never posted to GL.

#### Reversal rules

- Reverse the actual original recognised amount and applicable original accounts.
- Preserve original 025 compensation arithmetic for non-zero differences.
- Revalidate original posting accounts and eligible accounting period.
- Preserve the original document date and use the authorised correction date.
- Never use today's replacement cost to reverse a historical loss.
- Never introduce a rounding fallback.

### Lock Order

Station 6.4 MUST extend the existing global order in `docs/pospay/LOCK_ORDER.md`, including the refinements in 018, 025 and 026.

Every operation must discover its complete affected source, inventory, batch, serial and accounting set before the first tracked mutation.

| Order | Resource | Station 6.4 requirement |
|---:|---|---|
| Precondition | Existing replay, device and operation guards | Preserve supported idempotency ordering and reauthorise stored outcomes. |
| 1 | `pos_opening_entries` | Lock applicable cash or kitchen shift before affected business rows. |
| 2 | POS branch-bills advisory locks | Acquire all applicable branch keys in ascending identifier order. |
| 3 | Salon service-deposit advisory locks | Preserve existing appointment ordering where applicable. |
| 4 | Source documents | Follow 018 ordering for holds, layaways, restaurant orders, split parts, sales orders, estimates, purchasing sources and recipes. Lock relevant kitchen allocations and withdrawal sources with their restaurant ancestry. |
| 5 | `work_orders` and parts | Preserve work-order precedence, including implicit return foreign-key parents. |
| 6 | `sales`, original lines, active returns and commercial allocations | Original invoice before return or compensation. Lock related purchases only where independently required. |
| 6a | Existing waste source and correction evidence | Lock standalone disposal sources or existing linked evidence in ascending identity order after required commercial parents and before users. No late parent acquisition. |
| 7 | `users` | Actor, staff, original performers and required approval identities. |
| 8 | `customers`, suppliers and applicable scoped foreign-key parents | Preserve existing customer and reference ordering. |
| 9 | `gift_cards` | Preserve financial return ordering. |
| 10 | Document-number counter advisory locks | Existing series ordering, including `RTN` when issuing a return. |
| 10a | Namespace keys | Sorted tenant keys protecting missing inventory identities under 018 and 026. |
| 11a | `items` | All affected products and ingredients in ascending item ID order. Strongest required mode first. |
| 11b | `units_of_measure`, then `item_units` | Sorted unit identities and mappings. |
| 11c | Stock-key advisory locks, then `warehouse_stock` | Acquire every affected item and warehouse key, including absent rows, before locking existing warehouse balances. |
| 11c.1 | Batch tracking state, positions and independent allocation evidence | Follow 026 canonical position ordering. Recheck original and competing allocation shares under protection. |
| 11d | Serial rows, serial movements and cost history | Follow the established 018 and 026 ordering. |
| 12 | `tenant_usage` | Defer tracked inserts and deletes, including implicit storage triggers, until the entire inventory lock set is protected. |
| 13 | Accounting settings, fiscal years and `chart_of_accounts` | Acquire the union of ordinary sale, refund, waste, reversal, consumption reclassification and dedicated rounding account requirements. |
| Commit | Publication | Publish authorised waste, item, stock, batch, sale, refund and restaurant changes after successful commit. |

#### Locking rules

1. Acquire the strongest required lock mode the first time a resource is locked.
2. Lock headers before their child lines and sort identifiers within each group.
3. Include all affected warehouses, ingredients, reservations, missing stock keys and linked compensations.
4. Preserve the existing `work_orders` before `sales` rule for customer returns.
5. Lock batch positions in canonical order. Apply FEFO and physical selection after locking.
6. Re-evaluate expiry using the tenant-local civil date after waiting.
7. Recheck available quantities, source ownership, historical cost evidence, permissions and document eligibility under protection.
8. Abort and rediscover the complete transaction if source membership or the required lock set changes.
9. Never acquire an earlier lock after entering a later stage.
10. Never insert a tracked waste or return record before protecting every applicable stock key.
11. Never hold a GL account lock while discovering additional stock rows.
12. Preserve the existing whole-transaction retry contract.
13. Do not use `SKIP LOCKED` to select substitute inventory for a required disposal.

#### Required concurrency scenarios

| Race | Required result |
|---|---|
| Waste versus sale | No overselling or double deduction. The surviving operation observes the committed available balance. |
| Waste versus waste | One effective allocation per available physical unit. |
| Waste versus stock count | Preserve 025 stale-count detection and exact physical history. |
| Waste versus transfer reservation | Preserve the competing transfer entitlement. |
| Waste versus quarantine | Revalidate the protected lot's availability and permitted disposal operation. |
| Waste versus expiry midnight | Re-evaluate tenant-local classification after waiting. |
| Customer waste return versus normal return | Combined claims cannot exceed the original quantity, cost or tender allowance. |
| Customer waste return versus sale void | Only a permitted source transition succeeds. |
| Waste correction versus correction | At most one effective reversal for the supported original share. |
| Kitchen withdrawal versus settlement | No duplicate ingredient consumption or skipped remaining consumption. |
| Two multi-ingredient disposals in opposite item order | Deterministic locking with no unresolved deadlock or partial transaction. |
| Waste posting versus accounting settings change | One consistent validated account plan or complete refusal. |

### Stable refusal contract

The following codes define the required behaviour for station-specific cases and inherited integration boundaries.

| HTTP | Stable code | Condition |
|---:|---|---|
| 400 | `WASTE_REASON_REQUIRED` | Missing or blank disposal reason |
| 400 | `WASTE_PARTIAL_REVERSAL_UNSUPPORTED` | Partial correction under the recommended full-reversal policy |
| 400 | `RETURN_DISPOSITION_INVALID` | Unsupported or incompatible disposition |
| 400 | `RETURN_WASTE_NOT_APPLICABLE` | No eligible physical return effect |
| 400 | `KITCHEN_WASTE_DECISION_REQUIRED` | Required kitchen classification omitted under the recommended policy |
| 400 | `INVALID_IDEMPOTENCY_KEY` | Missing or invalid required operation identity |
| 400 | `VALIDATION_FAILED` | Invalid request or unsupported related reference |
| 400 | `WAREHOUSE_REQUIRED` | Missing physical location |
| 400 | `SERVICE_ITEM` | Manual physical disposal of a service |
| 400 | `STOCK_TRACKING_DISABLED` | Manual disposal of an untracked product |
| 400 | `INVALID_STOCK_QUANTITY` | Invalid physical movement direction or magnitude |
| 400 | `STOCK_QUANTITY_PRECISION` | Invalid direct physical precision |
| 400 | `STOCK_QUANTITY_OVERFLOW` | Physical quantity outside the supported range |
| 400 | `STOCK_LEDGER_FIELDS_READ_ONLY` | Client-supplied authoritative ledger fields |
| 400 | `INSUFFICIENT_STOCK` | Insufficient available quantity without applicable authority |
| 400 | `STOCK_UNIT_CONVERSION_UNAVAILABLE` | Required physical conversion unavailable |
| 400 | `UOM_REFERENCE_INVALID` | Invalid, foreign or inaccessible unit-aware reference |
| 400 | `UOM_UNIT_REQUIRED` | Missing required structured mapping |
| 400 | `UOM_UNIT_INACTIVE` | Inactive mapping used for a new operation |
| 400 | `UOM_CONTEXT_NOT_ALLOWED` | Mapping unavailable for the requested context |
| 400 | `UOM_INCOMPATIBLE_UNIT` | Incompatible unit relationship |
| 400 | `UOM_QTY_INVALID` | Invalid entered magnitude |
| 400 | `UOM_QTY_INCREMENT` | Quantity violates its configured step |
| 400 | `UOM_QTY_NOT_REPRESENTABLE` | Inexact final physical quantity |
| 400 | `UOM_QTY_NOT_DIVISIBLE` | Fractional indivisible inventory |
| 400 | `UOM_QTY_OVERFLOW` | Converted quantity outside the supported range |
| 400 | `UOM_FACTOR_MISMATCH` | Supplied factor differs from the authoritative factor |
| 400 | `UOM_BASE_QTY_MISMATCH` | Supplied equivalent differs from the authoritative quantity |
| 400 | `UOM_TOTAL_MISMATCH` | Submitted financial total differs from the calculated entitlement |
| 400 | `UOM_SNAPSHOT_INVALID` | Required structured historical evidence is incomplete |
| 400 | `UOM_ORIGINAL_LINE_REQUIRED` | Missing original commercial line |
| 400 | `RETURN_LINE_NOT_IN_SALE` | Source line belongs to another accessible invoice |
| 400 | `RETURN_ITEM_OVER_QUANTITY` | Combined return exceeds the remaining original quantity |
| 400 | `RETURN_ITEM_ALREADY_RETURNED` | Original line exhausted |
| 400 | `SALE_FULLY_RETURNED` | Original invoice exhausted |
| 400 | `RETURN_CANNOT_BE_VOIDED` | Direct customer-return void |
| 400 | `RETURN_SERIAL_ALREADY_RETURNED` | Serial already compensated |
| 400 | `REFUND_SPLIT_OVER_CAP` | Refund exceeds the selected tender's remaining allowance |
| 400 | `OPEN_SHIFT_REQUIRED` | Required open cash shift unavailable |
| 400 | `BATCH_REFERENCE_INVALID` | Invalid or inaccessible batch |
| 400 | `BATCH_SOURCE_MISMATCH` | Allocation belongs to another accessible source |
| 400 | `BATCH_QUANTITY_MISMATCH` | Allocation sum differs from the parent quantity |
| 400 | `BATCH_INSUFFICIENT_STOCK` | Selected lot lacks the requested free quantity |
| 400 | `BATCH_RETURN_SELECTION_REQUIRED` | Original batch identification required |
| 400 | `BATCH_RETURN_OVER_QUANTITY` | Original batch return entitlement exceeded |
| 400 | `BATCH_RESERVED_IDENTITY` | Direct selection of a system-controlled position |
| 400 | `BATCH_SERIAL_MISMATCH` | Serial and batch disagree |
| 400 | `UOM_SERIAL_COUNT_MISMATCH` | Serial count differs from the physical entitlement |
| 400 | `UOM_SERIAL_INVALID` | Invalid return serial |
| 400 | `SERIAL_MISMATCH` | Invalid physical serial assignment |
| 400 | `IMPORT_ENTITY_NOT_SUPPORTED` | Direct waste-history import |
| 401 | `UNAUTHORIZED` | Missing authenticated company session |
| 402 | `STORAGE_LIMIT` | Applicable storage quota exhausted |
| 403 | `FORBIDDEN` | Required effective operation permission missing |
| 403 | `UOM_PERMISSION_DENIED` | Protected unit-aware operation permission missing |
| 403 | `BRANCH_OUT_OF_SCOPE` | Explicit branch outside the user's scope |
| 403 | `COMPANY_SCOPE_REQUIRED` | Company-only history or operation requested without company scope |
| 403 | `RETURN_ORIGIN_NOT_ASSIGNED` | Required origin register assignment missing |
| 403 | `RETURN_REPLAY_FORBIDDEN` | Stored return outcome no longer accessible |
| 404 | `ROW_NOT_FOUND` | Missing or inaccessible requested document |
| 404 | `ITEM_NOT_FOUND` | Missing or inaccessible requested item |
| 404 | `WAREHOUSE_NOT_FOUND` | Missing or inaccessible requested warehouse |
| 409 | `WASTE_ACCOUNT_UNAVAILABLE` | Required approved waste expense mapping unavailable |
| 409 | `WASTE_POSTING_PERIOD_UNAVAILABLE` | No eligible posting period |
| 409 | `WASTE_ALREADY_REVERSED` | Original loss already compensated |
| 409 | `WASTE_IMMUTABLE` | Attempted mutation of committed evidence |
| 409 | `WASTE_SOURCE_CONTROLLED` | Independent correction prohibited by parent ownership |
| 409 | `WASTE_LEGACY_NOT_POSTED` | Physical compensation requested against historical log-only evidence |
| 409 | `WASTE_REVERSAL_CONFLICT` | Inconsistent restoration entitlement or ownership |
| 409 | `STOCK_LEDGER_INCONSISTENT` | Ledger or required valuation evidence inconsistent |
| 409 | `STOCK_ROUNDING_ACCOUNT_UNAVAILABLE` | Required dedicated rounding pair unavailable |
| 409 | `BATCH_EXPIRED` | Expired stock requested for an ineligible operation |
| 409 | `BATCH_QUARANTINED` | Quarantined stock requested for an ineligible operation |
| 409 | `BATCH_BALANCE_INCONSISTENT` | Batch allocation evidence disagrees with physical stock |
| 409 | `BATCH_BACKFILL_CONFLICT` | Unresolved batch activation evidence |
| 409 | `BRANCH_MISMATCH` | Warehouse and operation branch disagree |
| 409 | `SPLIT_RETURN_BRANCH` | Incompatible restaurant split return branch |
| 409 | `SALE_HAS_ACTIVE_RETURN` | Original invoice has effective returns |
| 409 | `RESOURCE_HAS_HISTORY` | Protected inventory evidence prevents deletion |
| 409 | `IDEMPOTENCY_CONFLICT` | Conflicting generic stock operation identity |
| 409 | `IDEMPOTENCY_SCOPE_UNKNOWN` | Historical replay scope cannot be proven |
| 409 | `STOCK_CONCURRENCY_CONFLICT` | Unresolved deadlock or serialization failure |
| 422 | `IDEMPOTENCY_CONFLICT` | Existing HTTP idempotency key conflicts with the submitted body |
| 503 | `REQUEST_IN_PROGRESS` | Existing operation identity is still processing |
| 503 | `STOCK_LOCK_TIMEOUT` | Required inventory lock timed out |
| 503 | `PERMISSIONS_UNAVAILABLE` | Effective permission resolution unavailable |
| 500 | `STOCK_POSTING_FAILED` | Unexpected physical or allocation persistence failure |
| 500 | `GL_POSTING_FAILED` | Required accounting posting failed |

New station-specific codes above define the intended contract for previously unsupported workflows. Existing unrelated document-specific refusals remain in force.

### Key Entities

**Waste record**

An immutable business event identifying discarded inventory.

- Tenant, branch and warehouse.
- Item and applicable historical item description.
- Entered quantity, entered unit and exact conversion evidence.
- Physical base quantity.
- Reason and optional notes.
- Recording actor and authoritative time.
- Original measured cost and currency.
- Source classification and source identity.
- Physical posting and accounting state.
- Correction relationship.
- Legacy or post-cutover classification.

**Waste source**

The business event responsible for the disposal.

Supported classifications include manual waste, customer-return waste, kitchen withdrawal and standalone correction.

The source establishes entitlement and prevents repeated physical or financial recognition.

**Waste movement**

The existing 025 append-only stock movement linked to the waste event.

It retains its physical effect, `balance_after`, posting position, source identity, valuation evidence and applicable accounting relationship.

**Waste batch allocation**

The signed 026 allocation of one physical waste movement across actual batch positions.

Every allocation preserves the applicable batch identity, expiry and original source relationship.

**Waste serial evidence**

The original physical serial, preceding status, resulting disposal status, warehouse, batch and authorised compensation relationship.

**Return disposition**

The commercial return line's selected treatment of its physical quantity.

- `restock`
- `waste`

A disposition retains original sale-line ownership, returned quantity, historical cost allocation, refund allocation and applicable waste relationship.

**Kitchen disposal evidence**

The relationship between an actual restaurant withdrawal and its ingredient loss.

It identifies the order line, kitchen allocation, withdrawal correction identity, applicable recipe evidence, ingredient quantities, previous consumption and reclassification status.

**Waste accounting evidence**

The ordinary recognised loss, inventory counterpart, posting period, original accounts and applicable reversal.

Dedicated stock rounding evidence remains owned by 025.

**Waste correction**

An append-only compensation of a valid previous waste effect.

It retains the original event identity, reason, actor, time, compensated quantity, original financial amount and new operational evidence.

**Legacy waste record**

A pre-cutover log-only entry retaining its existing recorded quantity and financial estimate without invented physical or GL relationships.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001** — 100% of accepted new standalone physical waste operations reduce the selected warehouse balance by the exact authorised base quantity.
- **SC-002** — 100% of post-cutover waste movements carry an authoritative `balance_after`, unique posting position and traceable source.
- **SC-003** — 100% of tracked waste quantities reconcile exactly between warehouse stock, signed batch allocations and stock history.
- **SC-004** — 100% of customer returns classified as waste produce zero net increase in physical or sellable inventory for their discarded shares.
- **SC-005** — Equivalent restock and waste returns produce identical eligible customer refunds, taxes, discounts and tender limits.
- **SC-006** — Returning two original 0.350 KWD pieces costing 0.250 KWD each produces exactly 0.700 KWD refund and 0.500 KWD measured waste.
- **SC-007** — Discarding 100 g of flour at 1.200 KWD/kg reduces 10.000 kg to 9.900 kg and records exactly 0.120 KWD.
- **SC-008** — All required ordinary waste postings balance exactly to the company's minor unit.
- **SC-009** — Every required non-zero valuation difference posts through dedicated `5910` exactly once per movement. Zero incorrect fallback postings are permitted.
- **SC-010** — Replaying an accepted waste, reversal or return operation produces zero additional physical or financial effects.
- **SC-011** — All tested insufficient-stock, conversion, batch, serial, permission and accounting failures leave zero partial business effects.
- **SC-012** — 100% of historical log-only entries retain their original recorded quantities and costs. Cutover produces zero historical stock deductions and zero automatic historical expense postings.
- **SC-013** — Waste history, summary, Waste Analysis and export agree exactly for the same tenant, scope and reporting period.
- **SC-014** — Zero generic stock-count shortages, opening balances, transfer losses or ordinary ingredient deductions appear as new waste without explicit waste evidence.
- **SC-015** — A prepared meal consuming 0.500 kg of flour at 1.200 KWD/kg produces a maximum cumulative physical consumption of 0.500 kg and one applicable 0.600 KWD loss, including reopen and reissue scenarios.
- **SC-016** — All cross-tenant and unauthorised branch fixtures expose zero protected records, amounts, batch identities or stock quantities.
- **SC-017** — All required competing transaction scenarios finish with a valid serial ordering or documented stable refusal, with zero duplicate refunds and zero unexplained inventory discrepancies.
- **SC-018** — All supported screens pass the eight required viewport and language-direction combinations without horizontal page overflow.
- **SC-019** — At least nine of ten representative inventory users can record a single-item waste entry with an existing item and warehouse in under 60 seconds without assistance during acceptance testing.
- **SC-020** — An authorised accountant can trace a sampled waste record to its original movement, affected batch, accounting treatment and applicable correction within two minutes.

## Acceptance and Verification

### PGlite

Use actual persistence for database behaviour under the project constitution.

Required coverage includes:

1. Two-tenant and multi-branch isolation for every affected operation and reader.
2. Manual waste creation with quantities, conversion snapshots and immutable original cost.
3. Active, incompatible, inactive, alternative and historical units.
4. Physical precision rejection and exact ingredient aggregation.
5. Stock posting, continuous running balances and deterministic line ordering.
6. Reservations, holds, transfer commitments and stock shortage.
7. Expired, quarantined, eligible, unknown and inconsistent batch positions.
8. Named serial disposal, customer-return disposal and correction.
9. Customer restock, waste, mixed dispositions and repeated original-line claims.
10. Original sale conversion changes and subsequent purchase cost changes.
11. Original batch allocation returns and historical unidentified returns.
12. Deficit-origin compensation and settlement evidence.
13. Commercial component allocation, tender caps, customer credit and shift protection.
14. Restaurant split ownership, invoice void, reopening and reissue.
15. Raw ingredient waste, prepared withdrawal and previously consumed ingredient reclassification.
16. Existing and proposed chart mappings across all six business types.
17. 10.000 KWD per 24-piece valuation, dedicated rounding and original compensation.
18. Mandatory failure with missing `5910`, including valid `5900` and disabled document auto-posting.
19. Transaction rollback after each physical, commercial and financial persistence stage.
20. Replay, conflicting inputs and changed permissions.
21. Historical cutover, repeat migration, protected deletion and privileged tenant erasure.
22. Waste report classification, summaries, exports, local dates and reconciliation.
23. Actual report and audit consumers with legacy and posted records in the same period.

### Real PostgreSQL concurrency

Use a local throwaway PostgreSQL instance only for genuine concurrency races that PGlite cannot reproduce.

Use separate connections and deterministic coordination barriers.

Exercise every race in the lock-order section, including:

- Two disposal requests for the last quantity.
- Waste against an existing reservation.
- A normal return competing with a waste return.
- A return competing with an original invoice void.
- Two corrections of the same waste.
- Kitchen settlement competing with a confirmed withdrawal.
- Batch disposal waiting across tenant-local midnight.
- Opposite multi-item acquisition orders.
- Required account changes during posting.
- Missing stock-row and batch-position protection.

Verify final persisted state from an independent connection.

### Responsive and usability acceptance

Validate Arabic RTL and English LTR at:

- 390 px.
- 820 px.
- 1024 px.
- 1440 px.

Exercise actual waste entry, confirmation, batch identification, return disposition, history, correction, unknown warnings, report filters and error recovery.

Check Latin digits, three-decimal KWD display, Gregorian dates, tenant-local time, keyboard access and mobile touch targets.

### Delivery gates

The implementation must satisfy the constitution and project pipeline.

```text
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

Required additional evidence includes the stock writer inventory, migration scope, PGlite coverage, genuine concurrency tests and responsive validation.

This is a heavy station requiring the established independent money, inventory and tenancy review process.

## Assumptions

1. Stations 6.1, 6.2 and 6.3 provide their binding contracts before station 6.4 implementation is accepted. Their target behaviour must not be inferred solely from the older runtime code inspected in this worktree.

2. The station uses existing weighted-average valuation and 025 cumulative issue-cost allocation.

3. A customer return classified as waste still consumes its original financial return entitlement.

4. The recommended return-to-waste representation uses a linked receipt and immediate source-bound disposal within one transaction, preserving the 026 restoration requirement and 025 running balances.

5. Existing compatible customer-return requests continue to default to restocking. New physical waste requests cannot use the historical log-only path.

6. A reason is required for every disposal and correction. Existing notes remain optional.

7. The initial authorisation model reuses effective inventory-management permissions for disposal alongside the applicable parent operation permission. No existing branch restriction is silently relaxed.

8. Waste recording for eligible tracked inventory applies across supported business types. Existing restaurant-specific reporting screens retain their current business-type boundaries unless explicitly extended.

9. Standalone positive-value waste is an inventory accounting event. Customer-return-related ordinary postings preserve the existing document auto-posting policy.

10. Existing sale eligibility, customer credit, refund, loyalty, commission, restaurant bill and supplier-return rules remain authoritative.

11. No historical record is treated as proven physical waste solely because its notes, reference text or adjustment sign suggest damage.

12. Account provisioning, correction scope and kitchen withdrawal classification remain subject to the following owner decisions.

## Out of Scope

- **Station 6.5 — FIFO costing.** No FIFO layers, first-in cost selection, retrospective FIFO revaluation or alternative costing engine.
- Purchasing and supplier-return redesign.
- A second stock ledger or independent warehouse balance.
- Independent implementation of valuation rounding.
- Automatic historical deduction of existing `waste_log` records.
- Automatic disposal merely because a batch reaches its expiry date.
- Scheduled destruction, regulatory disposal certificates or third-party disposal logistics.
- Salvage sales, insurance claims, supplier reimbursement and recycling proceeds.
- Predictive waste forecasting and AI-driven purchasing recommendations.
- New negative-stock permissions or expansion of POS negative-stock authority.
- General manual returns without original commercial evidence.
- New direct customer-return void functionality.
- New offline waste authoring and offline return functionality.
- A redesign of recipe production, manufacturing or work-in-progress costing.
- Unrelated permission, accounting and report redesign.
- Independent approval hierarchies beyond the owner-selected correction and kitchen decisions.

## Owner questions

### Q1 — Which expense account should receive waste?

**Context**

Restaurants already have `5280 Waste & Spoilage`. Supermarkets have `5240 Shrinkage & Loss`. The common chart has `5500 Stock Adjustment`. Dealerships use `5280` for a different purpose.

A business discards ten pieces costing 0.250 KWD each. Inventory decreases by 2.500 KWD.

| Option | Decision | Financial result |
|---|---|---|
| **A — Recommended** | Introduce an explicit tenant waste-expense mapping. Map the appropriate existing restaurant or supermarket account and provision a dedicated waste expense leaf for other business types where necessary. | Debit dedicated waste expense 2.500 KWD and credit Inventory 2.500 KWD. Waste is independently visible in financial reports. |
| B | Use the existing `defaultStockAdjustmentAccountId` for every business type. | Debit `5500 Stock Adjustment` 2.500 KWD and credit Inventory 2.500 KWD. Waste and ordinary stock corrections share an expense account. |
| C | Require each tenant to choose its own eligible waste expense account before the first positive-value disposal. | Debit the configured account 2.500 KWD. Refuse posting until configuration is complete. |

**Recommendation**

Choose A. Reuse appropriate existing accounts, provision missing accounts additively and validate the mapping explicitly. Never overwrite an existing unrelated account.

All options preserve dedicated `5910` for valuation rounding without fallback.

### Q2 — How should an incorrect waste entry be corrected?

**Context**

A manager records ten damaged pieces costing 2.500 KWD, then discovers only eight were damaged. Stock started at 24.000 and currently shows 14.000.

| Option | Decision | Result |
|---|---|---|
| **A — Recommended** | Permit authorised full reversal of standalone waste followed by a new corrected entry. Preserve both records. | Restore 10.000 pieces and reverse 2.500 KWD, then discard eight for 2.000 KWD. Final stock is 16.000 and net expense is 2.000 KWD. |
| B | Permit partial reversal against the remaining uncompensated quantity and original cost shares. | Restore two pieces and reverse 0.500 KWD. Final stock is 16.000 and net expense is 2.000 KWD. Requires partial compensation tracking. |
| C | Require a separate authorised stock and accounting correction outside the waste workflow. | The original 2.500 KWD waste remains recorded. A separate controlled correction restores two pieces and offsets 0.500 KWD. |

**Recommendation**

Choose A for station 6.4. It provides a complete audit trail and avoids additional partial-reversal complexity.

Linked customer-return and kitchen waste remain controlled by their originating workflows.

### Q3 — What happens when an item is voided after reaching the kitchen?

**Context**

A meal sells for 3.000 KWD and consumes 0.500 kg of flour costing 0.600 KWD. The kitchen has received the order, but preparation may or may not have started.

| Option | Decision | Result |
|---|---|---|
| **A — Recommended** | At an eligible sent-item withdrawal, require the authorised operator to choose whether the ingredients were actually used and discarded. | Unprepared cancellation costs 0.000 KWD. Confirmed disposal consumes 0.500 kg and recognises 0.600 KWD once. Already posted consumption is reclassified without another deduction. |
| B | Automatically classify every sent-item withdrawal as waste. | Every withdrawal recognises 0.600 KWD and consumes the applicable 0.500 kg once, including orders cancelled before preparation. |
| C | Keep kitchen withdrawals operational only. Require the manager to record any actual ingredient waste separately. | The withdrawal retains its 3.000 KWD selling value. Stock and waste expense remain unchanged until a separate 0.600 KWD disposal is recorded. |

**Recommendation**

Choose A. Kitchen submission establishes that the kitchen received the order. Explicit confirmation establishes whether ingredients were actually lost.

The 3.000 KWD withdrawal value remains separate from the 0.600 KWD inventory loss.

---

**Specification readiness** — Draft complete for `/speckit-clarify`. Three owner decisions remain before `/speckit-plan`.

**Read-only delivery** — The specification is provided in this response. No files, branches, migrations or persistent Spec Kit metadata were created or modified. Acceptance scenarios describe required outcomes. Implementation tests were not executed.
