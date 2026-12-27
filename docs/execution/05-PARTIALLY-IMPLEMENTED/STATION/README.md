# STATION · محطات المطبخ

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/kitchen/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `9e8c0d11beda7e934698e81ca4ceac25f2a5efc3` · original 03 → Complete existing work · D1, T3 · milestone A · acceptance pending. No admission.

## Boundary

Preserve preparation state, routing, claim ownership and corrections while station activation is held.

Routing, progress and station receipts behind enable refusal

Station original claim, print handling and manual/auto print UI imported. Activation disabled. Require failed-station timestamp investigation, real PostgreSQL concurrency and printer proof.

Historical evidence only · No scoped pass credited here.

Original source · [specs/022-kitchen-stations/spec.md](../../../../specs/022-kitchen-stations/spec.md) · [specs/022-kitchen-stations/plan.md](../../../../specs/022-kitchen-stations/plan.md) · [specs/022-kitchen-stations/tasks.md](../../../../specs/022-kitchen-stations/tasks.md)

Input packages · [KDS](../../04-DONE-UNTESTED/KDS/README.md) · [OFF](../../04-DONE-UNTESTED/OFF/README.md)

Decision IDs · G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, GUARD_034, Lock order · Issues SPEC-005 · Gates B10

## Work contract

Finish original station claims, device reservations, print UI, race and settlement proof before authorized activation

- إبقاء المنع في الإعدادات وPUT حتى توقيع 022 T040 وT075–T084 وقرار التفعيل
- اختبر المسار القديم ثم أصل طباعة واحد لكل محطة على جهازين وتسوية الانقطاع

Read before proposing writes · [messages/ar/print.json](../../../../messages/ar/print.json) · [messages/ar/restaurant.json](../../../../messages/ar/restaurant.json) · [messages/en/print.json](../../../../messages/en/print.json) · [messages/en/restaurant.json](../../../../messages/en/restaurant.json) · [src/components/restaurant/KitchenAutoPrintToggle.tsx](../../../../src/components/restaurant/KitchenAutoPrintToggle.tsx) · [src/components/restaurant/KitchenPrintActions.tsx](../../../../src/components/restaurant/KitchenPrintActions.tsx) · [src/components/restaurant/KitchenPrintBaseline.tsx](../../../../src/components/restaurant/KitchenPrintBaseline.tsx) · [src/hooks/useKitchenAutoPrint.ts](../../../../src/hooks/useKitchenAutoPrint.ts) · [src/hooks/useKitchenTicket.ts](../../../../src/hooks/useKitchenTicket.ts) · [src/lib/validation/schemas/restaurant.ts](../../../../src/lib/validation/schemas/restaurant.ts) · [drizzle/0191_kitchen_stations.sql](../../../../drizzle/0191_kitchen_stations.sql) · [src/app/api/branches/(id)/kitchen-stations/route.ts](../../../../src/app/api/branches/%5Bid%5D/kitchen-stations/route.ts) · [src/app/api/branches/kitchen-stations/route.ts](../../../../src/app/api/branches/kitchen-stations/route.ts) · [src/app/c/(slug)/restaurant/kitchen-stations/page.tsx](../../../../src/app/c/%5Bslug%5D/restaurant/kitchen-stations/page.tsx) · [src/lib/pos/kitchen-routing.ts](../../../../src/lib/pos/kitchen-routing.ts) · [src/lib/pos/kitchen-station-progress.ts](../../../../src/lib/pos/kitchen-station-progress.ts) · [src/lib/pos/kitchen-stations.ts](../../../../src/lib/pos/kitchen-stations.ts) · [src/lib/pos/offline/station-receipts.ts](../../../../src/lib/pos/offline/station-receipts.ts) · [src/lib/validation/schemas/kitchen-stations.ts](../../../../src/lib/validation/schemas/kitchen-stations.ts)

UI · [src/app/c/(slug)/restaurant/kitchen-stations/page.tsx](../../../../src/app/c/%5Bslug%5D/restaurant/kitchen-stations/page.tsx)

API · [src/app/api/branches/(id)/kitchen-stations/route.ts](../../../../src/app/api/branches/%5Bid%5D/kitchen-stations/route.ts) · [src/app/api/branches/kitchen-stations/route.ts](../../../../src/app/api/branches/kitchen-stations/route.ts)

Data · branches, kitchen_order_items, kitchen_orders, kitchen_station_assignments, kitchen_station_portions, kitchen_stations · history 0191_kitchen_stations. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · Sales commit, Kitchen, Offline commit. Proposed paths are review leads only. No write is permitted until a named task, exact file allowlist and lease are approved. Preserve caller compatibility, branch access and the original transaction lock order.

### Implementation sequence

Maintain the 409 activation guard. Separate station assignment, dispatch, scoped read, original claim and reprint. Reproduce TEST-003, prove scope isolation and stale route rollback, then verify disconnect and device output before any activation decision.

Where the cited specification is silent, deny new offline writes and seek an explicit scope decision before extending any endpoint, privilege or schema. Contract references are proposals until authorized. No blanket permission to create endpoints.

- [ ] Confirm the original clause, owner choices and missing delta with PM. GUARD_034 — no activation. Require settlement, correction, print and device evidence.
- [ ] Independent author captures a failing boundary case from the scenario below.
- [ ] Pin permissions and request validation on server and client. Add required persistence only after PM sequencing. Use exact money and quantities, idempotent keys, rollback and safe errors.
- [ ] Connect the scoped UI and services, handling stale state, concurrent writers and offline retry or explicit refusal per contract. Finish original station claims, device reservations, print UI, race and settlement proof before authorized activation
- [ ] Submit exact revision, diff, migration and recovery implications, independent review, integration and rollback evidence.

