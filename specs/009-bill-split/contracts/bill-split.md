# Bill split and running-bill contract

**Station**: 5.1

Extend the [station 5.0 restaurant order contract](../../002-order-to-kitchen-integrity/contracts/restaurant-orders.md).

The owner confirmed item and equal division and authorized unpaid redistribution on 2026-12-12.

## 1. Common rules

Resolve the authenticated company, active membership, tenant user, restaurant business and effective permissions.

Use `withAuthTenant` or `withAuthTenantTransaction` where applicable.

Keep every tenant operation inside its tenant context.

Use station 5.0's branch resolution and existing `scopeOf`, `branchFilter`, `visibleRow`, `assertRowFoundInScope` and `requireBranchAccess` helpers.

| Operation | Required authority |
|---|---|
| Read running bill | Existing restaurant-order visibility and branch access. |
| Preview, confirm, replace or undo | `manageRestaurantOrders` and `createSales`. |
| Operational close | Existing authorized restaurant management access. |
| Merge or redistribute after settlement | Ordinary split authority plus `manageSales`. |
| Part settlement | `manageRestaurantOrders`, `createSales` and existing financial controls. |
| Terminal preparation | Authority for the intended financial operation. |
| Uncertain terminal resolution | `manageSales`, original branch access and applicable financial authority. |
| Return | `processReturns`, applicable restaurant and original invoice authority. |
| Receipt | Existing authorized sale-detail and receipt access. |
| Report | Existing applicable reporting permission. |

Use effective permissions, including custom role and module overrides.

Splitting grants no additional discount, price, credit, cancellation, refund or table administration authority.

Preserve `requireCompanyScreen` for applicable table directory operations.

### Input validation

Use `validateParams`, `validateSearchParams` and `validateBody`.

- Require valid UUIDs and exact version timestamps.
- Use decimal strings for money and integer strings for rational quantities.
- Reject unexpected financial overrides.
- Check every foreign reference against its tenant, original branch and parent.
- Derive accepted customer, currency, prices, adjustments and taxes from stored evidence.
- Reject duplicated or unrelated source assignments.

### Idempotency

Require a UUID `Idempotency-Key` for new split mutations.

| Operation | Proposed scope |
|---|---|
| Confirm or replace | `restaurant.split.save` |
| Undo | `restaurant.split.undo` |
| Merge unpaid | `restaurant.split.merge` |
| Redistribute unpaid | `restaurant.split.resplit` |
| Protect terminal operation | `restaurant.split.protect` |
| Append terminal evidence | `restaurant.split.evidence` |
| Resolve terminal review | `restaurant.split.resolve` |

Reuse station 1.10.

Hash the method, endpoint, route resources, operation and complete validated request.

Authorize the current user, membership, operation and recorded branch before replay.

Return an authorized recorded success with `Idempotent-Replay: true` before applying current version, opening, stock or balance checks.

Changed evidence under the same key returns 422. An in-progress request retains the existing 503 response.

For a new mutation, lock the original restaurant order and compare `expectedUpdatedAt` exactly. Reject earlier and future versions.

Roll back failed operations and their reservations.

## 2. Eligibility

Require:

- Connected authenticated operation.
- Saved dine-in restaurant order.
- Valid table assignment and ownership.
- `open` or unpaid `closed` status.
- At least one positive billable original line.
- No existing original invoice for initial confirmation.
- No conflicting payment protection.
- An accepted original financial projection in a supported currency.

Q1-A permits item and equal allocation only.

Exclude retained zero-quantity history, voided quantities, takeaway, delivery, generic holds and non-restaurant sales.

Reopening a confirmed split does not create a new order or reclaim the table.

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

Include authorized:

- Source identities, names, modifier-inclusive prices, modifiers, notes and performers.
- Exact allocated quantities and original quantity context.
- Gross, discount, included tax, exclusive tax and original tip.
- Invoice amount, additional tip, loyalty, collected money, remaining receivable and returns.
- Current pending verification and recovery actions.
- Effective permitted actions.

Return `split: null` for an unsplit bill.

Supported split states are `unpaid`, `partly_settled`, `paid_awaiting_completion` and `completed`.

Payment verification is a separate protection. A protected attempt does not establish settlement.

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

