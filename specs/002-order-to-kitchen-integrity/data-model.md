# Data model — Station 5.0

Existing restaurant, kitchen, sale and opening tables remain authoritative. Proposed column names use SQL naming. Drizzle fields follow the existing camel-case convention.

## Restaurant order

Existing table `restaurant_orders`.

Keep `id`, `tenant_id`, `branch_id`, `order_no`, `order_type`, `table_id`, `customer_id`, `customer_count`, `server_id`, `created_by`, `status`, `sale_id`, `subtotal`, `tax_amount`, `tax_breakdown`, `tip_amount`, `total`, delivery fields, cancellation fields and timestamps.

Add the inputs required to restore an accepted header discount.

| Proposed column | Type | Rule |
|---|---|---|
| `discount_type` | Existing `discount_type` enum, nullable | Existing `percentage` or `fixed` selection. |
| `discount_value` | numeric(14,3), nullable | Accepted discount input. Validate the applicable range. |
| `discount_amount` | numeric(14,3), default 0 | Server-calculated header discount. |
| `discount_reason` | text, nullable | Existing authorized reason. |

Preserve applicable customer, exemption, tip, loyalty and tender rules.

`posOpeningEntryId` remains a validated input to the existing branch resolver. No opening stamp is added to restaurant orders.

`restaurant_orders.delivery_fee` remains optional. Store it under the current rules. Preserve the existing exclusion from financial totals.

### Status and financial state

| Current state | Action | Result |
|---|---|---|
| No bill | Confirm first item | Open order with initial billable lines. No kitchen header. |
| Open, unpaid | Edit bill | Open order with confirmed totals and a new version. |
| Open, unpaid | Send | One batch containing all outstanding quantities. |
| Open, unpaid | Close for settlement | Closed and unpaid. A dine-in table is required. Kitchen work remains unchanged. |
| Open or closed, unpaid | Cancel with reason | Cancelled. Withdraw remaining submitted units and release the owned table. |
| Open, unpaid | Remove final billable unit | End in the existing cancelled terminal state. Preserve withdrawal history. No sale. |
| Open or closed, unpaid | Commit POS payment | Linked sale. Financially immutable while restaurant completion remains pending. Retain table ownership. |
| Closed, unpaid | Complete through Orders | Completed with the accepted sale and tenders. Release the owned table. |
| Open or closed, linked | Complete against that sale | Completed without another invoice or submission. Release the owned table. |
| Completed | Repeat linked completion | Original result without repeated effects. |
| Paid delivery | Validated delivery progression | Financial state unchanged. Update permitted delivery fields only. |
| Completed or cancelled | Edit bill or submit again | Refuse. |

A dine-in bill without a table remains open and editable. Refuse close, send and settlement until assignment or a permitted type change.

Opening a closed unpaid bill in the POS is a read. It does not change the stored status.

Derive `paid` from the verified sale association. Check `restaurant_orders.sale_id` and the existing non-void `sales.restaurant_order_id` association under lock.

An interrupted POS completion produces a paid bill awaiting completion. Its table remains occupied until the original sale is used to finish the order.

A subsequently voided sale does not authorize another restaurant checkout through this station.

The first-send boundary exists once an order has a non-empty submitted batch or established legacy allocation. Withdrawal and bump do not unlock the order type or table.

### Version

Use `restaurant_orders.updated_at` as the confirmed bill version.

Advance it once for each accepted bill mutation and non-empty submission. Guarantee a strictly increasing value at the millisecond precision returned to clients.

Lock the order before comparing `expectedUpdatedAt`. Require equality. Reject future versions as well as older versions.

Resolve authorized replay before applying the version check.

Pure preparation changes use the confirmed kitchen item status and remaining quantity. They do not create a new customer charge.

## Restaurant table

Existing table `restaurant_tables`.

| Field | Rule |
|---|---|
| `tenant_id`, `id` | Identify the table inside its company. |
| `status` | Existing `available`, `occupied`, `reserved` and `unavailable` values. |
| `current_order_id` | Running bill occupying the table. |
| `occupied_at` | Set on claim and clear on release. |
| `server_id` | Existing server assignment. Validate before recording an order server. |
| `is_active` | Inactive tables cannot receive new claims. |

