# 025 — Stock ledger with running balance

**Feature Branch**: `inv/6.2-ledger-spec`\
**Created**: 2026-12-19  
**Status**: Q1–Q3 and Q7 final. I02 resolved on 2026-12-19.\
**Station**: 6.2 — Inventory  
**Tier**: Heavy  
**Dependency**: Station 6.1, spec 018 — item base units (not merged at specification baseline)  
**Repository baseline**: `083af2a0`  
**Input**: Introduce an immutable, tenant-scoped stock ledger with running balances, consistent physical stock posting, historical opening balances and independently verifiable reconciliation.

## Scope

Every physical quantity change to an item in a warehouse produces an immutable stock movement carrying the balance immediately after that movement. Station 6.2 posts each movement’s valuation rounding difference to the existing general ledger (GL).

The ledger must allow an authorised user to establish:

- How much stock was on hand before a movement.
- Which operation changed it, by how much and against which document.
- How much stock remained immediately afterwards.
- Whether the recorded history agrees with the operational warehouse balance.

`warehouse_stock.current_stock` remains the operational on-hand balance. `stock_movements` becomes its independently verifiable history.

The PRD gap is recorded in `docs/pospay/PRD_GAP_ANALYSIS.md` under *Units, locations, stock ledger*.

### Current state

At repository baseline `083af2a0`, `src/lib/db/schema.ts` defines:

- `warehouse_stock` at line 1011, with one row per tenant, warehouse and item, enforced by `idx_warehouse_stock_unique`.
- `stock_movements` at line 2044, with tenant, nullable warehouse, required branch, item, movement type, quantity, reference, notes, actor, cost centre and creation time.
- `stock_movement_type` with `in`, `out` and `adjustment`.

Both stock quantities use `numeric(12,3)`. Movements have no running balance or authoritative posting order.

The existing writers contain inconsistencies that this station must close:

- Item creation can establish non-zero stock without a movement.
- Manual subtraction records a negative `out` quantity, while most other writers record a positive magnitude.
- Bulk adjustments and stock takes record absolute variances, losing the direction of shortages.
- Some deduction paths clamp stock to zero while recording the entire requested deduction.
- Purchase deletion removes historical movements, including the reversal.
- The existing stock audit reconstructs balances from inconsistent quantity signs and tolerates a difference of exactly `0.001`.

## Clarifications

### Session 2026-12-19 — owner (card), relayed by PM

- **Q1 — Historical running balances → A.** Establish an opening balance from actual warehouse stock at go-live. Preserve all earlier movements and flag their balances as unavailable. Do not reconstruct historical running balances.
- **Q2 — Insufficient stock → A.** Refuse a decrement exceeding available stock unless the user holds the existing applicable allow-negative permission. Never silently reduce stock to zero. An authorised negative posting records the full requested quantity and the actual negative balance.
- **Q3 — Deletion of a purchase invoice that received stock → B.** Preserve existing purchase deletion eligibility. Deleting an eligible invoice that received stock posts a compensating stock movement and retains a durable reference containing the deleted invoice's ID and invoice number. All ledger rows remain append-only. Invoices that never received stock retain their existing deletion behaviour.

These decisions are final and apply to every writer, migration, audit, report, export and acceptance scenario in this specification.

### Session 2026-12-19 (follow-up) — owner (card), relayed by PM

- **Q7 — Stock valuation rounding → B (owner selected the non-recommended option).** From station 6.2 onward, post every stock movement's valuation rounding difference to **Stock rounding differences**. The original invoice stays exact. One `10.000 KWD` carton of `24.000` pieces costs `0.41666… KWD` per piece, displayed as `0.417 KWD`. Station 6.2 owns the `0.008 KWD` residual posting. This resolves I02.

### Session 2026-12-19 — owner, cross-station instruction

Both 018 and 025 use the dedicated system expense leaf `5910 Stock rounding differences` and tenant setting `defaultStockRoundingDifferencesAccountId` with a composite tenant FK. Backfill existing charts additively. Never rerun destructive setup or substitute `5900`, `5500` or COGS. For a required pair with no usable account return `409 STOCK_ROUNDING_ACCOUNT_UNAVAILABLE`. Only 6.2 implements GL posting. FR-081 replaces the obsolete fallback case in the 018 handoff.

## User Scenarios & Testing

### Acceptance conventions

Unless a scenario specifies otherwise:

- Quantities refer to the item's base unit and are expressed to three decimal places.
- Unit prices and monetary amounts are expressed in KWD to three decimal places.
- Examples use zero tax and zero discount unless explicitly stated.
- An ordinary user has the required document and branch permissions without allow-negative authority.
- An authorised negative-stock user has the required document and branch permissions and an existing, server-verified allow-negative entitlement applicable to the operation. All positive authorisation examples, including US2.3 and the concurrent sales race, require the operation-specific evidence below. Where it is absent, test refusal instead. Audit-only tests can seed an existing negative balance independently of posting authority.
- The warehouse is active, the item is stock-tracked and the document meets its existing workflow prerequisites.
- A refusal leaves the affected stock, reservations, movements, document state, supplier balances, payments, cash and accounting entries unchanged unless the scenario explicitly describes an existing per-line bulk response.
- Preserve commercial amounts, cash and settlement effects. Use FR-080's A for the ordinary inventory cost legs. The only additional financial effect is the balanced stock rounding entry required by Q7.
- An illustrative stock value is quantity multiplied by the stated unit price. It does not introduce a valuation or costing rule.

### Stable refusal contract

The following HTTP statuses and machine-readable codes are normative acceptance criteria for this station. Existing compatible codes are retained. Codes introduced by this specification define the required contract for previously unstructured refusals.

New stock refusals expose a stable `code`. Existing branch hierarchy responses retain their stable `reason`, and existing structured import responses retain their issue code. Translated messages must never be the sole means of identifying a refusal.

| Condition | HTTP status | Stable error code |
|---|---:|---|
| Missing or invalid authentication | 401 | `UNAUTHORIZED` |
| Missing required operation or inventory permission | 403 | `FORBIDDEN` |
| Explicitly selected branch outside the user's scope | 403 | `BRANCH_OUT_OF_SCOPE` |
| Company-wide authority required | 403 | `COMPANY_SCOPE_REQUIRED` |
| Missing, foreign-tenant or inaccessible document requested by ID | 404 | `ROW_NOT_FOUND` |
| Missing or inaccessible warehouse requested by ID | 404 | `WAREHOUSE_NOT_FOUND` |
| Missing or inaccessible item requested by ID | 404 | `ITEM_NOT_FOUND` |
| Invalid or foreign-tenant related reference in a request body, or an unsupported audit selector after scope checks | 400 | `VALIDATION_FAILED` |
| Warehouse and document branch stamps disagree | 409 | `BRANCH_MISMATCH` |
| Required warehouse omitted from a physical posting | 400 | `WAREHOUSE_REQUIRED` |
| Insufficient available stock without applicable negative-stock authority | 400 | `INSUFFICIENT_STOCK` |
| Invalid quantity or movement magnitude | 400 | `INVALID_STOCK_QUANTITY` |
| Direct ledger quantity exceeds three decimals outside the UOM contract | 400 | `STOCK_QUANTITY_PRECISION` |
| Exact final physical quantity from 6.1 cannot be represented | 400 | `UOM_QTY_NOT_REPRESENTABLE` |
| Explicit duplicate physical receipt request | 400 | `STOCK_ALREADY_UPDATED` |
| Billing exceeds accepted source allowance | 400 | `UOM_INVOICE_OVER_QUANTITY` |
| Invalid 6.1 source snapshot or conflicting v1 invoice replay | 400 | `UOM_SNAPSHOT_INVALID` |
| Supplier return above source allowance | 400 | `UOM_SUPPLIER_RETURN_OVER_QUANTITY` |
| Direct ledger quantity, signed difference or resulting balance exceeds storage range | 400 | `STOCK_QUANTITY_OVERFLOW` |
| Required base unit or valid conversion unavailable | 400 | `STOCK_UNIT_CONVERSION_UNAVAILABLE` |
| Attempt to assign physical stock to a service | 400 | `SERVICE_ITEM` |
| Explicit physical posting to an item excluded from stock tracking | 400 | `STOCK_TRACKING_DISABLED` |
| Client attempts to supply a server-controlled ledger field | 400 | `STOCK_LEDGER_FIELDS_READ_ONLY` |
| Unsupported direct movement import | 400 | `IMPORT_ENTITY_NOT_SUPPORTED` |
| Invalid transfer shortfall without a reason | 400 | `SHORTFALL_REASON_REQUIRED` |
| Required missing serial numbers omitted | 400 | `SERIAL_SHORTFALL_NAMES_REQUIRED` |
| Serial numbers inconsistent with the reported shortfall | 400 | `SERIAL_SHORTFALL_MISMATCH` |
| Invalid serial quantity or assignment | 400 | `SERIAL_MISMATCH` |
| Client monetary total differs from the server total outside the 6.1 unit-specific contract | 400 | `TOTAL_MISMATCH` |
| Reconstructed purchase total conflicts with the original unit-priced line under 6.1 | 400 | `UOM_TOTAL_MISMATCH` |
| Non-zero difference requires a missing, ambiguous or invalid stock or rounding account | 409 | `STOCK_ROUNDING_ACCOUNT_UNAVAILABLE` |
| Stale stock-take count | 409 | `STALE_STOCK_COUNT` |
| Existing document version conflict | 409 | `CONFLICT` |
| Reuse of an idempotency identity with different operation contents | 409 | `IDEMPOTENCY_CONFLICT` |
| Invalid or already-completed document transition | 400 | `INVALID_DOCUMENT_STATE` |
| Purchase status does not permit deletion | 400 | `PURCHASE_DELETE_INVALID_STATUS` |
| Purchase has payments preventing deletion | 400 | `PURCHASE_HAS_PAYMENTS` |
| Required purchase reversal evidence cannot be established | 409 | `PURCHASE_STOCK_REVERSAL_UNRESOLVED` |
| Historical stock prevents ordinary item or warehouse deletion | 409 | `RESOURCE_HAS_HISTORY` |
| Authoritative stock and ledger state prevent a consistent next posting | 409 | `STOCK_LEDGER_INCONSISTENT` |
| Permission resolution temporarily unavailable | 503 | `PERMISSIONS_UNAVAILABLE` |
| Transaction deadlock or serialization failure after existing retry handling | 409 | `STOCK_CONCURRENCY_CONFLICT` |
| Stock lock acquisition times out | 503 | `STOCK_LOCK_TIMEOUT` |
| Unexpected stock or movement persistence failure | 500 | `STOCK_POSTING_FAILED` |
| Required accounting posting fails without a more specific existing business refusal | 500 | `GL_POSTING_FAILED` |

Database-only assertions use exact PostgreSQL SQLSTATEs. `GET /api/stock-movements` has no mutation operation. Verify immutability directly as `app_user` with SQLSTATE `42501`. Do not add a mutation endpoint or require a custom HTTP refusal. Existing write operations still reject client-supplied ledger fields with `400 STOCK_LEDGER_FIELDS_READ_ONLY`.

### User Story 1 — Follow an item's stock history (Priority: P1)

As an inventory manager, I want each movement to show its resulting balance so I can explain the stock currently held in a warehouse.

**Why this priority**

A running balance is the central requirement of station 6.2.

**Independent test**

Create an item with opening stock, receive a purchase, sell part of it and apply a stock correction. Compare the resulting history with the warehouse balance and the original document amounts.

**Acceptance scenarios**

1. **Given** an item costing `2.000 KWD` per unit, **when** it is created with `10.000` units in warehouse A, **then** one opening movement records `10.000`, the warehouse balance is `10.000`, and the illustrative stock value is `20.000 KWD`. No financial voucher is created by the opening.
2. **Given** `10.000` units, **when** a purchase receives `5.250` units at `2.000 KWD`, **then** an `in` movement records `5.250`, its balance is `15.250`, and the purchase amount remains `10.500 KWD`.
3. **Given** `15.250` units, **when** a sale consumes `2.125` units at `4.000 KWD`, **then** an `out` movement records positive quantity `2.125`, its balance is `13.125`, and the sale amount is `8.500 KWD`.
4. **Given** `13.125` units with a unit cost of `2.000 KWD`, **when** a stock take establishes `12.000`, **then** the adjustment records `-1.125`, the balance becomes `12.000`, and the existing adjustment accounting receives a shortage equivalent to `2.250 KWD`.
5. **Given** those four movements, **when** the manager filters history to sales, **then** the sale still shows `2.125` outgoing units, balance `13.125` and its `8.500 KWD` source document.
6. **Given** `12.000` units, **when** a client requests an addition of `1.000` worth `2.000 KWD` and supplies `balance_after = 100.000`, **then** the operation returns HTTP `400` with `STOCK_LEDGER_FIELDS_READ_ONLY`, leaving stock at `12.000`.

---

### User Story 2 — Trust stock during simultaneous transactions (Priority: P1)

As a cashier or warehouse operator, I want concurrent stock operations to produce one consistent history without lost or duplicated quantities.

**Why this priority**

Concurrent sales, receipts, adjustments and transfers must preserve every accepted physical effect.

**Independent test**

Submit competing transactions from independent database connections, including a missing stock row and deliberate posting failures.

**Acceptance scenarios**

1. **Given** `10.000` units, **when** concurrent sales consume `3.000` and `4.000` units at `2.000 KWD`, **then** both sales succeed for `6.000 KWD` and `8.000 KWD`. Their balances are either `7.000` followed by `3.000`, or `6.000` followed by `3.000`.
2. **Given** `5.000` units and no applicable allow-negative authority, **when** two sales each request `4.000` units at `2.000 KWD`, **then** exactly one succeeds for `8.000 KWD`, the other returns HTTP `400` with `INSUFFICIENT_STOCK`, the final balance is `1.000`, and exactly one outgoing movement exists.
3. **Given** `5.000` units and two authorised negative-stock users, **when** both sell `4.000` units at `2.000 KWD`, **then** both `8.000 KWD` sales succeed, the balances are `1.000` and `-3.000`, and the audit reports a negative-stock finding without a ledger mismatch.
4. **Given** no warehouse-stock row, **when** first receipts of `2.500` and `3.750` units at `2.000 KWD` run concurrently, **then** one stock row exists, the final balance is `6.250`, and the two receipts total `12.500 KWD`.
5. **Given** `10.000` units, **when** movement insertion fails during a `3.000`-unit sale worth `6.000 KWD`, **then** the response is HTTP `500` with `STOCK_POSTING_FAILED`, stock remains `10.000`, and the sale, movement, payment and GL changes all roll back.
6. **Given** `10.000` units, **when** a `2.000`-unit sale worth `4.000 KWD` commits after a stock-take count was captured, **then** completing that stale count returns HTTP `409` with `STALE_STOCK_COUNT`. Stock remains `8.000` until the count is resolved.

---

### User Story 3 — Explain transfers, returns and reversals (Priority: P1)

As a warehouse manager, I want each physical change recorded against the correct location and business document, including transactions that are subsequently reversed or deleted.

**Why this priority**

Transfers and reversals can involve multiple warehouses, branches, documents and accounting effects.

**Independent test**

Exercise a transfer with transit loss, customer and supplier returns, a sale void, and deletion of eligible purchase invoices with and without received stock.

**Acceptance scenarios**

