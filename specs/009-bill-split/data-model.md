# Data model: Restaurant bill split

**Station**: 5.1  
**Database**: PostgreSQL 18 and Drizzle ORM

These schema changes are proposed for 5.1. Verify actual station 5.0 columns and constraints after its implementation merges.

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

The original order owns the active allocation and version.

Existing financial records own invoices, collections, receivables, returns, inventory and accounting.

Use two new allocation tables. Reuse the transactional activity log for allocation history.

## 2. Restaurant order

Extend `restaurant_orders`.

| Proposed column | Type | Purpose |
|---|---|---|
| `split_mode` | nullable text | `item`, `equal` or `remaining`. Null means unsplit. |
| `split_currency` | nullable varchar(3) | Frozen accepted GCC currency. |
| `split_automatic_batch_id` | nullable uuid | Automatic batch created during first settlement. |

Reuse existing `tenant_id`, `branch_id`, `id`, `order_no`, `order_type`, `table_id`, `customer_id`, `server_id`, `status`, `sale_id`, `subtotal`, `tax_amount`, `tax_breakdown`, `tip_amount`, `total` and `updated_at`.

Reuse station 5.0's planned `discount_type`, `discount_value`, `discount_amount` and `discount_reason`.

Rules:

- A split belongs to one dine-in order.
- Preserve the accepted original financial projection and source instructions.
- Keep `sale_id` null on a split order. It remains the unsplit association.
- Derive financial state from current parts and verified original sales.
- Zero-value and authorized on-account invoices count as settlements.
- Preserve original table ownership until successful operational completion.
- Require a supported currency when `split_mode` is present.
- Qualify the automatic batch by tenant and original order.
- Advance `updated_at` monotonically at station 5.0's returned precision after accepted mutations.

## 3. Bill parts

New table `restaurant_bill_parts`.

| Column | Type | Rule |
|---|---|---|
| `id` | uuid | Server-generated primary key. |
| `tenant_id` | uuid | Required direct tenant ownership. |
| `branch_id` | uuid | Required original branch. |
| `order_id` | uuid | Required original restaurant order. |
| `part_no` | integer | Positive stable visible number. |
| `mode` | text | Actual allocation method. |
| `subtotal` | numeric(14,3) | Gross merchandise allocation. |
| `discount_amount` | numeric(14,3) | Accepted discount allocation. |
| `tax_amount` | numeric(14,3) | Included and exclusive tax. |
| `tax_breakdown` | jsonb | Exact component identities, rates, treatment, accounts and amounts. |
| `tip_amount` | numeric(14,3) | Share of the original tip. |
| `total` | numeric(14,3) | Allocated original payable before guest-specific changes. |
| `pending_attempt_key` | nullable uuid | Active protected financial intent. |
| `pending_attempt` | nullable jsonb | Immutable preparation and appended terminal evidence. |
| `created_by` | uuid | Authenticated tenant user. |
| `created_at` | timestamptz | Database creation time. |

### Constraints

- Unique `(tenant_id, id)`.
- Unique `(tenant_id, branch_id, order_id, id)`.
- Unique `(tenant_id, order_id, part_no)`.
- Partial unique `(tenant_id, pending_attempt_key)` when present.
- Partial unique `(tenant_id, order_id)` where `pending_attempt_key IS NOT NULL`.
- Both pending fields must be present or absent together.
- Require nonnegative monetary amounts and supported mode.
- Require composite order and branch ownership.
- Qualify `created_by` through the tenant user relationship.
- Index `(tenant_id, branch_id, order_id)`.

A part is settled when one valid original sale identifies it. Returns leave that association intact.

### Protected intent

Persist the complete validated active preparation:

- Operation, endpoint, settlement key and immutable intent digest.
- Tenant, branch, operator, membership, order, part and applicable original invoice.
- Original order version and protected version.
- Currency, allocation digest, source quantities and financial components.
- Customer, opening, register, warehouse and profile evidence.
- Ordered monetary tenders, gift-card identities, on-account amount, store credit, loyalty, extra tip, change and advance disposition.
- Expected amount and identity of each terminal leg.
- Terminal identity, method, business date and server preparation time.
- Independent revision for appended evidence and review.

