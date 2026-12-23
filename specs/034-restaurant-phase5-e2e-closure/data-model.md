# Restaurant Phase 5 data model

This is the canonical delta for closure tasks. Each section cites its governing station specification and storage plan. Recovered migrations refine provisional names and checks. SQL names appear in headings. Field keys use application spelling, mapped to snake case in SQL. Command and projection entries are validation contracts only. Existing context columns are shown when needed for a constraint. The [merge plan](plan.md) controls actual numbering.

All tenant tables require a tenant key, explicit predicates, forced RLS, scoped composite ownership, least grants and two-tenant tests. Branch records require matching branch references and restrictive policies. UUID references never grant access. Use server-generated instants and authenticated actors. All monetary magnitudes below are finite, nonnegative and exact at scale 3. Use bigint minor units, half-up per line, KWD/BHD/OMR at three decimals and SAR/AED/QAR at two. JSON money uses canonical decimal strings and currency. Never manufacture legacy business evidence.

## Track 0 · Payment methods

[FR-003](spec.md) and `src/lib/db/schema.ts:1159–1170`. T012 uses these existing fields only for read-only duplicate inventory and audit reporting. Compare default status, account, return rights and order. Preserve #349 (POS React keys) with zero schema or data mutation.

### `pos_profile_payment_methods` · posProfilePaymentMethods

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `posProfilePaymentMethods.tenantId` | `uuid` | Required | Preserve tenant boundary for inventory only |
| `posProfilePaymentMethods.posProfileId` | `uuid` | Required | Inventory by scoped profile, preserve existing cascade |
| `posProfilePaymentMethods.paymentMethod` | `varchar(30)` | Required | Inventory original method unchanged, preserve duplicate rows |

## 019 · Service charge · provisional 0185

[019 requirements and D1–D4](../019-service-charge/spec.md) · [Plan §§1.2–1.10](../019-service-charge/plan.md) · recovered SQL lines 1–111. Extend existing rows only. The order's first five service columns form one complete snapshot or are all absent on legacy orders. New disabled or unaffected amounts are explicitly zero. Removal evidence is all-or-none and immutable with one successful activity per tenant/removal. Queue the original operator, reason, amount, device, action and capture time. Recheck the bill version and unresolved payment attempts before acceptance.

A service line has no catalogue item, stock, tax, discount, modifier, serial, preparation, commission or split merchandise ancestry. Preserve signed return lines, original service linkage and positive header magnitudes. Missing GL evidence and invalid invoice evidence have different outcomes. Preserve null classifications on historical rows.

### `tenants` · tenants

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `tenants.serviceChargeEnabled` | `boolean` | Required | Default false, restaurant-wide |
| `tenants.serviceChargeRateBps` | `integer` | Nullable | Null while disabled, 1–10000 while enabled, at most two percentage decimals |
| `tenants.serviceChargeRevision` | `bigint` | Required | Starts at 0, monotone, independent of offline settings |
| `tenants.serviceChargeUpdatedAt` | `timestamptz` | Nullable | Server policy change time, absent when untouched |

### `restaurant_orders` · restaurantOrders

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `restaurantOrders.servicePolicyRevision` | `bigint` | Nullable | Accepted nonnegative revision |
| `restaurantOrders.serviceRateBps` | `integer` | Nullable | 0–10000, zero when disabled |
| `restaurantOrders.serviceBase` | `numeric(14,3)` | Nullable | Discounted eligible net including modifiers less included tax |
| `restaurantOrders.serviceAmount` | `numeric(14,3)` | Nullable | Effective bill charge, zero after removal |
| `restaurantOrders.serviceCurrency` | `varchar(3)` | Nullable | Accepted GCC code |
| `restaurantOrders.serviceRemovedAt` | `timestamptz` | Nullable | Immutable removal instant |
| `restaurantOrders.serviceRemovedAmount` | `numeric(14,3)` | Nullable | Positive pre-removal amount |
| `restaurantOrders.serviceRemovalId` | `uuid` | Nullable | Immutable tenant-unique accepted removal |

### `restaurant_bill_parts` · restaurantBillParts

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `restaurantBillParts.serviceAmount` | `numeric(14,3)` | Nullable | Allocated share, new unaffected share zero |

### `restaurant_bill_part_lines` · restaurantBillPartLines

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `restaurantBillPartLines.serviceEligibleBase` | `numeric(14,3)` | Nullable | Original merchandise share, preserve ancestry |

### `sales` · sales

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `sales.servicePolicyRevision` | `bigint` | Nullable | Accepted revision ≥0 |
| `sales.serviceRateBps` | `integer` | Nullable | Original rate 0–10000 |
| `sales.serviceBase` | `numeric(14,3)` | Nullable | Issued or returned eligible magnitude |
| `sales.serviceAmount` | `numeric(14,3)` | Nullable | Issued or reversed magnitude bounded by source |
| `sales.serviceRemovalId` | `uuid` | Nullable | Same accepted removal identity |
| `sales.servicePostingException` | `varchar(64)` | Nullable | SERVICE_CHARGE_ORIGINAL_POSTING_MISSING only on affected linked return |
| `sales.servicePostingEvidenceStatus` | `varchar(32)` | Nullable | missing or unusable, paired with exception |
| `sales.serviceReturnPostingBasis` | `varchar(32)` | Nullable | original_posting, current_income_mapping or posting_disabled. Exception requires one of the last two |

### `sale_items` · saleItems

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `saleItems.lineKind` | `varchar(40)` | Nullable | goods or service_charge, historical null allowed, one service line maximum per tenant/invoice |
| `saleItems.serviceEligibleBase` | `numeric(14,3)` | Nullable | Merchandise weighting only, never service |

### `gl_entries` · glEntries

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `glEntries.lineKind` | `varchar(40)` | Nullable | goods or service_charge, historical or unrelated null. Service requires one positive side and sale, refund or journal_entry linkage |

### `pos_offline_actions` · posOfflineActions

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `posOfflineActions.operation` | `varchar(50)` | Required | Add service.remove to order.create, order.update, line.add, line.update, line.remove, kitchen.send, kitchen.handoff, sale.create, order.complete and payment.verify. Keep payment fields empty for removal |

### `pos_payment_attempts` · posPaymentAttempts

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `posPaymentAttempts.restaurantOrderId` | `uuid` | Nullable | Composite tenant/branch/order reference, index non-null attempts for removal guards |

### `command` · ServiceRemoval

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `ServiceRemoval.reason` | `text` | Required | Trimmed 1–500 characters, privileged audit only |

## 020 · Direct delivery · provisional 0186

