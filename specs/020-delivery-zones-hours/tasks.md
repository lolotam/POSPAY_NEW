# Tasks — Restaurant delivery zones, fees and branch opening hours

**Station** 5.10  
**Specification** `specs/020-delivery-zones-hours/spec.md`  
**Plan** `specs/020-delivery-zones-hours/plan.md`  
**Tier** Heavy  
**Migration** `0187` (`drizzle/0187_restaurant_delivery_zones_hours.sql`, official PM merge-order slot after `0186_salon_payroll`; originally provisional `0185` on 2026-12-19).

## Execution rules

- Tasks follow prerequisite and business dependency order.
- `[P]` identifies independent files suitable for parallel work after prerequisites.
- `[US#]` identifies the corresponding user story.
- Write relevant tests before implementing each behaviour.
- Use real PGlite persistence for database behaviour.
- Use isolated local PostgreSQL only for real independent transaction races PGlite cannot reproduce.
- Preserve existing regression tests.
- Every new or changed tenant-data path requires two-tenant evidence.
- Q1–Q6 and A01–A03 are settled owner decisions.
- The PM-approved global lock slot is 2b.
- No implementation or verification task is marked complete by this planning document.
- T096–T098 extend the original inventory. Their phase placement determines execution order.

## Phase 1 — Setup and implementation boundaries

- [x] T001 Verify the implementation contract against the dated Q1–Q6 and A01–A03 decisions in `specs/020-delivery-zones-hours/spec.md`. Preserve the independent minimum waiver, universal draft capture and atomic automatic submission throughout the implementation brief.
- [x] T002 Inventory every first-commitment, service-change, prepared-register, historical order, deletion and kitchen writer in `src/app/api/restaurant-orders/`, `src/app/api/sales/route.ts` and `src/lib/pos/offline/`. Establish deployment compatibility, historical classification, confirmation retention and mutation classification against `plan.md` §§5–6 and 10.
- [x] T003 [P] Read applicable installed Next.js guides, the repository `ui-sdk` skill and installed SDK documentation before route or UI implementation.
- [x] T004 Verify PM-assigned migration `0185` against the contiguous predecessor and journal timestamp in `drizzle/meta/_journal.json`. Preserve applied migrations.
- [x] T096 Update `docs/pospay/LOCK_ORDER.md` with slot **2b** in the ordered list and a **Why** bullet. Document policy `FOR SHARE` versus `FOR UPDATE`, parent `branches` fallback when absent, placement after slot 2 and before slots 3 and 4, and applicable verified paths. Synchronize the comment beside `loadSimpleKinds` in `src/lib/validation/tenant-references.ts`.

**Checkpoint** Implementation boundaries, existing writer dependencies, migration ownership and lock ordering are documented.

## Phase 2 — Foundational persistence, money and authorization

- [x] T005 [P] Add migration, historical-row preservation, omitted-state rollout protection and durable confirmation-schema coverage in `src/lib/db/__tests__/restaurant-delivery-policy-migration.pglite.test.ts`.
- [x] T006 [P] Add two-tenant, two-branch RLS, insert, update, foreign-key, scoped replay and concealment cases in `src/lib/db/__tests__/restaurant-delivery-policy-rls.pglite.test.ts`.
- [x] T007 [P] Add role defaults, revocation, custom-base-role, unauthorized-role, delivery handling and effective API cases in `src/app/api/__tests__/restaurant-delivery-access.pglite.test.ts`.
- [x] T008 [P] Add fail-closed hook cases for null and stale maps, HTTP 503, failed refresh, identity changes and unavailable roles in `src/hooks/__tests__/delivery-permissions.test.tsx`.
- [x] T009 Define policy, policy mode, quotation, accepted-term, exception, immutable draft identity and confirmed-sent outcome types in `src/lib/pos/delivery/types.ts`.
- [x] T010 Implement strict amount, destination, calendar, exception, minimum-waiver, quotation and confirmation validation in `src/lib/validation/schemas/restaurant-delivery.ts`.
- [x] T011 Implement configuration tables, composite references, RLS, rollout classification, accepted evidence and immutable original reconnect evidence in `src/lib/db/schema.ts` and `drizzle/0185_restaurant_delivery_zones_hours.sql`. Update `drizzle/meta/_journal.json`. Preserve `offline_client_order` uniqueness.
- [x] T012 Register branch scope and lifecycle dependencies in `src/lib/branches/scope-coverage.ts`, `src/lib/validation/tenant-references.ts` and `src/lib/billing/delete-tenant.ts`. Extend relevant fixtures.
- [x] T013 Introduce `overrideDeliveryRules` in `src/lib/auth/roles.ts` and its restaurant module mapping in `src/lib/auth/require-fresh-permission.ts`. Preserve override, reset and escalation protections.
- [x] T014 Implement delivery-specific effective authorization in `src/lib/pos/delivery/access.ts`. Extend `src/app/api/role-permissions/effective/route.ts` with server-computed capabilities.
- [x] T015 Implement fail-closed delivery hooks in `src/hooks/useEffectivePermissions.ts` and `src/hooks/usePermission.ts`. Update `src/app/c/[slug]/settings/role-permissions/page.tsx` and `messages/{ar,en}/settings.json`.
- [x] T016 Register delivery refusal codes and translated messages in `src/lib/errors/catalogue.ts`, `src/lib/errors/message-keys.ts`, `src/lib/pos/refusal.ts` and `messages/{ar,en}/errors.json`.
- [x] T017 Build reusable fixtures in `src/lib/db/test-support/restaurant-delivery-fixture.ts` covering two tenants, two branches each, five restaurant roles, active/inactive/absent policies, deterministic monetary evidence and prepared-register identities.

