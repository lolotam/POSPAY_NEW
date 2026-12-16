# Implementation Plan: Salon 4.9 — Leave and Overtime

**Branch** `feat/salon-4-9` | **Date** 2026-12-16 | **Spec** [spec.md](spec.md)

**Input** `specs/013-salon-leave-overtime/spec.md` · **Migration** `drizzle/0175_salon_leave_overtime.sql` (provisional, next free number on merge-time rebase).

## Summary

Deliver company-defined leave types, yearly employee balances, branch requests, independent decisions and reasoned partial overtime. Expose reconciled date facts to 4.12 without payroll math. Build on merged 4.7 attendance records and 4.8 roster, results and protection. [Decisions](spec.md#decisions) apply to every business type. Apply the 2026-12-16 owner card (Q1–Q6) in all phases.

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
| IV. Migration | ONE migration for this station | Provisional 0175 follows 0174 on `main`. Use journal `idx: 175` and `0175_snapshot.json` `prevId` equal to the 0174 snapshot `id`. At merge-time rebase use the next free slot as for 0174 and reconcile SQL, journal, snapshot chain and references together. Increasing journal `when`, transaction-compatible DDL, no local BEGIN/COMMIT, no applied-file edits, no loose SQL. No backfill planned. Any existing-data change must be idempotent and declared with scope under “Data change”. |
| V. Arabic-first UI | All screens and states | Typed `ar` and `en` keys, Arabic RTL and English LTR resources, Latin digits, Gregorian dates, tenant date/clock formats, branch day and tenant aggregate zone. At 390/820/1024/1440 px in both directions, no page overflow. Use ≥44 × 44 px targets at all widths. In `src/components/attendance/presentation.ts` verify and reuse the `main` exports `touchTarget` and `button` in foundation. Assert explicit 44px classes. Phone tables retain every column, smaller type and internal scrolling. Migrate touched primitives to ui-sdk preserving props/exports. Use it for new ones where available. |
| VI. Production | Local fixtures only | No secrets or production writes. Only `pospay` for authorised pushes. Exclude `.env*` and `graphify-out/`. No bare stash. Owner approval at the time for production changes. Ops verifies container, migrations, logs, `/api/health` and `/login` read-only after merge. |
| VII. Delivery | Answers recorded in [spec.md](spec.md) | Separate station delivery. Follow [PIPELINE.md](../../docs/pospay/PIPELINE.md), Spec Kit clarify, plan, tasks, analyze, then implement. Lead commits, implementers never commit. PM coordinates migration order and merge. No unneeded features. |

Before review require `npx tsc --noEmit --incremental false -p .`, `npx eslint .` (0 errors), `npm run validate:migrations` and `npx jest --ci`. A load-only failure must pass alone and be disclosed in the PR. **Additional gate** — every migration CHECK and enum, including text value sets, must also be declared in `src/lib/db/schema.ts`. Run `npm run db:generate` after the snapshot. It must report **no changes**. Resolve drift within the single unshipped migration. Compare ACLs. Only new tables may receive `app_user` grants. Never add UPDATE or other grants on existing or global tables. Test every application write/lock path under `SET ROLE app_user`. Require the [concurrency protocol](quickstart.md#concurrency-protocol) for every station `*.pg.test.ts`, including mandatory `SALON49_PG_URL`, verified working-tree guard removal and restoration and 10/10 cold runs.

Documentation has no review tier requirement. Implementation is heavy for tenancy and authority. Use a different reviewer family at every tier, Codex sol for MiniMax or M4 for Codex, then independent debate outside the implementer family. Up to three local rounds unless the owner authorises more. PM requests GitHub Codex review and waits for findings disposition and green CI.

## Architecture

### Shared trust boundary

In `withAuthTenant*` routes or `withTenant` / `withTenantTransaction` services, derive the tenant and local user from the verified session. Resolve one active `users` row in an active `tenants` row. For an account-backed user match the active `account_tenants` row to that account and tenant. For live operations validate the same for the subject and require `employee_profiles.employment_status = 'active'` by tenant and user. The recorder needs no profile when acting for another person. Never accept actor or company as body fields.

Reuse `resolveActor`, `eligibleEmployee` and `eligibleBranches` in `src/lib/attendance/{access,history}.ts`. Gate every business type only through `isAttendanceEnabledFor({ tenantId })` and additionally `isAttendanceEnabledFor({ tenantId, activityId })` on verified active branch/activity pairs. Resolve fresh `loadBranchScope` for actor and employee independently. For pending queue, detail, decision and replay use [current branch authority](contracts/leave.md#pending-requests-after-transfer) before filters or counts. For historical facts use original subjects and current caller authority per US5. Check company scope for administration, branch access before details and writes, filter before counts and pagination, and reauthorise after waits and before replay. A hidden conflict gets only a generic message.

4.8 T018a covers resource access and replay, reused in T017. Deliver T015a during foundation after T015, before T016–T017. Extend `requireFreshPermission` and its single-snapshot decision for `correctPastAttendance` and `approveLeaveOvertime`. Read each key's own personal grants. Keep actual owner behaviour, active custom-role checks, custom/base/default precedence and HR module closure. An effective explicit denial defeats a personal grant. Register both new role keys, labels and HR mappings. Only approval supports personal grants among the two. Only the owner controls personal grants and role/custom-role changes including reset, replacement and changes of base role. See [access and grant endpoints](contracts/leave.md#access). Cache and navigation never authorise requests.

Resolve `resolveEffectiveTimeZone({ branchTimeZone, tenantTimeZone })` from `src/lib/utils/date-format.ts` using `branches.timezone` and `tenants.timezone`. It delegates to `src/i18n/formatting.ts`. Use valid branch, valid tenant, then `Asia/Kuwait`. Use Gregorian calendar arithmetic for dates, UTC instants for elapsed durations, and the tenant aggregate zone for presentation across branches. Preserve original dates after settings change.

### Request lifecycle · US1 and US2

Limit preview and submission to 366 inclusive days. Expand inclusive calendar days even without a roster. Store a single-branch request with dated claims, type snapshot and optional schedule bindings. The employee sees every year slice and balance projection before submission. Recheck the fixed seven-date lookback only on submission. Period protection alone bounds cancellation in time. Pending does not debit. Only an eligible applicant still in the submitted branch can withdraw. After a transfer the unchanged pending request follows the employee to the new approver queue. Preserve the submitted branch for calendar and roster checks. Recheck the current branch after waits for both approval and rejection. Rejection or cancellation requires a reason from a different authorised actor.

Require `approveLeaveOvertime` from an owner-controlled role or personal grant, preserving actual owner access. No branch-manager or HR default. Recheck grants for every queue, approval, cancellation, period read and replay. One transaction locks the subject shared with 012, validates source and claim versions, debits every year or none, writes private history and publishes a single eligible account notice. Add the approved-coverage guard to 012 roster writers inside that same locking order. Allow pending roster changes and rebind on approval unless work moves to another branch. Deliver `myLeave` navigation in US1 and both `LEAVE_COVERED` and the results overlay in US2 per [attendance integration](contracts/leave.md#attendance-integration).

### Coordination across stories

Follow [atomic transition order](data-model.md#atomic-transition-order). For dated changes take `lockAttendancePeriods` first in its own statement. Then lock users in ascending ID and read attendance under the subject lock. Take 4.9 locks on personal grants, types, requests, dates, allowances in employee/type/year order and overtime decision keys. Skip irrelevant locks. Use advisory transaction locks or rows already updatable by `app_user`. Share the same subject and allowance locks with HR edits. Withdrawal and rejection of pending requests take the barrier and skip the protection refusal. For all other dated changes after waits check `employeePeriodsProtected` on all affected leave, shift and visit ranges including overnight endpoints. Fail closed with `PERIOD_PROTECTED`. Protect the run month only for employees on slips linked to processing or completed runs (Q3). Translate the refusal and preserve tenant-wide `periodsProtected` for 4.8. Keep the existing exclusive payroll side unchanged.

### Company HR · US3

Make company types and annual openings available as foundational data for US1. Require company scope and HR module plus effective `owner` or `hr_manager` role or fresh `manageLeaveBalances` per [HR contract](contracts/allowances.md). A branch approver sees relevant quantities only. Require one HR-entered opening including carryover per employee/type/year across branches, for paid and unpaid types. Distinguish unset from zero. Keep opening and movements separate, project balances rather than maintaining a second total and prevent negative adjustments. Retire mistaken types, retain trimmed case-sensitive unique names and preserve historical snapshots. No auto-grants or borrowed days. Credit each cancelled debit in its original year only. Audit before/after days and render the [bilingual history entry](contracts/allowances.md#prior-year-cancellation). HR records any change to entered carryover separately.

### Overtime · US4

Use `readAttendanceFactsBatch` for scoped queues and `readAttendanceFacts` for one subject in the caller transaction and the result `revision` from `projectResults`. Require `complete` with an occurrence. `without_shift` is informational until a 4.8 retroactive shift changes the source revision and establishes eligibility (Q5). Use `floor(max(0, workedUs − scheduledUs) / 60000000)` with exact integers. Never subtract `gapsUs` again. Exclude covered and unresolved days. Store proposed and approved quantities together with the decision and input revision. Approval can be full or reduced with a reason. Rejection contributes zero. Follow the [v1 digest](contracts/overtime.md#source-revision) for attendance plus approved and cancelled leave only. Recheck pending eligibility independently. Freeze protected decisions. In open periods append reasoned replacements against the current tip under Q6.

### Period review · US5

Use `exceedsRosterDays` with `MAX_ROSTER_DAYS` and page by `MAX_ATTENDANCE_PAGE_SIZE` from `src/lib/attendance/limits.ts`. Reuse one read-only projection for the management screen and the future payroll consumer. Separate authority at entry. Reconcile by date and stable ID. A covered day off returns one unit with no occurrence. Possible absence requires clear finished work with no visits and no coverage or pending conflict. Never modify salary slips, runs, cash or commissions. Use `readHistoricalAttendanceFacts` for preserved subjects and inactive branches under fresh caller scope. For review and queues sign server `asOf`, read leave and decisions in one statement and limit stability to finished dates. Show payroll processors [monthly counts and 4.12 guidance](contracts/period-facts.md#pre-processing-warning) before confirmation.

### Dependencies and privacy

Add the nine tables (including `leave_approval_grants`) in [data-model.md](data-model.md), keeping notifications behind the 4.13-style claim boundary. Account-wide inbox messages contain generic keys and company routing only. Delete exact linked notices before removing claims in both company deletion paths. Never copy medical documents, attendance reasons or salary fields.

## Project Structure

### Documentation

[specs/013-salon-leave-overtime](./) contains [spec](spec.md), [research](research.md), [data model](data-model.md), [quickstart](quickstart.md), [tasks](tasks.md) and [leave.md](contracts/leave.md), [allowances.md](contracts/allowances.md), [notices.md](contracts/notices.md), [overtime.md](contracts/overtime.md), [period-facts.md](contracts/period-facts.md).

### Source code from repository root

```text
src/lib/leave/{access,approval-grants,calendar,types,allowances,requests,decisions,notices,overtime,period-facts}.ts
src/lib/leave/__tests__/
src/lib/attendance/{access,enablement,history,limits,past-grants,roster,results,navigation,period-protection}.ts
src/lib/validation/schemas/leave.ts
src/app/api/my/leave/{route.ts,preview/route.ts,[id]/withdraw/route.ts,balances/route.ts,overtime/route.ts}
src/app/api/leave/{approval-grants,types,types/[id]/retire,allowances,allowances/[id]/adjustments,requests,requests/[id],requests/[id]/decision,overtime,overtime/[occurrenceId]/decision,period}/route.ts
src/app/api/account/notifications/route.ts
src/app/c/[slug]/leave/{page.tsx,requests/,allowances/,overtime/,period/}
src/components/leave/
src/components/attendance/{presentation.ts,AttendanceRoster.tsx,AttendanceResults.tsx}
src/app/account/notifications/page.tsx
src/app/api/payroll-runs/[id]/pending-items/route.ts
src/app/c/[slug]/{layout.tsx,hr/payroll-runs/[id]/page.tsx}
src/lib/db/schema.ts
src/lib/auth/{roles,require-fresh-permission}.ts
src/app/api/{role-permissions,role-permissions/reset,custom-roles,custom-roles/[id]}/route.ts
src/app/c/[slug]/settings/role-permissions/page.tsx
src/lib/branches/scope-coverage.ts
src/lib/navigation/module-sidebar.ts
src/lib/billing/delete-tenant.ts
src/app/api/account/companies/route.ts
messages/{ar,en}/{staff,settings,nav}.json
drizzle/meta/{_journal.json,0175_snapshot.json}
```

Keep business operations in the domain services. Routes validate strict input and format responses. UI consumes scoped DTOs. Read the installed Next.js guides and ui-sdk skill and local docs before future implementation.

## Delivery sequence

1. Require green checkpoints per phase. Use the merged 4.8 interfaces and write foundational schema, access, shared lock, catalogue and balance tests before production work. Build one migration and the minimum read model for requests.
2. Exercise each P1 story with controlled fixtures. Verify HR setup, then the end-to-end request and decision workflow. Run overtime with both clean and corrected results.
3. Reconcile P2 period facts and prove rollback, cross-branch races, dual deletion and the full UI matrix. Complete the release gates.

## Complexity Tracking

The optional occurrence preserves days off. The movement history supports reasoned adjustment and exact reversals. A narrow inbox trigger follows 4.13 because ordinary tenant roles cannot write account-wide rows. No new RLS exemption, scheduler or payroll table.

The owner directed this documentation pass to run without sub-agents or other CLIs. This scoped exception to the usual delegated drafting in Principle VII avoids launching a separate author against that instruction. It does not waive independent critique, implementation review or later routing. No code, migration, execution results or deployment are part of this plan.
