# Data model: Restaurant bill split

**Station**: 5.1  
**Database**: PostgreSQL 18 and Drizzle ORM

The following schema changes are proposed for 5.1. Verify the final station 5.0 schema before creating the migration.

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

The original restaurant order owns the current allocation and version.

Existing financial records own invoices, payments, returns, customer balances, inventory and vouchers.

Use two new allocation tables. Reuse the existing transactional activity log for history.

## 2. Restaurant order

Extend `restaurant_orders`.

| Proposed column | Type | Purpose |
|---|---|---|
| `split_mode` | nullable text | `item`, `equal` or Q4 `remaining`. Null means unsplit. |
| `split_currency` | nullable varchar(3) | Frozen accepted currency. |
| `split_automatic_batch_id` | nullable uuid | Automatic batch created by first settlement. |

Reuse existing `tenant_id`, `branch_id`, `id`, `order_no`, `order_type`, `table_id`, `customer_id`, `server_id`, `status`, `sale_id`, `subtotal`, `tax_amount`, `tax_breakdown`, `tip_amount`, `total` and `updated_at`.

Reuse station 5.0's planned header discount fields.

Rules:

- A split belongs to one dine-in order.
- Keep the original financial projection and source instructions unchanged.
- `sale_id` remains the unsplit association. It stays null on a split order.
- Derive financial state from verified original part sales.
- A zero-value or authorized on-account invoice counts as settlement.
- Retain table ownership through financial completion until successful operational completion.
- Require a supported `split_currency` when `split_mode` is present.
- Qualify the automatic batch by tenant and order.
- Advance `updated_at` monotonically at station 5.0's exposed precision on every accepted state change.

## 3. Bill parts

New table `restaurant_bill_parts`.

| Column | Type | Rule |
|---|---|---|
| `id` | uuid | Server-generated primary key. |
| `tenant_id` | uuid | Required direct tenant ownership. |
| `branch_id` | uuid | Required parent branch. |
| `order_id` | uuid | Required original order. |
| `part_no` | integer | Positive current part number. |
| `mode` | text | Actual allocation method. |
| `subtotal` | numeric(14,3) | Allocated gross merchandise amount. |
| `discount_amount` | numeric(14,3) | Allocated accepted discount. |
| `tax_amount` | numeric(14,3) | Included and exclusive components. |
| `tax_breakdown` | jsonb | Component identity, rate, treatment, account and exact decimal amounts. |
| `tip_amount` | numeric(14,3) | Share of the original bill tip. |
| `total` | numeric(14,3) | Original allocated payable before part-specific changes. |
| `pending_attempt_key` | nullable uuid | Active protected financial intent. |
| `pending_attempt` | nullable jsonb | Immutable preparation and appended terminal evidence. |
| `created_by` | uuid | Authenticated tenant user. |
| `created_at` | timestamptz | Database time. |

### Constraints

- Unique `(tenant_id, id)`.
- Unique `(tenant_id, branch_id, order_id, id)`.
- Unique `(tenant_id, order_id, part_no)`.
- Unique active `(tenant_id, pending_attempt_key)` where present.
- At most one active protected collection per order through a partial unique index on `(tenant_id, order_id)` where `pending_attempt_key IS NOT NULL`.
- Require matching presence of both pending fields.
- Require nonnegative monetary values and supported mode.
- Qualify the parent order and branch through a composite foreign key.
- Qualify `created_by` through the tenant user relationship.
- Index `(tenant_id, branch_id, order_id)`.

Settlement is derived from the existing original sale association. A refund cannot remove that association.

### Protected intent

Persist the complete validated preparation for the current attempt:

- Operation, target endpoint, settlement key and immutable intent digest.
- Tenant, branch, user, membership, order, part and applicable original invoice.
- Original order version and protected version.
- Currency, allocation digest, exact quantities and component evidence.
- Customer, opening, register, warehouse and applicable profile facts.
- Ordered money tenders, on-account amount, gift-card references, store credit, loyalty, additional tip and change or advance disposition.
- Expected amount and identity of each terminal leg.
- Terminal ID, method, business date and server preparation time.

Store later terminal results separately within the protected evidence. Preserve the immutable preparation.

Record each transition in `activity_logs`. Retain final approved or declined evidence and resolution identity after the active fields clear.

Never store PANs, card security codes, tracks, provider secrets or unrestricted slip images.

A failed settlement preserves the existing protection if external money might have been accepted.

## 4. Bill part lines

New table `restaurant_bill_part_lines`.

