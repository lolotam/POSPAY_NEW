# Restaurant settlement, kitchen and document contract

The [restaurant](../../002-order-to-kitchen-integrity/contracts/restaurant-orders.md), [kitchen](../../002-order-to-kitchen-integrity/contracts/kitchen.md) and [settlement](../../002-order-to-kitchen-integrity/contracts/settlement-and-reporting.md) contracts of station 5.0 are planned dependencies.

Use their actual merged transaction-bound operations.

## 1. Restaurant command mapping

| Command | Existing or planned operation |
|---|---|
| `order.create` | `POST /api/restaurant-orders` with its first billable lines. |
| `order.update` | `PUT /api/restaurant-orders/{id}` for permitted header adjustments. |
| `line.add` | `POST /api/restaurant-orders/{id}/items`. |
| `line.update` | `PUT /api/restaurant-orders/{id}/items/{itemId}` for permitted held portions. |
| `line.remove` | `DELETE /api/restaurant-orders/{id}/items/{itemId}`. |
| `kitchen.send` | Planned `POST /api/restaurant-orders/{id}/send`. |
| `kitchen.handoff` | The original batch's transaction-bound disposition operation. |
| `sale.create` | Existing `POST /api/sales` financial implementation. |
| `payment.verify` | Protected terminal evidence and manager-confirmed settlement operation. |
| `order.complete` | Versioned restaurant completion PUT with a verified sale association. |

Use permanent identities from the first prepared submission, online or offline. Preserve ordinary connected requests without requiring those fields. Reject invalid prepared envelopes. Both writers still enforce payment guards.

Preserve original permissions and existing valid business behaviour.

No offline command creates a generic held sale.

## 2. Order identity and versions

Use effective `manageRestaurantOrders` and applicable original branch and table authority.

On prepared registers assign `clientOrderId` before the first save.

Use the first billable items with creation.

Preserve the service type, table, customer, original instructions and applicable performer shares.

For a new offline line, require a valid UUID. Insert that exact UUID as `restaurant_order_items.id`.

Do not replace it with a generated server identity.

For an existing line, require its exact confirmed UUID and authorized parent.

Resolve `expectedUpdatedAt` from the original confirmed bill or the accepted predecessor.

Use station 5.0's parent lock and exclusive table ownership.

Return the confirmed server identity, version, quantities, accepted prices, payment protection and kitchen projection.

Reject stale, terminal, incorrectly associated or unauthorized mutations with the applicable 400, 403, 404, 409 or 422 response.

## 3. Captured pricing

Every local addition carries verifiable signed evidence for:

- Original snapshot.
- Item and selected modifiers.
- Applicable register profile.
- Accepted unit price.
- Tax inputs and eligibility.
- Authorized adjustment rules.
- Stable original line UUID.
- Original quantity and capture time.

Verify the historical signature and price membership before applying an offline addition.

Use station 5.0's accepted line semantics.

Keep current item and modifier activity checks.

When a verified KWD 2.500 item becomes KWD 2.750:

1. Preserve KWD 2.500 on the original line.
2. Record the captured and current prices.
3. Record quantity, original cashier, device and times.
4. Preserve KWD 2.750 on the refreshed menu.
5. Apply the refreshed price to future additions.

Deactivated items, deactivated modifiers and unverifiable prices require review.

Never accept a discretionary offline override.

## 4. Exact settlement adapter

The inspected `src/lib/validation/schemas/sales.ts` uses numeric coercion for several sale amounts.

The inspected sales and profile code can resolve current catalogue prices.

Provide an exact-text restaurant adapter before either operation can change historical accepted amounts.

Validate decimal text, supported currency, precision and storage range.

Reuse the merged station 5.0 `restaurant-bill.ts` financial projection.

1. Lock the authoritative restaurant order.
2. Read its accepted positive lines.
3. Multiply exact modifier-inclusive prices by quantities.
4. Validate the applicable header discount.
5. Sort by the original authoritative line UUID.
6. Allocate discount through station 5.0's planned `allocateDiscount`.
7. Calculate exact taxes on discounted lines.
8. Preserve applicable existing tip and delivery-fee policy.
9. Calculate the payable total.
10. Derive tender allocation, amount received and change.
11. Compare the complete submitted financial evidence.

The historical pricing adapter may accept only proved original prices for the approved offline command. Ordinary connected price resolution retains its current rules.

Use bigint minor units and exact decimal text.

