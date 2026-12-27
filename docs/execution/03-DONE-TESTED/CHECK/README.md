# CHECK · البيع بوحدات مختلفة

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/units/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `9e8c0d11beda7e934698e81ca4ceac25f2a5efc3` · original 01 → Regression · T1 · milestone A · acceptance pending. No admission.

## Boundary

At ordinary online checkout, retain the accepted commercial unit, price, physical quantity and financial effects.

Online ordinary unit sale, line snapshots, pricing and COGS in 2R

The void and race suites and fulfilment paths changed after historical acceptance. Re-run exact stock, idempotency and ancestry controls.

Historical evidence only · 550e66c3aed977323f4f04e2deaa5d4848052a07 → b4dd35bf. QA JOB 68b, 15 suites, 255/255 including 15/15 financial effects. External container disappearance flagged teardownOk=false. Assertions passed, environment closure must be repeated.

Original source · [specs/018-units-of-measure/spec.md](../../../../specs/018-units-of-measure/spec.md) · [specs/018-units-of-measure/plan.md](../../../../specs/018-units-of-measure/plan.md) · [specs/018-units-of-measure/tasks.md](../../../../specs/018-units-of-measure/tasks.md)

Input packages · [SALE](../../04-DONE-UNTESTED/SALE/README.md) · [STOCK](../../04-DONE-UNTESTED/STOCK/README.md)

Decision IDs · G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, G3, Lock order · Issues — · Gates B4

## Work contract

Re-run exact candidate SQL order, weighed totals and physical serial cases excluding returns and races



Read before proposing writes · [src/lib/pos/restaurant-bill-void-split.ts](../../../../src/lib/pos/restaurant-bill-void-split.ts) · [src/lib/uom/fulfilment.ts](../../../../src/lib/uom/fulfilment.ts) · [drizzle/0183_units_of_measure.sql](../../../../drizzle/0183_units_of_measure.sql) · [drizzle/0184_uom_legacy_lines_unguarded.sql](../../../../drizzle/0184_uom_legacy_lines_unguarded.sql) · [src/app/api/cron/cleanup-held-sales/route.ts](../../../../src/app/api/cron/cleanup-held-sales/route.ts) · [src/app/api/held-sales/route.ts](../../../../src/app/api/held-sales/route.ts) · [src/app/api/reports/category-sales/route.ts](../../../../src/app/api/reports/category-sales/route.ts) · [src/app/api/reports/daily-sales/route.ts](../../../../src/app/api/reports/daily-sales/route.ts) · [src/app/api/sales/route.ts](../../../../src/app/api/sales/route.ts) · [src/app/api/vehicle-sales/route.ts](../../../../src/app/api/vehicle-sales/route.ts) · [src/app/c/(slug)/pos/page.tsx](../../../../src/app/c/%5Bslug%5D/pos/page.tsx) · [src/lib/ai/anomaly-detector.ts](../../../../src/lib/ai/anomaly-detector.ts) · [src/lib/uom/sale.ts](../../../../src/lib/uom/sale.ts) · [src/lib/uom/sales-order-reservations.ts](../../../../src/lib/uom/sales-order-reservations.ts)

UI · [src/app/c/(slug)/pos/page.tsx](../../../../src/app/c/%5Bslug%5D/pos/page.tsx)

API · [src/app/api/sales/route.ts](../../../../src/app/api/sales/route.ts) · [src/app/api/held-sales/route.ts](../../../../src/app/api/held-sales/route.ts) · [src/app/api/vehicle-sales/route.ts](../../../../src/app/api/vehicle-sales/route.ts) · [src/app/api/reports/daily-sales/route.ts](../../../../src/app/api/reports/daily-sales/route.ts) · [src/app/api/reports/category-sales/route.ts](../../../../src/app/api/reports/category-sales/route.ts) · [src/app/api/cron/cleanup-held-sales/route.ts](../../../../src/app/api/cron/cleanup-held-sales/route.ts)

Data · gl_entries, item_serial_numbers, item_units, sale_items, sales, stock_movements, warehouse_stock · history 0183_units_of_measure, 0184_uom_legacy_lines_unguarded. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · Sales commit, Stock and holds. Proposed paths are review leads only. No write is permitted until a named task, exact file allowlist and lease are approved. Preserve caller compatibility, branch access and the original transaction lock order.

Candidate receipts · src/lib/uom/__tests__/checkout-concurrency.pg.test.ts ('passed', {'passed': 8}) · src/lib/uom/__tests__/void.pglite.test.ts ('passed', {'passed': 10})

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks.

