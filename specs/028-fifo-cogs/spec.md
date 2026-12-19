# Feature Specification: Station 6.5 — FIFO Cost of Goods Sold

**Feature Branch**: `028-fifo-cogs`  
**Feature Directory**: `specs/028-fifo-cogs`  
**Spec File**: `specs/028-fifo-cogs/spec.md`  
**Spec Number**: 028  
**Created**: 2026-12-19  
**Status**: Owner decisions recorded 2026-12-19. Integration checks remain under T001.
**Station**: 6.5 — Inventory  
**Tier**: Heavy — money, inventory, accounting and tenant isolation  
**Repository**: `POSPAY_NEW`  
**Repository baseline**: `dd8db729c79f393e3382f94ef127fa62810d3ee7` (`pospay/main`)  
**Input**: Cost stock movements using first-in, first-out valuation layers. Preserve exact purchase costs, historical return entitlement, physical batch allocation, inventory reconciliation and the dedicated station 6.2 stock-rounding contract.

## Clarifications

### Session 2026-12-19 — owner (card)

- **Q1 — Late actual cost.** Owner answer 2026-12-19: Post the signed true-up as additional COGS on the same sale in the current open period. Credit COGS for a decrease. Preserve original postings (§3.8).
- **Q2 — Customer restock.** Owner answer 2026-12-19: Return the unit to the front of FIFO at its original cost so the next sale consumes it first. It may be near expiry. Restore its original batch and preserve 6.3 FEFO for physical picking (§§2.4–2.5).
- **Q3 — Supplier return.** Owner answer 2026-12-19: Refuse a return against a consumed original cost layer. Only the available original remainder may be returned (§3.9).
- **OQ-01 / Q4 — Monetary corrections.** Owner answer 2026-12-19: Post money-only rounding corrections to cost of sales and show them separately as “rounding differences settlement”. Physical movement rounding remains on 5910 under 6.2 (§§3.4, 3.8–3.10).

---

## 1. Scope

The merchant must be able to determine the acquisition cost of inventory remaining in each warehouse and the actual inventory cost recognised when goods leave it.

When equivalent goods enter at different prices, the first available layer in §2.4 supplies the next ordinary issue. An issue may consume multiple layers.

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
| 6.4 | `F:/Dev/Worktrees/POSPAY_NEW/inv-6-4-waste/specs/027-waste-stock/spec.md` | Physical waste, return dispositions, corrections, kitchen consumption ownership, expense classification and waste reporting |
| Project | `.specify/memory/constitution.md` v1.1.1 | Tenant isolation, money correctness, migration, testing and delivery requirements |
| Project | `docs/pospay/LOCK_ORDER.md`, `docs/pospay/PIPELINE.md` | Global lock ordering and heavy-station delivery |
| Project | `CLAUDE.md`, `AGENTS.md` | Repository conventions, responsive UI and project governance |

The binding inventory specifications are present on `pospay/main` at the repository baseline. Their implementation must be verified at integration. Their presence as specifications does not establish that their planned functionality is already implemented.

Station 6.4 governs disposal and kitchen decisions. Across all six business types its ordinary waste postings use `5500 Stock Adjustment` via `defaultStockAdjustmentAccountId`. Identify waste by movement type and reason, including linked reclassification evidence.

### 1.2 Changes to earlier station contracts

Station 6.5 supersedes the following valuation rules **prospectively**, beginning at its own cutover.

| Earlier rule | Station 6.5 replacement |
| --- | --- |
| 018 weighted-average cost as the issue basis | FIFO acquisition-layer allocations |
| 018 plan lines 474, 516, 518, preallocated split cost and digest | FR-017 fixes ownership at split and cost at issue. Retain historical digests and issued cost. |
| 018 restriction on pending purchase deletion | Later 025 Q3 and FR-061 control eligibility and evidence under FR-027. This is separate from 028 Q3. |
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
- Station 6.2 owns physical movement rounding GL posting.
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
| Kitchen withdrawal | `restaurant-orders/[id]/items/[itemId]/route.ts` PUT/DELETE and `restaurant-kitchen.ts` call `withdraw` | Apply the same ownership checks as whole cancellation, bill replacement and offline replay |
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
| Service reports | `reports/job-card-profitability` and `reports/parts-usage` sum `workOrderParts.total` from the selling price | Separate billed parts from issued cost under FR-062 |
| Report downloads | `src/lib/reports/export.ts` converts strings via `parseFloat` and fixes currency at two places and quantities at zero | FR-067 governs both client formats and server exports |
| Inventory summaries | `src/lib/workspace/metrics.ts`, `src/lib/ai/chat-tools.ts`, `src/app/c/[slug]/stock/departments/page.tsx` | Use authoritative inventory valuation wherever actual stock value is reported |
| Accounting opening balances | `src/app/api/accounting/opening-balances/route.ts`, lines 93–96 and 272–283 | Value available stock consistently and prevent duplicate opening recognition |
| Accounting audit | Existing inventory and accounting reconciliation surfaces | Reconcile FIFO allocations, ordinary postings and independent 5910 pairs |

The sales-order invoice currently deducts stock against a pending sale without posting cost. FR-014 assigns that invoice the cost voucher. Work-order invoicing currently passes the full parts cost to both ordinary and WIP helpers. FR-018 separates those inputs.

Recipe costing, purchase suggestions, price warnings, labels, supplier price history, service quotations and prospective margins may retain explicitly identified estimates. An estimate must never become historical posted COGS through a secondary path.

Commission expense using a COGS account, dealership vehicle accounting and labour-only WIP are separate accounting domains. Account classification alone does not make them FIFO inventory issues.

---

## 2. Acceptance contract

### 2.1 Common fixtures

Independent fixtures start from the stated quantities and values.

Amounts are in KWD unless explicitly stated otherwise. Unless a scenario tests the GRN lifecycle, receipt examples include the matching full invoice before GL balances are stated. Ordinary posting is enabled unless the scenario specifies otherwise.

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

Each numbered AC in §§4–5 includes these assertions. Given the stated independent fixture (empty otherwise), when the named operation runs, then check its exact HTTP status, absence of an error code on success or exact code on refusal, and the resulting persisted stock and money. Verify cost through authorised evidence even if the caller's response omits it.

- For every write, assert final base stock = initial stock + the stated signed physical legs, matching 025 balance and 026 positions. Check exact acquisition, carrying, signed difference, expense and commercial deltas under §3, in KWD at three decimals unless another currency is named. Unmentioned stock keys and unrelated money change by 0.000. Check every applicable step separately.
- For every failure, preview, read, replay and UI observation assert **0.000 stock change and 0.000 KWD new posting**. For views test the backing GET. For migration or internal actions test the database directly and use the indicated HTTP read afterwards. No invented HTTP response for SQL. W03 retains its HTTP `200` bulk envelope and per-line status and code where supported.

- Existing sale, return, transfer, adjustment, settlement and eligible cancellation operations use HTTP `200`.
- Existing supplier returns use HTTP `201`.
- Existing resource-creation endpoints retain their established success status.
- Read operations use HTTP `200`.
- A migration or internal reconciliation test is verified directly and through the relevant subsequent HTTP read.
- An unsuccessful request commits zero new quantity, allocation, financial, document, reservation or external publication effects unless an inherited endpoint explicitly supports independently committed operations.

Use the inherited `code`, `issue.code` or reason envelope. Localised messages may vary. For each refusal below assert both tenant snapshots, all account balances including COGS, 5500 and 5910, source allowances, tax, tender and outbox unchanged. For a repeated successful write assert zero *additional* effects.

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

Apply eligibility, reservations and deficit settlement first. For ordinary issues consume available positive segments in this order.

1. Customer restocks at their original compensated cost. Each accepted restock goes to the front, ahead of earlier restocks, opening and receipts. Sort by descending return movement position, then ascending source-line ordinal, original allocation ordinal and stable segment ID. Exhaust any partly used segment in place unless a newer restock precedes it.
2. Opening inventory established at FIFO cutover.
3. Other incoming layers by ascending authoritative posting position, source-line ordinal and stable layer ID.

Keep the true movement position for history, locking and replay. A void reopens its original intervals at their saved priorities. Reserved waste and units applied to deficits never enter the available queue.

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

For each locked stock key, restore a tracked return to its original 026 sale allocation and batch, preserving expiry and restrictions. Apply 026 FR-016 first for automatic issues. Pick eligible batches by earliest expiry, then earliest warehouse receipt time, then stable batch ID. Use available unknown stock and shortages only as 026 permits. Honour authorised explicit choices and serial requirements. Within the selected batch take eligible returned pieces first where distinguishable and permitted by serial selection. Never promote a later expiry over an earlier one or issue expired or quarantined returns.

For the resulting quantity apply §2.4 once at warehouse level, independently of physical children. A returned cost goes first even when FEFO picks a different lot. Record both allocations. Financial consumption never moves the returned unit out of its physical batch. If 026 refuses the issue, consume no cost. See AC-FR-038.4–6.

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
| Purchase acquisition | Invoice owns Dr Inventory for eligible billed cost and Cr payable for the invoice, with separate commercial components under §3.4.1 | Apply D at physical receipt only |
| Sale | Dr COGS / Cr Inventory for `A` | Apply `D` |
| Customer restock return | Dr Inventory / Cr original COGS for bounded original cost plus released Q1 adjustment | Reverse historical D and reconcile basis differences under §3.8 |
| Standalone waste | Dr 5500 Stock Adjustment / Cr Inventory for `A` | Apply `D` |
| Waste return | Reverse original COGS and Dr 5500 / Cr Inventory for disposal under 027 | Apply the receipt and disposal differences separately |
| Transfer | Carry ordinary `A` between locations under existing transfer accounting | Apply each physical leg separately |
| Transfer loss | Dr applicable loss expense / Cr Inventory for allocated `A` | Apply loss `D` |
| Negative adjustment | Dr applicable adjustment expense / Cr Inventory for `A` | Apply `D` |
| Positive adjustment | Dr Inventory / Cr applicable adjustment counterpart for `A` | Apply `D` |
| Supplier return | Reverse commercial allocation once and apply §3.9 | Reverse historical D once under FR-082 and post separate precision residual if required |
| Compensation | Reverse eligible original ordinary amounts | Reverse original allocated difference |

For every physical movement:

```text
D > 0   Dr Inventory                 D
        Cr 5910                      D

D < 0   Dr 5910                     |D|
        Cr Inventory                |D|

D = 0   No rounding GL rows
```

For an ordinary issue or acquisition with coincident posting, Inventory changes by `s × V`. Reconcile timing under §3.4.1 and linked basis changes under §§3.8–3.9 separately. The shared posting boundary records monetary corrections as separate cost-of-sales vouchers under §3.8.

Station 6.2 remains the sole owner of these rounding entries.

Dedicated `5910 Stock rounding differences` must be resolved through `defaultStockRoundingDifferencesAccountId`. Inventory must be resolved through `defaultStockAccountId`.

Both accounts must be explicitly mapped, distinct, valid, active, postable, in company currency and owned by the same tenant.

A missing required account returns HTTP `409 STOCK_ROUNDING_ACCOUNT_UNAVAILABLE`.

No substitution with `5900`, `5500`, COGS, a generic expense account or an account-number lookup is permitted.

Ordinary document auto-posting settings do not suppress a required station 6.2 pair.

For ordinary waste validate the 027 mapping under lock as a distinct, active, same-tenant, postable expense in company currency. Missing or invalid required mapping gives HTTP `409 STOCK_ADJUSTMENT_ACCOUNT_UNAVAILABLE`. Zero or suppressed ordinary amounts need no such mapping. Kitchen reclassification debits 5500 against the originally recognised expense. Reverse on the saved accounts.

#### 3.4.1 Receipt and invoice timing

Retain invoice ownership in `postPurchaseToGL`. Keep a signed, source-linked reconciliation amount Uo = physically received acquisition less eligible billed acquisition, net of their respective reversals. This is evidence, never a GL account. Record billed-but-unreceived and unbilled receipts separately before summing. For enabled posting, physical carrying value equals Inventory GL plus Uo before other §8.7 items. Add suppressed signed ordinary amounts separately. A subsequent issue does not settle Uo.

| Event | Physical effect | Ordinary owner and outstanding difference |
| --- | --- | --- |
| W12 posted GRN | Add A/V and one required D | No ordinary entry or payable. Increase Uo by A. |
| W12 explicit zero | No layer or D | No GL or Uo. |
| W13 partial or final billing of posted GRN | No stock change | Invoice debits Inventory by its exact 018 eligible share, credits payable for total and books tax and unrelated items separately. Decrease Uo by billed share. |
| Billing without stock on an explicit zero | None | Same invoice accounting. Negative Uo identifies billed goods outside physical stock. No inferred receipt or right to a physical return. |
| W13 or W15 invoice owns receipt | Post only its newly accepted physical share and D | Same ordinary invoice once. Equal billed and received shares cancel in Uo. |
| Eligible billing cancellation or deletion | Reverse only invoice-owned stock and D. W12 supply survives. | Invert saved ordinary invoice once, release billing and restore Uo by billed less physically reversed acquisition. W14 later removes only eligible outstanding W12 stock, its D and unbilled amount, without another payable entry. |
| W16 return and eligible undo | Only proven posted, billed and still eligible shares | Reduce payable by exact credit. Apply §3.9 including precision. Remove the matched billed and physical source claim together, leaving unrelated Uo unchanged. Undo restores those claims. |

Apply 018 cumulative billing and active cancellation limits per accepted source. Check final billing exhausts its eligible source value. Reject unexplained discrepancies atomically under inherited source validation. Never settle a price change through Uo, settlement or 5910. With `autoPostPurchases` off retain the same claims and Uo, measure the missing ordinary effect once and still post required 025 entries. Use saved status for inverses.

### 3.5 Mandatory worked example — 10.000 KWD divided by 24

#### Receipt and separate sales of one then 23

| Event | Physical balance | A | V | D | Ordinary cost effect | 5910 |
| --- | ---: | ---: | ---: | ---: | --- | --- |
| Receive and invoice 24 | 24.000 | 10.000 | 10.008 | +0.008 | Dr Inventory 10.000 | Cr 0.008 |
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
| Discard all 23 returned pieces | 0.000 | Dr 5500 9.583 | Dr 0.008 | −9.591 |

The commercial refund is 11.500 KWD.

Final ordinary COGS is 0.417 KWD. Waste on 5500 is 9.583 KWD. Inventory and cumulative rounding return to zero.

#### Direct return as waste

Starting with a fresh sale of all 24:

| Event | Balance | A | V | D | Ordinary effect |
| --- | ---: | ---: | ---: | ---: | --- |
| Original sale | 0.000 | 10.000 | 10.008 | −0.008 | Dr COGS 10.000 |
| Return receipt | 24.000 | 10.000 | 10.008 | +0.008 | Cr COGS 10.000 |
| Immediate disposal | 0.000 | 10.000 | 10.008 | −0.008 | Dr 5500 10.000 |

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

Run FR-082 once over the physical parent, including any shortage. Save this historical share as Ah,Vh and Rh = Vh − Ah. For an ordinary mixed-layer issue without a deficit this is also the restored money. Attribute lineage by original allocation order, splitting m and r cumulatively across selected quantities. Restock as one bounded segment per entitlement at the front under §2.4. A full true void reopens the original intervals and priorities without rewinding subsequent draws. Physical lot selection cannot change the refund. For a mixed deficit issue use §3.8's independent economic entitlements. Never apply settlement deltas to pooled Ah or Vh.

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

Only a verified 025 shortage can enter this path.

An authorised shortage creates a specifically identified deficit cost allocation.

Freeze the latest authoritative same-key acquisition ratio in posting order before the shortage, otherwise the verified cutover basis. Use the exact ratio before unit rounding, allocate each draw cumulatively from zero and freeze its A and V. Ignore catalogue edits. A proven zero is valid. Missing evidence returns HTTP `409 STOCK_LEDGER_INCONSISTENT`.

The original sale records actual FIFO consumption for available stock and a separately identifiable provisional allocation for the shortage.

Later eligible supply settles draws oldest first under 026, after protected obligations. Match each incoming interval once. Allocate actual amounts from that interval under §3.3 or §3.7 and provisional amounts from the saved draw by §3.6. Persist both cumulative boundaries. A settlement link has zero net quantity. Only unmatched incoming stock remains available.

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

Link the adjustment to the original sale line, issue, draw and settling supply. Append in the current open period, preserving the original issue, payment, receipt and closed vouchers. Follow the original cost owner's posting status even if settings change. Suppressed ordinary cost stays measured and suppressed. For opening deficits with no sale, keep the actual difference in the opening reconciliation bridge without inventing sale COGS.

**Money-only corrections — rounding differences settlement**

Use option (b) in [research.md](research.md). “Settlement” below means a separately identifiable cost-of-sales line on the mapped COGS account. Every nonzero monetary Inventory correction has an equal opposite settlement leg. A positive Inventory correction debits Inventory and credits settlement. A negative one credits Inventory and debits settlement. This applies to late cost precision, parent allocation, release, settled waste and supplier allocation. Keep the actual price change ΔA on the sale, outside this line.

025 FR-080–082 still post exactly one pair per non-zero physical movement D, including the full incoming receipt, and none for D = 0. No pair belongs to a batch, layer or zero-net match event. The matched Inventory subtotal before the monetary residual, with ordinary posting enabled, is `−V_provisional + V_actual − ΔA = ΔR`. Thus only `−ΔR` remains to clear. Never take the entire receipt D as the correction or add another pair for a movement.

If `ΔR = 0`, the ordinary cost adjustment completes settlement without additional rounding. In particular, equal non-zero provisional and actual differences cancel in this formula. Preserve both original physical pairs.

If `ΔR ≠ 0`, post exactly one non-cash monetary voucher for that distinct basis change, even when ordinary posting is suppressed. Keep the suppressed ordinary delta on the reconciliation bridge.

```text
ΔR > 0   Dr Settlement   ΔR
         Cr Inventory    ΔR

ΔR < 0   Dr Inventory   |ΔR|
         Cr Settlement  |ΔR|
```

Persist an immutable unique key (tenant, reason, settlement, compensation, paired disposal or supplier allocation, share ordinal, event identity) with original A/V, actual A/V, ΔA, ΔV, ΔR, currency, period, accounts and voucher ID. Constrain the accepted origin/share to one forward posting across retries, regardless of request key. A reversal references the original adjustment evidence, including a zero result, and consumes its remaining entitlement once. Under the protected stock key, reject overlapping active release intervals. A retry of a saved release reuses its event and amounts. A rematch to a different draw owns a fresh link, never a second correction on the first link. Zero retains evidence without a voucher. This has no movement ID of its own, no quantity, no stock position and no effect on supplier, refund or cash.