| Currency | Minor digits |
|---|---:|
| KWD, BHD, OMR | 3 |
| SAR, AED, QAR | 2 |

Round half-up per line. Store monetary columns at scale 3.

A one-minor-unit difference fails.

The insertion order of equal-price lines cannot change the discount remainder or tax result.

## 5. Offline payment rules

The owner settled the eligible methods on 2026-12-12.

| Method | Required behaviour |
|---|---|
| Cash | Complete locally after durable preparation and confirmed collection. |
| On-account `credit` | Complete for an eligible known customer within both authorized limits. |
| Card | Record the standalone terminal transaction as pending verification. |
| KNET | Record the standalone terminal transaction as pending verification. |
| Other methods | Require connectivity. |

Require a single eligible method per bill.

Check enabled profile methods, applicable permissions, existing payment protection, original open shift, available authority and durable storage.

Refuse mixed offline tenders, gift cards, customer advances, loyalty redemption, refunds, post-payment voids, shift opening, shift closing and reports.

Create no deferred command for a refused operation.

## 6. Cash settlement

Illustrative evidence:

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

The actual command contains the complete restaurant and signed pricing evidence.

### Local collection

Persist the original protected preparation before instructing the cashier to accept cash.

Reserve the required action identity, receipt sequence and automatic batch facts.

After confirmation, commit the accepted payment, applicable batch, bill protection, receipt and sealed evidence together.

If the handoff is uncertain, retain the preparation without representing it as a completed sale.

### Interrupted cash registration and release

On first sync or protected intake of `prepared_uncertain`, reserve or recover the original `sale.create` action and open its review. Lock the opening and restaurant parent. Verify original tenant, branch, order, actor, amount and identity. Atomically set `restaurant_orders.pending_offline_action_id` and persist evidence and history. Make no sale or drawer entry. If no parent exists, retain the guard by tenant and client order ID. Serialize creation against that identity and bind the guard before the parent can be settled.

Recover a matching sale or registration. Never replace another attempt or an invoice. Preserve competing money for reconciliation. Under the same parent lock both `POST /api/sales` and `PUT /api/restaurant-orders/{id}` check the invoice, pointer and unresolved attempts. Refuse competing collection with `409 PAYMENT_VERIFICATION_PENDING`. Show protection on authorized bill reads. A disconnected attempt is unknown to the server until receipt.

Only the authorized original resolution may settle. Clear the matching pointer in the same transaction as confirmed settlement, verified no cash or full evidenced financial disposition. Retain protection for unknown, partial, rejected, quarantined or pending late money. Keep any other unresolved guard effective. Rollback restores protection. Retry never collects again.

### Ordinary server settlement

Require original authorized `createSales`, restaurant access and applicable financial authority.

Always supply the original `posOpeningEntryId`.

Validate original tenant, cashier, profile, branch and warehouse.

Preserve ordinary `checkOpenShiftForCash`.

Never use fallback discovery of a newer opening for offline work.

Use the existing `planTenders` path and server financial implementation.

Do not combine a tender list with a conflicting single paid amount.

Write:

```text
payments.amount                 5.000
payments.applied_amount         4.750
sales.cash_tendered             5.000
sales.change_amount             0.250
retained drawer cash            4.750
```

Call `nextCounterNumber(tx, tenantId, 'INV')` only when creating a new accepted sale.

**Response.** Confirmed sale ID, server invoice, original receipt number, restaurant order ID, exact amounts, automatic batch identity and linked-completion state.

**Idempotency.** Recover the original sale before allocating another invoice or financial effect.

Hold closed-opening work through the late-sale operation in the [review contract](review-and-recovery.md).

## 7. Capped on-account settlement

Use the existing on-account tender method `credit`.

