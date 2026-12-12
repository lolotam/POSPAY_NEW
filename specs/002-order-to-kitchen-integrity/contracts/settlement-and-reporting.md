# Settlement, receipt and reporting interface contract

The [restaurant order contract](restaurant-orders.md) defines command validation, stale checks, authorization and intent recovery.

The [kitchen contract](kitchen.md) defines preparation, visibility and reconciliation.

The [data model](../data-model.md) defines accepted amounts, allocation rules and snapshots.

## Shared settlement preconditions

**G1, PM, 2026-12-12.** The later decision supersedes Q8's original delivery sequence.

PR 1 depends on the payments lead's actual merged B9 implementation.

Require both payments-owned corrections before integration:

- Fix (a), tracked-product stock and GL parity for drawer completion, with the passing POS-versus-drawer comparison.
- Fix (b), correct linked-sale tip recovery, including inclusive-tax and loyalty cases.

The inspected cash-only drawer writer does not satisfy this prerequisite.

PR 2 has no separate payments gate.

Both settlement entry points follow these restaurant integrity rules.

1. Authenticate the tenant user and current membership.
2. Require applicable restaurant and financial permissions. Preserve merged B9 authorization.
3. Resolve the station 1.10 reservation and authorized replay.
4. Resolve opening, register, branch, warehouse and customer through the applicable financial writer.
5. Preserve the existing lock hierarchy. Lock the scoped order before accepting financial contents.
6. Resolve sale links before permitting collection.
7. Require a non-empty unpaid invoiceable bill and exact confirmed version.
8. Require a table for dine-in.
9. Derive the complete financial projection from accepted stored lines.
10. Validate the evidence required by the payment entry point.
11. Submit every outstanding quantity through the shared operation using the current transaction.
12. Record the existing writer's financial effects and accepted snapshots.
13. Apply Q1 visibility inside the payment transaction.
14. Complete the order through the applicable existing completion path.

A failure before transaction commit rolls back the entire transaction, including automatic submission and the successful reservation.

A POS sale committed before interrupted restaurant completion remains paid. Recover its original sale.

## Exact restaurant sale calculation

### Calculation

Use `src/lib/pos/restaurant-bill.ts` for confirmed mutations and both settlement writers.

Read positive accepted lines in tenant context.

Use `@/lib/money` and decimal text. Under K1, calculate in the tenant currency's minor units and store monetary columns at scale 3.

1. Multiply accepted modifier-inclusive prices by quantity.
2. Sum exact line extensions.
3. Validate the existing authorized fixed or percentage header discount.
4. Determine the applicable eligible lines.
5. Allocate the monetary discount.
6. Calculate taxes on discounted lines.
7. Apply the existing tip, loyalty and payment rules.
8. Compare submitted evidence and persist the server projection.

Preserve Q6 delivery-fee treatment.

### Shared allocation contract

Use `allocateDiscount(lineTotals, discount, currency)` in `src/lib/money/money.ts`, exported from `@/lib/money`.

Build it on `allocate(discount, lineTotals, currency)`.

Sort eligible restaurant lines by stable restaurant line ID before calling the helper.

Return exact shares in input order.

Preserve the sum of the discount and a deterministic largest-remainder result.

Handle zero discount, full discount, zero-valued lines and an all-zero bill. Reject an excessive discount.

This helper contains no restaurant or tax policy.

### Tax calculation

Use the exact-text result path in `src/lib/utils/tax-template.ts` and `src/lib/utils/tax-recalculate.ts`.

Resolve tenant-qualified item templates, default templates, tax components and applicable customer exemption.

Use inclusive extraction and exclusive percentage calculation under existing policy.

Round half-up per discounted line. Sum rounded components exactly.

Keep line bases, component amounts, total tax, exclusive tax, breakdowns and document totals as decimal text.

Existing numeric result interfaces remain available to their current callers.

Add only applicable exclusive tax to the payable amount.

### Persistence

Derive all restaurant sale lines from the persisted order.

