# SAL-P06-GIFT · REVIEW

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