**Customer release and mixed issues.** At issue partition the original cost into one available-stock pool and separate provisional draw pools whose quantities, A and V sum to the original. Preserve each pool's own §3.6 cursor. For a claim use the validated 026 original children, taking live links in settlement order before unmatched units within each draw. For an undifferentiated claim take draw quantities first in original order, then available-stock entitlement. Respect any stricter 026 allocation order. Charge each quantity to exactly one pool. Never distribute a pooled average to a deficit.

- For each settled slice split its saved provisional and matched actual A/V independently by §3.6 within that link. Release both once. For unmatched cancellation use only remaining provisional amounts. For ordinary quantities use only the positive-stock pool. Partition provisional money when matching, so future matches and cancellations draw only on the unassigned remainder. Preserve active slices on an out-of-order undo and rebase only the free remainder of each affected pool and parent. A final slice exhausts its own remaining quantity and money.
- Sum the original pool shares as Ab,Vb, with Rb = Vb − Ab. The ordinary return debits Inventory and credits COGS for Ab. Separately reverse each released Q1 adjustment by its signed actual less provisional ΔA on saved accounts. Effective restored Ae,Ve equal Ab,Vb plus released ΔA,ΔV. Equivalently sum nonnegative matched actual, unmatched provisional and positive-stock shares. Cancelling unmatched exposure creates no available unit. Full compensation exhausts original cost plus all effective adjustments.
- The receipt's physical pair remains +Rh. Record a distinct signed Inventory correction Rb − Rh against settlement for parent allocation, then +ΔR per released link as the settlement inverse. Positive Inventory means Dr Inventory / Cr settlement, negative reverses it. Thus Inventory changes by `Ab + ΣΔA + Rh + (Rb − Rh) + ΣΔR = Ve`. The parent allocation corrections sum to zero on exhaustion. Recompute each ΔR from released bases, never by prorating a rounded delta. Retain signed shares including opposite signs against a zero total. Use saved accounts for inverses, validating explicit mappings for the first nonzero share of a zero result and retaining them for subsequent offsets.
- On restock reserve applicable obligations then rematch available restored supply once under 026. For 027 waste reserve it before any rematch. Both ordinary return and linked disposal follow the original suppression status. Record measured values even then. Post every required 025 physical pair and monetary correction independently.

**Settled waste.** Preserve 027 FR-037 exactly. The physical receipt stores Ah,Vh,+Rh and the separate disposal stores Ah,Vh,−Rh. Expense Ae once (Dr 5500 / Cr Inventory) and consume only the restored effective Ae,Ve. The settlement voucher posts a distinct disposal correction `−[(Ve − Ae) − Rh]` to Inventory against settlement. This clears the release and parent corrections on that disposed share. Neither net physical legs nor reissue settlement. Zero signed results retain evidence only. Reject unmatched, unavailable or wrong-location supply under FR-046.4–5.

For the 9.600 sale settled by C, the full receipt and disposal each have A = V = 9.600 and D = 0. Reverse 9.600 and 0.400 COGS, credit settlement by 0.008 on release, debit 5500 for 10.000, then debit settlement by 0.008 on disposal. Inventory rises and falls by 10.008. For half use 4.800, 0.200, 0.004, 5.000 and 0.004 respectively. For C− use full expense 11.000 and reverse both residual signs. With ordinary suppression omit only the sale-cost reversal, Q1 price inverse and 5500 debit with their counterparts, preserving both residuals and zero net Inventory change from the paired operation.

For a new nonzero correction lock and validate `accountingSettings.defaultCOGSAccountId` and `defaultStockAccountId` as distinct, active, postable same-tenant accounts in company currency with the correct COGS and Inventory roles. No fallback or number lookup. Validate and use saved identities on reversal. Missing or unusable required accounts give HTTP `409 FIFO_SETTLEMENT_ACCOUNT_UNAVAILABLE`. Missing provenance, inconsistent entitlement or no eligible period gives HTTP `409 FIFO_COST_ADJUSTMENT_UNRESOLVED` absent a more specific inherited refusal. Roll back the entire operation. A zero correction needs no settlement mapping.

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

Immediately after full billing and settlement, stock and Inventory are zero. Effective sale COGS is 10.000 KWD including the 0.400 true-up. The 0.008 settlement debit brings total cost of sales to 10.008. The separate 5910 credit remains 0.008.

After a subsequent full void, stock is 24, A is 10.000, Inventory is 10.008 and effective COGS is zero. Reverse 9.600 plus 0.400 COGS and credit settlement by 0.008 on the correction reversal alone. The original sale D was zero.

No supplier or customer amount changes.

### 3.9 Supplier compensation against original supply

Validate 018 FR-029 commercial entitlement, 025 W16 source and 026 physical eligibility first. Under the stock lock total the free intervals of the referenced receipt line in the required warehouse, excluding previous returns, issues, live matches, transfers out and commitments. A Q2 restock creates a new segment. Matching price, batch or sale lineage alone never reopens a consumed purchase interval. Count a reinstated original offset only on explicit reversal evidence (including a void, supplier-return undo or a released FR-047 match that remains free). When a release supplies a front segment, reference the same offset once. Either a sale or W16 consuming it removes its availability for both. Never borrow a different layer, even at the same rate.

For W16 accept a positive quantity up to that remainder. If proven consumption leaves less than requested, including zero, reject the **whole document** with HTTP `409 SUPPLIER_RETURN_LAYER_CONSUMED` and the localised message “The original purchase cost layer has too few units left. Reduce the return quantity or remove this line.” Never trim the claim or change stock, credit, allowance or GL. Preview uses the same bound. Recheck cumulative demand across repeated lines at commit. Missing or contradictory evidence gives `409 FIFO_COST_ADJUSTMENT_UNRESOLVED`. W14/W15 cancellation retains FR-027.

Track three independent quantities of money per accepted share. K is the eligible acquisition component of the exact commercial credit under 018 plan §3.8. Rebuild active commercial totals after cancellation, clamp the original cumulative target less actual active credits to the remaining allowance and exhaust on the final claim. Keep tax, discounts and other components separate. Ah,Vh are the historical physical parent allocation under §3.6, rebased only over unallocated amounts after cancellation. Af,Vf are the sums of the **actual** available intervals removed under §§3.3 and 3.7. Take only original intervals in ascending offset order. Preserve holes and reopen exactly those offsets on undo. Never debit a surviving layer for Ah,Vh or refuse a valid claim merely because those magnitudes differ.

| Component | Calculation and owner | Posting |
| --- | --- | --- |
| Ordinary purchase return | Dr payable for commercial total, Cr Inventory for K | Reverse other commercial components separately. |
| Physical rounding | `D = −(Vh − Ah)` for the whole historical claim | 025 reverses the historical difference once using saved accounts. |
| Monetary precision | Save `E = (Ah − K) + (Af − Ah) = Af − K` and `ΔR = (Vf − Af) − (Vh − Ah)` | Post signed Inventory correction `−(E + ΔR)` against settlement. Positive debits Inventory. Zero creates no voucher. |

With ordinary posting, Inventory changes by `−K − (Vh − Ah) − E − ΔR = −Vf`. Require exact replay of each allocation term, even if they cancel. Reject any unexplained amount with `409 FIFO_COST_ADJUSTMENT_UNRESOLVED`. When suppressed bridge the missing ordinary −K and still post required physical and monetary pairs. Undo restores only the saved intervals, commercial allowance and historical entitlement, reversing each posted effect once. Use the same precision reconciliation for a proven direct physical reversal with its source acquisition as K, tracking unbilled reversals through Uo.

**Direct regression in fils.** Receive 9,996/24 at V 10,008, sell one at 417/417. For the other 23 K = Ah = 9,580 and Vh = 9,592. Actual depletion is 9,579/9,591. Credit Inventory 9,580, debit 5910 for the physical 12 and credit settlement for monetary 1. Net Inventory credit 9,591. Stock and Inventory end at zero, supplier liability and sale COGS 416 and 417 respectively. Net 5910 is zero. The settlement credit reduces total cost of sales to 416.

**Cancellation regression in fils.** Start instead with the unused receipt. Each row shows the signed effect on that step. The ordinary credit to Inventory equals K and the payable debit equals K. Positive monetary Inventory debits Inventory and credits settlement. The final column tracks only physical 5910 credits net of debits.

| Claim | K | Ah/Vh | Af/Vf | Physical D | Monetary Inventory | Cumulative 5910 credit including receipt |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| First one | 417 | 417/418 | 417/417 | −1 | +1 | 11 |
| Second one | 416 | 416/416 | 416/417 | 0 | −1 | 11 |
| Cancel first | −417 | −417/−418 | −417/−417 | +1 | −1 | 12 |
| Replace first | 417 | 417/418 | 417/417 | −1 | +1 | 11 |
| Next one | 417 | 416/416 | 417/417 | 0 | 0 | 11 |
| Final 21 | 8,746 | 8,747/8,758 | 8,746/8,757 | −11 | 0 | 0 |

After each row assert remaining Inventory = 10,008 less cumulative Vf and payable = 9,996 less cumulative K. Both reach zero. Cumulative settlement credit after each step is 1, 0, −1, 0, 0 and 0 fils.

### 3.10 Voucher identity and exact posting inputs

Use `gl_entries` keyed by tenant, voucher type and UUID. Retain `stock_rounding` keyed by movement ID only. Give each forward Q1 ordinary adjustment `fifo_cogs_adjustment` and each monetary correction `fifo_rounding_adjustment` its own persisted event UUID. Use separate `fifo_cogs_inverse` and `fifo_rounding_inverse` vouchers with fresh release UUIDs and typed forward references. An original zero or suppressed event has an ID without GL. Use §3.8 share uniqueness and lock all affected keys before assigning any release. Link actual entry IDs, allocation, ordinary status, cost centre, accounts, currency, posting date and fiscal year. Validate paired legs and disjoint intervals at commit. A retry returns the same result without new IDs.

Only the purchase-return voucher owns K for W16. Its eligible whole undo reverses the saved ordinary rows once. Sales document cancellation reverses only its remaining original ordinary effects, with the adjustment owner handling each released Q1 share. Use linked, explicitly planned inverse entries with a new ID and the allowed reversal date's locked open fiscal year. Preserve original accounts and closed history. For Q1 always use the current open period, including partial inverses. Route these owned vouchers away from the blanket `postVoidToGL` and `gl.ts` reversal by type and ID, including its whole-voucher guard and inherited fiscal year. Reject overlap before writing. Do not reverse `stock_rounding` generically.

All callers supply validated decimal text for quantities and each monetary component, including `PurchasePostingData`, tax breakdown, payment, discount, credits, allocated A, signed adjustments, transfer, loss, stock adjustment and WIP amounts. Compute with bigint, then pass canonical decimal text to GL. Replace `Number`, `moneyNumber`, `adjustedNetCost`, total-minus-posted-tax inference and quantity times rounded cost on these paths. Validate line sums against the commercial total with explicit separate non-stock and tax legs. Never select COGS as purchase Inventory. Never silently skip a required leg. Under enabled posting require distinct, explicitly mapped, active, same-tenant, correctly typed, postable company-currency accounts for every applicable component. Apply §11.1 precedence.

---

## 4. User Scenarios & Testing *(mandatory)*

### User Story 1 — Sell inventory in FIFO order (Priority: P1)

As a merchant, I want each sale to consume available inventory costs in §2.4 order so that reported gross profit reflects the goods acquired.

**Why this priority**

This is the principal financial outcome of FIFO and affects every stock-tracked sale.

**Independent test**

Receive fixture F and sell quantities that remain within one layer and cross into another.

**Acceptance scenarios**

- **AC-US1.1** **Given** F, **When** seven pieces sell for 21.000 KWD, **Then** HTTP `200` leaves thirteen pieces, recognises COGS 7.000 KWD and leaves acquisition value 23.000 KWD.
- **AC-US1.2** **Given** F, **When** twelve pieces sell for 36.000 KWD, **Then** HTTP `200` consumes ten at 1.000 and two at 2.000, recognises COGS 14.000 KWD and leaves eight pieces worth 16.000 KWD.
- **AC-US1.3** **Given** AC-US1.2 and a later catalogue change to 9.000 KWD, **When** profitability is reopened, **Then** HTTP `200` still shows revenue 36.000, COGS 14.000 and gross profit 22.000 KWD. Stock stays at eight pieces.
- **AC-US1.4** **Given** only eight pieces remain and no applicable negative authority, **When** nine are requested, **Then** HTTP `400 INSUFFICIENT_STOCK` preserves eight pieces and commits 0.000 KWD.
- **AC-US1.5** **Given** F after the first ten sell, **When** two are claimed against the first receipt, **Then** HTTP `409 SUPPLIER_RETURN_LAYER_CONSUMED` preserves ten worth 20.000 KWD, sale COGS 10.000 KWD and zero supplier credit.

### User Story 2 — Preserve exact acquisition cost and stock rounding (Priority: P1)

As an accountant, I want FIFO to preserve exact supplier amounts while recognising every required valuation difference once.

**Why this priority**

A one-fils error multiplied across purchases, partial sales and returns invalidates stock reconciliation.

**Independent test**

Execute fixture C through receipt, separate sales of one and 23, return and disposal.

**Acceptance scenarios**

- **AC-US2.1** **Given** zero stock, **When** C is received, **Then** HTTP `200` records 24 pieces, supplier 10.000 KWD, Inventory 10.008 KWD and a 0.008 KWD credit to 5910.
- **AC-US2.2** **Given** C, **When** one then 23 pieces sell separately, **Then** HTTP `200` twice recognises 0.417 and 9.583 KWD COGS, with rounding debits of zero and 0.008 KWD. Stock and Inventory finish at zero.
- **AC-US2.3** **Given** those sales, **When** the second sale is returned and its 23 pieces discarded, **Then** HTTP `200` on both operations records a 9.583 KWD COGS reversal, 9.583 KWD waste and opposite 0.008 KWD rounding entries. Stock ends at zero.
- **AC-US2.4** **Given** C and a subsequently cleared dedicated rounding mapping, **When** the whole carton is issued, **Then** HTTP `409 STOCK_ROUNDING_ACCOUNT_UNAVAILABLE` preserves 24 pieces and 0.000 KWD new financial effects.

### User Story 3 — Return or void at original historical cost (Priority: P1)

As a cashier, I want returned goods to reverse the original sale's recognised cost even after later purchases change inventory prices.

**Why this priority**

Current prices must not alter historical profitability or refund entitlement.

**Independent test**

Sell from the first layer of F, receive a higher-priced layer and process partial returns.

**Acceptance scenarios**

- **AC-US3.1** **Given** eight pieces sold from F for 24.000 KWD with COGS 8.000, followed by ten received at 4.000 each, **When** three sold pieces are returned, **Then** HTTP `200` refunds 9.000, reverses COGS 3.000 and leaves 25 pieces.
- **AC-US3.2** **Given** five remaining returnable pieces, **When** six are requested, **Then** HTTP `400 RETURN_ITEM_OVER_QUANTITY` leaves the previous allocation, stock and commercial refund unchanged. Stock change 0.000, new postings 0.000 KWD.
- **AC-US3.3** **Given** fixture F and a fresh twelve-piece sale, **When** the whole eligible invoice is voided, **Then** HTTP `200` restores twenty pieces, acquisition value 30.000 KWD and reverses exactly 14.000 KWD COGS.
- **AC-US3.4** **Given** an invoice with an effective return, **When** an incompatible whole-invoice void is requested, **Then** HTTP `409 SALE_HAS_ACTIVE_RETURN` commits no additional restoration or cost reversal. Stock change 0.000, new postings 0.000 KWD.
- **AC-US3.5** **Given** F after ten sell and two restock at historical 1.000 KWD, **When** one sells, **Then** HTTP `200` leaves eleven worth 21.000 KWD and charges 1.000 KWD. **Given** a fresh full void instead, **When** one sells, **Then** HTTP `200` leaves nineteen worth 29.000 KWD and charges 1.000 KWD.

### User Story 4 — Keep physical FEFO separate from financial FIFO (Priority: P1)

As a supermarket operator, I want goods selected by expiry while acquisition costs follow FIFO.

**Why this priority**

Expiry compliance and consistent accounting must coexist.

**Independent test**

Receive fixture B and compare automatic FEFO against an authorised explicit batch selection.

**Acceptance scenarios**

- **AC-US4.1** **Given** B, **When** four pieces sell automatically, **Then** HTTP `200` physically deducts four from L2, financially consumes 4.000 KWD from the oldest layer and leaves sixteen pieces worth 26.000 KWD.
- **AC-US4.2** **Given** fresh B and permission to select L1, **When** four L1 pieces sell, **Then** HTTP `200` physically deducts four from L1 and recognises the same 4.000 KWD COGS.
- **AC-US4.3** **Given** only expired physical stock and a valid financial layer worth 10.000 KWD, **When** checkout attempts one piece, **Then** HTTP `409 BATCH_EXPIRED` preserves all ten pieces and the complete cost layer.
- **AC-US4.4** **Given** a physical batch discrepancy of one piece against twenty warehouse units, **When** an issue is attempted, **Then** HTTP `409 BATCH_BALANCE_INCONSISTENT` preserves all quantities and 30.000 KWD financial value.

### User Story 5 — Record waste and kitchen loss at actual cost (Priority: P1)

As a restaurant or inventory manager, I want disposal expense to equal the cost of the actual inventory consumption.

**Why this priority**

Waste and COGS must not recognise the same inventory cost twice.

**Independent test**

Post standalone waste, a customer waste return and a made meal disposal.

**Acceptance scenarios**

- **AC-US5.1** **Given** F, **When** twelve pieces are discarded, **Then** HTTP `200` leaves eight pieces worth 16.000 KWD, recognises 14.000 KWD waste on 5500 and zero sale COGS.
- **AC-US5.2** **Given** C sold in full, **When** all 24 are returned as waste, **Then** HTTP `200` refunds 12.000 KWD, reverses 10.000 KWD COGS, recognises 10.000 KWD waste and leaves zero stock with separate opposite return and disposal rounding pairs.
- **AC-US5.3** **Given** K, **When** a meal consumes 0.750 kg, **Then** HTTP `200` recognises 1.000 KWD ingredient cost and leaves 1.250 kg worth 2.500 KWD.
- **AC-US5.4** **Given** the preceding consumption has already been recognised, **When** the meal is confirmed made and discarded, **Then** HTTP `200` reclassifies 1.000 KWD from COGS to 5500, leaves 1.250 kg and creates no second physical deduction.
- **AC-US5.5** **Given** the required 5500 Stock Adjustment mapping is unavailable, **When** a disposal of two pieces from F is attempted, **Then** HTTP `409 STOCK_ADJUSTMENT_ACCOUNT_UNAVAILABLE` preserves twenty pieces and 30.000 KWD acquisition value.

### User Story 6 — Transfer inventory without changing its acquisition cost (Priority: P1)

As a warehouse manager, I want a transfer to preserve the cost of the shipped goods and recognise any shortfall separately.

**Why this priority**

A transfer must neither create profit nor lose acquisition value through repricing.

**Independent test**

Transfer twelve pieces from fixture T.

