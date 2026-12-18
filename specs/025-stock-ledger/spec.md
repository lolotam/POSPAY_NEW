# 025 — Stock ledger with running balance

**Feature Branch**: `025-stock-ledger`  
**Created**: 2026-12-19  
**Status**: Draft — owner decisions pending  
**Station**: 6.2 — Inventory  
**Tier**: Heavy  
**Dependency**: Station 6.1, spec 018 — item base units (not merged)  
**Repository baseline**: `083af2a0`

## Scope

Every change to the physical quantity of an item in a warehouse produces an immutable stock movement with the balance immediately after that movement.

The stock ledger answers three questions for any item and warehouse:

- How much stock was on hand before a movement?
- What changed it, by how much, and against which document?
- How much stock remained immediately afterwards?

`warehouse_stock.current_stock` remains the operational on-hand balance. `stock_movements` becomes its independently verifiable history.

The PRD gap is recorded in `docs/pospay/PRD_GAP_ANALYSIS.md` under *Units, locations, stock ledger*.

### Current state

`src/lib/db/schema.ts` defines:

- `warehouse_stock` at line 1011, with one row per tenant, warehouse and item, enforced by `idx_warehouse_stock_unique`.
- `stock_movements` at line 2044, with tenant, nullable warehouse, required branch, item, movement type, quantity, reference, notes, actor, cost centre and creation time.
- `stock_movement_type` with `in`, `out` and `adjustment`.

Both stock quantities use `numeric(12,3)`. Movements have no running balance or authoritative posting order.

The current writers also have several inconsistencies that this station must close:

- Item creation can establish non-zero stock without a movement.
- Manual subtraction records a negative `out` quantity, while most other writers record a positive `out` quantity.
- Bulk adjustments and stock takes record absolute variances, losing the direction of a shortage.
- Some deduction paths clamp stock to zero while recording the entire requested deduction.
- Purchase deletion removes the purchase's historical movements, including its reversal.
- The existing stock audit reconstructs balances from inconsistent quantity signs and tolerates a difference of exactly `0.001`.

## User Scenarios & Testing

### User Story 1 — Follow an item's stock history (Priority: P1)

As an inventory manager, I want each movement to show the resulting balance so I can explain the stock currently held in a warehouse.

**Why this priority** — A running balance is the central requirement of station 6.2.

**Independent test** — Create an item with opening stock, receive a purchase, sell part of it and apply a stock correction. Inspect the movement history and compare it with the warehouse balance.

**Acceptance scenarios**

1. **Given** opening stock of `10.000` units, **when** a purchase adds `5.250`, **then** the purchase movement shows a balance of `15.250`.
2. **Given** stock of `15.250`, **when** a sale consumes `2.125`, **then** the sale movement shows `13.125`.
3. **Given** stock of `13.125`, **when** a stock take establishes `12.000`, **then** the adjustment records `-1.125` and the balance becomes `12.000`.
4. **Given** these movements, **when** the manager filters the history to sales only, **then** the sale still shows its original balance of `13.125`.

### User Story 2 — Trust stock during simultaneous transactions (Priority: P1)

As a cashier or warehouse operator, I want concurrent stock operations to produce a single, consistent history.

**Why this priority** — Concurrent sales, receipts and transfers must never overwrite one another's balances.

**Independent test** — Submit two sales against the same warehouse and item from separate database connections.

**Acceptance scenarios**

1. **Given** `10.000` units, **when** concurrent sales consume `3.000` and `4.000`, **then** the balances are either `7.000` followed by `3.000`, or `6.000` followed by `3.000`.
2. **Given** `5.000` units and negative stock prohibited, **when** two sales each request `4.000`, **then** exactly one succeeds, the final stock is `1.000`, and exactly one outgoing movement exists.
3. **Given** a movement insert fails, **when** its transaction ends, **then** the corresponding stock change and dependent document changes are rolled back.
4. **Given** two simultaneous first receipts for an item without a warehouse stock row, **when** both succeed, **then** one stock row exists and its balance equals both receipts combined.

### User Story 3 — Explain transfers, returns and reversals (Priority: P1)

As a warehouse manager, I want each physical stock change recorded against the correct location and business document.

**Why this priority** — A transfer or reversal can produce several related movements across different warehouses and branches.

**Independent test** — Ship a transfer, receive it short, then process a separate sale and its return.

**Acceptance scenarios**

