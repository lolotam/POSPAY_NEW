# Data model: Restaurant bill split

**Station**: 5.1  
**Database**: PostgreSQL 18 with Drizzle ORM

The schema below is proposed for 5.1. Station 5.0's planned columns and services are prerequisites. Verify their final names and constraints on the merged base.

## 1. Ownership

```text
restaurant_orders
  ├── restaurant_order_items
  ├── kitchen_orders
  │     └── kitchen_order_items
  └── restaurant_bill_parts
        ├── restaurant_bill_part_lines
        │     └── source restaurant_order_items
        └── one original sales row after settlement
              ├── sale_items
              ├── payments
              └── return sales through return_against
                    └── refunds
```

The restaurant order owns one current allocation. The existing financial records own invoices, collections, debt, returns, stock and accounting entries.

There is no separate split header, payment table, invoice sequence or kitchen allocation.

## 2. Restaurant order

Extend `restaurant_orders`.

| Proposed column | Type | Purpose |
|---|---|---|
| `split_mode` | nullable text | `item`, `equal` or `remaining`. Null identifies an unsplit bill. `remaining` identifies the merged unpaid balance. |
| `split_currency` | nullable varchar(3) | Accepted GCC currency of the confirmed split. |
| `split_automatic_batch_id` | nullable uuid | Exact first-settlement automatic kitchen batch, when one was created. |

Use the existing `id`, `tenant_id`, `branch_id`, `order_no`, `table_id`, `order_type`, `status`, `customer_id`, `server_id`, `subtotal`, `tax_amount`, `tax_breakdown`, `tip_amount`, `total`, `sale_id` and `updated_at`.

Reuse station 5.0's planned `discount_type`, `discount_value`, `discount_amount` and `discount_reason`.

### Rules

- `sale_id` remains the unsplit association. Keep it null for a split order.
- A split order must be dine-in and retain its assigned table until completion.
- Require a non-null supported `split_currency` for a confirmed split.
- Preserve original bill totals. Never overwrite them with the last invoice's totals.
- Use `updated_at` as the version for the order and its current allocation.
- Advance the version once per accepted mutation at station 5.0's returned timestamp precision.
- Derive unpaid, partly settled and fully settled state from current parts and verified original sales.
- Do not add an order-level paid flag.
- An automatic batch reference must belong to this tenant and order. Preserve the identity through final departure.
- Clear the split metadata on authorized unpaid undo. Undo is impossible after the first settlement.

## 3. Bill parts

New table `restaurant_bill_parts`.

| Column | Type | Rule |
|---|---|---|
| `id` | uuid | Primary key. Server-generated stable identity. |
| `tenant_id` | uuid | Required. Direct tenant ownership. |
| `branch_id` | uuid | Required. Matches the parent order. |
| `order_id` | uuid | Required. Original restaurant order. |
| `part_no` | integer | Required and positive. Unique within the current bill. |
| `mode` | text | `item`, `equal` or `remaining`. Preserve the actual allocation method of this part. |
| `subtotal` | numeric(14,3) | Allocated gross merchandise subtotal. |
| `discount_amount` | numeric(14,3) | Allocated accepted header discount. |
| `tax_amount` | numeric(14,3) | Sum of applicable included and exclusive tax components. |
| `tax_breakdown` | jsonb | Exact component evidence using decimal strings. |
| `tip_amount` | numeric(14,3) | Share of the original tip. |
| `total` | numeric(14,3) | Allocated payable amount before part-specific changes. |
| `pending_attempt_key` | nullable uuid | Durable protection for an unresolved external collection. |
| `pending_attempt` | nullable jsonb | Minimum verified attempt evidence. |
| `created_by` | uuid | Authenticated tenant user. |
| `created_at` | timestamptz | Database creation time. |

Keep additional tip, loyalty redemption and the original invoice association on the financial side.

### Keys and checks

