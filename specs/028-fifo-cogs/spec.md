# Feature Specification: Station 6.5 — FIFO Cost of Goods Sold

**Feature Branch**: `028-fifo-cogs`  
**Feature Directory**: `specs/028-fifo-cogs`  
**Spec File**: `specs/028-fifo-cogs/spec.md`  
**Spec Number**: 028  
**Created**: 2026-12-19  
**Status**: Draft — pending owner decisions Q1–Q3  
**Station**: 6.5 — Inventory  
**Tier**: Heavy — money, inventory, accounting and tenant isolation  
**Repository**: `POSPAY_NEW`  
**Repository baseline**: `dd8db729c79f393e3382f94ef127fa62810d3ee7` (`pospay/main`)  
**Input**: Cost stock movements using first-in, first-out valuation layers. Preserve exact purchase costs, historical return entitlement, physical batch allocation, inventory reconciliation and the dedicated station 6.2 stock-rounding contract.

---

## 1. Scope

The merchant must be able to determine the acquisition cost of inventory remaining in each warehouse and the actual inventory cost recognised when goods leave it.

When equivalent goods enter at different prices, the oldest available financial cost layer supplies the next ordinary issue. An issue may consume multiple layers.

The system must answer seven business questions.

1. Which receipts supplied the cost of this sale, disposal or transfer?
2. How much acquisition cost remains in each warehouse?
3. Why does the cost of this sale differ from the current item cost?
4. Which historical cost does a customer return reverse?
5. What happened when goods were sold before their replenishment arrived?
6. How much of an inventory accounting difference belongs to valuation rounding?
7. Do the physical stock ledger, remaining FIFO layers, historical cost allocations and general ledger agree?

FIFO applies to every stock-tracked item across all six business types.

The station introduces no merchant-selectable valuation methods. Existing catalogue cost and purchase-price information remain available for their established commercial purposes. They cease to determine the cost of an ordinary physical issue once FIFO is active.

### 1.1 Binding dependencies

| Station | Authoritative documents | Inherited contract |
| --- | --- | --- |
| 6.1 | `specs/018-units-of-measure/` | Exact base quantities, conversion snapshots, eligible acquisition cost, original commercial allocations, historical COGS, split ownership and refund limits |
| 6.2 | `specs/025-stock-ledger/` | Immutable movements, posting positions, `balance_after`, negative-stock authority, reservations, compensation, purchase deletion and FR-080–082 rounding |
| 6.3 | `specs/026-batches-expiry/` | Physical FEFO, explicit batch selection, expiry, quarantine, unknown stock, serial ownership, deficit settlement and batch reconciliation |
| 6.4 | `F:/Dev/Worktrees/POSPAY_NEW/inv-6-4-waste/specs/027-waste-stock/spec.md` | Draft physical waste, return dispositions, corrections, kitchen consumption ownership, expense classification and waste reporting |
| Project | `.specify/memory/constitution.md` v1.1.1 | Tenant isolation, money correctness, migration, testing and delivery requirements |
| Project | `docs/pospay/LOCK_ORDER.md`, `docs/pospay/PIPELINE.md` | Global lock ordering and heavy-station delivery |
| Project | `CLAUDE.md`, `AGENTS.md` | Repository conventions, responsive UI and project governance |

The binding inventory specifications are present on `pospay/main` at the repository baseline. Their implementation must be verified at integration. Their presence as specifications does not establish that their planned functionality is already implemented.

The 6.4 document is a PM-picked draft pending owner confirmation. This specification uses its recommended behaviours for integration examples. Any subsequent owner decisions in 6.4 must be reconciled before the 6.5 plan.

### 1.2 Changes to earlier station contracts

Station 6.5 supersedes the following valuation rules **prospectively**, beginning at its own cutover.

| Earlier rule | Station 6.5 replacement |
| --- | --- |
| 018 weighted-average cost as the issue basis | FIFO acquisition-layer allocations |
| 025 current weighted basis and item-wide issue cursor | Exact basis and cumulative issue interval for each FIFO layer |
| 026 existing weighted valuation | Warehouse-level FIFO valuation independent of physical FEFO |
| 027 FR-032 standalone waste at weighted cost | Standalone waste at FIFO issue cost |
| 027 assumption of weighted issue allocation | FIFO allocation with the existing compensation and rounding rules |

All other applicable earlier requirements remain binding.

In particular, the following decisions are closed and must not be reopened.

- The original purchase price and supplier obligation remain exact.
- Inventory quantities remain representable at three decimal places.
- Stock movements remain append-only.
- The existing applicable authority governs negative stock.
- Physical batch selection follows 6.3.
- Station 6.2 owns valuation-rounding GL posting.
- Every required stock-rounding difference uses dedicated `5910 Stock rounding differences`.
- No fallback account or lookup by account number is allowed.
- A linked compensation reverses its saved allocation and historical rounding evidence.

### 1.3 Current state — repository findings

The following inventory was established from the repository baseline. The earlier inventory stations may change these paths before integration.

| Area | Existing calculation or behaviour | Required 6.5 outcome |
| --- | --- | --- |
| POS sale and return | `src/app/api/sales/route.ts`, particularly lines 1912, 3460–3461 and 4990–5065, uses current item cost or split allocations | Consume or compensate authoritative FIFO allocations |
| Sale stock finalisation | `src/lib/sales/sale-finalisation.ts`, including `finaliseSaleLineStock` and `postSaleVoucherToGL` | Pass the same immutable cost allocation through stock posting and financial posting |
| Return calculation | `src/lib/sales/return-amount.ts` accepts `costPriceOf` | Preserve commercial calculation and use original cost entitlement separately |
| Split returns | `src/lib/sales/split-return.ts` | Reverse the issuing bill's actual saved FIFO cost |
| Restaurant order completion | `src/app/api/restaurant-orders/[id]/route.ts`, lines 1276–1289 and 1474 | Replace `costOfLine` using current cost with actual posted product and ingredient cost ownership |
| Restaurant bill split | `src/lib/pos/restaurant-bill-split-apply.ts`, `restaurant-bill-split.ts` | Remove current-cost estimates as final recognised COGS |
| Split settlement | `src/lib/pos/split-issuance.ts`, `split-terminal.ts` | Preserve exact physical shares and recognise each ingredient issue once |
| Layaway completion | `src/app/api/layaways/[id]/complete/route.ts`, lines 581–590 and 680–700 | Replace accumulated current-price COGS |
| Sales-order invoice | `src/app/api/sales-orders/[id]/create-invoice/route.ts` | Attach FIFO cost to fulfilled stock and ensure applicable financial recognition |
| Work-order invoice | `src/app/api/work-orders/[id]/invoice/route.ts`, lines 910–944 | Replace current-price part costing and prevent duplicate direct COGS and WIP recognition |
| Sale void and work-order cancellation | `src/app/api/sales/[id]/route.ts`, `src/app/api/work-orders/[id]/route.ts` | Reverse original physical and financial shares once |
| Purchase | `src/app/api/purchases/[id]/route.ts`, lines 344–368 and 783–803 | Preserve acquisition evidence and stop using weighted changes to reprice FIFO issues |
| PO receiving and invoicing | `purchase-orders/[id]/receive`, `purchase-orders/[id]/create-invoice` | Create a layer only for the physical quantity newly posted |
| Supplier return and cancellation | `purchases/[id]/return`, `purchase-receipts/[id]`, `purchases/[id]` | Apply source-linked cost compensation and preserve supplier entitlement |
| Manual adjustment | `src/app/api/warehouses/[id]/stock/route.ts` | Replace current-price deductions with FIFO amounts |
| Bulk adjustment | `src/app/api/stock-adjustments/bulk/route.ts` | Cost actual negative variances by FIFO |
| Stock take | `src/app/api/stock-takes/route.ts`, `[id]/items`, `[id]/complete` | Distinguish count estimates from authoritative completion costs |
| Stock transfer | `src/app/api/stock-transfers/[id]/route.ts`, lines 1066–1100 | Carry shipment FIFO allocations into receipt and shortfall |
| Waste | `src/app/api/waste-log/route.ts`, `waste-log/summary` | Use the integrated 027 physical disposal or historical compensation cost |
| Accounting | `src/lib/accounting/auto-post.ts`, including `postSaleToGL`, `postPurchaseToGL`, `postStockAdjustmentToGL`, `postStockTransferToGL`, `postWorkOrderPartsToGL`, `postWorkOrderInvoiceWipToGL`, `postVoidToGL` | Consume authoritative monetary amounts and preserve the ownership of each cost component |
| Item profitability and valuation | `src/lib/reports/inventory.ts`, especially `getStockBalance` and `getItemProfitability` | Use remaining layer value and historical effective COGS |
| Margin analysis | `src/app/api/reports/margin-analysis/route.ts`, lines 51 and 72 | Remove historical quantity multiplied by current item cost |
| Food-cost analysis | `src/app/api/reports/food-cost-analysis/route.ts`, line 52 | Use actual food and product cost allocations |
| Waste and shrinkage analysis | `reports/waste-analysis`, `reports/shrinkage-report` | Use posted disposal and adjustment values |
| Inventory summaries | `src/lib/workspace/metrics.ts`, `src/lib/ai/chat-tools.ts`, `src/app/c/[slug]/stock/departments/page.tsx` | Use authoritative inventory valuation wherever actual stock value is reported |
| Accounting opening balances | `src/app/api/accounting/opening-balances/route.ts`, lines 93–96 and 272–283 | Value available stock consistently and prevent duplicate opening recognition |
| Accounting audit | Existing inventory and accounting reconciliation surfaces | Reconcile FIFO allocations, ordinary postings and independent 5910 pairs |

The baseline sales-order invoice route contains direct stock deduction without a corresponding direct `postSaleToGL` call. Integration must establish the effective recognition path and close any remaining omission.

Recipe costing, purchase suggestions, price warnings, labels, supplier price history, service quotations and prospective margins may retain explicitly identified estimates. An estimate must never become historical posted COGS through a secondary path.

Commission expense using a COGS account, dealership vehicle accounting and labour-only WIP are separate accounting domains. Account classification alone does not make them FIFO inventory issues.

---

## 2. Acceptance contract

### 2.1 Common fixtures

Independent fixtures start from the stated quantities and values.

Amounts are in KWD unless explicitly stated otherwise. Ordinary posting is enabled unless the scenario specifies otherwise.

| Fixture | Initial evidence |
| --- | --- |
| F | Warehouse A receives ten pieces at 1.000 each, followed by ten at 2.000 each. Total quantity 20.000, acquisition value 30.000 |
| C | Warehouse A receives one carton of 24 pieces for exactly 10.000. Unit display cost 0.417 |
| C− | Warehouse A receives 24 pieces for exactly 11.000. Unit display cost 0.458 |
| B | Warehouse A receives L1 ten pieces at 1.000, then L2 ten pieces at 2.000. L2 expires first |
| N | Warehouse A has two pieces at 1.000. The verified POS register permits negative stock. A five-piece sale uses a provisional cost of 1.000 for each missing piece |
| T | Warehouse A contains fixture F. Warehouse B contains five pieces at 3.000 each |
| K | Warehouse A contains 0.500 kg flour at 1.000/kg and 1.500 kg at 2.000/kg |
| Z | Five pieces have independently verified zero acquisition cost |
| L | At FIFO cutover, warehouse A holds twelve pieces at authoritative current valuation 0.750 per piece |

The standard sale price in fixture F is 3.000 per piece. The standard sale price in fixture C is 0.500 per piece.

### 2.2 Common response and rollback contract

Every acceptance scenario below uses the application's existing successful response status unless specified otherwise.

- Existing sale, return, transfer, adjustment, settlement and eligible cancellation operations use HTTP `200`.
- Existing supplier returns use HTTP `201`.
- Existing resource-creation endpoints retain their established success status.
- Read operations use HTTP `200`.
- A migration or internal reconciliation test is verified directly and through the relevant subsequent HTTP read.
- An unsuccessful request commits zero new quantity, allocation, financial, document, reservation or external publication effects unless an inherited endpoint explicitly supports independently committed operations.

Errors expose stable machine-readable codes. Localised error messages may vary.

### 2.3 Money and quantity

Quantities use the item's historical base-unit conversion and integer thousandths for physical calculations.

Money is stored at scale three and calculated in exact integer company minor units.

| Currency | Monetary precision |
| --- | ---: |
| KWD, BHD, OMR | 3 |
| SAR, AED, QAR | 2 |

Use half-up rounding and exact integer ratios. Never calculate posted cost using binary floating-point arithmetic.

Commercial revenue, discounts, tax, tender amounts and supplier obligations remain independent of FIFO valuation.

### 2.4 FIFO ordering

A financial FIFO queue belongs to one tenant, item and warehouse.

An ordinary issue consumes open positive layers in the following order.

1. Opening inventory established at FIFO cutover.
2. Authoritative incoming stock posting position.
3. Stable incoming source-line ordinal.
4. Stable layer identity when an additional tie-break is required.

A later document carrying an earlier invoice date cannot move ahead of an already posted receipt.

A stock reservation does not consume or permanently allocate a financial layer. Cost is established when physical consumption occurs.

Explicit compensations and carried transfer costs use their original evidence.

### 2.5 Financial layers and physical batches

A FIFO layer represents acquisition cost. A batch represents physical identity, expiry and availability.

The relationships are many-to-many.

- One receipt layer may contain multiple physical batches.
- One physical batch may receive multiple financial layers at different prices.
- A physical issue may use one batch and multiple cost layers.
- A physical issue may use several batches and one cost layer.

Ordinary FIFO selection operates across the eligible warehouse's financial inventory, independently of the particular physical lot selected under 026.

Given fixture B, FEFO physically selects L2. FIFO financially consumes L1's older cost.

The sale of four pieces therefore leaves physical L1 at ten and L2 at six. Financially, six pieces remain at 1.000 and ten at 2.000. COGS is 4.000 and remaining acquisition value is 26.000.

Selecting another permitted physical batch must not change that cost for equivalent stock.

Expiry, quarantine and manual selection restrictions continue to determine physical eligibility. Financial layer availability never grants permission to issue prohibited stock.

---

## 3. FIFO valuation and rounding

### 3.1 Authoritative values

The following notation applies to all subsequent requirements.

| Symbol | Meaning |
| --- | --- |
| `H(n / d)` | Non-negative integer division rounded half-up |
| `Q` | Original layer base quantity in thousandths |
| `C` | Original authoritative acquisition amount in company minor units |
| `U` | Rounded cost per whole base unit in company minor units |
| `x` | Previously issued quantity in the layer's current allocation interval |
| `q` | Quantity allocated by the current issue |
| `A` | Authoritative cost magnitude allocated to the physical movement |
| `V` | Carrying-value magnitude at rounded unit cost |
| `s` | `+1` for an increase, `−1` for a decrease |
| `D` | Signed station 6.2 stock-rounding difference |

The acquisition amount is the eligible amount established under 018. An unrelated charge, selling price, retail discount or tender must never enter the acquisition basis.

### 3.2 Incoming receipt

For a newly acquired layer:

```text
U = H(C × 1000 / Q)

A = C
V = H(U × Q / 1000)

D = V − A
```

A `10.000 KWD` acquisition of 24 pieces stores the exact acquisition ratio of 10,000 fils over 24,000 quantity thousandths.

```text
U = 417 fils per piece
A = 10,000 fils
V = 10,008 fils
D = +8 fils
```

The original supplier invoice remains 10.000 KWD.

### 3.3 Ordinary FIFO issues

For each consumed layer segment:

```text
Aᵢ = H(Cᵢ × (xᵢ + qᵢ) / Qᵢ)
     − H(Cᵢ × xᵢ / Qᵢ)

Vᵢ = H(Uᵢ × (xᵢ + qᵢ) / 1000)
     − H(Uᵢ × xᵢ / 1000)
```

For the parent movement:

```text
A = Σ Aᵢ
V = Σ Vᵢ
D = s × (V − A)
```

The movement receives one authoritative cost total and one signed rounding difference.

Do not post a separate rounding voucher for every layer, serial, batch child or recipe allocation sharing that movement.

The final issue from a layer exhausts its exact remaining `A` and `V`. A layer cannot leave a monetary remainder with zero quantity.

### 3.4 General ledger ownership

| Event | Ordinary posting where applicable | Independent station 6.2 posting |
| --- | --- | --- |
| Receipt | Dr Inventory / Cr supplier or applicable counterpart for `A` | Apply `D` |
| Sale | Dr COGS / Cr Inventory for `A` | Apply `D` |
| Customer restock return | Dr Inventory / Cr original COGS for allocated `A` | Reverse corresponding `D` |
| Standalone waste | Dr approved waste expense / Cr Inventory for `A` | Apply `D` |
| Waste return | Reverse original COGS and recognise disposal as governed by 027 | Apply the receipt and disposal differences separately |
| Transfer | Carry ordinary `A` between locations under existing transfer accounting | Apply each physical leg separately |
| Transfer loss | Dr applicable loss expense / Cr Inventory for allocated `A` | Apply loss `D` |
| Negative adjustment | Dr applicable adjustment expense / Cr Inventory for `A` | Apply `D` |
| Positive adjustment | Dr Inventory / Cr applicable adjustment counterpart for `A` | Apply `D` |
| Compensation | Reverse eligible original ordinary amounts | Reverse original allocated difference |

For every physical movement:

```text
D > 0   Dr Inventory                 D
        Cr 5910                      D

D < 0   Dr 5910                     |D|
        Cr Inventory                |D|

D = 0   No rounding GL rows
```

When ordinary inventory posting applies, its signed inventory change plus the independent rounding pair equals `s × V`.

Station 6.2 remains the sole owner of these rounding entries.

Dedicated `5910 Stock rounding differences` must be resolved through `defaultStockRoundingDifferencesAccountId`. Inventory must be resolved through `defaultStockAccountId`.

Both accounts must be explicitly mapped, distinct, valid, active, postable, in company currency and owned by the same tenant.

A missing required account returns HTTP `409 STOCK_ROUNDING_ACCOUNT_UNAVAILABLE`.

No substitution with `5900`, `5500`, ordinary COGS, waste expense, a generic expense account or an account-number lookup is permitted.

Ordinary document auto-posting settings do not suppress a required station 6.2 pair.

### 3.5 Mandatory worked example — 10.000 KWD divided by 24

#### Receipt and separate sales of one then 23