The company-level directory remains governed by `requireCompanyScreen`.

Scoped users may recover visible running orders through their branch-qualified order projection.

### Claim

Selecting an available or reserved table without a confirmed item changes no stored state.

Claim an eligible table inside the first-line transaction or while attaching an existing non-empty unsent dine-in bill.

Lock the tenant-owned table row. Recheck activity, status and current ownership.

Set `status = 'occupied'`, `current_order_id` and `occupied_at` together. Lock multiple affected tables in stable ID order.

A permitted pre-send type change away from dine-in releases the current ownership in the same transaction.

After first submission, table and order type are fixed.

### Release

Match `restaurant_tables.tenant_id`, `restaurant_tables.id` and `restaurant_tables.current_order_id` against the locked bill.

A mismatch leaves the newer owner untouched.

Clear the matching pointer and occupancy timestamp on completion, cancellation, final-item removal or a permitted pre-send detachment.

Use the existing `reservations` table to determine the release status.

| Reservation condition | Released table status |
|---|---|
| Same tenant and table, current business date, `pending` or `confirmed` | `reserved` |
| No matching active reservation | `available` |

Check `reservations.tenant_id`, `reservations.table_id`, `reservations.reservation_date` and `reservations.status`.

Evaluate the active reservation when releasing the table. A table's status before claim cannot establish whether a reservation still exists.

Use the current business date in the tenant's configured time zone. Reservation release does not change the distinct Q9 daily-summary boundary.

Keep reservation records unchanged.

Add a partial unique index on `(tenant_id, table_id)` for non-null dine-in assignments with `status IN ('open', 'closed')`.

Validate ownership before installing it. A paid order awaiting completion remains protected by its running status and table pointer.

## Restaurant order line

Existing table `restaurant_order_items`.

| Column | Meaning |
|---|---|
| `id` | Stable accepted line identity. Used as `restaurantOrderItemId` in the POS. |
| `tenant_id`, `order_id` | Tenant and owning restaurant order. |
| `item_id`, `item_name` | Accepted catalogue identity and display name. |
| `quantity` | Current billable integer quantity. Zero represents retained history. |
| `unit_price` | Accepted modifier-inclusive unit price, numeric(14,3). |
| `modifiers` | Accepted modifier IDs, group IDs, names and decimal-text prices. |
| `notes` | Accepted preparation instructions. Preserve the existing 500-character request limit. |
| `status` | Existing legacy presentation field. It cannot represent several kitchen allocations. |
| `performers` | New nullable JSONB field containing existing `{ userId, shareBps }` entries. |

Require nonnegative stored quantity. New and replacement billable lines require positive quantity.

An absolute PUT quantity of zero invokes the same removal operation as DELETE. Reject negative quantities and ambiguous combinations with instruction replacement.

Use `validatePerformerShares` and `normalizePerformers`. An assigned line has distinct eligible tenant users and shares totaling `PERFORMER_SHARE_TOTAL_BPS`, currently 10000.

Validate the item, modifier group and selections through explicitly tenant-qualified `items`, `modifier_group_items`, `modifier_groups` and `modifiers` reads.

The line's legacy `status` remains presentation data. Never propagate it across the line's kitchen allocations.

Save the accepted name, price and preparation instructions. Preserve submitted instructions against their original line identity.

### Price acceptance

| Operation | Price rule |
|---|---|
| Add item | Validate the current catalogue, applicable profile, authorized override and modifier selection. |
| Increase or reduce quantity | Use the current stored accepted unit price. |
| Change note | Preserve the accepted unit and modifier prices. |
| Change modifier selection | Validate the replacement selection and price at edit time. Keep unaffected portions at their earlier accepted price. |
| Authorized price edit | Validate the new price under the applicable profile. Store the confirmed price. Audit the change when the line has submission history. |
| Reopen, send or settle | Use stored accepted prices and instructions. |
| Withdraw submitted units | Snapshot the accepted modifier-inclusive price in force at withdrawal. |
| Reprint | Use the original completed sale snapshots. |

