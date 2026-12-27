# OPS · الجاهزية التشغيلية

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/operations/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `6613847dab4890613798e88b46a9987d183c8380` · original 03 → Complete existing work · D1, T3 · milestone A · acceptance pending. No admission.

## Boundary

Distinguish server availability from actual readiness and coordinate migration and restore evidence.

Server start, static health and migration adapter

No direct product delta identified. Carry prior provisional classification, no new acceptance.

Historical evidence only · No scoped pass credited here.

Original source · No direct file. Resolve at the cited unit before changes.

Input packages · [WORK](../../04-DONE-UNTESTED/WORK/README.md)

Decision IDs · G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order · Issues OPS-001, OPS-003, PERF-002, AI-001, AI-002, AI-003 · Gates B9

## Work contract

Separate readiness from liveness, verify target ownership, restore rehearsal and rollback

- واجهة الصحة وبيئة معزولة مخوّلة. النشر قرار مستقل
- عطّل اعتماداً في بيئة الاختبار، طابق الجاهزية والإنذار ونتيجة الاستعادة

Read before proposing writes · [drizzle.config.ts](../../../../drizzle.config.ts) · [nixpacks.toml](../../../../nixpacks.toml) · [railway.json](../../../../railway.json) · [server.ts](../../../../server.ts) · [src/app/api/health/route.ts](../../../../src/app/api/health/route.ts) · [src/i18n/formatting-server.ts](../../../../src/i18n/formatting-server.ts) · [src/lib/dealership/vehicle-imports-server.ts](../../../../src/lib/dealership/vehicle-imports-server.ts) · [src/lib/idempotency/server.ts](../../../../src/lib/idempotency/server.ts) · [src/lib/pos/offline/credit-server.ts](../../../../src/lib/pos/offline/credit-server.ts) · [src/lib/websocket/server.ts](../../../../src/lib/websocket/server.ts)

UI · No direct file. Resolve at the cited unit before changes.

API · [src/app/api/health/route.ts](../../../../src/app/api/health/route.ts)

Data · tenant_usage · history —. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · Operations. Proposed paths are review leads only. No write is permitted until a named task, exact file allowlist and lease are approved. Preserve caller compatibility, branch access and the original transaction lock order.

### Implementation sequence

Separate liveness from schema and grant readiness. Exercise missing dependencies, worker lag, retries, file access and alert delivery on an approved staging target. Collect restore and rollback timing. Never disclose secrets in probes or bypass G8.

Where the cited specification is silent, deny new offline writes and seek an explicit scope decision before extending any endpoint, privilege or schema. Contract references are proposals until authorized. No blanket permission to create endpoints.

- [ ] Confirm the original clause, owner choices and missing delta with PM. Read-only readiness evidence only. No production operation or secret access.
- [ ] Independent author captures a failing boundary case from the scenario below.
- [ ] Pin permissions and request validation on server and client. Add required persistence only after PM sequencing. Use exact money and quantities, idempotent keys, rollback and safe errors.
- [ ] Connect the scoped UI and services, handling stale state, concurrent writers and offline retry or explicit refusal per contract. Separate readiness from liveness, verify target ownership, restore rehearsal and rollback
- [ ] Submit exact revision, diff, migration and recovery implications, independent review, integration and rollback evidence.

Candidate receipts · No direct candidate receipt linked.

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks.

