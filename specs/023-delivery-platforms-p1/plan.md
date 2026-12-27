# Implementation Plan — Restaurant delivery platforms, Phase 1

**Station** 5.8 part 1  
**Branch** `spec/023-delivery-platforms-p1`  
**Date** 2026-12-19  
**Specification** `specs/023-delivery-platforms-p1/spec.md`  
**Tier** Heavy  
**Migration** `0192_restaurant_delivery_platforms.sql` — official PM slot, merged in PR `#504` (2026-12-27); the earlier `0188` label was provisional and `0188` is `0188_customer_credit_tags_block` (PR `#413`).
**Constitution** 1.1.1

## 1. Summary

Implement manual external-platform orders as a distinct source of existing restaurant delivery orders.

Preserve the existing bill, kitchen, stock, invoice, return, void and GL transaction boundaries. Introduce explicit platform identity, branch commercial policy, platform collection evidence and proportional commission allocations.

The platform is responsible for guest collection. A successful restaurant invoice creates a gross platform claim. It creates no ordinary restaurant tender, customer debt or cash movement.

Use a dedicated platform collection classification independent of the existing `payment_method` enumeration. This avoids registering platform collection as an ordinary POS payment method and keeps commissions outside generic payment and GL processing.

Preserve the existing online idempotency workflow for recovery. Reject all platform offline trading at client and authoritative server boundaries.

The research, data model, API contracts and verification quickstart are embedded in this plan.

## 2. Technical context

| Concern | Repository baseline |
|---|---|
| Application | Next.js 16, React 19, TypeScript |
| Database | PostgreSQL 18, Drizzle ORM |
| Schema | `src/lib/db/schema.ts` |
| Tenant transactions | `src/lib/db/tenant-context.ts`, `src/lib/db/with-auth-tenant.ts` |
| Branch scope | `src/lib/branches/scope.ts`, `src/lib/branches/operations.ts`, `src/lib/branches/http.ts` |
| Authorization | `src/lib/auth/roles.ts`, `src/lib/auth/permission-cache.ts`, `src/lib/auth/require-fresh-permission.ts` |
| Restaurant role restrictions | `src/lib/pos/restaurant-order-type-policy.ts`, `src/lib/pos/restaurant-order-type-access.ts` |
| Effective permissions | `src/app/api/role-permissions/effective/route.ts` |
| Client permission hooks | `src/hooks/useEffectivePermissions.ts`, `src/hooks/usePermission.ts` |
| Exact amounts | `src/lib/money/`, `src/lib/money/currencies.ts` |
| Restaurant pricing | `src/lib/pos/restaurant-bill.ts` |
| Preparation | `src/lib/pos/restaurant-kitchen.ts` |
| Online queue | `src/lib/pos/restaurant-queue.ts`, `src/lib/pos/checkout-intent.ts` |
| Server idempotency | `src/lib/idempotency/server.ts` |
| Sales | `src/app/api/sales/route.ts`, `src/lib/sales/sale-finalisation.ts` |
| Returns | `src/lib/sales/return-amount.ts`, `src/lib/sales/return-replay.ts`, `src/lib/sales/refund-methods.ts` |
| Void | `src/app/api/sales/[id]/route.ts` |
| Accounting | `src/lib/accounting/auto-post.ts`, `src/lib/accounting/gl.ts` |
| Shift cash | `src/lib/pos/shift-drawer-cash.ts`, `src/lib/utils/pos-calculations.ts` |
| Kitchen and receipt output | `src/lib/print/documents.ts`, `src/lib/print/saved-receipt.ts`, `src/lib/print/output-mode.ts` |
| Offline | `src/lib/pos/offline/`, `src/lib/validation/schemas/offline-pos.ts` |
| Activity | `src/lib/utils/activity-log.ts` |
| Testing | Jest, PGlite, Testing Library |
| Global lock order | `docs/pospay/LOCK_ORDER.md` |
| Translation | `messages/ar/`, `messages/en/` |

### 2.1 Repository baseline

The inspected feature branch and local `pospay/main` tracking reference both identify `a1aa0b0942c2dad41ad18890eb8f0ccbc9336b79`.

The station 019 and 020 documentation exists in this baseline. Their planned implementation must be checked again before coding against the PM's actual integration head.

The inspected numbered migrations extend through `0182`. Station 019 and 020 plans identify their own assignments. No assumption is made about the final number for this station.

The plan distinguishes existing paths from proposed additions. All `delivery-platform*` and `platform-*` implementation filenames below are proposed unless explicitly identified as existing.

## 3. Constitution check

| Principle | Design requirement | Assessment |
|---|---|---|
| I. Tenant isolation | Explicit tenant filters, tenant transaction context, composite references, forced RLS, branch policies and two-tenant tests | Required throughout |
| II. Money correctness | Exact minor-unit calculations, scale-3 storage, original financial allocations, zero drawer impact | Designed |
| III. Test-backed delivery | Failing tests first, PGlite persistence, isolated race proofs, fault injection and four gates | Tasks specified |
| IV. Migration discipline | Contiguous PM-assigned SQL, journal and snapshot, no standalone transaction | `0192` assigned and merged (PR `#504`); `0188` belongs to customer-credit-tags-block (PR `#413`) |
| V. Arabic-first UI | Translations, responsive eight-case matrix, supported print widths and touched-component migration | Included |
| VI. Production safety | No production writes, secrets or external platform calls | Within scope |
| VII. Spec-driven delivery | Eight dated owner answers, heavy-tier review, implementation separated from orchestration | Required |

No constitutional exception is proposed.

## 4. Phase 0 — Repository research and design decisions

### R1. Order identity belongs to the existing restaurant order

`src/lib/db/schema.ts` defines `restaurantOrders` with `tenantId`, `branchId`, `orderNo`, `orderType`, `saleId`, `updatedAt`, delivery fields, split fields and offline identifiers.

Keep that row as the operational parent. Add nullable platform-specific identity and commercial fields.

A historical row with no platform identity retains its existing meaning.

The platform relationship is explicit and immutable after the first accepted save.

### R2. Existing authority is broader than the approved platform roles

`src/lib/auth/roles.ts` grants:

- `takeRestaurantOrders` to owner, manager, chef, waiter and cashier by default.
- `manageRestaurantOrders` to owner, manager, chef and waiter by default.
- `createSales` to additional non-restaurant roles.
- `viewReports` to roles beyond owner and manager.
- `manageSettings` to owner and system manager.

`src/lib/pos/restaurant-order-type-policy.ts` permits chef delivery orders and restricts waiter to dine-in and drive-through.

Platform eligibility therefore requires a composed authority decision. Generic permission possession alone cannot establish the Q1 role boundary.

### R3. Price and tax calculations already have a canonical owner

`src/lib/pos/restaurant-bill.ts` provides:

- `acceptedLine`
- `priceBill`
- `acceptedSettlement`
- `verifyCheckout`
- `lockBill`
- `readBill`
- `billCommand`
- `nextBillVersion`

`acceptedLine` resolves item and modifier prices and consults `profile.allowRateChange`.

`priceBill` allocates the restaurant discount and recalculates exact restaurant tax.

Extend these paths to obtain the eligible platform basis. Do not introduce an independent restaurant tax calculator or duplicate modifier pricing.

### R4. Existing generic settlement contains cash defaults

`src/app/api/restaurant-orders/[id]/route.ts` contains an Orders settlement path where an omitted tender list can represent cash.

`src/app/api/sales/route.ts` defaults an omitted ordinary refund method to cash.

Platform settlement and refund must enter an explicit validated branch before any such default.

Both completion surfaces must reach the same transaction-oriented platform settlement service.

### R5. Existing payment enumeration is unsuitable for platform claims

`src/lib/db/schema.ts` defines `paymentMethodEnum` with `cash`, `card`, `bank_transfer`, `credit`, `gift_card`, `online` and `knet`.

Generic `payments.method` is non-nullable. `sales.paymentMethod` is nullable.

Using `online` would combine ordinary payment-provider collection with money owed by a platform. Introducing a globally selectable ordinary method would affect unrelated payment screens, refunds, profiles, shift reconciliation and protected attempts.

Use explicit platform sale evidence and no ordinary `payments` row.

Every affected consumer must recognize this classification before applying any legacy fallback for a sale without payment rows.

### R6. Existing kitchen output exposes additional content

`src/lib/pos/restaurant-kitchen.ts` constructs general ticket projections.

`src/lib/print/documents.ts` currently supports internal order numbers, order type, table, server, timestamps, notes and withdrawal reasons.

The platform kitchen variant needs an allow-listed projection and rendering path. Hiding financial text in JSX alone would leave unnecessary information in API responses and print data.

### R7. Generic sale void can reopen a restaurant order

`src/app/api/sales/[id]/route.ts` reopens an ordinary completed linked order by clearing `saleId` and changing the order to `closed`.

The platform path must preserve the original link and prevent a second payable invoice after void.

### R8. Waste logging and stock returns have separate responsibilities

`src/app/api/waste-log/route.ts` inserts `wasteLog` evidence and applies its own general authorization.

`src/lib/sales/sale-finalisation.ts` and the sale/void routes own merchandise stock movements.

