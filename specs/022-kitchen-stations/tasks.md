# Tasks — Kitchen stations and item routing (station 5.4)

**Branch** `spec/022-kitchen-stations`

**Input** `specs/022-kitchen-stations/spec.md`, `specs/022-kitchen-stations/plan.md`

**Tier** Heavy

**Migration** Official `0191_kitchen_stations` (journal index 191, snapshot `drizzle/meta/0191_snapshot.json`) follows predecessor `0190_restaurant_customer_display`. The earlier `0185` provisional label and `0186` estimate were superseded in merge order.

## Execution rules

- Every checkbox represents future implementation or verification work.
- `[P]` marks work that can proceed independently after its prerequisites.
- `[USn]` identifies the corresponding user story.
- Write the applicable tests before implementation and prove their expected failure where appropriate.
- Use PGlite for real database behavior and Jest for pure logic and component behavior.
- Use isolated PostgreSQL only for genuine concurrent transactions.
- Preserve existing passing tests and constitutional gates.
- Implementers do not commit. The lead owns commits and the PM owns migration numbering and merge coordination.

## Phase 1 — Setup and integration boundaries

**Goal** Establish the existing contracts and implementation boundaries.

- [ ] T001 Verify Q1–Q8 and AC-001–AC-120 against `specs/022-kitchen-stations/spec.md`, especially independent receipt and original-print identities.
- [ ] T002 Inventory every `submitHeld`, `settleKitchen`, `withdraw`, print claim and offline replay caller in `src/lib/pos/restaurant-kitchen.ts`, `src/app/api/restaurant-orders/`, `src/app/api/sales/` and `src/lib/pos/offline/`.
- [ ] T003 Reconcile the proposed routing lock with `docs/pospay/LOCK_ORDER.md`, `src/lib/validation/tenant-references.ts` and the policy ordering in `specs/020-delivery-zones-hours/plan.md`.
- [ ] T004 Review existing single-kitchen, offline and original-print expectations in `specs/002-order-to-kitchen-integrity/spec.md`, `specs/004-kitchen-ticket-printing/spec.md` and `specs/006-offline-pos/spec.md`.
- [ ] T005 Review the applicable `node_modules/next/dist/docs/` guides, `.agents/skills/ui-sdk/SKILL.md` and the required `node_modules/@ui-sdk/react/docs/` material before implementation.

**Checkpoint** All submission and recovery paths have an identified owner and lock acquisition point.

## Phase 2 — Foundational persistence and authorization

**Goal** Build the shared schema, compatibility boundaries and effective permission vocabulary.

### Tests first

- [ ] T006 [P] Add migration ancestry, existing-data preservation, replay and rollback tests in `src/lib/db/__tests__/kitchen-stations-migration.pglite.test.ts`.
- [ ] T007 [P] Add two-tenant RLS, scoped foreign-key, assignment uniqueness, General and station portion membership tests in `src/lib/db/__tests__/kitchen-stations-isolation.pglite.test.ts`.
- [ ] T008 [P] Add configuration grant, override, custom-role, reset, module and unavailable-permission tests in `src/app/api/__tests__/kitchen-stations-permissions.pglite.test.ts`.
- [ ] T009 [P] Add loading, stale map, failed refresh, identity change and no-role-fallback tests in `src/hooks/__tests__/useKitchenStationPermissions.test.tsx`.
- [ ] T010 [P] Add legacy printed, unprinted, handed, unresolved, active and completed compatibility fixtures in `src/lib/db/__tests__/kitchen-stations-legacy.pglite.test.ts`.

### Implementation

- [ ] T011 Extend `src/lib/db/test-support/restaurant-fixture.ts` and `src/lib/db/test-support/offline-fixture.ts` with two restaurant tenants, independent branches, mixed stations and legacy evidence.
- [ ] T012 Implement the branch configuration, station, assignment, portion, allocation reference and header compatibility schema from plan §6 in `src/lib/db/schema.ts`.
- [ ] T013 Prepare the official `drizzle/0191_kitchen_stations.sql` migration (journal index 191, snapshot `drizzle/meta/0191_snapshot.json`, following predecessor `0190_restaurant_customer_display`) and corresponding `drizzle/meta/_journal.json` integration, including category ancestry, scoped constraints, forced RLS, grants and indexes.
- [ ] T014 Integrate grant expectations, deletion ordering and tenant-reference handling in `src/lib/db/test-support/app-user-grant-expectations.ts`, `src/lib/billing/delete-tenant.ts` and `src/lib/validation/tenant-references.ts`.
- [ ] T015 Register `manageKitchenStations` in `src/lib/auth/roles.ts` and `src/lib/auth/require-fresh-permission.ts`. Verify override handling through `src/lib/auth/permission-cache.ts` and `src/lib/validation/schemas/role-permissions.ts`.
- [ ] T016 Verify effective permission enumeration through `src/app/api/role-permissions/effective/route.ts` and grant/reset compatibility through `src/app/api/role-permissions/route.ts` and `src/app/api/role-permissions/reset/route.ts`.
- [ ] T017 Add translated permission administration in `src/app/c/[slug]/settings/role-permissions/page.tsx`, `messages/ar/settings.json` and `messages/en/settings.json`.
- [ ] T018 Integrate the agreed routing lock order in `src/lib/pos/kitchen-stations.ts`, `docs/pospay/LOCK_ORDER.md` and the matching comment in `src/lib/validation/tenant-references.ts`.
- [ ] T019 Implement explicit legacy interpretation and idempotent General compatibility handling in `src/lib/pos/restaurant-kitchen.ts` and `src/lib/pos/kitchen-routing.ts`.

