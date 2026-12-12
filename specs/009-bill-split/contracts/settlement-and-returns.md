# Part settlement, returns, receipts and reporting contract

**Station**: 5.1

Extend [station 5.0 settlement](../../002-order-to-kitchen-integrity/contracts/settlement-and-reporting.md).

Use the [split contract](bill-split.md) and [data model](../data-model.md).

## 1. Shared financial entry

1. Authenticate the company, user and membership.
2. Validate the operation-specific request and resources.
3. Check effective authority and original branch visibility.
4. Resolve authorized station 1.10 replay before mutable admission.
5. Resolve the applicable opening, register, warehouse, profile and financial eligibility.
6. Acquire locks in [data-model.md §14](../data-model.md#14-lifecycle-and-transaction-boundaries) order.
7. Apply the operation-specific admission below.
8. Reconstruct the accepted financial evidence.
9. Apply applicable tender, customer, balance and loyalty rules.
10. Commit financial effects, audit and idempotency atomically.
11. Publish authorized effects after commit.

| Operation | Admission |
|---|---|
| New POS settlement | Exact order version and selected unpaid part on an eligible open or closed split |
| New Orders settlement | Exact order version and selected unpaid part on a closed split |
| Protected part settlement | Protected order version, original financial key, selected part and matching intent |
| Terminal evidence or review | Attempt revision and locked stored protected version under §5 |
| Later collection | Issued invoice and locked outstanding evidence under §8 |
| Return | Original invoice and current return entitlement under §10 |
| Linked completion | Verified current invoice relationships under §7 |

The evidence and later-collection operations are explicit exceptions to ordinary selected-part and order-version requests.

Recheck current authorization before replay. Recover committed success after shift closure, stock changes or customer balance changes.

## 2. POS settlement

`POST /api/sales`

Require `createSales`, `manageRestaurantOrders`, original branch access and applicable financial controls.

Preserve `sale.create`, the existing method and route fingerprint, and historical unsplit fingerprints. Include complete split evidence in new request hashes.

### Request

Use a strict split variant.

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
    { "method": "cash", "amount": "3.250" }
  ]
}
```

For an exact fractional line, replace `quantity` with `quantityShare`.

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

Require exactly one quantity representation. Reject client-selected posting quantities.

Preserve accepted customer, modifiers, notes, performers, taxes, loyalty, cost centre and applicable tender evidence.

`tipAmount` is the allocated original tip. `additionalTipAmount` belongs only to this invoice.

Reject missing, duplicated or substituted lines, changed instructions, altered adjustments and financial discrepancies.

Enforce 200 cart lines and 20 payment tenders.

### Response

Return 200 with the existing top-level sale ID and confirmed part state.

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

`completionRequired` is true only when every current part has an original invoice and operational completion remains outstanding.

## 3. Orders settlement

`PUT /api/restaurant-orders/{id}`

Require `manageRestaurantOrders`, `createSales` and merged B9 authorization.

A new collection requires a closed order and selected unpaid part.

After POS settlement on an open order, use [operational close](bill-split.md#9-operational-close-and-mutation-guards) before a new Orders collection.

Use the merged B9 tender structure.

```json
{
  "status": "completed",
  "restaurantBillPartId": "20000000-0000-4000-8000-000000000002",
  "expectedUpdatedAt": "2026-12-12T12:04:00.000Z",
  "posOpeningEntryId": "50000000-0000-4000-8000-000000000001",
  "total": "2.000",
  "additionalTipAmount": "0.000",
  "payments": [
    { "method": "cash", "amount": "2.000" }
  ]
}
```

`status: "completed"` invokes the settlement operation. A partial settlement leaves the order closed.

Reconstruct financial contents from the locked allocation. Reject cart and price overrides.

Apply the same tender limits, credit, loyalty, inventory, protection and settlement rules as POS.

Return 200 with the updated order, accepted invoice, remaining obligations and completion state.

The final Orders settlement may complete the order in its transaction.

Resolve replay before checking current order status.

## 4. Shared tender and reduction rule

Apply one operation-aware eligibility rule.

| Method or reduction | Part settlement | Later collection |
|---|---|---|
| Cash | Applicable open shift | Applicable collecting opening |
| Card | Protected terminal collection | Protected terminal collection |
| KNET | Protected terminal collection | Protected terminal collection |
| Bank transfer | Existing authorization and evidence | Existing authorization and evidence |
| Gift card | Validated card and atomic redemption | Refuse without an atomic later-card operation |
| On-account `credit` | Existing customer and credit rules | Refuse as money |
| Store credit through `creditAmount` | Balance-backed operation | Balance-backed operation |
| Loyalty | D2 | Refuse new redemption |
| Additional tip | Authorized pre-issue operation | Refuse |
| Provider-page `online` | Never manually recorded | Never manually recorded |

Preserve profile restrictions, method evidence and existing permissions.

Use `planTenders` where applicable.

Require full coverage for part settlement. Allow valid partial later collection against outstanding debt.

Reject unsupported noncash excess, prohibited change with receivables and arbitrary uncovered settlement amounts.

Keep gross tender, applied amount and cash change distinct. Preserve advance validation and mixed-tender restrictions.

Store-credit-only operations use `creditAmount` without fabricated money.

### D1. On-account

Require an eligible named customer and applicable financial authority.

Reuse ordinary credit admission and merged concurrency protection. Preserve unlimited treatment without a configured limit.

A KWD 3.250 invoice accepted fully on account creates a KWD 3.250 obligation and no monetary payment.

Financial invoice status may remain `pending` or `partial`. The restaurant part is settled when its complete obligation is accepted.

### D2. Loyalty

Apply [data-model.md §12](../data-model.md#12-settlement-credit-and-loyalty).

Revalidate the active program, tier, exact rates, minimum, locked points and pre-tip maximum.

Reject excessive redemption. Neither tip increases the ceiling.

Use exact scaled integer earning and cumulative reversal through the merged payment behaviour.

### Zero invoice

Require `confirmZero: true`, a non-empty allocation, zero amount due, no monetary tender and no change.

Create the original invoice and receipt. Preserve stock reservation, actual issuance and applicable cost posting.

## 5. Standalone terminal protection

Cover physical card and KNET collection for `pos_settlement`, `orders_settlement` and `later_collection`.

### Prepare

`POST /api/restaurant-orders/{id}/split`

Use `action: "protect_payment"` before terminal instructions.

```json
{
  "action": "protect_payment",
  "expectedUpdatedAt": "2026-12-12T12:10:15.000Z",
  "attemptKey": "90000000-0000-4000-8000-000000000001",
  "operation": "pos_settlement",
  "restaurantBillPartId": "20000000-0000-4000-8000-000000000001",
  "posOpeningEntryId": "50000000-0000-4000-8000-000000000001",
  "allocationDigest": "8ef65cb17874c1cf32165b54d93b11c289a77fef10c99b0f912db4d79146120d",
  "currency": "KWD",
  "allocatedTotal": "3.250",
  "additionalTipAmount": "0.250",
  "creditAmount": "0.000",
  "loyaltyPointsRedeemed": 0,
  "total": "3.500",
  "payments": [
    { "method": "cash", "amount": "1.000" },
    {
      "method": "knet",
      "amount": "2.500",
      "terminalId": "TERM01",
      "businessDate": "2026-12-12"
    }
  ]
}
```

`allocationDigest` is the confirmed allocation digest stored in `restaurant_orders.split_allocation_digest` and returned by the §3 read of [bill-split.md](bill-split.md). Terminal preparation and every later settlement compare it with the stored value under the order lock; a mismatch returns `409`. `previewDigest` is never accepted here.

For later collection, use `operation: "later_collection"`, `saleId`, `expectedOutstanding`, currency and the complete proposed collection. Derive the part and order under §8. Omit `restaurantBillPartId` and `expectedUpdatedAt`.

Verify the route order matches the invoice-derived order. Permit completed orders.

Record every ordered tender, applicable gift-card identity, reduction, extra tip, receivable, cash, change and advance disposition.

Use separate preparation and financial idempotency keys. `attemptKey` identifies the eventual financial operation.

### Protected version

Under applicable opening, order, part and invoice locks:

1. Validate operation-specific admission.
2. Check that no conflicting protection exists.
3. For settlement require an unpaid part. For later collection require the issued invoice and matching outstanding evidence.
4. Construct the immutable preparation.
5. Save the original order version.
6. Advance the order version once and save the protected version.
7. Set `attemptRevision` to 1.
8. Return the protected evidence.

```json
{
  "state": "prepared",
  "attemptKey": "90000000-0000-4000-8000-000000000001",
  "attemptRevision": 1,
  "protectedUpdatedAt": "2026-12-12T12:10:16.000Z",
  "intentDigest": "516b84a456bfb70733d98d90fdad538d7e9a4902cbf19f3f5cc45d4c43b9d451",
  "terminalLegs": [
    {
      "index": 1,
      "method": "knet",
      "terminalId": "TERM01",
      "amount": "2.500",
      "currency": "KWD"
    }
  ]
}
```

A protected POS or Orders financial request supplies the protected version as `expectedUpdatedAt`.

Protected later collection relies on the stored protected version and locked invoice evidence.

### Physical collection

Display the exact amount and method for each prepared terminal leg.

Record its actual outcome, amount, reference, terminal, business date, currency, capture time and applicable approval code.

Do not operate another terminal leg while an outcome is uncertain.

Record any received cash against the original plan.

Never retry a physical charge automatically. Never hold an open database transaction during terminal interaction.

### Revision-based commands

`record_terminal_evidence` and `resolve_terminal_payment` omit `expectedUpdatedAt`.

Require a command-specific idempotency key, `attemptKey` and exact `expectedAttemptRevision`.

After authorized replay resolution, lock the original order and active attempt. Verify tenant, branch, underlying operation, immutable digest, protected order version, current revision and selected or derived financial ancestry.

Reject stale revisions with `STALE_ATTEMPT`. Reject changed protected evidence without clearing protection.

An accepted evidence change increments the revision once. Evidence append leaves the protected order version unchanged.

A release or successful finalization clears both pending fields and advances the order version atomically.

### Append evidence

`POST /api/restaurant-orders/{id}/split`

```json
{
  "action": "record_terminal_evidence",
  "attemptKey": "90000000-0000-4000-8000-000000000001",
  "expectedAttemptRevision": 1,
  "legIndex": 1,
  "terminalId": "TERM01",
  "businessDate": "2026-12-12",
  "reference": "000042",
  "actualAmount": "2.500",
  "currency": "KWD",
  "outcome": "approved",
  "capturedAt": "2026-12-12T15:10:30+03:00"
}
```

Require the authorized original operator or authorized resolver.

Match immutable leg identities. Preserve any amount discrepancy as review evidence. Never modify the prepared terms.

Return the resulting revision and state.

A confirmed matching approval permits exact finalization. A definitive decline permits release only after verifying that every physical leg is resolved and no money was retained.

Interruption, discrepancy or partial approval requires review.

### Finalize

Submit through the original POS, Orders or later-payment endpoint.

Require the original financial `Idempotency-Key`, matching `attemptKey`, `intentDigest`, protected version validation, complete unchanged terms and verified results for every applicable leg.

Revalidate current authorization, balances, applicable credit, invoice outstanding and stock.

Record each verified terminal reference uniquely.

Commit the original financial operation once and clear protection in the same transaction.

A failed financial admission after physical approval retains protection and evidence.

### Manager review

Expose pending state through authorized order and invoice reads.

Block conflicting collection, replacement, cancellation, redistribution and changes to the protected financial obligation.

Require `manageSales`, original branch access and applicable financial authority.

Reconcile physical transaction or settlement reports. An absent entry is insufficient evidence of decline.

`POST /api/restaurant-orders/{id}/split`

```json
{
  "action": "resolve_terminal_payment",
  "attemptKey": "90000000-0000-4000-8000-000000000001",
  "expectedAttemptRevision": 2,
  "decisionId": "91000000-0000-4000-8000-000000000001",
  "decision": "verified_approved",
  "evidenceReference": "TERM01 closing report 2026-12-12",
  "reason": "Matched the original terminal receipt",
  "terminalResults": [
    {
      "legIndex": 1,
      "terminalId": "TERM01",
      "businessDate": "2026-12-12",
      "method": "knet",
      "reference": "000042",
      "amount": "2.500",
      "currency": "KWD",
      "result": "approved"
    }
  ]
}
```

| Decision | Consequence |
|---|---|
| `verified_approved` | Finalize the complete original operation through its financial writer |
| `verified_declined` | Release only when no approved or received money remains and no approval requires compensation |
| `verified_compensated` | Record complete external restitution and release without a PosPay financial operation |
| `review_required` | Append evidence and retain protection |

Record the resolver separately from the original operator. Preserve decision identity and command replay.

Key ownership: the durable authority for a protected attempt is `restaurant_bill_parts.pending_attempt` and its `attemptKey`, not an idempotency row. Idempotency rows follow the existing helper unchanged, including its seven-day cleanup (`src/app/api/cron/cleanup-idempotency-keys/route.ts`).

- The cashier's financial request uses the existing helper as is. When the attempt becomes uncertain, that request completes with a stored response naming the protected `attemptKey` and state; its replay returns that response under the existing ownership and active-membership checks (a revoked membership gets `403`).
- The manager's resolution is a separate command with its own idempotency key. It locks the attempt by `attemptKey` and `expectedAttemptRevision`, runs the stored canonical snapshot in its own transaction, and returns the financial result. Nothing is written to the cashier's key row.
- The financial result, compensation and closure are recorded on the attempt. A second resolution of a closed attempt returns its recorded result. A compensated `attemptKey` can never create a charge, whether or not any idempotency row still exists; a new collection needs a fresh preparation.
- Anyone authorized reads the outcome through the §3 read of [bill-split.md](bill-split.md).

Test both actors, a revoked membership, a resolution after the cashier's idempotency row was cleaned up, and reuse of a compensated `attemptKey`.

A manager-completed financial result belongs to the original financial attempt. Its authorized retry recovers the same result.

### Compensated partial approval

Use `verified_compensated` when the original prepared plan cannot be completed and all accepted physical value has been restored externally.

Require the following additional evidence for every approved terminal leg.

- Original terminal, business date, method, approval reference, amount and currency.
- Linked external void, reversal or refund reference.
- Confirmed final compensation status, amount, currency and completion time.
- Source report reference and explicit relationship to the original approval.

Include confirmed outcomes for all other legs. Account for every cash amount received and returned.

Example for the approved KNET leg where the cash leg was never received:

```json
{
  "action": "resolve_terminal_payment",
  "attemptKey": "90000000-0000-4000-8000-000000000001",
  "expectedAttemptRevision": 3,
  "decisionId": "91000000-0000-4000-8000-000000000002",
  "decision": "verified_compensated",
  "evidenceReference": "TERM01 reconciliation report 2026-12-12",
  "reason": "The approved KNET leg was reversed in full",
  "terminalResults": [
    {
      "legIndex": 1,
      "terminalId": "TERM01",
      "businessDate": "2026-12-12",
      "method": "knet",
      "reference": "000042",
      "amount": "2.500",
      "currency": "KWD",
      "result": "approved",
      "compensation": {
        "kind": "reversal",
        "reference": "000043",
        "originalReference": "000042",
        "amount": "2.500",
        "currency": "KWD",
        "status": "confirmed",
        "completedAt": "2026-12-12T15:20:00+03:00"
      }
    }
  ],
  "cashReceived": "0.000",
  "cashReturned": "0.000"
}
```

Verify compensation separately per approval. Reject duplicate evidence, mismatched amounts, wrong references, pending reversals and unresolved legs.

Require exact equality of received and restored amounts by method and currency. Never offset one tender's shortage against another.

Require absence of a committed financial result for the attempt. If a result exists, recover it and use the existing authorized return process.

Persist the immutable manager disposition and evidence, increment the revision, clear protection and advance the order version in one transaction.

Return `state: "compensated"` with the decision identity and current order version.

The original part remains unpaid or the existing invoice retains its prior outstanding amount.

Create no PosPay invoice, payment, refund, drawer movement, stock movement, balance adjustment or voucher.

A duplicate decision returns its recorded result. The compensated `attemptKey` cannot create a subsequent charge, even after idempotency cleanup. A new collection requires a fresh key and current admission.

### Closed opening

Block ordinary closure while known unresolved financial work belongs to the opening.

If the opening already closed, reject ordinary finalization.

Require manager-reviewed original opening and submitted closure IDs, protected intent, terminal report, already-counted cash, separately received cash, evidence reference, reason and decision ID.

Apply [M1 late reconciliation](../../006-offline-pos/contracts/review-and-recovery.md).

For noncash-only operations require zero physical cash fields.

Preserve original attribution. Record approved late activity separately. Never reopen the shift, modify submitted figures or assign historical money to a different opening.

Compensation must also preserve closed snapshots and retain external restitution evidence.

## 6. Financial transaction and accounting

Use the merged transactional sale writer.

For each new part sale:

1. Resolve replay and lock the applicable opening and parent.
2. Validate selected part, accepted allocation and financial evidence.
3. Preserve customer and gift-card ordering.
4. Reserve `INV` through `nextCounterNumber`.
5. Submit outstanding original quantities on first settlement.
6. Establish usage ownership before inventory locks.
7. Insert the sale and lock applicable inventory.
8. Reserve indivisible sources at first affected settlement. Verify existing reservation ownership on later settlement.
9. Establish or reuse source cost.
10. Write financial lines, actual stock assignments, payments, balances, loyalty and accounting.
11. Associate the original invoice with the part.
12. Advance the version and apply departure and applicable completion.
13. Complete audit and idempotency transactionally.

Follow [data-model.md §§10 and 14](../data-model.md#10-quantity-inventory-and-cost).

A zero-tick share can reserve outstanding indivisible stock without physically issuing it. Reject competing sales of the reserved unit or serial.

Consume reservations only through assigned physical posting. Preserve reservations through Q4.

A failed transaction rolls back the counter, kitchen work, new reservations and all financial effects.

### Accounting

Use `postIfEnabled` from the merged `src/lib/accounting/post-if-enabled.ts`.

Keep underlying posting functions in `src/lib/accounting/auto-post.ts`.

Apply the shared operation to applicable sales, returns, monetary refunds, later collections, store-credit applications and specialized gift-card and advance postings.

Preserve existing voucher ownership. Never duplicate effects already included in a sale voucher.

Supply saved allocated cost to `postSaleToGL` for original and reversed costs.

A zero-price tracked invoice can require a cost-only voucher.

Count every cash movement once in its drawer. Post at most once and exactly once when `autoPostSales` is on.

With auto-post off, preserve the business result without automatic GL entries.

An enabled missing required result, missing component or failed voucher aborts the financial operation. Preserve the shared helper's `PostingRequiredError` behaviour.

Successful replay never posts again.

## 7. Kitchen and completion

### First settlement

Submit all outstanding positive original quantities once through station 5.0's transaction-bound operation.

Store the automatic batch identity. Create no batch when nothing remains.

### Intermediate settlement

Keep earlier preparation visible. Do not resend, consume recipes, depart existing work or release the table.

### Final settlement

Verify every current original invoice.

Apply station 5.0's dine-in departure rule. Earlier eligible batches depart without fabricated service. Preserve the first-settlement automatic batch until bumped or fully served.

Preserve previous departure times.

### Linked completion

Extend `runPostSaleSteps` to complete only after every part is invoiced.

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

Apply existing linked-completion authority and replay.

Verify the provided association and every current original invoice relationship.

Reject completion while any part remains uninvoiced, including zero-value parts.

Completion-only recovery needs no new payment or collection opening.

Consume original positive recipe quantities once. A failed required completion effect preserves recoverability.

Release only a matching original table assignment under station 5.0 FR-035a.

Return 200 with the completed order and verified invoices. Replay produces no new effect.

## 8. Later collections

`POST /api/sales/{id}/payments`

Preserve `payment.create`, `createSales`, original invoice visibility and applicable financial controls.

### Independent admission

This operation is invoice-based.

Require an authorized original nonvoid split invoice, valid original branch, positive collectible outstanding and a permitted collection method.

The restaurant order may be open, closed, paid awaiting completion or completed. Current table ownership is irrelevant.

Derive the original order, part and customer through the invoice. Verify their complete ancestry under lock.

Do not require `restaurantBillPartId` or `expectedUpdatedAt` from the client. Reject supplied conflicting resource overrides.

Return `expectedOutstanding` evidence through the authorized invoice read. It is the exact reviewed outstanding amount at currency precision.

For a new collection, lock the applicable opening before the financial parent. Lock the original order where required by protection, then the invoice and relevant financial history.

Recalculate current outstanding through `readSalePaymentAllocations` and `saleOutstanding` or their merged equivalents.

Compare the exact reviewed outstanding amount. Reject changes with `STALE_INVOICE`. Validate current invoice status, eligible credits, prior payments, returns, balances and protection independently.

### Request

```json
{
  "method": "cash",
  "amount": "1.500",
  "creditAmount": "0.000",
  "expectedOutstanding": "3.250",
  "addOverpaymentToCredit": false
}
```

Validate decimal strings before coercion.

For protected card or KNET collection, include `attemptKey`, `intentDigest` and verified terminal references. Confirm the original invoice, reviewed outstanding, matching prepared terms and stored protected order version.

For store-credit-only collection, omit the monetary method. Use zero monetary amount and positive `creditAmount`.

Reject unsupported `gift_card`, monetary `credit`, manual `online`, new loyalty redemption, extra tips, positive money without an eligible method, unbacked store credit and wrong-branch operations.

A refusal preserves outstanding, payments, balances, accounting and drawer figures.

### Opening attribution

Use the merged collecting-opening correction.

1. Resolve the collector's applicable opening in the invoice branch.
2. Lock the opening before the financial parent when available.
3. Require an applicable open shift for cash.
4. Stamp eligible card, KNET and bank transfer receipts with their collecting opening.
5. For eligible noncash collection without an opening, persist a null opening and `split_collection_unassigned = true`.
6. Preserve store-credit exclusion from drawer money.

Explicit pointers belong to the collector. Explicitly unassigned collections belong to no opening. Historical null rows retain existing fallback. Submitted snapshots retain their cutoff.

Include unassigned collections in authorized financial reports.

Return the updated invoice obligation. Preserve restaurant settlement, original allocation and every other part.

### Provider settlement

The existing provider settlement writer (`applyTenantSalePayment` in `src/lib/payments/gateways/tenant-sale-payment.ts`) already locks the payment row, reads the invoice outstanding at company scope and marks the row `needs_review` when the payment exceeds the outstanding amount. For a part invoice it also takes the part invoice lock, and while that invoice has an uncertain terminal attempt it marks the row `needs_review` with its existing `markTenantRow` outcome instead of applying it. No new status is added. Decided (PM, 2026-12-12, C1 = A; matches WSR-013, never charge twice). This touches a payments-owned file; the payments lead signs off at PR review.

## 9. Shift and drawer

Use `loadShiftDrawerEntry`, `computeShiftDrawerSummary` and `computeShiftKeptByMethod`.

```text
expected by method = opening balance + actual money kept
```

Preserve gross payments, applied amounts, cash change, credited advances, eligible negative return rows, refund fallback, historical header behaviour and closing cutoffs.

Exclude voids, store credit, receivables and provider-page payments from drawer money.

Never add original restaurant totals or allocation totals to payment amounts.

Show one outstanding table under B8. Its balance equals unpaid original allocations. Preserve unsettled zero-value parts.

Permitted closing cannot settle allocations or release the table.

## 10. Returns and refunds

`POST /api/sales`

Use `isReturn: true`, `returnAgainst` and `sale.return`.

Require `processReturns`, applicable restaurant authority, original invoice visibility and original branch access.

Do not apply a generic cross-branch exception.

### Request variants

Require `originalSaleItemId` and exactly one quantity representation per line.

**Ordinary quantity**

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

Require a strictly negative exact decimal string at the permitted ordinary source precision. Normalize its absolute value to a positive reduced rational quantity.

**Exact financial share**

```json
{
  "originalSaleItemId": "a0000000-0000-4000-8000-000000000002",
  "returnQuantityShare": {
    "numerator": "1",
    "denominator": "3"
  }
}
```

Require positive, reduced decimal integer strings within 128 digits. The rational quantity is already an unsigned returned magnitude.

Reject both variants together, missing quantities, zero, wrong signs, invalid precision, noncanonical fractions and duplicate claims.

The server determines the financial reversal and signed finite posting quantity. A zero-tick line still uses its exact financial quantity.

Limit each return to 200 cart lines and 20 refund tenders.

### Calculation

1. Resolve authorized replay.
2. Lock the candidate refund opening before the original invoice.
3. Lock the financial parent and return history.
4. Load original allocations and exact prior return quantities.
5. Verify tenant, branch, invoice, original item and allocation ancestry.
6. Reject excessive or duplicate claims.
7. Apply [data-model.md §13](../data-model.md#13-partial-and-final-returns).
8. Calculate incremental loyalty reduction, final eligible tips and earned-point reversal.
9. Determine existing receivable, store-credit and tender dispositions.
10. Validate final refund amounts and drawer admission.
11. Reserve `RTN` before triggered writes and inventory.
12. Persist exact quantities, reversals, actual eligible stock, accounting and audit atomically.

Zero monetary increments may consume eligible quantity. Never fabricate payment or release unissued reservations.

### Tender caps

Use `computeRefundedByMethod`, `computeTenderChannels`, `computeReturnRefundPlan`, `computeStoreCreditRefundPlan`, `splitRefundByTender` and `validateRefundSplit`.

```text
available = eligible net received on the invoice
          - prior consumption of that refundable channel
