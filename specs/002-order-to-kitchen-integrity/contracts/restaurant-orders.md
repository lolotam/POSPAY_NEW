# Restaurant order interface contract

Applies to the restaurant POS, Orders drawer and existing restaurant callers. The [data model](../data-model.md) defines stored fields and quantity equations.

## Common rules

### Access

Resolve `authWithCompany()` and tenant context. Require `manageRestaurantOrders` for restaurant management commands, including correction of submitted quantities and cancellation.

Preserve existing sale permissions separately. `createSales` alone grants no restaurant-management action. `voidSales` is not required for an unpaid sent-item withdrawal.

Resolve the actual tenant user through the existing authentication helpers. Derive the branch from the validated opening or existing `findOpenShiftOfCashier` and `resolveBranch` fallback. Use `restaurantOrderInsert`, `scopeOf`, `branchFilter`, `visibleRow`, `assertRowFoundInScope` and `requireBranchAccess`.

Use `requireCompanyScreen` for browsing and assigning unassigned restaurant tables. A scoped user can recover existing visible restaurant orders without opening the company table directory.

Validate every customer, table, menu item, modifier, staff member, opening and child reference. Reject mismatched ancestry inside the same tenant as well as foreign associations.

### Validation

Use `validateParams`, `validateSearchParams` and `validateBody`.

Use `{ keepNulls: true }` for explicitly permitted field clearing. The existing preprocessing otherwise removes empty strings and null values.

Use exact decimal text for new monetary values. Validate currency, precision and storage range. Keep the existing payment schema's pre-existing numeric behaviour within the payments-owned boundary.

Pass the authenticated tenant ID through tax template resolution and all modifier and pricing joins.

### Version and retry

Use station 1.10 `Idempotency-Key` UUIDs for new restaurant commands. The new POS and drawer callers always send a key. Preserve established compatibility on unrelated existing operations.

Scope the server reservation to tenant, operation and key. Include the authenticated actor, membership, route resources and complete normalized request hash. Store the actual operation branch.

Use `parseIdempotencyKey`, `resolveMembership`, `hashRequest` and `runIdempotentWrite`. A handler failure must abort its reservation and all writes.

Require `expectedUpdatedAt` for changes to an existing bill, including send, assignment, correction, close, cancellation and new settlement. Verify exact equality under lock.

An authorized replay precedes the version comparison. Return `Idempotent-Replay: true` with the original successful result. Do not publish another event.

### Client attempt lifecycle

Extend `src/lib/pos/checkout-intent.ts`. Preserve its existing sale and return records and storage prefixes.

Store the following for a restaurant attempt.

| Field | Rule |
| --- | --- |
| Tenant and user | Existing authenticated storage scope. |
| Operation | Create, edit, send, cancellation, completion or kitchen command. |
| Bill identity | Accepted order UUID. Use the creation intent identity before the first successful response. |
| Method | Original POST, PUT or DELETE. Existing records without a method retain POST. |
| Endpoint | Original route with its resource IDs. |
| Body | Exact original request, including version and affected quantities. |
| Key | Original station 1.10 UUID. |
| Attempt state | Existing sending, unknown and conflict handling. |

Use a bill-specific storage identity for restaurant commands. Serialize conflicting operations on the same bill, including payment. Two different bills retain independent attempts.

A rapid second addition waits for the accepted first result. Construct its request with the latest confirmed order ID and version. Do not replace an unknown first request or combine it with a later edit.

A successful creation transfers subsequent work to its returned bill identity. It cannot silently create another first order.

Validate successful responses by operation.

| Operation | Successful response requirement |
| --- | --- |
| Order creation or update | Readable confirmed order ID and version. |
| Line change or removal | Confirmed order and the applicable changed line or terminal result. |
| Non-empty send | Confirmed order, a batch ID and positive `sentQuantity`. |
| Empty send | Confirmed order, `batch: null` and `sentQuantity: 0`. |
| Sale | Existing valid top-level sale ID. |
| Completion | Confirmed order and its verified sale association. |
| Bulk kitchen action | Confirmed ticket and internally consistent per-line outcomes. A partial result resolves the attempt. |
| Bump or acknowledgement | Confirmed target identity and departure or acknowledgement state. |