A financial reversal cannot rely on the waste-log endpoint to correct stock automatically. Implement a transaction-local disposition routine that controls the actual stock movement and writes associated waste evidence once.

### R9. Online recovery already has useful primitives

`src/lib/pos/restaurant-queue.ts` serializes restaurant mutations and preserves a request key and canonical request body.

`src/lib/pos/checkout-intent.ts` contains persisted checkout attempts, `sending`, `unknown` and `conflict` states and a 24-hour attempt TTL.

`src/lib/idempotency/server.ts` implements reservation, request comparison, replay and current-scope authorization.

Reuse these primitives with stricter platform-specific recovery safeguards.

### R10. Adjacent restaurant stations must remain compatible

Station 019 defines dine-in service charge. A platform source is always delivery and must never become eligible for that charge.

Station 020 governs restaurant-managed delivery zones, fees, minimums and calendars and introduces delivery policy locking at slot 2b in its plan.

Platform fulfilment must be recognized before any direct-delivery-only policy evaluation.

Neither station's implementation is assumed present until the integration head is inspected.

## 5. Phase 1 — Data model

### 5.1 Proposed platform catalogue

Add Drizzle table `restaurantDeliveryPlatforms`, SQL `restaurant_delivery_platforms`.

| Field | Type | Constraint |
|---|---|---|
| `id` | uuid | Primary key, server generated |
| `tenantId` | uuid | Required tenant reference |
| `name` | varchar(120) | Trimmed, 1–120 characters, no control characters |
| `nameKey` | text | Deterministic trimmed, case-normalized key |
| `active` | boolean | Required, default true |
| `revision` | integer | Required, positive, initial 1 |
| `createdBy` | uuid | Required tenant user |
| `createdAt` | timestamptz | Server timestamp |
| `updatedBy` | uuid | Required tenant user |
| `updatedAt` | timestamptz | Server timestamp |

Constraints and indexes:

- Unique `(tenant_id, id)`.
- Unique `(tenant_id, name_key)`, including inactive platforms.
- Composite tenant/user references.
- Indexed active catalogue lookup by tenant.
- No application hard-delete capability for referenced platforms.

Use a single deterministic normalization for catalogue writes and comparisons. Preserve the accepted display name.

### 5.2 Proposed platform branch configuration

Add `restaurantDeliveryPlatformBranches`, SQL `restaurant_delivery_platform_branches`.

| Field | Type | Constraint |
|---|---|---|
| `tenantId` | uuid | Required |
| `platformId` | uuid | Required tenant platform |
| `branchId` | uuid | Required tenant branch |
| `enabled` | boolean | Required, default false |
| `commissionBps` | integer | Required, 0–10000 inclusive |
| `revision` | integer | Positive, initial 1 |
| `updatedBy` | uuid | Required tenant user |
| `updatedAt` | timestamptz | Server timestamp |

Primary key `(tenant_id, platform_id, branch_id)`.

Composite references to the platform and branch prevent cross-tenant relationships.

Index `(tenant_id, branch_id, enabled, platform_id)` supports the cashier catalogue.

A disabled branch configuration remains durable. Existing orders retain their accepted terms.

Represent 22.50% as 2250 basis points. Parse decimal percentage text exactly. Reject excess percentage precision instead of rounding it silently.

### 5.3 Accounting configuration

Add nullable `accountingSettings.platformClearingAccountId`.

Use a tenant-scoped composite reference to `chart_of_accounts`.

The mapped account represents gross amounts due from platforms. It must be active, eligible for asset-side posting, non-group and postable under the existing chart rules.

Use one tenant-level clearing mapping in Phase 1. Preserve platform and branch identity on source documents and accounting references for reporting. A separate GL account per platform is unnecessary for the approved reporting model.

Expose the mapping to the owner through the applicable accounting/settings integration.

A missing mapping prevents platform financial completion when automatic posting applies. No automatic account creation or historical backfill is required.

### 5.4 Restaurant order extension

Extend `restaurantOrders`.

| Field | Type | Constraint |
|---|---|---|
| `deliveryPlatformId` | uuid nullable | Existing rows null |
| `platformReference` | varchar(160) nullable | Full trimmed reference, case-sensitive |
| `platformNameSnapshot` | varchar(120) nullable | Accepted display name |
| `platformOrigin` | text nullable | `manual` in Phase 1 |
| `platformCommissionBps` | integer nullable | 0–10000 |
| `platformPolicyRevision` | integer nullable | Positive |
| `platformCurrency` | varchar(3) nullable | Supported tenant currency |
| `platformAcceptedAt` | timestamptz nullable | Server time at first save |

Reuse `createdBy`, `createdAt`, `branchId`, `orderNo`, `updatedAt`, `subtotal`, `discountAmount`, `taxAmount` and `total`.

A platform order is identified by non-null `deliveryPlatformId`.

Required constraints:

1. Platform fields are either collectively absent or collectively valid.
2. A platform order has `order_type = 'delivery'`.
3. Its platform assignment references `(tenant_id, platform_id, branch_id)`.
4. A platform order has no table, restaurant driver, customer association, customer delivery contact or restaurant delivery fee.
5. `tip_amount` and `delivery_fee` are zero.
6. Split and offline creation fields are absent.
7. Identity, capture currency, accepted name and rate cannot be changed or cleared.
8. No confirmed platform order is physically deleted.
9. Direct orders cannot acquire a platform identity through later updates.

Create the permanent partial unique index:

```text
(tenant_id, branch_id, delivery_platform_id, platform_reference)
WHERE delivery_platform_id IS NOT NULL
```

The stored reference is canonical trimmed text with case-sensitive comparison. Preserve leading zeros and punctuation. Validate 1–160 characters with no controls. Do not apply catalogue name normalization to external references.

Create additional scoped lookup indexes for platform/date and reference search.

The proposed 160-character limit is an implementation boundary for Phase 1 manual entry. It must produce an actionable validation refusal without truncation.

### 5.5 Accepted order lines

Reuse `restaurantOrderItems`.

Preserve existing item identity, quantity, unit price, modifiers, preparation instructions and submitted/withdrawn quantities.

The stored accepted unit price already incorporates the selected modifiers under `acceptedLine`. Do not add modifier prices a second time.

Explicit platform price override requires the effective profile's `allowRateChange`.

Restaurant-funded discount uses the established header discount evidence, limits, reasons and allocation module.

Platform-funded amounts, delivery charges and rider tips are excluded inputs. Phase 1 requires no separate promotion or marketplace-charge table.

### 5.6 Sale and entitlement evidence

Extend `sales` with a nullable `deliveryPlatformId` marker and dedicated immutable platform evidence.

Use a proposed one-to-one table `restaurantPlatformFinancials`, SQL `restaurant_platform_financials`, keyed by `(tenant_id, sale_id)`.

| Field | Type | Constraint |
|---|---|---|
| `tenantId` | uuid | Required |
| `branchId` | uuid | Required original order branch |
| `saleId` | uuid | Required document identity |
| `orderId` | uuid | Required restaurant order |
| `platformId` | uuid | Required accepted platform |
| `kind` | text | `collection` or `refund` |
| `originalSaleId` | uuid nullable | Required for refund, absent for collection |
| `currency` | varchar(3) | Supported accepted currency |
| `commissionBps` | integer | Original accepted rate |
| `eligibleBase` | numeric(14,3) | Non-negative merchandise magnitude |
| `restaurantDiscount` | numeric(14,3) | Non-negative accepted discount magnitude |
| `taxAmount` | numeric(14,3) | Non-negative accepted tax magnitude |
| `grossAmount` | numeric(14,3) | Non-negative entitlement magnitude |
| `estimatedCommission` | numeric(14,3) | Original commission or incremental reversal magnitude |
| `confirmedBy` | uuid | Required tenant user |
| `confirmedAt` | timestamptz | Required server time |
| `reason` | text nullable | Required for refund |
| `clearingAccountId` | uuid nullable | Actual posting mapping where applicable |
| `posted` | boolean | Whether automatic source posting occurred |
| `operationKey` | uuid | Original accepted operation identity |

Constraints:

- Composite tenant, branch, sale, order, platform and user references.
- Enforce agreement between the financial row, sale and original restaurant platform identity.
- Unique collection per `(tenant_id, order_id)`, including voided invoices.
- Unique accepted platform financial operation within tenant.
- Refund source must be the same platform's original collection with matching order, currency and branch.
- Amounts must be finite and non-negative at accepted currency precision.
- `estimatedCommission` cannot exceed the original applicable bound.
- Financial evidence is immutable after acceptance.
- Void status is derived from the linked `sales.status` and original void evidence. Do not delete or overwrite the original financial snapshot.

Use the existing `sales.restaurantOrderId`, `restaurantOrderNo`, `restaurantOrderType`, `returnAgainst`, `originalBranchId`, `isReturn`, `status`, `paidAmount` and ordinary financial columns.

Original platform invoices:

- `status = 'completed'`.
- `paidAmount = total`.
- `paymentMethod = NULL`.
- No ordinary `payments` row.
- No `customerId`, credit, tendered cash, change or customer advance.
- No restaurant bill part.
- `deliveryFeeCharged = 0.000`.

