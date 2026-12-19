# Batch data model

Logical names below are the task citation keys. Reuse the 6.1 source snapshots and 6.2 movements. All new tables have UUID identifiers, mandatory tenant ownership, explicit tenant predicates and tenant RLS for reads and writes. All operational records share the following key, with composite unique targets and tenant-qualified foreign keys for live parents. Never cascade ordinary document deletion into history.

| Field | Constraint and meaning |
|---|---|
| `Key.tenantId` | Authenticated tenant UUID. Never derived from the submitted lot. |
| `Key.itemId` | Same-tenant stock product, batch tracking active for postings. |
| `Key.warehouseId` | Same-tenant accessible warehouse matching the document branch. Only non-operational legacy evidence can lack a location. |

## Position — extend `item_batches`

| Field | Constraint and meaning |
|---|---|
| `Position.kind` | `known`, `unknown`, `deficit` or `legacy`. Legacy is excluded from posting and totals. One operational system position per key and kind. System labels are reserved. |
| `Position.batchNumber` | Known number trimmed, 1–100 characters, unique by key and database `lower(btrim(batch_number))` among known lots. Compare using the same database expression. Retain original spelling. |
| `Position.expiryDate` | Gregorian SQL date mandatory for known positions. Null on system positions. Once established, immutable. Preserve legacy input as evidence. |
| `Position.manufacturingDate` | Optional Gregorian date at or before expiry. Required to derive a missing expiry with positive integral shelf life. |
| `Position.currentQuantity` | Exact numeric(12,3) in base units, nonnegative known/unknown and nonpositive deficit. Initial quantity is immutable opening evidence. Never overwrite legacy claims. |
| `Position.status` | Keep active, quarantine, expired and consumed. Derive effective depletion from zero and expiry from civil date. Keep quarantine separately visible even on expiry or depletion. Returning quantity cannot release quarantine. |
| `Position.firstReceiptAt` | First accepted physical receipt time per position. For activation use verified receipt time or recorded activation instant. Metadata-only rows wait for first stock. Use UUID for final ties. |
| `Serial.positionId` | Extend `item_serial_numbers` with a scoped position reference for on-hand tracked serials. Follow the physical unit through transfer, return and loss. Preserve the origin in evidence. |

Match optional supplier lot and manufacture evidence when supplied. Preserve supplier and receipt links per incoming allocation, including repeat receipts. Link destination lots to the originating shipment allocation. Index positive positions by tenant, item, warehouse, expiry, first receipt and ID. Support scoped expiry scans by tenant, warehouse, expiry and ID.

## Allocation — `batch_allocations`

Append only, including compensations. Use a unique tenant/movement/ordinal key and index by tenant, position and movement, and by tenant and original allocation. The movement supplies branch, posting position, actor, source type, document ID, line ID, document number where available, historical units and authoritative balance. Preserve any missing source identifiers as immutable snapshots. Group serials by actual allocation with their movement evidence.

| Field | Constraint and meaning |
|---|---|
| `Allocation.movementId` | Required same-key 6.2 movement. Signed children sum exactly to the movement effect. Pre-activation history is exempt. |
| `Allocation.positionId` | Required same-key operational position at posting. |
| `Allocation.ordinal` | Positive integer in allocation order within one movement. |
| `Allocation.delta` | Nonzero signed numeric(12,3) base effect in the direction of the parent. |
| `Allocation.balanceAfter` | Exact numeric(12,3) position quantity immediately after this effect, before any subsequent reclassification. |
| `Allocation.mode` | `automatic`, `explicit`, `source`, `receipt`, `adjustment` or `deficit`. Unknown use is identified by position kind. |
| `Allocation.choice` | For explicit picks, retain choosing actor UUID, time, requested position and quantity. Keep posting actor and time separately. Never trust client attribution. |
| `Allocation.originalId` | Same-tenant original allocation required for linked effects with traceable origin. Validate item and operation, including cross-warehouse transfer legs. Bound by remaining source share. Historical returns retain document identity without inventing an allocation. |

Compute remaining entitlement from original magnitude less prior effective linked returns and reversals, separately per source line and allocation. Do not count transfer arrival as a customer return or expand entitlement on a later receipt. Keep 6.2 deleted-invoice references.

## Composition and activation

Use one `batch_state` row per key. Compare the saved composition revision and 6.2 ledger position on stock-take completion. Keep immutable events in `batch_events` sorted by key, revision and ordinal, with unique replay identity per source leg. They cover activation composition, resolution, identification, deficit settlement, reclassification and status evidence. They never advance the warehouse ledger.

| Field | Constraint and meaning |
|---|---|
| `State.activationPosition` | 6.2 posting position at successful cutover, or zero before a new opening. No guessed legacy balances. Retain each activation boundary and closing event when tracking is disabled. |
| `State.revision` | Monotone bigint, advanced under the stock lock for composition or status changes. A count saves both versions together. |
| `State.phase` | `active`, `conflict` or `inactive`. Only active permits ordinary tracked posting. Keep locationless conflicts on legacy evidence for item-level review. |
| `Event.evidence` | Immutable actor or migration origin, timestamp, reason, source identity, relevant positions, before/after quantities or statuses and revision. Moves between positions have equal and opposite effects. Link deficit settlement to both contributing allocations where present and its later unwind. |

Persist non-physical line intent on existing receipt, order, transfer, hold, split, layaway and count lines or their existing versioned document payloads. Use the existing reservation lifecycle for release. No second warehouse reserve counter.

| Field | Constraint and meaning |
|---|---|
| `Line.batchIntent` | Optional validated ordered lot inputs or picks with actor and revision. Absence on sale means automatic. A receipt without stock posting retains validated input with zero posted quantity. |
| `Reservation.shares` | For a reserved tracked line, scoped position IDs with positive exact quantities summing to the owned reservation. Store with the source line. Revalidate on fulfilment and release exactly once. |
| `Count.batchSnapshot` | Per-key immutable count reference with ledger position, revision and per-position expected amounts. Actual counted amounts must be nonnegative and sum to the submitted physical total. |

Deny application-role UPDATE and DELETE on allocation and event evidence. Check tenant ownership on every join, including JSON references resolved by the application. Protect referenced keys on ordinary deletion. Remove children first only through existing isolated privileged erasure. Register all new tracked tables for storage and quota accounting in the journalled migration.
