# Implementation Plan: Station 6.1 — Units of measure and automatic conversion

**Branch**: `inv/6.1-uom-spec` | **Date**: 2026-12-19 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/018-units-of-measure/spec.md`

**Station**: 6.1  
**Feature identifier**: `018-units-of-measure`  
**Tier**: Heavy — money, inventory integrity, tenant isolation  
**Constitution**: v1.1.1  
**Repository revision rechecked**: `51fc437c3078e8750fc9409739e5cecf36cfe59b`
**Migration**: `drizzle/NNNN_units_of_measure.sql` — number reserved by the PM in merge order.  
**Status**: Owner clarifications complete. Stage 3 critique addressed in the design. Implementation and runtime evidence remain pending.

## Summary

Introduce tenant-owned units of measure and item-specific conversion factors. Keep one physical stock balance per existing item and location. Preserve commercial quantities, selected units, prices and accepted conversion snapshots throughout purchasing, sales, reservations, returns, consumption and reporting.

A merchant purchases two cartons containing 24 bottles each at 6.000 KWD per carton. The warehouse receives 48 bottles at a base cost of 0.250 KWD. Selling five bottles at 0.350 KWD leaves 43 bottles and produces a 1.750 KWD sale.

The implementation extends the existing PostgreSQL schema and transaction workflows. A shared exact-arithmetic module calculates physical quantities, while the existing money infrastructure remains responsible for currency precision and monetary rounding.

The restaurant lead retains ownership of `src/app/api/sales/route.ts`. Station 6.1 supplies a conversion-aware sales adapter with a small, coordinated integration surface.

### Binding owner decisions

The Clarifications sessions dated 2026-12-19 are authoritative.

| Decision | Implementation |
|---|---|
| Q1 — Alternative selling price | An explicit unit price takes precedence, including an authorised zero price. Otherwise derive the price from the base price multiplied by the factor. |
| Q2 — Different-unit returns | Permit compatible configured return units. Calculate financial entitlement from the original transaction using returned base quantities. |
| Q3 — Physical precision | Preserve exact intermediate values. Aggregate compatible demand within the same posting operation. Refuse any final physical quantity that cannot be stored exactly at three decimals. |
| Q4-A — Separate restaurant bills | Allocate whole pieces explicitly per invoice and refund only its own allocation (§1.7). |
| Q5-A — PO receipts | Accept eligible alternate units and prorate the original PO value (§5.1). |
| Q6-A — PO invoices | Allow successive invoices capped by accepted receipt balances (§5.1). |
| Q7-B — Movement rounding | Preserve exact valuation inputs in 6.1. Station 6.2 (spec 025) posts differences on each movement (§3.7). |
| Base-unit choice | Use the smallest practical stock unit. |
| Defaults | Independent purchase and sale defaults, with eligible base fallback. |
| Partial packaging | Enforce the configured quantity increment. |
| Barcode | One optional barcode per item-unit mapping. |
| Weighed goods | Use the validated measurement once for billing and physical stock. |
| Purchase cost | Preserve original commercial value when the equivalent base cost requires rounding. |
| History | Previously accepted conversion and price snapshots remain authoritative. |
| Migration | Factor-one backfill with explicit review of ambiguous legacy relationships. |
| Waste | Preserve log-only behaviour and convert its cost. |
| Serialised packaging | Require one eligible serial per physical base item. |

No further owner decision is required for these behaviours.

## Technical Context

| Field | Decision |
|---|---|
| **Language/Version** | TypeScript 5, Node.js 24 CI runtime, PostgreSQL 18, numbered SQL migrations |
| **Primary Dependencies** | Next.js `^16.4.6` App Router, React `19.2.3`, Drizzle ORM `^0.45.4`, Zod `^4.6.7`, NextAuth v5, next-intl, `@ui-sdk/react` and `@ui-sdk/core` `0.1.0-beta.23` |
| **Storage** | Existing PostgreSQL database, two new tenant-owned tables, additive document columns and expanded held-sale JSON |
| **Arithmetic** | Decimal text at boundaries, `bigint` integer coefficients and exact rational intermediates, existing money utilities for currency-specific amounts |
| **Testing** | Jest 30, PGlite `0.5.16`, React Testing Library, Playwright, local disposable PostgreSQL for genuine concurrency races |
| **Target Platform** | Existing multi-tenant web application, online POS and supported offline POS reconciliation |
| **Project Type** | Single Next.js application with API routes, shared domain libraries, PostgreSQL and existing realtime infrastructure |
| **Performance Goals** | Indexed exact barcode lookup, at most three catalogue reads per resolution pass for 1–500 lines, a 120-second migration rehearsal budget (section 9.3), deterministic lock acquisition, no per-line catalogue query loop, no additional stock ledger |
| **Constraints** | Tenant isolation, exact three-decimal physical inventory, currency-specific minor units, immutable accepted snapshots, existing reservation and posting timing, coordinated restaurant integration |
| **Scale/Scope** | All existing tenants and items, eight user stories, 112 functional requirements, seven primary commercial line tables, held sales, recipe ingredients, waste records and their downstream consumers |

No new decimal dependency, external conversion service or independent inventory service is required.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Design compliance | Required implementation evidence |
|---|---|---|
| I. Tenant Isolation | PASS | Forced RLS, composite tenant and item references, explicit tenant predicates, actor-scope validation and two-tenant PGlite tests. |
| II. Money Correctness | PASS | Exact minor-unit calculations, half-up per-line rounding, server totals, historical refund allocation, existing tender and accounting controls. |
| III. Test-Backed Delivery | PASS | Unit tests, real PGlite persistence tests, dedicated PostgreSQL race tests and the four constitutional gates. |
| IV. Migration Discipline | PASS | One PM-numbered additive migration, newer journal timestamp, idempotent backfill, transaction compatibility and reconciliation evidence. |
| V. Arabic-First, Responsive UI | PASS | Arabic and English translations, ui-sdk controls, eight viewport-direction combinations, accessible interactions and contained tables. |
| VI. Production and Secret Safety | PASS | No production operations required for planning or implementation testing. Existing deployment authority remains unchanged. |
| VII. Spec-Driven Delivery | PASS (design) | Clarifications incorporated, mandatory plan critique, independent implementation and testing, heavy review and PM-controlled integration. |

**Pre-research result**: Owner decisions and accepted defaults are recorded in the specification.

**Post-design result**: The design covers principles I–VII. Verify disposition of the independent critique in T001. Runtime evidence remains outstanding.

## Project Structure

### Documentation (this feature)

```text
specs/018-units-of-measure/
├── spec.md
├── plan.md
├── tasks.md
└── analysis.md
```

This plan includes research, the data model, contracts and quickstart inline. The final cross-artifact findings are in [analysis.md](./analysis.md).

### Source Code (repository root)

```text
drizzle/
├── NNNN_units_of_measure.sql
└── meta/
    ├── NNNN_snapshot.json
    └── _journal.json

src/
├── app/
│   ├── api/
│   │   ├── units-of-measure/
│   │   ├── items/
│   │   ├── supplier-quotations/
│   │   ├── purchase-orders/
│   │   ├── purchase-receipts/
│   │   ├── purchases/
│   │   ├── sales/
│   │   ├── held-sales/
│   │   ├── layaways/
│   │   ├── sales-orders/
│   │   ├── recipes/
│   │   ├── restaurant-orders/
│   │   ├── waste-log/
│   │   ├── pos/
│   │   └── reports/
│   ├── (dashboard)/
│   └── c/[slug]/
├── components/
│   ├── uom/
│   ├── modals/
│   ├── pos/
│   ├── print/
│   └── ui/
└── lib/
    ├── uom/
    ├── db/
    ├── validation/
    ├── inventory/
    ├── purchases/
    ├── sales/
    ├── pos/
    ├── recipes/
    └── reports/

messages/
├── ar/
└── en/

e2e/tests/critical/
```

**Structure Decision**: Keep the existing application and domain boundaries. Place shared conversion, snapshot validation and database-resolution logic in `src/lib/uom/`. Existing workflows retain responsibility for document states, authorisation, stock posting, accounting and realtime notifications.

---

# Phase 0 — Research

## 0.1 Existing implementation findings

| Area | Finding | Design consequence |
|---|---|---|
| Item catalogue | `items.unit` is nullable `varchar(50)` with a `pcs` default. | Retain the compatibility label and introduce structured mappings. |
| Physical inventory | Stock, reservations and movements use `numeric(12,3)`. | Preserve physical precision and range. |
| Recipe inputs | Ingredient and waste quantities use `numeric(12,4)`. | Preserve four-decimal input and exact conversion intermediates. |
| Existing quantity utilities | `src/lib/utils/quantity-values.ts` parses integer thousandths using JavaScript numbers. | Preserve existing callers. Add a `bigint` conversion module for higher-precision products. |
| Money | Existing utilities expose `toMinor`, `fromMinor`, `mulMoney`, `mulDivMoney`, `allocate` and `toDbAmount`. | Reuse established currency behaviour and add exact-ratio integration where required. |
| Purchase receiving | The existing route uses entered quantities directly, assumes all quantities are accepted and validates repeated entries against previously read quantities. | Aggregate requests by original PO line and distinguish received, accepted and rejected quantities. |
| Purchase invoicing | The PO invoice path can increment received quantities separately from receiving. | Separate new receiving from invoicing previously accepted quantities. |
| Purchase cancellation | Receipt cancellation currently infers stock posting from warehouse presence. | Persist explicit posting evidence for new received quantities. |
| Costing | Purchase posting and reversal contain floating-point weighted-average calculations. | Replace affected calculations with exact value/base-quantity ratios. |
| Sales | Checkout preflight, final stock deduction, serial validation and COGS depend on commercial quantity. | Supply separate commercial and physical representations through the sales adapter. |
| Return allocation | Existing customer returns support exact original-sale-line identifiers and historical fallback matching. | Require source identifiers for new returns and retain compatible legacy interpretation. |
| Holds | Multiple readers independently aggregate JSON cart quantities. | Introduce one validated base-quantity reader. |
| Layaways | Existing layaway headers have no warehouse or branch. Completion resolves the stock location. | Preserve current lifecycle timing and calculate physical demand when the location is known. |
| Sales orders | Fulfilment uses commercial quantities. Invoice reversal can group by item. | Add exact original order-line lineage and cumulative physical fulfilment. |
| Restaurant | Ordinary settlement and final split settlement share `deductOrderRecipes`. Existing deduction directly multiplies ingredient quantity by ordered portions. | Extract a shared exact consumption planner and acquire ingredient stock locks before settlement writes. |
| Offline | Existing offline pricing uses signed captured price evidence and reconciliation re-enters sales processing. | Extend trusted evidence with conversion identity and preserve existing version compatibility. |
| Reporting | Several report queries aggregate `sale_items.quantity` or multiply it by base cost. | Aggregate physical quantities by compatible base identity and compute historical margins from signed §1.6 line costs, preserving commercial display. |
| Database lifecycle | Existing migrations, grants, schema-catalogue tests, storage registration and tenant deletion have explicit conventions. | Include all associated integration points in the migration phase. |

## 0.2 Research decisions

### D1 — Item-specific conversion

**Decision**: Store conversion factors on `item_units`.

**Rationale**: A carton represents 24 pieces for one item and 12 for another. Each mapping resolves directly to the base unit.

**Alternatives considered**: Global conversion factors, conversion graphs and separate inventory items for packaging. These introduce incorrect shared assumptions or duplicate physical balances.

### D2 — Decimal representation

**Decision**: Store factors as `numeric(20,9)` and increments as `numeric(12,4)`.

Supported examples include `24`, `0.5`, `0.001` and `0.000000001`.

The maximum supported factor is `99999999999.999999999`.

A positive factor requiring a non-zero tenth fractional digit is rejected with `UOM_FACTOR_NOT_REPRESENTABLE`. Repeating rational factors without a terminating representation at this scale are unsupported.

**Rationale**: The proposed precision covers all specified conversions and permits deterministic validation before PostgreSQL storage.

**Alternatives considered**: Floating point, unrestricted user-defined rational factors and silent factor rounding.

### D3 — Physical precision

**Decision**: Retain `numeric(12,3)` for posted physical quantities, balances, reservations and cumulative physical counters.

Preserve exact intermediate consumption quantities using `numeric(32,13)` where the persisted value is the product of a four-decimal quantity and a nine-decimal factor.

Use rational arithmetic for subsequent yield and waste calculations.

**Rationale**: Q3 explicitly requires exact intermediate arithmetic and a three-decimal final inventory boundary.

### D4 — Historical snapshots

**Decision**: Persist the accepted mapping identity, unit codes, conversion factor, mapping version, increment and converted quantity alongside existing commercial fields.

**Rationale**: A mapping may change from 24 to 20 or become inactive. Accepted transactions must remain reversible and printable.

**Alternatives considered**: Resolving current configuration during historical reads, or freezing all catalogue changes while documents remain open.

### D5 — Barcode uniqueness

**Decision**: Preserve the current item barcode and PLU fields. Add a nullable mapping barcode and enforce one tenant-wide assignment namespace through shared transactional validation, deterministic advisory locking and database enforcement.

**Rationale**: Independent unique indexes on separate tables cannot prevent cross-table collisions.

**Alternatives considered**: Moving all existing identifiers into a replacement barcode registry. This adds migration complexity and changes legacy lookup behaviour unnecessarily.

### D6 — Base identity

**Decision**: The active factor-one `item_units` row is the structured base definition.

`items.unit` remains its compatibility label. A database constraint trigger verifies exactly one active base at transaction completion.

**Rationale**: A partial unique index alone prevents multiple active bases but permits an item with no base.

### D7 — Whole physical units

**Decision**: Add an explicit item-level `requires_whole_quantity` boolean. Serial tracking always implies whole physical quantities.

Existing non-serial items retain their previous fractional capability unless explicitly configured otherwise. The editor exposes the rule when configuring the base unit.

**Rationale**: A selected-unit increment cannot independently express the physical indivisibility of the underlying item. Inferring this restriction from a legacy text label would change existing behaviour.

### D8 — Sales ownership

**Decision**: Provide adapter functions in `src/lib/uom/sale.ts`. The restaurant lead integrates the agreed calls into `src/app/api/sales/route.ts`.

**Rationale**: The route is shared with active restaurant work and already coordinates checkout, returns, split settlement, loyalty and accounting.

### D9 — Migration number

**Decision**: Use `NNNN_units_of_measure.sql` throughout planning. The PM reserves the contiguous number and journal timestamp immediately before integration.

The inspected journal currently ends at `0181_restaurant_drive_through`. This does not reserve the next number.

### Research conclusion

Both clarification sessions are binding. Q4–Q6 govern the 6.1 workflows. Q7-B defines the handoff to spec 025.

---

# Phase 1 — Design and Contracts

## 1. Data model

### 1.1 New table — `units_of_measure`

Reusable tenant-owned unit vocabulary.

| Column | PostgreSQL type | Constraints/default |
|---|---|---|
| `id` | `uuid` | Primary key, `gen_random_uuid()` |
| `tenant_id` | `uuid` | NOT NULL, references `tenants(id)` |
| `code` | `varchar(50)` | NOT NULL, non-blank |
| `name_en` | `varchar(100)` | NOT NULL, non-blank |
| `name_ar` | `varchar(100)` | NOT NULL, non-blank |
| `is_active` | `boolean` | NOT NULL, default `true` |
| `created_at` | `timestamptz` | NOT NULL, default `now()` |
| `updated_at` | `timestamptz` | NOT NULL, default `now()` |

**Keys and indexes**

- Primary key `(id)`.
- Unique `(tenant_id, id)`.
- Unique expression index `(tenant_id, lower(btrim(code)))`.
- Index `(tenant_id, is_active, code)`.

Use consistent whitespace and case normalisation in application and database validation.

Codes remain stable after being referenced. Display names can change without modifying historical document codes.

A unit used by a live base mapping cannot be deactivated while that mapping remains the active base.

### 1.2 New table — `item_units`

One direct conversion relationship between an item and a unit.

| Column | PostgreSQL type | Constraints/default |
|---|---|---|
| `id` | `uuid` | Primary key, `gen_random_uuid()` |
| `tenant_id` | `uuid` | NOT NULL, references `tenants(id)` |
| `item_id` | `uuid` | NOT NULL |
| `unit_id` | `uuid` | NOT NULL |
| `conversion_factor` | `numeric(20,9)` | NOT NULL, finite, positive |
| `quantity_increment` | `numeric(12,4)` | NOT NULL, finite, positive |
| `is_base` | `boolean` | NOT NULL, default `false` |
| `allow_purchase` | `boolean` | NOT NULL |
| `allow_sale` | `boolean` | NOT NULL |
| `allow_consumption` | `boolean` | NOT NULL |
| `is_default_purchase` | `boolean` | NOT NULL, default `false` |
| `is_default_sale` | `boolean` | NOT NULL, default `false` |
| `selling_price` | `numeric(14,3)` | Nullable, finite, non-negative |
| `barcode` | `varchar(100)` | Nullable, non-blank when present |
| `is_active` | `boolean` | NOT NULL, default `true` |
| `version` | `integer` | NOT NULL, default `1`, positive |
| `created_at` | `timestamptz` | NOT NULL, default `now()` |
| `updated_at` | `timestamptz` | NOT NULL, default `now()` |

**Composite foreign keys**

| Child columns | Parent columns |
|---|---|
| `(tenant_id, item_id)` | `items(tenant_id, id)` |
| `(tenant_id, unit_id)` | `units_of_measure(tenant_id, id)` |

**Keys and indexes**

- Unique `(tenant_id, id)`.
- Unique `(tenant_id, item_id, id)`.
- Unique `(tenant_id, item_id, unit_id)`.
- Unique `(tenant_id, item_id)` where `is_base AND is_active`.
- Unique `(tenant_id, item_id)` where `is_default_purchase AND is_active`.
- Unique `(tenant_id, item_id)` where `is_default_sale AND is_active`.
- Unique `(tenant_id, barcode)` where `barcode IS NOT NULL`.
- Index `(tenant_id, unit_id)`.
- Index `(tenant_id, item_id, is_active)`.

**Checks**

- A base mapping must be active and have factor `1`.
- A purchase default must be active and permitted for purchase.
- A sale default must be active and permitted for sale.
- Base selling price continues to come from `items.selling_price`.
- A newly assigned barcode requires an active mapping and active vocabulary unit.
- A mapping cannot point to another mapping.
- Mapping identity and item ownership are immutable.
- Every accepted configuration change increments `version`.

Reject non-finite numeric values explicitly. PostgreSQL numeric typemods may round excess scale during assignment. Validate unrounded request text before writing.

For each enabled entry context, require the increment to fit the destination scale and range exactly before casting. At scale three require the scale-four coefficient to be divisible by ten. Accept `0.0010`, reject `0.0001` with `400 UOM_INCREMENT_INVALID`. Consumption-only recipe and waste entries allow `0.0001`. Check newly enabled contexts on updates too. Restaurant portions remain integers. Validate each actual quantity against its column, step and physical rules independently.

### 1.3 Exactly one active base

Use two complementary mechanisms.

1. The partial unique index prevents a second active base.
2. A deferred constraint trigger verifies that every surviving affected item has exactly one active factor-one mapping linked to an active unit.

Apply the deferred check to relevant item creation, mapping insert/update/delete and vocabulary deactivation paths.

An authorised base replacement for an unused item occurs in one transaction.

1. Acquire section 6 locks for the complete old and proposed configurations, including barcode keys and existing stock.
2. Recheck stock, reservations, movements, history and open references. Require all mapping IDs and expected versions.
3. Require explicit removal or full redefinition of every retained alternative, including the demoted base. Re-enter factors relative to the new base, increments, contexts, defaults, barcode assignments, base cost and selling price, and explicit overrides or clears. Never infer a ratio from the old configuration.
4. Reject any incomplete replacement with `400 UOM_DEFINITION_INVALID`. Validate the complete result before clearing old defaults, retiring removed mappings and promoting the new active factor-one base.
5. Update the compatibility label, bump all affected versions and audit the change. Roll back every change if any check fails.

Refuse replacement with `409 UOM_BASE_LOCKED` when protected history exists.

The constraint must allow authorised deletion of an entire unused item or tenant when the relevant parent no longer exists at commit.

### 1.4 Existing table — `items`

| Column | Treatment |
|---|---|
| `unit` | Keep `varchar(50)` compatibility label. Preserve non-empty historical text. |
| `requires_whole_quantity` | Add `boolean NOT NULL DEFAULT false`. |
| `cost_price` | Continue representing the base-unit cost. |
| `selling_price` | Continue representing the base-unit catalogue price. |
| `barcode` | Resolve to the base mapping. |
| `plu_code` | Resolve to the base mapping under existing supermarket rules. |
| `is_weighable` | Remains authoritative for scale pricing. |
| `track_stock` | Remains authoritative for physical posting. |
| `track_serial_numbers` | Requires whole physical quantities and eligible physical serials. |

Reuse the existing unique tenant-item parent key.

Register a transaction-safe base creation path for item API creation, imports, onboarding, setup data and existing direct insert callers. An invoker-rights item insert trigger provides compatibility coverage for insert paths that do not explicitly construct a mapping.

The invoker trigger resolves the tenant vocabulary and inserts a factor-one mapping from the prelocked creation plan in section 6.3. Treat the first tracked insert inside any trigger as position 12 even if it precedes the outer item storage trigger. Apply explicit configuration in the same transaction.

An omitted `unit` on an item update preserves the existing base identity.

### 1.5 Commercial document snapshots

Extend the following existing tables.

- `supplier_quotation_items`
- `purchase_order_items`
- `purchase_receipt_items`
- `purchase_items`
- `sale_items`
- `layaway_items`
- `sales_order_items`

Common snapshot fields for item-linked lines:

| Column | Type | Meaning |
|---|---|---|
| `item_unit_id` | `uuid` | Selected mapping |
| `unit_code` | `varchar(50)` | Accepted commercial unit code |
| `base_unit_code` | `varchar(50)` | Accepted stock unit code |
| `conversion_factor` | `numeric(20,9)` | Accepted direct factor |
| `quantity_increment` | `numeric(12,4)` | Accepted entry increment |
| `unit_version` | `integer` | Accepted mapping version |
| `base_quantity` | `numeric(12,3)` | Accepted physical quantity for that commercial line |

Use the specialised received/accepted/rejected quantities below in place of a redundant generic quantity on receipt lines.

Every item-linked mapping reference is composite.

```text
(tenant_id, item_id, item_unit_id)
    REFERENCES item_units(tenant_id, item_id, id)