Returns follow the ordinary signed return-document conventions. Their platform financial evidence stores positive refund magnitudes and `kind = 'refund'`.

The database already restricts `sales.restaurantReceiptEvidence` to split-related evidence through `sales_check`. Do not repurpose that column for an unsplit platform invoice.

Store platform receipt identity through the immutable order and sale references and accepted invoice lines, or a dedicated platform receipt snapshot if the final renderer requires information not already preserved.

### 5.7 Financial item allocations

Add a proposed table `restaurantPlatformFinancialLines`, SQL `restaurant_platform_financial_lines`.

| Field | Type | Constraint |
|---|---|---|
| `tenantId` | uuid | Required |
| `branchId` | uuid | Required |
| `saleId` | uuid | Required platform financial document |
| `saleItemId` | uuid | Required exact document line |
| `originalSaleItemId` | uuid nullable | Exact sold line for a refund |
| `eligibleBase` | numeric(14,3) | Accepted discounted amount excluding tax |
| `discountShare` | numeric(14,3) | Allocated restaurant discount |
| `taxShare` | numeric(14,3) | Accepted item tax |
| `grossShare` | numeric(14,3) | Accepted gross invoice contribution |
| `restockQuantity` | quantity-compatible numeric | Non-negative disposition quantity |
| `wasteQuantity` | quantity-compatible numeric | Non-negative disposition quantity |

Use existing sale-item quantity precision for the new quantity fields. Validate compatibility with `wasteLog.quantity` before persistence.

Primary key `(tenant_id, sale_item_id)`.

Reference the existing composite sale-item identity. Enforce document ownership through `(tenant_id, sale_id, sale_item_id)`.

Original collection rows have no return disposition. Refund rows require the applicable disposition evidence and correct ancestry through `saleItems.originalSaleItemId`.

The ordinary `sale_items_check` constrains split-only fields. Do not populate split allocation fields on an unsplit platform sale.

This allocation table supplies the immutable merchandise basis required for exact returns, including repeated identical catalogue items with different selling prices, discounts or tax treatment.

### 5.8 Waste evidence

Extend the existing `wasteLog` model with nullable platform correction linkage where necessary.

Proposed fields:

- `sourceSaleId`
- `sourceSaleItemId`
- `sourceOperationKey`
- `branchId` where required to express scoped platform disposition

Require tenant and document ownership agreement for platform-linked records.

Ensure uniqueness per correction operation and affected line. A repeated refund or void must not append duplicate waste records.

Preserve the existing ordinary waste-log flow. The platform financial service writes authorized waste evidence inside its own transaction.

Do not grant general inventory management access to a manager solely to support the approved platform correction workflow.

### 5.9 Activity and confidentiality

Use `logActivityTx` from `src/lib/utils/activity-log.ts` for mandatory accepted actions.

Required activity evidence includes:

- Tenant and branch.
- Acting user and operation time.
- Stable platform identity.
- External reference and original document where relevant.
- Action and resulting state.
- Reason where required.
- Previous and accepted values for configuration.
- Relevant financial document references and correction quantities.

Commercial metadata must be accessible only under the corresponding commercial authority. Apply server-side projection in activity and document-history readers.

Do not place commission details in unrestricted activity descriptions, notification messages or cashier response bodies.

### 5.10 RLS and migration discipline

Create:

- `drizzle/0192_restaurant_delivery_platforms.sql`
- `drizzle/meta/0192_snapshot.json`
- `drizzle/meta/_journal.json` entry

The PM assigns the actual contiguous number in merge order. Assigned and merged: `0192_restaurant_delivery_platforms` (PR `#504`, 2026-12-27); the `0188` labels above were provisional and are corrected here on 2026-12-27 under PM authorization.

Use `drizzle/0180_pos_payment_attempts.sql` as a local example of forced tenant RLS, restrictive branch policy and minimized `app_user` grants.

For every tenant table:

- Required `tenant_id`.
- Explicit tenant filters in application queries.
- `ENABLE ROW LEVEL SECURITY`.
- `FORCE ROW LEVEL SECURITY`.
- Tenant `USING` and `WITH CHECK`.
- Restrictive branch policies on branch-bearing tables.
- Appropriate entity and user composite references.
- No blanket application grant for deletes or immutable evidence updates.
- Explicit grants covered by the test-support expectations.

Migration requirements:

- Preserve historical null values.
- No order or sale reclassification.
- No destructive cleanup.
- No `BEGIN` or `COMMIT` in the migration.
- No non-transactional index construction.
- Journal `when` must advance.
- Include any necessary trigger changes in the numbered migration.
- Verify integration with existing storage tracking, split constraints, payment guards and branch RLS.

Update applicable fixtures and replay support in:

- `src/lib/db/test-support/replay-migrations.ts`
- `src/lib/db/test-support/replay-pglite.ts`
- `src/lib/db/test-support/app-user-grant-expectations.ts`

## 6. Authorization design

### 6.1 Server authority

Create `src/lib/pos/delivery-platform-access.ts`.

Centralize platform capability decisions around:

- Restaurant business eligibility.
- Current authenticated tenant membership.
- Effective role and custom-role base.
- Existing permissions and module access.
- Existing allowed restaurant order types.
- Applicable branch and register scope.
- Current stored source.
- Current submission and invoice state.

Use existing `sessionEffectiveRole`, `orderTypeAccess`, `canTakeOrderType` and `canActOnStoredOrderType` where applicable.

Use `requireFreshPermission` within consequential transaction paths. The existing helper resolves membership, actor, custom-role base, overrides and applicable modules from database state.

Compose multi-permission checks using a consistent authority snapshot where required. Avoid making a privileged decision from independently cached and potentially disagreeing role information.

No new freely grantable platform role is necessary.

### 6.2 Capability matrix

| Action | Eligible effective role | Additional authority |
|---|---|---|
| Configure catalogue, branches and rates | Owner | Genuine owner identity and existing settings authority |
| Configure platform clearing mapping | Owner | Applicable accounting settings authority |
| Select platform and create order | Owner, manager, cashier | `takeRestaurantOrders`, allowed delivery type |
| Edit, park, resume and send | Owner, manager, cashier | Current order-taking authority and stored delivery eligibility |
| Override selling price | Eligible order taker | Effective POS profile `allowRateChange` |
| Apply restaurant discount | Eligible order taker | Existing profile discount controls, limit and required reason |
| Confirm collection | Owner, manager, cashier | `takeRestaurantOrders`, delivery eligibility, `createSales` |
| Prepare or serve | Authorized kitchen operator | `manageRestaurantOrders` and existing kitchen scope |
| Cancel before first send | Eligible order taker | Current order-taking authority |
| Cancel after first send | Eligible order taker with management authority | `manageRestaurantOrders`, accepted reason |
| Record confirmed platform refund | Owner, manager | `processReturns` |
| Void erroneous platform invoice | Owner, manager | `voidSales`, confirmed error and reason |
| Read commercial reporting | Owner, manager | `viewReports`, permitted branches |
| Print guest receipt | Authorized invoice operator | Existing saved-sale read/print controls |
| Print kitchen output | Authorized kitchen or cashier device | Existing kitchen output policy and scoped authority |

A waiter remains subject to `ORDER_TYPE_NOT_ALLOWED` for platform delivery actions.

A chef may prepare platform work but gains no platform order-taking, commercial reporting or financial correction capability from kitchen permissions.

A custom role is assessed using its resolved base role and effective grants. The base role does not override a denial. A generic permission override cannot expand the owner-approved eligibility boundary.

### 6.3 Effective permissions API

Extend `src/app/api/role-permissions/effective/route.ts`.

Preserve:

- `permissions`
- `allowedOrderTypes`
- `canDispatchDelivery`

Add a server-computed `deliveryPlatformAccess` object.

```text
{
  configure: boolean,
  takeOrders: boolean,
  settle: boolean,
  prepare: boolean,
  cancelSubmitted: boolean,
  refund: boolean,
  void: boolean,
  viewCommercialReports: boolean
}
```

This object expresses action eligibility before resource-specific checks. It contains no rates, platform catalogue records or branch commercial data.

Calculate capabilities using the same shared server eligibility logic as route admission.

Preserve existing `503` behavior while permission overrides are unavailable.

### 6.4 Client fail-closed behavior

Extend:

- `src/hooks/useEffectivePermissions.ts`
- `src/hooks/usePermission.ts`

Add `useDeliveryPlatformAccess()` and action-specific helpers as needed.

Requirements:

1. Return false for all platform capabilities during loading.
2. Return false when no current identity exists.
3. Return false when the permission map or platform capability object is absent.
4. Return false when stale or when the relevant refresh failed.
5. Ignore late responses for a previous tenant or user.
6. Gate initial catalogue, settings and report reads as well as action buttons.
7. Clear restricted displayed data and invalidate scoped caches when authority is lost.
8. Intersect entry and settlement with `allowedOrderTypes` and resolved effective grants.
9. Preserve the existing permitted recovery refresh cadence.

The existing `usePermission()` can fall back to system defaults. It must not open a platform-specific control or protected read.

Use `useResolvedPermission()` and `usePermissionsPending()` appropriately, together with the server-computed platform capability object.

Every route remains independently authoritative.

## 7. API contracts