| Column | Type | Rule |
|---|---|---|
| `id` | uuid | Primary key. |
| `tenant_id` | uuid | Direct tenant ownership. |
| `branch_id` | uuid | Parent branch. |
| `order_id` | uuid | Original restaurant order. |
| `part_id` | uuid | Current part. |
| `restaurant_order_item_id` | uuid | Original accepted source line. |
| `quantity_numerator` | numeric | Positive integer numerator. |
| `quantity_denominator` | numeric | Positive integer denominator. |
| `posting_quantity` | numeric(12,3) | Finite inventory and sale quantity. |
| `gross_amount` | numeric(14,3) | Allocated original gross. |
| `discount_amount` | numeric(14,3) | Allocated accepted discount. |
| `tax_amount` | numeric(16,3) | Included and exclusive tax. |
| `tax_breakdown` | jsonb | Exact accepted component evidence. |
| `total` | numeric(14,3) | Discounted amount plus exclusive tax. |
| `allocated_cost` | nullable numeric(16,3) | Frozen source cost share once established. |

Use decimal integer strings at the application boundary and `bigint` internally.

Require positive integral numerator and denominator. Normalize using the greatest common divisor. Reject noncanonical, nonfinite and excessively large inputs.

Limit each persisted rational integer to 128 decimal digits. Check the resulting bound before accepting repeated redistribution. This is a technical storage and computation limit.

### Constraints

- Unique `(tenant_id, id)`.
- Unique `(tenant_id, part_id, restaurant_order_item_id)`.
- Unique `(tenant_id, branch_id, order_id, part_id, id, restaurant_order_item_id)`.
- Composite ownership reference to the matching part.
- Composite source reference to `(tenant_id, order_id, restaurant_order_item_id)` on the original restaurant line.
- Positive exact quantity and nonnegative posting quantity.
- `0 <= discount_amount <= gross_amount`.
- Nonnegative financial components and cost.
- Index `(tenant_id, order_id, restaurant_order_item_id)`.

Every current part requires a positive rational allocation. An equal share with zero finite stock ticks is still a valid financial line.

Enforce cross-row quantity and financial sums under the restaurant parent lock.

## 5. Financial ancestry and snapshots

### Original sales

Extend `sales`.

| Proposed column | Type | Purpose |
|---|---|---|
| `restaurant_bill_part_id` | nullable uuid | Original invoice's part. |
| `restaurant_part_no` | nullable integer | Issue-time number. |
| `restaurant_part_count` | nullable integer | Issue-time part count. |
| `restaurant_part_mode` | nullable text | Issue-time allocation method. |
| `restaurant_allocated_total` | nullable numeric(14,3) | Original part obligation. |
| `restaurant_allocated_tip` | nullable numeric(14,3) | Original shared tip. |
| `restaurant_added_tip` | nullable numeric(14,3) | Guest-added tip. |
| `restaurant_loyalty_reduction` | nullable numeric(14,3) | Accepted loyalty value. |
| `restaurant_receipt_evidence` | nullable jsonb | Missing original receipt and financial facts. |

Reuse equivalent merged fields where available.

Keep `restaurant_order_id` on every original part invoice. Use station 5.0's saved order, table, server and source instructions.

Preserve accepted currency, discount selection, original checkout tender identities, credit obligation, applicable loyalty program and rate evidence, and terminal resolution references.

Require matching `(tenant_id, branch_id, restaurant_order_id, restaurant_bill_part_id)` against the part.

Replace station 5.0's single-sale restriction with:

| Unique key | Predicate |
|---|---|
| `(tenant_id, restaurant_order_id)` | Restaurant order present, no part, original nonvoid sale. |
| `(tenant_id, restaurant_bill_part_id)` | Part present and `is_return = false`. |

Retain the original part invoice permanently. Reject direct voiding of an issued split invoice.

Every settlement path checks under the parent lock that unsplit and split original sales cannot coexist.

### Sale items

Extend `sale_items`.

| Proposed column | Type | Purpose |
|---|---|---|
| `restaurant_bill_part_line_id` | nullable uuid | Original allocation line. |
| `restaurant_bill_part_id` | nullable uuid | Owning financial part. |
| `restaurant_order_id` | nullable uuid | Original bill. |
| `restaurant_branch_id` | nullable uuid | Original operation branch. |
| `restaurant_return_quantity_numerator` | nullable numeric | Positive exact returned quantity numerator. |
| `restaurant_return_quantity_denominator` | nullable numeric | Positive exact returned quantity denominator. |
| `restaurant_allocated_cost` | nullable numeric(16,3) | Original cost or positive magnitude of reversed cost. |

