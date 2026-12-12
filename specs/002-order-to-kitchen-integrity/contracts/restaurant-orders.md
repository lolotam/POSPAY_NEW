# Restaurant order interface contract

Applies to the restaurant POS, Orders drawer and existing restaurant callers.

The [data model](../data-model.md) defines stored fields, exact money and quantity equations.

## Common rules

### Access

Resolve `authWithCompany()` and tenant context.

Require `manageRestaurantOrders` for restaurant management commands, including submitted-item correction and cancellation.

Preserve financial permissions separately. `createSales` alone grants no restaurant management action. `voidSales` is unnecessary for an unpaid submitted-item withdrawal.

Resolve the actual authenticated tenant user.

Use the existing creation route's branch resolution.

1. Validate a supplied opening.
2. Otherwise look up the actor's applicable opening with `findOpenShiftOfCashier`.
3. Use `resolveBranch` with the applicable shift or existing default fallback.
4. Obtain the branch identity and call `requireBranchAccess`.
5. Pass the resolved branch to the typed `restaurantOrderInsert` helper.

Use `scopeOf`, `branchFilter`, `visibleRow` and `assertRowFoundInScope` as applicable.

Require `requireCompanyScreen` for available or reserved table discovery and assignment. Scoped operators may recover visible existing bills through order data.

Validate every customer, table, item, modifier, staff member, opening and child reference.

Reject mismatched ancestry within one tenant and foreign associations.

### Validation

Use `validateParams`, `validateSearchParams` and `validateBody`.

Use `{ keepNulls: true }` where explicit clearing is supported.

Use decimal text for restaurant monetary values. Validate currency, precision and storage range before generic numeric conversion.

Pass the authenticated tenant ID through tax resolution and modifier pricing.

### Version and retry

Use station 1.10 `Idempotency-Key` UUIDs for restaurant commands.

Scope reservations to tenant, operation and key. Include actor, membership, route resources and the complete normalized request hash.

Store the actual operation branch.

Reuse `parseIdempotencyKey`, `resolveMembership`, `hashRequest` and `runIdempotentWrite`.

Verify current authorization before replay.

An authorized recorded replay precedes version comparison. Return `Idempotent-Replay: true` with the original successful result.

For a new command, lock the parent and compare `expectedUpdatedAt` exactly.

Reject earlier and future versions.

Advance `updatedAt` monotonically at the precision returned to clients.

Use the existing abort mechanism for failed transactional operations. Never commit a successful reservation for a failed business operation.

### Client attempt lifecycle

Extend `src/lib/pos/checkout-intent.ts`.

| Stored information | Rule |
|---|---|
| Tenant and actor | Existing authenticated storage scope. |
| Operation | Creation, edit, send, cancellation, completion or kitchen command. |
| Bill identity | Accepted UUID. Use the creation intent identity before first successful save. |
| Method | Original POST, PUT or DELETE. Old attempts without method metadata retain POST. |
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
| Creation or header edit | Confirmed order ID and version. |
| Line edit or removal | Confirmed order with changed identity or terminal result. |
| Non-empty send | Confirmed order, batch ID and positive `sentQuantity`. |
| Empty send | Confirmed order, `batch: null` and `sentQuantity: 0`. |
| Sale | Existing valid top-level sale ID. |
| Completion | Confirmed order and verified sale association. |
| Individual kitchen action | Confirmed item identity, status and remaining quantity. |
| Bulk kitchen action | Confirmed ticket and consistent outcomes. A partial result resolves the attempt. |
| Bump or acknowledgement | Confirmed identity and departure or acknowledgement state. |

Reload, interrupted connection and expired sessions preserve the original method, endpoint, body and key.

Never rebuild an unknown request from current screen state.

Prevent payment while a conflicting mutation remains unresolved.

### Errors

