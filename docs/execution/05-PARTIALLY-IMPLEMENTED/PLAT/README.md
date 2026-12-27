# PLAT · طلبات منصات التوصيل

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/delivery/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `79e1156edabf22529011ac90d6edc89c2636fe99` · original 04 → Complete existing work · D2, T4 · milestone B · acceptance pending. Planning view.

## Boundary

Identify each external order permanently and settle the branch-specific commission exactly once.

0192 foundation and 023-S2 settings, branch permissions and clearing configuration. Manual order workflow incomplete.

023-S2 settings, branch availability, permissions and clearing selection imported. Reconcile manual intake, immutable snapshots, duplicate races, cancellation and GL. No live connector.

Historical evidence only · No scoped pass credited here.

Original source · [specs/023-delivery-platforms-p1/spec.md](../../../../specs/023-delivery-platforms-p1/spec.md) · [specs/023-delivery-platforms-p1/plan.md](../../../../specs/023-delivery-platforms-p1/plan.md) · [specs/023-delivery-platforms-p1/tasks.md](../../../../specs/023-delivery-platforms-p1/tasks.md)

Input packages · [DEL](../../04-DONE-UNTESTED/DEL/README.md) · [GL](../../04-DONE-UNTESTED/GL/README.md) · [REST](../../04-DONE-UNTESTED/REST/README.md)

Decision IDs · G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order, Migration sequence · Issues SPEC-001, DB-001 · Gates B1

## Work contract

Verify foundation first. Finish branch settings, manual intake, permanent duplicate prevention, pricing snapshot, commission clearing, cancellation, kitchen and GL proof. No live connector.

- إعداد المنصة والأسعار بالفرع وتسجيل المرجع يدوياً من موظف الطلبات مع حجب العمولة عن المطبخ
- /api/restaurant/delivery-platforms • /api/restaurant-orders • /api/reports/restaurant-delivery-platforms
- حفظ مرجع دائم وبيانات التسعير وربط المطبخ والعمولة وحساب التسوية. احتفظ بـ0192 المسجل ونسق أي إضافة منفصلة
- أدخل المرجع نفسه معاً من جهازين. حق واحد، لا تحصيل نقدي بديل، ورفض صريح للرد غير المدعوم. لا اتصال مباشر بالمنصة

Read before proposing writes · [drizzle/0192_restaurant_delivery_platforms.sql](../../../../drizzle/0192_restaurant_delivery_platforms.sql) · [drizzle/meta/0192_snapshot.json](../../../../drizzle/meta/0192_snapshot.json) · [drizzle/meta/_journal.json](../../../../drizzle/meta/_journal.json) · [src/lib/db/schema.ts](../../../../src/lib/db/schema.ts) · [src/lib/db/test-support/delivery-platform-fixture.ts](../../../../src/lib/db/test-support/delivery-platform-fixture.ts) · [src/lib/pos/delivery-platform.ts](../../../../src/lib/pos/delivery-platform.ts) · [src/lib/validation/helpers.ts](../../../../src/lib/validation/helpers.ts) · [src/lib/validation/schemas/delivery-platforms.ts](../../../../src/lib/validation/schemas/delivery-platforms.ts) · [src/lib/validation/schemas/sales.ts](../../../../src/lib/validation/schemas/sales.ts) · [docs/pospay/LOCK_ORDER.md](../../../pospay/LOCK_ORDER.md) · [messages/ar/accounting.json](../../../../messages/ar/accounting.json) · [messages/ar/settings.json](../../../../messages/ar/settings.json) · [messages/en/accounting.json](../../../../messages/en/accounting.json) · [messages/en/settings.json](../../../../messages/en/settings.json) · [specs/023-delivery-platforms-p1/plan.md](../../../../specs/023-delivery-platforms-p1/plan.md) · [src/__tests__/fixtures/tenant-isolation-allowlist.json](../../../../src/__tests__/fixtures/tenant-isolation-allowlist.json) · [src/app/api/accounting/settings/route.ts](../../../../src/app/api/accounting/settings/route.ts) · [src/app/api/activity-logs/route.ts](../../../../src/app/api/activity-logs/route.ts) · [src/app/api/document-activity/route.ts](../../../../src/app/api/document-activity/route.ts) · [src/app/api/restaurant/delivery-platforms/(id)/route.ts](../../../../src/app/api/restaurant/delivery-platforms/%5Bid%5D/route.ts) · [src/app/api/restaurant/delivery-platforms/available/route.ts](../../../../src/app/api/restaurant/delivery-platforms/available/route.ts) · [src/app/api/restaurant/delivery-platforms/route.ts](../../../../src/app/api/restaurant/delivery-platforms/route.ts) · [src/app/api/role-permissions/effective/route.ts](../../../../src/app/api/role-permissions/effective/route.ts) · [src/app/c/(slug)/accounting/settings/page.tsx](../../../../src/app/c/%5Bslug%5D/accounting/settings/page.tsx) · [src/app/c/(slug)/settings/page.tsx](../../../../src/app/c/%5Bslug%5D/settings/page.tsx) · [src/components/restaurant/DeliveryPlatformBranchTable.tsx](../../../../src/components/restaurant/DeliveryPlatformBranchTable.tsx) · [src/components/restaurant/DeliveryPlatformSettings.tsx](../../../../src/components/restaurant/DeliveryPlatformSettings.tsx) · [src/hooks/useEffectivePermissions.ts](../../../../src/hooks/useEffectivePermissions.ts) · [src/hooks/usePermission.ts](../../../../src/hooks/usePermission.ts) · [src/lib/branches/scope-coverage.ts](../../../../src/lib/branches/scope-coverage.ts) · [src/lib/pos/delivery-platform-access.ts](../../../../src/lib/pos/delivery-platform-access.ts) · [src/lib/pos/delivery-platform-settings.ts](../../../../src/lib/pos/delivery-platform-settings.ts) · [src/lib/validation/schemas/accounting.ts](../../../../src/lib/validation/schemas/accounting.ts) · [src/app/api/restaurant-orders/route.ts](../../../../src/app/api/restaurant-orders/route.ts) · [src/app/c/(slug)/restaurant/deliveries/page.tsx](../../../../src/app/c/%5Bslug%5D/restaurant/deliveries/page.tsx)

