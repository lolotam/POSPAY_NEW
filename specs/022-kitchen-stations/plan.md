# Implementation Plan — Kitchen stations and item routing (station 5.4)

**Branch** `spec/022-kitchen-stations`

**Date** 2026-12-19

**Specification** `specs/022-kitchen-stations/spec.md`

**Tier** Heavy

**Migration** Official `0191_kitchen_stations` (journal index 191, snapshot `drizzle/meta/0191_snapshot.json`), following predecessor `0190_restaurant_customer_display`. The earlier `0185` provisional label and `0186` estimate were superseded in merge order.

**Constitution** 1.1.1

## 1. Summary

Extend the existing restaurant kitchen pipeline with branch routing and one persisted station portion per batch and destination.

Keep `kitchen_orders` as the existing batch header. Keep `kitchen_order_items` as preparation allocations. Introduce station configuration, assignments and station portions without creating secondary restaurant orders or independent financial documents.

One common routing operation supplies explicit sends, automatic settlement submissions and verified offline replay.

The station portion becomes the identity for operational departure, offline delivery recovery and original kitchen printing. The original allocation remains the identity for preparation and retractions.

The plan incorporates research, data model, interface contracts and validation guidance in this document, following the structure used by specifications 019 and 020.

## 2. Technical context

| Area | Repository implementation |
|---|---|
| Application | Next.js 16 App Router, React 19, TypeScript |
| Persistence | PostgreSQL 18, Drizzle ORM, `src/lib/db/schema.ts` |
| Tenant transactions | `src/lib/db/tenant-context.ts`, `src/lib/db/with-auth-tenant.ts` |
| Authorization | `src/lib/auth/roles.ts`, `src/lib/auth/permission-cache.ts`, `src/lib/auth/require-fresh-permission.ts` |
| Branch scope | `src/lib/branches/scope.ts` |
| Reference validation | `src/lib/validation/tenant-references.ts` |
| Restaurant command handling | `src/lib/pos/restaurant-bill.ts` |
| Kitchen domain | `src/lib/pos/restaurant-kitchen.ts` |
| Service-type authorization | `src/lib/pos/restaurant-order-type-access.ts`, `src/lib/pos/restaurant-order-type-policy.ts` |
| Split lifecycle | `src/lib/pos/restaurant-bill-split.ts`, `restaurant-bill-split-apply.ts`, `restaurant-bill-void-split.ts` |
| POS settlement | `src/app/api/sales/route.ts` |
| Orders completion | `src/app/api/restaurant-orders/[id]/route.ts` |
| Live updates | `src/lib/websocket/broadcast.ts`, `src/hooks/useRealtimeData.ts` |
| Offline | `src/lib/pos/offline/`, `src/lib/validation/schemas/offline-pos.ts` |
| Printing | `src/lib/print/`, `src/hooks/useKitchenTicket.ts`, `src/hooks/useKitchenAutoPrint.ts` |
| Localization | `messages/ar/`, `messages/en/` |
| Tests | Jest, PGlite fixtures, isolated PostgreSQL concurrency tests, browser tests under `e2e/tests/` |

Before implementing application code, read the applicable installed Next.js guides and `.agents/skills/ui-sdk/SKILL.md`, including the required UI SDK documentation.

## 3. Constitution check before design

| Principle | Design treatment |
|---|---|
| I | Tenant-bearing tables, composite foreign keys, scoped transactions, forced RLS and cross-tenant tests. |
| II | Preserve existing pricing and settlement. No new station monetary columns or financial writers. |
| III | Test-first persistence and command coverage. No mocked persistence for database behavior. |
| IV | One PM-assigned migration placeholder with transactional compatibility and historical evidence preservation. |
| V | Localized UI SDK controls, Arabic and English, four viewport widths. |
| VI | Synthetic local fixtures only. No production data, deployment or credentials. |
| VII | Approved Q1–Q8 govern the implementation. Heavy review applies. |

No constitutional exception is proposed.

## 4. Phase 0 — Repository research and design decisions

### R1. Preserve the original batch

`submitHeld` in `src/lib/pos/restaurant-kitchen.ts` currently reads `kitchenProjection`, obtains all unsent quantities, creates one `kitchenOrders` record and inserts the corresponding `kitchenOrderItems`.

`projectOrders` reconstructs submitted, withdrawn and remaining quantities and handles legacy baselines.

**Decision** Extend `submitHeld` and its projections. Preserve one header per send and the existing `koi_verified_line` uniqueness rule.

Creating one header per station would disturb batch ordinals, split settlement, idempotency, existing offline references and live observation.

### R2. Place station lifecycle state below the batch

`ticketState`, `refreshTicket`, `kitchenTickets` and the kitchen update route currently use batch-level `leftScreenAt`, offline disposition and paid status.

**Decision** Add a station portion under the batch. Derive station activity from its own allocations, delivery state and departure evidence, plus applicable parent restrictions.

Retain batch activity as a compatibility summary. One station must never set the parent departure while another is eligible to remain active.

### R3. Preserve preparation and retraction identities

`withdraw` already records the original `kitchenOrderItemId` in `restaurantOrderItemVoids`, values the withdrawn quantity and consumes allocations newest first.

**Decision** Resolve the notice destination through the immutable original allocation and its portion. Do not recalculate it from current assignments.

Avoid additional station-level financial calculations and duplicate correction records.

### R4. Separate delivery evidence from printing

The current offline `LocalBatch` in `src/lib/pos/offline/queue.ts` has one `history`. `freezeBatch` signs that evidence. `replay.ts` and `settlement.ts` currently project one handoff into the batch header.

`OfflineTicket.tsx` records uncertainty before an original print attempt.

The online claim route stamps `kitchenOrders.printedAt` and `printedBy` once for the entire batch.

**Decision** Version station-aware evidence within the established offline command framework. Preserve an independent history and print claim for each station portion.

A print invocation cannot establish physical delivery. A physical delivery prevents an additional automatic preparation instruction.

### R5. Preserve the existing permission model

`ROLE_PERMISSIONS`, `PERMISSION_CATEGORIES` and `PERMISSION_LABELS` in `src/lib/auth/roles.ts` define the permission vocabulary. `getEffectivePermissions` enumerates those registered permission keys.

`rolePermissionOverrides.permissionKey` is a string field that accommodates `manageKitchenStations`.

**Decision** Register one additional permission. Reuse overrides, custom roles, permission invalidation and effective permission loading. No additional permission-storage table.

### R6. Preserve financial integration

`settleKitchen` is called by the existing sale and Orders completion flows. Its split arguments distinguish intermediate settlements and the automatic batch preserved on final settlement.

**Decision** Extend the existing transaction path. Do not introduce a kitchen dispatch request after payment commits.

### R7. Compatibility and rollout

Existing station-disabled branches retain the current contract. Historical rows lack station identity and may carry printed or unresolved offline evidence.

**Decision** Use explicit legacy handling. Associate legacy work with one General destination when a branch enables stations. Never infer multiple station receipts or independent original eligibility from old batch-wide evidence.

## 5. Project structure

### Proposed new implementation files

