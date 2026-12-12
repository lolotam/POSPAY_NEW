# Settlement, receipt and reporting interface contract

The [restaurant order contract](restaurant-orders.md) defines validation, access and retry handling. The [kitchen contract](kitchen.md) defines ticket visibility and reconciliation.

## Shared settlement preconditions

Apply these checks to both financial entry points.

1. Authenticate the tenant user and current membership.
2. Require the applicable restaurant and financial permissions. Preserve the payments lead's merged B9 authorization.
3. Establish the existing station 1.10 reservation and replay context.
4. Resolve the opening, register, branch, warehouse and customer using the existing financial writer.
5. Preserve the shift-first lock order. Lock the scoped restaurant order before evaluating its billable contents.
6. Resolve existing sale links before authorizing a new payment.
7. Require a non-empty unpaid invoiceable bill and an exact confirmed version for a new settlement.
8. Require a table for dine-in. Takeaway and delivery remain table-free.
9. Validate submitted contents against the accepted stored bill and its applicable adjustments.
10. Send every outstanding quantity through the shared operation using the current transaction.
11. Record the existing financial writer's sale, line snapshots, tenders and effects.
12. Apply Q1 kitchen visibility inside the payment transaction. Retain the appropriate restaurant completion path.

Any failure before commit aborts the whole settlement attempt, including its automatic kitchen submission.

## POS payment

`POST /api/sales`

### Permission and restaurant association

Require the existing `createSales` permission and the applicable restaurant-order management access for a linked bill. Preserve branch, profile, credit, shift, tender, stock and accounting requirements.

Determine restaurant business context from the authenticated company and validated POS operation. Extend the POS sale input to carry the applicable restaurant `orderType` and confirmed order reference.

For a new restaurant-mode POS checkout of `dine_in`, `takeaway` or `delivery`, require `restaurantOrderId`. Require the submitted type to agree with the locked order.

Do not trust a client omission of the type or restaurant identifier to disable the association requirement. Reject an ordinary restaurant POS checkout that has lost its bill. A supplied generic held-sale identity cannot replace the restaurant order.

Preserve supported non-restaurant sale and return operations. Do not introduce a generic conversion from a restaurant bill to a detached held sale.

### Request

Retain the existing sale schema and tender array. For a restaurant sale, validate:

| Field | Rule |
| --- | --- |
| `restaurantOrderId` | Required accepted restaurant order UUID. |
| `orderType` | Accepted restaurant service type. |
| `expectedUpdatedAt` | Version of the current confirmed bill. |
| `cartItems[].restaurantOrderItemId` | Stable accepted restaurant line UUID. |
| `cartItems[].itemId`, `quantity`, `unitPrice`, `total` | Must match the stored bill. |
| `cartItems[].modifiers`, `notes` | Accepted selections and preparation instructions. |
| `cartItems[].performers` | Existing normalized user and basis-point shares. |
| `customerId` | Must agree with the confirmed customer when present. |
| `subtotal`, `discount`, `discountType`, `discountReason`, `tax`, `taxBreakdown`, `tipAmount`, `total` | Existing applicable financial inputs checked against the confirmed calculation. |
| `payments` | Current tender array and supported references. |
| `posOpeningEntryId` | Existing validated collection opening. |

Preserve existing credit, loyalty, gift-card, warehouse, cost-centre and tender fields where applicable.

The POS must finish or recover outstanding restaurant mutations before constructing payment. A failed first save cannot fall through to a normal unassociated sale.

### Stored price validation

Match each submitted line to exactly one positive restaurant line. Reject duplicates, omissions, substitutions, swapped instructions, performer changes and quantity or monetary differences.

Compare the complete line set even when the submitted grand total matches. Reject a one-fils mismatch in the new restaurant comparison.

The stored accepted price is authoritative under Q7. The price and active-selection checks performed during ring or change do not run again against the current menu for an unchanged accepted restaurant line.

Preserve validation of current payment authority, profile restrictions unrelated to re-pricing accepted work, branch membership, staff eligibility, tender rules and stock availability.