| Event | Physical balance | A | V | D | Ordinary cost effect | 5910 |
| --- | ---: | ---: | ---: | ---: | --- | --- |
| Receive 24 | 24.000 | 10.000 | 10.008 | +0.008 | Dr Inventory 10.000 | Cr 0.008 |
| Sell one | 23.000 | 0.417 | 0.417 | 0.000 | Dr COGS 0.417 | None |
| Sell 23 | 0.000 | 9.583 | 9.591 | −0.008 | Dr COGS 9.583 | Dr 0.008 |
| Total remaining | 0.000 | 0.000 | 0.000 | 0.000 | COGS 10.000 | Net zero |

The two sales generate revenue of 0.500 and 11.500 respectively.

The final accounting result is:

```text
Supplier obligation       10.000 KWD
Total revenue             12.000 KWD
Ordinary COGS             10.000 KWD
Gross profit               2.000 KWD
Remaining acquisition      0.000 KWD
Remaining Inventory GL     0.000 KWD
Net 5910                   0.000 KWD
```

Using 0.417 × 24 as ordinary COGS would overstate cost by 0.008 KWD. Posting that amount and a second rounding debit would additionally overstate the inventory reduction.

Both outcomes are prohibited.

#### Restock return followed by standalone waste

Starting after the two sales above:

| Event | Balance | Ordinary posting | 5910 | Inventory effect |
| --- | ---: | --- | --- | ---: |
| Return the 23-piece sale | 23.000 | Cr COGS 9.583 | Cr 0.008 | +9.591 |
| Discard all 23 returned pieces | 0.000 | Dr Waste 9.583 | Dr 0.008 | −9.591 |

The commercial refund is 11.500 KWD.

Final ordinary COGS is 0.417 KWD. Waste expense is 9.583 KWD. Inventory and cumulative rounding return to zero.

#### Direct return as waste

Starting with a fresh sale of all 24:

| Event | Balance | A | V | D | Ordinary effect |
| --- | ---: | ---: | ---: | ---: | --- |
| Original sale | 0.000 | 10.000 | 10.008 | −0.008 | Dr COGS 10.000 |
| Return receipt | 24.000 | 10.000 | 10.008 | +0.008 | Cr COGS 10.000 |
| Immediate disposal | 0.000 | 10.000 | 10.008 | −0.008 | Dr Waste 10.000 |

The return and disposal each own a physical movement and a distinct 0.008 KWD pair.

The refund remains 12.000 KWD. Final recognised COGS is zero. Waste is 10.000 KWD.

The disposal must consume the returned allocation even if cheaper unrelated stock exists.

#### Transfer and shortfall

Starting with a fresh receipt of fixture C:

| Event | Warehouse A | Warehouse B | A | V | D |
| --- | ---: | ---: | ---: | ---: | ---: |
| Ship 24 | 0.000 | 0.000 | 10.000 | 10.008 | −0.008 |
| Receive 24 | 0.000 | 24.000 | 10.000 | 10.008 | +0.008 |
| Record loss of three | 0.000 | 21.000 | 1.250 | 1.251 | −0.001 |

The transfer itself recognises zero COGS and zero loss. The shortfall recognises 1.250 KWD ordinary loss and a separate 0.001 KWD rounding debit.

Remaining acquisition cost is 8.750 KWD. Remaining carrying value is 8.757 KWD.

### 3.6 Linked returns and compensation

An original issue may contain several FIFO allocation segments.

The physical entitlement remains governed by 018 and 026. The financial entitlement is derived from the original movement and its authoritative allocation evidence.

For original movement magnitude `Q₀`, saved values `A₀`, `V₀`, cumulative compensated quantity `x` and requested quantity `q`:

```text
M = min(A₀, V₀)
R = abs(V₀ − A₀)

m = H(M × (x + q) / Q₀) − H(M × x / Q₀)
r = H(R × (x + q) / Q₀) − H(R × x / Q₀)
```

If the original `V₀ ≥ A₀`:

```text
A_return = m
V_return = m + r
```

Otherwise:

```text
A_return = m + r
V_return = m
```

Reverse the original signed difference for the corresponding share.

The calculation is applied within the original independently compensable movement entitlement. For a mixed-layer movement, preserve the parent compensation totals and allocate their underlying lineage deterministically without changing those totals. A batch selection must never create a different commercial refund or unearned rounding entitlement.

After an out-of-order release, retain all still-effective allocations. Restart cumulative allocation over the remaining quantity and remaining A and V only.

A compensation of a compensation unwinds its recorded allocation.

A proven pre-Q7 original carries no invented rounding difference.

#### Mandatory partial compensation tests

| Original issue | Returned quantity | A | V | Return D | Immediate waste D |
| --- | ---: | ---: | ---: | ---: | ---: |
| 10.000 / 24 | 1 | 0.417 | 0.417 | 0.000 | 0.000 |
| 10.000 / 24 | 23 | 9.583 | 9.591 | +0.008 | −0.008 |
| 9.996 / 24 | 1 | 0.417 | 0.418 | +0.001 | −0.001 |
| 9.996 / 24 | 23 | 9.579 | 9.590 | +0.011 | −0.011 |
| 9.992 / 24 | 1 | 0.416 | 0.416 | 0.000 | 0.000 |
| 9.992 / 24 | 23 | 9.576 | 9.568 | −0.008 | +0.008 |

For the 9.996 KWD case, independently rounding the original V share would incorrectly produce 0.417 KWD for the first piece. The binding FR-082 calculation produces 0.418 KWD.

### 3.7 Carried monetary allocations

A transfer receipt, restored sale allocation or other linked supply must retain its assigned acquisition and carrying values.

For a carried segment with quantity `Q`, acquisition amount `A₀` and carrying amount `V₀`, preserve both remaining magnitudes and its source lineage.

Where an original FIFO interval remains directly available, reuse its saved cumulative allocation boundaries. Where compensation has established new bounded amounts, allocate the carried amounts cumulatively under the smaller-magnitude and difference method in §3.6.

The final issue consumes the exact remaining amounts.

Recalculating a transferred or returned item's cost from the current catalogue rate is prohibited.

### 3.8 Negative stock and late cost

The recommended behaviour in this section is provisional pending Q1.

An authorised shortage creates a specifically identified deficit cost allocation.

The supported provisional basis is the last authoritative acquisition or current valuation evidence applicable to that warehouse and item. A known zero is valid. Missing evidence returns HTTP `409 STOCK_LEDGER_INCONSISTENT`.

The original sale records actual FIFO consumption for available stock and a separately identifiable provisional allocation for the shortage.

Later incoming supply settles outstanding deficit draws oldest first under the 026 settlement order.

For each matched share:

```text
ΔA = actual matched acquisition cost − provisional acquisition cost
ΔV = actual matched carrying value − provisional carrying value
ΔR = ΔV − ΔA
```

When ordinary COGS was originally recognised, an increased cost produces:

```text
Dr COGS          ΔA
Cr Inventory     ΔA
```

A decreased cost reverses those directions.

The adjustment is linked to the original sale and settling receipt. It is dated in the applicable open period and never rewrites the original issue, payment, receipt or closed-period voucher.

**Rounding boundary**

The physical replenishment always retains its own complete station 6.2 pair. A settlement must never post that receipt pair again.

If `ΔR = 0`, the ordinary cost adjustment completes settlement without additional rounding.

If `ΔR ≠ 0`, the recommended Q1 policy requires a separately identified, append-only valuation correction through the station 6.2 accounting boundary:

```text
ΔR > 0   Dr 5910         ΔR
         Cr Inventory    ΔR

ΔR < 0   Dr Inventory   |ΔR|
         Cr 5910        |ΔR|
```

This is a correction of the provisional issue valuation. It carries no physical quantity, creates no synthetic stock movement and has its own unique settlement identity.

It must never be represented as a second ordinary rounding pair for either original physical movement.

**Dependency requiring an owner decision:** 025 currently specifies one rounding pair per non-zero physical movement and 026 treats deficit matching as a zero-net quantity event. Neither currently defines this additional monetary correction. Q1 must explicitly authorise the extension before implementation. Until resolved, a non-zero residual settlement cannot silently post through another account or leave an unexplained inventory balance.

#### Exact-cost settlement example

| Event | Quantity | Ordinary cost | Inventory effect |
| --- | ---: | ---: | ---: |
| Opening inventory | 2.000 | 2.000 | +2.000 |
| Sell five | −3.000 | 5.000 | −5.000 |
| Receive five at 1.500 | 2.000 | 7.500 | +7.500 |
| Settle three provisional units | 2.000 | +1.500 COGS | −1.500 |

Final effective sale COGS is 6.500 KWD. Remaining inventory is two pieces worth 3.000 KWD.

#### Rounding-sensitive settlement example

Given zero stock and an authorised sale of 24 at a proven provisional rate of 0.400 KWD:

```text
Provisional A = 9.600
Provisional V = 9.600
```

The replenishment subsequently costs exactly 10.000 KWD for 24.

```text
Actual A = 10.000
Actual V = 10.008

ΔA = 0.400
ΔV = 0.408
ΔR = 0.008
```

The receipt posts its required 0.008 KWD rounding credit once.

Under recommended Q1, recognise the 0.400 KWD ordinary COGS adjustment and the distinct 0.008 KWD correction debit through dedicated 5910.

Final stock is zero. Effective COGS is 10.000 KWD. Inventory and net rounding are zero.

No supplier or customer amount changes.

---

## 4. User Scenarios & Testing *(mandatory)*

### User Story 1 — Sell inventory at its oldest acquisition cost (Priority: P1)

As a merchant, I want each sale to consume the oldest available inventory costs so that reported gross profit reflects the goods acquired.

**Why this priority**

This is the principal financial outcome of FIFO and affects every stock-tracked sale.

**Independent test**

Receive fixture F and sell quantities that remain within one layer and cross into another.

**Acceptance scenarios**

- **AC-US1.1** Given F, when seven pieces sell for 21.000 KWD, then HTTP `200` leaves thirteen pieces, recognises COGS 7.000 KWD and leaves acquisition value 23.000 KWD.
- **AC-US1.2** Given F, when twelve pieces sell for 36.000 KWD, then HTTP `200` consumes ten at 1.000 and two at 2.000, recognises COGS 14.000 KWD and leaves eight pieces worth 16.000 KWD.
- **AC-US1.3** Given the preceding sale and a later catalogue change to 9.000 KWD, when profitability is reopened, then HTTP `200` still shows revenue 36.000, COGS 14.000 and gross profit 22.000 KWD.
- **AC-US1.4** Given only eight pieces remain and no applicable negative authority, when nine are requested, then HTTP `400 INSUFFICIENT_STOCK` preserves eight pieces and commits 0.000 KWD.

### User Story 2 — Preserve exact acquisition cost and stock rounding (Priority: P1)

As an accountant, I want FIFO to preserve exact supplier amounts while recognising every required valuation difference once.

**Why this priority**

A one-fils error multiplied across purchases, partial sales and returns invalidates stock reconciliation.

**Independent test**

Execute fixture C through receipt, separate sales of one and 23, return and disposal.

**Acceptance scenarios**

- **AC-US2.1** Given zero stock, when C is received, then HTTP `200` records 24 pieces, supplier 10.000 KWD, Inventory 10.008 KWD and a 0.008 KWD credit to 5910.
- **AC-US2.2** Given C, when one then 23 pieces sell separately, then HTTP `200` twice recognises 0.417 and 9.583 KWD COGS, with rounding debits of zero and 0.008 KWD. Stock and Inventory finish at zero.
- **AC-US2.3** Given those sales, when the second sale is returned and its 23 pieces discarded, then HTTP `200` on both operations records a 9.583 KWD COGS reversal, 9.583 KWD waste and opposite 0.008 KWD rounding entries. Stock ends at zero.
- **AC-US2.4** Given C and a missing dedicated rounding mapping, when the whole carton is issued, then HTTP `409 STOCK_ROUNDING_ACCOUNT_UNAVAILABLE` preserves 24 pieces and 0.000 KWD new financial effects.

### User Story 3 — Return or void at original historical cost (Priority: P1)

As a cashier, I want returned goods to reverse the original sale's recognised cost even after later purchases change inventory prices.

**Why this priority**

Current prices must not alter historical profitability or refund entitlement.

**Independent test**

Sell from the first layer of F, receive a higher-priced layer and process partial returns.

**Acceptance scenarios**

- **AC-US3.1** Given eight pieces sold from F for 24.000 KWD with COGS 8.000, followed by ten received at 4.000 each, when three sold pieces are returned, then HTTP `200` refunds 9.000, reverses COGS 3.000 and leaves 25 pieces.
- **AC-US3.2** Given five remaining returnable pieces, when six are requested, then HTTP `400 RETURN_ITEM_OVER_QUANTITY` leaves the previous allocation, stock and commercial refund unchanged.
- **AC-US3.3** Given fixture F and a fresh twelve-piece sale, when the whole eligible invoice is voided, then HTTP `200` restores twenty pieces, acquisition value 30.000 KWD and reverses exactly 14.000 KWD COGS.
- **AC-US3.4** Given an invoice with an effective return, when an incompatible whole-invoice void is requested, then HTTP `409 SALE_HAS_ACTIVE_RETURN` commits no additional restoration or cost reversal.

### User Story 4 — Keep physical FEFO separate from financial FIFO (Priority: P1)

As a supermarket operator, I want goods selected by expiry while acquisition costs follow FIFO.

**Why this priority**

Expiry compliance and consistent accounting must coexist.

**Independent test**

Receive fixture B and compare automatic FEFO against an authorised explicit batch selection.

**Acceptance scenarios**

- **AC-US4.1** Given B, when four pieces sell automatically, then HTTP `200` physically deducts four from L2, financially consumes 4.000 KWD from the oldest layer and leaves sixteen pieces worth 26.000 KWD.
- **AC-US4.2** Given fresh B and permission to select L1, when four L1 pieces sell, then HTTP `200` physically deducts four from L1 and recognises the same 4.000 KWD COGS.
- **AC-US4.3** Given only expired physical stock and a valid financial layer worth 10.000 KWD, when checkout attempts one piece, then HTTP `409 BATCH_EXPIRED` preserves all ten pieces and the complete cost layer.
- **AC-US4.4** Given a physical batch discrepancy of one piece against twenty warehouse units, when an issue is attempted, then HTTP `409 BATCH_BALANCE_INCONSISTENT` preserves all quantities and 30.000 KWD financial value.

### User Story 5 — Record waste and kitchen loss at actual cost (Priority: P1)

As a restaurant or inventory manager, I want disposal expense to equal the cost of the actual inventory consumption.

**Why this priority**

Waste and COGS must not recognise the same inventory cost twice.

**Independent test**

Post standalone waste, a customer waste return and a made meal disposal.

**Acceptance scenarios**

- **AC-US5.1** Given F, when twelve pieces are discarded, then HTTP `200` leaves eight pieces worth 16.000 KWD, recognises 14.000 KWD ordinary waste and zero sale COGS.
- **AC-US5.2** Given C sold in full, when all 24 are returned as waste, then HTTP `200` refunds 12.000 KWD, reverses 10.000 KWD COGS, recognises 10.000 KWD waste and leaves zero stock with separate opposite return and disposal rounding pairs.
- **AC-US5.3** Given K, when a meal consumes 0.750 kg, then HTTP `200` recognises 1.000 KWD ingredient cost and leaves 1.250 kg worth 2.500 KWD.
- **AC-US5.4** Given the preceding consumption has already been recognised, when the meal is confirmed made and discarded, then HTTP `200` reclassifies 1.000 KWD from COGS to waste, leaves 1.250 kg and creates no second physical deduction.
- **AC-US5.5** Given the required waste account is unavailable, when a disposal of two pieces from F is attempted, then HTTP `409 WASTE_ACCOUNT_UNAVAILABLE` preserves twenty pieces and 30.000 KWD acquisition value.

### User Story 6 — Transfer inventory without changing its acquisition cost (Priority: P1)

As a warehouse manager, I want a transfer to preserve the cost of the shipped goods and recognise any shortfall separately.

**Why this priority**

A transfer must neither create profit nor lose acquisition value through repricing.

**Independent test**

Transfer twelve pieces from fixture T.

**Acceptance scenarios**

- **AC-US6.1** Given T, when twelve pieces ship, then HTTP `200` leaves A at eight pieces worth 16.000 KWD, B at five worth 15.000 KWD and twelve in transit worth 14.000 KWD.
- **AC-US6.2** Given the shipment, when B receives all twelve, then HTTP `200` leaves B at seventeen pieces worth 29.000 KWD and recognises zero COGS.
- **AC-US6.3** Given C, when 24 ship and only 21 arrive with a documented loss, then HTTP `200` records full receipt followed by a three-piece loss costing 1.250 KWD plus a 0.001 KWD rounding debit.
- **AC-US6.4** Given that shipment without a shortfall reason, when receipt of 21 is attempted, then HTTP `400 SHORTFALL_REASON_REQUIRED` preserves the 24-piece in-transit allocation and zero new loss.

### User Story 7 — Resolve authorised negative inventory (Priority: P1)

As an accountant, I want an authorised negative-stock sale to retain a traceable provisional cost until actual supply arrives.

**Why this priority**

The existing owner-approved negative-stock workflow must remain available without permanently misstating COGS.

**Independent test**

Apply fixture N under recommended Q1.

**Acceptance scenarios**

- **AC-US7.1** Given N, when five pieces sell for 15.000 KWD, then HTTP `200` leaves stock at −3.000 and records 2.000 KWD actual plus 3.000 KWD provisional COGS.
- **AC-US7.2** Given that deficit, when five pieces arrive at 1.500 each, then HTTP `200` settles three, leaves two worth 3.000 KWD and recognises a 1.500 KWD additional cost linked to the original sale.
- **AC-US7.3** Given the same starting stock without applicable authority, when five are requested, then HTTP `400 INSUFFICIENT_STOCK` leaves two pieces worth 2.000 KWD.
- **AC-US7.4** Given a shortage with no valid provisional basis, when an otherwise authorised sale is attempted, then HTTP `409 STOCK_LEDGER_INCONSISTENT` leaves stock and cost unchanged.
- **AC-US7.5** Given an authorised 24-piece deficit at 0.400, when C arrives, then under Q1-A HTTP `200` produces effective COGS 10.000 KWD, zero inventory, zero net 5910 and no duplicated receipt pair.

