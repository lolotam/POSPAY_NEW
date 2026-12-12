# Data model: Restaurant bill split

**Station**: 5.1  
**Database**: PostgreSQL 18 and Drizzle ORM  
**Authority**: Constitution 1.1.1.

All station 5.1 extensions are proposed. Verify actual merged station 5.0 and payments fields before implementation. Reuse equivalent merged fields.

## 1. Ownership

```text
restaurant_orders
  ├── restaurant_order_items
  ├── kitchen_orders
  │     └── kitchen_order_items
  └── restaurant_bill_parts
        ├── restaurant_bill_part_lines
        │     └── original restaurant_order_items
        └── one original sales row after settlement
              ├── sale_items
              ├── payments
              └── linked return sales
                    ├── return sale_items
                    └── refunds
```

The original order owns the current allocation and version.

Existing financial records own invoices, collections, receivables, returns, inventory and accounting.

Add two allocation tables. Reuse transactional activity history.

Every proposed field is required unless marked nullable. Monetary values must be finite, nonnegative and within column capacity unless an existing signed financial field requires a reversal.

## 2. Restaurant order

Extend `restaurant_orders`.

| Field | Type | Constraint |
|---|---|---|
| `restaurant_orders.split_mode` | nullable text | `item`, `equal` or `remaining`. Null means unsplit |
| `restaurant_orders.split_currency` | nullable varchar(3) | Accepted GCC currency. Required for a split |
| `restaurant_orders.split_automatic_batch_id` | nullable uuid | First-settlement automatic batch. Qualify by tenant and original order |
| `restaurant_orders.split_allocation_digest` | nullable char(64) | Confirmed allocation digest (lowercase SHA-256 hex). Set at every accepted confirmation, replacement, undo or Q4 operation. Null when unsplit |

Reuse existing order identity, branch, number, customer, server, status, financial amounts and instructions.

Reuse station 5.0's accepted discount type, value, amount and reason.

| Existing field | Station constraint |
|---|---|
| `restaurant_orders.order_type` | `dine_in` for split eligibility |
| `restaurant_orders.table_id` | Valid original table ownership until completion |
| `restaurant_orders.sale_id` | Null on every split order. Preserve ordinary unsplit association |
| `restaurant_orders.updated_at` | Exact station 5.0 version precision. Advance monotonically on accepted order mutations |

`split_mode` describes the current allocation operation. Use `remaining` only after a Q4 merge. Issued parts retain their own original modes.

Keep the accepted financial projection. Derive settlement from current parts and their original sales.

Zero-value and authorized on-account invoices count as settlements.

## 3. Bill parts

New table `restaurant_bill_parts`.

| Field | Type | Constraint |
|---|---|---|
| `restaurant_bill_parts.id` | uuid | Server-generated primary key |
| `restaurant_bill_parts.tenant_id` | uuid | Direct tenant ownership |
| `restaurant_bill_parts.branch_id` | uuid | Original branch |
| `restaurant_bill_parts.order_id` | uuid | Qualified original order |
| `restaurant_bill_parts.part_no` | integer | Positive, stable and unique within the order |
| `restaurant_bill_parts.mode` | text | `item`, `equal` or `remaining`. The last is permitted only for a merged residual |
| `restaurant_bill_parts.subtotal` | numeric(14,3) | Gross merchandise allocation |
| `restaurant_bill_parts.discount_amount` | numeric(14,3) | Accepted discount allocation |
| `restaurant_bill_parts.tax_amount` | numeric(14,3) | Included and exclusive tax |
| `restaurant_bill_parts.tax_breakdown` | jsonb | Exact component identities, rates, treatment, accounts and amounts |
| `restaurant_bill_parts.tip_amount` | numeric(14,3) | Original allocated tip |
| `restaurant_bill_parts.total` | numeric(14,3) | Original allocated payable before part-specific adjustments |
| `restaurant_bill_parts.pending_attempt_key` | nullable uuid | Active protected financial attempt |
| `restaurant_bill_parts.pending_attempt` | nullable jsonb | Immutable preparation and revisioned evidence |
| `restaurant_bill_parts.created_by` | uuid | Qualified authenticated tenant user |
| `restaurant_bill_parts.created_at` | timestamptz | Database creation time |

### Constraints

- Unique `(tenant_id, id)`.
- Unique `(tenant_id, branch_id, order_id, id)`.
- Unique `(tenant_id, order_id, part_no)`.
- Partial unique `(tenant_id, pending_attempt_key)` when present.
- Partial unique `(tenant_id, order_id)` while protection is active.
- Require both pending fields together.
- Enforce nonnegative components, supported modes and qualified ownership.
- Index `(tenant_id, branch_id, order_id)`.