1. **Given** warehouse A holds `20.000` and warehouse B holds `5.000`, **when** A ships `6.000`, **then** A records an outgoing balance of `14.000`. B remains at `5.000` until receipt.
2. **When** B receives all `6.000`, **then** its incoming balance is `11.000`.
3. **When** B instead receives `5.000` with a documented transit loss of `1.000`, **then** the receipt movement shows `11.000`, the loss adjustment shows `10.000`, and B holds `10.000`.
4. **Given** a sale consumed `2.000`, **when** the customer returns `1.000`, **then** the return appends an incoming movement of `1.000`. The original sale movement remains unchanged.
5. **Given** a completed transfer, **when** stock must be sent back, **then** the existing reverse-transfer workflow produces new movements.

### User Story 4 — Reconcile stock and investigate discrepancies (Priority: P1)

As an owner or auditor, I want to detect discrepancies between warehouse balances and the stock ledger.

**Why this priority** — A ledger must expose missing or inconsistent stock changes.

**Independent test** — Run the existing stock audit against a balanced fixture and a fixture containing deliberate discrepancies.

**Acceptance scenarios**

1. **Given** a consistent ledger, **when** reconciliation runs, **then** it reports no balance mismatch.
2. **Given** a latest ledger balance of `10.000` and warehouse stock of `9.999`, **when** reconciliation runs, **then** it reports a discrepancy of `-0.001`.
3. **Given** an incorrect intermediate balance followed by a correct final balance, **when** reconciliation runs, **then** it identifies the broken movement.
4. **Given** a warehouse with stock but no ledger opening or subsequent movement, **then** reconciliation identifies the missing history.
5. **Given** a discrepancy, **when** an authorised operator corrects it, **then** the correction is traceable and every earlier movement remains unchanged.

### User Story 5 — Preserve existing inventory history (Priority: P1)

As an existing tenant, I want the ledger introduced without changing my physical stock or inventing historical balances.

**Why this priority** — Existing tenants already have stock and movement records created under different posting conventions.

**Independent test** — Apply the migration to fixtures containing complete history, incomplete history, opening stock without movements, and movements without warehouse identifiers.

**Acceptance scenarios**

1. **Given** an item with `25.000` on hand and no movements, **when** the migration completes, **then** it has one opening balance of `25.000`.
2. **Given** historical movements with ambiguous adjustment directions, **then** the migration preserves those movements and clearly identifies any unavailable historical balances.
3. **Given** a migrated warehouse balance, **when** the migration's data operation is repeated, **then** no duplicate opening movement or additional stock is created.
4. **Given** a historical movement with a null warehouse, **then** it remains visible as legacy history and cannot affect another warehouse's balance.

---

## Requirements

### A. Ledger identity and quantity rules

- **FR-001**: The system MUST maintain a separate running balance for each combination of `tenant_id`, `warehouse_id` and `item_id`.
- **FR-002**: Every newly posted physical stock movement MUST carry `balance_after` at `numeric(12,3)` precision.
- **FR-003**: Every ledger quantity and balance MUST use the item's base unit established by station 6.1. A transaction expressed in an alternative unit MUST be converted exactly once before stock posting.
- **FR-004**: The server MUST determine the balance from locked warehouse stock. Client-provided balances MUST never determine the resulting balance.
- **FR-005**: Quantity calculations MUST use exact decimal arithmetic at three decimal places. Floating-point arithmetic and currency-specific rounding MUST NOT determine stock quantities.
- **FR-006**: The system MUST apply one canonical movement convention to all new postings.

| Movement type | Stored quantity | Effect on balance |
|---|---:|---:|
| `in` | Positive magnitude | Add quantity |
| `out` | Positive magnitude | Subtract quantity |
| `adjustment` | Signed difference | Add signed difference |
| Opening balance | Signed opening quantity | Establish initial balance |

- **FR-007**: An absolute stock correction MUST record the difference between the requested final quantity and the locked current quantity.
- **FR-008**: The following invariant MUST hold for consecutive movements within the same ledger.

**Balance after = previous balance after + signed stock change**

- **FR-009**: The first ordinary movement of a newly created, zero-stock warehouse item MAY start from an implicit zero. A non-zero initial quantity MUST have an explicit opening movement.
- **FR-010**: Each movement MUST have a deterministic, unique posting position within its ledger. Creation timestamps and random UUIDs alone MUST NOT determine posting order.
- **FR-011**: Each movement MUST preserve its source reference, posting time, branch, actor where available, and applicable cost centre. Reversals MUST remain traceable to the original operation.
- **FR-012**: Quantity overflow, invalid precision and an unavailable base-unit conversion MUST refuse the operation without a partial stock change.

### B. Atomic stock posting

