# Kitchen interface contract

The kitchen consumes committed submissions. The [restaurant order contract](restaurant-orders.md) owns financial corrections. The [data model](../data-model.md) owns quantity and status invariants.

## Access and delivery

Use `authWithCompany`, `requirePermission(session, 'manageRestaurantOrders')` and tenant context for all kitchen reads and writes.

Filter the list through `restaurant_orders.branch_id` using `scopeOf` and `branchFilter`. Check the visible parent of every detail, item, action and acknowledgement. Require explicit tenant predicates on all related rows.

A request for a hidden ticket, its line or its notice returns 404. Never return its order number, submitted instructions or payment state.

Use `validateParams`, `validateSearchParams` and `validateBody`. Apply the [common error contract](restaurant-orders.md#errors).

Station 1.10 protects mutations with an unknown outcome. Each accepted kitchen command also has state-based guards. A replay cannot advance an item an extra step.

## List active tickets

`GET /api/kitchen-orders?activeOnly=true&sortOrder=asc`

Preserve the existing array response. Support the existing status and sorting filters.

**Request.** The existing validated query. The server applies tenant, parent branch and active-work predicates.

**Response.** Each ticket includes:

| Field | Content |
| --- | --- |
| `id`, `batchNo`, `restaurantOrderId` | Stable batch and parent identity. |
| `orderNo`, `orderType` | Service identification. |
| `tableName`, `tableArea`, `serverName` | Optional authorized service details. |
| `paid`, `status`, `createdAt`, `updatedAt` | Payment marker and confirmed kitchen state. |
| `items` | Submitted kitchen allocations with remaining quantities and original instructions. |
| `totalItems`, `pendingItems`, `preparingItems`, `readyItems`, `servedItems` | Quantity-based progress using eligible remaining units. |

Each line includes `id`, `restaurantOrderItemId`, `itemName`, `submittedQuantity`, `retractedQuantity`, `quantity`, `modifiers`, `notes` and `status`.

`quantity` is the remaining quantity in this batch. It is independent of the current restaurant line total. The active view excludes fully retracted allocations and cancelled units from progress.

The query excludes empty headers, departed tickets, fully served tickets, fully retracted tickets, and work belonging to cancelled orders. The active predicate must permit paid batches retained by Q1.

**Errors.** Common read failures. Preserve the last confirmed view with a visible freshness warning when loading fails.

**Idempotency.** Read only.

**Realtime.** None emitted. Subscribe to `kitchen-order` and `restaurant-order`. Refresh on connection recovery.

## Read a submitted batch

`GET /api/kitchen-orders/{id}`

**Request.** Validated kitchen order UUID.

**Response.** The same service and quantity projection. Detail includes the original allocations and confirmed terminal statuses needed to reconcile a submission or correction. Include departure state. Return only authorized operational information.

The immutable submitted quantity and instructions identify the original batch even after a later correction. No menu lookup may substitute newer preparation choices.

**Errors.** Common read failures. A missing or concealed parent is 404.

**Idempotency.** Read only.

**Realtime.** A batch creation identifies this resource. A device can resolve the batch by ID without receiving another submission event.

## Advance one kitchen item

`PUT /api/kitchen-orders/{id}/items/{itemId}`

**Request.** The desired next status and the displayed prior status.

```json
{
  "expectedStatus": "pending",
  "status": "preparing"
}
```

**Validation.** Resolve the visible parent. Lock the restaurant order, ticket and requested kitchen line. Check the line belongs to that ticket and has remaining quantity. Require the confirmed prior status before changing it.

Apply the existing `validItemTransitions` sequence.

| From | To |
| --- | --- |
| `pending` | `preparing` or `cancelled` |
| `preparing` | `ready` or `cancelled` |
| `ready` | `served` or `cancelled` |
| `served` | No transition |
| `cancelled` | No transition |

A preparation cancellation is distinct from changing the bill. A correction that affects billing must use the restaurant order route and its reason and audit checks. Never reduce financial quantities from this route.

**Response.** 200 with the confirmed item, aggregate ticket status, quantity-based progress and whether the ticket remains active.

When the final active line becomes served, record departure and remove the ticket from active reads. Leave the unpaid order available for settlement.

**Errors.** 400 for an invalid transition. 409 for a stale prior status, departed ticket or withdrawn quantity. 404 for invalid ancestry or invisible work. A failure must be visible.

**Idempotency.** Replaying the same accepted command returns the stored result. A different request based on the original status cannot advance through a second transition.

**Realtime.** One update for the affected kitchen ticket after commit. Refresh its associated restaurant order projection if preparation information changed.

## Mark all eligible lines ready

`PUT /api/kitchen-orders/{id}`

**Request.**

```json
{
  "action": "all_ready"
}
```

The server selects eligible lines. The client cannot supply arbitrary line IDs to apply a bulk action outside the current ticket.

**Processing.**

1. Require visible active work. Lock the parent and ticket.
2. Lock the remaining kitchen lines in a stable order.
3. Skip ready, served and cancelled lines and zero remaining quantities.
4. For a pending line, apply preparing and then ready using the same transition rules as an individual update.
5. For a preparing line, apply ready.
6. Use a savepoint for each eligible line. Roll back that line's changes on a recoverable line failure. Preserve the confirmed changes to other lines.
7. Recalculate the aggregate ticket state from confirmed rows.
8. Commit the status changes and successful command result.

A database or authorization failure that prevents the transaction from continuing fails the whole command.

**Response.** 200 with the confirmed ticket and per-line results.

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

Use `outcome: "complete"` only when every eligible update succeeded. Return skipped lines with their original statuses. Include the complete confirmed ticket projection in the real response.

A no-work result is a successful read of the current state. Do not claim additional preparation was performed.

**Errors.** Common errors for an invalid ticket or request. A partial response must show the failure count and confirmed statuses. A lost or unreadable response must show an unconfirmed state and trigger a refresh.

**Idempotency.** Retry an unknown response with the same command key. After receiving a confirmed partial result, use a new command for the remaining eligible work. Never replay the partial result as a new attempt to modify its successful lines.

**Realtime.** One kitchen update after a transaction that changed lines. No update for an unchanged ticket or replay.

## Mark ready lines served

`PUT /api/kitchen-orders/{id}`

**Request.** `action: "mark_served"`.

**Processing.** Preserve the existing Mark Served behaviour. Apply only `ready` to `served`. Do not overwrite pending, preparing, cancelled or served lines. Use the same bulk outcome handling as All Ready.

**Response.** 200 with the confirmed ticket, results and active state. Remove the ticket when no pending, preparing or ready work remains.

**Errors, permission and scope.** Same as All Ready.

**Idempotency.** The same action cannot serve an already served quantity twice.

**Realtime.** One kitchen update for a confirmed change.

## Bump a ticket

`PUT /api/kitchen-orders/{id}`

**Request.**

```json
{
  "action": "bump"
}
```

**Validation.** Require the authorized ticket and current kitchen scope. Lock the parent and ticket. Preserve existing financial and preparation state.

**Response.** 200 with `id`, `active: false`, `leftScreenAt` and the unchanged preparation statuses. An already departed ticket returns its existing departure state.

Bumping is explicitly available for retained paid work. It also supports the kitchen's normal explicit removal of finished work. It cannot settle an unpaid bill, release a table, cancel outstanding billable units or acknowledge a retraction.

**Errors.** Common errors. No concealed ticket identity is returned.

**Idempotency.** Set departure only when absent. A replay and a second authorized bump have no additional effect.

**Realtime.** One kitchen update after the first departure.

The existing header `status` PUT must not remain a way to overwrite all child preparation states. Route its supported current callers through the same validated transitions.

## List outstanding retractions

`GET /api/kitchen-orders/retractions`

**Request.** Authenticated kitchen read. No client-provided tenant or actor filters.

**Response.** Unacknowledged notices in server-time order. Each contains:

- Retraction ID and correction ID.
- Original restaurant order ID, number, type and batch ID and number.
- Original kitchen line and restaurant line identity.
- Item name, withdrawn quantity, original modifiers and notes.
- Optional table and assigned server.
- Confirmed withdrawal time and applicable preparation status.

Keep the notice visually separate from new work. Show the quantity to stop preparing. Never add it to pending, ready or served counts.

Return the original instructions even when the replacement line was subsequently sent. A cancelled or departed ticket does not hide an unacknowledged notice.

**Errors.** Common read failures.

**Idempotency.** Read only.

**Realtime.** Refresh when a corresponding kitchen update arrives. Read again on reconnect.

## Acknowledge a retraction

`POST /api/kitchen-orders/retractions/{id}/acknowledge`

**Request.** An empty JSON object and the station 1.10 intent header.

**Validation.** Resolve the notice, original line and scoped restaurant order in the same tenant. Use the authenticated tenant user as the acknowledging person. An actor ID in the body is not accepted.

**Response.** 200 with `id`, `acknowledgedAt` and the authorized acknowledgement state. A repeat returns the original acknowledgement.

**Errors.** Common errors. Roll back on any failed update.

**Idempotency.** Conditional update while the acknowledgement is absent. Preserve the original actor and timestamp.

**Realtime.** Update the affected kitchen ticket so every authorized screen removes the notice. No new batch, bill change or financial effect.

## Kitchen presentation and reconnection

`src/app/c/[slug]/restaurant/kitchen/page.tsx` uses the server projections above.

- Replace the browser All Ready loop in `handleMarkAllReady` with one action.
- Check individual, Mark Served, bump and acknowledgement responses.
- Show the order number, type, batch number, table and assigned server when present.
- Render modifiers and preparation notes directly under the correct line.
- Mark retained paid tickets clearly. Keep paid state independent of the preparation colour.
- Show partial outcomes and retry only eligible work.
- Use stable kitchen line and batch IDs as React keys.
- Keep retractions visible across reloads until acknowledged.
- After a connection interruption, recover active batches and notices before treating the display as current.

Use `logAndBroadcast` only after successful commit. Preserve branch filtering and action authorization for WebSocket and SSE delivery. Generic database refreshes must never be interpreted as another accepted submission.
