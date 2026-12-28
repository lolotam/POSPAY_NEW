# SAL-P12-BOOKS · ACCEPTANCE

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

**Not accepted**. Inputs — 05, 06, 08, 11, GL.

- [ ] Tie cash, card, deposit, wallet, commission, payroll and returns to reports. Check debit equals credit by voucher, currency and branch.
- [ ] Closed year, missing account, competing cancel or unbalanced voucher must roll back the entire transaction.
- [ ] Re-run GL interleavings, cross-year closing and independent money reconciliation on the same SHA as the sales fix.
- [ ] Attach exact-head test counts, failures and dispositions, negative proof, review and CI. Obtain PM disposition and required operator approval. No implicit deferral.

No additional waiver recorded.. See [final gate register](../../SALON-ACCEPTANCE.md).