- Unique `(tenant_id, id)`.
- Unique `(tenant_id, branch_id, order_id, id)`.
- Unique `(tenant_id, order_id, part_no)`.
- Tenant-qualified foreign key to the matching restaurant order and branch.
- Nonnegative monetary amounts.
- Valid mode and positive part number.
- `pending_attempt_key` and `pending_attempt` are either both present or both absent.
- Prevent reuse of an active attempt key within a tenant.
- Index `(tenant_id, branch_id, order_id)`.

A part is settled when exactly one valid original sale references it. An issued zero-value sale and an authorized on-account sale both count.

A refund leaves that original association intact.

### Pending attempt evidence

Use existing merged payment attempt evidence where it provides the required durable protection. Otherwise use the two proposed part fields for the current unresolved attempt.

Record the command identity, originating operation, request hash, actor, branch, opening where applicable, amount, currency, external reference where available and confirmation time.

Do not store card data, authorization secrets or provider credentials.

Only a verified matching outcome can release protection. A timeout, device restart or local discard never releases it.

## 4. Bill part lines

New table `restaurant_bill_part_lines`.

| Column | Type | Rule |
|---|---|---|
| `id` | uuid | Primary key. |
| `tenant_id` | uuid | Direct tenant ownership. |
| `branch_id` | uuid | Same branch as the part and order. |
| `order_id` | uuid | Original restaurant order. |
| `part_id` | uuid | Current part. |
| `restaurant_order_item_id` | uuid | Original accepted line. |
| `quantity_numerator` | numeric integer | Positive exact allocated quantity numerator. |
| `quantity_denominator` | numeric integer | Positive exact allocated quantity denominator. |
| `posting_quantity` | numeric(12,3) | Deterministic finite quantity used by the sale and inventory projection. |
| `gross_amount` | numeric(14,3) | Allocated original gross. |
| `discount_amount` | numeric(14,3) | Allocated line share of the header discount. |
| `tax_amount` | numeric(16,3) | Allocated included and exclusive tax. |
| `tax_breakdown` | jsonb | Exact component identities, rates, inclusion, accounts and amounts. |
| `total` | numeric(14,3) | Discounted amount plus exclusive tax. |
| `allocated_cost` | nullable numeric(16,3) | Accepted cost share when tracked-product cost is established. |

Use integer-valued PostgreSQL `numeric` fields for the rational pair. Validate integer values, positive denominators and canonical reduced fractions. Read them as strings and calculate with `bigint`.

Use station 5.0's frozen source line for item identity, accepted unit price, modifiers, preparation notes and performer evidence. Prohibit edits to that source while the allocation is confirmed.

Copy the required snapshots to the sale item when invoiced.

### Keys and checks

- Unique `(tenant_id, id)`.
- Unique `(tenant_id, part_id, restaurant_order_item_id)`.
- Unique `(tenant_id, order_id, part_id, id)` for qualified financial links where required.
- Composite relationship to the same tenant, branch, order and part.
- Composite relationship to the same tenant, order and source line.
- Positive exact quantity. Nonnegative posting quantity.
- `0 <= discount_amount <= gross_amount`.
- Nonnegative amounts and exact component amounts.
- Index `(tenant_id, order_id, restaurant_order_item_id)`.

Validate cross-row sums and component conservation inside the parent-locked command before commit.

A non-empty part requires at least one positive rational quantity. A zero posting quantity alone does not make an equal financial share empty.

## 5. Sales and invoice evidence

Extend `sales`.

| Proposed column | Type | Purpose |
|---|---|---|
| `restaurant_bill_part_id` | nullable uuid | Exact original part association. |
| `restaurant_part_no` | nullable integer | Visible part number at issue. |
| `restaurant_part_count` | nullable integer | Number of parts in the allocation at issue. |
| `restaurant_part_mode` | nullable text | Allocation method at issue. |
| `restaurant_allocated_total` | nullable numeric(14,3) | Original allocated obligation. |
| `restaurant_allocated_tip` | nullable numeric(14,3) | Share of the pre-split tip. |
| `restaurant_added_tip` | nullable numeric(14,3) | Additional tip accepted on this invoice. |
| `restaurant_loyalty_reduction` | nullable numeric(14,3) | Exact part-specific loyalty value. |
| `restaurant_receipt_evidence` | nullable jsonb | Required saved receipt facts that have no equivalent column on the merged base. |

