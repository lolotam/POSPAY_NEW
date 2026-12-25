# Tasks: Restaurant customer display (station 5.5)

**Input** `specs/021-customer-display/spec.md`, `specs/021-customer-display/plan.md`  
**Tier** Heavy  
**Migration** `drizzle/0190_restaurant_customer_display.sql` + `drizzle/meta/0190_snapshot.json` (official slot `0190`).\
**Tests** Mandatory  
**Execution status** All implementation and verification tasks remain open.

## Execution rules

- Follow the prerequisite order below.
- `[P]` identifies work on independent files after prerequisites are satisfied.
- `[US#]` identifies the owning user story.
- Write relevant failing tests before implementing each behavior.
- Use PGlite for persistence and database-enforced behavior.
- Use a local throwaway PostgreSQL instance only for genuine concurrency cases PGlite cannot reproduce.
- Every tenant-data path requires two-tenant evidence.
- Preserve existing tests and financial contracts.
- Never assign the migration number locally.
- Existing owner answers 5.5-Q1 through 5.5-Q8 are settled.
- Apply O1–O3 as delegated PM interpretations dated 2026-12-20 (decisions 08–10), separate from the eight owner answers.
- All new filenames below are proposed.

## Phase 1 — Setup and decision closure

**Purpose** Establish the actual integration boundaries and fixture inventory.

- [ ] T001 Review the eight dated answers and interpretations in `specs/021-customer-display/spec.md` against `specs/021-customer-display/analyze.md`. Record PM disposition of technical choices and any required owner answers before dependent implementation.
- [ ] T002 Inventory preparation, withdrawal, settlement, void, split, return, offline and hand-over writers in `src/lib/pos/restaurant-kitchen.ts`, `src/lib/pos/restaurant-bill.ts`, `src/app/api/restaurant-orders/`, `src/app/api/kitchen-orders/` and `src/app/api/sales/`.
- [ ] T003 Review `docs/pospay/LOCK_ORDER.md`, `.specify/memory/constitution.md`, `docs/pospay/PIPELINE.md` and the actual integrated state of stations 019 and 020. Record the applicable lock positions and merchandise classification contract in `specs/021-customer-display/plan.md`.
- [ ] T004 [P] Review installed Next.js guides under `node_modules/next/dist/docs/`, `.agents/skills/ui-sdk/SKILL.md` and the required ui-sdk documentation before implementing affected routes and UI.
- [ ] T005 [P] Create `src/lib/db/test-support/customer-display-fixture.ts` using `seedRestaurantFixture` and existing kitchen, split and offline fixtures. Include two tenants, at least two branches each, all four order types, all relevant default roles and custom overrides.
- [ ] T006 [P] Create `src/lib/db/test-support/customer-display-assertions.ts` for exact KWD snapshots, guest-response allow-list assertions, kitchen quantities, activity counts, collection coverage and commercial invariants.

**Checkpoint**

The integration inventory, contract boundaries and reusable tests are available. No implementation assumes that a planned neighboring station has already landed.

## Phase 2 — Foundational persistence, authorization and shared evaluation

**Purpose** Establish protected storage and domain primitives before enabling public access.

### Tests first

- [ ] T007 [P] Add `src/lib/db/__tests__/customer-display-migration.pglite.test.ts`. Verify disabled defaults, type constraints, revision semantics, authorization lifecycle, immutable collection coverage, composite references and compatibility with existing orders.
- [ ] T008 [P] Add `src/lib/db/__tests__/customer-display-isolation.pglite.test.ts`. Prove forced RLS, explicit tenant predicates, branch scope, cross-tenant reference rejection and restricted guest execution.
- [ ] T009 [P] Add `src/lib/validation/schemas/__tests__/customer-display-contracts.test.ts`. Cover strict schemas, invalid types, unexpected actor fields, prohibited tenant overrides and refusal shapes.
- [ ] T010 [P] Add `src/lib/restaurant/customer-display/__tests__/projection.test.ts`. Cover positive remaining quantities, legacy carriers, active statuses, withdrawals, unsent additions, terminal work, uncertainty and invalid identities.

### Implementation

