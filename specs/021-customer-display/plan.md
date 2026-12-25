# Implementation Plan: Restaurant customer display (station 5.5)

**Branch** `spec/021-customer-display`  
**Date** 2026-12-19  
**Spec** `specs/021-customer-display/spec.md`  
**Tier** Heavy  
**Migration** `0190_restaurant_customer_display.sql` + `drizzle/meta/0190_snapshot.json` — official slot `0190` in merge order.\
**Constitution** 1.1.1

## 1. Summary

Implement a tenant-scoped, branch-configurable restaurant customer display using existing restaurant and kitchen facts.

Add narrowly scoped persistence for branch policy, independently revocable browser authorization, preparation transition evidence and authenticated collection.

Provide a dedicated guest browser route with no staff session dependency. Deliver a purpose-built public projection through authenticated, read-only snapshots.

Use existing `manageRestaurantOrders` for administration. Provide a separate cashier collection command that records the handing actor without granting general kitchen management.

Preserve existing settlement, KDS, correction, return, split, offline and accounting behavior.

Research decisions, schema, contracts and validation guidance are embedded in this plan, following the four-document station convention.

## 2. Technical context

| Concern | Existing repository baseline |
|---|---|
| Application | Next.js App Router, React, TypeScript |
| Database | PostgreSQL and Drizzle ORM |
| Schema | `src/lib/db/schema.ts` |
| Tenant transactions | `src/lib/db/tenant-context.ts`, `src/lib/db/with-auth-tenant.ts` |
| System tenant context | `src/lib/db/system-tenant.ts` |
| Authentication | `src/lib/auth/roles.ts`, `src/lib/auth/permission-cache.ts`, `src/lib/auth/require-fresh-permission.ts` |
| Branch scope | `src/lib/branches/scope.ts`, `src/lib/branches/errors.ts`, `src/lib/branches/operations.ts` |
| Effective permissions | `src/app/api/role-permissions/effective/route.ts` |
| Client permission state | `src/hooks/useEffectivePermissions.ts`, `src/hooks/usePermission.ts` |
| Restaurant bill | `src/lib/pos/restaurant-bill.ts` |
| Kitchen preparation | `src/lib/pos/restaurant-kitchen.ts` |
| Order type policy | `src/lib/pos/restaurant-order-type-policy.ts`, `src/lib/pos/restaurant-order-type-access.ts` |
| Settlement evidence | `src/lib/sales/outstanding.ts` |
| Kitchen output | `src/lib/print/output-mode.ts`, `src/lib/print/branch-outputs.ts` |
| Public number | `src/lib/db/document-number.ts`, `src/lib/print/documents.ts` |
| Staff command replay | `src/lib/idempotency/server.ts`, `src/lib/pos/restaurant-bill.ts` |
| Offline | `src/lib/pos/offline/`, `src/app/api/pos/offline/` |
| Activity | `src/lib/utils/activity-log.ts` |
| Existing notifications | `src/lib/websocket/broadcast.ts` |
| Order UI | `src/app/c/[slug]/restaurant/orders/page.tsx`, `src/components/restaurant/OrderDetailDrawer.tsx` |
| Kitchen UI | `src/app/c/[slug]/restaurant/kitchen/page.tsx` |
| Translation | `messages/ar/restaurant.json`, `messages/en/restaurant.json` |
| Browser routing | `src/middleware.ts`, `src/app/layout.tsx`, `public/sw.js` |
| Global locks | `docs/pospay/LOCK_ORDER.md` |
| Test infrastructure | Jest, PGlite, Testing Library and existing isolated PostgreSQL race suites |

Before implementation, read the relevant installed Next.js route-handler, cookie, caching and client-component guides in `node_modules/next/dist/docs/`.

For touched UI, follow `.agents/skills/ui-sdk/SKILL.md` and the installed ui-sdk documentation required by `AGENTS.md`.

No dependency upgrade is proposed.

## 3. Constitution check

| Principle | Design response | Assessment |
|---|---|---|
| I | Tenant-bearing storage, composite references, forced RLS, explicit tenant predicates, independently constrained publication | Required |
| II | Read existing financial evidence and preserve authoritative money calculations | Required |
| III | Two-tenant PGlite persistence, deterministic Jest behavior, dedicated concurrency proof | Required |
| IV | PM-numbered contiguous migration, monotonic journal entry and no manual deployment SQL | Official `0190` assigned after merged `0188` (`#413`) and `0189` (`#473`); Draft PR #447 pending `JOB #40` and final CI |
| V | Arabic-first controls, bilingual guest screen, responsive UI and touched-component ui-sdk migration | Required |
| VI | No production writes, secrets, URLs carrying credentials or external deployment changes | Required |
| VII | Owner decisions preserved, one station, technical critique and independent heavy review | Required |

The implementation must not silently introduce additional payment restrictions, effective-role grants or public session privileges.

## 4. Phase 0 — Repository research and design decisions

### R1. Existing kitchen projection

`src/lib/pos/restaurant-kitchen.ts` already contains the core preparation calculation.

Relevant functions include:

- `projectOrders`
- `kitchenProjection`
- `recordedWithdrawals`
- `submitHeld`
- `withdraw`
- `aggregatePreparation`
- `ticketState`
- `lockTicket`
- `refreshTicket`
- `settleKitchen`
- `kitchenTickets`
- `prepareLine`
- `prepareTicket`

`projectOrders` resolves submitted and legacy quantities, subtracts recorded withdrawals and computes unsent quantities.

`ticketState` excludes inappropriate offline dispositions, historical tickets, departed tickets and terminal preparation states.

`kitchenTickets` also works with linked settlement evidence for completed orders.

**Decision**

Reuse the quantity and preparation semantics. Extract shared pure helpers where needed instead of implementing another arithmetic model.

The public projection must not serialize the existing kitchen response. That response includes information useful to staff and printing that the guest must never receive.

### R2. Whole-order readiness

Ticket-level readiness alone is insufficient.

An order can have:

- Several kitchen batches.
- Multiple allocations from the same restaurant line.
- Remaining submitted quantities after withdrawals.
- Confirmed ready and served allocations together.
- Saved unsent quantities.
- A manually delivered or uncertain offline batch.
- A partial return affecting selected merchandise.
- A completed cashier collection covering previous work.

**Decision**

Build one evaluation per `restaurantOrders.id`. Apply preparation, collection, commercial and offline evidence before choosing a public status.

### R3. Existing payment evidence

`src/app/api/restaurant-orders/[id]/route.ts` resolves direct invoice links and the fallback `sales.restaurantOrderId` link.

It uses `readSalePaymentAllocations`, `readSalePaymentAllocationsBatch` and `saleOutstanding` from `src/lib/sales/outstanding.ts`.

Existing kitchen `paid` represents the presence of qualifying sale evidence. A completed restaurant order may retain an outstanding receivable.

**Decision**

Reuse the existing staff-facing balance calculation for cashier verification. Do not infer zero outstanding from kitchen `paid`, order `completed` or a non-null `saleId`.

Preparation remains independent of payment.

### R4. Invoice void

`src/app/api/sales/[id]/route.ts` can reopen a restaurant bill as `closed` and clear `restaurantOrders.saleId`.

The original sale still carries relevant restaurant identity. Delivery split voids may create replacement parts through `src/lib/pos/restaurant-bill-void-split.ts`.

**Decision**

Do not treat an empty current `saleId` as proof that an order was never invoiced.

Resolve historical linked void evidence and qualifying replacements using the original sale, current live links and existing replacement-part identity.

### R5. Return allocation

Existing `saleItems` supports:

- `restaurantOrderItemId`
- `restaurantBillPartId`
- `restaurantBillPartLineId`
- `originalSaleItemId`
- `restaurantReturnQuantityNumerator`
- `restaurantReturnQuantityDenominator`

The existing order and kitchen quantities are integers. Commercial portions can have fractional split evidence.

**Decision**

Use original merchandise identity and exact quantities. Never allocate a return by comparing prices or matching product names.

A customer display must withhold an order when its outstanding preparation cannot be established reliably.

### R6. Permissions

`src/lib/auth/roles.ts` gives `manageRestaurantOrders` to owner, manager, chef and waiter by default.

`takeRestaurantOrders` additionally includes cashier.

`src/lib/pos/restaurant-order-type-policy.ts` limits waiter order-taking to `dine_in` and `drive_through`.

`src/app/api/role-permissions/effective/route.ts` returns the effective map, `allowedOrderTypes` and `canDispatchDelivery`.

`src/hooks/usePermission.ts` provides `useResolvedPermission` and `usePermissionsPending`. Its general `usePermission` can fall back to system defaults.

**Decision**

Use `manageRestaurantOrders` without introducing `manageCustomerDisplay`.