| HTTP | Meaning | Client action |
|---|---|---|
| 400 | Invalid quantity, reason, selection, version, amount or operation | Show a localized failure and preserve confirmed state. |
| 401 | Authentication unavailable | Retain the unresolved attempt for the original actor. |
| 403 | Permission or scope refusal | Show refusal. Prevent replay as another actor. |
| 404 | Missing or concealed resource | Show unavailable without revealing another order or branch. |
| 409 | Stale version, disputed ownership, incompatible state or existing invoice | Refresh authorized state. Review before reapplying. |
| 415 | Incorrect content type | Reject before mutation. |
| 422 | Key reused for another request | Stop the conflicting attempt and inspect confirmed state. |
| 503 | Original command in progress | Retry the original request. |
| 5xx, connection loss or unreadable success | Outcome may be unknown | Preserve the exact attempt. Do not claim success. |

### Confirmed order response

Preserve existing response identifiers. Extend the order projection.

| Field | Meaning |
|---|---|
| `id`, `orderNo`, `orderType`, `status`, `updatedAt` | Confirmed identity, state and version. |
| `tableId`, `table` | Optional authorized table identity and label. |
| `serverId`, `serverName` | Optional assigned server. |
| `customerId`, `customer` | Accepted authorized customer. |
| `items` | Positive billable restaurant lines. |
| `items[].id`, `itemId`, `itemName` | Stable line identity and accepted item. |
| `items[].quantity`, `sentQuantity`, `unsentQuantity`, `voidedQuantity` | Confirmed quantity projection. |
| `items[].unitPrice`, `lineTotal`, `modifiers`, `notes` | Accepted price, amount and instructions. |
| `items[].performers` | Existing performer shares where applicable. |
| `subtotal`, `taxAmount`, `taxBreakdown`, `tipAmount`, `deliveryFee`, `total` | Server-calculated values under existing policy. |
| `discountType`, `discountValue`, `discountAmount`, `discountReason` | Confirmed header discount. |
| `deliveryAddress`, `deliveryPhone`, `deliveryNotes`, `deliveryStatus` | Applicable stored delivery information. |
| `kitchenOrders` | Authorized batch identities, sequence, quantities, preparation summaries and departure state. |
| `hasSent`, `unsentQuantity` | First-send boundary and outstanding work. |
| `paid`, `saleId` | Verified financial state and authorized sale reference. |

Keep monetary response values exact.

### Table ownership and release

Claim a table only with the first saved billable work or attachment of an existing non-empty unsent order.

Apply this rule to available and reserved tables.

Lock the table before changing its owner. Preserve reservation records.

For every release, match tenant, table and `current_order_id`.

Check the current tenant business date against reservation rows for that tenant and table.

Restore `reserved` if a pending or confirmed reservation exists. Otherwise restore `available`.

Clear the matching pointer and occupancy time. Preserve a newer owner.

Table administration retains `manageTables` and company-screen checks. Refuse conflicting status changes and deactivation while a running owner exists.

## Create a bill with its first items

`POST /api/restaurant-orders`

**Permission.** `manageRestaurantOrders`. Table claims additionally require company-level access.

**Request.** Existing creation fields, including `orderType`, optional `tableId`, `customerId`, `customerCount`, `posOpeningEntryId` and delivery details. Include the first billable items.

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

**Validation.** Require at least one positive item. Permit unassigned dine-in and delivery without address, phone or fee.

Reject table assignment on other service types.

Resolve the branch, counter, customer, server, items, modifier selections, accepted prices and performer shares in tenant context.

Claim an eligible table inside the same transaction.

Orders creation and waitstaff must obtain the first billable item before committing.

**Response.** 200 with the confirmed order. All initial quantities are held. `kitchenOrders` is empty.

**Errors.** Common errors. A conflicting claim returns 409. Offer an existing order only when visible. Preserve unsuccessful operator input.

**Idempotency.** One creation intent covers the transaction.

**Realtime.** Publish the branch-scoped order creation and any company-authorized table change after commit. No kitchen creation.

## List and reopen running bills

`GET /api/restaurant-orders?running=true`

`GET /api/restaurant-orders/{id}`

Extend the list with an explicit running-bills filter. Preserve existing `tableId`, `orderType`, pagination and status filters.

**Permission.** Current authorized restaurant-order access. Require restaurant management permission for the POS running-bill operation.

**Scope.** Apply tenant and permitted branch predicates before counting and paginating.

The picker does not depend on company-only table discovery.

Include:

- Open non-empty dine-in bills with or without a table.
- Open non-empty takeaway and delivery bills.
- Closed unpaid bills.
- Paid bills awaiting linked completion, with recovery-only controls.

Exclude completed, cancelled and empty historical orders.

**Response.** Preserve the existing paginated list shape. Include order number, service type, optional table and server, applicable customer, totals, sent and held quantities, version and payment state.

Detail returns the complete confirmed order projection.

**Errors.** Conceal inaccessible orders, counts and assignments. Reject invalid filters.

**Idempotency.** Read only. Reopening creates no bill or submission.

**Realtime.** Refresh the authorized list and selected bill on relevant changes, reconnect and the connected 15-second reconciliation.

### POS switching and Hold

Hide Hold whenever `restaurantOrderId` is attached. Guard handlers and keyboard shortcuts.

Block generic Hold during unresolved restaurant creation.

In PR 1, use the existing scoped Orders list and drawer to locate a saved bill. Add Open in POS for eligible bills. Fetch detail again under the current POS operator's authority before hydration.

An unassigned dine-in order remains accessible after navigation. Company-authorized users can attach a table and continue service.

Takeaway and delivery orders use the same scoped recovery operation.

A closed unpaid bill opens for settlement. A linked paid bill offers recovery only.

PR 2 exposes the same hydration operation through Running bills and occupied-table selection. Replace generic restaurant Recall with this picker.

Opening another bill requires deliberate switching when unrelated cart input exists. Preserve that input, saved bills and unresolved attempts.

A branch-scoped operator receives authorized order data without company-directory access.

### Conflict recovery

A rejected claim or stale command preserves the operator's intended input separately.

Retrieve the latest authorized bill and display its confirmed state.

Allow deliberate reapplication against the current version with a fresh command identity.

Do not merge pending items or replay a changed request automatically.

## Update order details and adjustments

`PUT /api/restaurant-orders/{id}`

**Permission.** `manageRestaurantOrders`. Preserve profile authorization for adjustments. Assigning a table requires company-level access.

**Request.** `expectedUpdatedAt` and changed fields.

| Field | Rule |
|---|---|
| `orderType` | Change only before first submission. |
| `tableId` | Attach an eligible table to an open unsent dine-in bill. |
| `customerId` | Validate tenant and applicable scope. Permit authorized clearing. |
| `tipAmount` | Exact nonnegative amount under existing tip policy. |
| `discountType`, `discountValue`, `discountReason` | Validate authority, limits and reason. |
| `deliveryAddress`, `deliveryPhone`, `deliveryNotes`, `deliveryFee` | Optional on delivery. Preserve fee treatment. |

Explicit null clears an optional field where supported.

A type change away from dine-in releases the old table through FR-035a.

**Processing.**

1. Lock the scoped order.
2. Check exact version and unpaid open state.
3. Validate changed fields and references.
4. Preserve first-send restrictions.
5. Recalculate using accepted lines and updated customer or adjustments.
6. Persist header, totals and version together.

An open unsent dine-in bill can receive a table after reload without changing line identities or instructions.

**Response.** 200 with confirmed header, positive lines, exact totals and new version.

The POS replaces confirmed values only after success. Failed saves retain previous totals and visible editable input.

**Errors.** 400 for invalid input. 409 for stale versions, paid state, conflicting ownership or locked service details.

**Idempotency.** One original intent per confirmed change.

**Realtime.** Publish the order update and actual table changes after commit. No submission event.

## Update delivery operations

`PUT /api/restaurant-orders/{id}`

**Permission.** Existing `manageRestaurantOrders` and branch access.

**Request.** A separate operational update carrying `expectedUpdatedAt`, `deliveryStatus` and applicable `driverName`, `driverPhone` or `estimatedDeliveryTime`.

| Current status | Allowed requested status |
|---|---|
| Null or `pending` | `dispatched` |
| `dispatched` | `in_transit` |
| `in_transit` | `delivered`, `failed` |
| `delivered` | None |
| `failed` | None |

Preserve dispatch validation. Set actual delivery time server-side when delivery succeeds.

The existing delivery screen exposes no subsequent transition after `failed`.

Permit operational progression after payment or restaurant completion.

Reject cancelled orders and mixed requests carrying financial, customer, table, item, fee or cancellation changes.

