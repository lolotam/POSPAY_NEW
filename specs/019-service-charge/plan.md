# Implementation Plan: Restaurant service charge (station 5.2)

**Branch**: `spec/019-service-charge`  
**Date**: 2026-12-19  
**Spec**: `specs/019-service-charge/spec.md`  
**Tier**: Heavy  
**Status**: Revised technical design incorporating owner decisions Q1–Q6 and D1–D4 and PM decisions on migration and line classification.

## Summary

Extend the accepted restaurant bill with an immutable service-policy snapshot and an effective service amount.

Introduce a permission-controlled full-removal operation shared by online mutations and verified offline replay. Offline removal writes an immutable queued command and a provisional zero-service bill projection. Server-side replay validates the original authority and locked bill, records the successful activity transactionally and returns a specific rejection when server state has changed.

Carry accepted service evidence through both settlement writers, split allocations, stored invoice lines, returns, receipts, reporting and offline recovery.

Station 019 introduces the generic `lineKind` discriminator on sale and GL lines. Classify service separately on the existing sales revenue account.

Compute service refunds from original invoice-line evidence independently of historical GL availability. Persist accounting exceptions and expose them to authorized accountants.

## Technical Context

| Area | Existing foundation |
|---|---|
| Application | Next.js 16 App Router, React 19, TypeScript |
| Persistence | PostgreSQL, Drizzle ORM, tenant-scoped RLS |
| Schema | `src/lib/db/schema.ts` |
| Tenant contexts | `src/lib/db/tenant-context.ts`, `src/lib/db/with-auth-tenant.ts` |
| Financial arithmetic | `src/lib/money/`, `src/lib/money/currencies.ts` |
| Restaurant calculation | `src/lib/pos/restaurant-bill.ts` |
| Splitting | `src/lib/pos/restaurant-bill-split.ts`, `src/lib/pos/restaurant-bill-split-apply.ts` |
| Authorization | `src/lib/auth/roles.ts`, `src/lib/auth/require-fresh-permission.ts` |
| Activity | `src/lib/utils/activity-log.ts` |
| Accounting | `src/lib/accounting/auto-post.ts`, `src/lib/accounting/gl.ts` |
| Offline | `src/lib/pos/offline/` |
| Validation | `src/lib/validation/schemas/` |
| Tests | Jest, React component tests, PGlite, narrowly scoped throwaway PostgreSQL concurrency tests |
| Migration | `drizzle/0185_restaurant_service_charge.sql` (provisional until T074) |

No new infrastructure, framework or external dependency is required.

## Constitution Check

| Principle | Pre-design check | Post-design check |
|---|---|---|
| I | Tenant data requires explicit tenant filters and RLS | Every proposed read/write uses scoped transactions and two-tenant coverage |
| II | Monetary transitions require exact arithmetic | Shared bigint calculation, immutable invoice lines, cumulative refunds and balanced classification |
| III | Persistence requires real PGlite tests | Test-first tasks cover all 90 ACs and both settlement writers |
| IV | Migration numbers assigned by PM | Migration 0185 and matching journal/snapshot, no chart or financial backfill |
| V | Arabic-first UI and ui-sdk | Translated controls, financial rows, offline conflict states and accounting markers |
| VI | Production remains read-only | No production changes or credentials in scope |
| VII | Product questions must be settled | Owner decisions Q1–Q6 and D1–D4 and PM integration decisions recorded |

**Design assessment**: The known product and integration decisions are resolved. Implementation remains subject to the verification risks in `analyze.md` and normal heavy-tier delivery gates.

## Project Structure

### Documentation

```text
specs/019-service-charge/
  spec.md
  plan.md
  tasks.md
  analyze.md
```

Research, data model, contracts and validation guidance are embedded below.

### Source structure

```text
drizzle/
  0185_restaurant_service_charge.sql
  meta/
    0185_snapshot.json
    _journal.json

src/
  app/api/
    restaurant-orders/
    sales/
    pos/
    reports/
    accounting/
    tenant/
    role-permissions/
    activity-logs/
  app/c/[slug]/
    pos/
    restaurant/orders/
    settings/
    sales/
    accounting/
    activity-log/
  components/
    pos/
    restaurant/
    print/
  lib/
    accounting/
    auth/
    db/
    pos/
    pos/offline/
    print/
    reports/
    sales/
    validation/schemas/
  hooks/

messages/
  ar/
  en/
```

New paths below are proposed implementation locations.

## Phase 0 — Research and integration decisions

### 0.1 Accounting line identity

`src/lib/accounting/auto-post.ts` defines ordinary sales revenue, delivery revenue separation, COGS entries and return behavior.

`src/lib/accounting/gl.ts` defines `GLEntryInput`, `createGLEntries`, `reverseGLEntries` and KNET `paymentTag` validation.

`src/lib/db/schema.ts` defines `saleItems` and `glEntries`.

PM decision I01 establishes station 019 as the owner of the generic persisted discriminator.

Initial type:

```ts
type LineKind = 'goods' | 'service_charge'
```

Use the same named classification on sale and GL lines. Keep historical and unrelated GL classifications nullable.

Inventory station 028 will extend the supported GL classification with `cogs_rounding_settlement`. Its implementation and accounting rules remain outside station 019.

Do not identify service through account numbers, remarks, translated labels, voucher descriptions or inferred residual amounts.

### 0.2 Accepted pricing

`priceBill` in `src/lib/pos/restaurant-bill.ts` computes accepted line totals, discount shares and tax evidence. `acceptedSettlement` enforces restaurant settlement eligibility and handles delivery fees separately. `verifyCheckout` validates client evidence.

Compute service from these accepted results and expose a shared pure calculation function usable by server and offline pricing.

### 0.3 Authorization

`src/lib/auth/roles.ts` contains permission defaults, categories, labels, owner protection and effective override resolution.

`src/app/api/role-permissions/effective/route.ts` returns the server-resolved permission map and order-type access.

`src/hooks/usePermission.ts` contains the default-fallback permission hook and `useResolvedPermission`. Use the resolved hook for online removal and configuration controls.

`src/lib/pos/offline/grant.ts` builds the register's authorized operation list. Extend the issued authority with the dedicated removal operation when the effective permission and restaurant access permit it.

Revalidate current authority in the server mutation transaction and before revealing a replayed result.

### 0.4 Activity integrity

Use `logActivityTx` from `src/lib/utils/activity-log.ts`.

The helper awaits the activity insert inside the existing transaction and propagates failure. The best-effort `logActivity` helper cannot satisfy the required removal and missing-posting audit guarantees.

### 0.5 Offline authority and replay

The existing offline subsystem provides:

- `grant.ts` for signed allowed operations.
- `snapshot.ts` for prepared content, historical prices and manifest.
- `pricing.ts` for historical verification.
- `cash.ts` for `quoteBill` and `quoteCash`.
- `queue.ts` for immutable commands, dependencies and local storage.
- `orders.ts` for server-authorized restaurant mutations.
- `replay.ts` for reservation, idempotency, dependency resolution and outcomes.
- `sync.ts` for submission and recovery.
- `cash-guard.ts` for payment protection.

Reuse these mechanisms.

Add a dedicated `service.remove` operation. Maintain an explicit distinction between an already accepted removal, an offline pending removal and a rejected attempt.

