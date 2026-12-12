# Kitchen interface contract

The kitchen consumes committed submissions. Financial corrections belong to the [restaurant order contract](restaurant-orders.md). The [data model](../data-model.md) defines submitted, remaining and legacy quantities.

## Access and delivery

Resolve `authWithCompany`, apply `requirePermission(session, 'manageRestaurantOrders')` and use tenant context for kitchen reads and writes.

Filter kitchen work through the parent restaurant order's `branch_id`. Use `scopeOf`, `branchFilter`, `visibleRow` and `assertRowFoundInScope`. Qualify every parent and child relation by tenant.

A hidden ticket, its line and its withdrawal notice return 404. Never expose an unauthorized order number, preparation instruction or paid state.

Use `validateParams`, `validateSearchParams` and `validateBody`. Apply the [common error and retry rules](restaurant-orders.md#common-rules).

Use station 1.10 command recovery and state-based guards. A retry cannot perform an additional preparation transition.

## List active tickets

`GET /api/kitchen-orders?activeOnly=true&sortOrder=asc`

Preserve the existing array response and supported sorting and preparation-status filters.

**Request.** Validated query. Apply tenant, authorized parent branch and active-work predicates.

**Response.**

| Field | Content |
| --- | --- |
| `id`, `batchNo`, `restaurantOrderId` | Batch identity, optional legacy sequence and parent order. |
| `orderNo`, `orderType` | Service identification. |
| `tableName`, `tableArea`, `serverName` | Optional authorized service details. |
| `paid`, `status`, `createdAt`, `updatedAt` | Payment marker and confirmed preparation state. |
| `items` | Kitchen allocations with remaining quantities and original available instructions. |
| `totalItems`, `pendingItems`, `preparingItems`, `readyItems`, `servedItems` | Quantity-based preparation progress. |

Each item includes `id`, `restaurantOrderItemId`, `itemName`, `submittedQuantity`, `retractedQuantity`, `quantity`, `modifiers`, `notes` and `status`.

`quantity` is the remaining quantity for that allocation. It does not follow subsequent increases to the billable order line.

For legacy allocations, a null `submittedQuantity` identifies the documented operational baseline. Do not present a historic submission quantity as verified.

Exclude:

- Headers without allocations.
- Tickets with `left_screen_at` set.
- Fully withdrawn or fully served tickets.
- Work belonging to cancelled restaurant orders.
- Legacy tickets whose restaurant order is outside `open` and `closed`.

Permit retained paid takeaway, delivery and automatic settlement batches under Q1. A completed restaurant parent alone cannot exclude a new paid ticket.

**Errors.** Common read errors. Preserve a visible freshness warning if the last confirmed display cannot be refreshed.

**Idempotency.** Read only.

**Realtime.** Subscribe to authorized `kitchen-order` and `restaurant-order` changes. Refresh on reconnect and every 15 seconds while connected.

## Read a submitted batch

`GET /api/kitchen-orders/{id}`

**Request.** Validated batch UUID.

**Response.** Return the service and quantity projection with original allocations, confirmed statuses and departure state.

A newly submitted batch remains readable by its authorized identity after leaving the active display. This supports reconciliation of rapid send and payment sequences.

Return only the kitchen information needed for service. Do not include tender details, payment balances or financial audit values.

**Errors.** Missing or concealed parent returns 404.

**Idempotency.** Read only.

**Realtime.** A creation notification identifies this resource. Reading its detail never creates another submission.

## Reconcile persisted batch identities

Extend `GET /api/kitchen-orders` with a validated recent-submission read using the existing persisted kitchen rows.

Example:

```text
GET /api/kitchen-orders?submittedSince=2026-12-12T16%3A30%3A00.000Z&sortOrder=asc
```

**Permission.** The same kitchen read permission and branch filtering. A POS bill view may reconcile the submitted batch identities of its authorized order through the restaurant detail projection.

**Request.** The last confirmed server read boundary. Support stable pagination by submission time and batch ID. Reconciliation must include newly submitted batches that have already departed. It does not use `activeOnly=true`.

**Response.** A bounded page of verified batch identities, parent IDs, submission times and the next read boundary. Resolve submitted instructions through authorized batch detail or the existing confirmed order projection.

Define the read boundary on the server. Retain an overlap between successive reads so transactions completing around a refresh remain discoverable. Advance the confirmed boundary only after processing every page. Preserve the previous boundary on a failed read. Deduplicate overlapping rows by tenant and batch ID.

Initial mount establishes a baseline without replaying all historical kitchen work as new submissions.

**Processing.**

1. Consume each authorized creation identity immediately, before the debounced list refresh.
2. Deduplicate by tenant and batch ID. Repeated transport delivery and the later reconciliation read identify one submission.
3. Retrieve the confirmed order and submitted lines, including original quantities, modifiers and notes.
4. Refresh active tickets and outstanding withdrawals independently.
5. Reconcile persisted identities on reconnect and every 15 seconds while connected.
6. Reconcile an open POS bill through its complete batch projection, including departed batches.
7. Refresh immediately on return to a visible browser tab. Discard inaccessible cached data after an identity or scope change.

A quickly departed ticket may be identified during reconciliation without being restored to active preparation.

**Errors.** Common read failures. Retain the last confirmed boundary. Never repeat a submission to recover a missed notification.

**Idempotency.** Read only. Batch identity controls deduplication.

**Realtime.** No read produces a creation event. Use the current WebSocket and SSE infrastructure. No separate event store or queue.

## Advance one kitchen item

`PUT /api/kitchen-orders/{id}/items/{itemId}`

**Request.**

```json
{
  "expectedStatus": "pending",
  "status": "preparing"
}
```

**Validation.** Resolve the scoped parent. Lock the restaurant order, ticket and kitchen allocation. Require the displayed prior status and remaining quantity. Check the requested transition.

| From | To |
| --- | --- |
| `pending` | `preparing` or `cancelled` |
| `preparing` | `ready` or `cancelled` |
| `ready` | `served` or `cancelled` |
| `served` | None |
| `cancelled` | None |

Use the existing `validItemTransitions` rules through a shared transition function.

A preparation cancellation changes preparation status only. A withdrawal that changes billing requires the restaurant order operation, Q2 reason and audit.

**Response.** 200 with the confirmed kitchen item, aggregate ticket state, quantity progress and active state.

When the last active line is served, record departure and remove the ticket from the active display. Leave an unpaid restaurant order available for settlement.

**Errors.** 400 for an invalid transition. 409 for a stale previous status, departed ticket or withdrawn quantity. 404 for invisible work or invalid ancestry.

**Idempotency.** Replay the accepted change without advancing another step. A different attempt with the old expected status receives a conflict.

**Realtime.** One kitchen update after commit. Refresh the associated order's preparation projection.

## Mark all eligible items ready

`PUT /api/kitchen-orders/{id}`

**Request.**

```json
{
  "action": "all_ready"
}
```

The server chooses eligible allocations inside the named ticket.

**Processing.**

1. Require a visible active ticket and lock its parent.
2. Lock its remaining allocations in stable order.
3. Skip ready, served, cancelled and zero-remaining lines.
4. Advance a pending line through preparing and then ready.
5. Advance a preparing line to ready.
6. Use a savepoint for each eligible line. Roll back that line when an eligible transition fails recoverably.
7. Keep the successful outcomes of other lines.
8. Recompute the aggregate ticket state from confirmed rows.
9. Commit the confirmed command result and successful changes together.

A database failure that prevents continuation aborts the whole command.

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
      "status": "ready"
    },
    {
      "itemId": "30000000-0000-4000-8000-000000000002",
      "outcome": "failed",
      "status": "preparing",
      "code": "KITCHEN_LINE_UPDATE_FAILED"
    }
  ]
}
```

Include the complete confirmed ticket projection in the actual response.

Use `outcome: "complete"` only when every eligible requested change succeeds. Include skipped outcomes with unchanged statuses. If nothing is eligible, communicate the current state without claiming additional work.

**Errors.** Common request errors. A partial response displays the failed count and confirmed line statuses. A lost response remains unknown until recovered.

**Idempotency.** A readable partial response completes the stored attempt. Retrying that exact attempt returns its original result. A new confirmed retry processes only the remaining eligible lines.

**Realtime.** One kitchen update after a command that changed confirmed lines. An unchanged result and an idempotent replay emit no update.

## Mark ready lines served

`PUT /api/kitchen-orders/{id}`

**Request.** `action: "mark_served"`.

**Processing.** Apply only ready-to-served transitions. Preserve pending, preparing and terminal lines. Use the same checked outcome handling as All Ready.

**Response.** 200 with confirmed statuses, results and active state. Remove the ticket when no active preparation remains.

**Errors, permission and scope.** Same as All Ready.

**Idempotency.** An already served quantity cannot be served again.

**Realtime.** One kitchen update after a confirmed change.

## Bump a ticket

`PUT /api/kitchen-orders/{id}`

**Request.**

```json
{
  "action": "bump"
}
```

**Validation.** Require authorized kitchen access. Lock the visible parent and ticket. A bump represents explicit removal from the kitchen display.

**Response.** 200 with `id`, `active: false`, `leftScreenAt` and unchanged preparation statuses.

The action is available for retained paid work. It does not charge a guest, release a table, modify the restaurant bill or acknowledge a withdrawal.

An already departed ticket returns its existing departure state.

**Errors.** Common errors. Do not reveal a concealed ticket.

**Idempotency.** Update departure only when absent. Repeating bump preserves the original departure time.

**Realtime.** One kitchen update after the first successful departure.

The existing ticket PUT must no longer permit blind updates that overwrite all child statuses.

## List outstanding withdrawals

`GET /api/kitchen-orders/retractions`

**Request.** Authenticated kitchen read. Apply tenant and parent branch scope. The caller supplies no tenant or actor override.

**Response.** Return unacknowledged notices in confirmation-time order. Each contains:

- Withdrawal ID and correction ID.
- Original order ID, number and type.
- Original ticket identity and batch number when available.
- Original restaurant and kitchen line identities.
- Item name, withdrawn quantity, modifiers and notes.
- Optional table and assigned server.
- Confirmation time and applicable preparation status.

Display withdrawal notices separately from new preparation. Show the affected quantity to stop preparing. Exclude the notice from all preparation counts.

A later replacement, departure or cancellation must not hide an outstanding notice.

**Errors.** Common read failures.

**Idempotency.** Read only.

**Realtime.** Refresh on the affected kitchen or order updates, on reconnect and during the 15-second reconciliation.

## Acknowledge a withdrawal

`POST /api/kitchen-orders/retractions/{id}/acknowledge`

**Request.** Empty JSON object and the station 1.10 intent header.

**Validation.** Resolve the notice, original allocation and visible restaurant parent inside the tenant. Use the authenticated tenant user as the acknowledging actor.

**Response.** 200 with `id`, `acknowledgedAt` and the confirmed acknowledgement state. A repeat returns the original acknowledgement.

**Errors.** Common errors. Roll back on failed update.

**Idempotency.** Conditional update while the acknowledgement is absent. Preserve its original actor and time.

**Realtime.** Update the affected kitchen ticket so other authorized screens remove the notice. Preserve all financial evidence.

## Kitchen presentation and recovery

`src/app/c/[slug]/restaurant/kitchen/page.tsx` uses the server projections above.

- Replace the unchecked loop in `handleMarkAllReady` with the server-side action.
- Check individual, Mark Served, bump and acknowledgement results.
- Show order number, service type, batch, optional table and assigned server.
- Render each line's modifiers and notes under its accepted item name.
- Keep the paid marker visually distinct from preparation state.
- Show partial outcomes and retry only eligible work.
- Use stable kitchen allocation and ticket IDs as React keys.
- Keep withdrawal notices across reloads until acknowledged.
- Resolve active work, persisted submission identities and notices after reconnect.
- Show confirmed freshness and failure states in both languages.

Use `logAndBroadcast` through deferred effects. Publish exactly one kitchen creation for a committed new batch. Deduplicate its identity before the existing debounce. Apply tenant, branch and current action authorization to WebSocket and SSE delivery.