Use fail-closed hooks for all new protected reads and controls.

Display configuration is independent of the order types an employee may personally create. A waiter with management authority can configure the branch's display selection without thereby acquiring takeaway creation rights.

### R7. Guest authentication

The normal restaurant pages operate within staff company sessions.

`withTenant` requires a valid person or an explicitly declared system tenant context. A guest is neither a staff member nor a company-wide reporting principal.

**Decision**

Use a purpose-specific display authorization and a restricted tenant execution context. Avoid reusing staff login, staff WebSocket authorization, session impersonation or a guest account with broad restaurant permissions.

The proposed trusted display context is described in §7.

### R8. Offline handoff

`src/lib/pos/offline/queue.ts` handles local operations, including kitchen handoff history.

`src/lib/pos/offline/replay.ts` contains `kitchenWrite`, which accepts verified offline submission evidence and applies subsequent handoff revisions.

`src/app/api/kitchen-orders/[id]/route.ts` supports `resolve_delivery`.

**Decision**

Observe accepted server disposition. Do not consume pending browser commands or add a second offline queue.

### R9. Readiness timing

Kitchen header `updatedAt` can change for reasons other than a Ready transition.

A timestamp taken from the latest modified bill or ticket cannot reliably distinguish a new Ready cycle from printing, unrelated edits or repeated observation.

**Decision**

Persist minimal order-level transition evidence independently of guest browsers. Guest reads remain read-only.

The current business state always wins over timing evidence.

### R10. Transport

Existing staff notifications can contain tenant and kitchen information.

**Decision**

Use complete purpose-built snapshots at a proposed two-second foreground interval for the first implementation.

Provide conditional refresh and duplicate suppression at the display boundary. A missed notification cannot permanently hide work.

No general-purpose staff event subscription is introduced.

The delivery gates must demonstrate the latency and database workload targets before rollout.

## 5. Phase 1 — Project structure

### 5.1 Proposed server modules

```text
src/lib/restaurant/customer-display/
  authority.ts
  policy.ts
  authorization.ts
  pairing.ts
  evidence.ts
  projection.ts
  readiness.ts
  collection.ts
  snapshot.ts
  contracts.ts
```

| Module | Responsibility |
|---|---|
| `authority.ts` | Fresh management and cashier decisions, effective role and branch constraints |
| `policy.ts` | Branch eligibility, selection, revision checks and administrative writes |
| `authorization.ts` | Guest credential validation, browser lifecycle and scoped execution |
| `pairing.ts` | Single-use activation, replacement and expiry |
| `evidence.ts` | Bulk loading of order, return, void, collection and offline evidence |
| `projection.ts` | Deterministic whole-order eligibility and status calculation |
| `readiness.ts` | Current readiness transition identity and ordering |
| `collection.ts` | Atomic cashier collection and KDS hand-over recording |
| `snapshot.ts` | Public allow-list, snapshot ordering and announcement selection |
| `contracts.ts` | Internal and public types without sharing staff response shapes |

### 5.2 Proposed validation

```text
src/lib/validation/schemas/customer-display.ts
```

Use strict Zod objects. Reject unknown fields, client-submitted actor identities, tenant identity overrides, arbitrary prepared quantities and financial values.

### 5.3 Proposed UI

```text
src/app/c/[slug]/restaurant/customer-display/page.tsx
src/app/customer-display/page.tsx

src/components/restaurant/customer-display/
  DisplaySettings.tsx
  DisplayDevices.tsx
  PairDisplay.tsx
  PickupAction.tsx
  GuestBoard.tsx
  GuestOrderNumber.tsx
  AudioSetup.tsx
  ConnectionState.tsx

src/hooks/useCustomerDisplayAccess.ts
src/hooks/useCustomerDisplaySnapshot.ts
src/hooks/useCustomerDisplayAudio.ts
```

Existing order details and kitchen pages receive the minimum required integration.

### 5.4 Existing files potentially affected

```text
src/lib/db/schema.ts
src/lib/db/tenant-context.ts
src/lib/auth/require-fresh-permission.ts
src/lib/pos/restaurant-kitchen.ts
src/lib/pos/restaurant-bill.ts
src/lib/pos/offline/replay.ts

src/app/api/role-permissions/effective/route.ts
src/app/api/restaurant-orders/[id]/route.ts
src/app/api/restaurant-orders/[id]/items/route.ts
src/app/api/restaurant-orders/[id]/items/[itemId]/route.ts
src/app/api/restaurant-orders/[id]/send/route.ts
src/app/api/kitchen-orders/[id]/route.ts
src/app/api/kitchen-orders/[id]/items/[itemId]/route.ts
src/app/api/sales/route.ts
src/app/api/sales/[id]/route.ts

src/app/c/[slug]/restaurant/orders/page.tsx
src/app/c/[slug]/restaurant/kitchen/page.tsx
src/components/restaurant/OrderDetailDrawer.tsx
src/components/restaurant/OrderReceipt.tsx

src/hooks/useEffectivePermissions.ts
src/hooks/usePermission.ts
src/middleware.ts
src/app/layout.tsx
messages/ar/restaurant.json
messages/en/restaurant.json
```

The inventory identifies integration points. A file requires modification only where an implementation responsibility exists. Existing receipt and sale behavior should remain unchanged when verification is sufficient.

### 5.5 Foundation inventory (T001–T004, 2026-12-19)

Q1–Q8 remain authoritative. Branch opt-in defaults to takeaway. Publish the complete accepted number from confirmed submission regardless of payment. Whole-order readiness includes unsent additions. Blink continuously and sound once per transition. Management follows effective scoped `manageRestaurantOrders`. Preserve authenticated cashier and KDS collection without a timer, void/replacement and merchandise-return exclusions, confirmed offline work and the 30-second cutoff.

I01–I07 remain implementation interpretations. On 2026-12-20 the PM adopted O1–O3 under delegated authority (08–10): effective cashiers and cashier-based custom roles with `takeRestaurantOrders`, plus owners and managers, can record pickup. Chefs and waiters retain KDS hand-over. Show the authoritative balance and require explicit payment verification without blocking approved credit. One final hand-over hides the guest number and marks work collected on KDS, preserving preparation history and the handing actor without forcing `served`.

| Area | Verified integration boundary |
|---|---|
| Restaurant | `restaurant-bill.ts` owns bill locking, version, pricing, replay and settlement checks. In `restaurant-orders`, creation, resume, item inserts/edits, withdrawals and cancellation change the parent or its lines. `[id]/send` calls `submitHeld`, `[id]/split` creates parts and `[id]` can settle through `settleKitchen`. |
| Kitchen | `projectOrders` assigns legacy carriers in ticket time and allocation ID order. `withdraw` persists corrections. `kitchen-orders/[id]` and its item route lock via `lockTicket` before `prepareTicket` or `prepareLine`. Service and departure affect eligibility. Printing and retraction acknowledgement cannot imply service. |
| Offline | `offline/replay.ts:kitchenWrite` accepts submissions and handoff revisions. `resolve_delivery` resolves kitchen delivery. Neither operation records customer collection. |
| Commercial | `sales/route.ts` settles and allocates ordinary and split returns. `sales/[id]` voids, reopens and replaces split obligations. Follow original sale-item ancestry and exact return fractions. A cleared sale link proves nothing about a prior void. |

At the original research baseline (`pospay/main` `0dac8e4922997a452b9ee3bdcbe923d7a84b1203`), 0184 was last, the original placeholder was `0187` (not a reservation) and the earlier provisional number was 0185 per implementation brief (PM-01), and neither 019 nor 020 was integrated yet (PM-10). On the current integration base (`pospay/main` `55dd9ed62`), both 019 (`ca49aa6be`, `0185`) and 020 (`55dd9ed62`, `0187`) are integrated alongside Salon 032 (`0186`), so provisional `0185` was superseded by provisional `0188` on this branch; the official merged slot is `0190` after `0188` (`#413`) and `0189` (`#473`) in merge order (recheck numbering and metadata at integration). Because 019 is now integrated, classify `lineKind = 'goods'` as merchandise and exclude `service_charge`. Require proven source linkage for historical null classifications. Never match by price.

Preserve LOCK_ORDER slots 1 (cash only), 2 (sorted branch bills), future 2b (delivery decisions only), 4 (parent, then sorted tickets and allocations), 6 (sales), 7 (users including actor FK checks), 8–10, 10a, 11a–d, 12 and 13. Collection references the same parent, batch, source and allocation under the parent lock. No new storage trigger or late order lock. Prefer consistent correction reads for PM-06. PM-07 cross-branch evidence still needs review. Management locks sorted policies before devices. Snapshots take no writer locks.

