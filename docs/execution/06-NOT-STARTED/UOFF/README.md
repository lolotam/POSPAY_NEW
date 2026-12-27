# UOFF · بيع الوحدات بلا اتصال

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/units/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `9e8c0d11beda7e934698e81ca4ceac25f2a5efc3` · original 04 → New development · D2, T4 · milestone B · acceptance pending. No admission.

## Boundary

Retain the sold unit through disconnection and allocate physical quantities only once.

No full commercial unit replay and split allocation contract

Fixture and station-document neighbors changed. This is not proof of commercial UOM replay.

Historical evidence only · No scoped pass credited here.

Original source · [specs/018-units-of-measure/spec.md](../../../../specs/018-units-of-measure/spec.md) · [specs/018-units-of-measure/plan.md](../../../../specs/018-units-of-measure/plan.md) · [specs/018-units-of-measure/tasks.md](../../../../specs/018-units-of-measure/tasks.md)

Input packages · [CHECK](../../03-DONE-TESTED/CHECK/README.md) · [OFF](../../04-DONE-UNTESTED/OFF/README.md) · [SPLIT](../../04-DONE-UNTESTED/SPLIT/README.md) · [UNIT](../../05-PARTIALLY-IMPLEMENTED/UNIT/README.md)

Decision IDs · G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order · Issues — · Gates B4

## Work contract

Persist versioned quantities, replay against original evidence and allocate each physical quantity once

- فاتورة مؤجلة تظهر الوحدة والسعر والكمية وحالة التعارض للكاشير المصرح
- /api/pos/offline/sync
- حفظ نسخة المعامل والمفتاح والسطر الأصلي ونصيب التقسيم. مطابقة صلاحية الجهاز وحجز الكميات عند التزامن
- غيّر المعامل بعد البيع ثم أعد الاتصال مرتين مع رد مرتبط. تُطبق القيم الأصلية أو يظهر رفض واضح دون أثر مكرر

Read before proposing writes · [src/lib/db/test-support/restaurant-bill-split-fixture.ts](../../../../src/lib/db/test-support/restaurant-bill-split-fixture.ts) · [src/lib/pos/offline/documents.ts](../../../../src/lib/pos/offline/documents.ts) · [drizzle/0175_restaurant_bill_split.sql](../../../../drizzle/0175_restaurant_bill_split.sql) · [drizzle/0183_units_of_measure.sql](../../../../drizzle/0183_units_of_measure.sql) · [drizzle/0184_uom_legacy_lines_unguarded.sql](../../../../drizzle/0184_uom_legacy_lines_unguarded.sql) · [src/app/api/pos/offline/sync/route.ts](../../../../src/app/api/pos/offline/sync/route.ts) · [src/app/c/(slug)/pos/page.tsx](../../../../src/app/c/%5Bslug%5D/pos/page.tsx) · [src/lib/pos/offline/replay.ts](../../../../src/lib/pos/offline/replay.ts) · [src/lib/pos/restaurant-bill-split-apply.ts](../../../../src/lib/pos/restaurant-bill-split-apply.ts) · [src/lib/pos/restaurant-bill-split-id.ts](../../../../src/lib/pos/restaurant-bill-split-id.ts) · [src/lib/pos/restaurant-bill-split.ts](../../../../src/lib/pos/restaurant-bill-split.ts)

UI · [src/app/c/(slug)/pos/page.tsx](../../../../src/app/c/%5Bslug%5D/pos/page.tsx)

API · [src/app/api/pos/offline/sync/route.ts](../../../../src/app/api/pos/offline/sync/route.ts)

Data · item_units, pos_offline_action_events, pos_offline_actions, pos_offline_challenges, pos_offline_credentials, pos_offline_credit_allocations, pos_offline_credit_decisions, pos_offline_devices, pos_offline_grants, pos_offline_policy_receipts, pos_offline_reviews, restaurant_bill_part_lines, restaurant_bill_parts · history 0183_units_of_measure, 0184_uom_legacy_lines_unguarded, 0175_restaurant_bill_split. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · Offline commit. Proposed paths are review leads only. No write is permitted until a named task, exact file allowlist and lease are approved. Preserve caller compatibility, branch access and the original transaction lock order.

