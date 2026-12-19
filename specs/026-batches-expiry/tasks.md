# Tasks: Station 6.3 — Batches and expiry tracking

Use [spec](spec.md), [plan](plan.md), [model](data-model.md), [interfaces](contracts/batches.md) and [quickstart](quickstart.md). All paths are repository-relative. Checkboxes describe future implementation. A named file absent at the integrated head is new only where the plan calls for it.

**Test-first rule.** After setup, write all marked test cases before the behaviour they exercise. Bring forward any later story test covering shared code before changing that code. Verify a meaningful failure, implement, rerun the focused suite and keep regression controls green. Except for genuine T007 races on local throwaway PostgreSQL, every persistence group uses Node PGlite with T1/T2, explicit actor scope and application RLS. Check stock, allocations, balances, exact KWD, HTTP status and stable code/reason/issue where applicable. Use the AC ID as a test name prefix. Run the full cross-story suites after all callers are connected. No skipped acceptance tests.

## Phase 1 — Setup

- [ ] T001 Verify integrated 018 and 025 against the current working files in spec Dependencies, actual W01–W20, S01–S03, R01 and B01–B09 callers, scoped permission sources, raw SQL, imports and trigger locks against `specs/026-batches-expiry/plan.md` and `docs/pospay/LOCK_ORDER.md`. Record drift and reanalyse changes. Complete the independent heavy plan critique before coding. Verify the 025 FR-080–082 arithmetic and exclusive compatible-writer rollout plan, including old pools and startup sequencing. Block implementation on incompatible contracts.
- [ ] T002 Confirm the journal tail in `drizzle/meta/_journal.json`. Obtain the PM's next contiguous number and replace NNNN in the planned filename before implementation. Read installed Next.js guidance, ui-sdk documentation and responsive-design guidance for the touched surfaces.
- [ ] T003 Build reusable dated, unknown, deficit, branch, shift, receipt and role fixtures in `src/lib/inventory/__tests__/batches-expiry-fixtures.ts` using the spec's independent initial states.

## Phase 2 — Foundation

### Tests first

- [ ] T004 [P] Test invariant failures, child sums, protected fields, immutable history, W13 v1 replay and distinct 6.2 posting-key conflict, exhausted retry mapping, receipt valuation and cumulative unwind, tender, drawer, both auto-post modes and forced GL or persistence rollback. File `src/app/api/__tests__/batches-expiry-core.pglite.test.ts`. Run quickstart valuation parity through the real 025 helpers, including grouped and negative openings, SAR, opposite pairs, missing 5910 with valid 5900, changed settings and saved-account partial reversals. Commit a tracked movement without children and verify deferred rejection.
- [ ] T005 [P] Test each read and write under two tenants, foreign body and path IDs, branch ordering, cost redaction, quota, application-role denial, deletion guards and privileged erasure. File `src/app/api/__tests__/batches-expiry-scope.pglite.test.ts`. Parameterise the entire contracts/batches.md permissions matrix, custom overrides, revoked grants, counts, totals, replay and both W20 paths.
- [ ] T006 [P] Test the actual pending migration transaction twice, rollback, watermark, missing locations, excess claims, active/inactive cycles, negative stock and later receipts. File `src/app/api/__tests__/batches-expiry-cutover.pglite.test.ts`. Seed the 0079 single-column FK conflicts, canonical collisions and every outstanding state in the plan. Exercise conditional FK validation, implicit zero keys, direct mutations without evidence, and forced failure after an earlier pending migration. Compare DDL, journal, openings and quantities.
- [ ] T007 [P] Test every spec concurrency matrix row with independent local PostgreSQL connections and barriers, plus activation versus receipt, missing keys, GRN before stock before storage before GL, midnight waits and timeout. Use PGlite T004 for non-race error translation. File `src/app/api/__tests__/batches-expiry-concurrency.pg.test.ts`. Observe both hold-edit/checkout and release/fulfilment orders, draft/estimate competition against sale and transfer, serial transfer versus reassignment, return versus void and an incompatible writer waiting across cutover on existing and absent keys. Prove safe drain or rejection.
- [ ] T008 [P] Parameterise W01–W20 and both shared routes with tracking on and off. Assert exact per-row effects, lifecycle refusals and branch stamps including dependency precision and error precedence. File `src/app/api/__tests__/batches-expiry-writers.pglite.test.ts`. Include S01–S03 and R01 with both configurations. Prove creation and reassignment guards, prepared serial loss, return, reservation and manual metadata safety.
- [ ] T009 [P] Fail a static writer inventory test for unregistered direct stock, position, movement or allocation mutations including aliases and raw SQL. File `src/lib/inventory/__tests__/batches-expiry-guard.test.ts`. Run `src/__tests__/branch-writers-ratchet.test.ts` and `src/__tests__/branch-scope-ratchet.test.ts` together with the guard. Include serial and reservation writers. Prove unregistered insert and mutation failures. Keep existing negative controls.
- [ ] T010 [P] Write Playwright workflows for all eight stories including both directions, all four sizes, keyboard and touch, internal table scroll, translated errors, inline unknown warnings, SC-013 timing and SC-014 click count. File `e2e/tests/ui-workflows/63-batches-expiry.spec.ts`. Drive draft POST, edit, reload, PO receive/invoice, stale preview refresh and both return flows through the dashboard implementations.

### Implementation