### User Story 8 — Start FIFO without rewriting history (Priority: P1)

As a merchant with existing inventory, I want FIFO to begin with my current stock and valuation without changing historical invoices.

**Why this priority**

Every existing tenant must retain its operational quantity and financial history.

**Independent test**

Run cutover twice against positive, zero, negative, batch-tracked and fractional balances.

**Acceptance scenarios**

- **AC-US8.1** Given L, when cutover completes, then HTTP `200` inventory history shows one opening FIFO layer of twelve pieces worth 9.000 KWD and zero new financial postings.
- **AC-US8.2** Given that opening and a new purchase of eight pieces at 1.500, when fifteen sell, then HTTP `200` recognises COGS 13.500 KWD and leaves five pieces worth 7.500 KWD.
- **AC-US8.3** Given existing stock of −3.000 at 0.750, when cutover completes, then HTTP `200` shows one opening deficit equivalent to −2.250 KWD, no positive layer and no new GL effect.
- **AC-US8.4** Given the completed cutover, when the data operation repeats, then all quantities, opening identities and acquisition values remain unchanged, with 0.000 KWD additional postings.

### User Story 9 — Audit inventory and profit from historical evidence (Priority: P2)

As an accountant, I want to trace reported inventory and profit back to their receipts, movements and financial postings.

**Why this priority**

The merchant must be able to explain a recorded cost and identify inconsistencies without reconstructing it from today's prices.

**Independent test**

Sell twelve units of F and compare item profitability, movement history, remaining inventory and accounting reports.

**Acceptance scenarios**

- **AC-US9.1** Given the sale, when authorised reports open, then HTTP `200` shows revenue 36.000, COGS 14.000, profit 22.000 and inventory 16.000 KWD.
- **AC-US9.2** Given a catalogue price change to 7.000, when the reports are reopened, then HTTP `200` preserves all four historical amounts.
- **AC-US9.3** Given an introduced acquisition discrepancy of 0.001 KWD in an isolated test, when reconciliation runs, then HTTP `200` reports exactly that difference without modifying stock or financial evidence.
- **AC-US9.4** Given a user without cost-reporting permission, when detailed layer costs are requested, then HTTP `403 FORBIDDEN` discloses no acquisition amounts.

---

## 5. Requirements *(mandatory)*

### A. FIFO ownership and acquisition

#### FR-001 — Tenant and warehouse ownership

Every financial layer, allocation, compensation, deficit and adjustment MUST belong to one tenant, item and warehouse. Financial availability MUST never cross those boundaries implicitly.

**Acceptance criteria**

- **AC-FR-001.1** Given A has ten pieces at 1.000 and B has ten at 2.000, when B sells four, then HTTP `200` recognises 8.000 KWD COGS and leaves A unchanged at 10.000 KWD.
- **AC-FR-001.2** Given T2 owns a different warehouse with 20.000 KWD stock, when T1 references that warehouse, then HTTP `404 WAREHOUSE_NOT_FOUND` leaves both tenants unchanged.

#### FR-002 — FIFO opening

Each existing positive warehouse balance MUST establish exactly one FIFO opening layer at its authoritative cutover valuation.

No historical receipt sequence may be invented.

**Acceptance criteria**

- **AC-FR-002.1** Given L, when cutover completes, then HTTP `200` shows one opening of 12.000 and 9.000 KWD, with zero movement duplication and zero GL change.
- **AC-FR-002.2** Given A holds twelve and B holds four at 0.750, when cutover completes, then HTTP `200` shows independent opening layers of 9.000 and 3.000 KWD.
- **AC-FR-002.3** Given twelve pieces with no authoritative valuation and no proven zero cost, when readiness is checked, then HTTP `409 FIFO_OPENING_VALUATION_UNRESOLVED` identifies the affected key and prevents an unvalued opening.

#### FR-003 — Exact receipt layers

Each independently posted acquisition MUST create one or more deterministic incoming layers whose total quantity and acquisition amount equal the authoritative physical receipt.

Compatible incoming price calculations under 018 may update indicative item cost. They MUST NOT merge distinct FIFO acquisition events or rewrite previous layers.

**Acceptance criteria**

- **AC-FR-003.1** Given zero stock, when ten pieces at 1.000 and ten at 2.000 arrive, then HTTP `200` records twenty pieces in two ordered financial layers worth 10.000 and 20.000 KWD.
- **AC-FR-003.2** Given one receipt containing two accepted twelve-piece lines at 3.000 KWD each, when posted, then HTTP `200` leaves 24 pieces with exactly 6.000 KWD combined acquisition cost.
- **AC-FR-003.3** Given a receipt allocating ten pieces across two batches at total cost 10.000, when posted, then HTTP `200` records ten financial units and one total acquisition of 10.000 KWD.

#### FR-004 — Receipt and invoice ownership

Stock received through a PO, receipt or invoice MUST establish financial supply once.

A document that does not increase physical inventory MUST NOT create another layer.

**Acceptance criteria**

- **AC-FR-004.1** Given 24 pieces received for 10.000 KWD, when the same receipt is invoiced, then HTTP `200` retains one 24-piece supply, one 10.000 KWD acquisition and one 0.008 KWD receipt rounding pair.
- **AC-FR-004.2** Given a twelve-piece receipt worth 3.000 KWD with `updateStock=false`, when saved, then HTTP `200` leaves physical stock and FIFO supply at zero.
- **AC-FR-004.3** Given that unposted receipt, when an eligible invoice first posts those twelve pieces, then HTTP `200` creates twelve units worth 3.000 KWD once.
- **AC-FR-004.4** Given stock already received, when a second independent posting attempts to receive it again, then HTTP `400 STOCK_ALREADY_UPDATED` preserves the original quantity and value.

#### FR-005 — Deterministic acquisition order

FIFO ordering MUST use authoritative posting positions and stable line identity. Backdated commercial documents MUST NOT reorder accepted consumption.

**Acceptance criteria**

- **AC-FR-005.1** Given ten pieces posted first at 1.000 and ten posted later at 2.000 with an earlier invoice date, when five sell, then HTTP `200` recognises 5.000 KWD COGS and leaves fifteen worth 25.000 KWD.
- **AC-FR-005.2** Given two incoming lines at the same timestamp worth 2.000 and 4.000, when their first two pieces issue and the evidence is replayed, then HTTP `200` returns the identical source ordering and 2.000 KWD cost.

#### FR-006 — Base units and physical precision

Layer quantities and issues MUST use 018 base quantities and historical conversion snapshots.

**Acceptance criteria**

- **AC-FR-006.1** Given two cartons of 24 at 6.000 and 12.000 KWD, when one carton and five pieces sell, then HTTP `200` consumes 29 pieces, recognises 8.500 KWD COGS and leaves nineteen worth 9.500 KWD.
- **AC-FR-006.2** Given flour at 1.000 KWD/kg, when conversion produces 0.0025 kg, then HTTP `400 UOM_QTY_NOT_REPRESENTABLE` commits zero quantity and 0.000 KWD.
- **AC-FR-006.3** Given a valid 24-piece carton, when the client submits 23 as the final base quantity, then HTTP `400 UOM_BASE_QTY_MISMATCH` preserves the entire layer.

#### FR-007 — Zero cost and missing evidence

An independently established zero acquisition cost MUST be valid. An absent or inconsistent cost MUST never become an assumed zero.

**Acceptance criteria**

- **AC-FR-007.1** Given Z, when two pieces sell for 6.000 KWD, then HTTP `200` leaves three pieces and recognises 0.000 KWD COGS with no unnecessary zero-value voucher.
- **AC-FR-007.2** Given five pieces with missing required layer evidence, when two are requested, then HTTP `409 STOCK_LEDGER_INCONSISTENT` preserves five pieces and 0.000 KWD new financial effects.

#### FR-008 — Non-physical operations

A reservation, hold, preview, quotation, catalogue edit, payment-only event or stock-neutral document MUST NOT create or consume FIFO supply.

**Acceptance criteria**

- **AC-FR-008.1** Given F, when eight pieces are reserved and released, then HTTP `200` leaves twenty pieces worth 30.000 KWD and zero FIFO issues.
- **AC-FR-008.2** Given F, when an item cost is manually changed to 5.000, then HTTP `200` leaves both FIFO layers unchanged and the next one-piece issue costs 1.000 KWD.
- **AC-FR-008.3** Given a 3.000 KWD payment collected against an existing invoice, when payment succeeds, then HTTP `200` creates zero additional physical quantity and zero additional COGS.

### B. Ordinary consumption and historical cost

#### FR-009 — Oldest available financial layer

Every ordinary physical decrement MUST consume the oldest available positive layers until the required quantity is satisfied or an authorised deficit is established.

**Acceptance criteria**

- **AC-FR-009.1** Given F, when twelve pieces are issued, then HTTP `200` consumes ten from the first layer and two from the second for 14.000 KWD.
- **AC-FR-009.2** Given the resulting eight pieces, when all eight issue, then HTTP `200` recognises 16.000 KWD and leaves zero quantity and zero acquisition value.

#### FR-010 — Complete movement allocation

Every eligible physical movement MUST have complete financial coverage.

The sum of quantity allocations must equal the physical magnitude. The allocated acquisition and carrying amounts must equal the movement's authoritative amounts.

**Acceptance criteria**

- **AC-FR-010.1** Given F, when a twelve-piece issue commits, then HTTP `200` records allocation quantities ten and two and amounts 10.000 and 4.000 KWD against one twelve-piece movement.
- **AC-FR-010.2** Given a proposed twelve-piece issue with only eleven financially evidenced units, when posting is attempted, then HTTP `409 STOCK_LEDGER_INCONSISTENT` leaves twenty pieces and 30.000 KWD intact.

#### FR-011 — Repeated item lines

Multiple document lines consuming the same stock key MUST share one evolving FIFO queue while retaining independent commercial and cost ownership.

**Acceptance criteria**

- **AC-FR-011.1** Given F, when one invoice contains two lines of six pieces, then HTTP `200` records costs 6.000 and 8.000 KWD respectively, total 14.000 KWD and remaining stock eight.
- **AC-FR-011.2** Given F without negative authority, when two lines each demand eleven pieces, then HTTP `400 INSUFFICIENT_STOCK` leaves all twenty pieces and 30.000 KWD unchanged.

#### FR-012 — Immutable sale cost

Each stock-bearing sale line MUST retain its original recognised FIFO amount, its effective returns and any independently linked subsequent valuation adjustments.

Historical cost MUST be available even if the item is subsequently renamed, repriced or deactivated.

**Acceptance criteria**

- **AC-FR-012.1** Given a twelve-piece sale from F, when the item cost changes to 8.000, then HTTP `200` invoice history preserves original COGS 14.000 KWD and the acquisition sources.
- **AC-FR-012.2** Given a proven zero-cost sale of two units and a legacy sale without cost evidence, when history opens, then HTTP `200` distinguishes measured 0.000 KWD from unavailable historical cost.

#### FR-013 — POS checkout and offline submission

All successful stock-bearing POS transactions MUST establish FIFO cost using the accepted server-side stock order.

Offline capture time MUST NOT reserve a historical layer or authorise a client-supplied cost.

**Acceptance criteria**

- **AC-FR-013.1** Given F and an offline order for five pieces, when another checkout consumes the first ten before synchronisation, then successful sync returns HTTP `200`, recognises 10.000 KWD COGS and leaves five worth 10.000 KWD.
- **AC-FR-013.2** Given that synchronisation already committed, when the same supported offline operation is replayed, then HTTP `200` returns the original result and produces zero additional quantity or cost.
- **AC-FR-013.3** Given an invalidated historical unit conversion, when offline posting is attempted, then HTTP `409 UOM_OFFLINE_CONVERSION_CONFLICT` preserves the current inventory.

#### FR-014 — Layaway and sales-order fulfilment

Layaway completion and sales-order invoicing MUST consume FIFO cost at physical fulfilment.

Prepayments and reservations must never consume the same cost beforehand.

**Acceptance criteria**

- **AC-FR-014.1** Given F and a twelve-piece layaway worth 36.000 KWD, when the layaway completes, then HTTP `200` recognises 14.000 KWD COGS, leaves eight pieces and releases only its own commitment.
- **AC-FR-014.2** Given an equivalent approved sales order, when twelve pieces are invoiced, then HTTP `200` produces the same 14.000 KWD acquisition consumption and applicable ordinary posting once.
- **AC-FR-014.3** Given the sales order fulfils six pieces twice, when each invoice succeeds, then HTTP `200` twice recognises 6.000 and 8.000 KWD respectively.

#### FR-015 — Restaurant product settlement

Restaurant ordinary order completion and POS settlement MUST recognise the same stock-bearing product cost for equivalent physical consumption.

**Acceptance criteria**

- **AC-FR-015.1** Given F and a restaurant order for twelve stocked products worth 36.000 KWD, when the ordinary completion route settles, then HTTP `200` recognises 14.000 KWD COGS and leaves eight.
- **AC-FR-015.2** Given an independent identical order settled through POS, when checkout completes, then HTTP `200` produces identical stock, 14.000 KWD COGS and 36.000 KWD revenue.
- **AC-FR-015.3** Given an unavailable required ingredient, when product and ingredient consumption must complete together, then HTTP `400 INSUFFICIENT_STOCK` preserves the twenty products and commits 0.000 KWD.

#### FR-016 — Recipe consumption

Each actual ingredient movement MUST use the ingredient's own warehouse FIFO queue and exact converted quantity.

Where the recipe creates the inventory cost, the meal's estimated recipe price MUST NOT also be charged as a second inventory expense.

**Acceptance criteria**

- **AC-FR-016.1** Given K, when 750 g are consumed, then HTTP `200` takes 0.500 kg at 1.000 and 0.250 kg at 2.000, total 1.000 KWD, leaving 1.250 kg worth 2.500 KWD.
- **AC-FR-016.2** Given the same recipe's catalogue estimate of 2.000 KWD, when actual consumption posts, then HTTP `200` recognises only the 1.000 KWD actual ingredient cost for that component.
- **AC-FR-016.3** Given an independent stocked packaged product costing 1.000 KWD plus a separately consumed ingredient costing 0.500, when both are genuinely required, then HTTP `200` recognises 1.500 KWD total cost once.

#### FR-017 — Split invoices

A split invoice MUST own the cost of its accepted physical units and its applicable share of actual ingredient consumption.

The initial split preview must not freeze an estimate as final COGS.

**Acceptance criteria**

- **AC-FR-017.1** Given two pieces at 1.000 followed by three at 2.000 and a five-piece carton split commercially into two bills of 6.000 KWD each, when bill A owns two pieces and B owns three and A issues first, then HTTP `200` records A cost 2.000 and B cost 6.000 KWD.
- **AC-FR-017.2** Given that completed split, when one B piece returns, then HTTP `200` returns only B's entitlement and reverses 2.000 KWD COGS without changing A's cost.
- **AC-FR-017.3** Given two split payments against one 0.750 kg recipe consumption from K, when final settlement completes, then HTTP `200` leaves 1.250 kg and combined ingredient cost 1.000 KWD, with one physical consumption.
- **AC-FR-017.4** Given a split preview calculated before another sale exhausts the oldest layer, when the unpaid split is issued, then HTTP `200` uses the actual locked FIFO amount and preserves the agreed commercial share.

#### FR-018 — Work-order parts and WIP

A work-order part's acquisition cost MUST be recognised once across physical issue, WIP transfer, invoice, cancellation and reversal.

Existing labour and non-inventory cost treatment remains unchanged.

**Acceptance criteria**

- **AC-FR-018.1** Given F and twelve tracked parts invoiced for 48.000 KWD, when invoicing completes without prior WIP recognition, then HTTP `200` leaves eight parts and posts 14.000 KWD ordinary part COGS.
- **AC-FR-018.2** Given the same 14.000 KWD part cost was already transferred from Inventory into WIP, when invoicing completes, then HTTP `200` transfers 14.000 KWD from WIP into COGS without a second Inventory credit.
- **AC-FR-018.3** Given the eligible completed work order, when cancellation restores all original parts, then HTTP `200` restores twenty pieces and 30.000 KWD acquisition value and reverses the actual 14.000 KWD effect once.

#### FR-019 — Excluded commercial lines

Gift-card issuance, services, non-stock products, standalone labour, tips, delivery charges, payment fees and tax MUST NOT consume FIFO layers merely because they appear on a sales document.

**Acceptance criteria**

- **AC-FR-019.1** Given F, when a 3.000 KWD stocked product and a 10.000 KWD gift card sell together, then HTTP `200` leaves nineteen pieces and recognises only 1.000 KWD inventory COGS.
- **AC-FR-019.2** Given twenty inventory pieces, when a 15.000 KWD labour-only invoice settles, then HTTP `200` leaves twenty pieces, 30.000 KWD acquisition value and zero FIFO consumption.

### C. Customer and supplier compensation

#### FR-020 — Original customer cost entitlement

Customer returns MUST use the original sale's effective cost entitlement.

A later purchase or current item price must never determine the returned cost.

**Acceptance criteria**

- **AC-FR-020.1** Given eight pieces originally issued at 1.000 and a subsequent receipt at 4.000, when three original pieces return, then HTTP `200` reverses 3.000 KWD and refunds their original 9.000 KWD commercial entitlement.
- **AC-FR-020.2** Given an original mixed-layer twelve-piece movement costing 14.000 KWD, when six are returned under the parent compensation contract, then HTTP `200` reverses 7.000 KWD, leaving 7.000 KWD effective COGS and six units of remaining entitlement.

#### FR-021 — Historical return quantity and unit

Returns in a different permitted unit MUST remain bounded by the original base quantity, commercial component allocation and historical cost allocation.

**Acceptance criteria**

- **AC-FR-021.1** Given a carton sold for 7.800 KWD with 24 pieces costing exactly 6.000 KWD, when three individual pieces return, then HTTP `200` refunds 0.975 KWD, restores three pieces and reverses 0.750 KWD COGS.
- **AC-FR-021.2** Given 22 pieces previously returned, when another three are requested, then HTTP `400 RETURN_ITEM_OVER_QUANTITY` preserves the two remaining pieces of entitlement.
- **AC-FR-021.3** Given a structured original line with incomplete mandatory conversion evidence, when the return is attempted, then HTTP `400 UOM_SNAPSHOT_INVALID` produces zero stock and financial effects.

#### FR-022 — Restored layer position