Reuse equivalent fields supplied by earlier stations. Avoid storing the same fact a second time.

Keep `restaurant_order_id` on every original part invoice. Use station 5.0's order number, order type, table and server snapshots.

The receipt evidence must preserve currency, accepted discount input and reason, original selected tender identities, authorized on-account amount and other required original checkout facts. Preserve restricted payment visibility on reads.

### Original sale uniqueness

Station 5.0 plans one nonvoid, non-return sale per restaurant order. Replace that index in the new migration with the following rules.

| Scope | Unique key | Predicate |
|---|---|---|
| Unsplit original sale | `(tenant_id, restaurant_order_id)` | Restaurant association present, `restaurant_bill_part_id IS NULL`, `is_return = false`, `status <> 'void'`. |
| Original part sale | `(tenant_id, restaurant_bill_part_id)` | Part association present and `is_return = false`. |

The second constraint retains the original invoice identity permanently. Reject direct voids that would invalidate a settled split. Use authorized returns.

Require a composite financial reference from the original sale to the matching tenant, branch, order and part.

Under the parent lock, reject a mix of an unsplit original sale and part sales. Check this in every settlement and legacy association path.

Never select the first part invoice as the order's representative `sale_id`.

### Sale item evidence

Extend `sale_items` with nullable `restaurant_bill_part_line_id`.

Preserve station 5.0's `restaurant_order_item_id`, `restaurant_modifiers` and `restaurant_notes`.

For split original lines, save the exact rational share through the immutable part-line relationship. Copy the rational quantity and allocated component evidence into the saved receipt representation when needed for independent reproduction.

For return lines, store the exact returned quantity numerator and denominator when the original share cannot be represented at scale 3. Use signed posting quantity in `sale_items.quantity`.

Preserve `original_sale_item_id` for every split return line, including a line whose finite posting quantity is zero.

The ordinary sale and return paths retain their existing quantity interpretation.

## 6. Accepted financial projection

Use `@/lib/money`. Perform monetary allocation with integer minor units. Convert to decimal strings for transport and scale 3 for SQL storage.

| Currency | Minor-unit decimals |
|---|---|
| KWD, BHD, OMR | 3 |
| SAR, AED, QAR | 2 |

Use `toMinor` and `fromMinor` for integer boundaries. Use `toDbAmount` with the correct column capacity for persistence.

Reject excess input precision, invalid currency and overflow. Never convert a fraction or monetary intermediate to floating point.

For every accepted positive source line `l`, define:

- `Q_l` as the exact original quantity.
- `G_l` as the accepted gross, rounded half-up once on that original line.
- `D_l` as the accepted eligible header discount allocated by station 5.0.
- `B_l = G_l - D_l` as the discounted amount including applicable included tax.
- `I_lk` as each accepted included tax component.
- `E_lk` as each accepted exclusive tax component.
- `N_l = B_l - sum(I_lk)` as the discounted amount excluding included tax.

For the bill, define `T` as the accepted original tip.

The current dine-in bill satisfies:

```text
G = sum(G_l)
D = sum(D_l)
B = G - D
I = sum(I_lk)
E = sum(E_lk)
P = B + E + T
```

`I` remains inside `B`. Total displayed tax is `I + E`.

Use accepted fixed or percentage discount type, input, calculated amount and reason. A percentage is never reapplied to a part.

When station 5.2 supplies a charge, treat its accepted net amount, included tax and exclusive tax as separate source components. Add its payable contribution once. Station 5.1 introduces no service-charge setting, rate or calculator.

## 7. Proportional allocation

For a nonnegative amount `A`, eligible weights `w_i` and positive total weight `W`:

```text
floor_i = (A × w_i) div W
remainder_i = (A × w_i) mod W
remaining = A - sum(floor_i)
```

Assign one unit at a time in descending remainder order. Break ties by ascending part number, then stable source-line identity.