A valid original sale establishes settlement. A return preserves that association.

### Protected intent

Store these immutable preparation facts.

- Operation, endpoint, financial key and canonical intent digest.
- Tenant, branch, operator, membership, order and derived or selected part.
- Original invoice and outstanding evidence for later collection.
- Original order version and protected order version.
- Currency, allocation digest, exact quantities and components.
- Customer, opening, register, warehouse and profile evidence.
- Ordered tenders, gift-card identities, on-account amount, store credit, loyalty, additional tip, change and advance disposition.
- Expected terminal leg identities, amounts, dates and currency.
- Server preparation time.

Start `attemptRevision` at 1. Append immutable evidence entries. Increment the revision for each accepted evidence or review change.

Record actual terminal results separately from preparation. Preserve the original operator, resolver, decision ID, evidence references, reason, timestamps and disposition.

A compensation record identifies every original approval, verified external reversal or refund, matching amount and currency, and any received and returned cash. Require zero retained physical value before release.

Store completed evidence and decision history through `activity_logs` before clearing the pending fields. Preserve the original attempt identity for replay.

Never store card numbers, security codes, tracks, provider credentials or unrestricted slip images.

A failed financial write preserves any earlier protection.

## 4. Bill part lines

New table `restaurant_bill_part_lines`.

| Field | Type | Constraint |
|---|---|---|
| `restaurant_bill_part_lines.id` | uuid | Primary key |
| `restaurant_bill_part_lines.tenant_id` | uuid | Direct tenant ownership |
| `restaurant_bill_part_lines.branch_id` | uuid | Original branch |
| `restaurant_bill_part_lines.order_id` | uuid | Original order |
| `restaurant_bill_part_lines.part_id` | uuid | Qualified owning part |
| `restaurant_bill_part_lines.restaurant_order_item_id` | uuid | Qualified original source |
| `restaurant_bill_part_lines.quantity_numerator` | numeric | Positive reduced integer. At most 128 digits |
| `restaurant_bill_part_lines.quantity_denominator` | numeric | Positive reduced integer. At most 128 digits |
| `restaurant_bill_part_lines.posting_quantity` | numeric(12,3) | Nonnegative finite posting quantity. Zero is valid |
| `restaurant_bill_part_lines.gross_amount` | numeric(14,3) | Original gross allocation |
| `restaurant_bill_part_lines.discount_amount` | numeric(14,3) | Between zero and allocated gross |
| `restaurant_bill_part_lines.tax_amount` | numeric(16,3) | Included and exclusive tax |
| `restaurant_bill_part_lines.tax_breakdown` | jsonb | Exact accepted component evidence |
| `restaurant_bill_part_lines.total` | numeric(14,3) | Discounted amount plus exclusive tax |
| `restaurant_bill_part_lines.allocated_cost` | nullable numeric(16,3) | Nonnegative frozen source cost share once established |

Use decimal integer strings at boundaries and `bigint` internally.

Reduce fractions using the greatest common divisor. Reject noncanonical, nonfinite, fractional or oversized rational integers. Apply the bound after redistribution and cumulative arithmetic.

### Constraints

- Unique `(tenant_id, id)`.
- Unique `(tenant_id, part_id, restaurant_order_item_id)`.
- Unique `(tenant_id, branch_id, order_id, part_id, id, restaurant_order_item_id)`.
- Qualified ownership reference to the matching part.
- Qualified source reference to the original order line.
- Positive exact quantity and nonnegative finite posting quantity.
- Require `0 <= discount_amount <= gross_amount`.
- Index `(tenant_id, order_id, restaurant_order_item_id)`.

Each part needs a positive rational allocation. A positive financial share can have zero posting ticks.

Enforce aggregate conservation under the original order lock.

## 5. Financial ancestry and snapshots

### Original sales

Extend `sales`.

| Field | Type | Constraint |
|---|---|---|
| `sales.restaurant_bill_part_id` | nullable uuid | Qualified original part association |
| `sales.restaurant_part_no` | nullable integer | Positive issue-time number |
| `sales.restaurant_part_count` | nullable integer | Positive issue-time count |
| `sales.restaurant_part_mode` | nullable text | Issue-time `item`, `equal` or `remaining` |
| `sales.restaurant_allocated_total` | nullable numeric(14,3) | Original allocated payable |
| `sales.restaurant_allocated_tip` | nullable numeric(14,3) | Original tip share |
| `sales.restaurant_added_tip` | nullable numeric(14,3) | Additional guest tip |
| `sales.restaurant_loyalty_reduction` | nullable numeric(14,3) | Accepted loyalty value |
| `sales.restaurant_receipt_evidence` | nullable jsonb | Required split facts without equivalent merged fields |

