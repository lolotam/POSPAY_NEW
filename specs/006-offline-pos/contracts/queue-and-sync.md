# Queue and synchronization contract

Use the original restaurant and financial commands described in [settlement-and-kitchen.md](settlement-and-kitchen.md).

## 1. Command identity

An accepted command contains:

| Field | Rule |
|---|---|
| `formatVersion` | Supported action structure. |
| `actionId` | Stable UUID. |
| `idempotencyKey` | Original UUID. |
| `deviceId` | Original enrolled installation. |
| `deviceSequence` | Positive decimal-string counter. |
| `scope` | Original tenant, activity, branch, user, profile and applicable opening. |
| `grantId` | Original authority reference. |
| `snapshotId` | Original selling information when required. |
| `clientOrderId` | Permanent device-generated or existing confirmed local identity. |
| `restaurantOrderId` | Original confirmed UUID when available. |
| `operation` | Explicitly supported command. |
| `dependsOn` | Ordered prerequisite action IDs. |
| `baseVersion` | Exact confirmed version when the command starts from server state. |
| `capturedAt` | Device-reported instant. |
| `body` | Immutable validated operation content. |
| `evidence` | Required signed pricing, payment, kitchen and authority evidence. |
| `requestHash` | Canonical immutable command digest. |
| `deviceProof` | Signature binding the original command and scope. |

Recompute the canonical digest on the server.

Include operation and route-resource identity. Exclude delivery counters and mutable transport metadata.

Preserve array order. Use exact monetary text.

A different payload cannot replace an accepted action.

## 2. Local acceptance

Before confirming an action:

1. Verify the current scope and authority.
2. Check the opening and applicable local permissions.
3. Check that the previous local bill revision remains current.
4. Validate the requested change.
5. Allocate its stable identities.
6. Prepare signed evidence.
7. Commit the required IndexedDB records.
8. Wait for completion.
9. Present the confirmed local state.

Do not clear an order, present a new kitchen instruction or report payment success before the corresponding durable state exists.

Serialize double taps through the existing checkout protection and local revision.

A competing tab uses the same durable state. It cannot allocate another accepted payment or receipt for an already protected bill.

## 3. Hosted-service check

`GET /api/health`

Use the existing response with `status: "ok"`, `timestamp` and `version`.

Use `cache: "no-store"` and a finite timeout.

The service worker does not intercept this request with a cached response.

Check every five seconds while the active register needs connectivity detection. An unsuccessful check must become visible within ten seconds.

`navigator.onLine`, a local network connection and an open socket are hints.

An authenticated denial means the service responded. Resolve authentication or authority separately.

## 4. Upload a batch

`POST /api/pos/offline/sync`

**Permission.** Current authenticated company cashier matching the original action scope, enrolled device, current required permissions and valid authority.

Check each action individually.

A newly authenticated original cashier may recover an older accepted result after the grant expires. The expired grant alone cannot authorize new business writes.

Outstanding expired work follows the quarantine rules.

**Request.**

```json
{
  "formatVersion": 1,
  "deviceId": "40000000-0000-4000-8000-000000000001",
  "grantId": "50000000-0000-4000-8000-000000000001",
  "challengeId": "30000000-0000-4000-8000-000000000004",
  "deviceProof": "base64url-signature",
  "actions": [
    {
      "actionId": "10000000-0000-4000-8000-000000000011",
      "idempotencyKey": "10000000-0000-4000-8000-000000000012",
      "deviceSequence": "41",
      "clientOrderId": "20000000-0000-4000-8000-000000000001",
      "operation": "line.add",
      "dependsOn": [
        "10000000-0000-4000-8000-000000000010"
      ],
      "capturedAt": "2026-12-12T16:04:18.000Z",
      "body": {
        "clientLineId": "40000000-0000-4000-8000-000000000010",
        "itemId": "50000000-0000-4000-8000-000000000010",
        "quantity": 2,
        "unitPrice": "0.250"
      }
    }
  ]
}
```