**Checkpoint** Schema, isolation, confirmation identity, authorization and fixtures support independent story development.

## Phase 3 — US1, branch configuration and activation

**Priority** P1

**Goal** Publish branch-specific configuration atomically.

**Independent test** Activate one branch and verify the other retains its independent online manual or published terms.

- [x] T018 [P] [US1] Add validity, normalized duplicate, weekly calendar, dated replacement and activation cases in `src/lib/pos/__tests__/delivery-policy.test.ts`.
- [x] T019 [P] [US1] Add actual route coverage for scope, activation, deactivation, first policy creation, stale revisions, invalid publication rollback and audit persistence in `src/app/api/__tests__/restaurant-delivery-policy.pglite.test.ts`.
- [x] T020 [US1] Implement authoritative policy storage, atomic publication, revision checks, area identity and slot 2b helpers in `src/lib/pos/delivery/policy.ts` and `src/lib/pos/delivery/coverage.ts`. Use `FOR UPDATE` for policy edits and the parent branch fallback for first creation. Re-read after acquiring the fallback lock.
- [x] T021 [US1] Implement transactional policy audit construction in `src/lib/pos/delivery/audit.ts` using `src/lib/utils/activity-log.ts`.
- [x] T022 [US1] Implement administrative GET and PUT in `src/app/api/branches/[id]/delivery-policy/route.ts`. Register handlers in `src/lib/branches/scope-coverage.ts`. Ensure configuration uses only the approved delivery slot in the global business lock chain.
- [x] T023 [US1] Implement `src/app/c/[slug]/restaurant/delivery-settings/page.tsx`, `DeliveryAreaEditor.tsx`, `DeliveryHoursEditor.tsx` and `DeliveryPolicyActivation.tsx` under `src/components/restaurant/`. Add scoped navigation in `src/lib/navigation/module-sidebar.ts`.
- [x] T024 [US1] Add configuration component coverage for incomplete settings, precision, duplicate coverage, rejected updates, activation and access in `src/components/restaurant/__tests__/DeliverySettings.test.tsx`.

**Checkpoint** Configuration is independently manageable. End-user activation remains gated on complete enforcement.

## Phase 4 — US4, exact commercial calculations

**Priority** P1

**Goal** Calculate merchandise eligibility, thresholds and charges exactly in every supported currency.

**Independent test** Exercise documented minimum and free-delivery boundary fixtures without requiring a restaurant UI.

- [x] T025 [P] [US4] Add at least 60 exact monetary cases across KWD, BHD, OMR, SAR, AED and QAR in `src/lib/pos/__tests__/delivery-calc.test.ts`. Include zero, unknown, excessive precision and threshold boundaries.
- [x] T026 [P] [US4] Add persisted priced-line, modifier, tax, tip, discount and loyalty scenarios in `src/lib/pos/__tests__/delivery-bill.pglite.test.ts`.
- [x] T027 [US4] Implement exact charge, shortfall, minimum, free threshold, manual pricing and final-total calculation in `src/lib/pos/delivery/calc.ts` using `src/lib/money/`.
- [x] T028 [US4] Integrate calculations with `priceBill` and `acceptedLine` in `src/lib/pos/restaurant-bill.ts`. Preserve header, modifier and tax semantics.
- [x] T029 [US4] Add inconsistent fee and total rejection, KWD 7.050 cash settlement and change evidence in `src/app/api/__tests__/restaurant-delivery-pricing.pglite.test.ts`.

**Checkpoint** Server pricing decisions remain deterministic and exact, with unknown charges distinct from confirmed zero.

## Phase 5 — US5, calendars and 30-minute preparation cutoff

**Priority** P1

**Goal** Establish authoritative service eligibility under governed branch calendars.

**Independent test** Evaluate ordinary, overnight, continuous, closed and special-date intervals at documented boundaries.