**Acceptance scenarios**

- **AC-US6.1** **Given** T, **When** twelve pieces ship, **Then** HTTP `200` leaves A at eight pieces worth 16.000 KWD, B at five worth 15.000 KWD and twelve in transit worth 14.000 KWD.
- **AC-US6.2** **Given** the shipment, **When** B receives all twelve, **Then** HTTP `200` leaves B at seventeen pieces worth 29.000 KWD and recognises zero COGS.
- **AC-US6.3** **Given** C, **When** 24 ship and only 21 arrive with a documented loss, **Then** HTTP `200` records full receipt followed by a three-piece loss costing 1.250 KWD plus a 0.001 KWD rounding debit. A and transit finish empty, B holds 21 worth 8.750 KWD.
- **AC-US6.4** **Given** an independent shipment of C without a shortfall reason, **When** receipt of 21 is attempted, **Then** HTTP `400 SHORTFALL_REASON_REQUIRED` preserves the 24-piece in-transit allocation and zero new loss. Stock change 0.000, new postings 0.000 KWD.

### User Story 7 — Resolve authorised negative inventory (Priority: P1)

As an accountant, I want an authorised negative-stock sale to retain a traceable provisional cost until actual supply arrives.

**Why this priority**

The existing owner-approved negative-stock workflow must remain available without permanently misstating COGS.

**Independent test**

Apply fixture N under Q1.

**Acceptance scenarios**

- **AC-US7.1** **Given** N, **When** five pieces sell for 15.000 KWD, **Then** HTTP `200` leaves stock at −3.000 and records 2.000 KWD actual plus 3.000 KWD provisional COGS.
- **AC-US7.2** **Given** that deficit, **When** five pieces arrive at 1.500 each, **Then** HTTP `200` settles three, leaves two worth 3.000 KWD and recognises a 1.500 KWD additional cost linked to the original sale.
- **AC-US7.3** **Given** the same starting stock without applicable authority, **When** five are requested, **Then** HTTP `400 INSUFFICIENT_STOCK` leaves two pieces worth 2.000 KWD.
- **AC-US7.4** **Given** a shortage with no valid provisional basis, **When** an otherwise authorised sale is attempted, **Then** HTTP `409 STOCK_LEDGER_INCONSISTENT` leaves stock and cost unchanged. Stock change 0.000, new postings 0.000 KWD.
- **AC-US7.5** **Given** an authorised 24-piece deficit at 0.400, **When** C arrives, **Then** under Q1 HTTP `200` produces effective COGS 10.000 KWD, zero inventory, a 0.008 KWD credit on 5910, an equal settlement debit and no duplicated receipt pair. Stock ends at 0.000 pieces.
- **AC-US7.6** **Given** N sold and its period closed, **When** five arrive at 1.500 in the current open period, **Then** HTTP `200` leaves two worth 3.000 KWD and adds 1.500 KWD COGS against that same sale once with no prior-period change.

### User Story 8 — Start FIFO without rewriting history (Priority: P1)

As a merchant with existing inventory, I want FIFO to begin with my current stock and valuation without changing historical invoices.

**Why this priority**

Every existing tenant must retain its operational quantity and financial history.

**Independent test**

Run cutover twice against positive, zero, negative, batch-tracked and fractional balances.

**Acceptance scenarios**

- **AC-US8.1** **Given** L, **When** cutover completes, **Then** HTTP `200` inventory history shows one opening FIFO layer of twelve pieces worth 9.000 KWD and zero new financial postings.
- **AC-US8.2** **Given** that opening and a new purchase of eight pieces at 1.500, **When** fifteen sell, **Then** HTTP `200` recognises COGS 13.500 KWD and leaves five pieces worth 7.500 KWD.
- **AC-US8.3** **Given** existing stock of −3.000 at 0.750, **When** cutover completes, **Then** HTTP `200` shows one opening deficit equivalent to −2.250 KWD, no positive layer and no new GL effect.
- **AC-US8.4** **Given** the completed cutover, **When** the data operation repeats, **Then** HTTP `200` history confirms all quantities, opening identities and acquisition values remain unchanged, with 0.000 KWD additional postings.

### User Story 9 — Audit inventory and profit from historical evidence (Priority: P2)

As an accountant, I want to trace reported inventory and profit back to their receipts, movements and financial postings.

**Why this priority**

The merchant must be able to explain a recorded cost and identify inconsistencies without reconstructing it from today's prices.

**Independent test**

Sell twelve units of F and compare item profitability, movement history, remaining inventory and accounting reports.

**Acceptance scenarios**

- **AC-US9.1** **Given** AC-US1.2, **When** authorised reports open, **Then** HTTP `200` shows revenue 36.000, COGS 14.000, profit 22.000 and inventory 16.000 KWD. Stock stays at eight pieces.
- **AC-US9.2** **Given** a catalogue price change to 7.000, **When** the reports are reopened, **Then** HTTP `200` preserves all four historical amounts. Eight pieces still carry 16.000 KWD acquisition value.
- **AC-US9.3** **Given** an introduced acquisition discrepancy of 0.001 KWD in an isolated test, **When** reconciliation runs, **Then** HTTP `200` reports exactly that difference without modifying stock or financial evidence.
- **AC-US9.4** **Given** a user without cost-reporting permission, **When** detailed layer costs are requested, **Then** HTTP `403 FORBIDDEN` discloses no acquisition amounts. Stock change 0.000, new postings 0.000 KWD.

---

## 5. Requirements *(mandatory)*

### A. FIFO ownership and acquisition

#### FR-001 — Tenant and warehouse ownership

Every financial layer, allocation, compensation, deficit and adjustment MUST belong to one tenant, item and warehouse. Financial availability MUST never cross those boundaries implicitly.

**Acceptance criteria**

- **AC-FR-001.1** **Given** A has ten pieces at 1.000 and B has ten at 2.000, **When** B sells four, **Then** HTTP `200` recognises 8.000 KWD COGS and leaves A unchanged at 10.000 KWD.
- **AC-FR-001.2** **Given** T2 owns a different warehouse with 20.000 KWD stock, **When** T1 references that warehouse, **Then** HTTP `404 WAREHOUSE_NOT_FOUND` leaves both tenants unchanged.

#### FR-002 — FIFO opening

Each existing positive warehouse balance MUST establish exactly one FIFO opening layer at its authoritative cutover valuation.

No historical receipt sequence may be invented.

**Acceptance criteria**

- **AC-FR-002.1** **Given** L, **When** cutover completes, **Then** HTTP `200` shows one opening of 12.000 and 9.000 KWD, with zero movement duplication and zero GL change. Stock stays at twelve pieces.
- **AC-FR-002.2** **Given** A holds twelve and B holds four at 0.750, **When** cutover completes, **Then** HTTP `200` shows independent opening layers of 9.000 and 3.000 KWD. Stock stays at twelve and four pieces respectively.
- **AC-FR-002.3** **Given** twelve pieces with no authoritative valuation and no proven zero cost, **When** readiness is checked, **Then** HTTP `409 FIFO_OPENING_VALUATION_UNRESOLVED` identifies the affected key and prevents an unvalued opening. Stock change 0.000, new postings 0.000 KWD.

#### FR-003 — Exact receipt layers

Each independently posted acquisition MUST create one or more deterministic incoming layers whose total quantity and acquisition amount equal the authoritative physical receipt.

Compatible incoming price calculations under 018 may update indicative item cost. They MUST NOT merge distinct FIFO acquisition events or rewrite previous layers.

**Acceptance criteria**

- **AC-FR-003.1** **Given** zero stock, **When** ten pieces at 1.000 and ten at 2.000 arrive, **Then** HTTP `200` records twenty pieces in two ordered financial layers worth 10.000 and 20.000 KWD.
- **AC-FR-003.2** **Given** one receipt containing two accepted twelve-piece lines at 3.000 KWD each, **When** posted, **Then** HTTP `200` leaves 24 pieces with exactly 6.000 KWD combined acquisition cost.
- **AC-FR-003.3** **Given** a receipt allocating ten pieces across two batches at total cost 10.000, **When** posted, **Then** HTTP `200` records ten financial units and one total acquisition of 10.000 KWD.

#### FR-004 — Receipt and invoice ownership

Stock received through a PO, receipt or invoice MUST establish financial supply once.

A document that does not increase physical inventory MUST NOT create another layer.

**Acceptance criteria**

- **AC-FR-004.1** **Given** 24 pieces received for 10.000 KWD, **When** the same receipt is invoiced, **Then** HTTP `200` retains one 24-piece supply, one 10.000 KWD acquisition and one 0.008 KWD receipt rounding pair.
- **AC-FR-004.2** **Given** a twelve-piece receipt worth 3.000 KWD with `updateStock=false`, **When** saved, **Then** HTTP `200` leaves physical stock and FIFO supply at zero.
- **AC-FR-004.3** **Given** that unposted receipt, **When** an eligible invoice first posts those twelve pieces, **Then** HTTP `200` creates twelve units worth 3.000 KWD once.
- **AC-FR-004.4** **Given** stock already received, **When** a second independent posting attempts to receive it again, **Then** HTTP `400 STOCK_ALREADY_UPDATED` preserves the original quantity and value. Stock change 0.000, new postings 0.000 KWD.
- **AC-FR-004.5** **Given** C, **When** W12 posts, W13 bills twelve twice and each eligible invoice is cancelled before W14 cancellation, **Then** assert successive (Inventory debit, payable credit, 5910 credit, Uo) in fils of (8,0,8,10000), (5008,5000,8,5000), (10008,10000,8,0), (5008,5000,8,5000), (8,0,8,10000), (0,0,0,0). Each transition succeeds once. Independently return twelve after full billing and assert (5004,5000,4,0), then undo back to full billing.
- **AC-FR-004.6** **Given** an explicit zero GRN for C with all four totals zero, **When** billed without posting stock, **Then** totals become (10000,10000,0,−10000) with zero stock. On an independent invoice-owned receipt expect (10008,10000,8,0) and 24 units. Eligible invoice cancellation in each case restores zero. Repeat with ordinary suppression and compare §8.7.

#### FR-005 — Deterministic acquisition order

FIFO ordering MUST apply §2.4 restock priority, authoritative posting positions and stable line identity. Backdated commercial documents MUST NOT reorder accepted consumption.

**Acceptance criteria**

- **AC-FR-005.1** **Given** ten pieces posted first at 1.000 and ten posted later at 2.000 with an earlier invoice date, **When** five sell, **Then** HTTP `200` recognises 5.000 KWD COGS and leaves fifteen worth 25.000 KWD.
- **AC-FR-005.2** **Given** two incoming two-piece lines at the same timestamp worth 2.000 and 4.000, **When** their first two pieces issue and the evidence is replayed, **Then** HTTP `200` returns the identical source ordering and 2.000 KWD cost. Two pieces worth 4.000 KWD remain.

#### FR-006 — Base units and physical precision

Layer quantities and issues MUST use 018 base quantities and historical conversion snapshots.

**Acceptance criteria**

- **AC-FR-006.1** **Given** two cartons of 24 at 6.000 and 12.000 KWD, **When** one carton and five pieces sell, **Then** HTTP `200` consumes 29 pieces, recognises 8.500 KWD COGS and leaves nineteen worth 9.500 KWD.
- **AC-FR-006.2** **Given** flour at 1.000 KWD/kg, **When** conversion produces 0.0025 kg, **Then** HTTP `400 UOM_QTY_NOT_REPRESENTABLE` commits zero quantity and 0.000 KWD.
- **AC-FR-006.3** **Given** a valid 24-piece carton, **When** the client submits 23 as the final base quantity, **Then** HTTP `400 UOM_BASE_QTY_MISMATCH` preserves the entire layer. Stock change 0.000, new postings 0.000 KWD.

#### FR-007 — Zero cost and missing evidence

An independently established zero acquisition cost MUST be valid. An absent or inconsistent cost MUST never become an assumed zero.

**Acceptance criteria**

- **AC-FR-007.1** **Given** Z, **When** two pieces sell for 6.000 KWD, **Then** HTTP `200` leaves three pieces and recognises 0.000 KWD COGS with no unnecessary zero-value voucher.
- **AC-FR-007.2** **Given** five pieces with missing required layer evidence, **When** two are requested, **Then** HTTP `409 STOCK_LEDGER_INCONSISTENT` preserves five pieces and 0.000 KWD new financial effects.

#### FR-008 — Non-physical operations

A reservation, hold, preview, quotation, catalogue edit, payment-only event or stock-neutral document MUST NOT create or consume FIFO supply.

**Acceptance criteria**

- **AC-FR-008.1** **Given** F, **When** eight pieces are reserved and released, **Then** HTTP `200` leaves twenty pieces worth 30.000 KWD and zero FIFO issues.
- **AC-FR-008.2** **Given** F, **When** an item cost is manually changed to 5.000, **Then** HTTP `200` leaves both FIFO layers unchanged and the next one-piece issue costs 1.000 KWD.
- **AC-FR-008.3** **Given** a 3.000 KWD payment collected against an existing invoice, **When** payment succeeds, **Then** HTTP `200` creates zero additional physical quantity and zero additional COGS.

### B. Ordinary consumption and historical cost

#### FR-009 — First available financial layer

Every ordinary physical decrement MUST consume available positive layers in §2.4 order until the required quantity is satisfied or an authorised deficit is established.

**Acceptance criteria**

- **AC-FR-009.1** **Given** F, **When** twelve pieces are issued, **Then** HTTP `200` consumes ten from the first layer and two from the second for 14.000 KWD. Eight pieces worth 16.000 KWD remain.
- **AC-FR-009.2** **Given** the resulting eight pieces, **When** all eight issue, **Then** HTTP `200` recognises 16.000 KWD and leaves zero quantity and zero acquisition value.

#### FR-010 — Complete movement allocation

Every eligible physical movement MUST have complete financial coverage.

The sum of quantity allocations must equal the physical magnitude. The allocated acquisition and carrying amounts must equal the movement's authoritative amounts.

**Acceptance criteria**

- **AC-FR-010.1** **Given** F, **When** a twelve-piece issue commits, **Then** HTTP `200` records allocation quantities ten and two and amounts 10.000 and 4.000 KWD against one twelve-piece movement. Eight pieces worth 16.000 KWD remain.
- **AC-FR-010.2** **Given** a proposed twelve-piece issue with only eleven financially evidenced units, **When** posting is attempted, **Then** HTTP `409 STOCK_LEDGER_INCONSISTENT` leaves twenty pieces and 30.000 KWD intact.

#### FR-011 — Repeated item lines

Multiple document lines consuming the same stock key MUST share one evolving FIFO queue while retaining independent commercial and cost ownership.

**Acceptance criteria**

- **AC-FR-011.1** **Given** F, **When** one invoice contains two lines of six pieces, **Then** HTTP `200` records costs 6.000 and 8.000 KWD respectively, total 14.000 KWD and remaining stock eight.
- **AC-FR-011.2** **Given** F without negative authority, **When** two lines each demand eleven pieces, **Then** HTTP `400 INSUFFICIENT_STOCK` leaves all twenty pieces and 30.000 KWD unchanged.

#### FR-012 — Immutable sale cost

Each stock-bearing sale line MUST retain its original recognised FIFO amount, its effective returns and any independently linked subsequent valuation adjustments.

Historical cost MUST be available even if the item is subsequently renamed, repriced or deactivated.

**Acceptance criteria**

- **AC-FR-012.1** **Given** a twelve-piece sale from F, **When** the item cost changes to 8.000, **Then** HTTP `200` invoice history preserves original COGS 14.000 KWD and the acquisition sources. Stock stays at eight pieces.
- **AC-FR-012.2** **Given** a proven zero-cost sale of two units and a legacy sale without cost evidence, **When** history opens, **Then** HTTP `200` distinguishes measured 0.000 KWD from unavailable historical cost.

#### FR-013 — POS checkout and offline submission

All successful stock-bearing POS transactions MUST establish FIFO cost using the accepted server-side stock order.

Offline capture time MUST NOT reserve a historical layer or authorise a client-supplied cost.

**Acceptance criteria**

- **AC-FR-013.1** **Given** F and an offline order for five pieces, **When** another checkout consumes the first ten before synchronisation, **Then** successful sync returns HTTP `200`, recognises 10.000 KWD COGS and leaves five worth 10.000 KWD.
- **AC-FR-013.2** **Given** that synchronisation already committed, **When** the same supported offline operation is replayed, **Then** HTTP `200` returns the original result and produces zero additional quantity or cost. Five pieces worth 10.000 KWD remain.
- **AC-FR-013.3** **Given** an invalidated historical unit conversion, **When** offline posting is attempted, **Then** HTTP `409 UOM_OFFLINE_CONVERSION_CONFLICT` preserves the current inventory. Stock change 0.000, new postings 0.000 KWD.

#### FR-014 — Layaway and sales-order fulfilment

Layaway completion and sales-order invoicing MUST consume FIFO cost at physical fulfilment.

Prepayments and reservations must never consume the same cost beforehand.

The pending sale created by `sales-orders/[id]/create-invoice` owns a cost-only `fifo_fulfilment` voucher keyed by tenant and sale ID at each physical fulfilment under `autoPostSales`. Debit COGS and credit Inventory once for issued A. Record suppression explicitly. Keep revenue, collection and payment timing unchanged. Later payment or sale finalisation must exclude this cost. Return or void consumes the corresponding unreversed evidence only, under §3.10.

**Acceptance criteria**

- **AC-FR-014.1** **Given** F and a twelve-piece layaway worth 36.000 KWD, **When** the layaway completes, **Then** HTTP `200` recognises 14.000 KWD COGS, leaves eight pieces and releases only its own commitment.
- **AC-FR-014.2** **Given** an equivalent approved sales order, **When** twelve pieces are invoiced, **Then** HTTP `200` produces the same 14.000 KWD acquisition consumption and applicable ordinary posting once. Eight pieces worth 16.000 KWD remain.
- **AC-FR-014.3** **Given** the sales order fulfils six pieces twice, **When** each invoice succeeds, **Then** HTTP `200` twice recognises 6.000 and 8.000 KWD respectively. Stock falls to fourteen then eight pieces.
- **AC-FR-014.4** **Given** the pending invoice in AC-FR-014.2, **When** payment posts, **Then** the original 14.000 cost remains the only cost voucher. Independently void the eligible unpaid invoice and restore 14.000 and twelve units once. Repeat suppressed with no ordinary cost GL.

#### FR-015 — Restaurant product settlement

Restaurant ordinary order completion and POS settlement MUST recognise the same stock-bearing product cost for equivalent physical consumption.

**Acceptance criteria**

- **AC-FR-015.1** **Given** F and a restaurant order for twelve stocked products worth 36.000 KWD, **When** the ordinary completion route settles, **Then** HTTP `200` recognises 14.000 KWD COGS and leaves eight.
- **AC-FR-015.2** **Given** an independent identical order settled through POS, **When** checkout completes, **Then** HTTP `200` produces identical stock, 14.000 KWD COGS and 36.000 KWD revenue.
- **AC-FR-015.3** **Given** an unavailable required ingredient, **When** product and ingredient consumption must complete together, **Then** HTTP `400 INSUFFICIENT_STOCK` preserves the twenty products and commits 0.000 KWD.

