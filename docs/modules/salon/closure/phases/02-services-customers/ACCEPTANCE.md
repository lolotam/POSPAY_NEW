# SAL-P02-CAT · ACCEPTANCE

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

Require a persisted visit against the selected branch and customer. No new sign-off.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

**OPEN · 0/4 recorded checks (0%).** Signed-in test data. No verified new defect. Test inactive service, unavailable staff, foreign customer and cross-branch access in list, edit and checkout. Record the tested revision, results, independent verdict and required sign-offs in the [decision register](../../SALON-ACCEPTANCE.md) before changing status.

**Not accepted**. Inputs — 01, catalog, price and customer grants.

- [ ] Create a timed service and customer in A. Check buffer, assigned staff, exact displayed price and repeated search before booking.
- [ ] Inactive service, unavailable staff and B-only customer must not enter A. Reopen stale price before save.
- [ ] Prove service vs stock item handling and customer privacy with fresh list, editor and POS journeys.
- [ ] Attach exact-head test counts, failures and dispositions, negative proof, review and CI. Obtain PM disposition and required operator approval. No implicit deferral.

No additional waiver recorded. See [final gate register](../../SALON-ACCEPTANCE.md).

Local proof on 56d90481 — [test groups](TESTING.md) setup02, setupServiceAccess. Review remaining signed-in, financial or device checks above before acceptance.