Use the stored accepted modifier values. Do not charge an existing modifier twice.

Keep the existing `resolveSalePosProfileRules`, `resolveCartLinePrices` and `checkPosProfileRules` behaviour for unrelated sales. For restaurant bills, supply the accepted line basis to the relevant validation and bypass only the current-menu re-pricing of stored lines.

A catalogue price increase, modifier price change or later deactivation of an accepted modifier must not change the guest's accepted bill.

### Response

Return the existing successful sale response with its top-level `id` and linked `restaurantOrderId`. Include the confirmed restaurant state and any automatically created batch identity needed by the client.

For a KWD 4.500 bill paid with cash `2.000` and card `2.500`, preserve one sale and the two accepted payments.

### Errors

- 400 for a missing mandatory restaurant order association, missing table, invalid input or unsupported payment structure.
- 403 for an unauthorized restaurant or payment action.
- 404 for a missing or concealed order, sale or applicable reference.
- 409 for a stale bill, content mismatch, invalid settlement state or existing invoice under another payment key.
- Existing shift, credit, inventory and accounting errors retain their established responses.
- A failed automatic send returns a visible failure and records no settlement effect.

### Idempotency and pre-deployment attempts

Keep the existing `sale.create` reservation, `hashRequest('POST /api/sales', ...)`, normalized performers, membership checks and operation branch.

Include the new accepted restaurant fields in the current request fingerprint. Preserve the original normalized shape of pending pre-deployment requests. Do not add new defaults to an old request before computing its original fingerprint.

An old stored checkout attempt retains its endpoint, body and key. Missing method metadata means POST.

- A recorded authorized successful reservation replays its original sale response before new-write restaurant checks.
- A previously accepted sale with a pending restaurant completion is recovered against the original link.
- An uncommitted old attempt that cannot satisfy current restaurant association or bill validation is refused as a new write. Preserve the attempt and require review of the confirmed state before a fresh checkout.
- Never synthesize an unrelated restaurant order, silently mint another key or consume an existing restaurant bill twice.

An identical retry returns the original sale. A different payment key against an invoiced order preserves the current 409 protection.

### Realtime

Flush existing financial effects after the outer commit. Publish one kitchen creation when settlement submitted outstanding work. Publish updates for prior ticket departure and paid markers. Refresh the authorized restaurant order.

A replay emits no additional creation, payment, stock or accounting effects.

## Completion from Orders

`PUT /api/restaurant-orders/{id}`

**Permission.** Existing `manageRestaurantOrders` and the financial authorization implemented by the payments lead's merged B9 path.

**Request.** `status: "completed"`, `expectedUpdatedAt` and the accepted B9 tender fields. The drawer displays the confirmed restaurant bill being completed.

Use the actual B9 writer and merged tender contract. Do not recreate the current hard-coded cash implementation or introduce another payment selector.

**Validation.** For a new invoice, require a closed, unpaid, non-empty order. Validate the current bill and any submitted financial representation. Resolve the collection opening and branch through the existing writer.

Use accepted stored prices. Call the same shared submission operation inside the drawer transaction before financial writes. Write the accepted restaurant snapshots and apply Q1 visibility.

**Response.** 200 with the completed order, accepted sale ID, confirmed totals and automatic batch identity when applicable.

**Errors.** Common settlement failures. A failed automatic send leaves an already closed order closed, unpaid and unchanged.

**Idempotency.** Use the existing station 1.10 wrapper. Resolve sale association under lock. Reuse a verified POS sale when the drawer is completing an already paid restaurant order.

**Realtime.** Publish the existing sale effects, restaurant state, affected kitchen tickets and actual table release after commit.

## Financial ownership and parity gate

Q8 assigns the existing drawer product-stock and GL discrepancy to the payments lead. The fix joins B9.

Station 5.0 integrates the transaction-bound submission and restaurant validation into both writers. It does not implement a second sale, product-stock, recipe, customer balance or GL writer.

PR 2 requires a passing PGlite comparison of equivalent confirmed restaurant bills.

