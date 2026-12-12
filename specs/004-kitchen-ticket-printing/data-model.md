# Data model — Station 5.3

All tables below are proposed additions unless identified as existing or planned by station 5.0.

Use UUIDs for application identities and `timestamptz` for new operational instants. Generate timestamps in the database. Capture the original business event time separately from print activity.

## Existing and planned sources

| Source | Relevant fields | Printing use |
|---|---|---|
| `tenants` | `id`, `name`, `address`, `phone`, `currency`, `date_format`, `time_format`, `timezone` | Business and display facts. |
| `branches` | `tenant_id`, `id`, `activity_id`, `name`, `is_active` | Destination ownership and activity checks. |
| `activities` | `tenant_id`, `id`, `business_type`, `is_active` | Applicable business and operational availability. |
| `pos_profiles` | `branch_id`, `print_receipt_on_complete`, `receipt_print_format`, `receipt_header`, `receipt_footer` | Original receipt preferences. |
| `pos_opening_entries` | `tenant_id`, `id`, `branch_id`, `pos_profile_id` | Effective register of the accepted sale. |
| `restaurant_orders` | `id`, `tenant_id`, `branch_id`, `order_no`, `order_type`, `table_id`, `customer_id`, `server_id` | Kitchen service identity. |
| `restaurant_order_items` | `id`, `order_id`, `item_name`, `modifiers`, `notes` | Accepted preparation instructions. |
| `kitchen_orders` | `id`, `tenant_id`, `restaurant_order_id`, `created_at`, planned `batch_no`, `left_screen_at` | Original batch and send time. |
| `kitchen_order_items` | `id`, `kitchen_order_id`, `restaurant_order_item_id`, planned `submitted_quantity`, `legacy_baseline_quantity` | Allocation identity and submitted quantities. |
| Planned `restaurant_order_item_voids` | `id`, `tenant_id`, `branch_id`, `correction_id`, `restaurant_order_id`, `restaurant_order_item_id`, `kitchen_order_item_id`, `quantity`, `reason`, `voided_at` | Exact withdrawn allocation and reason. |
| `sales` | `id`, `tenant_id`, `branch_id`, `invoice_no`, `created_at`, `customer_name`, `subtotal`, `discount_amount`, `tax_amount`, `tax_breakdown`, `total`, `change_amount`, `is_return`, `pos_opening_entry_id`, `restaurant_order_id` | Accepted receipt header and money. |
| `sale_items` | `id`, `sale_id`, `tenant_id`, `item_name`, `quantity`, `unit_price`, `discount`, `tax_amount`, `tax_breakdown`, `total`, `serial_number_ids` | Accepted receipt lines. |
| Planned 5.0 sale snapshots | `sales.restaurant_order_no`, `restaurant_order_type`, `restaurant_table_name`, `restaurant_server_name`, `sale_items.restaurant_order_item_id`, `restaurant_modifiers`, `restaurant_notes` | Immutable restaurant service and preparation details. |
| `payments` | `tenant_id`, `sale_id`, `branch_id`, `method`, `amount`, `sort_order`, `created_at`, `voided_at` | Original tender method, gross amount and ordering. |
| `sale_item_performers`, `users`, `item_serial_numbers` | Accepted performer associations, names, shares and serial text | Existing receipt details captured at sale creation. |

The 5.0 fields are planned. Verify their final names, constraints and calendar handling after merge.

`kitchen_orders` has no direct branch stamp. Its branch always comes through `restaurant_orders`.

## Printer assignments

New table `branch_printer_assignments`. Drizzle export `branchPrinterAssignments`.

| Column | Type | Rule |
|---|---|---|
| `id` | uuid | Primary key. |
| `tenant_id` | uuid | Required tenant. |
| `branch_id` | uuid | Required authorized branch. |
| `role` | text | `kitchen` or `receipt`. |
| `printer_name` | varchar(100) | Required recognizable display name. |
| `printer_key` | varchar(100) | Local destination alias. No URL, credentials, command or arbitrary device path. |
| `paper_width_mm` | smallint | `58` or `80`. Default `80`. |
| `revision` | integer | Positive. Increment on every effective replacement. |
| `updated_by` | uuid | Actual tenant user. |
| `created_at`, `updated_at` | timestamptz | Required audit instants. |
| `device_id` | uuid, nullable | Added with the confirmed transport. Explicit device binding. |

Unique `(tenant_id, branch_id, role)`.

Also provide a unique tenant and branch-qualified identity for references.

