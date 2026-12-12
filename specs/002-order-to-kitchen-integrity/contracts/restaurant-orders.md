# Restaurant order interface contract

Applies to the POS, Orders drawer and existing restaurant callers. The [data model](../data-model.md) defines the persisted fields and quantity equations.

## Common rules

### Access

Resolve `authWithCompany()` and tenant context. Use `requirePermission(session, 'manageRestaurantOrders')` for restaurant management actions, including sent-item corrections and cancellation.

A sale permission alone grants no restaurant-management action. A restaurant-management permission alone grants no additional financial permission.

Resolve the tenant user through the existing authentication helpers. Derive order branch from the validated opening or the existing `findOpenShiftOfCashier` and `resolveBranch` fallback. Use `restaurantOrderInsert`, `scopeOf`, `branchFilter`, `visibleRow`, `assertRowFoundInScope` and `requireBranchAccess` as applicable.

Validate customer, table, assigned staff, menu item, modifier, opening and child references before use. Reject a child that belongs to another order, even inside the same tenant.

### Validation

Use `validateParams`, `validateSearchParams` and `validateBody`. Use `{ keepNulls: true }` for explicit field clearing where needed. The default preprocessing strips empty strings and null values.

Use decimal text for new monetary inputs and outputs. Validate scale and range in the tenant currency. Existing accepted numeric request shapes may be normalized at their boundary. Reject precision loss.

### Version and retry

All new restaurant commands use `Idempotency-Key` with the existing UUID format. The POS and Orders drawer must send it. Preserve station 1.10's established compatibility for existing unkeyed endpoints where applicable. No new client relies on an unkeyed mutation.

The request fingerprint includes the operation, route IDs and complete validated body, including `expectedUpdatedAt`.

Use `parseIdempotencyKey`, `resolveMembership`, `hashRequest` and `runIdempotentWrite` inside the tenant transaction. Supply current scope, operation branch and resource ID. Recheck current permission before replay.

Persist the exact request through the extended `checkout-intent.ts` client. Keep pending sale and return attempts intact. Do not reuse an unresolved action for a different bill.

The server returns `Idempotent-Replay: true` with the original successful response. A replay performs no new mutation, notification or audit insertion.

A successful replay may describe an older confirmed result. Refresh its order before replacing a newer local view.

### Errors

| HTTP | Meaning | Client action |
| --- | --- | --- |
| 400 | Invalid body, missing version, invalid item, reason, modifier or amount | Show the localized failure. Preserve the last confirmed bill. |
| 401 | Session unavailable | Retain an unresolved attempt and resume after authentication. |
| 403 | Permission or scope refusal | Show the refusal. Do not retry under another identity. Preserve unknown outcomes under the original identity. |
| 404 | Missing or concealed resource | Show unavailable. Disclose no foreign order or table information. |
| 409 | Stale order, inappropriate state, disputed table ownership or already invoiced | Refresh the authorized state. Require review before a new action. |
| 415 | Incorrect content type | Reject before mutation. |
| 422 | Existing idempotency key with different request | Stop the attempt. Inspect the confirmed state before creating a new intent. |
| 503 | Existing request still in progress | Retry the original method, key and body. |
| 5xx or unreadable success | Outcome may be unknown | Retain the original attempt and recover it. Never claim success. |

A stale response may contain `currentOrder` only when the caller is authorized to read it. A scoped 404 never contains a conflicting bill ID.

### Confirmed order response

Order reads and accepted bill mutations return the current order with its existing top-level identifiers. Add the following projection to the existing response.

| Field | Meaning |
| --- | --- |
| `id`, `orderNo`, `orderType`, `status`, `updatedAt` | Confirmed bill identity and version. |
| `tableId`, `table` | Optional authorized table identity and display name. |
| `serverId`, `serverName` | Optional assigned server. |
| `customerId`, `customer` | Validated customer when present. |
| `items` | Positive billable lines only. |
| `items[].id`, `itemId`, `itemName` | Stable line ID and accepted item identity. |
| `items[].quantity`, `sentQuantity`, `unsentQuantity`, `voidedQuantity` | Current quantity projection. |
| `items[].unitPrice`, `lineTotal`, `modifiers`, `notes` | Accepted price, line amount and instructions. |
| `subtotal`, `taxAmount`, `taxBreakdown`, `tipAmount`, `deliveryFee`, `total` | Confirmed monetary values. |
| `discountType`, `discountValue`, `discountAmount`, `discountReason` | Confirmed header adjustment when present. |
| `kitchenOrders` | Batch identities, sequence numbers and confirmed preparation summaries. |
| `hasSent`, `unsentQuantity` | Whether table/type are fixed and how many units remain to send. |
| `paid`, `saleId` | Verified paid state and authorized sale reference. |

Keep delivery details and other applicable accepted fields. Do not include a sale's tenders or a customer's private details in a kitchen projection.

## Create the first billable item

`POST /api/restaurant-orders`

**Permission.** `manageRestaurantOrders`.