### 0.6 Return authority

The original invoice's stored `service_charge` line is the commercial source of truth.

Historical GL evidence determines how an automatic service reversal can be classified against the original account. It does not control eligibility or the amount refunded.

The return posting design uses the existing validated return income mapping when original service posting evidence is unavailable. This is the technical fallback selected to preserve current automatic posting, balanced vouchers and D4 without creating historical entries.

## Phase 1 — Data model

Physical SQL names use snake case. Proposed application field names below form the station contract.

### 1.1 Migration

Create:

- `drizzle/0185_restaurant_service_charge.sql`
- `drizzle/meta/0185_snapshot.json`
- A corresponding entry in `drizzle/meta/_journal.json`

The branch journal records `0185_restaurant_service_charge` at `idx` 185. Inventory uses `0184`. Recheck the number with the PM in merge order at T074. Preserve contiguous ordering and a journal timestamp greater than its predecessor.

Use a transactional schema migration compatible with the existing migration runner. No standalone transaction statements, direct production SQL or changes to earlier migrations.

The migration includes the new service fields, generic discriminator, accounting exception evidence and required extensions of existing offline and split validation constraints.

### 1.2 Tenant policy

Extend `tenants` in `src/lib/db/schema.ts`.

| Field | Proposed storage | Constraint |
|---|---|---|
| `serviceChargeEnabled` | boolean | Non-null, default false |
| `serviceChargeRateBps` | integer | Nullable, 1–10000 when enabled |
| `serviceChargeRevision` | bigint | Non-null, default 0, monotonically increasing |
| `serviceChargeUpdatedAt` | timestamp with time zone | Nullable for untouched policy |

A percentage of 12.50% is stored as 1250 basis points.

Use the existing tenant row because Q1 is restaurant-wide.

Preserve `posOfflineSettingsRevision` semantics. Maintain an independent service revision so a valid historical action is not rejected merely because the owner changed the service percentage.

### 1.3 Restaurant order

Extend `restaurantOrders`.

| Field | Proposed storage | Purpose |
|---|---|---|
| `servicePolicyRevision` | bigint, nullable | Accepted policy identity |
| `serviceRateBps` | integer, nullable | Accepted effective rate, zero when disabled |
| `serviceBase` | numeric(14,3), nullable | Accepted eligible net |
| `serviceAmount` | numeric(14,3), nullable | Current effective service |
| `serviceCurrency` | varchar(3), nullable | Accepted GCC currency |
| `serviceRemovedAt` | timestamp with time zone, nullable | Durable accepted removal marker |
| `serviceRemovedAmount` | numeric(14,3), nullable | Immutable amount removed |
| `serviceRemovalId` | uuid, nullable | Stable accepted removal identity |

Use a fully absent snapshot for legacy orders. Newly saved orders receive an explicit snapshot, including disabled policy evidence.

The server assigns accepted removal fields. A local pending removal exists only in the protected register projection until replay succeeds.

Add constraints for:

- Valid rate range.
- Finite, nonnegative amounts.
- Complete removal evidence.
- Positive historical removed amount.
- Zero effective service when removed.
- Unique accepted removal identity within tenant scope.
- Immutable accepted removal evidence after the first transition.

Prevent ordinary order updates from clearing, replacing or restoring accepted removal evidence.

Continue using `updatedAt` and `nextBillVersion` for authoritative bill versioning. Verify every bill-changing path relevant to D1 advances the version or contributes independently checked immutable evidence.

### 1.4 Split allocation

Extend `restaurantBillParts`:

- `serviceAmount` as nullable `numeric(14,3)`.

Extend `restaurantBillPartLines`:

- `serviceEligibleBase` as nullable `numeric(14,3)`.

Use null for historical allocations and explicit zero for new unaffected allocations.

Retain existing split ancestry and tenant/branch composite relationships from:

- `drizzle/0175_restaurant_bill_split.sql`
- `drizzle/0179_restaurant_delivery_split.sql`

Extend applicable allocation and invoice integrity guards to validate the saved service share, immutable source identity and total.

Service invoice lines are financial classifications. They must not masquerade as inventory-bearing source items or consume an ordinary split merchandise line identity.

Preserve existing merchandise ancestry, serial validation, delivery-specific guards and deferred validation behavior.

### 1.5 Sale and linked return

Extend `sales`.

| Field | Proposed storage | Purpose |
|---|---|---|
| `servicePolicyRevision` | bigint, nullable | Original accepted revision |
| `serviceRateBps` | integer, nullable | Original rate |
| `serviceBase` | numeric(14,3), nullable | Issued eligible base or eligible returned value |
| `serviceAmount` | numeric(14,3), nullable | Issued or reversed magnitude |
| `serviceRemovalId` | uuid, nullable | Originating removal identity |
| `servicePostingException` | varchar(64), nullable | Durable return exception marker |
| `servicePostingEvidenceStatus` | varchar(32), nullable | Missing or unusable original posting evidence |
| `serviceReturnPostingBasis` | varchar(32), nullable | Original posting, current income mapping or posting disabled |

Use the sale's existing currency and restaurant linkage. Preserve `returnAgainst`, `originalSaleItemId`, split identity and existing restaurant receipt evidence.

Extend `saleItems`.

| Field | Proposed storage | Purpose |
|---|---|---|
| `lineKind` | varchar(40), nullable | `goods` or `service_charge` |
| `serviceEligibleBase` | numeric(14,3), nullable | Merchandise contribution used for cumulative return entitlement |

For new restaurant sales:

- Write explicit `goods` on ordinary merchandise lines.
- Write one `service_charge` line when effective service is positive.
- Store no positive service line for removed, disabled or zero-service invoices.
- Preserve explicit zero header service for new unaffected invoices.
- Use the existing sale-item amount sign convention for original and return lines.
- Maintain positive magnitudes in the new service header fields.
- Link a positive return service line to its original service sale line.
- Keep tax, discounts, stock, serials, modifiers, kitchen, commission and inventory cost evidence absent or zero on service lines.
- Use no inventory `itemId` or scan-based merchandise identity for service.
- Apply the existing required presentation fields through a dedicated non-stock line constructor.
- Exclude service lines from merchandise quantities, product counts, return-item selection, stock movement, COGS and entitlement source weighting.

Enforce at most one service line per invoice using a tenant-scoped partial unique index.

Validate header-to-line consistency at financial finalization and through appropriate persistence guards. Ensure linked return service evidence belongs to the same tenant, original invoice and applicable split invoice.

Extend the existing split invoice guard so the dedicated service line can be linked to its invoice and original service line without requiring a fictitious merchandise source line.

Historical sale-line null classifications remain compatible with ordinary existing behavior. A historical invoice with all service evidence absent has zero service.

A positive service header with missing or contradictory newly required sale-line evidence is a commercial integrity problem. It must not be mistaken for the D4 missing-GL case.

### 1.6 GL line classification

Extend `glEntries`.

| Field | Proposed storage | Constraint |
|---|---|---|
| `lineKind` | varchar(40), nullable | Supported generic classification, initially `goods` or `service_charge` |

Extend `GLEntryInput` in `src/lib/accounting/gl.ts`.