[020 §§4–9](../020-delivery-zones-hours/spec.md) · [Plan §§5–6](../020-delivery-zones-hours/plan.md) · recovered SQL lines 1–123. Normalize trimmed whitespace and case without conflating distinct Arabic spellings. Validate local calendars as complete replacements, reject overlaps and merge adjacent intervals before calculating cutoff. Historical nulls remain protected. New omitted classifications are unclassified and cannot claim historical exemption. Draft has no final fee or acceptance. Manual has no governed decision, area or thresholds. Acceptance freezes server terms. Decision revision cannot regress. Require one exception event per authorized grant and decision revision. Register draft key is unique per tenant and reused as the confirmation key. A successful confirmation stores the immutable original result and kitchen evidence.

Only governed acceptance requires nonblank `deliveryAddress` (maximum 500 characters) and `deliveryPhone` (`varchar(50)` storage, 20-character application limit). Keep both optional on opted-out and never-configured manual branches, validate supplied values and leave both absent on platform orders. Test absent manual details against governed refusals both online and on reconnect. See `020/spec.md:439,814-823`, `020/plan.md:167`, `acceptance.ts:49` and `decision.ts:470-488,535-537`.

After 020, the 023 migration `0189_restaurant_delivery_platforms.sql` extends the `restaurant_orders.delivery_policy_state` CHECK with `'platform'`. Enforce in the database and application that `delivery_policy_state = 'platform'` iff `delivery_platform_id IS NOT NULL`, `order_type = 'delivery'`, `delivery_fee = 0` and all direct-delivery policy, area, address, phone, revision, acceptance, exception and draft-confirmation fields are `NULL`. Require the full shape for every platform ID. Reject transitions in either direction between `'platform'` and `draft`, `accepted`, `manual`, `historical` or `unclassified`. Protect legacy nulls and forbid direct evidence on platform updates. Refuse platform orders in 020 evaluation and dispatch and exclude them from 019 service. Test valid creation, malformed inserts, updates and both crossover directions without weakening direct guards or fabricating history.

In 023 replace `restaurant_orders_delivery_state_check` and extend `guard_restaurant_delivery_order_state` from 020 SQL lines 74, 92 and 96–123. Keep platform identity and direct state checks null-safe so a missing fee or unknown comparison cannot satisfy the platform shape. Preserve direct defaults and require a non-null decision revision on every non-platform row, including legacy rows. In 023 replace the unconditional revision NOT NULL with this conditional guard and write an explicit null for platform creation. Require NULL for both direct revisions, direct acceptance time, both area fields, address, phone, notes, eligible amount, base and ordinary fees, minimum and free thresholds, decision JSON including deviations and draft confirmation. Keep the separate platform policy revision and acceptance snapshot mandatory.

### `restaurant_delivery_policies` · restaurantDeliveryPolicies

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `restaurantDeliveryPolicies.tenantId` | `uuid` | Required | Policy key with branch |
| `restaurantDeliveryPolicies.branchId` | `uuid` | Required | Same-tenant branch, one durable row |
| `restaurantDeliveryPolicies.isActive` | `boolean` | Required | Default false, activation requires complete policy |
| `restaurantDeliveryPolicies.revision` | `integer` | Required | Positive, starts at 1 and increases on each change |
| `restaurantDeliveryPolicies.weeklyHours` | `jsonb` | Nullable | Object, validated seven days required on publication |
| `restaurantDeliveryPolicies.activatedAt` | `timestamptz` | Nullable | Required while active |
| `restaurantDeliveryPolicies.updatedBy` | `uuid` | Required | Authenticated tenant user |
| `restaurantDeliveryPolicies.updatedAt` | `timestamptz` | Required | Finite server time |

### `restaurant_delivery_areas` · restaurantDeliveryAreas

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `restaurantDeliveryAreas.id` | `uuid` | Required | Generated primary key, scoped candidate key with tenant and branch |
| `restaurantDeliveryAreas.tenantId` | `uuid` | Required | Owning tenant |
| `restaurantDeliveryAreas.branchId` | `uuid` | Required | Parent policy branch |
| `restaurantDeliveryAreas.nameAr` | `text` | Required | Trimmed 1–120 characters |
| `restaurantDeliveryAreas.nameEn` | `text` | Required | Trimmed 1–120 characters |
| `restaurantDeliveryAreas.normalizedNameAr` | `text` | Required | Nonblank canonical Arabic key, unique while active per tenant/branch |
| `restaurantDeliveryAreas.normalizedNameEn` | `text` | Required | Nonblank canonical English key, unique while active per tenant/branch |
| `restaurantDeliveryAreas.fee` | `numeric(14,3)` | Required | Area fee ≥0 |
| `restaurantDeliveryAreas.minimumOrder` | `numeric(14,3)` | Nullable | Minimum eligible amount ≥0 |
| `restaurantDeliveryAreas.freeDeliveryFrom` | `numeric(14,3)` | Nullable | Threshold ≥0 and ≥ minimum if both present |
| `restaurantDeliveryAreas.isActive` | `boolean` | Required | Default true, deactivate without losing history |
| `restaurantDeliveryAreas.updatedAt` | `timestamptz` | Required | Finite server time |

### `restaurant_delivery_calendar_exceptions` · restaurantDeliveryCalendarExceptions

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `restaurantDeliveryCalendarExceptions.id` | `uuid` | Required | Generated primary key |
| `restaurantDeliveryCalendarExceptions.tenantId` | `uuid` | Required | Owning tenant |
| `restaurantDeliveryCalendarExceptions.branchId` | `uuid` | Required | Parent policy branch |
| `restaurantDeliveryCalendarExceptions.localDate` | `date` | Required | Finite Gregorian date, unique per tenant/branch |
| `restaurantDeliveryCalendarExceptions.hours` | `jsonb` | Required | Object with mode closed, all_day or periods. Only periods takes an interval array |
| `restaurantDeliveryCalendarExceptions.updatedAt` | `timestamptz` | Required | Finite server time |

