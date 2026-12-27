# General ledger and journals

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Reconcile sale and refund vouchers to line costs, posting configuration and the period close.

Shared surface. Confirm applicable module grants for each business type.

Integration boundary — GL posting, bank reconciliation and payroll

Upstream modules — money. Consumers — commissions, costing, delivery, loyalty, payments, reporting, restaurant.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (reviewed-source) — Admin maintains chart_of_accounts, fiscal_years, cost_centers and tax_templates; business events (sale, collection, refund, payroll) auto-post via src/lib/accounting/auto-post.ts postSaleToGL/postSaleCollectionToGL into gl_entries/journal_entry_items; period_closing_vouchers close periods per currency; bank_transactions reconcile against bank_accounts; posting failure must roll back the source transaction.

Risks — B6 money assurance open: posting balance/rollback unproven on pin. Widest shared surface in registry (301 paths); every financial writer can drift GL contracts.

Selected traces — src/lib/accounting/auto-post.ts:437 postSaleToGL, src/lib/accounting/auto-post.ts:1263 postSaleCollectionToGL, src/lib/accounting/auto-post.ts:57 accountingConfigFromSettings



## GL



Reconcile sale and refund vouchers to line costs, posting configuration and the period close.

**DONE-UNTESTED** · core or shared dependency · medium confidence. Accounts, journals and automatic posting

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm']

Remaining — Prove balanced entries, posting failure rollback and period close by currency Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — MONEY. Coordinate — Sales commit, Finance.

Decisions — 032:D4, 029:Q8, G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order. Check issues — None recorded. Gates — B6.

Reservations and holds — None recorded

Contract sources — No direct station. Review package evidence and scoped legacy contracts with PM.

Registry workPackages.GL — 0 requirements, 0 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/accounting/page.tsx`, `src/app/c/[slug]/accounting/audit/page.tsx`, `src/app/api/accounting/journal-entries/route.ts`, `src/app/api/accounting/audit/route.ts`, `src/app/api/accounting/setup/route.ts`, `src/lib/accounting/gl.ts`, `src/lib/accounting/reports.ts`, `src/lib/accounting/auto-post.ts`, `src/lib/accounting/gl-refusal.ts`

Tables — accounting_settings, bank_accounts, bank_transactions, budget_items, budgets, chart_of_accounts, cost_centers, dunning_types, dunnings, fiscal_years, gl_entries, journal_entries, journal_entry_items, period_closing_vouchers, recurring_journal_templates, tax_template_items, tax_templates. SQL history — 0189_lock_tenant_usage_for_gl, 0045_accounting_module, 0046_accounting_phase4_6, 0093_accounting_rls_coverage.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, exact money and posting. e2e/tests/critical/accounting.spec.ts, e2e/tests/workflows/05-accounting.spec.ts, e2e/tests/ui-workflows/06-accounting.spec.ts

**Proposed verification** — Attempt a sale during period close and inject posting failure. Require either a balanced journal for the right tenant and currency or full rollback. Include gift-only overpayment.

**Acceptance** — Prove balanced entries, posting failure rollback and period close by currency. Prove balanced entries, posting failure rollback and period close by currency

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).

## Unit index
Generated planning view. Use `python -B -X utf8 docs/management/execution/context.py ROLE ID` for exact original clauses, tests, blockers and full prerequisites. A queue is not a grant.

| ID | Package | Role | Phase | Rank | State | Prerequisites (first two) | Objective |
|---|---|---|---|---|---|---|---|
| GL-ACCEPT | GL | T2 | acceptance | P1 | BACKLOG | MONEY-ACCEPT | Prove balanced entries, posting failure rollback and period close by currency |