A preparation edit cannot overwrite an earlier ticket's instructions.

### Submitted-line price audit

Reuse `activity_logs` through `logActivityTx` in `src/lib/utils/activity-log.ts`.

The existing activity mechanism carries the required actor, entity, time and metadata. It supports writes through the existing order transaction.

A price change creates no withdrawn quantity. Keep its evidence separate from withdrawal records and kitchen notices.

| Existing field | Value |
|---|---|
| `activity_logs.tenant_id` | Tenant of the locked bill. |
| `activity_logs.user_id` | Authenticated user making the authorized change. |
| `activity_logs.action` | `update`. |
| `activity_logs.entity_type` | `restaurant_order_item`. |
| `activity_logs.entity_id` | Stable restaurant line UUID. |
| `activity_logs.metadata` | `restaurantOrderId`, `oldUnitPrice` and `newUnitPrice`. Store both prices as exact decimal text. |
| `activity_logs.created_at` | Server confirmation time. |

Write the activity entry for an actual authorized price change on a line with submission history.

The activity entry and price update commit together. Never suppress an audit failure.

A replay produces the original accepted price and no second price-change entry.

A price change alone creates no withdrawal record or report count.

A subsequent withdrawal uses the changed price. Its stored value remains immutable even if a later edit changes the surviving line's price again.

## Exact restaurant financial projection

Use this calculation after each confirmed financial mutation and under the settlement lock.

All amounts use the tenant's supported GCC currency.

KWD, BHD and OMR use three decimal places. AED, SAR and QAR use two.

Keep decimal text at API and database boundaries. Use bigint minor units for arithmetic.

### Line and header calculation

For each positive accepted line:

```text
lineAmount = mulMoney(unitPrice, quantity, currency)
subtotal   = sumMoney(lineAmounts, currency)
```

Derive the header discount from the authorized stored input.

- Fixed discount uses the validated monetary amount.
- Percentage discount uses `percentOf` on the eligible subtotal.
- Reject negative discounts and discounts exceeding the eligible subtotal.
- A zero subtotal permits only zero discount.

Use one shared `allocateDiscount(lineTotals, discount, currency)` function in `src/lib/money/money.ts`, exported from `@/lib/money`.

The helper accepts line amounts and an already calculated monetary discount. It returns one exact discount share per input line.

Build it on the existing `allocate(discount, lineTotals, currency)` implementation.

The helper contains no restaurant, tax, exemption or payment logic.

The restaurant bill module determines eligible lines and sorts them by `restaurant_order_items.id` before calling the helper.

The largest remainder receives the next unallocated minor unit. Equal remainders follow input order.

Required invariants:

```text
discountShares.length = lineTotals.length
sum(discountShares) = headerDiscount
0 <= discountShare(line) <= lineAmount(line)
discountedAmount(line) = lineAmount(line) - discountShare(line)
```

| Input | Required output |
|---|---|
| Zero discount | A correctly scaled zero share for every line. |
| Discount equal to total | Each line receives its entire amount. |
| All-zero lines and zero discount | Zero shares in input order. |
| All-zero lines and positive discount | Reject. |
| Discount exceeding total | Reject. |
| Zero-valued line among positive lines | Zero share for the zero-valued line. |

For example, a KWD 0.001 discount over three equal KWD 1.000 lines assigns KWD 0.001 to the first stable line and zero to the other two.

A corresponding AED 0.01 discount over three AED 1.00 lines assigns AED 0.01 to the first stable line and zero to the other two.

The same accepted restaurant bill must produce the same shares regardless of client array ordering.

### Tax and payable amount

After discount allocation, pass each discounted line amount to the existing tax helpers.

Resolve the applicable item and default tax templates inside tenant context. Validate all template children, accounts and exemption references.

Calculate taxes on each discounted line using the existing exact inclusive and exclusive rules.

