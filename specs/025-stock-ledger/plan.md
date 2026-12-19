# Implementation Plan: Stock Ledger with Running Balance

**Branch**: `inv/6.2-ledger-spec` | **Date**: 2026-12-19 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/025-stock-ledger/spec.md`

**Station**: 6.2 — Inventory  
**Tier**: Heavy  
**Specification baseline**: `083af2a0`  
**Planning head**: `f4b5cf0560640849ce71cccf063b2d61bc187d65` plus the critique corrections
**Dependency**: Station 6.1 — `specs/018-units-of-measure/spec.md`  
**Migration**: `drizzle/NNNN_stock_ledger.sql` — number assigned by the PM in merge order.

## Summary

Extend `stock_movements` into an immutable physical inventory ledger. Every physical change records its exact base-unit quantity, deterministic posting position and resulting warehouse balance in the same transaction as its originating business operation.

Keep `warehouse_stock.current_stock` as the operational balance. Independently verify it by replaying authoritative ledger movements.

Introduce one transaction-bound stock-posting helper for every physical writer. Correct inconsistent quantity signs, silent stock clamping, unsafe missing-row creation, stale stock takes, destructive purchase deletion and incomplete reconciliation.

Extend the existing movement history, inventory report and export. Preserve historical evidence without reconstructing historical balances.

The four owner decisions recorded on 2026-12-19 are final.

| Decision | Implementation |
|---|---|
| Historical balances | Establish one opening per existing stock key at cutover. Preserve all previous movements with unavailable balances. |
| Insufficient stock | Refuse insufficient decrements unless existing applicable server-verified authority permits the complete negative posting. |
| Purchase deletion | Preserve eligibility, append compensation for outstanding receipts and retain the deleted invoice ID and number. |
| Stock rounding (Q7, option B) | Station 6.2 posts a balanced non-cash GL pair for every non-zero movement difference. Preserve source amounts. |

Coverage includes FR-001–FR-082 and SC-001–SC-021.

## Technical Context

| Area | Decision |
|---|---|
| Language | TypeScript 5, SQL |
| Framework | Next.js 16 App Router, React 19 |
| Database | PostgreSQL 18, Drizzle ORM |
| UI | `@ui-sdk/react`, `next-intl`, existing PosPay design system |
| Testing | Jest, PGlite, isolated PostgreSQL concurrency tests, responsive browser checks |
| Project type | Multi-tenant POS and ERP web application |
| Stock precision | `numeric(12,3)`, exact integer thousandths in application calculations |
| Money precision | Existing currency-aware bigint minor-unit calculations |
| Ledger identity | `(tenant_id, warehouse_id, item_id)` |
| Posting order | Per-key transactionally incremented `bigint` |
| Performance | Indexed balance lookup and append. No historical replay on ordinary posting. Full scoped reconciliation through set-based queries. |
| Scope | W01–W20, indirect callers, supported item imports, history, reporting, export and audit |

Use the existing GL for Q7. No separate financial ledger, batch allocation, FIFO layer, weighted-average redesign or new negative-stock permission is required.

## Constitution Check

**Gate — Pre-research and post-design**

| Principle | Design compliance | Result |
|---|---|---|
| I. Tenant Isolation | Tenant transactions, explicit tenant predicates, scoped references, forced RLS and two-tenant tests | PASS |
| II. Money Correctness | Separate stock arithmetic from money. Preserve source amounts. Use exact minor units and half-up lines for independent, atomic stock differences | PASS |
| III. Test-Backed Delivery | Database-backed regression tests and isolated real concurrency races | PASS |
| IV. Migration Discipline | One numbered journaled migration, transactional backfill, no applied migration edits | PASS |
| V. Arabic-First Responsive UI | Existing screens, ui-sdk, bilingual translations and eight viewport/direction combinations | PASS |
| VI. Production and Secret Safety | Design and isolated validation only. No production operations | PASS |
| VII. Spec-Driven Delivery | Q1–Q3 and Q7 final. I02 resolved. Retain integration, independent critique and heavy review gates | PASS |

These results assess the design. Implementation gates remain pending.

## Project Structure

### Documentation

```text
specs/025-stock-ledger/
├── spec.md
├── plan.md
├── tasks.md
└── analysis.md
```

This plan is the authoritative location for the Phase 0 research, Phase 1 data model, posting, history and reconciliation contracts, and Quickstart validation. These sections are embedded here. The directory lists the existing artifacts.

### Source code

```text
drizzle/
├── NNNN_stock_ledger.sql
└── meta/_journal.json

src/lib/
├── db/schema.ts
├── inventory/
│   ├── stock-posting.ts
│   ├── stock-locks.ts
│   ├── stock-quantity.ts
│   ├── stock-errors.ts
│   ├── stock-history.ts
│   ├── purchase-stock-reversal.ts
│   └── __tests__/
├── branches/inserts.ts
├── sales/sale-finalisation.ts
├── pos/split-issuance.ts
├── audit/
├── reports/inventory.ts
├── import-export/
└── billing/delete-tenant.ts

src/app/api/
├── stock-movements/
├── stock-adjustments/
├── stock-takes/
├── stock-transfers/
├── items/
├── warehouses/
├── sales/
├── sales-orders/
├── restaurant-orders/
├── layaways/
├── purchase-orders/
├── purchase-receipts/
├── purchases/
├── work-orders/
├── reports/
├── export/
├── import/
└── __tests__/

src/app/c/[slug]/
├── stock-movements/
├── accounting/reports/stock-movement/
├── stock-takes/
└── settings/system-audit/

