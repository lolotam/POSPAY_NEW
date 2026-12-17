# Feature Specification: Salon 4.10 — Staff appointments and booking

## Decisions

These decisions bind the screen, API, storage and acceptance tests. The station name identifies the roadmap track. It does not restrict the audience.

| Topic | Binding decision | Source |
|---|---|---|
| A1 · No double-booking | PostgreSQL must prevent two overlapping active appointments for the same staff member, including per-service buffer minutes. Use `btree_gist` and an exclusion constraint. Cancelled and no-show appointments release the slot. No override. | owner brief, 2026-12-17 |
| A2 · Screen | Build a new appointments screen for service businesses. Preserve the existing automatic / auto-service flow. | owner brief, 2026-12-17 |
| Scope | Every business type with services qualifies. Gate by activity as in 4.8/4.9. Keep tenant, permission and branch checks. | owner brief, 2026-12-17 |
| Q1 · Where to enforce A1? | Put `staff_user_id` and EXCLUDE on a **new** `service_appointments` table. Only that table owns staff bookings. Keep staffless auto appointments independent. | PM-settled overnight, owner to confirm · 2026-12-17 |
| Q2 · How many staff and services? | One staff member for the whole visit, one or more ordered services, repeats allowed. One continuous slot. Align each POS line with a single 10000 bps performer. | PM-settled overnight, owner to confirm · 2026-12-17 |
| Q3 · How to apply the fixed per-service buffer? | Store whole minutes per tenant/item in `service_booking_buffers`, default 0, range 0–1440. Company `manageItems` users edit. Add the sum once after total service duration. Keep snapshots on moves. | PM-settled overnight, owner to confirm · 2026-12-17 |
| Q4 · What identifies an activity with services? | All active branch activities qualify with an active tenant `kind='service'` item. Items have no activity key. Keep existing records manageable if the last service retires, disable new bookings. | PM-settled overnight, owner to confirm · 2026-12-17 |
| Q6 · Require shifts and block leave both ways? | Require full containment in one live published branch shift. No shift means unavailable. Approved leave blocks by working date, touched branch dates, the leave day in its captured zone and bound interval. Reject conflicting approval or destructive roster edit until the live booking is moved or released. Preserve bookings after staff transfer and flag for resolution. | PM-settled overnight, owner to confirm · 2026-12-17 |
| Q8 · Which clock and business hours? | Enter tenant time, show branch equivalent and zone, group by branch day. Use published occurrence bounds as working hours. Reject gaps and require offset selection on folds. | PM-settled overnight, owner to confirm · 2026-12-17 |
| Q10a · Which states and edits? | Start scheduled, then confirm, arrive and complete in order. Move or cancel future scheduled/confirmed rows only, with a reason for cancellation. Freeze services and customer. Keep completed visits blocking through cleanup. Existing no-show values release time. | PM-settled overnight, owner to confirm · 2026-12-17 |

**Branch** `feat/salon-4-10` · Base supplied `main c5f0a561` · Created 2026-12-17 · Draft for owner clarification

Roadmap [4.10](../../docs/pospay/specs/salon.md) requires a named performer and the 4.2 service duration. The [draft journey](../../docs/pospay/user-journeys/salon/stations/4.10-appointments-per-staff.md) has 17 checks. A1 qualifies check 6. Adjacency means the end of the **reserved** interval. The tenant time zone governs booking input per the PM brief. Use the seven PM decisions as written pending owner confirmation. Q5, Q7 and Q9 remain separate owner choices. Q10b retains its release stop.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Book a service with a named employee (Priority: P1)

A receptionist selects an authorised branch and day, finds a customer and service, chooses a performer and sees the finish and next free time before saving.

**Why this priority** — The business needs a reliable promise to the customer even with two reception desks.

**Independent Test** — Seed a service, two employees and published shifts. Book through the new screen and reload from a second session without a vehicle, sale or attendance punch.

**Acceptance Scenarios**:

1. **Given** a 30-minute service with ten minutes of cleanup, **When** booked at 09:00, **Then** show 09:30 finish and 09:40 release. A 09:39 start conflicts. A 09:40 start fits.
2. **Given** that booking, **When** an earlier request ends at 08:55 with ten minutes of buffer, **Then** refuse it too. A different employee may accept either time.
3. **Given** two successful previews, **When** two desks submit different keys for that employee at overlapping times, **Then** one saves and the other sees a translated conflict. Switching branch does not free the employee.
4. **Given** two services of 30 and 20 minutes with buffers of ten and five, **When** booked together at 09:00 under Q2, **Then** show 09:50 finish and 10:05 release, with one reservation. Editing either catalogue entry later cannot shorten it.
5. **Given** eligible salon, retail, restaurant, supermarket, auto-service and dealership activities, **When** an authorised user opens the new page, **Then** the same booking journey works in each. Legacy vehicle appointments remain separate for their existing audience.
6. **Given** 60 rows for one branch day including released visits, **When** the first 50 load, **Then** mark the agenda incomplete and offer the remaining page. Never show the unexamined time as free.

---

### User Story 2 - Move or release a reservation (Priority: P1)

A scheduler moves an appointment or cancels it with an explanation. The original time remains reserved if the replacement fails.

**Why this priority** — An edit can double-book as easily as a create.

**Independent Test** — Seed two adjacent bookings and two in-scope branches. Move, retry and cancel from two sessions. Verify the day list and history after each commit.

**Acceptance Scenarios**:

1. **Given** a move into another booking's buffer, **When** the scheduler saves, **Then** refuse the whole change. A valid move releases the old range and takes the new one atomically.
2. **Given** a cancelled or `no_show` row, **When** its time is reused, **Then** accept it. Any attempt to restore a conflicting blocking status must fail even through a direct database write.
3. **Given** concurrent move and cancel, **When** both use one version, **Then** at most one transition wins. A lost response retried with the original key creates no second event. Cancellation history retains the actor, time and reason.
4. **Given** a branch transfer, **When** an old booking needs attention, **Then** retain the recorded branch and block the same person everywhere until reassigned, moved or released. New branch access alone never exposes the old customer.
5. **Given** an eligible performer and a scheduled 09:00–12:00 visit, **When** the customer checks in at 09:00:01, **Then** allow confirm then arrive in order. At 09:02 refuse a move or cancellation even for `needsResolution` under Q10a. Show the release time. The next slot starts at `blocked_until` without a status edit.
6. **Given** a transferred or terminated performer and `needsResolution`, **When** a scheduled/confirmed visit is still in the future, **Then** an authorised scheduler may move it to an eligible performer or cancel with a reason. From start onward, show the release time and refuse moves and cancellation. Never confirm, register arrival, complete or prefill a sale against an ineligible performer. An authorised seller can use ordinary POS separately with the actual eligible performer. Keep the original interval and history intact.

---

### User Story 3 - Respect the working calendar (Priority: P1)

A scheduler sees availability consistent with approved leave and the published roster. HR encounters a clear refusal if a planned change would invalidate an upcoming appointment under Q6.

**Why this priority** — A free interval can still fall outside working time.

**Independent Test** — Seed an overnight shift, dated leave, branch grants and a protected payroll month. Attempt bookings and HR changes in both orders.

**Acceptance Scenarios**:

1. **Given** a 22:00–02:00 occurrence, **When** the buffer ends exactly at 02:00, **Then** accept. Refuse 02:01, a missing or cancelled shift and a shift in another branch.
2. **Given** approved coverage of the working date, **When** booking the after-midnight tail, **Then** refuse. Pending leave alone does not block. A later approval colliding with a live reservation must leave both the pending request and balance intact.
3. **Given** a protected run, **When** a scheduler attempts a change, **Then** apply the recorded Q7 outcome for the action and affected months. Booking never modifies payroll or attendance facts. Protected leave and roster changes still fail under their own rules.
4. **Given** an otherwise deactivatable branch, **When** a blocking appointment has any time remaining, **Then** refuse deactivation with 409 even during cleanup. Once the last such booking moves out, is released or expires, allow the usual hierarchy checks to decide.

---

### User Story 4 - Prepare a sale (Priority: P2, Q9)

Only if Q9 includes journey check 13, an authorised seller opens a draft with the customer, services and performer already selected.

**Why this priority** — Journey check 13 asks for continuity into POS. Scheduling works independently.

**Independent Test** — Use a seeded eligible appointment. Open and abandon the draft. Then complete an ordinary POS sale in a separate test.

