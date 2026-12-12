# Data model — Station 5.0

The existing order, ticket, sale and opening tables remain the primary records. Proposed column names below use SQL naming. The corresponding Drizzle fields use the repository's camel-case convention.

## Restaurant order

Existing table `restaurant_orders`.

Keep `id`, `tenant_id`, `branch_id`, `order_no`, `order_type`, `table_id`, `customer_id`, `customer_count`, `server_id`, `created_by`, `status`, `sale_id`, `subtotal`, `tax_amount`, `tax_breakdown`, `tip_amount`, `total`, delivery fields, cancellation fields and timestamps.

Add the financial inputs needed to reconstruct a confirmed POS adjustment.

| Proposed column | Type | Rule |
| --- | --- | --- |
| `discount_type` | Existing `discount_type` enum, nullable | `percentage` or `fixed`. Null means no header discount. |
| `discount_value` | numeric(14,3), nullable | Accepted input. Validate a percentage as a percentage and a fixed value as money. |
| `discount_amount` | numeric(14,3), default 0 | Server-calculated amount after existing profile checks. |
| `discount_reason` | text, nullable | Accepted reason using the existing discount restrictions. |
| `pos_opening_entry_id` | uuid, nullable | Validated service opening when recorded. Used for the approved void attribution rule. Separate from the opening that later collects payment. |

Use the existing `(tenant_id, branch_id, id)` opening key for an opening reference. Do not let the request supply an arbitrary branch.

Preserve other supported confirmed adjustments in their existing authoritative representations. If loyalty redemption is selected during payment, validate it inside the existing payment lifecycle. It must not become a second persisted discount.

### Status and financial state

| Current state | Accepted action | Result |
| --- | --- | --- |
| No bill | Confirm first line | One open order with that line. No kitchen batch. |
| Open, unpaid | Edit bill | Open with a new version and recalculated totals. |
| Open, unpaid | Send | Open with one more batch if any quantity is outstanding. |
| Open, unpaid | Close | Closed and unpaid. Kitchen work is unchanged. |
| Open or closed, unpaid | Cancel with required reason | Cancelled. Retract outstanding sent units and release the owned table. |
| Open, unpaid | Remove final quantity | End the empty order using the existing cancelled terminal state. Preserve any actual void reason. Do not create a zero-value sale. |
| Open or closed, unpaid | Commit a POS sale | Linked to the accepted sale. The bill is paid and immutable while completion is pending. |
| Closed, unpaid | Complete through Orders | Completed with the one accepted sale and its tenders. |
| Open or closed, linked to sale | Complete against that sale | Completed with no second invoice or submission. |
| Completed | Repeat the same linked completion | Return the original result. No new effects. |
| Completed or cancelled | Mutate, submit or charge | Refuse. |

Derive `paid` from the verified sale association. Check `restaurant_orders.sale_id` and the existing non-void `sales.restaurant_order_id` association under lock. A completed sale is authoritative even when restaurant completion is awaiting recovery.

Do not introduce a second payment flag. An existing link to a subsequently voided sale does not authorize a new sale or a restaurant edit. Post-payment sale void handling remains outside this station.

An order has had its first send when it has a non-empty submitted batch. Later retractions do not unlock the table or order type.

### Version

Use `updated_at` as the existing optimistic concurrency token. Advance it once for a confirmed bill mutation or submission. Guarantee a strictly increasing value at the precision returned to JavaScript clients.

Lock the order before comparing the submitted version. Require equality. Pure kitchen preparation changes use their own ticket and item state. They must not cause unrelated bill-price edits to overwrite a correction.

## Restaurant table

Existing table `restaurant_tables`.

| Field | Rule |
| --- | --- |
| `tenant_id`, `id` | Identify the table inside the company. |
| `status` | Existing `available`, `occupied`, `reserved` and `unavailable` values. |
| `current_order_id` | Running bill currently occupying the table. |
| `occupied_at` | Set on successful claim. Clear on release. |
| `server_id` | Existing table assignment. Check the assigned person before recording the order server. |
| `is_active` | An inactive table cannot receive a new claim. |

Selecting an empty table is local state. It changes no row. Leaving a reserved table without ordering preserves its reservation.

Claim a table inside the transaction that creates the first billable item or attaches an existing unassigned bill. Lock the applicable table rows in stable ID order. Recheck tenant, active status, availability and existing ownership.

An order can detach or change an applicable table before its first submission. Release the old ownership in the same transaction. Do not introduce transfers after submission.

Release uses the tenant, table ID and `current_order_id = endingOrderId`. A failed ownership comparison must leave the newer owner untouched.

Add a partial unique index on `(tenant_id, table_id)` for non-null dine-in assignments with `status IN ('open', 'closed')`. Keep a linked order protected until its completion step releases the table. The migration preflight must establish that existing data can satisfy this index.

