# Feature Specification: Station 6.3 — Batches and expiry tracking

**Feature Branch**: `026-batches-expiry`  
**Feature Directory**: `specs/026-batches-expiry`  
**Spec Number**: 026  
**Created**: 2026-12-19  
**Status**: Draft — three owner decisions pending  
**Station**: 6.3 — Inventory  
**Tier**: Heavy  
**Repository**: `POSPAY_NEW`  
**Repository baseline**: `a72454c7cc21295443513bc196684ab9b48936bb`  
**Input**: Purchases and sales must actually use item batches, retain expiry dates, and alert users before stock expires.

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

| Station | Specification | Reference reviewed |
|---|---|---|
| 6.1 | `specs/018-units-of-measure/spec.md` | `pospay/inv/6.1-uom-spec` at `51fc437c3078e8750fc9409739e5cecf36cfe59b` |
| 6.2 | `specs/025-stock-ledger/spec.md` | `pospay/inv/6.2-ledger-spec` at `f4b5cf0560640849ce71cccf063b2d61bc187d65` |

Both dependency specifications were reviewed directly from their branches. Their implementation and merge status must be verified at integration.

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

The recommended options in Owner questions are the provisional acceptance baseline. They remain subject to owner approval.

Each independent scenario starts with fresh fixtures.

Every refusal preserves stock, batch positions, reservations, movements, document status, payments, supplier balances, cash and GL entries unless an existing operation explicitly supports independent per-line outcomes.

All monetary examples use exact KWD minor-unit arithmetic. Quantities are expressed in base units to three decimal places.

### User Story 1 — Receive purchases into identifiable batches (Priority: P1)

As a receiving employee, I want to record the actual batches delivered by a supplier so that warehouse quantities and expiry information remain accurate.

**Why this priority**  
Every later sale, transfer, expiry alert and return depends on reliable receiving evidence.

**Independent Test**  
Receive one carton into two batches and verify warehouse stock, purchase value, batch history and the running stock balance without making a sale.

**Acceptance Scenarios**

1. **Given** zero stock and a purchase of one carton worth `6.000 KWD`, **When** the receiver records `10.000` pieces in L1 and `14.000` in L2, **Then** the purchase posts once, warehouse stock becomes `24.000`, the movement has `balance_after = 24.000`, and the supplier obligation is `6.000 KWD`.
2. **Given** the same purchase, **When** allocations total `23.000`, **Then** HTTP `400 BATCH_QUANTITY_MISMATCH` leaves stock at `0.000` and commits `0.000 KWD`.
3. **Given** an accepted receipt of `24.000` pieces, **When** its purchase invoice is generated, **Then** L1 remains `10.000`, L2 remains `14.000`, stock remains `24.000`, and the purchase is invoiced once for `6.000 KWD`.
4. **Given** a batch-tracked purchase worth `6.000 KWD`, **When** the user attempts physical receipt without batch information, **Then** HTTP `400 BATCH_REQUIRED` leaves stock and financial balances unchanged.

---

### User Story 2 — Sell eligible stock using FEFO (Priority: P1)

As a cashier, I want the system to select eligible batches automatically and record what was sold so that I can complete checkout without selling expired stock.

**Why this priority**  
This is the core operational control that makes batch tracking effective at the point of sale.

**Independent Test**  
Seed two dated batches and sell quantities crossing their boundary.

**Acceptance Scenarios**

1. **Given** L1 `10.000` and L2 `14.000`, **When** the cashier sells `6.000` pieces for `2.100 KWD`, **Then** L1 becomes `4.000`, L2 remains `14.000`, and warehouse stock becomes `18.000`.
2. **Given** the original `24.000` pieces, **When** the cashier sells `12.000` pieces for `4.200 KWD`, **Then** the sale consumes L1 `10.000` and L2 `2.000`, records both allocations, and leaves `12.000` in L2 with `balance_after = 12.000`.
3. **Given** L1 has expired and L2 contains `14.000` eligible pieces, **When** the cashier sells `12.000` for `4.200 KWD`, **Then** L1 remains `10.000`, L2 becomes `2.000`, and physical warehouse stock becomes `12.000`.
4. **Given** the same expired L1, **When** the cashier explicitly requests L1 for a `0.350 KWD` sale, **Then** HTTP `409 BATCH_EXPIRED` leaves all `24.000` pieces unchanged.

---

### User Story 3 — Receive expiry warnings before stock becomes unusable (Priority: P1)

As an inventory manager, I want to see which batches approach expiry so that I can act while the stock remains usable.

**Why this priority**  
Expiry alerts are a primary business outcome of this station.

**Independent Test**  
Seed dated batches around the seven-day boundary and inspect the dashboard, inventory list and batch detail.

**Acceptance Scenarios**

1. **Given** the local date is `2026-12-19`, **When** the manager opens expiry alerts, **Then** L1 appears with three days remaining, `10.000` pieces and an illustrative purchase value of `2.500 KWD`. L2 is outside the warning window.
2. **Given** a batch containing `4.000` pieces worth `1.000 KWD` expires on `2026-12-26`, **When** the manager opens the seven-day warning list, **Then** the batch appears at the inclusive boundary.
3. **Given** a batch containing `4.000` pieces expires on `2026-12-27`, **When** the same list opens, **Then** the batch is absent until the local date reaches `2026-12-20`.
4. **Given** a batch expires on `2026-12-19`, **When** the tenant's local date becomes `2026-12-20`, **Then** its remaining quantity appears as expired, becomes unavailable for ordinary sale, and generates `0.000 KWD` of automatic financial changes.

---

### User Story 4 — Return or reverse goods against the original batches (Priority: P1)

As a cashier or purchasing employee, I want returns and reversals to follow the original physical allocation so that the operation restores or removes the correct stock.

**Why this priority**  
A return assigned to an unrelated batch breaks traceability and can make expired stock sellable.

**Independent Test**  
Seed a completed sale containing two allocations. Perform a partial customer return, a full void on an independent fixture and a supplier return.

**Acceptance Scenarios**

1. **Given** a `4.200 KWD` sale consumed L1 `10.000` and L2 `2.000`, **When** the customer returns `3.000` identifiable L1 pieces, **Then** L1 increases to `3.000`, L2 remains `12.000`, warehouse stock becomes `15.000`, and the refund is `1.050 KWD`.
2. **Given** the same sale and no prior return, **When** an authorised user voids it, **Then** L1 becomes `10.000`, L2 becomes `14.000`, warehouse stock returns to `24.000`, and the original `4.200 KWD` financial effect is reversed once.
3. **Given** L1 supplied only `10.000` pieces of that sale, **When** a return claims `11.000` from L1, **Then** HTTP `400 BATCH_RETURN_OVER_QUANTITY` leaves stock at `12.000` and refunds `0.000 KWD`.
4. **Given** a customer returns `2.000` pieces from an original batch that has since expired, **When** the return is accepted, **Then** the original batch receives `2.000`, the customer receives `0.700 KWD`, and those pieces remain unavailable for ordinary sale.

---

### User Story 5 — Preserve batches through warehouse transfers and stock counts (Priority: P1)

As a warehouse manager, I want transfers and physical counts to preserve batch identity so that every location can explain its actual stock.

**Why this priority**  
A single stock writer that ignores batches can invalidate the inventory of an entire warehouse.

**Independent Test**  
Transfer six pieces, receive five, record one lost piece and complete a separate batch-level count.

**Acceptance Scenarios**

1. **Given** warehouse A contains L1 `10.000` and L2 `14.000`, **When** a transfer of L1 `6.000` is approved, **Then** A retains physical stock `24.000`, reserves `6.000`, and posts `0.000 KWD` of new financial effects.
2. **Given** that approval, **When** shipment occurs, **Then** A contains L1 `4.000` and L2 `14.000`, A's running balance becomes `18.000`, and `6.000` pieces worth `1.500 KWD` are in transit.
3. **Given** the shipment, **When** B receives five pieces and documents one lost piece, **Then** B records L1 `+6.000` followed by `-1.000`, running balances `6.000` and `5.000`, and a loss equivalent to `0.250 KWD`.
4. **Given** L1 is recorded as `10.000` and L2 as `14.000`, **When** an approved count records L1 `9.000` and L2 `14.000`, **Then** L1 becomes `9.000`, warehouse stock becomes `23.000`, and the signed adjustment is `-1.000`, equivalent to `0.250 KWD`.

---

### User Story 6 — Preserve existing stock when batch tracking starts (Priority: P1)

As an existing merchant, I want to activate batch tracking without losing stock or inventing historical batch information.

**Why this priority**  
Existing merchants may already have warehouse balances and independently created batch records.

**Independent Test**  
Apply the cutover to positive, zero and negative balances. Repeat it and compare all quantities, history and financial amounts.