- Exempt customers produce zero applicable tax.
- Extract included taxes using `allocateInclusiveTaxes`.
- Calculate exclusive components from the resulting net using `percentOf`.
- Round half-up per discounted line under the existing template rules.
- Preserve component identity, inclusion flags and exact decimal-text amounts.
- Sum the rounded components. Do not calculate a new tax from an aggregate floating ratio.

Use `computePosExclusiveTax` or the equivalent exact existing calculation for the exclusive portion.

```text
afterDiscount = subtotal - headerDiscount
payable = afterDiscount + exclusiveTax + acceptedTip - applicableLoyaltyValue
```

Preserve the existing nonnegative payable rule and applicable payment policy. Keep the current delivery-fee treatment.

Persist server-derived `restaurant_orders.subtotal`, `restaurant_orders.discount_amount`, `restaurant_orders.tax_amount`, `restaurant_orders.tax_breakdown`, `restaurant_orders.tip_amount` and `restaurant_orders.total`.

A confirmed customer, tip, discount or delivery-detail edit returns the resulting order and version. Customer changes recalculate the applicable exemption.

### Settlement comparison

Match incoming accepted line IDs to the locked positive restaurant lines.

Compare item identity, quantity, stored unit price, accepted modifiers, preparation notes, normalized performers, customer and applicable accepted adjustments.

Reject duplicate, omitted or substituted lines, including substitutions that preserve the grand total.

Calculate every sale line's amount, discount and tax on the server. Compare the submitted total exactly. Reject a one-fils difference.

Never persist the submitted per-line discount or tax values. Never derive authoritative restaurant values from the generic sale schema's numeric coercion.

## Kitchen batch

Existing table `kitchen_orders`.

Change `restaurantOrdersRelations.kitchenOrder` to plural `kitchenOrders: many(kitchenOrders)`.

| Column | Type | Rule |
|---|---|---|
| `id` | Existing uuid | Submission and realtime identity. |
| `tenant_id` | Existing uuid | Same tenant as the restaurant parent. |
| `restaurant_order_id` | Existing uuid | Several headers may belong to one order. |
| `batch_no` | New integer, nullable | Positive, increasing sequence for new submissions. Legacy headers remain null. |
| `status` | Existing `kitchen_order_status` | Confirmed aggregate preparation status. |
| `left_screen_at` | New timestamp, nullable | Departure after bump, completed preparation, cancellation or qualifying settlement. |
| `created_at` | Existing timestamp | Original submission time. |
| `updated_at` | Existing timestamp | Latest confirmed change to the ticket, its allocations, paid projection, withdrawal or departure. |

Enforce uniqueness of `(tenant_id, restaurant_order_id, batch_no)` for numbered batches.

Allocate the next batch number under the restaurant parent lock.

The UUID remains the submission identity. Saving, correcting, closing without payment and sending an empty bill create no header.

Update `kitchen_orders.updated_at` whenever the confirmed kitchen projection changes. Use a current database timestamp at the write, including on settlement and withdrawal.

Index `(tenant_id, updated_at, id)` for reconciliation. Preserve the parent lookup index.

Reconciliation uses pages of 100 ordered by `updated_at`, then `id`. Start each new scan 30 seconds before the last confirmed cursor.

## Kitchen line

Existing table `kitchen_order_items`.

| Column | Type | Rule |
|---|---|---|
| `id` | Existing uuid | Stable kitchen allocation identity. |
| `tenant_id` | Existing uuid | Same tenant as both parents. |
| `kitchen_order_id` | Existing uuid | Original kitchen batch. |
| `restaurant_order_item_id` | Existing uuid | Original accepted restaurant instructions. |
| `submitted_quantity` | New integer, nullable | Positive immutable submitted quantity for new allocations. |
| `legacy_baseline_quantity` | New integer, nullable | Frozen operational quantity for an existing legacy allocation. |
| `status` | Existing `kitchen_order_status` | Confirmed preparation status. |

Every new allocation supplies `submitted_quantity` and leaves `legacy_baseline_quantity` null.

