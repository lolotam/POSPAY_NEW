# Restaurant settlement, receipts and kitchen recovery contract

The [station 5.0 restaurant](../../002-order-to-kitchen-integrity/contracts/restaurant-orders.md), [kitchen](../../002-order-to-kitchen-integrity/contracts/kitchen.md) and [settlement](../../002-order-to-kitchen-integrity/contracts/settlement-and-reporting.md) contracts are implementation dependencies.

Their modules are planned. Use the actual merged operations before implementing these stations.

## 1. Restaurant command mapping

| Queued action | Existing or planned station 5.0 operation |
|---|---|
| `order.create` | `POST /api/restaurant-orders` with the first confirmed billable lines. |
| `order.update` | `PUT /api/restaurant-orders/{id}` for permitted header and adjustment changes. |
| `line.add` | `POST /api/restaurant-orders/{id}/items`. |
| `line.update` | `PUT /api/restaurant-orders/{id}/items/{itemId}` for eligible held quantities and instructions. |
| `line.remove` | `DELETE /api/restaurant-orders/{id}/items/{itemId}` for permitted held quantities. |
| `kitchen.send` | Planned `POST /api/restaurant-orders/{id}/send`. |
| `kitchen.handoff` | Original batch disposition through the transaction-bound kitchen operation. |
| `sale.create` | `POST /api/sales` using its existing financial writer. |
| `payment.verify` | Protected verification of recorded terminal evidence. |
| `order.complete` | `PUT /api/restaurant-orders/{id}` with the verified sale association. |

Preserve the original command method, body, key, effective permissions and business restrictions.

The offline transport dispatches these operations inside the server application.

No operation creates a second generic held sale.

## 2. Order creation and version checks

**Permission.** Existing `manageRestaurantOrders` and applicable branch, profile and table permissions.

Create a client order UUID before the first saved action.

Include the first billable line with creation. Preserve the original service type, customer, instructions and applicable table.

For an existing confirmed bill, require its original server ID and `expectedUpdatedAt`.

An offline successor action references the accepted result of its predecessor. Resolve the exact server version from that result.

Do not read a newer version and silently apply an older action to it.

**Response.** Confirm the client order ID, server order ID, order number, version, accepted lines, quantities, table state and applicable pricing.

**Errors.**

- 400 for invalid quantities, instructions or selection.
- 403 for missing operation permission.
- 404 for concealed orders, items, customers or associations.
- 409 for changed version, incompatible ownership or terminal state.
- 422 for invalid identity or unsupported captured pricing.

**Idempotency.** Recover the original creation and mutation results. An empty send and a repeated mutation do not add quantities.

## 3. Captured prices

Every offline addition carries verified historical evidence for:

- Item identity.
- Applicable profile.
- Accepted unit price.
- Modifier groups and accepted modifier prices.
- Applicable adjustment and tax calculation inputs.
- Original snapshot and scope.
- Original quantity and capture time.

Verify the signed snapshot proof before accepting a historical price.

### Price difference

When an item changed from KWD 2.500 to KWD 2.750:

1. Preserve KWD 2.500 on the original line.
2. Keep KWD 2.750 on the current menu.
3. Record both amounts, original quantity, item, cashier, device and times.
4. Use KWD 2.750 for future additions after refresh.

Changing an existing quantity follows station 5.0's accepted-price rules.

An unauthorized manual override is invalid.

An inactive item or modifier, missing evidence, changed currency or failed proof requires review.

## 4. Exact financial projection

Use station 5.0's planned `restaurant-bill.ts`.

1. Load the locked restaurant order and positive lines.
2. Resolve the original accepted price, including modifiers once.
3. Multiply exact unit amounts by quantity.
4. Validate authorized discounts.
5. Sort eligible lines by stable restaurant line identity.
6. Allocate the monetary header discount through `allocateDiscount`.
7. Calculate taxes on discounted lines using the exact-text helpers.
8. Preserve the applicable existing tip, tax and delivery-fee treatment.
9. Derive the payable total and tender allocation.
10. Compare every submitted financial amount.

Use decimal text at the API boundary. Use bigint minor units for calculations.

| Currency | Minor digits |
|---|---:|
| KWD | 3 |
| BHD | 3 |
| OMR | 3 |
| SAR | 2 |
| AED | 2 |
| QAR | 2 |

Round half-up per line. Store amounts at scale 3.

Reject mismatched quantities, amounts, discount allocations, taxes, total, tender, change or retained cash.

A one-minor-unit mismatch must fail.

