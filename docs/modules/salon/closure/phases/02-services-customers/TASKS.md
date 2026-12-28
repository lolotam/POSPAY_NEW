# SAL-P02-CAT · TASKS

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

Triage the 12 Failed to fetch messages during navigation. Verify Arabic, denial and validation cases. Test service linkage separately.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

Verify duration, buffer, assigned staff, stock separation and customer privacy from editor through POS.

Shared scope. Use the linked package rows without assigning duplicate tasks.

[Open work by phase](../../SALON-TASKS.md). P, U and B signal partial, unresolved and blocked registry evidence respectively. They do not determine the number of code changes needed.

## SAL-P02-CAT · Services, categories, duration, staff assignment and customers

P2 · Medium · Agent 2 / T2 · PARTIAL · BOOK COMM · existing implementation verification

Sources `015:FR-001`, `033:T110`. Start at `src/app/c/[slug]/items/page.tsx`. Dependencies — 01, catalog, price and customer grants. Review, tests, proof and exit requirements are linked above. See the [candidate ledger](../../SALON-STATUS.md#2026-12-28-separate-candidates). No independent phase acceptance.

### A. Previously implemented and verified

setup02 and setupServiceAccess on 56d90481 exercise catalog flags, authorization, request replay and customer policies. Browser privacy still open.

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

## Shared verification slices

These checks inherit this phase's dependencies, priority and risk. D1 owns a reproduced repair, T2 independently checks existing behavior, T3 retests D1 changes. PM applies the [review](REVIEW.md) and [exit criteria](ACCEPTANCE.md) to the exact candidate. Keep G4 and G8 separate. References identify shared surfaces without reallocating source tasks.

| Check | Source and existing unit | Start at | Required comparison |
| --- | --- | --- | --- |
| Item kind | [015:T022](../../../../../../specs/015-salon-appointments-booking/tasks.md#L48) (BOOK · X-BOOK-015-T020) | `src/app/api/items/route.ts` | Save a service requesting all three stock flags. Expect false on readback. Contrast a stocked item and check dependencies before archive. |
| Customer boundaries | [015:T022](../../../../../../specs/015-salon-appointments-booking/tasks.md#L48) (BOOK · X-BOOK-015-T020) / [015:T025](../../../../../../specs/015-salon-appointments-booking/tasks.md#L56) (BOOK · X-BOOK-015-T025) | `src/lib/appointments/booking/create.ts` | Use a B-only customer. Verify A cannot read or book it via list, editor or POS. Revoke access between preview and confirmation. Expect no financial writes. |
