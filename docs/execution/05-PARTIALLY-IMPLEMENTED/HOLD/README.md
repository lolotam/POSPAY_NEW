# HOLD · تعليق البيع واستئنافه

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/units/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `6613847dab4890613798e88b46a9987d183c8380` · original 03 → Complete existing work · D1, T3 · milestone A · acceptance pending. No admission.

## Boundary

Keep structured and legacy cart data recoverable while preserving the documented freeze.

Structured and legacy hold parsing and resume hooks

No direct product delta identified. Carry prior provisional classification, no new acceptance.

Historical evidence only · No scoped pass credited here.

Original source · [specs/018-units-of-measure/spec.md](../../../../specs/018-units-of-measure/spec.md) · [specs/018-units-of-measure/plan.md](../../../../specs/018-units-of-measure/plan.md) · [specs/018-units-of-measure/tasks.md](../../../../specs/018-units-of-measure/tasks.md)

Input packages · [CHECK](../../03-DONE-TESTED/CHECK/README.md)

Decision IDs · G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, G3, Lock order · Issues SPEC-003 · Gates B3

## Work contract

Resolve G3 freeze with recorded authority and reconcile enabled readers, UI and release state

- 018 T067 وT069 معلّقتان. لا كتابة جديدة قبل القرار
- اقرأ عربة قديمة بعد تغيير المعامل وارفض الإجراء الممنوع دون تعديل

Read before proposing writes · [drizzle/0033_held_sales_expiration.sql](../../../../drizzle/0033_held_sales_expiration.sql) · [drizzle/0183_units_of_measure.sql](../../../../drizzle/0183_units_of_measure.sql) · [drizzle/0184_uom_legacy_lines_unguarded.sql](../../../../drizzle/0184_uom_legacy_lines_unguarded.sql) · [src/app/api/cron/cleanup-held-sales/route.ts](../../../../src/app/api/cron/cleanup-held-sales/route.ts) · [src/app/api/held-sales/(id)/route.ts](../../../../src/app/api/held-sales/%5Bid%5D/route.ts) · [src/app/api/held-sales/route.ts](../../../../src/app/api/held-sales/route.ts) · [src/app/c/(slug)/pos/page.tsx](../../../../src/app/c/%5Bslug%5D/pos/page.tsx) · [src/lib/held-sales/references.ts](../../../../src/lib/held-sales/references.ts) · [src/lib/held-sales/revision.ts](../../../../src/lib/held-sales/revision.ts) · [src/lib/uom/holds.ts](../../../../src/lib/uom/holds.ts) · [src/lib/validation/schemas/held-sales.ts](../../../../src/lib/validation/schemas/held-sales.ts)

UI · [src/app/c/(slug)/pos/page.tsx](../../../../src/app/c/%5Bslug%5D/pos/page.tsx)

API · [src/app/api/held-sales/route.ts](../../../../src/app/api/held-sales/route.ts) · [src/app/api/held-sales/(id)/route.ts](../../../../src/app/api/held-sales/%5Bid%5D/route.ts) · [src/app/api/cron/cleanup-held-sales/route.ts](../../../../src/app/api/cron/cleanup-held-sales/route.ts)

Data · held_sales, layaways, sales_orders · history 0183_units_of_measure, 0184_uom_legacy_lines_unguarded, 0033_held_sales_expiration. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · Stock and holds. Proposed paths are review leads only. No write is permitted until a named task, exact file allowlist and lease are approved. Preserve caller compatibility, branch access and the original transaction lock order.

### Implementation sequence

Keep activation frozen. Trace historic hold readers, stale serials and release paths in isolation. No new write, conversion or schema change before the G3 decision. Verify the disabled path refuses without stock mutation. Return any expansion for a new contract.

Where the cited specification is silent, deny new offline writes and seek an explicit scope decision before extending any endpoint, privilege or schema. Contract references are proposals until authorized. No blanket permission to create endpoints.

