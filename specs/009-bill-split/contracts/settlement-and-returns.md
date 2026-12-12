# Part settlement, returns, receipts and reporting contract

**Station**: 5.1

This contract extends [station 5.0 settlement](../../002-order-to-kitchen-integrity/contracts/settlement-and-reporting.md).

Use the [common split rules](bill-split.md) and [data model](../data-model.md).

## 1. Shared settlement preconditions

Both entry points must:

1. Authenticate the active tenant membership and effective permissions.
2. Validate the original operation branch, opening, register, warehouse and customer.
3. Resolve authorized idempotent replay.
4. Preserve the existing financial lock hierarchy.
5. Lock the restaurant parent and selected current part.
6. Require the exact expected order version for a new operation.
7. Verify the order is a confirmed split and the part belongs to it.
8. Check every applicable online and offline payment protection.
9. Reconstruct the saved part allocation and accepted receipt facts.
10. Apply eligible part-specific loyalty and additional tip.
11. Validate exact financial evidence, full coverage and available balances.
12. Perform the applicable kitchen and sale writes in the same transaction.
13. Save the original invoice association, audit and successful operation result.
14. Publish deferred effects after commit.

A split must have exactly one selected part. A missing part identity cannot fall back to whole-bill checkout.

An unsplit restaurant order continues through station 5.0's existing path.

## 2. POS settlement

`POST /api/sales`

**Permission.** `createSales`, `manageRestaurantOrders`, current branch access and existing financial authority.

**Idempotency.** Retain `sale.create` and `hashRequest('POST /api/sales', {}, ...)`. Add the split evidence to the current request fingerprint. Preserve legacy unsplit fingerprints.

### Request

Use the existing sale input structure and an explicit split variant.

```json
{
  "restaurantOrderId": "10000000-0000-4000-8000-000000000001",
  "restaurantBillPartId": "20000000-0000-4000-8000-000000000001",
  "orderType": "dine_in",
  "expectedUpdatedAt": "2026-12-12T12:10:15.000Z",
  "posOpeningEntryId": "50000000-0000-4000-8000-000000000001",
  "warehouseId": "60000000-0000-4000-8000-000000000001",
  "cartItems": [
    {
      "restaurantOrderItemId": "40000000-0000-4000-8000-000000000001",
      "restaurantBillPartLineId": "70000000-0000-4000-8000-000000000001",
      "itemId": "80000000-0000-4000-8000-000000000001",
      "quantity": "1",
      "unitPrice": "3.000",
      "total": "3.000"
    },
    {
      "restaurantOrderItemId": "40000000-0000-4000-8000-000000000003",
      "restaurantBillPartLineId": "70000000-0000-4000-8000-000000000003",
      "itemId": "80000000-0000-4000-8000-000000000003",
      "quantity": "1",
      "unitPrice": "0.250",
      "total": "0.250"
    }
  ],
  "subtotal": "3.250",
  "discount": "0.000",
  "tax": "0.000",
  "tipAmount": "0.000",
  "additionalTipAmount": "0.000",
  "creditAmount": "0.000",
  "total": "3.250",
  "payments": [
    { "method": "cash", "amount": "1.000" },
    { "method": "card", "amount": "2.250" }
  ]
}
```

Preserve applicable customer, exact modifier, notes, performer, tax, loyalty, cost-centre and tender evidence.

For an equal line, replace the ordinary item quantity evidence with its exact share:

```json
{
  "restaurantOrderItemId": "40000000-0000-4000-8000-000000000001",
  "restaurantBillPartLineId": "70000000-0000-4000-8000-000000000001",
  "itemId": "80000000-0000-4000-8000-000000000001",
  "quantityShare": {
    "numerator": "1",
    "denominator": "3"
  },
  "unitPrice": "10.000",
  "total": "3.334"
}
```

Never accept a client-selected posting quantity.

`tipAmount` represents the allocated original tip. `additionalTipAmount` is the permitted extra tip. Validate both against the accepted projection and profile.