A 2xx response with the wrong shape is unknown. Retain the original attempt. An empty send is a successful no-op. It must never remain pending because it lacks a top-level sale ID.

A stop, reload or reconnect must recover the original method, endpoint, body and key. Do not automatically rebuild an unknown request from the current screen.

### Errors

| HTTP | Meaning | Client action |
| --- | --- | --- |
| 400 | Invalid quantity, body, reason, selection, version or amount | Show the localized failure and preserve confirmed state. |
| 401 | Authentication unavailable | Retain unresolved attempts for the original user. |
| 403 | Permission or scope refusal | Show the refusal. Do not replay under another identity. |
| 404 | Missing or concealed resource | Show unavailable without disclosing another order, table or branch. |
| 409 | Stale bill, disputed ownership, incompatible state or existing invoice | Refresh the authorized state. Review before a new change. |
| 415 | Incorrect content type | Reject before mutation. |
| 422 | Existing key reused for another request | Stop the conflicting attempt and inspect confirmed state. |
| 503 | Request in progress | Retry the original request. |
| 5xx, connection loss or unreadable success | Outcome may be unknown | Preserve the exact attempt. Do not claim success. |

Return `currentOrder` on a stale conflict only when the caller can read it. A concealed resource never returns a conflicting order ID.

### Confirmed order response

Preserve existing top-level identifiers. Extend the order projection used by the current callers.

| Field | Meaning |
| --- | --- |
| `id`, `orderNo`, `orderType`, `status`, `updatedAt` | Confirmed identity and version. |
| `tableId`, `table` | Optional authorized table identity and label. |
| `serverId`, `serverName` | Optional assigned server. |
| `customerId`, `customer` | Applicable authorized customer. |
| `items` | Positive billable lines. |
| `items[].id`, `itemId`, `itemName` | Stable order line and accepted item identity. |
| `items[].quantity`, `sentQuantity`, `unsentQuantity`, `voidedQuantity` | Confirmed quantity projection. |
| `items[].unitPrice`, `lineTotal`, `modifiers`, `notes` | Stored ring-time price, amount and instructions. |
| `items[].performers` | Accepted user IDs and basis-point shares where applicable. |
| `subtotal`, `taxAmount`, `taxBreakdown`, `tipAmount`, `deliveryFee`, `total` | Accepted financial values under existing policies. |
| `discountType`, `discountValue`, `discountAmount`, `discountReason` | Confirmed header discount when present. |
| `kitchenOrders` | Authorized batch identities, sequence and confirmed preparation summaries. |
| `hasSent`, `unsentQuantity` | First-send boundary and outstanding quantity. |
| `paid`, `saleId` | Verified financial state and authorized sale reference. |

Preserve delivery details and existing supported adjustments. The kitchen receives its separate limited projection.

## Create a bill with its first items

`POST /api/restaurant-orders`

**Permission.** `manageRestaurantOrders`. A new table claim additionally requires company-level table access.

**Request.** Existing creation fields, including `orderType`, optional `tableId`, `customerId`, `customerCount`, `posOpeningEntryId` and delivery fields. Include the first billable items.

Example:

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

**Validation.** Require at least one positive item. Allow `dine_in` without a table. Allow `delivery` without address, phone or fee. Reject an inapplicable table assignment on a non-dine-in bill.

Resolve the server branch, order counter, customer, server, items, modifier selections, accepted prices and performers within tenant context.

Claim an eligible table in the same transaction. The Orders creation form and waitstaff flow must collect an initial billable item before committing the order.

**Response.** 200 with the confirmed order. All items are unsent. `kitchenOrders` is empty.

**Errors.** Common errors. Competing ownership returns 409. Offer an existing order only when visible. Preserve the unsuccessful operator's entered items. A failed creation leaves no order, initial lines, counter change or occupancy.

**Idempotency.** One creation intent covers the whole transaction. Retry an unknown outcome using its original request.

**Realtime.** One branch-scoped `restaurant-order` creation after commit. Publish a company-authorized table update when claimed. No kitchen event.