- Preserve `lineKind` through persistence, reads and reversal.
- Keep `paymentTag` independent.
- Classify ordinary restaurant merchandise revenue as `goods`.
- Classify service revenue and actual service refund debits as `service_charge`.
- Leave unrelated tender, tax, COGS and other GL rows unclassified where appropriate.
- Preserve historical null values.
- Require a positive single-sided amount for a service GL line.
- Require appropriate sale, return or authorized reversal voucher linkage.
- Preserve original account and cost-center evidence where available.

Use existing voucher indexes initially. Add a scoped reporting index only where the actual query requires it.

Do not implement inventory station 028's classification in migration 0185.

No new account, accounting setting, chart seed or historical financial backfill.

### 1.7 Removal activity evidence

Reuse `activityLogs` and its existing `update` action.

Proposed accepted removal representation:

```json
{
  "action": "update",
  "entityType": "restaurant_order",
  "entityId": "<order-id>",
  "entityName": "<order-number>",
  "metadata": {
    "event": "service_charge_removed",
    "removalId": "<uuid>",
    "branchId": "<branch-id>",
    "currency": "KWD",
    "removedAmount": "1.000",
    "reason": "Guest complaint",
    "beforeTotal": "11.000",
    "afterTotal": "10.000",
    "policyRevision": "4",
    "origin": "offline",
    "offlineActionId": "<action-id>",
    "deviceId": "<device-id>",
    "capturedAt": "<capture-time>"
  }
}
```

The existing activity row supplies `tenantId`, `userId` and server `createdAt`.

Use the verified original operator for `userId`, including offline replay. Attribute any separate reconciliation decision to its actual reviewer.

Generate the accepted removal identity on the server and persist it in the replay result. Bind it to the stored offline action where applicable.

Commit the order, successful activity and idempotent result together.

Use a tenant-scoped uniqueness guarantee for the successful removal event identity, alongside the immutable order marker and action reservation.

Keep free-text reasons out of ordinary bill, kitchen, receipt, report and generic offline outcome projections.

### 1.8 Accounting exception evidence

Persist the stable exception identifier:

```text
SERVICE_CHARGE_ORIGINAL_POSTING_MISSING
```

Proposed return evidence values:

```text
servicePostingEvidenceStatus
  missing
  unusable

serviceReturnPostingBasis
  original_posting
  current_income_mapping
  posting_disabled
```

Only linked returns against an original positive service line can carry the missing-posting marker.

Determine the evidence status from the actual original voucher query. Record whether a historical posting was disabled only when durable evidence establishes that fact.

Proposed activity representation:

```json
{
  "action": "update",
  "entityType": "sale",
  "entityId": "<return-id>",
  "entityName": "<return-number>",
  "metadata": {
    "event": "service_charge_original_posting_missing",
    "marker": "SERVICE_CHARGE_ORIGINAL_POSTING_MISSING",
    "originalSaleId": "<sale-id>",
    "originalInvoiceNumber": "<invoice-number>",
    "originalServiceLineId": "<sale-item-id>",
    "returnId": "<return-id>",
    "branchId": "<branch-id>",
    "currency": "KWD",
    "originalServiceAmount": "1.000",
    "refundedServiceAmount": "0.400",
    "evidenceStatus": "missing",
    "postingBasis": "current_income_mapping",
    "autoPostSales": true
  }
}
```

Record the actual return actor and server transaction time.

Enforce one exception event per committed return identity. The report reads the durable marker from the return projection independently of activity-log retention and GL voucher presence.

No separate exception table is necessary for the specified behavior.

### 1.9 Offline persistence compatibility

Extend the existing `posOfflineActions.operation` validation in Drizzle and migration 0185 to include `service.remove`.

The database currently restricts the operation list through `pos_offline_actions_rule_1`. Extend the current supported list, preserving `payment.verify` and all existing operations.

Retain existing non-payment action constraints.

For `service.remove`:

- Store the service amount and currency inside the immutable operation body.
- Keep payment-specific `amount`, `currency`, `cashRetained`, `offlineReceiptNo`, `saleId`, allocation and terminal fields empty.
- Reuse existing tenant, branch, device, membership, actor and opening references.
- Reuse existing command digest, action identity, idempotency key and sequence uniqueness.
- Reuse the existing outcome, action-event and recovery mechanisms.
- Prevent a removal from consuming a cash receipt sequence or credit allowance.

Extend the accepted operation checks in both server and client command schemas.

### 1.10 Migration compatibility

- Existing orders, invoices, parts, sale lines and GL entries retain absent service evidence.
- Add no historical service amounts or classifications through backfill.
- Verify null versus explicit zero behavior.
- Preserve existing RLS policies, application grants, split triggers and offline integrity guards.
- Update `src/lib/db/test-support/replay-migrations.ts`, `src/lib/db/test-support/replay-pglite.ts` and applicable fixtures where necessary.
- Test malformed combinations, foreign references and attempted mutation of accepted evidence.

## Phase 2 — API and authorization contracts

### 2.1 Configuration

Add:

```text
GET /api/tenant/service-charge
PUT /api/tenant/service-charge
```

Proposed file:

`src/app/api/tenant/service-charge/route.ts`

Follow `src/app/api/tenant/route.ts` for company session and settings access.

Proposed update body:

```json
{
  "enabled": true,
  "percentage": "12.50",
  "expectedRevision": "3"
}
```

Response:

```json
{
  "enabled": true,
  "percentage": "12.50",
  "revision": "4",
  "updatedAt": "<timestamp>"
}
```

Require:

- Company authentication and restaurant business type.
- Existing effective `manageSettings` authority for mutation.
- Company-screen access.
- Exact decimal-string validation.
- Locked revision comparison.
- Transactional configuration activity.

Provide operational policy evidence through authorized POS initialization and restaurant pricing responses without widening administrative settings access.

### 2.2 Online removal

Add:

```text
POST /api/restaurant-orders/[id]/service-charge/remove
```

Proposed file:

`src/app/api/restaurant-orders/[id]/service-charge/remove/route.ts`

Required header:

```text
Idempotency-Key: <uuid>
```

Body:

```json
{
  "expectedUpdatedAt": "<accepted-order-version>",
  "reason": "Guest complaint"
}
```

Success response:

```json
{
  "id": "<order-id>",
  "updatedAt": "<new-order-version>",
  "serviceCharge": {
    "percentage": "10.00",
    "base": "10.000",
    "amount": "0.000",
    "removed": true,
    "removalId": "<uuid>"
  },
  "total": "10.000"
}
```

Do not accept an amount, percentage, actor, branch, account, audit time or removal flag in the online mutation body.

Implement strict schemas in `src/lib/validation/schemas/service-charge.ts` and integrate with `restaurant.ts`.

### 2.3 Shared removal transaction

Create:

`src/lib/pos/restaurant-service-removal.ts`

Expose one internal financial transition for authorized online commands and verified offline replay.

Keep transport authentication, queue reservation and response formatting outside the shared transition. Keep locked financial eligibility, calculation, mutation and successful audit inside it.

Follow:

- `src/lib/pos/restaurant-bill.ts`
- `src/lib/idempotency/server.ts`
- `src/lib/pos/open-table-bills.ts`
- `src/lib/pos/offline/cash-guard.ts`

Required sequence:

1. Authenticate the session or verified offline command.
2. Resolve current actor and membership.
3. Enforce fresh effective `removeServiceCharge`, restaurant module and applicable order access.
4. Validate the immutable request identity and recover authorized finalized retries.
5. Validate the trimmed reason and expected evidence.
6. Acquire the applicable cash identity, device, opening, branch and bill locks in compatible existing order.
7. Resolve the tenant-scoped stored order without prematurely converting every stale version into a generic conflict.
8. Recheck branch and stored order-type access under lock.
9. Classify issued invoices, collections, protected attempts, order status and current split.
10. Reject existing removal or ineligible status using the specification's precedence.
11. Compare expected version and verified bill evidence.
12. Recalculate the positive effective service using the accepted policy.
13. For offline replay, compare the captured amount, currency and calculation evidence to the locked result.
14. Persist the accepted removal identity, amount, time, zero service and revised total using `nextBillVersion`.
15. Await `logActivityTx` inside the same transaction.
16. Persist the idempotent result and applicable offline confirmation.
17. Publish refresh effects after commit.

`assertUnpaid` currently rejects an active split before distinguishing issued parts. Implement a focused removal state classifier so issuance and collection receive the required specific refusal.

`readBill` currently enforces pending offline protection and can reject stale versions early. Preserve those protections while arranging the locked removal classifier to produce the specified outcomes.

`billCommand` currently supplies branch-scoped replay authorization. Extend its replay authorization capability or use the underlying idempotency primitive with a removal-specific authorization callback.

An authorization failure must never reveal a previously saved successful response to a revoked user.

### 2.4 Permission wiring

Update:

- `src/lib/auth/roles.ts`
- `src/lib/auth/require-fresh-permission.ts`
- `src/app/api/role-permissions/route.ts`
- `src/app/api/role-permissions/reset/route.ts`
- `src/lib/validation/schemas/role-permissions.ts`
- `src/app/api/role-permissions/effective/route.ts`
- `src/app/c/[slug]/settings/role-permissions/page.tsx`
- `src/hooks/usePermission.ts`
- `src/hooks/useEffectivePermissions.ts`
- `messages/ar/settings.json`
- `messages/en/settings.json`

Add `removeServiceCharge` to `ROLE_PERMISSIONS`.

Default grants:

```text
owner
manager
cashier
```

Add the permission to the Restaurant category and translated permission labels. Keep it outside `OWNER_ONLY_PERMISSIONS`.

Associate it with the restaurant module. Resolve custom-role and base-role overrides through existing permission logic.

Verify dynamic permission-key enumeration, grant restrictions, save/reset behavior, cache invalidation and effective API projection.

Preserve current `503` behavior when non-owner permission resolution fails and preserve `allowedOrderTypes`.

The existing `rolePermissionOverrides.permissionKey` is a varchar. No permission enum migration or role-row backfill is required.

Use `useResolvedPermission('removeServiceCharge')`, `usePermissionsPending()` and existing order-type access for online controls.

The ordinary `usePermission` fallback must not establish removal authority.

Offline controls use verified register authority from §6.1.

### 2.5 Idempotency and lifecycle outcomes

Online commands scope the idempotency key to the tenant, actor, operation and bill. Include the canonical reason, bill identity and expected version in request hashing.

An identical authorized retry returns the stored success. Changed request content receives the existing HTTP 422 idempotency refusal.

A fresh command against an accepted removed bill receives `SERVICE_CHARGE_ALREADY_REMOVED`.

Offline commands reuse the existing register identity, action reservation and command digest. Changed content under an existing action ID, idempotency key or device sequence receives `COMMAND_CHANGED`.

The same accepted operation cannot create an additional successful removal through a different transport.

## Phase 3 — Calculation and commercial integration

### 3.1 Shared calculation module

Add `src/lib/pos/restaurant-service-charge.ts`.

Responsibilities:

- Parse exact percentage strings into integer basis points.
- Validate policy and historical evidence.
- Compute eligible discounted net contributions.
- Calculate one rounded bill service amount.
- Apply accepted or explicit provisional removal state.
- Allocate service using accepted split evidence.
- Compute cumulative return entitlement.

Use money primitives and bigint minor units. Never calculate monetary results through `Number`, `parseFloat` or floating-point multiplication.

For nonnegative amounts:

```text
serviceMinor =
  (eligibleMinor × rateBps + 5000) / 10000
```

Division uses bigint integer division.

Reuse original accepted discount shares and included-tax components. Do not round service independently for each item.

### 3.2 Restaurant creation and editing

Update:

- `src/lib/pos/restaurant-bill.ts`
- `src/app/api/restaurant-orders/route.ts`
- `src/app/api/restaurant-orders/[id]/route.ts`
- `src/app/api/restaurant-orders/[id]/items/route.ts`
- `src/app/api/restaurant-orders/[id]/items/[itemId]/route.ts`
- `src/app/api/restaurant-orders/[id]/resume/route.ts`
- `src/app/api/restaurant-orders/[id]/send/route.ts`
- `src/lib/pos/restaurant-kitchen.ts`
- `src/lib/pos/open-table-bills.ts`

Capture policy during first authoritative order creation, including verified offline creation.

Preserve the snapshot on later writes. Recompute eligible base and effective amount while retaining accepted removal evidence.

Extend `priceBill` after `allocateDiscount` and `recalculateDocumentTax`. Include service in the header total before the voluntary tip. Preserve delivery fee handling in `acceptedSettlement`.

Determine gift-card eligibility from trusted product evidence. Avoid additional per-line database reads.

Ensure every relevant versioned mutation advances the bill version. Verify quantity, modifier, discount, tax, tip, customer, table, order-type, split and lifecycle mutation paths against the offline conflict contract.

Prevent broad order projections from exposing protected activity metadata.

### 3.3 Checkout and protected payments

Update both settlement writers:

- `src/app/api/sales/route.ts`
- `src/app/api/restaurant-orders/[id]/route.ts`

Also update:

- `src/lib/validation/schemas/sales.ts`
- `src/lib/validation/schemas/restaurant.ts`
- `src/lib/pos/restaurant-bill.ts`
- `src/lib/pos/cart-money.ts`
- `src/lib/sales/invoice-total.ts`
- `src/lib/sales/loyalty-redemption.ts`
- `src/lib/sales/sale-finalisation.ts`
- `src/lib/pos/checkout-intent.ts`
- `src/lib/pos/payment-attempts.ts`
- `src/lib/pos/terminal-attempt-core.ts`
- `src/app/api/pos/payment-attempts/route.ts`

Carry service amount, accepted policy and removal identity through both checkout paths.

`invoiceAfterRedemption` currently derives payable from subtotal, discount, exclusive tax, redemption and tip. Introduce service exactly once and use the same pre-tip base for redemption validation.

Create the stored service line through one shared invoice-line builder. Do not allow client-supplied stock lines to establish a service classification.

Ensure aggregation over `saleItems` distinguishes merchandise from service. Avoid adding both the invoice service header and the service line when deriving payable.

Preserve generic sales behavior when restaurant evidence is absent. Reject forged positive service on unrelated sales.

Bind protected payment snapshots to accepted order ID, version and service terms before collection.

`pos_payment_attempts` currently carries JSON terms without a dedicated restaurant order foreign key.

Establish reliable server-side association between a protected attempt and the bill. Use validated persisted terms with shared locking if they provide reliable lookup. Otherwise include a scoped order reference and appropriate index in migration 0185.