Under recommended Q2-A, a customer restock return MUST establish a new available financial segment at its return posting position, retaining the original compensated amounts and lineage.

A true cancellation or void must restore the original financial ownership wherever its intervals remain identifiable.

**Acceptance criteria**

- **AC-FR-022.1** Given ten pieces at 1.000 were sold and ten pieces at 2.000 remain, when two sold pieces return, then HTTP `200` leaves twelve pieces worth 22.000 KWD, including a returned segment worth 2.000 KWD.
- **AC-FR-022.2** Given that result under Q2-A, when one piece sells, then HTTP `200` consumes 2.000 KWD and leaves eleven pieces worth 20.000 KWD.
- **AC-FR-022.3** Given the same original sale is instead fully voided without active returns, when the next one-piece sale commits, then HTTP `200` consumes the restored oldest cost of 1.000 KWD.

#### FR-023 — Partial and out-of-order compensation

Partial returns, voids and eligible return cancellations MUST maintain the remaining quantity, acquisition amount, carrying value and rounding entitlement independently of processing order.

**Acceptance criteria**

- **AC-FR-023.1** Given one original issue of C, when one then 23 pieces return, then HTTP `200` twice reverses exactly 0.417 and 9.583 KWD COGS and zero and 0.008 KWD rounding.
- **AC-FR-023.2** Given an original issue of 9.996 KWD for 24, when one then 23 return, then HTTP `200` twice restores A/V of 0.417/0.418 and 9.579/9.590 KWD.
- **AC-FR-023.3** Given multiple active partial compensations, when an earlier eligible compensation is cancelled and replaced, then HTTP `200` preserves all unaffected allocations. Full exhaustion restores exactly the original twenty-four pieces, 9.996 KWD acquisition and 10.008 KWD carrying value.
- **AC-FR-023.4** Given the entire original entitlement has been compensated, when another piece is requested, then HTTP `400 RETURN_ITEM_OVER_QUANTITY` produces 0.000 KWD additional reversal.

#### FR-024 — Customer return previews

Both inherited return-preview workflows and final submission MUST agree on historical quantity and cost entitlement, subject to locked revalidation.

Cost exposure remains permission-controlled.

**Acceptance criteria**

- **AC-FR-024.1** Given four returnable pieces costing 4.000 KWD, when an authorised preview requests two, then HTTP `200` identifies two remaining after the request, 6.000 KWD refund and 2.000 KWD cost reversal without any writes.
- **AC-FR-024.2** Given a competing return consumes three before the preview is submitted, when the original two-piece claim is posted, then HTTP `400 RETURN_ITEM_OVER_QUANTITY` preserves the remaining one-piece entitlement.

#### FR-025 — Physical batch and serial restoration

Historical cost compensation MUST coexist with 026 original batch and serial entitlement.

A financial allocation cannot authorise a different physical return.

**Acceptance criteria**

- **AC-FR-025.1** Given B and a four-piece L2 sale costing 4.000 KWD, when two original L2 pieces return, then HTTP `200` restores two L2 pieces and reverses 2.000 KWD, even though L2 was purchased at 2.000 each.
- **AC-FR-025.2** Given a sale with multiple returnable batches requiring identification, when batch information is omitted, then HTTP `400 BATCH_RETURN_SELECTION_REQUIRED` preserves all cost entitlements.
- **AC-FR-025.3** Given a serial belonging to another original sale, when a return attempts to use it, then HTTP `400 UOM_SERIAL_INVALID` produces zero additional stock or COGS reversal.

#### FR-026 — Supplier returns

A supplier return MUST preserve the original commercial purchase entitlement, actual eligible physical source and the original 025 rounding allocation.

For an available original financial supply, remove its eligible outstanding acquisition amount directly.

For an unavailable original financial layer with independently available eligible physical supply, apply the policy selected in Q3.

**Acceptance criteria**

- **AC-FR-026.1** Given an unused receipt of ten pieces at 1.250, when two are returned to the supplier, then HTTP `201` leaves eight pieces worth 10.000 KWD, records 2.500 KWD supplier credit and zero customer COGS.
- **AC-FR-026.2** Given C, when one then 23 pieces are returned to the supplier, then HTTP `201` twice records supplier credits totalling 10.000 KWD and rounding debits of zero and 0.008 KWD.
- **AC-FR-026.3** Given ten L1 pieces have been physically exhausted while ten L2 pieces remain, when an L1 receipt reversal is requested, then HTTP `400 INSUFFICIENT_STOCK` preserves L2 and its financial value.
- **AC-FR-026.4** Given Q3-A and an eligible untracked supplier return for two originally purchased at 1.000 while only 2.000-cost units remain, when the return completes, then HTTP `201` records 2.000 KWD supplier credit, removes 4.000 KWD of actual acquisition value and recognises the separately identified 2.000 KWD purchase-cost variance.

#### FR-027 — Purchase cancellation and eligible deletion

Station 6.2 purchase deletion and cancellation eligibility MUST remain authoritative.

A valid compensation must preserve durable document identity, remaining financial supply, original supplier amounts and applicable rounding reversals.

**Acceptance criteria**

- **AC-FR-027.1** Given an eligible unpaid purchase of ten pieces at 1.250, when deleted, then HTTP `200` restores zero stock, reverses 12.500 KWD once and retains original and compensating evidence.
- **AC-FR-027.2** Given only two pieces available against a required ten-piece reversal, when eligible deletion is attempted, then HTTP `400 INSUFFICIENT_STOCK` leaves the purchase, supplier balance and remaining 2.500 KWD inventory unchanged.
- **AC-FR-027.3** Given ambiguous historical receipt evidence, when cancellation is attempted, then HTTP `409 PURCHASE_STOCK_REVERSAL_UNRESOLVED` preserves all physical and financial records.
- **AC-FR-027.4** Given an otherwise eligible purchase with existing payments, when deletion is attempted, then HTTP `400 PURCHASE_HAS_PAYMENTS` commits no layer or accounting change.

### D. Waste, adjustments and transfers

#### FR-028 — Standalone waste

Every new physical standalone disposal MUST consume FIFO acquisition cost and recognise ordinary waste through the 027 financial contract.

**Acceptance criteria**

- **AC-FR-028.1** Given F, when twelve pieces are discarded, then HTTP `200` posts 14.000 KWD ordinary waste, leaves eight pieces worth 16.000 KWD and creates no sale COGS.
- **AC-FR-028.2** Given C and sales auto-posting disabled, when all pieces are discarded, then HTTP `200` recognises 10.000 KWD ordinary waste and 0.008 KWD rounding debit.
- **AC-FR-028.3** Given Z, when two pieces are discarded, then HTTP `200` leaves three and records measured waste 0.000 KWD without unnecessary accounting rows.

#### FR-029 — Customer return as waste

A return classified as waste MUST first compensate the original sale's cost and then consume the same restored financial allocation.

The immediate disposal must not consume unrelated available FIFO supply.

**Acceptance criteria**

- **AC-FR-029.1** Given twenty unrelated pieces worth 30.000 KWD and two sold pieces whose original cost was 5.000 KWD, when those two return as waste, then HTTP `200` leaves the original twenty pieces and 30.000 KWD untouched, reverses 5.000 KWD COGS and records 5.000 KWD waste.
- **AC-FR-029.2** Given the original C sale, when all pieces return as waste, then HTTP `200` produces the two distinct 0.008 KWD pairs in §3.5 and final stock zero.
- **AC-FR-029.3** Given the original ordinary sale and return posting is suppressed under 027, when the same return-as-waste succeeds, then HTTP `200` retains 10.000 KWD measured waste, suppresses the linked ordinary cost legs together and still posts each required 5910 pair.
- **AC-FR-029.4** Given the waste disposition fails after the proposed receipt, when the operation rolls back, then HTTP `500 STOCK_POSTING_FAILED` or the applicable specific refusal preserves the original zero stock, zero refund and zero new waste.

#### FR-030 — Waste corrections

A permitted whole standalone-waste reversal MUST restore the exact historical acquisition and carrying amounts and reverse the original expense and rounding once.

**Acceptance criteria**

- **AC-FR-030.1** Given twelve pieces discarded from F for 14.000 KWD and the catalogue cost later changed to 5.000, when the disposal is reversed, then HTTP `200` restores twenty pieces worth 30.000 KWD and reverses 14.000 KWD.
- **AC-FR-030.2** Given C discarded in full, when the disposal is reversed, then HTTP `200` restores 24 pieces, 10.000 KWD acquisition, 10.008 KWD carrying value and a 0.008 KWD rounding credit.
- **AC-FR-030.3** Given conflicting serial ownership after disposal, when correction is attempted, then HTTP `409 WASTE_REVERSAL_CONFLICT` preserves the recognised waste and physical state.

#### FR-031 — Kitchen consumption ownership

The integrated 027 lifecycle MUST retain FIFO allocations for effective ingredient consumption through commercial void, reopen, reissue and disposal.

Only actual additional physical consumption may create a new FIFO issue.

**Acceptance criteria**

- **AC-FR-031.1** Given 0.750 kg consumed from K for 1.000 KWD, when the invoice is commercially voided and reissued without cooking again, then HTTP `200` on each eligible operation leaves 1.250 kg and 1.000 KWD effective ingredient COGS.
- **AC-FR-031.2** Given that consumption is subsequently classified as made and discarded, when withdrawal completes, then HTTP `200` leaves 1.250 kg, zero effective ingredient COGS and 1.000 KWD waste.
- **AC-FR-031.3** Given an unmade meal with no consumption, when the authorised user chooses “not made”, then HTTP `200` leaves 2.000 kg and zero new COGS or waste.
- **AC-FR-031.4** Given a confirmed made meal requiring a new 0.750 kg issue, when authorised disposal completes before settlement, then HTTP `200` leaves 1.250 kg and records 1.000 KWD waste once.

#### FR-032 — Manual and bulk stock adjustments

A decrease MUST consume FIFO layers. A genuine increase MUST create new supply using its authoritative adjustment valuation.

An absolute stock setting must apply only its signed physical difference.

**Acceptance criteria**

- **AC-FR-032.1** Given F, when stock is set to eight, then HTTP `200` issues twelve pieces for 14.000 KWD and leaves eight worth 16.000 KWD.
- **AC-FR-032.2** Given eight pieces worth 16.000 KWD, when three are added at an authoritative 1.500 each, then HTTP `200` leaves eleven worth 20.500 KWD.
- **AC-FR-032.3** Given an adjustment setting twenty pieces to twenty, when saved, then HTTP `200` creates no movement, layer, cost or 5910 pair.
- **AC-FR-032.4** Given an increase of three with no eligible cost evidence, when submitted, then HTTP `409 STOCK_LEDGER_INCONSISTENT` preserves the existing quantities and amounts.

#### FR-033 — Stock takes

A completed stock take MUST use the locked physical variance and actual FIFO cost of a shortage. A count-sheet estimate must never override the final posted amount.

**Acceptance criteria**

- **AC-FR-033.1** Given F and a count of eight, when the count completes, then HTTP `200` records a twelve-piece shortage costing 14.000 KWD and leaves eight worth 16.000 KWD.
- **AC-FR-033.2** Given the count was captured at twenty and an intervening sale reduces stock to eighteen, when completion is attempted, then HTTP `409 STALE_STOCK_COUNT` preserves the eighteen pieces and their remaining 28.000 KWD value.
- **AC-FR-033.3** Given an excess of two with authorised valuation of 1.500 each, when completion succeeds, then HTTP `200` creates new supply of two worth 3.000 KWD.

#### FR-034 — Transfer approval and shipment

Approval MUST reserve physical stock without financial consumption.

Shipment MUST consume source FIFO allocations and preserve those exact amounts in transit.

**Acceptance criteria**

- **AC-FR-034.1** Given T, when a twelve-piece transfer is approved, then HTTP `200` leaves A at twenty worth 30.000 KWD, reserves twelve and recognises zero transfer cost expense.
- **AC-FR-034.2** Given the approved transfer, when it ships, then HTTP `200` leaves A at eight worth 16.000 KWD and records twelve in transit worth 14.000 KWD.
- **AC-FR-034.3** Given the shipment has already occurred, when another unsupported shipment transition is attempted, then HTTP `400 INVALID_DOCUMENT_STATE` preserves the original in-transit allocation.

#### FR-035 — Transfer destination

A destination receipt MUST establish incoming FIFO segments carrying the exact financial allocation from shipment.

Destination ordering uses the destination receipt position. Shipment segment order is preserved within that receipt.

**Acceptance criteria**

- **AC-FR-035.1** Given T's twelve-piece shipment, when B receives it, then HTTP `200` shows B with five at 3.000, ten at 1.000 and two at 2.000, total seventeen worth 29.000 KWD.
- **AC-FR-035.2** Given that destination, when six pieces sell, then HTTP `200` consumes the original five at 3.000 and one transferred piece at 1.000, total 16.000 KWD, leaving eleven worth 13.000 KWD.
- **AC-FR-035.3** Given C ships before a catalogue change to 0.900, when received, then HTTP `200` establishes acquisition 10.000 KWD and carrying value 10.008 KWD with the original opposite 0.008 KWD rounding pair.

#### FR-036 — Transfer loss

A transfer shortfall MUST post full receipt followed by a separately identified negative adjustment against the affected shipment supply.

Existing destination stock must not finance the loss.

**Acceptance criteria**

- **AC-FR-036.1** Given B already holds five pieces at 3.000 and receives six transferred pieces costing 1.000 each, when one is documented lost, then HTTP `200` leaves ten pieces worth 20.000 KWD and recognises loss 1.000 KWD.
- **AC-FR-036.2** Given C, when three transferred pieces are lost, then HTTP `200` leaves 21 pieces, acquisition 8.750, carrying value 8.757, loss 1.250 and rounding debit 0.001 KWD.
- **AC-FR-036.3** Given a serialised shipment with an unidentifiable missing serial, when short receipt is submitted, then HTTP `400 SERIAL_SHORTFALL_NAMES_REQUIRED` leaves the shipment in transit with its original cost.

#### FR-037 — Transfer reversal

An eligible in-transit cancellation MUST compensate the original shipment allocation. A completed reverse transfer must follow the established reverse-transfer workflow.

**Acceptance criteria**

- **AC-FR-037.1** Given T's twelve-piece shipment still in transit, when cancelled, then HTTP `200` restores A to twenty worth 30.000 KWD and removes the 14.000 KWD in-transit value.
- **AC-FR-037.2** Given C shipped with a 0.008 KWD rounding debit, when cancelled in transit, then HTTP `200` restores 24 pieces and credits the original 5910 account by 0.008 KWD once.
- **AC-FR-037.3** Given a completed transfer with insufficient eligible destination supply for reversal, when reversal is attempted, then HTTP `400 INSUFFICIENT_STOCK` commits zero additional quantity or accounting effects.

### E. Batch, serial and negative-stock integration

#### FR-038 — Independent physical and financial allocation

Batch tracking activation, physical FEFO, explicit batch selection and valuation MUST remain independent under §2.5.

**Acceptance criteria**

- **AC-FR-038.1** Given B, when four pieces are sold automatically, then HTTP `200` records physical L2 consumption of four and financial consumption of four oldest units costing 4.000 KWD.
- **AC-FR-038.2** Given identical stock without batch tracking, when the same four sell, then HTTP `200` produces the same 4.000 KWD COGS and 26.000 KWD remaining acquisition value.
- **AC-FR-038.3** Given 24 pieces costing 10.000 KWD split between two batches, when all sell, then HTTP `200` produces one parent 0.008 KWD rounding debit and zero duplicate batch-level pairs.

#### FR-039 — Batch eligibility and serial identity

The financial queue MUST NOT override expiry, quarantine, manual lot entitlement, serial count or ownership checks.

**Acceptance criteria**

- **AC-FR-039.1** Given ten expired units and fourteen eligible units, when fifteen are requested even with negative authority, then HTTP `409 BATCH_EXPIRED` preserves all 24 and their financial supply.
- **AC-FR-039.2** Given five quarantined units worth 5.000 KWD and no eligible alternative, when two are requested, then HTTP `409 BATCH_QUARANTINED` preserves the five units.
- **AC-FR-039.3** Given a serial associated with L1 and an explicit incompatible L2 selection, when a 1.000 KWD-cost issue is attempted, then HTTP `400 BATCH_SERIAL_MISMATCH` preserves all financial allocations.

#### FR-040 — Reclassification without valuation

Identifying unknown stock, correcting batch composition, activating tracking and changing expiry metadata MUST NOT create or reprice financial inventory when physical quantity is unchanged.

**Acceptance criteria**

- **AC-FR-040.1** Given 24 unknown pieces carrying 10.000 KWD acquisition value, when ten are identified as L1, then HTTP `200` leaves 24 pieces, 10.000 KWD acquisition and zero new rounding or COGS.
- **AC-FR-040.2** Given twelve pieces worth 9.000 KWD, when optional batch tracking becomes active, then HTTP `200` preserves the single FIFO opening and prevents twelve additional financial units.

#### FR-041 — Negative-stock authority

Only the existing applicable server-verified 025 permission source may authorise a decrement beyond available stock.

At the reviewed baseline, this is the applicable active W06 POS register profile.

A mutable client flag, an unrelated enabled profile or a role name alone does not authorise a shortage.

**Acceptance criteria**

- **AC-FR-041.1** Given N, when the authorised POS sale posts, then HTTP `200` records all five pieces, −3.000 remaining and 5.000 KWD total initial COGS.
- **AC-FR-041.2** Given the same profile holder attempts a standalone five-piece disposal from two pieces, when submitted, then HTTP `400 INSUFFICIENT_STOCK` preserves two pieces and 2.000 KWD.
- **AC-FR-041.3** Given permission resolution is unavailable, when a shortage requires authority, then HTTP `503 PERMISSIONS_UNAVAILABLE` commits zero physical and financial effects.
- **AC-FR-041.4** Given two serialised units, when a third serialised unit is requested without valid identity, then the applicable HTTP `400 SERIAL_MISMATCH` or `400 UOM_SERIAL_COUNT_MISMATCH` prevents an invented serial deficit.

#### FR-042 — Explicit deficit allocations

Each authorised shortage MUST establish a separately identifiable cost deficit with original source, quantity, provisional basis and remaining unsettled entitlement.

A deficit must never appear as available positive stock.

**Acceptance criteria**