1. **Given** warehouse A holds `20.000` and warehouse B holds `5.000` units costing `2.000 KWD`, **when** A ships `6.000` units worth `12.000 KWD`, **then** A records an outgoing balance of `14.000` and B remains at `5.000`.
2. **Given** that shipment, **when** B receives all `6.000` units, **then** B records an incoming balance of `11.000`. The transfer creates no additional purchase or sale amount.
3. **Given** the same starting shipment in an independent fixture, **when** B receives `5.000` units and documents a transit loss of `1.000` worth `2.000 KWD`, **then** the incoming movement shows `11.000`, the `stock_transfer_loss` adjustment records `-1.000`, and B finishes at `10.000`.
4. **Given** a shipment of `6.000` units worth `12.000 KWD`, **when** receipt reports `5.000` without the required loss reason, **then** the response is HTTP `400` with `SHORTFALL_REASON_REQUIRED`, and B remains at `5.000`.
5. **Given** a sale consumes `2.000` units from `10.000` at `3.000 KWD`, **when** the customer returns `1.000` for `3.000 KWD`, **then** a new incoming movement raises stock from `8.000` to `9.000`. The original `6.000 KWD` sale movement remains unchanged.
6. **Given** an eligible unpaid pending purchase with ID `P1` and invoice number `PUR-0001` received `10.000` units at `1.250 KWD` into a warehouse holding `4.000`, **when** the invoice is deleted, **then** HTTP `200` is returned, the invoice is deleted, the original incoming balance of `14.000` remains, and a new outgoing movement of `10.000` restores `4.000`. The ledger retains both `P1` and `PUR-0001`, and the existing supplier reversal of `12.500 KWD` occurs once.
7. **Given** another eligible invoice received `10.000` units worth `12.500 KWD` but only `2.000` remain available, **when** an ordinary user deletes it, **then** HTTP `400` with `INSUFFICIENT_STOCK` is returned. The invoice, stock, original movement and supplier balance remain unchanged.
8. **Given** the same invoice and stock, **when** a user with an enabled POS profile attempts deletion, **then** the profile grants no purchase authority. At baseline expect HTTP `400` with `INSUFFICIENT_STOCK` and the unchanged state in scenario 7. Only if the integration head independently authorises this purchase operation does FR-061.8's success case apply.
9. **Given** an eligible draft purchase worth `12.500 KWD` that never received its `10.000` units, **when** it is deleted, **then** HTTP `200` is returned with no movement, no physical stock change and no supplier balance reversal.
10. **Given** a completed transfer of `6.000` units worth `12.000 KWD`, **when** the existing reverse-transfer workflow sends `2.000` back, **then** new movements record the `4.000 KWD` equivalent quantity at the respective warehouses. The original transfer movements remain unchanged.

---

### User Story 4 — Reconcile stock and investigate discrepancies (Priority: P1)

As an owner or auditor, I want discrepancies between warehouse balances and the ledger to be detectable without modifying the evidence.

**Why this priority**

A ledger must expose missing, inconsistent and unexplained stock changes, including discrepancies hidden by a correct final balance.

**Independent test**

Run the existing stock audit against independently seeded balanced, inconsistent, negative and legacy fixtures.

**Acceptance scenarios**

1. **Given** an opening of `10.000`, a receipt of `5.000` and a sale of `2.000` at `2.000 KWD`, **when** reconciliation runs against warehouse stock of `13.000`, **then** it reports zero balance mismatches and leaves the `4.000 KWD` sale unchanged.
2. **Given** the latest authoritative balance is `10.000` and warehouse stock is `9.999`, **when** reconciliation runs, **then** it reports expected `10.000`, actual `9.999` and difference `-0.001`. At `2.000 KWD` per unit, this represents `0.002 KWD`.
3. **Given** an opening of `10.000`, a receipt of `5.000` incorrectly showing `14.000`, and an outgoing movement of `2.000` showing the correct final `13.000`, **when** reconciliation runs, **then** it identifies the incorrect intermediate balance of `14.000` against expected `15.000`, even though the warehouse value is correctly `26.000 KWD` at `2.000 KWD` per unit.
4. **Given** a warehouse holding `8.000` units worth `16.000 KWD` without a required baseline or subsequent history, **when** reconciliation runs, **then** a missing-history finding identifies that stock key.
5. **Given** an authorised deduction of `5.000` from `2.000` at `2.000 KWD`, **when** reconciliation runs against the resulting `-3.000`, **then** the audit reports negative stock equivalent to `-6.000 KWD` and zero continuity or balance mismatches.
6. **Given** a deleted purchase invoice for `10.000` units worth `12.500 KWD` with a matching reversal and durable invoice reference, **when** reconciliation runs, **then** neither movement is classified as an unexplained orphan.
7. **Given** an authorised operator establishes a genuine physical correction from `10.000` to `9.500` at `2.000 KWD`, **when** the correction is posted through the existing adjustment workflow, **then** a new signed adjustment of `-0.500` explains the `1.000 KWD` equivalent shortage and every earlier movement remains unchanged.
8. **Given** a branch A user with the required operation permission, **when** that user requests `GET /api/audit?branchId=<B>`, **then** return HTTP `403` with reason `BRANCH_OUT_OF_SCOPE`. A separate `GET /api/audit` returns HTTP `403` with reason `COMPANY_SCOPE_REQUIRED`. Neither discloses branch B's `10.000` units, `20.000 KWD` or any finding.

---

### User Story 5 — Preserve existing inventory history (Priority: P1)

As an existing tenant, I want the ledger introduced without changing physical stock or inventing historical balances.

**Why this priority**

Existing tenants have movements created under different quantity conventions and may have opening stock without recorded history.

**Independent test**

Apply the migration to fixtures containing complete history, incomplete history, ambiguous adjustments, zero stock, negative stock and movements without warehouse identifiers. Repeat the data operation.

**Acceptance scenarios**

1. **Given** an item with `25.000` on hand at `2.000 KWD` and no movements, **when** migration completes, **then** exactly one opening records `25.000`, physical stock remains `25.000`, and the illustrative stock value remains `50.000 KWD`.
2. **Given** warehouse stock of `16.000` with historical receipts of `8.000`, sales of `3.000` and returns of `1.000`, **when** migration completes, **then** all three historical balances are unavailable and one opening establishes `16.000`. No implied historical opening is calculated. Existing `2.000 KWD` unit prices remain unchanged.
3. **Given** `10.000` units costing `2.500 KWD` and a historical adjustment of `2.000` with unknown direction, **when** migration completes, **then** the existing adjustment remains unchanged with an unavailable balance. The opening is `10.000`, preserving the `25.000 KWD` illustrative value without guessing a `5.000 KWD` increase or decrease.
4. **Given** an existing warehouse-stock row of `0.000`, **when** migration completes, **then** a single explicit migration opening of `0.000` exists with `0.000 KWD` financial effect.
5. **Given** an existing warehouse-stock row of `-2.500` at `2.000 KWD`, **when** migration completes, **then** its opening and current stock remain `-2.500`. The audit independently reports negative stock equivalent to `-5.000 KWD`.
6. **Given** a historical movement of `3.000` worth `6.000 KWD` with a null warehouse, **when** migration completes, **then** its warehouse remains null, its balance is unavailable, and it contributes to no warehouse's authoritative balance.
7. **Given** a completed migration with opening `25.000` and a subsequent sale of `1.250` worth `2.500 KWD`, **when** its data operation is repeated, **then** exactly one opening remains at `25.000`, current stock remains `23.750`, and the sale remains unchanged.
8. **Given** a new receipt of `2.000` worth `4.000 KWD` submitted without a warehouse after cutover, **when** posting is attempted, **then** HTTP `400` with `WAREHOUSE_REQUIRED` is returned and no legacy exception is created.

---

### Edge Cases

#### Transfers

Shipment and receipt are separate physical events. The source balance changes on shipment. The destination balance changes on receipt.

A short receipt preserves the existing `stock_transfer_loss` convention. The destination records the full incoming transfer quantity followed by a signed negative loss adjustment.

| Event | Warehouse A | Warehouse B | Movement | Illustrative amount at `2.000 KWD` |
|---|---:|---:|---|---:|
| Initial stock | `20.000` | `5.000` | Existing balances | `50.000 KWD` combined |
| Approve transfer | `20.000` | `5.000` | Reservation only | `0.000 KWD` new financial effect |
| Ship `6.000` | `14.000` | `5.000` | A `out 6.000` | `12.000 KWD` in transit |
| Receive shipment | `14.000` | `11.000` | B `in 6.000` | `12.000 KWD` received before loss |
| Record loss | `14.000` | `10.000` | B `adjustment -1.000` | `2.000 KWD` loss |

Cancelling an approved transfer releases its reservation without producing a physical movement.

Cancelling an in-transit transfer restores the physical shipment and compensates any physical destination effects already applied. A failure to reverse a required destination deduction returns HTTP `400` with `INSUFFICIENT_STOCK` without partially restoring the source, unless the applicable negative-stock permission is established.

A completed transfer uses the existing reverse-transfer workflow.

#### Reserved stock

`balance_after` represents physical stock on hand. Available stock retains the existing reservation, hold and serial-number rules.

| Event | Current stock | Reserved stock | Available stock | Ledger effect | Amount at `2.000 KWD` |
|---|---:|---:|---:|---|---:|
| Starting position | `10.000` | `0.000` | `10.000` | Opening `10.000` | `20.000 KWD` |
| Reserve | `10.000` | `3.000` | `7.000` | None | `0.000 KWD` posted |
| Fulfil own reservation | `7.000` | `0.000` | `7.000` | Out `3.000`, balance `7.000` | `6.000 KWD` fulfilled |

An unrelated ordinary sale of `8.000` while only `7.000` is available returns HTTP `400` with `INSUFFICIENT_STOCK`. Existing reservation ownership must be respected so fulfilment does not subtract the same reservation twice.

For both serial and ordinary items, subtract materialised `reservedStock` (including orders, approved transfers and split serial shares) and distinct application reservations (draft work-order parts, stock-holding estimates and live holds). Count each obligation once per tenant, warehouse, item and source. Exclude only the proven share being fulfilled, once, and release it atomically. Keep unrelated reservations intact. Use total demand per key in both preflight and locked checks. Refresh all sources and verify authority under lock before mutation. An early check MUST NOT refuse a potentially authorised shortage before resolution.

#### Returns and reversals

Customer returns increase stock. Supplier returns decrease stock. Partial returns record only the quantity actually accepted by the existing document workflow.

A cancellation, void or eligible purchase deletion compensates only physical quantities actually posted and still requiring reversal.

A completed operation cannot restore or deduct the same quantity twice.

#### Negative stock

Every decrement is evaluated against the locked available quantity using the existing applicable authorisation.

| Available stock | Requested decrement | Applicable allow-negative authority | Result | Amount at `2.000 KWD` |
|---:|---:|---|---|---:|
| `5.000` | `5.000` | No | Success, balance `0.000` | `10.000 KWD` |
| `2.000` | `5.000` | No | HTTP `400`, `INSUFFICIENT_STOCK`, balance `2.000` | `0.000 KWD` committed |
| `2.000` | `5.000` | Yes | Success, balance `-3.000` | Full `10.000 KWD` operation |
| `-2.000` | `1.000` | No | HTTP `400`, `INSUFFICIENT_STOCK`, balance `-2.000` | `0.000 KWD` committed |
| `-2.000` | Incoming `1.000` | No | Success, balance `-1.000` | `2.000 KWD` received |

A client-supplied permission flag, a role name alone or a register belonging to another user or tenant cannot establish negative-stock authority.

| Decrement context | Existing authority to verify under Q2 |
|---|---|
| W06 POS sale | Only the applicable `pos_profiles.allowNegativeStock` on the server-resolved active register profile for this actor, tenant, branch and sale. A stored setting alone does not prove applicability. |
| Other W06 paths, W02–W05, W07–W09, W11 and W14–W17, including purchase cancellation, deletion and supplier return | No applicable grant identified at baseline. Refuse insufficient stock even for a POS profile holder. |
| W01, W10, W12–W13 and W18–W20 | No physical decrement in the listed operations. Apply the same evidence requirement to any additional decrement discovered at integration. |

Record the effective source or absence for each operation at integration. Never infer permission from an adjacent workflow. Without proof return `400 INSUFFICIENT_STOCK` for a shortage. Preserve `503 PERMISSIONS_UNAVAILABLE` for a resolution outage.

Negative-stock authority does not bypass branch access, document eligibility, serial-number validity, quantity precision or accounting requirements.

#### Purchase invoice deletion

An unpaid eligible pending purchase `PUR-0001` receives `10.000` units at `1.250 KWD` into warehouse stock of `4.000`.

| Event | Movement | Balance | Supplier effect |
|---|---|---:|---:|
| Initial stock | Opening `4.000` | `4.000` | `0.000 KWD` |
| Purchase submission | `in 10.000` | `14.000` | `+12.500 KWD` |
| Eligible deletion | `out 10.000` | `4.000` | `-12.500 KWD` |

The invoice may be removed under its existing eligibility rules. The original movement and reversal remain available through the ledger. The reversal preserves the original invoice ID and invoice number independently of the deleted document row.

A purchase with a disallowed status returns HTTP `400` with `PURCHASE_DELETE_INVALID_STATUS`. An otherwise eligible purchase with payments returns HTTP `400` with `PURCHASE_HAS_PAYMENTS`.

An ordinary deletion requiring `10.000` units when only `2.000` remain available returns HTTP `400` with `INSUFFICIENT_STOCK`. The deletion and all financial reversals roll back.

#### Null warehouse rows

Historical null-warehouse movements remain identifiable as legacy history and contribute to no authoritative warehouse balance.

A new physical posting of `3.000` units worth `6.000 KWD` without a warehouse returns HTTP `400` with `WAREHOUSE_REQUIRED`.

#### Stock takes and concurrent sales

A count captured against `10.000` units becomes stale if an intervening sale of `2.000` worth `4.000 KWD` changes the physical balance to `8.000`.

Attempting completion using the stale count returns HTTP `409` with `STALE_STOCK_COUNT`. The operator must resolve the count against the current stock before posting.

A valid resolved count of `7.500` then records `-0.500`, producing a balance of `7.500` and a shortage equivalent to `1.000 KWD` at `2.000 KWD` per unit.

#### Repeated items and unit conversion

Two distinct sale lines for the same item, `1.250` and `2.750` units at `2.000 KWD`, consume `4.000` units and produce a total of `8.000 KWD`.

From a starting balance of `10.000`, their successive balances are `8.750` and `6.000`.

A replay of the completed operation produces zero additional physical or monetary effects.

A transaction of two boxes containing `6.000` base units each produces a single conversion result of `12.000` base units. At `1.250 KWD` per base unit, the amount is `15.000 KWD`.

Historical quantities must never be reinterpreted using a later conversion factor.

#### Money and quantity precision

KWD amounts retain three-decimal currency precision under Constitution II. Stock precision is independent of currency rounding.

Selling `1.500` kg at `2.500 KWD` per kg produces `3.750 KWD` and decreases stock by `1.500` kg.

Selling `0.125` kg at `1.004 KWD` produces `0.1255 KWD` before currency rounding and `0.126 KWD` after half-up line rounding. The stock deduction remains exactly `0.125` kg.

An opening, backfill or reconciliation changes neither amount.

#### Historical stock without movements

A warehouse item with `8.000` existing units and no movement history receives an opening of `8.000`. A subsequent sale of `1.250` at `2.000 KWD` produces a balance of `6.750` and a sale total of `2.500 KWD`.

#### Warehouse and item deletion

Zero current stock does not remove the requirement to preserve history.

A warehouse with an opening of `5.000` and a subsequent sale of `5.000` worth `10.000 KWD` retains both records after reaching zero. Ordinary deletion that would invalidate their identity returns HTTP `409` with `RESOURCE_HAS_HISTORY`.

Existing deactivation behaviour remains available where permitted.

## Requirements

### Functional Requirements

Every requirement below includes its own independently verifiable acceptance checks. All applicable refusal and rollback guarantees defined above also apply.

### A. Ledger identity and quantity rules

#### FR-001 — Separate stock ledgers

The system MUST maintain an independent running balance for every combination of `tenant_id`, `warehouse_id` and `item_id`.

**Acceptance criteria**