| Effect | Expected comparison |
| --- | --- |
| Sale | One accepted sale with the same billable quantities, totals and association. |
| Sale items | Same accepted item identity, ring-time prices and applicable taxes. |
| Tenders | Same methods and amounts under the same payment input. |
| Drawer | Same collected amounts and expected cash, with the applicable opening attribution. |
| Product stock | Same deduction of tracked sale items exactly once. |
| Recipe stock | Same applicable ingredient deductions exactly once after completion. |
| Customer balance | Same existing credit, balance and overpayment treatment. |
| GL | Same applicable balanced financial effect under the same accounting configuration. |

Use separate equivalent fixtures for POS and Orders completion. Compare normalized effects rather than generated UUIDs or invoice numbers.

Race the two entry points on the same closed unpaid order. Exercise each writer as the winner. Preserve one sale and one set of financial effects after recovery.

The existing linked-sale tip reconstruction and floating discount allocation and sale-schema coercion remain payments-owned dependencies. Preserve their current input and output contracts. Do not introduce another reconstruction formula, another allocation policy or an additional floating-point conversion in station 5.0.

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

Preserve the existing `runPostSaleSteps` recovery behaviour. Supply the confirmed post-payment version when available. An old pre-payment version cannot invalidate a verified replay of an already completed linked sale.

**Permission.** Existing authorized restaurant completion access. Require current tenant, branch and sale visibility.

**Validation.** Verify the recorded relationship between the order and sale. A client cannot complete an arbitrary order by supplying another valid sale ID.

Preserve the existing linked completion exception from `open`. Preserve completion of a closed order with an existing verified sale even when the caller omitted `skipSaleCreation`.

**Processing.**

- Never create another invoice, tender or batch.
- Reuse confirmed financial results from the existing writer and recovery path.
- Preserve completed sale snapshots.
- Complete outstanding restaurant effects exactly once.
- Use positive billable quantities for ingredient consumption.
- Release only a table still owned by this order.
- Do not change the financial state through delivery operations.

**Response.** 200 with the completed order and original sale ID. Repeating the confirmed completion returns the original state unchanged.

**Errors.** 404 for concealed resources. 409 for contradictory associations or unrelated terminal states. A failed completion leaves a visible paid bill with financial edits, cancellation and payment disabled.

**Idempotency.** Retain the exact recovery request and link-based guard. No new collection attempt is required.

**Realtime.** Publish committed order and table changes only. Do not re-announce the batch created by the original sale transaction.

## Q1 atomic submission and kitchen visibility

The payment transaction passes its existing transaction handle to the shared submission function. It never calls the send HTTP endpoint or opens an independent tenant transaction.

| State at payment | Required result |
| --- | --- |
| No outstanding quantities | No kitchen creation. |
| One or more held quantities | One batch containing every outstanding quantity. |
| Submission fails | Roll back the settlement, kitchen work and reservation. Preserve the previous confirmed order. |
| A subsequent financial write fails | Roll back the automatic batch and all financial effects. |
| Dine-in, previously submitted batches | Record departure without altering confirmed preparation statuses. |
| Dine-in, batch created in this settlement | Keep it active and paid until bumped or fully served. |
| Takeaway or delivery | Keep remaining active work visible and paid until bumped or fully served. |
| Existing unacknowledged withdrawal | Preserve the outstanding notice independently of ticket departure. |
| Legacy completed or cancelled parent | Exclude its legacy kitchen ticket through the active query. |

Use the exact automatically created batch ID when excluding the current submission from the earlier dine-in departure update.

A rejected automatic send must leave zero additional sale rows, sale items, payments, cash movements, customer balance changes, stock deductions, ingredient movements, ledger postings, kitchen batches or submission events.

These requirements and the rollback test are unconditional PR 1 acceptance criteria.

## Receipt and reprint

`GET /api/sales/{id}`

**Permission.** Existing authorized sale-detail access with tenant and branch checks. Validate the sale before loading its restaurant snapshots. Explicitly qualify sale and child reads by tenant.

**Request.** Validated sale UUID.