- [x] T030 [P] [US5] Add at least 80 calendar cases in `src/lib/pos/__tests__/delivery-hours.test.ts`, including adjacency, short periods, midnight, UTC conversion, dated truncation, continuous service, all-closed calendars and bounded next-opening lookup.
- [x] T031 [P] [US5] Add zone fallback, unavailable zone, incorrect register clock, inactive-branch exemption and unsupported scheduling route tests in `src/app/api/__tests__/restaurant-delivery-hours.pglite.test.ts`.
- [x] T032 [US5] Implement weekly and dated interval expansion, carryover, merging, bounded next-opening calculation and fixed 30-minute cutoff in `src/lib/pos/delivery/hours.ts`.
- [x] T033 [US5] Integrate authoritative zone resolution through `src/lib/branches/read-timezone.ts` and decision-time handling in `src/lib/pos/delivery/decision.ts`.
- [x] T034 [US5] Reject scheduled-service inputs in `src/lib/validation/schemas/restaurant-delivery.ts`, `src/lib/validation/schemas/restaurant.ts`, `src/lib/validation/schemas/sales.ts` and applicable offline intake. Preserve dispatch ETA.

**Checkpoint** Governed availability uses server time. Inactive branches retain ordinary manual operation without delivery-calendar restrictions.

## Phase 6 — US2, quotation and acceptance

**Priority** P1

**Goal** Provide consistent authoritative decisions across ordering surfaces.

**Independent test** Obtain equivalent quotations and confirm the same eligible basket through POS and Restaurant Orders.

- [x] T035 [P] [US2] Add at least 60 coverage cases and 30 paired quotation scenarios in `src/lib/pos/__tests__/delivery-decision.test.ts` and `src/app/api/__tests__/restaurant-delivery-quote.pglite.test.ts`.
- [x] T036 [P] [US2] Add customer reuse, order-specific destination, branch resolution, manual policy mode and cross-register resume cases in `src/app/api/__tests__/restaurant-delivery-acceptance.pglite.test.ts`.
- [x] T037 [US2] Implement the ordered common and governed evaluator in `src/lib/pos/delivery/decision.ts`, including scoped area selection, policy modes and commercial fingerprints.
- [x] T038 [US2] Implement `src/app/api/restaurant-orders/delivery-areas/route.ts` and `src/app/api/restaurant-orders/delivery-quote/route.ts`.
- [x] T039 [US2] Implement transactional acceptance, slot 2b `FOR SHARE`, missing-policy parent fallback, terms persistence and version protection in `src/lib/pos/delivery/acceptance.ts` and `src/app/api/restaurant-orders/[id]/confirm-delivery/route.ts`. Acquire applicable policy locks before order locks.
- [x] T040 [US2] Implement explicit draft/manual classification, rollout protections and accepted projections in `src/app/api/restaurant-orders/route.ts`, `src/app/api/restaurant-orders/[id]/route.ts` and `src/app/api/restaurant-orders/[id]/resume/route.ts`.
- [x] T041 [US2] Extend online command serialization, endpoint recognition and replay recovery in `src/lib/pos/restaurant-queue.ts`, `src/lib/pos/checkout-intent.ts` and `src/lib/pos/restaurant-open-orders.ts`.
- [x] T042 [US2] Integrate `src/components/pos/DeliveryOrderFields.tsx`, new `src/components/pos/DeliveryQuote.tsx`, `src/components/pos/CartPanel.tsx`, `src/app/c/[slug]/pos/page.tsx` and `src/app/c/[slug]/restaurant/orders/page.tsx`.
- [x] T043 [US2] Add component coverage for manual versus governed fields, estimated versus confirmed amounts, customer confirmation, area switching and stale responses in `src/components/pos/__tests__/DeliveryQuote.test.tsx`.

**Checkpoint** Ordinary eligible deliveries obtain consistent quotations and retain one accepted charge.

## Phase 7 — US3, uniform refusal and recovery

**Priority** P1

**Goal** Prevent alternate commitment paths from bypassing applicable delivery decisions.

**Independent test** Attempt the same ineligible commitment through every route and inspect persisted effects.