- [x] T011 Confirmed at official slot `0190`: `drizzle/0190_restaurant_customer_display.sql` and `drizzle/meta/0190_snapshot.json` chained to `0189_snapshot.json`, idx `190` in `drizzle/meta/_journal.json`. Rechecked contiguous numbering, the predecessor timestamp and current schema references.
- [ ] T012 Implement `restaurantCustomerDisplayPolicies` and `restaurantCustomerDisplays` in `src/lib/db/schema.ts` and the assigned migration using `plan.md` §§6.2–6.3. Enforce `enabled`, `orderTypes`, `revision`, `authorizationGeneration`, `deviceRevision`, `credentialDigest`, `pairingDigest`, expiry and revocation constraints.
- [ ] T013 Implement `restaurantCustomerDisplayReadiness`, `restaurantCustomerCollections` and `restaurantCustomerCollectionItems` in `src/lib/db/schema.ts` and the assigned migration using `plan.md` §§6.4–6.6. Enforce `preparationRevision`, `readyCycle`, `readySince`, `coverageDigest`, `handedBy`, `handedAt`, `source`, `paymentChecked` and positive `coveredQuantity`.
- [ ] T014 Add composite reference support, restrictive grants, forced tenant RLS, applicable branch policies and indexes to the migration. Update `drizzle/meta/_journal.json` and the required snapshot using the repository convention.
- [ ] T015 Implement strict display and collection schemas in `src/lib/validation/schemas/customer-display.ts` and separate public/staff contracts in `src/lib/restaurant/customer-display/contracts.ts`.
- [ ] T016 Implement shared preparation quantity and eligibility helpers in `src/lib/restaurant/customer-display/projection.ts`, reusing tested semantics from `src/lib/pos/restaurant-kitchen.ts`.
- [ ] T017 Establish a reviewed restricted display execution boundary in `src/lib/db/tenant-context.ts` and `src/lib/restaurant/customer-display/authorization.ts`. Set the authenticated tenant and one branch without constructing a staff identity or opening company-wide scope.

**Checkpoint**

Persistence, schemas and tenant execution are independently testable. No guest endpoint is exposed until authorization and public response tests pass.

## Phase 3 — US3 Configure and authorize a safe branch display (P1)

**Goal** Authorized restaurant personnel manage branch policies and independently revocable browsers.

**Independent test** Exercise all eligible default roles, custom roles, branch restrictions, type combinations, pairing, revocation and reassignment.

### Tests first

- [ ] T018 [P] [US3] Add `src/lib/restaurant/customer-display/__tests__/policy.pglite.test.ts`. Verify disabled defaults, the takeaway selection, all 15 nonempty combinations, independent policies, invalid selections, output compatibility and revision conflicts.
- [ ] T019 [P] [US3] Add `src/lib/restaurant/customer-display/__tests__/authority.pglite.test.ts`. Exercise owner, manager, chef, waiter, cashier, custom bases, explicit grants and denials, inactive membership, stale grants and branch restrictions.
- [ ] T020 [P] [US3] Add `src/lib/restaurant/customer-display/__tests__/authorization.pglite.test.ts`. Cover activation, consumed pairing, expiry, independent revocation, disable generation, reassignment, branch deactivation and output changes.
- [ ] T021 [P] [US3] Add `src/app/api/__tests__/customer-display-management.pglite.test.ts`. Verify authentication, refusal precedence, missing records, audit rollback, scoped branch choices and safe response fields.
- [ ] T022 [P] [US3] Add `src/hooks/__tests__/customer-display-access.test.tsx`. Exercise loading, stale permission maps, unavailable data, role defaults, user changes, tenant changes and custom overrides.
- [ ] T023 [P] [US3] Add `src/components/restaurant/customer-display/__tests__/DisplaySettings.test.tsx`. Verify selected types, management visibility, pairing lifecycle, reassignment, revocation and concurrent-edit feedback.

### Implementation

- [ ] T024 [US3] Implement `src/lib/restaurant/customer-display/authority.ts` using `authWithCompany`, current membership, `requireFreshPermission`, effective role and existing branch-scope helpers.
- [ ] T025 [US3] Implement `src/lib/restaurant/customer-display/policy.ts` using `plan.md` §6.2 revision and authorization-generation rules. Support absent-policy defaults and canonical type ordering.
- [ ] T026 [US3] Implement `src/lib/restaurant/customer-display/pairing.ts` and complete `authorization.ts` with single-use redemption, independent browser authority, expiry, generation validation and revocation.
- [ ] T027 [US3] Implement `src/app/api/restaurant-customer-displays/branches/route.ts`, `src/app/api/restaurant-customer-displays/route.ts` and `src/app/api/restaurant-customer-displays/policy/route.ts`. Return only authorized management information.
- [ ] T028 [US3] Implement `src/app/api/restaurant-customer-displays/[id]/pair/route.ts`, `[id]/reassign/route.ts` and `[id]/revoke/route.ts`. Validate both branches during reassignment and preserve independent device revisions.
- [ ] T029 [US3] Implement `src/app/api/customer-display/activate/route.ts` with atomic pairing consumption, bounded HttpOnly browser authorization and neutral activation failures.
- [ ] T030 [US3] Add transactional management activity through `src/lib/utils/activity-log.ts` and the management services. Verify that configuration and authorization writes roll back if mandatory audit insertion fails.
- [ ] T031 [US3] Extend `src/app/api/role-permissions/effective/route.ts`, `src/hooks/useEffectivePermissions.ts` and `src/hooks/usePermission.ts` with the server-derived pickup capability and fail-closed state handling. Implement `src/hooks/useCustomerDisplayAccess.ts`.
- [ ] T032 [US3] Implement `src/app/c/[slug]/restaurant/customer-display/page.tsx`, `DisplaySettings.tsx`, `DisplayDevices.tsx` and `PairDisplay.tsx`. Integrate the restaurant navigation entry without widening generic branch administration.
- [ ] T033 [US3] Add Arabic and English management labels, validation messages, device states and authority feedback in `messages/ar/restaurant.json` and `messages/en/restaurant.json`.

