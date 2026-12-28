# SAL-P00-MAP · TASKS

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

Keep evidence attached to each input and compare the next integration tree again.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

Trace the unproven clauses before requesting any queue transition. T006/009/013/014 have historical dispositions only.

P — 033:T004, 033:T007, 033:T009

B — 033:T006, 033:T013, 033:T014

[Open work by phase](../../SALON-TASKS.md). P, U and B signal partial, unresolved and blocked registry evidence respectively. They do not determine the number of code changes needed.

## SAL-P00-MAP · Reconcile station records and amendment history

P2 · Medium · PM · PARTIAL · SALQA · evidence reconciliation

Sources `033:T006`, `033:T009`, `033:T013`, `033:T014`. Start at `docs/pospay/handoff/04-SALON.md`. Dependencies — source snapshot. Review, tests, proof and exit requirements are linked above. See the [candidate ledger](../../SALON-STATUS.md#2026-12-28-separate-candidates). No independent phase acceptance.

### A. Previously implemented and verified

Six source/registry differences. T006, T009, T013, T014, T032 and T068 carry historical disposition.

### B. Previously implemented but needs regression

Match nine task files to registry units and original line numbers. Retain substituted proof with its stated limits.

### C. Previously implemented but not sufficiently tested

A checked replacement receipt cannot prove a fresh provider run or a live device.

### D. Confirmed defects

No additional defect confirmed beyond the central register.

### E. Suspected defects

Investigate only where the negative scenario above fails. Reproduce before classifying.

### F. Partial implementation

Six historical dispositions reconciled in the decision register. Keep the operational holds until separate acceptance. Resolve unsupported clause joins individually.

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
| [033:T001](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L57) | checked | I | X-SALQA-033-T001 | `T001 Implement the revision record in specs/033-salon-phase4-e2e-closure/quickstart.md. Verify` |
| [033:T002](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L58) | checked | I | X-SALQA-033-T001 | `T002 [P] Check station boundaries and prerequisite decisions in specs/033-salon-phase4-e2e-clos` |
| [033:T003](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L59) | checked | I | X-SALQA-033-T001 | `T003 [P] Read the installed Next.js and ui-sdk guides and inventory only touched controls. (FR-0` |
| [033:T004](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L63) | checked | P | X-SALQA-033-T004 | `T004 Obtain independent analysis, plan critique and PM disposition of blockers for specs/033-sa` |
| [033:T005](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L71) | checked | I | X-SALQA-033-T005 | `T005 Register dated approvals, active holds, writer scope, PM migration queue, supervisor and re` |
| [033:T006](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L72) | checked | B | SALQA-033-T006 | `T006 [HOLD] [GATED: OQ-03] Reconcile biom5z5ca with its operator and record terminal status and ` |
| [033:T007](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L73) | checked | P | X-SALQA-033-T007 | `T007 [HOLD] [GATED: OQ-02] [GATED: OQ-03] Preserve and compare all 17 files in specs/033-salon-` |
| [033:T008](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L74) | checked | I | X-SALQA-033-T008 | `T008 [HOLD] [GATED: OQ-05] Obtain PM sequence and predecessor identity for drizzle/0186_salon_p` |
| [033:T009](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L75) | checked | P | X-SALQA-033-T009 | `T009 [HOLD] [GATED: OQ-04] Reconcile credit-lines and credit-gift independently under 43/44, pre` |
| [033:T010](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L76) | checked | I | X-SALQA-033-T010 | `T010 [HOLD] [GATED: OQ-06] Reserve src/app/api/sales/route.ts and src/app/api/__tests__/r36-k` |
| [033:T011](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L77) | checked | I | X-SALQA-033-T010 | `T011 [HOLD] [GATED: OQ-01] Register the isolated targets, PG18 supervisor, race windows and clea` |
| [033:T012](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L78) | checked | I | X-SALQA-033-T010 | `T012 [HOLD] [GATED: OQ-11] Confirm the existing 010 AC19 under 010 SC-008, 016 FR-017 and 016 FR` |
| [033:T013](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L86) | checked | B | SALQA-033-T013 | `T013 [US1] [HOLD] [GATED: OQ-09] Receive boundaryCheck03 and integrate actual steps, fixture bou` |
| [033:T014](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L87) | checked | B | S-SALQA-033-T014 | `T014 [US1] [HOLD] [GATED: OQ-09] Receive waitlistSequence03 and integrate 01/03/02, separate CAS` |

## Primary unit IDs

`X-SALQA-033-T001`, `X-SALQA-033-T004`, `X-SALQA-033-T005`, `SALQA-033-T006`, `X-SALQA-033-T007`, `X-SALQA-033-T008`, `X-SALQA-033-T009`, `X-SALQA-033-T010`, `SALQA-033-T013`, `S-SALQA-033-T014`
