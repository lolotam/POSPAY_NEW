# DEL · التوصيل

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/delivery/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `6ab399e143d1f5a3d0221fd940b2cd7f77fa3851` · original 02 → Existing workflows · T2 · milestone A · acceptance pending. No admission.

## Boundary

Quote delivery by branch, time and area while keeping ordinary and external settlement distinct.

Area quotes, hours, fees and order history

No direct product delta identified. Carry prior provisional classification, no new acceptance.

Historical evidence only · No scoped pass credited here.

Original source · [specs/020-delivery-zones-hours/spec.md](../../../../specs/020-delivery-zones-hours/spec.md) · [specs/020-delivery-zones-hours/plan.md](../../../../specs/020-delivery-zones-hours/plan.md) · [specs/020-delivery-zones-hours/tasks.md](../../../../specs/020-delivery-zones-hours/tasks.md)

Input packages · [REST](../REST/README.md) · [FEE](../FEE/README.md)

Decision IDs · G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order · Issues — · Gates B8

## Work contract

Repeat both time zones, real independent order races, fee reporting and cashier walk



Read before proposing writes · [drizzle/0042_restaurant_delivery.sql](../../../../drizzle/0042_restaurant_delivery.sql) · [drizzle/0177_sales_delivery_fee_charged.sql](../../../../drizzle/0177_sales_delivery_fee_charged.sql) · [drizzle/0179_restaurant_delivery_split.sql](../../../../drizzle/0179_restaurant_delivery_split.sql) · [drizzle/0187_restaurant_delivery_zones_hours.sql](../../../../drizzle/0187_restaurant_delivery_zones_hours.sql) · [src/app/api/restaurant-orders/delivery-quote/route.ts](../../../../src/app/api/restaurant-orders/delivery-quote/route.ts) · [src/app/c/(slug)/restaurant/deliveries/page.tsx](../../../../src/app/c/%5Bslug%5D/restaurant/deliveries/page.tsx) · [src/app/c/(slug)/restaurant/delivery-settings/page.tsx](../../../../src/app/c/%5Bslug%5D/restaurant/delivery-settings/page.tsx) · [src/components/pos/DeliveryDraftStatus.tsx](../../../../src/components/pos/DeliveryDraftStatus.tsx) · [src/components/pos/DeliveryExceptionDialog.tsx](../../../../src/components/pos/DeliveryExceptionDialog.tsx) · [src/components/pos/DeliveryOrderFields.tsx](../../../../src/components/pos/DeliveryOrderFields.tsx) · [src/components/pos/DeliveryQuote.tsx](../../../../src/components/pos/DeliveryQuote.tsx) · [src/components/pos/DeliveryRefusal.tsx](../../../../src/components/pos/DeliveryRefusal.tsx) · [src/lib/db/test-support/restaurant-delivery-fixture.ts](../../../../src/lib/db/test-support/restaurant-delivery-fixture.ts) · [src/lib/pos/delivery/acceptance.ts](../../../../src/lib/pos/delivery/acceptance.ts) · [src/lib/pos/delivery/access.ts](../../../../src/lib/pos/delivery/access.ts) · [src/lib/pos/delivery/audit.ts](../../../../src/lib/pos/delivery/audit.ts) · [src/lib/pos/delivery/basket.ts](../../../../src/lib/pos/delivery/basket.ts) · [src/lib/pos/delivery/branch-resolution.ts](../../../../src/lib/pos/delivery/branch-resolution.ts) · [src/lib/pos/delivery/calc.ts](../../../../src/lib/pos/delivery/calc.ts) · [src/lib/pos/delivery/commitment.ts](../../../../src/lib/pos/delivery/commitment.ts) · [src/lib/pos/delivery/confirm-draft.ts](../../../../src/lib/pos/delivery/confirm-draft.ts) · [src/lib/pos/delivery/coverage.ts](../../../../src/lib/pos/delivery/coverage.ts) · [src/lib/pos/delivery/decision.ts](../../../../src/lib/pos/delivery/decision.ts) · [src/lib/pos/delivery/hours.ts](../../../../src/lib/pos/delivery/hours.ts) · [src/lib/pos/delivery/locks.ts](../../../../src/lib/pos/delivery/locks.ts) · [src/lib/pos/delivery/policy.ts](../../../../src/lib/pos/delivery/policy.ts) · [src/lib/pos/delivery/scheduling.ts](../../../../src/lib/pos/delivery/scheduling.ts) · [src/lib/pos/delivery/types.ts](../../../../src/lib/pos/delivery/types.ts) · [src/lib/validation/schemas/restaurant-delivery.ts](../../../../src/lib/validation/schemas/restaurant-delivery.ts)