```

Rules:

- Existing `quantity`, `unit_price`, discounts, tax and total retain their commercial meaning.
- Commercial entry precision continues to respect the existing document quantity column.
- A line requiring an independently returnable, reservable, receivable or serial-allocatable physical quantity must have an exactly representable base quantity.
- Compatible consumption intermediates are aggregated separately before the physical posting boundary.
- A structured snapshot is complete or absent. Partial snapshots are invalid.
- An explicit mapping requires a non-null item.
- Historical legacy rows may retain null snapshots.
- Permitted non-catalogue lines retain their current behaviour.
- New eligible item-linked writes must persist a complete snapshot, including factor-one legacy-client submissions.
- Accepted snapshots are immutable. Document progress counters remain mutable through their existing lifecycle.
- Direct database validation and application validation must agree on factor, sign, measurement and quantity consistency.

For sale-priced lines with a derived rate, persist `pricing_base_amount numeric(14,3)` (the accepted base rate in currency units) alongside the exact factor. A non-null basis denotes a derived rate, including a zero basis. Explicit prices retain their authorised amount and a null basis. Preserve this distinction in holds, order conversions, measured lines, trusted offline evidence and prints. Store the rounded line charge separately. Never reconstruct it from a scale-three unit price projection.

Where existing posting conventions use negative quantities, preserve the sign in the snapshot and use absolute values for physical eligibility comparisons.

### 1.6 Document-specific extensions

| Table | Additional columns | Purpose |
|---|---|---|
| `purchase_order_items` | `received_base_quantity numeric(12,3)` | Cumulative physical quantity received. |
| `purchase_receipt_items` | `base_quantity_received`, `base_quantity_accepted`, `base_quantity_rejected` as `numeric(12,3)` | Independent physical receipt quantities. |
| `purchase_receipt_items` | `unit_price numeric(14,3)`, `received_value numeric(16,3)`, `accepted_value numeric(16,3)`, `stock_posted boolean` | Receipt price projection, allocated received and accepted amounts and posting evidence. |
| `purchase_order_items` | `ordered_components jsonb` | Accepted PO terms per line, including invoice-level shares where applicable. |
| `purchase_receipt_items` | `received_components jsonb`, `accepted_components jsonb` | Immutable received and accepted component allocations under §5.1. |
| `purchase_items` | `allocated_components jsonb` | Exact billed or credited shares linked to one source. |
| `purchases` | `po_command_id uuid`, `po_command_actor_id uuid`, `po_command_hash text`, `po_command_result jsonb` | Immutable successful PO command identity, fingerprint and replay result. |
| `purchase_items` | `original_purchase_item_id uuid` | Exact supplier-return source. |
| `purchase_items` | `purchase_order_item_id uuid`, `purchase_receipt_item_id uuid` | Invoice and receipt lineage where applicable. |
| `purchase_items` | `stock_posted boolean` | Distinguish direct posting from receipt-backed invoicing. |
| `sale_items` | Reuse `original_sale_item_id` | Exact customer-return source. |
| `sale_items` | `line_cogs numeric(16,3)`, `returned_cogs numeric(16,3)` | Nonnegative original COGS on issue or actual allocated cost on a return. |
| `sale_items` | `sales_order_item_id uuid` | Exact fulfilment and reversal source. |
| `sale_items` | `measured_quantity numeric(12,4)`, `measurement_unit_code varchar(50)` | Historical measurement when commercial quantity is one. |
| `sales_order_items` | `fulfilled_base_quantity numeric(12,3)` | Cumulative physical fulfilment. |
| `item_cost_history` | `purchase_item_id uuid`, `purchase_receipt_item_id uuid`, `commercial_value numeric(16,3)` | Trace the equivalent cost change to an exact historical commercial line. |

New historical posting-evidence fields remain nullable for genuinely unverified legacy documents. For new eligible writes, populate them explicitly.

**Historical cost.** At issue freeze each eligible line’s currency amount, including zero, from its locked physical demand and applicable valuation. Apply this to checkout, order, layaway, compatible work-order and both restaurant invoice paths. Keep existing non-inventory and WIP treatment. For splits require equality with the saved physical cost share. Persist exactly one applicable cost field, immutable with the accepted snapshot. On a return link the original line and allocate its cost under §3.8. Recompute remaining cost from active `returned_cogs` under the original lock. Cancelling a return undoes that actual allocation. Void only the eligible unreversed share. Both GL and historical margins use these values with the transaction sign, never a later `items.costPrice`. Keep legacy split evidence and established legacy behaviour where no snapshot ever existed. Do not backfill a guessed cost or treat null as a measured zero. Reject incomplete structured evidence with `400 UOM_SNAPSHOT_INVALID`.

For a PO invoice covering several accepted receipt lines, retain separate source-linked invoice lines where required to preserve lineage. For partial receipts retain the source receipt quantity and unit by reference and store only the billed quantity on each invoice line and the PO terms through its source key. Use the allocated amount for totals. Index active allocations by tenant and receipt line. Anchor replay on the purchase itself, independent of the seven-day `idempotency_keys` cache. Check access before replay. Acquire the request guard before shared locks and defer any tracked inserts to step 12. Require a UUID key for v1 PO invoicing. Legacy unkeyed conversions retain duplicate protection by consuming only the entire unbilled balance of identified accepted sources. For an ambiguous legacy PO, refuse with `400 UOM_SNAPSHOT_INVALID` rather than infer a new billing entitlement.

Create a partial unique index on `purchases(tenant_id, purchase_order_id, po_command_id)` for non-null commands, including cancelled rows. Require the whole command tuple and a PO for keyed invoices. Tenant-bind the actor to `users(tenant_id,id)` and validate PO ownership through the scoped header and line chain. Store the original response (including any receipt ID), status and membership identity in the result in the same transaction. Keep these fields null for legacy and unrelated documents. Reject client writes to this evidence.

**Additional parent keys and references**

Reuse existing matching unique keys. Add missing composite unique parent keys before introducing foreign keys.

| Child | Composite reference |
|---|---|
| `purchase_receipt_items` | `(tenant_id, purchase_order_item_id)` references `purchase_order_items(tenant_id, id)` |
| `purchase_items` | `(tenant_id, original_purchase_item_id)` references `purchase_items(tenant_id, id)` |
| `purchase_items` | `(tenant_id, purchase_order_item_id)` references `purchase_order_items(tenant_id, id)` |
| `purchase_items` | `(tenant_id, purchase_receipt_item_id)` references `purchase_receipt_items(tenant_id, id)` |
| `sale_items` | Existing `(tenant_id, original_sale_item_id)` references `sale_items(tenant_id, id)` |
| `sale_items` | `(tenant_id, sales_order_item_id)` references `sales_order_items(tenant_id, id)` |
| `item_cost_history` | `(tenant_id, purchase_item_id)` references `purchase_items(tenant_id, id)` |
| `item_cost_history` | `(tenant_id, purchase_receipt_item_id)` references `purchase_receipt_items(tenant_id, id)` |

Use item-bound composite keys where a source and target both carry a catalogue item. Require matching parent document, item and tenant during transactional resolution even when a tenant-only FK exists.

Index every new source reference used for outstanding quantities, returns and cancellation.

### 1.7 Restaurant order integration

Where an existing restaurant order line carries a configured commercial unit before invoicing, extend `restaurant_order_items` with the same mapping and conversion snapshot fields.

- Preserve its current integer commercial portion quantity.
- Preserve existing modifier, kitchen, split and order-state contracts.
- Resolve accepted order snapshots during ordinary settlement and split creation.
- Keep existing exact split numerator/denominator fields.
- Calculate physical split posting allocations from the accepted base quantity.
- Preserve the independent commercial fractions and existing allocation totals.
- Ensure the aggregate physical allocation equals the original accepted physical quantity.
- Preserve existing split restrictions for serial-numbered items and gift cards.

Payment shares do not divide inventory. For separate invoices retain the exact commercial numerator and denominator. In the split request bind `allocatedBaseQuantity` to each order-line and bill pair. Require an explicit positive whole count for each indivisible share (Q4-A). Validate under the order and split locks before any issue. Missing counts give `400 UOM_SNAPSHOT_INVALID`, fractions `400 UOM_QTY_NOT_DIVISIBLE` and a sum different from the parent’s remaining physical quantity `400 UOM_BASE_QTY_MISMATCH`. Preserve exact thousandths for divisible items. Never derive physical shares from rounded commercial `postingQuantity`.

Persist the agreed counts in `restaurant_bill_part_lines.allocated_base_quantity numeric(12,3)` (nullable for legacy lines) and copy them into `sale_items.base_quantity` with immutable ancestry. Check the parent sum and distinct bill identities instead of multiplying a commercial fraction by the factor. Issue each share once. For two 3.000 KWD bills owning two and three pieces, stock moves by five and B’s one-piece return refunds 1.000 KWD. Use §3.8 on the owning bill’s amount and allocated count for both preview and posting. Reject a sibling line with `400 RETURN_LINE_NOT_IN_SALE` and excess with `400 RETURN_ITEM_OVER_QUANTITY`. An eligible void releases only that bill’s saved allocation. Lock and consume it once on reissue, retiring the old entitlement. Keep ingredient deduction under the existing settlement guard.

In `restaurant-bill-split-apply.ts` value the accepted physical parent once under lock, replacing the commercial multiplication at line 63. In `restaurant-bill-split.ts` retain commercial weights for price, discount and tax only. Replace the cost distribution at line 137 with cumulative half-up by allocated base in stable part order, taking the last remainder. Store each `allocatedCost` on its part line and copy to `restaurantAllocatedCost` and `line_cogs` at issue. Two and three pieces of a 1.250 KWD cost own 0.500 and 0.750 KWD. Returning one from B reverses 0.250. Carry the saved cost through void and replacement. Re-split only unissued residual cost and base. Include both in the digest.

Include the physical counts in split persistence, allocation digest, preview, readback and retry comparisons. On void copy the released counts into new replacement part lines with fresh line IDs under the existing deterministic replacement identity. Keep the voided rows for history and exclude them from live totals. This preserves the `split_original_line` uniqueness constraint. Re-splitting unpaid parts redistributes only their remaining whole pieces. For structured split returns derive the exact commercial return fraction from the original fraction times returned pieces divided by allocated pieces. Keep the legacy share path unchanged.

The current `split_invoice_guard()` compares serial counts with `abs(NEW.quantity)`. Update its affected serial check in the new migration to use the applicable physical count for structured lines, preserving its existing ancestry, payment, refund and immutability checks.

For `split-terminal.ts` protection and approval and the checkout caller in `sales/route.ts`, pass the immutable physical parent and part counts through `split-issuance.ts`. In `partReservationIssue` and `reserveSerialShare` replace every structured use of commercial source quantity for stock, availability, bounds and slicing. On first issue cover the entire outstanding physical parent. Thereafter validate the outstanding owned serial set against the remaining physical count and release only this part’s share. Exclude eligible own reservations once. Validate location, tenant, item, distinct IDs and eligibility again under §6 locks. Preserve existing split errors, approval transitions and retry protection. Never infer device count from commercial posting ticks.

Coordinate this change with the restaurant lead. Do not edit `0175_restaurant_bill_split.sql`.

### 1.8 Held-sale JSON

Extend each eligible `held_sales.cart_items` entry.

```json
{
  "itemId": "<item-uuid>",
  "itemUnitId": "<mapping-uuid>",
  "unitCode": "carton",
  "baseUnitCode": "pcs",
  "unitVersion": 1,
  "conversionFactor": "24.000000000",
  "quantityIncrement": "1.0000",
  "quantity": "1.000",
  "baseQuantity": "24.000",
  "unitPrice": "7.800"
}
```

Include validated measurement details when applicable.

The server constructs accepted snapshots from scoped catalogue data. The client cannot establish historical authority by submitting this object.

Resume from the locked stored hold and its revision. Validate item identity, completeness and internal arithmetic. A configuration change after acceptance does not alter the stored entitlement.

All reservation readers use the same parser.

An old hold containing no conversion metadata retains factor-one semantics. A partially structured hold returns `UOM_SNAPSHOT_INVALID`.

### 1.9 Recipes and waste

Extend `recipe_ingredients` and `waste_log`.

| Column | Type | Purpose |
|---|---|---|
| `item_unit_id` | `uuid` | Structured consumption mapping |
| `conversion_factor` | `numeric(20,9)` | Accepted factor |
| `base_quantity` | `numeric(32,13)` | Exact quantity before yield and waste adjustments |
| `base_unit_code` | `varchar(50)` | Historical base identity |
| `unit_version` | `integer` | Accepted mapping version |
| `quantity_increment` | `numeric(12,4)` | Accepted input validation step |

Preserve existing `quantity numeric(12,4)` and `unit` text.

Composite references:

```text
recipe_ingredients
(tenant_id, ingredient_item_id, item_unit_id)
    REFERENCES item_units(tenant_id, item_id, id)

waste_log
(tenant_id, item_id, item_unit_id)
    REFERENCES item_units(tenant_id, item_id, id)
```

A recipe ingredient of `2.5000 g` with factor `0.001` persists the exact `0.0025000000000 kg` equivalent.

The final physical posting remains subject to `numeric(12,3)`.

An unresolved historical relationship remains readable. A new consumption operation relying on that unresolved relationship returns `UOM_INCOMPATIBLE_UNIT`.

### 1.10 Inventory and costing records

| Existing record | Required meaning |
|---|---|
| `warehouse_stock.current_stock` | Physical base quantity |
| `warehouse_stock.reserved_stock` | Persistent physical reservations |
| `warehouse_stock.min_stock` | Base-unit reorder threshold |
| `stock_movements.quantity` | Physical base quantity under existing direction conventions |
| `item_supplier_costs.last_cost_price` | Equivalent cost per base unit |
| `item_supplier_costs.total_purchased_qty` | Cumulative purchased base quantity |
| `item_cost_history.purchase_price` | Equivalent incoming base-unit cost |
| `item_cost_history.quantity` | Incoming base quantity |
| `item_cost_history.previous_cost_price` | Previous base-unit valuation |
| `item_cost_history.new_cost_price` | Resulting base-unit valuation |

Reuse existing movement document references and add exact source-line references where a movement cannot otherwise distinguish commercial lines of the same item.

For new movement lineage, use nullable tenant-bound source columns for sale, purchase and receipt lines where applicable. Preserve existing `reference_type`, `reference_id`, branch and warehouse fields.

For `serial_number_movements` retain the serial ID and add nullable `purchase_item_id` and `purchase_receipt_item_id` with tenant-bound FKs to the original posting lines. Require the applicable source for new purchase movements. Validate the serial’s item against the source item and record the source on inverse movements. Preserve unverified legacy references without guessing ownership.

No new inventory ledger or valuation layer is introduced.

### 1.11 Tenant isolation, RLS and grants

Apply this policy pattern to both new tables.

```sql
ALTER TABLE public.units_of_measure ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.units_of_measure FORCE ROW LEVEL SECURITY;