- [x] T044 [P] [US3] Add at least 30 refusal scenarios covering missing, uncovered, ambiguous, disabled, stale and below-minimum destinations, manual-mode validation and protected states in `src/app/api/__tests__/restaurant-delivery-refusals.pglite.test.ts`.
- [x] T045 [P] [US3] Add precedence, translated recovery, changed totals, no-opening and unavailable-state cases in `src/components/pos/__tests__/DeliveryRefusal.test.tsx`.
- [x] T046 [US3] Guard header changes, service conversion and item mutations in `src/app/api/restaurant-orders/[id]/route.ts`, `items/route.ts` and `items/[itemId]/route.ts`. Use the prescribed pre-read, slot 2b and order recheck sequence where a fresh decision is required.
- [x] T047 [US3] Guard explicit online kitchen submissions and implicit settlement submission in `src/app/api/restaurant-orders/[id]/send/route.ts` and `src/lib/pos/restaurant-kitchen.ts`.
- [x] T048 [US3] Guard first confirmed split, closing and checkout in `src/app/api/restaurant-orders/[id]/split/route.ts`, `src/lib/pos/restaurant-bill.ts` and `src/app/api/sales/route.ts`.
- [x] T049 [US3] Trace and protect collection and terminal initiation in `src/app/api/pos/payment-attempts/route.ts`, `src/lib/pos/payment-attempts.ts`, `src/lib/pos/split-terminal.ts` and `src/components/pos/POSPaymentModal.tsx`.
- [x] T050 [US3] Implement retained-basket recovery and translated refusal presentation in `src/components/pos/DeliveryQuote.tsx`, `src/components/restaurant/OrderDetailDrawer.tsx` and `src/components/restaurant/OrderSettleDialog.tsx`.

**Checkpoint** Refused commitments retain recoverable work and produce no unauthorized kitchen, financial, stock or dispatch effect.

## Phase 8 — US9, single-order exceptions

**Priority** P1

**Goal** Permit explicitly authorized and audited commercial deviations.

**Independent test** Grant each exception individually and in combination, then verify another equivalent order receives ordinary rules.

- [ ] T051 [P] [US9] Add at least 20 cases in `src/lib/pos/__tests__/delivery-exceptions.test.ts` for every supported type, independent `MINIMUM_NOT_MET`, fee-only refusal below minimum, combined grants, missing reasons and precision.
- [ ] T052 [P] [US9] Add actual actor, permission, minimum-waiver evidence, rollback, revoked authority, stale decision, protected state and idempotent replay cases in `src/app/api/__tests__/restaurant-delivery-exceptions.pglite.test.ts`.
- [ ] T053 [US9] Implement independent exception applicability in `src/lib/pos/delivery/decision.ts` and fresh actor authorization in `src/lib/pos/delivery/access.ts`. Preserve original shortfall and ordinary fee when only the minimum is waived.
- [ ] T054 [US9] Persist exception decisions and complete transactional audit metadata through `src/lib/pos/delivery/acceptance.ts` and `src/lib/pos/delivery/audit.ts`. Include eligible amount, configured minimum and exact shortfall for minimum waivers.
- [ ] T055 [US9] Integrate explicit exception confirmation into `src/app/api/restaurant-orders/[id]/confirm-delivery/route.ts` and expose reusable transaction logic for authorized reconnect recovery. Preserve all non-waivable protections.
- [ ] T056 [US9] Implement `src/components/pos/DeliveryExceptionDialog.tsx` with explicit applicable rule selection, minimum evidence, previous and final charges, final total, mandatory reason and translated states. Integrate POS and Restaurant Orders.
- [ ] T057 [US9] Add component tests for independent waiver selection, combined grants, authorized visibility, revoked access, price evidence, reason validation and offline prohibition in `src/components/pos/__tests__/DeliveryExceptionDialog.test.tsx`.

**Checkpoint** Each successful exception is attributable to one decision. A minimum waiver never silently changes pricing or waives another rule.

## Phase 9 — US6, accepted orders and financial integrity

**Priority** P1

**Goal** Preserve accepted deliveries without repricing, duplicate kitchen work or accounting discrepancies.

**Independent test** Accept before cutoff, change policy and settle after closing. Inspect split, kitchen, receipt, reporting, return and void evidence.

- [ ] T058 [P] [US6] Add at least 20 post-cutoff completions and 20 historical-order cases in `src/app/api/__tests__/restaurant-delivery-history.pglite.test.ts`. Include protected rollout classification.
- [ ] T059 [P] [US6] Add at least 30 split, settlement, cash, mixed tender, resplit, void and refund scenarios across `src/app/api/__tests__/restaurant-delivery-money.pglite.test.ts` and `restaurant-bill-split-delivery.pglite.test.ts`.
- [ ] T060 [P] [US6] Add duplicate kitchen submission, implicit settlement submission, failed acceptance rollback, protected payment, terminal initiation and correction cases in `src/app/api/__tests__/restaurant-delivery-integrity.pglite.test.ts`.
- [ ] T061 [US6] Implement preservation and replacement-decision rules in `src/lib/pos/delivery/acceptance.ts`, `src/lib/pos/restaurant-bill.ts` and restaurant item handlers.
- [ ] T062 [US6] Supply accepted charges to `src/lib/pos/restaurant-bill-split.ts`, `restaurant-bill-split-apply.ts`, `restaurant-bill-split-void.ts` where applicable, `restaurant-bill-void-split.ts` and `src/app/api/restaurant-orders/[id]/split/route.ts`. Preserve issued allocations and digests.
- [ ] T063 [US6] Guard existing manual split-fee editing in `src/app/api/restaurant-orders/[id]/route.ts` against unauthorized governed changes. Preserve legitimate manual and historical workflows.
- [ ] T064 [US6] Verify and integrate actual charged-fee persistence, returns and accounting in `src/app/api/sales/route.ts`, `src/app/api/sales/[id]/route.ts`, `src/lib/sales/included-delivery-fee.ts` and `src/lib/accounting/auto-post.ts`.
- [ ] T065 [US6] Integrate saved evidence into `src/lib/print/saved-receipt.ts`, `src/components/print/templates/ReceiptTemplate.tsx`, `src/components/restaurant/OrderReceipt.tsx` and `src/components/pos/BillSplitPanel.tsx`.
- [ ] T066 [US6] Verify actual-fee reporting and branch isolation in `src/app/api/pos-daily-summary/route.ts`, `src/app/api/reports/daily-sales/route.ts`, `src/app/api/reports/sales-summary/route.ts` and `src/lib/reports/sales.ts`. Change only affected consumers.
- [ ] T067 [US6] Add receipt, split-invoice, return-sign, historical fee, confirmed-zero and reporting reconciliation coverage in `src/app/api/__tests__/restaurant-delivery-reporting.pglite.test.ts` and `src/lib/print/__tests__/delivery-receipt.test.ts`.