Candidate receipts · src/app/api/__tests__/kitchen-stations-offline-print.pglite.test.ts ('passed', {'passed': 6}) · src/app/api/__tests__/kitchen-stations-print.pglite.test.ts ('failed', {'passed': 5, 'failed': 1}) · src/components/restaurant/__tests__/KitchenStationPrintActions.test.tsx ('passed', {'passed': 189}) · src/hooks/__tests__/useKitchenStationAutoPrint.test.tsx ('passed', {'passed': 102}) · src/lib/pos/__tests__/kitchen-stations-print-concurrency.pg.test.ts ('passed', {'passed': 9}) · src/lib/pos/__tests__/offline-station-print.test.ts ('passed', {'passed': 54}) · src/lib/print/__tests__/kitchen-station-documents.test.ts ('passed', {'passed': 10})

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks. paired device, disconnect/reconnect and physical evidence where applicable.

Existing or adjacent suite leads · [src/app/api/__tests__/kitchen-stations-bulk.pglite.test.ts](../../../../src/app/api/__tests__/kitchen-stations-bulk.pglite.test.ts) · [src/app/api/__tests__/kitchen-stations-board.pglite.test.ts](../../../../src/app/api/__tests__/kitchen-stations-board.pglite.test.ts) · [src/app/api/__tests__/kitchen-stations-money.pglite.test.ts](../../../../src/app/api/__tests__/kitchen-stations-money.pglite.test.ts) · [src/app/api/__tests__/kitchen-stations-split.pglite.test.ts](../../../../src/app/api/__tests__/kitchen-stations-split.pglite.test.ts) · [src/lib/db/__tests__/kitchen-stations-legacy.pglite.test.ts](../../../../src/lib/db/__tests__/kitchen-stations-legacy.pglite.test.ts) · [src/app/api/__tests__/kitchen-stations-config.pglite.test.ts](../../../../src/app/api/__tests__/kitchen-stations-config.pglite.test.ts) · [src/lib/pos/__tests__/kitchen-stations-send-feedback.test.ts](../../../../src/lib/pos/__tests__/kitchen-stations-send-feedback.test.ts) · [src/lib/db/__tests__/kitchen-stations-isolation.pglite.test.ts](../../../../src/lib/db/__tests__/kitchen-stations-isolation.pglite.test.ts) · [src/lib/db/__tests__/kitchen-stations-migration.pglite.test.ts](../../../../src/lib/db/__tests__/kitchen-stations-migration.pglite.test.ts) · [src/app/api/__tests__/kitchen-stations-departure.pglite.test.ts](../../../../src/app/api/__tests__/kitchen-stations-departure.pglite.test.ts) · [src/app/api/__tests__/kitchen-stations-lifecycle.pglite.test.ts](../../../../src/app/api/__tests__/kitchen-stations-lifecycle.pglite.test.ts) · [src/app/api/__tests__/kitchen-stations-settlement.pglite.test.ts](../../../../src/app/api/__tests__/kitchen-stations-settlement.pglite.test.ts) · [src/app/api/__tests__/kitchen-stations-submission.pglite.test.ts](../../../../src/app/api/__tests__/kitchen-stations-submission.pglite.test.ts) · [src/app/api/__tests__/kitchen-stations-corrections.pglite.test.ts](../../../../src/app/api/__tests__/kitchen-stations-corrections.pglite.test.ts) · [src/app/api/__tests__/kitchen-stations-permissions.pglite.test.ts](../../../../src/app/api/__tests__/kitchen-stations-permissions.pglite.test.ts) · [src/app/api/__tests__/kitchen-stations-preparation.pglite.test.ts](../../../../src/app/api/__tests__/kitchen-stations-preparation.pglite.test.ts) · [src/app/api/__tests__/kitchen-stations-retractions.pglite.test.ts](../../../../src/app/api/__tests__/kitchen-stations-retractions.pglite.test.ts) · [src/app/api/__tests__/kitchen-stations-return-void.pglite.test.ts](../../../../src/app/api/__tests__/kitchen-stations-return-void.pglite.test.ts) · [src/app/api/__tests__/kitchen-stations-send-guards.pglite.test.ts](../../../../src/app/api/__tests__/kitchen-stations-send-guards.pglite.test.ts) · [src/app/api/__tests__/kitchen-stations-cancellation.pglite.test.ts](../../../../src/app/api/__tests__/kitchen-stations-cancellation.pglite.test.ts) · [src/app/api/__tests__/kitchen-stations-offline-replay.pglite.test.ts](../../../../src/app/api/__tests__/kitchen-stations-offline-replay.pglite.test.ts) · [src/app/api/__tests__/kitchen-stations-offline-review.pglite.test.ts](../../../../src/app/api/__tests__/kitchen-stations-offline-review.pglite.test.ts) · [src/app/api/__tests__/kitchen-stations-reconciliation.pglite.test.ts](../../../../src/app/api/__tests__/kitchen-stations-reconciliation.pglite.test.ts) · [src/lib/pos/__tests__/kitchen-stations-config-concurrency.pg.test.ts](../../../../src/lib/pos/__tests__/kitchen-stations-config-concurrency.pg.test.ts) · [src/app/api/__tests__/kitchen-stations-config-conflict.pglite.test.ts](../../../../src/app/api/__tests__/kitchen-stations-config-conflict.pglite.test.ts) · [src/lib/pos/__tests__/kitchen-stations-offline-concurrency.pg.test.ts](../../../../src/lib/pos/__tests__/kitchen-stations-offline-concurrency.pg.test.ts) · [src/app/api/__tests__/kitchen-stations-offline-snapshot.pglite.test.ts](../../../../src/app/api/__tests__/kitchen-stations-offline-snapshot.pglite.test.ts) · [src/app/api/__tests__/kitchen-stations-offline-resolution.pglite.test.ts](../../../../src/app/api/__tests__/kitchen-stations-offline-resolution.pglite.test.ts) · [src/app/api/__tests__/kitchen-stations-offline-settlement.pglite.test.ts](../../../../src/app/api/__tests__/kitchen-stations-offline-settlement.pglite.test.ts) · [src/lib/pos/__tests__/kitchen-stations-settlement-concurrency.pg.test.ts](../../../../src/lib/pos/__tests__/kitchen-stations-settlement-concurrency.pg.test.ts) · [src/app/api/__tests__/kitchen-stations-settlement-rollback.pglite.test.ts](../../../../src/app/api/__tests__/kitchen-stations-settlement-rollback.pglite.test.ts) · [src/app/api/__tests__/kitchen-stations-submission-recovery.pglite.test.ts](../../../../src/app/api/__tests__/kitchen-stations-submission-recovery.pglite.test.ts) · [src/lib/pos/__tests__/kitchen-routing.test.ts](../../../../src/lib/pos/__tests__/kitchen-routing.test.ts) · [src/lib/pos/__tests__/kitchen-station-progress.test.ts](../../../../src/lib/pos/__tests__/kitchen-station-progress.test.ts) · [src/lib/pos/__tests__/offline-station-receipts.test.ts](../../../../src/lib/pos/__tests__/offline-station-receipts.test.ts) · [src/app/api/__tests__/kitchen-stations-offline-print.pglite.test.ts](../../../../src/app/api/__tests__/kitchen-stations-offline-print.pglite.test.ts) · [src/app/api/__tests__/kitchen-stations-print.pglite.test.ts](../../../../src/app/api/__tests__/kitchen-stations-print.pglite.test.ts) · [src/components/restaurant/__tests__/KitchenStationPrintActions.test.tsx](../../../../src/components/restaurant/__tests__/KitchenStationPrintActions.test.tsx) · [src/hooks/__tests__/useKitchenStationAutoPrint.test.tsx](../../../../src/hooks/__tests__/useKitchenStationAutoPrint.test.tsx) · [src/lib/pos/__tests__/kitchen-stations-print-concurrency.pg.test.ts](../../../../src/lib/pos/__tests__/kitchen-stations-print-concurrency.pg.test.ts) · [src/lib/pos/__tests__/offline-station-print.test.ts](../../../../src/lib/pos/__tests__/offline-station-print.test.ts) · [src/lib/print/__tests__/kitchen-station-documents.test.ts](../../../../src/lib/print/__tests__/kitchen-station-documents.test.ts)

