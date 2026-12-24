# Implementation Plan — Restaurant delivery zones, fees and branch opening hours

**Station** 5.10  
**Branch** `spec/020-delivery-zones`  
**Date** 2026-12-19  
**Specification** `specs/020-delivery-zones-hours/spec.md`  
**Tier** Heavy  
**Migration** `0187` (`drizzle/0187_restaurant_delivery_zones_hours.sql`, official PM merge-order slot after `0186_salon_payroll`; originally provisional `0185` on 2026-12-19).

## 1. Summary

Implement branch-specific named delivery areas and effective opening calendars using one server-authoritative decision module.

Integrate delivery evaluation into existing restaurant commands, single-order exceptions, kitchen submission, split confirmation, checkout and prepared-register recovery.

Preserve the established financial responsibilities of `restaurantOrders.deliveryFee`, `restaurantBillParts.deliveryFee` and `sales.deliveryFeeCharged`.

Every branch receives an encrypted register-local delivery draft workflow. The current server policy determines whether confirmation uses manual or governed commercial rules.

A successful reconnect command creates and accepts the restaurant order, records mandatory audit evidence, submits kitchen quantities and persists the successful replay result in one transaction.

Generate an immutable idempotency key when the draft is created. A matching successful replay returns the original order and kitchen result.

The plan describes proposed changes alongside existing repository integration points. The data model, API contracts and verification quickstart are embedded in this document.

## 2. Technical context

| Concern | Repository baseline |
|---|---|
| Application | Next.js `^16.4.6`, React `19.2.3`, TypeScript `^5` |
| Persistence | PostgreSQL and Drizzle ORM `^0.45.4` |
| Validation | Zod `^4.6.7` |
| Schema | `src/lib/db/schema.ts` |
| Tenant transactions | `src/lib/db/tenant-context.ts`, `src/lib/db/with-auth-tenant.ts` |
| Authorization | `src/lib/auth/roles.ts`, `src/lib/auth/permission-cache.ts`, `src/lib/auth/require-fresh-permission.ts` |
| Branch scope | `src/lib/branches/scope.ts`, `src/lib/branches/operations.ts` |
| Money | `src/lib/money/`, `src/lib/money/currencies.ts` |
| Restaurant pricing | `src/lib/pos/restaurant-bill.ts` |
| Kitchen submission | `src/lib/pos/restaurant-kitchen.ts` |
| Offline storage | IndexedDB through `src/lib/pos/offline/store.ts` |
| Offline identity | `src/lib/pos/offline/cash-guard.ts`, `offline_client_order` |
| Global locks | `docs/pospay/LOCK_ORDER.md`, extended with slot 2b |
| Testing | Jest `^30.5.2`, PGlite `0.5.16`, Testing Library |
| UI | Existing components and `@ui-sdk/react` |
| Translation | `messages/ar/`, `messages/en/` |
| Performance | Quotation p95 ≤ 500 ms with 100 active areas and 365 dated exceptions |

## 3. Constitution check

| Principle | Design requirement | Assessment |
|---|---|---|
| I. Tenant isolation | Tenant-bearing tables, explicit predicates, composite references, forced RLS, register isolation and branch restrictions | Required throughout |
| II. Money correctness | Numeric scale 3, bigint minor units, currency-specific rounding, server totals and exact settlement | Existing financial model retained |
| III. Test-backed delivery | Jest, two-tenant PGlite, fault injection and isolated PostgreSQL concurrency evidence where necessary | Test tasks defined |
| IV. Migration discipline | PM-assigned contiguous migration with transactional SQL and increasing journal timestamp | `0185` provisional |
| V. Arabic-first responsive UI | Bilingual feedback, standalone translations, viewport checks and touched-component ui-sdk migration | Included |
| VI. Production safety | No production mutation, credential handling or deployment changes | Within scope |
| VII. Spec-driven delivery | Dated owner answers, technical decisions and independent heavy review | Q1–Q6 and A01–A03 resolved |

No constitutional exception is proposed. Implementation remains subject to the independent review process and four quality gates.

## 4. Phase 0 — Repository research and design decisions

### R1. Existing restaurant transaction boundary

`src/lib/pos/restaurant-bill.ts` contains:

- `billCommand`
- `lockBill`
- `readBill`
- `priceBill`
- `acceptedLine`
- `acceptedSettlement`
- `verifyCheckout`
- `nextBillVersion`

`billCommand` already combines tenant-scoped transactions, idempotent writes and deferred effects.

Extend the existing transaction-oriented helpers. Extract reusable operations that accept the caller's tenant transaction where necessary. Avoid nested HTTP commands and independent commits.

### R2. Existing order creation supports incomplete baskets

`src/app/api/restaurant-orders/route.ts` resolves the branch, validates submitted items and creates the header.

A governed delivery may start with an incomplete basket. Minimums, full coverage and opening availability are first-commitment rules.

Persist explicit draft state for unaccepted governed orders. Retain manual online creation at non-enforcing branches.

### R3. Existing financial separation

`acceptedSettlement` adds delivery to the priced restaurant header. Checkout in `src/app/api/sales/route.ts` uses `verifyCheckout` and persists `deliveryFeeCharged`.

Supply the accepted fee to these calculations once. Preserve existing tax, tip, invoicing, return and accounting boundaries.

### R4. Existing split allocation

Reuse existing allocation and financial protections in:

- `src/lib/pos/restaurant-bill-split.ts`
- `src/lib/pos/restaurant-bill-split-apply.ts`
- `src/lib/pos/restaurant-bill-void-split.ts`
- `src/app/api/restaurant-orders/[id]/split/route.ts`

A preview remains provisional. Confirmed allocation requires the applicable accepted charge.

### R5. Existing permission infrastructure

`ROLE_PERMISSIONS` defines the permission vocabulary and `getEffectivePermissions` enumerates registered keys.

`rolePermissionOverrides.permissionKey` already accommodates `overrideDeliveryRules`.

Introduce the dedicated permission without an additional permission-storage migration.

### R6. Existing offline zero-fee representation

`src/components/pos/OfflineBills.tsx` initializes new local bills with `deliveryFee: '0'`. The existing offline cash guard can accept an apparently zero-valued delivery.

Separate unconfirmed customer delivery drafts from existing payable bills at every branch.

Explicit confirmation and fee provenance are required. A zero string alone cannot authorize collection.

### R7. Existing offline kitchen handoff

`src/lib/pos/offline/replay.ts`, `src/lib/pos/offline/sync.ts` and `src/components/restaurant/OfflineDelivery.tsx` track existing offline kitchen ticket and handoff evidence.

Preserve these semantics. Customer delivery confirmation uses its own protected outcome and does not repurpose `offlineDeliveryRequired` or existing handoff acknowledgements.

### R8. Transactional audits

`logActivityTx` in `src/lib/utils/activity-log.ts` performs transactional activity insertion.

Use it for required policy, acceptance and exception evidence. Propagate failures to the transaction boundary.

### R9. Time-zone helpers

Reuse:

- `src/lib/branches/read-timezone.ts`
- `src/lib/branches/timezone.ts`
- `src/lib/time/zoned-day-bounds.ts`
- `src/i18n/formatting.ts`

Calculate effective intervals using authoritative server instants and existing time-zone conventions.

### R10. Existing kitchen submission helper

`submitHeld` in `src/lib/pos/restaurant-kitchen.ts` derives unsent quantities, inserts `kitchenOrders` and `kitchenOrderItems`, updates the order version and returns the resulting batch.

Use this helper inside reconnect acceptance, with the same tenant transaction and authoritative stored order.