**Request.** Existing creation fields, including `orderType`, optional `tableId`, `customerId`, `customerCount`, `posOpeningEntryId` and optional delivery fields. Include the first item in `items`.

Example request:

```json
{
  "orderType": "takeaway",
  "items": [
    {
      "itemId": "10000000-0000-4000-8000-000000000001",
      "quantity": 1,
      "unitPrice": "3.500",
      "modifiers": []
    }
  ]
}
```

**Validation.** At least one positive billable item. Validate the entire request before creating a visible order. Dine-in may omit its table. Delivery may omit address, phone and fee. A takeaway or delivery order cannot retain a dine-in table.

Use the existing order number counter inside the transaction. Resolve the customer, server assignment, menu item and modifiers inside the tenant. Check the branch and table ownership before occupation.

The Orders create form and waitstaff entry flow must collect the first item before committing the order. Preserve their intended ability to start a bill. Do not leave an empty persisted order when the operator dismisses the flow.

**Response.** 200 with the confirmed order. The new lines are unsent. `kitchenOrders` is empty. No kitchen row exists.

**Errors.** Common errors. An unavailable or competing table returns 409. Offer the visible existing order only when authorized. Keep entered items recoverable. A failed creation leaves no order, item or occupancy.

**Idempotency.** One creation intent covers order, counter, initial lines and table claim. An unknown result retries the same request.

**Realtime.** One branch-scoped `restaurant-order` created event after commit. Publish the table change if claimed. No kitchen event.

## Read and reopen a running bill

`GET /api/restaurant-orders?tableId={id}&status=open`

`GET /api/restaurant-orders?tableId={id}&status=closed`

`GET /api/restaurant-orders/{id}`

Use the existing list filters for the running-order lookup. The UI can obtain running occupied-table identities from the scoped order list and then read the selected order by ID.

**Permission.** Existing authorized restaurant read access. Require the applicable restaurant and sale actions before enabling modification or settlement.

**Request.** A validated table filter or order UUID. No client-supplied branch override.

**Response.** Existing paginated list shape or the confirmed order detail. Include running status and paid state. A closed unpaid bill is available for settlement. A paid pending-completion bill offers recovery only.

For two users viewing one branch, both devices must receive the same stable order and line IDs.

**Errors.** Common read errors. No visible active order returns an empty list. A concealed detail returns 404. Ambiguous existing ownership must be surfaced as a conflict without combining orders.

**Idempotency.** Read only. Opening a bill creates no order or ticket.

**Realtime.** None emitted by the read. Subscribe to restaurant and kitchen changes. Refresh the selected bill by ID and the scoped list when availability changes.

The switch flow must require an explicit choice before leaving a different cart. Preserve any confirmed order. Do not silently merge carts, discard a failed first save or overwrite a pending checkout.

## Update order details, assignment or adjustments

`PUT /api/restaurant-orders/{id}`

**Permission.** `manageRestaurantOrders`. Preserve existing profile restrictions on discounts and prices.

**Request.** Required `expectedUpdatedAt` and the changed fields. Supported changes include `orderType`, `tableId`, customer, tip, discount inputs and existing delivery information.

An explicit null clears a permitted optional field. A type change away from dine-in clears the table automatically.

**Validation.** Lock the scoped order. Reject a paid, terminal or stale bill. Check the first-send boundary for table and type changes. A financial edit requires an open unpaid order. Preserve the existing independent delivery-status workflow.

Bind an existing unassigned bill to a table in the same write. Validate its ownership and applicable server. Preserve the order number, lines, prices and instructions.

**Response.** 200 with the confirmed order and a newer version.

**Errors.** 409 for stale state, competing table or locked type/table. A failed claim leaves the prior assignment and bill unchanged. A malformed or unauthorized adjustment is refused.

**Idempotency.** One intent per confirmed change. Replaying a table change cannot release its newer owner.

**Realtime.** One order update. Publish changes for tables actually claimed or released. No submission event.

## Add a line

`POST /api/restaurant-orders/{id}/items`

**Permission.** `manageRestaurantOrders`.

**Request.** Required `expectedUpdatedAt`, item identity, positive integer `quantity`, accepted price input, selected modifier IDs and optional `notes`. Preserve the existing item name field where supplied. Resolve the authoritative name on the server.

**Validation.** The order is open, unpaid and visible. Resolve the item and modifier selections through the tenant catalogue. Apply the same profile and exact money rules as the first item.

**Response.** 200 with the confirmed order and the new line identity. Preserve any existing response keys used by current callers while migrating them to the full confirmed bill.

**Errors.** Common errors. A missing kitchen order is no longer an error. A failed addition leaves the existing order version, quantities and totals unchanged.

**Idempotency.** One intent per addition. Two intentional additions use different keys. A retry of the first addition returns its original result.

**Realtime.** Restaurant order updated. No kitchen creation or update.

## Change a line

`PUT /api/restaurant-orders/{id}/items/{itemId}`

The path `itemId` is the restaurant order item UUID. It is distinct from the catalogue item UUID.

**Permission.** `manageRestaurantOrders`. Preserve authorized POS price overrides and discount controls.

