# Data model — Offline POS with a durable queue

The [specification](spec.md) defines behaviour. The [contracts](contracts/) define operations and authority.

Names introduced here are proposed schema and browser storage names.

Station 5.0's restaurant tables and modules are planned dependencies. Revalidate them against its merged implementation before writing migrations.

## 1. Ownership and identity

A tenant is the company represented by `tenants.id`.

A restaurant branch belongs to an activity through `branches.activity_id`. Validate the applicable `activities.business_type`.

Use the company user in `users.id` as the business actor. Preserve the original membership identity where applicable.

A device is one enrolled installation on one origin. It belongs to one tenant, restaurant activity, branch and POS profile.

An enrollment can serve different cashiers through separate online sign-ins. Their business partitions remain separate.

A financial record also carries the original `pos_opening_entry_id` and warehouse.

| Identity | Source | Lifetime |
|---|---|---|
| `deviceId` | Server enrollment UUID | Installation lifetime |
| `devicePrefix` | Server-assigned unique prefix | Never reused within the tenant |
| `grantId` | Server-issued UUID | One bounded authority period |
| `snapshotId` | Server-issued UUID | One confirmed selling snapshot |
| `clientOrderId` | Device UUID for a new order | Permanent within tenant |
| `restaurantOrderId` | Confirmed station 5.0 UUID | Authoritative restaurant identity |
| `clientLineId` | Stable UUID for an offline line | Original line lifetime |
| `actionId` | Device UUID | Permanent operation identity |
| `idempotencyKey` | Device UUID | One immutable command |
| `deviceSequence` | Installation counter | Never decreases |
| `batchId` | Device UUID for a new offline submission | Permanent kitchen batch identity |
| `receiptSequence` | Installation counter | Never decreases or repeats |
| `reviewId` | Server UUID | One review case |
| `decisionId` | Manager command UUID | One immutable decision |

Generate UUIDs with a cryptographically secure browser source.

Do not use timestamps as identifiers or ordering authority.

## 2. PostgreSQL changes

### 2.1 `pos_offline_devices`

One enrollment and its current state.

| Column | Type | Rule |
|---|---|---|
| `id` | uuid | Primary key. |
| `tenant_id` | uuid | Required company. |
| `activity_id` | uuid | Required restaurant activity. |
| `branch_id` | uuid | Required original branch. |
| `pos_profile_id` | uuid | Required enrolled register. |
| `label` | varchar(100) | Manager-facing device name. |
| `receipt_prefix` | varchar(8) | Uppercase hexadecimal. Immutable. |
| `public_key` | jsonb | Public P-256 verification key only. |
| `key_thumbprint` | varchar(64) | SHA-256 public-key identity. |
| `grant_version` | integer | Positive. Increment on revocation. |
| `device_credit_cap` | numeric(14,3) | Non-negative. Default zero. |
| `currency` | varchar(3) | Confirmed tenant currency. |
| `last_received_sequence` | bigint | Highest observed device sequence. Default zero. |
| `last_receipt_sequence` | bigint | Highest confirmed receipt counter. Default zero. |
| `last_sync_at` | timestamptz | Last complete authorized selling sync. Nullable. |
| `enrolled_by` | uuid | Actual manager. |
| `enrolled_at` | timestamptz | Server confirmation time. |
| `revoked_by` | uuid | Nullable manager. |
| `revoked_at` | timestamptz | Null while active. |
| `revocation_reason` | text | Required when revoked. |

Constraints:

- Unique `(tenant_id, id)`.
- Unique `(tenant_id, receipt_prefix)`.
- Unique `(tenant_id, key_thumbprint)`.
- Unique `(tenant_id, branch_id, id)` for branch-qualified children.
- Positive version, non-negative caps and counters.
- Valid revocation field combinations.

A revoked device remains identifiable. Do not reactivate it in place.

A replacement enrollment receives a new device ID, key and prefix.

High-water marks detect gaps. They do not prove that every lower action succeeded. Use the action records for individual outcomes.

