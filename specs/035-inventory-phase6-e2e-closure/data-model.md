# Phase 6 closure data model

This is a constraint catalog for reconciliation and implementation. Baseline 0183/0184 is immutable. The 031 physical inventory describes the unmerged candidate at 7b025bd8. Other future shapes are design contracts, subject to their release gates. No SQL number is allocated here.

## Reading the catalog

The 314 constraint rows define 465 distinct citation keys, one per backticked field in the first column. Lowercase table names identify concrete database fields, except the three accounting_settings keys, which use the ORM mapping names. Capitalized names identify logical records or existing application projections. A group shares one invariant and can span several existing columns. Namespaces BatchEvent, MaterialCommand and MaterialWaste distinguish the corresponding upstream Event, Command and WasteLog extensions. The upstream tables below retain their field rules and station-local FR references. Translate logical keys once in the schema, never create a second record for an alias.

Unless explicitly optional, legacy-only, conditional or generated, fields are required for the stated operation and have no implicit default. References use UUIDs with tenant-qualified FKs to live parents, versions and positions use bigint unless specified, instants use timestamptz, civil dates use date, enum labels use checked text and evidence uses immutable typed records or validated JSONB. Store base quantities as numeric(12,3), monetary rates as numeric(14,3) and totals as numeric(16,3) unless an inherited type is specified. Use exact rationals until posting and currency minor units for allocation. Never coerce absent evidence to zero.

All new tenant rows require a tenant UUID referencing tenants, explicit tenant predicates and forced RLS. Use the station's composite PK where specified, otherwise a server UUID identity and unique (tenant, id) target for new independent rows. Validate scope, actor and branch on both ends, including reversals. Index scoped source and reverse joins. Operational history is append-only, with authorized child-first erasure. Existing tables retain keys and defaults unless explicitly extended. No new table is implied by a logical projection.

## US1 · 018 units, reservations and fulfilment

Reconcile 018 plan sections 1.1–1.11 with 0183 and the 0184 compatibility guard. Use existing units_of_measure and item_units. One active base per tenant/item, unique tenant/item/unit, partial unique active defaults by permitted use, shared tenant scan namespace. The core UnitLine mapping, codes, factor, increment, version and physical quantity form one complete snapshot for a new eligible line. Unstructured legacy evidence may lack that entire snapshot. Specialized fields follow the conditions below. A non-catalogue line follows its existing eligibility. A malformed partial snapshot fails closed.

| Field | Type and constraint |
| --- | --- |
| `ItemUnit.id`, `ItemUnit.tenantId`, `ItemUnit.itemId`, `ItemUnit.unitId` | UUID PK generated on insert, tenant FK and same-tenant item and unit. Unique (tenant, item, id) mapping target. |
| `ItemUnit.conversionFactor`, `ItemUnit.quantityIncrement` | Positive numeric(20,9) and numeric(12,4) respectively. Base factor 1. Respect exact physical precision. |
| `ItemUnit.isBase`, `ItemUnit.isActive`, `ItemUnit.version` | Boolean default false, boolean default true and positive integer default 1. Preserve a single active base under lock. |
| `ItemUnit.allowPurchase`, `ItemUnit.allowSale`, `ItemUnit.allowConsumption` | Required booleans controlling the intended use. |
| `ItemUnit.isDefaultPurchase`, `ItemUnit.isDefaultSale`, `ItemUnit.sellingPrice`, `ItemUnit.barcode` | Booleans default false requiring active eligible use when true. Optional nonnegative numeric(14,3) and nullable varchar(100) scan claim. |
| `UnitLine.itemUnitId`, `UnitLine.unitCode`, `UnitLine.baseUnitCode` | Composite tenant/item/mapping FK and two varchar(50) accepted codes, immutable. |
| `UnitLine.conversionFactor`, `UnitLine.quantityIncrement`, `UnitLine.unitVersion` | Positive numeric(20,9), numeric(12,4) and integer copied at acceptance. |
| `UnitLine.quantity`, `UnitLine.baseQuantity`, `UnitLine.pricingBaseAmount` | Exact commercial quantity at document precision and signed numeric(12,3) physical result, whole when required. Derived pricing retains numeric(14,3) basis including zero, explicit pricing has null basis. Receipt components replace generic base quantity. |
| `PurchaseOrderLine.receivedBaseQuantity`, `PurchaseOrderLine.orderedComponents` | Cumulative nonnegative physical progress bounded by ordered quantity and immutable component record for structured orders. |
| `Receipt.baseQuantityReceived`, `Receipt.baseQuantityAccepted`, `Receipt.baseQuantityRejected` | Nonnegative physical magnitudes. Accepted plus rejected equals received. |
| `Receipt.unitPrice`, `Receipt.receivedValue`, `Receipt.acceptedValue`, `Receipt.stockPosted` | Historical price and allocated totals, explicit boolean physical ownership. Null only for unverified legacy evidence. |
| `Receipt.receivedComponents`, `Receipt.acceptedComponents`, `PurchaseLine.allocatedComponents` | Ordered exact received, accepted and billed component shares. Final remainder exhausts each source. |
| `PurchaseLine.purchaseOrderItemId`, `PurchaseLine.purchaseReceiptItemId`, `PurchaseLine.originalPurchaseItemId`, `PurchaseLine.stockPosted` | Conditional same-tenant source UUIDs by conversion or return, explicit posting boolean on new eligible writes. Index active source claims by tenant and receipt line. |
| `Purchase.poCommandId`, `Purchase.poCommandActorId`, `Purchase.poCommandHash`, `Purchase.poCommandResult` | UUID key, actor UUID, text and JSONB all together for keyed PO invoices. Unique partial (tenant, PO, command) including cancelled records. |
| `StockClaim.source`, `StockClaim.warehouseId`, `StockClaim.itemId`, `StockClaim.baseQuantity`, `StockClaim.serials` | Immutable scoped source kind, line and portion. One active entitlement per source share, accessible warehouse and item, positive physical amount. Distinct eligible serial UUIDs matching whole demand for serialized items only. |
| `OrderLine.fulfilledBaseQuantity`, `SaleLine.salesOrderItemId`, `SaleLine.originalSaleItemId` | Bounded nonnegative cumulative progress, scoped UUID required for order fulfilment or return respectively. Lock actual source lines. Void restores their exact intervals. |
| `SaleLine.lineCogs`, `SaleLine.returnedCogs`, `SaleLine.measuredQuantity`, `SaleLine.measurementUnitCode` | Nonnegative issue or actual return total as applicable including measured zero. Optional measurement pair numeric(12,4) and varchar(50) when commercial quantity is one. |

Apply UnitLine to supplier quotation, purchase order, receipt, purchase, sale, layaway and sales-order items where applicable. Preserve allocations during partial billing, cancellation and permitted reversal. Layaway creation records demand only. Holds remain on approved existing readers with 018 T067 frozen. StockClaim denotes the shared availability calculation, including work orders and estimates, without creating a reservation table.

## US2 · 031 customer policy parity

The following is the required comparison surface for the provisional SQL, including existing credit_limit. Walid approved D1/D3 Option 1 and D2 Option 2 (NON-DEFAULT) on 2026-12-26; PR #413 already landed immutable migration 0188_customer_credit_tags_block.sql under interim D2 Option 1, so `customer_source_reviews` and per-source `policy_cursor` columns remain inert and forward-compatible under Constitution IV (offline Q7 manual review remains mandatory). The agreed design must be reflected together in SQL, ORM, snapshot, validations and live catalog. Do not preserve a provisional rule over a changed card. Six new tables have forced tenant policies and SELECT/INSERT for app_user, with DELETE only on tag links. Restrictive branch policies apply to operations, reviews and offline receipts. Preserve limited cursor/revision UPDATE on service appointments and waitlist. Pin function search paths to public, pg_temp.

### customers

| Field | SQL type, nullability and default or expression |
| --- | --- |
| `customers.credit_limit` | numeric(14,3) NULL |
| `customers.block_status` | text NOT NULL DEFAULT active |
| `customers.display_reason` | text NULL |
| `customers.policy_version` | bigint NOT NULL DEFAULT 0 |

### customer_policy_events