Existing or adjacent suite leads · [eslint-rules/__tests__/no-raw-palette.test.js](../../../../eslint-rules/__tests__/no-raw-palette.test.js) · [src/__tests__/d6-remove-tiers-migration.pglite.test.ts](../../../../src/__tests__/d6-remove-tiers-migration.pglite.test.ts) · [src/__tests__/migrations-from-empty.pglite.test.ts](../../../../src/__tests__/migrations-from-empty.pglite.test.ts) · [src/__tests__/migrations-integrity.test.ts](../../../../src/__tests__/migrations-integrity.test.ts) · [src/app/api/__tests__/invite-accept-linked.pglite.test.ts](../../../../src/app/api/__tests__/invite-accept-linked.pglite.test.ts) · [src/app/api/__tests__/public-price-read-rate-limit.pglite.test.ts](../../../../src/app/api/__tests__/public-price-read-rate-limit.pglite.test.ts) · [src/lib/db/__tests__/app-user-grants.pglite.test.ts](../../../../src/lib/db/__tests__/app-user-grants.pglite.test.ts) · [src/lib/db/__tests__/column-defaults.pglite.test.ts](../../../../src/lib/db/__tests__/column-defaults.pglite.test.ts) · [src/lib/db/__tests__/index.test.ts](../../../../src/lib/db/__tests__/index.test.ts) · [src/lib/db/__tests__/migration-0135-not-null.pglite.test.ts](../../../../src/lib/db/__tests__/migration-0135-not-null.pglite.test.ts) · [src/lib/db/__tests__/migration-0155-language-default.pglite.test.ts](../../../../src/lib/db/__tests__/migration-0155-language-default.pglite.test.ts) · [src/lib/db/__tests__/migration-0167-snapshot.test.ts](../../../../src/lib/db/__tests__/migration-0167-snapshot.test.ts) · [src/lib/db/__tests__/pool.test.ts](../../../../src/lib/db/__tests__/pool.test.ts) · [src/lib/db/__tests__/schema-indexes.pglite.test.ts](../../../../src/lib/db/__tests__/schema-indexes.pglite.test.ts) · [src/lib/db/__tests__/schema-nullability.pglite.test.ts](../../../../src/lib/db/__tests__/schema-nullability.pglite.test.ts) · [src/lib/db/__tests__/utc-postgres.test.ts](../../../../src/lib/db/__tests__/utc-postgres.test.ts) · [src/lib/validation/schemas/__tests__/business-code-schema.test.ts](../../../../src/lib/validation/schemas/__tests__/business-code-schema.test.ts) · [src/__tests__/csp-cdn.test.ts](../../../../src/__tests__/csp-cdn.test.ts) · [src/__tests__/middleware-matcher.test.ts](../../../../src/__tests__/middleware-matcher.test.ts)

Missing proof · Inspect linked assertions and supplement missing journey coverage before execution. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Compare liveness with a failed dependency, then rehearse recovery in an approved isolated target. Record actual ownership, alert delivery and rollback evidence.
- [ ] Integration · Separate readiness from liveness, verify target ownership, restore rehearsal and rollback Check inputs WORK against the same revision.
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

DoD · Separate readiness from liveness, verify target ownership, restore rehearsal and rollback All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