**Checkpoint** Accepted charges reconcile with invoices, returns, revenue and drawer evidence. Existing submitted quantities remain protected.

## Phase 10 — US7, universal register-local drafts and atomic reconnect

**Priority** P2, mandatory for release

**Goal** Allow draft capture at every restaurant branch and automatically submit eligible deliveries exactly once upon confirmation.

**Independent test** Restart disconnected registers with active, inactive and absent policies. Reconnect across all business outcomes, lose acknowledgements, retry and inspect committed order and kitchen evidence.

- [ ] T068 [P] [US7] Add IndexedDB upgrade, encrypted partition, draft-created immutable key, restart, storage failure, competing tabs, revision ownership and sent-state persistence cases in `src/lib/pos/__tests__/offline-delivery-drafts.test.ts`.
- [ ] T069 [P] [US7] Add server cases in `src/app/api/__tests__/offline-delivery-drafts.pglite.test.ts` for active, opted-out, never-configured and stale-policy branches, current tariff, manual pricing, policy transitions, coverage, cutoff, closure, fee review, changed merchandise and unknown fees.
- [ ] T070 [P] [US7] Extend guard coverage in `src/lib/pos/__tests__/offline-queue.test.ts`, `offline-cash.test.ts`, `offline-credit.test.ts` and `offline-terminal.test.ts` for all new delivery drafts, including provisional KWD 0.000 and inactive branches. Preserve existing confirmed-zero settlement tests.
- [ ] T071 [P] [US7] Add cashier-visible states and actions in `src/components/pos/__tests__/DeliveryDraftStatus.test.tsx`. Cover automatic submission, sent proof, confirmed amount, fee and total review, unknown pricing, rejection, pending recovery, storage errors and absence of duplicate-submission controls.
- [ ] T098 [P] [US7] Add atomicity and durable replay tests in `src/app/api/__tests__/offline-delivery-confirm-kitchen.pglite.test.ts`. Inject failure during order creation, audit, kitchen header, kitchen items and successful result persistence. Test lost response, restart, repeated confirmation after cutoff and cache expiry, incompatible key reuse, reviewed retries, exception replay and subsequent settlement. Assert one original order, one original batch, exactly submitted line quantities and no duplicate financial, audit or notification effects.
- [ ] T072 [US7] Upgrade `src/lib/pos/offline/store.ts` and implement durable encrypted draft operations in `src/lib/pos/offline/delivery-drafts.ts`. Generate the key at draft creation. Preserve revision checks, written attempt evidence, immutable success mapping and existing financial stores.
- [ ] T073 [US7] Include scoped policy mode, provisional pricing provenance and confirmed-state evidence in `src/lib/pos/offline/snapshot.ts`, `src/lib/pos/offline/local.ts` and `src/lib/pos/offline/queue.ts`. Treat missing activation information as provisional.
- [ ] T074 [US7] Prevent every new delivery draft from entering ordinary payment, kitchen, dispatch, split and command preparation through `src/lib/pos/offline/queue.ts`, `cash.ts`, `terminal.ts` and `credit.ts`, regardless of branch activation.
- [ ] T075 [US7] Implement `src/app/api/pos/offline/delivery-drafts/confirm/route.ts` and `src/lib/pos/delivery/confirm-draft.ts`. Reuse `src/lib/pos/offline/device.ts`, `orders.ts`, `cash-guard.ts`, policy slot 2b, shared acceptance, `logActivityTx` and `submitHeld`. Commit accepted terms, mandatory audits, kitchen work and immutable successful result in one tenant transaction. Resolve successful replay before fresh commercial evaluation.
- [ ] T076 [US7] Integrate automatic reconnect, review pauses, rejection recovery and uncertain acknowledgement reconciliation in `src/lib/pos/offline/sync.ts` and `src/lib/pos/offline/delivery-drafts.ts`. Reuse the same key through all attempts. Prevent edits or discard during uncertain outcomes and persist `CONFIRMED_SENT` before retiring draft content.
- [ ] T077 [US7] Close stale-client bypasses across all branch modes in `src/lib/pos/offline/orders.ts`, `replay.ts`, `settlement.ts` and `src/lib/validation/schemas/offline-pos.ts`. Preserve legitimate prior financial evidence, existing kitchen handoff records and unrelated device sequences.
- [ ] T078 [US7] Implement universal local delivery entry and cashier feedback in `src/components/pos/OfflineBills.tsx`, `OfflinePayment.tsx`, `OfflineQueue.tsx`, `OfflineLock.tsx` and new `DeliveryDraftStatus.tsx`. Show final amounts, order number and sent state only from durable confirmation evidence.
- [ ] T079 [US7] Add at least 25 end-to-end offline scenarios across `src/app/api/__tests__/offline-delivery-drafts.pglite.test.ts`, `offline-settlement.pglite.test.ts` and `src/lib/pos/__tests__/offline-sync.test.ts`. Verify policy transitions, disabled permissions, replay, no duplicate submission, no sequence gaps and no stalled unrelated uploads.
- [ ] T080 [US7] Implement and verify Arabic and English standalone register states in `src/lib/pos/offline/entry.tsx`, `src/lib/pos/offline/labels.ts` and `messages/{ar,en}/pos.json`. Include pending, reviewing, rejected and confirmed-sent states.

