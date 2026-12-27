# Platform administration

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Separate system-operator actions and tenant lifecycle operations from customer company routes.

Shared surface. Confirm applicable module grants for each business type.

Integration boundary — System sessions, audit and tenant provisioning

Upstream modules — permissions. Consumers — None recorded.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (documentation + selected source excerpt) — Super admins authenticate into sys-control with admin_sessions + admin_rate_limits; tenant lifecycle (create/suspend) and impersonation run through system_settings with admin_audit_logs attribution; impersonation boundary must never cross into customer routes.

Risks — Impersonation boundary on isolated fixtures unproven; highest-privilege surface.

Selected traces — src/app/api/sys-control/plan/route.ts:15

Proposed boundary check — Verify admin session denial precedes plan access. Compare rate limit and allowed responses.



## ADMIN



Separate system-operator actions and tenant lifecycle operations from customer company routes.

**DONE-UNTESTED** · core or shared dependency · medium confidence. System controls and tenant administration

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm']

Remaining — Check impersonation boundary, audit and tenant lifecycle on isolated fixtures Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — ACL. Coordinate — None recorded.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order. Check issues — None recorded. Gates — B5.

Reservations and holds — None recorded

Contract sources — No direct station. Review package evidence and scoped legacy contracts with PM.

Registry workPackages.ADMIN — 0 requirements, 0 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/sys-control/(protected)/page.tsx`, `src/app/sys-control/(auth)/login/page.tsx`, `src/app/api/sys-control/stats/route.ts`, `src/app/api/sys-control/plan/route.ts`, `src/app/api/sys-control/users/route.ts`, `src/app/sys-control/layout.tsx`, `src/app/sys-control/translations.ts`, `src/app/sys-control/(auth)/layout.tsx`

Tables — admin_audit_logs, admin_rate_limits, admin_sessions, super_admins, system_settings. SQL history — 0022_notification_system, 0026_unified_file_system, 0029_seed_super_admin, 0066_messaging_system, 0067_staff_chat_system, 0089_file_system_enhancements, 0113_admin_user_on_company, 0126_admin_audit_logs_super_admin, 0127_admin_session_token_hash, 0129_admin_rate_limit_bucket_key.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, security and privacy. src/app/sys-control/__tests__/page-guards.test.tsx, src/app/sys-control/__tests__/translations.test.ts, src/app/api/__tests__/sys-control-plan.pglite.test.ts

**Proposed verification** — Enter and exit impersonation. Compare principal, effective tenant and immutable actor record on each side, including a rejected cross-tenant action.

**Acceptance** — Check impersonation boundary, audit and tenant lifecycle on isolated fixtures. Check impersonation boundary, audit and tenant lifecycle on isolated fixtures

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).

## Unit index
Generated planning view. Use `python -B -X utf8 docs/management/execution/context.py ROLE ID` for exact original clauses, tests, blockers and full prerequisites. A queue is not a grant.

| ID | Package | Role | Phase | Rank | State | Prerequisites (first two) | Objective |
|---|---|---|---|---|---|---|---|
| ADMIN-ACCEPT | ADMIN | T2 | acceptance | P2 | BACKLOG | ACL-ACCEPT | Check impersonation boundary, audit and tenant lifecycle on isolated fixtures |