## Restaurant order line

Existing table `restaurant_order_items`.

Keep `id`, `tenant_id`, `order_id`, `item_id`, `item_name`, `quantity`, `unit_price`, `modifiers`, `notes` and `status`.

| Field | Meaning |
| --- | --- |
| `id` | Stable accepted line identity. Exposed as `restaurantOrderItemId` in the POS. |
| `quantity` | Current billable integer quantity. Zero is retained history and is excluded from the bill. |
| `unit_price` | Accepted modifier-inclusive amount, numeric(14,3). |
| `modifiers` | Server-validated selections. Preserve IDs, group IDs, accepted names and decimal-text prices. |
| `notes` | Preparation text. Preserve the existing 500-character request limit. |
| `status` | Legacy presentation field. It cannot describe preparation across several batches. Do not use it as the financial or submission authority. |

Use the established sale performer representation for any existing restaurant cart line that already carries accepted performers. Preserve those shares when reopening and settling. Do not infer the assigned restaurant server from performer shares.

Names, modifiers and notes of a submitted allocation must remain reproducible. Keep the original order line for its kitchen history. Edit an entirely unsent line in place. For an affected sent quantity, withdraw its original instructions and create a new unsent line for the replacement. Keep unaffected quantities on the original line.

Different notes or modifier selections remain different lines even when the menu item and unit price match.

Validate `item_id` and every supplied modifier through `items`, `modifier_group_items`, `modifier_groups` and `modifiers`. Check tenant, association, activity, required selection and selection limits. Use the accepted catalogue price and existing POS profile policy. A client-supplied modifier price does not establish its value.

## Kitchen batch

Existing table `kitchen_orders`.

Change `restaurantOrdersRelations.kitchenOrder` to a plural `kitchenOrders: many(kitchenOrders)` relation. Update both restaurant-order readers and consumers.

| Column | Type | Rule |
| --- | --- | --- |
| `id` | Existing uuid | Submission identity and realtime identity. |
| `tenant_id` | Existing uuid | Same tenant as the restaurant order. |
| `restaurant_order_id` | Existing uuid | Parent order. Several non-empty batches are permitted. |
| `batch_no` | New integer | Positive sequence within the parent order. |
| `status` | Existing `kitchen_order_status` | Confirmed aggregate preparation status. |
| `left_screen_at` | New timestamp, nullable | Departure due to bump, completed preparation, cancellation or Q1 settlement. |
| `created_at`, `updated_at` | Existing timestamps | Submission time and last confirmed change. |

Use a unique `(tenant_id, restaurant_order_id, batch_no)` index. Allocate the next sequence under the order lock. Do not reuse an earlier sequence after withdrawal.

Add the tenant and parent indexes needed by list, detail and active-ticket reads. Use a partial index on active tickets with `left_screen_at IS NULL` where supported by the query plan.

No new batch header is created on order creation, item addition, correction, unpaid close or an empty send.

A ticket is active when all of the following hold.

- `left_screen_at` is null.
- Its parent order is not cancelled.
- At least one non-retracted unit is pending, preparing or ready.

A completed restaurant order may still have active paid kitchen work under Q1.

## Kitchen line

Existing table `kitchen_order_items`.

| Column | Type | Rule |
| --- | --- | --- |
| `id` | Existing uuid | Stable original kitchen allocation. |
| `tenant_id` | Existing uuid | Same tenant as both parents. |
| `kitchen_order_id` | Existing uuid | One original batch. |
| `restaurant_order_item_id` | Existing uuid | Original accepted instructions. |
| `submitted_quantity` | New integer | Positive immutable quantity sent in this batch. |
| `status` | Existing `kitchen_order_status` | Current preparation status for the remaining quantity. |

Unique `(tenant_id, kitchen_order_id, restaurant_order_item_id)` prevents duplicate allocations within one batch. Index `(tenant_id, restaurant_order_item_id)` for outstanding quantity and correction reads.

Require both parents to belong to the same restaurant order. Validate that association inside the locked transaction. Add tenant-qualified foreign keys to the existing parents.

### Quantity equations

For a kitchen line `k` and restaurant line `r`:

```text
retracted(k) = sum of audited retraction quantities for k
remaining(k) = submitted_quantity(k) - retracted(k)

sent(r)      = sum of remaining(k) for r
unsent(r)    = quantity(r) - sent(r)
voided(r)    = sum of retracted(k) for r
```

Required invariants:

```text
0 <= retracted(k) <= submitted_quantity(k)
0 <= sent(r) <= quantity(r)
0 <= unsent(r)
```

`sent(r)` includes prepared and served billable units. Bumping a ticket or settling a bill cannot make its units unsent again.

