# Subscription billing

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Tie plan usage and wallet updates to one accepted subscription transaction.

Shared surface. Confirm applicable module grants for each business type.

Integration boundary — Billing provider callbacks and quota records

Upstream modules — accounts, payments. Consumers — None recorded.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (documentation + selected source excerpt) — Tenant subscribes to subscription_plans; entitlements and tenant_usage quota gate features; wallet moves recorded in credit_transactions; provider renewal callbacks must be idempotent (duplicate callback accepted once) into billing_invoices with ledger trace.

Risks — Duplicate callback and renewal ledger unproven under provider sandbox (B6).

Selected traces — src/lib/billing/plan.ts:7

Proposed boundary check — Reject excess amount digits and verify the active standard plan cannot be confused with stale pricing.



## BILL



Tie plan usage and wallet updates to one accepted subscription transaction.

**DONE-UNTESTED** · core or shared dependency · medium confidence. Plan entitlements, wallet and billing flows

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm', 'historical evidence with exclusions', 'external acceptance pending']

Remaining — Verify renewal, quota, duplicate callback and ledger under provider sandbox Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — ACC, PAY. Coordinate — None recorded.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order, Provider acceptance. Check issues — None recorded. Gates — B6.

Reservations and holds — None recorded

Contract sources — No direct station. Review package evidence and scoped legacy contracts with PM.

Registry workPackages.BILL — 0 requirements, 0 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/account/billing/page.tsx`, `src/app/sys-control/(protected)/plan/page.tsx`, `src/app/api/account/billing/route.ts`, `src/app/api/billing/return/route.ts`, `src/app/api/billing/checkout/route.ts`, `src/lib/billing/plan.ts`, `src/lib/billing/pricing.ts`, `src/lib/billing/settings.ts`, `src/lib/billing/lock-order.ts`

Tables — billing_invoices, coupon_codes, credit_transactions, plan_price_history, subscription_plans, subscriptions, tenant_usage. SQL history — 0037_billing_overhaul, 0070_subscription_credits, 0128_subscription_pending_billing_cycle, 0134_d6_kwd_platform_billing, 0137_d6_yearly_plan, 0153_salon_commission_plans.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, exact money and posting, external provider. src/lib/billing/__tests__/pricing.test.ts, src/lib/billing/__tests__/lock-order.test.ts, src/lib/billing/__tests__/plan-expiry.test.ts

**Proposed verification** — Replay one accepted renewal and one rejected callback. Reconcile plan dates, quota and billing wallet independently of shop currency.

**Acceptance** — Verify renewal, quota, duplicate callback and ledger under provider sandbox. Verify renewal, quota, duplicate callback and ledger under provider sandbox

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).

## Unit index
Generated planning view. Use `python -B -X utf8 docs/management/execution/context.py ROLE ID` for exact original clauses, tests, blockers and full prerequisites. A queue is not a grant.

| ID | Package | Role | Phase | Rank | State | Prerequisites (first two) | Objective |
|---|---|---|---|---|---|---|---|
| PM-B6 | BILL | PM | release-gate | P0 | BLOCKED | BILL-ACCEPT, GL-ACCEPT +7 | FIN-002 · provider and money assurance |
| BILL-ACCEPT | BILL | T2 | acceptance | P2 | BACKLOG | ACC-ACCEPT, PAY-ACCEPT | Verify renewal, quota, duplicate callback and ledger under provider sandbox |