Lock the order and compare the submitted version. Advance the version on successful progression.

A simultaneous linked completion uses the same lock. A stale versioned operation returns 409 with current authorized state. Retry the intended operation after reload. Preserve the original financial association and accepted delivery fields.

**Response.** 200 with confirmed delivery status, operational fields and new version.

**Errors.** 400 for invalid fields or transition. 409 for stale or contradictory state.

**Idempotency.** Replaying the original request cannot advance another step or replace the original delivery time.

**Realtime.** Publish the order update after a confirmed change. No payment or kitchen creation.

## Add a line

`POST /api/restaurant-orders/{id}/items`

**Permission.** `manageRestaurantOrders`.

**Request.** Required `expectedUpdatedAt`, item identity, positive integer quantity, price input, selected modifiers and optional notes and performers.

**Validation.** Require an open unpaid visible order.

Resolve the item, modifier membership and applicable profile. Validate prices and performer shares through existing staff and performer rules.

An intentional increase to the same accepted item with identical instructions and price uses its stable line identity and the quantity-change operation.

Keep distinct instructions or prices separate.

**Response.** 200 with confirmed order and new stable line ID.

**Errors.** Common errors. A missing kitchen header is valid. A failed addition preserves totals and version.

**Idempotency.** One intent per deliberate addition. Serialize rapid additions.

**Realtime.** Restaurant-order update only.

## Change quantity, price or performers

`PUT /api/restaurant-orders/{id}/items/{itemId}`

The path `itemId` identifies the accepted restaurant line.

**Permission.** `manageRestaurantOrders` and applicable profile or staff authorization.

**Request.** Required `expectedUpdatedAt` and intended absolute quantity, price or performer change.

Include a listed `cancellationReason` when withdrawing submitted units.

```json
{
  "expectedUpdatedAt": "2026-12-12T16:30:01.125Z",
  "quantity": 1,
  "cancellationReason": "Wrong order"
}
```

**Processing.**

1. Resolve the current actor and scoped bill branch.
2. Lock the applicable actor opening before an operation that may withdraw submitted work.
3. Lock the order and original line.
4. Verify exact version and open unpaid state.
5. Load allocations, existing withdrawals and applicable legacy baselines.
6. Normalize quantity zero to removal.
7. Preserve accepted prices for quantity-only edits.
8. Consume held units first. Withdraw additional reductions newest-first.
9. Validate explicit price changes and performer assignments.
10. Audit accepted submitted-line price changes using `logActivityTx`.
11. Stamp withdrawals using the accepted price, actual actor, applicable opening and reason.
12. Recalculate and commit the complete bill.

The price activity records order and line identities, actor, exact old and new prices and explicit database confirmation time after locking.

Reject negative quantities.

Require separate confirmed operations for a submitted price change and withdrawal.

An increase adds held units. A price or performer change alone creates no kitchen work.

Reject preparation `status` changes through this endpoint.

**Response.** 200 with confirmed order, affected line identities and created withdrawal IDs.

**Errors.** Reject invalid reasons, unauthorized overrides, invalid shares, impossible quantities and paid bills. Activity failure rolls back the change.

**Idempotency.** One reservation covers the correction. Replays create no additional withdrawal or price activity.

**Realtime.** Publish the order update and affected kitchen updates. No new submission.

## Replace preparation instructions

`PUT /api/restaurant-orders/{id}/items/{itemId}`

**Permission.** `manageRestaurantOrders`. Q2 applies to every withdrawn submitted unit.

**Request.** Required `expectedUpdatedAt`, `affectedQuantity`, `affectedSentQuantity` and changed `modifiers` or `notes`.

Include a listed reason when `affectedSentQuantity` is positive.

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

**Validation.** Require positive affected quantity.

The submitted portion cannot exceed the affected or currently submitted quantity. The affected held portion cannot exceed current held quantity.

Reject an ambiguous absolute quantity change or client-selected batch.

**Processing.**