## List and reopen running bills

`GET /api/restaurant-orders`

`GET /api/restaurant-orders/{id}`

Use the existing order list with an explicit running-bills filter. Continue to support existing `tableId`, `orderType`, pagination and status filters.

Example requests:

```text
GET /api/restaurant-orders?running=true&page=1&pageSize=20
GET /api/restaurant-orders?running=true&orderType=takeaway&page=1&pageSize=20
GET /api/restaurant-orders?running=true&tableId=10000000-0000-4000-8000-000000000007
```

**Permission.** Authorized restaurant read access. Order management and payment controls require their own existing permissions.

**Scope.** Apply the tenant and authorized branch predicates before counting or paginating. The running-bills picker must not depend on the company-only table directory.

**Response.** Existing paginated list shape containing the visible running orders. Include order number, service type, optional table, assigned server, customer when available, totals, sent and held quantities, version and payment state.

Include:

- Open dine-in bills with an assigned table.
- Open dine-in bills without a table.
- Open takeaway and delivery bills.
- Closed unpaid bills available for settlement.
- Paid orders awaiting completion as recovery-only entries.

Exclude cancelled and fully completed bills from the running list.

Detail returns the complete confirmed order. The caller must use its original IDs. Reopening is a read and creates no new submission.

**Errors.** Common read failures. An empty lookup reveals no concealed bill. A stale table selection refreshes the authorized state before claim or switch.

**Idempotency.** Read only.

**Realtime.** Subscribe to authorized restaurant and kitchen events. Refresh the selected bill and the running list on relevant changes, on reconnect and every 15 seconds while connected.

### POS switching and Hold

The running-bills picker replaces generic Recall for restaurant bills. Hide Hold whenever `restaurantOrderId` is attached. Guard the underlying Hold handler and shortcuts.

A pending first save cannot become an unrelated generic hold. An existing attached restaurant order cannot be cleared to create a detached generic sale.

Opening another bill requires a deliberate switch when an unrelated cart exists. Preserve already saved bills and unresolved attempts. Do not silently merge, discard or replace them.

Company-level users may select an occupied table through `TableSelector`. Resolve its order through the scoped running list and detail. A branch-scoped user uses the same running-bill data without gaining directory access.

An open unassigned dine-in bill is restored with the table control available to authorized company-level users. A closed unpaid bill opens for payment. A paid pending-completion order offers recovery only.

## Update order details and adjustments

`PUT /api/restaurant-orders/{id}`

**Permission.** `manageRestaurantOrders`. Preserve existing profile authorization for adjustments. Applying or changing a table requires company-level table access.

**Request.** `expectedUpdatedAt` and changed fields. Supported existing operations include order type, table, customer, tip, discount input and delivery information.

Explicit null clears a permitted optional field. A type change away from dine-in releases the old table automatically.

**Validation.** Lock the scoped order. Require an open, unpaid bill for financial edits. Preserve the first-send boundary on type and table. Validate every supplied reference.

An open unsent dine-in bill may receive a table after reload. Attach its existing lines without changing their IDs, ring-time prices or instructions.

**Response.** 200 with the confirmed order and a new version.

**Errors.** 409 for stale version, paid state, conflicting table or a locked type/table. A failed assignment leaves the prior bill and ownership unchanged.

**Idempotency.** One exact intent per confirmed change.

**Realtime.** Restaurant-order update and actual table changes after commit. No submission event.

## Update delivery operations

`PUT /api/restaurant-orders/{id}`

**Permission.** Existing `manageRestaurantOrders` and branch access.

**Request.** A separate validated delivery operation carrying `expectedUpdatedAt`, `deliveryStatus` and applicable `driverName`, `driverPhone` or `estimatedDeliveryTime`.

Support the existing screen's progression from pending to dispatched, dispatched to in-transit, then delivered or failed. Apply current dispatch field requirements. Set actual delivery time server-side on delivery.

**Validation.** Require an authorized delivery order and valid prior status. Allow operational progression after payment or restaurant completion. Reject cancelled orders and mixed requests carrying financial, table, customer, item, fee or cancellation changes.

