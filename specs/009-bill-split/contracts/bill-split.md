# Bill split and running-bill contract

**Station**: 5.1

Extend the [station 5.0 restaurant order contract](../../002-order-to-kitchen-integrity/contracts/restaurant-orders.md).

All new commands and response fields below are proposed for 5.1.

## 1. Common rules

Resolve the authenticated company, active membership, tenant user, restaurant business and effective permissions.

Use `withAuthTenant` or `withAuthTenantTransaction` as applicable. Keep all tenant operations inside the corresponding tenant context.

Use station 5.0's branch resolution and existing `scopeOf`, `branchFilter`, `visibleRow`, `assertRowFoundInScope` and `requireBranchAccess` helpers.

| Operation | Required authority |
|---|---|
| Read current bill | Existing restaurant-order visibility and branch access. |
| Preview, confirm, replace or undo | `manageRestaurantOrders` and `createSales`. |
| Operational close | Existing authorized restaurant management access. |
| Q4 merge or redistribution | Ordinary split permission plus `manageSales`. |
| Part settlement | `manageRestaurantOrders`, `createSales` and existing financial controls. |
| Terminal preparation | Authority for the intended financial operation. |
| Uncertain terminal resolution | `manageSales`, original branch access and applicable financial authority. |
| Return | `processReturns`, existing restaurant and original invoice authority. |
| Receipt | Existing authorized sale-detail and receipt access. |
| Report | Existing applicable report authority. |

Use effective permissions. Preserve custom roles and module overrides.

Splitting grants no new discount, price, credit, cancellation, refund or table administration authority.

Preserve `requireCompanyScreen` for applicable table directory operations.

### Validation

Use `validateParams`, `validateSearchParams` and `validateBody`.

- Require valid UUIDs and exact version timestamps.
- Use decimal strings for money.
- Use canonical integer strings for exact fractions.
- Reject unexpected financial overrides.
- Validate every foreign reference against its complete tenant, branch and parent ancestry.
- Derive accepted customer, price, currency, adjustments and tax treatment from stored evidence.
- Refuse duplicated or unrelated source claims.

### Idempotency

Require a valid UUID `Idempotency-Key` for new split mutations. Preserve unrelated legacy contracts.

| Operation | Proposed scope |
|---|---|
| Confirm or replace | `restaurant.split.save` |
| Undo | `restaurant.split.undo` |
| Merge unpaid | `restaurant.split.merge` |
| Re-split unpaid | `restaurant.split.resplit` |
| Protect terminal intent | `restaurant.split.protect` |
| Append terminal evidence | `restaurant.split.evidence` |
| Resolve terminal review | `restaurant.split.resolve` |

Use the existing station 1.10 helpers.

Hash the method, endpoint, resources, operation and validated request, including its original expected version.

Authorize the current user, membership, operation and recorded branch before replay.

Resolve a successful replay before checking the current opening, version, availability, balance or payment state.

Return the original successful response with `Idempotent-Replay: true`.

Return 422 for changed request evidence under the same key. Preserve the existing 503 response for an in-progress request.

For a new command, lock the restaurant parent and compare `expectedUpdatedAt` exactly. Reject earlier and future versions.

Roll back unsuccessful business operations and their reservations.

## 2. Eligibility

Require:

- Connected operation.
- Saved dine-in restaurant order.
- Valid original table ownership.
- `open` or unpaid `closed` status.
- At least one positive billable source line.
- No prior original sale for initial confirmation.
- No conflicting protected attempt.
- Supported currency and accepted original projection.

Exclude zero-quantity history, withdrawn quantities, takeaway, delivery, generic holds and non-restaurant sales.

Existing split recovery does not create or reclaim a table.

## 3. Read current allocation

`GET /api/restaurant-orders/{id}`

Extend station 5.0's authorized order detail.