The server must reject:

- Missing, duplicate or substituted part lines.
- A quantity or share different from the confirmed allocation.
- Changed customer, accepted price, modifier, notes or performer shares.
- Unauthorized price, tax, discount or tip overrides.
- Any monetary difference, including one KWD fils or one AED cent.
- A payment amount inconsistent with the accepted tender plan.

Persist server-derived financial values.

### Response

Return 200 with the existing successful sale identity and the part result.

```json
{
  "id": "30000000-0000-4000-8000-000000000001",
  "invoiceNo": "INV-105",
  "restaurantOrderId": "10000000-0000-4000-8000-000000000001",
  "restaurantBillPartId": "20000000-0000-4000-8000-000000000001",
  "partNo": 1,
  "partCount": 2,
  "allocatedTotal": "3.250",
  "total": "3.250",
  "remainingTotal": "0.000",
  "unsettledPartCount": 0,
  "completionRequired": true,
  "updatedAt": "2026-12-12T12:10:16.000Z",
  "automaticBatchId": null
}
```

`completionRequired` is true only when all current parts have original invoices and the restaurant order still needs completion.

A non-final sale returns `completionRequired: false` and the updated outstanding balance.

Return the committed automatic batch identity when submission occurred.

## 3. Settlement from Orders

`PUT /api/restaurant-orders/{id}`

**Permission.** `manageRestaurantOrders`, `createSales` and the merged B9 financial controls.

Use the actual merged B9 tender structure. Extend its settlement request with `restaurantBillPartId`, the exact version, accepted total and required part evidence.

Example for the intended B9 tender-array shape:

```json
{
  "status": "completed",
  "restaurantBillPartId": "20000000-0000-4000-8000-000000000002",
  "expectedUpdatedAt": "2026-12-12T12:04:00.000Z",
  "posOpeningEntryId": "50000000-0000-4000-8000-000000000001",
  "total": "2.000",
  "additionalTipAmount": "0.000",
  "payments": [
    { "method": "card", "amount": "2.000" }
  ]
}
```

Here `status: "completed"` invokes the existing Orders settlement operation. The server completes the original order only when the last outstanding part has been accepted.

Preserve station 5.0's admission rules for Orders settlement. An unpaid closed order remains closed during partial settlement.

Reconstruct all line contents from the locked confirmed allocation. Refuse cart, price or discount substitutions.

Use the same allocation and financial validation as POS.

Return 200 with the current restaurant projection, accepted sale ID, invoice number, part identity, remaining balance and completion state.

The two entry points must produce equivalent economic results for the same input.

## 4. Tender and customer rules

Q5 is pending owner, working default A.

Apply the allowed list and the existing profile, customer, register and method rules independently to every part.

| Input | Treatment |
|---|---|
| `cash` | Positive gross receipt. Require applicable open shift. Preserve cash tendered and change. |
| `card`, `knet`, `bank_transfer` | Validate existing method and reference requirements. Preserve exact accepted amounts. |
| `gift_card` | Validate the card, tenant, customer restrictions and remaining balance. Lock affected cards in stable order. |
| `payments[].method = "credit"` | Authorized on-account portion. Create the invoice receivable without a collected payment row. |
| `creditAmount` | Existing customer store-credit consumption. Lock and check its balance. |
| `loyaltyPointsRedeemed` | Existing eligible part-specific reduction. Check program, tier, points and eligible amount under lock. |
| `additionalTipAmount` | Permitted extra tip on this invoice only. Apply the existing tip rules. |
| `addOverpaymentToCredit` | Preserve the existing eligible single-tender path, customer and Customer Advances requirements. |

Use `planTenders` where applicable. Preserve existing tender count, reference, positivity and ordering rules.