```json
{
  "operation": "sale.create",
  "customerId": "20000000-0000-4000-8000-000000000001",
  "generationId": "30000000-0000-4000-8000-000000000001",
  "allocationId": "40000000-0000-4000-8000-000000000001",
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

### Local validation

Require:

- Existing known eligible customer.
- Positive personal remaining credit at the original snapshot.
- Matching authorized customer assignment and generation.
- Positive remaining installation capacity.
- Exact amount within both remaining limits.

Use one installation-wide balance across cashiers and authorized branch transitions.

Atomically reserve the amount against the customer assignment and installation generation.

Missing assignment means zero available offline credit.

### Server validation

Acquire the customer lock and applicable allocation and installation locks.

Calculate the true tenant-wide posted exposure and reservations through the rules in [data-model.md](../data-model.md#29-pos_offline_credit_allocations).

Verify the original signed assignment.

Consume the original reservation once in the same transaction as the sale.

A changed limit or missing assignment requiring review cannot erase the original sale evidence.

### Posting

Use the existing receivable treatment.

For a fully on-account sale, the paid amount is zero. The outstanding financial amount remains a receivable.

Do not consume `customers.balance` or write a money tender for the receivable.

Do not increase drawer cash.

**Response.** Confirmed sale, invoice, original customer, receivable amount and allocation consumption.

**Errors.** `CUSTOMER_REQUIRED`, `CREDIT_NOT_AUTHORIZED`, `CUSTOMER_CAP_EXCEEDED`, `DEVICE_CAP_EXCEEDED` or `ALLOCATION_CHANGED`.

**Idempotency.** One receivable and one allocation consumption per accepted financial identity.

### Connected credit writes

Use the same customer lock and aggregate guard for applicable connected credit increases.

Apply the guard to POS sales and Orders settlement. Include other existing invoice writers when they can create customer debt against a reserved customer.

The implementation inventory must cover applicable work-order, sales-order, vehicle and other sale creation paths.

Coordinate payment application, cancellation, reconciliation and returns with the same exposure calculation.

A connected sale cannot spend the amount reserved for an offline installation.

## 8. Standalone card and KNET

The example shows capture confirmation linked to the immutable preparation.

```json
{
  "operation": "payment.verify",
  "method": "knet",
  "terminalId": "TERM01",
  "businessDate": "2026-12-12",
  "reference": "000042",
  "amount": "4.750",
  "currency": "KWD",
  "capturedAt": "2026-12-12T16:18:00.000Z"
}
```

Before terminal use persist the action ID, idempotency key, original scope, bill and version, opening, method, terminal ID, business date, requested amount, currency, device time and required kitchen facts. Protect the bill. No reference or approval code is required yet.

At capture confirmation append separately signed evidence for the same action. Require the terminal reference, exact actual amount, approval code if shown and capture time. Verify method, terminal, business date and currency. Preserve discrepancies for review. Never edit the preparation.

After interruption retain the original ID and preparation, record `prepared_uncertain` and preserve known facts. Use review §13 with decision ID, revision, reason and physical evidence. Unknown fields stay unknown. Protect the bill until verified resolution. Never retry a charge.

Preserve meaningful leading zeros.

Never store card numbers, security codes, tracks, provider credentials or unrestricted terminal slips.

### Local result

The bill becomes pending verification.

Display an unverified acknowledgement.

Do not produce a paid receipt or report received funds.

Do not initiate another charge.

### Server registration

Resolve the original restaurant order and lock it.

If a matching terminal action already exists, recover its current authorized outcome.

If another settlement exists, preserve the competing physical payment evidence for reconciliation.

Otherwise register the pending action and set `restaurant_orders.pending_offline_action_id` in the same transaction.

Check previously confirmed report coverage.

Return the applicable terminal state:

- `awaiting_report`.
- `unmatched`.
- `inconsistent`.
- `matched_approved`.
- `matched_declined`.

### Protection in both writers

The following operations lock the same restaurant parent before collection:

```text
POST /api/sales
PUT /api/restaurant-orders/{id}
```

Both inspect the invoice and all protected cash and electronic attempts.

Refuse ordinary collection with 409 `PAYMENT_VERIFICATION_PENDING` when a protected attempt exists.

Expose the protection through running-bill list and detail responses.

Approval can settle only the matching original protected attempt.

A confirmed decline releases the protection under the lock.

An unknown, absent or conflicting report entry leaves the bill protected.

### Report matching

Use the manager-confirmed report operation in the [review contract](review-and-recovery.md#7-confirm-a-terminal-report). Use first durable server receipt in tenant time and the terminal business date. Apply the five-minute review tolerance there. Never use device time for coverage.

An original verified approval creates one sale using the existing `card` or `knet` tender and original reference.

The existing financial writer must never invoke another terminal charge.

Confirm a unique approved terminal assignment before posting.

If the opening closed while the payment was pending, require M1 reconciliation before financial completion.

## 9. Original opening and F3

The original register must block closing its opening while it holds unresolved financial work.

The server checks known applicable unresolved work under the opening lock.

It cannot know about disconnected commands that have never reached the server.

A server-known terminal attempt can remain pending when another authorized closing path or earlier close has already completed. Preserve its original opening for reconciliation.

Use:

- `loadShiftDrawerEntry`.
- `computeShiftDrawerSummary`.
- `computeShiftKeptByMethod`.

Count cash retained on an open shift exactly once. For a closed shift use only the separate “late sales” line. Never change submitted expected cash, actual cash or variance.

```text
Opening cash                  KWD 20.000
Retained offline cash         KWD 35.750
Expected cash                 KWD 55.750
```

On-account debt and pending or confirmed electronic payments contribute zero retained cash.

Do not insert another drawer movement outside the existing accepted financial effects.

Keep the submitted closing snapshot bounded by the original closing time. Qualify the closing, opening, payment and sale queries explicitly by tenant.

Load approved late adjustments separately.

## 10. Kitchen submission

Use the station 5.0 transaction-bound submission operation.

Require effective restaurant command access in the original branch.

Submit all outstanding eligible portions once.

```json
{
  "operation": "kitchen.send",
  "batchId": "50000000-0000-4000-8000-000000000001",
  "submittedAt": "2026-12-12T16:07:00.000Z",
  "items": [
    {
      "restaurantOrderItemId": "60000000-0000-4000-8000-000000000001",
      "quantity": 2,
      "itemName": "Karak Tea",
      "modifiers": [],
      "notes": "Less sugar"
    }
  ]
}
```

The first saved submission has `unspecified` handoff.

Save the batch, original quantities, accepted instructions and submitted counters atomically.

A subsequent send contains only further held portions.

An empty send creates no new batch.

### Record a disposition

Each local disposition receives an increasing revision.

```json
{
  "batchId": "50000000-0000-4000-8000-000000000001",
  "revision": "2",
  "disposition": "handed",
  "reportedAt": "2026-12-12T16:08:00.000Z"
}
```

Allowed local dispositions are `handed`, `not_handed` and `uncertain`.

A print dialog opening, closing or cancellation cannot establish handoff.

Require explicit disposition before repeating an uncertain original instruction.

A disposition cannot change preparation status.

### Freeze before replay

Under the installation writer, capture:

```json
{
  "batchId": "50000000-0000-4000-8000-000000000001",
  "frozenRevision": "2",
  "disposition": "handed",
  "historyDigest": "sha256-hex",
  "evidenceDigest": "sha256-hex",
  "deviceSignature": "base64url-signature"
}
```

Include all required history through the frozen revision.

Store the signed evidence alongside the immutable original submission.

Require the same frozen evidence on retry.

If evidence spans request boundaries, the server must receive and validate the declared revision before publishing actionable preparation.

Block original reissue while frozen evidence is in flight.

A subsequent correction uses a new revision and explicit authorized processing.

### Confirmed result

Preserve the original batch UUID and assign `batch_no` under the restaurant lock.

| Disposition | Confirmed kitchen result |
|---|---|
| `unspecified` | Hold original preparation release and require disposition. |
| `handed` | Display recovered history once. Suppress another original instruction. |
| `not_handed` | Preserve delivery obligation and present outstanding work once when eligible. |
| `uncertain` | Show verification required. Prevent another original instruction. |
| `resolved` | Apply the recorded authorized disposition once. |

**Response.** Confirmed order ID, batch ID, `batchNo`, `sentQuantity`, frozen revision, confirmed disposition, delivery obligation and order version.

**Idempotency.** A repeated submission creates no additional header, allocation, preparation alert or original document.

## 11. Automatic settlement batch

When held quantities remain at payment, reserve one automatic batch UUID and the complete required submission facts.

Persist them in the local settlement boundary.

Freeze the automatic handoff evidence through the same protocol as an explicit send.

Do not create an independent original send for the same quantities.

During confirmed settlement:

1. Lock the original opening and restaurant bill.
2. Verify the accepted financial evidence.
3. Validate the original outstanding quantities.
4. Call station 5.0's shared submission operation inside the financial transaction.
5. Store the original batch UUID, disposition and delivery obligation.
6. Record the sale and financial effects.
7. Apply payment visibility.
8. Commit the original command result.
9. Flush deferred effects.

A failed automatic submission rolls back the sale.

A failed financial write rolls back the automatic submission.

When terminal verification remains pending, preserve required kitchen work independently of claiming that payment succeeded. Use the original batch identity when eventual settlement checks remaining quantities.

## 12. Departure and outstanding delivery

Preserve station 5.0's confirmed rules:

- Earlier dine-in batches depart at qualifying settlement.
- An automatic dine-in settlement batch retains eligible paid work.
- Eligible takeaway and delivery preparation remains until bump or full service.
- Terminal preparation and departure do not reopen automatically.
- Retraction evidence remains separate.

Add an authorized outstanding-delivery projection to the existing kitchen reconciliation reads.

`GET /api/kitchen-orders?offlineDeliveryRequired=true`

**Permission.** Existing effective kitchen access and original restaurant branch.

Include unresolved offline delivery obligations regardless of `left_screen_at`.

Return original batch identity, submission time, original quantities, surviving quantities, withdrawals, handoff state, departure and required next action.

Exclude tender amounts and private customer details.

A departed batch is displayed in the outstanding recovery section. It is not recreated as an active preparation card.

A confirmed local handoff clears the delivery obligation without marking food prepared.

An authorized kitchen delivery acknowledgement or explicit reviewed disposition clears the obligation once.

Apply existing preparation, cancellation and withdrawal checks before offering delivery.

An incomplete or uncertain disposition stays visible.

The kitchen must discover outstanding work even if it reconnects after the entire order and settlement have committed.

## 13. Durable completion

Replace the prepared-register use of fire-and-forget completion in `runPostSaleSteps`.

Persist one stable linked-completion command after the original sale has been confirmed.

```json
{
  "status": "completed",
  "skipSaleCreation": true,
  "saleId": "70000000-0000-4000-8000-000000000001",
  "expectedUpdatedAt": "2026-12-12T18:06:29.456Z"
}
```

Retain the original sale and confirmed payment version.

Use the station 5.0 completion operation.

A paid bill awaiting completion remains protected.

Retry only the linked completion. Preserve the verified tip, accepted sale snapshots, recipe treatment, table ownership and release rules.

A recovered completion must create no invoice, tender, submission or original print.

## 14. Offline receipts and kitchen documents

Render documents from frozen local facts using escaped HTML, cached fonts and localized styles.

Use the browser's print presentation and the applicable existing `quickPrint` conventions.

### Original receipt

Include:

- Translated offline heading.
- Device-prefixed receipt reference.
- Original transaction time.
- Branch and cashier.
- Original restaurant order reference.
- Service type, table and assigned server where applicable.
- Accepted lines, quantities, modifiers and notes.
- Modifier-inclusive amounts.
- Subtotal, discount, tax, total, tender, received amount, change and outstanding receivable where applicable.

An on-account receipt identifies the unpaid receivable.

A pending terminal acknowledgement identifies the original attempt and prominent unverified state.

### Kitchen ticket

Include original order and batch identity, service type, permitted table, original submission time, assigned server, quantities, item names, modifiers and preparation notes.

Exclude prices, original payment amounts and private contact information.

Preserve withdrawal and remaining-quantity evidence on applicable confirmed copies.

### Original presentation ownership

The accepted local sale owns its original offline receipt.

Persist presentation state before invoking automatic browser print.

A response recovery, resumed completion or synchronization cannot invoke another original print.

An explicit replacement document carries a translated copy marker and preserves original facts.

If browser printing cannot start, retain the document and show an actionable failure.

Do not claim physical success from browser dialog closure.

### Supported platforms

Promise browser printing on a cashier PC or laptop with an OS-installed printer.

Allow a kitchen PC to print confirmed tickets from the KDS page.

Use iPads for ticket and receipt screen presentation.

Do not introduce a server renderer, print queue, print agent or printer protocol.

## 15. Receipt lookup and tenant isolation

`GET /api/sales?search={reference}`

Qualify the sale query with `sales.tenantId` explicitly.

Apply the authorized branch filter before search, counts and pagination.

Search escaped `sales.invoiceNo` and `sales.offlineReceiptNo`.

`GET /api/sales/{id}`

Resolve the sale by both tenant and sale ID. Apply current branch visibility before returning it.

Qualify all touched customer, item, performer, payment, restaurant, receipt, opening and profile relationships by tenant.

Preserve the existing authorized sale-detail permissions.

Return the original offline reference, final invoice number, accepted snapshots and applicable settlement history.

Return 404 for missing or inaccessible sales.

A tenant can have the same offline reference text as another tenant. No search or count can disclose the other company's sale.

Read-only operations create no payment or printing effect.