A fresh complete reconnect delivery must produce the required batch and positive submitted quantity. An unexpected empty result aborts the transaction.

`src/app/api/restaurant-orders/[id]/send/route.ts` demonstrates deferred broadcast handling. Reuse the applicable effect pattern after the complete transaction succeeds.

### R11. Existing offline identity and register locks

`src/lib/pos/offline/orders.ts` uses `lockCashIdentity`, device validation, opening resolution and `lockBranchTableBills`.

`offline_client_order` enforces uniqueness of non-null `(tenant_id, client_order_id)` on `restaurant_orders`.

Reuse these identity and ordering conventions for reconnect confirmation. Preserve ordinary financial replay independently.

### R12. Existing manual destination contract

`src/lib/validation/schemas/restaurant.ts` accepts nullable delivery address and phone fields, with bounded lengths.

`DeliveryOrderFields.tsx` supports manual fee entry. The existing Restaurant Orders creation path permits nullable manual destination fields.

Preserve those requirements at inactive branches. Apply required area, address and phone validation when governed policy enforcement is active.

## 5. Phase 1 — Data model

### 5.1 Required migration

**Migration** `drizzle/0187_restaurant_delivery_zones_hours.sql`

**Journal** `drizzle/meta/_journal.json`

**Drizzle schema** `src/lib/db/schema.ts`

Official PM merge-order slot `0187` (contiguous after `0186_salon_payroll`, with journal `when` newer than its predecessor; originally provisional `0185` on 2026-12-19).

Follow relevant patterns from:

- `drizzle/0175_restaurant_bill_split.sql`
- `drizzle/0177_sales_delivery_fee_charged.sql`
- `drizzle/0179_restaurant_delivery_split.sql`

The migration must run inside the existing startup migration transaction. Do not introduce independent `BEGIN` or `COMMIT`.

Preserve applied migration files. Avoid historical repricing or inferred area backfills.

### 5.2 Configuration tables

#### `restaurant_delivery_policies`

One policy per tenant and branch.

| Field | Proposed type | Constraint |
|---|---|---|
| `tenant_id` | UUID | Required |
| `branch_id` | UUID | Required tenant-scoped branch reference |
| `is_active` | Boolean | Required, default false |
| `revision` | Integer | Required, positive |
| `weekly_hours` | JSONB | Validated seven-day calendar when published |
| `activated_at` | Timestamp with time zone | Nullable until activation |
| `updated_by` | UUID | Authenticated tenant user |
| `updated_at` | Timestamp with time zone | Required |

Primary or unique key on `(tenant_id, branch_id)`.

Increment the server-controlled revision on every successful configuration change.

Allow incomplete preparation while inactive. Publish a complete, validated replacement atomically for an active policy.

Retain the policy row after deactivation so subsequent configuration and delivery decisions continue to share a stable lock target.

#### `restaurant_delivery_areas`

| Field | Proposed type | Constraint |
|---|---|---|
| `id` | UUID | Stable identifier |
| `tenant_id` | UUID | Required |
| `branch_id` | UUID | Required |
| `name_ar` | Text | Trimmed, nonblank, proposed maximum 120 characters |
| `name_en` | Text | Trimmed, nonblank, proposed maximum 120 characters |
| `normalized_name_ar` | Text | Server-derived canonical identity |
| `normalized_name_en` | Text | Server-derived canonical identity |
| `fee` | Numeric(14,3) | Required, nonnegative |
| `minimum_order` | Numeric(14,3) | Nullable, nonnegative |
| `free_delivery_from` | Numeric(14,3) | Nullable, nonnegative and at least the minimum when both exist |
| `is_active` | Boolean | Required |
| `updated_at` | Timestamp with time zone | Required |

Use tenant- and branch-scoped parent references.

Create partial unique indexes for active normalized names per branch. Normalize Unicode, trim, collapse repeated whitespace and apply appropriate case folding.

Preserve original labels. Avoid aggressive Arabic spelling normalization that merges distinct owner-defined names.

Deactivate historic areas instead of removing accepted-order references.

#### `restaurant_delivery_calendar_exceptions`

| Field | Proposed type | Constraint |
|---|---|---|
| `tenant_id` | UUID | Required |
| `branch_id` | UUID | Required |
| `local_date` | Date | Required Gregorian date |
| `hours` | JSONB | Validated closure, continuous day or replacement periods |
| `updated_at` | Timestamp with time zone | Required |

Unique key on `(tenant_id, branch_id, local_date)`.

Calendar payload examples:

```json
{
  "mode": "periods",
  "periods": [
    { "open": "10:00", "close": "15:00" },
    { "open": "17:00", "close": "23:00" }
  ]
}
```

```json
{ "mode": "closed" }
```

```json
{ "mode": "all_day" }
```

Validate cross-day overlaps, adjoining intervals and dated replacement semantics before publication.

### 5.3 Restaurant order changes

Extend `restaurantOrders` in `src/lib/db/schema.ts`.

| Proposed field | Type | Purpose |
|---|---|---|
| `deliveryPolicyState` | Nullable text | `draft`, `accepted`, `manual` or an explicitly protected rollout state |
| `deliveryAreaId` | Nullable UUID | Selected covered area |
| `deliveryAreaName` | Nullable text | Historical label or uncovered destination |
| `deliveryAcceptedAt` | Nullable timestamp with time zone | Authoritative server instant |
| `deliveryPolicyRevision` | Nullable integer | Applied policy revision where applicable |
| `deliveryDecisionRevision` | Integer | Monotonic decision version |
| `deliveryEligibleAmount` | Nullable numeric(14,3) | Accepted merchandise basis |
| `deliveryBaseFee` | Nullable numeric(14,3) | Applicable configured fee |
| `deliveryMinimumOrder` | Nullable numeric(14,3) | Applicable minimum |
| `deliveryFreeFrom` | Nullable numeric(14,3) | Applicable free threshold |
| `deliveryOrdinaryFee` | Nullable numeric(14,3) | Ordinary calculated fee |
| `deliveryDecision` | Nullable JSONB | Bilingual labels, interval, zone, currency and exception context |
| `deliveryDraftConfirmation` | Nullable JSONB | Immutable successful reconnect result, request binding and original kitchen submission evidence |

Retain existing:

- `deliveryAddress`
- `deliveryPhone`
- `deliveryNotes`
- `deliveryFee`
- `deliveryStatus`
- `clientOrderId`
- `originDeviceId`
- `updatedAt`

The existing `deliveryFee` remains the final applicable charge. An unaccepted governed draft uses a null final fee with explicit state checks throughout serializers and settlement consumers.

Apply a tenant- and branch-scoped area foreign key. Enforce valid state and acceptance-field combinations.

#### Historical boundary and mixed-version writes

Use an additive schema change that distinguishes existing rows from omitted state on future inserts.

The proposed approach adds nullable rollout evidence for existing rows and establishes a protected default for subsequently inserted unclassified deliveries. Current writers explicitly assign their state.

- Existing genuine historical deliveries retain their established terms.
- Every new delivery writer supplies an explicit applicable state.
- New governed orders start as `draft`.
- New online manual orders are explicitly classified as `manual`.
- A confirmed register draft records accepted governed or manual terms.
- Unclassified new deliveries cannot obtain the historical exemption.
- Service-type changes must classify delivery state server-side.
- No client may supply an authoritative acceptance state, historical marker or acceptance instant.

Verify the migration-time distinction and all older writer behaviour before enabling policy activation or universal draft deployment.

### 5.4 Durable reconnect identity