### 2.2 `pos_offline_grants`

Server issuance, revocation and recovery reference.

| Column | Type | Rule |
|---|---|---|
| `id` | uuid | Grant ID. |
| `tenant_id`, `branch_id`, `device_id` | uuid | Enrollment scope. |
| `user_id` | uuid | Original verified company user. |
| `membership_id` | uuid | Original membership when applicable. |
| `grant_version` | integer | Enrollment version at issue. |
| `signing_key_id` | varchar(64) | Historical verification key. |
| `grant_digest` | varchar(64) | SHA-256 digest of issued signed bytes. |
| `credential_id_digest` | varchar(64) | Original personal unlock credential binding. |
| `permissions` | jsonb | Bounded offline action allowlist. |
| `issued_at`, `expires_at` | timestamptz | Server authority window. |
| `revoked_at` | timestamptz | Individual revocation time when applicable. |
| `revocation_reason` | text | Required for individual revocation. |

Do not store an executable bearer grant or an account session token in this table.

Require:

```text
issued_at < expires_at
expires_at <= issued_at + 24 hours
```

Use a tenant-qualified device relationship.

Limit ordinary authorization to an active device with matching version, active tenant, active current user and applicable active account and membership.

An expired record remains available to verify old evidence.

The one-use sign-in proof is short-lived authentication state. Store its digest, binding, expiry and consumed time in the existing sign-in execution boundary or a dedicated short-lived record if that boundary cannot consume it atomically. It has no business replay authority.

### 2.3 Tenant idle setting

Use a tenant-owned `settings` row.

| Field | Value |
|---|---|
| `key` | `pos_offline_idle_minutes` |
| `value` | Positive integer text |
| `type` | Existing numeric setting convention |
| Missing value | 5 minutes |

Validate the submitted value and effective tenant before storing it.

Carry the effective interval in the signed authority. A disconnected client cannot increase it.

### 2.4 Permanent restaurant order identity

Extend station 5.0's `restaurant_orders`.

| Column | Type | Rule |
|---|---|---|
| `client_order_id` | uuid, nullable | Stable device-generated identity for orders created through the new POS flow. |
| `origin_device_id` | uuid, nullable | Enrolled origin when applicable. |

Create a unique index on `(tenant_id, client_order_id)` where `client_order_id IS NOT NULL`.

Preserve existing server-generated order identities. Do not invent historical device IDs or captured order UUIDs.

For an existing confirmed order without a client UUID, use its server UUID as the deterministic local identity. Preserve its confirmed `restaurantOrderId` and version.

Resolve existing bills by their locked server ID. Never create a second order to attach a missing offline identifier.

For new orders, preserve the permanent creation command result even if the restaurant record later reaches a terminal state.

No ordinary delete or archive operation may release a used client identity for reuse.

### 2.5 `pos_offline_actions`

One durable original business command or protected recovery record.