| Path | Responsibility |
|---|---|
| `src/lib/pos/kitchen-stations.ts` | Configuration reads, scoped writes, revision locking, assignments and administration. |
| `src/lib/pos/kitchen-routing.ts` | Authoritative routing, destination snapshots, portion grouping and fallback warnings. |
| `src/lib/pos/kitchen-station-progress.ts` | Pure station and combined readiness projections. |
| `src/lib/pos/offline/station-receipts.ts` | Versioned local receipt history, validation, freeze representation and recovery decisions. |
| `src/lib/validation/schemas/kitchen-stations.ts` | Strict configuration, station selection and assignment schemas. |
| `src/app/api/branches/[id]/kitchen-stations/route.ts` | Configuration read and revision-controlled write. |
| `src/app/api/kitchen-orders/stations/route.ts` | Authorized operational station selector metadata. |
| `src/components/restaurant/KitchenStationSettings.tsx` | Branch station administration. |
| `src/components/restaurant/KitchenStationSelector.tsx` | Branch and station selection. |
| `src/components/restaurant/KitchenStationProgress.tsx` | Front-of-house progress. |
| `src/components/pos/OfflineStationReceipts.tsx` | Per-destination offline evidence and local print actions. |
| `drizzle/0191_kitchen_stations.sql` | Official branch migration (predecessor `0190_restaurant_customer_display`). |
| `drizzle/meta/0191_snapshot.json` | Official migration snapshot. |

Existing domain, route, print, offline, UI and test files are extended in their current locations.

Avoid creating standalone service layers without a concrete caller.

## 6. Phase 1 — Data model

The following names and constraints are proposed implementation decisions. Existing database naming conventions remain authoritative during implementation.

### 6.1 Branch configuration

Extend `branches` in `src/lib/db/schema.ts`.

| Field | Type and constraint | Meaning |
|---|---|---|
| `kitchenStationsEnabled` | Boolean, non-null, default false | Opt-in station routing. |
| `kitchenStationRevision` | Integer, non-null, default 0, non-negative | Monotonic configuration version. |

Keep `branches.kitchenOutput` independent.

General is identified by the station's permanent designation. A separate default pointer is unnecessary.

### 6.2 `kitchen_stations`

| Field | Type and constraint |
|---|---|
| `id` | UUID primary key |
| `tenant_id` | UUID, non-null |
| `branch_id` | UUID, non-null |
| `name` | Non-empty trimmed English name, bounded to 100 characters |
| `name_ar` | Non-empty trimmed Arabic name, bounded to 100 characters |
| `is_general` | Boolean, non-null, default false |
| `is_active` | Boolean, non-null, default true |
| `created_at` | Timestamp, non-null |
| `updated_at` | Timestamp, non-null |

Constraints and indexes:

- Composite foreign key `(tenant_id, branch_id)` to `branches`.
- Unique `(tenant_id, branch_id, id)` for scoped references.
- Unique partial index on `(tenant_id, branch_id)` where `is_general`.
- Check preventing an inactive General station.
- Separate normalized branch-local unique indexes for English and Arabic names.
- Index `(tenant_id, branch_id, is_active, id)` for selection.
- Permanent General identity across disable and re-enable.

Normalize names consistently before validation and persistence. Reject whitespace-only names and conflicting normalized labels. Use database uniqueness to arbitrate concurrent creation.

The configuration transaction establishes General before enabling routing. Enforce the enabled-branch General invariant on every configuration write and cover direct malformed persistence in migration tests.

Ordinary administration performs no hard deletion of historical stations.

### 6.3 `kitchen_station_assignments`

Use one assignment table with two mutually exclusive reference columns.

| Field | Type and constraint |
|---|---|
| `id` | UUID primary key |
| `tenant_id` | UUID, non-null |
| `branch_id` | UUID, non-null |
| `station_id` | UUID, non-null |
| `item_id` | Nullable UUID |
| `category_id` | Nullable UUID |
| `updated_at` | Timestamp, non-null |

- Exactly one of `item_id` and `category_id` must be populated.
- Scoped station foreign key `(tenant_id, branch_id, station_id)`.
- Tenant-qualified item reference to `items(tenant_id,id)`.
- Tenant-qualified category reference to `categories(tenant_id,id)`.
- Add the missing compatible composite category candidate key if absent from the migration ancestry.
- Unique partial indexes for `(tenant_id, branch_id, item_id)` and `(tenant_id, branch_id, category_id)`.
- Index `(tenant_id, branch_id, station_id)` for impact review.

The existing `items.categoryId` supplies the direct category. Do not implement inherited parent-category routing without a separate approved requirement.

Retain assignments to inactive stations as identifiable configuration issues. The resolver skips invalid destinations, and explicitly authorized changes can replace or clear those assignments.

Catalogue deletion behavior must be reconciled with the existing item/category deletion routes. Removing a current assignment may be permitted as part of an authorized catalogue deletion. Historical allocations remain independent from current assignments.

### 6.4 `kitchen_station_portions`

One row represents one station's share of one accepted batch.

| Field | Type and constraint |
|---|---|
| `id` | UUID primary key, stable print and delivery identity |
| `tenant_id`, `branch_id` | UUID, non-null |
| `restaurant_order_id`, `kitchen_order_id` | UUID, non-null |
| `station_id` | UUID, non-null for routed portions |
| `station_name`, `station_name_ar` | Immutable submitted label snapshot |
| `routing_revision` | Non-negative integer |
| `routing_source_version` | Version distinguishing routed and legacy handling |
| `left_screen_at` | Nullable timestamp |
| `departure_reason` | Constrained nullable terminal reason |
| `handoff_state` | Nullable constrained disposition |
| `handoff_revision` | Nullable positive integer |
| `handoff_at`, `handoff_by` | Nullable timestamp and tenant user |
| `handoff_digest` | Nullable evidence digest compatible with existing offline evidence |
| `delivery_required` | Boolean, non-null, default false |
| `dispatched_at` | Nullable timestamp of the committed preparation dispatch |
| `dispatch_source` | Nullable constrained origin identifying online or recovered work |
| `resolved_at`, `resolved_by`, `resolution_reason` | Nullable resolution evidence |
| `printed_at`, `printed_by` | Nullable first original-print evidence |
| `print_origin` | Nullable online, offline or inherited original evidence |
| `created_at`, `updated_at` | Non-null timestamps |

Constraints:

- Unique `(tenant_id, kitchen_order_id, station_id)`.
- Unique `(tenant_id, kitchen_order_id, id)` to bind allocations.
- Reference `(tenant_id, branch_id, restaurant_order_id)` to `restaurant_orders`, using its existing `ro_branch_key`.
- Reference `(tenant_id, restaurant_order_id, kitchen_order_id)` to `kitchen_orders`, using `ko_offline_owner`.
- Reference the station through `(tenant_id, branch_id, station_id)`.
- Tenant-qualified user references for receipt, resolution and printing actors.
- Validate the nullable groups for offline evidence and resolution.
- A resolved receipt requires an outcome, actor, reason and time.
- A station receipt cannot have negative or decreasing revisions.
- A handed receipt cannot acquire an automatic redispatch.
- An original claim can transition from unclaimed to claimed once.

Indexes:

- `(tenant_id, branch_id, station_id, updated_at, id)`.
- Outstanding portions by `(tenant_id, branch_id, station_id)` with applicable active/departure predicate.
- Unresolved deliveries by `(tenant_id, branch_id, station_id, updated_at)` where `delivery_required`.
- Batch and order references needed by projection and settlement.