Preserve immutable preparation separately from subsequently appended terminal results.

Record every lifecycle transition through `activity_logs`. Preserve final evidence and the manager decision identity after active protection clears.

Never store card numbers, security codes, tracks, provider credentials or unrestricted slip images.

A failed financial transaction preserves existing protection when external money may have been accepted.

## 4. Bill part lines

New table `restaurant_bill_part_lines`.

| Column | Type | Rule |
|---|---|---|
| `id` | uuid | Primary key. |
| `tenant_id` | uuid | Direct tenant ownership. |
| `branch_id` | uuid | Original branch. |
| `order_id` | uuid | Original restaurant order. |
| `part_id` | uuid | Current part. |
| `restaurant_order_item_id` | uuid | Original accepted source line. |
| `quantity_numerator` | numeric | Positive integer numerator. |
| `quantity_denominator` | numeric | Positive integer denominator. |
| `posting_quantity` | numeric(12,3) | Finite sale and inventory quantity. |
| `gross_amount` | numeric(14,3) | Original gross allocation. |
| `discount_amount` | numeric(14,3) | Accepted discount allocation. |
| `tax_amount` | numeric(16,3) | Allocated included and exclusive taxes. |
| `tax_breakdown` | jsonb | Exact accepted component evidence. |
| `total` | numeric(14,3) | Discounted amount plus exclusive tax. |
| `allocated_cost` | nullable numeric(16,3) | Frozen source cost share once established. |

Use decimal integer strings at boundaries and `bigint` internally.

Require positive integer numerators and denominators. Reduce fractions using the greatest common divisor.

Reject noncanonical, nonfinite or oversized values. Limit each rational integer to 128 decimal digits, including after redistribution.

### Constraints

- Unique `(tenant_id, id)`.
- Unique `(tenant_id, part_id, restaurant_order_item_id)`.
- Unique `(tenant_id, branch_id, order_id, part_id, id, restaurant_order_item_id)`.
- Composite ownership reference to the matching part.
- Composite source reference to `(tenant_id, order_id, restaurant_order_item_id)` on the original line.
- Positive exact quantity and nonnegative posting quantity.
- `0 <= discount_amount <= gross_amount`.
- Nonnegative components and cost.
- Index `(tenant_id, order_id, restaurant_order_item_id)`.

Every part requires a positive rational allocation. A financial share with zero posting ticks remains valid.

Enforce cross-row quantity and financial conservation while holding the restaurant parent lock.

## 5. Financial ancestry and snapshots

### Original sales

Extend `sales`.

| Proposed column | Type | Purpose |
|---|---|---|
| `restaurant_bill_part_id` | nullable uuid | Original part association. |
| `restaurant_part_no` | nullable integer | Issue-time number. |
| `restaurant_part_count` | nullable integer | Issue-time count. |
| `restaurant_part_mode` | nullable text | Issue-time allocation method. |
| `restaurant_allocated_total` | nullable numeric(14,3) | Original part obligation. |
| `restaurant_allocated_tip` | nullable numeric(14,3) | Original tip share. |
| `restaurant_added_tip` | nullable numeric(14,3) | Additional guest tip. |
| `restaurant_loyalty_reduction` | nullable numeric(14,3) | Accepted loyalty value. |
| `restaurant_receipt_evidence` | nullable jsonb | Required saved facts without equivalent merged fields. |

Reuse equivalent fields supplied by earlier stations.

Keep `restaurant_order_id` on every original part invoice. Preserve station 5.0's original order number, table, service type and server snapshots.

Save accepted currency, discount input and reason, checkout tender identities, authorized receivable, loyalty program and rate evidence, and applicable terminal resolution references.

Require a qualified relationship to the matching `(tenant_id, branch_id, restaurant_order_id, restaurant_bill_part_id)`.

### Original sale uniqueness

Replace the planned single-sale index from 5.0 with:

| Unique key | Predicate |
|---|---|
| `(tenant_id, restaurant_order_id)` | Original nonvoid restaurant sale with no part association. |
| `(tenant_id, restaurant_bill_part_id)` | Non-null part association and `is_return = false`. |