1. Seed tenant T1 with item X holding `10.000` in A and `20.000` in B, and tenant T2 with `30.000` of its own item X.
2. Sell `2.000` from T1/A at `2.000 KWD`.
3. Verify that T1/A becomes `8.000`, T1/B remains `20.000`, T2 remains `30.000`, and only T1 records the `4.000 KWD` sale.

#### FR-002 — Stored running balance

Every newly posted physical movement MUST carry `balance_after` at `numeric(12,3)` precision.

**Acceptance criteria**

1. Receive `1.125` units at `2.000 KWD` into `3.250`.
2. Verify the movement stores quantity `1.125`, balance `4.375` and a source document amount of `2.250 KWD`.
3. Verify an attempted incomplete database insertion cannot commit and an equivalent failed application posting returns HTTP `500` with `STOCK_POSTING_FAILED`.

#### FR-003 — Base-unit quantities

Every new ledger quantity and balance MUST use the item's base unit established by station 6.1. Alternative quantities MUST be converted exactly once before posting.

**Acceptance criteria**

1. Define one box as `6.000` base units and receive two boxes at `7.500 KWD` per box into `3.000` base units.
2. Verify the incoming movement is `12.000`, its balance is `15.000`, and the receipt is `15.000 KWD`.
3. Remove the required conversion and repeat. Verify HTTP `400` with `STOCK_UNIT_CONVERSION_UNAVAILABLE` and no stock or monetary effect.

#### FR-004 — Server-controlled balance

The server MUST derive balances from locked warehouse stock. Client-provided balances, posting positions and legacy classifications MUST never determine ledger state.

**Acceptance criteria**

1. From `10.000`, submit an otherwise valid addition of `2.000` worth `4.000 KWD` with a supplied balance of `99.000`, posting position or legacy flag.
2. Verify HTTP `400` with `STOCK_LEDGER_FIELDS_READ_ONLY` and unchanged stock.
3. Submit the same addition without those fields and verify balance `12.000`.

#### FR-005 — Exact stock arithmetic

Quantity arithmetic MUST be exact to three decimal places. Floating-point arithmetic and currency-specific rounding MUST NOT determine stock quantities.

**Acceptance criteria**

1. Starting at `1.000`, deduct `0.100` ten times at `2.000 KWD` per unit.
2. Verify ten precise deductions, final balance `0.000` and total sales of `2.000 KWD`.
3. Sell `0.125` at `1.004 KWD` from a fresh `1.000`. Verify stock `0.875` and line amount `0.126 KWD`.

#### FR-006 — Canonical movement convention

All new postings MUST follow one movement convention.

| Movement classification | Stored quantity | Physical effect |
|---|---:|---:|
| `in` | Positive magnitude | Add quantity |
| `out` | Positive magnitude | Subtract quantity |
| `adjustment` | Signed difference | Add signed difference |
| Opening balance | Signed opening quantity | Establish initial balance |

**Acceptance criteria**

1. Establish `10.000`, receive `4.000`, deduct `3.000`, apply `-1.500`, then apply `+0.500`.
2. Verify successive balances of `10.000`, `14.000`, `11.000`, `9.500` and `10.000`.
3. At `2.000 KWD` per unit, verify the outgoing quantity represents `6.000 KWD` and the shortage represents `3.000 KWD`.
4. Attempt an explicit `out` magnitude of `-3.000`. Verify HTTP `400` with `INVALID_STOCK_QUANTITY`.

#### FR-007 — Absolute corrections

An absolute stock correction MUST record the requested final quantity minus the locked current quantity.

**Acceptance criteria**

1. Set `12.500` to `10.000` at a unit cost of `2.000 KWD`. Verify adjustment `-2.500`, balance `10.000` and shortage equivalent to `5.000 KWD`.
2. Set `10.000` to `11.250`. Verify adjustment `+1.250`, balance `11.250` and surplus equivalent to `2.500 KWD`.

#### FR-008 — Continuous balances

Every consecutive authoritative movement within one ledger MUST satisfy:

`balance_after = previous_balance_after + signed_stock_change`

The first ordinary movement of a permitted implicit-zero ledger uses `0.000` as its predecessor.

**Acceptance criteria**

1. From `10.000`, post `+5.250`, `-2.125` and `-1.125`.
2. Verify stored balances `15.250`, `13.125` and `12.000` and final illustrative value `24.000 KWD` at `2.000 KWD` per unit.
3. Seed a latest balance of `12.000` with warehouse stock of `11.999`. An ordinary `1.000` receipt worth `2.000 KWD` must return HTTP `409` with `STOCK_LEDGER_INCONSISTENT` rather than conceal the discrepancy.

#### FR-009 — Initial stock

A newly created warehouse item with zero stock MAY start from implicit zero. Non-zero initial stock MUST have an explicit opening movement. All stock keys existing at migration cutover receive the explicit baseline required by FR-036.

**Acceptance criteria**

1. Create a new item with `0.000` stock and verify zero physical movements and `0.000 KWD` initial financial effect.
2. Receive `2.000` at `1.250 KWD` and verify its first movement shows `2.000` and receipt amount `2.500 KWD`.
3. Create another item with initial `8.000` at `1.250 KWD` and verify one explicit opening of `8.000`, with no additional `10.000 KWD` accounting posting.

#### FR-010 — Deterministic posting position

Every authoritative movement MUST have a unique, deterministic posting position within its ledger. Timestamps and random UUIDs alone MUST NOT determine posting order.

**Acceptance criteria**

1. Post a receipt of `3.000` and a sale of `2.000` against `10.000` using the same timestamp.
2. Verify distinct ordered positions, balances `13.000` and `11.000`, and a `4.000 KWD` sale at `2.000 KWD` per unit.
3. Verify a duplicate authoritative position is refused by the database with SQLSTATE `23505`. An unrecoverable application posting collision returns HTTP `409` with `STOCK_CONCURRENCY_CONFLICT`.

#### FR-011 — Source traceability

Every movement MUST preserve its source reference, posting time, branch, actor where available and applicable cost centre. Reversals MUST identify the operation they compensate. Preserve tenant-scoped PO, receipt, invoice, return and movement line associations and allocated base quantities and values through partial billing, cancellation and deletion. Only the operation that posted a quantity owns its physical reversal.

**Acceptance criteria**

1. Sell `2.000` from `10.000` for `5.000 KWD` against `INV-0001` using actor U1 and cost centre C1.
2. Void the sale and verify the original movement remains at `8.000`, the compensating movement restores `10.000`, and both retain the applicable reference, branch, time, actor and cost centre.
3. Delete an eligible purchase for `10.000` worth `12.500 KWD`. Verify its reversal retains both invoice ID and invoice number after the source row is gone.
4. For W12 and W14 verify the receipt ID, receipt-line ID, PO association and actual posted base quantity. Link each compensation to its exact original movement.
5. For W13 at `1.000 KWD` per piece, use two PO lines for the same SKU. On line X bill two previously posted A units and one accepted unposted B unit without stock updates. In a second request on Y simultaneously receive, post and bill four new units. Starting at two on hand, expect six, seven billed, and exactly one new four-unit movement owned by Y's invoice line. Persist separate source allocations, including the zero for B. Cancelling the second invoice reverses only its four, releases its billing and leaves A and B unchanged. Cancelling the first invoice leaves all receipt stock in place. In a fresh fixture a request to post both A and B fails atomically because A already posted. An eligible request for B alone posts one invoice-owned unit without changing its GRN's zero.
6. Verify `400 STOCK_ALREADY_UPDATED` on an explicit second posting of A, `400 UOM_INVOICE_OVER_QUANTITY` for borrowing from another line, `400 UOM_SNAPSHOT_INVALID` for invalid 6.1 linkage and `400 UOM_SUPPLIER_RETURN_OVER_QUANTITY` for excess returns. Each failure is atomic. Preserve 6.1 replay semantics before ledger replay checks.

#### FR-012 — Quantity validation

Quantity overflow, invalid precision and unavailable conversion MUST refuse the entire affected operation before any partial stock or monetary change.

**Acceptance criteria**

1. Add `0.001` to `999999999.999` at `1.000 KWD` per unit. Verify HTTP `400` with `STOCK_QUANTITY_OVERFLOW`.
2. Submit a direct ledger adjustment of `1.0001` units at `2.000 KWD`. Verify HTTP `400` with `STOCK_QUANTITY_PRECISION`.
3. Convert a valid quantity whose exact base-unit result is `0.0005`. Verify HTTP `400` with `UOM_QTY_NOT_REPRESENTABLE`. Preserve applicable 6.1 errors first. Only direct, non-converted ledger inputs outside that contract use `STOCK_QUANTITY_PRECISION`.
4. Attempt to receive two boxes worth `15.000 KWD` without a valid conversion. Verify HTTP `400` with `STOCK_UNIT_CONVERSION_UNAVAILABLE`.
5. Verify all four attempts leave stock and ledger unchanged and commit `0.000 KWD`.
6. From `1.000 kg` at `4.000 KWD/kg`, one `0.0025 kg` ingredient deduction fails with `400 UOM_QTY_NOT_REPRESENTABLE`. Two eligible contributions in one deduction post `0.005 kg` once at `0.020 KWD`, leaving `0.995 kg`. Two independently returnable lines fail atomically. Separate operations, warehouses, items, tenants and opposite directions never combine.

### B. Atomic stock posting

#### FR-013 — Atomic stock and movement changes

Every successful change to `warehouse_stock.current_stock` MUST have corresponding ledger movements in the same transaction.

**Acceptance criteria**

1. Receive `3.000` units worth `6.000 KWD` into `7.000`.
2. Verify the committed warehouse stock and movement balance both equal `10.000`.
3. Force failure before commit. Verify HTTP `500` with `STOCK_POSTING_FAILED`, stock `7.000`, zero committed movements and `0.000 KWD` committed receipt effect.

#### FR-014 — Shared posting contract

Every physical stock writer MUST use a common contract for validation, authorisation, locking, quantity conversion, balance computation and movement insertion.

**Acceptance criteria**

1. Independently deduct `3.000` from `10.000` through manual subtraction, sale, recipe consumption and supplier return at `2.000 KWD` per unit.
2. Verify each applicable operation records positive outgoing quantity `3.000`, balance `7.000`, and its existing `6.000 KWD` business effect.
3. Repeat each decrement from `2.000` without applicable negative-stock permission. Verify HTTP `400` with `INSUFFICIENT_STOCK` and zero committed effects.

#### FR-015 — Locked stock before movement insertion

The relevant warehouse-stock row MUST be locked before its current quantity is used to calculate and insert a movement.

**Acceptance criteria**

1. Hold an uncommitted receipt changing `10.000` to `15.000`.
2. Start a concurrent sale of `3.000` for `6.000 KWD`.
3. Commit the receipt and verify the sale records `12.000`, retaining the `10.000 KWD` receipt and `6.000 KWD` sale at `2.000 KWD` per unit.

#### FR-016 — Concurrent first stock row

Missing stock rows MUST be established safely under concurrent creation while retaining the existing unique stock identity.

**Acceptance criteria**

1. Concurrently receive `2.000` and `3.000` at `1.250 KWD` into a previously absent stock key.
2. Verify exactly one warehouse-stock row, two incoming movements, final stock `5.000`, and total receipt amount `6.250 KWD`.
3. Verify no duplicate opening or discarded receipt.

#### FR-017 — Bidirectional rollback

A failed movement insertion MUST roll back the corresponding stock change. A failed stock change MUST produce no movement.

**Acceptance criteria**

1. Force movement insertion failure after deducting `2.000` from `10.000` for a `4.000 KWD` sale.
2. Independently force stock persistence failure for the same transaction.
3. For each failure verify HTTP `500` with `STOCK_POSTING_FAILED`, stock `10.000`, zero new movements and `0.000 KWD` committed sale, payment or GL effect.

#### FR-018 — Idempotency

Existing retry and repeated-submission guarantees MUST be preserved. A completed physical operation MUST never be applied twice.

**Acceptance criteria**

1. Submit an idempotent sale of `2.000` from `10.000` for `4.000 KWD`, then replay the same request identity and content.
2. Verify the original successful result is returned, stock remains `8.000`, one movement exists, and only `4.000 KWD` is recorded.
3. Reuse the same identity for `3.000` worth `6.000 KWD`. Verify HTTP `409` with `IDEMPOTENCY_CONFLICT`.
4. Repeat a completed cancellation without an existing replay contract. Verify HTTP `400` with `INVALID_DOCUMENT_STATE` and no second reversal.
5. Repeat deletion of an already deleted invoice without an existing replay contract. Verify HTTP `404` with `ROW_NOT_FOUND` and no additional movement or supplier reversal.

#### FR-019 — Repeated item lines

Distinct legitimate lines for one item within one document MUST each preserve their physical effect and form a continuous sequence. Only ingredient contributions without independent entitlements aggregate after exact yield and waste calculations by tenant, posting operation, warehouse, item and direction before physical precision validation. Validate each commercial, returnable and serial line independently before summing demand.

**Acceptance criteria**

1. Sell `1.250` and `2.750` on two distinct lines from `10.000` at `2.000 KWD` per unit.
2. Verify balances `8.750` and `6.000`, line amounts `2.500 KWD` and `5.500 KWD`, and total `8.000 KWD`.
3. Verify each line remains distinguishable from a retry of the other.

#### FR-020 — Reservation and metadata changes

Changes limited to reservations, minimum stock, reorder quantity or bin location MUST NOT produce physical movements.

**Acceptance criteria**

1. From physical stock `10.000`, reserve `3.000`, change minimum stock to `2.000`, reorder quantity to `5.000` and bin location to `A-01`.
2. Verify physical stock `10.000`, available stock `7.000`, zero new physical movements and `0.000 KWD` new financial effect.
3. Release the reservation and verify availability returns to `10.000` without a movement.
4. Reserve and release on two orders listing the same X and Y in opposite orders. Apply FR-028 before either mutation. Verify unchanged positions and balances with no new movement.

#### FR-021 — Zero changes

A zero physical change MUST NOT create a movement, except for the explicit migration opening.

**Acceptance criteria**

1. Set current stock `10.000` to `10.000` at `2.000 KWD` per unit.
2. Verify zero movements and `0.000 KWD` adjustment effect.
3. Migrate an existing stock row holding `0.000` and verify exactly one migration opening with balance `0.000` and `0.000 KWD` financial effect.

#### FR-022 — Services and non-tracked items

Services and items excluded from physical stock tracking MUST retain their existing guards. Valid non-stock sales MUST remain possible without physical movements.

**Acceptance criteria**

1. Attempt to assign `2.000` units to a service priced at `5.000 KWD`. Verify HTTP `400` with `SERVICE_ITEM`.
2. Attempt an explicit stock posting of `2.000` against a non-tracked item priced at `3.000 KWD`. Verify HTTP `400` with `STOCK_TRACKING_DISABLED`.
3. Sell the valid service for `5.000 KWD` and the non-tracked item for `3.000 KWD`. Verify the normal `8.000 KWD` sale and zero physical stock movements.

#### FR-023 — Bulk operation consistency

Bulk operations MAY retain existing per-line validation behaviour. A failed line MUST never commit its physical change without its matching movement. Access and transaction failures MUST abort the affected transaction.

**Acceptance criteria**

1. Submit a bulk adjustment setting item X from `10.000` to `8.000` and item Y from `2.000` to an invalid `1.0001`, each costing `2.000 KWD`.
2. Verify the existing HTTP `200` bulk result reports one successful line and one failed line. The failed line carries status `400` and code `STOCK_QUANTITY_PRECISION`.
3. Verify X records `-2.000` with balance `8.000`, Y remains `2.000`, and only X contributes a shortage equivalent to `4.000 KWD`.
4. Include an explicitly unauthorised branch in the operation. Verify HTTP `403` with `BRANCH_OUT_OF_SCOPE` and no committed lines.
5. Force a movement persistence failure during the transaction. Verify HTTP `500` with `STOCK_POSTING_FAILED` and full rollback.