`quantity`, `unit_price`, `discount`, `tax_amount`, `tax_rate`, `tax_template_id`, `tax_breakdown` and `total` on `sale_items` come from the accepted server calculation.

Preserve the existing sale accounting meaning of header and line discounts. Apply each accepted adjustment once.

Client-computed per-line discount and tax values are never authoritative or persisted.

The submitted POS total is comparison evidence.

Retain the original accepted price when the menu, modifier price or modifier availability changes.

### Required PR 1 regressions

| Case | Expected result |
|---|---|
| KWD 0.001 exclusive of the confirmed total | Refuse payment. |
| KWD 0.001 allocated over three equal lines | Assign the remainder to the first stable line. |
| Same lines supplied in another order | Identical accepted shares and totals. |
| Mixed inclusive and exclusive taxes | Exact component and payable totals. |
| Exempt customer | Zero applicable tax. |
| Changed customer | Recalculate exemption before acceptance. |
| Equal grand total with substituted lines | Refuse POS comparison or an unsupported drawer override. |
| Manipulated client line discount or tax | Never persist client amounts. Reject contradictory evidence. |
| Menu price changes after ringing | Charge stored accepted price. |
| Submitted line price changes with authority | Use the changed accepted price and retain activity evidence. |
| Withdrawn final quantity | Exclude retained zero-quantity history from sale and receipt. |

Capture the original incorrect monetary result before production changes.

## POS payment

`POST /api/sales`

### Permission and restaurant association

Require existing `createSales` and applicable restaurant management access.

Preserve branch, profile, credit, opening, tender, stock and accounting requirements.

Determine restaurant business context from authenticated company and validated POS data.

For a new restaurant-mode POS sale of `dine_in`, `takeaway` or `delivery`, require `restaurantOrderId`.

Require the supplied order type to agree with the locked order.

A missing client type cannot disable association validation. A generic held-sale identity cannot replace the restaurant bill.

Preserve supported non-restaurant sales and return operations.

### Request

Retain payment and tender structures. Validate restaurant monetary values as exact decimal text before generic coercion.

| Field | Rule |
|---|---|
| `restaurantOrderId` | Accepted restaurant order UUID. |
| `orderType` | Accepted restaurant service type. |
| `expectedUpdatedAt` | Current confirmed order version. |
| `cartItems[].restaurantOrderItemId` | Stable accepted restaurant line UUID. |
| `cartItems[].itemId`, `quantity`, `unitPrice`, `total` | Match the accepted stored line. |
| `cartItems[].modifiers`, `notes` | Accepted selections and instructions. |
| `cartItems[].performers` | Existing normalized performer shares. |
| `customerId` | Match the accepted customer, including absence. |
| `subtotal`, `discount`, `discountType`, `discountReason`, `tax`, `tipAmount`, `total` | Applicable evidence checked against exact calculation. |
| `payments` | Existing tender array and validated references. |
| `posOpeningEntryId` | Existing collection opening. |

Preserve supported credit, loyalty, gift-card, warehouse, cost-centre and tender fields.

Finish or recover outstanding restaurant mutations before constructing payment.

### Stored price validation

Match each submitted line to one positive accepted line.

Reject duplicates, omissions, substitutions, swapped instructions, changed performers and quantity or monetary differences.

Current catalogue price and active-selection checks belong to additions and relevant edits.

Preserve current authority, unrelated profile restrictions, staff eligibility, tender rules and stock availability.

Use accepted modifier prices once.

Preserve `resolveSalePosProfileRules`, `resolveCartLinePrices` and `checkPosProfileRules` behaviour for unrelated sales.

### Response

Return the existing successful sale response with top-level `id` and linked `restaurantOrderId`.

Include confirmed restaurant state and any automatic batch identity required by the caller.

A KWD 4.500 bill settled with cash `2.000` and card `2.500` produces one sale and two accepted payments.

If subsequent restaurant completion is interrupted, identify the bill as paid and awaiting completion. Keep its table occupied.