- [ ] Confirm the original clause, owner choices and missing delta with PM. G3 — preserve T067/T069 freeze, reconcile 035:T030 before any writer.
- [ ] Independent author captures a failing boundary case from the scenario below.
- [ ] Pin permissions and request validation on server and client. Add required persistence only after PM sequencing. Use exact money and quantities, idempotent keys, rollback and safe errors.
- [ ] Connect the scoped UI and services, handling stale state, concurrent writers and offline retry or explicit refusal per contract. Resolve G3 freeze with recorded authority and reconcile enabled readers, UI and release state
- [ ] Submit exact revision, diff, migration and recovery implications, independent review, integration and rollback evidence.

Candidate receipts · No direct candidate receipt linked.

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks.

Existing or adjacent suite leads · [src/lib/validation/schemas/__tests__/held-sales.test.ts](../../../../src/lib/validation/schemas/__tests__/held-sales.test.ts) · [src/app/api/__tests__/held-sale-consumption.pglite.test.ts](../../../../src/app/api/__tests__/held-sale-consumption.pglite.test.ts)

Missing proof · Inspect linked assertions and supplement missing journey coverage before execution. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Preserve G3. Read legacy held carts after a factor change and attempt an unauthorized structured write. Check storage remains unchanged and no feature is enabled.
- [ ] Integration · Resolve G3 freeze with recorded authority and reconcile enabled readers, UI and release state Check inputs CHECK against the same revision.
- [ ] Isolation · Repeat the primary request with a foreign tenant ID, wrong branch and revoked permission. Expect denial and no foreign changes.
- [ ] Failure · Reject an invalid boundary and simulate interruption. Re-read state and prove no partial write or private error disclosure.
- [ ] Regression · Repeat the original behavior with a clean session and the affected downstream consumer. Compare with approved reference evidence.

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

DoD · Resolve G3 freeze with recorded authority and reconcile enabled readers, UI and release state All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

Use the package exit above. PM must resolve missing source links before admission.

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 14 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `X-HOLD-018-T063` | P1 · T3 | BACKLOG | — | test-design · Tests first · 018:T063 |
| `X-HOLD-018-T064` | P1 · T3 | BACKLOG | — | test-design · Tests first · 018:T064, 018:T065 |
| `X-HOLD-018-T066` | P1 · T3 | BACKLOG | — | test-design · Tests first · 018:T066 |
| `X-HOLD-018-T067` | P0 · D1 | HELD | — | hold · Implementation · 018:T067 |
| `X-HOLD-018-T068` | P1 · T3 | BACKLOG | — | verify · Implementation · 018:T068 |
| `X-HOLD-018-T069` | P0 · D1 | HELD | — | hold · Implementation · 018:T069 |
| `X-HOLD-018-T070` | P1 · T3 | BACKLOG | — | verify · Implementation · 018:T070 |
| `X-HOLD-018-T071` | P1 · T3 | BACKLOG | — | verify · Implementation · 018:T071, 018:T072, 018:T073, 018:T074 |
| `X-HOLD-018-T075` | P1 · T3 | BACKLOG | — | verify · Implementation · 018:T075, 018:T076 |
| `REQ-HOLD-018-FR-014` | P1 · PM | BACKLOG | — | Resolve 018:FR-014, 018:FR-043, 018:FR-044, 018:FR-049, 018:SC-005 |
| `PM-SPEC-003` | P0 · PM | BACKLOG | — | G3 is still frozen. Structured hold activation remains excluded pending disposition. |
| `HOLD-DELIVER` | P1 · D1 | HELD | CHECK-ACCEPT, REQ-HOLD-018-FR-014, X-HOLD-018-T063, X-HOLD-018-T064, X-HOLD-018-T066, X-HOLD-018-T067, X-HOLD-018-T068, X-HOLD-018-T069, X-HOLD-018-T070, X-HOLD-018-T071, X-HOLD-018-T075 | Resolve G3 freeze with recorded authority and reconcile enabled readers, UI and release state |
| `HOLD-ACCEPT` | P1 · T3 | HELD | CHECK-ACCEPT, HOLD-DELIVER | Resolve G3 freeze with recorded authority and reconcile enabled readers, UI and release state |
| `PM-B3` | P0 · PM | HELD | HOLD-ACCEPT, PM-SPEC-003 | HOLD · G3 |