**Checkpoint** All restaurant branches support protected draft capture. A successful reconnect produces one accepted order and exactly one original kitchen submission. Failed or uncertain operations remain recoverable.

## Phase 11 — US8, dispatch

**Priority** P2, mandatory for release

**Goal** Dispatch accepted deliveries without altering their agreed charges.

**Independent test** Assign a driver after cutoff and complete the delivery after closing.

- [ ] T081 [P] [US8] Extend dispatch-role, stored-type, draft-exclusion and late-completion coverage in `src/app/api/__tests__/restaurant-order-delivery-permission.pglite.test.ts`.
- [ ] T082 [P] [US8] Add applicable area, manual destination, confirmed zero charge, exception destination and driver display cases in `src/components/restaurant/__tests__/DeliveryStatusTracker.test.tsx`.
- [ ] T083 [US8] Update `src/app/api/restaurant-orders/route.ts` and `src/app/api/restaurant-orders/[id]/route.ts` to expose accepted projections and enforce dispatch eligibility independently of ordinary ordering permissions.
- [ ] T084 [US8] Integrate agreed destination and fee presentation in `src/app/c/[slug]/restaurant/deliveries/page.tsx` and `src/components/restaurant/DeliveryStatusTracker.tsx`. Keep kitchen submission separate from driver dispatch.
- [ ] T085 [US8] Verify scoped realtime, valid dispatch transitions, terminal states and duplicate notification prevention in `src/lib/websocket/broadcast.ts` and `src/app/api/__tests__/restaurant-delivery-dispatch.pglite.test.ts`.

**Checkpoint** Dispatch preserves accepted terms and existing authority throughout the delivery lifecycle.

## Phase 12 — Cross-cutting verification and release preparation

