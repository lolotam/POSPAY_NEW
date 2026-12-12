# Data model — Station 5.0

Existing order, kitchen, sale and opening tables remain authoritative. Proposed column names use SQL naming. Drizzle fields follow the existing camel-case convention.

## Restaurant order

Existing table `restaurant_orders`.

Keep `id`, `tenant_id`, `branch_id`, `order_no`, `order_type`, `table_id`, `customer_id`, `customer_count`, `server_id`, `created_by`, `status`, `sale_id`, `subtotal`, `tax_amount`, `tax_breakdown`, `tip_amount`, `total`, delivery fields, cancellation fields and timestamps.

Add the inputs required to restore an accepted POS header discount.

| Proposed column | Type | Rule |
| --- | --- | --- |
| `discount_type` | Existing `discount_type` enum, nullable | Existing `percentage` or `fixed` selection. |
| `discount_value` | numeric(14,3), nullable | Accepted input. Validate the percentage or fixed monetary range as applicable. |
| `discount_amount` | numeric(14,3), default 0 | Accepted calculated discount amount. |
| `discount_reason` | text, nullable | Existing authorized reason. |

Preserve applicable existing customer, tax, exemption, tip, loyalty and tender rules. Do not introduce another discount or tip-recovery mechanism.

`posOpeningEntryId` remains a validated input to the existing order branch resolver. No opening stamp is added to `restaurant_orders`. Q5 applies to the retraction at withdrawal time.

`delivery_fee` remains optional and retains its current storage and financial treatment under Q6.

### Status and financial state

| Current state | Action | Result |
| --- | --- | --- |
| No bill | Confirm first item | Open order with its initial billable lines. No kitchen header. |
| Open, unpaid | Edit bill | Open order with new version and confirmed totals. |
| Open, unpaid | Send | Submit all outstanding quantities in one batch when eligible. |
| Open, unpaid | Close for settlement | Closed and unpaid. Dine-in requires a table. Kitchen work remains unchanged. |
| Open or closed, unpaid | Cancel with reason | Cancelled. Retract outstanding sent units and release the owned table. |
| Open, unpaid | Remove final billable unit | End the bill using the existing cancelled terminal state. Preserve actual withdrawal evidence. No sale. |
| Open or closed, unpaid | Commit POS payment | Associated sale. Financially immutable while linked completion is pending. |
| Closed, unpaid | Complete through Orders | Completed with the accepted sale and tenders. |
| Open or closed, linked | Complete against that sale | Completed with no additional submission or invoice. |
| Completed | Repeat the same linked completion | Original result without repeated effects. |
| Paid delivery | Validated delivery progression | Financial state unchanged. Update only the permitted operational fields. |
| Completed or cancelled | Change billable work or submit again | Refuse. |

An unassigned dine-in order remains open and editable. Closing it is refused until assignment or a permitted pre-send type change.

An unpaid closed bill can be resumed for settlement. Opening it in the POS does not change its persisted status.

Derive `paid` from the verified sale association. Check `restaurant_orders.sale_id` and the existing non-void `sales.restaurant_order_id` association under lock. A completed financial sale remains authoritative during linked completion recovery.

Do not create a second payment flag. A subsequently voided sale does not permit another restaurant checkout through this station.

The first-send boundary exists once an order has a non-empty submitted batch or an established legacy kitchen allocation. Later withdrawal or bump does not unlock the order type or table.

### Version

Use `updated_at` as the confirmed bill version. Advance it once for each accepted bill mutation and successful submission. Guarantee a strictly increasing value at the precision returned to clients.

Lock the order before comparing `expectedUpdatedAt`. Require equality. A future timestamp cannot bypass the check.

Resolve an authorized stored replay before applying the version check. Pure kitchen preparation updates use the confirmed ticket and item state.

## Restaurant table

Existing table `restaurant_tables`.

| Field | Rule |
| --- | --- |
| `tenant_id`, `id` | Identify the table inside its company. |
| `status` | Existing `available`, `occupied`, `reserved` and `unavailable` values. |
| `current_order_id` | Running bill occupying the table. |
| `occupied_at` | Set on claim and clear on release. |
| `server_id` | Existing server assignment. Validate before recording the order server. |
| `is_active` | An inactive table cannot receive a new claim. |