Require the issue-time snapshots together for original split invoices. Preserve ordinary historical nulls.

Save original order number, table, service type, server, currency, discount input and reason, checkout tender identities, receivable, loyalty program and rate evidence, and applicable terminal resolution references.

Preserve first-settlement physical reservation evidence under §10. Keep internal inventory evidence outside customer-facing receipt output.

| Existing field | Station constraint |
|---|---|
| `sales.restaurant_order_id` | Required original order on each original split invoice |
| `sales.is_return` | False for original invoices. True for linked return sales |
| `sales.return_against` | Required matching original invoice on split returns |
| `sales.branch_id` | Original order and original invoice branch |

Require a qualified relationship to `(tenant_id, branch_id, restaurant_order_id, restaurant_bill_part_id)`.

### Original sale uniqueness

Replace station 5.0's planned single-sale index with the following qualified uniqueness rules.

| Key | Predicate |
|---|---|
| `(tenant_id, restaurant_order_id)` | Original nonvoid restaurant sale with null part association |
| `(tenant_id, restaurant_bill_part_id)` | Non-null part association and `is_return = false` |

Prevent mixed whole-bill and part sales under the locked parent.

Reject direct voiding and repointing of issued split invoices. Preserve original associations through authorized returns.

### Sale items

Extend `sale_items`.

| Field | Type | Constraint |
|---|---|---|
| `sale_items.restaurant_bill_part_line_id` | nullable uuid | Original allocation line |
| `sale_items.restaurant_bill_part_id` | nullable uuid | Owning part |
| `sale_items.restaurant_order_id` | nullable uuid | Original order |
| `sale_items.restaurant_branch_id` | nullable uuid | Original branch |
| `sale_items.restaurant_return_quantity_numerator` | nullable numeric | Positive reduced return numerator, maximum 128 digits |
| `sale_items.restaurant_return_quantity_denominator` | nullable numeric | Positive reduced return denominator, maximum 128 digits |
| `sale_items.restaurant_allocated_cost` | nullable numeric(16,3) | Nonnegative original cost or reversal magnitude |

Require the split ancestry fields together. Preserve original modifiers and notes using merged station 5.0 fields.

| Existing or prerequisite field | Station constraint |
|---|---|
| `sale_items.sale_id` | Qualified owning original or return invoice |
| `sale_items.restaurant_order_item_id` | Exact accepted original order line |
| `sale_items.original_sale_item_id` | Required matching original invoice item on returns |
| `sale_items.quantity` | Finite posting quantity. Nonnegative on originals and nonpositive on returns. Zero is permitted |
| `sale_items.serial_number_ids` | Only actual issued or restored serials. Never duplicate across financial shares |

For originals, enforce both composite relationships.

```text
(tenant_id, restaurant_branch_id, sale_id,
 restaurant_order_id, restaurant_bill_part_id)
matches
sales(tenant_id, branch_id, id,
      restaurant_order_id, restaurant_bill_part_id)
```

```text
(tenant_id, restaurant_branch_id, restaurant_order_id,
 restaurant_bill_part_id, restaurant_bill_part_line_id,
 restaurant_order_item_id)
matches
restaurant_bill_part_lines(tenant_id, branch_id, order_id,
                           part_id, id, restaurant_order_item_id)
```

Use one original sale item per allocation line.

For returns, validate the return header against the selected original invoice. Require matching original item, source, part and allocation line.

Both rational return fields are required on split return lines and null on original lines.

Use composite references where possible. Use deferred constraint checks for conditional original-versus-return ancestry and relevant parent changes.

Index referencing keys. Reject repointing surviving financial history.

### Payment attribution and terminal identity

Extend `payments`.

| Field | Type | Constraint |
|---|---|---|
| `payments.split_collection_unassigned` | boolean default false | True only for an eligible later noncash split collection without an applicable opening |
| `payments.terminal_id` | nullable text | Verified standalone terminal identity |
| `payments.terminal_business_date` | nullable date | Verified terminal business date |

| Existing field | Station constraint |
|---|---|
| `payments.pos_opening_entry_id` | Applicable collecting opening. Null for explicitly unassigned noncash or preserved historical rows |
| `payments.reference` | Required verified terminal reference. Preserve meaningful leading zeros and existing storage capacity |
| `payments.method` | Eligible operation-specific method. Part of terminal assignment uniqueness |
| `payments.sale_id` | Qualified invoice association |
| `payments.branch_id` | Matching original financial branch |