**Acceptance Scenarios**

1. **Given** an existing tracked item has `24.000` pieces worth `6.000 KWD` and no trustworthy batch evidence, **When** cutover finishes, **Then** an unknown batch contains `24.000`, warehouse stock remains `24.000`, and no new physical movement or accounting voucher is created.
2. **Given** `24.000` physical pieces and verified existing batches totalling `18.000`, **When** cutover finishes, **Then** the verified positions retain `18.000` and the unknown batch contains `6.000`.
3. **Given** the resulting unknown balance is `6.000`, **When** an authorised employee identifies `4.000` pieces as L3, **Then** L3 contains `4.000`, unknown contains `2.000`, warehouse stock remains `24.000`, and `0.000 KWD` is posted.
4. **Given** a completed cutover, **When** it is repeated, **Then** no duplicate opening, unknown position, allocation or financial change occurs.

---

### User Story 7 — Consume recipe ingredients from eligible batches (Priority: P1)

As a restaurant operator, I want ingredient deductions to respect batches and expiry during ordinary and split settlement.

**Why this priority**  
Restaurant ingredient deduction is a physical stock writer and must follow the same controls as retail checkout.

**Independent Test**  
Settle an order consuming flour from two batches, then repeat with split payments.

**Acceptance Scenarios**

1. **Given** flour batch F1 contains `0.300 kg` and F2 contains `1.700 kg`, **When** two portions require `250 g` each and sell for `6.000 KWD`, **Then** the operation consumes F1 `0.300 kg` and F2 `0.200 kg`, leaves `1.500 kg`, and records ingredient cost `0.600 KWD`.
2. **Given** the same order is paid in two shares of `3.000 KWD`, **When** both shares settle, **Then** combined ingredient consumption remains `0.500 kg` and ingredient cost remains `0.600 KWD`.
3. **Given** the only flour available is expired, **When** the order requires `0.500 kg`, **Then** HTTP `409 BATCH_EXPIRED` leaves ingredient stock and the attempted settlement unchanged.

---

### User Story 8 — Investigate batch history and discrepancies (Priority: P2)

As an inventory auditor, I want to follow an individual batch from receipt through sale, transfer and return so that I can investigate discrepancies.

**Why this priority**  
Operational traceability enables investigation without manually reconstructing physical stock from invoices.

**Independent Test**  
Seed a receipt, sale, transfer and return, then inspect history, export and reconciliation.

**Acceptance Scenarios**

1. **Given** L1 received `10.000`, sold `6.000`, transferred `2.000` and received a customer return of `1.000`, **When** the auditor opens its history in A, **Then** the remaining quantity is `3.000`, illustrative value is `0.750 KWD`, and all four operations are identifiable.
2. **Given** warehouse stock is `24.000` and batch quantities total `23.999`, **When** reconciliation runs, **Then** it reports a `0.001` shortage and changes neither stock nor financial balances.
3. **Given** another tenant has the same batch number and `100.000` pieces worth `25.000 KWD`, **When** T1 searches or exports its history, **Then** no quantity, amount, identifier or aggregate from T2 appears.

### Edge Cases

| Situation | Required behaviour |
|---|---|
| Earlier expiry received later | FEFO selects the earlier expiry regardless of receipt sequence |
| Equal expiry dates | Select by earliest receipt time, then stable batch identifier |
| Explicit batch selection | Validate eligibility, warehouse, item, available quantity and applicable permissions |
| Batch expires today | Eligible through the tenant's local expiry date under the proposed policy |
| Batch expired yesterday | Excluded from normal sales, fulfilment and ingredient consumption |
| Missing expiry | Apply Q2. Never manufacture a date from the current system clock |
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

- **Given** a product with stock tracking enabled and `0.000` stock, **When** batch tracking is enabled, **Then** the setting is saved with no stock movement and `0.000 KWD` financial effect.
- **Given** a service priced at `10.000 KWD`, **When** batch creation is attempted, **Then** HTTP `400 SERVICE_ITEM` creates no batch.
- **Given** a product with stock tracking disabled, **When** physical batch tracking is requested, **Then** HTTP `400 STOCK_TRACKING_DISABLED` leaves the product unchanged.

**FR-002 — Warehouse-specific identity**

Every operational batch position MUST belong to one tenant, item and warehouse. Compatible positions for the same physical lot may exist in multiple warehouses through documented receipts or transfers.

Batch numbers MUST be trimmed, non-empty and limited to 100 characters. A canonical case-insensitive comparison MUST prevent accidental duplicate identities for the same item and warehouse.

**Acceptance criteria**

- **Given** L1 contains `10.000` pieces in A, **When** another `2.000` pieces worth `0.500 KWD` arrive under ` l1 ` with matching identity, **Then** the same position reaches `12.000` and preserves both receipt references.
- **Given** L1 exists in A, **When** B receives L1 `4.000` through a valid transfer, **Then** B has a separate position linked to the same lot.
- **Given** an empty or overlength number, **When** a receipt is submitted, **Then** HTTP `400 BATCH_NUMBER_INVALID` commits no quantity or amount.

**FR-003 — Batch identity conflicts**

The system MUST refuse incompatible lot metadata for an existing batch identity. An unrelated receipt cannot silently change an earlier batch's expiry or provenance.

**Acceptance criteria**

- **Given** L1 expires on `2026-12-22`, **When** a `2.000`-piece receipt worth `0.500 KWD` identifies L1 with expiry `2027-03-01`, **Then** HTTP `409 BATCH_IDENTITY_CONFLICT` leaves L1 at `10.000`.
- **Given** the receipt is corrected to identify a distinct lot L3, **When** it is resubmitted, **Then** L3 contains `2.000` and warehouse stock increases once to `26.000`.

**FR-004 — Manufacturing and expiry dates**

The system MUST validate Gregorian civil dates and prohibit expiry before manufacture. A positive `shelfLifeDays` may derive expiry from supplied manufacturing information when an explicit expiry is absent.

An explicit valid supplier expiry takes precedence over a calculated suggestion.

**Acceptance criteria**

- **Given** manufacture on `2026-12-01` and shelf life `30` days, **When** `24.000` pieces worth `6.000 KWD` are received without an explicit date, **Then** the proposed expiry is `2026-12-31`.
- **Given** the same manufacture date and explicit expiry `2026-12-29`, **When** the receipt posts, **Then** the recorded expiry is `2026-12-29`.
- **Given** manufacture on `2026-12-20` and expiry on `2026-12-19`, **When** the receipt is submitted, **Then** HTTP `400 BATCH_DATE_INVALID` commits no stock or money.
- **Given** no usable manufacturing date or expiry, **When** a tracked receipt is submitted under Q2's recommended policy, **Then** HTTP `400 BATCH_EXPIRY_REQUIRED` leaves stock unchanged.

**FR-005 — Tracking transitions**

The system MUST protect existing quantities and historical allocations when tracking settings change through item editing, imports or service conversion.

**Acceptance criteria**

- **Given** an existing product holds `24.000` pieces worth `6.000 KWD`, **When** batch tracking is enabled, **Then** the activation follows FR-039 through FR-043.
- **Given** the item has live batch quantity or unresolved reservations, **When** tracking is disabled, **Then** HTTP `409 BATCH_TRACKING_IN_USE` preserves the configuration and stock.
- **Given** a product has protected batch history, **When** an edit or import attempts service conversion that would invalidate it, **Then** HTTP `409 RESOURCE_HAS_HISTORY` preserves all historical records.

#### B. Physical posting and reconciliation

**FR-006 — Batch-to-warehouse invariant**

For every batch-tracked tenant, warehouse and item, the signed sum of operational batch positions MUST equal `warehouse_stock.current_stock` exactly.

The sum includes identified, expired, quarantined, unknown and authorised deficit quantities.

**Acceptance criteria**

- **Given** active `14.000`, expired `6.000` and quarantined `4.000`, **When** stock is read, **Then** physical stock is `24.000`, eligible stock is at most `14.000`, and illustrative physical value is `6.000 KWD`.
- **Given** physical stock `24.000` and summed positions `23.999`, **When** an ordinary posting is attempted, **Then** HTTP `409 BATCH_BALANCE_INCONSISTENT` preserves the discrepancy for investigation and commits `0.000 KWD`.

**FR-007 — Shared stock posting contract**

Every physical movement MUST use the station 6.2 posting helper in the same transaction as its batch allocations and business document.

Allocations MUST sum exactly to the movement's signed physical effect. The parent movement retains the authoritative warehouse `balance_after`.

**Acceptance criteria**