### `restaurant_orders` · restaurantOrders

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `restaurantOrders.deliveryPolicyState` | `text` | Nullable | draft, accepted, manual, historical or unclassified (new default). 023 adds immutable 'platform' only for the complete platform shape above. Protect legacy null |
| `restaurantOrders.deliveryAreaId` | `uuid` | Nullable | Tenant/branch area. Absent for uncovered or manual |
| `restaurantOrders.deliveryAreaName` | `text` | Nullable | Historical label or required nonblank uncovered destination on accepted terms without area |
| `restaurantOrders.deliveryAcceptedAt` | `timestamptz` | Nullable | Finite server instant on accepted or manual |
| `restaurantOrders.deliveryPolicyRevision` | `integer` | Nullable | Positive applied policy revision |
| `restaurantOrders.deliveryDecisionRevision` | `integer` | Conditional | NULL only for platform from 023, otherwise required with default 0, nondecreasing and positive for accepted and manual |
| `restaurantOrders.deliveryEligibleAmount` | `numeric(14,3)` | Nullable | Required accepted discounted catalogue basis |
| `restaurantOrders.deliveryBaseFee` | `numeric(14,3)` | Nullable | Configured fee |
| `restaurantOrders.deliveryMinimumOrder` | `numeric(14,3)` | Nullable | Accepted minimum |
| `restaurantOrders.deliveryFreeFrom` | `numeric(14,3)` | Nullable | Accepted free threshold ≥ minimum when both present |
| `restaurantOrders.deliveryOrdinaryFee` | `numeric(14,3)` | Nullable | Ordinary fee before authorized adjustment |
| `restaurantOrders.deliveryDecision` | `jsonb` | Nullable | Accepted object with bilingual labels, zone, interval, currency and deviations |
| `restaurantOrders.deliveryDraftConfirmation` | `jsonb` | Nullable | Immutable version 1 confirmation, bound key, origin, request, order, sent batch, positive sent quantity and lines |
| `restaurantOrders.deliveryFee` | `numeric(14,3)` | Nullable | Existing final fee, null on draft and required on acceptance or manual confirmation, zero for platform |
| `restaurantOrders.deliveryAddress` | `text` | Nullable | Nonblank only at governed acceptance, maximum 500 characters. Optional for manual, NULL for platform |
| `restaurantOrders.deliveryPhone` | `varchar(50)` | Nullable | Nonblank only at governed acceptance, application maximum 20 characters. Optional for manual, NULL for platform |
| `restaurantOrders.deliveryNotes` | `text` | Nullable | Maximum 1000 characters, NULL on platform |
| `restaurantOrders.clientOrderId` | `uuid` | Nullable | Stable local draft key, reused for confirmation and scoped replay |

### `command` · DeliveryException

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `DeliveryException.reason` | `text` | Required | Trimmed 1–500 characters, mandatory for authorized exception |

## 021 · Customer display · provisional 0187

[021 §§2, 5–8](../021-customer-display/spec.md) · [Plan §§6.2–6.7](../021-customer-display/plan.md) · recovered SQL lines 1–94. Absent policy reads as disabled with takeaway and effective revision zero. Exactly one of pairing verifier, active verifier or revocation is present. Consume pairing once, require fresh pairing after reassignment and reject obsolete generations. Proposed pairing and browser lifetimes are five minutes and 30 days. Never serialize verifiers.

Readiness evidence cannot create eligibility. Record silent existing baselines, clear ready time on loss and preserve genuine cycle identity on repeated observation. Insert immutable final collection and all covered allocation rows together, keyed against order, batch and source line. No fake service transition, financial write or historical backfill.

### `restaurant_customer_display_policies` · restaurantCustomerDisplayPolicies

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `restaurantCustomerDisplayPolicies.tenantId` | `uuid` | Required | Primary key with branch |
| `restaurantCustomerDisplayPolicies.branchId` | `uuid` | Required | Scoped branch |
| `restaurantCustomerDisplayPolicies.enabled` | `boolean` | Required | Default false, requires KDS-capable output and selected type |
| `restaurantCustomerDisplayPolicies.orderTypes` | `text[]` | Required | Default takeaway, distinct subset of dine_in, takeaway, delivery, drive_through, nonempty if enabled |
| `restaurantCustomerDisplayPolicies.revision` | `bigint` | Required | Positive, starts at 1, advance by one on write |
| `restaurantCustomerDisplayPolicies.authorizationGeneration` | `bigint` | Required | Positive, starts at 1, increment on disable to invalidate older authority |
| `restaurantCustomerDisplayPolicies.updatedBy` | `uuid` | Required | Tenant user |
| `restaurantCustomerDisplayPolicies.updatedAt` | `timestamptz` | Required | Server time |

### `restaurant_customer_displays` · restaurantCustomerDisplays

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `restaurantCustomerDisplays.tenantId` | `uuid` | Required | Parent policy scope |
| `restaurantCustomerDisplays.branchId` | `uuid` | Required | Parent policy branch |
| `restaurantCustomerDisplays.id` | `uuid` | Required | Generated primary key |
| `restaurantCustomerDisplays.label` | `varchar(80)` | Required | Trimmed 1–80, no control characters, staff-only |
| `restaurantCustomerDisplays.authorizationGeneration` | `bigint` | Required | Positive, must match policy for active use |
| `restaurantCustomerDisplays.deviceRevision` | `bigint` | Required | Start at 1, increment exactly once per update, no update after revocation |
| `restaurantCustomerDisplays.credentialDigest` | `text` | Nullable | Unique non-null 64 lowercase hex digest, active credential only |
| `restaurantCustomerDisplays.pairingDigest` | `text` | Nullable | Unique non-null single-use 64 lowercase hex digest |
| `restaurantCustomerDisplays.pairingExpiresAt` | `timestamptz` | Nullable | Present exactly with pairing digest, after creation |
| `restaurantCustomerDisplays.pairedAt` | `timestamptz` | Nullable | Required with live credential |
| `restaurantCustomerDisplays.expiresAt` | `timestamptz` | Nullable | Required with live credential, after pairing |
| `restaurantCustomerDisplays.revokedAt` | `timestamptz` | Nullable | Set together with revoker, permanent |
| `restaurantCustomerDisplays.createdBy` | `uuid` | Required | Tenant actor |
| `restaurantCustomerDisplays.revokedBy` | `uuid` | Nullable | Tenant actor required on revocation |
| `restaurantCustomerDisplays.createdAt` | `timestamptz` | Required | Server creation |
| `restaurantCustomerDisplays.updatedAt` | `timestamptz` | Required | Server change |

### `restaurant_customer_display_readiness` · restaurantCustomerDisplayReadiness

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `restaurantCustomerDisplayReadiness.tenantId` | `uuid` | Required | Order scope |
| `restaurantCustomerDisplayReadiness.branchId` | `uuid` | Required | Order branch |
| `restaurantCustomerDisplayReadiness.orderId` | `uuid` | Required | Primary key with tenant and branch |
| `restaurantCustomerDisplayReadiness.preparationRevision` | `bigint` | Required | Positive monotone, default 1, advance on changed coverage |
| `restaurantCustomerDisplayReadiness.readyCycle` | `bigint` | Required | Nonnegative monotone, default 0, increment on genuine transition |
| `restaurantCustomerDisplayReadiness.readySince` | `timestamptz` | Nullable | Present only while confirmed Ready with positive cycle |
| `restaurantCustomerDisplayReadiness.evaluatedAt` | `timestamptz` | Required | Server observation |
| `restaurantCustomerDisplayReadiness.coverageDigest` | `text` | Required | 64 lowercase hex digest of authoritative work |