messages/{ar,en}/
├── inventory.json
├── reports.json
├── importExport.json
└── errors.json
```

**Structure decision**

Keep the existing single application and schema. Centralize physical stock persistence in `src/lib/inventory/`. Existing document handlers retain responsibility for document lifecycle, payments, costing, serials and accounting.

## Phase 0 — Research and decisions

### R1. Extend the existing movement table

`stock_movements` already carries warehouse, item, tenant, branch, quantity and source information.

Extend it directly. A second physical ledger would duplicate persistence and reconciliation responsibilities.

### R2. Store authoritative per-key positions

Use a `bigint` position maintained on the locked warehouse-stock row.

This provides deterministic ordering across equal timestamps, repeated lines, concurrent receipts and transfer losses. It also supplies a reliable physical-change version for stock takes.

Random UUIDs, timestamps and global sequence values cannot independently prove the required per-key continuity.

### R3. Serialize missing stock keys

Use transaction-scoped advisory locks derived from the complete tenant, item and warehouse identity, alongside existing row locks.

Acquire the complete advisory-lock set before inserting any missing rows. Use one deterministic ordering of the actual advisory keys, with deduplication, across every caller.

This prevents concurrent first receipts from creating duplicate stock rows without introducing a global inventory lock.

### R4. Preserve deleted-invoice evidence

Add a narrow immutable purchase-deletion reference relation linked to the affected original movements and compensations.

This preserves invoice identity for historical receipts and fully or partially compensated purchases without modifying original movements or depending on a live purchase record.

### R5. Integrate station 6.1

The separate `inv/6.1-uom-spec` branch defines base units, exact conversion and document snapshots.

Station 6.2 consumes that contract. It must not introduce a second conversion engine or independently redefine unit pricing.

Reconfirm the integrated conversion interface and physical quantity precision before implementation. Station 025 requires rejection of quantities that cannot be represented exactly at three decimal places.

**I02 resolved by Q7, option B (2026-12-19).** Use the eligible line amount and converted quantity from 6.1. Keep its stored three-decimal cost, weighted-average calculation, refund allocation and `400 UOM_TOTAL_MISMATCH` intact. Station 6.2 owns residual recognition and compensation. FIFO remains with 6.5.

The owner’s 2026-12-19 account instruction and FR-081 supersede 018's deferred `025-AC-4` and plan §3.7 fallback at `pospay/inv/6.1-uom-spec` (`51fc437c`). Require the corrected handoff before T002. The single schema change, additive backfill and GL implementation belong to 025. Verify the integrated 018 schema and adapters separately. Branch text alone does not establish implemented support.

### R6. Existing implementation findings

| Finding | Required correction |
|---|---|
| Item creation inserts initial stock directly | Append an explicit item opening |
| Manual subtraction can store negative outgoing quantities | Store positive outgoing magnitude |
| Bulk adjustments and stock takes lose shortage direction | Store signed differences |
| Purchase and transfer reversals use `GREATEST(0, ...)` | Apply full authorized changes or refuse |
| Purchase deletion removes `stock_movements` | Preserve movements and append compensation |
| Sale finalisation locks stock line by line | Prepare the complete stock lock set first |
| W10 reserves or releases in line order | Prepare all stock locks before changing reservations |
| W12 numbers the GRN after posting and references only the PO | Take the counter first and link each movement to its receipt line |
| W14 subtracts accepted quantities even for unposted receipts | Reverse only evidenced outstanding physical postings |
| Stock audit uses inconsistent signs and a tolerance | Replay exact authoritative movements |
| Audit queries limit results before complete reporting | Count all findings before limiting detail |
| Movement history relies on RLS and timestamp ordering | Add explicit tenant predicates and deterministic ordering |
| Import execution delegates to `run-import-job.ts` | Integrate opening stock at the actual insertion boundary |
| Existing broad grants originate in migration 0073 | Explicitly restrict effective movement privileges |

## Phase 1 — Data model

### 1. `warehouse_stock`

Retain the existing unique index `idx_warehouse_stock_unique`.

Add:

| Column | Type | Purpose |
|---|---|---|
| `ledger_position` | `bigint NOT NULL DEFAULT 0` | Latest committed authoritative movement position |

A new zero-stock key starts at position `0`. A migrated key starts at position `1`, including zero and negative stock.

Reservation and metadata updates must preserve this position.

### 2. `stock_movements`

Retain existing business fields and the `in`, `out`, `adjustment` enum.

Add:

| Column | Type | Purpose |
|---|---|---|
| `balance_after` | `numeric(12,3)` | Physical on-hand balance immediately after posting |
| `posting_position` | `bigint` | Authoritative per-key ordering |
| `is_legacy` | `boolean NOT NULL DEFAULT false` | Explicit pre-cutover classification |
| `opening_origin` | `varchar(20)` | `cutover`, `item_creation` or `item_import` |
| `base_unit_code` | `varchar(50)` | Immutable base-unit snapshot aligned with 6.1 |
| `source_line_id` | `uuid` | Originating document line where applicable |
| `purchase_receipt_id` | `uuid` | W12–W16 receipt identity alongside the original business reference |
| `reverses_movement_id` | `uuid` | Original movement compensated by this entry |
| `posting_key` | `text` | Stable operation and line identity for replay protection |
| `valuation_currency` | `varchar(3)` | Tenant company currency snapshot |
| `valuation_amount`, `rounded_stock_value`, `rounding_difference` | `numeric(16,3)` | FR-080 magnitudes A, V and signed D in company currency |
| `valuation_basis_amount`, `valuation_basis_quantity` | `numeric(16,3)`, `numeric(12,3)` | Exact source ratio, including for transfer legs |
| `rounding_account_id`, `rounding_stock_account_id` | `uuid` | Actual tenant accounts used for the pair |

Reuse equivalent fields supplied by the integrated 6.1 schema.

`balance_after`, `posting_position` and warehouse remain nullable exclusively for legacy compatibility. Database constraints and insertion guards enforce authoritative completeness.

For indirect sources without a UUID line, retain a deterministic source-line discriminator in `posting_key`.

For new W12 receipts, store `purchase_receipt_items.posted_base_quantity` as exact `numeric(12,3)`. Zero explicitly records no posting. Reserve null for historical or otherwise unknown evidence. Validate the tenant, receipt, line, PO line, warehouse and item together. Require a tenant-safe link from `(tenant_id, purchase_receipt_id, source_line_id)` to the receipt line for new W12 movements. Preserve `purchase_order_receive` and the PO reference ID. Index the receipt-line lookup and enforce one incoming posting per posted W12 line. Validate that its quantity matches the line at transaction end.

At `f4b5cf05`, W13 constructs `purchaseOrderItemId` but `purchase_items` lacks that field. Verify 018 plan §1.6 table definitions against actual integrated DDL. Require `purchase_items.purchase_order_item_id`, `purchase_receipt_item_id`, `original_purchase_item_id` and `stock_posted`, plus composite tenant FKs to PO, receipt and original invoice lines. Reuse these links, split billing across sources into separate invoice lines, and retain each allocated base quantity and value. Verify receipt-to-PO line identity, parent, item and warehouse together. Index tenant/source lookups. Reject cross-tenant FK fixtures with `23503`.

On purchase movements snapshot applicable PO line, receipt line, invoice line and original invoice line UUIDs alongside the document ID, quantity, posting key and reversal link. Validate against live scoped sources at insert. Use composite receipt-line FKs and scoped movement self-references. Never require a surviving invoice row for history. Enforce one physical owner per allocated share of each accepted source and one initial posting per directly posted invoice line. Check ownership and quantity at commit, including explicit zero and invoice-owned receipts. Copy relevant source IDs, quantity and amount into durable deletion evidence before removing a billed line. Keep 018's live entitlement checks. Test all incoming FKs on actual integrated DDL, including cost history and dependent returns, and reuse any integrated retention mechanism. Where an incoming live FK would block Q3, preserve the original UUID in a separate immutable source snapshot and the scoped deletion record before clearing only the nullable live pointer. Validate the replacement against the same tenant and source before removal. Never clear the tenant key, cascade away history or drop live validation. Resolve retained dependants via that snapshot. Exercise deletion after both deleted and cancelled supplier returns.

### 3. Movement conventions

| Classification | Stored type | Stored quantity | Signed effect |
|---|---|---:|---:|
| Receipt | `in` | `5.250` | `+5.250` |
| Sale | `out` | `2.125` | `-2.125` |
| Shortage | `adjustment` | `-1.125` | `-1.125` |
| Surplus | `adjustment` | `1.125` | `+1.125` |
| Opening | `adjustment` | Signed opening | Establish balance |

An opening always uses `reference_type = 'opening_balance'` and its dedicated origin.

Keep openings separate from ordinary adjustments in readers and financial consumers.

For authoritative ordinary movements:

```text
signed_effect =
  in          +quantity
  out         -quantity
  adjustment   quantity