```json
{
  "id": "10000000-0000-4000-8000-000000000001",
  "orderNo": "ORD-104",
  "orderType": "dine_in",
  "tableName": "T7",
  "status": "open",
  "updatedAt": "2026-12-12T12:01:45.120Z",
  "currency": "KWD",
  "total": "5.250",
  "split": {
    "mode": "item",
    "state": "partly_settled",
    "originalTotal": "5.250",
    "remainingTotal": "3.250",
    "unsettledPartCount": 1,
    "paymentVerificationPending": false,
    "parts": [
      {
        "id": "20000000-0000-4000-8000-000000000001",
        "partNo": 1,
        "mode": "item",
        "state": "unpaid",
        "allocatedTotal": "3.250",
        "sale": null
      },
      {
        "id": "20000000-0000-4000-8000-000000000002",
        "partNo": 2,
        "mode": "item",
        "state": "settled",
        "allocatedTotal": "2.000",
        "sale": {
          "id": "30000000-0000-4000-8000-000000000002",
          "invoiceNo": "INV-104",
          "total": "2.000",
          "acceptedReceivable": "0.000"
        }
      }
    ]
  }
}
```

Include applicable authorized:

- Original source identities and accepted item names.
- Modifier-inclusive prices, modifiers, notes and performer information.
- Exact quantity numerator and denominator.
- Gross, discount, included tax, exclusive tax and original tip.
- Invoice amount, additional tip, loyalty, collected amount, outstanding receivable and linked returns.
- Pending verification state and available recovery actions.
- Effective permitted split and payment actions.

Return `split: null` for unsplit bills.

Supported split states are `unpaid`, `partly_settled`, `paid_awaiting_completion` and `completed`.

Payment verification is separate from settlement. A protected terminal attempt does not prove collection.

## 4. Running bills

`GET /api/restaurant-orders?running=true`

Extend the station 5.0 projection.

```json
{
  "splitMode": "equal",
  "partCount": 3,
  "settledPartCount": 1,
  "remainingTotal": "6.666",
  "paymentVerificationPending": false,
  "awaitingCompletion": false
}
```

Return one row per original order.

Preserve authorized filters, pagination and branch restrictions. Include partially settled and paid-awaiting-completion orders.

A remaining balance of zero does not prove all parts are invoiced.

Keep unsettled zero-value parts visible.

## 5. Preview and expansion limits

`POST /api/restaurant-orders/{id}/split`

Use `action: "preview"`.

### Item request

```json
{
  "action": "preview",
  "expectedUpdatedAt": "2026-12-12T12:01:00.000Z",
  "mode": "item",
  "parts": [
    {
      "partNo": 1,
      "lines": [
        {
          "restaurantOrderItemId": "40000000-0000-4000-8000-000000000001",
          "quantity": "1"
        },
        {
          "restaurantOrderItemId": "40000000-0000-4000-8000-000000000003",
          "quantity": "1"
        }
      ]
    },
    {
      "partNo": 2,
      "lines": [
        {
          "restaurantOrderItemId": "40000000-0000-4000-8000-000000000002",
          "quantity": "1"
        },
        {
          "restaurantOrderItemId": "40000000-0000-4000-8000-000000000003",
          "quantity": "2"
        }
      ]
    }
  ]
}
```

For replacement, a retained part can include its current `id`.

Validate every source against the current bill. Require exact coverage and non-empty parts.

For Q4, an inherited residual share may use `quantityShare` with the server-provided exact numerator and denominator. Reject arbitrary unsupported subdivisions.

### Equal request

```json
{
  "action": "preview",
  "expectedUpdatedAt": "2026-12-12T12:01:00.000Z",
  "mode": "equal",
  "partCount": 3
}
```

Require at least two parts. Initial numbering starts at one.

Require at least one payable minor unit per equal part.

### Technical bounds

Proposed server limits:

- Maximum 50 active parts, including already settled parts.
- Maximum 2,000 active allocation lines, including already settled lines.
- Maximum 128 decimal digits per canonical fraction integer.
- Preserve the existing payment writer's applicable line and tender limits.

Count the request before expanding it.

For equal allocation:

```text
expanded = existingSettledLines
         + remainingPositiveSourceCount × requestedPartCount
```

For item allocation, count submitted assignments and retained settled lines.

Reject overflow, oversized arrays and excessive expansion before constructing the allocation matrix.

Validate the same limits on preview, confirmation, replacement and redistribution.

The PM may adjust these technical constants after measured local capacity tests. They are independent of the monetary eligibility rule.

### Preview response