A table selection without a confirmed item changes no persisted state. Leaving a reserved table without ordering preserves its existing reservation.

Keep company-level access for the directory and new table assignment. Scoped users can reopen visible orders through the scoped order projection.

Claim the table inside the first-line transaction or attachment of an existing unassigned order. Lock the tenant table row and recheck active status, availability and ownership. Lock multiple affected tables in stable ID order.

A pre-send type change away from dine-in releases the old ownership in the same transaction. After the first submission, table and order type are fixed.

Release with the tenant, table ID and matching `current_order_id`. A mismatch leaves the newer bill untouched.

Add a partial unique index on `(tenant_id, table_id)` for non-null dine-in assignments with `status IN ('open', 'closed')`. Validate existing ownership before installing it. Keep an order with pending linked completion protected until release.

## Restaurant order line

Existing table `restaurant_order_items`.

| Column | Meaning |
| --- | --- |
| `id` | Stable accepted line identity. Used as `restaurantOrderItemId` in the POS. |
| `tenant_id`, `order_id` | Tenant and owning restaurant order. |
| `item_id`, `item_name` | Accepted catalogue identity and display name. |
| `quantity` | Current billable integer quantity. Zero is retained history. |
| `unit_price` | Accepted modifier-inclusive price, numeric(14,3). |
| `modifiers` | Accepted modifier IDs, group IDs, names and decimal-text prices. |
| `notes` | Accepted preparation instructions. Preserve the existing 500-character request limit. |
| `status` | Existing legacy presentation field. It cannot represent several kitchen allocations. |
| `performers` | New nullable JSONB field containing existing `{ userId, shareBps }` entries. |

Require a nonnegative stored quantity. New and replacement billable lines require a positive quantity.

Use `validatePerformerShares` and `normalizePerformers`. An assigned line has distinct eligible tenant users and shares totaling `PERFORMER_SHARE_TOTAL_BPS`, currently 10000. An unassigned line retains the existing empty representation.

Validate `item_id`, modifier groups and selections through explicitly tenant-qualified `items`, `modifier_group_items`, `modifier_groups` and `modifiers` reads.

Save the accepted name, price and preparation instructions. Once quantities have been submitted, preserve the original preparation identity for their batch history.

### Price acceptance

| Operation | Price rule |
| --- | --- |
| Add item | Validate the current catalogue, applicable profile, authorized override and modifier selection. Store the accepted unit price. |
| Change quantity | Use the accepted unit price. |
| Change note | Preserve the accepted unit and modifier prices. |
| Change modifier selection | Validate the replacement selection and price at edit time. Preserve unaffected portions at their previous accepted price. |
| Authorized price edit | Validate the new manual price under the current applicable profile. Store the confirmed result. |
| Reopen, send or settle | Use the saved prices and instructions. Do not re-price against current catalogue data. |
| Reprint | Use the completed sale snapshots. |

A changed instruction must never mutate an earlier ticket's preparation details. Preserve original price evidence on each withdrawal.

## Kitchen batch

Existing table `kitchen_orders`.

Change `restaurantOrdersRelations.kitchenOrder` to a plural `kitchenOrders: many(kitchenOrders)` relation. Update both restaurant order readers.

| Column | Type | Rule |
| --- | --- | --- |
| `id` | Existing uuid | Submission and realtime identity. |
| `tenant_id` | Existing uuid | Same tenant as the parent order. |
| `restaurant_order_id` | Existing uuid | Several headers may belong to one order. |
| `batch_no` | New integer, nullable for legacy headers | Positive, strictly increasing sequence within an order for new submissions. |
| `status` | Existing `kitchen_order_status` | Confirmed aggregate preparation status. |
| `left_screen_at` | New timestamp, nullable | Actual departure after bump, completed preparation, cancellation or qualifying settlement. |
| `created_at`, `updated_at` | Existing timestamps | Submission and latest confirmed change. |

