# PROD · الإنتاج والخامات

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/production/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `6ab399e143d1f5a3d0221fd940b2cd7f77fa3851` · original 04 → New development · D2, T4 · milestone B · acceptance pending. No admission.

## Boundary

Separate draft planning from stock movement, yield approval and service-material disposition.

Recipe definitions do not implement controlled production posting

No direct product delta identified. Carry prior provisional classification, no new acceptance.

Historical evidence only · No scoped pass credited here.

Original source · [specs/029-production-service-materials/spec.md](../../../../specs/029-production-service-materials/spec.md) · [specs/029-production-service-materials/plan.md](../../../../specs/029-production-service-materials/plan.md) · [specs/029-production-service-materials/tasks.md](../../../../specs/029-production-service-materials/tasks.md)

Input packages · [BATCH](../../05-PARTIALLY-IMPLEMENTED/BATCH/README.md) · [FIFO](../FIFO/README.md) · [LEDGER](../LEDGER/README.md)

Decision IDs · 029:Q7, 029:Q8, 029:Salon Interruption, G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order, 035:refresh, Migration sequence, Phase 6 prerequisites · Issues — · Gates B4

## Work contract

Implement production yield, component movements, service consumption and source-linked reversal

- أمر إنتاج ونتيجة فعلية وصرف مواد الخدمة بموافقة المسؤول
- /api/production-orders • /api/production-orders/(id)/reverse • /api/service-materials/(kind)/(id)
- ربط الوصفة بالحجز والصرف والناتج والدفعة والتكلفة في معاملة قابلة للعكس. حصر الإذن بالموقع
- عند العجز وفق Q7 خيار 2 احجز المتاح وسجل النقص. اختبر توقف العملية ومنع تكرار الناتج ومطابقة الاستهلاك الفعلي

Read before proposing writes · [drizzle/0043_recipes_and_waste.sql](../../../../drizzle/0043_recipes_and_waste.sql) · [src/app/api/recipes/(id)/ingredients/(ingredientId)/route.ts](../../../../src/app/api/recipes/%5Bid%5D/ingredients/%5BingredientId%5D/route.ts) · [src/app/api/recipes/(id)/ingredients/route.ts](../../../../src/app/api/recipes/%5Bid%5D/ingredients/route.ts) · [src/app/api/recipes/(id)/route.ts](../../../../src/app/api/recipes/%5Bid%5D/route.ts) · [src/app/api/recipes/route.ts](../../../../src/app/api/recipes/route.ts) · [src/app/c/(slug)/restaurant/recipes/(id)/page.tsx](../../../../src/app/c/%5Bslug%5D/restaurant/recipes/%5Bid%5D/page.tsx) · [src/app/c/(slug)/restaurant/recipes/page.tsx](../../../../src/app/c/%5Bslug%5D/restaurant/recipes/page.tsx) · [src/lib/recipes/cost.ts](../../../../src/lib/recipes/cost.ts) · [src/lib/recipes/ingredients.ts](../../../../src/lib/recipes/ingredients.ts) · [src/lib/recipes/test-support/screen-requests.ts](../../../../src/lib/recipes/test-support/screen-requests.ts)

UI · [src/app/c/(slug)/restaurant/recipes/page.tsx](../../../../src/app/c/%5Bslug%5D/restaurant/recipes/page.tsx) · [src/app/c/(slug)/restaurant/recipes/(id)/page.tsx](../../../../src/app/c/%5Bslug%5D/restaurant/recipes/%5Bid%5D/page.tsx)

API · [src/app/api/recipes/route.ts](../../../../src/app/api/recipes/route.ts) · [src/app/api/recipes/(id)/route.ts](../../../../src/app/api/recipes/%5Bid%5D/route.ts) · [src/app/api/recipes/(id)/ingredients/route.ts](../../../../src/app/api/recipes/%5Bid%5D/ingredients/route.ts) · [src/app/api/recipes/(id)/ingredients/(ingredientId)/route.ts](../../../../src/app/api/recipes/%5Bid%5D/ingredients/%5BingredientId%5D/route.ts)