| Field | SQL type, nullability and default or expression |
| --- | --- |
| `customer_policy_events.tenant_id` | uuid NOT NULL |
| `customer_policy_events.customer_id` | uuid NOT NULL |
| `customer_policy_events.version` | bigint NOT NULL |
| `customer_policy_events.actor_id` | uuid NOT NULL |
| `customer_policy_events.request_key` | uuid NOT NULL |
| `customer_policy_events.occurred_at` | timestamptz NOT NULL DEFAULT now() |
| `customer_policy_events.reason` | text NOT NULL |
| `customer_policy_events.before` | jsonb NOT NULL |
| `customer_policy_events.after` | jsonb NOT NULL |
| `customer_policy_events.response` | jsonb NOT NULL |

### customer_tags

| Field | SQL type, nullability and default or expression |
| --- | --- |
| `customer_tags.tenant_id` | uuid NOT NULL |
| `customer_tags.id` | uuid NOT NULL DEFAULT gen_random_uuid() |
| `customer_tags.name` | text NOT NULL |
| `customer_tags.name_key` | text NOT NULL |

### customer_tag_links

| Field | SQL type, nullability and default or expression |
| --- | --- |
| `customer_tag_links.tenant_id` | uuid NOT NULL |
| `customer_tag_links.customer_id` | uuid NOT NULL |
| `customer_tag_links.tag_id` | uuid NOT NULL |

### customer_order_operations

| Field | SQL type, nullability and default or expression |
| --- | --- |
| `customer_order_operations.tenant_id` | uuid NOT NULL |
| `customer_order_operations.branch_id` | uuid NOT NULL |
| `customer_order_operations.actor_id` | uuid NOT NULL |
| `customer_order_operations.request_key` | uuid NOT NULL |
| `customer_order_operations.kind` | text NOT NULL |
| `customer_order_operations.source_id` | uuid NOT NULL |
| `customer_order_operations.customer_id` | uuid NULL |
| `customer_order_operations.revision` | bigint NOT NULL |
| `customer_order_operations.binding` | jsonb NOT NULL |
| `customer_order_operations.result` | jsonb NOT NULL |
| `customer_order_operations.invoice_id` | uuid NULL |
| `customer_order_operations.inverse_of` | uuid NULL |
| `customer_order_operations.sales_orders_id` | uuid NULL GENERATED ALWAYS AS (CASE WHEN kind = 'sales-orders' THEN source_id END) STORED |
| `customer_order_operations.work_orders_id` | uuid NULL GENERATED ALWAYS AS (CASE WHEN kind = 'work-orders' THEN source_id END) STORED |

### customer_source_reviews

| Field | SQL type, nullability and default or expression |
| --- | --- |
| `customer_source_reviews.tenant_id` | uuid NOT NULL |
| `customer_source_reviews.branch_id` | uuid NULL |
| `customer_source_reviews.actor_id` | uuid NOT NULL |
| `customer_source_reviews.request_key` | uuid NOT NULL |
| `customer_source_reviews.kind` | text NOT NULL |
| `customer_source_reviews.source_id` | uuid NOT NULL |
| `customer_source_reviews.customer_id` | uuid NOT NULL |
| `customer_source_reviews.event_version` | bigint NOT NULL |
| `customer_source_reviews.reason` | text NOT NULL |
| `customer_source_reviews.decision` | text NOT NULL |
| `customer_source_reviews.occurred_at` | timestamptz NOT NULL DEFAULT now() |
| `customer_source_reviews.expected_revision` | bigint NOT NULL |
| `customer_source_reviews.revision` | bigint NOT NULL |
| `customer_source_reviews.payload` | jsonb NOT NULL |
| `customer_source_reviews.response` | jsonb NOT NULL |
| `customer_source_reviews.sales_orders_id` | uuid NULL GENERATED ALWAYS AS (CASE WHEN kind = 'sales-orders' THEN source_id END) STORED |
| `customer_source_reviews.work_orders_id` | uuid NULL GENERATED ALWAYS AS (CASE WHEN kind = 'work-orders' THEN source_id END) STORED |
| `customer_source_reviews.held_sales_id` | uuid NULL GENERATED ALWAYS AS (CASE WHEN kind = 'held-sales' THEN source_id END) STORED |
| `customer_source_reviews.restaurant_orders_id` | uuid NULL GENERATED ALWAYS AS (CASE WHEN kind = 'restaurant-orders' THEN source_id END) STORED |
| `customer_source_reviews.appointments_id` | uuid NULL GENERATED ALWAYS AS (CASE WHEN kind = 'appointments' THEN source_id END) STORED |
| `customer_source_reviews.service_appointments_id` | uuid NULL GENERATED ALWAYS AS (CASE WHEN kind = 'service-appointments' THEN source_id END) STORED |
| `customer_source_reviews.service_waitlist_entries_id` | uuid NULL GENERATED ALWAYS AS (CASE WHEN kind = 'waitlist' THEN source_id END) STORED |
| `customer_source_reviews.layaways_id` | uuid NULL GENERATED ALWAYS AS (CASE WHEN kind = 'layaways' THEN source_id END) STORED |
| `customer_source_reviews.reservations_id` | uuid NULL GENERATED ALWAYS AS (CASE WHEN kind = 'reservations' THEN source_id END) STORED |

### pos_offline_policy_receipts

| Field | SQL type, nullability and default or expression |
| --- | --- |
| `pos_offline_policy_receipts.tenant_id` | uuid NOT NULL |
| `pos_offline_policy_receipts.branch_id` | uuid NOT NULL |
| `pos_offline_policy_receipts.device_id` | uuid NOT NULL |
| `pos_offline_policy_receipts.generation_id` | uuid NOT NULL |
| `pos_offline_policy_receipts.customer_id` | uuid NOT NULL |
| `pos_offline_policy_receipts.grant_id` | uuid NOT NULL |
| `pos_offline_policy_receipts.policy_version` | bigint NOT NULL |
| `pos_offline_policy_receipts.high_water` | bigint NOT NULL |
| `pos_offline_policy_receipts.receipt` | jsonb NOT NULL |

### sales_orders

| Field | SQL type, nullability and default or expression |
| --- | --- |
| `sales_orders.policy_cursor` | bigint NOT NULL DEFAULT 0 |
| `sales_orders.credit_revision` | bigint NOT NULL DEFAULT 0 |
| `sales_orders.credit_held` | numeric(14,3) NOT NULL DEFAULT 0 |
| `sales_orders.credit_currency` | text NULL |

### work_orders

| Field | SQL type, nullability and default or expression |
| --- | --- |
| `work_orders.policy_cursor` | bigint NOT NULL DEFAULT 0 |
| `work_orders.credit_revision` | bigint NOT NULL DEFAULT 0 |
| `work_orders.credit_held` | numeric(14,3) NOT NULL DEFAULT 0 |
| `work_orders.credit_currency` | text NULL |

### held_sales

| Field | SQL type, nullability and default or expression |
| --- | --- |
| `held_sales.policy_cursor` | bigint NOT NULL DEFAULT 0 |
| `held_sales.policy_revision` | bigint NOT NULL DEFAULT 0 |

### restaurant_orders

| Field | SQL type, nullability and default or expression |
| --- | --- |
| `restaurant_orders.policy_cursor` | bigint NOT NULL DEFAULT 0 |
| `restaurant_orders.policy_revision` | bigint NOT NULL DEFAULT 0 |

### appointments

| Field | SQL type, nullability and default or expression |
| --- | --- |
| `appointments.policy_cursor` | bigint NOT NULL DEFAULT 0 |
| `appointments.policy_revision` | bigint NOT NULL DEFAULT 0 |

### service_appointments

| Field | SQL type, nullability and default or expression |
| --- | --- |
| `service_appointments.policy_cursor` | bigint NOT NULL DEFAULT 0 |
| `service_appointments.policy_revision` | bigint NOT NULL DEFAULT 0 |

### service_waitlist_entries

| Field | SQL type, nullability and default or expression |
| --- | --- |
| `service_waitlist_entries.policy_cursor` | bigint NOT NULL DEFAULT 0 |
| `service_waitlist_entries.policy_revision` | bigint NOT NULL DEFAULT 0 |