### Implementation sequence

Separate offline commercial replay from print replay. Persist approved factor, price, unit and idempotency data at sale time. Validate actor and branch again on reconnect. Replay twice after a factor change. Require one document, exact base stock and journal or explicit quarantine.

Where the cited specification is silent, deny new offline writes and seek an explicit scope decision before extending any endpoint, privilege or schema. Contract references are proposals until authorized. No blanket permission to create endpoints.

- [ ] Confirm the original clause, owner choices and missing delta with PM. Confirm source scope.
- [ ] Independent author captures a failing boundary case from the scenario below.
- [ ] Pin permissions and request validation on server and client. Add required persistence only after PM sequencing. Use exact money and quantities, idempotent keys, rollback and safe errors.
- [ ] Connect the scoped UI and services, handling stale state, concurrent writers and offline retry or explicit refusal per contract. Persist versioned quantities, replay against original evidence and allocate each physical quantity once
- [ ] Submit exact revision, diff, migration and recovery implications, independent review, integration and rollback evidence.

Candidate receipts · No direct candidate receipt linked.

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks. paired device, disconnect/reconnect and physical evidence where applicable.

Existing or adjacent suite leads · [src/lib/pos/__tests__/restaurant-bill-split.test.ts](../../../../src/lib/pos/__tests__/restaurant-bill-split.test.ts) · [e2e/tests/ui-workflows/12-restaurant-bill-split.spec.ts](../../../../e2e/tests/ui-workflows/12-restaurant-bill-split.spec.ts) · [src/app/api/__tests__/restaurant-bill-split.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split.pglite.test.ts) · [src/lib/pos/__tests__/restaurant-bill-split-residual.test.ts](../../../../src/lib/pos/__tests__/restaurant-bill-split-residual.test.ts) · [src/app/api/__tests__/restaurant-bill-split-edit.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-edit.pglite.test.ts) · [src/app/api/__tests__/restaurant-bill-split-equal.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-equal.pglite.test.ts) · [src/app/api/__tests__/restaurant-bill-split-shift.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-shift.pglite.test.ts) · [src/app/api/__tests__/restaurant-bill-split-guards.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-guards.pglite.test.ts) · [src/app/api/__tests__/restaurant-bill-split-serial.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-serial.pglite.test.ts) · [src/lib/db/__tests__/restaurant-bill-split-fixture.pglite.test.ts](../../../../src/lib/db/__tests__/restaurant-bill-split-fixture.pglite.test.ts) · [src/app/api/__tests__/restaurant-bill-split-kitchen.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-kitchen.pglite.test.ts) · [src/app/api/__tests__/restaurant-bill-split-loyalty.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-loyalty.pglite.test.ts) · [src/app/api/__tests__/restaurant-bill-split-returns.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-returns.pglite.test.ts) · [src/lib/db/__tests__/restaurant-bill-split-ancestry.pglite.test.ts](../../../../src/lib/db/__tests__/restaurant-bill-split-ancestry.pglite.test.ts) · [src/lib/pos/__tests__/restaurant-bill-split-concurrency.pg.test.ts](../../../../src/lib/pos/__tests__/restaurant-bill-split-concurrency.pg.test.ts) · [src/app/api/__tests__/restaurant-bill-split-delivery.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-delivery.pglite.test.ts) · [src/app/api/__tests__/restaurant-bill-split-realtime.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-realtime.pglite.test.ts) · [src/app/api/__tests__/restaurant-bill-split-recovery.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-recovery.pglite.test.ts) · [src/app/api/__tests__/restaurant-bill-split-terminal.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-terminal.pglite.test.ts) · [src/lib/db/__tests__/restaurant-bill-split-migration.pglite.test.ts](../../../../src/lib/db/__tests__/restaurant-bill-split-migration.pglite.test.ts) · [src/app/api/__tests__/restaurant-bill-split-reporting.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-reporting.pglite.test.ts) · [src/app/api/__tests__/restaurant-bill-split-accounting.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-accounting.pglite.test.ts) · [src/app/api/__tests__/restaurant-bill-split-components.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-components.pglite.test.ts) · [src/app/api/__tests__/restaurant-bill-split-on-account.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-on-account.pglite.test.ts) · [src/app/api/__tests__/restaurant-bill-split-settlement.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-settlement.pglite.test.ts) · [src/app/api/__tests__/restaurant-bill-split-sale-detail.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-sale-detail.pglite.test.ts) · [src/app/api/__tests__/restaurant-bill-split-redistribute.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-redistribute.pglite.test.ts) · [src/app/api/__tests__/restaurant-bill-split-delivery-void.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-delivery-void.pglite.test.ts) · [src/app/api/__tests__/restaurant-bill-split-serial-payment.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-serial-payment.pglite.test.ts) · [src/lib/db/__tests__/restaurant-bill-split-delivery-ancestry.pglite.test.ts](../../../../src/lib/db/__tests__/restaurant-bill-split-delivery-ancestry.pglite.test.ts) · [src/lib/billing/__tests__/delete-tenant-restaurant-bill-split.pglite.test.ts](../../../../src/lib/billing/__tests__/delete-tenant-restaurant-bill-split.pglite.test.ts)