Require terminal identity, business date and reference together for verified split terminal receipts.

Use partial uniqueness on `(tenant_id, branch_id, terminal_id, terminal_business_date, method, reference)` for verified assignments.

Require a null opening when explicitly unassigned. Cash cannot be unassigned.

Validate payment and refund ancestry against the matching invoice. Preserve historical null attribution without backfill.

## 6. Accepted financial projection

Calculate using integer minor units. Transport decimal strings. Persist scale 3 money.

| Currency | Decimals |
|---|---:|
| KWD, BHD, OMR | 3 |
| SAR, AED, QAR | 2 |

Use `toMinor`, `fromMinor` and `toDbAmount` with the correct capacity.

Reject unexpected precision, overflow and conflicting values.

For each accepted original source `l`:

```text
Q_l = exact original quantity
G_l = half-up original gross
D_l = accepted eligible discount
B_l = G_l - D_l
I_lk = accepted included tax component
E_lk = accepted exclusive tax component
N_l = B_l - sum(I_lk)
```

Require nonnegative discounted net.

For the original bill:

```text
G = sum(G_l)
D = sum(D_l)
I = sum(I_lk)
E = sum(E_lk)
T = original accepted tip
C = accepted charge payable contribution, otherwise zero
P = G - D + E + T + C
```

Included tax stays inside the discounted amount.

Preserve accepted charge net and tax components separately. Count its payable contribution once.

Use station 5.0's accepted line calculation and discount allocation. Never reapply a percentage or fixed adjustment to a part.

## 7. Proportional allocation

For amount `A`, eligible weights `w_i` and positive total weight `W`:

```text
floor_i = (A × w_i) div W
remainder_i = (A × w_i) mod W
unassigned = A - sum(floor_i)
```

Award remaining units by descending fractional remainder. Break ties by ascending part number and stable source identity.

Use exact common-denominator weights for fractions. Exclude ineligible recipients.

### Capacity

1. Verify sufficient eligible capacity.
2. Calculate exact quotas.
3. Assign and remove saturated recipients.
4. Recalculate over remaining eligible recipients.
5. Apply floors and largest remainders within capacity.
6. Verify capacities and exact conservation.

Discount capacity is allocated gross. Included-tax capacity is discounted value remaining after earlier included components.

Zero targets produce zero allocations. Positive original tax requires accepted eligible evidence. Section 11 permits an inherited residual fallback.

## 8. Item allocation

1. Order sources by stable identity and parts by ascending number.
2. Validate source precision, positive assignments and exact coverage.
3. Allocate gross by assigned quantity.
4. Allocate each accepted discount by assigned quantity within gross capacity.
5. Calculate discounted shares.
6. Allocate included tax by eligible discounted taxable shares within capacity.
7. Allocate exclusive tax by eligible discounted taxable shares.
8. Allocate the original tip by each part's discounted subtotal.
9. If all tip weights are zero, use eligible gross subtotals. If those are also zero, divide equally among non-empty parts.
10. Preserve accepted charge eligibility, weights and tax treatment.
11. Verify all part and original component totals.

Ordinary item assignments use integer quantities. Inherited fractions follow §11.

### Example

Amounts are KWD.

| Component | Part 1 | Part 2 | Original |
|---|---:|---:|---:|
| Gross | 6.000 | 4.000 | 10.000 |
| Header discount | 0.600 | 0.400 | 1.000 |
| Discounted | 5.400 | 3.600 | 9.000 |
| Exclusive tax | 0.270 | 0.180 | 0.450 |
| Original tip | 0.300 | 0.200 | 0.500 |
| Allocated payable | 5.970 | 3.980 | 9.950 |

Adding KWD 0.100 at part 2 settlement changes its invoice to KWD 4.080. The original allocation remains unchanged.

## 9. Equal allocation

Require integer `n >= 2` and at least `n` payable minor units.

Allocate exact quantity `Q_l / n` to each recipient.

Process nonnegative payable contributions in stable order.

1. Original lines by stable source identity.
2. Discounted net excluding included tax.
3. Included components in accepted order.
4. Exclusive components in accepted order.
5. Accepted charge net and tax contributions where applicable.
6. Original tip.

Start one cursor at the first recipient.

For each contribution `C`:

```text
base = C div n
r = C mod n
```

Give every recipient `base`. Give the next `r` recipients one extra unit each. Wrap around the ordered recipients. Advance the cursor by `r`.

