# Feature Specification: Station 6.3 — Batches and expiry tracking

**Feature Branch**: `inv/6.3-batches-spec`
**Feature Directory**: `specs/026-batches-expiry`  
**Spec Number**: 026  
**Created**: 2026-12-19  
**Status**: Clarified — owner decisions recorded 2026-12-19
**Station**: 6.3 — Inventory  
**Tier**: Heavy  
**Repository**: `POSPAY_NEW`  
**Repository baseline**: `de0e73be63057ab1fe9586bf6c49fb57f660885c` (code reviewed for the 2026-12-19 revision)
**Input**: Purchases and sales must actually use item batches, retain expiry dates, and alert users before stock expires.

## Clarifications

### Session 2026-12-19 — owner (card), relayed by PM

- Q1 → A: Automatic FEFO selects the earliest eligible expiry. A user with a dedicated permission may pick another eligible batch, for example L2 when that is what was handed over. Keep the choice in history.
- Q2 → A: An expiry date is mandatory for every new batch. Allow sale through the printed expiry date. Refuse it from the next tenant-local day with HTTP `409 BATCH_EXPIRED`.
- Q3 → Owner's own option: Legacy stock in the unknown batch keeps selling indefinitely, **after** all known eligible batches. Show the cashier a visible “unknown batch” warning. No deadline, acknowledgement or block.

## Scope

A merchant must be able to receive multiple batches of the same item, sell from eligible batches, identify the batches involved in a transaction, and see stock approaching expiry.

Every physical stock change for a batch-tracked item must preserve agreement between the warehouse balance, the batch quantities and the station 6.2 stock ledger.

The system must answer five operational questions.

1. Which batches of this item are physically present in this warehouse?
2. How much stock remains in each batch?
3. Which batch supplied a particular sale, return or transfer?
4. Which quantities are approaching expiry, expired or awaiting identification?
5. Does the sum of batch quantities agree exactly with physical warehouse stock?

Batch selection determines physical allocation. Existing commercial pricing, weighted-average costing and stock valuation rules remain authoritative.

### Dependencies

Use the working files under `F:/Dev/Worktrees/POSPAY_NEW/inv-6x-rework/specs/` reviewed on 2026-12-19. The older references in [the original critique](critique.md) are historical. Confirm integrated implementations before changing shared files.

| Station | Current spec, plan and tasks | Authority |
|---|---|---|
| 6.1 | `018-units-of-measure/` | Entered units, exact physical demand, original prices, cost basis, commercial claims and tender limits. See plan §§3.7–3.8, 5.3–5.4 and 6. |
| 6.2 | `025-stock-ledger/` | Physical postings, document eligibility including W15 deletion after 6.1, ledger ordering and stock valuation. FR-080–082 govern Q7, including partial compensation wherever 018's handoff describes different arithmetic. |

Station 6.3 inherits the following decisions.

- All physical quantities use the item's base unit.
- Historical unit conversions remain authoritative.
- Final physical quantities must be exactly representable at three decimal places.
- Every physical stock change passes through the station 6.2 posting helper and records `balance_after`.
- Insufficient stock requires the existing applicable negative-stock authority.
- Stock history remains append-only.
- Per-movement valuation rounding continues through station 6.2.
- Existing purchase deletion eligibility and compensating movements remain in force.

### Current state

The existing implementation contains batch records and item-level expiry fields. Purchasing and selling do not maintain batch balances.

At the repository baseline, `src/lib/db/schema.ts` defines the following.

| Existing entity | Relevant fields |
|---|---|
| `items` | `trackStock`, `trackBatches`, `trackSerialNumbers`, `expiryDate`, `shelfLifeDays` |
| `item_batches` | Tenant, item, batch number, nullable warehouse, manufacturing date, expiry date, initial and current quantities, supplier batch number, receipt, supplier, status and notes |
| `warehouse_stock` | Operational physical and reserved quantities per tenant, warehouse and item |
| `stock_movements` | Existing physical movement history, extended by station 6.2 |

`item_batches` currently supports `active`, `quarantine`, `expired` and `consumed`. Its quantities use `numeric(12,3)`. The existing schema does not establish an authoritative allocation between a commercial document line and one or more batches.

#### Existing batch readers and writers

The following inventory identifies the runtime paths found at the baseline. API paths are relative to `src/app/api/`.

| ID | Existing path | Current responsibility | Required station 6.3 outcome |
|---|---|---|---|
| B01 | `items/[id]/batches/route.ts` GET | Lists batches for an item | Return scoped, reconciled quantities and effective expiry status |
| B02 | `items/[id]/batches/route.ts` POST | Creates a batch with `initialQuantity` copied to `currentQuantity` | Prevent independent creation of physical quantity |
| B03 | `item-batches/route.ts` GET | Searches and paginates batches with item, warehouse, status and expiry filters | Supply authoritative batch inventory and expiry results |
| B04 | `item-batches/[id]/route.ts` GET | Reads one batch and related supplier and warehouse information | Enforce inventory permission, tenant isolation and warehouse scope |
| B05 | `item-batches/[id]/route.ts` PUT | Changes status, notes and expiry | Protect historical evidence and stock integrity |
| B06 | `items/route.ts` GET/POST | Filters by item expiry and creates items with tracking settings and opening stock | Support batch-aware expiry and opening allocations |
| B07 | `items/[id]/route.ts` PUT | Updates tracking and expiry fields and checks existing batches during service conversion | Enforce tracking transitions and preserve history |
| B08 | `src/lib/import-export/run-import-job.ts` | Reads batches during item-kind validation and changes tracking flags for services | Apply identical tracking and history safeguards |
| B09 | `src/lib/billing/delete-tenant.ts` | Deletes tenant batch records during privileged erasure | Include new relationships in the established erasure boundary |

#### Additional affected readers and contracts

| Path | Responsibility |
|---|---|
| `src/components/modals/ItemFormModal.tsx` | Tracking flags, shelf life and item expiry |
| `src/app/c/[slug]/items/page.tsx` | Item expiry display and seven-day expiry filter |
| `src/app/(dashboard)/items/page.tsx` | Existing item data contract |
| `src/app/c/[slug]/dashboard/page.tsx` | Supermarket `ExpiringItemsWidget` |
| `src/app/c/[slug]/stock/temperature-zones/page.tsx` | Expiry display and remaining-day calculations |
| `src/lib/validation/schemas/items.ts` | Batch creation, updates, filters and item settings |
| `src/lib/import-export/entity-config.ts` | Shelf-life and expiry import/export fields |
| `src/lib/items/item-kind.ts` | Service stock restrictions |
| `src/lib/branches/scope-coverage.ts` | Warehouse-scoped batch routes |
| `src/lib/websocket/events.ts` | Existing `item-batch` change events |
| `src/lib/storage/table-modules.ts` | Batch storage accounting |
| `src/lib/setup/create-seed-data.ts` | Default item tracking configuration |
| `src/lib/db/schema.ts` | Batch definitions, relationships and item constraints |

Existing batch persistence originates in `drizzle/0079_stock_takes_and_batches.sql`. Subsequent migrations cover status indexing, storage accounting and service restrictions.

Applied migrations must remain unchanged.

Kitchen ticket batches, payroll batches, import processing chunks and gift-card expiry are unrelated domains.

### Definitions

| Term | Meaning |
|---|---|
| Batch or lot | An identifiable quantity of one item sharing a physical lot identity and expiry information |
| Batch position | The quantity of a particular batch physically held in one warehouse |
| Allocation | The recorded share of a physical movement assigned to one batch |
| FEFO | First expired, first out. Eligible stock with the earliest expiry is selected first |
| Physical quantity | Warehouse stock including expired, quarantined and unidentified quantities |
| Eligible quantity | Physical quantity permitted for the requested operation after expiry, quarantine, reservation and serial checks |
| Unknown batch | A system-controlled position for existing stock whose physical batch cannot be established |
| Unallocated deficit | A separately identifiable negative position arising from an authorised shortage or existing negative stock |
| Remaining life | The difference in Gregorian calendar days between the batch expiry date and the tenant's current local date |

## User Scenarios & Testing *(mandatory)*

### Acceptance conventions

Unless a scenario specifies otherwise, use the following fixtures.

| Fixture | Value |
|---|---|
| Tenant | T1 |
| Other tenant | T2 |
| Warehouses | A and B, belonging to branches BA and BB |
| Tenant time zone | `Asia/Kuwait` |
| Local business date | `2026-12-19` |
| Item W | Batch-tracked bottled water |
| Base unit | Piece |
| Purchase unit | Carton of 24 pieces |
| Purchase price | `6.000 KWD` per carton |
| Base purchase cost | `0.250 KWD` |
| Selling price | `0.350 KWD` per piece |
| Alternative carton selling price | `7.800 KWD` |
| Batch L1 | `10.000` pieces, expiry `2026-12-22` |
| Batch L2 | `14.000` pieces, expiry `2027-01-10` |
| Initial warehouse A balance | `24.000` pieces |
| Initial warehouse B balance | `0.000` pieces |
| Ingredient F | Flour, base unit kg, cost `1.200 KWD/kg` |

Examples assume zero tax and discount, valid document prerequisites and an authorised actor without negative-stock authority unless explicitly stated.

Each numbered AC includes the following assertions. HTTP successes return `200` without an error code unless the AC names another status. Creation via B02 and supplier returns use `201`. For view tests check the underlying read and rendered state. For database, clock, migration, concurrency and static tests use the stated outcome directly where no HTTP request exists. Check exact refusal status and code (or inherited reason/issue) even if the UI translates it.

A named explicit sale pick assumes the dedicated effective `selectSaleBatch` permission unless testing its absence. Stock-only quantities use W at `0.250 KWD` per piece unless overridden. Values are illustrative. Only the underlying document and 6.2 may post money. Unless a change is specified, assert unchanged stock and `0.000 KWD` additional effect, including reads, replay and refusals. Compare persisted state independently of redacted responses.

Each independent scenario starts with fresh fixtures.

Every refusal preserves stock, batch positions, reservations, movements, document status, payments, supplier balances, cash and GL entries unless an existing operation explicitly supports independent per-line or per-action outcomes.

Monetary examples use exact company minor units, KWD unless specified. Quantities are expressed in base units to three decimal places.

### User Story 1 — Receive purchases into identifiable batches (Priority: P1)

As a receiving employee, I want to record the actual batches delivered by a supplier so that warehouse quantities and expiry information remain accurate.

**Why this priority**  
Every later sale, transfer, expiry alert and return depends on reliable receiving evidence.

**Independent Test**  
Receive one carton into two batches and verify warehouse stock, purchase value, batch history and the running stock balance without making a sale.

**Acceptance Scenarios**

- **AC-US1.1** **Given** zero stock and a direct submitted purchase of one carton worth `6.000 KWD`, **When** the receiver records `10.000` pieces in L1 and `14.000` in L2, **Then** HTTP `200` — the purchase posts once, warehouse stock becomes `24.000`, the movement has `balance_after = 24.000`, and the supplier obligation is `6.000 KWD`.
- **AC-US1.2** **Given** the same purchase, **When** allocations total `23.000`, **Then** HTTP `400 BATCH_QUANTITY_MISMATCH` leaves stock at `0.000` and commits `0.000 KWD`.
- **AC-US1.3** **Given** an accepted receipt of `24.000` pieces, **When** its purchase invoice is generated, **Then** HTTP `200` — L1 remains `10.000`, L2 remains `14.000`, stock remains `24.000`, and the purchase is invoiced once for `6.000 KWD`.
- **AC-US1.4** **Given** a batch-tracked purchase worth `6.000 KWD`, **When** the user attempts physical receipt without batch information, **Then** HTTP `400 BATCH_REQUIRED` leaves stock and financial balances unchanged.
- **AC-US1.5** **Given** zero stock and a new lot without expiry or a valid calculation, **When** the receiver submits one carton, **Then** HTTP `400 BATCH_EXPIRY_REQUIRED` leaves `0.000` pieces and posts `0.000 KWD`.

---

### User Story 2 — Sell eligible stock using FEFO (Priority: P1)

As a cashier, I want the system to select eligible batches automatically and record what was sold so that I can complete checkout without selling expired stock.

**Why this priority**  
This is the core operational control that makes batch tracking effective at the point of sale.

**Independent Test**  
Seed two dated batches and sell quantities crossing their boundary.

**Acceptance Scenarios**

- **AC-US2.1** **Given** L1 `10.000` and L2 `14.000`, **When** the cashier sells `6.000` pieces for `2.100 KWD`, **Then** HTTP `200` — L1 becomes `4.000`, L2 remains `14.000`, and warehouse stock becomes `18.000`.
- **AC-US2.2** **Given** the original `24.000` pieces, **When** the cashier sells `12.000` pieces for `4.200 KWD`, **Then** HTTP `200` — the sale consumes L1 `10.000` and L2 `2.000`, records both allocations, and leaves `12.000` in L2 with `balance_after = 12.000`.
- **AC-US2.3** **Given** L1 has expired and L2 contains `14.000` eligible pieces, **When** the cashier sells `12.000` for `4.200 KWD`, **Then** HTTP `200` — L1 remains `10.000`, L2 becomes `2.000`, and physical warehouse stock becomes `12.000`.
- **AC-US2.4** **Given** the same expired L1, **When** the cashier explicitly requests L1 for a `0.350 KWD` sale, **Then** HTTP `409 BATCH_EXPIRED` leaves all `24.000` pieces unchanged.
- **AC-US2.5** **Given** the cashier has `selectSaleBatch` and handed over L2, **When** four pieces sell explicitly from L2, **Then** HTTP `200` — L1 stays `10.000`, L2 becomes `10.000`, A becomes `20.000` and history links the choice to the actor and `1.400 KWD` sale.
- **AC-US2.6** **Given** only ordinary sale permission, **When** the cashier submits the same override, **Then** HTTP `403 FORBIDDEN` preserves `24.000` and commits `0.000 KWD`.
- **AC-US2.7** **Given** only L1 `10.000`, **When** one piece sells on its printed date, **Then** HTTP `200` — A closes at `9.000` for `0.350 KWD`. The next local day the same request with a fresh identity returns HTTP `409 BATCH_EXPIRED` and leaves `9.000`.
- **AC-US2.8** **Given** L1 `2.000` and unknown `6.000`, **When** four pieces sell, **Then** HTTP `200` — the cashier sees “unknown batch”, history records L1 then unknown, A and unknown close at `4.000` and the sale totals `1.400 KWD`.

---

### User Story 3 — Receive expiry warnings before stock becomes unusable (Priority: P1)

As an inventory manager, I want to see which batches approach expiry so that I can act while the stock remains usable.

**Why this priority**  
Expiry alerts are a primary business outcome of this station.

**Independent Test**  
Seed dated batches around the seven-day boundary and inspect the dashboard, inventory list and batch detail.

**Acceptance Scenarios**

- **AC-US3.1** **Given** the local date is `2026-12-19`, **When** the manager opens expiry alerts, **Then** HTTP `200` — L1 appears with three days remaining, `10.000` pieces and an illustrative purchase value of `2.500 KWD`. L2 is outside the warning window.
- **AC-US3.2** **Given** a batch containing `4.000` pieces worth `1.000 KWD` expires on `2026-12-26`, **When** the manager opens the seven-day warning list, **Then** HTTP `200` — the batch appears at the inclusive boundary.
- **AC-US3.3** **Given** a batch containing `4.000` pieces worth `1.000 KWD` expires on `2026-12-27`, **When** the same list opens, **Then** HTTP `200` — the batch is absent until the local date reaches `2026-12-20`.
- **AC-US3.4** **Given** a batch expires on `2026-12-19`, **When** the tenant's local date becomes `2026-12-20`, **Then** HTTP `200` — its remaining quantity appears as expired, becomes unavailable for ordinary sale, and generates `0.000 KWD` of automatic financial changes.
- **AC-US3.5** **Given** a BA-only manager, **When** BB is explicitly requested for warnings, **Then** HTTP `403 BRANCH_OUT_OF_SCOPE` exposes no BB stock or KWD values.

