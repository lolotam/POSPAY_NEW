# Restaurant order interface contract

Applies to the restaurant POS, Orders drawer and existing restaurant callers.

The [data model](../data-model.md) defines stored fields, exact money and quantity equations.

## Common rules

### Access

Resolve `authWithCompany()` and tenant context.

Require `manageRestaurantOrders` for restaurant management commands, including submitted-item correction and cancellation.

Preserve existing financial permissions separately. `createSales` alone grants no restaurant management action. `voidSales` is unnecessary for an unpaid submitted-item withdrawal.

Resolve the actual tenant user through the existing authentication helpers.

Use the existing creation route's branch resolution.

1. Validate the supplied opening when present.
2. Otherwise look up the actor's opening with `findOpenShiftOfCashier`.
3. Use `resolveBranch` with the applicable shift or existing default fallback.
4. Obtain the branch identity and call `requireBranchAccess`.
5. Pass the resolved branch to `restaurantOrderInsert` when constructing the typed insert.

Use `scopeOf`, `branchFilter`, `visibleRow` and `assertRowFoundInScope` as applicable.

Require `requireCompanyScreen` for available or reserved table discovery and assignment. Scoped users may recover visible existing bills without access to the company directory.

Validate every customer, table, item, modifier, staff member, opening and child reference. Reject mismatched ancestry within one tenant as well as foreign associations.

### Validation

Use `validateParams`, `validateSearchParams` and `validateBody`.

Use `{ keepNulls: true }` where the operation explicitly supports clearing an optional field.

Use exact decimal text for restaurant monetary values. Validate supported currency, precision and storage range before generic numeric conversion.

Pass the authenticated tenant ID through tax resolution and all modifier and pricing joins.

### Version and retry

Use station 1.10 `Idempotency-Key` UUIDs for restaurant commands.

Scope the reservation to tenant, operation and key. Include the authenticated actor, membership, route resources and complete normalized request hash.

Store the actual operation branch.

Use `parseIdempotencyKey`, `resolveMembership`, `hashRequest` and `runIdempotentWrite`.

Verify current authorization before replay.

An authorized recorded replay precedes the version comparison. Return `Idempotent-Replay: true` with the original successful result. Do not publish another event.

For a new command, lock the parent and compare `expectedUpdatedAt` exactly.

Reject both earlier and future versions.

Advance `updatedAt` monotonically at the precision used in confirmed responses.

A failed transactional operation uses the existing abort mechanism. Never commit a successful reservation for a failed business operation.

### Client attempt lifecycle

Extend `src/lib/pos/checkout-intent.ts`.

| Stored information | Rule |
|---|---|
| Tenant and actor | Existing authenticated storage scope. |
| Operation | Creation, edit, send, cancellation, completion or kitchen command. |
| Bill identity | Accepted order UUID. Use the creation intent identity before the first successful result. |
| Method | Original POST, PUT or DELETE. Existing records without method metadata retain POST. |
| Endpoint | Original resource path. |
| Body | Exact original request, including version and affected quantities. |
| Key | Original station 1.10 UUID. |
| State | Existing sending, unknown and conflict handling. |

Serialize conflicting commands per bill. Preserve independent attempts for different bills.

A rapid second addition waits for the first accepted response. Construct the next request using the returned order ID and version.

Successful creation transfers subsequent work to the returned bill identity.

Validate successful responses by operation.

| Operation | Required result |
|---|---|
| Creation or header edit | Readable confirmed order ID and version. |
| Line edit or removal | Confirmed order with the changed identity or terminal result. |
| Non-empty send | Confirmed order, batch ID and positive `sentQuantity`. |
| Empty send | Confirmed order, `batch: null` and `sentQuantity: 0`. |
| Sale | Existing valid top-level sale ID. |
| Completion | Confirmed order and verified sale association. |
| Individual kitchen action | Confirmed item identity, status and remaining quantity. |
| Bulk kitchen action | Confirmed ticket and consistent per-line results. A partial result resolves the attempt. |
| Bump or acknowledgement | Confirmed target identity and departure or acknowledgement state. |

A reload, interrupted connection or expired session retains the original method, endpoint, body and key.

Never rebuild an unknown request from current screen state. Prevent payment while a conflicting mutation remains unresolved.

### Errors