Use one immutable UUID generated during local draft creation as both the local `clientOrderId` and the reconnect `Idempotency-Key`.

The server derives tenant scope from trusted authentication and validates that the key, draft identity and register binding agree.

Reuse `offline_client_order` as the durable order uniqueness constraint.

Persist the original successful result on the accepted restaurant order in `deliveryDraftConfirmation`, containing at least:

- Confirmation operation identifier and schema version.
- Draft key and originating device and profile binding.
- Accepted local revision and canonical request fingerprint.
- Restaurant order ID and number.
- Original accepted order version.
- Currency, eligible amount, final fee and amount due as canonical decimal strings.
- Original kitchen batch ID.
- Original submitted quantity and sufficient line-level correlation to verify the submitted work.
- Confirmation and submission timestamps.
- Successful `sent` state.
- Decision and exception references where applicable.

The normal order's monetary columns remain authoritative for subsequent financial operations. The immutable reconnect result supports faithful replay of the original confirmation even after later authorized changes.

Preserve the durable identity throughout the supported draft recovery lifetime. Ordinary request-cache expiry must not remove the duplicate guard.

If repository lifecycle inspection identifies a path that can physically remove a confirmed order while its draft may still be retried, that path must retain a durable scoped confirmation identity before deletion or prohibit that deletion. Verify this during rollout inventory.

### 5.5 Audit persistence

Reuse `activityLogs` and `logActivityTx`.

Use distinct operations:

- `delivery.policy.publish`
- `delivery.policy.activate`
- `delivery.policy.deactivate`
- `delivery.accept`
- `delivery.exception`

Suggested exception event representation:

- `action = 'update'`
- `entityType = 'restaurant_order'`
- `entityId = order.id`
- `userId = authenticated actor`
- `metadata.operation = 'delivery.exception'`

Metadata includes branch, decision revision, exception types, currency, previous fee, final fee, reason and rule-specific evidence.

For `MINIMUM_NOT_MET`, record eligible merchandise, configured minimum and shortfall explicitly.

Use canonical decimal strings for monetary metadata.

Combine acceptance and exception evidence in the committing transaction. Reconnect audit failure also rolls back kitchen submission.

Use command identity and protected decision revision to guarantee one successful exception event per grant.

Preserve `viewActivityLogs` and the existing company-screen restriction in `src/app/api/activity-logs/route.ts`. Do not expose reasons through ordering, kitchen, customer receipt or ordinary delivery projections.

### 5.6 Tenant and branch isolation

For all new tenant tables:

- Require `tenant_id`.
- Use composite tenant and branch references.
- Enable and force RLS.
- Apply tenant policies using `app.tenant_id`.
- Apply restrictive branch policies following `pospay_branch_scope_all()` and `pospay_branch_scope_ids()`.
- Grant only required operations to `app_user`.
- Add indexed scoped lookups.
- Explicitly filter by tenant and branch in application queries.

Update:

- `src/lib/branches/scope-coverage.ts`
- `src/lib/branches/handler-enumeration.ts` where required
- `src/lib/validation/tenant-references.ts` where applicable
- `src/lib/billing/delete-tenant.ts`
- Migration replay and tenant deletion fixtures

Validate customer, item, modifier, area, user, order, device, profile, opening and warehouse references before use.

A successful draft-key lookup must honor current authorization and stored originating scope.

### 5.7 Migration impact

| Change | Migration |
|---|---|
| Configuration tables and indexes | `0185` |
| Order acceptance and historical evidence columns | `0185` |
| Durable reconnect result on the restaurant order | `0185` |
| Rollout classification protection | `0185` |
| RLS, grants and composite references | `0185` |
| Dedicated permission key | Existing permission storage |
| Activity events | Existing activity log storage |
| Draft-to-order uniqueness | Existing `offline_client_order` |
| Split fee and sale evidence | Existing columns |
| Register-local draft store | Separate IndexedDB upgrade |

The migration must preserve historical financial records without repricing.

## 6. Phase 1 — Shared calculation and delivery decisions

### 6.1 Proposed files

| File | Responsibility |
|---|---|
| `src/lib/pos/delivery/types.ts` | Policy, quotation, acceptance, exception and reconnect contracts |
| `src/lib/pos/delivery/calc.ts` | Exact minimum, shortfall, threshold, fee and amount calculations |
| `src/lib/pos/delivery/hours.ts` | Effective calendar and cutoff evaluation |
| `src/lib/pos/delivery/coverage.ts` | Area matching and normalization |
| `src/lib/pos/delivery/policy.ts` | Scoped policy access, serialization and atomic publication |
| `src/lib/pos/delivery/decision.ts` | Ordered common and governed rule evaluation |
| `src/lib/pos/delivery/acceptance.ts` | Transactional acceptance, historical evidence and mutation guards |
| `src/lib/pos/delivery/access.ts` | Effective actor authorization |
| `src/lib/pos/delivery/audit.ts` | Transactional audit construction and privacy filtering |
| `src/lib/pos/delivery/confirm-draft.ts` | Register confirmation orchestration, durable success replay and kitchen submission |
| `src/lib/validation/schemas/restaurant-delivery.ts` | Strict policy, quotation, exception and confirmation schemas |

Pure calculation may be shared for provisional display. The server remains authoritative.

### 6.2 Money calculation

Reuse:

- `src/lib/money/index.ts`
- `src/lib/money/money.ts`
- `src/lib/money/currencies.ts`
- `src/lib/pos/restaurant-bill.ts`

`acceptedLine` resolves modifier pricing. Do not add modifiers twice.

Derive eligible merchandise from the exact applicable `priceBill` merchandise subtotal less authorized merchandise discount.

Return currency, eligible amount, minimum, shortfall, base fee, free threshold, qualification, ordinary fee, final fee and amount due.

Use `toMinor`, `fromMinor`, `addMoney`, `subMoney`, `compareMoney`, `compareMoneyExact`, `toDbAmount` and existing exact helpers.

Reject excessive input precision before normalization conceals it.

Keep unknown, provisional zero, confirmed zero and confirmed positive fees distinguishable.

For an approved minimum waiver:

1. Calculate the original eligibility and exact shortfall.
2. Retain the failed minimum as evidence.
3. Apply `MINIMUM_NOT_MET` only when explicitly granted.
4. Calculate ordinary pricing without manufacturing threshold eligibility.
5. Apply a separately authorized `FEE_CHANGE` if present.
6. Persist all applicable evidence within the same decision.

Manual pricing validates the authorized charge and computes the existing restaurant total without applying inactive area economics.

### 6.3 Hours calculation

Inputs:

- Published weekly calendar.
- Applicable dated replacements.
- Effective IANA time zone.
- Server-controlled decision instant.

Algorithm:

1. Resolve local date and previous-date carryover.
2. Expand weekly and dated periods to actual instants.
3. Apply dated replacements and truncate conflicting incoming service.
4. Validate and merge adjoining intervals.
5. Locate the continuous containing interval.
6. Subtract 30 elapsed minutes from its closing instant.
7. Return open, cutoff, closed or unavailable.
8. Supply the next known acceptance window for refusal presentation.

Use time-zone-aware local boundaries.

Handle continuous weekly service without artificial midnight closure. Inspect indexed future exceptions when determining the next genuine closing boundary.

Use bounded evaluation of repeating weekly structures and indexed date ranges. All-closed configurations must terminate with an explicit no-opening result.

An unresolved local boundary cannot establish governed availability.

### 6.4 Decision and acceptance protocol

The evaluator returns:

- Applicable policy mode.
- Decision outcome and refusal code.
- Resolved branch and policy revision.
- Currency, eligible amount and charge details.
- Applicable interval, cutoff and closing information.
- Required exception types.
- Quotation fingerprint.
- Expected persisted order version where applicable.

Bind quotation evidence to relevant scope, basket, destination, currency, commercial components, policy mode, revision and order or draft identity.

A quotation remains advisory. Re-evaluate current conditions at first commitment.

For every first commitment:

1. Authenticate, establish scope and enforce operation permissions.
2. Resolve the relevant branch without acquiring a later-order lock prematurely.
3. Acquire applicable locks in the order specified in §6.5.
4. Lock and recheck an existing order where applicable.
5. Revalidate scope, type, version, pending attempts and protected financial evidence.
6. Resolve authoritative merchandise and destination.
7. Sample authoritative time after relevant lock waits.
8. Apply common rules and the current policy's applicable rules.
9. Apply explicitly authorized exceptions.
10. Compare reviewed commercial evidence with current terms.
11. Persist accepted terms and mandatory audit evidence.
12. Perform the requested business operation in the same transaction.
13. Flush permitted external effects only after commit.

Reconnect confirmation extends this sequence under §8.6 and §10.5.

An unchanged accepted order uses its stored terms. A proposed replacement preserves the original commitment until the new decision succeeds.

### 6.5 Concurrency and global lock order

The following lock placement was approved by the PM on 2026-12-19.

Update `docs/pospay/LOCK_ORDER.md` in the implementation PR.

| Slot | Lock |
|---|---|
| 1 | Applicable `pos_opening_entries` shift lock |
| 2 | POS branch-bills transaction advisory lock |
| **2b** | Branch delivery policy row, or parent `branches` row while no policy exists |
| 3 | Existing salon service-deposit advisory lock where applicable |
| 4 | `restaurant_orders`, `sales_orders` |
| 5 onward | Existing global work-order, sale, user, customer, gift-card, counter, stock, usage and ledger ordering |

The new order-list entry must describe the delivery policy row of the branch, `FOR SHARE` on acceptance and `FOR UPDATE` on configuration, or the `branches` row when no policy row exists yet.

Add a corresponding **Why** bullet explaining that the delivery decision determines whether the entire order may be accepted. It therefore precedes order, customer, document-counter and GL locks.

Update the corresponding lock-order comment beside `loadSimpleKinds` in `src/lib/validation/tenant-references.ts` and relevant verified paths.

#### Existing policy

- Acquire the scoped policy row `FOR SHARE` before evaluating a new acceptance.
- Configuration writers acquire that row `FOR UPDATE` before changing activation, areas, hours or revision.
- Hold the applicable lock through transaction completion.
- All child configuration mutations follow the same policy lock.
- Configuration publication uses slot 2b only for this global business-lock chain. It must not lock restaurant orders or acquire later order, customer, counter or GL locks.

#### Missing policy

A missing row cannot be locked.

1. Attempt the scoped policy lookup using the required lock mode.
2. If absent, lock the scoped parent branch `FOR SHARE` for acceptance or `FOR UPDATE` for first configuration creation.
3. Re-read the policy after acquiring the parent lock.
4. If a row appeared during the wait, acquire the corresponding policy lock and use the authoritative row.
5. If still absent, acceptance may apply the manual workflow under the held parent share lock. Configuration may create the first policy under the held parent update lock.

When both parent and policy locks are needed, acquire the parent before the newly observed policy. Avoid a reverse dependency.

Keep the row after deactivation.

#### Existing order writers

Some handlers currently call `lockBill` before determining delivery requirements. Introduce a scoped, non-locking branch and type lookup where necessary.

Take applicable earlier locks, acquire slot 2b and then `lockBill`. Revalidate the stored order branch, type, version and protected state after locking.

If the initial lookup no longer describes the locked order, fail with a safe conflict or restart from the beginning under the correct lock sequence.

An existing operation that needs no new delivery decision must not acquire slot 2b late after taking an order lock.

#### Offline identity and device ordering

Preserve existing offline identity and device prerequisites:

1. Acquire `lockCashIdentity` for the tenant and stable client order identity before the device and business rows, consistent with `cash-guard.ts`.
2. Validate and lock the prepared device where required.
3. Acquire the applicable opening and branch-bills locks.
4. Acquire delivery slot 2b.
5. Continue through the existing global order.

Do not request the offline identity lock after acquiring a business row held by an existing offline writer.

#### Required regression

Test acceptance versus configuration publication versus an existing order writer, using existing-policy and initially missing-policy fixtures.

Use independent transaction barriers and bounded completion. Verify:

- No `40P01`.
- No lock timeout or indefinitely blocked participant.
- No mixed configuration revision.
- No stale manual acceptance after a winning activation.
- No duplicate kitchen or financial effects.
- Expected version conflict or legitimate serialization.

Use PGlite for deterministic protocol and persistence coverage. Use an isolated local `*.pg.test.ts` for the independent row-lock race PGlite cannot reproduce.

### 6.6 Mutation classification

| Mutation | Decision |
|---|---|
| Incremental unaccepted draft edit | Save draft, invalidate stale quotation |
| Park, resume or preview | No new commitment |
| First online commitment | Evaluate current applicable rules |
| First local draft confirmation | Evaluate current applicable rules and submit kitchen work atomically |
| Unchanged accepted completion | Preserve accepted terms |
| Destination replacement or additional obligation | Require fresh applicable decision before committing changes |
| Reduction, withdrawal or legitimate correction | Preserve established kitchen and financial controls. Do not silently increase delivery fees. |
| Authorized governed fee change | Require `FEE_CHANGE`, reason, fresh authorization and eligible financial state |
| Minimum waiver | Require `MINIMUM_NOT_MET`, reason and original shortfall evidence |
| Delivery to permitted non-delivery type before commitment | Clear active delivery terms and charge |
| Existing issued or protected evidence | Preserve current financial restrictions |
| Successful reconnect replay | Return original result without further order mutation or kitchen work |

## 7. Phase 1 — Permissions

### 7.1 Permission declaration

Update `src/lib/auth/roles.ts`:

- Register `ROLE_PERMISSIONS.overrideDeliveryRules` with `owner` and `manager` defaults.
- Add it to the Restaurant group in `PERMISSION_CATEGORIES`.
- Add an English entry to `PERMISSION_LABELS`.
- Preserve ordinary owner semantics.
- Keep the key grantable to eligible roles.

Add the restaurant module mapping in `src/lib/auth/require-fresh-permission.ts`.

Verify existing override, escalation, membership and reset behaviour through:

- `src/lib/auth/permission-cache.ts`
- `src/lib/auth/fresh-role-grant.ts`
- `src/app/api/role-permissions/route.ts`
- `src/app/api/role-permissions/reset/route.ts`
- `src/app/api/custom-roles/route.ts`
- `src/app/api/custom-roles/[id]/route.ts`
- `src/lib/validation/schemas/role-permissions.ts`

### 7.2 Effective permission API

Extend `src/app/api/role-permissions/effective/route.ts`.

Retain:

- `permissions`
- `allowedOrderTypes`
- `canDispatchDelivery`
- Existing HTTP 503 behaviour for unavailable permission overrides.

Add server-derived `canConfigureDelivery` and `canOverrideDelivery`.

Configuration requires effective owner or manager status and applicable restaurant management authority.

Exception capability combines effective delivery eligibility, order-taking authority and `overrideDeliveryRules`.

Each route independently enforces branch access.

### 7.3 Client hooks

Update:

- `src/hooks/useEffectivePermissions.ts`
- `src/hooks/usePermission.ts`