Data · recipe_ingredients, recipes, stock_movements · history 0043_recipes_and_waste. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · DDL and journal, Stock and holds. Proposed paths are review leads only. No write is permitted until a named task, exact file allowlist and lease are approved. Preserve caller compatibility, branch access and the original transaction lock order.

### Implementation sequence

Validate recipe, conversion and approved consumption quantities. Post component issues and finished output consistently under shared stock locks. Respect 029 Q7/Q8 and interruption decisions. Replay without duplicate output. Reconcile shortage, reversal, cost and resulting inventory.

Where the cited specification is silent, deny new offline writes and seek an explicit scope decision before extending any endpoint, privilege or schema. Contract references are proposals until authorized. No blanket permission to create endpoints.

- [ ] Confirm the original clause, owner choices and missing delta with PM. Apply 029 Q7, Q8 and interruption choices. Preserve deficit and one-time disposition.
- [ ] Independent author captures a failing boundary case from the scenario below.
- [ ] Pin permissions and request validation on server and client. Add required persistence only after PM sequencing. Use exact money and quantities, idempotent keys, rollback and safe errors.
- [ ] Connect the scoped UI and services, handling stale state, concurrent writers and offline retry or explicit refusal per contract. Implement production yield, component movements, service consumption and source-linked reversal
- [ ] Submit exact revision, diff, migration and recovery implications, independent review, integration and rollback evidence.

Candidate receipts · No direct candidate receipt linked.

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks.

Existing or adjacent suite leads · [src/lib/recipes/__tests__/cost.test.ts](../../../../src/lib/recipes/__tests__/cost.test.ts) · [src/lib/uom/__tests__/recipes.pglite.test.ts](../../../../src/lib/uom/__tests__/recipes.pglite.test.ts) · [src/app/api/__tests__/recipes-get-tenant.pglite.test.ts](../../../../src/app/api/__tests__/recipes-get-tenant.pglite.test.ts) · [src/app/api/__tests__/recipes-tenant-isolation.pglite.test.ts](../../../../src/app/api/__tests__/recipes-tenant-isolation.pglite.test.ts) · [src/app/api/__tests__/recipes-ingredients-screen.pglite.test.ts](../../../../src/app/api/__tests__/recipes-ingredients-screen.pglite.test.ts) · [src/app/c/(slug)/restaurant/recipes/(id)/__tests__/recipe-cost.test.tsx](../../../../src/app/c/%5Bslug%5D/restaurant/recipes/%5Bid%5D/__tests__/recipe-cost.test.tsx) · [src/app/c/(slug)/restaurant/recipes/(id)/__tests__/cost-preview.test.tsx](../../../../src/app/c/%5Bslug%5D/restaurant/recipes/%5Bid%5D/__tests__/cost-preview.test.tsx)

Missing proof · No verified end-to-end suite for new capability. Existing links concern legacy or adjacent paths. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Confirm a shortage under Q7 option 2. Reserve only available units and record the deficit. Compare actual service use, interruption and one atomic production yield.
- [ ] Integration · Implement production yield, component movements, service consumption and source-linked reversal Check inputs BATCH, FIFO, LEDGER against the same revision.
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

DoD · Implement production yield, component movements, service consumption and source-linked reversal All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