Do not accept client-computed totals as authoritative.

## 5. Allowed tenders

Use the proposed shared `allowedOfflineTender` rule.

Inputs:

- Owner-approved Q2 policy.
- Applicable enabled profile methods.
- Original cashier permissions.
- Customer eligibility.
- Remaining customer and device allowances.
- Existing bill payment state.
- Original opening.
- Available verified authority.

Return one of `complete`, `pending_verification` or `refused`, with a stable localized reason.

| Tender | Required result |
|---|---|
| `cash` | Complete when the opening, amount and payment guards qualify. |
| `credit` | Complete as a receivable when both limits qualify. |
| `card`, `knet` under A | Record pending evidence. |
| `card`, `knet` under B | Refuse before entering terminal collection. |
| `bank_transfer`, `gift_card`, `online` | Refuse. |
| Mixed payment | Refuse. |
| Store credit, customer advances or loyalty redemption | Require connectivity. |

The client and server use the same allowlist.

The policy is an owner decision in code. Do not introduce a tenant option that changes Q2.

## 6. Cash sale

Illustrative payment evidence:

```json
{
  "operation": "sale.create",
  "posOpeningEntryId": "10000000-0000-4000-8000-000000000001",
  "currency": "KWD",
  "total": "4.750",
  "payments": [
    {
      "method": "cash",
      "amount": "5.000"
    }
  ],
  "cashTendered": "5.000",
  "change": "0.250",
  "cashRetained": "4.750",
  "offlineReceiptNo": "OFF-7D31A4C2-00000042"
}
```

The original command also carries the restaurant bill evidence required by the merged financial writer.

**Permission.** Current `createSales`, restaurant access and applicable profile and financial authority. Manager reconciliation uses the authorized manager while preserving original attribution.

**Validation.**

- Resolve the explicitly named opening through the existing branch and shift operation.
- Match the original cashier, branch, profile and warehouse.
- Require the opening to remain open for ordinary cash posting.
- Preserve `checkOpenShiftForCash`.
- Require sufficient tender and exact change.
- Use the existing tender-list path without a conflicting single paid amount.
- Preserve existing accounting, stock, customer and quota validation.

**Processing.**

Call `planTenders` and the existing sale operation.

Use `nextCounterNumber(tx, tenantId, 'INV')` only inside a new authorized sale transaction.

Write the restaurant association, original offline reference and linked action result.

The KWD 4.750 example records:

```text
payments.amount                 5.000
payments.applied_amount         4.750
sales.cash_tendered             5.000
sales.change_amount             0.250
retained drawer cash            4.750
```

**Response.** Existing top-level sale `id`, `invoiceNo`, `restaurantOrderId`, `offlineReceiptNo`, confirmed amounts, applicable automatic batch and completion state.

**Errors.** Preserve existing financial errors. Return a review result for closed original shift, competing settlement, stock conflict or invalid captured evidence.

**Idempotency.** Recover the original sale before allocating another invoice or writing another effect.

## 7. On-account sale

Illustrative payment evidence:

```json
{
  "operation": "sale.create",
  "customerId": "20000000-0000-4000-8000-000000000001",
  "allocationId": "30000000-0000-4000-8000-000000000001",
  "currency": "KWD",
  "total": "4.750",
  "payments": [
    {
      "method": "credit",
      "amount": "4.750"
    }
  ]
}
```

**Permission.** Existing sale and applicable credit authority. Require the original approved offline allocation.

**Validation.**

- Existing authorized customer.
- Matching customer, device, tenant, currency and allocation.
- Positive customer remaining allowance.
- Positive aggregate device remaining allowance.
- Full bill amount within both.
- Applicable existing credit and profile rules.

Reject an absent customer or allowance.

**Processing.**

Record the receivable through the existing sales and GL writer.

The sale's paid amount remains zero for a fully on-account bill.

Do not write a cash payment or consume `customers.balance` as store credit.

Confirm the allocation consumption in the same transaction.

**Response.** Original sale, invoice, customer, receivable amount and confirmed allocation consumption.

**Errors.** `CUSTOMER_REQUIRED`, `CREDIT_NOT_AUTHORIZED`, `CUSTOMER_CAP_EXCEEDED`, `DEVICE_CAP_EXCEEDED` or `ALLOCATION_CHANGED`.

**Idempotency.** A repeated action changes the receivable and allowance once.

## 8. Electronic verification under Q2 A

A pending terminal attempt belongs to the protected original bill.

**Local request.**