Legacy allocations leave `submitted_quantity` null. A frozen legacy baseline must be nonnegative and cannot coexist with a verified submitted quantity.

Use a unique `(tenant_id, kitchen_order_id, restaurant_order_item_id)` constraint after validating structural associations.

Index `(tenant_id, restaurant_order_item_id)` for allocation reads.

Require matching tenant and restaurant ancestry. Validate both parents in the locked transaction and add tenant-qualified foreign keys.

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

For an established legacy allocation, substitute its operational baseline for `submitted(k)`. Preserve the distinction in historical reads.

Required invariants:

```text
0 <= retracted(k) <= submitted(k)
0 <= sent(r) <= quantity(r)
0 <= unsent(r)
```

Sent quantities include served and bumped billable units. Changing preparation or display state cannot make those units outstanding again.

Preparation progress sums remaining quantities by status. Exclude cancelled and withdrawn quantities. Served units count toward completed preparation.

### Quantity correction example

| Action | Billable | Sent | Unsent | Withdrawal |
|---|---:|---:|---:|---|
| Add two teas | 2 | 0 | 2 | None |
| Send batch 1 | 2 | 2 | 0 | None |
| Increase to five | 5 | 2 | 3 | None |
| Send batch 2 | 5 | 5 | 0 | None |
| Increase to six | 6 | 5 | 1 | None |
| Reduce to one | 1 | 1 | 0 | Three from batch 2 and one from batch 1 |

The reduction consumes the held unit first. The remaining unit in batch 1 retains its preparation status.

The two withdrawal allocations count as one correction of one order line.

### Instruction replacement

Require:

```text
0 < affectedQuantity <= billable quantity
0 <= affectedSentQuantity <= affectedQuantity
affectedSentQuantity <= sent quantity
affectedQuantity - affectedSentQuantity <= unsent quantity
```

The client identifies the submitted and held portions explicitly. Allocate the submitted portion against the newest batches first.

Reduce the original line by `affectedQuantity`. Record withdrawals for exactly `affectedSentQuantity`.

The replacement receives a distinct ID, corrected instructions, inherited performer shares and an unsent quantity equal to `affectedQuantity`.

A wholly held line edited in full can retain its original ID. A partial held-only change splits without a withdrawal.

Build the mixed-line regression by adding two burgers, sending all two and adding three more to the same accepted line.

| Line | Before | Change | After |
|---|---|---|---|
| Original Extra cheese | Two sent, three held | Replace one submitted portion | One sent, three held |
| New No onion | Absent | One corrected portion | Zero sent, one held |
| Original kitchen allocation | Two units | Withdraw one | One unit retains its status |

At KWD 3.000 for each original burger and KWD 2.750 for the replacement, the confirmed total becomes KWD 14.750.

The withdrawal value is KWD 3.000. The next full send contains the four outstanding portions.

## Sent-item retraction

New table `restaurant_order_item_voids`.

Each row represents one withdrawal from an original kitchen allocation. Several rows may belong to one logical correction.

| Column | Type | Rule |
|---|---|---|
| `id` | uuid, primary key | Audit and notice identity. |
| `tenant_id` | uuid, required | Tenant of the locked order. |
| `branch_id` | uuid, required | Branch of the locked order. |
| `correction_id` | uuid, required | One ID for the accepted correction or cancellation. |
| `restaurant_order_id` | uuid, required | Original order. |
| `restaurant_order_item_id` | uuid, required | Original line and instructions. |
| `kitchen_order_item_id` | uuid, required | Original kitchen allocation. Its parent identifies the batch. |
| `quantity` | integer, required | Positive submitted quantity withdrawn. |
| `unit_price` | numeric(14,3), required | Modifier-inclusive accepted price at withdrawal. |
| `value` | numeric(16,3), required | Exact withdrawn value before header discount and tax. |
| `reason` | text, required | Validated listed reason. |
| `voided_by` | uuid, required | Actual tenant user performing the correction. |
| `voided_at` | timestamptz, required | Server confirmation time shared by all allocations in the correction. |
| `pos_opening_entry_id` | uuid, nullable | Voiding user's applicable open shift at confirmation. |
| `acknowledged_by` | uuid, nullable | Authorized kitchen user. |
| `acknowledged_at` | timestamptz, nullable | Server acknowledgement time. |