**Checkpoint** Existing branches retain their original behavior. New tables are tenant-safe. Configuration authority is independently controllable.

## Phase 3 — US1 Configure kitchen stations (P1)

**Goal** Authorized administration with branch-local assignments.

**Independent test** Configure A, leave B unchanged, attempt foreign references, revoke management permission and repeat.

### Tests first

- [ ] T020 [P] [US1] Add branch enablement, station lifecycle, bilingual uniqueness, General permanence, restaurant eligibility and activity tests in `src/app/api/__tests__/kitchen-stations-config.pglite.test.ts`.
- [ ] T021 [P] [US1] Add assignment precedence, clearing, missing destination, cross-tenant references and invalid change-set tests in `src/app/api/__tests__/kitchen-station-assignments.pglite.test.ts`.
- [ ] T022 [P] [US1] Add revision conflict, audit rollback and effective permission refusal tests in `src/app/api/__tests__/kitchen-stations-config-conflict.pglite.test.ts`.
- [ ] T023 [P] [US1] Add station settings and role-gated UI tests in `src/components/restaurant/__tests__/KitchenStationSettings.test.tsx`.

### Implementation

- [ ] T024 [US1] Implement strict bilingual name, revision, assignment operation and scope schemas in `src/lib/validation/schemas/kitchen-stations.ts`.
- [ ] T025 [US1] Implement scoped branch configuration, General establishment, impact queries, assignment writes, conflict handling and `logActivityTx` in `src/lib/pos/kitchen-stations.ts`.
- [ ] T026 [US1] Implement the authorized GET and PUT contracts in `src/app/api/branches/[id]/kitchen-stations/route.ts`.
- [ ] T027 [US1] Implement operational station discovery in `src/app/api/kitchen-orders/stations/route.ts` without exposing administrative data.
- [ ] T028 [US1] Implement `src/components/restaurant/KitchenStationSettings.tsx` and integrate it into `src/app/c/[slug]/settings/branches/page.tsx` alongside the existing `KitchenOutputField.tsx`.
- [ ] T029 [US1] Add configuration, impact, fallback and refusal translations in `messages/ar/settings.json`, `messages/en/settings.json`, `messages/ar/errors.json` and `messages/en/errors.json`.

**Checkpoint** Administrative writes are scoped, revision-controlled and auditable. Other operational roles retain their existing authority.

## Phase 4 — US2 Route mixed submissions (P1)

**Goal** One authoritative batch with complete, disjoint station portions.

**Independent test** Send two burgers and one juice, repeat the send, add water and verify a distinct second batch.

### Tests first

- [ ] T030 [P] [US2] Add pure precedence, fallback, category-free item, modifier, complimentary item and combination routing cases in `src/lib/pos/__tests__/kitchen-routing.test.ts`.
- [ ] T031 [P] [US2] Add mixed-batch, quantity, instruction, additional-send, empty-send and resume tests in `src/app/api/__tests__/kitchen-stations-submission.pglite.test.ts`.
- [ ] T032 [P] [US2] Add stored order-type, waiter restrictions, table requirement, stale version, injected destination and idempotency fingerprint cases in `src/app/api/__tests__/kitchen-stations-send-guards.pglite.test.ts`.
- [ ] T033 [P] [US2] Add interrupted destination write, lost response and duplicate-event tests in `src/app/api/__tests__/kitchen-stations-submission-recovery.pglite.test.ts`.
- [ ] T034 [P] [US2] Add competing send and configuration revision races in `src/lib/pos/__tests__/kitchen-stations-submission-concurrency.pg.test.ts`.

### Implementation

