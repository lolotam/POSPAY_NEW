# Part settlement, returns, receipts and reporting contract

**Station**: 5.1

Extend [station 5.0 settlement](../../002-order-to-kitchen-integrity/contracts/settlement-and-reporting.md).

Use the [split contract](bill-split.md) and [data model](../data-model.md).

## 1. Shared financial entry

Apply this sequence to POS, Orders and applicable later collections.

1. Authenticate the current company, user and membership.
2. Validate request shape and original resources.
3. Check current effective operation authority and original branch visibility.
4. Resolve authorized station 1.10 replay before mutable admission checks.
5. For a new write, validate the current opening, register, warehouse, profile and financial eligibility.
6. Acquire the applicable financial locks in [data-model.md §14](../data-model.md#14-lifecycle-and-transaction-boundaries).
7. Verify the current order version, part ancestry, original invoice and applicable payment protection.
8. Reconstruct the accepted allocation and financial evidence.
9. Apply the common tender, credit and loyalty rules.
10. Perform the financial operation, audit and idempotency completion atomically.
11. Publish deferred effects after commit.

A recorded successful replay must remain recoverable after its opening closes, stock changes or the customer spends a balance elsewhere.

Recheck current authorization before returning cached evidence.

A split requires an explicit selected part. Never fall back to whole-bill payment.

## 2. POS settlement

`POST /api/sales`

**Permission.** `createSales`, `manageRestaurantOrders`, current branch access and applicable financial authority.

**Idempotency.** Preserve `sale.create` and `hashRequest('POST /api/sales', {}, ...)`. Extend current fingerprints with the exact split evidence. Preserve historical unsplit fingerprints.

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

Preserve applicable accepted customer, modifier, notes, performer, tax, loyalty, cost-centre and tender information.

For a financial line with an exact fractional share, use:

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

Do not accept a client-selected inventory posting quantity.

`tipAmount` is the allocated original tip. `additionalTipAmount` is the permitted guest-added tip.

Reject missing, duplicate or substituted lines, changed financial treatment, different shares and any monetary discrepancy.

For a protected terminal operation, use the matching prepared intent and protected version defined in section 5.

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

Return `completionRequired: true` only when every current part is invoiced and the original restaurant order still needs operational completion.

## 3. Orders settlement

`PUT /api/restaurant-orders/{id}`

**Permission.** `manageRestaurantOrders`, `createSales` and all applicable merged B9 authorization.

A new Orders collection requires a closed order with an eligible unpaid part.

If POS previously settled a part while the bill remained open, first use the [operational close](bill-split.md#9-operational-close-and-mutation-guards).

Use the actual merged B9 tender fields with an explicit part identity and version.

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

`status: "completed"` invokes the existing settlement operation. A partial settlement leaves the original order closed.

Derive contents from the accepted allocation. Reject client line or pricing overrides.

Use the same financial operation and eligibility rules as POS.

Return 200 with the current restaurant order, accepted invoice identity, remaining amount and completion state.

The final Orders settlement can complete the restaurant order in its existing transaction.

A successful replay precedes the current closed-order requirement.

## 4. Shared tender and reduction rule

Q5 is recommended, awaiting PM/owner.

Use one server-owned eligibility rule for both settlement writers and later split-invoice collections. Project the corresponding allowed actions to the UI.

| Method or reduction | POS and Orders settlement | Later collection |
|---|---|---|
| Cash | Eligible with applicable open shift. | Eligible with applicable collecting opening. |
| Card | Eligible with required terminal protection. | Eligible with required terminal protection. |
| KNET | Eligible with required terminal protection. | Eligible with required terminal protection. |
| Bank transfer | Existing applicable authorization and evidence. | Existing applicable authorization and evidence. |
| Gift card | Eligible with validated card reference and atomic redemption. | Refuse until the later writer supports atomic card redemption. |
| On-account `credit` tender | Eligible under D1. | Refuse. A new receivable cannot collect an old one. |
| Store credit through `creditAmount` | Eligible with locked customer balance. | Eligible with locked customer balance. |
| Loyalty redemption | Eligible under D2. | Refuse. The invoice is already issued. |
| Additional tip | Permitted by existing profile rules before issue. | Refuse. |
| Provider-page `online` | Never manually recorded. | Never manually recorded. |

Apply current profile restrictions and permissions in addition to this table.

Use `planTenders` for ordered tender validation where applicable.

Require full obligation coverage. Reject unsupported noncash excess, prohibited change with an on-account portion and arbitrary unpaid residue.

Preserve ordinary restrictions on mixed-tender overpayment. Require the applicable advance account through the existing accounting validation when crediting eligible excess.

Keep Customer Advances distinct from invoice receivables. Never automatically apply an advance to another part.

Store-credit-only settlement uses `creditAmount` without a fabricated cash tender.

### D1. On-account

Require a named eligible customer and a positive configured credit limit.

Acquire `FOR UPDATE` on the tenant-qualified customer before evaluating any debt increase.

Under the same lock:

1. Read all original nonvoid customer sales across the tenant.
2. Obtain payment allocations using `readSalePaymentAllocationsBatch`.
3. Sum the positive `saleOutstanding` amounts.
4. Include active offline credit reservations when available.
5. Compare the new receivable against remaining capacity.

Use the [D1 equation](../data-model.md#d1-credit-exposure).

Use `withScopeElevated` for this bounded aggregate only. Register its purpose and coverage with the existing branch writer tests. Restore caller scope before writing.

Reject a missing, zero or negative limit. Reject insufficient headroom.

Create the accepted receivable on this invoice. Do not create a monetary payment for it.

### D2. Loyalty

Use the [exact D2 calculations](../data-model.md#d2-loyalty).

Validate the active program, tier, conversion rate, minimum redemption, available locked points and pre-tip ceiling.

Reject excessive redemption. An additional tip cannot increase the permitted redemption maximum.

Use exact scaled integers for earning. Preserve the accepted original point evidence and applicable tier behaviour.

### Zero invoice

Require `confirmZero: true` for a non-empty zero-value part.

Require zero monetary amount, no positive tender, no change and no artificial collection.

Issue the original invoice. Apply applicable inventory and cost posting even if the invoice total is zero.

## 5. Standalone terminal protection

This contract covers existing physical card and KNET terminal operation. It adds no provider connector or remote charge API.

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

Supported operations are `pos_settlement`, `orders_settlement` and `later_collection`. For later collection require the existing original invoice ID and its reviewed outstanding evidence.

The preparation includes the complete applicable validated financial request. The server reconstructs and stores every fact listed in [data-model.md §3](../data-model.md#3-bill-parts).

Validate the entire plan before terminal use. Include every tender in its submitted order, gift-card identities, reductions, extra tip, permitted credit, cash and change disposition.

Use a separate command key for preparation. `attemptKey` identifies the eventual financial operation.

### Protected version

Under the applicable opening and restaurant locks:

1. Verify the submitted original version.
2. Verify the absence of a competing protected or settled operation.
3. Compute the immutable financial intent using the complete server projection.
4. Advance the original order version once.
5. Store both the original and protected versions with the intent.
6. Return the protected version, intent digest and terminal legs.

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

The settlement uses `protectedUpdatedAt`. Its canonical intent compares the original immutable contents and separately verifies the saved protected version.

Appending evidence must not change the protected financial version. Use an independent attempt revision in the active evidence to serialize evidence updates and manager decisions.

A permitted evidence update is never a change to prices or tender amounts.

### Operate the terminal

After durable preparation:

1. Display each exact terminal leg once.
2. The cashier operates the physical terminal.
3. Record the terminal outcome for that leg.
4. Preserve the original reference, exact actual amount, approval code if shown, business date, terminal identity and capture time.
5. Do not collect another terminal leg while the current leg is uncertain.
6. Confirm other physical money received against the same plan.

Never retry a physical charge automatically.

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

Require the originating authorized cashier or authorized resolver.

Match the complete prepared leg. Record immutable evidence and an audit entry.

Return the resulting attempt revision and state.

A confirmed immediate approval permits finalization of that exact prepared operation. A definitive decline permits release only when every other physical leg has a verified disposition and no money remains accepted.

An interruption, missing evidence, discrepancy or partial mixed collection requires review. Preserve all confirmed legs.

### Finalize

Submit the original prepared financial request to its original POS, Orders or later-collection endpoint.

Require:

- Original financial `Idempotency-Key`.
- Matching `attemptKey` and `intentDigest`.
- Saved `protectedUpdatedAt`.
- Complete identical immutable financial contents.
- Matching authorized terminal evidence for every applicable leg.

Terminal reference fields are appended evidence. They cannot change the prepared amounts or selected methods.

Revalidate balances, credit, eligibility and stock under lock. Do not operate a terminal again.

Create the financial records once. Assign terminal references uniquely to the accepted payment rows.

Clear protection in the same successful transaction.

If final admission fails after physical collection, preserve protection and reconciliation evidence. Never discard the accepted terminal result or request replacement money.

### Uncertain outcome

Expose the pending operation through authorized running-bill and invoice reads.

Block conflicting payment, editing, cancellation, redistribution, competing later collections and operations that change protected financial evidence.

An authorized manager uses the physical terminal's transaction report or settlement report. Require evidence identifying the terminal, business date, method, reference, actual amount, currency and outcome.

An absent report row is not proof of a decline. Conflicting or incomplete evidence remains protected.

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

Require `manageSales`, current original-branch access and applicable financial authority.

Validate all prepared terminal legs and any cash received. Record the reviewer separately from the original operator.

Supported outcomes:

- `verified_approved` finalizes only the prepared operation through the same financial writer.
- `verified_declined` releases the guard only after proving no money remains accepted.
- `review_required` appends evidence and retains protection.

Use the decision ID and command key for replay. Record the original financial attempt's successful association when a manager completes it. A later original-cashier retry recovers that invoice without another payment.

A partially approved plan cannot be silently rewritten. Retain protection until the original collection is completed without duplicate charges or an evidenced financial disposition establishes that no money remains accepted.

### Closed opening

Block ordinary shift closure for known unresolved financial work attached to that opening.

If the original opening has already closed, reject ordinary financial finalization.

Use the same manager resolution command with:

- Original opening and submitted closing IDs.
- Original financial intent and terminal evidence.
- Exact cash already counted and cash received separately.
- Evidence reference, reason and decision ID.

Apply the M1 late-reconciliation semantics from [station 5.6/5.7](../../006-offline-pos/contracts/review-and-recovery.md).

For a noncash operation both physical cash fields must be zero.

Reconcile approved historical money through the original financial operation and the shared posting rule. Preserve original opening attribution. Show approved late activity separately.

Do not reopen the shift, change its submitted expected amounts, actual amounts or variance, or attribute a historical collection to a new cashier's opening.

If the approved late-reconciliation operation cannot be supported on the merged base, keep the attempt protected and treat implementation of the required online resolution as unfinished. Do not ship an unreachable recovery state.

## 6. Financial transaction and accounting

Use the existing transactional sale writer or merged 5.0 equivalent.

Follow the exact [lock hierarchy](../data-model.md#14-lifecycle-and-transaction-boundaries).

For a new original part sale:

1. Resolve replay.
2. Lock the applicable collection opening and financial parent.
3. Validate the current part and complete authorized financial projection.
4. Lock customer and gift-card balances in the established order.
5. Reserve `INV` through `nextCounterNumber`.
6. Submit outstanding kitchen quantities when this is the first settlement.
7. Insert the original sale and establish the applicable usage lock before inventory.
8. Lock affected inventory and derive or reuse saved source cost.
9. Write sale items, tenders, balances, loyalty, inventory and accounting effects.
10. Associate the original part invoice.
11. Advance the restaurant version and apply applicable departure and completion.
12. Record audit and successful idempotency together.

The counter precedes all storage-triggering kitchen writes and inventory locks.

A failed automatic send rolls back the counter, batch, sale and financial effects together.

Use saved finite posting quantities and cost allocations. Do not derive COGS from rounded display quantities.

### Accounting

Use `postIfEnabled` from `src/lib/accounting/post-if-enabled.ts` after the shared dependency lands.

The existing posting functions remain in `src/lib/accounting/auto-post.ts`.

Apply the shared gate to every applicable:

- Original part sale.
- Return and monetary refund.
- Later monetary payment.
- Store-credit application.
- Existing applicable specialized gift-card or advance posting.

Use the current financial writer's voucher ownership. A sale voucher that already includes tender or gift-card effects must not produce another voucher for the same movement.

Pass saved allocated cost to `postSaleToGL` for sales and returns.

A zero-price original sale with positive tracked cost requires the applicable cost posting. Support a balanced cost-only voucher without a fabricated monetary tender or revenue entry.

For an enabled applicable posting, require the shared helper's successful result. A missing result, missing required posting component or failed voucher aborts the operation.

With auto-post disabled, follow the shared helper's disposition.

Do not implement a second auto-post rule. Verify the actual merged helper against the pending constitutional clarification.

## 7. Kitchen and completion

### First settlement

Submit all original positive outstanding quantities once through station 5.0's transaction-bound operation.

Preserve the resulting automatic batch ID. A fully submitted bill creates no additional batch.

Keep earlier active preparation visible. Do not mark the entire bill paid.

### Intermediate settlements

Record only the selected part's financial effects.

Do not submit earlier quantities, close kitchen work, consume recipes or release the table.

### Final settlement

Verify every original part invoice.

Apply the original dine-in departure rule:

- Earlier dine-in batches leave the active display without fabricated service.
- The original first-settlement automatic batch remains eligible until bumped or fully served.
- Preserve earlier departure timestamps.
- Never submit a second automatic batch.

### Linked recovery

Extend `runPostSaleSteps` to request completion only when every part is settled.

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

Require the existing linked-completion authorization and replay rules.

Verify the supplied original sale, its part and all current issued invoice associations.

Reject completion with any uninvoiced part, including zero-value parts.

A verified linked-only completion requires no new payment or collection opening.

Consume original billable recipe quantities atomically. A failed required completion effect leaves the bill recoverable without another payment.

Release only the table whose ownership still matches the original order. Apply station 5.0 FR-035a.

Return 200 with the completed order and verified invoice references.

Repeated completion cannot execute financial, kitchen, recipe or table effects again.

## 8. Later collections

`POST /api/sales/{id}/payments`

Preserve `payment.create`, `createSales`, original invoice visibility and the applicable financial controls.

For split invoices, require the original order branch and the eligibility rule in section 4.

```json
{
  "method": "cash",
  "amount": "1.500",
  "creditAmount": "0.000",
  "addOverpaymentToCredit": false
}
```

Validate exact input strings before coercion.

Permit eligible cash, card, KNET and bank transfer. Require terminal protection where applicable.

For a store-credit-only collection, omit the monetary method and use `amount: "0.000"` with positive `creditAmount`.

Reject:

- `method: "gift_card"`.
- `method: "credit"`, including attempts to treat credit as money.
- Manually recorded `online`.
- Unsupported loyalty or extra tip.
- Positive monetary amounts without an eligible method.
- Unbacked customer credit.
- Collection against another branch's invoice.

A refusal must preserve outstanding debt, payment rows, balances, accounting and shift totals.

Recompute the locked outstanding invoice amount through the existing allocation helpers.

### Opening attribution

For later split-invoice money:

1. Resolve the collecting operator's applicable opening in the original branch.
2. Lock it before the financial parent when present.
3. Require a valid opening for positive cash.
4. For card, KNET or bank transfer, stamp the applicable collecting opening when available.
5. If eligible noncash collection has no opening, persist `pos_opening_entry_id = null` and `split_collection_unassigned = true`.
6. Preserve existing store-credit exclusion from drawer money.

Do not set the unassigned marker on historical rows.

Adjust the split-aware drawer projection:

- Explicit payment opening belongs to that opening.
- Explicitly unassigned split collection belongs to no opening.
- Legacy null rows retain existing invoice-opening fallback.
- Closed snapshots retain their original cutoff.
- Unassigned collections remain visible in authorized financial reports.

The general correction for ordinary non-split later payments is a separate ticket.

Return the updated invoice outstanding amount. Never change the restaurant's settled part status.

## 9. Shift and drawer

Use `loadShiftDrawerEntry`, `computeShiftDrawerSummary` and `computeShiftKeptByMethod`.

For every method:

```text
expected = opening balance + actual money kept
```

Preserve gross payment rows, cash change, credited advances, applicable negative payment rows, refund fallback and legacy header treatment.

Exclude voided movements, store credit, uncollected receivables and provider-page payments from drawer money.

Do not add restaurant totals or allocated amounts independently.

Include later split collections through section 8's opening attribution.

Present one outstanding table order under B8. Its outstanding amount equals the sum of current unpaid allocations.

An unsettled zero-value part remains visible.

A permitted shift close preserves the table, allocation, owed amounts and original invoices. An applicable unresolved financial protection takes precedence over ordinary open-bill handling.

## 10. Returns and refunds

`POST /api/sales`

Use `isReturn: true`, `returnAgainst` and `sale.return`.

Require `processReturns`, applicable restaurant and invoice authority, and the original bill's branch.

The generic cross-branch return exception cannot be used for split invoices.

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

For a financial share, use `returnQuantityShare` instead of ordinary quantity.

```json
{
  "originalSaleItemId": "a0000000-0000-4000-8000-000000000002",
  "returnQuantityShare": {
    "numerator": "1",
    "denominator": "3"
  }
}
```

The share is the exact positive source quantity returned. The return writer applies the financial and inventory signs.

Require the original item identity. Never infer it from current item price or a matching menu item.

### Calculation

1. Resolve authorized replay.
2. Resolve and lock the applicable candidate refund opening before locking the original sale.
3. Lock the original financial records and customer in the shared hierarchy.
4. Load original allocations, exact prior returns and remaining refundable payment evidence.
5. Verify tenant, branch, original sale, original item and allocation ancestry.
6. Reject excessive or duplicate claims.
7. Extend `computeReturnAmount` with the [cumulative contribution calculation](../data-model.md#13-partial-and-final-returns).
8. Calculate incremental loyalty reduction, final eligible tip residual and earned-point reversal.
9. Calculate tender and receivable disposition through existing financial helpers.
10. Validate every final refund share and applicable drawer.
11. Reserve `RTN` before triggered writes and inventory locks.
12. Persist the linked return, rational quantities, financial components, balance adjustments, stock reversal, accounting and audit.

A zero financial increment can still consume an authorized exact return quantity. Preserve its evidence and applicable stock reversal without inventing a refund payment.

### Tender caps

Use:

- `computeRefundedByMethod`.
- `computeTenderChannels`.
- `computeReturnRefundPlan`.
- `computeStoreCreditRefundPlan`.
- `splitRefundByTender`.
- `validateRefundSplit`.

For each eligible method:

```text
available = eligible net received on this invoice
          - prior consumption of this refundable channel
```

Preserve original tender order, applied amounts, change, credited excess, later collections and existing refund restrictions.

Store credit, Customer Advances and the uncollected receivable cannot increase refundable cash.

For a KWD 1.000 cash and KWD 2.250 card invoice, refuse KWD 1.500 cash.

### Mandatory cash guard

The current sale cash guard treats returns as zero cash. Do not rely on it for refund admission.

After the server derives the final tender shares, sum every positive cash refund share.

When that sum is positive:

1. Require the previously locked applicable open shift.
2. Verify the opening belongs to the authorized cashier and original branch.
3. Require `loadShiftDrawerEntry` to return a readable entry.
4. Calculate the available drawer through `computeShiftDrawerSummary` before applying this return.
5. Refuse a refund greater than available cash.

A missing opening, unreadable drawer, closed opening or insufficient drawer aborts the complete return.

Apply this rule to explicit cash, automatic proportional allocation, mixed refunds and single-method fallback.

Do not acquire a new opening after locking the invoice. If the candidate was unavailable and cash becomes necessary, abort.

A purely noncash refund follows the existing applicable financial rules.

### Response

Return the original return representation with the return sale ID, original invoice ID, accepted refund amounts and authorized remaining exact quantities.

`refunds.sale_id` identifies the return sale. `refunds.original_sale_id` identifies the original invoice.

Preserve the original part settlement, other invoices, table ownership and kitchen history.

Reject direct voids of issued split invoices.

## 11. Financial errors

| HTTP | Reason | Required result |
|---|---|---|
| 400 | Invalid currency, quantity, tender or financial evidence | No accepted financial effect. |
| 400 | `UNSUPPORTED_SPLIT_TENDER` | Preserve the current obligation and balances. |
| 400 | `CREDIT_LIMIT_REQUIRED` | Positive configured limit required. |
| 400 | `CREDIT_LIMIT_EXCEEDED` | Refuse the new exposure. |
| 400 | `LOYALTY_REDEMPTION_INVALID` | Refuse insufficient or excessive redemption. |
| 400 | Invalid return quantity or refund amount | Preserve remaining entitlement. |
| 401 | Authentication required | Preserve original pending evidence. |
| 403 | Missing current authority | No sensitive disclosure. |
| 404 | Concealed original or related record | No foreign details. |
| 409 | `STALE_BILL` | Reload authorized confirmed state. |
| 409 | `ORDER_CLOSE_REQUIRED` | Close operationally before a new Orders collection. |
| 409 | `PART_ALREADY_SETTLED` | Recover the original authorized invoice. |
| 409 | `PAYMENT_VERIFICATION_PENDING` | Preserve the existing protection. |
| 409 | `PAYMENT_INTENT_MISMATCH` | Reject changed financial contents. |
| 409 | `TERMINAL_REVIEW_REQUIRED` | Preserve evidence and prohibit a replacement charge. |
| 409 | `LATE_RECONCILIATION_REQUIRED` | Require authorized closed-opening reconciliation. |
| 409 | `PARTS_OUTSTANDING` | Refuse order completion. |
| 409 | `SPLIT_INVOICE_IMMUTABLE` | Refuse a direct void or conflicting financial association. |
| 422 | Existing key mismatch | Reject changed request. |
| 503 | Existing in-progress response | Retry the identical operation. |

Preserve applicable specific opening, drawer, inventory, balance and posting errors from the shared writer.

An enabled accounting failure or failed automatic kitchen submission rolls back the financial transaction. Retain any pre-existing protected external payment evidence.

## 12. Receipts

`GET /api/sales/{id}`

Use current authenticated tenant and original branch access.

Load the authorized sale before related presentation evidence. Preserve existing payment visibility restrictions.

Include:

- Original saved order number, table and applicable server.
- Part ID, issue-time number, count and allocation method.
- Original invoice number, date and currency.
- Exact allocated quantities or financial fractions.
- Accepted item names, modifier-inclusive unit prices, modifiers, notes and performers.
- Discounts, included and exclusive tax components, allocated tip, additional tip and applicable charge.
- Loyalty reduction, invoice total, authorized credit and remaining receivable.
- Authorized original tender evidence, positive change and separately identified later collections.

Use `paymentRowsInTenderOrder`. Preserve saved gross amounts. Exclude voided rows and legacy header pins.

Use saved checkout identities to distinguish later collections. Never infer original tender membership from timestamps.

A positive share with zero finite posting quantity must still appear on the receipt and return picker.

Use the saved financial share. Do not calculate line value from rounded posting quantity.

Follow station 5.3 browser printing for `thermal_58mm`, `thermal_80mm` and `a4`.

Capture the locale before asynchronous loading. Escape user-supplied text. Include translated COPY on explicit reprints.

A pending terminal acknowledgement is not a sale receipt. Failed financial settlement cannot print an invoice.

## 13. Reporting

Count one original restaurant order regardless of the number of invoices.

Keep `getTableTurnover` operational counts separate from financial aggregates.

Aggregate invoices, payments and linked returns independently before joining to the restaurant order.

Count every nonvoid original part invoice once. Count return sales separately.

Use exact rational quantities for split financial item reports. Sum numerator and denominator pairs exactly, reduce the result and format only at the presentation boundary.

Do not drop zero-posting-quantity lines. Inventory reporting continues to use finite posted movements.

Present original accepted value, issued obligations, additional tips, loyalty reductions, unapplied restaurant balance, returns and net financial amounts separately.

For a completed bill:

```text
original accepted payable
+ additional part tips
- part loyalty reductions
= total original invoice amounts
```

Apply linked returns to obtain net issued financial value.

For a partly settled bill, include the sum of unpaid allocations in the reconciliation.

Keep order date, invoice date, collection date and return date independently traceable. Preserve historical closing snapshots and separate approved late activity.

Authorized order detail links to all original invoices and authorized collections and returns.

Authorized invoice detail links to the original order, part and issue-time table.
