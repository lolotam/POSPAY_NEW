# Company setup

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Initialize business-specific company settings, currency and tenant-scoped preferences.

Shared surface. Confirm applicable module grants for each business type.

Integration boundary — Account onboarding and subscription entitlements

Upstream modules — accounts. Consumers — branches.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (documentation + selected source excerpt) — Onboarding moves pending_companies into tenants with business-type defaults; settings and workspace_configs initialize per business type; setup_progress tracks completion; activities record setup steps; settings isolation must survive reload.

Risks — Per-business-type settings isolation after reload unverified (B5).

Selected traces — src/lib/auth/require-company.ts:10

Proposed boundary check — Compare missing company selection and revoked membership before using the tenant ID.



## ORG



Initialize business-specific company settings, currency and tenant-scoped preferences.

**DONE-UNTESTED** · core or shared dependency · medium confidence. Business setup and company preferences

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm']

Remaining — Create each business type and verify settings isolation after reload Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — ACC. Coordinate — None recorded.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order. Check issues — None recorded. Gates — B5.

Reservations and holds — None recorded

Contract sources — No direct station. Review package evidence and scoped legacy contracts with PM.

Registry workPackages.ORG — 0 requirements, 0 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/setup/page.tsx`, `src/app/(dashboard)/settings/page.tsx`, `src/app/api/tenants/[tenantId]/currency/route.ts`, `src/app/api/company/subscription/route.ts`, `src/app/api/company/storage-quota/route.ts`, `src/lib/auth/require-company.ts`, `src/lib/company/screen-context.ts`, `src/lib/navigation/company-only.ts`, `src/lib/billing/activate-company.ts`

Tables — activities, pending_companies, settings, setup_progress, tenants, workspace_configs. SQL history — 0038_business_type_fields, 0047_setup_wizard, 0061_setup_progress, 0064_fix_setup_progress_rls, 0084_add_dealership_business_type, 0113_admin_user_on_company, 0145_salon_business_type.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, security and privacy. src/__tests__/company-only-ratchet.test.ts, src/app/api/__tests__/company-only-403.pglite.test.ts, src/app/api/__tests__/company-hierarchy.pglite.test.ts

**Proposed verification** — Set different default currencies and business types on two tenants. Reload each through a new session and compare persisted values and module visibility.

**Acceptance** — Create each business type and verify settings isolation after reload. Create each business type and verify settings isolation after reload

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).

## Unit index
Generated planning view. Use `python -B -X utf8 docs/management/execution/context.py ROLE ID` for exact original clauses, tests, blockers and full prerequisites. A queue is not a grant.

| ID | Package | Role | Phase | Rank | State | Prerequisites (first two) | Objective |
|---|---|---|---|---|---|---|---|
| ORG-ACCEPT | ORG | T2 | acceptance | P2 | BACKLOG | ACC-ACCEPT | Create each business type and verify settings isolation after reload |