All writes require tenant authentication and current position in scope. Platform order and financial mutations require a UUID `Idempotency-Key`.

All monetary request evidence uses exact decimal strings. Reject unknown platform-specific write fields and conflicting source representations.

Use existing hierarchy response mappings, structured platform refusal codes and transactional `AbortWrite` behavior.

### 7.1 Owner settings

Proposed routes:

| Route | Purpose |
|---|---|
| `GET /api/restaurant/delivery-platforms` | Owner catalogue and branch configuration |
| `POST /api/restaurant/delivery-platforms` | Create platform and permitted branch assignments |
| `PUT /api/restaurant/delivery-platforms/[id]` | Rename, deactivate or update configuration |
| `GET /api/restaurant/delivery-platforms/available` | Eligible cashier catalogue for a resolved branch |

Example owner create:

```json
{
  "name": "Talabat",
  "active": true,
  "branches": [
    {
      "branchId": "<branch-a>",
      "enabled": true,
      "commissionPercent": "20.00"
    },
    {
      "branchId": "<branch-b>",
      "enabled": true,
      "commissionPercent": "22.50"
    }
  ]
}
```

Update requires `expectedRevision` and the applicable branch revisions.

Reject duplicate branch rows, unknown branches and unauthorized assignments. Apply configuration changes and mandatory audit in one transaction.

Do not treat omitted branch rows as implicit deletions.

Available catalogue responses contain eligible platform IDs and display names only. Resolve branch from the authoritative existing trading context.

Extend `src/app/api/accounting/settings/route.ts` for the platform clearing mapping with owner-only update authority for that field.

### 7.2 Order creation and discovery

Extend `src/app/api/restaurant-orders/route.ts`.

Platform create input adds:

```json
{
  "orderType": "delivery",
  "platform": {
    "platformId": "<platform-id>",
    "externalReference": "TB-008451"
  }
}
```

Use existing restaurant item inputs and accepted bill validations.

The server:

1. Resolves the actual trading branch.
2. Verifies platform order-taking authority.
3. Rejects offline-bound execution.
4. Validates the full reference.
5. Loads and locks the current platform and branch policy.
6. Rejects inactive or unauthorized configuration.
7. Checks the canonical business identity.
8. Persists the manual origin, accepted display name, rate and revision.
9. Allocates the internal restaurant order number through the existing counter.
10. Persists accepted lines, bill values and successful activity within the existing transaction.

The client cannot supply origin, accepted commission, saved name, estimated commission or GL mapping.

The permanent unique index is the final duplicate arbiter. Handle the specific uniqueness conflict without committing a partial order.

For a duplicate return:

```json
{
  "code": "PLATFORM_ORDER_DUPLICATE",
  "existingOrderId": "<authorized-order-id>"
}
```

Only supply `existingOrderId` after checking current tenant, branch and order-read authority. A foreign or inaccessible lookup returns the established safe refusal.

Extend the existing GET search with scoped `platformId` and `platformReference`, preserving existing pagination and status filters.

### 7.3 Order mutation and recovery

Extend:

- `src/app/api/restaurant-orders/[id]/route.ts`
- `src/app/api/restaurant-orders/[id]/items/route.ts`
- `src/app/api/restaurant-orders/[id]/items/[itemId]/route.ts`
- `src/app/api/restaurant-orders/[id]/resume/route.ts`
- `src/app/api/restaurant-orders/[id]/send/route.ts`
- `src/app/api/restaurant-orders/[id]/split/route.ts`

Validate stored source after acquiring the existing bill lock.

For platform orders:

- Protect identity from header updates and physical deletion.
- Reject restaurant dispatch fields and transitions.
- Reject delivery fees, restaurant tips and service-charge operations.
- Preserve accepted pricing and modifier behavior.
- Reject split preview, creation, revision and split settlement.
- Prevent generic linked-sale completion from bypassing platform confirmation.
- Preserve `expectedUpdatedAt` comparison and `nextBillVersion`.
- Preserve unresolved offline or protected-payment safeguards.
- Permit eligible work against subsequently disabled platforms.
- Prevent cancellation after invoice issuance.

The first accepted save fixes the commercial rate. Subsequent item changes recompute the eligible base with that saved rate.

### 7.4 Platform collection

Extend `POST /api/sales` with an explicit discriminated platform collection input validated in `src/lib/validation/schemas/sales.ts`.

Example platform-specific fragment:

```json
{
  "restaurantOrderId": "<order-id>",
  "expectedUpdatedAt": "<confirmed-version>",
  "platformCollection": {
    "confirmed": true
  },
  "subtotal": "10.000",
  "discount": "0.000",
  "tax": "0.500",
  "total": "10.500"
}
```

Retain required existing restaurant line and settlement evidence.

Do not accept:

- Ordinary `paymentMethod` or `payments`.
- Cash tendered or change.
- Credit, gift cards or loyalty.
- Payment attempts or provider references.
- Split evidence.
- Alternative customer or order source.
- Unsupported restaurant fees or tips.
- A client-selected platform rate or commission.

The Orders completion path must invoke the same internal routine using the caller's tenant transaction. A platform order cannot enter the existing omitted-tender cash default.

Keep the external interface available through both established workflows.

Suggested internal service:

`src/lib/sales/delivery-platform-settlement.ts`

Contract:

```text
settlePlatformOrder(tx, actor, scopedOrder, confirmedEvidence, operation)
```

The transaction owns confirmation, accepted bill verification, invoice allocation, stock, outstanding kitchen work, entitlement evidence, accounting and audit.

### 7.5 Refund

Extend the existing `POST /api/sales` return branch with explicit platform confirmation.

```json
{
  "isReturn": true,
  "returnAgainst": "<original-sale-id>",
  "platformRefund": {
    "confirmed": true,
    "reason": "Refund confirmed on platform"
  },
  "cartItems": [
    {
      "originalSaleItemId": "<sold-line-id>",
      "quantity": "1",
      "disposition": "waste"
    }
  ],
  "refundAmount": "4.000"
}
```

The example describes the platform-specific shape. Preserve unrelated required existing item evidence.

Requirements:

- Resolve original invoice and platform source before choosing a refund method.
- Reject ordinary `refundMethod` and `refundTenders`.
- Require original commercial evidence and current `processReturns` authority.
- Compare client refund amount to the exact server calculation.
- Require reason and explicit external confirmation.
- Match quantities by original sale line ID.
- Support valid mixed disposition across affected portions.
- Refuse repeated, exhausted or conflicting returns.
- Commit the return, inventory disposition, waste, financial evidence, GL and audit atomically.

Suggested internal service:

`src/lib/sales/delivery-platform-return.ts`.

### 7.6 Void

Extend `PUT /api/sales/[id]`.

A platform void requires:

- Effective `voidSales`.
- Eligible owner or manager.
- Explicit confirmation that the recorded invoice was erroneous.
- Required reason.
- Applicable inventory disposition.
- Idempotency key.

Retain the existing checks for active returns, repeated voids and protected financial evidence.

Use the original invoice and posting evidence. Prevent the generic restaurant reopen branch from clearing its platform sale link.

### 7.7 Other payment entry points

Guard the stored platform identity in:

- `src/app/api/sales/[id]/payments/route.ts`
- `src/app/api/sales/[id]/payment-link/route.ts`
- `src/app/api/sales/[id]/payment-link/check/route.ts`
- `src/app/api/pos/payment-attempts/route.ts`
- Relevant `src/app/api/payments/` consumers
- Relevant accounting payment-entry allocation paths

Where the target is a platform invoice, refuse ordinary customer collection. Existing unrelated payment-provider verification and historical evidence remain intact.

### 7.8 Commercial report

Proposed:

`GET /api/reports/restaurant-delivery-platforms`

Query fields:

| Field | Meaning |
|---|---|
| `from`, `to` | Tenant-local inclusive business dates |
| `branchId` | Optional authorized branch |
| `platformId` | Optional stable platform ID |
| `state` | Optional operational or financial state |
| `detail` | Summary or contributing documents |
| `cursor`, `limit` | Existing pagination pattern |
| `format` | Existing supported report response/export representation |

Use server-derived authorized branches and currency.

Return:

- Applied filters and currency.
- Operational order counts.
- Effective invoice and void counts.
- Gross invoiced amounts.
- Restaurant-funded discount amounts.
- Restaurant tax and refund tax.
- Platform refunds.
- Net invoiced sales.
- Original estimated commission.
- Commission reversals.
- Net estimated commission.
- Estimated net proceeds.
- Authorized drill-down references.

Use the same query builder for screen and export. Avoid exposing financial inputs through general order lists or kitchen responses.

## 8. Transaction design and lock order

### 8.1 Global ordering

The authoritative reference is `docs/pospay/LOCK_ORDER.md`.

The implementation must preserve every applicable existing slot.

