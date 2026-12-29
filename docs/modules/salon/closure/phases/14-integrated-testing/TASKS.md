# SAL-P14-DAY · TASKS

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

Keep one linked journey per locale and width on the final merged product revision.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

Assemble one reviewed candidate after the affected fixes. Preserve the historical connected-day result as history.

No P/U/B primary rows. Use the live defect and acceptance evidence even where all rows have an I signal.

[Open work by phase](../../SALON-TASKS.md). P, U and B signal partial, unresolved and blocked registry evidence respectively. They do not determine the number of code changes needed.

## SAL-P14-DAY · Connected salon day and integrated regression

P1 · Heavy · Agent 2 / T2 · HELD · SALQA · existing implementation verification

Sources `033:T106`, `033:T110`, `033:FR-021`. Start at `e2e/tests/salon/phase4-closure.spec.ts`. Dependencies — 01–13, controlled PostgreSQL and local substitutes. Review, tests, proof and exit requirements are linked above. See the [candidate ledger](../../SALON-STATUS.md#2026-12-28-separate-candidates). No independent phase acceptance.

### A. Previously implemented and verified

JOB #37b/c 9/9 and 56/56 historical. Current closure runtime requires verified outbound denial.

### B. Previously implemented but needs regression

Trace a staff day from roster and booking to sale, tender, deposit, commission and payroll. Match every seeded balance and event count.

### C. Previously implemented but not sufficiently tested

Disallow external network, real customer data, replay side effects, skipped cases and leaked fixture state.

### D. Confirmed defects

No additional defect confirmed beyond the central register.

### E. Suspected defects

Investigate only where the negative scenario above fails. Reproduce before classifying.

### F. Partial implementation

Obtain revision-specific OQ-12 release and prove network isolation before provider simulation. Repeat both locales on an integrated revision with sanitized evidence and teardown.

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
| [033:T106](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L209) | checked | I | X-SALQA-033-T106 | `T106 [US5] Implement e2e/salon-closure.config.ts with isolated app and browser, fail-closed ta` |
| [033:T107](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L210) | checked | I | X-SALQA-033-T106 | `T107 [US5] Build e2e/tests/salon/fixtures.ts for two companies with two branches each, restric` |
| [033:T108](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L211) | checked | I | X-SALQA-033-T106 | `T108 [US5] Implement the connected Item 22 sequence in e2e/tests/salon/phase4-closure.spec.ts ` |
| [033:T109](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L212) | checked | I | X-SALQA-033-T106 | `T109 [US5] Add keyboard, 44 px, overflow, scrollable columns, Gregorian dates, currency and RTL ` |
| [033:T110](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L213) | checked | I | X-SALQA-033-T110 | `T110 [US5] [HOLD] [GATED: OQ-01] [GATED: OQ-02] [GATED: OQ-03] [GATED: OQ-04] [GATED: OQ-05] [GA` |
| [033:T111](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L214) | checked | I | X-SALQA-033-T110 | `T111 [US5] Replace obsolete station absence claims and record all five baseline P2 verdicts, rem` |
| [033:T112](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L215) | checked | I | X-SALQA-033-T110 | `T112 [P] [US5] Reconcile docs/pospay/user-journeys/salon/stations/4.7-qr-attendance.md, docs/` |
| [033:T113](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L216) | checked | I | X-SALQA-033-T110 | `T113 [P] [US5] Reconcile docs/pospay/user-journeys/salon/stations/4.10-appointments-per-staff.m` |
| [033:T114](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L217) | checked | I | SALQA-033-T114 | `T114 [P] [US5] Reconcile docs/pospay/user-journeys/salon/stations/4.12-payroll-attendance-commi` |
| [033:T115](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L218) | checked | I | SALQA-033-T114 | `T115 [US5] Update docs/pospay/handoff/04-SALON.md with the 17-file recovery baseline, 27-file ` |

## Primary unit IDs

`X-SALQA-033-T106`, `X-SALQA-033-T110`, `SALQA-033-T114`, `REQ-SALQA-033-FR-005`, `REQ-SALQA-033-FR-011`, `REQ-SALQA-033-FR-018`, `REQ-SALQA-033-SC-004`, `REQ-SALQA-033-SC-010`, `PM-TEST-002`