---

### User Story 4 — Return or reverse goods against the original batches (Priority: P1)

As a cashier or purchasing employee, I want returns and reversals to follow the original physical allocation so that the operation restores or removes the correct stock.

**Why this priority**  
A return assigned to an unrelated batch breaks traceability and can make expired stock sellable.

**Independent Test**  
Seed a completed sale containing two allocations. Perform a partial customer return, a full void on an independent fixture and a supplier return.

**Acceptance Scenarios**

- **AC-US4.1** **Given** a `4.200 KWD` sale consumed L1 `10.000` and L2 `2.000`, **When** the customer returns `3.000` identifiable L1 pieces, **Then** HTTP `200` — L1 increases to `3.000`, L2 remains `12.000`, warehouse stock becomes `15.000`, and the refund is `1.050 KWD`.
- **AC-US4.2** **Given** the same sale and no prior return, **When** an authorised user voids it, **Then** HTTP `200` — L1 becomes `10.000`, L2 becomes `14.000`, warehouse stock returns to `24.000`, and the original `4.200 KWD` financial effect is reversed once.
- **AC-US4.3** **Given** L1 supplied only `10.000` pieces of that sale, **When** a return claims `11.000` from L1, **Then** HTTP `400 BATCH_RETURN_OVER_QUANTITY` leaves stock at `12.000` and refunds `0.000 KWD`.
- **AC-US4.4** **Given** a customer returns `2.000` pieces from an original batch that has since expired, **When** the return is accepted, **Then** HTTP `200` — the original batch receives `2.000`, the customer receives `0.700 KWD`, and those pieces remain unavailable for ordinary sale.

---

### User Story 5 — Preserve batches through warehouse transfers and stock counts (Priority: P1)

As a warehouse manager, I want transfers and physical counts to preserve batch identity so that every location can explain its actual stock.

**Why this priority**  
A single stock writer that ignores batches can invalidate the inventory of an entire warehouse.

**Independent Test**  
Transfer six pieces, receive five, record one lost piece and complete a separate batch-level count.

**Acceptance Scenarios**

- **AC-US5.1** **Given** warehouse A contains L1 `10.000` and L2 `14.000`, **When** a transfer of L1 `6.000` is approved, **Then** HTTP `200` — A retains physical stock `24.000`, reserves `6.000`, and posts `0.000 KWD` of new financial effects.
- **AC-US5.2** **Given** that approval, **When** shipment occurs, **Then** HTTP `200` — A contains L1 `4.000` and L2 `14.000`, A's running balance becomes `18.000`, and `6.000` pieces worth `1.500 KWD` are in transit.
- **AC-US5.3** **Given** the shipment, **When** B receives five pieces and documents one lost piece, **Then** HTTP `200` — B records L1 `+6.000` followed by `-1.000`, running balances `6.000` and `5.000`, and a loss equivalent to `0.250 KWD`.
- **AC-US5.4** **Given** L1 is recorded as `10.000` and L2 as `14.000`, **When** an approved count records L1 `9.000` and L2 `14.000`, **Then** HTTP `200` — L1 becomes `9.000`, warehouse stock becomes `23.000`, and the signed adjustment is `-1.000`, equivalent to `0.250 KWD`.
- **AC-US5.5** **Given** L1 in transit at `6.000` worth `1.500 KWD`, **When** B accepts only five without a loss reason, **Then** HTTP `400 SHORTFALL_REASON_REQUIRED` leaves B at `0.000` with `0.000 KWD` loss posted.

---

### User Story 6 — Preserve existing stock when batch tracking starts (Priority: P1)

As an existing merchant, I want to activate batch tracking without losing stock or inventing historical batch information.

**Why this priority**  
Existing merchants may already have warehouse balances and independently created batch records.

**Independent Test**  
Apply the cutover to positive, zero and negative balances. Repeat it and compare all quantities, history and financial amounts.

**Acceptance Scenarios**

- **AC-US6.1** **Given** an existing tracked item has `24.000` pieces worth `6.000 KWD` and no trustworthy batch evidence, **When** cutover finishes, **Then** an unknown batch contains `24.000`, warehouse stock remains `24.000`, and no new physical movement or accounting voucher is created.
- **AC-US6.2** **Given** `24.000` physical pieces worth `6.000 KWD` and verified existing batches totalling `18.000`, **When** cutover finishes, **Then** the verified positions retain `18.000` and the unknown batch contains `6.000`.
- **AC-US6.3** **Given** the resulting unknown balance is `6.000`, **When** an authorised employee identifies `4.000` pieces as dated L3, **Then** HTTP `200` — L3 contains `4.000`, unknown contains `2.000`, warehouse stock remains `24.000`, and `0.000 KWD` is posted.
- **AC-US6.4** **Given** a completed cutover, **When** it is repeated, **Then** no duplicate opening, unknown position, allocation or financial change occurs. Additional financial effect `0.000 KWD`.
- **AC-US6.5** **Given** only unknown `24.000` a year after activation, **When** a cashier sells four pieces, **Then** HTTP `200` — the visible “unknown batch” warning requires no action, A and unknown become `20.000` and the sale posts `1.400 KWD` once.
- **AC-US6.6** **Given** physical `24.000` and incompatible legacy claims of `30.000`, **When** a sale targets the unresolved key, **Then** HTTP `409 BATCH_BACKFILL_CONFLICT` preserves `24.000` and posts `0.000 KWD`.

---

### User Story 7 — Consume recipe ingredients from eligible batches (Priority: P1)

As a restaurant operator, I want ingredient deductions to respect batches and expiry during ordinary and split settlement.

**Why this priority**  
Restaurant ingredient deduction is a physical stock writer and must follow the same controls as retail checkout.

**Independent Test**  
Settle an order consuming flour from two batches, then repeat with split payments.

**Acceptance Scenarios**

- **AC-US7.1** **Given** flour batch F1 contains `0.300 kg` and F2 contains `1.700 kg`, **When** two portions require `250 g` each and sell for `6.000 KWD`, **Then** HTTP `200` — the operation consumes F1 `0.300 kg` and F2 `0.200 kg`, leaves `1.500 kg`, and records ingredient cost `0.600 KWD`.
- **AC-US7.2** **Given** the same order is paid in two shares of `3.000 KWD`, **When** both shares settle, **Then** HTTP `200` — combined ingredient consumption remains `0.500 kg` and ingredient cost remains `0.600 KWD`, leaving `1.500 kg`.
- **AC-US7.3** **Given** only `2.000 kg` expired flour, **When** the order needs `0.500 kg`, **Then** HTTP `409 BATCH_EXPIRED` preserves `2.000 kg` and posts `0.000 KWD`.

---

### User Story 8 — Investigate batch history and discrepancies (Priority: P2)

As an inventory auditor, I want to follow an individual batch from receipt through sale, transfer and return so that I can investigate discrepancies.

**Why this priority**  
Operational traceability enables investigation without manually reconstructing physical stock from invoices.

**Independent Test**  
Seed a receipt, sale, transfer and return, then inspect history, export and reconciliation.

**Acceptance Scenarios**

- **AC-US8.1** **Given** L1 received `10.000`, sold `6.000`, transferred `2.000` and received a customer return of `1.000`, **When** the auditor opens its history in A, **Then** HTTP `200` — the remaining quantity is `3.000`, illustrative value is `0.750 KWD`, and all four operations are identifiable.
- **AC-US8.2** **Given** warehouse stock is `24.000` and batch quantities total `23.999`, **When** reconciliation runs, **Then** HTTP `200` — it reports a `0.001` discrepancy and changes neither stock nor financial balances. Additional financial effect `0.000 KWD`.
- **AC-US8.3** **Given** another tenant has the same batch number and `100.000` pieces worth `25.000 KWD`, **When** T1 searches or exports its history, **Then** HTTP `200` — no quantity, amount, identifier or aggregate from T2 appears.
- **AC-US8.4** **Given** a foreign batch ID, **When** T1 requests its detail, **Then** HTTP `404 ROW_NOT_FOUND` reveals no stock or KWD value.

### Edge Cases

| Situation | Required behaviour |
|---|---|
| Earlier expiry received later | FEFO selects the earlier expiry regardless of receipt sequence |
| Equal expiry dates | Select by earliest receipt time, then stable batch identifier |
| Explicit batch selection | Validate eligibility, warehouse, item, available quantity and applicable permissions |
| Batch expires today | Eligible through the printed date in the tenant's time zone |
| Batch expired yesterday | Excluded from normal sales, fulfilment and ingredient consumption |
| Missing expiry | Refuse a new lot with HTTP `400 BATCH_EXPIRY_REQUIRED` unless FR-004 yields a valid date. Never derive it from today's date |
| Quarantined batch | Excluded from ordinary consumption even when its expiry is in the future |
| Consumed batch receives a return | Restore its quantity and calculate its effective eligibility again |
| Same lot received twice | Accumulate compatible receipts while preserving independent receipt evidence |
| Same number with conflicting expiry | Refuse the conflicting receipt pending correction |
| One document line crosses batches | Preserve one commercial line and its complete physical allocation |
| Multiple lines for the same item | Validate cumulative demand and preserve the separate line identities |
| Existing item-level expiry conflicts with batch expiry | The batch expiry controls tracked stock |
| Receipt posted without updating stock | Preserve receipt information without changing batch positions |
| Purchase invoice covers an existing receipt | Do not receive the stock again |
| Customer return after expiry | Restore the original batch as unavailable for sale |
| Supplier return of expired stock | Permit the authorised supplier return against the correct physical batch |
| Batch expires during transfer | Preserve the date and receive the stock as expired |
| Batch expires while held | Revalidate at physical fulfilment |
| Serial and batch tracking together | Require serial identities to belong to the selected physical batch |
| Negative stock | Preserve the full authorised decrement through an explicit deficit position |
| Missing warehouse on a legacy batch | Preserve historical evidence without guessing a warehouse |
| Existing stock exceeds verified batch quantities | Allocate only the unexplained remainder to unknown |
| Legacy batch quantities exceed physical stock | Flag the conflict and prevent unsafe activation |
| Zero physical stock with old positive batch records | Preserve evidence and investigate the inconsistency |
| UOM conversion produces an unrepresentable quantity | Apply station 6.1 precision refusal |
| Physical count changes batch composition only | Record an audited reclassification without a new warehouse movement |
| Replayed document | Return the existing outcome without further depletion or restoration |
| Client submits stale batch information | Revalidate under the posting locks before committing |
| Another branch owns the batch | Do not expose or consume its stock |

## Requirements *(mandatory)*

### Functional Requirements

#### A. Tracking configuration and batch identity

**FR-001 — Batch tracking eligibility**

The system MUST permit batch tracking only for stock-tracked products.

**Acceptance criteria**

- **AC-FR-001.1** **Given** a product with stock tracking enabled and `0.000` stock, **When** batch tracking is enabled, **Then** HTTP `200` — the setting is saved with no stock movement and `0.000 KWD` financial effect.
- **AC-FR-001.2** **Given** a service priced at `10.000 KWD`, **When** batch creation is attempted, **Then** HTTP `400 SERVICE_ITEM` creates no batch.
- **AC-FR-001.3** **Given** a product with stock tracking disabled, **When** physical batch tracking is requested, **Then** HTTP `400 STOCK_TRACKING_DISABLED` leaves the product unchanged. Stock change `0.000`, committed `0.000 KWD` for the refused operation.

**FR-002 — Warehouse-specific identity**

Every operational batch position MUST belong to one tenant, item and warehouse. Compatible positions for the same physical lot may exist in multiple warehouses through documented receipts or transfers.

Batch numbers MUST be trimmed, non-empty and limited to 100 characters. A canonical case-insensitive comparison MUST prevent accidental duplicate identities for the same item and warehouse.

**Acceptance criteria**

- **AC-FR-002.1** **Given** L1 contains `10.000` pieces in A, **When** another `2.000` pieces worth `0.500 KWD` arrive under ` l1 ` with matching identity, **Then** HTTP `200` — the same position reaches `12.000` and preserves both receipt references.
- **AC-FR-002.2** **Given** L1 exists in A, **When** B receives L1 `4.000` through a valid transfer, **Then** HTTP `200` — B has a separate position linked to the same lot, A retains `20.000` and B holds `1.000 KWD` of stock.
- **AC-FR-002.3** **Given** an empty or overlength number, **When** a receipt is submitted, **Then** HTTP `400 BATCH_NUMBER_INVALID` commits no quantity or amount. Stock change `0.000`, committed `0.000 KWD` for the refused operation.

**FR-003 — Batch identity conflicts**

The system MUST refuse incompatible lot metadata for an existing batch identity. An unrelated receipt cannot silently change an earlier batch's expiry or provenance.

**Acceptance criteria**

- **AC-FR-003.1** **Given** L1 expires on `2026-12-22`, **When** a `2.000`-piece receipt worth `0.500 KWD` identifies L1 with expiry `2027-03-01`, **Then** HTTP `409 BATCH_IDENTITY_CONFLICT` leaves L1 at `10.000`.
- **AC-FR-003.2** **Given** the receipt is corrected to identify a distinct lot L3, **When** it is resubmitted, **Then** HTTP `200` — L3 contains `2.000` and warehouse stock increases once to `26.000` for `0.500 KWD`.

**FR-004 — Manufacturing and expiry dates**

Every new identified lot MUST have a stored Gregorian civil expiry date at creation, including zero-stock B02, opening, import, receipt, adjustment, count and identification. Use the valid printed date when supplied. Otherwise a valid manufacture date plus positive whole `shelfLifeDays` may establish the required date under Q2 option A. Persist it once. Reject invalid input, impossible dates and expiry before manufacture. Never fall back from an invalid explicit date.

A reference to an existing lot inherits its immutable dates. Transfers, returns and compensation preserve those dates. Unknown and deficit are internal positions, never new merchant lots.

**Acceptance criteria**

- **AC-FR-004.1** **Given** zero stock, manufacture on `2026-12-01` and shelf life `30` days, **When** `24.000` pieces worth `6.000 KWD` are received without an explicit date, **Then** HTTP `200` — store expiry `2026-12-31` and `24.000` in the new lot.
- **AC-FR-004.2** **Given** a new lot of `24.000` for `6.000 KWD`, the same manufacture date and explicit expiry `2026-12-29`, **When** the receipt posts, **Then** HTTP `200` — the recorded expiry is `2026-12-29`.
- **AC-FR-004.3** **Given** manufacture on `2026-12-20` and expiry on `2026-12-19`, **When** the receipt is submitted, **Then** HTTP `400 BATCH_DATE_INVALID` commits no stock or money. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-004.4** **Given** no determinable expiry, **When** each creation path above submits a new lot, **Then** HTTP `400 BATCH_EXPIRY_REQUIRED` leaves stock unchanged. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-004.5** **Given** a valid calculation, **When** an explicit `2027-02-29` is submitted, **Then** HTTP `400 BATCH_DATE_INVALID` creates no lot. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-004.6** **Given** valid expiry and no initial stock, **When** B02 creates L3, **Then** HTTP `201` records L3 at `0.000` and changes no warehouse balance. Additional financial effect `0.000 KWD`.

**FR-005 — Tracking transitions**

The system MUST protect existing quantities and historical allocations when tracking settings change through item editing, imports or service conversion.

**Acceptance criteria**

- **AC-FR-005.1** **Given** an existing product holds `24.000` pieces worth `6.000 KWD`, **When** batch tracking is enabled, **Then** HTTP `200` — activation preserves `24.000` as unknown absent evidence (FR-039 through FR-043).
- **AC-FR-005.2** **Given** the item has live batch quantity or unresolved reservations, **When** tracking is disabled, **Then** HTTP `409 BATCH_TRACKING_IN_USE` preserves the configuration and stock. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-005.3** **Given** a product has protected batch history, **When** an edit or import attempts service conversion that would invalidate it, **Then** HTTP `409 RESOURCE_HAS_HISTORY` preserves all historical records. Stock change `0.000`, committed `0.000 KWD` for the refused operation.

#### B. Physical posting and reconciliation

