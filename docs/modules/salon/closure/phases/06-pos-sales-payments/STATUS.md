# SAL-P06-GIFT · STATUS

## 2026-12-29 - Main 3d4c1239

[PR #576 (SAL-P06-GIFT / 06.01)](https://github.com/lolotam/POSPAY_NEW/pull/576) addresses missing creator display on both sales lists. No change to money or collection eligibility. The 06.07 settlement sequence remains separate. See [delivery evidence](../../WORK-LOG.md).

## 2026-12-29 - Main 6b789bd3

Recipe stock checks passed on 49e5c059. Gift returns remain blocked after R8. See the [current delivery status](../../SALON-STATUS.md).

## 2026-12-29 - Delivery checkpoint

Gift R7 on 9f3512be. Split R6 on 9c08c64d requested test changes despite 23/23 standalone and joint PostgreSQL results. No activation of cancellation before reconciliation and split integration. [Queue](../../SALON-STATUS.md) and [evidence](../../SALON-TESTING.md).

## 2026-12-29 - PG 18.7 40P01 resolved and joint financial check green

- [PR #563 (06.07)](https://github.com/lolotam/POSPAY_NEW/pull/563) at `ab3cd164` resolved the PG 18.7 `40P01` deadlock without modifying applied migration `0192`: standalone real PostgreSQL 18.7 passed **21/21 (exit 0, zero `40P01`)**, CI **22/22 passed**. Frozen awaiting owner R5 authorization.
- Joint overlay (`#564 5ac68119 + #563 ab3cd164 + #565 38d5bd13` on `340ab11a`) passed **75/75** PGlite+UI checks and **21/21** real PostgreSQL 18.7 (`exit 0`, zero `40P01`). Keep integration order `#564 -> #563 -> #565`.
- [PR #553 (SAL-P06-GIFT)](https://github.com/lolotam/POSPAY_NEW/pull/553) at `64df9d69` addressed all R5 findings (405/405 + 101/101 GL + 51/51 `b9-drawer-sale-finalisation` + `tsc --noEmit` 0). Frozen awaiting owner R6 authorization. No merge or deployment without scoped G8.

## 2026-12-28 - Financial corrections after main 340ab11a

[PR #564 (SAL-P12-BOOKS / 06.07)](https://github.com/lolotam/POSPAY_NEW/pull/564) at 1aefc42f enters R3 after correction of duplicate-source overage, credit selection and snapshot consistency. Pair with [PR #563 (06.07)](https://github.com/lolotam/POSPAY_NEW/pull/563) at 6f1acb37, then validate [PR #565 (SAL-P12-BOOKS / 06.07)](https://github.com/lolotam/POSPAY_NEW/pull/565) at 38ffde28. R1 for cancellation requested a translated work-order refusal and more independent boundary coverage. No finance integration until the joint check, reviews, CI and scoped G8.

[PR #553 (SAL-P06-GIFT)](https://github.com/lolotam/POSPAY_NEW/pull/553) at 59ea6a43 received two R5 change requests. Address mixed tender tax, partial returns, issuance identity, locked funding type, cost of goods and rounding. A sixth review is not authorized.

## 2026-12-28 - 06.07 dependency before integration

Keep [PR #563 (06.07)](https://github.com/lolotam/POSPAY_NEW/pull/563) (6f1acb3724bca2931e0e3933e162d0bc94166231) held behind [PR #564 (SAL-P12-BOOKS / 06.07)](https://github.com/lolotam/POSPAY_NEW/pull/564) or its verified successor and a joint retest. R4 authorized once for the lock candidate. Prior R2 approvals do not transfer. Even the combined application must clear the independent raw SQL 40P01 gate. See [latest tests](TESTING.md).

## 2026-12-28 - 06.07 financial hold

[PR #563 (06.07)](https://github.com/lolotam/POSPAY_NEW/pull/563) c6406ce4 retains the narrower protection change and fixes two review notes in its regression. Raw SQL concurrency and pre-existing accounting conflicts remain unresolved. See [results](TESTING.md) and [holds](ACCEPTANCE.md).

## 2026-12-28 - 06.07 partial correction

[PR #563 (06.07)](https://github.com/lolotam/POSPAY_NEW/pull/563) at ce1cbb70 addresses the real reconciliation vs later protection race. Both new cases pass. The independent direct SQL failure still blocks integration. [PG comparison](TESTING.md). No change to gift, provider or operator acceptance.

## 2026-12-28 - 06.07 application reproduction

06.07 remains P1. The two-receipt application writer reached a deadlock. Require a separately reviewed correction, stale collection refusal without deadlock, exact replay and ledger checks and the original split regression. See [TESTING](TESTING.md).


[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

The split gateway interleaving deadlocked on main and on the gift branch. The direct SQL case does not establish a Salon checkout deadlock. Native probes show deferred RI waiting for KEY SHARE after two writes to the same sale. A single update completed under both lock holders. The actual payment helper returned duplicate on the already-paid fixture. Successful real helper probe p21 used 0.250 cash + 2.250 gateway on 2.500. Exactly one application, Dr Bank and Cr Accounts Receivable each 2.250, replay already_final. No real provider. PG-C/book returned 2/2 for void and commission order. Keep the affected financial gate open pending a scoped remedy or disposition.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

**Sales, gifts and void** · PARTIAL at main 4a701e2c. Gift excess, free-line VAT and UTC corrections published. Locked bank guard and issuance discount changes local only. Split-payment work remains open. None of the three candidates has merged.

Primary source checkmarks 10/10 (100.0%). Historical I/P/U/B counts 10 / 0 / 0 / 0. I signal 10/10 (100.0%). [Measurement limits and delivery state](../../SALON-STATUS.md). P1 split-payment failure, unpublished changes and a new review decision. Do not deploy.

**PARTIAL** · Agent 2 / D1 + independent T3 · P1 · Heavy risk for implementation.

On 56d90481 UTC 40/40, adjacent 181/181 and PG checkout 6/6 passed. Later two-connection PG 18.7 retained bank regression failed on that revision. Local locked-row correction passed this pair. Local issuance discount checks passed in 33 selected suites. [Test ledger](../../SALON-TESTING.md#issuance-discount-exclusion). The independent split-payment PostgreSQL control remains red on the original and local versions.

Open — Require unchanged bank mapping and valid type under lock, no voucher or wallet side effects on refusal, reject discounts on issuance and allocate invoice discounts only over ordinary lines. Recheck void and replay. Outside 033 US3 and US5.

Primary allocation 10 original rows and 3 existing units. Zero means shared controls or a cross-reference, never zero work. The new checkpoint does not add a registry unit.

Blocker — P1 repair and owner-defined gift exclusions require verified delivery. [PR #553 (SAL-P06-GIFT)](https://github.com/lolotam/POSPAY_NEW/pull/553) at 56d90481. R4 on 56d90481 ended split. Gemini approved. GPT requested changes. Confirmed P1 on reclassified bank account. Local repair pending new review authority. No merge or deployment.