### C. Existing writer coverage

The following inventory is based on repository searches for Drizzle writes, raw SQL writes, shared posting helpers and tenant-deletion paths at `083af2a0`.

Paths beginning with `api/` are relative to `src/app/`. Paths beginning with `lib/` are relative to `src/`.

The acceptance examples in this inventory are mandatory writer-specific tests. Independent examples start with fresh fixtures unless otherwise specified.

For W12–W14, start at `6.000` and receive separate partial receipts for the same PO line and warehouse. Post A `2.000`, record B `1.000` with `updateStock=false`, then post C `3.000`. Cancelling B updates the document only, leaving `11.000`, position and movement count unchanged. Cancelling C reverses only its `3.000`, leaving `8.000` and A intact. A repeated cancellation must never deduct twice. W13 must neither duplicate earlier postings nor attribute invoice-only stock to B. Use line-level posted evidence less linked reversals. If historical evidence is ambiguous, return `409 PURCHASE_STOCK_REVERSAL_UNRESOLVED` atomically.

| ID | Existing writer | Required behaviour and acceptance example |
|---|---|---|
| W01 | `api/items/route.ts` | Creating `10.000` units at `2.000 KWD` establishes one opening of `10.000` without a `20.000 KWD` accounting voucher. |
| W02 | `api/warehouses/[id]/stock/route.ts` | Starting at `10.000`, add `2.000`, subtract `3.000` and set `8.000`. Verify balances `12.000`, `9.000`, `8.000` and signed set difference `-1.000`. At `2.000 KWD`, the final correction represents `2.000 KWD`. Settings-only changes produce no movement. |
| W03 | `api/stock-adjustments/bulk/route.ts` | Set X from `10.000` to `7.000` and Y from `4.000` to `6.000`. Verify adjustments `-3.000` and `+2.000`, equivalent to `-6.000 KWD` and `+4.000 KWD` at `2.000 KWD`. |
| W04 | `api/stock-takes/[id]/complete/route.ts` | Count `8.500` against locked `10.000`. Verify `-1.500`, balance `8.500` and `3.000 KWD` equivalent shortage. An intervening sale returns HTTP `409` with `STALE_STOCK_COUNT`. |
| W05 | `api/stock-transfers/[id]/route.ts` | Ship `6.000` from A `20.000` to B `5.000`, receive `5.000` and record loss `1.000`. Verify A `14.000`, B `11.000` then `10.000`, and `2.000 KWD` equivalent loss. Approval and reservation release create no movement. Lock and claim the approved shipment before deduction. Duplicate ship or concurrent cancellation cannot issue or release the same share twice. |
| W06 | `lib/sales/sale-finalisation.ts` | `finaliseSaleLineStock` sells `2.000` from `10.000` at `3.000 KWD`, then accepts a `1.000` return. Verify balances `8.000` and `9.000`, sale `6.000 KWD` and return `3.000 KWD`. |
| W07 | `api/sales/[id]/route.ts` | Void a `2.000`-unit sale worth `6.000 KWD`. Verify `8.000` becomes `10.000` through one compensating movement. Restored reservations produce no extra physical movement. |
| W08 | `lib/pos/split-issuance.ts`, `lib/pos/split-terminal.ts` | `deductOrderRecipes` consumes `0.250` kg for each of two portions sold for `6.000 KWD` total. Verify `2.000` kg becomes `1.500` kg exactly once across split payments. `reserveSerialShare` produces no physical movement. Terminal and checkout `partReservationIssue` checks use the whole lock set before authoritative validation. |
| W09 | `api/layaways/[id]/complete/route.ts` | Complete a layaway of `3.000` units worth `9.000 KWD` against `10.000`. Verify one outgoing effect and balance `7.000`. |
| W10 | `api/sales-orders/[id]/route.ts` | Prepare the complete sorted lock set for both operations. Reserve and release `3.000` units from `10.000` on a `9.000 KWD` order. Verify physical stock remains `10.000`, no movement and no additional financial posting. Edit a draft from warehouse A/item X to B/item Y while confirming. Reserve only Y in B. A last-line shortage leaves the original draft, lines and every reservation unchanged. |
| W11 | `api/sales-orders/[id]/create-invoice/route.ts` | Fulfil `3.000` reserved units worth `9.000 KWD`. Verify stock `10.000` becomes `7.000`, reservation is released, and only one physical deduction occurs. |
| W12 | `api/purchase-orders/[id]/receive/route.ts` | Receive `4.000` units worth `5.000 KWD` into `6.000`. Verify incoming quantity `4.000` and balance `10.000`. Record the receipt and line identity on the movement. With `updateStock=false` persist the receipt with zero posted quantity and no movement. |
| W13 | `api/purchase-orders/[id]/create-invoice/route.ts` | Invoice `4.000` units worth `5.000 KWD`. When stock is updated, verify `6.000` becomes `10.000` once. When already received or stock update is disabled, verify no duplicate incoming movement. |
| W14 | `api/purchase-receipts/[id]/route.ts` | Cancel a physically posted receipt of `4.000` worth `5.000 KWD`. Verify `10.000` becomes `6.000` through a compensating outgoing movement. With only `2.000` available and no negative authority, verify HTTP `400` with `INSUFFICIENT_STOCK`. |
| W15 | `api/purchases/[id]/route.ts` | Submit, cancel and independently delete eligible purchases for `10.000` at `1.250 KWD`. Verify the original receipt and each applicable reversal remain immutable, the correct `12.500 KWD` supplier effect occurs once, and deletion retains invoice ID and number. |
| W16 | `api/purchases/[id]/return/route.ts` | Return `2.000` units worth `2.500 KWD` from `10.000` to a supplier. Verify outgoing quantity `2.000` and balance `8.000`. |
| W17 | `api/work-orders/[id]/invoice/route.ts` | Invoice `2.000` parts worth `8.000 KWD` from `10.000`. Verify one outgoing effect and balance `8.000`. |
| W18 | `api/work-orders/[id]/route.ts` | Cancel that work order. Verify one incoming compensation restores `10.000` and the existing `8.000 KWD` reversal occurs once. |
| W19 | `api/warehouses/[id]/route.ts` | Attempt to delete a warehouse with an opening of `5.000` and a completed `10.000 KWD` sale consuming all `5.000`. Verify HTTP `409` with `RESOURCE_HAS_HISTORY`, retained warehouse identity and both movements. |
| W20 | `lib/billing/delete-tenant.ts`, `api/account/companies/route.ts` | In the existing privileged erasure test boundary, erase tenant T1 holding `5.000` units worth `10.000 KWD`. Verify tenant T2's `7.000` units worth `14.000 KWD` and movements remain unchanged. Ordinary application access cannot perform the erasure. |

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
| `src/app/api/import/parse-headers/route.ts` | Import eligibility validation |
| `src/app/api/import/preview/route.ts` | Import preview validation |
| `src/app/api/import/execute/route.ts` | Import execution and item creation |

Historical migration writers are `drizzle/0031_audit_fixes.sql`, `drizzle/0032_stock_reservation_refunds_timezone.sql` and `drizzle/0143_branch_operations.sql`. Applied migrations remain unchanged.

Test fixtures and database setup helpers are outside the runtime writer inventory. Their fixtures must satisfy the new posting contract or explicitly represent pre-cutover data.

#### FR-024 — Complete runtime writer coverage

Every runtime writer W01–W20 MUST use the shared posting contract or have the documented reservation, metadata, deletion or privileged-erasure exception.

**Acceptance criteria**

1. Execute all twenty writer scenarios in the inventory above.
2. Verify every successful physical change has the expected movement, with no unmatched change of even `0.001`.
3. Exercise each applicable outgoing writer from `2.000` with a requested decrement of `5.000` worth `10.000 KWD`. Without applicable authority, verify HTTP `400` with `INSUFFICIENT_STOCK`. Only for operations with a verified source in the Negative stock table, verify a full deduction and balance `-3.000`.
4. Verify W10 produces zero physical movements and W19 and W20 respect their independent deletion boundaries.

#### FR-025 — Integration-head writer inventory

The writer inventory MUST be refreshed after integration with station 6.1. Newly introduced or relocated writers MUST receive equivalent coverage.

**Acceptance criteria**

1. Search the integration head for direct and indirect updates of `current_stock`, warehouse-stock inserts, movement inserts, updates, deletes and raw SQL equivalents.
2. Map every runtime match to W01–W20 or an additional named writer and test.
3. Exercise each newly identified physical writer with a `2.000`-unit change at `2.000 KWD` against `10.000`. Verify the expected `12.000` or `8.000` balance and exactly one `4.000 KWD` equivalent effect.
4. Verify the final inventory contains zero unexplained runtime writers.

#### FR-026 — Import boundaries

Direct movement imports MUST remain disabled. Creating or importing an item with physical opening stock MUST obey the same opening and validation rules.

**Acceptance criteria**

1. Attempt to parse, preview and execute a `stock-movements` import containing `10.000` units worth `20.000 KWD`. Each operation returns HTTP `400` with `IMPORT_ENTITY_NOT_SUPPORTED`.
2. Import an eligible item with `10.000` opening units at `2.000 KWD`. Verify exactly one opening of `10.000` and no additional `20.000 KWD` financial posting.
3. Submit an invalid opening of `10.0001`. Verify the affected import row reports status `400` with `STOCK_QUANTITY_PRECISION`, and no opening or stock row is committed for that item.
4. Reject protected fields, including null and nested values, before stripping in layaway completion and import headers, preview, execution and job processing. Verify `400 STOCK_LEDGER_FIELDS_READ_ONLY` or the corresponding row issue without writes. Preserve `1.00000000000000001` as text and reject excess precision. Force a failed opening after item insertion among valid rows. Verify no orphan item, compatibility link, stock or movement, accurate counts and exactly one opening per successful row.

### D. Concurrency and lock order

`docs/pospay/LOCK_ORDER.md` remains authoritative.

The applicable global lock order is:

| Order | Resource |
|---:|---|
| 1 | `pos_opening_entries` |
| 2 | POS branch-bills advisory locks, in branch identifier order |
| 3 | Salon service-deposit advisory lock |
| 4 | `restaurant_orders`, `sales_orders` |
| 5 | `work_orders` |
| 6 | `sales` |
| 7 | `users` |
| 8 | `customers` |
| 9 | `gift_cards` |
| 10 | Document-number counter advisory lock |
| 11 | `items`, then `warehouse_stock` |
| 12 | `tenant_usage`, including the effects of `track_storage` |
| 13 | `fiscal_years` using `FOR KEY SHARE`, then `chart_of_accounts` using `FOR NO KEY UPDATE` |

Within a resource class, the existing applicable identifier ordering remains in force. Refine stages with the integrated 6.1 order. Lock PO then receipt at 4, purchases and dependent allocations at 6, suppliers after customers at 8, counters at 10, the complete stock set at 11, storage at 12 and GL at 13. Use write locks upfront on parents to be updated. Protect fiscal eligibility through posting with a lock conflicting with closure.

A feature-specific advisory lock guarding no row of this chain follows the placement rule in `LOCK_ORDER.md`.

#### FR-027 — Global lock order

Every stock operation MUST preserve the global order and take only the locks required by its existing operation. No new global stock lock may serialize unrelated tenants, warehouses or items.

**Acceptance criteria**

1. Exercise a cash sale of `2.000` from `10.000` for `4.000 KWD` and verify the applicable shift, document, stock, storage and GL locks follow the documented order.
2. Independently post a `3.000`-unit receipt worth `6.000 KWD` in another tenant while the first transaction holds its stock locks. Verify the unrelated posting completes.
3. Verify no order inversion or SQLSTATE `40P01` occurs in the successful acceptance races.

#### FR-028 — Complete and deterministic stock lock set

A multi-item or multi-warehouse operation MUST determine every affected stock key before posting its first movement. Item locks MUST be acquired in ascending item identifier order, followed by warehouse-stock locks in ascending `item_id`, then `warehouse_id` order within the tenant. W10 reservation and release must use the same full lock pass before the first reservation write, even though neither posts a movement.

**Acceptance criteria**

1. Seed X and Y with `10.000` each at `2.000 KWD`.
2. Concurrently submit documents listing X then Y and Y then X, each deducting `2.000` of both items.
3. Verify both documents complete for `8.000 KWD` each, X and Y both finish at `6.000`, and no deadlock occurs.
4. Repeat with opposite warehouse input orders and verify the same deterministic lock ordering.
5. Repeat with W10 reservations and releases in opposite line orders as specified in the concurrency matrix.

#### FR-029 — Existing stock row locks

Every affected existing warehouse-stock row MUST be locked using `FOR UPDATE` before the balance is read for posting.

**Acceptance criteria**

1. Hold an uncommitted change from `10.000` to `6.000`.
2. Submit a concurrent sale of `7.000` worth `14.000 KWD` without negative authority.
3. Verify the sale waits for the locked balance and returns HTTP `400` with `INSUFFICIENT_STOCK` after the first change commits. Stock remains `6.000`.

#### FR-030 — Missing-row serialization

Missing-row creation MUST be serialized consistently with existing-row locking. Its insertion trigger MUST NOT introduce an inverted lock order.

**Acceptance criteria**

1. Seed item X with `10.000` and leave item Y without a stock row.
2. Concurrently process documents in opposite input orders adding `2.000` to X and `3.000` to Y at `2.000 KWD`.
3. Verify X finishes at `14.000`, Y at `6.000`, exactly one Y row exists, both documents total `10.000 KWD` each, and no storage-before-stock lock inversion occurs.

#### FR-031 — Storage-trigger ordering

Movement insertion and other tracked inserts or deletes MUST account for the `track_storage` trigger on `tenant_usage`. A transaction MUST NOT acquire a later required stock lock after obtaining the storage lock for an earlier line.

**Acceptance criteria**

1. Process a document with X `10.000`, Y `8.000` and missing Z, receiving `1.000`, `2.000` and `3.000` respectively at `2.000 KWD`.
2. Verify the complete stock lock and missing-key serialization set is established before the first applicable tracked insertion.
3. Verify final balances X `11.000`, Y `10.000`, Z `3.000`, receipt total `12.000 KWD`, and no inverted lock acquisition under a competing reversed-order document.

#### FR-032 — Serialized posting order

Posting positions MUST reflect the serialized physical changes, including multiple changes within one transaction.

**Acceptance criteria**

1. From `5.000`, receive `6.000` and record a `1.000` transit loss in the same receipt transaction.
2. Verify the incoming position precedes the loss position and balances are `11.000` then `10.000`.
3. Verify the `2.000 KWD` equivalent loss at `2.000 KWD` per unit remains distinguishable even when timestamps match.

#### FR-033 — Stock before GL locks

No stock writer may acquire fiscal-year or general-ledger account locks before its required stock locks.

**Acceptance criteria**

1. Process a sale of `3.000` from `10.000` for `6.000 KWD` with automatic GL posting enabled.
2. Verify stock locks precede fiscal-year and account locks, stock finishes at `7.000`, and the normal `6.000 KWD` accounting effect occurs once.
3. Force a required GL posting failure. Verify HTTP `500` with `GL_POSTING_FAILED`, original stock `10.000` and zero committed movement, payment or voucher changes.
4. Receive a transfer with loss and non-zero pairs. Verify one transaction handle prepares all ordinary, loss, reversal and rounding vouchers and locks their complete fiscal-year and account union before writing. Race closure in both orders. Either the whole posting precedes closure or closed-year refusal commits no effects.

#### FR-034 — Existing writer lock-order corrections

Existing affected paths that violate the authoritative order MUST be corrected. This includes purchase-order invoicing with optional stock receipt and any earlier tracked insert preceding required stock locks.

**Acceptance criteria**