- [ ] T035 [US2] Implement set-based authoritative routing and immutable accepted destination grouping in `src/lib/pos/kitchen-routing.ts`.
- [ ] T036 [US2] Extend `submitHeld`, `projectOrders` and `kitchenProjection` in `src/lib/pos/restaurant-kitchen.ts` to persist and recover complete station partitions.
- [ ] T037 [US2] Integrate routing context before the order lock in `src/app/api/restaurant-orders/[id]/send/route.ts` and maintain strict `sendRestaurantOrderSchema` in `src/lib/validation/schemas/restaurant.ts`.
- [ ] T038 [US2] Return station summaries and fallback warnings through existing order reads in `src/app/api/restaurant-orders/[id]/route.ts` and `src/lib/pos/restaurant-open-orders.ts`.
- [ ] T039 [US2] Preserve the existing deferred batch creation contract in `src/lib/websocket/broadcast.ts` callers and add localized send feedback in `src/app/c/[slug]/pos/page.tsx`, `messages/ar/pos.json` and `messages/en/pos.json`.

**Checkpoint** A successful non-empty send creates one parent batch, one portion per destination and exactly one assignment per submitted allocation.

## Phase 5 — US3 Independent KDS preparation (P1)

**Goal** Scoped preparation actions, isolated departures and reliable reconciliation.

**Independent test** Operate Grill, Drinks and All stations concurrently. Serve Grill and confirm Drinks remains available.

### Tests first

- [ ] T040 [P] [US3] Add dedicated and combined board DTO, status, quantity and privacy tests in `src/app/api/__tests__/kitchen-stations-board.pglite.test.ts`.
- [ ] T041 [P] [US3] Add individual transitions, stale expected quantities, cancellation, station mismatch and terminal-state cases in `src/app/api/__tests__/kitchen-stations-preparation.pglite.test.ts`.
- [ ] T042 [P] [US3] Add scoped bulk readiness, service, explicit All stations confirmation, partial failure and retry tests in `src/app/api/__tests__/kitchen-stations-bulk.pglite.test.ts`.
- [ ] T043 [P] [US3] Add paid dismissal, unpaid refusal, departed ticket and missing allocation cases in `src/app/api/__tests__/kitchen-stations-departure.pglite.test.ts`.
- [ ] T044 [P] [US3] Add active and departed cursor, missed event, late commit, authorization and sibling recovery tests in `src/app/api/__tests__/kitchen-stations-reconciliation.pglite.test.ts`.
- [ ] T045 [P] [US3] Add selection persistence, loading, unavailable, stale actions, identity switches and cashier read-only controls in `src/app/c/[slug]/restaurant/kitchen/__tests__/stations.test.tsx`.
- [ ] T046 [P] [US3] Add simultaneous item updates and independent station departure races in `src/lib/pos/__tests__/kitchen-stations-preparation-concurrency.pg.test.ts`.

### Implementation

- [ ] T047 [US3] Implement station projection, preparation aggregation, remaining quantities and departure derivation in `src/lib/pos/kitchen-station-progress.ts`.
- [ ] T048 [US3] Extend `ticketState`, `kitchenTickets`, `lockTicket`, `refreshTicket` and `prepareTicket` in `src/lib/pos/restaurant-kitchen.ts`.
- [ ] T049 [US3] Add explicit station selection, validation and scope-aware cursors to `src/app/api/kitchen-orders/route.ts`, `src/app/api/kitchen-orders/[id]/route.ts` and `src/lib/validation/schemas/restaurant.ts`.
- [ ] T050 [US3] Scope individual preparation writes and stale responses in `src/app/api/kitchen-orders/[id]/items/[itemId]/route.ts`.
- [ ] T051 [US3] Scope bulk commands, paid dismissal and per-line outcomes in `src/app/api/kitchen-orders/[id]/route.ts`.
- [ ] T052 [US3] Implement `src/components/restaurant/KitchenStationSelector.tsx` and integrate fresh permission gates, station selection, explicit All stations confirmation and independent board state into `src/app/c/[slug]/restaurant/kitchen/page.tsx`.
- [ ] T053 [US3] Extend generation, scope invalidation, full reload and departure reconciliation in `src/app/c/[slug]/restaurant/kitchen/page.tsx` and applicable `src/hooks/useRealtimeData.ts` integration.

**Checkpoint** Dedicated screens cannot operate on sibling portions. Stale reads do not expose previous identities or reintroduce departed work.

## Phase 6 — US4 Coordinate service (P1)

**Goal** Accurate station and whole-order progress without changing payment or guest documents.

**Independent test** Serve one station, add an unsent item and inspect the bill from POS and Orders.

### Tests first

- [ ] T054 [P] [US4] Add combinations of unsent, pending, preparing, ready, served, cancelled and later batches in `src/lib/pos/__tests__/kitchen-station-progress.test.ts`.
- [ ] T055 [P] [US4] Add front-of-house station progress, payment eligibility and waiter revocation cases in `src/components/restaurant/__tests__/KitchenStationProgress.test.tsx`.
- [ ] T056 [P] [US4] Add guest receipt and guest order projection exclusions in `src/lib/print/__tests__/kitchen-station-guest-privacy.test.ts`.

### Implementation

