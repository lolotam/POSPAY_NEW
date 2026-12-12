# Data model — Station 5.0

Existing restaurant, kitchen, sale and opening tables remain authoritative. Proposed column names use SQL naming. Drizzle fields follow the existing camel-case convention.

## Restaurant order

Existing table `restaurant_orders`.

Keep `id`, `tenant_id`, `branch_id`, `order_no`, `order_type`, `table_id`, `customer_id`, `customer_count`, `server_id`, `created_by`, `status`, `sale_id`, `subtotal`, `tax_amount`, `tax_breakdown`, `tip_amount`, `total`, delivery fields, cancellation fields and timestamps.

`restaurant_orders.customer_id` is the nullable accepted customer identity. Validate its tenant and applicable scope. Recalculate customer-dependent exemption when it changes or clears.

Add the inputs required to restore an accepted header discount.

| Proposed column | Type | Rule |
|---|---|---|
| `discount_type` | Existing `discount_type` enum, nullable | Existing percentage or fixed selection. |
| `discount_value` | numeric(14,3), nullable | Accepted discount input. Validate the applicable range. |
| `discount_amount` | numeric(14,3), default 0 | Server-calculated header discount. |
| `discount_reason` | text, nullable | Existing authorized reason. |

Preserve customer, exemption, tip, loyalty and tender rules.

`posOpeningEntryId` remains a validated input to the existing branch resolver. No opening stamp is added to restaurant orders.

`restaurant_orders.delivery_fee` remains optional. Preserve its existing exclusion from financial totals.

### Status and financial state

| Current state | Action | Result |
|---|---|---|
| No bill | Confirm first item | Open order with initial billable lines. No kitchen header. |
| Open, unpaid | Edit bill | Open order with confirmed totals and new version. |
| Open, unpaid | Send | One batch containing all outstanding quantities. |
| Open, unpaid | Close for settlement | Closed and unpaid. Dine-in requires a table. Kitchen work remains unchanged. |
| Open or closed, unpaid | Cancel with reason | Cancelled. Withdraw remaining submitted units and release the owned table through FR-035a. |
| Open, unpaid | Remove final billable unit | End in the existing cancelled terminal state. Preserve history. Release through FR-035a. No sale. |
| Open or closed, unpaid | Commit POS payment | Linked sale. Financially immutable while completion remains pending. Retain table ownership. |
| Closed, unpaid | Complete through Orders | Completed with the accepted sale and tenders. Release through FR-035a. |
| Open or closed, linked | Complete against that sale | Completed without another invoice or submission. Release through FR-035a. |
| Completed | Repeat linked completion | Original result without repeated effects. |
| Paid delivery | Validated delivery progression | Update operational fields and order version. Preserve financial state. |
| Completed or cancelled | Edit bill or submit again | Refuse. |

An unassigned dine-in bill remains open and editable. Refuse close, send and settlement until assignment or a permitted type change.

Opening a closed unpaid bill in the POS is a read. It preserves the stored status.

Derive `paid` from verified sale association. Check `restaurant_orders.sale_id` and the existing eligible `sales.restaurant_order_id` association under lock.

An interrupted POS completion produces a paid bill awaiting completion. Its table remains occupied until completion against the original sale.

A subsequently voided sale does not authorize another restaurant checkout through this station.

The first-send boundary exists once an order has a non-empty submitted batch or an established legacy allocation. Withdrawal and bump do not unlock order type or table.

### Version

Use `restaurant_orders.updated_at` as the confirmed bill version.

Advance it once for every accepted bill mutation, non-empty submission, financial association, completion and delivery progression.

Guarantee a strictly increasing value at the millisecond precision returned to clients.

Lock the order before comparing `expectedUpdatedAt`. Require equality. Reject future and earlier versions.

Resolve authorized replay before applying the version check.

Individual preparation changes use expected kitchen status and remaining quantity. They do not introduce a customer charge.

Delivery and linked completion lock the same order. A stale versioned operation returns fresh authorized state. The caller retries against that state while preserving the original sale.

## Restaurant table

Existing table `restaurant_tables`.

| Column | Rule |
|---|---|
| `tenant_id`, `id` | Identify the authorized table. |
| `status` | Existing availability and occupancy state. |
| `current_order_id` | Nullable pointer to the current owner. |
| `occupied_at` | Set on claim and clear on release. |
| `server_id` | Existing assignment. Validate before recording an order server. |
| `is_active` | Inactive tables cannot receive claims. |

The company-level directory remains governed by `requireCompanyScreen`.

Scoped users may recover visible running orders through their branch-qualified order projection.

### Claim

Selecting an available or reserved table without a confirmed item changes no stored state.

Claim an eligible table inside the first-line transaction or while attaching an existing non-empty unsent dine-in bill.

Lock the tenant-owned table row. Recheck activity, status and current ownership.

Set `status = 'occupied'`, `current_order_id` and `occupied_at` together.

Lock multiple affected tables in stable ID order.

A permitted pre-send type change away from dine-in releases the current ownership in the same transaction.