Use explicit separate fields for original print and delivery evidence. A local original print attempt can coexist with uncertain delivery.

### 6.5 Existing allocation extension

Extend `kitchenOrderItems` with nullable `stationPortionId`.

Add a composite reference from `(tenant_id, kitchen_order_id, station_portion_id)` to the original station portion.

- Existing allocations retain their original identities, `submittedQuantity`, legacy baseline and preparation status.
- New routed allocations require a valid station portion.
- Legacy single-kitchen allocations remain interpretable through the compatibility path.
- Maintain `koi_verified_line` and all existing batch/line references.
- Reject duplicate allocation membership, orphaned routed allocations and batch-mismatched portion references.

No copied sale line, unit price or station charge is introduced.

### 6.6 Retractions and activity

Continue using `restaurantOrderItemVoids` and its existing correction uniqueness, value, reason and acknowledgment columns.

Resolve its station through the recorded allocation. Include immutable station identity and label in authorized notice projections and audit metadata.

Use `logActivityTx` from `src/lib/utils/activity-log.ts` for configuration changes, delivery resolutions and other required actor-attributed operations.

Extend the existing `posOfflineActionEvents` handoff details with station identity, portion identity, original receipt revision and outcome. Preserve the original offline actor separately from a reviewer or resolving operator.

### 6.7 Legacy header compatibility

`kitchen_orders` currently carries:

- `batchNo`, `status`, `leftScreenAt`
- `printedAt`, `printedBy`
- `offlineSubmittedAt`, `offlineHandoff`, `offlineHandoffRevision`
- `offlineHandoffDigest`, `offlineHandoffBy`, `offlineHandoffAt`
- `offlineDeliveryRequired`

The current `ko_offline_state` check ties delivery-required status to the existing batch-level disposition.

Do not write arbitrary mixed station values into that constrained field.

Use the following compatibility contract:

1. Disabled and genuinely legacy batches continue using the established header representation.
2. Station-aware batches derive their operative delivery and print decisions from station portions.
3. Provide a version discriminator on the header or equivalent explicit persisted routing marker.
4. Extend the migration's header consistency constraints to permit the station-aware representation while retaining full legacy validation.
5. Preserve original offline submission time and aggregate outstanding-delivery discovery.
6. A mixed header summary must never make a delivered portion eligible for dispatch.
7. Header `leftScreenAt` is a whole-batch departure only. A station-only departure is recorded on its portion.
8. Existing header original claims remain authoritative for legacy records.

The exact check-constraint expressions belong in the migration implementation and its direct persistence tests.

## 7. Migration and tenant isolation

### 7.1 Migration contract

Official branch migration `drizzle/0191_kitchen_stations.sql` (journal index 191, snapshot `drizzle/meta/0191_snapshot.json`), following predecessor `0190_restaurant_customer_display`.

The journal entry and snapshot are recorded in merge order.

Use the current ancestry established by:

- `drizzle/0166_restaurant_kitchen_integrity.sql`
- `drizzle/0168_branch_kitchen_output.sql`
- `drizzle/0171_offline_pos_devices.sql`
- `drizzle/0175_restaurant_bill_split.sql`
- `drizzle/0179_restaurant_delivery_split.sql`
- `drizzle/0190_restaurant_customer_display.sql`

Implementation requirements:

- Execute inside the existing migration transaction.
- No transaction boundary statements or concurrent index creation.
- Do not edit previously applied migrations.
- Add defaults that preserve existing single-kitchen behavior.
- Create required candidate keys before dependent foreign keys.
- Avoid unconditional historical redistribution.
- Preserve the existing print, delivery, withdrawal and payment evidence.
- Record any actual data-changing operation in the implementation PR.
- Test migration replay, failed migration rollback and representative legacy data.

### 7.2 Existing work on activation

On first enablement under the configuration lock:

1. Establish the branch General station.
2. Identify genuine legacy active allocations and unresolved handoff records.
3. Preserve their existing batch and allocation identities.
4. Expose them as one General destination using a compatibility projection or idempotent materialization.
5. Transfer or inherit any previous batch print claim without creating another original.
6. Avoid rewriting completed financial or preparation history.
7. Preserve the historical single-destination nature of old handoff evidence.

Prefer a lazy compatibility projection for untouched history. Materialize an original General portion once when a legacy operation requires persisted station-specific state. Use uniqueness and parent locking to prevent repeated materialization.

### 7.3 RLS and grants

Every new tenant table receives:

- `tenant_id` and explicit tenant predicates.
- `ENABLE ROW LEVEL SECURITY`.
- `FORCE ROW LEVEL SECURITY`.
- Tenant policy matching the `app.tenant_id` convention in migration 0166.
- Restrictive branch policy using `pospay_branch_scope_all()` and `pospay_branch_scope_ids()`.
- Required `app_user` grants consistent with repository grant expectations.

Update:

- `src/lib/db/test-support/app-user-grant-expectations.ts`
- `src/lib/billing/delete-tenant.ts`
- Relevant fixture declarations in `src/lib/db/test-support/`
- Tenant-reference validation where new composite references require registration.

Tenant deletion must remove dependent station records in safe dependency order without ordinary configuration gaining historical deletion authority.

### 7.4 Deployment compatibility

Use additive deployment-compatible schema changes. Old clients providing a legacy whole-batch action cannot operate ambiguously on routed batches.

Require explicit station context for routed writes. Preserve old writes only where the server can establish genuine single-kitchen compatibility.

Do not enable station routing for a branch before its required register, KDS and printing clients support per-station contracts.

## 8. Permissions and effective authorization

### 8.1 Permission registration

In `src/lib/auth/roles.ts`:

- Register `manageKitchenStations` with `owner` and `manager` defaults.
- Add it to `PERMISSION_CATEGORIES.Restaurant`.
- Add its English `PERMISSION_LABELS` entry.
- Preserve existing order-taking, management, custom-role and escalation restrictions.

In `src/lib/auth/require-fresh-permission.ts`, map `manageKitchenStations` to `restaurant` in `PERMISSION_MODULE`.

Review compatibility with:

- `src/lib/auth/permission-cache.ts`
- `src/lib/validation/schemas/role-permissions.ts`
- `src/app/api/role-permissions/route.ts`
- `src/app/api/role-permissions/reset/route.ts`

Do not introduce a parallel permission registry or derive administrative authority directly from role strings.

### 8.2 Effective permission API

`GET /api/role-permissions/effective` is implemented by `src/app/api/role-permissions/effective/route.ts`.

The existing endpoint returns:

- `permissions`
- `allowedOrderTypes`
- `canDispatchDelivery`

Ensure `permissions.manageKitchenStations` is enumerated through `getEffectivePermissions`.

Preserve the endpoint's owner, custom-role, tenant override and unavailable-override behavior. Existing unavailable override resolution returns HTTP 503 when applicable.

Do not overload `canDispatchDelivery` for kitchen station access.

### 8.3 Client gates

Use:

- `useEffectivePermissions` from `src/hooks/useEffectivePermissions.ts`.
- `useResolvedPermission` and `usePermissionsPending` from `src/hooks/usePermission.ts`.

Require resolved, fresh permission data before protected reads, controls, subscriptions and automatic printing.

