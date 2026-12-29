# SAL-P11-PAY · README

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

Payroll runs, advances, slips and commission consumption

Packages PAYROLL. Start at `src/app/c/[slug]/hr/payroll-runs/page.tsx`. Contract anchors `032:T041`, `033:T068`, `033:T069`. Follow package paths and cross-module effects in [discovery](../../SALON-DISCOVERY.md). Use the original acceptance text where an excerpt is abbreviated.

Inputs — 08, 10, HR, GL.

Preview a scoped period, confirm absences, deduct an advance and include approved commission once. Submit, cancel and rerun, verify slip and ledger.

Reject stale source, duplicate slip, cross-tenant access, revoked approval and competing leave, advance or commission.