**Checkpoint**

A default chef or waiter can administer an authorized restaurant branch. A default cashier cannot administer it. An unpaired browser has no order access.

## Phase 4 — US1 Publish accepted order numbers safely (P1)

**Goal** A guest finds the complete accepted restaurant number without staff or financial information.

**Independent test** Submit an unpaid order and compare its accepted number and safe public response with the receipt and kitchen.

### Tests first

- [ ] T034 [P] [US1] Add `src/lib/restaurant/customer-display/__tests__/projection.pglite.test.ts`. Cover drafts, first confirmed submission, pending preparation, branch and type filters, empty lists and deterministic grouping.
- [ ] T035 [P] [US1] Add `src/app/api/__tests__/customer-display-snapshot.pglite.test.ts`. Verify the restricted credential context, no staff session requirement, two tenants with identical numbers and the exact guest-response allow-list.
- [ ] T036 [P] [US1] Add `src/lib/restaurant/customer-display/__tests__/identity.test.ts`. Cover existing number formats, leading zeros, long accepted numbers, UUIDs, malformed values, duplicates and receipt identity.
- [ ] T037 [P] [US1] Add `src/components/restaurant/customer-display/__tests__/OrderNumber.test.tsx`. Verify the accepted number after successful submission, before payment and during receipt reprinting.

### Implementation

- [ ] T038 [US1] Implement set-based evidence loading in `src/lib/restaurant/customer-display/evidence.ts` using tenant and branch predicates and existing kitchen projection semantics. Avoid per-order queries.
- [ ] T039 [US1] Implement accepted public-number validation and collision exclusion in `src/lib/restaurant/customer-display/projection.ts`, aligned with `src/lib/db/document-number.ts` and `src/lib/print/documents.ts`.
- [ ] T040 [US1] Implement `src/lib/restaurant/customer-display/snapshot.ts` and `src/app/api/customer-display/snapshot/route.ts`. Return only public numbers, permitted announcement information and an opaque cursor.
- [ ] T041 [US1] Implement the standalone `src/app/customer-display/page.tsx` and initial `GuestBoard.tsx`. Review `src/middleware.ts`, `src/app/layout.tsx` and `public/sw.js` for isolation, routing and cache behavior.
- [ ] T042 [US1] Integrate the confirmed public order number into `src/components/restaurant/OrderDetailDrawer.tsx` and successful submission handling in `src/lib/pos/restaurant-queue.ts`. Preserve existing receipt numbering in `OrderReceipt.tsx`.

**Checkpoint**

An authorized browser shows confirmed eligible numbers and a confirmed empty state. Guest payload inspection establishes that private staff and financial fields are absent.

## Phase 5 — US2 Whole-order preparation and repeated Ready cycles (P1)

**Goal** One number accurately represents all remaining preparation.

**Independent test** Exercise multiple batches, partial readiness, saved additions, withdrawals, partial service, final service and a later legitimate new submission.

### Tests first

- [ ] T043 [P] [US2] Add `src/lib/restaurant/customer-display/__tests__/multi-batch.pglite.test.ts`. Cover submitted, unsent, withdrawn, served, departed, historical and duplicate legacy allocations.
- [ ] T044 [P] [US2] Add `src/lib/restaurant/customer-display/__tests__/readiness.pglite.test.ts`. Verify transition revision, deterministic Ready ordering, unchanged reevaluation, saved additions, correction-induced readiness and new cycles.
- [ ] T045 [P] [US2] Add `src/app/api/__tests__/customer-display-kitchen.pglite.test.ts`. Exercise partial `all_ready`, partial `mark_served`, failed item changes, rejected requests, rollback and existing KDS refusal contracts.
- [ ] T046 [P] [US2] Add `src/lib/restaurant/customer-display/__tests__/preparation-matrix.test.ts`. Enumerate combinations of pending, preparing, ready, served, cancelled, unsent, withdrawn, collected and uncertain work across at least 100 generated orders.