### `restaurant_customer_collections` · restaurantCustomerCollections

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `restaurantCustomerCollections.tenantId` | `uuid` | Required | Order scope |
| `restaurantCustomerCollections.branchId` | `uuid` | Required | Order branch |
| `restaurantCustomerCollections.id` | `uuid` | Required | Generated primary key |
| `restaurantCustomerCollections.orderId` | `uuid` | Required | Scoped order |
| `restaurantCustomerCollections.handedBy` | `uuid` | Required | Authenticated tenant actor |
| `restaurantCustomerCollections.handedAt` | `timestamptz` | Required | Finite server handover time |
| `restaurantCustomerCollections.source` | `text` | Required | cashier or kds |
| `restaurantCustomerCollections.coverageDigest` | `text` | Required | 64 lowercase hex digest, unique per tenant/branch/order |
| `restaurantCustomerCollections.preparationRevision` | `bigint` | Required | Positive authoritative revision |
| `restaurantCustomerCollections.paymentChecked` | `boolean` | Nullable | True mandatory for cashier, optional for KDS |
| `restaurantCustomerCollections.createdAt` | `timestamptz` | Required | Server creation |
| `restaurantCustomerCollections.insertedXact` | `text` | Required | Server transaction identity binding coverage writes |

### `restaurant_customer_collection_items` · restaurantCustomerCollectionItems

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `restaurantCustomerCollectionItems.tenantId` | `uuid` | Required | Part of allocation key |
| `restaurantCustomerCollectionItems.branchId` | `uuid` | Required | Parent collection branch |
| `restaurantCustomerCollectionItems.collectionId` | `uuid` | Required | Immutable scoped parent |
| `restaurantCustomerCollectionItems.orderId` | `uuid` | Required | Same order as collection, batch and item |
| `restaurantCustomerCollectionItems.kitchenOrderId` | `uuid` | Required | Scoped batch |
| `restaurantCustomerCollectionItems.kitchenOrderItemId` | `uuid` | Required | Unique per tenant, same batch and source item |
| `restaurantCustomerCollectionItems.restaurantOrderItemId` | `uuid` | Required | Scoped source item |
| `restaurantCustomerCollectionItems.coveredQuantity` | `integer` | Required | Positive confirmed quantity, same transaction as parent, no future coverage |

### `projection` · GuestNumber

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `GuestNumber.orderNo` | `text` | Required | Must match ^RO-[0-9]{6,47}$ in full or suppress |

## 022 · Kitchen stations · provisional 0188

[022 §§4–12](../022-kitchen-stations/spec.md) · [Plan §§6–7](../022-kitchen-stations/plan.md) · recovered SQL and station guards. Exactly one active destination per submitted allocation, preserving the original station through correction. Legacy General reads use original header evidence. Routed header departure represents all work leaving. Keep delivery and printing independent.

Receipt state, revision, timestamp, actor and digest are all present or all absent. Only resolved receipts carry the complete four-field resolution group. Never redispatch a handed portion. Print time, actor and origin move together from absent to claimed once. Never reassign a saved portion or reuse a header claim as a second original.

### `branches` · branches

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `branches.kitchenStationsEnabled` | `boolean` | Required | Default false, permitted only with active permanent General and release gates |
| `branches.kitchenStationRevision` | `integer` | Required | Default 0, nonnegative and nondecreasing |

### `kitchen_orders` · kitchenOrders

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `kitchenOrders.routingVersion` | `integer` | Required | Immutable 0 legacy (default) or 1 routed. Routed headers keep batch number and leave print and handoff claims to portions |

### `kitchen_stations` · kitchenStations

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `kitchenStations.id` | `uuid` | Required | Generated primary key, permanent identity |
| `kitchenStations.tenantId` | `uuid` | Required | Scoped key with branch and id |
| `kitchenStations.branchId` | `uuid` | Required | Same-tenant branch |
| `kitchenStations.name` | `varchar(100)` | Required | Trimmed nonblank English, normalized unique per tenant/branch |
| `kitchenStations.nameAr` | `varchar(100)` | Required | Trimmed nonblank Arabic, normalized unique per tenant/branch |
| `kitchenStations.isGeneral` | `boolean` | Required | Default false, one permanent active General per enabled branch, at most one per branch |
| `kitchenStations.isActive` | `boolean` | Required | Default true, cannot disable General or a station with outstanding work |
| `kitchenStations.createdAt` | `timestamptz` | Required | Server creation |
| `kitchenStations.updatedAt` | `timestamptz` | Required | Server change |

### `kitchen_station_assignments` · kitchenStationAssignments

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `kitchenStationAssignments.id` | `uuid` | Required | Generated primary key |
| `kitchenStationAssignments.tenantId` | `uuid` | Required | Scoped parent |
| `kitchenStationAssignments.branchId` | `uuid` | Required | Station branch |
| `kitchenStationAssignments.stationId` | `uuid` | Required | Same-tenant branch destination |
| `kitchenStationAssignments.itemId` | `uuid` | Nullable | Tenant item, unique per branch when present, exclusive with category |
| `kitchenStationAssignments.categoryId` | `uuid` | Nullable | Direct tenant category, unique per branch when present, exactly one subject |
| `kitchenStationAssignments.updatedAt` | `timestamptz` | Required | Server change |

### `kitchen_station_portions` · kitchenStationPortions

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `kitchenStationPortions.id` | `uuid` | Required | Generated primary key and stable claim identity |
| `kitchenStationPortions.tenantId` | `uuid` | Required | Allocation scope |
| `kitchenStationPortions.branchId` | `uuid` | Required | Order and station branch |
| `kitchenStationPortions.restaurantOrderId` | `uuid` | Required | Verified scoped order |
| `kitchenStationPortions.kitchenOrderId` | `uuid` | Required | Batch owned by order |
| `kitchenStationPortions.stationId` | `uuid` | Required | Scoped station, unique per tenant/batch |
| `kitchenStationPortions.stationName` | `varchar(100)` | Required | Nonblank immutable submitted English label |
| `kitchenStationPortions.stationNameAr` | `varchar(100)` | Required | Nonblank immutable submitted Arabic label |
| `kitchenStationPortions.routingRevision` | `integer` | Required | Nonnegative frozen revision |
| `kitchenStationPortions.routingSourceVersion` | `integer` | Required | Exactly 1 |
| `kitchenStationPortions.leftScreenAt` | `timestamptz` | Nullable | Paired with terminal reason |
| `kitchenStationPortions.departureReason` | `text` | Nullable | served, cancelled, withdrawn, dismissed or settled |
| `kitchenStationPortions.handoffState` | `text` | Nullable | unspecified, uncertain, handed, not_handed or resolved |
| `kitchenStationPortions.handoffRevision` | `integer` | Nullable | Positive nondecreasing receipt version |
| `kitchenStationPortions.handoffAt` | `timestamptz` | Nullable | Receipt instant |
| `kitchenStationPortions.handoffBy` | `uuid` | Nullable | Original tenant actor |
| `kitchenStationPortions.handoffDigest` | `text` | Nullable | 64 lowercase hex receipt digest |
| `kitchenStationPortions.deliveryRequired` | `boolean` | Required | Default false, true for unspecified, uncertain or undispatched not_handed |
| `kitchenStationPortions.dispatchedAt` | `timestamptz` | Nullable | Committed dispatch only, paired with source |
| `kitchenStationPortions.dispatchSource` | `text` | Nullable | online without offline receipt or recovery for confirmed non-receipt |
| `kitchenStationPortions.resolvedAt` | `timestamptz` | Nullable | Resolution instant |
| `kitchenStationPortions.resolvedBy` | `uuid` | Nullable | Authorized tenant resolver |
| `kitchenStationPortions.resolutionReason` | `text` | Nullable | Nonblank resolution justification |
| `kitchenStationPortions.resolutionOutcome` | `text` | Nullable | received or not_received, dispatch only for latter on resolution |
| `kitchenStationPortions.printedAt` | `timestamptz` | Nullable | First original claim instant |
| `kitchenStationPortions.printedBy` | `uuid` | Nullable | Original claiming tenant actor |
| `kitchenStationPortions.printOrigin` | `text` | Nullable | online, offline or inherited |
| `kitchenStationPortions.createdAt` | `timestamptz` | Required | Server creation |
| `kitchenStationPortions.updatedAt` | `timestamptz` | Required | Server change |