- **Given** `24.000` pieces, **When** one sale line consumes `12.000` for `4.200 KWD`, **Then** its `out 12.000` movement has `balance_after = 12.000` and allocation effects of `-10.000` and `-2.000`.
- **Given** the same sale, **When** persistence of the second allocation fails, **Then** HTTP `500 STOCK_POSTING_FAILED` restores both original batches and `24.000` warehouse stock and commits `0.000 KWD`.

**FR-008 — Immutable allocation evidence**

Every physical allocation MUST retain the movement identity, source document and line, tenant, item, warehouse, batch identity, signed base quantity and resulting batch quantity.

Historical allocations MUST remain available after subsequent edits, depletion, cancellation or eligible purchase deletion.

**Acceptance criteria**

- **Given** L1 `10.000` supplies `6.000` pieces for `2.100 KWD`, **When** history is opened, **Then** it identifies the original sale line, `-6.000`, batch balance `4.000` and warehouse balance `18.000`.
- **Given** the sale is voided, **When** history is reopened, **Then** both the original allocation and `+6.000` compensation remain available.
- **Given** a client supplies its own resulting batch or warehouse balance, **When** it submits the sale, **Then** HTTP `400 STOCK_LEDGER_FIELDS_READ_ONLY` leaves stock and money unchanged.

**FR-009 — Manual batch creation and metadata updates**

The existing batch creation endpoint MUST cease creating independent physical stock. A positive quantity requires an authorised opening, adjustment, receipt or reclassification with the corresponding evidence.

The update endpoint MUST prohibit direct quantity changes.

**Acceptance criteria**

- **Given** warehouse stock is `24.000`, **When** B02 attempts to create an additional `5.000` pieces worth `1.250 KWD` without an authorised source, **Then** HTTP `400 BATCH_STOCK_SOURCE_REQUIRED` leaves stock at `24.000`.
- **Given** L1 contains `10.000`, **When** B05 attempts to set `currentQuantity` to `50.000`, **Then** HTTP `400 BATCH_QUANTITY_READ_ONLY` preserves `10.000`.
- **Given** a permitted notes update, **When** it is saved, **Then** stock remains `24.000`, no physical movement is created and `0.000 KWD` is posted.

**FR-010 — Idempotency**

Repeated submissions using the same accepted operation identity and equivalent contents MUST preserve the first result. Batch contents participate in conflict detection.

**Acceptance criteria**

- **Given** receipt R1 posted `24.000` pieces for `6.000 KWD`, **When** R1 is replayed identically, **Then** stock remains `24.000` with one receipt allocation set and one applicable financial effect.
- **Given** R1 originally allocated L1 `10.000` and L2 `14.000`, **When** the same identity requests L1 `12.000` and L2 `12.000`, **Then** HTTP `409 IDEMPOTENCY_CONFLICT` preserves the original allocations.

#### C. Purchasing and receiving

**FR-011 — Mandatory receiving allocations**

Every physical incoming purchase quantity for a tracked item MUST be assigned to one or more identified batches.

**Acceptance criteria**

- **Given** one carton of `24.000` pieces costing `6.000 KWD`, **When** allocated as `10.000 + 14.000`, **Then** the system receives exactly `24.000`.
- **Given** allocations of `10.000 + 13.999`, **When** the receipt is posted, **Then** HTTP `400 BATCH_QUANTITY_MISMATCH` leaves stock at zero.
- **Given** a negative or zero incoming allocation, **When** submitted, **Then** HTTP `400 INVALID_STOCK_QUANTITY` commits no stock or amount.

**FR-012 — Partial PO receipt and alternative units**

Receiving MUST apply the accepted station 6.1 conversion and remaining purchase-order entitlement before checking batch allocations.

**Acceptance criteria**

- **Given** an order for one carton of `24.000` worth `6.000 KWD`, **When** `12.000` pieces are received into L1, **Then** the received quantity is `12.000`, received value is `3.000 KWD`, and `12.000` pieces worth `3.000 KWD` remain open.
- **Given** those remaining `12.000`, **When** a second receipt claims `13.000`, **Then** HTTP `400 UOM_RECEIPT_OVER_QUANTITY` preserves the first receipt.
- **Given** a receipt contains `12.000` accepted and `2.000` rejected pieces, **When** stock is updated, **Then** batch quantities increase by exactly `12.000`, representing `3.000 KWD`.

**FR-013 — Receipt and invoice posting ownership**

The station MUST distinguish document-only receipts, physically posted receipts and invoice-originated stock updates.

**Acceptance criteria**

- **Given** a `6.000 KWD` receipt for `24.000` with `updateStock=false`, **When** saved, **Then** receipt details remain available while batch and warehouse stock stay `0.000`.
- **Given** that unposted receipt, **When** an eligible invoice performs the physical update, **Then** batch and warehouse stock increase to `24.000` once.
- **Given** a physically posted `24.000` receipt, **When** an invoice explicitly requests the same stock increase, **Then** HTTP `400 STOCK_ALREADY_UPDATED` prevents duplicate receipt.
- **Given** `4` cartons received for `24.000 KWD` and another `6` for `36.000 KWD`, **When** separate eligible invoices are created, **Then** total physical quantity remains `240.000` and invoiced value totals `60.000 KWD`.

**FR-014 — Purchase cancellation and deletion**

Eligible receipt cancellation, purchase cancellation and purchase deletion MUST reverse only the original posted batch quantities still requiring reversal.

**Acceptance criteria**

- **Given** a posted `24.000`-piece receipt worth `6.000 KWD` and no later consumption, **When** it is validly cancelled, **Then** L1 and L2 both reach `0.000`, the warehouse returns to `0.000`, and the applicable financial reversal occurs once.
- **Given** L1 has only `4.000` remaining but requires reversal of `10.000`, **When** cancellation is attempted without applicable negative authority, **Then** HTTP `400 INSUFFICIENT_STOCK` preserves the complete document and both batch positions.
- **Given** historical receipt evidence cannot establish the posted quantities, **When** reversal is requested, **Then** HTTP `409 PURCHASE_STOCK_REVERSAL_UNRESOLVED` commits nothing.
- **Given** an eligible unpaid purchase is deleted, **When** the compensation succeeds, **Then** its original invoice ID, invoice number, movement and batch evidence remain traceable.

**FR-015 — Supplier returns**

Supplier returns MUST identify the original purchase entitlement and physical batches being returned. Expired and quarantined batches may be returned through an authorised supplier-return operation.

**Acceptance criteria**

- **Given** L1 `10.000` and L2 `14.000`, **When** the supplier accepts `4.000` L1 pieces worth `1.000 KWD`, **Then** L1 becomes `6.000`, L2 remains `14.000`, and warehouse stock becomes `20.000`.
- **Given** the original purchase never supplied L3, **When** L3 is selected for the return, **Then** HTTP `400 BATCH_SOURCE_MISMATCH` commits no stock or supplier change.
- **Given** the original purchase has only `2.000` returnable pieces, **When** `3.000` are requested, **Then** HTTP `400 UOM_SUPPLIER_RETURN_OVER_QUANTITY` preserves the existing balances.

#### D. Sales and allocation

**FR-016 — Automatic FEFO selection**

Under Q1's recommended policy, the system MUST automatically allocate eligible stock by ascending expiry date, followed by receipt time and stable batch identifier.

A sale may consume several batches without splitting its commercial price or discount calculation.

**Acceptance criteria**

- **Given** L2 was received before L1, **When** `12.000` pieces sell for `4.200 KWD`, **Then** L1 supplies `10.000` and L2 supplies `2.000`.
- **Given** two eligible batches have equal expiry and contain `5.000` each, **When** `6.000` sell for `2.100 KWD`, **Then** the earlier receipt supplies `5.000` and the later receipt supplies `1.000`.
- **Given** identical expiry and receipt timestamps, **When** allocation is repeated against identical fixtures, **Then** the stable identifier produces the same selection order.

**FR-017 — Explicit batch selection**

Under Q1's recommended policy, an authorised transaction may identify the physical batches actually picked. The server MUST independently validate the requested allocation.

**Acceptance criteria**

- **Given** L1 `10.000` and L2 `14.000`, **When** the cashier explicitly selects L2 `4.000` for `1.400 KWD`, **Then** L1 remains `10.000`, L2 becomes `10.000`, and the selection is recorded.
- **Given** L2 contains `14.000`, **When** the cashier explicitly requests `15.000`, **Then** HTTP `400 BATCH_INSUFFICIENT_STOCK` prevents silent substitution.
- **Given** the selected batch belongs to another item or warehouse within accessible scope, **When** submitted, **Then** HTTP `400 BATCH_REFERENCE_INVALID` commits nothing.

**FR-018 — Expired stock prohibition**

Expired quantities MUST remain visible as physical inventory and MUST be unavailable for normal sale, fulfilment and recipe consumption.

Negative-stock authority MUST NOT authorise the sale of a specifically expired physical batch.

