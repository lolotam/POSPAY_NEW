# SAL-P11-PAY · ACCEPTANCE

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

**Not accepted**. Inputs — 08, 10, HR, GL.

- [ ] Preview a scoped period, confirm absences, deduct an advance and include approved commission once. Submit, cancel and rerun, verify slip and ledger.
- [ ] Reject stale source, duplicate slip, cross-tenant access, revoked approval and competing leave, advance or commission.
- [ ] Resolve F5 rollback on advance cancellation (payroll-corrections.md L192–201). Verify Phase A on staging before Phase B merge. Reconcile T041/T069 including slips and races.
- [ ] Attach exact-head test counts, failures and dispositions, negative proof, review and CI. Obtain PM disposition and required operator approval. No implicit deferral.

T069 and T041 review disposition. See [final gate register](../../SALON-ACCEPTANCE.md).