- **FR-013**: Every successful change to `warehouse_stock.current_stock` MUST have corresponding ledger movements in the same transaction.
- **FR-014**: All physical stock writers MUST use one shared posting contract for locking, quantity validation, balance computation and movement insertion.
- **FR-015**: The transaction MUST lock the relevant `warehouse_stock` row before inserting a movement.
- **FR-016**: A missing stock row MUST be established safely under concurrent creation. The existing unique warehouse-stock identity MUST remain enforced.
- **FR-017**: A failed movement insertion MUST roll back its stock change. A failed stock change MUST produce no movement.
- **FR-018**: An existing operation's retry or repeated submission MUST preserve its current idempotency guarantees. No physical stock change may be applied twice for the same completed operation.
- **FR-019**: Repeated item lines within one document MUST preserve each legitimate stock effect and produce a continuous balance sequence.
- **FR-020**: An operation that changes only reservation quantities, minimum stock, reorder quantity or bin location MUST NOT create a physical movement.
- **FR-021**: A zero physical change MUST NOT create a movement, except for an explicitly required migration opening.
- **FR-022**: Services and items excluded from physical stock tracking MUST retain their existing stock guards.
- **FR-023**: Bulk operations MAY retain their existing per-line validation behaviour. A failed line MUST never leave its stock change committed without its movement.

### C. Existing writer coverage

The following inventory is based on repository searches for Drizzle writes, raw SQL writes, shared posting helpers and tenant-deletion paths at `083af2a0`.

Paths beginning with `api/` are relative to `src/app/`. Paths beginning with `lib/` are relative to `src/`.

| ID | Existing writer | Current responsibility | Required ledger behaviour |
|---|---|---|---|
| W01 | `api/items/route.ts` | Creates warehouse stock with the item's initial quantity | Append opening movement for non-zero initial stock |
| W02 | `api/warehouses/[id]/stock/route.ts` | Creates stock rows, changes settings, adds, subtracts and sets quantities | Record every physical change with consistent signs |
| W03 | `api/stock-adjustments/bulk/route.ts` | Sets quantities in bulk | Record signed differences, including shortages |
| W04 | `api/stock-takes/[id]/complete/route.ts` | Applies counted quantities | Derive the signed difference from locked stock |
| W05 | `api/stock-transfers/[id]/route.ts` | Approves, reserves, ships, receives, records transit losses and cancels transfers | Preserve separate warehouse balances and ordered transfer legs |
| W06 | `lib/sales/sale-finalisation.ts` | `finaliseSaleLineStock` deducts sales and restores customer returns | Append the corresponding `out` or `in` movement |
| W07 | `api/sales/[id]/route.ts` | Voids sales, restores stock and restores applicable reservations | Append compensating stock movements |
| W08 | `lib/pos/split-issuance.ts` | `deductOrderRecipes` consumes ingredients, `reserveSerialShare` changes reservations | Record ingredient consumption once, exclude reservation-only updates |
| W09 | `api/layaways/[id]/complete/route.ts` | Deducts stock on layaway completion | Append outgoing sale movements |
| W10 | `api/sales-orders/[id]/route.ts` | Reserves and releases stock | Preserve reservation-only behaviour |
| W11 | `api/sales-orders/[id]/create-invoice/route.ts` | Deducts fulfilled stock and releases reservations | Append physical outgoing movements once |
| W12 | `api/purchase-orders/[id]/receive/route.ts` | Receives goods into warehouse stock | Append incoming movements |
| W13 | `api/purchase-orders/[id]/create-invoice/route.ts` | Optionally adds received quantities to stock | Append incoming movements only when stock is actually updated |
| W14 | `api/purchase-receipts/[id]/route.ts` | Reverses accepted quantities on cancellation | Append outgoing compensating movements |
| W15 | `api/purchases/[id]/route.ts` | Submits, cancels and deletes eligible purchases, including historical movement deletion | Preserve originals and append reversals where required |
| W16 | `api/purchases/[id]/return/route.ts` | Deducts supplier returns | Append outgoing return movements |
| W17 | `api/work-orders/[id]/invoice/route.ts` | Deducts invoiced parts | Append outgoing part movements |
| W18 | `api/work-orders/[id]/route.ts` | Restores parts on cancellation | Append incoming compensating movements |
| W19 | `api/warehouses/[id]/route.ts` | Deletes warehouse stock rows during warehouse deletion | Preserve ledger integrity and refuse deletion where history must remain |
| W20 | `lib/billing/delete-tenant.ts` | Deletes movements and warehouse stock during privileged tenant erasure | Preserve the existing authorised tenant-erasure boundary |

Additional entry points and shared contracts:

| Path | Relationship to the ledger |
|---|---|
| `src/app/api/sales/route.ts` | Calls sale finalisation and split-issuance helpers |
| `src/app/api/restaurant-orders/[id]/route.ts` | Calls sale finalisation and recipe deduction |
| `src/lib/branches/inserts.ts` | `stockMovementInsert` supplies the existing branch-stamped insert contract |
| `src/app/api/stock-movements/route.ts` | Existing movement-history reader |
| `src/lib/audit/stock-audit.ts` | Existing reconciliation and negative-stock checks |
| `src/lib/reports/inventory.ts` | Movement reporting |
| `src/app/api/export/route.ts` | Movement exports |
| `src/lib/import-export/entity-config.ts` | Movement export fields and existing import prohibition |

Historical migration writers are `drizzle/0031_audit_fixes.sql`, `drizzle/0032_stock_reservation_refunds_timezone.sql` and `drizzle/0143_branch_operations.sql`. Applied migrations remain unchanged.

Test fixtures and database setup helpers are outside the runtime writer inventory. Their stock and movement fixtures MUST be updated where necessary to satisfy the new posting contract and test legacy migration behaviour.

- **FR-024**: Every runtime writer W01–W20 MUST be covered by the posting contract or have an explicitly documented reservation, metadata, deletion or privileged-erasure exception.
- **FR-025**: The implementation MUST repeat the writer search after rebasing onto station 6.1 and include any newly introduced or relocated writers.
- **FR-026**: Direct movement imports MUST remain disabled. Importing or creating an item with physical opening stock MUST obey the same ledger rules.

### D. Concurrency and lock order

`docs/pospay/LOCK_ORDER.md` remains authoritative.

- **FR-027**: Stock operations MUST preserve the global lock order, taking only the locks required by the operation.

| Order | Resource |
|---:|---|
| 1 | `pos_opening_entries` |
| 2 | POS branch-bills advisory locks |
| 3 | Salon service-deposit advisory lock |
| 4 | `restaurant_orders`, `sales_orders` |
| 5 | `work_orders` |
| 6 | `sales` |
| 7 | `users` |
| 8 | `customers` |
| 9 | `gift_cards` |
| 10 | Document-number counter advisory lock |
| 11 | `items`, then `warehouse_stock` |
| 12 | `tenant_usage`, including storage-trigger effects |
| 13 | Fiscal-year and general-ledger account locks |

- **FR-028**: A multi-item or multi-warehouse operation MUST determine all affected stock keys before posting its first movement. It MUST acquire item locks in ascending item identifier order, followed by warehouse-stock locks in a common deterministic order of `item_id`, then `warehouse_id`.
- **FR-029**: Every affected existing `warehouse_stock` row MUST be locked with `FOR UPDATE` before its balance is read for posting.
- **FR-030**: Missing-row creation MUST be serialised consistently with existing-row locking. A missing row MUST NOT introduce an inverted lock order through its insert trigger.
- **FR-031**: Movement insertion and other tracked inserts MUST account for the `track_storage` trigger on `tenant_usage`. No transaction may acquire a later stock lock after taking the storage lock for an earlier stock line.
- **FR-032**: Posting order MUST follow the serialised stock changes, including multiple changes committed in one transaction.
- **FR-033**: No stock writer may acquire general-ledger account locks before the stock locks required by that transaction.
- **FR-034**: Existing writer paths that violate this order MUST be corrected within their affected posting paths. This includes reviewing purchase-order invoicing, which currently posts purchase GL entries before its optional stock update.
- **FR-035**: A deadlock, timeout or transaction rollback MUST leave no partial stock posting.

A stock operation MUST NOT introduce a new global lock shared by unrelated tenants, warehouses or items.

### E. Historical backfill and opening balances

- **FR-036**: A new numbered migration MUST introduce the ledger fields and establish an opening baseline for existing warehouse stock.
- **FR-037**: The migration MUST preserve every existing `warehouse_stock.current_stock` value, including fractional and negative quantities.
- **FR-038**: Opening movements MUST be identifiable through a dedicated reference such as `opening_balance`. They MUST be distinguishable from ordinary receipts and manual adjustments.
- **FR-039**: Each migrated stock key MUST receive at most one opening baseline. Re-running the data operation MUST produce the same result.
- **FR-040**: Existing movement IDs, source references, timestamps, quantities and actor information MUST be preserved.
- **FR-041**: Historical balances MUST follow the policy selected in Q1. The migration MUST distinguish verified or reconstructed balances from unavailable legacy balances.
- **FR-042**: Historical movements with `warehouse_id IS NULL` MUST NOT be assigned to a default warehouse by assumption. They MUST remain identifiable and separately reportable.
- **FR-043**: All post-cutover physical movements MUST require a valid warehouse, posting position and balance. Legacy exceptions MUST NOT allow new incomplete movements.
- **FR-044**: A warehouse-stock row with a non-zero quantity and no historical movements MUST receive an opening equal to its current quantity.
- **FR-045**: Migration and ordinary posting MUST have a consistent cutover boundary. A concurrent stock change MUST be captured exactly once.
- **FR-046**: Opening movements MUST NOT create cash, supplier balances, accounting vouchers, revenue, expenses or additional inventory value.
- **FR-047**: The migration MUST follow Constitution IV. Its number is assigned by the PM in merge order, its journal entry is contiguous, and it runs inside the existing migration transaction. The PR MUST disclose the data change and affected records.

