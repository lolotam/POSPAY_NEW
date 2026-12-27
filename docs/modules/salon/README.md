# Salon statements and acceptance

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Reconcile staff statements with booking, deposit, attendance and payroll evidence across a salon day.

Salon and applicable staff settings

Integration boundary — Real devices, provider flows and manager acceptance

Upstream modules — appointments, commissions, payroll. Consumers — None recorded.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (documentation + selected source excerpt) — Salon day closes by reconciling staff statements (salon_statement_lines) against booking, deposit, attendance, commission (salon_commission_periods/entries) and payroll (payroll_runs, salon_payroll_allocations) evidence; manager approves statements; SALQA collects integrated evidence — 181 associations, withheld receipts must be recovered and device acceptance documented per case.

Risks — B7 salon closure: withheld receipts + device acceptance open across 201-path surface. Long-history statement + payroll reconciliation re-run pending.

Selected traces — src/app/api/salon-statements/route.ts:42

Proposed boundary check — Reconcile a tenant statement to the underlying paid and reversed services for one period.

[Unit index](TASKS.md)



## SALON



Reconcile staff statements with booking, deposit, attendance and payroll evidence across a salon day.

**DONE-UNTESTED** · core or shared dependency · medium confidence. Statement and staff approval surfaces

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm', 'historical evidence with exclusions']

Remaining — Re-run long-history statements, manager usability and payroll reconciliation Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — COMM. Coordinate — None recorded.

Decisions — 032:D3, 029:Q7, 029:Salon Interruption, G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order. Check issues — None recorded. Gates — B7.

Reservations and holds — None recorded

Contract sources — [003](../../../specs/003-salon-commission-statement/spec.md)

Registry workPackages.SALON — 59 requirements, 57 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/settings/salon-statements/page.tsx`, `src/app/c/[slug]/settings/salon-statements/[id]/page.tsx`, `src/app/api/salon-statements/route.ts`, `src/app/api/salon-statements/[id]/route.ts`, `src/app/api/salon-statements/staff/route.ts`, `src/app/api/salon-statements/payable/route.ts`

Tables — salon_commission_activations, salon_commission_entries, salon_commission_periods, salon_statement_lines. SQL history — 0160_salon_commission_statements.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, exact money and posting. src/app/api/salon-statements/__tests__/salon-only.test.ts, src/app/c/[slug]/settings/salon-statements/__tests__/page.test.tsx, src/app/c/[slug]/settings/salon-statements/__tests__/salon-4-6-export.test.tsx

**Proposed verification** — Compare long-range staff statements with booking and payout records, then re-open as a restricted employee. Record latency and visibility separately.

**Acceptance** — Re-run long-history statements, manager usability and payroll reconciliation. Re-run long-history statements, manager usability and payroll reconciliation

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).



## SALQA



Collect reproducible booking, shift, deposit, payroll and device acceptance records.

**DONE-UNTESTED** · core or shared dependency · medium confidence. Integrated salon evidence collection

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm', 'historical evidence with exclusions', 'external acceptance pending', 'historical issue, inspect the linked disposition']

Remaining — Recover withheld receipts, re-run final workflows and document device acceptance for all open cases Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — PAYROLL, DEP, SALON. Coordinate — None recorded.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order, Provider acceptance. Check issues — TEST-002. Gates — B7.

Reservations and holds — Obtain missing receipts and device evidence or explicit owner disposition., External records and real device or substitute acceptance

Contract sources — [033](../../../specs/033-salon-phase4-e2e-closure/spec.md)

Registry workPackages.SALQA — 36 requirements, 118 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/appointments/page.tsx`, `src/app/(landing)/salon/page.tsx`, `src/app/api/service-appointments/route.ts`, `src/app/api/salon-statements/route.ts`, `src/app/api/salon-statements/[id]/route.ts`, `src/lib/terminology-salon.ts`, `src/lib/commissions/salon-guard.ts`, `src/app/(landing)/en/salon/page.tsx`

Tables — payroll_runs, salon_commission_activations, salon_commission_entries, salon_commission_periods, salon_payroll_allocations, salon_statement_lines, service_deposit_events, service_deposit_refund_instructions, service_deposit_refunds, service_deposit_work, service_deposits. SQL history — 0051_hr_payroll_module, 0145_salon_business_type, 0149_salon_item_kind, 0152_salon_sale_item_performers, 0153_salon_commission_plans, 0158_salon_automatic_commission, 0160_salon_commission_statements, 0165_salon_staff_documents, 0170_salon_qr_attendance, 0174_salon_attendance_controls, 0176_salon_leave_overtime, 0186_salon_payroll.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, manual hardware, end-to-end and operator acceptance. e2e/tests/salon/deposits.spec.ts, src/i18n/__tests__/salon-copy.test.ts, e2e/tests/salon/phase4-closure.spec.ts

**Proposed verification** — Walk from booking through deposit and shift close into a staff statement and payroll. Match persisted identifiers and attach bilingual evidence on the same revision.

**Acceptance** — Recover withheld receipts, re-run final workflows and document device acceptance for all open cases. Recover withheld receipts, re-run final workflows and document device acceptance for all open cases

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).