**Response.** Preserve existing sale fields. Include accepted restaurant order number, type, optional original table name and assigned server. Include the accepted modifiers and preparation notes for every applicable sale item.

Retain the accepted sold quantity, unit price and line total. Each modifier description is informational.

For Beef Burger at KWD 2.750 with Extra cheese at KWD 0.250, the printed unit price remains KWD 3.000. Preserve original payment, discount, tax, total and change information.

**Errors.** Missing or concealed sales return 404. A failed detail read displays the localized print failure. Never print the current POS cart as a replacement.

**Idempotency.** Read only. Reprint creates no financial or kitchen effect.

**Realtime.** None emitted.

`printReceiptForSale` renders escaped inline HTML through `quickPrint`. Preserve the current `58mm`, `80mm` and `A4` mappings, language, direction and existing receipt options.

Reprinting after a table reuse, server rename, modifier deactivation or menu price change must retain the accepted sale details.

## Sent-item void aggregate

Read `restaurant_order_item_voids` directly in tenant context. Qualify the actor join and filter the authorized branch scope before grouping.

Group the allocation rows by correction, affected restaurant line and actual actor. Sum the allocation quantities and values. Count each resulting logical withdrawal once.

For each affected line, use the original modifier-inclusive unit price before header discount and tax. Calculate with `@/lib/money` and three-decimal half-up rounding.

Then group by user. Preserve distinct user IDs even when two users have the same display name.

Return `sentItemVoidsByUser`, `sentItemVoidCount` and `sentItemVoidValue`.

Illustrative daily result:

```json
{
  "sentItemVoidsByUser": [
    {
      "userId": "50000000-0000-4000-8000-000000000001",
      "userName": "Server A",
      "count": 1,
      "value": "0.250"
    },
    {
      "userId": "50000000-0000-4000-8000-000000000002",
      "userName": "Server B",
      "count": 1,
      "value": "3.000"
    }
  ],
  "sentItemVoidCount": 2,
  "sentItemVoidValue": "3.250"
}
```

Return an empty array, zero count and zero monetary text when no qualifying withdrawal exists.

Do not join through payments, eventual sales or closing rows. Split tenders and repeated closings cannot multiply audit facts.

Preserve the existing sales, returns, stock, cash, variance and accounting totals.

### Shift attribution

Resolve the actual actor's applicable open opening with the existing tenant and branch-aware `findOpenShiftOfCashier` lookup under its opening lock.

Record the opening ID on each accepted withdrawal allocation. Store null when no applicable opening is available. A user with restaurant management permission can still perform a valid Q2 withdrawal.

The request cannot name another user's opening. The original order creator, assigned server, payer and eventual cashier have no effect on attribution.

### Shift-close preview and historical opening detail

`GET /api/pos-opening-entries/{id}`

**Permission.** Preserve the actual opening-detail audience. The existing GET checks authentication and branch visibility through `visibleRow(scopeOf(session), entry)`. It does not require `managePOS` or `manageSales`.

Apply the tenant predicate before loading the opening and its children. An invisible opening returns the same 404 as a missing one.

The opening list retains its existing effective `manageSales` check. Without that permission, list results are restricted to the user's own openings. This list restriction does not introduce a different permission check for the existing cash detail endpoint.

**Request.** Validated opening UUID.

**Response.** Existing opening detail and `calculatedTotals`, with the void aggregate alongside the corresponding cash figures.

Use the stored `pos_opening_entry_id` on the audit facts. For a closed opening, use the existing latest active non-cancelled closing and its cutoff. Preserve historical results through cancellation and reclose without duplicating rows.

A same-branch authorized colleague who can read the existing cash detail sees the corresponding withdrawal section. The same user cannot automatically close the opening.

**Errors.** Existing authorization and missing-opening failures. A failed aggregate read is a visible failure and cannot be displayed as zero.

**Idempotency.** Read only.

**Realtime.** Refresh the visible preview on scoped restaurant withdrawals and opening changes. Preserve entered cash-count fields during refresh.

### Final shift close

`POST /api/pos-opening-entries/{id}/close`

**Permission.** Preserve the existing checks.