balance_after = previous_balance + signed_effect
posting_position = previous_position + 1
```

The first permitted ordinary movement uses implicit zero.

Zero physical effects produce no movement. The explicit zero cutover opening is the sole exception.

### 4. Constraints and indexes

Add:

- Unique authoritative position on `(tenant_id, warehouse_id, item_id, posting_position)`.
- Unique authoritative opening per stock key.
- Unique non-null posting identity scoped by tenant.
- Source lookup index covering tenant, reference type and reference ID.
- Reversal lookup index covering tenant and original movement ID.
- Tenant-safe relationships for reversal and deletion evidence.
- Checks for positive ordinary `in` and `out` magnitudes.
- Checks for signed non-zero ordinary adjustments.
- Checks for position, warehouse, unit, source and balance completeness.
- Checks preventing invalid opening origins and opening positions.

Use the actual existing unique keys or add the necessary composite identity indexes for tenant-safe foreign keys.

Enforce arithmetic consistency through database triggers in addition to application validation.

### 5. Deleted purchase references

Introduce `stock_purchase_deletion_refs`.

| Column | Purpose |
|---|---|
| `tenant_id` | Tenant isolation |
| `purchase_id` | Immutable original purchase UUID |
| `purchase_no` | Immutable original `purchases.purchaseNo` |
| `source_movement_id` | Original incoming receipt or outgoing supplier return, nullable for billing-only evidence |
| `purchase_item_id`, `purchase_order_item_id`, `purchase_receipt_item_id` | Applicable original line IDs, retained as snapshots |
| `allocated_quantity`, `allocated_amount` | Scoped base and company-money allocation at deletion |
| `reversal_movement_id` | Applicable compensation, when required |
| `deleted_by` | Authorized actor |
| `deleted_at` | Deletion timestamp |

Use a tenant-scoped unique identity for each deleted purchase line, source and compensation association, including null-safe uniqueness for absent links. Reference both movements by tenant and ID.

Do not use a cascading foreign key to the deleted purchase.

Support multiple receipts, partial receipts and previous reversals. Preserve existing correlated evidence when no further compensation is necessary.

Enable and force RLS. Apply the same append-only protection as the ledger. Register the relation in both privileged erasure paths. Multiple billing lines may reference the same receipt. Project evidence grouped by source without duplicating movements.

### 6. Stock-take reference state

Add `expected_ledger_position bigint` to `stock_take_items`.

Capture the position alongside `expected_quantity` when establishing a count reference.

At completion, compare the reference against the locked current position, including when an intervening sale and return restore the original numeric quantity.

An unresolved or pre-cutover count without a trustworthy reference requires explicit refresh and recount before completion.

### 7. Stock rounding evidence and mapping

Add nullable `accounting_settings.default_stock_rounding_differences_account_id` in `src/lib/db/schema.ts`. Use the composite FK `(tenant_id, default_stock_rounding_differences_account_id) REFERENCES chart_of_accounts(tenant_id, id)` and scope all other account references likewise. Legacy valuation fields stay null. Openings have zero A, V and D, no basis or account IDs. Require currency and non-negative cost magnitudes for new physical lines, a positive basis quantity and signed D consistent with FR-080. Capture the basis as the authoritative source cost and its corresponding base quantity (one unit for a stored unit cost). For linked compensation use the FR-082 allocation below. Require both distinct account IDs exactly when D is non-zero. Keep these internal fields out of public inventory responses.

Use `gl_entries.voucher_type = 'stock_rounding'` and `voucher_id = stock_movements.id`. Add a partial unique index on `(tenant_id, voucher_id, account_id)` for that type. Check pairing at transaction end on both movement and rounding GL inserts. Reject missing, orphan, mismatched or excess legs with `23514`. Verify the tenant, two account IDs, equal magnitudes and correct sides, or no legs for zero. Preserve normal tenant erasure. Application retries must resolve the original operation before insertion.

Keep the current exact 018 basis amount and base quantity, basis version and cumulative issued quantity on the item under its lock, matching the current `items.costPrice` scope. Reuse equivalent 018 fields. Otherwise add `basis_amount numeric(16,3)`, `basis_quantity numeric(12,3)`, `basis_version bigint` and `issued_thousandths numeric(38,0)` to `items` in this migration. Initialise the cursor at zero on each new version. Snapshot the version and allocation interval on each issue for deterministic replay. Use the same scale as the movement basis and exact integer arithmetic for intermediate products. No receipt layers.

### 8. Audit totals

Persist one `stock_audit_runs` summary per tenant and audit ID (text, matching existing metadata), with status, completion time, total, per-category and severity counts, stored detail count and truncation flag. Enforce tenant FK, composite primary key, forced RLS and explicit tenant predicates. Include this table in migration and W20. Keep finding details in `ai_alerts` under the same scoped audit ID.

## Migration and backfill

**Migration**: `drizzle/NNNN_stock_ledger.sql`

The PM assigns the contiguous number after 6.1 integration. Update `drizzle/meta/_journal.json` with a newer `when`.

Do not edit historical migrations, including `0031`, `0032`, `0073` or `0143`.

### Migration sequence

1. Establish an exclusive cutover boundary against concurrent writes to the affected stock tables. Coordinate application writer compatibility and drain incompatible old writers.
2. Verify tenant, warehouse, branch, item and 6.1 base-unit relationships. Abort on an invalid authoritative opening relationship.
3. Add ledger metadata and the deletion-reference relation. Include Q7 columns, tenant-safe references, the partial GL index and the purchase lineage, exact basis, audit summaries and chart backfill below.
4. Classify existing movements as legacy without changing their business fields.
5. Add the operational position initially nullable, allowing existing uninitialized keys to be identified reliably.
6. Insert one signed cutover opening for each uninitialized existing stock key using its exact `current_stock`, warehouse branch and base unit.
7. Set migrated stock positions to `1`. Apply the final position default of `0` and non-null constraint.
8. Install indexes, constraints, insertion validation, paired stock-change validation and append-only protections.
9. Verify opening coverage, historical preservation, privileges and forced RLS.
10. Register the migration in the journal.

The migration runs inside the existing startup transaction. It contains no independent `BEGIN`, `COMMIT` or concurrent index creation.

### Backfill invariants

| Existing state | Required result |
|---|---|
| `25.000` without movements | Opening `25.000` |
| Apparently complete movement history | Preserve history, opening from actual stock |
| Ambiguous historical adjustment | Preserve original quantity, unavailable balance |
| `0.000` | Explicit opening `0.000` |
| `-2.500` | Explicit opening `-2.500` |
| Historical null warehouse | Retain null warehouse and unavailable balance |
| New post-cutover zero-stock key | Position `0`, no opening |

Repeat the data operation only for uninitialized cutover keys. Never recalculate an existing opening from later stock.

The rerun must preserve subsequent movements, quantities and positions. A newly established implicit-zero key must remain an implicit-zero key.

Openings generate no financial postings.

Add system leaf `5910 Stock rounding differences` (`expense/round_off`) under `5000 Expenses` to the shared template in `src/lib/accounting/default-coa.ts` and `defaultStockRoundingDifferencesAccountId: '5910'` to `SYSTEM_ACCOUNT_DEFAULTS`. In `src/lib/setup/create-seed-data.ts` and `src/app/api/accounting/setup/route.ts` serialise setup per tenant, scope every lookup, count and mutation explicitly and supply company currency on every insert (0130 defaults to KWD). Validate overrides against the actual scoped chart before saving. Only seed a genuinely empty chart. Remove destructive retry and incomplete-chart deletes, including payment modes. Preserve existing settings and identities on retry.

For populated charts use only the additive migration. Under tenant-scoped locks, verify exactly one active same-currency `5000` expense group. Account numbers have a non-unique index. Create a zero-balance leaf only for a free number or reuse one exact system match. Fill only the new null setting on initial backfill for existing settings. Never overwrite other mappings or rebind a deliberately cleared setting on rerun. Leave ambiguous, custom, conflicting or missing configuration untouched and report it. Never recreate a chart or post historical GL. Verify cumulative migration through `0138`, `0179`, integrated 018 and this migration with previously posted GL, custom settings, collisions, KWD/SAR/AED and reruns.

Use the bilingual settings selector and existing permissions. Preserve explicit null via `preserveNullFields` in `api/accounting/settings/route.ts`. Merge supplied changes over locked current settings, distinguish omission from clearing and validate all affected effective mappings together, including when editing Stock or general Round Off alone. Reject invalid, duplicate-purpose or foreign selections with `400 VALIDATION_FAILED`. Never expose the dedicated leaf for general rounding. Validate the same constraints on both setup paths.

### Append-only database enforcement

Account for `drizzle/0073_rls_app_role.sql` and the cumulative grants in `0138_tenant_login_and_app_user_grants.sql`. Preserve required unrelated GL rights. On `gl_entries` deny application UPDATE or DELETE when OLD is `stock_rounding` and UPDATE when NEW becomes `stock_rounding` (`42501`), including voucher type, identity and account changes. Deny application truncate. Keep insert pairing deferred. Test each attempted change after a separate successful commit.

- Retain effective `SELECT` and `INSERT` on `stock_movements` for `app_user`.
- Revoke `UPDATE`, `DELETE` and `TRUNCATE` from `app_user` and any relevant broad grant sources.
- Verify effective privileges, including inherited permissions.
- Fail migration validation if forbidden effective privileges remain.
- Install mutation-denial triggers as defense in depth, raising `42501`.
- Reject application insertion of legacy or cutover-only classifications. Keep permissions, row shape, mandatory fields, allowed origins and valid signs independent of balance arithmetic.
- Let immediate unique indexes on position and opening reject structurally valid duplicates with `23505`. Perform predecessor, position progression and resulting balance checks in an `AFTER INSERT` row trigger after uniqueness, never in a `BEFORE INSERT` arithmetic guard. Compare to the locked operational state for this posting, excluding the new row from predecessor lookup. Reject a fresh position with invalid arithmetic using `23514`. Append each movement before advancing the next line.
- Use a deferred stock-change constraint trigger to require the matching immutable movement for every physical balance or position transition.
- Require ordinary new warehouse-stock rows to initialize at zero before their first physical posting.
- Prevent ordinary removal or replacement of stock identities with history.

Preserve the existing privileged tenant-erasure boundary. Restrict its exception to the established privileged database context and the authorized tenant. Never grant deletion authority to `app_user` or introduce a client-controlled bypass.

In `src/lib/billing/delete-tenant.ts` move receipt and PO children out of the early sweep. In `src/app/api/account/companies/route.ts` perform the same scoped cleanup before the generic sweep, using the existing privileged transaction. Delete run summaries and dependent audit details, deletion references and dependent GL rows before movements. Remove compensations with their sources in one tenant-qualified statement, then remove warehouse stock, dependent cost and return links, purchase lines, receipt lines, receipts and PO lines before parents. Remove settings before referenced accounts. Respect other existing child dependencies and retain the established authorisation and rollback boundary. Verify with constraints enabled in the helper and test the actual route separately.

Validate `relrowsecurity`, `relforcerowsecurity` and effective privileges in PGlite. Test forbidden `UPDATE`, `DELETE` and `TRUNCATE` separately as `app_user` (`42501`). The history route is GET-only. No HTTP mutation handler is required.

The PR must include a **Data change** section describing historical classification, opening creation, operational position initialization, new evidence records, chart and mapping backfill and privilege changes.

## Central stock-posting contract

### Public interface

`src/lib/inventory/stock-posting.ts`

Provide two transaction-bound operations:

| Operation | Responsibility |
|---|---|
| `prepareStockPosting(tx, context, intents)` | Resolve references, normalize quantities, acquire the complete lock set and establish current state |
| `postStockMovement(prepared, intent)` | Apply one validated physical effect and append its authoritative movement |

Both belong to the caller's existing tenant transaction.

The prepared context is scoped to that transaction and contains the locked stock keys. Posting an undeclared key is an error.

The helper returns immutable posting instructions. Each writer must finalise all required pairs in its existing tenant transaction after the complete lock plan is known. Neither helper commits, creates invoices or broadcasts.

### Input contract

Each intent includes, as applicable:

- Server-resolved tenant, actor and branch scope.
- Warehouse and item.
- Operation kind and physical direction.
- Exact base quantity or approved 6.1 conversion input.
- Source document type, ID and line identity.
- Existing operation replay identity.
- Original movement identity for compensation.
- Applicable cost centre.
- Server-owned valuation basis, applicable original allocation and posting date. Never accept valuation snapshots, account IDs or signed rounding fields from stock clients.
- Reservation ownership and serial context.
- Absolute target quantity for corrections.
- Expected ledger position for stock takes.
- Server-resolved negative-stock authorization context.

Clients cannot supply balances, positions, legacy classification, opening origin or authorization decisions.

Reject attempts to supply protected fields before schema stripping with `400 STOCK_LEDGER_FIELDS_READ_ONLY`.

### Posting algorithm

1. Validate document eligibility, tenant ownership, actor scope and warehouse branch.
2. Resolve stock tracking and reject explicit service or non-tracked postings.
3. Convert through the station 6.1 contract exactly once. Preserve 018 validation errors. Keep ingredient contributions rational through yield and waste. Group only eligible non-returnable contributions by tenant, operation, warehouse, item and direction. Never net opposite directions.
4. Validate each independent commercial or serial snapshot and each resulting ingredient deduction before summing availability. A non-representable converted result returns `400 UOM_QTY_NOT_REPRESENTABLE`. Apply `STOCK_QUANTITY_PRECISION` only to excess precision in direct ledger inputs outside 018. Check range, divisibility and serial rules.
5. Collect the complete stock-key set, including recipe ingredients, transfer legs and reversal keys.
6. Acquire the required locks in the global order.
7. Resolve existing replay identities and document transitions.
8. Compare the operational balance and position with the latest authoritative movement.
9. Refuse inconsistent state with `409 STOCK_LEDGER_INCONSISTENT`.
10. Calculate each physical effect from the locked state.
11. Validate availability, reservation ownership and negative-stock authority.
12. Advance `current_stock` and `ledger_position` atomically, returning the persisted values.
13. Append the branch-stamped movement with its immutable FR-080 calculation and scoped account IDs.
14. Update the transaction-local prepared state for subsequent lines.
15. Return movement ID, previous balance, signed effect, resulting balance, posting position and the required rounding instruction.
16. After all lines, finalise the complete GL plan and write all required pairs and ordinary vouchers before returning success.

Any failure propagates through the enclosing business transaction.

### Exact quantity arithmetic

Use integer thousandths or the exact quantity utilities delivered by 6.1.

```text
Maximum quantity     999999999.999
Minimum quantity    -999999999.999
Minimum increment            0.001
```

Reject excess precision and overflow before persistence.

Never use `parseFloat`, floating-point subtraction, currency rounding or `Math.abs()` to determine a persisted signed adjustment.

Preserve the original financial line amounts independently.

### Valuation and GL finalisation (Q7)

Implement the calculation in `src/lib/inventory/stock-rounding.ts`. Take the absolute quantity `q` and basis quantity `b` in integer thousandths, and basis cost `c` in bigint company minor units. Let `H` divide non-negative integers half-up. Use `src/lib/money/currencies.ts` for the currency scale. Persist money at scale three. Apply direction after computing magnitudes.

- `A = H(c × q / b)` for an unsplit basis. For receipts take the exact eligible line allocation from 6.1, excluding unrelated charges, and its converted quantity as `c, b`. Never reconstruct the invoice or recalculate weighted-average cost.
- `u = H(c × 1000 / b)`, `V = H(u × q / 1000)`, `D = s × (V − A)`. At `c = 10000` fils and `b = q = 24000`, `u = 417`, `V = 10008`, `A = 10000`, `D = +8` fils. For a stored-only unit cost use `b = 1000`. A legitimate zero cost differs from a missing required basis. Refuse missing required evidence with `409 STOCK_LEDGER_INCONSISTENT`.
- W02–W04 value the actual change. W05 carries shipment A and V through receipt and values loss separately. W12/W13/W15 allocate physical quantities once. Opening, legacy and non-physical paths follow FR-080.
- For W06/W08/W09/W11/W17 and other issues use the current exact weighted-cost basis from 018 §3.7 before display rounding. Retain its numerator and denominator whenever that calculation changes cost. Rebase at the next authoritative cost update using 018's existing grouping and zero/negative-stock rules. No receipt selection or FIFO. Only a proven stored-only basis uses `b = 1000`. Missing required evidence fails closed.
- Within a version let `x` be cumulative issued thousandths before this issue. Compute `A = H(c × (x + q) / b) − H(c × x / b)` and the analogous difference for V using `u/1000`. This exhausts the original amount at `b` and works across separate transactions. Update the cursor once under lock. Restore linked amounts from their immutable allocations, tracking released shares to avoid double consumption after partial returns. Never rewrite an intervening new cost version.
- Feed A through 018's `saleLineCost` into both `postSaleVoucherToGL` and `postSaleToGL`. Replace the affected `mulMoney(ci.costPrice, ...)` contribution in `sales/route.ts:4997–5002`. Preserve existing exclusions, split allocations, WIP and refund ownership. Ordinary cost-bearing vouchers consume the exact allocation once, never V plus another residual. For 24 pieces use 10,000 fils COGS and 8 fils rounding debit against 10,008 Stock credit. For 1 then 23 use 417 and 9,583 fils COGS. Assert FR-080.7–8 including the final inventory balance and return.
- For linked W05–W07 and W14–W18 compensation, under the stock locks load the tenant's original evidence and prior linked allocations. For original quantity `Q`, cumulative compensated quantity `x` and original difference `D0`, the target magnitude is `H(abs(D0) × x / Q)`. Subtract prior allocations and apply the opposite sign to the outstanding share. Allocate `min(A,V)` cumulatively the same way. Add the allocated absolute difference to the larger side of the original comparison to recover both magnitudes without a negative line. For compensation of a compensation unwind the corresponding recorded allocation. If an earlier partial share is released out of order, restart cumulative allocation over only the remaining quantity and unallocated A and V, retaining all still-active shares. Never exceed outstanding quantity. Keep 6.1 refunds independent. For pre-cutover compensation without a Q7 pair use equal values and zero difference.

Implement `src/lib/accounting/stock-rounding.ts` in the tenant transaction. Read explicit scoped settings, never resolve a null mapping by number. Require FR-081's unique mapped system identity, eligible parent and distinct `asset/stock`. Validate original saved accounts on compensation. In `src/lib/accounting/gl.ts` extend `GLAccountRow`, locked projections and typed expectations with currency, account number, parent ID and system flag alongside tenant, name, type, root, active and group fields. Include parent rows in the ordered set. At stage 13 guard the scoped settings row against changes before locking fiscal years and accounts. Revalidate effective settings and identities under lock before any GL write. Reject a changed plan atomically. For required pairs evaluate FR-081 before any ordinary missing-account refusal or purchase COGS fallback. Preserve ordinary checks on zero-difference paths.

Defer movement account foreign keys until transaction end so an insert cannot take a stage 13 lock early. After all stage 11 stock locks and stage 12 tracked inserts, declare the union of ordinary postings, reversals and stock pairs using `planGLPosting` and `planGLReversals` before the first GL write. Use `createGLEntries` in `src/lib/accounting/gl.ts` with locked account expectations, normal posting date and fiscal-year checks, currency, cost centre and decimal text. Lock fiscal years then accounts in ID order. Submit two legs per non-zero movement, never a cash or payment entry. Never let generic source voucher reversal also reverse the movement voucher.

Split the affected `src/lib/accounting/auto-post.ts` helpers into preparation and execution. Resolve settings, fiscal years, tender and delivery accounts, cost centres, ordinary sale/refund, purchase, transfer, loss/adjustment, WIP and reversal legs into immutable inputs before locking. Include every indirect voucher in the union. Use one tenant transaction object for discovery, `planGLPosting`, `planGLReversals`, lock acquisition and execution. The plan in `gl.ts:266–272` is keyed by handle. Reject late undeclared IDs. Move `postStockTransferToGL(db, ...)` inside the same transaction as `postStockAdjustmentToGL(tx, ...)`. Prepare all losses first. Do not swallow a required failure or publish success before commit.

Retain fiscal `FOR KEY SHARE` before account locks. In `api/accounting/fiscal-years/[id]/route.ts` take tenant-scoped `FOR UPDATE` before closing or changing eligibility, as in `api/accounting/period-closing/[id]/submit/route.ts`. A plain non-key update does not conflict with key share. Check dates and closed flags on locked rows and prove both race orders.

Return `409 STOCK_ROUNDING_ACCOUNT_UNAVAILABLE` for configuration failures and `500 GL_POSTING_FAILED` for unexpected required voucher or pairing failures. Preserve more specific existing fiscal and concurrency errors. Roll back the entire document, including validated bulk lines. Treat matching retries through the normal posting key before recalculating against changed configuration. Check accounting audit references by tenant and movement ID, even after invoice deletion.

### Negative-stock policy

Resolve authority through the existing effective server-side entitlement applicable to the actor and operation.

Use the operation matrix under **Negative stock** in the specification. For a W06 POS sale verify the active actor/register assignment, tenant, branch and operation before using `pos_profiles.allowNegativeStock`. No other decrement has a verified source at baseline. In particular W14–W16 cannot inherit a POS setting.

T003 must record the exact existing resolver or absence of authority per decrement at integration. Test every absence with an enabled unrelated profile and a client flag. Run success cases only against a proven grant. No synthetic grants or role-name shortcuts.

When applicable authority cannot be established, refuse insufficient stock. A permission-resolution outage returns `503 PERMISSIONS_UNAVAILABLE`.

Apply the same rule to every decrement, including purchase reversals and transfer cancellation.

Never clamp physical stock to zero.

### Idempotency

Preserve existing document replay contracts.

Use a stable posting identity derived from the operation, source line and physical leg. Distinguish repeated legitimate lines from repeated submissions.

- Identical completed requests return the existing result where replay is supported.
- Different content under the same identity returns `409 IDEMPOTENCY_CONFLICT`. W13 first enforces the 018 v1 request contract, including `400 UOM_SNAPSHOT_INVALID` for a changed payload under the same request key.
- Invalid repeated transitions return `400 INVALID_DOCUMENT_STATE`.
- Repeated deletion without a replay contract returns `404 ROW_NOT_FOUND`.

Each accepted document line retains its independent physical effect. Test Q7 replay at the transaction-bound helper with a stable receipt posting key. Preserve the existing HTTP transition rules for documents lacking request replay. Do not add an endpoint.

## Writer migration inventory

Paths starting with `api/` are relative to `src/app/`. Paths starting with `lib/` are relative to `src/`.

| ID | Writer | Required migration |
|---|---|---|
| W01 | `api/items/route.ts` | Initialize zero stock and append a non-zero item opening |
| W02 | `api/warehouses/[id]/stock/route.ts` | Route add, subtract and set through the helper. Preserve metadata-only updates |
| W03 | `api/stock-adjustments/bulk/route.ts` | Compute signed differences from locked balances. Preserve supported per-line validation |
| W04 | `api/stock-takes/[id]/complete/route.ts` | Validate count positions and post signed variances |
| W05 | `api/stock-transfers/[id]/route.ts` | Prelock approval, release and all physical transitions. Route shipment, receipt, transit loss and cancellation compensation through the helper |
| W06 | `lib/sales/sale-finalisation.ts` | Replace direct stock writes in `finaliseSaleLineStock` |
| W07 | `api/sales/[id]/route.ts` | Reuse complete lock preparation and append sale-void compensation |
| W08 | `lib/pos/split-issuance.ts`, `lib/pos/split-terminal.ts` | Route `deductOrderRecipes` through shared posting. Preserve reservation-only `reserveSerialShare` |
| W09 | `api/layaways/[id]/complete/route.ts` | Post the physical deduction once during completion |
| W10 | `api/sales-orders/[id]/route.ts` | Reserve and release through stage 11 lock preparation only. Preserve physical balance and position |
| W11 | `api/sales-orders/[id]/create-invoice/route.ts` | Release owned reservations and deduct exactly once |
| W12 | `api/purchase-orders/[id]/receive/route.ts` | Number GRN before stage 11. Persist per-line posted quantities and receipt links |
| W13 | `api/purchase-orders/[id]/create-invoice/route.ts` | Post only outstanding physical receipts when enabled. Correct lock ordering |
| W14 | `api/purchase-receipts/[id]/route.ts` | Reverse only outstanding physical postings for this receipt and line |
| W15 | `api/purchases/[id]/route.ts` | Migrate submission, cancellation and eligible deletion. Remove movement deletion |
| W16 | `api/purchases/[id]/return/route.ts` | Post the full accepted supplier return with source linkage |
| W17 | `api/work-orders/[id]/invoice/route.ts` | Deduct invoiced physical parts once |
| W18 | `api/work-orders/[id]/route.ts` | Restore only previously deducted parts during cancellation |
| W19 | `api/warehouses/[id]/route.ts` | Refuse destructive deletion when movement history exists |
| W20 | `lib/billing/delete-tenant.ts`, `api/account/companies/route.ts` | Preserve isolated privileged erasure, including deletion-reference records |

### Additional integration points

| Path | Required change |
|---|---|
| `src/app/api/sales/route.ts` | Prepare stock intents and locks before tracked inserts. Pass prepared context to finalisation and split helpers |
| `src/app/api/restaurant-orders/[id]/route.ts` | Prepare both sale-line and ingredient keys before finalisation |
| `src/app/api/items/[id]/route.ts` | Enforce history-preserving deletion and stable refusal |
| `src/app/api/stock-takes/route.ts` | Capture expected quantity and ledger position together |
| `src/app/api/stock-takes/[id]/items/route.ts` | Support explicit refresh and resolution of stale counts |
| `src/app/api/stock-adjustments/bulk/preview/route.ts` | Share exact validation and retain authoritative checks at execution |
| `src/lib/branches/inserts.ts` | Extend `stockMovementInsert` typing and preserve branch stamping |
| `src/lib/import-export/run-import-job.ts` | Post supported item opening stock atomically at actual item creation |
| `src/lib/import-export/entity-config.ts` | Define opening import fields and ledger export fields |
| `src/app/api/import/{parse-headers,preview,execute}/route.ts` | Reject direct movement imports consistently |
| `src/lib/import-export/import-utils.ts` | Retain exact quantity text without the decimal `parseFloat` path |
| `src/app/api/layaways/[id]/complete/route.ts` | Inspect raw keys before `stripNullValues`, schema parsing or error recovery |

Inspect protected keys recursively, including aliases and explicit nulls, before sanitising on each independent parser and before import mapping drops columns. Keep stock quantity text through headers, preview, execution, queued payload and final validation. Preallocate item and movement IDs, sort all intended keys and acquire T035 locks before the first tracked insertion. Use one savepoint per accepted opening row around item, compatibility, stock and movement writes. Propagate nested errors to rollback before recording the issue. Remove failed batch retry inside an aborted transaction. If retaining a batch fast path, roll its savepoint back before row retries. Count successes only after release. Abort the outer transaction for systemic failures.

Re-run the writer inventory against the integrated 6.1 head. Search Drizzle calls, aliased schema references, raw SQL, dynamic imports, stock replacement and deletion paths.

Record every additional runtime writer and its regression test before implementation acceptance.

### Writer enforcement

Add a repository regression check identifying direct runtime mutations of `current_stock`, authoritative positions and `stock_movements` outside the central helper.

Document narrow exceptions for migration, fixture setup, reservation-only changes, metadata updates and privileged erasure.

## Coordination with station 6.1

Station 6.1 owns base-unit definitions, conversion factors, entered document quantities and conversion snapshots.

Station 6.2 owns the physical posting boundary, authoritative positions and balances. Use R5 and FR-080–FR-082 for the valuation boundary.

For `src/app/api/sales/route.ts`:

1. Agree on one typed normalized sale-line contract with 6.1.
2. Preserve entered quantity and selected-unit financial calculations.
3. Pass the authoritative base quantity into stock preparation.
4. Aggregate physical demand by stock key for availability validation.
5. Preserve separate movement identities for legitimate repeated lines.
6. Pass prepared posting context to `finaliseSaleLineStock`.
7. Include recipe requirements and split issuance in the same lock plan.
8. Remove redundant physical conversion and direct stock persistence.

Replace the per-line shortage exits at `sales/route.ts:2176–2210` and the divergent check in `sale-finalisation.ts:165–179` with one calculation shared with `src/lib/sales/stock-reservations.ts`. Preflight may defer to locked validation. Re-read materialised and application reservations using tenant, warehouse and item filters and exact base quantities after locking. Materialised sales orders, approved transfers and serial shares already contribute to `reservedStock`. Separately include draft work-order parts, active stock-holding estimates and unexpired held carts. Retain source IDs for deduplication, status transitions and verified own-share exclusion. Do not subtract the held subset again. Apply FR-077 to aggregate demand, preserving serial constraints and other owners' claims. Include reservation writers in the lock inventory so refresh cannot race a conflicting change.

Rebase onto the integrated 6.1 implementation before finalizing shared files and migration numbering.

Do not independently rewrite the sales checkout flow.

## Lock order and concurrency

Follow `docs/pospay/LOCK_ORDER.md`.

| Order | Resource |
|---:|---|
| 1 | `pos_opening_entries` |
| 2 | POS branch-bills advisory locks in branch ID order |
| 3 | Salon service-deposit advisory lock |
| 4 | `restaurant_orders`, `sales_orders` |
| 5 | `work_orders` |
| 6 | `sales` |
| 7 | `users` |
| 8 | `customers` |
| 9 | `gift_cards` |
| 10 | Document-number counter advisory lock |
| 11 | Sorted items, stock-key serialization, sorted warehouse stock |
| 12 | `tenant_usage`, including tracked insert and delete triggers |
| 13 | `fiscal_years FOR KEY SHARE`, then `chart_of_accounts FOR NO KEY UPDATE` |

Preserve existing document-specific locking before entering the stock stage.

For W12–W16 discover candidate IDs without locks. Follow 018 §6 and the table above. At 4 take POs then receipts, at 6 purchases including return origins and active allocations, at 7 actors and at 8 customers then suppliers and scoped FK parents. Lock headers before lines and sort each group by ID. Acquire the strongest required lock initially, including PO `FOR UPDATE` before W14 touches a receipt, supplier `FOR UPDATE` before counters or stock and parent locks for all dependencies. Revalidate eligibility and the discovered set, restart the transaction on drift. Order all counter keys at 10, including GRN and applicable invoice or return numbers. Defer supplier audit, document and other tracked inserts/deletes to 12 after the complete stage 11 pass. No stock-to-supplier inversion or PO lock upgrade.

### Stage 11 procedure

1. Collect all affected items and warehouse-stock keys.
2. Lock item rows in ascending item ID order using the strongest mode required by the operation. Lock applicable 018 unit vocabulary and mappings in order before stock.
3. Acquire all required stock-key advisory locks in deterministic order.
4. Lock every existing warehouse-stock row using `FOR UPDATE`, ordered by `item_id`, then `warehouse_id`. Then lock serials, serial movements and cost history in 018 order before storage.
5. Establish missing rows at zero only after the complete existing-row lock pass.
6. Use the existing unique stock identity and verify successful initialization.
7. Post lines in their deterministic business order.

No later item or warehouse-stock lock may be discovered after entering the storage-trigger or GL stage.

W10 locks the sales order at stage 4, collects all lines, then uses steps 1–4 for both reserve and release before updating any reservation. Revalidate availability and ownership under lock. Treat a missing row as zero available for confirmation, refuse uncovered demand and never create physical stock for a reservation. Do not invoke physical posting, advance positions or emit movements. W11 includes these keys in its single fulfilment pass.

For edit-plus-confirm, merge the validated patch over the locked draft in memory (`updateSalesOrderSchema` permits combined edits). Scope-check the final warehouse, lines and references. Prepare the union of affected old and new keys, aggregate repeated demand and validate all lines including absent stock before changing any reservation, header or child row. Reserve only the effective order. Throw on any later failure and translate outside the transaction. Never return a normal error after partial writes.

Both callers of `partReservationIssue` (`src/app/api/sales/route.ts` and `src/lib/pos/split-terminal.ts`) collect the complete item, stock and serial set first. Replace the interleaved loop in `split-issuance.ts` with checks against prepared rows. Checkout discovery remains non-locking until its counter. The terminal-only path takes the same ordered set before authoritative validation. No stock mutation during validation.

Move premature tracked inserts and GL operations in affected handlers. Review sale creation, PO invoicing, layaways, work-order invoicing and cancellation particularly closely.

For newly created items, preallocate their identifiers and prepare the complete intended key set before tracked insertion. Already-created rows owned by the transaction require no competing external row acquisition.

Update `LOCK_ORDER.md` with the integrated ordering and verified paths.

### Failure mapping

| Failure | HTTP | Code |
|---|---:|---|
| Insufficient stock | 400 | `INSUFFICIENT_STOCK` |
| Invalid magnitude | 400 | `INVALID_STOCK_QUANTITY` |
| Excess precision outside 018 | 400 | `STOCK_QUANTITY_PRECISION` |
| Unrepresentable 018 conversion | 400 | `UOM_QTY_NOT_REPRESENTABLE` |
| Quantity overflow | 400 | `STOCK_QUANTITY_OVERFLOW` |
| Missing conversion | 400 | `STOCK_UNIT_CONVERSION_UNAVAILABLE` |
| Stale count | 409 | `STALE_STOCK_COUNT` |
| Inconsistent operational balance | 409 | `STOCK_LEDGER_INCONSISTENT` |
| Unresolved purchase evidence | 409 | `PURCHASE_STOCK_REVERSAL_UNRESOLVED` |
| Exhausted `40P01`, `40001` or authoritative position collision | 409 | `STOCK_CONCURRENCY_CONFLICT` |
| `55P03` | 503 | `STOCK_LOCK_TIMEOUT` |
| Unexpected persistence failure | 500 | `STOCK_POSTING_FAILED` |
| Required accounting failure | 500 | `GL_POSTING_FAILED` |
| Unavailable stock or rounding account for a required pair | 409 | `STOCK_ROUNDING_ACCOUNT_UNAVAILABLE` |
| Reconstructed unit purchase total | 400 | `UOM_TOTAL_MISMATCH` |

Preserve all remaining statuses, branch `reason` values and structured import codes specified in the stable refusal contract.

## Document-specific behaviour

### Transfers

| Operation | Physical effect |
|---|---|
| Approve | Reservation only |
| Ship | Full outgoing movement at source |
| Receive | Full incoming movement at destination |
| Short receipt | Subsequent signed `stock_transfer_loss` adjustment |
| Cancel approval | Release reservations only |
| Cancel in transit | Compensate outstanding physical effects atomically |
| Reverse completed transfer | Existing reverse-transfer workflow with new movements |

Preserve required loss reasons, serial-shortfall validation and independent branch stamps.

Lock the scoped transfer and reload status and lines for every transition before stock work. Approval, release, shipment, receipt, in-transit cancellation and reverse transfer prelock the complete affected set per request, including reservation-only keys. For shipment require the locked approved state and a tenant/ID/status conditional claim to `in_transit` returning exactly one row before any deduction. Refuse stale or duplicate transitions with `400 INVALID_DOCUMENT_STATE` unless a matching replay exists. Consume or release only its own reserved share once. Keep the claim, serial changes, losses and all vouchers in one transaction.

A shipment of `6.000` into destination stock `5.000`, with actual receipt `5.000`, produces balances `11.000` then `10.000`.

### Purchase-order receipt and cancellation

1. W12 validates the whole request and resolves all lines in the tenant transaction. Call `nextDocumentNumber(tx, tenantId, DOCUMENT_SERIES.purchaseReceipt, ...)` once for the GRN at stage 10, before item, advisory and warehouse-stock locks. Prepare the entire stage 11 set before any tracked insert can acquire `tenant_usage` at stage 12, including creation of missing rows.
2. Insert the receipt and lines with their IDs and actual posted base quantities. Append each positive posting with that receipt and line identity in the same transaction. With `updateStock=false` retain the numbered receipt and explicit zero per line without stock writes or movements.
3. W13 validates 018's replay key before status and follows the shared purchase lock order above. Group claims by PO and accepted receipt line, subtract active billed quantities and values (including pending), reject excess or rejected quantities with `400 UOM_INVOICE_OVER_QUANTITY` and allocate exact remaining value cumulatively. No SKU or PO-wide inference. For each source:
   - A posted GRN is billing-only (`stock_posted=false`). An explicit second increase returns `400 STOCK_ALREADY_UPDATED` for the entire request. An unposted GRN billed without an update remains zero.
   - For eligible invoice-owned stock updates on unposted accepted quantities, cap by the unposted, unclaimed share. For new simultaneous receipt create its own accepted source under the PO allowance first. Increment received only for the new receipt, never for billing. Persist each invoice-owned posted portion with `stock_posted=true`, invoice and receipt links and its own movement. Never consume another GRN's zero or add a W12 posting. Keep separate cumulative W12 and invoice evidence. A W12 zero proves only that W12 posted nothing.
   - Recompute PO status under lock. Undo billing only for receipt-backed lines on invoice cancellation or deletion. Compensate only outstanding invoice-owned effects. Respect the request-wide `updateStock` flag. FR-011.5 uses distinct billing-only and receiving requests. A mixed request for a second increase on any posted source fails atomically even if another source is unposted. Prove no duplicate by replay and repeated-SKU tests.
4. W14 locks the PO for update first, then the scoped receipt and checks cancellation eligibility. Resolve each line's incoming evidence, prepare all affected stock keys, then recheck the original quantity less prior linked compensations under lock. Respect active dependent invoice and return restrictions. For a proven zero across eligible sources, cancel the document and restore PO receipt bookkeeping without touching physical stock. Otherwise apply FR-077 to the outstanding quantity and link each reversal via `reverses_movement_id`. Preserve the receipt and line IDs. Reject ambiguous or conflicting evidence with `409 PURCHASE_STOCK_REVERSAL_UNRESOLVED` and roll back. A PO reference or accepted quantity alone cannot establish a historical posting.

### Purchase deletion

Within one transaction:

1. Follow the purchase lock order above and verify tenant, branch, status and payments under lock.
2. Preserve existing draft or unpaid pending eligibility.
3. Classify the locked document by `isReturn` and source evidence. Resolve actual receipts or outgoing return postings and previous compensations.
4. Calculate outstanding quantities per source movement, line, item and warehouse.
5. Refuse ambiguous historical evidence without guessing.
6. Prepare all stock locks and validate available quantities.
7. Append required compensating movements.
8. Persist immutable deleted-invoice references.
9. Apply the existing applicable supplier and financial reversals once.
10. Delete eligible document records while retaining all movements.

An invoice for `10.000` with documented stock receipt of `6.000` reverses only the outstanding `6.000`.

An ordinary invoice that never posted stock creates no stock compensation. Preserve existing non-stock deletion behaviour.

A failure during compensation, evidence insertion or required financial reversal rolls back the entire operation.

### Supplier returns and their cancellation or deletion

W16 locks the original invoice, line, applicable PO and receipt sources in the shared order. Bound the supplier credit by remaining invoiced entitlement and goods returned by remaining posted quantity. Follow original line IDs to invoice-owned or GRN stock. Reject malformed 018 snapshots with `400 UOM_SNAPSHOT_INVALID`, excess with `400 UOM_SUPPLIER_RETURN_OVER_QUANTITY` and unresolved historical reversal evidence with `409 PURCHASE_STOCK_REVERSAL_UNRESOLVED`. Save the exact supplier share, originating line, outgoing movement and compensated allocation. Unposted sources produce no physical reversal.

W15 must branch on the pending negative `isReturn` document before positive-total and incoming-only logic. For eligible cancellation or deletion, compensate its still-active outbound movement with a linked `in`. Restore the precise billed return allowance, supplier debit as an equal positive balance change with audit, ordinary return voucher by its own ID if posted, and opposite saved Q7 allocation on original accounts. Release that share against the parent receipt, including quantity, A, V and D, without editing history. Compute active shares from the reversal chain, excluding cancelled returns from future caps. Preserve ID and number before deletion. Subsequent original deletion sees restored entitlement. Verify FR-061.12 and full rollback, including a return without physical effects.

### Stock takes

Compare captured and current ledger positions under lock before posting any adjustment.

A stale completion returns `409 STALE_STOCK_COUNT` with authorized current-state information.

Require explicit resolution. Compute the accepted variance from the locked current balance.

### Bulk adjustments

Retain supported independent validation failures with per-line status and code.

Validate authorization for the entire affected operation before committing successful lines. A transaction-level persistence or access failure aborts the transaction.

## History, reports and exports

### Shared projection

Create one shared movement projection for:

- `src/app/api/stock-movements/route.ts`
- `src/app/api/reports/stock-movement/route.ts`
- `src/lib/reports/inventory.ts`
- `src/app/api/export/route.ts`
- `src/lib/import-export/entity-config.ts`

Expose:

| Field | Contract |
|---|---|
| `id` | Existing movement identity |
| `warehouseId`, `itemId`, `branchId` | Scoped physical identity |
| `type`, `direction` | Stored type and human-readable physical direction |
| `quantity` | Exact decimal string |
| `signedQuantity` | Signed authoritative effect where known |
| `balanceAfter` | Exact decimal string or `null` |
| `postingPosition` | Decimal string representation of bigint or `null` |
| `baseUnitCode` | Historical unit snapshot where available |
| `isLegacy` | Explicit legacy classification |
| `openingOrigin` | Opening classification |
| `referenceType`, `referenceId` | Original business reference |
| `referenceNumber` | Available document number, including deleted purchases |
| `reversesMovementId` | Compensation linkage |
| `createdAt`, `createdBy`, `costCenterId` | Existing audit information |
| `purchaseReceiptId`, `sourceLineId` | Receipt and line identifiers where applicable |

Return unavailable historical values explicitly. Never fabricate zero balances or infer ambiguous historical adjustment directions.

Produce exactly one row per scoped `movement.id`. Map receipt and reversal associations to their respective movement IDs, then aggregate evidence by tenant and movement ID before joining to movements. Retain the originating document identity and all distinct authorised billing links. Use `EXISTS` for evidence searches. Compute counts, turnover, ordering, pagination and exports from this same projection. Never multiply a receipt by its compensation count. Audit replay also starts from unique movement rows.

Use deterministic ordering that preserves authoritative per-key position, including equal timestamps. Preserve stable pagination with unique tie-breakers.

Filters and pagination must read stored balances independently of preceding visible rows.

Exclude openings from purchase, sale, waste and operational turnover calculations. Review `api/reports/waste-analysis/route.ts` and other movement-based aggregates. In `src/lib/ai/chat-tools.ts` exclude openings from `get_stock_movement_summary` counts and sums, retain fractional quantities and apply scope. Correlate the `EXISTS` in `src/lib/workspace/metrics.ts` by tenant, warehouse, scoped branch and item, excluding openings. Project explicit DTOs in every `api/warehouses/[id]/stock/route.ts` response including metadata updates. Omit unrelated bigint fields and encode exposed positions as decimal strings. Inventory whole-row readers at T003.

### Access control

- Require `manageInventory` for movement history.
- Retain independent report, export and audit permissions.
- Apply explicit tenant predicates to all queries and joins.
- Filter historical movements using their posting-time branch stamps.
- Validate explicitly selected warehouse and branch identifiers.
- Prevent unauthorized aggregate, count, reference and search disclosures.
- For audit start, results and progress, authenticate and check applicable route permissions first. Validate explicit `branchId` against scope before `requireCompanyScreen`. Return `403 BRANCH_OUT_OF_SCOPE` for an inaccessible selection. Require company scope even for an accessible selector or no selector (`403 COMPANY_SCOPE_REQUIRED`). A company caller supplying a selector gets `400 VALIDATION_FAILED` because there is no branch audit. Apply these checks before reads, counts, job status or startup. Preserve hierarchy `reason` values.

## Reconciliation

Replace the current signed-sum audit in `src/lib/audit/stock-audit.ts`.

Use a consistent read snapshot, preferably one set-based SQL statement containing the authoritative movement replay, latest balances, stock-key comparison and finding counts.

Partition by tenant, warehouse and item. Order by authoritative position.

Independently check the sorted distinct non-null authoritative positions per key with `lag(posting_position, 1, 0)`. If the observed position exceeds the previous one plus one, report one `STOCK_POSITION_GAP` per missing range with the first missing position, observed position and following movement ID. Count duplicates separately on the original rows. Exclude legacy movements and accept an untouched implicit-zero key. For `1,3,4` with correct arithmetic and operational position 4, report only the gap at 2.

Calculate each expected intermediate balance cumulatively from the opening or permitted implicit zero. Compare it against the stored balance independently of the previous stored value.

Compare the final authoritative balance and position with operational stock.

Use exact numeric equality. A discrepancy of `0.001` is reportable.

### Finding contract

Support every required finding:

```text
MISSING_STOCK_HISTORY
MISSING_WAREHOUSE_STOCK
STOCK_BALANCE_MISMATCH
STOCK_CONTINUITY_MISMATCH
DUPLICATE_STOCK_POSITION
STOCK_POSITION_GAP
DUPLICATE_STOCK_OPENING
INCOMPLETE_STOCK_MOVEMENT
LEGACY_WAREHOUSE_UNAVAILABLE
LEGACY_BALANCE_UNAVAILABLE
NEGATIVE_STOCK
ORPHANED_STOCK_MOVEMENT
```

Include scoped identity, relevant movement, expected balance, actual balance and signed difference where applicable.

Distinguish informational legacy availability from integrity discrepancies.

Report negative stock independently from ledger inconsistencies.

Extend `src/lib/audit/types.ts` and `runner.ts` so complete counts survive detail truncation and structured findings reach authorized consumers.

Remove the tenant-wide `audit-progress` and audit-derived `ai-alert` broadcasts in `src/lib/audit/runner.ts`. Use the existing protected progress poll. Prevent generic delivery of those audit events in `src/lib/websocket/server.ts`. Start requires `manageSettings`, progress retains `viewActivityLogs` and results enforce the same read permission and company scope. Apply FR-067 before reading or starting anything. Exclude audit-tagged rows (including historical ones) from every generic `api/ai/alerts/route.ts` query, count, unread, single and bulk mutation and other generic readers. Include explicit tenant predicates even on aggregates and cleanup.

Have modules return counts before limiting details. Publish the scoped run summary and retained details atomically, including zero-result runs. Never report a failed module or failed persistence as success. In `api/audit/route.ts` read the last completed scoped run, using persisted counts for totals and distinct visible counts for pagination, filters and dismissal. Progress and reload must agree for the same run after restart. Never infer totals from alert length.

Reconcile all scoped keys before applying a detail limit. For 501 discrepancies and a 500-row detail limit, report total `501`, displayed `500` and explicit truncation.

Update related audits:

- `sale-audit.ts`
- `purchase-audit.ts`
- `accounting-audit.ts`

Recognize legitimate reversals, openings and durable deletion references. Preserve orphan detection when required evidence is missing.

Replace accounting check 16 (`accounting-audit.ts:403–418`). Remove the nonexistent `items.inventory_account_id` test and blanket `stock_movement` voucher expectation. Full-join scoped movement evidence to `stock_rounding` grouped by tenant and voucher ID. Match the exact two saved accounts and signed debit/credit amounts under FR-080, including compensation. Flag missing, duplicate, wrong and orphan legs or any legs on zero, opening or legacy rows. Run the entire accounting module against migrated PGlite, including valid and deliberately inconsistent fixtures. Keep this aggregation separate from physical replay.

Reconciliation never changes stock or ledger rows.

## UI design

Extend the existing ledger view at:

```text
src/app/c/[slug]/stock-movements/page.tsx
```

Apply the same translation, ui-sdk and responsive checks to the dedicated account selector in `src/app/c/[slug]/accounting/settings/page.tsx`. Restrict the choices to valid tenant accounts and retain the existing accounting permission boundary.

Align the existing dashboard movement route and accounting movement report with the same presentation contract.

### Ledger columns

| Column | Display |
|---|---|
| Date and time | Tenant-configured Gregorian date, clock and timezone |
| Item | Name and SKU |
| Warehouse | Historical stock location |
| Source | Document type and reference |
| Direction | Opening, incoming, outgoing, adjustment or reversal |
| Quantity | Exact signed three-decimal display |
| Unit | Base unit |
| Balance after | Stored balance or translated unavailable state |
| Actor | Available user identity |
| Notes | Existing translated movement notes |

Render deleted purchases using their retained invoice number and ID. Disable links that require a deleted source document.

Preserve search, date, warehouse, movement-type, reference and pagination controls.

Add explicit opening, negative balance, unavailable history and stale-count resolution states.

### UI standards

- Follow the `ui-sdk` and `responsive-design` skills.
- Read the integrated installation's `node_modules/@ui-sdk/react/docs/llms.txt` and relevant component documentation before implementation.
- For new custom components, inspect `core.md` headings and `rendering.md`.
- Migrate touched interactive controls to ui-sdk while preserving public props and exports.
- Keep semantic tables where the SDK provides no suitable table component.
- Use accessible labels, keyboard navigation, visible focus and logical CSS properties.
- Add matching Arabic and English translation keys.
- Use Latin digits and three-decimal stock quantities.
- Apply tenant date and currency formatting independently.
- Keep every table column on mobile, with horizontal scrolling inside the table container.
- Prevent horizontal page scrolling.
- Maintain touch targets of at least 44 px on phone and tablet layouts.

| Width | Arabic RTL | English LTR |
|---:|:---:|:---:|
| 390 px | Required | Required |
| 820 px | Required | Required |
| 1024 px | Required | Required |
| 1440 px | Required | Required |

Verify loading, empty, refusal and unavailable states without fabricated quantities or monetary values.

## Test strategy

### PGlite

Use `*.pglite.test.ts` with the Node Jest environment and real database persistence.

| Proposed suite | Coverage |
|---|---|
| `stock-ledger-migration.pglite.test.ts` | Positive, fractional, zero, negative and missing-history openings, legacy preservation, idempotency and transaction rollback |
| `stock-ledger-posting.pglite.test.ts` | Exact quantities, signs, absolute corrections, positions, repeated lines and missing rows |
| `stock-ledger-writers.pglite.test.ts` | All W01–W20 acceptance scenarios and discovered integration writers |
| `stock-ledger-access.pglite.test.ts` | Two tenants, branch scope, permissions, RLS, effective grants and mutation denial |
| `stock-ledger-purchases.pglite.test.ts` | Unposted cancellation, same-item partial receipts, returns, cancellation, eligible deletion and durable references |
| `stock-ledger-transfers.pglite.test.ts` | Shipment, receipt, loss, cancellation, serials and reverse transfers |
| `stock-ledger-counts.pglite.test.ts` | Signed variance, stale count and intervening changes restoring the original balance |
| `stock-ledger-audit.pglite.test.ts` | Independent replay, position gaps with correct arithmetic, intermediate corruption, missing keys, negative stock, legacy information and 501 findings |
| `stock-ledger-readers.pglite.test.ts` | API, report and export parity for one receipt with multiple compensations, exact counts and totals, filtering, ordering and pagination |
| `stock-ledger-import.pglite.test.ts` | Opening stock import and refusal of direct movement imports |
| `stock-ledger-money.pglite.test.ts` | Exact successful monetary effects and complete rollback on stock or GL failure |
| `stock-ledger-rounding.pglite.test.ts` | FR-080–FR-082, both signs, exact carton, transfers, partial compensation, isolation, replay, forced leg failure and the zero case |
| `stock-ledger-rounding-accounts.pglite.test.ts` | All chart templates, seed paths, migration, custom settings preservation, collisions, scoped settings and unavailable accounts |

Verify required SQLSTATEs:

| Condition | SQLSTATE |
|---|---|
| Forbidden movement mutation | `42501` |
| Foreign-tenant insertion under RLS | `42501` |
| Missing required field | `23502` or `23514` |
| Invalid movement arithmetic | `23514` |
| Duplicate position, opening or rounding account leg | `23505` |
| Missing, orphan or mismatched rounding pair at commit | `23514` |
| Cross-tenant mapping rejected by composite foreign key | `23503` |

Update existing fixtures that insert, update or delete movements directly. Use explicit pre-cutover fixture construction, isolated privileged fixture setup or the shared posting contract as appropriate.

Never weaken existing regression assertions to accommodate the new protections.

### Real PostgreSQL concurrency

Use isolated PostgreSQL 18 databases through the existing `TEST_PG_URL` test pattern.

Use independent connections and deterministic synchronization barriers. Assert actual race participation, final balances, positions, document effects and rollback.

| Race | Expected result |
|---|---|
| Sale `3.000` versus sale `4.000` from `10.000` | `3.000`, continuous balances |
| Two ordinary sales of `4.000` from `5.000` | One success, one refusal, `1.000` |
| Two POS sales of `4.000` each from `5.000` with proven applicable authority | `-3.000`, separate negative finding |
| Sale `3.000` versus receipt `5.000` from `10.000` | `12.000` |
| Sale versus stale stock take | `409 STALE_STOCK_COUNT` |
| Concurrent first receipts `2.500` and `3.750` | One row, `6.250` |
| Opposing transfers | A `19.000`, B `11.000` |
| Opposite multi-item input order | X `6.000`, Y `6.000` |
| W10 reserve then release X/Y and Y/X concurrently | Reserved `4.000` then `0.000` each, physical `10.000` each and unchanged positions |
| W12 waits on GRN, stock and storage in independent runs | Prove counter before stock and all stock before `tenant_usage`. Verify one posting per receipt |
| Mixed existing and missing keys | X `14.000`, Y `6.000` |
| Purchase deletion versus sale | Only valid serialized operations commit |
| PO invoicing versus sale | Both valid effects preserved |
| Required GL failure after stock posting | Complete rollback |
| Concurrent same-key carton receipt with two connections | One `24.000` movement and one `0.008 KWD` pair. Verify stage 11 before 12 before 13, no `40P01` |
| Reconciliation during posting | Complete before-state or after-state |
| Migration versus receipt | Receipt counted exactly once |
| Lock timeout | `503 STOCK_LOCK_TIMEOUT`, no partial effect |
| Transfer loss, ordinary transfer and rounding versus fiscal closure | Complete union on one handle, valid serial outcome under either close path |
| Separate returns sharing supplier and receipt cancellations sharing PO | Exact totals, no upgrades or lost changes |
| Ship versus ship or cancellation | At most one issue, release once, only legal transitions |
| Opposite transfer approval and release, order and terminal reservation checks | Common sorted acquisition without overbooking |

Successful races must complete without `40P01`.

Include forced `40001`, `40P01` and `55P03` failure-contract coverage separately.

Retain existing deadlock regression suites and add coverage for storage-trigger ordering.

## Quickstart validation

Run against isolated test infrastructure after implementation and station 6.1 integration.

```bash
npx jest --runInBand stock-ledger
npx jest --runInBand stock-ledger-concurrency.pg.test.ts
```

The concurrency suite requires the existing isolated local `TEST_PG_URL` configuration. A skipped concurrency suite does not establish race acceptance.

### End-to-end acceptance scenario

| Operation | Movement | Balance | Business amount |
|---|---:|---:|---:|
| Item opening | `10.000` | `10.000` | No financial posting |
| Purchase receipt | `+5.250` | `15.250` | `10.500 KWD` |
| Sale | `-2.125` | `13.125` | `8.500 KWD` |
| Stock take | `-1.125` | `12.000` | `2.250 KWD` shortage equivalent |

**T066 (US1)** covers the transactions above and verifies the filtered sale retains balance `13.125` across history, report and export. The US1 checkpoint ends here.

**T091 (after US4 and T082)** extends the journey with reconciliation of `12.000` against the ledger. Expect zero mismatches.

Repeat with a controlled physical discrepancy of `0.001`. Expect an exact signed finding.

Verify a deleted eligible purchase retains its original receipt, compensating movement, invoice ID and invoice number.

## Implementation sequence

| Phase | Scope | Dependency |
|---|---|---|
| A | Integrate 6.1 contract, refresh writer inventory and document lock corrections | T001 plan critique, then T002 integration |
| B | Schema, chart mapping, migration, openings, grants, triggers and fixtures | A |
| C | Exact quantities, valuation, lock preparation, central posting and GL finalisation | B |
| D | Item creation, import, manual adjustments, bulk and stock takes | C |
| E | Sales, returns, voids, restaurant recipes, splits, layaways and sales orders | C and shared sales coordination |
| F | Purchasing, receipt cancellation, supplier returns and eligible deletion | C |
| G | Transfers, work orders and deletion boundaries | C |
| H | Shared history, reports, exports and bilingual ledger UI (US1) | B–G |
| I | Independent reconciliation, audit compatibility and audit UI (US4) | H |
| J | Full regression, concurrency, responsive validation and heavy review | All preceding phases |

Implementation may be developed in coordinated parts. Activate the enforcing migration only with a fully compatible writer set.

## Risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| 6.1 changes the conversion contract | Double conversion or incorrect balances | Integrate its normalized base quantities and immutable snapshots |
| Old application instances write during cutover | Missing or duplicate physical evidence | Coordinate compatible writer rollout and verify the migration race |
| Existing broad database grants | Mutable ledger history | Revoke effective access, install guards and test under `app_user` |
| Storage triggers acquire locks early | Deadlocks | Complete all stock preparation before tracked inserts |
| Missing stock rows under concurrency | Duplicate or lost receipts | Deterministic advisory locking and unique stock identity |
| Historical purchase evidence is incomplete | Incorrect reversal | Return `PURCHASE_STOCK_REVERSAL_UNRESOLVED` without guessing |
| Negative authority is unavailable outside POS | Unauthorized inventory deficits | Refuse insufficient stock unless an applicable entitlement is proven |
| Legacy fixtures mutate movements | Existing test failures | Separate historical fixture setup from ordinary posting |
| Large cutover volume | Extended startup transaction and storage usage | Measure T094 fixtures with and without history and inspect execution plans |
| Negative openings resemble waste adjustments | Incorrect operational totals | Explicitly exclude opening references from operational aggregates |
| Audit detail truncation | Hidden discrepancies | Count the complete scoped result before limiting detail |
| Required GL failure is swallowed | Physical and financial divergence | Propagate required posting failures through the enclosing transaction |
| Mixed branch histories | Unauthorized disclosure | Preserve historical branch stamps and enforce scope before projection |

## Delivery gates

Complete `/speckit-tasks` and `/speckit-analyze` before `/speckit-implement`.

Run all four project gates before implementation review:

```bash
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