**FR-006 — Batch-to-warehouse invariant**

For every active batch-tracked tenant, warehouse and item, the signed sum of operational batch positions MUST equal `warehouse_stock.current_stock` exactly.

The sum includes identified, expired, quarantined, unknown and authorised deficit quantities. An unresolved key in conflict has no trusted composition. Enforce FR-041 before ordinary posting.

**Acceptance criteria**

- **AC-FR-006.1** **Given** active `14.000`, expired `6.000` and quarantined `4.000`, **When** stock is read, **Then** HTTP `200` — physical stock is `24.000`, eligible stock is `14.000`, and illustrative physical value is `6.000 KWD`.
- **AC-FR-006.2** **Given** physical stock `24.000` and summed positions `23.999`, **When** an ordinary posting is attempted, **Then** HTTP `409 BATCH_BALANCE_INCONSISTENT` preserves the discrepancy for investigation and commits `0.000 KWD`.

**FR-007 — Shared stock posting contract**

Every physical movement MUST use the station 6.2 posting helper in the same transaction as its batch allocations and business document.

Allocations MUST sum exactly to the movement's signed physical effect. The parent movement retains the authoritative warehouse `balance_after`.

**Acceptance criteria**

- **AC-FR-007.1** **Given** `24.000` pieces, **When** one sale line consumes `12.000` for `4.200 KWD`, **Then** HTTP `200` — its `out 12.000` movement has `balance_after = 12.000` and allocation effects of `-10.000` and `-2.000`.
- **AC-FR-007.2** **Given** the same sale, **When** persistence of the second allocation fails, **Then** HTTP `500 STOCK_POSTING_FAILED` restores both original batches and `24.000` warehouse stock and commits `0.000 KWD`.

**FR-008 — Immutable allocation evidence**

Every physical allocation MUST retain the movement identity, source document and line, tenant, item, warehouse, batch identity, signed base quantity and resulting batch quantity.

Historical allocations MUST remain available after subsequent edits, depletion, cancellation or eligible purchase deletion.

**Acceptance criteria**

- **AC-FR-008.1** **Given** L1 `10.000` supplies `6.000` pieces for `2.100 KWD`, **When** history is opened, **Then** HTTP `200` — it identifies the original sale line, `-6.000`, batch balance `4.000` and warehouse balance `18.000`.
- **AC-FR-008.2** **Given** the sale is voided, **When** history is reopened, **Then** HTTP `200` — both the original allocation and `+6.000` compensation remain available. Additional financial effect `0.000 KWD`.
- **AC-FR-008.3** **Given** a client supplies its own resulting batch or warehouse balance, **When** it submits the sale, **Then** HTTP `400 STOCK_LEDGER_FIELDS_READ_ONLY` leaves stock and money unchanged. Stock change `0.000`, committed `0.000 KWD` for the refused operation.

**FR-009 — Manual batch creation and metadata updates**

The existing batch creation endpoint MUST cease creating independent physical stock. A positive quantity requires an authorised opening, adjustment, receipt or reclassification with the corresponding evidence.

The update endpoint MUST prohibit direct quantity changes and rewriting established lot identity or expiry. Record notes and quarantine changes with actor and time.

**Acceptance criteria**

- **AC-FR-009.1** **Given** warehouse stock is `24.000`, **When** B02 attempts to create an additional `5.000` pieces worth `1.250 KWD` without an authorised source, **Then** HTTP `400 BATCH_STOCK_SOURCE_REQUIRED` leaves stock at `24.000`.
- **AC-FR-009.2** **Given** L1 contains `10.000`, **When** B05 attempts to set `currentQuantity` to `50.000`, **Then** HTTP `400 BATCH_QUANTITY_READ_ONLY` preserves `10.000`. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-009.3** **Given** a permitted notes update, **When** it is saved, **Then** HTTP `200` — stock remains `24.000`, no physical movement is created and `0.000 KWD` is posted.
- **AC-FR-009.4** **Given** dated L1, **When** B05 attempts to clear or extend its expiry, **Then** HTTP `409 BATCH_IDENTITY_CONFLICT` preserves the date and `10.000` pieces. Stock change `0.000`, committed `0.000 KWD` for the refused operation.

**FR-010 — Idempotency**

Where the operation supports replay, equivalent resubmission MUST preserve the first result. Include requested batch IDs, dates, mode and quantities in conflict detection. Never fingerprint recomputed FEFO outcomes. Preserve 6.2 transition errors for non-replayable operations.

**Acceptance criteria**

- **AC-FR-010.1** **Given** a keyed W13 invoice stock posting R1 received `24.000` pieces for `6.000 KWD`, **When** R1 is replayed identically, **Then** HTTP `200` — stock remains `24.000` with one receipt allocation set and one applicable financial effect.
- **AC-FR-010.2** **Given** keyed W13 posting R1 originally allocated L1 `10.000` and L2 `14.000`, **When** the same v1 PO invoice key requests L1 `12.000` and L2 `12.000`, **Then** HTTP `400 UOM_SNAPSHOT_INVALID` preserves the `24.000` and original allocations with `0.000 KWD` added.
- **AC-FR-010.3** **Given** a 6.2 posting key already used for `24.000` and `6.000 KWD`, **When** the shared posting contract receives a different lot split under that identity, **Then** `IDEMPOTENCY_CONFLICT` (HTTP `409 IDEMPOTENCY_CONFLICT` at a generic route boundary) preserves the original `24.000` and adds `0.000 KWD`.

#### C. Purchasing and receiving

**FR-011 — Mandatory receiving allocations**

Every physical incoming purchase quantity for a tracked item MUST be assigned to one or more identified batches.

**Acceptance criteria**

- **AC-FR-011.1** **Given** zero stock and one carton of `24.000` pieces costing `6.000 KWD`, **When** allocated as `10.000 + 14.000`, **Then** HTTP `200` — the system receives exactly `24.000`.
- **AC-FR-011.2** **Given** zero stock and carton allocations of `10.000 + 13.999`, **When** the receipt is posted, **Then** HTTP `400 BATCH_QUANTITY_MISMATCH` leaves stock at zero. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-011.3** **Given** a negative or zero incoming allocation, **When** submitted, **Then** HTTP `400 INVALID_STOCK_QUANTITY` commits no stock or amount. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-011.4** **Given** a draft split 10/14, **When** POST adds the line, PUT edits to 9/15 and the dashboard reloads, **Then** submit receives exactly 9/15 for 6.000 KWD once. Refuse stale mismatched quantities before posting. Repeat through PO receive and invoice, including retry and the no-stock option.

**FR-012 — Partial PO receipt and alternative units**

Receiving MUST apply the accepted station 6.1 conversion and remaining purchase-order entitlement before checking batch allocations.

**Acceptance criteria**

- **AC-FR-012.1** **Given** an order for one carton of `24.000` worth `6.000 KWD`, **When** `12.000` pieces are received into L1, **Then** HTTP `200` — the received quantity is `12.000`, received value is `3.000 KWD`, and `12.000` pieces worth `3.000 KWD` remain open.
- **AC-FR-012.2** **Given** those remaining `12.000`, **When** a second receipt claims `13.000`, **Then** HTTP `400 UOM_RECEIPT_OVER_QUANTITY` preserves the first receipt. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-012.3** **Given** a receipt contains `12.000` accepted and `2.000` rejected pieces, **When** stock is updated, **Then** HTTP `200` — batch quantities increase by exactly `12.000`, representing `3.000 KWD`.

**FR-013 — Receipt and invoice posting ownership**

The station MUST distinguish document-only receipts, physically posted receipts and invoice-originated stock updates.

**Acceptance criteria**

- **AC-FR-013.1** **Given** zero stock and a `6.000 KWD` receipt for `24.000` with `updateStock=false`, **When** saved, **Then** HTTP `200` — receipt details remain available while batch and warehouse stock stay `0.000`.
- **AC-FR-013.2** **Given** that unposted receipt, **When** an eligible invoice performs the physical update, **Then** HTTP `200` — batch and warehouse stock increase to `24.000` once and the invoice totals `6.000 KWD`.
- **AC-FR-013.3** **Given** a physically posted `24.000` receipt, **When** an invoice explicitly requests the same stock increase, **Then** HTTP `400 STOCK_ALREADY_UPDATED` prevents duplicate receipt. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-013.4** **Given** `4` cartons received for `24.000 KWD` and another `6` for `36.000 KWD`, **When** separate eligible invoices are created, **Then** HTTP `200` — total physical quantity remains `240.000` and invoiced value totals `60.000 KWD`.

**FR-014 — Purchase cancellation and deletion**

Eligible receipt cancellation, purchase cancellation and purchase deletion MUST reverse only the original posted batch quantities still requiring reversal.

**Acceptance criteria**

- **AC-FR-014.1** **Given** a posted `24.000`-piece receipt worth `6.000 KWD` and no later consumption, **When** it is validly cancelled, **Then** HTTP `200` — L1 and L2 both reach `0.000`, the warehouse returns to `0.000`, and the applicable financial reversal occurs once.
- **AC-FR-014.2** **Given** L1 has only `4.000` remaining after six sold and requires reversal of `10.000`, **When** cancellation is attempted without applicable negative authority, **Then** HTTP `400 INSUFFICIENT_STOCK` preserves the complete document and both batch positions. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-014.3** **Given** historical receipt evidence cannot establish the posted quantities, **When** reversal is requested, **Then** HTTP `409 PURCHASE_STOCK_REVERSAL_UNRESOLVED` commits nothing. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-014.4** **Given** an eligible unpaid pending purchase P1 numbered PUR-0001 received `24.000` for `6.000 KWD`, **When** deleted, **Then** HTTP `200` — both lots and A return to `0.000`, supplier liability drops `6.000 KWD` once and P1, PUR-0001 and both movement and batch histories remain traceable.

**FR-015 — Supplier returns**

Supplier returns MUST identify the original purchase entitlement and physical batches being returned. Expired and quarantined batches may be returned through an authorised supplier-return operation.

**Acceptance criteria**

- **AC-FR-015.1** **Given** expired or quarantined L1 `10.000` and L2 `14.000`, **When** the supplier accepts `4.000` L1 pieces worth `1.000 KWD`, **Then** HTTP `201` — L1 becomes `6.000`, L2 remains `14.000`, and warehouse stock becomes `20.000`.
- **AC-FR-015.2** **Given** the original purchase never supplied L3, **When** L3 is selected for the return, **Then** HTTP `400 BATCH_SOURCE_MISMATCH` commits no stock or supplier change. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-015.3** **Given** the original purchase has only `2.000` returnable pieces, **When** `3.000` are requested, **Then** HTTP `400 UOM_SUPPLIER_RETURN_OVER_QUANTITY` preserves the existing balances. Stock change `0.000`, committed `0.000 KWD` for the refused operation.

#### D. Sales and allocation

**FR-016 — Automatic FEFO selection**

The system MUST automatically allocate known eligible stock by ascending expiry date, then earliest receipt time in that warehouse, then stable batch ID. Use available unknown only for remaining demand (FR-040), then apply FR-021. FEFO is evaluated per stock key and line after locking.

A sale may consume several batches without splitting its commercial price or discount calculation.

**Acceptance criteria**

- **AC-FR-016.1** **Given** L2 was received before L1, **When** `12.000` pieces sell for `4.200 KWD`, **Then** HTTP `200` — L1 supplies `10.000` and L2 supplies `2.000`.
- **AC-FR-016.2** **Given** two eligible batches have equal expiry and contain `5.000` each, **When** `6.000` sell for `2.100 KWD`, **Then** HTTP `200` — the earlier receipt supplies `5.000` and the later receipt supplies `1.000`.
- **AC-FR-016.3** **Given** equal dates and receipt timestamps for L1 and L2 and lower ID for L2, **When** selling one piece for `0.350 KWD` on independent runs, **Then** HTTP `200` — each leaves L2 `13.000`, A `23.000`.

**FR-017 — Explicit batch selection**

An explicit sale or consumption choice MUST require `selectSaleBatch` in addition to the document permission. Verify it server-side at capture and fulfilment. Inventory management and negative-stock authority alone confer no override. Validate the complete choice against the locked eligible known positions. Never silently substitute, allow selection of unknown ahead of known, or bypass serial, quantity or expiry checks.

Store mode, actor, time, chosen positions and signed quantities against the posted line. Authorised history distinguishes a manual choice from automatic allocation even if the chosen lot matches FEFO.

**Acceptance criteria**

- **AC-FR-017.1** **Given** L1 `10.000` and L2 `14.000`, **When** the cashier explicitly selects L2 `4.000` for `1.400 KWD`, **Then** HTTP `200` — L1 remains `10.000`, L2 becomes `10.000`, and the selection is recorded.
- **AC-FR-017.2** **Given** L2 contains `14.000`, **When** the cashier explicitly requests `15.000`, **Then** HTTP `400 BATCH_INSUFFICIENT_STOCK` prevents silent substitution. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-017.3** **Given** the selected batch belongs to another item or warehouse within accessible scope, **When** submitted, **Then** HTTP `400 BATCH_REFERENCE_INVALID` commits nothing. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-017.4** **Given** a cashier without `selectSaleBatch` even with inventory access, **When** a four-piece L2 pick is submitted, **Then** HTTP `403 FORBIDDEN` leaves `24.000` and posts `0.000 KWD`.
- **AC-FR-017.5** **Given** a saved manual pick and revoked permission, **When** checkout resumes, **Then** HTTP `403 FORBIDDEN` leaves the hold and stock intact. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-017.6** **Given** unavailable permission resolution, **When** L2 is requested manually, **Then** HTTP `503 PERMISSIONS_UNAVAILABLE` prevents checkout. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-017.7** **Given** a recorded manual four-piece L2 sale, **When** history is read after void, **Then** HTTP `200` — the actor, time, manual mode and L2 `-4.000` remain alongside the reversal to `24.000` and the reversed `1.400 KWD` charge.

**FR-018 — Expired stock prohibition**

A known batch remains eligible through its printed expiry date. From the next tenant-local calendar day it MUST remain visible but unavailable for normal sale, fulfilment and recipe consumption. Compare civil dates using the server clock after locking, never the device or document date.

Negative-stock authority MUST NOT authorise the sale of a specifically expired physical batch.

**Acceptance criteria**

- **AC-FR-018.1** **Given** only L1 `10.000` expiring `2026-12-22`, **When** automatic checkout occurs at `2026-12-22 23:59:59` in Kuwait, **Then** HTTP `200` — `1.000` sells for `0.350 KWD` leaving `9.000`.
- **AC-FR-018.2** **Given** the date is `2026-12-23`, **When** L1 is explicitly selected, **Then** HTTP `409 BATCH_EXPIRED` prevents the sale. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-018.3** **Given** physical stock `24.000` includes expired `10.000` and eligible `14.000`, **When** an ordinary cashier requests `15.000`, **Then** HTTP `409 BATCH_EXPIRED` identifies the expiry-related shortage and preserves all `24.000`. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-018.4** **Given** the actor has applicable negative-stock authority, **When** that actor explicitly selects expired L1, **Then** HTTP `409 BATCH_EXPIRED` still applies. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-018.5** **Given** only L1 `10.000`, **When** automatic checkout requests one at `2026-12-22T21:00:00Z` (midnight December 23 in Kuwait), **Then** HTTP `409 BATCH_EXPIRED` preserves `10.000` with no payment. Stock change `0.000`, committed `0.000 KWD` for the refused operation.

**FR-019 — Quarantine and eligibility**

Quarantined stock MUST remain physically present and excluded from ordinary sale and consumption. Authorised status changes MUST preserve quantities and record actor, time and reason.

**Acceptance criteria**

