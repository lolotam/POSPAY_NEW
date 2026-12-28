# SAL-P04-CLEAN · ACCEPTANCE

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

**Not accepted**. Inputs — 02, 03, attendance calendar.

- [ ] Race overlapping reservations and a work-order writer. Verify exactly one blocking interval survives, adjacent slots, rollback and idempotent retry.
- [ ] Leave or roster change between preview and commit must not corrupt the calendar. Inspect tenant cleanup separately.
- [ ] Repair stale UOM teardown, repeat W1, W2, D1–D3 and H5, then run preview, move, cancel and checkout journey.
- [ ] Attach exact-head test counts, failures and dispositions, negative proof, review and CI. Obtain PM disposition and required operator approval. No implicit deferral.

No additional waiver recorded.. See [final gate register](../../SALON-ACCEPTANCE.md).
