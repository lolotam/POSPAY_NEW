# SAL-P04-CLEAN · ACCEPTANCE

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

The restored eight repeat booking coverage. Require the UI and conflict matrix on the agreed revision. No new sign-off.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

**OPEN · 0/4 recorded checks (0%).** T068 evidence correction on shared PR remains local. Browser and independent disposition open. Walk buffer edits on existing bookings, no POS link before arrival, shift publication, commission after sale and custom manager rights. Repeat move and cancel in both locales. Record the tested revision, results, independent verdict and required sign-offs in the [decision register](../../SALON-ACCEPTANCE.md) before changing status.

**Not accepted**. Inputs — 02, 03, attendance calendar.

- [ ] Race overlapping reservations and a work-order writer. Verify exactly one blocking interval survives, adjacent slots, rollback and idempotent retry.
- [ ] Leave or roster change between preview and commit must not corrupt the calendar. Inspect tenant cleanup separately.
- [ ] UOM teardown repaired and PG booking reruns complete. Review the evidence and perform the preview, move, cancel and checkout browser journey.
- [ ] Attach exact-head test counts, failures and dispositions, negative proof, review and CI. Obtain PM disposition and required operator approval. No implicit deferral.

No additional waiver recorded. See [final gate register](../../SALON-ACCEPTANCE.md).

Delivery checkpoint — [PR #552 (SAL-P04-CLEAN / SAL-P10-RACE)](https://github.com/lolotam/POSPAY_NEW/pull/552) at 2ed3e8c3. R4 on 2ed3e8c3: Gemini APPROVE, GPT REQUEST_CHANGES (P2, stale T068 unit). Local correction pending independent verification. No merge or deployment. Phase acceptance remains open.