Missing proof · No verified end-to-end suite for new capability. Existing links concern legacy or adjacent paths. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Queue a versioned unit sale and linked return offline, edit the factor online and reconnect twice. Require original conversion or explicit controlled refusal, never a silent fallback.
- [ ] Integration · Persist versioned quantities, replay against original evidence and allocate each physical quantity once Check inputs CHECK, OFF, SPLIT, UNIT against the same revision.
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

DoD · Persist versioned quantities, replay against original evidence and allocate each physical quantity once All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

Use the package exit above. PM must resolve missing source links before admission.

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 8 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `UOFF-018-T084` | P2 · T4 | BACKLOG | — | test-design · Tests first · 018:T084, 018:T085 |
| `X-UOFF-018-T125` | P2 · D2 | BACKLOG | — | gap-review · Implementation · 018:T125 |
| `X-UOFF-018-T126` | P2 · D2 | BACKLOG | — | gap-review · Implementation · 018:T126 |
| `REQ-UOFF-018-FR-105` | P1 · PM | BACKLOG | — | Resolve 018:FR-105 |
| `X-UOFF-018-T127` | P2 · D2 | BACKLOG | X-UOFF-018-T125, X-UOFF-018-T126 | build · Phase 11 — Offline evidence and reconciliation · 018:T127, 018:T128 |
| `X-UOFF-018-T129` | P2 · D2 | BACKLOG | X-UOFF-018-T125, X-UOFF-018-T126 | build · Phase 11 — Offline evidence and reconciliation · 018:T129 |
| `UOFF-DELIVER` | P2 · D2 | HELD | CHECK-ACCEPT, OFF-ACCEPT, REQ-UOFF-018-FR-105, SPLIT-ACCEPT, UNIT-ACCEPT, UOFF-018-T084, X-UOFF-018-T125, X-UOFF-018-T126, X-UOFF-018-T127, X-UOFF-018-T129 | Persist versioned quantities, replay against original evidence and allocate each physical quantity once |
| `UOFF-ACCEPT` | P2 · T4 | HELD | CHECK-ACCEPT, OFF-ACCEPT, SPLIT-ACCEPT, UNIT-ACCEPT, UOFF-DELIVER | Persist versioned quantities, replay against original evidence and allocate each physical quantity once |