**Response.** 200 with confirmed delivery status and operational fields. Preserve the order total, sale association and kitchen state.

**Errors.** 400 for invalid fields or progression. 409 for stale or contradictory state. Common scope errors apply.

**Idempotency.** Repeat the original operation without creating another delivery transition or resetting the original delivery time.

**Realtime.** One restaurant-order update after a confirmed operational change. No new sale or kitchen submission.

## Add a line

`POST /api/restaurant-orders/{id}/items`

**Permission.** `manageRestaurantOrders`.

**Request.** Required `expectedUpdatedAt`, item identity, positive integer `quantity`, price input, selected modifier IDs and optional `notes` and `performers`.

**Validation.** Require an open unpaid visible order. Resolve the item, modifier membership and current applicable profile. Validate and store accepted prices once. Validate performer shares through the existing staff and performer rules.

**Response.** 200 with the confirmed bill and stable new line ID. Preserve any compatible existing response keys needed by current callers.

**Errors.** Common errors. An absent kitchen header is valid. A failed addition leaves the original version and totals unchanged.

**Idempotency.** One intent per intentional addition. Serialize rapid additions and use the latest confirmed version for the next request.

**Realtime.** Restaurant-order update only.

## Change quantity, price or performers

`PUT /api/restaurant-orders/{id}/items/{itemId}`

The path `itemId` identifies the restaurant order line.

**Permission.** `manageRestaurantOrders` and applicable existing profile or staff authorization.

**Request.** Required `expectedUpdatedAt` and the intended quantity, price or performer change. Include a listed `cancellationReason` if the quantity change withdraws submitted units.

Example:

```json
{
  "expectedUpdatedAt": "2026-12-12T16:30:01.125Z",
  "quantity": 1,
  "cancellationReason": "Wrong order"
}
```

**Processing.**

1. Lock the visible parent and verify its exact version.
2. Require the child to belong to that order and tenant.
3. Calculate confirmed submitted and outstanding quantities.
4. Preserve ring-time price for a quantity-only change.
5. Consume held units first for a reduction. Withdraw any additional reduction from the newest submissions.
6. Validate any explicit price override or performer assignment under the current applicable rules.
7. Stamp the actual voiding user, current opening when available and the approved reason for submitted withdrawals.
8. Recalculate the bill and commit the complete change.

An increase does not modify existing kitchen allocations. A price or performer change alone does not create preparation work.

Do not accept a preparation `status` field through this financial mutation endpoint.

**Response.** 200 with the confirmed order, affected line IDs and created withdrawal IDs.

**Errors.** Common errors. Reject missing or invalid reasons, invalid shares, impossible quantities, foreign references and paid bills.

**Idempotency.** The reservation covers every withdrawal allocation. A retry cannot remove another unit.

**Realtime.** Restaurant-order update. Notify each changed kitchen batch and outstanding notices. No new submission.

## Replace preparation instructions

`PUT /api/restaurant-orders/{id}/items/{itemId}`

**Permission.** `manageRestaurantOrders`. Q2 applies to every selected submitted unit.

**Request.** Required `expectedUpdatedAt`, `affectedQuantity`, `affectedSentQuantity` and changed `modifiers` or `notes`. Include the active listed `cancellationReason` when `affectedSentQuantity` is positive.

Example for replacing one already submitted burger while three held burgers remain:

```json
{
  "expectedUpdatedAt": "2026-12-12T16:32:10.450Z",
  "affectedQuantity": 1,
  "affectedSentQuantity": 1,
  "modifiers": [
    {
      "id": "10000000-0000-4000-8000-000000000002"
    }
  ],
  "cancellationReason": "Wrong order"
}
```

**Validation.** Require a positive affected quantity. The sent portion cannot exceed either the affected or currently submitted quantity. The remaining affected portion cannot exceed the current held quantity.

Do not combine an ambiguous absolute quantity change with an instruction replacement.

**Processing.**

- Allocate the selected submitted quantity against the newest original batches first.
- Withdraw only that submitted portion.
- Remove the selected held portion without a kitchen notice.
- Preserve unaffected units, identity, price and preparation status.
- Create the replacement with a distinct ID and entirely unsent quantity.
- Reuse the original accepted price for a note-only change.
- Validate an altered modifier selection and store its accepted price at edit time.
- Inherit the original authorized performer shares.
- Keep the original line as history when no billable unit remains.
- An entirely held line edited in full may retain its existing identity.