For kitchen progress, sum remaining quantities by preparation status. Exclude cancelled and retracted quantities. Served units count toward completed preparation, never toward outstanding work.

### Correction example

| Action | Billable | Sent | Unsent | Retraction |
| --- | ---: | ---: | ---: | --- |
| Add two teas | 2 | 0 | 2 | None |
| Send batch 1 | 2 | 2 | 0 | None |
| Increase to five | 5 | 2 | 3 | None |
| Send batch 2 | 5 | 5 | 0 | None |
| Increase to six | 6 | 5 | 1 | None |
| Reduce to one | 1 | 1 | 0 | Three from batch 2, then one from batch 1 |

The reduction consumes one unsent unit before withdrawing four submitted units. The remaining unit of batch 1 keeps its preparation status.

## Sent-item retraction

New table `restaurant_order_item_voids`.

A row represents a withdrawal from one original kitchen allocation. Several rows can belong to one correction. A cancellation can contain several affected restaurant lines.

| Column | Type | Rule |
| --- | --- | --- |
| `id` | uuid, primary key | Notice and audit identity. |
| `tenant_id` | uuid, required | Tenant of the parent order. |
| `branch_id` | uuid, required | Copied from the locked restaurant order. |
| `correction_id` | uuid, required | Groups allocations of one accepted correction. Generated inside its transaction. |
| `restaurant_order_id` | uuid, required | Original order. |
| `restaurant_order_item_id` | uuid, required | Original line and its immutable instructions. |
| `kitchen_order_item_id` | uuid, required | Original submitted quantity. Its parent identifies the batch. |
| `quantity` | integer, required | Positive retracted quantity. |
| `unit_price` | numeric(14,3), required | Accepted unit price before the withdrawal. |
| `value` | numeric(16,3), required | Exact audited allocation value under the approved reporting rule. |
| `reason` | text, required | Validated cancellation-list value at confirmation. |
| `voided_by` | uuid, required | Actual tenant user performing the correction. |
| `voided_at` | timestamptz, required | Server time of the accepted correction. |
| `pos_opening_entry_id` | uuid, nullable | Opening attributed under the approved shift rule. |
| `acknowledged_by` | uuid, nullable | Authorized kitchen user. |
| `acknowledged_at` | timestamptz, nullable | Server acknowledgement time. |

Add positive quantity and nonnegative value checks. Require acknowledgement user and timestamp together. Enforce one allocation per `(tenant_id, correction_id, kitchen_order_item_id)`.

Use tenant-qualified keys to the restaurant order and lines, kitchen line and users. Use `(tenant_id, branch_id, pos_opening_entry_id)` for the attributed opening. Ensure order, line and batch ancestry match before insert.

Index the following reads.

- `(tenant_id, kitchen_order_item_id)` for remaining quantity.
- `(tenant_id, branch_id, voided_at, voided_by)` for daily reporting.
- `(tenant_id, pos_opening_entry_id, voided_by)` for shift reporting.
- `(tenant_id, branch_id, voided_at)` where `acknowledged_at IS NULL` for notices.

Keep all evidence immutable after insert. The acknowledgement update may set only the two acknowledgement fields and only while both are null.

A price, quantity, reason or user is never replaced by a later menu or staff edit. Do not use acknowledgement to reduce report counts.

A correction affecting multiple batches records the value allocation once across its rows. If the approved rule requires a rounded allocation, allocate the exact line value with deterministic remainder handling. The rows must sum exactly to the correction's audited value.

No sale, payment, refund, cash movement, inventory issue or voucher is created by the audit record.

## Preparation transitions

| Current status | Allowed next status |
| --- | --- |
| `pending` | `preparing`, `cancelled` |
| `preparing` | `ready`, `cancelled` |
| `ready` | `served`, `cancelled` |
| `served` | None |
| `cancelled` | None |

Use one transition function for individual and bulk preparation changes.

- All Ready performs the pending-to-preparing step before the preparing-to-ready step.
- Mark Served processes ready lines only.
- A full retraction cancels a nonterminal kitchen line.
- A partial retraction leaves the remaining preparation status intact.
- A financial withdrawal of served units leaves their historic status served.
- A preparation cancellation cannot silently remove a billable unit. Financial corrections use the order mutation contract and Q2.
- A bump sets `left_screen_at`. It does not overwrite preparation statuses.

Derive ticket progress after every confirmed kitchen change. Keep the existing aggregate status enum. A mixed in-progress ticket remains preparing. A ticket with all remaining work ready or served is ready while any ready quantity remains. A fully served ticket is served. A ticket with no remaining billable preparation is excluded.

## Settlement and receipt snapshots

Existing `sales` and `sale_items` tables.