Enforce uniqueness of `(tenant_id, restaurant_order_id, batch_no)` for numbered batches. Allocate the next number inside the parent lock. The UUID remains the identity for all clients.

Index tenant and parent relationships. Support recent-batch reconciliation through an index on `(tenant_id, created_at, id)`. Keep active reads bounded to visible orders and eligible tickets.

A non-empty successful send is the only operation that creates a new batch. Saving, correcting, closing without payment and sending an empty bill create no header.

## Kitchen line

Existing table `kitchen_order_items`.

| Column | Type | Rule |
| --- | --- | --- |
| `id` | Existing uuid | Stable kitchen allocation identity. |
| `tenant_id` | Existing uuid | Same tenant as both parents. |
| `kitchen_order_id` | Existing uuid | Original kitchen batch. |
| `restaurant_order_item_id` | Existing uuid | Original accepted restaurant instructions. |
| `submitted_quantity` | New integer, nullable | Positive immutable submitted quantity for new allocations. Null identifies an unverified legacy allocation. |
| `legacy_baseline_quantity` | New integer, nullable | Frozen operational quantity for a legacy allocation when a subsequent change requires it. Never a verified historical submission. |
| `status` | Existing `kitchen_order_status` | Confirmed preparation status. |

Every new submission supplies `submitted_quantity` and leaves `legacy_baseline_quantity` null.

A legacy allocation leaves `submitted_quantity` null. A frozen legacy baseline must be nonnegative and cannot coexist with a verified submitted quantity.

Use a unique `(tenant_id, kitchen_order_id, restaurant_order_item_id)` constraint after verifying structural associations. Index `(tenant_id, restaurant_order_item_id)` for allocation reads.

Require matching tenant and restaurant order ancestry. Validate both parents inside the locked transaction and add tenant-qualified foreign keys.

### Quantity equations

For a verified kitchen line `k` and restaurant line `r`:

```text
submitted(k) = submitted_quantity(k)
retracted(k) = sum of audited withdrawal quantities for k
remaining(k) = submitted(k) - retracted(k)

sent(r)      = sum of remaining(k) for r
unsent(r)    = quantity(r) - sent(r)
voided(r)    = sum of retracted(k) for r
```

For an established legacy allocation, substitute its operational baseline for `submitted(k)`. Retain the distinction in all historical reads.

Required invariants:

```text
0 <= retracted(k) <= submitted(k)
0 <= sent(r) <= quantity(r)
0 <= unsent(r)
```

Sent units include served and bumped billable units. Changing presentation state cannot make them outstanding again.

Preparation progress sums remaining quantities by status. Exclude cancelled and withdrawn quantities. Served units count toward completed preparation.

### Quantity correction example

| Action | Billable | Sent | Unsent | Withdrawal |
| --- | ---: | ---: | ---: | --- |
| Add two teas | 2 | 0 | 2 | None |
| Send batch 1 | 2 | 2 | 0 | None |
| Increase to five | 5 | 2 | 3 | None |
| Send batch 2 | 5 | 5 | 0 | None |
| Increase to six | 6 | 5 | 1 | None |
| Reduce to one | 1 | 1 | 0 | Three from batch 2 and one from batch 1 |

The reduction first consumes the held unit. The remaining unit in batch 1 keeps its preparation status. The two withdrawal allocations count as one correction of one order line.

### Instruction replacement

Require:

```text
0 < affectedQuantity <= billable quantity
0 <= affectedSentQuantity <= affectedQuantity
affectedSentQuantity <= sent quantity
affectedQuantity - affectedSentQuantity <= unsent quantity
```

The client identifies the sent and held portions explicitly. Allocate the selected sent portion against the newest batches first.

Reduce the original line by `affectedQuantity`. Record withdrawals for exactly `affectedSentQuantity`. The replacement has its own line ID, the corrected preparation instructions, inherited performer shares and an unsent quantity equal to `affectedQuantity`.

An entirely unsent line can be edited in place when the whole quantity is affected. A partial held-only change splits the line without a withdrawal. A submitted instruction is never overwritten.

Example with two sent and three held burgers at KWD 3.000:

| Line | Before | Change | After |
| --- | --- | --- | --- |
| Original Extra cheese | Two sent, three held | Replace one sent portion | One sent, three held |
| New No onion | Absent | One corrected portion | Zero sent, one held |
| Original kitchen allocation | Two units | Retract one | One unit retains its status |

With a KWD 2.750 replacement, the original line totals KWD 12.000 and the replacement totals KWD 2.750. The new bill totals KWD 14.750 before other adjustments. The audited withdrawal is KWD 3.000.

## Sent-item retraction

New table `restaurant_order_item_voids`.

A row represents one withdrawal from an original kitchen allocation. Several rows may belong to a single logical correction.

| Column | Type | Rule |
| --- | --- | --- |
| `id` | uuid, primary key | Audit and kitchen notice identity. |
| `tenant_id` | uuid, required | Tenant of the locked order. |
| `branch_id` | uuid, required | Branch of the locked order. |
| `correction_id` | uuid, required | One ID for the accepted correction or cancellation. |
| `restaurant_order_id` | uuid, required | Original restaurant order. |
| `restaurant_order_item_id` | uuid, required | Original bill line and instructions. |
| `kitchen_order_item_id` | uuid, required | Original kitchen allocation. Its parent identifies the batch. |
| `quantity` | integer, required | Positive submitted quantity withdrawn. |
| `unit_price` | numeric(14,3), required | Original accepted modifier-inclusive unit price. |
| `value` | numeric(16,3), required | Exact withdrawn value before header discount and tax. |
| `reason` | text, required | Validated listed cancellation reason. |
| `voided_by` | uuid, required | Actual tenant user performing the correction. |
| `voided_at` | timestamptz, required | Server confirmation time shared by the correction's allocations. |
| `pos_opening_entry_id` | uuid, nullable | The voiding user's applicable open shift at confirmation, if any. |
| `acknowledged_by` | uuid, nullable | Authorized kitchen user. |
| `acknowledged_at` | timestamptz, nullable | Server acknowledgement time. |

Require positive quantity, nonnegative value and paired acknowledgement fields. Enforce one allocation per `(tenant_id, correction_id, kitchen_order_item_id)`.

Use tenant-qualified references to restaurant order, restaurant line, kitchen line, users and opening. Verify the associated opening belongs to the actor and is valid in the operation's scope. A caller cannot choose the opening.

Add indexes for:

- `(tenant_id, kitchen_order_item_id)` for effective submitted quantities.
- `(tenant_id, branch_id, voided_at, voided_by)` for daily reporting.
- `(tenant_id, pos_opening_entry_id, voided_by)` for shift reporting.
- `(tenant_id, branch_id, voided_at)` where `acknowledged_at IS NULL` for outstanding notices.

The financial evidence is immutable. Acknowledgement can set only its own fields and only once.

### Count and valuation

Group allocation rows by `(tenant_id, correction_id, restaurant_order_item_id, voided_by)`.

For each group:

```text
withdrawn quantity = sum of allocation quantities
count              = 1
value              = withdrawn quantity × accepted unit price
```

Use `mulMoney` and the existing exact money helpers. Compute the line value before header discount and tax. Preserve three-decimal storage and half-up rounding. The allocation values must sum to that same line value.

Count multiple affected lines separately within a cancellation. A single affected line spanning several batches counts once. Never include unsent removals.

### Shift and daily membership

Resolve the actor's applicable opening using the existing `findOpenShiftOfCashier` lock and branch checks before locking the bill. An absent applicable opening produces null and does not prevent the withdrawal.

Keep the opening identity immutable after confirmation. Do not stamp the restaurant order with an opening.

The shift aggregate filters by tenant, visible opening, authorized branch and applicable closing cutoff. Group by the actual actor.

The daily aggregate filters every audit row by tenant, permitted branches and `voided_at` using the existing daily-summary `dayStart` and `dayEnd`. Use the same server-local date construction and inclusive bounds. Standardize the recorded timestamp to millisecond precision at the boundary.

Unassigned withdrawals appear in the daily result. A cancelled or repeated close does not multiply audit facts. Station 2.7 changes the reporting boundary together with the trade summary.

