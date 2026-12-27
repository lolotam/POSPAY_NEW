# REV · عكس بيع الوحدات

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/units/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `6ab399e143d1f5a3d0221fd940b2cd7f77fa3851` · original 03 → Complete existing work · D1, T3 · milestone A · acceptance pending. No admission.

## Boundary

Restore the original quantity, earned loyalty and commission fractions within source limits.

Sale snapshots and ordinary returns exist

2S historical fractions in loyalty and commissions and 2T sale void, split ancestry and replacement locks landed. Verify linked returns and competing capacity separately.

Historical evidence only · No scoped pass credited here.

Original source · [specs/018-units-of-measure/spec.md](../../../../specs/018-units-of-measure/spec.md) · [specs/018-units-of-measure/plan.md](../../../../specs/018-units-of-measure/plan.md) · [specs/018-units-of-measure/tasks.md](../../../../specs/018-units-of-measure/tasks.md)

Input packages · [CHECK](../../03-DONE-TESTED/CHECK/README.md) · [LOY](../../04-DONE-UNTESTED/LOY/README.md) · [COMM](../../04-DONE-UNTESTED/COMM/README.md)

Decision IDs · Returns, 030:C14, G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, G3, Lock order, Request identity · Issues — · Gates B4

## Work contract

Finish source-line UOM return, void, allowance race, loyalty and commission fractions including serial restoration

- تكامل البيع والمرتجع وقيود الولاء والعمولة. استوعب فرق main مرة واحدة
- ردان متزامنان بعد تعديل الصنف. لا يتجاوزان المصدر ولا يكرران قيداً

Read before proposing writes · [src/lib/commissions/posting.ts](../../../../src/lib/commissions/posting.ts) · [src/lib/commissions/reversals.ts](../../../../src/lib/commissions/reversals.ts) · [src/lib/pos/restaurant-bill-void-split.ts](../../../../src/lib/pos/restaurant-bill-void-split.ts) · [src/lib/sales/loyalty-return.ts](../../../../src/lib/sales/loyalty-return.ts) · [src/lib/uom/fulfilment.ts](../../../../src/lib/uom/fulfilment.ts) · [drizzle/0183_units_of_measure.sql](../../../../drizzle/0183_units_of_measure.sql) · [drizzle/0184_uom_legacy_lines_unguarded.sql](../../../../drizzle/0184_uom_legacy_lines_unguarded.sql) · [src/app/api/sales/route.ts](../../../../src/app/api/sales/route.ts) · [src/app/c/(slug)/sales/page.tsx](../../../../src/app/c/%5Bslug%5D/sales/page.tsx) · [src/lib/accounting/validate-config.ts](../../../../src/lib/accounting/validate-config.ts) · [src/lib/ai/anomaly-detector.ts](../../../../src/lib/ai/anomaly-detector.ts) · [src/lib/commissions/posting-rules.ts](../../../../src/lib/commissions/posting-rules.ts) · [src/lib/commissions/posting-tax.ts](../../../../src/lib/commissions/posting-tax.ts) · [src/lib/sales/return-amount.ts](../../../../src/lib/sales/return-amount.ts) · [src/lib/uom/sale.ts](../../../../src/lib/uom/sale.ts) · [src/lib/uom/sales-order-reservations.ts](../../../../src/lib/uom/sales-order-reservations.ts)

UI · [src/app/c/(slug)/sales/page.tsx](../../../../src/app/c/%5Bslug%5D/sales/page.tsx)

API · [src/app/api/sales/route.ts](../../../../src/app/api/sales/route.ts)

Data · commissions, item_serial_numbers, loyalty_programs, loyalty_tiers, loyalty_transactions, sale_items, sales, stock_movements · history 0183_units_of_measure, 0184_uom_legacy_lines_unguarded. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · Sales commit, Finance. Proposed paths are review leads only. No write is permitted until a named task, exact file allowlist and lease are approved. Preserve caller compatibility, branch access and the original transaction lock order.

### Implementation sequence