Prevent a mixture of original whole-bill sales and part invoices through the locked financial admission rule.

Reject direct voiding of issued split invoices. Preserve the original association through authorized returns.

### Sale items

Extend `sale_items`.

| Proposed column | Type | Purpose |
|---|---|---|
| `restaurant_bill_part_line_id` | nullable uuid | Original allocation line. |
| `restaurant_bill_part_id` | nullable uuid | Owning financial part. |
| `restaurant_order_id` | nullable uuid | Original order. |
| `restaurant_branch_id` | nullable uuid | Original branch. |
| `restaurant_return_quantity_numerator` | nullable numeric | Positive exact returned quantity numerator. |
| `restaurant_return_quantity_denominator` | nullable numeric | Positive exact returned quantity denominator. |
| `restaurant_allocated_cost` | nullable numeric(16,3) | Original allocated cost or reversed cost magnitude. |

Reuse station 5.0's `restaurant_order_item_id`, `restaurant_modifiers` and `restaurant_notes`.

Require the split ancestry fields together.

For original invoice items, enforce both relationships with compatible composite keys:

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

For a return:

- `sales.return_against` identifies the original invoice.
- The return branch matches the original branch.
- `original_sale_item_id` belongs to that exact original invoice.
- The source line, part and allocation identity match the original item.
- Both rational return fields are required, positive, integral and reduced.
- Original sale lines have null rational return fields.
- `sale_items.quantity` contains the signed finite posting reversal and may be zero.

Use composite relationships where possible. For conditional original-versus-return checks, use a deferred constraint trigger that verifies the header, original invoice and source line together.

Check relevant parent changes as well as child writes. Reject repointing financial history.

Index the new referencing keys.

### Payment attribution and terminal identity

Extend `payments`.

| Proposed column | Type | Purpose |
|---|---|---|
| `split_collection_unassigned` | boolean, default false | Eligible later split-invoice money had no applicable collecting opening. |
| `terminal_id` | nullable text | Verified standalone terminal identity. |
| `terminal_business_date` | nullable date | Terminal business date. |

Reuse `reference`, `method`, `pos_opening_entry_id`, `sale_id`, `tenant_id`, `branch_id`, `amount`, `applied_amount` and `received_by`.

Require a null opening for an explicitly unassigned payment. Permit that marker only for eligible later noncash split collections.

Require terminal identity, business date and reference together for new verified split terminal receipts. Preserve meaningful leading zeros.

Use a partial unique key on `(tenant_id, branch_id, terminal_id, terminal_business_date, method, reference)` for those verified assignments.

Validate payment and refund branch ancestry against the matching original or return invoice.

Preserve historical null opening behaviour. Do not backfill existing payment rows.

## 6. Accepted financial projection

Use `@/lib/money`. Calculate in integer minor units. Transport exact decimal strings. Persist money at scale 3.

| Currency | Minor-unit decimals |
|---|---|
| KWD, BHD, OMR | 3 |
| SAR, AED, QAR | 2 |

Use `toMinor`, `fromMinor` and `toDbAmount` with the appropriate column capacity.

Reject invalid precision, overflow and conflicting client amounts.

For each accepted original source line `l`:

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

Use station 5.0's accepted line calculation, stable source identity, `allocateDiscount` and exact tax results.

Never reapply a percentage or fixed adjustment to a part.

When station 5.2 provides an accepted charge, preserve its net, included and exclusive contributions separately. Add its payable contribution once.

## 7. Proportional allocation

For nonnegative amount `A`, eligible weights `w_i` and positive total `W`:

```text
floor_i = (A × w_i) div W
remainder_i = (A × w_i) mod W
unassigned = A - sum(floor_i)
```

Assign remaining units by descending fractional remainder.

Resolve ties by ascending part number and stable source identity.

Use exact common-denominator weights for rational quantities. Exclude ineligible recipients.

Reuse `allocate` where its behaviour satisfies the requirement.

### Capacity

For a limited allocation:

1. Verify eligible total capacity.
2. Calculate exact weighted quotas.
3. Allocate and remove saturated recipients.
4. Recalculate remaining quotas over eligible unsaturated recipients.
5. Apply floors and largest remainders within remaining capacities.
6. Assert all capacities and the exact target.

Discount capacity is allocated gross.

Included-tax capacity is the discounted amount remaining after earlier included components.

A zero target produces zero allocations.

A positive original tax component requires a valid accepted basis. The residual exception in section 11 applies only to inherited confirmed amounts.

## 8. Item allocation

1. Sort original lines by stable ID and parts by ascending number.
2. Validate positive assigned quantities and source precision.
3. Require exact coverage of every positive source line.
4. Allocate original gross by assigned quantity.
5. Allocate the accepted discount by the same quantities, capped by gross.
6. Calculate discounted shares.
7. Allocate included tax by eligible discounted taxable shares, within capacity.
8. Allocate exclusive tax by eligible discounted taxable shares.
9. Allocate the original tip by each part's discounted subtotal.
10. If all tip weights are zero, use eligible gross subtotals. If those are also zero, divide equally among non-empty parts.
11. Preserve applicable accepted charge weights and tax treatment.
12. Sum financial components for each part.

Ordinary restaurant item quantities use the existing integer precision. Inherited fractions follow section 11.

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

Each allocation preserves the original component total. Discounts remain within gross. Included taxes remain within discounted shares. Every payable amount is nonnegative.

## 9. Equal allocation

Require an integer `n >= 2` and at least `n` payable minor units.

Allocate the exact quantity `Q_l / n` of every source to each part.

Process nonnegative payable contributions in stable order:

1. Original lines by stable source ID.
2. Discounted net excluding included tax.
3. Included components in accepted order.
4. Exclusive components in accepted order.
5. Applicable accepted charge components.
6. Original tip.

Start one cursor at the first part.

For each contribution `C`:

```text
base = C div n
r = C mod n
```

Give `base` to every part.

Give one additional unit to each of the next `r` parts starting at the cursor. Wrap around the ordered parts.

Advance the cursor by `r`. Continue from that position for the next payable component.

Allocate discounts separately with ascending remainder assignment.

Reconstruct:

```text
B_li = N_li + sum(I_lik)
G_li = B_li + D_li
linePayable_li = B_li + sum(E_lik)
```

Discounts do not advance the payable cursor.

### Proof

Every contribution satisfies `C = n × base + r`. Its shares sum exactly to `C`.

The combined remainder units form one uninterrupted sequence over the ordered recipients.

Every complete cycle gives one unit to every part. The final incomplete cycle gives one unit to the first parts.

Therefore:

```text
P_i = P div n + 1    for the first P mod n parts
P_i = P div n        for the remaining parts
```

The largest and smallest payable shares differ by at most one minor unit.

Each original component is conserved. Reconstructing gross preserves subtotal and discount separately. Included tax is never added twice.

| Original | Parts | Result |
|---|---:|---|
| KWD 10.000 | 3 | 3.334, 3.333, 3.333 |
| AED 10.00 | 3 | 3.34, 3.33, 3.33 |
| Three one-unit contributions | 3 | 1, 1, 1 minor units |
| KWD 0.002 | 3 | Refuse |

Payment order and display order cannot change the result.

## 10. Quantity, inventory and cost

### Exact quantities

A reduced fraction `a/b` represents an allocated source quantity.

Ordinary item assignments use the accepted integer quantity over one.

Require:

```text
sum(q_li) = Q_l
```

Use rational addition and comparison for receipts, returns and financial quantity reporting.

Never derive financial amounts from rounded display quantities.

### Inventory ticks

Use the existing storage capability and explicit product behaviour:

- Regular tracked inventory uses thousandth ticks.
- Serial-tracked goods use whole-unit ticks.
- Applicable indivisible issuance requires a unique whole physical assignment.
- Stock-free lines create no inventory movement.

Do not infer product precision from `items.unit`.

For source posting ticks `M` and cumulative ordered exact quantities `C_i`:

```text
postedThrough_i = floor(M × C_i / Q_l)
postingTicks_i = postedThrough_i - postedThrough_(i-1)
```

Start with zero ticks.

