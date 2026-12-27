# Monthly payroll

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Translate approved attendance, leave and commissions into a controlled monthly slip and posting.

Salon and applicable staff settings

Integration boundary — Statement reservation, PDF generation and GL

Upstream modules — commissions, leave. Consumers — salon.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (reviewed-source) — Approved attendance, leave and commissions feed payroll_runs draft; finalizeSalonSlip (src/lib/payroll/draft.ts:491) locks inputs into salary_slips(+components) from salary_structures; renderPayslipPdf produces slips (pdf.ts:1043); advances recover via reverseSalonAdvanceRecoveries (recovery.ts:276); duplicate payout guard + GL posting must survive interleaved approvals.

Risks — Duplicate payout + interleaving reconciliation unproven (B7); GL tie depends on B6.

Selected traces — src/lib/payroll/draft.ts:491 finalizeSalonSlip, src/lib/payroll/pdf.ts:1043 renderPayslipPdf, src/lib/payroll/recovery.ts:276 reverseSalonAdvanceRecoveries

[Unit index](TASKS.md)



## PAYROLL



Translate approved attendance, leave and commissions into a controlled monthly slip and posting.

**DONE-UNTESTED** · core or shared dependency · medium confidence. Draft, finalize, slip and reversal services

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm', 'historical evidence with exclusions']

Remaining — Reconcile approved inputs, interleavings, duplicate payout and GL Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — LEAVE, COMM. Coordinate — Finance.

Decisions — 032:D1, 032:D2, 032:D3, 032:D4, 032:D5, G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order, Review receipt, Payroll cleanup. Check issues — None recorded. Gates — B7.

Reservations and holds — None recorded

Contract sources — [032](../../../specs/032-salon-payroll/spec.md)

Registry workPackages.PAYROLL — 19 requirements, 41 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/hr/payroll-runs/page.tsx`, `src/app/(dashboard)/hr/payroll-runs/page.tsx`, `src/app/api/payroll-runs/[id]/process/route.ts`, `src/app/api/payroll-runs/route.ts`, `src/app/api/payroll-runs/[id]/route.ts`, `src/lib/payroll/pdf.ts`, `src/lib/payroll/draft.ts`, `src/lib/payroll/period.ts`, `src/lib/payroll/payslip.ts`

Tables — advance_recovery_records, payroll_runs, salary_components, salary_slip_components, salary_slips, salary_structure_components, salary_structures, salon_payroll_allocations. SQL history — 0186_salon_payroll, 0051_hr_payroll_module.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, exact money and posting. src/lib/payroll/__tests__/monthly.test.ts, src/lib/payroll/__tests__/process.pg.test.ts, src/lib/payroll/__tests__/period.pglite.test.ts

**Proposed verification** — Freeze approved inputs, retry transfer and reverse one settlement path. Reconcile journal, employee net and exclusion of unapproved changes.

**Acceptance** — Reconcile approved inputs, interleavings, duplicate payout and GL. Reconcile approved inputs, interleavings, duplicate payout and GL

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).
