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

1. Resolve current authenticated membership.
2. Match the event's tenant.
3. Check the restaurant parent's branch against current scope.
4. Check the applicable current action permission.
5. Deliver only the authorized event projection.

Revoked membership, lost branch access or removed kitchen permission prevents further delivery. Refresh or invalidate existing subscriptions when access changes.

A company-only table event remains restricted to company-level access.

Scoped kitchen events may carry the authorized change identity. Resolve submitted allocation details through a fresh scoped read.

The event transport never grants additional authority to read the referenced resource.

### Submission guarantee

A successful non-empty send commits exactly one `kitchen_orders` row and all its allocations.

Schedule at most one creation notification through deferred `logAndBroadcast` for that batch.

The normal successful path publishes one creation. A rollback, empty operation or replay publishes none.

A process interruption after commit but before deferred publication can produce zero publications. The persisted batch remains authoritative.

Do not publish an additional creation when recovering a command or reading a missing batch.

Each authorized screen consumes the submission identity once, whether it arrives through live delivery, duplicate transport delivery or reconciliation.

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

A null legacy `submittedQuantity` identifies the documented operational baseline. Never present an inferred historical quantity as verified.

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

A newly submitted batch remains readable by authorized identity after leaving the active display.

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
- Next page tuple when more results remain.
- Server scan boundary and safe next cursor.

Resolve submitted instructions through scoped detail or the complete confirmed order projection.

### Cursor and delayed commits

Take the upper scan boundary from the database clock.

Use a current database timestamp for confirmed kitchen writes. Avoid transaction-start defaults when stamping a late ticket change.

The 30-second overlap covers changes committed around ordinary page reads.

A transaction that started earlier may still commit after several reads. The server must avoid advancing the completed cursor beyond an older in-flight application write that could fall outside the overlap.

Use a conservative database transaction boundary for this protection. Restrict activity-clock inspection to the application's database and database role. Read timing information only. Do not expose backend metadata to clients or require broader database privileges.

When a safe boundary cannot be established, retain the previous completed cursor. Continue refreshing active tickets, outstanding notices and the current bill independently.

Apply the cycle limits below even when the completed cursor cannot advance.

### Bounded reconciliation

Each reconciliation cycle processes at most ten pages of 100 records.

Start from the previous completed cursor minus 30 seconds, or continue an unfinished scan using its existing tuple and upper boundary.

When the tenth page has further results:

1. Show the translated refreshing state.
2. Perform a full authorized active-ticket reload.
3. Refresh outstanding notices and the selected POS bill independently.
4. Preserve the unfinished scan boundary and last successful page tuple.
5. Resume the remaining identities in the next cycle.
6. Keep the prior completed cursor until every required page and detail read succeeds.

The full active reload must not mark departed identities as processed.

Use one in-flight reconciliation per view. Avoid overlapping cycles.

A failed page preserves the last safe state. Retry the unconfirmed portion without losing earlier committed identities.

When the backlog clears, complete the cursor advancement and remove the refreshing state after authoritative active data is current.

Test more than 1,000 eligible updates, an interrupted page, repeated timestamps and a delayed writer committing beyond the nominal overlap.

The normal acceptance workload is up to 50 concurrent batches. Verify the excessive-backlog fallback separately.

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

An identity already being resolved must not start a second display operation.

A failed detail read remains recoverable. Record successful observation only after authorized confirmation.

A quickly departed dine-in batch counts as delivered when the screen's recovery read returns its identity. Never restore it to active preparation.

**Errors.** Common read failures. Preserve the last confirmed cursor. Never perform another send to recover a missed notification.

**Idempotency.** Read only. Repeated pages and overlapping records are deduplicated.

**Realtime.** Reconciliation emits no kitchen creation.

### Delivery acceptance

Verify producer and consumer separately.

| Test | Required result |
|---|---|
| Producer | Exactly one committed batch per successful non-empty send. At most one kitchen creation publication for that batch, including retries. |
| Ordinary publication | One creation notification on a successful uninterrupted deferred-effects path. |
| Commit-before-publication interruption | One persisted batch, zero creation publications and successful reconciliation without another send. |
| Consumer | Deliver a creation identity twice. Each authorized kitchen screen observes the submission once. |
| Rapid submissions | Distinct batch IDs remain observable despite refresh debounce. |
| Connected timing | Measure from POS receipt of confirmed send to the active batch appearing on a connected kitchen display on the same local network. Maximum 2 seconds. |
| Promptly departed dine-in batch | A recovery read returns its identity. Count delivery without restoring active work. |
| Lost notification | Suppress live delivery without disconnecting the transport. The 15-second reconciliation recovers the batch within 20 seconds. |
| Correction timing | Apply the same confirmation-to-display measurement to withdrawal and remaining work. Maximum 2 seconds, or 20 seconds with deliberately lost notification. |
| Workload | Verify the timing targets at up to 50 concurrent batches. |
| Excessive backlog | Stop after ten pages, show refreshing, reload active work and continue the unfinished scan without losing identities. |