- [ ] T011 Extend `src/lib/db/schema.ts` for scoped lot identity, quantities and serial ownership per `data-model.md` (`Key.tenantId`, `Key.itemId`, `Key.warehouseId`, `Position.kind`, `Position.operationalTenantId`, `Position.legacyReason`, `Position.batchNumber`, `Position.expiryDate`, `Position.manufacturingDate`, `Position.currentQuantity`, `Position.status`, `Position.firstReceiptAt`, `Serial.positionId`).
- [ ] T012 Define immutable allocation links and ordered snapshots in `src/lib/db/schema.ts` per `data-model.md` (`Allocation.movementId`, `Allocation.positionId`, `Allocation.ordinal`, `Allocation.delta`, `Allocation.balanceAfter`, `Allocation.mode`, `Allocation.choice`, `Allocation.originalId`).
- [ ] T013 Define state, events and document intent storage in `src/lib/db/schema.ts` per `data-model.md` (`State.activationPosition`, `State.revision`, `State.phase`, `Event.evidence`, `Event.postingPosition`, `Event.ordinal`, `Event.branchId`, `Event.settlement`, `Event.sourceBridge`, `Line.batchIntent`, `Reservation.shares`, `Count.batchSnapshot`).
- [ ] T014 Add `drizzle/NNNN_batches_expiry.sql` and `drizzle/meta/_journal.json` with composite references, partial uniqueness, read indexes, checks, RLS, append-only grants, storage triggers and locked idempotent cutover per plan. Include `src/lib/storage/table-modules.ts` and child-first isolated erasure in `src/lib/billing/delete-tenant.ts` (B09/W20). No embedded transaction commands. Apply exclusive cutover, classify 0079 before conditional composite validation and extend 025 deferred checks to stock, movements, children, events, activation and serial ownership. Cover privileged erasure via `src/app/api/account/companies/route.ts` too.
- [ ] T015 Implement dated identity, strict protected-field rejection and exact 6.1 quantity validation in `src/lib/validation/schemas/batches.ts` and `src/lib/inventory/batch-policy.ts`. Preserve inherited and new refusal precedence in `src/lib/inventory/stock-errors.ts`.
- [ ] T016 Add dedicated `selectSaleBatch` to `src/lib/auth/roles.ts`, `src/lib/validation/schemas/role-permissions.ts` and `src/app/c/[slug]/settings/role-permissions/page.tsx` with translated labels in `messages/ar/settings.json` and `messages/en/settings.json`. Resolve effective grants through `src/lib/auth/require-fresh-permission.ts` and fail closed. No automatic grant to ordinary cashiers.
- [ ] T017 Implement scoped activation, conflict evidence, watermarks, revision and deficit-settlement links in `src/lib/inventory/batch-state.ts`. Match migration semantics and never mutate a 6.2 opening. Persist ordered branch-stamped snapshots and outstanding-document bridges. Implement the same source admission checks for runtime and migration.
- [ ] T018 Extend `src/lib/inventory/stock-locks.ts` and `docs/pospay/LOCK_ORDER.md` with all source, namespace, stock-key, position, reservation, FK and serial passes. Include absent rows, sorted strongest locks, rediscovery and exhausted retry mapping. Lock mutable reservation sources at 4–6. At 11c.1 revalidate them without new source locks. Predeclare both serial locations and new identities.
- [ ] T019 Implement append-only effects, source bounds, serial links, revision updates and final equality checks in `src/lib/inventory/batch-posting.ts`. Validate scoped references before use and retain the 6.2 branch stamp through `src/lib/branches/inserts.ts`. Integrate S01–S03 in `src/app/api/items/[id]/serial-numbers/route.ts`, `src/app/api/serial-numbers/[id]/route.ts` and `src/lib/inventory/serial-numbers.ts`. Reject independent physical changes with `400 BATCH_SERIAL_MISMATCH`. Require prepared contexts for physical helper calls. Validate on-hand counts and off-hand provenance.
- [ ] T020 Integrate prepared batches into `src/lib/inventory/stock-posting.ts` before storage triggers. Preserve `src/lib/inventory/stock-rounding.ts` and `src/lib/accounting/stock-rounding.ts` at parent level. Abort on dependent failures. Publish scoped changes through `src/lib/websocket/events.ts` only after commit. Delegate Q7 entirely to 025, including `defaultStockRoundingDifferencesAccountId`, saved accounts and zero bypass. Never seed or post rounding in 026.
- [ ] T021 Add shared quota, scope and metadata contracts to `src/lib/validation/schemas/items.ts`, `src/lib/branches/scope-coverage.ts`, `src/app/api/items/[id]/batches/route.ts` and `src/app/api/item-batches/[id]/route.ts` (B01, B02, B04, B05). Cover all refusal translations in `messages/ar/errors.json` and `messages/en/errors.json`. As each writer lands, update `BRANCH_CHILD_TABLES` for batchAllocations and batchState, register batchEvents in `BRANCH_STAMPED_TABLES` with the same branch disposition as stockMovements (`NON_RLS_BRANCH_TABLES` with documented cross-branch replay reason, mandatory tenant RLS and explicit historical branch filtering), and classify helper imports and all changed routes in `HANDLER_DISPOSITIONS` (warehouse-scoped preview, reclassification with company-only unresolved review, inherited scoped return previews). Update exact `EXPECTED_CHILD_WRITERS`, `EXPECTED_CHILD_MUTATIONS`, `EXPECTED_BRANCH_WRITERS` and `EXPECTED_BRANCH_MUTATIONS` in `src/__tests__/branch-writers-ratchet.test.ts` for moved itemBatches and serial writes and new tables. No blanket exclusions.

**Checkpoint.** Verify isolated migration, invariants and permission primitives before any story integration. Keep remaining caller-level failures assigned to their story.

## Phase 3 — US1 · Receive dated lots (P1, MVP)

Receive and invoice one carton from zero. Check 24.000 pieces, two allocations, one movement and 6.000 KWD owed.

### Tests first

- [ ] T022 [P] [US1] Test reserved identities, receipt and metadata APIs, zero-stock B02, every new-lot path, compatible duplicates, missing dates, accepted quantities, alternate units, invoice-only posting and W01/W12/W13/W15. File `src/app/api/__tests__/batches-expiry-receiving.pglite.test.ts`. Assert saved splits on add, edit, reload and submit, grouped input and negative opening parity.
- [ ] T023 [P] [US1] Test lot entry, date precedence, inline missing expiry and split total before submit. File `src/components/__tests__/batches-expiry-receiving-ui.test.tsx`. Check payloads in the dashboard handlers after edits, reload and partial receipt.

### Implementation