Removal, offline replay, attempt creation and settlement must serialize against the same bill identity.

Do not rely on a browser's pending checkout state.

### 3.4 Splitting

Update:

- `src/lib/pos/restaurant-bill-split.ts`
- `src/lib/pos/restaurant-bill-split-apply.ts`
- `src/lib/pos/restaurant-bill.ts`
- `src/lib/pos/split-issuance.ts`
- `src/lib/pos/split-terminal.ts`
- `src/app/api/restaurant-orders/[id]/split/route.ts`
- `src/app/api/restaurant-orders/[id]/route.ts`
- `src/app/api/sales/route.ts`
- `src/components/pos/BillSplitPanel.tsx`

Item allocation:

- Calculate eligible net weight for each part after discount and included tax.
- Exclude gift-card issuance.
- Use the existing `distribute` largest-remainder implementation with stable part ordering.

Equal allocation:

- Extend the existing `equal()` cursor within `allocateBill`.
- Allocate accepted service after merchandise/tax contributions and before original tips.
- Preserve station 5.1's zero-value and minimum-payable rules.

Residual allocation:

- Determine live issued service from immutable part evidence.
- Redistribute exactly the inherited unpaid service.
- Preserve issued shares through merge, resplit and recovery.
- Include service fields in `splitAllocationDigest`, part persistence, `readSplit`, payment terms and receipt evidence.
- Preserve legacy digest behavior for existing saved splits.

A bill with an accepted removal allocates zero service to every part.

Every positive issued service share produces one invoice-specific `service_charge` line. Do not allocate a new restaurant-wide percentage at issuance.

Prevent removal on individual parts and while an unpaid split is active. An authorized complete unpaid undo permits a fresh whole-bill removal.

### 3.5 Returns and voids

Update:

- `src/lib/sales/return-amount.ts`
- `src/lib/sales/split-return.ts`
- `src/lib/sales/return-replay.ts`
- `src/lib/sales/loyalty-return.ts`
- `src/lib/sales/refund-consumption.ts`
- `src/lib/sales/refund-methods.ts`
- `src/lib/sales/presentation-total.ts`
- `src/lib/pos/return-cart.ts`
- `src/app/api/sales/route.ts`
- `src/app/api/sales/[id]/route.ts`

Lock the original invoice and read its tenant-scoped service line, merchandise contribution evidence and effective linked returns.

Build cumulative eligible returned value using original merchandise lines and existing quantity entitlement. Exclude service lines from user-selectable merchandise and quantity consumption.

Use the original stored service line as the maximum reversible amount.

For positive original eligible base:

```text
entitledMinor =
  (originalServiceMinor × cumulativeEligibleReturnedMinor
   + originalEligibleBaseMinor / 2)
  / originalEligibleBaseMinor

currentServiceRefundMinor =
  entitledMinor - priorEffectiveServiceRefundMinor
```

Use exact nonnegative bigint arithmetic. Release the remaining service on the final eligible return. Preserve zero-base split entitlement without division by zero.

`computeSplitReturn` currently derives a basis from `restaurantAllocatedTotal` less original tip. Separate merchandise entitlement, service entitlement and loyalty reduction before applying refund tender limits.

Persist the linked return service line and service header exactly once. Maintain `originalSaleItemId` linkage to the original invoice's service line.

Resolve historical GL availability separately, after establishing the commercial entitlement. Apply §4.2 and §4.3.

Handle service-only rounding differences without introducing fake merchandise quantities.

Protect original-sale and return-history reads against concurrent over-refund. Preserve existing tender, receivable, loyalty, stock and serial protections.

Preserve `SPLIT_VOID`. Route eligible voids through existing original-voucher reversal behavior. D4 addresses linked returns and does not expand void eligibility.

## Phase 4 — Accounting

### 4.1 Voucher construction

Update:

- `src/lib/accounting/auto-post.ts`
- `src/lib/accounting/gl.ts`
- `src/lib/accounting/gl-refusal.ts`
- `src/lib/accounting/post-if-enabled.ts`
- `src/lib/sales/sale-finalisation.ts`
- `src/app/api/sales/route.ts`
- `src/app/api/restaurant-orders/[id]/route.ts`

Pass accepted service evidence through both `postSaleVoucherToGL` and direct `postSaleToGL` calls.

The existing sales posting computes `adjustedNetRevenue` after tax, gift-card liability and delivery classifications.

Apply:

```text
classifiedOrdinaryRevenue =
  existingAdjustedNetRevenue - effectiveService
```

Emit the positive service credit on `defaultIncomeAccountId` using `lineKind = 'service_charge'`.

Emit the separately classified ordinary restaurant revenue using `lineKind = 'goods'`.

Preserve signed handling required by existing adjustments. Verify fully redeemed sales, zero-cash split invoices and reward-funded transactions. A zero tender amount must not discard an otherwise required service classification.

Preserve existing COGS, stock, delivery, tax, loyalty, tender, customer advance and receivable behavior.

### 4.2 Historical service posting lookup

Add a focused tenant-scoped historical lookup in the accounting layer.

Inputs:

- Tenant ID.
- Original sale ID.
- Original service line ID and amount.
- Applicable voucher identity.

Find the original positive `service_charge` credit belonging to that original sale voucher. Exclude unrelated vouchers, reversal entries and other tenants.

Validate original amount, account ownership and cost-center evidence.

Return a structured result:

```ts
type ServicePostingEvidence =
  | {
      status: 'available'
      accountId: string
      costCenterId: string | null
    }
  | {
      status: 'missing' | 'unusable'
    }
```

An absent voucher or absent typed service credit yields `missing`.

Conflicting, duplicated or unusable original attribution yields `unusable` and exception detail. Do not silently trust foreign or contradictory account evidence.

A database read failure remains a persistence failure. It must not be converted into a successful missing-evidence result.

Perform the availability check for relevant linked returns even when current automatic posting is disabled, because the accountant-visible exception remains required.

### 4.3 Linked returns and missing historical posting

For every linked return:

1. Determine commercial service entitlement from the original invoice's stored service line.
2. Validate the quantity, cumulative entitlement, tender caps and other independent return requirements.
3. Determine original service posting availability.
4. Determine current `autoPostSales` behavior.
5. Persist the return and applicable service reversal.
6. Build the required return voucher according to the following matrix.
7. Persist the accounting exception marker and transactional activity where required.
8. Commit all effects atomically.

| Original service posting | Current `autoPostSales` | Return GL treatment | Exception |
|---|---|---|---|
| Available | Enabled | Debit service against original account and cost center | None |
| Available | Disabled | No automatic voucher | None |
| Missing or unusable | Enabled | Debit service against validated existing return income mapping and applicable return cost center | Required |
| Missing or unusable | Disabled | No automatic voucher | Required |
| No original positive service line | Either | Existing return behavior without service GL line | None for service posting |

When posting is enabled, reduce residual ordinary return revenue by the service reversal exactly once.

Example for a KWD 4.400 untaxed cash refund without original service posting:

| Account | Classification | Debit KWD | Credit KWD |
|---|---|---:|---:|
| Validated return income account | `goods` | 4.000 | 0.000 |
| Validated return income account | `service_charge` | 0.400 | 0.000 |
| Cash | Existing tender | 0.000 | 4.400 |
| **Total** | | **4.400** | **4.400** |

