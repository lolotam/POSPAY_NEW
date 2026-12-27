# Implementation Plan — QR menu and table ordering

**Station** 5.9  
**Branch** `spec/024-qr-menu`  
**Date** 2026-12-19  
**Specification** `specs/024-qr-menu-table-ordering/spec.md`  
**Tier** Heavy  
**Migration** Pending PM allocation in merge order. See [the integration record](integration-boundaries.md).
**Status** Proposed technical design following owner answers 5.9-Q1 through 5.9-Q8.

## 1. Summary

Introduce a controlled anonymous ordering boundary and an authenticated restaurant review workflow.

A QR request remains separate from commercial restaurant data until approval. Approval executes a single tenant transaction that validates the current request, table, bill, applicable prices and reviewer, then creates or extends one dine-in bill and submits precisely the approved portions.

Reuse the existing bill, kitchen, split, checkout, inventory, accounting and offline models.

The implementation must introduce no seating credential challenge. The printed reference is sufficient to begin an eligible request during an open ordering period. Automatic guest identity exists solely to protect private history, request ownership and retry handling.

## 2. Technical context

| Area | Existing implementation |
|---|---|
| Application | Next.js 16 App Router, React 19, TypeScript |
| Persistence | PostgreSQL 18 and Drizzle ORM |
| Database schema | `src/lib/db/schema.ts` |
| Tenant transactions | `src/lib/db/tenant-context.ts`, `src/lib/db/with-auth-tenant.ts` |
| Branch authority | `src/lib/branches/scope.ts`, `src/lib/branches/operations.ts`, `src/lib/branches/staff.ts` |
| Permission vocabulary | `src/lib/auth/roles.ts` |
| Permission overrides | `src/lib/auth/permission-cache.ts`, `src/lib/auth/require-fresh-permission.ts` |
| Effective permission API | `src/app/api/role-permissions/effective/route.ts` |
| Client permissions | `src/hooks/useEffectivePermissions.ts`, `src/hooks/usePermission.ts` |
| Restaurant eligibility | `src/lib/pos/restaurant-order-type-access.ts`, `src/lib/pos/restaurant-order-type-policy.ts` |
| Restaurant pricing | `src/lib/pos/restaurant-bill.ts`, `src/lib/pos/profile-rules.ts` |
| Tax and money | `src/lib/utils/tax-recalculate.ts`, `src/lib/money/`, `src/lib/money/currencies.ts` |
| Table protection | `src/lib/pos/open-table-bills.ts`, `src/lib/pos/restaurant-table-conflict.ts` |
| Kitchen | `src/lib/pos/restaurant-kitchen.ts` |
| Split settlement | `src/lib/pos/restaurant-bill-split.ts`, `src/lib/pos/restaurant-bill-split-apply.ts`, `src/lib/pos/split-terminal.ts` |
| POS payment | `src/lib/pos/payment-attempts.ts`, `src/lib/pos/checkout-intent.ts`, `src/lib/pos/collect-payment-policy.ts` |
| Browser printing | `src/lib/print/documents.ts`, `src/lib/print/output-mode.ts`, `src/hooks/useKitchenTicket.ts`, `src/hooks/useKitchenAutoPrint.ts` |
| Staff idempotency | `src/lib/idempotency/index.ts`, `src/lib/idempotency/server.ts` |
| Deferred effects | `src/lib/effects/scope.ts`, `src/lib/websocket/broadcast.ts` |
| Offline POS | `src/lib/pos/offline/`, `src/app/api/pos/offline/` |
| Public access routing | `src/middleware.ts` |
| Trusted client address | `src/lib/http/client-ip.ts` |
| Existing public limiter | `src/lib/auth/public-read-limit.ts`, `src/lib/auth/rate-limit.ts` |
| Validation | `src/lib/validation/schemas/restaurant.ts`, `src/lib/validation/helpers.ts` |
| Localization | `messages/ar/`, `messages/en/`, `src/i18n/messages.ts`, `src/i18n/formatting.ts` |
| Testing | Jest, PGlite, restricted-role restaurant fixtures and local throwaway PostgreSQL for genuine races |

### 2.1 Proposed source structure

New paths below are design proposals.

```text
src/
  app/
    qr/
      page.tsx
      QrMenu.tsx
      QrCart.tsx
      QrRequestStatus.tsx
    api/
      public/qr/
        menu/route.ts
        quote/route.ts
        requests/route.ts
        requests/[reference]/route.ts
        requests/[reference]/withdraw/route.ts
        requests/[reference]/confirm/route.ts
      restaurant-qr/
        publication/route.ts
        tables/[tableId]/route.ts
        tables/[tableId]/code/route.ts
        tables/[tableId]/opening/route.ts
        requests/route.ts
        requests/[id]/route.ts
        requests/[id]/accept/route.ts
        requests/[id]/reject/route.ts
        activity/route.ts
        activity/export/route.ts
  components/restaurant/
    QrPublication.tsx
    QrTableActions.tsx
    QrReviewInbox.tsx
    QrReviewDetails.tsx
    QrActivity.tsx
  hooks/
    useQrPermissions.ts
    useQrInbox.ts
  lib/
    restaurant-qr/
      authority.ts
      public-context.ts
      references.ts
      guest.ts
      admission.ts
      publication.ts
      openings.ts
      menu.ts
      quotation.ts
      requests.ts
      decisions.ts
      acceptance.ts
      status.ts
      activity.ts
      refusals.ts
    validation/schemas/
      restaurant-qr.ts
    db/test-support/
      restaurant-qr-fixture.ts
```

Avoid an independent application, service, message broker, guest customer model or restaurant checkout implementation.

## 3. Constitution check

| Principle | Design obligation | Gate |
|---|---|---|
| I | Every tenant operation uses a restricted transaction and explicit ownership checks. Public bootstrap must not use unrestricted tenant-row queries. | Two-tenant PGlite and public-boundary review |
| II | Reuse canonical exact pricing, tax, service and settlement. | Monetary parity and reversal tests |
| III | Write failing acceptance and persistence tests before behavior. | Full project gates and targeted race proofs |
| IV | PM assigns the slot at T005. Follow the prior journal timestamp and transactional migration rules. | Migration replay, rollback and parity checks |
| V | Touched screens use the required ui-sdk workflow and both language directions. | Eight combinations per changed surface |
| VI | No production action or actual secret is needed for development fixtures. | Synthetic references and isolated test data |
| VII | Heavy-tier independent review, debate and bot review. | Coordinator and PM delivery process |

No constitutional deviation is proposed.

## 4. Phase 0 — Repository research and integration decisions

### R1. Existing tables and orders have different scope

`restaurantTables` in `src/lib/db/schema.ts` carries `tenantId`, `status`, `currentOrderId`, `tableGroupId`, `serverId` and `isActive`. Its identity is company-wide.

`restaurantOrders` carries the accepted branch and table relationship. The existing `ro_running_table` unique index covers running dine-in orders in `open` and `closed` states.

`src/app/api/restaurant-orders/route.ts` requires company scope when assigning a table and locks the table before claiming it.

