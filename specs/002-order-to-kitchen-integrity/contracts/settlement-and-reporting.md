# Settlement, receipt and reporting interface contract

The [restaurant order contract](restaurant-orders.md) defines command validation, stale checks, authorization and intent recovery.

The [kitchen contract](kitchen.md) defines preparation, visibility and reconciliation.

The [data model](../data-model.md) defines accepted bill amounts, allocation rules and sale snapshots.

## Shared settlement preconditions

PR 1 depends on the payments lead's actual merged B9 implementation.

Require both payments-owned corrections before integration:

- Fix (a), tracked product-stock and GL parity for drawer completion, with the passing POS-versus-drawer comparison.
- Fix (b), correct linked-sale tip recovery, including inclusive-tax and loyalty cases.

The inspected cash-only drawer writer does not satisfy this prerequisite.

Both settlement entry points follow the same restaurant integrity rules.

1. Authenticate the tenant user and current membership.
2. Require applicable restaurant and financial permissions. Preserve merged B9 authorization.
3. Resolve the existing station 1.10 reservation and authorized replay.
4. Resolve the opening, register, branch, warehouse and customer through the applicable financial writer.
5. Preserve the existing lock hierarchy. Lock the scoped restaurant order before accepting financial contents.
6. Resolve sale links before permitting a new payment.
7. Require a non-empty unpaid invoiceable bill and exact confirmed version.
8. Require a table for dine-in. Takeaway and delivery remain table-free.
9. Derive the complete financial projection from accepted stored lines.
10. Compare submitted contents and total with that projection.
11. Submit every outstanding quantity through the shared operation using the current transaction.
12. Record the existing writer's financial effects and accepted snapshots.
13. Apply Q1 kitchen visibility inside the payment transaction.
14. Complete the order through the applicable existing completion path.

A failure before transaction commit rolls back the entire transaction, including the automatic batch and successful idempotency result.

A POS sale already committed before interrupted restaurant completion remains paid. Recover its original sale.

Release a table only when the order completes, is cancelled or loses its final billable quantity. Apply FR-035a to every release.

## Exact restaurant sale calculation

Both writers use the accepted-bill calculation in `src/lib/pos/restaurant-bill.ts`.

### Calculation

1. Select the locked positive order lines.
2. Match the complete accepted identity set.
3. Calculate each modifier-inclusive amount using stored unit price and quantity.
4. Calculate subtotal with `sumMoney`.
5. Calculate the authorized header discount exactly.
6. Sort eligible lines by stable order-line UUID.
7. Call `allocateDiscount(lineTotals, discount, currency)` from `@/lib/money`.
8. Subtract each returned share from its corresponding line amount.
9. Resolve tenant-qualified tax templates and customer exemption.
10. Call the existing tax modules' exact-text calculation path for inclusive and exclusive taxes half-up per discounted line.
11. Sum exact tax components.
12. Apply existing tip, loyalty and payment rules using exact accepted inputs.

Under K1, store monetary columns at numeric scale 3. Round each amount to its supported currency's minor unit.

### Shared allocation contract

Implement `allocateDiscount(lineTotals, discount, currency)` once in `src/lib/money/money.ts`.

Export it through `@/lib/money`.

| Argument | Meaning |
|---|---|
| `lineTotals` | Ordered nonnegative monetary amounts eligible for the header discount. |
| `discount` | Exact validated monetary discount already calculated by the caller. |
| `currency` | Supported GCC currency determining the minor-unit scale. |

Use the existing `allocate(discount, lineTotals, currency)` implementation for largest-remainder distribution.

Return one exact share in input order for every line.

Require shares to sum to the discount. No share can be negative or exceed its line amount.

Handle zero discounts, full discounts, zero-valued lines and all-zero totals explicitly.

The helper contains no restaurant, tax or payment logic. Eligibility and stable ordering belong to the caller.

### Tax calculation

Use the exact-text result path in `src/lib/utils/tax-template.ts` and `src/lib/utils/tax-recalculate.ts`.

Preserve existing tax-template resolution and calculation policies.

Calculate tax on discounted line amounts. Extract included taxes under the existing inclusive rules. Calculate exclusive components on the applicable net.

Preserve component accounts, inclusion flags and exact amounts. Sum the exclusive components separately.

Add only exclusive tax to payable.

An exempt customer produces zero applicable tax.