| HTTP | Meaning | Client action |
|---|---|---|
| 400 | Invalid quantity, reason, selection, version, amount or operation | Show a localized failure and preserve confirmed state. |
| 401 | Authentication unavailable | Retain the unresolved attempt for the original actor. |
| 403 | Permission or scope refusal | Show the refusal. Preserve an unresolved prior attempt without replaying it under another identity. |
| 404 | Missing or concealed resource | Show unavailable without revealing another order or branch. |
| 409 | Stale version, disputed ownership, incompatible state or existing invoice | Refresh authorized state. Review before reapplying. |
| 415 | Incorrect content type | Reject before mutation. |
| 422 | Key reused for a different request | Stop the conflicting attempt and inspect confirmed state. |
| 503 | Original command in progress | Retry the original request. |
| 5xx, connection loss or unreadable success | Outcome may be unknown | Preserve the exact attempt. Do not claim success. |

### Confirmed order response

Preserve existing response identifiers. Extend the order projection.

| Field | Meaning |
|---|---|
| `id`, `orderNo`, `orderType`, `status`, `updatedAt` | Confirmed identity, state and version. |
| `tableId`, `table` | Optional authorized table identity and label. |
| `serverId`, `serverName` | Optional assigned server. |
| `customerId`, `customer` | Applicable authorized customer. |
| `items` | Positive billable restaurant lines. |
| `items[].id`, `itemId`, `itemName` | Stable line identity and accepted item. |
| `items[].quantity`, `sentQuantity`, `unsentQuantity`, `voidedQuantity` | Confirmed quantity projection. |
| `items[].unitPrice`, `lineTotal`, `modifiers`, `notes` | Accepted price, amount and instructions. |
| `items[].performers` | Existing performer shares where applicable. |
| `subtotal`, `taxAmount`, `taxBreakdown`, `tipAmount`, `deliveryFee`, `total` | Server-calculated financial values under existing policies. |
| `discountType`, `discountValue`, `discountAmount`, `discountReason` | Confirmed header discount. |
| `deliveryAddress`, `deliveryPhone`, `deliveryNotes`, `deliveryStatus` | Applicable stored delivery information. |
| `kitchenOrders` | Authorized batch identities, sequence, allocation quantities, confirmed preparation summaries and departure state. |
| `hasSent`, `unsentQuantity` | First-send boundary and outstanding work. |
| `paid`, `saleId` | Verified financial state and authorized sale reference. |

Keep monetary response values exact.

### Table ownership and release

Claim a table only with the first saved billable work or attachment of an existing non-empty unsent order.

The same rule applies to available and reserved tables.

Lock the table before changing its owner. Preserve existing reservation records.

For every release, match tenant, table and `current_order_id`.

Check current `reservations` rows for that tenant and table. Use the current tenant business date.

Restore `reserved` if a pending or confirmed reservation exists. Otherwise restore `available`.

Clear the matching pointer and occupancy time. Preserve a newer owner.

Table administration uses its existing `manageTables` and company-screen checks. Reject conflicting status changes and deactivation while the table has a running owner. Permit existing descriptive and layout edits that preserve ownership.

## Create a bill with its first items

`POST /api/restaurant-orders`

**Permission.** `manageRestaurantOrders`. A table claim additionally requires company-level table access.

**Request.** Existing creation data, including `orderType`, optional `tableId`, `customerId`, `customerCount`, `posOpeningEntryId` and delivery details. Include the first billable items.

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

**Validation.** Require at least one positive item. Permit `dine_in` without a table and `delivery` without address, phone or fee.

Reject a table assignment on a non-dine-in bill.

Resolve the order branch, counter, customer, server, items, modifier selections, accepted prices and performer shares in tenant context.

Claim an eligible available or reserved table inside the same transaction. Selection alone creates no order.

The Orders creation form and waitstaff flow must obtain the first billable item before committing.

**Response.** 200 with the confirmed order. All positive quantities are unsent. `kitchenOrders` is empty.

**Errors.** Common errors. A conflicting claim returns 409. Offer the existing order only when visible. Preserve the unsuccessful operator's input.

**Idempotency.** One creation intent covers the transaction.

**Realtime.** Publish the branch-scoped restaurant-order creation after commit. Publish a company-authorized table update when claimed. No kitchen creation.

## List and reopen running bills

`GET /api/restaurant-orders?running=true`

`GET /api/restaurant-orders/{id}`

Extend the list with an explicit running-bills filter. Preserve existing `tableId`, `orderType`, pagination and status filters.

```text
GET /api/restaurant-orders?running=true&tableId=10000000-0000-4000-8000-000000000007
```

**Permission.** Current authorized restaurant-order access. Apply the management permission to the POS running-bill operation.