Preserve authorization, branch filters, pagination and applicable status rules.

Include partly settled and paid-awaiting-completion orders.

A zero remaining amount does not prove that all parts are settled. Keep outstanding zero-value parts visible.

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

A retained part can supply its existing ID during replacement.

Validate source ownership, exact quantity coverage and non-empty parts.

For an inherited residual fraction, accept the canonical `quantityShare` from the current projection. Reject unsupported arbitrary subdivision.

### Equal request

```json
{
  "action": "preview",
  "expectedUpdatedAt": "2026-12-12T12:01:00.000Z",
  "mode": "equal",
  "partCount": 3
}
```

Require an integer count of at least two. Initial numbering starts at one.

Require at least one payable minor unit per equal part.

### Technical limits

Apply these initial server limits:

- Fifty current parts, including settled parts.
- Two thousand current allocation lines, including settled lines.
- One hundred twenty-eight decimal digits per rational integer.
- Existing applicable financial writer limits for cart lines and tenders.

Count before expansion.

```text
equalExpandedLines = retainedSettledLines
                   + remainingSourceCount × requestedPartCount
```

For item allocation, count submitted source assignments and retained settled lines.

Reject overflow and excessive expansion before constructing the matrix.

Apply the same limits to preview, confirmation, replacement and redistribution.

Measure the boundaries locally and record the PM's final technical values.

### Preview response

Return 200 with current version and complete calculated allocation.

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

The digest is illustrative. The actual response includes the complete source and component detail.

### Canonical digest

Generate a SHA-256 digest over a canonical server projection.

Include:

- Digest format identifier and intended operation.
- Tenant, branch, order, customer, assigned table and exact order version.
- Mode, original source identities, positive quantities and accepted prices.
- Modifiers, instructions and performer evidence.
- Currency, accepted discount input and reason, exemption and tax components.
- Original tip and applicable accepted charges.
- Ordered existing part identities and numbers.
- Exact shares, posting ticks, applicable frozen costs and each allocated component.
- Settled identities and residual input for redistribution.

Use canonical integer strings, normalized decimal strings and deterministic field and array ordering.

Exclude transient preview UUIDs and presentation-only text.

Preview creates no reservation, allocation, payment, audit mutation or kitchen action.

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

An item request includes the full previewed assignment.

Rebuild the canonical projection under the restaurant parent lock. Require matching version and digest.

Reject a changed component even if all payable amounts still match.

Reject contradictory financial evidence.

Persist all accepted parts and lines together. Retain eligible existing identities. Generate server UUIDs for new parts.

Record before and after allocations, advance the order version and complete idempotency transactionally.

Return 200 with the full confirmed order and split.

No invoice, payment, receivable, balance movement, inventory, GL or kitchen effect is permitted.

## 7. Undo

`POST /api/restaurant-orders/{id}/split`

```json
{
  "action": "undo",
  "expectedUpdatedAt": "2026-12-12T12:02:00.000Z"
}
```

Require a confirmed allocation without an issued part invoice or unresolved attempt.

Remove the current allocation and clear split metadata.

Preserve the original customer, server, table, accepted lines, adjustments and preparation history.

Retain full previous allocation evidence through `logActivityTx`.

Return 200 with the updated version and `split: null`.

A subsequent underlying change requires its own authorized restaurant operation.

## 8. Q4 remaining balance

Q4-A was decided by the owner on 2026-12-12.

Require ordinary split authority, `manageSales`, at least one issued invoice and no protected collection.

### Merge multiple unpaid parts

`POST /api/restaurant-orders/{id}/split`

Preview with `action: "preview"` and `operation: "merge_unpaid"`.

```json
{
  "action": "merge_unpaid",
  "expectedUpdatedAt": "2026-12-12T12:08:00.000Z",
  "previewDigest": "8ef65cb17874c1cf32165b54d93b11c289a77fef10c99b0f912db4d79146120d"
}
```

Require at least two unpaid parts.

Merge every unpaid allocation into one `remaining` balance.

Sum exact source quantities, remaining inventory ticks, saved costs and financial components.

Preserve paid parts and their invoices.

Return 200 with the confirmed current split.

### Direct redistribution