| Column | Type | Rule |
|---|---|---|
| `id` | uuid | Original action ID. |
| `tenant_id`, `branch_id`, `device_id` | uuid | Original authorized scope. |
| `grant_id` | uuid | Original grant where applicable. |
| `user_id` | uuid | Original company cashier. |
| `membership_id` | uuid, nullable | Original membership. |
| `pos_profile_id` | uuid | Original register. |
| `pos_opening_entry_id` | uuid, nullable | Original opening for financial work. |
| `client_order_id` | uuid | Permanent local order identity. |
| `restaurant_order_id` | uuid, nullable | Confirmed restaurant order. |
| `device_sequence` | bigint | Positive installation sequence. |
| `idempotency_key` | uuid | Original station 1.10 command key. |
| `operation` | varchar(50) | Allowed action discriminator. |
| `request_hash` | varchar(64) | SHA-256 of canonical immutable command. |
| `request_body` | jsonb | Minimized accepted original request and evidence. |
| `depends_on` | jsonb | Ordered predecessor action IDs. |
| `snapshot_id` | uuid, nullable | Authorized selling evidence. |
| `base_version` | timestamptz, nullable | Exact confirmed restaurant version where known. |
| `captured_at` | timestamptz | Device-reported event time. |
| `received_at` | timestamptz | First server receipt time. |
| `confirmed_at` | timestamptz, nullable | Server business confirmation. |
| `state` | varchar(32) | Current command outcome. |
| `reason_code` | varchar(80), nullable | Stable failure or review reason. |
| `result` | jsonb, nullable | Immutable accepted result and business references. |
| `sale_id` | uuid, nullable | Verified final sale. |
| `kitchen_order_id` | uuid, nullable | Confirmed kitchen batch where applicable. |
| `offline_receipt_no` | varchar(64), nullable | Original offline receipt reference. |
| `currency` | varchar(3), nullable | Financial currency. |
| `amount` | numeric(14,3), nullable | Original relevant amount. |
| `cash_retained` | numeric(14,3), nullable | Original cash kept after change. |
| `updated_at` | timestamptz | Latest server decision time. |

Constraints:

- Unique `(tenant_id, id)`.
- Unique `(tenant_id, idempotency_key)`.
- Unique `(tenant_id, device_id, device_sequence)`.
- Unique `(tenant_id, offline_receipt_no)` when present.
- Unique `(tenant_id, branch_id, id)` for recovery relationships.
- Check positive sequence, allowed operation and valid outcome.
- Require financial scope, opening, currency and exact amounts for settlement.
- Require immutable action content after first valid receipt.

Index by:

- `(tenant_id, branch_id, state, received_at)`.
- `(tenant_id, device_id, device_sequence)`.
- `(tenant_id, client_order_id)`.
- `(tenant_id, pos_opening_entry_id, state)`.
- `(tenant_id, user_id, received_at)`.
- `(tenant_id, sale_id)`.

Use typed and validated JSON. Do not store an unrestricted HTTP request, authentication header or arbitrary client-supplied HTML.

For completed commands, preserve enough accepted output to recover the original identity, version, amounts and related result. Minimize historical customer data independently of permanent identity protection.

### Command operations

| Operation | Caller |
|---|---|
| `order.create` | First restaurant save. |
| `order.update` | Permitted header and adjustment changes. |
| `line.add` | Add a priced item. |
| `line.update` | Correct held quantities, notes or eligible modifiers. |
| `line.remove` | Remove held quantities. |
| `kitchen.send` | Submit outstanding portions. |
| `kitchen.handoff` | Record or resolve the local handoff. |
| `sale.create` | Complete a cash or on-account sale, or supply an approved electronic settlement. |
| `payment.verify` | Preserve and reconcile an electronic attempt when Q2 permits it. |
| `order.complete` | Recover linked sale completion without another collection. |

Parking and reopening are local projection operations when no bill mutation is required.

Do not queue generic HTTP methods.

### 2.6 Kitchen identity and handoff

Use station 5.0's planned `kitchen_orders.id` as the confirmed batch UUID.

Allow the transaction-bound submission operation to accept a validated original offline UUID.

Extend `kitchen_orders` with:

| Column | Type | Rule |
|---|---|---|
| `offline_submitted_at` | timestamptz, nullable | Original device submission time. |
| `offline_handoff` | varchar(24), nullable | `not_handed`, `handed`, `uncertain` or `resolved`. |
| `offline_handoff_at` | timestamptz, nullable | Reported local disposition time. |
| `offline_handoff_by` | uuid, nullable | Original reporting actor. |

Keep server creation and update timestamps authoritative for reconciliation cursors.

Keep the original batch ID, quantities, line identities, modifiers and notes in the action evidence.

Record later handoff decisions through the action history. Do not replace the original evidence.

Use the existing `kitchen_order_items`, `submitted_quantity`, remaining quantity and `restaurant_order_item_voids` relationships.

An offline handoff cannot set a preparation status or change `left_screen_at`.