**Decision.** Store an explicit QR branch binding. Keep the opening separate from occupancy. Retain the existing running-order uniqueness constraint and company-scope requirement for first assignment.

### R2. Existing restaurant creation resolves the employee's shift or default branch

The ordinary creation route resolves its branch through shift or default-branch policy.

A QR approval has an independently established branch. Resolving an unrelated employee default could assign food to the wrong branch.

**Decision.** Extract the reusable transaction-level creation logic with an already verified branch input. Validate any applicable shift and staff association against that branch. Do not invoke the ordinary HTTP route internally or silently fall back to the employee's default branch.

### R3. Restaurant billing is already authoritative

`src/lib/pos/restaurant-bill.ts` exports `acceptedLine`, `priceBill`, `lockBill`, `assertUnpaid`, `lockDiningTables`, `nextBillVersion`, `acceptedSettlement` and `verifyCheckout`.

`acceptedLine` can derive catalogue prices using its catalogue mode. `priceBill` handles discounts, tax, customer exemptions and totals from accepted lines.

`resolveCartLinePrices` in `src/lib/pos/profile-rules.ts` resolves modifier prices and relevant maximums. The public selection path must additionally establish required groups and minimums, including an entirely omitted required group.

**Decision.** Share canonical pricing operations. Extract a pure calculation input where quotations require calculation before a restaurant order exists.

### R4. Existing kitchen submission is deliberately broad

`submitHeld` in `src/lib/pos/restaurant-kitchen.ts` sends all projected unsent quantities. The existing `/api/restaurant-orders/[id]/send` endpoint calls it.

Calling it unchanged after a QR append would dispatch unrelated held food.

**Decision.** Add a transaction-level selected-portion operation. Preserve existing `submitHeld` behavior for manual sends, settlement and offline handoff.

### R5. Existing effective permission infrastructure supports dedicated permissions

The keys in `ROLE_PERMISSIONS` determine the permission vocabulary. `getEffectivePermissions` returns the effective map. `rolePermissionOverrides.permissionKey` is a string column.

**Decision.** Register two permissions in the existing system. No separate permission table or role-name authorization model is needed.

### R6. Existing public-read protection cannot be the commercial admission boundary

`src/lib/auth/public-read-limit.ts` permits reads when client IP cannot be established or the limiter fails.

`src/lib/http/client-ip.ts` provides the existing trusted-proxy-aware client address resolver.

**Decision.** Isolate mandatory QR admission from the fail-open public-read behavior. Use shared atomic persistence with explicit failure results for QR operations.

### R7. Generic offline register replay already exists

`src/lib/pos/offline/queue.ts` represents local commands, confirmed orders, sent quantities and handoffs.

`src/lib/pos/offline/orders.ts` revalidates order identity and versions under existing branch and bill locks.

**Decision.** Add no QR queue operation. Only accepted restaurant bills can enter ordinary confirmed offline snapshots.

### R8. Integrated service and delivery policies

At `7910d5f23`, [restaurant billing](../../src/lib/pos/restaurant-bill.ts) already calls `hasServiceSnapshot` and `calculateServiceCharge`. Use the existing `acceptedLine` and `priceBill` interfaces for accepted lines and bill pricing. Preserve the accepted service policy and authorized removal when updating an existing order. Section 8.4 defines the parity checks.

The [delivery policy](../../src/lib/pos/delivery/locks.ts) applies to delivery. A dine-in QR approval does not select a delivery area, change delivery fees or acquire a delivery policy lock. The [integration record](integration-boundaries.md) lists the remaining checks.

### R9. Payment protection requires more than an unpaid-order check

`lockBill` checks `pendingOfflineActionId`. `assertUnpaid` protects splits and existing sales. Neither establishes the absence of protected payment attempts.

[Migration 0185](../../drizzle/0185_restaurant_service_charge.sql) introduced `posPaymentAttempts.restaurantOrderId` with a tenant and branch scoped foreign key. Reuse the column and its index. Do not create a second association in the QR migration. Section 8.5 covers version validation and serialization.

### R10. Public tenant resolution needs an explicit restricted context

`src/lib/db/tenant-context.ts` currently resolves a person through their membership or uses an explicit `SystemTenant`. The latter obtains company-wide branch scope.

**Decision.** Introduce a narrowly scoped public QR context that resolves a verified tenant and a single branch. It must use the existing restricted transaction machinery. It must not manufacture a staff session or pass a company-wide system context into ordinary public route handlers.

## 5. Phase 1 — Data model

### 5.1 Migration and schema

Update:

- `src/lib/db/schema.ts`
- `drizzle/NNNN_qr_menu_table_ordering.sql` (replace `NNNN` with the slot assigned at `T005` before generation)
- `drizzle/meta/_journal.json`
- The matching schema snapshot and repository migration test support.

Use the repository's existing UUID keys, timestamp conventions, storage-accounting triggers and migration ownership rules.

The migration is additive, without independent `BEGIN` or `COMMIT`. Existing restaurant orders receive no fabricated QR origin.

### 5.2 Proposed tenant-owned entities

All tenant-owned entities have a non-null `tenant_id`. Every branch-dependent entity also carries a non-null `branch_id`.

Use composite parent keys and foreign keys wherever the existing parent supports them. Add the smallest required unique parent indexes where needed for ownership enforcement.

| Entity | Fields and constraints |
|---|---|
| `qr_branch_settings` | `(tenant_id, branch_id)` primary key, `enabled` default false, `ordering_paused` default false, `revision` positive bigint, `updated_by`, `updated_at`. |
| `qr_menu_items` | `id`, `tenant_id`, `branch_id`, `item_id`, `published`, `sort_order`, `updated_by`, `updated_at`. Unique tenant, branch and item. |
| `qr_table_publications` | `id`, `tenant_id`, `branch_id`, `table_id`, opaque reference generation, credential fingerprint, `enabled`, `issued_by`, `issued_at`, `revoked_at`, `revoked_by`, `revision`. At most one current enabled binding per tenant and physical table. |
| `qr_ordering_periods` | `id`, `tenant_id`, `branch_id`, `publication_id`, `table_id`, `opened_by`, `opened_at`, `expires_at`, nullable `closed_at`, `closed_by`, `close_reason`, `order_id`, `version`. At most one unclosed period per tenant and physical table. |
| `qr_guests` | `id`, `tenant_id`, `branch_id`, `period_id`, private token fingerprint, `created_at`, `expires_at`, nullable `revoked_at`. Unique credential fingerprint. No customer record or contact fields. |
| `qr_requests` | `id`, `tenant_id`, `branch_id`, `period_id`, `guest_id`, opaque display reference, submission key, normalized request digest, `status`, currency, original submitted amounts, current quotation revision, `submitted_at`, immutable `expires_at`, `resolved_at`, `reviewed_by`, `reason_code`, `order_id`, `batch_id`, `version`. |
| `qr_request_lines` | `id`, `tenant_id`, `branch_id`, `request_id`, `line_no`, `item_id`, item-name snapshot, positive integer `quantity`, bounded `notes`, validated choice snapshot, original unit price, original line amount, nullable accepted price and resulting restaurant line identity. |
| `qr_quote_revisions` | Tenant, branch, request, revision number, immutable normalized quotation and choice evidence, merchandise, tax, service, total, currency, created time and nullable confirmation time. Unique request and revision. |
| `qr_operations` | Tenant, branch, principal kind, non-secret principal identity, operation name, operation key, normalized digest, target identity, committed safe outcome reference and time. Unique scoped operation identity. |
| `qr_activity` | Tenant, branch, applicable publication, table, period, request, event identity, actor kind, nullable employee identity, event type, safe reason, before/after amount evidence, order, batch and timestamp. Immutable successful transition history. |