Record `current_income_mapping` as the actual posting basis for that exception.

Do not claim that the current account was the original service account. Do not backfill historical GL entries or infer a historical credit.

If current mandatory mappings, fiscal-year checks, tender validation or actual posting persistence fail independently, preserve their existing atomic refusal behavior.

There is no missing-original-service-posting refusal.

Extend `reverseGLEntries` so authorized voucher reversals preserve the original `lineKind`, account and cost center.

### 4.4 GL visibility

Update:

- `src/app/api/accounting/gl-entries/route.ts`
- `src/app/api/reports/general-ledger/route.ts`
- `src/lib/accounting/reports.ts`
- `src/app/c/[slug]/accounting/general-ledger/page.tsx`
- `src/app/c/[slug]/accounting/reports/general-ledger/page.tsx`

Return the typed identity and translated display label.

Preserve existing permissions, cost-center, branch, date and tenant restrictions.

Account-level balances remain unchanged by classification. GL detail and exports distinguish service income even when ordinary revenue uses the same account.

### 4.5 Accountant-visible reconciliation exceptions

Add a focused accounting report projection sourced from linked returns carrying `servicePostingException`.

Proposed files:

- `src/lib/accounting/service-charge-exceptions.ts`
- `src/app/api/accounting/service-charge-exceptions/route.ts`
- `src/app/c/[slug]/accounting/reports/service-charge-exceptions/page.tsx`

Place a discoverable link in the existing accounting reporting navigation.

Use effective `manageAccounting` and the applicable company-screen restriction, consistent with the accounting GL entry route. The default `accounts_manager` must be able to reach the page and export without an additional `viewReports` grant.

Include:

- Original invoice ID and number.
- Return ID and number.
- Return date in the tenant timezone.
- Branch and currency.
- Original stored service.
- Actual service reverted on this return.
- Missing or unusable original posting status.
- Current posting disposition and basis.
- Stable exception marker.
- Return voucher reference where authorized and available.

Support existing applicable date and branch filters. Render translated explanation and export a stable machine-readable marker.

Query from returns with optional GL joins. Do not require a historical or current GL voucher to display an exception.

Aggregate once per return identity. Display effective exceptions separately from reversed or voided return history according to existing financial-report semantics.

Keep commercial service totals unchanged by marker presence.

## Phase 5 — UI, receipts and reports

### 5.1 Configuration and removal UI

Update:

- `src/app/c/[slug]/settings/page.tsx`
- `src/app/c/[slug]/pos/page.tsx`
- `src/app/c/[slug]/restaurant/orders/page.tsx`
- `src/components/pos/CartPanel.tsx`
- `src/components/pos/RunningBillsModal.tsx`
- `src/components/pos/POSPaymentModal.tsx`
- `src/components/restaurant/OrderDetailDrawer.tsx`
- `src/components/restaurant/OrderSettleDialog.tsx`

Add shared presentation components as needed:

- `src/components/restaurant/ServiceChargeRow.tsx`
- `src/components/restaurant/RemoveServiceChargeDialog.tsx`

The removal dialog displays the current amount, accepted rate, revised payable and required reason.

Disable duplicate submission while pending.

Online flow:

1. Resolve effective permission and current bill eligibility.
2. Show the mandatory-reason dialog.
3. Submit a versioned idempotent request.
4. Refresh the authoritative bill after success or conflict.

Offline flow:

1. Verify prepared authority and local bill eligibility.
2. Show the same financial preview and mandatory-reason dialog.
3. Save the command and bill projection atomically.
4. Display pending synchronization.
5. Present the final synchronized outcome or translated conflict explanation.

No restore action or editable replacement amount exists.

Use ui-sdk for new and touched applicable components. Before implementation, consult `.agents/skills/ui-sdk/SKILL.md`, `node_modules/@ui-sdk/react/docs/llms.txt`, relevant `core.md` sections and `rendering.md`.

Read the relevant `node_modules/next/dist/docs/` guides before writing application code.

### 5.2 Receipt evidence

Update:

- `src/lib/print/saved-receipt.ts`
- `src/lib/print/types.ts`
- `src/lib/print/documents.ts`
- `src/components/print/templates/ReceiptTemplate.tsx`
- `src/components/restaurant/OrderReceipt.tsx`
- `src/components/pos/types.ts`
- `src/app/api/sales/[id]/route.ts`
- `src/app/c/[slug]/sales/[id]/page.tsx`
- `src/lib/sales/presentation-total.ts`

Render a nonzero service row from saved evidence.

English: `Service charge (10%)`

Arabic: `رسوم الخدمة (10%)`

Use the established refund sign convention. Preserve COPY labels, thermal and full-page formatting.

Filter dedicated service sale lines from ordinary product rendering to prevent duplication.

Do not pass internal removal reasons, offline command metadata or accounting exceptions to guest receipt renderers.

Keep already-issued offline receipt evidence immutable during synchronization conflicts.

### 5.3 Commercial reporting

Update:

- `src/lib/reports/sales.ts`
- `src/app/api/reports/sales-summary/route.ts`
- `src/app/api/reports/daily-sales/route.ts`
- `src/app/api/pos-daily-summary/route.ts`
- `src/app/api/pos-opening-entries/[id]/close/route.ts`
- `src/app/api/restaurant-orders/route.ts`
- `src/app/api/restaurant-orders/[id]/route.ts`
- `src/app/c/[slug]/accounting/reports/sales-summary/page.tsx`
- `src/app/c/[slug]/accounting/reports/daily-sales/page.tsx`
- `src/app/c/[slug]/pos/daily-summary/page.tsx`

Add exact service gross, reversal and net amounts to corresponding report projections and exports.

Aggregate at invoice identity before joining tenders or sale items. Preserve restaurant-order counts separately from split invoice counts.

Exclude service lines from merchandise-specific item counts and product reporting.

Apply signed return treatment on the return date and existing tenant timezone boundaries.

Preserve `viewReports`, `managePOS`, `manageAccounting` and existing route-specific access.

A missing historical posting must not suppress a commercial return or its service reversal.

### 5.4 Activity and translations

Update:

- `src/app/api/activity-logs/route.ts`
- `src/app/c/[slug]/activity-log/page.tsx`
- `messages/ar/` and `messages/en/` counterparts for `settings.json`, `restaurant.json`, `pos.json`, `posCheckout.json`, `sales.json`, `reports.json`, `accounting.json`, `print.json` and `errors.json`.

Display accepted online and offline removal activity to authorized company-level viewers. Distinguish a successful removal from a rejected offline attempt.

Display the missing historical service posting activity with original invoice, return, currency, amount and posting basis.

Retain `viewActivityLogs` and `requireCompanyScreen`.

Add explicit tenant predicates to the touched activity query and affected relationship lookups. Preserve existing RLS.

## Phase 6 — Offline preparation and replay

### 6.1 Evidence and grant issuance

Update:

- `src/lib/pos/offline/grant.ts`
- `src/lib/pos/offline/snapshot.ts`
- `src/lib/pos/offline/prepare.ts`
- `src/lib/pos/offline/authority.ts`
- `src/lib/pos/offline/pricing.ts`
- `src/lib/pos/offline/local.ts`
- `src/lib/validation/schemas/offline-pos.ts`
- `src/app/api/pos/offline/snapshot/route.ts`
- `src/app/api/pos/offline/ready/route.ts`