**Acceptance criteria**

- **Given** L1 expires on `2026-12-22`, **When** an eligible sale occurs on that local date under Q2's recommended policy, **Then** `1.000` may sell for `0.350 KWD`.
- **Given** the date is `2026-12-23`, **When** L1 is explicitly selected, **Then** HTTP `409 BATCH_EXPIRED` prevents the sale.
- **Given** physical stock `24.000` includes expired `10.000` and eligible `14.000`, **When** an ordinary cashier requests `15.000`, **Then** HTTP `409 BATCH_EXPIRED` identifies the expiry-related shortage and preserves all `24.000`.
- **Given** the actor has applicable negative-stock authority, **When** that actor explicitly selects expired L1, **Then** HTTP `409 BATCH_EXPIRED` still applies.

**FR-019 — Quarantine and eligibility**

Quarantined stock MUST remain physically present and excluded from ordinary sale and consumption. Authorised status changes MUST preserve quantities and record actor, time and reason.

**Acceptance criteria**

- **Given** L1 `10.000` is quarantined, **When** `12.000` pieces sell for `4.200 KWD`, **Then** L2 alone supplies `12.000`.
- **Given** L1 is quarantined, **When** it is explicitly selected, **Then** HTTP `409 BATCH_QUARANTINED` leaves its `10.000` unchanged.
- **Given** L1 is still within expiry and an authorised manager releases quarantine with a reason, **When** the change is saved, **Then** `10.000` becomes eligible again with no movement or financial effect.
- **Given** L1 has expired, **When** an update attempts to mark it active to bypass expiry, **Then** HTTP `409 BATCH_EXPIRED` applies.

**FR-020 — Availability and reservation ownership**

The system MUST calculate available batch stock after existing holds, reservations and serial restrictions. An operation fulfilling its own reservation MUST avoid subtracting that reservation twice.

**Acceptance criteria**

- **Given** `24.000` eligible pieces and `6.000` reserved for another order, **When** an ordinary sale requests `19.000` worth `6.650 KWD`, **Then** HTTP `400 INSUFFICIENT_STOCK` leaves `24.000` physical and `6.000` reserved.
- **Given** the original order fulfils its `6.000` reservation, **When** invoiced for `2.100 KWD`, **Then** physical stock becomes `18.000`, its reservation becomes `0.000`, and one deduction occurs.
- **Given** a hold remains unfulfilled, **When** it expires or is released, **Then** applicable availability is restored without a physical movement.

**FR-021 — Negative-stock authority**

The station MUST preserve station 6.2's authorised full-decrement rule. A genuine shortage that is authorised MUST be recorded separately from identified physical batches.

A deficit MUST NOT invent a manufacturing date, expiry, supplier, receipt or positive sellable batch.

**Acceptance criteria**

- **Given** `2.000` eligible pieces and a demand for `5.000` worth `1.750 KWD`, **When** an ordinary cashier submits the sale, **Then** HTTP `400 INSUFFICIENT_STOCK` leaves `2.000`.
- **Given** the same demand and verified applicable POS authority, **When** the sale posts, **Then** identified stock reaches `0.000`, the deficit becomes `-3.000`, warehouse `balance_after` becomes `-3.000`, and the full `1.750 KWD` sale is recorded.
- **Given** that deficit, **When** `5.000` pieces worth `1.250 KWD` arrive into L3, **Then** `3.000` reconcile the deficit with explicit evidence, L3 retains `2.000`, and warehouse stock becomes `2.000`.
- **Given** an unrelated register or client-supplied `allowNegativeStock` flag, **When** the shortage is submitted, **Then** HTTP `400 INSUFFICIENT_STOCK` applies.
- **Given** the applicable permission cannot be resolved, **When** approval is required, **Then** HTTP `503 PERMISSIONS_UNAVAILABLE` commits nothing.

The deficit mechanism applies only to genuine aggregate shortages. It cannot replace known expired, quarantined or otherwise prohibited stock to evade eligibility controls.

**FR-022 — Repeated sale lines and split bills**

The system MUST preserve distinct commercial line identities and validate their cumulative physical demand.

**Acceptance criteria**

- **Given** separate lines for `6.000` and `8.000` pieces, **When** both are sold for `4.900 KWD`, **Then** successive warehouse balances are `18.000` and `10.000`, and combined allocations consume L1 `10.000` and L2 `4.000`.
- **Given** two lines independently request `13.000` from `24.000`, **When** checkout completes without negative authority, **Then** HTTP `400 INSUFFICIENT_STOCK` rolls back both.
- **Given** five indivisible pieces are split across bills for two and three pieces, **When** the bills settle, **Then** each bill retains its own batch entitlement and combined physical deduction is `5.000`.

**FR-023 — Holds, layaways, sales orders and offline actions**

Non-physical document stages MUST preserve relevant selections without prematurely consuming stock. Physical eligibility MUST be revalidated at finalisation.

**Acceptance criteria**

- **Given** a layaway for `3.000` pieces worth `1.050 KWD`, **When** it is created, **Then** physical stock remains `24.000`. Completion deducts `3.000` exactly once.
- **Given** an explicitly selected held batch expires before checkout, **When** the hold is recalled and settled, **Then** HTTP `409 BATCH_EXPIRED` leaves the hold available for authorised correction.
- **Given** an automatic selection was saved before expiry, **When** settlement occurs after that batch expires and an eligible alternative exists, **Then** the system recalculates FEFO and records the actual allocation.
- **Given** an offline action contains an explicit physical allocation that can no longer be honoured, **When** it synchronises, **Then** HTTP `409 BATCH_OFFLINE_CONFLICT` identifies the affected action and commits no stock or money for it. Existing independent successful actions remain successful.

#### E. Returns, cancellation and compensation

**FR-024 — Original batch return entitlement**

A linked customer return MUST restore quantities against the original sale-line allocations, bounded by quantities already returned or compensated.

**Acceptance criteria**

- **Given** the sale consumed L1 `10.000` and L2 `2.000`, **When** L2 `2.000` is returned, **Then** L2 returns to `14.000`, warehouse stock becomes `14.000`, and the refund is `0.700 KWD`.
- **Given** the original L2 allocation is exhausted, **When** another L2 piece is claimed while L1 remains returnable, **Then** HTTP `400 BATCH_RETURN_OVER_QUANTITY` prevents the additional refund.
- **Given** a return references a different sale's accessible batch allocation, **When** submitted, **Then** HTTP `400 BATCH_SOURCE_MISMATCH` commits nothing.

**FR-025 — Ambiguous and historical returns**

Where multiple original batches remain returnable, the return MUST identify the actual physical batch or follow an explicitly supported unidentified-stock workflow.

The system MUST NOT assign an unrelated current FEFO batch.

**Acceptance criteria**

- **Given** two original allocations remain eligible for return, **When** a `2.000`-piece return worth `0.700 KWD` omits the required batch identity, **Then** HTTP `400 BATCH_RETURN_SELECTION_REQUIRED` preserves all balances.
- **Given** only one original allocation remains, **When** the authorised user returns `2.000`, **Then** the system may infer that allocation and restore `2.000`.
- **Given** a valid historical sale predates batch traceability, **When** a `2.000`-piece return worth `0.700 KWD` is accepted, **Then** the return enters the unknown position with a historical source reference and no invented lot identity.

**FR-026 — Returns in another unit**

Returns MUST use the original commercial price and accepted base quantity under station 6.1.

**Acceptance criteria**

- **Given** a carton of `24.000` sold for `7.800 KWD`, **When** three identifiable pieces are returned, **Then** the correct batch receives `3.000` and the refund is `0.975 KWD`.
- **Given** the carton mapping later changes to `20.000`, **When** the same historical entitlement is evaluated, **Then** the original factor `24.000` still applies.
- **Given** the selected refund tender has only `0.500 KWD` remaining, **When** a refund of `0.975 KWD` is claimed entirely against it, **Then** HTTP `400 REFUND_SPLIT_OVER_CAP` preserves stock and payments.

**FR-027 — Voids and compensating operations**

Voids and other eligible compensations MUST reverse the remaining original allocation effects exactly once, including linked deficit effects where applicable.

**Acceptance criteria**

- **Given** a `12.000`-piece sale worth `4.200 KWD`, **When** it is fully voided, **Then** the original two batch positions and `24.000` warehouse stock are restored.
- **Given** an eligible compensation follows an earlier partial return of `3.000` pieces, **When** the remaining physical entitlement is reversed, **Then** only `9.000` additional pieces are restored.
- **Given** an already completed void, **When** the same accepted identity is replayed, **Then** no additional compensation occurs. A separate prohibited repeat transition returns HTTP `400 INVALID_DOCUMENT_STATE`.

#### F. Transfers, adjustments and stock takes