Provide `useCanConfigureDelivery` and `useCanOverrideDelivery`.

Use the resolved permission state and server capabilities. Preserve `useCanDispatchDelivery`.

Sensitive controls must fail closed when:

- Loading.
- The map is missing or stale.
- Refresh fails or returns HTTP 503.
- Tenant or user identity changes.
- The server omits the applicable capability.

Track failure explicitly where the existing hook retains a previous successful map after a failed refresh.

### 7.4 Server authorization

Use existing helpers where applicable:

- `sessionEffectiveRole`
- `canTakeOrderType`
- `canActOnStoredOrderType`
- `canRoleHandleOrderType`
- `requireFreshPermission`

Check current membership and underlying operation authority inside the relevant transaction.

A cashier may receive an explicit exception grant. A waiter remains unable to take a delivery.

Use the authenticated approving actor. A client-submitted manager ID cannot grant approval.

Reconnect requires current register and kitchen submission authority. Preserve dispatch-only capability independently.

### 7.5 Permission administration UI

Update:

- `src/app/c/[slug]/settings/role-permissions/page.tsx`
- `messages/ar/settings.json`
- `messages/en/settings.json`

Register the translation in `PERMISSION_LABEL_KEYS`.

Verify search, role overrides, custom inheritance, revocation, reset and unavailable resolution.

## 8. Phase 1 — API contracts

### 8.1 Proposed routes

| Method | Route | Purpose |
|---|---|---|
| GET | `/api/branches/[id]/delivery-policy` | Read administrative configuration |
| PUT | `/api/branches/[id]/delivery-policy` | Save or publish scoped configuration with expected revision |
| GET | `/api/restaurant-orders/delivery-areas` | Obtain authorized ordering-area choices and policy mode |
| POST | `/api/restaurant-orders/delivery-quote` | Evaluate a draft or proposed basket without side effects |
| POST | `/api/restaurant-orders/[id]/confirm-delivery` | Confirm an online server draft with optional authorized exceptions |
| POST | `/api/pos/offline/delivery-drafts/confirm` | Revalidate a register draft and atomically accept and submit it, or recover its successful result |

Routes use the corresponding `src/app/api/` directory and `route.ts`.

Use authenticated restaurant context, strict Zod validation and established error contracts.

Require operation-appropriate idempotency keys for mutations.

### 8.2 Configuration contract

The administrative response contains branch identity, effective time zone, activation state, revision, areas, weekly calendar and dated replacements.

Monetary values use canonical decimal strings.

PUT supplies the expected revision and proposed complete configuration. Resolve scope from the authenticated session and route.

Take slot 2b under §6.5, verify all references and update the policy, children, revision and audit atomically.

### 8.3 Ordering-area contract

Return necessary area choice and provisional pricing data only.

Resolve the branch through the stored order or existing opening, shift and permitted default workflow.

An inactive branch receives the manual pricing mode without an enforced area selection.

Exclude administrative metadata, unpublished tariffs and exception reasons.

### 8.4 Quotation contract

Example eligible decision:

```json
{
  "outcome": "ELIGIBLE",
  "policyMode": "governed",
  "currency": "KWD",
  "eligibleAmount": "6.000",
  "ordinaryFee": "0.750",
  "deliveryFee": "0.750",
  "amountDue": "6.750",
  "policyRevision": 8,
  "timeZone": "Asia/Kuwait",
  "cutoffLocal": "22:30",
  "closingLocal": "23:00",
  "quoteFingerprint": "opaque-server-value"
}
```

Example minimum refusal:

```json
{
  "outcome": "REJECTED",
  "code": "DELIVERY_MINIMUM_NOT_MET",
  "currency": "KWD",
  "eligibleAmount": "2.500",
  "minimum": "3.000",
  "shortfall": "0.500"
}
```

For persisted drafts, calculate from authorized saved merchandise. For proposed baskets, load authoritative catalogue, modifier and discount evidence.

Never trust client totals, eligible amounts or active area prices.

### 8.5 Confirmation and exception contract

An ordinary online confirmation contains:

- `expectedUpdatedAt`
- Destination
- Quotation fingerprint
- Reviewed delivery fee
- Relevant confirmed basket evidence

Example independent minimum waiver:

```json
{
  "types": ["MINIMUM_NOT_MET"],
  "reason": "Approved delivery for a regular customer"
}
```

Example combined authorization:

```json
{
  "types": ["MINIMUM_NOT_MET", "FEE_CHANGE"],
  "reason": "Approved customer service exception",
  "newFee": "0.250"
}
```

The server derives actor, scope, previous fee, minimum, eligible amount, shortfall and timestamp.

Reject inconsistent types, irrelevant fee inputs, missing required replacement fees and missing reasons.

Return the accepted projection or a structured refusal. Exclude detailed audit reasons from normal order responses.

### 8.6 Register confirmation contract

The request binds:

- Immutable draft-created `Idempotency-Key`.
- Matching `clientOrderId`.
- Local revision.
- Authorized device and register partition.
- Opening, profile and warehouse context.
- Destination and merchandise.
- Original pricing evidence and fee provenance.
- Manual fee where applicable.
- Provisional fee or explicit null.
- Previously reviewed quotation fingerprint where required.
- Optional fresh online exception authorization.

The server enforces the common and governed rules in spec FR-038.

#### Changed quotation

```json
{
  "outcome": "FEE_CHANGED",
  "previousFee": "0.750",
  "deliveryFee": "1.000",
  "previousTotal": "6.750",
  "amountDue": "7.000",
  "currency": "KWD",
  "changedComponents": ["deliveryFee"],
  "quoteFingerprint": "opaque-server-value"
}
```

Return `previousFee: null` for unknown previous pricing.

Use the same outcome for other payable quotation changes, with explanatory `changedComponents`.

This response creates no order, kitchen batch or terminal successful idempotency record.

#### Successful acceptance and submission

```json
{
  "outcome": "CONFIRMED",
  "clientOrderId": "11111111-1111-4111-8111-111111111111",
  "orderId": "22222222-2222-4222-8222-222222222222",
  "orderNo": "RO-1042",
  "currency": "KWD",
  "deliveryFee": "0.750",
  "amountDue": "6.750",
  "acceptedAt": "2026-12-19T09:30:00.000Z",
  "updatedAt": "2026-12-19T09:30:00.001Z",
  "kitchen": {
    "state": "sent",
    "batchId": "33333333-3333-4333-8333-333333333333",
    "sentQuantity": 2
  }
}
```

`CONFIRMED` requires a committed kitchen result. Missing batch identity or inconsistent submitted quantities abort the transaction.

#### Rejection

```json
{
  "outcome": "REJECTED",
  "code": "DELIVERY_PREP_CUTOFF",
  "cutoffLocal": "22:30",
  "closingLocal": "23:00",
  "timeZone": "Asia/Kuwait"
}
```

Include applicable recovery details without unauthorized disclosure.

#### Idempotency semantics

Generic request-level caching must not permanently consume the draft key for a noncommitting quotation review or rejection.

Use dedicated durable success handling for this operation:

1. Validate request identity and authorized scope.
2. Serialize by the stable tenant and draft identity.
3. Inspect any existing accepted order and immutable successful confirmation.
4. Return a matching authorized success immediately.
5. Reject incompatible reuse of a committed identity.
6. If no success exists, evaluate the current draft revision and commercial evidence.
7. Permit a legitimate corrected or reviewed revision under the same still-uncommitted draft key.
8. Persist the original success atomically with acceptance and submission.