- [ ] T057 [US4] Integrate whole-order readiness and unsent state into `src/lib/pos/kitchen-station-progress.ts` and authorized restaurant order DTOs in `src/app/api/restaurant-orders/[id]/route.ts`.
- [ ] T058 [US4] Implement `src/components/restaurant/KitchenStationProgress.tsx` and integrate into `src/components/pos/CartPanel.tsx`, `src/components/pos/OpenOrdersDialog.tsx` and `src/components/restaurant/OrderDetailDrawer.tsx`.
- [ ] T059 [US4] Preserve existing collection gates in `src/app/c/[slug]/pos/page.tsx` and `src/lib/pos/collect-payment-policy.ts`. Verify internal fields remain outside `src/components/restaurant/OrderReceipt.tsx` and `src/lib/print/saved-receipt.ts`.

**Checkpoint** Staff distinguish partial and complete readiness. Guests and financial decisions remain unchanged.

## Phase 7 — US5 Corrections and cancellations (P1)

**Goal** Preserve authorized corrections and original-station notice delivery.

**Independent test** Correct a previously submitted item after rerouting it, then acknowledge only its original notice.

### Tests first

- [ ] T060 [P] [US5] Add unsent-first, newest-batch-first, valuation, reason validation, replacement and routing-change cases in `src/app/api/__tests__/kitchen-stations-corrections.pglite.test.ts`.
- [ ] T061 [P] [US5] Add ordinary cashier/waiter correction, final-line cancellation, invoice, shift, payment and split refusal cases in `src/app/api/__tests__/kitchen-stations-cancellation.pglite.test.ts`.
- [ ] T062 [P] [US5] Add independent notice delivery, served history, inactive original destination, acknowledgment scope and lost-response cases in `src/app/api/__tests__/kitchen-stations-retractions.pglite.test.ts`.
- [ ] T063 [P] [US5] Add scoped notice presentation and unacknowledged sibling tests in `src/components/restaurant/__tests__/KitchenStationRetractions.test.tsx`.

### Implementation

- [ ] T064 [US5] Preserve original allocation provenance and recalculate affected station portions in `withdraw` and `recordedWithdrawals` in `src/lib/pos/restaurant-kitchen.ts`.
- [ ] T065 [US5] Integrate affected station notices into `src/app/api/restaurant-orders/[id]/items/[itemId]/route.ts` and `src/app/api/restaurant-orders/[id]/route.ts` while retaining existing correction authority.
- [ ] T066 [US5] Add validated station filtering and historical notice access in `src/app/api/kitchen-orders/retractions/route.ts`.
- [ ] T067 [US5] Add scoped, idempotent acknowledgment in `src/app/api/kitchen-orders/retractions/[id]/acknowledge/route.ts`.
- [ ] T068 [US5] Add original-station notice identification and independent confirmation to `src/components/restaurant/Retractions.tsx` and the authorized KDS notice integration.

**Checkpoint** Every withdrawn quantity is traceable to its original station. Missing authorization or a failed bill edit generates no notice.

## Phase 8 — US6 Configuration continuity (P1)

**Goal** Permit prospective changes without moving or losing preparation.

**Independent test** Rename and deactivate stations while work, notices and offline receipts exist.

### Tests first

- [ ] T069 [P] [US6] Add prospective routing, rename, activation, deactivation, fallback, busy checks and disabling tests in `src/app/api/__tests__/kitchen-stations-lifecycle.pglite.test.ts`.
- [ ] T070 [P] [US6] Add configuration-versus-send, withdrawal and deactivation races in `src/lib/pos/__tests__/kitchen-stations-config-concurrency.pg.test.ts`.
- [ ] T071 [P] [US6] Add unavailable selection and historical-label component tests in `src/components/restaurant/__tests__/KitchenStationLifecycle.test.tsx`.

### Implementation

- [ ] T072 [US6] Complete busy detection for active preparation, outstanding notices and known unresolved receipts in `src/lib/pos/kitchen-stations.ts`.
- [ ] T073 [US6] Preserve submitted labels and selection invalidation in `src/lib/pos/kitchen-routing.ts`, `src/components/restaurant/KitchenStationSelector.tsx` and `src/app/c/[slug]/restaurant/kitchen/page.tsx`.
- [ ] T074 [US6] Integrate revision-aware impact confirmation and historical General compatibility in `src/components/restaurant/KitchenStationSettings.tsx` and `src/app/api/branches/[id]/kitchen-stations/route.ts`.

**Checkpoint** Historical work remains traceable. Deactivation and disabling cannot strand known work.

## Phase 9 — US7 Financial and settlement compatibility (P1)

**Goal** Preserve exact financial outcomes and atomic preparation through every settlement path.

**Independent test** Settle equivalent single-kitchen and routed bills, inject a routing failure, then return and void eligible sales.

### Tests first