- [ ] T024 [US1] Extend `src/lib/validation/schemas/purchases.ts`, `src/app/api/purchases/route.ts` and `src/app/api/purchases/[id]/route.ts` for dated allocations and W15 submit. Keep unposted draft inputs separate. Wire POST `src/app/api/purchases/[id]/items/route.ts` and PUT/DELETE `src/app/api/purchases/[id]/items/[itemId]/route.ts`. Round-trip intent per draft line on GET. Invalidate mismatched splits after quantity, item, mapping or warehouse edits. Delete draft intent with its line.
- [ ] T025 [US1] Implement W12 and W13 in `src/app/api/purchase-orders/[id]/receive/route.ts` and `src/app/api/purchase-orders/[id]/create-invoice/route.ts`. Number GRN first, persist per-line posting ownership and bind requested lots to existing keyed replay. Preserve distinct accepted receipt intent per line on reload and invoice only outstanding shares.
- [ ] T026 [US1] Apply dated opening shares to W01 in `src/app/api/items/route.ts` and `src/components/modals/ItemFormModal.tsx`. Reuse the zero-stock metadata contract.
- [ ] T027 [US1] Build the shared ui-sdk input in `src/components/inventory/BatchAllocationEditor.tsx` and wire `src/components/modals/ReceiveItemsModal.tsx`, `src/components/modals/CreatePurchaseInvoiceModal.tsx` and `src/app/(dashboard)/purchases/[id]/page.tsx` and `src/app/(dashboard)/purchase-orders/[id]/page.tsx`. Pass intent through the actual add/edit, receive and create-invoice handlers, reload, validation and keyed retry. Translate in `messages/ar/purchasing.json` and `messages/en/purchasing.json`.

## Phase 4 — US2 · Allocate at checkout (P1)

Seed L1 and L2. Sell twelve automatically and four explicitly on a separate fixture. Verify actual actor and choices, expiry boundary, last-use unknown warning and unchanged pricing.

### Tests first

- [ ] T028 [P] [US2] Test scoped preview, W06, W09–W11, W17, manual grants and revocation, FEFO ties, mixed unknown, serials, reservations, genuine deficit and forbidden substitution. File `src/app/api/__tests__/batches-expiry-checkout.pglite.test.ts`. Exercise every R01 mutation, materialised counters, 30/24/6 competition, partial replacement, conversion skips, failure rollback, expiry and cross-warehouse edits.
- [ ] T029 [P] [US2] Test holds, saved choices and offline actions including conversion precedence, stale depletion, expiry, ordered sync, actual warnings, dependent actions and replay. File `src/app/api/__tests__/batches-expiry-offline.pglite.test.ts`.
- [ ] T030 [P] [US2] Test picker visibility, automatic checkout without a click, non-blocking line warning in preview and actual result, including changed allocation at sync. File `src/components/__tests__/batches-expiry-checkout-ui.test.tsx`.

### Implementation

- [ ] T031 [US2] Implement `src/lib/inventory/batch-selection.ts` and `src/app/api/item-batches/preview/route.ts`. Plan complete line demand under lock on posting, with fresh permission, serial and reservation checks, FEFO, unknown last and verified negative authority only. Integrate `src/lib/uom/holds.ts`, `src/lib/uom/availability.ts`, `src/lib/pos/hold-stock.ts`, `src/lib/sales/stock-reservations.ts` and `src/lib/inventory/available-serial-stock.ts` into `src/app/api/items/route.ts`, `src/app/api/items/[id]/reservations/route.ts` and all consumers, including T050–T052. Project competing claims before new demand per plan Commitments.
- [ ] T032 [US2] Extend `src/lib/validation/schemas/sales.ts`, `src/app/api/sales/route.ts` and `src/lib/sales/sale-finalisation.ts` (W06). Retain one movement per physical line and persist actor, mode, chosen shares, actual balances and warning payload.
- [ ] T033 [US2] Persist pending intent in `src/lib/validation/schemas/held-sales.ts`, `src/app/api/held-sales/route.ts`, `src/app/api/held-sales/[id]/route.ts`, `src/lib/validation/schemas/layaways.ts` and `src/app/api/layaways/route.ts`. Revalidate on recall and W09 in `src/app/api/layaways/[id]/complete/route.ts`. Use R01 on hold add/edit, expiry, resume and release. Preserve location timing on `src/app/api/layaways/[id]/route.ts`.
- [ ] T034 [US2] Handle document inputs in `src/lib/validation/schemas/work-orders.ts`. Bind W10 reservations, W11 owned release and W17 parts to `src/app/api/sales-orders/route.ts`, `src/app/api/sales-orders/[id]/route.ts`, `src/app/api/sales-orders/[id]/create-invoice/route.ts` and `src/app/api/work-orders/[id]/invoice/route.ts`. Apply R01 create/edit/delete, status and location changes, conversion, release and cancellation in `src/app/api/work-orders/route.ts`, `src/app/api/work-orders/[id]/route.ts`, `src/app/api/work-orders/[id]/parts/route.ts`, `src/app/api/insurance-estimates/route.ts`, `src/app/api/insurance-estimates/[id]/route.ts`, `src/app/api/insurance-estimates/[id]/items/route.ts` and `src/app/api/insurance-estimates/[id]/convert/route.ts`. Preserve skip and partial rules and credit only the replaced share.
- [ ] T035 [US2] Extend `src/lib/validation/schemas/offline-pos.ts`, `src/lib/pos/offline/snapshot.ts`, `src/lib/pos/offline/queue.ts` and `src/lib/pos/offline/sale-fingerprint.ts` with versioned picks and provisional warnings. Preserve legacy replay identities.
- [ ] T036 [US2] Handle authoritative per-action sync and review in `src/app/api/pos/offline/sync/route.ts`, `src/lib/pos/offline/replay.ts` and `src/lib/pos/offline/sync.ts`. Keep ordered success results on HTTP 409. Surface final warnings in `src/components/pos/OfflineTicket.tsx`.
- [ ] T037 [US2] Add `src/components/pos/BatchPicker.tsx` and wire `src/app/c/[slug]/pos/page.tsx`, `src/components/pos/CartPanel.tsx`, `src/components/pos/SaleSuccessModal.tsx`, `src/components/pos/OfflineQueue.tsx` and `src/components/pos/HeldSalesModal.tsx`. Translate warning and picker in `messages/ar/posCheckout.json` and `messages/en/posCheckout.json`.
- [ ] T038 [US2] Reuse preview and actual shares on `src/app/c/[slug]/layaways/[id]/page.tsx`, `src/app/(dashboard)/sales-orders/[id]/page.tsx` and `src/app/c/[slug]/work-orders/[id]/page.tsx`. Wire explicit choices to the sales-order invoice handler and show actual allocations on `src/app/(dashboard)/sales/[id]/page.tsx`.

