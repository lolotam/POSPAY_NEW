# SAL-P01-ACCESS · TASKS

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## SAL-P01-ACCESS · Company creation, salon defaults, setup, navigation, subscription and branches

P2 · Heavy · Agent 2 / T2 · PARTIAL · SALQA HR · existing implementation verification

Sources `033:T110`, `011:FR-001`. Start at `src/app/c/[slug]/setup/page.tsx`. Dependencies — 00, account and tenant fixtures. Review, tests, proof and exit requirements are linked above. Candidate and PR pending.

### A. Previously implemented and verified

Historical access and navigation run at 572c28de. No signed-in tenant walkthrough in this pass.

### B. Previously implemented but needs regression

Sign in via account, create a disposable salon, complete setup twice and compare defaults, roles and sidebar with a restricted second branch.

### C. Previously implemented but not sufficiently tested

Inactive subscription, disabled branch, copied deep link or foreign slug must not grant access.

### D. Confirmed defects

No additional defect confirmed beyond the central register.

### E. Suspected defects

Investigate only where the negative scenario above fails. Reproduce before classifying.

### F. Partial implementation

Capture fresh owner, cashier, receptionist and branch-limited journeys through dashboard and setup. Confirm entitlement and direct URL denial separately.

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
