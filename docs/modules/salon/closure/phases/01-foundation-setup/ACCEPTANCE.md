# SAL-P01-ACCESS · ACCEPTANCE

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

Onboarding, branch persistence and entitlement decisions still need a signed journey. No new sign-off.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

**OPEN · 0/4 recorded checks (0%).** Authenticated browser roles and setup fixtures. No confirmed product fix. Exercise owner, receptionist, cashier, disabled branch and direct URL denial in disposable tenants. Record the tested revision, results, independent verdict and required sign-offs in the [decision register](../../SALON-ACCEPTANCE.md) before changing status.

**Not accepted**. Inputs — 00, account and tenant fixtures.

- [ ] Sign in via account, create a disposable salon, complete setup twice and compare defaults, roles and sidebar with a restricted second branch.
- [ ] Inactive subscription, disabled branch, copied deep link or foreign slug must not grant access.
- [ ] Capture fresh owner, cashier, receptionist and branch-limited journeys through dashboard and setup. Confirm entitlement and direct URL denial separately.
- [ ] Attach exact-head test counts, failures and dispositions, negative proof, review and CI. Obtain PM disposition and required operator approval. No implicit deferral.

No additional waiver recorded. See [final gate register](../../SALON-ACCEPTANCE.md).

Local proof on 56d90481 — [test groups](TESTING.md) setup02, setupServiceAccess. Review remaining signed-in, financial or device checks above before acceptance.