A separate `qr_operations` record is required for guest operations that cannot correctly use the existing employee-bound idempotency store. Reuse existing staff idempotency where its authorization and outcome semantics are sufficient. Avoid storing the same staff outcome in both stores.

### 5.3 Request constraints

- Allowed persisted states are `pending`, `confirmation_required`, `accepted`, `rejected`, `withdrawn` and `expired`.
- `expires_at` is set from server submission time plus ten minutes.
- An accepted row requires an authenticated reviewer, resolution time, restaurant order and kitchen batch.
- A rejected row requires an authenticated reviewer and approved reason code.
- Withdrawn and expired requests cannot contain an accepted order or batch association.
- An unresolved request cannot have a successful decision event.
- Accepted line identities must be unique per originating QR line.
- A kitchen batch can originate from at most one QR approval.
- The initial quantity range is one through ten per line, with aggregate request validation for fifty portions.
- All monetary columns use the project's `numeric(14,3)` or `numeric(16,3)` conventions.
- Monetary JSON evidence uses canonical decimal strings and explicit currency.
- Monetary state cannot depend on JavaScript floating-point values.

Use validated composite ownership for:

1. Branch publication and table association.
2. Ordering period and publication.
3. Guest and ordering period.
4. Request and guest within the same period.
5. Request lines and request.
6. Accepted restaurant order, associated physical table and branch.
7. Accepted restaurant line and its original restaurant order.
8. Kitchen batch and the accepted restaurant order.

The existing `offline_restaurant_orders_parent`, `split_source_key` and kitchen tenant-parent keys provide useful precedents. Verify their exact columns before adding a new parent index.

### 5.4 Indexes

Provide indexes for operational reads and time-based resolution.

- Active publication by tenant and table.
- Active binding by tenant and branch.
- Current ordering period by tenant and physical table.
- Pending inbox by tenant, branch, status, expiry and submission time.
- Outstanding requests by tenant, branch and ordering period.
- Guest history by tenant, branch, guest and submission time.
- Unique guest submission identity.
- Accepted order and batch lookup.
- Activity by tenant, branch, event time and request.
- Expiry scan over unresolved requests.

Partial unique indexes must not depend on `now()`. Resolve elapsed periods under the relevant lock before creating replacements.

### 5.5 Admission-control storage

Use a shared PostgreSQL-backed atomic limiter.

The existing `rate_limit_attempts` table and its unique `key, category` pattern are a precedent for network admission. Use a separate QR category namespace and a dedicated mandatory-failure API.

Where exact rolling distinct-order semantics require persistent operation timestamps, use the committed QR request and operation records under serialized subject locks rather than relying on a count of HTTP hits.

The commercial admission algorithm must enforce all applicable dimensions together.

1. Resolve the trusted network identity, or apply a bounded unknown-network protection policy.
2. Protect transport and menu access independently of business operations.
3. Resolve current public scope and private guest identity.
4. Recover an identical committed operation.
5. Serialize relevant new-submission budget subjects in deterministic order.
6. Count committed distinct operations inside the documented window.
7. Count current outstanding requests for the physical table.
8. Refuse exhausted allowances with the correct retry interval.
9. Commit the request and its distinct-operation evidence together.

A failed transaction cannot leave an additional successful business allowance consumed. Transport attempts may still be accounted for.

Persist pseudonymous network references for admission, with bounded retention. Do not expose raw network data in restaurant QR activity.

### 5.6 RLS, ownership and storage accounting

Follow the existing migration pattern in `drizzle/0175_restaurant_bill_split.sql`.

For tenant-owned QR tables:

- Enable and force RLS.
- Limit application-role grants to required operations.
- Apply tenant isolation using the established `app.tenant_id` context.
- Apply restrictive branch policies through `pospay_branch_scope_all()` and `pospay_branch_scope_ids()`.
- Apply both read and write policy checks.
- Preserve explicit `tenant_id` and `branch_id` query predicates.
- Attach the applicable `track_storage` triggers.
- Update storage recount and deletion paths in `src/lib/db/recount-storage.ts` and `src/lib/billing/delete-tenant.ts`.
- Retain original commercial records under existing retention rules.

Public admission data without tenant ownership must contain no merchant catalogue, bill, kitchen or guest history.

### 5.7 Public reference resolution

Use an opaque, server-issued and integrity-protected table reference carrying the minimum information necessary to select a tenant, branch, publication and generation.

Use established platform cryptographic primitives and server-managed key material.

The public resolver must:

- Validate reference authenticity and format before opening tenant data access.
- Establish only the verified tenant and single branch.
- Load the publication inside the restricted tenant transaction.
- Compare current publication generation and revocation state.
- Return a generic unavailable response for an invalid binding.
- Support authorized reprinting without recovering a stored plaintext private guest credential.
- Invalidate the previous generation on replacement.
- Keep reusable references out of operational logs and telemetry.

A reference is public ordering access for its table. It is never private history access.

### 5.8 Guest identity

Issue a separate opaque browser credential automatically when an eligible guest interaction requires it.

Use a secure, HTTP-only first-party cookie with appropriate path, same-site and expiry controls. Store only a non-reusable verifier server-side.

Bind private request operations to the verified guest, tenant, branch and ordering period.

Support separate table contexts in the same browser without allowing a credential for one table to become authority for another. A public menu scan may establish a fresh guest identity automatically.

Guest mutations require same-origin request protections. No public route accepts a staff session as a substitute for guest ownership.

## 6. Permissions and effective access

### 6.1 Permission registration

Update `src/lib/auth/roles.ts`.

| Permission | Default roles | Purpose |
|---|---|---|
| `manageQrOrdering` | `owner`, `manager` | Publish products, configure ordering and administer table references |
| `reviewQrOrders` | `owner`, `manager`, `cashier`, `waiter` | Operate eligible QR periods and review guest requests |

Register both in:

- `ROLE_PERMISSIONS`
- `PERMISSION_CATEGORIES.Restaurant`
- `PERMISSION_LABELS`

Map both to the restaurant module in `PERMISSION_MODULE` in `src/lib/auth/require-fresh-permission.ts`.

Preserve the existing override and custom-role flows in:

- `src/lib/auth/permission-cache.ts`
- `src/lib/auth/fresh-role-grant.ts`
- `src/lib/validation/schemas/role-permissions.ts`
- `src/app/api/role-permissions/route.ts`
- `src/app/api/role-permissions/reset/route.ts`
- `src/app/api/custom-roles/route.ts`
- `src/app/api/custom-roles/[id]/route.ts`