After first submission, `restaurant_orders.order_type` and `restaurant_orders.table_id` are fixed. Preserve `restaurant_orders.server_id` on handover.

### Release

Match `restaurant_tables.tenant_id`, `restaurant_tables.id` and `restaurant_tables.current_order_id` against the locked bill.

A mismatch leaves the newer owner untouched.

Clear the matching pointer and occupancy timestamp on completion, cancellation, final-item removal or permitted pre-send detachment.

Use the existing `reservations` table to determine the released status.

| Reservation condition | Released status |
|---|---|
| Same tenant and table, current business date, pending or confirmed | `reserved` |
| No matching active reservation | `available` |

Check `reservations.tenant_id`, `reservations.table_id`, `reservations.reservation_date` and `reservations.status`.

Evaluate the reservation at release. Use the current business date in the tenant's configured time zone.

Do not change reservation records.

### Administrative protection

Use existing company-screen and `manageTables` authorization.

Lock the table before applying an administrative status change or deactivation.

While a running owner exists, refuse changes away from occupied status and refuse deactivation.

Permit valid descriptive and layout edits that preserve ownership. Preserve existing server-assignment policy.

### Ownership constraint

Add a partial unique index on `(tenant_id, table_id)` for non-null dine-in assignments with `status IN ('open', 'closed')`.

A paid order awaiting completion remains protected by its running status and table pointer.

Validate ownership before creating the index.

An empty historical order has no positive billable quantity and no established submitted history. It cannot establish ownership or receive a new pointer during migration.

Exclude unassigned empty historical orders from running-bill projections.

An assigned empty historical order that contradicts occupancy or prevents safe installation of uniqueness fails migration validation. Identify its tenant and record in the controlled diagnostic.

Perform no automatic cancellation, reassignment or deletion.

## Restaurant order line

Existing table `restaurant_order_items`.

| Column | Meaning |
|---|---|
| `id` | Stable accepted identity. Used as `restaurantOrderItemId` in the POS. |
| `tenant_id`, `order_id` | Tenant and owning restaurant order. |
| `item_id`, `item_name` | Accepted catalogue identity and name. |
| `quantity` | Current billable integer quantity. Zero represents retained history. |
| `unit_price` | Accepted modifier-inclusive price, numeric(14,3). |
| `modifiers` | Accepted modifier IDs, group IDs, names and decimal-text prices. |
| `notes` | Accepted preparation instructions. Preserve the existing 500-character request limit. |
| `status` | Existing legacy presentation field. It cannot represent several kitchen allocations. |
| `performers` | New nullable JSONB containing existing `{ userId, shareBps }` entries. |

Require nonnegative stored quantity. New and replacement billable lines require positive quantity.

An absolute PUT quantity of zero invokes the same operation as DELETE. Reject negative quantities and ambiguous combinations with instruction replacement.

Use `validatePerformerShares` and `normalizePerformers`. Assigned performers must be distinct eligible tenant users. Their shares total `PERFORMER_SHARE_TOTAL_BPS`, currently 10000.

Validate the item, modifier group and selections through tenant-qualified `items`, `modifier_group_items`, `modifier_groups` and `modifiers` reads.

Individual kitchen transitions never propagate automatically to the restaurant line's `status`.

Preserve submitted instructions against the original line identity.

### Price acceptance

| Operation | Price rule |
|---|---|
| Add | Validate current catalogue, profile, authorized override and modifier selection. |
| Increase or reduce quantity | Use the stored accepted price. |
| Change note | Preserve accepted unit and modifier prices. |
| Change modifiers | Validate the new selection and price at edit time. Preserve unaffected prices. |
| Authorized price edit | Validate under the applicable profile. Store the confirmed price. Audit changes to a line with submission history. |
| Reopen, send or settle | Use stored accepted prices and instructions. |
| Withdraw submitted units | Snapshot the accepted modifier-inclusive price in force at withdrawal. |
| Reprint | Use completed sale snapshots. |

A preparation edit cannot overwrite an earlier ticket's instructions.

### Submitted-line price audit

Reuse `activity_logs` through `logActivityTx` in `src/lib/utils/activity-log.ts`.

A price change creates no withdrawn quantity.

| Existing field | Value |
|---|---|
| `activity_logs.tenant_id` | Tenant of the locked bill. |
| `activity_logs.user_id` | Authenticated user making the authorized change. |
| `activity_logs.action` | `update`. |
| `activity_logs.entity_type` | `restaurant_order_item`. |
| `activity_logs.entity_id` | Stable restaurant line UUID. |
| `activity_logs.metadata` | `restaurantOrderId`, `oldUnitPrice` and `newUnitPrice`. Store both prices as exact decimal text. |
| `activity_logs.created_at` | Explicit database confirmation time after locking and validating the change. |

Pass the timestamp through the transactional activity helper. Preserve existing caller behaviour when no explicit timestamp is supplied.

The activity and price update commit together. Audit failure aborts the change.

Replay creates no additional activity entry.