- [ ] [029:AC-001](../../../../specs/029-production-service-materials/spec.md) · L143
- [ ] [029:AC-002](../../../../specs/029-production-service-materials/spec.md) · L144
- [ ] [029:AC-003](../../../../specs/029-production-service-materials/spec.md) · L145
- [ ] [029:AC-004](../../../../specs/029-production-service-materials/spec.md) · L146
- [ ] [029:AC-005](../../../../specs/029-production-service-materials/spec.md) · L152
- [ ] [029:AC-006](../../../../specs/029-production-service-materials/spec.md) · L153
- [ ] [029:AC-007](../../../../specs/029-production-service-materials/spec.md) · L154
- [ ] [029:AC-008](../../../../specs/029-production-service-materials/spec.md) · L161
- [ ] [029:AC-009](../../../../specs/029-production-service-materials/spec.md) · L162
- [ ] [029:AC-010](../../../../specs/029-production-service-materials/spec.md) · L169
- [ ] [029:AC-011](../../../../specs/029-production-service-materials/spec.md) · L170
- [ ] [029:AC-012](../../../../specs/029-production-service-materials/spec.md) · L171
- [ ] [029:AC-013](../../../../specs/029-production-service-materials/spec.md) · L177
- [ ] [029:AC-014](../../../../specs/029-production-service-materials/spec.md) · L178
- [ ] [029:AC-015](../../../../specs/029-production-service-materials/spec.md) · L179
- [ ] [029:AC-016](../../../../specs/029-production-service-materials/spec.md) · L186
- [ ] [029:AC-017](../../../../specs/029-production-service-materials/spec.md) · L187
- [ ] [029:AC-018](../../../../specs/029-production-service-materials/spec.md) · L194
- [ ] [029:AC-019](../../../../specs/029-production-service-materials/spec.md) · L195
- [ ] [029:AC-020](../../../../specs/029-production-service-materials/spec.md) · L201
- [ ] [029:AC-021](../../../../specs/029-production-service-materials/spec.md) · L202
- [ ] [029:AC-022](../../../../specs/029-production-service-materials/spec.md) · L208
- [ ] [029:AC-023](../../../../specs/029-production-service-materials/spec.md) · L209
- [ ] [029:AC-024](../../../../specs/029-production-service-materials/spec.md) · L218
- [ ] [029:AC-025](../../../../specs/029-production-service-materials/spec.md) · L219
- [ ] [029:AC-026](../../../../specs/029-production-service-materials/spec.md) · L220
- [ ] [029:AC-027](../../../../specs/029-production-service-materials/spec.md) · L221
- [ ] [029:AC-028](../../../../specs/029-production-service-materials/spec.md) · L227
- [ ] [029:AC-029](../../../../specs/029-production-service-materials/spec.md) · L228
- [ ] [029:AC-030](../../../../specs/029-production-service-materials/spec.md) · L235
- [ ] [029:AC-031](../../../../specs/029-production-service-materials/spec.md) · L236
- [ ] [029:AC-032](../../../../specs/029-production-service-materials/spec.md) · L237
- [ ] [029:AC-033](../../../../specs/029-production-service-materials/spec.md) · L245
- [ ] [029:AC-034](../../../../specs/029-production-service-materials/spec.md) · L246
- [ ] [029:AC-035](../../../../specs/029-production-service-materials/spec.md) · L252
- [ ] [029:AC-036](../../../../specs/029-production-service-materials/spec.md) · L253
- [ ] [029:AC-037](../../../../specs/029-production-service-materials/spec.md) · L254
- [ ] [029:AC-038](../../../../specs/029-production-service-materials/spec.md) · L262
- [ ] [029:AC-039](../../../../specs/029-production-service-materials/spec.md) · L263
- [ ] [029:AC-040](../../../../specs/029-production-service-materials/spec.md) · L264
- [ ] [029:AC-041](../../../../specs/029-production-service-materials/spec.md) · L270
- [ ] [029:AC-042](../../../../specs/029-production-service-materials/spec.md) · L271
- [ ] [029:AC-043](../../../../specs/029-production-service-materials/spec.md) · L272
- [ ] [029:AC-044](../../../../specs/029-production-service-materials/spec.md) · L278
- [ ] [029:AC-045](../../../../specs/029-production-service-materials/spec.md) · L279
- [ ] [029:AC-046](../../../../specs/029-production-service-materials/spec.md) · L280
- [ ] [029:AC-047](../../../../specs/029-production-service-materials/spec.md) · L288
- [ ] [029:AC-048](../../../../specs/029-production-service-materials/spec.md) · L289
- [ ] [029:AC-049](../../../../specs/029-production-service-materials/spec.md) · L290
- [ ] [029:AC-050](../../../../specs/029-production-service-materials/spec.md) · L297
- [ ] [029:AC-051](../../../../specs/029-production-service-materials/spec.md) · L298
- [ ] [029:AC-052](../../../../specs/029-production-service-materials/spec.md) · L299
- [ ] [029:AC-053](../../../../specs/029-production-service-materials/spec.md) · L300
- [ ] [029:AC-054](../../../../specs/029-production-service-materials/spec.md) · L308
- [ ] [029:AC-055](../../../../specs/029-production-service-materials/spec.md) · L309
- [ ] [029:AC-056](../../../../specs/029-production-service-materials/spec.md) · L310
- [ ] [029:AC-057](../../../../specs/029-production-service-materials/spec.md) · L316
- [ ] [029:AC-058](../../../../specs/029-production-service-materials/spec.md) · L317
- [ ] [029:AC-059](../../../../specs/029-production-service-materials/spec.md) · L325
- [ ] [029:AC-060](../../../../specs/029-production-service-materials/spec.md) · L326
- [ ] [029:AC-061](../../../../specs/029-production-service-materials/spec.md) · L327
- [ ] [029:AC-062](../../../../specs/029-production-service-materials/spec.md) · L335
- [ ] [029:AC-063](../../../../specs/029-production-service-materials/spec.md) · L336
- [ ] [029:AC-064](../../../../specs/029-production-service-materials/spec.md) · L60
- [ ] [029:AC-065](../../../../specs/029-production-service-materials/spec.md) · L73
- [ ] [029:AC-066](../../../../specs/029-production-service-materials/spec.md) · L86
- [ ] [029:AC-067](../../../../specs/029-production-service-materials/spec.md) · L99
- [ ] [029:AC-068](../../../../specs/029-production-service-materials/spec.md) · L112
- [ ] [029:AC-069](../../../../specs/029-production-service-materials/spec.md) · L125
- [ ] [029:AC-070](../../../../specs/029-production-service-materials/spec.md) · L155
- [ ] [029:AC-071](../../../../specs/029-production-service-materials/spec.md) · L163
- [ ] [029:AC-072](../../../../specs/029-production-service-materials/spec.md) · L210
- [ ] [029:AC-073](../../../../specs/029-production-service-materials/spec.md) · L211
- [ ] [029:AC-074](../../../../specs/029-production-service-materials/spec.md) · L212
- [ ] [029:AC-075](../../../../specs/029-production-service-materials/spec.md) · L229
- [ ] [029:AC-076](../../../../specs/029-production-service-materials/spec.md) · L188
- [ ] [029:AC-077](../../../../specs/029-production-service-materials/spec.md) · L180
- [ ] [029:AC-078](../../../../specs/029-production-service-materials/spec.md) · L238
- [ ] [029:AC-079](../../../../specs/029-production-service-materials/spec.md) · L239
- [ ] [029:AC-080](../../../../specs/029-production-service-materials/spec.md) · L255
- [ ] [029:AC-081](../../../../specs/029-production-service-materials/spec.md) · L256
- [ ] [029:AC-082](../../../../specs/029-production-service-materials/spec.md) · L281
- [ ] [029:AC-083](../../../../specs/029-production-service-materials/spec.md) · L282
- [ ] [029:AC-084](../../../../specs/029-production-service-materials/spec.md) · L328
- [ ] [029:AC-085](../../../../specs/029-production-service-materials/spec.md) · L329
- [ ] [029:AC-086](../../../../specs/029-production-service-materials/spec.md) · L301
- [ ] [029:AC-087](../../../../specs/029-production-service-materials/spec.md) · L302
- [ ] [029:AC-088](../../../../specs/029-production-service-materials/spec.md) · L318
- [ ] [029:AC-089](../../../../specs/029-production-service-materials/spec.md) · L319
- [ ] [029:AC-090](../../../../specs/029-production-service-materials/spec.md) · L291

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 37 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `PROD-029-T001` | P2 · PM | HELD | — | hold · Phase 1 — Setup · 029:T001 |
| `S-PROD-029-T002` | P2 · D2 | HELD | — | hold · Phase 1 — Setup · 029:T002 |
| `PROD-029-T044` | P2 · T4 | BACKLOG | — | test-design · Phase 9 — Polish and cross-cutting checks · 029:T044 |
| `PROD-029-T009` | P2 · T4 | BACKLOG | — | test-design · Phase 3 — US1 — One sale source (P1, MVP) · 029:T009, 029:T010 |
| `PROD-029-T014` | P2 · T4 | BACKLOG | — | test-design · Phase 4 — US2 — Atomic production (P1) · 029:T014, 029:T015, 029:T016, 029:T017 |
| `PROD-029-T022` | P2 · T4 | BACKLOG | — | test-design · Phase 5 — US4 — Confirm and release (P1) · 029:T022, 029:T023, 029:T024 |
| `PROD-029-T029` | P2 · T4 | BACKLOG | — | test-design · Phase 6 — US5 — Complete once (P1) · 029:T029, 029:T030 |
| `PROD-029-T034` | P2 · T4 | BACKLOG | — | test-design · Phase 7 — US3 — Reverse a run (P2) · 029:T034, 029:T035 |
| `PROD-029-T038` | P2 · T4 | BACKLOG | — | test-design · Phase 8 — US6 — Recover or reclassify (P2) · 029:T038, 029:T039, 029:T040 |
| `REQ-PROD-029-FR-004` | P1 · PM | BACKLOG | — | Resolve 029:FR-004 |
| `REQ-PROD-029-FR-006` | P1 · PM | BACKLOG | — | Resolve 029:FR-006, 029:FR-007, 029:FR-010, 029:FR-013, 029:FR-017, 029:FR-018 |
| `REQ-PROD-029-FR-020` | P1 · PM | BACKLOG | — | Resolve 029:FR-020, 029:FR-021, 029:FR-022, 029:SC-001, 029:SC-002, 029:SC-003 |
| `REQ-PROD-029-SC-004` | P1 · PM | BACKLOG | — | Resolve 029:SC-004, 029:SC-005, 029:SC-006 |
| `PROD-029-T003` | P2 · T4 | HELD | PROD-029-T001, S-PROD-029-T002 | test-design · Phase 2 — Foundational work · 029:T003, 029:T004 |
| `X-PROD-029-T005` | P2 · D2 | HELD | PROD-029-T003, PROD-029-T044, PROD-029-T001 | build · Phase 2 — Foundational work · 029:T005 |
| `X-PROD-029-T006` | P2 · D2 | HELD | PROD-029-T003, PROD-029-T044, X-PROD-029-T005, PROD-029-T001 | gap-review · Phase 2 — Foundational work · 029:T006 |
| `X-PROD-029-T007` | P2 · D2 | HELD | PROD-029-T003, PROD-029-T044, X-PROD-029-T006, PROD-029-T001 | build · Phase 2 — Foundational work · 029:T007 |
| `X-PROD-029-T008` | P2 · D2 | HELD | PROD-029-T003, PROD-029-T044, X-PROD-029-T006, PROD-029-T001 | gap-review · Phase 2 — Foundational work · 029:T008 |
| `X-PROD-029-T011` | P2 · D2 | HELD | PROD-029-T009, X-PROD-029-T005, X-PROD-029-T006, X-PROD-029-T007, X-PROD-029-T008, PROD-029-T001 | build · Phase 3 — US1 — One sale source (P1, MVP) · 029:T011, 029:T012 |
| `X-PROD-029-T013` | P2 · D2 | HELD | PROD-029-T009, X-PROD-029-T005, X-PROD-029-T006, X-PROD-029-T007, X-PROD-029-T008, PROD-029-T001 | build · Phase 3 — US1 — One sale source (P1, MVP) · 029:T013 |
| `X-PROD-029-T018` | P2 · D2 | HELD | PROD-029-T014, X-PROD-029-T011, X-PROD-029-T013, PROD-029-T001 | build · Phase 4 — US2 — Atomic production (P1) · 029:T018, 029:T019 |
| `X-PROD-029-T020` | P2 · D2 | HELD | PROD-029-T014, X-PROD-029-T011, X-PROD-029-T013, PROD-029-T001 | build · Phase 4 — US2 — Atomic production (P1) · 029:T020, 029:T021 |
| `X-PROD-029-T025` | P2 · D2 | HELD | PROD-029-T022, X-PROD-029-T018, X-PROD-029-T020, PROD-029-T001 | build · Phase 5 — US4 — Confirm and release (P1) · 029:T025, 029:T026 |
| `X-PROD-029-T027` | P2 · D2 | HELD | PROD-029-T022, X-PROD-029-T018, X-PROD-029-T020, PROD-029-T001 | build · Phase 5 — US4 — Confirm and release (P1) · 029:T027 |
| `X-PROD-029-T028` | P2 · D2 | HELD | PROD-029-T022, X-PROD-029-T018, X-PROD-029-T020, PROD-029-T001 | gap-review · Phase 5 — US4 — Confirm and release (P1) · 029:T028 |
| `X-PROD-029-T031` | P2 · D2 | HELD | PROD-029-T029, X-PROD-029-T025, X-PROD-029-T027, X-PROD-029-T028, PROD-029-T001 | build · Phase 6 — US5 — Complete once (P1) · 029:T031 |
| `X-PROD-029-T032` | P2 · D2 | HELD | PROD-029-T029, X-PROD-029-T025, X-PROD-029-T027, X-PROD-029-T028, PROD-029-T001 | gap-review · Phase 6 — US5 — Complete once (P1) · 029:T032 |
| `X-PROD-029-T033` | P2 · D2 | HELD | PROD-029-T029, X-PROD-029-T025, X-PROD-029-T027, X-PROD-029-T028, PROD-029-T001 | build · Phase 6 — US5 — Complete once (P1) · 029:T033 |
| `X-PROD-029-T036` | P2 · D2 | HELD | PROD-029-T034, X-PROD-029-T031, X-PROD-029-T032, X-PROD-029-T033, PROD-029-T001 | build · Phase 7 — US3 — Reverse a run (P2) · 029:T036, 029:T037 |
| `X-PROD-029-T041` | P2 · D2 | HELD | PROD-029-T038, X-PROD-029-T036, PROD-029-T001 | build · Phase 8 — US6 — Recover or reclassify (P2) · 029:T041 |
| `X-PROD-029-T042` | P2 · D2 | HELD | PROD-029-T038, X-PROD-029-T036, PROD-029-T001 | gap-review · Phase 8 — US6 — Recover or reclassify (P2) · 029:T042 |
| `X-PROD-029-T043` | P2 · D2 | HELD | PROD-029-T038, X-PROD-029-T036, PROD-029-T001 | build · Phase 8 — US6 — Recover or reclassify (P2) · 029:T043 |
| `PROD-029-T045` | P2 · D2 | HELD | PROD-029-T003, PROD-029-T044, X-PROD-029-T041, X-PROD-029-T042, X-PROD-029-T043, PROD-029-T001 | gap-review · Phase 9 — Polish and cross-cutting checks · 029:T045 |
| `PROD-029-T046` | P2 · T4 | HELD | X-PROD-029-T041, X-PROD-029-T042, X-PROD-029-T043, PROD-029-T044, PROD-029-T045 | hold · Phase 9 — Polish and cross-cutting checks · 029:T046 |
| `S-PROD-029-T047` | P2 · PM | HELD | PROD-029-T046 | hold · Phase 9 — Polish and cross-cutting checks · 029:T047 |
| `PROD-DELIVER` | P2 · D2 | HELD | BATCH-ACCEPT, FIFO-ACCEPT, LEDGER-ACCEPT, PROD-029-T001, S-PROD-029-T002, PROD-029-T003, PROD-029-T009, PROD-029-T014, PROD-029-T022, PROD-029-T029, PROD-029-T034, PROD-029-T038, PROD-029-T044, PROD-029-T045, PROD-029-T046, S-PROD-029-T047, REQ-PROD-029-FR-004, REQ-PROD-029-FR-006, REQ-PROD-029-FR-020, REQ-PROD-029-SC-004, X-PROD-029-T005, X-PROD-029-T006, X-PROD-029-T007, X-PROD-029-T008, X-PROD-029-T011, X-PROD-029-T013, X-PROD-029-T018, X-PROD-029-T020, X-PROD-029-T025, X-PROD-029-T027, X-PROD-029-T028, X-PROD-029-T031, X-PROD-029-T032, X-PROD-029-T033, X-PROD-029-T036, X-PROD-029-T041, X-PROD-029-T042, X-PROD-029-T043 | Implement production yield, component movements, service consumption and source-linked reversal |
| `PROD-ACCEPT` | P2 · T4 | HELD | BATCH-ACCEPT, FIFO-ACCEPT, LEDGER-ACCEPT, PROD-DELIVER, FEE-ACCEPT | Implement production yield, component movements, service consumption and source-linked reversal |