The example omits repeated scope, proof and signed pricing fields for readability. They remain required.

Limit a request to 50 actions and 2 MiB of encoded content. Enforce the individual action limit.

Reject an oversized batch before processing. A client can split it without changing original commands.

Require increasing device sequence within the batch. Reject duplicate entries, invalid ancestry and unsupported operations.

### Response

Return 200 with one result for each processed or explicitly held action.

```json
{
  "serverTime": "2026-12-12T18:06:30.000Z",
  "deviceId": "40000000-0000-4000-8000-000000000001",
  "results": [
    {
      "actionId": "10000000-0000-4000-8000-000000000011",
      "deviceSequence": "41",
      "outcome": "confirmed",
      "restaurantOrderId": "60000000-0000-4000-8000-000000000001",
      "updatedAt": "2026-12-12T18:06:29.456Z",
      "restaurantOrderItemId": "40000000-0000-4000-8000-000000000010"
    }
  ],
  "refreshRequired": true
}
```

| Outcome | Meaning | Client action |
|---|---|---|
| `confirmed` | New business effect committed. | Persist result and release satisfied dependencies. |
| `replayed` | Original result recovered. | Apply the recorded identity once. |
| `blocked` | Required predecessor unresolved. | Hold this action. |
| `conflict` | Incompatible confirmed business state. | Display reason and available review. |
| `rejected` | Permanent validation or policy refusal. | Preserve evidence until disposition. |
| `pending_verification` | Original electronic outcome remains unconfirmed. | Preserve payment protection. |
| `quarantined` | Original authority cannot authorize replay. | Transfer to protected review. |
| `retry` | Temporary business-service interruption. | Retry the original command. |

A successful transport response does not imply every action succeeded.

An omitted, malformed or unreadable action result remains unknown.

Return only authorized resource projections.

### Batch-level errors

| Status | Meaning |
|---|---|
| 400 | Invalid structure, sequence or operation. |
| 401 | Online authentication required. |
| 403 | Device proof invalid or confirmed access loss. |
| 404 | Concealed device or inaccessible resource. |
| 409 | Unsupported client format, incompatible enrollment or required recovery. |
| 413 | Batch too large. |
| 422 | Invalid fingerprint or key reuse. |
| 429 | Rate limit. |
| 503 | Temporary failure or in-progress operation. |

A network failure after any prefix of the batch may leave committed work. Retain every unanswered identity. Retry the identical commands.

## 5. Replay procedure

For each action:

1. Authenticate the current caller and validate the installation.
2. Compare the original scope with current authorization.
3. Verify current tenant, account, user, membership and applicable permissions.
4. Verify the device proof and original evidence.
5. Resolve the permanent action and key.
6. If an authorized matching accepted result exists, return it before stale-version comparison.
7. Reject an identity or key reused with changed content.
8. Check predecessor results.
9. Resolve the confirmed order and applicable `expectedUpdatedAt`.
10. Invoke the existing transaction-bound business operation.
11. Store the durable outcome and audit record in the same transaction.
12. Flush effects after commit.

Use station 1.10's `runIdempotentWrite` and reservation semantics for the underlying command.

Preserve the current operation branch. If an `authorizeReplay` callback is used, it must enforce the complete required branch and resource checks.

Do not call an existing API endpoint over HTTP from inside a database transaction. Extract or reuse its transaction-bound operation.

Each action has its own transaction. An unrelated conflict cannot roll back committed independent work.

### Dependency example

| Sequence | Bill | Action | Result |
|---:|---|---|---|
| 1 | A | Create | Confirmed |
| 2 | A | Add deactivated item | Conflict |
| 3 | A | Send | Blocked by 2 |
| 4 | B | Create | Confirmed |
| 5 | B | Settle | Confirmed |
| 6 | A | Settle | Blocked by 2 and 3 |

The server retains all six identities.

Resolution of action 2 must explicitly establish which following actions remain valid.

## 6. Permanent duplicate protection

A tenant and client order ID identify one restaurant order forever.

A tenant and action ID identify one immutable command.