### Implementation

- [ ] T047 [US2] Complete whole-order aggregation in `src/lib/restaurant/customer-display/projection.ts`. Evaluate confirmed remaining quantities and saved unsent portions without double subtraction.
- [ ] T048 [US2] Implement `src/lib/restaurant/customer-display/readiness.ts` using `plan.md` §6.4 `preparationRevision`, `readyCycle`, `readySince` and `coverageDigest`. Establish silent baselines for existing work.
- [ ] T049 [US2] Integrate readiness reevaluation in `src/lib/pos/restaurant-kitchen.ts`, `src/app/api/kitchen-orders/[id]/route.ts` and `src/app/api/kitchen-orders/[id]/items/[itemId]/route.ts` after final command outcomes.
- [ ] T050 [US2] Integrate saved additions, quantity changes, withdrawals and new submissions through `src/app/api/restaurant-orders/[id]/items/route.ts`, `[id]/items/[itemId]/route.ts` and `[id]/send/route.ts`.
- [ ] T051 [US2] Implement deterministic Preparing and Ready sorting in `src/lib/restaurant/customer-display/snapshot.ts`. Preserve the current Ready cycle through unrelated changes and repeated reads.

**Checkpoint**

One confirmed order produces one current status. Additional unsent work immediately prevents Ready. New genuine cycles receive independent transition identities.

## Phase 6 — US4 Cashier collection and KDS hand-over (P1)

**Goal** A cashier records explicit customer collection with authenticated attribution and existing KDS hand-over remains available.

**Independent test** Collect through both sources, retry commands, change preparation concurrently and verify the original handing actor.

### Tests first

- [ ] T052 [P] [US4] Add `src/lib/restaurant/customer-display/__tests__/collection.pglite.test.ts`. Cover cashier actor, positive allocation coverage, new batches, verification, disabled publication, duplicate keys and mandatory audit rollback.
- [ ] T053 [P] [US4] Add `src/app/api/__tests__/restaurant-picked-up.pglite.test.ts`. Verify default roles, custom authority, stored types, unauthorized branches, injected fields, preparation conflicts, pending payment and replay authorization.
- [ ] T054 [P] [US4] Add `src/app/api/__tests__/customer-display-handover.pglite.test.ts`. Exercise partial and final KDS service, paid-ticket departure, preserved cashier attribution and later legitimate kitchen work.
- [ ] T055 [P] [US4] Add `src/components/restaurant/customer-display/__tests__/PickupAction.test.tsx`. Verify explicit payment acknowledgement, current balance visibility, already-completed bills, retries, disabled offline action and stale-state refresh.
- [ ] T056 [P] [US4] Add `src/lib/pos/__tests__/customer-display-concurrency.pg.test.ts` following the existing kitchen race precedent. Cover cashier versus cashier, final service, correction, return, void, pairing and administration races.

### Implementation

- [ ] T057 [US4] Implement `src/lib/restaurant/customer-display/collection.ts` with authenticated actor resolution, strict server-derived coverage, parent-order serialization and the collection constraints in `plan.md` §§6.5–6.6.
- [ ] T058 [US4] Implement `src/app/api/restaurant-orders/[id]/picked-up/route.ts` using existing idempotency services. Require current effective authority on initial execution and replay. Reject arbitrary actors and stale preparation.
- [ ] T059 [US4] Extend `src/app/api/restaurant-orders/[id]/route.ts` with the authorized minimal collection state and preparation revision. Reuse existing outstanding-balance calculations.
- [ ] T060 [US4] Integrate final KDS handing evidence into `src/app/api/kitchen-orders/[id]/route.ts` and `[id]/items/[itemId]/route.ts`. Preserve partial outcomes and avoid overwriting an earlier handing actor.
- [ ] T061 [US4] Apply immutable allocation coverage in `src/lib/restaurant/customer-display/projection.ts`. A later new batch must remain independently eligible.
- [ ] T062 [US4] Implement `src/components/restaurant/customer-display/PickupAction.tsx` and integrate it into `OrderDetailDrawer.tsx` and `src/app/c/[slug]/restaurant/orders/page.tsx`.
- [ ] T063 [US4] Integrate the confirmed collection indication into authorized kitchen reads and `src/app/c/[slug]/restaurant/kitchen/page.tsx`. Preserve existing kitchen transitions and payment prerequisites.
- [ ] T064 [US4] Add translated cashier verification, collection success, conflict and already-collected messages in both restaurant translation files. Verify transactional staff activity with `logActivityTx`.

