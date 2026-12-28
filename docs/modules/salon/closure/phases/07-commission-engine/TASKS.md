# SAL-P07-RULE · TASKS

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## SAL-P07-RULE · Commission plans, overrides, splits and clawbacks

P2 · Heavy · Agent 2 / T2 · PARTIAL · COMM · existing implementation verification

Sources `003:FR-001`, `033:T088`. Start at `src/app/c/[slug]/settings/commission-plans/page.tsx`. Dependencies — 02, 03, 06, HR and GL. Review, tests, proof and exit requirements are linked above. Candidate and PR pending.

### A. Previously implemented and verified

Historical stations 4.1–4.6. Inspect override and stale plan cases.

### B. Previously implemented but needs regression

Configure effective plan and service override. Sell with two staff, verify each earned share and a partial refund against frozen basis.

### C. Previously implemented but not sufficiently tested

Stale editor version, missing plan, replayed reversal and cross-branch grant must not duplicate or leak earnings.

### D. Confirmed defects

No additional defect confirmed beyond the central register.

### E. Suspected defects

Investigate only where the negative scenario above fails. Reproduce before classifying.

### F. Partial implementation

Repeat effective-date and boundary calculations, persisted events, precision and permission checks, then compare sale to statement.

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
