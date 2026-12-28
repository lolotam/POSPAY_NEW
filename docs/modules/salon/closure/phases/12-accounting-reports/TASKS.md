# SAL-P12-BOOKS · TASKS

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