- All noncash methods combined must fit the amount due.
- Change comes from cash only.
- Do not combine change with an on-account obligation.
- Do not accept an arbitrary uncovered balance.
- Require a valid authorized customer for on-account settlement.
- Check applicable credit limits against the locked aggregate exposure.
- Require a configured eligible advance account when crediting excess.
- Preserve existing restrictions on mixed tender overpayment.
- Do not apply credited excess to another part automatically.
- Apply loyalty earning and redemption once per eligible invoice.
- Never treat store credit or a receivable as drawer cash.

A store-credit-only sale follows the existing omitted-tender-list behaviour.

A zero-value part requires explicit `confirmZero: true`, zero amount due, no monetary tender, no change and no artificial payment. Create the invoice and retain genuine lines and discounts.

An authorized receivable may leave the financial sale `pending` or `partial`. The linked restaurant part is settled because its obligation was accepted.

## 5. Payment protection and recovery

Use the existing checkout attempt lifecycle from `src/lib/pos/checkout-intent.ts`, extended by station 5.0.

Preserve tenant, actor, bill, part, method, endpoint, exact body, key and attempt state. Serialize conflicting work per bill.

### Recorded financial result

An identical authorized retry returns the original successful result.

A different attempt against a settled part returns 409 `PART_ALREADY_SETTLED` with the authorized original invoice reference and current bill state.

The losing device loads that invoice. It must not submit another collection.

A generic 409 caused by a stale version triggers a fresh authorized read. Never automatically replace the payment key or approve a changed amount.

### External collection protection

When the selected existing payment flow can leave an external outcome unresolved, protect the attempt before requesting collection.

Use the merged protection mechanism where available. Otherwise extend the split command endpoint with the following actions.

`POST /api/restaurant-orders/{id}/split`

```json
{
  "action": "protect_payment",
  "restaurantBillPartId": "20000000-0000-4000-8000-000000000001",
  "expectedUpdatedAt": "2026-12-12T12:10:15.000Z",
  "attemptKey": "90000000-0000-4000-8000-000000000001",
  "method": "card",
  "amount": "3.250"
}
```

Require the normal settlement authority and validate the intended financial evidence. Bind protection to the original request identity and operation branch.

Return the protected attempt and new confirmed version. The actual settlement uses the matching protected attempt.

Reject conflicting editing, cancellation, merging, replacement payment and whole-bill checkout while protection exists.

A successful verified result enters the normal settlement transaction once. Clear protection inside that transaction.

A verified failure can use `action: "resolve_failed_payment"` with the original attempt identity, current version and applicable existing payment verification evidence.

Do not trust a client boolean as evidence of failure. Use the existing method's authoritative verification or authorized reconciliation process.

Unknown outcomes remain visible and protected. A timeout never counts as a decline.

An ordinary synchronous database-only tender does not require an external protection round trip.

### Connectivity failure

Disable split mutation, settlement and printing while disconnected.

An uncertain POST or PUT keeps its original attempt. On reconnect, verify the stored result and current order before enabling further payment.

A failed kitchen send or database commit cannot create a financial success. If external money was already accepted, retain the unresolved evidence for reconciliation. Never initiate a second external collection.

## 6. Financial transaction

Use the existing transactional sale writer or its merged 5.0 equivalent.

1. Resolve opening, tenant, original branch, profile and stock location.
2. Check the current selected part under the restaurant parent lock.
3. Validate accepted source contents and financial components.
4. Revalidate customer balances, credit exposure, loyalty, gift cards and available stock under their existing locks.
5. If this is the first settlement, submit outstanding kitchen quantities through station 5.0's transaction-bound operation.
6. Create the invoice with `nextCounterNumber` using `INV`.
7. Persist `sales`, `sale_items`, tender records, performer evidence and original receipt snapshots.
8. Perform applicable balance, inventory, cost, loyalty and accounting effects once.
9. Associate the original sale with the part.
10. Advance the order version and determine the remaining part count.
11. Apply final kitchen departure when no unpaid part remains.
12. Commit the accepted result and audit together.

A failed automatic send aborts every new financial and kitchen effect.