```json
{
  "operation": "payment.verify",
  "method": "knet",
  "amount": "4.750",
  "currency": "KWD",
  "reference": "TERM01-20261212-0042",
  "terminalLabel": "TERM01",
  "capturedAt": "2026-12-12T16:18:00.000Z"
}
```

Retain the original terminal reference and amount. Reject card credentials or unrestricted slip contents.

The server stores evidence and returns `pending_verification` until the report is checked.

The original order remains protected. No financial receipt, received funds, drawer entry, inventory settlement or GL posting exists solely because the attempt was recorded.

### Confirm the terminal result

`POST /api/pos/offline/reviews/{reviewId}/verify-payment`

**Permission.** Original branch owner or manager with effective `manageSales`, applicable collection authority and restaurant access.

**Request.**

```json
{
  "decisionId": "40000000-0000-4000-8000-000000000001",
  "outcome": "approved",
  "method": "knet",
  "reference": "TERM01-20261212-0042",
  "amount": "4.750",
  "currency": "KWD",
  "reportReference": "TERM01-DAY-20261212",
  "reason": "Matched the original approval"
}
```

**Validation.** Verify the original reference, method, currency, amount, branch, terminal evidence and current bill state.

Protect one verified terminal transaction against being assigned to two sales. Use a durable unique original terminal identity within the tenant and applicable terminal namespace.

| Report result | Business result |
|---|---|
| Approved | Use the original settlement identity and existing sales tender writer once. |
| Declined | Record the original decline and leave the bill unpaid. |
| Unknown | Preserve pending status and payment protection. |
| Inconsistent | Hold for review. |
| Approved but another sale exists | Preserve the additional money for reconciliation. |

**Response.** 200 with the original attempt, verification outcome and linked sale when confirmed.

**Errors.** 403 for insufficient permission, 404 for concealed evidence, 409 for a conflicting sale or prior decision and 422 for mismatched report facts.

**Idempotency.** A repeated approval returns the original result. It cannot initiate another charge or posting.

Under Q2 B, disable new offline card and KNET attempts through the tender rule. Preserve recovery of legitimate pre-existing evidence.

## 9. Original opening and F3

The register cannot close an opening while it holds unresolved financial actions for that opening.

The server also checks known unresolved financial records before accepting a close request.

Keep the existing opening ownership, `createSales`, branch visibility and closing locks.

An offline device can be invisible to another register. Do not claim global knowledge of work that has never reached the server.

The existing F3 calculation remains authoritative.

```text
Expected cash = opening cash + retained cash movements
```

KWD 20.000 opening cash plus KWD 35.750 retained cash gives KWD 55.750 before unrelated movements.

On-account debt and pending terminal attempts add zero drawer cash.

### Late cash

If the explicitly named opening has closed:

1. Preserve the original opening, cashier, register, device and amount.
2. Create or recover a `late_cash` review.
3. Preserve original closure and variance.
4. Display the submitted amount, late amount and reconciliation state separately.
5. Require the approved payments reconciliation operation.
6. Record its resulting references and exact reconciled amount once.

Do not reopen the original shift, modify the submitted closure silently or allocate the sale to another shift.

Manager approval cannot bypass the financial operation's own authority and open-shift requirements.

## 10. Kitchen send

**Permission.** Effective station 5.0 restaurant management access in the original branch.

The local send must include all outstanding eligible quantities.

Illustrative evidence:

```json
{
  "operation": "kitchen.send",
  "batchId": "50000000-0000-4000-8000-000000000001",
  "clientOrderId": "60000000-0000-4000-8000-000000000001",
  "submittedAt": "2026-12-12T16:07:00.000Z",
  "items": [
    {
      "restaurantOrderItemId": "70000000-0000-4000-8000-000000000001",
      "quantity": 2,
      "itemName": "Karak Tea",
      "modifiers": [],
      "notes": "Less sugar"
    }
  ],
  "handoff": "not_handed"
}
```

Use a stable client line reference while a new line awaits confirmed mapping.

Validate each line against the original accepted price and preparation evidence.

Persist the local batch, submitted counters and action atomically.

An empty send creates no batch.

### Cashier presentation

Use the browser document presentation planned in `specs/004-kitchen-ticket-printing/contracts/documents.md` on its parked branch.

Show:

- Translated kitchen heading.
- Offline order reference, service type and original submission time.
- Stable batch reference.
- Permitted table and assigned server.
- Submitted quantities, item names, modifiers and preparation notes.
- Copy or uncertainty marker where applicable.

Exclude prices, payment details, private contact information and unrelated lines.

Offer browser print.