## Phase 5 — US3 · Expiry warnings (P1)

Seed days −1, 0, 7 and 8. Verify two in-window lots, one expired and no depleted warnings.

### Tests first

- [ ] T039 [P] [US3] Test tenant-local reads, scope, effective status, legacy fallback, cost redaction and date rollover. File `src/app/api/__tests__/batches-expiry-warnings.pglite.test.ts`.
- [ ] T040 [P] [US3] Test all filters and widget refresh after depletion and local midnight without a write. File `src/components/__tests__/batches-expiry-warnings-ui.test.tsx`.

### Implementation

- [ ] T041 [US3] Add `src/lib/inventory/batch-views.ts` and connect `src/app/api/item-batches/route.ts`, `src/app/api/items/[id]/batches/route.ts`, `src/app/api/item-batches/[id]/route.ts` and `src/app/api/items/route.ts` to scoped effective status, expiry filtering and stable paging.
- [ ] T042 [US3] Build `src/app/c/[slug]/items/batches/page.tsx` for list, detail and quarantine controls. Update `src/app/c/[slug]/items/page.tsx`, `src/app/(dashboard)/items/page.tsx`, `src/app/c/[slug]/dashboard/page.tsx` and `src/app/c/[slug]/stock/temperature-zones/page.tsx`. Translate via `messages/ar/inventory.json` and `messages/en/inventory.json`.

## Phase 6 — US4 · Original-source restoration (P1)

Seed the two-lot sale and purchase independently. Refund three L1 pieces for 1.050 KWD. Verify a separate void and supplier return.

### Tests first

- [ ] T043 [P] [US4] Test W06, W07 and W18, manual history after void, historical and ambiguous returns, original units, tender limits, partial reversals and settled deficit unwind. File `src/app/api/__tests__/batches-expiry-returns.pglite.test.ts`. Cover both deficit orders and customer preview/post parity (repeated, foreign, wrong-source, exhausted, stale and tender-capped claims). Retain `src/app/api/__tests__/split-payment-fix5.pglite.test.ts` and distinguish active returns, repeat void and replay.
- [ ] T044 [P] [US4] Test W14–W16, including unposted GRN, missing evidence, expired supplier returns, deletion status and payment restrictions, deleted ID/number and Q7 reversal. File `src/app/api/__tests__/batches-expiry-supplier.pglite.test.ts`. Test supplier preview/post parity, settling receipt cancellation before and after release, subsequent sale or shipment, both compensation orders and changed-account parity.

### Implementation

- [ ] T045 [US4] Implement locked remaining allocation and settlement unwind in `src/lib/inventory/batch-returns.ts`. Apply to `src/app/api/sales/route.ts`, `src/lib/sales/sale-finalisation.ts`, `src/app/api/sales/[id]/route.ts` and `src/app/api/work-orders/[id]/route.ts`. Extend the 018 §5.3 handler at `src/app/api/sales/[id]/return-preview/route.ts`, `src/lib/validation/schemas/sales.ts` and `src/lib/uom/returns.ts`. Share allocation validation with `allocateReturnEntitlement` for both preview and post. Project the same scoped remaining shares at source lookup. Use a read-only snapshot for preview and locked recalculation for posting. Preserve active-return prohibition and 025 repeat-transition status.
- [ ] T046 [US4] Extend `src/lib/inventory/purchase-stock-reversal.ts`, `src/app/api/purchase-receipts/[id]/route.ts`, `src/app/api/purchases/[id]/route.ts` and `src/app/api/purchases/[id]/return/route.ts`. Keep compensations append-only and snapshot deleted invoice evidence. Extend `src/app/api/purchases/[id]/return-preview/route.ts` and `src/lib/validation/schemas/purchases.ts` using the T045 resolver. Follow the physically posted receipt or invoice line. Enforce live settlement and original position limits.
- [ ] T047 [US4] Show original shares and remaining quantities in `src/components/pos/ReturnLookupModal.tsx`, `src/app/(dashboard)/sales/[id]/page.tsx` and `src/app/(dashboard)/purchases/[id]/page.tsx`. Localise in `messages/ar/sales.json` and `messages/en/sales.json`. Extend `src/lib/pos/return-cart.ts` and `src/components/uom/ReturnUnitSelector.tsx` for both strict previews. Retain source IDs, ignore stale responses, refresh caps and balances on refusal.

## Phase 7 — US5 · Transfers and counts (P1)

Ship six, receive five, name one loss. Separately count 23 and verify a −1 variance. Check reclassification without warehouse movement.

### Tests first

- [ ] T048 [P] [US5] Test W05 approval, both transfer legs, expiry, serial shortfall, loss reason and cancellation. File `src/app/api/__tests__/batches-expiry-transfers.pglite.test.ts`. Test named serial loss, pre-activation shipment receipt and cancellation with and without proof, and 025 transfer loss valuation parity.
- [ ] T049 [P] [US5] Test W02–W04 add, subtract, set, mixed bulk, stale counts including zero-net revisions and reclassification API scope, conflict and replay. File `src/app/api/__tests__/batches-expiry-counts.pglite.test.ts`.

### Implementation

- [ ] T050 [US5] Extend `src/lib/validation/schemas/stock.ts`, `src/app/api/stock-transfers/route.ts` and `src/app/api/stock-transfers/[id]/route.ts` for owned reservations, shipment, receipt then loss, serial tracking and reversal. Carry verified shipment bridges through both legs. Exclude serials in transit from available stock until actual receipt.
- [ ] T051 [US5] Share scoped preview and authoritative execution across `src/app/api/warehouses/[id]/stock/route.ts`, `src/app/api/stock-adjustments/bulk/preview/route.ts` and `src/app/api/stock-adjustments/bulk/route.ts`. Preserve per-line validation and full rollback on persistence errors.
- [ ] T052 [US5] Implement counted shares, revision and position checks in `src/app/api/stock-takes/route.ts`, `src/app/api/stock-takes/[id]/items/route.ts` and `src/app/api/stock-takes/[id]/complete/route.ts`. Record reclassifications via `src/lib/inventory/batch-state.ts` and expose `src/app/api/item-batches/reclassify/route.ts`.
- [ ] T053 [US5] Integrate shared batch inputs in `src/components/modals/StockAdjustmentModal.tsx`, `src/components/modals/StockTransferFormModal.tsx`, `src/components/modals/StockTransferDetailModal.tsx`, `src/app/c/[slug]/stock/bulk-adjustment/page.tsx`, `src/app/c/[slug]/stock-transfers/[id]/page.tsx` and `src/app/c/[slug]/stock-takes/[id]/page.tsx`. Extend `messages/ar/inventory.json` and `messages/en/inventory.json`.