- [ ] T075 [P] [US7] Add KWD merchandise, modifier, discount, service, delivery, tip, tender, stock, loyalty, drawer and GL parity cases in `src/app/api/__tests__/kitchen-stations-money.pglite.test.ts`.
- [ ] T076 [P] [US7] Add normal, linked and Orders completion, paid non-dine-in and automatic dine-in departure cases in `src/app/api/__tests__/kitchen-stations-settlement.pglite.test.ts`.
- [ ] T077 [P] [US7] Add first, intermediate and final split payments, redistribution and undo in `src/app/api/__tests__/kitchen-stations-split.pglite.test.ts`.
- [ ] T078 [P] [US7] Add injected automatic submission failures and full financial rollback assertions in `src/app/api/__tests__/kitchen-stations-settlement-rollback.pglite.test.ts`.
- [ ] T079 [P] [US7] Add return, invoice void, restored obligation, split delivery replacement and financial permission cases in `src/app/api/__tests__/kitchen-stations-return-void.pglite.test.ts`.
- [ ] T080 [P] [US7] Add real settlement-versus-routing configuration races in `src/lib/pos/__tests__/kitchen-stations-settlement-concurrency.pg.test.ts`.

### Implementation

- [ ] T081 [US7] Extend `settleKitchen` in `src/lib/pos/restaurant-kitchen.ts` for routed automatic batches, existing departures and preserved split batches.
- [ ] T082 [US7] Integrate routing context and transaction-safe automatic submissions in `src/app/api/sales/route.ts` for ordinary and split settlement.
- [ ] T083 [US7] Integrate ordinary and linked completion in `src/app/api/restaurant-orders/[id]/route.ts` and preserve `src/lib/pos/restaurant-bill-split-apply.ts` lifecycle rules.
- [ ] T084 [US7] Verify existing financial restoration behavior in `src/app/api/sales/[id]/route.ts` and `src/lib/pos/restaurant-bill-void-split.ts`. Apply only required station projection compatibility changes.

**Checkpoint** Financial discrepancies are KWD 0.000. No partial checkout survives a failed required routing write.

## Phase 10 — US8 Offline receipts and selective recovery (P1)

**Goal** Recover independently confirmed undelivered work exactly once.

**Independent test** Submit three stations offline, mark Grill handed, Drinks not handed and General unspecified. Lose the first sync response and confirm only Drinks receives preparation.

### Tests first

- [ ] T085 [P] [US8] Add authorized routing snapshot, old snapshot compatibility and destination provenance tests in `src/app/api/__tests__/kitchen-stations-offline-snapshot.pglite.test.ts`.
- [ ] T086 [P] [US8] Add complete station partition, receipt state transition, monotonic revisions, local durability, restart and competing-tab tests in `src/lib/pos/__tests__/offline-station-receipts.test.ts`.
- [ ] T087 [P] [US8] Add handed, undelivered, uncertain, unspecified, mixed three-station and repeated recovery tests in `src/app/api/__tests__/kitchen-stations-offline-replay.pglite.test.ts`.
- [ ] T088 [P] [US8] Add inactive original destinations, missing or altered evidence, held review, rejection, quarantine and disposal tests in `src/app/api/__tests__/kitchen-stations-offline-review.pglite.test.ts`.
- [ ] T089 [P] [US8] Add automatic cash, credit and terminal preparation, failed persistence and atomic settlement recovery in `src/app/api/__tests__/kitchen-stations-offline-settlement.pglite.test.ts` and `src/lib/pos/__tests__/offline-station-settlement.test.ts`.
- [ ] T090 [P] [US8] Add verification, reason, stale revision, actor attribution and duplicate resolution tests in `src/app/api/__tests__/kitchen-stations-offline-resolution.pglite.test.ts`.
- [ ] T091 [P] [US8] Add lost response, simultaneous replay and explicit resolution races in `src/lib/pos/__tests__/kitchen-stations-offline-concurrency.pg.test.ts`.
- [ ] T092 [P] [US8] Add per-station receipt controls, unavailable operations and independent review display tests in `src/components/pos/__tests__/OfflineStationReceipts.test.tsx`.

### Implementation

