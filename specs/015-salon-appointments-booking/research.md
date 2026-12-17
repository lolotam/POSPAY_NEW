# Research: Salon 4.10 — Staff appointments and booking

**Date** 2026-12-17 · Evidence for the conditional [plan](plan.md). Operational facts come from the PM. No production connection or runtime experiment.

## 1. Existing appointments and service identity

`src/lib/db/schema.ts` defines `appointments` with branch, date, time, nullable duration defaulting to 60, vehicle, work order, recurrence, service type and no staff. `service_types.default_hours` belongs to the workshop. `items.kind='service'` has positive `duration_minutes` under `items_service_duration`. `src/lib/items/item-kind.ts` and both items routes validate this catalogue. An item has tenant identity and no activity foreign key. Name matching would conflate two catalogues.

`src/lib/appointments/guard.ts` reads the authorised company session once. `src/lib/business-type.ts` restricts the service centre to `auto_service` and `dealership`. Collection POST returns the parent and recurring count. `created-appointment.ts` reads the nested ID. Detail PUT can create work orders. `check-customer` and `check-conflicts` serve the old form. The conflict reader filters the same date and visible branches and compares clock minutes. It cannot enforce A1 across midnight, branches or concurrent writers.

The dashboard list, `[id]` editor and `AppointmentCalendar.tsx` feed this flow. `src/app/c/[slug]/appointments/layout.tsx` now has a type guard despite the earlier journey baseline. Test the tenant URL, its subdomain rewrite and sidebar. Preserve the existing guard and URLs. Q1 selects independent reservation rows without a mutable legacy parent. An exclusion on a child cannot read its parent's dates or status through a join.

## 2. Activity, permission and staff

`src/lib/attendance/enablement.ts` currently returns true for every activity. Use its context pattern. An activity ID must come from a tenant-owned branch, with active activity and branch checks. Q4 handles the missing item-to-activity mapping and the last-service case. `src/lib/navigation/module-sidebar.ts` assigns `/appointments` to auto-service. `require-fresh-permission.ts` maps `manageAppointments` to `auto-service` and `roles.ts` includes technician, cashier and waiter. Reusing it unchanged could deny eligible companies or grant a new capability unintentionally. Q5 proposes a distinct permission.

`src/lib/branches/staff.ts` checks owner, company mode or matching activity/branch grant. `attendance/access.ts` resolves a unique active account and membership. `attendance/roster.ts` combines branch eligibility and active employee profile. Apply both tests. A performer is a tenant `users.id`, never a global account ID. `/api/pos/performers` independently requires `createSales`. A scheduler must not need that right to search staff.

## 3. Calendar and competing changes

`attendance/roster-time.ts` round-trips wall times and exposes offset choices. `attendance_occurrences` stores instants and overnight working dates. `leave/calendar.ts:approvedCoverage` checks active dates joined to approved requests by tenant and user/day, regardless of present branch. A claim can bind an occurrence. A date-only lookup on the appointment start misses overnight tails. `leave/decisions.ts` is the approval integration point. Q6 requires checks in both directions. Branch records have a zone but no weekly opening calendar. Do not infer public hours from POS register shifts or restaurant item windows.

`attendance/clock.ts` and `period-protection.ts` separate manual correction, roster protection and employee slip membership. `leave/access.ts:startLeaveChange` and `attendance/roster.ts:writeRoster` serialise dated changes on shared periods then users. `src/app/api/users/[id]/scope/route.ts` replaces grants before updating the user. Acquire the common user lock before replacement to avoid racing the availability check. Transfer may still follow a committed booking. Q6 preserves and flags it. Attendance results and leave balances are never reconstructed from appointments.

## 4. Extension support

`package.json` and `package-lock.json` pin `@electric-sql/pglite` 0.5.16. This worktree lacked `node_modules/@electric-sql/pglite`. Read-only inspection of the matching installation at `../drawer-cash/node_modules/@electric-sql/pglite` found version 0.5.16, export `./contrib/*` for ESM and CJS, `dist/contrib/btree_gist.js` and `.cjs`, and `dist/btree_gist.tar.gz`. The named `btree_gist` export's setup resolves that archive. **Yes, this version supplies a loadable extension module.** This verifies packaging only. No runtime load or SQL was executed.