Extend the signed allowed operations with `service.remove` only when all applicable conditions hold:

- Valid prepared register and operator.
- Existing restaurant order-entry authority.
- Effective `removeServiceCharge`.
- Applicable restaurant module and dine-in access.
- Valid scope and preparation eligibility.

Removal authority does not independently grant `createSales`.

Extend verified historical pricing and bill evidence with:

- Enabled state and accepted rate.
- Service policy revision and currency.
- Applicable restaurant eligibility.
- Existing bill identity and accepted server version.
- Bill-specific rate, base, amount and accepted removal identity.
- Relevant lifecycle, split, issuance and payment protection state.
- Trusted merchandise eligibility, including gift-card exclusion.
- A canonical representation of the bill evidence required for replay comparison.

Bind fields to the existing signed snapshot and price evidence. Reuse existing signing and verification infrastructure.

Version service evidence explicitly. Preserve parsing of old prepared actions under their historical contract. Require fresh preparation before a register lacking the new authority can originate a removal.

### 6.2 Local command contract

Extend the prepared operation union with `service.remove`.

Example immutable command subset:

```json
{
  "operation": "service.remove",
  "actionId": "<action-uuid>",
  "idempotencyKey": "<idempotency-uuid>",
  "deviceSequence": "42",
  "clientOrderId": "<client-order-id>",
  "restaurantOrderId": "<server-order-id>",
  "baseVersion": "<confirmed-version>",
  "dependsOn": [],
  "capturedAt": "<capture-time>",
  "scope": {
    "tenantId": "<tenant-id>",
    "branchId": "<branch-id>",
    "userId": "<original-actor-id>",
    "membershipId": "<membership-id>",
    "deviceId": "<device-id>"
  },
  "body": {
    "reason": "Guest complaint",
    "removedAmount": "1.000",
    "currency": "KWD",
    "serviceBase": "10.000",
    "serviceRateBps": 1000,
    "policyRevision": "4",
    "beforeTotal": "11.000",
    "afterTotal": "10.000",
    "localRevision": 3,
    "billEvidenceDigest": "<digest>"
  }
}
```

The actual command retains all existing required installation, grant, snapshot, opening, profile, warehouse, origin, evidence, proof and envelope fields.

The amount in the command records what the operator removed. The server independently verifies it. The offline body must never become an arbitrary amount override.

A locally created bill uses `clientOrderId` and the verified creation dependency until the server assigns its identity.

### 6.3 Local calculation and queue

Update:

- `src/lib/pos/offline/cash.ts`
- `src/lib/pos/offline/queue.ts`
- `src/lib/pos/offline/store.ts`
- `src/lib/pos/offline/local.ts`
- `src/lib/pos/offline/documents.ts`
- `src/lib/pos/offline/sale-fingerprint.ts`
- `src/components/pos/OfflineBills.tsx`
- `src/components/pos/OfflinePayment.tsx`
- `src/components/pos/OfflineTicket.tsx`
- `src/components/pos/OfflineQueue.tsx`

Extend `LocalBill`, quote outputs, confirmed snapshots and serialized action evidence with service policy, amount and removal state.

Maintain separate local states:

```text
applied
pending_removal
removed
removal_conflict
```

The canonical server removal identity exists only for accepted removals.

Call the shared calculation module after existing tax and discount computation in `quoteBill`. Use the same result for cash, permitted credit and supported terminal paths.

Before enqueueing:

1. Validate prepared authority, active operator, clock, expiry and register partition.
2. Check bill identity and current local revision.
3. Require positive service, open unpaid state, no split and no protected payment.
4. Validate the trimmed reason.
5. Calculate before and after totals.
6. Link the current bill tail as the predecessor where applicable.
7. Create the immutable command and protected recovery envelope.

Use the existing IndexedDB transaction pattern to persist:

- Command record.
- Recovery envelope.
- Updated bill projection.
- Local revision and tail.
- Installation sequence and storage accounting.

Guard against stale tabs and concurrent local edits. Do not expose a zero-service bill until durable storage commits.

Any failure leaves the prior bill intact and reports `SERVICE_CHARGE_REMOVAL_NOT_SAVED` where applicable.

Do not consume receipt numbering, tender reservations or credit allowances for the removal itself.

Subsequent local edits retain zero service and depend on the removal. Subsequent permitted settlement includes the pending removal's immutable identity and evidence in the settlement fingerprint.

### 6.4 Server reconciliation

Update:

- `src/lib/pos/offline/orders.ts`
- `src/lib/pos/offline/intake.ts`
- `src/lib/pos/offline/replay.ts`
- `src/lib/pos/offline/settlement.ts`
- `src/lib/pos/offline/review.ts`
- `src/lib/pos/offline/late.ts`
- `src/lib/pos/offline/late-chain.ts`
- `src/lib/pos/offline/sync.ts`
- `src/lib/pos/offline/cash-guard.ts`
- `src/app/api/pos/offline/actions/route.ts`
- `src/app/api/pos/offline/sync/route.ts`

Pass verified historical policy into offline order creation. Ensure `applyOrder` cannot replace ring-time policy with current restaurant configuration.

Dispatch `service.remove` explicitly before the generic order mutation branch.

Use existing `reserve`, command proof verification, action history, dependency handling, idempotent writes and deferred effects.

The removal action must reach the same locked transition used by the online route.

Resolve expected server identity and version as follows:

| Origin | Expected identity and version |
|---|---|
| Prepared existing bill without local predecessor | Verified server order ID and `baseVersion` |
| Prepared existing bill after local edits | Confirmed same-bill predecessor's server order ID and result version |
| Locally created bill | Confirmed `order.create` result or latest verified same-bill predecessor |
| Missing or unresolved predecessor | Block with `DEPENDENCY` |
| Terminally rejected predecessor | Record `PARENT_REJECTED` and preserve dependent financial evidence |

Verify predecessor tenant, branch, register, operator, client bill, command order and actual accepted result. Never substitute an arbitrary current version.

Preserve original operator identity even when recovery transport differs. A reviewer cannot impersonate the originating cashier or convert a stale action into a newly authorized removal.

Historical policy revision differences alone do not invalidate an otherwise valid command.

### 6.5 Conflict classification and durable outcome

Implement the precedence and cases in the specification's offline changed-bill contract.

The server must compare:

- Expected bill identity and version.
- Current accessible restaurant and order type.
- Open and unpaid lifecycle.
- Active split and historical issuance.
- Existing collections and independent protected attempts.
- Accepted policy identity, currency, eligible base and effective service.
- Removal state.
- Verified same-bill predecessor result.
- Relevant bill evidence that may not independently advance `updatedAt`.

Version mismatch always rejects an unrelated newer bill, even where totals happen to match.

Use specific state codes before the generic `SERVICE_CHARGE_BILL_CHANGED` fallback.

For a valid business conflict:

1. Roll back the proposed bill mutation inside the existing replay savepoint.
2. Persist the rejected or conflicted action state, stable reason code and scoped outcome evidence.
3. Record the corresponding offline action event.
4. Preserve one final disposition for identical retries.
5. Perform no successful removal activity or financial mutation.