UI · [src/app/c/(slug)/restaurant/deliveries/page.tsx](../../../../src/app/c/%5Bslug%5D/restaurant/deliveries/page.tsx) · [src/app/c/(slug)/restaurant/delivery-settings/page.tsx](../../../../src/app/c/%5Bslug%5D/restaurant/delivery-settings/page.tsx)

API · [src/app/api/restaurant-orders/delivery-quote/route.ts](../../../../src/app/api/restaurant-orders/delivery-quote/route.ts)

Data · restaurant_delivery_areas, restaurant_delivery_calendar_exceptions, restaurant_delivery_policies, restaurant_orders · history 0177_sales_delivery_fee_charged, 0187_restaurant_delivery_zones_hours, 0042_restaurant_delivery, 0179_restaurant_delivery_split. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · POS shell, Kitchen. Proposed paths are review leads only. No write is permitted until a named task, exact file allowlist and lease are approved. Preserve caller compatibility, branch access and the original transaction lock order.

Candidate receipts · No direct candidate receipt linked.

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks.

Existing or adjacent suite leads · [src/app/api/__tests__/restaurant-delivery-concurrency.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-delivery-concurrency.pglite.test.ts) · [src/app/api/__tests__/restaurant-delivery-isolation.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-delivery-isolation.pglite.test.ts) · [src/components/restaurant/__tests__/delivery-responsive.test.tsx](../../../../src/components/restaurant/__tests__/delivery-responsive.test.tsx) · [src/app/api/__tests__/restaurant-delivery-hours.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-delivery-hours.pglite.test.ts) · [src/app/api/__tests__/restaurant-delivery-money.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-delivery-money.pglite.test.ts) · [src/app/api/__tests__/restaurant-delivery-quote.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-delivery-quote.pglite.test.ts) · [src/app/api/__tests__/restaurant-delivery-access.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-delivery-access.pglite.test.ts) · [src/app/api/__tests__/restaurant-delivery-lock-order.pg.test.ts](../../../../src/app/api/__tests__/restaurant-delivery-lock-order.pg.test.ts) · [src/app/api/__tests__/restaurant-delivery-policy.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-delivery-policy.pglite.test.ts) · [src/app/api/__tests__/restaurant-delivery-history.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-delivery-history.pglite.test.ts) · [src/app/api/__tests__/restaurant-delivery-pricing.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-delivery-pricing.pglite.test.ts) · [src/app/api/__tests__/restaurant-delivery-dispatch.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-delivery-dispatch.pglite.test.ts) · [src/app/api/__tests__/restaurant-delivery-refusals.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-delivery-refusals.pglite.test.ts) · [src/app/api/__tests__/restaurant-delivery-integrity.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-delivery-integrity.pglite.test.ts) · [src/app/api/__tests__/restaurant-delivery-reporting.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-delivery-reporting.pglite.test.ts) · [src/lib/db/__tests__/restaurant-delivery-policy-rls.pglite.test.ts](../../../../src/lib/db/__tests__/restaurant-delivery-policy-rls.pglite.test.ts) · [src/app/api/__tests__/restaurant-delivery-acceptance.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-delivery-acceptance.pglite.test.ts) · [src/app/api/__tests__/restaurant-delivery-exceptions.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-delivery-exceptions.pglite.test.ts) · [src/app/api/__tests__/restaurant-delivery-lock-order.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-delivery-lock-order.pglite.test.ts) · [src/lib/db/__tests__/restaurant-delivery-policy-migration.pglite.test.ts](../../../../src/lib/db/__tests__/restaurant-delivery-policy-migration.pglite.test.ts) · [src/app/api/__tests__/restaurant-delivery-quote-performance.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-delivery-quote-performance.pglite.test.ts) · [src/lib/billing/__tests__/delete-tenant-restaurant-delivery.pglite.test.ts](../../../../src/lib/billing/__tests__/delete-tenant-restaurant-delivery.pglite.test.ts)