CREATE POLICY units_of_measure_tenant_policy
ON public.units_of_measure
FOR ALL
TO app_user
USING (
  tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
)
WITH CHECK (
  tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
);
```

Apply the equivalent policy to `public.item_units`.

Use the repository's established policy-role convention where the migration replay harness requires equivalent tenant-scoped access for additional existing runtime roles.

**Grants**

| Table | `app_user` |
|---|---|
| `units_of_measure` | `SELECT`, `INSERT`, `UPDATE`, `DELETE` |
| `item_units` | `SELECT`, `INSERT`, `UPDATE`, `DELETE` |

`DELETE` is required for authorised removal of unused definitions and existing item lifecycle operations. Referenced records remain protected by application checks, foreign keys and database constraints.

- Revoke unintended inherited or public table privileges.
- Grant no `TRUNCATE`, `TRIGGER`, `REFERENCES` or schema creation privileges.
- Use invoker-rights functions.
- Do not introduce `SECURITY DEFINER`.
- Never resolve tenant-owned references through an unrestricted privileged lookup.
- For every UOM read, join, subquery, lock, update and delete constrain each tenant alias to the active tenant, including dynamic keys. Stamp inserts. Apply actor, branch and warehouse restrictions through scoped parents before use. Cover PO lines, receipts, invoice and posting checks, supplier balances, cancellation and progress mutations, movement evidence, and item, visible-warehouse subquery, warehouse and stock reads. Replace ID-only conditions even under RLS.
- Limit import, AI and export changes to unit-sensitive projections and their required shared helpers. Record unrelated predicate debt separately without expanding this station.
- New handlers that touch branch-stamped data must be registered in the applicable branch-scope coverage inventory.

---

## 2. Migration and backfill

### 2.1 Migration files

```text
drizzle/NNNN_units_of_measure.sql
drizzle/meta/NNNN_snapshot.json
drizzle/meta/_journal.json
src/lib/db/schema.ts
```

The PM assigns `NNNN` in merge order.

The migration must use existing statement breakpoints and remain compatible with the runner's single encompassing transaction.

Do not add independent `BEGIN` or `COMMIT` statements, concurrent index creation, loose SQL files or edits to applied migrations.

### 2.2 Migration sequence

1. Capture reconciliation baselines and run the legacy link preflight below before any backfill or constraint validation.
2. Create the two new tables and their parent keys.
3. Add indexes, checks and references on the new tables. Register both storage triggers before any rows are inserted.
4. Add nullable snapshot and lineage columns, parent keys and referencing constraints in dependency order. Validate existing links only after preflight succeeds.
5. Add the physical indivisibility setting to `items`.
6. Backfill tenant-local unit vocabulary.
7. Backfill exactly one factor-one mapping for every existing item.
8. Initialise compatible legacy cumulative counters.
9. Resolve only independently provable identity conversions in recipe and waste records.
10. Identify unresolved relationships and ambiguous barcode data.
11. Install base-integrity, barcode-consistency and snapshot-protection checks.
12. Enable and force RLS, apply policies and minimum grants.
13. Reconcile incremental and calculated storage per affected tenant as described below.
14. Run migration reconciliation assertions.
15. Complete the Drizzle snapshot and journal entry.

Ensure the migration's existing privileged migration context can process all tenants. Runtime access remains tenant-scoped.

**Legacy link preflight.** Run the same read-only check in the scoped report and inside the startup transaction before strengthening `purchase_receipt_items.purchase_order_item_id` (currently a single-ID FK at `schema.ts:5233`). For each tenant left join receipt lines to their own receipt and every non-null source to its PO line and PO by tenant and ID. Check receipt PO equals line PO and compare nullable catalogue identities with `IS DISTINCT FROM`. Check each non-null item against its own tenant. Allow genuinely unlinked legacy lines to stay unlinked. Check any populated references being strengthened on replay in the same way. Report counts and local offending IDs by reason, without foreign row details. Fail closed on missing, foreign or inconsistent parents. Raise before validation so the encompassing transaction rolls back. No reassignment, inferred repair or permanently unvalidated FK. Require separately authorised correction and a clean rerun.

**Storage.** Register `units_of_measure` and `item_units` in `src/lib/storage/table-modules.ts` at 250 bytes per row, matching the dynamic recount default in 0098. Attach exactly one AFTER INSERT OR DELETE trigger per table using `track_storage_bytes()` (0165 default 300 bytes including 1.2 index overhead). Preserve grants and tenant-erasure guards. Establish the pre-backfill recount baseline and ensure usage rows exist under migration authority. Compare the incremental delta to 300 times net new rows and compare final usage with `calculate_tenant_storage_bytes` under the existing tenant storage lock. Reconcile prior drift by assigning the recount to `storage_bytes` once, never adding the backfill twice. Preserve file bytes. Verify insert/delete deltas, rollback and a zero-delta repeat against two tenants.

### 2.3 Factor-one item backfill

For each item:

- Preserve every non-empty historical `items.unit` label.
- Assign `pcs` only when the current label is null, empty or whitespace-only.
- Resolve a tenant-local vocabulary code using the same normalisation as the unique index.
- Preserve Arabic and custom historical text.
- Use known bilingual labels where available.
- For an unknown historical code, retain the original text as the initial display value and expose it for catalogue review.
- Create a single active base mapping with factor `1`.
- Enable compatible purchase, sale and consumption contexts.
- Preserve the historical three-decimal entry capability using a default increment of `0.0010` for ordinary legacy items.
- Use `1.0000` for serial-controlled physical items.
- Keep existing eligible application-level transaction restrictions.

No carton size, density, packaging quantity or measurement relationship is inferred from text.

Ten units with the legacy Arabic box label at `3.000 KWD` each retain a value of `30.000 KWD`.

### 2.4 Historical document compatibility

Do not rewrite posted commercial amounts or historical movement quantities.

- Existing commercial lines without structured metadata resolve as historical factor-one lines.
- Legacy PO `received_quantity` establishes its equivalent received base quantity only for a legacy line. Never overwrite a structured base counter from a null or projected PO quantity. Deduct provable historical billed allocations before issuing another invoice. Refuse ambiguous source history with `400 UOM_SNAPSHOT_INVALID`.
- Legacy SO `fulfilled_quantity` establishes its equivalent fulfilled base quantity.
- Legacy holds retain their original JSON and factor-one semantics.
- Existing open layaways remain completable.
- Historical weighed, split and return records retain their established representations.
- Historical posting evidence is populated only when the existing movement references prove it.
- Existing conversion-aware records remain untouched during a repeated backfill.

Where a legacy return cannot be allocated unambiguously to a specific original line, retain the historical record and refuse an unsafe new allocation pending review.

### 2.5 Ambiguous consumption relationships

An existing recipe or waste label may be linked automatically only when it demonstrably represents its item's existing base identity.

Examples:

| Item base | Historical label | Result |
|---|---|---|
| `kg` | `kg` | Factor-one mapping is valid. |
| `kg` | `g` | Unresolved until explicitly configured. |
| `kg` | `litre` | Unresolved. No density inference. |
| Arabic box label | Same Arabic box label | Factor-one mapping is valid. |

Preserve historical waste cost and entered quantity.

### 2.6 Idempotency

Use deterministic tenant-local matching, conflict-safe inserts and guarded updates.

The backfill must:

- Return the existing unit and mapping identifiers on repeat execution.
- Avoid overwriting configured alternative mappings.
- Avoid reactivating intentionally deactivated mappings.
- Avoid replacing a legitimate base mapping.
- Avoid resetting customised increments, defaults, prices or barcodes.
- Create zero additional inventory movements.

Test the data-backfill section twice against the same migrated fixture.

### 2.7 Reconciliation report

Provide a reusable read-only reconciliation query module and a local test/report runner.

| Measure | Required result |
|---|---|
| Item count | Unchanged per tenant |
| Items with exactly one active base | Equal to existing item count |
| Missing base mappings | 0 |
| Duplicate base mappings | 0 |
| Invalid base factors | 0 |
| Changed non-empty item labels | 0 |
| Current stock difference | `0.000` per item/location |
| Reserved stock difference | `0.000` per item/location |
| Minimum stock difference | `0.000` per item/location |
| Historical movement differences | `0.000` per movement |
| Additional inventory movements | 0 |
| Item cost and selling-price differences | Zero minor units |
| Historical invoice differences | Zero minor units per document |
| Supplier obligation differences | Zero minor units |
| Customer balance differences | Zero minor units |
| Unresolved ingredient and waste relationships | Explicit tenant-scoped record list |
| Ambiguous legacy barcode and PLU assignments | Explicit tenant-scoped record list |
| Additional mappings on repeat backfill | 0 |
| Inconsistent populated source links | 0 before validation, otherwise abort and report |
| Storage increase from new rows | 300 bytes per row, final usage equals full recount and repeat delta is zero |

Reconcile quantities by row identity and location, with totals as supplementary evidence. Aggregate totals alone could conceal compensating errors.

The implementation PR must contain a **Data change** section describing the factor-one backfill, blank-label fallback and scope of any historical metadata initialisation.

No production cleanup, purge, relabelling or manual remapping is authorised.

---

## 3. Exact-decimal conversion design

### 3.1 Shared modules

Create:

```text
src/lib/uom/decimal.ts
src/lib/uom/quantity.ts
src/lib/uom/money.ts
src/lib/uom/types.ts
src/lib/uom/errors.ts
src/lib/uom/snapshot.ts
src/lib/uom/resolve.ts
src/lib/uom/locks.ts
src/lib/uom/availability.ts
```

Keep pure arithmetic separate from database access.

### 3.2 Representations

| Value | Internal representation |
|---|---|
| Unit factor | Integer coefficient at scale 9 using `bigint` |
| Quantity increment | Integer coefficient at scale 4 using `bigint` |
| Commercial quantity | Exact decimal text parsed into an integer coefficient |
| Ingredient quantity | Integer coefficient at scale 4 |
| Intermediate product | Exact coefficient at combined scale |
| Yield/waste calculation | Reduced rational with `bigint` numerator and positive denominator |
| Posted physical quantity | Signed integer thousandths using `bigint` |
| Money | Existing currency-specific `bigint` minor units |
| API and database values | Canonical decimal strings |

Existing legacy numeric inputs are accepted through the compatibility parser where permitted, using their validated decimal representation. New unit-aware payloads use decimal strings throughout.

No `parseFloat`, `Number`, `Math.round`, `toFixed` or floating-point multiplication may determine a persisted converted quantity, price, cost, refund or monetary total.

### 3.3 Proposed helper contracts

```ts
type ExactRatio = Readonly<{
  numerator: bigint
  denominator: bigint
}>

type BaseQuantity = Readonly<{
  mills: bigint
}>

type ConversionContext =
  | 'purchase'
  | 'sale'
  | 'consumption'
  | 'customer-return'
  | 'supplier-return'
```

| Function | Responsibility |
|---|---|
| `parseExactDecimal` | Parse bounded decimal text and preserve its exact value. |
| `parseConversionFactor` | Enforce positive `numeric(20,9)` range and exact representability. |
| `parseQuantityIncrement` | Enforce positive `numeric(12,4)` range. |
| `assertQuantityIncrement` | Check exact divisibility by the selected increment. |
| `convertToBaseExact` | Multiply the entered quantity by the direct conversion factor. |
| `sumExactQuantities` | Aggregate compatible exact values without intermediate rounding. |
| `requireInventoryQuantity` | Validate divisibility, three-decimal precision and storage range. |
| `assertResultingBalance` | Validate resulting stock, reservation or cumulative quantity. |
| `formatBaseQuantity` | Produce canonical three-decimal text. |
| `resolveUnitPrice` | Apply explicit price or exact proportional fallback. |
| `moneyFromRatio` | Convert a rational monetary amount to minor units once, half-up. |
| `calculateBaseCost` | Derive equivalent base cost from original eligible value. |
| `calculateWeightedCost` | Calculate weighted-average cost using original value. |
| `allocateReturnEntitlement` | Allocate historical eligible minor units using physical quantities. |

Bound input lengths before constructing large integers or powers of ten.

### 3.4 Conversion algorithm

For entered quantity `Q` and direct factor `F`:

```text
exactBase = Q × F
```

For ordinary independently posted quantities:

```text
scaledNumerator = exactBase.numerator × 1000

representable =
    scaledNumerator % exactBase.denominator == 0

baseMills =
    scaledNumerator / exactBase.denominator
```

Validate:

```text
abs(baseMills) <= 999999999999
```

For whole physical items:

```text
abs(baseMills) % 1000 == 0
```

Calculate resulting stock and reservation values using the same exact representation. Reject overflow before committing the transaction.

Validation order must distinguish invalid inputs, increment violations, physical indivisibility and stock precision failures.

| Input | Result |
|---|---|
| `2 × 24` | `48.000` pieces |
| `0.5 × 24`, increment `0.5` | `12.000` pieces |
| `0.5 × 24`, increment `1` | `UOM_QTY_INCREMENT` |
| `0.1 × 24`, whole pieces | `UOM_QTY_NOT_DIVISIBLE` |
| `250 × 0.001` | `0.250` kg |
| `2.5000 × 0.001` | Exact intermediate `0.0025` kg |
| `0.0000000001` factor | `UOM_FACTOR_NOT_REPRESENTABLE` |
| `999999999.999 + 0.001` | `UOM_QTY_OVERFLOW` |

### 3.5 Aggregation boundary

Aggregate compatible demand by:

```text
tenant
stock-posting operation
warehouse/location
item
physical direction
```

Validate each commercial snapshot independently before storing `numeric(12,3)`, including quotes, holds, reservations, orders, fulfilments, weighed lines, receipts (each received, accepted and rejected amount), purchases, sales, returns and serial allocations. Availability sums already valid lines. Two independently returnable lines of `0.0025 kg` fail atomically with `400 UOM_QTY_NOT_REPRESENTABLE` even if their sum fits.

Only ingredient contributions without independent physical entitlements remain rational through yield and waste adjustment until grouped by the five keys above. Check precision once per resulting movement. Never net opposite directions. Log-only waste retains its exact equivalent without a movement.

Example:

```text
2.5000 g × 0.001 = 0.0025 kg
2.5000 g × 0.001 = 0.0025 kg

Combined in one eligible posting = 0.005 kg
```

One independently posted portion returns HTTP 400 `UOM_QTY_NOT_REPRESENTABLE`.

The translated explanation must direct the merchant toward a smaller suitable base unit.

### 3.6 Pricing and money

Reuse:

```text
src/lib/money/money.ts
src/lib/money/currencies.ts
src/lib/money/index.ts
src/lib/dealership/import-currencies.ts
```

For selected-unit pricing:

```text
effectiveUnitPrice =
    explicitUnitPrice ?? proportionalUnitPrice

proportionalUnitPrice =
    baseSellingPrice × conversionFactor
```

Validate base and explicit prices in currency minor units. Carry the derived rate as `ExactRatio` in minor units per selected unit. Preserve a zero override. For a derived rate, multiply the base minor units, exact factor and entered quantity (or measured quantity once), then call `moneyFromRatio` once for the line. Apply existing modifier, discount and tax rules at their established boundaries. Compare price assertions against the exact rate and totals against the rounded line.

```text
24 × 0.350 KWD = 8.400 KWD
Explicit carton price = 7.800 KWD
Five pieces = 1.750 KWD
Mixed total = 9.550 KWD
Physical demand = 29 pieces
```

An explicit `0.000` must remain zero.

Money at rest remains scale three. Currency rounding follows the existing currency definitions.

- KWD, BHD and OMR use three decimals.
- SAR, AED and QAR use two decimals.
- Existing authorised dealership import purchases retain their narrowly scoped currency exception.

Reject a mismatching submitted total with `400 UOM_TOTAL_MISMATCH`.

### 3.7 Weighted-average purchase cost

Use exact original eligible incoming value.

```text
previousValue =
    previousBaseQuantity × previousBaseCost

incomingValue =
    originalEligibleCommercialValue

newBaseCost =
    (previousValue + incomingValue)
    / (previousBaseQuantity + incomingBaseQuantity)
```

Preserve existing zero-stock, negative-stock and warehouse valuation policies.

Group compatible incoming lines for an item before applying the weighted-average update. Avoid repeatedly rounding an intermediate cost while processing several lines from the same posting.

Examples:

```text
24 pieces × 0.200 = 4.800 KWD
24 incoming pieces = 6.000 KWD

10.800 / 48 = 0.225 KWD per piece
```

```text
10.000 / 24 = 0.416666...
Stored equivalent cost = 0.417 KWD
Authoritative purchase value = 10.000 KWD
```

Never reconstruct the purchase as `0.417 × 24 = 10.008 KWD`.

Reverse the actual incoming amount and physical quantity. Persist exact source values in scale-three document and cost records with their base quantities and movement references (§1.6 and §1.10). For the example, retain 10,000 fils over 24 pieces through receipt, invoice, reload and reversal. No new GL mapping or posting code ships in 6.1.

#### Station 6.2 handoff — spec 025, Q7-B

Station 6.2 alone implements the [movement contract](./spec.md#stock-rounding-differences--station-62-spec-025). Apply the owner’s shared account contract to spec 025 FR-081 before implementation. No accounting schema, setup, settings or rounding journal changes in 6.1.

- In `src/lib/accounting/default-coa.ts` add one system leaf 5910 **Stock rounding differences** (`expense/round_off`, debit-normal) under 5000 Expenses for every business type. Set `SYSTEM_ACCOUNT_DEFAULTS.defaultStockRoundingDifferencesAccountId = '5910'`. Map its tenant UUID in both `src/lib/setup/create-seed-data.ts` and `src/app/api/accounting/setup/route.ts`. Preserve the separate general Round Off mapping.
- Add nullable `accounting_settings.default_stock_rounding_differences_account_id` in Drizzle and a PM-numbered migration with `(tenant_id, default_stock_rounding_differences_account_id) REFERENCES chart_of_accounts(tenant_id,id)` following 0179. Include `src/lib/validation/schemas/accounting.ts`, `src/app/api/accounting/settings/route.ts`, `src/app/c/[slug]/accounting/settings/page.tsx`, translations, authorised old/new audit and config loading in `auto-post.ts`. Validate scope and eligibility on save and posting. Reject foreign selections on save with `400 VALIDATION_FAILED`. Prove the composite FK independently with SQLSTATE `23503`.
- Existing charts are skipped by setup. Backfill additively under tenant/chart locks. Under a verified unique system expense group, insert only if vacant or reuse the single verified dedicated system leaf. Fill only unset mappings in existing settings. Preserve balances, journals, overrides and other settings. Account numbers are not unique. Report duplicate, custom, wrong-parent or invalid collisions and missing configuration for explicit resolution. Never rerun destructive setup, auto-repair a broken mapping, or choose a row by number during posting.
- Give nonzero movements independent validation in `validate-config.ts` and posting in `auto-post.ts`, before generic missing-config or auto-post skips. Require the dedicated mapped leaf and distinct mapped Inventory (`defaultStockAccountId`, `asset/stock`), active same-tenant, company-currency, non-group, postable, including valid custom Inventory mappings. Never fall back to 5900, 5500, COGS or general rounding. Missing settings or an unusable pair aborts with `409 STOCK_ROUNDING_ACCOUNT_UNAVAILABLE`. Zero creates no rounding pair. Neither `autoPostSales` nor `autoPostPurchases` disables Q7-B.

Resolve each source’s exact allocated cost E and extended rounded carrying value R with bigint half-up arithmetic. In the stock transaction use the signed difference from the spec for `in`, `out` and signed `adjustment` movements, separately for each transfer leg. Preserve the original entry for reversals, including its account IDs. Store the movement-to-journal link uniquely per tenant and movement. Declare both accounts with all document and reversal accounts before the first ledger write, then acquire fiscal-year and account locks once after inventory and tracked writes (§6). Keep the invoice, payments, taxes and tender postings unchanged. Test both signs, partial and final allocations, zero, retry, rollback and tenant isolation before enabling posting in 025.

### 3.8 Partial returns

For an original source line:

```text
remainingBase =
    abs(originalBaseQuantity)
    - sum(abs(activeReturnedBaseQuantities))

remainingMoney =
    originalEligibleMinorUnits
    - sum(activeRefundedMinorUnits)
```

Validate all same-request returns against the combined remaining entitlement for that exact source line.

Allocate each monetary component using the existing cumulative allocation convention, adapted to original physical quantities. Components include gross, discount, tax, eligible invoice-level allocations, cost and applicable loyalty adjustments.

For a partial allocation:

```text
targetCumulative =
    roundHalfUp(
      originalComponentMinor
      × cumulativeReturnedBase
      / originalBase
    )

remaining = originalComponentMinor - previouslyAllocatedMinor
thisAllocation = cumulativeReturnedBase == originalBase
    ? remaining
    : max(0, min(remaining, targetCumulative - previouslyAllocatedMinor))
```

Use nonnegative magnitudes, then apply the accounting sign. Reject inconsistent history or a negative remainder before allocation. Recheck the net entitlement and tender caps. Advance the running totals in stable line order for repeated entries.

When a previous return has been cancelled, rebuild the active allocation state from persisted non-cancelled records and preserve their actual recorded amounts.

Regression for a 3-fils component over seven pieces: four one-piece returns allocate `0, 1, 0, 1` fils. Cancel returns one and three. Two pieces and 2 fils remain allocated. The next single piece targets 1 fil cumulatively and gets zero instead of −1. The last four pieces receive exactly the remaining 1 fil.

Examples:

```text
7.800 × 3 / 24 = 0.975 KWD
```

```text
10.000 × 1 / 24 = 0.417 KWD
Remaining 23 pieces = 9.583 KWD
Total = 10.000 KWD
```

The original source unit uses its historical factor even after catalogue changes. A newly selected different unit must be currently eligible and compatible.

Never substitute the current selling price for original refund entitlement.

### 3.9 Weighed items

Keep the existing quantity-one commercial convention.

Store:

- Commercial quantity `1`.
- Original validated measured quantity.
- Configured measurement unit and factor.
- Converted physical base quantity.
- Commercial charge calculated once.

For a measured item:

```text
Measurement = 0.350 kg
Rate = 2.400 KWD/kg
Commercial charge = 0.840 KWD
Physical deduction = 0.350 kg
COGS = 0.420 KWD
```

A supported measurement of `350 g` produces the same physical and monetary result. The exact rate is `2400 × 0.001 = 2.4` fils/g. Multiplication by 350 produces 840 fils. Regression tests must expose the erroneous earlier rounding to 2 fils/g and 700 fils total. Use the same basis in ordinary sale pricing, lookup, profile checks and replay.

Reject unsupported measurement configurations, missing measurements and non-weighable items.

---

## 4. Catalogue and API contracts

### 4.1 Catalogue endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/units-of-measure` | List tenant-owned vocabulary with active-state filtering. |
| POST | `/api/units-of-measure` | Create a bilingual unit. |
| PUT | `/api/units-of-measure/[id]` | Update names or activation status. |
| DELETE | `/api/units-of-measure/[id]` | Remove an unused definition. |
| GET | `/api/items/[id]/units` | Resolve eligible mappings for an authorised context. |
| PUT | `/api/items/[id]/units` | Atomically configure base, mappings, increments, defaults, prices and barcodes. |
| DELETE | `/api/items/[id]/units/[unitId]` | Remove an unused mapping. |
| GET | `/api/items/barcode-lookup` | Extend existing exact lookup with mapping and physical availability. |