**FR-028 — Transfer reservation and shipment**

A transfer MUST preserve the selected physical lot throughout approval, shipment and receipt. Approval reserves stock without creating a physical movement.

**Acceptance criteria**

- **Given** L1 `10.000`, **When** `6.000` are approved for transfer, **Then** physical L1 remains `10.000` and its applicable availability decreases by `6.000`.
- **Given** the approved transfer, **When** shipment occurs, **Then** L1 decreases to `4.000`, A's balance becomes `18.000`, and B remains `0.000`.
- **Given** the approved transfer is cancelled before shipment, **When** cancellation completes, **Then** the reservation is released with `0.000 KWD` financial effect and no physical movement.

**FR-029 — Transfer receipt, shortfall and reversal**

The destination MUST receive the original lot identity and dates. Shortfall MUST follow station 6.2's full receipt followed by signed loss adjustment.

**Acceptance criteria**

- **Given** a shipment of L1 `6.000`, **When** B receives all six, **Then** B contains L1 `6.000` with the original expiry and `balance_after = 6.000`.
- **Given** only five arrive, **When** the receiver records one lost piece and a reason, **Then** B records `+6.000` and `-1.000` against L1, leaving `5.000` and a loss equivalent to `0.250 KWD`.
- **Given** a shortfall of `1.000` without a reason, **When** receipt is attempted, **Then** HTTP `400 SHORTFALL_REASON_REQUIRED` preserves the in-transit state.
- **Given** L1 expires during transport, **When** the destination receives `6.000`, **Then** physical stock increases by `6.000` and eligible sale quantity increases by `0.000`.
- **Given** an eligible in-transit reversal, **When** cancellation succeeds, **Then** original source batches are restored once and applicable destination effects are compensated atomically.

**FR-030 — Manual and bulk stock adjustments**

Manual additions, subtractions and absolute corrections MUST capture a valid batch allocation for each tracked physical change.

**Acceptance criteria**

- **Given** L1 `10.000` and L2 `14.000`, **When** an authorised adjustment removes L1 `2.000`, **Then** L1 becomes `8.000`, warehouse stock becomes `22.000`, and the adjustment represents `-0.500 KWD`.
- **Given** the original stock, **When** an absolute correction sets it to `20.000` with L1 reduced by `4.000`, **Then** the signed adjustment is `-4.000` and the warehouse closes at `20.000`.
- **Given** a bulk adjustment includes a tracked item without required batch evidence, **When** processed, **Then** that operation returns `400 BATCH_REQUIRED` within its existing transaction or per-line response boundary and makes no unsupported quantity change.

**FR-031 — Batch-level stock takes**

A completed count MUST reconcile the counted batch quantities with the counted warehouse total and detect intervening postings or reclassifications.

**Acceptance criteria**

- **Given** L1 `10.000` and L2 `14.000`, **When** the approved count is L1 `9.000` and L2 `14.000`, **Then** the signed change is `-1.000` and the resulting balance is `23.000`.
- **Given** the count total is `23.000` but batch counts sum to `22.000`, **When** completion is attempted, **Then** HTTP `400 BATCH_QUANTITY_MISMATCH` preserves `24.000`.
- **Given** a sale and return occur after counting and restore the same numeric warehouse balance, **When** the old count is completed, **Then** HTTP `409 STALE_STOCK_COUNT` requires reconciliation with the intervening history.

**FR-032 — Batch reclassification**

An authorised reclassification MUST move quantity between positions of the same tenant, item and warehouse without creating a fictitious warehouse movement or financial event.

**Acceptance criteria**

- **Given** unknown `6.000` and L1 `10.000`, **When** `4.000` verified pieces are identified as L1, **Then** unknown becomes `2.000`, L1 becomes `14.000`, warehouse quantity is unchanged and a linked reclassification records both effects.
- **Given** L1 `10.000` and L2 `14.000`, **When** a verified count establishes L1 `9.000` and L2 `15.000`, **Then** physical stock remains `24.000`, no station 6.2 movement is fabricated, and `0.000 KWD` is posted.
- **Given** an attempted reclassification between warehouses, **When** submitted, **Then** HTTP `400 BATCH_RECLASSIFICATION_INVALID` requires the transfer workflow.

#### G. Units, recipes and serials

**FR-033 — Exact base quantities**

All batch allocations MUST use station 6.1's server-calculated base quantity. Commercial units and accepted conversion snapshots MUST remain available for display and traceability.

**Acceptance criteria**

- **Given** two cartons of `24.000` pieces each, **When** received for `12.000 KWD`, **Then** batch allocations sum to `48.000`.
- **Given** a permitted half-carton purchase, **When** received for `3.000 KWD`, **Then** `12.000` pieces enter batch stock.
- **Given** the authoritative factor is `24.000`, **When** a client supplies `12.000`, **Then** HTTP `400 UOM_FACTOR_MISMATCH` commits nothing.
- **Given** a final physical quantity of `0.0025 kg`, **When** posting is attempted, **Then** HTTP `400 UOM_QTY_NOT_REPRESENTABLE` prevents rounding to an invented quantity.

**FR-034 — Recipe ingredient allocation**

Recipe consumption MUST apply existing yield, waste and unit-conversion rules once before allocating the resulting physical quantity to eligible ingredient batches.

**Acceptance criteria**

- **Given** a recipe yielding four portions uses `1,000 g` flour, **When** two portions sell for `6.000 KWD`, **Then** `0.500 kg` is allocated and ingredient cost is `0.600 KWD`.
- **Given** two eligible `2.5000 g` contributions share the same permitted station 6.1 posting boundary, **When** consumed from an item costing `4.000 KWD/kg`, **Then** exactly `0.005 kg` is allocated at `0.020 KWD`.
- **Given** those contributions belong to separate physical postings, **When** separately submitted, **Then** each returns HTTP `400 UOM_QTY_NOT_REPRESENTABLE`.

**FR-035 — Ordinary and split restaurant settlement**

Ordinary restaurant settlement, split issuance and their applicable reversals MUST share the same allocation and duplicate-prevention rules.

**Acceptance criteria**

- **Given** four portions consume `1.000 kg` worth `1.200 KWD`, **When** an `8.000 KWD` bill is settled in one payment, **Then** exactly `1.000 kg` is consumed.
- **Given** the same bill settles through two `4.000 KWD` shares, **When** both complete, **Then** total ingredient consumption remains `1.000 kg` and total allocated cost remains `1.200 KWD`.
- **Given** one required ingredient has no eligible batch, **When** the physical deduction is necessary, **Then** HTTP `409 BATCH_NO_ELIGIBLE_STOCK` prevents a partial settlement unless a more specific expiry or quarantine refusal applies.

**FR-036 — Serial-number compatibility**

Items tracking both batches and serial numbers MUST retain the batch ownership of each serialised base item.

**Acceptance criteria**

- **Given** one carton contains `12.000` devices worth `120.000 KWD`, six in L1 and six in L2, **When** it is sold, **Then** all twelve serial numbers and their respective batch allocations are recorded once.
- **Given** eleven serials are supplied, **When** the carton is sold, **Then** HTTP `400 UOM_SERIAL_COUNT_MISMATCH` preserves all twelve devices.
- **Given** a serial belongs to L2, **When** the request assigns it to L1, **Then** HTTP `400 BATCH_SERIAL_MISMATCH` commits nothing.
- **Given** a serialised transfer loses one device without naming the missing serial, **When** receipt is attempted, **Then** HTTP `400 SERIAL_SHORTFALL_NAMES_REQUIRED` preserves the shipment state.

#### H. Expiry warnings and status

**FR-037 — Expiry warning calculation**

The system MUST provide an in-app warning window of seven calendar days by default, including today and the seventh day.

Expiry eligibility MUST use the tenant's configured local date. It MUST remain correct without relying on an overnight status-update job.

**Acceptance criteria**

- **Given** today is `2026-12-19`, **When** expiry dates are `2026-12-18`, `2026-12-19`, `2026-12-26` and `2026-12-27`, **Then** their classifications are expired, expires today, approaching expiry and outside the warning window respectively.
- **Given** tenant time is `2026-12-20 00:01` while UTC remains `2026-12-19`, **When** eligibility is checked, **Then** a batch dated `2026-12-19` is expired.
- **Given** L1 holds `10.000` pieces worth `2.500 KWD`, **When** its date crosses into expiry, **Then** eligibility changes without modifying physical quantity or posting a voucher.

**FR-038 — Expiry views and alert accuracy**

The dashboard, item expiry filters, temperature-zone views and batch inventory MUST use batch expiry for tracked items. Existing item-level expiry remains available for untracked items.

Alerts MUST show item, batch number, warehouse, expiry date, remaining days, current base quantity and effective status. Cost information follows existing financial visibility permissions.