Use the original sale writer's stock movement responsibilities with the [finite quantity projection](../data-model.md#10-quantity-and-cost-conservation).

Use saved allocated cost. Never recompute cost from a rounded display fraction.

Do not create a second stock movement or GL entry from the split coordinator.

### GL

The shared dependency is `postIfEnabled` from `src/lib/accounting/post-if-enabled.ts`.

Use it around the applicable existing posting path after the dependency lands. Preserve `postSaleToGL`, `postPaymentToGL` and the existing specialized accounting responsibilities.

The proposed 1.1.1 clarification requires posting at most once and exactly once when applicable auto-post is enabled. Keep the pending owner disposition explicit.

An enabled posting failure aborts the financial operation. A disabled posting path produces no duplicate or fabricated entry.

A replay returns existing posting evidence. It never calls a posting writer again.

## 7. Kitchen and completion

### First settlement

Submit all positive outstanding original quantities in one transaction-bound batch.

A fully submitted bill produces no new batch.

Save the automatic batch ID on the original order. Preserve earlier batch preparation states. Do not mark the entire restaurant bill paid.

### Intermediate settlement

Record only the selected part's sale and financial effects.

Do not submit previously submitted quantities. Do not depart earlier kitchen work, consume recipes or release the table.

### Final settlement

Validate that every current part has one original invoice.

Apply station 5.0's original dine-in departure rule:

- Earlier original batches leave the active display without being marked served.
- The stored first-settlement automatic batch remains eligible until bumped or fully served.
- A batch that already departed remains departed.
- Do not create another batch.

Use the original automatic batch identity even when the last sale occurs on another device or shift.

### Linked completion

Extend `runPostSaleSteps` so a successful non-final part never calls whole-order completion.

For a fully settled split requiring POS recovery:

`PUT /api/restaurant-orders/{id}`

```json
{
  "status": "completed",
  "skipSaleCreation": true,
  "restaurantBillPartId": "20000000-0000-4000-8000-000000000001",
  "saleId": "30000000-0000-4000-8000-000000000001",
  "expectedUpdatedAt": "2026-12-12T12:10:16.000Z"
}
```

Require the existing linked-completion authority and idempotency.

Validate the supplied sale and part relationship. Load and verify every current original invoice under lock.

Refuse completion while any part remains unsettled.

Do not require another payment or collection opening for verified linked completion.

Use the original order's positive billable quantities for recipe consumption. Apply completion and recipe movements atomically. A failed required deduction leaves the order recoverable without another collection.

Release only a table whose current order pointer still matches this restaurant order. Follow station 5.0 FR-035a for `reserved` versus `available`.

Return 200 with the completed original order and verified invoice references.

A repeated completion returns the existing completed result. It performs no financial, inventory, kitchen or table mutation.

## 8. Additional collections

`POST /api/sales/{id}/payments`

Use the existing `payment.create` scope and `createSales` authority.

For a split invoice, enforce the original bill branch, exact outstanding receivable and current financial rules.

Example:

```json
{
  "method": "cash",
  "amount": "1.500",
  "creditAmount": "0.000",
  "addOverpaymentToCredit": false
}
```

Use exact monetary validation for the split invoice path.

A later cash collection requires the collecting user's applicable open shift. Preserve the collecting opening on the payment.

Verify later noncash attribution where an applicable collecting shift exists. Preserve existing eligibility for noncash collection without an opening. Do not allow a later collection to rewrite a closed shift's figures.

Apply the corresponding balance and authorized accounting effects once.

Return the existing successful payment representation with the selected invoice's updated outstanding amount.

Never update the restaurant's unsettled part count through this endpoint.

## 9. Shift and drawer

Use `loadShiftDrawerEntry` and `computeShiftDrawerSummary` for detail, close and applicable refund checks.

Continue using `computeShiftKeptByMethod` as the F3 engine.

For each method:

```text
expected = opening balance + actual money kept
```

Preserve:

- Gross monetary payment rows.
- Cash change deducted once.
- Customer Advances retained in the drawer when applicable.
- Negative return payment rows.
- Refund-row fallback only where the payment representation requires it.
- Exclusion of void sales and voided payment rows.
- Existing legacy header and pin behaviour.
- Exclusion of store credit and provider-page collections from drawer money.
- Applicable later collections and the closing-time cutoff.

Do not add restaurant totals, part allocations, receivables or unpaid balances to the drawer.

Display one outstanding restaurant bill per original order under B8. Show the sum of its unpaid allocations.

An unsettled zero-value part remains visible.

Closing a permitted shift preserves the restaurant order, parts, invoices and table ownership.

## 10. Returns and refunds

`POST /api/sales`

Use `isReturn: true`, `returnAgainst` and the existing `sale.return` scope.

Require `processReturns`, current applicable restaurant and invoice authority, and the original bill's branch.

### Request

```json
{
  "isReturn": true,
  "returnAgainst": "30000000-0000-4000-8000-000000000001",
  "posOpeningEntryId": "50000000-0000-4000-8000-000000000001",
  "cartItems": [
    {
      "originalSaleItemId": "a0000000-0000-4000-8000-000000000001",
      "quantity": "-1"
    }
  ],
  "refundTenders": [
    { "method": "cash", "amount": "0.250" }
  ]
}
```

The split-return variant derives all other financial line evidence from the selected original sale.

For a financial share that cannot be represented at quantity scale 3, supply a positive `returnQuantityShare` numerator and denominator instead of the ordinary negative quantity. The return operation determines the sign.

Do not accept a supplied allocation from another invoice. Preserve existing ordinary return contracts.

### Calculation

1. Lock the applicable refund opening before the financial records.
2. Lock the original sale and load its original items, allocations, previous nonvoid returns and eligible collected amounts.
3. Require `originalSaleItemId` for every split line.
4. Verify original tenant, order, part, customer and branch.
5. Reject duplicate or excessive source claims.
6. Extend `computeReturnAmount` to consume saved exact shares and component amounts.
7. Calculate each cumulative refundable component using the accepted line's original amount and the cumulative returned fraction.
8. Subtract the component already returned. Allocate the final eligible residual exactly once.
9. Apply the existing treatment of tips, loyalty, discounts, receivables, gift cards and store credit.
10. Cap the result at the invoice's remaining eligible return amount.
11. Calculate refundable methods and validate the requested split.
12. Verify available drawer cash for cash refunds.
13. Create the linked return through the existing `RTN` writer.
14. Record the accepted refund, authorized balance adjustments, finite inventory restoration, accounting and activity together.

Use exact cumulative integer arithmetic for part-line residuals. Never recalculate from the current catalogue or tax settings.

A partial return must preserve all remaining component amounts. A final eligible return consumes only what remains under the original policy.

### Tender cap

For each eligible method `m`:

```text
remainingRefundable(m)
  = eligible net collected on the original invoice by m
    - prior consumption of that method's refundable balance
```

Derive the original net amount through `computeTenderChannels`, including change, applied payment values, credited excess, later collections and existing tender restrictions.

Use `computeRefundedByMethod`, `computeReturnRefundPlan`, `computeStoreCreditRefundPlan`, `splitRefundByTender` and `validateRefundSplit`.

Never use store credit, Customer Advances or an uncollected receivable to increase refundable cash.

A KWD 1.000 cash and KWD 2.250 card invoice cannot refund KWD 1.500 in cash.

A financial return with no required money payout must preserve the applicable receivable or store-credit treatment. Never fabricate a cash payout.

### Response

Return the existing successful return representation with the return sale ID, original invoice ID, accepted refund amounts and updated authorized remaining returnable quantities.

`refunds.sale_id` identifies the return sale. `refunds.original_sale_id` identifies the original invoice.

The original part remains settled. Preserve all other invoices, unpaid allocations, table occupancy and kitchen preparation.

Reject direct voiding of an original split invoice through the generic sale void path. Use the authorized return flow.

