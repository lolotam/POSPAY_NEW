# Contract: Service appointments

**Base** `/api/service-appointments` · [Access](access.md) · [Calendar](calendar.md) · [Model](../data-model.md)

## Endpoints

| Method and suffix | Request | Success |
|---|---|---|
| GET collection | `branchId, day`, optional `staffUserId, cursor, pageSize` | Scoped rows intersecting the branch day, current state and next cursor. Include released rows labelled as free. |
| GET `/options` | `branchId, kind` (customer, staff or service), optional search and page | Minimal authorised options. Services include duration and buffer. |
| GET `/[id]` | ID, optional history cursor | Current row, version, ordered snapshots, resolution flag, permitted actions and scoped events. |
| POST `/preview` | Create or move intent below, no key | Derived times, totals, zone, offset, availability and preview revision. Does not hold time. |
| POST collection | Create intent and preview revision | 201 with receipt. |
| POST `/[id]/move` | Move intent and preview revision | 200 with receipt. |
| POST `/[id]/status` | `expectedVersion, action` (confirm, arrive, complete or cancel), `reason` only for cancel | 200 with receipt. |
| GET / PUT `/buffers/[itemId]` | Company catalogue access. PUT takes `expectedVersion, bufferMinutes` | Current default and revision on GET, revision receipt on PUT. |
| GET `/[id]/pos-draft` | `branchId, expectedVersion` | [Q9 draft](pos.md). |

Create intent contains `branchId, customerId, staffUserId, serviceItemIds[], scheduledDate, scheduledTime` and optional `offsetMinutes`. Move contains `appointmentId, expectedVersion, branchId, staffUserId, scheduledDate, scheduledTime` and optional offset. Match path ID. Reject empty lines, unknown fields, fractional minutes, impossible dates and arbitrary offsets. The server controls tenant, actor, status, duration, buffer, blocked end and branch eligibility. Only explicit actions can change state. No DELETE.

Preview and detail expose `startsAt, serviceEndsAt, blockedUntil, durationMinutes, bufferMinutes, timeZone, offsetMinutes`. The preview revision binds authorised input, resolved instants, service snapshots and buffer revisions or frozen target version, and occurrence identity. Recompute on save. A mismatch yields 409 `PREVIEW_CHANGED` and requests a fresh preview. A valid preview never overrides current eligibility or the exclusion.

## Transitions and conflict response

Use [lifecycle rules](../data-model.md#evidence-and-lifecycle). New booking and move require a future start by database clock after waiting. Confirm before start. Arrival requires confirmed status and completion requires arrival. Cancel only before start with a trimmed reason. Invalid state or stale expected version gives 409 `APPOINTMENT_CHANGED`. Update in place. Reassignment and branch change are a single move. Never cancel the old row first.

Return 409 `STAFF_UNAVAILABLE` for overlap or disallowed calendar. When the caller can read the conflicting reservation, a fresh scoped read may supply only its conflicting start and release for display. Otherwise show the requested interval only. Never parse or expose database detail. A hidden conflict and unavailable working time share the same public shape. Other database errors retain their own failure handling.

## Retries

Use a single UUID `Idempotency-Key` on every mutation, excluding read-only preview. Follow `src/lib/idempotency/server.ts` with `hashRequest` and `runIdempotentWrite`. Distinct scopes for create, move, status and buffer. Bind tenant, actor, membership, target, expected version, destination, ordered lines, offset, revision, action and normalised reason as applicable. Store only hash and minimal successful receipt (ID, version, resulting state where applicable and branch authorisation metadata). For moves retain both branch IDs internally for replay checks.

Set `operationBranch` to the resulting branch and use `authorizeReplay` to check current access and the original operation branches from persisted events at the receipt version and its predecessor. Company-only buffer receipts have no branch. No extra receipt column, grant or raw intent is needed. Never use the now-current branch as a substitute for the move's source.

Same authorised key and intent returns original status and minimal receipt with `Idempotent-Replay: true` even after the clock advances. Recheck original and current access before replay. Do not rerun transition checks or duplicate audit. Refresh current state separately. Different intent with a retained key gives 422. A failed attempt leaves no receipt or event. On uncertain network result reload and retry only the unchanged intent and key.
