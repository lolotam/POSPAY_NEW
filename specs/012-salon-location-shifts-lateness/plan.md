# Implementation Plan: Station 4.8 — Attendance Location, Shifts and Lateness

**Branch** `feat/salon-4-8` | **Date** 2026-12-14 | **Source audit** 2026-12-16 | **Spec** [spec.md](spec.md)

**Input** `specs/012-salon-location-shifts-lateness/spec.md` · **Migration** `drizzle/0174_salon_attendance_controls.sql` (immediately after `0173_offline_pos_credit_decisions`).

## Summary

Extend the 011 scanner with branch checks for both punches. Publish one dated continuous shift per employee with overnight support, compute explained exceptions, and add independently authorised historical corrections. Preserve original evidence and expose exact facts to 013. The [shipped baseline](quickstart.md#integration-evidence) includes 0170 and the 4.7 services. The [owner decision of 2026-12-16](spec.md) extends every 4.8 feature to all business types, including mixed companies.

## Technical Context

| Area | Choice |
|---|---|
| Language and platform | TypeScript 5, Next.js ^16.4.6 App Router on Node, React 19.2.3, responsive web |
| Dependencies | Drizzle ORM ^0.45.4, Zod 4, existing tenant, permission, translation, idempotency and audit services. No new package. |
| Storage | PostgreSQL 18, `src/lib/db/schema.ts`, Drizzle Kit and one numbered migration |
| Verification | Jest 30, Testing Library, PGlite migration replay, local disposable PostgreSQL for real races only, browser matrix |
| Scope and performance | Online scanner on phones, branch management, personal schedule, exception report and history. At least 19/20 per action within 15 seconds. Test 20 rosters and 50 contended operations. |
| Query budget | Fetch indexed date ranges and related facts in batches. Page by stable composite cursor. No per-row permission queries, offline writes or unbounded client histories. |

## Constitution Check

**Gate** — [POSPAY_NEW 1.1.1](../../.specify/memory/constitution.md). Checked before research and again against the proposed model and interfaces. These are design checks. Execution evidence belongs to implementation.

| Principle | Before Phase 0 | After Phase 1 and release condition |
|---|---|---|
| I. Tenant isolation | Tenant-owned HR facts, including audit and replay | Authenticated tenant context, explicit tenant predicates, verified composite references, branch filters, forced RLS and two-tenant PGlite for every persistence path. No privileged tenant read by bare ID. |
| II. Money | No monetary quantities | Elapsed time and calendar units only. No salary, cash, ledger, commission, exchange or rounding changes. Payroll status reads never post anything. |
| III. Tests | Tests first, real persistence | Fail on the old behaviour. Use PGlite by default. Only genuinely concurrent races PGlite cannot reproduce may use `*.pg.test.ts` on local disposable PostgreSQL. No shared DB, skips, weakened tests or mocked persistence. Run all gates below. |
| IV. Migration | ONE migration for this station | 0174 follows `0173_offline_pos_credit_decisions`. Increasing journal `when`, matching snapshot, transaction-compatible DDL, no local BEGIN/COMMIT, no applied-file edits, no loose SQL. No backfill planned. Any existing-data change must be idempotent and declared with scope under “Data change”. |
| V. Arabic-first UI | All screens and states | Arabic RTL and English LTR resources, Latin digits, Gregorian dates, tenant date/clock formats, branch day and tenant aggregate zone. At 390/820/1024/1440 px in both directions, no page overflow. Below 1024 px use ≥44 × 44 px targets. Phone tables retain every column, smaller type and internal scrolling. Migrate touched primitives to ui-sdk preserving props/exports. Use it for new ones where available. |
| VI. Production | Local fixtures only | No secrets or production writes. Only `pospay` for authorised pushes. Exclude `.env*` and `graphify-out/`. No bare stash. Owner approval at the time for production changes. Ops verifies container, migrations, logs, `/api/health` and `/login` read-only after merge. |
| VII. Delivery | Answers recorded in [spec.md](spec.md) | Separate station delivery. Follow [PIPELINE.md](../../docs/pospay/PIPELINE.md), Spec Kit clarify, plan, tasks, analyze, then implement. Lead commits, implementers never commit. PM numbers and merges. No unneeded features. |

Before review require `npx tsc --noEmit --incremental false -p .`, `npx eslint .` (0 errors), `npm run validate:migrations` and `npx jest --ci`. A load-only failure must pass alone and be disclosed in the PR. **Additional gate** — every migration CHECK and enum, including text value sets, must also be declared in `src/lib/db/schema.ts`. Run `npm run db:generate` after the snapshot. It must report **no changes**. Resolve drift within the single unshipped migration.

Documentation has no review tier requirement. Implementation is heavy for tenancy and authority. Use a different reviewer family at every tier, Codex sol for MiniMax or M4 for Codex, then independent debate outside the implementer family. Up to three local rounds unless the owner authorises more. PM requests GitHub Codex review and waits for findings disposition and green CI.

## Architecture

### Shared trust boundary

In `withAuthTenant*` routes or `withTenant` / `withTenantTransaction` services, derive the tenant and local user from the verified session. Resolve one active `users` row in an active `tenants` row. For an account-backed user match the active `account_tenants` row to that account and tenant. Validate the same for the subject and require `employee_profiles.employment_status = 'active'` by tenant and user. The recorder needs no profile when acting for another person. Never accept actor or company as body fields.

Reuse `resolveActor`, `activeProfile`, `eligibleEmployee`, `authorizeAttendance` and `hasRecordedEndpoint` in `src/lib/attendance/access.ts` for their existing roles. Use `isAttendanceEnabledFor` in `src/lib/attendance/enablement.ts` as the sole attendance gate. Pass `{ tenantId }` for company operations. Fail closed on a disabled or unresolved gate. Keep existing display, scan and same-day permissions independent of new management rights.

Read `loadBranchScope` in `src/lib/branches/scope.ts` independently for actor and subject. Company scope includes the owner. Restricted scope expands `user_scopes` by branch or activity. Empty stays empty, errors deny. Intersect results with a tenant-qualified inner join of active `branches` to active `activities` on tenant and activity ID. Use `isAttendanceEnabledFor({ tenantId, activityId })` with the verified parent ID as in `authorizeAttendance` and `eligibleBranches`. Apply before selection, preview, reads, counts and writes for every business type, including the 013 reader. Use `requireBranchAccess` for details and writes, `branchFilter` before counts, ordering or pagination and `requireCompanyScope` for company changes. `checkStaffAllowedInBranch` in `src/lib/branches/staff.ts` helps with selections. Repeat the checks at commit and before replay. A hidden conflict may block a write with a generic message only.

Use `requireFreshPermission` in `src/lib/auth/require-fresh-permission.ts` inside the transaction. Register the new key in `src/lib/auth/roles.ts` (defaults, HR group, label) and `PERMISSION_MODULE` for `hr`. Preserve owner invariants, custom override before base override before default and actual-role module closure. Only the actual owner may administer these grants, including bulk update, reset and custom-role changes. Validate tenant and target role. Preserve cache invalidation and session refresh. Never use the cached permission menu as authority.

Resolve `resolveEffectiveTimeZone({ branchTimeZone, tenantTimeZone })` from `src/lib/utils/date-format.ts` using `branches.timezone` and `tenants.timezone`. It delegates to `src/i18n/formatting.ts`. Use valid branch, valid tenant, then `Asia/Kuwait`. Use Gregorian calendar arithmetic for dates, UTC instants for elapsed durations, and the tenant aggregate zone for presentation across branches. Preserve original dates after settings change.

### HR navigation

Extend `attendanceNavigation` and `useAttendanceNavigation` through the existing lazy `GET /api/my/attendance/navigation`. Load when HR navigation becomes visible or the dashboard attendance panel opens. Use the [shared capability rules](contracts/settings.md#hr-navigation) for all business types. Omit `salonOnly`. Keep the existing in-flight request sharing and clear stale links on company or user change.

### Scanner and site management · US1

An employee manager edits a branch centre and radius. Keep `POST /api/attendance/clock`, `clock()`, signed `AQ1` purpose `'attendance'` and `attendance.clock.v1`. Put the check solely in `validatePunch(ctx)` at QR `write` per the [context contract](contracts/clock.md#single-punch-policy). Use `validateWindow` and serialize area changes with `lockBranchSettings` in [shipped order](data-model.md#atomic-transitions-and-derived-results). Collect one transient location per new attempt. Recheck the locked area and window at authoritative recording time. Store a positive area version on the immutable consumption and discard the reading. Support prior no-reading receipts. [Clock](contracts/clock.md) is the explicit supersession of the location prohibition for 4.8 QR punches. No other endpoint collects staff location.

### Publication · US2

Company owner/managers set grace. Owner also sets the historical range. Both are explicit nonnegative whole values. Publish only after grace is set. Copy grace into each occurrence, retaining it through later changes. Preview an inclusive bounded expansion, resolve local offset choices and lock all employees in UUID order. Check the entire company for both working-date uniqueness and intersecting intervals. Commit all candidates together or report an authorised conflict. Keep the employee schedule separate from the manager editor. Published facts survive definition retirement.

### Exceptions · US3

Project each relevant interval once alongside separately attributed gap visits. Allocate by unique positive overlap before date filtering. For a complete shift take first arrival, last departure and exact elapsed sum. Apply grace per end only. The [results contract](contracts/results.md) also covers incomplete, missing and review states, supersession, cross-month reads and the consumer seam. Multi-branch managers see only permitted rows. No absence, deduction or overtime decision here.

### Historical recovery · US4

Resolve `correctPastAttendance` via owner-controlled role or individual grants. Never grant a report implicitly. Reuse 011 today-only assistance unchanged in date and authority. A new route confirms earlier endpoints after rechecking the preview. Single actions share the manual policy, `coordinateWindow` and `transition`, consuming one current window. See [correction authority](contracts/past-correction.md#commit-and-recovery). A gap adds one complete adjustment without a window. Use shared user locks for all writers. Acquire the payroll barrier before any participating user locks on all protected mutations. Keep before/after references and one audit. A failed audit, changed preview or closed payroll rolls back the operation.

### Period coordination and delivery dependencies

Implement [period protection](contracts/results.md#period-protection) once here for use by 013. Coordinate the existing payroll writers only for lock ordering. The feature never changes their amounts, status transitions or outcomes. Include every protected month and submitted or paid slip even on a cross-month correction. Test lock ordering in both directions. A live scan stays available.

Use the existing transaction, retry and audit infrastructure. No staff location history or new signing key. Add `attendancePolicies`, `attendanceAreas`, `attendancePastGrants`, `attendanceShiftDefinitions`, `attendanceOccurrences`, `attendancePastCorrections` and the nullable legacy-compatible version in [data-model.md](data-model.md).

## Project Structure

### Documentation

[specs/012-salon-location-shifts-lateness](./) contains [spec](spec.md), [research](research.md), [data model](data-model.md), [quickstart](quickstart.md), [tasks](tasks.md) and [settings.md](contracts/settings.md), [clock.md](contracts/clock.md), [roster.md](contracts/roster.md), [results.md](contracts/results.md), [past-correction.md](contracts/past-correction.md).

### Source code from repository root

```text
src/lib/attendance/{access,enablement,clock,punch-policy,windows,token,rate-limit,history,manager-correction,settings,navigation,http,diagnostics}.ts
src/lib/attendance/{area,location,policy,past-grants,roster-time,roster,results,past-correction,period-protection}.ts
src/lib/attendance/__tests__/
src/lib/validation/schemas/attendance.ts
src/app/api/attendance/{area,policy,past-grants,clock,shifts,roster,roster/preview,results,past-corrections,past-corrections/preview}/route.ts
src/app/api/my/attendance/{route.ts,navigation/route.ts,roster/route.ts,results/route.ts}
src/app/api/attendance/{settings,display-token,manager-correction}/route.ts
src/app/api/{payroll-runs,salary-slips}/
src/app/c/[slug]/{dashboard,attendance,attendance/settings,attendance/roster,attendance/results,attendance/past-corrections}/page.tsx
src/app/c/(presentation)/[slug]/attendance/display/page.tsx
src/components/attendance/{AttendanceScanner.tsx,AttendanceRotationSettings.tsx,navigation.ts,submission.ts}
src/components/layout/{Navbar,ModuleSidebar}.tsx
src/components/pospay/TenantShell.tsx
src/lib/db/schema.ts
src/lib/auth/{roles,require-fresh-permission}.ts
src/app/api/{role-permissions,role-permissions/reset,custom-roles,custom-roles/[id]}/route.ts
src/app/c/[slug]/settings/role-permissions/page.tsx
src/lib/branches/scope-coverage.ts
src/lib/navigation/module-sidebar.ts
src/lib/billing/delete-tenant.ts
src/app/api/account/companies/route.ts
messages/{ar,en}/{staff,settings,nav}.json
drizzle/meta/{_journal.json,0174_snapshot.json}
```

Keep business operations in the domain services. Routes validate strict input and format responses. UI consumes scoped DTOs. Read the installed Next.js guides and ui-sdk skill and local docs before future implementation.

## Delivery sequence

1. Apply T001a. Extend 011 fixtures and write migration and authority tests, including restaurant enablement, lazy HR navigation and a geofenced punch. Build the single schema delta, scope enforcement, deletion and period protection.
2. Deliver the checked scanner first, then publication, reports and past corrections with tests before each behaviour. Rerun 011 regression tests including recovery, windows and today's assistance.
3. Verify the 013 reader, migration replay, all SC measurements, privacy and gates before heavy review.

## Complexity Tracking

The dedicated grant table fills a person-level gap in role overrides. Gap evidence preserves append-only 011 chronology. Shared payroll coordination closes a race with new protection. None changes monetary policy.

The owner directed this documentation pass to run without sub-agents or other CLIs. This scoped exception to the usual delegated drafting in Principle VII avoids launching a separate author against that instruction. It does not waive independent critique, implementation review or later routing. No code, migration, execution results or deployment are part of this plan.