### 2.7 Offline credit

Use the existing `customers.credit_limit` as an applicable financial bound. It does not itself issue offline capacity.

Add a separately authorized offline customer cap.

| Table | Column | Type | Rule |
|---|---|---|---|
| `customers` | `offline_credit_cap` | numeric(14,3) | Non-negative. Default zero. |
| `pos_offline_devices` | `device_credit_cap` | numeric(14,3) | Non-negative. Default zero. |

Add `pos_offline_credit_allocations`.

| Column | Type | Rule |
|---|---|---|
| `id` | uuid | Allocation generation identity. |
| `tenant_id`, `branch_id`, `device_id` | uuid | Authorized installation. |
| `customer_id` | uuid | Eligible existing customer. |
| `currency` | varchar(3) | Same as company and device. |
| `allocated_amount` | numeric(14,3) | Original positive allocation. |
| `consumed_amount` | numeric(14,3) | Confirmed consumption. Default zero. |
| `released_amount` | numeric(14,3) | Explicitly reconciled unused capacity. Default zero. |
| `assigned_by` | uuid | Authorized manager. |
| `assigned_at` | timestamptz | Server allocation time. |
| `reconciled_at` | timestamptz, nullable | Final allocation reconciliation. |

Require:

```text
allocated_amount > 0
consumed_amount >= 0
released_amount >= 0
consumed_amount + released_amount <= allocated_amount
```

Use one active allocation per tenant, customer and device.

Lock customer rows before changing their aggregate allocation. Apply the applicable current financial limit and already posted exposure.

Use a locked device calculation for aggregate remaining capacity.

Each on-account settlement records its allocation ID and amount in the immutable action.

Reconcile consumption in the same transaction as the original sale.

A new snapshot may carry a new generation only after accounting for the previous generation's unresolved usage.

The local available amount is the smaller of the remaining customer allocation and remaining device amount.

### 2.8 Receipt association

Use `pos_offline_actions.offline_receipt_no` as the permanent source of the original reference.

Add `sales.offline_receipt_no` as a nullable lookup and receipt field.

Require unique `(tenant_id, offline_receipt_no)` on non-null sale references.

Retain existing `sales.invoice_no`, generated by the server's `INV` counter.

Write the sale reference and action's `sale_id` atomically.

The sale detail returns both numbers. The sales list searches both fields.

A pending electronic attempt has no paid receipt number. Preserve its separate attempt reference. Allocate a final sale reference only through confirmed settlement.

A cancelled print or copy does not consume another number.

### 2.9 `pos_offline_reviews`

One protected review case per original affected action.

| Column | Type | Rule |
|---|---|---|
| `id` | uuid | Review identity. |
| `tenant_id`, `branch_id` | uuid | Original company and branch. |
| `action_id` | uuid | Original durable action. |
| `category` | varchar(32) | `quarantine`, `conflict`, `late_cash`, `terminal` or `stock`. |
| `reason_code` | varchar(80) | Initial reason. |
| `state` | varchar(32) | Current review state. |
| `opened_at` | timestamptz | First server review time. |
| `original_amount` | numeric(14,3), nullable | Original financial exposure. |
| `unresolved_amount` | numeric(14,3), nullable | Remaining undisposed amount. |
| `currency` | varchar(3), nullable | Original currency. |
| `confirmed_snapshot` | jsonb, nullable | Minimized confirmed state considered during review. |
| `resolved_by` | uuid, nullable | Reviewing manager. |
| `resolved_at` | timestamptz, nullable | Final outcome time. |
| `resolution` | varchar(40), nullable | Confirmed decision. |
| `resolution_reason` | text, nullable | Required manager reason. |
| `result_sale_id` | uuid, nullable | Resulting existing or new sale. |
| `reconciliation_reference` | text, nullable | Approved external or existing reconciliation record. |

Unique `(tenant_id, action_id)`.

Index `(tenant_id, branch_id, state, opened_at)`.