Retain 2S and 2T. Reconcile remaining partial returns, original factor snapshots, replacement, points and commissions. Authorize the original branch, lock ancestors before reversing, replay a duplicate and compare restored stock, original cost and journal once. Show a stable refusal if capacity is consumed.

Where the cited specification is silent, deny new offline writes and seek an explicit scope decision before extending any endpoint, privilege or schema. Contract references are proposals until authorized. No blanket permission to create endpoints.

- [ ] Confirm the original clause, owner choices and missing delta with PM. 018-2S — reconcile return ownership and commission-only part of T100.
- [ ] Independent author captures a failing boundary case from the scenario below.
- [ ] Pin permissions and request validation on server and client. Add required persistence only after PM sequencing. Use exact money and quantities, idempotent keys, rollback and safe errors.
- [ ] Connect the scoped UI and services, handling stale state, concurrent writers and offline retry or explicit refusal per contract. Finish source-line UOM return, void, allowance race, loyalty and commission fractions including serial restoration
- [ ] Submit exact revision, diff, migration and recovery implications, independent review, integration and rollback evidence.

Candidate receipts · No direct candidate receipt linked.

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks.

Existing or adjacent suite leads · [e2e/tests/salon-commission-statements.spec.ts](../../../../e2e/tests/salon-commission-statements.spec.ts) · [src/app/api/__tests__/commission-plans.pglite.test.ts](../../../../src/app/api/__tests__/commission-plans.pglite.test.ts) · [src/app/api/__tests__/commission-rates-money-guard.pglite.test.ts](../../../../src/app/api/__tests__/commission-rates-money-guard.pglite.test.ts) · [src/app/api/__tests__/commission-read-permissions.pglite.test.ts](../../../../src/app/api/__tests__/commission-read-permissions.pglite.test.ts) · [src/app/api/__tests__/loyalty-return-credit.pglite.test.ts](../../../../src/app/api/__tests__/loyalty-return-credit.pglite.test.ts) · [src/app/api/__tests__/loyalty-return-exclusive-tax.pglite.test.ts](../../../../src/app/api/__tests__/loyalty-return-exclusive-tax.pglite.test.ts) · [src/app/api/__tests__/money-commissions.pglite.test.ts](../../../../src/app/api/__tests__/money-commissions.pglite.test.ts) · [src/app/api/__tests__/pos-returns.pglite.test.ts](../../../../src/app/api/__tests__/pos-returns.pglite.test.ts) · [src/app/api/__tests__/salon-411-checkout-commission-return.pglite.test.ts](../../../../src/app/api/__tests__/salon-411-checkout-commission-return.pglite.test.ts) · [src/app/api/__tests__/salon-commission-business-type.pglite.test.ts](../../../../src/app/api/__tests__/salon-commission-business-type.pglite.test.ts) · [src/app/api/commission-service-overrides/__tests__/salon-only.test.ts](../../../../src/app/api/commission-service-overrides/__tests__/salon-only.test.ts) · [src/app/c/(slug)/my/commissions/__tests__/layout.test.tsx](../../../../src/app/c/%5Bslug%5D/my/commissions/__tests__/layout.test.tsx) · [src/app/c/(slug)/pos/__tests__/loyalty-return-amount.test.tsx](../../../../src/app/c/%5Bslug%5D/pos/__tests__/loyalty-return-amount.test.tsx) · [src/app/c/(slug)/settings/commission-plans/(id)/__tests__/page.test.tsx](../../../../src/app/c/%5Bslug%5D/settings/commission-plans/%5Bid%5D/__tests__/page.test.tsx) · [src/app/c/(slug)/settings/commission-plans/__tests__/page.test.tsx](../../../../src/app/c/%5Bslug%5D/settings/commission-plans/__tests__/page.test.tsx) · [src/app/c/(slug)/settings/commission-service-overrides/__tests__/page.test.tsx](../../../../src/app/c/%5Bslug%5D/settings/commission-service-overrides/__tests__/page.test.tsx) · [src/app/c/(slug)/settings/commission-service-overrides/__tests__/screen.test.tsx](../../../../src/app/c/%5Bslug%5D/settings/commission-service-overrides/__tests__/screen.test.tsx) · [src/app/c/(slug)/settings/commissions/__tests__/layout.test.tsx](../../../../src/app/c/%5Bslug%5D/settings/commissions/__tests__/layout.test.tsx) · [src/components/commissions/__tests__/errors.test.ts](../../../../src/components/commissions/__tests__/errors.test.ts) · [src/components/commissions/__tests__/payroll-allocation.test.tsx](../../../../src/components/commissions/__tests__/payroll-allocation.test.tsx) · [src/components/commissions/__tests__/plan-body.test.ts](../../../../src/components/commissions/__tests__/plan-body.test.ts) · [src/components/commissions/__tests__/plan-form-dialog.percent.test.tsx](../../../../src/components/commissions/__tests__/plan-form-dialog.percent.test.tsx) · [src/components/commissions/__tests__/plan-percent-required.test.ts](../../../../src/components/commissions/__tests__/plan-percent-required.test.ts) · [src/components/commissions/__tests__/plan-rule-editor.test.tsx](../../../../src/components/commissions/__tests__/plan-rule-editor.test.tsx) · [src/components/commissions/__tests__/plan-scope.test.ts](../../../../src/components/commissions/__tests__/plan-scope.test.ts) · [src/components/commissions/__tests__/salon-4-6-approval.test.tsx](../../../../src/components/commissions/__tests__/salon-4-6-approval.test.tsx) · [src/components/commissions/__tests__/salon-4-6-detail-pagination.test.tsx](../../../../src/components/commissions/__tests__/salon-4-6-detail-pagination.test.tsx) · [src/components/commissions/__tests__/salon-4-6-detail-settlement.test.tsx](../../../../src/components/commissions/__tests__/salon-4-6-detail-settlement.test.tsx) · [src/components/commissions/__tests__/salon-4-6-detail-status.test.tsx](../../../../src/components/commissions/__tests__/salon-4-6-detail-status.test.tsx) · [src/components/commissions/__tests__/salon-4-6-settlement.test.tsx](../../../../src/components/commissions/__tests__/salon-4-6-settlement.test.tsx) · [src/components/commissions/__tests__/salon-4-6-stale-answers.test.tsx](../../../../src/components/commissions/__tests__/salon-4-6-stale-answers.test.tsx) · [src/components/commissions/__tests__/salon-4-6-statements-list.test.tsx](../../../../src/components/commissions/__tests__/salon-4-6-statements-list.test.tsx) · [src/components/commissions/__tests__/salon-4-6-touch-targets.test.tsx](../../../../src/components/commissions/__tests__/salon-4-6-touch-targets.test.tsx) · [src/components/commissions/__tests__/settlement-feedback.test.tsx](../../../../src/components/commissions/__tests__/settlement-feedback.test.tsx) · [src/lib/billing/__tests__/delete-tenant-salon-commissions.pglite.test.ts](../../../../src/lib/billing/__tests__/delete-tenant-salon-commissions.pglite.test.ts) · [src/lib/commissions/__tests__/salary-multiple.pg.test.ts](../../../../src/lib/commissions/__tests__/salary-multiple.pg.test.ts) · [src/lib/commissions/__tests__/salary-multiple.pglite.test.ts](../../../../src/lib/commissions/__tests__/salary-multiple.pglite.test.ts) · [src/lib/commissions/__tests__/salon-4-5-activation.pglite.test.ts](../../../../src/lib/commissions/__tests__/salon-4-5-activation.pglite.test.ts) · [src/lib/commissions/__tests__/salon-4-5-cutover.pglite.test.ts](../../../../src/lib/commissions/__tests__/salon-4-5-cutover.pglite.test.ts) · [src/lib/commissions/__tests__/salon-4-5-migration-0158.pglite.test.ts](../../../../src/lib/commissions/__tests__/salon-4-5-migration-0158.pglite.test.ts) · [src/lib/commissions/__tests__/salon-4-5-override-delete.pglite.test.ts](../../../../src/lib/commissions/__tests__/salon-4-5-override-delete.pglite.test.ts) · [src/lib/commissions/__tests__/salon-4-5-posting.pglite.test.ts](../../../../src/lib/commissions/__tests__/salon-4-5-posting.pglite.test.ts) · [src/lib/commissions/__tests__/salon-4-5-reversals.pglite.test.ts](../../../../src/lib/commissions/__tests__/salon-4-5-reversals.pglite.test.ts) · [src/lib/commissions/__tests__/salon-4-5-rule-guard.pglite.test.ts](../../../../src/lib/commissions/__tests__/salon-4-5-rule-guard.pglite.test.ts) · [src/lib/commissions/__tests__/salon-4-5-step7-first-sale.pglite.test.ts](../../../../src/lib/commissions/__tests__/salon-4-5-step7-first-sale.pglite.test.ts) · [src/lib/commissions/__tests__/salon-4-6-carry.pglite.test.ts](../../../../src/lib/commissions/__tests__/salon-4-6-carry.pglite.test.ts) · [src/lib/commissions/__tests__/salon-4-6-csv.test.ts](../../../../src/lib/commissions/__tests__/salon-4-6-csv.test.ts) · [src/lib/commissions/__tests__/salon-4-6-cutoff.pglite.test.ts](../../../../src/lib/commissions/__tests__/salon-4-6-cutoff.pglite.test.ts) · [src/lib/commissions/__tests__/salon-4-6-money.test.ts](../../../../src/lib/commissions/__tests__/salon-4-6-money.test.ts) · [src/lib/commissions/__tests__/salon-4-6-payment-concurrency.pglite.test.ts](../../../../src/lib/commissions/__tests__/salon-4-6-payment-concurrency.pglite.test.ts) · [src/lib/commissions/__tests__/salon-4-6-payment-interleave.pg.test.ts](../../../../src/lib/commissions/__tests__/salon-4-6-payment-interleave.pg.test.ts) · [src/lib/commissions/__tests__/salon-4-6-prepare.pglite.test.ts](../../../../src/lib/commissions/__tests__/salon-4-6-prepare.pglite.test.ts) · [src/lib/commissions/__tests__/salon-4-6-schema.pglite.test.ts](../../../../src/lib/commissions/__tests__/salon-4-6-schema.pglite.test.ts) · [src/lib/commissions/engine/__tests__/coverage-accumulation.test.ts](../../../../src/lib/commissions/engine/__tests__/coverage-accumulation.test.ts) · [src/lib/commissions/engine/__tests__/coverage-comparison.test.ts](../../../../src/lib/commissions/engine/__tests__/coverage-comparison.test.ts) · [src/lib/commissions/engine/__tests__/d55-salon-plan.test.ts](../../../../src/lib/commissions/engine/__tests__/d55-salon-plan.test.ts) · [src/lib/commissions/engine/__tests__/d55-salon-staff-plans.test.ts](../../../../src/lib/commissions/engine/__tests__/d55-salon-staff-plans.test.ts) · [src/lib/commissions/engine/__tests__/d55-showcase-plans.test.ts](../../../../src/lib/commissions/engine/__tests__/d55-showcase-plans.test.ts) · [src/lib/commissions/engine/__tests__/engine-ii-matrix.test.ts](../../../../src/lib/commissions/engine/__tests__/engine-ii-matrix.test.ts) · [src/lib/commissions/engine/__tests__/engine-ii-packages.test.ts](../../../../src/lib/commissions/engine/__tests__/engine-ii-packages.test.ts) · [src/lib/commissions/engine/__tests__/engine-ii-period.test.ts](../../../../src/lib/commissions/engine/__tests__/engine-ii-period.test.ts) · [src/lib/commissions/engine/__tests__/engine-ii-tiers.test.ts](../../../../src/lib/commissions/engine/__tests__/engine-ii-tiers.test.ts) · [src/lib/commissions/engine/__tests__/engine-ii-transitions.test.ts](../../../../src/lib/commissions/engine/__tests__/engine-ii-transitions.test.ts) · [src/lib/commissions/engine/__tests__/engine-ii-validation.test.ts](../../../../src/lib/commissions/engine/__tests__/engine-ii-validation.test.ts) · [src/lib/commissions/engine/__tests__/engine-ii-versions-salary.test.ts](../../../../src/lib/commissions/engine/__tests__/engine-ii-versions-salary.test.ts) · [src/lib/commissions/engine/__tests__/invoice-discount.test.ts](../../../../src/lib/commissions/engine/__tests__/invoice-discount.test.ts) · [src/lib/commissions/engine/__tests__/line-commission.test.ts](../../../../src/lib/commissions/engine/__tests__/line-commission.test.ts) · [src/lib/commissions/engine/__tests__/line-order-and-shares.test.ts](../../../../src/lib/commissions/engine/__tests__/line-order-and-shares.test.ts) · [src/lib/commissions/engine/__tests__/line-sequence.test.ts](../../../../src/lib/commissions/engine/__tests__/line-sequence.test.ts) · [src/lib/commissions/engine/__tests__/marginal-tiers.test.ts](../../../../src/lib/commissions/engine/__tests__/marginal-tiers.test.ts) · [src/lib/commissions/engine/__tests__/period-input-assembly.test.ts](../../../../src/lib/commissions/engine/__tests__/period-input-assembly.test.ts) · [src/lib/commissions/engine/__tests__/plan-commissionable-lines.test.ts](../../../../src/lib/commissions/engine/__tests__/plan-commissionable-lines.test.ts) · [src/lib/commissions/engine/__tests__/plan-wire.test.ts](../../../../src/lib/commissions/engine/__tests__/plan-wire.test.ts) · [src/lib/commissions/engine/__tests__/posting-basis.test.ts](../../../../src/lib/commissions/engine/__tests__/posting-basis.test.ts) · [src/lib/commissions/engine/__tests__/service-rule.test.ts](../../../../src/lib/commissions/engine/__tests__/service-rule.test.ts) · [src/lib/commissions/engine/__tests__/validation-exports.test.ts](../../../../src/lib/commissions/engine/__tests__/validation-exports.test.ts) · [src/lib/navigation/__tests__/module-sidebar.my-commissions.test.ts](../../../../src/lib/navigation/__tests__/module-sidebar.my-commissions.test.ts) · [src/lib/navigation/__tests__/module-sidebar.settings-commissions.test.ts](../../../../src/lib/navigation/__tests__/module-sidebar.settings-commissions.test.ts) · [src/lib/sales/__tests__/loyalty-return.test.ts](../../../../src/lib/sales/__tests__/loyalty-return.test.ts) · [src/lib/utils/__tests__/commission.test.ts](../../../../src/lib/utils/__tests__/commission.test.ts) · [src/lib/validation/schemas/__tests__/commission-plan-percent.test.ts](../../../../src/lib/validation/schemas/__tests__/commission-plan-percent.test.ts) · [src/app/api/__tests__/salon-void-usage-commission-order.pg.test.ts](../../../../src/app/api/__tests__/salon-void-usage-commission-order.pg.test.ts) · [src/lib/uom/__tests__/checkout-concurrency.pg.test.ts](../../../../src/lib/uom/__tests__/checkout-concurrency.pg.test.ts) · [src/lib/uom/__tests__/commissions.pglite.test.ts](../../../../src/lib/uom/__tests__/commissions.pglite.test.ts) · [src/lib/uom/__tests__/void.pglite.test.ts](../../../../src/lib/uom/__tests__/void.pglite.test.ts) · [src/lib/sales/__tests__/return-amount-quantity.test.ts](../../../../src/lib/sales/__tests__/return-amount-quantity.test.ts)

