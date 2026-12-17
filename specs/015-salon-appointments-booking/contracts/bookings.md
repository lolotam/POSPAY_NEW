# Contract: Service appointments

**Base** `/api/service-appointments` · [Access](access.md) · [Calendar](calendar.md) · [Model](../data-model.md)

## Endpoints

| Method and suffix | Request | Success |
|---|---|---|
| GET collection | `branchId, day`, optional `staffUserId, cursor, pageSize` | Scoped rows intersecting the branch day, current state and `nextCursor` (null at end). Limit to 50 in `starts_at,id` order. Include cancelled/no-show rows as released, never as proof of availability. |
| GET `/options` | `branchId, kind` (customer, staff or service), optional search and page | Minimal authorised options. Services include duration and buffer. |
| GET `/[id]` | ID, optional history cursor | Current row, version, ordered snapshots, resolution flag, permitted actions and scoped events. |
| POST `/preview` | Create or move intent below, no key | Derived times, totals, zone, offset, availability and preview revision. Does not hold time. |
| POST collection | Create intent and preview revision | 201 with receipt. |
| POST `/[id]/move` | Move intent and preview revision | 200 with receipt. |
| POST `/[id]/status` | `expectedVersion, action` (confirm, arrive, complete or cancel), `reason` only for cancel | 200 with receipt. |
| GET / PUT `/buffers/[itemId]` | Company catalogue access. PUT takes `expectedVersion, bufferMinutes` | Current default and revision on GET, revision receipt on PUT. |
| GET `/[id]/pos-draft` (only if Q9 includes check 13) | `branchId, expectedVersion` | [Q9 draft](pos.md). |

## Navigation