**Scope.** Apply tenant and permitted branch predicates before counting and paginating.

The picker does not depend on company-only table discovery.

Include:

- Open non-empty dine-in bills with or without a table.
- Open non-empty takeaway and delivery bills.
- Closed unpaid bills.
- Paid bills awaiting linked completion, with recovery-only controls.

Exclude completed, cancelled and empty historical orders.

**Response.** Preserve the existing paginated list shape. Include order number, service type, optional table and server, customer where applicable, totals, sent and held quantities, version and payment state.

Detail returns the complete confirmed order projection.

**Errors.** Common read errors. Conceal inaccessible orders, counts and assignments.

**Idempotency.** Read only. Reopening never creates another bill or submission.

**Realtime.** Refresh the authorized running list and selected bill on relevant changes, reconnect and the connected 15-second reconciliation.

### POS switching and Hold

Hide Hold whenever `restaurantOrderId` is attached. Guard the underlying handler and keyboard shortcuts.

Block generic Hold during unresolved restaurant creation.

Use Running bills in place of generic restaurant Recall.

Opening another bill requires a deliberate switch when an unrelated cart exists. Preserve unrelated input, saved bills and unresolved attempts.

Company-level users may select an occupied table through `TableSelector`. Resolve the existing order through the scoped list and detail routes.

A branch-scoped operator uses authorized order data without receiving company-directory access.

An open unassigned bill retains the authorized table-assignment control. A closed unpaid bill opens for settlement. A paid pending-completion bill offers recovery only.

### Conflict recovery

A rejected claim or stale command preserves the operator's intended input separately.

Retrieve the latest authorized bill and display its confirmed state.

Allow deliberate reapplication against the current version with a fresh command identity.

Do not automatically merge pending items or replay a changed request.

## Update order details and adjustments

`PUT /api/restaurant-orders/{id}`

**Permission.** `manageRestaurantOrders`. Preserve existing profile authorization for adjustments. Assigning a table requires company-level table access.

**Request.** `expectedUpdatedAt` and the changed fields.

| Field | Rule |
|---|---|
| `orderType` | Change only before the first submission. |
| `tableId` | Attach an eligible table to an open unsent dine-in bill. |
| `customerId` | Validate tenant and applicable customer scope. Permit authorized clearing. |
| `tipAmount` | Exact nonnegative amount under the existing tip policy. |
| `discountType`, `discountValue`, `discountReason` | Validate applicable discount authority, limits and reason. |
| `deliveryAddress`, `deliveryPhone`, `deliveryNotes`, `deliveryFee` | Optional on delivery. Preserve existing fee treatment. |

Explicit null clears an optional field where supported.

A type change away from dine-in releases the old table through FR-035a.

**Processing.**

1. Lock the scoped order.
2. Check exact version and unpaid open state.
3. Validate the changed fields and references.
4. Preserve the first-send restriction on type and table.
5. Recalculate the bill using the accepted lines and updated customer or adjustments.
6. Persist the header, totals and version together.

An open unsent dine-in bill may receive a table after reload without changing line IDs, quantities or instructions.

**Response.** 200 with the confirmed header, positive lines, exact totals and new version.

The POS replaces confirmed customer, tip, discount and delivery details only after success. A failed save retains previous confirmed totals and visible editable input.

**Errors.** 400 for invalid inputs. 409 for stale versions, paid state, conflicting ownership or locked type or table.

**Idempotency.** One original intent per confirmed change.

**Realtime.** Publish the restaurant-order update and actual table changes after commit. No submission event.

## Update delivery operations

`PUT /api/restaurant-orders/{id}`

**Permission.** Existing `manageRestaurantOrders` and branch access.

**Request.** A separate validated operational update carrying `expectedUpdatedAt`, `deliveryStatus` and applicable `driverName`, `driverPhone` or `estimatedDeliveryTime`.

| Current status | Allowed requested status |
|---|---|
| Null or `pending` | `dispatched` |
| `dispatched` | `in_transit` |
| `in_transit` | `delivered`, `failed` |
| `delivered` | None |
| `failed` | None |

Preserve existing dispatch validation. Set actual delivery time server-side when delivery succeeds.

The existing delivery screen exposes no subsequent transition after `failed`.

Permit operational progression after payment or restaurant completion. Reject cancelled orders and mixed requests carrying financial, customer, table, item, fee or cancellation changes.

**Response.** 200 with confirmed delivery status, operational fields and version. Preserve financial and kitchen state.

