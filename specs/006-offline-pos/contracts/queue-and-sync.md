# Queue and synchronization contract

Use the [device contract](device-and-readiness.md), [settlement contract](settlement-and-kitchen.md) and [review contract](review-and-recovery.md).

## 1. Permanent command identity

Every prepared restaurant command has the following identity from its first online or offline submission.

| Field | Rule |
|---|---|
| `formatVersion` | Supported immutable action format. |
| `actionId` | Permanent UUID. |
| `idempotencyKey` | Original operation UUID. |
| `deviceId` | Original branch enrollment. |
| `installationId` | Stable installation UUID from the signed grant. |
| `deviceSequence` | Increasing installation counter as decimal text. |
| `scope` | Original tenant, activity, branch, cashier, membership, profile, warehouse and applicable opening. |
| `grantId` | Original authority reference. |
| `snapshotId` | Original signed selling snapshot. |
| `clientOrderId` | Permanent local restaurant identity. |
| `restaurantOrderId` | Confirmed original order when available. |
| `operation` | Supported business command. |
| `dependsOn` | Ordered prerequisite action IDs. |
| `baseVersion` | Original confirmed version when available. |
| `capturedAt` | Original reported instant. |
| `body` | Immutable operation content. |
| `evidence` | Original authorized business facts. |
| `commandDigest` | Hash of the canonical immutable command. |
| `deviceProof` | Installation signature over scope and digest. |

Keep the underlying operation's station 1.10 `requestHash` separate.

Array order is significant. Use exact decimal text. Exclude mutable retry counters, response status and transport challenge from the original digest.

Freeze subsequent kitchen and payment evidence as separately signed records linked to the original identity.

## 2. First online submission

The prepared POS must persist the original command in IndexedDB before its first request.

The existing restaurant and sales routes accept the validated permanent identity through their prepared-register adapter. Require the complete identity for a prepared request on every direct order, line, send, settlement and completion route. Reject partial, invalid or mismatched prepared metadata. Never downgrade it to ordinary mode.

Every successful prepared online creation, header change, line change, send, settlement and completion must write its permanent result in the same transaction as the business effects.

Use one execution operation for prepared direct calls and later batch replay.

The direct route retains its existing business response and station 1.10 fingerprint.

A lost online response therefore leaves an identical durable client action and an authoritative server outcome.

No subsequent outage can convert it into a new offline sale.

Existing unprepared connected clients retain their supported online contract. Require no installation or permanent action fields on their existing online path. Shared order locks and payment guards apply to both populations.

## 3. Local acceptance

1. Verify the current actor, device, original opening and remaining authority.
2. Verify effective local operation permission.
3. Obtain the installation writer.
4. Check the bill revision, protected attempt and device counters.
5. Prepare the complete business projection, original command and encrypted recovery evidence.
6. Commit the required IndexedDB records together.
7. Wait for transaction completion.
8. Display the confirmed local state.

Store action identities before network delivery.

Do not clear the order, show a new kitchen instruction or report an accepted payment before the corresponding durable state exists.

A competing tab compares the same database revision. It cannot allocate another accepted receipt for a protected bill.

## 4. Original chain boundary

At synchronization, freeze a manifest for each affected order chain.

Include:

- Original tenant, branch, installation, cashier and opening.
- Client order ID and confirmed order ID where available.
- First and last action sequence.
- Ordered action IDs and immutable digests.
- Dependency identities.
- Protected payment status.
- Every included kitchen batch and frozen handoff revision.
- Manifest digest and installation signature.

Upload the manifest with the first part of the chain.

A manifest describes the complete original chain at its frozen boundary. Later local changes receive new sequences and a successor boundary.

Check opening state before applying the first action.

When the opening has closed, hold the complete unresolved chain before ordinary creation. From 5.6b send unpaid work to review §9. Preserve kitchen facts and apply the same disposition to offline batches from 5.6c. Protect uncertain money separately. Use review §11 only for confirmed late money.

Allow evidence transfer in bounded parts. A manager cannot approve an incomplete chain.

A missing prerequisite or frozen handoff revision blocks dependent application.

## 5. Hosted-service check

Use the existing `GET /api/health` response with `status`, `timestamp` and `version`.

Use `cache: "no-store"` and a finite timeout.

Check every five seconds while an active register needs loss detection.

Show the unsuccessful service check within ten seconds.

The service worker must never answer this request with a cached result.

`navigator.onLine` and socket state are hints.

A successful health response establishes service reachability only.

A confirmed authentication refusal requires authority recovery. A transport error alone cannot establish revocation.

## 6. Upload a batch

`POST /api/pos/offline/sync`

**Permission.** Current authenticated original company cashier, matching enrolled installation and current effective access.

Verify each action against its original scope independently.

**Request.**