### Errors

- 400 for missing association, missing dine-in table, invalid monetary input or unsupported payment structure.
- 403 for unauthorized restaurant or payment actions.
- 404 for missing or concealed resources.
- 409 for stale state, bill mismatch, incompatible settlement or existing invoice under another payment key.
- Preserve existing shift, credit, inventory and accounting failures.
- Failed automatic submission records no settlement effect.

### Idempotency and pre-deployment attempts

Preserve `sale.create`, `hashRequest('POST /api/sales', {}, ...)`, normalized performers, membership checks and operation branch.

Include new accepted restaurant fields in current fingerprints.

Preserve the prior normalized shape of a pre-deployment request. Do not add restaurant defaults before calculating its original fingerprint.

Existing pending attempts retain endpoint, body and key. Missing method metadata means POST.

- Replay an authorized recorded success before new-write restaurant requirements.
- Recover a previously accepted sale against its verified restaurant order.
- Refuse an uncommitted old attempt that cannot satisfy the new association and bill checks.
- Preserve unknown attempts for review.
- Never manufacture another order or silently replace a payment key.

An identical authorized retry returns the original sale. A different key against an invoiced order retains existing conflict protection.

Implement and test this compatibility before the first changed sale writer ships.

### Realtime

Flush financial effects after commit.

Schedule at most one kitchen creation notification for an automatic batch. Include order and batch identities.

Publish updates for earlier departure and changed paid projections.

Consumers read submitted details from persisted allocations. A replay creates no additional financial or preparation effect.

A committed batch survives interrupted publication. Reconcile its identity through the kitchen contract.

## Completion from Orders

`PUT /api/restaurant-orders/{id}`

**Permission.** Existing `manageRestaurantOrders` and the financial authorization of the merged B9 writer.

**Request.** `status: "completed"`, `expectedUpdatedAt` and the actual accepted B9 tender fields.

The drawer displays the confirmed restaurant bill and applicable payment inputs.

**Comparison evidence.** The order ID and exact version identify the accepted bill reviewed in the drawer.

Reconstruct all billable lines, quantities, prices, customer, adjustments and taxes from the locked order.

Validate applicable collection amounts and tender evidence against the reconstructed amount using the B9 contract.

Reject unexpected cart lines, substituted line contents and client price, discount or tax overrides.

The drawer does not submit an independent editable cart.

**Validation.** Require a closed unpaid non-empty order for a new invoice.

Resolve the collection opening and branch through the existing writer.

Call the shared submission operation before financial writes.

Write accepted snapshots and apply Q1 visibility.

Complete the order and release its matching table through FR-035a.

**Response.** 200 with completed order, accepted sale ID, confirmed totals and automatic batch identity when applicable.

**Errors.** Common settlement failures. A failed automatic send leaves the bill closed, unpaid and unchanged.

An outdated reviewed version returns 409 even when its previous displayed total matches the new total.

**Idempotency.** Use the station 1.10 wrapper. Resolve sale association under lock. Reuse a verified POS sale when completing an already paid order.

**Realtime.** Publish existing sale effects, restaurant state, affected kitchen tickets and actual table release after commit. Apply the same at-most-once creation rule.

## Financial ownership and parity gate

Payments owns B9, drawer tracked-product stock and GL parity, and correct linked-sale tip recovery.

Station 5.0 supplies exact restaurant calculations, accepted-bill validation, transaction-bound submission and receipt snapshots.

Preserve the financial writers' tender, drawer, inventory, recipe, customer balance and GL responsibilities.

Require the merged payments fixes and passing comparison before PR 1. Repeat the comparison after integration.