## 11. Settlement and return errors

| HTTP | Reason | Required result |
|---|---|---|
| 400 | Invalid monetary precision, share or tender evidence | No financial or kitchen effect. |
| 400 | Insufficient coverage or unsupported tender | Keep part unpaid. |
| 400 | Excessive return quantity or refund method | Preserve remaining quantities and balances. |
| 401 | Authentication required | Preserve the original attempt. |
| 403 | Missing financial, restaurant or return permission | No result disclosure. |
| 404 | Concealed bill, part, invoice, payment or source line | No foreign data disclosure. |
| 409 | `STALE_BILL` | Reload confirmed state. |
| 409 | `PART_ALREADY_SETTLED` | Recover original authorized invoice. |
| 409 | `PAYMENT_VERIFICATION_PENDING` | Preserve original attempt and prevent replacement. |
| 409 | `PARTS_OUTSTANDING` | Refuse whole-order completion. |
| 409 | `SPLIT_INVOICE_IMMUTABLE` | Refuse direct void or conflicting association. |
| 422 | Different request under the same key | Reject the changed request. |
| 503 | Original request still in progress | Retry the same operation. |

Preserve existing shift, credit, stock, tender, accounting and authorization errors where they are more specific.

A failed automatic send aborts the operation. Return a recoverable error without an issued invoice.

## 12. Receipt

`GET /api/sales/{id}`

Use current authorized tenant and branch access. Load the sale before related presentation facts. Preserve payment visibility restrictions.

Extend the saved projection with:

- Original restaurant order number and table label.
- Assigned server where available.
- Part ID, issue-time part number, part count and mode.
- Original invoice number, sale date and currency.
- Accepted quantities or exact financial shares.
- Saved modifier-inclusive prices, modifiers, notes and applicable performer information.
- Allocated discounts, tax components, original tip, additional tip and applicable charges.
- Loyalty reduction, invoice total, permitted credit and receivable.
- Authorized original tender details, positive saved change and separately identified later collections.

Use `paymentRowsInTenderOrder` for authorized payment rows. Preserve saved gross `amount`. Exclude voided rows and legacy header pins.

Use the original checkout payment references to distinguish later collections. Never infer checkout membership from timestamps.

An equal-share line must identify the fraction of the original item. A receipt for one third of a dish must never imply purchase of the entire dish.

Use station 5.3 browser printing with `thermal_58mm`, `thermal_80mm` and `a4` as applicable.

Capture the selected language before asynchronous receipt loading. Escape user and menu text. Use translated COPY on every explicit reprint.

Fresh successful settlement offers Print receipt. Reopening offers Reprint.

A print failure preserves the accepted sale. Failed payment produces no receipt. Receipt requests must never mutate financial or kitchen state.

## 13. Reporting

### Restaurant reporting

Use the scoped original restaurant order as the counting unit.

Preserve `getTableTurnover` order and guest counts. Do not join raw invoice lines or payment rows before calculating restaurant counts.

Display original accepted value, issued allocation value, remaining allocation, additional tips, loyalty reductions, linked returns and net issued financial value as distinct applicable figures.

### Sales reporting

Count each nonvoid original part sale once. Count linked return sales separately.

Use existing sales date and return date semantics. Preserve operational order-date reporting independently.

Aggregate payments and returns per invoice before joining invoices to their restaurant order.

For a completed split:

```text
original accepted payable
+ additional part tips
- part loyalty reductions
= sum(original part invoice totals)
```

Apply linked returns to obtain net issued financial value.

A partially settled order additionally retains its original outstanding allocation. Do not present unpaid allocations as collected revenue.

Where reporting periods differ, expose the original order date and applicable sale, collection and return dates. Reconcile by invoice identity before comparing cross-period totals.

### Traceability

Authorized order detail links to its issued invoices and their applicable collections and returns.

Authorized invoice detail links to the original restaurant order, issue-time table and part.

A table reused by a new order must retain independent historical links.
