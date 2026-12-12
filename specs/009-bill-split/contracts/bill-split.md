# Bill split and running-bill contract

**Station**: 5.1

Extend the [station 5.0 restaurant order contract](../../002-order-to-kitchen-integrity/contracts/restaurant-orders.md).

Use [data-model.md](../data-model.md) and the [settlement contract](settlement-and-returns.md).

## 1. Common rules

Resolve authenticated company, active membership, tenant user, restaurant business and effective permissions.

Use `withAuthTenant` or `withAuthTenantTransaction` as applicable. Retain explicit tenant predicates and existing branch scope helpers.

| Operation | Required authority |
|---|---|
| Running bill read | Existing restaurant visibility and branch access |
| Preview, confirmation, replacement and undo | `manageRestaurantOrders` and `createSales` |
| Operational close | Existing authorized restaurant management access |
| Q4 preview, merge and redistribution | `manageRestaurantOrders`, `createSales` and `manageSales` |
| Part settlement | `manageRestaurantOrders`, `createSales` and existing financial controls |
| Later collection | `createSales`, invoice visibility, original branch and applicable financial controls |
| Terminal preparation | Authority for the intended financial operation |
| Evidence append | Authorized original operator or authorized resolver |
| Uncertain terminal resolution | `manageSales`, original branch and applicable financial authority |
| Return | `processReturns`, applicable restaurant and invoice authority |
| Receipt and report | Existing applicable visibility and financial permissions |

Apply effective custom role and module overrides.

Preserve `requireCompanyScreen` for applicable table directory operations.

Splitting grants no extra discount, price, credit, refund, cancellation or table authority.

### Input validation

Use `validateParams`, `validateSearchParams` and `validateBody`.

Require valid UUIDs, exact version evidence and strict discriminated requests.

Use decimal strings for money and decimal integer strings for rational quantities.

Reject unexpected financial overrides and unrelated references. Derive accepted customer, prices, currency, taxes and adjustments from stored evidence.

### Idempotency

Require a UUID `Idempotency-Key` for mutations. Preview is read-only.

| Operation | Scope |
|---|---|
| Confirm or replace | `restaurant.split.save` |
| Undo | `restaurant.split.undo` |
| Merge unpaid | `restaurant.split.merge` |
| Redistribute unpaid | `restaurant.split.resplit` |
| Protect terminal operation | `restaurant.split.protect` |
| Append terminal evidence | `restaurant.split.evidence` |
| Resolve terminal review | `restaurant.split.resolve` |

Reuse station 1.10. Hash the method, endpoint, route resources, operation and complete validated request.

Authorize current membership, operation and recorded branch before replay.

Return authorized recorded success with `Idempotent-Replay: true` before mutable admission checks. Preserve 422 for changed evidence and 503 for work in progress.

Roll back failed mutations and their reservations.

### Version admission

| Command | Required evidence |
|---|---|
| Allocation preview and ordinary split mutations | Exact `expectedUpdatedAt` |
| Operational close | Exact `expectedUpdatedAt` |
| New POS or Orders part settlement | Exact `expectedUpdatedAt` |
| Part terminal preparation | Original `expectedUpdatedAt` |
| Protected part settlement | Protected version as `expectedUpdatedAt`, attempt identity and digest |
| `record_terminal_evidence` | `attemptKey` and `expectedAttemptRevision`. Omit `expectedUpdatedAt` |
| `resolve_terminal_payment` | `attemptKey`, `expectedAttemptRevision` and `decisionId`. Omit `expectedUpdatedAt` |
| Later collection and its preparation | Original invoice and reviewed outstanding evidence under settlement §8. No client order version or selected part |
| Protected later collection | Invoice evidence, attempt identity, digest and server verification of stored protected version |

For ordinary mutations, lock the original order and compare the exact version. Reject stale and future timestamps.

For revision-based commands, lock the order and active attempt. Match tenant, branch, operation, original resource, attempt key and exact revision. Compare the locked order version to the immutable protected version. Reject mismatches without clearing protection.

Evidence append advances only the attempt revision. Release or successful finalization advances the order version transactionally.