For an actual persistence failure, including failed transactional removal activity, abort the enclosing write. Keep the original immutable action safely retryable.

Do not collapse structured domain codes into raw translated error text. Extend the existing replay error extraction to retain the stable code.

Distinguish pre-existing independent payment protection from a later same-chain dependent payment captured against the removal. Processing a valid preceding removal must not be defeated by prematurely registering its own dependent payment as an unrelated blocker. Existing independent protection must remain effective.

### 6.6 Cashier feedback and dependent collections

Display translated statuses and reason-specific information in the offline bill and queue.

| Outcome | Required presentation |
|---|---|
| Pending | Removal saved locally and awaiting synchronization |
| Confirmed | Service removal synchronized |
| Changed bill | Attempted removal amount, current service and payable, bill changed explanation |
| Already removed | Removal was completed elsewhere, current zero service |
| Active split | Undo the unpaid split before requesting a new removal |
| Payment started | Removal unavailable because invoicing or collection started |
| Protected payment | Resolve payment verification |
| Closed bill | Bill no longer open |
| Authorization denied | Permission unavailable or access changed |
| Payment conflict | Captured amount, authorized server total and review-required instruction |
| Restricted resource | Generic unavailable message without unauthorized financial details |

Where bill access remains permitted, load the authoritative server projection before further editable actions.

Retain the original command and outcome separately from the refreshed active bill. Require a fresh explicit operation with a new key for a new decision.

For captured dependent cash, credit or terminal actions:

- Preserve actual receipt, capture proof and amount.
- Upload evidence through the existing recovery path even when a parent fails.
- Prevent the dependent settlement from using an unaccepted removal.
- Route financial conflicts to existing review and payment protection.
- Preserve terminal verification, credit exposure and late-shift accounting.
- Never automatically reprice the payment, collect a difference, refund, discard evidence or create a second drawer movement.

For nonfinancial descendants of a terminally rejected removal, preserve the original chain and disposition. Do not silently apply them against the new server version.

### 6.7 Replay and recovery invariants

- A confirmed action replays its stored result without a new removal activity.
- A terminally rejected action replays its recorded refusal without another removal attempt.
- A changed command under a reused immutable identity returns `COMMAND_CHANGED`.
- A transient failure retains the original action identity.
- Current authorization gates result disclosure.
- New requests against a removed bill fail with `SERVICE_CHARGE_ALREADY_REMOVED`.
- Previously accepted online removal evidence synchronizes without originating a new removal command.
- No offline action may establish removal through a sale payload or unrelated order update.

## Validation and quickstart

These are future implementation validation steps. No runtime validation was executed during this read-only document revision.

### Fixtures

Reuse:

- `src/lib/db/test-support/restaurant-fixture.ts`
- `src/lib/db/test-support/restaurant-bill-split-fixture.ts`
- `src/lib/db/test-support/split-scenario.ts`
- `src/lib/db/test-support/offline-fixture.ts`
- `src/lib/db/test-support/offline-cash.ts`
- `src/lib/db/test-support/offline-commands.ts`
- `src/lib/db/test-support/replay-pglite.ts`

Add `src/lib/db/test-support/service-charge-fixture.ts`.

Create two tenants, multiple branches, default roles, custom-role overrides, an active shift, appropriate income and tender accounts, tax-inclusive and exclusive items and prepared register evidence.

Include invoices with and without historical service postings, independent server edits, local creation chains and protected dependent payment evidence.

### Test layers

| Layer | Coverage |
|---|---|
| Jest pure functions | Rate validation, exact rounding, eligibility, allocation, cumulative refunds and conflict classification |
| Jest component tests | Roles, permission loading/failure, dialog, pending state, conflict messages, receipts, accounting markers and translated output |
| PGlite | Schema, tenant isolation, mutation atomicity, both settlement writers, split, refunds, GL, reports and offline replay |
| Local register tests | Durable queue, cross-tab revision checks, storage failure, restart, command dependency and recovery |
| Throwaway PostgreSQL | Genuine removal versus settlement, split confirmation, payment protection, offline replay and concurrent-return races |
| Browser/manual | Eight viewport-language cases, thermal and full-page output, offline restart, recovery and accountant-visible exceptions |

### End-to-end validation

1. Enable 10% across two branches.
2. Save a KWD 10.000 dine-in order and verify KWD 11.000 payable.
3. Remove KWD 1.000 with an authorized cashier and inspect the single activity event.
4. Repeat with a default-denied waiter and a revoked cashier.
5. Settle an independent charged bill and verify the same-account typed GL line and stored invoice service line.
6. Return KWD 4.000 merchandise and reconcile KWD 0.400 reversed service.
7. Split another charged bill three ways and conserve KWD 1.000 service.
8. Prepare offline at 10%, change online policy to 15%, synchronize the captured bill and verify historical pricing.
9. Queue removal offline, restart, add merchandise and synchronize twice.
10. Repeat with an intervening server edit, split, independent removal, payment and cancellation.
11. Reject a stale removal with dependent captured cash and verify protected payment review.
12. Issue an invoice with automatic posting disabled and return KWD 4.000 food both before and after automatic posting is enabled.
13. Verify the KWD 0.400 refund, exception event and accountant-visible report marker.
14. Replay accepted operations and inject transactional failures.
15. Reconcile both tenants independently.

### Later delivery gates

The orchestrator must run all four constitutional gates after implementation and before review:

```text
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

Heavy-tier independent review, debate, findings disposition, GitHub Codex review and merge coordination remain required under `docs/pospay/PIPELINE.md` and constitution 1.1.1.

## Complexity Tracking

| Concern | Reason | Resolution |
|---|---|---|
| Generic persisted discriminator | Same-account service classification and future inventory reuse | Station 019 introduces `lineKind` on sale and GL lines |
| Non-stock service invoice lines | D4 requires durable invoice-based entitlement | Dedicated typed sale line with explicit merchandise exclusions |
| Durable removal evidence | Q6 requires traceable bill exceptions | Immutable order fields and transactional activity |
| Offline originating removal | D1 requires durable local actions and server reconciliation | Existing protected command queue with `service.remove` |
| Intervening bill changes | A stale removal can alter customer obligations | Locked version and evidence comparison with explicit refusal precedence |
| Protected dependent payments | Money may already have been captured before rejection | Preserve evidence and route through existing review |
| Missing original service posting | D4 requires a successful commercial return and visible accounting exception | Invoice-based entitlement, validated current return mapping when required, transactional marker and accountant report |
| Protected-attempt order reference | Existing attempts use JSON terms | Add a scoped reference only if validated terms cannot provide reliable protection |
| Old offline evidence | New service fields cannot be assumed present | Versioned evidence and explicit recovery behavior |

## Recorded decisions — 2026-12-19

- Confirm the provisional migration number `0185` against merge order at T074.
- Station 019 introduces generic `lineKind` with `'goods' | 'service_charge'`.
- Station 028 later extends GL classification with `'cogs_rounding_settlement'`.
- D1 permits offline removal with durable queueing, server-side audit and authoritative server conflict resolution.
- D2 restricts removal to entire unpaid, unsplit bills.
- D3 makes accepted removal permanent for the bill.
- D4 requires invoice-based service refunds despite missing historical GL posting, with audit and accountant-visible reporting.

