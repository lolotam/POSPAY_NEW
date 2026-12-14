# Research: Salon 4.8 — Attendance Location, Shifts and Lateness

**2026-12-14** · Phase 0 · [Owner decisions](spec.md#clarifications) Q1–Q8. These are implementation choices for the recorded behaviour.

## 1. Integration baseline

**Decision** — Treat [011](../011-salon-qr-attendance/data-model.md) as a merged specification dependency. Check the deployed source contract at dispatch. `src/lib/db/schema.ts` here contains no `attendance_records`, `attendance_window_consumptions`, `attendance_qr_settings` or `attendance_rate_limits`. It does contain tenant-qualified unique keys for users and branches, staff profiles, activity scopes and payroll evidence.

**Reason** — 011 preserves separate effective and recording instants, personal windows and a unique open interval. A second scanner or duplicate interval store would split these invariants. A branch address is free text. A POS opening represents a cash drawer.

**Alternative rejected** — Rebuilding 011 or altering its applied migration. Add only the area revision to its consumption and extend the transition service after integration.

## 2. Site and privacy

**Decision** — Both new QR actions require a one-shot point and current signed challenge. Keep the existing token fingerprint for replay, with the transient sensor sample excluded. Compare the centre by a server great-circle calculation. Store only passing configuration version.

**Reason** — [011 clock](../011-salon-qr-attendance/contracts/clock.md) rejects coordinates and FR-054 forbids collection in 4.7. This is an intentional 4.8 request change. Requiring the uncertainty circle inside would reject a centre on the boundary. A client verdict cannot enforce the radius. Previously committed requests must still recover without the sensor.

**Alternative rejected** — Continuous polling, a second signing scheme, accepting unchecked exits and persisting positions for debugging. Device evidence cannot establish certain physical presence.

## 3. Identity and permissions

**Decision** — Reuse `requireFreshPermission`, the HR module mapping, `loadBranchScope` and `checkStaffAllowedInBranch`. Check the active branch/activity join as in `src/lib/commissions/posting.ts`. Use the fresh identity and module pattern in `src/lib/staff-documents/access.ts`.

**Reason** — 4.13 `isStaffFileAvailable` checks `tenants.businessType`. That excludes a mixed tenant's salon and cannot validate a specific branch. `manageStaffDocuments` and file existence say nothing about active employment. `manageEmployees` defaults to owner, manager and HR manager. `role_permission_overrides` has role/custom role keys, no individual key.

**Alternative rejected** — Broadening employee management or adding a fake role per person. A narrowly scoped direct grant is necessary. Owner manages grants in the existing role editor and a personal grant view. A role denial takes precedence in this design, with the effective result shown explicitly.

## 4. Roster and grace

**Decision** — Expand bounded weekday selections to dated facts. Store the zone, wall clocks, offsets, instants, definition and company grace applied at publication. Require configuration before first use. Allow explicit zero. Lookback always uses current policy.

**Reason** — The owner supplied no fixed defaults. Five minutes and seven attendance dates are examples only. Current settings on every read would rewrite historical exceptions. A shift that spans a DST change can have a different actual length. Use `resolveEffectiveTimeZone` and round-trip local time choices.

**Alternative rejected** — Infinite recurrence rules, one row per break and a date-only overlap constraint. One unique working date plus locked instant checks covers simultaneous edits and cross-zone nights.

## 5. Historic corrections and locks

**Decision** — Keep FR-064 on the original route. The new permission and earlier-date check run only on the new route. Share the lower-level ordered transition, user locks, 011 manual attribution, real submission window and expected-close predicates. Store a complete gap independently.

**Reason** — The 011 manual same-day test is enforced by its service. Its SQL allows effective time before recording. A separate route can append a past endpoint without changing that test. Inserting a pair into 011 would break append order or require two consumptions in one window.

**Alternative rejected** — Updating old evidence, relaxing the 011 input schema for managers or calling two manual punches for a gap. Use one audited adjustment, and include it in every chronology check.

## 6. Results and payroll

**Decision** — Project exact elapsed time from the source union and issue deterministic revisions. Guard mutable period facts with [period protection](contracts/results.md#period-protection).

**Reason** — `src/app/api/payroll-runs/[id]/process/route.ts` locks a draft, submits slips and can go directly to completed. `salary_slip_status` has draft, submitted and cancelled. Payment is `paid_at`, never a paid status. No general reopened flag exists. Protect unknown run scope and require payroll's own reversal evidence.

**Alternative rejected** — Waiting for a visible processing row, testing the current month alone or trusting an unlocked preview. Use a transaction barrier shared with status writers and repeat the checks after waiting. No pay calculation or reopening control.

## 7. Persistence and lifecycle

**Decision** — Use the 011 RLS pattern and 4.13 deletion entry points. Require one PM-assigned migration and a clean schema generation. Verify SQL-only grants and policies separately on PGlite.

**Reason** — Billing deletes in dependency order. Account deletion has a replica-mode sweep. Trigger-dependent cascade alone cannot cover both.

**Alternative rejected** — A result cache, parallel audit infrastructure or a new platform privilege. Station 1.10 and `logActivityTx` supply transactional outcomes. Test state and race boundaries separately.