Reuse station 5.0's `restaurant_order_item_id`, `restaurant_modifiers` and `restaurant_notes`.

Require the ancestry columns together on split lines.

Create compatible composite unique keys on the referenced tables.

For original invoice lines, enforce both relationships:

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

Use one original sale item per allocation line. Preserve `original_sale_item_id` on every split return line.

For a split return:

- The return sale's `return_against` names the original invoice.
- Its branch matches the original invoice branch.
- Its original sale item belongs to that exact invoice.
- The returned source, part and allocation line match that original item.
- Both rational return fields are required, positive integral values and reduced.
- The original invoice line has null return quantity fields.
- The signed `sale_items.quantity` represents the finite posting reversal. It may be zero.

Use composite foreign keys where the existing columns directly support them. Use a deferred constraint trigger for the conditional original-versus-return ancestry checks that require joining the return header to its original sale item.

Check relevant parent changes as well as child inserts and updates. Reject repointing an issued financial relationship.

Index all new referencing keys used for settlement, returns and lifecycle checks.

A same-tenant foreign branch must fail. A different invoice in the same branch must also fail.

### Payment attribution and terminal identity

Extend `payments` with:

| Proposed column | Type | Purpose |
|---|---|---|
| `split_collection_unassigned` | boolean, default false | An eligible later split-invoice collection had no applicable opening. |
| `terminal_id` | nullable text | Verified standalone terminal identity. |
| `terminal_business_date` | nullable date | Terminal business date. |

Reuse existing `reference`, `method`, `pos_opening_entry_id`, `sale_id`, `tenant_id`, `branch_id`, `amount`, `applied_amount` and `received_by`.

Require a null opening for an explicitly unassigned collection. Permit that marker only for eligible noncash later collections on split invoices.

Require the terminal identity, business date and reference together on new verified split terminal payments. Keep meaningful leading zeros.

Prevent duplicate final terminal assignment using a partial unique key on `(tenant_id, branch_id, terminal_id, terminal_business_date, method, reference)` for those records.

Validate the payments and refunds against the matching invoice branch. Enforce original and return sale ancestry with compatible composite checks for split financial records.

Preserve historical null opening behaviour. Do not backfill existing payment rows.

## 6. Accepted financial projection

Use `@/lib/money`. Calculate in integer minor units. Transport decimal strings. Persist money at scale 3.

| Currency | Minor-unit decimals |
|---|---|
| KWD, BHD, OMR | 3 |
| SAR, AED, QAR | 2 |

Use `toMinor`, `fromMinor` and `toDbAmount` with the appropriate capacity.

Reject invalid precision, overflow and conflicting amounts.

For each accepted original line `l`:

```text
Q_l = original exact quantity
G_l = half-up rounded original gross
D_l = accepted eligible discount
B_l = G_l - D_l
I_lk = each accepted included tax component
E_lk = each accepted exclusive tax component
N_l = B_l - sum(I_lk)
```

For the original bill:

```text
G = sum(G_l)
D = sum(D_l)
I = sum(I_lk)
E = sum(E_lk)
T = original accepted tip
P = G - D + E + T
```

Included tax remains inside the discounted amount.

Use station 5.0's accepted line calculation, stable source identity, `allocateDiscount` and exact-tax results. Never reapply a percentage or fixed header adjustment to an invoice.

When station 5.2 supplies accepted charges, preserve their net, included and exclusive components as additional nonnegative contributions. Add each charge once.

## 7. Proportional allocation

For an integer amount `A`, eligible weights `w_i` and positive total `W`:

```text
floor_i = (A × w_i) div W
remainder_i = (A × w_i) mod W
unassigned = A - sum(floor_i)
```

Assign remaining minor units by descending fractional remainder. Resolve ties by ascending part number and stable source-line identity.

Use exact common-denominator weights for fractions. Exclude ineligible recipients.

Use the existing `allocate` helper where its behaviour satisfies the calculation.

### Capacity

For a discount or included tax:

1. Check that eligible capacity covers the target.
2. Compute exact weighted quotas.
3. Allocate and remove saturated recipients.
4. Recalculate the remaining quotas over eligible unsaturated recipients.
5. Apply floors and largest remainders without exceeding capacity.
6. Assert the exact target sum.

Discount capacity is allocated gross. Included-tax capacity is the remaining discounted amount after previously allocated included components.

A zero target produces zero allocations.