### `kitchen_order_items` · kitchenOrderItems

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `kitchenOrderItems.stationPortionId` | `uuid` | Nullable | Required immutable same-tenant same-batch portion for routed allocation, absent for legacy |

## 023 · Manual platforms · provisional 0189

[023 Q1–Q8, FR-013–FR-089 and financial invariants](../023-delivery-platforms-p1/spec.md) · [Plan §§5.1–5.10](../023-delivery-platforms-p1/plan.md). Four new tables plus extensions. All eight platform order fields are absent together on ordinary records and required together for platform delivery. Freeze original identity, name, currency, rate and origin. No table, customer, local rider, address, split or offline identity. Delivery fee and tip are zero. Count accepted modifiers once.

The original sale is completed, paid amount equals total, ordinary payment method is null and there is no tender, credit, change, split receipt evidence or customer advance. Financial evidence is immutable. Original sale status supplies void state. Match original platform, order, branch, currency and sold line on refund. Use positive evidence magnitudes and normal signed return documents. Waste linkage is nullable on unrelated records and complete on platform corrections. Validate quantity conversion and bounds against `src/lib/db/schema.ts:2830,3551–3559`. Commission is an order-level estimate rounded once, with incremental reversals from cumulative entitlement.

### `restaurant_delivery_platforms` · restaurantDeliveryPlatforms

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `restaurantDeliveryPlatforms.id` | `uuid` | Required | Generated primary key, unique with tenant |
| `restaurantDeliveryPlatforms.tenantId` | `uuid` | Required | Owning tenant |
| `restaurantDeliveryPlatforms.name` | `varchar(120)` | Required | Trimmed 1–120 characters, no controls |
| `restaurantDeliveryPlatforms.nameKey` | `text` | Required | Deterministic trimmed case-normalized name, tenant-unique including inactive platforms |
| `restaurantDeliveryPlatforms.active` | `boolean` | Required | Default true, no referenced hard delete |
| `restaurantDeliveryPlatforms.revision` | `integer` | Required | Positive, initial 1 |
| `restaurantDeliveryPlatforms.createdBy` | `uuid` | Required | Tenant actor |
| `restaurantDeliveryPlatforms.createdAt` | `timestamptz` | Required | Server creation |
| `restaurantDeliveryPlatforms.updatedBy` | `uuid` | Required | Tenant actor |
| `restaurantDeliveryPlatforms.updatedAt` | `timestamptz` | Required | Server change |

### `restaurant_delivery_platform_branches` · restaurantDeliveryPlatformBranches

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `restaurantDeliveryPlatformBranches.tenantId` | `uuid` | Required | Assignment scope |
| `restaurantDeliveryPlatformBranches.platformId` | `uuid` | Required | Scoped catalogue parent |
| `restaurantDeliveryPlatformBranches.branchId` | `uuid` | Required | Tenant branch, primary key with tenant and platform |
| `restaurantDeliveryPlatformBranches.enabled` | `boolean` | Required | Default false, disabled assignments persist |
| `restaurantDeliveryPlatformBranches.commissionBps` | `integer` | Required | 0–10000 inclusive, reject more than two percentage decimals |
| `restaurantDeliveryPlatformBranches.revision` | `integer` | Required | Positive, initial 1 |
| `restaurantDeliveryPlatformBranches.updatedBy` | `uuid` | Required | Tenant actor |
| `restaurantDeliveryPlatformBranches.updatedAt` | `timestamptz` | Required | Server change |

### `accounting_settings` · accountingSettings

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `accountingSettings.platformClearingAccountId` | `uuid` | Nullable | Scoped active postable non-group asset account required for automatic platform posting |

### `restaurant_orders` · restaurantOrders

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `restaurantOrders.deliveryPlatformId` | `uuid` | Nullable | Immutable tenant/platform/branch assignment, delivery orders only |
| `restaurantOrders.platformReference` | `varchar(160)` | Nullable | Full trimmed case-sensitive 1–160 characters without controls. Unique per tenant/branch/platform forever, preserve zeros and punctuation |
| `restaurantOrders.platformNameSnapshot` | `varchar(120)` | Nullable | Accepted display name at first save |
| `restaurantOrders.platformOrigin` | `text` | Nullable | manual only |
| `restaurantOrders.platformCommissionBps` | `integer` | Nullable | Accepted 0–10000, immutable |
| `restaurantOrders.platformPolicyRevision` | `integer` | Nullable | Positive accepted revision |
| `restaurantOrders.platformCurrency` | `varchar(3)` | Nullable | Accepted tenant GCC currency |
| `restaurantOrders.platformAcceptedAt` | `timestamptz` | Nullable | First accepted server save |

### `sales` · sales

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `sales.deliveryPlatformId` | `uuid` | Nullable | Match order and financial evidence on platform invoices and linked returns, absent otherwise |

### Existing platform order and invoice fields