| Slot | Resource |
|---|---|
| 1 | Applicable `pos_opening_entries` row |
| 2 | Existing branch-bills advisory locks, sorted by branch ID |
| 2b | Direct restaurant delivery policy where station 020 applies |
| Proposed platform configuration position | Platform catalogue and branch-policy rows before the restaurant order and document counter |
| 3 | Existing booking, waitlist and deposit locks where applicable |
| 4 | `restaurant_orders`, `sales_orders` |
| 5 | `work_orders` where applicable |
| 6 | `sales`, including original invoice for refund or void |
| 7 | `users` where row locks are required |
| 8 | `customers` where applicable |
| 9 | `gift_cards` where applicable |
| 10 | `nextCounterNumber` document counter |
| 11 | `items`, then `warehouse_stock`, ordered consistently |
| 12 | `tenant_usage` through storage-tracked writes |
| 13 | Fiscal-year and GL account locks, followed by ledger writes |

The proposed platform policy position is an extension to document during implementation. It is not an existing numbered slot in the inspected lock-order file.

Platform and direct delivery policy decisions are mutually exclusive for a given saved order. Reserve a position after applicable branch policy locking and before restaurant order locking. Coordinate the exact label with the merged global lock document.

### 8.2 Platform catalogue publication

Lock the platform parent before child assignments.

For a multi-branch update, lock children in sorted `(platform_id, branch_id)` order.

When enabling a previously absent assignment, the locked platform parent serializes the missing-row decision. Validate the tenant branch within the established branch reference rules.

Settings publication:

1. Verify owner authority.
2. Lock the relevant platform row.
3. Lock existing affected branch configurations in stable order.
4. Validate expected revisions.
5. Write the configuration and required audit.
6. Commit.

A settings writer never locks restaurant orders, invoices, inventory or GL rows.

### 8.3 First order creation

1. Resolve applicable shift and branch context.
2. Acquire required existing early locks.
3. Lock platform configuration before document numbering.
4. Validate enabled state and current branch terms.
5. Resolve duplicate identity.
6. Allocate `RO`.
7. Insert the order and accepted lines.
8. Persist audit and idempotent result.
9. Publish after commit only.

A duplicate race must not use a check-then-insert sequence as its only protection.

Use the permanent unique index with a conflict-safe database strategy. A losing insert returns the authorized winning row only after the applicable transaction outcome is visible.

### 8.4 Existing order mutation

Existing saved platform orders use their captured rate and identity. They do not acquire a current configuration lock after holding `restaurant_orders`.

Use the existing `lockBill` and `kitchenProjection` discipline.

The cancellation eligibility check reads durable submission evidence under the same transaction as withdrawal and cancellation.

### 8.5 Settlement

1. Recheck current actor and applicable shift/register context.
2. Acquire required branch-bills locks in established order.
3. Lock the restaurant order.
4. Validate stored platform identity, unpaid state, version and protected attempts.
5. Obtain necessary actor and existing reference locks in global order.
6. Validate accepted merchandise, tax and confirmation.
7. Allocate invoice number `INV`.
8. Acquire the complete applicable item and warehouse stock lock set in deterministic order.
9. Perform storage-tracked order, sale, line, kitchen and platform financial writes.
10. Acquire the existing fiscal-year and GL account lock set.
11. Post the balanced gross platform transaction when enabled.
12. Commit required activity and idempotency result using the established tracked-write discipline.
13. Flush deferred effects after commit.

Review every insert's implicit foreign-key and storage-trigger locks. Reserve or stage any storage-tracked audit writes within slot 12 before account locks.

An existing path that performs untracked inserts earlier must be evaluated against the actual migration trigger set before reuse.

### 8.6 Return and void

Use a scoped nonlocking pre-read solely to discover the original invoice, linked order and necessary early resources.

Revalidate all discovered relationships under locks.

1. Applicable shift and sorted branch-bills resources.
2. Linked original restaurant order.
3. Applicable existing work-order references, if any are legally reachable.
4. Original sale.
5. Original platform financial and prior return evidence under the serialized invoice boundary.
6. Applicable actor references.
7. `RTN` counter for returns only.
8. Sorted item and warehouse stock rows.
9. Sale, return, disposition, waste and audit writes.
10. Original posting references, fiscal years and sorted GL account locks.
11. Financial reversal and commit.

A platform order has no normal customer or gift-card collection. Do not add unnecessary customer or gift-card locks.

The original invoice lock serializes return-vs-return and refund-vs-void decisions. A caller must never lock the invoice and then discover it needs the restaurant order lock.

Maintain the existing `lockVoidStockRows` rules in `src/app/api/sales/[id]/route.ts`.

### 8.7 Idempotency and replay

Reuse `runIdempotentWrite` in `src/lib/idempotency/server.ts`.

Each accepted command binds:

- Tenant.
- Operation scope.
- Idempotency key.
- Effective original actor and membership.
- Route resources.
- Branch.
- Canonical request hash.
- Successful result identity.

Use platform-specific operation scopes for configuration, creation, mutation, confirmation, refund and void where the existing scope would conflate distinct commands.

Preserve the current `422` result for a changed request using the same key.

Reauthorize stored results against current membership, capability and branch scope. Apply commercial projection restrictions even on a replay.

Coordinate idempotency reservation with the existing transaction helper. Verify the implicit locks taken by the reservation table and prevent inversion with the business lock chain.

A replay of an original success must be resolved before evaluating generic already-settled or duplicate business refusals.

No retry may use an automatically generated replacement key for an unresolved submission.

## 9. Exact money and accounting

### 9.1 Calculation module

Proposed `src/lib/pos/delivery-platform-money.ts`.

Provide pure exact functions for:

- Percentage text to basis points.
- Eligible merchandise basis.
- Original commission estimate.
- Cumulative commission reversal.
- Incremental reversal.
- Remaining entitlement and proceeds.
- Financial evidence comparison.

Use the existing money library and bigint minor units.

For non-negative integers:

```text
roundHalfUp(numerator, denominator)
  = floor((2 × numerator + denominator) / (2 × denominator))
```

Reject invalid denominator except the explicitly defined zero-basis case.

Commission:

```text
commissionMinor =
  roundHalfUp(eligibleMinor × commissionBps, 10000)
```

For returns:

```text
targetReversedMinor =
  eligibleReturnedMinor == originalEligibleMinor
    ? originalCommissionMinor
    : roundHalfUp(
        originalCommissionMinor × eligibleReturnedMinor,
        originalEligibleMinor
      )

incrementalReversalMinor =
  targetReversedMinor − previouslyReversedMinor
```

For a zero original eligible basis, original commission and reversal remain zero.

Do not calculate each partial commission reversal independently from its own percentage.

### 9.2 Merchandise and tax basis

Use `priceBill` allocations and `recalculateDocumentTax` results.

Persist each line's:

- Accepted quantity and selling amount.
- Restaurant-funded discount share.
- Tax-inclusive and exclusive evidence as calculated by existing tax logic.
- Merchandise contribution excluding tax.
- Gross invoice contribution.
- Original sale item association.

A valid eligible basis can be derived from each accepted gross contribution less the tax attributable to that contribution.

Verify the sum against the accepted invoice less restaurant tax when no other eligible charge is present.

The saved commission rate is fixed at initial order acceptance. The eligible merchandise basis changes when authorized unpaid items change.

After invoice issuance, use frozen invoice evidence exclusively.

### 9.3 Collection posting

Extend `src/lib/accounting/auto-post.ts`.

Introduce an explicit transaction posting input for platform collection.

Do not send a fabricated generic tender name into an existing resolver that may choose a cash or bank fallback.

For a KWD 10.500 order:

| Entry | Debit | Credit |
|---|---:|---:|
| Platform clearing | 10.500 | 0.000 |
| Restaurant merchandise revenue | 0.000 | 10.000 |
| Restaurant tax | 0.000 | 0.500 |

Preserve applicable ordinary COGS and inventory entries.

For a KWD 2.000 estimate, GL commission expense remains KWD 0.000.

No customer receivable, restaurant delivery revenue, cash, bank or gift-card entry arises.

### 9.4 Return posting

For a KWD 4.200 return consisting of KWD 4.000 merchandise and KWD 0.200 tax:

| Entry | Debit | Credit |
|---|---:|---:|
| Applicable restaurant sales return/revenue reversal | 4.000 | 0.000 |
| Restaurant tax reversal | 0.200 | 0.000 |
| Platform clearing | 0.000 | 4.200 |

Preserve the original applicable tax component and account evidence.

Original clearing account changes must not redirect an existing posted claim to an unrelated account.

Ordinary inventory valuation and COGS reversal must reflect the actual disposition and existing waste accounting rules.

### 9.5 Posting configuration changes

Persist source posting status and actual clearing mapping.

- Use the active automatic-posting setting for new invoice creation.
- A void reverses actual original postings once through the existing reversal infrastructure.
- A return uses original financial evidence and existing linked-return posting rules.
- Do not create a reversal of a nonexistent original voucher.
- Do not silently reroute an existing posted claim after configuration changes.
- Surface mismatched historical posting status for accounting review through the applicable existing exception mechanism.

Test both auto-posting states and transitions between source creation and financial correction. The owner-approved gross entitlement and zero estimated-expense policy remains invariant.

### 9.6 Inventory and waste

Use the existing stock and valuation routines in `src/lib/sales/sale-finalisation.ts` and the corresponding void stock path.

Partition eligible correction quantities by actual disposition.

For restock:

- Restore only the eligible quantity.
- Use the original warehouse, valuation and existing item/recipe handling.
- Apply the appropriate stock and COGS reversal once.