1. Invoice `4.000` purchase-order units at `1.250 KWD` with stock update enabled against `6.000`.
2. Verify the stock lock precedes the first applicable storage and GL locks, the balance is `10.000`, and the purchase amount is `5.000 KWD`.
3. Repeat with stock update disabled. Verify no physical movement and unchanged stock of `6.000`.
4. Run competing purchase-order invoicing and selling on the same item. Verify both accepted effects survive without SQLSTATE `40P01`.
5. For W12 verify `nextDocumentNumber` for `GRN` precedes all item and stock locks. Acquire the complete stock set before the first tracked insert can lock `tenant_usage`. Prove both boundaries under contention.

#### FR-035 — Transaction failure safety

Deadlocks, serialization failures, lock timeouts and transaction rollbacks MUST leave no partial stock posting.

**Acceptance criteria**

1. Force SQLSTATE `40P01` or `40001` during a `3.000`-unit transaction worth `6.000 KWD` against `10.000`. After existing retry handling is exhausted, verify HTTP `409` with `STOCK_CONCURRENCY_CONFLICT`.
2. Force SQLSTATE `55P03` for the same operation. Verify HTTP `503` with `STOCK_LOCK_TIMEOUT`.
3. Force an unexpected persistence rollback. Verify HTTP `500` with `STOCK_POSTING_FAILED`.
4. For each unsuccessful outcome verify stock `10.000`, no new movement and `0.000 KWD` committed financial effect.

### E. Historical backfill and opening balances

#### FR-036 — Cutover opening baseline

A new numbered migration MUST establish exactly one opening from the actual `warehouse_stock.current_stock` of every existing warehouse-stock key at cutover, including zero and negative balances.

**Acceptance criteria**

1. Seed existing warehouse-stock balances of `25.000`, `0.000` and `-2.500` at `2.000 KWD` per unit.
2. Apply the migration and verify three openings with exactly those quantities and balances.
3. Verify the combined illustrative stock value remains `45.000 KWD` and the migration posts `0.000 KWD` financially.

#### FR-037 — Preserve physical quantities

Migration MUST preserve every existing warehouse-stock quantity, including fractional and negative stock.

**Acceptance criteria**

1. Capture stock values `12.345`, `0.001`, `0.000` and `-1.125` before migration.
2. Compare every key after migration and verify exact equality.
3. At `2.000 KWD` per unit, verify the combined illustrative value remains `22.442 KWD`.

#### FR-038 — Identifiable openings

Opening movements MUST use a dedicated `opening_balance` reference and distinguish cutover openings from newly established item openings, ordinary receipts and adjustments.

**Acceptance criteria**

1. Establish a migrated opening of `10.000`, a new-item opening of `4.000` and a subsequent purchase receipt of `2.000` worth `4.000 KWD`.
2. Verify the two openings are identifiable by origin and the purchase remains an ordinary incoming movement.
3. Verify operational purchase totals include only `4.000 KWD`.

#### FR-039 — Idempotent migration

Each migrated stock key MUST receive exactly one cutover opening. Repeating the data operation MUST preserve the original baseline and all later postings.

**Acceptance criteria**

1. Migrate `10.000`, then sell `2.000` for `4.000 KWD`.
2. Repeat the migration data operation twice.
3. Verify one opening of `10.000`, one outgoing movement of `2.000`, final stock `8.000` and unchanged sale amount `4.000 KWD`.
4. Verify a duplicate authoritative opening is rejected at the database boundary with SQLSTATE `23505`.

#### FR-040 — Preserve historical movement evidence

Existing movement IDs, source references, quantities, types, timestamps, branch stamps, actor information, cost centres and notes MUST remain unchanged.

**Acceptance criteria**

1. Capture historical movements including a negative outgoing quantity of `-2.000`, an unsigned adjustment of `3.000` and an original purchase worth `12.500 KWD`.
2. Apply migration and compare all pre-existing business fields by movement ID.
3. Verify all original values and document amounts match exactly. Only the new ledger metadata may classify these rows as legacy.

#### FR-041 — Unavailable historical balances

Every pre-cutover movement MUST remain legacy history with an explicitly unavailable running balance. No historical reconstruction or inferred opening is permitted.

**Acceptance criteria**

1. Seed actual stock of `16.000`, historical receipt `8.000`, sale `3.000` and return `1.000`.
2. Migrate and verify all three earlier balances are unavailable, including the apparently complete history.
3. Verify exactly one opening of `16.000`, no inferred opening of `10.000`, and unchanged illustrative value `32.000 KWD` at `2.000 KWD` per unit.
4. Verify a historical adjustment of ambiguous direction remains unchanged and receives no invented signed effect.

#### FR-042 — Historical null warehouses

Historical movements with `warehouse_id IS NULL` MUST remain unassigned and separately reportable. They MUST NOT be attributed to a default warehouse.

**Acceptance criteria**

1. Seed A with `10.000`, B with `5.000`, and a historical null-warehouse receipt of `3.000` worth `6.000 KWD`.
2. Migrate and verify openings remain A `10.000` and B `5.000`.
3. Verify the historical receipt retains its null warehouse and unavailable balance and appears only within permitted legacy reporting scope.

#### FR-043 — Post-cutover completeness

Every post-cutover physical movement MUST carry a valid warehouse, posting position, base-unit quantity and balance. Ordinary application access MUST NOT create a legacy exception.

**Acceptance criteria**

1. Submit an incoming receipt of `2.000` worth `4.000 KWD` without a warehouse. Verify HTTP `400` with `WAREHOUSE_REQUIRED`.
2. Submit the receipt with a client-supplied legacy classification. Verify HTTP `400` with `STOCK_LEDGER_FIELDS_READ_ONLY`.
3. Attempt incomplete ordinary database insertions missing the warehouse, position or balance. Verify constraint refusal with SQLSTATE `23514` or `23502` according to the applicable enforced constraint, with zero committed movement or stock change.

#### FR-044 — Existing stock without movement history

This is the no-history case of FR-036. Run it in the same migration suite and retain FR-044 for the subsequent sale check.

**Acceptance criteria**

1. Seed `8.000` on hand without movements at `2.000 KWD` per unit.
2. Migrate and verify one opening of `8.000` and unchanged illustrative value `16.000 KWD`.
3. Sell `1.250` for `2.500 KWD`. Verify the next balance is `6.750`.

#### FR-045 — Consistent cutover boundary

Migration and ordinary posting MUST have a consistent cutover boundary. A concurrent physical change MUST be included exactly once.

**Acceptance criteria**

1. Start from `10.000` and race cutover against a receipt of `2.000` worth `4.000 KWD`.
2. If the receipt completes before the boundary, verify opening `12.000` and no second authoritative receipt for that effect.
3. If it completes after the boundary, verify opening `10.000` followed by incoming `2.000` and balance `12.000`.
4. Verify final stock `12.000` and exactly one `4.000 KWD` receipt in both outcomes.

#### FR-046 — Financial neutrality of openings

Any opening, historical classification or reconciliation MUST NOT create cash movements, supplier balances, accounting vouchers, revenue, expenses or additional inventory value.

**Acceptance criteria**

1. Seed stock of `25.000` at `2.000 KWD`, supplier balance `30.000 KWD`, cash `100.000 KWD` and existing inventory value `50.000 KWD`.
2. Migrate and reconcile.
3. Verify stock `25.000`, supplier balance `30.000 KWD`, cash `100.000 KWD`, inventory value `50.000 KWD`, and zero new financial vouchers.

#### FR-047 — Migration discipline

The migration MUST comply with Constitution IV. The PM assigns its number in merge order. The journal entry MUST be contiguous with a newer `when`. The migration MUST run inside the existing migration transaction and disclose its data change in the PR.

**Acceptance criteria**

1. Verify the new numbered migration and journal entry follow their immediate predecessor and no applied migration is edited.
2. Apply the migration within the existing transaction to a fixture containing `10.000` units worth `20.000 KWD`.
3. Force a later migration failure and verify the complete migration transaction rolls back, leaving the original `10.000` and financial records unchanged.
4. Verify the PR's `Data change` section identifies affected warehouse-stock keys, opening rows, legacy movements and privilege changes.
5. Verify `npm run validate:migrations` passes.

### F. Reconciliation and audit

#### FR-048 — Warehouse-to-ledger reconciliation

`src/lib/audit/stock-audit.ts` MUST compare every warehouse-stock key with its latest authoritative ledger balance.

**Acceptance criteria**

1. Seed one key with stock and ledger `10.000` and another with stock `7.000` and ledger `8.000`.
2. Reconcile and verify exactly one latest-balance mismatch of `-1.000`.
3. At `2.000 KWD` per unit, verify the discrepancy represents `2.000 KWD` without posting that amount.

#### FR-049 — Zero reconciliation tolerance

Reconciliation MUST compare exact three-decimal quantities. A difference of `0.001` in either direction is a discrepancy.

**Acceptance criteria**

1. Compare expected `10.000` with actual `9.999`, `10.000` and `10.001`.
2. Verify differences `-0.001` and `+0.001` are reported and the equal fixture produces no mismatch.
3. At `2.000 KWD` per unit, each discrepancy represents `0.002 KWD`.

#### FR-050 — Independent continuity verification

Reconciliation MUST independently replay authoritative movements from the opening or permitted implicit zero and compare every recorded intermediate balance.

**Acceptance criteria**

1. Seed opening `10.000`, incoming `5.000` showing incorrect balance `14.000`, and outgoing `2.000` showing final balance `13.000`.
2. Verify the audit identifies the incorrect receipt against expected `15.000`, even with correct final stock `13.000`.
3. Verify the `4.000 KWD` sale and `10.000 KWD` receipt at `2.000 KWD` remain unchanged.

#### FR-051 — Complete discrepancy detection

The audit MUST distinguish missing history, missing warehouse stock, latest-balance mismatches, broken continuity, missing positions, duplicate positions, duplicate openings, incomplete authoritative movements and unavailable historical information.

**Acceptance criteria**

Seed each case independently using controlled fixtures. Corrupt fixtures may be prepared outside ordinary application privileges solely for audit testing.

| Fixture | Required finding |
|---|---|
| Warehouse stock `8.000` worth `16.000 KWD` without required history | `MISSING_STOCK_HISTORY` |
| Authoritative movement balance `8.000` without a warehouse-stock row | `MISSING_WAREHOUSE_STOCK` |
| Latest ledger `10.000`, physical `9.999` | `STOCK_BALANCE_MISMATCH` |
| Receipt of `2.000` after `10.000` showing `11.000` | `STOCK_CONTINUITY_MISMATCH` |
| Two authoritative movements sharing one posting position | `DUPLICATE_STOCK_POSITION` |
| Positions `1,3,4` with opening `10.000`, receipt `+5.000`, sale `-2.000`, correct balances `10.000,15.000,13.000`, stock `13.000` and latest position `4` | One `STOCK_POSITION_GAP` at position `3` (expected `2`), zero arithmetic or final-balance mismatches |
| Two opening baselines of `10.000` | `DUPLICATE_STOCK_OPENING` |
| Authoritative movement missing warehouse, position or balance | `INCOMPLETE_STOCK_MOVEMENT` |
| Legacy movement of `2.000` worth `4.000 KWD` without warehouse attribution | `LEGACY_WAREHOUSE_UNAVAILABLE` |
| Legacy movement with unavailable historical balance | `LEGACY_BALANCE_UNAVAILABLE` |

Legacy availability findings are informational and MUST NOT create a false post-cutover mismatch. For each key, authoritative positions start at 1 even after implicit zero. Check successive distinct positions for gaps independently of arithmetic and duplicate detection. Exclude legacy rows. An untouched implicit-zero key needs no movement.

#### FR-052 — Actionable audit findings

Each discrepancy MUST identify tenant-scoped item, warehouse where known, expected balance, actual balance, signed difference, finding type and relevant movement where available. For a position gap include expected and observed positions and the first movement after the gap. Do not infer any missing quantity or monetary loss.

**Acceptance criteria**

1. Seed T1/A/X with expected `10.000`, actual `9.999` and latest movement M1.
2. Verify the finding exposes T1, A, X, M1, `10.000`, `9.999`, `-0.001` and `STOCK_BALANCE_MISMATCH`.
3. Verify the difference corresponds to `0.002 KWD` at `2.000 KWD` per unit.
4. Verify unknown legacy fields remain explicitly unavailable and do not become artificial zero values.

#### FR-053 — Consistent audit snapshot

Reconciliation MUST observe a consistent snapshot and MUST NOT report false mismatches caused by an in-progress transaction.

**Acceptance criteria**

1. Pause a `3.000`-unit receipt worth `6.000 KWD` while changing stock from `10.000` to `13.000`.
2. Run reconciliation concurrently.
3. Verify the audit sees either the complete `10.000` state or the complete `13.000` state and reports zero false balance mismatches.
4. Roll back the receipt in a separate run and verify reconciliation continues to report the consistent `10.000` state.

#### FR-054 — Read-only audit

Reconciliation MUST NOT silently repair, insert, update or delete stock or ledger records.

**Acceptance criteria**

1. Seed warehouse stock `9.000` against ledger `10.000`, representing a `2.000 KWD` difference at `2.000 KWD` per unit.
2. Run reconciliation twice.
3. Verify identical findings, warehouse stock `9.000`, ledger balance `10.000`, unchanged movement count and `0.000 KWD` financial effect.
4. Attempt an ordinary SQL `UPDATE` of the audited movement as `app_user`. Verify SQLSTATE `42501` and unchanged evidence.

#### FR-055 — Independent negative-stock findings

Negative stock MUST be reported separately from ledger mismatches.

**Acceptance criteria**

1. Authorise a deduction of `5.000` from `2.000` worth `10.000 KWD`.
2. Verify ledger and warehouse stock both equal `-3.000`.
3. Verify one `NEGATIVE_STOCK` finding and zero balance or continuity mismatches.
4. Change the controlled warehouse fixture to `-3.001`. Verify the negative finding remains and a separate mismatch of `-0.001` is reported.

#### FR-056 — Legitimate reversals and deleted invoices

Existing stock, sale, purchase and accounting audits MUST recognise valid compensating movements, migration openings and durable references to legitimately deleted purchase invoices.

**Acceptance criteria**

1. Void a `2.000`-unit sale worth `6.000 KWD` and verify its original and reversal are not unexplained orphans.
2. Cancel a purchase receipt of `4.000` worth `5.000 KWD` and verify the same.
3. Delete an eligible purchase of `10.000` worth `12.500 KWD`. Verify the original and reversal remain traceable through invoice ID and number without an orphan finding.
4. Seed an unexplained missing purchase reference for `10.000` without reversal evidence. Verify an `ORPHANED_STOCK_MOVEMENT` finding.
5. Verify an opening of `25.000` worth `50.000 KWD` generates no missing-document or accounting mismatch.
6. Run the complete accounting audit on migrated PGlite. A valid non-zero pair, zero difference, legacy movement, opening and linked compensation produce no spurious finding. Independently seed missing, orphan, duplicate, unexpected zero-basis, wrong-account, wrong-side and wrong-amount legs in isolated corrupt fixtures. Identify each mismatch by tenant and movement without multiplying stock quantities.

#### FR-057 — Complete reconciliation coverage

Audit result limits MUST NOT silently exclude stock keys. Total finding counts and any truncated detail set MUST remain distinguishable.

**Acceptance criteria**

1. Seed `501` scoped stock keys, each with expected `10.000` and actual `9.999` at `2.000 KWD` per unit.
2. Run reconciliation and verify all `501` discrepancies are counted, representing a combined difference of `-0.501` units and `1.002 KWD`.
3. If detail is limited to `500`, verify total `501`, displayed `500`, and an explicit indication that additional details exist.
4. Verify a discrepancy placed exclusively beyond the first `500` keys is detected.
5. Reload after runner restart, pagination and dismissal. The original run still reports `501` and its full category totals separately from visible detail. A failed module or persistence error cannot mark an incomplete run successful.

### G. Immutability and tenant isolation

#### FR-058 — Append-only application privileges