Allocate discounts separately with ascending remainder assignment. Discounts never advance the payable cursor.

Reconstruct each line.

```text
B_li = N_li + sum(I_lik)
G_li = B_li + D_li
linePayable_li = B_li + sum(E_lik)
```

### Proof

Every contribution satisfies `C = n × base + r`. Its shares conserve the component.

The combined remainder units form one continuous sequence. Every full cycle awards one unit to every recipient. The final incomplete cycle awards units to the first recipients.

```text
P_i = P div n + 1    for the first P mod n recipients
P_i = P div n        for the remaining recipients
```

The largest and smallest amounts differ by at most one minor unit.

| Original | Parts | Result |
|---|---:|---|
| KWD 10.000 | 3 | 3.334, 3.333, 3.333 |
| AED 10.00 | 3 | 3.34, 3.33, 3.33 |
| KWD 0.003 | 3 | 0.001 each |
| KWD 0.002 | 3 | Refuse |

Payment and display order cannot change the result.

## 10. Quantity, inventory and cost

### Exact quantities

A reduced fraction `a/b` represents the exact allocated quantity.

```text
sum(q_li) = Q_l
```

Use exact addition and comparison in receipts, returns and financial quantity reports.

Never derive financial amounts from displayed rounded quantities.

### Inventory ticks

Classification uses only these authoritative item fields:

- `items.trackStock = false`: stock-free; no inventory movement.
- `items.trackStock = true` and `items.trackSerialNumbers = true`: indivisible; whole physical units, reserved at the first settlement of any share (see First-share reservation) and issued by the tick formula below.
- `items.trackStock = true` and `items.trackSerialNumbers = false` (weighable or not): regular; thousandth ticks. `warehouse_stock` quantities are numeric scale 3.
- Do not infer divisibility from `items.unit`.

Fixtures cover all three classes.

For original posting ticks `M` and cumulative ordered exact quantities `C_i`:

```text
postedThrough_i = floor(M × C_i / Q_l)
postingTicks_i = postedThrough_i - postedThrough_(i-1)
```

Start with zero ticks.

| Part | Exact share | Regular posting | Indivisible posting |
|---|---|---:|---:|
| 1 | 1/3 | 0.333 | 0 |
| 2 | 1/3 | 0.333 | 0 |
| 3 | 1/3 | 0.334 | 1 |

The final cumulative quantity equals the original quantity. The tick differences sum exactly to `M`.

### First-share reservation

Reserve indivisible stock when the first invoice containing any share of that source settles.

Do this after counter and usage acquisition. Lock the source, product, warehouse stock and applicable serial rows in stable order.

Verify the original tenant, branch, warehouse, product, available quantity and serial identities. Reject unavailable units before committing the invoice.

Use existing inventory state and immutable first-issue evidence.

| Field | Reservation constraint |
|---|---|
| `warehouse_stock.current_stock` | Decrease only for actual physical issuance. Never consume reserved units belonging to another source |
| `warehouse_stock.reserved_stock` | Include outstanding indivisible split reservations exactly once. Release only the verified owner's consumed reservation |
| `item_serial_numbers.status` | Change verified available serials to `reserved`, then `sold` on actual issuance |
| `sales.restaurant_receipt_evidence` | Save the originating source, warehouse, reserved count, serial identities and physical assignment on the first affected invoice where no equivalent field exists |
| `sale_items.serial_number_ids` | Record actual serial issuance or eligible restoration only |

For an indivisible source, establish the outstanding reservation from its original physical assignments less already issued physical units.

Use the immutable first-issue evidence and current unpaid posting assignments to identify ownership. Never infer ownership from an aggregate reserved count alone.

Count split reservations once alongside existing reservation sources. Extend authoritative availability checks for competing ordinary and split issuance. Preserve unrelated reservations.

If the first invoice owns the physical assignment, reserve and consume its units in the same transaction.

A later assigned invoice consumes its own reservation under lock. Decrease reserved and current stock by the issued quantity once. Use the original warehouse and serials.

A zero-tick invoice creates no stock movement. Its return cannot release a reservation still needed by unpaid physical shares.

Q4 transfers only unpaid physical assignments. Keep the original reservation, warehouse and serial identities. Recompute residual tick ownership without reserving again.

A failed settlement rolls back new reservations and movements. A retry reuses established ownership.

A completed bill has no unconsumed original split reservation. An eligible return restores only issued units through the existing return policy.

Never issue the same serial or physical gift card through multiple shares.

### Cost

At first settlement affecting a tracked source, establish original cost under inventory locks.