- **AC-FR-042.1** Given N, when five sell, then HTTP `200` records actual consumption two worth 2.000 KWD and a three-piece provisional allocation worth 3.000 KWD.
- **AC-FR-042.2** Given an existing −3.000 deficit, when an authorised user inspects inventory, then HTTP `200` reports −3.000, zero saleable physical availability and provisional valuation −3.000 KWD.
- **AC-FR-042.3** Given no established provisional cost, when the shortage would require three pieces, then HTTP `409 STOCK_LEDGER_INCONSISTENT` prevents an assumed zero-valued sale.

#### FR-043 — Oldest deficit settlement

Incoming eligible financial supply MUST settle outstanding deficit draws in the same source order as the applicable 026 settlement.

Only unmatched residual supply becomes a positive available layer.

**Acceptance criteria**

- **AC-FR-043.1** Given deficit D1 of three followed by D2 of two at provisional 1.000, when two pieces arrive at 1.500, then HTTP `200` settles two against D1, leaves D1 one and D2 two, stock −3.000 and additional effective cost 1.000 KWD under Q1-A.
- **AC-FR-043.2** Given that result, when five pieces arrive at 2.000, then HTTP `200` settles D1 one and D2 two and leaves two positive pieces worth 4.000 KWD.
- **AC-FR-043.3** Given two equivalent simultaneous replenishments, when both complete against one three-piece deficit, then HTTP `200` for each successful receipt leaves exactly three matched units, with no duplicated settlement.

#### FR-044 — Late acquisition cost

Under Q1-A, a settled deficit MUST retain an append-only difference between provisional and actual matched cost.

Closed historical periods and original commercial documents must remain unchanged.

**Acceptance criteria**

- **AC-FR-044.1** Given N, when five units arrive at 1.500, then HTTP `200` recognises additional COGS 1.500 KWD, leaves two worth 3.000 KWD and preserves original sale revenue 15.000 KWD.
- **AC-FR-044.2** Given N independently, when five units arrive at 0.750, then HTTP `200` credits COGS 0.750 KWD, leaves two worth 1.500 KWD and effective sale COGS 4.250 KWD.
- **AC-FR-044.3** Given the original sale period is closed and the new receipt period is open, when settlement succeeds, then HTTP `200` dates the 1.500 KWD adjustment in the eligible current period and leaves the closed-period voucher unchanged.
- **AC-FR-044.4** Given a previously received purchase at an authoritative 10.000 KWD cost, when its invoice confirms that same amount, then HTTP `200` creates no second receipt or late-cost adjustment.

#### FR-045 — Non-zero late valuation residual

The residual treatment specified in §3.8 MUST follow the owner-approved Q1 decision and be reconciled with 025 before implementation.

A purchase-price difference may never be classified as stock rounding.

**Acceptance criteria**

- **AC-FR-045.1** Given a 24-piece deficit at 0.400 and actual receipt C, when Q1-A settlement completes, then HTTP `200` recognises 0.400 KWD additional COGS and the separate 0.008 KWD valuation correction, leaving stock, Inventory and net 5910 zero.
- **AC-FR-045.2** Given the same quantities and actual cost 9.600 KWD, when settlement completes, then HTTP `200` creates zero additional COGS and zero rounding-correction entries.
- **AC-FR-045.3** Given a required dedicated account is unavailable, when a non-zero residual requires posting, then HTTP `409 STOCK_ROUNDING_ACCOUNT_UNAVAILABLE` rolls back the complete affected replenishment and settlement.
- **AC-FR-045.4** Given a provisional deficit with ordinary sale posting suppressed, when actual supply settles under the approved policy, then HTTP `200` retains measured cost differences without manufacturing an ordinary historical sale voucher. Required 025 accounting remains independently identifiable.

#### FR-046 — Customer compensation against deficits

Returns and voids against deficit-origin issues MUST release the original live settlement links before cancelling unmatched deficit quantities.

Effective cost compensation must include the attributable actual cost adjustments already recognised.

**Acceptance criteria**

- **AC-FR-046.1** Given N before any replenishment, when one unmatched deficit unit is returned for restock, then HTTP `200` increases physical stock from −3.000 to −2.000 and reverses 1.000 KWD provisional COGS.
- **AC-FR-046.2** Given N settled by five pieces at 1.500, when one settled deficit unit returns, then HTTP `200` increases stock from two to three, restores acquisition 1.500 KWD and reverses 1.000 KWD original cost plus 0.500 KWD effective adjustment.
- **AC-FR-046.3** Given N fully settled and no effective returns, when the five-piece sale is voided, then HTTP `200` restores seven pieces worth 9.500 KWD and reverses the effective 6.500 KWD COGS once.
- **AC-FR-046.4** Given an unmatched deficit unit and no positive supply, when returned as waste, then HTTP `400 INSUFFICIENT_STOCK` preserves −3.000 and the full commercial and financial entitlement.
- **AC-FR-046.5** Given a settled deficit-origin disposal requested at another warehouse under 027's recommended rule, when submitted, then HTTP `409 WASTE_DEFICIT_LOCATION_MISMATCH` leaves both warehouse balances and all settlement links unchanged.

#### FR-047 — Supplier compensation against settled supply

A supplier reversal MUST NOT silently release an active customer deficit settlement or remove already committed physical supply.

**Acceptance criteria**

- **AC-FR-047.1** Given five pieces received at 1.500 with three committed to deficit settlement and two free, when three are returned to the supplier, then HTTP `400 INSUFFICIENT_STOCK` preserves the two free pieces and 3.000 KWD remaining acquisition value.
- **AC-FR-047.2** Given the same fixture, when only the two free pieces return, then HTTP `201` leaves zero positive supply, records 3.000 KWD supplier credit and preserves the three effective settlements.
- **AC-FR-047.3** Given an eligible customer compensation releases a matched unit, when supplier eligibility is reevaluated, then HTTP `200` preview includes the actually restored unit and its 1.500 KWD cost once.

### F. Rounding and accounting

#### FR-048 — Exact cumulative cost allocation

Every fresh FIFO acquisition and issue MUST follow §3.1–3.3.

A movement crossing multiple layers must aggregate the exact allocated acquisition and carrying amounts.

**Acceptance criteria**

- **AC-FR-048.1** Given C, when all 24 issue individually, then HTTP `200` for each successful operation recognises exactly 10.000 KWD cumulative COGS and 10.008 KWD cumulative Inventory reduction.
- **AC-FR-048.2** Given C followed by six pieces at 1.000 each, when 26 sell together, then HTTP `200` recognises 12.000 KWD COGS, 12.008 KWD carrying reduction, one 0.008 KWD rounding debit and four pieces remaining.
- **AC-FR-048.3** Given two twelve-piece layers whose acquisition amounts are 5.000 and 5.500 KWD, when all 24 sell in one movement, then HTTP `200` records A 10.500, V 10.500 and no rounding pair because the two segment differences offset within that parent movement.

#### FR-049 — One movement-level rounding owner

Only the shared 025 accounting boundary MUST post each non-zero physical movement difference.

No additional independent rounding implementation may exist in sales, waste, transfer, recipe or purchase posting.

**Acceptance criteria**

- **AC-FR-049.1** Given C split across two physical lots and three financial allocation records, when one parent issue consumes all 24, then HTTP `200` produces one two-leg stock-rounding voucher for 0.008 KWD.
- **AC-FR-049.2** Given two separate opposite rounding movements of 0.008 KWD each, when they commit together, then HTTP `200` retains two vouchers and four legs, with zero net rounding.
- **AC-FR-049.3** Given a six-KWD carton of 24, when received and sold, then HTTP `200` records zero difference and zero rounding vouchers.

#### FR-050 — Dedicated account validation

Every required pair MUST validate the dedicated 5910 and Inventory settings before generic ordinary-account fallback or financial writes.

**Acceptance criteria**

- **AC-FR-050.1** Given zero stock, valid general rounding account 5900 and missing dedicated mapping, when C is received, then HTTP `409 STOCK_ROUNDING_ACCOUNT_UNAVAILABLE` leaves stock zero, supplier change zero and no GL rows.
- **AC-FR-050.2** Given a valid 5910 account number but an explicitly null mapping, when C is received, then the same HTTP `409 STOCK_ROUNDING_ACCOUNT_UNAVAILABLE` applies.
- **AC-FR-050.3** Given a foreign, inactive, ambiguous, group, wrong-currency or invalid-parent account, when the required pair is attempted, then HTTP `409 STOCK_ROUNDING_ACCOUNT_UNAVAILABLE` leaves both tenants unchanged.
- **AC-FR-050.4** Given an exact 6.000 KWD receipt of 24 with no required rounding pair and otherwise valid settings, when submitted, then HTTP `200` succeeds without requiring 5910.
- **AC-FR-050.5** Given valid rounding accounts but missing mandatory ordinary COGS configuration, when a normally posted 1.000 KWD sale cost requires it, then HTTP `400 GL_ACCOUNTS_MISSING` leaves stock unchanged.

#### FR-051 — Both signs of stock rounding

The system MUST handle acquisition values above and below the extension of the rounded unit cost.

**Acceptance criteria**

- **AC-FR-051.1** Given C, when received, then HTTP `200` records 10.000 KWD payable, Inventory debit 10.008 and 5910 credit 0.008 KWD.
- **AC-FR-051.2** Given C−, when received, then HTTP `200` records 11.000 KWD payable, Inventory debit 10.992 and 5910 debit 0.008 KWD.
- **AC-FR-051.3** Given C−, when all 24 sell, then HTTP `200` recognises 11.000 KWD COGS, credits Inventory 10.992 KWD and credits 5910 by 0.008 KWD, leaving zero balances.

#### FR-052 — Ordinary posting and rounding independence

Ordinary inventory and COGS postings MUST receive `A` once. The separate rounding pair brings the applicable Inventory effect to `V`.

**Acceptance criteria**

- **AC-FR-052.1** Given C and ordinary sales posting enabled, when all stock sells, then HTTP `200` debits COGS 10.000, debits 5910 0.008 and credits Inventory 10.008 KWD in total.
- **AC-FR-052.2** Given C and sales auto-posting disabled, when all stock sells, then HTTP `200` records measured COGS 10.000 and the independent 0.008 KWD rounding debit without an ordinary sale voucher.
- **AC-FR-052.3** Given ordinary purchases posting disabled, when C is received, then HTTP `200` records its exact acquisition and supplier document amount with only the required 0.008 KWD rounding pair under the applicable financial policy.
- **AC-FR-052.4** Given a twenty-four-piece issue whose ordinary cost preparation supplies 10.008 KWD instead of the proven 10.000 KWD, when authoritative validation runs, then HTTP `409 STOCK_LEDGER_INCONSISTENT` prevents duplicate recognition.

#### FR-053 — Historical account identity

Compensation MUST preserve the original account identities and amounts under 025 and 027, subject to required eligibility checks.

A later change of valid defaults must never redirect historical compensation.

**Acceptance criteria**

- **AC-FR-053.1** Given C sold and the valid Inventory default subsequently changes, when the sale is fully returned, then HTTP `200` restores 10.008 KWD through the original applicable accounts and reverses the saved 0.008 KWD rounding allocation.
- **AC-FR-053.2** Given the original necessary rounding account is now unusable, when compensation is attempted, then HTTP `409 STOCK_ROUNDING_ACCOUNT_UNAVAILABLE` preserves the original issue and zero new refund.
- **AC-FR-053.3** Given a proven pre-Q7 sale costing 6.000 KWD, when an eligible full return occurs, then HTTP `200` restores 6.000 KWD with A equal to V and zero invented rounding.

#### FR-054 — Currency precision

All FIFO, adjustment and compensation calculations MUST use the company's currency precision while retaining scale-three storage.

**Acceptance criteria**

- **AC-FR-054.1** Given 10.000 KWD for 24 pieces, when posted, then HTTP `200` produces a rounded unit cost 0.417 and difference +0.008 KWD.
- **AC-FR-054.2** Given 10.00 SAR for 24 pieces, when posted, then HTTP `200` produces a unit cost of 0.42 SAR, A 10.00, V 10.08 and a 0.08 SAR rounding credit.
- **AC-FR-054.3** Given that SAR receipt, when one then 23 pieces sell, then HTTP `200` twice recognises 0.42 and 9.58 SAR COGS and cumulative rounding debit 0.08 SAR, leaving zero inventory.

### G. Integrity, replay and concurrency

#### FR-055 — Atomic business posting

The full operation MUST commit or roll back physical stock, FIFO allocations, batch and serial effects, commercial documents, tender effects, ordinary accounting, rounding and audit evidence together.

**Acceptance criteria**

- **AC-FR-055.1** Given F, when financial posting fails after allocating twelve units, then HTTP `500 GL_POSTING_FAILED` leaves twenty pieces, 30.000 KWD acquisition value and zero committed invoice, payment or allocation.
- **AC-FR-055.2** Given C, when the second rounding leg fails during receipt, then HTTP `500 GL_POSTING_FAILED` leaves zero pieces and zero supplier or GL effects.
- **AC-FR-055.3** Given a transfer write fails after its first proposed layer, when processing ends, then HTTP `500 STOCK_POSTING_FAILED` leaves both warehouses and transit evidence unchanged.

#### FR-056 — Replay and duplicate prevention

The existing document and posting identities MUST uniquely own their financial allocations.

A successful supported replay returns its original cost evidence without recalculation.

**Acceptance criteria**

- **AC-FR-056.1** Given a twelve-piece sale from F, when the identical supported operation is replayed after a new receipt, then HTTP `200` returns the original 14.000 KWD cost and creates zero additional allocations.
- **AC-FR-056.2** Given the committed stock posting identity, when the same generic identity requests thirteen pieces, then HTTP `409 IDEMPOTENCY_CONFLICT` preserves the twelve-piece allocation.
- **AC-FR-056.3** Given a keyed W13 invoice, when its existing key is reused with different source quantities, then HTTP `400 UOM_SNAPSHOT_INVALID` preserves the original receipt and cost allocation.
- **AC-FR-056.4** Given a route using the existing HTTP idempotency contract, when the same key carries a changed body, then HTTP `422 IDEMPOTENCY_CONFLICT` preserves all committed amounts.

#### FR-057 — Concurrent consumption

Competing stock writers MUST observe a serially consistent financial order and may never consume the same remaining quantity twice.

**Acceptance criteria**

- **AC-FR-057.1** Given F, when two concurrent sales each demand twelve without negative authority, then one returns HTTP `200` for 14.000 KWD COGS and the other HTTP `400 INSUFFICIENT_STOCK`, leaving eight worth 16.000 KWD.
- **AC-FR-057.2** Given F, when two concurrent sales consume seven and nine successfully, then both return HTTP `200`, combined cost is 22.000 KWD and four pieces remain worth 8.000 KWD regardless of execution order.
- **AC-FR-057.3** Given competing sale and waste operations requesting twelve each from F, when both complete, then exactly one succeeds, one returns HTTP `400 INSUFFICIENT_STOCK` and total recognised inventory reduction is 14.000 KWD.
- **AC-FR-057.4** Given unresolved stock contention, when the applicable lock timeout expires, then HTTP `503 STOCK_LOCK_TIMEOUT` commits zero partial effects.

#### FR-058 — Reservation integrity

The station MUST use the complete 025 and 026 reservation calculation before committing financial consumption.

Only the verified fulfilment share may be released.

**Acceptance criteria**

- **AC-FR-058.1** Given twenty pieces worth 30.000 KWD with twelve reserved for another order, when an ordinary sale requests nine, then HTTP `400 INSUFFICIENT_STOCK` preserves twenty pieces and the entire reservation.
- **AC-FR-058.2** Given that reservation, when the owning order fulfils twelve, then HTTP `200` recognises 14.000 KWD COGS, leaves eight units worth 16.000 KWD and releases its reservation once.
- **AC-FR-058.3** Given a competing transfer and a held sale, when one commitment is released, then HTTP `200` preserves the other commitment and produces 0.000 KWD additional financial effects.

#### FR-059 — Read-only valuation evidence

Clients MUST NOT supply authoritative FIFO ordering, financial allocation, deficit valuation, movement cost, rounding difference or accounting identity through an operational stock request.

**Acceptance criteria**

- **AC-FR-059.1** Given F, when a cashier submits a twelve-piece sale with a client-selected COGS of 1.000 KWD, then HTTP `400 STOCK_LEDGER_FIELDS_READ_ONLY` preserves twenty pieces and 30.000 KWD.
- **AC-FR-059.2** Given C, when a client submits `D = 0.000` or an alternative rounding account, then HTTP `400 STOCK_LEDGER_FIELDS_READ_ONLY` commits zero physical and financial effects.
- **AC-FR-059.3** Given a valid inventory operation with a commercial total off by 0.001 KWD, when submitted, then HTTP `400 TOTAL_MISMATCH` or the inherited `400 UOM_TOTAL_MISMATCH` preserves the complete financial queue.

#### FR-060 — Immutable financial history

Posted layer origins, consumption evidence, compensation evidence and settlement adjustments MUST remain auditable after depletion, correction, source deletion or account changes.

**Acceptance criteria**

- **AC-FR-060.1** Given F fully consumed for 30.000 KWD, when authorised history is requested, then HTTP `200` shows both exhausted layers and all original allocations.
- **AC-FR-060.2** Given a warehouse with zero current stock but historical FIFO allocations worth 30.000 KWD, when ordinary deletion would destroy that identity, then HTTP `409 RESOURCE_HAS_HISTORY` preserves all records.
- **AC-FR-060.3** Given an eligible purchase deletion, when history is reopened, then HTTP `200` identifies the original purchase ID, number, acquisition amount and compensating event independently of the deleted document.

### H. Reporting, permissions and reconciliation

#### FR-061 — Remaining inventory value

Stock reports MUST distinguish the remaining acquisition amount, rounded carrying value and signed deficit exposure.

They must not multiply the current item price by aggregate stock to reconstruct FIFO value.

**Acceptance criteria**

- **AC-FR-061.1** Given F after a twelve-piece sale, when stock balance opens, then HTTP `200` shows eight pieces and remaining acquisition value 16.000 KWD.
- **AC-FR-061.2** Given C after one piece sells, when balance opens, then HTTP `200` shows 23 pieces, remaining acquisition 9.583 KWD and carrying value 9.591 KWD.
- **AC-FR-061.3** Given N before settlement, when inventory valuation opens, then HTTP `200` shows zero positive supply, −3.000 units and −3.000 KWD provisional exposure.
- **AC-FR-061.4** Given A holds ten pieces worth 10.000 and B holds ten worth 20.000, when a permitted company-wide report opens, then HTTP `200` shows twenty pieces and 30.000 KWD combined acquisition value without merging the order of their queues.

