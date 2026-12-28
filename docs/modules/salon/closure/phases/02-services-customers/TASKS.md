# SAL-P02-CAT · TASKS

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## SAL-P02-CAT · Services, categories, duration, staff assignment and customers

P2 · Medium · Agent 2 / T2 · PARTIAL · BOOK COMM · existing implementation verification

Sources `015:FR-001`, `033:T110`. Start at `src/app/c/[slug]/items/page.tsx`. Dependencies — 01, catalog, price and customer grants. Review, tests, proof and exit requirements are linked above. Candidate and PR pending.

### A. Previously implemented and verified

Setup and /items source, legacy salon baseline. No fresh browser receipt.

### B. Previously implemented but needs regression

Create a timed service and customer in A. Check buffer, assigned staff, exact displayed price and repeated search before booking.

### C. Previously implemented but not sufficiently tested

Inactive service, unavailable staff and B-only customer must not enter A. Reopen stale price before save.

### D. Confirmed defects

No additional defect confirmed beyond the central register.

### E. Suspected defects

Investigate only where the negative scenario above fails. Reproduce before classifying.

### F. Partial implementation

Prove service vs stock item handling and customer privacy with fresh list, editor and POS journeys.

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