The following additional constraints apply to existing fields in the 023 flow. Ordinary historical rows retain their existing semantics. Null contact and client-order fields and zero delivery fee use the fields defined under 020. The accepted merchandise snapshot stays private to authorized staff.

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `restaurantOrders.branchId` | `uuid` | Required | Immutable capturing branch in the tenant assignment |
| `restaurantOrders.orderType` | `order_type` | Required | delivery for platform orders. QR table orders remain dine_in |
| `restaurantOrders.tableId` | `uuid` | Nullable | Absent on platform delivery, assigned physical table on a QR bill |
| `restaurantOrders.customerId` | `uuid` | Nullable | Absent on platform delivery |
| `restaurantOrders.driverName` | `varchar(255)` | Nullable | Absent on platform delivery |
| `restaurantOrders.driverPhone` | `varchar(50)` | Nullable | Absent on platform delivery |
| `restaurantOrders.tipAmount` | `numeric(14,3)` | Required | Zero on platform delivery |
| `restaurantOrders.splitMode` | `text` | Nullable | Absent on platform delivery |
| `restaurantOrders.originDeviceId` | `uuid` | Nullable | Absent on platform delivery, no offline origin |
| `restaurantOrderItems.quantity` | `integer` | Required | Positive accepted food quantity, preserve submitted and withdrawn history |
| `restaurantOrderItems.unitPrice` | `numeric(14,3)` | Required | Accepted selling price includes selected modifiers once, profile allowRateChange required for override |
| `restaurantOrderItems.modifiers` | `jsonb` | Nullable | Validated accepted choices, filter monetary fields from kitchen projections |
| `sales.branchId` | `uuid` | Required | Authorized operating branch, preserve original branch attribution |
| `sales.restaurantOrderId` | `uuid` | Nullable | Required original scoped platform order on platform invoice |
| `sales.restaurantOrderNo` | `varchar(50)` | Nullable | Preserve internal number independently of external reference |
| `sales.restaurantOrderType` | `order_type` | Nullable | delivery for platform invoice |
| `sales.restaurantBillPartId` | `uuid` | Nullable | Absent on unsplit platform documents |
| `sales.restaurantReceiptEvidence` | `jsonb` | Nullable | Absent on unsplit platform invoice, reserved for split evidence |
| `sales.status` | `sale_status` | Required | Initial completed on platform invoice, void only through authorized erroneous-invoice correction |
| `sales.paidAmount` | `numeric(14,3)` | Required | Equals gross total on original platform invoice even at zero |
| `sales.paymentMethod` | `payment_method` | Nullable | Null for platform collection, never infer cash from absence |
| `sales.customerId` | `uuid` | Nullable | Absent on platform invoice |
| `sales.cashTendered` | `numeric(14,3)` | Nullable | Absent on platform invoice |
| `sales.changeAmount` | `numeric(14,3)` | Nullable | Absent on platform invoice |
| `sales.deliveryFeeCharged` | `numeric(14,3)` | Nullable | Zero on platform invoice |
| `sales.isReturn` | `boolean` | Required | False on original, true on confirmed linked refund |
| `sales.returnAgainst` | `uuid` | Nullable | Required original sale for refund only |
| `sales.originalBranchId` | `uuid` | Nullable | Retain source branch identity for linked return |

### `restaurant_platform_financials` · restaurantPlatformFinancials

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `restaurantPlatformFinancials.tenantId` | `uuid` | Required | Financial scope |
| `restaurantPlatformFinancials.branchId` | `uuid` | Required | Original order branch |
| `restaurantPlatformFinancials.saleId` | `uuid` | Required | Scoped document, primary key with tenant |
| `restaurantPlatformFinancials.orderId` | `uuid` | Required | Scoped restaurant order, one collection even after void |
| `restaurantPlatformFinancials.platformId` | `uuid` | Required | Accepted platform |
| `restaurantPlatformFinancials.kind` | `text` | Required | collection or refund |
| `restaurantPlatformFinancials.originalSaleId` | `uuid` | Nullable | Matching original collection required only for refund |
| `restaurantPlatformFinancials.currency` | `varchar(3)` | Required | Original accepted GCC code |
| `restaurantPlatformFinancials.commissionBps` | `integer` | Required | Captured 0–10000 |
| `restaurantPlatformFinancials.eligibleBase` | `numeric(14,3)` | Required | Discounted pre-tax merchandise magnitude |
| `restaurantPlatformFinancials.restaurantDiscount` | `numeric(14,3)` | Required | Restaurant-funded magnitude |
| `restaurantPlatformFinancials.taxAmount` | `numeric(14,3)` | Required | Accepted tax magnitude |
| `restaurantPlatformFinancials.grossAmount` | `numeric(14,3)` | Required | Entitlement magnitude |
| `restaurantPlatformFinancials.estimatedCommission` | `numeric(14,3)` | Required | Original estimate or incremental reversal bounded by original estimate |
| `restaurantPlatformFinancials.confirmedBy` | `uuid` | Required | Authenticated confirming user |
| `restaurantPlatformFinancials.confirmedAt` | `timestamptz` | Required | Server time |
| `restaurantPlatformFinancials.reason` | `text` | Nullable | Mandatory nonblank on refund |
| `restaurantPlatformFinancials.clearingAccountId` | `uuid` | Nullable | Actual account where posting applies |
| `restaurantPlatformFinancials.posted` | `boolean` | Required | True only for actual automatic source posting |
| `restaurantPlatformFinancials.operationKey` | `uuid` | Required | Tenant-unique accepted financial operation |

### `restaurant_platform_financial_lines` · restaurantPlatformFinancialLines

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `restaurantPlatformFinancialLines.tenantId` | `uuid` | Required | Document scope |
| `restaurantPlatformFinancialLines.branchId` | `uuid` | Required | Financial branch |
| `restaurantPlatformFinancialLines.saleId` | `uuid` | Required | Scoped parent financial document |
| `restaurantPlatformFinancialLines.saleItemId` | `uuid` | Required | Exact sale line, primary key with tenant, enforce document ownership |
| `restaurantPlatformFinancialLines.originalSaleItemId` | `uuid` | Nullable | Matching exact sold line required only for refund |
| `restaurantPlatformFinancialLines.eligibleBase` | `numeric(14,3)` | Required | Discounted amount excluding tax |
| `restaurantPlatformFinancialLines.discountShare` | `numeric(14,3)` | Required | Allocated restaurant discount |
| `restaurantPlatformFinancialLines.taxShare` | `numeric(14,3)` | Required | Accepted item tax |
| `restaurantPlatformFinancialLines.grossShare` | `numeric(14,3)` | Required | Accepted gross contribution |
| `restaurantPlatformFinancialLines.restockQuantity` | `numeric(12,3)` | Required | Nonnegative, zero on collection, bounded with waste by affected quantity |
| `restaurantPlatformFinancialLines.wasteQuantity` | `numeric(12,3)` | Required | Nonnegative, zero on collection, validate lossless fit into existing numeric(12,4) waste quantity |

### `waste_log` · wasteLog

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `wasteLog.sourceSaleId` | `uuid` | Nullable | Scoped source document on platform disposition |
| `wasteLog.sourceSaleItemId` | `uuid` | Nullable | Exact affected line belonging to source |
| `wasteLog.sourceOperationKey` | `uuid` | Nullable | Unique with tenant and affected line per correction |
| `wasteLog.branchId` | `uuid` | Nullable | Original branch for linked platform disposition |

## 024 · Table QR · provisional 0190