PM-02/05/08 proposals for review are a sealed locator bound to the stored verifier, persisted readiness transitions and only documented `RO-` numbers with 6–47 Latin digits. Provision a dedicated base64-encoded 32-byte `CUSTOMER_DISPLAY_KEY` before activation. No key is needed for staff transactions. PM-03/04/09 lifetimes, polling and audio remain later-stage recommendations. No additional PM or owner approval is implied.

Installed Next.js guidance requires asynchronous cookie access, cookie writes before streaming and server-only credentials. Use explicit private no-store responses. Follow installed ui-sdk React entry points and accessible labels for future controls. No route or UI ships in this phase. The lead retains the constitutional gates and independent heavy review under PIPELINE.

## 6. Phase 1 — Data model

### 6.1 Migration

Proposed files:

```text
drizzle/0190_restaurant_customer_display.sql
drizzle/meta/_journal.json
drizzle/meta/0190_snapshot.json
src/lib/db/schema.ts
```

PM assigns the final number in merge order.

Follow the repository's existing migration and snapshot convention at integration time.

The migration must:

1. Be additive and transactional.
2. Contain no standalone `BEGIN` or `COMMIT`.
3. Use the next contiguous PM-assigned number.
4. Have a journal `when` greater than its predecessor.
5. Preserve all existing bills, sales, invoices, kitchen work, offline evidence and accounting.
6. Create no historical collection or readiness claims.
7. Apply tenant isolation, least-privilege grants and composite references.
8. Require no manual SQL or production cleanup.

Use `drizzle/0182_service_deposits.sql` as a local example of forced RLS and explicit grants. Apply the current branch policy conventions in addition to tenant isolation.

### 6.2 `restaurantCustomerDisplayPolicies`

Proposed SQL table `restaurant_customer_display_policies`.

| Field | Type | Constraint |
|---|---|---|
| `tenantId` | uuid | Required |
| `branchId` | uuid | Required |
| `enabled` | boolean | Required, default false |
| `orderTypes` | existing `order_type[]` or validated text array | Required, default `['takeaway']` |
| `revision` | bigint | Required, starts at 1, positive |
| `authorizationGeneration` | bigint | Required, starts at 1, positive |
| `updatedBy` | uuid | Required for persisted policy |
| `updatedAt` | timestamptz | Required, server time |

Primary key `(tenantId, branchId)`.

Composite references:

- `(tenantId, branchId)` to `branches(tenantId, id)`.
- `(tenantId, updatedBy)` to `users(tenantId, id)`.

Enforce supported order types, no duplicates and a nonempty selection when enabled.

Canonicalize selection using `RESTAURANT_ORDER_TYPES` from `src/lib/pos/restaurant-order-type-policy.ts`.

An absent row resolves to disabled, takeaway only, revision 0. Reads must not insert defaults.

Disabling increments `authorizationGeneration`, invalidating every older authorization for the branch.

A change to selected types increments `revision` without automatically replaying Ready announcements.

### 6.3 `restaurantCustomerDisplays`

Proposed SQL table `restaurant_customer_displays`.

| Field | Type | Constraint |
|---|---|---|
| `tenantId` | uuid | Required |
| `id` | uuid | Required, server-generated |
| `branchId` | uuid | Required |
| `label` | varchar(80) | Required, trimmed, staff-facing only |
| `authorizationGeneration` | bigint | Required, positive |
| `deviceRevision` | bigint | Required, positive |
| `credentialDigest` | text | Nullable until activation, unique for live credentials |
| `pairingDigest` | text | Nullable, single-use |
| `pairingExpiresAt` | timestamptz | Required while pairing |
| `pairedAt` | timestamptz | Nullable |
| `expiresAt` | timestamptz | Required for active browser authority |
| `revokedAt` | timestamptz | Nullable |
| `createdBy` | uuid | Required |
| `revokedBy` | uuid | Nullable |
| `createdAt` | timestamptz | Required |
| `updatedAt` | timestamptz | Required |

Use composite tenant, branch and actor references.

Constraints:

- Unpaired displays cannot read snapshots.
- Consumed pairing material is cleared atomically.
- A revoked authorization cannot become active again through a settings toggle.
- Reassignment invalidates the previous credential and requires fresh pairing.
- `revokedBy` and `revokedAt` are present together.
- Credential and pairing material never appears in management lists or activity metadata.
- One credential identifies one display authorization.

Indexes:

- `(tenantId, branchId, revokedAt, id)`.
- Unique non-null credential digest.
- Unique non-null pairing digest.

Use a separately configured expiry for unattended browser authority. Proposed initial values are five minutes for pairing and 30 days for browser authorization. These are technical operating defaults, independent of order collection timing.

### 6.4 `restaurantCustomerDisplayReadiness`

Proposed SQL table `restaurant_customer_display_readiness`.

| Field | Type | Constraint |
|---|---|---|
| `tenantId` | uuid | Required |
| `branchId` | uuid | Required |
| `orderId` | uuid | Required |
| `preparationRevision` | bigint | Positive, monotonic |
| `readyCycle` | bigint | Nonnegative, monotonic |
| `readySince` | timestamptz | Present only for the current confirmed Ready cycle |
| `evaluatedAt` | timestamptz | Required |
| `coverageDigest` | text | Required for recorded preparation evidence |

Primary key `(tenantId, branchId, orderId)`.

Reference the existing `ro_branch_key` on `restaurantOrders(tenantId, branchId, id)`.

The table records transition evidence. It cannot independently make an order eligible or Ready.

A changed preparation coverage increments `preparationRevision`.

A confirmed non-Ready-to-Ready transition increments `readyCycle` and assigns `readySince`.

A loss of readiness clears `readySince`.

A Ready-to-Ready reevaluation with unchanged preparation does not increment `readyCycle`.

Queries must never use the absence of this table's row to exclude otherwise eligible existing work. Existing eligible Ready work receives a silent baseline until a genuine subsequent transition is recorded.

### 6.5 `restaurantCustomerCollections`

Proposed SQL table `restaurant_customer_collections`.

| Field | Type | Constraint |
|---|---|---|
| `tenantId` | uuid | Required |
| `branchId` | uuid | Required |
| `id` | uuid | Required, server-generated |
| `orderId` | uuid | Required |
| `handedBy` | uuid | Required, resolved authenticated tenant user |
| `handedAt` | timestamptz | Required, server time |
| `source` | text | `cashier` or `kds` |
| `coverageDigest` | text | Required, derived from authoritative covered work |
| `preparationRevision` | bigint | Required, positive |
| `paymentChecked` | boolean | Required for cashier source |
| `createdAt` | timestamptz | Required |

Constraints:

- Composite order and user references.
- Unique `(tenantId, branchId, orderId, coverageDigest)`.
- Immutable actor, source, time and coverage.
- Cashier records require explicit payment verification.
- No amount, tender, guest identity or new invoice field.

Indexes:

- `(tenantId, branchId, orderId, handedAt)`.
- `(tenantId, branchId, handedBy, handedAt)` for authorized audit.

Use the existing idempotency infrastructure for request replay. The coverage uniqueness constraint protects concurrent requests with different keys.

### 6.6 `restaurantCustomerCollectionItems`

Proposed SQL table `restaurant_customer_collection_items`.

| Field | Type | Constraint |
|---|---|---|
| `tenantId` | uuid | Required |
| `branchId` | uuid | Required |
| `collectionId` | uuid | Required |
| `orderId` | uuid | Required |
| `kitchenOrderId` | uuid | Required |
| `kitchenOrderItemId` | uuid | Required |
| `restaurantOrderItemId` | uuid | Required |
| `coveredQuantity` | integer | Required, positive |

The rows identify exactly which confirmed kitchen allocations were covered.

Use composite references and supporting unique keys where necessary to prove:

- The collection belongs to the same tenant, branch and order.
- The batch belongs to the order.
- The allocation belongs to that batch and source restaurant item.
- The allocation cannot be covered twice by separate final collections.

Add the minimum supporting composite unique indexes required by PostgreSQL foreign keys. Existing primary entities and quantities retain their meanings.

An immutable collection cannot cover future batches.

If a legitimate new batch is submitted to the same order, its new allocation IDs remain eligible.

### 6.7 Tenant and branch enforcement

All proposed tenant tables must have:

- Required `tenant_id`.
- Explicit tenant predicates in every query.
- Enabled and forced PostgreSQL RLS.
- Tenant-scoped foreign keys.
- Branch checks for branch-bearing operations.
- Explicit application-role privileges.
- No public database grants.

Restrict collection and collection-item rows to insert and read through the application role, with any necessary administration handled by existing controlled operational processes.

Do not permit ordinary staff routes to update immutable collection history.

Verify the existing tenant storage accounting and migration conventions before registering any new table with automatic usage tracking. Account for the corresponding lock position if a storage trigger applies.