- [ ] T086 [P] Add at least 20 competing-action and replay cases in `src/app/api/__tests__/restaurant-delivery-concurrency.pglite.test.ts`. Use `src/lib/pos/__tests__/restaurant-delivery-concurrency.pg.test.ts` only for independent transaction races. Include duplicate draft confirmations, incompatible committed payloads and existing-order contention.
- [x] T097 [P] Add the required slot 2b deadlock regression. Cover deterministic ordering and missing-policy fallback in `src/app/api/__tests__/restaurant-delivery-lock-order.pglite.test.ts`. Cover simultaneous acceptance, configuration change and an existing order writer in `src/app/api/__tests__/restaurant-delivery-lock-order.pg.test.ts` on isolated local PostgreSQL where independent transactions are required. Include first policy creation, existing policy, tariff change and activation. Assert bounded completion, no `40P01`, no lock timeout, coherent revision, safe conflicts and no duplicate effects.
- [ ] T087 [P] Add cross-tenant and cross-branch checks for quotations, acceptance, confirmation identity, successful replay, list and count projections, printed evidence, realtime, offline partitions and audit privacy in `src/app/api/__tests__/restaurant-delivery-isolation.pglite.test.ts`.
- [ ] T088 [P] Complete Arabic and English catalogues in `messages/{ar,en}/restaurant.json`, `pos.json`, `settings.json`, `errors.json`, `print.json` and affected navigation and reporting catalogues. Verify translation-key parity.
- [ ] T089 Add responsive and interaction checks in `src/components/restaurant/__tests__/delivery-responsive.test.tsx`. Record visual verification at 390, 820, 1024 and 1440 px in both directions under `specs/020-delivery-zones-hours/verification.md`.
- [ ] T090 Measure quotation p95 against the 100-area and 365-exception fixture. Record environment, sample count, warm-up, concurrency and timing in `specs/020-delivery-zones-hours/verification.md`.
- [ ] T091 Record the ten-cashier exercise, correct recognition of successful kitchen submission and the timed manager configuration scenario in `specs/020-delivery-zones-hours/verification.md`.
- [ ] T092 Verify migration replay, tenant deletion, historical classification, request normalization, schema types, scope coverage, register upgrade and existing delivery regression suites under `src/lib/db/__tests__/`, `src/lib/billing/__tests__/` and `src/app/api/__tests__/`.
- [ ] T093 Reconcile the acceptance matrix with implementation evidence in `specs/020-delivery-zones-hours/analyze.md` and `verification.md`. Record failed, unexecuted or unresolved scenarios explicitly.
- [ ] T094 Complete all four constitutional quality gates defined in `.specify/memory/constitution.md` and `docs/pospay/PIPELINE.md` for the implementation revision.
- [ ] T095 Complete independent heavy review and debate under `docs/pospay/PIPELINE.md`. Record findings, dispositions, rerun evidence and required GitHub review before PM-controlled merge.

**Checkpoint** The implementation has complete traceability, concurrency evidence, financial reconciliation, localized presentation and required independent review.

## Dependencies and execution order

| Phase | Depends on | Reason |
|---|---|---|
| 1. Setup | None | Establish implementation scope and approved lock discipline |
| 2. Foundation | Phase 1 | Establish persistence, identity and authorization |
| 3. US1 | Phase 2 and T096 | Provide atomic configuration and lock helpers |
| 4. US4 | Phase 2 | Provide exact pricing |
| 5. US5 | Phase 2 | Provide authoritative time decisions |
| 6. US2 | Phases 3–5 | Compose quotation and acceptance |
| 7. US3 | Phase 6 | Close alternative commitment paths |
| 8. US9 | Phases 6–7 | Authorize explicit deviations |
| 9. US6 | Phases 6–8 | Preserve accepted and exceptional terms |
| 10. US7 | Phases 6–9 | Reuse stable server decisions and kitchen integrity |
| 11. US8 | Phases 6–9 | Dispatch accepted deliveries |
| 12. Verification | Phases 1–11 | Demonstrate integrated correctness |

T096 precedes implementation of policy and order locking.

T097's regression design should be established before locking changes and exercised against the completed integration.

T098 precedes the reconnect transaction implementation in T075.

### Parallel opportunities

| Story | Independent examples |
|---|---|
| US1 | T018, T019 |
| US2 | T035, T036 |
| US3 | T044, T045 |
| US4 | T025, T026 |
| US5 | T030, T031 |
| US6 | T058, T059, T060 |
| US7 | T068, T069, T070, T071, T098 |
| US8 | T081, T082 |
| US9 | T051, T052 |

US1, US4 and US5 may progress independently after foundation contracts stabilize.

US7 and US8 may progress independently after shared acceptance and financial protections are complete.

Serialize changes to shared route handlers, schemas, transaction boundaries, global lock documentation and translation files.

## Implementation strategy

### First independently testable increment

Complete configuration administration, exact pricing, calendar evaluation and slot 2b synchronization with activation protected from general use.

### Second increment

Complete online quotations, acceptance, refusal handling and all five single-order exception types.

### Third increment

Complete historical compatibility, payment protection, kitchen quantity integrity, split, receipts, reports and dispatch.

### Fourth increment

Complete encrypted local drafts at every restaurant branch, atomic automatic kitchen submission, commercial review and durable recovery.

### Release scope

Station 5.10 requires all four increments and cross-cutting verification.

P2 determines implementation sequence. Universal offline drafts, automatic submission and dispatch remain mandatory.

## Acceptance criterion to test task matrix

Each referenced task contains test or verification work. Implementation tasks alone do not establish acceptance coverage.

