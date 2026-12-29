# SAL-P10-RACE · ACCEPTANCE

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

Require authenticated persistence and negative cases beyond the PG race. No new sign-off.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

**OPEN · 0/4 recorded checks (0%).** Shared T068 correction is local. Test harness repair is not final workflow acceptance. Repeat concurrent approval and debit, cancellations, cross-month rest days and revoked-manager cases via an authenticated journey. Record the tested revision, results, independent verdict and required sign-offs in the [decision register](../../SALON-ACCEPTANCE.md) before changing status.

**Not accepted**. Inputs — 09, payroll periods and manager grants.

- [ ] Submit across month boundary, skip rest date, race approval and overtime against payroll in both orders. Verify balance and period lock.
- [ ] Revoked approver, concurrent debit, protected period or cancelled payroll must preserve expected status and ledger.
- [ ] Review the repaired PG preconditions, then verify leave and overtime in a signed-in journey. Component and decision checks passed in clock09leave10ui13.
- [ ] Attach exact-head test counts, failures and dispositions, negative proof, review and CI. Obtain PM disposition and required operator approval. No implicit deferral.

No additional waiver recorded. See [final gate register](../../SALON-ACCEPTANCE.md).

Delivery checkpoint — [PR #552 (SAL-P04-CLEAN / SAL-P10-RACE)](https://github.com/lolotam/POSPAY_NEW/pull/552) at 2ed3e8c3. R4 on 2ed3e8c3: Gemini APPROVE, GPT REQUEST_CHANGES (P2, stale T068 unit). Local correction pending independent verification. No merge or deployment. Phase acceptance remains open.