## 7. Phase 1 — Permissions and trusted display execution

### 7.1 Staff permission matrix

| Operation | Required authority |
|---|---|
| Read display policy and devices | Effective `manageRestaurantOrders` |
| Enable or disable publication | Effective `manageRestaurantOrders` |
| Change published types | Effective `manageRestaurantOrders` |
| Issue pairing, revoke or reassign | Effective `manageRestaurantOrders` for all affected branches |
| Read existing order information | Existing order-read rules |
| Record cashier pickup | Existing effective cashier authority, `takeRestaurantOrders`, permitted stored order type and current branch |
| Prepare or serve through KDS | Existing effective `manageRestaurantOrders` and existing route rules |
| Settle or take payment | Existing `createSales` and settlement rules |
| Process a return | Existing `processReturns` and applicable commercial rules |
| Public display | Valid display authorization for one branch only |

No new generic role permission is proposed.

For the initial cashier implementation, resolve the effective restaurant role on the server. A cashier or custom role based on cashier requires effective `takeRestaurantOrders`. Existing owner and manager supervisory access should be explicitly represented in the common access decision. Chef and waiter retain KDS hand-over through their existing management authority.

The precise scope of additional custom roles using the cashier action is a product-policy boundary recorded in `analyze.md`.

### 7.2 Server authority

Use `authWithCompany` and `resolveUserIdRequired` for staff commands.

Use existing:

```text
src/lib/auth/roles.ts
src/lib/auth/require-fresh-permission.ts
src/lib/branches/scope.ts
src/lib/pos/restaurant-order-type-access.ts
```

Resolve active membership and effective role in the tenant transaction. Apply `requireFreshPermission` for management and collection authorizations.

Use `scopeOf`, `branchFilter`, `requireBranchAccess` and `assertRowFoundInScope` where appropriate.

Explicit out-of-scope branch selection returns `403 BRANCH_OUT_OF_SCOPE`.

Missing scoped records use the existing `ROW_NOT_FOUND` convention.

A permission read failure is distinct from an established denial. Return `503` when the authoritative permission state cannot be determined.

Reauthorize idempotent replays. The existing `billCommand` replay callback checks stored branch scope. The collection integration must additionally verify current collection permission and stored order-type authority before replaying a success.

### 7.3 Effective permissions API

Existing route:

```text
GET /api/role-permissions/effective
src/app/api/role-permissions/effective/route.ts
```

Retain its existing response elements.

```typescript
{
  permissions: Record<string, boolean>
  allowedOrderTypes: readonly RestaurantOrderType[]
  canDispatchDelivery: boolean
  canRecordRestaurantPickup: boolean
}
```

`canRecordRestaurantPickup` is a proposed derived capability, calculated from the same effective-role and permission decision used by the command.

It is not a new configurable role permission.

Use `permissions.manageRestaurantOrders` directly for display administration.

Do not expose the employee's broader internal authority configuration to the guest display.

### 7.4 Fail-closed client hooks

Extend:

```text
src/hooks/useEffectivePermissions.ts
src/hooks/usePermission.ts
```

Add `canRecordRestaurantPickup` to the identity-bound effective permission state.

Reset it when tenant, user or membership identity changes.

Use `useResolvedPermission('manageRestaurantOrders')` for management.

The proposed `useCustomerDisplayAccess` returns:

```typescript
{
  pending: boolean
  canManage: boolean
  canRecordPickup: boolean
  allowedOrderTypes: readonly RestaurantOrderType[]
}
```

Every capability must resolve false during loading, stale state, failed authoritative resolution or identity mismatch.

Collection requires both the resolved capability and the appropriate stored order type.

The existing general `usePermission` fallback must not open these new protected controls.

Avoid depending on `GET /api/branches/options` for the management branch list. Its existing permissions differ from restaurant management. Provide a restricted branch list under the display management API using `branchOutputs` and the authenticated scope.

### 7.5 Guest browser authority

Provide a dedicated pairing grant and independently revocable browser session.

Design requirements:

1. An authenticated employee selects an eligible branch and creates a one-time pairing opportunity.
2. The target browser redeems it through a dedicated activation endpoint.
3. The server consumes it atomically and issues an opaque browser credential.
4. Store only the credential verifier in persistence.
5. The credential is delivered using a bounded, secure, HttpOnly browser cookie with an appropriate SameSite policy.
6. The credential must never enter URLs, browser storage, analytics, activity metadata or application error logs.
7. Staff credentials must never be transferred to the guest browser.
8. Snapshot requests use the dedicated browser credential only.
9. Reassignment, expiry, revocation and generation mismatch invalidate authority.
10. A browser cannot choose its tenant or branch through request parameters.

Implement credential issuance and verification through established server-side facilities and reviewed libraries.

The authentication lookup must resolve a trusted tenant and branch without accepting user-selected lookup scope. Use a protected minimal authorization locator or an application-issued sealed locator bound to the browser verifier. Never perform an unrestricted tenant-data lookup using a client-supplied display ID.

Introduce a restricted display execution adapter in `src/lib/db/tenant-context.ts` if necessary.

The adapter must set:

- `app.tenant_id` to the authenticated tenant.
- `app.branch_ids` to the single authenticated branch using the existing branch-scope representation.

It must use the normal application role and RLS.

Do not construct a fake staff session. Do not use generic `systemTenant` with company-wide branch access for ordinary guest reads.

The authorization record, policy generation, activity eligibility and branch output must be rechecked inside the authorized snapshot transaction.

## 8. Phase 2 — API contracts

All proposed staff routes use App Router route handlers, strict validation, authenticated tenant context and explicit branch authorization.

Public and staff response types are separate.

### 8.1 Management routes

| Method | Proposed route | Purpose |
|---|---|---|
| GET | `/api/restaurant-customer-displays/branches` | Scoped restaurant branch choices |
| GET | `/api/restaurant-customer-displays?branchId=…` | Policy and safe device summaries |
| PUT | `/api/restaurant-customer-displays/policy` | Enablement and type selection |
| POST | `/api/restaurant-customer-displays` | Register a display and issue pairing |
| POST | `/api/restaurant-customer-displays/[id]/pair` | Replace pairing authority |
| POST | `/api/restaurant-customer-displays/[id]/reassign` | Invalidate old authority and prepare new branch pairing |
| POST | `/api/restaurant-customer-displays/[id]/revoke` | Revoke a specific display |

All management routes require `manageRestaurantOrders`.

#### Policy update

```typescript
type UpdateDisplayPolicy = {
  branchId: string
  enabled: boolean
  orderTypes: RestaurantOrderType[]
  expectedRevision: number
}
```

Validate the branch and complete selection in one transaction.

Use revision 0 for an absent policy.

On conflict, return `409 CUSTOMER_DISPLAY_CONFIGURATION_CHANGED`.

On success, return authoritative settings and the new revision.

A disable must invalidate existing authorizations before reporting success.

#### Register display

```typescript
type RegisterDisplay = {
  branchId: string
  label: string
  expectedPolicyRevision: number
}
```

Return the staff-safe device summary and the one-time activation material once.

Do not recover or list earlier plaintext pairing credentials.

#### Reassign display

```typescript
type ReassignDisplay = {
  branchId: string
  targetBranchId: string
  expectedDeviceRevision: number
}
```

Authorize both source and destination.

Validate destination activity, kitchen output and enablement.

Invalidate prior browser authority atomically and require fresh activation at the destination.

#### Revoke display

```typescript
type RevokeDisplay = {
  branchId: string
  expectedDeviceRevision: number
}
```

A confirmed revoke records actor and timestamp, increments the device revision and invalidates existing pairing and browser authority.

### 8.2 Guest routes

| Method | Proposed route | Purpose |
|---|---|---|
| POST | `/api/customer-display/activate` | Redeem a single-use pairing opportunity |
| GET | `/api/customer-display/snapshot` | Read the current authorized guest representation |

Activation authorizes the browser. It does not mutate restaurant orders or kitchen work.

The public snapshot supports no tenant, branch, customer, invoice or arbitrary order parameter.

Proposed public shape:

```typescript
type GuestBoardSnapshot = {
  preparing: readonly string[]
  ready: readonly string[]
  announcements: readonly string[]
  cursor: string
}
```

- `preparing` and `ready` contain complete accepted public numbers.
- `announcements` contains only public numbers currently Ready that qualify for a new sound.
- `cursor` is an opaque, display-bound synchronization value. It exposes no database identifiers, timestamps, actor information or commercial facts.
- The guest client cannot convert the cursor into staff authority.
- The first authorized baseline returns no announcements.
- The server must never expose raw preparation revision data through the transport.

Use a bounded cursor mechanism appropriate to the maximum supported board size. A protected cursor may be carried in an opaque response header or separate display-scoped cookie instead of JSON.