## Phase 8 — US6 · Activation and legacy stock (P1)

Activate 24 with 18 verified. Identify four of six unknown. Repeat activation, sell after a year and check no second opening.

### Tests first

- [ ] T054 [P] [US6] Test runtime activation against the migration fixtures, disablement, status changes, service conversion, conflict resolution and original unknown returns. File `src/app/api/__tests__/batches-expiry-activation.pglite.test.ts`. Repeat every pending-state case including pre-shipped serials, immutable unposted obligations, dynamic claims and missing serial ownership.
- [ ] T055 [P] [US6] Test import activation and dated opening, refusal of direct stock history and batch quantities, branch and service guard regressions and transaction rollback. File `src/app/api/__tests__/batches-expiry-imports.pglite.test.ts`.

### Implementation

- [ ] T056 [US6] Bind runtime activation, conflict resolution and disablement to `src/app/api/items/[id]/route.ts`, `src/lib/items/item-kind.ts`, `src/app/api/item-batches/reclassify/route.ts` and `src/lib/setup/create-seed-data.ts`. Validate every referenced legacy record and preserve disputed claims. Apply the plan's outstanding-document matrix on all tracking changes. Preserve conflict evidence and prevent disablement with live claims or transit.
- [ ] T057 [US6] Route authorised openings and tracking transitions through `src/lib/import-export/run-import-job.ts` and `src/lib/import-export/entity-config.ts`. Reject unsupported entities in `src/app/api/import/parse-headers/route.ts`, `src/app/api/import/preview/route.ts` and `src/app/api/import/execute/route.ts`. Prepare whole import lock sets before tracked writes.
- [ ] T058 [US6] Add tracking, unresolved evidence, dated identification and non-blocking unknown displays to `src/components/modals/ItemFormModal.tsx` and `src/app/c/[slug]/items/batches/page.tsx`. Extend `messages/ar/inventory.json`, `messages/en/inventory.json`, `messages/ar/importExport.json` and `messages/en/importExport.json`.

## Phase 9 — US7 · Restaurant ingredients (P1)

Run identical ordinary and split orders. Expect one 0.500 kg deduction costing 0.600 KWD across the two flour lots.

### Tests first

- [ ] T059 [P] [US7] Test W08 and both settlement routes for yield, waste, grouped and separated precision, order-level deduplication, expiry, unknown warning, reopen and reversal. File `src/app/api/__tests__/batches-expiry-recipes.pglite.test.ts`. Settle, void, reopen, reissue and replay. Exercise full linked helper compensation, new settlement and an inconsistent partial set.
- [ ] T060 [P] [US7] Test split contract, indivisible ownership, reserved serials, independent tenders and replay after final settlement. File `src/app/api/__tests__/batches-expiry-split.pglite.test.ts`. Repeat with eligible split replacement. A financial reopen leaves the order deduction effective.

### Implementation

- [ ] T061 [US7] Pass `src/lib/uom/consumption.ts` grouped exact demand through `src/lib/pos/split-issuance.ts` and `src/lib/sales/sale-finalisation.ts`. Predeclare ingredients, preserve reservation-only serial shares and reverse only the original order's effective allocations. Replace the any-movement check in `deductOrderRecipes` with plan Recipe lifecycle. Include `src/lib/pos/split-terminal.ts` reservation validation.
- [ ] T062 [US7] Integrate `src/lib/validation/schemas/restaurant.ts`, `src/app/api/restaurant-orders/[id]/split/route.ts`, `src/app/api/restaurant-orders/[id]/route.ts` and `src/app/api/sales/route.ts` with the same prepared context and once-only guard. Integrate reopen and split replacement at `src/app/api/sales/[id]/route.ts` and `src/lib/pos/restaurant-bill-void-split.ts`. No implicit ingredient restoration or swallowed deduction failure.
- [ ] T063 [US7] Render ingredient refusals and unknown warnings in `src/components/pos/BillSplitPanel.tsx` and `src/app/c/[slug]/restaurant/orders/page.tsx` with `messages/ar/restaurant.json` and `messages/en/restaurant.json`.

## Phase 10 — US8 · Trace and reconcile (P2)

Trace four L1 operations to 3.000 pieces in A. Compare filtered export and audit. Introduce 0.001 drift and verify a read-only finding.

### Tests first

- [ ] T064 [P] [US8] Test detail, movement history, report and export against two tenants and historical branch stamps. Cover deleted evidence, filters, redaction and exact totals. File `src/app/api/__tests__/batches-expiry-history.pglite.test.ts`. Extend the reassignment fixture from `src/app/api/__tests__/branch-moves.pglite.test.ts` across standalone events and both transfer legs with separate BA/BB readers. Assert report-only and inventory-only projections and aggregate isolation.
- [ ] T065 [P] [US8] Test audit start, results and progress precedence, activation boundaries, duplicates, orphans, gaps, deficits, unknown and zero-net events. File `src/app/api/__tests__/batches-expiry-audit.pglite.test.ts`. Replay every interleaving in AC-FR-050.5 and corrupt position and ordinal independently.

### Implementation

