# SAL-P12-BOOKS · TASKS

## 2026-12-28 - Reconciliation and cancellation checks

[PR #564 (SAL-P12-BOOKS / 06.07)](https://github.com/lolotam/POSPAY_NEW/pull/564) at 1aefc42f enters R3 after correction of duplicate-source overage, credit selection and snapshot consistency. Pair with [PR #563 (06.07)](https://github.com/lolotam/POSPAY_NEW/pull/563) at 6f1acb37, then validate [PR #565 (SAL-P12-BOOKS / 06.07)](https://github.com/lolotam/POSPAY_NEW/pull/565) at 38ffde28. R1 for cancellation requested a translated work-order refusal and more independent boundary coverage. No finance integration until the joint check, reviews, CI and scoped G8.

[PR #553 (SAL-P06-GIFT)](https://github.com/lolotam/POSPAY_NEW/pull/553) at 59ea6a43 received two R5 change requests. Address mixed tender tax, partial returns, issuance identity, locked funding type, cost of goods and rounding. A sixth review is not authorized.

## 2026-12-28 - Recheck delivery split cancellation

Reproduce a blocked cancellation after a two-receipt commit. Check active payment entries and posted journal allocations separately, cancelled sources, ordinary void and a successful retry after accounting releases the last reference. Confirm branch visibility checks happen first and that no additional source-row lock reverses the accounting order. Apply the same refusal to cancellation of an invoiced work order, the only other writer that voids the sale. Preserve unrelated work-order behavior.

## 2026-12-28 - R1 proposal repair plan

The reconciliation GET uses total minus paid even when a return reduced the receivable. In the company-only route use the same batch allocation reader as payment-entry outstanding invoices, scoped to the tenant and customer and including live header evidence. Apply saleOutstanding and currency math, omit nonpositive or protected split targets and require the exact matching part. Preserve negative credit notes, purchase and JE reporting, permissions and FIFO ordering. No table scans per invoice. Never use the suggestion as authority to write. Repeat permission and transaction checks on POST. Require GET, proposal, execution and reload, including a receipt above the collectible balance. Withdraw this read change if reporting regresses, hold affected allocation and preserve the transactional refusal.

## 2026-12-28 - Receipt allocation contract

[Owner rule and evidence](../../SALON-DEFECTS.md). Check the entire reconciliation transaction on a conflict, including previously valid lines. Recheck amount due under the invoice lock, preserve source replay, enforce terminal protection and reject non-payable invoices. Verify source balances, references, vouchers, journal balance, deferred events and exact retry. No backfill, manual balance edit or migration. Hold the topic for independent review and CI. If rejected, retain the prior branch and keep affected settlement held.

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

Reconcile receipt, drawer, advances, reversals, activity and GL on a single candidate.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

Tie checkout, wallet, deposit, commission, advance and void to the same branch drawer and ledger.

Shared scope. Use the linked package rows without assigning duplicate tasks.

[Open work by phase](../../SALON-TASKS.md). P, U and B signal partial, unresolved and blocked registry evidence respectively. They do not determine the number of code changes needed.

## SAL-P12-BOOKS · Journal, settlement reports, drawer and period boundaries

P1 · Heavy · Agent 2 / T2 · PARTIAL · COMM PAYROLL DEP · existing implementation verification

Sources `003:SC-001`, `033:T110`. Start at `src/lib/accounting/auto-post.ts`. Dependencies — 05, 06, 08, 11, GL. Review, tests, proof and exit requirements are linked above. See the [candidate ledger](../../SALON-STATUS.md#2026-12-28-separate-candidates). No independent phase acceptance.

### A. Previously implemented and verified

On 56d90481 gl12gift56 passed 15 native PG checks and staff03gl12 passed 17 report and GL checks. Migrated SALON46 is prior evidence.

### B. Previously implemented but needs regression

Tie cash, card, deposit, wallet, commission, payroll and returns to reports. Check debit equals credit by voucher, currency and branch.

### C. Previously implemented but not sufficiently tested

Closed year, missing account, competing cancel or unbalanced voucher must roll back the entire transaction.

### D. Confirmed defects

No additional defect confirmed beyond the central register.

### E. Suspected defects

Investigate only where the negative scenario above fails. Reproduce before classifying.

### F. Partial implementation

Reconcile drawer, branch and vouchers on the integrated candidate. Confirm statement, advance and void effects exactly once.

### G. Missing implementation

No further unsupported feature addition. Verify unresolved source obligations below before coding.

### H. Testing work

Follow [testing](TESTING.md) including controlled negative cases.

### I. Review work

Check [review](REVIEW.md) on the final patch and document dispositions.

### J. Acceptance and closure

Satisfy [acceptance](ACCEPTANCE.md) and link evidence to each original obligation.

## Primary original rows

Source checkbox and registry signal are distinct. I = implementation evidence, P = partial, U = unresolved, B = blocked. Read the whole line and linked unit before acting.

Cross-cutting work. Follow the anchor IDs above in their primary phases.

## Primary unit IDs

—

## Shared verification slices

These checks inherit this phase's dependencies, priority and risk. D1 owns a reproduced repair, T2 independently checks existing behavior, T3 retests D1 changes. PM applies the [review](REVIEW.md) and [exit criteria](ACCEPTANCE.md) to the exact candidate. Keep G4 and G8 separate. References identify shared surfaces without reallocating source tasks.

| Check | Source and existing unit | Start at | Required comparison |
| --- | --- | --- | --- |
| Ledger integrity | [003:T030](../../../../../../specs/003-salon-commission-statement/tasks.md#L107) (SALON · X-SALON-003-T028) / [003:T035](../../../../../../specs/003-salon-commission-statement/tasks.md#L115) (SALON · X-SALON-003-T033) | `src/lib/accounting/commission-statement.ts` | Check payable and cash legs by tenant, branch and voucher before and after reversal. Race year close. Require balanced entry or full rollback. |
| Reconciliation | [003:T036](../../../../../../specs/003-salon-commission-statement/tasks.md#L116) (SALON · X-SALON-003-T033) / [033:T110](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L213) (SALQA · X-SALQA-033-T110) | `src/lib/commissions/statements/pay.ts` | Match bank reference to one settlement. Compare statement consumption and staff report. Reconcile cash drawer and deposits separately. Reject duplicate payout. |