**Checkpoint**

Every confirmed final hand-over preserves the authenticated actor. Duplicate and concurrent commands cannot collect the same preparation twice. No display condition changes payment or kitchen privileges.

## Phase 7 — US5 Financial lifecycle, returns and split compatibility (P1)

**Goal** Preserve guest accuracy across existing sale and correction workflows with zero display-originated financial impact.

**Independent test** Compare actual confirmed sale, return, invoice, drawer, inventory and GL evidence before and after display operations.

### Tests first

- [ ] T065 [P] [US5] Add `src/lib/restaurant/customer-display/__tests__/finance.pglite.test.ts`. Exercise unpaid preparation, partial settlement, exact change, automatic submission, failed checkout, zero total and commercial invariants.
- [ ] T066 [P] [US5] Add `src/lib/restaurant/customer-display/__tests__/voids.pglite.test.ts`. Cover cancellation, last-line protection, cleared `saleId`, reopened bills, replacement invoices and no resurrection after printing.
- [ ] T067 [P] [US5] Add `src/lib/restaurant/customer-display/__tests__/returns.pglite.test.ts`. Exercise original merchandise links, cumulative returns, ambiguous remaining quantities, effective return voids and supported cross-branch evidence.
- [ ] T068 [P] [US5] Add `src/lib/restaurant/customer-display/__tests__/split.pglite.test.ts`. Verify one number per order, existing split restrictions, exact fractional return evidence, delivery replacement parts and dine-in settlement departure.
- [ ] T069 [P] [US5] Add `src/lib/restaurant/customer-display/__tests__/financial-invariants.pglite.test.ts`. Compare stock, shifts, drawers, GL, receivables, payments, refunds, tax, tips, delivery fees and applicable service-charge handling across repeated display operations.

### Implementation

- [ ] T070 [US5] Implement live invoice, historical void and valid replacement evidence in `src/lib/restaurant/customer-display/evidence.ts`. Follow `src/app/api/sales/[id]/route.ts` and `src/lib/pos/restaurant-bill-void-split.ts`.
- [ ] T071 [US5] Implement exact merchandise return attribution in `src/lib/restaurant/customer-display/evidence.ts` and `projection.ts`. Use original sale lines, restaurant line identity, split fractions and currently effective returns.
- [ ] T072 [US5] Implement conservative withholding for ambiguous preparation and supported cross-branch return evidence. Review `src/app/api/sales/route.ts` and existing internal scope-elevation contracts before any broader internal read.
- [ ] T073 [US5] Integrate actual `settleKitchen` outcomes from `src/app/api/restaurant-orders/[id]/route.ts` and `src/app/api/sales/route.ts`. Preserve automatic submissions and dine-in departure behavior.
- [ ] T074 [US5] Apply the chosen lock-safe return and replacement transition strategy in `src/lib/restaurant/customer-display/readiness.ts` and relevant existing writers. Document any additional global lock interaction in `docs/pospay/LOCK_ORDER.md`.
- [ ] T075 [US5] Verify merchandise classification against the integrated `src/lib/db/schema.ts` and station 019 contract. Keep service lines, delivery charges and financial allocations outside kitchen preparation.

**Checkpoint**

A voided order stays hidden until its valid replacement. Partial returns affect only confirmed remaining preparation. No guest operation creates financial or inventory changes.

## Phase 8 — US6 Offline acceptance, freshness and recovery (P1)

**Goal** Publish only confirmed kitchen work and fail safely during connection loss.

**Independent test** Disconnect register and display independently. Replay accepted offline work, change dispositions, revoke a browser and recover after 30 seconds.

### Tests first

- [ ] T076 [P] [US6] Add `src/lib/restaurant/customer-display/__tests__/offline.pglite.test.ts`. Cover `not_handed`, `handed`, `uncertain`, `unspecified`, `resolved`, mixed history, unresolved preparation review and repeated verified replay.
- [ ] T077 [P] [US6] Add `src/hooks/__tests__/customer-display-snapshot.test.tsx`. Use fake timers for warnings, 29.999 seconds, 30 seconds, suspension, startup, recovery, authorization denial and delayed responses.
- [ ] T078 [P] [US6] Add `src/lib/pos/__tests__/customer-display-offline-compatibility.pglite.test.ts`. Verify unchanged queue identity, pending-command exclusion, final public-number recovery and no additional local collection operation.
- [ ] T079 [P] [US6] Add `src/app/api/__tests__/customer-display-recovery.pglite.test.ts`. Verify current-state replacement, missed updates, replay safety, revocation while disconnected and server restart.

### Implementation