A case can record several findings through its history. Do not create several independent decisions for the same money.

A case with a rejected order and undisposed money remains open.

### 2.10 `pos_offline_action_events`

Append-only evidence of attempts, outcomes and decisions.

| Column | Type | Rule |
|---|---|---|
| `id` | uuid | History entry. |
| `tenant_id`, `branch_id`, `action_id` | uuid | Original scope and action. |
| `event_type` | varchar(50) | Receipt, retry, replay, conflict, quarantine, verification, decision or final reconciliation. |
| `actor_user_id` | uuid, nullable | Current authorized actor when applicable. |
| `decision_id` | uuid, nullable | Stable manager command identity. |
| `request_hash` | varchar(64), nullable | Immutable decision fingerprint. |
| `recorded_at` | timestamptz | Server time. |
| `details` | jsonb | Validated, minimized audit facts. |

Require a unique non-null `(tenant_id, decision_id)`.

For financial events include the original and accepted amounts, tender, currency, retained cash, existing or resulting sale, invoice and reconciliation references.

For price changes include the captured and current item and modifier amounts, quantity, device, cashier and relevant timestamps.

For kitchen events include batch, original handoff and confirmed disposition.

For review events include the manager, reason, original action and resulting records.

Use existing `logActivityTx` where a corresponding activity entry is required. The durable history must be written inside the business transaction.

Do not rely on an asynchronous activity notification as the only audit record.

## 3. Browser database

### Database

Proposed database name `pospay-offline`.

Use a numbered IndexedDB schema version and a separate immutable action format version.

The partition identity contains:

```text
tenantId
activityId
branchId
deviceId
userId
posProfileId
```

Include `posOpeningEntryId` for financial data and opening-specific projections.

Do not select a partition solely by URL slug, browser origin or current account ID.

### Object stores

| Store | Key | Content |
|---|---|---|
| `installation` | `deviceId` | Public enrollment metadata, non-extractable device key, counters, durable high-water marks, readiness and writer lease. |
| `authority` | Partition | Encrypted grant, credential binding, wrapped data key, key ID, signed snapshot time, elapsed high-water mark and lock state. |
| `snapshots` | Partition and snapshot ID | Encrypted current configuration, price evidence, taxes, eligible customers, allowances and presentation data. |
| `bills` | Partition and client order ID | Encrypted local projection, server identity and version, local revisions, action dependencies and payment guard. |
| `actions` | Partition and action ID | Immutable encrypted command, sequence, status, request hash, sealed recovery envelope and last result. |
| `receipts` | Partition and receipt number | Frozen encrypted original receipt, payment identity, local time and eventual invoice association. |
| `allowances` | Partition and allocation ID | Original assigned amount, confirmed consumption and locally outstanding consumption. |

Use indexes for device sequence, order identity, outstanding state, original opening and receipt lookup.

Keep the minimum non-sensitive routing metadata available while locked.

Minimize cleartext store values. A locked screen must not expose order details through an ordinary UI query.

### Local command

Illustrative original action:

```json
{
  "formatVersion": 1,
  "actionId": "10000000-0000-4000-8000-000000000011",
  "idempotencyKey": "10000000-0000-4000-8000-000000000012",
  "deviceId": "10000000-0000-4000-8000-000000000001",
  "deviceSequence": "41",
  "clientOrderId": "20000000-0000-4000-8000-000000000001",
  "operation": "line.add",
  "dependsOn": [
    "10000000-0000-4000-8000-000000000010"
  ],
  "snapshotId": "30000000-0000-4000-8000-000000000001",
  "capturedAt": "2026-12-12T16:04:18.000Z",
  "body": {
    "clientLineId": "40000000-0000-4000-8000-000000000001",
    "itemId": "50000000-0000-4000-8000-000000000001",
    "quantity": 2,
    "unitPrice": "0.250",
    "notes": ""
  }
}
```

The complete encrypted record also includes the original scope, grant reference, opening where applicable and signed pricing evidence.