Require positive quantity, nonnegative value and paired acknowledgement fields.

Enforce one withdrawal per `(tenant_id, correction_id, kitchen_order_item_id)`.

Use tenant-qualified references to the order, restaurant line, kitchen allocation, users and opening.

Verify that the opening belongs to the actual actor. A client cannot choose the opening.

Add indexes for:

- `(tenant_id, kitchen_order_item_id)` for remaining quantities.
- `(tenant_id, branch_id, voided_at, voided_by)` for daily reporting.
- `(tenant_id, pos_opening_entry_id, voided_by)` for opening reporting.
- `(tenant_id, branch_id, voided_at)` where `acknowledged_at IS NULL` for outstanding notices.

Financial evidence is immutable. Acknowledgement sets only its own fields and only once.

### Count and valuation

Group by `(tenant_id, correction_id, restaurant_order_item_id, voided_by)`.

```text
withdrawn quantity = sum of allocation quantities
count              = 1
value              = withdrawn quantity × accepted unit price at withdrawal
```

Use `mulMoney` and the shared exact money helpers. Apply the currency's minor-unit precision and half-up rounding per line.

A line spanning several batches retains one logical count. Its allocation values must sum to its logical value.

A cancellation affecting several restaurant lines counts each affected line separately.

Exclude held removals.

If an authorized change increases a sent burger from KWD 3.000 to KWD 3.250 before withdrawal, the withdrawal is KWD 3.250. Retain the separate old-price and new-price activity entry.

### Shift and daily membership

Resolve the actor's applicable opening using `findOpenShiftOfCashier` and existing tenant and branch checks before locking the order.

An absent opening produces null. Never require an opening solely to perform an authorized withdrawal.

Keep the recorded opening immutable.

Shift detail and close filter by tenant, visible opening, authorized branch and applicable historical cutoff. Group by `voided_by`.

The daily aggregate filters by tenant, authorized branches and `voided_at` using the existing inclusive server-local `dayStart` and `dayEnd` boundaries.

Use millisecond precision for the stored confirmation time.

A withdrawal without an opening appears only in the daily report. Cancelled and repeated closing entries cannot multiply audit facts.

Two users performing withdrawals during separate personal openings produce separate shift results. Daily reporting includes both users and the authorized user without an opening.

Withdrawal evidence creates no independent sale, tender, refund, cash movement, inventory deduction or voucher.

## Preparation transitions and visibility

| Current status | Allowed next status |
|---|---|
| `pending` | `preparing`, `cancelled` |
| `preparing` | `ready`, `cancelled` |
| `ready` | `served`, `cancelled` |
| `served` | None |
| `cancelled` | None |

Use one transition function for individual and bulk operations.

Individual actions compare the displayed status and remaining quantity with the locked allocation. A discrepancy returns a conflict and fresh authorized state.

- All Ready advances pending work through preparing to ready.
- Mark Served processes ready work only.
- A full withdrawal cancels remaining nonterminal preparation.
- A partial withdrawal preserves the remaining status.
- A withdrawal of served units preserves their served history.
- Preparation cancellation does not change the customer charge.
- Bump records `left_screen_at` without inventing service.

A ticket has active work when it has no departure timestamp and at least one remaining pending, preparing or ready unit.

A cancelled restaurant parent cannot have active preparation.

### Paid visibility

| Ticket | Result |
|---|---|
| Earlier dine-in batch | Leave at payment without changing preparation status. |
| Automatic dine-in settlement batch | Stay active and paid until bumped or fully served. |
| Takeaway or delivery batch | Stay active and paid until bumped or fully served. |
| Fully withdrawn, served or empty batch | Exclude from active work. |
| Outstanding withdrawal notice | Remain independently visible until acknowledged. |

