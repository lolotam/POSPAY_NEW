# Bill split and running-bill contract

**Station**: 5.1

This contract extends [station 5.0 restaurant orders](../../002-order-to-kitchen-integrity/contracts/restaurant-orders.md).

All fields and routes introduced here are proposed 5.1 interfaces.

## 1. Common rules

### Authentication and authorization

Resolve the authenticated company, current user, active membership, restaurant business and effective permissions.

Use `withAuthTenant` or `withAuthTenantTransaction` where applicable. Keep every tenant query inside the corresponding tenant context.

Use station 5.0's branch resolution, `scopeOf`, `branchFilter`, `requireBranchAccess`, `visibleRow` and `assertRowFoundInScope` as appropriate.

| Operation | Required effective authority |
|---|---|
| Read running bill | Existing restaurant-order visibility and applicable branch access. |
| Preview, confirm, replace or undo unpaid split | `manageRestaurantOrders` and `createSales`. |
| Merge or re-split after settlement | Same authority plus `manageSales`, subject to Q4. |
| Settle part | Restaurant management, `createSales` and all existing financial, profile and tender requirements. |
| Return | `processReturns`, applicable restaurant and original invoice access, original branch and financial controls. |
| Receipt | Existing authorized sale-detail and receipt access. Preserve payment restrictions. |
| Reports | Existing report permissions and filters. |

Do not infer combined permission from the role name. Preserve custom role and module overrides.

Splitting grants no additional discount, price-change, cancellation, refund, table administration or credit authority.

Preserve `requireCompanyScreen` for operations that require company-wide table directory access.

### Input

Use `validateParams`, `validateSearchParams` and `validateBody` with explicit schemas.

- Validate UUIDs and current version timestamps.
- Reject unknown mutation fields and conflicting evidence.
- Use currency-valid decimal strings for money.
- Use exact integer strings for quantity numerators and denominators.
- Reject duplicated part numbers, duplicated source assignments within a part and unsupported modes.
- Derive tenant, branch, customer, price, discount, tax and original tip from authorized stored data.
- Reject mismatched supplied foreign keys before storing or using them.

### Command identity

Require a valid UUID `Idempotency-Key` on new split mutations.

Use the existing station 1.10 helpers. Preserve existing compatibility for unrelated callers.

Proposed command scopes:

| Operation | Scope |
|---|---|
| Confirm or replace | `restaurant.split.save` |
| Undo | `restaurant.split.undo` |
| Merge unpaid | `restaurant.split.merge` |
| Re-split unpaid | `restaurant.split.resplit` |
| Protect external collection | `restaurant.split.protect` |
| Resolve verified failure | `restaurant.split.resolve` |

Hash the method, route identity, order ID, command and complete validated request. Include the expected version and ordered allocations.

Store the operation branch. Recheck current membership and permission before replay.

An authorized exact replay returns the original successful response with `Idempotent-Replay: true` before applying current version validation.

Changed request evidence under the same key returns 422.

A new command locks the scoped order and compares `expectedUpdatedAt` exactly. Reject earlier and future versions.

A failed command must roll back the reservation and business effects.

## 2. Eligibility

A new split requires:

- Connected authenticated operation.
- Saved restaurant order.
- `orderType = "dine_in"`.
- Valid table assignment and station 5.0 ownership.
- `open` or unpaid `closed` status.
- At least one positive billable line.
- No existing original sale.
- No unresolved financial or applicable offline protection.
- Accepted original amounts and a supported company currency.

Exclude retained zero-quantity history and voided quantities.

Refuse takeaway, delivery, non-restaurant sales and generic held carts.

Existing split recovery does not require creating a new order or reclaiming the table.

## 3. Read current allocation

`GET /api/restaurant-orders/{id}`

Extend the planned authorized detail response.

Example:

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

The detailed allocation also includes:

- Source line identity and accepted item name.
- Modifier-inclusive unit price, modifiers, notes and applicable performers.
- Exact allocated quantity numerator and denominator.
- Original quantity and financial-share label where applicable.
- Gross, allocated discount, included and exclusive tax components.
- Original tip allocation and payable amount.
- Authorized invoice, collection, receivable and return summaries.
- Effective available actions.