A subsequent withdrawal uses the changed price. Its stored value remains immutable through later price edits.

Individual price changes appear in the activity log. They do not create separate summary rows.

## Exact restaurant financial projection

Use this calculation after each confirmed financial mutation and under the settlement lock.

Under K1, store monetary columns at numeric scale 3. Calculate using the currency's supported minor unit.

| Currency | Minor-unit decimals |
|---|---:|
| KWD, BHD, OMR | 3 |
| SAR, AED, QAR | 2 |

Use `src/lib/money/currencies.ts`, exact decimal text and bigint minor units.

Reject unsupported monetary precision and invalid amounts. Preserve exact values before any generic schema coercion.

### Line and header calculation

Filter positive billable lines.

```text
lineAmount = mulMoney(acceptedUnitPrice, quantity, currency)
subtotal = sum(lineAmount)
headerDiscount = authorized existing fixed or percentage calculation
```

Validate `restaurant_orders.discount_type`, `restaurant_orders.discount_value`, `restaurant_orders.discount_reason` and `restaurant_orders.discount_amount`.

Use one shared `allocateDiscount(lineTotals, discount, currency)` function in `src/lib/money/money.ts`, exported from `@/lib/money`.

Build it on `allocate(discount, lineTotals, currency)`.

The function contains no restaurant, tax, exemption or payment logic.

Sort eligible lines by `restaurant_order_items.id` before calling it.

The largest remainder receives the next unallocated minor unit. Equal remainders follow input order.

```text
discountShares.length = lineTotals.length
sum(discountShares) = headerDiscount
0 <= discountShare(line) <= lineAmount(line)
discountedAmount(line) = lineAmount(line) - discountShare(line)
```

| Input | Required output |
|---|---|
| Zero discount | A scaled zero share for every line. |
| Discount equal to total | Each line receives its entire amount. |
| All-zero lines and zero discount | Zero shares in input order. |
| All-zero lines and positive discount | Reject. |
| Discount exceeding total | Reject. |
| Zero-valued line among positive lines | Zero share for that line. |

A KWD 0.001 discount over three equal KWD 1.000 lines assigns KWD 0.001 to the first stable line.

An AED 0.01 discount over three equal AED 1.00 lines assigns AED 0.01 to the first stable line.

Client array ordering cannot change accepted shares.

### Tax and payable amount

Pass discounted line amounts to the exact-text result path in `src/lib/utils/tax-template.ts` and `src/lib/utils/tax-recalculate.ts`.

Resolve item and applicable default tax templates inside tenant context. Validate template children, accounts and exemption references.

- Exempt customers produce zero applicable tax.
- Extract included taxes through `allocateInclusiveTaxes`.
- Calculate exclusive components using `percentOf`.
- Round half-up per discounted line.
- Preserve component identity, inclusion flags and exact amounts.
- Sum rounded components exactly.
- Calculate exclusive tax independently of presentation grouping.

Return exact decimal-text monetary results for line bases, component amounts, total tax, exclusive tax, aggregated breakdowns and document totals.

Preserve existing numeric caller interfaces.

```text
afterDiscount = subtotal - headerDiscount
payable = afterDiscount + exclusiveTax + acceptedTip - applicableLoyaltyValue
```

Preserve the existing nonnegative payable rule and payment policy. Keep delivery-fee treatment unchanged.

Persist server-derived `restaurant_orders.subtotal`, `restaurant_orders.discount_amount`, `restaurant_orders.tax_amount`, `restaurant_orders.tax_breakdown`, `restaurant_orders.tip_amount` and `restaurant_orders.total`.

A confirmed change to `restaurant_orders.customer_id` recalculates the applicable exemption.

### Settlement comparison

POS checkout matches submitted restaurant line IDs against locked positive lines.

Compare item identity, quantity, unit price, accepted modifiers, instructions, normalized performers, `restaurant_orders.customer_id`, applicable adjustments and monetary evidence.

Reject duplicate, missing or substituted lines, including substitutions that preserve the grand total.

Drawer completion uses the confirmed version and existing B9 tender fields. Reconstruct all billable contents from the locked order. Reject unexpected cart, price, tax or discount overrides. Validate any amount required by the B9 tender contract.

Reject a one-fils discrepancy.

Never persist submitted per-line discount or tax values.

## Kitchen batch

Existing table `kitchen_orders`.

Change `restaurantOrdersRelations.kitchenOrder` to plural `kitchenOrders: many(kitchenOrders)`.

| Column | Type | Rule |
|---|---|---|
| `id` | Existing uuid | Submission and realtime identity. |
| `tenant_id` | Existing uuid | Same tenant as the restaurant parent. |
| `restaurant_order_id` | Existing uuid | Several headers may belong to one order. |
| `batch_no` | New integer, nullable | Positive increasing sequence. Legacy headers remain null. |
| `status` | Existing `kitchen_order_status` | Confirmed aggregate preparation status. |
| `left_screen_at` | New timestamp, nullable | Departure after bump, completed preparation, cancellation or qualifying settlement. |
| `created_at` | Existing timestamp | Original submission time. |
| `updated_at` | Existing timestamp | Latest confirmed ticket, allocation, payment, withdrawal or departure change. |

