# Kitchen interface contract

The kitchen consumes committed submissions.

Financial corrections belong to the [restaurant order contract](restaurant-orders.md). The [data model](../data-model.md) defines submitted, remaining and legacy quantities.

## Access and delivery

Resolve `authWithCompany()` and apply `requirePermission(session, 'manageRestaurantOrders')` to kitchen reads and writes.

Use tenant context. Filter kitchen work through the parent restaurant order's `branch_id`.

Use `scopeOf`, `branchFilter`, `visibleRow` and `assertRowFoundInScope` as applicable.

Qualify every tenant-owned parent and child relation.

A missing or concealed ticket, allocation or withdrawal notice returns 404.

Use `validateParams`, `validateSearchParams` and `validateBody`.

Apply the [common error and retry rules](restaurant-orders.md#common-rules).

Use station 1.10 command recovery and state-based guards.

### Event-delivery authorization

Implement delivery authorization in PR 1 before publishing the first new kitchen event.

For WebSocket and SSE delivery:

1. Resolve current authenticated membership.
2. Match the event tenant.
3. Check the restaurant parent's branch against current scope.
4. Check the applicable current action permission.
5. Deliver only the authorized event projection.

Revoked membership, lost branch access or removed kitchen permission prevents subsequent delivery. Invalidate or refresh subscriptions when access changes.

A company-only table event remains restricted to company-level access.

Event delivery never grants extra authority to read the referenced resource.

### Submission guarantee

A successful non-empty send commits exactly one `kitchen_orders` row and all its allocations.

Schedule at most one creation notification through deferred `logAndBroadcast` for that batch.

The notification carries `restaurantOrderId` and the batch identity. The existing event envelope carries the authorized resource identity and event action.

A branch-scoped connection receives exactly the B19 identity-only keys that the source event carries (`type`, `action`, `tenantId`, `id` and `timestamp` always; `userId` only when the source event has one, because JSON serialization drops an undefined `userId` on both WebSocket and SSE) plus `restaurantOrderId`; `id` is the batch identity. No other key is added and no line content is sent. A company-level connection keeps today's payload. The existing branch check runs before delivery, so a scoped connection never receives an event for an order outside its branches (PM A2).

The ordinary successful path publishes one creation. A rollback, empty operation or replay publishes none.

Interruption after commit and before publication can produce zero publications.

Reading a missing batch or recovering a command does not publish another creation.

Each authorized connected screen observes a submission once.

The screen resolves submitted lines, quantities, modifiers and notes through scoped persisted detail.

Deduplicate repeated creation delivery before debouncing ordinary refreshes.

A subsequent state update to an observed batch remains applicable. Deduplication must not discard changed quantities, paid state or departure.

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
| `totalItems`, `pendingItems`, `preparingItems`, `readyItems`, `servedItems` | Quantity-based progress. |

Each item includes `id`, `restaurantOrderItemId`, `itemName`, `submittedQuantity`, `retractedQuantity`, `quantity`, `modifiers`, `notes` and `status`.

`quantity` is the remaining allocation quantity.

A null historical `submittedQuantity` identifies a legacy baseline.

Return the database server time associated with the active read in an `X-Server-Time` response header. Preserve timestamp precision needed for reconciliation.

Exclude:

- Headers without allocations.
- Tickets with `left_screen_at` set.
- Fully withdrawn or fully served tickets.
- Tickets with no eligible preparation.
- Cancelled restaurant orders.
- Legacy work already completed before migration.

A completed legacy parent qualifies only through the verified sale and frozen-baseline predicate in [Legacy visibility](../data-model.md#legacy-visibility).

Retain eligible paid takeaway, delivery and automatic dine-in settlement work until bump or full service, whichever occurs first.

A completed restaurant parent alone cannot suppress eligible retained work.

**Errors.** Common read errors. Show a freshness warning after failed refresh.

**Idempotency.** Read only.

**Realtime.** Subscribe to authorized kitchen and restaurant changes. Refresh after reconnect and reconcile every 15 seconds while connected.

## Read a submitted batch

`GET /api/kitchen-orders/{id}`

**Request.** Validated batch UUID.

**Response.** Return the authorized service and quantity projection, original submitted allocations, preparation instructions, current statuses and departure state.

A numbered batch remains readable after leaving the active display.

Exclude tender details, balances and withdrawal values.

**Errors.** 404 for absent or concealed work.

**Idempotency.** Read only.

**Realtime.** A creation notification identifies this resource. Reading detail creates no additional submission.

## Reconcile persisted batch identities

Extend `GET /api/kitchen-orders` with a validated reconciliation read.

Use the existing persisted kitchen headers.

```text
GET /api/kitchen-orders?updatedSince=2026-12-12T16%3A30%3A00.000Z&pageSize=100
```

**Permission.** Same kitchen read permission and branch checks.

Authorized POS bill views reconcile their orders through complete scoped restaurant detail.

**Request.**

| Parameter | Rule |
|---|---|
| `updatedSince` | Starting cursor timestamp for an incremental cycle. |
| `pageSize` | Maximum 100. The normal client requests 100. |
| `afterUpdatedAt` | Exact timestamp of the previous page's last row. |
| `afterId` | Exact previous page's last UUID. Required with `afterUpdatedAt`. |

Reject incomplete continuation tuples and invalid timestamps.

Do not combine reconciliation with `activeOnly=true`.

Include authorized numbered submissions that have already departed. Include withdrawals, paid projection changes and other updates to tracked kitchen work.

Preserve the distinction between historical legacy records and new submissions.

**Response.** Return a bounded page containing:

- Batch and order IDs.
- Batch number when available.
- Original submission time.
- Latest confirmed update time.
- Current remaining-work and departure state.
- Last row tuple and whether another page is available.
- Server time for the read.

Resolve complete submitted instructions through scoped detail or an equivalent complete confirmed batch projection.

### Cursor and delayed commits

The cursor is the `(updated_at, id)` tuple of the last successfully read and applied row.

On mount:

1. Load all authorized active tickets.
2. Add their identities to the observation baseline.
3. Read the returned server time.
4. Initialize the cursor to `(serverTime - 30 seconds, '')`.

The first page of each incremental cycle uses:

```text
(updated_at, id) > (cursor.updated_at - 30 seconds, '')
ORDER BY updated_at ASC, id ASC
LIMIT 100
```

The empty string represents the ordering position before every UUID. Implement this lower boundary using inclusive timestamp comparison. Never cast the empty string to UUID.

For each later page in the same cycle use:

```text
(updated_at, id) > (afterUpdatedAt, afterId)
ORDER BY updated_at ASC, id ASC
LIMIT 100
```

Do not subtract the overlap again between pages.

Advance the cursor only after applying confirmed rows. Keep the existing cursor when a cycle returns no rows.

Deduplicate repeated rows by batch ID. Apply later confirmed versions.

### Bounded reconciliation

Run each incremental cycle:

- Every 15 seconds while connected.
- Immediately after reconnect.
- On visibility restoration.

Read at most ten pages of 100 rows per cycle.

When the ten-page limit is reached, show refreshing, reload all authorized active tickets and reset the cursor from that read's server time.

Use the same full reload when the server cannot supply the required boundary.

Discard the unfinished continuation after the full reload. A full cursor reset starts a new screen session (PM A1): batches already active are shown from the full read without replaying the new-order alert, and cards are keyed by batch identity.

Every full reload also reads, within the same scope, batches that departed since the previous cursor and every batch whose departure or update falls in the last 12 minutes (the 10-minute transaction bound plus reload latency and margin), so a batch that departed before its first display is still observed once (PM I4). The departed-since read pages until exhausted, using the same ordered tuples and page size, and is not cut by the ten-page limit of the incremental read; a fallback, cursor reset or backlog truncation therefore never drops an unseen departed identity.

When the full read lacks a server time, keep the refresh warning and retry the full read. Never guess a client-side boundary.

Perform a full active reload at least every 60 seconds. Run any due incremental read first.

The full reload replaces the active projection. Remove cards missing from the confirmed active result.

This protects active tickets from transactions whose update timestamps predate the overlap.

Do not retain an unbounded incremental scan.

### Consumer processing

- Capture live creation identities before ordinary refresh debounce.
- Read persisted batch details for newly observed submissions.
- Keep one observation per tenant and batch identity for the active screen session. The session is in memory and ends on reload, new sign-in, branch-scope change or full cursor reset (PM A1).
- Ignore duplicate creation notifications.
- Apply later confirmed changes to the same identity.
- Remove departed and fully withdrawn work.
- Reduce partially withdrawn work to surviving quantities.
- Preserve independent retraction notices.
- Never restore a departed batch as active preparation.
- Refresh selected restaurant orders and running-bill projections.
- Refresh authorized table availability independently of batch changes.
- Clear unauthorized state and subscriptions after scope loss.

A failed detail read does not establish successful observation. Retry the scoped read through reconciliation.

An authorization refusal removes inaccessible state.

### Delivery acceptance

Use up to 50 concurrent batches on the same local network.

| Condition | Required observation |
|---|---|
| Normal successful send | Exactly one recorded batch. At most one creation publication. One observation per screen within 2 seconds of POS confirmation. |
| Duplicate transport delivery | One observation per screen. No duplicate card or quantity. |
| Lost live creation notification | Observation through reconciliation within 20 seconds of confirmed send, or 60 seconds from commit for a late commit older than the overlap (SC-001). |
| Lost response to committed send | Observation within 20 seconds of the server's commit time, or 60 seconds for a late commit older than the overlap (SC-001). |
| Interruption after commit before publication | Zero creation publications are possible. Reconciliation recovers the committed identity. |
| Correction | Confirmed withdrawal and remaining work within 2 seconds normally or 20 seconds after lost notification. |
| Settlement or cancellation | Correct paid state and departure within 2 seconds normally or 20 seconds after lost notification. |
| Completion or cancellation | Associated table status visible within 2 seconds normally or 20 seconds after lost notification. |
| Departed before first display | Recovery read identifies the batch once. No active card is recreated. |
| Delayed transaction older than overlap | The next full active reload discovers surviving active work within 60 seconds of commit. A late-committing batch that has already departed is returned by the 12-minute departed window and observed once. Request transactions are short. A transaction held open longer than 10 minutes is a server fault, outside this guarantee: it is logged as an error with the transaction's age and route, so Ops sees it in the post-deploy and daily checks (PM, 2026-12-12). |
| Excessive backlog or missing boundary | Show refreshing, reload all active tickets and reset the cursor. |

**Delayed-commit example.** A batch receives `updated_at` at 18:00:02. Concurrent activity advances the cursor to 18:00:45. The first transaction commits at 18:00:50. The next incremental read may exclude it. The next complete active reload must show it by 18:01:50 if it remains active.

**Departed-batch example.** A creation notification is lost at 18:10:01. The previously submitted dine-in batch departs at settlement at 18:10:03. A reconciliation read at 18:10:15 returns its ID and departure state. Count one observation and display no active preparation.

## Advance one kitchen item

`PUT /api/kitchen-orders/{id}/items/{itemId}`

This operation and both bulk controls ship in PR 1.

**Request.**

```json
{
  "expectedStatus": "pending",
  "expectedRemainingQuantity": 2,
  "status": "preparing"
}
```

**Validation.** Resolve the visible parent. Lock the order, ticket and allocation.

Require both displayed prior status and remaining quantity.

| From | To |
|---|---|
| `pending` | `preparing`, `cancelled` |
| `preparing` | `ready`, `cancelled` |
| `ready` | `served`, `cancelled` |
| `served` | None |
| `cancelled` | None |

Use the existing `validItemTransitions` rules through a shared transition function.

Check current remaining quantity after withdrawals.

If a concurrent correction changes two portions to one, a request expecting two fails even if status remains pending.

Reject status-only updates, exhausted allocations, departed tickets and cancelled restaurant work.

Update the targeted allocation only. Never copy its status to `restaurant_order_items.status` or another allocation.

Preparation cancellation changes preparation only.

**Response.** 200 with confirmed item, aggregate ticket state, remaining quantity, progress and active state.

Record departure when final active preparation ends. Keep an unpaid order available for settlement.

**Errors.**

- 400 for invalid transition or missing expectations.
- 404 for inaccessible work or invalid ancestry.
- 409 for unexpected prior status, changed quantity, exhausted work or departure.

Return the fresh authorized ticket and current allocation on conflict.

**Idempotency.** Replay accepted changes without advancing another step.

**Realtime.** Publish a committed kitchen update. Refresh the related order's preparation projection.

### Aggregate status and progress

Use [Aggregate status](../data-model.md#aggregate-status).

Exclude zero-remaining and cancelled quantities.

- No eligible quantity gives cancelled.
- All eligible quantities served gives served.
- Ready and served with ready work remaining gives ready.
- All eligible quantities pending gives pending.
- Other mixtures give preparing.

Count remaining portions, including served progress.

A partial withdrawal retains surviving status.

Never rewrite terminal history to force an aggregate result.

## Mark all eligible items ready

`PUT /api/kitchen-orders/{id}`

**Request.**

```json
{
  "action": "all_ready"
}
```

**Processing.**

1. Require a visible active ticket and lock its restaurant parent.
2. Lock remaining allocations in stable ID order.
3. Skip ready, served, cancelled and zero-remaining lines.
4. Advance pending lines through preparing and then ready.
5. Advance preparing lines to ready.
6. Use a savepoint for each eligible allocation.
7. Roll back the affected allocation on recoverable failure.
8. Preserve successful results for other allocations.
9. Recompute aggregate status and quantity progress from confirmed rows.
10. Commit the result and successful changes together.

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

Report skipped allocations separately. Report failed work explicitly. An unchanged ticket with no eligible allocations receives no misleading success message.

**Errors.** Common request errors. A partial result shows the failed count and confirmed statuses. A lost result remains unknown until recovered.

**Idempotency.** A readable partial result completes the stored attempt. An identical retry returns that result. A new deliberate retry processes remaining eligible work only.

**Realtime.** Publish a kitchen update when confirmed work changes. An unchanged result and recorded replay emit no additional update.

## Mark ready lines served

`PUT /api/kitchen-orders/{id}`

**Request.**

```json
{
  "action": "mark_served"
}
```

**Processing.** Apply ready-to-served transitions only. Preserve pending, preparing and terminal work.

Use the same per-allocation savepoints and checked outcome handling as All Ready.

**Response.** 200 with confirmed statuses, results, progress and active state.

Record departure when no eligible preparation remains. This applies to retained paid tickets without requiring a subsequent bump.

**Errors, permission and scope.** Same as All Ready.

**Idempotency.** An already served quantity cannot be served again.

**Realtime.** Publish an update after a confirmed change.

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

Bump does not charge a guest, release a table, change restaurant quantities or acknowledge withdrawal notices.

A ticket already departed through full service or bump returns its original departure state.

**Errors.** Common errors. Conceal inaccessible work.

**Idempotency.** Set departure only when absent. Preserve the original time on repetition or a concurrent final-service action.

**Realtime.** Publish an update after the first confirmed departure.

Ticket PUT rejects blind changes that overwrite every child status.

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

Separate withdrawals from new preparation.

Exclude notices from preparation quantities and progress.

A later replacement, departure or cancellation cannot hide an outstanding notice.

**Errors.** Common read failures.

**Idempotency.** Read only.

**Realtime.** Refresh after applicable kitchen and restaurant updates, reconnect and the 15-second reconciliation.

## Acknowledge a withdrawal

`POST /api/kitchen-orders/retractions/{id}/acknowledge`

**Request.** Empty JSON object and station 1.10 intent header.

**Validation.** Resolve the withdrawal, original allocation and authorized restaurant parent inside the tenant.

Use the actual authenticated actor.

**Response.** 200 with `id`, `acknowledgedAt` and confirmed acknowledgement state.

A repeated operation returns the original acknowledgement.

**Errors.** Common errors. Roll back a failed update.

**Idempotency.** Update only while acknowledgement is absent. Preserve original actor and time.

**Realtime.** Publish the affected kitchen update so authorized screens remove the notice. Preserve financial evidence.

## Kitchen presentation and recovery

`src/app/c/[slug]/restaurant/kitchen/page.tsx` uses confirmed server projections.

PR 1 delivers the following together:

- Individual requests with both expectations.
- Checked individual responses and current state after conflicts.
- Ticket-level `handleMarkAllReady` and `handleMarkAllServed` commands.
- Visible complete, partial, failed and unknown outcomes.
- Eligible-only retries.
- Remaining-quantity progress.
- Checked bump and acknowledgement.
- Paid departure by bump or final service.

Update `kitchen-i18n.test.tsx` in the same PR. Preserve its Arabic action and label assertions. Replace obsolete per-item bulk URL and raw status expectations with ticket-level commands. Retain separate valid individual transition assertions.

PR 2 adds bounded reconciliation and connected recovery.

PR 3 completes order number, service type, batch, optional table, server, modifiers and note presentation.

Every changed control uses ui-sdk where available. Preserve translations, keyboard operation, focus, touch sizing and responsive behaviour.