| Part | Exact quantity | Posting quantity |
|---|---|---:|
| 1 | 1/3 | 0.333 |
| 2 | 1/3 | 0.333 |
| 3 | 1/3 | 0.334 |

For one indivisible unit, the corresponding assignment is zero, zero and one.

Assign actual serials uniquely. Validate availability. Preserve original warehouse and branch ownership.

Never issue the same serial or physical gift card through multiple financial shares.

Skip zero stock movements while retaining the financial lines.

The last cumulative quantity equals `Q_l`. The telescoping sum of posting ticks equals `M`.

### Cost

At the first settlement affecting a tracked source, acquire the applicable inventory locks after the counter and usage locks.

Establish source cost from the exact applicable cost and original quantity. Round half-up once at currency precision.

Allocate source cost over exact financial shares using stable largest remainders. Persist all affected shares together.

Reuse saved `allocated_cost` on each invoice. Later menu cost changes and payment order cannot alter it.

A zero-price tracked invoice can carry positive cost. Supply that cost to accounting.

Reverse cumulative cost from saved evidence on approved returns.

### Ownership

The sale writer owns tracked-product stock and financial cost.

The original order completion owns recipe ingredients. Apply recipe movements once against original positive billable quantities.

A financial return cannot execute recipe completion again.

## 11. Editing and Q4 redistribution

### Before settlement

Permit replacement or undo when no issued invoice or unresolved attempt exists.

Require the current version, complete allocation coverage and fresh preview digest for replacement.

Preserve retained part identities. Assign new UUIDs to new parts.

Write previous and new allocation evidence through `logActivityTx`.

Undo removes the current allocation and split metadata. Preserve original customer, server, financial facts, table and kitchen history.

### After the first settlement

Q4-A was decided by the owner on 2026-12-12.

Freeze original order contents and every issued part.

1. Require `manageSales` and ordinary split permissions.
2. Lock the original order and current parts.
3. Reject unresolved collection protection.
4. When multiple unpaid parts remain, merge all of them into one remaining balance.
5. When exactly one unpaid part remains, permit direct redistribution without a merge.
6. Permit item or equal division of the remaining vector.
7. Preserve all original paid parts, invoices, identifiers and receipt snapshots.
8. Record before and after evidence for each accepted operation.

The merged `remaining` allocation can also be settled as one part.

### Residual inputs

For each original source, sum only unpaid:

- Rational quantities.
- Gross and discount.
- Discounted net amounts.
- Included and exclusive components by identity.
- Finite posting ticks.
- Frozen allocated costs.

Preserve the unpaid original tip and any applicable accepted charge components.

Never derive the residual from invoice amounts, collections, refunds or recalculated prices.

Permit ordinary integer item moves where possible. An inherited fractional remainder may move as its exact remaining share.

Use the continuous cursor over residual payable contributions for equal redistribution.

### Residual tax fallback

For item redistribution, first use the remaining eligible discounted taxable weights of the original source.

If an inherited positive exclusive tax component has zero discounted weights, use the remaining exact quantities of that same eligible source.

Preserve the component identity, rate and account. Break ties by replacement part number.

If ordinary gross and discount apportionment leaves insufficient capacity for inherited included tax, allocate the residual discounted net and included contributions by exact source quantities. Reconstruct discounted and gross amounts.

Never allocate to an unrelated source or exempt recipient.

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

Equal allocation into twelve gives ten discounted one-fils contributions, one tax contribution and one tip contribution.

Settle parts 1–10.

The remaining two units have zero discounted basis, one exclusive tax fils and one tip fils.

Merge and redistribute by item.

Allocate the tax by the two remaining source quantities. Allocate the tip through its fallback. Preserve two payable fils, the original tax identity and both exact units.

A non-empty zero-value replacement part requires explicit settlement.

Repeat equal-to-item redistribution without changing paid evidence.

### Residual stock and cost

Repartition only the remaining finite posting ticks and saved costs.

Use the residual exact quantity as the denominator in the cumulative tick projection.

Allocate remaining cost by residual weights.

Keep earlier invoice stock and cost assignments immutable.

### Numbering