- [ ] T066 [US8] Extend `src/lib/inventory/stock-history.ts`, `src/app/api/stock-movements/route.ts`, `src/app/api/reports/stock-movement/route.ts`, `src/lib/reports/inventory.ts`, `src/app/api/export/route.ts` and `src/lib/import-export/entity-config.ts`. Project one parent per movement with scoped matching allocations and durable source references. Return the separate `batchEvents` page on scoped historical reads. Apply the permissions matrix before pagination, including stamped event reads independent of current inventory and suppression of inaccessible transfer links.
- [ ] T067 [US8] Implement reconciliation and branch checks in `src/lib/audit/stock-audit.ts`, `src/app/api/audit/route.ts` and `src/app/api/audit/progress/route.ts`. Enforce W19 and item history protection in `src/app/api/warehouses/[id]/route.ts` and `src/app/api/items/[id]/route.ts`. Fold movement children before same-position events in every activation interval. Validate link residuals and revisions independently.
- [ ] T068 [US8] Expose scoped history, filters, export and discrepancies in `src/app/c/[slug]/items/batches/page.tsx`, `src/app/c/[slug]/stock-movements/page.tsx`, `src/app/c/[slug]/accounting/reports/stock-movement/page.tsx` and `src/app/c/[slug]/settings/system-audit/page.tsx`. Update `messages/ar/reports.json`, `messages/en/reports.json`, `messages/ar/auditChecks.json` and `messages/en/auditChecks.json`.

## Phase 11 — Integration and delivery

- [ ] T069 Reconcile the integrated mutation inventory against `specs/026-batches-expiry/spec.md`. Run `src/app/api/__tests__/batches-expiry-writers.pglite.test.ts` and `src/lib/inventory/__tests__/batches-expiry-guard.test.ts`. Add a failing case before fixing any bypass. Require W01–W20, S01–S03 and R01 twice, both shared callers and both existing branch ratchets from T009.
- [ ] T070 Run every scenario in `specs/026-batches-expiry/quickstart.md`, including `src/app/api/__tests__/batches-expiry-concurrency.pg.test.ts` with observed contention and `e2e/tests/ui-workflows/63-batches-expiry.spec.ts`. Verify all SC rows and preserve timing and viewport evidence.
- [ ] T071 Run `npx tsc --noEmit --incremental false -p .`, `npx eslint .`, `npm run validate:migrations` and `npx jest --ci` per `docs/pospay/PIPELINE.md`. Record isolated reruns and migration scope under **Data change**. Require independent read-only heavy review, debate, gate reruns on fixes and PM-managed bot and CI clearance.

## Dependencies and implementation strategy

Setup precedes foundation. The shared schema and lock contract block every story. US1 is the receiving MVP for isolated validation. Never enable partial tracking in production. US2 and US3 can use separate fixtures after foundation. US4 integrates US1 and US2. US5 uses the shared reservation and source logic. US6 builds on US5 reclassification and US2 checkout. US7 reuses US2 and US4. US8 verifies the integrated writers. Phase 11 follows every story.

Within each phase run the [P] test tasks concurrently after fixture setup. Serialise changes to shared routes, schema and dictionaries. Validate each story independently with its seeded state, then rerun prior phases. All touched components use ui-sdk with stable public interfaces and translated text. The lead owns delivery and the PM assigns migrations. Implementers do not commit.

### Parallel examples

| Story | Independent test tasks | Implementation tasks |
|---|---|---|
| US1 | T022 + T023 | T024, T025, T026, T027 |
| US2 | T028 + T029 + T030 | T031, T032, T033, T034, T035, T036, T037, T038 |
| US3 | T039 + T040 | T041, T042 |
| US4 | T043 + T044 | T045, T046, T047 |
| US5 | T048 + T049 | T050, T051, T052, T053 |
| US6 | T054 + T055 | T056, T057, T058 |
| US7 | T059 + T060 | T061, T062, T063 |
| US8 | T064 + T065 | T066, T067, T068 |

## AC to test traceability

Each ID is an individual test case in every listed test task. The task gives its exact file. For a shared scenario use the assertion relevant to that layer and verify the complete outcome in the primary suite.