#### FR-016 — Recipe consumption

Each actual ingredient movement MUST use the ingredient's own warehouse FIFO queue and exact converted quantity.

Where the recipe creates the inventory cost, the meal's estimated recipe price MUST NOT also be charged as a second inventory expense.

**Acceptance criteria**

- **AC-FR-016.1** **Given** K, **When** 750 g are consumed, **Then** HTTP `200` takes 0.500 kg at 1.000 and 0.250 kg at 2.000, total 1.000 KWD, leaving 1.250 kg worth 2.500 KWD.
- **AC-FR-016.2** **Given** the same recipe's catalogue estimate of 2.000 KWD, **When** actual consumption posts, **Then** HTTP `200` recognises only the 1.000 KWD actual ingredient cost for that component. Flour stock ends at 1.250 kg.
- **AC-FR-016.3** **Given** an independent stocked packaged product costing 1.000 KWD plus a separately consumed ingredient costing 0.500, **When** both are genuinely required, **Then** HTTP `200` recognises 1.500 KWD total cost once.

#### FR-017 — Split invoices

A split invoice MUST own the cost of its accepted physical units and its applicable share of actual ingredient consumption.

The initial split preview must not freeze an estimate as final COGS.

Prospectively supersede the 018 split cost freeze and equality checks only. Version the allocation digest. Keep the prior digest chain, bill and line ancestry, commercial fractions, discounts, tax and exact allocated base counts. Version 2 excludes provisional cost, stores `allocatedCost` null for unissued lines and never distributes an unissued cost remainder. Verify old requests against their original version. Preserve accepted replay and issued v1 costs. Under the split lock validate and chain any outstanding v1 allocation into v2 before new issue, retaining accepted counts and terms. Return `409 SPLIT_CHANGED` on stale unaccepted evidence and require refreshed confirmation. Never rehash a historical result with today's costs.

At physical issue persist immutable allocation IDs, `restaurantAllocatedCost` and `line_cogs` on the linked sale line for the issuing share, including measured zero. The part links to that evidence without changing the accepted digest. Preview, refund and GL resolve the issuing line. Void retires only its live entitlement and restores its owned intervals under Q2. Replacement keeps fresh deterministic identities and the released counts and terms, never copies the old cost. Re-split only unissued shares. Reissue uses the then-current FIFO queue except for already retained ingredient consumption under 027.

**Acceptance criteria**

- **AC-FR-017.1** **Given** two pieces at 1.000 followed by three at 2.000 and a five-piece carton split commercially into two bills of 6.000 KWD each, **When** bill A owns two pieces and B owns three and A issues first, **Then** HTTP `200` records A cost 2.000 and B cost 6.000 KWD. Stock ends at zero.
- **AC-FR-017.2** **Given** that completed split, **When** one B piece returns, **Then** HTTP `200` returns only B's entitlement and reverses 2.000 KWD COGS without changing A's cost. One piece is back in stock.
- **AC-FR-017.3** **Given** two split payments against one 0.750 kg recipe consumption from K, **When** final settlement completes, **Then** HTTP `200` leaves 1.250 kg and combined ingredient cost 1.000 KWD, with one physical consumption.
- **AC-FR-017.4** **Given** F and an unpaid two-piece share priced at 6.000 KWD previewed before another sale consumes ten, **When** that share issues, **Then** HTTP `200` preserves 6.000 KWD revenue, charges 4.000 KWD COGS and leaves eight worth 16.000 KWD.
- **AC-FR-017.5** **Given** A in AC-FR-017.1 issued then voided, **When** two extra units arrive at 3.000 and another sale takes the restored two before replacement issues, **Then** replacement revenue is 6.000 and cost is 4.000, with three units left and no second A claim. Test old accepted replay, unpaid v1 transition, stale digest refusal and reissue replay.

#### FR-018 — Work-order parts and WIP

A work-order part's acquisition cost MUST be recognised once across physical issue, WIP transfer, invoice, cancellation and reversal.

Existing labour and non-inventory cost treatment remains unchanged.

Partition by persisted part and physical issue ID. A reservation or selling amount proves no capitalisation. With no prior issue, issue once at invoicing and send A only to direct sale COGS. For a proven prior issue with no recognition, recognise its saved A directly once when applicable. Exclude already recognised direct shares. For live posted Dr WIP / Cr Inventory shares send only their outstanding saved A to `postWorkOrderInvoiceWipToGL` (Dr COGS / Cr WIP). Never pass the same amount into both helpers. Retain proven suppression. Reject ambiguous or overlapping evidence with `409 STOCK_LEDGER_INCONSISTENT`. Invert release before capitalisation on a physical cancellation, restoring only quantities actually returned. Invoice-only undo leaves retained WIP and stock intact. No production caller of `postWorkOrderPartsToGL` establishes prior WIP on this baseline.

**Acceptance criteria**

- **AC-FR-018.1** **Given** F and twelve tracked parts invoiced for 48.000 KWD, **When** invoicing completes without prior WIP recognition, **Then** HTTP `200` leaves eight parts and posts 14.000 KWD ordinary part COGS.
- **AC-FR-018.2** **Given** the same 14.000 KWD part cost was already transferred from Inventory into WIP, **When** invoicing completes, **Then** HTTP `200` transfers 14.000 KWD from WIP into COGS without a second Inventory credit. Stock stays at eight parts.
- **AC-FR-018.3** **Given** the eligible completed work order, **When** cancellation restores all original parts, **Then** HTTP `200` restores twenty pieces and 30.000 KWD acquisition value and reverses the actual 14.000 KWD effect once.

#### FR-019 — Excluded commercial lines

Gift-card issuance, services, non-stock products, standalone labour, tips, delivery charges, payment fees and tax MUST NOT consume FIFO layers merely because they appear on a sales document.

**Acceptance criteria**

- **AC-FR-019.1** **Given** F, **When** a 3.000 KWD stocked product and a 10.000 KWD gift card sell together, **Then** HTTP `200` leaves nineteen pieces and recognises only 1.000 KWD inventory COGS.
- **AC-FR-019.2** **Given** twenty inventory pieces, **When** a 15.000 KWD labour-only invoice settles, **Then** HTTP `200` leaves twenty pieces, 30.000 KWD acquisition value and zero FIFO consumption.

### C. Customer and supplier compensation

#### FR-020 — Original customer cost entitlement

Customer returns MUST use the original sale's effective cost entitlement.

A later purchase or current item price must never determine the returned cost.

**Acceptance criteria**

- **AC-FR-020.1** **Given** eight pieces originally issued at 1.000 and a subsequent receipt at 4.000, **When** three original pieces return, **Then** HTTP `200` reverses 3.000 KWD and refunds their original 9.000 KWD commercial entitlement. Stock increases by three pieces.
- **AC-FR-020.2** **Given** an original mixed-layer twelve-piece movement costing 14.000 KWD, **When** six are returned under the parent compensation contract, **Then** HTTP `200` reverses 7.000 KWD, leaving 7.000 KWD effective COGS and six units of remaining entitlement. Stock increases by six pieces.

#### FR-021 — Historical return quantity and unit

Returns in a different permitted unit MUST remain bounded by the original base quantity, commercial component allocation and historical cost allocation.

**Acceptance criteria**

- **AC-FR-021.1** **Given** a carton sold for 7.800 KWD with 24 pieces costing exactly 6.000 KWD, **When** three individual pieces return, **Then** HTTP `200` refunds 0.975 KWD, restores three pieces and reverses 0.750 KWD COGS.
- **AC-FR-021.2** **Given** 22 pieces previously returned, **When** another three are requested, **Then** HTTP `400 RETURN_ITEM_OVER_QUANTITY` preserves the two remaining pieces of entitlement. Stock change 0.000, new postings 0.000 KWD.
- **AC-FR-021.3** **Given** a structured original line with incomplete mandatory conversion evidence, **When** the return is attempted, **Then** HTTP `400 UOM_SNAPSHOT_INVALID` produces zero stock and financial effects. Stock change 0.000, new postings 0.000 KWD.

#### FR-022 — Restored layer position

A customer restock MUST place its available segment at the front under §2.4, retaining the original compensated amounts and lineage. Preserve original physical identity and 026 FEFO under §2.5.

A true cancellation or void must restore the original financial ownership wherever its intervals remain identifiable.

**Acceptance criteria**

- **AC-FR-022.1** **Given** ten pieces at 1.000 were sold and ten pieces at 2.000 remain, **When** two sold pieces return, **Then** HTTP `200` leaves twelve pieces worth 22.000 KWD, including a returned segment worth 2.000 KWD.
- **AC-FR-022.2** **Given** that result under Q2, **When** one piece sells, **Then** HTTP `200` consumes a returned unit at 1.000 KWD and leaves eleven pieces worth 21.000 KWD.
- **AC-FR-022.3** **Given** the same original sale is instead fully voided without active returns, **When** the next one-piece sale commits, **Then** HTTP `200` consumes the restored oldest cost of 1.000 KWD.
- **AC-FR-022.4** **Given** F sold as ten then one, **When** one from each sale restocks in that order, **Then** HTTP `200` twice leaves eleven worth 21.000 KWD. The next two single sales cost 2.000 then 1.000 KWD, leaving nine worth 18.000 KWD. Replay of a supported return cannot reorder the queue.

#### FR-023 — Partial and out-of-order compensation

Partial returns, voids and eligible return cancellations MUST maintain the remaining quantity, acquisition amount, carrying value and rounding entitlement independently of processing order.

**Acceptance criteria**

- **AC-FR-023.1** **Given** one original issue of C, **When** one then 23 pieces return, **Then** HTTP `200` twice reverses exactly 0.417 and 9.583 KWD COGS and zero and 0.008 KWD rounding. Stock rises from zero to one then 24 pieces.
- **AC-FR-023.2** **Given** an original issue of 9.996 KWD for 24, **When** one then 23 return, **Then** HTTP `200` twice restores A/V of 0.417/0.418 and 9.579/9.590 KWD. Stock rises from zero to one then 24 pieces.
- **AC-FR-023.3** **Given** two one-piece supplier returns against an unused 9.996 KWD receipt of 24, **When** the first eligible unpaid return is cancelled and replaced, **Then** HTTP `200` cancellation restores stock to 23 and HTTP `201` replacement leaves 22. Preserve the second return at A/V 0.416/0.416 KWD. Completing the remaining 22 by supplier return (HTTP `201`) exhausts all 24 units, 9.996 KWD acquisition and 10.008 KWD carrying value exactly.
- **AC-FR-023.4** **Given** the entire original entitlement has been compensated, **When** another piece is requested, **Then** HTTP `400 RETURN_ITEM_OVER_QUANTITY` produces 0.000 KWD additional reversal.
- **AC-FR-023.5** **Given** AC-FR-023.3, **When** another piece precedes the final 21, **Then** assert every intermediate voucher in §3.9 including K 417 versus Ah 416 fils and final zero Inventory, payable, 5910 and cumulative settlement.

#### FR-024 — Customer return previews

Both inherited return-preview workflows and final submission MUST agree on historical quantity and cost entitlement, subject to locked revalidation.

Cost exposure remains permission-controlled.

**Acceptance criteria**

- **AC-FR-024.1** **Given** four returnable pieces costing 4.000 KWD, **When** an authorised preview requests two, **Then** HTTP `200` identifies two remaining after the request, 6.000 KWD refund and 2.000 KWD cost reversal without any writes.
- **AC-FR-024.2** **Given** a competing return consumes three before the preview is submitted, **When** the original two-piece claim is posted, **Then** HTTP `400 RETURN_ITEM_OVER_QUANTITY` preserves the remaining one-piece entitlement. Stock change 0.000, new postings 0.000 KWD.

#### FR-025 — Physical batch and serial restoration

Historical cost compensation MUST coexist with 026 original batch and serial entitlement.

A financial allocation cannot authorise a different physical return.

**Acceptance criteria**

- **AC-FR-025.1** **Given** B and a four-piece L2 sale costing 4.000 KWD, **When** two original L2 pieces return, **Then** HTTP `200` restores two L2 pieces and reverses 2.000 KWD, even though L2 was purchased at 2.000 each.
- **AC-FR-025.2** **Given** a sale with multiple returnable batches requiring identification, **When** batch information is omitted, **Then** HTTP `400 BATCH_RETURN_SELECTION_REQUIRED` preserves all cost entitlements. Stock change 0.000, new postings 0.000 KWD.
- **AC-FR-025.3** **Given** a serial belonging to another original sale, **When** a return attempts to use it, **Then** HTTP `400 UOM_SERIAL_INVALID` produces zero additional stock or COGS reversal. Stock change 0.000, new postings 0.000 KWD.

#### FR-026 — Supplier returns

A supplier return MUST preserve the original commercial purchase entitlement, actual eligible physical source and the original 025 rounding allocation.

For an available original financial supply, remove its eligible outstanding acquisition amount directly.

Apply §3.9 in preview and commit. A changed catalogue price, replacement receipt or ordinary posting switch cannot expand the original remainder.

**Acceptance criteria**

- **AC-FR-026.1** **Given** an unused receipt of ten pieces at 1.250, **When** two are returned to the supplier, **Then** HTTP `201` leaves eight pieces worth 10.000 KWD, records 2.500 KWD supplier credit and zero customer COGS.
- **AC-FR-026.2** **Given** C, **When** one then 23 pieces are returned to the supplier, **Then** HTTP `201` twice records supplier credits totalling 10.000 KWD and rounding debits of zero and 0.008 KWD. Stock falls to 23 then zero.
- **AC-FR-026.3** **Given** ten L1 pieces have been physically exhausted while ten L2 pieces remain, **When** an L1 receipt reversal is requested, **Then** HTTP `400 INSUFFICIENT_STOCK` preserves L2 and its financial value. Stock change 0.000, new postings 0.000 KWD.
- **AC-FR-026.4** **Given** F after ten sell, **When** two are claimed against the first receipt, **Then** HTTP `409 SUPPLIER_RETURN_LAYER_CONSUMED` returns the §3.9 message. Ten worth 20.000 KWD and COGS 10.000 KWD remain. No credit or posting. Repeat with equal-price replacements worth 10.000 KWD and ordinary posting disabled. Separately restock one customer unit from that sale at 1.000 KWD. A one-unit supplier claim still fails with the same code and leaves eleven worth 21.000 KWD. The next sale consumes the restock for 1.000 KWD.
- **AC-FR-026.5** **Given** F after eight sell, **When** the two remaining original pieces return, **Then** HTTP `201` leaves ten worth 20.000 KWD, debits payable and credits Inventory 2.000 KWD each with no rounding. A further claim of one fails with HTTP `409 SUPPLIER_RETURN_LAYER_CONSUMED`.
- **AC-FR-026.6** **Given** fresh F after eight sell, **When** three are requested against the first receipt, **Then** HTTP `409 SUPPLIER_RETURN_LAYER_CONSUMED` preserves twelve worth 22.000 KWD and zero supplier credit. Repeat as two lines of two and one. A valid two-piece preview followed by a one-piece sale must fail on commit with the same code, preserving eleven worth 21.000 KWD.
- **AC-FR-026.7** **Given** two units of commercial allowance remaining and sufficient other stock, **When** three are claimed, **Then** HTTP `400 UOM_SUPPLIER_RETURN_OVER_QUANTITY` preserves both units. Independently claim an unrelated lot and expect HTTP `400 BATCH_SOURCE_MISMATCH` and 0.000 KWD new postings.
- **AC-FR-026.8** **Given** the §3.9 direct regression after one sale, **When** the remaining 23 return, **Then** HTTP `201` removes 9.579/9.591 KWD, reverses historical 9.580/9.592 KWD, debits 5910 by 0.012 KWD and credits settlement by 0.001 KWD. Stock and Inventory end at zero. Repeat with purchase posting suppressed, preserving both precision legs and bridging the 9.580 KWD ordinary credit. Verify supported replay and rollback on a failed second leg.

#### FR-027 — Purchase cancellation and eligible deletion

Station 6.2 purchase deletion and cancellation eligibility MUST remain authoritative. The later 025 Q3 and FR-061 supersede the conflicting 018 spec line 746 restriction for eligible pending unpaid purchases and negative returns. Preserve status, payment, dependency, supplier, warehouse, availability and source checks and durable ID and number. A never-posted draft has no invented reversal.

A valid compensation must preserve durable document identity, remaining financial supply, original supplier amounts and applicable rounding reversals. W14/W15 reversals of an original purchase require the eligible original ownership. If physical supply is insufficient use `400 INSUFFICIENT_STOCK`. If only unrelated financial intervals remain and source compensation cannot be proven use `409 PURCHASE_STOCK_REVERSAL_UNRESOLVED`. An invoice without its own physical posting reverses only the eligible document effects.

**Acceptance criteria**

- **AC-FR-027.1** **Given** an eligible unpaid purchase of ten pieces at 1.250, **When** deleted, **Then** HTTP `200` restores zero stock, reverses 12.500 KWD once and retains original and compensating evidence.
- **AC-FR-027.2** **Given** only two pieces available against a required ten-piece reversal, **When** eligible deletion is attempted, **Then** HTTP `400 INSUFFICIENT_STOCK` leaves the purchase, supplier balance and remaining 2.500 KWD inventory unchanged.
- **AC-FR-027.3** **Given** ambiguous historical receipt evidence, **When** cancellation is attempted, **Then** HTTP `409 PURCHASE_STOCK_REVERSAL_UNRESOLVED` preserves all physical and financial records. Stock change 0.000, new postings 0.000 KWD.
- **AC-FR-027.4** **Given** an otherwise eligible purchase with existing payments, **When** deletion is attempted, **Then** HTTP `400 PURCHASE_HAS_PAYMENTS` commits no layer or accounting change. Stock change 0.000, new postings 0.000 KWD.
- **AC-FR-027.5** **Given** the posted return in AC-FR-026.8 is pending, unpaid and eligible with changed defaults, **When** cancelled or independently deleted, **Then** HTTP `200` restores 23 at 9.579/9.591 KWD, releases 23 allowance, restores 9.580 KWD supplier liability, credits original 5910 by 0.012 KWD and debits the saved settlement account by 0.001 KWD once. Repeated unsupported deletion gives HTTP `404 ROW_NOT_FOUND`.
- **AC-FR-027.6** **Given** the same return with an unusable saved settlement account, **When** deletion is attempted, **Then** HTTP `409 FIFO_SETTLEMENT_ACCOUNT_UNAVAILABLE` preserves zero stock and the 0.001 KWD settlement credit.

### D. Waste, adjustments and transfers

#### FR-028 — Standalone waste