[024 §§2, 5–11](../024-qr-menu-table-ordering/spec.md) · [Plan §§5, 7–10 and PM inactivity decision](../024-qr-menu-table-ordering/plan.md). Ten new tables. Concrete column spellings, positive versions and storage choices for descriptive plan fields are closure design proposals. Retain the pilot setting separately from request lifetime. Public reference, browser verifier, opaque request reference and operation identity are distinct. Every parent relationship validates tenant, branch and relevant period, table, guest, order or allocation.

One active table binding and one unclosed period use partial uniqueness independent of wall time. Resolve elapsed periods under lock. An eligible period may precede a bill. Only human acceptance can bind every line and one new batch to the eligible bill. Pending may enter confirmation_required, return to review after latest confirmation, or reach a terminal outcome. An increase requires new confirmation before approval. Unresolved requests may be rejected, withdrawn by their guest or expired. Terminal outcomes are immutable. At the original deadline approval is refused even if expiry processing lags. No unresolved success event.

Enforce [024 §8](../024-qr-menu-table-ordering/spec.md) across instances. Maximum decoded body 32 KiB. Keep scoped pending, guest, expiry and activity indexes. Use shared admission storage and committed scoped operation evidence. Never double-record staff results or expose public references, credentials or network keys in activity.

### `qr_branch_settings` · qrBranchSettings

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `qrBranchSettings.tenantId` | `uuid` | Required | Scope key |
| `qrBranchSettings.branchId` | `uuid` | Required | Primary key with tenant |
| `qrBranchSettings.enabled` | `boolean` | Required | Default false |
| `qrBranchSettings.orderingPaused` | `boolean` | Required | Default false, prevents ordering while paused |
| `qrBranchSettings.revision` | `bigint` | Required | Positive policy revision |
| `qrBranchSettings.inactivityHours` | `integer` | Required | Positive per-branch pilot setting, default 4 hours. Derive `inactivityMinutes = inactivityHours * 60` for the server cutoff |
| `qrBranchSettings.updatedBy` | `uuid` | Required | Authorized tenant actor |
| `qrBranchSettings.updatedAt` | `timestamptz` | Required | Server change |

### `qr_menu_items` · qrMenuItems

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `qrMenuItems.id` | `uuid` | Required | Generated primary key |
| `qrMenuItems.tenantId` | `uuid` | Required | Publication scope |
| `qrMenuItems.branchId` | `uuid` | Required | Publication branch |
| `qrMenuItems.itemId` | `uuid` | Required | Tenant catalogue item, unique with tenant and branch |
| `qrMenuItems.published` | `boolean` | Required | Only explicitly selected eligible items may appear |
| `qrMenuItems.sortOrder` | `integer` | Required | Stable display order with id tie-break |
| `qrMenuItems.updatedBy` | `uuid` | Required | Authorized tenant actor |
| `qrMenuItems.updatedAt` | `timestamptz` | Required | Server change |

### `qr_table_publications` · qrTablePublications

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `qrTablePublications.id` | `uuid` | Required | Generated primary key |
| `qrTablePublications.tenantId` | `uuid` | Required | Table owner |
| `qrTablePublications.branchId` | `uuid` | Required | Verified single branch binding |
| `qrTablePublications.tableId` | `uuid` | Required | Physical tenant table, one current enabled binding per tenant/table |
| `qrTablePublications.generation` | `bigint` | Required | Positive, advance on replacement |
| `qrTablePublications.credentialFingerprint` | `text` | Required | Non-reusable verifier for current public reference |
| `qrTablePublications.enabled` | `boolean` | Required | True only for current usable publication |
| `qrTablePublications.issuedBy` | `uuid` | Required | Authorized tenant actor |
| `qrTablePublications.issuedAt` | `timestamptz` | Required | Server issue time |
| `qrTablePublications.revokedAt` | `timestamptz` | Nullable | Set with revoker, invalidates generation |
| `qrTablePublications.revokedBy` | `uuid` | Nullable | Required tenant actor on staff revocation |
| `qrTablePublications.revision` | `bigint` | Required | Positive optimistic version |

### `qr_ordering_periods` · qrOrderingPeriods

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `qrOrderingPeriods.id` | `uuid` | Required | Generated primary key |
| `qrOrderingPeriods.tenantId` | `uuid` | Required | Seating scope |
| `qrOrderingPeriods.branchId` | `uuid` | Required | Publication branch |
| `qrOrderingPeriods.publicationId` | `uuid` | Required | Current scoped binding |
| `qrOrderingPeriods.tableId` | `uuid` | Required | Same physical table, at most one unclosed period per tenant/table |
| `qrOrderingPeriods.openedBy` | `uuid` | Required | Authorized tenant staff |
| `qrOrderingPeriods.openedAt` | `timestamptz` | Required | Staff opening time |
| `qrOrderingPeriods.expiresAt` | `timestamptz` | Required | Any committed, authorized staff write targeting the table, its active QR opening, its QR requests or its open restaurant bill sets the server cutoff to `now() + inactivityMinutes`. This includes opening or explicitly extending QR, recording review, acceptance or rejection of a QR request, creating, editing, sending, voiding, splitting or resuming bill lines and recording staff table actions. Read-only views, failed or unauthorized staff operations and all guest traffic never reset it. Only a new opening starts a period. Reset an existing period strictly before expiry, never at or after the cutoff or after turnover. Never extend the ten-minute request deadline. |
| `qrOrderingPeriods.closedAt` | `timestamptz` | Nullable | Terminal time, null while open |
| `qrOrderingPeriods.closedBy` | `uuid` | Nullable | Authenticated actor for staff closure, absent on automatic expiry |
| `qrOrderingPeriods.closeReason` | `text` | Nullable | Required on closure, distinguish staff closure, turnover and inactivity |
| `qrOrderingPeriods.orderId` | `uuid` | Nullable | Eligible same-table running dine-in bill when assigned |
| `qrOrderingPeriods.version` | `bigint` | Required | Positive monotonic concurrency version |

### `qr_guests` · qrGuests

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `qrGuests.id` | `uuid` | Required | Generated primary key |
| `qrGuests.tenantId` | `uuid` | Required | Private scope |
| `qrGuests.branchId` | `uuid` | Required | Verified branch |
| `qrGuests.periodId` | `uuid` | Required | Exact active period for new actions |
| `qrGuests.tokenFingerprint` | `text` | Required | Unique non-reusable private verifier, no customer or contact identity |
| `qrGuests.createdAt` | `timestamptz` | Required | Server issue time |
| `qrGuests.expiresAt` | `timestamptz` | Required | After creation, checked before private access |
| `qrGuests.revokedAt` | `timestamptz` | Nullable | Revocation stops access |