`usePermission` currently permits role-default fallback while loading. It is unsuitable for the new protected station gates.

Replace the existing KDS `stationLocked` dependency on the fallback hook for affected controls.

| Capability | Gate |
|---|---|
| Configuration data and mutations | Resolved `manageKitchenStations` plus branch and restaurant eligibility |
| Operational selection and board read | Resolved `takeRestaurantOrders` or `manageRestaurantOrders` |
| Send | Resolved `takeRestaurantOrders` and permitted service type |
| Preparation, acknowledgment, dismissal, resolution | Resolved `manageRestaurantOrders` |
| Cashier print | Resolved `takeRestaurantOrders` and eligible output mode |
| Kitchen print | Resolved `manageRestaurantOrders` and eligible output mode |
| Payment | Existing `canCollectPaymentFor` and server-side authorization |

Handle loading, missing maps, stale maps, failed requests, identity changes and revoked permissions. Clear protected results on loss of authorization. Do not use an old cached grant to initiate a station action.

Preserve the explicitly authorized prepared-register offline authority model. Online hook failure never grants offline access.

### 8.4 Server enforcement

For configuration:

1. Authenticate with existing company session handling.
2. Refuse unavailable effective permissions before evaluating administrative action.
3. Require `manageKitchenStations`.
4. Establish restaurant eligibility and explicit branch scope.
5. Validate references and configuration revision.
6. Perform the transaction-time authorization check using the existing fresh-permission mechanism for protected configuration writes.
7. Save activity evidence in the same transaction.

For operations preserve existing `requireAnyPermission`, `requirePermission`, `canTakeOrderType`, `scopeOf`, `branchFilter`, `requireBranchAccess` and scoped parent reads.

Preserve current protected retraction reads requiring `manageRestaurantOrders`.

A denied configuration-specific grant maps to `KITCHEN_STATION_FORBIDDEN`. Preserve `503` and existing hierarchy refusals.

### 8.5 Permission administration

Update:

- `src/app/c/[slug]/settings/role-permissions/page.tsx`
- `messages/ar/settings.json`
- `messages/en/settings.json`

Register the new key in `PERMISSION_LABEL_KEYS`. Verify search, grant, revocation, reset and custom-role display.

## 9. API contracts

### 9.1 New administrative API

`GET /api/branches/[id]/kitchen-stations`

Return the scoped configuration, including:

- Branch identity, enabled state and revision.
- General identity.
- Stations and localized labels.
- Current assignments.
- Missing or inactive assignment information.
- Authorized deactivation impact and blocking work summaries.

Use bounded or paginated catalogue reads where appropriate.

`PUT /api/branches/[id]/kitchen-stations`

Accept a strict revision-controlled change set.

| Input | Rule |
|---|---|
| `expectedRevision` | Required non-negative integer |
| `enabled` | Optional Boolean change |
| Station changes | Explicit creation, rename, activate or deactivate operations |
| Assignment changes | Explicit item/category set or removal |
| Destination | Scoped station identity, never an arbitrary label |

Validate complete input before mutation. Reject duplicate changes to the same subject in a request. Lock configuration, compare revision, apply the changes and audit atomically.

Return the new revision and canonical saved values.

Refuse stale revisions, invalid destinations, missing references, General removal and busy deactivation using the specification codes.

Reuse established idempotent-write infrastructure for configuration requests. Bind the request fingerprint to branch, operation, revision and normalized change set.

### 9.2 Operational station discovery

`GET /api/kitchen-orders/stations?branchId=<uuid>`

Return only active authorized station identities and bilingual names, routing status and revision.

- Require ordinary kitchen read authority.
- Keep administrative assignments and impact details outside this response.
- Validate branch scope before returning station metadata.
- Return private, non-cacheable operational responses.
- Allow the client to distinguish disabled routing from an unavailable read.

Preserve `GET /api/kitchen-orders?view=outputs` for existing output discovery.

### 9.3 Existing send routes

| Route | Change |
|---|---|
| `POST /api/restaurant-orders/[id]/send` | Invoke routed `submitHeld` for normal sends. Preserve `expectedUpdatedAt`, `billCommand`, table, order type and unpaid checks. |
| `POST /api/sales` | Route the automatic batch within existing checkout and split transactions. |
| `PUT /api/restaurant-orders/[id]` | Preserve Orders completion, linked completion and cancellation behavior. |
| Existing prepared direct requests | Extend the verified prepared-command path, including `isPrepared` and `direct`. |

The ordinary `sendRestaurantOrderSchema` remains strict. The client cannot choose the authoritative station.

The result includes the existing order, batch and sent quantity plus station summary and fallback warnings.

A successful empty send retains the existing no-batch result.

### 9.4 Kitchen reads

Extend:

- `src/app/api/kitchen-orders/route.ts`
- `src/app/api/kitchen-orders/[id]/route.ts`
- `src/lib/validation/schemas/restaurant.ts`

Support authorized `branchId` and `stationId` filtering. Omit `stationId` for an explicitly selected All stations read. Keep existing output query separate.

Preserve:

- `activeOnly`
- `updatedSince`
- `departedSince`
- `afterUpdatedAt`
- `afterId`
- `pageSize`
- `offlineDeliveryRequired`
- `X-Server-Time`
- `X-Kitchen-Scope`

Station-specific responses contain filtered allocations and notices, station-level activity, relevant print items and authorized delivery state. Exclude prices, modifier amounts, tender details, unrelated station lines and private customer fields.

Use explicit response DTOs. `projectOrders` currently spreads line and header data, so filtering UI markup alone is insufficient.

All stations returns one parent card with station-grouped active work and non-duplicated quantities.

### 9.5 Preparation commands

`PUT /api/kitchen-orders/[id]/items/[itemId]`

Extend the strict request with routed station context alongside existing `status`, `expectedStatus` and `expectedRemainingQuantity`.

Validate the allocation against its original portion under the parent lock.

`PUT /api/kitchen-orders/[id]`

Extend the discriminated operation schema.

| Action | Scope |
|---|---|
| `all_ready` | Selected station or explicitly confirmed all-station scope |
| `mark_served` | Selected station or explicitly confirmed all-station scope |
| `bump` | Eligible paid portion or explicitly confirmed whole-batch scope |
| `resolve_delivery` | Exactly one station receipt, expected revision, verified outcome and reason |

For routed batches prevent omitted or ambiguous write scope. Preserve existing legacy command shapes only for genuine legacy batches.

Include scope and station identity in idempotency fingerprints.

Retain recognized per-line savepoint handling and `complete`, `partial`, `failed`, `skipped` results from `prepareTicket`.

### 9.6 Retractions

Extend:

- `GET /api/kitchen-orders/retractions`
- `POST /api/kitchen-orders/retractions/[id]/acknowledge`

The current GET rejects any query string. Replace that restriction with explicit validated scope parameters.

Filter notices through the recorded allocation and immutable destination. Support outstanding notices for departed or inactive historical destinations in an authorized notices view.

The acknowledgment route currently accepts an empty strict body. Extend it with explicit routed station context and preserve the existing acknowledgment identity and actor.

Do not expose protected withdrawal value through the kitchen DTO.

### 9.7 Station print claim

`POST /api/kitchen-orders/[id]/print`

Extend the existing strict request with `stationId` for routed work. Preserve:

- `branchId`
- `screen` as `cashier` or `kds`
- `automatic`
- `expectedUpdatedAt`

Add a portion-specific version when the projected print source can change independently of the header.

Validate branch, station, output eligibility, actor and selected portion. For automatic claims recheck active work, remaining quantity, freshness and delivery suppression.

Claim one portion atomically with a conditional update on its unclaimed original fields. A repeated manual request returns COPY. A repeated automatic request suppresses invocation.

An automatic claim must never use ordinary idempotent response replay that returns a previous first-claim result as permission to invoke the browser again.

Keep the existing header claim logic exclusively for legacy tickets.

### 9.8 Offline routes

Extend existing contracts in:

- `src/app/api/pos/offline/snapshot/route.ts`
- `src/app/api/pos/offline/ready/route.ts`
- `src/app/api/pos/offline/actions/route.ts`
- `src/app/api/pos/offline/sync/route.ts`
- `src/app/api/pos/offline/reviews/[reviewId]/route.ts`
- Existing approve, reject, resolve and preparation-resolution routes.

Use the existing command types `kitchen.send`, `kitchen.handoff`, `sale.create`, `payment.verify` and `order.complete`. Version their station evidence instead of introducing a second offline queue.

## 10. Routing and order lifecycle

### 10.1 Authoritative routing

Implement `src/lib/pos/kitchen-routing.ts` as the shared routing boundary.

Normal online flow:

1. Read the scoped branch and establish the applicable configuration lock.
2. Lock and validate the original restaurant order.
3. Obtain the confirmed `kitchenProjection` including legacy reconciliation.
4. Select only positive unsent quantities.
5. Load eligible item and direct category references in bounded set queries.
6. Load their branch assignments and relevant station records together.
7. Validate tenant and branch ancestry.
8. Resolve active item override, active category default, then General.
9. Record the routing revision and immutable destination labels.
10. Group lines by destination without merging different instructions.
11. Insert one batch header, its station portions and existing allocations.
12. Update the original order version once and return the confirmed projection.
13. Publish the existing batch-level creation notification after commit.

Use no pricing, tax or accounting calculations inside the routing helper.

An inaccessible supplied reference is a refusal. An ordinary missing assignment is a fallback.

Fail a recognized incomplete routing decision with `KITCHEN_ROUTING_FAILED`. Do not swallow unexpected database errors or return a successful partial batch.

### 10.2 Read projections and preparation

Extend `projectOrders`, `kitchenProjection`, `ticketState`, `kitchenTickets`, `lockTicket`, `refreshTicket` and `prepareTicket` in `src/lib/pos/restaurant-kitchen.ts`.

Maintain a single allocation projection and separately derive:

- Financially remaining submitted quantity.
- Operational station activity.
- Per-station preparation status and counts.
- Combined batch status.
- Whole-order readiness.
- Outstanding withdrawal notices.
- Delivery verification state.

Preserve the current transition table:

| Current status | Eligible next status |
|---|---|
| `pending` | `preparing`, `cancelled` |
| `preparing` | `ready`, `cancelled` |
| `ready` | `served`, `cancelled` |
| `served` | None |
| `cancelled` | None |

Use `aggregatePreparation` semantics on the selected eligible allocations. Fully withdrawn and cancelled quantities do not contribute to active preparation.

For whole-order readiness, require no eligible unsent quantity, no outstanding unknown preparation commitment, every applicable live portion ready or served, and at least one ready portion.

Physical handoff alone supplies no readiness evidence. Preserve a distinct delivered or verification state where preparation status cannot be established.

### 10.3 Departure

Record portion-level departure on station completion or eligible dismissal.

A whole-batch departure becomes applicable only after all eligible portions depart or an existing whole-order lifecycle operation requires it.

Prevent one station's `refreshTicket` result from closing its siblings.

Existing paid eligibility remains derived from authoritative sales, branch match, sale status and split completion. Avoid a station-local paid flag that diverges from the original obligation.

### 10.4 Corrections

Preserve:

- `src/app/api/restaurant-orders/[id]/items/[itemId]/route.ts`
- `src/app/api/restaurant-orders/[id]/route.ts`
- `withdraw` and `validateReason` in `src/lib/pos/restaurant-kitchen.ts`

Consume unsent quantities first. Keep the existing deterministic newest-batch-first ordering for submitted allocations.

Preserve `affectedQuantity`, `affectedSentQuantity`, replacement and correction identities. Determine the original station from the withdrawn allocation.

Recalculate station activity without erasing the old served/cancelled state. Publish affected batch updates and retain notices independently of active preparation.

### 10.5 Financial integration

Inspect all current callers of `submitHeld` and `settleKitchen`.

`src/app/api/sales/route.ts` contains ordinary and split settlement integrations. `src/app/api/restaurant-orders/[id]/route.ts` handles ordinary and linked completion.

Preserve:

- Automatic submission before final transaction success.
- The first split settlement's automatic batch.
- Intermediate split protections.
- The final split's preserved `splitAutomaticBatchId`.
- Earlier dine-in departures and existing pending-cancellation behavior.
- The active automatic settlement batch.
- Outstanding non-dine-in paid work.
- Linked completion without resubmission.

Keep `src/app/api/sales/[id]/route.ts` void behavior and split restoration free of new preparation creation.

Do not add new GL, stock, sale, receipt or tender writers.

Compare authoritative financial projections using existing money helpers. Retain `numeric(14,3)` or `numeric(16,3)` storage where already used, bigint minor-unit arithmetic and existing currency rounding.

## 11. Concurrency and lock order

### 11.1 Existing global order

`docs/pospay/LOCK_ORDER.md` is authoritative.

| Slot | Existing lock |
|---|---|
| 1 | Applicable `pos_opening_entries` shift row |
| 2 | POS branch-bills advisory lock, ordered by branch ID |
| 3 | Applicable booking, waitlist and service-deposit advisory locks |
| 4 | `restaurant_orders`, `sales_orders` |
| 5 | `work_orders` |
| 6 | `sales` |
| 7 | `users` |
| 8 | `customers` |
| 9 | `gift_cards` |
| 10 | Document-number counter advisory lock |
| 11 | `items`, `warehouse_stock` |
| 12 | `tenant_usage` through tracked inserts or deletes |
| 13 | Fiscal-year and ledger-account locks, followed by ledger writes |

Skip irrelevant slots. Do not invert any occupied pair.

### 11.2 Proposed station configuration serialization

Introduce one transaction-scoped branch routing advisory lock before the restaurant order slot, after applicable existing branch-bills and policy locks.

Use a stable tenant-plus-branch identity separate from existing advisory namespaces.

- Shared acquisition for routing-dependent submissions, relevant preparation/receipt changes and correction writers that can create a deactivation blocker.
- Exclusive acquisition for enablement, deactivation, assignment changes and configuration revision writes.
- If a request covers multiple branches, acquire them in deterministic branch-ID order.
- Revalidate any branch discovered by an initial non-locking scoped preview after the parent order is locked.

The proposed placement is after any applicable station 5.5 delivery-policy lock described in `specs/020-delivery-zones-hours/plan.md` and before slot 4. Avoid introducing a conflicting order between service, delivery and kitchen policies.

This is a proposed technical extension requiring PM integration with the current lock document. It is not an existing approved slot in `LOCK_ORDER.md`.