A blocked dialog shows a failure. A closed dialog does not establish delivery.

Before another original attempt, require an explicit disposition of any uncertain previous handoff.

### Record handoff

Use a new immutable `kitchen.handoff` action referencing the original batch.

Allowed dispositions are confirmed handed, confirmed not handed and uncertain.

A later correction preserves the previous history.

Record the reporting user and reported time.

The action cannot mark an allocation preparing, ready, served or acknowledged.

### Reconnect

Resolve the complete locally recorded handoff history before exposing the batch as a new preparation instruction.

Replay the batch through station 5.0's transaction-bound submission operation.

Keep its original UUID. Assign the confirmed `batch_no` under the order lock.

| Handoff | Kitchen result |
|---|---|
| Confirmed handed | Display once as recovered and previously handed off. Suppress another original preparation instruction and automatic original print. |
| Confirmed not handed | Present outstanding preparation once when eligible. |
| Uncertain | Present a verification-required state. Do not release a second original instruction. |
| Already departed | Preserve recovery history without recreating an active card. |

If a later handoff action is missing from the uploaded batch, keep the submission pending disposition until the device supplies its complete original history. Do not publish an unqualified preparation instruction during that gap.

**Response.** Confirmed batch ID, restaurant order ID, `batchNo`, `sentQuantity`, applicable disposition and confirmed order version.

**Idempotency.** One original `kitchen_orders` row for a successful non-empty send. A retry adds no allocations or original alert.

## 11. Settlement with held quantities

When paying an order with held quantities, preserve the automatic kitchen submission and financial attempt as one local acceptance boundary.

Reserve the original batch UUID before saving payment.

The financial command carries the automatic batch evidence. Do not enqueue an independent financial prerequisite that could publish a duplicate original batch.

At replay:

1. Lock the opening and restaurant bill through the merged financial operation.
2. Validate exact outstanding quantities.
3. Call the shared station 5.0 submission operation within the settlement transaction.
4. Write the sale and financial effects.
5. Record batch and payment results.
6. Apply station 5.0's payment visibility.
7. Commit and flush effects.

A failed automatic submission rolls back the financial effects.

A later financial failure rolls back the automatic submission.

Preserve the complete local evidence when either fails.

## 12. Payment and departure

Preserve station 5.0's rules:

- Earlier dine-in batches leave at qualifying settlement.
- An automatic dine-in settlement batch retains eligible paid work.
- Eligible takeaway and delivery batches remain until bump or full service.
- Completed and departed preparation never reopens automatically.
- Retractions remain available independently.
- Preparation status and departure remain separate.

A recovered handoff is an additional historical fact. It does not override these rules.

## 13. Linked sale completion

Preserve POS `runPostSaleSteps`.

Use the existing restaurant completion operation:

```json
{
  "status": "completed",
  "skipSaleCreation": true,
  "saleId": "80000000-0000-4000-8000-000000000001",
  "expectedUpdatedAt": "2026-12-12T18:06:29.456Z"
}
```

Require the confirmed sale association and authorized original restaurant scope.

An interrupted completion leaves the bill paid and awaiting completion.

Resume only the existing completion. Preserve accepted tip, receipt snapshots, recipe consumption, ownership and table release.

Do not create another invoice, tender, kitchen batch or original print.

## 14. Receipt and search

A completed local cash or on-account sale produces its original offline reference.

Render the frozen bill without any hosted request.

Include:

- Translated offline heading.
- Offline receipt number.
- Original transaction time.
- Branch and cashier.
- Restaurant order reference and service type.
- Original table and assigned server when applicable.
- Accepted lines, quantities, modifier-inclusive prices, modifiers and notes.
- Subtotal, discount, tax, total, tender, amount received, change and outstanding credit where applicable.

On-account documents identify the receivable explicitly.

Pending electronic acknowledgement carries the original attempt reference and a prominent unverified marker. It cannot display a paid receipt heading.

Preserve the existing `quickPrint` language, direction, escaping and supported receipt formats.

### Confirmed search

`GET /api/sales?search={reference}`

Apply existing authenticated sale-list access and branch filtering before returning records.

Search `sales.invoice_no` and `sales.offline_receipt_no` using the existing escaped search conventions.

`GET /api/sales/{id}` returns both references, the original transaction time, confirmed invoice and authorized settlement details.

**Errors.** Preserve existing authentication and concealed-resource behaviour.

**Idempotency.** Reads only.

A reprint uses the original snapshot and translated copy marker. Print failure does not change payment state or allocate a new receipt.
