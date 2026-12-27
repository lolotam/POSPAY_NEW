# Role and permission checks

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Apply effective grants, including revocation, at screen and write boundaries.

Shared surface. Confirm applicable module grants for each business type.

Integration boundary — Session, role overrides and branch access

Upstream modules — branches. Consumers — assistance, audit, dealership, files, notifications, platform, register, staff, workshop.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (reviewed-source) — module_access + custom_roles + role_permission_overrides define effective grants; requireFreshPermission (src/lib/auth/require-fresh-permission.ts:594 verified) re-checks at write boundaries with PERMISSION_MODULE mapping and freshBalanceAuthority; permission cache must invalidate on mid-session revocation; branch access layers into checks.

Risks — Mid-session revocation propagation (reads, writes, cache) unproven; stale cache = unauthorized access.

Selected traces — src/lib/auth/require-fresh-permission.ts:594 requireFreshPermission, src/lib/auth/require-fresh-permission.ts:178 freshBalanceAuthority



## ACL



Apply effective grants, including revocation, at screen and write boundaries.

**DONE-UNTESTED** · core or shared dependency · medium confidence. Screen grants and fresh permission checks

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm']

Remaining — Revoke a grant mid-session and check affected reads, writes and cache Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — BR. Coordinate — Identity.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order. Check issues — None recorded. Gates — B5.

Reservations and holds — None recorded

Contract sources — No direct station. Review package evidence and scoped legacy contracts with PM.

Registry workPackages.ACL — 0 requirements, 0 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/settings/staff/page.tsx`, `src/app/sys-control/(protected)/users/page.tsx`, `src/app/api/role-permissions/route.ts`, `src/app/api/users/route.ts`, `src/app/api/users/[id]/route.ts`, `src/app/api/users/invites/route.ts`, `src/lib/validation/schemas/users.ts`

Tables — custom_roles, module_access, role_permission_overrides, staff_invites, users. SQL history — 0167_users_session_version, 0109_role_permissions, 0115_users_auth_columns.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, security and privacy. src/app/api/__tests__/users-directory.pglite.test.ts, src/app/api/__tests__/users-update-linked.pglite.test.ts, src/app/api/__tests__/users-put-hash-outside-lock.pglite.test.ts

**Proposed verification** — Revoke access between list and submit. Compare direct API, export, cached navigation and retry. A hidden button alone is insufficient.

**Acceptance** — Revoke a grant mid-session and check affected reads, writes and cache. Revoke a grant mid-session and check affected reads, writes and cache

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).

## Unit index
Generated planning view. Use `python -B -X utf8 docs/management/execution/context.py ROLE ID` for exact original clauses, tests, blockers and full prerequisites. A queue is not a grant.

| ID | Package | Role | Phase | Rank | State | Prerequisites (first two) | Objective |
|---|---|---|---|---|---|---|---|
| ACL-ACCEPT | ACL | T2 | acceptance | P1 | BACKLOG | BR-ACCEPT | Revoke a grant mid-session and check affected reads, writes and cache |
