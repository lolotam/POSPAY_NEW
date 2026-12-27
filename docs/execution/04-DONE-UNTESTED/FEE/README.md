# FEE · رسوم الخدمة

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/restaurant/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `6ab399e143d1f5a3d0221fd940b2cd7f77fa3851` · original 02 → Existing workflows · T2 · milestone A · acceptance pending. No admission.

## Boundary

Keep the saved bill consistent through seating, service charge, split, kitchen edits and settlement.

Service policy and charged lines

No direct product delta identified. Carry prior provisional classification, no new acceptance.

Historical evidence only · No scoped pass credited here.

Original source · [specs/019-service-charge/spec.md](../../../../specs/019-service-charge/spec.md) · [specs/019-service-charge/plan.md](../../../../specs/019-service-charge/plan.md) · [specs/019-service-charge/tasks.md](../../../../specs/019-service-charge/tasks.md)

Input packages · [REST](../REST/README.md) · [GL](../GL/README.md)

Decision IDs · G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order · Issues — · Gates B8

## Work contract

Verify removal, part entitlement, refunds and accounting without duplication



Read before proposing writes · [drizzle/0185_restaurant_service_charge.sql](../../../../drizzle/0185_restaurant_service_charge.sql) · [src/app/api/accounting/service-charge-exceptions/route.ts](../../../../src/app/api/accounting/service-charge-exceptions/route.ts) · [src/app/api/restaurant-orders/(id)/service-charge/remove/route.ts](../../../../src/app/api/restaurant-orders/%5Bid%5D/service-charge/remove/route.ts) · [src/app/api/tenant/service-charge/route.ts](../../../../src/app/api/tenant/service-charge/route.ts) · [src/app/c/(slug)/accounting/reports/service-charge-exceptions/page.tsx](../../../../src/app/c/%5Bslug%5D/accounting/reports/service-charge-exceptions/page.tsx) · [src/lib/accounting/service-charge-exceptions.ts](../../../../src/lib/accounting/service-charge-exceptions.ts) · [src/lib/db/test-support/service-charge-fixture.ts](../../../../src/lib/db/test-support/service-charge-fixture.ts) · [src/lib/db/test-support/service-charge-removed-financials.ts](../../../../src/lib/db/test-support/service-charge-removed-financials.ts) · [src/lib/db/test-support/service-charge-return-scenario.ts](../../../../src/lib/db/test-support/service-charge-return-scenario.ts) · [src/lib/pos/restaurant-service-charge.ts](../../../../src/lib/pos/restaurant-service-charge.ts) · [src/lib/sales/service-charge-line.ts](../../../../src/lib/sales/service-charge-line.ts) · [src/lib/sales/service-charge-return.ts](../../../../src/lib/sales/service-charge-return.ts) · [src/lib/validation/schemas/service-charge.ts](../../../../src/lib/validation/schemas/service-charge.ts) · [src/lib/websocket/broadcast.ts](../../../../src/lib/websocket/broadcast.ts)

UI · [src/app/c/(slug)/accounting/reports/service-charge-exceptions/page.tsx](../../../../src/app/c/%5Bslug%5D/accounting/reports/service-charge-exceptions/page.tsx)

API · [src/app/api/tenant/service-charge/route.ts](../../../../src/app/api/tenant/service-charge/route.ts) · [src/app/api/accounting/service-charge-exceptions/route.ts](../../../../src/app/api/accounting/service-charge-exceptions/route.ts) · [src/app/api/restaurant-orders/(id)/service-charge/remove/route.ts](../../../../src/app/api/restaurant-orders/%5Bid%5D/service-charge/remove/route.ts)

Data · gl_entries, restaurant_orders, sale_items · history 0185_restaurant_service_charge. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · —. Proposed paths are review leads only. No write is permitted until a named task, exact file allowlist and lease are approved. Preserve caller compatibility, branch access and the original transaction lock order.

Candidate receipts · No direct candidate receipt linked.

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks.