Do not introduce a separately persisted permission matrix.

### 6.2 Server authorization

Create `src/lib/restaurant-qr/authority.ts`.

Use authenticated company context and the existing permission and scope functions.

| Operation | Required authority |
|---|---|
| Manage branch selection | `manageQrOrdering`, eligible restaurant and authorized branch |
| Issue, replace or rebind a physical table | `manageQrOrdering`, company scope and eligible branch |
| Print a protected table reference | `manageQrOrdering` and applicable administrative scope |
| Open or extend a period | `reviewQrOrders`, `takeRestaurantOrders`, `dine_in`, eligible branch and existing table-assignment scope where applicable |
| Read or decide requests | `reviewQrOrders`, `takeRestaurantOrders`, `dine_in`, current branch |
| Create first table-bound order | Review authority plus `requireCompanyScreen` |
| Append to an existing order | Review authority plus eligible visible branch-bound order |
| Activity and export | Effective `viewActivityLogs`, applicable QR access and branch scope |
| Kitchen actions | Existing `manageRestaurantOrders` and applicable station controls |
| Checkout | Existing `createSales`, `takeRestaurantOrders`, shift and tender controls |
| Return or void | Existing `processReturns`, `voidSales` and applicable commercial conditions |

Use `requireFreshPermission` inside protected transactions and resolve the current effective role and `dine_in` policy.

An unavailable permission snapshot must produce a refusal or temporary-unavailability response. It cannot authorize through cached defaults.

Use `requireBranchAccess`, `branchFilter`, `assertRowFoundInScope` and `requireCompanyScreen` from `src/lib/branches/scope.ts`.

### 6.3 Effective permissions API

Update and verify `src/app/api/role-permissions/effective/route.ts`.

The existing `getEffectivePermissions` enumeration must expose both new keys.

Retain:

- `permissions`
- `allowedOrderTypes`
- `canDispatchDelivery`
- Existing HTTP 401 behavior.
- Existing HTTP 503 behavior when permission overrides are unavailable.

If scope-dependent controls need an additional capability, return a server-derived permission to administer company-wide QR table bindings. Do not infer company scope from a role name.

### 6.4 Fail-closed client hooks

Use:

- `src/hooks/useEffectivePermissions.ts`
- `src/hooks/usePermission.ts`
- New `src/hooks/useQrPermissions.ts`

The QR hook must require:

- A current session identity.
- A successfully resolved permission map.
- `loading === false`.
- `stale === false`.
- An explicit affirmative value for each required permission.
- A resolved `allowedOrderTypes` containing `dine_in` for review.
- Confirmed scope for scope-dependent actions.

Use `useResolvedPermission` where a single key suffices. Avoid permissive fallback behavior from generic role-based hooks.

On identity changes, permission changes, unavailable responses or scope changes:

- Clear inaccessible inbox and detail state.
- Cancel obsolete reads.
- Prevent protected actions until current authorization is available.
- Ignore late responses for the prior identity.

### 6.5 Permission administration UI

Update:

- `src/app/c/[slug]/settings/role-permissions/page.tsx`
- `messages/ar/settings.json`
- `messages/en/settings.json`

Register both translated keys in the existing `PERMISSION_LABEL_KEYS` pattern. Verify overrides, search, role reset, inheritance and revocation.

## 7. Public and staff API contracts

### 7.1 Public routes

Use a standalone public shell at `/qr`. Carry the table reference through a protected bootstrap exchange with no personalized cache or unnecessary logging.

| Method | Route | Contract |
|---|---|---|
| GET | `/qr` | Anonymous Arabic-first guest shell |
| POST | `/api/public/qr/menu` | Resolve table reference and return approved menu, safe table state and automatic guest context |
| POST | `/api/public/qr/quote` | Validate selections and return authoritative quotation evidence |
| POST | `/api/public/qr/requests` | Explicitly submit one pending request with an `Idempotency-Key` |
| GET | `/api/public/qr/requests` | Recover current guest's authorized request list |
| GET | `/api/public/qr/requests/[reference]` | Return one owned request and safe progress |
| POST | `/api/public/qr/requests/[reference]/withdraw` | Withdraw an unresolved owned request |
| POST | `/api/public/qr/requests/[reference]/confirm` | Confirm the latest revised quotation without staff approval |

The printable link should keep reusable reference material out of ordinary request paths and query strings where practical. A fragment-based bootstrap is suitable for the proposed standalone shell.

Use `Cache-Control: private, no-store` on personalized QR responses, a restrictive referrer policy and the appropriate no-index behavior for public ordering pages.

Verify `src/middleware.ts`, the application-domain routing and `public/sw.js` so that QR navigation neither requires staff authentication nor enters the offline POS shell.

### 7.2 Public submission shape

```json
{
  "openingRevision": "opaque-opening-reference",
  "quoteRevision": "opaque-quotation-reference",
  "expectedTotal": "5.500",
  "lines": [
    {
      "product": "public-product-reference",
      "quantity": 2,
      "choices": ["public-cheese-reference"],
      "note": "No onions"
    }
  ]
}
```

`expectedTotal` is confirmation evidence. It cannot set authoritative pricing.

The client must not provide a tenant UUID, branch UUID, internal table assignment, staff identity, customer, discount, tax override, service override, payment, loyalty selection or bill identity.

`openingRevision` is automatically supplied by the menu response. It protects against stale forms across table turnover. It is never a manually entered guest credential.

### 7.3 Safe pending response

```json
{
  "reference": "Q7M4K2",
  "status": "pending",
  "currency": "KWD",
  "merchandise": "5.500",
  "service": "0.000",
  "tax": "0.000",
  "expectedTotal": "5.500",
  "submittedAt": "2026-12-19T15:00:00.000Z",
  "expiresAt": "2026-12-19T15:10:00.000Z"
}
```

Private status may include the guest's own line descriptions and preparation state. It must omit bill balance, internal staff details, other guest records and raw restaurant entities.

### 7.4 Staff routes

| Method | Route | Contract |
|---|---|---|
| GET | `/api/restaurant-qr/publication` | Read authorized branch settings and explicitly selected products |
| PUT | `/api/restaurant-qr/publication` | Change selection, enablement or pause under an expected revision |
| GET | `/api/restaurant-qr/tables/[tableId]` | Read authorized table binding and opening state |
| PUT | `/api/restaurant-qr/tables/[tableId]` | Establish or revise explicit branch binding |
| POST | `/api/restaurant-qr/tables/[tableId]/code` | Issue, print, rotate or revoke an authorized reference |
| POST | `/api/restaurant-qr/tables/[tableId]/opening` | Open, extend or close an eligible ordering period |
| GET | `/api/restaurant-qr/requests` | Authorized branch-scoped inbox with pagination and counts |
| GET | `/api/restaurant-qr/requests/[id]` | Review current request, quotation revision and eligible bill version |
| POST | `/api/restaurant-qr/requests/[id]/accept` | Atomically approve the whole request |
| POST | `/api/restaurant-qr/requests/[id]/reject` | Refuse the whole request with an approved reason |
| GET | `/api/restaurant-qr/activity` | Scoped operational reconciliation |
| GET | `/api/restaurant-qr/activity/export` | Authorized, sanitized export of the same scoped activity |