Preserve the exact pending request for uncertain-outcome retries. A later revision is permitted only after the preceding attempt is known not to have committed.

If the general `runIdempotentWrite` implementation stores noncommitting responses or rejects reviewed revisions, use an operation-specific transaction adapter with the same authorization standards and durable order identity. Do not weaken ordinary command idempotency.

### 8.7 Error handling

Reuse:

- `src/lib/errors/catalogue.ts`
- `src/lib/errors/contract.ts`
- `src/lib/errors/message-keys.ts`
- `src/lib/errors/response.ts`
- `src/lib/pos/refusal.ts`
- `src/lib/pos/restaurant-bill.ts`
- `messages/ar/errors.json`
- `messages/en/errors.json`

| HTTP status | Use |
|---|---|
| 400 | Invalid amount, configuration, required fields or scheduling request |
| 401 | Missing authentication |
| 403 | Missing operation or exception authority |
| 404 | Inaccessible or missing resources under existing concealment rules |
| 409 | Version conflict, incompatible committed identity, invalid state or commercial refusal |
| 503 | Temporarily unavailable authoritative configuration, permission or technical dependency |

Preserve existing financial refusal conventions.

Structured business outcomes may use authenticated transport success. Only `CONFIRMED` with valid committed submission evidence establishes success.

Timeouts, interrupted connections and ambiguous server failures require reconciliation.

## 9. Existing integration points

### 9.1 Restaurant order APIs

| Existing path | Required integration |
|---|---|
| `src/app/api/restaurant-orders/route.ts` | Resolve branch, classify new delivery state and expose safe projections |
| `src/app/api/restaurant-orders/[id]/route.ts` | Guard service changes, header updates, closing, completion, dispatch and split-fee edits |
| `src/app/api/restaurant-orders/[id]/items/route.ts` | Invalidate quotations and evaluate increased obligations |
| `src/app/api/restaurant-orders/[id]/items/[itemId]/route.ts` | Apply revision and correction rules |
| `src/app/api/restaurant-orders/[id]/send/route.ts` | Establish applicable eligibility before existing online `submitHeld` |
| `src/app/api/restaurant-orders/[id]/resume/route.ts` | Restore accepted evidence without repricing |
| `src/app/api/restaurant-orders/[id]/split/route.ts` | Preserve previews and confirm before allocation |
| `src/app/api/sales/route.ts` | Guard checkout and preserve charged fee, returns and accounting |
| `src/app/api/sales/[id]/route.ts` | Preserve invoice-specific fee evidence and return signs |

Update strict request handling in:

- `src/lib/validation/schemas/restaurant.ts`
- `src/lib/validation/schemas/sales.ts`
- `src/lib/validation/schemas/offline-pos.ts`

Check schemas accepting only `expectedUpdatedAt`, sale request normalization and prohibited scheduling inputs that permissive validation might otherwise strip.

Preserve restricted dispatch mutation fields.

### 9.2 Payment, kitchen and split

Ensure acceptance runs before irreversible commitment in:

- `src/lib/pos/restaurant-bill.ts`
- `src/lib/pos/restaurant-kitchen.ts`
- `src/lib/pos/restaurant-bill-split.ts`
- `src/lib/pos/restaurant-bill-split-apply.ts`
- `src/lib/pos/payment-attempts.ts`
- `src/lib/pos/split-terminal.ts`
- `src/app/api/pos/payment-attempts/route.ts`

Trace terminal preparation and payment attempts before provider initiation.

`settleKitchen` can submit held quantities during settlement. Ensure it sees the reconnect batch's already submitted quantities and cannot duplicate them.

Preserve dispatch-only authority for eligible roles independently of order taking.

### 9.3 Online command recovery

Update:

- `src/lib/pos/restaurant-queue.ts`
- `src/lib/pos/checkout-intent.ts`
- `src/lib/pos/restaurant-open-orders.ts`

Extend recognized recovery paths and validate confirmation responses without widening unrelated path acceptance.

Persist pending online command identities before submission.

Keep detailed exception reasons out of ordinary diagnostic output and unnecessary browser storage.

## 10. Offline register design

### 10.1 Local storage

Add `src/lib/pos/offline/delivery-drafts.ts`.

Upgrade `src/lib/pos/offline/store.ts` from IndexedDB version 1 to version 2 with an isolated `deliveryDrafts` object store.

Preserve `actions`, `bills`, `receipts`, `allowances` and existing financial evidence.

Reuse:

- `src/lib/pos/offline/crypto.ts`
- `src/lib/pos/offline/store.ts`
- `src/lib/pos/offline/authority.ts`
- `src/lib/pos/offline/local.ts`

Generate the draft key once before the first durable save. Use it as `clientOrderId` and retain it through edits, review, retries and reconciliation.

Key records by complete existing register partition and immutable draft identity.

Persist encrypted payload, local revision, provisional pricing provenance, status, reviewed quotation, exact pending request where applicable and successful mapping.

Preserve storage budget checks, writer ownership, compare-and-set revision handling and durable IndexedDB transaction completion.

Avoid plaintext local storage of customer addresses, contact details and exception reasons.

### 10.2 Draft states

```text
DRAFT_LOCAL
  → REVALIDATING
      → CONFIRMED_SENT
      → AWAITING_FEE_CONFIRMATION
      → REJECTED
      → RETRY_PENDING

AWAITING_FEE_CONFIRMATION
  → REVALIDATING
  → DRAFT_LOCAL
  → DISCARDED

REJECTED
  → DRAFT_LOCAL
  → REVALIDATING
  → DISCARDED

RETRY_PENDING
  → REVALIDATING
  → CONFIRMED_SENT

CONFIRMED_SENT
  → Open existing server order
```

`CONFIRMED_SENT` is terminal for the original draft operation.

A pre-submission storage or network failure may return to editable local state when no request could have reached the server.

An unknown submitted outcome requires reconciliation. Block material editing, service conversion, discard and replacement while commitment remains uncertain.

Preserve the original request and key until the server establishes its outcome.

Persist a durable local success mapping before retiring the pending draft payload. A restart must recover the successful order number and sent state.

### 10.3 Offline snapshot

Extend:

- `src/lib/pos/offline/snapshot.ts`
- `src/lib/pos/offline/local.ts`
- `src/lib/pos/offline/queue.ts`

Include a minimal scoped snapshot projection containing:

- Known policy activation and revision.
- Selectable area labels and provisional tariff inputs where applicable.
- Explicit manual pricing mode when known.
- Confirmed delivery evidence for existing orders.
- Currency and time-zone display information.
- Existing `allowedOrderTypes`.

Avoid exposing administrative configuration or exception audit reasons.

Snapshots support provisional display. Every new offline delivery remains a draft regardless of cached activation.

Older snapshots must never manufacture confirmed eligibility or a confirmed zero charge.

### 10.4 Local operation guards

Update:

- `src/components/pos/OfflineBills.tsx`
- `src/components/pos/OfflinePayment.tsx`
- `src/components/pos/OfflineQueue.tsx`
- `src/components/pos/OfflineLock.tsx`
- `src/lib/pos/offline/queue.ts`
- `src/lib/pos/offline/cash.ts`
- `src/lib/pos/offline/terminal.ts`
- `src/lib/pos/offline/credit.ts`

Prevent every new local delivery draft from entering:

- Ordinary `order.create` as a committed delivery.
- `kitchen.send` or offline kitchen handoff.
- `prepareCash`.
- `prepareTerminal`.
- Credit charging.
- Receipt generation.
- Confirmed split or dispatch.

Guard underlying operations as well as UI controls.

Keep estimated and unknown fees separate from accepted `LocalBill.deliveryFee`.

