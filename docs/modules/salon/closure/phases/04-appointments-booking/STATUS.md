# SAL-P04-CLEAN · STATUS

## 2026-12-29 - Main 6b789bd3

Booking fixture correction integrated. See the [current delivery status](../../SALON-STATUS.md).

## 2026-12-29 - Delivery checkpoint

29 booking cleanup failures on the financial baseline. With fixture corrections 27/29, both original hook timeouts passed on a focused rerun without changing the limit. [Queue](../../SALON-STATUS.md) and [evidence](../../SALON-TESTING.md).

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

Calendar 28, work-order 1 and booking 8 passed. First invalid DB target due to mixed-case scratch name was corrected before rerun. Negative control 1 and restored 8 counted separately. Booking concurrency included 100 competing pairs on PostgreSQL. T105 reached the preview form offline without sending the POST. After the isolated Chromium context reconnected over loopback it passed in 42.7 s, including 503 recovery. The restored eight repeat booking coverage. Require the UI and conflict matrix on the agreed revision.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

**Booking, calendar and conversion** · PARTIAL at main 4a701e2c. Booking and leave fixtures published together. The T068 correction and this reconciliation are local. No change to live booking or leave behavior established. None of the three candidates has merged.

Primary source checkmarks 40/50 (80.0%). Historical I/P/U/B counts 40 / 8 / 2 / 0. I signal 40/50 (80.0%). [Measurement limits and delivery state](../../SALON-STATUS.md). T068 evidence correction on shared PR remains local. Browser and independent disposition open.

**PARTIAL** · Agent 2 / D1 + independent T3 · P1 · Medium risk for implementation.

Initial 29 fixture failures. Repaired · 37 pass / 0 fail / 0 skipped. Negative exclusion control · 1 pass / 0 fail / 0 skipped. Restored · 8 pass / 0 fail / 0 skipped.

Open — UOM teardown repaired and PG booking reruns complete. Review the evidence and perform the preview, move, cancel and checkout browser journey.

Primary allocation 50 original rows and 31 existing units. Zero means shared controls or a cross-reference, never zero work. The new checkpoint does not add a registry unit.

Blocker — Current-head independent evidence outstanding. [PR #552 (SAL-P04-CLEAN / SAL-P10-RACE)](https://github.com/lolotam/POSPAY_NEW/pull/552) at 2ed3e8c3. R4 on 2ed3e8c3: Gemini APPROVE, GPT REQUEST_CHANGES (P2, stale T068 unit). Local correction pending independent verification. No merge or deployment.