**Acceptance criteria**

- **Given** L1 expires in three days while `items.expiryDate` is `2027-06-01`, **When** the seven-day warning list opens, **Then** L1 appears once with `10.000` pieces.
- **Given** the same item has two approaching batches containing `10.000` and `4.000`, **When** the batch alert view opens, **Then** both positions appear and the relevant quantity totals `14.000`.
- **Given** L1 is depleted through a valid `3.500 KWD` sale, **When** subscribed views refresh, **Then** L1 disappears from actionable warnings.
- **Given** a positive quarantined batch approaches expiry, **When** the manager reviews warnings, **Then** it remains visible with its quarantine status.
- **Given** an unknown position contains `6.000`, **When** expiry warnings are opened, **Then** it appears separately as requiring identification and has no invented remaining-day value.

#### I. Existing data and activation

**FR-039 — Authoritative cutover balance**

The station MUST use the physical warehouse balance established under station 6.2 as its cutover authority.

Existing valid batch evidence may account for part or all of that balance. No existing stock or historical movement may be silently rewritten.

**Acceptance criteria**

- **Given** `24.000` physical pieces worth `6.000 KWD` and no existing batch evidence, **When** cutover completes, **Then** unknown contains `24.000`, warehouse stock remains `24.000`, and no second opening movement is created.
- **Given** verified L1 `10.000` and L2 `8.000`, **When** cutover completes against `24.000`, **Then** unknown contains exactly `6.000`.
- **Given** physical stock is `0.000` with no batch evidence, **When** cutover completes, **Then** there is no positive unknown quantity and no financial effect.

**FR-040 — Unknown batch controls**

The unknown position MUST be reserved for migration, activation, eligible historical returns and explicitly authorised identification workflows.

Ordinary new purchases MUST NOT use unknown as a substitute for required receiving information.

**Acceptance criteria**

- **Given** unknown contains `24.000` pieces, **When** an ordinary cashier attempts to sell `4.000` for `1.400 KWD` under Q3's recommended policy, **Then** HTTP `409 BATCH_IDENTIFICATION_REQUIRED` preserves `24.000`.
- **Given** `4.000` pieces are subsequently identified as eligible L3, **When** the same sale is completed, **Then** L3 becomes `0.000`, unknown remains `20.000`, and warehouse stock becomes `20.000`.
- **Given** a new `6.000 KWD` purchase, **When** the receiver attempts to assign it directly to unknown, **Then** HTTP `400 BATCH_RESERVED_IDENTITY` commits nothing.

**FR-041 — Ambiguous historical evidence**

Legacy records with missing locations, conflicting identities, unsupported quantities or quantities exceeding authoritative stock MUST remain visible for controlled review.

The system MUST NOT guess their warehouse, silently discard them or inflate physical stock.

**Acceptance criteria**

- **Given** physical stock `24.000` and existing claimed batches totalling `30.000`, **When** activation is evaluated, **Then** it records a `6.000` discrepancy equivalent to `1.500 KWD` and prevents normal tracked posting for that unresolved key with HTTP `409 BATCH_BACKFILL_CONFLICT`.
- **Given** a legacy batch contains `5.000` with no warehouse, **When** cutover runs, **Then** the record remains identifiable as unresolved and neither A nor B receives an inferred `5.000`.
- **Given** an authorised reconciliation resolves the evidence, **When** activation resumes, **Then** the operational positions sum exactly to the warehouse balance.

**FR-042 — Existing negative stock**

Historical negative physical stock MUST remain negative and independently identifiable.

**Acceptance criteria**

- **Given** existing physical stock `-3.000`, **When** cutover completes, **Then** the deficit position is `-3.000`, warehouse stock remains `-3.000`, and `0.000 KWD` of new financial effects occur.
- **Given** incoming stock of `1.000` worth `0.250 KWD`, **When** received, **Then** the deficit becomes `-2.000` and the warehouse movement records `balance_after = -2.000`.
- **Given** a deficit position, **When** it appears in alerts or selection lists, **Then** it offers no positive sale quantity and no expiry date.

**FR-043 — Repeatable migration and activation**

Backfill MUST be idempotent, tenant-isolated, compatible with the existing migration transaction and safe against concurrent stock changes.

**Acceptance criteria**

- **Given** T1 holds `24.000` and T2 holds `48.000` of the same item description, **When** migration runs twice, **Then** their positions remain `24.000` and `48.000` respectively, without duplicated evidence or financial changes.
- **Given** a failure during backfill, **When** the migration transaction rolls back, **Then** existing quantities, historical records and station 6.2 openings remain unchanged.
- **Given** a stock update overlaps activation, **When** both operations complete, **Then** the committed physical balance is represented exactly once across batch positions.

The migration must follow Constitution IV. The PM assigns its number in merge order. Existing data changes require explicit disclosure in the eventual PR.

#### J. Financial integrity

**FR-044 — Commercial amounts and rounding**

Physical batch splitting MUST preserve station 6.1 line pricing, discounts, taxes and financial entitlement.

KWD amounts MUST retain three decimals and use half-up rounding at the applicable commercial line boundary.

**Acceptance criteria**

- **Given** one line of `12.000` pieces at `0.350 KWD`, **When** it consumes two batches, **Then** the commercial amount remains `4.200 KWD`.
- **Given** a weighed sale of `0.125 kg` at `1.004 KWD/kg`, **When** allocated across `0.050 kg` and `0.075 kg`, **Then** the final line total is `0.126 KWD` and physical deduction is exactly `0.125 kg`.
- **Given** the authoritative total is `4.200 KWD`, **When** the client supplies `4.199 KWD`, **Then** HTTP `400 TOTAL_MISMATCH` applies outside the unit-specific contract, or HTTP `400 UOM_TOTAL_MISMATCH` where station 6.1 owns the refusal. No allocation is committed.

**FR-045 — Station 6.2 valuation rounding**

Batch allocations MUST preserve the station 6.2 movement-level valuation basis and rounding difference. Allocations MUST NOT generate extra rounding vouchers merely because a movement crosses batches.

**Acceptance criteria**

- **Given** one carton costs `10.000 KWD` for `24.000` pieces, **When** received into two batches of `10.000` and `14.000`, **Then** warehouse stock is `24.000`, displayed base cost is `0.417 KWD`, the original purchase remains `10.000 KWD`, and the station 6.2 movement posts one `0.008 KWD` rounding pair.
- **Given** that receipt, **When** `1.000` and then `23.000` pieces are returned through eligible linked compensations, **Then** the original difference reverses by `0.000 KWD` and `0.008 KWD` respectively under station 6.2's cumulative allocation rule.
- **Given** the rounding account is unavailable for a required non-zero difference, **When** receiving is attempted, **Then** HTTP `409 STOCK_ROUNDING_ACCOUNT_UNAVAILABLE` leaves both batches and warehouse stock at `0.000`.

**FR-046 — Atomic financial and stock effects**

A batch-related failure MUST roll back the associated physical movement and all dependent commercial effects.

**Acceptance criteria**

- **Given** an open shift and a `4.200 KWD` cash sale, **When** allocation succeeds with automatic posting enabled, **Then** stock decreases by `12.000`, cash increases by `4.200 KWD`, and the applicable sale posting occurs exactly once.
- **Given** the same sale without an open shift, **When** cash settlement is attempted, **Then** HTTP `400 OPEN_SHIFT_REQUIRED` leaves stock at `24.000`.
- **Given** a required GL posting fails after allocation, **When** the transaction ends, **Then** HTTP `500 GL_POSTING_FAILED` preserves original stock, batches, cash and document state.
- **Given** automatic document posting is disabled, **When** the sale succeeds, **Then** cash changes once and no automatic sale GL posting occurs. Required station 6.2 stock rounding remains independent.

#### K. Security, history and reporting

**FR-047 — Tenant isolation and scoped references**

All batch operations MUST use the authenticated tenant context, explicit tenant predicates and database-enforced tenant isolation. Every related identifier MUST be validated before use.

**Acceptance criteria**

- **Given** T1 and T2 both contain L1, **When** T1 requests T2's batch by ID, **Then** HTTP `404 ROW_NOT_FOUND` reveals no T2 information.
- **Given** a T1 receipt references a T2 supplier or receipt, **When** submitted, **Then** HTTP `400 VALIDATION_FAILED` creates no allocation or financial effect.
- **Given** a T1 sale body supplies a T2 batch ID, **When** submitted, **Then** HTTP `400 BATCH_REFERENCE_INVALID` prevents the `0.350 KWD` sale and leaves both tenants unchanged.

**FR-048 — Permissions and branch scope**

Batch inventory and detailed batch history MUST require `manageInventory`. Batch configuration changes retain `manageItems`. Physical adjustments require the applicable inventory permission. Operational transactions retain their existing document permissions.

