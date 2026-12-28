# SAL-P06-GIFT · STATUS

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## Reconciliation · 2026-12-28

**Sales, gifts and void** · PARTIAL at main 4a701e2c. Gift excess, free-line VAT and UTC corrections published. Locked bank guard and issuance discount changes local only. Split-payment work remains open. None of the three candidates has merged.

Primary source checkmarks 10/10 (100.0%). Historical I/P/U/B counts 10 / 0 / 0 / 0. I signal 10/10 (100.0%). [Measurement limits and delivery state](../../SALON-STATUS.md). P1 split-payment failure, unpublished changes and a new review decision. Do not deploy.

**PARTIAL** · Agent 2 / D1 + independent T3 · P1 · Heavy risk for implementation.

On 56d90481 UTC 40/40, adjacent 181/181 and PG checkout 6/6 passed. Later two-connection PG 18.7 retained bank regression failed on that revision. Local locked-row correction passed this pair. Local issuance discount checks passed in 33 selected suites. [Test ledger](../../SALON-TESTING.md#issuance-discount-exclusion). The independent split-payment PostgreSQL control remains red on the original and local versions.

Open — Require unchanged bank mapping and valid type under lock, no voucher or wallet side effects on refusal, reject discounts on issuance and allocate invoice discounts only over ordinary lines. Recheck void and replay. Outside 033 US3 and US5.

Primary allocation 10 original rows and 3 existing units. Zero means shared controls or a cross-reference, never zero work. The new checkpoint does not add a registry unit.

Blocker — P1 repair and owner-defined gift exclusions require verified delivery. [PR #553 (SAL-P06-GIFT)](https://github.com/lolotam/POSPAY_NEW/pull/553) at 56d90481. R4 on 56d90481 ended split. Gemini approved. GPT requested changes. Confirmed P1 on reclassified bank account. Local repair pending new review authority. No merge or deployment.