```json
{
  "formatVersion": 1,
  "deviceId": "10000000-0000-4000-8000-000000000001",
  "currentGrantId": "20000000-0000-4000-8000-000000000001",
  "challengeId": "30000000-0000-4000-8000-000000000001",
  "deviceProof": "base64url-signature",
  "chains": [
    {
      "clientOrderId": "40000000-0000-4000-8000-000000000001",
      "firstSequence": "41",
      "lastSequence": "43",
      "digest": "sha256-hex"
    }
  ],
  "actions": [
    {
      "actionId": "50000000-0000-4000-8000-000000000001",
      "idempotencyKey": "60000000-0000-4000-8000-000000000001",
      "deviceSequence": "41",
      "clientOrderId": "40000000-0000-4000-8000-000000000001",
      "operation": "line.add",
      "capturedAt": "2026-12-12T16:04:18.000Z",
      "body": {
        "restaurantOrderItemId": "70000000-0000-4000-8000-000000000001",
        "itemId": "80000000-0000-4000-8000-000000000001",
        "quantity": 2,
        "unitPrice": "0.250"
      }
    }
  ]
}
```

The example abbreviates common scope, original grant, dependencies, signed manifests and evidence.

Require the complete current action format.

Limit requests to 50 actions, 2 MiB encoded content and 256 KiB per action.

Allow large chains to continue across requests. Preserve original identities and manifest boundaries.

Validate sequence, ancestry, supported operations and required evidence.

### Response

Return 200 with explicit outcomes for processed and held actions.

```json
{
  "serverTime": "2026-12-12T18:06:30.000Z",
  "deviceId": "10000000-0000-4000-8000-000000000001",
  "results": [
    {
      "actionId": "50000000-0000-4000-8000-000000000001",
      "deviceSequence": "41",
      "outcome": "confirmed",
      "restaurantOrderId": "90000000-0000-4000-8000-000000000001",
      "restaurantOrderItemId": "70000000-0000-4000-8000-000000000001",
      "updatedAt": "2026-12-12T18:06:29.456Z"
    }
  ],
  "refreshRequired": true
}
```

| Outcome | Client behaviour |
|---|---|
| `confirmed` | Persist the committed business result and release eligible dependencies. |
| `replayed` | Recover the original result without repeating its effects. |
| `blocked` | Retain the action behind its unresolved prerequisite. |
| `conflict` | Display the reason and authorized review operation. |
| `rejected` | Preserve the definitive refusal and evidence. |
| `pending_verification` | Retain payment protection and the original review reference. |
| `quarantined` | Stop ordinary application and retain protected transfer state. |
| `retry` | Retry the identical command after temporary failure. |
| `resolved` | Persist the final authorized disposition. |

Terminal results additionally return the authorized state:

```text
awaiting_report
unmatched
inconsistent
matched_approved
matched_declined
```

A matched approval awaiting late-sale posting remains unresolved.

A matched decline becomes final only after the unpaid outcome and release of payment protection are confirmed.

An unmatched attempt remains visible and protected.

A missing, unreadable or incomplete result remains unknown.

### Batch-level errors

| Status | Meaning |
|---|---|
| 400 | Invalid request, operation or sequence. |
| 401 | Online authentication required. |
| 403 | Invalid device proof or confirmed access loss. |
| 404 | Concealed installation or unauthorized resource. |
| 409 | Incompatible format, changed enrollment or recovery requirement. |
| 413 | Request too large. |
| 422 | Changed identity content or invalid immutable evidence. |
| 429 | Rate limited. |
| 503 | Temporary service failure or in-progress request. |

A batch can have a committed prefix when transport is interrupted.

Retain every unanswered original action.

## 7. Server execution

Use one outer tenant transaction per original command.

### Permanent reservation

1. Validate original provenance and current access.
2. Resolve the existing permanent action or reserve the missing identity.
3. Compare device, actor, command identity, sequence and immutable digest.
4. Reject changed content under an existing action or key.
5. Recover a matching authorized original result before stale business checks.
6. Check required predecessor outcomes and chain completeness.

Use unique constraints to serialize concurrent initial reservations. Re-read the winner after a uniqueness race.

### Business savepoint

Create a savepoint inside the current tenant transaction.

Run the underlying station 1.10 reservation and restaurant or financial implementation within that boundary.

Use a separate deferred-effect collection for this attempt.

Preserve `runIdempotentWrite`, `resolveMembership`, `hashRequest`, original operation branch and authorization checks.

Do not make an internal HTTP request or open an independent database transaction for the underlying command.

### Successful result

Release the savepoint.

Persist the permanent result, confirmed business references and audit facts.

Commit the outer transaction.

Flush deferred effects only after commit.

### Definitive failure

Catch an applicable `AbortWrite` or classified business refusal.

Roll back to the savepoint. Discard its deferred effects.

Retain the permanent reservation. Record the original evidence, definitive reason, review and history inside the same outer transaction.

Commit that result.

A competing retry receives the recorded review outcome.

### Temporary failure

Roll back incomplete business work and successful reservations.

Return a retryable outcome. Preserve all existing accepted identities.

A failure to record a definitive conflict rolls back the outer transaction. No partial business effect or unrecorded accepted review can survive.

## 8. Dependency ordering

Resolve each command's actual `expectedUpdatedAt` from its original confirmed version or the result of its accepted predecessor.