Represent bigint sequences as decimal strings in JSON.

Treat the original operation, content and identifiers as immutable.

Changing a local projection does not modify an earlier queued action.

### Encrypted records

Use AES-256-GCM with a fresh random nonce for each encryption.

Bind partition, store, primary key and format version as associated data.

Protect the data key through the original cashier's verified PRF-derived wrapping key.

Use a distinct server recovery envelope for each unresolved action. Its evidence must remain uploadable after revocation without exposing the cashier's decrypted partition.

Do not persist a password, PIN, card credential, payment provider secret, session cookie copy or reusable sign-in token.

## 4. Transaction boundaries

### Local order mutation

1. Verify active authority, scope and available storage.
2. Obtain the installation writer.
3. Read the current local revision and previous action.
4. Validate permitted changes and exact prices.
5. Allocate the device sequence and immutable action ID.
6. Prepare encrypted payloads and recovery evidence.
7. Open one IndexedDB read-write transaction.
8. Compare the expected revision and counters.
9. Write the updated projection, action and counters.
10. Return success after transaction completion.

Prepare asynchronous cryptographic work outside the short IndexedDB transaction. Recheck the original revision before committing.

A failed comparison retries preparation against the current projection. It never accepts the stale draft twice.

### Local settlement

Prepare the full settlement before asking the cashier to accept money.

Reserve sufficient space and prepare the immutable payment attempt, receipt and any required automatic kitchen batch.

Persist the protected attempt before the physical tender handoff. Preserve an uncertain attempt across a crash at the handoff boundary.

After the cashier confirms receipt, atomically record the accepted payment, associated kitchen submission, consumed allowance where applicable, frozen receipt and bill protection.

If the initial durable preparation fails, refuse collection.

If confirmation cannot be saved after actual physical collection, retain the prepared attempt as money potentially received. Require explicit recovery. Never offer another automatic collection.

An unfinished preparation without physical receipt remains recoverable as an attempt. It does not become a paid bill automatically.

### Server replay

Preserve station 5.0's lock hierarchy.

1. Verify current actor, original provenance and effective scope.
2. Resolve the permanent action identity and station 1.10 reservation.
3. Resolve the original opening and financial branch.
4. Lock the applicable opening before the restaurant order.
5. Lock the existing restaurant parent or the first table claim.
6. Lock applicable lines, kitchen headers and allocations in stable order.
7. Acquire applicable customer and allowance locks consistently with the financial writer.
8. Validate version, ancestry, ownership, quantities, prices and financial evidence.
9. Execute the existing command.
10. Store the result, business links, audit facts and completed idempotency reservation.
11. Commit.
12. Flush deferred effects.

Revalidate the exact lock order against station 5.0's merged financial writer. Use one hierarchy across online, offline and manager-resolution callers.

A business operation failure rolls back its writes and successful reservation. Record its recoverable review state in a separate safe transaction.

Protect concurrent first submissions with unique constraints and locked reads. On a constraint race, reload and compare the original durable result.

## 5. State transitions

### Register authority

| Current state | Event | Result |
|---|---|---|
| Unprepared | Successful enrollment | Enrolled. |
| Enrolled | Fresh online sign-in and grant | Authorized for preparation. |
| Authorized | Complete scoped snapshot and storage checks | Ready. |
| Ready | Hosted service unavailable | Offline while authority remains valid. |
| Offline | Idle interval ends | Locked. |
| Locked | Same-user verification and valid authority | Restore authorized register. |
| Offline | Time cannot be established | Selling suspended. |
| Offline | Grant or maximum age expires | Stopped. Outstanding work quarantined. |
| Any active state | Confirmed revocation or scope loss | Stopped and quarantined. |
| Stopped | Authorized recovery and complete preparation | Ready under current authority. |

A revoked device cannot transition back to ready through an ordinary snapshot.

### Action outcomes