- [ ] T093 [US8] Extend authorized snapshot and replayable routing provenance in `src/lib/pos/offline/snapshot.ts`, `src/lib/pos/offline/prepare.ts`, `src/lib/pos/offline/local.ts` and `src/lib/pos/offline/pricing.ts`.
- [ ] T094 [US8] Implement station-aware receipt history, transitions and evidence types in `src/lib/pos/offline/station-receipts.ts` and `src/lib/validation/schemas/offline-pos.ts`.
- [ ] T095 [US8] Extend `LocalBatch`, `submitPortions`, `automaticBatch`, local receipt updates, freeze and original reservation in `src/lib/pos/offline/queue.ts`.
- [ ] T096 [US8] Preserve durable bill, action and payment writes in `src/lib/pos/offline/store.ts`, `src/lib/pos/offline/queue.ts` and the existing payment preparation paths.
- [ ] T097 [US8] Implement station-aware freeze publication, stale-history protection and delivery queue keys in `src/lib/pos/offline/sync.ts`.
- [ ] T098 [US8] Extend verified submission, archived-command handling, exact partition validation, independent receipt replay and conditional dispatch in `src/lib/pos/offline/replay.ts`.
- [ ] T099 [US8] Extend automatic preparation bindings in `src/lib/pos/offline/settlement.ts` and their use in `src/app/api/sales/route.ts`.
- [ ] T100 [US8] Preserve independent station evidence during intake, approval, quarantine, late handling and disposal in `src/lib/pos/offline/intake.ts`, `review.ts`, `late.ts` and `disposal.ts`.
- [ ] T101 [US8] Implement station-specific `resolve_delivery` authorization, revision checks, outcomes and audit in `src/app/api/kitchen-orders/[id]/route.ts`.
- [ ] T102 [US8] Implement `src/components/pos/OfflineStationReceipts.tsx` and integrate into `OfflineTicket.tsx`, `OfflineQueue.tsx`, `OfflineReview.tsx` and `src/components/restaurant/OfflineDelivery.tsx`.
- [ ] T103 [US8] Add bilingual receipt, synchronization, review, delivery and unavailable-operation text to `messages/ar/restaurant.json`, `messages/en/restaurant.json`, `messages/ar/pos.json` and `messages/en/pos.json`.

**Checkpoint** A receipt for one station cannot suppress, duplicate or authorize delivery for another. Previously delivered or dispatched portions remain protected.

## Phase 11 — US9 Independent station printing (P2)

**Goal** One original preparation document per eligible station portion with independent COPY and VOID handling.

**Independent test** Race two enabled kitchen screens, manually repeat Grill and verify Drinks retains its own print state.

### Tests first

- [ ] T104 [P] [US9] Add original claims, repeated claim semantics, output eligibility, authorization and cross-branch refusal tests in `src/app/api/__tests__/kitchen-stations-print.pglite.test.ts`.
- [ ] T105 [P] [US9] Add distinct station documents, quantity corrections, VOID, COPY, bilingual wrapping, 58 mm, 80 mm and price exclusion tests in `src/lib/print/__tests__/kitchen-station-documents.test.ts`.
- [ ] T106 [P] [US9] Add per-portion baseline, historical suppression, local reservation, lost claim response, bounded storage and selection change tests in `src/hooks/__tests__/useKitchenStationAutoPrint.test.tsx`.
- [ ] T107 [P] [US9] Add offline original reservation, uncertainty, synchronization and online COPY recovery tests in `src/lib/pos/__tests__/offline-station-print.test.ts` and `src/app/api/__tests__/kitchen-stations-offline-print.pglite.test.ts`.
- [ ] T108 [P] [US9] Add simultaneous same-station and different-station original claim races in `src/lib/pos/__tests__/kitchen-stations-print-concurrency.pg.test.ts`.
- [ ] T109 [P] [US9] Add cashier, KDS, All stations, unauthorized and partial document invocation component tests in `src/components/restaurant/__tests__/KitchenStationPrintActions.test.tsx`.

### Implementation

- [ ] T110 [US9] Implement scoped station document source and original claim in `src/app/api/kitchen-orders/[id]/route.ts` and `src/app/api/kitchen-orders/[id]/print/route.ts`.
- [ ] T111 [US9] Extend station-specific browser documents and correction formatting in `src/lib/print/documents.ts` and `src/lib/pos/offline/documents.ts`.
- [ ] T112 [US9] Extend device reservations and safe legacy print state in `src/lib/print/device-print-state.ts`.
- [ ] T113 [US9] Implement per-station candidate enumeration, fresh source validation, automatic suppression and manual COPY in `src/hooks/useKitchenAutoPrint.ts` and `src/hooks/useKitchenTicket.ts`.
- [ ] T114 [US9] Integrate separate print actions in `src/components/restaurant/KitchenPrintActions.tsx`, `KitchenPrintBaseline.tsx`, `KitchenAutoPrintToggle.tsx` and `src/components/pos/OfflineTicket.tsx`.
- [ ] T115 [US9] Add station document, COPY, VOID, failed invocation and output translations to `messages/ar/print.json`, `messages/en/print.json`, `messages/ar/restaurant.json` and `messages/en/restaurant.json`.

**Checkpoint** A mixed batch produces independent station documents. No repeat is presented as another original.

## Phase 12 — Cross-cutting verification and delivery

