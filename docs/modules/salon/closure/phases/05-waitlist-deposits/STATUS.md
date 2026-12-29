# SAL-P05-HOLD · STATUS

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

42 non-native suites selected for deposits and adjacent paths. First pass 301/303 including two restaurant fixture failures shared with phase 12. After the fixture correction the affected file passed all nine cases in each timezone. The combined batch has not been rerun. On 666ec242 the isolated T032 matrix passed in 2.6 min for the three simulators, and CASE-01 through CASE-17 passed in the separate deposit run. The grouped run passed 3/3 in 5.8 min, including CASE-18 in both locales across four widths and the repeat T032. Independent native PG deposit and waitlist tests returned 27/27 plus 11/11 in two clusters. T033 still requires the operator matrix. A provider simulator cannot verify real payments.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

**Waitlist, deposits and no-show** · HELD at main 4a701e2c. No standalone product delta attributed to this phase. Its closure records are on the shared documentation branch with local edits. None of the three candidates has merged.

Primary source checkmarks 91/95 (95.8%). Historical I/P/U/B counts 91 / 4 / 0 / 0. I signal 91/95 (95.8%). [Measurement limits and delivery state](../../SALON-STATUS.md). Scoped OQ-12 and operator receipts. Actual provider acceptance stays separate under PM-B6.

**HELD** · Agent 2 / T2 · P1 · Heavy risk for implementation.

Deposit PG · 47 pass / 0 fail / 0 skipped. JOB #37c did not waive T033.

Open — Reconcile T033 against JOB #65d local OQ-12 simulation and the operator matrix. Keep actual provider acceptance separate under PM-B6.

Primary allocation 95 original rows and 35 existing units. Zero means shared controls or a cross-reference, never zero work. The new checkpoint does not add a registry unit.

Blocker — T033 local matrix and operator evidence. No closure SHA, PR approval or deployment attributed.