### layaways

| Field | SQL type, nullability and default or expression |
| --- | --- |
| `layaways.policy_cursor` | bigint NOT NULL DEFAULT 0 |
| `layaways.policy_revision` | bigint NOT NULL DEFAULT 0 |

### reservations

| Field | SQL type, nullability and default or expression |
| --- | --- |
| `reservations.policy_cursor` | bigint NOT NULL DEFAULT 0 |
| `reservations.policy_revision` | bigint NOT NULL DEFAULT 0 |

### Existing offline index participants

| Field | Existing type and index role |
| --- | --- |
| `pos_offline_credit_allocations.tenant_id`, `pos_offline_credit_allocations.branch_id`, `pos_offline_credit_allocations.device_id`, `pos_offline_credit_allocations.generation_id`, `pos_offline_credit_allocations.customer_id`, `pos_offline_credit_allocations.grant_id` | Six required UUIDs in the policy_grant_key unique index, preserving the full allocation ownership tuple for receipt references. |
| `pos_offline_action_events.tenant_id`, `pos_offline_action_events.action_id`, `pos_offline_action_events.event_type` | Required tenant UUID, nullable action UUID and required varchar(50) type. Supply the action identity for an honored-sale alert. Verify the scoped partial unique index and one-alert application invariant together. |

### Keys and relationship inventory

Each of the six new relations has its own tenant_id FK to tenants(id). In the following table T stands for tenant_id. Every tuple starts with T, even for a nullable reference. FK counts include that direct tenant FK. Uniques exclude PKs and standalone indexes.

| Relation | Composite PK after T | Unique constraints after T | Further FKs and counts |
| --- | --- | --- | --- |
| customer_policy_events | customer_id, version | actor_id + request_key | customer and actor to customers and users. 3 total. |
| customer_tags | id | name_key | 1 total. |
| customer_tag_links | customer_id, tag_id | None | customers and customer_tags by ID. 3 total. |
| customer_order_operations | actor_id, request_key | (kind, source_id, revision), (invoice_id), (inverse_of), (kind, source_id, invoice_id) | (kind, source_id, inverse_of) to its own invoice tuple, (branch_id, invoice_id) to sales by branch and ID, customer, actor, branch and two generated source FKs. 8 total. |
| customer_source_reviews | actor_id, request_key | kind + source_id + customer_id + event_version | actor, branch, (customer_id, event_version) to policy event and nine generated source FKs. 13 total. |
| pos_offline_policy_receipts | device_id, generation_id, customer_id, policy_version | None | Full branch/device/generation/customer/grant tuple to pos_offline_credit_allocations. 2 total. |

All 11 generated UUIDs reference the corresponding source table by (T, id). Require source buyer and site equality on insert, even for nulls. Derive sales-order branch from warehouse. Layaways and reservations use null site. Retain historical identity after reassignment. A mismatch raises CUSTOMER_SOURCE_MISMATCH. Reconfirm branchless visibility under the restrictive policy with two roles.

**14 standalone indexes**. Nine unique policy_owner_ indexes on (T, id), one per cursor-bearing source. Two held_ partial indexes on (T, customer_id) for positive credit_held. customer_tag_search covers (T, tag_id, customer_id). Unique policy_grant_key on (T, branch_id, device_id, generation_id, customer_id, grant_id). Unique customer_alert_once on (T, action_id) only for customer_block_sale_honored.

### CHECK inventory and state transitions

| Scope | Count | Required predicates |
| --- | ---: | --- |
| customers | 3 | Nonnegative version. Active requires null display reason, full or credit_only requires contact_management or payment_review under D3. Nullable existing limit otherwise nonnegative and finite, preserve NOT VALID legacy range treatment. |
| policy events | 4 | Positive version. Reason 1–500 with no surrounding whitespace. Valid before/after objects for previous/current version differing beyond version. Response equals after with at most the CREDIT_EXPOSURE_ABOVE_LIMIT warning. |
| tags | 2 | NFC display name 1–64, trimmed, no control characters or edge whitespace. Stored key equals NFC of Unicode casefold under pg_unicode_fast. |
| order operations | 5 | Kind sales-orders or work-orders. Positive revision. At most one invoice/inverse. Binding object includes operation, expectedRevision equal to prior revision string and fingerprint. Result object includes matching revision string, status, body, intervals, before, after, currency, deferred and stock. |
| source reviews | 7 | One of the nine generated kinds above. Trimmed reason 1–500. Decision resume or cancel. Nonnegative expected revision. Resulting revision equals expected plus one. Separate object checks on payload and response. |
| nine source tables | 18 | Two nonnegative checks per source, one for policy cursor and one for the applicable revision. |
| two order tables | 2 | One combined check on each. Finite nonnegative held money. Positive requires customer and currency. Any non-null currency requires GCC precision and eligible status. Sales orders confirmed or partially_fulfilled. Work orders confirmed, in_progress or completed and no sale_id. |
| offline receipts | 3 | Nonnegative version and high water. Object receipt includes snapshot, prefixDigest, previous and acknowledgment. |

Policy snapshots have exactly creditLimit (null or decimal string with 1–11 integer digits and three fractional digits), blockStatus, displayReason and policyVersion as a decimal string with the same status coupling. Restrict credit currency to KWD/BHD/OMR or SAR/AED/QAR, the latter three rounded to two decimals. Compare 44 added CHECKs to the 327 baseline before any intervening migrations. Compare normalized definitions as well as counts. The expected 25 new defaults are three on new tables, two on customers, eighteen cursor/revision defaults and two held amounts. Confirm six composite PKs, seven uniques and thirty FKs.

### Logical customer evidence

These application aliases and additional signed completion fields follow [031](../031-customer-credit-tags-block/data-model.md). A confirmation holds remaining unpaid price. Invoice replaces the corresponding share under the customer lock. Cancellation releases it. Do not initialize historic commitments by guessing.