- Allocate submitted portions newest-first for every replacement.
- Keep this ordering even when newer and older allocations have different preparation statuses.
- Withdraw exactly the selected submitted quantity.
- Remove the selected held portion without a notice.
- Preserve unaffected units, original identity, price and preparation history.
- Create a replacement with a distinct ID and entirely held quantity.
- Preserve the accepted price for a note-only change.
- Validate an altered modifier selection and accept its new price.
- Inherit authorized performer shares.
- Preserve original referenced history at zero quantity.
- A wholly held line edited in full may retain its identity.

For two burgers sent together followed by three held additions, replacing one submitted portion leaves one sent and three held on the original line.

**Response.** 200 with confirmed order, original ID, replacement ID when split, withdrawal IDs and version.

**Errors.** 400 for invalid or omitted affected quantities. 409 for stale or paid state. Roll back the complete split on failure.

**Idempotency.** One correction ID and reservation cover all allocations and replacement work.

**Realtime.** Publish the order update and original affected batch updates. The replacement waits for explicit or settlement send.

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

PUT quantity zero follows exactly the same operation.

**Processing.** Consume held quantities first. Withdraw all remaining submitted quantities from original allocations. Preserve referenced history and served statuses.

Removing the final billable unit ends the bill and releases its matching table through FR-035a.

Create no sale, zero-value payment or empty batch.

**Response.** 200 with confirmed bill or terminal result and affected withdrawal IDs.

**Errors.** Common mutation errors. Refuse paid orders and invalid reasons.

**Idempotency.** Preserve the original result. Neither entry point can withdraw the same allocation twice.

**Realtime.** Publish order, affected kitchen batches and actual table release.

Header DELETE remains restricted to eligible empty open records without retained history or financial links.

## Send all outstanding quantities

`POST /api/restaurant-orders/{id}/send`

**Permission.** `manageRestaurantOrders`.

**Request.**

```json
{
  "expectedUpdatedAt": "2026-12-12T16:31:02.250Z"
}
```

Reject client-selected subsets.

**Validation.** Require a visible open unpaid order. Dine-in requires a table.

Lock the parent. Calculate all outstanding quantities. Validate ancestry before inserting allocations.

**Response.** 200 with `order`, `batch` and `sentQuantity`.

A non-empty batch includes `id`, `batchNo`, `restaurantOrderId`, `createdAt` and submitted lines.

An empty send returns `batch: null` and `sentQuantity: 0`. Resolve the attempt and indicate that nothing remains to send.

**Errors.** Missing dine-in table returns 400. Stale version returns 409. Insertion failure rolls back the entire submission.

**Idempotency.** An identical retry returns the original result. Concurrent requests serialize on the parent.

**Realtime.** Persist exactly one batch per successful non-empty send.

Schedule at most one branch-scoped `kitchen-order` creation notification carrying the order and batch identities.

Publish the applicable restaurant-order update separately.

Each authorized screen observes the batch identity once. Read submitted lines, quantities, modifiers and notes from recorded batch details.

Ignore duplicate creation delivery. Apply later confirmed updates to the same batch.

Empty sends, failures and replays publish no creation.

A process interruption after commit can leave a persisted batch without a notification. Recover it through the [kitchen reconciliation contract](kitchen.md#reconcile-persisted-batch-identities).

## Close and cancel

`PUT /api/restaurant-orders/{id}`

**Permission.** `manageRestaurantOrders`.

**Request.** `expectedUpdatedAt` and `status: "closed"` or `status: "cancelled"`.

Cancellation requires the existing reason. Validate a listed reason for submitted withdrawals.

**Close.** Require a non-empty open unpaid bill and a dine-in table where applicable.

Return the closed unpaid bill. Preserve active kitchen and held work. Take no payment.

An unassigned dine-in bill remains open after refusal.

**Cancel.** Retract every remaining submitted quantity. Exclude earlier withdrawals. Preserve served history and outstanding notices.

Share one correction ID across affected lines. Store the actual actor's applicable opening in the bill branch, or null.

Release only the matching table through FR-035a.

Create no sale.

**Response.** 200 with confirmed order and applicable withdrawal IDs.

**Errors.** Refuse stale versions, invalid transitions, missing reasons, paid bills and completed orders.

**Idempotency.** Repeating cancellation creates no additional withdrawal and cannot affect a newer table owner.

**Realtime.** Publish the order update, affected kitchen updates and actual table change after commit.
