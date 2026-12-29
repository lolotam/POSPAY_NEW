# SAL-P12-BOOKS · REVIEW

## 2026-12-29 - Delivery checkpoint

Reconciliation aa258691 has R5 findings around journal eligibility and partial replay. Cancellation 38d5bd13 keeps R3 approvals subject to dependency and exact-base checks. [Queue](../../SALON-STATUS.md) and [evidence](../../SALON-TESTING.md).

## 2026-12-29 - PR #565 R3 dual approval and frozen candidates

- **[PR #565 (SAL-P12-BOOKS / 06.07)](https://github.com/lolotam/POSPAY_NEW/pull/565) at `38d5bd13`:** **R3/3 DUAL APPROVED** (Sol APPROVED + Neon APPROVED, 0 P0/P1/P2 findings), CI **22/22 passed**, 46/46 local (incl. `draft` PE, 2-decimal SAR `0.001`/`0.000`, `SALE_HAS_ACTIVE_RETURN`/`SALE_ALREADY_VOIDED` precedence, and `app_user` RLS). Merge held behind `#564 -> #563 -> #565` order and scoped G8.
- **[PR #564 (SAL-P12-BOOKS / 06.07)](https://github.com/lolotam/POSPAY_NEW/pull/564) at `5ac68119`:** R3 Sol findings fixed (19/19 local, CI **22/22 passed**, joint overlay 75/75 + 21/21 real PG 18.7). Frozen awaiting owner R4 authorization.
- **[PR #553 (SAL-P06-GIFT)](https://github.com/lolotam/POSPAY_NEW/pull/553) at `64df9d69`:** R5 Sol + Neon findings fixed (including negative debit/credit GL guard in `gl.ts` and perpetual-inventory COGS alignment). Frozen awaiting owner R6 authorization.

## 2026-12-28 - R3 source balance and precision findings

Sol requested changes on 1aefc42f. Verify a 12.000 KWD target with a 10.000 source split 6.000 + 5.000 for both PE and JE, including the boundary where the same request already consumed the source. No partial application. Preserve the no-op for a source exhausted before the request. Reject a manually entered 0.0005 before rounding, accept 0.001. Further formal review after R3 requires owner permission.

## 2026-12-28 - R2 disposition and cancellation R1

[PR #564 (SAL-P12-BOOKS / 06.07)](https://github.com/lolotam/POSPAY_NEW/pull/564) at 1aefc42f enters R3 after correction of duplicate-source overage, credit selection and snapshot consistency. Pair with [PR #563 (06.07)](https://github.com/lolotam/POSPAY_NEW/pull/563) at 6f1acb37, then validate [PR #565 (SAL-P12-BOOKS / 06.07)](https://github.com/lolotam/POSPAY_NEW/pull/565) at 38ffde28. R1 for cancellation requested a translated work-order refusal and more independent boundary coverage. No finance integration until the joint check, reviews, CI and scoped G8.

[PR #553 (SAL-P06-GIFT)](https://github.com/lolotam/POSPAY_NEW/pull/553) at 59ea6a43 received two R5 change requests. Address mixed tender tax, partial returns, issuance identity, locked funding type, cost of goods and rounding. A sixth review is not authorized.

## 2026-12-28 - R2 review disposition

Gemini Neon approved c104075c. Sol requested changes. Verify the case where line two exceeds both the source and the invoice after line one, including the journal path. Preserve previously exhausted replay. Distinguish negative sale credits from collectible targets on manual allocation. Keep proposal reads consistent during concurrent changes. These findings hold the candidate.

## 2026-12-28 - Void decision and plan challenge

The independent plan challenge found a second sale void writer (invoiced work orders). Both must refuse live allocations on a locked, authorized sale. The accounting references and submitted sources are tenant-scoped and do not need elevated branch access. Use positive stored amounts, including a single fils, without currency display rounding. Preserve prior payment and branch checks. No new lock on the source entry. Expose the typed refusal to the invoice detail screen in both languages. Require independent before/after tests of each writer and PostgreSQL contention. If the guard regresses, pause affected cancellation and revert the isolated change before rollout. This is a plan, not review approval.

## 2026-12-28 - 06.07 R1 combined corrections

Sol and Neon reviewed [PR #564 (SAL-P12-BOOKS / 06.07)](https://github.com/lolotam/POSPAY_NEW/pull/564) at 4abbca20d7356777df06ff81ab76a5887ac5165b. Sol flagged the GET balance after a return. Both flagged that a test refused the first line and retried against two separate invoices. Require a PE plus JE over the same legacy ID, one-fils excess on line two with full rollback and exact retry snapshots. Exercise fresh GET through FIFO proposal and POST. Recheck advisory eligibility without relaxing transaction-time enforcement. Direct payment-entry submit is a separate path and still requires an independent terminal protection check.

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

The two historical dispositions on the gift work do not approve 59ea6a43. Reconcile the financial blockers before another authorized round.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

Collect scoped independent results on the final combined revision. No separate PR denominator established. [Candidate ledger](../../SALON-STATUS.md). Review of evidence and functionality remain separate.

Current head review outstanding. Apply [binding policy](../../../../../delivery-pipeline.md) to the actual diff. For Heavy implementation collect two independent families outside the implementer. Review tenant and branch authorization on every read and write, lock ordering, reversibility and test sensitivity where applicable.

Challenge — Closed year, missing account, competing cancel or unbalanced voucher must roll back the entire transaction.

Inspect `src/lib/accounting/auto-post.ts` against `003:SC-001`, `033:T110`. Record reviewer, exact revision, finding priority, file and line, impact, repair and retest. Hold P0/P1 or missing mandatory proof. Preserve historical decisions and handle lesser findings under policy.
