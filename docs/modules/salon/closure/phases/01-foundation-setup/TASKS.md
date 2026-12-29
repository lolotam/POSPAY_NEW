# SAL-P01-ACCESS · TASKS

## 2026-12-29 - Dashboard read lifecycle

01.01 and 01.03. Setup replay and role API controls have partial evidence on different revisions. Complete isolated authenticated browser coverage for owner, receptionist, cashier and branch manager, then disabled-branch, entitlement and cross-company acceptance. Keep the prior records below as historical context.

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

Repeat setup with owner, branch manager and denied user, then reload.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

Prove setup can be repeated without duplicate defaults. Check branch restrictions at entry and dashboard.

Shared scope. Use the linked package rows without assigning duplicate tasks.

[Open work by phase](../../SALON-TASKS.md). P, U and B signal partial, unresolved and blocked registry evidence respectively. They do not determine the number of code changes needed.

## SAL-P01-ACCESS · Company creation, salon defaults, setup, navigation, subscription and branches

P2 · Heavy · Agent 2 / T2 · PARTIAL · SALQA HR · existing implementation verification

Sources `033:T110`, `011:FR-001`. Start at `src/app/c/[slug]/setup/page.tsx`. Dependencies — 00, account and tenant fixtures. Review, tests, proof and exit requirements are linked above. See the [candidate ledger](../../SALON-STATUS.md#2026-12-28-separate-candidates). No independent phase acceptance.

### A. Previously implemented and verified

setup02 and setupServiceAccess on 56d90481 cover seed, navigation, revocation, access and setup contracts. Browser roles still open.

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

## Shared verification slices

These checks inherit this phase's dependencies, priority and risk. D1 owns a reproduced repair, T2 independently checks existing behavior, T3 retests D1 changes. PM applies the [review](REVIEW.md) and [exit criteria](ACCEPTANCE.md) to the exact candidate. Keep G4 and G8 separate. References identify shared surfaces without reallocating source tasks.

| Check | Source and existing unit | Start at | Required comparison |
| --- | --- | --- | --- |
| Repeat setup | [033:T110](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L213) (SALQA · X-SALQA-033-T110) | `src/app/api/c/[slug]/setup/complete/route.ts` | Complete setup twice as owner. Compare branch, service seeds and fiscal settings. Check inactive subscription handling. |
| Restricted navigation | [003:T045](../../../../../../specs/003-salon-commission-statement/tasks.md#L150) (SALON · X-SALON-003-T045) / [003:T047](../../../../../../specs/003-salon-commission-statement/tasks.md#L152) (SALON · X-SALON-003-T045) | `src/lib/navigation/module-sidebar.ts` | Compare cashier, receptionist and restricted staff against owner. Open a copied route under another tenant. Expect denial before disclosure. |