Cashiers may receive only the batch information required for their authorised transaction.

**Acceptance criteria**

- **Given** an unauthenticated request, **When** batch inventory is requested, **Then** HTTP `401 UNAUTHORIZED` returns no data.
- **Given** a user lacks inventory permission, **When** the user requests detailed batch history, **Then** HTTP `403 FORBIDDEN` returns no quantities or costs.
- **Given** a BA-only employee explicitly selects BB, **When** the report is requested, **Then** HTTP `403 BRANCH_OUT_OF_SCOPE` applies.
- **Given** a BA-only employee requests an inaccessible BB batch by ID, **When** the detail is requested, **Then** HTTP `404 ROW_NOT_FOUND` reveals no BB evidence.
- **Given** a batch creation exceeds the applicable storage quota, **When** submitted, **Then** HTTP `402 STORAGE_LIMIT` prevents partial creation.

**FR-049 — History, filtering and export**

Authorised history MUST support filtering by item, batch, warehouse, effective status, expiry and source operation. Existing stock movement history and export MUST expose corresponding batch evidence without duplicating movement totals.

**Acceptance criteria**

- **Given** one `4.200 KWD` sale movement allocated across two batches, **When** exported, **Then** its total physical effect remains `-12.000` and its commercial amount is counted once.
- **Given** a filtered report shows only L2, **When** the sale is inspected, **Then** the L2 allocation shows `-2.000` while the original movement retains `balance_after = 12.000`.
- **Given** an authorised purchase deletion, **When** the affected batch is searched, **Then** original receipt and compensation remain distinguishable with their durable references.

**FR-050 — Reconciliation and audit**

The existing inventory audit MUST independently compare batch sums, warehouse balances and station 6.2 movement history.

It MUST distinguish unknown stock, negative positions, missing allocations, duplicate effects, orphaned relationships and genuine quantity discrepancies.

**Acceptance criteria**

- **Given** warehouse stock `24.000` and batch stock `23.999`, **When** audit runs, **Then** a `0.001` discrepancy is reported without tolerance.
- **Given** warehouse stock and batch stock both equal `24.000`, including `6.000` unknown, **When** audit runs, **Then** unknown stock is reported separately from quantity inconsistency.
- **Given** a valid reversal restores `24.000`, **When** audit runs, **Then** the original and compensating allocations produce no false duplicate finding.
- **Given** a branch-only actor requests company audit results, **When** the request is evaluated, **Then** HTTP `403 COMPANY_SCOPE_REQUIRED` applies, subject to the station 6.2 explicit branch-selector precedence.

**FR-051 — Protected deletion and lifecycle**

Ordinary application access MUST preserve historical batch evidence. Privileged tenant erasure MUST follow the existing isolated deletion workflow.

**Acceptance criteria**

- **Given** a depleted batch previously supplied a `3.500 KWD` sale, **When** its item or warehouse is deleted through an ordinary operation, **Then** HTTP `409 RESOURCE_HAS_HISTORY` protects the evidence.
- **Given** the application database role, **When** it attempts to update or delete immutable allocation history directly, **Then** SQLSTATE `42501` applies.
- **Given** the established privileged erasure test removes T1 with `24.000` pieces, **When** it completes, **Then** T2's `48.000` pieces worth `12.000 KWD` and all related history remain unchanged.

#### L. Concurrency and complete writer coverage

**FR-052 — Deterministic stock and batch locking**

Every operation affecting multiple stock or batch positions MUST acquire its complete required lock set in the documented order before physical posting.

**Acceptance criteria**

- **Given** two concurrent sales each request `8.000` from L1 `10.000` with no alternative eligible stock, **When** both execute without negative authority, **Then** one sale succeeds for `2.800 KWD`, the other returns HTTP `400 INSUFFICIENT_STOCK`, and L1 ends at `2.000`.
- **Given** two documents list the same items and warehouses in opposite input order, **When** processed concurrently with adequate stock, **Then** both complete without a deadlock and quantities equal the combined accepted effects.
- **Given** stock lock acquisition times out, **When** the operation ends, **Then** HTTP `503 STOCK_LOCK_TIMEOUT` preserves all original quantities and money.

**FR-053 — Concurrent first receipt and stale allocation**

The station MUST serialize first creation of a batch position and revalidate availability, status and expiry after acquiring the required locks.

**Acceptance criteria**

- **Given** L3 does not exist, **When** concurrent compatible receipts of `4.000` and `6.000` worth `1.000 KWD` and `1.500 KWD` arrive, **Then** one operational L3 position contains `10.000`, both source receipts remain identifiable, and no quantity is lost.
- **Given** a manager quarantines L1 before a competing sale acquires its posting locks, **When** that sale explicitly selects L1, **Then** HTTP `409 BATCH_QUARANTINED` applies.
- **Given** a transaction encounters a deadlock or serialization failure after existing retry handling, **When** the request terminates, **Then** HTTP `409 STOCK_CONCURRENCY_CONFLICT` preserves atomicity.

**FR-054 — Complete physical writer coverage**

Every station 6.2 writer affecting tracked inventory MUST apply the batch contract at the physical posting boundary.

**Acceptance criteria**

- **Given** each writer in the coverage matrix below, **When** its scenario is executed with tracking enabled, **Then** warehouse quantities, allocations, movement balances and stated financial outcomes agree.
- **Given** the same writer with tracking disabled, **When** the same ordinary operation is completed, **Then** existing station 6.1 and 6.2 behaviour remains unchanged and no batch obligation is introduced.
- **Given** a newly discovered integration-head stock writer, **When** it would change a tracked quantity without allocation, **Then** delivery remains incomplete until the writer and its acceptance test are included.

**FR-055 — Arabic-first responsive operation**

All affected batch, receiving, checkout, expiry and history interfaces MUST support Arabic RTL and English LTR, tenant date settings, Gregorian dates and Latin digits.

**Acceptance criteria**

- **Given** displays of `390`, `820`, `1024` and `1440` px, **When** each affected interface is exercised in both directions, **Then** the user can identify L1, its expiry, `10.000` pieces and authorised `2.500 KWD` value without horizontal page scrolling.
- **Given** a mobile table contains batch, warehouse, quantity, status and date columns, **When** viewed at `390` px, **Then** every column remains accessible within the table's own horizontal scroll area.
- **Given** a mobile or tablet screen below `1024` px, **When** receiving or selecting a batch, **Then** touch targets measure at least `44` px.
- **Given** an expiry refusal, **When** displayed in either language, **Then** the translated explanation identifies the corrective action while preserving the stable machine-readable error code.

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
| W07 | `api/sales/[id]/route.ts` | Void the `4.200 KWD` sale. Restore the exact original allocation once |
| W08 | `lib/pos/split-issuance.ts` | Consume `0.500 kg` flour worth `0.600 KWD` once across split payments |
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
| W20 | `lib/billing/delete-tenant.ts` | Privileged isolated erasure removes only the selected tenant's batch relationships |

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
| 409 | `BATCH_IDENTIFICATION_REQUIRED` | Unknown physical stock requires identification under the selected policy |
| 409 | `BATCH_BALANCE_INCONSISTENT` | Current batch totals disagree with physical stock |
| 409 | `BATCH_BACKFILL_CONFLICT` | Historical evidence prevents safe activation |
| 409 | `BATCH_OFFLINE_CONFLICT` | Captured offline allocation cannot be honoured |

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
| 400 | `STOCK_LEDGER_FIELDS_READ_ONLY` | Client supplies server-controlled ledger fields |
| 400 | `STOCK_ALREADY_UPDATED` | An invoice attempts to repeat received stock |
| 400 | `SHORTFALL_REASON_REQUIRED` | Transfer loss lacks a reason |
| 400 | `SERIAL_SHORTFALL_NAMES_REQUIRED` | Missing serials are unidentified |
| 400 | `SERIAL_SHORTFALL_MISMATCH` | Named serials disagree with the loss |
| 400 | `SERIAL_MISMATCH` | Other invalid stock-level serial assignment |
| 400 | `UOM_QTY_NOT_REPRESENTABLE` | Final converted physical quantity cannot be represented exactly |
| 400 | `UOM_QTY_NOT_DIVISIBLE` | Fractional result for an indivisible physical item |
| 400 | `UOM_QTY_OVERFLOW` | Converted quantity exceeds the supported range |
| 400 | `UOM_FACTOR_MISMATCH` | Supplied factor conflicts with authoritative conversion |
| 400 | `UOM_BASE_QTY_MISMATCH` | Supplied base quantity conflicts with server calculation |
| 400 | `UOM_SNAPSHOT_INVALID` | Required source conversion snapshot is unverifiable |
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
| 400 | `INVALID_DOCUMENT_STATE` | Existing document transition is prohibited |
| 400 | `IMPORT_ENTITY_NOT_SUPPORTED` | Unsupported direct inventory history import |
| 409 | `BRANCH_MISMATCH` | Warehouse and required branch stamps disagree |
| 409 | `IDEMPOTENCY_CONFLICT` | Existing operation identity has different contents |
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
3. Existing document eligibility, idempotency and unit snapshot requirements.
4. Quantity, monetary and allocation structure validation.
5. Authoritative ledger and batch reconciliation.
6. Explicit batch eligibility and remaining original allocation entitlement.
7. Automatic allocation availability and negative-stock authority.
8. Persistence and accounting completion.