A positive original component requires the applicable accepted financial basis. The residual exception in section 11 applies only to previously confirmed unpaid components.

## 8. Item allocation

1. Sort original lines by stable ID and parts by ascending number.
2. Validate every assigned positive quantity and its source.
3. Require exact coverage of every positive billable source line.
4. Allocate each original gross by assigned quantities.
5. Allocate each accepted discount by the same quantities, capped by gross.
6. Calculate discounted shares.
7. Allocate included tax by eligible discounted taxable shares, capped by available discounted amounts.
8. Allocate exclusive tax by the applicable discounted taxable shares.
9. Allocate the original tip by discounted subtotals.
10. If all tip weights are zero, use eligible gross subtotals. If those are zero, divide equally among non-empty parts.
11. Preserve applicable accepted service-charge weights and tax treatment.
12. Sum each part's component amounts.

Ordinary restaurant quantities are integers. Inherited fractional shares under Q4 follow section 11.

### Example

| Component | Part 1 | Part 2 | Original |
|---|---:|---:|---:|
| Gross | 6.000 | 4.000 | 10.000 |
| Header discount | 0.600 | 0.400 | 1.000 |
| Discounted | 5.400 | 3.600 | 9.000 |
| Exclusive tax | 0.270 | 0.180 | 0.450 |
| Original tip | 0.300 | 0.200 | 0.500 |
| Payable | 5.970 | 3.980 | 9.950 |

All amounts are KWD.

Every allocation preserves the source total. Each capped discount remains within its gross. Included tax remains within the discounted share. Each payable amount is nonnegative.

## 9. Equal allocation

Require `n >= 2` and at least `n` positive payable minor units.

For each source, assign exact quantity `Q_l / n` to every part.

Process payable contributions in stable order:

1. Source lines by stable ID.
2. Discounted net amount excluding included tax.
3. Included components in accepted stable order.
4. Exclusive components in accepted stable order.
5. Applicable accepted charge components.
6. Original tip.

Start one cursor at the first numbered part.

For each nonnegative contribution `C`:

```text
base = C div n
r = C mod n
```

Give every part `base`.

Give one additional unit to the next `r` parts starting at the cursor. Wrap around the ordered parts. Advance the cursor by `r`.

Do not restart the cursor between payable components.

Allocate each accepted discount separately across equal shares. Assign its remainder in ascending part order.

Reconstruct:

```text
B_li = N_li + sum(I_lik)
G_li = B_li + D_li
linePayable_li = B_li + sum(E_lik)
```

### Proof

Every contribution preserves its total because `C = n × base + r`.

The cursor distributes all leftover payable units in one continuous sequence.

Every full cycle gives one unit to every part. The final incomplete cycle gives one unit to the first parts.

Therefore:

```text
P_i = P div n + 1    for the first P mod n parts
P_i = P div n        for the remaining parts
```

Every financial component is conserved independently. Reconstructing gross preserves the original subtotal and discounts without counting included tax twice.

| Original | Parts | Result |
|---|---:|---|
| KWD 10.000 | 3 | 3.334, 3.333, 3.333 |
| AED 10.00 | 3 | 3.34, 3.33, 3.33 |
| Three one-unit contributions | 3 | 1, 1, 1 minor units |
| KWD 0.002 | 3 | Refuse |

Payment order cannot change the result.

## 10. Quantity, inventory and cost

### Exact quantities

A fraction `a/b` represents an actual allocated source quantity.

For item allocations, use the accepted integer quantity over one. For equal allocations and inherited fractions, reduce the exact result.

Require:

```text
sum(q_li) = Q_l
```

No financial calculation uses a rounded display quantity.

Use exact rational addition and comparison for receipt, return and financial quantity reporting. Preserve a positive financial line when its posting quantity is zero.

### Inventory ticks

Use the existing inventory storage capability:

- Regular tracked stock uses thousandth ticks.
- Serial-tracked goods use whole-unit ticks.
- Per-unit issuance, including eligible gift-card products, requires a whole physical assignment.
- Stock-free lines create no stock movements.

Never infer stock precision from `items.unit`.

For a source with `M` finite ticks and cumulative ordered exact quantities `C_i`:

```text
postedThrough_i = floor(M × C_i / Q_l)
postingTicks_i = postedThrough_i - postedThrough_(i-1)
```

Start with zero ticks.

For one ordinary tracked dish shared three ways:

| Part | Exact quantity | Posting quantity |
|---|---|---:|
| 1 | 1/3 | 0.333 |
| 2 | 1/3 | 0.333 |
| 3 | 1/3 | 0.334 |

