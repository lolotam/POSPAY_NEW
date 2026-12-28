# SAL-P06-GIFT · TASKS

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## SAL-P06-GIFT · Checkout, services, retail lines, gift card, credit, returns and void

P1 · Heavy · Agent 2 / D1 + independent T3 · PARTIAL · SALQA COMM · defect correction and regression

Sources `033:T070`, `033:FR-012`, `033:FR-013`. Start at `src/app/api/sales/route.ts`. Dependencies — 01, 02, PAY, GL, customer credit, inventory. Review, tests, proof and exit requirements are linked above. Candidate and PR pending.

### A. Previously implemented and verified

Independent PGlite reproduction · 26 pass / 1 fail / 0 skipped. Separate candidate af00b109 passed 110 focused tests and six PG checkout races. Review corrections pending.

### B. Previously implemented but needs regression

Keep gift face 10.999 KWD separate from credited cash excess 0.236. Sum 11.235, no duplicate revenue, balance wallet and advances exactly once.

### C. Previously implemented but not sufficiently tested

Replay, insufficient advance configuration, foreign customer, ordinary change, disabled auto-post and void. Test mixed sale separately.

### D. Confirmed defects

Credited gift-only excess missing in GL. Track separately from mixed sales.

### E. Suspected defects

Investigate only where the negative scenario above fails. Reproduce before classifying.

### F. Partial implementation

Review separate gift-only candidate af00b109, address tax-inclusive, tender mapping and funding tests, then retest. Outside 033 US3 and US5.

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

| Task | Source | Signal | Unit | Obligation lead |
| --- | --- | --- | --- | --- |
| [033:T070](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L159) | checked | I | X-SALQA-033-T070 | `T070 [P] [US3] [HOLD] [GATED: OQ-04] [GATED: OQ-06] Reproduce excess credit use, zero remaining,` |
| [033:T071](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L160) | checked | I | X-SALQA-033-T070 | `T071 [P] [US3] [HOLD] [GATED: OQ-04] [GATED: OQ-06] Prove drawer retention, cash change versus e` |
| [033:T072](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L161) | checked | I | X-SALQA-033-T070 | `T072 [P] [US3] [HOLD] [GATED: OQ-04] [GATED: OQ-06] Repair the single-line and negative AR expec` |
| [033:T073](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L162) | checked | I | X-SALQA-033-T070 | `T073 [US3] [HOLD] [GATED: OQ-04] [GATED: OQ-06] After T072, add a regression assertion in src/a` |
| [033:T074](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L163) | checked | I | X-SALQA-033-T074 | `T074 [P] [US3] [HOLD] [GATED: OQ-04] [GATED: OQ-06] Require distinct debit and credit legs in s` |
| [033:T075](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L164) | checked | I | X-SALQA-033-T074 | `T075 [US3] [HOLD] [GATED: OQ-04] [GATED: OQ-06] FR-012 applies only to eligible legacy single-te` |
| [033:T076](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L165) | checked | I | X-SALQA-033-T074 | `T076 [US3] [HOLD] [GATED: OQ-04] [GATED: OQ-06] On the newly reserved head implement the separat` |
| [033:T077](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L166) | checked | I | X-SALQA-033-T074 | `T077 [US3] [HOLD] [GATED: OQ-04] [GATED: OQ-06] Reconcile shared regressions in src/app/api/__t` |
| [033:T078](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L174) | checked | I | X-SALQA-033-T078 | `T078 [P] [US4] Reproduce nine masked refusals, file units, removal wording and input targets in ` |
| [033:T079](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L175) | checked | I | X-SALQA-033-T078 | `T079 [P] [US4] [HOLD] [GATED: OQ-11] Prove 010 AC6 transfer retention in src/lib/staff-document` |

## Primary unit IDs

`X-SALQA-033-T070`, `X-SALQA-033-T074`, `X-SALQA-033-T078`
