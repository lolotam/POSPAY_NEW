# Commission posting

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Tie performer allocation to the original line, reversal fraction and eventual payout.

Salon and applicable staff settings

Integration boundary — Statement approval, payroll and sale reversal

Upstream modules — accounting, staff. Consumers — payroll, salon, units.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (documentation + selected source excerpt) — Sale lines record performers (sale_item_performers); commission_plans/rates (versioned, with service overrides) allocate per performer into commissions; reversal applies the original fraction on refunds; salon_commission_periods aggregate entries; approved statements produce commission_payouts net of reversals.

Risks — Independent rates, cancellation and payout net unproven before UOM fraction extension (B7).

Selected traces — src/lib/commissions/rules.ts:14

Proposed boundary check — Reject invalid plan bodies before persistence. Reproduce a reversal against the originally assigned plan.



## COMM



Tie performer allocation to the original line, reversal fraction and eventual payout.

**DONE-UNTESTED** · core or shared dependency · medium confidence. Existing service commission posting and reversal

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm', 'historical evidence with exclusions']

Remaining — Prove independent staff rates, cancellation and payout net before UOM extension Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — GL, HR. Coordinate — Finance.

Decisions — 032:D3, 032:D5, G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order, Payroll cleanup. Check issues — None recorded. Gates — B7.

Reservations and holds — 018-2S

Contract sources — [003](../../../specs/003-salon-commission-statement/spec.md)

Registry workPackages.COMM — 0 requirements, 0 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/my/commissions/page.tsx`, `src/app/c/[slug]/settings/commissions/page.tsx`, `src/app/api/commissions/route.ts`, `src/app/api/my/commissions/route.ts`, `src/app/api/commissions/[id]/route.ts`, `src/lib/commissions/rules.ts`, `src/lib/commissions/staff.ts`, `src/lib/commissions/posting.ts`, `src/lib/commissions/versions.ts`

Tables — commission_payouts, commission_plan_versions, commission_plans, commission_rates, commission_service_overrides, commissions, sale_item_performers, salon_commission_activations, salon_commission_entries, salon_commission_periods. SQL history — 0158_salon_automatic_commission, 0160_salon_commission_statements, 0052_commission_payout_salary_slip_fk, 0153_salon_commission_plans.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, exact money and posting, PG concurrency and idempotency. src/components/commissions/__tests__/errors.test.ts, src/lib/commissions/__tests__/salon-4-6-csv.test.ts, src/lib/commissions/__tests__/salon-4-6-money.test.ts

**Proposed verification** — Change performer rates after posting. Partially reverse and pay out twice. Reconcile original allocations, cumulative caps and the employee statement.

**Acceptance** — Prove independent staff rates, cancellation and payout net before UOM extension. Prove independent staff rates, cancellation and payout net before UOM extension

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).

## Unit index
Generated planning view. Use `python -B -X utf8 docs/management/execution/context.py ROLE ID` for exact original clauses, tests, blockers and full prerequisites. A queue is not a grant.

| ID | Package | Role | Phase | Rank | State | Prerequisites (first two) | Objective |
|---|---|---|---|---|---|---|---|
| COMM-ACCEPT | COMM | T2 | acceptance | P2 | BACKLOG | GL-ACCEPT, HR-ACCEPT | Prove independent staff rates, cancellation and payout net before UOM extension |