Update the lock document and the matching explanation beside `loadSimpleKinds` in `src/lib/validation/tenant-references.ts` during implementation.

### 11.3 Writer inventory

| Writer | Required sequence |
|---|---|
| Branch configuration | Exclusive routing lock, configuration revision, scoped station and assignment rows in ID order, blocking-work check, audit. |
| Explicit send | Applicable shift/branch locks, shared routing lock, original order, kitchen children, submission writes. |
| Settlement | Existing shift and branch-bills order, applicable policy locks, routing lock, original order and remaining global financial sequence. |
| Correction | Existing shift and branch locks, routing lock, order, original batch and allocations, correction and notice writes. |
| Preparation | Shared routing guard where needed, original order, batch, station portions ordered by ID, allocations ordered by ID. |
| Acknowledgment | Resolve scoped parent, then original order, batch, affected station portion and withdrawal row. |
| Print | Scoped parent order before portion claim. Avoid taking configuration locks after the parent. |
| Offline replay | Preserve existing device/action serialization. Acquire required business locks before original order and station writes. |
| Offline settlement | Integrate routing guard into the existing sale transaction before its order lock. |
| Delivery resolution | Original order, batch, selected portion, expected receipt revision, event and activity evidence. |

The existing `lockTicket` order is parent, batch, allocations. Insert portion locks consistently between batch and allocation locks for routed paths.

Do not take a newly introduced configuration lock inside `submitHeld` after a caller has already locked its order. Pass a verified routing context from the outer transaction.

Audit implicit foreign-key locks and `track_storage` triggers. Avoid new tracked inserts ahead of required stock locks on financial paths. Use the existing order transaction and known safe write points.

Test real conflicting operations with isolated PostgreSQL. PGlite alone cannot establish deadlock freedom.

## 12. Offline register design

### 12.1 Prepared snapshot

Extend:

- `src/lib/pos/offline/snapshot.ts`
- `src/lib/pos/offline/prepare.ts`
- `src/lib/pos/offline/local.ts`
- `src/lib/pos/offline/pricing.ts`

The snapshot already contains authorized menu items with `group`, links, bills, tables, company, branch, grant and allowed order types.

Add station routing evidence for the prepared branch:

- Enabled state and routing revision.
- General identity and bilingual label.
- Eligible station identities and labels.
- Authorized item/category routing, or resolved per-menu-item destinations with source and fallback information.
- Version identifying the station-aware representation.

Bind the routing evidence to the server-authenticated snapshot and replay evidence. The existing manifest authenticates a content digest, while the separate `pos-prices` evidence supplies replayable menu pricing.

Provide server-verifiable historical routing provenance to replay, using an authenticated routing payload bound to the same snapshot, device scope, tenant, branch and grant. A client-supplied station ID or local snapshot digest by itself is insufficient proof.

Current configuration changes do not rewrite an accepted offline preparation destination.

### 12.2 Versioned local batch

Extend `LocalBatch`, `submitPortions`, `automaticBatch`, `disposition`, `canPresent` and `freezeBatch` in `src/lib/pos/offline/queue.ts`.

A station-aware local batch retains:

| Field | Meaning |
|---|---|
| `batchId` | Original local batch UUID preserved through replay |
| `clientOrderId` | Existing original register bill identity |
| `submittedAt` | Original preparation time |
| `routingVersion` | Station-aware evidence version |
| `routingRevision` | Prepared configuration revision |
| `items` | Original confirmed unsent lines and instructions |
| `portions` | Exactly one destination record for each represented station |
| Portion membership | Original order-line references and quantities |
| Receipt history | Ordered revisions beginning with `unspecified` |
| Print evidence | Independent original reservation or claim and its outcome |

Derive each portion from the authorized snapshot. Verify the membership is a complete disjoint partition of the original local submission.

Do not put station receipts into the financial receipt collection as if they were sales receipts.

### 12.3 Durability and action queue

Reuse the current encrypted partition and strict durability transactions in:

- `src/lib/pos/offline/store.ts`
- `src/lib/pos/offline/queue.ts`
- `src/lib/pos/offline/sync.ts`

Preserve existing partition keys, grant restrictions, revision checks, protected payment attempts and action sequencing.

Persist the complete updated local bill, original batch, all receipt histories and associated action before displaying local success.

For settlement, preserve the existing atomic write covering required preparation, cash or credit evidence and applicable receipt or allowance updates.

A station-specific `kitchen.handoff` action identifies batch, station, revision, reported time and disposition. It does not replace another station's receipt.

Use an existing nested encrypted-record extension where practical. Avoid an independent IndexedDB database or an unnecessary store-version change. Coordinate any required version increase with the delivery-draft store design in specification 020.

### 12.4 Receipt state machine

| Accepted evidence | Automatic behavior | Subsequent action |
|---|---|---|
| `unspecified` | No preparation dispatch | Authorized verification required |
| `uncertain` | No preparation dispatch | Authorized verification required |
| `handed` | Suppress preparation and automatic original | Preserve historical delivery |
| `not_handed` | Dispatch eligible original portion once | Persist dispatch evidence |
| Resolved as received | Suppress preparation | Preserve resolution actor, reason and time |
| Resolved as not received | Dispatch once if destination remains eligible | Preserve resolution and dispatch evidence |
| Destination unavailable | No automatic assignment change | Explicit operational review |
| Already dispatched | No redispatch | Return prior outcome |
| Invalid or incomplete evidence | No dispatch | Existing protected review or quarantine |

A valid confirmed-undelivered station can recover even when a sibling remains uncertain.

Receipt evidence cannot regress from handed or dispatched to an automatically eligible state. Preserve the existing restriction against changing uncertainty into non-receipt without authorized verification.

A stale revision returns `409 Delivery changed`.

### 12.5 Freeze, verification and replay

Extend:

- `src/lib/validation/schemas/offline-pos.ts`
- `src/lib/pos/offline/replay.ts`
- `src/lib/pos/offline/settlement.ts`
- `src/lib/pos/offline/intake.ts`
- `src/lib/pos/offline/review.ts`
- `src/lib/pos/offline/disposal.ts`

Support both existing and station-aware submission and frozen evidence shapes. Discriminate them explicitly. Preserve the established signing, verification and archived-command mechanisms.

Station-aware freeze must bind:

1. Original batch, actor scope, client order and submission time.
2. Original line identities, quantities, modifiers and notes.
3. Trusted routing provenance.
4. Each station identity and allocation membership.
5. Each complete revision history and latest disposition.
6. Relevant local original-print evidence.

Maintain deterministic ordering in the existing canonical representation.

Update the synchronization publication guard. A receipt change during freezing invalidates the stale freeze. Preserve newer local evidence and obtain a coherent snapshot before retrying.

Use `validatePortions` against the authoritative original bill and historical evidence. Verify exact station partition membership independently from current availability.

Within one accepted replay transaction:

- Recover or create the original batch once.
- Persist all verified station portions and receipt evidence.
- Determine independent delivery decisions.
- Set the first dispatch timestamp conditionally for eligible confirmed-undelivered portions.
- Exclude handed and unresolved portions from active preparation.
- Preserve the original action-to-batch relationship.
- Persist the resulting station outcomes before returning success.
- Publish one appropriate parent event after commit.

