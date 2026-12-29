# SAL-P15-PHONE · TASKS

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

Use consented physical iPhone Safari and Android with the T099 timing protocol.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

Schedule the deferred T100 operator run per device and action. Keep server-only trials as functional history.

P — 033:T100

[Open work by phase](../../SALON-TASKS.md). P, U and B signal partial, unresolved and blocked registry evidence respectively. They do not determine the number of code changes needed.

## SAL-P15-PHONE · Real iPhone and Android, operational equipment and operator sign-off

P1 · Heavy · Agent 2 / T2 + operator · HELD · ATT SALQA · existing implementation verification

Sources `033:T100`, `033:T101`, `011:SC-001`, `012:SC-001`. Start at `src/app/c/[slug]/attendance/page.tsx`. Dependencies — 09, OQ-10, operator and two physical phones. Review, tests, proof and exit requirements are linked above. Candidate and PR pending.

### A. Previously implemented and verified

Prior refusal receipts do not close the armed stopwatch requirement.

### B. Previously implemented but needs regression

Time armed in and out through visible confirmation separately per platform and action. 011 SC-001 starts at valid QR presentation (95% within 10s). 012 SC-001 starts at scan initiation (at least 19/20 within 15s). Keep denominators separate.

### C. Previously implemented but not sufficiently tested

Reject camera and GPS, retry safely, test real receipt printer if used. Prior refusal evidence does not prove timing.

### D. Confirmed defects

No additional defect confirmed beyond the central register.

### E. Suspected defects

Investigate only where the negative scenario above fails. Reproduce before classifying.

### F. Partial implementation

Collect denominators, failures, versions, operator sign-off and anonymized timing sheets. Do not substitute desktop emulation.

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
| [033:T100](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L196) | open | P | X-SALQA-033-T100 | `T100 [US4] [HOLD] [GATED: OQ-10] Use T099 (src/lib/attendance/test-support/real-device-timing-e` |
| [033:T101](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L197) | checked | I | X-SALQA-033-T101 | `T101 [US4] [HOLD] [GATED: OQ-10] Reconcile 011 T101 and 011 AC23 superseded by 012 FR-008 and 01` |

## Primary unit IDs

`X-SALQA-033-T100`, `X-SALQA-033-T101`