Round original cost half-up once at currency precision. Allocate cost by exact financial weights using stable largest remainders.

Persist all affected shares together. Reuse saved `allocated_cost` on later sales.

A free tracked invoice can carry positive cost. Apply applicable cost-only posting.

Reverse cumulative cost from saved evidence.

### Ownership

The sale writer owns tracked-product inventory and financial cost.

Original order completion owns recipe ingredients. Apply recipe consumption once against original positive quantities.

A return cannot execute recipe completion again.

## 11. Editing and Q4 redistribution

### Before settlement

Permit replacement and undo only without an original invoice or active protection.

Require the current version and a fresh digest for replacement.

Preserve retained part UUIDs and numbers. Retire removed unpaid identities. Assign server UUIDs to new parts.

Undo clears current allocation and split metadata. Preserve original financial and operational evidence.

Write complete before and after history through `logActivityTx`.

### After first settlement

Freeze original contents and every issued part.

1. Require `manageRestaurantOrders`, `createSales` and `manageSales`.
2. Lock the original order and current parts.
3. Refuse unresolved protection.
4. With multiple unpaid parts, merge all of them into one `remaining` part.
5. With exactly one unpaid part, permit direct item or equal redistribution.
6. Permit settlement of a merged balance without redistribution.
7. Preserve issued identities, invoices, quantities, cost and receipt evidence.
8. Preserve outstanding physical reservations.
9. Audit each accepted merge and redistribution independently.

### Residual inputs

Sum only unpaid source quantities, gross, accepted discounts, discounted net, included and exclusive tax components, posting ticks and saved costs.

Preserve unpaid original tip and accepted charge contributions.

Never derive residual allocations from invoice amounts, refunds, collections or current menu prices.

Allow ordinary integer moves and movement of an exact inherited remaining fraction. Reject unsupported arbitrary subdivision.

Equal redistribution uses §9 over residual contributions.

Item redistribution uses §8 over residual components with the following exception.

### Residual tax fallback

Use remaining eligible discounted taxable shares first.

If an inherited positive exclusive component has zero discounted weight, use exact remaining quantities of that same eligible source.

Preserve identity, rate, account and treatment.

If ordinary gross and discount division cannot accommodate inherited included tax, divide remaining discounted net and included contributions by exact source quantities. Divide discount separately and reconstruct gross.

Never move tax to an unrelated or exempt source.

### Counterexample

Twelve units worth one fils each have the following accepted amounts.

```text
Gross                 12 fils
Discount               2 fils
Discounted subtotal   10 fils
Exclusive tax          1 fils
Tip                    1 fils
Payable               12 fils
```

Divide equally into twelve. The continuous cursor assigns ten discounted contributions, one tax contribution and one tip contribution.

Settle parts 1–10.

Two remaining units have zero discounted basis, one tax fils and one tip fils.

Merge and redistribute by item. Allocate tax by exact remaining quantities. Apply the original-tip fallback.

Preserve two payable fils and both source units. Explicitly settle any non-empty zero-value replacement.

### Residual stock and cost

Repartition remaining posting ticks and saved cost only. Use residual exact quantity as the cumulative tick denominator.

Preserve outstanding physical reservations and earlier issued assignments. Never release or duplicate stock during Q4.

### Numbering

Retained identities keep their numbers.

Merge retires all unpaid UUIDs and creates one fresh UUID. Redistribution retires the replaced residual UUID and creates fresh UUIDs.

Use the smallest available positive numbers in ascending order. A retired unpaid number may be reused. A retired UUID may never be reused.

Issued UUIDs and numbers remain reserved permanently within the bill.

Save the issue-time number, count and mode. Display sparse numbers without changing historical receipt evidence.

### Conservation

For every component, exact quantity, posting tick or established cost `X`:

```text
X = sum(issued allocations of X)
  + sum(current unpaid allocations of X)
```

Q4 preserves the first term and repartitions the second.

## 12. Settlement, credit and loyalty

For part `i`:

```text
A_i = original allocated payable
T_i = allocated original tip
H_i = additional guest tip
B_i = A_i - T_i
L_i = accepted loyalty reduction
V_i = B_i - L_i + T_i + H_i
```

For every confirmed allocation:

```text
sum(all current A_i) = P
```

For partial settlement:

```text
sum(issued V_i) + sum(issued L_i) + sum(unpaid A_i)
    = P + sum(issued H_i)
```

For complete settlement:

```text
sum(V_i) + sum(L_i) = P + sum(H_i)
```

Store credit, money and accepted receivables cover the invoice. They do not change the original allocation.