Use existing `manageItems` authorisation and company-scope controls for configuration.

Transaction selection requires the originating transaction's permissions. A cashier with `createSales` may select a configured sale unit without receiving `manageItems`.

Use existing `managePurchases`, `processReturns` and other applicable workflow permissions.

### 4.2 Catalogue configuration contract

```json
{
  "requiresWholeQuantity": true,
  "mappings": [
    {
      "unitId": "<pcs-unit-id>",
      "conversionFactor": "1",
      "quantityIncrement": "1",
      "isBase": true,
      "allowPurchase": true,
      "allowSale": true,
      "allowConsumption": true,
      "isDefaultSale": true,
      "isActive": true
    },
    {
      "unitId": "<carton-unit-id>",
      "conversionFactor": "24",
      "quantityIncrement": "1",
      "allowPurchase": true,
      "allowSale": true,
      "allowConsumption": false,
      "isDefaultPurchase": true,
      "sellingPrice": "7.800",
      "barcode": "000124",
      "isActive": true
    }
  ]
}
```

Existing mappings include their identifiers and expected versions.

Reject duplicate bases, invalid defaults, stale versions and incompatible contexts before applying any changes.

The save transaction must record the actor, timestamp and previous/new values using `activity_logs`. Broadcast successfully committed changes through the existing realtime infrastructure.

### 4.3 Commercial-line contract

Example request envelope for a purchase with an eligible item line:

```json
{
  "uomContractVersion": 1,
  "items": [{
    "itemId": "<item-id>",
    "itemUnitId": "<carton-mapping-id>",
    "unitVersion": 3,
    "quantity": "2.000",
    "unitPrice": "6.000",
    "conversionFactor": "24",
    "baseQuantity": "48.000"
  }]
}
```

- Parse the original keys before coercion. The only supported explicit root `uomContractVersion` is integer `1`. For queued actions it belongs to the commercial command body. Reject null, strings, unknown versions and misplaced version fields with `400 UOM_SNAPSHOT_INVALID`.
- Only an absent marker and no UOM metadata anywhere qualify as legacy. Resolve eligible new legacy lines at factor one. Preserve existing server-owned historical transitions and non-catalogue exemptions. For an unversioned request, first reject any explicit invalid or inaccessible mapping with `400 UOM_REFERENCE_INVALID` (US8.AC-8). Otherwise any UOM metadata without the root marker gives `400 UOM_SNAPSHOT_INVALID`.
- In v1 every eligible line requires `itemUnitId`, including base selections. A missing key anywhere, including mixed lines, gives `400 UOM_UNIT_REQUIRED` for the whole transaction. Null, blank, malformed, nonexistent or inaccessible IDs give `400 UOM_REFERENCE_INVALID`. Wrong accessible item gives `400 UOM_ITEM_MISMATCH`.
- Require a positive integer `unitVersion` for current selections. Missing, null or invalid revisions give `400 UOM_SNAPSHOT_INVALID`, stale revisions give `409 UOM_CONFIG_STALE`. Historical source snapshots supply their own revision.
- Optional `conversionFactor` and `baseQuantity` are assertions only. Recompute when omitted. Reject null or malformed assertions with `400 UOM_SNAPSHOT_INVALID` and disagreements with the specific factor or base mismatch code.

Use `validateBody()` with strict or null-preserving parsing where required. The current general preprocessing removes empty strings and nulls, which would otherwise make explicit invalid identifiers indistinguishable from omissions.

### 4.4 Snapshot authority

| Operation | Source of authority |
|---|---|
| New selection | Current authorised mapping and applicable catalogue pricing |
| New calculation with client assertions | Current authorised mapping, checked against submitted assertions |
| Quotation converted to PO | Accepted source quotation line |
| PO received or invoiced | Accepted PO for original terms, eligible receipt selection for entry, accepted receipt allocation for billing |
| Resumed hold | Locked stored hold and accepted revision |
| Completed layaway | Accepted layaway lines |
| Sales-order fulfilment | Accepted original sales-order lines |
| Return in original unit | Original document-line snapshot |
| Return in another unit | Eligible selected mapping for physical conversion and original line for financial entitlement |
| Void or cancellation | Actual posted historical quantities and amounts |
| Verified offline replay | Trusted captured evidence and existing replay checks |

Never accept a client-created snapshot as historical evidence.

### 4.5 Barcode contract

Preserve leading zeros. Treat identifiers as strings.

`GET /api/items/barcode-lookup` accepts `context=sale` (legacy default) or `context=purchase`, the barcode, warehouse and, for purchase entry, supplier and optional source-line ID. Check the corresponding transaction permission, tenant, branch, warehouse, supplier and item ownership. Return `context`, `priceSource`, currency and the exact rate as decimal text alongside the fields below. For purchase use the matching accepted supplier document line and snapshot first. Otherwise use the selected supplier’s existing base cost history times the exact factor, falling back to the existing item base cost as in purchase entry. Validate any supplied source, never silently substitute another supplier. Revalidate on posting. A 0.250 KWD supplier base cost selects a 6.000 KWD carton of 24 even when its selling price is 7.800 KWD.

For an exact scan:

1. Resolve tenant and authorised warehouse scope.
2. Search exact item barcode, exact PLU and optional mapping barcode.
3. Resolve existing item identifiers to their base mapping.
4. Deduplicate matches representing the same effective item and mapping.
5. Refuse genuinely ambiguous results.
6. Validate context and activation.
7. Return the selected mapping, effective unit price and physical availability.

Example sale response:

```json
{
  "context": "sale",
  "priceSource": "explicit",
  "currency": "KWD",
  "itemId": "<item-id>",
  "itemUnitId": "<carton-mapping-id>",
  "unitCode": "carton",
  "baseUnitCode": "pcs",
  "conversionFactor": "24",
  "quantityIncrement": "1",
  "unitPrice": "7.800",
  "availableBaseQuantity": "24.000",
  "availableSelectedQuantity": "1",
  "unitVersion": 3
}
```

An explicitly unauthorised warehouse returns `400 UOM_REFERENCE_INVALID`. No visible match returns `404 UOM_BARCODE_NOT_FOUND`. A unique visible match to an inactive unit or mapping returns `400 UOM_UNIT_INACTIVE` before context pricing. Keep inactive identifiers reserved across all three sources until authorised audited clearing or atomic reassignment under old and new namespace locks. Reactivation preserves any retained claim. Never fall back to another package.

A purchase-only barcode cannot authorise a sale.

### 4.6 Barcode concurrency

All barcode and PLU assignment writers must use the same namespace enforcement.

- Normalise non-empty identifiers without numeric conversion.
- Lock all affected old and new tenant/identifier keys in deterministic order.
- Use transaction-scoped advisory locks with a dedicated namespace.
- Recheck collisions after acquiring the locks.
- Check `items.barcode`, `items.plu_code` and `item_units.barcode`.
- Check conflicts within the same submitted batch.
- Protect import, item create/update and mapping configuration paths.
- Use invoker-rights database checks as a second enforcement layer.
- Retain ambiguous existing lookup data for explicit review.

The unique index on mapping barcodes remains an additional database guarantee.

A concurrent duplicate assignment must return `409 UOM_BARCODE_DUPLICATE` for the losing request.

### 4.7 Stable refusal contract

Use a shared typed error map in `src/lib/uom/errors.ts` and the existing API error infrastructure.