UI · [src/app/c/(slug)/restaurant/deliveries/page.tsx](../../../../src/app/c/%5Bslug%5D/restaurant/deliveries/page.tsx)

API · [src/app/api/restaurant-orders/route.ts](../../../../src/app/api/restaurant-orders/route.ts) · [src/app/api/accounting/settings/route.ts](../../../../src/app/api/accounting/settings/route.ts) · [src/app/api/activity-logs/route.ts](../../../../src/app/api/activity-logs/route.ts) · [src/app/api/document-activity/route.ts](../../../../src/app/api/document-activity/route.ts) · [src/app/api/restaurant/delivery-platforms/(id)/route.ts](../../../../src/app/api/restaurant/delivery-platforms/%5Bid%5D/route.ts) · [src/app/api/restaurant/delivery-platforms/available/route.ts](../../../../src/app/api/restaurant/delivery-platforms/available/route.ts) · [src/app/api/restaurant/delivery-platforms/route.ts](../../../../src/app/api/restaurant/delivery-platforms/route.ts) · [src/app/api/role-permissions/effective/route.ts](../../../../src/app/api/role-permissions/effective/route.ts)

Data · restaurant_orders, sales, restaurant_delivery_platforms, restaurant_delivery_platform_branches, restaurant_platform_financials, restaurant_platform_financial_lines · history 0192_restaurant_delivery_platforms. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · Sales commit, DDL and journal, Kitchen. Proposed paths are review leads only. Agree on task and exact write paths with the lead. Preserve caller compatibility, branch access and the original transaction lock order.

### Implementation sequence

Read the existing 0192 contract. Never reallocate its slot. Coordinate 023-S2 before editing. Authorize branch configuration, manual reference and channel price. Store immutable values at intake. Reject duplicate commercial rights, hide commission in kitchen, reconcile clearing, supported cancellation and refund refusal. No external adapter.

Where the cited specification is silent, deny new offline writes and seek an explicit scope decision before extending any endpoint, privilege or schema. Contract references are proposals until authorized. No blanket permission to create endpoints.

- [ ] Confirm the original clause, owner choices and missing delta with PM. Manual only. 0192 committed. Preserve handoff gate for 023-S2 and existing rounds.
- [ ] Independent author captures a failing boundary case from the scenario below.
- [ ] Pin permissions and request validation on server and client. Add required persistence only after PM sequencing. Use exact money and quantities, idempotent keys, rollback and safe errors.
- [ ] Connect the scoped UI and services, handling stale state, concurrent writers and offline retry or explicit refusal per contract. Verify foundation first. Finish branch settings, manual intake, permanent duplicate prevention, pricing snapshot, commission clearing, cancellation, kitchen and GL proof. No live connector.
- [ ] Submit exact revision, diff, migration and recovery implications, independent review, integration and rollback evidence.

Candidate receipts · src/app/api/__tests__/delivery-platform-permissions.pglite.test.ts ('passed', {'passed': 19}) · src/app/api/__tests__/delivery-platform-settings.pglite.test.ts ('passed', {'passed': 26}) · src/app/c/(slug)/accounting/__tests__/delivery-formatting.test.tsx ('passed', {'passed': 25}) · src/app/c/(slug)/accounting/settings/__tests__/checkbox-targets.test.tsx ('passed', {'passed': 1}) · src/components/restaurant/__tests__/DeliveryPlatformSettings.test.tsx ('passed', {'passed': 35}) · src/hooks/__tests__/useDeliveryPlatformAccess.test.tsx ('passed', {'passed': 9}) · src/lib/pos/__tests__/delivery-platform-access.test.ts ('passed', {'passed': 8})

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks.

Existing or adjacent suite leads · [src/lib/db/__tests__/delivery-platform-isolation.pglite.test.ts](../../../../src/lib/db/__tests__/delivery-platform-isolation.pglite.test.ts) · [src/lib/db/__tests__/delivery-platform-migration.pglite.test.ts](../../../../src/lib/db/__tests__/delivery-platform-migration.pglite.test.ts) · [src/lib/validation/schemas/__tests__/delivery-platforms.test.ts](../../../../src/lib/validation/schemas/__tests__/delivery-platforms.test.ts) · [src/app/api/__tests__/delivery-platform-permissions.pglite.test.ts](../../../../src/app/api/__tests__/delivery-platform-permissions.pglite.test.ts) · [src/app/api/__tests__/delivery-platform-settings.pglite.test.ts](../../../../src/app/api/__tests__/delivery-platform-settings.pglite.test.ts) · [src/app/c/(slug)/accounting/__tests__/delivery-formatting.test.tsx](../../../../src/app/c/%5Bslug%5D/accounting/__tests__/delivery-formatting.test.tsx) · [src/app/c/(slug)/accounting/settings/__tests__/checkbox-targets.test.tsx](../../../../src/app/c/%5Bslug%5D/accounting/settings/__tests__/checkbox-targets.test.tsx) · [src/components/restaurant/__tests__/DeliveryPlatformSettings.test.tsx](../../../../src/components/restaurant/__tests__/DeliveryPlatformSettings.test.tsx) · [src/hooks/__tests__/useDeliveryPlatformAccess.test.tsx](../../../../src/hooks/__tests__/useDeliveryPlatformAccess.test.tsx) · [src/lib/pos/__tests__/delivery-platform-access.test.ts](../../../../src/lib/pos/__tests__/delivery-platform-access.test.ts)