Existing or adjacent suite leads · [e2e/tests/restaurant-service-charge.spec.ts](../../../../e2e/tests/restaurant-service-charge.spec.ts) · [src/lib/pos/__tests__/offline-service-charge.test.ts](../../../../src/lib/pos/__tests__/offline-service-charge.test.ts) · [src/lib/sales/__tests__/service-charge-return.test.ts](../../../../src/lib/sales/__tests__/service-charge-return.test.ts) · [src/hooks/__tests__/service-charge-permission.test.tsx](../../../../src/hooks/__tests__/service-charge-permission.test.tsx) · [src/lib/print/__tests__/service-charge-receipt.test.ts](../../../../src/lib/print/__tests__/service-charge-receipt.test.ts) · [e2e/tests/restaurant-service-charge-pos-removal.spec.ts](../../../../e2e/tests/restaurant-service-charge-pos-removal.spec.ts) · [src/lib/pos/__tests__/restaurant-service-charge.test.ts](../../../../src/lib/pos/__tests__/restaurant-service-charge.test.ts) · [src/lib/reports/__tests__/service-charge-export.test.ts](../../../../src/lib/reports/__tests__/service-charge-export.test.ts) · [src/app/api/__tests__/offline-service-charge.pglite.test.ts](../../../../src/app/api/__tests__/offline-service-charge.pglite.test.ts) · [src/app/c/(slug)/settings/__tests__/service-charge.test.tsx](../../../../src/app/c/%5Bslug%5D/settings/__tests__/service-charge.test.tsx) · [src/components/pos/__tests__/service-charge-totals.test.tsx](../../../../src/components/pos/__tests__/service-charge-totals.test.tsx) · [src/lib/validation/schemas/__tests__/service-charge.test.ts](../../../../src/lib/validation/schemas/__tests__/service-charge.test.ts) · [src/components/pos/__tests__/offline-service-charge.test.tsx](../../../../src/components/pos/__tests__/offline-service-charge.test.tsx) · [src/lib/accounting/__tests__/service-charge-gl.pglite.test.ts](../../../../src/lib/accounting/__tests__/service-charge-gl.pglite.test.ts) · [src/lib/pos/__tests__/restaurant-service-charge-split.test.ts](../../../../src/lib/pos/__tests__/restaurant-service-charge-split.test.ts) · [src/lib/auth/__tests__/service-charge-permission.pglite.test.ts](../../../../src/lib/auth/__tests__/service-charge-permission.pglite.test.ts) · [src/app/api/__tests__/restaurant-service-charge-void.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-service-charge-void.pglite.test.ts) · [src/components/restaurant/__tests__/service-charge-receipt.test.tsx](../../../../src/components/restaurant/__tests__/service-charge-receipt.test.tsx) · [src/app/api/__tests__/restaurant-service-charge-audit.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-service-charge-audit.pglite.test.ts) · [src/app/api/__tests__/restaurant-service-charge-shift.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-service-charge-shift.pglite.test.ts) · [src/app/api/__tests__/restaurant-service-charge-split.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-service-charge-split.pglite.test.ts) · [src/lib/pos/__tests__/restaurant-service-charge-split-matrix.test.ts](../../../../src/lib/pos/__tests__/restaurant-service-charge-split-matrix.test.ts) · [src/app/api/__tests__/restaurant-service-charge-orders.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-service-charge-orders.pglite.test.ts) · [src/app/api/__tests__/service-charge-exceptions-report.pglite.test.ts](../../../../src/app/api/__tests__/service-charge-exceptions-report.pglite.test.ts) · [src/app/api/__tests__/restaurant-service-charge-pricing.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-service-charge-pricing.pglite.test.ts) · [src/app/api/__tests__/restaurant-service-charge-removal.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-service-charge-removal.pglite.test.ts) · [src/app/api/__tests__/restaurant-service-charge-returns.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-service-charge-returns.pglite.test.ts) · [src/lib/pos/__tests__/restaurant-service-charge-concurrency.pg.test.ts](../../../../src/lib/pos/__tests__/restaurant-service-charge-concurrency.pg.test.ts) · [src/app/api/__tests__/restaurant-service-charge-settings.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-service-charge-settings.pglite.test.ts) · [src/lib/db/__tests__/restaurant-service-charge-isolation.pglite.test.ts](../../../../src/lib/db/__tests__/restaurant-service-charge-isolation.pglite.test.ts) · [src/lib/db/__tests__/restaurant-service-charge-migration.pglite.test.ts](../../../../src/lib/db/__tests__/restaurant-service-charge-migration.pglite.test.ts) · [src/app/api/__tests__/restaurant-service-charge-consumers.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-service-charge-consumers.pglite.test.ts) · [src/app/api/__tests__/restaurant-service-charge-reporting.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-service-charge-reporting.pglite.test.ts) · [src/app/api/__tests__/restaurant-service-charge-accounting.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-service-charge-accounting.pglite.test.ts) · [src/app/api/__tests__/restaurant-service-charge-regression.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-service-charge-regression.pglite.test.ts) · [src/app/api/__tests__/restaurant-service-charge-settlement.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-service-charge-settlement.pglite.test.ts) · [src/app/api/__tests__/restaurant-service-charge-consistency.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-service-charge-consistency.pglite.test.ts) · [src/app/api/__tests__/restaurant-service-charge-removal-unreadable.test.ts](../../../../src/app/api/__tests__/restaurant-service-charge-removal-unreadable.test.ts) · [src/app/api/__tests__/restaurant-service-charge-history-scope.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-service-charge-history-scope.pglite.test.ts) · [src/app/api/__tests__/restaurant-service-charge-offline-matrix.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-service-charge-offline-matrix.pglite.test.ts) · [src/app/api/__tests__/restaurant-service-charge-removal-guards.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-service-charge-removal-guards.pglite.test.ts) · [src/app/api/__tests__/restaurant-service-charge-payment-attempts.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-service-charge-payment-attempts.pglite.test.ts) · [src/app/api/__tests__/restaurant-service-charge-posting-exceptions.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-service-charge-posting-exceptions.pglite.test.ts) · [src/app/api/__tests__/restaurant-service-charge-returns-posting-matrix.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-service-charge-returns-posting-matrix.pglite.test.ts) · [src/app/c/(slug)/accounting/reports/service-charge-exceptions/__tests__/page.test.tsx](../../../../src/app/c/%5Bslug%5D/accounting/reports/service-charge-exceptions/__tests__/page.test.tsx)