## Advance one kitchen item

`PUT /api/kitchen-orders/{id}/items/{itemId}`

The minimum protection in this contract ships in PR 1.

**Request.**

```json
{
  "expectedStatus": "pending",
  "expectedRemainingQuantity": 2,
  "status": "preparing"
}
```

**Validation.** Resolve the visible restaurant parent. Lock the restaurant order, ticket and allocation.

Require both displayed prior status and displayed remaining quantity.

| From | To |
|---|---|
| `pending` | `preparing`, `cancelled` |
| `preparing` | `ready`, `cancelled` |
| `ready` | `served`, `cancelled` |
| `served` | None |
| `cancelled` | None |

Use the existing `validItemTransitions` rules through a shared transition function.

Check current remaining quantity after subtracting withdrawals.

If a concurrent correction changes two remaining portions to one, a request expecting two fails even if preparation status remains pending.

Reject status-only updates. Refuse exhausted allocations, departed tickets and cancelled restaurant work.

Update the targeted allocation only. Never copy its status blindly to `restaurant_order_items.status` or another allocation.

Preparation cancellation changes preparation only. A financial withdrawal requires the restaurant-order operation, Q2 reason and audit.

**Response.** 200 with confirmed item, aggregate ticket state, remaining quantity, progress and active state.

Record departure when final active preparation ends. Keep an unpaid restaurant order available for settlement.

**Errors.**

- 400 for an invalid transition or missing required expectation.
- 404 for inaccessible work or invalid ancestry.
- 409 for an unexpected prior status, changed remaining quantity, exhausted work or a departed ticket.

Return the fresh authorized ticket and current allocation on conflict.

**Idempotency.** Replay an accepted change without advancing another step. A fresh attempt with obsolete expectations receives a conflict.

**Realtime.** Publish a committed kitchen update. Refresh the related order's preparation projection.

### Aggregate status and progress

Use the precedence in [data-model.md](../data-model.md#aggregate-status).

Exclude zero-remaining and cancelled quantities from eligible preparation.

- No eligible quantity gives cancelled.
- All eligible quantities served gives served.
- Ready and served with ready work remaining gives ready.
- All eligible quantities pending gives pending.
- Other mixtures give preparing.

Count remaining portions, including served progress. A partial withdrawal retains the surviving allocation's status.

Do not change individual terminal history to force an aggregate state.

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

**Idempotency.** A readable partial result completes the stored attempt. An identical retry returns its original result. A new retry processes remaining eligible work only.

**Realtime.** Publish a kitchen update when confirmed work changes. An unchanged result and an idempotent replay emit no update.

## Mark ready lines served

`PUT /api/kitchen-orders/{id}`

**Request.** `action: "mark_served"`.

**Processing.** Apply ready-to-served transitions only. Preserve pending, preparing and terminal work.

Use the same per-line savepoint and checked outcome handling as All Ready.

**Response.** 200 with confirmed statuses, results, progress and active state.

Record departure when no active preparation remains.

**Errors, permission and scope.** Same as All Ready.

**Idempotency.** An already served quantity cannot be served again.

**Realtime.** Publish a kitchen update after a confirmed change.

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

`src/app/c/[slug]/restaurant/kitchen/page.tsx` uses confirmed server projections.

- Send both individual expectations from PR 1.
- Check individual responses and show fresh state after a conflict.
- Replace unchecked `handleMarkAllReady` and `handleMarkAllServed` loops with server commands in PR 3.
- Check bump and acknowledgement results.
- Show order number, service type, batch, optional table and assigned server.
- Render modifiers and notes under each accepted item name.
- Keep the paid marker distinct from preparation state.
- Show partial results and retry only eligible work.
- Use stable ticket and allocation IDs as React keys.
- Keep withdrawal notices across reloads until acknowledged.
- Recover persisted identities, active work and notices after reconnect.
- Show refreshing status during excessive backlog recovery.
- Translate all confirmation, failure, conflict and freshness messages.

Use `logAndBroadcast` through deferred effects. Publish at most one creation per committed batch. Enforce current permission and scope on WebSocket and SSE delivery.