Use exact common-denominator integer weights when quantities are rational. Reduce fractions before multiplication where practical.

Exclude ineligible recipients. Never give an amount to a zero-weight recipient when positive eligible weights exist.

Use `allocate` when its weight and capacity behaviour matches the required result.

### Capacity limits

For a capped allocation, each recipient has an available integer capacity.

1. Reject an amount greater than total eligible capacity.
2. Compute exact weighted quotas.
3. Fix any allocation whose quota reaches its remaining capacity.
4. Remove saturated recipients. Redistribute the remaining amount over remaining eligible weights.
5. Apply floors and largest remainders to the remaining recipients. Skip saturated recipients.
6. Assert the exact sum and every capacity.

Use this rule for discounts and applicable included-tax components. Maintain remaining capacity across included components in stable component order.

A positive tax component must retain its source line and eligibility. A valid original projection with no distributable basis must fail validation rather than invent a taxable recipient.

## 8. Item split

1. Sort source lines by stable restaurant line ID.
2. Sort parts by `part_no`.
3. Validate every assigned signed-free positive quantity against the source's permitted precision. Ordinary restaurant item moves use the existing integer precision.
4. Validate `sum(q_li) = Q_l` for every source line.
5. Allocate `G_l` over `q_li` using proportional allocation.
6. Allocate `D_l` over the same quantities with each gross share as its capacity.
7. Calculate `B_li = G_li - D_li`.
8. Allocate each `I_lk` over its eligible discounted taxable shares. Respect the remaining included-tax capacity.
9. Allocate each `E_lk` over its eligible discounted taxable shares.
10. Sum discounted subtotals per part.
11. Allocate `T` by those discounted subtotals. If all eligible weights are zero, use eligible gross subtotals. If those are also zero, divide equally among non-empty parts.
12. Preserve any accepted charge using its own eligible discounted weights and tax treatment.
13. Calculate each part's payable amount from the allocated components.

Do not assign original header discount or tip manually.

### Example

| Component | Part 1 | Part 2 | Original |
|---|---:|---:|---:|
| Gross | 6.000 | 4.000 | 10.000 |
| Header discount | 0.600 | 0.400 | 1.000 |
| Discounted amount | 5.400 | 3.600 | 9.000 |
| Exclusive tax | 0.270 | 0.180 | 0.450 |
| Original tip | 0.300 | 0.200 | 0.500 |
| Payable | 5.970 | 3.980 | 9.950 |

All values are KWD.

A fully discounted non-empty part can be zero. Require explicit zero-value settlement and an invoice without fabricated payments.

## 9. Equal split

Require an integer `n >= 2`. Require `P >= n` in minor units.

Each part receives the exact financial quantity `Q_l / n` of every billable source line. Store its reduced fraction.

### Payable allocation

Use one cursor starting at the first numbered part.

Process each original line in stable ID order. Within a line, process the discounted net amount, included components and exclusive components in stable component order. Use the original component identity and accepted ordering to break ties.

Process the original tip after the lines. Include accepted charge contributions in a fixed position when available.

For each nonnegative contribution `C`:

```text
base = C div n
r = C mod n
```

Give `base` to every part.

Give one additional unit to each of the next `r` parts from the cursor, wrapping around the ordered parts.

Advance the cursor by `r` positions.

Use the same cursor across all payable contributions.

### Discounts and gross

Allocate each accepted source discount separately across equal shares. Give indivisible remainder units to the first applicable part numbers.

For each source line and part:

```text
B_li = N_li + sum(I_lik)
G_li = B_li + D_li
linePayable_li = B_li + sum(E_lik)
```

A discount does not advance the payable cursor.

The reconstructed gross is the authoritative allocated gross. Never derive equal invoice totals from independently rounded quantities multiplied by unit price.

### Proof

Each contribution satisfies `C = n × base + r`.

Its allocated shares sum to `C`. Every remainder unit is assigned exactly once.

Across contributions, all remainder units form one uninterrupted sequence over ascending part numbers.

