# Account membership

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Keep the person, selected company and available memberships consistent during transfer and invitation.

Shared surface. Confirm applicable module grants for each business type.

Integration boundary — Account sign-in and invitation delivery

Upstream modules — identity. Consumers — billing, companies.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (documentation + selected source excerpt) — A person (accounts) holds memberships in tenants via account_tenants; staff invites carry expiry and convert into membership; account switch exchanges context through account_sessions; company transfer re-issues transfer tokens (account-auth/transfer) and re-checks access on next auth resolution.

Risks — B5: transfer/invite edge cases (expiry, stale access after transfer) unverified on pin.

Selected traces — src/lib/db/account-lock.ts:8

Proposed boundary check — Compete for an account-level change and a shared read. Verify lock scope and release on rollback.



## ACC



Keep the person, selected company and available memberships consistent during transfer and invitation.

**DONE-UNTESTED** · core or shared dependency · medium confidence. Account context, memberships, company transfer

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm']

Remaining — Verify account switch, invite expiry and company access after transfer Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — ID. Coordinate — Identity.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order. Check issues — None recorded. Gates — B5.

Reservations and holds — None recorded

Contract sources — No direct station. Review package evidence and scoped legacy contracts with PM.

Registry workPackages.ACC — 0 requirements, 0 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/account/page.tsx`, `src/app/account/team/page.tsx`, `src/app/api/account/route.ts`, `src/app/api/account/team/route.ts`, `src/app/api/account/usage/route.ts`, `src/app/account/layout.tsx`, `src/lib/db/account-lock.ts`

Tables — account_notifications, account_sessions, account_subscription_credits, account_tenants, accounts. SQL history — 0045_accounting_module, 0046_accounting_phase4_6, 0056_wip_account_tracking, 0063_account_avatar, 0065_account_last_active, 0075_account_sessions, 0093_accounting_rls_coverage, 0105_cash_over_short_account, 0112_pos_profile_payment_account, 0132_account_trial_used_at, 0136_accounts_date_format_default, 0155_accounts_language_default_ar, 0156_accounts_phone_optional.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, security and privacy. src/i18n/__tests__/account-language.test.ts, src/app/account/sites/__tests__/page.test.tsx, src/lib/account/__tests__/site-filter.test.ts

**Proposed verification** — Accept an invitation while switching company, then reuse its expired link. Check the selected membership and ensure neither company inherits the other's grants.

**Acceptance** — Verify account switch, invite expiry and company access after transfer. Verify account switch, invite expiry and company access after transfer

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).

## Unit index
Generated planning view. Use `python -B -X utf8 docs/management/execution/context.py ROLE ID` for exact original clauses, tests, blockers and full prerequisites. A queue is not a grant.

| ID | Package | Role | Phase | Rank | State | Prerequisites (first two) | Objective |
|---|---|---|---|---|---|---|---|
| ACC-ACCEPT | ACC | T2 | acceptance | P2 | BACKLOG | ID-ACCEPT | Verify account switch, invite expiry and company access after transfer |