Do not return:

```text
tenantId
branchId
orderId
saleId
customerId
kitchenOrderId
restaurantOrderItemId
handedBy
tableId
serverName
paymentStatus
prices
quantities
notes
```

Use explicit mapping. Do not spread restaurant or kitchen objects into public responses.

Apply private, no-store response behavior to activation, the guest page where appropriate and snapshots. Ensure the existing `public/sw.js` offline shell does not cache guest data.

### 8.3 Cashier pickup

Proposed route:

```text
POST /api/restaurant-orders/[id]/picked-up
```

Request:

```typescript
type RecordRestaurantPickup = {
  expectedPreparationRevision: string
  paymentChecked: true
}
```

Require `Idempotency-Key`.

The preparation revision is delivered by an authorized staff read. It must identify the full current preparation coverage, including changes that do not alter the restaurant bill's `updatedAt`.

Proposed success:

```typescript
type RestaurantPickupResult = {
  pickedUp: true
  handedAt: string
  orderNo: string
}
```

The staff audit surface may show the handing employee under existing staff visibility rules.

No actor, financial amount, coverage list, tenant or branch override is accepted from the client.

Command steps:

1. Authenticate.
2. Parse strict body and command key.
3. Resolve active membership and current cashier authority.
4. Resolve the scoped stored order and its actual order type.
5. Acquire applicable locks in §12.
6. Reauthorize replay or reserve the idempotency operation.
7. Load current kitchen, collection, return, void, offline and protected payment evidence.
8. Reject stale preparation or non-Ready work.
9. Require the explicit payment verification acknowledgement.
10. Persist the collection header and covered allocations.
11. Write `logActivityTx` using the authenticated tenant user.
12. Save the replay result.
13. Invalidate the relevant staff reads and publish existing permitted staff notifications after commit.

A dashboard or guest-browser failure must not be a precondition of command success.

### 8.4 Staff read integration

Extend the authorized restaurant order detail result in:

```text
src/app/api/restaurant-orders/[id]/route.ts
```

Expose a minimal collection summary:

```typescript
type StaffCollectionState = {
  available: boolean
  preparationRevision: string | null
  collected: boolean
  handedAt: string | null
}
```

Resolve the existing order's outstanding balance through existing payment allocation helpers.

Return collection information only to authorized staff. Avoid adding guest credentials or private financial data to restaurant kitchen responses where it is currently absent.

### 8.5 Refusal precedence

Follow `spec.md` §6.

Use established `refuse`, `AbortWrite`, validation helper and hierarchy response conventions.

`src/lib/idempotency/server.ts` already supports:

- Inactive or mismatched membership refusal.
- Changed-request `422`.
- Replay authorization.
- In-progress `503`.
- Stored branch evidence.

Preserve these semantics.

## 9. Phase 3 — Projection and announcement engine

### 9.1 Bulk evidence loading

Proposed entry point:

```typescript
loadCustomerDisplayEvidence(
  db: TenantDb,
  tenantId: string,
  branchId: string,
  orderTypes: readonly RestaurantOrderType[]
)
```

Load candidate active parents using explicit tenant and branch filters.

Use set-based reads for:

1. Eligible order candidates.
2. Restaurant order items and kitchen batches.
3. Kitchen allocations and recorded withdrawals.
4. Confirmed collections and covered allocations.
5. Existing live and voided restaurant-linked invoices.
6. Original merchandise sale items and effective return quantities.
7. Split-part membership and replacement obligations.
8. Relevant unresolved offline evidence.
9. Current readiness evidence.

Avoid per-order calls to `kitchenTickets`.

Do not load full customer, tender, GL, staff or item-description records for the guest projection.

Use consistent database visibility for the complete snapshot. If the evaluation needs multiple SQL statements, provide a transaction-level consistent read or a single statement for the interdependent facts.

Avoid selecting a current policy from one snapshot and order quantities from an unrelated later snapshot.

### 9.2 Preparation arithmetic

Reuse the existing kitchen projection's baseline and withdrawal rules.

For every allocation:

```text
accepted submitted quantity
or established legacy baseline
less recorded withdrawals
```

Exclude nonpositive results.

An existing `remainingQuantity` already reflects withdrawals. Do not subtract them a second time.

The restaurant line's `unsentQuantity` derives from its accepted quantity and known submission evidence. Served quantities remain historically submitted.

Do not reinterpret served or collected portions as newly unsent merely because they no longer contribute to active preparation.

### 9.3 Whole-order evaluator

Proposed internal result:

```typescript
type EvaluatedOrder =
  | { state: 'hidden'; reason: InternalExclusionReason }
  | {
      state: 'preparing' | 'ready'
      orderNo: string
      submittedAt: Date
      readySince: Date | null
      coverage: readonly ConfirmedAllocation[]
    }
```

`InternalExclusionReason` never crosses the public boundary.

Evaluation order:

1. Validate tenant, branch, activity, policy and stored order type.
2. Exclude cancelled work.
3. Evaluate unresolved void and effective returns.
4. Validate the public number.
5. Reject ambiguous or uncertain preparation.
6. Select active nonhistorical batches.
7. Apply remaining allocation quantities.
8. Remove confirmed collection coverage.
9. Remove confirmed returned merchandise.
10. Require some remaining active preparation.
11. Check valid unsent additions.
12. Evaluate whether every remaining active allocation is ready.

A whole order is Ready only after all these predicates succeed.

### 9.4 Public identity

`src/lib/db/document-number.ts` defines the `RO` counter with `RO-` prefix and six-digit padding.

`src/lib/print/documents.ts` exposes `publicNumber`. It rejects embedded UUIDs, which is useful but insufficient as a public-display content allow-list.

Use a specific accepted restaurant identifier validator.

New numbers from the current counter must preserve the complete `RO-` sequence and digits, including growth beyond six digits.

Inspect existing legitimate legacy formats before finalizing the allow-list. Withhold unrecognized identifiers instead of exposing arbitrary imported content.

Do not coerce the suffix into a JavaScript number.

Group by `restaurantOrders.id`, then detect duplicate visible public identifiers inside the same authorized branch. Withhold ambiguous collisions.

### 9.5 Readiness transitions

Maintain order-level transition evidence within the business transaction that changes preparation when the command already owns the restaurant order and can evaluate the complete post-change state.

Relevant integrations include:

```text
src/lib/pos/restaurant-kitchen.ts
src/app/api/kitchen-orders/[id]/route.ts
src/app/api/kitchen-orders/[id]/items/[itemId]/route.ts
src/app/api/restaurant-orders/[id]/items/route.ts
src/app/api/restaurant-orders/[id]/items/[itemId]/route.ts
src/app/api/restaurant-orders/[id]/send/route.ts
src/lib/pos/offline/replay.ts
```

The command must evaluate final committed item outcomes, including partial `all_ready` and `mark_served`.

Do not emit a transition for each intermediate savepoint within a bulk operation.

| Previous evaluated work | Current evaluated work | Transition effect |
|---|---|---|
| Preparing | Ready | Increment cycle and establish `readySince` |
| Ready | Ready, same qualifying cycle | Retain cycle and timestamp |
| Ready | Preparing | Clear `readySince` and stop blinking |
| Ready | Hidden after service or collection | Close the current cycle |
| Hidden because display disabled | Existing Ready work becomes selected | Silent baseline |
| Disconnected | Current Ready work restored | Silent baseline |
| Preparing after an addition | Ready again | New cycle and new sound |

Financial paths that do not already lock the restaurant order must not acquire that lock late merely to maintain display evidence.

For these paths, derive current eligibility from authoritative financial facts. Capture any necessary transition evidence using the lock-safe design in §12 and validate the behavior of return-induced Ready transitions.

A stale readiness record never overrides a newly observed unresolved return, cancellation, addition or hand-over.

### 9.6 Ordering

Preparing order:

1. Earliest still-outstanding eligible kitchen submission.
2. Stable accepted number.
3. Internal order identity as the final server-side tie-breaker.

Ready order:

1. Earliest timestamp of the current Ready cycle.
2. Stable accepted number.
3. Internal order identity as the final server-side tie-breaker.

Existing eligible Ready work without historical transition evidence receives a deterministic fallback based on existing confirmed preparation timestamps.

Do not update a Ready timestamp because the display polls, a receipt prints or a staff page refreshes.

### 9.7 Snapshot announcements

The first snapshot establishes a silent baseline for existing Ready work.

Later snapshots compare current eligible Ready cycles with the previous valid display cursor.

A new announcement requires:

- A current eligible Ready entry.
- A genuine preparation transition after the baseline.
- No intervening display authorization change.
- An unchanged applicable policy context, or explicit exclusion of entries introduced by policy changes.
- No previous announcement consumption for that cycle in the current browser.