For automatic allocation, use the relevant specific blocked-stock reason when excluded quantities explain the shortage. An ordinary aggregate shortage uses `INSUFFICIENT_STOCK`. A shortage involving multiple incompatible blocked classifications uses `BATCH_NO_ELIGIBLE_STOCK`.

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

It records the movement, source document and line, batch, signed physical effect, resulting batch quantity and applicable original allocation.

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

It carries no fabricated expiry, supplier or manufacturing information. Positive quantities appear in inventory review according to Q3.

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
| 11a | `items` and applicable station 6.1 configuration locks | Ascending item identifier and established conversion order |
| 11b | `warehouse_stock` | Ascending `(item_id, warehouse_id)` within the tenant |
| 11c | Batch position and missing-key serialization | Ascending `(item_id, warehouse_id, canonical_batch_number, batch_id)` |
| 11d | Applicable allocation entitlement, batch reservation and serial locks | Deterministic source and physical identity order consistent with existing serial operations |
| 12 | `tenant_usage` | Includes implicit `track_storage` effects |
| 13 | `fiscal_years`, then `chart_of_accounts` | Existing station 6.2 valuation and GL ordering |

The proposed placement of the batch-specific locks is a technical integration requirement for the implementation plan. Existing station 6.1 and serial lock placement must be verified against the integrated code before implementation.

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
| Return versus void | Original `12.000` sale worth `4.200 KWD` | Combined restoration cannot exceed `12.000` or the original financial entitlement |
| Quarantine versus sale | Explicit L1 sale competes with quarantine | A valid serial order. A committed quarantine prevents later ordinary consumption |
| Opposite transfers | A and B transfer the same item simultaneously in opposite directions | Conserved combined quantity, correct branch stamps and no deadlock |
| Count versus sale and return | Balance returns to its original numeric value after intervening postings | `409 STALE_STOCK_COUNT` |
| Opposite item ordering | Two documents contain the same items in reverse input order | Canonical locking, correct combined balances and no deadlock |

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001** — Every accepted physical purchase of a batch-tracked item has complete batch allocation for 100% of its received base quantity.
- **SC-002** — Every accepted sale of a tracked item can identify the physical batches consumed or the explicitly authorised deficit involved.
- **SC-003** — Zero ordinary sales, order fulfilments or ingredient deductions consume expired or quarantined physical batches in the acceptance suite.
- **SC-004** — All eligible multi-batch sales follow the selected picking policy, including equal-expiry and repeated-item scenarios.
- **SC-005** — After every accepted operation, the difference between operational batch quantities and warehouse physical quantity is exactly `0.000` base units.
- **SC-006** — Every positive dated batch within the seven-day warning window appears in the authorised warning results. Zero depleted batches appear as actionable expiry warnings.
- **SC-007** — Every accepted linked return or reversal restores or removes the correct original batch quantities without exceeding its remaining entitlement.
- **SC-008** — All supported purchase, sale, transfer and compensation examples retain their exact expected KWD amounts. Batch splitting introduces `0.000 KWD` additional commercial rounding error.
- **SC-009** — Existing warehouse stock quantities and financial balances remain unchanged by migration and repeated activation.
- **SC-010** — All twenty inherited stock writer acceptance cases pass for tracked and untracked inventory.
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
| VII. Spec-Driven Delivery | Resolve owner questions before planning and apply the heavy-tier delivery pipeline |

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
- A valid positive shelf life is calculated from manufacturing information when an explicit expiry is absent.
- Existing receipt, sale, adjustment, transfer, return and financial permissions remain authoritative.
- The suggested deficit representation and exact batch lock placement are technical design assumptions for PM verification.
- Recommended owner options define provisional behaviour until the three decisions below are recorded.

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

## Owner questions

The following three business decisions remain open. Recommended options appear first. Existing station 6.1 and 6.2 owner decisions remain binding.

### Q1 — How should sales select batches?

**[NEEDS CLARIFICATION]** Should checkout always enforce automatic FEFO, or may authorised employees select the physical batch actually picked?

**Context**

L1 contains `10.000` bottles expiring in three days. L2 contains `14.000` expiring in 22 days. A customer buys `4.000` bottles for `1.400 KWD`.

| Option | Behaviour | Concrete result |
|---|---|---|
| **A — Automatic FEFO with explicit selection when needed. Recommended** | Automatically select the earliest eligible expiry. Permit an authorised user to identify a different eligible batch and retain the selection in history | Default sale leaves L1 `6.000` and L2 `14.000`. Explicitly selecting L2 leaves L1 `10.000` and L2 `10.000`. Both charge `1.400 KWD` |
| B — Strict FEFO | Always consume the earliest eligible batch. No manual substitution | Every ordinary sale leaves L1 `6.000` and L2 `14.000`. The cashier cannot record four physically picked L2 bottles |
| C — Mandatory manual selection | Require batch selection on every tracked sale | The cashier must choose the batch before completing the `1.400 KWD` checkout |

**Recommendation**

Option A keeps ordinary checkout fast while allowing the recorded allocation to match the goods actually handed to the customer.

**Decision**: Pending owner response.

### Q2 — Which expiry rules should apply?

**[NEEDS CLARIFICATION]** Must every newly received tracked batch have a known expiry, and is the printed expiry date itself a permitted selling day?

**Context**

A supermarket receives `24.000` bottles for `6.000 KWD`. One batch expires on `2026-12-19`. The local date is `2026-12-19`. A customer wants four bottles for `1.400 KWD`.

| Option | Behaviour | Concrete result |
|---|---|---|
| **A — Require expiry and allow sale through the printed date. Recommended** | Require an explicit or reliably calculated expiry. Block ordinary sale beginning the next local calendar day | The `1.400 KWD` sale succeeds on December 19. On December 20 it returns `409 BATCH_EXPIRED`. A new undated receipt returns `400 BATCH_EXPIRY_REQUIRED` |
| B — Permit batches without expiry | Dated batches follow option A. Undated identified batches remain eligible after dated batches and appear separately for review | An undated `6.000 KWD` carton can be received and sold, but the system cannot provide an expiry warning for it |
| C — Require expiry and block on the printed date | Require expiry and exclude the batch from ordinary sale starting at local midnight on the printed date | The `1.400 KWD` sale is already blocked on December 19. The last permitted selling date is December 18 |

**Recommendation**

Option A gives staff a predictable calendar rule and prevents newly received stock from silently losing expiry protection.

Under every option, expired physical stock remains visible. Neither expiry nor the warning itself removes stock or creates a financial write-off.

**Decision**: Pending owner response.

### Q3 — May existing unidentified stock be sold after migration?

**[NEEDS CLARIFICATION]** Should existing stock assigned to the unknown batch remain unavailable until identified, or should the merchant be allowed to sell it during transition?

**Context**

An existing merchant has `24.000` bottles worth `6.000 KWD`. No reliable batch record exists. The cashier attempts to sell `4.000` bottles for `1.400 KWD`.

| Option | Behaviour | Concrete result |
|---|---|---|
| **A — Require identification before sale. Recommended** | Preserve the full quantity in unknown. Require an authorised employee to identify the lot and expiry before ordinary sale | The first checkout returns `409 BATCH_IDENTIFICATION_REQUIRED`. After identifying four valid bottles, the `1.400 KWD` sale succeeds and unknown retains `20.000` |
| B — Allow unknown stock after identified eligible batches | Consume identified eligible stock first. Permit remaining demand to use unknown stock with a visible warning and traceable allocation | The sale succeeds for `1.400 KWD`, unknown falls to `20.000`, and expiry protection cannot be guaranteed for those four bottles |
| C — Allow a controlled transition period | Permit authorised sale of unknown stock for seven tenant-local calendar days after activation. Require identification afterwards | During the transition the `1.400 KWD` sale may succeed. After the seventh day remaining unknown stock is blocked pending identification |

**Recommendation**

Option A preserves physical stock and prevents the application from treating unidentified historical quantities as safe for sale. Merchants can identify stock in stages without creating additional purchases, physical warehouse movements or accounting vouchers.

**Decision**: Pending owner response.