For later collections, derive the order and part through the invoice. Follow the independent admission in [settlement §8](settlement-and-returns.md#8-later-collections).

## 2. Eligibility

### Initial allocation and ordinary editing

Require a connected authorized operation, saved dine-in order, matching original table, `open` or unpaid `closed` status, positive billable lines and accepted GCC financial projection.

Require no original invoice for initial confirmation, replacement and undo.

Exclude withdrawn quantities, retained zero-quantity history, takeaway, delivery, generic holds and non-restaurant sales.

Refuse conflicting payment protection.

### Other operations

A partly settled order permits Q4 operations and settlement of outstanding parts. It retains its original table until completion.

An issued invoice permits authorized later collections, terminal review, returns, receipts and reporting after restaurant completion.

These invoice operations do not require an open restaurant order or current ownership of the old table.

Reopening evidence never reclaims a reused table.

## 3. Read current allocation

`GET /api/restaurant-orders/{id}`

Extend the authorized station 5.0 detail.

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
    "allocationDigest": "3b1f0c2a9d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abcd",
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

Include authorized source identities, accepted prices, modifiers, instructions, performers, exact quantities, original quantity context and financial components.

Include invoice amounts, added tips, loyalty, authorized collections, receivables, returns, pending verification and effective actions.

Return `split: null` for an unsplit order.

Supported states are `unpaid`, `partly_settled`, `paid_awaiting_completion` and `completed`.

Payment protection is independent of settlement.

## 4. Running bills

`GET /api/restaurant-orders?running=true`

Return one row per original order.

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

Preserve branch filters, authorization, pagination and station 5.0 status rules.

Include partially settled and paid-awaiting-completion bills.

A zero outstanding amount does not prove complete settlement. Retain outstanding zero-value parts.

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

A retained unpaid part can supply its existing UUID during replacement.

Require complete source coverage and non-empty parts.

For inherited residuals accept the projected canonical `quantityShare` in place of `quantity`. Reject arbitrary unsupported subdivision.

### Equal request

```json
{
  "action": "preview",
  "expectedUpdatedAt": "2026-12-12T12:01:00.000Z",
  "mode": "equal",
  "partCount": 3
}
```

Require an integer count of at least two and one payable minor unit per recipient.

Initial numbering starts at one.

Only `item` and `equal` are cashier-selected modes. The server creates `remaining` during a merge.

### Technical limits

| Dimension | Maximum |
|---|---:|
| Positive original source lines | 200 |
| Current parts including issued parts | 50 |
| Current expanded allocation lines including issued lines | 2,000 |
| Lines on one resulting invoice | 200 |
| Payment tenders per invoice | 20 |
| Refund tenders per return | 20 |
| Decimal digits per reduced rational integer | 128 |

Count before expansion. Use checked integer arithmetic.

```text
equalExpandedLines = retainedIssuedLines
                   + remainingSourceCount × requestedPartCount

itemExpandedLines = retainedIssuedLines
                  + submittedSourceAssignments
```

For merge, count retained issued lines and distinct unpaid sources.

Validate each individual resulting invoice against the writer's cart limit. Validate known tender arrays when supplied and again at financial admission.

A preview without tender selection creates no tender requirement. Reject 21 tenders at settlement or preparation.

Apply the same allocation limits during preview, confirmation, replacement, merge and redistribution.

Reject excessive arrays, identifiers and rational lengths before expensive processing. Stop before matrix construction on dimensional overflow.

Follow the query, memory and latency budgets in [plan.md](../plan.md#performance-targets).

### Preview response

Return 200 with the current version and complete calculated projection.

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

The digest is illustrative. Return full source and component details.

### Canonical digest

Generate a SHA-256 digest over a canonical server projection.

Include the format identifier, intended operation, tenant, branch, order, table, customer, version, currency, accepted source evidence, prices, instructions, modifiers, performers, discounts, exemptions, taxes, original tip and accepted charges.

Include ordered retained identities, part numbers, exact financial quantities, finite ticks, established costs, physical reservation ownership, issued evidence and residual inputs.

Use normalized decimal and integer strings and deterministic ordering.

Exclude transient preview UUIDs and presentation-only text.

`previewDigest` uses intended operation `preview` and lives only from preview to confirmation. At confirmation the server computes the confirmed allocation digest over the same projection with operation `confirmed` and the new order version, stores it in `restaurant_orders.split_allocation_digest`, and returns it as `split.allocationDigest` in §3. Every accepted allocation change replaces it.

Preview creates no allocation, financial reservation, payment, audit mutation or kitchen action.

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

An item request includes the complete previewed assignment.

Reconstruct the allocation under the parent lock. Recheck all limits, original evidence, version and digest.

Reject changed components even if the total still matches.

Save all parts and lines together. Preserve retained identities and numbers. Retire removed unpaid identities. Generate fresh server UUIDs for new parts.

Write before and after evidence, advance the version and complete idempotency transactionally.

Return 200 with the full confirmed order and allocation.

No invoice, payment, receivable, balance, inventory reservation, GL or kitchen effect is permitted.

## 7. Undo

`POST /api/restaurant-orders/{id}/split`

```json
{
  "action": "undo",
  "expectedUpdatedAt": "2026-12-12T12:02:00.000Z"
}
```

Require a confirmed allocation without an issued invoice or active protection.

Clear the current allocation and split metadata. Retire removed UUIDs.

Preserve original customer, server, table, adjustments, instructions and kitchen history.

Retain complete allocation audit evidence.

Return 200 with the updated version and `split: null`.

Any subsequent underlying change requires its own authorized operation.

## 8. Q4 remaining balance

Require `manageRestaurantOrders`, `createSales` and `manageSales`. Require at least one issued invoice and no active protection.

Apply these requirements to previews and mutations.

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

Require two or more unpaid parts.

Merge every unpaid allocation into one server-created `remaining` part.

Sum exact residual quantities, components, ticks and saved costs. Retain outstanding reservation ownership.

Retire all replaced unpaid UUIDs. Assign one fresh UUID and the smallest available positive number.

The merged balance may be settled directly.

### Direct redistribution

When exactly one unpaid part remains, permit its direct redistribution without a preliminary merge.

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

Require the current version and a digest covering the complete residual.

Apply [data-model.md §11](../data-model.md#11-editing-and-q4-redistribution).

Retire the replaced unpaid UUID. Assign fresh UUIDs and available positive numbers in ascending order.

Issued UUIDs, numbers, financial components, physical assignments and receipt snapshots never change.

Return 200 with the confirmed projection. Audit merge and redistribution separately.

## 9. Operational close and mutation guards

`PUT /api/restaurant-orders/{id}`

```json
{
  "status": "closed",
  "expectedUpdatedAt": "2026-12-12T12:11:00.000Z"
}
```

Allow authorized closure of an open unpaid or partly settled split without conflicting protection.

Preserve all allocations, invoices, obligations, customer, table, instructions and kitchen quantities.

Return 200 with `status: "closed"` and the new version.

Do not collect money, submit work or release the table.

Apply locked guards to restaurant header, item and cancellation operations, order deletion, whole-bill settlement, table ownership, grouping, Hold, Recall and conflicting offline intake.

Require undo before underlying changes to an unpaid split.

After first settlement refuse new items, changes to original contents, cancellation, conflicting table changes and whole-bill collection.

Preserve authorized kitchen progress. Do not let unrelated edits invalidate protected financial evidence.

## 10. Errors

| HTTP | Reason | Result |
|---|---|---|
| 400 | `INVALID_SPLIT` | Invalid shape, mode or missing evidence |
| 400 | `INVALID_ALLOCATION` | Invalid source quantity, coverage or precision |
| 400 | `EMPTY_PART` | No positive allocation |
| 400 | `INSUFFICIENT_MINOR_UNITS` | Too many equal paying parts |
| 400 | `SPLIT_LIMIT_EXCEEDED` | Part, source, line, tender or fraction bound exceeded |
| 400 | `BILL_TOTAL_MISMATCH` | Contradictory financial evidence |
| 401 | Existing authentication response | Preserve unresolved attempts |
| 403 | `FORBIDDEN` | Missing effective authority |
| 404 | `NOT_FOUND` | Missing or concealed resource |
| 409 | `STALE_BILL` | Reload authorized state |
| 409 | `STALE_ATTEMPT` | Reload current attempt evidence |
| 409 | `PREVIEW_CHANGED` | Review a fresh preview |
| 409 | `SPLIT_REQUIRED` | Whole-bill collection refused |
| 409 | `UNDO_SPLIT_FIRST` | Undo required before underlying change |
| 409 | `SPLIT_FROZEN` | Issued evidence or prohibited transition |
| 409 | `PAYMENT_VERIFICATION_PENDING` | Protected financial operation exists |
| 422 | Existing idempotency mismatch | Changed request under the same key |
| 503 | Existing in-progress response | Retry the identical command |

Translate every new reason. Return current evidence only to authorized users.

## 11. Live updates and reconnect

Publish authorized identities after commit. Include order identity, version and permitted affected part identities.

Never broadcast unrestricted payment, terminal or customer evidence.

Refresh detail, running list and table state through authorized reads.

Preserve 15-second reconciliation and full active reload within 60 seconds.

Measure ordinary connected kitchen visibility, departure and table release within 2 seconds. Recover lost notifications within 20 seconds.

For a lost send response measure from server commit. Apply station 5.0's 60-second late-commit exception when the transaction commits beyond the reconciliation overlap.

Recover departed batch identities without showing them again as active work.

After disconnect:

1. Restore the original pending operation and request.
2. Load authorized current allocation and invoice evidence.
3. Recover recorded success before new admission.
4. Resolve protected attempts or display verification requirements.
5. Require review of changed allocations before another collection.

Never enqueue split operations or print offline part receipts.

Refuse conflicting offline unsplit intake and preserve its evidence for reconciliation.