Preserve paid UUIDs and numbers.

Assign available positive replacement numbers in ascending order.

Store issue-time number and count on every invoice. Where numbers become sparse, display stable part identity separately from the current allocation count.

### Conservation

For each original component, quantity, posting tick or cost `X`:

```text
X = sum(settled allocations of X)
  + sum(current unpaid allocations of X)
```

Redistribution preserves the first term and repartitions the second. The equality survives repeated redistribution.

## 12. Settlement, credit and loyalty

For part `i`:

```text
A_i = original allocated payable
T_i = allocated original tip
H_i = additional part tip
B_i = A_i - T_i
L_i = accepted loyalty reduction
V_i = B_i - L_i + T_i + H_i
```

`B_i` is the applicable pre-tip invoice amount.

For a fully settled bill:

```text
sum(A_i) = P
sum(V_i) + sum(L_i) = P + sum(H_i)
```

For a partly settled bill:

```text
sum(issued V_i) + sum(issued L_i) + sum(unpaid A_i)
    = P + sum(issued H_i)
```

Store credit, money tenders and authorized receivables cover the invoice obligation. They do not change the original allocation.

Outstanding table balance is the sum of unpaid original allocations.

### D1. Existing on-account rules

D1-B was decided by the owner on 2026-12-12.

Use the existing customer credit check exactly as ordinary checkout applies it.

- Require the existing eligible named customer and applicable authorization.
- A customer with no configured credit limit is unlimited.
- Preserve existing behaviour for configured limits.
- Record only the selected invoice's accepted receivable.
- Do not create a cash collection for uncollected debt.
- Keep subsequent collection and return activity linked to the original invoice.

Existing customer balance consumption remains a separate operation with its existing financial protections.

No new credit-limit policy, exposure calculation, customer locking requirement or reservation integration belongs to this station.

### D2. Loyalty

PM decision, 2026-12-12.

Use the existing protected customer operation to revalidate the active program, current tier, point balance, minimum and rates.

Let:

```text
p = requested whole points
c = integer conversionFactor coefficient at scale 4
r = integer redeemRate coefficient at scale 2
s = 10 ^ currency minor-unit decimals
```

Use the applicable existing tier default where needed.

For positive redemption require:

```text
p >= minRedemptionPoints
p <= available locked point balance
L_i = halfUp(p × c × r × s / 10^6)
0 <= L_i <= B_i
```

Use the same exact calculation for preview and settlement.

Reject excessive redemption before adding either tip. Never silently reduce the redemption.

For earning:

```text
v = eligible accepted V_i in minor units
f = integer collectionFactor coefficient at scale 4
e = integer earnRate coefficient at scale 2
earned = floor(v × f × e / (s × 10^6))
```

Preserve the applicable existing earning basis, including accepted tips after loyalty.

Use exact integer division. Preserve existing eligibility, tier updates and invoice-linked movements.

## 13. Partial and final returns

Lock the selected original invoice. Load saved allocations, exact previous return quantities and nonvoid financial history.

For original allocated quantity `q` and cumulative returned quantity `u`, require:

```text
0 <= u <= q
```

For each nonnegative original contribution `C`:

```text
entitlement(C,u) = halfUp(C × u / q)
increment(C) = entitlement(C,u_new) - entitlement(C,u_old)
```

Apply independently to discounted net, each included component, each exclusive component and accepted discount.

Reconstruct:

```text
returnedDiscounted = returnedNet + returnedIncludedTax
returnedGross = returnedDiscounted + returnedDiscount
returnedMerchandise = returnedDiscounted + returnedExclusiveTax
```

Every cumulative contribution is monotone. Every increment is nonnegative. At full quantity, each original component is recovered exactly.

Never subtract independently rounded cumulative gross and discount to calculate payable increments.

### Counterexample

Original gross is two fils. Discount is one fils. Discounted net is one fils.

| Cumulative return | Net | Discount | Reconstructed gross | Payable |
|---|---:|---:|---:|---:|
| 1/3 | 0 | 0 | 0 | 0 |
| 2/3 | 1 | 1 | 2 | 1 |
| Full | 1 | 1 | 2 | 1 |