| Table | Proposed column | Purpose |
| --- | --- | --- |
| `sales` | `restaurant_order_no` varchar(50), nullable | Original restaurant order number. |
| `sales` | `restaurant_order_type` existing order type enum, nullable | Accepted service type. |
| `sales` | `restaurant_table_name` varchar(50), nullable | Original table label. |
| `sales` | `restaurant_server_name` text, nullable | Original assigned server display name. |
| `sale_items` | `restaurant_order_item_id` uuid, nullable | Link to the accepted bill line. |
| `sale_items` | `restaurant_modifiers` jsonb, nullable | Accepted modifier IDs, names and decimal-text prices. |
| `sale_items` | `restaurant_notes` text, nullable | Accepted preparation notes. |

Retain the existing `sales.restaurant_order_id`, `restaurant_orders.sale_id`, sale item name, unit price, quantity and financial fields.

Write snapshots in the transaction that creates the sale. Check the tenant-qualified order item association. A sale item must identify the accepted line even when several lines share a menu item and price.

No snapshot is required for ordinary retail sales. Earlier sales without restaurant snapshots remain printable using their original stored fields. Never reconstruct a historical restaurant server or table from the current assignment.

Use a partial unique index on `(tenant_id, restaurant_order_id)` for non-void, non-return restaurant sales with a non-null restaurant order ID, after checking existing associations. Preserve the existing order lock and duplicate-sale checks for readable failures.

## Tenant and branch enforcement

Use `withTenant`, `withTenantTransaction` or their `withAuthTenant*` route equivalents. Every query still includes the tenant predicate. Verify the user, parent order, branch and action before returning child rows.

Add the appropriate tenant-qualified unique parent keys where missing. Keep tenant RLS on every affected table. Give the new branch-stamped audit table the restrictive branch policy used by the operational tables. Register it in the scope coverage and migration tests.

Kitchen batches and lines continue to inherit branch access through the restaurant order. A child lookup must join to its visible parent. A concealed parent returns the same response as a missing row.

Update `src/lib/billing/delete-tenant.ts` so tenant deletion removes retraction children before kitchen and restaurant rows. Account for the new sale-item reference in the existing deletion order.

## Transaction and lock order

1. Resolve authentication, current membership and permission.
2. Reserve or replay the station 1.10 request inside tenant context.
3. Preserve the sale and shift writer's existing hierarchy and opening lock order. For a shift-attributed void, lock the validated opening before the parent order.
4. Lock the scoped restaurant order. For creation, claim the target table before inserting its order.
5. Lock applicable table, restaurant lines, ticket headers and kitchen lines in a stable order. Use the same order for correction, cancellation and submission.
6. Verify version, status, ownership, quantities and monetary inputs.
7. Write all accepted state, audit facts and the idempotency result together.
8. Return errors through transaction rollback. Flush deferred effects only after the outer transaction commits.

Do not acquire an opening lock for a linked-only completion that records no new payment solely to create a new financial obligation.

## Migration boundaries

Use one migration in `drizzle/`, **next free number, assigned by the PM**. The research baseline ends at `0157_payment_shift.sql`. Recheck after B9 and other preceding merges.

The script must be compatible with the startup migration transaction. Use no embedded `BEGIN` or `COMMIT`, concurrent index build or hand-applied SQL. Add the journal entry with a `when` later than its predecessor.

**Data change.** The bounded migration affects existing restaurant and kitchen associations only.

1. Add nullable fields and the new audit table. Install tenant and branch protections.
2. Check existing order-to-table ownership, order-to-sale uniqueness and restaurant-to-kitchen ancestry. Detect duplicate active assignments, repeated allocations for a legacy line, cross-tenant links and impossible quantities.
3. Assign existing non-empty tickets a deterministic per-order `batch_no` ordered by `created_at` and `id`. Assign any retained empty legacy header a sequence without treating it as a submission.
4. For a legacy kitchen line with one provable restaurant-line association, copy its linked positive quantity to `submitted_quantity`. The previous path submitted on addition. Never treat these quantities as new unsent work.
5. Populate missing `current_order_id` for an occupied table only where exactly one matching running order establishes ownership. Preserve an existing valid pointer.
6. Exclude legacy empty tickets from active reads. Mark demonstrably cancelled or already served historical tickets as departed where their stored state establishes that fact. Do not invent sent quantities, payment times, void reasons or missing service snapshots.
7. Apply checks, foreign keys and indexes after validation. Retain a repeat-safe data update predicate for each backfill.
8. Verify the migration from an empty database, a consistent legacy fixture and a deliberately ambiguous fixture. The ambiguous fixture must fail safely with an actionable preflight finding.

Do not infer which legacy paid takeaway or delivery batches were manually bumped. Do not fabricate historical retractions or rewrite sale financial history.

Historical inconsistencies that require choosing a surviving bill, deleting an empty production order or correcting real financial data require a separate owner decision. No production cleanup is part of station 5.0.