A role can remain absent. A physical printer can serve both roles. Do not enforce printer-key uniqueness across roles.

An unbound definition is available for setup and layout verification. It is not an active physical destination.

After a physical assignment has been activated, device failure or revocation must surface as an unavailable destination. It cannot silently become browser printing.

Removing the assignment restores the unconfigured role for new requests.

Job and attempt destination snapshots survive assignment replacement and removal.

## Print jobs

New table `print_jobs`. Drizzle export `printJobs`.

| Column | Type | Rule |
|---|---|---|
| `id` | uuid | Primary key and durable printing identity. |
| `tenant_id`, `branch_id` | uuid | Required scope. |
| `kind` | text | `kitchen_ticket`, `void_ticket`, `receipt`, `reprint`, `test`, `drawer_kick`. |
| `original_job_id` | uuid, nullable | Root document for a copy or related drawer command. |
| `restaurant_order_id` | uuid, nullable | Original restaurant parent for kitchen documents. |
| `kitchen_order_id` | uuid, nullable | Original batch for kitchen and void documents. |
| `retraction_id` | uuid, nullable | Exact 5.0 withdrawal row for a void document. |
| `sale_id` | uuid, nullable | Original accepted sale for receipt and drawer work. |
| `source_at` | timestamptz | Original send, withdrawal, sale or test-request instant. |
| `request_id` | uuid, nullable | Durable explicit copy or test request identity. |
| `requested_by` | uuid, nullable | Actual tenant user for manual requests. |
| `trigger` | text | `send`, `retraction`, `sale`, `manual`, `copy` or `test`. |
| `requested_at` | timestamptz, nullable | Null only for a receipt snapshot awaiting its first manual request. |
| `locale` | text, nullable | `ar` or `en` when the request language is selected. Drawer commands have no language. |
| `document` | jsonb, nullable | Immutable, validated printable facts of the root document. No raw sale response or raster. |
| `destination` | jsonb, nullable | Selected role, output path, alias, display name, paper format and assignment revision. |
| `status` | text, nullable | `queued`, `sent`, `printed`, `failed`, `unconfirmed`. Null only before the first receipt request. |
| `attempt_count` | integer | Starts at zero. Increment once when an attempt is created. |
| `version` | integer | Monotonically increasing concurrency guard for printing commands. |
| `failure_code` | text, nullable | Current safe failure classification. |
| `confirmed_by`, `confirmed_at` | uuid, timestamptz, nullable | Explicit staff confirmation. |
| `resolved_by_job_id` | uuid, nullable | Successful replacement that resolves an uncertain obligation. |
| `created_at`, `updated_at` | timestamptz | Required creation and last-change instants. |

Keep document fields immutable after insertion. A manual-only receipt may receive its first request metadata later.

An unrequested receipt snapshot is excluded from dispatch, outstanding failures and automatic receipt counts. It exists to preserve the original receipt even if automatic printing was disabled.

No other job has a null status.

### Source shape

| Kind | Required source | Additional rule |
|---|---|---|
| `kitchen_ticket` | Order and batch | One original per batch. |
| `void_ticket` | Order, original batch and retraction | One original per retraction row. |
| `receipt` | Sale | One original receipt identity per sale. |
| `reprint` | Original job and the same source references | One COPY per explicit request. |
| `test` | Selected printer role and destination | No order, batch, retraction or sale. |
| `drawer_kick` | Sale and original receipt job | One original drawer obligation per eligible sale. No printable document. |

Enforce kind-specific shape with checks. Reject incompatible combinations.

A copy identifies its root original directly. Reprinting a copy creates another marked copy of the same original.

A drawer command cannot reference a copy.

### Original uniqueness

Use partial unique indexes.

| Index key | Predicate |
|---|---|
| `(tenant_id, kitchen_order_id)` | `kind = 'kitchen_ticket'` |
| `(tenant_id, retraction_id)` | `kind = 'void_ticket'` |
| `(tenant_id, sale_id)` | `kind = 'receipt'` |
| `(tenant_id, sale_id)` | `kind = 'drawer_kick'` |
| `(tenant_id, request_id)` | `kind IN ('reprint','test')` |

Each business source already has one tenant ownership. Validate its branch independently. A different branch stamp cannot authorize another original.

On conflict, return the existing authorized identity only after confirming matching source ancestry and request evidence.

No additional original is created on payment recovery, batch event delivery, reconnect or browser reload.

### Operational indexes