Every new physical standalone disposal MUST consume FIFO acquisition cost and recognise ordinary waste on mapped 5500 under §3.4 and 027 FR-033.

**Acceptance criteria**

- **AC-FR-028.1** **Given** F, **When** twelve pieces are discarded, **Then** HTTP `200` posts 14.000 KWD ordinary waste, leaves eight pieces worth 16.000 KWD and creates no sale COGS.
- **AC-FR-028.2** **Given** C and sales auto-posting disabled, **When** all pieces are discarded, **Then** HTTP `200` recognises 10.000 KWD ordinary waste and 0.008 KWD rounding debit. Stock ends at zero.
- **AC-FR-028.3** **Given** Z, **When** two pieces are discarded, **Then** HTTP `200` leaves three and records measured waste 0.000 KWD without unnecessary accounting rows.

#### FR-029 — Customer return as waste

A return classified as waste MUST first compensate the original sale's cost and then consume the same restored financial allocation.

The immediate disposal must not consume unrelated available FIFO supply.

**Acceptance criteria**

- **AC-FR-029.1** **Given** twenty unrelated pieces worth 30.000 KWD and two sold pieces whose original cost was 5.000 KWD, **When** those two return as waste, **Then** HTTP `200` leaves the original twenty pieces and 30.000 KWD untouched, reverses 5.000 KWD COGS and records 5.000 KWD waste.
- **AC-FR-029.2** **Given** the original C sale, **When** all pieces return as waste, **Then** HTTP `200` produces the two distinct 0.008 KWD pairs in §3.5 and final stock zero.
- **AC-FR-029.3** **Given** the original ordinary sale and return posting is suppressed under 027, **When** the same return-as-waste succeeds, **Then** HTTP `200` retains 10.000 KWD measured waste, suppresses the linked ordinary cost legs together and still posts each required 5910 pair. Stock ends at zero.
- **AC-FR-029.4** **Given** an injected persistence fault occurs after the proposed receipt, **When** the operation rolls back, **Then** HTTP `500 STOCK_POSTING_FAILED` preserves the original zero stock, zero refund and zero new waste. Stock change 0.000, new postings 0.000 KWD.
- **AC-FR-029.5** **Given** a settled 24-unit deficit under §3.8, **When** all or twelve then twelve are returned as waste, **Then** check each receipt, release and disposal voucher against the C and C− cases there. Verify posted and suppressed modes, no rematch, unchanged final stock and atomic rollback on a failed disposal correction.

#### FR-030 — Waste corrections

A permitted whole standalone-waste reversal MUST restore the exact historical acquisition and carrying amounts and reverse the original expense and rounding once.

**Acceptance criteria**

- **AC-FR-030.1** **Given** twelve pieces discarded from F for 14.000 KWD and the catalogue cost later changed to 5.000, **When** the disposal is reversed, **Then** HTTP `200` restores twenty pieces worth 30.000 KWD and reverses 14.000 KWD.
- **AC-FR-030.2** **Given** C discarded in full, **When** the disposal is reversed, **Then** HTTP `200` restores 24 pieces, 10.000 KWD acquisition, 10.008 KWD carrying value and a 0.008 KWD rounding credit.
- **AC-FR-030.3** **Given** conflicting serial ownership after disposal, **When** correction is attempted, **Then** HTTP `409 WASTE_REVERSAL_CONFLICT` preserves the recognised waste and physical state. Stock change 0.000, new postings 0.000 KWD.

#### FR-031 — Kitchen consumption ownership

The integrated 027 lifecycle MUST retain FIFO allocations for effective ingredient consumption through commercial void, reopen, reissue and disposal.

Only actual additional physical consumption may create a new FIFO issue. Apply 027 T043–T046 to individual sent-line reduction, replacement and deletion, whole cancellation and both settlement paths. Check sent quantities, last-line restrictions, branch, made decision and grants before writes or replay, including offline dispatch. Acknowledgement never disposes. Reclassify retained posted cost once, preserve proven suppression and consume only fresh demand on reissue.

**Acceptance criteria**

- **AC-FR-031.1** **Given** 0.750 kg consumed from K for 1.000 KWD, **When** the invoice is commercially voided and reissued without cooking again, **Then** HTTP `200` on each eligible operation leaves 1.250 kg and 1.000 KWD effective ingredient COGS.
- **AC-FR-031.2** **Given** that consumption is subsequently classified as made and discarded, **When** withdrawal completes, **Then** HTTP `200` leaves 1.250 kg, zero effective ingredient COGS and 1.000 KWD waste.
- **AC-FR-031.3** **Given** an unmade meal with no consumption, **When** the authorised user chooses “not made”, **Then** HTTP `200` leaves 2.000 kg and zero new COGS or waste. Waste remains 0.000 KWD.
- **AC-FR-031.4** **Given** a confirmed made meal requiring a new 0.750 kg issue, **When** authorised disposal completes before settlement, **Then** HTTP `200` leaves 1.250 kg and records 1.000 KWD waste once.

#### FR-032 — Manual and bulk stock adjustments

A decrease MUST consume FIFO layers. A genuine increase MUST create new supply using its authoritative adjustment valuation.

An absolute stock setting must apply only its signed physical difference.

**Acceptance criteria**

- **AC-FR-032.1** **Given** F, **When** stock is set to eight, **Then** HTTP `200` issues twelve pieces for 14.000 KWD and leaves eight worth 16.000 KWD.
- **AC-FR-032.2** **Given** eight pieces worth 16.000 KWD, **When** three are added at an authoritative 1.500 each, **Then** HTTP `200` leaves eleven worth 20.500 KWD.
- **AC-FR-032.3** **Given** F and an adjustment setting twenty pieces to twenty, **When** saved, **Then** HTTP `200` creates no movement, layer, cost or 5910 pair. Stock stays at twenty and the cost change is 0.000 KWD.
- **AC-FR-032.4** **Given** an increase of three with no eligible cost evidence, **When** submitted, **Then** HTTP `409 STOCK_LEDGER_INCONSISTENT` preserves the existing quantities and amounts. Stock change 0.000, new postings 0.000 KWD.

#### FR-033 — Stock takes

A completed stock take MUST use the locked physical variance and actual FIFO cost of a shortage. A count-sheet estimate must never override the final posted amount.

**Acceptance criteria**

- **AC-FR-033.1** **Given** F and a count of eight, **When** the count completes, **Then** HTTP `200` records a twelve-piece shortage costing 14.000 KWD and leaves eight worth 16.000 KWD.
- **AC-FR-033.2** **Given** the count was captured at twenty and an intervening sale reduces stock to eighteen, **When** completion is attempted, **Then** HTTP `409 STALE_STOCK_COUNT` preserves the eighteen pieces and their remaining 28.000 KWD value.
- **AC-FR-033.3** **Given** an excess of two with authorised valuation of 1.500 each, **When** completion succeeds, **Then** HTTP `200` creates new supply of two worth 3.000 KWD. Stock increases by two pieces.

#### FR-034 — Transfer approval and shipment

Approval MUST reserve physical stock without financial consumption.

Shipment MUST consume source FIFO allocations and preserve those exact amounts in transit.

**Acceptance criteria**

- **AC-FR-034.1** **Given** T, **When** a twelve-piece transfer is approved, **Then** HTTP `200` leaves A at twenty worth 30.000 KWD, reserves twelve and recognises zero transfer cost expense.
- **AC-FR-034.2** **Given** the approved transfer, **When** it ships, **Then** HTTP `200` leaves A at eight worth 16.000 KWD and records twelve in transit worth 14.000 KWD.
- **AC-FR-034.3** **Given** the shipment has already occurred, **When** another unsupported shipment transition is attempted, **Then** HTTP `400 INVALID_DOCUMENT_STATE` preserves the original in-transit allocation. Stock change 0.000, new postings 0.000 KWD.

#### FR-035 — Transfer destination

A destination receipt MUST establish incoming FIFO segments carrying the exact financial allocation from shipment.

Destination ordering uses the destination receipt position. Shipment segment order is preserved within that receipt.

**Acceptance criteria**

- **AC-FR-035.1** **Given** T's twelve-piece shipment, **When** B receives it, **Then** HTTP `200` shows B with five at 3.000, ten at 1.000 and two at 2.000, total seventeen worth 29.000 KWD.
- **AC-FR-035.2** **Given** that destination, **When** six pieces sell, **Then** HTTP `200` consumes the original five at 3.000 and one transferred piece at 1.000, total 16.000 KWD, leaving eleven worth 13.000 KWD.
- **AC-FR-035.3** **Given** C ships before a catalogue change to 0.900, **When** received, **Then** HTTP `200` establishes acquisition 10.000 KWD and carrying value 10.008 KWD with the original opposite 0.008 KWD rounding pair. Destination stock increases by 24 pieces.

#### FR-036 — Transfer loss

A transfer shortfall MUST post full receipt followed by a separately identified negative adjustment against the affected shipment supply.

Existing destination stock must not finance the loss.

**Acceptance criteria**

- **AC-FR-036.1** **Given** B already holds five pieces at 3.000 and receives six transferred pieces costing 1.000 each, **When** one is documented lost, **Then** HTTP `200` leaves ten pieces worth 20.000 KWD and recognises loss 1.000 KWD.
- **AC-FR-036.2** **Given** C, **When** three transferred pieces are lost, **Then** HTTP `200` leaves 21 pieces, acquisition 8.750, carrying value 8.757, loss 1.250 and rounding debit 0.001 KWD.
- **AC-FR-036.3** **Given** a serialised shipment with an unidentifiable missing serial, **When** short receipt is submitted, **Then** HTTP `400 SERIAL_SHORTFALL_NAMES_REQUIRED` leaves the shipment in transit with its original cost. Stock change 0.000, new postings 0.000 KWD.

#### FR-037 — Transfer reversal

An eligible in-transit cancellation MUST compensate the original shipment allocation. A completed reverse transfer must follow the established reverse-transfer workflow.

**Acceptance criteria**

- **AC-FR-037.1** **Given** T's twelve-piece shipment still in transit, **When** cancelled, **Then** HTTP `200` restores A to twenty worth 30.000 KWD and removes the 14.000 KWD in-transit value.
- **AC-FR-037.2** **Given** C shipped with a 0.008 KWD rounding debit, **When** cancelled in transit, **Then** HTTP `200` restores 24 pieces and credits the original 5910 account by 0.008 KWD once.
- **AC-FR-037.3** **Given** a completed transfer with insufficient eligible destination supply for reversal, **When** reversal is attempted, **Then** HTTP `400 INSUFFICIENT_STOCK` commits zero additional quantity or accounting effects. Stock change 0.000, new postings 0.000 KWD.

### E. Batch, serial and negative-stock integration

#### FR-038 — Independent physical and financial allocation

Batch tracking activation, physical FEFO, explicit batch selection and valuation MUST remain independent under §2.5.

**Acceptance criteria**

- **AC-FR-038.1** **Given** B, **When** four pieces are sold automatically, **Then** HTTP `200` records physical L2 consumption of four and financial consumption of four oldest units costing 4.000 KWD. Stock ends at sixteen pieces.
- **AC-FR-038.2** **Given** identical stock without batch tracking, **When** the same four sell, **Then** HTTP `200` produces the same 4.000 KWD COGS and 26.000 KWD remaining acquisition value. Sixteen pieces remain.
- **AC-FR-038.3** **Given** 24 pieces costing 10.000 KWD split between two batches, **When** all sell, **Then** HTTP `200` produces one parent 0.008 KWD rounding debit and zero duplicate batch-level pairs. Stock ends at zero.
- **AC-FR-038.4** **Given** B after ten L2 pieces sell at 10.000 KWD FIFO cost, **When** two original L2 pieces restock, **Then** HTTP `200` restores L2 to two and stock to twelve worth 22.000 KWD. The next automatic sale takes one L2 at 1.000 KWD, leaving L1 ten and L2 one worth 21.000 KWD combined.
- **AC-FR-038.5** **Given** B after an authorised manual sale of all ten L1 for 10.000 KWD cost, **When** two L1 restock and one sells automatically, **Then** HTTP `200` restores L1 to two and picks earlier-expiring L2. L1 two and L2 nine remain worth 21.000 KWD. The returned cost supplies 1.000 KWD COGS.
- **AC-FR-038.6** **Given** AC-FR-038.4 with L2 expired or quarantined before return, **When** two L2 restock and one sells automatically, **Then** HTTP `200` restores both blocked L2, picks eligible L1 and charges 1.000 KWD. L1 nine and L2 two remain worth 21.000 KWD. With no eligible supply or deficit authority, refusal leaves both queues unchanged.

#### FR-039 — Batch eligibility and serial identity

The financial queue MUST NOT override expiry, quarantine, manual lot entitlement, serial count or ownership checks.

**Acceptance criteria**

- **AC-FR-039.1** **Given** ten expired units and fourteen eligible units, **When** fifteen are requested even with negative authority, **Then** HTTP `409 BATCH_EXPIRED` preserves all 24 and their financial supply. Stock change 0.000, new postings 0.000 KWD.
- **AC-FR-039.2** **Given** five quarantined units worth 5.000 KWD and no eligible alternative, **When** two are requested, **Then** HTTP `409 BATCH_QUARANTINED` preserves the five units.
- **AC-FR-039.3** **Given** a serial associated with L1 and an explicit incompatible L2 selection, **When** a 1.000 KWD-cost issue is attempted, **Then** HTTP `400 BATCH_SERIAL_MISMATCH` preserves all financial allocations.

#### FR-040 — Reclassification without valuation

Identifying unknown stock, correcting batch composition, activating tracking and changing expiry metadata MUST NOT create or reprice financial inventory when physical quantity is unchanged.

**Acceptance criteria**

- **AC-FR-040.1** **Given** 24 unknown pieces carrying 10.000 KWD acquisition value, **When** ten are identified as L1, **Then** HTTP `200` leaves 24 pieces, 10.000 KWD acquisition and zero new rounding or COGS.
- **AC-FR-040.2** **Given** twelve pieces worth 9.000 KWD, **When** optional batch tracking becomes active, **Then** HTTP `200` preserves the single FIFO opening and prevents twelve additional financial units.

#### FR-041 — Negative-stock authority

Only the existing applicable server-verified 025 permission source may authorise a decrement beyond available stock.

At the reviewed baseline, this is the applicable active W06 POS register profile.

A mutable client flag, an unrelated enabled profile or a role name alone does not authorise a shortage.

**Acceptance criteria**

- **AC-FR-041.1** **Given** N, **When** the authorised POS sale posts, **Then** HTTP `200` records all five pieces, −3.000 remaining and 5.000 KWD total initial COGS.
- **AC-FR-041.2** **Given** the same profile holder attempts a standalone five-piece disposal from two pieces, **When** submitted, **Then** HTTP `400 INSUFFICIENT_STOCK` preserves two pieces and 2.000 KWD.
- **AC-FR-041.3** **Given** permission resolution is unavailable, **When** a shortage requires authority, **Then** HTTP `503 PERMISSIONS_UNAVAILABLE` commits zero physical and financial effects. Stock change 0.000, new postings 0.000 KWD.
- **AC-FR-041.4** **Given** two serialised units at 1.000 each, **When** an invalid stock-level assignment is submitted, **Then** HTTP `400 SERIAL_MISMATCH` preserves two worth 2.000 KWD. **Given** the same units, **When** an 018 three-unit line submits only two serials, **Then** HTTP `400 UOM_SERIAL_COUNT_MISMATCH` prevents a deficit.

#### FR-042 — Explicit deficit allocations

Each authorised shortage MUST establish a separately identifiable cost deficit with original source, quantity, provisional basis and remaining unsettled entitlement.

A deficit must never appear as available positive stock.

**Acceptance criteria**

- **AC-FR-042.1** **Given** N, **When** five sell, **Then** HTTP `200` records actual consumption two worth 2.000 KWD and a three-piece provisional allocation worth 3.000 KWD. Stock ends at −3.000.
- **AC-FR-042.2** **Given** an existing −3.000 deficit, **When** an authorised user inspects inventory, **Then** HTTP `200` reports −3.000, zero saleable physical availability and provisional valuation −3.000 KWD.
- **AC-FR-042.3** **Given** no established provisional cost, **When** the shortage would require three pieces, **Then** HTTP `409 STOCK_LEDGER_INCONSISTENT` prevents an assumed zero-valued sale. Stock change 0.000, new postings 0.000 KWD.

#### FR-043 — Oldest deficit settlement

Incoming eligible financial supply MUST settle outstanding deficit draws in the same source order as the applicable 026 settlement.

Only unmatched residual supply becomes a positive available layer. For a draw of quantity Q with effective compensation C and live matches S require `0 ≤ C + S ≤ Q`. Its outstanding amount is `Q − C − S`. Releasing a matched share reduces S and increases C by the same quantity, never a second deficit credit.

**Acceptance criteria**

- **AC-FR-043.1** **Given** deficit D1 of three followed by D2 of two at provisional 1.000, **When** two pieces arrive at 1.500, **Then** HTTP `200` settles two against D1, leaves D1 one and D2 two, stock −3.000 and additional effective cost 1.000 KWD under Q1.
- **AC-FR-043.2** **Given** that result, **When** five pieces arrive at 2.000, **Then** HTTP `200` settles D1 one and D2 two and leaves two positive pieces worth 4.000 KWD.
- **AC-FR-043.3** **Given** a three-piece deficit at 1.000, **When** two concurrent two-piece replenishments at 1.500 complete, **Then** HTTP `200` twice leaves one worth 1.500 KWD, exactly three matches by quantity and 1.500 KWD additional COGS.

#### FR-044 — Late acquisition cost

Under Q1 a settled sale deficit MUST append the signed cost delta to the same sale as current-period COGS against Inventory. Retain suppressed amounts separately.

Closed historical periods and original commercial documents must remain unchanged.

**Acceptance criteria**

- **AC-FR-044.1** **Given** N after the five-piece sale, **When** five units arrive at 1.500, **Then** HTTP `200` recognises additional COGS 1.500 KWD, leaves two worth 3.000 KWD and preserves original sale revenue 15.000 KWD.
- **AC-FR-044.2** **Given** N after an independent five-piece sale, **When** five units arrive at 0.750, **Then** HTTP `200` credits COGS 0.750 KWD, leaves two worth 1.500 KWD and effective sale COGS 4.250 KWD.
- **AC-FR-044.3** **Given** N sold in a closed period and a receipt of five at 1.500 in the current open period, **When** settlement succeeds, **Then** HTTP `200` dates the 1.500 KWD adjustment in the eligible current period and leaves the closed-period voucher unchanged. Two pieces worth 3.000 KWD remain.
- **AC-FR-044.4** **Given** C already received at an authoritative 10.000 KWD cost, **When** its invoice confirms that same amount, **Then** HTTP `200` creates no second receipt or late-cost adjustment. Stock remains 24 pieces in C.

#### FR-045 — Non-zero late valuation residual

Post every nonzero money-only correction to cost of sales under §3.8. Keep physical and monetary identities independently unique, including on release.