#### FR-062 — Historical profitability

Actual COGS in item profitability, margin analysis, food-cost analysis and associated exports MUST use effective recognised historical cost.

Sale returns and approved subsequent cost adjustments must be included with their proper signs and dates.

**Acceptance criteria**

- **AC-FR-062.1** Given twelve pieces sold from F, when reports open, then HTTP `200` shows 36.000 KWD revenue, 14.000 KWD COGS and 22.000 KWD gross profit.
- **AC-FR-062.2** Given that sale and a six-piece return costing 7.000 KWD, when reports open, then HTTP `200` shows 18.000 KWD net revenue, 7.000 KWD net COGS and 11.000 KWD gross profit.
- **AC-FR-062.3** Given an ingredient consumption of 1.000 KWD reclassified entirely as waste, when food and financial reports open, then HTTP `200` shows 1.000 KWD waste and zero remaining ingredient COGS for that component.

#### FR-063 — Financial statement classification

Financial reports MUST distinguish ordinary COGS, recognised waste, stock valuation rounding, applicable purchase variances and late cost adjustments.

The financial statement must use actual posted ledger evidence.

**Acceptance criteria**

- **AC-FR-063.1** Given C sold in full, when profit and loss opens, then HTTP `200` shows ordinary COGS 10.000 KWD with the receipt and sale rounding entries identifiable separately.
- **AC-FR-063.2** Given C fully returned as waste, when profit and loss opens, then HTTP `200` shows effective sale COGS zero and 10.000 KWD recognised waste without duplicating the opposite rounding entries.
- **AC-FR-063.3** Given a recognised late adjustment of 1.500 KWD in the current period against a closed prior-period sale, when both periods are compared, then HTTP `200` preserves the original period and shows the adjustment once in the current period.
- **AC-FR-063.4** Given ordinary posting was suppressed, when comparing operational and accounting reports, then HTTP `200` identifies the measured cost and suppression status without presenting it as a posted GL expense.

#### FR-064 — Layer traceability

Authorised users MUST be able to trace a movement to its financial origins, allocation quantities, exact amounts, batch references, compensation history and relevant accounting entries.

**Acceptance criteria**

- **AC-FR-064.1** Given F and a twelve-piece sale, when its cost detail opens, then HTTP `200` shows receipt contributions of ten pieces for 10.000 KWD and two for 4.000 KWD.
- **AC-FR-064.2** Given B and the first four-piece sale, when cost detail opens, then HTTP `200` shows physical L2 consumption and the older 4.000 KWD financial allocation as separate facts.
- **AC-FR-064.3** Given a fully settled deficit draw, when its cost detail opens, then HTTP `200` shows the proposed 3.000 KWD provisional cost, 4.500 KWD matched actual cost and 1.500 KWD adjustment.

#### FR-065 — Independent reconciliation

An authorised audit MUST independently verify physical stock, financial quantity, acquisition amount, carrying amount, deficit ownership, original compensation entitlement and applicable GL evidence.

The audit must never automatically repair financial history.

**Acceptance criteria**

- **AC-FR-065.1** Given F after twelve sell, when reconciliation runs, then HTTP `200` reports eight physical units, eight financial units, 16.000 KWD remaining value and zero mismatches.
- **AC-FR-065.2** Given physical stock eight and financial supply seven, when reconciliation runs, then HTTP `200` reports an exact one-piece mismatch without changing either balance.
- **AC-FR-065.3** Given a 0.001 KWD discrepancy between allocated and recorded acquisition cost, when audited, then HTTP `200` reports the exact 0.001 KWD difference.
- **AC-FR-065.4** Given a duplicated 0.008 KWD rounding voucher in an isolated fixture, when audited, then HTTP `200` identifies the duplicate, the originating movement and the excess 0.008 KWD.
- **AC-FR-065.5** Given a legitimate three-piece negative balance with three outstanding deficit units, when reconciliation runs, then HTTP `200` reports negative stock separately and zero false quantity mismatches.

#### FR-066 — Cost permissions and branch scope

FIFO costing MUST execute for authorised stock operations regardless of whether the actor may view acquisition costs.

Cost details must only be disclosed under the applicable existing reporting and financial permissions.

**Acceptance criteria**

- **AC-FR-066.1** Given a cashier permitted to sell without financial reporting access, when twelve pieces sell from F, then HTTP `200` records 14.000 KWD COGS without exposing internal layer costs to that cashier.
- **AC-FR-066.2** Given the same cashier, when detailed FIFO cost history is requested, then HTTP `403 FORBIDDEN` returns no acquisition values.
- **AC-FR-066.3** Given a branch-A-only accountant and inventory in A worth 10.000 and B worth 20.000 KWD, when authorised A history opens, then HTTP `200` exposes only A's 10.000 KWD.
- **AC-FR-066.4** Given explicit selection of unauthorised branch B, when submitted, then HTTP `403 BRANCH_OUT_OF_SCOPE` discloses no inventory totals.
- **AC-FR-066.5** Given an unauthenticated request, when any protected detail is requested, then HTTP `401 UNAUTHORIZED` returns no financial evidence.

#### FR-067 — Export integrity

Applicable exports MUST reproduce the authorised visible scope, exact quantities, currency, original cost, compensation, adjustment and remaining valuation.

**Acceptance criteria**

- **AC-FR-067.1** Given a twelve-piece sale from F, when exported, then HTTP `200` preserves 12.000 quantity, 36.000 revenue, 14.000 COGS and 22.000 KWD profit.
- **AC-FR-067.2** Given C after one sale, when exported, then HTTP `200` preserves acquisition 9.583, carrying value 9.591 and remaining difference 0.008 KWD without truncating to two decimals.
- **AC-FR-067.3** Given branch-restricted access, when exported, then HTTP `200` includes no unauthorised row, cost, receipt identity or aggregate contribution.

#### FR-068 — Arabic and English presentation

Any affected merchant-facing presentation MUST support Arabic RTL and English LTR, tenant-local dates, Latin digits, correct company currency and the project's responsive requirements.

**Acceptance criteria**

- **AC-FR-068.1** Given C after one issue, when viewed in both supported languages, then HTTP `200` presents 23.000 pieces, 9.583 KWD acquisition and 9.591 KWD carrying value without ambiguity.
- **AC-FR-068.2** Given the same details at 390, 820, 1024 and 1440 px, when each direction is displayed, then all required columns remain available, no page-level horizontal overflow occurs and mobile/tablet interactions meet the applicable 44 px target rule.
- **AC-FR-068.3** Given a tenant-local midnight crossing between receipt and sale, when history opens, then HTTP `200` shows tenant-local display dates while preserving the authoritative FIFO posting sequence.

### I. Cutover and compatibility

#### FR-069 — Cutover valuation source

An opening MUST use the authoritative current warehouse valuation established immediately before FIFO activation.

Use the integrated exact valuation evidence where available. Use the existing proven stored valuation rate only where a finer authoritative basis does not exist.

A stored zero must be distinguishable from absence. A conflicting unresolved valuation must not be guessed from selling price, arbitrary historical receipts or a default zero.

**Acceptance criteria**

- **AC-FR-069.1** Given L, when cutover completes, then one twelve-piece opening retains 9.000 KWD with no financial adjustment.
- **AC-FR-069.2** Given 24 pieces with preserved exact valuation 10.000 KWD and established carrying value 10.008 KWD, when cutover completes, then those two magnitudes remain separately available without creating another 0.008 KWD pair.
- **AC-FR-069.3** Given only a proven stored valuation of 0.417 KWD for 24 legacy pieces with no finer cost evidence, when cutover completes, then the opening acquisition and carrying values both equal 10.008 KWD and no historical rounding is invented.
- **AC-FR-069.4** Given conflicting unresolvable valuation evidence, when the affected key is validated, then HTTP `409 FIFO_OPENING_VALUATION_UNRESOLVED` prevents activation for that unresolved scope.

#### FR-070 — Zero and negative openings

Zero balances MUST establish the FIFO boundary without a positive layer. Negative balances MUST establish opening deficits without invented sale or receipt identities.

**Acceptance criteria**

- **AC-FR-070.1** Given zero stock, when cutover completes, then HTTP `200` reports zero positive layers and 0.000 KWD value.
- **AC-FR-070.2** Given −3.000 pieces at 0.750, when cutover completes, then HTTP `200` reports one opening deficit of three and −2.250 KWD exposure without historical COGS.
- **AC-FR-070.3** Given that opening deficit, when five arrive at 0.750, then HTTP `200` settles three, leaves two worth 1.500 KWD and creates no fabricated historical sale.

#### FR-071 — Historical documents and pre-FIFO returns

Historical invoices and movements MUST retain their established historical cost evidence.

A pre-FIFO return shall use the original historical cost wherever available. A genuinely legacy operation without such evidence retains its applicable earlier-station treatment and explicit availability classification.

**Acceptance criteria**

- **AC-FR-071.1** Given a pre-FIFO sale of 24 pieces with proven cost 6.000 KWD, when three return after cutover, then HTTP `200` restores three units worth 0.750 KWD and reverses the corresponding historical cost.
- **AC-FR-071.2** Given an original pre-Q7 cost of 6.000 KWD, when its full return posts, then HTTP `200` restores twenty-four units with zero fabricated 5910 entries.
- **AC-FR-071.3** Given authenticated historical evidence with no recorded cost, when history opens, then HTTP `200` labels the cost unavailable and never substitutes today's catalogue price.
- **AC-FR-071.4** Given a post-cutover issue missing mandatory FIFO evidence, when compensation is requested, then HTTP `409 STOCK_LEDGER_INCONSISTENT` preserves all stock and financial effects.

#### FR-072 — Safe activation and idempotence

FIFO activation MUST establish an exact boundary between prior valuation and subsequent financial allocations.

No operation may fall between the opening snapshot and initial FIFO posting.

**Acceptance criteria**

- **AC-FR-072.1** Given twelve pieces at 0.750, when activation and a three-piece sale occur concurrently, then the result corresponds to one serial order, leaving nine worth 6.750 KWD and exactly one 2.250 KWD consumption.
- **AC-FR-072.2** Given completed activation, when the migration data operation repeats, then opening identities, quantities and acquisition values remain unchanged.
- **AC-FR-072.3** Given a failed activation before completion, when the operation retries successfully, then no duplicate opening or unallocated physical movement remains.

#### FR-073 — Tenant erasure and historical preservation

Ordinary operations MUST preserve protected FIFO evidence. The existing privileged tenant-erasure boundary must remove only the selected tenant's complete dependent evidence.

**Acceptance criteria**

- **AC-FR-073.1** Given T1 has 10.000 KWD and T2 has 20.000 KWD FIFO inventory, when the existing authorised erasure boundary removes T1 in an isolated test, then T2 retains every quantity, cost, source and account relationship.
- **AC-FR-073.2** Given an ordinary request attempting to delete a financially referenced warehouse, when submitted, then HTTP `409 RESOURCE_HAS_HISTORY` preserves its financial history.

---

## 6. Writer coverage

The 025 writer inventory remains the minimum integration coverage.

Every applicable writer must establish, consume, compensate, transfer, preserve or explicitly avoid FIFO evidence according to its physical behaviour.

| Writer | Operation | Required FIFO behaviour | Representative acceptance |
| --- | --- | --- | --- |
| W01 | Item creation | Opening financial supply for actual starting stock | 10 units at 2.000 establish 20.000 KWD, no duplicate opening voucher |
| W02 | Warehouse stock change | FIFO decrease, valued increase | F reduced to eight costs 14.000 |
| W03 | Bulk stock adjustment | Actual signed differences per key | Twelve-unit decrease costs 14.000 |
| W04 | Stock-take completion | Locked FIFO shortage or valued surplus | F counted at eight leaves 16.000 |
| W05 | Stock transfer | Carried shipment amounts, destination segments, loss and cancellation | Twelve from F carry 14.000 |
| W06 | Sale finalisation | Actual FIFO consumption and original compensation | Twelve from F cost 14.000 |
| W07 | Sale void | Exact eligible cost restoration | Full void restores F to 30.000 |
| W08 | Recipe and split settlement | Ingredient FIFO consumption once | K consumes 0.750 kg for 1.000 |
| W09 | Layaway completion | Consume at fulfilment | Twelve from F cost 14.000 |
| W10 | Sales-order reservation | No financial issue until physical fulfilment | Reserve twelve, value remains 30.000 |
| W11 | Sales-order invoice | Actual FIFO cost of fulfilled quantities | Twelve cost 14.000 |
| W12 | PO receipt | Incoming acquisition supply once | Twelve for 3.000 |
| W13 | PO invoice | Stock only when newly received | Previously received amount creates no second layer |
| W14 | Receipt cancellation | Eligible source compensation | Four at 1.250 remove 5.000 |
| W15 | Purchase submission, cancellation, deletion | Receipt ownership, original financial compensation | Ten at 1.250 establish or reverse 12.500 |
| W16 | Supplier return | Original entitlement and approved acquisition variance handling | Two at 1.250 credit 2.500 |
| W17 | Work-order invoice | Actual part cost and WIP ownership | Twelve from F cost 14.000 |
| W18 | Work-order cancellation | Restore previously consumed part costs | Restore 14.000 once |
| W19 | Warehouse deletion | Retain financial history | HTTP `409 RESOURCE_HAS_HISTORY` |
| W20 | Privileged tenant erasure | Scoped complete dependent removal | T2 inventory remains unchanged |
| 027 standalone | Physical waste | FIFO acquisition expense | Twelve from F cost 14.000 |
| 027 customer disposition | Return as waste | Compensate and dispose of the same allocation | C returns and disposes at 10.000 |
| 027 correction | Standalone reversal | Restore original acquisition and carrying amounts | C restores 10.000/10.008 |
| 027 kitchen | Withdrawal, reopen, replacement | Preserve or reclassify effective ingredient ownership | K costs 1.000 once |

Any additional physical writer discovered during integration is subject to the same financial coverage requirement.

A station cannot pass acceptance while an applicable writer continues bypassing FIFO.

---

## 7. Key Entities *(mandatory)*

### 7.1 FIFO valuation boundary

The point at which one tenant's affected inventory enters FIFO.

Key attributes:

- Tenant identity.
- Effective activation position and timestamp.
- Applicable company currency.
- Verified opening quantities and valuation source.
- Completion and reconciliation outcome.
- Historical availability classification.

The boundary distinguishes existing historical evidence from subsequent mandatory FIFO evidence.

### 7.2 FIFO cost layer

An identifiable financial supply of an item in a warehouse.

Key attributes:

- Tenant, item and warehouse.
- Origin type and durable source identity.
- Authoritative movement position and source ordinal.
- Original base quantity.
- Original exact acquisition amount and ratio.
- Rounded unit amount and original carrying value.
- Remaining quantity and corresponding remaining acquisition and carrying amounts.
- Currency.
- Original or carried allocation lineage.
- Opening, acquired, returned, transferred or adjusted origin.
- Exhaustion and compensation evidence.

A depleted layer remains available for audit.

### 7.3 FIFO issue allocation

The attributable financial segment consumed by a physical movement.

Key attributes:

- Parent movement.
- Financial layer or authorised deficit origin.
- Consumed quantity.
- Allocation interval.
- Acquisition amount `Aᵢ`.
- Carrying amount `Vᵢ`.
- Original sale, part, ingredient, waste or transfer line.
- Effective compensation quantity and amounts.
- Currency and posting identity.

One movement may require several issue allocations.

### 7.4 Historical cost entitlement

The bounded cost attached to an original commercial or operational issue.

Key attributes:

- Original document and line.
- Base quantity.
- Historical acquisition cost.
- Original carrying value.
- Original rounding allocation.
- Original recognised or suppressed accounting policy.
- Historical account identities.
- Active compensations.
- Remaining entitlement.
- Effective subsequent adjustment amounts.

### 7.5 Financial deficit

The outstanding provisional cost of an authorised negative-stock quantity.

Key attributes:

- Original movement or cutover identity.
- Tenant, item and warehouse.
- Original shortage quantity.
- Provisional acquisition and carrying basis.
- Outstanding quantity.
- Settling receipts.
- Released and compensated shares.
- Effective cost status.

It must not represent sellable stock.

### 7.6 Deficit settlement

An immutable relationship between an original deficit and the incoming supply that satisfies it.

Key attributes:

- Deficit identity.
- Incoming source allocation.
- Matched quantity.
- Original provisional amounts.
- Actual acquisition and carrying amounts.
- Applicable cost adjustment and rounding treatment.
- Settlement order.
- Effective release or compensation evidence.

### 7.7 Transfer cost allocation

Financial inventory held between source shipment and destination receipt.

Key attributes:

- Transfer, source and destination.
- Original FIFO allocation identities.
- In-transit quantity and amounts.
- Destination receipt segments.
- Loss, cancellation and reverse-transfer evidence.
- Original currency and rounding amounts.

### 7.8 Valuation correction

An append-only financial adjustment linked to an original recognised cost, when authorised by the applicable owner decision.

Key attributes:

- Original cost entitlement.
- Reason and initiating source.
- Signed acquisition-cost adjustment.
- Signed carrying-value adjustment.
- Approved accounting classification.
- Effective accounting period.
- Original and compensating voucher identities.
- Posting or suppression status.
- Unique adjustment identity.

A valuation correction must not create fictitious inventory quantity.

### 7.9 Reconciliation result

An independent comparison of physical inventory, financial coverage and accounting outcomes.

Key attributes:

- Tenant and permitted scope.
- Item and warehouse.
- Measurement boundary.
- Expected and actual physical quantity.
- Remaining positive and deficit quantities.
- Acquisition and carrying amounts.
- Expected and observed rounding.
- Applicable ordinary postings.
- Differences and severity.
- Source references and historical availability.

### 7.10 Existing entity relationships