For waste:

- Preserve the fact that the original sold quantity was consumed.
- Prevent the ordinary return restock from increasing available inventory.
- Create linked `wasteLog` evidence atomically.
- Avoid a second deduction for quantities already consumed by the original sale.
- Preserve existing accounting rules for consumed cost and waste classification.

For an unpaid cancellation, existing stock deduction rules remain unchanged. Any separately recorded prepared-food waste must reflect actual prior consumption and must not manufacture a sale or financial refund.

## 10. Kitchen and print integration

### 10.1 Kitchen operations

Extend `src/lib/pos/restaurant-kitchen.ts`.

Reuse:

- `projectOrders`
- `kitchenProjection`
- `submitHeld`
- `withdraw`
- `validateReason`
- `ticketState`
- `settleKitchen`
- `prepareLine`
- `prepareTicket`

Keep internal batch and line IDs for state transitions, correction targeting, duplicate protection and retractions.

Introduce a platform-specific public kitchen projection.

Allowed business content:

- Accepted platform name.
- External reference.
- Submitted item names.
- Applicable item quantities.
- Selected item modifiers.

Preserve the opaque identifiers and operational state needed by the KDS without rendering private business fields.

Exclude internal order number, server/customer identity, address, telephone, monetary amounts, commission, payment evidence and unrestricted notes.

Apply the projection before serialization in:

- `src/app/api/kitchen-orders/route.ts`
- `src/app/api/kitchen-orders/[id]/route.ts`
- `src/app/api/kitchen-orders/[id]/items/[itemId]/route.ts`
- `src/app/api/kitchen-orders/[id]/print/route.ts`
- `src/app/api/kitchen-orders/retractions/route.ts`
- `src/app/api/kitchen-orders/retractions/[id]/acknowledge/route.ts`

Preserve existing live updates, recovery, departure, retraction and batch reconciliation behavior.

### 10.2 Kitchen printing

Extend:

- `src/lib/print/documents.ts`
- `src/lib/print/types.ts`
- `src/lib/print/output-mode.ts`
- `src/hooks/useKitchenTicket.ts`
- `src/hooks/useKitchenAutoPrint.ts`
- `src/components/restaurant/KitchenPrintActions.tsx`
- `src/components/restaurant/Retractions.tsx`

Keep all four existing branch output modes.

Use saved platform name and reference for original, COPY and VOID output. Preserve item correction quantities while excluding free-text reasons from the public kitchen document.

Do not change ordinary kitchen documents.

### 10.3 Guest receipts

Extend:

- `src/lib/print/saved-receipt.ts`
- `src/lib/print/template-renderer.ts`
- `src/components/print/templates/ReceiptTemplate.tsx`
- `src/components/restaurant/OrderReceipt.tsx`

Use explicit platform receipt evidence before the existing empty-tender or limited-information fallback.

A guest receipt shows the saved restaurant invoice and payment through the named platform, even though no ordinary `payments` row exists.

Suppress all payment QR generation, payment requests, links, addresses, customer delivery fields and commission details for this source.

Preserve applicable invoice and tax formatting, explicit printing and COPY behavior at both widths.

## 11. Offline queue and interrupted online commands

### 11.1 Client boundary

Extend:

- `src/lib/pos/restaurant-queue.ts`
- `src/lib/pos/restaurant-open-orders.ts`
- `src/lib/pos/checkout-intent.ts`
- `src/lib/pos/offline/local.ts`
- `src/lib/pos/offline/queue.ts`
- `src/lib/pos/offline/orders.ts`
- `src/lib/pos/offline/snapshot.ts`
- `src/components/pos/OfflineBills.tsx`
- `src/components/restaurant/OfflineDelivery.tsx`

Treat platform source as explicit information in the confirmed bill model.

Before generating any offline trading command:

1. Check source identity.
2. Reject platform creation or mutation.
3. Reject a saved platform order even when its fee is zero.
4. Prevent conversion to an ordinary offline delivery draft.
5. Avoid provisional financial and kitchen documents.
6. Show the translated online-required message.
7. Preserve ordinary offline trading eligibility.

No new offline operation type is required.

### 11.2 Server boundary

Guard stored platform source and supplied evidence in:

- `src/lib/validation/schemas/offline-pos.ts`
- `src/lib/pos/offline/intake.ts`
- `src/lib/pos/offline/orders.ts`
- `src/lib/pos/offline/replay.ts`
- `src/lib/pos/offline/settlement.ts`
- `src/lib/pos/offline/review.ts`
- `src/lib/pos/offline/late.ts`
- `src/app/api/pos/offline/actions/route.ts`
- `src/app/api/pos/offline/sync/route.ts`

Cover:

- Fresh prepared commands.
- Existing `restaurantOrderId`.
- Parent-resolved orders.
- Cash and credit operations.
- Terminal verification.
- Late sale and reviewed execution.
- Corrections and preparation resolution.
- Attempts to omit the source from the submitted body.

Check the stored order under the existing authoritative lock.

Return `409 PLATFORM_ONLINE_REQUIRED` where platform execution is attempted.

Preserve ordinary offline sequence, acknowledgement, protected cash, review and disposition responsibilities. A refused stale command must not leave a register unable to process unrelated legitimate work.

### 11.3 Interrupted online command protocol

Before sending:

- Generate the immutable operation key.
- Capture endpoint, method, request, actor, tenant, branch and target identity.
- Persist through the existing online intent mechanism.
- Refuse to start a consequential command if its required recovery identity cannot be persisted.

During interruption:

- Mark the attempt as unknown.
- Preserve the same request and key.
- Block competing actions for the affected order or correction.
- Do not transfer the request into the ordinary offline trading queue.

On reconnect:

1. Reestablish current session, scope and effective authority.
2. Resolve any protected financial state.
3. Retry the exact original operation using its original key.
4. Use the stored idempotent success when available.
5. On a business conflict, fetch the current scoped resource and show the actual accepted outcome.
6. Clear the intent only after a confirmed success or definitive refusal.
7. Preserve uncertainty after a timeout or server-unavailability response.

Include create commands whose order ID was unknown when sent. Scope those by tenant, actor and the immutable creation intent.

Extend the current 24-hour checkout intent expiry behavior for unresolved platform financial commands. An expired local envelope cannot silently authorize a second financial operation. Use the permanent business identity and persisted invoice history for subsequent authorized recovery.

Do not release another actor's saved response.

## 12. Reporting integration

Proposed `src/lib/reports/restaurant-delivery-platforms.ts`.

### 12.1 Query structure

Construct separate scoped datasets for:

1. Operational orders.
2. Effective original invoices.
3. Effective linked returns.
4. Void events.

Aggregate each dataset independently at its natural document grain before combining totals.

Avoid joining multiple returns, merchandise lines and kitchen batches directly to original sale totals.

Use:

- Stable platform ID for aggregation.
- Accepted names for historical details.
- Tenant-local date boundaries converted to the storage convention.
- Explicit tenant and branch predicates.
- Exact numeric result strings.
- Original financial and line evidence.
- Deterministic ordering and pagination.

Operational filters select applicable order cohorts. Financial measures use their own document dates restricted to the qualifying platform, scope and requested state semantics.

Return-only periods may contain negative net sales and commission adjustments.

### 12.2 Ordinary reporting compatibility

Review and update:

- `src/lib/reports/sales.ts`
- `src/app/api/reports/daily-sales/route.ts`
- `src/app/api/reports/sales-summary/route.ts`
- `src/app/api/reports/payment-collection/route.ts`
- `src/app/api/reports/tax-report/route.ts`
- `src/app/api/pos-daily-summary/route.ts`
- `src/app/api/sales/route.ts`
- `src/app/api/sales/[id]/route.ts`
- `src/lib/pos/shift-drawer-cash.ts`
- `src/lib/utils/pos-calculations.ts`
- `src/app/api/pos-opening-entries/[id]/close/route.ts`

Distinguish:

- Restaurant sales and returns.
- Ordinary money collected.
- Gross platform claims and reductions.
- Physical drawer activity.

Platform sale and return evidence supplements method-oriented reporting without creating synthetic cash, bank or credit payments.

Keep platform totals separate from registers' physically counted reconciliation methods.

### 12.3 Commercial visibility

Restrict rates, commission amounts, estimated proceeds and their historical adjustments to the commercial report endpoint and corresponding authorized exports.

Owner configuration is separately allowed to read and edit configured rates.

Do not expose commercial terms through:

- Cashier platform options.
- Running bills.
- Generic sales records.
- KDS.
- Kitchen documents.
- Guest receipts.
- Realtime events.
- Generic activity text.
- Unrestricted report exports.
- Cached replay responses.

## 13. User interface integration

### 13.1 Settings

Existing hosts:

- `src/app/c/[slug]/settings/page.tsx`
- `src/app/c/[slug]/accounting/settings/page.tsx`

Proposed components:

- `src/components/restaurant/DeliveryPlatformSettings.tsx`
- `src/components/restaurant/DeliveryPlatformBranchTable.tsx`

Provide catalogue creation, name and availability editing, per-branch rate entry, revision conflict handling and gross clearing account selection.

Display the percentage as a percentage. Preserve exact basis-point conversion.