- `requirePermission(session, 'createSales')`.
- A visible opening in the authenticated tenant and branch.
- The named opening is still open under its existing `FOR UPDATE` lock.
- The supplied POS profile, when present, matches the opening's register.
- `openingEntry.userId === session.user.id`, or the current role is `owner` or `manager`.
- Existing quota, accounting and branch write requirements remain applicable.

`manageSales` by itself does not grant the ability to close a colleague's opening. No new `managePOS` requirement is added.

**Request.** Existing validated close and reconciliation body. The client cannot submit withdrawal totals.

**Processing.** Compute the same aggregate under the opening lock. A concurrent withdrawal either commits against that open shift before its close or resolves its applicable opening after the state change. Never attach a new withdrawal to an already closed shift.

**Response.** Preserve `success`, `closingEntry`, `reconciliation` and `summary`. Add the aggregate fields under `summary`.

**Errors.** Preserve existing close validation, ownership, register and concurrency errors. B8 remains payments-owned.

**Idempotency.** Preserve the existing close transaction and duplicate-close checks. Reading the aggregate creates no withdrawal or financial movement.

**Realtime.** Preserve existing deferred `pos-shift` updated and `pos-closing` created notifications.

### Daily summary

`GET /api/pos-daily-summary?date={YYYY-MM-DD}&branchId={id}`

**Permission.** Existing `requirePermission(session, 'managePOS')`.

**Request.** Existing validated date and optional branch. Use the same `resolveBranchFilter` call with `scopeOf(session)` as the existing trade report.

**Day membership.** Reuse the exact `dayStart` and `dayEnd` values constructed by the existing daily summary.

```text
dayStart = new Date(dateStr + 'T00:00:00')
dayEnd   = new Date(dateStr + 'T23:59:59.999')
```

Apply the same inclusive bounds to `voided_at`. These are server-time boundaries under Q9.

Include all authorized audit rows in that interval, including withdrawals without an opening and withdrawals belonging to an order that was later cancelled.

A withdrawal from an overnight shift belongs to its audit day in this section. The shift list continues to use its existing closing-time rules. Do not change the trade summary population or add a new active-closing filter.

**Response.** Preserve the current daily summary, per-method reconciliation and shift list. Add the withdrawal aggregate to the response and its existing print presentation.

**Errors.** Existing invalid date, forbidden branch and authorization responses. A report cannot disclose a foreign actor or value.

**Idempotency.** Read only.

**Realtime.** Preserve `pos-shift` and `pos-closing` subscriptions. Refresh relevant scoped restaurant withdrawals while the selected reporting date is visible. Reads emit no change events.

Station 2.7 owns the later coordinated switch to tenant-time reporting boundaries.

## UI contract

Follow the installed ui-sdk skill and `node_modules/@ui-sdk/react/docs/llms.txt`. Consult the relevant component pages. Search `core.md` by heading and read `rendering.md` when a custom composition is required.

Migrate touched controls in `CartPanel`, `TableSelector`, `OrderTypeSelector`, `ModifierPickerModal`, `OrderDetailDrawer`, `CancellationReasonModal`, payment recovery, kitchen actions, delivery actions, `ShiftCloseModal` and daily summary to ui-sdk where supported.

Build `RunningBillsModal` with the SDK's dialog, field, button and selection behaviours. Preserve existing component exports and compatible props. Add the state and callbacks needed for confirmed bills, targeted instruction changes and recovery.

Preserve semantic tables and stable order, line and batch keys. Provide keyboard operation, visible focus, accessible names and focus restoration.

Add matching Arabic and English messages for every new label, confirmation, pending state, failure, paid recovery, reason prompt, withdrawal notice, acknowledgement, empty send, bulk outcome and report field.

Use Latin digits, Gregorian dates and existing tenant time and display formatters. Isolate order numbers and monetary text in RTL layouts. Keep daily report membership under Q9.

Check 390, 820, 1024 and 1440 px. Below 1024 px, touch targets measure at least 44 × 44 px. Phone tables retain every column and scroll within their own container. No page scrolls horizontally.