For an indivisible physical unit, the corresponding tick assignment is zero, zero and one.

Assign actual serials uniquely in stable source order. Validate availability and ownership. Never issue the same serial or physical gift card through multiple shares.

A zero-tick sale line retains its financial facts. Skip its zero inventory movement.

The final cumulative quantity equals `Q_l`. The telescoping sum of posting ticks equals `M`.

### Cost

At the first settlement affecting a tracked source, acquire the applicable item and inventory locks after the counter and usage locks.

Derive the source cost once from the applicable exact stored cost and original quantity. Round half-up once at currency precision.

For source cost `K_l`, allocate `K_l` over exact source shares by largest remainder in stable part order. Persist all shares together.

Use the saved `allocated_cost` on every invoice. Preserve it when the current item cost changes or parts settle in reverse order.

A zero-price invoice can carry positive cost. A positive cost remains postable even when revenue and monetary tenders are zero.

Use cumulative cost reversal from the original saved invoice line on returns.

### Ownership

The existing sale writer owns tracked-product inventory and financial cost.

The original restaurant completion owns recipe ingredients. Consume the original positive billable recipe quantities once.

An issued invoice's financial refund cannot rerun recipe completion.

## 11. Editing and Q4 redistribution

### Before settlement

Permit full replacement or undo when no invoice or unresolved attempt exists.

Require the original version, a fresh preview digest and complete allocation coverage for replacement.

Preserve identifiers of retained parts. Assign new UUIDs to new parts.

Write the previous and new allocation through `logActivityTx`.

Undo removes the current allocation and clears split metadata. Preserve original lines, customer, assigned server, accepted amounts, table and kitchen history.

### After the first settlement

Freeze issued parts, their invoice associations and the original order contents.

Under Q4 working default A:

1. Require `manageSales` and ordinary split authority.
2. Lock the original order and current parts.
3. Reject unresolved collection protection.
4. If multiple unpaid parts remain, merge all of them into one exact remaining balance.
5. If one unpaid part remains, permit direct redistribution without a merge.
6. Allow eligible item or equal division of the remaining vector.
7. Preserve every paid part, issued invoice and historical receipt.
8. Record old and new quantities, components, stock ticks and costs.

The merge result uses Q4 `remaining` mode. It can be settled as one part.

### Residual inputs

For each original source, sum only unpaid:

- Exact source quantities.
- Gross and discounts.
- Discounted net amounts.
- Included and exclusive tax components by identity.
- Finite inventory ticks.
- Frozen cost allocations.

Preserve the remaining original tip and applicable charge components.

Never derive residual amounts from payments, invoice totals, returns or a newly calculated original bill.

For item reassignment, preserve original integer moves where possible. A remaining inherited fraction can move as its exact residual share. Permit no arbitrary increase in source quantity.

For equal redistribution, run the continuous cursor over the remaining nonnegative components.

### Residual tax fallback

For item redistribution, first use the remaining eligible discounted taxable weights of the original source.

If an inherited positive exclusive tax component has zero discounted weights, use the exact remaining quantities of that same eligible source.

Preserve the original component identity, rate and account. Use ascending replacement part numbers for ties.

For included tax, first preserve the residual discounted net and included components. If ordinary gross and discount apportionment leaves insufficient eligible included capacity, allocate the residual net and included contributions by exact source quantities and reconstruct discounted and gross amounts.

Never allocate a residual tax to another line or an exempt recipient.

### Required counterexample

An original line contains twelve units worth one fils each.

```text
Gross                 12 fils
Discount               2 fils
Discounted subtotal   10 fils
Exclusive tax          1 fils
Tip                    1 fils
Payable               12 fils
```

Equal division into twelve produces ten discounted one-fils contributions, one tax contribution and one tip contribution.

Settle parts 1–10.

The remaining two source units carry zero discounted basis, one exclusive tax fils and one tip fils.

Merge and redistribute them by item.

Allocate the tax by the two remaining source quantities. Allocate the tip using its existing fallback. Preserve exactly two payable fils, the original tax identity and both source units.

A zero-value non-empty replacement part remains eligible for explicit settlement.

Repeat equal-to-item redistribution without changing any paid evidence.

### Residual stock and cost

Repartition only the remaining finite posting ticks and saved costs.

Use the residual exact quantity as the denominator for the cumulative tick formula. Allocate remaining cost by residual weights.

Never change the original invoice's existing stock or cost assignment.

### Numbering

Preserve paid part IDs and numbers permanently.