**Request.** Required `expectedUpdatedAt` with a new absolute quantity, modifier selection, note or authorized price change. Include `cancellationReason` when the operation affects sent units.

Example request:

```json
{
  "expectedUpdatedAt": "2026-12-12T16:30:01.125Z",
  "quantity": 1,
  "cancellationReason": "Wrong order"
}
```

**Validation.**

1. Lock the visible parent and verify the version before its child.
2. Require the line to belong to that order and tenant.
3. Derive submitted and outstanding quantities from the locked allocations.
4. Increase the billable quantity without resending earlier work.
5. For a reduction, consume unsent units first. Retract the remaining reduction newest batch first.
6. For an instruction replacement, preserve unaffected quantities. Retract the affected sent instructions and create the corrected quantity as unsent.
7. Validate the active listed reason whenever a sent unit is withdrawn.
8. Recalculate the complete bill. Persist all changes together.

Do not accept a general preparation `status` change through this financial edit endpoint. Route existing kitchen preparation consumers through the kitchen contract.

**Response.** 200 with the confirmed bill, affected line IDs and any created retraction IDs. A replacement returns the new line ID.

**Errors.** Common errors. A missing or invalid listed reason refuses the entire correction. An invalid quantity and inconsistent allocation refuse the write. A paid bill returns 409.

**Idempotency.** The original request covers all allocations and replacement lines. A replay cannot withdraw another unit or create another replacement.

**Realtime.** One order update. Publish a kitchen update for each changed batch and refresh the outstanding notices. Do not create a kitchen submission.

## Remove a line

`DELETE /api/restaurant-orders/{id}/items/{itemId}`

**Permission.** `manageRestaurantOrders`.

**Request.** Validated JSON body with `expectedUpdatedAt` and a listed `cancellationReason` when the line has sent units. Update the existing drawer and waitstaff DELETE callers to provide the body.

**Response.** 200 with the confirmed bill and affected retraction IDs. The line disappears from the billable projection. Its submitted history remains intact.

Removing the last billable unit terminates the empty bill, releases the owned table and returns a terminal result. No sale or zero-value kitchen batch is created. An unsent-only final removal does not require a sent-item reason.

**Errors.** Same as line change.

**Idempotency.** The original removal returns its recorded result even when the line is no longer billable.

**Realtime.** Order update, affected kitchen updates and an actual table-release update after commit.

The existing order-header DELETE remains restricted to previously empty open records without retained history. It must never cascade through submissions or retractions belonging to a real bill.

## Send all outstanding quantities

`POST /api/restaurant-orders/{id}/send`

**Permission.** `manageRestaurantOrders`.

**Request.**

```json
{
  "expectedUpdatedAt": "2026-12-12T16:31:02.250Z"
}
```

The client sends no line selection, price, batch number or quantity.

**Validation.** Require a visible open unpaid bill and a table for dine-in. Lock the order. Load all outstanding quantities once. Validate ancestry and calculation before inserting the header.

**Response.** 200 with `order`, `batch` and `sentQuantity`. A successful `batch` includes `id`, `batchNo`, `restaurantOrderId`, `createdAt` and its submitted lines.

When no outstanding quantity exists, return `batch: null` and `sentQuantity: 0`. The UI communicates that there is nothing new to send. It must not show a submission-success message.

**Errors.** Common errors. Missing dine-in table returns 400 with a stable localized reason. A concurrent action based on an obsolete version returns 409 with the current authorized bill. A failed insert rolls back the entire batch and leaves its units unsent.

**Idempotency.** The same key replays the original batch response. Two different keys for the same version serialize on the parent. At most one can create the original outstanding batch.

**Realtime.** Exactly one branch-scoped `kitchen-order` created notification for the committed batch. Its ID identifies the scoped detail containing the order and submitted line information. One restaurant-order update refreshes the bill. An empty send, failure or replay emits no submission event.

## Close and cancel

`PUT /api/restaurant-orders/{id}`

**Permission.** `manageRestaurantOrders`.

**Request.** `expectedUpdatedAt` and `status: "closed"` or `status: "cancelled"`. Cancellation includes the existing cancellation reason. When outstanding sent quantities exist, the reason must satisfy the approved list rule.

**Close response.** 200 with a closed unpaid bill. No payment, ticket departure or retraction. All outstanding work remains visible. The subsequent completion contract handles any unsent quantity.

**Cancel response.** 200 with the cancelled order, recorded reason and affected retraction IDs. Retract all remaining previously sent units, including served billable units without changing their served history. Exclude previously withdrawn quantities. Remove active kitchen work and release only the owned table. Create no sale.

**Errors.** Common errors. Refuse a paid or completed bill, a stale version, an invalid transition or a missing cancellation reason.

**Idempotency.** One reservation includes every cancellation retraction. A repeated confirmed cancellation cannot create new notices or release a reused table.

**Realtime.** Restaurant-order update. For cancellation, notify affected kitchen work and outstanding notices. Notify a changed table after commit.

Payment and linked completion are defined in [settlement-and-reporting.md](settlement-and-reporting.md).