`GET /api/my/service-appointments/navigation` is a separate F read with no query or branch input. Authenticate in tenant context, pass `scopeOf(session)` to the registered reader and compute fresh booking authority plus Q4 across authorised active branches and activities. Return only `{ canOpenServiceAppointments: boolean }`, private and no-store. Return false for an authenticated caller without the grant or qualifying service/history. Authentication or scope failures follow [HTTP rules](access.md#shared-http-rules). Never return counts or branch IDs. Reauthorise on every page and API access.

Use `useServiceAppointmentNavigation` after `useMyScope` resolves. Key by tenant, user, scope mode and sorted branch IDs. Share only in-flight reads for the same key and generation. Clear immediately on identity, path or scope invalidation, disconnect, service catalogue, permission, branch or booking-history changes. Re-fetch after resolution, reconnect and focus. Invalidate on local item save/delete and remote change events, including first service and last retirement. Ignore superseded responses. Missing, loading, failed and stale evidence hides the link. No booking query in company layout.

Pass the boolean through `NavScope` in ModuleSidebar, Navbar and TenantShell, independent of the HR hook. Keep the Selling module tab without a tab permission. Its visibility follows module enablement and its existing landing remains `/selling` for company scope or the first allowed sidebar entry (such as `/customers`) for restricted scope. The booking navigation flag, approved permission, custom grants, explicit denies and module enablement govern the `/service-appointments` sidebar entry in each shell. Only the approved Q5 binding names the permission.

Branch-scoped sockets drop `item` events. T022 preserves the existing item audit/broadcast and emits an additional tenant-wide, payload-free `service` invalidation when a service is created, deleted, retired, reactivated or changes kind. T024 subscribes to `service` in the navigation hook. Keep the existing local invalidations.

After commit, T022 and T028 publish `service-appointment` via `broadcastChange` with the affected branch IDs. A move includes both old and new branch IDs, deduplicated. Treat this event as an invalidation and fetch fresh scoped state. Write the audit inside the transaction through the booking writer.

## Booking intents

Create intent contains `branchId, customerId, staffUserId, serviceItemIds[], scheduledDate, scheduledTime` and optional `offsetMinutes`. Move contains `appointmentId, expectedVersion, branchId, staffUserId, scheduledDate, scheduledTime` and optional offset. Match path ID. Reject empty lines, unknown fields, fractional minutes, impossible dates and arbitrary offsets. The server controls tenant, actor, status, duration, buffer, blocked end and branch eligibility. Only explicit actions can change state. No DELETE.

Preview and detail expose `startsAt, serviceEndsAt, blockedUntil, durationMinutes, bufferMinutes, timeZone, offsetMinutes`. The preview revision binds authorised input, resolved instants, effective destination branch zone, service snapshots and buffer revisions or frozen target version. Exclude occurrence identity and roster metadata. Recompute on save and independently recheck live coverage and leave after waits. An equivalent or wider qualifying replacement remains valid. A mismatch yields 409 `PREVIEW_CHANGED` and requests a fresh preview. A valid preview never overrides current eligibility or the exclusion.

Create, move, preview and agenda use the tenant's business time zone (owner decision 2.7) to determine today. The inclusive window runs from one calendar year before today through two calendar years after today. Clamp leap-day boundaries to the last day of February. Agenda can also read the day immediately after the upper edge to show bookings that continue past branch-local midnight. Return 422 `BOOKING_DATE_OUT_OF_RANGE` before opening the booking transaction for dates outside the applicable window.

## Transitions and conflict response

Use [lifecycle rules](../data-model.md#evidence-and-lifecycle). New booking and move require a future start by database clock after waiting. Sample `clock_timestamp()` after waits. With a currently eligible performer, confirm a scheduled visit while `now < blocked_until`, including at and after start. Arrival requires confirmed status and completion requires arrival. Move or cancel only when `now < starts_at` on the original scheduled/confirmed visit, including transfers. Require a trimmed cancellation reason. At release the interval ends regardless of state. Invalid state or stale expected version gives 409 `APPOINTMENT_CHANGED`. Update in place. Reassignment and branch change are a single move. Never cancel the old row first.

Recompute `needsResolution` from performer eligibility after waits. Refuse new confirm, arrive or complete actions for an ineligible performer with 409 `STAFF_UNAVAILABLE`. Suppress draft conversion as well. Before start only an authorised move to an eligible assignment or reasoned cancellation can resolve such a scheduled/confirmed booking. From the start there is no reassignment exception. Keep history, version and release unchanged. Ordinary POS remains independent.

Return 409 `STAFF_UNAVAILABLE` for overlap or disallowed calendar. When the caller can read the conflicting reservation, a fresh scoped read may supply only its conflicting start and release for display. Otherwise show the requested interval only. Never parse or expose database detail. A hidden conflict and unavailable working time share the same public shape. Other database errors retain their own failure handling.

## Retries

Use a single UUID `Idempotency-Key` on every mutation, excluding read-only preview. Follow `src/lib/idempotency/server.ts` with `hashRequest` and `runIdempotentWrite`. Separate create, move, status and buffer scopes. Bind tenant, actor and active membership through the key service. Use only stable path parameters in `routeResources` ({} for create, `{ appointmentId }` for move/status, `{ itemId }` for buffer). Compute `requestHash` from operation, those parameters and canonical request inputs only, including expected version, destination, ordered lines, offset, revision, action and normalised reason as supplied. Never include mutable database state such as current source branch or performer. Store a minimal response body with ID, version and resulting status where applicable. No branch metadata in the body.

Set `operationBranch` to the resulting branch. In `authorizeReplay` verify the stored resource and current access. For moves use the already hash-matched request's `expectedVersion + 1` as receipt version v (every change increments exactly once). Read tenant/appointment events v and v−1 internally, require kind moved at v and matching stored and requested destination. Reauthorise both recorded branches and the current target before releasing any receipt. Fail closed on missing evidence or revoked scope. For create/status recheck the stored operation branch too. Company-only buffer receipts have no branch and require current company catalogue authority. See [callback evidence](../research.md#7-review-dispositions).

Same authorised key and intent returns original status and minimal receipt with `Idempotent-Replay: true` even after the clock advances. Recheck original and current access before replay. Do not rerun transition checks or duplicate audit. Refresh current state separately. Different intent with a retained key gives 422. A failed attempt leaves no receipt or event. On uncertain network result reload and retry only the unchanged intent and key.