- [ ] T116 [P] Add end-to-end service, routing population, preparation, correction and lifecycle scenarios meeting SC-001, SC-003–SC-007, SC-014 and SC-015 in `e2e/tests/kitchen-stations.spec.ts`.
- [ ] T117 [P] Add connected performance, missed notification and late-commit measurement meeting SC-002 in `e2e/tests/kitchen-stations-realtime.spec.ts`.
- [ ] T118 [P] Add the required 60 financial parity and 20 return/void scenarios for SC-008 and SC-009 in `src/app/api/__tests__/kitchen-stations-financial-matrix.pglite.test.ts`.
- [ ] T119 [P] Add the 30-batch offline mixed receipt and replay population for SC-010 in `src/app/api/__tests__/kitchen-stations-offline-matrix.pglite.test.ts`.
- [ ] T120 [P] Add the four-mode competing-device original, repeat and correction population for SC-011 in `e2e/tests/kitchen-stations-print.spec.ts`.
- [ ] T121 [P] Add the two-tenant, two-branch, custom-role and permission-change matrix for SC-012 in `src/app/api/__tests__/kitchen-stations-access-matrix.pglite.test.ts`.
- [ ] T122 [P] Add Arabic RTL and English LTR checks at 390, 820, 1024 and 1440 px, touch measurements, phone tables and long-content checks for SC-013 in `e2e/tests/kitchen-stations-responsive.spec.ts`.
- [ ] T123 Verify the canonical migration ancestry, RLS, grants, journal sequence and tenant cleanup against `drizzle/0191_kitchen_stations.sql`, `drizzle/meta/0191_snapshot.json`, `drizzle/meta/_journal.json` and `src/lib/billing/delete-tenant.ts`.
- [ ] T124 Review the cumulative lock acquisition paths against `docs/pospay/LOCK_ORDER.md` and execute the isolated PostgreSQL race tests defined in T034, T046, T070, T080, T091 and T108.
- [ ] T125 During implementation, execute and record the four constitutional quality gates from `.specify/memory/constitution.md`, including migration validation and the complete Jest suite.
- [ ] T126 Reconcile the completed implementation and evidence with `specs/022-kitchen-stations/analyze.md`, close confirmed findings and prepare the heavy-tier review handoff under `docs/pospay/PIPELINE.md`.

**Checkpoint** All approved requirements, financial parity, isolation, independent recovery and original-ticket contracts have implementation evidence.

## Acceptance criterion to test task matrix

Every row references a test-authoring or explicit verification task.

| AC | Test tasks |
|---|---|
| AC-001 | T006, T010, T116 |
| AC-002 | T020, T121 |
| AC-003 | T020, T023 |
| AC-004 | T020, T022 |
| AC-005 | T021, T030 |
| AC-006 | T021, T031 |
| AC-007 | T007, T020 |
| AC-008 | T008, T023, T121 |
| AC-009 | T007, T021, T121 |
| AC-010 | T020 |
| AC-011 | T020, T022 |
| AC-012 | T031, T116 |
| AC-013 | T031, T033 |
| AC-014 | T031 |
| AC-015 | T030, T031 |
| AC-016 | T030, T031, T075 |
| AC-017 | T021, T030, T031 |
| AC-018 | T030, T031 |
| AC-019 | T031, T116 |
| AC-020 | T032, T116 |
| AC-021 | T032, T121 |
| AC-022 | T032 |
| AC-023 | T033 |
| AC-024 | T033, T034 |
| AC-025 | T040, T045 |
| AC-026 | T040, T045 |
| AC-027 | T040, T045 |
| AC-028 | T040, T122 |
| AC-029 | T041, T116 |
| AC-030 | T042 |
| AC-031 | T042, T043, T046 |
| AC-032 | T040, T054 |
| AC-033 | T041, T046 |
| AC-034 | T041, T042 |
| AC-035 | T042 |
| AC-036 | T008, T045, T104, T121 |
| AC-037 | T009, T045 |
| AC-038 | T045 |
| AC-039 | T009, T045 |
| AC-040 | T054, T055, T116 |
| AC-041 | T054, T055 |
| AC-042 | T054, T055 |
| AC-043 | T054, T055 |
| AC-044 | T055, T076 |
| AC-045 | T056, T105 |
| AC-046 | T055, T079 |
| AC-047 | T060 |
| AC-048 | T060, T118 |
| AC-049 | T060 |
| AC-050 | T060 |
| AC-051 | T060, T062 |
| AC-052 | T060 |
| AC-053 | T060, T062 |
| AC-054 | T061, T121 |
| AC-055 | T061, T062 |
| AC-056 | T062, T063 |
| AC-057 | T062 |
| AC-058 | T061, T078 |
| AC-059 | T069, T070 |
| AC-060 | T030, T069 |
| AC-061 | T069, T070 |
| AC-062 | T021, T069 |
| AC-063 | T069, T071, T105 |
| AC-064 | T045, T071 |
| AC-065 | T010, T069 |
| AC-066 | T069, T070 |
| AC-067 | T075, T118 |
| AC-068 | T075, T118 |
| AC-069 | T075, T118 |
| AC-070 | T077 |
| AC-071 | T077 |
| AC-072 | T076 |
| AC-073 | T076 |
| AC-074 | T043, T076 |
| AC-075 | T078, T080 |
| AC-076 | T079, T118 |
| AC-077 | T079, T118 |
| AC-078 | T077, T079, T118 |
| AC-079 | T079, T121 |
| AC-080 | T085, T086 |
| AC-081 | T086, T092 |
| AC-082 | T087, T107, T119 |
| AC-083 | T087, T091, T119 |
| AC-084 | T087, T119 |
| AC-085 | T087, T090, T092 |
| AC-086 | T088, T090 |
| AC-087 | T010, T085 |
| AC-088 | T023, T092 |
| AC-089 | T086, T089 |
| AC-090 | T088, T089 |
| AC-091 | T104, T109, T120 |
| AC-092 | T104, T105, T109 |
| AC-093 | T104, T105, T109 |
| AC-094 | T106, T108, T120 |
| AC-095 | T104, T105, T108 |
| AC-096 | T105, T109 |
| AC-097 | T105, T122 |
| AC-098 | T106, T120 |
| AC-099 | T022, T070 |
| AC-100 | T008, T009, T022 |
| AC-101 | T007, T021 |
| AC-102 | T032 |
| AC-103 | T032, T034 |
| AC-104 | T041, T054 |
| AC-105 | T042, T045 |
| AC-106 | T041, T043 |
| AC-107 | T044, T117 |
| AC-108 | T009, T044, T045, T121 |
| AC-109 | T062, T063, T069 |
| AC-110 | T077 |
| AC-111 | T061, T076, T078 |
| AC-112 | T087, T091, T119 |
| AC-113 | T090, T091 |
| AC-114 | T086, T091 |
| AC-115 | T085, T088 |
| AC-116 | T106, T108 |
| AC-117 | T107, T120 |
| AC-118 | T023, T045, T092, T105, T122 |
| AC-119 | T045, T055, T122 |
| AC-120 | T006, T007, T010, T121, T123 |