| Effect | Required comparison |
|---|---|
| Sale | One accepted sale with equivalent billable quantities, totals and association. |
| Sale items | Same accepted identities, unit prices, exact discount allocation and taxes. |
| Tenders | Same methods and amounts for equivalent accepted input. |
| Drawer | Same collection attribution and expected cash. |
| Product stock | Same tracked-product deduction exactly once. |
| Recipe stock | Same applicable ingredient deduction exactly once after completion. |
| Customer balance | Same credit, balance and overpayment treatment. |
| GL | Same applicable balanced financial effect. |
| Tip recovery | Accepted tip survives inclusive, exclusive and mixed tax, with and without loyalty redemption. |

Use equivalent fixtures and normalize generated IDs.

Run the persistence comparison on PGlite.

Under K2, race both settlement entry points on the same closed unpaid order using independent disposable local PostgreSQL connections.

Exercise each writer as winner. Require one sale and one set of financial effects after recovery.

Use the accepted result supplied by the payments-owned tip correction.

Generic retail discount allocation and schema coercion remain payments-owned.

## Linked-sale recovery

`PUT /api/restaurant-orders/{id}`

**Request.**

```json
{
  "status": "completed",
  "skipSaleCreation": true,
  "saleId": "40000000-0000-4000-8000-000000000001",
  "expectedUpdatedAt": "2026-12-12T17:20:00.125Z"
}
```

Preserve `runPostSaleSteps`.

Supply the confirmed post-payment version for new recovery commands.

An authorized replay of a recorded completion precedes stale comparison.

For a legacy linked-only request without version metadata, re-read the locked state and verify the exact sale association. Accept only completion against that sale. Refuse financial or operational overrides.

A request is legacy only when it has `status: "completed"`, `skipSaleCreation: true` and `saleId`, and has neither `expectedUpdatedAt` nor an `Idempotency-Key`. It may carry `tipAmount` (sent by POS pages loaded before PR 1): an equal value to the accepted sale tip is ignored; a different value is refused with no state change and the cashier finishes from Orders. Any other field refuses the request. A request with `expectedUpdatedAt` but no `Idempotency-Key`, or with a key but no version, is a malformed new command and is refused with a validation error. From PR 1 the POS sends the new shape (T081).

**Permission.** Existing authorized restaurant completion access. Require current tenant, branch and sale visibility.

**Validation.** Verify the order and sale relationship under lock.

Preserve the linked completion exception from `open`. Preserve completion of a closed bill with an existing verified sale when `skipSaleCreation` was omitted.

**Processing.**

- Create no new invoice, tender or kitchen batch.
- Reuse the original accepted financial result.
- Preserve the accepted tip through the payments-owned correction.
- Preserve completed sale snapshots.
- Complete outstanding restaurant effects exactly once.
- Use positive billable quantities for recipe consumption.
- Freeze applicable legacy allocation baselines and apply Q1.
- Preserve current delivery progression.
- Release only the matching table through FR-035a.

**Concurrent delivery.** Lock the same order for delivery and completion.

If delivery advances first, reject a versioned stale completion with 409 and fresh authorized state. Retry completion using the new version and original sale.

If completion advances first, the delivery operator reloads the completed paid bill and can continue the valid progression.

An authorized replay preserves the recorded outcome without repeating effects.

**Response.** 200 with completed order and original sale ID.

**Errors.** 404 for concealed resources. 409 for contradictory links, stale versions or incompatible terminal states.

An interrupted completion leaves:

- A verified paid bill awaiting completion.
- Existing sale and payment records.
- Financial editing, cancellation and collection disabled.
- The matching table still occupied.
- Kitchen visibility governed by the accepted payment.

**Idempotency.** Retain the exact recovery request and association guard. A new collection opening is unnecessary.

**Realtime.** Publish committed completion and actual table changes. Never re-announce the original automatic batch.

## Q1 atomic submission and kitchen visibility

Pass the current financial transaction to the shared submission function.

Do not call the standalone HTTP send route or start an independent transaction.