| Acceptance criterion | Test tasks | Suite |
|---|---|---|
| AC-US1.1 | T022, T023 | receiving, receiving-ui |
| AC-US1.2 | T022 | receiving |
| AC-US1.3 | T022 | receiving |
| AC-US1.4 | T022 | receiving |
| AC-US1.5 | T022, T023 | receiving, receiving-ui |
| AC-US2.1 | T028 | checkout |
| AC-US2.2 | T028 | checkout |
| AC-US2.3 | T028 | checkout |
| AC-US2.4 | T028 | checkout |
| AC-US2.5 | T028, T030 | checkout, checkout-ui |
| AC-US2.6 | T028, T030 | checkout, checkout-ui |
| AC-US2.7 | T028 | checkout |
| AC-US2.8 | T028, T030 | checkout, checkout-ui |
| AC-US3.1 | T039, T040 | warnings, warnings-ui |
| AC-US3.2 | T039 | warnings |
| AC-US3.3 | T039 | warnings |
| AC-US3.4 | T039 | warnings |
| AC-US3.5 | T039 | warnings |
| AC-US4.1 | T043 | returns |
| AC-US4.2 | T043 | returns |
| AC-US4.3 | T043 | returns |
| AC-US4.4 | T043 | returns |
| AC-US5.1 | T048 | transfers |
| AC-US5.2 | T048 | transfers |
| AC-US5.3 | T048 | transfers |
| AC-US5.4 | T048 | transfers |
| AC-US5.5 | T048 | transfers |
| AC-US6.1 | T054 | activation |
| AC-US6.2 | T054 | activation |
| AC-US6.3 | T054 | activation |
| AC-US6.4 | T054 | activation |
| AC-US6.5 | T054 | activation |
| AC-US6.6 | T054 | activation |
| AC-US7.1 | T059 | recipes |
| AC-US7.2 | T059 | recipes |
| AC-US7.3 | T059 | recipes |
| AC-US8.1 | T064 | history |
| AC-US8.2 | T064, T065 | history, audit |
| AC-US8.3 | T064 | history |
| AC-US8.4 | T064 | history |
| AC-FR-001.1 | T054 | activation |
| AC-FR-001.2 | T054 | activation |
| AC-FR-001.3 | T054 | activation |
| AC-FR-002.1 | T022 | receiving |
| AC-FR-002.2 | T022, T048 | receiving, transfers |
| AC-FR-002.3 | T022 | receiving |
| AC-FR-003.1 | T022 | receiving |
| AC-FR-003.2 | T022 | receiving |
| AC-FR-004.1 | T022 | receiving |
| AC-FR-004.2 | T022 | receiving |
| AC-FR-004.3 | T022 | receiving |
| AC-FR-004.4 | T022 | receiving |
| AC-FR-004.5 | T022 | receiving |
| AC-FR-004.6 | T022 | receiving |
| AC-FR-005.1 | T054, T055 | activation, imports |
| AC-FR-005.2 | T054, T055 | activation, imports |
| AC-FR-005.3 | T054, T055 | activation, imports |
| AC-FR-006.1 | T004 | core |
| AC-FR-006.2 | T004 | core |
| AC-FR-007.1 | T004 | core |
| AC-FR-007.2 | T004 | core |
| AC-FR-008.1 | T004, T064 | core, history |
| AC-FR-008.2 | T004, T064 | core, history |
| AC-FR-008.3 | T004, T064 | core, history |
| AC-FR-009.1 | T022 | receiving |
| AC-FR-009.2 | T022 | receiving |
| AC-FR-009.3 | T022 | receiving |
| AC-FR-009.4 | T022 | receiving |
| AC-FR-010.1 | T004 | core |
| AC-FR-010.2 | T004 | core |
| AC-FR-010.3 | T004 | core |
| AC-FR-011.1 | T022 | receiving |
| AC-FR-011.2 | T022 | receiving |
| AC-FR-011.3 | T022 | receiving |
| AC-FR-011.4 | T022, T023, T010 | draft round trip |
| AC-FR-012.1 | T022 | receiving |
| AC-FR-012.2 | T022 | receiving |
| AC-FR-012.3 | T022 | receiving |
| AC-FR-013.1 | T022 | receiving |
| AC-FR-013.2 | T022 | receiving |
| AC-FR-013.3 | T022 | receiving |
| AC-FR-013.4 | T022 | receiving |
| AC-FR-014.1 | T044 | supplier |
| AC-FR-014.2 | T044 | supplier |
| AC-FR-014.3 | T044 | supplier |
| AC-FR-014.4 | T044 | supplier |
| AC-FR-015.1 | T044 | supplier |
| AC-FR-015.2 | T044 | supplier |
| AC-FR-015.3 | T044 | supplier |
| AC-FR-016.1 | T028 | checkout |
| AC-FR-016.2 | T028 | checkout |
| AC-FR-016.3 | T028 | checkout |
| AC-FR-017.1 | T028 | checkout |
| AC-FR-017.2 | T028 | checkout |
| AC-FR-017.3 | T028 | checkout |
| AC-FR-017.4 | T028 | checkout |
| AC-FR-017.5 | T028 | checkout |
| AC-FR-017.6 | T028 | checkout |
| AC-FR-017.7 | T028, T043 | checkout, returns |
| AC-FR-018.1 | T028 | checkout |
| AC-FR-018.2 | T028 | checkout |
| AC-FR-018.3 | T028 | checkout |
| AC-FR-018.4 | T028 | checkout |
| AC-FR-018.5 | T028 | checkout |
| AC-FR-019.1 | T028 | checkout |
| AC-FR-019.2 | T028 | checkout |
| AC-FR-019.3 | T028 | checkout |
| AC-FR-019.4 | T028 | checkout |
| AC-FR-020.1 | T028 | checkout |
| AC-FR-020.2 | T028 | checkout |
| AC-FR-020.3 | T028 | checkout |
| AC-FR-020.4 | T028, T008, T007 | commitments |
| AC-FR-021.1 | T028 | checkout |
| AC-FR-021.2 | T028 | checkout |
| AC-FR-021.3 | T028 | checkout |
| AC-FR-021.4 | T028 | checkout |
| AC-FR-021.5 | T028 | checkout |
| AC-FR-021.6 | T028 | checkout |
| AC-FR-021.7 | T028, T043, T044 | deficit links |
| AC-FR-022.1 | T028 | checkout |
| AC-FR-022.2 | T028 | checkout |
| AC-FR-022.3 | T028, T060 | checkout, split |
| AC-FR-023.1 | T029 | offline |
| AC-FR-023.2 | T029 | offline |
| AC-FR-023.3 | T029 | offline |
| AC-FR-023.4 | T029 | offline |
| AC-FR-023.5 | T029 | offline |
| AC-FR-023.6 | T029 | offline |
| AC-FR-024.1 | T043 | returns |
| AC-FR-024.2 | T043 | returns |
| AC-FR-024.3 | T043 | returns |
| AC-FR-024.4 | T043, T044, T010 | preview and post |
| AC-FR-025.1 | T043 | returns |
| AC-FR-025.2 | T043 | returns |
| AC-FR-025.3 | T043 | returns |
| AC-FR-026.1 | T043 | returns |
| AC-FR-026.2 | T043 | returns |
| AC-FR-026.3 | T043 | returns |
| AC-FR-027.1 | T043 | returns |
| AC-FR-027.2 | T043 | returns |
| AC-FR-027.3 | T043 | returns |
| AC-FR-027.4 | T043 | returns |
| AC-FR-027.5 | T043, T044 | settling receipt |
| AC-FR-027.6 | T043, T007 | void race |
| AC-FR-028.1 | T048 | transfers |
| AC-FR-028.2 | T048 | transfers |
| AC-FR-028.3 | T048 | transfers |
| AC-FR-029.1 | T048 | transfers |
| AC-FR-029.2 | T048 | transfers |
| AC-FR-029.3 | T048 | transfers |
| AC-FR-029.4 | T048 | transfers |
| AC-FR-029.5 | T048 | transfers |
| AC-FR-030.1 | T049 | counts |
| AC-FR-030.2 | T049 | counts |
| AC-FR-030.3 | T049 | counts |
| AC-FR-031.1 | T049 | counts |
| AC-FR-031.2 | T049 | counts |
| AC-FR-031.3 | T049 | counts |
| AC-FR-031.4 | T049 | counts |
| AC-FR-032.1 | T049 | counts |
| AC-FR-032.2 | T049 | counts |
| AC-FR-032.3 | T049 | counts |
| AC-FR-033.1 | T022 | receiving |
| AC-FR-033.2 | T022 | receiving |
| AC-FR-033.3 | T022 | receiving |
| AC-FR-033.4 | T022 | receiving |
| AC-FR-034.1 | T059 | recipes |
| AC-FR-034.2 | T059 | recipes |
| AC-FR-034.3 | T059 | recipes |
| AC-FR-035.1 | T059, T060 | recipes, split |
| AC-FR-035.2 | T059, T060 | recipes, split |
| AC-FR-035.3 | T059, T060 | recipes, split |
| AC-FR-035.4 | T059, T060 | recipes, split |
| AC-FR-035.5 | T059, T060 | recipe reopen |
| AC-FR-036.1 | T028 | checkout |
| AC-FR-036.2 | T028 | checkout |
| AC-FR-036.3 | T028 | checkout |
| AC-FR-036.4 | T048 | transfers |
| AC-FR-036.5 | T008, T054, T048 | serial lifecycle |
| AC-FR-037.1 | T039 | warnings |
| AC-FR-037.2 | T039 | warnings |
| AC-FR-037.3 | T039 | warnings |
| AC-FR-038.1 | T039, T040 | warnings, warnings-ui |
| AC-FR-038.2 | T039, T040 | warnings, warnings-ui |
| AC-FR-038.3 | T039, T040 | warnings, warnings-ui |
| AC-FR-038.4 | T039, T040 | warnings, warnings-ui |
| AC-FR-038.5 | T039, T040 | warnings, warnings-ui |
| AC-FR-039.1 | T006, T054 | cutover, activation |
| AC-FR-039.2 | T006, T054 | cutover, activation |
| AC-FR-039.3 | T006, T054 | cutover, activation |
| AC-FR-040.1 | T028, T030, T054 | checkout, checkout-ui, activation |
| AC-FR-040.2 | T028, T030, T054 | checkout, checkout-ui, activation |
| AC-FR-040.3 | T028, T030, T054 | checkout, checkout-ui, activation |
| AC-FR-040.4 | T028, T030, T054 | checkout, checkout-ui, activation |
| AC-FR-040.5 | T022 | receiving |
| AC-FR-041.1 | T006, T054 | cutover, activation |
| AC-FR-041.2 | T006, T054 | cutover, activation |
| AC-FR-041.3 | T006, T054 | cutover, activation |
| AC-FR-041.4 | T006, T054 | legacy parents |
| AC-FR-042.1 | T006, T054 | cutover, activation |
| AC-FR-042.2 | T006, T054 | cutover, activation |
| AC-FR-042.3 | T006, T054 | cutover, activation |
| AC-FR-043.1 | T006, T054 | cutover, activation |
| AC-FR-043.2 | T006, T054 | cutover, activation |
| AC-FR-043.3 | T007 | concurrency |
| AC-FR-043.4 | T006, T007, T004 | exclusive cutover |
| AC-FR-043.5 | T006, T054, T048 | pending states |
| AC-FR-044.1 | T004 | core |
| AC-FR-044.2 | T004 | core |
| AC-FR-044.3 | T004 | core |
| AC-FR-045.1 | T004 | core |
| AC-FR-045.2 | T004, T044 | core, supplier |
| AC-FR-045.3 | T004 | core |
| AC-FR-045.4 | T004, T044 | account mapping |
| AC-FR-045.5 | T004, T022, T044, T048 | valuation parity |
| AC-FR-046.1 | T004 | core |
| AC-FR-046.2 | T004 | core |
| AC-FR-046.3 | T004 | core |
| AC-FR-046.4 | T004 | core |
| AC-FR-047.1 | T005 | scope |
| AC-FR-047.2 | T005 | scope |
| AC-FR-047.3 | T005 | scope |
| AC-FR-048.1 | T005 | scope |
| AC-FR-048.2 | T005 | scope |
| AC-FR-048.3 | T005 | scope |
| AC-FR-048.4 | T005 | scope |
| AC-FR-048.5 | T005 | scope |
| AC-FR-048.6 | T005, T039, T064 | permissions |
| AC-FR-049.1 | T064 | history |
| AC-FR-049.2 | T064 | history |
| AC-FR-049.3 | T064 | history |
| AC-FR-049.4 | T064, T005 | branch history |
| AC-FR-050.1 | T065 | audit |
| AC-FR-050.2 | T065 | audit |
| AC-FR-050.3 | T065 | audit |
| AC-FR-050.4 | T065 | audit |
| AC-FR-050.5 | T065 | ordered replay |
| AC-FR-051.1 | T005, T064 | scope, history |
| AC-FR-051.2 | T005, T064 | scope, history |
| AC-FR-051.3 | T005, T064 | scope, history |
| AC-FR-052.1 | T007 | concurrency |
| AC-FR-052.2 | T007 | concurrency |
| AC-FR-052.3 | T007 | concurrency |
| AC-FR-053.1 | T007 | concurrency |
| AC-FR-053.2 | T007 | concurrency |
| AC-FR-053.3 | T004 | core |
| AC-FR-054.1 | T008, T055 | writers, imports |
| AC-FR-054.2 | T008, T055 | writers, imports |
| AC-FR-054.3 | T008, T009 | writers, guard |
| AC-FR-054.4 | T009 | writer manifests |
| AC-FR-055.1 | T010 | ui |
| AC-FR-055.2 | T010 | ui |
| AC-FR-055.3 | T010 | ui |
| AC-FR-055.4 | T010 | ui |

## Success criteria

| Outcome | Tasks |
|---|---|
| SC-001 | T022, T024–T027 |
| SC-002 | T028, T031–T034 |
| SC-003 | T028, T029, T059 |
| SC-004 | T028, T030, T031, T037, T054 |
| SC-005 | T004, T008, T019, T020 |
| SC-006 | T039–T042 |
| SC-007 | T043–T046 |
| SC-008 | T004, T020, T043, T044, T048 |
| SC-009 | T006, T017, T054–T057 |
| SC-010 | T008, T009, T069 |
| SC-011 | T007, T018, T070 |
| SC-012 | T005, T039, T064–T067 |
| SC-013 | T010, T027, T070 |
| SC-014 | T010, T030, T037, T070 |
| SC-015 | T010, T070 |
