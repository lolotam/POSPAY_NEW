# SAL-P06-GIFT · REVIEW

## 2026-12-29 - Delivery checkpoint

Gift R7 on 9f3512be. Split R6 on 9c08c64d requested test changes despite 23/23 standalone and joint PostgreSQL results. No activation of cancellation before reconciliation and split integration. [Queue](../../SALON-STATUS.md) and [evidence](../../SALON-TESTING.md).

## 2026-12-28 - Gift R5 and lock-order evidence

[PR #564 (SAL-P12-BOOKS / 06.07)](https://github.com/lolotam/POSPAY_NEW/pull/564) at 1aefc42f enters R3 after correction of duplicate-source overage, credit selection and snapshot consistency. Pair with [PR #563 (06.07)](https://github.com/lolotam/POSPAY_NEW/pull/563) at 6f1acb37, then validate [PR #565 (SAL-P12-BOOKS / 06.07)](https://github.com/lolotam/POSPAY_NEW/pull/565) at 38ffde28. R1 for cancellation requested a translated work-order refusal and more independent boundary coverage. No finance integration until the joint check, reviews, CI and scoped G8.

[PR #553 (SAL-P06-GIFT)](https://github.com/lolotam/POSPAY_NEW/pull/553) at 59ea6a43 received two R5 change requests. Address mixed tender tax, partial returns, issuance identity, locked funding type, cost of goods and rounding. A sixth review is not authorized.

## 2026-12-28 - 06.07 R4 scoped approvals and dependency

The owner authorized one extra shared review. Sol and Neon approved the scoped diff of [PR #563 (06.07)](https://github.com/lolotam/POSPAY_NEW/pull/563) at 6f1acb3724bca2931e0e3933e162d0bc94166231 with integration held. Require the verified accounting change from [PR #564 (SAL-P12-BOOKS / 06.07)](https://github.com/lolotam/POSPAY_NEW/pull/564) first, repeat contention tests on the resulting joint head, and clear the independent raw SQL hold. TypeScript noEmit passed. The approved revision is unchanged.

Review notes for the lock guide: plain cash does not exclusively lock the part. A terminal collection with an approved attempt updates its marker after locking the invoice. Follow the actual statement for clearing the attempt rather than extrapolating a general no-parent-write rule. The PID probe matches both order lock strengths. Protected later collection, direct cash and refused dine-in void here use NO KEY UPDATE. Line references for the void in the guide have shifted. Track these wording notes on the next authorized revision.

## 2026-12-28 - 06.07 R3 changes requested

[PR #563 (06.07)](https://github.com/lolotam/POSPAY_NEW/pull/563) on 0bd64eeaf6dd55a0d56d3380af32f3834cdf5fbc. Sol flagged the original-sale FK from a split return during a concurrent successful protection and failure-path promise cleanup. Neon flagged tracking an identity lookup PID instead of the void order lock, plus potential adjacent return and delivery paths. Reproduce the former on native PostgreSQL, retain the raw SQL hold and keep both protections intact. Correct the probe and drain transactions on observation errors. No approval carried from R2.

## 2026-12-28 - 06.07 dual R2

Sol and Neon independently approved the scoped change at c6406ce4626f8ccb1c377dc86ca8442a2d0b6eba. Both P3s closed. TypeScript passed again. These approvals do not cover further changes. The direct cash risk from R1 is now reproduced on another opening. Void remains a hypothesis.

## 2026-12-28 - 06.07 R1 disposition

Sol and Neon approved the narrow ce1cbb70 application correction, with two Neon P3 test findings. c6406ce4 bounds polling and resets probes in finally. Dual R2 requested on `c6406ce4626f8ccb1c377dc86ca8442a2d0b6eba`. CI on the first head reported 22 passed and one skipped. It cannot clear the revised head. Keep raw SQL, accounting and potential adjacent contention separate. A peer merge-tree check of ce1cbb70 with 59ea6a43 yielded 52264f5c07f24748dde794fcdf5ef641a95c3ad1 without a textual conflict. No integrated runtime proof.

## 2026-12-28 - 06.07 review boundary

[PR #563 (06.07)](https://github.com/lolotam/POSPAY_NEW/pull/563) at ce1cbb709a3d345e7221dee0e6b77c455f956a6e. DeepSeek wrote application code and GLM wrote the independent regression. Sol and Neon R1 requested on the same revision. The earlier design challenge is not a code approval. No new gift-card review round.

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 - 06.07 parent lock challenge

Heavy design challenge, GPT-6.3 Astra and Gemini 4 Neon. The proposed order-only fix missed the deferred split_sale_part foreign key. Accepted objection: an order-only SQL adapter still deadlocked at COMMIT, now waiting on restaurant_bill_parts. Rejected a shared lockInvoiceExposure change because some callers already hold sale locks. Candidate direction: scope compatible parent locks to later collection, preserve tenant/branch checks, parent-before-sale order, writer exclusion and sales FOR UPDATE. Do not alter defaults, void or issue paths. This is preimplementation analysis only. Earlier raw SQL failures remain independently binding, contrary to the suggestion that a status-only UPDATE would always take a weaker lock.

## 2026-12-28 - 06.07 lock cycle

06.07 is a separate shared receivables defect. The Heavy challenge must resolve reader compatibility, order-row updates, parent discovery and multi-invoice ordering before a single financial writer edits application code. Independent test author GLM. Require a failing control before implementation, independent rerun, two outside-family approvals on the candidate and full applicable CI. No transfer of prior approvals or reopening of the gift review.

## 2026-12-28 · Isolated candidate

The two historical dispositions on the gift work do not approve 59ea6a43. Reconcile the financial blockers before another authorized round.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

Published reviewer approvals — 1/2 (50%). Seek specific R5 authorization and repeat independent reviews on the stable correction. [Candidate ledger](../../SALON-STATUS.md). Scope and original verdicts follow.

[PR #553 (SAL-P06-GIFT)](https://github.com/lolotam/POSPAY_NEW/pull/553) at 56d90481. R4 on 56d90481 ended split. Gemini approved. GPT requested changes. Confirmed P1 on reclassified bank account. Local repair pending new review authority. No merge or deployment. Apply [binding policy](../../../../../delivery-pipeline.md) to the actual diff. For Heavy implementation collect two independent families outside the implementer. Review tenant and branch authorization on every read and write, lock ordering, reversibility and test sensitivity where applicable.

Challenge — Replay, insufficient advance configuration, foreign customer, ordinary change, disabled auto-post and void. Test mixed sale separately.

Inspect `src/app/api/sales/route.ts` against `033:T070`, `033:FR-012`, `033:FR-013`. Record reviewer, exact revision, finding priority, file and line, impact, repair and retest. Hold P0/P1 or missing mandatory proof. Preserve historical decisions and handle lesser findings under policy.

R4 on 56d90481fa9d7ce4af6fa1b1a1caf821b474e681 against 4a701e2c2acf4fe57953a9cdb2b7e7fad9e70672. Gemini 4 Neon High approved, GPT-6.2 Sol High requested changes. PM confirmed the bank regression and two inherited findings [in the ledger](../../SALON-TESTING.md#r4-bank-reclassification). Neither review covers the local correction. No fifth review or release authorized.