Every complete cycle gives one unit to every part. The remaining incomplete cycle gives one unit to the first parts.

Therefore each part receives:

```text
P_i = (P div n) + 1 when its position <= P mod n
P_i = P div n otherwise
```

The largest and smallest parts differ by at most one minor unit.

Every original net amount, included tax, exclusive tax, discount and tip is conserved independently. Restoring gross preserves `sum(G_li) = G_l`.

### Examples

| Original | Parts | Result |
|---|---:|---|
| KWD 10.000 | 3 | 3.334, 3.333, 3.333 |
| AED 10.00 | 3 | 3.34, 3.33, 3.33 |
| KWD 0.003 | 3 | 0.001, 0.001, 0.001 |
| KWD 0.002 | 3 | Reject |
| Three contributions of one minor unit | 3 | 1, 1, 1 minor units |

Payment order and display sorting cannot change the stored result.

## 10. Quantity and cost conservation

The exact quantity is authoritative for financial shares. The inventory projection is authoritative for finite stock movements.

For a source line with `M` inventory ticks and ordered exact cumulative quantities `C_i`, calculate:

```text
postedThrough_i = floor(M × C_i / Q_l)
postingTicks_i = postedThrough_i - postedThrough_(i-1)
```

Start with zero posted ticks.

Use the existing product precision. One tick is `0.001` where thousandths are permitted. Use whole-unit ticks for indivisible stock.

For a quantity of one shared three ways at scale 3:

| Part | Exact share | Posting quantity |
|---|---|---:|
| 1 | 1/3 | 0.333 |
| 2 | 1/3 | 0.333 |
| 3 | 1/3 | 0.334 |

For a whole-unit-only source, the same projection produces zero, zero and one physical unit. The financial shares remain thirds.

The final cumulative quantity equals `Q_l`. The telescoping sum of assigned ticks equals `M`.

Use the existing tracked-product writer with these finite posting quantities. Skip zero stock movements. Never omit a positive financial share because its posting quantity is zero.

Establish the source's applicable cost once under inventory locks before the first affected sale. Allocate that exact monetary cost across shares. Preserve the resulting cost evidence through later settlements.

Keep serial references unique. Preserve original whole-unit ownership and validate serial availability once. Never duplicate a serial across financial shares. Refuse an unrepresentable serial assignment before accepting payment.

Do not repeat gift-card product issuance or any other per-unit side effect for fractional financial shares.

Prioritize original stock and warehouse ownership. Validate the same branch and source warehouse across the relevant allocations.

### Returns

For a return, calculate the difference between cumulative permitted return quantities before and after the request.

Use the original part's posting ticks and cost as maximums. Preserve the exact rational returned quantity separately. Assign the final remaining ticks and cost on the last eligible return.

Total restored stock and cost cannot exceed the corresponding original movements. A zero-tick share never restores another guest's inventory allocation.

Recipe stock remains attached to original order completion. A financial return cannot execute recipe deduction again.

## 11. Editing and redistribution

### Before settlement

Permit complete replacement or undo with the exact current version and no unresolved collection.

A replacement validates all source quantities and recomputes all financial components against the frozen accepted bill. Preserve identifiers for retained parts. Assign new UUIDs to new parts.

Write previous and new allocation evidence through `logActivityTx`.

Undo removes the current unpaid allocation and clears split metadata. It preserves the original order, customer, server, prices, adjustments, kitchen work and activity history.

An underlying bill change requires undo first.

### After settlement

Freeze every issued part. Freeze original order contents and adjustments after the first settlement, including zero and on-account settlement.

Under Q4 working default A:

1. Require `manageSales` and the existing restaurant and financial authority.
2. Lock the order and all current parts.
3. Reject unresolved payment attempts.
4. Select every unpaid part and sum its exact source quantities, posting ticks, allocated costs and financial components.
5. Replace those parts with one `remaining` allocation.
6. Allow settlement of that balance or re-splitting by an eligible mode.
7. Keep paid parts, original invoices, tender history and snapshots unchanged.
8. Record before and after evidence for both operations.

