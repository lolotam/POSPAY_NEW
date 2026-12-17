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
| GET `/[id]/pos-draft` (only if Q9 includes check 13) | `branchId, expectedVersion` | [Q9 draft](pos.md). |

**Navigation data** — No branchless agenda query. In `src/app/c/[slug]/layout.tsx` compute `canOpenServiceAppointments` in authenticated tenant context by checking fresh booking authority and existence of an in-scope active branch/activity with an active service or scoped booking history. Send only that boolean through `CompanyContextProvider` into `NavScope` in `ModuleSidebar.tsx`, `Navbar.tsx` and `TenantShell.tsx`. Hide on missing, pending, failed or stale evidence. Refresh layout on company/scope, service availability or history changes. Recheck on page and API access.

Create intent contains `branchId, customerId, staffUserId, serviceItemIds[], scheduledDate, scheduledTime` and optional `offsetMinutes`. Move contains `appointmentId, expectedVersion, branchId, staffUserId, scheduledDate, scheduledTime` and optional offset. Match path ID. Reject empty lines, unknown fields, fractional minutes, impossible dates and arbitrary offsets. The server controls tenant, actor, status, duration, buffer, blocked end and branch eligibility. Only explicit actions can change state. No DELETE.

Preview and detail expose `startsAt, serviceEndsAt, blockedUntil, durationMinutes, bufferMinutes, timeZone, offsetMinutes`. The preview revision binds authorised input, resolved instants, service snapshots and buffer revisions or frozen target version. Exclude occurrence identity and roster metadata. Recompute on save and independently recheck live coverage and leave after waits. An equivalent or wider qualifying replacement remains valid. A mismatch yields 409 `PREVIEW_CHANGED` and requests a fresh preview. A valid preview never overrides current eligibility or the exclusion.

## Transitions and conflict response

Use [lifecycle rules](../data-model.md#evidence-and-lifecycle). New booking and move require a future start by database clock after waiting. Sample `clock_timestamp()` after waits. Confirm a scheduled visit while `now < blocked_until`, including at and after start. Arrival requires confirmed status and completion requires arrival. Move or cancel only when `now < starts_at` on the original scheduled/confirmed visit, including transfers. Require a trimmed cancellation reason. At release the interval ends regardless of state. Invalid state or stale expected version gives 409 `APPOINTMENT_CHANGED`. Update in place. Reassignment and branch change are a single move. Never cancel the old row first.

Return 409 `STAFF_UNAVAILABLE` for overlap or disallowed calendar. When the caller can read the conflicting reservation, a fresh scoped read may supply only its conflicting start and release for display. Otherwise show the requested interval only. Never parse or expose database detail. A hidden conflict and unavailable working time share the same public shape. Other database errors retain their own failure handling.

## Retries

Use a single UUID `Idempotency-Key` on every mutation, excluding read-only preview. Follow `src/lib/idempotency/server.ts` with `hashRequest` and `runIdempotentWrite`. Separate create, move, status and buffer scopes. Bind tenant, actor and active membership through the key service. Use only stable path parameters in `routeResources` ({} for create, `{ appointmentId }` for move/status, `{ itemId }` for buffer). Compute `requestHash` from operation, those parameters and canonical request inputs only, including expected version, destination, ordered lines, offset, revision, action and normalised reason as supplied. Never include mutable database state such as current source branch or performer. Store a minimal response body with ID, version and resulting status where applicable. No branch metadata in the body.

Set `operationBranch` to the resulting branch. In `authorizeReplay` verify the stored resource and current access. For moves use the already hash-matched request's `expectedVersion + 1` as receipt version v (every change increments exactly once). Read tenant/appointment events v and v−1 internally, require kind moved at v and matching stored and requested destination. Reauthorise both recorded branches and the current target before releasing any receipt. Fail closed on missing evidence or revoked scope. For create/status recheck the stored operation branch too. Company-only buffer receipts have no branch and require current company catalogue authority. See [callback evidence](../research.md#7-review-dispositions).

Same authorised key and intent returns original status and minimal receipt with `Idempotent-Replay: true` even after the clock advances. Recheck original and current access before replay. Do not rerun transition checks or duplicate audit. Refresh current state separately. Different intent with a retained key gives 422. A failed attempt leaves no receipt or event. On uncertain network result reload and retry only the unchanged intent and key.