**Errors.** 400 for invalid fields or transition. 409 for stale or contradictory state.

**Idempotency.** Replaying the original request does not advance a second step or replace the original delivery time.

**Realtime.** Publish the restaurant-order update after a confirmed change. No new payment or kitchen submission.

## Add a line

`POST /api/restaurant-orders/{id}/items`

**Permission.** `manageRestaurantOrders`.

**Request.** Required `expectedUpdatedAt`, item identity, positive integer quantity, price input, selected modifiers and optional notes and performers.

**Validation.** Require an open unpaid visible order.

Resolve item, modifier membership and applicable profile. Validate accepted prices and performer shares through existing staff and performer rules.

Where the POS intentionally increases the same accepted item with identical preparation and price, use its stable line identity and the quantity-change operation. Keep distinct instructions or prices separate.

**Response.** 200 with the confirmed bill and stable new line ID.

**Errors.** Common errors. A missing kitchen header is valid. A failed addition leaves original totals and version unchanged.

**Idempotency.** One intent per deliberate addition. Serialize rapid additions.

**Realtime.** Restaurant-order update only.

## Change quantity, price or performers

`PUT /api/restaurant-orders/{id}/items/{itemId}`

The path `itemId` identifies the accepted restaurant order line.

**Permission.** `manageRestaurantOrders` and applicable profile or staff authorization.

**Request.** Required `expectedUpdatedAt` and the intended absolute quantity, price or performer change.

Include a listed `cancellationReason` when the change withdraws submitted units.

```json
{
  "expectedUpdatedAt": "2026-12-12T16:30:01.125Z",
  "quantity": 1,
  "cancellationReason": "Wrong order"
}
```

**Processing.**

1. Resolve the scoped bill branch before locking when withdrawal is possible.
2. Call `findOpenShiftOfCashier` with the actual actor and bill branch. An absent matching opening is permitted.
3. Lock the visible parent and verify its exact version and branch.
4. Require the child to belong to that order and tenant.
5. Calculate submitted and outstanding quantities.
6. Normalize absolute quantity zero to removal.
7. Preserve accepted prices for quantity-only changes.
8. Consume held units first for reductions. Withdraw additional reductions from newest submitted allocations first.
9. Validate explicit price overrides and performer assignments.
10. Audit an accepted price change on a submitted line with `logActivityTx`.
11. Stamp withdrawal evidence using the accepted price at withdrawal, actual actor, applicable opening and listed reason.
12. Recalculate and commit the complete bill.

The price activity records the order and line identities, actor, exact old and new prices and explicit server confirmation time after locking.

Reject negative quantities.

Require separate confirmed operations for a submitted price change and withdrawal so their ordering and valuation are explicit.

An increase adds held units. A price or performer change alone creates no preparation work.

Reject preparation `status` changes through this financial endpoint.

**Response.** 200 with the confirmed order, affected line identities and created withdrawal IDs.

**Errors.** Reject invalid reasons, unauthorized overrides, invalid shares, impossible quantities, foreign references and paid bills. An activity-log failure rolls back the price change.

**Idempotency.** One reservation covers the entire correction. A retry creates no additional withdrawal or price activity.

**Realtime.** Publish the restaurant-order update and affected kitchen updates. No new submission.

## Replace preparation instructions

`PUT /api/restaurant-orders/{id}/items/{itemId}`

**Permission.** `manageRestaurantOrders`. Q2 applies to every selected submitted unit.

**Request.** Required `expectedUpdatedAt`, `affectedQuantity`, `affectedSentQuantity` and changed `modifiers` or `notes`.

Include an active listed cancellation reason when `affectedSentQuantity` is positive.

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

**Validation.** Require a positive affected quantity.

The submitted portion cannot exceed the affected or currently submitted quantity. The affected held portion cannot exceed the currently held quantity.

Reject an ambiguous combination with an absolute quantity change.

**Processing.**

- Allocate the selected submitted portion against newest batches first.
- Withdraw exactly that submitted portion.
- Remove the selected held portion without a notice.
- Preserve unaffected units, original identity, price and preparation status.
- Create a replacement with a distinct ID and entirely unsent quantity.
- Keep the accepted price for a note-only change.
- Validate an altered modifier selection and accept its new price.
- Inherit the original authorized performer shares.
- Preserve the original line as history when no billable units remain.
- A wholly held line edited in full may retain its identity.

For a line built by adding two burgers, sending all two and adding three more, replacing one submitted portion leaves one submitted and three held on the original line.