| Field | Inherited constraint from [031](../031-customer-credit-tags-block/data-model.md) |
| --- | --- |
| `Customer.creditLimit` | Existing `customers.credit_limit`, nullable numeric(14,3). New values are nonnegative, at most 11 integer digits, validated at company currency precision. Null means unlimited ordinary credit. No legacy rewrite. |
| `Customer.blockStatus` | Required `active` (default), `credit_only` or `full`. Company-wide. |
| `Customer.displayReason` | Nullable approved code. Null exactly for active. Blocked values are `contact_management` or `payment_review`. Translate by code. No free text. |
| `Customer.policyVersion` | Required bigint starting at 0, increment by one per committed policy change. Transport as a decimal string. |
| `PolicyEvent.customerId` | Required tenant customer FK. Retain through customer archival. |
| `PolicyEvent.version` | Positive resulting policy version. |
| `PolicyEvent.actorId` | Required authenticated actor in the same tenant. |
| `PolicyEvent.reason` | Private, trimmed, 1–500 Unicode code points. Required even on unblock and limit clear. |
| `PolicyEvent.before`, `PolicyEvent.after` | Required immutable snapshots of the four policy fields above with the same domain constraints. Require a material change and one version step. |
| `PolicyEvent.occurredAt` | Required server timestamp with time zone. |
| `PolicyEvent.requestKey` | Required UUID. Compare normalized operation, target, actor and payload on retries. |
| `PolicyEvent.response` | Required immutable allowlisted 200 body including resulting policy, version and original warning or its absence. Never recompute on replay. |
| `SalesOrder.creditHeld`, `WorkOrder.creditHeld` | Required numeric(14,3), nonnegative, default 0.000. Current remaining deferred amount on the source header. Positive only for a named customer and a live confirmed commitment. |
| `SalesOrder.creditCurrency`, `WorkOrder.creditCurrency` | Nullable tenant GCC currency. Required whenever a commitment is assessed, including zero deferred. Null with zero held for drafts, legacy unassessed and closed orders. Never convert a stale currency implicitly. |
| `SalesOrder.creditRevision`, `WorkOrder.creditRevision` | Nonnegative bigint, default 0. Advance exactly once per effective source mutation including lines, fulfillment, review, cancellation and void. Return as decimal string. |
| `OrderOperation.requestKey` | Required UUID, unique per tenant and actor across order adapters. |
| `OrderOperation.binding` | Required immutable tenant, branch, actor, source kind/ID, buyer, operation, expected revision and canonical request fingerprint. |
| `OrderOperation.result` | Required resulting revision and replayable status/body, invoice ID where billed, exact line intervals, pre/post holds, currency, deferred share and stock reservation deltas. Void references original fulfillment uniquely. |
| `Source.policyCursor` | Required nonnegative bigint per bound customer. Initialize at policy version on creation or permitted attachment under lock. Legacy default 0 predates new events. Advance on authorized resume or cancellation. Never reset past an unresolved event on edit, reassignment or reopening. [Inert in immutable 0188 under 2026-12-26 D2 Option 2; not used for online progression — offline Q7 review remains mandatory] |
| `Source.revision` | Required nonnegative bigint starting at 0, logical alias of the order credit revision where present. |
| `ReviewDecision.target` | Required tenant-qualified source kind, ID, customer and applicable event version. Unique together. Use source-specific FKs to retained sources and enforce the event FK. [Inert in immutable 0188 under 2026-12-26 D2 Option 2; not used for online progression — offline Q7 review remains mandatory] |
| `ReviewDecision.record` | Required immutable actor, server time, reason (trimmed 1–500 code points), resume or cancel, expected and resulting revisions, UUID request key, normalized payload and response. Unique key per tenant and actor. [Inert in immutable 0188 under 2026-12-26 D2 Option 2; not used for online progression — offline Q7 review remains mandatory] |
| `Notice.policyVersion` | Nonnegative policy version per scoped customer in the device's installed snapshot, bound to device, generation, customer and grant. |
| `Notice.highWater` | Nonnegative last finalized action sequence at installation, 0 for empty. Multiple notices may share it. Never consumes an action number. |
| `Notice.receipt` | Required authenticated snapshot and prefix digest, previous receipt binding and server acknowledgment state. Unique by tenant, installation, generation, customer and installed version. Retain local and server copies through reconciliation and recovery. |
| `Completion.policyVersion` | Nonnegative installed version recorded at finalization in the immutable action, bound to the same customer and original allocation. |
| `Completion.sequence` | Existing positive device sequence of the finalized sale, never the draft's opening sequence. |
| `Tag.id` | Required ID of `customer_tags`, unique with tenant. |
| `Tag.name` | Required trimmed display label, 1–64 Unicode code points after NFC normalization. Reject control characters. |
| `Tag.nameKey` | Required server-generated NFC, trimmed, case-folded name. Unique per tenant, with one normalization routine for writes and queries. |
| `CustomerTag.customerId`, `CustomerTag.tagId` | Required same-tenant FKs on `customer_tag_links`. Primary key (tenant, customer, tag), reverse search index (tenant, tag, customer). |

## US3 · 025 ledger and account 5910

Extend the existing stock key (tenant, warehouse, item). Preserve idx_warehouse_stock_unique. Use prepareStockPosting and postStockMovement in `src/lib/inventory/stock-posting.ts`. A nonzero ordinary effect advances the locked position by one and sets the balance to previous balance plus signed effect. A zero cutover opening is the sole zero exception. Preserve earlier rows without reconstructing running balances.

| Field | Type and constraint |
| --- | --- |
| `warehouse_stock.ledger_position` | Required bigint default 0. Migrated keys start at 1. Advance atomically with the authoritative stock balance. |
| `stock_take_items.expected_ledger_position` | Nullable bigint. Leave NULL for pre-ledger or untrusted historical counts. Capture the position with expected quantity for a fresh count. A missing or changed position requires refresh and recount before completion, even if quantity matches. |
| `stock_movements.is_legacy`, `stock_movements.opening_origin` | Boolean default false. Nullable varchar(20) cutover, item_creation or item_import for opening_balance only. One authoritative opening per key at first position. |
| `stock_movements.posting_position`, `stock_movements.balance_after`, `stock_movements.base_unit_code` | Positive bigint unique within key, numeric(12,3) and varchar(50). Require warehouse and all three for authoritative entries. |
| `stock_movements.type`, `stock_movements.quantity`, `stock_movements.posting_key` | in/out positive magnitudes, adjustment signed. Tenant-unique non-null text posting identity for ordinary postings. Include stable source line discriminator. |
| `stock_movements.source_line_id`, `stock_movements.purchase_receipt_id`, `stock_movements.reverses_movement_id` | UUIDs when applicable. W12 composite tenant/receipt/line FK, one incoming owner per posted receipt line. Reversals reference scoped original. Index both source and reversal. |
| `purchase_receipt_items.posted_base_quantity` | Exact nonnegative numeric(12,3), zero for explicitly unposted, null only if unknown. Check ownership and quantity at commit. |
| `stock_movements.valuation_currency`, `stock_movements.valuation_amount`, `stock_movements.rounded_stock_value`, `stock_movements.rounding_difference` | GCC varchar(3) and three numeric(16,3) amounts. A and V nonnegative, D = direction × (V − A). Legacy null, opening amounts zero. |
| `stock_movements.valuation_basis_amount`, `stock_movements.valuation_basis_quantity` | Nonnegative exact source amount and positive physical denominator on valued ordinary effects, absent on opening and legacy. |
| `items.basis_amount`, `items.basis_quantity`, `items.basis_version`, `items.issued_thousandths` | Reuse equivalent basis, positive quantity, bigint version and numeric(38,0) cursor starting at 0 on each version. Save issue interval. |
| `accounting_settings.defaultStockRoundingDifferencesAccountId`, `accounting_settings.defaultStockAccountId` | Composite tenant/account UUID FKs. The new default_stock_rounding_differences_account_id is nullable. Preserve the existing Inventory mapping. Require both for nonzero pairs. Active distinct same-currency postable expense 5910 under 5000 and Inventory asset. |
| `stock_movements.rounding_account_id`, `stock_movements.rounding_stock_account_id` | Scoped UUID pair exactly when D is nonzero. No fallback to another expense or number lookup. |
| `RoundingLeg.voucherType`, `RoundingLeg.voucherId`, `RoundingLeg.accountId` | stock_rounding, movement UUID and account UUID. Partial unique tenant/voucher/account. Deferred two-way check for exactly two opposite equal legs when needed, otherwise none. |
| `stock_purchase_deletion_refs.tenant_id`, `stock_purchase_deletion_refs.purchase_id`, `stock_purchase_deletion_refs.purchase_no` | Tenant FK and durable original UUID and document number. No cascading purchase FK. |
| `stock_purchase_deletion_refs.source_movement_id`, `stock_purchase_deletion_refs.reversal_movement_id` | Scoped movement FKs, nullable for billing-only source or absent compensation respectively. |
| `stock_purchase_deletion_refs.purchase_item_id`, `stock_purchase_deletion_refs.purchase_order_item_id`, `stock_purchase_deletion_refs.purchase_receipt_item_id` | Applicable UUID snapshots. Null-safe uniqueness per tenant, deleted purchase line, source and compensation association. |
| `stock_purchase_deletion_refs.allocated_quantity`, `stock_purchase_deletion_refs.allocated_amount`, `stock_purchase_deletion_refs.deleted_by`, `stock_purchase_deletion_refs.deleted_at` | Base quantity, company amount, authorized actor UUID and instant. |
| `StockAudit.tenantId`, `StockAudit.auditId`, `StockAudit.status`, `StockAudit.completedAt`, `StockAudit.counts`, `StockAudit.truncated` | stock_audit_runs composite tenant UUID/audit text PK. State, completion instant at finish, nonnegative total/category/severity/stored detail counts and boolean truncation marker. Link ai_alerts by scoped audit ID. |

Positive D debits Inventory and credits 5910. Negative D reverses sides. Validate pair even when ordinary auto-post is off. Refuse missing mapping with 409 STOCK_ROUNDING_ACCOUNT_UNAVAILABLE. Use additive chart provisioning and explicit mapping. No 018 GL change.

## US4 · 026 batches and expiry