- `(tenant_id, branch_id, status, requested_at, id)` for outstanding work.
- `(tenant_id, branch_id, restaurant_order_id, source_at, id)` for Orders.
- `(tenant_id, branch_id, sale_id)` for receipt recovery.
- `(tenant_id, branch_id, kitchen_order_id, source_at, id)` for batch history and withdrawal ordering.

Exclude unrequested manual receipts from the eligible delivery index.

Use a stable ordering for original kitchen work. The batch precedes its retractions. Order subsequent retractions by `voided_at` and durable identity.

A new batch has an independent printing obligation. A blocked receipt printer does not suspend kitchen processing.

## Print attempts

New table `print_attempts`. Drizzle export `printAttempts`.

| Column | Type | Rule |
|---|---|---|
| `id` | uuid | Primary key. Delivery acknowledgement identity. |
| `tenant_id`, `branch_id`, `job_id` | uuid | Required qualified ownership. |
| `attempt_no` | integer | Positive sequence within the job. |
| `path` | text | `browser` or `thermal`. |
| `destination` | jsonb | Immutable destination, paper width, alias and revision used. |
| `requested_by` | uuid, nullable | Actor initiating a manual delivery or retry. |
| `trigger` | text | Original automatic trigger, manual request, retry or copy. |
| `device_id` | uuid, nullable | Claiming device. Added with the transport migration. |
| `acknowledged_by_device_id` | uuid, nullable | Device supplying accepted delivery evidence. Added with the transport migration. |
| `started_at` | timestamptz | Claim time. |
| `expires_at` | timestamptz | Deadline for classifying an outstanding delivery. |
| `finished_at` | timestamptz, nullable | Terminal attempt or uncertainty time. |
| `outcome` | text | `sent`, `printed`, `failed` or `unconfirmed`. |
| `evidence` | text, nullable | `no_output`, `printer_completion`, `browser_opened`, `possible_output`, `staff_confirmation`. |
| `failure_code` | text, nullable | Allowlisted cause. |
| `confirmed_by`, `confirmed_at` | uuid, timestamptz, nullable | Staff reconciliation of this attempt. |

Unique `(tenant_id, job_id, attempt_no)`.

Unique `(tenant_id, job_id)` where `outcome = 'sent'`.

Attempts retain the evidence available when delivery stopped. Staff confirmation adds reconciliation fields. It does not delete the preceding ambiguity.

The last attempt supplies current device and acknowledgement information. The job keeps its current status and attempt count for staff reads.

### State transitions

| Current state | Evidence or command | Result |
|---|---|---|
| Unrequested receipt | Authorized first request | `queued` |
| `queued` | Successful guarded claim | `sent`, one attempt |
| `queued` | Confirmed render or destination failure before dispatch | `failed`, failure evidence |
| `sent` | Correlated printer completion | `printed` |
| `sent` | Proven failure before possible output | `failed` |
| `sent` | Browser invoked, incomplete output, lost acknowledgement or expired delivery | `unconfirmed` |
| `failed` | Authorized retry with matching version | `queued`, existing job |
| `unconfirmed` | Authorized inspection confirms complete paper | `printed`, staff evidence |
| `unconfirmed` | Confirmed replacement request | New `reprint` job. Original remains uncertain until resolved. |
| `printed` | Confirmed copy request | New `reprint` job. Preserve the original. |

A held or queued document that has never been dispatched remains safe to claim.

A stale physical delivery never automatically returns to `queued`.

A delayed completion acknowledgement may resolve the same uncertain attempt if it still owns the attempt and no incompatible resolution has occurred. It cannot overwrite another document or silently undo staff reconciliation.

Record the successful replacement against the unresolved obligation. Keep both documents and their actual evidence.

A failed replacement retries as a COPY. It never becomes an original.

### Concurrency

1. Authenticate the operation and resolve its scope.
2. Reserve the station 1.10 staff command where applicable.
3. Resolve the source and current assignment.
4. Lock the applicable job and required preceding document in stable order.
5. Compare job version, state, source identity and destination revision.
6. Insert the next attempt and change the job conditionally.
7. Commit before returning a dispatchable payload.
8. Accept acknowledgements only for the matching attempt and actor or device.

A losing retry or delivery request receives the current state or a conflict. It never receives another dispatchable original.

Do not hold a database transaction while printing or waiting on an external device.

### Staleness

Normal thermal delivery expects a result within the five-second service target.

Use a seven-second initial attempt deadline. Staff views refresh outstanding work every two seconds while visible.