- [ ] T080 [US6] Integrate accepted handoff evidence and relevant outstanding reviews in `src/lib/restaurant/customer-display/evidence.ts` using `kitchenOrders`, `posOfflineActions` and `posOfflineReviews`.
- [ ] T081 [US6] Integrate preparation reevaluation after verified acceptance and handoff revisions through `src/lib/pos/offline/replay.ts` and the existing `resolve_delivery` path. Preserve `queue.ts`, `store.ts` and existing command identities.
- [ ] T082 [US6] Implement `src/hooks/useCustomerDisplaySnapshot.ts` with bounded foreground refresh, request sequencing, authorization generation checks, deadline enforcement and silent recovery.
- [ ] T083 [US6] Implement `src/components/restaurant/customer-display/ConnectionState.tsx` and translated loading, empty, reconnecting, unavailable and revoked messages.
- [ ] T084 [US6] Present authoritative accepted numbers in the existing register recovery experience and keep `PickupAction.tsx` online-only. Verify that `public/sw.js` never caches guest snapshots.

**Checkpoint**

A disconnected browser clears by the exact freshness deadline. An uncertain operation cannot generate a false Ready announcement. Existing offline trade continues independently.

## Phase 9 — US7 Continuous Ready indication, sound and busy-service presentation (P2)

**Goal** Provide an unattended, readable bilingual board with reliable announcement behavior.

**Independent test** Exercise 60 orders, simultaneous Ready changes, repeated Ready cycles, audio restrictions, overflow, fullscreen and both language directions.

### Tests first

- [ ] T085 [P] [US7] Add `src/components/restaurant/customer-display/__tests__/GuestBoard.test.tsx`. Verify headings, full identifiers, continuous Ready indication, removal, supported widths and distinct operational states.
- [ ] T086 [P] [US7] Add `src/hooks/__tests__/customer-display-audio.test.tsx`. Verify enablement, one sound per genuine cycle, simultaneous changes, blocked audio, refresh, recovery, policy changes and stale sound removal.
- [ ] T087 [P] [US7] Add `src/lib/restaurant/customer-display/__tests__/rotation.test.ts`. Exercise stable sorting, equal timestamps, changing capacity, 60-order rotation, uneven lists and starvation prevention.
- [ ] T088 [P] [US7] Add `src/app/api/__tests__/customer-display-announcements.pglite.test.ts`. Verify opaque cursor scope, duplicate observations, genuine second Ready cycles, silent initial work, reassignment and independent devices.

### Implementation

- [ ] T089 [US7] Complete `src/components/restaurant/customer-display/GuestBoard.tsx` and `GuestOrderNumber.tsx` with bilingual status regions, complete isolated Latin identifiers and continuous restrained Ready blinking.
- [ ] T090 [US7] Implement `src/hooks/useCustomerDisplayAudio.ts` and `src/components/restaurant/customer-display/AudioSetup.tsx`. Support operator enablement, sound testing, one short chime per transition and playback failure reporting.
- [ ] T091 [US7] Implement transition-aware announcement selection in `src/lib/restaurant/customer-display/snapshot.ts`. Bind opaque cursors to the current display and policy continuity without exposing internal record identities.
- [ ] T092 [US7] Implement unattended rotation and fullscreen operation in `GuestBoard.tsx`. Ensure all 60 orders are presented within each 30-second cycle at 1920 × 1080.
- [ ] T093 [US7] Complete Arabic and English guest translations in `messages/ar/restaurant.json` and `messages/en/restaurant.json`. Validate the standalone page's translation loading and directional isolation.

**Checkpoint**

Existing Ready work blinks on reload without sounding. New Ready work receives one sound, continues blinking and remains legible throughout rotation.

## Phase 10 — Cross-cutting verification and delivery

**Purpose** Establish release evidence and preserve existing product behavior.