**Acceptance Scenarios**:

1. **Given** an arrived or completed appointment, both permissions and matching branch, **When** opening POS, **Then** show each service with the named performer, without creating a sale, collecting money or changing booking status.
2. **Given** expired sales rights, changed performer eligibility or a different branch, **When** opening the draft, **Then** refuse without leaking details or replacing an existing basket.

### Edge Cases

- Test containment, identical starts, buffer-only intersections, midnight, month and year boundaries, repeated and missing wall times, tenant/branch zone differences and later zone changes.
- Hidden conflicts must be distinguishable from success without revealing a branch, customer, leave reason or another employee's schedule.
- Empty catalogue, unavailable staff, offline state, stale preview, concurrent edits and a dropped response each have a recovery path. Never queue an offline booking.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Serve a distinct branch/day and staff view with tenant-aware links, scoped search, detail and explicit pagination until the day is complete. Keep legacy list, detail, recurrence, conflict checks, work orders and automatic behaviour intact. Block legacy deep links for ineligible types.
- **FR-002**: Apply one activity eligibility rule to navigation, pages and all APIs. Refresh navigation on scope and catalogue changes without a company layout query. Verify current actor, membership, effective permission, branch and every supplied ID in tenant context. Enforce both branches on moves. The [navigation contract](contracts/bookings.md#navigation) defines tenant-wide service catalogue invalidation, branch-bound booking notifications and the booking sidebar entry within the existing Selling tab. See Q4–Q5.
- **FR-003**: Require a customer, named eligible employee, branch, service selection, date and time. Read positive durations from active 4.2 items. Reject supplied totals, status, tenant, prices, shares, vehicle and work-order fields.
- **FR-004**: Provide authorised per-service buffer editing and preview. Snapshot the duration and buffer at save. Display customer finish and employee release separately. Recheck preview inputs at commit. See Q2–Q3.
- **FR-005**: Resolve local time to an unambiguous instant and compare half-open elapsed ranges across dates and branches. Retain the original zone and offset. See Q8.
- **FR-006**: Enforce A1 in PostgreSQL on insert and every relevant update, including reactivation. Use tenant and staff equality, range overlap and partial `WHERE (status NOT IN ('cancelled','no_show'))`. Reject empty, null or shortened ranges. Translate the named conflict to 409.
- **FR-007**: Check published occurrences and active approved leave across branches under the same locks as HR changes. Cover overnight and buffer time. Preserve 4.7 punches, 4.8 protections and 4.9 approval and payroll rules. See Q6–Q7.
- **FR-008**: Support atomic rescheduling, reassignment, branch change and reasoned cancellation with optimistic versions, scoped history and safe retries. Never delete to free a slot. Keep ordered confirmation available through the live interval for eligible performers only. Move and cancel only before start per Q10a.
- **FR-009**: After a scope or employment change revalidate both scheduler and performer. Preserve recorded branch and history. Reject branch deactivation while any blocking interval remains live. Prevent new service attribution or draft conversion for an ineligible performer. Expose only a generic unavailable result for an inaccessible conflict.
- **FR-010**: If Q9 includes check 13, prefill a scoped POS draft only after separate sales authorisation. Keep existing sales, 4.3 performer validation and commission calculation authoritative.
- **FR-011**: Translate all labels, errors, confirmations and accessibility text in Arabic RTL and English LTR. Use Gregorian dates, Latin digits and tenant formats. Test 390/820/1024/1440 px with 44 × 44 px minimum targets, keyboard access and no page overflow.
- **FR-012**: Enforce tenant isolation, least privilege, audited transitions and both permanent-deletion paths. Reject item deletion for buffers or lines and customer deletion or archival for any retained booking. No grants on existing or global tables. Enable and force RLS on every new table.
- **FR-013**: Validate migration inputs before adding the constraint. Preserve all legacy data. Supply a read-only preflight, owner stop condition and clean schema generation. Require exclusion index parity and extension registration across every PGlite journal replay.
- **FR-014**: Prove database behaviour with two tenants and independent real PostgreSQL races including removal of the exclusion as a negative control.

### Key Entities

- **Service appointment** — one customer commitment, recorded branch, named staff identity, time range and state.
- **Service line and buffer** — ordered service snapshots and independently maintained catalogue defaults.
- **History** — immutable evidence of who changed the commitment and why. Existing shifts and leave remain independent facts.

## Success Criteria *(mandatory)*

- **SC-001**: All six activity fixtures complete booking and reload with the right employee, finish and release. Zero legacy regressions or vehicle prompts on the new screen.
- **SC-002**: Across 100 contested pairs with valid distinct intents exactly one of each pair commits. Zero overlapping blocking ranges survive. Removing enforcement makes the direct-write proof fail.
- **SC-003**: Every tested failed move retains its old reservation. Each successful retry has exactly one effect. Every cancellation and no-show releases its range.
- **SC-004**: All calendar, transfer and payroll interleaves match the approved policy. Zero unauthorised reads or writes, duplicate debits or changed payroll facts from booking.
- **SC-005**: All approved journey checks pass at eight width/language combinations. If Q9 includes check 13, the handoff posts nothing on open and an ordinary sale retains correct performers.
- **SC-006**: Empty, populated legacy and conflicting candidate upgrade fixtures produce the prescribed outcome with zero automatic data edits and zero existing ACL changes.

## Assumptions

The PM supplied the base and production facts. Production currently has zero appointment rows, no staff column and no second booking table. Recheck before release. No operational access or migration is implied.

## Boundaries and constitution

Follow [Constitution 1.1.1](../../.specify/memory/constitution.md) and [PIPELINE](../../docs/pospay/PIPELINE.md). Waitlists, deposits, no-show recording workflow and fees belong to 4.11. Payroll calculations belong to 4.12. No reminders, new recurring series, online self-booking, automatic reassignment or commission changes are proposed.

## Clarifications

### Session 2026-12-17

The owner supplied A1, A2 and Scope. The PM settled Q1–Q4, Q6, Q8 and Q10a overnight. [Research](research.md#7-review-dispositions) records how Q10a affects late cancellation. Only Q5/Q7/Q9 gate policy integrations in the [task boundary](tasks.md#blocked-on-owner-q5q7q9). Q10b remains a separate operational stop. These are review documents. Under Constitution VII, record dated answers and PM disposition before finalising the plan and authorising implementation. Task independence alone grants no authority.

## Open questions for the owner

| ID | Decision needed | Recommended answer and consequence | Alternative |
|---|---|---|---|
| Q5 | Who manages reservations? | Add `manageServiceAppointments` under selling with owner/manager defaults and explicit delegation. Honour denies. Separate `createSales` for POS. | Reuse `manageAppointments` only after resolving its auto-service module binding and broader role defaults without changing legacy rights. |
| Q7 | Does payroll close booking? | Keep appointments operational and future scheduling only. No payroll freeze on booking. Preserve all existing protections on HR writes. | Freeze covered employees' affected months, requiring a separate rule for cancellations and moves. |
| Q9 | Include journey check 13 now? | Include a user-initiated POS draft from arrived or completed visits only, without automatic posting or marking the appointment paid. | Defer with an explicit journey exception. No payments work in this station. |
| Q10b | What if deployment finds conflicts? | Enforce across all dates. Hold release for conflicting or invalid candidates until separate owner-approved remediation. | A fixed historical cutoff weakens protection and requires explicit approval. Do not silently grandfather or repair rows. |

## PM checks

1. **Startup migration** — [Preflight and rollout](plan.md#preflight-and-rollout) gives the read-only queries and in-transaction guard. Legacy rows cannot be paired by staff. Inventory them separately. Zero rows today requires no backfill. Q1 and the Q10b stop prohibit guessed assignments, automatic cleanup or skip-on-error. PostgreSQL cannot add EXCLUDE as `NOT VALID`.
2. **PGlite** — The pinned 0.5.16 package ships the loadable `@electric-sql/pglite/contrib/btree_gist` module and archive. [Package inspection](research.md#4-extension-support) distinguishes static support from a passing runtime test. Plan real migration replay and constraint cases in PGlite, independent sessions on disposable PostgreSQL. **Not verified in CI** until execution evidence exists.
3. **Buffer** — A1 fixes per-service granularity and both exclusions. Q3 specifies storage, timing and aggregation. FR-006 applies to every entry point. Ops must include trusted `btree_gist` 1.8, available but uninstalled on production PG18, in the owner-run startup migration.
