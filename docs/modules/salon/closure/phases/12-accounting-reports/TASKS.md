# SAL-P12-BOOKS · TASKS

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## SAL-P12-BOOKS · Journal, settlement reports, drawer and period boundaries

P1 · Heavy · Agent 2 / T2 · PARTIAL · COMM PAYROLL DEP · existing implementation verification

Sources `003:SC-001`, `033:T110`. Start at `src/lib/accounting/auto-post.ts`. Dependencies — 05, 06, 08, 11, GL. Review, tests, proof and exit requirements are linked above. Candidate and PR pending.

### A. Previously implemented and verified

Initial empty database failed. Migrated · 10 pass / 0 fail / 0 skipped. See P06.

### B. Previously implemented but needs regression

Tie cash, card, deposit, wallet, commission, payroll and returns to reports. Check debit equals credit by voucher, currency and branch.

### C. Previously implemented but not sufficiently tested

Closed year, missing account, competing cancel or unbalanced voucher must roll back the entire transaction.

### D. Confirmed defects

No additional defect confirmed beyond the central register.

### E. Suspected defects

Investigate only where the negative scenario above fails. Reproduce before classifying.

### F. Partial implementation

Re-run GL interleavings, cross-year closing and independent money reconciliation on the same SHA as the sales fix.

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