- [ ] T094 [P] Add `src/lib/restaurant/customer-display/__tests__/workload.pglite.test.ts` for the documented workload, bounded query counts, independent displays, duplicate-free grouping and repeated observations.
- [ ] T095 [P] Add `src/app/api/__tests__/customer-display-regression.pglite.test.ts` covering disabled, disconnected and revoked display operation alongside existing kitchen, sale, print, correction and offline workflows.
- [ ] T096 [P] Prepare the future manual verification record in `docs/pospay/qa/021-customer-display.md`. Cover every changed screen at 390, 820, 1024 and 1440 px in RTL/LTR, the 1920 × 1080 board, fullscreen, audio and the three-metre usability check.
- [ ] T097 Verify the complete tenant isolation, permission, refusal and payload matrices using the tests in T007–T010, T018–T023, T035, T053 and T088. Retain actual results in the implementation review record.
- [ ] T098 Execute the isolated concurrency evidence from T056 in the authorized local throwaway environment. Reconcile all new lock interactions against `docs/pospay/LOCK_ORDER.md`.
- [ ] T099 Measure propagation percentiles, reconnect timing, rotation coverage and continuous playback behavior under the documented workload. Record the actual results and any resource limits in `docs/pospay/qa/021-customer-display.md`.
- [ ] T100 Verify all 120 acceptance criteria and 86 functional requirements against their named test tasks. Record gaps or failed cases in `specs/021-customer-display/analyze.md` before requesting implementation review.
- [ ] T101 Have the lead run the four constitutional gates against the final implementation head and retain complete results. Follow `docs/pospay/PIPELINE.md` for heavy independent review, findings disposition and required debate.
- [ ] T102 Confirm PM-assigned migration identity, journal order, compatibility with merged neighboring stations and final release scope. The lead prepares the station commit and PR following the existing delivery process.

## Acceptance criteria → test task mapping

Every row identifies a test or manual verification task. Implementation-only tasks do not satisfy acceptance coverage.

| AC | Test task(s) |
|---|---|
| AC-001 | T034 |
| AC-002 | T034, T035 |
| AC-003 | T034, T044 |
| AC-004 | T044, T085, T086, T088 |
| AC-005 | T036, T037, T086 |
| AC-006 | T018, T034 |
| AC-007 | T035, T009 |
| AC-008 | T034, T085 |
| AC-009 | T043, T046 |
| AC-010 | T044, T086 |
| AC-011 | T043, T044 |
| AC-012 | T044, T086, T088 |
| AC-013 | T043, T044 |
| AC-014 | T043, T045 |
| AC-015 | T043 |
| AC-016 | T045 |
| AC-017 | T043 |
| AC-018 | T054, T052 |
| AC-019 | T044, T085, T086 |
| AC-020 | T043, T052 |
| AC-021 | T007, T018 |
| AC-022 | T020, T021, T035 |
| AC-023 | T019, T021, T022 |
| AC-024 | T008, T019 |
| AC-025 | T008, T035 |
| AC-026 | T008, T020 |
| AC-027 | T020, T077 |
| AC-028 | T020, T079 |
| AC-029 | T035, T053 |
| AC-030 | T018, T021 |
| AC-031 | T018, T095 |
| AC-032 | T020, T056, T077 |
| AC-033 | T019, T053, T055 |
| AC-034 | T019, T053 |
| AC-035 | T045, T054 |
| AC-036 | T019, T095 |
| AC-037 | T019, T022 |
| AC-038 | T045 |
| AC-039 | T095 |
| AC-040 | T065 |
| AC-041 | T065, T069 |
| AC-042 | T065 |
| AC-043 | T065 |
| AC-044 | T065, T055 |
| AC-045 | T066 |
| AC-046 | T066 |
| AC-047 | T066 |
| AC-048 | T067 |
| AC-049 | T067 |
| AC-050 | T066, T067 |
| AC-051 | T069 |
| AC-052 | T065, T069 |
| AC-053 | T076, T078 |
| AC-054 | T076 |
| AC-055 | T076, T078 |
| AC-056 | T076 |
| AC-057 | T077 |
| AC-058 | T077, T079 |
| AC-059 | T076, T079, T088 |
| AC-060 | T020, T079 |
| AC-061 | T078, T037 |
| AC-062 | T085, T096 |
| AC-063 | T036, T085, T096 |
| AC-064 | T087, T096, T099 |
| AC-065 | T086, T087, T088 |
| AC-066 | T085, T086, T088 |
| AC-067 | T085, T096 |
| AC-068 | T037 |
| AC-069 | T036, T035 |
| AC-070 | T036, T085 |
| AC-071 | T043, T044, T086 |
| AC-072 | T043, T046 |
| AC-073 | T043 |
| AC-074 | T045, T044 |
| AC-075 | T018, T034 |
| AC-076 | T018, T088 |
| AC-077 | T009, T018, T021 |
| AC-078 | T018, T021 |
| AC-079 | T018, T056 |
| AC-080 | T019, T021 |
| AC-081 | T019, T022 |
| AC-082 | T020, T056 |
| AC-083 | T021 |
| AC-084 | T008, T021 |
| AC-085 | T018, T020, T079 |
| AC-086 | T052, T053, T055 |
| AC-087 | T052, T053 |
| AC-088 | T052, T053, T055 |
| AC-089 | T052, T053 |
| AC-090 | T054, T056 |
| AC-091 | T052, T053, T056 |
| AC-092 | T019, T053 |
| AC-093 | T009, T053 |
| AC-094 | T045, T054 |
| AC-095 | T045, T054 |
| AC-096 | T052, T095 |
| AC-097 | T053 |
| AC-098 | T067 |
| AC-099 | T068 |
| AC-100 | T068 |
| AC-101 | T065, T068 |
| AC-102 | T069 |
| AC-103 | T067 |
| AC-104 | T045, T066 |
| AC-105 | T076 |
| AC-106 | T077, T079 |
| AC-107 | T077 |
| AC-108 | T055, T078 |
| AC-109 | T076 |
| AC-110 | T077 |
| AC-111 | T079, T088 |
| AC-112 | T085, T086, T096 |
| AC-113 | T087, T088 |
| AC-114 | T086, T096 |
| AC-115 | T086, T096 |
| AC-116 | T044, T087 |
| AC-117 | T077, T085 |
| AC-118 | T020, T088 |
| AC-119 | T096, T099 |
| AC-120 | T085, T096 |