A remaining quantity inherited from an equal split can contain a fraction. Permit moving the exact inherited remainder as one share. Ordinary item moves still respect original item precision.

Re-splitting uses the remaining source components as its fixed input. Never recalculate the original discount, tax, original tip or cost already allocated to settled invoices.

If an inherited residual component has no remaining positive weight after rounding, retain it with its source residual share. Preserve the exact source component. Never transfer it to an unrelated line or a paid part.

Keep settled part numbers unchanged. Assign available numbers to replacement parts in ascending order. Preserve historical number and count on each issued invoice. Identify the current allocation separately when numbering becomes sparse.

### Conservation after redistribution

Let `S` be settled parts and `U` be unpaid parts.

For every original component or quantity `X`:

```text
X = sum(X_i for i in S) + sum(X_i for i in U)
```

Redistribution preserves the first sum and partitions only the second. The equality remains true after any accepted redistribution.

## 12. Settlement equations

For each part `i`:

```text
A_i = allocated original payable
H_i = additional part tip
L_i = accepted part loyalty reduction
V_i = A_i + H_i - L_i
```

`V_i` is the issued invoice amount. Apply existing loyalty eligibility and maximum rules before accepting it.

For a fully allocated bill:

```text
sum(A_i) = P
sum(V_i) + sum(L_i) = P + sum(H_i)
```

Store credit and gift-card redemption pay an obligation. They do not reduce the original allocated amount.

An authorized receivable covers its accepted invoice obligation without creating a collection.

Actual money applied, eligible credit and authorized receivable must cover the invoice exactly after change and credited excess are separated.

The outstanding table amount is:

```text
remaining = sum(A_i for current parts without an original sale)
```

A later collection or return changes invoice history. It never changes this equation.

## 13. Lifecycle

| Current state | Accepted operation | Result |
|---|---|---|
| Saved unpaid unsplit | Confirm allocation | Split unpaid. Original bill preserved. |
| Split unpaid | Replace allocation | New confirmed allocation and version. |
| Split unpaid | Undo | Original unpaid bill. |
| Split unpaid | Protect external attempt | Collection pending. Conflicting actions blocked. |
| Collection pending | Verified decline or failure | Unpaid allocation restored. |
| Collection pending | Verified successful settlement | One original sale. Protection resolved. |
| Split unpaid | First successful settlement | Original outstanding kitchen quantities submitted. Part settled. |
| Partly settled | Settle another part | Fewer unpaid parts. Table retained. |
| Partly settled | Authorized Q4 merge | One remaining balance. Issued invoices unchanged. |
| Remaining balance | Authorized Q4 re-split | New unpaid partition. |
| Last part accepted | Final settlement | Financially complete. Kitchen departure applied. |
| Financially complete | Interrupted completion | Paid and awaiting completion. Table retained. |
| Paid and awaiting completion | Verified linked completion | Completed once. Recipe and table actions applied once. |
| Completed | Repeated completion | Existing result. No additional effects. |
| Any issued invoice | Authorized return | Linked return. Original settlement state preserved. |

An electronic attempt must never be converted automatically into a new collection after an unknown response.

## 14. Transaction boundaries

Follow station 5.0's actual merged lock hierarchy.

1. Authenticate and authorize the current tenant user and operation.
2. Resolve membership and idempotency.
3. Resolve and lock the applicable collection opening before the restaurant parent.
4. Lock the scoped restaurant order.
5. Lock affected current parts, original lines, table, kitchen rows and allocations in stable order.
6. Verify version, financial state, branch ancestry and pending payment protection.
7. Acquire existing customer, balance, gift-card, product and inventory locks in the financial writer's established order.
8. Revalidate all affected balances and allocation evidence.
9. Submit kitchen work where required.
10. Reserve the normal invoice number immediately before sale insertion under the existing counter ordering.
11. Persist the financial records, original association, stock, posting, audit and command result.
12. Apply final kitchen departure and any in-transaction completion.
13. Abort the entire operation on failure.
14. Publish deferred effects after commit.