Omit concealed payment information. Return `split: null` for an unsplit bill.

Supported split states:

- `unpaid`
- `partly_settled`
- `paid_awaiting_completion`
- `completed`

Pending verification is a separate visible protection. It does not imply that a part was settled.

## 4. Running bills

`GET /api/restaurant-orders?running=true`

Extend station 5.0's running list with:

```json
{
  "splitMode": "item",
  "partCount": 3,
  "settledPartCount": 1,
  "remainingTotal": "6.666",
  "paymentVerificationPending": false,
  "awaitingCompletion": false
}
```

The list contains one row for the restaurant order.

Preserve existing filters, pagination, status behaviour and company boundaries.

Include partly settled and paid-awaiting-completion orders. Exclude completed and cancelled orders according to station 5.0.

A remaining amount of zero does not prove completion. An unsettled zero-value part still requires explicit settlement.

## 5. Preview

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

A retained part may supply its current `id`. Validate its order and unpaid state.

For an inherited remaining fraction, accept the exact source share supplied by the current projection. Require the original numerator and denominator. Reject arbitrary subdivision beyond the permitted item precision.

### Equal request

```json
{
  "action": "preview",
  "expectedUpdatedAt": "2026-12-12T12:01:00.000Z",
  "mode": "equal",
  "partCount": 3
}
```

The server determines all equal line shares.

For an initial split, require at least two non-empty parts and consecutive positive numbers starting at one.

Validate the equal part count against payable minor units. Apply existing request and resource limits. Do not interpret the acceptance sample of ten guests as a product limit.

### Response