Extend item_batches. Add batch_allocations, batch_state and batch_events. Use unique operational key plus normalized known number according to the exact database comparison below, one unknown and one deficit per key where applicable. Enforce composite scoped position/movement FKs. Index eligible positions by key, expiry, first receipt and stable ID. Unique movement/ordinal within tenant. Serialize activation and replay under the same stock key.

| Field | Inherited constraint from [026](../026-batches-expiry/data-model.md) |
| --- | --- |
| `Key.tenantId` | Authenticated tenant UUID. Never derived from the submitted lot. |
| `Key.itemId` | Same-tenant stock product, batch tracking active for postings. |
| `Key.warehouseId` | Same-tenant accessible warehouse matching the document branch. Only non-operational legacy evidence can lack a location. |
| `Position.kind` | `known`, `unknown`, `deficit` or `legacy`. Legacy is excluded from posting and totals. One operational system position per key and kind. System labels are reserved. |
| `Position.batchNumber` | Known number trimmed, 1–100 characters, unique by key and database `lower(btrim(batch_number))` among known lots. Compare using the same database expression. Retain original spelling. |
| `Position.expiryDate` | Gregorian SQL date mandatory for known positions. Null on system positions. Once established, immutable. Preserve legacy input as evidence. |
| `Position.manufacturingDate` | Optional Gregorian date at or before expiry. Required to derive a missing expiry with positive integral shelf life. |
| `Position.currentQuantity` | Exact numeric(12,3) in base units, nonnegative known/unknown and nonpositive deficit. Initial quantity is immutable opening evidence. Never overwrite legacy claims. |
| `Position.status` | Keep active, quarantine, expired and consumed. Derive effective depletion from zero and expiry from civil date. Keep quarantine separately visible even on expiry or depletion. Returning quantity cannot release quarantine. |
| `Position.firstReceiptAt` | First accepted physical receipt time per position. For activation use verified receipt time or recorded activation instant. Metadata-only rows wait for first stock. Use UUID for final ties. |
| `Serial.positionId` | Extend `item_serial_numbers` with a scoped position reference for on-hand tracked serials. Follow the physical unit through transfer, return and loss. Preserve the origin in evidence. |
| `Position.operationalTenantId` | Generated UUID equal to the owning tenant for operational rows and NULL only for legacy. |
| `Position.legacyReason` | Required classification reason on disputed legacy claims. Do not disclose foreign IDs in review results. |
| `Allocation.movementId` | Required same-key 6.2 movement. Signed children sum exactly to the movement effect. Pre-activation history is exempt. |
| `Allocation.positionId` | Required same-key operational position at posting. |
| `Allocation.ordinal` | Positive integer in allocation order within one movement. |
| `Allocation.delta` | Nonzero signed numeric(12,3) base effect in the direction of the parent. |
| `Allocation.balanceAfter` | Exact numeric(12,3) position quantity immediately after this effect, before any subsequent reclassification. |
| `Allocation.mode` | `automatic`, `explicit`, `source`, `receipt`, `adjustment` or `deficit`. Unknown use is identified by position kind. |
| `Allocation.choice` | For explicit picks, retain choosing actor UUID, time, requested position and quantity. Keep posting actor and time separately. Never trust client attribution. |
| `Allocation.originalId` | Same-tenant original allocation required for linked effects with traceable allocation origin. A pre-activation transfer uses its verified `BatchEvent.sourceBridge` when no original batch child exists. Validate item and operation, including cross-warehouse transfer legs. Bound by remaining source share. Historical returns retain document identity without inventing an allocation. |
| `State.activationPosition` | 6.2 posting position at successful cutover, or zero before a new opening. No guessed legacy balances. Retain each activation boundary and closing event when tracking is disabled. |
| `State.revision` | Monotone bigint across all activation intervals, advanced once per standalone event group under the stock lock, including activation, closure, composition and status changes. A count saves both versions together. |
| `State.phase` | `active`, `conflict` or `inactive`. Only active permits ordinary tracked posting. Keep locationless conflicts on legacy evidence for item-level review. |
| `BatchEvent.evidence` | Immutable actor or migration origin, timestamp, reason, source identity, relevant positions, before/after quantities or statuses and revision. Moves between positions have equal and opposite effects. Link deficit settlement to both contributing allocations where present and its later unwind. |
| `BatchEvent.postingPosition` | Nonnegative bigint. Last applied 025 position under this key's lock at the event, zero for an implicit opening. Immutable. |
| `BatchEvent.ordinal` | Positive integer, contiguous within a revision. Unique (tenant, item, warehouse, revision, ordinal). |
| `BatchEvent.branchId` | Immutable authorised warehouse branch UUID at occurrence, same tenant. Preserve an explicitly company-only unassigned scope if permitted by 025. Never resolve a historical stamp from current ownership. |
| `BatchEvent.settlement` | Required on match or release only. Same-key deficit allocation or opening event, incoming allocation, positive numeric(12,3) magnitude and action. A release references the exact match and compensating child. Sum of live releases cannot exceed the match. |
| `BatchEvent.sourceBridge` | For a verified pre-activation shipment only, immutable tenant, transfer line, source posting, original lot identity, dates, positive exact shipped quantities and applicable serial IDs. Unique per source leg and share. Receipt or cancellation consumes each entitlement once. |
| `Line.batchIntent` | Optional validated ordered lot inputs or picks with actor and revision. Absence on sale means automatic. A receipt without stock posting retains validated input with zero posted quantity. |
| `Reservation.shares` | For a reserved tracked line, scoped position IDs with positive exact quantities summing to the owned reservation. Store bound shares with the source line under its source lock. Automatic commitments derive provisional shares at read and locked fulfilment. No new row lock at 11c.1. Release once. |
| `Count.batchSnapshot` | Per-key immutable count reference with ledger position, revision and per-position expected amounts. Actual counted amounts must be nonnegative and sum to the submitted physical total. |

Apply FEFO through the local expiry day. A permissioned override still requires eligibility. Return 409 BATCH_EXPIRED on the next local day. Retain unknown stock last with visible nonblocking warning. Reconcile signed allocation totals to parent effects and verify stored balances in posting and event order.

## US5 · 027 waste and account 5500

Extend waste_log. Add waste_commands, waste_contributions and restaurant_order_item_void_shares. Use unique scoped command/ordinal and parent/offset identities. Protect posted amounts with scoped movement and GL FKs and retain action replay after the transient request cache expires.