Return 200 with the exact current version and complete proposed allocation.

```json
{
  "preview": true,
  "expectedUpdatedAt": "2026-12-12T12:01:00.000Z",
  "mode": "equal",
  "currency": "KWD",
  "originalTotal": "10.000",
  "combinedTotal": "10.000",
  "parts": [
    { "partNo": 1, "allocatedTotal": "3.334" },
    { "partNo": 2, "allocatedTotal": "3.333" },
    { "partNo": 3, "allocatedTotal": "3.333" }
  ],
  "previewDigest": "8ef65cb17874c1cf32165b54d93b11c289a77fef10c99b0f912db4d79146120d"
}
```

The digest is illustrative. The actual response includes every displayed component and source share.

### Canonical digest

Generate a SHA-256 digest over a canonical server projection.

Include:

- Digest format identifier.
- Tenant, branch, order, customer, assigned table and original version.
- Supported mode and intended operation.
- Original positive source identities, exact quantities and accepted price evidence.
- Modifier, notes and performer snapshots.
- Currency, discount input and reason, exemption and tax components.
- Original tip and applicable accepted charge evidence.
- Stable ordered part identities where existing, part numbers and source assignments.
- Exact allocated quantities, posting ticks, applicable frozen costs and every allocated financial component.
- Settled identities and the residual vector for Q4.

Use canonical integer strings, normalized decimal strings and stable field and array ordering. Exclude transient preview UUIDs and presentation-only text.

A preview has no financial, kitchen, audit or reservation effects.

## 6. Confirm and replace

`POST /api/restaurant-orders/{id}/split`

Use `action: "confirm"` or `action: "replace"`.

```json
{
  "action": "confirm",
  "expectedUpdatedAt": "2026-12-12T12:01:00.000Z",
  "mode": "equal",
  "partCount": 3,
  "previewDigest": "8ef65cb17874c1cf32165b54d93b11c289a77fef10c99b0f912db4d79146120d"
}
```

For item allocation, include the complete assignment used for preview.

Rebuild the same canonical projection under the restaurant parent lock. Require a matching version and digest.

A changed component, source identity or adjustment invalidates the preview even if all displayed payable totals remain equal.

Reject any separately supplied contradictory financial evidence.

Persist all parts and lines together. Retain eligible existing part identities. Generate server UUIDs for new parts.

Record previous and new allocations, advance the order version and complete idempotency within the transaction.

Return 200 with the confirmed order and full split.

No sale, stock movement, payment, receivable, accounting entry, loyalty operation or kitchen change is permitted.

## 7. Undo

`POST /api/restaurant-orders/{id}/split`

```json
{
  "action": "undo",
  "expectedUpdatedAt": "2026-12-12T12:02:00.000Z"
}
```

Require a confirmed allocation with no original part invoice and no unresolved collection.

Remove the current allocation and clear split metadata.

Preserve accepted order contents, financial adjustments, server, customer, original table and kitchen history.

Write the complete previous allocation to the transactional audit.

Return 200 with `split: null` and the new version.

An underlying bill change requires a separate authorized restaurant mutation.

## 8. Q4 remaining balance

Q4 is recommended, awaiting PM/owner.

Require `manageSales`, ordinary split permission, at least one settled part and no unresolved attempt.

### Merge multiple unpaid parts

`POST /api/restaurant-orders/{id}/split`

```json
{
  "action": "merge_unpaid",
  "expectedUpdatedAt": "2026-12-12T12:08:00.000Z",
  "previewDigest": "8ef65cb17874c1cf32165b54d93b11c289a77fef10c99b0f912db4d79146120d"
}
```

Preview with `action: "preview"` and `operation: "merge_unpaid"` first.

Require at least two unpaid parts.

Merge every unpaid allocation into one exact `remaining` balance. Preserve paid parts and their original invoices.

Sum financial components, exact source quantities, remaining stock ticks and saved costs.

Return 200 with the current confirmed split.

### Direct redistribution

If exactly one unpaid part remains, permit redistribution without a merge. This includes an ordinary unpaid part and an existing merged balance.

Preview using `operation: "resplit_unpaid"` and the requested eligible mode.