Do not hold SQL locks while waiting for a payment provider or browser input.

Use the original sale lock and existing return lock hierarchy for returns. Avoid introducing an inverse lock order between restaurant operations and financial returns.

## 15. Audit and visibility

Use `logActivityTx` from `src/lib/utils/activity-log.ts` and existing supported activity actions.

Record the order as the entity and the precise split operation in metadata.

Include:

- Tenant, branch, actor and database confirmation time.
- Original order and affected part IDs.
- Mode and part numbers.
- Previous and new quantities, components and amounts for allocation changes.
- Attempt and recovery disposition.
- Opening and invoice or return IDs where applicable.
- Completion and automatic batch identity where applicable.

Keep protected financial details out of public broadcasts and logs. Require scoped reads of the detailed activity history.

A failed audit aborts the corresponding mutation. Replaying a successful command does not append another success event.

Publish authorized change identities after commit. Rehydrate the current state on notification, reconnect and station 5.0's periodic reconciliation.

## 16. Migration and lifecycle integrity

Create one PM-numbered `drizzle/NNNN_restaurant_bill_split.sql` migration and its journal entry.

- Confirm the actual merged 5.0 schema and index names.
- Use the next contiguous PM-assigned number and a strictly later journal `when`.
- Do not edit applied migrations.
- Do not include `BEGIN` or `COMMIT`.
- Add nullable extension columns and the two new tables.
- Validate existing order and sale relationships before replacing uniqueness.
- Preserve every existing unsplit sale and restaurant order.
- Do not backfill historical allocations.
- Add the composite unique keys required by the foreign keys.
- Install replacement indexes and checks within the migration transaction.
- Update `src/lib/db/schema.ts` and applicable schema coverage tests.

### Ownership and deletion

| Relationship | Deletion behaviour |
|---|---|
| Each new table to `tenants` | Direct `ON DELETE CASCADE`. |
| Part to restaurant order | Tenant and branch-qualified ownership cascade. |
| Part line to part | Qualified ownership cascade. |
| Part line to original restaurant line | Qualified ownership cascade. Protect ordinary source deletion through order guards and financial references. |
| Original sale to part | Tenant, branch and order-qualified `NO ACTION DEFERRABLE INITIALLY DEFERRED`. |
| Sale item to part line | Tenant-qualified `NO ACTION DEFERRABLE INITIALLY DEFERRED`. |
| Order to automatic batch | Qualified nullable reference. Permit clearing the batch pointer during lifecycle deletion. |

Validate every affected tenant user, opening, sale and financial reference using compatible existing keys and deletion order.

Retain the existing financial ownership of sales and sale items. Never cascade an ordinary restaurant deletion into financial documents.

Leave `src/lib/billing/delete-tenant.ts` unchanged.

### RLS

Enable and force RLS on both new tables.

Use the tenant policy pattern from existing migrations:

```sql
tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
```

Apply it to `USING` and `WITH CHECK`.

Add the restrictive branch policy for `app_user`:

```sql
pospay_branch_scope_all()
OR branch_id = ANY (pospay_branch_scope_ids())
```

Use both read and write checks. Grant only the operations needed by the application.

All operational SQL must also filter `tenant_id` explicitly and enforce current branch scope.

### Migration verification

Run migrated PGlite fixtures with two tenants and two branches each.

Verify:

- Correct tenant and branch policy behaviour under `app_user`.
- Rejection of mismatched order, part, line, sale and branch relationships.
- Unsplit sale uniqueness and independent part invoice uniqueness.
- Successful upgrade with existing unsplit orders and sales.
- Failed migration on contradictory legacy relationships without partial changes.
- Current allocation deletion during unpaid undo.
- Protection of issued invoice relationships.
- Successful deletion through unchanged `cascadeDeleteTenant` using station 5.0's supported fixture without POS shifts or profiles.
- Preservation of the other tenant and its financial records.

Test opening-linked settlement separately. Preserve the existing independent company-deletion limitations identified by station 5.0.