200 with the current version and full calculated allocation.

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
  ]
}
```

The actual response includes the line and component detail defined in section 3.

Preview is read-only. It creates no reservation, allocation, financial record, audit mutation or kitchen action.

## 6. Confirm and replace

`POST /api/restaurant-orders/{id}/split`

Use `action: "confirm"` for a new split or `action: "replace"` for a completely unpaid split.

Send the same allocation shape as preview, the exact original version and the displayed component evidence.

For example:

```json
{
  "action": "confirm",
  "expectedUpdatedAt": "2026-12-12T12:01:00.000Z",
  "mode": "equal",
  "partCount": 3,
  "expectedTotal": "10.000",
  "expectedPartTotals": ["3.334", "3.333", "3.333"]
}
```

Rebuild the server projection under lock. Compare all supplied evidence. Reject a stale preview or conflicting amount.

Validate complete source-line coverage before deleting or replacing an existing allocation.

Persist all parts and lines together. Generate stable UUIDs. Preserve the identity of retained parts.

Write the previous and new allocation audit, advance the original order version and complete idempotency in the same transaction.

Return 200 with the complete confirmed restaurant order and split projection.

No sale, payment, receivable, balance transaction, stock movement, GL entry or kitchen mutation is permitted.

## 7. Undo

`POST /api/restaurant-orders/{id}/split`

```json
{
  "action": "undo",
  "expectedUpdatedAt": "2026-12-12T12:02:00.000Z"
}
```

Require a confirmed split without any original part invoice or unresolved attempt.

Remove the current allocation and clear split metadata. Preserve the original restaurant order and all accepted service and financial facts.

Record the full previous allocation in the transactional audit.

Return 200 with the original order, new version and `split: null`.

Require a separate authorized restaurant mutation to change customer, items, price, discount, original tip, service type or table.

## 8. Merge and re-split unpaid parts

Q4 is pending owner, working default A.

`POST /api/restaurant-orders/{id}/split`

### Merge request

```json
{
  "action": "merge_unpaid",
  "expectedUpdatedAt": "2026-12-12T12:08:00.000Z"
}
```

Require:

- `manageSales` and the ordinary split permissions.
- At least one settled part.
- At least two unpaid parts for a merge.
- No unresolved attempt.
- A current confirmed order version.

Merge every unpaid part. Never accept a client-selected subset containing a paid part.

Sum exact quantities, remaining posting ticks, costs and financial components.

Preserve issued invoices and their snapshots. Return the full current split with one `remaining` allocation.

### Re-split request

```json
{
  "action": "resplit_unpaid",
  "expectedUpdatedAt": "2026-12-12T12:09:00.000Z",
  "mode": "equal",
  "partCount": 2,
  "expectedTotal": "6.666",
  "expectedPartTotals": ["3.333", "3.333"]
}
```

Require the current merged remaining allocation.

Use the same allocation validation and preview behaviour against the residual input.

Preserve every paid part and its number. Allocate replacement numbers deterministically from available positions.

Return 200 with the current complete projection.

Audit merge and re-split independently.

If Q4 changes to a full freeze, reject both operations through the same transition rule. Keep all other storage and settlement behaviour.

## 9. Mutation guards

Apply the same locked state check to:

- Restaurant header updates and cancellation.
- Item addition, modification and removal.
- Restaurant deletion.
- POS whole-bill checkout.
- Orders whole-bill completion.
- Table operations that detach, displace or combine the active bill.
- Generic Hold and Recall.
- Offline restaurant intake and synchronization.

For a confirmed unpaid split, require undo before changing the underlying order.

After the first settlement, refuse underlying financial changes, new items, cancellation, table or bill merging and whole-bill payment.

Preserve permitted kitchen preparation progress. Billing allocation changes never invoke send, cancellation, withdrawal, serving or departure operations.

An explicit authorized kitchen send before settlement continues to follow station 5.0. It must use the current order version and respect payment protection.

## 10. Errors

Return a localized client mapping for each stable error code. Preserve the existing validation envelope where required.

| HTTP | Proposed reason | Behaviour |
|---|---|---|
| 400 | `INVALID_SPLIT` | Invalid shape, mode, number or missing command evidence. |
| 400 | `INVALID_ALLOCATION` | Missing, excessive, duplicated, voided or invalid quantity. |
| 400 | `EMPTY_PART` | A part contains no positive source share. |
| 400 | `INSUFFICIENT_MINOR_UNITS` | Equal part count exceeds payable minor units. |
| 400 | `BILL_TOTAL_MISMATCH` | Contradictory supplied financial evidence. |
| 401 | Existing authentication error | Sign in again. Preserve unresolved attempts. |
| 403 | `FORBIDDEN` | Missing effective authority. |
| 404 | `NOT_FOUND` | Missing or concealed order, line or supplied reference. |
| 409 | `STALE_BILL` | Version mismatch. Return or reload current authorized state. |
| 409 | `SPLIT_REQUIRED` | Whole-bill collection attempted against a confirmed split. |
| 409 | `UNDO_SPLIT_FIRST` | Underlying order change requires unpaid undo. |
| 409 | `SPLIT_FROZEN` | Issued invoice or prohibited transition. |
| 409 | `PAYMENT_VERIFICATION_PENDING` | Conflicting unresolved collection. |
| 422 | Existing idempotency mismatch | Same key with different request evidence. |
| 503 | Existing request-in-progress response | Retry the identical command. |

Return the latest state only when the actor is entitled to see it.

Never disclose foreign order numbers, table labels, monetary values or branch details.

## 11. Live updates and reconnect

Use the existing authorized restaurant order update mechanism.

Publish only after successful commit. Include the original order identity and version. Include the affected part identities only where authorized.

Do not broadcast tender references or unrestricted customer financial details.

Refresh the selected bill, running list and applicable table state through authorized reads.

Use station 5.0's connected reconciliation and full reload schedule. Reopen the exact selected bill after reconnect.

Before enabling collection:

1. Restore the stored checkout attempt.
2. Fetch the current restaurant order and split.
3. Verify any issued invoice and unresolved protection.
4. Resolve the original request outcome.
5. Review conflicts explicitly.

Never queue a split mutation, part payment or part receipt offline.

Reject a conflicting offline unsplit action against a confirmed split through the existing reconciliation path. Preserve the offline evidence and confirmed server allocation.