### 13.2 POS and Orders

Existing hosts:

- `src/app/c/[slug]/pos/page.tsx`
- `src/app/c/[slug]/restaurant/orders/page.tsx`
- `src/components/pos/DeliveryOrderFields.tsx`
- `src/components/pos/CartPanel.tsx`
- `src/components/pos/OpenOrdersDialog.tsx`
- `src/components/pos/RunningBillsModal.tsx`
- `src/components/restaurant/OrderDetailDrawer.tsx`

Proposed:

- `src/components/restaurant/DeliveryPlatformEntry.tsx`
- `src/components/restaurant/DeliveryPlatformIdentity.tsx`
- `src/components/restaurant/DeliveryPlatformRecovery.tsx`

The cashier can:

- Choose direct delivery or an enabled platform.
- Enter a full reference.
- Read a clear prompt about the complete platform number.
- Select the actual restaurant item and modifiers.
- Enter an authorized selling price.
- Apply only the restaurant-funded discount.
- Save, park, resume, correct and send.
- Open the existing order immediately after an authorized duplicate.
- See the restaurant invoice amount and explicit collection responsibility.

Remove direct delivery address, driver, restaurant fee and customer-required fields from the platform-specific entry variant.

### 13.3 Collection and financial correction

Existing hosts:

- `src/components/pos/POSPaymentModal.tsx`
- `src/components/restaurant/OrderSettleDialog.tsx`
- `src/components/pos/ReturnLookupModal.tsx`
- `src/app/c/[slug]/sales/page.tsx`

Proposed:

- `src/components/restaurant/PlatformCollectionConfirmation.tsx`
- `src/components/restaurant/PlatformRefundDialog.tsx`
- `src/components/restaurant/PlatformVoidConfirmation.tsx`
- `src/components/restaurant/PlatformDispositionFields.tsx`

Show a single platform collection confirmation with the saved restaurant total.

Do not render ordinary collection methods, payment-provider controls, split, loyalty, guest payment QR or customer-credit fields.

Refund and void surfaces require the current financial authority, original invoice and applicable confirmations and dispositions.

### 13.4 Kitchen and fulfilment

Existing hosts:

- `src/app/c/[slug]/restaurant/kitchen/page.tsx`
- `src/app/c/[slug]/restaurant/deliveries/page.tsx`
- `src/components/restaurant/DeliveryStatusTracker.tsx`

Render the narrow platform kitchen projection and retain operational preparation actions.

Filter platform work from restaurant driver dispatch. A platform order displayed elsewhere remains clearly identified as platform fulfilled.

### 13.5 Reports

Proposed screen:

`src/app/c/[slug]/accounting/reports/restaurant-delivery-platforms/page.tsx`

Integrate discovery through:

- `src/app/c/[slug]/reports/page.tsx`
- `src/lib/navigation/module-sidebar.ts`

Provide:

- Date and scoped branch filters.
- Platform and status filters.
- Operational counts.
- Gross, refund and net values.
- Commission estimates and reversals.
- Estimated proceeds.
- Document drill-down.
- Matching report export.
- Explicit estimate explanation.
- Loading, unavailable, denied, empty and retry states.

### 13.6 Localization and component requirements

Update applicable namespaces:

- `messages/ar/restaurant.json`
- `messages/en/restaurant.json`
- `messages/ar/pos.json`
- `messages/en/pos.json`
- `messages/ar/posCheckout.json`
- `messages/en/posCheckout.json`
- `messages/ar/sales.json`
- `messages/en/sales.json`
- `messages/ar/reports.json`
- `messages/en/reports.json`
- `messages/ar/settings.json`
- `messages/en/settings.json`

Use the existing common namespace for genuinely shared feedback.

Before coding UI, follow `.agents/skills/ui-sdk/SKILL.md` and read `node_modules/@ui-sdk/react/docs/llms.txt`.

For new components inspect the relevant `core.md` sections and `rendering.md`. Use ui-sdk components where available. Preserve the props and exports of touched migrated components.

Read the applicable Next.js guides under `node_modules/next/dist/docs/` before implementation.

Check all changed screens in Arabic RTL and English LTR at 390, 820, 1024 and 1440 px.

Use bidirectional isolation for identifiers while preserving actual stored reference text. Use Latin digits for amounts and dates, Gregorian dates and tenant time settings.

## 14. Test strategy

### 14.1 Pure Jest

Proposed suites:

- `src/lib/pos/__tests__/delivery-platform-money.test.ts`
- `src/lib/pos/__tests__/delivery-platform-access.test.ts`
- `src/lib/validation/schemas/__tests__/delivery-platforms.test.ts`
- `src/lib/print/__tests__/delivery-platform-documents.test.ts`
- `src/lib/pos/__tests__/delivery-platform-recovery.test.ts`

Cover:

- Name and reference normalization.
- Exact rate parsing.
- Currency precision.
- Mixed and inclusive tax.
- Discount and commission basis.
- Cumulative return rounding.
- Authorization decisions.
- Refusal parsing and localization.
- Kitchen and receipt projection.
- Online recovery and offline exclusion.

### 14.2 Two-tenant PGlite

Extend existing fixture support:

- `src/lib/db/test-support/restaurant-fixture.ts`
- `src/lib/db/test-support/offline-fixture.ts`
- `src/lib/db/test-support/kitchen-settlement.ts`
- `src/lib/db/test-support/kitchen-voids.ts`
- `src/lib/db/test-support/shift-checkout.ts`

Proposed shared fixture:

`src/lib/db/test-support/delivery-platform-fixture.ts`

Include two tenants, two branches in each, owner, manager, cashier, chef, waiter, custom roles, scoped report user, profile restrictions, multiple platforms, stock, tax templates, accounting mappings, historical direct deliveries and prepared offline commands.

Persistence coverage must exercise actual schema, RLS, grants, foreign keys, constraints, transaction rollback and resulting rows using PGlite.

No database-behavior mock is acceptable for persistence assertions.

### 14.3 Real concurrency

Only races that cannot be demonstrated by PGlite qualify for `*.pg.test.ts`.

Proposed:

`src/lib/pos/__tests__/delivery-platform-concurrency.pg.test.ts`

Follow the existing patterns in:

- `src/lib/pos/__tests__/order-to-kitchen-concurrency.pg.test.ts`
- `src/lib/pos/__tests__/restaurant-bill-split-concurrency.pg.test.ts`
- `src/lib/pos/__tests__/shift-cash-concurrency.pg.test.ts`

Required races:

- Duplicate creation using different keys.
- Same-key creation replay.
- Platform disabling against creation.
- Rate change against initial acceptance.
- First send against cashier cancellation.
- Send against settlement.
- Concurrent completion from POS and Orders.
- Return against return.
- Return against void.
- Shift close against settlement where applicable.
- Stock contention across ordinary and platform sales.

Use only an authorized local throwaway PostgreSQL instance. Never use shared or production databases.

### 14.4 Fault injection

Inject failure before commit at:

- Order acceptance.
- Kitchen insertion.
- Sale creation.
- Invoice line writing.
- Stock application.
- Platform entitlement writing.
- Waste recording.
- GL validation or insertion.
- Mandatory audit.
- Idempotency completion.

Verify zero unintended committed effects.

Separately simulate response loss after a successful commit and assert exact recovery.

### 14.5 UI and document tests

Use Testing Library for:

- Capability loading, stale results and revocation.
- Platform availability.
- Duplicate existing-order navigation.
- Price and discount refusals.
- Online-required behavior.
- Explicit collection confirmation.
- Refund and waste disposition.
- Commercial access and export visibility.

Render both receipt widths and supported kitchen output configurations in Arabic and English. Assert absence of restricted content in serialized responses and generated output.

## 15. Verification quickstart

The following is the future implementation verification sequence. No command was run during this read-only planning task.

1. Confirm the PM-assigned migration number and actual integration head.
2. Prepare reproducible two-tenant PGlite fixtures.
3. Establish failing contract and financial tests.
4. Replay migrations in the isolated PGlite harness.
5. Verify catalogue, immutable identity and effective authority.
6. Verify order entry, kitchen, collection and return parity.
7. Reconcile platform and ordinary reports to accepted invoices.
8. Verify gross clearing and zero drawer cash.
9. Exercise lost-response recovery and offline exclusion.
10. Perform approved isolated concurrency proofs.
11. Complete eight viewport-language combinations and both print widths.
12. Record evidence for all success criteria.
13. Run the four repository gates under implementation authorization:

```text
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

14. Complete independent heavy review, debate and required bot review according to `docs/pospay/PIPELINE.md`.

No build, deployment, production mutation or live connector is required by this specification.

## 16. Delivery boundaries and complexity

| Design choice | Present-day requirement |
|---|---|
| Platform catalogue and branch assignment | Owner-managed availability and independent rates |
| Immutable order identity | Permanent duplicate protection and historical display |
| Separate platform financial evidence | Gross claim, explicit confirmation, no ordinary tender and commercial confidentiality |
| Per-line financial allocation | Exact merchandise basis, tax and repeated partial returns |
| Existing online idempotency | Recovery after uncertain submission |
| Explicit platform source | Protect offline eligibility, split, direct-delivery policy and driver dispatch |

No connector framework, synchronization queue, payout subsystem, platform-specific price list or independent accounting ledger is introduced.

## 17. Post-design constitution check

| Principle | Required verification |
|---|---|
| I | Two-tenant PGlite suites for every new table, read, reference and mutation |
| II | Exact financial matrix, cumulative reversals, GL balance and drawer reconciliation |
| III | Failing tests before implementation, no weakened existing tests and all four gates |
| IV | PM-assigned migration, snapshot, journal, transactional compatibility and historical data tests |
| V | Arabic/English screen and document evidence |
| VI | No live API, secrets or production access |
| VII | Independent heavy review under the current pipeline |

The design is suitable for implementation task breakdown. Lock-order publication, actual migration numbering and integration-head verification remain PM-coordinated implementation prerequisites.

## 18. Slice 2 setup evidence and consumer inventory (T001–T003, 2026-12-27)

Slice 2 setup evidence (2026-12-27) against integration head `b7fbcb6394852c4725aee098daa472b3a4cb0d78` (PR `#504`, merged 2026-12-27). Full integration, rollout and recovery detail: [upstream setup brief](https://github.com/lolotam/POSPAY_NEW/blob/cef373a130db6e1e61bd5dc1730d0397d45a8db6/specs/023-delivery-platforms-p1/slice-2-integration.md). `T002`'s assigned write target is this plan.

### 18.1 T001 — integration head, owner decisions and boundaries

- Integration head verified: `b7fbcb639` was the upstream setup HEAD; migration `0192_restaurant_delivery_platforms.sql`, `drizzle/meta/0192_snapshot.json` and the journal entry are in the tree. Replay evidence belongs to the upstream setup only. No production verification is implied.
- Owner decisions Q1–Q8 verified answered (Option 1 each, `spec.md` Clarifications, 2026-12-19); no additional owner decision required for Phase 1 (`analyze.md` §13.1).
- Station 019 boundary: service-charge eligibility and amounts live in `priceBill` / `acceptedSettlement` / `verifyCheckout` (`src/lib/pos/restaurant-bill.ts`) with `serviceBase` / `serviceEligibleBase` evidence from migration `0179_restaurant_delivery_split.sql`. A platform source is always delivery and never service-charge eligible.
- Station 020 boundary: implemented on migration `0187_restaurant_delivery_zones_hours.sql` (official slot after `0186_salon_payroll`); its plan pins the delivery-policy lock at slot 2b of `docs/pospay/LOCK_ORDER.md` (branch delivery-policy row, or parent `branches` row while no policy exists) and forbids configuration publication from taking order, customer, counter or GL locks. Station 023 uses the recorded slot 2c beside it (slice-2 brief §3).

### 18.2 T002 — consumer inventory (restaurant identity, payment defaults, return fallbacks, stock, reporting, print, offline)

Line evidence is from head `b7fbcb639`. Every point below is a consumer a platform-sourced document can reach; platform classification must precede each ordinary default (plan §4 R4–R5).

| Consumer point | Verified behavior at `b7fbcb639` | Platform requirement |
|---|---|---|
| `src/app/api/sales/route.ts:1048` | `effectivePaymentMethod = paymentMethod ?? 'cash'`. | Classify the platform sale before this default; it must never become cash (FR-046–050). |
| `src/app/api/sales/route.ts:1157` | `effectiveRefundMethod = refundMethod ?? 'cash'`. | Resolve original platform evidence before this fallback; ordinary refund methods stay refused (FR-078). |
| `src/app/api/sales/route.ts:1037, 1228-1233, 1687-1692` | Restaurant identity read by joining `restaurantOrders.id = restaurantOrderId`. | Identity reads must recognize stored immutable platform source (`T028`/`T030`, later slices). |
| `src/app/api/sales/route.ts:1367-1381, 2024-2041` | Restaurant checkout classification and protected-attempt intent binding carry `restaurantOrderId`/part into attempt evidence. | Platform confirmation needs its own operation scope; attempt evidence must not substitute for it. |
| `src/app/api/sales/route.ts:2736, 2783-2788` | Cash-card amount, change and overpayment display conditioned on `effectivePaymentMethod === 'cash'`. | Platform completion produces zero cash/change/overpayment display effects (AC-041, FR-050). |
| `src/app/api/sales/route.ts:409-902` | `pageReturns` builds `refundMethodsByReturnId`; `credit` refunds attributed separately. | Platform returns are their own classification, not a new ordinary refund method (FR-049). |
| `src/app/api/restaurant-orders/[id]/route.ts:66-70` | Status workflow `open → closed → completed|cancelled`; completed is terminal. | Platform identity survives every transition; no physical delete (AC-015, AC-085). |
| `src/app/api/restaurant-orders/[id]/route.ts:377-386` | `status === 'completed' && !skipSaleCreation` creates the sale; a `skipSaleCreation` legacy completion path exists. | Generic linked-sale completion must not bypass platform confirmation (plan §7.3). |
| `src/app/api/restaurant-orders/[id]/route.ts:533-540, 790-806` | Orders settle takes `bodyPayments` tenders (empty list takes no money) and plans through `planTenders`. | Platform settle enters its explicit branch before ordinary tender planning (`T056`, later slice). |
| `src/lib/pos/restaurant-kitchen.ts:26, 212` | `omitInternalDeliveryEvidence` (from `./delivery/acceptance`) strips `deliveryDraftConfirmation` in the projected order. | Whole-row spreads would leak `platformCommissionBps` and other commercial fields; `T029` (Slice 3) is the mandatory strip and live routes keep `createRestaurantOrderSchema` until then. |
| `src/lib/pos/offline/store.ts:5` | IndexedDB stores: `installation, authority, snapshots, bills, actions, receipts, allowances, deliveryDrafts`. | Platform commands must enter none of these stores (Q8, FR-097–102). |
| `src/lib/pos/offline/delivery-drafts.ts` with `queue.ts:397-402` and `sync.ts:1` | Direct-delivery draft store, `delivery-drafts/confirm` POST, `deliveryDraftConfirmationRequestSchema` (`restaurant-delivery` schema). | Platform-sourced drafts refused at creation and at confirm replay; zero fee does not qualify (FR-098). Later-slice work (`T095`–`T097`). |
| `src/lib/reports/sales.ts:77-78` | Refund money split by `method <> 'credit'` vs `= 'credit'`. | Platform refund evidence stays separate; no synthetic method row. |
| `src/lib/reports/sales.ts:158, 184` | Net delivery fees from `sales.deliveryFeeCharged`. | Already compatible: platform invoices carry `deliveryFeeCharged = 0.000` (plan §5.6). |
| `src/lib/reports/sales.ts:243-293` | `payment_method` grouping reads payment-row methods, not the sale header; returns attributed to their refund method. | Platform invoices have no payment rows and `paymentMethod = NULL`; platform claims need distinct classification without synthetic cash (`T070`, later slice). |

Print consumers (`src/lib/print/documents.ts`, `src/lib/print/saved-receipt.ts` and the kitchen projections) carry no platform branch at `b7fbcb639` and are designed in plan §10; their work belongs to US4 (`T041`–`T048`). Stock restoration consumers (sale finalisation, void stock paths) are inventoried for US5/US7 (`T049`–`T060`, `T073`–`T087`) and unchanged by slice 2.

### 18.3 T003 — required reading status

- `AGENTS.md` — read (current working-tree version).
- `.agents/skills/ui-sdk/SKILL.md` — read in full. Binding rules for slice-2 UI: import from per-component entries (`@ui-sdk/react/<component>`), read `node_modules/@ui-sdk/react/docs/llms.txt` first and only needed pages, style through `@ui-sdk/core/web.css`, name every control through label parts, never hand-roll ARIA roles a shipped component covers, declare `@layer ui-sdk;`, RTL needs no provider, and `references/build-interface.md` is the settings-page path.
- `node_modules/@ui-sdk/react/docs/` at the locked `0.1.0-beta.23` (read-only from the upstream QA checkout; versions verified in `package.json`, `@ui-sdk/core` the same): `llms.txt` read in full — per-entry imports, parts composition and the `render` prop, `onValueChange` with `details.cancel()`, `data-slot`/state-attribute styling, the `@layer ui-sdk;` rule, `Field`/`FieldError` with the `invalid` server-rejection pattern, `ListData` items, controllers, top-layer popups, server-rendering boundaries and hydration ID rules; `components/number-input.md` read — commit parses, clamps, snaps to step and formats (risk UR-1 in the slice-2 brief).
- `node_modules/next/dist/docs/` at the locked `16.4.6`: `01-app/01-getting-started/15-route-handlers.md` read — `route.ts` is app-dir-only, cannot sit beside `page.js` at the same segment, supports GET/POST/PUT/PATCH/DELETE/HEAD/OPTIONS with `405` otherwise, and route handlers are **not cached by default** (GET opt-in via `dynamic = 'force-static'`; under Cache Components, request-time default and no `use cache` in the handler body).
- Implementation-time reads remaining (named, same paths): `components/field.md`, `components/select.md`, `components/switch.md`, `components/dialog.md`, `components/table.md`, plus the route file-convention API reference for dynamic `[id]` params.
