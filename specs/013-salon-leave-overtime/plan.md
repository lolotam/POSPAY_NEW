# Implementation Plan: Salon 4.9 — Leave and Overtime

**Branch** `docs/salon-4-8-9-specs` | **Date** 2026-12-14 | **Spec** [spec.md](spec.md)

**Input** `specs/013-salon-leave-overtime/spec.md` · **Migration** `drizzle/<PM-number>_salon_leave_overtime.sql` (placeholder assigned at dispatch).

## Summary

Deliver company-defined leave types, yearly employee balances, branch requests, independent decisions and reasoned partial overtime. Expose reconciled date facts to 4.12 without payroll math. Depend on the [011 evidence model](../011-salon-qr-attendance/data-model.md) and [012 reader and period guard](../012-salon-location-shifts-lateness/contracts/results.md). These are specification dependencies, absent from today's schema. Verify their integrated interfaces first.

## Technical Context

| Area | Choice |
|---|---|
| Language and platform | TypeScript 5, Next.js ^16.4.6 App Router on Node, React 19.2.3, responsive web |
| Dependencies | Drizzle ORM ^0.45.4, Zod 4, existing tenant, permission, translation, idempotency and audit services. No new package. |
| Storage | PostgreSQL 18, `src/lib/db/schema.ts`, Drizzle Kit and one numbered migration |
| Verification | Jest 30, Testing Library, PGlite migration replay, local disposable PostgreSQL for real races only, browser matrix |
| Scope and performance | Personal leave, company HR, decision queues and period review. At least 18/20 requests within 90 seconds. Exercise 100 competing operations and 50 correction races. |
| Query budget | Fetch indexed date ranges and related facts in batches. Page by stable composite cursor. No per-row permission queries, offline writes or unbounded client histories. |

## Constitution Check

**Gate** — [POSPAY_NEW 1.1.1](../../.specify/memory/constitution.md). Checked before research and again against the proposed model and interfaces. These are design checks. Execution evidence belongs to implementation.

| Principle | Before Phase 0 | After Phase 1 and release condition |
|---|---|---|
| I. Tenant isolation | Tenant-owned HR facts, including audit and replay | Authenticated tenant context, explicit tenant predicates, verified composite references, branch filters, forced RLS and two-tenant PGlite for every persistence path. No privileged tenant read by bare ID. |
| II. Money | No monetary quantities | Elapsed time and calendar units only. No salary, cash, ledger, commission, exchange or rounding changes. Payroll status reads never post anything. |
| III. Tests | Tests first, real persistence | Fail on the old behaviour. Use PGlite by default. Only genuinely concurrent races PGlite cannot reproduce may use `*.pg.test.ts` on local disposable PostgreSQL. No shared DB, skips, weakened tests or mocked persistence. Run all gates below. |
| IV. Migration | ONE migration for this station | PM assigns the contiguous number at dispatch. Increasing journal `when`, matching snapshot, transaction-compatible DDL, no local BEGIN/COMMIT, no applied-file edits, no loose SQL. No backfill planned. Any existing-data change must be idempotent and declared with scope under “Data change”. |
| V. Arabic-first UI | All screens and states | Arabic RTL and English LTR resources, Latin digits, Gregorian dates, tenant date/clock formats, branch day and tenant aggregate zone. At 390/820/1024/1440 px in both directions, no page overflow. Below 1024 px use ≥44 × 44 px targets. Phone tables retain every column, smaller type and internal scrolling. Migrate touched primitives to ui-sdk preserving props/exports. Use it for new ones where available. |
| VI. Production | Local fixtures only | No secrets or production writes. Only `pospay` for authorised pushes. Exclude `.env*` and `graphify-out/`. No bare stash. Owner approval at the time for production changes. Ops verifies container, migrations, logs, `/api/health` and `/login` read-only after merge. |
| VII. Delivery | Answers recorded in [spec.md](spec.md) | Separate station delivery. Follow [PIPELINE.md](../../docs/pospay/PIPELINE.md), Spec Kit clarify, plan, tasks, analyze, then implement. Lead commits, implementers never commit. PM numbers and merges. No unneeded features. |

