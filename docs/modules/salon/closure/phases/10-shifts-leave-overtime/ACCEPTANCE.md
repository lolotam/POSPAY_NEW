# SAL-P10-RACE · ACCEPTANCE

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

**Not accepted**. Inputs — 09, payroll periods and manager grants.

- [ ] Submit across month boundary, skip rest date, race approval and overtime against payroll in both orders. Verify balance and period lock.
- [ ] Revoked approver, concurrent debit, protected period or cancelled payroll must preserve expected status and ledger.
- [ ] Payroll fixtures repaired and barriers rerun. Review the status assertions and verify touch targets, notices and date direction in both locales.
- [ ] Attach exact-head test counts, failures and dispositions, negative proof, review and CI. Obtain PM disposition and required operator approval. No implicit deferral.

No additional waiver recorded.. See [final gate register](../../SALON-ACCEPTANCE.md).