- **AC-FR-019.1** **Given** L1 `10.000` is quarantined, **When** `12.000` pieces sell for `4.200 KWD`, **Then** HTTP `200` — L2 alone supplies `12.000`.
- **AC-FR-019.2** **Given** L1 is quarantined, **When** it is explicitly selected, **Then** HTTP `409 BATCH_QUARANTINED` leaves its `10.000` unchanged. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-019.3** **Given** L1 is still within expiry and an authorised manager releases quarantine with a reason, **When** the change is saved, **Then** HTTP `200` — `10.000` becomes eligible again with no movement or financial effect. Additional financial effect `0.000 KWD`.
- **AC-FR-019.4** **Given** L1 has expired, **When** an update attempts to mark it active to bypass expiry, **Then** HTTP `409 BATCH_EXPIRED` applies. Stock change `0.000`, committed `0.000 KWD` for the refused operation.

**FR-020 — Availability and reservation ownership**

Use 6.1 `holds.ts` and `availability.ts` for every read, commitment mutation and physical posting. Compute available base stock per tenant/item/warehouse as physical less materialised reservations less distinct dynamic commitments plus only the already-counted share being replaced or fulfilled. Apply [batch restrictions and provisional allocation](plan.md#commitments) before accepting combined demand. Never persist a second reserve count.

**Acceptance criteria**

- **AC-FR-020.1** **Given** `24.000` eligible pieces and `6.000` reserved for another order, **When** an ordinary sale requests `19.000` worth `6.650 KWD`, **Then** HTTP `400 INSUFFICIENT_STOCK` leaves `24.000` physical and `6.000` reserved.
- **AC-FR-020.2** **Given** the original order fulfils its `6.000` reservation, **When** invoiced for `2.100 KWD`, **Then** HTTP `200` — physical stock becomes `18.000`, its reservation becomes `0.000`, and one deduction occurs.
- **AC-FR-020.3** **Given** `6.000` held against A, **When** the hold expires or is released, **Then** HTTP `200` — availability returns to `24.000` without a movement. Additional financial effect `0.000 KWD`.
- **AC-FR-020.4** **Given** 30 pieces (L1 10, L2 20), **When** a live hold, draft part or qualifying estimate independently claims 24 automatically, **Then** only six L2 remain for a competing sale, work order, conversion or transfer. Seven fail with `400 INSUFFICIENT_STOCK` at a stock refusal boundary. Preserve 018 conversion skip reasons. Editing to 20 frees four. Conversion replaces only its own 24. Release, cancellation or expiry restores availability without a movement or monetary effect. Run both race orders in the concurrency matrix.

**FR-021 — Negative-stock authority**

The station MUST preserve station 6.2's authorised full-decrement rule. A genuine shortage that is authorised MUST be recorded separately from identified physical batches.

A deficit MUST NOT invent a manufacturing date, expiry, supplier, receipt or positive sellable batch.

**Acceptance criteria**

- **AC-FR-021.1** **Given** `2.000` eligible pieces and a demand for `5.000` worth `1.750 KWD`, **When** an ordinary cashier submits the sale, **Then** HTTP `400 INSUFFICIENT_STOCK` leaves `2.000`.
- **AC-FR-021.2** **Given** the same demand and verified applicable POS authority, **When** the sale posts, **Then** HTTP `200` — identified stock reaches `0.000`, the deficit becomes `-3.000`, warehouse `balance_after` becomes `-3.000`, and the full `1.750 KWD` sale is recorded.
- **AC-FR-021.3** **Given** that deficit, **When** `5.000` pieces worth `1.250 KWD` arrive into L3, **Then** HTTP `200` — `3.000` reconcile the deficit with explicit evidence, L3 retains `2.000`, and warehouse stock becomes `2.000`.
- **AC-FR-021.4** **Given** an unrelated register or client-supplied `allowNegativeStock` flag, **When** the shortage is submitted, **Then** HTTP `400 INSUFFICIENT_STOCK` applies. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-021.5** **Given** the applicable permission cannot be resolved, **When** approval is required, **Then** HTTP `503 PERMISSIONS_UNAVAILABLE` commits nothing. Stock change `0.000`, committed `0.000 KWD` for the refused operation.

The deficit mechanism applies only to genuine aggregate shortages. It cannot replace known expired, quarantined, reserved or otherwise prohibited stock to evade eligibility controls.

- **AC-FR-021.6** **Given** expired L1 `10.000`, eligible L2 `14.000` and verified POS negative authority, **When** automatic checkout requests `15.000`, **Then** HTTP `409 BATCH_EXPIRED` leaves A at `24.000`, no deficit and `0.000 KWD` posted.
- **AC-FR-021.7** **Given** zero and authorised deficit sales D1 of three and D2 of two (1.050 and 0.700 KWD), **When** R1 supplies two L3 and R2 five L4 at 0.250 KWD, **Then** match R1→D1 two, R2→D1 one and R2→D2 two. L3 is zero, L4 and warehouse two, deficit zero. A one-piece D1 return restores L3 one for 0.350 KWD. Returning D2 next restores L4 two for 0.700 KWD. Finish D1 for 0.700 KWD to reach L3 two, L4 five, warehouse seven. Reverse the order of customer compensations on a fresh fixture and verify the same totals and no duplicate releases. Separately return all three D1 units after R1 alone. Release two L3 and cancel one unmatched deficit unit. Apply the two restored units to D2 once, leaving zero warehouse and deficit, with 1.050 KWD refunded.

**FR-022 — Repeated sale lines and split bills**

The system MUST preserve distinct commercial line identities and validate their cumulative physical demand.

**Acceptance criteria**

- **AC-FR-022.1** **Given** separate lines for `6.000` and `8.000` pieces, **When** both are sold for `4.900 KWD`, **Then** HTTP `200` — successive warehouse balances are `18.000` and `10.000`, and combined allocations consume L1 `10.000` and L2 `4.000`.
- **AC-FR-022.2** **Given** two lines independently request `13.000` from `24.000`, **When** checkout completes without negative authority, **Then** HTTP `400 INSUFFICIENT_STOCK` rolls back both. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-022.3** **Given** five indivisible pieces are split across bills for two and three pieces, **When** the bills settle, **Then** HTTP `200` — each bill retains its own batch entitlement and combined physical deduction is `5.000`, leaving `19.000` for combined sales of `1.750 KWD`.

**FR-023 — Holds, layaways, sales orders and offline actions**

Non-physical document stages MUST preserve relevant selections without prematurely consuming stock. Physical eligibility MUST be revalidated at finalisation.

**Acceptance criteria**

- **AC-FR-023.1** **Given** a layaway for `3.000` pieces worth `1.050 KWD`, **When** it is created, **Then** HTTP `200` — physical stock remains `24.000`. Completion deducts `3.000` exactly once to leave `21.000`.
- **AC-FR-023.2** **Given** an explicitly selected held batch expires before checkout, **When** the hold is recalled and settled, **Then** HTTP `409 BATCH_EXPIRED` leaves the hold available for authorised correction. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-023.3** **Given** an automatic one-piece L1 selection was saved before expiry, **When** settlement occurs after that batch expires and eligible L2 exists, **Then** HTTP `200` — the system recalculates FEFO and records L2 `-1.000`, A `23.000` and `0.350 KWD` sold.
- **AC-FR-023.4** **Given** an offline action contains an explicit physical allocation that became unavailable through depletion, **When** it synchronises, **Then** HTTP `409 BATCH_OFFLINE_CONFLICT` identifies the affected action and commits no stock or money for it. Existing independent successful actions remain successful. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-023.5** **Given** that pick expired instead, **When** sync posts it, **Then** HTTP `409 BATCH_EXPIRED` identifies the failed action and leaves its quantity and cash unchanged. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-023.6** **Given** a one-piece automatic pick whose known stock sold elsewhere and unknown `6.000` remains, **When** sync completes, **Then** HTTP `200` — the result warns “unknown batch”, leaves `5.000` and charges `0.350 KWD` once.

#### E. Returns, cancellation and compensation

**FR-024 — Original batch return entitlement**

A linked customer return MUST restore quantities against the original sale-line allocations, bounded by quantities already returned or compensated. Extend [both 6.1 return previews](contracts/batches.md#return-previews) and submission with the same source-line and allocation checks.

**Acceptance criteria**

- **AC-FR-024.1** **Given** the sale consumed L1 `10.000` and L2 `2.000`, **When** L2 `2.000` is returned, **Then** HTTP `200` — L2 returns to `14.000`, warehouse stock becomes `14.000`, and the refund is `0.700 KWD`.
- **AC-FR-024.2** **Given** the original L2 allocation is exhausted, **When** another L2 piece is claimed while L1 remains returnable, **Then** HTTP `400 BATCH_RETURN_OVER_QUANTITY` prevents the additional refund. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-024.3** **Given** a return references a different sale's accessible batch allocation, **When** submitted, **Then** HTTP `400 BATCH_SOURCE_MISMATCH` commits nothing. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-024.4** **Given** two remaining L2 on a sale and separately a supplier receipt, **When** previewing two repeated one-piece claims, **Then** each preview returns 200, remaining two before and zero after, 0.700 KWD refund or 0.500 KWD supplier credit, no writes. Posting agrees. If one L2 was claimed concurrently while L1 remains open, reject the stale two with `400 BATCH_RETURN_OVER_QUANTITY`. Test both endpoints for inaccessible IDs, wrong sources, split ownership and applicable tender caps.

**FR-025 — Ambiguous and historical returns**

Where multiple original batches remain returnable, the return MUST identify the actual physical batch or follow an explicitly supported unidentified-stock workflow.

The system MUST NOT assign an unrelated current FEFO batch.

**Acceptance criteria**

- **AC-FR-025.1** **Given** two original allocations remain eligible for return, **When** a `2.000`-piece return worth `0.700 KWD` omits the required batch identity, **Then** HTTP `400 BATCH_RETURN_SELECTION_REQUIRED` preserves all balances.
- **AC-FR-025.2** **Given** only one original allocation remains, **When** the authorised user returns `2.000`, **Then** HTTP `200` — restore `2.000` to that allocation alone and refund `0.700 KWD`.
- **AC-FR-025.3** **Given** a valid historical sale predates batch traceability, **When** a `2.000`-piece return worth `0.700 KWD` is accepted, **Then** HTTP `200` — the return enters the unknown position with a historical source reference and no invented lot identity.

**FR-026 — Returns in another unit**

Returns MUST use the original commercial price and accepted base quantity under station 6.1.

**Acceptance criteria**

- **AC-FR-026.1** **Given** a carton of `24.000` sold for `7.800 KWD`, **When** three identifiable pieces are returned, **Then** HTTP `200` — the correct batch receives `3.000` and the refund is `0.975 KWD`.
- **AC-FR-026.2** **Given** the carton mapping later changes to `20.000`, **When** the same historical entitlement is evaluated, **Then** HTTP `200` — the original factor `24.000` still applies, restoring `3.000` for `0.975 KWD`.
- **AC-FR-026.3** **Given** the selected refund tender has only `0.500 KWD` remaining, **When** a refund of `0.975 KWD` is claimed entirely against it, **Then** HTTP `400 REFUND_SPLIT_OVER_CAP` preserves stock and payments.

**FR-027 — Voids and compensating operations**

Voids and other eligible compensations MUST reverse remaining original effects exactly once under [the settlement rules](plan.md#deficit-settlement). Preserve the active-return prohibition. Only a supported replay can reuse a committed outcome.

**Acceptance criteria**

- **AC-FR-027.1** **Given** a `12.000`-piece sale worth `4.200 KWD`, **When** it is fully voided, **Then** HTTP `200` — the original two batch positions and `24.000` warehouse stock are restored.
- **AC-FR-027.2** **Given** an active L1 return of `3.000` for `1.050 KWD`, **When** PUT requests a void of the original invoice, **Then** it fails with `409 SALE_HAS_ACTIVE_RETURN`. Stock stays at `15.000`. A second eligible customer return via POST `/api/sales` for the remaining L1 `7.000` and L2 `2.000` restores `24.000` and refunds just `3.150 KWD` (HTTP 200). No direct void of a return.
- **AC-FR-027.3** **Given** an already completed void, **When** the posting helper replays the same accepted identity, **Then** stock remains `24.000` with `0.000 KWD` additional compensation. A separate prohibited repeat transition returns HTTP `400 INVALID_DOCUMENT_STATE` per 025. Preserve the baseline `SALE_ALREADY_VOIDED` issue for diagnostics.
- **AC-FR-027.4** **Given** the FR-021 sale of five from two and the later receipt of five into L3, **When** the `1.750 KWD` sale is voided, **Then** HTTP `200` restores the two original pieces and three settled L3 pieces, leaving L3 `5.000`, deficit `0.000`, A `7.000` and `1.750 KWD` reversed once.
- **AC-FR-027.5** **Given** AC-FR-021.7 before returns, **When** reversing R1 first, **Then** `400 INSUFFICIENT_STOCK` leaves the two units on its settlement link intact. Independently return R2's two free units to the supplier (201, 0.500 KWD credit), leaving zero. On a fresh fixture compensate D1 first, then cancel the eligible R1 (200, −2 L3, −0.500 KWD supplier effect for an invoice-owned posting). L4 and warehouse stay three. Selling or shipping one restored L3 before cancellation instead causes atomic `400 INSUFFICIENT_STOCK`, even with spare L4. Retry a supported compensation and verify zero additional effect.
- **AC-FR-027.6** **Given** a fresh sale, **When** return and void contend, **Then** assert both exact [race outcomes](#concurrency-acceptance), active-return refusal and no second physical or money effect on repeat.

#### F. Transfers, adjustments and stock takes

**FR-028 — Transfer reservation and shipment**

A transfer MUST preserve the selected physical lot throughout approval, shipment and receipt. Approval reserves stock without creating a physical movement.

**Acceptance criteria**

- **AC-FR-028.1** **Given** L1 `10.000`, **When** `6.000` are approved for transfer, **Then** HTTP `200` — physical L1 remains `10.000` and its applicable availability decreases by `6.000`. Additional financial effect `0.000 KWD`.
- **AC-FR-028.2** **Given** the approved transfer, **When** shipment occurs, **Then** HTTP `200` — L1 decreases to `4.000`, A's balance becomes `18.000`, and B remains `0.000`. Additional financial effect `0.000 KWD`.
- **AC-FR-028.3** **Given** the approved transfer is cancelled before shipment, **When** cancellation completes, **Then** HTTP `200` — the reservation is released with `0.000 KWD` financial effect and no physical movement.

**FR-029 — Transfer receipt, shortfall and reversal**

The destination MUST receive the original lot identity and dates. Shortfall MUST follow station 6.2's full receipt followed by signed loss adjustment.

**Acceptance criteria**

- **AC-FR-029.1** **Given** a shipment of L1 `6.000`, **When** B receives all six, **Then** HTTP `200` — B contains L1 `6.000` with the original expiry and `balance_after = 6.000`. Additional financial effect `0.000 KWD`.
- **AC-FR-029.2** **Given** only five arrive, **When** the receiver records one lost piece and a reason, **Then** HTTP `200` — B records `+6.000` and `-1.000` against L1, leaving `5.000` and a loss equivalent to `0.250 KWD`.
- **AC-FR-029.3** **Given** a shortfall of `1.000` without a reason, **When** receipt is attempted, **Then** HTTP `400 SHORTFALL_REASON_REQUIRED` preserves the in-transit state. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-029.4** **Given** L1 expires during transport, **When** the destination receives `6.000`, **Then** HTTP `200` — physical stock increases by `6.000` and eligible sale quantity increases by `0.000`. Additional financial effect `0.000 KWD`.
- **AC-FR-029.5** **Given** L1 `6.000` still in transit, **When** cancellation succeeds, **Then** HTTP `200` — A returns to `24.000`, B remains `0.000` and the `1.500 KWD` transfer is unwound once.

**FR-030 — Manual and bulk stock adjustments**

Manual additions, subtractions and absolute corrections MUST capture a valid batch allocation for each tracked physical change.

**Acceptance criteria**

- **AC-FR-030.1** **Given** L1 `10.000` and L2 `14.000`, **When** an authorised adjustment removes L1 `2.000`, **Then** HTTP `200` — L1 becomes `8.000`, warehouse stock becomes `22.000`, and the adjustment represents `-0.500 KWD`.
- **AC-FR-030.2** **Given** the original stock, **When** an absolute correction sets it to `20.000` with L1 reduced by `4.000`, **Then** HTTP `200` — the signed adjustment is `-4.000` and the warehouse closes at `20.000` (change `-1.000 KWD`).
- **AC-FR-030.3** **Given** a bulk adjustment includes a tracked item without batch evidence and a valid independent line, **When** processed, **Then** HTTP `200` includes line status `400 BATCH_REQUIRED` with zero effect on that key and the valid line's exact adjustment. Stock change `0.000`, committed `0.000 KWD` for the refused operation.

**FR-031 — Batch-level stock takes**

A completed count MUST reconcile the counted batch quantities with the counted warehouse total and detect intervening postings or reclassifications.

**Acceptance criteria**

- **AC-FR-031.1** **Given** L1 `10.000` and L2 `14.000`, **When** the approved count is L1 `9.000` and L2 `14.000`, **Then** HTTP `200` — the signed change is `-1.000` and the resulting balance is `23.000` (change `-0.250 KWD`).
- **AC-FR-031.2** **Given** the count total is `23.000` but batch counts sum to `22.000`, **When** completion is attempted, **Then** HTTP `400 BATCH_QUANTITY_MISMATCH` preserves `24.000`. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-031.3** **Given** a sale and return occur after counting and restore the same numeric warehouse balance, **When** the old count is completed, **Then** HTTP `409 STALE_STOCK_COUNT` requires reconciliation with the intervening history. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-031.4** **Given** a captured count, **When** L1 is reclassified by one piece into L2 and the old count submitted, **Then** HTTP `409 STALE_STOCK_COUNT` preserves the revised mix and `24.000`. Stock change `0.000`, committed `0.000 KWD` for the refused operation.

**FR-032 — Batch reclassification**

An authorised reclassification MUST move quantity between positions of the same tenant, item and warehouse without creating a fictitious warehouse movement or financial event.

**Acceptance criteria**

- **AC-FR-032.1** **Given** unknown `6.000` and L1 `10.000`, **When** `4.000` verified pieces are identified as L1, **Then** HTTP `200` — unknown becomes `2.000`, L1 becomes `14.000`, warehouse quantity is unchanged and a linked reclassification records both effects. Additional financial effect `0.000 KWD`.
- **AC-FR-032.2** **Given** L1 `10.000` and L2 `14.000`, **When** a verified count establishes L1 `9.000` and L2 `15.000`, **Then** HTTP `200` — physical stock remains `24.000`, no station 6.2 movement is fabricated, and `0.000 KWD` is posted.
- **AC-FR-032.3** **Given** an attempted reclassification between warehouses, **When** submitted, **Then** HTTP `400 BATCH_RECLASSIFICATION_INVALID` requires the transfer workflow. Stock change `0.000`, committed `0.000 KWD` for the refused operation.

#### G. Units, recipes and serials

**FR-033 — Exact base quantities**

All batch allocations MUST use station 6.1's server-calculated base quantity. Commercial units and accepted conversion snapshots MUST remain available for display and traceability.

**Acceptance criteria**

- **AC-FR-033.1** **Given** two cartons of `24.000` pieces each, **When** received for `12.000 KWD`, **Then** HTTP `200` — batch allocations sum to `48.000`.
- **AC-FR-033.2** **Given** a permitted half-carton purchase, **When** received for `3.000 KWD`, **Then** HTTP `200` — `12.000` pieces enter batch stock.
- **AC-FR-033.3** **Given** the authoritative factor is `24.000`, **When** a client supplies `12.000`, **Then** HTTP `400 UOM_FACTOR_MISMATCH` commits nothing. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-033.4** **Given** a final physical quantity of `0.0025 kg`, **When** posting is attempted, **Then** HTTP `400 UOM_QTY_NOT_REPRESENTABLE` prevents rounding to an invented quantity. Stock change `0.000`, committed `0.000 KWD` for the refused operation.

**FR-034 — Recipe ingredient allocation**

Recipe consumption MUST apply existing yield, waste and unit-conversion rules once before allocating the resulting physical quantity to eligible ingredient batches.

**Acceptance criteria**

- **AC-FR-034.1** **Given** a recipe yielding four portions uses `1,000 g` flour, **When** two portions sell for `6.000 KWD`, **Then** HTTP `200` — `0.500 kg` is allocated and ingredient cost is `0.600 KWD`.
- **AC-FR-034.2** **Given** two eligible `2.5000 g` contributions share the same permitted station 6.1 posting boundary, **When** consumed from an item costing `4.000 KWD/kg`, **Then** HTTP `200` — exactly `0.005 kg` is allocated at `0.020 KWD`.
- **AC-FR-034.3** **Given** those contributions belong to separate physical postings, **When** separately submitted, **Then** each returns HTTP `400 UOM_QTY_NOT_REPRESENTABLE`. Stock change `0.000`, committed `0.000 KWD` for the refused operation.

**FR-035 — Ordinary and split restaurant settlement**

Ordinary and final split settlement MUST check effective order consumption under the restaurant order lock. A table invoice void and reopen, split replacement, payment cancellation or commercial refund alone never restores ingredients. Only explicit linked physical compensation of an original recipe deduction can restore its shares. There is no such standalone user action in this baseline. Apply the [order lifecycle](plan.md#recipe-lifecycle) independently of product returns.

**Acceptance criteria**

- **AC-FR-035.1** **Given** `2.000 kg` available and four portions consume `1.000 kg` worth `1.200 KWD`, **When** an `8.000 KWD` bill is settled in one payment, **Then** HTTP `200` — exactly `1.000 kg` is consumed, leaving `1.000 kg`.
- **AC-FR-035.2** **Given** the same bill settles through two `4.000 KWD` shares, **When** both complete, **Then** HTTP `200` — total ingredient consumption remains `1.000 kg` and total allocated cost remains `1.200 KWD`.
- **AC-FR-035.3** **Given** flour demand `0.500 kg` with only `0.250 kg` expired and a separate `0.250 kg` quarantined, **When** settlement requires both, **Then** HTTP `409 BATCH_NO_ELIGIBLE_STOCK` prevents partial settlement. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-035.4** **Given** two order ingredient deductions totalling `1.000 kg`, **When** the posting helper receives proven, authorised full compensation in isolation, **Then** restore the original shares once, with any corresponding `8.000 KWD` document reversal owned separately by its document. Replay adds nothing. A fresh valid settlement after full physical reversal deducts `1.000 kg` exactly once. No new reversal transition or permission.
- **AC-FR-035.5** **Given** AC-FR-035.1, **When** the ordinary invoice is voided, reopened and reissued or an eligible split share replaced, **Then** the effective deduction stays 1.000 kg at 1.200 KWD, including after replay. No ingredient restoration from a financial transition alone.

**FR-036 — Serial-number compatibility**

Every on-hand serial of a dual-tracked item MUST own exactly one compatible same-key position. Match on-hand counts including reserved serials to position quantities, forbid fractional or deficit serials and preserve off-hand lineage. A shipment's destination warehouse field alone never makes that serial on hand. Apply these rules to S01–S03 below, even outside checkout.

**Acceptance criteria**

- **AC-FR-036.1** **Given** one carton contains `12.000` devices worth `120.000 KWD`, six in L1 and six in L2, **When** it is sold, **Then** HTTP `200` — all twelve serial numbers and their respective batch allocations are recorded once.
- **AC-FR-036.2** **Given** eleven serials are supplied, **When** the carton is sold, **Then** HTTP `400 UOM_SERIAL_COUNT_MISMATCH` preserves all twelve devices. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-036.3** **Given** a serial belongs to L2, **When** the request assigns it to L1, **Then** HTTP `400 BATCH_SERIAL_MISMATCH` commits nothing. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-036.4** **Given** a serialised transfer loses one device without naming the missing serial, **When** receipt is attempted, **Then** HTTP `400 SERIAL_SHORTFALL_NAMES_REQUIRED` preserves the shipment state. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-036.5** **Given** two tracked on-hand devices and two matching position units, **When** S01 adds an independent serial or S02 moves one, marks it lost or restores it directly, **Then** `400 BATCH_SERIAL_MISMATCH` leaves both intact. A prepared sale and return restore original ownership. Ship both and lose one by name to leave exactly one at destination. Refuse ambiguous activation and verify metadata-only edits leave quantities unchanged.

#### H. Expiry warnings and status

**FR-037 — Expiry warning calculation**

The system MUST provide an in-app warning window of seven calendar days by default, including today and the seventh day.

Expiry eligibility MUST use the tenant's configured local date. It MUST remain correct without relying on an overnight status-update job.

**Acceptance criteria**

- **AC-FR-037.1** **Given** today is `2026-12-19`, **When** expiry dates are `2026-12-18`, `2026-12-19`, `2026-12-26` and `2026-12-27`, **Then** their classifications are expired, expires today, approaching expiry and outside the warning window respectively. Additional financial effect `0.000 KWD`.
- **AC-FR-037.2** **Given** tenant time is `2026-12-20 00:01` while UTC remains `2026-12-19`, **When** eligibility is checked, **Then** a batch dated `2026-12-19` is expired. Additional financial effect `0.000 KWD`.
- **AC-FR-037.3** **Given** L1 holds `10.000` pieces worth `2.500 KWD`, **When** its date crosses into expiry, **Then** eligibility changes without modifying physical quantity or posting a voucher.

**FR-038 — Expiry views and alert accuracy**

The dashboard, item expiry filters, temperature-zone views and batch inventory MUST use batch expiry for tracked items. Existing item-level expiry remains available for untracked items.

Alerts MUST show item, batch number, warehouse, expiry date, remaining days, current base quantity and effective status. Omit costs from the alert projection per FR-048.

**Acceptance criteria**

- **AC-FR-038.1** **Given** L1 expires in three days while `items.expiryDate` is `2027-06-01`, **When** the seven-day warning list opens, **Then** HTTP `200` — L1 appears once with `10.000` pieces. Additional financial effect `0.000 KWD`.
- **AC-FR-038.2** **Given** the same item has two approaching batches containing `10.000` and `4.000`, **When** the batch alert view opens, **Then** HTTP `200` — both positions appear and the relevant quantity totals `14.000`. Additional financial effect `0.000 KWD`.
- **AC-FR-038.3** **Given** L1 is depleted through a valid `3.500 KWD` sale, **When** subscribed views refresh, **Then** HTTP `200` — L1 disappears from actionable warnings.
- **AC-FR-038.4** **Given** a positive quarantined batch approaches expiry, **When** the manager reviews warnings, **Then** HTTP `200` — it remains visible with its quarantine status. Additional financial effect `0.000 KWD`.
- **AC-FR-038.5** **Given** an unknown position contains `6.000`, **When** expiry warnings are opened, **Then** HTTP `200` — it appears separately as unknown and sellable last and has no invented remaining-day value. Additional financial effect `0.000 KWD`.

#### I. Existing data and activation

**FR-039 — Authoritative cutover balance**

The station MUST use the physical warehouse balance established under station 6.2 as its cutover authority.

Existing valid batch evidence may account for part or all of that balance. No existing stock or historical movement may be silently rewritten.

**Acceptance criteria**

- **AC-FR-039.1** **Given** `24.000` physical pieces worth `6.000 KWD` and no existing batch evidence, **When** cutover completes, **Then** unknown contains `24.000`, warehouse stock remains `24.000`, and no second opening movement is created.
- **AC-FR-039.2** **Given** verified L1 `10.000` and L2 `8.000`, **When** cutover completes against `24.000`, **Then** unknown contains exactly `6.000`. Additional financial effect `0.000 KWD`.
- **AC-FR-039.3** **Given** physical stock is `0.000` with no batch evidence, **When** cutover completes, **Then** there is no positive unknown quantity and no financial effect. Additional financial effect `0.000 KWD`.

**FR-040 — Unknown batch controls**

Only cutover, activation, eligible historical returns and restoration of proven unknown effects may originate unknown stock. The server MUST consume available legacy unknown after all eligible known quantities, indefinitely. No deadline, identification requirement, special permission or acknowledgement applies. Other independent controls still apply.

Whenever any allocation draws from unknown, show a visible non-blocking cashier warning “unknown batch” (localised in Arabic) on the affected line in preview and confirmed result. Refresh from actual allocations, including offline sync, holds, splits and ingredients. Keep the unknown quantity in history. Never show this warning merely because unused unknown stock exists. Ordinary receipts cannot create or replenish unknown. Even a permitted manual sale cannot nominate a system position.

**Acceptance criteria**

- **AC-FR-040.1** **Given** only unknown `24.000` still present ten years after activation, **When** an ordinary cashier sells `4.000` for `1.400 KWD`, **Then** HTTP `200` — unknown and A become `20.000` and the cashier sees “unknown batch” without a confirmation step.
- **AC-FR-040.2** **Given** L3 `4.000` eligible and unknown `20.000`, **When** four pieces sell for `1.400 KWD`, **Then** HTTP `200` — L3 reaches `0.000`, unknown stays `20.000`, A closes at `20.000`, and no unknown warning appears.
- **AC-FR-040.3** **Given** expired L1 `10.000`, eligible L2 `8.000` and unknown `6.000`, **When** ten pieces sell for `3.500 KWD`, **Then** HTTP `200` — L2 supplies eight before unknown supplies two, A retains `14.000` including unchanged L1, history shows both allocations and the cashier sees “unknown batch”.
- **AC-FR-040.4** **Given** an override grant and available L1, **When** the cashier nominates unknown, **Then** HTTP `400 BATCH_RESERVED_IDENTITY` preserves both positions. Automatic checkout remains available. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-040.5** **Given** a new `6.000 KWD` purchase, **When** the receiver attempts to assign it directly to unknown, **Then** HTTP `400 BATCH_RESERVED_IDENTITY` commits nothing.

**FR-041 — Ambiguous historical evidence**

Legacy records with missing locations, conflicting identities, unsupported quantities or quantities exceeding authoritative stock MUST remain visible for controlled review.

The system MUST NOT guess their warehouse, silently discard them or inflate physical stock.

**Acceptance criteria**

- **AC-FR-041.1** **Given** physical stock `24.000` and existing claimed batches totalling `30.000`, **When** activation is evaluated, **Then** it records a `6.000` discrepancy equivalent to `1.500 KWD` and prevents normal tracked posting for that unresolved key with HTTP `409 BATCH_BACKFILL_CONFLICT`.
- **AC-FR-041.2** **Given** a legacy batch contains `5.000` with no warehouse, **When** cutover runs, **Then** the record remains identifiable as unresolved and neither A nor B receives an inferred `5.000`. Additional financial effect `0.000 KWD`.
- **AC-FR-041.3** **Given** corrected, verified claims for `18.000` of `24.000`, **When** activation resumes, **Then** HTTP `200` — the remaining `6.000` enter unknown without changing physical stock. Additional financial effect `0.000 KWD`.
- **AC-FR-041.4** **Given** independently mismatched item, warehouse, supplier and receipt parents plus duplicate canonical identities and null locations, **When** upgrading twice, **Then** classify before validation, retain claims once without cross-tenant projection or quantity inflation, reject new invalid operational parents with SQLSTATE `23503` and prove full rollback on injected failure.

**FR-042 — Existing negative stock**

Historical negative physical stock MUST remain negative and independently identifiable.

**Acceptance criteria**

- **AC-FR-042.1** **Given** existing physical stock `-3.000`, **When** cutover completes, **Then** the deficit position is `-3.000`, warehouse stock remains `-3.000`, and `0.000 KWD` of new financial effects occur.
- **AC-FR-042.2** **Given** incoming stock of `1.000` worth `0.250 KWD`, **When** received, **Then** HTTP `200` — the deficit becomes `-2.000` and the warehouse movement records `balance_after = -2.000`.
- **AC-FR-042.3** **Given** a deficit position, **When** it appears in alerts or selection lists, **Then** HTTP `200` — it offers no positive sale quantity and no expiry date. Additional financial effect `0.000 KWD`.

**FR-043 — Repeatable migration and activation**

Backfill MUST be idempotent, tenant-isolated and exclusive across old and new writers, including keys that do not yet exist. Enforce [cutover and transition checks](plan.md#cutover-and-outstanding-documents) at migration and runtime. Preserve unresolved evidence before validating operational constraints. At transaction end every new tracked physical effect MUST have exact same-key movement allocations and reconciled positions even if the application omitted the shared helper.

**Acceptance criteria**

- **AC-FR-043.1** **Given** T1 holds `24.000` and T2 holds `48.000` of the same item description, **When** migration runs twice, **Then** their positions remain `24.000` and `48.000` respectively, without duplicated evidence or financial changes. Additional financial effect `0.000 KWD`.
- **AC-FR-043.2** **Given** a failure during backfill, **When** the migration transaction rolls back, **Then** existing quantities, historical records and station 6.2 openings remain unchanged. Additional financial effect `0.000 KWD`.
- **AC-FR-043.3** **Given** an untracked balance `24.000` and a dated `2.000` receipt worth `0.500 KWD` overlapping activation, **When** both succeed, **Then** A and summed positions equal `26.000` with exactly one receipt.
- **AC-FR-043.4** **Given** an old W06 waiting across cutover, **When** it attempts an update or first insert, **Then** no uncovered key commits. Direct stock or position mutation without evidence and a new tracked movement without children fail at commit. Inject failure after classification and verify rollback of the entire pending journal transaction including earlier pending migrations.
- **AC-FR-043.5** **Given** a proven shipment of two before activation, **When** received afterwards, **Then** destination gains two once (0.500 KWD equivalent). On a separate cancellation source regains two and destination stays zero. Verify both serial locations. Repeat without provenance, blocking both transitions pending proof. Exercise every [outstanding state](plan.md#cutover-and-outstanding-documents) at migration and runtime including approved transfers, open reservations, unposted receipts, pending invoices and stale counts.

The migration must follow Constitution IV. The PM assigns its number in merge order. Existing data changes require explicit disclosure in the eventual PR.

#### J. Financial integrity

**FR-044 — Commercial amounts and rounding**

Physical batch splitting MUST preserve station 6.1 line pricing, discounts, taxes and financial entitlement.

KWD amounts MUST retain three decimals and use half-up rounding at the applicable commercial line boundary.

**Acceptance criteria**

- **AC-FR-044.1** **Given** one line of `12.000` pieces at `0.350 KWD`, **When** it consumes two batches, **Then** HTTP `200` — the commercial amount remains `4.200 KWD`.
- **AC-FR-044.2** **Given** a weighed sale of `0.125 kg` at `1.004 KWD/kg`, **When** allocated across `0.050 kg` and `0.075 kg`, **Then** HTTP `200` — the final line total is `0.126 KWD` and physical deduction is exactly `0.125 kg`.
- **AC-FR-044.3** **Given** the authoritative total is `4.200 KWD`, **When** the client supplies `4.199 KWD`, **Then** HTTP `400 TOTAL_MISMATCH` applies outside the unit-specific contract, or HTTP `400 UOM_TOTAL_MISMATCH` where station 6.1 owns the refusal. No allocation is committed.

**FR-045 — Station 6.2 valuation rounding**

Only 6.2 implements stock rounding GL posting. Preserve FR-080–082 at the parent movement, once regardless of batch count. For nonzero differences require dedicated 5910 via `defaultStockRoundingDifferencesAccountId` and distinct eligible `defaultStockAccountId`. No fallback or number lookup. An unavailable required pair fails atomically with `409 STOCK_ROUNDING_ACCOUNT_UNAVAILABLE` even with valid 5900 and document auto-post off. Zero needs no pair. Use [the original-account compensation rule](plan.md#valuation-and-compensation).

**Acceptance criteria**

- **AC-FR-045.1** **Given** zero opening stock and one carton costing `10.000 KWD` for `24.000` pieces, **When** received into two batches of `10.000` and `14.000`, **Then** HTTP `200` — warehouse stock is `24.000`, displayed base cost is `0.417 KWD`, the original purchase remains `10.000 KWD`, and the station 6.2 movement posts one `0.008 KWD` rounding pair.
- **AC-FR-045.2** **Given** that receipt, **When** `1.000` and then `23.000` pieces are returned through eligible supplier returns, **Then** HTTP `201` — stock becomes `23.000` then `0.000` and the original difference reverses by `0.000 KWD` and `0.008 KWD` respectively under station 6.2's cumulative allocation rule.
- **AC-FR-045.3** **Given** the rounding account is unavailable for a required non-zero difference, **When** receiving is attempted, **Then** HTTP `409 STOCK_ROUNDING_ACCOUNT_UNAVAILABLE` leaves both batches and warehouse stock at `0.000`. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-045.4** **Given** valid 5900 but missing 5910 or null mapping, **When** posting AC-FR-045.1, **Then** refuse as in AC-FR-045.3 even with auto-post off. A 6.000 KWD receipt needs no pair. After a valid posting change current Inventory mapping and cost. Reverse 12 then 12 against the original accounts for 0.004 KWD each. Refuse unusable original accounts atomically. Test out-of-order release and exact final exhaustion per 025.
- **AC-FR-045.5** **Given** each [valuation fixture](quickstart.md#valuation-parity), **When** run with tracking off and on, **Then** compare exact commercial, basis, movement, supplier, tender and GL results including signs, accounts and row counts. Only batch evidence differs.

**FR-046 — Atomic financial and stock effects**

A batch-related failure MUST roll back the associated physical movement and all dependent commercial effects.

**Acceptance criteria**

- **AC-FR-046.1** **Given** an open shift and a `4.200 KWD` cash sale, **When** allocation succeeds with automatic posting enabled, **Then** HTTP `200` — stock decreases by `12.000`, cash increases by `4.200 KWD`, and the applicable sale posting occurs exactly once.
- **AC-FR-046.2** **Given** the same sale without an open shift, **When** cash settlement is attempted, **Then** HTTP `400 OPEN_SHIFT_REQUIRED` leaves stock at `24.000`. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-046.3** **Given** a required GL posting fails after allocation, **When** the transaction ends, **Then** HTTP `500 GL_POSTING_FAILED` preserves original stock, batches, cash and document state. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-046.4** **Given** automatic document posting is disabled, **When** the sale succeeds, **Then** HTTP `200` — A reaches `12.000`, cash rises `4.200 KWD` once and no automatic sale GL posting occurs. Required station 6.2 stock rounding remains independent.

#### K. Security, history and reporting

**FR-047 — Tenant isolation and scoped references**

All batch operations MUST use the authenticated tenant context, explicit tenant predicates and database-enforced tenant isolation. Every related identifier MUST be validated before use.

**Acceptance criteria**

- **AC-FR-047.1** **Given** T1 and T2 both contain L1, **When** T1 requests T2's batch by ID, **Then** HTTP `404 ROW_NOT_FOUND` reveals no T2 information. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-047.2** **Given** a T1 receipt references a T2 supplier or receipt, **When** submitted, **Then** HTTP `400 VALIDATION_FAILED` creates no allocation or financial effect. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-047.3** **Given** a T1 sale body supplies a T2 batch ID, **When** submitted, **Then** HTTP `400 BATCH_REFERENCE_INVALID` prevents the `0.350 KWD` sale and leaves both tenants unchanged.

**FR-048 — Permissions and branch scope**

Batch inventory and detailed batch history MUST require `manageInventory`. Batch configuration changes retain `manageItems`. Physical adjustments require the applicable inventory permission. Operational transactions retain their existing document permissions.

Apply the [operation and field matrix](contracts/batches.md#permissions-and-projections) before filters, counts, exports and replay. Scope current inventory by current warehouse and history by immutable branch at occurrence, including standalone events. Cashiers may receive only the batch information required for their authorised transaction. The separate `selectSaleBatch` permission enables a pick, never inventory history, costs or cross-branch access.

**Acceptance criteria**

- **AC-FR-048.1** **Given** an unauthenticated request, **When** batch inventory is requested, **Then** HTTP `401 UNAUTHORIZED` returns no data. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-048.2** **Given** a user lacks inventory permission, **When** the user requests detailed batch history, **Then** HTTP `403 FORBIDDEN` returns no quantities or costs. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-048.3** **Given** a BA-only employee explicitly selects BB, **When** the report is requested, **Then** HTTP `403 BRANCH_OUT_OF_SCOPE` applies. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-048.4** **Given** a BA-only employee requests an inaccessible BB batch by ID, **When** the detail is requested, **Then** HTTP `404 ROW_NOT_FOUND` reveals no BB evidence. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-048.5** **Given** a batch creation exceeds the applicable storage quota, **When** submitted, **Then** HTTP `402 STORAGE_LIMIT` prevents partial creation. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-048.6** **Given** report-only, inventory-only, cashier, picker alone, cashier plus picker and custom grants, **When** exercising every [projection](contracts/batches.md#permissions-and-projections), **Then** assert allowlisted fields, no cost derivatives, identical authorised counts and sums with hidden rows added, and 403 for missing grants. Repeat after revocation.

**FR-049 — History, filtering and export**

Authorised history MUST support filtering by item, batch, warehouse, effective status, expiry and source operation. Existing stock movement history and export MUST expose corresponding batch evidence without duplicating movement totals.

**Acceptance criteria**

- **AC-FR-049.1** **Given** one `4.200 KWD` sale movement allocated across two batches, **When** exported, **Then** HTTP `200` — its total physical effect remains `-12.000` and any independently authorised commercial total counts it once. The batch export adds no money fields.
- **AC-FR-049.2** **Given** a filtered report shows only L2, **When** the sale is inspected, **Then** HTTP `200` — the L2 allocation shows `-2.000` while the original movement retains `balance_after = 12.000`. Additional financial effect `0.000 KWD`.
- **AC-FR-049.3** **Given** an authorised purchase deletion, **When** the affected batch is searched, **Then** HTTP `200` — original receipt and compensation remain distinguishable with their durable references. Additional financial effect `0.000 KWD`.
- **AC-FR-049.4** **Given** activation, quarantine and reclassification in BA, **When** the warehouse moves to BB, **Then** BA-only sees those events through history but no current stock. BB-only sees current stock and subsequent events only. On a BA to BB transfer each reader sees only their own stamped leg, including searches, totals and export.

**FR-050 — Reconciliation and audit**

The existing inventory audit MUST independently compare batch sums, warehouse balances and station 6.2 movement history using the [ordered replay algorithm](data-model.md#replay-order) across every activation interval.

It MUST distinguish unknown stock, negative positions, missing allocations, duplicate effects, orphaned relationships and genuine quantity discrepancies.

**Acceptance criteria**

- **AC-FR-050.1** **Given** warehouse stock `24.000` and batch stock `23.999`, **When** audit runs, **Then** HTTP `200` — a `0.001` discrepancy is reported without tolerance. Additional financial effect `0.000 KWD`.
- **AC-FR-050.2** **Given** warehouse stock and batch stock both equal `24.000`, including `6.000` unknown, **When** audit runs, **Then** HTTP `200` — unknown stock is reported separately from quantity inconsistency. Additional financial effect `0.000 KWD`.
- **AC-FR-050.3** **Given** a valid reversal restores `24.000`, **When** audit runs, **Then** HTTP `200` — the original and compensating allocations produce no false duplicate finding. Additional financial effect `0.000 KWD`.
- **AC-FR-050.4** **Given** a branch-only actor requests company audit results, **When** the request is evaluated, **Then** HTTP `403 COMPANY_SCOPE_REQUIRED` applies for no selector or an accessible one. An inaccessible selector returns HTTP `403 BRANCH_OUT_OF_SCOPE` first. A company actor supplying a selector gets HTTP `400 VALIDATION_FAILED`. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-050.5** **Given** equal timestamps, **When** interleaving sale, identification, deficit sale, receipt, settlement, compensation and two further activation cycles (close at zero), **Then** replay reconstructs every position exactly. Include several events between consecutive movements and close/reopen at one position. Moving an event across a movement or dropping an ordinal produces a finding without repair.

**FR-051 — Protected deletion and lifecycle**

Ordinary application access MUST preserve historical batch evidence. Privileged tenant erasure MUST follow the existing isolated deletion workflow.

**Acceptance criteria**

- **AC-FR-051.1** **Given** a depleted batch previously supplied a `3.500 KWD` sale, **When** its item or warehouse is deleted through an ordinary operation, **Then** HTTP `409 RESOURCE_HAS_HISTORY` protects the evidence.
- **AC-FR-051.2** **Given** the application database role, **When** it attempts to update or delete immutable allocation history directly, **Then** SQLSTATE `42501` applies. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-051.3** **Given** the established privileged erasure test removes T1 with `24.000` pieces, **When** it completes, **Then** T2's `48.000` pieces worth `12.000 KWD` and all related history remain unchanged.

#### L. Concurrency and complete writer coverage

**FR-052 — Deterministic stock and batch locking**

Every operation affecting multiple stock or batch positions MUST acquire its complete required lock set in the documented order before physical posting.

**Acceptance criteria**

- **AC-FR-052.1** **Given** two concurrent sales each request `8.000` from L1 `10.000` with no alternative eligible stock, **When** both execute without negative authority, **Then** one sale returns HTTP `200` for `2.800 KWD`, the other returns HTTP `400 INSUFFICIENT_STOCK`, and L1 ends at `2.000`.
- **AC-FR-052.2** **Given** W and a second identical item each at `24.000`, **When** two sales in opposite item order each consume one per item, **Then** both return HTTP `200` without deadlock, leaving `22.000` each and `1.400 KWD` combined sales.
- **AC-FR-052.3** **Given** stock lock acquisition times out, **When** the operation ends, **Then** HTTP `503 STOCK_LOCK_TIMEOUT` preserves all original quantities and money. Stock change `0.000`, committed `0.000 KWD` for the refused operation.

**FR-053 — Concurrent first receipt and stale allocation**

The station MUST serialize first creation of a batch position and revalidate availability, status and expiry after acquiring the required locks.

**Acceptance criteria**

- **AC-FR-053.1** **Given** L3 does not exist, **When** concurrent compatible receipts of `4.000` and `6.000` worth `1.000 KWD` and `1.500 KWD` arrive, **Then** both return HTTP `200`, one operational L3 position contains `10.000`, both source receipts remain identifiable, and no quantity is lost.
- **AC-FR-053.2** **Given** a manager quarantines L1 before a competing sale acquires its posting locks, **When** that sale explicitly selects L1, **Then** HTTP `409 BATCH_QUARANTINED` applies. Stock change `0.000`, committed `0.000 KWD` for the refused operation.
- **AC-FR-053.3** **Given** a transaction encounters a deadlock or serialization failure after existing retry handling, **When** the request terminates, **Then** HTTP `409 STOCK_CONCURRENCY_CONFLICT` preserves atomicity. Stock change `0.000`, committed `0.000 KWD` for the refused operation.

**FR-054 — Complete physical writer coverage**

Every station 6.2 writer affecting tracked inventory MUST apply the batch contract at the physical posting boundary.

**Acceptance criteria**

- **AC-FR-054.1** **Given** each writer in the coverage matrix below, **When** its scenario is executed with tracking enabled, **Then** warehouse quantities, allocations, movement balances and stated financial outcomes agree. Assert each row's stock, KWD and HTTP result including W19 refusal and W20 isolated erasure.
- **AC-FR-054.2** **Given** the same writer with tracking disabled, **When** the same ordinary operation is completed, **Then** existing station 6.1 and 6.2 behaviour remains unchanged and no batch obligation is introduced. Match 6.2 stock, KWD and response baselines.
- **AC-FR-054.3** **Given** a newly discovered integration-head stock writer, **When** it would change a tracked quantity without allocation, **Then** delivery remains incomplete until the writer and its acceptance test are included. The static check fails even for a `0.001` bypass worth `0.000 KWD`.
- **AC-FR-054.4** **Given** the existing branch gates, **When** a writer moves to a helper or a route or table appears, **Then** fail until both branch inventories and the batch guard reflect its exact scoped disposition. Keep the unregistered-writer negative controls.

**FR-055 — Arabic-first responsive operation**

All affected batch, receiving, checkout, expiry and history interfaces MUST support Arabic RTL and English LTR, tenant date settings, Gregorian dates and Latin digits.

**Acceptance criteria**

- **AC-FR-055.1** **Given** displays of `390`, `820`, `1024` and `1440` px, **When** each affected interface is exercised in both directions, **Then** the user can identify L1, its expiry, `10.000` pieces and authorised `2.500 KWD` value without horizontal page scrolling.
- **AC-FR-055.2** **Given** a mobile table contains batch, warehouse, quantity, status and date columns, **When** viewed at `390` px, **Then** every column remains accessible within the table's own horizontal scroll area. Additional financial effect `0.000 KWD`.
- **AC-FR-055.3** **Given** a mobile or tablet screen below `1024` px, **When** receiving or selecting a batch, **Then** touch targets measure at least `44` px. Additional financial effect `0.000 KWD`.
- **AC-FR-055.4** **Given** HTTP `409 BATCH_EXPIRED` for L1 `1.000`, **When** displayed in either language, **Then** the translated explanation identifies the corrective action while preserving the stable machine-readable error code. Stock change `0.000`, committed `0.000 KWD` for the refused operation.

### Existing stock writer coverage

The following matrix extends station 6.2's writer inventory. Each row is a mandatory integration acceptance case for FR-054.

Paths beginning with `api/` are relative to `src/app/`. Paths beginning with `lib/` are relative to `src/`.

| ID | Existing writer | Batch acceptance case |
|---|---|---|
| W01 | `api/items/route.ts` | Create `24.000` opening pieces worth `6.000 KWD` with allocations `10.000 + 14.000`. One opening, no additional voucher |
| W02 | `api/warehouses/[id]/stock/route.ts` | Remove L1 `2.000` from `24.000`. Finish at `22.000`, equivalent change `-0.500 KWD` |
| W03 | `api/stock-adjustments/bulk/route.ts` | Correct L1 by `-2.000` and another item's lot by `+3.000`. Preserve per-item effects and existing bulk transaction boundaries |
| W04 | `api/stock-takes/[id]/complete/route.ts` | Count `23.000` against `24.000`. Record the identified `-1.000` batch variance worth `0.250 KWD` |
| W05 | `api/stock-transfers/[id]/route.ts` | Ship L1 `6.000`, receive `5.000` and record loss `1.000`. Preserve source and destination batch identity |
| W06 | `lib/sales/sale-finalisation.ts` | Sell `12.000` for `4.200 KWD` across two batches and return L1 `3.000` for `1.050 KWD` |
| W07 | `api/sales/[id]/route.ts` | Void a fresh `4.200 KWD` sale without a prior return. Restore the exact original allocation once |
| W08 | `lib/pos/split-issuance.ts`, `lib/pos/split-terminal.ts` | Consume `0.500 kg` flour worth `0.600 KWD` once across split payments |
| W09 | `api/layaways/[id]/complete/route.ts` | Complete `3.000` pieces worth `1.050 KWD`. Deduct only at completion |
| W10 | `api/sales-orders/[id]/route.ts` | Reserve and release `6.000` pieces worth `2.100 KWD`. No physical movement |
| W11 | `api/sales-orders/[id]/create-invoice/route.ts` | Fulfil the same reservation once. Physical stock becomes `18.000` |
| W12 | `api/purchase-orders/[id]/receive/route.ts` | Receive `12.000` pieces worth `3.000 KWD`. Preserve receipt-line allocations and respect `updateStock=false` |
| W13 | `api/purchase-orders/[id]/create-invoice/route.ts` | Invoice the received `12.000` for `3.000 KWD` without duplicating batch quantity |
| W14 | `api/purchase-receipts/[id]/route.ts` | Cancel a posted `12.000` receipt against its original lot. Unposted receipt cancellation changes no batch |
| W15 | `api/purchases/[id]/route.ts` | Submit, cancel and independently delete an eligible `6.000 KWD` purchase. Preserve receipt and reversal evidence |
| W16 | `api/purchases/[id]/return/route.ts` | Return L1 `4.000` worth `1.000 KWD` to the supplier |
| W17 | `api/work-orders/[id]/invoice/route.ts` | Invoice two tracked parts for `8.000 KWD`. Allocate and deduct exactly `2.000` |
| W18 | `api/work-orders/[id]/route.ts` | Cancel that work order. Restore the original two parts and reverse the applicable `8.000 KWD` effect once |
| W19 | `api/warehouses/[id]/route.ts` | Preserve a warehouse with historical batch movements. HTTP `409 RESOURCE_HAS_HISTORY` |
| W20 | `lib/billing/delete-tenant.ts`, `api/account/companies/route.ts` | Privileged isolated erasure removes only the selected tenant's batch relationships |
| S01 | `api/items/[id]/serial-numbers/route.ts` POST | Direct available-serial creation lacks a physical parent. Refuse it for dual tracking. Receive through an authorised stock writer instead. |
| S02 | `api/serial-numbers/[id]/route.ts` PUT | Preserve permitted metadata edits. Refuse independent warehouse, position, availability, loss, sale or return changes. |
| S03 | `lib/inventory/serial-numbers.ts` | Require prepared context for `allocateSerials`, `transferSerials` and movement evidence. Reservation alone binds ownership without a physical delta. |
| R01 | Held sales, draft work-order parts and stock-holding estimates (T033–T034) | Exercise creation, edit, expiry, release, conversion, cancellation and competing fulfilment. No physical posting for a commitment alone. |

The shared entry points `api/sales/route.ts` and `api/restaurant-orders/[id]/route.ts` MUST be exercised in addition to their underlying helpers.

The integration inventory MUST also cover `src/lib/branches/inserts.ts`, `src/lib/audit/stock-audit.ts`, `src/lib/reports/inventory.ts`, stock movement history, exports and item imports.

Direct import of batch quantities or movement history outside the authorised posting workflows remains prohibited with HTTP `400 IMPORT_ENTITY_NOT_SUPPORTED`.

### Stable refusal contract

Every new business refusal MUST expose a stable machine-readable `code`. Existing hierarchy responses retain their established `reason` field. Existing structured import responses retain their issue codes.

The following table is normative for this specification.

| HTTP | Stable code | Refusal condition |
|---:|---|---|
| 400 | `BATCH_REQUIRED` | A tracked physical operation lacks required batch allocations |
| 400 | `BATCH_NUMBER_INVALID` | Missing, blank or overlength batch number |
| 400 | `BATCH_DATE_INVALID` | Malformed civil date or expiry before manufacture |
| 400 | `BATCH_EXPIRY_REQUIRED` | Required expiry cannot be established |
| 400 | `BATCH_QUANTITY_MISMATCH` | Allocations do not equal the authorised base quantity |
| 400 | `BATCH_REFERENCE_INVALID` | Invalid, inaccessible, foreign or incompatible batch reference in a body |
| 400 | `BATCH_SOURCE_MISMATCH` | Batch does not belong to the required accessible source allocation |
| 400 | `BATCH_INSUFFICIENT_STOCK` | Explicitly selected batch cannot supply the requested quantity |
| 400 | `BATCH_RETURN_OVER_QUANTITY` | Return exceeds the remaining batch entitlement |
| 400 | `BATCH_RETURN_SELECTION_REQUIRED` | Multiple original allocations require identification |
| 400 | `BATCH_SERIAL_MISMATCH` | Serial and physical batch assignments disagree |
| 400 | `BATCH_STOCK_SOURCE_REQUIRED` | Direct batch creation attempts an unsupported physical increase |
| 400 | `BATCH_QUANTITY_READ_ONLY` | Direct attempt to overwrite a batch quantity |
| 400 | `BATCH_RESERVED_IDENTITY` | Client attempts to use a system-controlled identity |
| 400 | `BATCH_RECLASSIFICATION_INVALID` | Invalid reclassification across different stock keys |
| 409 | `BATCH_IDENTITY_CONFLICT` | Existing lot identity has incompatible metadata |
| 409 | `BATCH_TRACKING_IN_USE` | Tracking change would invalidate live inventory or reservations |
| 409 | `BATCH_EXPIRED` | Requested or required physical stock has expired |
| 409 | `BATCH_QUARANTINED` | Requested or required physical stock is quarantined |
| 409 | `BATCH_NO_ELIGIBLE_STOCK` | No eligible allocation exists and no more specific refusal applies |
| 409 | `BATCH_BALANCE_INCONSISTENT` | Current batch totals disagree with physical stock |
| 409 | `BATCH_BACKFILL_CONFLICT` | Historical evidence prevents safe activation |
| 409 | `BATCH_OFFLINE_CONFLICT` | Stale offline pick with insufficient remaining quantity. Preserve specific expiry, quarantine, permission and conversion refusals |

#### Inherited refusal contracts

| HTTP | Stable code | Refusal condition |
|---:|---|---|
| 401 | `UNAUTHORIZED` | Missing authenticated tenant session |
| 402 | `STORAGE_LIMIT` | Applicable storage quota exceeded |
| 403 | `FORBIDDEN` | Required operation permission missing |
| 403 | `BRANCH_OUT_OF_SCOPE` | Explicit branch selection outside scope |
| 403 | `COMPANY_SCOPE_REQUIRED` | Company-wide operation requested without company scope |
| 404 | `ROW_NOT_FOUND` | Missing or inaccessible requested document or batch |
| 404 | `WAREHOUSE_NOT_FOUND` | Missing or inaccessible requested warehouse |
| 404 | `ITEM_NOT_FOUND` | Missing or inaccessible requested item |
| 400 | `VALIDATION_FAILED` | Invalid related reference or unsupported request |
| 400 | `SERVICE_ITEM` | Physical stock operation targets a service |
| 400 | `STOCK_TRACKING_DISABLED` | Physical stock operation targets an untracked product |
| 400 | `WAREHOUSE_REQUIRED` | Physical posting lacks a warehouse |
| 400 | `INVALID_STOCK_QUANTITY` | Invalid movement quantity, sign or magnitude |
| 400 | `STOCK_QUANTITY_PRECISION` | Direct physical quantity exceeds supported precision |
| 400 | `STOCK_QUANTITY_OVERFLOW` | Physical quantity or balance exceeds its range |
| 400 | `INSUFFICIENT_STOCK` | Aggregate available quantity is insufficient without applicable authority |
| 400 | `STOCK_UNIT_CONVERSION_UNAVAILABLE` | No required stock conversion |
| 400 | `STOCK_LEDGER_FIELDS_READ_ONLY` | Client supplies server-controlled ledger fields |
| 400 | `STOCK_ALREADY_UPDATED` | An invoice attempts to repeat received stock |
| 400 | `SHORTFALL_REASON_REQUIRED` | Transfer loss lacks a reason |
| 400 | `SERIAL_SHORTFALL_NAMES_REQUIRED` | Missing serials are unidentified |
| 400 | `SERIAL_SHORTFALL_MISMATCH` | Named serials disagree with the loss |
| 400 | `SERIAL_MISMATCH` | Other invalid stock-level serial assignment |
| 403 | `UOM_PERMISSION_DENIED` | 018 denial on a protected unit-aware operation including a return preview |
| 400 | `UOM_REFERENCE_INVALID` | 018 invalid unit or source reference on those operations |
| 400 | `UOM_QTY_NOT_REPRESENTABLE` | Final converted physical quantity cannot be represented exactly |
| 400 | `UOM_QTY_NOT_DIVISIBLE` | Fractional result for an indivisible physical item |
| 400 | `UOM_QTY_OVERFLOW` | Converted quantity exceeds the supported range |
| 400 | `UOM_FACTOR_MISMATCH` | Supplied factor conflicts with authoritative conversion |
| 400 | `UOM_BASE_QTY_MISMATCH` | Supplied base quantity conflicts with server calculation |
| 400 | `UOM_SNAPSHOT_INVALID` | Required source conversion snapshot or v1 PO invoice key is missing, changed or unverifiable |
| 400 | `UOM_RECEIPT_OVER_QUANTITY` | Receipt exceeds remaining PO entitlement |
| 400 | `UOM_RECEIPT_MISMATCH` | Received, accepted and rejected quantities disagree |
| 400 | `UOM_INVOICE_OVER_QUANTITY` | Invoice exceeds the accepted uninvoiced quantity |
| 400 | `UOM_SUPPLIER_RETURN_OVER_QUANTITY` | Supplier return exceeds the original remaining entitlement |
| 400 | `RETURN_ITEM_OVER_QUANTITY` | Customer return exceeds the original line entitlement |
| 400 | `UOM_SERIAL_COUNT_MISMATCH` | Serial count differs from required base quantity |
| 400 | `TOTAL_MISMATCH` | Client amount differs from the applicable server total |
| 400 | `UOM_TOTAL_MISMATCH` | Unit-aware commercial total is incorrect |
| 400 | `REFUND_SPLIT_OVER_CAP` | Refund exceeds remaining tender entitlement |
| 400 | `OPEN_SHIFT_REQUIRED` | Cash requires an open shift |
| 409 | `SALE_HAS_ACTIVE_RETURN` | Original sale void while any return is active |
| 400 | `INVALID_DOCUMENT_STATE` | Existing document transition is prohibited |
| 400 | `IMPORT_ENTITY_NOT_SUPPORTED` | Unsupported direct inventory history import |
| 409 | `BRANCH_MISMATCH` | Warehouse and required branch stamps disagree |
| 409 | `IDEMPOTENCY_CONFLICT` | Generic operation identity has different contents after any more specific document checks |
| 409 | `CONFLICT` | Existing document version conflict |
| 400 | `PURCHASE_DELETE_INVALID_STATUS` | Ineligible purchase status |
| 400 | `PURCHASE_HAS_PAYMENTS` | Purchase has disqualifying payments |
| 409 | `STALE_STOCK_COUNT` | Stock count no longer represents its reference state |
| 409 | `PURCHASE_STOCK_REVERSAL_UNRESOLVED` | Original physical purchase effect cannot be established |
| 409 | `RESOURCE_HAS_HISTORY` | Protected historical evidence prevents deletion or conversion |
| 409 | `STOCK_LEDGER_INCONSISTENT` | Station 6.2 cannot establish a consistent posting |
| 409 | `STOCK_ROUNDING_ACCOUNT_UNAVAILABLE` | Required valuation rounding account is unavailable |
| 409 | `UOM_OFFLINE_CONVERSION_CONFLICT` | Captured offline conversion cannot be verified |
| 409 | `STOCK_CONCURRENCY_CONFLICT` | Unresolved deadlock or serialization failure |
| 503 | `PERMISSIONS_UNAVAILABLE` | Required permission resolution is unavailable |
| 503 | `STOCK_LOCK_TIMEOUT` | Required stock lock acquisition timed out |
| 500 | `STOCK_POSTING_FAILED` | Unexpected stock or allocation persistence failure |
| 500 | `GL_POSTING_FAILED` | Required accounting posting failed |

Other inherited document-specific refusal contracts remain in force.

#### Refusal precedence

Where multiple conditions apply, evaluate the following categories in order.

1. Authentication, operation permission and explicit branch scope.
2. Accessible document, item, warehouse and related reference validation.
3. Existing replay and document eligibility rules, then unit snapshots. Check a scoped v1 PO invoice key before document status. Its specific 6.1 error precedes the generic 6.2 posting conflict.
4. Quantity, monetary and allocation structure validation.
5. Authoritative ledger and batch reconciliation.
6. Explicit batch eligibility and remaining original allocation entitlement.
7. Automatic allocation availability and negative-stock authority.
8. Persistence and accounting completion.

For automatic allocation, use the relevant specific blocked-stock reason when excluded quantities explain the shortage. An ordinary aggregate shortage uses `INSUFFICIENT_STOCK`. A shortage involving multiple incompatible blocked classifications uses `BATCH_NO_ELIGIBLE_STOCK`. Classify an expired and quarantined position once as expired. If multiple distinct blocked classes contribute to unmet demand, use the mixed refusal. Re-evaluate automatic reservation shares under lock at fulfilment. Transfer shares stay bound to their shipment.

No refusal may disclose inaccessible tenant or branch information.

### Key Entities

#### 1. Item tracking configuration

The existing `items` record establishes whether physical stock, batches and serial numbers are tracked.

- `trackStock` controls physical inventory.
- `trackBatches` controls mandatory batch allocation.
- `trackSerialNumbers` controls individual serial identity.
- `shelfLifeDays` supplies a potential expiry suggestion.
- `expiryDate` retains its existing meaning for untracked items.

A tracked item's effective expiry information comes from its batch positions.

#### 2. Batch identity and warehouse position

The existing `item_batches` entity represents a lot position in a warehouse.

Required business information includes the following.

- Tenant and item.
- Physical batch number and supplier batch number.
- Warehouse.
- Manufacturing and expiry dates.
- Initial and current base quantities.
- Supplier and original receipt evidence where available.
- Operational status and effective expiry eligibility.
- Identification as a normal batch, unknown position or authorised deficit.
- Creation and update evidence.

Operational positions require a valid warehouse. Historical unassigned records remain distinguishable until resolved.

#### 3. Batch movement allocation

An immutable relationship between a station 6.2 physical movement and a batch position.

It records movement, source document and line, batch, signed physical effect, resulting batch quantity, original allocation where applicable, actor, timestamp and selection mode. Preserve manual picks and unknown use through replay, reversal and eligible document deletion.

One movement may contain multiple allocations. One allocation belongs to exactly one movement.

Example for a `4.200 KWD` sale.

| Movement | Warehouse balance before | Allocation | Batch balance after | Warehouse `balance_after` |
|---|---:|---|---:|---:|
| Sale S1, line 1 | `24.000` | L1 `-10.000` | `0.000` | `12.000` |
| Same movement | — | L2 `-2.000` | `12.000` | `12.000` |

The example represents one physical warehouse movement of `12.000` and two allocation records.

#### 4. Source allocation entitlement

The remaining physical quantity attributable to an original receipt, sale, transfer or compensation.

It supports partial returns, alternative-unit returns, cancellation, split bills and duplicate prevention.

A later receipt into the same batch does not increase the original sale's return entitlement.

#### 5. Batch reclassification evidence

A durable record of quantity moving between positions without changing the warehouse balance.

It retains the source position, destination position, quantity, actor, timestamp, reason and applicable count or identification reference.

#### 6. Unknown batch

A system-controlled position representing physical stock with no reliable lot identity.

It carries no fabricated expiry, supplier or manufacturing information. Positive available quantities sell after eligible known stock indefinitely with the cashier warning in FR-040.

#### 7. Unallocated deficit

A system-controlled signed position representing negative physical stock.

It carries no sellable quantity and no invented batch identity. Incoming physical stock and linked compensations reconcile it with durable evidence.

#### 8. Expiry warning

A calculated business view of positive batch quantities approaching or exceeding expiry.

Warnings derive from current operational positions, effective status, tenant-local date and the warning window.

They do not create physical movements or accounting transactions.

## Lock Order

Station 6.3 MUST extend `docs/pospay/LOCK_ORDER.md` and station 6.2's deterministic posting sequence.

The existing order remains authoritative.

| Order | Resource | Station 6.3 rule |
|---:|---|---|
| 1 | `pos_opening_entries` | Existing cash shift lock |
| 2 | POS branch-bills advisory locks | Ascending branch identifier |
| 3 | Salon service-deposit advisory lock | Existing tenant and appointment rule |
| 4 | `restaurant_orders`, `sales_orders` | Existing source order locks |
| 5 | `work_orders` | Existing work-order precedence |
| 6 | `sales` | Original invoice before return or compensation |
| 7 | `users` | Existing actor and staff ordering |
| 8 | `customers` | Existing customer ordering |
| 9 | `gift_cards` | Existing redemption and refund ordering |
| 10 | Document-number counter advisory locks | Existing per-series ordering |
| 10a | Namespace keys | Sorted tenant keys including missing item, unit and serial identities under 6.1 |
| 11a | `items` | Ascending item ID, strongest required mode first |
| 11b | `units_of_measure`, then `item_units` | Sorted vocabulary and mapping IDs |
| 11c | Stock keys, then `warehouse_stock` | All 6.2 advisory keys, then all existing rows by item and warehouse |
| 11c.1 | Independent batch rows only | Lock state by stock key, positions by item, warehouse, canonical number and ID, then independent batch evidence by table and ID. Recheck previously locked source lines without acquiring any source lock. |
| 11d | Serial rows | Existing serials, serial movements and cost history in 6.1 order |
| 12 | `tenant_usage` | Includes implicit `track_storage` effects |
| 13 | `fiscal_years`, then `chart_of_accounts` | Existing station 6.2 valuation and GL ordering |

Pre-discover sources and competing commitments. At 4 use 018 §6 order (holds, layaways, restaurant orders and split parts, sales orders, estimates, requisitions, supplier quotations, POs, receipts, vehicle imports, recipes), then transfer and count sources when applicable. At 5 lock work orders and parts. At 6 lock sales then purchases with originals and active commercial allocations. Lock headers before lines and IDs ascending within groups, strongest mode first. This includes source-line reservation shares and links. At 8 follow customers with suppliers and other scoped FK parents. Under 11c.1 revalidate the complete set, versions, expiry and ownership. On drift abort and rediscover from the start, never lock an earlier row late. Defer all missing-row inserts until the complete lock pass ends.

### Locking rules

1. Determine the complete set of affected items and warehouses before the first physical mutation.
2. Include all recipe ingredients, transfer legs, batch candidates, reservations and compensations in that set.
3. Establish protection for missing warehouse and batch keys in the same deterministic order as existing positions.
4. Lock eligible candidate positions in canonical lock order. Apply FEFO selection after the positions are protected.
5. Recheck quantity, expiry, quarantine, reservation ownership and document entitlement against the protected state.
6. Complete the required stock lock set before any tracked insertion or deletion that acquires `tenant_usage`.
7. Preserve the documented foreign-key lock ordering, including implicit locks acquired by inserts.
8. Acquire the existing fiscal-year and GL account locks only after stock protection is complete.
9. Publish committed changes only after a successful transaction.
10. Never obtain a later-required stock lock after taking the storage or accounting locks.

### Concurrency acceptance

| Race | Initial state and operations | Required outcome |
|---|---|---|
| Competing FEFO sales | L1 `10.000`, L2 `14.000`. Two sales of `8.000` for `2.800 KWD` each | Both succeed. L1 `0.000`, L2 `8.000`, warehouse `8.000`, sales `5.600 KWD` |
| Competing final stock | Only L1 `10.000`. Two ordinary sales of `8.000` | One succeeds, one returns `400 INSUFFICIENT_STOCK`, final stock `2.000` |
| Explicit competing selection | L1 `10.000`, L2 `14.000`. Two explicit L1 requests of `8.000` | One succeeds, one returns `400 BATCH_INSUFFICIENT_STOCK`. L2 remains `14.000` |
| Concurrent first receipt | Missing L3. Receipts `4.000` and `6.000` | One L3 position with `10.000` and `2.500 KWD` combined receipt value |
| Receipt versus sale | L1 `10.000`. Receive `6.000` and sell `8.000` | Final L1 `8.000`. Both operations remain traceable |
| Return versus void | Fresh `12.000` sale for `4.200 KWD`, L1 return of three versus full void | Return wins with 200, stock 15, refund 1.050 and void `409 SALE_HAS_ACTIVE_RETURN`. Void wins with 200, stock 24, reversal 4.200 and return HTTP 400 `Cannot process return against a voided sale` (existing body). A new repeat void is `400 INVALID_DOCUMENT_STATE` under 025, distinct from a helper replay. |
| Hold edit versus checkout | Edit a six-piece hold to eight versus resume | Edit first forces locked revalidation of eight. Checkout first removes the hold once and prevents a stale update from resurrecting it. |
| Reservation release versus fulfilment | Cancel a six-piece order versus full invoice | Either release once with no deduction, or deduct six once and release its claim once. No stale fulfilment after cancellation. |
| Dynamic commitment versus sale or transfer approval | Race a 24-piece commitment against seven of 30 | Only one claim succeeds. Recheck availability after waiting. No double reserve or late source locks. |
| Writer across cutover | Pause an incompatible writer before mutation on existing and absent keys | Drain or reject it. No unallocated movement or uncovered key survives commit. |
| Quarantine versus sale | Explicit L1 sale competes with quarantine | A valid serial order. A committed quarantine prevents later ordinary consumption |
| Opposite transfers | A and B transfer the same item simultaneously in opposite directions | Conserved combined quantity, correct branch stamps and no deadlock |
| Count versus sale and return | Balance returns to its original numeric value after intervening postings | `409 STALE_STOCK_COUNT` |
| Opposite item ordering | Two documents contain the same items in reverse input order | Canonical locking, correct combined balances and no deadlock |

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001** — Every accepted physical purchase of a batch-tracked item has complete batch allocation for 100% of its received base quantity.
- **SC-002** — Every accepted sale of a tracked item can identify the physical batches consumed or the explicitly authorised deficit involved.
- **SC-003** — Zero ordinary sales, order fulfilments or ingredient deductions consume expired or quarantined physical batches in the acceptance suite.
- **SC-004** — All automatic sales use eligible dated FEFO before unknown, with zero identification blocks or deadlines and a visible “unknown batch” warning on 100% of unknown draws. Every manual pick has permission and durable choice history.
- **SC-005** — After every accepted operation, the difference between operational batch quantities and warehouse physical quantity is exactly `0.000` base units.
- **SC-006** — Every positive dated batch within the seven-day warning window appears in the authorised warning results. Zero depleted batches appear as actionable expiry warnings.
- **SC-007** — Every accepted linked return or reversal restores or removes the correct original batch quantities without exceeding its remaining entitlement.
- **SC-008** — All supported purchase, sale, transfer and compensation examples retain their exact expected KWD amounts. Batch splitting introduces `0.000 KWD` additional commercial rounding error.
- **SC-009** — Existing warehouse stock quantities and financial balances remain unchanged by migration and repeated activation.
- **SC-010** — All twenty inherited cases plus S01–S03 and R01 pass with tracking enabled and disabled.
- **SC-011** — Concurrent operations produce no lost quantities, duplicate allocations or unauthorised negative balances.
- **SC-012** — No cross-tenant or unauthorised branch information appears in batch lists, detail, warnings, histories, audit findings or exports.
- **SC-013** — A receiving employee can record one carton split between two batches in under 60 seconds during the acceptance walkthrough.
- **SC-014** — An ordinary FEFO checkout requires no additional cashier selection when all requested quantity can be allocated automatically.
- **SC-015** — All affected interfaces complete the required workflows at four viewport sizes in both Arabic and English.

## Acceptance and Verification

### Database behaviour

Use PGlite tests for persistent behaviour, with at least two tenants in every tenant-data test group.

Required coverage includes the following.

- Compatible and conflicting receipt identities.
- Multiple batches on one purchase and one sale.
- Exact allocation and physical reconciliation.
- Expiry, quarantine and consumed status transitions.
- Mandatory warehouse and tenant references.
- Customer and supplier returns.
- Purchase cancellation and eligible deletion.
- Partial and full compensations.
- Unknown stock, negative stock and reclassification.
- Transfer receipt, shortfall and expiry in transit.
- Item, import and service-conversion restrictions.
- Repeated migration and activation.
- Application-role immutability and database-enforced tenant isolation.
- Existing branch coverage and service guard regression tests.

### Real PostgreSQL concurrency

Use `*.pg.test.ts` against local throwaway PostgreSQL only for genuine races that PGlite cannot reproduce.

The concurrency matrix must cover concurrent first receipt, competing allocation, quarantine versus checkout, return versus void, opposite transfer directions and opposite multi-item document ordering.

The tests must verify final batch quantities, warehouse balances, allocation counts, immutable movement history and applicable financial amounts.

### Financial verification

Verify the following independently.

1. `6.000 KWD` per carton of 24 remains exactly `6.000 KWD` across multiple receiving batches.
2. A `10.000 KWD` carton receives the single station 6.2 valuation difference of `0.008 KWD`.
3. A `7.800 KWD` carton sale permits a three-piece refund of `0.975 KWD`.
4. A `0.125 kg` sale at `1.004 KWD/kg` totals `0.126 KWD`.
5. Batch reclassification, expiry status changes, stock identification and migration introduce `0.000 KWD` additional commercial effects.
6. A failed allocation, stock posting or required GL posting leaves no partial document, cash or inventory change.
7. Run the complete tracked/untracked [valuation parity matrix](quickstart.md#valuation-parity) including SAR.

### UI verification

Exercise both Arabic RTL and English LTR at `390`, `820`, `1024` and `1440` px.

Verify receiving, automatic and explicit allocation, batch detail, expiry warnings, customer returns, supplier returns, transfers, stock counts and unknown-stock identification.

New and touched components follow the project ui-sdk and responsive-design requirements.

### Constitution Check

| Principle | Required compliance |
|---|---|
| I. Tenant Isolation | Tenant context, explicit predicates, scoped foreign references, RLS and two-tenant persistence tests |
| II. Money Correctness | Exact minor-unit arithmetic, station 6.1 conversion snapshots and station 6.2 valuation differences |
| III. Test-Backed Delivery | Persistent behaviour tests and real PostgreSQL only for genuine concurrency races |
| IV. Migration Discipline | PM-assigned numbering, journal ordering, transaction compatibility and repeatable backfill |
| V. Arabic-First, Responsive UI | Translation files, tenant-local dates, required viewports and touch targets |
| VI. Production and Secret Safety | No production changes or credentials required for acceptance |
| VII. Spec-Driven Delivery | Apply the heavy-tier delivery pipeline |

### Delivery gates

The eventual implementation must pass the repository's four gates.

```text
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

The heavy-tier review, independent reviewer-family requirement, migration coordination and existing CI requirements remain applicable.

## Assumptions

- Station 6.1 establishes the authoritative base-unit conversion and commercial snapshot contracts.
- Station 6.2 establishes the shared posting helper, immutable movements, running balances, negative-stock authority and valuation rounding.
- `warehouse_stock.current_stock` remains the authoritative physical quantity.
- Batch tracking is enabled per item and applies across its warehouses.
- Existing untracked products retain their current commercial and stock behaviour.
- A physical batch may span multiple warehouses through documented transfers.
- The existing supplier batch number remains available separately from the merchant's operational batch number.
- Batch numbers are compared using trimmed, case-insensitive identity within an item and warehouse.
- Seven calendar days is the initial warning window, consistent with the existing expiry dashboard and item filter.
- Expiry warnings are in-app inventory information. They do not require a scheduled outbound messaging service.
- A valid supplier date wins over the FR-004 calculation. Every new identified batch has a persisted expiry.
- Existing document permissions remain authoritative. `selectSaleBatch` is additional for explicit sale selection.
- Verify the integrated lock sites and deficit accounting against 6.1 and 6.2 before implementation.

## Open questions for owner

None. Q1–Q3 stand. The order reversal case exercises existing posting semantics only.

## Out of Scope

- **Station 6.4 — Waste.** New waste deduction workflows, disposal approvals, expiry write-offs, destruction records and automatic financial loss posting. Existing recipe waste calculations and the current waste log continue under station 6.1.
- **Station 6.5 — FIFO costing.** Cost layers, FIFO valuation, lot-cost profit calculation, historical cost reconstruction and weighted-average costing redesign.
- Batch-specific commercial conversion factors or alternate packaging rules beyond station 6.1.
- New negative-stock permissions or expansion of existing register authority.
- Redesign of the serial-number lifecycle.
- Manufacturing production orders, production-lot genealogy and supplier recall campaign management.
- Automatic discounts or price reductions for approaching expiry.
- Automatic disposal, transfer or sale of expired inventory.
- Email, SMS, WhatsApp or external push notification delivery.
- New barcode standards, including GS1 batch and expiry parsing.
- A separate physical stock ledger or parallel financial inventory ledger.
- Guessing historical batch allocations from unrelated invoices or item-level expiry.
- Broad replacement of unrelated interface components.
- Deployment, production data cleanup or production migration execution.