Missing proof · Focused platform migration, validation and tenant isolation suites only. End-to-end acceptance missing. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Enter the same external reference from two clients manually. Verify one entitlement, no cash fallback, commercial redaction and explicit refund refusal. No live adapter.
- [ ] Integration · Verify foundation first. Finish branch settings, manual intake, permanent duplicate prevention, pricing snapshot, commission clearing, cancellation, kitchen and GL proof. No live connector. Check inputs DEL, GL, REST against the same revision.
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

DoD · Verify foundation first. Finish branch settings, manual intake, permanent duplicate prevention, pricing snapshot, commission clearing, cancellation, kitchen and GL proof. No live connector. All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

- [ ] [023:AC-001](../../../../specs/023-delivery-platforms-p1/spec.md) · L59
- [ ] [023:AC-002](../../../../specs/023-delivery-platforms-p1/spec.md) · L60
- [ ] [023:AC-003](../../../../specs/023-delivery-platforms-p1/spec.md) · L61
- [ ] [023:AC-004](../../../../specs/023-delivery-platforms-p1/spec.md) · L62
- [ ] [023:AC-005](../../../../specs/023-delivery-platforms-p1/spec.md) · L63
- [ ] [023:AC-006](../../../../specs/023-delivery-platforms-p1/spec.md) · L64
- [ ] [023:AC-007](../../../../specs/023-delivery-platforms-p1/spec.md) · L65
- [ ] [023:AC-008](../../../../specs/023-delivery-platforms-p1/spec.md) · L66
- [ ] [023:AC-009](../../../../specs/023-delivery-platforms-p1/spec.md) · L79
- [ ] [023:AC-010](../../../../specs/023-delivery-platforms-p1/spec.md) · L80
- [ ] [023:AC-011](../../../../specs/023-delivery-platforms-p1/spec.md) · L81
- [ ] [023:AC-012](../../../../specs/023-delivery-platforms-p1/spec.md) · L82
- [ ] [023:AC-013](../../../../specs/023-delivery-platforms-p1/spec.md) · L83
- [ ] [023:AC-014](../../../../specs/023-delivery-platforms-p1/spec.md) · L84
- [ ] [023:AC-015](../../../../specs/023-delivery-platforms-p1/spec.md) · L85
- [ ] [023:AC-016](../../../../specs/023-delivery-platforms-p1/spec.md) · L86
- [ ] [023:AC-017](../../../../specs/023-delivery-platforms-p1/spec.md) · L87
- [ ] [023:AC-018](../../../../specs/023-delivery-platforms-p1/spec.md) · L88
- [ ] [023:AC-019](../../../../specs/023-delivery-platforms-p1/spec.md) · L89
- [ ] [023:AC-020](../../../../specs/023-delivery-platforms-p1/spec.md) · L90
- [ ] [023:AC-021](../../../../specs/023-delivery-platforms-p1/spec.md) · L103
- [ ] [023:AC-022](../../../../specs/023-delivery-platforms-p1/spec.md) · L104
- [ ] [023:AC-023](../../../../specs/023-delivery-platforms-p1/spec.md) · L105
- [ ] [023:AC-024](../../../../specs/023-delivery-platforms-p1/spec.md) · L106
- [ ] [023:AC-025](../../../../specs/023-delivery-platforms-p1/spec.md) · L107
- [ ] [023:AC-026](../../../../specs/023-delivery-platforms-p1/spec.md) · L108
- [ ] [023:AC-027](../../../../specs/023-delivery-platforms-p1/spec.md) · L109
- [ ] [023:AC-028](../../../../specs/023-delivery-platforms-p1/spec.md) · L110
- [ ] [023:AC-029](../../../../specs/023-delivery-platforms-p1/spec.md) · L111
- [ ] [023:AC-030](../../../../specs/023-delivery-platforms-p1/spec.md) · L112
- [ ] [023:AC-031](../../../../specs/023-delivery-platforms-p1/spec.md) · L127
- [ ] [023:AC-032](../../../../specs/023-delivery-platforms-p1/spec.md) · L128
- [ ] [023:AC-033](../../../../specs/023-delivery-platforms-p1/spec.md) · L129
- [ ] [023:AC-034](../../../../specs/023-delivery-platforms-p1/spec.md) · L130
- [ ] [023:AC-035](../../../../specs/023-delivery-platforms-p1/spec.md) · L131
- [ ] [023:AC-036](../../../../specs/023-delivery-platforms-p1/spec.md) · L132
- [ ] [023:AC-037](../../../../specs/023-delivery-platforms-p1/spec.md) · L133
- [ ] [023:AC-038](../../../../specs/023-delivery-platforms-p1/spec.md) · L134
- [ ] [023:AC-039](../../../../specs/023-delivery-platforms-p1/spec.md) · L135
- [ ] [023:AC-040](../../../../specs/023-delivery-platforms-p1/spec.md) · L136
- [ ] [023:AC-041](../../../../specs/023-delivery-platforms-p1/spec.md) · L151
- [ ] [023:AC-042](../../../../specs/023-delivery-platforms-p1/spec.md) · L152
- [ ] [023:AC-043](../../../../specs/023-delivery-platforms-p1/spec.md) · L153
- [ ] [023:AC-044](../../../../specs/023-delivery-platforms-p1/spec.md) · L154
- [ ] [023:AC-045](../../../../specs/023-delivery-platforms-p1/spec.md) · L155
- [ ] [023:AC-046](../../../../specs/023-delivery-platforms-p1/spec.md) · L156
- [ ] [023:AC-047](../../../../specs/023-delivery-platforms-p1/spec.md) · L157
- [ ] [023:AC-048](../../../../specs/023-delivery-platforms-p1/spec.md) · L158
- [ ] [023:AC-049](../../../../specs/023-delivery-platforms-p1/spec.md) · L159
- [ ] [023:AC-050](../../../../specs/023-delivery-platforms-p1/spec.md) · L160
- [ ] [023:AC-051](../../../../specs/023-delivery-platforms-p1/spec.md) · L174
- [ ] [023:AC-052](../../../../specs/023-delivery-platforms-p1/spec.md) · L175
- [ ] [023:AC-053](../../../../specs/023-delivery-platforms-p1/spec.md) · L176
- [ ] [023:AC-054](../../../../specs/023-delivery-platforms-p1/spec.md) · L177
- [ ] [023:AC-055](../../../../specs/023-delivery-platforms-p1/spec.md) · L178
- [ ] [023:AC-056](../../../../specs/023-delivery-platforms-p1/spec.md) · L179
- [ ] [023:AC-057](../../../../specs/023-delivery-platforms-p1/spec.md) · L180
- [ ] [023:AC-058](../../../../specs/023-delivery-platforms-p1/spec.md) · L181
- [ ] [023:AC-059](../../../../specs/023-delivery-platforms-p1/spec.md) · L182
- [ ] [023:AC-060](../../../../specs/023-delivery-platforms-p1/spec.md) · L183
- [ ] [023:AC-061](../../../../specs/023-delivery-platforms-p1/spec.md) · L184
- [ ] [023:AC-062](../../../../specs/023-delivery-platforms-p1/spec.md) · L185
- [ ] [023:AC-063](../../../../specs/023-delivery-platforms-p1/spec.md) · L198
- [ ] [023:AC-064](../../../../specs/023-delivery-platforms-p1/spec.md) · L199
- [ ] [023:AC-065](../../../../specs/023-delivery-platforms-p1/spec.md) · L200
- [ ] [023:AC-066](../../../../specs/023-delivery-platforms-p1/spec.md) · L201
- [ ] [023:AC-067](../../../../specs/023-delivery-platforms-p1/spec.md) · L202
- [ ] [023:AC-068](../../../../specs/023-delivery-platforms-p1/spec.md) · L203
- [ ] [023:AC-069](../../../../specs/023-delivery-platforms-p1/spec.md) · L204
- [ ] [023:AC-070](../../../../specs/023-delivery-platforms-p1/spec.md) · L205
- [ ] [023:AC-071](../../../../specs/023-delivery-platforms-p1/spec.md) · L206
- [ ] [023:AC-072](../../../../specs/023-delivery-platforms-p1/spec.md) · L207
- [ ] [023:AC-073](../../../../specs/023-delivery-platforms-p1/spec.md) · L208
- [ ] [023:AC-074](../../../../specs/023-delivery-platforms-p1/spec.md) · L224
- [ ] [023:AC-075](../../../../specs/023-delivery-platforms-p1/spec.md) · L225
- [ ] [023:AC-076](../../../../specs/023-delivery-platforms-p1/spec.md) · L226
- [ ] [023:AC-077](../../../../specs/023-delivery-platforms-p1/spec.md) · L227
- [ ] [023:AC-078](../../../../specs/023-delivery-platforms-p1/spec.md) · L228
- [ ] [023:AC-079](../../../../specs/023-delivery-platforms-p1/spec.md) · L229
- [ ] [023:AC-080](../../../../specs/023-delivery-platforms-p1/spec.md) · L67
- [ ] [023:AC-081](../../../../specs/023-delivery-platforms-p1/spec.md) · L68
- [ ] [023:AC-082](../../../../specs/023-delivery-platforms-p1/spec.md) · L69
- [ ] [023:AC-083](../../../../specs/023-delivery-platforms-p1/spec.md) · L91
- [ ] [023:AC-084](../../../../specs/023-delivery-platforms-p1/spec.md) · L92
- [ ] [023:AC-085](../../../../specs/023-delivery-platforms-p1/spec.md) · L93
- [ ] [023:AC-086](../../../../specs/023-delivery-platforms-p1/spec.md) · L113
- [ ] [023:AC-087](../../../../specs/023-delivery-platforms-p1/spec.md) · L114
- [ ] [023:AC-088](../../../../specs/023-delivery-platforms-p1/spec.md) · L115
- [ ] [023:AC-089](../../../../specs/023-delivery-platforms-p1/spec.md) · L116
- [ ] [023:AC-090](../../../../specs/023-delivery-platforms-p1/spec.md) · L117
- [ ] [023:AC-091](../../../../specs/023-delivery-platforms-p1/spec.md) · L137
- [ ] [023:AC-092](../../../../specs/023-delivery-platforms-p1/spec.md) · L138
- [ ] [023:AC-093](../../../../specs/023-delivery-platforms-p1/spec.md) · L139
- [ ] [023:AC-094](../../../../specs/023-delivery-platforms-p1/spec.md) · L161
- [ ] [023:AC-095](../../../../specs/023-delivery-platforms-p1/spec.md) · L162
- [ ] [023:AC-096](../../../../specs/023-delivery-platforms-p1/spec.md) · L163
- [ ] [023:AC-097](../../../../specs/023-delivery-platforms-p1/spec.md) · L164
- [ ] [023:AC-098](../../../../specs/023-delivery-platforms-p1/spec.md) · L186
- [ ] [023:AC-099](../../../../specs/023-delivery-platforms-p1/spec.md) · L187
- [ ] [023:AC-100](../../../../specs/023-delivery-platforms-p1/spec.md) · L188
- [ ] [023:AC-101](../../../../specs/023-delivery-platforms-p1/spec.md) · L209
- [ ] [023:AC-102](../../../../specs/023-delivery-platforms-p1/spec.md) · L210
- [ ] [023:AC-103](../../../../specs/023-delivery-platforms-p1/spec.md) · L211
- [ ] [023:AC-104](../../../../specs/023-delivery-platforms-p1/spec.md) · L212
- [ ] [023:AC-105](../../../../specs/023-delivery-platforms-p1/spec.md) · L213
- [ ] [023:AC-106](../../../../specs/023-delivery-platforms-p1/spec.md) · L214
- [ ] [023:AC-107](../../../../specs/023-delivery-platforms-p1/spec.md) · L230
- [ ] [023:AC-108](../../../../specs/023-delivery-platforms-p1/spec.md) · L231
- [ ] [023:AC-109](../../../../specs/023-delivery-platforms-p1/spec.md) · L232
- [ ] [023:AC-110](../../../../specs/023-delivery-platforms-p1/spec.md) · L233

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 77 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `X-PLAT-023-T001` | P1 · PM | BACKLOG | — | investigate · Phase 1 — Setup and integration inventory · 023:T001, 023:T002 |
| `X-PLAT-023-T003` | P1 · PM | BACKLOG | — | investigate · Phase 1 — Setup and integration inventory · 023:T003 |
| `PLAT-023-T004` | P0 · D2 | HELD | — | hold · Phase 1 — Setup and integration inventory · 023:T004 |
| `X-PLAT-023-T005` | P0 · D2 | HELD | — | hold · Phase 2 — Foundational schema, contracts and transaction discipline · 023:T005, 023:T006 |
| `X-PLAT-023-T007` | P0 · D2 | HELD | — | hold · Phase 2 — Foundational schema, contracts and transaction discipline · 023:T007, 023:T008 |
| `X-PLAT-023-T009` | P0 · D2 | HELD | — | hold · Phase 2 — Foundational schema, contracts and transaction discipline · 023:T009, 023:T010 |
| `X-PLAT-023-T011` | P0 · D2 | HELD | — | hold · Phase 2 — Foundational schema, contracts and transaction discipline · 023:T011 |
| `X-PLAT-023-T012` | P1 · PM | BACKLOG | — | investigate · Phase 2 — Foundational schema, contracts and transaction discipline · 023:T012 |
| `X-PLAT-023-T013` | P0 · D2 | HELD | — | hold · Phase 2 — Foundational schema, contracts and transaction discipline · 023:T013 |
| `PLAT-023-T014` | P1 · T4 | BACKLOG | — | test-design · Phase 3 — US1 Configure platforms and authority · 023:T014, 023:T015, 023:T016, 023:T017 |
| `X-PLAT-023-T024` | P1 · T4 | BACKLOG | — | test-design · Phase 4 — US2 Manual order identity and duplicate recovery · 023:T024, 023:T025, 023:T026, 023:T027 |
| `PLAT-023-T034` | P1 · T4 | BACKLOG | — | test-design · Phase 5 — US3 Selling prices, restaurant discounts, tax and commission · 023:T034, 023:T035, 023:T036 |
| `PLAT-023-T041` | P1 · T4 | BACKLOG | — | test-design · Phase 6 — US4 Kitchen, fulfilment and receipts · 023:T041, 023:T042, 023:T043, 023:T044 |
| `X-PLAT-023-T049` | P1 · T4 | BACKLOG | — | test-design · Phase 7 — US5 Platform collection, invoicing and inventory · 023:T049, 023:T050, 023:T051, 023:T052 |
| `X-PLAT-023-T061` | P1 · T4 | BACKLOG | — | test-design · Phase 8 — US6 Commercial reporting and accounting · 023:T061, 023:T062, 023:T063, 023:T064 |
| `X-PLAT-023-T065` | P1 · T4 | BACKLOG | — | test-design · Phase 8 — US6 Commercial reporting and accounting · 023:T065 |
| `X-PLAT-023-T073` | P1 · T4 | BACKLOG | — | test-design · Phase 9 — US7 Corrections, cancellation, refund, void and waste · 023:T073, 023:T074, 023:T075, 023:T076 |
| `PLAT-023-T087` | P0 · D2 | HELD | — | hold · Phase 9 — US7 Corrections, cancellation, refund, void and waste · 023:T087 |
| `X-PLAT-023-T088` | P1 · T4 | BACKLOG | — | test-design · Phase 10 — US8 Online-only operation and recovery · 023:T088, 023:T089, 023:T090, 023:T091 |
| `X-PLAT-023-T092` | P1 · T4 | BACKLOG | — | test-design · Phase 10 — US8 Online-only operation and recovery · 023:T092 |
| `PLAT-023-T097` | P0 · D2 | HELD | — | hold · Phase 10 — US8 Online-only operation and recovery · 023:T097 |
| `X-PLAT-023-T099` | P1 · T4 | BACKLOG | — | test-design · Phase 11 — Cross-cutting verification and release preparation · 023:T099, 023:T100, 023:T101, 023:T102 |
| `X-PLAT-023-T103` | P1 · T4 | BACKLOG | — | test-design · Phase 11 — Cross-cutting verification and release preparation · 023:T103 |
| `X-PLAT-023-T104` | P0 · D2 | HELD | — | hold · Phase 11 — Cross-cutting verification and release preparation · 023:T104, 023:T105 |
| `X-PLAT-023-T106` | P0 · T4 | HELD | — | hold · Phase 11 — Cross-cutting verification and release preparation · 023:T106 |
| `X-PLAT-023-T108` | P0 · D2 | HELD | — | hold · Phase 11 — Cross-cutting verification and release preparation · 023:T108, 023:T109 |
| `X-PLAT-023-T110` | P0 · PM | HELD | — | hold · Phase 11 — Cross-cutting verification and release preparation · 023:T110 |
| `PLAT-023-T112` | P0 · D2 | HELD | — | hold · Phase 11 — Cross-cutting verification and release preparation · 023:T112 |
| `REQ-PLAT-023-FR-007` | P1 · PM | BACKLOG | — | Resolve 023:FR-007, 023:FR-008, 023:FR-009, 023:FR-012, 023:FR-014, 023:FR-015 |
| `REQ-PLAT-023-FR-016` | P1 · PM | BACKLOG | — | Resolve 023:FR-016, 023:FR-018, 023:FR-020, 023:FR-022, 023:FR-024, 023:FR-026 |
| `REQ-PLAT-023-FR-028` | P1 · PM | BACKLOG | — | Resolve 023:FR-028, 023:FR-030, 023:FR-031, 023:FR-033, 023:FR-036, 023:FR-037 |
| `REQ-PLAT-023-FR-038` | P1 · PM | BACKLOG | — | Resolve 023:FR-038, 023:FR-039, 023:FR-042, 023:FR-048, 023:FR-050, 023:FR-052 |
| `REQ-PLAT-023-FR-053` | P1 · PM | BACKLOG | — | Resolve 023:FR-053, 023:FR-054, 023:FR-055, 023:FR-056, 023:FR-057, 023:FR-058 |
| `REQ-PLAT-023-FR-059` | P1 · PM | BACKLOG | — | Resolve 023:FR-059, 023:FR-060, 023:FR-061, 023:FR-062, 023:FR-063, 023:FR-064 |
| `REQ-PLAT-023-FR-066` | P1 · PM | BACKLOG | — | Resolve 023:FR-066, 023:FR-067, 023:FR-068, 023:FR-069, 023:FR-071, 023:FR-073 |
| `REQ-PLAT-023-FR-074` | P1 · PM | BACKLOG | — | Resolve 023:FR-074, 023:FR-075, 023:FR-077, 023:FR-079, 023:FR-080, 023:FR-081 |
| `REQ-PLAT-023-FR-082` | P1 · PM | BACKLOG | — | Resolve 023:FR-082, 023:FR-083, 023:FR-085, 023:FR-088, 023:FR-089, 023:FR-090 |
| `REQ-PLAT-023-FR-091` | P1 · PM | BACKLOG | — | Resolve 023:FR-091, 023:FR-092, 023:FR-094, 023:FR-095, 023:FR-096, 023:FR-100 |
| `REQ-PLAT-023-FR-102` | P1 · PM | BACKLOG | — | Resolve 023:FR-102, 023:FR-103, 023:FR-104, 023:FR-105, 023:FR-106, 023:FR-108 |
| `REQ-PLAT-023-FR-110` | P1 · PM | BACKLOG | — | Resolve 023:FR-110, 023:FR-111, 023:FR-112, 023:FR-113, 023:FR-114, 023:FR-115 |
| `REQ-PLAT-023-SC-001` | P1 · PM | BACKLOG | — | Resolve 023:SC-001, 023:SC-002, 023:SC-003, 023:SC-004, 023:SC-005, 023:SC-006 |
| `REQ-PLAT-023-SC-007` | P1 · PM | BACKLOG | — | Resolve 023:SC-007, 023:SC-008, 023:SC-009, 023:SC-010, 023:SC-011, 023:SC-012 |
| `PLAT-COVER` | P1 · T4 | BACKLOG | — | Establish missing direct test coverage for PLAT |
| `S-PLAT-023-T107` | P0 · D2 | HELD | — | hold · Phase 11 — Cross-cutting verification and release preparation · 023:T107 |
| `S-PLAT-023-T111` | P0 · D2 | HELD | — | hold · Phase 11 — Cross-cutting verification and release preparation · 023:T111 |
| `PM-SPEC-001` | P0 · PM | BACKLOG | — | 0192 and validation/refusal helpers landed. Branch configuration, manual intake, settlement and the supervised end-to-end path remain incomplete. |
| `PM-DB-001` | P0 · PM | BACKLOG | — | 0192 committed for PLAT, no live application inferred. 0193 unassigned at pin. Preserve 0188/0189 and use NNNN until PM assignment for QR. |
| `X-PLAT-023-T018` | P1 · D2 | HELD | PLAT-023-T014 | build · Phase 3 — US1 Configure platforms and authority · 023:T018, 023:T019 |
| `X-PLAT-023-T020` | P1 · D2 | HELD | PLAT-023-T014 | build · Phase 3 — US1 Configure platforms and authority · 023:T020, 023:T021 |
| `X-PLAT-023-T022` | P1 · D2 | HELD | PLAT-023-T014 | build · Phase 3 — US1 Configure platforms and authority · 023:T022, 023:T023 |
| `X-PLAT-023-T053` | P1 · T4 | BACKLOG | X-PLAT-023-T024 | test-design · Phase 7 — US5 Platform collection, invoicing and inventory · 023:T053, 023:T054 |
| `X-PLAT-023-T028` | P1 · D2 | HELD | X-PLAT-023-T018, X-PLAT-023-T020, X-PLAT-023-T022, X-PLAT-023-T024 | build · Phase 4 — US2 Manual order identity and duplicate recovery · 023:T028, 023:T029 |
| `X-PLAT-023-T030` | P1 · D2 | HELD | X-PLAT-023-T018, X-PLAT-023-T020, X-PLAT-023-T022, X-PLAT-023-T024 | build · Phase 4 — US2 Manual order identity and duplicate recovery · 023:T030, 023:T031 |
| `X-PLAT-023-T032` | P1 · D2 | HELD | X-PLAT-023-T018, X-PLAT-023-T020, X-PLAT-023-T022, X-PLAT-023-T024 | build · Phase 4 — US2 Manual order identity and duplicate recovery · 023:T032, 023:T033 |
| `X-PLAT-023-T077` | P1 · T4 | BACKLOG | X-PLAT-023-T053 | test-design · Phase 9 — US7 Corrections, cancellation, refund, void and waste · 023:T077, 023:T078, 023:T079 |
| `X-PLAT-023-T037` | P1 · D2 | HELD | PLAT-023-T034, X-PLAT-023-T028, X-PLAT-023-T030, X-PLAT-023-T032 | build · Phase 5 — US3 Selling prices, restaurant discounts, tax and commission · 023:T037, 023:T038 |
| `X-PLAT-023-T039` | P1 · D2 | HELD | PLAT-023-T034, X-PLAT-023-T028, X-PLAT-023-T030, X-PLAT-023-T032 | build · Phase 5 — US3 Selling prices, restaurant discounts, tax and commission · 023:T039, 023:T040 |
| `X-PLAT-023-T045` | P1 · D2 | HELD | PLAT-023-T041, X-PLAT-023-T037, X-PLAT-023-T039 | build · Phase 6 — US4 Kitchen, fulfilment and receipts · 023:T045, 023:T046 |
| `X-PLAT-023-T047` | P1 · D2 | HELD | PLAT-023-T041, X-PLAT-023-T037, X-PLAT-023-T039 | build · Phase 6 — US4 Kitchen, fulfilment and receipts · 023:T047, 023:T048 |
| `X-PLAT-023-T055` | P1 · D2 | HELD | X-PLAT-023-T045, X-PLAT-023-T047, X-PLAT-023-T049, X-PLAT-023-T053 | build · Phase 7 — US5 Platform collection, invoicing and inventory · 023:T055, 023:T056 |
| `X-PLAT-023-T057` | P1 · D2 | HELD | X-PLAT-023-T045, X-PLAT-023-T047, X-PLAT-023-T049, X-PLAT-023-T053 | gap-review · Phase 7 — US5 Platform collection, invoicing and inventory · 023:T057, 023:T058, 023:T059 |
| `X-PLAT-023-T060` | P1 · D2 | HELD | X-PLAT-023-T045, X-PLAT-023-T047, X-PLAT-023-T049, X-PLAT-023-T053 | build · Phase 7 — US5 Platform collection, invoicing and inventory · 023:T060 |
| `X-PLAT-023-T066` | P1 · D2 | HELD | X-PLAT-023-T055, X-PLAT-023-T057, X-PLAT-023-T060, X-PLAT-023-T061, X-PLAT-023-T065 | build · Phase 8 — US6 Commercial reporting and accounting · 023:T066 |
| `X-PLAT-023-T067` | P1 · D2 | HELD | X-PLAT-023-T055, X-PLAT-023-T057, X-PLAT-023-T060, X-PLAT-023-T061, X-PLAT-023-T065 | gap-review · Phase 8 — US6 Commercial reporting and accounting · 023:T067 |
| `X-PLAT-023-T068` | P1 · D2 | HELD | X-PLAT-023-T055, X-PLAT-023-T057, X-PLAT-023-T060, X-PLAT-023-T061, X-PLAT-023-T065 | build · Phase 8 — US6 Commercial reporting and accounting · 023:T068, 023:T069 |
| `X-PLAT-023-T070` | P1 · D2 | HELD | X-PLAT-023-T055, X-PLAT-023-T057, X-PLAT-023-T060, X-PLAT-023-T061, X-PLAT-023-T065 | build · Phase 8 — US6 Commercial reporting and accounting · 023:T070, 023:T071 |
| `X-PLAT-023-T072` | P1 · D2 | HELD | X-PLAT-023-T055, X-PLAT-023-T057, X-PLAT-023-T060, X-PLAT-023-T061, X-PLAT-023-T065 | gap-review · Phase 8 — US6 Commercial reporting and accounting · 023:T072 |
| `X-PLAT-023-T080` | P1 · D2 | HELD | X-PLAT-023-T066, X-PLAT-023-T067, X-PLAT-023-T068, X-PLAT-023-T070, X-PLAT-023-T072, X-PLAT-023-T073, X-PLAT-023-T077 | build · Phase 9 — US7 Corrections, cancellation, refund, void and waste · 023:T080, 023:T081 |
| `X-PLAT-023-T082` | P1 · D2 | HELD | X-PLAT-023-T066, X-PLAT-023-T067, X-PLAT-023-T068, X-PLAT-023-T070, X-PLAT-023-T072, X-PLAT-023-T073, X-PLAT-023-T077 | build · Phase 9 — US7 Corrections, cancellation, refund, void and waste · 023:T082, 023:T083 |
| `X-PLAT-023-T084` | P1 · D2 | HELD | X-PLAT-023-T066, X-PLAT-023-T067, X-PLAT-023-T068, X-PLAT-023-T070, X-PLAT-023-T072, X-PLAT-023-T073, X-PLAT-023-T077 | build · Phase 9 — US7 Corrections, cancellation, refund, void and waste · 023:T084, 023:T085 |
| `X-PLAT-023-T086` | P1 · D2 | HELD | X-PLAT-023-T066, X-PLAT-023-T067, X-PLAT-023-T068, X-PLAT-023-T070, X-PLAT-023-T072, X-PLAT-023-T073, X-PLAT-023-T077 | build · Phase 9 — US7 Corrections, cancellation, refund, void and waste · 023:T086 |
| `X-PLAT-023-T093` | P1 · D2 | HELD | X-PLAT-023-T080, X-PLAT-023-T082, X-PLAT-023-T084, X-PLAT-023-T086, X-PLAT-023-T088, X-PLAT-023-T092 | build · Phase 10 — US8 Online-only operation and recovery · 023:T093, 023:T094 |
| `X-PLAT-023-T095` | P1 · D2 | HELD | X-PLAT-023-T080, X-PLAT-023-T082, X-PLAT-023-T084, X-PLAT-023-T086, X-PLAT-023-T088, X-PLAT-023-T092 | gap-review · Phase 10 — US8 Online-only operation and recovery · 023:T095, 023:T096 |
| `X-PLAT-023-T098` | P1 · D2 | HELD | X-PLAT-023-T080, X-PLAT-023-T082, X-PLAT-023-T084, X-PLAT-023-T086, X-PLAT-023-T088, X-PLAT-023-T092 | build · Phase 10 — US8 Online-only operation and recovery · 023:T098 |
| `PLAT-DELIVER` | P1 · D2 | HELD | DEL-ACCEPT, GL-ACCEPT, PLAT-023-T004, PLAT-023-T014, PLAT-023-T034, PLAT-023-T041, PLAT-023-T087, PLAT-023-T097, PLAT-023-T112, PLAT-COVER, REQ-PLAT-023-FR-007, REQ-PLAT-023-FR-016, REQ-PLAT-023-FR-028, REQ-PLAT-023-FR-038, REQ-PLAT-023-FR-053, REQ-PLAT-023-FR-059, REQ-PLAT-023-FR-066, REQ-PLAT-023-FR-074, REQ-PLAT-023-FR-082, REQ-PLAT-023-FR-091, REQ-PLAT-023-FR-102, REQ-PLAT-023-FR-110, REQ-PLAT-023-SC-001, REQ-PLAT-023-SC-007, REST-ACCEPT, X-PLAT-023-T001, X-PLAT-023-T003, X-PLAT-023-T005, X-PLAT-023-T007, X-PLAT-023-T009, X-PLAT-023-T011, X-PLAT-023-T012, X-PLAT-023-T013, X-PLAT-023-T018, X-PLAT-023-T020, X-PLAT-023-T022, X-PLAT-023-T024, X-PLAT-023-T028, X-PLAT-023-T030, X-PLAT-023-T032, X-PLAT-023-T037, X-PLAT-023-T039, X-PLAT-023-T045, X-PLAT-023-T047, X-PLAT-023-T049, X-PLAT-023-T053, X-PLAT-023-T055, X-PLAT-023-T057, X-PLAT-023-T060, X-PLAT-023-T061, X-PLAT-023-T065, X-PLAT-023-T066, X-PLAT-023-T067, X-PLAT-023-T068, X-PLAT-023-T070, X-PLAT-023-T072, X-PLAT-023-T073, X-PLAT-023-T077, X-PLAT-023-T080, X-PLAT-023-T082, X-PLAT-023-T084, X-PLAT-023-T086, X-PLAT-023-T088, X-PLAT-023-T092, X-PLAT-023-T093, X-PLAT-023-T095, X-PLAT-023-T098, X-PLAT-023-T099, X-PLAT-023-T103, X-PLAT-023-T104, X-PLAT-023-T106, S-PLAT-023-T107, X-PLAT-023-T108, X-PLAT-023-T110, S-PLAT-023-T111 | Verify foundation first. Finish branch settings, manual intake, permanent duplicate prevention, pricing snapshot, commission clearing, cancellation, kitchen and GL proof. No live connector. |
| `PLAT-ACCEPT` | P1 · T4 | HELD | DEL-ACCEPT, GL-ACCEPT, PLAT-DELIVER, REST-ACCEPT | Verify foundation first. Finish branch settings, manual intake, permanent duplicate prevention, pricing snapshot, commission clearing, cancellation, kitchen and GL proof. No live connector. |
| `PM-B1` | P0 · PM | HELD | PLAT-ACCEPT, PM-DB-001, PM-SPEC-001 | PLAT · Manual delivery intake |
