# SAL-P12-BOOKS · STATUS

## 2026-12-29 - Main 3d4c1239

Purchase no-op validation passed 53/53 on 0c1b4b77. The ordered projection 9bc07be5 differs from the earlier tested financial tree only in staff navigation and tests. New review of the reconciliation head is required. See [delivery evidence](../../WORK-LOG.md).

## 2026-12-29 - Main 6b789bd3

Purchase replay follow-up published at 6bbe384f. Independent checks and CI passed. R7 does not cover the new head. Financial integration is on hold. See the [current delivery status](../../SALON-STATUS.md).

## 2026-12-29 - Delivery checkpoint

Reconciliation aa258691 has R5 findings around journal eligibility and partial replay. Cancellation 38d5bd13 keeps R3 approvals subject to dependency and exact-base checks. [Queue](../../SALON-STATUS.md) and [evidence](../../SALON-TESTING.md).

## 2026-12-28 - Financial corrections after main 340ab11a

[PR #564 (SAL-P12-BOOKS / 06.07)](https://github.com/lolotam/POSPAY_NEW/pull/564) at 1aefc42f enters R3 after correction of duplicate-source overage, credit selection and snapshot consistency. Pair with [PR #563 (06.07)](https://github.com/lolotam/POSPAY_NEW/pull/563) at 6f1acb37, then validate [PR #565 (SAL-P12-BOOKS / 06.07)](https://github.com/lolotam/POSPAY_NEW/pull/565) at 38ffde28. R1 for cancellation requested a translated work-order refusal and more independent boundary coverage. No finance integration until the joint check, reviews, CI and scoped G8.

[PR #553 (SAL-P06-GIFT)](https://github.com/lolotam/POSPAY_NEW/pull/553) at 59ea6a43 received two R5 change requests. Address mixed tender tax, partial returns, issuance identity, locked funding type, cost of goods and rounding. A sixth review is not authorized.

## 2026-12-28 - Live balance enforcement under review

[PR #564 (SAL-P12-BOOKS / 06.07)](https://github.com/lolotam/POSPAY_NEW/pull/564) holds the rollback and replay change. Verify fresh allocation suggestions after a return, terminal protection and the cross-source same-invoice case before integration. [Test evidence](TESTING.md). No deployment or sign-off.

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

Two restaurant controls reproduced 409 at Asia/Kuwait. Raw PGlite parsed an unzoned version differently from the UTC adapter. The fixture now returns an explicitly zoned instant. See also the phase 11 combined payroll and ledger results. PG-C/s46 covers the GL interleaving and statement payment path. Fixture repair alone does not close the financial ledger.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

**Journal, close and reports** · PARTIAL at main 4a701e2c. No standalone product delta attributed to this phase. Its closure records are on the shared documentation branch with local edits. None of the three candidates has merged.

Primary source checkmarks shared. Historical I/P/U/B counts shared. I signal shared. [Measurement limits and delivery state](../../SALON-STATUS.md). Depends on the financial and payroll candidates. No combined receipt.

**PARTIAL** · Agent 2 / T2 · P1 · Heavy risk for implementation.

On 56d90481 gl12gift56 passed 15 native PG checks and staff03gl12 passed 17 report and GL checks. Migrated SALON46 is prior evidence.

Open — Reconcile drawer, branch and vouchers on the integrated candidate. Confirm statement, advance and void effects exactly once.

Primary allocation 0 original rows and 0 existing units. Zero means shared controls or a cross-reference, never zero work. The new checkpoint does not add a registry unit.

Blocker — Current-head independent evidence outstanding. No closure SHA, PR approval or deployment attributed.