Use strict runtime validation in `src/lib/validation/schemas/restaurant-qr.ts`.

Require `Idempotency-Key` for business mutations. Include expected publication, period, request or bill versions as appropriate.

### 7.5 Approval shape

```json
{
  "expectedRequestVersion": 3,
  "expectedQuoteRevision": 2,
  "expectedOrderId": "existing-order-id",
  "expectedUpdatedAt": "2026-12-19T15:03:10.123Z"
}
```

First-order approval uses explicit null values for the expected existing order and version. A concurrent ordinary order claim invalidates that expectation.

### 7.6 Refusal reasons

Initial controlled operational reasons:

- `suspected_outside_order`
- `duplicate_request`
- `item_unavailable`
- `table_closed`
- `guest_requested`
- `cannot_fulfil`

Store the selected staff reason. Map it to a safe localized public explanation. Do not expose internal accusations, employee notes or network evidence.

A guest withdrawal uses its own transition and cannot be recorded as a staff refusal.

### 7.7 Request failure semantics

The HTTP contracts in specification section 9 are normative.

- A valid price increase produces a persisted `confirmation_required` transition and a `409 QR_QUOTE_CHANGED` result.
- An unavailable item does not authorize an automatic substitution.
- A storage, infrastructure or mandatory kitchen failure rolls back the commercial transaction.
- A rolled-back acceptance is retryable with its original identity.
- A committed rejection, withdrawal or approval is recoverable only after current authorization.

Do not implement a required non-commercial transition through an exception that rolls back that transition.

## 8. Quotation and financial integration

### 8.1 Product and modifier validation

Use the item and modifier relationships in `src/lib/db/schema.ts`.

Resolve:

- Active item and eligible product kind.
- Explicit branch publication.
- Active modifier groups attached through `modifierGroupItems`.
- `modifierGroups.isRequired`, `minSelections` and `maxSelections`.
- Distinct active modifiers belonging to the correct group.
- Modifier price and name from the server.
- Applicable dietary attributes and selling windows.
- Unsupported serial, batch, service or other selection requirements.

`src/lib/utils/menu-availability.ts` currently relies on local `Date` hours and does not establish the required tenant-time-zone overnight behavior.

Extract a shared, deterministic availability decision accepting tenant-local time, with overnight and boundary tests. Preserve existing display formatting and verify affected ordinary menu behavior.

### 8.2 Exact quotation

Create `src/lib/restaurant-qr/quotation.ts`.

Share the canonical commerce operations used by `acceptedLine` and `priceBill`.

Use:

- `src/lib/pos/profile-rules.ts`
- `src/lib/pos/restaurant-bill.ts`
- `src/lib/money/`
- `src/lib/utils/tax-recalculate.ts`
- `src/lib/utils/tenant-currency.ts`

Compute quotations using exact quantities and monetary strings. Allocate discounts and calculate tax through the existing restaurant logic.

For an existing bill:

1. Calculate authoritative current commercial terms.
2. Evaluate the proposed additional lines using the same saved policy.
3. Derive the monetary contribution attributable to the proposed request.
4. Return only guest-safe components.
5. Preserve any saved service removal and applicable customer exemption.
6. Do not expose the numerical table balance, customer identity or other line details.

Repricing approval must occur against the locked bill and fresh catalogue data.

### 8.3 Increased terms and reconfirmation

Compare the newly applicable unit prices, modifier effects and mandatory charges against the confirmed quotation.

An increase cannot be hidden by an unrelated reduction elsewhere in the cart.

On an increase:

1. Preserve the original request and quotation.
2. Record a revised immutable quotation.
3. Change status to `confirmation_required`.
4. Commit the revision without commercial writes.
5. Return `409 QR_QUOTE_CHANGED`.
6. Require explicit confirmation of that revision by the owning guest.
7. Require another staff approval before dispatch.

The ten-minute deadline remains unchanged.

An eligible decrease may be accepted at the lower amount. Preserve the original and accepted commercial evidence.

### 8.4 Service-charge compatibility

Station 5.2 is authoritative.

Integrate with the actual implementation of:

- Tenant service configuration.
- Accepted bill policy snapshots.
- Post-discount calculation.
- Food-only tax treatment.
- Persistent authorized removal.
- Existing split allocation.
- Proportional historical service reversal.
- Typed service revenue within the existing sales revenue account.
- Missing historical posting exception reporting.

Do not copy the station 5.2 calculation into a QR-specific function.

Verify commercial parity against the integrated station 5.2 implementation before enabling QR approval.

### 8.5 Payment protection

Use the existing payment infrastructure.

Inspect and integrate:

- `src/app/api/pos/payment-attempts/route.ts`
- `src/lib/pos/payment-attempts.ts`
- `src/lib/pos/checkout-intent.ts`
- `src/lib/pos/terminal-attempt-core.ts`
- `src/app/api/sales/route.ts`
- `src/lib/pos/split-terminal.ts`

Require a reliable persisted association of active protected attempts with the exact restaurant bill and accepted version.

The [attempt writer](../../src/app/api/pos/payment-attempts/route.ts) validates the order ID against the sale snapshot, locks the branch bill set and the scoped order, then checks any supplied version against `updatedAt`. For QR, require the accepted version and revalidate it under this order lock. An order ID alone does not establish version parity.

Under the same lock, read attempts using `OPEN_PAYMENT_ATTEMPT_STATES` from [payment-attempts.ts](../../src/lib/pos/payment-attempts.ts). Match tenant, branch and order. Include legacy rows with a null association and a matching `terms.sale.restaurantOrderId`. Reuse the predicate from `assertNoDeliveryAttempt`, which is itself delivery-specific. Do not take an attempt row lock after locking the order. A concurrent sale may already hold that attempt while waiting for the order.

The protection boundary includes pending, review and approved-but-unsettled physical payment attempts, applicable split attempts and unresolved offline verification.

Attempt creation and approval must serialize against the same bill identity before capturing financial terms.

Do not rely on the browser's payment state or the absence of a linked invoice.

### 8.6 Settlement, returns and accounting

Reuse:

- `src/app/api/restaurant-orders/[id]/route.ts`
- `src/app/api/restaurant-orders/[id]/split/route.ts`
- `src/app/api/sales/route.ts`
- `src/app/api/sales/[id]/route.ts`
- `src/app/api/sales/[id]/payments/route.ts`
- `src/lib/pos/restaurant-bill-split*.ts`
- `src/lib/accounting/gl.ts`

QR approval creates no sale, tender, cash movement, stock movement or GL entry.

Settlement continues through existing restaurant sales paths.

Preserve invoice identity, `autoPostSales`, payment recovery, tender caps, service entitlements, linked returns, eligible voids and receipt classification.

## 9. Transaction design and lock order

### 9.1 Global order

`docs/pospay/LOCK_ORDER.md` is authoritative.