The browser deduplicates successful and attempted playback using the confirmed observation identity.

Avoid marking a transition as consumed before confirming that the browser received the corresponding state. Repeated responses must remain safe under request retry.

Do not promise exactly-once audible playback through browser termination or broken audio hardware. The enforceable contract is one playback attempt per newly observed confirmed cycle on a functioning enabled browser, with silent recovery.

### 9.8 Snapshot freshness

Use a proposed two-second foreground refresh interval.

Prevent overlapping requests or attach a strictly increasing request sequence.

Track:

- Current browser authorization generation.
- Local request sequence.
- Last successful confirmation time.
- Current policy context.
- Current accepted cursor.

A failed or superseded response cannot extend freshness.

At 30 seconds from the most recent accepted confirmation:

- Clear the in-memory order lists.
- Stop blinking.
- Drop pending sound playback.
- Show the bilingual unavailable state.

Check the deadline on `visibilitychange`, focus and browser resume as well as the normal timer.

A confirmed authorization refusal clears immediately.

After loss of continuity, the next successful snapshot is a silent baseline.

## 10. Phase 4 — Financial evidence and collection integration

### 10.1 Existing restaurant and sale paths

Review and test:

```text
src/app/api/restaurant-orders/[id]/route.ts
src/app/api/restaurant-orders/[id]/split/route.ts
src/app/api/sales/route.ts
src/app/api/sales/[id]/route.ts
src/lib/pos/restaurant-bill.ts
src/lib/pos/restaurant-bill-split.ts
src/lib/pos/restaurant-bill-split-apply.ts
src/lib/pos/restaurant-bill-void-split.ts
src/lib/sales/outstanding.ts
```

The projection reads financial evidence to determine visibility. It performs no sale, return, posting, voucher or inventory mutation.

### 10.2 Settlement and completion

Keep the existing `settleKitchen` behavior.

For non-dine-in orders, the current implementation can preserve active work after payment.

For dine-in, existing batches can leave the kitchen screen during settlement. A newly submitted automatic batch can remain eligible.

Do not change kitchen departure or cancellation behavior to keep a number visible longer.

A restaurant order's `completed` status alone must not hide every remaining eligible batch.

### 10.3 Void and replacement

Build the original invoice set from:

- Direct `restaurantOrders.saleId`, validated against tenant and branch.
- Matching `sales.restaurantOrderId`.
- Existing split invoice links when applicable.

Exclude return documents from the original sale set.

For ordinary invoices:

- No original invoice ever issued permits unpaid preparation.
- A current valid linked invoice permits eligible preparation.
- A voided linked invoice without a valid live replacement suspends publication.
- A valid replacement restores only remaining eligible work.

For delivery split invoices:

- Resolve the voided part and its replacement through the existing replacement-part identity.
- A new unissued part is an outstanding replacement obligation.
- A different paid part cannot satisfy the voided part's obligation.
- Preserve the existing lineage through repeated supported replacements.

Existing completed or collected preparation cannot be restored merely by issuing another invoice.

### 10.4 Return evidence

Use accepted, non-void return documents linked through `sales.returnAgainst` and `saleItems.originalSaleItemId`.

For ordinary merchandise:

1. Resolve the original sold restaurant item.
2. Sum effective returned quantities for that sold line.
3. Compare exact quantities against the original merchandise.
4. Associate the remainder with confirmed active preparation.

For splits, use existing exact numerator and denominator evidence. Do not use rounded commercial posting quantities as the sole preparation identity.

Examples:

| Original | Confirmed return | Projection |
|---|---|---|
| A ready, B preparing | Full return of B | A is Ready |
| A ready, B preparing | Full return of A | B is Preparing |
| Three units in equivalent Ready allocations | One identifiable equivalent quantity | Remaining equivalent work is Ready |
| Same merchandise across Ready and Preparing allocations | A return cannot identify which remains | Withhold the affected order |
| All original merchandise | Complete effective return | Hidden |

Do not count a fee, tax, service line or delivery charge as one prepared item.

Where station 019 introduces `lineKind`, consume its authoritative merchandise classification after integration. Do not implement a competing `lineKind` schema.

### 10.5 Cross-branch returns

Review `src/app/api/sales/route.ts` and existing return visibility conventions before implementing the evidence loader.

A return can belong to a transaction whose recording branch differs from the original sale's branch under supported existing rules.

The guest projection must not assume that filtering return records only by the guest branch gives complete evidence.

Resolve return effects through the authorized original invoice relationship. Keep any necessary broader internal read narrowly encapsulated, tenant-scoped and subject to explicit review.

Only derived merchandise eligibility returns to the guest projection.

If authoritative evidence is unavailable, withhold the affected order. Never silently publish an incomplete return calculation.

### 10.6 Cashier hand-over

A cashier collection is an explicit, authenticated confirmation covering the remaining Ready allocations.

It does not:

- Change invoice status.
- Collect a balance.
- Generate stock movements.
- Post GL entries.
- Grant general kitchen preparation access.
- Mark an offline kitchen handoff as resolved.

The proposed implementation uses collection coverage to remove the order from public presentation without requiring the cashier to call the general KDS mutation endpoints.

Integrate the collection indication into authorized kitchen staff reads so the kitchen can distinguish already collected work.

The handling of already collected allocations in the existing KDS board must preserve its established operational rules. The requirement to make the cashier action visible to kitchen staff is important to avoid a second physical hand-over.

### 10.7 KDS hand-over

For existing authorized item and bulk service:

```text
PUT /api/kitchen-orders/[id]
PUT /api/kitchen-orders/[id]/items/[itemId]
```

Use the existing resolved `userId`.

Capture the applicable pre-change coverage before final service or authorized departure.

After the existing outcome is known:

- Preserve partial item outcomes.
- Exclude served allocations from future preparation.
- Record final handing evidence only when no corresponding eligible outstanding work remains.
- Respect earlier confirmed cashier collection.
- Never overwrite the first handing actor for already covered work.

Distinguish operational departure during settlement or cancellation from an actual employee hand-over. A financially driven departure alone must not fabricate a handing user.

### 10.8 Financial invariants

Verify the following before and after display operations.

| Area | Required delta from display activity |
|---|---|
| Restaurant subtotal and total | KWD 0.000 |
| Discount | KWD 0.000 |
| Tax | KWD 0.000 |
| Tip | KWD 0.000 |
| Delivery fee | KWD 0.000 |
| Service charge | KWD 0.000 |
| Payments and refunds | KWD 0.000 |
| Drawer expected cash | KWD 0.000 |
| Receivable and customer credit | KWD 0.000 |
| Stock quantity and valuation | Zero |
| GL debits and credits | KWD 0.000 |
| Sale, return and payment document counts | Zero additional documents |

Use existing exact money utilities and database numeric representations. Never perform floating-point monetary arithmetic.

## 11. Phase 5 — Offline register and recovery

### 11.1 Existing offline integration

Relevant repository files:

```text
src/lib/pos/offline/store.ts
src/lib/pos/offline/queue.ts
src/lib/pos/offline/sync.ts
src/lib/pos/offline/intake.ts
src/lib/pos/offline/orders.ts
src/lib/pos/offline/replay.ts
src/lib/pos/offline/review.ts
src/lib/pos/offline/recovery.ts
src/lib/pos/offline/cash-guard.ts
src/lib/pos/restaurant-queue.ts

src/app/api/pos/offline/sync/route.ts
src/app/api/pos/offline/reviews/[reviewId]/resolve-preparation/route.ts
src/app/api/kitchen-orders/[id]/route.ts
```

No new IndexedDB store, offline action kind, signing scheme or guest synchronization queue is required.

### 11.2 Publication matrix

| Evidence | Eligibility |
|---|---|
| Unsynchronized local order | Hidden |
| Local kitchen command pending acceptance | Hidden |
| Accepted online submission with no offline disposition | Eligible according to active work |
| Accepted `not_handed` submission | Eligible according to active work |
| `handed` | Exclude that batch |
| `resolved` | Exclude that batch |
| `uncertain` | Withhold affected order |
| Relevant `unspecified` | Withhold affected order |
| Unresolved review affecting preparation identity or delivery | Withhold affected order |
| Confirmed cancellation, full return or collection | Hidden |

Use the handoff fields on `kitchenOrders` and the existing `posOfflineActions` and `posOfflineReviews` relationships.

`offlineDeliveryRequired` alone is insufficient because `not_handed`, `uncertain` and `unspecified` can all carry a delivery obligation.

A payment-only review does not automatically erase reliable preparation. The existing protected payment state independently prevents unsupported collection.

### 11.3 Queue compatibility

Preserve:

- Device and user identity.
- Existing `clientOrderId`.
- `offline_client_order` uniqueness.
- Kitchen batch identifiers.
- Confirmed handoff history.
- Frozen command relationships.
- Existing operation ordering.
- Review assignment and resolution.
- Existing recovery and replay identity.

Never publish a provisional reference as `orderNo`.

When an offline action is accepted, display the authoritative number in the authorized register recovery workflow or corresponding accepted order detail.

### 11.4 Cashier collection offline

The new cashier action remains online-only.

A disconnected register must not:

- Remove a guest number optimistically.
- Queue an unauthenticated future collection.
- Assume the handing actor will still hold permission on recovery.
- Suppress independently authorized KDS activity.

The browser may allow staff to inspect already available local information under existing offline rules. A confirmed pickup requires the server.

## 12. Phase 6 — Concurrency and lock order

### 12.1 Global lock order

`docs/pospay/LOCK_ORDER.md` defines the current order.

Acquire only applicable locks, preserving relative position.

| Slot | Existing resource |
|---|---|
| 1 | `pos_opening_entries`, when writing cash |
| 2 | POS branch-bills advisory keys, sorted by branch ID |
| 3 | Booking/staff, waitlist and service-deposit locks where applicable |
| 4 | `restaurant_orders`, `sales_orders` |
| 5 | `work_orders` |
| 6 | `sales` |
| 7 | `users` |
| 8 | `customers` |
| 9 | `gift_cards` |
| 10 | Document-number counter keys |
| 11 | `items`, `warehouse_stock` |
| 12 | `tenant_usage`, where storage triggers apply |
| 13 | Fiscal-year and ledger-account locks |

Station 020's plan describes an approved delivery-policy slot 2b. Preserve it when that station is integrated and a command independently requires a delivery decision.

Customer-display publication does not require a new delivery decision.

### 12.2 Read-only snapshots

Guest snapshots:

- Use no branch-bill advisory lock.
- Take no `FOR UPDATE` kitchen or order lock.
- Do not freeze legacy quantities.
- Do not write readiness, collection or activity.
- Do not acknowledge orders.
- Use a consistent transaction snapshot.

Authorization generation and the evaluated order records must represent a coherent read.

### 12.3 Administrative commands

Configuration operations use a separate resource set:

1. Validate tenant, branch eligibility and staff permission.
2. Lock affected policy rows in sorted branch-ID order.
3. Lock display rows in sorted ID order.
4. Apply revision and generation changes.
5. Insert transactional activity.

Handle concurrent creation of an absent policy through unique-key arbitration and revision revalidation.

Reassignment validates both scopes and locks both policies before the device.

Do not acquire kitchen, restaurant-order or financial locks from these management transactions.

For simultaneous branch deactivation and activation, revalidate the current activity and kitchen output under a documented locking or revision strategy. All authorization reads recheck current branch eligibility independently.

### 12.4 Cashier command

Proposed order:

1. Authenticate and perform nonlocking eligibility discovery.
2. Reserve the existing command identity in the normal transaction boundary.
3. Acquire the applicable branch-bills lock through `lockBranchTableBills` from `src/lib/pos/open-table-bills.ts` if needed to serialize the operation with the existing commercial lifecycle.
4. Lock the restaurant order.
5. Lock relevant kitchen batches in deterministic ID order.
6. Lock allocations in deterministic ID order.
7. Load or lock relevant original invoice evidence at the existing sale-lock position when required.
8. Read collection coverage and authoritative preparation after the parent lock.
9. Persist collection and audit evidence.
10. Commit and release deferred staff notifications.

The command writes no cash and must not take a shift lock solely for collection.

Do not call permission or reference helpers that introduce earlier row locks after the financial or kitchen locks have been taken.

Confirm the exact foreign-key lock effects of new collection inserts during implementation.

### 12.5 KDS commands

`lockTicket` in `src/lib/pos/restaurant-kitchen.ts` already locks:

1. The parent restaurant order.
2. The kitchen batch.
3. Its allocations in ascending ID order.

Retain that ordering.

The parent restaurant-order lock serializes mutations of the same order. When final hand-over requires inspection of all batches, use deterministic batch and allocation ordering without requesting a branch-bills lock after holding the order.

Never introduce a cycle in which cashier collection holds an invoice while waiting for the order and KDS holds the order while waiting for the same invoice.

### 12.6 Return and void interaction

`src/app/api/sales/route.ts` already takes a branch-bills lock and restaurant-order lock for relevant split return paths.

Ordinary linked returns must be inspected separately. A sale return may already hold a sale row before later processing.

The implementation must choose one safe strategy for any additional order-local transition maintenance:

- Discover the restaurant relationship before the applicable branch and parent lock positions, then revalidate under lock.
- Derive current financial eligibility using a consistent read and avoid a late restaurant-order lock entirely.

The second strategy is preferred where current readiness and announcement correctness can be demonstrated without changing the transaction's lock set.

`src/app/api/sales/[id]/route.ts` already locks applicable restaurant orders before the sale for void processing. Reuse that boundary where transition evidence is required.

Never acquire a new restaurant-order lock from an existing later stock, ledger or invoice position.

### 12.7 Race evidence

PGlite covers committed-state invariants and transactional failure behavior.

Use a dedicated local throwaway PostgreSQL race suite for interactions requiring independent concurrent transactions:

```text
src/lib/pos/__tests__/customer-display-concurrency.pg.test.ts
```

Follow:

```text
src/lib/pos/__tests__/order-to-kitchen-concurrency.pg.test.ts
```

Required races:

- Cashier versus cashier.
- Cashier versus final KDS service.
- Cashier versus saved addition.
- Cashier versus withdrawal.
- Cashier versus full return or invoice void.
- Two simultaneous policy updates.
- Reassignment versus snapshot.
- Simultaneous pairing redemption.
- Disable versus activation.

Verify deterministic outcomes, preservation of the first handing actor, no duplicate coverage and absence of newly introduced deadlocks.

## 13. Phase 7 — UI, localization and operation

### 13.1 Management

Proposed staff page:

```text
src/app/c/[slug]/restaurant/customer-display/page.tsx
```

Expose:

- Explicit authorized branch selector.
- Publication toggle.
- Four translated order-type choices.
- Current kitchen output and eligibility feedback.
- List of paired and pending displays.
- Pair, replace pairing, reassign and revoke actions.
- Conflict feedback and refresh after concurrent changes.
- Audio setup instructions.

Add a restaurant navigation entry using the repository's existing navigation configuration and route-policy conventions.

Do not require generic branch configuration permission for this feature.

### 13.2 Cashier

Integrate with:

```text
src/components/restaurant/OrderDetailDrawer.tsx
src/app/c/[slug]/restaurant/orders/page.tsx
src/lib/pos/restaurant-queue.ts
```

Show the complete accepted number after submission.

The collection control must be available for eligible Ready work even when the restaurant order has already been invoiced or completed.

Separate collection visibility from the existing editable-bill condition.

Show:

- `تم الاستلام / Picked up`.
- Existing settlement summary where authorized.
- Explicit payment-check confirmation.
- Current preparation availability.
- Pending submission state.
- Already-collected information.
- A clear recovery action after stale preparation or refusal.

Disable repeated submission while a result is pending. Preserve the same request key through transport retry.

### 13.3 Kitchen

Integrate with:

```text
src/app/c/[slug]/restaurant/kitchen/page.tsx
src/app/api/kitchen-orders/[id]/route.ts
src/app/api/kitchen-orders/[id]/items/[itemId]/route.ts
```

Keep existing item transitions and bulk actions.

Reflect confirmed cashier collection to staff so a collected order is not handed over twice.

Do not silently turn the cashier into a general kitchen operator.

Retain existing `resolve_delivery`, kitchen printing, retraction and verification workflows.

### 13.4 Guest display

Use a standalone guest route outside `src/app/c/[slug]/`.

Review `src/middleware.ts` for domain routing, localization and tenant rewrites.

Review `src/app/layout.tsx` for inherited providers, error capture and analytics. Prevent staff navigation, session-dependent data fetching and guest-number capture by unrelated client diagnostics.

The guest page contains:

- `قيد التحضير / Preparing`
- `جاهز للاستلام / Ready`
- Large high-contrast complete order numbers.
- Continuous visual indication for Ready entries.
- Empty, loading, reconnecting, unavailable and revoked states.
- Automatic overflow rotation.
- Initial fullscreen and audio-enablement controls for the activating operator.

Use `<bdi dir="ltr">` or equivalent directional isolation for identifiers.

Do not expose employees, tables, order contents, notes, status history or administrative controls during ordinary public presentation.

### 13.5 Blinking and sound

Proposed visual implementation:

- Slow, repeating opacity or border emphasis.
- Continuous animation while the number remains in the Ready list.
- No rapid full-screen flashing.
- Maintain legibility throughout the animation.
- Stop animation on Preparing, removal, freshness expiry or authorization refusal.