#### Historical reconstruction example

Where reconstruction is selected and all movement directions are reliable:

| Historical entry | Signed effect | Balance after |
|---|---:|---:|
| Reconstructed opening | `+10.000` | `10.000` |
| Purchase | `+8.000` | `18.000` |
| Sale | `-3.000` | `15.000` |
| Customer return | `+1.000` | `16.000` |

The verified current stock is `16.000`. The historical net change is `+6.000`. The implied opening is `10.000`.

An adjustment stored as an absolute magnitude without reliable evidence of its direction cannot safely participate in that calculation.

### F. Reconciliation and audit

- **FR-048**: Extend `src/lib/audit/stock-audit.ts` to reconcile each warehouse-stock key against the latest authoritative ledger balance.
- **FR-049**: Reconciliation MUST compare exact three-decimal quantities. A difference of `0.001` is a discrepancy.
- **FR-050**: Reconciliation MUST independently verify movement continuity from the opening baseline through every subsequent posting.
- **FR-051**: The audit MUST detect all of the following:
  - Warehouse stock without a required ledger baseline or movement history.
  - Ledger history without its expected warehouse-stock row.
  - Latest balance differing from `current_stock`.
  - An intermediate balance inconsistent with its predecessor and movement quantity.
  - Duplicate posting positions or duplicate opening baselines.
  - Post-cutover movements missing a warehouse, balance or posting position.
  - Historical movements whose warehouse or balance cannot be established.
- **FR-052**: Each discrepancy MUST identify the tenant-scoped item, warehouse, expected balance, actual balance, signed difference and relevant movement where available.
- **FR-053**: Reconciliation MUST read a consistent snapshot so an in-progress transaction cannot create a false mismatch.
- **FR-054**: The audit MUST be read-only. A discrepancy MUST NOT silently rewrite either stock or movement history.
- **FR-055**: Negative-stock findings MUST remain separate from ledger mismatches. A negative warehouse balance can be mathematically consistent with its ledger.
- **FR-056**: Existing sale, purchase, stock and accounting audits MUST recognise legitimate compensating movements and migration openings. A properly reversed document MUST NOT be classified as an unexplained orphan solely because it was voided or cancelled.
- **FR-057**: Audit result limits MUST NOT silently exclude stock keys from reconciliation. Counts and any truncated result set MUST be distinguishable.

### G. Immutability and tenant isolation

- **FR-058**: `stock_movements` MUST be append-only for `app_user`. Effective database privileges MUST permit the required `SELECT` and `INSERT` operations and deny `UPDATE`, `DELETE` and `TRUNCATE`.
- **FR-059**: The migration MUST explicitly account for the broad application-role grants introduced by `drizzle/0073_rls_app_role.sql`.
- **FR-060**: A correction, cancellation or void MUST append a compensating movement. It MUST NOT edit, replace or delete the original movement.
- **FR-061**: Purchase deletion MUST cease deleting movement history. The document policy is subject to Q3.
- **FR-062**: Ordinary warehouse or item deletion MUST NOT erase ledger history or leave an unexplained missing stock key.
- **FR-063**: The existing privileged tenant-erasure workflow MUST remain isolated from ordinary application privileges. This station grants no new tenant-erasure authority.
- **FR-064**: Both stock tables MUST retain enabled and forced RLS. Every tenant read and write MUST also filter explicitly by tenant.
- **FR-065**: Warehouse, item, branch, actor and document references MUST belong to the current tenant and the applicable user scope.
- **FR-066**: The branch recorded on a movement MUST be the branch of the affected warehouse at posting time. A transfer MUST stamp each leg independently.
- **FR-067**: A user with access to one branch MUST NOT obtain another branch's stock history, opening balances, reconciliation results or export data.
- **FR-068**: The system MUST reject incomplete or inconsistent new ledger entries at the database boundary. Ordinary application access MUST NOT provide an alternative path for creating legacy exceptions.