All increments are nonnegative. Exact returned quantities advance even where no money is due.

### Loyalty and tips

Preserve the original accepted loyalty reduction and existing return entitlement.

Let `B` be the original pre-tip amount, `L` the accepted reduction and `M` the cumulative eligible returned merchandise before loyalty.

For `B > 0`:

```text
cumulativeLoyaltyReduction = halfUp(L × M / B)
cumulativeMerchandiseRefund = M - cumulativeLoyaltyReduction
```

Use zero reduction when `B = 0`.

Because `0 <= L <= B`, the reduction cannot increase faster than the cumulative integer merchandise amount.

Keep the original and additional tips outside intermediate merchandise refunds.

Apply the existing final remaining-total policy once every eligible original quantity has been returned.

The final eligible refund cannot exceed the original invoice less prior nonvoid return amounts. Preserve nonrefundable restrictions.

Do not introduce a new entitlement to redeemed points or monetary reimbursement of redeemed loyalty.

### Earned-point reversal

Let `E` be actual original earned points, `V` the original eligible invoice amount and `R` the cumulative eligible monetary returns.

```text
targetReversed = floor(E × min(R,V) / V)
newReversal = targetReversed - previousReversals
```

Use zero when `V = 0`. A complete eligible return targets all `E`.

Read prior reversals from nonvoid linked returns. Reject inconsistent history. Record each incremental reversal once through the return sale.

Preserve existing nonnegative customer point balance behaviour. Record the full required reversal in loyalty history.

One earned point returned in two halves reverses zero points followed by one point.

### Stock and cost

Calculate cumulative returned stock ticks by `floor(originalTicks × u / q)`.

Calculate cumulative reversed cost by half-up rounding the original allocated cost times `u / q`.

Subtract previously restored values.

The last eligible return consumes exactly the remaining assigned ticks and cost.

A zero-tick financial line can have a positive return amount. Preserve its exact quantity without creating stock.

## 14. Lifecycle and transaction boundaries

| State | Action | Result |
|---|---|---|
| Unsplit unpaid | Confirm split | Confirmed unpaid allocation. |
| Split unpaid | Replace or undo | Revised allocation or restored original running bill. |
| Unpaid or partly settled | Protect terminal intent | Financial intent frozen. |
| Protected | Verified decline | Clear protection after confirming no money remains accepted. |
| Protected | Verified success | Original financial operation committed once. |
| Protected | Unknown or conflicting outcome | Remain protected. |
| First part settled | Successful settlement | Original outstanding kitchen quantities submitted once. |
| Open partly settled | Operational close | Closed with unchanged allocation and kitchen history. |
| Partly settled | Authorized redistribution | Repartition unpaid components only. |
| Last part accepted | Financial completion | Apply departure. Retain table until completion. |
| Paid awaiting completion | Linked recovery | Complete original order and recipe movements once. |
| Completed | Retry | Existing result without additional effects. |
| Issued invoice | Authorized return | Linked return. Original settlement retained. |

### Shared financial lock hierarchy

Confirm the hierarchy against the merged payments and restaurant writers.

1. Authenticate, validate request shape and resolve membership.
2. Resolve the station 1.10 reservation and authorized replay.
3. For a new financial write, resolve and lock the applicable opening. For reviewed late money, lock the original opening and closure.
4. Lock the applicable financial parent. For checkout, lock the restaurant order and selected part. For later payment and returns, lock the original invoice before its customer. Acquire any required restaurant parent consistently before the invoice.
5. Lock affected existing table, allocation and kitchen rows in stable order. Perform reads and validation only.
6. Preserve the existing financial writer's customer lock strength and credit admission behaviour.
7. Lock applicable gift cards in stable identity order.
8. Validate balances and accepted financial evidence.
9. Reserve `INV` or `RTN` transactionally through `nextCounterNumber`.
10. Perform the first applicable storage-triggering write, including automatic kitchen insertion. Establish the usage lock before inventory locks.
11. Insert the sale and perform remaining applicable usage-triggering work.
12. Lock product and warehouse inventory in the agreed financial order. Revalidate stock and establish saved cost.
13. Write lines, tenders, balances, inventory, accounting, audit and original association facts.
14. Apply final kitchen departure and any in-transaction completion.
15. Finish idempotency and commit.
16. Flush deferred effects after commit.