### `qr_requests` · qrRequests

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `qrRequests.id` | `uuid` | Required | Generated primary key |
| `qrRequests.tenantId` | `uuid` | Required | Request scope |
| `qrRequests.branchId` | `uuid` | Required | Table branch |
| `qrRequests.periodId` | `uuid` | Required | Original ordering period |
| `qrRequests.guestId` | `uuid` | Required | Same-period scoped guest |
| `qrRequests.reference` | `text` | Required | Opaque display reference unique within scoped lookup, never sole authority |
| `qrRequests.submissionKey` | `uuid` | Required | Unique within tenant/branch/period/guest for submission |
| `qrRequests.requestDigest` | `text` | Required | Immutable normalized payload binding, changed intent conflicts |
| `qrRequests.status` | `text` | Required | pending, confirmation_required, accepted, rejected, withdrawn or expired |
| `qrRequests.currency` | `varchar(3)` | Required | Accepted GCC code |
| `qrRequests.submittedAmounts` | `jsonb` | Required | Immutable original merchandise, tax, service and total with currency and canonical decimal strings |
| `qrRequests.quoteRevision` | `bigint` | Required | Positive, points to current quote for this request |
| `qrRequests.submittedAt` | `timestamptz` | Required | Original server submission time |
| `qrRequests.expiresAt` | `timestamptz` | Required | Exactly submission plus ten minutes, immutable even on confirmation |
| `qrRequests.resolvedAt` | `timestamptz` | Nullable | Required on terminal outcome only |
| `qrRequests.reviewedBy` | `uuid` | Nullable | Authenticated tenant reviewer required for accepted or rejected |
| `qrRequests.reasonCode` | `text` | Nullable | Approved code required on rejection including suspected_outside_order for suspected remote misuse |
| `qrRequests.orderId` | `uuid` | Nullable | Required only for acceptance, eligible table order |
| `qrRequests.batchId` | `uuid` | Nullable | Required only for acceptance, scoped batch unique to approval |
| `qrRequests.version` | `bigint` | Required | Positive monotonic decision version |

### `qr_request_lines` · qrRequestLines

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `qrRequestLines.id` | `uuid` | Required | Generated primary key |
| `qrRequestLines.tenantId` | `uuid` | Required | Line scope |
| `qrRequestLines.branchId` | `uuid` | Required | Request branch |
| `qrRequestLines.requestId` | `uuid` | Required | Scoped parent request |
| `qrRequestLines.lineNo` | `integer` | Required | Unique 1–20 per request |
| `qrRequestLines.itemId` | `uuid` | Required | Published eligible branch item |
| `qrRequestLines.itemNameSnapshot` | `text` | Required | Nonblank accepted label, preserve original selection |
| `qrRequestLines.quantity` | `integer` | Required | 1–10 whole portions, sum ≤50 per request |
| `qrRequestLines.notes` | `text` | Nullable | Up to 200 Unicode characters, preparation only |
| `qrRequestLines.choices` | `jsonb` | Required | Validated immutable selection, ≤20 distinct choices per line, obey stricter group rules |
| `qrRequestLines.unitPrice` | `numeric(14,3)` | Required | Original quoted unit price |
| `qrRequestLines.lineAmount` | `numeric(14,3)` | Required | Original quoted line amount |
| `qrRequestLines.acceptedPrice` | `numeric(14,3)` | Nullable | Required on acceptance only, matches protected quote |
| `qrRequestLines.restaurantOrderItemId` | `uuid` | Nullable | Unique resulting line of accepted order only, one per originating line |

### `qr_quote_revisions` · qrQuoteRevisions

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `qrQuoteRevisions.tenantId` | `uuid` | Required | Quote scope |
| `qrQuoteRevisions.branchId` | `uuid` | Required | Request branch |
| `qrQuoteRevisions.requestId` | `uuid` | Required | Scoped request |
| `qrQuoteRevisions.revision` | `bigint` | Required | Positive and unique with scoped request |
| `qrQuoteRevisions.quotation` | `jsonb` | Required | Immutable normalized prices, choice evidence and currency |
| `qrQuoteRevisions.merchandise` | `numeric(14,3)` | Required | Quoted merchandise |
| `qrQuoteRevisions.tax` | `numeric(14,3)` | Required | Applicable quoted tax |
| `qrQuoteRevisions.service` | `numeric(14,3)` | Required | Ordinary applicable dine-in service |
| `qrQuoteRevisions.total` | `numeric(14,3)` | Required | Reconciled request total without QR surcharge |
| `qrQuoteRevisions.currency` | `varchar(3)` | Required | Same GCC code as request |
| `qrQuoteRevisions.createdAt` | `timestamptz` | Required | Server revision time |
| `qrQuoteRevisions.confirmedAt` | `timestamptz` | Nullable | Only for confirmed revision, original deadline remains |

### `qr_operations` · qrOperations

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `qrOperations.tenantId` | `uuid` | Required | Operation scope |
| `qrOperations.branchId` | `uuid` | Required | Verified branch |
| `qrOperations.principalKind` | `text` | Required | guest or staff, use staff store when sufficient |
| `qrOperations.principalId` | `uuid` | Required | Non-secret scoped principal identity |
| `qrOperations.operation` | `text` | Required | Validated operation name for the authorized action |
| `qrOperations.operationKey` | `uuid` | Required | Unique with tenant, branch, principal kind, principal and operation |
| `qrOperations.digest` | `text` | Required | Normalized immutable request binding |
| `qrOperations.targetId` | `uuid` | Required | Scoped affected entity |
| `qrOperations.outcomeReference` | `text` | Required | Safe committed result pointer, no private material |
| `qrOperations.committedAt` | `timestamptz` | Required | Server commit evidence |

### `qr_activity` · qrActivity

| Entity.field | Type | Presence | Validation and relationship |
|---|---|---|---|
| `qrActivity.tenantId` | `uuid` | Required | Event scope |
| `qrActivity.branchId` | `uuid` | Required | Event branch |
| `qrActivity.publicationId` | `uuid` | Nullable | Applicable binding |
| `qrActivity.tableId` | `uuid` | Nullable | Applicable physical table |
| `qrActivity.periodId` | `uuid` | Nullable | Applicable ordering period |
| `qrActivity.requestId` | `uuid` | Nullable | Required for request transitions |
| `qrActivity.eventId` | `uuid` | Required | Unique immutable event identity |
| `qrActivity.actorKind` | `text` | Required | guest, staff or system according to origin |
| `qrActivity.employeeId` | `uuid` | Nullable | Authenticated tenant user on staff events only |
| `qrActivity.eventType` | `text` | Required | Successful publication, opening, request, decision, correction or expiry event |
| `qrActivity.reason` | `text` | Nullable | Safe reason when action requires one, never raw credentials |
| `qrActivity.beforeAmounts` | `jsonb` | Nullable | Prior canonical amounts and currency for commercial changes |
| `qrActivity.afterAmounts` | `jsonb` | Nullable | Resulting canonical amounts and currency for commercial changes |
| `qrActivity.orderId` | `uuid` | Nullable | Required for accepted work |
| `qrActivity.batchId` | `uuid` | Nullable | Corresponding batch for approved work |
| `qrActivity.createdAt` | `timestamptz` | Required | Server event time |
