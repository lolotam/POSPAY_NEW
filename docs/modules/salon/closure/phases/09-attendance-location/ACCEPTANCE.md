# SAL-P09-CLOCK · ACCEPTANCE

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

Local results cannot close T100. No new sign-off.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

**OPEN · 0/4 recorded checks (0%).** Real clock evidence deferred. Source notes alone cannot prove physical timing. Test denial, QR reuse, location edge, server time and correction read-back in browser. Keep phone clocks in P15. Record the tested revision, results, independent verdict and required sign-offs in the [decision register](../../SALON-ACCEPTANCE.md) before changing status.

**Not accepted**. Inputs — 03, branch time zone and OQ-10.

- [ ] Clock in and out with fresh QR and accurate coordinates at boundary. Compare server time, branch and rest-day rules.
- [ ] Reject reused identity, stale code, wrong branch and location refusal. Two eligible employees may share a rotating code.
- [ ] clock09leave10ui13 covers manager corrections, policy and recovery on 56d90481. Check browser denial and audit read-back. Physical timing remains P15.
- [ ] Attach exact-head test counts, failures and dispositions, negative proof, review and CI. Obtain PM disposition and required operator approval. No implicit deferral.

No additional waiver recorded. See [final gate register](../../SALON-ACCEPTANCE.md).

Local proof on 56d90481 — [test groups](TESTING.md) clock09leave10ui13. Review remaining signed-in, financial or device checks above before acceptance.