Enforce uniqueness of `(tenant_id, restaurant_order_id, batch_no)` for numbered batches.

Allocate the next number under the restaurant parent lock.

Use the UUID as the durable submission identity.

Saving, correcting, closing without payment and sending an empty bill create no header.

Update `kitchen_orders.updated_at` whenever the kitchen projection changes. Use the current database timestamp at the write.

Index `(tenant_id, updated_at, id)` for reconciliation.

On mount, load every active ticket and obtain the server time for that read. Initialize the cursor to `(serverTime - 30 seconds, '')`.

For each incremental cycle, read tuples greater than `(cursor.updated_at - 30 seconds, '')` in ascending timestamp and ID order.

Use 100 rows per page. Continue within a cycle from the exact last row tuple. The successful cursor is the last row read and applied.

Retain the cursor on an empty cycle.

At ten pages or a missing server boundary, reload active tickets and reset the cursor. Perform a full active reload at least every 60 seconds.

Departed and retracted batch identities remain readable within authorized scope.

## Kitchen line

Existing table `kitchen_order_items`.

| Column | Type | Rule |
|---|---|---|
| `id` | Existing uuid | Stable allocation identity. |
| `tenant_id` | Existing uuid | Same tenant as both parents. |
| `kitchen_order_id` | Existing uuid | Original kitchen batch. |
| `restaurant_order_item_id` | Existing uuid | Original accepted restaurant instructions. |
| `submitted_quantity` | New integer, nullable | Positive immutable submitted quantity for new allocations. |
| `legacy_baseline_quantity` | New integer, nullable | Frozen operational quantity on a legacy allocation. |
| `status` | Existing `kitchen_order_status` | Confirmed preparation status. |

Each new allocation supplies `submitted_quantity` and leaves `legacy_baseline_quantity` null.

Legacy allocations retain null `submitted_quantity`. A frozen baseline must be nonnegative and cannot coexist with a verified submitted quantity.

