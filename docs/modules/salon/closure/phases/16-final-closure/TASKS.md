# SAL-P16-GATE · TASKS

## 2026-12-28 - Integrated build correction

Only [PR #560 (SAL-P16-GATE)](https://github.com/lolotam/POSPAY_NEW/pull/560) reached main at 340ab11a. Scope was one route signature. [Main regression](https://github.com/lolotam/POSPAY_NEW/actions/runs/52379384241) and health passed. Its one-use G8 does not cover another merge. Earlier status entries are historical. No package, phase or operator acceptance changed.

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

Repeat T116 on the final candidate, reconcile T117 and obtain the explicit T118 disposition.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

Resolve T116, T117 and remaining upstream holds before T118. Record nine package decisions, PM-TEST-002, Item 22 and B7.

P — 033:T116

U — 033:T117

B — 033:T118

[Open work by phase](../../SALON-TASKS.md). P, U and B signal partial, unresolved and blocked registry evidence respectively. They do not determine the number of code changes needed.

## SAL-P16-GATE · Candidate control, Item 22 and B7

P1 · Heavy · PM · HELD · SALQA · evidence reconciliation

Sources `033:T116`, `033:T117`, `033:T118`, `033:FR-024`. Start at `specs/033-salon-phase4-e2e-closure/tasks.md`. Dependencies — 00–15, CI and owner dispositions. Review, tests, proof and exit requirements are linked above. Candidate and PR pending.

### A. Previously implemented and verified

193 migrations numbered, clean generation and 68 linked snapshots. Historical timestamp warnings, open T116–118.

### B. Previously implemented but needs regression

Match journal lineage and drift, required checks, independent reviews and accepted evidence to a common release candidate.

### C. Previously implemented but not sufficiently tested

Missing proof, stale head, open mandatory failure or skipped required case holds acceptance. Never infer deployment from merge.

### D. Confirmed defects

No additional defect confirmed beyond the central register.

### E. Suspected defects

Investigate only where the negative scenario above fails. Reproduce before classifying.

### F. Partial implementation

Reconcile per-candidate gates, close all nine package acceptances and PM-TEST-002, then obtain PM Item 22 and B7 disposition. Keep production G8 separate.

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
| [033:T116](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L230) | open | P | X-SALQA-033-T116 | `T116 For each code PR before review verify candidate drift, journal and snapshot lineage in dri` |
| [033:T117](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L231) | open | U | X-SALQA-033-T117 | `T117 Apply docs/pospay/PIPELINE.md per candidate. Constitution VII requires no review for doc` |
| [033:T118](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L232) | open | B | SALQA-033-T118 | `T118 Audit final evidence against specs/033-salon-phase4-e2e-closure/spec.md and docs/pospay/` |

## Primary unit IDs

`X-SALQA-033-T116`, `X-SALQA-033-T117`, `SALQA-033-T118`, `SALON-ACCEPT`, `BOOK-ACCEPT`, `COMM-ACCEPT`, `DEP-ACCEPT`, `HR-ACCEPT`, `ATT-ACCEPT`, `LEAVE-ACCEPT`, `PAYROLL-ACCEPT`, `SALQA-ACCEPT`, `PM-B7`