Assign replacement numbers from available positive positions in ascending order.

Save the visible number and count on each issued invoice. If numbering becomes sparse, show the stable part number and current part count separately. Never renumber an issued guest.

### Conservation

For any original component, quantity, posting tick or cost `X`:

```text
X = sum(settled allocations of X)
  + sum(current unpaid allocations of X)
```

Redistribution preserves the first term and repartitions the second. The equality holds after repeated redistribution.

## 12. Settlement, credit and loyalty

For part `i`:

```text
A_i = accepted original payable allocation
T_i = allocated original tip
H_i = additional part tip
B_i = A_i - T_i
L_i = accepted loyalty reduction
V_i = B_i - L_i + T_i + H_i
```

`B_i` is the eligible pre-tip invoice amount under the current policy.

For a fully settled bill:

```text
sum(A_i) = P
sum(V_i) + sum(L_i) = P + sum(H_i)
```

For partial settlement:

```text
sum(issued V_i) + sum(issued L_i) + sum(unpaid A_i)
    = P + sum(issued H_i)
```

Store credit, monetary tenders and authorized receivables cover the obligation. They do not alter the original allocated amount.

Outstanding restaurant balance equals the sum of unpaid `A_i`. Earlier returns and later invoice collections do not change that balance.

### D1. Credit exposure

Require an eligible customer and positive configured `credit_limit` for any new split receivable.

Take the customer row `FOR UPDATE` before reading exposure or increasing debt. This includes pure on-account sales without loyalty or store-credit use.

Calculate under the lock:

```text
L = positive configured credit limit
O = sum of positive outstanding nonvoid original customer sales
R = active offline credit reservations when available
X = new accepted receivable
headroom = max(0, L - O - R)
```

Require `X <= headroom`.

Use tenant-qualified non-return sales, `readSalePaymentAllocationsBatch` and `saleOutstanding`.

Read tenant-wide exposure with a bounded `withScopeElevated` operation and `COMPANY_SCOPE`. Filter by tenant and customer before loading allocation evidence. Restore caller scope before writing.

Do not reveal other branches' invoice details.

Do not use `customers.balance` as a debt limit. Do not subtract an already recognized return twice.

Every participating connected writer that increases customer debt must take the same exclusive customer lock. Include ordinary sales and applicable invoice writers in the integration inventory. Coordinate reservation creation, consumption, release and limit changes with station 5.6 when available.

### D2. Loyalty

Lock the customer and revalidate the active program, current tier, point balance and rates.

Let:

```text
p = requested whole points
c = integer conversionFactor coefficient at scale 4
r = integer redeemRate coefficient at scale 2
s = 10 ^ currency minor-unit decimals
```

Use the applicable existing tier default when no tier row applies.

For a positive redemption require:

```text
p >= minRedemptionPoints
p <= locked point balance
L_i = halfUp(p × c × r × s / 10^6)
0 <= L_i <= B_i
```

Use the same calculation in preview and settlement. Reject excess redemption before applying the original or additional tip. Never trim an excessive request.

For earning, use the accepted eligible invoice total in minor units, including accepted tips after loyalty under the current sale policy.

```text
v = eligible V_i in minor units
f = integer collectionFactor coefficient at scale 4
e = integer earnRate coefficient at scale 2
earned = floor(v × f × e / (s × 10^6))
```

Use exact integer division. Preserve the existing applicable loyalty eligibility, transaction and tier-update behaviour.

Store the actual earned and redeemed point movements once. Preserve their original invoice association.

## 13. Partial and final returns

Use the original sale lock, saved part lines, exact previous return fractions and nonvoid financial history.

For an original allocation line with quantity `q`, let `u` be its cumulative returned quantity.

Require `0 <= u <= q`.

For each saved nonnegative contribution `C`:

```text
entitlement(C,u) = halfUp(C × u / q)
increment(C) = entitlement(C,u_new) - entitlement(C,u_old)
```

Apply this independently to discounted net, each included component, each exclusive component and the accepted discount.

Reconstruct:

```text
returnedDiscounted = returnedNet + returnedIncludedTax
returnedGross = returnedDiscounted + returnedDiscount
returnedMerchandise = returnedDiscounted + returnedExclusiveTax
```

Each cumulative contribution is monotone. Every increment is nonnegative. At `u = q`, each original contribution is recovered exactly.

Never compute a payable increment by subtracting independently rounded gross and discount amounts.

### Counterexample

Original gross is two fils. Discount is one fils. Net is one fils.

