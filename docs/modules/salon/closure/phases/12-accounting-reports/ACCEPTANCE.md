# SAL-P12-BOOKS · ACCEPTANCE

## 2026-12-28 - Keep both financial holds

[PR #564 (SAL-P12-BOOKS / 06.07)](https://github.com/lolotam/POSPAY_NEW/pull/564) at 1aefc42f enters R3 after correction of duplicate-source overage, credit selection and snapshot consistency. Pair with [PR #563 (06.07)](https://github.com/lolotam/POSPAY_NEW/pull/563) at 6f1acb37, then validate [PR #565 (SAL-P12-BOOKS / 06.07)](https://github.com/lolotam/POSPAY_NEW/pull/565) at 38ffde28. R1 for cancellation requested a translated work-order refusal and more independent boundary coverage. No finance integration until the joint check, reviews, CI and scoped G8.

[PR #553 (SAL-P06-GIFT)](https://github.com/lolotam/POSPAY_NEW/pull/553) at 59ea6a43 received two R5 change requests. Address mixed tender tax, partial returns, issuance identity, locked funding type, cost of goods and rounding. A sixth review is not authorized.

## 2026-12-28 - Owner rule for sale void

Refuse sale cancellation while an active accounting allocation remains. Preserve invoice, tenders, entries, references, stock and ledger. The accountant must remove the allocation through the authorized accounting workflow. A partial removal still blocks void. After the last removal, apply all ordinary void checks. No automatic unallocation, refund or historical repair. A direct tender alone must not trip this guard.

## 2026-12-28 - Transaction and advisory parity

Require the independent atomic rollback and retry checks on both source paths, fresh proposal parity with executed balances, and a final combined PostgreSQL run. For the delivery-void defect require proof that no active receipt is stranded on a void invoice, preserving the sale, vouchers and available receipt amounts according to the owner decision. Do not credit staging or physical tests from a synthetic database.

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

Fixture repair alone does not close the financial ledger. No new sign-off.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

**OPEN · 0/4 recorded checks (0%).** Depends on the financial and payroll candidates. No combined receipt. Check exact debit/credit, reversal once, missing configuration, closed year and reports on the integrated revision. Record the tested revision, results, independent verdict and required sign-offs in the [decision register](../../SALON-ACCEPTANCE.md) before changing status.

**Not accepted**. Inputs — 05, 06, 08, 11, GL.

- [ ] Tie cash, card, deposit, wallet, commission, payroll and returns to reports. Check debit equals credit by voucher, currency and branch.
- [ ] Closed year, missing account, competing cancel or unbalanced voucher must roll back the entire transaction.
- [ ] Reconcile drawer, branch and vouchers on the integrated candidate. Confirm statement, advance and void effects exactly once.
- [ ] Attach exact-head test counts, failures and dispositions, negative proof, review and CI. Obtain PM disposition and required operator approval. No implicit deferral.

No additional waiver recorded. See [final gate register](../../SALON-ACCEPTANCE.md).

Local proof on 56d90481 — [test groups](TESTING.md) gl12gift56, staff03gl12. Review remaining signed-in, financial or device checks above before acceptance.