### H. Movement history and reporting

- **FR-069**: The existing stock-movements history MUST expose the balance after each movement, its base unit and the direction of its physical effect.
- **FR-070**: The existing movement API, inventory report and stock-movement export MUST expose consistent balance information.
- **FR-071**: Search, date filters, movement-type filters and pagination MUST preserve the stored balance. They MUST NOT recalculate a running balance from the visible subset.
- **FR-072**: The history MUST offer a deterministic order for movements of the same warehouse and item, including movements sharing a timestamp.
- **FR-073**: Legacy movements without a reliable balance MUST display an explicit unavailable state. They MUST NOT display a fabricated zero.
- **FR-074**: Opening balances MUST be identifiable in history and exports and excluded from ordinary purchase, sales, waste and operational turnover totals.
- **FR-075**: The existing `manageInventory` permission and applicable branch scope MUST remain enforced.
- **FR-076**: Changed screens MUST support Arabic RTL and English LTR, Latin digits, tenant date settings and the responsive requirements of Constitution V. Components touched by this station follow the existing ui-sdk migration rule.

## Key Entities

| Entity | Responsibility | Relevant attributes |
|---|---|---|
| Warehouse stock | Current operational quantity for one warehouse item | Tenant, warehouse, item, current stock, reserved stock |
| Stock movement | Immutable record of a physical quantity change | Tenant, warehouse, branch, item, type, quantity, balance after, posting position, reference, actor, timestamp |
| Opening balance | Establishes the authoritative starting quantity | Stock key, opening quantity, balance after, baseline origin, posting boundary |
| Item base unit | Defines the unit in which stock quantities are maintained | Item, tenant, base unit established by station 6.1 |
| Source document | Explains why the movement occurred | Reference type, reference ID, applicable source line or reversal identity |
| Reconciliation finding | Describes an inconsistency without modifying stock | Stock key, movement identity, expected balance, actual balance, difference, finding type |

No separate stock-ledger table is required. The existing `stock_movements` table is the ledger.

## Edge Cases

### Transfers

Shipment and receipt are separate physical events. The source balance changes on shipment. The destination balance changes on receipt.

The existing `stock_transfer_loss` convention is preserved. A short receipt posts the full incoming transfer quantity followed by a signed negative transit-loss adjustment. Each movement has its own running balance.

Cancelling an approved transfer releases reservations without a physical movement. Cancelling an in-transit transfer restores shipped stock and reverses any applicable partial receipt through compensating entries.

### Reserved stock

`balance_after` represents physical stock on hand.

| Event | Current stock | Reserved stock | Available stock | Ledger effect |
|---|---:|---:|---:|---|
| Starting position | `10.000` | `0.000` | `10.000` | Opening `10.000` |
| Reserve | `10.000` | `3.000` | `7.000` | None |
| Fulfil reservation | `7.000` | `0.000` | `7.000` | Out `3.000`, balance `7.000` |

Existing hold, serial-number and reservation availability rules remain applicable.

### Returns and reversals

Customer returns increase physical stock. Supplier returns decrease physical stock. Partial returns record only the accepted quantity.

A cancellation or void reverses only the stock effects that actually occurred. A repeated cancellation cannot restore or deduct the same quantity twice.

### Negative stock

A movement MUST record the exact stock change applied. Recording a deduction of `5.000` while reducing stock from `2.000` to zero is prohibited.

The behaviour when the requested deduction exceeds stock is subject to Q2.

Existing negative balances encountered during migration remain unchanged and separately auditable.

### Null warehouse rows

Existing null-warehouse movements remain legacy history. They do not contribute to any warehouse's authoritative balance without reliable warehouse attribution.

New physical movements require a warehouse.

### Stock takes and concurrent sales

A stock take records the difference from the locked stock at completion. If stock changed after counting, the system MUST detect the stale count and require resolution before applying a correction that would silently overwrite an intervening movement.

### Repeated items and unit conversion

Two valid lines for the same item produce consecutive stock effects. A retry of the same completed operation produces none.

An alternative unit is converted once using station 6.1. Historical movements MUST NOT be reinterpreted using a later conversion factor.

### Money and quantity precision

KWD amounts retain three-decimal currency precision under Constitution II. Stock quantities are independent of monetary rounding.

For example, selling `1.500` kg at `2.500 KWD` per kg produces a line amount of `3.750 KWD` and decreases stock by `1.500` kg.

An opening balance, reconciliation or ledger backfill cannot change that sale amount.