## Dependencies and execution order

| Phase | Prerequisites | Permitted parallel work |
|---|---|---|
| Setup | None | Documentation and caller inspection |
| Foundation | Setup | Independent fixture, authorization and migration tests |
| US1 | Foundation | Configuration API and UI tests |
| US2 | Foundation and US1 routing contract | Pure routing and send contract tests |
| US3 | US2 allocation and portion contract | Board, command and reconciliation tests |
| US4 | US2 and US3 progress contract | Front-of-house and guest privacy tests |
| US5 | US2 and US3 | Correction and notice tests |
| US6 | US1, US2 and US5 | Configuration conflict and historical-label tests |
| US7 | US2 and US3 departure lifecycle | Financial parity and split tests |
| US8 | US1, US2 and US7 automatic submission contract | Snapshot, queue, review and replay tests |
| US9 | US2, US3 and US8 print evidence contract | Document, browser and claim tests |
| Final verification | All stories | Independent scenario populations and viewport testing |

US6's complete deactivation checks require US8 receipt integration before release. US9 document rendering can begin once station projections are stable. Its final original-claim acceptance depends on offline evidence integration.

Keep shared edits to `restaurant-kitchen.ts`, `schema.ts`, `sales/route.ts`, offline evidence shapes and KDS routes coordinated.

## Implementation strategy

### First independently demonstrable increment

Foundation, US1, US2 and US3 provide branch configuration, deterministic routing and independent preparation in controlled fixtures.

This increment is insufficient for production enablement because settlement, corrections, offline recovery and printing remain mandatory.

### Subsequent increments

1. Add front-of-house progress, corrections and prospective configuration changes.
2. Prove financial parity and automatic submission.
3. Complete Q7 per-station delivery recovery.
4. Complete Q8 independent browser printing.
5. Execute cross-cutting populations and heavy-tier review.

Preserve one coherent feature scope. The PM may coordinate smaller implementation PRs with explicit dependencies and disabled routing until the complete contract is available.

## Task summary

| Area | Tasks | Count |
|---|---|---:|
| Setup | T001–T005 | 5 |
| Foundation | T006–T019 | 14 |
| US1 | T020–T029 | 10 |
| US2 | T030–T039 | 10 |
| US3 | T040–T053 | 14 |
| US4 | T054–T059 | 6 |
| US5 | T060–T068 | 9 |
| US6 | T069–T074 | 6 |
| US7 | T075–T084 | 10 |
| US8 | T085–T103 | 19 |
| US9 | T104–T115 | 12 |
| Verification | T116–T126 | 11 |
| **Total** | **T001–T126** | **126** |

All 120 acceptance criteria have at least one named test or verification task.