Missing proof · Inspect linked assertions and supplement missing journey coverage before execution. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Partially return the same measured sale from two clients after an item edit. Reconcile the original factor, serial ownership, allowance, loyalty and GL reversal.
- [ ] Integration · Finish source-line UOM return, void, allowance race, loyalty and commission fractions including serial restoration Check inputs CHECK, LOY, COMM against the same revision.
- [ ] Isolation · Repeat the primary request with a foreign tenant ID, wrong branch and revoked permission. Expect denial and no foreign changes.
- [ ] Failure · Reject an invalid boundary and simulate interruption. Re-read state and prove no partial write or private error disclosure.
- [ ] Regression · Repeat the original behavior with a clean session and the affected downstream consumer. Compare with approved reference evidence.
- [ ] Where applicable · issue duplicate requests and a linked reversal. Match minor units, physical stock and journals exactly once. Prove rollback under contention.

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

DoD · Finish source-line UOM return, void, allowance race, loyalty and commission fractions including serial restoration All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

Use the package exit above. PM must resolve missing source links before admission.

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 19 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `X-REV-018-T079` | P1 · T3 | BACKLOG | — | test-design · Tests first · 018:T079 |
| `REV-018-T082` | P1 · D1 | HELD | — | hold · Tests first · 018:T082 |
| `X-REV-018-T083` | P1 · T3 | BACKLOG | — | test-design · Tests first · 018:T083 |
| `X-REV-018-T097` | P1 · T3 | BACKLOG | — | test-design · Tests first · 018:T097, 018:T098, 018:T099 |
| `REV-018-T100` | P1 · D1 | HELD | — | hold · Tests first · 018:T100 |
| `X-REV-018-T101` | P1 · T3 | BACKLOG | — | test-design · Tests first · 018:T101, 018:T102 |
| `X-REV-018-T103` | P1 · T3 | BACKLOG | — | test-design · Tests first · 018:T103 |
| `X-REV-018-T106` | P1 · T3 | BACKLOG | — | verify · Implementation · 018:T106 |
| `REV-018-T108` | P1 · D1 | HELD | — | hold · Implementation · 018:T108 |
| `X-REV-018-T111` | P1 · T3 | BACKLOG | — | verify · Implementation · 018:T111 |
| `REV-018-T112` | P1 · T3 | BACKLOG | — | test-design · Tests first · 018:T112, 018:T113 |
| `REQ-REV-018-FR-029` | P1 · PM | BACKLOG | — | Resolve 018:FR-029, 018:FR-047, 018:FR-050, 018:FR-051, 018:FR-052, 018:FR-053 |
| `REQ-REV-018-FR-055` | P1 · PM | BACKLOG | — | Resolve 018:FR-055, 018:FR-056, 018:FR-057, 018:SC-006, 018:SC-007, 018:SC-014 |
| `X-REV-018-T104` | P1 · D1 | HELD | X-REV-018-T097, X-REV-018-T101, X-REV-018-T103 | build · Implementation · 018:T104, 018:T105 |
| `X-REV-018-T107` | P1 · D1 | HELD | X-REV-018-T097, X-REV-018-T101, X-REV-018-T103 | build · Implementation · 018:T107 |
| `X-REV-018-T109` | P1 · D1 | HELD | X-REV-018-T097, X-REV-018-T101, X-REV-018-T103 | gap-review · Implementation · 018:T109 |
| `X-REV-018-T110` | P1 · D1 | HELD | X-REV-018-T097, X-REV-018-T101, X-REV-018-T103 | build · Implementation · 018:T110 |
| `REV-DELIVER` | P1 · D1 | HELD | CHECK-ACCEPT, COMM-ACCEPT, LOY-ACCEPT, REQ-REV-018-FR-029, REQ-REV-018-FR-055, REV-018-T082, REV-018-T100, REV-018-T108, REV-018-T112, X-REV-018-T079, X-REV-018-T083, X-REV-018-T097, X-REV-018-T101, X-REV-018-T103, X-REV-018-T104, X-REV-018-T106, X-REV-018-T107, X-REV-018-T109, X-REV-018-T110, X-REV-018-T111 | Finish source-line UOM return, void, allowance race, loyalty and commission fractions including serial restoration |
| `REV-ACCEPT` | P1 · T3 | HELD | CHECK-ACCEPT, COMM-ACCEPT, LOY-ACCEPT, REV-DELIVER | Finish source-line UOM return, void, allowance race, loyalty and commission fractions including serial restoration |