**Response.** 200 with the confirmed order, original ID, replacement ID when split, withdrawal IDs and new version.

**Errors.** 400 for impossible or omitted affected quantities. 409 for stale or paid state. Roll back the complete split on failure.

**Idempotency.** One correction ID and reservation cover all allocations and replacement work.

**Realtime.** Publish the order update and updates for original affected batches. The replacement waits for the next explicit or settlement send.

## Remove a line

`DELETE /api/restaurant-orders/{id}/items/{itemId}`

Equivalent absolute update:

```json
{
  "expectedUpdatedAt": "2026-12-12T16:35:00.000Z",
  "quantity": 0,
  "cancellationReason": "Wrong order"
}
```

**Permission.** `manageRestaurantOrders`. Require a listed reason for submitted units.

**Request.** DELETE carries validated JSON with `expectedUpdatedAt` and a listed reason when submitted work exists.

PUT with quantity zero follows exactly the same removal operation.

**Processing.** Remove held quantities first. Withdraw all remaining submitted quantities against their original allocations. Preserve referenced history and served statuses.

Removing the final billable quantity ends the empty bill, retracts outstanding submitted work and releases its matching table under FR-035a.

Create no sale, zero-value payment or empty kitchen batch.

**Response.** 200 with the confirmed bill or terminal result and affected withdrawal IDs.

**Errors.** Common mutation errors. Refuse paid orders, unauthorized actors and invalid submitted-item reasons.

**Idempotency.** Preserve the original result. Neither entry point can withdraw the same allocation twice.

**Realtime.** Publish the order, affected kitchen batches and actual table release.

The order-header DELETE remains restricted to eligible previously empty open records without retained history or financial links.

## Send all outstanding quantities

`POST /api/restaurant-orders/{id}/send`

**Permission.** `manageRestaurantOrders`.

**Request.**

```json
{
  "expectedUpdatedAt": "2026-12-12T16:31:02.250Z"
}
```

Reject a client-selected subset of lines or quantities.

**Validation.** Require a visible open unpaid order. Dine-in requires a table.

Lock the parent. Calculate all outstanding quantities. Validate ancestry before inserting any allocation.

**Response.** 200 with `order`, `batch` and `sentQuantity`.

A non-empty `batch` includes `id`, `batchNo`, `restaurantOrderId`, `createdAt` and the submitted lines.

An empty send returns `batch: null` and `sentQuantity: 0`. Resolve the intent and indicate that nothing remains to send.

**Errors.** Missing dine-in table returns 400. Stale version returns 409. Insertion failure rolls back the entire submission.

**Idempotency.** An identical retry returns the original result. Concurrent requests for the same version serialize on the parent. At most one creates the outstanding batch.

**Realtime.** Persist exactly one batch per successful non-empty send. Schedule at most one branch-scoped `kitchen-order` creation notification for that batch and the restaurant-order update after commit.

The creation identifies the authorized batch and order. Its detail resolves original submitted quantities and instructions.

Empty sends, failures and replays publish no creation.

A process interruption after commit can leave a persisted batch without a notification. Recover it through the [kitchen reconciliation contract](kitchen.md#reconcile-persisted-batch-identities).

Each authorized kitchen screen processes the batch identity once, including duplicate transport delivery and recovery reads.

## Close and cancel

`PUT /api/restaurant-orders/{id}`

**Permission.** `manageRestaurantOrders`.

**Request.** `expectedUpdatedAt` and `status: "closed"` or `status: "cancelled"`.

Cancellation requires the existing reason. Validate the active listed reason for submitted withdrawals.

**Close.** Require a non-empty open unpaid bill and a table for dine-in.

Return the closed unpaid bill. Preserve active kitchen work and held quantities. Take no payment.

An unassigned dine-in bill remains open after refusal.

**Cancel.** Retract every remaining submitted quantity. Exclude earlier withdrawals. Preserve served history and outstanding notices.

Share one correction ID across affected lines. Store the actual actor's applicable opening in the bill's branch, or null.

Release only the owned table through FR-035a.

Create no sale.

**Response.** 200 with the confirmed order and applicable withdrawal IDs.

**Errors.** Refuse stale versions, invalid transitions, missing reasons, paid bills and completed orders.

**Idempotency.** Repeating cancellation creates no additional withdrawal and cannot affect a newer table owner.

**Realtime.** Publish the restaurant-order update, affected kitchen updates and actual table change after commit.

Payment and linked completion are defined in [settlement-and-reporting.md](settlement-and-reporting.md).