Preserve existing eligible offline settlement of unchanged confirmed zero-fee deliveries using explicit accepted-state evidence.

### 10.5 Reconnection transaction

Integrate the authenticated synchronization lifecycle through:

- `src/lib/pos/offline/sync.ts`
- `src/lib/pos/offline/device.ts`
- `src/lib/pos/offline/orders.ts`
- `src/lib/pos/offline/cash-guard.ts`
- `src/lib/pos/offline/replay.ts`
- `src/lib/pos/offline/settlement.ts`
- `src/lib/pos/delivery/confirm-draft.ts`
- `src/components/pos/OfflineQueue.tsx`

#### Client sequence

1. Verify current session, partition and writer ownership.
2. Durably persist `REVALIDATING`, immutable identity, local revision and exact submitted request.
3. Submit the authenticated reconnect command.
4. Recheck active partition before applying a response.
5. Apply only a result matching the pending identity and revision.
6. Persist `CONFIRMED_SENT`, commercial review, rejection or pending recovery.
7. Keep unrelated payment evidence synchronization independent.

Do not allocate ordinary offline command sequence numbers to draft-only edits.

#### Server sequence

1. Authenticate and validate the register identity and draft-key binding.
2. Enter one tenant transaction with deferred effects.
3. Acquire the existing offline identity and register prerequisites.
4. Resolve any existing successful confirmation with scoped authorization.
5. Return a matching original result without a new decision or additional effects.
6. For a new commitment, validate current opening, profile, branch, actor and underlying kitchen authority.
7. Acquire applicable locks through slot 2b before order or counter operations.
8. Resolve the current active or manual policy mode.
9. Validate merchandise, references, common requirements and applicable governed rules.
10. Return commercial review or rejection without committed order effects when required.
11. Create and price the restaurant order using established order helpers and stable client identity.
12. Persist applicable accepted terms, original charge and required exception and acceptance audits.
13. Call `submitHeld` in the same transaction.
14. Verify the batch, expected submitted quantities and resulting order version.
15. Persist the durable original confirmation result on the order.
16. Commit once.
17. Flush the branch-scoped kitchen notification and relevant order updates after commit.
18. Return `CONFIRMED` with the original sent evidence.

Avoid issuing a separate HTTP kitchen command or adding an offline kitchen-send action.

If an intermediate helper writes provisional rows before a later refusal or review, abort the transaction and translate the resulting business outcome outside the transaction.

If the connection fails after commit, replay resolves the stored success. Do not reissue the broadcast as a new creation event.

### 10.6 Policy transition matrix

| State at capture | State at first confirmation | Required action |
|---|---|---|
| Active | Active | Apply current coverage, hours, thresholds and tariff |
| Inactive | Inactive | Validate existing manual pricing and common rules |
| No policy | No policy | Validate existing manual pricing and common rules |
| Inactive or absent | Active | Require current governed destination, eligibility and reviewed pricing |
| Active | Inactive | Validate common rules and explicit applicable manual price. Review unclear or changed terms. |
| Unknown or stale | Authoritative active | Apply current governed rules |
| Unknown or stale | Authoritative inactive or absent | Apply common and manual rules |
| Any | Authoritative lookup unavailable | Preserve pending draft and retry safely |
| Previously committed | Any later state | Return authorized original success without repricing or resubmission |

### 10.7 Older clients and rollout

Inspect `isPrepared`, `direct`, `writeOrder`, `applyOrder`, order updates, kitchen replay and settlement intake.

Reject stale-client attempts to commit new offline deliveries outside the universal draft protocol, including inactive branches.

Preserve legitimate earlier payment evidence and kitchen handoff records through existing reconciliation paths. Never silently erase or reinterpret them as new drafts.

Verify:

- Historical migration boundary.
- Explicit current writer classification.
- Existing prepared-register snapshot compatibility.
- IndexedDB upgrade and interrupted upgrade recovery.
- No sequence gaps for existing device commands.
- Successful identity retention after cache expiry.
- No legacy escape for new deliveries.

Do not enable enforcement or roll out the universal draft flow until affected writers and replay paths have compatible handling.

## 11. UI and localization

### 11.1 Administrative surface

Proposed files:

- `src/app/c/[slug]/restaurant/delivery-settings/page.tsx`
- `src/components/restaurant/DeliveryAreaEditor.tsx`
- `src/components/restaurant/DeliveryHoursEditor.tsx`
- `src/components/restaurant/DeliveryPolicyActivation.tsx`

Update `src/lib/navigation/module-sidebar.ts` and relevant restaurant navigation.

Display permitted branch, effective time zone, activation, revision, bilingual areas, fee, minimum, free threshold, weekly periods, dated replacements, cutoff previews, validation errors and concurrent-update recovery.

### 11.2 Ordering surfaces

Integrate:

- `src/app/c/[slug]/pos/page.tsx`
- `src/app/c/[slug]/restaurant/orders/page.tsx`
- `src/components/pos/CartPanel.tsx`
- `src/components/pos/DeliveryOrderFields.tsx`
- `src/components/pos/POSPaymentModal.tsx`
- `src/components/pos/BillSplitPanel.tsx`
- `src/components/restaurant/OrderDetailDrawer.tsx`
- `src/components/restaurant/OrderSettleDialog.tsx`

Proposed components:

- `src/components/pos/DeliveryQuote.tsx`
- `src/components/pos/DeliveryExceptionDialog.tsx`
- `src/components/pos/DeliveryDraftStatus.tsx`

Support manual online mode, governed named-area selection, uncovered destination entry, confirmed customer reuse, provisional charges, refusal recovery and explicit exception selection.

The exception dialog presents minimum, eligible merchandise, shortfall, ordinary fee, final fee, total and mandatory reason as applicable.

Prevent stale quotation responses from replacing newer branch, destination or basket selections.

### 11.3 Offline cashier feedback

Present all FR-039 states.

Successful reconnect must display:

- Delivery confirmed.
- Sent to kitchen.
- Server order number.
- Final delivery fee.
- Final amount due.
- Authorized Open order action.

Do not offer a second submission action for the reconnect batch.

An unknown result must remain pending until reconciled. A generic HTTP success alone cannot display the sent state.

Use `src/lib/pos/offline/entry.tsx` and `src/lib/pos/offline/labels.ts` to ensure standalone register translations work without network access.

### 11.4 Dispatch

Update:

- `src/app/c/[slug]/restaurant/deliveries/page.tsx`
- `src/components/restaurant/DeliveryStatusTracker.tsx`

Show saved applicable area, destination, final charge and driver state.

Explicitly display confirmed zero-fee delivery. Hide unconfirmed drafts from dispatchable work.

Keep kitchen sent state distinct from driver dispatch.

### 11.5 Translation and responsive requirements

Use matching keys under:

- `messages/{ar,en}/restaurant.json`
- `messages/{ar,en}/pos.json`
- `messages/{ar,en}/settings.json`
- `messages/{ar,en}/errors.json`
- `messages/{ar,en}/print.json`

Update relevant navigation and reporting catalogues.

Before UI implementation, follow the repository `ui-sdk` skill and read installed SDK documentation, including `llms.txt`, applicable `core.md` sections and `rendering.md`.

Read relevant installed Next.js guides before writing route and page code.

Migrate touched hand-built UI components incrementally while preserving their public contracts.

Verify Arabic and English at 390, 820, 1024 and 1440 px.

## 12. Receipts, reports and financial continuity

### 12.1 Receipts

Relevant files:

- `src/lib/print/saved-receipt.ts`
- `src/components/print/templates/ReceiptTemplate.tsx`
- `src/components/restaurant/OrderReceipt.tsx`
- `src/app/api/sales/[id]/route.ts`
- `src/lib/sales/included-delivery-fee.ts`

Use the issued sale's `deliveryFeeCharged` for fiscal evidence. Use the accepted order charge for eligible pre-settlement bill previews.

Preserve negative delivery display for final returns and historical missing-fee semantics.

Never print internal exception reasons on customer-facing receipts.

A confirmed kitchen submission is not a fiscal receipt.

### 12.2 Reports

Review:

- `src/app/api/pos-daily-summary/route.ts`
- `src/app/api/reports/daily-sales/route.ts`
- `src/app/api/reports/sales-summary/route.ts`
- `src/lib/reports/sales.ts`
- `src/lib/reports/branch-scope.ts`
- `src/lib/reports/tender-amounts.ts`
- `src/lib/accounting/auto-post.ts`
- `src/lib/accounting/post-if-enabled.ts`

Preserve net fee reporting after returns and cancellations.

Avoid repeating an order-level fee across split invoices.

Source existing fee breakdowns from charged sale evidence.

No standalone delivery profitability report is required.

### 12.3 Financial reconciliation

Verify:

- Positive, waived, increased and minimum-waived delivery charges.
- Tax and tip separation.
- Equal and item-based splits.
- Resplit and void replacements.
- Cash change and mixed tenders.
- Automatic posting enabled and disabled.
- Partial and final returns.
- Cross-branch reporting.
- Historical missing-fee treatment.
- Absence of financial effects from reconnect confirmation itself.

## 13. Test strategy

### 13.1 Unit tests

Use deterministic injected instants and exact canonical decimal strings or minor units.

Cover area normalization, coverage, commercial calculations, calendar boundaries, rule precedence, independent and combined exceptions, policy modes and state transitions.

### 13.2 PGlite persistence and route tests

Reuse:

- `src/lib/db/test-support/replay-pglite.ts`
- `src/lib/db/test-support/replay-migrations.ts`
- `src/lib/db/test-support/restaurant-fixture.ts`
- `src/lib/db/test-support/restaurant-bill-split-fixture.ts`
- `src/lib/db/test-support/offline-fixture.ts`
- `src/lib/db/test-support/offline-commands.ts`

Regression anchors:

- `restaurant-delivery-money.pglite.test.ts`
- `restaurant-order-delivery-permission.pglite.test.ts`
- `restaurant-bill-split-delivery.pglite.test.ts`
- `restaurant-bill-split-delivery-void.pglite.test.ts`
- `restaurant-bill-split-reporting.pglite.test.ts`
- `offline-orders.pglite.test.ts`
- `offline-settlement.pglite.test.ts`
- `offline-snapshot-order-types.pglite.test.ts`
- `order-to-kitchen-delivery.pglite.test.ts`
- `branches-rls.pglite.test.ts`

Use two tenants with at least two branches each. Exercise application-role RLS, actual routes, scoped results and real persistence.

Inject failures at acceptance, audit, kitchen header, kitchen items and durable success persistence. Inspect all affected persisted rows after rollback.

### 13.3 Register and component tests

Reuse existing offline store, queue, synchronization, cash, terminal and restaurant queue test infrastructure.

Cover:

- IndexedDB upgrade.
- Immutable key creation.
- Partition isolation.
- Restart and competing tabs.
- Storage failures.
- All branch modes.
- Missing fee evidence.
- Commercial review with unchanged fee.
- Automatic submission.
- Confirmed-sent presentation.
- Lost acknowledgements and durable reconciliation.
- Existing payment evidence independence.
- Standalone bilingual catalogues.

### 13.4 Real concurrency

Use an isolated local throwaway PostgreSQL `*.pg.test.ts` only for independent transaction races that PGlite cannot reproduce.

Follow established patterns in:

- `src/lib/pos/__tests__/restaurant-bill-split-concurrency.pg.test.ts`
- `src/lib/pos/__tests__/offline-settlement-concurrency.pg.test.ts`

Cover:

- Three-way lock contention under §6.5.
- First policy creation versus manual acceptance.
- Deactivation or tariff publication versus acceptance.
- Two concurrent first commitments.
- Matching and incompatible concurrent draft-key requests.
- Replay after ordinary cache expiry.
- Existing order writers racing later kitchen or payment operations.

Use independent connections, controlled synchronization and bounded completion. Inspect durable effects after all participants finish.

Never use shared or production databases.

## 14. Validation quickstart for implementation

These are future implementation verification steps.

1. Prepare isolated fixtures with two tenants, two branches each and all five restaurant roles.
2. Replay migration `0185` through repository PGlite fixtures.
3. Configure Salmiya, Hawally, ordinary weekly hours, overnight service and a dated closure.
4. Verify normal KWD 6.750 pricing and threshold boundaries.
5. Verify 22:29:59 acceptance and 22:30:00 cutoff for 23:00 closing.
6. Grant an independent KWD 0.500 minimum shortfall waiver and inspect evidence.
7. Confirm that accepted orders settle after closing.
8. Save disconnected drafts at activated, inactive and never-configured branches.
9. Verify automatic kitchen submission, commercial review, rejection and complete rollback.
10. Lose the successful response, restart and replay the original key after cache expiry.
11. Inspect order count, kitchen batches, submitted quantities, acceptance audits and exception audits.
12. Exercise simultaneous acceptance, configuration publication and an existing order writer.
13. Confirm split allocations, receipts, reports, refunds and preserved confirmed-zero offline settlement.
14. Complete bilingual viewport, performance and usability verification.
15. Record regression and independent review evidence.

## 15. Delivery order and quality gates

Recommended increments:

1. Shared contracts, migration, scope, authorization and lock protocol.
2. Policy administration, currency calculations and calendar evaluation.
3. Quotation, acceptance, exceptions and protected mutations.
4. Financial, split, kitchen and dispatch integration.
5. Universal offline drafts and atomic reconnect recovery.
6. Presentation, reporting, concurrency and integrated verification.

Keep activation unavailable until every enforcement path is implemented and verified.

Future implementation gates:

- `npx tsc --noEmit --incremental false -p .`
- `npx eslint .`
- `npm run validate:migrations`
- `npx jest --ci`

The lead coordinates gates and commits. The PM controls migration and merge order.

Heavy review requires an independent reviewer outside the implementer's model family, debate, disposition of findings and the required GitHub Codex review.

## 16. Complexity tracking

| Decision | Justification |
|---|---|
| Three configuration tables | Stable area identity, monetary constraints and indexed calendar replacements |
| Accepted evidence stored on restaurant orders | Preserves established order and settlement responsibilities |
| Durable original confirmation evidence | Recovers a lost response without duplicating acceptance or kitchen submission |
| Encrypted register-local draft store | Separates unconfirmed work from existing financial commands |
| Transactional activity logging | Mandatory commercial evidence must succeed with the decision |
| Shared decision module | All commitment paths require consistent rules |
| Global lock slot 2b | Prevents policy changes during acceptance and lock inversion with order writers |

No separate delivery ledger, permission system, geographic service, background scheduler or configurable cutoff is proposed.

## 17. Post-design constitution review

The recorded owner decisions and PM technical decisions are reflected in the applicable plan sections.

No additional owner decision is required for A01, A02 or A03.

Remaining engineering obligations include mixed-version writer verification, durable replay retention, real lock-contention evidence, actual migration validation, performance measurements and independent heavy review.

This document records a proposed design. It contains no execution or gate-pass evidence.