Never acquire an unrelated newer version to make an old mutation succeed.

| Sequence | Bill | Action | Result |
|---:|---|---|---|
| 1 | A | Create | Confirmed. |
| 2 | A | Add deactivated item | Conflict. |
| 3 | A | Send | Blocked by 2. |
| 4 | B | Create | Confirmed. |
| 5 | B | Settle | Confirmed. |
| 6 | A | Settle | Blocked by 2 and 3. |

The server retains all six identities.

An authorized resolution explicitly establishes which later actions remain valid.

A rejected physical payment remains a blocker until its money disposition is recorded.

## 9. Permanent duplicate protection

For prepared registers a tenant and client order ID identify one permanent restaurant order.

A tenant and action ID identify one original command.

A tenant and offline idempotency key identify one immutable command.

An identical authorized retry recovers the original result beyond ordinary key cleanup.

A different creation command using the same client order identity cannot add the first lines twice.

A matching original settlement returns the existing sale and invoice.

A different settlement against an invoiced order creates a financial conflict.

A replay cannot:

- Allocate another invoice.
- Consume another allowance.
- Create another payment.
- Change customer exposure again.
- Repeat stock or recipe consumption.
- Make another ledger posting.
- Create another kitchen batch.
- Republish an original creation.
- Start another original print.

Append an authorized replay history entry without repeating the business effect.

## 10. Recover interrupted online checkout

Persist the original `CheckoutAttempt` and restaurant command before transmission.

Retain:

- Original `checkoutId`.
- Original method and endpoint.
- Original normalized body.
- Original key.
- Original restaurant association.
- Original start time and outcome.

Missing legacy method metadata means POST.

Import surviving legacy session-storage attempts before invoking the existing expiry-removing reader.

Preserve the historical `sale.create` fingerprint, including `normalizePerformers`.

An unknown response, missing sale ID, interrupted connection or ordinary authentication expiry cannot create a replacement payment.

Use `attemptMatchesCheckout` before clearing a visible cart.

Recover a committed sale through its permanent result and verified restaurant association.

An old attempt lacking trustworthy proof remains available for review.

## 11. Durable linked completion

Before acknowledging a locally completed restaurant sale as fully synchronized, persist its required `order.complete` command.

Use one stable completion key and the original sale ID.

Record the confirmed payment and pending completion locally in the same result-application transaction.

A payment retry cannot create another completion identity.

A paid order awaiting completion remains protected against editing and payment.

Execute the versioned linked completion through station 5.0's operation.

A lost completion response recovers the permanent completion result.

Never call a fire-and-forget completion as the only recovery path.

## 12. Retry and connection interruption

Use one active uploader for the installation.

Retry temporary failures after 1, 2, 4, 8, 16 and 30 seconds with bounded jitter.

Respect a longer server `Retry-After`.

Trigger immediate recovery after authorized reconnect, application launch, visibility restoration and manual retry.

Coalesce simultaneous triggers.

Changing a connection state never changes action identity.

An interrupted uploading action becomes unknown after restart.

A failed service check cannot reset maximum age or imply revocation.

## 13. Outcome refresh and waiting count

`GET /api/pos/offline/actions?deviceId={deviceId}&cursor={cursor}`

**Permission.** Current authorized original cashier with matching installation proof and original scope.

Return changed outcomes for accessible original actions. Apply current branch and action checks before pagination.

Include original IDs, confirmed references, review state, terminal match state and applicable final disposition.

Use stable ordered continuation and bounded pages.

Read only.

Return 401 for expired authentication, 403 for confirmed authority loss and 404 for concealed devices.

A revoked installation uses only recovery challenges, protected intake and final acknowledgement.

Compute the visible waiting count from distinct non-final action IDs.

Count each original action once even when it has a review or terminal escalation.

Include unknown, rejected, blocked, pending, unresolved quarantine and uncertain prepared attempts.

Retain unresolved financial amounts separately.

Report synchronized only after final authorized outcomes and complete required refresh.

## 14. Refresh selling information

Refresh current membership, permissions, enrollment, opening, profile, menu, tax, allocation generation, running bills, kitchen state and applicable table information.

Apply a new snapshot only after complete validation.

Merge confirmed results with unresolved local overlays.

Do not replenish a shared installation balance merely because a new cashier downloaded a snapshot.

Do not overwrite an uncertain payment, original handoff or proved historical price.

## 15. Events

Use existing WebSocket and SSE delivery through `server.ts` and `src/lib/websocket/`.

Preserve the planned station 5.0 scoped kitchen envelope.

A branch-scoped recipient receives:

```text
type
action
tenantId
id
timestamp
restaurantOrderId
userId when present in the original event
```

`id` identifies the kitchen batch.

Apply current membership, branch and permission checks before delivery.

Publish existing committed restaurant, kitchen, sale and opening changes through deferred effects.

Do not send terminal reports, queued payloads, grants, customer balances or private review evidence.

Use persisted reads for missed notifications.

The manager reconciliation screen refreshes its authorized queue after relevant operations, on focus and during connected reconciliation.

A socket event never confirms an outstanding client command.