Missing proof · Inspect linked assertions and supplement missing journey coverage before execution. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Compare quotes across two time zones at a band boundary. Race approval against a fee edit, preserving manual destination rules and server-calculated fees.
- [ ] Integration · Repeat both time zones, real independent order races, fee reporting and cashier walk Check inputs REST, FEE against the same revision.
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

DoD · Repeat both time zones, real independent order races, fee reporting and cashier walk All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

- [ ] [020:AC-001](../../../../specs/020-delivery-zones-hours/spec.md) · L130
- [ ] [020:AC-002](../../../../specs/020-delivery-zones-hours/spec.md) · L131
- [ ] [020:AC-003](../../../../specs/020-delivery-zones-hours/spec.md) · L132
- [ ] [020:AC-004](../../../../specs/020-delivery-zones-hours/spec.md) · L133
- [ ] [020:AC-005](../../../../specs/020-delivery-zones-hours/spec.md) · L134
- [ ] [020:AC-006](../../../../specs/020-delivery-zones-hours/spec.md) · L135
- [ ] [020:AC-007](../../../../specs/020-delivery-zones-hours/spec.md) · L136
- [ ] [020:AC-008](../../../../specs/020-delivery-zones-hours/spec.md) · L137
- [ ] [020:AC-009](../../../../specs/020-delivery-zones-hours/spec.md) · L138
- [ ] [020:AC-010](../../../../specs/020-delivery-zones-hours/spec.md) · L139
- [ ] [020:AC-011](../../../../specs/020-delivery-zones-hours/spec.md) · L151
- [ ] [020:AC-012](../../../../specs/020-delivery-zones-hours/spec.md) · L152
- [ ] [020:AC-013](../../../../specs/020-delivery-zones-hours/spec.md) · L153
- [ ] [020:AC-014](../../../../specs/020-delivery-zones-hours/spec.md) · L154
- [ ] [020:AC-015](../../../../specs/020-delivery-zones-hours/spec.md) · L155
- [ ] [020:AC-016](../../../../specs/020-delivery-zones-hours/spec.md) · L156
- [ ] [020:AC-017](../../../../specs/020-delivery-zones-hours/spec.md) · L157
- [ ] [020:AC-018](../../../../specs/020-delivery-zones-hours/spec.md) · L169
- [ ] [020:AC-019](../../../../specs/020-delivery-zones-hours/spec.md) · L170
- [ ] [020:AC-020](../../../../specs/020-delivery-zones-hours/spec.md) · L171
- [ ] [020:AC-021](../../../../specs/020-delivery-zones-hours/spec.md) · L172
- [ ] [020:AC-022](../../../../specs/020-delivery-zones-hours/spec.md) · L173
- [ ] [020:AC-023](../../../../specs/020-delivery-zones-hours/spec.md) · L174
- [ ] [020:AC-024](../../../../specs/020-delivery-zones-hours/spec.md) · L175
- [ ] [020:AC-025](../../../../specs/020-delivery-zones-hours/spec.md) · L176
- [ ] [020:AC-026](../../../../specs/020-delivery-zones-hours/spec.md) · L177
- [ ] [020:AC-027](../../../../specs/020-delivery-zones-hours/spec.md) · L189
- [ ] [020:AC-028](../../../../specs/020-delivery-zones-hours/spec.md) · L190
- [ ] [020:AC-029](../../../../specs/020-delivery-zones-hours/spec.md) · L191
- [ ] [020:AC-030](../../../../specs/020-delivery-zones-hours/spec.md) · L192
- [ ] [020:AC-031](../../../../specs/020-delivery-zones-hours/spec.md) · L193
- [ ] [020:AC-032](../../../../specs/020-delivery-zones-hours/spec.md) · L194
- [ ] [020:AC-033](../../../../specs/020-delivery-zones-hours/spec.md) · L195
- [ ] [020:AC-034](../../../../specs/020-delivery-zones-hours/spec.md) · L196
- [ ] [020:AC-035](../../../../specs/020-delivery-zones-hours/spec.md) · L197
- [ ] [020:AC-036](../../../../specs/020-delivery-zones-hours/spec.md) · L198
- [ ] [020:AC-037](../../../../specs/020-delivery-zones-hours/spec.md) · L199
- [ ] [020:AC-038](../../../../specs/020-delivery-zones-hours/spec.md) · L200
- [ ] [020:AC-039](../../../../specs/020-delivery-zones-hours/spec.md) · L212
- [ ] [020:AC-040](../../../../specs/020-delivery-zones-hours/spec.md) · L213
- [ ] [020:AC-041](../../../../specs/020-delivery-zones-hours/spec.md) · L214
- [ ] [020:AC-042](../../../../specs/020-delivery-zones-hours/spec.md) · L215
- [ ] [020:AC-043](../../../../specs/020-delivery-zones-hours/spec.md) · L216
- [ ] [020:AC-044](../../../../specs/020-delivery-zones-hours/spec.md) · L217
- [ ] [020:AC-045](../../../../specs/020-delivery-zones-hours/spec.md) · L218
- [ ] [020:AC-046](../../../../specs/020-delivery-zones-hours/spec.md) · L219
- [ ] [020:AC-047](../../../../specs/020-delivery-zones-hours/spec.md) · L220
- [ ] [020:AC-048](../../../../specs/020-delivery-zones-hours/spec.md) · L221
- [ ] [020:AC-049](../../../../specs/020-delivery-zones-hours/spec.md) · L222
- [ ] [020:AC-050](../../../../specs/020-delivery-zones-hours/spec.md) · L223
- [ ] [020:AC-051](../../../../specs/020-delivery-zones-hours/spec.md) · L235
- [ ] [020:AC-052](../../../../specs/020-delivery-zones-hours/spec.md) · L236
- [ ] [020:AC-053](../../../../specs/020-delivery-zones-hours/spec.md) · L237
- [ ] [020:AC-054](../../../../specs/020-delivery-zones-hours/spec.md) · L238
- [ ] [020:AC-055](../../../../specs/020-delivery-zones-hours/spec.md) · L239
- [ ] [020:AC-056](../../../../specs/020-delivery-zones-hours/spec.md) · L240
- [ ] [020:AC-057](../../../../specs/020-delivery-zones-hours/spec.md) · L241
- [ ] [020:AC-058](../../../../specs/020-delivery-zones-hours/spec.md) · L242
- [ ] [020:AC-059](../../../../specs/020-delivery-zones-hours/spec.md) · L243
- [ ] [020:AC-060](../../../../specs/020-delivery-zones-hours/spec.md) · L244
- [ ] [020:AC-061](../../../../specs/020-delivery-zones-hours/spec.md) · L245
- [ ] [020:AC-062](../../../../specs/020-delivery-zones-hours/spec.md) · L257
- [ ] [020:AC-063](../../../../specs/020-delivery-zones-hours/spec.md) · L258
- [ ] [020:AC-064](../../../../specs/020-delivery-zones-hours/spec.md) · L259
- [ ] [020:AC-065](../../../../specs/020-delivery-zones-hours/spec.md) · L260
- [ ] [020:AC-066](../../../../specs/020-delivery-zones-hours/spec.md) · L261
- [ ] [020:AC-067](../../../../specs/020-delivery-zones-hours/spec.md) · L262
- [ ] [020:AC-068](../../../../specs/020-delivery-zones-hours/spec.md) · L263
- [ ] [020:AC-069](../../../../specs/020-delivery-zones-hours/spec.md) · L264
- [ ] [020:AC-070](../../../../specs/020-delivery-zones-hours/spec.md) · L265
- [ ] [020:AC-071](../../../../specs/020-delivery-zones-hours/spec.md) · L266
- [ ] [020:AC-072](../../../../specs/020-delivery-zones-hours/spec.md) · L267
- [ ] [020:AC-073](../../../../specs/020-delivery-zones-hours/spec.md) · L268
- [ ] [020:AC-074](../../../../specs/020-delivery-zones-hours/spec.md) · L269
- [ ] [020:AC-075](../../../../specs/020-delivery-zones-hours/spec.md) · L288
- [ ] [020:AC-076](../../../../specs/020-delivery-zones-hours/spec.md) · L289
- [ ] [020:AC-077](../../../../specs/020-delivery-zones-hours/spec.md) · L290
- [ ] [020:AC-078](../../../../specs/020-delivery-zones-hours/spec.md) · L291
- [ ] [020:AC-079](../../../../specs/020-delivery-zones-hours/spec.md) · L303
- [ ] [020:AC-080](../../../../specs/020-delivery-zones-hours/spec.md) · L304
- [ ] [020:AC-081](../../../../specs/020-delivery-zones-hours/spec.md) · L305
- [ ] [020:AC-082](../../../../specs/020-delivery-zones-hours/spec.md) · L306
- [ ] [020:AC-083](../../../../specs/020-delivery-zones-hours/spec.md) · L307
- [ ] [020:AC-084](../../../../specs/020-delivery-zones-hours/spec.md) · L308
- [ ] [020:AC-085](../../../../specs/020-delivery-zones-hours/spec.md) · L309
- [ ] [020:AC-086](../../../../specs/020-delivery-zones-hours/spec.md) · L310
- [ ] [020:AC-087](../../../../specs/020-delivery-zones-hours/spec.md) · L311
- [ ] [020:AC-088](../../../../specs/020-delivery-zones-hours/spec.md) · L312
- [ ] [020:AC-089](../../../../specs/020-delivery-zones-hours/spec.md) · L313
- [ ] [020:AC-090](../../../../specs/020-delivery-zones-hours/spec.md) · L314
- [ ] [020:AC-091](../../../../specs/020-delivery-zones-hours/spec.md) · L315
- [ ] [020:AC-092](../../../../specs/020-delivery-zones-hours/spec.md) · L316
- [ ] [020:AC-093](../../../../specs/020-delivery-zones-hours/spec.md) · L324
- [ ] [020:AC-094](../../../../specs/020-delivery-zones-hours/spec.md) · L325
- [ ] [020:AC-095](../../../../specs/020-delivery-zones-hours/spec.md) · L326
- [ ] [020:AC-096](../../../../specs/020-delivery-zones-hours/spec.md) · L327
- [ ] [020:AC-097](../../../../specs/020-delivery-zones-hours/spec.md) · L328
- [ ] [020:AC-098](../../../../specs/020-delivery-zones-hours/spec.md) · L329
- [ ] [020:AC-099](../../../../specs/020-delivery-zones-hours/spec.md) · L330
- [ ] [020:AC-100](../../../../specs/020-delivery-zones-hours/spec.md) · L331
- [ ] [020:AC-101](../../../../specs/020-delivery-zones-hours/spec.md) · L270
- [ ] [020:AC-102](../../../../specs/020-delivery-zones-hours/spec.md) · L271
- [ ] [020:AC-103](../../../../specs/020-delivery-zones-hours/spec.md) · L272
- [ ] [020:AC-104](../../../../specs/020-delivery-zones-hours/spec.md) · L273
- [ ] [020:AC-105](../../../../specs/020-delivery-zones-hours/spec.md) · L274
- [ ] [020:AC-106](../../../../specs/020-delivery-zones-hours/spec.md) · L275
- [ ] [020:AC-107](../../../../specs/020-delivery-zones-hours/spec.md) · L276
- [ ] [020:AC-108](../../../../specs/020-delivery-zones-hours/spec.md) · L317
- [ ] [020:AC-109](../../../../specs/020-delivery-zones-hours/spec.md) · L318
- [ ] [020:AC-110](../../../../specs/020-delivery-zones-hours/spec.md) · L332

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 49 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `X-DEL-020-T001` | P2 · T2 | BACKLOG | — | verify · Phase 1 — Setup and implementation boundaries · 020:T001, 020:T002 |
| `X-DEL-020-T003` | P1 · PM | BACKLOG | — | investigate · Phase 1 — Setup and implementation boundaries · 020:T003 |
| `X-DEL-020-T004` | P2 · T2 | BACKLOG | — | verify · Phase 1 — Setup and implementation boundaries · 020:T004, 020:T096 |
| `X-DEL-020-T005` | P2 · T2 | BACKLOG | — | verify · Phase 2 — Foundational persistence, money and authorization · 020:T005, 020:T006, 020:T007, 020:T008 |
| `X-DEL-020-T009` | P2 · T2 | BACKLOG | — | verify · Phase 2 — Foundational persistence, money and authorization · 020:T009, 020:T010, 020:T011, 020:T012 |
| `X-DEL-020-T013` | P2 · T2 | BACKLOG | — | verify · Phase 2 — Foundational persistence, money and authorization · 020:T013, 020:T014, 020:T015, 020:T016 |
| `X-DEL-020-T017` | P2 · T2 | BACKLOG | — | verify · Phase 2 — Foundational persistence, money and authorization · 020:T017 |
| `X-DEL-020-T018` | P2 · T2 | BACKLOG | — | verify · Phase 3 — US1, branch configuration and activation · 020:T018, 020:T019, 020:T020, 020:T021 |
| `X-DEL-020-T022` | P2 · T2 | BACKLOG | — | verify · Phase 3 — US1, branch configuration and activation · 020:T022, 020:T023, 020:T024 |
| `X-DEL-020-T025` | P1 · T2 | BACKLOG | — | investigate · Phase 4 — US4, exact commercial calculations · 020:T025 |
| `X-DEL-020-T026` | P2 · T2 | BACKLOG | — | verify · Phase 4 — US4, exact commercial calculations · 020:T026, 020:T027, 020:T028, 020:T029 |
| `X-DEL-020-T030` | P1 · T2 | BACKLOG | — | investigate · Phase 5 — US5, calendars and 30-minute preparation cutoff · 020:T030 |
| `X-DEL-020-T031` | P2 · T2 | BACKLOG | — | verify · Phase 5 — US5, calendars and 30-minute preparation cutoff · 020:T031, 020:T032, 020:T033, 020:T034 |
| `X-DEL-020-T035` | P1 · T2 | BACKLOG | — | investigate · Phase 6 — US2, quotation and acceptance · 020:T035 |
| `X-DEL-020-T036` | P2 · T2 | BACKLOG | — | verify · Phase 6 — US2, quotation and acceptance · 020:T036, 020:T037, 020:T038, 020:T039 |
| `X-DEL-020-T040` | P2 · T2 | BACKLOG | — | verify · Phase 6 — US2, quotation and acceptance · 020:T040, 020:T041, 020:T042, 020:T043 |
| `X-DEL-020-T044` | P2 · T2 | BACKLOG | — | verify · Phase 7 — US3, uniform refusal and recovery · 020:T044, 020:T045, 020:T046, 020:T047 |
| `X-DEL-020-T048` | P2 · T2 | BACKLOG | — | verify · Phase 7 — US3, uniform refusal and recovery · 020:T048, 020:T049, 020:T050 |
| `X-DEL-020-T051` | P2 · T2 | BACKLOG | — | verify · Phase 8 — US9, single-order exceptions · 020:T051, 020:T052, 020:T053, 020:T054 |
| `X-DEL-020-T055` | P2 · T2 | BACKLOG | — | verify · Phase 8 — US9, single-order exceptions · 020:T055, 020:T056, 020:T057 |
| `X-DEL-020-T058` | P2 · T2 | BACKLOG | — | verify · Phase 9 — US6, accepted orders and financial integrity · 020:T058 |
| `X-DEL-020-T059` | P1 · T2 | BACKLOG | — | investigate · Phase 9 — US6, accepted orders and financial integrity · 020:T059 |
| `X-DEL-020-T060` | P2 · T2 | BACKLOG | — | verify · Phase 9 — US6, accepted orders and financial integrity · 020:T060, 020:T061, 020:T062, 020:T063 |
| `X-DEL-020-T064` | P2 · T2 | BACKLOG | — | verify · Phase 9 — US6, accepted orders and financial integrity · 020:T064, 020:T065, 020:T066, 020:T067 |
| `X-DEL-020-T068` | P2 · T2 | BACKLOG | — | verify · Phase 10 — US7, universal register-local drafts and atomic reconnect · 020:T068, 020:T069, 020:T070, 020:T071 |
| `X-DEL-020-T098` | P2 · T2 | BACKLOG | — | verify · Phase 10 — US7, universal register-local drafts and atomic reconnect · 020:T098, 020:T072, 020:T073, 020:T074 |
| `X-DEL-020-T075` | P2 · T2 | BACKLOG | — | verify · Phase 10 — US7, universal register-local drafts and atomic reconnect · 020:T075, 020:T076, 020:T077, 020:T078 |
| `X-DEL-020-T079` | P1 · T2 | BACKLOG | — | investigate · Phase 10 — US7, universal register-local drafts and atomic reconnect · 020:T079 |
| `X-DEL-020-T080` | P2 · T2 | BACKLOG | — | verify · Phase 10 — US7, universal register-local drafts and atomic reconnect · 020:T080 |
| `X-DEL-020-T081` | P2 · T2 | BACKLOG | — | verify · Phase 11 — US8, dispatch · 020:T081, 020:T082, 020:T083, 020:T084 |
| `X-DEL-020-T085` | P1 · T2 | BACKLOG | — | investigate · Phase 11 — US8, dispatch · 020:T085 |
| `X-DEL-020-T086` | P1 · T2 | BACKLOG | — | investigate · Phase 12 — Cross-cutting verification and release preparation · 020:T086 |
| `X-DEL-020-T097` | P2 · T2 | BACKLOG | — | verify · Phase 12 — Cross-cutting verification and release preparation · 020:T097 |
| `X-DEL-020-T087` | P2 · T2 | BACKLOG | — | verify · Phase 12 — Cross-cutting verification and release preparation · 020:T087, 020:T088, 020:T089, 020:T090 |
| `X-DEL-020-T091` | P1 · PM | BACKLOG | — | investigate · Phase 12 — Cross-cutting verification and release preparation · 020:T091 |
| `X-DEL-020-T092` | P1 · T2 | BACKLOG | — | investigate · Phase 12 — Cross-cutting verification and release preparation · 020:T092, 020:T093 |
| `X-DEL-020-T094` | P1 · PM | BACKLOG | — | investigate · Phase 12 — Cross-cutting verification and release preparation · 020:T094, 020:T095 |
| `REQ-DEL-020-FR-001` | P1 · PM | BACKLOG | — | Resolve 020:FR-001, 020:FR-002, 020:FR-003, 020:FR-004, 020:FR-005, 020:FR-006 |
| `REQ-DEL-020-FR-007` | P1 · PM | BACKLOG | — | Resolve 020:FR-007, 020:FR-008, 020:FR-009, 020:FR-010, 020:FR-011, 020:FR-012 |
| `REQ-DEL-020-FR-013` | P1 · PM | BACKLOG | — | Resolve 020:FR-013, 020:FR-014, 020:FR-015, 020:FR-016, 020:FR-017, 020:FR-018 |
| `REQ-DEL-020-FR-019` | P1 · PM | BACKLOG | — | Resolve 020:FR-019, 020:FR-020, 020:FR-021, 020:FR-022, 020:FR-024, 020:FR-025 |
| `REQ-DEL-020-FR-027` | P1 · PM | BACKLOG | — | Resolve 020:FR-027, 020:FR-028, 020:FR-029, 020:FR-030, 020:FR-031, 020:FR-032 |
| `REQ-DEL-020-FR-033` | P1 · PM | BACKLOG | — | Resolve 020:FR-033, 020:FR-035, 020:FR-036, 020:FR-037, 020:FR-038, 020:FR-039 |
| `REQ-DEL-020-FR-040` | P1 · PM | BACKLOG | — | Resolve 020:FR-040, 020:FR-041, 020:SC-001, 020:SC-002, 020:SC-003, 020:SC-004 |
| `REQ-DEL-020-SC-005` | P1 · PM | BACKLOG | — | Resolve 020:SC-005, 020:SC-006, 020:SC-007, 020:SC-008, 020:SC-009, 020:SC-010 |
| `REQ-DEL-020-SC-011` | P1 · PM | BACKLOG | — | Resolve 020:SC-011, 020:SC-012, 020:SC-013, 020:SC-014, 020:SC-015, 020:SC-016 |
| `REQ-DEL-020-SC-017` | P1 · PM | BACKLOG | — | Resolve 020:SC-017 |
| `REQ-DEL-020-FR-023` | P1 · PM | BACKLOG | — | Resolve 020:FR-023, 020:FR-026, 020:FR-034 |
| `DEL-ACCEPT` | P2 · T2 | HELD | FEE-ACCEPT, REQ-DEL-020-FR-001, REQ-DEL-020-FR-007, REQ-DEL-020-FR-013, REQ-DEL-020-FR-019, REQ-DEL-020-FR-023, REQ-DEL-020-FR-027, REQ-DEL-020-FR-033, REQ-DEL-020-FR-040, REQ-DEL-020-SC-005, REQ-DEL-020-SC-011, REQ-DEL-020-SC-017, REST-ACCEPT, X-DEL-020-T001, X-DEL-020-T003, X-DEL-020-T004, X-DEL-020-T005, X-DEL-020-T009, X-DEL-020-T013, X-DEL-020-T017, X-DEL-020-T018, X-DEL-020-T022, X-DEL-020-T025, X-DEL-020-T026, X-DEL-020-T030, X-DEL-020-T031, X-DEL-020-T035, X-DEL-020-T036, X-DEL-020-T040, X-DEL-020-T044, X-DEL-020-T048, X-DEL-020-T051, X-DEL-020-T055, X-DEL-020-T058, X-DEL-020-T059, X-DEL-020-T060, X-DEL-020-T064, X-DEL-020-T068, X-DEL-020-T075, X-DEL-020-T079, X-DEL-020-T080, X-DEL-020-T081, X-DEL-020-T085, X-DEL-020-T086, X-DEL-020-T087, X-DEL-020-T091, X-DEL-020-T092, X-DEL-020-T094, X-DEL-020-T097, X-DEL-020-T098 | Repeat both time zones, real independent order races, fee reporting and cashier walk |