`stock_movements` MUST be append-only for `app_user`. Effective privileges MUST permit required `SELECT` and `INSERT` operations and deny `UPDATE`, `DELETE` and `TRUNCATE`.

**Acceptance criteria**

1. As `app_user` in the appropriate tenant context, read an existing opening of `10.000` and insert a valid `2.000` receipt worth `4.000 KWD` through the posting contract.
2. Independently attempt `UPDATE`, `DELETE` and `TRUNCATE` against the ledger.
3. Verify each database operation fails with SQLSTATE `42501` and the ledger remains at `12.000`.
4. Re-read history through the existing GET operation after each failed transaction and verify the original movement IDs, quantities and balances remain intact.
5. After committing a valid `stock_rounding` pair, independently update a leg, delete it, move it to another voucher, change its type and reclassify an ordinary row into that type. Expect `42501` for each application attempt. Both legs remain identical. Ordinary unrelated GL workflows still work.

#### FR-059 — Effective application-role grants

The migration MUST explicitly account for broad grants introduced by `drizzle/0073_rls_app_role.sql`, including effective access inherited through existing grants.

**Acceptance criteria**

1. Apply the existing broad-grant migration and then the stock-ledger migration to a fixture containing `10.000` units worth `20.000 KWD`.
2. Verify effective `app_user` privileges allow `SELECT` and `INSERT` and deny `UPDATE`, `DELETE` and `TRUNCATE`.
3. Attempt each forbidden database action and verify SQLSTATE `42501`, retained `10.000` balance and unchanged `20.000 KWD` equivalent value.

#### FR-060 — Compensating entries

A correction, cancellation or void MUST append the appropriate compensating movement. It MUST NOT edit, replace or delete the original movement.

**Acceptance criteria**

1. Sell `3.000` from `10.000` for `6.000 KWD`, then void it.
2. Verify the original outgoing movement remains at balance `7.000`, a new incoming movement restores `10.000`, and the existing `6.000 KWD` financial reversal occurs once.
3. Repeat the void without a replay contract and verify HTTP `400` with `INVALID_DOCUMENT_STATE`, with no third physical movement.

#### FR-061 — Purchase deletion with retained ledger evidence

Existing purchase deletion eligibility MUST remain unchanged. An eligible invoice that received stock MUST be deleted only together with the necessary compensating movements and a durable invoice reference containing both its ID and invoice number.

The deletion MUST preserve all historical movements and compensate only the stock actually received and still outstanding for reversal. It MUST apply FR-077 to every required deduction. For an eligible negative supplier return, compensate its outstanding issue in the opposite direction, release the original allocations and reverse its signed financial effects once. Retain the deleted return's ID and number.

**Acceptance criteria**

1. Receive `10.000` at `1.250 KWD` into `4.000` against eligible unpaid pending invoice `P1`, number `PUR-0001`.
2. Delete it and verify HTTP `200`, source invoice removal, original incoming balance `14.000`, compensating outgoing balance `4.000`, and one supplier reversal of `12.500 KWD`.
3. Verify the original receipt and reversal remain readable, with `P1` and `PUR-0001` available independently of the deleted invoice.
4. Delete an eligible draft invoice for `10.000` worth `12.500 KWD` that never received stock. Verify HTTP `200`, no physical movement and no supplier reversal.
5. Attempt deletion of an invoice with an ineligible status. Verify HTTP `400` with `PURCHASE_DELETE_INVALID_STATUS`.
6. Attempt deletion of an otherwise eligible purchase with `1.000 KWD` paid. Verify HTTP `400` with `PURCHASE_HAS_PAYMENTS`.
7. Attempt to reverse `10.000` with only `2.000` available and no applicable negative authority. Verify HTTP `400` with `INSUFFICIENT_STOCK` and no invoice deletion or financial reversal.
8. Repeat with `pos_profiles.allowNegativeStock` enabled. At baseline verify the same atomic refusal as check 7. Only if T003 documents an independent existing purchase-deletion entitlement, also verify HTTP `200`, full deduction of `10.000`, balance `-8.000`, one `12.500 KWD` supplier reversal and durable invoice evidence for its holder.
9. Seed a purchase with documented receipt of `6.000` from an invoice quantity of `10.000`, where existing deletion eligibility permits it. Verify reversal of exactly `6.000`, with no fictitious deduction of `4.000`.
10. Where required historical receipt evidence is insufficient to identify the quantity or warehouse reliably, verify HTTP `409` with `PURCHASE_STOCK_REVERSAL_UNRESOLVED` and no guessed reversal.
11. Force failure of the reversal movement or its durable reference. Verify HTTP `500` with `STOCK_POSTING_FAILED` and rollback of the invoice deletion, supplier update, stock change and associated financial entries.
12. Receive the FR-080.1 carton and return 12 pieces. Verify a pending unpaid supplier return of `−5.000 KWD`, stock `12.000`, net supplier increase `5.000 KWD` and rounding debit `0.004 KWD`. Delete that eligible return. Restore 12 by one linked incoming movement, supplier `+5.000 KWD`, original return allowance and rounding credit `0.004 KWD`. Reverse the return voucher once. Keep its ID and number. Deleting the eligible original now removes 24, reverses `10.000 KWD` and debits rounding `0.008 KWD`. Stock, supplier delta, Inventory and rounding net to zero. Repeat with eligible return cancellation, retries and injected failure. No duplicate, partial effect or physical reversal of unposted quantities.

#### FR-062 — Item and warehouse deletion integrity

Ordinary item or warehouse deletion MUST NOT erase ledger history or leave an unexplained missing stock key.

**Acceptance criteria**

1. Seed an opening of `5.000` and a sale of `5.000` worth `10.000 KWD`, leaving zero stock.
2. Attempt ordinary deletion of the warehouse and independently of the item.
3. Verify HTTP `409` with `RESOURCE_HAS_HISTORY` for each destructive operation, both movements and their identities retained, and unchanged financial records.
4. Verify permitted deactivation retains the same ledger and historical balances.

#### FR-063 — Privileged tenant erasure

The existing privileged tenant-erasure workflow MUST remain isolated from ordinary application privileges. This station grants no new erasure authority.

**Acceptance criteria**

1. Seed T1 with `5.000` units worth `10.000 KWD` and T2 with `7.000` worth `14.000 KWD`.
2. Attempt ordinary application erasure without the existing authority. Verify HTTP `403` with `FORBIDDEN` and unchanged data for both tenants.
3. Exercise both the billing helper and live company-deletion route in independent authorised fixtures with receipt lines, posted pairs, compensations and retained references. Verify T1's permitted records are removed and T2's stock, movements and `14.000 KWD` equivalent value remain unchanged.
4. Verify `app_user` still cannot delete ledger records directly and receives SQLSTATE `42501`.

#### FR-064 — Tenant isolation and forced RLS

Both stock tables MUST retain enabled and forced RLS. Every tenant read and write MUST execute within the existing tenant context and explicitly filter by tenant.

**Acceptance criteria**

1. Seed T1 with `10.000` and T2 with `25.000` at `2.000 KWD` per unit.
2. Query both stock tables under each tenant's application role. Verify T1 sees only `10.000` and T2 sees only `25.000`.
3. Verify enabled and forced RLS on both tables.
4. Attempt a cross-tenant document lookup. Verify HTTP `404` with `ROW_NOT_FOUND`.
5. Attempt a foreign-tenant movement insertion under the wrong tenant context. Verify SQLSTATE `42501`, no movement and no change to either tenant's `20.000 KWD` or `50.000 KWD` equivalent stock.

#### FR-065 — Scoped references

Warehouse, item, branch, actor, cost-centre and document references MUST belong to the current tenant and applicable user scope. Client input MUST NOT supply another actor's authority.

**Acceptance criteria**

1. Submit a `2.000`-unit operation worth `4.000 KWD` containing a foreign-tenant reference in its body. Verify HTTP `400` with `VALIDATION_FAILED`.
2. Request a foreign or inaccessible item or warehouse by ID. Verify HTTP `404` with `ITEM_NOT_FOUND` or `WAREHOUSE_NOT_FOUND`, respectively.
3. Explicitly select an unauthorised branch. Verify HTTP `403` with `BRANCH_OUT_OF_SCOPE`.
4. Supply contradictory document and warehouse branch stamps. Verify HTTP `409` with `BRANCH_MISMATCH`.
5. Verify each refusal leaves both tenants' initial `10.000` stock and financial records unchanged.

#### FR-066 — Warehouse branch stamping

A movement MUST carry the branch of the affected warehouse at posting time. A transfer MUST stamp each physical leg independently.

**Acceptance criteria**

1. Transfer `6.000` units worth `12.000 KWD` from warehouse A in branch BA to warehouse B in branch BB.
2. Verify A records `20.000` to `14.000` under BA and B records `5.000` to `11.000` under BB.
3. Verify a later permitted branch configuration change does not rewrite either historical branch stamp.
4. Attempt a posting that contradicts the required warehouse branch. Verify HTTP `409` with `BRANCH_MISMATCH`.

#### FR-067 — Branch-scoped disclosure

A user with access to one branch MUST NOT obtain another branch's movements, openings, balances, reconciliation findings or export data.

Audit start, results and progress remain company-only. After authentication and applicable operation permissions, check any explicit `branchId` query parameter against actor scope before `requireCompanyScreen`. An out-of-scope selection fails first with `BRANCH_OUT_OF_SCOPE`. An in-scope selection or no selection still requires company access. The audit has no branch filter. Reject a selector from a company-authorised caller with `400 VALIDATION_FAILED` to prevent an unintended company-wide operation. Only an authorised request without a selector may proceed. Enforce `manageSettings` for start and `viewActivityLogs` for reading results and progress, including stored findings. Generic alert surfaces must exclude audit records.

**Acceptance criteria**

1. Seed BA with `10.000` worth `20.000 KWD` and BB with `25.000` worth `50.000 KWD`.
2. Read history, reports, exports and available reconciliation results as a BA-only user. Verify no BB row, balance, amount, identifier or aggregate contribution is disclosed.
3. Explicitly select BB. Verify HTTP `403` with `BRANCH_OUT_OF_SCOPE`.
4. Request a BB document by an inaccessible identifier. Verify HTTP `404` with `ROW_NOT_FOUND`.
5. As the BA-only user, request audit start, results and progress separately with BB, with BA and without a selector. Expect HTTP `403` with `BRANCH_OUT_OF_SCOPE` for BB and `COMPANY_SCOPE_REQUIRED` for the other two. Verify no job starts and no findings, counts or progress leak. Verify the company-authorised cases above.
6. Repeat with company scope lacking the operation permission and with a different tenant. No audit payload, ID, progress, counts or mutation access through WebSockets or generic AI alert lists, filters, unread totals, dismissals or bulk actions. Authorised company users retain scoped HTTP results and progress.

#### FR-068 — Database-enforced ledger integrity

The database MUST reject incomplete or inconsistent authoritative movement entries. Ordinary application privileges MUST NOT create legacy exceptions or bypass the posting contract.

**Acceptance criteria**

1. Establish an authoritative balance of `10.000` and attempt malformed entries representing `2.000` units worth `4.000 KWD`.
2. Verify missing required authoritative fields fail the applicable not-null or check constraint with SQLSTATE `23502` or `23514`.
3. Use a fresh posting key and the next unused position. Verify an invalid signed magnitude and a wrong resulting balance independently fail with SQLSTATE `23514`.
4. In separate transactions use otherwise well-formed rows with fresh IDs and posting keys. Duplicate an ordinary position, then separately repeat a permitted opening at position 1. Both must fail with SQLSTATE `23505` before predecessor or running-balance checks can return `23514`.
5. Verify an ordinary application request attempting to create legacy metadata returns HTTP `400` with `STOCK_LEDGER_FIELDS_READ_ONLY`.
6. Verify all refused entries leave stock `10.000`, history unchanged and `0.000 KWD` committed financial effect.

### H. Movement history and reporting

#### FR-069 — Movement history fields

The existing stock-movements history MUST expose the balance after each movement, its base unit, physical direction and applicable source reference.

**Acceptance criteria**

1. Sell `2.125` kg from `15.250` kg at `4.000 KWD` per kg.
2. Read the movement history and verify outgoing quantity `2.125`, direction `out`, unit kg, balance `13.125`, and the reference to the `8.500 KWD` sale.
3. Verify the opening is identifiable separately from the sale.
4. Verify a deleted purchase's durable ID and invoice number remain readable.

#### FR-070 — Consistent API, report and export

The existing movement API, inventory report and stock-movement export MUST expose consistent balance, unit, direction, opening and source-reference information.

**Acceptance criteria**

1. Establish opening `10.000`, receipt `5.000` and sale `2.000` worth `4.000 KWD`.
2. Read the API, inventory report and export for the same scope.
3. Verify all three surfaces agree on the movement identities, quantities, directions, base units and balances `10.000`, `15.000`, `13.000`.
4. Verify deleted purchase `PUR-0001` for `12.500 KWD` retains its invoice ID and number across all three surfaces.
5. Link one `10.000` receipt to two compensations of `4.000` and `6.000`. Filter to that invoice. Verify three distinct movement IDs exactly once across pages of size two, report and export, with one invoice identity, total incoming `10.000`, outgoing `10.000` and net `0.000`.

#### FR-071 — Filter-independent balances

Search, date filters, movement-type filters and pagination MUST preserve stored balances and MUST NOT derive them from the visible subset.

**Acceptance criteria**

1. Establish opening `10.000`, receipt `5.250`, sale `2.125` worth `8.500 KWD`, and adjustment `-1.125`.
2. Query only the sale using each supported filter and a page size of one.
3. Verify its balance remains `13.125` on every surface, even when preceding and following movements are excluded.
4. Verify a search with no matches returns an empty result without changing the stored `12.000` final stock or any document amount.

#### FR-072 — Stable history ordering

History MUST provide deterministic ordering for movements of the same warehouse and item, including movements sharing a timestamp.

**Acceptance criteria**

1. Record a receipt of `5.000` and an outgoing sale of `2.000` worth `4.000 KWD` against `10.000` with the same timestamp.
2. Read the history repeatedly and with page size one.
3. Verify the two movements retain their authoritative relative order, balances `15.000` and `13.000`, and appear exactly once across a stable result set.

#### FR-073 — Explicit legacy availability

Every historical movement lacking an authoritative balance MUST display an explicit unavailable state. Missing balances MUST NOT appear as numeric zero.

**Acceptance criteria**

1. Migrate a historical receipt of `3.000` worth `6.000 KWD` against actual stock of `10.000`.
2. Verify the API represents the historical balance as null with an explicit legacy/unavailable classification.
3. Verify English history displays “Balance not available” and Arabic history displays the translated equivalent.
4. Verify the export distinguishes unavailable balances from a genuine `0.000` balance and the opening remains `10.000`.

#### FR-074 — Opening classification and turnover totals

Opening balances MUST be identifiable in history and exports and excluded from ordinary purchase, sale, waste and operational turnover totals.

**Acceptance criteria**

1. Migrate an opening of `10.000` at `2.000 KWD`, receive `5.000` for `10.000 KWD`, sell `2.000` for `6.000 KWD` and record loss `1.000` at `2.000 KWD`.
2. Verify final stock `12.000`, operational receipts `5.000`, sales `2.000` and loss `1.000`.
3. Verify the opening contributes `0.000 KWD` to purchase, sale, waste and turnover totals and does not add `20.000 KWD` to inventory valuation.
4. In the same-day AI summary exclude openings from counts and quantities and retain fractional movements of `0.125`. An opening alone or a movement in another tenant, branch or warehouse cannot qualify a workspace operational movement check. Verify all warehouse-stock response paths succeed with position `9007199254740993` and either omit it or return that exact decimal string.

#### FR-075 — Existing access permissions

The existing `manageInventory` permission and applicable branch scope MUST remain enforced for stock history. Existing document, report, export and audit permissions MUST remain independently enforced.