Provide a lower-motion presentation using a gentle repeating emphasis that preserves the owner's continuous Ready indication.

Proposed sound:

- One short local chime per new Ready transition.
- No spoken number or customer information.
- A bounded playback queue for simultaneous transitions.
- Drop stale playback when the number leaves Ready, authorization changes or the display loses continuity.
- No replay on page rotation, reload or reconnection.

Browser audio must be enabled through an operator gesture where required.

An activation test must identify whether the browser can play audio. A silent browser cannot be reported as having successfully delivered sound.

### 13.6 Overflow

At 1920 × 1080, verify at least 60 eligible orders, including an uneven distribution between Preparing and Ready.

Calculate capacity using the actual available layout.

Allocate rotation time so every eligible number appears within 30 seconds.

Preserve deterministic order across pages. Handle additions and removals without permanently starving older entries.

### 13.7 Arabic-first verification

Use `messages/ar/restaurant.json` and `messages/en/restaurant.json`, with the existing translation-loading mechanism for standalone pages.

All new text must be translated.

Verify:

- RTL and LTR at 390, 820, 1024 and 1440 px.
- 1920 × 1080 guest presentation.
- Latin digits in complete identifiers.
- Gregorian, tenant-aware timestamps in authorized staff views.
- At least 44 px touch targets below 1024 px.
- No horizontal page scroll.
- Existing tables retain their columns within an internal scrolling container.
- Touched reusable interface components follow ui-sdk migration policy.

## 14. Phase 8 — Testing strategy

### 14.1 Existing fixture sources

Reuse and extend:

```text
src/lib/db/test-support/restaurant-fixture.ts
src/lib/db/test-support/kitchen-settlement.ts
src/lib/db/test-support/kitchen-voids.ts
src/lib/db/test-support/restaurant-bill-split-fixture.ts
src/lib/db/test-support/offline-fixture.ts
src/lib/db/test-support/offline-commands.ts
src/lib/db/test-support/offline-cash.ts
src/lib/db/test-support/replay-pglite.ts
```

Existing precedents:

```text
src/lib/pos/__tests__/restaurant-kitchen.pglite.test.ts
src/lib/db/__tests__/order-to-kitchen-migration.pglite.test.ts
src/lib/db/__tests__/order-to-kitchen-replay.pglite.test.ts
```

### 14.2 PGlite suites

| Proposed suite | Evidence |
|---|---|
| `customer-display-migration.pglite.test.ts` | Defaults, constraints, composite references, migration compatibility |
| `customer-display-isolation.pglite.test.ts` | Two tenants, branch grants, RLS and public execution |
| `customer-display-policy.pglite.test.ts` | All selections, eligibility, revision and audit |
| `customer-display-authorization.pglite.test.ts` | Pairing, expiry, revocation, reassignment and generation |
| `customer-display-projection.pglite.test.ts` | Kitchen allocation, legacy work, corrections and active states |
| `customer-display-readiness.pglite.test.ts` | Genuine transitions, additions, silent baselines and duplicate suppression |
| `customer-display-collection.pglite.test.ts` | Actor, coverage, replay, stale changes and rollback |
| `customer-display-finance.pglite.test.ts` | Settlement, partial payments, void, replacement, stock and GL invariants |
| `customer-display-returns.pglite.test.ts` | Merchandise linkage, cumulative returns, ambiguity and split fractions |
| `customer-display-offline.pglite.test.ts` | Accepted dispositions, review, replay and final-number recovery |
| `customer-display-api.pglite.test.ts` | Route authority, refusal precedence and public response allow-list |

All tenant-data suites require at least two tenants and scoped negative cases.

### 14.3 Jest suites

| Proposed suite | Evidence |
|---|---|
| `customer-display-projection.test.ts` | Pure eligibility and property-style preparation matrices |
| `customer-display-contracts.test.ts` | Strict input, response allow-list and refusal shapes |
| `customer-display-access.test.tsx` | Effective permissions, stale reads, identity and custom roles |
| `customer-display-snapshot.test.ts` | Freshness, cursor replacement and stale response suppression |
| `customer-display-audio.test.tsx` | One chime, repeated Ready cycles, browser rejection and recovery |
| `GuestBoard.test.tsx` | Continuous blink, bilingual headings and state transitions |
| `DisplaySettings.test.tsx` | Branch configuration, permissions and conflict handling |
| `PickupAction.test.tsx` | Payment acknowledgement, retry and stale preparation |
| `customer-display-rotation.test.ts` | Capacity, sorting, stable ties and 60-order rotation |

Use fake timers for connection expiry, audio, rotation and replay.

Database behaviors must use real PGlite persistence rather than mocked query chains.

### 14.4 Financial regression fixtures

Cover:

- KWD 3.750 unpaid takeaway.
- KWD 6.500 multi-batch order with KWD 0.750 addition.
- KWD 5.000 sale with KWD 10.000 cash.
- KWD 6.000 invoice with KWD 2.000 still outstanding.
- KWD 7.500 merchandise with KWD 2.500 partial return.
- KWD 9.450 accepted tax and discount example.
- KWD 0.000 authorized total.
- Delivery split void and replacement.
- Service-charge compatibility where the contracted station is available.

Capture exact before-and-after evidence for all financial invariants.

### 14.5 Performance and usability

Proposed workload:

- Two tenants.
- At least two branches per tenant.
- Sixty active orders per measured branch.
- Multiple batches and withdrawals.
- Several independent display browsers.
- Concurrent kitchen and cashier activity.
- A 10-minute continuous run with timestamps at business commit and browser presentation.

Record:

- p50, p95 and p99 propagation.
- Query count and query duration per snapshot.
- Snapshot payload size.
- Refresh failures and recoveries.
- Freshness deadline accuracy.
- Announcement duplication.
- Rotation coverage.
- Database contention and transaction retries.

No benchmark result is claimed by this plan.

### 14.6 Operator validation quickstart

For the future implementation environment:

1. Create two isolated restaurant tenants with at least two branches each.
2. Confirm absent policy defaults.
3. Pair two guest browsers for one branch.
4. Enable audio explicitly.
5. Submit `RO-000042` before payment.
6. Verify Preparing, Ready, continuous blinking and one sound.
7. Save an unsent addition and complete a second Ready cycle.
8. Record cashier pickup and confirm the authenticated handing actor.
9. Repeat with KDS hand-over.
10. Exercise return, void and replacement evidence.
11. Exercise all offline dispositions and preparation review.
12. Disconnect for less than and more than 30 seconds.
13. Revoke one browser and reassign another.
14. Verify all supported language directions and viewport widths.
15. Record financial and operational before-and-after invariants.

## 15. Delivery and quality gates

Implementation follows `docs/pospay/PIPELINE.md`.

The implementation phase must pass the constitution's four gates before independent review:

```text
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

These are future implementation gates. No gate, database command, migration or build was executed during this drafting task.

Heavy review must cover:

- Tenant and branch isolation.
- Public response minimization.
- Staff permission freshness.
- Guest authorization lifecycle.
- Cashier and KDS collection races.
- Return and replacement evidence.
- Offline uncertainty.
- Lock ordering.
- Financial invariants.
- Audio and freshness behavior.

The lead owns commits. The PM assigns the migration and coordinates merge order.

## 16. Complexity tracking

| Addition | Present-day caller | Reason |
|---|---|---|
| Branch policy | Display management and projection | Per-branch enablement and type selection |
| Display authorization | Pairing and guest snapshots | Independently revocable read access |
| Readiness evidence | Sorting and sound suppression | Repeated Ready cycles cannot be derived reliably from arbitrary update timestamps |
| Collection header | Cashier pickup and KDS final hand-over | Immutable handing accountability |
| Collection items | Projection and collection replay | Prevent resurrection of earlier covered portions |
| Restricted display context | Guest snapshot | Enforce a single authorized branch without staff permissions |
| Derived pickup capability | Staff effective permissions API and cashier UI | Keep client and server authority consistent |

No new payment system, generic event bus, public order database, duplicate offline queue or independent preparation engine is proposed.

## 17. Post-design constitution review

The design has defined paths for all seven constitutional principles.

The following items require implementation evidence before a passing assessment:

- Guest context enforcement under real RLS.
- Exact effective-role and custom-role resolution.
- Collection and financial lock compatibility.
- Definitive split-return and cross-branch return evidence.
- Safe readiness transition maintenance in every contributing writer.
- Measured refresh and sound behavior.
- PM confirmation of the final migration number in merge order (official `0190` confirmed after `0188` `#413` and `0189` `#473`).

The PM resolved O1–O3 on 2026-12-20 as recorded in `analyze.md` §11. Implementation verification remains open.