Before review require `npx tsc --noEmit --incremental false -p .`, `npx eslint .` (0 errors), `npm run validate:migrations` and `npx jest --ci`. A load-only failure must pass alone and be disclosed in the PR. **Additional gate** — every migration CHECK and enum, including text value sets, must also be declared in `src/lib/db/schema.ts`. Run `npm run db:generate` after the snapshot. It must report **no changes**. Resolve drift within the single unshipped migration.

Documentation has no review tier requirement. Implementation is heavy for tenancy and authority. Use a different reviewer family at every tier, Codex sol for MiniMax or M4 for Codex, then independent debate outside the implementer family. Up to three local rounds unless the owner authorises more. PM requests GitHub Codex review and waits for findings disposition and green CI.

## Architecture

### Shared trust boundary

In `withAuthTenant*` routes or `withTenant` / `withTenantTransaction` services, derive the tenant and local user from the verified session. Resolve one active `users` row in an active `tenants` row. For an account-backed user match the active `account_tenants` row to that account and tenant. Validate the same for the subject and require `employee_profiles.employment_status = 'active'` by tenant and user. The recorder needs no profile when acting for another person. Never accept actor or company as body fields.

Read `loadBranchScope` in `src/lib/branches/scope.ts` independently for actor and subject. Company scope includes the owner. Restricted scope expands `user_scopes` by branch or activity. Empty stays empty, errors deny. Intersect results with a tenant-qualified inner join of active `branches` to active `activities` on tenant and activity ID with `business_type = 'salon'`. Use `requireBranchAccess` for details and writes, `branchFilter` before counts, ordering or pagination and `requireCompanyScope` for company changes. `checkStaffAllowedInBranch` in `src/lib/branches/staff.ts` helps with selections. Repeat the checks at commit and before replay. A hidden conflict may block a write with a generic message only.

Use `requireFreshPermission` in `src/lib/auth/require-fresh-permission.ts` inside the transaction. Register the new key in `src/lib/auth/roles.ts` (defaults, HR group, label) and `PERMISSION_MODULE` for `hr`. Preserve owner invariants, custom override before base override before default and actual-role module closure. Only the actual owner may administer these grants, including bulk update, reset and custom-role changes. Validate tenant and target role. Preserve cache invalidation and session refresh. Never use the cached permission menu as authority.

Resolve `resolveEffectiveTimeZone({ branchTimeZone, tenantTimeZone })` from `src/lib/utils/date-format.ts` using `branches.timezone` and `tenants.timezone`. It delegates to `src/i18n/formatting.ts`. Use valid branch, valid tenant, then `Asia/Kuwait`. Use Gregorian calendar arithmetic for dates, UTC instants for elapsed durations, and the tenant aggregate zone for presentation across branches. Preserve original dates after settings change.

### Request lifecycle · US1 and US2

Expand inclusive calendar days even without a roster. Store a single-branch request with dated claims, type snapshot and optional schedule bindings. The employee sees every year slice and balance projection before submission. Recheck the fixed seven-date lookback on submission and cancellation. Recheck payroll protection on all dated changes. Pending does not debit. Pending withdrawal belongs to the applicant. Rejection or cancellation requires a reason from a different authorised actor.

Introduce `approveLeaveOvertime` for the owner and HR manager by default. Recheck grants for every queue, approval, cancellation, period read and replay. One transaction locks the subject shared with 012, validates source and claim versions, debits every year or none, writes private history and publishes a single eligible account notice. Add the approved-coverage guard to 012 roster writers inside that same locking order. Keep pending conflicts visible for resolution.

### Company HR · US3

Make company types and annual openings available as foundational data for US1. Company-scoped HR or the owner acting in HR uses fresh employee management and module access. A branch approver sees relevant quantities only. Keep opening and movements separate, project balances rather than maintaining a second total and prevent negative adjustments. Historical type snapshots survive. No auto-grants or borrowed days.