| Cumulative return | Net | Discount | Reconstructed gross | Payable |
|---|---:|---:|---:|---:|
| 1/3 | 0 | 0 | 0 | 0 |
| 2/3 | 1 | 1 | 2 | 1 |
| Full | 1 | 1 | 2 | 1 |

The second increment is positive. The final residual is zero. Exact returned quantities still advance.

### Loyalty and tips

Preserve the invoice's accepted redemption and existing return entitlement.

Let `B` be the original pre-tip base, `L` the accepted loyalty reduction and `M` the cumulative eligible returned merchandise amount before loyalty.

For `B > 0`:

```text
cumulativeLoyaltyReduction = halfUp(L × M / B)
cumulativeMerchandiseRefund = M - cumulativeLoyaltyReduction
```

Use zero reduction when `B = 0`.

Because `0 <= L <= B`, the rounded cumulative reduction cannot grow faster than the integer merchandise amount. The resulting cumulative refund is monotone.

Keep the original and additional tip outside intermediate merchandise refunds. Apply the existing final-return remaining-total policy once all returnable original quantities are exhausted.

The final eligible total cannot exceed the original invoice less previous nonvoid return amounts. Preserve any independent nonrefundable restrictions.

Do not refund redeemed loyalty as cash or restore redeemed points through a new entitlement.

### Earned-point reversal

Let `E` be the original actual earned points, `V` the original eligible invoice amount and `R` the cumulative eligible monetary return amount including this return.

```text
targetReversed = floor(E × min(R,V) / V)
newReversal = targetReversed - previousReversals
```

Use zero when `V = 0`. A complete eligible return targets all `E`.

Read prior reversals from the original invoice's linked nonvoid returns. Reject inconsistent history. Write the incremental reversal once with the return sale ID.

Preserve the existing nonnegative customer point balance rule. Record the full required reversal in loyalty history even where available customer points are lower.

An invoice earning one point and returned in two equal halves reverses zero points followed by one point.

### Stock and cost reversal

Calculate cumulative original posting ticks by `floor(originalTicks × u / q)`.

Calculate cumulative cost by half-up rounding the saved original cost times `u / q`.

Subtract the amounts already restored. The last eligible return consumes exactly the remaining assigned ticks and cost.

A zero-tick share can have a positive return value. Preserve its rational return and financial effects without creating stock.

## 14. Lifecycle and transaction boundaries

| State | Action | Result |
|---|---|---|
| Unsplit unpaid | Confirm split | Confirmed unpaid allocation. |
| Split unpaid | Replace or undo | Revised allocation or original running bill. |
| Unpaid or partly settled | Protect terminal attempt | Current financial intent frozen. |
| Protected | Verified decline | Clear protection. Preserve unpaid allocation. |
| Protected | Accepted settlement | Original invoice issued once. |
| Protected | Unknown or inconsistent outcome | Remain protected pending verified reconciliation. |
| First part settled | Successful settlement | Submit original outstanding kitchen quantities once. |
| Open partly settled | Operational close | Closed with unchanged allocation and kitchen history. |
| Partly settled | Q4 redistribution | Repartition only unpaid components. |
| Last part accepted | Financial completion | Apply kitchen departure. Retain table until completion. |
| Paid awaiting completion | Linked recovery | Complete original order and recipe movements once. |
| Completed | Retry | Return existing result without mutation. |
| Any issued invoice | Return | Linked return. Original settlement remains. |

### Shared financial lock hierarchy

Confirm this ordering with payments and the merged station 5.0 writer.

1. Authenticate, validate request shape and resolve membership.
2. Resolve the station 1.10 reservation and authorized recorded replay.
3. For a new financial write, resolve and lock the applicable opening. For reviewed late money, lock the original opening and closure.
4. Lock the applicable financial parent. For checkout, lock the original restaurant order and part. For returns or later payments, lock the original invoice before its customer. Acquire any needed restaurant parent before the invoice consistently.
5. Lock affected original order, table, part and existing kitchen rows in stable order. Perform reads and validation only.
6. Lock the customer with the required strength. Use `FOR UPDATE` for debt, balance and loyalty changes.
7. Lock gift cards in stable identity order.
8. Validate all available evidence and calculate the financial projection.
9. Reserve `INV` or `RTN` transactionally through `nextCounterNumber`.
10. Perform the first storage-triggering write. This includes automatic kitchen header or line insertion. Establish the applicable `tenant_usage` lock before inventory locks.
11. Insert the sale and perform the existing writer's remaining applicable usage-triggering work.
12. Lock product and warehouse inventory in the agreed existing financial order. Revalidate stock and establish the applicable exact cost.
13. Write line, payment, balance, inventory, accounting, audit and original association facts.
14. Apply final kitchen departure and any in-transaction completion.
15. Finish idempotency and commit.
16. Flush deferred effects after commit.

