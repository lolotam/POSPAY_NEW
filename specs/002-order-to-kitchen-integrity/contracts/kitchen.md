# Kitchen interface contract

The kitchen consumes committed submissions.

Financial corrections belong to the [restaurant order contract](restaurant-orders.md). The [data model](../data-model.md) defines submitted, remaining and legacy quantities.

## Access and delivery

Resolve `authWithCompany()` and apply `requirePermission(session, 'manageRestaurantOrders')` to kitchen reads and writes.

Use tenant context. Filter kitchen work through the parent restaurant order's `branch_id`.

Use `scopeOf`, `branchFilter`, `visibleRow` and `assertRowFoundInScope` where applicable.

Qualify every tenant-owned parent and child relation.

A concealed ticket, allocation or withdrawal notice returns 404. Never expose an unauthorized order number, preparation instruction, batch identity or paid state.

Use `validateParams`, `validateSearchParams` and `validateBody`.

Apply the [common error and retry rules](restaurant-orders.md#common-rules).

Use station 1.10 command recovery and state-based guards.

### Event-delivery authorization

Implement delivery authorization in PR 1 before publishing the first new kitchen event.

For WebSocket and SSE delivery:

1. Resolve the current authenticated membership.
2. Match the event's tenant.
3. Check the restaurant parent's branch against current scope.
4. Check the applicable current action permission.
5. Deliver only the authorized existing event projection.

A revoked membership, lost branch or removed kitchen permission prevents further delivery. Refresh or invalidate existing subscriptions when access changes.

A company-only table event remains restricted to company-level access.

Scoped kitchen events may carry the authorized change identity. Resolve the submitted allocation details through a fresh scoped read.

The event transport never grants additional authority to read the referenced resource.

## List active tickets

`GET /api/kitchen-orders?activeOnly=true&sortOrder=asc`

Preserve the existing array response and supported sorting and status filters.

**Request.** Validated query. Apply tenant, authorized parent branch and active-work predicates.

**Response.**

| Field | Content |
|---|---|
| `id`, `batchNo`, `restaurantOrderId` | Batch identity, optional legacy sequence and parent order. |
| `orderNo`, `orderType` | Service identification. |
| `tableName`, `tableArea`, `serverName` | Optional authorized service details. |
| `paid`, `status`, `createdAt`, `updatedAt` | Verified payment marker and confirmed preparation state. |
| `items` | Allocations with remaining quantities and original available instructions. |
| `totalItems`, `pendingItems`, `preparingItems`, `readyItems`, `servedItems` | Quantity-based preparation progress. |

Each item includes `id`, `restaurantOrderItemId`, `itemName`, `submittedQuantity`, `retractedQuantity`, `quantity`, `modifiers`, `notes` and `status`.

`quantity` is the remaining allocation quantity. It does not follow later increases to the restaurant line.

A null legacy `submittedQuantity` identifies the documented operational baseline. Never present a historic submission quantity as verified.

Exclude:

- Headers without allocations.
- Tickets with `left_screen_at` set.
- Fully withdrawn or fully served tickets.
- Tickets with no remaining eligible preparation.
- Work belonging to cancelled restaurant orders.
- Legacy work belonging to orders already completed before migration.

A legacy ticket settled after migration follows Q1. Use the established settlement evidence and frozen baseline described in the data model.

Keep active paid takeaway and delivery work until bump or completed preparation. Keep the automatic settlement batch for dine-in.

A completed restaurant parent alone cannot suppress eligible work settled through the new flow.

**Errors.** Common read errors. Show a freshness warning when refresh fails.

**Idempotency.** Read only.

**Realtime.** Subscribe to authorized kitchen and restaurant changes. Refresh on reconnect and every 15 seconds while connected.

## Read a submitted batch

`GET /api/kitchen-orders/{id}`

**Request.** Validated batch UUID.

**Response.** Return the authorized service and quantity projection, original allocations, submitted instructions, current statuses and departure state.

A newly submitted batch remains readable by its authorized identity after it leaves the active display.

Return only the service information needed by the kitchen. Exclude tender details, balances and financial withdrawal values.

**Errors.** Return 404 for absent or concealed work.

**Idempotency.** Read only.

**Realtime.** A creation notification identifies the resource. Reading detail never creates another submission.

## Reconcile persisted batch identities

Extend `GET /api/kitchen-orders` with a validated reconciliation read.

Use the existing persisted kitchen headers.

```text
GET /api/kitchen-orders?updatedSince=2026-12-12T16%3A30%3A00.000Z&pageSize=100
```

**Permission.** Same kitchen read permission and branch checks.

An authorized POS bill view can reconcile its own order through the complete restaurant detail projection.

**Request.**

| Parameter | Rule |
|---|---|
| `updatedSince` | Last completely processed server cursor. |
| `pageSize` | Maximum 100. The normal reconciliation client requests 100. |
| `afterUpdatedAt` | Last row's update timestamp for the next page. |
| `afterId` | Last row's UUID for the next page. Required with `afterUpdatedAt`. |
| `through` | Server-issued upper scan boundary retained across pages. |

The server subtracts 30 seconds from `updatedSince` for the start of a new scan.

Use ascending `kitchen_orders.updated_at`, then `kitchen_orders.id`.

Use a strict keyset comparison after the preceding page's final tuple. Keep the lower and upper scan boundaries unchanged across pages.

Do not combine reconciliation with `activeOnly=true`.

Include authorized numbered submissions that have already departed. Include subsequent changes to visible kitchen work. Preserve the distinction between historical legacy records and actual new submissions.

**Response.** Return a bounded page containing:

- Batch and order IDs.
- Batch number when available.
- Original submission time.
- Latest confirmed update time.
- Current departure state.
- The next page tuple when more results remain.
- The server's scan boundary and safe next cursor.

Resolve submitted instructions through scoped detail or the complete confirmed order projection.

### Cursor and delayed commits

Take the upper scan boundary from the database clock.

Use a current database timestamp for confirmed kitchen writes. Avoid transaction-start defaults when stamping a late ticket change.

The 30-second overlap covers changes committed around ordinary page reads.

A transaction that started earlier may still commit after several reads. The server must avoid advancing the safe cursor beyond an older in-flight application write that could fall outside the overlap.

Use a conservative database transaction boundary for this protection. Restrict any activity-clock inspection to the application's database and database role. Read timing information only. Do not expose backend metadata to clients or require broader database privileges.

When such a safe boundary cannot be established, retain the earlier cursor and repeat the bounded read. Continue refreshing active tickets, outstanding notices and the current bill independently.

The client advances its stored cursor only after every page and required detail read succeeds.

A failed page leaves the preceding confirmed cursor intact.

Verify a delayed transaction committing after the nominal overlap and a page containing more than 100 rows. The committed batch must remain discoverable exactly once.

### Consumer processing

1. Establish an authorized mount baseline without reporting historical tickets as new.
2. Consume each creation identity immediately before the debounced list refresh.
3. Deduplicate using tenant and batch ID.
4. Fetch the confirmed order and allocation instructions.
5. Refresh active work and outstanding notices independently.
6. Reconcile on reconnect and every 15 seconds while connected.
7. Refresh immediately when the browser returns to a visible state.
8. Reconcile an open POS bill through its complete batch projection, including departed work.
9. Clear inaccessible cached data on actor, tenant, permission or branch changes.

A quickly departed ticket retains its submission identity. Do not restore it to active preparation.

**Errors.** Common read failures. Preserve the last confirmed cursor. Never perform another send to recover a missed notification.

**Idempotency.** Read only. Repeated pages and overlapping records are deduplicated.

**Realtime.** Reconciliation emits no kitchen creation.

### Delivery acceptance

Verify producer and consumer separately.

| Test | Required result |
|---|---|
| Producer | Exactly one committed batch and one kitchen creation publication per successful non-empty send. |
| Consumer | Deliver a creation identity twice. Each authorized kitchen screen observes that submission once. |
| Rapid submissions | Distinct batch IDs remain observable despite the ordinary refresh debounce. |
| Connected timing | Measure from POS receipt of confirmed send to the batch appearing on an already connected kitchen display on the same local network. Maximum 2 seconds. |
| Lost notification | Suppress the live notification without disconnecting the transport. The 15-second reconciliation must recover the batch within 20 seconds. |
| Correction timing | Apply the same confirmation-to-display measurement to withdrawal and remaining work. Maximum 2 seconds, or 20 seconds with deliberately lost notification. |

## Advance one kitchen item

`PUT /api/kitchen-orders/{id}/items/{itemId}`

**Request.**

```json
{
  "expectedStatus": "pending",
  "expectedRemainingQuantity": 2,
  "status": "preparing"
}
```

**Validation.** Resolve the visible restaurant parent. Lock the restaurant order, ticket and allocation.

Require both the displayed prior status and displayed remaining quantity.

| From | To |
|---|---|
| `pending` | `preparing`, `cancelled` |
| `preparing` | `ready`, `cancelled` |
| `ready` | `served`, `cancelled` |
| `served` | None |
| `cancelled` | None |

Use the existing `validItemTransitions` rules through a shared transition function.

Check current remaining quantity after subtracting withdrawals.

If a concurrent correction changes two remaining portions to one, a request expecting two must fail even if the preparation status remains pending.

Preparation cancellation changes preparation only. A financial withdrawal requires the restaurant-order operation, Q2 reason and audit.

**Response.** 200 with the confirmed item, aggregate ticket state, remaining quantity, progress and active state.

Record departure when the final active line becomes served. Keep an unpaid restaurant order available for settlement.

**Errors.**

- 400 for an invalid transition or missing required expectation.
- 404 for inaccessible work or invalid ancestry.
- 409 for an unexpected prior status, changed remaining quantity, exhausted work or a departed ticket.

Return the fresh authorized ticket and current allocation on conflict. A fully withdrawn allocation cannot advance.

**Idempotency.** Replay an accepted change without advancing another step. A fresh attempt with obsolete expectations receives a conflict.

**Realtime.** Publish one committed kitchen update. Refresh the related order's preparation projection.

## Mark all eligible items ready

`PUT /api/kitchen-orders/{id}`

**Request.**

```json
{
  "action": "all_ready"
}
```

The server selects eligible allocations inside the ticket.

**Processing.**

1. Require a visible active ticket and lock its restaurant parent.
2. Lock remaining allocations in stable ID order.
3. Skip ready, served, cancelled and zero-remaining lines.
4. Advance pending lines through preparing and then ready.
5. Advance preparing lines to ready.
6. Use a savepoint for each eligible allocation.
7. Roll back the affected allocation on a recoverable transition failure.
8. Preserve successful results for other allocations.
9. Recompute aggregate status and quantity progress from confirmed rows.
10. Commit the command result and successful changes together.

An unrecoverable database error aborts the complete transaction.

**Response.** 200 with the confirmed ticket and per-line outcomes.

Illustrative partial result:

```json
{
  "id": "20000000-0000-4000-8000-000000000001",
  "outcome": "partial",
  "results": [
    {
      "itemId": "30000000-0000-4000-8000-000000000001",
      "outcome": "updated",
      "status": "ready",
      "quantity": 2
    },
    {
      "itemId": "30000000-0000-4000-8000-000000000002",
      "outcome": "failed",
      "status": "preparing",
      "quantity": 1,
      "code": "KITCHEN_LINE_UPDATE_FAILED"
    }
  ]
}
```

Include the complete confirmed ticket projection in the actual response.

Use `outcome: "complete"` only when every eligible requested update succeeds.

Report skipped allocations separately. When nothing is eligible, show the confirmed state without claiming additional work.

**Errors.** Common request errors. A partial result shows the actual failed count and confirmed statuses. A lost result remains unknown until recovered.

**Idempotency.** A readable partial result completes the stored attempt. An identical retry returns that original result. A new retry processes remaining eligible work only.

**Realtime.** Publish one kitchen update when confirmed work changes. An unchanged result and an idempotent replay emit no update.

## Mark ready lines served

`PUT /api/kitchen-orders/{id}`

**Request.** `action: "mark_served"`.

**Processing.** Apply ready-to-served transitions only. Preserve pending, preparing and terminal work.

Use the same per-line savepoint and checked outcome handling as All Ready.

**Response.** 200 with confirmed statuses, results, progress and active state.

Record departure when no active preparation remains.

**Errors, permission and scope.** Same as All Ready.

**Idempotency.** An already served quantity cannot be served again.

**Realtime.** Publish one kitchen update after a confirmed change.

## Bump a ticket

`PUT /api/kitchen-orders/{id}`

**Request.**

```json
{
  "action": "bump"
}
```

**Validation.** Require authorized kitchen access. Lock the visible parent and ticket. Apply bump to retained paid work.

**Response.** 200 with `id`, `active: false`, `leftScreenAt` and unchanged preparation statuses.

A bump does not charge a guest, release a table, change restaurant quantities or acknowledge withdrawal notices.

An already departed ticket returns its original departure state.

**Errors.** Common errors. A concealed ticket remains undiscoverable.

**Idempotency.** Set departure only when absent. Preserve the original departure time on repetition.

**Realtime.** Publish one update after the first confirmed departure.

Ticket PUT must reject blind changes that overwrite every child status.

## List outstanding withdrawals

`GET /api/kitchen-orders/retractions`

**Request.** Authenticated kitchen read. Apply tenant and restaurant-parent branch scope.

The caller supplies no tenant, opening or actor override.

**Response.** Return unacknowledged notices in confirmation-time order.

Each notice includes:

- Withdrawal and correction IDs.
- Original order ID, order number and service type.
- Original ticket identity and batch number when available.
- Original restaurant and kitchen line identities.
- Accepted item name, withdrawn quantity, modifiers and preparation notes.
- Optional table and assigned server.
- Confirmation time and applicable preparation status.

Display withdrawals separately from new preparation.

Exclude notices from preparation quantities and progress. A later replacement, departure or cancellation cannot hide an outstanding notice.

**Errors.** Common read failures.

**Idempotency.** Read only.

**Realtime.** Refresh on affected kitchen and restaurant updates, reconnect and the 15-second reconciliation.

## Acknowledge a withdrawal

`POST /api/kitchen-orders/retractions/{id}/acknowledge`

**Request.** Empty JSON object and the station 1.10 intent header.

**Validation.** Resolve the withdrawal, original allocation and authorized restaurant parent inside the tenant.

Use the actual authenticated actor.

**Response.** 200 with `id`, `acknowledgedAt` and confirmed acknowledgement state.

A repeated operation returns the original acknowledgement.

**Errors.** Common errors. Roll back a failed update.

**Idempotency.** Update only while acknowledgement is absent. Preserve its original actor and time.

**Realtime.** Publish the affected kitchen update so authorized screens remove the notice. Preserve financial evidence.

## Kitchen presentation and recovery

`src/app/c/[slug]/restaurant/kitchen/page.tsx` uses the confirmed server projections.

- Replace the unchecked `handleMarkAllReady` loop with the server command.
- Check individual, Mark Served, bump and acknowledgement results.
- Send both displayed prior status and remaining quantity for individual transitions.
- Show order number, service type, batch, optional table and assigned server.
- Render modifiers and notes under each accepted item name.
- Keep the paid marker distinct from preparation state.
- Show partial results and retry only eligible work.
- Use stable ticket and allocation IDs as React keys.
- Keep withdrawal notices across reloads until acknowledged.
- Recover persisted submission identities, active work and notices after reconnect.
- Translate all confirmation, failure, conflict and freshness messages.

Use `logAndBroadcast` through deferred effects. Publish exactly one creation per committed batch. Enforce current permission and scope on WebSocket and SSE delivery.