Missing proof · Inspect linked assertions and supplement missing journey coverage before execution. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Exercise direct PUT and the settings UI with the activation guard on. Check default-off behavior and legacy flow. Require signed 022 T040 and T075–T084 before any authorized release.
- [ ] Integration · Finish original station claims, device reservations, print UI, race and settlement proof before authorized activation Check inputs KDS, OFF against the same revision.
- [ ] Isolation · Repeat the primary request with a foreign tenant ID, wrong branch and revoked permission. Expect denial and no foreign changes.
- [ ] Failure · Reject an invalid boundary and simulate interruption. Re-read state and prove no partial write or private error disclosure.
- [ ] Regression · Repeat the original behavior with a clean session and the affected downstream consumer. Compare with approved reference evidence.
- [ ] AC-092/093 · capture ticket, batch and scoped portion timestamps, sibling isolation, withdrawal and original/reprint outcome. Reproduce the failure at line 472 before retest.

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

DoD · Finish original station claims, device reservations, print UI, race and settlement proof before authorized activation All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

- [ ] [022:AC-001](../../../../specs/022-kitchen-stations/spec.md) · L102
- [ ] [022:AC-002](../../../../specs/022-kitchen-stations/spec.md) · L103
- [ ] [022:AC-003](../../../../specs/022-kitchen-stations/spec.md) · L104
- [ ] [022:AC-004](../../../../specs/022-kitchen-stations/spec.md) · L105
- [ ] [022:AC-005](../../../../specs/022-kitchen-stations/spec.md) · L106
- [ ] [022:AC-006](../../../../specs/022-kitchen-stations/spec.md) · L107
- [ ] [022:AC-007](../../../../specs/022-kitchen-stations/spec.md) · L108
- [ ] [022:AC-008](../../../../specs/022-kitchen-stations/spec.md) · L109
- [ ] [022:AC-009](../../../../specs/022-kitchen-stations/spec.md) · L110
- [ ] [022:AC-010](../../../../specs/022-kitchen-stations/spec.md) · L111
- [ ] [022:AC-011](../../../../specs/022-kitchen-stations/spec.md) · L112
- [ ] [022:AC-012](../../../../specs/022-kitchen-stations/spec.md) · L122
- [ ] [022:AC-013](../../../../specs/022-kitchen-stations/spec.md) · L123
- [ ] [022:AC-014](../../../../specs/022-kitchen-stations/spec.md) · L124
- [ ] [022:AC-015](../../../../specs/022-kitchen-stations/spec.md) · L125
- [ ] [022:AC-016](../../../../specs/022-kitchen-stations/spec.md) · L126
- [ ] [022:AC-017](../../../../specs/022-kitchen-stations/spec.md) · L127
- [ ] [022:AC-018](../../../../specs/022-kitchen-stations/spec.md) · L128
- [ ] [022:AC-019](../../../../specs/022-kitchen-stations/spec.md) · L129
- [ ] [022:AC-020](../../../../specs/022-kitchen-stations/spec.md) · L130
- [ ] [022:AC-021](../../../../specs/022-kitchen-stations/spec.md) · L131
- [ ] [022:AC-022](../../../../specs/022-kitchen-stations/spec.md) · L132
- [ ] [022:AC-023](../../../../specs/022-kitchen-stations/spec.md) · L133
- [ ] [022:AC-024](../../../../specs/022-kitchen-stations/spec.md) · L134
- [ ] [022:AC-025](../../../../specs/022-kitchen-stations/spec.md) · L144
- [ ] [022:AC-026](../../../../specs/022-kitchen-stations/spec.md) · L145
- [ ] [022:AC-027](../../../../specs/022-kitchen-stations/spec.md) · L146
- [ ] [022:AC-028](../../../../specs/022-kitchen-stations/spec.md) · L147
- [ ] [022:AC-029](../../../../specs/022-kitchen-stations/spec.md) · L148
- [ ] [022:AC-030](../../../../specs/022-kitchen-stations/spec.md) · L149
- [ ] [022:AC-031](../../../../specs/022-kitchen-stations/spec.md) · L150
- [ ] [022:AC-032](../../../../specs/022-kitchen-stations/spec.md) · L151
- [ ] [022:AC-033](../../../../specs/022-kitchen-stations/spec.md) · L152
- [ ] [022:AC-034](../../../../specs/022-kitchen-stations/spec.md) · L153
- [ ] [022:AC-035](../../../../specs/022-kitchen-stations/spec.md) · L154
- [ ] [022:AC-036](../../../../specs/022-kitchen-stations/spec.md) · L155
- [ ] [022:AC-037](../../../../specs/022-kitchen-stations/spec.md) · L156
- [ ] [022:AC-038](../../../../specs/022-kitchen-stations/spec.md) · L157
- [ ] [022:AC-039](../../../../specs/022-kitchen-stations/spec.md) · L158
- [ ] [022:AC-040](../../../../specs/022-kitchen-stations/spec.md) · L168
- [ ] [022:AC-041](../../../../specs/022-kitchen-stations/spec.md) · L169
- [ ] [022:AC-042](../../../../specs/022-kitchen-stations/spec.md) · L170
- [ ] [022:AC-043](../../../../specs/022-kitchen-stations/spec.md) · L171
- [ ] [022:AC-044](../../../../specs/022-kitchen-stations/spec.md) · L172
- [ ] [022:AC-045](../../../../specs/022-kitchen-stations/spec.md) · L173
- [ ] [022:AC-046](../../../../specs/022-kitchen-stations/spec.md) · L174
- [ ] [022:AC-047](../../../../specs/022-kitchen-stations/spec.md) · L184
- [ ] [022:AC-048](../../../../specs/022-kitchen-stations/spec.md) · L185
- [ ] [022:AC-049](../../../../specs/022-kitchen-stations/spec.md) · L186
- [ ] [022:AC-050](../../../../specs/022-kitchen-stations/spec.md) · L187
- [ ] [022:AC-051](../../../../specs/022-kitchen-stations/spec.md) · L188
- [ ] [022:AC-052](../../../../specs/022-kitchen-stations/spec.md) · L189
- [ ] [022:AC-053](../../../../specs/022-kitchen-stations/spec.md) · L190
- [ ] [022:AC-054](../../../../specs/022-kitchen-stations/spec.md) · L191
- [ ] [022:AC-055](../../../../specs/022-kitchen-stations/spec.md) · L192
- [ ] [022:AC-056](../../../../specs/022-kitchen-stations/spec.md) · L193
- [ ] [022:AC-057](../../../../specs/022-kitchen-stations/spec.md) · L194
- [ ] [022:AC-058](../../../../specs/022-kitchen-stations/spec.md) · L195
- [ ] [022:AC-059](../../../../specs/022-kitchen-stations/spec.md) · L205
- [ ] [022:AC-060](../../../../specs/022-kitchen-stations/spec.md) · L206
- [ ] [022:AC-061](../../../../specs/022-kitchen-stations/spec.md) · L207
- [ ] [022:AC-062](../../../../specs/022-kitchen-stations/spec.md) · L208
- [ ] [022:AC-063](../../../../specs/022-kitchen-stations/spec.md) · L209
- [ ] [022:AC-064](../../../../specs/022-kitchen-stations/spec.md) · L210
- [ ] [022:AC-065](../../../../specs/022-kitchen-stations/spec.md) · L211
- [ ] [022:AC-066](../../../../specs/022-kitchen-stations/spec.md) · L212
- [ ] [022:AC-067](../../../../specs/022-kitchen-stations/spec.md) · L222
- [ ] [022:AC-068](../../../../specs/022-kitchen-stations/spec.md) · L223
- [ ] [022:AC-069](../../../../specs/022-kitchen-stations/spec.md) · L224
- [ ] [022:AC-070](../../../../specs/022-kitchen-stations/spec.md) · L225
- [ ] [022:AC-071](../../../../specs/022-kitchen-stations/spec.md) · L226
- [ ] [022:AC-072](../../../../specs/022-kitchen-stations/spec.md) · L227
- [ ] [022:AC-073](../../../../specs/022-kitchen-stations/spec.md) · L228
- [ ] [022:AC-074](../../../../specs/022-kitchen-stations/spec.md) · L229
- [ ] [022:AC-075](../../../../specs/022-kitchen-stations/spec.md) · L230
- [ ] [022:AC-076](../../../../specs/022-kitchen-stations/spec.md) · L231
- [ ] [022:AC-077](../../../../specs/022-kitchen-stations/spec.md) · L232
- [ ] [022:AC-078](../../../../specs/022-kitchen-stations/spec.md) · L233
- [ ] [022:AC-079](../../../../specs/022-kitchen-stations/spec.md) · L234
- [ ] [022:AC-080](../../../../specs/022-kitchen-stations/spec.md) · L244
- [ ] [022:AC-081](../../../../specs/022-kitchen-stations/spec.md) · L245
- [ ] [022:AC-082](../../../../specs/022-kitchen-stations/spec.md) · L246
- [ ] [022:AC-083](../../../../specs/022-kitchen-stations/spec.md) · L247
- [ ] [022:AC-084](../../../../specs/022-kitchen-stations/spec.md) · L248
- [ ] [022:AC-085](../../../../specs/022-kitchen-stations/spec.md) · L249
- [ ] [022:AC-086](../../../../specs/022-kitchen-stations/spec.md) · L250
- [ ] [022:AC-087](../../../../specs/022-kitchen-stations/spec.md) · L251
- [ ] [022:AC-088](../../../../specs/022-kitchen-stations/spec.md) · L252
- [ ] [022:AC-089](../../../../specs/022-kitchen-stations/spec.md) · L253
- [ ] [022:AC-090](../../../../specs/022-kitchen-stations/spec.md) · L254
- [ ] [022:AC-091](../../../../specs/022-kitchen-stations/spec.md) · L264
- [ ] [022:AC-092](../../../../specs/022-kitchen-stations/spec.md) · L265
- [ ] [022:AC-093](../../../../specs/022-kitchen-stations/spec.md) · L266
- [ ] [022:AC-094](../../../../specs/022-kitchen-stations/spec.md) · L267
- [ ] [022:AC-095](../../../../specs/022-kitchen-stations/spec.md) · L268
- [ ] [022:AC-096](../../../../specs/022-kitchen-stations/spec.md) · L269
- [ ] [022:AC-097](../../../../specs/022-kitchen-stations/spec.md) · L270
- [ ] [022:AC-098](../../../../specs/022-kitchen-stations/spec.md) · L271
- [ ] [022:AC-099](../../../../specs/022-kitchen-stations/spec.md) · L279
- [ ] [022:AC-100](../../../../specs/022-kitchen-stations/spec.md) · L280
- [ ] [022:AC-101](../../../../specs/022-kitchen-stations/spec.md) · L281
- [ ] [022:AC-102](../../../../specs/022-kitchen-stations/spec.md) · L282
- [ ] [022:AC-103](../../../../specs/022-kitchen-stations/spec.md) · L283
- [ ] [022:AC-104](../../../../specs/022-kitchen-stations/spec.md) · L284
- [ ] [022:AC-105](../../../../specs/022-kitchen-stations/spec.md) · L285
- [ ] [022:AC-106](../../../../specs/022-kitchen-stations/spec.md) · L286
- [ ] [022:AC-107](../../../../specs/022-kitchen-stations/spec.md) · L287
- [ ] [022:AC-108](../../../../specs/022-kitchen-stations/spec.md) · L288
- [ ] [022:AC-109](../../../../specs/022-kitchen-stations/spec.md) · L289
- [ ] [022:AC-110](../../../../specs/022-kitchen-stations/spec.md) · L290
- [ ] [022:AC-111](../../../../specs/022-kitchen-stations/spec.md) · L291
- [ ] [022:AC-112](../../../../specs/022-kitchen-stations/spec.md) · L292
- [ ] [022:AC-113](../../../../specs/022-kitchen-stations/spec.md) · L293
- [ ] [022:AC-114](../../../../specs/022-kitchen-stations/spec.md) · L294
- [ ] [022:AC-115](../../../../specs/022-kitchen-stations/spec.md) · L295
- [ ] [022:AC-116](../../../../specs/022-kitchen-stations/spec.md) · L296
- [ ] [022:AC-117](../../../../specs/022-kitchen-stations/spec.md) · L297
- [ ] [022:AC-118](../../../../specs/022-kitchen-stations/spec.md) · L298
- [ ] [022:AC-119](../../../../specs/022-kitchen-stations/spec.md) · L299
- [ ] [022:AC-120](../../../../specs/022-kitchen-stations/spec.md) · L300

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 80 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `X-STATION-022-T001` | P1 · PM | BACKLOG | — | investigate · Phase 1 — Setup and integration boundaries · 022:T001 |
| `STATION-022-T011` | P1 · T3 | BACKLOG | — | test-design · Implementation · 022:T011 |
| `X-STATION-022-T006` | P1 · T3 | BACKLOG | — | test-design · Tests first · 022:T006, 022:T007, 022:T008, 022:T009 |
| `X-STATION-022-T010` | P1 · T3 | BACKLOG | — | test-design · Tests first · 022:T010 |
| `X-STATION-022-T016` | P1 · T3 | BACKLOG | — | test-design · Implementation · 022:T016 |
| `X-STATION-022-T118` | P1 · T3 | BACKLOG | — | test-design · Phase 12 — Cross-cutting verification and delivery · 022:T118, 022:T119 |
| `X-STATION-022-T121` | P1 · T3 | BACKLOG | — | test-design · Phase 12 — Cross-cutting verification and delivery · 022:T121 |
| `X-STATION-022-T123` | P1 · T3 | BACKLOG | — | test-design · Phase 12 — Cross-cutting verification and delivery · 022:T123, 022:T124 |
| `X-STATION-022-T004` | P1 · PM | BACKLOG | — | investigate · Phase 1 — Setup and integration boundaries · 022:T004, 022:T005 |
| `X-STATION-022-T012` | P1 · T3 | BACKLOG | — | verify · Implementation · 022:T012, 022:T013, 022:T014, 022:T015 |
| `X-STATION-022-T017` | P1 · T3 | BACKLOG | — | verify · Implementation · 022:T017, 022:T018, 022:T019 |
| `STATION-022-T020` | P1 · T3 | BACKLOG | — | test-design · Tests first · 022:T020, 022:T021, 022:T022, 022:T023 |
| `X-STATION-022-T024` | P1 · T3 | BACKLOG | — | verify · Implementation · 022:T024 |
| `X-STATION-022-T027` | P1 · T3 | BACKLOG | — | verify · Implementation · 022:T027 |
| `X-STATION-022-T029` | P1 · T3 | BACKLOG | — | verify · Implementation · 022:T029 |
| `X-STATION-022-T030` | P1 · T3 | BACKLOG | — | test-design · Tests first · 022:T030, 022:T031, 022:T032, 022:T033 |
| `X-STATION-022-T034` | P1 · T3 | BACKLOG | — | test-design · Tests first · 022:T034 |
| `X-STATION-022-T035` | P1 · T3 | BACKLOG | — | verify · Implementation · 022:T035, 022:T036, 022:T037, 022:T038 |
| `X-STATION-022-T039` | P1 · T3 | BACKLOG | — | verify · Implementation · 022:T039 |
| `X-STATION-022-T040` | P1 · T3 | BACKLOG | — | test-design · Tests first · 022:T040, 022:T041, 022:T042, 022:T043 |
| `X-STATION-022-T044` | P1 · T3 | BACKLOG | — | test-design · Tests first · 022:T044, 022:T045 |
| `X-STATION-022-T046` | P1 · T3 | BACKLOG | — | test-design · Tests first · 022:T046 |
| `X-STATION-022-T047` | P1 · T3 | BACKLOG | — | verify · Implementation · 022:T047, 022:T048, 022:T049, 022:T050 |
| `X-STATION-022-T051` | P1 · T3 | BACKLOG | — | verify · Implementation · 022:T051, 022:T052, 022:T053 |
| `STATION-022-T054` | P1 · T3 | BACKLOG | — | test-design · Tests first · 022:T054, 022:T055, 022:T056 |
| `X-STATION-022-T057` | P1 · T3 | BACKLOG | — | verify · Implementation · 022:T057, 022:T058, 022:T059 |
| `STATION-022-T060` | P1 · T3 | BACKLOG | — | test-design · Tests first · 022:T060, 022:T061, 022:T062, 022:T063 |
| `X-STATION-022-T064` | P1 · T3 | BACKLOG | — | verify · Implementation · 022:T064, 022:T065, 022:T066, 022:T067 |
| `X-STATION-022-T068` | P1 · T3 | BACKLOG | — | verify · Implementation · 022:T068 |
| `STATION-022-T069` | P1 · T3 | BACKLOG | — | test-design · Tests first · 022:T069, 022:T070, 022:T071 |
| `X-STATION-022-T072` | P1 · T3 | BACKLOG | — | verify · Implementation · 022:T072, 022:T073, 022:T074 |
| `X-STATION-022-T075` | P1 · T3 | BACKLOG | — | test-design · Tests first · 022:T075, 022:T076, 022:T077, 022:T078 |
| `X-STATION-022-T079` | P1 · T3 | BACKLOG | — | test-design · Tests first · 022:T079, 022:T080 |
| `X-STATION-022-T081` | P1 · T3 | BACKLOG | — | verify · Implementation · 022:T081, 022:T082, 022:T083 |
| `X-STATION-022-T084` | P1 · T3 | BACKLOG | — | test-design · Implementation · 022:T084 |
| `X-STATION-022-T085` | P1 · T3 | BACKLOG | — | test-design · Tests first · 022:T085, 022:T086, 022:T087, 022:T088 |
| `X-STATION-022-T089` | P1 · T3 | BACKLOG | — | test-design · Tests first · 022:T089, 022:T090, 022:T091 |
| `X-STATION-022-T093` | P1 · T3 | BACKLOG | — | verify · Implementation · 022:T093, 022:T094, 022:T095, 022:T096 |
| `X-STATION-022-T097` | P1 · T3 | BACKLOG | — | verify · Implementation · 022:T097, 022:T098, 022:T099, 022:T100 |
| `X-STATION-022-T101` | P1 · T3 | BACKLOG | — | verify · Implementation · 022:T101 |
| `X-STATION-022-T104` | P0 · D1 | HELD | — | hold · Tests first · 022:T104, 022:T105 |
| `X-STATION-022-T107` | P0 · D1 | HELD | — | hold · Tests first · 022:T107, 022:T108 |
| `X-STATION-022-T125` | P1 · PM | BACKLOG | — | investigate · Phase 12 — Cross-cutting verification and delivery · 022:T125, 022:T126 |
| `REQ-STATION-022-FR-001` | P1 · PM | BACKLOG | — | Resolve 022:FR-001, 022:FR-005, 022:FR-006, 022:FR-007, 022:FR-008, 022:FR-009 |
| `REQ-STATION-022-FR-010` | P1 · PM | BACKLOG | — | Resolve 022:FR-010, 022:FR-011, 022:FR-012, 022:FR-013, 022:FR-014, 022:FR-015 |
| `REQ-STATION-022-FR-016` | P1 · PM | BACKLOG | — | Resolve 022:FR-016, 022:FR-017, 022:FR-018, 022:FR-019, 022:FR-020, 022:FR-021 |
| `REQ-STATION-022-FR-022` | P1 · PM | BACKLOG | — | Resolve 022:FR-022, 022:FR-023, 022:FR-024, 022:FR-025, 022:FR-026, 022:FR-027 |
| `REQ-STATION-022-FR-028` | P1 · PM | BACKLOG | — | Resolve 022:FR-028, 022:FR-029, 022:FR-030, 022:FR-031, 022:FR-032, 022:FR-033 |
| `REQ-STATION-022-FR-034` | P1 · PM | BACKLOG | — | Resolve 022:FR-034, 022:FR-035, 022:FR-036, 022:FR-037, 022:FR-038, 022:FR-039 |
| `REQ-STATION-022-FR-040` | P1 · PM | BACKLOG | — | Resolve 022:FR-040, 022:FR-041, 022:FR-042, 022:FR-043, 022:FR-044, 022:FR-045 |
| `REQ-STATION-022-FR-046` | P1 · PM | BACKLOG | — | Resolve 022:FR-046, 022:FR-047, 022:FR-048, 022:FR-049, 022:FR-050, 022:FR-051 |
| `REQ-STATION-022-FR-052` | P1 · PM | BACKLOG | — | Resolve 022:FR-052, 022:FR-053, 022:FR-054, 022:FR-055, 022:FR-056, 022:FR-057 |
| `REQ-STATION-022-FR-058` | P1 · PM | BACKLOG | — | Resolve 022:FR-058, 022:FR-059, 022:FR-060, 022:FR-061, 022:FR-062, 022:FR-063 |
| `REQ-STATION-022-FR-064` | P1 · PM | BACKLOG | — | Resolve 022:FR-064, 022:FR-065, 022:FR-066, 022:FR-067, 022:FR-068, 022:FR-069 |
| `REQ-STATION-022-FR-070` | P1 · PM | BACKLOG | — | Resolve 022:FR-070, 022:FR-071, 022:FR-072, 022:FR-073, 022:FR-074, 022:FR-075 |
| `REQ-STATION-022-FR-076` | P1 · PM | BACKLOG | — | Resolve 022:FR-076, 022:FR-077, 022:FR-078, 022:FR-079, 022:FR-080, 022:FR-081 |
| `REQ-STATION-022-FR-082` | P1 · PM | BACKLOG | — | Resolve 022:FR-082, 022:FR-083, 022:FR-084, 022:FR-085, 022:FR-086, 022:FR-087 |
| `REQ-STATION-022-FR-088` | P1 · PM | BACKLOG | — | Resolve 022:FR-088, 022:FR-089, 022:FR-090, 022:FR-091, 022:FR-092, 022:FR-093 |
| `REQ-STATION-022-FR-094` | P1 · PM | BACKLOG | — | Resolve 022:FR-094, 022:FR-095, 022:FR-096, 022:FR-097, 022:FR-098, 022:FR-099 |
| `REQ-STATION-022-FR-100` | P1 · PM | BACKLOG | — | Resolve 022:FR-100, 022:FR-101, 022:FR-102, 022:FR-103, 022:FR-104, 022:FR-105 |
| `REQ-STATION-022-FR-106` | P1 · PM | BACKLOG | — | Resolve 022:FR-106, 022:FR-107, 022:FR-108, 022:FR-109, 022:FR-110, 022:FR-111 |
| `REQ-STATION-022-FR-112` | P1 · PM | BACKLOG | — | Resolve 022:FR-112, 022:SC-001, 022:SC-002, 022:SC-003, 022:SC-004, 022:SC-005 |
| `REQ-STATION-022-SC-006` | P1 · PM | BACKLOG | — | Resolve 022:SC-006, 022:SC-007, 022:SC-008, 022:SC-009, 022:SC-010, 022:SC-011 |
| `REQ-STATION-022-SC-012` | P1 · PM | BACKLOG | — | Resolve 022:SC-012, 022:SC-013, 022:SC-014, 022:SC-015 |
| `PM-SPEC-005` | P0 · PM | BACKLOG | — | Original print paths and hooks exist. Activation still intentionally returns 409. Scoped timestamp regression is open. |
| `STATION-022-T002` | P1 · D1 | HELD | STATION-022-T011, X-STATION-022-T006, X-STATION-022-T010, X-STATION-022-T016, X-STATION-022-T118, X-STATION-022-T121, X-STATION-022-T123 | gap-review · Phase 1 — Setup and integration boundaries · 022:T002, 022:T003 |
| `X-STATION-022-T025` | P1 · D1 | HELD | STATION-022-T002, STATION-022-T020 | build · Implementation · 022:T025, 022:T026 |
| `X-STATION-022-T028` | P1 · D1 | HELD | STATION-022-T002, STATION-022-T020 | build · Implementation · 022:T028 |
| `X-STATION-022-T106` | P1 · D1 | HELD | X-STATION-022-T025, X-STATION-022-T028 | build · Tests first · 022:T106 |
| `X-STATION-022-T109` | P1 · D1 | HELD | X-STATION-022-T025, X-STATION-022-T028 | build · Tests first · 022:T109 |
| `X-STATION-022-T110` | P0 · D1 | HELD | X-STATION-022-T104, X-STATION-022-T106, X-STATION-022-T107, X-STATION-022-T109 | hold · Implementation · 022:T110, 022:T111 |
| `X-STATION-022-T112` | P0 · D1 | HELD | X-STATION-022-T104, X-STATION-022-T106, X-STATION-022-T107, X-STATION-022-T109 | hold · Implementation · 022:T112 |
| `X-STATION-022-T113` | P1 · D1 | HELD | X-STATION-022-T025, X-STATION-022-T028, X-STATION-022-T104, X-STATION-022-T106, X-STATION-022-T107, X-STATION-022-T109 | build · Implementation · 022:T113 |
| `X-STATION-022-T114` | P1 · D1 | HELD | X-STATION-022-T025, X-STATION-022-T028, X-STATION-022-T104, X-STATION-022-T106, X-STATION-022-T107, X-STATION-022-T109 | build · Implementation · 022:T114, 022:T115 |
| `X-STATION-022-T116` | P1 · D1 | HELD | STATION-022-T011, X-STATION-022-T006, X-STATION-022-T010, X-STATION-022-T016, X-STATION-022-T106, X-STATION-022-T109, X-STATION-022-T113, X-STATION-022-T114, X-STATION-022-T118, X-STATION-022-T121, X-STATION-022-T123 | build · Phase 12 — Cross-cutting verification and delivery · 022:T116, 022:T117 |
| `X-STATION-022-T120` | P1 · D1 | HELD | STATION-022-T011, X-STATION-022-T006, X-STATION-022-T010, X-STATION-022-T016, X-STATION-022-T106, X-STATION-022-T109, X-STATION-022-T113, X-STATION-022-T114, X-STATION-022-T118, X-STATION-022-T121, X-STATION-022-T123 | build · Phase 12 — Cross-cutting verification and delivery · 022:T120 |
| `X-STATION-022-T122` | P1 · D1 | HELD | STATION-022-T011, X-STATION-022-T006, X-STATION-022-T010, X-STATION-022-T016, X-STATION-022-T106, X-STATION-022-T109, X-STATION-022-T113, X-STATION-022-T114, X-STATION-022-T118, X-STATION-022-T121, X-STATION-022-T123 | build · Phase 12 — Cross-cutting verification and delivery · 022:T122 |
| `STATION-DELIVER` | P1 · D1 | HELD | KDS-ACCEPT, OFF-ACCEPT, REQ-STATION-022-FR-001, REQ-STATION-022-FR-010, REQ-STATION-022-FR-016, REQ-STATION-022-FR-022, REQ-STATION-022-FR-028, REQ-STATION-022-FR-034, REQ-STATION-022-FR-040, REQ-STATION-022-FR-046, REQ-STATION-022-FR-052, REQ-STATION-022-FR-058, REQ-STATION-022-FR-064, REQ-STATION-022-FR-070, REQ-STATION-022-FR-076, REQ-STATION-022-FR-082, REQ-STATION-022-FR-088, REQ-STATION-022-FR-094, REQ-STATION-022-FR-100, REQ-STATION-022-FR-106, REQ-STATION-022-FR-112, REQ-STATION-022-SC-006, REQ-STATION-022-SC-012, STATION-022-T002, STATION-022-T011, STATION-022-T020, STATION-022-T054, STATION-022-T060, STATION-022-T069, X-STATION-022-T001, X-STATION-022-T004, X-STATION-022-T006, X-STATION-022-T010, X-STATION-022-T012, X-STATION-022-T016, X-STATION-022-T017, X-STATION-022-T024, X-STATION-022-T025, X-STATION-022-T027, X-STATION-022-T028, X-STATION-022-T029, X-STATION-022-T030, X-STATION-022-T034, X-STATION-022-T035, X-STATION-022-T039, X-STATION-022-T040, X-STATION-022-T044, X-STATION-022-T046, X-STATION-022-T047, X-STATION-022-T051, X-STATION-022-T057, X-STATION-022-T064, X-STATION-022-T068, X-STATION-022-T072, X-STATION-022-T075, X-STATION-022-T079, X-STATION-022-T081, X-STATION-022-T084, X-STATION-022-T085, X-STATION-022-T089, X-STATION-022-T093, X-STATION-022-T097, X-STATION-022-T101, X-STATION-022-T104, X-STATION-022-T106, X-STATION-022-T107, X-STATION-022-T109, X-STATION-022-T110, X-STATION-022-T112, X-STATION-022-T113, X-STATION-022-T114, X-STATION-022-T116, X-STATION-022-T118, X-STATION-022-T120, X-STATION-022-T121, X-STATION-022-T122, X-STATION-022-T123, X-STATION-022-T125 | Finish original station claims, device reservations, print UI, race and settlement proof before authorized activation |
| `STATION-ACCEPT` | P1 · T3 | HELD | KDS-ACCEPT, OFF-ACCEPT, STATION-DELIVER | Finish original station claims, device reservations, print UI, race and settlement proof before authorized activation |
| `PM-B10` | P0 · PM | HELD | HAND-ACCEPT, PM-SPEC-005, STATION-ACCEPT | STATION · Activation |