| Field | Inherited constraint from [027](../027-waste-stock/data-model.md) |
| --- | --- |
| `WasteLog.kind` | Required for new events. Values `manual`, `return`, `kitchen`, `reclassification`, `reversal`. Existing rows alone receive `legacy` during cutover. No application default to legacy. |
| `WasteLog.operationKey` | Durable command identity scoped to company and operation family, linked to actor and accepted fingerprint. Required on new events. |
| `WasteLog.ordinal` | Non-negative, unique within the scoped command. Together with the command key identifies one immutable outcome line. |
| `WasteLog.warehouseId` | Required for new events. Match the movement or prior consumption location. |
| `WasteLog.branchId` | Authoritative warehouse branch, using the inherited branchless policy where applicable. Never infer a legacy location. |
| `WasteLog.quantity` | Positive entered magnitude, exact `numeric(12,4)` for manual input. For linked rows use inherited source quantity or exact grouped physical magnitude. Widen storage losslessly to `numeric(13,4)` to fit all `numeric(12,3)` movements. Keep the manual range. |
| `WasteLog.physicalQuantity` | Positive exact `numeric(12,3)` disposed or compensated magnitude for new events. Reclassification references previously consumed quantity with zero new movement. Preserve 018 exact intermediate base quantity separately. |
| `WasteLog.reason` | Widen to varchar(500). Preserve legacy verbatim. For kitchen and reclassification copy the exact validated parent reason (1–500). Otherwise require trimmed 1–100 on new entries. |
| `WasteLog.notes` | Optional, at most 5,000 characters. |
| `WasteLog.costAmount` | Non-negative historical magnitude in company currency, widen to `numeric(16,3)`. Required for new entries. Legacy null stays unknown. Sign comes from event kind. |
| `WasteLog.movementId` | Unique scoped 025 movement for each physical event. Absent for legacy and reclassification. Classify the signed `adjustment` by the linked event kind and reason. Link the disposal, with the original receipt retained through the return line. |
| `WasteLog.reversesId` | Unique scoped reference from reversal to a manual entry only. Match entire quantity, location, cost and original movement. |
| `WasteLog.replacementForId` | Optional unique scoped link from a new manual entry to an authorised reversal. No changes to prior events. |
| `WasteLog.accountingState` | `posted`, `zero`, `suppressed` or `legacy`. Posted events require one balanced ordinary voucher with original account IDs and period. Rounding belongs exclusively to the movement. |
| `WasteLog.operationalTenantId` | Generated NULL only for legacy, otherwise tenant ID. Use MATCH SIMPLE composite references to tenant-qualified parents with required non-null IDs on new events. |
| `WasteLog.legacyReferenceIssue` | Migration-only unresolved item, unit or actor classification, nullable when clean. Preserve original IDs without linking to foreign data. |
| `WasteLog.expenseEntryId` | Unique tenant-qualified GL expense leg for posted waste or reversal only. Use the existing Stock Adjustment (`5500`) mapping under FR-033 and its original leg for reversals. Match voucher, signed amount, account, currency, date and cost center. Exclude counterpart and 5910. |
| `WasteCommand.key` | Required canonical UUID, unique with tenant and existing operation scope. No actor, resource or disposition partition of that uniqueness. |
| `WasteCommand.fingerprint` | Required canonical intent hash under FR-048, including method, route IDs, version and ordered share inputs. |
| `WasteCommand.action` | Required immutable actor and membership binding, parent operation, order type where applicable, origin and destination scopes, register, cancellation, hasSent, last-line, made/waste and picker predicates derived by the server. |
| `WasteCommand.outcome` | Required accepted status and immutable result or scoped references sufficient to reconstruct the original IDs, quantities, amounts, warnings and links. No credentials. Protect both scopes and reproject on read. |
| `SaleItem.disposition` | `restock` or `waste` on eligible new physical return lines. Omission means restock. Preserve null on historical and unrelated lines. Unique scoped return-line link on its waste event. |
| `WithdrawalShare.withdrawalId` | Required scoped FK to one `restaurant_order_item_voids` parent. Keep `void_correction` unique and selling amount on that parent. No historical children inferred. |
| `WithdrawalShare.offset` | Integer ≥ 0, unique per tenant and parent. Starts a half-open interval in the projected take mapped to original portions. |
| `WithdrawalShare.quantity` | Positive integer. Ordered intervals must tile [0, parent quantity) exactly once at commit. |
| `WithdrawalShare.decision` | Required `made_and_thrown_away` or `not_made` for each new interval. |
| `WasteContribution.withdrawalShareId` | Required scoped FK in `waste_contributions` to a made child only. Unique per child, ingredient and source allocation ordinal. Require exact coverage of each made child's demand across grouped events. |
| `WasteContribution.consumptionId` | Scoped ingredient cost allocation FK only for reclassification. Validate live, non-overlapping portion claims against its original issue and remaining quantity and cost. |
| `WasteContribution.share` | Exact positive rational ingredient contribution with positive denominator and source portion evidence. Sum must equal the event magnitude before posting. Allocate historical cost by cumulative differences with final residual exhaustion. |
| `IngredientCost.source` | Required scoped issue movement, order, line, recipe version, ingredient and original portion interval with kitchen allocation and split ancestry where applicable. Unique per issue and source share. |
| `IngredientCost.warehouseId` | Required resolved tenant warehouse matching the original movement and branch. |
| `IngredientCost.quantity` | Positive exact rational base contribution. Shares must exhaust grouped physical quantity. |
| `IngredientCost.amount` | Non-negative numeric(16,3) in company currency. Allocate by cumulative contribution, with final residual. Sum exactly to movement A. |
| `IngredientCost.policy` | Required original `posted`, `suppressed` or `zero` with posting-setting snapshot. Zero requires proven zero cost. |
| `IngredientCostLeg.allocationId` | Required scoped allocation FK. Each link identifies the affected portion interval and amount. Cap cumulative live claims by the original allocation. |
| `IngredientCostLeg.kind` | Recognition, commercial reversal, retention, reclassification or physical compensation. Link each successor to its predecessor and causal document. A reversal can be restored once. |
| `IngredientCostLeg.voucher` | Required immutable tenant voucher and debit/credit entry references, original accounts, currency, period and cost center for each posted leg. Unique per allocation, effect and source share. No legs for suppressed or zero cost. |
| `accounting_settings.defaultStockAdjustmentAccountId` | Tenant-qualified account UUID, required for applicable ordinary waste expense to the existing 5500 Stock Adjustment. Physical residuals still use 5910. |

A standalone correction links original, full reversal and separate replacement. Classify each sent portion before consuming or retaining its cost. Scope cost reads and exports to viewReports plus normal surface permission.

## US6 · 028 FIFO cost and adjustments

Use the [028 persistence contract](../028-fifo-cogs/plan.md) for fifo_boundaries, fifo_layers, fifo_allocations, fifo_deficits, fifo_settlements and fifo_cost_adjustments. The following names are logical shapes for their required evidence. Each immutable row has a tenant-qualified identity and either a stamped 025 movement or event-time warehouse and branch scope. Validate both endpoints of permitted cross-key transfers.

| Field | Type and constraint |
| --- | --- |
| `FifoBoundary.key`, `FifoBoundary.position`, `FifoBoundary.at`, `FifoBoundary.quantity` | Unique tenant/warehouse/item tuple, last legacy bigint position, activation instant and signed balance including zero. |
| `FifoBoundary.basis`, `FifoBoundary.anchor`, `FifoBoundary.prefixes`, `FifoBoundary.transit` | Immutable valuation version and A/V totals, item anchor, exact allocation cursors and outstanding transit reconciliation. Preserve live and settled batch histories. |
| `FifoLayer.origin`, `FifoLayer.ordinal`, `FifoLayer.priority`, `FifoLayer.position` | Opening, acquisition, restock or destination source and integer ordinal unique per key/event. Index key, priority class, position, ordinal and UUID. Original return goes first. |
| `FifoLayer.quantity`, `FifoLayer.ratio`, `FifoLayer.amounts`, `FifoLayer.parentInterval` | Positive exact segment, integer numerator and positive denominator, nonnegative A/V amounts, scoped original interval when derived. |
| `FifoAllocation.movementId`, `FifoAllocation.ordinal`, `FifoAllocation.interval`, `FifoAllocation.owner` | Unique tenant/movement/ordinal. Positive bounded interval. One scoped owner including split, transfer leg or issue line. Index source, movement and transfer. |
| `FifoAllocation.kind`, `FifoAllocation.amounts`, `FifoAllocation.inverseOf` | Consumed, restored, transit, lost or compensated share, A/V with exact remainder. Inverse link mandatory on compensation. Reconstruct rights by signed history. |
| `FifoDeficit.draw`, `FifoDeficit.basis`, `FifoDeficit.position` | Unique scoped source draw, provisional basis and posting order. Keep each distinct 026 origin. |
| `FifoSettlement.drawId`, `FifoSettlement.interval`, `FifoSettlement.quantity`, `FifoSettlement.ordinal`, `FifoSettlement.releaseOf` | Draw FK and incoming interval with both basis shares and applicable batch event. Positive matched amount bounded on both sides. Unique match/release ordinal, linked original only on release. |
| `CostAdjustment.owner`, `CostAdjustment.difference`, `CostAdjustment.period`, `CostAdjustment.policy` | Unique economic share including paired disposal or supplier reconciliation where relevant, signed money, open posting period, original posting policy and accounts. |
| `CostAdjustment.expenseLeg`, `CostAdjustment.voucher`, `CostAdjustment.inverseOf` | Scoped original leg when posted. Unique typed settlement voucher and GL leg for posted nonzero amounts only. Index source and voucher, defer pairing both ways. Inverse references original. |

Activation takes one boundary per key and a layer for positive stock only, without historical price or physical changes. Preserve deficits even at zero. Exhausted shares leave zero quantity and money. Monetary “rounding differences settlement” belongs on COGS, distinct from physical 5910.

## US7 · 029 production and service materials