Do not insert kitchen or activity rows that acquire `tenant_usage` before reserving the document counter.

Use `AbortWrite` or the corresponding transaction abort path on failure. Roll back the counter, kitchen and financial effects together.

Counter-free operations preserve the applicable relative ordering. They must not request a document counter after acquiring usage or inventory locks.

Do not hold a database transaction during physical terminal interaction.

## 15. Audit and visibility

Use `logActivityTx` and existing supported actions.

Record:

- Tenant, original branch, operator and database confirmation time.
- Original order and affected parts.
- Previous and new exact allocations.
- Preview and financial intent digests.
- Protected payment evidence, revisions and verification disposition.
- Original and collecting opening references.
- Invoice, return, payment and accounting identities.
- Automatic batch and completion results.

Require scoped activity reads. Never broadcast unrestricted payment evidence.

A failed audit aborts its associated mutation. An authorized replay creates no second success entry.

Publish authorized change identities after commit. Rehydrate on notification, reconnect and station 5.0 reconciliation.

## 16. Migration and lifecycle

Create one PM-numbered `drizzle/NNNN_restaurant_bill_split.sql` migration and its `drizzle/meta/_journal.json` entry.

The inspected journal ends at `0159_attachment_branch_scope`. Recheck after dependencies merge.

- Use the next contiguous PM-assigned number.
- Require a strictly later journal `when`.
- Never edit applied migrations.
- Do not include `BEGIN` or `COMMIT`.
- Add the two owned tables and nullable extensions.
- Preserve historical unsplit orders, invoices and payments.
- Do not infer historical allocations or opening attribution.
- Validate legacy relationships and actual station 5.0 indexes before changing uniqueness.
- Install ancestry constraints, deferred checks and supporting indexes transactionally.
- Register applicable storage accounting for new tables.
- Update schema and migration replay tests.

### Deletion

| Relationship | Action |
|---|---|
| Each allocation table to `tenants` | Direct `ON DELETE CASCADE`. |
| Part to original order | Qualified ownership cascade. |
| Part line to part and source | Qualified ownership cascade. |
| Sale to part | `NO ACTION DEFERRABLE INITIALLY DEFERRED`. |
| Sale item to allocation line | Qualified deferred `NO ACTION`. |
| Conditional financial ancestry | Deferred verification against surviving financial rows. |
| Order to automatic batch | Qualified nullable reference preserving order and tenant identity. |

Never cascade ordinary restaurant deletion into financial documents.

Leave `src/lib/billing/delete-tenant.ts` unchanged. Deferred checks must permit its existing restaurant-before-sales deletion sequence.

### RLS and predicates

Enable and force RLS on both new tables.

Apply the tenant predicate to `USING` and `WITH CHECK`:

```sql
tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
```

Use the restrictive `app_user` branch predicate:

```sql
pospay_branch_scope_all()
OR branch_id = ANY (pospay_branch_scope_ids())
```

Grant only required operations.

Apply explicit tenant predicates to every applicable read, join, update and delete, including customers, gift cards, products, inventory, invoices, payments, returns, refunds, audit records, openings and drawer records.

Validate authorized parent and branch ancestry before disclosing data or accepting effects.

### Migration verification

Use migrated PGlite with two tenants and two branches each.

Verify:

- Correct policies and explicit tenant qualification.
- Rejection of foreign tenant references.
- Rejection of same-tenant cross-branch financial links.
- Rejection of same-branch unrelated invoices and return lines.
- Rejection of changed financial ancestry.
- Original invoice uniqueness and ordinary unsplit uniqueness.
- Historical payment attribution preservation.
- Unpaid allocation deletion and issued invoice protection.
- Populated upgrade and migration rollback.
- Successful unchanged `cascadeDeleteTenant` with the supported no-shift, no-profile fixture.
- Preservation of every operational and financial record belonging to the other tenant.

Exercise opening-linked financial fixtures separately from the existing company deletion limitation.