| AC ID | Test task IDs |
|---|---|
| AC-001 | T019, T024 |
| AC-002 | T018, T024 |
| AC-003 | T019 |
| AC-004 | T019, T058, T069 |
| AC-005 | T018, T019 |
| AC-006 | T018, T025 |
| AC-007 | T018, T019 |
| AC-008 | T018, T030 |
| AC-009 | T007, T019 |
| AC-010 | T019, T044, T069 |
| AC-011 | T035, T036 |
| AC-012 | T035, T043 |
| AC-013 | T036, T043 |
| AC-014 | T036 |
| AC-015 | T036, T058 |
| AC-016 | T035, T036 |
| AC-017 | T035, T043 |
| AC-018 | T035, T044, T045 |
| AC-019 | T044, T045 |
| AC-020 | T035, T044 |
| AC-021 | T044, T060 |
| AC-022 | T044, T060 |
| AC-023 | T044, T060 |
| AC-024 | T044, T045, T086 |
| AC-025 | T044, T045 |
| AC-026 | T007, T044, T060 |
| AC-027 | T025, T029 |
| AC-028 | T025, T029 |
| AC-029 | T025 |
| AC-030 | T025, T026 |
| AC-031 | T025, T026 |
| AC-032 | T025, T026 |
| AC-033 | T025, T026 |
| AC-034 | T026, T059 |
| AC-035 | T025 |
| AC-036 | T029, T044 |
| AC-037 | T025 |
| AC-038 | T029, T059 |
| AC-039 | T030, T031 |
| AC-040 | T030, T031 |
| AC-041 | T031, T044 |
| AC-042 | T030 |
| AC-043 | T030, T031 |
| AC-044 | T018, T030 |
| AC-045 | T030, T031 |
| AC-046 | T030, T031 |
| AC-047 | T030 |
| AC-048 | T030, T031 |
| AC-049 | T031, T051, T069 |
| AC-050 | T031, T044 |
| AC-051 | T058 |
| AC-052 | T058, T067 |
| AC-053 | T058, T060 |
| AC-054 | T059 |
| AC-055 | T059 |
| AC-056 | T059, T086 |
| AC-057 | T059, T067 |
| AC-058 | T005, T058, T092 |
| AC-059 | T060, T086 |
| AC-060 | T052, T060 |
| AC-061 | T086, T097 |
| AC-062 | T068, T071, T079 |
| AC-063 | T068, T071 |
| AC-064 | T070, T071, T079 |
| AC-065 | T069, T071, T079, T098 |
| AC-066 | T069, T071, T098 |
| AC-067 | T069, T071, T079, T098 |
| AC-068 | T069, T071, T098 |
| AC-069 | T069, T071, T079 |
| AC-070 | T052, T069, T071, T079, T098 |
| AC-071 | T068, T069, T079, T086, T098 |
| AC-072 | T070, T079 |
| AC-073 | T070, T079 |
| AC-074 | T068, T079, T087 |
| AC-075 | T081, T082 |
| AC-076 | T081, T085 |
| AC-077 | T081 |
| AC-078 | T081, T082, T085 |
| AC-079 | T051, T052 |
| AC-080 | T051, T052 |
| AC-081 | T051, T052, T057 |
| AC-082 | T051, T052, T057 |
| AC-083 | T051, T052, T057 |
| AC-084 | T007, T052, T057 |
| AC-085 | T007, T052 |
| AC-086 | T051, T052 |
| AC-087 | T052 |
| AC-088 | T052 |
| AC-089 | T051, T052 |
| AC-090 | T051, T052, T086 |
| AC-091 | T052, T057, T086, T098 |
| AC-092 | T007, T052 |
| AC-093 | T006, T087 |
| AC-094 | T006, T087 |
| AC-095 | T019, T052, T087 |
| AC-096 | T008, T057 |
| AC-097 | T071, T080, T088, T089 |
| AC-098 | T090 |
| AC-099 | T091 |
| AC-100 | T059, T067 |
| AC-101 | T069, T071, T079, T098 |
| AC-102 | T007, T069, T070, T079 |
| AC-103 | T069, T079, T097 |
| AC-104 | T068, T071, T079, T086, T098 |
| AC-105 | T068, T086, T098 |
| AC-106 | T052, T060, T098 |
| AC-107 | T069, T071, T098 |
| AC-108 | T051, T052, T057 |
| AC-109 | T052, T086, T098 |
| AC-110 | T086, T097 |

## Task summary

| Group | Tasks | Count |
|---|---|---:|
| Setup | T001–T004, T096 | 5 |
| Foundation | T005–T017 | 13 |
| US1 | T018–T024 | 7 |
| US4 | T025–T029 | 5 |
| US5 | T030–T034 | 5 |
| US2 | T035–T043 | 9 |
| US3 | T044–T050 | 7 |
| US9 | T051–T057 | 7 |
| US6 | T058–T067 | 10 |
| US7 | T068–T080, T098 | 14 |
| US8 | T081–T085 | 5 |
| Cross-cutting verification | T086–T095, T097 | 11 |
| **Total** | **T001–T098** | **98** |

**Acceptance coverage** 110 of 110 acceptance criteria have one or more proposed verification tasks.

**Execution status** No completed implementation, test execution or quality gate is claimed.