| Slot | Existing lock | Application to station 5.9 |
|---|---|---|
| 1 | `pos_opening_entries` | Use existing shift checks before bill-set locks |
| 2 | POS branch-bills advisory lock | `lockBranchTableBills` for the confirmed branch |
| 2b / 2c | Delivery policy and planned delivery platform locks | Neither applies to dine-in approval |
| 3 | Existing booking and deposit keys | Preserve when inherited by an existing commercial path |
| 3a | Kitchen routing | Acquire shared `lockKitchenRouting` keys for affected branches in UUID order before a kitchen write |
| 3b | Planned QR table coordination | Acquire all physical table keys in table ID order before any order row |
| 4 | `restaurant_orders`, `sales_orders` | Lock the eligible existing restaurant order before later commercial resources |
| 5 | `work_orders` | No new QR acquisition |
| 6 | `sales` | Existing settlement, return and void paths |
| 7 | `users` | Applicable actor and server references |
| 8 | `customers` | Existing customer association and settlement controls |
| 9 | `gift_cards` | Existing redemption and reversal paths |
| 10 | Document-number advisory lock | `nextCounterNumber` for a new `RO` |
| 11 | `items`, `warehouse_stock` | Ordered product/reference and existing stock locks |
| 12 | `tenant_usage` | Triggered by tracked inserts and deletes |
| 13 | Fiscal-year and GL accounts | Existing accounting functions and posting order |

Every new lock must be documented relative to this chain.

### 9.2 QR-specific serialization

Use the planned slot 3b in [LOCK_ORDER.md](../../docs/pospay/LOCK_ORDER.md). Key it by `(tenant_id, physical_table_id)` only so branch reassignment cannot change the key.

Acquire slot 3b after all applicable shift, branch-bills and kitchen routing locks. Before any order mutation, compare the locked order’s branch and physical table with the scoped lookup. On mismatch roll back and rediscover both. Never upgrade the routing lock or acquire an earlier key under the order lock.

For a mutation involving several tables or branches, acquire affected branch keys in sorted branch ID order and table keys in sorted table ID order.

Use one consistent order for:

- Opening and closure.
- QR approval.
- Publication rotation and reassignment.
- Period invalidation.
- Ordinary table lifecycle integration.

A transaction that already holds a restaurant order must never subsequently acquire an earlier QR advisory lock. For merges, reassignments and every `releaseTable` path, including offline replay, pre-acquire all affected table keys before slot 4.

Public submission and withdrawal require no shift mutation. Their serialization must never subsequently request an earlier shift or branch-bills lock.

Admission subject locks must use deterministic ordering. Keep non-commercial network admission in its own short transaction.

### 9.3 Approval algorithm

Implement in `src/lib/restaurant-qr/acceptance.ts`.

1. Authenticate, validate the body and resolve the current actor.
2. Perform a scoped non-locking lookup sufficient to identify the required branch, table and candidate order.
3. Enter the existing restricted tenant transaction and deferred-effects scope.
4. Establish current membership, review permission, restaurant eligibility and branch scope.
5. Recover an authorized identical committed operation where applicable.
6. Use `lockTableBillWrites` and `canChangeTableBillAmount` from `src/lib/pos/open-table-bills.ts`.
7. Acquire all shared kitchen routing keys (3a) for dispatch, then the ordered QR table keys (3b).
8. Lock an existing candidate bill through `lockBill` and reject a pending offline action, or verify the explicit expectation that no running order exists.
9. Lock the physical table, publication, ordering period and request using the documented consistent order.
10. Recheck that every relationship matches the original tenant, branch and physical table.
11. Evaluate the authoritative database clock and original expiry.
12. Recheck publication state, opening state, request revision and confirmed quote.
13. Enforce `assertUnpaid`, editable status, active split protection, the open-attempt checks in section 8.5 and the current bill version.
14. Recheck server eligibility, applicable profile rules, storage quota and referenced staff.
15. Recalculate the authorized prices.
16. Commit a non-commercial reconfirmation transition and return the safe refusal when an increase is detected.
17. Otherwise prepare the accepted commercial writes.
18. For first creation, apply company scope, verify the physical claim and obtain the existing `RO` number through `nextCounterNumber`.
19. Acquire any required item locks in stable ID order before tracked inserts that can take `tenant_usage`.
20. Create or update the existing restaurant order using the current branch.
21. Insert dedicated accepted restaurant lines and retain their returned identities.
22. Recalculate the bill through canonical pricing.
23. Dispatch exactly those accepted quantities using the routing keys held since step 7. Preserve the kitchen child order of `kitchen_orders`, `kitchen_station_portions`, then `kitchen_order_items`, with stable ID ordering within each set.
24. Persist accepted request state, line associations, batch identity, audit event and operation outcome.
25. Return the updated bill version and safe review outcome.
26. Flush branch-scoped notifications only after commit.

Use a single well-defined version advancement for the resulting restaurant state. Do not return the version preceding kitchen submission.

### 9.4 First-order concurrency

Retain `ro_running_table` as the database backstop.

Use `src/lib/pos/restaurant-table-conflict.ts` to recognize the existing uniqueness violation.

An approval expecting no bill must not silently append to a newly created staff order. Require a fresh review of that new bill.

A branch-scoped reviewer may append to a legitimately visible order. They cannot use QR to claim an unassigned company table.

### 9.5 Deadline behavior

The database clock is authoritative.

Use a protected conditional transition and evaluate current time immediately before the approval decision becomes effective. Do not use the transaction start time as the final deadline check after waiting for locks.

At `submitted_at + 10 minutes`, the unresolved request is ineligible.

Expiry must be effective even when no sweeper runs.

- Derive expired status on reads.
- Persist expiry conditionally during protected mutations.
- Materialize unresolved expired records in bounded maintenance batches.
- Deduplicate expiry activity.
- Exclude expired rows from outstanding capacity immediately.

Period closure follows the same principle.

### 9.6 Idempotency and tracked inserts

`billCommand` and `runIdempotentWrite` are existing precedents for actor-bound operations and authorized replay.

Review their reservation timing before reuse. An early tracked insert must not indirectly acquire `tenant_usage` before resources that the operation still needs.

Where necessary, use an untracked coordination mechanism or defer tracked outcome persistence until the commercial locks are held.

Use unique constraints and deterministic normalized operation digests.

Do not store reusable public references or guest credentials inside idempotency responses.

### 9.7 Lock documentation and proof

Update `docs/pospay/LOCK_ORDER.md` and the applicable lock-order comment in `src/lib/validation/tenant-references.ts`.

Record the actual implemented order for QR-specific resources, physical table rows, protected payment attempts and ordering periods.

Prove the relevant races with genuine concurrent transactions where PGlite cannot reproduce the lock behavior.

## 10. Kitchen integration

### 10.1 Selected-portion submission

Extend `src/lib/pos/restaurant-kitchen.ts` with a transaction-level function accepting the approved restaurant line IDs and approved quantities.

Suggested internal contract:

```ts
type ApprovedPortion = {
  restaurantOrderItemId: string
  quantity: number
}

type ApprovedQrSubmission = {
  requestId: string
  portions: readonly ApprovedPortion[]
}
```

The implementation must:

- Use the existing locked bill and `kitchenProjection`.
- Verify each selected line belongs to that bill and tenant.
- Verify requested quantities equal the newly accepted unsent portions.
- Reject duplicates, missing lines and invalid allocations.
- Calculate the batch number using the existing order-local sequence.
- Insert one `kitchenOrders` header and selected `kitchenOrderItems`.
- Preserve the existing `submittedQuantity` and withdrawal accounting.
- Leave unrelated unsent portions untouched.
- Return the resulting batch and updated order version.

Preserve `submitHeld` for existing callers.

### 10.2 Progress and physical preparation

Reuse:

- `aggregatePreparation`
- `ticketState`
- `prepareLine`
- `prepareTicket`
- `withdraw`
- `settleKitchen`

Derive guest progress only from allocations belonging to the original approved request.

Do not infer a guest's status from the entire shared order or an unrelated kitchen batch.

When all relevant food has been withdrawn, use the existing correction evidence to provide a safe contacted-staff or corrected state.

### 10.3 Printing and recovery

Integrate with:

- `src/app/api/kitchen-orders/route.ts`
- `src/app/api/kitchen-orders/[id]/print/route.ts`
- `src/lib/print/documents.ts`
- `src/lib/print/output-mode.ts`
- `src/lib/print/device-print-state.ts`
- `src/hooks/useKitchenTicket.ts`
- `src/hooks/useKitchenAutoPrint.ts`
- `src/components/restaurant/KitchenPrintActions.tsx`

Kitchen documents may display QR origin, table, accepted choices and preparation notes.

They must exclude quotations, financial adjustments, public/private credentials and guest metadata.

Persisted batch identity governs recovery. Browser printing failure must never cause commercial re-approval.

## 11. Offline register design

### 11.1 Explicit online boundary

Do not introduce any of the following in the offline command vocabulary:

```text
qr.open
qr.submit
qr.confirm
qr.accept
qr.reject
qr.withdraw
```

Use explicit online-route guards in the QR feature. QR actions must not invoke the generic offline interception and replay mechanism implemented through `isPrepared` and `direct`.

A disconnected guest may retain an unsubmitted draft. Explicit guest action is required after reconnecting.

A lost response represents an uncertain outcome until status or idempotent replay establishes the committed result.

### 11.2 Confirmed restaurant snapshots

Inspect and integrate:

- `src/lib/pos/offline/snapshot.ts`
- `src/lib/pos/offline/prepare.ts`
- `src/lib/pos/offline/queue.ts`
- `src/lib/pos/offline/store.ts`
- `src/lib/pos/offline/orders.ts`
- `src/lib/pos/offline/replay.ts`
- `src/lib/pos/offline/sync.ts`
- `src/lib/pos/offline/settlement.ts`
- `src/lib/pos/offline/recovery.ts`
- `src/lib/pos/offline/review.ts`

An accepted line is an ordinary confirmed restaurant line.

Retain its accepted price, modifier evidence, actual version and submitted quantities. Include origin metadata only where required for existing operational display.

Exclude:

- Pending QR requests.
- Private guest credentials.
- Public table references.
- Admission-control records.
- Authority to approve QR requests offline.

### 11.3 Concurrent server changes

When a disconnected register holds local edits and the server accepts a QR addition:

- Preserve the local signed command and evidence.
- Compare the stored base version with the current server bill.
- Do not silently replace the server's accepted lines.
- Present the existing reconciliation or review outcome.
- Preserve applicable payment-attempt and handoff evidence.
- Recover the authoritative latest bill after resolution.

The register's `mergeBills`, `submitPortions`, `automaticBatch` and handoff handling must respect quantities already dispatched online.

### 11.4 Kitchen handoff

Use the existing `handed`, `not_handed` and `uncertain` evidence.

A confirmed QR batch cannot become an unsent local portion merely because the device missed its notification.

An uncertain handoff requires the existing recovery decision. It must not generate another original kitchen instruction automatically.

## 12. UI and localization

### 12.1 Guest experience

Create a lightweight standalone Arabic-first menu.

Required states:

- Loading.
- Unavailable publication.
- Published menu with ordering closed.
- Open table.
- Paused ordering.
- Empty category or unavailable product.
- Required selection errors.
- Revised quotation.
- Pending review.
- Rejected, withdrawn and expired requests.
- Accepted and preparation progress.
- Offline draft.
- Uncertain submission and recovery.
- Rate-limit retry guidance.

Do not include POS navigation, staff authentication requirements, customer registration or any seating-code input.

### 12.2 Staff experience

Integrate with:

- `src/app/c/[slug]/restaurant/tables/page.tsx`
- `src/app/c/[slug]/restaurant/orders/page.tsx`
- `src/app/c/[slug]/pos/page.tsx`
- `src/app/c/[slug]/restaurant/kitchen/page.tsx`
- `src/components/restaurant/OrderDetailDrawer.tsx`
- `src/components/restaurant/OrderReceipt.tsx`
- `src/app/c/[slug]/activity-log/page.tsx`

Provide branch publication controls, printable references, explicit open/close actions and a shared review inbox.

The approval dialog must display current request contents, age, quotation, physical table and the applicable bill version.

Present refusal as a first-class action. Never default to automatic approval.

Disable protected controls during submission, stale authorization, offline operation and outstanding request refresh.

### 12.3 UI conventions

Before implementing components:

1. Read `.agents/skills/ui-sdk/SKILL.md`.
2. Read `node_modules/@ui-sdk/react/docs/llms.txt`.
3. Read relevant sections of `core.md` and `rendering.md`.
4. Read the relevant local Next.js guides under `node_modules/next/dist/docs/`.

Migrate touched handwritten UI components in place, preserving their existing props and exports. Use ui-sdk for new components where suitable.

Add translations in:

- `messages/ar/restaurant.json`
- `messages/en/restaurant.json`
- `messages/ar/pos.json`
- `messages/en/pos.json`
- `messages/ar/settings.json`
- `messages/en/settings.json`
- Applicable existing error and print namespaces.

Use Latin digits, Gregorian dates, tenant formatting and currency-specific precision.

Preserve all columns of staff data tables on phones using bounded horizontal scrolling inside their containers.

Verify 390, 820, 1024 and 1440 px in Arabic and English.

## 13. Operational activity and observability

Create `src/lib/restaurant-qr/activity.ts`.

Record:

- Publication changes, printing, rotation and revocation.
- Opening, extension, closure and expiry.
- Submission.
- Quotation revision and confirmation.
- Approval and refusal.
- Guest withdrawal.
- Relevant commercial correction and reversal references.

Each successful business transition has a stable event identity and a single committed audit record.

Use existing correction and invoice records as the source of commercial history. Do not copy complete payment documents into QR activity.

Provide aggregate operational signals for:

- Request counts by lifecycle.
- Review latency.
- Expired requests.
- Rate refusals.
- Admission infrastructure failures.
- Acceptance transaction failures.
- Kitchen notification recovery.

Exclude raw credentials, full public URLs, guest notes, sensitive payment information and reusable browser data from telemetry.

Use branch-scoped effects through the existing deferred notification infrastructure.