A tenant and idempotency key identify one immutable offline command.

A repeated action with the same fingerprint recovers its original result after seven-day key cleanup.

A repeated order creation with another command identity resolves the existing order identity only after authorization and content validation. It cannot add the first lines again.

A different settlement key on an already invoiced order enters payment conflict review.

A repeated original settlement key recovers the original sale, invoice and applicable completion state.

Replaying a confirmed result does not:

- Allocate an invoice.
- Create another tender.
- Consume another allowance.
- Update customer credit again.
- Deduct stock again.
- Post another ledger entry.
- Issue another kitchen batch.
- Publish another creation event.
- Print another original receipt.

Record the retry separately from the original business effect.

## 7. Recover an interrupted online checkout

Persist the original `CheckoutAttempt` on the prepared register before calling the sales writer.

Retain `checkoutId`, method, endpoint, body, key, `startedAt`, original scope and restaurant association.

Missing legacy method metadata means POST.

Preserve `sale.create`, route resources and the original normalized performer fingerprint.

The browser must recover surviving session-storage attempts before the 24-hour expiry logic removes them.

On a network error, unreadable success, missing sale ID, session expiry, 5xx or interrupted response:

- Mark the original result unknown.
- Protect the affected bill.
- Preserve its original submitted contents.
- Retry only the same command after authorization.
- Keep independent bills available.

A recorded successful result can finish through station 5.0's linked completion.

Use `attemptMatchesCheckout` before clearing any visible cart.

A stale legacy attempt with no provable result enters review. Do not reconstruct it from the current bill.

## 8. Retry and interruption

Use exponential backoff with a 30-second normal ceiling and bounded jitter.

Honor server `Retry-After`.

Retry immediately after an authorized reconnect or manual retry, subject to an existing in-flight request.

Resume when the application opens or returns to the foreground.

Persist the current attempt before transmission.

On restart, recover unanswered uploading actions as unknown.

Do not rely on timers surviving device suspension.

A brief successful service check cannot clear a grant expiry, move the last complete snapshot time or make an unanswered action confirmed.

## 9. Waiting count

Compute the count from distinct original action IDs in the active authorized scope.

Include prepared uncertain payments, queued actions, uploading actions, blocked actions, unknown results, conflicts, permanent rejections, pending electronic verification and unresolved quarantined work.

Count the same action once when it has a related review case.

A transport retry does not allocate a new count.

A final authorized disposition removes that action from the count.

Report `synchronized` only when every visible outstanding action has a final result and the required refresh succeeded.

## 10. Refresh after reconnect

Refresh:

- Current membership, restaurant access and device version.
- Opening, register and warehouse.
- Menu, modifiers, taxes, discounts and customer eligibility.
- Credit allocations and confirmed consumption.
- Running bills, order versions, table assignments and kitchen state.
- Authorized outstanding decisions and receipt associations.

Apply a new snapshot atomically.

Do not replace unresolved original evidence or a protected local payment with the current server bill.

Use the new price for new additions. Retain authorized historical evidence for existing lines.

## 11. Realtime

Continue the existing WebSocket and SSE delivery paths.

Use station 5.0's planned resource-specific authorization.

A branch-scoped kitchen creation contains:

```json
{
  "type": "kitchen-order",
  "action": "created",
  "tenantId": "10000000-0000-4000-8000-000000000001",
  "id": "20000000-0000-4000-8000-000000000001",
  "restaurantOrderId": "30000000-0000-4000-8000-000000000001",
  "timestamp": "2026-12-12T18:06:30.000Z"
}
```

Use the exact entity and action conventions of the merged station 5.0 implementation.

Preserve `userId` only when the original event has it. Do not add local prices, customer details, tender information, handoff evidence or grant data.

Check live membership, branch and applicable permission before delivery.

Company-level recipients retain the existing authorized payload.

A committed business operation schedules at most one creation publication through deferred effects.

A lost publication is recovered through persisted reads.

Never treat a financial or kitchen notification as a substitute for authorized action acknowledgement.