Withdrawal evidence creates no independent sale, tender, refund, cash movement, stock deduction or voucher.

## Preparation transitions and visibility

| Current status | Allowed next status |
| --- | --- |
| `pending` | `preparing`, `cancelled` |
| `preparing` | `ready`, `cancelled` |
| `ready` | `served`, `cancelled` |
| `served` | None |
| `cancelled` | None |

Use one transition function for the individual and bulk paths.

- All Ready advances pending lines through preparing before ready.
- Mark Served processes ready lines only.
- A full withdrawal cancels remaining nonterminal work.
- A partial withdrawal preserves the remaining preparation status.
- A financial correction of served units preserves their served history.
- Preparation cancellation does not silently remove a guest charge.
- Bump sets `left_screen_at` without inventing a served status.

A new ticket is active when it has no departure timestamp, its parent is not cancelled, and at least one remaining unit is pending, preparing or ready.

An earlier dine-in batch leaves at payment. The automatic settlement batch remains active. Takeaway and delivery batches stay visible after payment until bumped or fully served.

Legacy visibility also requires an `open` or `closed` restaurant parent. Legacy tickets of completed or cancelled orders are excluded by the query.

Outstanding withdrawal notices use their own acknowledgement predicate. Ticket departure does not acknowledge them.

## Paid delivery progression

The existing delivery statuses remain unchanged.

| Current delivery status | Accepted progression |
| --- | --- |
| `pending` | `dispatched` |
| `dispatched` | `in_transit` |
| `in_transit` | `delivered` or `failed` |
| `delivered` | No further progression |
| `failed` | Preserve existing supported recovery behaviour without introducing a new financial transition. |

Permit the operational fields used by dispatch, including `driver_name`, `driver_phone` and `estimated_delivery_time`. Set `actual_delivery_time` on successful delivery using the server.

Use a separate validated operation on the existing order PUT. After payment, reject a request that mixes delivery progression with price, quantity, fee, tip, discount, customer, table, order type, cancellation or other financial changes.

A cancelled restaurant bill cannot progress as a live delivery.

## Settlement and receipt snapshots

Existing `sales` and `sale_items` tables.

| Table | Proposed column | Purpose |
| --- | --- | --- |
| `sales` | `restaurant_order_no` varchar(50), nullable | Original restaurant order number. |
| `sales` | `restaurant_order_type` existing order type enum, nullable | Accepted service type. |
| `sales` | `restaurant_table_name` varchar(50), nullable | Original table label. |
| `sales` | `restaurant_server_name` text, nullable | Original assigned server display name. |
| `sale_items` | `restaurant_order_item_id` uuid, nullable | Accepted restaurant line identity. |
| `sale_items` | `restaurant_modifiers` jsonb, nullable | Accepted modifier IDs, names and decimal-text prices. |
| `sale_items` | `restaurant_notes` text, nullable | Accepted preparation notes. |

Retain existing sale, payment, quantity, item, price, performer and financial columns.

Write snapshots during sale creation. Check the tenant-qualified restaurant line association. Match by stable line ID even when several lines have identical catalogue IDs and prices.

Preserve original sale metadata on repeated completion. Historical sales without these snapshots continue to print their original stored financial data. Never populate missing historical details using current table or staff assignments.

Use a partial unique index on `(tenant_id, restaurant_order_id)` for non-void, non-return restaurant sales with a non-null association, after verifying existing data. Preserve the existing order lock and duplicate-sale checks.

## Tenant and branch enforcement

Use `withTenant`, `withTenantTransaction` or their `withAuthTenant*` equivalents. Require the tenant predicate on every tenant-owned read and write.

Use tenant-qualified foreign keys where needed. Give the new branch-stamped audit table the existing restrictive operational branch policy and tenant RLS. Register the table and handlers in the scope coverage checks.

Kitchen allocations inherit branch scope through their restaurant parent. Join to the visible parent before loading child details. A concealed parent and a missing parent have the same response.

Pass tenant identity into the tax resolver and qualify all relevant item, template, template-item, modifier group, modifier association and opening queries. Validate child references independently of RLS.