Missing proof · Inspect linked assertions and supplement missing journey coverage before execution. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Exercise charge removal then a linked partial return with missing historic posting. Require the refund from stored evidence and one durable exception marker.
- [ ] Integration · Verify removal, part entitlement, refunds and accounting without duplication Check inputs REST, GL against the same revision.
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

DoD · Verify removal, part entitlement, refunds and accounting without duplication All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

- [ ] [019:AC-001](../../../../specs/019-service-charge/spec.md) · L60
- [ ] [019:AC-002](../../../../specs/019-service-charge/spec.md) · L61
- [ ] [019:AC-003](../../../../specs/019-service-charge/spec.md) · L62
- [ ] [019:AC-004](../../../../specs/019-service-charge/spec.md) · L63
- [ ] [019:AC-005](../../../../specs/019-service-charge/spec.md) · L64
- [ ] [019:AC-006](../../../../specs/019-service-charge/spec.md) · L65
- [ ] [019:AC-007](../../../../specs/019-service-charge/spec.md) · L66
- [ ] [019:AC-008](../../../../specs/019-service-charge/spec.md) · L76
- [ ] [019:AC-009](../../../../specs/019-service-charge/spec.md) · L77
- [ ] [019:AC-010](../../../../specs/019-service-charge/spec.md) · L78
- [ ] [019:AC-011](../../../../specs/019-service-charge/spec.md) · L79
- [ ] [019:AC-012](../../../../specs/019-service-charge/spec.md) · L80
- [ ] [019:AC-013](../../../../specs/019-service-charge/spec.md) · L81
- [ ] [019:AC-014](../../../../specs/019-service-charge/spec.md) · L82
- [ ] [019:AC-015](../../../../specs/019-service-charge/spec.md) · L83
- [ ] [019:AC-016](../../../../specs/019-service-charge/spec.md) · L84
- [ ] [019:AC-017](../../../../specs/019-service-charge/spec.md) · L85
- [ ] [019:AC-018](../../../../specs/019-service-charge/spec.md) · L86
- [ ] [019:AC-019](../../../../specs/019-service-charge/spec.md) · L87
- [ ] [019:AC-020](../../../../specs/019-service-charge/spec.md) · L88
- [ ] [019:AC-021](../../../../specs/019-service-charge/spec.md) · L89
- [ ] [019:AC-022](../../../../specs/019-service-charge/spec.md) · L99
- [ ] [019:AC-023](../../../../specs/019-service-charge/spec.md) · L100
- [ ] [019:AC-024](../../../../specs/019-service-charge/spec.md) · L101
- [ ] [019:AC-025](../../../../specs/019-service-charge/spec.md) · L102
- [ ] [019:AC-026](../../../../specs/019-service-charge/spec.md) · L103
- [ ] [019:AC-027](../../../../specs/019-service-charge/spec.md) · L104
- [ ] [019:AC-028](../../../../specs/019-service-charge/spec.md) · L105
- [ ] [019:AC-029](../../../../specs/019-service-charge/spec.md) · L115
- [ ] [019:AC-030](../../../../specs/019-service-charge/spec.md) · L116
- [ ] [019:AC-031](../../../../specs/019-service-charge/spec.md) · L117
- [ ] [019:AC-032](../../../../specs/019-service-charge/spec.md) · L118
- [ ] [019:AC-033](../../../../specs/019-service-charge/spec.md) · L119
- [ ] [019:AC-034](../../../../specs/019-service-charge/spec.md) · L120
- [ ] [019:AC-035](../../../../specs/019-service-charge/spec.md) · L121
- [ ] [019:AC-036](../../../../specs/019-service-charge/spec.md) · L122
- [ ] [019:AC-037](../../../../specs/019-service-charge/spec.md) · L132
- [ ] [019:AC-038](../../../../specs/019-service-charge/spec.md) · L133
- [ ] [019:AC-039](../../../../specs/019-service-charge/spec.md) · L134
- [ ] [019:AC-040](../../../../specs/019-service-charge/spec.md) · L135
- [ ] [019:AC-041](../../../../specs/019-service-charge/spec.md) · L136
- [ ] [019:AC-042](../../../../specs/019-service-charge/spec.md) · L137
- [ ] [019:AC-043](../../../../specs/019-service-charge/spec.md) · L138
- [ ] [019:AC-044](../../../../specs/019-service-charge/spec.md) · L139
- [ ] [019:AC-045](../../../../specs/019-service-charge/spec.md) · L140
- [ ] [019:AC-046](../../../../specs/019-service-charge/spec.md) · L141
- [ ] [019:AC-047](../../../../specs/019-service-charge/spec.md) · L151
- [ ] [019:AC-048](../../../../specs/019-service-charge/spec.md) · L152
- [ ] [019:AC-049](../../../../specs/019-service-charge/spec.md) · L153
- [ ] [019:AC-050](../../../../specs/019-service-charge/spec.md) · L154
- [ ] [019:AC-051](../../../../specs/019-service-charge/spec.md) · L155
- [ ] [019:AC-052](../../../../specs/019-service-charge/spec.md) · L156
- [ ] [019:AC-053](../../../../specs/019-service-charge/spec.md) · L166
- [ ] [019:AC-054](../../../../specs/019-service-charge/spec.md) · L167
- [ ] [019:AC-055](../../../../specs/019-service-charge/spec.md) · L168
- [ ] [019:AC-056](../../../../specs/019-service-charge/spec.md) · L169
- [ ] [019:AC-057](../../../../specs/019-service-charge/spec.md) · L170
- [ ] [019:AC-058](../../../../specs/019-service-charge/spec.md) · L171
- [ ] [019:AC-059](../../../../specs/019-service-charge/spec.md) · L172
- [ ] [019:AC-060](../../../../specs/019-service-charge/spec.md) · L173
- [ ] [019:AC-061](../../../../specs/019-service-charge/spec.md) · L174
- [ ] [019:AC-062](../../../../specs/019-service-charge/spec.md) · L175
- [ ] [019:AC-063](../../../../specs/019-service-charge/spec.md) · L176
- [ ] [019:AC-064](../../../../specs/019-service-charge/spec.md) · L177
- [ ] [019:AC-065](../../../../specs/019-service-charge/spec.md) · L178
- [ ] [019:AC-066](../../../../specs/019-service-charge/spec.md) · L179
- [ ] [019:AC-067](../../../../specs/019-service-charge/spec.md) · L180
- [ ] [019:AC-068](../../../../specs/019-service-charge/spec.md) · L181
- [ ] [019:AC-069](../../../../specs/019-service-charge/spec.md) · L182
- [ ] [019:AC-070](../../../../specs/019-service-charge/spec.md) · L183
- [ ] [019:AC-071](../../../../specs/019-service-charge/spec.md) · L191
- [ ] [019:AC-072](../../../../specs/019-service-charge/spec.md) · L192
- [ ] [019:AC-073](../../../../specs/019-service-charge/spec.md) · L193
- [ ] [019:AC-074](../../../../specs/019-service-charge/spec.md) · L194
- [ ] [019:AC-075](../../../../specs/019-service-charge/spec.md) · L195
- [ ] [019:AC-076](../../../../specs/019-service-charge/spec.md) · L196
- [ ] [019:AC-077](../../../../specs/019-service-charge/spec.md) · L197
- [ ] [019:AC-078](../../../../specs/019-service-charge/spec.md) · L198
- [ ] [019:AC-079](../../../../specs/019-service-charge/spec.md) · L199
- [ ] [019:AC-080](../../../../specs/019-service-charge/spec.md) · L200
- [ ] [019:AC-081](../../../../specs/019-service-charge/spec.md) · L201
- [ ] [019:AC-082](../../../../specs/019-service-charge/spec.md) · L209
- [ ] [019:AC-083](../../../../specs/019-service-charge/spec.md) · L210
- [ ] [019:AC-084](../../../../specs/019-service-charge/spec.md) · L211
- [ ] [019:AC-085](../../../../specs/019-service-charge/spec.md) · L212
- [ ] [019:AC-086](../../../../specs/019-service-charge/spec.md) · L213
- [ ] [019:AC-087](../../../../specs/019-service-charge/spec.md) · L214
- [ ] [019:AC-088](../../../../specs/019-service-charge/spec.md) · L215
- [ ] [019:AC-089](../../../../specs/019-service-charge/spec.md) · L216
- [ ] [019:AC-090](../../../../specs/019-service-charge/spec.md) · L217

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 51 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `X-FEE-019-T001` | P2 · T2 | BACKLOG | — | verify · Phase 1 — Setup and decision closure · 019:T001, 019:T002 |
| `X-FEE-019-T003` | P1 · PM | BACKLOG | — | investigate · Phase 1 — Setup and decision closure · 019:T003 |
| `X-FEE-019-T004` | P2 · T2 | BACKLOG | — | verify · Phase 1 — Setup and decision closure · 019:T004 |
| `X-FEE-019-T005` | P2 · T2 | BACKLOG | — | verify · Phase 2 — Foundational schema and calculation · 019:T005, 019:T006, 019:T007, 019:T008 |
| `X-FEE-019-T014` | P2 · T2 | BACKLOG | — | verify · Phase 3 — US1 Configure the restaurant charge · 019:T014, 019:T015, 019:T016, 019:T017 |
| `X-FEE-019-T018` | P2 · T2 | BACKLOG | — | verify · Phase 3 — US1 Configure the restaurant charge · 019:T018 |
| `X-FEE-019-T019` | P2 · T2 | BACKLOG | — | verify · Phase 4 — US2 Calculate, display and settle the bill · 019:T019, 019:T020, 019:T021, 019:T022 |
| `X-FEE-019-T029` | P2 · T2 | BACKLOG | — | verify · Phase 5 — US7 Authorized individual bill removal · 019:T029, 019:T030, 019:T031, 019:T032 |
| `X-FEE-019-T033` | P2 · T2 | BACKLOG | — | verify · Phase 5 — US7 Authorized individual bill removal · 019:T033 |
| `X-FEE-019-T040` | P2 · T2 | BACKLOG | — | verify · Phase 6 — US3 Split charged and removed bills · 019:T040, 019:T041, 019:T042, 019:T043 |
| `X-FEE-019-T044` | P2 · T2 | BACKLOG | — | verify · Phase 6 — US3 Split charged and removed bills · 019:T044, 019:T045 |
| `X-FEE-019-T046` | P2 · T2 | BACKLOG | — | verify · Phase 7 — US4 Corrections, returns and voids · 019:T046, 019:T047, 019:T048 |
| `X-FEE-019-T052` | P2 · T2 | BACKLOG | — | verify · Phase 8 — US5 GL, receipts and reporting · 019:T052, 019:T053, 019:T054, 019:T055 |
| `X-FEE-019-T076` | P2 · T2 | BACKLOG | — | verify · Phase 8 — US5 GL, receipts and reporting · 019:T076 |
| `X-FEE-019-T060` | P2 · T2 | BACKLOG | — | verify · Phase 8 — US5 GL, receipts and reporting · 019:T060, 019:T061, 019:T062 |
| `X-FEE-019-T077` | P2 · T2 | BACKLOG | — | verify · Phase 8 — US5 GL, receipts and reporting · 019:T077 |
| `X-FEE-019-T063` | P2 · T2 | BACKLOG | — | verify · Phase 9 — US6 Offline preparation, removal and recovery · 019:T063, 019:T064, 019:T065 |
| `S-FEE-019-T080` | P2 · T2 | BACKLOG | — | verify · Phase 9 — US6 Offline preparation, removal and recovery · 019:T080 |
| `X-FEE-019-T081` | P2 · T2 | BACKLOG | — | verify · Phase 9 — US6 Offline preparation, removal and recovery · 019:T081, 019:T082 |
| `REQ-FEE-019-FR-001` | P1 · PM | BACKLOG | — | Resolve 019:FR-001, 019:FR-002 |
| `REQ-FEE-019-FR-003` | P1 · PM | BACKLOG | — | Resolve 019:FR-003, 019:FR-004, 019:FR-005, 019:FR-006, 019:FR-007, 019:FR-008 |
| `REQ-FEE-019-FR-009` | P1 · PM | BACKLOG | — | Resolve 019:FR-009, 019:FR-010, 019:FR-011, 019:FR-012, 019:FR-013, 019:FR-014 |
| `REQ-FEE-019-FR-015` | P1 · PM | BACKLOG | — | Resolve 019:FR-015, 019:FR-016, 019:FR-017, 019:FR-018, 019:FR-019, 019:FR-020 |
| `REQ-FEE-019-FR-021` | P1 · PM | BACKLOG | — | Resolve 019:FR-021, 019:FR-022, 019:FR-023, 019:FR-024, 019:FR-025, 019:FR-026 |
| `REQ-FEE-019-FR-027` | P1 · PM | BACKLOG | — | Resolve 019:FR-027, 019:FR-028, 019:FR-029, 019:FR-030, 019:FR-031, 019:FR-032 |
| `REQ-FEE-019-FR-033` | P1 · PM | BACKLOG | — | Resolve 019:FR-033, 019:FR-034, 019:FR-035, 019:FR-036, 019:FR-037, 019:FR-038 |
| `REQ-FEE-019-FR-039` | P1 · PM | BACKLOG | — | Resolve 019:FR-039, 019:FR-040, 019:FR-041, 019:FR-042, 019:FR-043, 019:FR-044 |
| `REQ-FEE-019-FR-045` | P1 · PM | BACKLOG | — | Resolve 019:FR-045, 019:FR-046, 019:FR-047, 019:FR-048, 019:FR-049, 019:FR-050 |
| `REQ-FEE-019-SC-001` | P1 · PM | BACKLOG | — | Resolve 019:SC-001, 019:SC-002, 019:SC-003, 019:SC-004, 019:SC-005, 019:SC-006 |
| `REQ-FEE-019-SC-007` | P1 · PM | BACKLOG | — | Resolve 019:SC-007, 019:SC-008, 019:SC-009, 019:SC-010, 019:SC-011, 019:SC-012 |
| `REQ-FEE-019-SC-013` | P1 · PM | BACKLOG | — | Resolve 019:SC-013 |
| `X-FEE-019-T009` | P2 · T2 | BACKLOG | X-FEE-019-T005 | verify · Phase 2 — Foundational schema and calculation · 019:T009, 019:T010, 019:T011, 019:T012 |
| `FEE-019-T013` | P2 · T2 | BACKLOG | X-FEE-019-T005 | verify · Phase 2 — Foundational schema and calculation · 019:T013 |
| `X-FEE-019-T023` | P2 · T2 | BACKLOG | X-FEE-019-T019 | verify · Phase 4 — US2 Calculate, display and settle the bill · 019:T023, 019:T024, 019:T025, 019:T026 |
| `FEE-019-T027` | P2 · T2 | BACKLOG | X-FEE-019-T019 | verify · Phase 4 — US2 Calculate, display and settle the bill · 019:T027, 019:T028 |
| `FEE-019-T037` | P2 · T2 | BACKLOG | X-FEE-019-T029, X-FEE-019-T033 | verify · Phase 5 — US7 Authorized individual bill removal · 019:T037, 019:T038, 019:T039 |
| `S-FEE-019-T034` | P2 · T2 | BACKLOG | X-FEE-019-T029, X-FEE-019-T033 | verify · Phase 5 — US7 Authorized individual bill removal · 019:T034, 019:T035, 019:T036 |
| `X-FEE-019-T050` | P2 · T2 | BACKLOG | X-FEE-019-T046 | verify · Phase 7 — US4 Corrections, returns and voids · 019:T050, 019:T051 |
| `S-FEE-019-T049` | P2 · T2 | BACKLOG | X-FEE-019-T046 | verify · Phase 7 — US4 Corrections, returns and voids · 019:T049 |
| `X-FEE-019-T056` | P2 · T2 | BACKLOG | X-FEE-019-T076 | verify · Phase 8 — US5 GL, receipts and reporting · 019:T056, 019:T057, 019:T058, 019:T059 |
| `X-FEE-019-T078` | P2 · T2 | BACKLOG | X-FEE-019-T076 | verify · Phase 8 — US5 GL, receipts and reporting · 019:T078 |
| `X-FEE-019-T079` | P2 · T2 | BACKLOG | X-FEE-019-T077 | verify · Phase 8 — US5 GL, receipts and reporting · 019:T079 |
| `X-FEE-019-T067` | P2 · T2 | BACKLOG | X-FEE-019-T063, S-FEE-019-T080, X-FEE-019-T081 | verify · Phase 9 — US6 Offline preparation, removal and recovery · 019:T067, 019:T068, 019:T069 |
| `S-FEE-019-T066` | P2 · T2 | BACKLOG | X-FEE-019-T063, S-FEE-019-T080, X-FEE-019-T081 | verify · Phase 9 — US6 Offline preparation, removal and recovery · 019:T066 |
| `S-FEE-019-T083` | P2 · T2 | BACKLOG | S-FEE-019-T034, FEE-019-T037, S-FEE-019-T066 | verify · Phase 9 — US6 Offline preparation, removal and recovery · 019:T083 |
| `S-FEE-019-T084` | P2 · T2 | BACKLOG | X-FEE-019-T067, S-FEE-019-T083 | verify · Phase 9 — US6 Offline preparation, removal and recovery · 019:T084 |
| `X-FEE-019-T085` | P2 · T2 | BACKLOG | S-FEE-019-T084 | verify · Phase 9 — US6 Offline preparation, removal and recovery · 019:T085 |
| `FEE-019-T070` | P2 · T2 | BACKLOG | X-FEE-019-T067, X-FEE-019-T078, X-FEE-019-T079, X-FEE-019-T085 | verify · Phase 10 — Cross-cutting verification and delivery · 019:T070, 019:T071, 019:T072 |
| `X-FEE-019-T073` | P1 · PM | BACKLOG | X-FEE-019-T067, X-FEE-019-T078, X-FEE-019-T079, X-FEE-019-T085 | investigate · Phase 10 — Cross-cutting verification and delivery · 019:T073, 019:T074 |
| `X-FEE-019-T075` | P1 · PM | BACKLOG | X-FEE-019-T067, X-FEE-019-T078, X-FEE-019-T079, X-FEE-019-T085 | investigate · Phase 10 — Cross-cutting verification and delivery · 019:T075 |
| `FEE-ACCEPT` | P2 · T2 | HELD | FEE-019-T013, FEE-019-T027, FEE-019-T037, FEE-019-T070, GL-ACCEPT, REQ-FEE-019-FR-001, REQ-FEE-019-FR-003, REQ-FEE-019-FR-009, REQ-FEE-019-FR-015, REQ-FEE-019-FR-021, REQ-FEE-019-FR-027, REQ-FEE-019-FR-033, REQ-FEE-019-FR-039, REQ-FEE-019-FR-045, REQ-FEE-019-SC-001, REQ-FEE-019-SC-007, REQ-FEE-019-SC-013, REST-ACCEPT, X-FEE-019-T001, X-FEE-019-T003, X-FEE-019-T004, X-FEE-019-T005, X-FEE-019-T009, X-FEE-019-T014, X-FEE-019-T018, X-FEE-019-T019, X-FEE-019-T023, X-FEE-019-T029, X-FEE-019-T033, S-FEE-019-T034, X-FEE-019-T040, X-FEE-019-T044, X-FEE-019-T046, S-FEE-019-T049, X-FEE-019-T050, X-FEE-019-T052, X-FEE-019-T056, X-FEE-019-T060, X-FEE-019-T063, S-FEE-019-T066, X-FEE-019-T067, S-FEE-019-T080, X-FEE-019-T073, X-FEE-019-T075, X-FEE-019-T076, X-FEE-019-T077, X-FEE-019-T078, X-FEE-019-T079, X-FEE-019-T081, S-FEE-019-T083, S-FEE-019-T084, X-FEE-019-T085 | Verify removal, part entitlement, refunds and accounting without duplication |