```

Preserve tender order, applied amounts, change, credited excess, later collections and existing restrictions.

Uncollected debt, Customer Advances and store credit cannot increase refundable cash.

### Mandatory cash guard

After calculating final refund shares, sum every positive cash refund.

Require a previously locked applicable open shift of the authorized cashier in the original branch.

Require readable drawer evidence and sufficient available cash through `loadShiftDrawerEntry` and `computeShiftDrawerSummary`.

Apply to explicit, mixed, automatic and single-method fallback cash.

Abort on missing, closed, foreign, unreadable or insufficient drawer.

Never acquire a new opening after locking the invoice. Pure noncash refunds follow existing policy.

### Response

Return the accepted return sale, original invoice, refund distribution and remaining exact quantities.

`refunds.sale_id` identifies the return sale. `refunds.original_sale_id` identifies the original invoice.

Preserve original settlement, other invoices, kitchen history and table state. Refuse direct voiding.

## 11. Financial errors

| HTTP | Reason | Required result |
|---|---|---|
| 400 | Invalid money, quantity or financial evidence | No financial effect |
| 400 | `UNSUPPORTED_SPLIT_TENDER` | Preserve obligations and balances |
| 400 | Existing customer or credit validation | Preserve ordinary admission |
| 400 | `LOYALTY_REDEMPTION_INVALID` | Reject invalid redemption |
| 400 | Invalid return quantity or refund | Preserve entitlement |
| 401 | Authentication required | Preserve pending evidence |
| 403 | Insufficient authority | No sensitive disclosure |
| 404 | Concealed financial resource | No foreign evidence |
| 409 | `STALE_BILL` | Reload authorized order |
| 409 | `STALE_ATTEMPT` | Reload protected evidence |
| 409 | `STALE_INVOICE` | Reload current invoice outstanding |
| 409 | `ORDER_CLOSE_REQUIRED` | Close before a new Orders collection |
| 409 | `PART_ALREADY_SETTLED` | Recover authorized original invoice |
| 409 | `PAYMENT_VERIFICATION_PENDING` | Preserve protection |
| 409 | `PAYMENT_INTENT_MISMATCH` | Refuse changed protected terms |
| 409 | `TERMINAL_REVIEW_REQUIRED` | Retain unresolved evidence |
| 409 | `LATE_RECONCILIATION_REQUIRED` | Require approved closed-opening review |
| 409 | `PARTS_OUTSTANDING` | Refuse completion |
| 409 | `SPLIT_INVOICE_IMMUTABLE` | Refuse conflicting financial mutation |
| 422 | Existing key mismatch | Reject changed request |
| 503 | Existing request in progress | Retry identical request |

Preserve applicable shared opening, credit, stock, balance, drawer and accounting errors.

Roll back the current failed transaction. Preserve earlier protection for potentially accepted external value.

## 12. Receipts

`GET /api/sales/{id}`

Require current tenant and original branch visibility.

Load the authorized original sale before related evidence. Preserve payment visibility restrictions.

Include original order, table, server, issue-time part identity, count, mode, invoice, original date, currency, exact quantities, accepted instructions, prices, discounts, tax, original and additional tips, charges, loyalty, total, authorized credit and remaining receivable.

Use `paymentRowsInTenderOrder`. Preserve gross `amount`. Exclude voids and legacy header pins.

Use saved checkout tender identities to distinguish later collections. Never infer membership from timestamps.

Keep zero-tick financial shares visible.

Do not disclose internal reservation evidence on customer receipts.

Follow station 5.3 browser printing for `thermal_58mm`, `thermal_80mm` and `a4`.

Capture locale before asynchronous loading. Escape user-controlled text. Mark explicit reprints with translated COPY.

A terminal acknowledgement is not a receipt. Failed settlement produces no sale receipt.

## 13. Reporting

Count one original restaurant order regardless of invoice count.

Preserve `getTableTurnover` operational counts. Aggregate original invoices, payment activity and returns independently before joining them to an order.

Use exact rational financial quantities. Keep stock reports on actual finite movements.

Report original accepted value, outstanding allocations, issued obligations, additional tips, loyalty reductions, collections, returns and net financial value separately.

```text
issued invoices + issued loyalty reductions + unpaid allocations
    = original accepted payable + issued additional tips
```

After complete settlement the unpaid term is zero.

Subtract linked returns separately for net issued financial value.

Preserve original order, invoice, collection and return dates. Show approved late activity separately from submitted closing figures.

Provide authorized navigation between original orders, parts, invoices, collections and returns.