The table balance is the sum of unpaid `A_i`.

### D1. Existing on-account rules

Use ordinary customer credit admission.

Require eligible named customers and existing authority. Preserve unlimited treatment without a configured limit and ordinary configured-limit behaviour.

Reuse merged concurrency protections. Do not introduce a second exposure calculation.

Record only the selected invoice's receivable. Subsequent payments and returns remain linked to it.

### D2. Loyalty

Revalidate the applicable program, tier, rates, minimum and protected point balance.

```text
p = requested whole points
c = conversion factor coefficient at scale 4
r = redeem rate coefficient at scale 2
s = 10 ^ currency minor-unit decimals
```

Require:

```text
p >= minRedemptionPoints
p <= available locked points
L_i = halfUp(p × c × r × s / 10^6)
0 <= L_i <= B_i
```

Apply the same calculation in preview and settlement. Reject excessive redemption before either tip.

For earning:

```text
v = eligible accepted V_i in minor units
f = collection factor coefficient at scale 4
e = earn rate coefficient at scale 2
earned = floor(v × f × e / (s × 10^6))
```

Preserve existing eligible earning basis, tier updates and invoice-linked movements.

## 13. Partial and final returns

Lock the selected invoice. Load original allocations, exact previous returns and nonvoid financial history.

Normalize ordinary signed return inputs and positive rational return inputs to a positive exact quantity.

For original quantity `q` and cumulative returned quantity `u`:

```text
0 <= u <= q
```

For each original nonnegative contribution `C`:

```text
entitlement(C,u) = halfUp(C × u / q)
increment(C) = entitlement(C,u_new) - entitlement(C,u_old)
```

Apply independently to discounted net, included tax, exclusive tax and accepted discount.

```text
returnedDiscounted = returnedNet + returnedIncludedTax
returnedGross = returnedDiscounted + returnedDiscount
returnedMerchandise = returnedDiscounted + returnedExclusiveTax
```

Every increment is nonnegative. Full return recovers each eligible component exactly.

### Counterexample

| Cumulative return | Net | Discount | Reconstructed gross | Payable |
|---|---:|---:|---:|---:|
| 1/3 | 0 | 0 | 0 | 0 |
| 2/3 | 1 | 1 | 2 | 1 |
| Full | 1 | 1 | 2 | 1 |

The original gross is two fils. Discount and net are one fils each. Zero monetary increments can consume exact quantity.

### Loyalty and tips

Let `B` be original pre-tip amount, `L` accepted reduction and `M` cumulative eligible returned merchandise before loyalty.

For `B > 0`:

```text
cumulativeLoyaltyReduction = halfUp(L × M / B)
cumulativeMerchandiseRefund = M - cumulativeLoyaltyReduction
```

Use zero reduction when `B = 0`.

Keep both tips outside intermediate merchandise refunds. Apply the existing final remaining-total policy when all eligible quantities are returned.

Preserve nonrefundable restrictions and existing redeemed-point entitlement.

### Earned-point reversal

Let `E` be actual earned points, `V` the eligible original invoice amount and `R` cumulative eligible monetary returns.

```text
targetReversed = floor(E × min(R,V) / V)
newReversal = targetReversed - previousReversals
```

Use zero when `V = 0`.

Read earlier nonvoid reversals. Reject inconsistent history. Preserve nonnegative customer point balance behaviour and record the required reversal in loyalty history.

### Stock and cost

```text
cumulativeRestoredTicks = floor(originalTicks × u / q)
cumulativeReversedCost = halfUp(originalCost × u / q)
```

Subtract previous restorations and reversals.

Restore only assigned issued units. A zero-tick financial return creates no stock movement and cannot release another share's reservation.

## 14. Lifecycle and transaction boundaries

| State | Action | Result |
|---|---|---|
| Unsplit unpaid | Confirm | Confirmed unpaid allocation |
| Split unpaid | Replace or undo | Revised allocation or restored original bill |
| Eligible financial operation | Protect | Immutable intent and revision 1 |
| Protected | Append evidence | Revision advances. Protected order version remains unchanged |
| Protected | Verified decline | Release after proving zero retained value |
| Protected | Verified compensation | Audit complete external compensation and release without a financial write |
| Protected | Verified success | Commit original financial operation once |
| Protected | Unknown or conflicting evidence | Retain protection |
| First settlement | Commit | Submit outstanding work and reserve applicable indivisible stock |
| Partly settled | Operational close | Closed with unchanged allocation |
| Partly settled | Q4 operation | Redistribute unpaid components only |
| Last invoice | Financial completion | Apply departure and retain table until completion |
| Paid awaiting completion | Recover | Consume recipes and complete once |
| Completed | Retry | Recover without additional effects |
| Issued invoice | Later collection | Update only invoice financial history |
| Issued invoice | Authorized return | Preserve original settlement |