Additionally require:

- All W01–W20 and integration-head writers mapped and tested.
- Zero unexplained direct physical writers.
- Migration and privilege assertions passing.
- Real PostgreSQL concurrency evidence.
- Eight responsive language and viewport combinations per changed screen.
- Exact source amounts, per-movement pair reconciliation and rollback evidence.
- Heavy plan critique.
- Independent implementation and test authorship.
- Cross-family read-only review and debate.
- All four gates rerun after accepted fixes.
- Three local review rounds maximum unless additional authorization is granted.
- Required GitHub Codex bot review.
- PM-assigned migration number and coordinated merge order.

The lead owns commits. Implementers do not commit.

## Complexity Tracking

No constitutional deviations are proposed.

The additional purchase-deletion reference relation has an immediate caller and preserves immutable evidence when the source invoice disappears. The operational posting position supports concurrency, continuity and stale-count detection without introducing a separate ledger. The scoped audit summary supports the existing results and progress readers when finding details are capped or dismissed.

## Planning completion

| Item | Status |
|---|---|
| Owner clarifications | Q1–Q3 and Q7 final. I02 closed |
| Phase 0 research | 6.1 and 6.2 responsibilities defined in R5 |
| Phase 1 data model | Designed |
| Posting and reader contracts | Designed |
| Writer inventory | W01–W20 mapped |
| Migration and backfill | Designed |
| Test and concurrency strategy | Designed |
| UI and localization | Designed |
| Constitution re-check | Design reviewed against I–VII. T001 re-review of critique corrections pending |
| Station 6.1 integration | Pending |
| Migration number | Pending PM assignment |
| Implementation and execution gates | Pending |

**Next Spec Kit phase**: See `analysis.md` for the final consistency pass. Repeat `/speckit-analyze` if T001 changes the design. Proceed to `/speckit-implement` only after the planning prerequisites and heavy plan critique are satisfied.