Preserve company-screen access for unassigned table discovery and assignment. A scoped order read can expose only its authorized service details.

## Transaction and lock order

1. Authenticate the current tenant user, membership and required permission.
2. Reserve or replay the command using station 1.10 inside tenant context.
3. Preserve the existing financial writer's hierarchy and opening lock order. Resolve an applicable voiding-user opening before the order lock.
4. Lock the scoped restaurant order. A new order claim locks its target table before committing the first line.
5. Lock applicable tables, order lines, kitchen headers and allocations in stable order.
6. Check version, ancestry, ownership, state, affected quantities and monetary inputs.
7. Write all accepted order, kitchen, audit and idempotency facts together. Use the enclosing financial transaction for settlement.
8. Abort the outer operation on failure. Flush deferred effects only after commit.

A linked-only recovery must not collect another payment or create a new shift requirement for a payment already recorded.

## Migration boundaries

Use one migration in `drizzle/`, **next free number, assigned by the PM**. The inspected baseline ends at `0157_payment_shift.sql`. Recheck the preceding journal entry after B9 and other merges.

Use no embedded `BEGIN` or `COMMIT`. Keep the script compatible with the startup transaction. Add the corresponding journal entry with a later `when`.

**Data change.** Limit any backfill to provable restaurant ownership and linkage needed by current operations. Describe existing kitchen associations as a legacy baseline. Do not manufacture verified submission history.

1. Add the new nullable fields, audit table, tenant policies and applicable keys.
2. Validate tenant ancestry, original restaurant-to-kitchen associations, order-to-sale links and active table assignments.
3. Preserve null `submitted_quantity` and null `batch_no` for legacy kitchen rows. Keep their historic identities and preparation statuses.
4. Treat a single valid positive linked legacy restaurant line as the current operational baseline for that allocation. The baseline is an estimate of existing work. It provides no evidence of the original submission quantity or instructions.
5. Before the first subsequent bill mutation that would change the legacy quantity, freeze its pre-change value under the order lock. Continue to subtract only withdrawals recorded after migration. A new increase is outstanding and uses a new verified batch.
6. Where an occupied table has one provable matching running order, fill a missing `current_order_id`. Preserve an existing valid pointer. Use a repeat-safe predicate.
7. Exclude legacy empty tickets and completed or cancelled legacy work through active-read predicates. Perform no historical visibility updates.
8. Fail safely on ambiguous parentage, duplicate running claims, contradictory sale links or allocations that cannot establish a safe baseline. Report the structural finding without deleting, cancelling or merging records.
9. Install the remaining constraints and indexes after validation.

A new numbered batch must contain only verified positive submitted quantities. Legacy headers cannot receive new menu additions.

Historical cleanup of production orders, financial discrepancies and ambiguous orphaned work requires a separate owner decision. It is outside station 5.0.

## Migration replay and tenant lifecycle

Extend `src/lib/db/test-support/replay-migrations.ts` with a test-only journal cutoff. Preserve the default full migration behaviour.

Create the predecessor schema, seed both tenants and apply all pending station statements inside one outer transaction. Verify rollback covers schema, linkage updates, constraints and indexes. Repeat the eligible backfill predicates after a successful migration and prove that the baseline does not change.

Update `cascadeDeleteTenant` in `src/lib/billing/delete-tenant.ts` within its existing protected deletion transaction.

- Preserve existing subscription locks and unsettled-payment checks.
- Clear tenant-owned `restaurant_tables.current_order_id` before deleting restaurant orders.
- Break the tenant-owned `restaurant_orders.sale_id` and `sales.restaurant_order_id` cycle before deleting either target.
- Clear or remove the new sale-item restaurant reference before removing restaurant lines.
- Remove dependent retractions before kitchen allocations.
- Remove remaining kitchen, reservation, restaurant, performer, opening and sale children in foreign-key-safe order.
- Qualify every update and deletion by the tenant.
- Test deletion with an occupied bill, linked sale, original submitted work and acknowledged and outstanding withdrawal history. Preserve the second tenant unchanged.