A purchase-price difference may never be classified as stock rounding.

**Acceptance criteria**

- **AC-FR-045.1** **Given** a 24-piece deficit at 0.400 and actual receipt C, **When** Q1 settlement completes, **Then** HTTP `200` recognises 0.400 KWD additional COGS and a separate 0.008 KWD settlement debit, leaving stock and Inventory zero and a 0.008 KWD credit on 5910.
- **AC-FR-045.2** **Given** the same quantities and actual cost 9.600 KWD, **When** settlement completes, **Then** HTTP `200` creates zero additional COGS and zero rounding-correction entries. Stock and Inventory finish at zero.
- **AC-FR-045.3** **Given** −24 at a proven provisional ratio of 10.000 KWD per 24 (V 10.008) and a subsequently cleared COGS mapping, **When** a 9.600 KWD receipt with D zero attempts settlement, **Then** HTTP `409 FIFO_SETTLEMENT_ACCOUNT_UNAVAILABLE` rolls back receipt and correction, preserving −24 and provisional COGS 10.000 KWD. Stock change 0.000, new postings 0.000 KWD.
- **AC-FR-045.4** **Given** the sale in AC-FR-045.1 was suppressed, **When** C settles it, **Then** HTTP `200` leaves zero units, measured effective COGS 10.000 KWD, no ordinary sale-cost or Q1 price voucher, a receipt credit to 5910 and a settlement debit of 0.008 KWD each.
- **AC-FR-045.5** **Given** a 24-piece deficit at 0.400, **When** C− arrives, **Then** HTTP `200` leaves zero stock and Inventory, adds 1.400 KWD COGS, debits 5910 on receipt and credits the settlement line by 0.008 KWD each. Supported replay returns HTTP `200` with zero further entries.
- **AC-FR-045.6** **Given** a twelve-piece deficit at 0.400, **When** C arrives, **Then** HTTP `200` leaves twelve at 5.000/5.004 KWD, adds 0.200 KWD COGS and records one 0.008 KWD receipt credit and one 0.004 KWD settlement debit.
- **AC-FR-045.7** **Given** AC-FR-045.1 before settlement with missing correction provenance, **When** C arrives, **Then** HTTP `409 FIFO_COST_ADJUSTMENT_UNRESOLVED` preserves −24 and 9.600 KWD provisional cost. With intact evidence and injected residual-leg failure expect HTTP `500 GL_POSTING_FAILED` and identical rollback.
- **AC-FR-045.8** **Given** the completed settlement in AC-FR-045.1, **When** the eligible sale is voided, **Then** HTTP `200` restores 24 worth 10.000/10.008 KWD and reverses 10.000 KWD effective COGS with a single 0.008 KWD settlement credit, zero movement D and the original 5910 credit intact.

- **AC-FR-045.9** **Given** −24 issued at a proven ratio of 10.000 KWD per 24 with D −0.008, **When** C replenishes the deficit, **Then** HTTP `200` leaves zero stock and Inventory, two physical pairs summing to zero, no monetary pair and 10.000 KWD unchanged COGS.
- **AC-FR-045.10** **Given** AC-FR-045.1 after settlement and an accepted twelve-piece restock per AC-FR-046.7, **When** that supported return replays and the remaining twelve restock separately, **Then** HTTP `200` for each leaves 24 at 10.000/10.008 KWD, zero effective COGS and exactly two 0.004 KWD monetary credits for releases. Neither physical return has a rounding pair.

#### FR-046 — Customer compensation against deficits

Returns and voids against deficit-origin issues MUST release the original live settlement links before cancelling unmatched deficit quantities.

Effective cost compensation must include the attributable actual cost adjustments already recognised.

**Acceptance criteria**

- **AC-FR-046.1** **Given** N after sale and before any replenishment, **When** one unmatched deficit unit is returned for restock, **Then** HTTP `200` increases physical stock from −3.000 to −2.000 and reverses 1.000 KWD provisional COGS.
- **AC-FR-046.2** **Given** N sold and settled by five pieces at 1.500, **When** one settled deficit unit returns, **Then** HTTP `200` increases stock from two to three, restores acquisition 1.500 KWD and reverses 1.000 KWD original cost plus 0.500 KWD effective adjustment.
- **AC-FR-046.3** **Given** N sold and settled by five at 1.500 with no effective returns, **When** the five-piece sale is voided, **Then** HTTP `200` restores seven pieces worth 9.500 KWD and reverses the effective 6.500 KWD COGS once.
- **AC-FR-046.4** **Given** an unmatched deficit unit from N after sale and no positive supply, **When** returned as waste, **Then** HTTP `400 INSUFFICIENT_STOCK` preserves −3.000 and the full commercial and financial entitlement. Stock change 0.000, new postings 0.000 KWD.
- **AC-FR-046.5** **Given** a settled deficit-origin disposal requested at another warehouse under 027's location rule, **When** submitted, **Then** HTTP `409 WASTE_DEFICIT_LOCATION_MISMATCH` leaves both warehouse balances and all settlement links unchanged. Stock change 0.000, new postings 0.000 KWD.
- **AC-FR-046.6** **Given** D1 three and D2 two at 1.000 with two units at 1.500 matched to D1, **When** all D1 units restock, **Then** HTTP `200` reverses 4.000 KWD effective D1 cost, cancels one unmatched draw, rematches both released units to D2 for 1.000 KWD additional COGS and leaves stock zero.
- **AC-FR-046.7** **Given** AC-FR-045.1 after settlement, **When** twelve units restock, **Then** HTTP `200` restores twelve at 5.000/5.004 KWD, reverses 4.800 plus 0.200 KWD COGS, credits settlement by 0.004 KWD on release alone and retains twelve effective matched units.
- **AC-FR-046.8** **Given** one unit at 1.000, one at 9.000 and one provisional at 9.000 settled at 1.000, **When** the matched unit returns, **Then** parent Ah is 6.333 but Ab is 9.000. Reverse 9.000 plus −8.000, restore 1.000 and leave 10.000 COGS. Returning the other two exhausts 11.000. Repeat settling at 17.000, restoring 17.000 of 27.000. Two half-unit releases restore 0.500 each or 8.500 each. Reverse claim order and check both pools exhaust without negative money.
- **AC-FR-046.9** **Given** two settlements against one sale across separate periods, **When** each original year closes before partial release and final eligible compensation, **Then** distinct current-period inverse IDs exhaust each forward amount once, even on retry. Preserve closed rows. For a separate mixed parent sell C plus 24 at 1.000 plus 24 provisional at 1.000, then settle at 1.000. Return the draw first, then the other 48. Assert Rh of 3 and 5 fils, Rb of 0 and 8, and monetary Inventory corrections of −3 and +3 despite zero cumulative difference.

#### FR-047 — Supplier compensation against settled supply

A supplier reversal MUST NOT silently release an active customer deficit settlement or remove already committed physical supply.

**Acceptance criteria**

- **AC-FR-047.1** **Given** five pieces received at 1.500 with three committed to deficit settlement and two free, **When** three are returned to the supplier, **Then** HTTP `400 INSUFFICIENT_STOCK` preserves the two free pieces and 3.000 KWD remaining acquisition value.
- **AC-FR-047.2** **Given** the same fixture, **When** only the two free pieces return, **Then** HTTP `201` leaves zero positive supply, records 3.000 KWD supplier credit and preserves the three effective settlements.
- **AC-FR-047.3** **Given** an eligible customer compensation releases a matched unit, **When** supplier eligibility is reevaluated, **Then** HTTP `200` preview includes the actually restored unit and its 1.500 KWD cost once. No stock moves in preview. If that unit sells before commit and all other original offsets are exhausted, the claim cannot reuse its released entitlement. With sufficient unrelated physical stock expect HTTP `409 SUPPLIER_RETURN_LAYER_CONSUMED` and zero new credit.

### F. Rounding and accounting

#### FR-048 — Exact cumulative cost allocation

Every fresh FIFO acquisition and issue MUST follow §3.1–3.3.

A movement crossing multiple layers must aggregate the exact allocated acquisition and carrying amounts.

**Acceptance criteria**

- **AC-FR-048.1** **Given** C, **When** all 24 issue individually, **Then** HTTP `200` for each successful operation recognises exactly 10.000 KWD cumulative COGS and 10.008 KWD cumulative Inventory reduction. Stock ends at zero.
- **AC-FR-048.2** **Given** C followed by six pieces at 1.000 each, **When** 26 sell together, **Then** HTTP `200` recognises 12.000 KWD COGS, 12.008 KWD carrying reduction, one 0.008 KWD rounding debit and four pieces remaining.
- **AC-FR-048.3** **Given** two twelve-piece layers whose acquisition amounts are 5.000 and 5.500 KWD, **When** all 24 sell in one movement, **Then** HTTP `200` records A 10.500, V 10.500 and no rounding pair because the two segment differences offset within that parent movement. Stock ends at zero.

#### FR-049 — One movement-level rounding owner

Only the shared 025 accounting boundary MUST post each non-zero physical movement difference.

No additional independent rounding implementation may exist in sales, waste, transfer, recipe or purchase posting.

**Acceptance criteria**

- **AC-FR-049.1** **Given** C split across two physical lots and three financial allocation records, **When** one parent issue consumes all 24, **Then** HTTP `200` produces one two-leg stock-rounding voucher for 0.008 KWD. Stock ends at zero.
- **AC-FR-049.2** **Given** a full waste return after selling C with separate receipt and disposal differences of 0.008 KWD each, **When** they commit together, **Then** HTTP `200` retains two vouchers and four legs, with zero net rounding. Company stock ends at zero.
- **AC-FR-049.3** **Given** a six-KWD carton of 24, **When** received and sold, **Then** HTTP `200` records zero difference and zero rounding vouchers. Stock rises to 24 then falls to zero.

#### FR-050 — Dedicated account validation

Every required physical rounding pair MUST validate the dedicated 5910 and Inventory settings before generic ordinary-account fallback or financial writes.

**Acceptance criteria**

- **AC-FR-050.1** **Given** zero stock, valid general rounding account 5900 and missing dedicated mapping, **When** C is received, **Then** HTTP `409 STOCK_ROUNDING_ACCOUNT_UNAVAILABLE` leaves stock zero, supplier change zero and no GL rows. Stock change 0.000, new postings 0.000 KWD.
- **AC-FR-050.2** **Given** a valid 5910 account number but an explicitly null mapping, **When** C is received, **Then** the same HTTP `409 STOCK_ROUNDING_ACCOUNT_UNAVAILABLE` applies. Stock change 0.000, new postings 0.000 KWD.
- **AC-FR-050.3** **Given** a foreign, inactive, ambiguous, group, wrong-currency or invalid-parent account, **When** the required pair is attempted, **Then** HTTP `409 STOCK_ROUNDING_ACCOUNT_UNAVAILABLE` leaves both tenants unchanged. Stock change 0.000, new postings 0.000 KWD.
- **AC-FR-050.4** **Given** an exact 6.000 KWD receipt of 24 with no required rounding pair and otherwise valid settings, **When** submitted, **Then** HTTP `200` succeeds without requiring 5910. Stock rises to 24 pieces.
- **AC-FR-050.5** **Given** valid rounding accounts but missing mandatory ordinary COGS configuration, **When** a normally posted 1.000 KWD sale cost requires it, **Then** HTTP `400 GL_ACCOUNTS_MISSING` leaves stock unchanged.

#### FR-051 — Both signs of stock rounding

The system MUST handle acquisition values above and below the extension of the rounded unit cost.

**Acceptance criteria**

- **AC-FR-051.1** **Given** C, **When** received, **Then** HTTP `200` records 10.000 KWD payable, Inventory debit 10.008 and 5910 credit 0.008 KWD. Stock rises to 24 pieces.
- **AC-FR-051.2** **Given** C−, **When** received, **Then** HTTP `200` records 11.000 KWD payable, Inventory debit 10.992 and 5910 debit 0.008 KWD. Stock rises to 24 pieces.
- **AC-FR-051.3** **Given** C−, **When** all 24 sell, **Then** HTTP `200` recognises 11.000 KWD COGS, credits Inventory 10.992 KWD and credits 5910 by 0.008 KWD, leaving zero balances.

#### FR-052 — Ordinary posting and rounding independence

An enabled ordinary sale or return MUST post positive authoritative cost even at zero net revenue, without a delivery fee or tender. Apply this trigger in `sales/route.ts`, `postSaleVoucherToGL` and `postSaleToGL` for split and ordinary paths alike. Use magnitude and explicit direction. Exclude gift-card principal from inventory, preserving separate liability and funding. Require distinct eligible Inventory and COGS mappings for direct cost, including saved return accounts. No cost-only cash, revenue or zero legs. Use the applicable ordinary A once with independent physical D, timing and corrections under §§3.4–3.10.

**Acceptance criteria**

- **AC-FR-052.1** **Given** C and ordinary sales posting enabled, **When** all stock sells, **Then** HTTP `200` debits COGS 10.000, debits 5910 0.008 and credits Inventory 10.008 KWD in total. Stock ends at zero.
- **AC-FR-052.2** **Given** C and sales auto-posting disabled, **When** all stock sells, **Then** HTTP `200` records measured COGS 10.000 and the independent 0.008 KWD rounding debit without an ordinary sale voucher. Stock ends at zero.
- **AC-FR-052.3** **Given** ordinary purchases posting disabled, **When** C is received, **Then** HTTP `200` records its exact acquisition and supplier document amount with only the required 0.008 KWD rounding pair under the applicable financial policy. Stock rises to 24 pieces.
- **AC-FR-052.4** **Given** a twenty-four-piece issue whose ordinary cost preparation supplies 10.008 KWD instead of the proven 10.000 KWD, **When** authoritative validation runs, **Then** HTTP `409 STOCK_LEDGER_INCONSISTENT` prevents duplicate recognition.
- **AC-FR-052.5** **Given** a fully discounted stock line costing 1.000, **When** sold and returned through ordinary, tender and split paths, **Then** post 1.000 cost once each way even without revenue. Repeat with a funded gift card alongside the free item. Only the card funds its liability. No duplicated cash.
- **AC-FR-052.6** **Given** enabled posting and absent, foreign, invalid or identical required ordinary accounts with valid rounding, **When** posting sale, return or purchase, **Then** HTTP `400 GL_ACCOUNTS_MISSING` rolls back even if COGS could cover missing purchase Inventory. Repeat with both rounding and ordinary mappings missing on nonzero D and require `409 STOCK_ROUNDING_ACCOUNT_UNAVAILABLE` first.

#### FR-053 — Historical account identity

Compensation MUST preserve the original account identities and amounts under 025 and 027, subject to required eligibility checks.

A later change of valid defaults must never redirect historical compensation.

**Acceptance criteria**

- **AC-FR-053.1** **Given** C sold and the valid Inventory default subsequently changes, **When** the sale is fully returned, **Then** HTTP `200` restores 10.008 KWD through the original applicable accounts and reverses the saved 0.008 KWD rounding allocation. Stock returns to 24 pieces.
- **AC-FR-053.2** **Given** the original necessary rounding account is now unusable, **When** compensation is attempted, **Then** HTTP `409 STOCK_ROUNDING_ACCOUNT_UNAVAILABLE` preserves the original issue and zero new refund. Stock change 0.000, new postings 0.000 KWD.
- **AC-FR-053.3** **Given** a proven pre-Q7 sale of 24 costing 6.000 KWD, **When** an eligible full return occurs, **Then** HTTP `200` restores 6.000 KWD with A equal to V and zero invented rounding. Stock increases by 24 pieces.

#### FR-054 — Currency precision

All FIFO, adjustment and compensation calculations MUST use the company's currency precision while retaining scale-three storage.

**Acceptance criteria**

- **AC-FR-054.1** **Given** 10.000 KWD for 24 pieces, **When** posted, **Then** HTTP `200` produces a rounded unit cost 0.417 and difference +0.008 KWD. Stock rises to 24 pieces.
- **AC-FR-054.2** **Given** 10.00 SAR for 24 pieces, **When** posted, **Then** HTTP `200` produces a unit cost of 0.42 SAR, A 10.00, V 10.08 and a 0.08 SAR rounding credit. Stock rises to 24 pieces.
- **AC-FR-054.3** **Given** that SAR receipt, **When** one then 23 pieces sell, **Then** HTTP `200` twice recognises 0.42 and 9.58 SAR COGS and cumulative rounding debit 0.08 SAR, leaving zero inventory.

### G. Integrity, replay and concurrency

#### FR-055 — Atomic business posting

The full operation MUST commit or roll back physical stock, FIFO allocations, batch and serial effects, commercial documents, tender effects, ordinary accounting, rounding and audit evidence together.

**Acceptance criteria**

- **AC-FR-055.1** **Given** F, **When** financial posting fails after allocating twelve units, **Then** HTTP `500 GL_POSTING_FAILED` leaves twenty pieces, 30.000 KWD acquisition value and zero committed invoice, payment or allocation.
- **AC-FR-055.2** **Given** empty stock, **When** the second rounding leg fails during receipt of C, **Then** HTTP `500 GL_POSTING_FAILED` leaves zero pieces and zero supplier or GL effects. Stock change 0.000, new postings 0.000 KWD.
- **AC-FR-055.3** **Given** T, **When** the twelve-piece shipment fails after staging its first layer, **Then** HTTP `500 STOCK_POSTING_FAILED` leaves both warehouses and transit evidence unchanged. Stock change 0.000, new postings 0.000 KWD.

#### FR-056 — Replay and duplicate prevention

The existing document and posting identities MUST uniquely own their financial allocations.

A successful supported replay returns its original cost evidence without recalculation.

**Acceptance criteria**

- **AC-FR-056.1** **Given** a twelve-piece sale from F, **When** the identical supported operation is replayed after a new receipt, **Then** HTTP `200` returns the original 14.000 KWD cost and creates zero additional allocations. Stock stays at the post-receipt balance.
- **AC-FR-056.2** **Given** the committed stock posting identity, **When** the same generic identity requests thirteen pieces, **Then** HTTP `409 IDEMPOTENCY_CONFLICT` preserves the twelve-piece allocation. Stock change 0.000, new postings 0.000 KWD.
- **AC-FR-056.3** **Given** a keyed W13 invoice, **When** its existing key is reused with different source quantities, **Then** HTTP `400 UOM_SNAPSHOT_INVALID` preserves the original receipt and cost allocation. Stock change 0.000, new postings 0.000 KWD.
- **AC-FR-056.4** **Given** a route using the existing HTTP idempotency contract, **When** the same key carries a changed body, **Then** HTTP `422 IDEMPOTENCY_CONFLICT` preserves all committed amounts. Stock change 0.000, new postings 0.000 KWD.

#### FR-057 — Concurrent consumption

Competing stock writers MUST observe a serially consistent financial order and may never consume the same remaining quantity twice.

**Acceptance criteria**