```json
{
  "action": "resplit_unpaid",
  "expectedUpdatedAt": "2026-12-12T12:09:00.000Z",
  "mode": "equal",
  "partCount": 2,
  "previewDigest": "8ef65cb17874c1cf32165b54d93b11c289a77fef10c99b0f912db4d79146120d"
}
```

Require a current preview digest over the entire residual input.

Apply the [residual allocation rules](../data-model.md#11-editing-and-q4-redistribution), including the zero-basis tax fallback.

Preserve settled UUIDs and part numbers. Assign replacement numbers deterministically.

Audit merge and redistribution separately.

If the owner chooses a freeze, remove these commands, preview variants, scopes, residual implementation and manager controls before implementation.

## 9. Operational close and mutation guards

`PUT /api/restaurant-orders/{id}`

A permitted operational close uses the station 5.0 versioned command.

```json
{
  "status": "closed",
  "expectedUpdatedAt": "2026-12-12T12:11:00.000Z"
}
```

Allow an open unpaid or partly settled split to close operationally when no conflicting protected collection exists.

Preserve:

- All part identities and accepted allocations.
- Existing invoices and unpaid amounts.
- Customer and table ownership.
- Sent and unsent kitchen quantities.
- Original financial evidence.

Return 200 with `status: "closed"` and the new version.

Do not collect money, submit kitchen work or release the table.

Apply locked split guards to:

- Restaurant header edits and cancellation.
- Item addition, modification, removal and deletion.
- Unsplit POS and Orders checkout.
- Table changes that displace or combine the bill.
- Generic Hold and Recall.
- Conflicting offline actions.

Before settlement, require undo for underlying order changes.

After settlement, prevent ordering, price changes, cancellation, whole-bill collection and conflicting table operations.

Preserve authorized kitchen preparation progress. Prevent an explicit send or other command from changing the protected financial intent while terminal verification is unresolved.

## 10. Errors

Use stable client-translatable reasons.

| HTTP | Reason | Behaviour |
|---|---|---|
| 400 | `INVALID_SPLIT` | Invalid request, unsupported mode or missing evidence. |
| 400 | `INVALID_ALLOCATION` | Invalid quantity, source coverage or precision. |
| 400 | `EMPTY_PART` | No positive allocation. |
| 400 | `INSUFFICIENT_MINOR_UNITS` | Too many equal paying parts. |
| 400 | `SPLIT_LIMIT_EXCEEDED` | Part, expansion or fraction bound exceeded. |
| 400 | `BILL_TOTAL_MISMATCH` | Contradictory supplied monetary evidence. |
| 401 | Existing authentication response | Preserve unresolved attempts. |
| 403 | `FORBIDDEN` | Missing effective authority. |
| 404 | `NOT_FOUND` | Missing or concealed reference. |
| 409 | `STALE_BILL` | Reload current authorized bill. |
| 409 | `PREVIEW_CHANGED` | Recalculate and review the full preview. |
| 409 | `SPLIT_REQUIRED` | Whole-bill collection refused. |
| 409 | `UNDO_SPLIT_FIRST` | An underlying edit requires undo. |
| 409 | `SPLIT_FROZEN` | Issued invoice or prohibited transition. |
| 409 | `PAYMENT_VERIFICATION_PENDING` | Protected financial operation exists. |
| 422 | Existing idempotency mismatch | Same key with changed evidence. |
| 503 | Existing request-in-progress response | Retry the identical command. |

Only return current state when the actor is entitled to read it.

## 11. Live updates and reconnect

Publish authorized change identities after successful commit.

Include the original bill and version. Include affected part identities where permitted.

Never broadcast tender references, terminal evidence or unrestricted customer financial information.

Refresh the selected order, running list and table state through authorized reads.

Use station 5.0's connected reconciliation and full reload behaviour.

After losing connectivity:

1. Restore the original pending request.
2. Fetch the current authorized bill and split.
3. Recover an existing financial result before checking new payment eligibility.
4. Resolve protected attempts or show required verification.
5. Require review of changed allocations before another payment.

Never enqueue split operations or issue offline part receipts.

Refuse conflicting offline unsplit intake against a confirmed split. Preserve the queued evidence for the existing reconciliation workflow.