Public guest progress uses its own authorized status reads. Guests must not subscribe to staff event channels.

## 14. Test strategy

### 14.1 PGlite

Use:

- `src/lib/db/test-support/restaurant-fixture.ts`
- `src/lib/db/test-support/restaurant-bill-split-fixture.ts`
- `src/lib/db/test-support/offline-fixture.ts`
- `src/lib/db/test-support/replay-pglite.ts`
- `src/lib/db/test-support/replay-migrations.ts`

Add `src/lib/db/test-support/restaurant-qr-fixture.ts`.

Seed:

- Restaurants A and B.
- Two branches per restaurant.
- Identical table labels with distinct physical identities.
- Eligible and ineligible products.
- Active, inactive and required modifier groups.
- Open, paused, closed and replaced publications.
- Distinct guest identities.
- Company-wide and restricted staff identities.
- Custom permissions and revoked permissions.
- Existing open orders, split bills, protected attempts and completed orders.

Run persistence assertions through the restricted application role. Migration-owner seeding is separate.

### 14.2 Jest

Use Jest for:

- Deterministic availability windows.
- Quote comparison and currency precision.
- Validation boundaries.
- Refusal precedence and public response projection.
- Effective authorization hooks.
- Translation completeness.
- Offline queue exclusions.
- Status aggregation.
- Print document projection.
- Component states and recovery.

Use actual PGlite persistence for database behavior. Do not substitute mocked persistence for ownership, transaction or financial tests.

### 14.3 Genuine concurrency

Create `*.pg.test.ts` only for behaviors requiring separate PostgreSQL sessions.

Required races:

1. Two approvals of one request.
2. Two different requests for the same empty table.
3. Ordinary staff creation against first QR approval.
4. Approval against withdrawal.
5. Approval against refusal.
6. Approval against table closure or reference rotation.
7. Approval waiting past the ten-minute deadline.
8. Approval against shift close.
9. Approval against split allocation.
10. Approval against protected payment creation.
11. Approval against checkout.
12. Concurrent last-allowance submissions across application instances.

Use local throwaway PostgreSQL only. Prove absence of duplicate effects, incorrect successes and lock-order failures.

### 14.4 Existing regression suites

Retain and exercise the related suites, including:

- `src/app/api/__tests__/order-to-kitchen-table-claim.pglite.test.ts`
- `src/app/api/__tests__/order-to-kitchen-submission.pglite.test.ts`
- `src/app/api/__tests__/order-to-kitchen-submission-retry.pglite.test.ts`
- `src/app/api/__tests__/order-to-kitchen-exact-money.pglite.test.ts`
- `src/app/api/__tests__/order-to-kitchen-retractions.pglite.test.ts`
- `src/app/api/__tests__/order-to-kitchen-settlement.pglite.test.ts`
- `src/app/api/__tests__/restaurant-bill-split-guards.pglite.test.ts`
- `src/app/api/__tests__/restaurant-bill-split-accounting.pglite.test.ts`
- `src/app/api/__tests__/restaurant-bill-split-returns.pglite.test.ts`
- `src/app/api/__tests__/offline-kitchen.pglite.test.ts`
- `src/lib/print/__tests__/kitchen-documents.pglite.test.ts`
- `src/lib/print/__tests__/kitchen-ticket.test.ts`

### 14.5 Quantitative validation

Prepare reproducible fixtures and evidence for SC-001 through SC-013.

Record the pilot connection, device, application revision, data volume and measurement method for latency tests.

Do not claim usability or load targets from unit-test results alone.

## 15. Validation quickstart for implementation

This sequence describes future implementation validation.

1. Confirm the integrated station dependencies and PM migration number.
2. Establish the two-tenant fixture and record the baseline.
3. Demonstrate failing tests for the new feature and identified integration gaps.
4. Replay the migration against clean and representative pre-feature fixtures.
5. Exercise the ordinary public menu, submission and staff review journey.
6. Verify refusal of a request originating from a copied QR.
7. Approve food on a mixed bill with unrelated held portions.
8. Reprice and reconfirm before the original deadline.
9. Exercise split, checkout, full and partial returns and eligible voids.
10. Disconnect and synchronize an eligible offline register.
11. Exercise restricted roles and revoked permissions.
12. Record isolation, load, concurrency and eight-combination UI evidence.

The coordinator runs the existing mandatory gates before review:

```text
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

These commands are listed as implementation obligations. They were not executed during this planning pass.

## 16. Delivery order and quality gates

| Increment | Scope | Dependency |
|---|---|---|
| A | Schema, restricted public context, permissions, mandatory admission and isolation fixtures | PM migration coordination |
| B | Publication, administration, opening and guest menu | A |
| C | Request lifecycle, quotation, private status and expiry | A, B |
| D | Review, atomic bill integration and selected kitchen dispatch | A–C |
| E | Checkout parity, payment protection, correction and offline reconciliation | D and integrated commercial dependencies |
| F | Activity, localization, performance and complete heavy verification | A–E |

A partial increment cannot expose public ordering before mandatory protection and review behavior are present.

The implementation coordinator follows `docs/pospay/PIPELINE.md` and constitution 1.1.1.

- Test-first implementation.
- All four mandatory gates.
- Independent reviewer outside the implementation family.
- Heavy-tier debate and findings disposition.
- Coordinated migration numbering and merge sequencing.
- Required GitHub Codex bot review.
- PM-controlled merge.
- Separate production authority and post-deploy verification.

## 17. Complexity tracking

| Design cost | Reason | Boundary |
|---|---|---|
| Dedicated ordering periods | Existing occupancy cannot represent an explicitly open, empty table | No new restaurant table status enum |
| Private browser identity | Guests sharing a table must see separate histories | No customer registration |
| Immutable request quotations | Staff approval may occur after commercial terms change | No duplicate checkout engine |
| Selected kitchen dispatch | Existing `submitHeld` sends unrelated held portions | Existing manual and settlement behavior preserved |
| Mandatory shared admission controls | Anonymous mutations require consistent protection across instances | No broad change to unrelated public-read behavior |
| Scoped public tenant context | Existing system scope is company-wide | Restrict to verified tenant and one branch |
| Protected-attempt association | Ordinary unpaid checks cannot establish all protected payment conditions | Reuse the 0185 association and verify the accepted bill version under lock |

## 18. Post-design constitution review

The proposed design preserves all seven principles.

The largest implementation risks are the public tenant bootstrap, shared-table locking, payment-attempt coordination and the timing of tracked inserts relative to `tenant_usage`.

These require explicit implementation evidence before release.

The schema definitions, research decisions, API contracts and quickstart are embedded in this plan to keep the requested four-artifact delivery self-contained.



## PM decision 2026-12-19 — QR inactivity switch-off

The `qr_ordering_periods.expires_at` safeguard is a per-branch setting (default 4 hours, pilot flag) measured from the last staff activity on the table. On expiry it only disables new QR submissions and expires unresolved QR requests. It must never close, modify or settle the table, its bill, its order lines or any payment. Tests (T047) assert the bill total, lines, status and payments are byte-identical before and after expiry.