## Success criteria → verification tasks

| Criterion | Test and evidence tasks |
|---|---|
| SC-001 | T094, T099 |
| SC-002 | T077, T079, T099 |
| SC-003 | T043, T046, T094 |
| SC-004 | T043–T046, T067, T076 |
| SC-005 | T008, T035, T097 |
| SC-006 | T020, T077, T079 |
| SC-007 | T077, T079, T099 |
| SC-008 | T087, T096, T099 |
| SC-009 | T096, T099 |
| SC-010 | T085, T096 |
| SC-011 | T069, T094, T095 |
| SC-012 | T019–T022, T053, T097 |
| SC-013 | T036, T037 |
| SC-014 | T078, T095 |
| SC-015 | T086, T088, T099 |
| SC-016 | T085, T086, T096 |
| SC-017 | T052–T056, T098 |
| SC-018 | T018 |

## Dependencies and execution order

| Phase | Dependencies | Completion condition |
|---|---|---|
| 1. Setup | Existing station documents | Boundaries, fixture design and interpretations identified |
| 2. Foundation | Phase 1, PM numbering before migration implementation | Tenant-protected schema and shared primitives |
| 3. US3 | Phase 2 | Safe browser activation and authorization |
| 4. US1 | Phases 2–3 | Confirmed, minimal public projection |
| 5. US2 | Phases 2–4 | Accurate whole-order preparation and Ready-cycle evidence |
| 6. US4 | Phases 2–5, delegated PM interpretations O1–O3 | Audited and serialized hand-over |
| 7. US5 | Phases 2, 5 and 6 | Commercial correction and financial invariants |
| 8. US6 | Phases 2–5 | Confirmed offline publication and freshness |
| 9. US7 | Phases 3–5 and 8 | Complete operational presentation and audio |
| 10. Verification | All prior phases | Acceptance evidence, gates and independent review |

Financial and offline test authoring can proceed independently after the shared fixtures and pure evaluation contracts exist.

Do not treat test scheduling as a merge dependency.

## Parallel opportunities

- T004–T006 use separate artifacts.
- T007–T010 cover independent test suites.
- T018–T023 cover policy, authorization, UI and API evidence in separate files.
- T034–T037 cover guest projection and identity.
- T043–T046 cover preparation behavior.
- T052–T056 cover collection responsibilities.
- T065–T069 cover commercial compatibility.
- T076–T079 cover recovery.
- T085–T088 cover presentation and announcement behavior.
- T094–T096 cover distinct final verification responsibilities.

Shared changes to `schema.ts`, the assigned migration, kitchen writers, permission hooks and translation files must be coordinated sequentially.

## Implementation strategy

### Internal first increment

Complete phases 1–5 to establish an independently testable authorized board with accepted order identity and accurate preparation.

This increment is not release-complete. It lacks the full cashier collection, commercial exclusion, offline recovery and presentation guarantees.

### Release increment

Complete phases 6–10 before exposing generated production display authorizations.

Do not release a partially implemented display that can publish voided, collected, uncertain or stale work.

## Task summary

| Area | Tasks | Count |
|---|---|---:|
| Setup | T001–T006 | 6 |
| Foundation | T007–T017 | 11 |
| US3 | T018–T033 | 16 |
| US1 | T034–T042 | 9 |
| US2 | T043–T051 | 9 |
| US4 | T052–T064 | 13 |
| US5 | T065–T075 | 11 |
| US6 | T076–T084 | 9 |
| US7 | T085–T093 | 9 |
| Cross-cutting verification | T094–T102 | 9 |
| **Total** | **T001–T102** | **102** |

All 120 acceptance criteria have an explicit test or verification task. All 18 success criteria have associated evidence tasks.