### Legacy visibility

An unnumbered legacy header contains allocations with null `submitted_quantity`.

An open or closed legacy order uses its linked operational baseline when the association is unambiguous.

Freeze that baseline under the order lock before a subsequent quantity mutation, settlement or linked completion requires it.

Previously completed or cancelled legacy work has no station settlement evidence. Exclude it through the active query. Do not rewrite it.

For a legacy order that passes through post-migration settlement, preserve the frozen baseline and verified sale association. The new sale's restaurant snapshots identify a settlement performed by the new writer.

Apply the same Q1 departure rule to these allocations as to new work. A subsequently completed takeaway or delivery parent cannot by itself hide its retained paid work.

A legacy bill already paid but awaiting completion at migration must recover against its original sale. Apply the applicable departure and baseline rules during that recovery. Never create another sale.

## Paid delivery progression

The canonical field is `restaurant_orders.delivery_status`.

| Current delivery status | Accepted progression |
|---|---|
| Null or `pending` | `dispatched` |
| `dispatched` | `in_transit` |
| `in_transit` | `delivered` or `failed` |
| `delivered` | None |
| `failed` | None |

The existing delivery page exposes no subsequent action after failure. Preserve that behaviour.

Permit the existing operational dispatch fields `restaurant_orders.driver_name`, `restaurant_orders.driver_phone` and `restaurant_orders.estimated_delivery_time`.

Set `restaurant_orders.actual_delivery_time` on confirmed delivery using the server.

Use a separate validated operation on order PUT.

After payment, reject financial, item, customer, table, delivery-fee and cancellation changes. Preserve payment, order totals, sale identity and kitchen visibility during operational delivery progression.

## Settlement and receipt snapshots

Existing `sales` and `sale_items` tables.

| Table | Proposed column | Purpose |
|---|---|---|
| `sales` | `restaurant_order_no` varchar(50), nullable | Original accepted restaurant order number. |
| `sales` | `restaurant_order_type` existing order type enum, nullable | Accepted service type. |
| `sales` | `restaurant_table_name` varchar(50), nullable | Original table label. |
| `sales` | `restaurant_server_name` text, nullable | Original assigned server display name. |
| `sale_items` | `restaurant_order_item_id` uuid, nullable | Accepted restaurant line identity. |
| `sale_items` | `restaurant_modifiers` jsonb, nullable | Accepted modifier IDs, names and decimal-text prices. |
| `sale_items` | `restaurant_notes` text, nullable | Accepted preparation notes. |

Write snapshots during sale creation in both settlement writers. Dedicated persistence tests belong to PR 1.

Validate the tenant-qualified restaurant line association. Match by stable line ID when catalogue IDs and prices coincide.

Use the server-derived financial projection for existing `sale_items.quantity`, `sale_items.unit_price`, `sale_items.discount`, `sale_items.tax_amount`, `sale_items.tax_rate`, `sale_items.tax_template_id`, `sale_items.tax_breakdown` and `sale_items.total`.

Preserve existing sale-line amount semantics and represent the authorized header discount once. The line allocation supplies the exact discounted tax basis. Do not apply that allocation a second time to the sale total or receipt.

Keep the existing sale header discount, tax, amount, payment, performer and accounting columns.

Preserve original sale metadata on repeated completion. Historical sales without snapshots continue to print their stored financial records. Never reconstruct missing service labels from current assignments.

Add a partial unique index on `(sales.tenant_id, sales.restaurant_order_id)` where `restaurant_order_id IS NOT NULL`, `status <> 'void'` and `is_return = false`.

Validate legacy associations before installing the index. Keep the existing order lock and duplicate-sale checks.

## Tenant and branch enforcement

Use `withTenant`, `withTenantTransaction` or the existing `withAuthTenant*` equivalents for application operations.

Filter every tenant-owned read and write explicitly by tenant. Validate each supplied reference against its tenant, company, business and branch scope.

Give the new branch-stamped withdrawal table tenant RLS and the existing restrictive operational branch policy.

