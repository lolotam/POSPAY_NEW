# SAL-P11-PAY · ACCEPTANCE

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

Phase A on approved staging is mandatory before integration. T041 evidence remains separate. No new sign-off.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

**OPEN · 0/4 recorded checks (0%).** Staging unavailable. F5 approval covers the patch only. T069 remains separate. Compare HR, employee and PDF in AR and EN, with and without structure. Repeat rollback, swapped reversal legs, event timing and 52 interleavings on integration. Record the tested revision, results, independent verdict and required sign-offs in the [decision register](../../SALON-ACCEPTANCE.md) before changing status.

**Not accepted**. Inputs — 08, 10, HR, GL.

- [ ] Preview a scoped period, confirm absences, deduct an advance and include approved commission once. Submit, cancel and rerun, verify slip and ledger.
- [ ] Reject stale source, duplicate slip, cross-tenant access, revoked approval and competing leave, advance or commission.
- [ ] Verify Phase A slip parity on staging before integrating F5. Reconcile T041/T069 including original process evidence.
- [ ] Attach exact-head test counts, failures and dispositions, negative proof, review and CI. Obtain PM disposition and required operator approval. No implicit deferral.

T069/T041 process evidence and Phase A staging parity (environment unavailable). See [final gate register](../../SALON-ACCEPTANCE.md).

Delivery checkpoint — [PR #555 (033 T069 F5)](https://github.com/lolotam/POSPAY_NEW/pull/555) at d23c3d33. GPT and Gemini approved F5 at R2. Phase A staging unavailable per owner on 2026-12-28. Verification on staging is required before Phase B integration. No merge or deployment. Phase acceptance remains open.

2026-12-28 owner disposition — staging unavailable. Before merging [PR #555 (033 T069 F5)](https://github.com/lolotam/POSPAY_NEW/pull/555), attach the Phase A staging revision and sanitized HR, employee and PDF comparisons in Arabic and English, including the worked example and no-structure fallback. Follow [§7](../../../../../../specs/033-salon-phase4-e2e-closure/payroll-corrections.md). Local checks can proceed but cannot clear the hold.