Map in order to production_orders, production_order_inputs, service_material_defaults, service_material_occurrences, service_material_lines and service_material_dispositions. Use the existing 025–028 movement, batch, loss and cost evidence. Apply the 019 service-line gate and refresh `/speckit-plan`, `/speckit-tasks`, and `/speckit-analyze` for Walid's 2026-12-26 029 decisions before binding affected behavior.

| Field | Inherited constraint from [029](../029-production-service-materials/data-model.md) |
| --- | --- |
| `Evidence.tenant_id`, `Evidence.source`, `Evidence.actor`, `Evidence.command` | Every new row requires a tenant UUID. Every operation has an immutable scoped parent kind, ID, stable line/portion and occurrence or run identity, authenticated actor and timestamp. Mutations bind an operation UUID and canonical fingerprint to the parent receipt. Reuse existing receipts and 025 identities. Never infer ownership from names. |
| `Item.method`, `Demand.method` | Per eligible output item, sale_recipe or ready_stock. Existing recipes resolve to sale_recipe, ordinary goods retain their own path. Capture the effective value on the first binding demand. Keep it immutable through splits, offline replay, withdrawal, return and reversal. |
| `Order.warehouse`, `Order.output`, `Order.origin`, `Order.state`, `Order.version` | Exactly one active in-scope warehouse and one distinct stock-tracked output item. Manual or immutable scoped recipe revision with yield and input snapshot. State draft, cancelled, posted or reversed. Cancellation needs a trimmed reason of 1–500 characters. Positive version starts at 1 and increments once per accepted change. |
| `Order.expected`, `Order.good`, `Order.receipt`, `Order.reversal` | Positive expected quantity. Actual good quantity may be absent on draft, strictly positive at posting. Exactly one output receipt group per posted run, one compensating group at most. A reversal requires actor, trimmed reason of 1–500 characters and verified complete recovery by input share. Keep the posted evidence. |
| `Input.role`, `Input.material`, `Input.measure`, `Input.reason` | Productive or spoilage. Require at least one productive line, active tracked input distinct from output, positive 018 quantity snapshot. Spoilage requires a valid 027 reason and waste event. Persist component identity for repeated ingredients. |
| `Share.quantity`, `Share.physical`, `Share.financial`, `Share.posting` | For each physical owner keep exact contribution and assigned base interval, signed movement reference, ordered lot and serial allocations where applicable and independent FIFO source intervals with saved A, V and D ownership. Persist ordinary voucher legs or proven suppression or zero, and applicable rounding links. Required on issue/receipt, referenced on compensation, absent for holds. |
| `Default.service`, `Default.material`, `Default.measure`, `Default.version` | Exclusive tenant service item of kind service or workshop service type. Active tracked material with positive 018 unit snapshot. Unique active material per typed service. Replace the set at one positive revision. Empty set allowed. |
| `Visit.owner`, `Visit.service`, `Visit.warehouse`, `Visit.snapshot`, `Visit.state` | One stable occurrence per appointment line, workshop service line or unbooked fulfilled sale line. Require typed service. Before confirmation or direct fulfilment allow pending with no claim. At binding require immutable default revision with exact quantities, including an explicit empty snapshot. Require resolved branch warehouse only for nonempty demand. State pending, held, released, consumed or disposed. A linked job or invoice points back to the occurrence. |
| `Hold.owner`, `Hold.quantity`, `Hold.state` | One current claim per occurrence, warehouse and material. Exact nonnegative numeric(12,3) base quantity per independent occurrence and material. Q7 Shortage Option 2 holds `min(required, available)` and records a pending deficit alert with `required`, `reserved`, and `missing > 0` for manager replenishment before execution. Active, released or fulfilled. Salon Interruption Option 3 releases 100% of active holds on direct `arrived` cancellation; log waste manually later via 027. Preserve replacements as history with at most one active generation. No financial or physical movement identity. |
| `Use.actual`, `Use.reason`, `Use.issue`, `Use.performer` | Per occurrence and material, nonnegative actual 018 quantity. Zero explicitly records non-use. A difference requires a trimmed 1–500 character reason and authorised named performer. One saved issue group per positive demand, no issue at zero. Unique economic share across included use and parts. |
| `Disposition.owner`, `Disposition.returned`, `Disposition.lost`, `Disposition.evidence` | Unique final partition per consumed occurrence and issue share, with a scoped cancellation/refund link. Nonnegative recovery and loss sum to saved actual quantity. Require original physical return evidence for recovery and linked 027 reason for positive loss. Persist account, cost and posting outcomes separately. |
| `Evidence.site`, `Evidence.branch` | Freeze original tenant warehouse and branch at event time for every site-bearing end, including old and new claims, transfer, issue, settlement, suppression, disposition and inverse. Use explicit company-only scope for permitted unassigned sites. No branchless material booking. |
| `MaterialCommand.key`, `MaterialCommand.operationScope`, `MaterialCommand.fingerprint`, `MaterialCommand.result` | UUID unique with tenant and constant operation family only. Required canonical intent hash includes resource, version and full ordered body. Immutable outcome binds actor, membership, status, both scopes and result references beyond HTTP expiry. |
| `Demand.recipe` | Required immutable revision, yield and component conversions for sale_recipe. Absent for ready_stock sale. |
| `Visit.id`, `Visit.origin`, `SaleItem.occurrenceId`, `SaleItem.originalLine` | Stable tenant-qualified UUID and typed source key. Require occurrence on every new fulfilled service line and its return even for null item IDs. Require original billed line for each return. Absent on unrelated goods. |
| `Source.retiredAt` | Null for live parent or line, immutable timestamp on logical deletion. Retain referenced keys. |
| `MaterialWaste.kind`, `MaterialWaste.source` | Extend 027 with the four mandatory typed cases below. One scoped source per event, unique by source share and effect, no independent reversal. |

MaterialWaste extends the original classification with production_spoilage (posted run and spoilage input), service_loss (occurrence, disposition and original issue), ready_disposal (made withdrawal and demand) and ready_reclassification (made withdrawal and original cost). Unique tenant/operation scope/key. Index runs by tenant, warehouse, state, date and ID and active demand by tenant, item, warehouse and occurrence. Require one typed origin and unique tenant/occurrence, one live generation per source and unique original billing. Returns reference tenant/original line/occurrence. Link disposition to both issue and refund. A dynamic hold counts once without also incrementing reserved stock.

## US8 · 030 variants, price lists and exchange funding

Apply the logical entities below to the variants and price lists migration. Use UUID tenant targets and restrictive historical FKs. Keep one active publication per exact scope, index tenant lookup and enforce one member/unit row per revision. Bind both exchange legs and all funding descendants atomically. Findings C12 and C14 are owner-approved (Walid, 2026-12-26 — Option 1 for each); confirm with a final `/speckit-analyze` pass before implementation.