| State | Meaning | Permitted next outcome |
|---|---|---|
| `prepared` | Durable payment attempt awaiting disposition. | Local acceptance, verified cancellation or review. |
| `queued` | Locally accepted, no confirmed server result. | Uploading or quarantine. |
| `uploading` | A request is outstanding. | Confirmed, unknown, blocked, conflict, rejected or quarantine. |
| `unknown` | Delivery or response is uncertain. | Retry identical command or review. |
| `blocked` | An earlier required action is unresolved. | Resume after its prerequisite resolves. |
| `conflict` | Confirmed business state differs. | Manager decision or authorized refresh and correction. |
| `rejected` | Permanent refusal. | Recorded disposition or manager correction. |
| `pending_verification` | Electronic outcome unknown. | Approved, declined or retained pending. |
| `quarantined` | Authority prevents ordinary replay. | Authorized review. |
| `confirmed` | Business transaction committed. | Authorized result recovery. |
| `resolved` | Final authorized non-replay disposition recorded. | Historical lookup. |

An unanswered `uploading` action becomes `unknown` on restart.

Count every distinct non-final action visible to the authorized scope. Include unanswered attempts, rejected actions and retained quarantine cases.

### Payment protection

| State | Checkout permitted |
|---|---|
| Unpaid, no outstanding attempt | Yes, subject to eligibility. |
| Prepared or uncertain | No. Resolve the original attempt. |
| Locally completed | No. Reprint or sync only. |
| Electronic pending | No. Await original verification. |
| Confirmed sale awaiting completion | No. Recover the linked completion. |
| Different sale already exists | No. Reconcile extra money. |
| Verified decline with no received funds | Yes, after the original attempt is explicitly disposed. |
| Fully reconciled | No further settlement of that sale. |

### Kitchen handoff

| Local disposition | Confirmed processing |
|---|---|
| Saved, confirmed not handed | Deliver outstanding work through the station 5.0 send path. |
| Handed | Preserve the original batch and mark it as locally delivered. No second original instruction. |
| Uncertain | Preserve evidence and require verification before original reissue. |
| Explicitly resolved | Apply the recorded disposition once. |
| Already departed | Preserve historical observation. Never reopen automatically. |

### Review

| Current state | Decision | Result |
|---|---|---|
| Open | Approve valid work | Execute or recover the original action. |
| Open | Correct permitted association | Validate the selected association and apply once. |
| Open | Reject without money | Record final reason and preserve evidence. |
| Open | Reject with money | Await money disposition. |
| Awaiting money | Approved reconciliation | Link resulting records and reduce unresolved amount. |
| Any unresolved state | Uncertain terminal report | Remain open. |
| Any unresolved state | Failed posting | Remain open without partial business effects. |
| Resolved | Repeated identical decision | Return the original outcome. |

## 6. Isolation and lifecycle

### Tenant and branch protection

Use tenant-owned tables with `tenant_id NOT NULL`.

Enable and force RLS.

Follow the existing `tenant_isolation_policy` pattern with both `USING` and `WITH CHECK` against:

```text
nullif(current_setting('app.tenant_id', true), '')::uuid
```

For branch-owned rows add the existing restrictive `branch_scope_policy` pattern:

```text
pospay_branch_scope_all()
OR branch_id = ANY(pospay_branch_scope_ids())
```

Apply it to reads and writes.

Grant only the operations required by the application role. Deny ordinary update and delete access to append-only action events.

Use existing `withAuthTenant`, `withAuthTenantTransaction`, `withTenant` and `withTenantTransaction`.

Use `scopeOf`, `branchFilter`, `requireBranchAccess`, `visibleRow` and applicable row visibility helpers.

Register new routes and tables in the branch coverage mechanism.

The recovery intake's verified system context requires explicit tenant, device and branch predicates. It cannot act as a company-wide query interface.

### Foreign-key deletion actions