The complete status/code matrix in [spec.md](./spec.md#stable-refusal-contract) is binding. Maintain separate handler cases per negative acceptance criterion, input variant and originating workflow, even when pairs repeat.

| HTTP | Codes |
|---|---|
| 401 | `UOM_AUTH_REQUIRED` |
| 403 | `UOM_PERMISSION_DENIED`, `RATE_CHANGE_NOT_ALLOWED`, `DISCOUNT_NOT_ALLOWED` |
| 404 | `UOM_BARCODE_NOT_FOUND` |
| 409 | `UOM_CODE_DUPLICATE`, `UOM_MAPPING_DUPLICATE`, `UOM_BASE_DUPLICATE`, `UOM_BASE_LOCKED`, `UOM_UNIT_IN_USE`, `UOM_DEFAULT_DUPLICATE`, `UOM_CONFIG_STALE`, `UOM_OFFLINE_CONVERSION_CONFLICT`, `UOM_BARCODE_DUPLICATE`, `UOM_BARCODE_AMBIGUOUS`, `SHIFT_NOT_OPEN`, `SPLIT_SERIAL_UNAVAILABLE` |
| 400 — references | `UOM_REFERENCE_INVALID`, `UOM_ITEM_MISMATCH`, `UOM_UNIT_REQUIRED`, `UOM_UNIT_INACTIVE`, `UOM_CONTEXT_NOT_ALLOWED`, `UOM_INCOMPATIBLE_UNIT` |
| 400 — configuration | `UOM_DEFINITION_INVALID`, `UOM_BASE_REQUIRED`, `UOM_BASE_FACTOR_INVALID`, `UOM_FACTOR_INVALID`, `UOM_FACTOR_NOT_REPRESENTABLE`, `UOM_CONVERSION_CHAIN`, `UOM_INCREMENT_INVALID`, `UOM_DEFAULT_INVALID`, `UOM_PRICE_INVALID` |
| 400 — quantities | `UOM_QTY_INVALID`, `UOM_QTY_INCREMENT`, `UOM_QTY_NOT_REPRESENTABLE`, `UOM_QTY_NOT_DIVISIBLE`, `UOM_QTY_OVERFLOW`, `UOM_FACTOR_MISMATCH`, `UOM_BASE_QTY_MISMATCH`, `UOM_SNAPSHOT_INVALID`, `INSUFFICIENT_STOCK` |
| 400 — purchasing | `UOM_RECEIPT_OVER_QUANTITY`, `UOM_RECEIPT_MISMATCH`, `UOM_INVOICE_OVER_QUANTITY`, `STOCK_ALREADY_UPDATED`, `UOM_SUPPLIER_RETURN_OVER_QUANTITY` |
| 400 — fulfilment and returns | `UOM_FULFILMENT_OVER_QUANTITY`, `UOM_ORIGINAL_LINE_REQUIRED`, `RETURN_LINE_NOT_IN_SALE`, `UOM_RETURN_LINE_MISMATCH`, `RETURN_ITEM_OVER_QUANTITY`, `RETURN_ITEM_ALREADY_RETURNED`, `SALE_FULLY_RETURNED` |
| 400 — serials and measurements | `UOM_SERIAL_COUNT_MISMATCH`, `UOM_SERIAL_INVALID`, `UOM_MEASUREMENT_INVALID`, `UOM_NOT_WEIGHABLE` |
| 400 — financial | `UOM_TOTAL_MISMATCH`, `MODIFIER_SELECTION_INVALID`, `REFUND_SPLIT_OVER_CAP`, `OPEN_SHIFT_REQUIRED`, `GL_ACCOUNTS_MISSING` |

Each response contains the stable `code` and usable `error`. Preserve existing unrelated handler protections and response contracts.

Use generic unavailable-reference responses for foreign, absent and inaccessible records. Do not expose foreign tenant names, item descriptions, prices or quantities.

---

## 5. Workflow integration

### 5.1 Purchasing

**Coverage**: US2, FR-013–031, FR-059–069.

#### Supplier quotations

- Allow eligible purchase-unit selection.
- Persist the commercial quote and physical equivalent.
- Keep different packaging units as distinct lines.
- Compare exact eligible price/base-quantity ratios.
- Retain original supplier currency, commercial quantity, packaging and quote value.
- Copy the accepted snapshot when converting to a PO.

Supplier A at `6.000 / 24` compares as `0.250 KWD` per piece.

Supplier B at `5.760 / 24` compares as `0.240 KWD` per piece.

Use exact ratios when ranking. Display rounding must not change ranking.

#### Purchase orders

- Resolve the purchase default on new unit-aware entry.
- Resolve factor-one mappings for legacy creation and requisition conversion.
- Preserve separately priced or differently packaged lines.
- Restrict snapshot changes to permissible draft operations.
- Retain accepted factors after confirmation.

#### Receiving

Lock the source PO and relevant original lines.

For Q5-A retain `purchase_order_item_id` and the unchanged PO unit, factor, price and amount. A receipt in the ordered unit uses that snapshot even after a catalogue edit. For a different `itemUnitId` resolve the current same-item purchase mapping, version and increment under §4.3. Validate the entered receipt quantities against that increment, independently of the PO carton step. Store receipt unit, factor and quantities separately.

Allocate each PO monetary component by cumulative received base in stable line order. For amount V and ordered base Q, calculate `roundHalfUp(V × cumulativeBase / Q)` less actual prior allocations, bounded as in §3.8. Allocate accepted pieces first within each entry, then rejected pieces as the difference. Persist both received and accepted amounts. Reject a conflicting client amount with `400 UOM_TOTAL_MISMATCH`. On exhaustion assign the exact remainder. For 12 loose pieces against 24 at 6.000 KWD, allocate 3.000 KWD and leave 12 pieces and 3.000 KWD open. For 1 then 23 against 10.000 KWD use 0.417 then 9.583 KWD.

**Component evidence.** At PO acceptance freeze the authoritative currency, pre-discount basis, applicable line and document discount shares, net subtotal excluding tax, ordered tax components (identity, rate, account, inclusive flag and amount), payable total and eligible inventory cost under existing policy. Reuse existing tax fields and store the complete §1.6 component objects with exact scale-three decimal strings, checked against typed money columns. Bind tax references to the tenant. Do not introduce a new discount or tax rule. Allocate independent components in bigint minor units, derive totals from the allocated parts without adding included tax twice, and reconcile header sums. Derive rejected shares by subtraction. Carry accepted component balances through each receipt and invoice allocation. Subtract actual live allocations, including any residuals, when calculating the next claim. Never prorate a rounded projection. Reversals release the exact stored shares. Require complete reconcilable evidence for new writes.

Use these component snapshots in PO invoice creation and linked purchase edit, draft submission, supplier balance, cost, audit and GL paths. Bypass the current template recalculations at `create-invoice/route.ts:226–238` and `purchases/[id]/route.ts:600–645` for these lines. Revalidate assertions against the locked source, never against a changed template or quantity times projected price. Refuse incomplete or ambiguous lineage with `400 UOM_SNAPSHOT_INVALID`. Preserve existing direct-purchase tax policy.

Use `received_base_quantity` for all structured progress, status, API and UI calculations. Keep `received_quantity` as a compatibility projection in PO units only when exactly representable. Make it nullable for inexact equivalents such as 1/24 carton and expose the authoritative base balance instead. Never infer zero from that null. Retain the legacy factor-one backfill.

Group repeated submitted receipt entries by PO line identifier before validating the remaining allowance.

```text
remainingReceivableBase =
    orderedBaseQuantity - receivedBaseQuantity
```

Validate:

```text
received = accepted + rejected
receivedBase = acceptedBase + rejectedBase
```

Only accepted quantities affect applicable inventory and eligible cost.

For five cartons received with four accepted:

```text
Received = 120 pieces
Accepted = 96 pieces
Rejected = 24 pieces
Eligible value = 24.000 KWD
```

Persist the actual stock-posting decision and accepted source-line value.

On physical receipt or direct purchase posting, validate distinct eligible serials for each accepted whole base item across the request. Link serial movements to the originating receipt or purchase line by tenant and item. Rejected units create none. Validate existing serial ownership, availability, warehouse and source under lock before any return or cancellation. Prevent a second issue or reversal on retry.

Update the cumulative PO quantities once per source line. Derive completion from each line's remaining allowance.

#### Invoice creation

Distinguish:

1. Invoicing quantities already received and accepted.
2. Receiving previously outstanding quantities during an eligible invoice operation.

An invoice based on existing receipts must not increment received quantities again.

Preserve `STOCK_ALREADY_UPDATED` when a second physical increase is requested for previously posted stock.

Compute billable base and value per accepted receipt line under the source locks, subtracting non-cancelled invoice allocations including pending invoices. Aggregate repeated requests by source before checking both caps. For simultaneous receiving and invoicing, consume the outstanding PO allowance once and retain posting lineage. Reject duplicate claims without changing counters or obligations. Cancelling a receipt-backed invoice releases only its billing allocation and reverses its financial effects.

Replace the PO-wide one-invoice guard with Q6-A. Reject missing or malformed v1 keys with `400 UOM_SNAPSHOT_INVALID`. For a supplied key check the scoped replay record before checking status. Revalidate all new claims under the PO lock. A matching retry returns the original result without another write. A changed payload for that ID gives `400 UOM_SNAPSHOT_INVALID`. Bind each new claim to its accepted receipt line. No allocation may borrow from another line. Reject quantities above the remaining accepted base, even on a fully billed PO, with `400 UOM_INVOICE_OVER_QUANTITY`. Reject an asserted amount mismatch with `400 UOM_TOTAL_MISMATCH`. Allocate partial invoices from the receipt’s accepted value by the same bounded cumulative rule. A simultaneous receive must create its accepted source within this transaction before billing it. Roll back both on failure.

**PO replay protocol.** Before shared row locks take a transaction advisory guard on tenant, PO and command UUID. Verify current actor, membership, permission and branch access before disclosing a result. Under the PO lock check §1.6 durable identity, including cancelled invoices, before mutable eligibility. Use the existing canonical request hashing convention covering operation mode, sources, normalised exact lines, stock intent and supplier terms. Match actor and membership. Return the saved response on an identical command, without repeating writes, GL, counters or notifications. In the PO adapter translate same-owner fingerprint mismatch (generic `src/lib/idempotency/server.ts` returns 422) to `400 UOM_SNAPSHOT_INVALID`. Preserve access denials. Do not alter global middleware or seven-day cleanup. A failed transaction leaves no success marker. At step 12 persist invoice and replay evidence atomically with all effects. Cancellation retains the record. Rebilling needs a fresh key. Apply the same guard to alternate PO invoice writers. No new command table.

Recompute status across all lines after receipt, billing and eligible cancellation. Keep `partially_received` while some goods have arrived and others remain receivable. Use `fully_received` when receiving is complete but accepted goods remain unbilled. Set `invoice_created` only after receiving is complete and all accepted quantities and values are billed on active invoices. Preserve the existing zero-receipt and all-rejected paths. Four cartons billed for 24.000 KWD leave six open. Receiving and billing those six for 36.000 KWD leaves 240 pieces and 60.000 KWD in obligations. Cancelling only the latter invoice restores 144 billable pieces without altering stock.

#### Direct purchasing and cost history

- Resolve all selected units before posting.
- Convert accepted stock once.
- Update weighted-average base cost once per applicable item group.
- Update supplier cost records in base units.
- Preserve original commercial amounts and appropriate receipt/purchase lineage.
- Keep non-stock service restrictions and existing posting states.

#### Cancellation and supplier returns

Lock and verify the original purchase line and its PO and receipt lineage in section 6 order. Financial entitlement belongs to the invoice line. Resolve physical origin from its own `stock_posted=true` or the linked `purchase_receipt_item_id` with posted accepted stock. Match tenant, PO line, item, warehouse and movement evidence. Cap a goods return by both remaining invoiced quantity and original posted quantity less active returns and reversals. Unposted sources have no physical effect. Refuse ambiguous or inconsistent evidence with `400 UOM_SNAPSHOT_INVALID`.

Three pieces returned against a `6.000 KWD` carton of 24 produce a `0.750 KWD` supplier adjustment.

Reversing an invoice that did not post stock must not reverse a separate receipt's stock movement.

For a receipt of 24 followed by an invoice with `stock_posted=false`, returning three goods leaves 21. In a fresh fixture, cancelling that invoice leaves 24 and cancelling the eligible receipt then removes 24 once. Never cancel stock already returned or still encumbered by an active dependent document.

**Purchase DELETE.** In `src/app/api/purchases/[id]/route.ts` lock and recheck state, tenant, scope, source and dependent evidence. Allow physical deletion only of eligible unpaid, unposted standalone drafts with no source, command, payment, allocation, serial, cost, movement or ledger dependency. Delete draft children before the header. Replace the pending-document branch and document-movement reconstruction/deletion with HTTP 400 directing the caller to the existing cancellation transition. Route eligible pending, posted or source-linked reversals through that transition with existing permission and payment checks. Preserve originals, record linked compensation and cancellation status, release only active allocations once and retain the replay tuple. Never delete historical movements or rely on cascade to cancel.

#### Dealership import linkage

Exercise `POST /api/vehicle-imports`, its `[id]` update and `[id]/calculate-tax` with a scoped `purchaseOrderId`. Resolve `vehicle_imports.purchase_order_id` to the authorised PO and read configured quantities from its lines. Check supplier and business scope. Keep USD `cifCurrency` and exchange-rate handling confined to the existing dealership import calculation. Receipt posting uses the PO snapshot once, while ordinary `/api/purchases`, sales and company currency retain existing GCC rules. No new currency field on a PO or ordinary purchase.

### 5.2 Sales adapter and restaurant coordination

**Coverage**: US3, US4, FR-032–042, FR-050–069, FR-100–105.

Create:

```text
src/lib/uom/sale.ts
src/lib/uom/returns.ts
src/lib/uom/serials.ts
```

The sales adapter owns:

- Batch resolution of current and accepted mappings.
- Exact quantity and measurement validation.
- Price derivation and permitted override inputs.
- Commercial-line snapshot construction.
- Physical demand grouping.
- Conversion-aware return inputs.
- Locked configuration revalidation.
- Physical stock and COGS projections.
- Typed conversion errors.

Proposed interface:

| Adapter function | Output |
|---|---|
| `prepareSaleUnits` | Validated commercial lines, provisional physical quantities, pricing inputs and mapping versions. |
| `prepareSaleReturnUnits` | Original-line-bound physical quantities and financial allocation inputs. |
| `lockAndValidateSaleUnits` | Final immutable sale plan after item, mapping, stock and reservation revalidation. |
| `saleUnitSnapshot` | Drizzle insert fields for one accepted sale line. |
| `saleStockLine` | Physical stock and serial demand for the existing stock finaliser. |
| `saleLineCost` | Compute and persist §1.6 issue COGS or use the saved split cost. For returns allocate original cost and store the actual reversal. Never use the current cost lookup at `sales/route.ts:3460` to reverse a structured sale. |

The adapter receives the existing transaction and scoped context. It must not start a nested stock-posting transaction or independently post payments, loyalty, ledger entries or restaurant state.

#### Coordinated `sales/route.ts` integration

The inspected revision contains the following integration points. Line numbers are navigation aids and must be refreshed against the restaurant lead's integration head.

| Existing location | Required change |
|---|---|
| `validateBody` near line 896 | Preserve structured selection and exact decimal inputs. |
| Hold read near line 1307 | Include trusted stored cart snapshots and revision. |
| Commercial line expansion near lines 1841–1913 | Call `prepareSaleUnits`. |
| Pricing and profile checks near lines 2075–2137 | Supply authorised selected-unit prices and measured-line charges. |
| Stock preflight near line 2152 | Use grouped physical demand. |
| Original sale and return processing near lines 2802–3460 | Call `prepareSaleReturnUnits` under the original-document locks. |
| After the document counter and before the sale insert near line 3792 | Call `lockAndValidateSaleUnits` for the complete affected stock set. |
| Sale-line insert near line 4049 | Spread `saleUnitSnapshot`. |
| `finaliseSaleLineStock` near line 4112 | Pass `saleStockLine`. |
| `finishSplit` near line 4979 | Consume the previously planned and locked ingredient demand. |
| COGS preparation near line 5001 | Use `saleLineCost`. |

**Ownership rule**: The inventory implementer prepares the helper, tests and integration contract. The restaurant lead applies or coordinates the minimal shared-route changes. Avoid parallel rewrites of `sales/route.ts`.

The route must retain its existing control flow for idempotency, payment attempts, restaurant ancestry, service deposits, split settlement, loyalty, credit and GL posting.

#### Commercial line identity

A cart line may merge only when all commercially significant properties agree, including:

- Item and mapping identity.
- Accepted factor and version.
- Selected unit and applicable measurement.
- Effective unit price.
- Modifiers.
- Discount and tax treatment.
- Serial allocation.
- Existing performer and restaurant identity.

One carton at `7.800 KWD` and five pieces at `0.350 KWD` remain separate commercial lines.

#### Physical stock and serials

- Aggregate all demand for the same authorised location and item.
- Lock and validate the combined demand.
- Preserve existing negative-stock policy.
- Preserve existing movement direction conventions.
- Exclude untracked items from stock posting.
- Use the physical base count for serial requirements.
- Validate serial eligibility and uniqueness across the complete request.

A 12-device carton requires twelve eligible, distinct serial numbers.

### 5.3 Customer returns and voids

- Require `originalSaleItemId` for every new return line.
- Lock the original invoice before recomputing remaining allowance.
- Validate the original tenant, invoice, item, branch and warehouse.
- Aggregate earlier accepted non-cancelled returns by source line.
- Aggregate repeated same-request return lines before entitlement validation.
- Use the original factor for an original-unit return.
- Resolve an eligible current mapping for a different-unit return.
- Allocate historical financial components using returned physical quantities.
- Preserve tender-level caps, credit, shift, loyalty and GL rules.
- Restore or consume the applicable physical serials.
- Cancelled returns restore their original remaining entitlements.

A void reads stored physical quantities directly. It must never multiply an already converted quantity by the factor again.

For sales-order invoices, reverse the exact fulfilled order lines and restore reservations only while the source order remains eligible.

#### Return previews

Both handlers are **new**. T104 owns both, including their scoped POST dispositions in `src/lib/branches/scope-coverage.ts`. Run `src/__tests__/branch-scope-ratchet.test.ts` and the two-tenant refusal suite. The restaurant lead coordinates the existing sales posting route separately.

Use `POST /api/sales/[id]/return-preview` and `POST /api/purchases/[id]/return-preview`. Apply the corresponding posting permission, tenant and branch scope, strict v1 body and original-line validation. Accept the same proposed return lines (source line ID, selected mapping, quantity and optional proposed tender split) without requiring a client total. In one consistent read snapshot invoke the posting resolver and `allocateReturnEntitlement`. Return 200 with currency, source IDs, prior remaining base, requested base, component amounts, refund or supplier credit, remaining allowance after the proposal and applicable tender caps as decimal strings. Use the same refusal codes as posting.

Write nothing, including counters, reservations and allocations. Discard stale UI responses. At submission reload active returns and tender state under source locks, recompute and recheck all limits. A stale quantity gets the applicable overrun or exhaustion error, a stale submitted total gets `400 UOM_TOTAL_MISMATCH`. A preview never guarantees eligibility.

### 5.4 Held sales and shared availability

**Coverage**: US5, FR-043–049.

Create:

```text
src/lib/uom/holds.ts
src/lib/uom/availability.ts
```

Use one validated hold parser in all reservation readers.

Physical availability follows existing policies and distinguishes persistent reservations from independently derived commitments.

```text
available =
    current physical stock
    - applicable persistent reservations
    - applicable dynamic commitments
    + eligible own commitment already included above
```

Count each source once.

Include relevant existing work-order, estimate and held-sale reservations. Preserve existing serial availability rules.

A hold representing 24 pieces against 30 physical pieces leaves six available to a competing checkout.

Replace the draft-only calculation in `POST /api/work-orders` and raw physical stock checks in `POST /api/insurance-estimates/[id]/convert` with the same scoped resolver. Check aggregate base demand per item and eligible location during preview, adjustment and final locked conversion before inserting any work order or parts. Credit only the actual qualifying commitment being replaced, once. Never credit a competing hold. Preserve estimate skip reasons, partial and service-only rules. Test the 30/24/6 boundary independently in both writers, including concurrent changes between preview and save.

On resume:

- Lock and validate the stored hold.
- Preserve its accepted commercial snapshot.
- Exclude only that hold from competing reservations.
- Preserve the hold if checkout fails.
- Delete it once after successful validation within the same transaction.

### 5.5 Layaways

- Persist accepted commercial and physical quantities at creation.
- Preserve agreed prices, tax and payment terms.
- Respect the current company-scoped layaway model.
- Preserve the existing timing of warehouse resolution and physical posting.
- Use the shared reservation reader at completion.
- Lock all affected item and stock rows before invoice or movement inserts.
- Use base quantities for COGS and stock.
- Prevent duplicate completion effects.

With stock 72 and zero reserved, creation records demand 48 and leaves both balances unchanged. Completion at the selected warehouse checks competing commitments, posts 48 once and leaves 24 and zero reserved. With only 47 available, refuse without changing either balance or consuming the layaway.

Do not introduce an additional warehouse reservation at creation where the existing workflow has no corresponding location-bound reservation.

### 5.6 Sales orders

- Persist commercial quantity and `base_quantity`.
- Confirm against grouped physical availability.
- Reserve physical quantities.
- Track fulfilment by exact `sales_order_item_id`.
- Update `fulfilled_quantity` and `fulfilled_base_quantity` together.
- Release only the remaining physical reservation on cancellation.
- Restore applicable reservation and fulfilment counters when an invoice is voided.
- Prevent repeat release or fulfilment through existing state transitions and replay protections.

For three cartons against 96 pieces:

| Operation | Physical stock | Reserved | Fulfilled |
|---|---:|---:|---:|
| Confirm | 96 | 72 | 0 |
| Invoice one carton | 72 | 48 | 24 |
| Void eligible invoice | 96 | 72 | 0 |
| Cancel unfulfilled order | 96 | 0 | 0 |

Two commercial lines for the same item retain independent physical allowances.

### 5.7 Recipes and restaurant settlement

**Coverage**: US7, FR-077–081.

Create:

```text
src/lib/uom/consumption.ts
```

The shared consumption planner calculates:

```text
requiredBase =
    enteredIngredientQuantity
    × conversionFactor
    × orderedPortions
    / recipeYield
    × 100
    / (100 - wastePercentage)
```

Apply existing valid yield and waste rules once. Preserve exact ratios through the entire calculation.

The recipe cost calculation uses the exact physical equivalent and applicable base cost.

Examples:

```text
1,000 g × 0.001 × 2 / 4 = 0.500 kg
900 g × 0.001 × 100 / 90 = 1.000 kg
```

Ordinary and split settlement must share:

- Tenant and branch-scoped recipe resolution.
- Existing order-level once-only movement guard.
- Exact ingredient planning.
- Grouping by item and posting location.
- Deterministic item and stock locks.
- Final physical precision validation.
- Cost calculation and movement posting.

The precomputed ingredient item set must be included in the settlement's complete item-lock set.

Treat `src/app/api/restaurant-orders/[id]/route.ts` as a separate settlement writer alongside `src/app/api/sales/route.ts`. Replace the commercial cost loop at 1270–1287 and late reservation/stock work at 1324–1410 with a single validated product, recipe, serial and reservation plan under §6 locks before sale or sale-line insertion. Persist §1.6 physical line COGS, deduct that plan once, and post GL last. Remove the log-and-continue catch around `deductOrderRecipes` at 1517–1531. Propagate conversion, availability and deduction failures through transaction abort, including ordinary settlement. Emit success events only after commit.

Preserve the current prevention of duplicate ingredient deduction when an order is reopened or final settlement is replayed.

### 5.8 Waste logging

- Require a compatible consumption mapping for new structured entries.
- Preserve entered quantity and label.
- Calculate the exact base equivalent.
- Calculate the monetary cost using the base-unit cost.
- Preserve log-only stock behaviour.

Logging `100.0000 g` of flour at `1.200 KWD/kg` records an exact `0.120 KWD` cost.

Stock remains `10.000 kg`. No new automatic movement or ledger posting is created.

### 5.9 Offline reconciliation

**Coverage**: FR-105.

Extend the existing trusted pricing snapshot, local queue, captured sale representation and reconciliation flow.

Capture:

- Item identity.
- Mapping identity and version.
- Unit and base-unit codes.
- Factor and increment.
- Applicable price.
- Entered quantity.
- Base quantity.
- Validated measurement where applicable.

Use the existing trusted snapshot and signing infrastructure. Preserve compatible legacy evidence and existing idempotency fingerprints.

New reconciliation must verify that the captured mapping and commercial meaning are supported by the accepted evidence.

A verified captured sale of 24 pieces at `8.400 KWD` remains that sale after a current catalogue change.

Where validation would require substituting the current 20-piece factor or changing the captured price, refuse with `409 UOM_OFFLINE_CONVERSION_CONFLICT`.

Keep `POST /api/pos/offline/sync` atomic per action. Preserve batch authentication and chain validation before execution. For a conversion conflict, roll back any business writes, persist the existing review outcome once by action identity, and append an ordered result with `actionId`, `status: 409`, `code`, `error` and the existing outcome. Continue independent actions. Use the existing dependency handling for blocked successors. Never discard earlier confirmations by returning early on this conflict.

For one or more such conflicts return HTTP 409 with top-level `code: UOM_OFFLINE_CONVERSION_CONFLICT`, usable `error` and the complete normal envelope including `results`. All-success batches retain HTTP 200. The sync client parses this specific 409 envelope before generic error handling, acknowledges confirmed/replayed actions and keeps conflicts for review. Retry with the same action identities and valid envelope evidence returns stored outcomes without repeating sales, movements, payments or review records.

Preserve existing offline review and evidence handling. Do not create an additional offline product or bypass current reconciliation controls.

---

## 6. Lock order and transaction integrity

**Coverage**: FR-095–105.

The authoritative order is [docs/pospay/LOCK_ORDER.md](../../docs/pospay/LOCK_ORDER.md).

### 6.1 Global order

| Position | Lock |
|---|---|
| 1 | `pos_opening_entries` when required |
| 2 | POS branch-bills advisory locks, sorted by branch |
| 3 | Salon service-deposit advisory locks |
| 4 | `restaurant_orders`, `sales_orders` and applicable source-document lifecycle locks |
| 5 | `work_orders` |
| 6 | `sales` and applicable original transaction locks |
| 7 | `users` |
| 8 | `customers` and applicable existing supplier-account coordination |
| 9 | `gift_cards` |
| 10 | Existing document-number advisory counters |
| 10a | Sorted tenant namespace keys for barcode, PLU, item match, auto-created lookup, unit-code and serial uniqueness, including absent keys |
| 11a | All affected `items`, sorted by identifier |
| 11b | Referenced `units_of_measure` and `item_units`, sorted by identifier |
| 11c | `warehouse_stock`, sorted by item and warehouse |
| 11d | Applicable serial rows, sorted by identifier |
| 12 | Tracked inserts/deletes affecting `tenant_usage` |
| 13 | Existing fiscal-year and `chart_of_accounts` locks, followed by ledger writes |

The new subpositions refine the existing order. They do not move the established shift, order, invoice, customer, counter, stock or ledger anchors.

The matrix below fixes the suborders. T029 mirrors them in `LOCK_ORDER.md` and T152 checks each actual path. Acquire all existing rows in stable ID order within each group, headers before their lines. Take the strongest required mode on first access. Prelock each existing FK parent at least `FOR KEY SHARE`, use conflicting locks for mutable eligibility, allocation and version reads, and update locks for writes. Read candidate IDs without locks, acquire the complete set, then revalidate. Abort and restart discovery on a changed lock set. Never append earlier locks after a tracked write.

At position 4 acquire applicable holds, layaways, restaurant orders and split parts, sales orders, estimates, requisitions, supplier quotations, POs, receipts, vehicle imports and recipes in that order. At 6 acquire sales then purchases, their original lines and active dependent allocations before recalculation. At 7 lock actors and performers, at 8 customers then suppliers, then other scoped FK parents (branch, warehouse, category, vehicle and payment references in fixed table and ID order) before 9. Keep existing feature-only guards before their first shared anchor. Number multiple series in sorted key order. If a counter insert would fire storage tracking, take its advisory lock at 10 and defer the tracked write to 12.

In the matrix, **inventory** means positions 11a–11d in order for the entire request. Acquire items, vocabulary, mappings, stock, then serials. Include FK parents even for non-stock lines. Omit unused groups. Guard absent warehouse rows by their item lock. At 11d lock existing serials, then serial movements and cost history by ID before writes. Include the 10a serial namespace for new identifiers. **Storage** means the earliest listed tracked insert or delete, including any nested trigger or missing stock insertion. An update alone need not touch usage. **Ledger** always means fiscal years before accounts, then GL writes. Never discover a new parent through a later insert.

**Competing stock writers.** Use one prelock pass in checkout and the transfer, adjustment and count writers below. Discover all lines, both transfer locations and potential missing rows first. Acquire all item rows `FOR UPDATE` in ID order at 11a, applicable mappings at 11b, all existing stock rows `FOR UPDATE` in (item, warehouse) order at 11c, then serials at 11d. Revalidate quantities before any tracked insert or delete. Movement FK key-share now hits an already held item. Replace warehouse-first loops and late per-line item discovery. Do not upgrade a key-share after locking stock. Retain the documented key-share-only void path for read-only item parents when no stronger protection is needed. Coordinate every affected writer before enabling checkout. This changes ordering only for base-unit transfers, adjustments and counts.

### 6.2 Configuration locking

For a configuration update:

1. Resolve scoped references without taking later-chain locks.
2. Acquire actor and lookup parents and the sorted namespace keys, including old and new barcode and unit codes when relevant.
3. Acquire the affected item rows.
4. Acquire referenced vocabulary and mapping rows in deterministic order. Then acquire all applicable stock and serial rows.
5. Recheck versions, context, activation, history and barcode availability.
6. Apply configuration changes.
7. Write the audit record after required locks.

A vocabulary-only update must determine affected item identifiers before locking the vocabulary row if it subsequently needs those item locks.

For concurrent configuration and checkout:

- A checkout holds stable item and mapping rows while finalising its physical and financial plan.
- Configuration changes use conflicting update locks.
- Revalidate the provisional selection under the locks.
- Refuse a stale incompatible request with `UOM_CONFIG_STALE`.

A transaction must never combine a factor of 24 with an unintended current factor-20 price.

### 6.3 Transaction-specific requirements

| Path | Ordered locks before storage, including FK parents | First possible storage write and tail |
|---|---|---|
| Unit create, update or deactivate, mapping edit, barcode transfer, base replacement or deletion | Actor, both old and new namespace sets, all affected items, vocabulary, mappings, relevant stock and serials. Recheck history under the item locks without locking earlier documents. | Unit or mapping insert/delete, otherwise audit. Delete unused children before the item. |
| Item create, direct insert, onboarding, seed and batch import | Actor and lookup parents, counters if any, namespace set and complete inventory set for the batch. | Earliest lookup, vocabulary, item or trigger-created mapping insert, then stock and audit. See batch protocol below. |
| Bulk pricing | Actor, all target items, vocabulary and mappings, then verify versions. | Price history or audit. Preview is read-only. |
| Quotation, requisition conversion, PO create/edit/bulk action | Requisition, quotation, PO, actor, supplier, counter, inventory parents. | New quotation or PO header, otherwise first changed line insert/delete or audit. |
| PO receive or receipt edit/cancel | PO, receipt, dependent purchase sources, actor, supplier, warehouse, receipt counter if issuing, inventory. | Receipt header or first receipt-line, stock or reversal movement write. |
| PO invoice, including receive-on-invoice | Scoped request guard, PO, receipts, existing invoice allocations, actor, supplier, warehouse, counters, inventory. | Receipt header if new, purchase with durable replay identity, lines and movements, then ledger. |
| Direct purchase, edits and posting | Linked PO, receipts, purchase and lines, actor, supplier, warehouse, counter, inventory. | Purchase header, changed line, serial or stock movement, then ledger when posting. |
| Supplier return, purchase DELETE, purchase or return cancellation | PO, receipt, original purchase, affected returns and allocations, actor, supplier, warehouse, counter if issuing, inventory. | Draft child deletion, return header or first reversal movement, then supplier adjustments and ledger. |
| Vehicle import with PO | PO and lines, existing import, actor, supplier, vehicle reference and counter as applicable. Read accepted PO snapshots only. | Import insert or audit. No inventory posting. |
| Hold create, edit or release | Shift, branch bills, hold revision, actor, customer, inventory. | Hold insert/delete or audit. Checkout consumption follows checkout below. |
| Layaway create, edit or complete | Applicable shift and branch bills, layaway, actor, customer, counter, inventory. Resolve warehouse stock only on completion. | Layaway, line or payment insert, or completion sale, then movements and applicable ledger. |
| Sales order confirmation, release and invoice | Applicable shift and branch bills, sales order, actor, customer, counter, inventory. | Order or line insert/delete, reservation write or invoice, then movements and applicable ledger. |
| Estimates and work-order parts, compatibility invoice and cancellation | Applicable shift and branch bills, estimate, work order, linked invoice, users, customer, counter, inventory including held demand. | Estimate/part change, sale or reversal movement, then applicable ledger. |
| Work-order creation and insurance-estimate conversion | Estimate and affected existing sources at 4, existing work orders at 5, users, customer, vehicle and warehouse, counter, inventory. Recheck commitments under stock locks. | Work-order header or first new part after availability checks. |
| Restaurant order edit, bill split, issue and reissue | Applicable shift and branch bills, order and split ancestry, existing sale if applicable, users, customer, counter, inventory. | Order, order line, split part or invoice insert, then any settlement follows checkout. |
| Checkout, hold consumption and both restaurant settlement writers (§5.7) | Shift, branch bills, deposit, hold, orders and split sources, recipes, work orders, original sales, users, customers, gift cards, counter, inventory including ingredients. | Earliest hold delete, sale or missing stock insert, then lines, serials, ingredient movements, commissions and ledger. |
| Customer return, void or return cancellation | Applicable shift, branch bills, deposits, orders, work orders including implicit parents, original and affected sales, users, customers, gift cards, counter if needed, inventory. | Return invoice or first reversal movement, then serial, loyalty, commission and ledger effects. |
| Split void and replacement issue | Applicable shift, branch bills, restaurant order, table, parts by part number and ID, then part lines by ID at 4. Lock applicable work orders at 5, invoice at 6, then users, customer, gift cards, counters and inventory. | Reversal movements and replacement part and line inserts at 12, all GL reversals last at 13. |
| Transfer, bulk adjustment and stock-take completion | Applicable source headers and lines at 4, actor and locations, counters if used, complete sorted inventory per §6.1. | Missing stock or first movement after the whole set is locked, then applicable GL. |
| Recipe edit and log-only waste | Recipe and ingredient sources, actor, location, inventory parents. | Recipe, ingredient or waste row. No stock movement. |
| Payment attempt and offline action | Existing identity and device guards, then applicable shift and complete target path above. Include evidence FK parents and original action identity. | First tracked attempt, action, event, review or target write only after required locks. No later stock discovery. |
| Tenant teardown | Under the existing tenant lifecycle exclusion, prelock affected parents in global order, including inventory. | First tracked child deletion, then mappings before vocabulary and items. |
| Lookup, return preview, reports, export projections, AI reads, print, availability and bulk preview | Scoped consistent reads without row locks. | None for reads. Separate audit or job writes cannot acquire later business locks. |

**Batch and trigger protocol.** For each import transaction (up to 500 rows), stage the whole batch before auto-creating even one lookup. Resolve existing IDs and preassign new ones. Lock sorted old and new keys for the union, including missing vocabulary and lookup keys, then all existing inventory rows. Recheck matches, collisions and versions under lock. Only now insert missing lookup or vocabulary rows in key order, then items. The item insert trigger reuses the protected unit and creates the new base against the transaction’s own item. Treat the earlier of the item count trigger and the nested mapping storage trigger as a storage write even when no new vocabulary row is needed. Neither may acquire a new shared namespace, item, mapping or stock lock afterward. Newly inserted private rows need no competing parent lock. Prepare the same keys for single inserts before the first tracked operation. Direct multi-row callers must use this preparation too. Deferred integrity triggers only verify the locked final state. Abort the batch on a changed discovery set and rebuild it in a fresh transaction, including any fallback from bulk to individual processing.

### 6.4 Existing ordering issues to resolve

The inspected checkout path inserts the sale and can delete a hold before final stock locking. The purchase receipt path can number the receipt after physical updates. Some purchase cost paths acquire stock before items.

Station 6.1 must resolve these ordering issues within the affected paths.

In `sales/[id]/route.ts` split `replaceVoidedSplitPart` from `restaurant-bill-void-split.ts` into early ancestry locking and validation, then replacement materialisation under those locks. Revalidate the sale link after locking the invoice. Precompute the deterministic replacement and fresh lines, mark the old part retired through the existing void state, and insert the replacement before `planGLReversals` and every `postVoidToGL` call. Move the entire ledger block at 1353–1377 behind all tracked effects, including the current 1422 replacement call. No new ancestry locks inside the insert helper. Reissue takes the same ancestry order. A late GL failure rolls back the void and replacement together.

- Acquire the complete affected stock set before the first tracked insert or delete.
- Include implicit foreign-key `FOR KEY SHARE` locks in the acquisition plan.
- Acquire item rows even where a currently missing warehouse-stock row will be created.
- Avoid taking a stronger item lock after acquiring a warehouse-stock lock.
- Re-read dynamic reservations under the appropriate locks.
- Avoid late ingredient discovery after commercial stock has already been locked.
- Preserve existing route-specific locks and duplicate-submission protections.

A response that returns an error after writes must abort the transaction. Use the existing rollback mechanism, including `AbortWrite` where applicable.

Check outcomes for `40P01` and `57014` in the dedicated concurrency suite.

---

## 7. Implementation phases and file manifest

Paths below are repository-relative. Brace groups enumerate individual files or sibling paths. The phases describe implementation order and review boundaries.

### Phase A — Database foundation and migration

**Requirements**: FR-001–012, FR-085–096.

**Create**

```text
drizzle/NNNN_units_of_measure.sql
drizzle/meta/NNNN_snapshot.json

src/lib/uom/reconciliation.ts
scripts/reconcile-units-of-measure.ts

src/lib/db/__tests__/units-of-measure-migration.pglite.test.ts
src/lib/db/__tests__/units-of-measure-rls.pglite.test.ts
src/lib/db/__tests__/units-of-measure-constraints.pglite.test.ts
src/lib/billing/__tests__/delete-tenant-uom.pglite.test.ts
```

**Modify**

```text
drizzle/meta/_journal.json
src/lib/db/schema.ts
src/lib/storage/table-modules.ts
src/lib/billing/delete-tenant.ts
docs/pospay/LOCK_ORDER.md
```

**Existing verification surfaces**

```text
src/lib/db/test-support/replay-migrations.ts
src/lib/db/test-support/replay-pglite.ts
src/lib/db/test-support/app-user-grant-expectations.ts
src/lib/db/__tests__/schema-catalog.pglite.test.ts
src/lib/db/__tests__/app-user-grants.pglite.test.ts
src/lib/billing/__tests__/delete-tenant-fk-coverage.pglite.test.ts
```

Update fixtures or explicit inventories only where the new schema requires them. Preserve the existing test assertions and coverage ratchets.

**Tenant teardown.** Revise `src/lib/billing/delete-tenant.ts` for the following UOM dependencies in one tenant-scoped transaction. Move affected tables out of `EARLY_TENANT_TABLES` where their consumers still exist. Move stock movements forward from the current final item pass. Preserve existing authorisation, unsettled-payment, immutable history, cross-tenant file and missing-table guards. Test only on disposable fixtures.

1. Keep lifecycle checks and existing dependent cleanup. Delete serial movements before devices and posting lines, cost history before purchase and receipt lines, and stock movements before any referenced sale, purchase or receipt line. Remove item supplier costs, purchase payments, supplier audit and vehicle import dependents before their purchase, PO or supplier parents.
2. Delete supplier-return lines before original purchase lines, then purchase headers (returns first), including command evidence before users. Only then delete receipt lines, receipt headers, PO lines and PO headers, in that order. Remove quotation lines before quotations, quotations before requisitions, and all supplier children before suppliers.
3. Keep payment attempts, refunds, commissions and other eligible sale dependents ahead of their parents. Preserve the existing restaurant cycle handling in 0166 and 0175. Remove part lines before parts, kitchen children and voids before order lines, then restaurant orders before sale headers. The sale-to-restaurant references and split history checks are deferred to commit. Preserve guarded performer behaviour. Remove gateway rows before payments, return sale lines before original sale lines, then return and sale headers before sales-order lines and orders, shift/profile, work-order, customer and user parents.
4. Remove remaining mapping consumers including layaway lines before headers, holds, waste, recipe ingredients before recipes and all other snapshot lines. Clear remaining stock, serial, transfer, count, batch and item dependencies. Delete `item_units` before vocabulary and items, allowing the deferred base check only when its item is gone at commit. Keep warehouse, branch, usage and tenant cleanup after dependents. Never disable FK, storage or history guards.

**Exit condition**: Migration replay, two-tenant isolation, exactly-one-base protection, database grants and repeated backfill pass.

### Phase B — Exact conversion and shared validation

**Requirements**: FR-013–021, FR-059–069.

**Create**

```text
src/lib/uom/types.ts
src/lib/uom/errors.ts
src/lib/uom/decimal.ts
src/lib/uom/quantity.ts
src/lib/uom/money.ts
src/lib/uom/snapshot.ts
src/lib/uom/resolve.ts
src/lib/uom/locks.ts
src/lib/uom/availability.ts
src/lib/uom/serials.ts

src/lib/validation/schemas/uom.ts

src/lib/uom/__tests__/decimal.test.ts
src/lib/uom/__tests__/quantity.test.ts
src/lib/uom/__tests__/money.test.ts
src/lib/uom/__tests__/snapshot.test.ts
src/lib/uom/__tests__/errors.test.ts
src/lib/uom/__tests__/resolve.pglite.test.ts
```

**Modify**

```text
src/lib/validation/helpers.ts
src/lib/validation/schemas/common.ts
```

Restrict changes to preserving structured identifiers, decimal text and typed refusal codes for the affected schemas.

Reuse the existing money and quantity libraries where their precision contracts are sufficient. Keep their unrelated public APIs unchanged.

**Exit condition**: All pure arithmetic examples, rejection boundaries and scoped resolver tests pass.

### Phase C — Catalogue, item lifecycle and barcode

**Requirements**: FR-001–012, FR-070–076, FR-092–099, FR-106.

**Create**

```text
src/lib/uom/catalogue.ts
src/lib/uom/barcode.ts

src/app/api/units-of-measure/route.ts
src/app/api/units-of-measure/[id]/route.ts
src/app/api/items/[id]/units/route.ts
src/app/api/items/[id]/units/[unitId]/route.ts

src/lib/uom/__tests__/catalogue.pglite.test.ts
src/lib/uom/__tests__/barcode.pglite.test.ts
src/lib/uom/__tests__/item-lifecycle.pglite.test.ts
```

**Modify**

```text
src/lib/validation/schemas/items.ts
src/lib/branches/scope-coverage.ts

src/app/api/items/route.ts
src/app/api/items/[id]/route.ts
src/app/api/items/barcode-lookup/route.ts
src/app/api/items/bulk-price-update/route.ts
src/app/api/items/bulk-price-update/preview/route.ts
src/app/api/items/[id]/warehouse-stock/route.ts

src/lib/import-export/entity-config.ts
src/lib/import-export/run-import-job.ts
src/lib/setup/create-seed-data.ts
```

Ensure item creation and import cannot bypass the base mapping or cross-table barcode namespace.

A bulk base-price update changes future proportional prices without overwriting explicit unit overrides or accepted historical documents.

**Exit condition**: Configuration, permission, history, lifecycle, leading-zero barcode and concurrent-claim designs are covered.

### Phase D — Purchasing, receiving, costing and supplier returns

**Requirements**: FR-022–031, FR-050–069.

**Create**

```text
src/lib/uom/purchase.ts
src/lib/uom/receiving.ts
src/lib/uom/cost.ts
src/lib/uom/returns.ts
src/app/api/purchases/[id]/return-preview/route.ts

src/lib/uom/__tests__/purchase-cost.test.ts
src/lib/uom/__tests__/quotation.pglite.test.ts
src/lib/uom/__tests__/receiving.pglite.test.ts
src/lib/uom/__tests__/purchase-invoice.pglite.test.ts
src/lib/uom/__tests__/supplier-return.pglite.test.ts
src/lib/uom/__tests__/purchase-reversal.pglite.test.ts
```

**Modify**

```text
src/lib/validation/schemas/purchases.ts
src/lib/audit/purchase-audit.ts

src/app/api/supplier-quotations/route.ts
src/app/api/supplier-quotations/[id]/route.ts
src/app/api/supplier-quotations/[id]/items/route.ts
src/app/api/supplier-quotations/[id]/convert-to-po/route.ts
src/app/api/supplier-quotations/compare/route.ts

src/app/api/purchase-requisitions/[id]/convert-to-po/route.ts

src/app/api/purchase-orders/route.ts
src/app/api/purchase-orders/[id]/route.ts
src/app/api/purchase-orders/[id]/items/route.ts
src/app/api/purchase-orders/[id]/items/[itemId]/route.ts
src/app/api/purchase-orders/[id]/receive/route.ts
src/app/api/purchase-orders/[id]/receipts/route.ts
src/app/api/purchase-orders/[id]/create-invoice/route.ts
src/app/api/purchase-orders/bulk-action/route.ts

src/app/api/purchase-receipts/route.ts
src/app/api/purchase-receipts/[id]/route.ts

src/app/api/purchases/route.ts
src/app/api/purchases/[id]/route.ts
src/app/api/purchases/[id]/items/route.ts
src/app/api/purchases/[id]/items/[itemId]/route.ts
src/app/api/purchases/[id]/return/route.ts
src/app/api/vehicle-imports/route.ts
src/app/api/vehicle-imports/[id]/route.ts
src/app/api/vehicle-imports/[id]/calculate-tax/route.ts

src/app/api/items/[id]/supplier-costs/route.ts
src/app/api/items/[id]/cost-history/route.ts
src/app/api/suppliers/[id]/item-costs/route.ts
src/app/api/suppliers/[id]/performance/route.ts
```

Preserve existing header-only list responses where no line projection or aggregate changes are needed.

**Exit condition**: Quotation conversion, repeated receipts, accepted-only stock, receipt-backed invoices, weighted cost, supplier returns and cancellation all reconcile.

### Phase E — Shared reservations and deferred sales

**Requirements**: FR-043–049, FR-058, FR-091, FR-100–105.

**Create**

```text
src/lib/uom/holds.ts
src/lib/uom/fulfilment.ts

src/lib/uom/__tests__/holds.pglite.test.ts
src/lib/uom/__tests__/availability.pglite.test.ts
src/lib/uom/__tests__/layaways.pglite.test.ts
src/lib/uom/__tests__/sales-orders.pglite.test.ts
```

**Modify**

```text
src/lib/validation/schemas/held-sales.ts
src/lib/validation/schemas/layaways.ts
src/lib/validation/schemas/sales.ts

src/lib/held-sales/references.ts
src/lib/pos/hold-stock.ts
src/lib/sales/stock-reservations.ts
src/lib/sales/sale-finalisation.ts
src/lib/inventory/available-serial-stock.ts

src/app/api/held-sales/route.ts
src/app/api/held-sales/[id]/route.ts

src/app/api/layaways/route.ts
src/app/api/layaways/[id]/route.ts
src/app/api/layaways/[id]/complete/route.ts

src/app/api/sales-orders/route.ts
src/app/api/sales-orders/[id]/route.ts
src/app/api/sales-orders/[id]/create-invoice/route.ts

src/app/api/items/route.ts
src/app/api/items/[id]/reservations/route.ts

src/app/api/work-orders/[id]/route.ts
src/app/api/work-orders/route.ts
src/app/api/work-orders/[id]/parts/route.ts
src/app/api/work-orders/[id]/invoice/route.ts

src/app/api/insurance-estimates/[id]/route.ts
src/app/api/insurance-estimates/[id]/convert/route.ts
src/app/api/insurance-estimates/[id]/items/route.ts
```

Work-order and estimate entry remains base-unit based. Update shared availability, reservation writes, lock order and factor-one invoice evidence under §5.4.

**Exit condition**: Every reservation reader produces the same physical expectation, and fulfilment remains bound to exact originating lines.

### Phase F — Sales, returns, serials and authoritative checkout

**Requirements**: FR-032–042, FR-050–069, FR-100–105.

**Create**

```text
src/lib/uom/sale.ts
src/app/api/sales/[id]/return-preview/route.ts

src/lib/uom/__tests__/sale.test.ts
src/lib/uom/__tests__/returns.test.ts
src/lib/uom/__tests__/checkout.pglite.test.ts
src/lib/uom/__tests__/customer-return.pglite.test.ts
src/lib/uom/__tests__/void.pglite.test.ts
src/lib/uom/__tests__/serials.pglite.test.ts
src/lib/uom/__tests__/weighed-sale.pglite.test.ts
src/lib/uom/__tests__/financial-effects.pglite.test.ts
```

**Modify**

```text
src/lib/validation/schemas/sales.ts

src/lib/sales/sale-finalisation.ts
src/lib/sales/stock-reservations.ts
src/lib/sales/return-amount.ts
src/lib/sales/return-replay.ts
src/lib/sales/split-return.ts
src/lib/sales/loyalty-return.ts

src/lib/pos/profile-rules.ts
src/lib/pos/cart-money.ts
src/lib/pos/cart-quantity.ts
src/lib/pos/return-cart.ts
src/lib/pos/checkout-intent.ts
src/lib/pos/payment-attempts.ts

src/lib/inventory/serial-numbers.ts
src/lib/inventory/available-serial-stock.ts

src/lib/commissions/posting.ts
src/lib/commissions/reversals.ts

src/app/api/sales/[id]/route.ts
src/app/api/stock-transfers/route.ts
src/app/api/stock-transfers/[id]/route.ts
src/app/api/stock-adjustments/bulk/route.ts
src/app/api/stock-takes/[id]/complete/route.ts
src/app/api/pos/payment-attempts/route.ts
```

**Restaurant-lead-owned integration**

```text
src/app/api/sales/route.ts
```

Commercial commission bases remain governed by the existing salon policies. Adapt physical return fractions and source comparisons where necessary without introducing a commission-policy change.

**Exit condition**: Mixed-unit checkout, measured charges, authoritative pricing, serial allocation, partial returns, voids, tender caps, loyalty and GL effects pass together.

### Phase G — Recipe consumption, waste and restaurant settlement

**Requirements**: FR-077–084.

**Create**

```text
src/lib/uom/consumption.ts

src/lib/uom/__tests__/consumption.test.ts
src/lib/uom/__tests__/recipes.pglite.test.ts
src/lib/uom/__tests__/waste.pglite.test.ts
src/lib/uom/__tests__/restaurant-settlement.pglite.test.ts
```

**Modify**

```text
src/lib/validation/schemas/restaurant.ts
src/lib/validation/schemas/waste-log.ts

src/lib/recipes/ingredients.ts
src/lib/recipes/cost.ts

src/lib/pos/restaurant-bill.ts
src/lib/pos/restaurant-bill-split.ts
src/lib/pos/restaurant-bill-split-apply.ts
src/lib/pos/restaurant-bill-void-split.ts
src/lib/pos/split-issuance.ts
src/lib/pos/split-terminal.ts
src/lib/sales/split-return.ts

src/app/api/recipes/route.ts
src/app/api/recipes/[id]/route.ts
src/app/api/recipes/[id]/ingredients/route.ts
src/app/api/recipes/[id]/ingredients/[ingredientId]/route.ts

src/app/api/waste-log/route.ts
src/app/api/waste-log/summary/route.ts

src/app/api/restaurant-orders/route.ts
src/app/api/restaurant-orders/[id]/route.ts
src/app/api/restaurant-orders/[id]/items/route.ts
src/app/api/restaurant-orders/[id]/items/[itemId]/route.ts
src/app/api/restaurant-orders/[id]/split/route.ts
```

Coordinate shared restaurant files with their lead. Reuse the same planned physical demand for ordinary and split settlement.

**Exit condition**: Exact converted ingredient costs, yield/waste adjustment, once-only deduction, Q3 precision refusal and log-only waste pass.

### Phase H — Offline evidence and replay

**Requirements**: FR-058, FR-100–105.

**Create**

```text
src/lib/uom/offline.ts

src/lib/uom/__tests__/offline.test.ts
src/lib/uom/__tests__/offline-replay.pglite.test.ts
```

**Modify**

```text
src/lib/validation/schemas/offline-pos.ts

src/lib/pos/offline/snapshot.ts
src/lib/pos/offline/pricing.ts
src/lib/pos/offline/documents.ts
src/lib/pos/offline/local.ts
src/lib/pos/offline/queue.ts
src/lib/pos/offline/orders.ts
src/lib/pos/offline/replay.ts
src/lib/pos/offline/settlement.ts
src/lib/pos/offline/sale-fingerprint.ts
src/lib/pos/offline/sync.ts
src/lib/pos/offline/review.ts

src/app/api/pos/offline/snapshot/route.ts
src/app/api/pos/offline/sync/route.ts
```

Retain the existing signed evidence, device authorisation and replay infrastructure.

**Exit condition**: Verified historical conversion replay succeeds once, incompatible evidence enters the existing conflict handling path, and legacy replay compatibility remains intact.

### Phase I — Commercial UI, configuration and translations

**Requirements**: FR-023, FR-032–035, FR-042, FR-070–077, FR-106–112.

**Create**

```text
src/components/uom/UnitCatalogueDialog.tsx
src/components/uom/ItemUnitsEditor.tsx
src/components/uom/UnitSelect.tsx
src/components/uom/UnitQuantityField.tsx
src/components/uom/UnitPriceField.tsx
src/components/uom/BaseQuantityPreview.tsx
src/components/uom/UnitLineSummary.tsx
src/components/uom/ReturnUnitSelector.tsx

src/components/uom/__tests__/ItemUnitsEditor.test.tsx
src/components/uom/__tests__/UnitSelect.test.tsx
src/components/uom/__tests__/UnitQuantityField.test.tsx
src/components/uom/__tests__/ReturnUnitSelector.test.tsx
```

**Modify — catalogue**

```text
src/app/(dashboard)/items/page.tsx
src/app/c/[slug]/items/page.tsx

src/components/modals/ItemFormModal.tsx
src/components/modals/ItemModal.tsx
```

**Modify — purchasing**

```text
src/app/(dashboard)/purchase-orders/[id]/page.tsx
src/app/(dashboard)/purchases/[id]/page.tsx

src/app/c/[slug]/supplier-quotations/page.tsx
src/app/c/[slug]/supplier-quotations/[id]/page.tsx
src/app/c/[slug]/supplier-quotations/compare/page.tsx
src/app/c/[slug]/suppliers/page.tsx

src/components/modals/ReceiveItemsModal.tsx
src/components/modals/CreatePurchaseInvoiceModal.tsx
```

**Modify — sales and reservations**

```text
src/app/(dashboard)/pos/page.tsx
src/app/c/[slug]/pos/page.tsx

src/app/(dashboard)/sales/page.tsx
src/app/c/[slug]/sales/page.tsx
src/app/(dashboard)/sales/[id]/page.tsx

src/app/(dashboard)/sales-orders/page.tsx
src/app/(dashboard)/sales-orders/[id]/page.tsx

src/app/(dashboard)/layaways/[id]/page.tsx
src/app/c/[slug]/layaways/[id]/page.tsx

src/components/modals/CreateSalesInvoiceModal.tsx
src/components/modals/CreateLayawayModal.tsx

src/components/pos/types.ts
src/components/pos/CartPanel.tsx
src/components/pos/ProductGrid.tsx
src/components/pos/WeightInputModal.tsx
src/components/pos/SerialPickerModal.tsx
src/components/pos/HeldSalesModal.tsx
src/components/pos/ReturnLookupModal.tsx
src/components/pos/SaleSuccessModal.tsx
src/components/pos/POSPaymentModal.tsx
src/components/pos/BillSplitPanel.tsx
src/components/pos/OfflineBills.tsx
src/components/pos/OfflineTicket.tsx
src/components/pos/OfflineReview.tsx
src/components/pos/offline-reason.ts
```

**Modify — consumption**

```text
src/app/c/[slug]/restaurant/recipes/page.tsx
src/app/c/[slug]/restaurant/recipes/[id]/page.tsx
src/app/c/[slug]/restaurant/waste-log/page.tsx
```

**Translations**

Modify both `messages/ar/` and `messages/en/` equivalents.

```text
catalog.json
inventory.json
purchasing.json
sales.json
pos.json
posCheckout.json
restaurant.json
reports.json
print.json
errors.json
```

Use existing domain translation namespaces. Preserve identical placeholder names and compatible pluralisation structures between Arabic and English.

**Shared UI compatibility surfaces**

```text
src/components/ui/button.tsx
src/components/ui/input.tsx
src/components/ui/dialog.tsx
src/components/ui/creatable-select.tsx
src/components/ui/async-creatable-select.tsx
src/components/ui/editable-grid.tsx
```

Reuse existing compliant wrappers. Migrate applicable touched handwritten implementations to the matching ui-sdk primitives while preserving public props and exports. Do not perform an unrelated component sweep.

Tenant pages that only re-export dashboard implementations need no duplicate implementation.

**Exit condition**: All unit selection, entry, preview, refusal and historical presentation interactions work in Arabic and English across the eight required responsive combinations.

### Phase J — Print, exports and reporting

**Requirements**: FR-030–031, FR-042, FR-064–065, FR-108–112.

**Create**

```text
src/lib/uom/reporting.ts

src/lib/uom/__tests__/reporting.pglite.test.ts
src/lib/uom/__tests__/printing.test.ts
```

**Modify**

```text
src/lib/print/types.ts
src/lib/print/documents.ts
src/lib/print/saved-receipt.ts
src/lib/print/template-renderer.ts

src/components/print/templates/ReceiptTemplate.tsx
src/components/print/templates/PurchaseInvoiceTemplate.tsx
src/components/print/templates/PurchaseOrderTemplate.tsx
src/components/print/templates/SalesOrderTemplate.tsx
src/components/print/templates/document-labels.ts
src/components/restaurant/OrderReceipt.tsx

src/lib/reports/inventory.ts
src/lib/reports/sales.ts
src/lib/reports/sales-by-staff.ts
src/lib/reports/business-specific.ts
src/lib/workspace/metrics.ts

src/lib/import-export/entity-config.ts
src/app/api/export/route.ts

src/app/api/stock-movements/route.ts
src/app/api/warehouses/[id]/stock/route.ts
src/app/api/reports/stock-balance/route.ts
src/app/api/reports/stock-movement/route.ts
src/app/api/reports/sales-by-item/route.ts
src/app/api/reports/sales-by-staff/route.ts
src/app/api/reports/item-profitability/route.ts
src/app/api/reports/food-cost-analysis/route.ts
src/app/api/reports/margin-analysis/route.ts
src/app/api/reports/menu-performance/route.ts

src/lib/ai/chat-tools.ts
src/app/api/ai/insights/route.ts
src/app/api/ai/validate-action/route.ts

src/app/(dashboard)/stock-movements/page.tsx
src/app/c/[slug]/stock-movements/page.tsx
src/app/(dashboard)/settings/warehouses/[id]/stock/page.tsx
src/app/c/[slug]/settings/warehouses/[id]/stock/page.tsx

src/app/c/[slug]/accounting/reports/stock-balance/page.tsx
src/app/c/[slug]/accounting/reports/stock-movement/page.tsx
src/app/c/[slug]/accounting/reports/sales-by-item/page.tsx
src/app/c/[slug]/accounting/reports/sales-by-staff/page.tsx
src/app/c/[slug]/accounting/reports/item-profitability/page.tsx
src/app/c/[slug]/accounting/reports/food-cost-analysis/page.tsx
src/app/c/[slug]/accounting/reports/margin-analysis/page.tsx
```

Change downstream aggregate consumers only where they calculate physical quantities, comparable unit cost or unit-sensitive presentation.

Preserve existing commercial revenue, currency, accounting basis and report scope. Historical profitability, reports and unit-sensitive exports consume signed issue and return costs from §1.6 even when a later purchase changes valuation.

**Exit condition**: Printed documents reproduce accepted prices and units. Reports aggregate compatible physical quantities and preserve historical values.

### Phase K — Integration, races and release evidence

**Create**

```text
src/lib/uom/test-support/fixtures.ts
src/lib/uom/__tests__/commissions.pglite.test.ts
src/lib/uom/__tests__/ai-projections.pglite.test.ts
src/lib/uom/__tests__/tenant-predicates.pglite.test.ts
src/lib/uom/__tests__/dealership-import.pglite.test.ts
src/lib/uom/__tests__/return-preview.pglite.test.ts
src/components/ui/__tests__/public-contracts.test.tsx
src/lib/uom/__tests__/refusal-contract.pglite.test.ts
src/lib/uom/__tests__/legacy-compatibility.pglite.test.ts
src/lib/uom/__tests__/atomicity.pglite.test.ts
src/lib/uom/__tests__/checkout-concurrency.pg.test.ts
src/lib/uom/__tests__/receipt-concurrency.pg.test.ts
src/lib/uom/__tests__/return-concurrency.pg.test.ts
src/lib/uom/__tests__/configuration-concurrency.pg.test.ts
src/lib/uom/__tests__/barcode-concurrency.pg.test.ts
src/lib/uom/__tests__/stock-reversal-concurrency.pg.test.ts

e2e/tests/critical/units-of-measure.spec.ts
e2e/tests/critical/units-of-measure-responsive.spec.ts
```

**Update as required by actual fixture projections**

```text
src/lib/db/test-support/restaurant-bill-split-fixture.ts
src/lib/db/test-support/restaurant-fixture.ts
src/lib/db/test-support/shift-checkout.ts
src/lib/db/test-support/offline-fixture.ts
src/lib/db/test-support/offline-commands.ts
```

The lead reconciles the final file inventory against the integration head before handing off implementation batches. Existing tests remain intact.

---

## 8. User interface design

### 8.1 Item editor

Add a Units of Measure section within the existing item editor.

Display:

- Base unit.
- Whole physical quantity requirement.
- Additional configured units.
- Direct conversion factor.
- Quantity increment.
- Purchase, sale and consumption eligibility.
- Independent purchase and sale defaults.
- Optional alternative selling price.
- Derived selling price preview.
- Optional mapping barcode.
- Active status.
- Base replacement restriction and explanation when applicable.

Example:

```text
Base unit       Piece
Selling price   0.350 KWD

Carton          1 carton = 24 pieces
Increment       1
Purchase        Default
Sale            Allowed
Price           7.800 KWD
Derived price   8.400 KWD
Barcode         000124
```

Allow catalogue maintenance within an authorised editor dialog. Avoid introducing an unrelated navigation workspace.

### 8.2 Purchasing and receiving

Each applicable line displays:

- Selected quantity and unit.
- Supplier price per selected unit.
- Purchase scan with scoped supplier pricing, exact equivalent and price-source display. Keep the selected mapping when the supplier cost refreshes.
- Equivalent base quantity.
- Commercial line total.
- Applicable remaining receivable quantity.

Receiving displays ordered, previously received, newly received, accepted and rejected quantities in both relevant representations. Show the PO terms alongside the actual receipt unit, prorated amount and remaining base quantity and value. Offer another invoice while unbilled accepted sources remain. Show their caps separately from quantities still to receive.

In `src/app/(dashboard)/purchase-orders/[id]/page.tsx`, `handleReceiveItems` uses receive alone for receipt-only requests. For combined requests replace the receive then `/api/purchases` sequence with one keyed POST to `/api/purchase-orders/[id]/create-invoice`. Send PO-line IDs, selected mapping/version, received, accepted and rejected decimal strings, exact component assertions and stock intent. Resolve newly accepted receipt-line IDs inside that transaction. `handleCreateInvoice` submits selected existing receipt-line IDs and exact claim quantities and amounts for billing, or explicitly requested new acceptance through the same combined path. Never rebuild quantities from ordered minus a null projection, infer full receipt, or round tax in the browser. Both modals emit selections to their callbacks. The page retains the UUID and payload across retries, creates a fresh UUID for a distinct command, and refreshes authoritative balances only on success.

Quotation comparison shows the original packaging and exact comparable base-unit cost.

### 8.3 POS and ordinary sales

- Select the sale default when adding a new item.
- Select the exact mapping on a barcode scan.
- Refresh unit price, base quantity and availability after a unit change.
- Preserve commercially distinct lines.
- Keep the existing quick quantity and measurement interactions.
- Include structured fields in every explicit checkout and hold payload projection.
- Show insufficient availability in the physical unit and selected commercial context.

Example:

```text
1 carton × 7.800 KWD      24 pieces
5 pieces × 0.350 KWD       5 pieces

Physical quantity         29 pieces
Total                      9.550 KWD
```

### 8.4 Returns

For separate restaurant bills collect whole-piece counts before issue and show each bill’s allocation, remaining returnable count and own refund preview.

Display:

- Original unit and original price.
- Original base quantity.
- Remaining physical return allowance.
- Compatible return-unit selector.
- Entered return quantity.
- Physical quantity restored or removed.
- Server-calculated refund preview.
- Applicable remaining tender limits.

Make the original transaction basis visible when returning individual pieces from a discounted carton.

### 8.5 Reports

Stock reports always show the base unit.

Optional packaging equivalents must retain the underlying physical balance.

```text
43 pieces
1 complete carton + 19 pieces
24 reserved
19 available
Inventory value 10.750 KWD
```

Group quantities by compatible item and base identity.

Do not add kilograms to litres, cartons to pieces or unrelated item quantities under an unqualified total.

### 8.6 ui-sdk requirements

Use the repository `ui-sdk` skill and the installed package documentation.

Before implementation, read:

```text
node_modules/@ui-sdk/react/docs/llms.txt
node_modules/@ui-sdk/react/docs/core.md
node_modules/@ui-sdk/react/docs/rendering.md
```

Search `core.md` by relevant heading when building a component that requires a custom behaviour.

Use supported component entries for selection, comboboxes, fields, dialogs, switches, checkboxes and buttons.

- Preserve controlled inputs as decimal text.
- Keep every field labelled.
- Preserve focus on validation failure.
- Support keyboard navigation and dismissal.
- Preserve accessible errors and descriptions.
- Use stable mapping identifiers as list keys.
- Preserve existing component exports and public props.
- Document any component for which no appropriate ui-sdk equivalent exists.

The inspected worktree did not contain installed `node_modules`. Planning consulted the matching `0.1.0-beta.23` package documentation available in another local POSPAY_NEW worktree. Verify the installed documentation in the implementation worktree before coding.

### 8.7 Arabic and English

All new visible text and refusal explanations go through the translation files.

Provide matching Arabic and English keys for base, purchase and sale units, conversion factor, quantity increment, equivalent quantity, unit selling price, available quantity, remaining returnable quantity and guidance to choose a smaller base unit for exact recording.

Use Latin digits, Gregorian dates, tenant currency precision and existing tenant date, clock and time-zone preferences.

### 8.8 Responsive verification matrix

| Width | Layout expectation | Arabic RTL | English LTR |
|---|---|---|---|
| 390 px | Single-column forms, full-width detail sheet, internally scrolling tables | Required | Required |
| 820 px | Portrait tablet, responsive two-column sections where useful | Required | Required |
| 1024 px | Landscape tablet, accessible line editor and overlay panels | Required | Required |
| 1440 px | Desktop multi-column editor and complete comparison tables | Required | Required |

Apply the existing `DESIGN_SYSTEM.md` responsive conventions.

- Mobile-first layouts.
- Container queries for reusable line controls.
- Logical CSS properties.
- Fluid widths and `dvh` where full-height containers are needed.
- No horizontal page overflow.
- Minimum 44 × 44 px touch targets on phone and tablet.
- All table columns retained.
- Horizontal scrolling contained within the table wrapper.
- Compact mobile table typography.
- No mobile card replacement for tables.
- Accessible focus, keyboard and touch interactions.

Validate the `29 pieces / 9.550 KWD` mixed-cart result in every applicable combination.

---

## 9. Test plan

### 9.1 Traceability

Each test or documented manual verification identifies its user story, functional requirement and acceptance criterion.

Suggested test naming:

```text
US2 FR-025 AC-3 refuses repeated receipt entries exceeding the source line
US3 FR-037 AC-2 deducts 29 physical pieces and posts 7.250 KWD COGS
US4 FR-055 AC-2 allocates the final 9.583 KWD exactly
US7 FR-080 AC-3 aggregates two sub-precision portions before posting
```

| User story | Primary coverage |
|---|---|
| US1 — Configure units | FR-001–012, FR-059–061, FR-095–099, FR-106 |
| US2 — Purchase and receive | FR-013–031, FR-062–064, FR-068–069 |
| US3 — Sell by different units | FR-013–021, FR-032–042, FR-059–069 |
| US4 — Return and reverse | FR-029, FR-050–058, FR-066–069 |
| US5 — Deferred sales | FR-043–049, FR-058, FR-100–105 |
| US6 — Barcode selection | FR-070–076 |
| US7 — Consumption and measurement | FR-016–021, FR-038–041, FR-065, FR-077–084 |
| US8 — Migration and compatibility | FR-085–094 |
| Cross-cutting | FR-095–112 |

All 112 functional requirements and 18 success criteria require independently identifiable evidence.

### 9.2 Unit tests

| Suite | Mandatory cases |
|---|---|
| Decimal parsing | Zero, negative, malformed, excessive scale, range, trailing zeros and exact boundaries. |
| Factor precision | `24`, `0.001`, nine-decimal minimum, unsupported tenth decimal. |
| Increments | Whole carton, half carton, invalid increment and physical indivisibility. |
| Exact aggregation | Ten `0.100` quantities, two `0.0025 kg` intermediates, separate operation refusal. |
| Range | Maximum `999999999.999`, cumulative overflow and negative-policy preservation. |
| Pricing | Derived `8.400`, explicit `7.800`, explicit zero, cleared override and authorised manual override. |
| Currency | Three-decimal and two-decimal GCC currencies, line-level half-up rounding. |
| Cost | `6.000 / 24`, `10.000 / 24`, weighted average `0.225`, original-value reversal. |
| Refunds | Different-unit returns, repeated partial allocations, cancellation, remaining minor units. |
| Measurement | Quantity-one pricing, gram/kilogram equivalence and double-weight rejection. |
| Snapshot | Historical factor changes, deactivation, incomplete snapshots and forged client assertions. |
| Cart identity | Distinct mapping, factor, version, pricing, modifier, performer and serial combinations. |
| Consumption | Yield, portions, waste adjustment, intermediate precision and log-only waste. |

Use deterministic generated cases for exact conversion and allocation invariants without introducing an unnecessary testing dependency.

### 9.3 PGlite integration tests

Use the repository migration replay utilities with:

```ts
/** @jest-environment node */
```

Run tenant operations through the application role with active tenant context.

Use the W, WD, W12, F, P, M, S and T fixtures defined in the specification. Every persistence suite must include at least two tenants.

#### Database constraints and isolation

- Both RLS flags on both new tables.
- Correct `USING` and `WITH CHECK` behaviour.
- Required grants and absence of administrative privileges.
- Cross-tenant reads, inserts, updates and deletes.
- Cross-tenant foreign keys.
- Wrong-item mapping references.
- Duplicate active bases.
- Missing active base at transaction completion.
- Duplicate purchase and sale defaults.
- Invalid factors, increments and prices.
- Deactivation of a unit supporting an active base.
- Physical deletion of referenced mappings.
- Historical snapshot protection.
- Existing tenant deletion lifecycle compatibility. Seed both complete document graphs and force deferred checks at commit.

#### Purchasing

- Quotation comparison of `0.240` against `0.250 KWD`.
- Two cartons produce 48 pieces and `12.000 KWD`.
- Ten-carton PO with four previously received.
- Repeated receipt entries of three plus three cartons succeed.
- Three plus four cartons fail atomically.
- Five received, four accepted and one rejected.
- All rejected produces no stock movement.
- Receipt-backed invoice produces no second increase.
- Test FR-024.AC-4–5 and FR-028.AC-4–7, including alternate receipt entry, fractional PO equivalents, separate invoices, replay, rejected quantities, over-claims and cancellation.
- Reload the exact 10.000 KWD/24 source, verify 0.417 KWD presentation, no 10.008 KWD obligation and no new 6.1 journal (FR-062.AC-5).
- Direct purchase and weighted cost.
- Supplier cost history and cumulative base quantity.
- FR-026.AC-4 and FR-028.AC-7 through both invoice entry paths, including changed template, cache cleanup, cancellation, new-key rebilling and rollback after combined receipt preparation.
- Purchase cancellation, receipt cancellation and different-unit supplier returns.
- Changed factor after source acceptance.
- Unposted receipt reversal produces no artificial stock deduction.

#### Sales

- Mixed proportional sale of 29 pieces for `10.150 KWD`.
- Mixed explicit-price sale of 29 pieces for `9.550 KWD`.
- `7.250 KWD` COGS for the mixed physical demand.
- FR-037.AC-4, including issue, intervening purchase, partial return, return cancellation, independent void and historical margin after reload.
- Failure against only 28 available pieces.
- Configured zero-price sale.
- Authorised and unauthorised rate changes.
- Discount, modifiers, exclusive/inclusive tax and split tender.
- Serial carton with twelve valid serials.
- Eleven serials, duplicate serials and invalid serials.
- Quantity-one weighed charge of `0.840 KWD`.
- Non-stock service packaging.
- Exactly-once drawer effects and applicable GL posting.
- Existing payment attempt and idempotency protections.

#### Returns and reversals

- Three returned pieces against a `7.800 KWD` carton refund `0.975 KWD`.
- Six pieces against a supplier carton adjust `1.500 KWD`.
- Changed current prices do not alter original entitlement.
- Missing, foreign and wrong-document original lines.
- Exhausted line and fully returned sale distinctions.
- Partial `0.417` and final `9.583 KWD` reconciliation.
- Cancelled returns restore entitlement.
- Void restores the original 24 physical pieces after a factor change to 20.
- Original line discounts and taxes allocate correctly.
- Tender-level caps, closed shifts and missing GL accounts preserve atomicity.

#### Reservations and fulfilment

- Hold of 24 against 30 leaves six available.
- Own-hold exclusion only.
- Failed resume preserves the hold.
- Historical hold survives configuration changes.
- Every existing hold reader gives consistent physical availability.
- Work-order POST and estimate conversion fail to allocate seven pieces when only six remain, preserving legitimate partial conversion and own-commitment treatment.
- Layaway completion consumes 48 physical pieces once.
- Sales-order confirmation, partial invoice, void and cancellation.
- Different commercial lines for the same item retain independent fulfilment limits.

#### Consumption

- `250 g × 4` consumes exactly `1.000 kg`.
- Recipe yield and waste adjustment.
- `2.5000 g` remains exact during costing.
- Single unrepresentable posting fails.
- Two compatible portions aggregate to `0.005 kg`.
- Ordinary and split restaurant settlement deduct once. Verify FR-040.AC-6–9 through issue, owner-only return, void and reissue, including atomic refusal of invalid allocations.
- Replay produces no duplicate ingredient movement.
- `100 g` waste costs `0.120 KWD` with no new stock movement.
- Unresolved legacy relationships remain readable and cannot establish a new conversion.

#### Migration

- Factor-one backfill for active and inactive items.
- Null and whitespace label fallback.
- Arabic and custom label preservation.
- Repeated data backfill with stable identifiers.
- No numeric changes to existing stock, reservations, thresholds, movements, costs and balances.
- Historical returns, legacy invoices and legacy open documents.
- Existing alternative mappings remain intact.
- Ambiguous identifiers and consumption records appear in the reconciliation output.

#### Tenant-sensitive integrations

- T100 and T108 use `commissions.pglite.test.ts` for actual commission posting, partial reversal, cancellation and replay. Give A a discounted carton of 24 and B a carton of 12 with different rates. Return three A pieces and apply 3/24 of eligible historical commission under the existing policy. Verify only A’s entries change, cancellation restores the allocation once and foreign line or performer substitutions fail.
- T020 and T147 use `ai-projections.pglite.test.ts` for real chat-tool queries, insights and action validation. Use matching codes in A and B, factors 24 and 12, distinct costs and a three-piece partial return. Assert scoped base quantities, original costs, appropriate net totals and no B data or unauthorised branch data. Exercise exports with the same fixture.
- T036, T112 and T020 share `tenant-predicates.pglite.test.ts`. For each changed query inspect emitted SQL and bound tenant values as well as persisted results under RLS. Include import ID and alternate-key reads and updates, item/PLU/category and stock joins, supplier lookup, AI subqueries and export filters. Every tenant alias is constrained directly or by equality to a tenant-filtered parent. Require explicit tenant IDs on inserts. Compare both tenants after success and refusal. Include restricted-branch successes and refusals for warehouse availability, receiving, invoice creation, linked submission, cancellation and DELETE. Check bound tenant values on all aliases, including supplier, source and counter mutations and visible-warehouse subqueries.

#### Local performance acceptance

Use reproducible engineering budgets for T154. Seed PGlite with 10 tenants, 1,000 items each, 20 distinct legacy labels per tenant, two warehouse balances per item and 50,000 historical lines overall. Exclude fixture loading. Time the journal migration through commit on a fresh copy, then replay the data step. Require each run within 120 seconds, exactly 10,000 base mappings, stable IDs and zero reconciliation differences. Record runtime, hardware and elapsed times.

After adding an alternative per item and running `ANALYZE`, count catalogue reads for 1, 50 and 500 distinct lines. Allow at most three set queries per resolution pass (items, vocabulary, mappings), independent of batch size. Capture separate preflight and locked counts. Inspect `EXPLAIN (ANALYZE, BUFFERS)` for scoped barcode, PLU, mapping and source-line probes with normal planner settings. Require index or bitmap index access on each large target, no full target scan on selective probes. Add missing indexes in the numbered migration and repeat before acceptance.

### 9.4 Refusal invariants

Every negative API integration test asserts:

1. Exact HTTP status.
2. Exact machine-readable `code`.
3. Usable human-readable error.
4. Unchanged physical and reserved quantities.
5. Unchanged source documents and accepted snapshots.
6. Unchanged receipt, return and fulfilment allowances.
7. No partial movement or serial allocation.
8. Zero additional customer, supplier, drawer, tender and ledger effects.
9. No disclosure of another tenant's data.
10. Applicable translated UI explanation.

Direct database constraint tests assert database rejection and unchanged persisted state.

A failed mandatory GL posting must roll back every earlier change in the transaction, including any provisional hold consumption and counter effects.

### 9.5 PostgreSQL concurrency tests

Use a local disposable PostgreSQL instance through the existing `TEST_PG_URL` convention.

Use real independent connections and deterministic barriers. Avoid timing-only assertions.

| Race | Expected outcome |
|---|---|
| Two checkouts compete for the final carton | One `8.400 KWD` sale, one `400 INSUFFICIENT_STOCK`, closing stock zero. |
| Two receipts compete for one outstanding carton | One 24-piece receipt, one `400 UOM_RECEIPT_OVER_QUANTITY`. |
| Two invoices claim the final 144 accepted pieces | One 36.000 KWD obligation, one `400 UOM_INVOICE_OVER_QUANTITY`, 240 pieces unchanged and 60.000 KWD billed overall. |
| Two returns compete for four remaining pieces | One `1.300 KWD` refund, one `400 SALE_FULLY_RETURNED`. |
| Configuration changes during checkout | A consistent accepted factor/price pair or `409 UOM_CONFIG_STALE`. |
| Same barcode assigned concurrently | One assignment, one `409 UOM_BARCODE_DUPLICATE`. |
| Multi-item checkout overlaps reversal | Valid sequential outcome with exact stock and financial effects. |
| Opposite item input order | Deterministic item and stock locking without deadlock. |
| Cross-table barcode/PLU assignment | Exactly one effective identifier claim survives. |
| Mixed import versus configuration | One valid base per item, coherent versions, no lost change. |
| Mixed import versus checkout | One consistent accepted snapshot or stale refusal, exact stock and money. |
| Checkout versus transfer | Both stock locations reconcile with shipped quantities and reservations. |
| Checkout versus bulk adjustment | Variance and sale movements match one serial order. |
| Checkout versus stock-take completion | Count variance and sale applied once in a legal order. |
| Split void versus reissue | One reversal, one replacement and at most one live issue. Verify two pieces and 0.500 KWD on A after successful retry, B unchanged. |

No race may treat a server error, deadlock or statement timeout as an acceptable business refusal.

### 9.6 UI and end-to-end tests

Use `e2e/tests/critical/units-of-measure.spec.ts` for end-to-end interactions.

At a fixed instant spanning midnight across tenant zones, vary the tenant date format and 12/24-hour clock in both locales. Check Gregorian dates, local times and Latin digits in entry, reports and prints. For every migrated wrapper compile existing prop contracts and imports and render its public interactions against the pre-migration baseline.

Cover:

1. Configure W and WD in the item editor.
2. Purchase two cartons and receive 48 pieces.
3. Sell five pieces and verify 43 remaining.
4. Scan a carton and piece.
5. Complete a mixed-unit sale.
6. Resume a held carton.
7. Complete a layaway.
8. Confirm, partially fulfil and cancel a sales order.
9. Return individual pieces from a discounted carton.
10. Reprint the historical sale after a factor and price change.
11. Compare supplier quotes.
12. Enter a recipe and waste record.
13. Display a translated precision refusal.
14. Verify inventory reports and physical aggregation.

The responsive suite repeats affected screens at 390, 820, 1024 and 1440 px in `ar` and `en`.

Assert page overflow, table containment, touch target sizes, focus restoration, keyboard interactions, accessible names, Latin digits, currency formatting and equivalent submitted values.

---

## 10. Implementation dependencies

```text
Phase A   Database and migration
    |
Phase B   Exact conversion and shared contracts
    |
Phase C   Catalogue and barcode
    |
    +---- Phase D   Purchasing and supplier returns
    |
    +---- Phase E   Reservations and deferred sales
    |          |
    |          +---- Phase F   Checkout and customer returns
    |                     |
    +---- Phase G --------+    Restaurant and consumption integration
                          |
                     Phase H   Offline reconciliation
                          |
                     Phase I   Commercial UI
                          |
                     Phase J   Reporting and print
                          |
                     Phase K   Integrated verification
```

Independent work may proceed once its required contracts are stable. Shared files require coordinated ownership.

### Shared-file handoffs

| File or area | Coordination |
|---|---|
| `src/app/api/sales/route.ts` | Restaurant lead owns integration. Inventory supplies the tested adapter and call-site contract. |
| `src/lib/pos/split-issuance.ts` | Agree ingredient planning and final settlement boundaries with the restaurant lead. |
| `src/lib/pos/restaurant-bill*.ts` | Preserve accepted restaurant line and split contracts. |
| `src/lib/db/schema.ts` | Inventory lead integrates UOM definitions against the current PM integration head. |
| `drizzle/meta/_journal.json` | PM-controlled numbering and ordering. |
| `docs/pospay/LOCK_ORDER.md` | Update after verifying the final combined transaction paths. |

Station 6.1 does not depend on completion of Stations 6.2, 6.3 or 6.7.

---

## 11. Risks and mitigations

| Risk | Severity | Mitigation |
|---|---|---|
| Applying a factor twice | Critical | Separate commercial, exact intermediate and posted-base types. Historical stock effects consume stored base quantities directly. |
| Floating-point conversion | Critical | Decimal text, `bigint` arithmetic, exact rational intermediates and regression tests. |
| Reconstructed purchase value | Critical | Preserve original eligible commercial amounts and calculate equivalent base cost separately. |
| Duplicate receiving or invoicing | Critical | Lock original sources, persist posting evidence and validate cumulative received quantities once. |
| Over-refunding a discounted carton | Critical | Exact source-line references, physical entitlement and remaining minor-unit allocation. |
| Cross-tenant references | Critical | Forced RLS, composite FKs, explicit predicates and scope-aware reference resolution. |
| Mixed current and historical configuration | Critical | Locked revalidation, immutable snapshots and mapping versions. |
| Stock corruption during restaurant settlement | Critical | Shared consumption planning, complete lock set and existing order-level once-only guard. |
| New deadlocks | Critical | Deterministic item/mapping/stock ordering and PostgreSQL race coverage. |
| Reservation readers disagree | High | Shared hold parser and physical availability implementation across current callers. |
| Cross-table barcode collisions | High | Shared tenant namespace locks, database checks and concurrent conflict tests. |
| Legacy item creation bypasses mappings | High | Central creation path, invoker-rights compatibility trigger and deferred base constraint. |
| Incorrect historical reversal | High | Persist source lineage and posting evidence. Refuse unprovable ambiguous allocations. |
| Offline price or factor substitution | High | Extend trusted captured evidence and surface explicit reconciliation conflicts. |
| Serial counts based on commercial quantity | High | Validate against absolute physical quantities, including applicable split guards. |
| Existing fixture incompatibility | High | Replay real migrations and update fixture construction without weakening existing assertions. |
| Migration startup duration | High | Set-based backfill, appropriate indexes, local representative-volume rehearsal and PM review. |
| Inconsistent downstream reports | High | Central base-quantity projections and audit of raw aggregate consumers. |
| Shared restaurant route conflicts | High | Helper-only inventory implementation and restaurant-lead-owned route integration. |
| Mobile checkout usability | Medium | Responsive component composition, contained tables and eight-combination browser verification. |

---

## 12. Quickstart and validation

### 12.1 Prerequisites

- Current station worktree on the agreed integration revision.
- Node.js 24-compatible local environment.
- Dependencies matching the repository lockfile.
- PM-assigned migration number for the implementation.
- PGlite for persistence tests.
- Disposable local PostgreSQL only for the dedicated race suite.
- Existing local E2E configuration for browser tests.

Before implementation, read the applicable installed Next.js guides under `node_modules/next/dist/docs/`.

Do not use a shared or production database for implementation tests.

### 12.2 Focused validation

Run after the corresponding implementation phases.

```bash
npx jest --ci --runInBand src/lib/uom/__tests__
```

```bash
npx jest --ci --runInBand src/lib/db/__tests__/units-of-measure
```

```bash
npx jest --ci --runInBand src/lib/db/__tests__/schema-catalog.pglite.test.ts
```

```bash
npx jest --ci --runInBand src/lib/db/__tests__/app-user-grants.pglite.test.ts
```

```bash
npx jest --ci --runInBand src/components/uom/__tests__
```

Run the dedicated `*.pg.test.ts` suites with `TEST_PG_URL` configured for a verified disposable local database.

```bash
npx jest --ci --runInBand --testPathPatterns="uom.*\.pg\.test\.ts$"
```

Run browser verification using the project's local E2E environment.

```bash
npx playwright test e2e/tests/critical/units-of-measure.spec.ts
```

```bash
npx playwright test e2e/tests/critical/units-of-measure-responsive.spec.ts
```

### 12.3 Primary end-to-end acceptance sequence

| Step | Action | Expected result |
|---|---|---|
| 1 | Configure piece and carton mappings | `1 carton = 24 pieces` |
| 2 | Set purchase price `6.000 KWD/carton` | Equivalent cost `0.250 KWD/piece` |
| 3 | Receive two cartons | `48.000` pieces, `12.000 KWD` |
| 4 | Invoice the accepted receipt | Still 48 pieces, one `12.000 KWD` supplier obligation |
| 5 | Sell five pieces | `43.000` pieces, `1.750 KWD` revenue |
| 6 | Sell one proportional carton | `19.000` pieces, `8.400 KWD` revenue |
| 7 | Return two individual pieces | `21.000` pieces, `0.700 KWD` refund |
| 8 | Change the current carton factor to 20 | Historical carton remains 24 pieces |
| 9 | Reprint the original invoice | Original factor, quantity and price preserved |

Run the discounted carton, measured sale, serial, recipe, waste and migration cases using independent fixtures.

### 12.4 Constitutional gates

The orchestrator runs all four gates before review and after every fix round.

```bash
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

Required results:

- TypeScript completes without errors.
- ESLint reports zero errors.
- Migration numbering and journal validation pass.
- Jest passes without weakened, removed or newly suppressed coverage.
- Any suite failing under load is rerun independently and documented according to the constitution.
- Dedicated concurrency results are recorded separately from the default PGlite run.
- UI verification evidence covers all eight viewport-direction combinations.

---

## 13. Delivery and review

Follow `docs/pospay/PIPELINE.md` and Constitution VII.

| Stage | Required action |
|---|---|
| Planning | Complete `/speckit-plan` using the clarified specification. |
| Plan critique | One mandatory independent plan critique because this station affects money, inventory and tenant data. |
| Tasks | Generate `/speckit-tasks` with dependencies, file ownership and FR/AC traceability. |
| Analysis | Run `/speckit-analyze` before implementation. |
| Implementation | Use the currently verified pipeline implementation route. Implementers do not commit. |
| Tests | Independent test writer under the pipeline's model-family rules. |
| Gates | Orchestrator runs all four constitutional gates. |
| Review | Read-only reviewer from a different model family than the implementer. |
| Debate | Heavy-tier review debate under the active pipeline routing. |
| Fixes | Resolve surviving findings and rerun gates. Maximum three local rounds without further owner authority. |
| PR | Lead commits and opens the scoped PR on `pospay`. Include the data-change and reconciliation evidence. |
| GitHub review | PM requests the applicable GitHub Codex review. |
| Merge | PM controls migration numbering, freshness, integration order and merge. |
| Operations | Existing authorised post-merge read-only deployment checks remain applicable. |

Implementation and review must keep the approved station boundary intact.

### Explicit exclusions

- Inventory ledger reconstruction and valuation layers.
- Movement rounding GL mapping and posting (station 6.2, spec 025, Q7-B).
- Batch, FIFO or FEFO allocation.
- Product variants.
- Manufacturing, assembly and repacking workflows.
- Separate stock balances for unopened packages.
- Variable-weight packaging.
- Inferred density conversions.
- Chained conversion graphs.
- New accounting, tax or tender policies.
- Four-decimal physical inventory migration.
- Automatic waste stock deductions.
- New hardware protocols.
- Unrelated POS or inventory redesign.
- Historical stock rescaling.
- Production data cleanup.

## Complexity Tracking

No constitutional deviation is proposed.

The two new tenant tables have direct present-day callers. The additional snapshot, lineage, physical-counter and posting-evidence fields support historical reversibility, exact receipt processing, source-specific fulfilment and the owner's accepted conversion policies.

The `bigint` arithmetic helpers, deferred base-integrity constraint and barcode namespace coordination address requirements that existing three-decimal quantity utilities and independent unique indexes cannot enforce.