### Overtime · US4

Read exact 012 visit durations after matching, including historical adjustments once. Derive pending proposals only after completion, excluding covered and unresolved days. Compute the difference before flooring. Store proposed and approved quantities together with the decision and input revision. Approval can be full or reduced with a reason. Rejection contributes zero. A changed time source or leave event makes the old decision ineligible even if the calculated number stays the same. Retain terminal event IDs in the input revision when coverage ends so cancellation cannot revive a previous approval.

### Period review · US5

Reuse one read-only projection for the management screen and the future payroll consumer. Separate authority at entry. Reconcile by date and stable ID. A covered day off returns one unit with no occurrence. Possible absence requires clear finished work with no visits and no coverage or pending conflict. Never modify salary slips, runs, cash or commissions.

### Dependencies and privacy

Add the eight tables in [data-model.md](data-model.md), keeping notifications behind the 4.13-style claim boundary. Account-wide inbox messages contain generic keys and company routing only. Delete exact linked notices before removing claims in both company deletion paths. Never copy medical documents, attendance reasons or salary fields.

## Project Structure

### Documentation

[specs/013-salon-leave-overtime](./) contains [spec](spec.md), [research](research.md), [data model](data-model.md), [quickstart](quickstart.md), [tasks](tasks.md) and [leave.md](contracts/leave.md), [allowances.md](contracts/allowances.md), [notices.md](contracts/notices.md), [overtime.md](contracts/overtime.md), [period-facts.md](contracts/period-facts.md).

### Source code from repository root

```text
src/lib/leave/{access,calendar,types,allowances,requests,decisions,notices,overtime,period-facts}.ts
src/lib/leave/__tests__/
src/lib/attendance/{roster,results,period-protection}.ts
src/lib/validation/schemas/leave.ts
src/app/api/my/leave/{route.ts,preview/route.ts,[id]/withdraw/route.ts,balances/route.ts,overtime/route.ts}
src/app/api/leave/{types,allowances,allowances/[id]/adjustments,requests,requests/[id],requests/[id]/decision,overtime,overtime/[occurrenceId]/decision,period}/route.ts
src/app/api/account/notifications/route.ts
src/app/c/[slug]/leave/{page.tsx,requests/,allowances/,overtime/,period/}
src/components/leave/
src/lib/db/schema.ts
src/lib/auth/{roles,require-fresh-permission}.ts
src/app/api/{role-permissions,role-permissions/reset,custom-roles,custom-roles/[id]}/route.ts
src/app/c/[slug]/settings/role-permissions/page.tsx
src/lib/branches/scope-coverage.ts
src/lib/navigation/module-sidebar.ts
src/lib/billing/delete-tenant.ts
src/app/api/account/companies/route.ts
messages/{ar,en}/{staff,settings,nav}.json
drizzle/meta/{_journal.json,<PM-number>_snapshot.json}
```

Keep business operations in the domain services. Routes validate strict input and format responses. UI consumes scoped DTOs. Read the installed Next.js guides and ui-sdk skill and local docs before future implementation.

## Delivery sequence

1. Confirm 012 integration and write foundational schema, access, shared lock, catalogue and balance tests before production work. Build one migration and the minimum read model for requests.
2. Exercise each P1 story with controlled fixtures. Verify HR setup, then the end-to-end request and decision workflow. Run overtime with both clean and corrected results.
3. Reconcile P2 period facts and prove rollback, cross-branch races, dual deletion and the full UI matrix. Complete the release gates.

## Complexity Tracking

The optional occurrence preserves days off. The movement history supports reasoned adjustment and exact reversals. A narrow inbox trigger follows 4.13 because ordinary tenant roles cannot write account-wide rows. No new RLS exemption, scheduler or payroll table.

The owner directed this documentation pass to run without sub-agents or other CLIs. This scoped exception to the usual delegated drafting in Principle VII avoids launching a separate author against that instruction. It does not waive independent critique, implementation review or later routing. No code, migration, execution results or deployment are part of this plan.