Existing or adjacent suite leads · [src/lib/uom/__tests__/checkout.pglite.test.ts](../../../../src/lib/uom/__tests__/checkout.pglite.test.ts) · [src/lib/uom/__tests__/financial-effects.pglite.test.ts](../../../../src/lib/uom/__tests__/financial-effects.pglite.test.ts) · [src/lib/uom/__tests__/serials.pglite.test.ts](../../../../src/lib/uom/__tests__/serials.pglite.test.ts) · [src/lib/uom/__tests__/weighed-sale.pglite.test.ts](../../../../src/lib/uom/__tests__/weighed-sale.pglite.test.ts) · [src/lib/uom/__tests__/checkout-concurrency.pg.test.ts](../../../../src/lib/uom/__tests__/checkout-concurrency.pg.test.ts) · [src/lib/uom/__tests__/void.pglite.test.ts](../../../../src/lib/uom/__tests__/void.pglite.test.ts) · [src/app/api/__tests__/branch-scope-review1-serials.pglite.test.ts](../../../../src/app/api/__tests__/branch-scope-review1-serials.pglite.test.ts)

Missing proof · 550e66c3aed977323f4f04e2deaa5d4848052a07 → b4dd35bf. QA JOB 68b, 15 suites, 255/255 including 15/15 financial effects. External container disappearance flagged teardownOk=false. Assertions passed, environment closure must be repeated. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Submit a weighed item with repeated pack lines. Compare accepted conversion, discount residual, movement, drawer and printed units against the captured factor.
- [ ] Integration · Re-run exact candidate SQL order, weighed totals and physical serial cases excluding returns and races Check inputs SALE, STOCK against the same revision.
- [ ] Isolation · Repeat the primary request with a foreign tenant ID, wrong branch and revoked permission. Expect denial and no foreign changes.
- [ ] Failure · Reject an invalid boundary and simulate interruption. Re-read state and prove no partial write or private error disclosure.
- [ ] Regression · Repeat the original behavior with a clean session and the affected downstream consumer. Compare with approved reference evidence.
- [ ] Where applicable · issue duplicate requests and a linked reversal. Match minor units, physical stock and journals exactly once. Prove rollback under contention.
- [ ] Historical 2R · Weighed and serial sales, exact SQL lock order, COGS and immutable price snapshot. Record teardown separately. Run returns and races separately.

Observed result · unaccepted. Capture actual values, environment, revision, fixture and redacted receipt separately. Preserve a failing reproduction in the linked PM issue or submit a bounded defect to the owning developer. Retest a new head independently.

## Definition of done

- [ ] Implementation or scope disposition
- [ ] Developer verification
- [ ] Independent review
- [ ] Independent testing
- [ ] Bug correction or evidenced N/A
- [ ] Retest or evidenced N/A
- [ ] Integration
- [ ] Acceptance

DoD · Re-run exact candidate SQL order, weighed totals and physical serial cases excluding returns and races All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

Use the package exit above. PM must resolve missing source links before admission.

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 7 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `CHECK-018-T077` | P1 · T1 | BACKLOG | — | verify · Tests first · 018:T077, 018:T078, 018:T080, 018:T081 |
| `X-CHECK-018-T086` | P1 · T1 | BACKLOG | — | verify · Implementation · 018:T086, 018:T087, 018:T088, 018:T089 |
| `X-CHECK-018-T090` | P1 · T1 | BACKLOG | — | verify · Implementation · 018:T090, 018:T091, 018:T092, 018:T093 |
| `CHECK-018-T094` | P1 · T1 | BACKLOG | — | verify · Implementation · 018:T094, 018:T095 |
| `CHECK-018-T096` | P1 · T1 | HELD | — | hold · Implementation · 018:T096 |
| `REQ-CHECK-018-FR-035` | P1 · PM | BACKLOG | — | Resolve 018:FR-035, 018:FR-060, 018:FR-068, 018:SC-004, 018:SC-010 |
| `CHECK-ACCEPT` | P1 · T1 | HELD | CHECK-018-T077, CHECK-018-T094, CHECK-018-T096, REQ-CHECK-018-FR-035, SALE-ACCEPT, STOCK-ACCEPT, X-CHECK-018-T086, X-CHECK-018-T090 | Re-run exact candidate SQL order, weighed totals and physical serial cases excluding returns and races |