**Acceptance criteria**

1. Request history for `10.000` units worth `20.000 KWD` without authentication. Verify HTTP `401` with `UNAUTHORIZED`.
2. Repeat with an authenticated user lacking `manageInventory`. Verify HTTP `403` with `FORBIDDEN`.
3. Repeat with a permitted user explicitly selecting an inaccessible branch. Verify HTTP `403` with `BRANCH_OUT_OF_SCOPE`.
4. Simulate unavailable permission resolution for a user whose access depends on it. Verify HTTP `503` with `PERMISSIONS_UNAVAILABLE`.
5. Verify every refusal discloses no stock quantity, monetary amount or movement data.

#### FR-076 — Arabic-first responsive experience

Changed screens MUST support Arabic RTL and English LTR, Latin digits, Gregorian dates, the tenant's date, clock and time-zone settings, and Constitution V. Touched components MUST follow the project's ui-sdk migration rule.

**Acceptance criteria**

1. Render a movement of `2.125` kg worth `8.500 KWD`, balance `13.125`, a negative balance of `-3.000`, and a legacy unavailable balance in both languages.
2. Verify Latin digits, three-decimal quantities, correct signs, translated labels and tenant-configured date and time.
3. Verify all views at widths `390`, `820`, `1024` and `1440` px in both directions.
4. Verify no horizontal page scrolling, touch targets of at least `44` px on phones and tablets, and mobile tables retaining all columns with horizontal scrolling inside their own container.
5. Verify touched components use ui-sdk while preserving their public props and exports, unless no suitable SDK component exists.
6. Verify loading, empty, unavailable and refusal states never substitute fabricated `0.000` stock or `0.000 KWD` values for missing data.

### I. Negative-stock authority and stale stock takes

#### FR-077 — Uniform insufficient-stock policy

Every physical decrement MUST apply the owner's insufficient-stock decision against locked available stock, including sales, manual subtraction, negative corrections, recipe consumption, supplier returns, purchase reversals, purchase deletion and reversal of transfer effects.

The system MUST refuse insufficient stock unless the user holds the existing applicable allow-negative permission. An authorised decrement MUST apply the full requested quantity, including any resulting negative balance.

No path may silently clamp, silently reduce the quantity or create an undocumented partial operation.

**Acceptance criteria**

1. From available `2.000`, request a decrement of `5.000` worth `10.000 KWD` without applicable authority. Verify HTTP `400` with `INSUFFICIENT_STOCK`, stock `2.000` and no movement.
2. Repeat only on a path with verified authority from the Negative stock table. For all other paths repeat check 1 with an unrelated enabled profile. Verify outgoing magnitude `5.000`, signed effect `-5.000`, balance `-3.000` and the full `10.000 KWD` business amount where applicable.
3. Repeat without authority while supplying `allowNegativeStock: true` in client-controlled input. Verify the client claim grants no permission and the operation returns HTTP `400` with `INSUFFICIENT_STOCK`.
4. Set `10.000` physical stock with `3.000` reserved for unrelated operations. Attempt an ordinary sale of `8.000` worth `16.000 KWD`. Verify HTTP `400` with `INSUFFICIENT_STOCK` and unchanged reservations.
5. Deduct exactly the available `7.000` for `14.000 KWD`. Verify physical stock `3.000`, reserved stock `3.000` and available stock `0.000`.
6. Attempt to bypass serial-number validation using negative-stock authority. Verify HTTP `400` with `SERIAL_MISMATCH` where the supplied serial assignment is invalid.
7. Verify no tested path records a deduction of `5.000` while changing physical stock from `2.000` to `0.000`.
8. Repeat checks 4–5 with sales-order and approved-transfer reservations separately, then with two materialised units and a distinct one-unit hold. Verify owned fulfilment once, expired holds ignored and no duplicate subtraction. Repeat check 2 through both W06 checks with a verified register, then an unrelated register. Preserve other owners' reservations.

#### FR-078 — Stale stock-take protection

Completing a stock take MUST detect physical postings occurring after the count's reference state. It MUST require resolution before applying a stale count.

A valid resolved count MUST derive its signed variance from the locked current quantity.

**Acceptance criteria**

1. Capture a count of `9.000` against stock `10.000` at `2.000 KWD` per unit.
2. Commit an intervening sale of `2.000` worth `4.000 KWD`.
3. Attempt completion using the old count. Verify HTTP `409` with `STALE_STOCK_COUNT`, current stock `8.000`, no adjustment and unchanged sale.
4. Resolve the count to `7.500` against the current state. Verify adjustment `-0.500`, balance `7.500`, and shortage equivalent to `1.000 KWD`.
5. Repeat with an intervening sale of `2.000` and return of `2.000` restoring the original numeric balance. Verify the changed physical posting history is detected and stale completion still returns HTTP `409` with `STALE_STOCK_COUNT`.

### J. Money and document integrity

#### FR-079 — Monetary independence

The stock ledger MUST preserve Constitution II and the existing monetary behaviour of successful business operations. Stock posting MUST NOT introduce duplicate cash, supplier, receivable or GL effects.

**Acceptance criteria**

1. Sell `1.500` kg at `2.500 KWD` per kg from `10.000`. Verify stock `8.500` and server-calculated total `3.750 KWD`.
2. Supply a client total of `3.749 KWD` for the same sale. Verify HTTP `400` with `TOTAL_MISMATCH`, stock `10.000` and no committed payment or movement.
3. Sell `0.125` kg at `1.004 KWD`. Verify line amount `0.126 KWD` and physical deduction exactly `0.125`.
4. With automatic posting enabled, verify one existing cash effect and exactly one applicable GL posting for a qualifying `3.750 KWD` cash sale.
5. With automatic posting disabled, verify no cash-sale GL posting and exactly one cash effect. A non-zero stock difference still requires its own non-cash pair under FR-080.
6. Delete an eligible unpaid purchase of `10.000` units worth `12.500 KWD` at exactly `1.250 KWD` each. Verify the supplier reversal occurs once and this zero-difference stock reversal adds no voucher.
7. Verify openings, history reads and reconciliation commit `0.000 KWD` financial changes.

#### FR-080 — Per-movement stock rounding

For each post-cutover movement the server MUST compute `D = s × (V − A)` in company minor units. Use `s = +1` for increases and `−1` for decreases. `A` is the authoritative movement cost magnitude, rounded half-up once at line level. `V` is the half-up line value of the absolute base quantity at the same cost basis rounded per base unit. Use exact integer ratios. Never compare cost with a selling price, a display string or a different cost basis. For linked compensation use allocated magnitudes under FR-082. A known zero cost is valid. Missing required valuation evidence prevents a consistent posting and returns HTTP `409` with `STOCK_LEDGER_INCONSISTENT`.

| Movement | Basis and posting rule |
|---|---|
| `in` receipt, including PO or invoice stock | Use the eligible received cost allocated by 6.1 and actual converted quantity. Post only on receipt, never again on an invoice covering it. |
| `out` sale, ingredient, part or other issue | Use the exact current cost ratio from the existing 6.1 valuation calculation, with cumulative allocation within that basis. Only genuinely stored-only costs (e.g. legacy stock) use that rate for both values. Never discard available precision or select an unrelated receipt. |
| `adjustment` including manual, bulk, count and loss | Use the signed physical change and eligible cost at posting. Increases follow `in`, decreases follow `out`. |
| Transfer | Ship as `out`. Carry the shipment basis into receipt as `in`, offsetting the shipped difference for that quantity. Apply any signed loss separately after full receipt. |
| Linked return, void, cancellation, reversal or deletion | Reverse only the compensated share of the original difference under FR-082, irrespective of movement enum. |
| Opening or historical evidence | Zero new difference. Never revalue history. Reservations, no-ops, reads and unposted lines have no movement to post. |

For `D > 0` debit Stock and credit Stock rounding differences. For `D < 0` debit Stock rounding differences and credit Stock for `abs(D)`. Post one balanced, non-cash pair per non-zero movement in the document transaction, even when document auto-posting is off. Never net different movements. Record zero without issuing a zero voucher. Preserve the original commercial posting and all cash, supplier, tax and settlement amounts. For the same units the ordinary stock and COGS legs use A exactly once. The pair brings the signed inventory change to `s × V` when ordinary posting applies. Preserve split allocations and exclude cost already recognised elsewhere. Never add D to an ordinary voucher already using V.

**Acceptance criteria**

1. **Given** zero stock and a `10.000 KWD` carton of `24.000` pieces, **when** W15 submits the purchase, **then** HTTP `200` leaves `24.000` on hand, cost `10.000 / 24 = 0.41666…` displayed `0.417 KWD`, `V = 10.008 KWD` and `A = 10.000 KWD`. Debit Stock `0.008 KWD` and credit Stock rounding differences `0.008 KWD` once. Invoice and supplier obligation each remain `10.000 KWD`. Repeat with document auto-posting disabled and verify only the stock pair posts.
2. **Given** the same unsubmitted purchase and zero stock, **when** the client supplies `10.008 KWD` as its total, **then** HTTP `400` with `UOM_TOTAL_MISMATCH` preserves `0.000` stock and commits `0.000 KWD`.
3. **Given** two independent zero-stock lines of `3.000` pieces, **when** W15 receives one at `1.000 KWD` and one at `1.001 KWD`, **then** HTTP `200` gives `3.000` each. Values `0.999` and `1.002 KWD` produce opposite `0.001 KWD` pairs, debit then credit rounding, with invoice `2.001 KWD` and four rounding-related GL rows.
4. **Given** `24.000` units at an authoritative stored cost of `0.417 KWD` without a finer issue basis, **when** a sale issues `2.000` for `3.000 KWD`, **then** HTTP `200` leaves `22.000`, both cost values `0.834 KWD`, zero rounding rows and the original `3.000 KWD` sale. Repeat the zero-difference check for `24.000` received at `6.000 KWD`. With neither a stored nor a source cost for a required valuation, the same issue returns HTTP `409` with `STOCK_LEDGER_INCONSISTENT`, leaving `24.000` and no new financial effect.
5. **Given** a valuation input of `10.000 KWD` per `24.000` pieces, **when** the posting contract processes independent issues and signed corrections of `−24.000` from `48.000` or `+24.000` from zero, **then** each ends at `24.000`. The decrease debits rounding `0.008 KWD` and the increase credits it `0.008 KWD`. A transfer of `24.000` from A to empty B posts opposite pairs against the carried basis. A documented `3.000` loss then debits rounding `0.001 KWD` (`1.251 − 1.250`) and leaves B at `21.000`.
6. **Given** zero stock, **when** W12 receives that `10.000 KWD` carton and W13 invoices it, **then** stock stays `24.000` after invoicing and only the receipt has a `0.008 KWD` pair. In a separate unposted receipt fixture stock stays zero with no pair until actual receipt.
7. **Given** FR-080.1 with ordinary posting enabled, **then** total Stock debit is `10.008 KWD`, payable credit `10.000` and rounding credit `0.008`. Sell all 24 in one sale. Debit COGS `10.000` and rounding `0.008`, credit Stock `10.008` total. Stock quantity, Inventory GL balance and net rounding are zero. A full customer return restores 24, debits Stock `10.008`, credits COGS `10.000` and rounding `0.008`. Retry adds nothing.
8. **Given** a fresh identical receipt, **when** one then 23 sell in separate transactions, **then** debit COGS `0.417` then `9.583`, rounding zero then `0.008`, credit Stock `0.417` then `9.591`. Final stock and Inventory GL are zero. Return both issues against their own saved amounts to restore the receipt balance. Independently receive `11.000 KWD` for 24, verify Stock debit `10.992` and rounding debit `0.008`.

#### FR-081 — Stock rounding account resolution

Require one active system expense leaf `5910 Stock rounding differences` (debit-normal `expense/round_off`) under `5000 Expenses` for every business type. Map `accountingSettings.defaultStockRoundingDifferencesAccountId` via `(tenant_id, default_stock_rounding_differences_account_id)` to `chart_of_accounts(tenant_id, id)`. Its counterpart is `defaultStockAccountId` (normally `1140`, `asset/stock`). Both must be distinct active same-tenant posting leaves in company currency.

Require an explicit valid mapping for each new non-zero pair. No runtime number lookup as a substitute, chart repair, general Round Off `5900`, Stock Adjustment `5500` or COGS substitution. A missing, ambiguous or invalid account refuses the whole posting. Zero requires no rounding account. Preserve valid existing settings and balances. Validate the effective stock, general Round Off and dedicated settings together on authorised changes. Reversals validate the saved accounts under lock.

**Acceptance criteria**

1. **Given** new and populated KWD, SAR and AED charts, **when** either setup path retries or additive backfill repeats, **then** eligible tenants have exactly one correctly mapped system leaf in company currency. No chart deletion, changed historical GL, balance, mode of payment or overwritten custom setting. Duplicate numbers, custom collisions, ambiguous parents and missing charts stay untouched. Invalid overrides and foreign or conflicting selections from either setting return `400 VALIDATION_FAILED` without writes.
2. **Given** FR-080.1 with a valid mapping, **then** HTTP `200` leaves `24.000` and credits only the tenant's dedicated leaf `0.008 KWD`. Explicit null clears the mapping, omission preserves it. Repeat the purchase independently after clearing. Even with a valid `5910` leaf and general `5900` mapping, expect `409 STOCK_ROUNDING_ACCOUNT_UNAVAILABLE`, no stock, invoice or voucher.
3. **Given** zero stock and that carton, **when** the dedicated mapping or system identity is absent, ambiguous or occupied by a custom account, or either explicit account is foreign, inactive, a group, wrong type, wrong currency or identical to its counterpart, **then** HTTP `409` with `STOCK_ROUNDING_ACCOUNT_UNAVAILABLE` leaves both tenants unchanged, including `0.000` stock and `0.000 KWD` posted. For foreign IDs blocked at persistence, assert SQLSTATE `23503` independently and exercise the posting refusal at the tenant-scoped resolver boundary. With only the rounding mapping missing, the exact `6.000 KWD` carton instead succeeds with HTTP `200` and `24.000` pieces.
4. **Given** zero stock and the `10.000 KWD` carton, **when** the client supplies the rounding account or `D = 0.000 KWD` on the stock operation, **then** HTTP `400` with `STOCK_LEDGER_FIELDS_READ_ONLY` leaves zero stock and no GL rows.

#### FR-082 — Durable posting, compensation and rollback

The immutable movement MUST retain its valuation inputs, signed difference, currency and resolved account identities for non-zero postings. Link each pair to its movement, tenant and source. Use original accounts and amounts on reversals. Allocate partial compensation by cumulative base quantity, rounding the cumulative share of the original absolute difference half-up and subtracting prior allocations. Allocate the smaller of the original A and V by the same cumulative method, then add the allocated absolute difference to reconstruct the larger. This keeps both magnitudes non-negative even for one-fils shares. Reverse direction and exhaust the exact remainder on final compensation. Never post for pre-cutover amounts with no original rounding entry.

**Acceptance criteria**