When exactly one unpaid part remains, permit direct redistribution without a merge.

This includes an ordinary remaining part and a previously merged balance.

Preview with `operation: "resplit_unpaid"` and the requested item or equal allocation.

```json
{
  "action": "resplit_unpaid",
  "expectedUpdatedAt": "2026-12-12T12:09:00.000Z",
  "mode": "equal",
  "partCount": 2,
  "previewDigest": "8ef65cb17874c1cf32165b54d93b11c289a77fef10c99b0f912db4d79146120d"
}
```

Require current version and digest covering the entire residual input.

Apply the [residual allocation rules](../data-model.md#11-editing-and-q4-redistribution), including zero-basis fallback.

Keep settled UUIDs and numbers. Assign replacement numbers from available positions in ascending order.

Return 200 with the confirmed projection.

Audit merge and redistribution independently.

## 9. Operational close and mutation guards

`PUT /api/restaurant-orders/{id}`

```json
{
  "status": "closed",
  "expectedUpdatedAt": "2026-12-12T12:11:00.000Z"
}
```

Allow an authorized operational close of an open unpaid or partly settled split without conflicting payment protection.

Preserve all part identities, allocations, previous invoices, remaining obligations, customer, table, instructions and kitchen quantities.

Return 200 with `status: "closed"` and the new version.

Do not collect money, submit kitchen work or release the table.

Apply locked split guards to:

- Restaurant header changes and cancellation.
- Item addition, modification and removal.
- Original order deletion.
- Unsplit POS and Orders settlement.
- Conflicting table ownership and grouping operations.
- Generic Hold and Recall.
- Conflicting offline commands.

Require undo before underlying changes to an unpaid split.

After the first settlement, reject new items, underlying financial changes, cancellation, whole-bill settlement and conflicting table changes.

Preserve authorized kitchen preparation progress. Prevent conflicting commands from changing protected financial evidence.

## 10. Errors

| HTTP | Reason | Behaviour |
|---|---|---|
| 400 | `INVALID_SPLIT` | Invalid shape, unsupported mode or missing evidence. |
| 400 | `INVALID_ALLOCATION` | Invalid quantity, coverage or precision. |
| 400 | `EMPTY_PART` | No positive source allocation. |
| 400 | `INSUFFICIENT_MINOR_UNITS` | Too many equal paying parts. |
| 400 | `SPLIT_LIMIT_EXCEEDED` | Part, expansion or fraction limit exceeded. |
| 400 | `BILL_TOTAL_MISMATCH` | Contradictory financial evidence. |
| 401 | Existing authentication response | Preserve unresolved attempts. |
| 403 | `FORBIDDEN` | Missing effective authority. |
| 404 | `NOT_FOUND` | Missing or concealed resource. |
| 409 | `STALE_BILL` | Reload current authorized state. |
| 409 | `PREVIEW_CHANGED` | Recalculate and review the preview. |
| 409 | `SPLIT_REQUIRED` | Whole-bill collection refused. |
| 409 | `UNDO_SPLIT_FIRST` | Underlying change requires unpaid undo. |
| 409 | `SPLIT_FROZEN` | Issued invoice or prohibited transition. |
| 409 | `PAYMENT_VERIFICATION_PENDING` | Protected operation exists. |
| 422 | Existing idempotency mismatch | Same key with changed evidence. |
| 503 | Existing request-in-progress response | Retry the identical command. |

Map every new reason to translated client text.

Return current state only when the actor may access it.

## 11. Live updates and reconnect

Publish authorized change identities after commit.

Include order identity and version. Include affected part identities where permitted.

Never broadcast unrestricted payment, terminal or customer financial evidence.

Refresh the selected order, running list and table state through authorized reads.

Preserve station 5.0's 15-second reconciliation and full active reload within 60 seconds.

After a disconnect:

1. Restore the original pending request.
2. Load the current authorized bill and allocation.
3. Recover existing financial results before checking new payment eligibility.
4. Resolve protected attempts or display verification requirements.
5. Require review of a changed allocation before another collection.

Never enqueue split operations or produce offline split receipts.

Refuse conflicting offline unsplit intake against a confirmed split. Preserve the queued evidence for authorized reconciliation.