On a scoped refresh or delivery request, classify expired attempts conservatively. Use database time. A stale `sent` attempt becomes `unconfirmed`.

Use device presence and job age to show an unavailable station before ten seconds. Work without a dispatchable attempt remains recoverable.

Handle unusually long documents separately from ordinary service timing. Continue reporting in-progress delivery while the device supplies valid progress, without issuing a second claim.

Browser dialogs become unconfirmed when invoked. They do not depend on finishing within seven seconds.

## Document snapshots

### Kitchen ticket

Capture the following in the batch transaction.

- Order number and type.
- Actual original batch identity, number and send instant.
- Original table and assigned server labels where available.
- Available permitted guest or delivery label.
- One allocation entry per submitted line.
- Original allocation identity, name, submitted quantity, modifier names and preparation notes.

Never include prices, payment data, private contact details or unrelated order lines.

### Withdrawal overlay

At rendering time, query the authorized original allocations and their retractions.

For each allocation:

```text
submitted = original submitted quantity
withdrawn = sum of recorded retraction quantities
remaining = submitted - withdrawn

0 <= withdrawn <= submitted
```

Use the planned 5.0 frozen operational baseline only for an eligible legacy allocation whose submitted quantity is unavailable.

Preserve the original allocation list. Show withdrawals and the remaining quantity separately. A total remaining quantity of zero requires a prominent translated warning.

Refresh or reject a prepared rendering if its withdrawal evidence changed before the delivery claim committed.

### Void ticket

Capture the retraction identity, original order and batch identity, affected line, original modifiers and notes, withdrawn quantity, `voided_at` and recorded reason.

Do not expose `unit_price`, `value`, opening details or financial reporting fields.

Keep notice acknowledgement independent of printing.

### Receipt

Capture the accepted original receipt in the sale transaction after the relevant children exist.

- Business name, available address and phone.
- Effective header, footer and browser format.
- Sale invoice number, original instant, currency and tax presentation.
- Customer name where available.
- 5.0 restaurant service snapshots.
- Billable lines, exact decimal quantities and monetary strings.
- Accepted modifier names and preparation notes.
- Serial text and sorted performer names and shares.
- Saved subtotal, applicable discounts, tax, total, original tender methods and gross amounts.
- Positive change due and applicable return information.

Store only printable business facts and the minimal internal references necessary to validate them.

`document` uses exact decimal strings. Validate its discriminated schema on creation. Do not serialize floating-point money.

Reprints preserve the original accepted facts. They may use the current authorized session language.

### Historical records

No migration creates print jobs for historical orders or sales.

On an authorized historical receipt request, establish a root receipt identity from existing saved facts and produce an explicitly marked copy. Record that the historic original's physical outcome is unknown. Do not generate an automatic receipt or drawer job.

Omit missing service snapshots. Do not manufacture historical names, submitted quantities or tender information.

Use the existing authorized receipt display context for legacy sales lacking a stored currency snapshot. Never change stored financial amounts.

## Print devices — Q1 hold

**Not implemented until the owner confirms.**

New table `print_devices`. Drizzle export `printDevices`.

| Column | Type | Rule |
|---|---|---|
| `id` | uuid | Device identity. |
| `tenant_id`, `branch_id` | uuid | Immutable authorized scope. |
| `name` | varchar(100) | Recognizable local device label. |
| `locale` | text | `ar` or `en`. Printing station language. |
| `pairing_hash` | text, nullable | SHA-256 digest of an unconsumed high-entropy pairing credential. |
| `pairing_expires_at` | timestamptz, nullable | Five-minute expiry. |
| `token_hash` | text, nullable | SHA-256 digest of the current device credential. |
| `credential_version` | integer | Positive generation. Increment on replacement. |
| `printer_keys` | jsonb | Validated local aliases available for explicit assignment. No addresses or credentials. |
| `created_by` | uuid | Authorized tenant user. |
| `paired_at`, `last_seen_at` | timestamptz, nullable | Pairing and authenticated contact. |
| `revoked_at`, `revoked_by` | timestamptz, uuid, nullable | Revocation evidence. |
| `created_at`, `updated_at` | timestamptz | Audit instants. |

Unique `(tenant_id, branch_id, id)`.

Allow one current device per tenant and branch through a partial unique index for non-revoked devices.

A pending initial pairing occupies that slot. Expired pending registrations can be explicitly replaced. Rotation reuses the device identity and changes its credential generation.

One device can expose both printer roles through the same alias.