| State at payment | Required result |
|---|---|
| No outstanding quantities | No new kitchen batch. |
| Held quantities exist | One complete automatic batch. |
| Submission fails | Roll back settlement, kitchen work and reservation. |
| A later financial write fails | Roll back automatic submission and financial changes. |
| Earlier dine-in batches | Record departure without changing preparation statuses. |
| Automatic dine-in settlement batch | Retain paid work until bump or full service, whichever occurs first. |
| Takeaway or delivery | Retain eligible paid work until bump or full service, whichever occurs first. |
| Unacknowledged withdrawal | Preserve independently. |
| Previously terminal legacy work | Exclude through active query without historical writes. |
| Running legacy bill settled after migration | Freeze applicable baselines and apply Q1. |
| Historical paid bill recovered after migration | Reuse its original sale. Freeze applicable baselines and apply Q1 without requiring new sale snapshots. |

Use the automatic batch's exact ID when excluding it from earlier dine-in departure.

Preserve the first departure timestamp when bump and final service race.

A rejected automatic send leaves zero additional sale rows, sale items, payments, cash movements, balance changes, stock deductions, recipe movements, GL postings, batches or creation publications.

These integrations and rollback tests are mandatory in PR 1.

## Receipt and reprint

`GET /api/sales/{id}`

**Permission.** Existing authenticated sale-detail access with current tenant and branch checks.

Validate the sale before reading restaurant snapshots. Qualify sale and child queries explicitly by tenant.

**Request.** Validated sale UUID.

**Response.** Preserve existing sale fields. Return accepted restaurant order number, service type, optional original table and assigned server.

Return accepted modifiers, notes and restaurant line identity for each applicable sale item.

Both writers capture snapshots in PR 1. PR 3 adds the full receipt projection and presentation.

Keep accepted quantity, unit price and line total. Modifier descriptions are informational.

For Beef Burger at KWD 2.750 with Extra cheese at KWD 0.250, display KWD 3.000 as the unit price.

Preserve tender, discount, tax, total and change information.

**Errors.** Missing or concealed sales return 404. A failed read displays a localized failure. Never print an unrelated cart as a fallback.

**Idempotency.** Read only.

**Realtime.** None emitted.

`printReceiptForSale` renders escaped inline HTML through `quickPrint`.

Preserve `58mm`, `80mm` and `A4` mappings, receipt options, language and direction.

A later table reassignment, server rename, modifier deactivation or menu change cannot alter a reprint.

Historical sales without snapshots retain original financial values and omit missing service details.

## Sent-item void aggregate

Query `restaurant_order_item_voids` directly in tenant context.

Qualify actor and branch scope before grouping.

Group allocation rows by correction, original restaurant line and actor. Sum withdrawn quantities and values. Count each logical group once.

Use the modifier-inclusive accepted price at withdrawal, before header discount and tax.

Read immutable `restaurant_order_item_voids.unit_price` and `restaurant_order_item_voids.value` snapshots.

R2 confirms that an authorized earlier price edit changes the subsequent withdrawal valuation.

Individual price changes appear in `activity_logs`. They do not create a withdrawal count or an additional summary row.

For example, one actor changes a submitted burger from KWD 3.000 to KWD 3.250 and subsequently withdraws it. The same actor withdraws a KWD 0.250 tea.

The summary contains one row for that actor, count 2 and value KWD 3.500. The activity log contains the distinct price-change entry.

Group by user ID. Preserve distinct identities when display names coincide.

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

Return an empty array, zero count and exact zero monetary text when no qualifying withdrawal exists.

Do not join through tenders, eventual sales or closing rows.

Preserve existing sales, returns, stock, cash, variance and accounting totals.

### Shift attribution

Resolve the scoped order's actual branch.

Call `findOpenShiftOfCashier(tx, tenantId, actorUserId, billBranchId)` before locking the bill. Recheck the branch after locking.

Only the actor's matching opening qualifies.

An opening from another branch cannot receive the withdrawal, even if opened more recently.

Preserve the helper's opening-time and ID ordering.

Store the opening ID on each withdrawal allocation. Store null when no applicable opening exists.

The original cashier, server, creator and eventual payer have no effect on attribution.

The request cannot choose another user's opening.