- **AC-FR-057.1** **Given** F, **When** two concurrent sales each demand twelve without negative authority, **Then** one returns HTTP `200` for 14.000 KWD COGS and the other HTTP `400 INSUFFICIENT_STOCK`, leaving eight worth 16.000 KWD.
- **AC-FR-057.2** **Given** F, **When** two concurrent sales consume seven and nine successfully, **Then** both return HTTP `200`, combined cost is 22.000 KWD and four pieces remain worth 8.000 KWD regardless of execution order.
- **AC-FR-057.3** **Given** competing sale and waste operations requesting twelve each from F, **When** both complete, **Then** exactly one succeeds with HTTP `200`, one returns HTTP `400 INSUFFICIENT_STOCK` and total recognised inventory reduction is 14.000 KWD. Eight pieces remain.
- **AC-FR-057.4** **Given** unresolved stock contention, **When** the applicable lock timeout expires, **Then** HTTP `503 STOCK_LOCK_TIMEOUT` commits zero partial effects. Stock change 0.000, new postings 0.000 KWD.

#### FR-058 — Reservation integrity

The station MUST use the complete 025 and 026 reservation calculation before committing financial consumption.

Only the verified fulfilment share may be released.

**Acceptance criteria**

- **AC-FR-058.1** **Given** twenty pieces worth 30.000 KWD with twelve reserved for another order, **When** an ordinary sale requests nine, **Then** HTTP `400 INSUFFICIENT_STOCK` preserves twenty pieces and the entire reservation.
- **AC-FR-058.2** **Given** that reservation, **When** the owning order fulfils twelve, **Then** HTTP `200` recognises 14.000 KWD COGS, leaves eight units worth 16.000 KWD and releases its reservation once.
- **AC-FR-058.3** **Given** a competing transfer and a held sale, **When** one commitment is released, **Then** HTTP `200` preserves the other commitment and produces 0.000 KWD additional financial effects. Stock and its carrying value stay unchanged.

#### FR-059 — Read-only valuation evidence

Clients MUST NOT supply authoritative FIFO ordering, financial allocation, deficit valuation, movement cost, rounding difference or accounting identity through an operational stock request.

**Acceptance criteria**

- **AC-FR-059.1** **Given** F, **When** a cashier submits a twelve-piece sale with a client-selected COGS of 1.000 KWD, **Then** HTTP `400 STOCK_LEDGER_FIELDS_READ_ONLY` preserves twenty pieces and 30.000 KWD.
- **AC-FR-059.2** **Given** C, **When** a client submits `D = 0.000` or an alternative rounding account, **Then** HTTP `400 STOCK_LEDGER_FIELDS_READ_ONLY` commits zero physical and financial effects. Stock change 0.000, new postings 0.000 KWD.
- **AC-FR-059.3** **Given** F, **When** a non-unit commercial total differs by 0.001 KWD, **Then** HTTP `400 TOTAL_MISMATCH` preserves twenty worth 30.000 KWD. **Given** C before W15, **When** its unit-aware total is 10.008 KWD, **Then** HTTP `400 UOM_TOTAL_MISMATCH` leaves zero stock.
- **AC-FR-059.4** **Given** AC-FR-026.4 before posting, **When** the caller supplies settlement classification, its account, layer priority or a residual, **Then** HTTP `400 STOCK_LEDGER_FIELDS_READ_ONLY` leaves ten worth 20.000 KWD.

#### FR-060 — Immutable financial history

Posted layer origins, consumption evidence, compensation evidence and settlement adjustments MUST remain auditable after depletion, correction, source deletion or account changes.

**Acceptance criteria**

- **AC-FR-060.1** **Given** F fully consumed for 30.000 KWD, **When** authorised history is requested, **Then** HTTP `200` shows both exhausted layers and all original allocations. Stock stays at zero.
- **AC-FR-060.2** **Given** a warehouse with zero current stock but historical FIFO allocations worth 30.000 KWD, **When** ordinary deletion would destroy that identity, **Then** HTTP `409 RESOURCE_HAS_HISTORY` preserves all records.
- **AC-FR-060.3** **Given** the eligible purchase deletion in AC-FR-027.1, **When** history is reopened, **Then** HTTP `200` identifies the original purchase ID, number, acquisition amount and compensating event independently of the deleted document. Stock is zero after reversing 12.500 KWD.

### H. Reporting, permissions and reconciliation

#### FR-061 — Remaining inventory value

Stock reports MUST distinguish the remaining acquisition amount, rounded carrying value and signed deficit exposure.

They must not multiply the current item price by aggregate stock to reconstruct FIFO value.

**Acceptance criteria**

- **AC-FR-061.1** **Given** F after a twelve-piece sale, **When** stock balance opens, **Then** HTTP `200` shows eight pieces and remaining acquisition value 16.000 KWD.
- **AC-FR-061.2** **Given** C after one piece sells, **When** balance opens, **Then** HTTP `200` shows 23 pieces, remaining acquisition 9.583 KWD and carrying value 9.591 KWD.
- **AC-FR-061.3** **Given** N after sale and before settlement, **When** inventory valuation opens, **Then** HTTP `200` shows zero positive supply, −3.000 units and −3.000 KWD provisional exposure.
- **AC-FR-061.4** **Given** A holds ten pieces worth 10.000 and B holds ten worth 20.000, **When** a permitted company-wide report opens, **Then** HTTP `200` shows twenty pieces and 30.000 KWD combined acquisition value without merging the order of their queues.

#### FR-062 — Historical profitability

Actual COGS in item profitability, margin analysis, food-cost analysis and associated exports MUST use effective recognised historical cost.

Sale returns and approved subsequent cost adjustments must be included with their proper signs and dates.

For job-card profitability and parts usage, group effective part issues once by work order and part before joining services. Keep `workOrderParts.total` as sales value only. Parts usage counts issued base quantities and their saved acquisition net of physical reversals, including WIP once. Job-card profit subtracts recognised parts cost from billed revenue. Show unissued estimates and unreleased WIP separately outside recognised profit, and distinguish unbilled work from billed jobs. A WIP release moves cost to recognised without adding usage. Exclude cancelled jobs from active totals, retain reversal history and respect signed reporting periods. Apply to detail, totals, chart inputs and downloads.

**Acceptance criteria**

- **AC-FR-062.1** **Given** twelve pieces sold from F, **When** reports open, **Then** HTTP `200` shows 36.000 KWD revenue, 14.000 KWD COGS and 22.000 KWD gross profit.
- **AC-FR-062.2** **Given** that sale and a six-piece return costing 7.000 KWD, **When** reports open, **Then** HTTP `200` shows 18.000 KWD net revenue, 7.000 KWD net COGS and 11.000 KWD gross profit. Fourteen pieces remain worth 23.000 KWD.
- **AC-FR-062.3** **Given** an ingredient consumption of 1.000 KWD reclassified entirely as waste, **When** food and financial reports open, **Then** HTTP `200` shows 1.000 KWD waste and zero remaining ingredient COGS for that component.
- **AC-FR-062.4** **Given** twelve F parts billed at 48.000, **When** both service reports and their exports open, **Then** usage is 12.000 at 14.000, profit 34.000. Reprice, repeat through WIP and cancel. Assert unchanged cost on repricing, no second issue on release and zero active contribution after cancellation. Unissued estimates contribute no actual usage.

#### FR-063 — Financial statement classification

Financial reports MUST distinguish ordinary COGS, same-sale late adjustments, “rounding differences settlement”, waste within 5500 and physical rounding on 5910. In profit and loss, detail and exports, partition the signed posted COGS legs by tenant, voucher type, event UUID and saved entry ID before summing. Only the COGS legs of `fifo_rounding_adjustment` and `fifo_rounding_inverse` enter the separate settlement line. Exclude them from ordinary and same-sale cost. Include each once in total cost of sales, even across account changes. When qualifying entries net to zero, retain the zero line and both signs in drill-down and exports. A period with no entries needs no settlement row. Preserve period, cost centre, branch and permission filters. Never include the Inventory counterpart or suppressed ordinary amounts.

The financial statement must use actual posted ledger evidence.

**Acceptance criteria**

- **AC-FR-063.1** **Given** C sold in full, **When** profit and loss opens, **Then** HTTP `200` shows ordinary COGS 10.000 KWD with the receipt and sale rounding entries identifiable separately. Stock remains zero.
- **AC-FR-063.2** **Given** C fully returned as waste, **When** profit and loss opens, **Then** HTTP `200` shows effective sale COGS zero and 10.000 KWD recognised waste without duplicating the opposite rounding entries. Stock remains zero.
- **AC-FR-063.3** **Given** N sold and settled by five at 1.500 with a recognised late adjustment of 1.500 KWD in the current period against a closed prior-period sale, **When** both periods are compared, **Then** HTTP `200` preserves the original period and shows the adjustment once in the current period. Two pieces remain worth 3.000 KWD.
- **AC-FR-063.4** **Given** C sold in full with ordinary posting suppressed, **When** comparing operational and accounting reports, **Then** HTTP `200` identifies the measured cost and suppression status without presenting it as a posted GL expense. Stock is zero and measured cost is 10.000 KWD.
- **AC-FR-063.5** **Given** AC-FR-045.1, **When** profit and loss and exports open, **Then** HTTP `200` shows 9.600 KWD original sale cost, 0.400 KWD late cost and “rounding differences settlement” 0.008 KWD. Total cost of sales is 10.008 KWD, 5910 shows a separate 0.008 KWD credit and stock is zero. After AC-FR-045.8 the settlement net is zero across both events.
- **AC-FR-063.6** **Given** AC-FR-026.8, **When** reporting the full lifecycle, **Then** HTTP `200` shows 0.417 KWD sale cost and −0.001 KWD settlement, total cost of sales 0.416 KWD, zero net 5910 and zero stock.
- **AC-FR-063.7** **Given** full settled waste for C under §3.8 plus 1.000 KWD unrelated Stock Adjustment, **When** reporting the return period alone after prior settlement, **Then** HTTP `200` shows the 0.008 KWD settlement credit and debit netting to zero, 10.000 KWD waste within 11.000 KWD on 5500 and zero stock. Retain the 0.000 KWD settlement line and both signed detail rows in the export even if the ordinary sale-cost reversal was suppressed. In that separate suppressed case the 5500 balance contains only the unrelated 1.000 KWD.

#### FR-064 — Layer traceability

Authorised users MUST be able to trace a movement to its financial origins, allocation quantities, exact amounts, batch references, compensation history and relevant accounting entries.

**Acceptance criteria**

- **AC-FR-064.1** **Given** F and a twelve-piece sale, **When** its cost detail opens, **Then** HTTP `200` shows receipt contributions of ten pieces for 10.000 KWD and two for 4.000 KWD.
- **AC-FR-064.2** **Given** B and the first four-piece sale, **When** cost detail opens, **Then** HTTP `200` shows physical L2 consumption and the older 4.000 KWD financial allocation as separate facts. Stock remains sixteen pieces.
- **AC-FR-064.3** **Given** N sold and settled by five at 1.500, **When** its cost detail opens, **Then** HTTP `200` shows the original 3.000 KWD provisional cost, 4.500 KWD matched actual cost and 1.500 KWD adjustment. Stock remains two pieces.

#### FR-065 — Independent reconciliation

An authorised audit MUST independently verify physical stock, financial quantity, acquisition amount, carrying amount, deficit ownership, original compensation entitlement and applicable GL evidence.

The audit must never automatically repair financial history.

**Acceptance criteria**

- **AC-FR-065.1** **Given** F after twelve sell, **When** reconciliation runs, **Then** HTTP `200` reports eight physical units, eight financial units, 16.000 KWD remaining value and zero mismatches.
- **AC-FR-065.2** **Given** physical stock eight and financial supply seven, **When** reconciliation runs, **Then** HTTP `200` reports an exact one-piece mismatch without changing either balance. No repair posts to Inventory (0.000 KWD).
- **AC-FR-065.3** **Given** a 0.001 KWD discrepancy between allocated and recorded acquisition cost, **When** audited, **Then** HTTP `200` reports the exact 0.001 KWD difference.
- **AC-FR-065.4** **Given** a duplicated 0.008 KWD rounding voucher in an isolated fixture, **When** audited, **Then** HTTP `200` identifies the duplicate, the originating movement and the excess 0.008 KWD.
- **AC-FR-065.5** **Given** N after sale with a legitimate three-piece negative balance and three outstanding deficit units, **When** reconciliation runs, **Then** HTTP `200` reports negative stock separately and zero false quantity mismatches. Provisional exposure remains −3.000 KWD.
- **AC-FR-065.6** **Given** AC-FR-026.8 or AC-FR-045.1, **When** audited, **Then** HTTP `200` reports zero mismatch across physical pairs and separate corrections. Independently omit or duplicate one residual, misroute 0.001 KWD from settlement to 5910 or perturb stock by 0.001 in isolated fixtures and require the exact signed discrepancy and origin without repair.

#### FR-066 — Cost permissions and branch scope

FIFO costing MUST execute for authorised stock operations regardless of whether the actor may view acquisition costs.

Cost details must only be disclosed under the applicable existing reporting and financial permissions. Require `viewReports` for stock value, margin and layer history, `viewAccounting` for financial statements and both source access and the relevant read grant for document-linked detail. Keep stricter parent gates and equivalent export filters. Protect 025 company audit start with `manageSettings` and results/progress with `viewActivityLogs` plus company scope. Filter before joins and totals, reauthorise replay and exclude all cost projections from generic batch and realtime payloads.

Every financial event carries its immutable posting-time branch via its 025 movement or a same-tenant snapshot, including boundaries, opening exposure, settlement, release, inverse, monetary correction and suppression. Validate against the locked warehouse and authorised operation at occurrence (`409 BRANCH_MISMATCH` on conflict). Preserve original stamps separately on all linked ends. Store explicit company-only scope for permitted unassigned warehouses, never a guessed default. Reassignment cannot rewrite history or grant access to old events.

For transfers, cross-location compensation and settlement, require both scopes for the combined action or linked view. A permitted local history may show its own stamped leg only. Omit inaccessible counterpart IDs, labels, quantities, costs, derived totals and links before paging, aggregation, cache projection and export. Recheck current grants against the saved stamps for replay. Reject a now-forbidden operation before returning cached success. Tenant RLS and explicit tenant predicates apply in addition to these branch checks.

**Acceptance criteria**

- **AC-FR-066.1** **Given** a cashier permitted to sell without financial reporting access, **When** twelve pieces sell from F, **Then** HTTP `200` records 14.000 KWD COGS without exposing internal layer costs to that cashier.
- **AC-FR-066.2** **Given** the same cashier, **When** detailed FIFO cost history is requested, **Then** HTTP `403 FORBIDDEN` returns no acquisition values. Stock change 0.000, new postings 0.000 KWD.
- **AC-FR-066.3** **Given** a branch-A-only accountant and inventory in A worth 10.000 and B worth 20.000 KWD, **When** authorised A history opens, **Then** HTTP `200` exposes only A's 10.000 KWD. No stock changes.
- **AC-FR-066.4** **Given** explicit selection of unauthorised branch B, **When** submitted, **Then** HTTP `403 BRANCH_OUT_OF_SCOPE` discloses no inventory totals. Stock change 0.000, new postings 0.000 KWD.
- **AC-FR-066.5** **Given** an unauthenticated request, **When** any protected detail is requested, **Then** HTTP `401 UNAUTHORIZED` returns no financial evidence. Stock change 0.000, new postings 0.000 KWD.

- **AC-FR-066.6** **Given** a branch-only actor with audit grants, **When** company results are requested without a selector, **Then** HTTP `403 COMPANY_SCOPE_REQUIRED` reveals no quantities or findings. A forbidden branch selector gives HTTP `403 BRANCH_OUT_OF_SCOPE` first. Stock change 0.000, new postings 0.000 KWD.
- **AC-FR-066.7** **Given** a transfer and cross-location return between A and B followed by reassignment, **When** a formerly dual-scope actor now limited to A replays or reads under `app_user`, **Then** deny combined replay, show only authorised A legs and no B lineage. Test both directions, FIFO-only settlement and inverse, company-only unassigned events, a second tenant and unchanged historical totals.

#### FR-067 — Export integrity

Applicable exports MUST reproduce the authorised visible scope, exact quantities, currency, original cost, compensation, adjustment and remaining valuation.

Use exact decimal strings from API through downloads. Format monetary fields to the company's two or three currency decimals and base quantities to three. For CSV preserve literal decimal digits and currency metadata. In XLSX store exact fixed-scale text cells with text format where numeric conversion risks loss. If a numeric cell is used, require exact decimal round-trip and explicit `0.00` or `0.000` format. Never parse a monetary string as float or default invalid text to zero. Retain null/unavailable separately. The shared browser exporter and its column definitions must receive currency and quantity semantics.

**Acceptance criteria**

- **AC-FR-067.1** **Given** a twelve-piece sale from F, **When** exported, **Then** HTTP `200` preserves 12.000 quantity, 36.000 revenue, 14.000 COGS and 22.000 KWD profit.
- **AC-FR-067.2** **Given** C after one sale, **When** exported, **Then** HTTP `200` preserves acquisition 9.583, carrying value 9.591 and remaining difference 0.008 KWD without truncating to two decimals.
- **AC-FR-067.3** **Given** branch-A-only access to ten pieces worth 10.000 KWD and ten inaccessible B pieces worth 20.000 KWD, **When** exported, **Then** HTTP `200` includes no unauthorised row, cost, receipt identity or aggregate contribution. Only A's ten pieces worth 10.000 KWD appear.
- **AC-FR-067.4** **Given** 0.001 quantity, 9.583 KWD, 10.00 SAR, signed credits and large exact values, **When** generating CSV and XLSX from each affected report, **Then** parse the actual CSV and reopen the workbook. Assert cell values, types, scale, formats, totals, unavailable values and absence of forbidden rows and links.

#### FR-068 — Arabic and English presentation

Any affected merchant-facing presentation MUST support Arabic RTL and English LTR, tenant-local dates, Latin digits, correct company currency and the project's responsive requirements.

**Acceptance criteria**

- **AC-FR-068.1** **Given** C after one issue, **When** viewed in both supported languages, **Then** HTTP `200` presents 23.000 pieces, 9.583 KWD acquisition and 9.591 KWD carrying value without ambiguity.
- **AC-FR-068.2** **Given** the same details at 390, 820, 1024 and 1440 px, **When** each direction is displayed, **Then** HTTP `200` retains 23 pieces worth 9.583 KWD, all required columns remain available, no page-level horizontal overflow occurs and mobile/tablet interactions meet the applicable 44 px target rule.
- **AC-FR-068.3** **Given** a tenant-local midnight crossing between receipt of C and its first one-piece sale, **When** history opens, **Then** HTTP `200` shows tenant-local display dates while preserving the authoritative FIFO posting sequence. Stock remains 23 pieces worth 9.583 KWD.

### I. Cutover and compatibility

#### FR-069 — Cutover valuation source