Submission and receipt evidence must remain recoverable if the client loses the response.

The original batch and existing unique station membership supply the persistent duplicate boundary. Conditional updates prevent a second dispatch race.

### 12.6 Explicit and automatic offline submissions

Cover all existing entry points:

- `kitchen.send`
- `kitchen.handoff`
- `sale.create` with `automatic`
- `payment.verify` with `automatic`
- `order.complete`
- Review approval and eligible late recovery

The existing `settlement.ts` passes automatic preparation data into the sale route. Extend the validated binding to carry the station-aware routing and receipt context.

Never let ordinary `submitHeld` recalculate a valid historical offline destination from changed live assignments.

### 12.7 Review, delivery queue and disposal

`deliveryQueue` in `src/lib/pos/offline/sync.ts` currently deduplicates by batch ID.

Change the station-aware representation to use the original batch and station, or the stable server portion UUID, with revision-aware merging.

Update `src/components/restaurant/OfflineDelivery.tsx` to display individual station receipts, their outstanding reason and permitted resolution actions.

For unavailable original stations expose the historical destination and allow authorized staff to record verified manual handoff or other existing permitted review dispositions. No automatic redirection.

Keep financial review and preparation review independently auditable.

`disposable` must consider every station receipt associated with the original action. Do not delete recovery evidence while any station requires resolution or while an existing financial disposition remains outstanding.

Include `sale.create` and `payment.verify` origins when attaching station resolution evidence. The current batch-resolution lookup limited to `kitchen.send` is insufficient for automatic batches.

### 12.8 Offline delivery drafts

Where specification 020 is implemented, register-local delivery drafts remain unaccepted until the existing confirmation operation succeeds.

They cannot produce offline preparation, station receipts or an original station ticket before acceptance.

After successful confirmation, use the common routed submission transaction and preserve the original draft confirmation identity on retry.

## 13. Printing and original claims

### 13.1 Existing output modes

| Mode | KDS presentation | Connected printing |
|---|---|---|
| `kds` | Yes | None |
| `cashier` | No | Cashier |
| `cashier_kds` | Yes | Cashier |
| `kitchen_pc` | Yes | Kitchen PC |

Keep `src/lib/print/output-mode.ts` and `branch-outputs.ts` authoritative.

The enabled prepared-register outage workflow continues to offer the applicable local browser ticket under its existing offline authority.

### 13.2 Station document projection

Extend:

- `src/lib/print/documents.ts`
- `src/lib/pos/offline/documents.ts`
- `src/hooks/useKitchenTicket.ts`
- `src/components/restaurant/KitchenPrintActions.tsx`

The kitchen document source carries the original station identity and bilingual label.

Filter `printItems` and withdrawals server-side to the selected portion. Validate the document's batch, branch and station association before rendering.

Each ticket contains:

- Station name.
- Original order number and service type.
- Original batch and send time.
- Available table and server.
- That station's item names, submitted quantities, modifiers and notes.
- Applicable withdrawn and remaining quantities.
- The existing full-withdrawal warning where applicable.

No price, totals, tax, service charge, delivery fee, tender or private guest contact.

A VOID document contains one original-station withdrawal and its reason, quantity and time.

A multi-station cashier action requests separate documents and separate first-claim decisions. One failed destination cannot convert an already claimed sibling into another original.

### 13.3 Browser coordination

`src/lib/print/device-print-state.ts` currently persists `printedBatchIds`, validates UUIDs, limits the list to 1024 entries and uses browser locks.

Use the station portion's UUID for station-aware print reservation. The identity must remain stable across permitted devices and recovery.

Version local print storage where necessary. Preserve legacy header evidence and device-local enablement safely.

Update:

- `src/hooks/useKitchenAutoPrint.ts`
- `src/hooks/useKitchenTicket.ts`
- `src/components/restaurant/KitchenPrintBaseline.tsx`
- `src/components/restaurant/KitchenAutoPrintToggle.tsx`

Retain the parent creation notification. Expand it into eligible station portion candidates after a confirmed scoped read.

Baseline and candidate filters must consider:

- Branch and station selection.
- Current authorized identity.
- Original station portion eligibility.
- Existing claim and local reservation.
- Server snapshot boundary.
- Remaining active preparation.
- Offline delivery suppression.
- Existing output mode.

An eligible original is reserved before invoking browser printing. A lost response, uncertain dialog result or device failure never triggers another automatic original.

When a manual original cannot safely be established, render COPY.

Keep terminal pruning scoped to the selected portion. A sibling's completion cannot authorize pruning an active portion's reservation.

### 13.4 Offline original printing

Update `src/components/pos/OfflineTicket.tsx` and local document generation to choose exactly one station portion.

Before opening the original preparation document, durably reserve the selected original and preserve the existing uncertainty safeguard for physical handoff.

An operator's subsequent explicit receipt report establishes delivery under the permitted transition rules.

Synchronize the independent local print evidence before allowing an online original claim. An already handed or locally claimed portion cannot acquire another automatic original.

## 14. Real-time reconciliation

Maintain `kitchen-order` as the parent notification entity and `restaurant-order` for existing order updates.

Existing baseline and cursor logic lives in:

- `src/app/c/[slug]/restaurant/kitchen/page.tsx`
- `src/app/api/kitchen-orders/route.ts`
- `src/lib/pos/restaurant-kitchen.ts`

Implementation decisions:

1. Preserve one creation event at most for the batch.
2. Advance parent `updatedAt` whenever a station change affects a projection.
3. Make station-specific departures observable even when parent `leftScreenAt` remains null.
4. Include relevant station departure records in `departedSince` handling.
5. Preserve stable page ordering and cursor advancement for filtered-out records.
6. Keep the existing reconciliation overlap and periodic full active recovery.
7. Extend `kitchenReadScope` context or client generation tracking to include selected branch and station.
8. Clear results, cursors, print observations and pending callbacks when access changes.
9. Confirm updates through server projections before rendering successful transitions.
10. Reconcile late commits and missed notifications within SC-002.

Do not paginate a parent list and subsequently discard station rows in a way that loses cursor progress or skips valid station changes.

## 15. UI and localization

### 15.1 Configuration

Integrate configuration into:

- `src/app/c/[slug]/settings/branches/page.tsx`
- Existing `KitchenOutputField.tsx`
- Proposed `KitchenStationSettings.tsx`

Expose routing enablement independently from kitchen output mode.

Provide Arabic and English station names, active state, category assignment, item override, clear assignment, General identification, missing-assignment warnings and deactivation impact.

Make revision conflicts recoverable by reloading authoritative data. Preserve unsaved input visibly until the operator resolves the conflict.

### 15.2 KDS

Extend `src/app/c/[slug]/restaurant/kitchen/page.tsx` and `src/components/restaurant/Retractions.tsx`.

Provide:

- Authorized branch and station selector.
- Explicit All stations selection.
- Separate active preparation, unresolved deliveries and notices.
- Localized progress, paid state and partial-operation feedback.
- Explicit whole-batch confirmation.
- Scoped original, COPY and VOID actions.
- Empty, loading, stale, denied and unavailable states.

Remember only validated device selection preferences. Do not persist complete kitchen work in unscoped storage.

### 15.3 POS and Orders

Extend:

- `src/app/c/[slug]/pos/page.tsx`
- `src/components/pos/CartPanel.tsx`
- `src/components/pos/OpenOrdersDialog.tsx`
- `src/components/restaurant/OrderDetailDrawer.tsx`
- `src/app/c/[slug]/restaurant/orders/page.tsx`

Show unsent quantities and station progress without altering checkout totals or existing collection gates.

Ensure station data does not enter guest receipt source objects, including `src/components/restaurant/OrderReceipt.tsx` and saved receipt rendering.

### 15.4 Prepared register

Extend the applicable:

- `src/components/pos/PreparedRegister.tsx`
- `src/components/pos/OfflineTicket.tsx`
- `src/components/pos/OfflineQueue.tsx`
- `src/components/pos/OfflineReview.tsx`
- `src/components/restaurant/OfflineDelivery.tsx`

Show separate status and explicit handoff choices per station. Keep synchronized, unresolved and locally accepted states unmistakable.

### 15.5 Localization

Update corresponding namespaces in both `messages/ar/` and `messages/en/`:

- `restaurant.json`
- `pos.json`
- `print.json`
- `settings.json`
- `errors.json`

Use existing translation conventions, Latin digits, Gregorian dates, tenant date/time settings and applicable branch timezone.

Build new components from UI SDK. Migrate touched in-house UI primitives while preserving their existing props and exports.

## 16. Test strategy

### 16.1 PGlite persistence

Use real migrations and tenant-scoped fixture transactions following:

- `src/lib/db/test-support/replay-migrations.ts`
- `src/lib/db/test-support/replay-pglite.ts`
- `src/lib/db/test-support/restaurant-fixture.ts`
- `src/lib/db/test-support/restaurant-bill-split-fixture.ts`
- `src/lib/db/test-support/offline-fixture.ts`
- `src/lib/db/test-support/kitchen-settlement.ts`
- `src/lib/db/test-support/kitchen-voids.ts`

Required persistence coverage:

- Migration ancestry, rollback, RLS and grants.
- Two tenants and two branches per tenant.
- Assignment uniqueness, foreign-key ancestry and General invariants.
- Batch routing and rollback.
- Independent station preparation and departures.
- Retraction history and acknowledgment.
- Settlement and financial parity.
- Mixed offline delivery and replay.
- Independent original claims.
- Tenant deletion and legacy compatibility.

### 16.2 Existing regression suites

Extend or retain applicable tests under `src/app/api/__tests__/`, particularly:

- `order-to-kitchen-submission.pglite.test.ts`
- `order-to-kitchen-submission-retry.pglite.test.ts`
- `order-to-kitchen-bulk.pglite.test.ts`
- `order-to-kitchen-individual.pglite.test.ts`
- `order-to-kitchen-corrections.pglite.test.ts`
- `order-to-kitchen-retractions.pglite.test.ts`
- `order-to-kitchen-settlement.pglite.test.ts`
- `order-to-kitchen-settlement-rollback.pglite.test.ts`
- `order-to-kitchen-reconciliation.pglite.test.ts`
- `order-to-kitchen-isolation.pglite.test.ts`
- `restaurant-bill-split-kitchen.pglite.test.ts`
- `offline-kitchen.pglite.test.ts`
- `kitchen-orders-permission.pglite.test.ts`
- `kitchen-output-options.pglite.test.ts`

### 16.3 Jest unit and component coverage

Use pure tests for routing precedence, aggregate readiness, receipt transitions, recovery decisions, print candidate selection and formatting.

Use component tests for stale permission maps, identity changes, board switching, notice isolation, per-station receipt edits and original/COPY rendering.

Extend relevant tests under:

- `src/hooks/__tests__/`
- `src/components/restaurant/__tests__/`
- `src/components/pos/__tests__/`
- `src/lib/pos/__tests__/`
- `src/lib/print/__tests__/`
- `src/app/c/[slug]/restaurant/kitchen/__tests__/`

### 16.4 Genuine concurrency tests

Follow `src/lib/pos/__tests__/order-to-kitchen-concurrency.pg.test.ts`.

Use a local throwaway PostgreSQL instance only for races that PGlite cannot establish:

- Configuration versus submission.
- Deactivation versus submission or withdrawal.
- Simultaneous station preparation.
- Original claims on competing screens.
- Offline dispatch and resolution races.
- Settlement versus configuration changes.
- Cross-station departure races.

Assert deterministic outcomes, no duplicate dispatch, no lost sibling work and no `40P01`.

### 16.5 Performance

Use set-based routing and projection reads. Avoid per-item and per-station query loops.

Measure normal mixed submissions, repeated submissions, full active reads and cursor reconciliation under the SC-001 and SC-002 populations.

Inspect query counts and relevant local query plans during implementation validation.

## 17. Validation quickstart for implementation

Use synthetic local fixtures only.

1. Prepare restaurant tenants A and B with two branches each.
2. Create owner, manager, cashier, waiter, chef, custom-role and revoked-access sessions.
3. Enable routing in one branch and configure Grill and Drinks.
4. Submit two KWD 2.500 burgers and one KWD 1.250 juice.
5. Verify one KWD 6.250 order, one batch and two station portions.
6. Advance Grill while Drinks remains pending.
7. Withdraw one burger and acknowledge the Grill notice.
8. Exercise an independent mixed order through split settlement and a failed automatic submission.
9. Disconnect an authorized register, mark Grill handed and Drinks not handed.
10. Reconnect twice and verify exactly one Drinks dispatch.
11. Print Grill and Drinks independently and verify Grill's reprint carries COPY.
12. Repeat with uncertain evidence, inactive destinations and lost responses.
13. Run the bilingual viewport and receipt checks.

The implementation phase must run the four constitutional gates before review:

- `npx tsc --noEmit --incremental false -p .`
- `npx eslint .`
- `npm run validate:migrations`
- `npx jest --ci`

The commands are documented for future implementation verification. They were not executed during this read-only specification task.

## 18. Delivery order and complexity tracking

### 18.1 Implementation order

1. Baseline tests, fixture preparation and lock-order integration.
2. Schema, RLS, compatibility and permissions.
3. Configuration and authoritative routing.
4. Station projections, preparation and front-of-house progress.
5. Retractions and configuration continuity.
6. Settlement, splits, voids and parity.
7. Offline delivery receipts and selective recovery.
8. Independent printing and cross-device suppression.
9. Full regression, concurrency, localization and heavy review.

Keep the feature disabled for ordinary branches until all owner-approved recovery and printing behavior is implemented.

### 18.2 Complexity tracking

| Design element | Why required |
|---|---|
| Station table | Stable branch destination identity and historical continuity. |
| Assignment table | Independent branch item and category routing. |
| Station portion table | Independent departure, dispatch, offline receipt and original print claims within one existing batch. |
| Versioned offline evidence | Preserve historical compatibility while verifying independent receipt histories. |
| Routing serialization | Prevent deactivation, assignment and submission races. |

No new financial subsystem, second kitchen queue, independent order hierarchy or printer management service is required.

## 19. Post-design constitution review

All seven principles are addressed by the proposed design.

The principal implementation risks are historical offline evidence validation, transaction lock placement, legacy header constraints and independent print claims. The tasks include explicit tests and review points for each.

Final migration numbering, actual SQL, production changes and implementation verification remain outside this specification-only task.

