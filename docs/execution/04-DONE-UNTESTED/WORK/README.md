# WORK · المهام الخلفية

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/jobs/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `9e8c0d11beda7e934698e81ca4ceac25f2a5efc3` · original 02 → Existing workflows · T2 · milestone A · acceptance pending. No admission.

## Boundary

Recover scheduled deposit work and periodic tasks without repeating delivered effects.

Timers and deposit retries

No direct product delta identified. Carry prior provisional classification, no new acceptance.

Historical evidence only · No scoped pass credited here.

Original source · No direct file. Resolve at the cited unit before changes.

Input packages · [MSG](../MSG/README.md)

Decision IDs · G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order · Issues OPS-002 · Gates B9

## Work contract

Prove restart, backlog drainage, deduplication and failed delivery alerting



Read before proposing writes · [server.ts](../../../../server.ts) · [src/app/api/cron/calculate-storage/route.ts](../../../../src/app/api/cron/calculate-storage/route.ts) · [src/app/api/cron/cleanup-held-sales/route.ts](../../../../src/app/api/cron/cleanup-held-sales/route.ts) · [src/app/api/cron/cleanup-idempotency-keys/route.ts](../../../../src/app/api/cron/cleanup-idempotency-keys/route.ts) · [src/app/api/cron/enforce-subscriptions/route.ts](../../../../src/app/api/cron/enforce-subscriptions/route.ts) · [src/app/api/cron/refresh-exchange-rates/route.ts](../../../../src/app/api/cron/refresh-exchange-rates/route.ts) · [src/app/api/cron/staff-document-expiry/route.ts](../../../../src/app/api/cron/staff-document-expiry/route.ts) · [src/lib/appointments/deposits/work.ts](../../../../src/lib/appointments/deposits/work.ts) · [src/lib/websocket/broadcast.ts](../../../../src/lib/websocket/broadcast.ts)

UI · No direct file. Resolve at the cited unit before changes.

API · [src/app/api/cron/calculate-storage/route.ts](../../../../src/app/api/cron/calculate-storage/route.ts) · [src/app/api/cron/cleanup-held-sales/route.ts](../../../../src/app/api/cron/cleanup-held-sales/route.ts) · [src/app/api/cron/enforce-subscriptions/route.ts](../../../../src/app/api/cron/enforce-subscriptions/route.ts) · [src/app/api/cron/staff-document-expiry/route.ts](../../../../src/app/api/cron/staff-document-expiry/route.ts) · [src/app/api/cron/refresh-exchange-rates/route.ts](../../../../src/app/api/cron/refresh-exchange-rates/route.ts) · [src/app/api/cron/cleanup-idempotency-keys/route.ts](../../../../src/app/api/cron/cleanup-idempotency-keys/route.ts)

Data · notification_logs, service_deposit_work · history —. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · Operations. Proposed paths are review leads only. No write is permitted until a named task, exact file allowlist and lease are approved. Preserve caller compatibility, branch access and the original transaction lock order.

Candidate receipts · No direct candidate receipt linked.

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks.

Existing or adjacent suite leads · [src/app/api/cron/__tests__/calculate-storage.test.ts](../../../../src/app/api/cron/__tests__/calculate-storage.test.ts) · [src/app/api/cron/__tests__/staff-document-expiry.pglite.test.ts](../../../../src/app/api/cron/__tests__/staff-document-expiry.pglite.test.ts) · [src/app/c/(slug)/work-orders/(id)/__tests__/background-refresh.test.tsx](../../../../src/app/c/%5Bslug%5D/work-orders/%5Bid%5D/__tests__/background-refresh.test.tsx) · [src/lib/security/__tests__/internal-secret.test.ts](../../../../src/lib/security/__tests__/internal-secret.test.ts)

Missing proof · Inspect linked assertions and supplement missing journey coverage before execution. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Interrupt a scheduled deposit job after persistence but before acknowledgement. Resume from the checkpoint and verify deduplication and backlog recovery.
- [ ] Integration · Prove restart, backlog drainage, deduplication and failed delivery alerting Check inputs MSG against the same revision.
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

DoD · Prove restart, backlog drainage, deduplication and failed delivery alerting All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

Use the package exit above. PM must resolve missing source links before admission.

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 3 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `PM-OPS-002` | P2 · PM | BACKLOG | — | Confirmed at 5db1a9a1: server.ts runs a serial 5s deposit sweep with generic '(Server) Deposit worker failed' logging (lines ~442-449); ordered bounded tenant scans and generic failure logging can o |
| `WORK-ACCEPT` | P2 · T2 | HELD | MSG-ACCEPT | Prove restart, backlog drainage, deduplication and failed delivery alerting |
| `PM-B9` | P0 · PM | HELD | OPS-ACCEPT, PERF-ASSESS, PM-OPS-001, PM-OPS-003, WORK-ACCEPT | OPS · Operational acceptance |
