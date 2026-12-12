# Part settlement, returns, receipts and reporting contract

**Station**: 5.1

Extend [station 5.0 settlement](../../002-order-to-kitchen-integrity/contracts/settlement-and-reporting.md).

Use the [split contract](bill-split.md) and [data model](../data-model.md).

## 1. Shared financial entry

Apply the same financial admission sequence to POS, Orders and applicable later collections.

1. Authenticate the current company, user and membership.
2. Validate request shape and original resources.
3. Check effective operation authority and original branch visibility.
4. Resolve authorized station 1.10 replay before mutable admission checks.
5. For a new write, validate the current opening, register, warehouse, profile and existing financial eligibility.
6. Acquire the applicable locks from [data-model.md §14](../data-model.md#14-lifecycle-and-transaction-boundaries).
7. Verify the order version, selected part, original invoice and payment protection.
8. Reconstruct the accepted allocation and financial evidence.
9. Apply the common tender rule, existing credit check and D2 loyalty rules.
10. Perform the financial operation, accounting, audit and idempotency completion atomically.
11. Publish deferred effects after commit.

A committed operation must remain recoverable after opening closure, stock changes or customer balance changes.

Recheck current authorization before releasing a recorded result.

A split requires an explicit selected part. Reject whole-bill fallback.

## 2. POS settlement

`POST /api/sales`

**Permission.** `createSales`, `manageRestaurantOrders`, original branch access and applicable financial authority.

**Idempotency.** Preserve `sale.create` and `hashRequest('POST /api/sales', {}, ...)`. Include complete split evidence in current fingerprints. Preserve historical unsplit fingerprints.

### Request

Use a strict split variant of the existing sale request.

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

Preserve applicable accepted customer, modifiers, notes, performers, tax, loyalty, cost-centre and tender evidence.

For an exact fractional line, use:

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

Never accept a client-selected inventory posting quantity.

`tipAmount` is the original allocated tip. `additionalTipAmount` is the authorized guest-added tip.

Reject missing, duplicated or substituted lines, changed source instructions, altered adjustments, different quantities and monetary discrepancies.

Protected settlement requires the saved intent and protected version defined in section 5.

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

`completionRequired` is true only when every current part has an invoice and operational completion remains outstanding.

## 3. Orders settlement

`PUT /api/restaurant-orders/{id}`

Require `manageRestaurantOrders`, `createSales` and the merged B9 financial authorization.

A new Orders collection requires a closed order with an unpaid part.

If POS previously settled a part while the original order remained open, first use the [operational close](bill-split.md#9-operational-close-and-mutation-guards).

Use the actual merged B9 tender structure with the part identity and version.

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

`status: "completed"` invokes the existing Orders settlement operation.

A partial settlement leaves the restaurant order closed.

Reconstruct all financial contents from the locked allocation. Reject cart and price overrides.

Apply the same tender, existing credit, loyalty and settlement rules as POS.

Return 200 with the updated restaurant order, accepted invoice identity, remaining balance and completion state.

The final Orders settlement may complete the original order in its existing transaction.

Resolve successful replay before requiring the current order to be closed.

## 4. Shared tender and reduction rule

Q5 and D1-B were decided by the owner on 2026-12-12.

Every existing eligible tender remains available separately to each part under today's rules.

Apply one operation-aware eligibility rule to both settlement writers and later split-invoice collections.

| Method or reduction | POS and Orders settlement | Later collection |
|---|---|---|
| Cash | Eligible with applicable open shift. | Eligible with applicable collecting opening. |
| Card | Eligible with required terminal protection. | Eligible with required terminal protection. |
| KNET | Eligible with required terminal protection. | Eligible with required terminal protection. |
| Bank transfer | Existing authorization and evidence. | Existing authorization and evidence. |
| Gift card | Eligible with validated card and atomic redemption. | Refuse until atomic card redemption is supported by this operation. |
| On-account `credit` tender | Existing customer and credit rules. | Refuse creation of further debt as collection. |
| Store credit through `creditAmount` | Existing balance-backed operation. | Existing balance-backed operation. |
| Loyalty points | Eligible under D2. | Refuse new invoice redemption. |
| Additional tip | Existing pre-issue profile permission. | Refuse on an issued invoice. |
| Provider-page `online` | Never manually recorded. | Never manually recorded. |

Apply existing profile restrictions, tender-specific requirements and permissions.

Use `planTenders` where applicable.

Require full obligation coverage. Reject unsupported noncash excess, prohibited change with on-account settlement and arbitrary uncovered amounts.

Keep cash tendered, applied amount and change distinct.

Preserve ordinary restrictions on credited overpayment and mixed tenders. Use existing advance-account validation for eligible credited excess.

Never apply another guest's excess to a different part automatically.

Store-credit-only settlement uses `creditAmount` without a fabricated monetary tender.

### D1. On-account

Require the existing eligible named customer and financial authority.

Use today's credit check exactly as it applies to ordinary checkout.

An eligible customer with no configured credit limit is unlimited.

For a configured limit, preserve the existing outcome and validation semantics. Return the existing financial error on refusal.

Do not introduce a positive-limit requirement, replacement calculation or additional credit-specific locking rule.

Record only this part's receivable. A KWD 3.250 invoice accepted fully on account creates a KWD 3.250 invoice obligation and no monetary collection.

A financial sale may remain `pending` or `partial`. Its restaurant part is settled when the full obligation has been accepted.

A later collection remains linked to the issued invoice. It never reopens the restaurant part.

### D2. Loyalty

Apply the [exact D2 calculation](../data-model.md#d2-loyalty).

Revalidate the active program, tier, rates, minimum redemption, available protected points and pre-tip maximum.

Reject excessive redemption. Neither original nor additional tip increases the redemption ceiling.

Use scaled integers for earning. Preserve accepted invoice-linked point evidence and applicable tier behaviour.

### Zero invoice

Require `confirmZero: true` for a non-empty zero-value part.

Require zero amount due, no monetary tender and no change.

Create the original invoice and receipt. Preserve applicable inventory and cost posting even when monetary revenue is zero.

## 5. Standalone terminal protection

This contract covers existing physical card and KNET terminal collection.

### Prepare

`POST /api/restaurant-orders/{id}/split`

Use `action: "protect_payment"` before instructing the cashier to operate a terminal.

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

Supported operations are `pos_settlement`, `orders_settlement` and `later_collection`.

For later collection, require the original invoice identity and reviewed outstanding evidence.

Store the complete validated financial preparation defined in [data-model.md §3](../data-model.md#3-bill-parts).

Include every ordered tender, applicable gift-card reference, reductions, extra tip, receivable, cash, change and advance disposition.

Use a separate preparation command key. `attemptKey` identifies the eventual financial operation.

### Protected version

Under the applicable opening and restaurant locks:

1. Verify the submitted original version.
2. Ensure no conflicting active attempt or invoice exists.
3. Build the immutable financial intent from the complete server projection.
4. Advance the order version once.
5. Store both original and protected versions.
6. Return the protected version, digest and terminal legs.

```json
{
  "state": "prepared",
  "attemptKey": "90000000-0000-4000-8000-000000000001",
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

The financial request uses `protectedUpdatedAt`.

Verify immutable contents independently of the version transition.

Appending terminal evidence advances the independent attempt revision. It never changes the protected financial version.

### Physical collection

After durable preparation:

1. Display the exact method and amount for the selected terminal leg.
2. The cashier operates the terminal.
3. Record its outcome and actual reference.
4. Preserve exact actual amount, approval code if shown, terminal, business date and capture time.
5. Do not operate another terminal leg while the current outcome is uncertain.
6. Confirm any other physical money received against the original plan.

Never retry a physical terminal charge automatically.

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

Match every immutable leg fact. Append the evidence and transactional audit.

Return the resulting attempt revision and state.

An immediate confirmed approval permits finalization of the exact prepared operation.

A definitive decline permits release only when all other physical legs have known dispositions and no accepted money remains.

An interruption, discrepancy or partial physical collection requires review.

### Finalize

Submit the prepared operation through its original POS, Orders or later-collection endpoint.

Require:

- Original financial `Idempotency-Key`.
- Matching attempt identity and immutable intent digest.
- Saved protected version.
- Complete unchanged financial contents.
- Verified evidence for each applicable terminal leg.

Terminal reference fields are appended evidence. They cannot change prepared amounts or tender selection.

Revalidate applicable existing balances, credit eligibility, stock and authorization.

Do not operate the terminal again.

Create the financial result once. Assign terminal references uniquely to payment rows.

Clear protection within the successful financial transaction.

If financial admission fails after physical money was accepted, retain protection and verification evidence.

### Uncertain outcomes

Expose pending status through authorized running-bill and invoice reads.

Block conflicting settlement, replacement collection, cancellation, editing and redistribution.

An authorized manager reconciles the terminal's transaction or settlement report.

Require evidence identifying terminal, business date, method, reference, actual amount, currency and outcome.

An absent report entry does not prove a decline.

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

Require `manageSales`, original branch access and applicable financial authority.

Verify every prepared terminal leg and any received cash. Record the manager separately from the original operator.

| Decision | Consequence |
|---|---|
| `verified_approved` | Finalize the exact prepared operation through the existing financial writer. |
| `verified_declined` | Clear protection only after verifying no received money remains. |
| `review_required` | Append evidence and retain protection. |

Use the decision ID and command key for replay.

Associate manager-completed financial results with the original financial attempt. A subsequent authorized retry by the original operator must recover the same result.

Never silently rewrite a partly approved plan. Retain protection until its complete original collection or an evidenced financial disposition is established.

### Closed opening

Block ordinary shift closure for known unresolved financial work associated with that opening.

If the original opening already closed, reject ordinary finalization.

Require manager-reviewed:

- Original opening and submitted closing IDs.
- Protected financial intent and terminal report.
- Cash already counted and cash received separately.
- Evidence reference, reason and decision ID.

Apply the M1 late-reconciliation semantics from [station 5.6/5.7](../../006-offline-pos/contracts/review-and-recovery.md).

For a noncash-only operation, both physical cash fields must be zero.

Preserve original opening attribution. Record approved late activity separately.

Never reopen the original shift, change submitted expected amounts, cash counts or variance, or assign historical money to a different cashier's opening.

Complete the applicable online reconciliation path before shipping. An uncertain attempt must have a reachable authorized recovery workflow.

## 6. Financial transaction and accounting

Use the existing transactional sale writer or its merged station 5.0 equivalent.

Follow the [financial lock hierarchy](../data-model.md#14-lifecycle-and-transaction-boundaries).

For a new part sale:

1. Resolve replay.
2. Lock the applicable opening and financial parent.
3. Validate the selected part and financial evidence.
4. Preserve existing customer operations and ordered gift-card locking.
5. Reserve `INV` through `nextCounterNumber`.
6. Submit all outstanding original quantities on first settlement.
7. Insert the sale and establish the usage lock before inventory.
8. Lock affected inventory and establish or reuse saved cost.
9. Write lines, payments, balances, loyalty, inventory and accounting.
10. Associate the original invoice with the selected part.
11. Advance the order version and apply applicable departure and completion.
12. Complete audit and idempotency transactionally.

Reserve the counter before storage-triggering kitchen inserts and inventory locks.

Failed submission rolls back the counter, batch, sale and every associated financial effect.

Use assigned finite posting quantities and saved cost.

### Accounting

C2 was approved by the owner on 2026-12-12. The constitution 1.1.1 amendment PR is pending merge.

Use `postIfEnabled` from `src/lib/accounting/post-if-enabled.ts` after the shared implementation lands.

The underlying posting functions remain in `src/lib/accounting/auto-post.ts`.

Apply the shared operation to each applicable:

- Original part sale.
- Return and monetary refund.
- Later monetary collection.
- Store-credit application.
- Existing specialized gift-card and advance posting.

Preserve existing voucher ownership. Do not duplicate tender or gift-card effects already included in a sale voucher.

Supply saved allocated cost to `postSaleToGL` for sales and returns.

A zero-price tracked sale with positive cost requires the applicable cost-only voucher. Do not fabricate revenue or cash.

Post at most once and exactly once when auto-post is on.

An enabled missing required result, missing required posting component or failed voucher aborts the corresponding operation.

When disabled, preserve the shared helper's disposition.

Do not introduce another posting policy.

## 7. Kitchen and completion

### First settlement

Submit all outstanding positive original quantities once through station 5.0's transaction-bound operation.

Preserve the automatic batch ID. If nothing remains outstanding, create no batch.

Keep earlier preparation visible. The entire order remains financially incomplete.

### Intermediate settlements

Record the selected part's financial effects.

Do not resubmit quantities, depart earlier work, consume recipes or release the table.

### Final settlement

Verify every original part invoice.

Apply station 5.0's dine-in departure rule:

- Earlier dine-in batches leave without fabricated service.
- The stored first-settlement automatic batch remains eligible until bumped or fully served.
- Preserve existing departure times.
- Never generate another automatic batch.

### Linked completion

Extend `runPostSaleSteps` to complete only after all parts are invoiced.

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

Require the existing linked-completion authority and replay rules.

Verify the provided part and sale association, followed by every current invoice relationship.

Reject completion while any part, including a zero-value part, remains uninvoiced.

Linked-only completion requires no payment or collection opening.

Consume original positive recipe quantities atomically. A failed required completion effect leaves the bill recoverable without another collection.

Release only a table whose current ownership matches the original order. Apply station 5.0 FR-035a.

Return 200 with the completed order and verified invoice references.

Repeated completion performs no additional financial, inventory, kitchen or table action.

## 8. Later collections

`POST /api/sales/{id}/payments`

Preserve `payment.create`, `createSales`, original invoice visibility and existing financial controls.

Require the original bill branch and the operation-aware eligibility rule in section 4.

```json
{
  "method": "cash",
  "amount": "1.500",
  "creditAmount": "0.000",
  "addOverpaymentToCredit": false
}
```

Validate exact monetary strings before coercion.

Permit eligible cash, card, KNET and bank transfer. Require terminal protection where applicable.

For a store-credit-only collection, omit the monetary method and use zero money with positive `creditAmount`.

Reject:

- `method: "gift_card"` without an atomic later-card redemption operation.
- `method: "credit"` as money.
- Manually recorded `online`.
- New loyalty redemption or additional tip.
- Positive monetary amount without an eligible method.
- Unbacked store credit.
- A different operation branch.

A refusal preserves invoice outstanding, payment records, customer balances, accounting and drawer figures.

Calculate current invoice outstanding using the existing payment allocation helpers.

### Opening attribution

For later split-invoice money:

1. Resolve the collector's applicable opening in the invoice branch.
2. Lock that opening before the financial parent when available.
3. Require an open applicable opening for cash.
4. Stamp eligible card, KNET and bank transfer receipts with the applicable collecting opening.
5. For eligible noncash collection without an opening, persist `pos_opening_entry_id = null` and `split_collection_unassigned = true`.
6. Preserve the existing store-credit exclusion from drawer money.

The drawer projection distinguishes:

- Explicit opening pointers, attributed to their collector.
- Explicitly unassigned split collections, attributed to no opening.
- Historical null rows, retaining the existing invoice-opening fallback.
- Closed snapshots, preserving their original cutoff.

Include unassigned collections in authorized financial reports.

The general correction for non-split later-payment attribution remains a separate payments ticket.

Return the updated financial obligation. Never change the restaurant part's settlement state.

## 9. Shift and drawer

Use `loadShiftDrawerEntry`, `computeShiftDrawerSummary` and `computeShiftKeptByMethod`.

For each method:

```text
expected = opening balance + actual money kept
```

Preserve:

- Gross payment amounts.
- Cash change deducted once.
- Accepted credited advances.
- Applicable negative return payment rows.
- Refund fallback where appropriate.
- Existing legacy header and pin behaviour.
- Collection and closing cutoffs.

Exclude voided records, store credit, receivables and provider-page payments from drawer money.

Never add the original restaurant amount or allocated totals directly.

Apply section 8's collection attribution.

Present one outstanding table under B8. Its balance equals the sum of current unpaid original allocations.

Keep an unsettled zero-value part visible.

A permitted shift close preserves the original order, unpaid allocations, issued invoices and table ownership.

## 10. Returns and refunds

`POST /api/sales`

Use `isReturn: true`, `returnAgainst` and `sale.return`.

Require `processReturns`, authorized restaurant and original invoice access, and the original branch.

Do not apply the generic cross-branch exception to a split invoice.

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

For an exact financial share:

```json
{
  "originalSaleItemId": "a0000000-0000-4000-8000-000000000002",
  "returnQuantityShare": {
    "numerator": "1",
    "denominator": "3"
  }
}
```

Use the positive exact original source quantity being returned. The return writer determines the financial and stock signs.

Require the original sale item identity. Never infer it from menu price or item name.

### Calculation

1. Resolve authorized replay.
2. Resolve and lock the candidate refund opening before the original invoice.
3. Lock the original financial records with the existing return hierarchy.
4. Load original allocations, exact earlier returns and refundable payment evidence.
5. Verify tenant, branch, original invoice, item and allocation relationships.
6. Reject excessive and duplicate claims.
7. Extend `computeReturnAmount` with the [cumulative component algorithm](../data-model.md#13-partial-and-final-returns).
8. Calculate incremental loyalty reduction, final eligible tips and earned-point reversal.
9. Determine existing receivable, store-credit and tender dispositions.
10. Validate the final refund shares and applicable drawer.
11. Reserve `RTN` before triggered writes and inventory.
12. Persist exact returned quantities, financial reversals, applicable stock, accounting and audit together.

A zero monetary increment may consume an eligible exact quantity. Preserve the return evidence without fabricating payment.

### Tender caps

Use `computeRefundedByMethod`, `computeTenderChannels`, `computeReturnRefundPlan`, `computeStoreCreditRefundPlan`, `splitRefundByTender` and `validateRefundSplit`.

For every eligible method:

```text
available = eligible net received on the invoice
          - earlier consumption of that refundable channel
```

Preserve original tender ordering, applied amounts, change, credited excess, later collections and existing restrictions.

Uncollected debt, Customer Advances and store credit cannot increase refundable cash.

A KWD 1.000 cash and KWD 2.250 card invoice cannot refund KWD 1.500 in cash.

### Mandatory cash guard

The existing sale cash admission check treats returns as zero cash.

After the server determines the final refund allocation, sum every positive cash refund share.

Require:

1. The candidate opening was locked before the invoice.
2. It is an applicable open shift of the authorized cashier in the original branch.
3. `loadShiftDrawerEntry` returns a readable entry.
4. `computeShiftDrawerSummary` supplies the available drawer before this return.
5. Available drawer cash covers the refund.

Abort on missing, closed, unreadable or insufficient drawer.

Enforce this rule for explicit cash, automatic proportional allocation, mixed refund and single-method fallback.

Never acquire an opening after locking the original invoice. If cash becomes necessary and no candidate opening was available, abort.

A purely noncash refund follows existing financial policy.

### Response

Return the accepted return sale ID, original invoice ID, refund distribution and authorized remaining exact quantities.

`refunds.sale_id` identifies the return sale. `refunds.original_sale_id` identifies the original invoice.

Preserve the original invoice and settlement association, other invoices, table state and kitchen history.

Reject direct voiding of issued split invoices.

## 11. Financial errors

| HTTP | Reason | Required result |
|---|---|---|
| 400 | Invalid money, quantity or financial evidence | No accepted financial effect. |
| 400 | `UNSUPPORTED_SPLIT_TENDER` | Preserve obligation and balances. |
| 400 | Existing customer or credit validation error | Preserve ordinary financial admission behaviour. |
| 400 | `LOYALTY_REDEMPTION_INVALID` | Refuse below-minimum or excessive redemption. |
| 400 | Invalid return quantity or refund amount | Preserve remaining entitlement. |
| 401 | Authentication required | Preserve original pending evidence. |
| 403 | Missing current authority | No sensitive disclosure. |
| 404 | Concealed original or related record | No foreign details. |
| 409 | `STALE_BILL` | Reload authorized current state. |
| 409 | `ORDER_CLOSE_REQUIRED` | Require operational close before a new Orders collection. |
| 409 | `PART_ALREADY_SETTLED` | Recover the original authorized invoice. |
| 409 | `PAYMENT_VERIFICATION_PENDING` | Preserve collection protection. |
| 409 | `PAYMENT_INTENT_MISMATCH` | Reject changed financial intent. |
| 409 | `TERMINAL_REVIEW_REQUIRED` | Preserve evidence and prevent replacement collection. |
| 409 | `LATE_RECONCILIATION_REQUIRED` | Require approved closed-opening reconciliation. |
| 409 | `PARTS_OUTSTANDING` | Refuse order completion. |
| 409 | `SPLIT_INVOICE_IMMUTABLE` | Refuse conflicting original invoice mutation. |
| 422 | Existing key mismatch | Reject changed request. |
| 503 | Existing in-progress response | Retry the identical operation. |

Preserve more specific shared opening, credit, drawer, stock, balance and accounting errors.

Financial failures roll back the entire current transaction. Retain any pre-existing protection for potentially received external money.

## 12. Receipts

`GET /api/sales/{id}`

Require current tenant and original branch visibility.

Load the authorized original sale before related evidence.

Preserve existing payment visibility restrictions.

Include:

- Original saved order number, table and applicable server.
- Part identity, issue-time number, count and mode.
- Invoice number, original date and currency.
- Accepted quantities or exact financial shares.
- Item names, accepted prices, modifiers, notes and performers.
- Discounts, tax components, allocated tip, additional tip and applicable charges.
- Loyalty reduction, total, permitted credit and remaining receivable.
- Authorized original tenders, positive change and separately identified later collections.

Use `paymentRowsInTenderOrder`. Preserve saved gross `amount`. Exclude voided rows and legacy header pins.

Keep later collections distinct using saved checkout identities. Never infer original tender membership from timestamps.

Preserve positive financial shares with zero posting quantities.

Follow station 5.3 browser printing with `thermal_58mm`, `thermal_80mm` and `a4`.

Capture locale before asynchronous loading. Escape user-controlled text. Mark explicit reprints with translated COPY.

An uncertain terminal acknowledgement is not a sale receipt. A failed settlement produces no invoice receipt.

## 13. Reporting

Count one restaurant order regardless of invoice count.

Preserve `getTableTurnover` operational counts. Aggregate invoices, payments and linked returns independently before joining them to the original order.

Count each nonvoid original part invoice once. Count returns separately.

Use exact rational shares for financial quantity reporting. Sum fractions exactly and reduce them before formatting.

Preserve zero-tick financial lines. Inventory reports use actual finite stock movements.

Present accepted original value, issued obligations, guest-added tips, loyalty reductions, unpaid allocation, returns and net financial value independently.

For a completed bill:

```text
original accepted payable
+ additional part tips
- part loyalty reductions
= total original invoice amounts
```

Apply linked returns to calculate net issued financial value.

For incomplete settlement, preserve the remaining original allocations.

Keep order, invoice, collection and return dates independently traceable.

Preserve submitted closing figures and separate approved late activity.

Authorized order detail links to all original invoices, collections and returns. Authorized invoice detail links to the original order, part and issue-time table.