Use the package exit above. PM must resolve missing source links before admission.

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 44 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `SUITE-001` | P1 · PM | BACKLOG | — | Confirm scope and independent reviewer for submitted tests SUITE-001 |
| `SUITE-006` | P1 · PM | BACKLOG | — | Confirm scope and independent reviewer for submitted tests SUITE-006 |
| `SUITE-011` | P1 · PM | BACKLOG | — | Confirm scope and independent reviewer for submitted tests SUITE-011 |
| `SUITE-016` | P1 · PM | BACKLOG | — | Confirm scope and independent reviewer for submitted tests SUITE-016 |
| `SUITE-021` | P1 · PM | BACKLOG | — | Confirm scope and independent reviewer for submitted tests SUITE-021 |
| `SUITE-026` | P1 · PM | BACKLOG | — | Confirm scope and independent reviewer for submitted tests SUITE-026 |
| `SUITE-031` | P1 · PM | BACKLOG | — | Confirm scope and independent reviewer for submitted tests SUITE-031 |
| `SUITE-036` | P1 · PM | BACKLOG | — | Confirm scope and independent reviewer for submitted tests SUITE-036 |
| `SUITE-041` | P1 · PM | BACKLOG | — | Confirm scope and independent reviewer for submitted tests SUITE-041 |
| `SUITE-046` | P1 · PM | BACKLOG | — | Confirm scope and independent reviewer for submitted tests SUITE-046 |
| `SUITE-051` | P1 · PM | BACKLOG | — | Confirm scope and independent reviewer for submitted tests SUITE-051 |
| `PM-OPS-001` | P0 · PM | BACKLOG | — | Unchanged at 5db1a9a1: health/route.ts returns constant status 'ok' with version fallback '1.0.0' while package.json is 1.0.7; railway.json sets healthcheckPath /api/health, so Railway liveness prov |
| `PM-OPS-003` | P0 · PM | BACKLOG | — | Docs exist at 5db1a9a1 (DEPLOY_DOKPLOY.md, PG18_UPGRADE_RUNBOOK.md and ATTACHMENTS_PRIVATE_ROLLOUT references), but the actual target, private delivery, restoration rehearsal and active-job evidence |
| `PM-PERF-002` | P1 · PM | BACKLOG | — | Mitigation has evolved at 5db1a9a1: ci.yml documents the OOM history (default ~4GB OOMed 2026-12-13 PR #191 raised to 6144; 6144 OOMed at 191s on Draft PR #447) and now typechecks with NODE_OPTIONS |
| `PM-AI-001` | P1 · PM | BACKLOG | — | Routing precedence is clear in G4. Separate owner-ratified constitution wording alignment remains. |
| `PM-AI-002` | P1 · PM | BACKLOG | — | The protected CLAUDE adapter imports AGENTS. The repeated binding table is absent in both. Documentation scope only. |
| `PM-AI-003` | P1 · PM | BACKLOG | — | Unified policy exists (docs/delivery-pipeline.md, G4/G8 ratified 2026-12-25, tiers at lines 15-23 and review rules at 35-52) but trigger definitions for when new-station/full Spec Kit requirements a |
| `INF-01` | P0 · PM | HELD | — | Capture canonical scope |
| `INF-02` | P0 · PM | HELD | INF-01 | Version identity map |
| `INF-06` | P0 · PM | HELD | INF-01 | Persistent state |
| `INF-03` | P1 · PM | HELD | INF-02 | Project field adapter |
| `INF-04` | P1 · PM | HELD | INF-02 | Issue publisher |
| `INF-07` | P0 · PM | HELD | INF-06 | Identity and permissions |
| `INF-05` | P1 · PM | HELD | INF-03, INF-04 | Outbox and reconciliation |
| `INF-08` | P0 · PM | HELD | INF-06, INF-07 | Atomic claim |
| `INF-15` | P1 · PM | HELD | INF-06, INF-07 | Audit log |
| `INF-09` | P1 · PM | HELD | INF-08 | File and domain exclusion |
| `INF-12` | P0 · PM | HELD | INF-08 | Renewal and fencing |
| `INF-16` | P1 · PM | HELD | INF-05, INF-15 | Retry and quotas |
| `INF-17` | P1 · PM | HELD | INF-07, INF-15 | Budget admission |
| `INF-10` | P1 · PM | HELD | INF-09 | Migration lease |
| `INF-13` | P1 · PM | HELD | INF-12 | Recovery |
| `INF-11` | P0 · PM | HELD | INF-09, INF-10 | Conflict-aware selection |
| `INF-14` | P1 · PM | HELD | INF-05, INF-07, INF-11, INF-12 | Authenticated MCP |
| `INF-18` | P1 · PM | HELD | INF-13, INF-14, INF-16, INF-17 | Isolated runner |
| `INF-19` | P1 · PM | HELD | INF-18 | Pause and cancellation |
| `INF-20` | P1 · PM | HELD | INF-18 | Independent review |
| `INF-21` | P1 · PM | HELD | INF-20 | Test handoff |
| `INF-22` | P1 · PM | HELD | INF-21 | Defect cycle |
| `INF-23` | P1 · PM | HELD | INF-20, INF-22 | PR and CI adapter |
| `INF-24` | P1 · PM | HELD | INF-19, INF-23 | Recovery rehearsal |
| `INF-25` | P1 · PM | HELD | INF-24 | Controlled pilot |
| `OPS-DELIVER` | P1 · D1 | HELD | WORK-ACCEPT | Separate readiness from liveness, verify target ownership, restore rehearsal and rollback |
| `OPS-ACCEPT` | P1 · T3 | HELD | OPS-DELIVER, WORK-ACCEPT | Separate readiness from liveness, verify target ownership, restore rehearsal and rollback |
