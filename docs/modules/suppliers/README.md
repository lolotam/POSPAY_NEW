# Suppliers and quotations

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Carry validated terms and requisition lines into a scoped supplier purchase.

Retail, supermarket and stock-consuming service or restaurant workflows

Integration boundary — Purchase approvals and payable terms

Upstream modules — branches. Consumers — purchasing.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (documentation + selected source excerpt) — suppliers carry payment_terms (from payment_terms_templates) and balances (supplier_balance_audit); purchase_requisitions(+items) raise demands; supplier_quotations(+items) quote; approval converts quotations into purchases with validated terms; scoped-reference changes (terms/templates) must propagate safely.

Risks — Term/reference change propagation into in-flight quotes unproven (B5).

Selected traces — src/app/api/suppliers/route.ts:17

Proposed boundary check — Reject supplier IDs from a different tenant even when supplier names match.



## SUP



Carry validated terms and requisition lines into a scoped supplier purchase.

**DONE-UNTESTED** · core or shared dependency · medium confidence. Supplier records, requisitions and quote flow

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm']

Remaining — Exercise approvals, payment terms and conversion after scoped-reference changes Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — BR. Coordinate — None recorded.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order. Check issues — None recorded. Gates — B5.

Reservations and holds — None recorded

Contract sources — No direct station. Review package evidence and scoped legacy contracts with PM.

Registry workPackages.SUP — 0 requirements, 0 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/suppliers/page.tsx`, `src/app/(dashboard)/suppliers/page.tsx`, `src/app/api/suppliers/route.ts`, `src/app/api/suppliers/[id]/route.ts`, `src/app/api/suppliers/options/route.ts`

Tables — payment_terms, payment_terms_template_items, payment_terms_templates, purchase_requisition_items, purchase_requisitions, supplier_balance_audit, supplier_quotation_items, supplier_quotations, suppliers. SQL history — 0080_purchase_requisitions, 0081_supplier_quotations.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit. src/components/modals/__tests__/ItemFormModal.suppliers.test.tsx, src/app/c/[slug]/supplier-quotations/__tests__/formatting.test.tsx, src/app/c/[slug]/supplier-quotations/compare/__tests__/compare.test.tsx

**Proposed verification** — Change vendor authority between draft and conversion. Check terms retention on approved documents and atomic rejection of a foreign vendor.

**Acceptance** — Exercise approvals, payment terms and conversion after scoped-reference changes. Exercise approvals, payment terms and conversion after scoped-reference changes

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).

## Unit index
Generated planning view. Use `python -B -X utf8 docs/management/execution/context.py ROLE ID` for exact original clauses, tests, blockers and full prerequisites. A queue is not a grant.

| ID | Package | Role | Phase | Rank | State | Prerequisites (first two) | Objective |
|---|---|---|---|---|---|---|---|
| SUP-ACCEPT | SUP | T2 | acceptance | P2 | BACKLOG | BR-ACCEPT | Exercise approvals, payment terms and conversion after scoped-reference changes |