Keep all monetary results as exact decimal text and bigint minor units throughout restaurant calculation and persistence.

Preserve the public result shapes and behaviour of existing numeric tax-helper callers.

### Persistence

Both writers persist server-derived sale-line amounts, accepted prices, applicable discounts, tax amounts, rates, template references and tax breakdowns.

Apply [Server-derived sale lines](../data-model.md#server-derived-sale-lines) and [Service snapshots](../data-model.md#service-snapshots).

Preserve the existing financial meaning of sale line totals and header discounts. Apply the header discount once.

The exact allocated share supplies each line's tax basis. It cannot become a second independent discount.

Client-computed tax, discount and tax-template values are never persisted for restaurant sales.

The submitted total is comparison evidence only.

Reject a one-fils difference. Reject different items, quantities, prices, instructions or performer shares even when the grand total matches.

### Required PR 1 regressions

Run the allocation and exact-text tax tests before implementation. Run restaurant financial regressions before changing the applicable settlement behaviour.

| Fixture | Required result |
|---|---|
| Unequal remainder shares | Distribute remaining minor units in descending remainder order. |
| KWD 0.001 discount across three equal lines | Allocate exactly one fils using stable identity order. |
| AED 0.01 discount across three equal lines | Allocate exactly one hundredth using stable identity order. |
| Zero discount | Return a correctly scaled zero share per line. |
| Discount equal to subtotal | Return each line's full amount. |
| All-zero lines | Accept zero discount and reject a positive discount. |
| Exact-text tax result | Every monetary line, component and aggregate amount remains exact text. |
| Existing tax callers | Preserve previously supported response shapes and calculations. |
| One-fils total discrepancy | Reject settlement without financial or kitchen effects. |
| Reordered submitted array | Produce the same accepted allocation. |
| Mixed inclusive and exclusive tax | Calculate discounted lines independently. Add only exclusive tax to payable. |
| Exempt customer | Persist zero applicable tax and the correct payable amount. |
| Different lines with equal grand total | Reject substituted contents. |
| Manipulated client line tax or discount | Never persist manipulated values. Reject inconsistent submitted financial representations. |
| Menu price changed after ringing | Charge the stored accepted price through both writers. |
| Linked sale with inclusive tax, loyalty and tip | Preserve the accepted tip and original financial result during recovery. |

Capture the original incorrect monetary result before implementing the correction.

## POS payment

`POST /api/sales`

### Permission and restaurant association

Require existing `createSales` and applicable restaurant management access.

Preserve branch, profile, credit, shift, tender, stock and accounting requirements.

Determine restaurant business context from authenticated company and validated POS data.

For a new restaurant-mode POS sale of `dine_in`, `takeaway` or `delivery`, require `restaurantOrderId`.

Require the supplied order type to agree with the locked order.

A missing client type cannot disable the association requirement. A generic held-sale identity cannot replace the restaurant bill.

Reject an applicable restaurant checkout that lost its association.

Preserve supported non-restaurant sales and return operations.

### Request

Retain existing payment and tender structures. Validate restaurant monetary values as exact decimal text before generic coercion.

| Field | Rule |
|---|---|
| `restaurantOrderId` | Required accepted restaurant order UUID. |
| `orderType` | Accepted restaurant service type. |
| `expectedUpdatedAt` | Current confirmed order version. |
| `cartItems[].restaurantOrderItemId` | Stable accepted restaurant line UUID. |
| `cartItems[].itemId`, `quantity`, `unitPrice`, `total` | Must agree with the accepted stored line. |
| `cartItems[].modifiers`, `notes` | Accepted selections and preparation instructions. |
| `cartItems[].performers` | Existing normalized performer shares. |
| `customerId` | Must agree with the accepted customer when present. |
| `subtotal`, `discount`, `discountType`, `discountReason`, `tax`, `tipAmount`, `total` | Applicable submitted evidence checked against the exact calculation. |
| `payments` | Existing tender array and validated references. |
| `posOpeningEntryId` | Existing collection opening. |

Preserve supported credit, loyalty, gift-card, warehouse, cost-centre and tender fields.

Finish or recover outstanding restaurant mutations before constructing payment. An unsuccessful first save cannot become an unassociated sale.

### Stored price validation

Match every submitted line to one positive accepted restaurant line.

Reject duplicates, omissions, substitutions, swapped instructions, changed performers and quantity or monetary differences.

The accepted stored price is authoritative. Current catalogue price and active-selection checks belong to addition or applicable edit.

Preserve current authority, profile restrictions unrelated to repricing, staff eligibility, tender rules and stock availability.

Use accepted modifier prices once.

Preserve `resolveSalePosProfileRules`, `resolveCartLinePrices` and `checkPosProfileRules` behaviour for unrelated sales.

A changed menu price or deactivated modifier cannot alter an unchanged accepted restaurant bill.

### Response

Return the existing successful sale response with its top-level `id` and linked `restaurantOrderId`.

Include the confirmed restaurant state and any automatic batch identity required by the caller.

A KWD 4.500 bill settled with cash `2.000` and card `2.500` produces one sale and two accepted payments.

If subsequent restaurant completion is interrupted, identify the bill as paid and awaiting completion. Keep its table occupied.

### Errors

- 400 for missing mandatory association, missing dine-in table, invalid monetary input or unsupported payment structure.
- 403 for an unauthorized restaurant or payment action.
- 404 for missing or concealed orders, sales or references.
- 409 for stale state, bill mismatch, incompatible settlement or an existing invoice under another payment key.
- Existing shift, credit, inventory and accounting failures retain established responses.
- Failed automatic submission records no settlement effect.

### Idempotency and pre-deployment attempts

Preserve `sale.create`, `hashRequest('POST /api/sales', {}, ...)`, normalized performers, membership checks and operation branch.

Include new accepted restaurant fields in current fingerprints.

Preserve the previously normalized shape of a pre-deployment request. Do not add new restaurant defaults before calculating its original fingerprint.

A recorded checkout attempt retains its endpoint, original body and key. Absent method metadata means POST.

- A recorded authorized successful reservation replays before new-write restaurant requirements.
- A previously accepted sale with incomplete restaurant completion is recovered against the verified original sale.
- An uncommitted old attempt that cannot satisfy the new association or full-bill requirements is refused.
- Preserve the original attempt for review when its outcome is unresolved.
- Never manufacture another order or silently mint a replacement payment key.

An identical authorized retry returns the original sale. A different key against an invoiced order retains existing conflict protection.

Implement and test this compatibility before the first changed sale writer ships in PR 1.

### Realtime

Flush existing financial effects after commit.

Schedule at most one kitchen creation for an automatic batch. Publish updates for prior ticket departure and paid projections.

Refresh the authorized restaurant order.

A replay emits no additional preparation, payment, stock or accounting effects.

A committed automatic batch survives interrupted publication and is recovered by persisted reconciliation.

## Completion from Orders

`PUT /api/restaurant-orders/{id}`

**Permission.** Existing `manageRestaurantOrders` and the financial authorization of the payments lead's merged B9 path.

**Request.** `status: "completed"`, `expectedUpdatedAt` and the actual accepted B9 tender fields.

The drawer displays the confirmed restaurant bill and applicable payment inputs.

Use the merged B9 writer and tender contract. The inspected hard-coded cash implementation is an external integration hold.

**Validation.** Require a closed, unpaid, non-empty order for a new invoice.

Resolve collection opening and branch through the existing writer.

Calculate the same exact accepted financial projection used by POS. Validate any submitted financial representation.

Call the shared submission operation inside the drawer transaction before financial writes.

Write accepted snapshots and apply Q1 kitchen visibility.

Complete the order and release its matching table through FR-035a.

**Response.** 200 with completed order, accepted sale ID, confirmed totals and automatic batch identity when applicable.

**Errors.** Common settlement failures. A failed automatic send leaves a closed bill closed, unpaid and unchanged.

**Idempotency.** Use the existing station 1.10 wrapper. Resolve sale association under lock. Reuse a verified POS sale when completing an already paid order.

**Realtime.** Publish existing sale effects, restaurant state, affected kitchen tickets and actual table release after commit. Apply the same at-most-once creation rule to automatic batches.

## Financial ownership and parity gate

Payments owns B9, drawer tracked-product stock and GL parity, and correct linked-sale tip recovery.

Station 5.0 supplies exact restaurant calculations, complete accepted-bill validation, transaction-bound submission and receipt snapshots.

Keep the financial writers' existing tender, drawer, inventory, recipe, customer balance and GL responsibilities.

**PR 1 gate.** Require the merged payments fixes and passing comparison before integration. Repeat the comparison after both restaurant writers are integrated.

| Effect | Required comparison |
|---|---|
| Sale | One accepted sale with the same billable quantities, exact totals and association. |
| Sale items | Same accepted identity, unit prices, exact discount allocation and applicable taxes. |
| Tenders | Same methods and amounts for equivalent accepted input. |
| Drawer | Same collection attribution and expected cash. |
| Product stock | Same deduction of tracked sale items exactly once. |
| Recipe stock | Same applicable ingredient deduction exactly once after completion. |
| Customer balance | Same existing credit, balance and overpayment treatment. |
| GL | Same applicable balanced financial effect under equivalent accounting configuration. |
| Tip recovery | Original accepted tip survives linked completion under inclusive, exclusive and mixed tax, with and without loyalty redemption. |

Use separate equivalent fixtures. Normalize generated document IDs.

Run the persistence comparison on PGlite.

Under K2, race both settlement entry points on the same closed unpaid order using independent disposable local PostgreSQL connections. Exercise each writer as winner. Require one sale and one set of financial effects after recovery.

Use the accepted result supplied by the payments-owned tip correction. Do not implement a competing reconstruction formula.

Generic retail discount allocation and numeric schema coercion remain payments-owned. Restaurant settlement uses the shared exact allocator and exact-text tax path in PR 1.

PR 2 has no separate payments gate.

## Linked-sale recovery

`PUT /api/restaurant-orders/{id}`

**Request.**

```json
{
  "status": "completed",
  "skipSaleCreation": true,
  "saleId": "40000000-0000-4000-8000-000000000001"
}
```

Preserve `runPostSaleSteps` recovery behaviour.

Supply the confirmed post-payment order version when available. An obsolete pre-payment version cannot invalidate an authorized replay of an already completed linked operation.

**Permission.** Existing authorized restaurant completion access. Require current tenant, branch and sale visibility.

**Validation.** Verify the relationship between the order and sale under lock.

A caller cannot complete an unrelated order by naming another valid sale.

Preserve the linked completion exception from `open`. Preserve completion of a closed bill with an existing verified sale when `skipSaleCreation` was omitted.

**Processing.**

- Create no new invoice, tender or batch.
- Reuse the original financial result and accepted inputs.
- Preserve the accepted tip using the payments-owned correction.
- Preserve completed sale snapshots.
- Complete outstanding restaurant effects exactly once.
- Use positive billable quantities for recipe consumption.
- Finish applicable legacy baseline and Q1 visibility work.
- Release only the table still owned by the bill.
- Restore `reserved` when the same tenant and table have a pending or confirmed reservation for the current business date. Otherwise restore `available`.

**Response.** 200 with completed order and original sale ID.

A repeated confirmed completion returns the original state without repeated financial effects.

**Errors.** 404 for concealed resources. 409 for contradictory links or unrelated terminal states.

An interrupted completion leaves:

- A verified paid bill awaiting completion.
- Existing sale and payment records.
- Financial editing, cancellation and collection disabled.
- The matching table still occupied.
- Kitchen visibility already governed by Q1.

**Idempotency.** Retain the exact recovery request and link-based guard. A new collection opening is unnecessary.

**Realtime.** Publish committed completion and table changes. Never re-announce the original automatic batch.

## Q1 atomic submission and kitchen visibility

Pass the current financial transaction to the shared submission function.

Do not call the standalone HTTP send route or start an independent transaction.

| State at payment | Required result |
|---|---|
| No outstanding quantities | No new kitchen batch. |
| One or more held quantities | One batch containing every outstanding quantity. |
| Submission fails | Roll back settlement, kitchen work and reservation. |
| A subsequent financial write fails | Roll back automatic submission and all financial changes. |
| Earlier dine-in batches | Record departure without changing preparation statuses. |
| Automatic dine-in settlement batch | Keep active and paid until bumped or fully served. |
| Takeaway or delivery | Keep remaining work visible and paid until bumped or fully served. |
| Unacknowledged withdrawal | Preserve the notice independently. |
| Legacy work already completed or cancelled before migration | Exclude through the active query without historical visibility writes. |
| Running legacy bill settled after migration | Freeze its operational baseline and apply the same Q1 rules as new work. |

Use the automatic batch's exact ID when excluding it from earlier dine-in departure updates.

A rejected automatic send leaves zero additional sale rows, sale items, payments, cash movements, balance changes, stock deductions, recipe movements, GL postings, batches or creation publications.

These integrations and their rollback tests are mandatory in PR 1.

## Receipt and reprint

`GET /api/sales/{id}`

**Permission.** Existing authenticated sale-detail access with current tenant and branch checks.

Validate the sale before reading restaurant snapshots. Qualify sale and child queries explicitly by tenant.

**Request.** Validated sale UUID.

**Response.** Preserve existing sale fields. Return the accepted restaurant order number, service type, optional original table and assigned server.

Return accepted modifiers, notes and restaurant line identity on each applicable sale item.

The original sale transaction captures these snapshots in PR 1. PR 3 adds the complete receipt projection and presentation.

Keep accepted sold quantity, unit price and line total. Modifier descriptions are informational.

For Beef Burger at KWD 2.750 with Extra cheese at KWD 0.250, the receipt shows KWD 3.000 as the unit price.

Preserve payment, discount, tax, total and change information. Apply no additional modifier charge or repeated discount.

**Errors.** Missing or concealed sales return 404. A failed read displays a localized print failure. Never print an unrelated current cart as a fallback.

**Idempotency.** Read only. Reprinting creates no financial or kitchen effect.

**Realtime.** None emitted.

`printReceiptForSale` renders escaped inline HTML through `quickPrint`.

Preserve `58mm`, `80mm` and `A4` mappings, existing receipt options, language and direction.

A later table reassignment, server rename, modifier deactivation or menu change cannot alter a reprint.

Historical sales without snapshots retain original financial values and omit missing service details.

## Sent-item void aggregate

Query `restaurant_order_item_voids` directly in tenant context.

Qualify the actor association and apply authorized branch predicates before grouping.

Group allocation rows by correction, original restaurant line and actor. Sum withdrawn quantities and values. Count each logical group once.

Use the modifier-inclusive accepted price at withdrawal, before header discount and tax.

When an authorized price change occurred earlier, use its resulting stored price. Read immutable `restaurant_order_item_voids.unit_price` and `restaurant_order_item_voids.value` snapshots for reporting.

A price-change activity alone contributes no withdrawal count or value.

Then group by user. Keep distinct identities when display names coincide.

Return:

- `sentItemVoidsByUser`
- `sentItemVoidCount`
- `sentItemVoidValue`

Illustrative daily response:

```json
{
  "sentItemVoidsByUser": [
    {
      "userId": "50000000-0000-4000-8000-000000000001",
      "userName": "Cashier A",
      "count": 1,
      "value": "0.250"
    },
    {
      "userId": "50000000-0000-4000-8000-000000000002",
      "userName": "Cashier B",
      "count": 1,
      "value": "3.000"
    },
    {
      "userId": "50000000-0000-4000-8000-000000000003",
      "userName": "Waiter",
      "count": 1,
      "value": "1.000"
    }
  ],
  "sentItemVoidCount": 3,
  "sentItemVoidValue": "4.250"
}
```

Return an empty array, zero count and zero monetary text when no qualifying withdrawal exists.

Do not join through tenders, eventual sales or closing rows.

Preserve existing sales, returns, stock, cash, variance and accounting totals.

### Shift attribution

Resolve the scoped restaurant order's actual branch.

Call `findOpenShiftOfCashier(tx, tenantId, actorUserId, billBranchId)` before locking the bill. Recheck the branch after locking.

Only the actual actor's matching open shift qualifies.

An opening from another branch cannot receive the withdrawal, even if it opened more recently.

Where multiple openings match, preserve the helper's existing deterministic opening-time and ID ordering.

Store the opening ID on each accepted withdrawal allocation. Store null when no applicable opening exists.

The original cashier, server, order creator and eventual payer have no effect on attribution.

The request cannot choose another user's opening.

### Shift-close preview and historical opening detail

`GET /api/pos-opening-entries/{id}`

**Permission.** Existing authentication and branch visibility using `visibleRow(scopeOf(session), entry)`.

Opening detail does not require `managePOS` or `manageSales`.

Apply the tenant predicate before loading the opening and every tenant-owned child.

The opening list retains the existing effective `manageSales` check. Without it, users list only their own openings.

A same-branch colleague who can already read opening cash details receives the corresponding void section through the detail endpoint. That access alone does not permit closing the opening.

**Request.** Validated opening UUID.

**Response.** Existing opening detail and `calculatedTotals`, with the void aggregate alongside the applicable cash figures.

Filter by the immutable opening stamp. For a closed opening, use the applicable active non-cancelled closing and cutoff.

Preserve historical results through cancellation and reclose.

**Errors.** Existing authorization and missing-opening failures. A failed aggregate read produces a visible failure. Never display it as zero.

**Idempotency.** Read only.

**Realtime.** Refresh visible preview on authorized restaurant withdrawal and opening changes. Preserve cash-count input during refresh.

### Final shift close

`POST /api/pos-opening-entries/{id}/close`

**Permission.** Preserve existing checks.

- `requirePermission(session, 'createSales')`.
- Visible tenant and branch opening.
- Opening still open under its existing `FOR UPDATE` lock.
- Supplied POS profile, when present, matches the opening's register.
- `openingEntry.userId === session.user.id`, or current role is `owner` or `manager`.
- Existing quota, accounting and branch-write requirements.

`manageSales` alone does not grant colleague-close authority. Add no new `managePOS` requirement.

**Request.** Existing validated close and reconciliation body.

The client cannot submit withdrawal totals.

**Processing.** Calculate the aggregate under the opening lock.

A concurrent withdrawal either commits against the open shift before close or observes the updated opening state. Never attach a later withdrawal to a closed opening.

**Response.** Preserve `success`, `closingEntry`, `reconciliation` and `summary`. Add the withdrawal aggregate under `summary`.

**Errors.** Existing close validation, register, ownership and concurrency failures. B8 remains payments-owned.

**Idempotency.** Preserve existing duplicate-close checks. Reporting creates no independent movement.

**Realtime.** Preserve deferred `pos-shift` updated and `pos-closing` created notifications.

### Daily summary

`GET /api/pos-daily-summary?date={YYYY-MM-DD}&branchId={id}`

**Permission.** Existing `requirePermission(session, 'managePOS')`.

**Request.** Existing validated date and optional branch. Use `resolveBranchFilter` with `scopeOf(session)`.

**Day membership.** Reuse the existing daily-summary bounds.

```text
dayStart = new Date(dateStr + 'T00:00:00')
dayEnd   = new Date(dateStr + 'T23:59:59.999')
```

Apply inclusive bounds to `voided_at`.

Include every authorized withdrawal in that interval, including withdrawals without an opening and withdrawals on subsequently cancelled bills.

An overnight shift's withdrawal belongs to the server-time day of withdrawal.

Preserve the existing trade population, `closing_time` treatment and current handling of cancelled closing entries.

Do not use closing-row joins to establish withdrawal membership.

**Response.** Preserve the trade summary, method reconciliation and shift list. Add the withdrawal aggregate to the response and existing print presentation.

**Errors.** Preserve existing authorization and date validation. Report calculation failure visibly.

**Idempotency.** Read only.

**Realtime.** Preserve `pos-shift` and `pos-closing` subscriptions. Refresh on authorized restaurant withdrawals while the selected reporting date is visible.

Station 2.7 owns the coordinated change to tenant-time membership.

## UI contract

Follow `.agents/skills/ui-sdk/SKILL.md` and `node_modules/@ui-sdk/react/docs/llms.txt`.

Consult relevant component documentation. Search `core.md` by heading and read `rendering.md` when building a new composition.

Convert touched controls to ui-sdk while preserving public props and exports.

Cover `CartPanel`, `TableSelector`, `OrderTypeSelector`, `ModifierPickerModal`, `PerformerPicker`, `OrderDetailDrawer`, `CancellationReasonModal`, payment recovery, kitchen actions, deliveries, `ShiftCloseModal` and daily summary.

Build `RunningBillsModal` using the SDK's dialog, field, button and selection behaviours.

Use matching Arabic and English translations for every new label, confirmation, pending state, failure, paid recovery, reason prompt, withdrawal notice, empty send, bulk result and report field.

Use Latin digits, Gregorian dates and tenant display settings.

Check 390, 820, 1024 and 1440 px in both directions.

Below 1024 px, targets must measure at least 44 × 44 px.

Phone tables retain all columns, use smaller text than larger screens and scroll horizontally within their own containers when necessary. Never convert them to cards.

No page scrolls horizontally.
