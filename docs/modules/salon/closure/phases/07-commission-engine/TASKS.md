# SAL-P07-RULE · TASKS

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

Trace one earned amount to reversal and repeat with an override and no gift basis.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

Reconcile effective service overrides, multiple performers and discount allocation against the stored statement.

Shared scope. Use the linked package rows without assigning duplicate tasks.

[Open work by phase](../../SALON-TASKS.md). P, U and B signal partial, unresolved and blocked registry evidence respectively. They do not determine the number of code changes needed.

## SAL-P07-RULE · Commission plans, overrides, splits and clawbacks

P2 · Heavy · Agent 2 / T2 · PARTIAL · COMM · existing implementation verification

Sources `003:FR-001`, `033:T088`. Start at `src/app/c/[slug]/settings/commission-plans/page.tsx`. Dependencies — 02, 03, 06, HR and GL. Review, tests, proof and exit requirements are linked above. See the [candidate ledger](../../SALON-STATUS.md#2026-12-28-separate-candidates). No independent phase acceptance.

### A. Previously implemented and verified

comm78 on 56d90481 exercises engine and event paths. No live approval or payout inferred. On 56d90481 the shared comm78 and commissionUI08 runs passed 415 and 179 cases respectively.

### B. Previously implemented but needs regression

Configure effective plan and service override. Sell with two staff, verify each earned share and a partial refund against frozen basis.

### C. Previously implemented but not sufficiently tested

Stale editor version, missing plan, replayed reversal and cross-branch grant must not duplicate or leak earnings.

### D. Confirmed defects

No additional defect confirmed beyond the central register.

### E. Suspected defects

Investigate only where the negative scenario above fails. Reproduce before classifying.

### F. Partial implementation

Compare effective plan and split amounts against the persisted statement, including late reversal and stale plan rejection.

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
| Allocation | [003:T014](../../../../../../specs/003-salon-commission-statement/tasks.md#L63) (SALON · X-SALON-003-T013) / [003:T016](../../../../../../specs/003-salon-commission-statement/tasks.md#L68) (SALON · X-SALON-003-T016) | `src/lib/commissions/engine/line-shares.ts` | Verify split shares at the effective boundary with a service override. Compare minor units to frozen basis in two branches. |
| Corrections | [003:T022](../../../../../../specs/003-salon-commission-statement/tasks.md#L85) (SALON · X-SALON-003-T021) / [033:T088](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L184) (SALQA · X-SALQA-033-T086) | `src/lib/commissions/engine/service-rule.ts` | Reject a stale scope editor. Reverse after cutoff, replay and compare the supplement without rewriting approved totals. T088 governs the scope editor only. |
