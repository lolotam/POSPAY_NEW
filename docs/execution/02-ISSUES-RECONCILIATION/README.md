# 02 · Issue reconciliation

[Start](../START-HERE.md) · [Timeline](../PROJECT-TIMELINE.html) · [Unit records](../execution-index.json) · [Evidence rules](../evidence/README.md)

تسوية المشاكل · D1, D2, PM, T2, T3, T4 · 27 routing records · 1 direct or inherited holds · planning snapshot.

## Entry and order

Reproduce each source claim on the frozen product. Distinguish risks, historic evidence, owner decisions and failures. Route defects to the original PM unit.

Topological order only. Check dependencies and file ownership with the lead. Parallel read-only case design is possible in separate scopes. Serialize ledger, money, sales, shared order writers and the migration chain. Cross-phase dependencies take precedence over numbering.

## Scope

[CAT](../05-PARTIALLY-IMPLEMENTED/CAT/README.md) · [CREDIT](../05-PARTIALLY-IMPLEMENTED/CREDIT/README.md) · [HOLD](../05-PARTIALLY-IMPLEMENTED/HOLD/README.md) · [ID](../04-DONE-UNTESTED/ID/README.md) · [KDS](../04-DONE-UNTESTED/KDS/README.md) · [LEDGER](../06-NOT-STARTED/LEDGER/README.md) · [OPS](../05-PARTIALLY-IMPLEMENTED/OPS/README.md) · [PERF](../07-UNRESOLVED/PERF/README.md) · [PLAT](../05-PARTIALLY-IMPLEMENTED/PLAT/README.md) · [PROV](../07-UNRESOLVED/PROV/README.md) · [QR](../06-NOT-STARTED/QR/README.md) · [RESTQA](../05-PARTIALLY-IMPLEMENTED/RESTQA/README.md) · [SALE](../04-DONE-UNTESTED/SALE/README.md) · [SALQA](../04-DONE-UNTESTED/SALQA/README.md) · [SEC](../05-PARTIALLY-IMPLEMENTED/SEC/README.md) · [STATION](../05-PARTIALLY-IMPLEMENTED/STATION/README.md) · [WEB](../04-DONE-UNTESTED/WEB/README.md) · [WORK](../04-DONE-UNTESTED/WORK/README.md)

## Checklist

- [ ] Implementation or scope disposition
- [ ] Developer verification
- [ ] Independent review
- [ ] Independent testing
- [ ] Bug correction or evidenced N/A
- [ ] Retest or evidenced N/A
- [ ] Integration
- [ ] Acceptance

Use the task and package links for original clauses, applicable files, test scenarios and retained evidence. Owner decision when scope, access, G3, GUARD_034, external costs or G8 is unresolved.

## Exit

Document reproduced or rejected claim, bounded correction, independent retest and disposition. Record exact SHA, linked test results, human approval and all exceptions. Missing, stale or inconclusive evidence stays open.

### SPEC-001 · PARTIALLY_RESOLVED

P0 · HIGH · PM-SPEC-001 · Developer 2 + Tester 4 · [PLAT](../05-PARTIALLY-IMPLEMENTED/PLAT/README.md)

0192 and validation/refusal helpers landed. Branch configuration, manual intake, settlement and the supervised end-to-end path remain incomplete.

PARTIALLY_RESOLVED · 0192 and validation/refusal helpers landed. Branch configuration, manual intake, settlement and the supervised end-to-end path remain incomplete.

- [ ] Static assessment. No current reproduction claim.
- [ ] Verify foundation first. Finish branch settings, manual intake, permanent duplicate prevention, pricing snapshot, commission clearing, cancellation, kitchen and GL proof. No live connector.
- [ ] Create platform-intake sale, duplicate and cancel it, process a return, and confirm GL postings and commission clearing on a disposable migrated PG database.
- [ ] Revision, baseline reproduction or static proof, decision, independent review and exact-head retest. No automatic closure.

Dependencies · ('DEL', 'GL') · decision PM evidence disposition · [src/lib/pos/delivery-platform.ts](../../../src/lib/pos/delivery-platform.ts) · [src/lib/db/schema.ts](../../../src/lib/db/schema.ts) · [drizzle/0192_restaurant_delivery_platforms.sql](../../../drizzle/0192_restaurant_delivery_platforms.sql) · src/lib/pos/delivery-platform.ts, src/lib/db/schema.ts:2773, drizzle/0192_restaurant_delivery_platforms.sql

Original claim · **Platform intake absent.** 023 T008–013,T020–022. No corresponding platform catalog, settings or permanent external identity in schema or pos libraries. A direct delivery cannot carry the approved settlement terms. Applies only to pinned main. Uncommitted 023 work is reported separately.