Use a partial unique `(tenant_id, kitchen_order_id, restaurant_order_item_id)` index `WHERE submitted_quantity IS NOT NULL`, after validating structural associations. New allocations are unique per batch and line; legacy allocations (null `submitted_quantity`) may repeat, including within one header, and [Legacy baseline selection](#legacy-baseline-selection) resolves them.

Index `(tenant_id, restaurant_order_item_id)`.

Validate both parents and the restaurant ancestry in the locked transaction. Add tenant-qualified ownership references.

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

For an established legacy allocation, substitute the operational baseline for `submitted(k)`.

```text
0 <= retracted(k) <= submitted(k)
0 <= sent(r) <= quantity(r)
0 <= unsent(r)
```

Sent quantities include served, preparation-cancelled and bumped billable units. Preparation changes cannot make them outstanding again.

Progress sums remaining quantities by status. Exclude cancelled and withdrawn quantities. Served units count toward completed preparation.

### Quantity correction example

| Action | Billable | Sent | Unsent | Withdrawal |
|---|---:|---:|---:|---|
| Add two teas | 2 | 0 | 2 | None |
| Send batch 1 | 2 | 2 | 0 | None |
| Increase to five | 5 | 2 | 3 | None |
| Send batch 2 | 5 | 5 | 0 | None |
| Increase to six | 6 | 5 | 1 | None |
| Reduce to one | 1 | 1 | 0 | Three from batch 2 and one from batch 1 |

The reduction consumes the held unit first. The remaining unit retains its preparation status.

The two withdrawal allocations count as one correction of one restaurant line.

### Instruction replacement

Require:

```text
0 < affectedQuantity <= billable quantity
0 <= affectedSentQuantity <= affectedQuantity
affectedSentQuantity <= sent quantity
affectedQuantity - affectedSentQuantity <= unsent quantity
```

The client identifies submitted and held portions explicitly.

Always allocate submitted portions newest-first. Use descending numbered batch sequence, with older legacy allocations after numbered batches. Resolve any permitted historical ordering deterministically by creation time and ID.

Preparation status never changes this ordering. A newer served allocation is selected before an older preparing allocation.

The client cannot target a different batch.

Reduce the original line by `affectedQuantity`. Record withdrawals for exactly `affectedSentQuantity`.

Give the replacement a distinct ID, corrected instructions, inherited performer shares and held quantity equal to `affectedQuantity`.

A wholly held line edited in full may retain its ID. Partial held-only changes split without a withdrawal.

Build the mixed-line regression by adding two burgers, sending both and adding three more to the same accepted line.

| Line | Before | Change | After |
|---|---|---|---|
| Extra cheese | Two sent, three held | Replace one submitted portion | One sent, three held |
| No onion | Absent | One corrected portion | Zero sent, one held |
| Original allocation | Two units | Withdraw one | One unit retains its status |

At KWD 3.000 per original burger and KWD 2.750 for the replacement, the confirmed total becomes KWD 14.750.

## Sent-item retraction

New table `restaurant_order_item_voids`.

Each row represents a withdrawal from an original kitchen allocation. Several rows may belong to one correction.

| Column | Type | Rule |
|---|---|---|
| `id` | uuid, primary key | Audit and notice identity. |
| `tenant_id` | uuid, required | Tenant of the locked order. |
| `branch_id` | uuid, required | Branch of the locked order. |
| `correction_id` | uuid, required | One ID for the accepted correction or cancellation. |
| `restaurant_order_id` | uuid, required | Original order. |
| `restaurant_order_item_id` | uuid, required | Original line and instructions. |
| `kitchen_order_item_id` | uuid, required | Original allocation. Its parent identifies the batch. |
| `quantity` | integer, required | Positive submitted quantity withdrawn. |
| `unit_price` | numeric(14,3), required | Accepted modifier-inclusive price at withdrawal. |
| `value` | numeric(16,3), required | Exact value before header discount and tax. |
| `reason` | text, required | Validated listed reason. |
| `voided_by` | uuid, required | Actual tenant user. |
| `voided_at` | timestamptz, required | Confirmation time shared by all rows of the correction. |
| `pos_opening_entry_id` | uuid, nullable | Actor's applicable opening in the bill branch. FK uses `ON DELETE SET NULL` for this column only. |
| `acknowledged_by` | uuid, nullable | Authorized kitchen user. |
| `acknowledged_at` | timestamptz, nullable | Server acknowledgement time. |

Require positive quantity, nonnegative value and paired acknowledgement fields.

Enforce uniqueness on `(tenant_id, correction_id, kitchen_order_item_id)`.

Use tenant-qualified references to the order, line, allocation, users and opening.

Use `ON DELETE CASCADE` for owning restaurant and kitchen relationships.

Verify that the opening belongs to the actual actor and bill branch. A client cannot select it.

Add indexes for:

- `(tenant_id, kitchen_order_item_id)` for remaining quantities.
- `(tenant_id, branch_id, voided_at, voided_by)` for daily reporting.
- `(tenant_id, pos_opening_entry_id, voided_by)` for opening reporting.
- `(tenant_id, branch_id, voided_at)` where `acknowledged_at IS NULL` for outstanding notices.

Financial evidence is immutable. Acknowledgement sets its own fields once.

### Count and valuation

Group by `(tenant_id, correction_id, restaurant_order_item_id, voided_by)`.

```text
withdrawn quantity = sum of allocation quantities
count              = 1
value              = withdrawn quantity × accepted unit price at withdrawal
```

Use `mulMoney` and shared exact money helpers. Apply currency precision and half-up rounding per line.

A line spanning several batches retains one logical count. Allocation values must sum to the logical value.

A cancellation affecting several restaurant lines counts each affected line separately.

Exclude held removals.

If an authorized change increases a submitted burger from KWD 3.000 to KWD 3.250, a later withdrawal is KWD 3.250.

A second withdrawal of a KWD 0.250 tea by the same actor produces one aggregate row with count 2 and value KWD 3.500.

The price change itself remains in `activity_logs`. It contributes no independent summary row or count.

### Shift and daily membership

Resolve the scoped order branch before acquiring correction locks.

Call `findOpenShiftOfCashier(tx, tenantId, actorUserId, billBranchId)` before locking the order.

The helper selects the most recent matching opening by `opening_time`, then ID, descending. It locks the selected opening.

Recheck the branch under the restaurant order lock.

An opening in another branch cannot qualify. An absent applicable opening produces null.

Keep the opening reference unchanged during normal financial operations. Closing, cancelling a close and re-closing do not reassign withdrawals.

If the referenced opening is physically removed through an authorized lifecycle operation, the FK clears only `pos_opening_entry_id`. Preserve the withdrawal, tenant, actor, value and time.

The daily aggregate filters by tenant, authorized branches and `voided_at` using the existing inclusive server-local `dayStart` and `dayEnd` boundaries.

Use millisecond precision for confirmation time.

A withdrawal without an opening appears only in the daily report.

Cancelled and repeated closing entries cannot multiply withdrawal facts.

Withdrawal evidence creates no independent sale, tender, refund, cash movement, inventory deduction or voucher.

## Preparation transitions and visibility

| Current status | Allowed next status |
|---|---|
| `pending` | `preparing`, `cancelled` |
| `preparing` | `ready`, `cancelled` |
| `ready` | `served`, `cancelled` |
| `served` | None |
| `cancelled` | None |

Use one transition function for individual and bulk operations in PR 1.

Individual actions compare the displayed status and remaining quantity with the locked allocation. A discrepancy returns a conflict and fresh authorized state.

Refuse transitions on exhausted or departed work.

- All Ready advances pending through preparing to ready.
- Mark Served processes ready work only.
- A full withdrawal cancels remaining nonterminal preparation.
- A partial withdrawal preserves surviving status.
- A withdrawal of served units preserves served history.
- Preparation cancellation leaves the customer charge unchanged.
- Bump records `left_screen_at` without inventing service.

### Aggregate status

Evaluate remaining allocation quantities after withdrawals.

Exclude zero-remaining and preparation-cancelled quantities.

Apply this precedence to `kitchen_orders.status`.

| Order | Remaining eligible preparation | Aggregate status |
|---:|---|---|
| 1 | No eligible quantity | `cancelled` |
| 2 | All eligible quantities served | `served` |
| 3 | All eligible quantities ready or served, with at least one ready | `ready` |
| 4 | Every eligible quantity pending | `pending` |
| 5 | Other mixtures | `preparing` |

Served plus cancelled gives served when served quantity remains. Ready plus served gives ready. Pending plus served gives preparing.

A partial withdrawal retains the surviving allocation's status.

Progress uses eligible remaining quantities. An empty denominator has no active work.

A ticket has active preparation when it has no departure timestamp and at least one remaining pending, preparing or ready unit.

Set departure on the first confirmed action that ends active work. Preserve an earlier departure timestamp.

### Paid visibility

| Ticket | Result |
|---|---|
| Earlier dine-in batch | Leave at payment without changing preparation status. |
| Automatic dine-in settlement batch | Retain paid work until bump or full service, whichever occurs first. |
| Takeaway or delivery batch | Retain paid work until bump or full service, whichever occurs first. |
| Fully withdrawn, served or empty batch | Exclude from active work. |
| Outstanding withdrawal notice | Remain independently visible until acknowledged. |

Bump and service use the same locked departure guard.

A bump preserves preparation statuses. Full service preserves actual served statuses. Neither action releases a table.

### Legacy baseline selection

This section settles analyze finding A2 (PM, 2026-12-12). It gives one deterministic answer for every legacy shape.

**Why the line quantity is the baseline.** Before 5.0, each tap created one kitchen allocation per restaurant line at once, and later quantity edits changed only the restaurant line. The kitchen screen has always shown the restaurant line's current quantity (`src/app/api/kitchen-orders/route.ts` reads `orderItem.quantity`; the kitchen card renders it). So the line's current quantity is what the kitchen was last told to make. It is an operational baseline, never verified submission history.

**Legacy allocation.** A `kitchen_order_items` row whose `submitted_quantity` is null.

**Rules, applied per restaurant line `r` of an open or closed order, under the order lock, at the first operation that needs `sent(r)`:**

1. Find the legacy allocations of `r`. The migration has already validated their ancestry (step 8 of [Migration boundaries](#migration-boundaries)), so every one belongs to the same tenant and order.
2. **None:** `sent(r) = 0`. The whole line is unsent and goes out with the next send.
3. **One:** freeze `legacy_baseline_quantity = quantity(r)` on it, whatever its preparation status (cancelled and served still count as sent).
4. **More than one** (in different headers or in the same header): the carrier is the allocation whose header has the earliest `kitchen_orders.created_at`, then the lowest allocation `id`. Freeze `legacy_baseline_quantity = quantity(r)` on the carrier and `0` on every other one. The duplicates stay for history and never add quantity.
5. Freeze once. A frozen baseline never changes. Later reductions, increases and voids use the 5.0 formulas with `submitted(k) = legacy_baseline_quantity`.
6. Completed and cancelled legacy orders are never frozen by these rules. [Legacy visibility](#legacy-visibility) handles them.

**Worked examples** (quantities are `quantity(r)` at freeze time):

| Legacy shape | Frozen baselines | `sent(r)` | `unsent(r)` |
|---|---|---|---|
| Line qty 2, no allocation | none | 0 | 2 |
| Line qty 3, one allocation `pending` | carrier 3 | 3 | 0 |
| Line qty 1, one allocation `cancelled` | carrier 1 | 1 | 0 |
| Line qty 2 (edited from 4 before 5.0), one allocation | carrier 2 | 2 | 0 |
| Line qty 2, two allocations (headers created 18:00 and 18:05) | 18:00 carrier 2, 18:05 duplicate 0 | 2 | 0 |
| Line qty 2, two allocations with equal header time | lower allocation `id` carries 2, the other 0 | 2 | 0 |
| Line qty 2, two allocations in the same header | lower allocation `id` carries 2, the other 0 | 2 | 0 |

After freezing, a cashier reducing the line from 2 to 1 withdraws 1 from the carrier with an audited retraction, exactly as for a new allocation.

### Legacy visibility

An unnumbered legacy header contains allocations with null `submitted_quantity`.

For an open or closed legacy order, use the baseline from [Legacy baseline selection](#legacy-baseline-selection).

Freeze that baseline before a quantity mutation, payment or linked completion requires it.

Previously completed or cancelled legacy work has no station settlement evidence. Exclude it through the query without historical updates.

For an unnumbered ticket with a completed parent, require all of the following before retaining any work:

1. A verified eligible sale association.
2. A non-null `legacy_baseline_quantity` on every applicable legacy allocation in the ticket.
3. Remaining eligible preparation.
4. No departure timestamp.
5. A service type retained under Q1.

Post-migration settlement and linked completion freeze the applicable baselines under lock. Earlier completed work has null baselines because the migration leaves them untouched.

A legacy bill already paid but awaiting completion at migration uses its original sale. Freeze the applicable baselines and apply Q1 when recovering it.

This predicate does not require new sale snapshots on a historical sale.

A cancelled parent never has active preparation.

## Paid delivery progression

The canonical field is `restaurant_orders.delivery_status`.

| Current delivery status | Accepted progression |
|---|---|
| Null or `pending` | `dispatched` |
| `dispatched` | `in_transit` |
| `in_transit` | `delivered` or `failed` |
| `delivered` | None |
| `failed` | None |

The existing delivery page exposes no subsequent action after failure.

Permit the operational dispatch fields `restaurant_orders.driver_name`, `restaurant_orders.driver_phone` and `restaurant_orders.estimated_delivery_time`.

Set `restaurant_orders.actual_delivery_time` on confirmed delivery using the server.

Use a separate validated order PUT operation.

Require the confirmed order version. Advance `restaurant_orders.updated_at` once on accepted progression.

After payment, reject financial, item, customer, table, delivery-fee and cancellation changes.

An accepted progression preserves payment, totals, sale identity and kitchen visibility.

A concurrent linked completion either observes the new operational state under lock or receives a version conflict. Completion never overwrites accepted delivery data.

## Settlement and receipt snapshots

Existing `sales` and `sale_items` tables.

### Sale association

Use `sales.tenant_id` and `sales.restaurant_order_id` with `restaurant_orders.sale_id`.

Add a partial unique index on `(sales.tenant_id, sales.restaurant_order_id)` where `sales.restaurant_order_id IS NOT NULL`, `sales.status <> 'void'` and `sales.is_return = false`.

Validate legacy associations before installing the index. Preserve order locking and duplicate-sale checks.

The reverse reference from `sales.restaurant_order_id` must permit the tenant-deletion transaction to remove restaurant records before sales. Use a deferred foreign-key check.

### Service snapshots

| Table | Proposed column | Purpose |
|---|---|---|
| `sales` | `restaurant_order_no` varchar(50), nullable | Original accepted order number. |
| `sales` | `restaurant_order_type` existing order type enum, nullable | Accepted service type. |
| `sales` | `restaurant_table_name` varchar(50), nullable | Original table label. |
| `sales` | `restaurant_server_name` text, nullable | Original assigned server display name. |
| `sale_items` | `restaurant_order_item_id` uuid, nullable | Accepted restaurant line identity. |
| `sale_items` | `restaurant_modifiers` jsonb, nullable | Accepted IDs, names and exact modifier prices. |
| `sale_items` | `restaurant_notes` text, nullable | Accepted preparation notes. |

Write snapshots during sale creation in both settlement writers. Dedicated persistence tests belong to PR 1.

Validate the tenant-qualified restaurant line association.

A financial sale item belongs to its sale. Use a deferred tenant-qualified check for the restaurant-line association. Do not cascade restaurant deletion into financial records.

### Server-derived sale lines

| Existing field | Persistence rule |
|---|---|
| `sale_items.quantity` | Positive confirmed billable quantity. |
| `sale_items.unit_price` | Stored accepted modifier-inclusive price. |
| `sale_items.discount` | Server-derived applicable discount under existing sale-line semantics. |
| `sale_items.tax_amount` | Exact rounded tax on the discounted line. |
| `sale_items.tax_rate` | Effective rate from the resolved calculation. |
| `sale_items.tax_template_id` | Authorized resolved template where applicable. |
| `sale_items.tax_breakdown` | Server-derived component identities, inclusion flags and exact amounts. |
| `sale_items.total` | Exact accepted line total under existing accounting semantics. |

Preserve the existing financial meaning of sale line totals and header discounts.

Apply the header discount once. Its allocated share supplies the discounted tax basis.

Keep existing sale header discount, tax, payment, performer and accounting columns.

Use the payments-owned linked-tip recovery result. Do not reconstruct the accepted tip from a difference involving total tax and loyalty redemption.

Preserve original sale metadata on repeated completion.

Historical sales without snapshots retain financial records and omit missing service labels.

## Tenant and branch enforcement

Use `withTenant`, `withTenantTransaction` or existing `withAuthTenant*` equivalents for application operations.

Filter every tenant-owned read and write explicitly by tenant.

Validate supplied references against tenant, company, business and branch scope.

Give the new branch-stamped withdrawal table tenant RLS and the existing restrictive operational branch policy.

Register new handlers and tables in branch coverage.

Kitchen allocations inherit authorization through their restaurant parent.

A concealed and missing resource produce the same response.

Qualify tax, modifier, opening and nested reads. Preserve company-screen table discovery and assignment.

Keep `src/lib/billing/delete-tenant.ts` unchanged.

## Transaction and lock order

1. Authenticate the current tenant user and verify membership and action permission.
2. Resolve or reserve the station 1.10 command inside the applicable transaction.
3. Read the scoped branch when a withdrawal may occur.
4. Preserve the financial writer's hierarchy. Lock the applicable withdrawal actor's opening before the order.
5. Lock the scoped restaurant order. For a new claim, lock the target table before confirming the first line.
6. Lock applicable tables, restaurant lines, kitchen headers and allocations in stable order.
7. Validate version, ancestry, branch, ownership, state, quantities and financial inputs.
8. Capture confirmation timestamps after obtaining the necessary locks.
9. Write accepted order, kitchen, activity, withdrawal, sale and idempotency facts in the same transaction where applicable.
10. Abort the outer operation on failure.
11. Flush deferred effects after commit.

Linked-only completion cannot require another payment or collection opening.

## Migration boundaries

Use one migration in `drizzle/`, **next free number, assigned by the PM**.

The inspected baseline ends at `0157_payment_shift.sql`. Recheck the journal after B9 and intervening merges.

Use no embedded `BEGIN` or `COMMIT`. Add the corresponding journal entry with a strictly later `when`.

**Data change.** Limit backfill to provable ownership and linkage required by current operations.

1. Add nullable fields, withdrawal records, tenant policies and applicable keys.
2. Validate tenant ancestry, kitchen associations, sale links and table assignments.
3. Preserve null `submitted_quantity`, `legacy_baseline_quantity` and `batch_no` on historical rows.
4. Preserve existing kitchen identities and preparation statuses.
5. Treat a valid legacy association as an operational baseline. Freeze it lazily.
6. Fill a missing `current_order_id` only for an occupied table with one provable non-empty matching running order.
7. Exclude historical empty and terminal work through read predicates.
8. Fail safely on conflicting ownership, unsafe assigned empty orders, mismatched ancestry or contradictory financial links. Duplicate legacy allocations for one line do not fail the migration; [Legacy baseline selection](#legacy-baseline-selection) resolves them at first use. The migration counts, per tenant, the legacy allocations that rule 4 will set to 0 (every legacy allocation of a line beyond its carrier) and reports each non-zero count with `RAISE NOTICE` as tenant id and count only, with no names, items or other personal data. Ops reads these notices in the post-deploy check (PM, 2026-12-12).
9. Install validated ownership, lifecycle and financial constraints.

Never append additions to historical headers.

Historical cleanup, financial repairs and ambiguous orphan resolution require separate owner authorization.

### Foreign-key deletion actions

Use tenant-qualified references wherever the parent supplies the required tenant identity.

| Reference | Required action |
|---|---|
| Owned restaurant line → order | `ON DELETE CASCADE`. |
| Owned kitchen header → order | `ON DELETE CASCADE`. |
| Owned kitchen allocation → header and restaurant line | `ON DELETE CASCADE`. |
| Withdrawal → order, restaurant line and kitchen allocation | Tenant-qualified `ON DELETE CASCADE`. |
| Withdrawal → opening | `ON DELETE SET NULL` for `pos_opening_entry_id` only. Preserve `tenant_id` and withdrawal facts. |
| Table current order → restaurant order | Replace the existing reference with `ON DELETE SET NULL` for `current_order_id` only. |
| Sale → restaurant order | `NO ACTION DEFERRABLE INITIALLY DEFERRED`. Preserve financial ownership. |
| Sale item → restaurant line | Tenant-qualified deferred check. Preserve financial ownership and snapshot identity. |
| Performer → sale item | Preserve the existing ownership cascade. |

Validate the actual deployed constraint names and actions before replacing or extending them.

Avoid an older immediate reference that defeats the intended action.

Ordinary restaurant commands retain submitted history, price activity and withdrawal evidence. Restrict physical order deletion to eligible empty records without retained history or financial references.

Deferral preserves referential integrity at commit.

## Migration replay and tenant lifecycle

Extend `src/lib/db/test-support/replay-migrations.ts` with a test-only journal cutoff. Preserve default complete replay.

Create the predecessor schema. Seed both tenants. Apply the pending journal statements inside one outer transaction.

Verify rollback includes columns, linkage changes, constraints and indexes. Repeat successful backfill predicates and verify unchanged results.

Leave `cascadeDeleteTenant` and its protected transaction unchanged.

Use a dedicated company without `pos_opening_entries` or `pos_profiles` for the deletion test.

Include:

- An occupied table and its running order.
- A separate linked completed sale and sale items without an opening.
- Performer records and submitted price activity.
- Submitted kitchen work.
- Acknowledged and outstanding withdrawals with null opening references.
- Independent second-tenant records.

Verify existing billing locks and unsettled-payment safeguards.

Verify ownership cascades, table-pointer nulling, deferred financial integrity and removal of station-owned records.

Verify the second tenant's orders, reservations, financial records, kitchen history and reports remain unchanged.

Use a separate isolated FK fixture to verify that deleting a qualifying opening clears only the withdrawal's opening reference. Preserve its tenant, actor, value and daily membership.

Company deletion with POS shifts and profiles remains a separate platform dependency.