| Relationship | Required behaviour |
|---|---|
| Tenant to offline devices, actions, reviews, allocations and events | Tenant ownership cascade. |
| Device to grants and allocations | Tenant-qualified ownership. Preserve enrollment while outstanding evidence exists. |
| Action to reviews and events | Tenant-qualified ownership cascade. Normal application deletion prohibited. |
| Offline action to restaurant order, kitchen batch and sale | Nullable tenant-qualified references. Clear only the reference column when an authorized lifecycle operation removes the parent. Preserve original immutable identifiers in evidence. |
| Device to POS profile and activity | Tenant-qualified reference. Preserve ordinary deactivation. Arrange cascade or nullable historical pointers consistently with supported deletion order. |
| Action to opening | Preserve original opening identity in evidence. Use a nullable relational pointer with column-specific `SET NULL` for lifecycle deletion. |
| Financial links to original actor and manager | Tenant-qualified references. Preserve identity in audit evidence. Use deferred checks or column-specific nullable pointers where deletion order requires them. |
| Customer to credit assignments | Tenant-qualified ownership. Prevent ordinary removal while outstanding exposure exists. |
| Restaurant order to origin device | Nullable tenant-qualified reference. Preserve `client_order_id`. |

Do not use a composite `SET NULL` that clears `tenant_id` or the authoritative branch stamp.

Match the actual composite unique keys in `schema.ts`. Add the required tenant-qualified parent indexes in the migration where absent.

`src/lib/billing/delete-tenant.ts` currently deletes kitchen allocations, kitchen orders, restaurant lines and restaurant orders before sales. It later deletes customers, users and the tenant.

Preserve that supported order. Use explicit tenant-qualified deletion of new dependent records in `cascadeDeleteTenant` only when ownership cascades and deferred checks cannot satisfy the existing lifecycle.

The existing POS profile and opening omission remains a separate defect. Test supported deletion using a company without those legacy blockers. Exercise enrollment and opening reference behaviour in separate isolated fixtures.

## 7. Migration discipline

Proposed initial migration:

```text
drizzle/NNNN_offline_pos.sql
```

The number is assigned by the PM.

The inspected journal ends at `0159_attachment_branch_scope`. Do not reserve the next number from that observation.

If the shipping slices require separate migrations, use PM-assigned contiguous entries for:

```text
drizzle/NNNN_offline_pos_devices.sql
drizzle/NNNN_offline_pos_commands.sql
drizzle/NNNN_offline_pos_settlement.sql
```

Update `drizzle/meta/_journal.json` with a strictly later `when` for each entry.

Use one journaled SQL file per assigned migration. Include no `BEGIN`, `COMMIT`, loose policy scripts or production backfill.

Add nullable fields for historical orders, batches and sales. Default new offline exposure to zero.

Do not infer historical customer authorizations, device identities, receipt references or kitchen handoffs.

Test:

1. Replay through the preceding migration.
2. Seed existing orders, sales, kitchen work, customers and two tenant partitions.
3. Apply the proposed migration inside the startup transaction boundary.
4. Check historical values and new defaults.
5. Exercise restricted-role RLS and foreign-key failures.
6. Roll back a deliberately failing isolated migration transaction.
7. Replay from an empty database.
8. Exercise supported tenant deletion and independent pointer removal.

Describe any existing-data change explicitly in the PR.

## 8. Retention and clearing

Keep permanent server order and action identities beyond ordinary idempotency cleanup.

Keep unresolved local actions without age-based deletion.

After confirmed reconciliation, retain only the locally needed recent receipt and running-bill projections. Reprint older synchronized receipts from authorized server detail.

Replace old snapshot records only when no outstanding action depends on their evidence.

On sign-out or company switch, lock the original partition and remove decrypted memory. Do not submit it through another user's session.

On deauthorization, clear unnecessary synchronized customer and selling data safely. Retain protected unresolved evidence.

A device reset requires confirmation that every unresolved action reached protected server storage and received an authorized final decision.

An external browser wipe can destroy the only surviving copy. Flag detectable counter gaps or enrollment mismatches. Require new online preparation.