| Field | Inherited constraint from [030](../030-variants-price-lists/data-model.md) |
| --- | --- |
| `Owned.tenantId` | Required `tenant_id` from the authenticated context. RLS with explicit tenant filters, including history and child joins. |
| `Family.name` | Required trimmed 1–255 characters. Display group only, never a stock or invoice key. |
| `Family.barcode` | Nullable, trimmed 1–100 characters when set. Claim the 018 tenant scan namespace, including item codes, PLUs and unit barcodes. |
| `Item.familyId` | Nullable family reference. Require the product eligibility predicate below. Once grouped, no silent reassignment. |
| `Item.variantLabel` | Required exactly when grouped. Trimmed 1–100 characters, unique case-insensitively in the family. |
| `Item.sku` | Existing nullable 100-character item field. Trim new input and enforce nonempty tenant uniqueness when supplied. Retain legacy values. |
| `Item.barcode` | Existing nullable 100-character item code. Preserve original on conversion with its base mapping unless explicitly reassigned under 018 FR-071. Apply the same scan namespace as family codes to new assignments. |
| `Channel.name` | Required trimmed 1–100 characters, case-insensitively unique within tenant. A selling channel, unrelated to notification channels. |
| `Profile.channelId` | Nullable reference to one channel shared by any number of authorized POS profiles. Changes require publishing authority and profile scope. |
| `Source.channelId` | Nullable originating channel pinned on server-created carts, orders, holds and reservations. Copy with the source to fulfillment. Null means channel-neutral. |
| `Scope.dimensions` | Permanent unique key per tenant and exact branch/channel/order-type tuple, with the same nullable domains as Revision and nulls equal. |
| `Scope.generation` | Required nonnegative bigint, starts at 0 even if no active revision. Increment once on each successful publication or withdrawal. Never reset or delete on withdrawal. |
| `Revision.expectedGeneration` | Required immutable copy of the scope generation at draft creation, paired with the predecessor. |
| `Revision.branchId` | Nullable authorized branch. Null is a wildcard. |
| `Revision.channelId` | Nullable tenant channel. Null is a wildcard. |
| `Revision.orderType` | Nullable existing order type (`dine_in`, `takeaway`, `delivery`, `drive_through`). Null is a wildcard. |
| `Revision.currency` | Required current company GCC currency. Never convert a list at checkout. |
| `Revision.state` | Required `draft`, `active` or `retired`. Only active rows resolve. |
| `Revision.predecessorId` | Nullable expected active revision at draft creation for this exact scope. Null asserts no active revision. |
| `Price.revisionId` | Required revision parent. At least one row per draft. |
| `Price.itemId` | Required eligible product ID, grouped or ungrouped. |
| `Price.itemUnitId` | Required 018 sale mapping belonging to that item. Include the base mapping for a base row. |
| `Mapping.saleRevision` | Required monotone version for the 018 item mapping, including base. Reuse equivalent versioning where present. Advance on any effective factor, increment, unit identity, base identity, sale eligibility or activation change, including inherited vocabulary edits and restoration. |
| `Price.mappingEvidence` | Required immutable mapping ID, sale revision, exact factor, base identity, increment, eligibility and activation snapshot at draft creation, checked at publication. |
| `Price.amount` | Required nonnegative `numeric(14,3)` in company currency. Zero is an explicit price. Reject overflow, excess scale and fractional minor units on input. |
| `Event.action` | Required `created`, `published`, `withdrawn`, `channel_bound` or `loss`. Append only. |
| `Event.actorId` | Required authenticated actor at the change or sale. Preserve the original actor on replay. |
| `Event.reason` | Trimmed 1–500 characters required for known below-cost publication and sale loss, otherwise nullable. Preserve publisher text or record the observed change with provenance. |
| `Event.evidence` | Required immutable payload with affected references, timestamp, scope, before/after identities and affected row comparisons when applicable. Include actual sale line on loss. Save before/after generations for transitions. Comparisons record currency, tax basis, exact quantities, warehouse, FIFO draws, fallback source and coverage, proven zero or unknown status, and correction identity. Unique loss per tenant, sale line and effective event. Cost fields restricted. |
| `Command.key` | UUID unique per tenant and operation namespace including initial cart, addition, reduction, cancellation, transfer, fulfillment, return and exchange. Persist independently of HTTP cache. |
| `Command.binding` | Required immutable actor, membership, register and source type/ID (initial creation uses register and creation key), destination where applicable and canonical request digest. |
| `Command.outcome` | Required committed status, generated identities, historical source and authorization scope, immutable response evidence or immutable result reference. No TTL or parent cascade. |
| `Line.source` | Required owner kind and identity, source line, authorized actor/register or persisted parent, branch and creation instant. Bind a new cart to its register and actor. Exactly one current owner. |
| `Line.itemId` | Required concrete product reference, never a family. |
| `Line.itemUnitId` | Required accepted 018 mapping for that product. |
| `Line.quantity` | Positive exact entered quantity with 018 factor, increment, measurement and base evidence. Enforce representability at the inherited aggregate boundary. |
| `Line.remaining` | Unclaimed entered quantity between zero and the accepted quantity. Decreases under lock on removal or fulfillment. A cancelled quantity cannot be reused. Only a linked fulfillment reversal may restore capacity. |
| `Line.context` | Immutable original branch, channel, order type, currency and selected member label/codes, including null dimensions. |
| `Line.origin` | Exactly one of `list_unit`, `general_unit`, `list_base`, `general_base`. Derived origins retain the exact rate and factor. |
| `Line.priceId` | Required immutable price-row reference for list origins only. For derived list prices reference the base row. |
| `Line.rate` | Required exact nonnegative rate basis in minor units with rational factor and denominator greater than zero. A display price cannot replace it. |
| `Line.override` | Nullable immutable approved merchandise rate with actor, policy decision, timestamp and applicable reason. Keep the exact baseline in `Line.rate` and separate trusted modifier and weight inputs. |
| `Line.components` | Required frozen component magnitudes in company minor units stored as numeric(16,3), including gross, allocated discounts, tax, commission and other applicable charges or credits, with signs, tax mode and payable reconciliation. Absent components contribute zero. |
| `Allocation.lineId` | Required accepted-line reference. One unique forward claim per tenant, accepted line and destination line or cancellation operation. A reversal uses its own operation ID and unique forward reference. |
| `Allocation.quantity` | Positive exact magnitude. Bound forward claims by locked remaining quantity and reversals by the live fulfillment being reversed, even when remaining is zero. Preserve 018 split and return evidence separately. |
| `Allocation.kind` | Required immutable fulfillment, cancellation or reversal. Each reversal uniquely references its original live fulfillment in this tenant and line and exactly negates its shares. |
| `Allocation.components` | Required exact share per frozen component with ordered claim ID, destination or operation, and post-claim cumulative quantity and amounts. Same scale and currency as line. Bound forward shares by remaining rights. A reversal restores only the referenced live shares. |
| `Exchange.key` | Required UUID idempotency key unique per tenant and exchange operation. |
| `Exchange.requestDigest` | Required canonical command fingerprint including original line and disposition, replacement, context assertions, amounts and tender allocation. |
| `Exchange.returnId` | Required unique reference to the committed customer return against the original sale line. |
| `Exchange.saleId` | Required unique distinct reference to the committed replacement sale. |
| `Exchange.difference` | Signed `numeric(16,3)` in original company currency. Replacement payable less transferable return credit after inherited non-money offsets. Positive collects, negative refunds, zero creates no external cash movement. |
| `Exchange.applied` | Nonnegative numeric(16,3) in invoice currency equal to the smaller of transferable credit and new payable. Single internal settlement keyed by the exchange and both documents. |
| `Exchange.posting` | Required immutable settlement breakdown, return offsets, invoice applied and paid amounts, external payments, posting status, GL entry references when posted, drawer references for cash and links to both historical stock allocations. |
| `Funding.root` | Required tenant-qualified original invoice, applied payment identity (or verified legacy header slice), original method, currency and applied ceiling excluding voids, change and credited excess. A fresh difference payment starts a distinct root. |
| `Funding.parentId` | Nullable only for a root grant. Otherwise immutable same-root source grant, locked through the root identity. Never self-reference or cycle. |
| `Funding.destination` | Required typed event with owning invoice and operation ID. A transfer consumes parent capacity and grants it to the replacement. A refund consumes capacity without creating a grant. Unique per tenant, source slice, operation and destination ordinal. |
| `Funding.amount` | Positive numeric(16,3) minor-unit share. Sum of child transfers and payouts cannot exceed the grant. Store no zero slices. |

Product eligibility requires product kind, no gift card and no attached output recipe even if inactive. Ingredient use alone is allowed. Recheck under item lock at publication and conversion. Preserve the old product identity and quantities. Resolve most dimensions, then channel, branch and order type. Select exact unit price, explicit general unit price, then applicable base conversion. Exchanges and funding descendants conserve applied money and refund rights. Refuse destructive removal of referenced history.

## US9 · Registration and reconciliation

For every added relation and FK, update both `src/lib/billing/delete-tenant.ts` and `src/app/api/account/companies/route.ts` in child-first order. Check restrictive historical links, generated references, cycles and last-tenant isolation. Classify all branch-bearing records and company-only exceptions in `src/lib/branches/scope-coverage.ts`. Register each billable relation in `src/lib/storage/table-modules.ts` with one matching storage trigger. Verify counts and bytes on insert, permitted deletion and complete scoped erasure. Record each new lock in `docs/pospay/LOCK_ORDER.md`. No separate closure tables.