1. **Given** an eligible unpaid pending invoice with the receipt and GL amounts of FR-080.1 and a changed current cost and default mapping, **when** the invoice is deleted, **then** HTTP `200` restores `0.000`, reverses the `10.000 KWD` supplier effect once and debits the original rounding account and credits the original stock account `0.008 KWD`. Retain both pairs and the deleted invoice reference. With independently eligible fixtures, cancellation, receipt reversal and full linked return must each restore zero stock and reverse only their own prior pair. Reverse supplier amounts only where the original operation affected them.
2. **Given** `24.000` received with `+0.008 KWD` difference, **when** supplier returns of `1.000` then `23.000` are accepted, **then** each returns HTTP `201`, leaving `23.000` then `0.000`. Reverse `0.000` then `0.008 KWD` without changing the original `10.000 KWD` invoice. The signed differences sum to zero. An inverse sale void or customer return reverses the corresponding issue share once.
3. **Given** a `10.000 KWD` receipt posted through the shared contract, **when** the same posting key and payload are replayed through that contract, **then** one movement, `24.000` stock and one `0.008 KWD` pair remain. A conflicting quantity of `48.000` under the same key raises `IDEMPOTENCY_CONFLICT` (HTTP `409` at the route boundary) and changes nothing. Existing document transition refusals still apply before the helper is called.
4. **Given** zero stock and the `10.000 KWD` carton, **when** the second GL leg fails during posting, **then** HTTP `500` with `GL_POSTING_FAILED` rolls back both legs, movement, position, stock, document and supplier changes. Retry posts once. Failure while reversing likewise retains `24.000`, the original pair and the invoice.
5. **Given** the carton operation and a second tenant, **when** either tenant reads history or runs reconciliation, **then** no cross-tenant exposure, extra pair or false orphan occurs. The first tenant retains `24.000` and its single `0.008 KWD` pair, the second remains at zero.

## Key Entities

| Entity | Responsibility | Relevant attributes |
|---|---|---|
| Warehouse stock | Current operational quantity for one warehouse item | Tenant, warehouse, item, current stock, reserved stock |
| Stock movement | Immutable record of a physical change | Tenant, warehouse, branch, item, type, quantity, balance after, posting position, source, actor, timestamp, applicable cost centre |
| Stock rounding posting | Balances a non-zero valuation difference | Tenant, movement ID, currency, source value, rounded extension, signed difference, stock and rounding accounts, two linked GL legs |
| Opening balance | Establishes the authoritative starting quantity | Stock key, signed opening quantity, balance after, opening origin, cutover boundary |
| Legacy movement | Preserves pre-cutover evidence without an authoritative running balance | Existing movement identity and fields, unavailable balance classification, original warehouse where known |
| Item base unit | Defines the unit in which quantities are maintained | Item, tenant, base unit established by station 6.1 |
| Source document | Explains the physical change | Reference type, document ID, document number where required, applicable source line and reversal identity |
| Deleted purchase reference | Preserves evidence after eligible invoice deletion | Tenant, original invoice ID, original invoice number, associated source movement (incoming or outgoing) and compensating movement identities |
| Posting position | Defines the authoritative movement order within one stock key | Stock key and unique ordered position |
| Reconciliation finding | Describes an inconsistency without modifying stock | Stock key, movement identity, expected balance, actual balance, signed difference, finding type |
| Negative-stock authority | Determines whether a decrement may exceed available stock | Existing effective user entitlement, tenant, applicable operational context |

No separate stock-ledger table is required. The existing `stock_movements` table is the ledger.

The durable purchase reference must remain available after source document deletion without requiring a live purchase row or modifying an existing movement.

## Success Criteria

### Measurable Outcomes

- **SC-001** — 100% of successful physical stock changes across W01–W18 have matching ledger effects.
- **SC-002** — 100% of post-cutover physical movements carry a valid warehouse, base-unit quantity, unique posting position and resulting balance.
- **SC-003** — Replaying every authoritative ledger from its opening or permitted implicit zero reproduces the exact operational quantity, with zero tolerance at three decimal places.
- **SC-004** — Concurrent successful operations preserve every accepted quantity exactly once and produce a continuous balance sequence.
- **SC-005** — Opposing transfers and multi-item acceptance races complete without a lock-order deadlock.
- **SC-006** — Failed stock operations produce zero unmatched movements, zero unmatched warehouse-stock changes and zero unintended financial effects.
- **SC-007** — Application-role attempts to update, delete or truncate movement history are refused in every tested case.
- **SC-008** — Two-tenant and cross-branch scenarios demonstrate zero unauthorised stock reads, writes, exports or reconciliation disclosures.
- **SC-009** — Migration preserves 100% of pre-existing warehouse quantities and historical movement records.
- **SC-010** — Every existing warehouse-stock key receives exactly one cutover opening, including zero and negative balances. Repeating the data operation produces zero duplicate openings.
- **SC-011** — Reconciliation detects every seeded discrepancy, including differences of `0.001`, broken intermediate balances and discrepancies beyond the first `500` results.
- **SC-012** — Reservation-only and metadata-only changes create zero physical movements.
- **SC-013** — Movement history, reports and exports return identical balances for the same movement independently of filters and pagination.
- **SC-014** — Equivalent successful transactions retain their original sale totals, supplier balances, cash effects and commercial voucher amounts to the applicable currency's minor unit. The cost legs follow FR-080.
- **SC-015** — 100% of pre-cutover movements display an unavailable historical balance without fabricated historical quantities.
- **SC-016** — Every unauthorised insufficient-stock deduction is refused. Every authorised negative posting records its full quantity and actual resulting balance. Zero tested paths silently clamp stock.
- **SC-017** — Every eligible deleted purchase invoice that received stock retains its original physical evidence, applicable compensating movements, invoice ID and invoice number.
- **SC-018** — Every stale stock-take acceptance scenario refuses completion before overwriting an intervening physical change.
- **SC-019** — Every defined HTTP refusal returns its specified status and stable machine-readable code without committing an unintended physical or financial effect.
- **SC-020** — All changed screens pass the eight required viewport and language-direction combinations.
- **SC-021** — 100% of non-zero movement differences have exactly one balanced pair for the signed amount. Zero differences have none. Full compensation nets to zero and no invoice changes by even one minor unit.

## Acceptance

### PGlite

Database-backed `*.pglite.test.ts` coverage MUST include the acceptance criteria of FR-001–FR-082 wherever persistence is involved.

Required fixture groups include:

- Two tenants with stock and movements across multiple branches.
- Opening stock at item creation and supported item import.
- Explicit migration openings for positive, fractional, zero and negative quantities.
- Direct movement import prohibition.
- Manual add, subtract and set operations.
- Positive and negative bulk adjustments, including independently rejected lines.
- Stock-take shortages, surpluses, stale counts and resolved counts.
- Sales, customer returns, sale voids, repeated lines and repeated requests.
- Layaway completion and sales-order fulfilment.
- Restaurant ingredient consumption and split-bill completion.
- Purchase-order receipt and optional invoice stock updates.
- Purchase submission, cancellation, supplier return and eligible deletion.
- Eligible purchase deletion without a prior stock receipt.
- Durable deleted-invoice references through history, report, export and audit.
- Purchase deletion refusals for payments, invalid status and insufficient stock.
- Work-order invoicing and cancellation.
- Transfer approval, shipment, receipt, transit loss, reversal and cancellation.
- Reservation changes without physical movements.
- Initial receipt into a missing stock row.
- Insufficient-stock refusal for every decrement writer and full negative deduction only with proven applicable authority.
- Exact fractional quantities, monetary rounding and precision boundaries.
- Unavailable base-unit conversions and overflow.
- Historical migration with apparently complete, ambiguous and null-warehouse movements.
- Migration idempotency and unchanged warehouse quantities.
- Application-role immutability, effective grants and forced RLS.
- Reconciliation against intentionally inconsistent fixtures.
- Reconciliation detail truncation with complete finding counts.
- Transaction rollback after movement insertion failure or required GL refusal.
- API refusal status and stable-code assertions.
- Financial equivalence before and after introducing ledger posting.

Every corrected existing defect MUST have a regression test demonstrating the incorrect behaviour before the fix.

Persistence tests MUST use a real PGlite database. Mocked persistence is insufficient evidence.

### Real PostgreSQL concurrency

Use `*.pg.test.ts` against local throwaway PostgreSQL 18 only for genuine concurrency races that PGlite cannot reproduce.

| Race | Starting fixture and operation | Required outcome |
|---|---|---|
| Sale versus sale | `10.000`, sales `3.000` and `4.000` at `2.000 KWD` | Final `3.000`, continuous balances, sales total `14.000 KWD` |
| Competing insufficient sales | `5.000`, two ordinary sales of `4.000` at `2.000 KWD` | One `8.000 KWD` sale, one HTTP `400` `INSUFFICIENT_STOCK`, final `1.000` |
| Authorised negative sales | `5.000`, two authorised sales of `4.000` at `2.000 KWD` | Final `-3.000`, sales total `16.000 KWD`, separate negative finding |
| Sale versus purchase receipt | `10.000`, sale `3.000`, receipt `5.000` at `2.000 KWD` | Final `12.000`, preserved `6.000 KWD` sale and `10.000 KWD` receipt |
| Sale versus stock take | Count against `10.000`, intervening sale `2.000` worth `4.000 KWD` | Stale completion returns HTTP `409` `STALE_STOCK_COUNT`, stock `8.000` |
| Concurrent first receipts | Missing row, receipts `2.500` and `3.750` at `2.000 KWD` | One stock row, final `6.250`, total `12.500 KWD` |
| Opposing transfers | A `20.000`, B `10.000`, transfer `3.000` A to B and `2.000` B to A at `2.000 KWD` | After shipment and receipt A `19.000`, B `11.000`, no `40P01` |
| Opposite multi-item order | X `10.000`, Y `10.000`, two documents each deducting `2.000` from both | X `6.000`, Y `6.000`, combined `16.000 KWD`, no deadlock |
| W10 opposite reservation orders | Two orders X/Y and Y/X each reserve `2.000` per item from `10.000` each, then release concurrently | Reserved each `0.000` to `4.000` to `0.000`, physical each `10.000`, unchanged positions, zero movements, no `40P01` |
| W12 GRN contention | Hold the GRN counter, a required stock row and `tenant_usage` in three independent runs | Counter wait holds no stock locks. Stock wait holds the counter and leaves `tenant_usage` free. A separate storage wait holds the counter and all stock locks. After release each receipt posts exactly once without `40P01` |
| Missing and existing stock rows | X `10.000`, Y absent, concurrent receipts of X `2.000` and Y `3.000` per document | X `14.000`, Y `6.000`, one Y row, `20.000 KWD` received |
| Purchase deletion versus sale | `10.000` available, reversal `10.000` worth `12.500 KWD` competing with ordinary sale `2.000` | Only the valid serialized outcome commits. The insufficient operation returns HTTP `400` `INSUFFICIENT_STOCK` |
| Stock posting followed by competing GL refusal | `10.000`, proposed deduction `3.000` worth `6.000 KWD` | Failed transaction leaves stock `10.000`, zero committed movement and monetary effect |
| Concurrent duplicate rounding receipt | Two tenant transactions with the same receipt posting key, zero stock, one `10.000 KWD` carton | One movement, `24.000` on hand and one `0.008 KWD` pair, no duplicate supplier posting or `40P01` |
| Transfer receipt with loss versus fiscal closure | Race both closure paths in both orders | FR-033.4, complete posting or complete rollback |
| Shared purchase locks | Separate returns on one supplier, separate receipt cancellations on one PO | Both eligible operations apply once with exact supplier, PO and stock totals, no lock upgrade |
| Shipment claim | Two shipments, then ship versus cancel in a fresh approved fixture | One shipment at most, one reservation release, only valid serial transitions and compensations |
| Opposing reservations | Approve and release transfers in X/Y and Y/X order against orders and terminal split checks | Same sorted lock order, no overbooking, duplicate release or physical movement |
| Reconciliation during posting | `10.000`, receipt `3.000` worth `6.000 KWD` | Audit observes complete `10.000` or `13.000` state without false discrepancy |
| Migration versus receipt | `10.000`, receipt `2.000` worth `4.000 KWD` | Exactly one captured receipt effect and final `12.000` |
| Lock timeout | Locked stock `10.000`, competing deduction `2.000` worth `4.000 KWD` | HTTP `503` `STOCK_LOCK_TIMEOUT`, no partial posting |

Successful concurrency races MUST complete without SQLSTATE `40P01`. Deliberately induced failure tests MUST verify their prescribed rollback and refusal contracts.

### History and responsive acceptance

For every changed movement-history or reporting screen:

1. Verify opening, incoming, outgoing, signed adjustment, reversal, deleted invoice reference, negative balance and unavailable legacy balance states.
2. Verify the `13.125` balance of the `8.500 KWD` sale in User Story 1 across API, screen, report and export.
3. Verify Arabic RTL and English LTR at `390`, `820`, `1024` and `1440` px.
4. Verify English and Arabic translations, Latin digits, tenant date settings and supported currency precision.
5. Verify no unauthorised branch data is exposed through search, totals, pagination, empty states or export.

### Delivery gates

The four project gates MUST pass before implementation review:

```text
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

The implementation follows the heavy review path in `docs/pospay/PIPELINE.md` and Constitution VII.

- Complete Spec Kit planning, task generation and consistency analysis before implementation.
- Preserve separation between implementation and test authorship.
- Use a reviewer outside the implementer's model family.
- Complete the applicable independent review and debate.
- Resolve accepted findings and rerun all four gates after each fix round.
- Respect the three-round local review limit unless additional rounds receive the required authorisation.
- Complete the required GitHub Codex bot review.
- The lead owns commits. The PM assigns the migration number and coordinates merge order.

These gates describe future implementation acceptance. This specification does not authorise production changes or migration execution.

## Assumptions and Dependencies

- Station 6.1, spec 018, establishes the authoritative item base unit and the valid conversion contract.
- Station 6.2 finalises its migration and posting contract against the integrated station 6.1 implementation.
- `warehouse_stock.current_stock` is the authoritative physical quantity at migration cutover, regardless of earlier movement completeness.
- Every existing warehouse-stock key receives a migration opening, including stock of `0.000`.
- Historical movements retain their original business fields and remain outside authoritative running-balance replay.
- At baseline `083af2a0`, `pos_profiles.allowNegativeStock` exists. A standalone role permission of that name is not declared in `src/lib/auth/roles.ts`. The owner-approved exception requires an existing server-verified entitlement applicable to the actor and operation. Where no applicable entitlement can be established, insufficient-stock deductions are refused. This station does not create a new permission or extend a register's authority to unrelated operations.
- Existing document permissions, branch scope, reservation ownership, serial requirements, purchase deletion eligibility and financial workflows remain in force except where the recorded owner decisions specifically change stock behaviour.
- `manageInventory` remains the existing permission for movement history. Other operations retain their existing independent permissions.
- Existing purchase deletion eligibility at the baseline permits draft or pending purchases without payments, subject to existing document and access checks.
- Stable refusal codes added by this specification are technical contract definitions for previously unstructured errors. They do not establish additional product permissions.
- Existing movement references remain compatible with sales, purchase, work-order and transfer reporting.
- Existing per-line bulk validation may continue, with explicit line statuses and codes. A transaction-level failure must never commit partial ledger state.
- Station 6.1 preserves exact document amounts and conversion snapshots. Station 6.2 owns movement residual posting from cutover (Q7).
- The PM determines the migration number, posting-position representation, durable-reference representation and missing-key serialization mechanism during planning, subject to the observable requirements in this specification.
- The writer inventory must be refreshed against the integration head before implementation.
- Database-only assertions are verified through database privileges, constraints and SQLSTATEs. HTTP assertions apply to the corresponding application operations.

## Out of Scope

- Station 6.1 — defining item base units and alternative-unit conversion rules.
- Station 6.3 — batches, lots and expiry tracking.
- Station 6.5 — FIFO costing and cost layers.
- Valuation redesign beyond Q7, including changes to weighted-average cost calculations.
- A separate financial inventory ledger.
- A separate physical stock-ledger table.
- Creation of new negative-stock permissions or expansion of existing authority.
- New stock reservation business rules.
- Serial-number lifecycle redesign.
- Historical running-balance reconstruction, including apparently complete histories.
- Automatic repair of historical or post-cutover discrepancies.
- Reassigning ambiguous historical movements to guessed warehouses.
- Ordinary deletion or purging of historical stock movements.
- Changes to existing purchase deletion eligibility beyond enforcing the required stock reversal and retained evidence.
- A standalone inventory dashboard or unrelated UI redesign.
- Production data cleanup, deployment or manual migration execution.
