# Tasks: Order-to-kitchen integrity (station 5.0)

**Input**: Design documents from `specs/002-order-to-kitchen-integrity/`

**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md), [data-model.md](data-model.md), [contracts/](contracts/), [quickstart.md](quickstart.md), [constitution.md](../../.specify/memory/constitution.md)

**Delivery**: Three ordered heavy PRs. The PM merges each independently.

**Implementation hold**: Start implementation only after the owner answers K1, K2 and K3 in [Complexity Tracking](plan.md#complexity-tracking). Repeat `/speckit-analyze` against the resolved artifacts.

**Tests**: Mandatory under Constitution III. Write and run each regression before its corresponding implementation. Record the original failure and subsequent passing result.

## Format and execution rules

- `[P]` identifies tasks that can run concurrently after their prerequisites are satisfied, with separate files and no unresolved dependencies.
- `[US1]` through `[US7]` identify the user stories in [spec.md](spec.md).
- Paths are relative to the repository root. New files are identified by their creation tasks.
- Task IDs remain stable across revisions. Execute tasks in phase order.
- T089–T091, T099, T111, T114 and T147 belong to PR 1.
- T019 covers migration lifecycle verification. It requires no edit to the privileged tenant-deletion operation.
- T167–T175 are inserted into their implementing phases.
- T176 captures the complete executable B1–B7 baseline before shared production changes. T003 records observations only.
- Every database behaviour test uses a `*.pglite.test.ts` file beginning with `/** @jest-environment node */`. Use real migrated tables, `createMigratedPglite`, `pgliteAsPool`, restricted tenant roles and actual handlers.
- Under K2, real-concurrency tests alone use dedicated `*.pg.test.ts` files against disposable local PostgreSQL. Follow `src/lib/pos/__tests__/shift-cash-concurrency.pg.test.ts`. Never use a shared or production database.
- Every tenant-data change requires two-tenant coverage, separate authorized and unauthorized branches, explicit tenant predicates, reference validation and concealment checks. Mock only authentication and external effects where necessary.
- Run failing tests before changing their corresponding production code. Record all affected regression failures before a shared fix.
- Keep independently authored later-slice regression evidence against the unchanged baseline. Integrate those tests with their implementing PR. Never weaken or skip an existing test to pass an intermediate gate.
- Under K1, use exact GCC money through `@/lib/money`, decimal text, bigint minor units and half-up rounding per line. Preserve numeric storage at scale 3. Respect the supported currency's minor-unit scale.
- For every frontend task, follow `.agents/skills/ui-sdk/SKILL.md` and `node_modules/@ui-sdk/react/docs/llms.txt`. Consult relevant component documentation, `core.md` and `rendering.md` for new compositions. Preserve existing props and exports.
- Every changed phone table retains all columns, uses a smaller font than larger screens and scrolls inside its own container. Never replace a table with cards.
- Follow [PIPELINE.md](../../docs/pospay/PIPELINE.md) for focused briefs, independent test authorship and implementation routing. The lead reviews the diff, runs gates and commits. Implementers never commit or push.
- Record all four guard lenses and independent heavy-review evidence for every PR.
- Use disposable local fixtures only. No production writes, deployment changes, manual production migration or historical cleanup.

---

## PR 1 — B1–B3, submission and settlement integrity

**Gate and dependencies**: Reuse station 1.10. Require the actual merged B9 writer, drawer tracked-product stock and GL parity fix (a), its passing POS-versus-drawer comparison and linked-sale tip recovery fix (b) before integrating station changes. The inspected cash-only implementation is not the integration base.

Obtain the PM-assigned migration number at PR time. Coordinate shared payment and cart files with their owners.

Both settlement integrations, exact restaurant money, Q1 visibility, cancellation withdrawals, paid guards, failed-send rollback, individual preparation protection, snapshot persistence, legacy sale replay and event authorization are mandatory in PR 1.

### Phase 1: Setup

**Purpose**: Establish the integration base, payments evidence, regression fixtures and original B1–B7 failures before shared production implementation.

- [ ] T001 Confirm the owner's K1–K3 decisions and repeated analysis. Inspect the merged B9 transaction boundaries, tender contract, opening locks, permissions, drawer stock and GL fix and linked-tip recovery in `src/app/api/sales/route.ts`, `src/app/api/restaurant-orders/[id]/route.ts` and `src/lib/pos/open-shift.ts`. Apply `specs/002-order-to-kitchen-integrity/contracts/settlement-and-reporting.md`. Hold implementation while the constitutional decisions are unresolved. Hold PR 1 integration while the required payments base is unavailable.
- [ ] T002 Prepare isolated two-tenant A1/A2/B fixtures from `specs/002-order-to-kitchen-integrity/quickstart.md` using `src/app/api/__tests__/restaurant-order-sale-link.pglite.test.ts` and `src/lib/db/test-support/replay-migrations.ts`. Include independent cashier openings, an authorized actor without an opening and an actor with openings in different branches.
- [ ] T003 [P] Record pre-change B1–B7 observations, detached Hold/Recall, menu repricing, floating restaurant discount allocation, client tax persistence and mixed-line ambiguity from `docs/pospay/RESTAURANT_PILOT_READINESS.md` and `specs/002-order-to-kitchen-integrity/quickstart.md` in the implementation briefs. This task records observations only.
- [ ] T004 [P] Create new test file `e2e/tests/ui-workflows/09-order-to-kitchen.spec.ts` using `e2e/tests/ui-workflows/ui-helpers.ts`. Prepare separate cashier, kitchen and unauthorized contexts, both languages, all four widths, table font and overflow assertions, confirmation-to-display timing and a verified disposable local target. Run `npx playwright test --list --project=ui-workflows` and confirm the filename and expected tests appear.
- [ ] T089 Verify the payments lead's merged fixes and passing comparison against `src/app/api/sales/route.ts`, `src/app/api/restaurant-orders/[id]/route.ts` and `specs/002-order-to-kitchen-integrity/quickstart.md` section 13. Require drawer tender, tracked product stock, recipe stock, customer balance and balanced GL parity. Require corrected linked-tip recovery under inclusive tax, mixed tax and loyalty redemption. Stop PR 1 integration if either fix or the passing comparison is missing.
- [ ] T090 Create new test file `src/app/api/__tests__/order-to-kitchen-parity.pglite.test.ts` for equivalent restaurant fixtures. Compare normalized sales, accepted lines, discount allocation, tax, tenders, opening attribution, expected cash, product stock, recipe stock, customer balances and balanced GL effects. Verify the recovered KWD 0.100 tip on the inclusive-tax example, mixed taxes and loyalty combinations. Run against the payments base before integration and repeat after T075–T077.
- [ ] T176 After T002–T004 and T089, capture executable B1–B7 regressions against the unchanged integration base. Create new baseline test file `e2e/tests/ui-workflows/11-order-to-kitchen-baseline.spec.ts` in the independent regression-authoring checkout. Exercise B1 premature kitchen creation and toast-only send, B2 all-type persistence, B3 KWD 4.750 versus 4.500, B4 abandonment and stale terminal work, B5 false bulk success, B6 missing card and receipt details and B7 occupied-table reopening. Verify Playwright discovery and run every case. Record the original failing assertions and base revision. Preserve equivalent assertions for T026, T028, T039–T041, T047, T062, T092, T094, T123, T126, T147–T149 in their implementing suites. Keep the independent baseline evidence outside the intermediate production PRs. Complete this before any shared production edit, including T014–T024.

**Checkpoint**: The owner decisions and financial prerequisites are recorded. All seven original defects have executable failure evidence. T003 alone cannot satisfy this checkpoint.

### Phase 2: Foundational — persistence, isolation and shared operations

**Purpose**: Establish database integrity, tenant boundaries, exact accepted-bill calculation and transaction infrastructure.

#### Tests first

- [ ] T005 Create new test file `src/lib/db/__tests__/order-to-kitchen-replay.pglite.test.ts` with failing predecessor cutoff, transactional pending replay, injected statement failure and unchanged default full-replay tests.
- [ ] T006 Extend `src/lib/db/test-support/replay-migrations.ts` with a test-only journal cutoff and transactional pending replay. Preserve the full-replay interface. Verify T005.
- [ ] T007 [P] Create new test file `src/lib/db/__tests__/order-to-kitchen-migration.pglite.test.ts` covering both tenants, valid and edited legacy allocations, nullable historical quantities and batch numbers, empty kitchen headers, empty unassigned restaurant orders, occupied-table linkage, ownership cascades, table-pointer nulling, deferred financial references, repeat-safe predicates, constraints, indexes, RLS and full replay.
- [ ] T008 [P] Create new test file `src/lib/db/__tests__/order-to-kitchen-migration-rollback.pglite.test.ts` for ambiguous ownership, assigned empty legacy orders blocking safe uniqueness, duplicate allocations, mismatched ancestry, contradictory sale links and late migration failure. Assert complete rollback of schema and both tenants' business data.
- [ ] T009 [P] Create new test file `src/lib/billing/__tests__/delete-tenant-restaurant.pglite.test.ts` exercising unchanged `cascadeDeleteTenant` with an occupied table, linked completed sale, sale items, performers, price activity, submitted work, withdrawals and notices. Verify the second tenant, billing safeguards, dependency deletion and committed financial referential integrity. Include a standalone parent deletion that must fail while a financial reference survives.
- [ ] T010 [P] Create new test file `src/app/api/__tests__/order-to-kitchen-isolation.pglite.test.ts` for foreign item, tax template, template child, account, modifier group, modifier association, staff, opening, register, warehouse, balance, sale and reconciliation references.
- [ ] T011 [P] Create new test file `src/lib/pos/__tests__/restaurant-bill.pglite.test.ts` for GCC precision, half-up rounding, inclusive, exclusive and exempt taxes, discounts, tips, overrides, modifier-inclusive pricing, performer shares and rejection of inconsistent submitted amounts.
- [ ] T012 [P] Create new test file `src/app/api/__tests__/order-to-kitchen-commands.pglite.test.ts` for authenticated reservations, exact resource and request hashes, revoked membership, branch-aware replay, strict timestamp equality, future versions, monotonic millisecond versions, rollback and deferred effects.
- [ ] T013 [P] Extend `src/__tests__/branch-scope-ratchet.test.ts` and `src/app/api/__tests__/branch-scope-child-writes.pglite.test.ts` with failing coverage for the audit table, new handlers, mismatched parent-child references and concealed resources.
- [ ] T171 [P] Create new test file `src/lib/money/__tests__/allocate-discount.test.ts`. Import `allocateDiscount` from `@/lib/money`. Write and run failing unit tests for largest-remainder distribution, deterministic input-order ties, zero discount, discount equal to total, zero-valued lines, all-zero lines, invalid excessive discounts, KWD at three decimals and AED at two decimals. Verify exact sum preservation and output order. Record the failure before T168.
- [ ] T172 [P] Create new test files `src/lib/utils/__tests__/tax-exact.test.ts` and `src/lib/utils/__tests__/tax-exact.pglite.test.ts`. Establish failing exact-text result tests for `src/lib/utils/tax-template.ts` and `src/lib/utils/tax-recalculate.ts`. Cover line bases, component amounts, aggregation, exclusive tax, document totals, mixed inclusion flags, exemptions, zero inputs, half-up boundaries, tenant-qualified templates and the unchanged public numeric caller behaviour. Record the failure before T173.
- [ ] T167 [P] Create new test file `src/app/api/__tests__/order-to-kitchen-exact-money.pglite.test.ts`. Reproduce incorrect restaurant money behaviour before the fix. Cover one-fils discrepancies, largest-remainder allocation, reordered inputs, excessive discounts, mixed tax, exemption, manipulated client tax and discount values and equal-grand-total substitutions through both settlement writers.

#### Implementation

- [ ] T014 Define the order, table and billable-line constraints in `src/lib/db/schema.ts` following [data-model.md — Restaurant order](data-model.md#restaurant-order), [Restaurant table](data-model.md#restaurant-table) and [Restaurant order line](data-model.md#restaurant-order-line). Cover `restaurant_orders.discount_type`, `restaurant_orders.discount_value`, `restaurant_orders.discount_amount`, `restaurant_orders.discount_reason`, `restaurant_orders.tenant_id`, `restaurant_orders.branch_id`, `restaurant_orders.table_id`, `restaurant_orders.status`, `restaurant_orders.sale_id`, `restaurant_orders.updated_at`, `restaurant_tables.current_order_id`, `restaurant_tables.occupied_at`, `restaurant_order_items.id`, `restaurant_order_items.tenant_id`, `restaurant_order_items.order_id`, `restaurant_order_items.quantity`, `restaurant_order_items.unit_price`, `restaurant_order_items.modifiers`, `restaurant_order_items.notes`, `restaurant_order_items.status` and `restaurant_order_items.performers`. Include the partial unique running-table assignment index.
- [ ] T015 Extend `src/lib/db/schema.ts` with plural `restaurantOrdersRelations.kitchenOrders`, tenant-qualified relationships and indexes following [data-model.md — Kitchen batch](data-model.md#kitchen-batch) and [Kitchen line](data-model.md#kitchen-line). Cover `kitchen_orders.id`, `kitchen_orders.tenant_id`, `kitchen_orders.restaurant_order_id`, `kitchen_orders.batch_no`, `kitchen_orders.status`, `kitchen_orders.left_screen_at`, `kitchen_orders.created_at`, `kitchen_orders.updated_at`, `kitchen_order_items.id`, `kitchen_order_items.tenant_id`, `kitchen_order_items.kitchen_order_id`, `kitchen_order_items.restaurant_order_item_id`, `kitchen_order_items.submitted_quantity`, `kitchen_order_items.legacy_baseline_quantity` and `kitchen_order_items.status`. Add the tenant-qualified update-time reconciliation index.
- [ ] T016 Define `restaurant_order_item_voids` in `src/lib/db/schema.ts` using [data-model.md — Sent-item retraction](data-model.md#sent-item-retraction). Cover `restaurant_order_item_voids.id`, `restaurant_order_item_voids.tenant_id`, `restaurant_order_item_voids.branch_id`, `restaurant_order_item_voids.correction_id`, `restaurant_order_item_voids.restaurant_order_id`, `restaurant_order_item_voids.restaurant_order_item_id`, `restaurant_order_item_voids.kitchen_order_item_id`, `restaurant_order_item_voids.quantity`, `restaurant_order_item_voids.unit_price`, `restaurant_order_item_voids.value`, `restaurant_order_item_voids.reason`, `restaurant_order_item_voids.voided_by`, `restaurant_order_item_voids.voided_at`, `restaurant_order_item_voids.pos_opening_entry_id`, `restaurant_order_item_voids.acknowledged_by` and `restaurant_order_item_voids.acknowledged_at`. Include the ownership cascades and reporting indexes.
- [ ] T017 Add settlement snapshots and the partial non-void, non-return uniqueness constraint in `src/lib/db/schema.ts` according to [data-model.md — Sale association](data-model.md#sale-association) and [Service snapshots](data-model.md#service-snapshots). Cover `sales.tenant_id` with `sales.restaurant_order_id`, `sales.restaurant_order_no`, `sales.restaurant_order_type`, `sales.restaurant_table_name`, `sales.restaurant_server_name`, `sale_items.restaurant_order_item_id`, `sale_items.restaurant_modifiers` and `sale_items.restaurant_notes`. Preserve financial ownership.
- [ ] T018 Create one migration, `drizzle/NNNN_restaurant_kitchen_integrity.sql` using the next free number, assigned by the PM, and a contiguous `drizzle/meta/_journal.json` entry with a strictly later `when`. Implement T014–T017 and [data-model.md — Migration boundaries](data-model.md#migration-boundaries). Validate ancestry and existing assignments. Limit data changes to provable linkage. Preserve historical visibility and nullable legacy quantities. Reject ambiguity. Omit embedded `BEGIN` and `COMMIT`.
- [ ] T019 Implement and verify [data-model.md — Foreign-key deletion actions](data-model.md#foreign-key-deletion-actions) in `drizzle/NNNN_restaurant_kitchen_integrity.sql` and `src/lib/db/schema.ts`. Use tenant-qualified `ON DELETE CASCADE` for new owned restaurant and kitchen references. Replace the existing `restaurant_tables.current_order_id` reference with `ON DELETE SET NULL` for the pointer only. Make reverse financial references transaction-safe without cascading financial deletion. Verify actual FK actions, T007–T009, rollback and the unchanged `cascadeDeleteTenant` sequence. Do not edit `src/lib/billing/delete-tenant.ts`.
- [ ] T020 [P] Qualify tax and modifier reads in `src/lib/utils/tax-template-resolver.ts`, `src/lib/utils/tax-recalculate.ts` and `src/lib/pos/profile-rules.ts`. Pass tenant identity through `src/app/api/work-orders/[id]/parts/route.ts` and `src/app/api/work-orders/[id]/services/route.ts` without changing their calculation policies.
- [ ] T021 [P] Qualify opening headers and every nested tenant-owned read in `src/app/api/pos-opening-entries/[id]/route.ts`. Preserve `visibleRow` and the existing detail audience. Verify T010.
- [ ] T022 [P] Register the audit table and new restaurant and kitchen handlers in `src/lib/branches/scope-coverage.ts`. Reuse `src/lib/db/tenant-context.ts`, `src/lib/db/with-auth-tenant.ts` and `src/lib/branches/scope.ts`. Preserve company-only table discovery.
- [ ] T168 After T171 fails, implement `allocateDiscount(lineTotals, discount, currency)` in `src/lib/money/money.ts`. Export it through `src/lib/money/index.ts` for `@/lib/money`. Build it on `allocate(discount, lineTotals, currency)`. Return exact shares in input order. Validate bounds and handle zero and full discounts at the currency's scale. Keep tax and restaurant logic outside the helper. Verify T171 before T023. Leave retail adoption to payments.
- [ ] T173 After T172 and T020, extend `src/lib/utils/tax-template.ts` and `src/lib/utils/tax-recalculate.ts` with the exact-text result path defined in [data-model.md — Tax and payable amount](data-model.md#tax-and-payable-amount). Preserve exact monetary operands, line amounts, component amounts, exclusive totals, aggregated breakdowns and document totals. Reuse existing tax logic. Preserve existing numeric callers' response shapes and behaviour. Verify T172 before T023.
- [ ] T023 After T168 and T173 pass, create `src/lib/pos/restaurant-bill.ts` for the accepted bill and exact settlement projection. Apply [data-model.md — Restaurant order line](data-model.md#restaurant-order-line), [Restaurant order](data-model.md#restaurant-order) and [Exact restaurant financial projection](data-model.md#exact-restaurant-financial-projection) to `restaurant_order_items.item_id`, `restaurant_order_items.item_name`, `restaurant_order_items.unit_price`, `restaurant_order_items.modifiers`, `restaurant_order_items.performers`, `restaurant_orders.subtotal`, `restaurant_orders.discount_amount`, `restaurant_orders.tax_amount`, `restaurant_orders.tax_breakdown`, `restaurant_orders.tip_amount`, `restaurant_orders.delivery_fee` and `restaurant_orders.total`. Sort eligible lines by stable identity. Call `allocateDiscount`, subtract its shares and call the exact-text tax path. Reuse `src/lib/utils/money-values.ts`, `src/lib/pos/cart-money.ts`, profile rules, `src/lib/sales/performers.ts` and `src/lib/branches/staff.ts`.
- [ ] T024 Establish shared scoped order locking, exact version comparison, monotonic version advancement and transaction-bound command handling in `src/lib/pos/restaurant-bill.ts`. Reuse `src/lib/idempotency/server.ts`, `src/lib/branches/operations.ts` and `src/lib/effects/scope.ts`. Resolve authorized replay before stale checks. Preserve opening-first lock ordering.
- [ ] T025 Update affected fixture requests and assertions in `src/app/api/__tests__/restaurant-order-sale-link.pglite.test.ts`, `src/app/api/__tests__/qa-shift-restaurant-order.pglite.test.ts`, `src/app/api/__tests__/money-jsonb.pglite.test.ts`, `src/app/api/__tests__/branch-round1-fixes.pglite.test.ts`, `src/app/api/__tests__/branch-scope-stock-oracle.pglite.test.ts`, `src/app/api/__tests__/branch-scope-strict-404.pglite.test.ts` and `src/app/api/__tests__/branch-scope-round2-regressions.pglite.test.ts` for first-line creation, versions and plural batches. Preserve original money, authorization, stock and replay invariants.

**Checkpoint**: Migration replay, rollback, unchanged tenant deletion, shared allocation, exact-text tax results, isolated pricing and the restaurant bill caller are verified. Complete both settlement cases from T167 in Phase 6.

### Phase 3: US1 — Send a dine-in order in batches (P1)

**Goal**: Persist a bill without starting preparation. Send all outstanding quantities exactly once per accepted batch.

**Independent test**: Verify first-line persistence, full submission, an empty-send no-op and a second independent batch using an authorized assigned-order fixture. Complete the interactive occupied-table demonstration after Phase 4 supplies first-item claim.

#### Tests first

- [ ] T026 [P] [US1] Create new test file `src/app/api/__tests__/order-to-kitchen-submission.pglite.test.ts`. Preserve T176's B1 failure. Assert zero kitchen work during creation and addition, one numbered batch per non-empty send, immutable allocation identities, empty-send semantics and preserved earlier preparation.
- [ ] T027 [P] [US1] Create new test file `src/app/api/__tests__/order-to-kitchen-submission-retry.pglite.test.ts` for double taps, competing keys, replay, response loss, stale versions, partial insertion failure and deferred publication. Assert exactly one persisted batch and at most one creation broadcast per batch. Require one publication on the ordinary path. Simulate interruption after commit and before publication. Verify zero publications and no additional broadcast on replay.
- [ ] T028 [P] [US1] Create new test file `src/app/c/[slug]/pos/__tests__/order-to-kitchen-send.test.tsx` for T176's toast-only Send regression, real requests, initial save failure, rapid additions, pending-action protection, confirmed quantities, empty sends and malformed or rejected responses.
- [ ] T029 [P] [US1] Extend `src/components/pos/__tests__/CartPanel.test.tsx` and `src/components/restaurant/__tests__/restaurant-i18n.test.tsx` with failing assertions for sent and held quantities, stable identities, pending changes, visible errors, translated controls and keyboard operation.
- [ ] T099 [P] [US1] Extend `src/app/api/__tests__/ws-scope.pglite.test.ts`, `src/lib/websocket/__tests__/branch-delivery.test.ts` and `src/lib/websocket/__tests__/company-only-delivery.test.ts` with failing authorization tests for restaurant, kitchen and table events. Cover tenant, branch, action permission, revoked membership, permission loss and branch loss on WebSocket and SSE. Require zero unauthorized identities, instructions or paid-state delivery.

#### Implementation

- [ ] T030 [US1] Extend `src/lib/validation/schemas/restaurant.ts` and use `src/lib/validation/helpers.ts` to validate non-empty creation, stable references, positive initial quantities, exact prices, performer assignments, `expectedUpdatedAt` and a send request without client-selected allocations.
- [ ] T031 [US1] Update `src/app/api/restaurant-orders/route.ts` and `src/app/api/restaurant-orders/[id]/items/route.ts` to save the bill and initial lines atomically without kitchen writes. Retain existing opening lookup and `resolveBranch` route logic. Check branch access and pass the resolved branch to the typed `restaurantOrderInsert` helper. Validate references and use the shared calculation.
- [ ] T032 [US1] Create `src/lib/pos/restaurant-kitchen.ts` for transaction-bound allocation reads, legacy baselines, outstanding quantity and numbered batch creation. Apply [data-model.md — Kitchen batch](data-model.md#kitchen-batch) and [Kitchen line](data-model.md#kitchen-line) to `restaurant_order_items.id`, `restaurant_order_items.quantity`, `kitchen_orders.batch_no`, `kitchen_orders.updated_at`, `kitchen_order_items.id`, `kitchen_order_items.submitted_quantity`, `kitchen_order_items.legacy_baseline_quantity` and `kitchen_order_items.status`. Start new allocations pending.
- [ ] T033 [US1] Create `src/app/api/restaurant-orders/[id]/send/route.ts` with `manageRestaurantOrders`, station 1.10 reservation, locked exact version, full outstanding submission and confirmed `{ order, batch, sentQuantity }` response. Return a successful null batch for zero outstanding work.
- [ ] T034 [US1] Update `src/app/api/restaurant-orders/route.ts`, `src/app/api/restaurant-orders/[id]/route.ts` and `src/app/api/restaurant-orders/[id]/items/route.ts` to return authorized plural batches, positive billable lines, stable `restaurant_order_items.id`, accepted prices, sent, unsent and voided quantities, totals and version.
- [ ] T035 [US1] Implement current tenant, membership, branch and action authorization before delivery in `src/lib/websocket/events.ts`, `src/lib/websocket/server.ts` and `server.ts`. Publish committed changes through `src/lib/websocket/broadcast.ts` and `src/lib/effects/scope.ts`. Verify T099 before exposing new payloads. Schedule at most one branch-scoped creation per committed batch. Publish none for saves, empty sends, failures or replays. Verify T027's interrupted-publication case.
- [ ] T036 [US1] Replace toast-only `handleSendToKitchen` and unchecked addition flow in `src/app/c/[slug]/pos/page.tsx`. Persist the first addition, serialize later additions, retain confirmed state on failure and use `restaurantOrderItemId` separately from `cartLineId` in `src/components/pos/types.ts`.
- [ ] T037 [US1] Convert touched controls in `src/components/pos/CartPanel.tsx` and `src/components/restaurant/OrderDetailDrawer.tsx` to ui-sdk. Display confirmed quantities, pending changes, empty-send feedback and visible errors. Preserve complete smaller-font phone tables with internal scrolling.
- [ ] T038 [P] [US1] Add matching submission, quantity and save-state messages in `messages/ar/restaurant.json`, `messages/en/restaurant.json`, `messages/ar/pos.json` and `messages/en/pos.json`.

**Checkpoint**: Explicit submission, producer limits and authorized delivery work against assigned-order fixtures. The complete interactive dine-in MVP follows Phase 4.

### Phase 4: US2 — Send takeaway, delivery and pre-table orders (P1)

**Goal**: Persist every service type from the first confirmed addition. Attach and edit an existing bill safely.

**Independent test**: Create takeaway at KWD 3.500, delivery without optional details and pre-table dine-in at KWD 2.250. Assign T1 to the existing dine-in order. Verify unchanged lines and one correct submission per order.

#### Tests first

- [ ] T039 [P] [US2] Create new test file `src/app/api/__tests__/order-to-kitchen-service-types.pglite.test.ts`. Preserve T176's B2 failure. Cover all service types, optional delivery details, pre-table persistence, assignment, pre-send type changes, missing-table refusal on send, close and payment, and immutable type and table after first submission.
- [ ] T040 [P] [US2] Create new test file `src/app/api/__tests__/order-to-kitchen-table-claim.pglite.test.ts`. Preserve T176's abandoned-selection B4 failure. Cover available and reserved first-item claims, unavailable and inactive tables, competing ownership, transaction and counter rollback, server inheritance, matching-pointer release and company-only assignment. Test `reserved` with a current pending or confirmed reservation and `available` otherwise. Include inactive, foreign and other-date reservations. Test administrative status changes, deactivation refusal and permitted layout edits while occupied.
- [ ] T041 [P] [US2] Create new test files `src/app/c/[slug]/pos/__tests__/order-to-kitchen-service-types.test.tsx` and `src/components/restaurant/__tests__/order-creation.test.tsx` for pre-table entry, type switching, reserved selection, failed assignment, preserved input and initial item collection in Orders and waitstaff.
- [ ] T169 [P] [US2] Create new test files `src/app/api/__tests__/order-to-kitchen-header-edits.pglite.test.ts` and `src/app/c/[slug]/pos/__tests__/order-to-kitchen-header-edits.test.tsx`. Cover confirmed customer assignment and clearing, exemption changes, tips, fixed and percentage discounts, reasons, delivery address, phone, notes and fee. Verify exact recalculation, authorized scope, stale rejection, replay and UI rollback after save failure.

#### Implementation

- [ ] T042 [US2] Update creation and header-edit schemas in `src/lib/validation/schemas/restaurant.ts`. Permit unassigned dine-in and optional delivery details. Reject inapplicable table references. Support explicit permitted clearing and action-specific table requirements.
- [ ] T043 [US2] After T040, implement transactional company-authorized claim, attachment and conditional release in `src/lib/pos/restaurant-bill.ts`, `src/app/api/restaurant-orders/route.ts` and `src/app/api/restaurant-orders/[id]/route.ts`. Apply [data-model.md — Restaurant table](data-model.md#restaurant-table) and [Restaurant order](data-model.md#restaurant-order) to `restaurant_tables.tenant_id`, `restaurant_tables.id`, `restaurant_tables.status`, `restaurant_tables.is_active`, `restaurant_tables.current_order_id`, `restaurant_tables.occupied_at`, `restaurant_tables.server_id`, `restaurant_orders.order_type`, `restaurant_orders.table_id`, `restaurant_orders.server_id`, `reservations.tenant_id`, `reservations.table_id`, `reservations.reservation_date` and `reservations.status`. Lock tables in stable order. Claim available and reserved tables on first saved work. Apply FR-035a on release. Protect occupied tables in `src/app/api/restaurant-tables/[id]/route.ts` against conflicting status changes and deactivation.
- [ ] T044 [US2] Replace selection-time creation in `handleTableSelect` and `ensureRestaurantOrder` in `src/app/c/[slug]/pos/page.tsx`. Preserve pre-table line IDs, handle disputed ownership without losing input and prevent service-type changes after submission.
- [ ] T045 [US2] Convert touched controls in `src/components/pos/TableSelector.tsx`, `src/components/pos/OrderTypeSelector.tsx`, `src/app/c/[slug]/restaurant/orders/page.tsx` and `src/app/c/[slug]/restaurant/waitstaff/page.tsx` to ui-sdk. Obtain an initial billable item before creation. Use confirmed versions. Keep complete smaller-font phone tables with internal scrolling.
- [ ] T170 [US2] Implement validated customer, tip, discount and delivery-detail PUT in `src/app/api/restaurant-orders/[id]/route.ts` using `src/lib/pos/restaurant-bill.ts`. Synchronize confirmed header fields, recalculated totals and versions in `src/app/c/[slug]/pos/page.tsx`, `src/components/pos/CartPanel.tsx`, `src/components/pos/POSPaymentModal.tsx` and `src/components/restaurant/OrderDetailDrawer.tsx`. Preserve Q6 fee treatment. Verify T169.
- [ ] T046 [P] [US2] Add paired service-type, header-edit, assignment, discount, conflict and missing-table messages in `messages/ar/restaurant.json`, `messages/en/restaurant.json`, `messages/ar/pos.json` and `messages/en/pos.json`.

**Checkpoint**: All service types and supported header changes persist before settlement. Selection alone creates no occupancy. Table ownership remains exclusive. Release respects current active reservations.

**Interactive MVP checkpoint**: Demonstrate US1 and US2 together. Select T7, save four held units, send all four, perform an empty send, add two more units and send the second batch. Verify independent kitchen work and one running bill.

### Phase 5: US3 — Correct quantities and retract sent items (P1)

**Goal**: Keep cart, confirmed bill and kitchen allocations consistent through corrections.

**Independent test**: Send the KWD 4.750 dinner bill. Remove one Karak Tea with a listed reason. Verify KWD 4.500 in the confirmed cart and order, one KWD 0.250 withdrawal and one remaining tea.

#### Tests first

- [ ] T047 [P] [US3] Create new test file `src/app/api/__tests__/order-to-kitchen-corrections.pglite.test.ts`. Preserve T176's B3 incorrect KWD 4.750 amount. Assert KWD 4.500 after correction, held-only removal, increases, held-first reductions, newest-first allocation, submitted removal and final-item termination. Compare DELETE and PUT quantity zero for held-only, submitted and mixed bills.
- [ ] T048 [P] [US3] Create new test file `src/app/api/__tests__/order-to-kitchen-replacements.pglite.test.ts`. Build a mixed line by adding two burgers, sending all two and adding three more. Replace one submitted portion using `affectedQuantity` and `affectedSentQuantity`. Verify KWD 14.750 total, KWD 3.000 withdrawal, identity preservation, held-only splits, note-only pricing, inherited performers, invalid selection, rollback and replay.
- [ ] T049 [P] [US3] Create new test file `src/app/api/__tests__/order-to-kitchen-void-audit.pglite.test.ts` for Q2, Q4, Q5 and FR-050b. Cover permission separation, listed reasons, fallback, rejected free text, actual actor, bill-branch opening selection, multiple openings, no matching opening, served history and paid refusal. Write and run a failing submitted-line change from KWD 3.000 to KWD 3.250. Require actual user, old price, new price and post-lock confirmation time in `activity_logs`. Verify delayed transactions, no withdrawal from a price-only edit, a subsequent KWD 3.250 withdrawal, audit rollback, unauthorized refusal and replay without duplicate evidence.
- [ ] T050 [P] [US3] Create new test file `src/app/api/__tests__/order-to-kitchen-retractions.pglite.test.ts` for independent outstanding notices, original instructions, partial and full withdrawals, cancellation and departure survival, conditional acknowledgement, actor preservation, replay and unauthorized access.
- [ ] T051 [P] [US3] Create new test files `src/components/restaurant/__tests__/order-corrections.test.tsx` and `src/app/c/[slug]/restaurant/kitchen/__tests__/retractions.test.tsx` for targeted quantity selection, listed reasons, confirmed totals, failed saves, distinct notices, acknowledgement and reload.
- [ ] T052 [P] [US3] Create new test file `src/app/api/__tests__/order-to-kitchen-zero-lines.pglite.test.ts` for retained zero-quantity history, billable projections, recipe consumption, sale contents and `getMenuPerformance` distinct order counts. Verify removal equivalence under replay and permission refusal.
- [ ] T174 [P] [US6] Create new test file `src/app/api/__tests__/order-to-kitchen-individual.pglite.test.ts` and extend `src/app/c/[slug]/restaurant/kitchen/__tests__/kitchen-i18n.test.tsx` with failing PR 1 individual preparation tests. Require `expectedStatus` and `expectedRemainingQuantity`. Reject status-only, exhausted and departed updates. Withdraw one of two displayed portions and require 409 with fresh one-portion state. Verify no propagation to the restaurant line or sibling allocations. Cover mixed aggregate status and terminal history. Record failures before T175.

#### Implementation

- [ ] T053 [US3] Extend `src/lib/validation/schemas/restaurant.ts` and use `src/lib/validation/helpers.ts` for item PUT and DELETE bodies, explicit clearing, affected quantities, notes, modifier selections, price changes, performer assignments and listed cancellation reasons. Permit absolute quantity zero as removal. Reject negative quantity, ambiguous instruction changes and financial-route preparation status changes.
- [ ] T054 [US3] Implement deterministic withdrawal allocation and targeted replacement in `src/lib/pos/restaurant-kitchen.ts`. Apply [data-model.md — Quantity equations](data-model.md#quantity-equations) and [Instruction replacement](data-model.md#instruction-replacement). Freeze applicable legacy baselines before mutation. Preserve submitted instructions, stable `restaurant_order_items.id` and served history. Keep `restaurant_order_items.status` limited to legacy presentation. Preserve remaining preparation status and cancel fully withdrawn nonterminal work.
- [ ] T055 [US3] Enforce `manageRestaurantOrders` and active tenant-specific `sales_order` reasons in `src/lib/pos/restaurant-kitchen.ts` and `src/app/api/cancellation-reasons/route.ts`. Reuse the built-in fallback. Apply [data-model.md — Shift and daily membership](data-model.md#shift-and-daily-membership). Resolve `findOpenShiftOfCashier(tx, tenantId, actorUserId, billBranchId)` before locking the order and recheck its branch. Stamp only a matching opening or null. Snapshot the accepted `restaurant_order_items.unit_price` at withdrawal, including an authorized earlier change. Calculate immutable values using `mulMoney`.
- [ ] T056 [US3] After T049, replace duplicated recalculation, kitchen-status propagation and destructive deletion in `src/app/api/restaurant-orders/[id]/items/[itemId]/route.ts`. Use one removal operation for DELETE and quantity-zero PUT. Apply [data-model.md — Submitted-line price audit](data-model.md#submitted-line-price-audit) to `activity_logs.tenant_id`, `activity_logs.user_id`, `activity_logs.action`, `activity_logs.entity_type`, `activity_logs.entity_id`, `activity_logs.metadata` and `activity_logs.created_at`. Use `logActivityTx` in `src/lib/utils/activity-log.ts`. Supply the explicit post-lock database confirmation time. Record `update`, `restaurant_order_item`, the stable line UUID, order ID and exact old and new prices. Preserve existing callers. Roll back on audit failure. Terminate empty bills without payment and apply T043 release.
- [ ] T175 [US6] After T174, protect `src/app/api/kitchen-orders/[id]/items/[itemId]/route.ts`, `src/lib/validation/schemas/restaurant.ts`, `src/lib/pos/restaurant-kitchen.ts` and `src/app/c/[slug]/restaurant/kitchen/page.tsx`. Apply [data-model.md — Preparation transitions and visibility](data-model.md#preparation-transitions-and-visibility) and [Aggregate status](data-model.md#aggregate-status). Require both individual expectations. Lock parent, ticket and allocation. Refuse stale, withdrawn and departed work. Return fresh authorized state on 409. Update only `kitchen_order_items.status`, the confirmed `kitchen_orders.status`, `kitchen_orders.updated_at` and applicable `kitchen_orders.left_screen_at`. Never propagate status to `restaurant_order_items.status`. Send both expectations from the existing UI and check the result. Verify T174.
- [ ] T057 [US3] Restrict header deletion in `src/app/api/restaurant-orders/[id]/route.ts` to eligible empty open records without retained history or financial links. Exclude zero-quantity history from `getMenuPerformance` in `src/lib/reports/business-specific.ts` and from billable and ingredient projections.
- [ ] T058 [US3] Create `src/app/api/kitchen-orders/retractions/route.ts` and `src/app/api/kitchen-orders/retractions/[id]/acknowledge/route.ts` with tenant-qualified ancestry, branch authorization, confirmation-time ordering, independent notice visibility and one-time acknowledgement.
- [ ] T059 [US3] Connect confirmed corrections in `src/app/c/[slug]/pos/page.tsx`, `src/components/pos/CartPanel.tsx`, `src/components/pos/ModifierPickerModal.tsx`, `src/components/pos/PerformerPicker.tsx`, `src/components/restaurant/OrderDetailDrawer.tsx` and `src/app/c/[slug]/restaurant/waitstaff/page.tsx`. Convert touched controls to ui-sdk. Preserve original and replacement identities.
- [ ] T060 [US3] Add a listed-reason-only withdrawal mode to `src/components/modals/CancellationReasonModal.tsx` while preserving existing callers. Display independent persistent notices and checked acknowledgement actions in `src/app/c/[slug]/restaurant/kitchen/page.tsx`.
- [ ] T061 [P] [US3] Add matching correction, price-change, reason, quantity, individual preparation conflict, acknowledgement and failure messages in `messages/ar/restaurant.json`, `messages/en/restaurant.json`, `messages/ar/pos.json`, `messages/en/pos.json`, `messages/ar/sales.json` and `messages/en/sales.json`.

**Checkpoint**: Corrected bills and allocations agree. Submitted price changes and withdrawals are audited. Individual preparation updates cannot advance withdrawn or departed work. Subsequent withdrawals retain the changed accepted price. Notices remain visible until acknowledged.

### Phase 6: US4 — Clear kitchen work when a bill ends (P1)

**Goal**: Protect both settlement writers, preserve truthful kitchen visibility, prevent detached checkout and complete or cancel each bill safely.

**Independent test**: Exercise both settlement writers, failed automatic submission, cancellation, unpaid close, linked recovery, legacy work, paid delivery and table reuse. Compare financial effects, active work and ownership.

#### Tests first

- [ ] T062 [P] [US4] Create new test file `src/app/api/__tests__/order-to-kitchen-settlement.pglite.test.ts`. Preserve T176's B4 failure for unpaid close, cancellation with previous withdrawals, both writers, every Q1 service and batch combination, occupied-table retention during interrupted completion, abandoned selection, final service and repeated bump. Apply both FR-035a statuses from T040 to completion and cancellation.
- [ ] T063 [P] [US4] Create new test file `src/app/api/__tests__/order-to-kitchen-settlement-rollback.pglite.test.ts`. Inject failures after header insertion, after an allocation and after automatic submission during financial writing. Run ten failed automatic submissions across both writers. Assert zero additional kitchen, sale, tender, cash, customer, loyalty, gift-card, inventory, recipe, GL, successful reservation or publication effects. Preserve original bill, version and ownership.
- [ ] T064 [P] [US4] Create new test file `src/app/api/__tests__/order-to-kitchen-ring-prices.pglite.test.ts`. Ring a KWD 2.750 burger with KWD 0.250 Extra cheese, change both catalogue prices, disable the modifier and settle through each writer. Assert KWD 3.000, accepted instructions, validated new additions, note-only corrections and performer shares.
- [ ] T065 [P] [US4] Create new test file `src/app/api/__tests__/order-to-kitchen-settlement-validation.pglite.test.ts` for duplicate, omitted and substituted lines, swapped instructions, changed performers, matching grand totals with different contents, one-fils discrepancies, stale payment, missing tables, invalid shifts, tender rules and permission separation. Exercise corrected B3 cash KWD 2.000 and card KWD 2.500 settlement.
- [ ] T066 [P] [US4] Create new test file `src/app/api/__tests__/order-to-kitchen-detached-sale.pglite.test.ts` for missing `restaurantOrderId`, omitted or mismatched `orderType`, generic held-sale substitution and failed first saves. Preserve supported retail sales and returns.
- [ ] T067 [P] [US4] Extend `src/app/api/__tests__/restaurant-order-sale-link.pglite.test.ts` for competing payment keys, committed POS payment followed by failed completion, retained ownership, original-sale reuse from open and closed bills, contradictory links, revoked access, retries, snapshot preservation, corrected linked-tip recovery and table reuse. Create new test file `src/lib/pos/__tests__/order-to-kitchen-concurrency.pg.test.ts` under K2 for independent settlement-writer winners, simultaneous table claims, send races, payment versus correction, table reuse and individual preparation versus withdrawal. Follow the existing `shift-cash-concurrency.pg.test.ts` pattern.
- [ ] T068 [P] [US4] Create new test file `src/app/api/__tests__/order-to-kitchen-delivery.pglite.test.ts` for authorized post-payment progression, dispatch fields, delivered timestamps, terminal failure, rejected progression after `failed`, repeated operations, cancelled bills and prohibited mixed financial changes.
- [ ] T069 [P] [US4] Create new test file `src/app/api/__tests__/order-to-kitchen-visibility.pglite.test.ts` for empty and legacy headers, already terminal legacy parents, post-migration settlement of running legacy dine-in, takeaway and delivery bills, retained paid work, departed-ticket detail, notice independence and rejected blind status overwrites.
- [ ] T070 [P] [US4] Create new test files `src/app/c/[slug]/pos/__tests__/order-to-kitchen-payment.test.tsx` and `src/components/restaurant/__tests__/order-completion.test.tsx` for hidden Hold, guarded handlers and shortcuts, generic Recall refusal, failed submission, accepted payment with failed completion, paid awaiting completion, table retention and verified original-sale recovery.
- [ ] T071 [P] [US4] Create new test file `src/lib/pos/__tests__/restaurant-command-intent.test.ts` for exact method, endpoint, body and key retention, operation-specific success validation, malformed successful responses, empty sends and per-bill serialization.
- [ ] T111 [US4] Extend `src/app/api/__tests__/sale-idempotency.pglite.test.ts` and `src/app/api/__tests__/restaurant-order-sale-link.pglite.test.ts` after T067 with failing pre-deployment checkout cases. Verify original fingerprints, accepted authorized replay before new requirements, refused uncommitted detached attempts, original-sale completion, implicit POST and revoked access.
- [ ] T147 [P] [US7] Create new test file `src/app/api/__tests__/order-to-kitchen-snapshots.pglite.test.ts`. Preserve T176's B6 persistence failure. Verify [data-model.md — Sale association](data-model.md#sale-association), [Service snapshots](data-model.md#service-snapshots) and [Server-derived sale lines](data-model.md#server-derived-sale-lines) through both writers. Cover distinct same-item instructions, menu changes, reused tables, renamed servers, historical sales, foreign references and immutable repeated completion.

Verify that T167's settlement cases fail on the pre-integration financial paths before implementing T072–T076.

#### Implementation

- [ ] T072 [US4] Extend `src/lib/validation/schemas/sales.ts` and `src/lib/validation/schemas/restaurant.ts` with restaurant association, confirmed version, stable line identity, exact decimal restaurant monetary inputs, accepted instructions, adjustment evidence, completion, cancellation, bump and distinct delivery validation. Preserve unrelated sale and return parsing and original fingerprints.
- [ ] T114 [US4] Preserve legacy sale normalization and authorized replay in `src/app/api/sales/route.ts` and `src/lib/pos/checkout-intent.ts`. Recover recorded sale responses before applying new-write requirements. Read missing method metadata as POST. Refuse incompatible uncommitted attempts without silently minting another key. Verify T111 before shipping either changed writer.
- [ ] T073 [US4] Extend `src/lib/pos/restaurant-bill.ts` and `src/lib/pos/profile-rules.ts` to compare complete locked accepted bills, normalized performers and exact amounts. Derive server sale lines through T023. Reuse shared `allocateDiscount` and T173's exact-text tax path. Preserve accepted prices and current financial authority. Ignore client-calculated values as persistence inputs.
- [ ] T074 [US4] Implement shared settlement submission, verified paid state, Q1 departure, conditional bump and cancellation withdrawals in `src/lib/pos/restaurant-kitchen.ts`. Apply [data-model.md — Sale association](data-model.md#sale-association), [Kitchen batch](data-model.md#kitchen-batch) and [Legacy visibility](data-model.md#legacy-visibility) to `restaurant_orders.sale_id`, `sales.tenant_id`, `sales.restaurant_order_id`, `kitchen_orders.left_screen_at`, `kitchen_orders.updated_at` and `kitchen_order_items.legacy_baseline_quantity`. Freeze applicable running legacy allocations and apply Q1 to post-migration settlement.
- [ ] T075 [US4] Integrate shared submission and exact financial projection into `src/app/api/sales/route.ts` after locked validation and before financial writes. Enforce restaurant association even if type is omitted or a generic held-sale ID is supplied. Apply [data-model.md — Server-derived sale lines](data-model.md#server-derived-sale-lines) to `sale_items.quantity`, `sale_items.unit_price`, `sale_items.discount`, `sale_items.tax_amount`, `sale_items.tax_rate`, `sale_items.tax_template_id`, `sale_items.tax_breakdown` and `sale_items.total`. Apply [Sale association](data-model.md#sale-association) and [Service snapshots](data-model.md#service-snapshots) to `sales.tenant_id`, `sales.restaurant_order_id`, `sales.restaurant_order_no`, `sales.restaurant_order_type`, `sales.restaurant_table_name`, `sales.restaurant_server_name`, `sale_items.restaurant_order_item_id`, `sale_items.restaurant_modifiers` and `sale_items.restaurant_notes`. Preserve `sale.create` replay, existing financial effects and deferred broadcasts.
- [ ] T076 [US4] Integrate the same submission and exact calculation into the merged B9 completion writer in `src/app/api/restaurant-orders/[id]/route.ts`. Require a closed unpaid bill for new drawer settlement. Preserve its tender contract. Apply [data-model.md — Server-derived sale lines](data-model.md#server-derived-sale-lines) to `sale_items.quantity`, `sale_items.unit_price`, `sale_items.discount`, `sale_items.tax_amount`, `sale_items.tax_rate`, `sale_items.tax_template_id`, `sale_items.tax_breakdown` and `sale_items.total`. Apply [Sale association](data-model.md#sale-association) and [Service snapshots](data-model.md#service-snapshots) to `sales.tenant_id`, `sales.restaurant_order_id`, `sales.restaurant_order_no`, `sales.restaurant_order_type`, `sales.restaurant_table_name`, `sales.restaurant_server_name`, `sale_items.restaurant_order_item_id`, `sale_items.restaurant_modifiers` and `sale_items.restaurant_notes`. Apply Q1 visibility and roll back the entire operation on failure. Verify T063–T065, T147 and T167 through both writers.
- [ ] T077 [US4] Implement unpaid close, cancellation, verified linked completion from open or closed orders, paid and terminal guards, positive-only recipe consumption and matching-pointer table release in `src/app/api/restaurant-orders/[id]/route.ts`. Retain table ownership until completion. Use T043's FR-035a release operation. Reuse the payments-owned corrected financial recovery result without another payment, submission or collection-opening prerequisite.
- [ ] T078 [US4] Implement separate delivery progression in `src/app/api/restaurant-orders/[id]/route.ts` and checked ui-sdk actions in `src/app/c/[slug]/restaurant/deliveries/page.tsx`. Apply [data-model.md — Paid delivery progression](data-model.md#paid-delivery-progression) to `restaurant_orders.delivery_status`, `restaurant_orders.driver_name`, `restaurant_orders.driver_phone`, `restaurant_orders.estimated_delivery_time` and `restaurant_orders.actual_delivery_time`. Preserve no further transition after `failed` or `delivered`.
- [ ] T079 [US4] Update `src/app/api/kitchen-orders/route.ts` and `src/app/api/kitchen-orders/[id]/route.ts` with scoped remaining-work projections, verified paid markers, pre-migration terminal exclusion, retained subsequently settled legacy work, authorized departed reads and idempotent bump. Remove blind child-status overwrites. Exclude empty, served, withdrawn and departed work. Preserve T175's individual transition protection.
- [ ] T080 [US4] Extend `src/lib/pos/checkout-intent.ts` for restaurant command identity, method preservation, exact recovery, validated operation outcomes and per-bill serialization. Preserve sale and return prefixes, existing fingerprints and old records with implicit POST.
- [ ] T081 [US4] Update `src/app/c/[slug]/pos/page.tsx`, `src/components/pos/CartPanel.tsx` and `src/components/pos/POSPaymentModal.tsx` to prevent detached checkout and generic Hold/Recall. Wait for confirmed mutations. Use accepted bill identity, exact monetary text and version. Display server-confirmed restaurant amounts. Expose failed submissions and preserve original-sale recovery.
- [ ] T082 [US4] Update `src/components/restaurant/OrderDetailDrawer.tsx`, `src/app/c/[slug]/restaurant/orders/page.tsx` and `src/app/c/[slug]/restaurant/kitchen/page.tsx` with checked close, cancellation, completion and bump handling, paid awaiting completion, retained table ownership and recovery-only controls. Convert touched controls to ui-sdk.
- [ ] T083 [P] [US4] Add matching payment, recovery, delivery, cancellation, paid-ticket and error messages in `messages/ar/posCheckout.json`, `messages/en/posCheckout.json`, `messages/ar/restaurant.json`, `messages/en/restaurant.json`, `messages/ar/pos.json`, `messages/en/pos.json`, `messages/ar/common.json` and `messages/en/common.json`.
- [ ] T091 Repeat T090 after T075–T077. Run existing financial regressions in `src/app/api/__tests__/money-sales.pglite.test.ts`, `src/app/api/__tests__/split-payment.pglite.test.ts`, `src/app/api/__tests__/sale-idempotency.pglite.test.ts` and `src/app/api/__tests__/sale-idempotency-rollback.pglite.test.ts`. Repeat T167 and the linked-tip recovery tests. Execute T067's independent-connection race cases under K2 against disposable local PostgreSQL. Verify both writers winning, one sale and exactly one set of financial effects. Preserve existing assertions.

**Checkpoint**: Both writers derive exact accepted amounts and submit outstanding work atomically. Ten failed automatic submissions leave zero additional financial or preparation effects. Paid bills cannot be charged or edited again. Snapshot persistence, pre-deployment replay, linked-tip recovery and the financial parity matrix are verified.

### Phase 7: PR 1 polish, validation and heavy review

- [ ] T084 Extend and run `e2e/tests/ui-workflows/09-order-to-kitchen.spec.ts` for PR 1 surfaces. Confirm discovery through `npx playwright test --list`. Verify Arabic RTL and English LTR at 390, 820, 1024 and 1440 px. Check 44 × 44 px targets below 1024 px, no page overflow, every phone table column, smaller phone table font, internal scrolling, no card conversion, keyboard operation, focus restoration, Latin digits, Gregorian dates and tenant formatting.
- [ ] T085 Run `specs/002-order-to-kitchen-integrity/quickstart.md` Setup, Fixture, Automated regression baseline, sections 1–7, 9–15, section 16 steps 1–7, section 19, applicable section 22 and Migration and lifecycle rehearsal. Exclude section 3 steps 4–6, section 4 step 3 and delivery reload, section 7 step 5 and cross-device performer restoration, section 8, section 9 steps 4–6, section 10 step 3, section 14 steps 5 and 7, cross-device picker recovery in section 15, section 16 bulk actions, final receipt rendering, report displays and PR 2 reconciliation. Verify attached-bill alternatives, parity, exact tax, Q1, Q7, Q10, individual preparation protection, legacy replay, event authorization and stored snapshots.
- [ ] T086 Run focused PR 1 suites from `specs/002-order-to-kitchen-integrity/quickstart.md`, including T040, T049, T067, T090–T091, T099, T111, T147, T167, T171–T175 and the unchanged tenant-deletion test. Run `npx tsc --noEmit --incremental false -p .`, `npx eslint .`, `npm run validate:migrations` and `npx jest --ci` from the repository root. Require zero lint errors. Record full results, executed concurrency cases and isolated reruns.
- [ ] T087 Apply `clean-code-guard`, `test-guard`, `docs-guard` and `waleed-security-reviewer` to the PR 1 diff against `.specify/memory/constitution.md` and `docs/pospay/PIPELINE.md`. Record all findings and dispositions. Check transaction boundaries, allocation, exact-text tax, financial prerequisites, lifecycle FKs, unchanged tenant deletion, tenant predicates, event permission loss, migration discipline, original B1–B7 failure evidence and ui-sdk conversion.
- [ ] T088 Complete independent Codex sol read-only review followed by debate under the approved K3 routing. The interim rule requires a model outside the implementer's family and never M4 when MiniMax implements. Resolve findings, repeat affected tests and all gates and observe the three-round local limit. The lead commits and opens the PR with B9 and financial evidence, **Data change** scope, legacy baseline, rollback and acceptance evidence. The PM requests GitHub Codex review and merges after findings and CI are resolved. Ops performs the prescribed read-only checks.

**Delivery checkpoint**: PR 1 is independently safe for supported service types. Automatic submission, exact calculation, parity, linked-tip recovery, individual preparation protection, replay compatibility, event authorization and snapshot persistence cannot be deferred.

---

## PR 2 — B4 and B7, handover and recovery

**Gate and dependencies**: PR 1 merged. There is no separate payments gate. Preserve the financial baseline established in PR 1.

### Phase 8: PR 2 setup

**Purpose**: Restore the independent B4 and B7 baseline evidence from T176. Confirm the PR 1 contracts and fixture revision before extending recovery.

T089–T091 are complete in PR 1.

Review the original B4 and B7 failing assertions before T092–T098. Use the merged PR 1 as the implementation base. Preserve its sale, preparation and authorization protections.

**Checkpoint**: The merged PR 1 supplies verified financial behaviour, persisted service snapshots and protected kitchen allocations.

### Phase 9: US5 — Reopen a running table bill on another device (P1)

**Goal**: Restore every authorized running restaurant order after reload or handover.

**Independent test**: Cashier A saves and submits T7's initial lines, then adds another held line. Cashier B opens occupied T7, restores the complete bill, adds and submits outstanding work, then settles through POS. Both devices converge.

#### Tests first

- [ ] T092 [P] [US5] Create new test file `src/app/api/__tests__/order-to-kitchen-running-bills.pglite.test.ts`. Preserve T176's B7 failure. Cover assigned and unassigned dine-in, takeaway, delivery, closed unpaid and paid recovery-only bills, excluded terminal and empty historical orders, table filtering, scoped counts, pagination, concealed references and read-only detail hydration.
- [ ] T093 [P] [US5] Create new test file `src/app/api/__tests__/order-to-kitchen-handover.pglite.test.ts` for stable order and line IDs, original server, customer, modifiers, notes, sent quantities, stored prices, discounts, tax, tips, delivery information and 6000/4000 performer shares. Exercise authorized edits, submission and mixed-tender settlement after reopening.
- [ ] T094 [P] [US5] Create new test files `src/components/pos/__tests__/RunningBillsModal.test.tsx` and `src/components/pos/__tests__/TableSelector.test.tsx` for T176's occupied-table reopening failure, all-type filters, pre-table recovery, restricted directory access, deliberate switching, preserved input and loading, empty and error states.
- [ ] T095 [P] [US5] Create new test file `src/app/c/[slug]/pos/__tests__/order-to-kitchen-handover.test.tsx` for two-device competing claims, stale correction and payment, future timestamps, confirmed-state reload, explicit reapplication, failed assignment, pending attempts and prevention of silent merging.
- [ ] T096 [P] [US5] Extend `src/lib/pos/__tests__/checkout-intent.test.ts` with failing two-bill recovery tests for independent pending commands, creation identity transfer, rapid additions, exact PUT and DELETE retry, altered-key payloads, 503, expired authentication, unreadable successful responses and payment blocked by unresolved edits.
- [ ] T097 [P] [US5] Create new test file `src/app/api/__tests__/order-to-kitchen-reconciliation.pglite.test.ts` for `updatedSince`, 30-second overlap, page size 100, equal timestamps, `updated_at` and ID ordering, more than 200 changes, more than 1,000 changes, departed identities, legacy exclusion, failed-page recovery, conservative cursor advancement and branch isolation. Extend `src/lib/pos/__tests__/order-to-kitchen-concurrency.pg.test.ts` under K2 for independent delayed commits across pages and beyond the overlap.
- [ ] T098 [P] [US5] Extend `src/hooks/__tests__/useRealtimeData.polling.test.tsx` with failing rapid-identity, duplicate-transport, commit-before-publication interruption, connected 15-second reconciliation, 20-second recovery, promptly departed identity, visibility restoration, reconnect and inaccessible-cache invalidation tests. Verify the ten-page limit, translated refreshing state, full active reload and continuation without identity loss. Retain T099 transport authorization coverage.

#### Implementation

- [ ] T100 [US5] Extend `src/lib/validation/schemas/restaurant.ts`, `src/app/api/restaurant-orders/route.ts` and `src/app/api/restaurant-orders/[id]/route.ts` with `running=true`, scoped counts and pagination, complete accepted projections, authorized table lookup and recovery-only paid entries. Preserve existing list filters.
- [ ] T101 [US5] Create `src/components/pos/RunningBillsModal.tsx` using ui-sdk dialog, field, button and selection behaviours. Support every service type, optional service details, sent state, confirmed totals, payment status, keyboard navigation and focus restoration. Retain all phone table columns, smaller text and internal scrolling.
- [ ] T102 [US5] Update `src/components/pos/TableSelector.tsx` and `src/components/pos/CartPanel.tsx` to open authorized occupied bills through scoped restaurant data. Expose Running bills in place of restaurant Recall. Preserve company-only directory access.
- [ ] T103 [US5] Implement normal bill hydration and deliberate switching in `src/app/c/[slug]/pos/page.tsx` and `src/components/pos/types.ts`. Restore stable `restaurant_order_items.id`, prices, instructions, server, customer, sent quantities, performer shares, delivery information and accepted adjustments. Preserve unrelated carts and attempts. Reopening creates no bill or submission.
- [ ] T104 [US5] Restore accepted payment and performer state in `src/components/pos/POSPaymentModal.tsx` and `src/components/pos/PerformerPicker.tsx`. Preserve profile authority, normalized shares, tender behaviour and original server assignment.
- [ ] T105 [US5] Complete independent bill-specific storage and recovery in `src/lib/pos/checkout-intent.ts`. Cover creation identity transfer, serialized same-bill changes, independent attempts for different bills and exact retry of the original method, endpoint, body and key.
- [ ] T106 [US5] Implement disputed ownership recovery, stale-action reload and review-before-retry in `src/app/c/[slug]/pos/page.tsx` and `src/components/pos/PendingAttemptDialog.tsx`. Preserve rejected operator input separately. Prevent automatic merging and silent replay of changed requests. T103 owns ordinary switching.
- [ ] T107 [US5] Add scoped persisted reconciliation reads to `src/app/api/kitchen-orders/route.ts` and `src/lib/validation/schemas/restaurant.ts`. Apply [data-model.md — Kitchen batch](data-model.md#kitchen-batch) and [contracts/kitchen.md — Bounded reconciliation](contracts/kitchen.md#bounded-reconciliation). Read from the completed cursor minus 30 seconds in pages of 100 ordered by `kitchen_orders.updated_at`, then `kitchen_orders.id`. Keep the upper boundary stable, protect delayed commits and include departed identities independently of active work.
- [ ] T108 [US5] Extend `src/hooks/useRealtimeData.ts` and `src/lib/websocket/events.ts` to consume authorized creation identities before debounce, deduplicate by tenant and batch ID, refresh on reconnect and visibility restoration and reconcile every 15 seconds while connected. Limit each cycle to ten pages. Preserve unfinished continuation and completed cursors separately. Retain PR 1 transport policy in `src/lib/websocket/server.ts` and `server.ts`.
- [ ] T109 [US5] Integrate persisted reconciliation into `src/app/c/[slug]/pos/page.tsx`, `src/app/c/[slug]/restaurant/kitchen/page.tsx`, `src/app/c/[slug]/restaurant/orders/page.tsx` and `src/components/restaurant/OrderDetailDrawer.tsx`. Establish a mount baseline. Advance only after complete pagination. On excess backlog show refreshing, reload active tickets and continue the unfinished scan. Refresh notices and selected bills independently. Count promptly departed identities through recovery without displaying active work. Clear inaccessible state after authorization changes.
- [ ] T110 [P] [US5] Add matching picker, hydration, switching, stale-action, pending-attempt, refreshing and freshness messages in `messages/ar/pos.json`, `messages/en/pos.json`, `messages/ar/posCheckout.json`, `messages/en/posCheckout.json`, `messages/ar/restaurant.json` and `messages/en/restaurant.json`.

**Checkpoint**: Authorized devices can restore and amend the same saved order. Interrupted commands cannot overwrite another bill's attempts. Bounded reconciliation recovers missed changes and departed identities without resubmission.

### Phase 10: US4 — Recover paid bills and synchronize table release (P1)

**Goal**: Complete remaining B4 recovery and table-map scenarios without repeating payment or preparation.

**Independent test**: Commit a POS sale. Interrupt `runPostSaleSteps`. Verify retained table ownership. Recover the paid bill on another device. Complete it against the original sale. Reuse the table and retry the former action.

#### Tests first

- [ ] T112 [P] [US4] Create new test file `src/app/c/[slug]/pos/__tests__/order-to-kitchen-recovery.test.tsx` for paid pending-completion reload, occupied table retention, payment disabled, original sale identity, completion attempts, stale payment and no second collection.
- [ ] T113 [P] [US4] Create new test file `e2e/tests/ui-workflows/10-order-to-kitchen-handover.spec.ts` for B14. Cover live two-device claim, interrupted completion, release through both financial writers, both FR-035a statuses, cancellation, final-item removal, reconnect and stale-action prevention. Confirm both station workflow filenames appear through `npx playwright test --list --project=ui-workflows`.

#### Implementation

- [ ] T115 [US4] Complete recovery-only presentation and checked `runPostSaleSteps` handling in `src/app/c/[slug]/pos/page.tsx`, `src/components/pos/PendingAttemptDialog.tsx` and `src/components/restaurant/OrderDetailDrawer.tsx`. Reuse the original sale, preserve unresolved completion and reject repeated collection. Keep the table occupied until confirmed completion.
- [ ] T116 [US4] Synchronize claimed and released table ownership in `src/app/c/[slug]/pos/page.tsx`, `src/components/pos/TableSelector.tsx`, `src/app/c/[slug]/restaurant/floor-plan/page.tsx` and `src/app/c/[slug]/restaurant/tables/page.tsx` through authorized confirmed refreshes. Preserve company-directory access, FR-035a status and ui-sdk conversion.
- [ ] T117 [P] [US4] Add matching paid-recovery and table-refresh messages in `messages/ar/posCheckout.json`, `messages/en/posCheckout.json`, `messages/ar/restaurant.json` and `messages/en/restaurant.json`.

**Checkpoint**: A committed sale remains visible and recoverable. Both table maps converge on the confirmed owner and reservation-aware release status.

### Phase 11: PR 2 polish, validation and heavy review

- [ ] T118 Run `e2e/tests/ui-workflows/10-order-to-kitchen-handover.spec.ts` and applicable `e2e/tests/ui-workflows/09-order-to-kitchen.spec.ts` cases. Verify discovery through `npx playwright test --list`. Check 390, 820, 1024 and 1440 px in Arabic RTL and English LTR. Verify 44 × 44 px targets below 1024 px, the 1024 × 768 cart, no page overflow, all phone table columns, smaller phone font, internal scrolling, no card conversion, focus and tenant formatting.
- [ ] T119 Run `specs/002-order-to-kitchen-integrity/quickstart.md` sections 3–4, 7–10, 14–15, 17 and applicable section 22, plus B14 with an established WebSocket. Exclude section 14 step 5 and PR 3 bulk assertions. Record 20 handovers, 20 interrupted or repeated sends, ten repeated settlements and 20 conflicts. Verify duplicate and missing notifications, post-commit interruption, promptly departed identities, the 50-batch workload and excessive-backlog fallback. Execute T097's delayed-commit cases in the dedicated K2 suite against disposable local PostgreSQL.
- [ ] T120 Repeat `src/app/api/__tests__/order-to-kitchen-parity.pglite.test.ts` as regression coverage and run applicable focused suites. Run `npx tsc --noEmit --incremental false -p .`, `npx eslint .`, `npm run validate:migrations` and `npx jest --ci`. Require zero lint errors. Record complete results and isolated reruns.
- [ ] T121 Apply `clean-code-guard`, `test-guard`, `docs-guard` and `waleed-security-reviewer` to the PR 2 diff against `.specify/memory/constitution.md` and `docs/pospay/PIPELINE.md`. Record findings and dispositions. Verify hydration, deliberate switching, conflict recovery, exact retries, payment ownership, scoped delivery, bounded reconciliation and preserved financial assertions.
- [ ] T122 Complete independent Codex sol read-only review followed by debate under the approved K3 routing. The interim rule requires a model outside the implementer's family and never M4 when MiniMax implements. Resolve findings, rerun the four gates and observe the three-round local limit. The lead commits and opens the PR with B4, B7, B14, recovery, pagination and responsive evidence. The PM requests GitHub Codex review and merges after findings and CI are resolved. Ops performs the prescribed read-only checks.

**Delivery checkpoint**: PR 2 restores authorized running bills across devices and preserves exactly-once settlement through interruptions, conflicts and handovers.

---

## PR 3 — B5 and B6, kitchen controls, receipts and void reports

**Gate and dependencies**: PR 1 and PR 2 merged, including accepted snapshots and persistence tests, audited withdrawals, protected individual preparation, transaction-bound kitchen operations, financial parity and authorized reconciliation. No additional migration is planned.

### Phase 12: US6 — Advance kitchen lines and mark a ticket ready (P1)

**Goal**: Complete kitchen preparation controls and report every rejected, unknown or partial outcome.

**Independent test**: Prepare pending, preparing, ready, served and cancelled allocations. Advance individual work, induce a stale remaining quantity, execute All Ready with a recoverable failure, retry remaining work and execute Mark Served.

#### Tests first

- [ ] T123 [P] [US6] Create new test file `src/app/api/__tests__/order-to-kitchen-transitions.pglite.test.ts`. Preserve T176's B5 failure and T174's individual-action protection. Verify pending-to-ready rejection, legal progression, preparation cancellation, terminal protection, valid ancestry and rejected departure. Exercise `expectedStatus`, `expectedRemainingQuantity` and fresh-state conflict behaviour through the shared preparation operation.
- [ ] T124 [P] [US6] Create new test file `src/app/api/__tests__/order-to-kitchen-bulk.pglite.test.ts` for All Ready, checked Mark Served, mixed statuses, per-line savepoint rollback, fatal transaction failure, skipped outcomes, partial replay, fresh retry eligibility and one update only when confirmed work changes.
- [ ] T125 [P] [US6] Create new test file `src/app/api/__tests__/order-to-kitchen-progress.pglite.test.ts` for quantity-weighted progress, partial withdrawals, cancelled work, served units, aggregate precedence, final departure, retained unpaid bills, paid bump and agreement between list and detail. Include served plus cancelled, ready plus served, pending plus served and fully withdrawn work.
- [ ] T126 [P] [US6] Extend `src/app/c/[slug]/restaurant/kitchen/__tests__/kitchen-i18n.test.tsx` with T176's B5 false-success regression. Cover individual and bulk HTTP failures, stale quantities, malformed successes, mixed outcomes, localized failed counts, confirmed statuses, retry and final removal.
- [ ] T127 [P] [US6] Extend `src/lib/pos/__tests__/restaurant-command-intent.test.ts` with failing kitchen cases for consistent partial results, contradictory outcomes, unknown responses, replay, fresh retry keys and confirmed bump and acknowledgement identities.

#### Implementation

- [ ] T128 [US6] Extend `src/lib/validation/schemas/restaurant.ts` with explicit `all_ready`, `mark_served` and existing `bump` command validation. Preserve T175's required individual expectations. Keep preparation and financial operations separate.
- [ ] T129 [US6] Reuse T175's individual protection and consolidate `validItemTransitions` for individual and bulk work in `src/lib/pos/restaurant-kitchen.ts` and `src/app/api/kitchen-orders/[id]/items/[itemId]/route.ts`. Apply [data-model.md — Preparation transitions and visibility](data-model.md#preparation-transitions-and-visibility) and [Aggregate status](data-model.md#aggregate-status) to `kitchen_order_items.id`, `kitchen_order_items.status`, `kitchen_orders.status`, `kitchen_orders.updated_at` and `kitchen_orders.left_screen_at`. Preserve fresh-state 409 responses and independent allocation identities.
- [ ] T130 [US6] Implement server-side All Ready and Mark Served in `src/app/api/kitchen-orders/[id]/route.ts` and `src/lib/pos/restaurant-kitchen.ts`. Use stable allocation locking and one savepoint per eligible line. Preserve valid intermediate transitions. Return complete per-line outcomes. Abort the whole command on unrecoverable database failure.
- [ ] T131 [US6] Complete remaining-quantity progress and active-work projections in `src/app/api/kitchen-orders/route.ts` and `src/app/api/kitchen-orders/[id]/route.ts`. Apply [data-model.md — Aggregate status](data-model.md#aggregate-status). Exclude cancelled and withdrawn quantities, include served progress and record final departure without settling an unpaid bill.
- [ ] T132 [US6] Extend `src/lib/pos/checkout-intent.ts` to validate complete and partial kitchen responses. Resolve confirmed partial attempts, retain unknown outcomes and permit a fresh intent only for remaining eligible work.
- [ ] T133 [US6] Replace unchecked loops in `handleMarkAllReady` and `handleMarkAllServed` in `src/app/c/[slug]/restaurant/kitchen/page.tsx`. Preserve both individual expectations. Use checked bulk results, fresh conflict state, visible partial failures, remaining-work retry, stable keys and ui-sdk controls.
- [ ] T134 [P] [US6] Add matching individual-action, stale-quantity, bulk-outcome, skipped-work, progress, retry and freshness messages in `messages/ar/restaurant.json`, `messages/en/restaurant.json`, `messages/ar/common.json` and `messages/en/common.json`.

**Checkpoint**: The kitchen displays confirmed preparation progress. A partial or failed action never reports full success.

### Phase 13: US3 — Report sent-item voids by user (P1)

**Goal**: Make submitted-item withdrawals visible in shift-close and daily summaries with exact counts and values.

**Independent test**: Two cashiers withdraw submitted items during their own shifts. A third authorized user withdraws without an applicable opening. Compare the two shift summaries and three-user daily summary with immutable audit facts.

#### Tests first

- [ ] T135 [P] [US3] Create new test file `src/lib/pos/__tests__/restaurant-void-summary.pglite.test.ts`. Count one affected order line per correction. Distinguish equal display names by user ID. Count multi-line cancellation separately. Exclude held removals, price-change activity alone, replays and acknowledgements. Verify three withdrawals totaling KWD 4.250, modifier-inclusive pre-discount and pre-tax valuation and the KWD 3.250 changed-price withdrawal from T049.
- [ ] T136 [P] [US3] Create new test file `src/app/api/__tests__/order-to-kitchen-shift-voids.pglite.test.ts` for two actors with independent personal openings and one authorized actor without an opening. Verify one qualifying shift group per cashier, bill-branch matching where an actor has openings in A1 and A2, latest matching opening selection, daily-only null attribution, historical cutoff, cancellation and reclose, empty results, aggregate failure and unchanged expected cash.
- [ ] T137 [P] [US3] Create new test file `src/app/api/__tests__/order-to-kitchen-daily-voids.pglite.test.ts` for immediately before, at and after server-local `dayStart` and `dayEnd`, millisecond precision, overnight openings, different tenant display zones, all three SC-013 actors, cancelled bills, repeated closings and preserved trade populations.
- [ ] T138 [P] [US3] Extend `src/app/api/__tests__/qa-shift-close-serialize.pglite.test.ts` with failing withdrawal-versus-close state checks. Verify opening-first lock ordering and refusal to stamp later withdrawals against a closed opening. Extend `src/lib/pos/__tests__/order-to-kitchen-concurrency.pg.test.ts` under K2 for actual independent-connection blocking in both operation orders.
- [ ] T139 [P] [US3] Create new test file `src/app/api/__tests__/order-to-kitchen-void-audience.pglite.test.ts` for same-branch detail, restricted colleague listing, owner and manager close authority, register matching, `createSales`, `manageSales`, `managePOS`, branch concealment and two-tenant isolation.
- [ ] T140 [P] [US3] Extend `src/components/pos/__tests__/ShiftCloseModal.test.tsx` and create new test file `src/app/c/[slug]/pos/daily-summary/__tests__/sent-item-voids.test.tsx`. Cover user groups, totals, zero states, unavailable aggregates, translated print output, preserved cash-count inputs and authorized refresh.

#### Implementation

- [ ] T141 [US3] Create `src/lib/pos/restaurant-void-summary.ts` to query withdrawal facts directly, qualify actor and branch scope, group by correction, original line and actor, and return `sentItemVoidsByUser`, `sentItemVoidCount` and `sentItemVoidValue`. Apply [data-model.md — Sent-item retraction](data-model.md#sent-item-retraction) and [Shift and daily membership](data-model.md#shift-and-daily-membership) to `restaurant_order_item_voids.correction_id`, `restaurant_order_item_voids.restaurant_order_item_id`, `restaurant_order_item_voids.voided_by`, `restaurant_order_item_voids.quantity`, `restaurant_order_item_voids.unit_price`, `restaurant_order_item_voids.value`, `restaurant_order_item_voids.pos_opening_entry_id` and `restaurant_order_item_voids.voided_at`. Preserve withdrawal-time price snapshots.
- [ ] T142 [US3] Integrate the opening aggregate into `src/app/api/pos-opening-entries/[id]/route.ts`. Preserve existing cash-detail audience, reconciliation children and applicable active closing cutoff.
- [ ] T143 [US3] Calculate final withdrawal totals under the opening lock in `src/app/api/pos-opening-entries/[id]/close/route.ts`. Preserve ownership, register, branch, permission, accounting and reconciliation checks. Return the aggregate under `summary` without accepting client-supplied withdrawal totals.
- [ ] T144 [US3] Integrate daily aggregation into `src/app/api/pos-daily-summary/route.ts` using the same inclusive server-time `dayStart` and `dayEnd` and `resolveBranchFilter` from `src/lib/branches/report-filter.ts`. Include qualifying withdrawals without an opening. Preserve existing trade and closing-time calculations.
- [ ] T145 [US3] Convert touched controls in `src/components/pos/ShiftCloseModal.tsx` and `src/app/c/[slug]/pos/daily-summary/page.tsx` to ui-sdk. Display per-user counts and exact values, totals, empty states, visible failures and the daily print section. Preserve cash-count inputs during refresh. Keep all phone table columns, smaller text, internal scrolling and semantic tables without cards.
- [ ] T146 [P] [US3] Add paired report headings, actor labels, counts, values, totals, unavailable and print messages in `messages/ar/posCheckout.json`, `messages/en/posCheckout.json`, `messages/ar/restaurant.json` and `messages/en/restaurant.json`.

**Checkpoint**: Two independent shift results and the three-user daily summary reproduce their qualifying facts with KWD 0.000 difference. Reporting creates no financial movements.

### Phase 14: US7 — Show preparation instructions and service details (P2)

**Goal**: Present accepted service and preparation details on kitchen cards, original receipts and reprints.

**Independent test**: Submit two burgers with different modifiers and notes. Assign T7 and a named server. Settle and print. Change the menu and service assignments. Reprint the original receipt. Repeat for takeaway.

The snapshot schema, both writers and T147 persistence coverage belong to PR 1.

#### Tests first

- [ ] T148 [P] [US7] Extend `src/app/c/[slug]/restaurant/kitchen/__tests__/kitchen-i18n.test.tsx` with T176's B6 presentation failures for order number, service type, batch, optional table and server, accepted item name, remaining quantity, modifiers, notes, status and distinct same-item instructions. Extend T147's `src/app/api/__tests__/order-to-kitchen-snapshots.pglite.test.ts` with authorized sale-detail projection and concealed-reference assertions.
- [ ] T149 [P] [US7] Extend `src/app/c/[slug]/pos/__tests__/receipt-i18n.test.tsx` with T176's B6 original and reprint failures. Cover KWD 3.000 modifier-inclusive pricing, B3's KWD 4.500 corrected bill, escaped stored text, optional labels, accepted snapshots, exact discount, tax, tender, change, invoice number, 58mm, 80mm, A4 and failed sale-detail reads.

#### Implementation

- [ ] T150 [US7] Complete the limited service projection in `src/app/api/kitchen-orders/route.ts` and `src/app/api/kitchen-orders/[id]/route.ts`. Return original allocation instructions and authorized order details. Exclude tender data and financial withdrawal values.
- [ ] T151 [US7] Complete kitchen card presentation in `src/app/c/[slug]/restaurant/kitchen/page.tsx` with order number, service type, batch identity, optional table and assigned server, separate modifiers and notes, remaining quantities and confirmed statuses. Preserve distinct paid and withdrawal indicators.
- [ ] T152 [US7] Extend the authorized GET in `src/app/api/sales/[id]/route.ts` with tenant-qualified sale and child reads. Apply [data-model.md — Service snapshots](data-model.md#service-snapshots) to `sales.restaurant_order_no`, `sales.restaurant_order_type`, `sales.restaurant_table_name`, `sales.restaurant_server_name`, `sale_items.restaurant_order_item_id`, `sale_items.restaurant_modifiers` and `sale_items.restaurant_notes`. Preserve historical financial data without reconstructing missing service details.
- [ ] T153 [US7] Update `printReceiptForSale` and inline receipt HTML in `src/app/c/[slug]/pos/page.tsx`. Render escaped accepted service details, quantities, unit prices, line totals, modifiers and notes. Preserve `quickPrint`, paper mappings, existing options, tenders, discount, tax, total and change. Omit absent labels and refuse to print an unrelated cart on detail failure.
- [ ] T154 [P] [US7] Add matching kitchen-card, receipt, reprint and print-error messages in `messages/ar/restaurant.json`, `messages/en/restaurant.json`, `messages/ar/pos.json`, `messages/en/pos.json`, `messages/ar/posCheckout.json`, `messages/en/posCheckout.json`, `messages/ar/sales.json` and `messages/en/sales.json`.

**Checkpoint**: Kitchen cards, original receipts and reprints retain accepted instructions and service details. Modifiers and discounts are applied exactly once.

### Phase 15: PR 3 polish, station acceptance and heavy review

- [ ] T155 Extend `e2e/tests/ui-workflows/09-order-to-kitchen.spec.ts` with failing final kitchen, receipt, reporting and responsive scenarios before remaining presentation fixes. Include long bilingual content, mixed statuses, dropped broadcasts, rapid batches, reconnect, refreshing state, print direction and semantic phone tables with every column, measured smaller font and internal scrolling.
- [ ] T156 Resolve remaining ui-sdk, accessibility, layout and translation issues in `src/components/pos/CartPanel.tsx`, `src/components/pos/RunningBillsModal.tsx`, `src/components/restaurant/OrderDetailDrawer.tsx`, `src/app/c/[slug]/restaurant/kitchen/page.tsx`, `src/components/pos/ShiftCloseModal.tsx` and `src/app/c/[slug]/pos/daily-summary/page.tsx`. Preserve props, exports, stable keys, keyboard operation and focus. Keep all phone table columns, smaller text and internal scrolling. Never use cards for those tables.
- [ ] T157 Confirm both implementing workflows through `npx playwright test --list` and `npx playwright test --list --project=ui-workflows`. Run the complete responsive matrix in `specs/002-order-to-kitchen-integrity/quickstart.md` through `e2e/tests/ui-workflows/09-order-to-kitchen.spec.ts` and `e2e/tests/ui-workflows/10-order-to-kitchen-handover.spec.ts`. Check every changed screen at 390, 820, 1024 and 1440 px in Arabic RTL and English LTR. Verify 44 × 44 px minimum targets below 1024 px, no page overflow, complete phone tables, smaller computed font, internal scrolling, no table-to-card conversion, Latin digits, Gregorian dates and tenant display settings.
- [ ] T158 Run `specs/002-order-to-kitchen-integrity/quickstart.md` sections 16–18, section 14 step 5 and B14 with working WebSockets and SSE fallback. Record 20 mixed All Ready actions, deliberate failures, stale remaining-quantity conflicts, partial recovery, rapid and duplicate identities, interrupted publication, dropped notifications, 15-second reconciliation, 20-second recovery, departed-batch discovery, ten-page backlog fallback, reconnect and permission revocation.
- [ ] T159 Run `specs/002-order-to-kitchen-integrity/quickstart.md` sections 19–21. Execute the closing race in `src/lib/pos/__tests__/order-to-kitchen-concurrency.pg.test.ts` under K2 against disposable local PostgreSQL. Reconcile two actors with independent openings and a third authorized actor without an opening. Verify bill-branch attribution, multi-batch corrections, changed-price withdrawals, cancelled and repeated closings and Q9 boundaries to KWD 0.000.
- [ ] T160 Execute the dinner-service acceptance record in `specs/002-order-to-kitchen-integrity/quickstart.md` with 60 orders comprising 30 dine-in, 15 takeaway and 15 delivery, at least 100 successful sends and 30 corrections. Measure up to 50 concurrent batches from POS confirmation to active kitchen display on the same connected local network. Require 2 seconds for ordinary delivery and 20 seconds for deliberately lost notifications. Count promptly settled dine-in batches when the recovery read returns their identities. Require exactly one persisted batch per send and at most one server creation publication per batch, including retries. Verify each screen observes each identity once under duplicate, missing and recovered delivery. Require zero exposed held quantities and zero remaining withdrawn work.
- [ ] T161 Reconcile every settled dinner bill against final cart, order, sale and receipt in `specs/002-order-to-kitchen-integrity/quickstart.md`. Require KWD 0.000 difference, correct exact allocation and tax, accepted tip recovery, zero voided quantities, correct original and reprinted service details and no duplicate financial or preparation effects.
- [ ] T162 Verify remaining acceptance samples in `specs/002-order-to-kitchen-integrity/quickstart.md`. Run 20 completed or cancelled multi-batch orders, 20 abandoned selections, 20 handovers, 20 interrupted or repeated sends, ten repeated settlements, 20 conflicting actions and ten failed automatic submissions. Require Q1 departure and paid retention within 2 seconds. Verify FR-035a release within 2 seconds of completion or cancellation, both active-reservation outcomes and retained ownership during interrupted completion.
- [ ] T163 Run `specs/002-order-to-kitchen-integrity/quickstart.md` section 22 against all changed routes, calculations, reports, receipts, replays, WebSocket and SSE paths. Repeat the unchanged two-tenant deletion operation. Confirm zero unauthorized reads, changes, calculation inputs, submissions, acknowledgements, settlement effects or live delivery.
- [ ] T164 Run every applicable focused suite in `specs/002-order-to-kitchen-integrity/quickstart.md`, shared allocation and exact-text tax suites and the dedicated K2 race suite against its verified local target. Run `npx tsc --noEmit --incremental false -p .`, `npx eslint .`, `npm run validate:migrations` and `npx jest --ci` from the repository root. Require zero lint errors. Record actual counts, full-suite results, concurrency execution and isolated rerun evidence.
- [ ] T165 Apply `clean-code-guard`, `test-guard`, `docs-guard` and `waleed-security-reviewer` against `.specify/memory/constitution.md` and `docs/pospay/PIPELINE.md`. Record findings and dispositions. Verify B1–B7 original failures and passing regressions, price activity, reservation-aware release, shared allocation, exact-text tax, per-user reporting, tenant isolation, lifecycle FKs, financial parity, translation parity, responsive evidence and SC-001–014.
- [ ] T166 Complete independent Codex sol read-only review followed by debate under the approved K3 routing. The interim rule requires a model outside the implementer's family and never M4 when MiniMax implements. Resolve findings, repeat affected suites and all gates and observe the three-round local limit. The lead commits and opens the PR with station acceptance evidence. The PM requests GitHub Codex review and merges after findings and CI are resolved. Ops performs the prescribed read-only checks.

**Delivery checkpoint**: All seven stories and SC-001–014 have recorded implementation evidence. The complete restaurant pilot G3 rehearsal remains separate.

---

## Dependencies and execution order

### PR dependencies

| Delivery | Required predecessor | Completion condition |
|---|---|---|
| PR 1 | Owner answers K1–K3, repeated analysis, station 1.10 and merged B9 with fix (a), passing parity comparison and fix (b) | Original B1–B7 failures, B1–B3 fixes, applicable B4 work, migration, lifecycle safety, exact allocation and tax, price audit, reservation-aware release, corrections, individual preparation protection, both atomic settlement writers, parity, Q1 rollback, Q10 protection, legacy replay, event authorization and snapshots verified |
| PR 2 | Merged PR 1 | B4 and B7 recovery, handover, connected reconciliation and B14 verified |
| PR 3 | Merged PR 2 | B5 and B6, reporting, receipts, complete responsive matrix and SC-001–014 verified |

### Phase dependencies

| Phase | Depends on | Enables |
|---|---|---|
| 1 — Setup | Owner decisions and verified payments integration base | Executable B1–B7 baseline and financial comparison |
| 2 — Foundation | Phase 1 including T176 | Tenant-safe persistence and exact financial projection |
| 3 — US1 | Phase 2 | Explicit submission and protected publication |
| 4 — US2 | Phases 2–3 | All service types, header edits, safe ownership and complete interactive MVP |
| 5 — US3 and individual protection | Phases 2–4 | Audited corrections, notices and allocation-aware preparation |
| 6 — US4 | Phases 3–5 and verified payments base | Atomic payment, cancellation, snapshots, parity, compatibility and departure |
| 7 — PR 1 delivery | Phases 1–6 | Independently safe first merge |
| 8 — PR 2 setup | Merged PR 1 | Restored B4 and B7 evidence and implementation base |
| 9 — US5 | Phase 8 | All-type handover and bounded reconciliation |
| 10 — US4 recovery | Phase 9 | Cross-device paid recovery and table-map convergence |
| 11 — PR 2 delivery | Phases 8–10 | Second merge |
| 12 — US6 | Merged PR 2 and T175 | Checked bulk preparation and complete kitchen controls |
| 13 — US3 reporting | Merged PR 2 and Phase 5 withdrawal records | Shift and daily reporting |
| 14 — US7 | Merged PR 2, PR 1 snapshots and confirmed kitchen projections | Accepted kitchen and receipt presentation |
| 15 — PR 3 delivery | Phases 12–14 | Final station acceptance and merge |

### Within each story

1. Preserve original failure evidence from T176.
2. Write failing contract, persistence and UI tests for the implementing slice.
3. Implement validated models and shared operations before route integration.
4. Integrate routes before connecting UI controls.
5. Run focused suites and the independent story test.
6. Resolve failures before accepting the story.
7. Preserve shared-file ordering across stories and PRs.

The following sequences are mandatory.

- T001 → T089 → T090. Establish the actual payments base and passing comparison.
- T002–T004 → T176 → shared production changes. Capture every B1–B7 regression first.
- T005 → T006 → T007–T009 → T014–T019. Verify transactional migration and existing deletion compatibility.
- T171 → T168 → T023. Failing allocation tests, shared helper and restaurant caller.
- T172 → T173 → T023. Failing exact-text tax tests, compatible helper implementation and restaurant caller.
- T167 → T073 → T075–T076. Failing financial regressions, locked comparison and both settlement writers.
- T040 → T043 → T056 and T077. Failing ownership and release cases before implementation.
- T049 → T055–T056. Failing price-change and withdrawal evidence before implementation.
- T174 → T175 → T079 and T129. Failing individual preparation protection before the allocation model ships.
- T111 → T114 → T075–T076. Legacy replay compatibility before changed writers.
- T147 → T075–T076. Snapshot persistence evidence and writers in the same PR.
- T075–T077 → T091 → T086. Repeat financial parity and settlement races before PR 1 delivery.
- T097–T098 → T107–T109. Bounded reconciliation and interruption recovery tests before implementation.

### Parallel execution examples

| Story | Independent work that can run together | Integration boundary |
|---|---|---|
| Foundation | T007–T013, T167, T171 and T172 after their fixture prerequisites | Verify both exact money and tax helpers before T023. |
| US1 | T026–T029 and T099 | Join before publishing kitchen changes. |
| US2 | T039–T041 and T169 | Join before T042–T045 and T170. |
| US3 | T047–T052 and T174 | Join before correction and individual transition implementation. |
| US4 | T062–T071 and T147 | Run T111 after T067. Complete T114 before changed settlement writes. |
| US5 | T092–T098 | Join at T100. |
| US4 recovery | T112–T113 | Join at T115. |
| US6 | T123–T127 | Join at T128. |
| US3 reporting | T135–T140 | Join at T141 before aggregate implementation. |
| US7 | T148–T149 after shared kitchen test-file work | Join at T150. |

T020–T022 can run independently after the applicable schema work. T173 follows T020 because both touch tax recalculation.

Reporting tests in Phase 13 can run alongside independent kitchen tests.

Serialize edits to shared routes, `src/lib/pos/restaurant-kitchen.ts`, `src/lib/pos/restaurant-bill.ts`, `src/lib/pos/checkout-intent.ts`, POS and kitchen pages, shared test files and translation files.

## Implementation strategy

### MVP first

1. Complete the owner and payments prerequisites.
2. Capture executable B1–B7 failures in T176 before shared implementation.
3. Complete foundation, including T167–T168 and T171–T173.
4. Verify the shared discount helper and exact-text tax results before T023.
5. Complete US1 submission work and T099 event authorization.
6. Complete US2 first-item table claim, assignment and header persistence.
7. Demonstrate the four-unit first batch, empty-send no-op and independent second batch.
8. Continue through US3, individual preparation protection and US4 before proposing the first merge.
9. Verify legacy compatibility, snapshots, parity, linked-tip recovery and settlement races in PR 1.

US1 and the required US2 table claim form the smallest independently demonstrable interactive increment.

PR 1 is the smallest independently shippable increment because held work requires atomic settlement and allocation-aware preparation protection.

### Incremental delivery

1. **PR 1** establishes authoritative bills, shared exact allocation and tax, explicit submission, audited corrections, reservation-aware release, tenant-safe persistence, protected individual preparation, event delivery, compatibility, parity and atomic settlement.
2. **PR 2** adds cross-device handover, recovery and bounded reconciliation.
3. **PR 3** completes preparation commands, receipts, void reports and station acceptance.

Do not introduce a separate event store, retry framework, payment writer, release flag or temporary settlement mechanism.

Preserve the payments-owned generic retail path and existing company-only table directory.

### Task inventory

| Scope | Tasks | Count |
|---|---|---:|
| Setup and foundation | T001–T025, T167–T168, T171–T173, T176 | 31 |
| US1 | T026–T038, T099 | 14 |
| US2 | T039–T046, T169–T170 | 10 |
| US3 | T047–T061, T135–T146 | 27 |
| US4 | T062–T083, T111–T117 | 29 |
| US5 | T092–T098, T100–T110 | 18 |
| US6 | T123–T134, T174–T175 | 14 |
| US7 | T147–T154 | 8 |
| Parity and PR delivery phases | T084–T091, T118–T122, T155–T166 | 25 |
| **Total** | **T001–T176** | **176** |

| Delivery | Numbered tasks |
|---|---:|
| PR 1 | 105 |
| PR 2 | 28 |
| PR 3 | 43 |
| **Total** | **176** |

## Coverage

The revised specification contains 67 functional requirements and 14 measurable success criteria.

The table identifies direct implementation and verification tasks.

T002–T006 provide supporting fixtures, observations, workflow discovery and migration replay infrastructure. T025 preserves existing regression coverage. T086–T088, T120–T122 and T164–T166 provide delivery gates and review evidence.

T176 supplies original failure evidence for B1–B7. The story-specific tests retain the corresponding assertions.

| Requirement | Task IDs |
|---|---|
| FR-001 | T026, T030–T031, T036, T039, T044–T045, T176 |
| FR-002 | T028–T031, T034, T036–T037, T053–T056, T059, T169–T170 |
| FR-003 | T039, T041–T045, T092–T094, T100–T103, T176 |
| FR-004 | T039, T042–T044, T062, T065, T075–T077 |
| FR-005 | T039–T044 |
| FR-006 | T007–T008, T014, T040, T043–T045, T067, T176 |
| FR-007 | T029, T034, T036–T037 |
| FR-008 | T028, T033, T036–T037, T039, T044, T176 |
| FR-009 | T026–T027, T032–T033 |
| FR-010 | T027, T035, T097–T099, T107–T109, T160 |
| FR-011 | T015, T026, T032, T034 |
| FR-012 | T027–T028, T032–T033, T036, T080 |
| FR-013 | T012, T024, T027, T032–T033, T067, T080, T105 |
| FR-014 | T026, T028, T033, T035–T037, T071 |
| FR-015 | T047, T053–T056, T059 |
| FR-016 | T047, T054, T056, T059 |
| FR-017 | T047, T054–T056 |
| FR-018 | T047, T050, T054–T056, T058–T060 |
| FR-019 | T048, T053–T056, T059 |
| FR-020 | T050–T051, T058–T061, T109 |
| FR-021 | T012, T016, T048–T050, T054–T056 |
| FR-022 | T049, T053–T056, T060, T067, T077 |
| FR-022a | T016, T049, T055, T135–T146, T159 |
| FR-023 | T047, T052–T057, T113, T116 |
| FR-024 | T032, T123, T129, T174–T175 |
| FR-025 | T054, T123, T129, T174–T175 |
| FR-026 | T123–T124, T128–T130, T133, T176 |
| FR-027 | T124, T126–T127, T130, T132–T134, T174–T176 |
| FR-028 | T124, T126–T127, T130, T132–T133 |
| FR-029 | T069, T079, T123, T125, T129–T131, T133, T174–T175 |
| FR-030 | T069, T079, T125, T131, T174–T175 |
| FR-031 | T062–T063, T074–T076, T081–T082, T162 |
| FR-032 | T062, T069, T074–T076, T079, T082, T162 |
| FR-033 | T062, T077, T082 |
| FR-034 | T049–T050, T062, T074, T077, T082, T176 |
| FR-035 | T040, T043, T062, T067, T077, T112–T113, T115–T116, T162 |
| FR-035a | T040, T043, T056, T062, T077, T113, T116, T162 |
| FR-036 | T017, T063, T067, T073–T077, T089–T091, T111, T114–T115 |
| FR-037 | T067, T070, T074–T077, T081–T082, T089–T091, T111–T112, T114–T115 |
| FR-038 | T067–T068, T077–T078 |
| FR-039 | T092–T095, T100–T103, T116, T176 |
| FR-040 | T092–T095, T100–T104 |
| FR-041 | T093, T103–T106, T119, T169–T170 |
| FR-041a | T066, T070, T075, T081, T092, T094, T100–T103, T114 |
| FR-042 | T040, T094–T096, T103, T105–T106 |
| FR-043 | T012, T024, T095–T096, T105–T106 |
| FR-044 | T035, T058, T097–T099, T107–T109, T113, T116, T158 |
| FR-045 | T097–T098, T105, T107–T109, T119, T158 |
| FR-046 | T147–T148, T150–T151, T154, T176 |
| FR-047 | T147–T148, T150–T151, T154, T176 |
| FR-048 | T017, T075–T076, T147, T149, T152–T154, T176 |
| FR-049 | T017, T067, T075–T076, T147–T149, T152–T153 |
| FR-050 | T064–T065, T090–T091, T149, T153, T161, T167 |
| FR-050a | T011, T023, T048, T054, T064, T073, T075–T076, T093, T103 |
| FR-050b | T049, T053, T055–T056, T059, T135, T141, T159 |
| FR-051 | T011, T023, T031, T053–T056, T065, T073, T167–T173 |
| FR-052 | T011, T023, T049, T055, T072–T076, T135, T141, T167–T168, T171–T173 |
| FR-053 | T047–T049, T052, T055–T057, T065, T073–T076, T090–T091, T149, T161, T167–T173 |
| FR-054 | T065, T072–T076, T167, T173 |
| FR-055 | T001, T065–T067, T072–T077, T089–T091 |
| FR-056 | T007–T010, T013–T022, T024, T163 |
| FR-057 | T010, T012–T013, T020–T024, T035, T040, T043, T049–T050, T066–T069, T099, T107–T109, T139, T147, T163, T169, T174–T175 |
| FR-058 | T010, T013, T022, T035, T050, T092, T097–T099, T100, T107–T109, T139, T147, T163 |
| FR-059 | T038, T046, T061, T083, T110, T117, T134, T146, T154 |
| FR-060 | T004, T084, T113, T118, T155–T157 |
| FR-061 | T004, T037, T045, T084, T101, T118, T145, T155–T157 |
| FR-062 | T084, T118, T137, T144–T145, T153, T157 |
| SC-001 | T026–T027, T035, T097–T098, T107–T109, T158, T160 |
| SC-002 | T026–T027, T035, T097–T098, T107–T109, T158, T160 |
| SC-003 | T047–T051, T054–T056, T058–T060, T097–T098, T107–T109, T160 |
| SC-004 | T047, T064–T065, T073–T076, T090–T091, T149, T153, T161, T167–T168, T171–T173 |
| SC-005 | T040, T043, T062, T069, T074–T077, T079, T112–T113, T115–T116, T162 |
| SC-006 | T123–T126, T128–T133, T158 |
| SC-007 | T092–T095, T100–T106, T119, T162 |
| SC-008 | T027, T063, T067, T090–T091, T096, T105, T111, T114, T119, T162 |
| SC-009 | T012, T024, T067, T095, T106, T119, T162 |
| SC-010 | T017, T075–T076, T147–T154, T161 |
| SC-011 | T007–T013, T019–T022, T035, T049–T050, T097–T099, T139, T147, T163 |
| SC-012 | T004, T084, T113, T118, T145, T155–T157 |
| SC-013 | T049, T055, T135–T146, T159 |
| SC-014 | T063, T074–T076, T085, T162 |