| Existing entity | FIFO relationship |
| --- | --- |
| `items` | Product identity and indicative commercial cost |
| `warehouse_stock` | Operational physical balance |
| `stock_movements` | Authoritative physical event and movement-level valuation |
| `sale_items` | Original `line_cogs` and actual `returned_cogs` |
| Purchase and receipt lines | Acquisition source and supplier entitlement |
| Batch positions and allocations | Independent physical composition and ownership |
| Serial movements | Physical serial lineage |
| Restaurant bill parts | Commercial and physical share ownership |
| Recipe consumption evidence | Ingredient recognition ownership |
| Waste and correction evidence | Disposal allocation and expense ownership |
| Accounting settings | Explicit eligible ordinary and dedicated 5910 mappings |
| GL entries | Ordinary recognition, valuation rounding and authorised corrections |

---

## 8. Financial and quantity invariants

These invariants apply after every successful operation.

### 8.1 Quantity conservation

For each tenant, item and warehouse:

```text
Physical on-hand quantity
    = sum of remaining positive financial quantities
    − sum of outstanding financial deficit quantities
```

For a batch-tracked item:

```text
Physical on-hand quantity
    = sum of physical batch positions
    = net financial quantity
    = latest authoritative stock-ledger balance
```

Goods in transit are excluded from both warehouses' on-hand quantity until received or compensated.

### 8.2 Acquisition conservation

For each financial supply:

```text
Original acquisition amount
    = effective consumed acquisition amount
    + remaining acquisition amount
    + applicable independently evidenced outgoing compensation
```

Transferred value must be permitted only once in the corresponding company-wide conservation calculation.

Linked restoration and reversal evidence must be included with the appropriate sign.

### 8.3 Carrying-value conservation

Each layer must exhaust its exact allocated carrying amount.

```text
Remaining rounded carrying value
    = remaining acquisition amount
    + remaining signed valuation difference
```

A known zero-quantity layer must have zero unallocated acquisition and carrying amounts.

### 8.4 Movement rounding conservation

For each physical movement:

```text
A = sum of its authoritative financial acquisition allocations
V = sum of its authoritative financial carrying allocations
D = s × (V − A)
```

Where `D ≠ 0`, there must be exactly one eligible station 6.2 pair for that movement.

Where `D = 0`, no movement-rounding GL row is permitted.

A future approved monetary correction must have its own distinct identity and must never duplicate a physical movement pair.

### 8.5 Commercial independence

FIFO must never change the following solely because acquisition costs changed.

- Original selling price.
- Discount entitlement.
- Tax calculation.
- Refundable commercial amount.
- Tender limits.
- Cash drawer amount.
- Supplier invoice obligation.
- Customer receivable.
- Customer advance.
- Gift-card or loyalty entitlement.

### 8.6 Accounting ownership

Each recognised inventory cost component has exactly one applicable ordinary financial owner.

Examples include direct COGS, WIP, waste, adjustment expense and goods in transit.

An already recognised ingredient cost may be reclassified without issuing stock again.

A document-level voucher reversal must never independently reverse the same rounding voucher already compensated by 025.

### 8.7 Reconciliation with opening and suppressed posting

Inventory carrying value and the GL must reconcile through a documented bridge containing:

- Verified pre-cutover opening differences.
- Actual ordinarily posted inventory movements.
- Independently posted station 6.2 pairs.
- Document auto-posting suppressions.
- Goods in transit.
- Approved cost corrections.
- Eligible compensation and reclassification effects.

A legitimate inherited difference must remain separately identifiable.

No unexplained new difference of even 0.001 KWD is acceptable.

---

## 9. Lock Order

Station 6.5 MUST extend `docs/pospay/LOCK_ORDER.md`, 018 §6, 025 FR-027–034, 026 lock ordering and the integrated 027 lock sequence.

All locks must be acquired in one deterministic order within the existing business transaction.

| Order | Resource | Station 6.5 requirement |
| --- | --- | --- |
| 1 | `pos_opening_entries` | Lock applicable cash or kitchen shift first |
| 2 | POS branch-bills advisory locks | Ascending branch identity |
| 3 | Salon service-deposit advisory lock | Existing tenant and appointment ordering |
| 4 | Source documents | Preserve 018 source ordering, restaurant order and table ordering, split ancestry, kitchen ownership, orders, estimates, supplier sources, receipts, recipes, transfer and count documents |
| 5 | `work_orders` and parts | Preserve existing work-order precedence |
| 6 | `sales`, original lines, active returns, purchases and commercial allocations | Preserve original document and compensation ownership |
| 6a | Waste sources and correction evidence | Preserve 027 source ordering |
| 7 | `users` | Actor, staff, original performers and approvals |
| 8 | `customers`, suppliers and other applicable scoped parents | Existing tenant-reference order |
| 9 | `gift_cards` | Existing payment and refund order |
| 10 | Document-number advisory locks | Existing series ordering |
| 10a | Inventory namespace keys | Existing sorted tenant inventory identities |
| 11a | `items` | Ascending item identity, strongest required mode first |
| 11b | `units_of_measure`, then `item_units` | Existing vocabulary and conversion ordering |
| 11c | Stock-key advisory locks, then `warehouse_stock` | All affected keys, including absent keys, sorted by tenant, item and warehouse |
| 11c.1 | Batch tracking, positions and independent batch evidence | Existing canonical 026 ordering |
| **11c.2** | **FIFO valuation boundary and financial evidence** | **Complete sorted FIFO protection described below** |
| 11d | Serial identities, serial movements and existing cost history | Preserve existing 018 and 026 ordering |
| 12 | `tenant_usage` | Includes implicit storage-trigger effects |
| 13 | Accounting settings, `fiscal_years`, `chart_of_accounts` | Complete declared ordinary, compensation, rounding, waste, WIP and approved adjustment union |
| Commit | Publication | Publish permitted inventory, financial, sale, transfer and waste updates only after commit |

### 9.1 FIFO sub-order at 11c.2

For all affected keys:

1. Protect the FIFO activation boundary and corresponding financial stock identity.
2. Lock existing financial supply layers in ascending `(tenant, item, warehouse, posting position, source ordinal, identity)` order.
3. Lock outstanding financial deficits in ascending original posting order.
4. Lock transfer cost ownership in ascending transfer and allocation identity.
5. Lock applicable historical issue allocations and compensation entitlements in stable source and identity order.
6. Lock settlement links and valuation-correction ownership in stable origin and identity order.
7. Revalidate quantity, availability, entitlement and financial coverage against previously protected sources.

Lock ordering determines acquisition safety. FIFO calculation uses authoritative posting position after the required rows are protected.

### 9.2 Locking rules

- Discover the complete affected stock-key set before the first physical or financial mutation.
- Include products, ingredients, source and destination locations, historical compensation keys, deficit settlements and applicable waste evidence.
- Include both warehouses for an authorised cross-location return.
- Protect missing financial identities under the same stock-key protection as existing identities.
- Protect all competing reservation sources before authoritative availability evaluation.
- Recheck the proposed layers after waiting for locks.
- If required source membership or valuation evidence changes, restart discovery from the beginning.
- Never acquire a previously skipped commercial parent after financial inventory locks.
- Never insert a tracked layer, allocation, accounting reference or movement before the complete inventory lock set is protected.
- Preserve deferred handling of account references so their foreign keys cannot introduce early account locks.
- Declare all ordinary postings, original-account reversals, rounding pairs, WIP effects and applicable cost adjustments before the first GL write.
- Lock scoped accounting settings, fiscal years with `FOR KEY SHARE`, then accounts and required parents with `FOR NO KEY UPDATE` in stable identity order.
- Preserve the existing lock timeout and concurrency response contract.
- Never return a successful operation whose financial allocation belongs to an earlier rolled-back attempt.

### 9.3 Concurrency acceptance

| Race | Given | Required result |
| --- | --- | --- |
| Sale versus sale | F, demand twelve each | One 14.000 KWD success, one `400 INSUFFICIENT_STOCK`, eight remaining |
| Sale versus waste | F, demand twelve each | One issue only, eight remaining |
| Sale versus receipt | Ten at 1.000, simultaneous sale twelve and receipt five at 2.000 | Valid serial outcome, with success costing 14.000 if receipt wins or refusal if the unauthorised sale wins |
| Return versus void | One sale with 10.000 KWD original cost | No duplicate restoration or rounding |
| Return versus return | Six remaining returnable units, concurrent claims four each | At most six units and their actual cost compensated |
| Receipt versus deficit settlement | Three provisional units and two incoming receipts | Exactly three matched units |
| Supplier return versus customer compensation | Previously settled physical supply | Only the serially eligible source quantity is removed |
| Opposing transfers | A and B, transfers submitted in opposite directions | Stable lock order and conserved company acquisition value |
| Transfer receipt versus sale | B receives transferred layers while checkout consumes existing stock | One consistent destination posting order |
| Split versus ordinary settlement | One effective recipe demand of 0.750 kg from K | 1.000 KWD effective ingredient cost once |
| Waste correction versus reissue | Previously discarded inventory | Original ownership restored or a stable conflict |
| Cutover versus sale | L and a three-piece sale | Nine remaining worth 6.750 KWD with no duplicate opening |
| Posting versus fiscal closure | Ordinary cost plus 0.008 KWD rounding | Complete valid posting or full rollback |
| Duplicate receipt identity | Two submissions of C | 24 units, 10.000 KWD acquisition and one 0.008 KWD pair |

No acceptance race may expose a committed partial result or an unexplained PostgreSQL `40P01`.

---

## 10. Edge Cases

| Case | Required behaviour |
| --- | --- |
| One layer consumed through many fractional issues | Cumulative allocation exhausts the original acquisition and carrying amounts exactly |
| Acquisition amount below one minor unit per physical unit | Preserve the exact ratio. Individual zero-cost allocations are permitted where mathematically correct |
| Last quantity consumes a monetary remainder | Allocate the exact remainder |
| Multiple lines use the same item | Consume a single evolving queue with separate ownership |
| Same receipt timestamp | Use authoritative posting position and stable ordinal |
| Backdated purchase | Enter at actual stock posting position |
| New supplier invoice for previously received goods | No new layer for already posted quantities |
| Changed supplier invoice inconsistent with the accepted source | Apply inherited commercial validation and approved correction policy. Never silently overwrite an existing layer |
| Catalogue cost manually edited | Existing layers and historical COGS remain unchanged |
| Warehouse has stock while another is negative | Maintain separate queues and deficit settlements |
| Negative authority enabled on an unrelated register | Refuse the shortage |
| Available stock reduced by commitments | Respect all inherited reservation ownership and exclusion rules |
| Batch expiry conflicts with financial availability | Refuse the prohibited physical issue |
| Same physical lot purchased at two costs | Preserve two financial acquisition events |
| Different physical lots with the same receipt cost | Preserve physical identity without duplicating acquisition value |
| Batch tracking enabled after cutover | Preserve financial quantities and original cost order |
| Unknown legacy batch | Keep the 026 warning and eligibility policy independent of FIFO |
| Serial returned after later purchases | Restore the original cost entitlement and serial identity |
| Supplier return after consumption of the original financial layer | Apply Q3 without changing physical eligibility |
| Partial return then cancellation of an earlier claim | Preserve active allocations and restart only over outstanding amounts |
| Customer return to another permitted warehouse | Establish restored supply at the accepted location with original cost evidence |
| Return as waste at another warehouse | Preserve 027 location restrictions and consume only the returned share |
| Transferred item expires in transit | Receive its carried cost and preserve physical expiry restrictions |
| Transfer shortfall with existing destination stock | Consume the affected transferred allocation |
| Transfer approval subsequently cancelled | Release commitments without financial movement |
| Standalone waste followed by correction | Restore original expense, valuation and accounting evidence |
| Commercial restaurant void with surviving consumption | Preserve effective ingredient ownership under 027 |
| Made meal confirmed discarded | Reclassify existing consumption or issue newly required physical ingredients once |
| Failed acquisition posting | No positive financial supply survives |
| Disabled ordinary auto-posting | Preserve measured costs and required independent rounding |
| Dedicated 5910 mapping unavailable | Refuse required pairs even if other accounts are available |
| Original rounding account becomes invalid | Refuse the affected compensation atomically |
| 5910 difference is exactly zero | Do not create a zero voucher |
| Closed accounting period | Preserve original vouchers and apply approved subsequent cost policy in an eligible period |
| Legacy missing valuation | Classify explicitly and prevent invented FIFO cost |
| More than three physical decimal places | Preserve inherited precision refusal |
| Currency changes or mixed-currency source evidence | Require a proven company-currency acquisition basis under existing currency rules |
| Fully discounted sale | Issue inventory cost once even when commercial revenue is zero |
| Mixed service and stock invoice | Cost only qualifying physical components |
| Historical deletion of the originating document | Retain durable source identity and immutable allocation evidence |
| Same supported operation replayed after a price change | Return the accepted original result |
| Unavailable financial layer evidence | Fail closed and produce an auditable inconsistency |
| Item reaches zero and is subsequently replenished | Start new positive supply without reviving exhausted costs |
| Inventory stock exists with carrying and acquisition values differing | Preserve both values and their existing rounding evidence |

---

## 11. Stable response codes

The existing route-specific contract takes precedence where it defines a more specific established response.

New FIFO-specific codes in this specification are proposed public contracts.

| HTTP | Stable code | Condition |
| ---: | --- | --- |
| 400 | `VALIDATION_FAILED` | Invalid reference or unsupported operation |
| 400 | `STOCK_LEDGER_FIELDS_READ_ONLY` | Client supplies authoritative financial evidence |
| 400 | `WAREHOUSE_REQUIRED` | Physical posting lacks a warehouse |
| 400 | `INVALID_STOCK_QUANTITY` | Invalid physical quantity |
| 400 | `INSUFFICIENT_STOCK` | Insufficient available quantity without applicable authority |
| 400 | `STOCK_QUANTITY_PRECISION` | Direct stock quantity exceeds supported precision |
| 400 | `STOCK_QUANTITY_OVERFLOW` | Physical stock exceeds supported range |
| 400 | `UOM_BASE_QTY_MISMATCH` | Submitted quantity disagrees with conversion |
| 400 | `UOM_QTY_NOT_REPRESENTABLE` | Converted quantity cannot be represented |
| 400 | `UOM_QTY_OVERFLOW` | Converted quantity or resulting balance exceeds range |
| 400 | `UOM_SNAPSHOT_INVALID` | Required structured historical or command evidence is invalid |
| 400 | `TOTAL_MISMATCH` | Commercial total fails server validation |
| 400 | `UOM_TOTAL_MISMATCH` | Unit-aware commercial total fails validation |
| 400 | `RETURN_ITEM_OVER_QUANTITY` | Customer return exceeds remaining entitlement |
| 400 | `BATCH_RETURN_OVER_QUANTITY` | Original batch entitlement exceeded |
| 400 | `BATCH_RETURN_SELECTION_REQUIRED` | Required original physical batch is missing |
| 400 | `BATCH_SOURCE_MISMATCH` | Batch does not belong to the accessible original allocation |
| 400 | `BATCH_INSUFFICIENT_STOCK` | Explicit selected batch lacks sufficient quantity |
| 400 | `BATCH_SERIAL_MISMATCH` | Serial and batch identity disagree |
| 400 | `UOM_SERIAL_INVALID` | Invalid original return serial |
| 400 | `UOM_SERIAL_COUNT_MISMATCH` | Physical serial count disagrees with entitlement |
| 400 | `SERIAL_MISMATCH` | Invalid stock-level serial assignment |
| 400 | `SHORTFALL_REASON_REQUIRED` | Transfer loss lacks a reason |
| 400 | `SERIAL_SHORTFALL_NAMES_REQUIRED` | Missing transfer serial identities |
| 400 | `STOCK_ALREADY_UPDATED` | Attempt to receive already posted stock |
| 400 | `INVALID_DOCUMENT_STATE` | Unsupported document transition |
| 400 | `PURCHASE_DELETE_INVALID_STATUS` | Purchase deletion status is ineligible |
| 400 | `PURCHASE_HAS_PAYMENTS` | Purchase deletion prohibited by payments |
| 400 | `GL_ACCOUNTS_MISSING` | Required ordinary accounting configuration unavailable |
| 401 | `UNAUTHORIZED` | Missing authenticated tenant session |
| 402 | `STORAGE_LIMIT` | Applicable storage quota exhausted |
| 403 | `FORBIDDEN` | Required operational or reporting permission missing |
| 403 | `BRANCH_OUT_OF_SCOPE` | Explicit branch outside permitted scope |
| 403 | `COMPANY_SCOPE_REQUIRED` | Restricted company-wide inspection |
| 403 | `RETURN_ORIGIN_NOT_ASSIGNED` | Required original return assignment unavailable |
| 404 | `ROW_NOT_FOUND` | Missing or inaccessible requested source |
| 404 | `ITEM_NOT_FOUND` | Missing or inaccessible item |
| 404 | `WAREHOUSE_NOT_FOUND` | Missing or inaccessible warehouse |
| 409 | `FIFO_OPENING_VALUATION_UNRESOLVED` | **New.** Required opening valuation cannot be established |
| 409 | `FIFO_COST_ADJUSTMENT_UNRESOLVED` | **New.** A required cost correction lacks approved or consistent financial evidence |
| 409 | `STOCK_LEDGER_INCONSISTENT` | Physical or financial allocation evidence is incomplete or inconsistent |
| 409 | `STOCK_ROUNDING_ACCOUNT_UNAVAILABLE` | Required dedicated 5910 or Inventory account unavailable |
| 409 | `WASTE_ACCOUNT_UNAVAILABLE` | Required waste mapping unavailable |
| 409 | `WASTE_REVERSAL_CONFLICT` | Standalone waste correction conflicts with current ownership |
| 409 | `WASTE_DEFICIT_LOCATION_MISMATCH` | Deficit-origin waste disposition at an incompatible warehouse |
| 409 | `BATCH_EXPIRED` | Expired physical stock requested |
| 409 | `BATCH_QUARANTINED` | Quarantined physical stock requested |
| 409 | `BATCH_NO_ELIGIBLE_STOCK` | Mixed blocked physical classes prevent fulfilment |
| 409 | `BATCH_BALANCE_INCONSISTENT` | Physical batch evidence disagrees with stock |
| 409 | `BATCH_IDENTITY_CONFLICT` | Incompatible destination lot identity |
| 409 | `BATCH_BACKFILL_CONFLICT` | Unresolved batch activation evidence |
| 409 | `BATCH_OFFLINE_CONFLICT` | Stale offline physical batch selection |
| 409 | `UOM_OFFLINE_CONVERSION_CONFLICT` | Offline conversion cannot be verified |
| 409 | `PURCHASE_STOCK_REVERSAL_UNRESOLVED` | Purchase stock reversal cannot be established |
| 409 | `STALE_STOCK_COUNT` | Stock count no longer reflects the protected balance |
| 409 | `SALE_HAS_ACTIVE_RETURN` | Whole-sale reversal conflicts with active returns |
| 409 | `RESOURCE_HAS_HISTORY` | Ordinary deletion would destroy protected history |
| 409 | `IDEMPOTENCY_CONFLICT` | Generic stock posting identity reused with changed evidence |
| 409 | `STOCK_CONCURRENCY_CONFLICT` | Unresolved concurrency conflict |
| 422 | `IDEMPOTENCY_CONFLICT` | Existing HTTP idempotency body conflict |
| 503 | `REQUEST_IN_PROGRESS` | Identical operation is still processing |
| 503 | `PERMISSIONS_UNAVAILABLE` | Permission resolution unavailable |
| 503 | `STOCK_LOCK_TIMEOUT` | Required stock lock timed out |
| 500 | `STOCK_POSTING_FAILED` | Unexpected physical or financial allocation persistence failure |
| 500 | `GL_POSTING_FAILED` | Required accounting posting failed |