### Shift-close preview and historical opening detail

`GET /api/pos-opening-entries/{id}`

**Permission.** Existing authentication and branch visibility through `visibleRow(scopeOf(session), entry)`.

Opening detail does not require `managePOS` or `manageSales`.

Apply the tenant predicate before loading the opening and every tenant-owned child.

The opening list retains the effective `manageSales` check. Without it, users list only their own openings.

A same-branch colleague who can read opening cash details receives the corresponding withdrawal section. That access alone does not permit closing.

**Request.** Validated opening UUID.

**Response.** Existing detail and `calculatedTotals`, with the aggregate alongside applicable cash figures.

Filter by the recorded opening stamp. For a closed opening, use the applicable non-cancelled closing and cutoff.

Preserve historical membership through cancellation and reclose.

**Errors.** Existing authorization and missing-opening failures. A failed aggregate read produces a visible failure. Never display it as zero.

**Idempotency.** Read only.

**Realtime.** Refresh visible preview on authorized restaurant withdrawal and opening changes. Preserve cash-count input.

### Final shift close

`POST /api/pos-opening-entries/{id}/close`

**Permission.** Preserve existing checks.

- `requirePermission(session, 'createSales')`.
- Visible tenant and branch opening.
- Opening still open under its existing `FOR UPDATE` lock.
- Supplied POS profile, when present, matches the register.
- `openingEntry.userId === session.user.id`, or current role is `owner` or `manager`.
- Existing quota, accounting and branch-write requirements.

`manageSales` alone does not grant colleague-close authority. Add no `managePOS` requirement.

**Request.** Existing validated close and reconciliation body.

The client cannot submit withdrawal totals.

**Processing.** Calculate the aggregate under the opening lock.

A concurrent withdrawal either commits against the open shift before close or observes the updated opening state. Never attach a later withdrawal to a closed opening.

**Response.** Preserve `success`, `closingEntry`, `reconciliation` and `summary`. Add the aggregate under `summary`.

**Errors.** Existing validation, register, ownership and concurrency failures. B8 remains payments-owned.

**Idempotency.** Preserve duplicate-close checks. Reporting creates no independent movement.

**Realtime.** Preserve deferred `pos-shift` updated and `pos-closing` created notifications.

### Daily summary

`GET /api/pos-daily-summary?date={YYYY-MM-DD}&branchId={id}`

**Permission.** Existing `requirePermission(session, 'managePOS')`.

**Request.** Existing validated date and optional branch. Use `resolveBranchFilter` with `scopeOf(session)`.

**Day membership.** Reuse current daily-summary bounds.

```text
dayStart = new Date(dateStr + 'T00:00:00')
dayEnd   = new Date(dateStr + 'T23:59:59.999')
```

Apply inclusive bounds to `voided_at`.

Include every authorized withdrawal in that interval, including withdrawals without an opening and withdrawals on subsequently cancelled bills.

An overnight withdrawal belongs to the server-time day of withdrawal.

Preserve the existing trade population, `closing_time` treatment and handling of cancelled closing entries.

Do not use closing-row joins to establish withdrawal membership.

**Response.** Preserve trade summary, method reconciliation and shift list. Add the aggregate to the response and existing print presentation.

**Errors.** Preserve existing authorization and date validation. Report calculation failure visibly.

**Idempotency.** Read only.

**Realtime.** Preserve `pos-shift` and `pos-closing` subscriptions. Refresh on authorized restaurant withdrawals while the selected reporting date is visible.

## UI contract

Use existing ui-sdk patterns on touched controls in `ShiftCloseModal.tsx` and the daily summary page.

Show actor, count and exact total value. Preserve aggregate totals and empty states.

Keep price-change evidence in the existing activity log.

Use paired Arabic and English translations, tenant currency display, local display time and correct direction.

Phone tables retain all columns, use smaller text and scroll inside their own container. Never turn them into cards.

Require 44 × 44 px touch targets below 1024 px and no page-level horizontal overflow.
