# SAL-P10-RACE · STATUS

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## Reconciliation · 2026-12-28

**Leave, shifts and overtime** · PARTIAL at main 4a701e2c. Booking and leave fixtures published together. The T068 correction and this reconciliation are local. No change to live booking or leave behavior established. None of the three candidates has merged.

Primary source checkmarks 79/84 (94.0%). Historical I/P/U/B counts 78 / 5 / 1 / 0. I signal 78/84 (92.9%). [Measurement limits and delivery state](../../SALON-STATUS.md). Shared T068 correction is local. Test harness repair is not final workflow acceptance.

**PARTIAL** · Agent 2 / D1 + independent T3 · P1 · Medium risk for implementation.

Initial PG · 78 pass / 7 fail / 0 skipped. After test harness correction · 85 pass / 0 fail / 0 skipped.

Open — Review the repaired PG preconditions, then verify leave and overtime in a signed-in journey. Component and decision checks passed in clock09leave10ui13.

Primary allocation 84 original rows and 54 existing units. Zero means shared controls or a cross-reference, never zero work. The new checkpoint does not add a registry unit.

Blocker — Current-head independent evidence outstanding. [PR #552 (SAL-P04-CLEAN / SAL-P10-RACE)](https://github.com/lolotam/POSPAY_NEW/pull/552) at 2ed3e8c3. R4 on 2ed3e8c3: Gemini APPROVE, GPT REQUEST_CHANGES (P2, stale T068 unit). Local correction pending independent verification. No merge or deployment.