### 11.1 Error precedence

Apply inherited authentication, permission, reference, scope, conversion, physical eligibility and source-entitlement validation.

A valid financial allocation must never convert an inherited physical refusal into success.

After determining whether a non-zero stock-rounding pair is required, validate its dedicated mapping before reporting generic ordinary chart configuration errors.

Unexpected internal details, SQL errors and foreign-tenant evidence must never appear in an operational response.

---

## 12. Success Criteria *(mandatory)*

### Measurable outcomes

- **SC-001** — Every accepted stock-bearing issue has financial allocation quantities equal to its actual physical quantity.
- **SC-002** — Selling twelve pieces from fixture F produces exactly 14.000 KWD COGS and leaves 16.000 KWD acquisition value in every applicable sales workflow.
- **SC-003** — Selling all 24 pieces of fixture C through one transaction, 1 + 23, 12 + 12 or 24 individual transactions recognises exactly 10.000 KWD cumulative COGS.
- **SC-004** — Fixture C completes its full acquisition and disposal lifecycle with zero inventory, zero unexplained rounding and zero duplicated cost.
- **SC-005** — Every non-zero physical movement difference has exactly one dedicated station 6.2 rounding pair. Every zero difference has none.
- **SC-006** — No valuation rounding is posted to `5900`, `5500`, ordinary COGS, waste expense or an account selected by number lookup.
- **SC-007** — Every eligible full customer compensation reverses exactly the original effective acquisition cost and allocated rounding.
- **SC-008** — Every customer waste return preserves the customer's commercial refund and recognises the disposal cost once.
- **SC-009** — The 9.996 KWD compensation fixture restores exactly 9.996 acquisition and 10.008 carrying value with the prescribed partial allocation.
- **SC-010** — Equivalent tracked and untracked sales produce identical financial results where physical eligibility and base demand agree.
- **SC-011** — Every completed transfer conserves company-wide acquisition value except for explicitly documented losses or compensations.
- **SC-012** — Each recognised recipe consumption or work-order part cost is charged once across its complete lifecycle.
- **SC-013** — Every authorised deficit retains traceable provisional and actual cost evidence according to the owner-approved Q1 policy.
- **SC-014** — No unauthorised negative posting is accepted through an adjacent workflow or unrelated POS profile.
- **SC-015** — Every existing positive inventory key receives exactly one opening FIFO layer. Repeated activation produces zero duplicate quantities or postings.
- **SC-016** — No pre-cutover invoice, historical movement, original cost or GL voucher is repriced by activation.
- **SC-017** — Historical profit reports remain unchanged after catalogue cost edits unless an independently authorised financial event changes effective cost.
- **SC-018** — Reconciliation detects differences as small as 0.001 KWD and 0.001 base quantity without automatic repair.
- **SC-019** — Every failed operation leaves zero partial physical, financial, reservation or commercial effects.
- **SC-020** — All required concurrency scenarios produce a valid serial outcome without duplicate allocation.
- **SC-021** — No tenant or branch receives another scope's financial quantities, amounts, ledger identities or aggregate contributions.
- **SC-022** — All affected reports preserve company currency precision and remain usable at all four required viewport widths in both language directions.

---

## 13. Acceptance and verification

### 13.1 Mandatory financial regression matrix

Run each applicable fixture with physical batch tracking disabled and enabled.

| Scenario | Required result |
| --- | --- |
| Receive ten at 1.000 then ten at 2.000 | 20 pieces, 30.000 KWD |
| Sell seven from F | 7.000 COGS, thirteen remaining worth 23.000 |
| Sell twelve from F | 14.000 COGS, eight remaining worth 16.000 |
| Sell F as repeated six-piece lines | 6.000 + 8.000 COGS |
| Receive C | A 10.000, V 10.008, D +0.008 |
| Sell C as 1 + 23 | A 0.417 + 9.583, D 0.000 − 0.008 |
| Sell C as 12 + 12 | A 5.000 + 5.000, D −0.004 − 0.004 |
| Sell all C individually | A total 10.000, V total 10.008 |
| Return C in full | Original cost and rounding exactly reversed |
| Return C as waste | Two separate movement pairs, 10.000 waste |
| Waste C independently | 10.000 waste plus 0.008 rounding debit |
| Restore previously wasted C | 10.000 ordinary reversal plus 0.008 rounding credit |
| Receive 11.000 / 24 | V 10.992 and rounding debit 0.008 |
| Receive 6.000 / 24 | V 6.000 and zero rounding |
| Compensate 9.996 / 24 as 1 + 23 | A/V 0.417/0.418 then 9.579/9.590 |
| Compensate 9.992 / 24 as 1 + 23 | A/V 0.416/0.416 then 9.576/9.568 |
| Transfer C | Opposite separate 0.008 KWD pairs |
| Lose three transferred C pieces | A 1.250, V 1.251 and D −0.001 |
| FEFO L2 with financial L1 first | Physical L2 decreases, FIFO cost 1.000 per piece |
| Opening L plus eight at 1.500, issue fifteen | 13.500 COGS, five worth 7.500 |
| Deficit N settled at 1.500 | Effective COGS 6.500, two worth 3.000 under Q1-A |
| Deficit N settled at 0.750 | Effective COGS 4.250, two worth 1.500 under Q1-A |
| Deficit 24 at 0.400 settled by C | Effective COGS 10.000, zero Inventory and zero net rounding under Q1-A |
| SAR 10.00 / 24 | V 10.08, dedicated 0.08 difference |
| Positive zero-cost stock | Zero cost, full physical accountability |
| Missing required acquisition basis | Atomic `409 STOCK_LEDGER_INCONSISTENT` |
| Missing mapped 5910 with valid 5900 | Atomic `409 STOCK_ROUNDING_ACCOUNT_UNAVAILABLE` |

### 13.2 Required accounting combinations

Exercise the matrix across applicable combinations of:

- Ordinary sales auto-posting enabled and disabled.
- Ordinary purchase auto-posting enabled and disabled.
- Standalone waste independent posting.
- Suppressed customer return cost legs under 027.
- Original mappings changed after posting.
- Original account made unavailable.
- Dedicated 5910 omitted, explicitly cleared or invalid.
- Ordinary COGS missing while dedicated rounding is valid.
- Positive, negative and zero valuation residuals.
- Closed original period and open later posting period.
- Successful, failed and repeated financial submissions.
- Original ordinary vouchers reversed through their established financial workflows.

Compare quantity, A, V, D, accounts, debit and credit amounts, document identity, GL row counts and cumulative balances.

### 13.3 Required persistence and isolation verification

Database behaviour must be proven with actual persisted records in PGlite.

Required cases include:

1. Two tenants with overlapping business identifiers and independently valued stock.
2. Explicit tenant filtering and RLS isolation.
3. Rejection of foreign-layer and foreign-account relationships.
4. Independent branch-scoped reporting.
5. Exact source and movement relationships.
6. Prevention of double allocation and double settlement.
7. Complete rollback following a failed financial leg.
8. Protected historical financial evidence.
9. Idempotent opening migration.
10. Exact reconciliation after mixed receipts, sales, returns, waste and transfers.
11. Legitimate zero and missing-cost distinction.
12. Privileged erasure confined to one tenant.

Use local throwaway PostgreSQL concurrency tests only for races that PGlite cannot reproduce.

### 13.4 Migration acceptance

The data change must be identified explicitly in the eventual PR.

The migration must:

- Preserve all existing business quantities.
- Preserve historical movements and their posting positions.
- Establish the FIFO boundary without creating duplicate 025 openings.
- Preserve historical GL entries and account balances.
- Establish opening financial supply and deficits deterministically.
- Preserve exact current valuation evidence.
- Be idempotent under repeated execution.
- Follow contiguous, PM-assigned migration numbering.
- Work within the existing automatic migration transaction.
- Require no manual production SQL or destructive chart setup.

### 13.5 Existing regression coverage

Retain the applicable earlier suites for:

- 018 unit conversion, returns, invoice allocation and historical COGS.
- 025 W01–W20, stock posting, fiscal races and FR-080–082.
- 026 FEFO, expiry, quarantine, serial lineage and deficit settlement.
- Integrated 027 waste, customer disposition, corrections and kitchen accounting.
- Original POS cash, tender and payment idempotency.
- Restaurant split issuance and return ownership.
- Work-order WIP and applicable cancellation workflows.
- Existing deadlock and tenant-isolation cases.

Replace an earlier weighted-cost assertion only where this specification explicitly supersedes the valuation behaviour. Preserve the earlier pre-cutover assertion.

The eventual money implementation must include regression cases demonstrating the incorrect current-cost outcome on the previous implementation.

### 13.6 Constitution check

| Principle | Station obligation |
| --- | --- |
| I. Tenant isolation | Explicit tenant scope, RLS, scoped source ownership and two-tenant persistence tests |
| II. Money correctness | Exact minor-unit ratios, cumulative allocations, independent 5910 posting and immutable commercial amounts |
| III. Test-backed delivery | Real persistence tests, applicable concurrency races and regression cases |
| IV. Migration discipline | Additive, ordered, transaction-compatible and idempotent opening migration |
| V. Arabic-first responsive UI | Both language directions, four viewport widths, approved UI components and currency formatting |
| VI. Production safety | No production changes as part of specification or verification |
| VII. Spec-driven delivery | Resolve product and money decisions before planning, then follow heavy-station review and delivery requirements |

---

## 14. Assumptions

1. The authoritative dependency baseline is `pospay/main` at `dd8db729c79f393e3382f94ef127fa62810d3ee7`.
2. Earlier inventory stations will provide their approved physical posting, source evidence and commercial entitlement contracts before 6.5 integration.
3. FIFO applies consistently to all stock-tracked items without an additional merchant configuration switch.
4. The FIFO queue is scoped by tenant, item and warehouse. Branch scope is inherited through the warehouse and operation.
5. Physical FEFO and financial FIFO remain independent.
6. Transfer receipt establishes destination ordering while preserving the original shipped cost.
7. Actual financial cost is established at physical consumption. A quote, reservation or unsynchronised offline draft does not freeze FIFO cost.
8. Existing catalogue cost remains available as an indicative commercial value and as proven evidence for specifically permitted opening or provisional valuation.
9. An estimated price is never sufficient to replace missing mandatory post-cutover evidence.
10. A genuinely zero-cost acquisition is a supported financial event.
11. Commercial amounts remain owned by their current workflows.
12. The existing 025 dedicated account and movement-rounding requirements are final.
13. The 027 PM-picked waste policies remain provisional dependencies until owner confirmation.
14. Q1-A, Q2-A and Q3-A are recommended working assumptions for this draft. They are not recorded owner decisions.
15. Existing commission and non-inventory costs retain their independent accounting treatment.
16. Any unresolved accounting extension required for Q1 or Q3 must be reconciled with the relevant binding specifications before the implementation plan.

---

## 15. Out of scope

- Retrospective FIFO reconstruction of all historical purchases and sales.
- Rewriting previously recognised historical COGS or closed-period vouchers.
- Replacing the operational `warehouse_stock` balance or immutable 025 stock ledger.
- Changing the owner's 5910 stock-rounding account decision.
- Establishing an alternative general rounding or COGS fallback.
- Replacing physical FEFO with financial FIFO.
- Changing expiry eligibility, quarantine policy, batch identification or serial ownership.
- Lot-specific financial valuation as an alternative to warehouse FIFO.
- Optional weighted-average, LIFO or merchant-selectable costing methods.
- Changing the existing authority to permit negative inventory.
- Expanding physical quantity precision.
- Redesigning purchase pricing, discount, tax or tender rules.
- Redesigning refund limits or customer advances.
- Expanding foreign-currency support beyond the existing approved exceptions.
- A new manufacturing, production-order or labour-costing system.
- General landed-cost allocation, freight redistribution or retrospective supplier repricing beyond separately approved correction behaviour.
- Establishing a new general-purpose accounting revaluation product.
- Redesigning all inventory screens or financial dashboards.
- Automatic repair of historical discrepancies.
- Destructive data cleanup, production deployment or manual production migrations.
- Implementation planning, migration numbering, task decomposition and code changes within this specification phase.

---

## 16. Owner questions

The following three product and money decisions remain open.

The worked requirements use option A in each case. Owner answers must be dated and recorded before `/speckit-plan`.

### Q1 — How should late acquisition cost correct an authorised negative-stock sale?

**[NEEDS CLARIFICATION]**

**Context**

A cashier sells five pieces for 15.000 KWD. Only two are available at 1.000 KWD each. The applicable register permits negative inventory.

The initial COGS is 5.000 KWD, including three provisional units. Later, five pieces arrive at 1.500 KWD each.

The original sale's actual acquisition cost becomes 6.500 KWD.

| Option | Policy | Financial result |
| --- | --- | --- |
| **A — Recommended** | Record provisional cost immediately. Settle against actual supply and recognise the difference through an append-only current-period correction linked to the original sale. | Original COGS 5.000, additional COGS 1.500, effective COGS 6.500. Remaining two pieces worth 3.000 KWD |
| B | Preserve the original provisional COGS and recognise acquisition differences in a separate approved inventory purchase-variance account. | Historical COGS 5.000, variance expense 1.500, remaining inventory 3.000 KWD |
| C | Defer financial recognition of the shortage until matched supply arrives, with explicit pending-cost reporting. | Initially recognise 2.000 COGS and three pending units. Subsequently recognise another 4.500 KWD |

**Additional rounding decision included in Q1**

For a 24-piece shortage provisionally valued at 9.600 KWD, a later receipt of 10.000 KWD carries Inventory value 10.008 KWD.

Under option A, approve:

- Ordinary additional COGS of 0.400 KWD.
- The original physical receipt's single 0.008 KWD station 6.2 rounding credit.
- A separate 0.008 KWD monetary correction debit through the dedicated 5910 boundary, linked uniquely to the provisional issue settlement.

This requires an explicit extension to the 025 accounting contract for monetary-only corrections. No duplicate physical movement, general rounding account or supplier adjustment is permitted.

**Recommendation**

Option A gives the merchant actual effective sale profitability, preserves historical vouchers and explains the subsequent acquisition difference.

**Owner decision:** Pending.

### Q2 — Where should customer-restocked goods re-enter FIFO order?

**[NEEDS CLARIFICATION]**

**Context**

Ten pieces costing 1.000 KWD were sold. Ten newer pieces costing 2.000 KWD remain.

The customer returns two original pieces, restoring exactly 2.000 KWD acquisition value.

The warehouse now holds twelve pieces worth 22.000 KWD.

| Option | Policy | Cost of the next one-piece sale |
| --- | --- | --- |
| **A — Recommended** | Customer restocks enter at their actual return posting position, retaining historical cost. A true void restores original ownership. | 2.000 KWD |
| B | Customer restocks regain the original purchase priority wherever their source lineage remains identifiable. | 1.000 KWD |

Both options preserve the original refund and historical cost reversal.

**Recommendation**

Option A reflects when returned goods become available again and keeps FIFO ordering stable after subsequent receipts. It also distinguishes a genuine customer return from correction of an erroneous sale.

**Owner decision:** Pending.

### Q3 — How should an eligible supplier return be valued when the original financial layer has already been consumed?

**[NEEDS CLARIFICATION]**

**Context**

The merchant purchased ten untracked interchangeable pieces at 1.000 KWD and another ten at 2.000 KWD.

The oldest ten financial units have already been consumed.

The merchant is otherwise eligible to return two physical pieces against the original supplier invoice. The supplier credit is 2.000 KWD, but the only remaining financial inventory costs 4.000 KWD for those two pieces.

| Option | Policy | Financial result |
| --- | --- | --- |
| **A — Recommended** | Preserve the existing eligible physical supplier return. Remove actual available FIFO acquisition cost and recognise the difference in a separately approved purchase-cost variance account. | Supplier credit 2.000, Inventory reduction 4.000, purchase-cost variance expense 2.000 KWD |
| B | Require the original financial acquisition supply to remain available for this supplier compensation. | Refuse the return with HTTP `409 FIFO_COST_ADJUSTMENT_UNRESOLVED`. Inventory remains ten pieces worth 20.000 KWD |
| C | Reassign the applicable historical acquisition consumption through an append-only adjustment before compensating the original supplier cost. | Supplier credit 2.000, historical effective COGS increases by 2.000, remaining eight pieces worth 16.000 KWD |

**Constraints applying to every option**

- Existing physical batch and serial restrictions remain binding.
- An unavailable original physical batch remains ineligible even if another lot is available.
- Committed deficit settlements must not be silently released.
- The exact supplier credit remains unchanged.
- Purchase-price variance must never use `5910`.
- Any difference between historical and actual carrying-value rounding must remain separately attributable under the approved 025 compensation and monetary-correction policy.

**Recommendation**

Option A preserves existing supplier-return eligibility and accurately removes available inventory value without rewriting earlier sale costs.

**Owner decision:** Pending.

---

## 17. Specification readiness

The specification is ready for `/speckit-clarify`.

Planning remains pending Q1–Q3, reconciliation of the proposed monetary-only correction boundary with 025, and confirmation of the applicable 027 waste decisions.

This is a read-only specification draft. No branch, feature directory, specification file, checklist, migration or implementation file was created or modified. The numerical examples were checked using exact cumulative allocation calculations. Application and database tests were not executed.