`src/lib/db/test-support/replay-migrations.ts` currently loads PGlite through Node's loader for Jest and supplies parsers only. Register the named export under `extensions.btree_gist` through the same loader, retaining parsers and cutoff behaviour. Repeat in `src/__tests__/migrations-from-empty.pglite.test.ts:34` and audit other full replays. Use the real migration, including extension installation. Assert actual `pg_extension` and `pg_constraint` rows and a real `23P01`. PGlite need not ship the same extension version as prod. The PM confirms trusted 1.8 on PG18, available and uninstalled. No runtime role privilege changes.

## 5. Database representation

Q1–Q3 select one staff member and aggregate range for an ordered visit. Scalar instants allow an immutable `tstzrange(starts_at,blocked_until,'[)')` index expression. Do not index `timestamptz + interval` or a dynamic tenant lookup. Enforce elapsed length and local/offset correspondence separately. An equality-only unique index misses containment. Excluding branch from the key closes cross-branch races. Preserve completed history. No rolling clock in an index predicate. See [preflight](plan.md#preflight-and-rollout).

## 6. Delivery and journey coverage

`sale_item_performers` stores `user_id` and `share_bps`. `src/lib/sales/performers.ts` validates shares. One employee can prefill 10000 bps per line without introducing a commission split policy in scheduling. If included, the Q9 draft requires a user action and standard POS validation. Journey 1–4 and 10 map to US1, 5–9 and 11–12 to US1/US2, 13 to US4, 14–16 to US1/US3 and 17 to all stories. The adjacency rule follows A1 even if a draft example assumes zero buffer.

## 7. Review dispositions

- **P1-1, partial disagreement.** Q10a (PM, 2026-12-17) expressly limits moves and cancellations to future scheduled/confirmed bookings. The review's 09:02 cancellation or reassignment of a 09:00 booking would change that decision. [Journey 9, 11 and 12](../../docs/pospay/user-journeys/salon/stations/4.10-appointments-per-staff.md) require actual release on successful moves/cancellations and an audited reason, without granting a late exception. [Roadmap 4.11](../../docs/pospay/specs/salon.md) owns no-show recording. Keep the cutoff even after transfer. The unused remainder stays reserved until release, never indefinitely. The half-open [exclusion](data-model.md#reservation) permits the next start at that instant. Do not manufacture arrival, cancellation or no-show events. Q10a specifies order but no early confirmation deadline, so permit confirmation while live. The conditional Q9 read accepts completed visits too.
- **P2-1, implementation evidence.** `src/lib/idempotency/server.ts:205–255` compares request hash and route resources before replay authorisation and returns the stored body unchanged. `ReplayKeyEvidence` exposes only resource ID, route resources and branch ID. Derive the successful move version from the matched request's expected version plus one. The immutable event pair proves both branches without an API or receipt change.
- **P2-2.** `src/app/api/items/[id]/route.ts:175–180` locks the item, while `src/app/api/employee-profiles/[id]/route.ts:98–102,209–216` updates employment outside the users lock. Use `FOR SHARE` on both resources. A key-only lock permits non-key employment changes.
- **P2-3/P2-4.** `src/app/(dashboard)/layout.tsx:12–44` redirects. `src/middleware.ts:361–368` rewrites tenant subdomains. The synchronous `getModuleSidebar` consumes `NavScope`. The existing attendance fetch runs only in HR, so supply a separate server-derived boolean through company context.
- **P1-4/P2-5/P2-6.** `src/lib/leave/calendar.ts:17–27` matches day labels and cannot cover a different captured zone alone. `src/lib/attendance/roster-time.ts:25–54` resolves user choices, unsuitable for automatic day boundaries. In `src/lib/attendance/roster.ts:216–322` preview and write share `evaluate` and replacement inserts a new occurrence. Availability depends on live coverage, independent of UUID.