An opening MUST preserve the authoritative remaining item totals and derive warehouse values by the following rule. The 025 item-wide basis and issue cursor do not establish independent warehouse money.

1. Under the cutover barrier reconcile quantities, currency and latest 025 positions. Start from the last proven item valuation anchor. Replay subsequent signed A and V once per effective movement using saved version intervals and linked compensation. For an intact version with basis c/b, issued x and no other changes, remaining A is `c − H(c × x / b)` and V is `H(u × b / 1000) − H(u × x / 1000)`. Verify cursor continuity. Carry forward evidenced differences across basis updates. Do not restart the cursor per warehouse. A 025 opening with zero movement amounts is not an acquisition anchor. Only where no finer evidence exists use a proven stored rate on the total quantity, with A = V.
2. Separate outstanding transfer cost in transit, named obligations with fixed money and signed deficit exposure at saved bases from the item-wide signed total. For a shipped but unreceived interval include its saved transit asset in the company total alongside the source decrease, then remove that asset from the pool available to warehouses. Count completed transfer legs once each with opposite signs. Never pool different currencies, offset one warehouse's shortage against another's stock or reassign a reserved interval. Subtract signed fixed amounts and corresponding quantities before apportioning the residual positive pool. Verify remaining positive quantity equals the sum of participating balances. Preserve any proven independent warehouse values as fixed first.
3. Order participating warehouses by immutable UUID. For each residual amount M (A and V independently), quantity Q in thousandths and prefix x, allocate `H(M × (x + q) / Q) − H(M × x / Q)`. The last warehouse receives the exact remainder. Combine assigned and fixed slices in one opening layer per positive key with traceable internal bounds. Save anchor, version, cursor, order, prefixes, totals and source references. No money on a zero free pool. Refuse unexplained negative amounts, impossible quantity, missing lineage, contradictory anchors, overflow or unallocated value.
4. Prove opening on-hand plus transit less outstanding exposure equals net source A and V separately. Tie signed V to Inventory GL plus §8.7 reconciling items and V − A to net historical 5910 credits plus documented opening or non-posting differences, by tenant, currency and saved account, with source-level contributions. Include only attributable inventory legs and retain separately evidenced legacy balances. No plug, revaluation or new pair. Any unexplained minor unit blocks the entire activation.

A stored zero must be distinguishable from absence. A conflicting unresolved valuation must not be guessed from selling price, arbitrary historical receipts or a default zero.

**Acceptance criteria**

- **AC-FR-069.1** **Given** L, **When** cutover completes, **Then** HTTP `200` history shows one twelve-piece opening retaining 9.000 KWD with no financial adjustment.
- **AC-FR-069.2** **Given** 24 pieces with preserved exact valuation 10.000 KWD and established carrying value 10.008 KWD, **When** cutover completes, **Then** HTTP `200` history shows those two magnitudes remain separately available without creating another 0.008 KWD pair.
- **AC-FR-069.3** **Given** only a proven stored valuation of 0.417 KWD for 24 legacy pieces with no finer cost evidence, **When** cutover completes, **Then** HTTP `200` history shows the opening acquisition and carrying values both equal 10.008 KWD and no historical rounding is invented.
- **AC-FR-069.4** **Given** conflicting unresolvable valuation evidence, **When** the affected key is validated, **Then** HTTP `409 FIFO_OPENING_VALUATION_UNRESOLVED` prevents activation for that unresolved scope. Stock change 0.000, new postings 0.000 KWD.
- **AC-FR-069.5** **Given** C with one piece issued on the shared cursor, **When** 0.500 transfers from A holding 2.000 to B holding 21.000 before activation, **Then** allocate remaining 9,583/9,591 fils across 1.500 and 21.500 in UUID order as 625/626 and 8,958/8,965. Net historical 5910 credit is 8. Repeat with the transfer still in transit using its saved amounts separately, reverse enumeration and fail on a one-fil unexplained difference.

#### FR-070 — Zero and negative openings

Zero balances have no positive opening layer. Import 026 draw origins even for zero and positive keys with outstanding rights. Preserve each original Q, compensated C, live matched S, settlement order, incoming slices, prior releases, reserved shares, original sale or opening identity, return caps, historical A/V, status and voucher evidence. Carry only Q − C − S as open exposure. Never rematch prior links or retrospectively post Q1. For already settled historical shares reverse only proven historical cost and postings under FR-071, retaining the actual physical lot. For later matches on an identifiable open sale apply Q1 prospectively to its saved provisional basis. Preserve original draw priority. Keep a separate anonymous opening exposure only for a proven residual with no sale rights, ordered by its historical origin. Never anonymise missing evidence. Reconcile the full 026 replay to signed stock and fail on ambiguous origin, order, valuation or rights.

**Acceptance criteria**

- **AC-FR-070.1** **Given** zero stock, **When** cutover completes, **Then** HTTP `200` reports zero positive layers and 0.000 KWD value.
- **AC-FR-070.2** **Given** −3.000 pieces at 0.750, **When** cutover completes, **Then** HTTP `200` reports one opening deficit of three and −2.250 KWD exposure without historical COGS.
- **AC-FR-070.3** **Given** that opening deficit, **When** five arrive at 0.750, **Then** HTTP `200` settles three, leaves two worth 1.500 KWD and creates no fabricated historical sale.

- **AC-FR-070.4** **Given** the opening deficit of three at 0.750, **When** five arrive at 1.000, **Then** HTTP `200` leaves two worth 2.000 KWD, records the 0.750 KWD cost increase separately in the opening bridge and creates no sale COGS.
- **AC-FR-070.5** **Given** D1 of three with one prior compensation and one live match, D2 of two unmatched and no free supply, **When** activating at −3, **Then** preserve both origins, one D1 link and open quantities one and two. The next two settle one each in order. Returning D1 releases its older link first, respecting prior rights. Repeat with a fully matched zero balance, anonymous opening and missing lineage.

#### FR-071 — Historical documents and pre-FIFO returns

Historical invoices and movements MUST retain their established historical cost evidence.

A pre-FIFO return shall use the original historical cost wherever available. A genuinely legacy operation without such evidence retains its applicable earlier-station treatment and explicit availability classification.

**Acceptance criteria**

- **AC-FR-071.1** **Given** a pre-FIFO sale of 24 pieces with proven cost 6.000 KWD, **When** three return after cutover, **Then** HTTP `200` restores three units worth 0.750 KWD and reverses the corresponding historical cost.
- **AC-FR-071.2** **Given** an original pre-Q7 cost of 6.000 KWD for 24 pieces, **When** its full return posts, **Then** HTTP `200` restores twenty-four units with zero fabricated 5910 entries.
- **AC-FR-071.3** **Given** authenticated historical evidence with no recorded cost, **When** history opens, **Then** HTTP `200` labels the cost unavailable and never substitutes today's catalogue price. Neither stock nor ledger changes (0.000 KWD).
- **AC-FR-071.4** **Given** a post-cutover issue missing mandatory FIFO evidence, **When** compensation is requested, **Then** HTTP `409 STOCK_LEDGER_INCONSISTENT` preserves all stock and financial effects. Stock change 0.000, new postings 0.000 KWD.

#### FR-072 — Safe activation and idempotence

FIFO activation MUST establish an exact boundary between prior valuation and subsequent financial allocations.

Before migration expose read-only preflight through the 025 company audit to an authorised company operator (`manageSettings` to start, `viewActivityLogs` for details). Run the same opening checks against legacy evidence without requiring FIFO tables. Perform the check synchronously before queuing the audit, without persisting on refusal. Return scoped HTTP `409 FIFO_OPENING_VALUATION_UNRESOLVED` on conflict. A preflight pass is advisory. The startup migration rechecks after the writer drain and table barrier. Failure there aborts SQL and startup, never returns HTTP or publishes partial openings. Require a compatible preflight build before activating the migration.

**Acceptance criteria**

- **AC-FR-072.1** **Given** L and a three-piece sale racing admission closure, **When** the legacy sale commits before drain, **Then** history shows its one legacy issue of 2.250, opening nine worth 6.750 and no FIFO consumption. If activation wins, reopen only compatible writers and accept the sale once against opening twelve worth 9.000 with one FIFO issue of 2.250. Both histories end at nine worth 6.750. Refuse stale writers after the barrier.
- **AC-FR-072.2** **Given** activation of L, **When** the data operation repeats, **Then** HTTP `200` history confirms the same opening identity, twelve units and 9.000 KWD.
- **AC-FR-072.3** **Given** injected failure before L activates, **When** rollback is verified and activation retries, **Then** HTTP `200` history shows exactly one opening of twelve worth 9.000 KWD and no unallocated movement.

#### FR-073 — Tenant erasure and historical preservation

Ordinary operations MUST preserve protected FIFO evidence. The existing privileged tenant-erasure boundary must remove only the selected tenant's complete dependent evidence.

**Acceptance criteria**

- **AC-FR-073.1** **Given** T1 and T2 each hold ten worth 10.000 and 20.000 KWD respectively, **When** authorised erasure removes T1 in an isolated database, **Then** direct inspection finds zero T1 FIFO dependants and HTTP `200` T2 history retains ten worth 20.000 KWD with unchanged sources and accounts.
- **AC-FR-073.2** **Given** an ordinary request attempting to delete a financially referenced warehouse, **When** submitted, **Then** HTTP `409 RESOURCE_HAS_HISTORY` preserves its financial history. Stock change 0.000, new postings 0.000 KWD.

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
| W16 | Supplier return | Original entitlement and available receipt intervals under §3.9 | Two at 1.250 credit 2.500 |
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

All §7 events require the immutable tenant and branch ownership in FR-066, including linked origin and destination stamps.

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
- Authoritative movement position and source ordinal, §2.4 priority class, original allocation order and restored interval links.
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
- Unique adjustment identity, reason, share ordinal, signed residual, original and actual A/V, currency, account and inverse links.
- For supplier claims, K, Ah/Vh, Af/Vf, E, ΔR, original receipt intervals and offsets, historical entitlement, exact credit and saved settlement leg.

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
A = sum of authoritative movement allocations (historical for linked compensation)
V = sum of its authoritative financial carrying allocations
D = s × (V − A)
```

Where `D ≠ 0`, there must be exactly one eligible station 6.2 pair for that movement.

Where `D = 0`, no movement-rounding GL row is permitted.

Reconcile each monetary correction separately against its own signed residual and inverse. For any supplier claim, mixed issue release or paired disposal reconcile actual interval depletion/restoration through the saved physical basis plus the signed bridge. Never count a monetary voucher as a physical pair.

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
- Unbilled receipts and billed goods awaiting physical posting, signed as Uo in §3.4.1.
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
| 13 | Accounting settings, `fiscal_years`, `chart_of_accounts` | Complete declared ordinary, compensation, rounding, 5500, WIP and COGS settlement union |
| Commit | Publication | Publish permitted inventory, financial, sale, transfer and waste updates only after commit |

### 9.1 FIFO sub-order at 11c.2

At 11c take the 025 transaction advisory lock for every sorted key including absent ones, then `FOR UPDATE` on all existing `warehouse_stock` rows in the same order. Every competing writer, including settlement-only and correction paths, must participate. At 11c.2 use ordinary scoped SELECT under those protections, never locking SELECT on immutable evidence. Read and validate in this order across all keys.

1. Protect the FIFO activation boundary and corresponding financial stock identity.
2. Read existing financial supply layers in ascending `(tenant, item, warehouse, posting position, source ordinal, identity)` order.
3. Read outstanding financial deficits in ascending original posting order.
4. Read transfer cost ownership in ascending transfer and allocation identity.
5. Read applicable historical issue allocations and compensation entitlements in stable source and identity order.
6. Read settlement links and valuation-correction ownership in stable origin and identity order.
7. Revalidate quantity, availability, entitlement and financial coverage against previously protected sources.

Re-read after waits, compare the full protected set and restart from discovery on drift. After locking, allocate by §2.4 priority. Keep operational UPDATE, DELETE and TRUNCATE denied on immutable evidence.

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
- Require the 025 stage 13 fixes before integration. Under the shared tenant setup guard for absent settings, take scoped settings `FOR SHARE` for posting, `FOR UPDATE` for edits, before fiscal years `FOR KEY SHARE` and sorted accounts and parents `FOR NO KEY UPDATE`. Both fiscal eligibility writers must first take conflicting `FOR UPDATE` on the affected year before deciding closure. Recheck mappings and dates after waits.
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
| 5910 or COGS remap and either fiscal closure versus forward or inverse | Both orders, valid replacement and invalidation | One coherent locked plan or rollback. Inverses use saved accounts. No entry in a closed period or late lock upgrade. |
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
| Supplier return after consumption of the original financial layer | Refuse under §3.9 after inherited eligibility checks |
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
| 409 | `FIFO_OPENING_VALUATION_UNRESOLVED` | **New.** Required opening valuation cannot be established during preflight |
| 409 | `BRANCH_MISMATCH` | Warehouse and authorised posting stamp disagree |
| 409 | `SPLIT_CHANGED` | Unaccepted split evidence has a stale allocation digest |
| 409 | `FIFO_COST_ADJUSTMENT_UNRESOLVED` | **New.** A required cost correction lacks approved or consistent financial evidence |
| 409 | `SUPPLIER_RETURN_LAYER_CONSUMED` | W16 exceeds proven original remainder after consumption (§3.9) |
| 409 | `FIFO_SETTLEMENT_ACCOUNT_UNAVAILABLE` | Required settlement COGS or Inventory identity missing or unusable |
| 400 | `UOM_SUPPLIER_RETURN_OVER_QUANTITY` | Supplier claim exceeds source allowance |
| 409 | `STOCK_LEDGER_INCONSISTENT` | Physical or financial allocation evidence is incomplete or inconsistent |
| 409 | `STOCK_ROUNDING_ACCOUNT_UNAVAILABLE` | Required dedicated 5910 or Inventory account unavailable |
| 409 | `STOCK_ADJUSTMENT_ACCOUNT_UNAVAILABLE` | Required 5500 Stock Adjustment mapping unavailable |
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

Then apply the W16 original-layer limit in §3.9. For each required posting validate physical 5910 and Inventory first, then monetary settlement accounts, then ordinary defaults. No fallback between purposes.

Unexpected internal details, SQL errors and foreign-tenant evidence must never appear in an operational response.

---

## 12. Success Criteria *(mandatory)*

### Measurable outcomes

- **SC-001** — Every accepted stock-bearing issue has financial allocation quantities equal to its actual physical quantity.
- **SC-002** — Selling twelve pieces from fixture F produces exactly 14.000 KWD COGS and leaves 16.000 KWD acquisition value in every applicable sales workflow.
- **SC-003** — Selling all 24 pieces of fixture C through one transaction, 1 + 23, 12 + 12 or 24 individual transactions recognises exactly 10.000 KWD cumulative COGS.
- **SC-004** — Fixture C completes its full acquisition and disposal lifecycle with zero inventory, zero unexplained rounding and zero duplicated cost.
- **SC-005** — Every non-zero physical movement difference has exactly one dedicated station 6.2 rounding pair. Every zero difference has none.
- **SC-006** — Every physical rounding pair uses mapped 5910. Every money-only precision leg uses mapped COGS and appears exactly once under “rounding differences settlement”. No account-number lookup.
- **SC-007** — Every eligible full customer compensation reverses exactly the original effective acquisition cost and allocated rounding.
- **SC-008** — Every customer waste return preserves the customer's commercial refund and recognises the disposal cost once.
- **SC-009** — The 9.996 KWD compensation fixture restores exactly 9.996 acquisition and 10.008 carrying value with the prescribed partial allocation.
- **SC-010** — Equivalent tracked and untracked sales produce identical financial results where physical eligibility and base demand agree.
- **SC-011** — Every completed transfer conserves company-wide acquisition value except for explicitly documented losses or compensations.
- **SC-012** — Each recognised recipe consumption or work-order part cost is charged once across its complete lifecycle.
- **SC-013** — Every authorised deficit retains traceable provisional and actual cost evidence according to Q1.
- **SC-014** — No unauthorised negative posting is accepted through an adjacent workflow or unrelated POS profile.
- **SC-015** — Every existing positive inventory key receives exactly one opening FIFO layer. Repeated activation produces zero duplicate quantities or postings.
- **SC-016** — No pre-cutover invoice, historical movement, original cost or GL voucher is repriced by activation.
- **SC-017** — Historical profit reports remain unchanged after catalogue cost edits unless an independently authorised financial event changes effective cost.
- **SC-018** — Reconciliation detects differences as small as 0.001 KWD and 0.001 base quantity without automatic repair.
- **SC-019** — Every failed operation leaves zero partial physical, financial, reservation or commercial effects.
- **SC-020** — All required concurrency scenarios produce a valid serial outcome without duplicate allocation.
- **SC-021** — No tenant or branch receives another scope's financial quantities, amounts, ledger identities or aggregate contributions.
- **SC-022** — All affected reports preserve company currency precision and remain usable at all four required viewport widths in both language directions.
- **SC-023** — Every accepted supplier return is bounded by the original free intervals. A claim exceeding that remainder through consumption has zero effects under §3.9.
- **SC-024** — Each non-zero monetary residual has exactly one authorised correction per event. Zero residuals have none. Replays leave both voucher counts unchanged.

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
| Deficit N settled at 1.500 | Effective COGS 6.500, two worth 3.000 under Q1 |
| Deficit N settled at 0.750 | Effective COGS 4.250, two worth 1.500 under Q1 |
| Deficit 24 at 0.400 settled by C | Effective COGS 10.000, zero Inventory and 0.008 settlement debit against a separate 0.008 credit on 5910 |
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
4. Each tenant, item and warehouse queue retains immutable event branch stamps under FR-066.
5. Physical FEFO and financial FIFO remain independent.
6. Transfer receipt establishes destination ordering while preserving the original shipped cost.
7. Actual financial cost is established at physical consumption. A quote, reservation or unsynchronised offline draft does not freeze FIFO cost.
8. Existing catalogue cost remains available as an indicative commercial value and as proven evidence for specifically permitted opening or provisional valuation.
9. An estimated price is never sufficient to replace missing mandatory post-cutover evidence.
10. A genuinely zero-cost acquisition is a supported financial event.
11. Commercial amounts remain owned by their current workflows.
12. The existing 025 dedicated account and movement-rounding requirements are final.
13. All ordinary waste uses the existing 027 Stock Adjustment mapping.
14. The dated decisions in Clarifications apply across all writers and reports.
15. Existing commission and non-inventory costs retain their independent accounting treatment.
16. Verify the shared posting boundary for §§3.8–3.9 at integration.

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
- Migration numbering and code changes during this documentation assignment.

---

## 16. Decision status and release

The four owner answers in [Clarifications](#clarifications) close the behaviour and accounting questions on 2026-12-19. The implementation uses the explicit report line described in [research.md](research.md). T001 still requires integration checks for 025 movement accounting and locks, 026 eligibility and 027 waste. This documentation update authorises no implementation, migration or deployment.