### Legacy warehouse without movements

A warehouse item with an existing quantity of `8.000` and no movement history receives an opening of `8.000`. Its next sale of `1.250` produces a balance of `6.750`.

### Warehouse deletion

A warehouse with zero current stock can still have material historical movements. Deletion MUST preserve the historical identity and reconciliation integrity of those movements. Existing deactivation behaviour should be used where deletion would break history.

## Success Criteria

### Measurable Outcomes

- **SC-001**: 100% of successful physical stock changes across W01–W18 have matching ledger effects.
- **SC-002**: 100% of post-cutover physical movements carry a valid warehouse, base-unit quantity, posting position and balance after.
- **SC-003**: Replaying every authoritative ledger from its opening produces exactly the recorded warehouse quantity, with zero tolerance at three decimal places.
- **SC-004**: Concurrent successful operations preserve every accepted quantity exactly once and produce a continuous balance sequence.
- **SC-005**: Concurrent opposing transfers and multi-item operations complete without a lock-order deadlock in the acceptance scenarios.
- **SC-006**: Failed stock operations produce zero unmatched movements and zero unmatched warehouse-stock changes.
- **SC-007**: Application-role attempts to update, delete or truncate ledger history are refused.
- **SC-008**: Two-tenant and cross-branch tests demonstrate zero unauthorised movement reads, writes, exports or reconciliation disclosures.
- **SC-009**: The migration preserves 100% of pre-existing warehouse quantities and historical movement records.
- **SC-010**: Repeating the backfill creates zero duplicate openings.
- **SC-011**: Reconciliation detects every seeded discrepancy, including `0.001` differences and incorrect intermediate balances.
- **SC-012**: Reservation-only changes create zero physical movements.
- **SC-013**: Movement history, reports and exports return identical balances for the same movement, independently of filters and pagination.
- **SC-014**: Introducing the ledger produces zero changes to existing sale totals, supplier balances, cash balances and GL amounts for equivalent successful transactions.

## Acceptance

### PGlite

Database-backed `*.pglite.test.ts` coverage MUST include:

- Two tenants with stock and movements in multiple branches.
- Opening stock at item creation.
- Manual add, subtract and set.
- Positive and negative bulk adjustments.
- Stock-take shortages, surpluses and stale counts.
- Sales, customer returns, sale voids and repeated requests.
- Layaway completion and sales-order fulfilment.
- Restaurant ingredient consumption and split-bill completion.
- Purchase receipt, submission, cancellation, supplier return and eligible deletion.
- Work-order invoicing and cancellation.
- Transfer approval, shipment, receipt, transit loss and cancellation.
- Reservation changes without physical movements.
- Initial receipt into a missing stock row.
- Fractional quantities and precision boundaries.
- Historical migration with reliable, ambiguous and null-warehouse movements.
- Migration idempotency and unchanged warehouse quantities.
- Application-role immutability and RLS enforcement.
- Reconciliation against intentionally inconsistent fixtures.
- Transaction rollback after movement insertion failure.

Every corrected existing defect MUST have a regression test demonstrating the previous incorrect behaviour.

### Real PostgreSQL concurrency

Use `*.pg.test.ts` against local throwaway PostgreSQL 18 only for genuine concurrency races.

| Race | Required outcome |
|---|---|
| Sale versus sale | Serialised deductions and correct final balance |
| Sale versus purchase receipt | Both accepted effects retained |
| Sale versus stock take | No silently overwritten stock change |
| Concurrent first receipts | One warehouse-stock row and continuous history |
| Opposing warehouse transfers | No `40P01` lock-order deadlock |
| Multi-item documents in opposite input order | Deterministic locking and complete balances |
| Stock posting followed by GL refusal | Full rollback |
| Reconciliation during posting | No false discrepancy from a partially observed transaction |

### Delivery gates

The four project gates MUST pass before review:

- `npx tsc --noEmit --incremental false -p .`
- `npx eslint .`
- `npm run validate:migrations`
- `npx jest --ci`

The station follows the heavy review path in `docs/pospay/PIPELINE.md`.

## Assumptions and Dependencies

- Station 6.1, spec 018, establishes the authoritative item base unit and conversion contract.
- The base-unit contract must be available before station 6.2 finalises its migration and posting behaviour.
- `warehouse_stock.current_stock` is the authoritative physical quantity at migration cutover.
- Existing document permissions, branch scope, reservation rules and accounting workflows remain in force unless an owner decision below changes a specific behaviour.
- Existing movement references remain compatible with sales, purchase, work-order and transfer reporting.
- No new monetary valuation policy is introduced.
- The migration number and final posting-position representation are technical decisions for the PM during planning.
- The writer inventory must be refreshed against the integration head before implementation.

