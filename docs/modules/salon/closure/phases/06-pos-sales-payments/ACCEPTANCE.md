# SAL-P06-GIFT · ACCEPTANCE

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

**Not accepted**. Inputs — 01, 02, PAY, GL, customer credit, inventory.

- [ ] Keep gift face 10.999 KWD separate from credited cash excess 0.236. Sum 11.235, no duplicate revenue, balance wallet and advances exactly once.
- [ ] Replay, insufficient advance configuration, foreign customer, ordinary change, disabled auto-post and void. Test mixed sale separately.
- [ ] Review separate gift-only candidate af00b109, address tax-inclusive, tender mapping and funding tests, then retest. Outside 033 US3 and US5.
- [ ] Attach exact-head test counts, failures and dispositions, negative proof, review and CI. Obtain PM disposition and required operator approval. No implicit deferral.

No additional waiver recorded.. See [final gate register](../../SALON-ACCEPTANCE.md).