Pairing credentials are consumed atomically. Rotation leaves the existing credential valid only until the new exchange commits. Revocation invalidates outstanding pairing codes and device credentials immediately.

Keep revoked identities for attempt history.

## Tenant and branch enforcement

Every new table contains non-null `tenant_id` and `branch_id`.

Use tenant and branch-qualified foreign keys wherever the parent provides the corresponding identity.

Enable and force RLS. Follow the tenant policy and restrictive branch policy conventions of `0158_salon_automatic_commission.sql`.

For tenant isolation, apply the following condition in both `USING` and `WITH CHECK`.

```sql
tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
```

For each branch-stamped table, apply a restrictive policy in both directions.

```sql
pospay_branch_scope_all()
OR branch_id = ANY(pospay_branch_scope_ids())
```

Apply policies to `app_user`. Revoke broad default grants and restore only the operations required by the application.

All queries also filter explicitly by tenant and selected branch.

Register new tables in `BRANCH_STAMPED_TABLES` and `RLS_BRANCH_TABLES` in `src/lib/branches/scope-coverage.ts`. Register the actual staff handler dispositions. Add branch-stamped insert helpers and preserve the branch coverage tests.

Device routes require their own narrow authenticated coverage. They must never gain an unfiltered-read exemption.

## Foreign keys and tenant deletion

| Reference | Required action |
|---|---|
| New tenant-owned records to `tenants` | `ON DELETE CASCADE`. |
| Assignment, job, attempt and device to `branches` | Tenant-qualified `NO ACTION`. Prevent ordinary branch removal from orphaning work. Use deferred checks where the verified tenant lifecycle requires them. |
| Kitchen job to restaurant order and kitchen batch | Tenant-qualified ownership `ON DELETE CASCADE`. Validate matching restaurant ancestry and branch. |
| Void job to retraction | Tenant and branch-qualified ownership `ON DELETE CASCADE`. Validate allocation and original batch. |
| Receipt and drawer job to sale | Use the existing `(tenant_id, branch_id, id)` sale identity with `ON DELETE CASCADE`. |
| Attempt to job | `(tenant_id, branch_id, job_id)` ownership `ON DELETE CASCADE`. |
| Copy and drawer job to root job | Qualified ownership `ON DELETE CASCADE`. |
| Original to successful replacement | Nullable qualified reference. Clear only `resolved_by_job_id` when necessary. |
| Assignment to device | Qualified device reference. Revocation retains the device row and physical binding history. |
| Attempt to device | Qualified reference. Preserve revoked device identity. |
| Job, attempt, assignment and device actor to `users` | Tenant-qualified `NO ACTION DEFERRABLE INITIALLY DEFERRED`. Preserve actor evidence during ordinary operation. |

Add missing composite unique targets only after checking the merged 5.0 constraints.

For kitchen work, tie the job's restaurant parent to both the authorized branch and the batch's original order. The retraction must resolve to that batch through `kitchen_order_item_id`.

Do not place a restrictive immediate reference on the tenant's deletion path.

Keep `cascadeDeleteTenant` and its protected transaction unchanged where the ownership cascades and deferred checks satisfy the verified lifecycle.

The tenant's final deletion removes remaining definitions, tests and device records. Deferred actor checks then succeed.

If the actual merged constraints require explicit removal, delete printing-owned records inside the existing protected transaction after its billing safeguards and before deleting kitchen parents. Record that change in the migration and lifecycle evidence.

## Migrations

### Core migration

`drizzle/NNNN_kitchen_printing.sql` — next free number, assigned by the PM.

1. Verify the 5.0 parent identities.
2. Add necessary composite reference targets.
3. Create assignments, jobs and attempts.
4. Add source-shape checks, original uniqueness and recovery indexes.
5. Install tenant and branch policies and grants.
6. Add the next journal entry with a strictly later `when`.

### Transport migration

`drizzle/NNNN_print_bridge.sql` — next free number, assigned by the PM after Q1 confirmation.

1. Create device identities and credential constraints.
2. Add explicit device bindings and delivery evidence.
3. Install matching RLS policies and grants.
4. Preserve existing browser outcomes and unbound definitions.
5. Add the corresponding journal entry.

Neither migration contains `BEGIN` or `COMMIT`.

**Data change.** No historical backfill, delivery, assignment activation or cleanup. Existing financial and kitchen records remain unchanged.

Test both migrations against their actual predecessors. Verify outer transaction rollback, successful replay, two-tenant isolation and the supported tenant deletion fixture.