### Shared financial lock hierarchy

Confirm actual merged ordering with the payments and restaurant leads.

1. Authenticate, validate shape and resolve membership.
2. Resolve idempotency and authorized replay.
3. For new financial work, lock the applicable opening. For reviewed late activity, lock original opening and closure.
4. Lock the restaurant parent when required. Lock the selected part and original invoice consistently before customer operations.
5. Lock applicable table, allocation and kitchen rows in stable order.
6. Preserve merged customer locking and credit admission.
7. Lock applicable gift cards in stable identity order.
8. Validate financial evidence.
9. Reserve `INV` or `RTN` transactionally through `nextCounterNumber`.
10. Perform applicable usage-triggering work, including automatic kitchen insertion.
11. Insert the sale and establish usage ownership before inventory locks.
12. Lock products, warehouse stock and applicable serial rows. Verify reservations, availability and saved costs.
13. Persist lines, balances, tenders, inventory, accounting, audit and original associations.
14. Apply departure and applicable completion.
15. Complete idempotency and commit.
16. Publish deferred effects after commit.

Never acquire a document counter after usage or inventory locks.

Counter-free operations preserve the applicable relative ordering.

Use `AbortWrite` or the corresponding transaction abort path. Roll back financial, kitchen, reservation and counter effects together.

Never hold a database transaction during physical terminal interaction.

### Version exceptions

Ordinary order mutations compare exact `expectedUpdatedAt`.

Evidence and resolution commands compare `expectedAttemptRevision` and validate the locked order against the stored protected version. They omit client order timestamps.

Later collections derive the part from the issued invoice. Compare the client's reviewed outstanding evidence against locked invoice history. Permit completed restaurant orders. A protected collection also validates its stored protected order version.

## 15. Audit and visibility

Use `logActivityTx` and supported transactional actions.

Record tenant, branch, user, confirmation time, order, affected parts, before and after allocations, operation digest, protection revision, manager evidence, opening, invoice, payment, return, posting, batch and completion references.

Retain retired identities and compensation decisions.

Audit failure aborts the associated mutation. Replay produces no duplicate success.

Publish authorized identities after commit. Never broadcast unrestricted customer or terminal evidence.

## 16. Migration and lifecycle

Create one PM-numbered `drizzle/NNNN_restaurant_bill_split.sql` and its journal entry.

- Use the next contiguous number and strictly later journal `when`.
- Never edit applied migrations.
- Include no transaction boundaries.
- Preserve existing unsplit orders, invoices and payments.
- Do not infer historical allocations or attribution.
- Verify actual merged indexes and existing ancestry.
- Install qualified relationships, deferred checks and indexes.
- Register applicable storage tracking.
- Update migration replay and schema tests.

### Deletion

| Relationship | Action |
|---|---|
| Allocation tables to tenants | Direct `ON DELETE CASCADE` |
| Part to order | Qualified ownership cascade |
| Part line to part and source | Qualified ownership cascade |
| Original sale to part | `NO ACTION DEFERRABLE INITIALLY DEFERRED` |
| Sale item to allocation line | Qualified deferred `NO ACTION` |
| Conditional financial ancestry | Deferred verification of surviving rows |
| Automatic batch | Qualified nullable relationship |

Never cascade ordinary order deletion into financial history.

Preserve `src/lib/billing/delete-tenant.ts`. Support its restaurant-before-sales deletion sequence.

### RLS and predicates

Enable and force RLS on both new tables.

Apply tenant predicates to `USING` and `WITH CHECK`.

```sql
tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
```

Apply the restrictive `app_user` branch predicate.

```sql
pospay_branch_scope_all()
OR branch_id = ANY (pospay_branch_scope_ids())
```

Grant only required operations.

Use explicit tenant predicates in every affected read, join, update and delete. Validate branch and financial ancestry before disclosing or changing evidence.

### Migration verification

Use migrated PGlite with two tenants and two branches each.

Verify policies, explicit qualification, invalid references, parent changes, uniqueness, rational bounds, historical attribution, populated upgrade, transactional rollback, unpaid deletion and issued-history protection.

Exercise unchanged `cascadeDeleteTenant` with the supported no-shift, no-profile fixture. Verify preservation of the other tenant's records.

Exercise opening-linked financial fixtures separately.