Do not insert kitchen, activity or other usage-triggering rows before requesting the document counter.

Use transaction rollback through the existing abort path for any failed validation after counter reservation. Roll back the counter, batch and financial effects together.

Ordinary checkout, returns and 5.0 settlement must agree on counter-before-usage-before-inventory ordering.

Operations without a new invoice never request `INV` or `RTN`. Preserve the applicable relative lock order and prevent a counter-free operation from acquiring a counter later.

Do not hold a database transaction open during terminal interaction.

## 15. Audit and visibility

Use `logActivityTx` and existing supported activity actions.

Record:

- Tenant, original branch, user and database confirmation time.
- Original order and part identities.
- Previous and new exact allocation evidence.
- Saved preview and intent digests.
- Terminal evidence, protected versions and resolution decision.
- Original and collecting openings where applicable.
- Original invoice, return, payment and accounting references.
- Original automatic batch and completion outcome.

Use scoped activity reads. Never broadcast unrestricted financial evidence.

An audit failure rolls back its mutation. A replay creates no additional successful financial activity.

Publish authorized change identities after commit. Reload the current projection on notifications, reconnect and station 5.0 reconciliation.

## 16. Migration and lifecycle

Create one PM-numbered `drizzle/NNNN_restaurant_bill_split.sql` migration and its entry in `drizzle/meta/_journal.json`.

The inspected journal ends at `0159_attachment_branch_scope`. Recheck after the implementation dependencies merge.

- Use the next contiguous assigned number.
- Require a strictly later journal `when`.
- Do not edit applied migrations.
- Do not include `BEGIN` or `COMMIT`.
- Add nullable extension fields and the two owned tables.
- Preserve all historical unsplit orders, invoices and payments.
- Do not infer historical parts or opening attribution.
- Validate legacy relationships and actual 5.0 index names before changing uniqueness.
- Install composite constraints, deferred checks and indexes in the migration transaction.
- Register applicable existing storage accounting behaviour for the new tables.
- Update schema coverage and migration replay tests.

### Deletion

| Reference | Action |
|---|---|
| Each allocation table to `tenants` | Direct `ON DELETE CASCADE`. |
| Part to original order | Qualified ownership cascade. |
| Part line to part and original source | Qualified ownership cascade. |
| Sale to part | `NO ACTION DEFERRABLE INITIALLY DEFERRED`. |
| Sale item to allocation line | Qualified `NO ACTION DEFERRABLE INITIALLY DEFERRED`. |
| Conditional financial ancestry | Deferred verification against surviving financial rows. |
| Order to automatic batch | Qualified nullable pointer. Preserve tenant and original order identity when clearing it. |

Never cascade ordinary restaurant deletion into sales.

Keep `src/lib/billing/delete-tenant.ts` unchanged. Deferred checks must allow its existing restaurant-before-sales deletion sequence.

### RLS and application predicates

Enable and force RLS on both new tables.

Use the tenant predicate for `USING` and `WITH CHECK`:

```sql
tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
```

Apply the restrictive branch policy for `app_user`:

```sql
pospay_branch_scope_all()
OR branch_id = ANY (pospay_branch_scope_ids())
```

Grant only required operations.

Use explicit tenant predicates on all reused split reads, joins, updates and deletes, including customer, gift-card, item, stock, sale, payment, refund, return, audit, opening and drawer records.

Apply branch predicates and validated parent ancestry before returning data or writing financial effects.

### Migration tests

Use migrated PGlite with two tenants and two branches in each.

Verify:

- Correct restrictive policies and application qualification.
- Rejection of cross-tenant references.
- Rejection of same-tenant cross-branch sale-item references.
- Rejection of a same-branch unrelated part, original invoice or return item.
- Rejection of changed financial ancestry.
- Original invoice uniqueness and ordinary unsplit uniqueness.
- Preserved historical payment attribution.
- Unpaid allocation deletion and issued invoice protection.
- Populated upgrade and transactional failure rollback.
- Successful unchanged `cascadeDeleteTenant` with station 5.0's supported no-shift, no-profile lifecycle fixture.
- Preservation of the other tenant's operational and financial data.

Exercise opening-linked financial fixtures separately from the existing company deletion limitation.