## Out of Scope

- Station 6.1 — defining item base units and alternative-unit conversion rules.
- Station 6.3 — batches, lots and expiry tracking.
- Station 6.5 — FIFO costing and cost layers.
- Inventory valuation redesign or changes to weighted-average cost calculations.
- A separate financial inventory ledger.
- New stock reservation business rules.
- Serial-number lifecycle redesign.
- Automatic repair of historical discrepancies.
- Reassigning ambiguous historical movements to guessed warehouses.
- Deleting or purging historical movement records.
- A standalone inventory dashboard or unrelated UI redesign.
- Production data cleanup, deployment or manual migration execution.

## Owner questions

The following decisions must be recorded before `/speckit-plan`. Recommended options appear first.

### Q1 — Historical running balances

**[NEEDS CLARIFICATION] How should existing movements receive historical balances when their original direction or completeness cannot be established reliably?**

Existing bulk adjustments and stock takes sometimes store absolute quantities. Initial stock can also exist without an opening movement.

For example, a warehouse holds `10.000` units valued at `2.500 KWD` each, for a current value of `25.000 KWD`. An old adjustment of `2.000` units has no reliable direction. Guessing its direction changes the reconstructed history by `5.000 KWD` in either direction.

| Option | Behaviour | Implication |
|---|---|---|
| **A — Recommended** | Establish an opening from actual warehouse stock at migration cutover. Preserve earlier movements with unavailable balances clearly marked. | Reliable ledger from cutover, no invented historical balances |
| B | Reconstruct complete, verifiable histories and use a cutover opening for ambiguous histories. | More historical coverage, greater migration and validation complexity |
| C | Require complete historical reconstruction before activating the ledger for each affected stock key. | Maximum historical coverage, potentially delays activation until discrepancies are resolved |

**Decision**: see Clarifications 2026-12-19.

### Q2 — Insufficient stock during deductions and reversals

**[NEEDS CLARIFICATION] What should happen when an operation needs to deduct more stock than is physically available?**

Some existing paths clamp quantities to zero, including recipe consumption, purchase reversals and transfer cancellation.

For example, a supplier return requests `5.000` units at `2.000 KWD` each, worth `10.000 KWD`. Only `2.000` units remain, worth `4.000 KWD`.

| Option | Behaviour | Implication |
|---|---|---|
| **A — Recommended** | Refuse the operation when insufficient stock exists, except where an existing explicitly authorised negative-stock rule applies. | Preserves quantity integrity and existing stock controls |
| B | Allow authorised reversal operations to create negative stock, recording the full deduction and a negative balance. | The example ends at `-3.000`, with a separate negative-stock finding |
| C | Permit partial deduction only through an explicit partial-return or partial-reversal operation with matching document quantities and amounts. | Returning the available `2.000` units produces a `4.000 KWD` return and leaves the remaining quantity unresolved |

Silent clamping is excluded from every option.

**Decision**: see Clarifications 2026-12-19.

### Q3 — Deleting a purchase that already affected stock

**[NEEDS CLARIFICATION] Should an otherwise deletable purchase remain deletable once it has created stock movements?**

The current purchase deletion path can reverse stock and subsequently delete all movements referencing the purchase.

For example, an unpaid pending purchase receives `10.000` units at `1.250 KWD`, worth `12.500 KWD`. Deleting it must preserve evidence of the original receipt and any subsequent reversal.

| Option | Behaviour | Implication |
|---|---|---|
| **A — Recommended** | Refuse hard deletion once stock has been posted. Require cancellation with a compensating movement. | Preserves the original document, receipt, reversal and audit trail |
| B | Allow deletion under the existing eligibility rules, append a reversal and retain a durable reference to the deleted document. | Preserves current deletion behaviour but requires historical reference handling |

Purchases that have never affected stock remain subject to the existing deletion rules.

**Decision**: see Clarifications 2026-12-19.

## Clarifications

### Session 2026-12-19 — owner (card), relayed by PM

- Q1 → A: opening balance from the actual warehouse stock at go-live; earlier movements stay, flagged "balance not available".
- Q2 → A: refuse a decrement below available stock unless the user holds the existing allow-negative permission; no silent zeroing anywhere.
- Q3 → B (owner chose the non-recommended option): deleting a purchase invoice that already received stock stays allowed as today, but posts a reverse stock movement and keeps a durable reference (id and invoice number) to the deleted invoice; ledger rows stay append-only. Invoices that never received stock delete as today.