Upstream references · [PR #504 (023-1)](https://github.com/lolotam/POSPAY_NEW/pull/504)

### SPEC-002 · CONFIRMED_OPEN

P0 · HIGH · PM-SPEC-002 · Developer 2 + Tester 4 · [QR](../06-NOT-STARTED/QR/README.md)

Upstream corrected QR integration boundaries only. Revocable guest publication and order admission remain missing.

CONFIRMED_OPEN · Upstream corrected QR integration boundaries only. Revocable guest publication and order admission remain missing.

- [ ] Static assessment. No current reproduction claim.
- [ ] Allocate the 024 migration number after reconfirming the journal head, then implement publication/revocation and guest boundaries per spec before any submission path.
- [ ] Attempt guest order with revoked publication (expect denial), replay a consumed token, and verify concurrent duplicate submission rejection.
- [ ] Revision, baseline reproduction or static proof, decision, independent review and exact-head retest. No automatic closure.

Dependencies · ('REST', 'STATION') · decision PM evidence disposition · [specs/024-qr-menu-table-ordering/spec.md](../../../specs/024-qr-menu-table-ordering/spec.md) · specs/024-qr-menu-table-ordering/spec.md

Original claim · **Guest QR ordering absent.** 024 T014–018, plan:52+. No restaurant-qr context, publication entities or guest admission path. Guest table ordering remains missing.

Upstream references · [PR #522 (024-T001–T003)](https://github.com/lolotam/POSPAY_NEW/pull/522)

### SPEC-003 · DECISION_REQUIRED

P0 · HIGH · PM-SPEC-003 · Developer 1 + Tester 3 · [HOLD](../05-PARTIALLY-IMPLEMENTED/HOLD/README.md)

G3 is still frozen. Structured hold activation remains excluded pending disposition.

DECISION_REQUIRED · G3 is still frozen. Structured hold activation remains excluded pending disposition.

- [ ] Static assessment. No current reproduction claim.
- [ ] Owner issues authoritative disposition for existing merged hold paths; reconcile the 018/035 ledgers, then verify approved behavior, availability, legacy resume and double consumption.
- [ ] On disposable migrated PG: resume a held sale once (succeeds), resume again (rejects as double consumption), and confirm new activation still stops per the owner's disposition.
- [ ] Revision, baseline reproduction or static proof, decision, independent review and exact-head retest. No automatic closure.

Dependencies · ('CHECK') · decision Confirm or revoke the G3 hold-release stop for already-merged hold parsing/snapshot/resume paths, and designate which ledger (018 vs 035) governs. · [specs/018-units-of-measure/tasks.md](../../../specs/018-units-of-measure/tasks.md) · [src/lib/uom/holds.ts](../../../src/lib/uom/holds.ts) · specs/018-units-of-measure/tasks.md, src/lib/uom/holds.ts

Original claim · **Hold disposition conflict.** 018 tasks:14,27,203 and 035 spec:8,240 retain G3. Commit 8471f8d3 added parsing, snapshots and tests. src/lib/uom/holds.ts:338,458,505 defines parsers and snapshot creation. src/app/api/held-sales/route.ts:287 and (id)/route.ts:71,440 call them. Conflicting release instructions risk unsafe progression or duplicate work. The new sale writer consumes resumed holds at lines 2181,4576,4773. It does not release G3.

Upstream references · [PR #529 (035-T009)](https://github.com/lolotam/POSPAY_NEW/pull/529)

### SPEC-004 · PARTIALLY_RESOLVED

P0 · HIGH · PM-SPEC-004 · Developer 2 + Tester 4 · [LEDGER](../06-NOT-STARTED/LEDGER/README.md)

Variance locking landed. Stock ledger, costing, material consumption and integrated 035 evidence are incomplete.

PARTIALLY_RESOLVED · Variance locking landed. Stock ledger, costing, material consumption and integrated 035 evidence are incomplete.

- [ ] Static assessment. No current reproduction claim.
- [ ] Reconcile minimum Release-1.0-Core inventory obligations with 035 and either schedule the ledger foundation or record an explicit owner-approved scope change.
- [ ] Demonstrate a physical and monetary reversal (production consumption then reversal) against the ledger with FIFO layer consumption on disposable migrated PG.
- [ ] Revision, baseline reproduction or static proof, decision, independent review and exact-head retest. No automatic closure.

Dependencies · ('STOCK', 'CHECK') · decision PM evidence disposition · [src/app/api/stock-takes/(id)/complete/route.ts](../../../src/app/api/stock-takes/%5Bid%5D/complete/route.ts) · src/app/api/stock-takes/(id)/complete/route.ts

Original claim · **Stock closure gaps.** 025 FR-002, 028 FR-001/002, 029 FR-001, 030 FR-002 and 035 T238. Missing requested running-balance, FIFO, production and variant foundation. Existing batch and waste tables cover only part of 026–027.

Upstream references · [PR #503 (018-2S)](https://github.com/lolotam/POSPAY_NEW/pull/503) · [PR #525 (035-T001/T003/T007)](https://github.com/lolotam/POSPAY_NEW/pull/525) · [PR #529 (035-T009)](https://github.com/lolotam/POSPAY_NEW/pull/529) · [PR #533 (035-T059)](https://github.com/lolotam/POSPAY_NEW/pull/533)

### SPEC-005 · BLOCKED

P0 · HIGH · PM-SPEC-005 · Developer 1 + Tester 3 · [STATION](../05-PARTIALLY-IMPLEMENTED/STATION/README.md)

Original print paths exist. AC-092/093 and AC-023 fixture checks passed locally. Integrated device and duplicate-claim evidence remains outstanding. Activation must still return 409.

BLOCKED · GUARD_034 must stay on. TEST-003 fixture regression passed. No activation, real device or offline acceptance granted.

- [ ] Static assessment. No current reproduction claim.
- [ ] Preserve the gate through settlement/correction/offline/original-print acceptance (022 tasks 442-452), then plan enabling as one coordinated change with the owner.
- [ ] After enabling: verify exactly one General station per branch, rollback restores disabled state, branches stay independent, and mixed legacy tickets route correctly.
- [ ] Revision, baseline reproduction or static proof, decision, independent review and exact-head retest. No automatic closure.

Dependencies · ('KDS', 'OFF') · decision PM evidence disposition · [src/app/api/branches/(id)/kitchen-stations/route.ts](../../../src/app/api/branches/%5Bid%5D/kitchen-stations/route.ts) · [src/app/api/__tests__/kitchen-stations-print.pglite.test.ts](../../../src/app/api/__tests__/kitchen-stations-print.pglite.test.ts) · src/app/api/branches/(id)/kitchen-stations/route.ts, src/app/api/__tests__/kitchen-stations-print.pglite.test.ts:472

Original claim · **Station activation disabled.** 022 AC-002, T020,T025–028. src/app/api/branches/(id)/kitchen-stations/route.ts:56–58 returns 409 KITCHEN_STATION_ACTIVATION_DISABLED for enabled=true. kitchen-stations.ts:191–194 repeats the guard. KitchenStationSettings.tsx:214–218 disables the control. New branches cannot enable routing through this flow.

Upstream references · [PR #502 (022-5A)](https://github.com/lolotam/POSPAY_NEW/pull/502) · [PR #517 (022-5B)](https://github.com/lolotam/POSPAY_NEW/pull/517) · [PR #528 (034-T089)](https://github.com/lolotam/POSPAY_NEW/pull/528)

### DB-001 · PARTIALLY_RESOLVED

P0 · HIGH · PM-DB-001 · Developer 2 + Tester 4 · [PLAT](../05-PARTIALLY-IMPLEMENTED/PLAT/README.md)

0192 committed for PLAT, no live application inferred. 0193 unassigned at pin. Preserve 0188/0189 and use NNNN until PM assignment for QR.

PARTIALLY_RESOLVED · 0192 committed for PLAT, no live application inferred. 0193 unassigned at pin. Preserve 0188/0189 and use NNNN until PM assignment for QR.

- [ ] Static assessment. No current reproduction claim.
- [ ] Keep 0192. Confirm journal immediately before allocating a fresh QR migration and snapshot.
- [ ] Apply all migrations to a fresh database and to a copy migrated at 0189; both must reach 0192+ with matching snapshots and no drift.
- [ ] Revision, baseline reproduction or static proof, decision, independent review and exact-head retest. No automatic closure.

Dependencies · ('DEL', 'GL') · decision PM evidence disposition · [drizzle/meta/_journal.json](../../../drizzle/meta/_journal.json) · [drizzle/meta/0192_snapshot.json](../../../drizzle/meta/0192_snapshot.json) · drizzle/meta/_journal.json, drizzle/meta/0192_snapshot.json

Original claim · **Migration slot collisions.** 023 T009 and 024 T015 name 0188 and 0189. The journal assigns them to customer credit and GL usage locking. Reusing numbers would collide with history.

Upstream references · [PR #504 (023-1)](https://github.com/lolotam/POSPAY_NEW/pull/504) · [PR #522 (024-T001–T003)](https://github.com/lolotam/POSPAY_NEW/pull/522) · [PR #525 (035-T001/T003/T007)](https://github.com/lolotam/POSPAY_NEW/pull/525)

### DB-002 · CONFIRMED_OPEN

P2 · MEDIUM · PM-DB-002 · Developer 1 + Tester 3 · [CREDIT](../05-PARTIALLY-IMPLEMENTED/CREDIT/README.md)

drizzle/0188_customer_credit_tags_block.sql:9 at 5db1a9a1 adds customer_limit_range CHECK (credit_limit &gt;= 0 AND credit_limit &lt; 'NaN') NOT VALID; no later validation migration exists and no legacy-row inventory is recorded.

CONFIRMED_OPEN · drizzle/0188_customer_credit_tags_block.sql:9 at 5db1a9a1 adds customer_limit_range CHECK (credit_limit &gt;= 0 AND credit_limit &lt; 'NaN') NOT VALID; no later validation migration exists and no legacy-row inventory is recorded.

- [ ] Static assessment. No current reproduction claim.
- [ ] Inventory legacy customer rows on an authorized copy, then validate via an approved NOT VALID-&gt;VALIDATE migration if data is clean.
- [ ] Run boundary tests (null, zero, negative, valid) against the constraint and confirm VALIDATE succeeds on cleaned legacy rows and fails loudly on dirty rows.
- [ ] Revision, baseline reproduction or static proof, decision, independent review and exact-head retest. No automatic closure.

Dependencies · ('CUS', 'SALE') · decision PM evidence disposition · [drizzle/0188_customer_credit_tags_block.sql](../../../drizzle/0188_customer_credit_tags_block.sql) · drizzle/0188_customer_credit_tags_block.sql:9

Original claim · **Legacy credit limits.** 0188:9 adds customer_limit_range NOT VALID. No later validation identified. Legacy rows are not established valid by that statement.

Upstream references · No selected patch linked. See registry for historical references.

### TEN-001 · HISTORICAL_REVALIDATION_REQUIRED

P0 · HIGH · PM-TEN-001 · Developer 1 + Tester 3 · [SEC](../05-PARTIALLY-IMPLEMENTED/SEC/README.md)

Tenant/privileged split is hardened in code at 5db1a9a1: pool.ts documents a non-superuser tenant role, refuses production startup when DATABASE_PRIVILEGED_URL is missing or equals the tenant URL (pool.ts:3-16,35), and F8B_ROUTE_AUDIT.md exists. The registry's outstanding items (WSR-004 logins, forced-role behavior, candidate login and two-company evidence) remain unevidenced.

HISTORICAL_REVALIDATION_REQUIRED · Tenant/privileged split is hardened in code at 5db1a9a1: pool.ts documents a non-superuser tenant role, refuses production startup when DATABASE_PRIVILEGED_URL is missing or equals the tenant URL (pool.ts:3-16,35), and F8B_ROUTE_AUDIT.md exists. The registry's outstanding items (WSR-004 logins, forced-role behavior, candidate login and two-company evidence) remain unevidenced.

- [ ] Static assessment. No current reproduction claim.
- [ ] Run the 007-era verification matrix (logins, forced role, branch restrictions, owner paths, revoked sessions, pooled reuse) and record the evidence against F8B_ROUTE_AUDIT:1226-1268.
- [ ] As app_user, attempt cross-tenant reads (expect empty/403), verify revoked sessions fail, and confirm pooled connections never reuse a privileged context across tenants.
- [ ] Revision, baseline reproduction or static proof, decision, independent review and exact-head retest. No automatic closure.

Dependencies · () · decision PM evidence disposition · [src/lib/db/pool.ts](../../../src/lib/db/pool.ts) · [docs/pospay/F8B_ROUTE_AUDIT.md](../../pospay/F8B_ROUTE_AUDIT.md) · src/lib/db/pool.ts:6, docs/pospay/F8B_ROUTE_AUDIT.md

Original claim · **Tenant assurance outstanding.** F8B_ROUTE_AUDIT:1226–1268 and db/pool:3–16. Privileged helpers need explicit scope. Candidate login and two-company evidence remains missing.

Upstream references · No selected patch linked. See registry for historical references.

### SEC-001 · RISK_ONLY

P1 · MEDIUM · PM-SEC-001 · Developer 1 + Tester 3 · [ID](../04-DONE-UNTESTED/ID/README.md)

Confirmed per-process design at 5db1a9a1: forgot-password-attempts.ts header states 'The counter lives in the memory of the process' with FORGOT_PASSWORD_LIMIT=3 per hour; a scaled deployment would get per-instance aggregate limits. Generic-response/no-disclosure behavior is preserved.

RISK_ONLY · Confirmed per-process design at 5db1a9a1: forgot-password-attempts.ts header states 'The counter lives in the memory of the process' with FORGOT_PASSWORD_LIMIT=3 per hour; a scaled deployment would get per-instance aggregate limits. Generic-response/no-disclosure behavior is preserved.

- [ ] Static assessment. No current reproduction claim.
- [ ] Establish the replica topology and intended allowance; only introduce shared state (with cross-instance tests) if multi-instance deployment is actually planned.
- [ ] If shared state is added: hit the limit on instance A and confirm enforcement on instance B, plus window expiry and cleanup behavior.
- [ ] Revision, baseline reproduction or static proof, decision, independent review and exact-head retest. No automatic closure.

Dependencies · ('SEC') · decision PM evidence disposition · [src/lib/auth/forgot-password-attempts.ts](../../../src/lib/auth/forgot-password-attempts.ts) · src/lib/auth/forgot-password-attempts.ts:1-22

Original claim · **Recovery limit scope.** auth/forgot-password-attempts.ts:8–19 explicitly uses per-process allowance. A scaled deployment could have different aggregate limits.

Upstream references · No selected patch linked. See registry for historical references.

### FIN-001 · CONFIRMED_OPEN

P1 · MEDIUM · PM-FIN-001 · Developer 1 + Tester 3 · [SALE](../04-DONE-UNTESTED/SALE/README.md)

Boundary unchanged at 5db1a9a1: sales/route.ts derives idempotencyKey at :1027, reserves only when a key exists (:1303), and branches on !idempotencyKey at :1194; unkeyed ordinary sales have no reservation, so a client retry can create a new operation. Registry marks this an accepted compatibility boundary (station-1.10 C4).

CONFIRMED_OPEN · Boundary unchanged at 5db1a9a1: sales/route.ts derives idempotencyKey at :1027, reserves only when a key exists (:1303), and branches on !idempotencyKey at :1194; unkeyed ordinary sales have no reservation, so a client retry can create a new operation. Registry marks this an accepted compatibility boundary (station-1.10 C4).

- [ ] Static assessment. No current reproduction claim.
- [ ] Inventory real callers and verify key persistence across retries, late collections and differing payloads; keep C4 unless the owner changes the contract.
- [ ] Replay the same unkeyed sale payload twice from one station and document the second sale creation as accepted behavior in the contract test suite.
- [ ] Revision, baseline reproduction or static proof, decision, independent review and exact-head retest. No automatic closure.

Dependencies · ('POS', 'MONEY') · decision PM evidence disposition · [src/app/api/sales/route.ts](../../../src/app/api/sales/route.ts) · [docs/pospay/specs/station-1.10-idempotency.md](../../pospay/specs/station-1.10-idempotency.md) · src/app/api/sales/route.ts:1027, src/app/api/sales/route.ts:1194, src/app/api/sales/route.ts:1303, docs/pospay/specs/station-1.10-idempotency.md

Original claim · **Ordinary retry boundary.** src/app/api/sales/route.ts:980,1027,1194–1199 and station-1.10 C4. Eligible unkeyed ordinary sales have no reservation. A client retry may create a new operation. This is an accepted compatibility boundary.

Upstream references · No selected patch linked. See registry for historical references.

### FIN-002 · HISTORICAL_REVALIDATION_REQUIRED

P0 · HIGH · PM-FIN-002 · Tester 2 + operator · [PROV](../07-UNRESOLVED/PROV/README.md)

Payment sandbox journey record exists (docs/pospay/qa/PAYMENT_SANDBOX_JOURNEY_2026-12-12.md) and specs/033 exists at 5db1a9a1, but no link/callback/refund/dispute/payout reconciliation evidence or three-provider duplicate/mismatch/reversal matrix was found in this pass; enabled-vendor setup remains unverified.

HISTORICAL_REVALIDATION_REQUIRED · Payment sandbox journey record exists (docs/pospay/qa/PAYMENT_SANDBOX_JOURNEY_2026-12-12.md) and specs/033 exists at 5db1a9a1, but no link/callback/refund/dispute/payout reconciliation evidence or three-provider duplicate/mismatch/reversal matrix was found in this pass; enabled-vendor setup remains unverified.

- [ ] Static assessment. No current reproduction claim.
- [ ] Execute the 033 T032-T033 reconciliation matrix (duplicate, late, mismatched, reversal) for all three providers on the approved sandbox scope; confirm vendor enablement separately with Ops.
- [ ] Force a duplicate webhook and a late callback per provider; user-visible paid state and ledger must converge to exactly one settled record with a matching reversal path.
- [ ] Revision, baseline reproduction or static proof, decision, independent review and exact-head retest. No automatic closure.

Dependencies · ('PAY') · decision PM evidence disposition · [docs/pospay/qa/PAYMENT_SANDBOX_JOURNEY_2026-12-12.md](../../pospay/qa/PAYMENT_SANDBOX_JOURNEY_2026-12-12.md) · docs/pospay/qa/PAYMENT_SANDBOX_JOURNEY_2026-12-12.md, specs/033-salon-phase4-e2e-closure

Original claim · **Provider reconciliation.** 033 T032–033 and payment sandbox record:7. New link, callback, refund, dispute and payout proof incomplete. User-visible paid state and ledger need reconciliation.

Upstream references · No selected patch linked. See registry for historical references.

### TEST-001 · HISTORICAL_REVALIDATION_REQUIRED

P2 · MEDIUM · PM-TEST-001 · Developer 1 + Tester 3 · [CREDIT](../05-PARTIALLY-IMPLEMENTED/CREDIT/README.md)

Recheck fixture ownership and dependency cleanup in isolated PostgreSQL. A missing direct cleanup string does not prove a foreign-key failure.

HISTORICAL_REVALIDATION_REQUIRED · Recheck fixture ownership and dependency cleanup in isolated PostgreSQL. A missing direct cleanup string does not prove a foreign-key failure.

- [ ] Static assessment. No current reproduction claim.
- [ ] Reproduce in the authorized isolated fixture before changing cleanup order.
- [ ] Test teardown must leave zero orphan rows for the tenant and the original race outcomes must still reproduce across two interleaving runs.
- [ ] Revision, baseline reproduction or static proof, decision, independent review and exact-head retest. No automatic closure.

Dependencies · ('CUS', 'SALE') · decision PM evidence disposition · [src/__tests__/deadlock/r3-credit-limit-order.pg.test.ts](../../../src/__tests__/deadlock/r3-credit-limit-order.pg.test.ts) · src/__tests__/deadlock/r3-credit-limit-order.pg.test.ts:152

Original claim · **Credit race fixture cleanup.** src/__tests__/deadlock/r3-credit-limit-order.pg.test.ts:152–177,287 inserts an item then deletes a tenant without listing units_of_measure. 0183:432,2038–2042 adds a no-action FK and item base triggers. Cleanup dependency is omitted.

Upstream references · No selected patch linked. See registry for historical references.

### TEST-002 · PARTIALLY_RESOLVED

P0 · HIGH · PM-TEST-002 · Tester 2 · [SALQA](../04-DONE-UNTESTED/SALQA/README.md)

Payroll selection and PDF changes imported. Prior provider simulation remains external evidence. Require independent final payroll, device, deposit and operator receipts before closure.

PARTIALLY_RESOLVED · 033 upstream recorded 112/118 closed. Remaining T033, T069, T100, T116–118 require adoption evidence here.

- [ ] Static assessment. No current reproduction claim.
- [ ] Recover or formally reconcile the missing receipts; arm device timing, verify 032 payroll PG races and salary evidence; record tested head and fixture cleanup.
- [ ] Rerun the 032 payroll race suite (52 interleavings) green and attach device-timing evidence for 033 acceptance tasks with the tested commit recorded.
- [ ] Revision, baseline reproduction or static proof, decision, independent review and exact-head retest. No automatic closure.

Dependencies · ('PAYROLL', 'DEP', 'SALON') · decision PM evidence disposition · [specs/033-salon-phase4-e2e-closure/tasks.md](../../../specs/033-salon-phase4-e2e-closure/tasks.md) · specs/033-salon-phase4-e2e-closure/tasks.md

Original claim · **Salon acceptance evidence.** 033 owner-questions:140–151, T006,T009,T013–014,T068–069,T100,T118. Prior receipts do not satisfy every payroll, recovery or real-device obligation.

Upstream references · [PR #514 (033 Phase 4)](https://github.com/lolotam/POSPAY_NEW/pull/514)

### TEST-003 · PARTIALLY_RESOLVED

P0 · HIGH · PM-TEST-003 · Developer 1 + Tester 3 · [RESTQA](../05-PARTIALLY-IMPLEMENTED/RESTQA/README.md)

UTC wall time now explicitly projected by the raw test fixture. No production timestamp change. Physical kitchen acceptance remains open.

PARTIALLY_RESOLVED · AC-092/093 fixture corrected. Physical and integrated acceptance missing.

- [ ] On dc084d0f Asia/Kuwait failed 5/6 while UTC passed 6/6. Same suite on f3d87757 passed in both timezones. AC-023 returned CONFLICT in Kuwait and passed in UTC on that parent. Corrected snapshot passed all four in each zone on the committed fixture blob.
- [ ] Obtain exact-head review and integrated kitchen device, original/reprint and forced disconnect evidence.
- [ ] A dinner-service run must show identical numbers on display, station print and replay after forced disconnect, with zero duplicate ticket numbers across stations.
- [ ] Revision, baseline reproduction or static proof, decision, independent review and exact-head retest. No automatic closure.

Dependencies · ('PLAT', 'QR', 'STATION', 'DISPLAY', 'HAND') · decision PM evidence disposition · [src/app/api/__tests__/kitchen-stations-print.pglite.test.ts](../../../src/app/api/__tests__/kitchen-stations-print.pglite.test.ts) · [src/app/api/kitchen-orders/(id)/route.ts](../../../src/app/api/kitchen-orders/%5Bid%5D/route.ts) · [src/lib/pos/restaurant-kitchen.ts](../../../src/lib/pos/restaurant-kitchen.ts) · [src/lib/pos/kitchen-station-progress.ts](../../../src/lib/pos/kitchen-station-progress.ts) · src/app/api/__tests__/kitchen-stations-print.pglite.test.ts:472, src/app/api/kitchen-orders/(id)/route.ts:62

Original claim · **Restaurant acceptance evidence.** 021 QA:11–19 and disposition, 022 T091–103, 034 T164. No integrated candidate receipt for display, station print, replay and full dinner service established.

Upstream references · [PR #502 (022-5A)](https://github.com/lolotam/POSPAY_NEW/pull/502) · [PR #517 (022-5B)](https://github.com/lolotam/POSPAY_NEW/pull/517) · [PR #528 (034-T089)](https://github.com/lolotam/POSPAY_NEW/pull/528) · [PR #532 (034-T007/T008)](https://github.com/lolotam/POSPAY_NEW/pull/532)

### OPS-001 · CONFIRMED_OPEN

P0 · HIGH · PM-OPS-001 · Ops + Tester 3 · [OPS](../05-PARTIALLY-IMPLEMENTED/OPS/README.md)

Unchanged at 5db1a9a1: health/route.ts returns constant status 'ok' with version fallback '1.0.0' while package.json is 1.0.7; railway.json sets healthcheckPath /api/health, so Railway liveness proves neither schema nor job readiness. No readiness probe or job-lag endpoint found.

CONFIRMED_OPEN · Unchanged at 5db1a9a1: health/route.ts returns constant status 'ok' with version fallback '1.0.0' while package.json is 1.0.7; railway.json sets healthcheckPath /api/health, so Railway liveness proves neither schema nor job readiness. No readiness probe or job-lag endpoint found.

- [ ] Static assessment. No current reproduction claim.
- [ ] Keep cheap liveness; add bounded schema/role readiness, real version reporting and separate job-lag monitoring; verify the missing-table, disconnected-DB, old-schema and healthy cases.
- [ ] With a dropped table, stopped DB and old schema, readiness must fail fast while liveness stays cheap; healthy case returns the real package version.
- [ ] Revision, baseline reproduction or static proof, decision, independent review and exact-head retest. No automatic closure.

Dependencies · ('WORK') · decision PM evidence disposition · [src/app/api/health/route.ts](../../../src/app/api/health/route.ts) · [package.json](../../../package.json) · [railway.json](../../../railway.json) · src/app/api/health/route.ts:3-8, package.json, railway.json:13

Original claim · **Liveness and readiness.** health/route.ts:3–8 returns constant status and fallback 1.0.0 while package is 1.0.7. Railway:10 selects this path. A healthy response cannot establish schema or job readiness.

Upstream references · No selected patch linked. See registry for historical references.

### OPS-002 · RISK_ONLY

P2 · MEDIUM · PM-OPS-002 · Ops + Tester 3 · [WORK](../04-DONE-UNTESTED/WORK/README.md)

Confirmed at 5db1a9a1: server.ts runs a serial 5s deposit sweep with generic '(Server) Deposit worker failed' logging (lines ~442-449); ordered bounded tenant scans and generic failure logging can obscure backlog or delay other tenants. No oldest-due/stuck-lease/failure-reason instrumentation found.

RISK_ONLY · Confirmed at 5db1a9a1: server.ts runs a serial 5s deposit sweep with generic '(Server) Deposit worker failed' logging (lines ~442-449); ordered bounded tenant scans and generic failure logging can obscure backlog or delay other tenants. No oldest-due/stuck-lease/failure-reason instrumentation found.

- [ ] Static assessment. No current reproduction claim.
- [ ] Instrument oldest due, stuck lease, failure reason and throughput without PII; test a persistent backlog and one failing tenant before changing scheduling.
- [ ] With one poison tenant, other tenants' deposits must still settle within SLA and logs must identify the failing tenant and reason without PII.
- [ ] Revision, baseline reproduction or static proof, decision, independent review and exact-head retest. No automatic closure.

Dependencies · ('MSG') · decision PM evidence disposition · [server.ts](../../../server.ts) · [src/lib/appointments/deposits/work.ts](../../../src/lib/appointments/deposits/work.ts) · server.ts:442, src/lib/appointments/deposits/work.ts

Original claim · **Worker backlog visibility.** server.ts:442–447 and deposits/work.ts:228–245. Ordered bounded tenant scans, serial tenant loop and generic failure logging may obscure backlog or delay other tenants.

Upstream references · No selected patch linked. See registry for historical references.

### OPS-003 · HISTORICAL_REVALIDATION_REQUIRED

P0 · HIGH · PM-OPS-003 · Ops + Tester 3 · [OPS](../05-PARTIALLY-IMPLEMENTED/OPS/README.md)

Docs exist at 5db1a9a1 (DEPLOY_DOKPLOY.md, PG18_UPGRADE_RUNBOOK.md and ATTACHMENTS_PRIVATE_ROLLOUT references), but the actual target, private delivery, restoration rehearsal and active-job evidence live outside Git and remain unconfirmed; G8 owner gate still applies to any production action.

HISTORICAL_REVALIDATION_REQUIRED · Docs exist at 5db1a9a1 (DEPLOY_DOKPLOY.md, PG18_UPGRADE_RUNBOOK.md and ATTACHMENTS_PRIVATE_ROLLOUT references), but the actual target, private delivery, restoration rehearsal and active-job evidence live outside Git and remain unconfirmed; G8 owner gate still applies to any production action.

- [ ] Static assessment. No current reproduction claim.
- [ ] Authorized Ops confirms target, update trigger, credential separation, CDN denial, monitoring, restore and rollback rehearsal; record findings before requesting G8.
- [ ] Perform one full restore rehearsal to a staging target from production backup and time it; document rollback trigger thresholds before any G8 request.
- [ ] Revision, baseline reproduction or static proof, decision, independent review and exact-head retest. No automatic closure.

Dependencies · ('WORK') · decision PM evidence disposition · [docs/pospay/DEPLOY_DOKPLOY.md](../../pospay/DEPLOY_DOKPLOY.md) · [docs/pospay/PG18_UPGRADE_RUNBOOK.md](../../pospay/PG18_UPGRADE_RUNBOOK.md) · [docs/delivery-pipeline.md](../../delivery-pipeline.md) · docs/pospay/DEPLOY_DOKPLOY.md, docs/pospay/PG18_UPGRADE_RUNBOOK.md, docs/delivery-pipeline.md:46

Original claim · **Target and restoration proof.** DEPLOY_DOKPLOY:9–16,182–245, PG18 runbook:3, ATTACHMENTS_PRIVATE_ROLLOUT:3–10. Actual target, private delivery, restoration and active jobs outside Git.

Upstream references · No selected patch linked. See registry for historical references.

### PERF-001 · HISTORICAL_REVALIDATION_REQUIRED

P2 · MEDIUM · PM-PERF-001 · Tester 2 + operator · [PERF](../07-UNRESOLVED/PERF/README.md)

PERFORMANCE_AUDIT.md exists at 5db1a9a1 recording repeated navigation delays (audit lines 12-22 per registry); current latency on the 5db1a9a1 tree is unknown and no reprofile results were found.

HISTORICAL_REVALIDATION_REQUIRED · PERFORMANCE_AUDIT.md exists at 5db1a9a1 recording repeated navigation delays (audit lines 12-22 per registry); current latency on the 5db1a9a1 tree is unknown and no reprofile results were found.

- [ ] Static assessment. No current reproduction claim.
- [ ] Reprofile the cited journeys under representative network latency on the current head; remove only confirmed duplicate sequential reads without weakening permission freshness.
- [ ] Re-measure the same journeys before/after; navigation must improve or stay flat and permission checks must remain enforced (negative test for unauthorized navigation).
- [ ] Revision, baseline reproduction or static proof, decision, independent review and exact-head retest. No automatic closure.

Dependencies · ('OPS') · decision PM evidence disposition · [docs/pospay/PERFORMANCE_AUDIT.md](../../pospay/PERFORMANCE_AUDIT.md) · docs/pospay/PERFORMANCE_AUDIT.md

Original claim · **Navigation latency history.** PERFORMANCE_AUDIT:12–22 records repeated navigation delays. Current latency unknown.

Upstream references · No selected patch linked. See registry for historical references.

### PERF-002 · FIX_PRESENT_UNVERIFIED

P1 · MEDIUM · PM-PERF-002 · Developer 1 + Tester 3 · [OPS](../05-PARTIALLY-IMPLEMENTED/OPS/README.md)

Mitigation has evolved at 5db1a9a1: ci.yml documents the OOM history (default ~4GB OOMed 2026-12-13 PR #191 raised to 6144; 6144 OOMed at 191s on Draft PR #447) and now typechecks with NODE_OPTIONS --max-old-space-size=8192; nixpacks.toml keeps 6144 for build only. Cross-checked cold/warm comparison on a target-sized worker is still missing.

FIX_PRESENT_UNVERIFIED · Mitigation has evolved at 5db1a9a1: ci.yml documents the OOM history (default ~4GB OOMed 2026-12-13 PR #191 raised to 6144; 6144 OOMed at 191s on Draft PR #447) and now typechecks with NODE_OPTIONS --max-old-space-size=8192; nixpacks.toml keeps 6144 for build only. Cross-checked cold/warm comparison on a target-sized worker is still missing.

- [ ] Static assessment. No current reproduction claim.
- [ ] Compare cold/warm full checks and the production build on a target-sized worker; keep strictness and only isolate costly types after profiling.
- [ ] Full tsc and next build must pass under the documented budgets on a spec-representative runner, with peak heap recorded below the limit.
- [ ] Revision, baseline reproduction or static proof, decision, independent review and exact-head retest. No automatic closure.

Dependencies · ('WORK') · decision PM evidence disposition · [.github/workflows/ci.yml](../../../.github/workflows/ci.yml) · [nixpacks.toml](../../../nixpacks.toml) · [tsconfig.build.json](../../../tsconfig.build.json) · .github/workflows/ci.yml:70-76, nixpacks.toml:19-27, tsconfig.build.json

Original claim · **Typecheck memory history.** CI:70–75 records historical typecheck OOM. Nixpacks:21–26 and tsconfig.build.json use different budgets and scope.

Upstream references · No selected patch linked. See registry for historical references.

### UI-001 · CONFIRMED_OPEN

P2 · MEDIUM · PM-UI-001 · Developer 1 + Tester 3 · [CAT](../05-PARTIALLY-IMPLEMENTED/CAT/README.md)

Confirmed at 5db1a9a1: items/route.ts silently caps all=true at 1000 ('const limit = all ? 1000 : ...') with no pagination metadata, and src/app/c/(slug)/stock/departments/page.tsx fetches '/api/items?all=true' directly; large catalogs can silently lose entries.

CONFIRMED_OPEN · Confirmed at 5db1a9a1: items/route.ts silently caps all=true at 1000 ('const limit = all ? 1000 : ...') with no pagination metadata, and src/app/c/(slug)/stock/departments/page.tsx fetches '/api/items?all=true' directly; large catalogs can silently lose entries.

- [ ] Static assessment. No current reproduction claim.
- [ ] Move affected consumers to paged retrieval with deterministic tie-breaks; test 1001 items, equal names and both languages while preserving array callers during transition.
- [ ] Seed 1001 items with duplicate names in both languages; every item must appear in the department stock view with stable ordering across page loads.
- [ ] Revision, baseline reproduction or static proof, decision, independent review and exact-head retest. No automatic closure.

Dependencies · ('BR') · decision PM evidence disposition · [src/app/api/items/route.ts](../../../src/app/api/items/route.ts) · [src/app/c/(slug)/stock/departments/page.tsx](../../../src/app/c/%5Bslug%5D/stock/departments/page.tsx) · src/app/api/items/route.ts:147-159, src/app/c/(slug)/stock/departments/page.tsx:45

Original claim · **Truncated item lookup.** items/route.ts:147–159,383–398 silently caps all=true at 1,000 and omits pagination. src/app/c/(slug)/stock/departments/page.tsx:45 consumes this mode. Large catalog entries can be absent.

Upstream references · No selected patch linked. See registry for historical references.

### UX-001 · HISTORICAL_REVALIDATION_REQUIRED

P2 · LOW · PM-UX-001 · Tester 2 · [KDS](../04-DONE-UNTESTED/KDS/README.md)

Design-history item: the cited 004-spec KDS image (T093, dense control stack above orders at 390px) corresponds to the specs/004-kitchen-ticket-printing and restaurant stations journey images that exist at 5db1a9a1; no recheck against the current layout was found.

HISTORICAL_REVALIDATION_REQUIRED · Design-history item: the cited 004-spec KDS image (T093, dense control stack above orders at 390px) corresponds to the specs/004-kitchen-ticket-printing and restaurant stations journey images that exist at 5db1a9a1; no recheck against the current layout was found.

- [ ] Static assessment. No current reproduction claim.
- [ ] Recheck the current KDS layout at 390px under live workload and with a keyboard attached; prioritize order visibility if density is confirmed.
- [ ] At 390px with 20+ live orders, the newest order card must remain visible without scrolling past controls, and ticket actions must be reachable one-handed.
- [ ] Revision, baseline reproduction or static proof, decision, independent review and exact-head retest. No automatic closure.

Dependencies · ('REST') · decision PM evidence disposition · [docs/pospay/user-journeys/restaurant/stations/img/final/resp-openorders-en-1024.png](../../pospay/user-journeys/restaurant/stations/img/final/resp-openorders-en-1024.png) · specs/004-kitchen-ticket-printing, docs/pospay/user-journeys/restaurant/stations/img/final/resp-openorders-en-1024.png

Original claim · **Phone kitchen density.** 004 T093 KDS image in §22 shows a dense control stack above orders at 390 px.

Upstream references · No selected patch linked. See registry for historical references.

### ARCH-001 · RISK_ONLY

P1 · MEDIUM · PM-ARCH-001 · Developer 1 + Tester 3 · [SALE](../04-DONE-UNTESTED/SALE/README.md)

Sales, POS and returns share transaction ownership. Concentration does not establish a runtime failure.

RISK_ONLY · Sales, POS and returns share transaction ownership. Concentration does not establish a runtime failure.

- [ ] Static assessment. No current reproduction claim.
- [ ] Extract one pure calculation at a time under parity tests, preserving lock order and the single transaction boundary.
- [ ] Each extraction slice must show byte-identical sale/return outcomes on a parity fixture corpus and preserve deadlock-free lock order under the existing concurrency suites.
- [ ] Revision, baseline reproduction or static proof, decision, independent review and exact-head retest. No automatic closure.

Dependencies · ('POS', 'MONEY') · decision PM evidence disposition · [src/app/api/sales/route.ts](../../../src/app/api/sales/route.ts) · [src/lib/uom/returns.ts](../../../src/lib/uom/returns.ts) · src/app/api/sales/route.ts, src/lib/uom/returns.ts

Original claim · **Concentrated writers.** sales/route.ts:980–end, company POS page and uom/returns.ts combine many branches of sensitive workflows. Multiple stations require the same writer.

Upstream references · [PR #503 (018-2S)](https://github.com/lolotam/POSPAY_NEW/pull/503) · [PR #506 (018-2T)](https://github.com/lolotam/POSPAY_NEW/pull/506)

### DOC-001 · FIX_PRESENT_UNVERIFIED

P1 · HIGH · PM-DOC-001 · PM + owner · [ID](../04-DONE-UNTESTED/ID/README.md)

Old conflicting login paragraphs are absent from the protected short entry points. Verify current split login instructions against a disposable environment.

FIX_PRESENT_UNVERIFIED · Old conflicting login paragraphs are absent from the protected short entry points. Verify current split login instructions against a disposable environment.

- [ ] Static assessment. No current reproduction claim.
- [ ] Fix both references to separate privileged vs tenant logins, confirm the actual recount function name against migrations, and document disabled-recount behavior; compare migration 0138 with production login checks.
- [ ] Start server.ts with a non-bypass tenant URL: startup must proceed for the tenant pool and refuse only the invalid privileged pairing, per the documented checks.
- [ ] Revision, baseline reproduction or static proof, decision, independent review and exact-head retest. No automatic closure.

Dependencies · ('SEC') · decision Owner confirms which login policy is authoritative (bypass-capable login role vs restricted tenant access) and the canonical recount function name. · [CLAUDE.md](../../../CLAUDE.md) · [README.md](../../../README.md) · [docs/engineering/REFERENCE.md](../../engineering/REFERENCE.md) · CLAUDE.md, README.md, docs/engineering/REFERENCE.md

Original claim · **Login guidance conflict.** CLAUDE:106–108 requires bypass capability on the login. README:143–146 and login-checks:79–167 require restricted tenant access. README also names a different recount function and says startup stops.

Upstream references · No selected patch linked. See registry for historical references.

### DOC-002 · FIX_PRESENT_UNVERIFIED

P3 · LOW · PM-DOC-002 · PM + owner · [WEB](../04-DONE-UNTESTED/WEB/README.md)

Protected README refers to the pinned .nvmrc and setup guide. Repeat clean onboarding and role preflight.

FIX_PRESENT_UNVERIFIED · Protected README refers to the pinned .nvmrc and setup guide. Repeat clean onboarding and role preflight.

- [ ] Static assessment. No current reproduction claim.
- [ ] Align setup, default seed and two-role prerequisites with a single maintained example; validate on an isolated fresh checkout.
- [ ] On a fresh isolated checkout, follow only the README: Node 24, seeded default tenant, two roles, and the six business types render consistently.
- [ ] Revision, baseline reproduction or static proof, decision, independent review and exact-head retest. No automatic closure.

Dependencies · ('ID') · decision PM evidence disposition · [README.md](../../../README.md) · [.nvmrc](../../../.nvmrc) · [CONTRIBUTING.md](../../../CONTRIBUTING.md) · README.md:7, .nvmrc, CONTRIBUTING.md

Original claim · **Onboarding drift.** README:3,80–91 lists five types and older Node minimum. CONTRIBUTING:39–66 includes manual role setup. schema.ts:23 and .nvmrc show six types and Node 24 target.

Upstream references · No selected patch linked. See registry for historical references.

### AI-001 · DECISION_REQUIRED

P1 · MEDIUM · PM-AI-001 · PM + owner · [OPS](../05-PARTIALLY-IMPLEMENTED/OPS/README.md)

Routing precedence is clear in G4. Separate owner-ratified constitution wording alignment remains.

DECISION_REQUIRED · Routing precedence is clear in G4. Separate owner-ratified constitution wording alignment remains.

- [ ] Static assessment. No current reproduction claim.
- [ ] Open the authorized governance PR to align constitution Section VII and Development Workflow wording; verify no conflicting live routing and preserve reviewer independence.
- [ ] After the PR, no document may name superseded routing as binding; a routing-conflict grep across constitution/MODELS/AGENTS/CLAUDE must return only historical, clearly-marked references.
- [ ] Revision, baseline reproduction or static proof, decision, independent review and exact-head retest. No automatic closure.

Dependencies · ('WORK') · decision PM evidence disposition · [docs/delivery-pipeline.md](../../delivery-pipeline.md) · [.specify/memory/constitution.md](../../../.specify/memory/constitution.md) · docs/delivery-pipeline.md, .specify/memory/constitution.md

Original claim · **Historical routing conflict.** Constitution:102–116,126–132 and MODELS:3–15 contain older routing and bot duties. Current policy supersedes them.

Upstream references · No selected patch linked. See registry for historical references.

### AI-002 · FIX_PRESENT_UNVERIFIED

P1 · LOW · PM-AI-002 · PM + owner · [OPS](../05-PARTIALLY-IMPLEMENTED/OPS/README.md)

The protected CLAUDE adapter imports AGENTS. The repeated binding table is absent in both. Documentation scope only.

FIX_PRESENT_UNVERIFIED · The protected CLAUDE adapter imports AGENTS. The repeated binding table is absent in both. Documentation scope only.

- [ ] Static document verification
- [ ] Keep one binding table. Recheck after instruction edits.
- [ ] Confirm adapter import and absence of duplicate tier tables.
- [ ] Revision, baseline reproduction or static proof, decision, independent review and exact-head retest. No automatic closure.

Dependencies · ('WORK') · decision PM evidence disposition · [CLAUDE.md](../../../CLAUDE.md) · [AGENTS.md](../../../AGENTS.md) · [docs/delivery-pipeline.md](../../delivery-pipeline.md) · CLAUDE.md:3, AGENTS.md:3, docs/delivery-pipeline.md

Original claim · **Repeated policy tables.** AGENTS:14–20 and CLAUDE:15–21 repeat the binding table. Divergence risk grows with each update.

Upstream references · No selected patch linked. See registry for historical references.

### AI-003 · DECISION_REQUIRED

P1 · MEDIUM · PM-AI-003 · PM + owner · [OPS](../05-PARTIALLY-IMPLEMENTED/OPS/README.md)

Unified policy exists (docs/delivery-pipeline.md, G4/G8 ratified 2026-12-25, tiers at lines 15-23 and review rules at 35-52) but trigger definitions for when new-station/full Spec Kit requirements apply to routine changes, and accepted evidence reuse between tiers, remain undefined; registry warns repeated gates can delay work.

DECISION_REQUIRED · Unified policy exists (docs/delivery-pipeline.md, G4/G8 ratified 2026-12-25, tiers at lines 15-23 and review rules at 35-52) but trigger definitions for when new-station/full Spec Kit requirements apply to routine changes, and accepted evidence reuse between tiers, remain undefined; registry warns repeated gates can delay work.

- [ ] Static assessment. No current reproduction claim.
- [ ] Define tier triggers and accepted evidence reuse; measure wait time versus review value by tier; any change to mandatory reviews needs explicit owner approval.
- [ ] After the decision, two sampled routine tasks and two new-station tasks must classify unambiguously under the documented triggers with recorded review wait times.
- [ ] Revision, baseline reproduction or static proof, decision, independent review and exact-head retest. No automatic closure.

Dependencies · ('WORK') · decision Owner approves the trigger matrix for Spec Kit/review tiers and which prior evidence (debates, reviews, QA receipts) is reusable across tiers. · [docs/delivery-pipeline.md](../../delivery-pipeline.md) · [.specify/memory/constitution.md](../../../.specify/memory/constitution.md) · docs/delivery-pipeline.md:17, docs/delivery-pipeline.md:35, .specify/memory/constitution.md

Original claim · **Review scope ambiguity.** Unified policy:17–38,50–53, constitution:58–69. New-station requirements may be applied to routine changes. Repeated gates and staffing can delay work.

Upstream references · No selected patch linked. See registry for historical references.

## Routing

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `PM-SPEC-001` | P0 · PM | BACKLOG | — | 0192 and validation/refusal helpers landed. Branch configuration, manual intake, settlement and the supervised end-to-end path remain incomplete. |
| `PM-SPEC-002` | P0 · PM | BACKLOG | — | Upstream corrected QR integration boundaries only. Revocable guest publication and order admission remain missing. |
| `PM-SPEC-003` | P0 · PM | BACKLOG | — | G3 is still frozen. Structured hold activation remains excluded pending disposition. |
| `PM-SPEC-004` | P0 · PM | BACKLOG | — | Variance locking landed. Stock ledger, costing, material consumption and integrated 035 evidence are incomplete. |
| `PM-SPEC-005` | P0 · PM | BACKLOG | — | Original print paths exist. AC-092/093 and AC-023 fixture checks passed locally. Integrated device and duplicate-claim evidence remains outstanding. Activation must still return 409. |
| `PM-DB-001` | P0 · PM | BACKLOG | — | 0192 committed for PLAT, no live application inferred. 0193 unassigned at pin. Preserve 0188/0189 and use NNNN until PM assignment for QR. |
| `PM-DB-002` | P2 · PM | BACKLOG | — | drizzle/0188_customer_credit_tags_block.sql:9 at 5db1a9a1 adds customer_limit_range CHECK (credit_limit &gt;= 0 AND credit_limit &lt; 'NaN') NOT VALID; no later validation migration exists and no legacy-r |
| `PM-TEN-001` | P0 · PM | BACKLOG | — | Tenant/privileged split is hardened in code at 5db1a9a1: pool.ts documents a non-superuser tenant role, refuses production startup when DATABASE_PRIVILEGED_URL is missing or equals the tenant URL (p |
| `PM-SEC-001` | P1 · PM | BACKLOG | — | Confirmed per-process design at 5db1a9a1: forgot-password-attempts.ts header states 'The counter lives in the memory of the process' with FORGOT_PASSWORD_LIMIT=3 per hour; a scaled deployment would |
| `PM-FIN-001` | P1 · PM | BACKLOG | — | Boundary unchanged at 5db1a9a1: sales/route.ts derives idempotencyKey at :1027, reserves only when a key exists (:1303), and branches on !idempotencyKey at :1194; unkeyed ordinary sales have no rese |
| `PM-FIN-002` | P0 · PM | BACKLOG | — | Payment sandbox journey record exists (docs/pospay/qa/PAYMENT_SANDBOX_JOURNEY_2026-12-12.md) and specs/033 exists at 5db1a9a1, but no link/callback/refund/dispute/payout reconciliation evidence or t |
| `PM-TEST-001` | P2 · PM | BACKLOG | — | Recheck fixture ownership and dependency cleanup in isolated PostgreSQL. A missing direct cleanup string does not prove a foreign-key failure. |
| `PM-TEST-002` | P0 · PM | BACKLOG | — | 033 upstream recorded 112/118 closed. Remaining T033, T069, T100, T116–118 require adoption evidence here. |
| `PM-TEST-003` | P0 · PM | BACKLOG | — | UTC wall time now explicitly projected by the raw test fixture. No production timestamp change. Physical kitchen acceptance remains open. |
| `PM-OPS-001` | P0 · PM | BACKLOG | — | Unchanged at 5db1a9a1: health/route.ts returns constant status 'ok' with version fallback '1.0.0' while package.json is 1.0.7; railway.json sets healthcheckPath /api/health, so Railway liveness prov |
| `PM-OPS-002` | P2 · PM | BACKLOG | — | Confirmed at 5db1a9a1: server.ts runs a serial 5s deposit sweep with generic '(Server) Deposit worker failed' logging (lines ~442-449); ordered bounded tenant scans and generic failure logging can o |
| `PM-OPS-003` | P0 · PM | BACKLOG | — | Docs exist at 5db1a9a1 (DEPLOY_DOKPLOY.md, PG18_UPGRADE_RUNBOOK.md and ATTACHMENTS_PRIVATE_ROLLOUT references), but the actual target, private delivery, restoration rehearsal and active-job evidence |
| `PM-PERF-001` | P2 · PM | BACKLOG | — | PERFORMANCE_AUDIT.md exists at 5db1a9a1 recording repeated navigation delays (audit lines 12-22 per registry); current latency on the 5db1a9a1 tree is unknown and no reprofile results were found. |
| `PM-PERF-002` | P1 · PM | BACKLOG | — | Mitigation has evolved at 5db1a9a1: ci.yml documents the OOM history (default ~4GB OOMed 2026-12-13 PR #191 raised to 6144; 6144 OOMed at 191s on Draft PR #447) and now typechecks with NODE_OPTIONS |
| `PM-UI-001` | P2 · PM | BACKLOG | — | Confirmed at 5db1a9a1: items/route.ts silently caps all=true at 1000 ('const limit = all ? 1000 : ...') with no pagination metadata, and src/app/c/(slug)/stock/departments/page.tsx fetches '/api/ite |
| `PM-UX-001` | P2 · PM | BACKLOG | — | Design-history item: the cited 004-spec KDS image (T093, dense control stack above orders at 390px) corresponds to the specs/004-kitchen-ticket-printing and restaurant stations journey images that e |
| `PM-ARCH-001` | P1 · PM | BACKLOG | — | Sales, POS and returns share transaction ownership. Concentration does not establish a runtime failure. |
| `PM-DOC-001` | P1 · PM | BACKLOG | — | Old conflicting login paragraphs are absent from the protected short entry points. Verify current split login instructions against a disposable environment. |
| `PM-DOC-002` | P3 · PM | HELD | — | Protected README refers to the pinned .nvmrc and setup guide. Repeat clean onboarding and role preflight. |
| `PM-AI-001` | P1 · PM | BACKLOG | — | Routing precedence is clear in G4. Separate owner-ratified constitution wording alignment remains. |
| `PM-AI-002` | P1 · PM | BACKLOG | — | The protected CLAUDE adapter imports AGENTS. The repeated binding table is absent in both. Documentation scope only. |
| `PM-AI-003` | P1 · PM | BACKLOG | — | Unified policy exists (docs/delivery-pipeline.md, G4/G8 ratified 2026-12-25, tiers at lines 15-23 and review rules at 35-52) but trigger definitions for when new-station/full Spec Kit requirements a |