**Response.** 200 with the confirmed order, original line ID, replacement line ID when split, and withdrawal IDs. Return the new confirmed version.

**Errors.** 400 for an impossible selection or omitted affected quantity. 409 for a stale or paid order. Any failure rolls back the entire split and withdrawal.

**Idempotency.** One correction ID and one reservation cover all allocations and the replacement. A repeated request cannot create a second replacement.

**Realtime.** Restaurant-order update and updates for the original affected kitchen batches. The replacement waits for a later explicit or settlement submission.

## Remove a line

`DELETE /api/restaurant-orders/{id}/items/{itemId}`

**Permission.** `manageRestaurantOrders`.

**Request.** Validated JSON with `expectedUpdatedAt` and the listed `cancellationReason` when the line contains submitted units.

**Processing.** Remove held units, retract all remaining submitted units and retain historical associations. Recalculate the confirmed bill.

Removing its final billable quantity terminates the empty bill and releases its owned table. No sale, zero-value payment or empty kitchen batch is created.

**Response.** 200 with the confirmed bill or terminal result and affected withdrawal IDs.

**Errors.** Same as quantity change.

**Idempotency.** The original removal replays successfully even when the line is no longer billable.

**Realtime.** Update the order, affected kitchen batches and table when released.

The existing order-header DELETE remains restricted to previously empty open records without retained history. It must never cascade through a real bill's submission or withdrawal history.

## Send all outstanding quantities

`POST /api/restaurant-orders/{id}/send`

**Permission.** `manageRestaurantOrders`.

**Request.**

```json
{
  "expectedUpdatedAt": "2026-12-12T16:31:02.250Z"
}
```

The client sends no selective line list, quantity, price or batch number.

**Validation.** Require a visible open unpaid order. Dine-in requires a table. Lock the parent and calculate all outstanding quantities. Validate ancestry before inserting any allocation.

**Response.** 200 with `order`, `batch` and `sentQuantity`.

A non-empty `batch` includes `id`, `batchNo`, `restaurantOrderId`, `createdAt` and its submitted lines.

An empty send returns `batch: null` and `sentQuantity: 0`. The client completes the attempt and indicates that there is nothing new to send. No submission-success message appears.

**Errors.** Missing dine-in table returns 400. A conflicting version returns 409. Failure during insertion rolls back the whole batch. The affected units remain unsent.

**Idempotency.** An identical retry returns the original response. Two different keys targeting the same version serialize on the parent. At most one creates the outstanding submission.

**Realtime.** One branch-scoped `kitchen-order` creation for the committed batch and one restaurant-order update. The batch identity resolves to its submitted instructions. Empty sends, failures and replays emit no creation.

## Close and cancel

`PUT /api/restaurant-orders/{id}`

**Permission.** `manageRestaurantOrders`.

**Request.** `expectedUpdatedAt` and `status: "closed"` or `status: "cancelled"`. Cancellation includes the existing reason. Validate the active listed reason for submitted withdrawals.

**Close.** Require a non-empty open unpaid order and a dine-in table where applicable. Return the closed unpaid order. Preserve active kitchen work and unsent quantities. Do not take payment.

An unassigned dine-in close is refused. The bill remains open and can receive a table or change service type before its first send.

**Cancel.** Retract every remaining submitted quantity. Exclude earlier withdrawals. Preserve served history and outstanding notices. Use one correction ID across affected lines. Release only the owned table. Create no sale.

**Response.** 200 with the confirmed order and applicable withdrawal IDs.

**Errors.** Refuse stale versions, invalid transitions, missing reasons, paid orders and completed orders.

**Idempotency.** A repeated cancellation cannot create another withdrawal or release a newer bill's table.

**Realtime.** Update the restaurant order and affected kitchen batches. Publish an actual table change after commit.

Payment and linked completion are defined in [settlement-and-reporting.md](settlement-and-reporting.md).