Register new tables and handlers in the branch coverage checks.

Kitchen allocations inherit authorization through their restaurant parent. Load the scoped parent before child details.

A concealed resource and a missing resource produce the same response.

Pass tenant identity through tax resolution. Qualify relevant item, template, template-child, modifier group, association and opening queries.

Preserve company-screen access for table discovery and assignment.

The existing protected `cascadeDeleteTenant` operation is the only privileged lifecycle exception. Its reason and restrictions appear in [Complexity Tracking](plan.md#complexity-tracking).

## Transaction and lock order

1. Authenticate the current tenant user and verify membership and action permission.
2. Resolve or reserve the station 1.10 command inside the applicable transaction.
3. Preserve the financial writer's existing hierarchy and opening lock order. Resolve an applicable voiding-user opening before locking the bill.
4. Lock the scoped restaurant order. For a new claim, lock the target table before confirming the first line.
5. Lock applicable tables, order lines, kitchen headers and allocations in stable order.
6. Check version, ancestry, ownership, state, affected quantities and exact monetary inputs.
7. Write accepted order, kitchen, activity, withdrawal, sale and idempotency facts in the same transaction where applicable.
8. Abort the outer operation on failure.
9. Flush deferred effects only after commit.

Linked-only completion cannot require a second payment or a new collection opening.

## Migration boundaries

Use one migration in `drizzle/`, **next free number, assigned by the PM**.

The inspected baseline ends at `0157_payment_shift.sql`. Recheck the preceding journal entry after B9 and intervening merges.

Use no embedded `BEGIN` or `COMMIT`. Add the corresponding journal entry with a strictly later `when`.

**Data change.** Limit backfill to provable restaurant ownership and linkage needed by current operations. Describe existing kitchen associations as a legacy baseline.

1. Add new nullable fields, withdrawal records, tenant policies and applicable keys.
2. Validate tenant ancestry, existing order-to-kitchen associations, sale links and active table assignments.
3. Preserve null `submitted_quantity`, `legacy_baseline_quantity` and `batch_no` on historical rows during migration.
4. Preserve existing kitchen identities, preparation statuses and departure history.
5. Treat a single valid legacy association as the current operational baseline only. Freeze it lazily when a subsequent eligible operation requires it.
6. Fill a missing `current_order_id` only where an occupied table has one provable matching running order. Preserve valid pointers.
7. Exclude historical empty and terminal legacy work through read predicates. Perform no visibility backfill.
8. Fail safely on conflicting ownership, duplicate allocations with no safe baseline, mismatched ancestry or contradictory sale links.
9. Install remaining validated constraints and indexes.

New numbered batches contain only verified positive submitted quantities. Never append menu additions to legacy headers.

Historical production cleanup, financial repairs and ambiguous orphan resolution require separate owner authorization.

## Migration replay and tenant lifecycle

Extend `src/lib/db/test-support/replay-migrations.ts` with a test-only journal cutoff. Preserve default complete replay.

Create the predecessor schema. Seed both tenants. Apply pending journal statements inside one outer transaction.

Verify rollback includes columns, linkage changes, constraints and indexes. Repeat successful backfill predicates and verify unchanged results.

Update `cascadeDeleteTenant` inside its existing privileged `db.transaction`.

- Preserve subscription and tenant locks, gateway-payment locks and unsettled-payment checks.
- Filter every tenant-owned statement by `tenant_id`. Never load tenant-owned rows by ID alone.
- Clear tenant-owned `restaurant_tables.current_order_id` before deleting referenced orders.
- Break the tenant-owned `restaurant_orders.sale_id` and `sales.restaurant_order_id` cycle.
- Clear or remove restaurant-line references from sale items before deleting those restaurant lines.
- Remove withdrawal records before kitchen allocations.
- Remove remaining kitchen, reservation, restaurant, performer, opening and sale children in foreign-key-safe order.

Prove that deleting one disposable tenant with an occupied table, linked sale, submitted work and acknowledged and outstanding withdrawals leaves the second tenant unchanged.
