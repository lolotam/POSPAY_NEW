# Tasks: Order-to-kitchen integrity (station 5.0)

**Input**: Design documents from `specs/002-order-to-kitchen-integrity/`

**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md), [data-model.md](data-model.md), [contracts/](contracts/), [quickstart.md](quickstart.md), [constitution.md](../../.specify/memory/constitution.md)

**Delivery**: Three ordered heavy PRs. The PM merges each independently.

**Tests**: Mandatory under Constitution III. Write and run each regression before its corresponding implementation. Record the original failure and subsequent passing result.

## Format and execution rules

- `[P]` identifies tasks that can run concurrently after their prerequisites are satisfied, with separate files and no unresolved dependencies.
- `[US1]` through `[US7]` identify the user stories in [spec.md](spec.md).
- Paths are relative to the repository root. New files are identified by their creation tasks.
- Task IDs remain stable across revision. T167–T171 are inserted into their implementing phases. Execute tasks in phase order.
- T099, T111, T114 and T147 retain their original IDs and move to PR 1.
- Every database behaviour test uses a `*.pglite.test.ts` file beginning with `/** @jest-environment node */`. Use real migrated tables, `createMigratedPglite`, `pgliteAsPool`, restricted tenant roles and actual handlers.
- Every tenant-data change requires two-tenant coverage, separate authorized and unauthorized branches, explicit tenant predicates, reference validation and concealment checks. Mock only authentication and external effects where necessary.
- Exercise the existing privileged tenant-deletion operation separately under the justified deviation in [plan.md](plan.md#complexity-tracking).
- Run failing tests before changing their corresponding production code. Capture all affected regressions before a shared fix.
- Use exact GCC money through `@/lib/money`, decimal text, bigint minor units and half-up rounding per line. Respect the currency's minor-unit scale. KWD uses three decimals.
- For every frontend task, follow `.agents/skills/ui-sdk/SKILL.md` and `node_modules/@ui-sdk/react/docs/llms.txt`. Consult relevant component documentation, `core.md` and `rendering.md` for new compositions. Preserve existing props and exports.
- Every changed phone table retains all columns, uses a smaller font than larger screens and scrolls inside its own container. Never replace a table with cards.
- Follow [PIPELINE.md](../../docs/pospay/PIPELINE.md) for focused briefs, independent test authorship and implementation routing. The lead reviews the diff, runs gates and commits. Implementers never commit or push.
- Use disposable local fixtures only. No production writes, deployment changes, manual production migration or historical cleanup.

---

## PR 1 — B1–B3, submission and settlement integrity

**Gate and dependencies**: Reuse station 1.10. Rebase on the actual merged B9 writer before integrating either settlement path. The inspected cash-only implementation is not the integration base. Obtain the PM-assigned migration number at PR time. Coordinate shared payment and cart files with their owners.

Both settlement integrations, exact restaurant money, Q1 visibility, cancellation withdrawals, paid guards, failed-send rollback, snapshot persistence, legacy sale replay and event authorization are mandatory in PR 1.

### Phase 1: Setup

**Purpose**: Establish the integration base, regression fixtures and independent verification workflow.

- [ ] T001 Confirm the merged B9 transaction boundaries, tender contract, opening locks, permissions and financial effects in `src/app/api/sales/route.ts`, `src/app/api/restaurant-orders/[id]/route.ts` and `src/lib/pos/open-shift.ts` against `specs/002-order-to-kitchen-integrity/contracts/settlement-and-reporting.md`. Keep settlement integration on hold while the merged writer is unavailable.
- [ ] T002 Prepare isolated two-tenant A1/A2/B fixtures from `specs/002-order-to-kitchen-integrity/quickstart.md` using `src/app/api/__tests__/restaurant-order-sale-link.pglite.test.ts` and `src/lib/db/test-support/replay-migrations.ts`. Include two independent cashier openings and a permitted actor without an opening.
- [ ] T003 [P] Record pre-change B1–B7 observations, detached Hold/Recall, menu repricing, floating restaurant discount allocation, client tax persistence and mixed-line ambiguity from `docs/pospay/RESTAURANT_PILOT_READINESS.md` and `specs/002-order-to-kitchen-integrity/quickstart.md` in the implementation briefs.
- [ ] T004 [P] Create new test file `e2e/tests/ui-workflows/order-to-kitchen.spec.ts` using `e2e/tests/ui-workflows/ui-helpers.ts`. Prepare separate cashier, kitchen and unauthorized contexts, both languages, all four widths, table font and overflow assertions, confirmation-to-display timing and a verified disposable local target.

**Checkpoint**: Integration assumptions and fixtures are documented. Capture applicable failures before changing shared behaviour.

### Phase 2: Foundational — persistence, isolation and shared operations

**Purpose**: Establish database integrity, tenant boundaries, exact accepted-bill calculation and transaction infrastructure.

#### Tests first

- [ ] T005 Create new test file `src/lib/db/__tests__/order-to-kitchen-replay.pglite.test.ts` with failing predecessor cutoff, transactional pending replay, injected statement failure and unchanged default full-replay tests.
- [ ] T006 Extend `src/lib/db/test-support/replay-migrations.ts` with a test-only journal cutoff and transactional pending replay. Preserve the full-replay interface. Verify T005.
- [ ] T007 [P] Create new test file `src/lib/db/__tests__/order-to-kitchen-migration.pglite.test.ts` covering both tenants, valid and edited legacy allocations, nullable historical quantities and batch numbers, empty headers, occupied-table linkage, repeat-safe predicates, constraints, indexes, RLS and complete replay.
- [ ] T008 [P] Create new test file `src/lib/db/__tests__/order-to-kitchen-migration-rollback.pglite.test.ts` for ambiguous ownership, duplicate allocations, mismatched ancestry, contradictory sale links and late migration failure. Assert complete rollback of schema and both tenants' business data.
- [ ] T009 [P] Create new test file `src/lib/billing/__tests__/delete-tenant-restaurant.pglite.test.ts` exercising the protected privileged deletion operation with an occupied table, linked completed sale, sale items, performers, price activity, submitted work, withdrawals and notices. Verify preservation of the second tenant and billing safeguards.
- [ ] T010 [P] Create new test file `src/app/api/__tests__/order-to-kitchen-isolation.pglite.test.ts` for foreign item, tax template, template child, account, modifier group, modifier association, staff, opening, register, warehouse, balance, sale and reconciliation references.
- [ ] T011 [P] Create new test file `src/lib/pos/__tests__/restaurant-bill.pglite.test.ts` for GCC precision, half-up rounding, inclusive, exclusive and exempt taxes, discounts, tips, overrides, modifier-inclusive pricing, performer shares and rejection of inconsistent submitted amounts.
- [ ] T012 [P] Create new test file `src/app/api/__tests__/order-to-kitchen-commands.pglite.test.ts` for authenticated reservations, exact resource and request hashes, revoked membership, branch-aware replay, strict timestamp equality, future versions, monotonic millisecond versions, rollback and deferred effects.
- [ ] T013 [P] Extend `src/__tests__/branch-scope-ratchet.test.ts` and `src/app/api/__tests__/branch-scope-child-writes.pglite.test.ts` with failing coverage for the audit table, new handlers, mismatched parent-child references and concealed resources.
- [ ] T171 [P] Create new test file `src/lib/money/__tests__/allocate-discount.test.ts`. Import `allocateDiscount` from `@/lib/money`. Write and run failing unit tests for largest-remainder distribution, deterministic input-order ties, zero discount, discount equal to total, zero-valued lines, all-zero lines, invalid excessive discounts, KWD at three decimals and AED at two decimals. Verify exact sum preservation and output order. Record the failure before T168.
- [ ] T167 [P] Create new test file `src/app/api/__tests__/order-to-kitchen-exact-money.pglite.test.ts`. Reproduce incorrect restaurant money behaviour before the fix. Cover one-fils discrepancies, largest-remainder allocation, reordered inputs, excessive discounts, mixed tax, exemption, manipulated client tax and discount values and equal-grand-total substitutions through both settlement writers.

#### Implementation

- [ ] T014 Define the order, table and billable-line constraints in `src/lib/db/schema.ts` following [data-model.md](data-model.md), specifically `restaurant_orders.discount_type`, `restaurant_orders.discount_value`, `restaurant_orders.discount_amount`, `restaurant_orders.discount_reason`, `restaurant_orders.tenant_id`, `restaurant_orders.branch_id`, `restaurant_orders.table_id`, `restaurant_orders.status`, `restaurant_orders.sale_id`, `restaurant_orders.updated_at`, `restaurant_tables.current_order_id`, `restaurant_tables.occupied_at`, `restaurant_order_items.id`, `restaurant_order_items.tenant_id`, `restaurant_order_items.order_id`, `restaurant_order_items.quantity`, `restaurant_order_items.unit_price`, `restaurant_order_items.modifiers`, `restaurant_order_items.notes`, `restaurant_order_items.status` and `restaurant_order_items.performers`. Include the partial unique running-table assignment index.
- [ ] T015 Extend `src/lib/db/schema.ts` with plural `restaurantOrdersRelations.kitchenOrders`, tenant-qualified relationships and indexes following [data-model.md](data-model.md), specifically `kitchen_orders.id`, `kitchen_orders.tenant_id`, `kitchen_orders.restaurant_order_id`, `kitchen_orders.batch_no`, `kitchen_orders.status`, `kitchen_orders.left_screen_at`, `kitchen_orders.created_at`, `kitchen_orders.updated_at`, `kitchen_order_items.id`, `kitchen_order_items.tenant_id`, `kitchen_order_items.kitchen_order_id`, `kitchen_order_items.restaurant_order_item_id`, `kitchen_order_items.submitted_quantity`, `kitchen_order_items.legacy_baseline_quantity` and `kitchen_order_items.status`. Add the tenant-qualified update-time reconciliation index.
- [ ] T016 Define `restaurant_order_item_voids` in `src/lib/db/schema.ts` with the constraints and indexes in [data-model.md](data-model.md) for `restaurant_order_item_voids.id`, `restaurant_order_item_voids.tenant_id`, `restaurant_order_item_voids.branch_id`, `restaurant_order_item_voids.correction_id`, `restaurant_order_item_voids.restaurant_order_id`, `restaurant_order_item_voids.restaurant_order_item_id`, `restaurant_order_item_voids.kitchen_order_item_id`, `restaurant_order_item_voids.quantity`, `restaurant_order_item_voids.unit_price`, `restaurant_order_item_voids.value`, `restaurant_order_item_voids.reason`, `restaurant_order_item_voids.voided_by`, `restaurant_order_item_voids.voided_at`, `restaurant_order_item_voids.pos_opening_entry_id`, `restaurant_order_item_voids.acknowledged_by` and `restaurant_order_item_voids.acknowledged_at`.
- [ ] T017 Add settlement snapshots and the partial non-void, non-return uniqueness constraint in `src/lib/db/schema.ts` covering `sales.tenant_id` with `sales.restaurant_order_id`. Add `sales.restaurant_order_no`, `sales.restaurant_order_type`, `sales.restaurant_table_name`, `sales.restaurant_server_name`, `sale_items.restaurant_order_item_id`, `sale_items.restaurant_modifiers` and `sale_items.restaurant_notes`.
- [ ] T018 Create one migration, `drizzle/NNNN_restaurant_kitchen_integrity.sql` using the next free number, assigned by the PM, and a contiguous `drizzle/meta/_journal.json` entry with a strictly later `when`. Implement T014–T017, tenant-qualified keys, RLS, branch policies, ancestry validation and repeat-safe ownership linkage. Preserve legacy history. Reject ambiguity. Omit embedded `BEGIN` and `COMMIT`. Verify T007–T008.
- [ ] T019 [P] Update `cascadeDeleteTenant` in `src/lib/billing/delete-tenant.ts` inside its existing privileged `db.transaction`. Preserve subscription, tenant and payment locks and unsettled-payment checks. Filter every tenant-owned statement by `tenant_id`. Never read tenant-owned rows by ID alone. Clear table and sale cycles, handle sale-item references and remove withdrawals before allocations. Verify T009 and the justified deviation in [plan.md](plan.md#complexity-tracking).
- [ ] T020 [P] Qualify tax and modifier reads in `src/lib/utils/tax-template-resolver.ts`, `src/lib/utils/tax-recalculate.ts` and `src/lib/pos/profile-rules.ts`. Pass tenant identity through `src/app/api/work-orders/[id]/parts/route.ts` and `src/app/api/work-orders/[id]/services/route.ts` without changing their calculation policies.
- [ ] T021 [P] Qualify opening headers and every nested tenant-owned read in `src/app/api/pos-opening-entries/[id]/route.ts`. Preserve `visibleRow` and the existing detail audience. Verify T010.
- [ ] T022 [P] Register the audit table and new restaurant and kitchen handlers in `src/lib/branches/scope-coverage.ts`. Reuse `src/lib/db/tenant-context.ts`, `src/lib/db/with-auth-tenant.ts` and `src/lib/branches/scope.ts`. Preserve company-only table discovery.
- [ ] T168 After T171 fails, implement `allocateDiscount(lineTotals, discount, currency)` in `src/lib/money/money.ts`. Export it through the existing `src/lib/money/index.ts` entry point for `@/lib/money`. Build it on `allocate(discount, lineTotals, currency)`. Return exact monetary shares in input order. Validate bounds and handle zero and full discounts at the currency's scale. Keep tax and restaurant logic outside the helper. Verify T171 passes before T023. Leave retail POS integration to payments.
- [ ] T023 After T168 passes, create `src/lib/pos/restaurant-bill.ts` for the accepted bill and exact settlement projection. Sort eligible lines by stable identity. Call `allocateDiscount(lineTotals, discount, currency)` from `@/lib/money`. Subtract the returned shares and call the existing tax helpers in `src/lib/utils/tax-template.ts` and `src/lib/utils/tax-recalculate.ts` for half-up tax per discounted line. Preserve exact text through calculation. Reuse `src/lib/utils/money-values.ts`, `src/lib/pos/cart-money.ts` and existing profile rules. Validate shares with `src/lib/sales/performers.ts` and `src/lib/branches/staff.ts`. Apply the rules for `restaurant_order_items.item_id`, `restaurant_order_items.item_name`, `restaurant_order_items.unit_price`, `restaurant_order_items.modifiers`, `restaurant_order_items.performers`, `restaurant_orders.subtotal`, `restaurant_orders.discount_amount`, `restaurant_orders.tax_amount`, `restaurant_orders.tax_breakdown`, `restaurant_orders.tip_amount`, `restaurant_orders.delivery_fee` and `restaurant_orders.total`.
- [ ] T024 Establish shared scoped order locking, exact version comparison, monotonic version advancement and transaction-bound command handling in `src/lib/pos/restaurant-bill.ts`. Reuse `src/lib/idempotency/server.ts`, `src/lib/branches/operations.ts` and `src/lib/effects/scope.ts`. Resolve authorized replay before stale checks. Preserve opening-first lock ordering.
- [ ] T025 Update affected fixture requests and assertions in `src/app/api/__tests__/restaurant-order-sale-link.pglite.test.ts`, `src/app/api/__tests__/qa-shift-restaurant-order.pglite.test.ts`, `src/app/api/__tests__/money-jsonb.pglite.test.ts`, `src/app/api/__tests__/branch-round1-fixes.pglite.test.ts`, `src/app/api/__tests__/branch-scope-stock-oracle.pglite.test.ts`, `src/app/api/__tests__/branch-scope-strict-404.pglite.test.ts` and `src/app/api/__tests__/branch-scope-round2-regressions.pglite.test.ts` for first-line creation, versions and plural batches. Preserve every original money, authorization, stock and replay invariant.

**Checkpoint**: Migration replay, rollback, protected deletion, shared discount allocation, isolated pricing and the restaurant bill caller are verified. Complete both settlement integration cases from T167 in Phase 6.

### Phase 3: US1 — Send a dine-in order in batches (P1) — MVP

**Goal**: Persist a table bill without starting preparation. Send all outstanding quantities exactly once per accepted batch.

**Independent test**: Select T7, add the four-unit KWD 4.750 dinner bill, send, attempt an empty send, add Kunafa and Orange Juice and send again. Verify two distinct tickets and preserved first-batch progress.

#### Tests first

- [ ] T026 [P] [US1] Create new test file `src/app/api/__tests__/order-to-kitchen-submission.pglite.test.ts`. Reproduce B1. Assert zero kitchen work during creation and addition, one complete numbered batch per non-empty send, immutable allocation identities, empty-send semantics and preserved earlier preparation.
- [ ] T027 [P] [US1] Create new test file `src/app/api/__tests__/order-to-kitchen-submission-retry.pglite.test.ts` for double taps, concurrent keys, replay, response loss, stale versions, partial insertion failure and exactly one server-side creation publication per committed batch.
- [ ] T028 [P] [US1] Create new test file `src/app/c/[slug]/pos/__tests__/order-to-kitchen-send.test.tsx` for real Send requests, initial save failure, rapid additions, pending-action protection, confirmed quantities, empty sends and malformed or rejected responses.
- [ ] T029 [P] [US1] Extend `src/components/pos/__tests__/CartPanel.test.tsx` and `src/components/restaurant/__tests__/restaurant-i18n.test.tsx` with failing assertions for sent and held quantities, stable identities, pending changes, visible errors, translated controls and keyboard operation.
- [ ] T099 [P] [US1] Extend `src/app/api/__tests__/ws-scope.pglite.test.ts`, `src/lib/websocket/__tests__/branch-delivery.test.ts` and `src/lib/websocket/__tests__/company-only-delivery.test.ts` with failing authorization tests for restaurant, kitchen and table events. Cover tenant, branch, action permission, revoked membership, permission loss and branch loss on WebSocket and SSE. Require zero unauthorized identities, instructions or paid-state delivery.

#### Implementation

- [ ] T030 [US1] Extend `src/lib/validation/schemas/restaurant.ts` and use `src/lib/validation/helpers.ts` to validate non-empty creation, stable references, positive initial quantities, exact prices, performer assignments, `expectedUpdatedAt` and a send request without client-selected allocations.
- [ ] T031 [US1] Update `src/app/api/restaurant-orders/route.ts` and `src/app/api/restaurant-orders/[id]/items/route.ts` to save the bill and initial lines atomically without kitchen writes. Retain existing opening lookup and `resolveBranch` route logic, check branch access and pass the resolved branch to the typed `restaurantOrderInsert` helper. Validate references and use the shared calculation.
- [ ] T032 [US1] Create `src/lib/pos/restaurant-kitchen.ts` for transaction-bound allocation reads, legacy baselines, outstanding quantity and numbered batch creation. Apply [data-model.md](data-model.md) rules for `restaurant_order_items.id`, `restaurant_order_items.quantity`, `kitchen_orders.batch_no`, `kitchen_orders.updated_at`, `kitchen_order_items.id`, `kitchen_order_items.submitted_quantity`, `kitchen_order_items.legacy_baseline_quantity` and `kitchen_order_items.status`. Start new allocations pending.
- [ ] T033 [US1] Create `src/app/api/restaurant-orders/[id]/send/route.ts` with `manageRestaurantOrders`, station 1.10 reservation, locked exact version, full outstanding submission and confirmed `{ order, batch, sentQuantity }` response. Return a successful null batch for zero outstanding work.
- [ ] T034 [US1] Update `src/app/api/restaurant-orders/route.ts`, `src/app/api/restaurant-orders/[id]/route.ts` and `src/app/api/restaurant-orders/[id]/items/route.ts` to return authorized plural batches, positive billable lines, stable `restaurant_order_items.id`, accepted prices, sent, unsent and voided quantities, totals and version.
- [ ] T035 [US1] Implement current tenant, membership, branch and action authorization before delivery in `src/lib/websocket/events.ts`, `src/lib/websocket/server.ts` and `server.ts`. Publish committed changes through `src/lib/websocket/broadcast.ts` and `src/lib/effects/scope.ts`. Verify T099 before exposing new payloads. Emit exactly one branch-scoped creation per committed batch and none for saves, empty sends, failures or replays.
- [ ] T036 [US1] Replace the toast-only `handleSendToKitchen` and unchecked addition flow in `src/app/c/[slug]/pos/page.tsx`. Persist the first addition, serialize later additions, retain confirmed state on failure and use `restaurantOrderItemId` separately from `cartLineId` in `src/components/pos/types.ts`.
- [ ] T037 [US1] Convert touched controls in `src/components/pos/CartPanel.tsx` and `src/components/restaurant/OrderDetailDrawer.tsx` to ui-sdk. Display confirmed quantities, pending changes, empty-send feedback and visible errors. Preserve complete smaller-font phone tables with internal scrolling.
- [ ] T038 [P] [US1] Add matching submission, quantity and save-state messages in `messages/ar/restaurant.json`, `messages/en/restaurant.json`, `messages/ar/pos.json` and `messages/en/pos.json`.

**Checkpoint**: US1 independently demonstrates explicit submission, producer uniqueness and authorized delivery. PR 1 remains incomplete until settlement and retry protection are integrated.

### Phase 4: US2 — Send takeaway, delivery and pre-table orders (P1)

**Goal**: Persist every service type from the first confirmed addition. Attach and edit an existing bill safely.

**Independent test**: Create takeaway at KWD 3.500, delivery without optional details and pre-table dine-in at KWD 2.250. Assign T1 to the existing dine-in order. Verify unchanged lines and one correct submission per order.

#### Tests first

- [ ] T039 [P] [US2] Create new test file `src/app/api/__tests__/order-to-kitchen-service-types.pglite.test.ts`. Reproduce B2 for all service types, optional delivery details, pre-table persistence, assignment, pre-send type changes, missing-table refusal on send, close and payment, and immutable type and table after first submission.
- [ ] T040 [P] [US2] Create new test file `src/app/api/__tests__/order-to-kitchen-table-claim.pglite.test.ts`. Reproduce abandoned-selection B4. Cover available and reserved first-item claims, unavailable and inactive tables, simultaneous claims, transaction and counter rollback, eligible server inheritance, matching-pointer release and company-only assignment. Write failing FR-035a tests for release to `reserved` with a pending or confirmed reservation for the same table and current business date, and release to `available` without one. Include inactive, foreign and other-date reservations. Record both failures before T043.
- [ ] T041 [P] [US2] Create new test files `src/app/c/[slug]/pos/__tests__/order-to-kitchen-service-types.test.tsx` and `src/components/restaurant/__tests__/order-creation.test.tsx` for pre-table entry, type switching, reserved selection, failed assignment, preserved input and initial item collection in Orders and waitstaff.
- [ ] T169 [P] [US2] Create new test files `src/app/api/__tests__/order-to-kitchen-header-edits.pglite.test.ts` and `src/app/c/[slug]/pos/__tests__/order-to-kitchen-header-edits.test.tsx`. Cover confirmed customer assignment and clearing, exemption changes, tips, fixed and percentage discounts, reasons, delivery address, phone, notes and fee. Verify exact recalculation, authorized scope, stale rejection, replay and UI rollback after save failure.

#### Implementation

- [ ] T042 [US2] Update creation and header-edit schemas in `src/lib/validation/schemas/restaurant.ts`. Permit unassigned dine-in and optional delivery details. Reject inapplicable table references. Support explicit permitted clearing and action-specific table requirements.
- [ ] T043 [US2] After T040, implement transactional company-authorized claim, attachment and conditional release in `src/lib/pos/restaurant-bill.ts`, `src/app/api/restaurant-orders/route.ts` and `src/app/api/restaurant-orders/[id]/route.ts`. Apply [data-model.md](data-model.md) rules for `restaurant_tables.tenant_id`, `restaurant_tables.id`, `restaurant_tables.status`, `restaurant_tables.is_active`, `restaurant_tables.current_order_id`, `restaurant_tables.occupied_at`, `restaurant_tables.server_id`, `restaurant_orders.order_type`, `restaurant_orders.table_id`, `restaurant_orders.server_id`, `reservations.tenant_id`, `reservations.table_id`, `reservations.reservation_date` and `reservations.status`. Lock tables in stable order. Claim available and reserved tables on first saved work. At release, restore `reserved` when a pending or confirmed reservation exists for that table on the current business date. Otherwise restore `available`. Verify T040.
- [ ] T044 [US2] Replace selection-time creation in `handleTableSelect` and `ensureRestaurantOrder` in `src/app/c/[slug]/pos/page.tsx`. Preserve pre-table line IDs, handle disputed ownership without losing input and prevent service-type changes after submission.
- [ ] T045 [US2] Convert touched controls in `src/components/pos/TableSelector.tsx`, `src/components/pos/OrderTypeSelector.tsx`, `src/app/c/[slug]/restaurant/orders/page.tsx` and `src/app/c/[slug]/restaurant/waitstaff/page.tsx` to ui-sdk. Obtain an initial billable item before creation. Use confirmed versions. Keep complete smaller-font phone tables with internal scrolling.
- [ ] T170 [US2] Implement the validated customer, tip, discount and delivery-detail PUT in `src/app/api/restaurant-orders/[id]/route.ts` using `src/lib/pos/restaurant-bill.ts`. Synchronize confirmed header fields, recalculated totals and versions in `src/app/c/[slug]/pos/page.tsx`, `src/components/pos/CartPanel.tsx`, `src/components/pos/POSPaymentModal.tsx` and `src/components/restaurant/OrderDetailDrawer.tsx`. Preserve Q6 fee treatment. Verify T169.
- [ ] T046 [P] [US2] Add paired service-type, header-edit, assignment, discount, conflict and missing-table messages in `messages/ar/restaurant.json`, `messages/en/restaurant.json`, `messages/ar/pos.json` and `messages/en/pos.json`.

**Checkpoint**: All service types and supported header changes persist before settlement. Selection alone creates no occupancy. Table ownership remains exclusive. Release respects current active reservations.

### Phase 5: US3 — Correct quantities and retract sent items (P1)

**Goal**: Keep cart, confirmed bill and kitchen allocations consistent through corrections.

**Independent test**: Send the KWD 4.750 dinner bill. Remove one Karak Tea with a listed reason. Verify KWD 4.500 in the confirmed cart and order, one KWD 0.250 withdrawal and one remaining tea.

#### Tests first

- [ ] T047 [P] [US3] Create new test file `src/app/api/__tests__/order-to-kitchen-corrections.pglite.test.ts`. Reproduce B3's incorrect KWD 4.750 amount. Assert KWD 4.500 after correction, held-only removal, increases, held-first reductions, newest-first allocation, submitted removal and final-item termination. Compare DELETE and PUT quantity zero for held-only, submitted and mixed bills.
- [ ] T048 [P] [US3] Create new test file `src/app/api/__tests__/order-to-kitchen-replacements.pglite.test.ts`. Build a mixed line by adding two burgers, sending all two and adding three more. Replace one submitted portion using `affectedQuantity` and `affectedSentQuantity`. Verify KWD 14.750 total, KWD 3.000 withdrawal, identity preservation, held-only splits, note-only pricing, inherited performers, invalid selection, rollback and replay.
- [ ] T049 [P] [US3] Create new test file `src/app/api/__tests__/order-to-kitchen-void-audit.pglite.test.ts` for Q2, Q4, Q5 and FR-050b. Cover permission separation, listed reasons, fallback, rejected free text, actual actor, opening attribution, no-opening withdrawal, exact values, served history and paid refusal. Write and run a failing test for an authorized submitted-line change from KWD 3.000 to KWD 3.250. Require the actual user, old price, new price and time in `activity_logs`. Verify no withdrawal from the price edit alone, a subsequent KWD 3.250 withdrawal, audit rollback, unauthorized-change refusal and replay without duplicate evidence. Record the failure before T056.
- [ ] T050 [P] [US3] Create new test file `src/app/api/__tests__/order-to-kitchen-retractions.pglite.test.ts` for independent outstanding notices, original instructions, partial and full withdrawals, cancellation and departure survival, conditional acknowledgement, actor preservation, replay and unauthorized access.
- [ ] T051 [P] [US3] Create new test files `src/components/restaurant/__tests__/order-corrections.test.tsx` and `src/app/c/[slug]/restaurant/kitchen/__tests__/retractions.test.tsx` for targeted quantity selection, listed reasons, confirmed totals, failed saves, distinct notices, acknowledgement and reload.
- [ ] T052 [P] [US3] Create new test file `src/app/api/__tests__/order-to-kitchen-zero-lines.pglite.test.ts` for retained zero-quantity history, billable projections, recipe consumption, sale contents and `getMenuPerformance` distinct order counts. Verify removal equivalence under replay and permission refusal.

#### Implementation

- [ ] T053 [US3] Extend `src/lib/validation/schemas/restaurant.ts` and use `src/lib/validation/helpers.ts` for item PUT and DELETE bodies, explicit clearing, affected quantities, notes, modifier selections, price changes, performer assignments and listed cancellation reasons. Permit absolute quantity zero as removal. Reject negative quantity, ambiguous instruction changes and financial-route preparation status changes.
- [ ] T054 [US3] Implement deterministic withdrawal allocation and targeted replacement in `src/lib/pos/restaurant-kitchen.ts`. Freeze applicable legacy baselines before mutation. Preserve submitted instructions, stable `restaurant_order_items.id` and served history. Keep `restaurant_order_items.status` limited to legacy presentation. Preserve remaining preparation status and cancel fully withdrawn nonterminal work.
- [ ] T055 [US3] Enforce `manageRestaurantOrders` and active tenant-specific `sales_order` reasons in `src/lib/pos/restaurant-kitchen.ts` and `src/app/api/cancellation-reasons/route.ts`. Reuse the built-in fallback. Resolve `findOpenShiftOfCashier` before the order lock. Snapshot the current accepted `restaurant_order_items.unit_price` at withdrawal, including any authorized previous price change. Calculate immutable withdrawal values using `mulMoney`.
- [ ] T056 [US3] After T049, replace duplicated recalculation, kitchen-status propagation and destructive deletion in `src/app/api/restaurant-orders/[id]/items/[itemId]/route.ts`. Use one removal operation for DELETE and quantity-zero PUT. Audit authorized submitted-line price changes through `logActivityTx` in `src/lib/utils/activity-log.ts` inside the order transaction. Populate `activity_logs.tenant_id`, `activity_logs.user_id`, `activity_logs.action`, `activity_logs.entity_type`, `activity_logs.entity_id`, `activity_logs.metadata` and `activity_logs.created_at`. Store the order ID and exact old and new prices in metadata. Roll back on audit failure. Return confirmed identities, terminate empty bills without payment, release only matching ownership and publish committed changes. Verify T049.
- [ ] T057 [US3] Restrict header deletion in `src/app/api/restaurant-orders/[id]/route.ts` to eligible previously empty open records without retained history. Exclude zero-quantity history from `getMenuPerformance` in `src/lib/reports/business-specific.ts` and from billable and ingredient projections.
- [ ] T058 [US3] Create `src/app/api/kitchen-orders/retractions/route.ts` and `src/app/api/kitchen-orders/retractions/[id]/acknowledge/route.ts` with tenant-qualified ancestry, branch authorization, confirmation-time ordering, independent notice visibility and one-time acknowledgement.
- [ ] T059 [US3] Connect confirmed corrections in `src/app/c/[slug]/pos/page.tsx`, `src/components/pos/CartPanel.tsx`, `src/components/pos/ModifierPickerModal.tsx`, `src/components/pos/PerformerPicker.tsx`, `src/components/restaurant/OrderDetailDrawer.tsx` and `src/app/c/[slug]/restaurant/waitstaff/page.tsx`. Convert touched controls to ui-sdk. Preserve original and replacement identities.
- [ ] T060 [US3] Add a listed-reason-only withdrawal mode to `src/components/modals/CancellationReasonModal.tsx` while preserving existing callers. Display independent persistent notices and checked acknowledgement actions in `src/app/c/[slug]/restaurant/kitchen/page.tsx`.
- [ ] T061 [P] [US3] Add matching correction, price-change, reason, quantity, acknowledgement and failure messages in `messages/ar/restaurant.json`, `messages/en/restaurant.json`, `messages/ar/pos.json`, `messages/en/pos.json`, `messages/ar/sales.json` and `messages/en/sales.json`.

**Checkpoint**: Corrected bills and allocations agree immediately. Submitted price changes and withdrawals are audited. Subsequent withdrawals retain the changed accepted price. Notices remain visible until acknowledged.

### Phase 6: US4 — Clear kitchen work when a bill ends (P1)

**Goal**: Protect both settlement writers, preserve truthful kitchen visibility, prevent detached checkout and complete or cancel each bill safely.

**Independent test**: Exercise both settlement writers, failed automatic submission, cancellation, unpaid close, linked recovery, legacy work, paid delivery and table reuse. Compare financial effects, active work and ownership.

#### Tests first

- [ ] T062 [P] [US4] Create new test file `src/app/api/__tests__/order-to-kitchen-settlement.pglite.test.ts`. Reproduce B4 for unpaid close, cancellation with previous withdrawals, both financial writers, every Q1 service and batch combination, occupied-table retention during interrupted completion, conditional release, abandoned selection, final service and repeated bump. Apply the reserved and available release cases from T040 to completion and cancellation.
- [ ] T063 [P] [US4] Create new test file `src/app/api/__tests__/order-to-kitchen-settlement-rollback.pglite.test.ts`. Inject failures after header insertion, after an allocation and after automatic submission during financial writing. Run ten failed automatic submissions across both writers. Assert zero additional kitchen, sale, tender, cash, customer, loyalty, gift-card, inventory, recipe, GL, successful reservation or publication effects. Preserve the original bill, version and ownership.
- [ ] T064 [P] [US4] Create new test file `src/app/api/__tests__/order-to-kitchen-ring-prices.pglite.test.ts`. Ring a KWD 2.750 burger with KWD 0.250 Extra cheese, change both catalogue prices, disable the modifier and settle through each writer. Assert KWD 3.000, accepted instructions, validated new additions, note-only corrections and performer shares.
- [ ] T065 [P] [US4] Create new test file `src/app/api/__tests__/order-to-kitchen-settlement-validation.pglite.test.ts` for duplicate, omitted and substituted lines, swapped instructions, changed performers, matching grand totals with different contents, one-fils discrepancies, stale payment, missing tables, invalid shifts, tender rules and permission separation. Exercise the corrected B3 cash KWD 2.000 and card KWD 2.500 settlement.
- [ ] T066 [P] [US4] Create new test file `src/app/api/__tests__/order-to-kitchen-detached-sale.pglite.test.ts` for missing `restaurantOrderId`, omitted or mismatched `orderType`, generic held-sale substitution and failed first saves. Preserve supported retail sales and returns.
- [ ] T067 [P] [US4] Extend `src/app/api/__tests__/restaurant-order-sale-link.pglite.test.ts` for competing payment keys, committed POS payment followed by failed completion, retained table ownership, original-sale reuse from open and closed bills, contradictory links, revoked access, retries, snapshot preservation and table-reuse races.
- [ ] T068 [P] [US4] Create new test file `src/app/api/__tests__/order-to-kitchen-delivery.pglite.test.ts` for authorized post-payment progression, dispatch fields, delivered timestamps, terminal failure, rejected progression after `failed`, repeated operations, cancelled bills and prohibited mixed financial changes.
- [ ] T069 [P] [US4] Create new test file `src/app/api/__tests__/order-to-kitchen-visibility.pglite.test.ts` for empty and legacy headers, already terminal legacy parents, post-migration settlement of running legacy dine-in, takeaway and delivery bills, retained paid work, departed-ticket detail, notice independence and rejected blind status overwrites.
- [ ] T070 [P] [US4] Create new test files `src/app/c/[slug]/pos/__tests__/order-to-kitchen-payment.test.tsx` and `src/components/restaurant/__tests__/order-completion.test.tsx` for hidden Hold, guarded handlers and shortcuts, generic Recall refusal, failed submission, accepted payment with failed completion, paid awaiting completion, table retention and verified original-sale recovery.
- [ ] T071 [P] [US4] Create new test file `src/lib/pos/__tests__/restaurant-command-intent.test.ts` for exact method, endpoint, body and key retention, operation-specific success validation, malformed 2xx responses, empty sends and per-bill serialization.
- [ ] T111 [US4] Extend `src/app/api/__tests__/sale-idempotency.pglite.test.ts` and `src/app/api/__tests__/restaurant-order-sale-link.pglite.test.ts` after T067 with failing pre-deployment checkout cases. Verify original fingerprints, accepted authorized replay before new requirements, refused uncommitted detached attempts, original-sale completion, implicit POST and revoked access.
- [ ] T147 [P] [US7] Create new test file `src/app/api/__tests__/order-to-kitchen-snapshots.pglite.test.ts`. Reproduce missing B6 persistence. Cover both settlement writers, accepted service and line snapshots, distinct same-item instructions, menu changes, reused tables, renamed servers, historical sales, foreign references and immutable repeated completion.

Verify the settlement cases introduced by T167 fail on the pre-integration financial paths before implementing T072–T076.

#### Implementation

- [ ] T072 [US4] Extend `src/lib/validation/schemas/sales.ts` and `src/lib/validation/schemas/restaurant.ts` with restaurant association, confirmed version, stable line identity, exact decimal restaurant monetary inputs, accepted instructions, adjustment evidence, completion, cancellation, bump and distinct delivery validation. Preserve unrelated sale and return parsing and original fingerprints.
- [ ] T114 [US4] Preserve legacy sale normalization and authorized replay in `src/app/api/sales/route.ts` and `src/lib/pos/checkout-intent.ts`. Recover recorded sale responses before applying new-write requirements. Read missing method metadata as POST. Refuse incompatible uncommitted attempts without silently minting another key. Verify T111 before shipping either changed writer.
- [ ] T073 [US4] Extend `src/lib/pos/restaurant-bill.ts` and `src/lib/pos/profile-rules.ts` to compare complete locked accepted bills, normalized performers and exact amounts. Derive server sale lines through the T023 calculation. Reuse the shared `allocateDiscount` helper and existing tax helpers for discounted line tax. Preserve accepted prices and current financial authority. Ignore client-calculated values as persistence inputs.
- [ ] T074 [US4] Implement shared settlement submission, verified paid state, Q1 departure, conditional bump and cancellation withdrawals in `src/lib/pos/restaurant-kitchen.ts`. Apply `restaurant_orders.sale_id`, `sales.tenant_id`, `sales.restaurant_order_id`, `kitchen_orders.left_screen_at`, `kitchen_orders.updated_at` and `kitchen_order_items.legacy_baseline_quantity`. Freeze applicable running legacy allocations and apply Q1 to settlement after migration.
- [ ] T075 [US4] Integrate shared submission and exact restaurant financial projection into `src/app/api/sales/route.ts` after locked validation and before financial writes. Enforce restaurant association even if type is omitted or a generic held-sale ID is supplied. Persist server-derived `sale_items.quantity`, `sale_items.unit_price`, `sale_items.discount`, `sale_items.tax_amount`, `sale_items.tax_rate`, `sale_items.tax_template_id`, `sale_items.tax_breakdown` and `sale_items.total`. Capture T017 snapshots. Preserve `sale.create` replay, existing financial effects and deferred broadcasts.
- [ ] T076 [US4] Integrate the same submission and exact calculation into the merged B9 completion writer in `src/app/api/restaurant-orders/[id]/route.ts`. Require a closed unpaid bill for new drawer settlement. Preserve its tender contract. Persist the same server-derived line amounts, discounts, taxes and T017 snapshots. Apply Q1 visibility and roll back the entire operation on failure. Verify T063–T065, T147 and T167 through both writers.
- [ ] T077 [US4] Implement unpaid close, cancellation, verified linked completion from open or closed orders, paid and terminal guards, positive-only recipe consumption and matching-pointer table release in `src/app/api/restaurant-orders/[id]/route.ts`. Retain table ownership until completion. Use the T043 reservation-aware release operation. Reuse original sale effects without another payment, submission or collection-opening prerequisite.
- [ ] T078 [US4] Implement the separate delivery progression operation in `src/app/api/restaurant-orders/[id]/route.ts` and checked ui-sdk actions in `src/app/c/[slug]/restaurant/deliveries/page.tsx`. Apply [data-model.md](data-model.md) rules for `restaurant_orders.delivery_status`, `restaurant_orders.driver_name`, `restaurant_orders.driver_phone`, `restaurant_orders.estimated_delivery_time` and `restaurant_orders.actual_delivery_time`. Preserve no further transition after `failed` or `delivered`.
- [ ] T079 [US4] Update `src/app/api/kitchen-orders/route.ts` and `src/app/api/kitchen-orders/[id]/route.ts` with scoped remaining-work projections, verified paid markers, pre-migration terminal exclusion, retained subsequently settled legacy work, authorized departed reads and idempotent bump. Remove blind child-status overwrites. Exclude empty, served, withdrawn and departed work.
- [ ] T080 [US4] Extend `src/lib/pos/checkout-intent.ts` for restaurant command identity, method preservation, exact recovery, validated operation outcomes and per-bill serialization. Preserve sale and return prefixes, existing fingerprints and old records with implicit POST.
- [ ] T081 [US4] Update `src/app/c/[slug]/pos/page.tsx`, `src/components/pos/CartPanel.tsx` and `src/components/pos/POSPaymentModal.tsx` to prevent detached checkout and generic Hold/Recall. Wait for confirmed mutations. Use accepted bill identity, exact monetary text and version. Display server-confirmed restaurant amounts instead of floating discount estimates. Expose failed submissions and preserve original-sale recovery.
- [ ] T082 [US4] Update `src/components/restaurant/OrderDetailDrawer.tsx`, `src/app/c/[slug]/restaurant/orders/page.tsx` and `src/app/c/[slug]/restaurant/kitchen/page.tsx` with checked close, cancellation, completion and bump handling, paid awaiting completion, retained table ownership and recovery-only controls. Convert touched controls to ui-sdk.
- [ ] T083 [P] [US4] Add matching payment, recovery, delivery, cancellation, paid-ticket and error messages in `messages/ar/posCheckout.json`, `messages/en/posCheckout.json`, `messages/ar/restaurant.json`, `messages/en/restaurant.json`, `messages/ar/pos.json`, `messages/en/pos.json`, `messages/ar/common.json` and `messages/en/common.json`.

**Checkpoint**: Both settlement writers derive exact accepted amounts and submit outstanding work atomically. Ten failed automatic submissions leave zero additional financial or preparation effects. Paid bills cannot be charged or edited again. Snapshot persistence and pre-deployment replay are verified.

### Phase 7: PR 1 polish, validation and heavy review

- [ ] T084 Extend and run `e2e/tests/ui-workflows/order-to-kitchen.spec.ts` for PR 1 surfaces. Verify Arabic RTL and English LTR at 390, 820, 1024 and 1440 px. Check 44 × 44 px targets below 1024 px, no page overflow, every phone table column, smaller phone table font, internal scrolling, no card conversion, keyboard operation, focus restoration, Latin digits, Gregorian dates and tenant display formatting.
- [ ] T085 Run `specs/002-order-to-kitchen-integrity/quickstart.md` Setup, Fixture, Automated regression baseline, sections 1–7, 9–12, 14–15, 19, applicable section 22 and Migration and lifecycle rehearsal. Exclude section 3 steps 4–6, section 4 step 3 and delivery reload, section 7 step 5 and cross-device performer restoration, section 8, section 9 steps 4–6, section 10 step 3, section 14 steps 5 and 7, cross-device picker recovery in section 15, final receipt rendering, report displays and PR 2 reconciliation. Verify the attached-bill alternatives, exact money, Q1, Q7, Q10, legacy replay, event authorization and stored snapshots.
- [ ] T086 Run focused PR 1 suites in `specs/002-order-to-kitchen-integrity/quickstart.md`, including T040, T049, T099, T111, T147, T167 and `src/lib/money/__tests__/allocate-discount.test.ts` from T171. Run `npx tsc --noEmit --incremental false -p .`, `npx eslint .`, `npm run validate:migrations` and `npx jest --ci` from the root containing `package.json`. Require zero lint errors. Record full results and isolated reruns.
- [ ] T087 Apply `clean-code-guard` and `test-guard` to the PR 1 diff against `.specify/memory/constitution.md` and `docs/pospay/PIPELINE.md`. Check transaction boundaries, shared discount allocation, existing tax-helper use, exact restaurant money, privileged deletion justification, tenant predicates, event permission loss, migration discipline, preserved assertions and ui-sdk conversion.
- [ ] T088 Complete independent Codex sol read-only review followed by a debate by a model outside the implementer's family (never M4 when MiniMax implemented) under `.specify/memory/constitution.md` and `docs/pospay/PIPELINE.md`. Resolve findings, repeat affected tests and all gates and observe the three-round local limit. The lead commits and opens the PR with the B9 base, **Data change** scope, legacy baseline, rollback and acceptance evidence. The PM requests GitHub Codex review and merges after findings and CI are resolved. Ops performs the prescribed read-only checks.

**Delivery checkpoint**: PR 1 is independently safe for all supported service types. Automatic submission, exact restaurant calculation, replay compatibility, event authorization and snapshot persistence cannot be deferred.

---

## PR 2 — B4 and B7, handover and recovery

**Gate and dependencies**: **BLOCKED until PR 1 is merged, the payments lead's drawer-completion product-stock and GL parity fix lands, and a passing POS-versus-drawer comparison test exists.** Rebase on the merged implementation and preserve payments-owned financial behaviour.

### Phase 8: PR 2 setup and financial parity gate

**Purpose**: Establish equivalent financial outcomes before extending recovery and handover.

- [ ] T089 Verify the payments lead's passing comparison test and merged writers in `src/app/api/sales/route.ts` and `src/app/api/restaurant-orders/[id]/route.ts`. Confirm the parity matrix in `specs/002-order-to-kitchen-integrity/quickstart.md` section 13. Stop PR 2 integration if either prerequisite is absent.
- [ ] T090 Create new test file `src/app/api/__tests__/order-to-kitchen-parity.pglite.test.ts` for equivalent restaurant fixtures. Compare normalized sales, accepted lines, discount allocation, tax, tenders, opening attribution, expected cash, product stock, recipe stock, customer balances and balanced GL effects. Exercise each writer winning the same-bill race and recovery of the losing attempt.
- [ ] T091 Run existing financial regressions in `src/app/api/__tests__/money-sales.pglite.test.ts`, `src/app/api/__tests__/split-payment.pglite.test.ts`, `src/app/api/__tests__/sale-idempotency.pglite.test.ts` and `src/app/api/__tests__/sale-idempotency-rollback.pglite.test.ts`. Repeat the exact restaurant suite from T167. Preserve existing assertions.

**Checkpoint**: Both writers have verified equivalent financial effects. A missing or failing comparison blocks PR 2.

### Phase 9: US5 — Reopen a running table bill on another device (P1)

**Goal**: Restore every authorized running restaurant order after reload or handover.

**Independent test**: Cashier A saves and submits T7's initial lines, then adds another held line. Cashier B opens occupied T7, restores the complete bill, adds and submits outstanding work, then settles through POS. Both devices converge.

#### Tests first

- [ ] T092 [P] [US5] Create new test file `src/app/api/__tests__/order-to-kitchen-running-bills.pglite.test.ts`. Reproduce B7. Cover assigned and unassigned dine-in, takeaway, delivery, closed unpaid and paid recovery-only bills, excluded terminal orders, table filtering, scoped counts, pagination, concealed references and read-only detail hydration.
- [ ] T093 [P] [US5] Create new test file `src/app/api/__tests__/order-to-kitchen-handover.pglite.test.ts` for stable order and line IDs, original server, customer, modifiers, notes, sent quantities, stored prices, discounts, tax, tips, delivery information and 6000/4000 performer shares. Exercise authorized edits, submission and mixed-tender settlement after reopening.
- [ ] T094 [P] [US5] Create new test files `src/components/pos/__tests__/RunningBillsModal.test.tsx` and `src/components/pos/__tests__/TableSelector.test.tsx` for occupied-table reopening, all-type filters, pre-table recovery, restricted directory access, deliberate switching, preserved input and loading, empty and error states.
- [ ] T095 [P] [US5] Create new test file `src/app/c/[slug]/pos/__tests__/order-to-kitchen-handover.test.tsx` for two-device competing claims, stale correction and payment, future timestamps, confirmed-state reload, explicit reapplication, failed assignment, pending attempts and prevention of silent merging.
- [ ] T096 [P] [US5] Extend `src/lib/pos/__tests__/checkout-intent.test.ts` with failing two-bill recovery tests for independent pending commands, creation identity transfer, rapid additions, exact PUT and DELETE retry, altered-key payloads, 503, expired authentication, unreadable 2xx responses and payment blocked by unresolved edits.
- [ ] T097 [P] [US5] Create new test file `src/app/api/__tests__/order-to-kitchen-reconciliation.pglite.test.ts` for `updatedSince` reads, 30-second overlap, page size 100, equal timestamps, `updated_at` and ID ordering, more than 200 changes, departed batches, legacy exclusion, failed-page recovery, conservative cursor advancement and branch isolation. Prepare the delayed-commit scenario for local PostgreSQL.
- [ ] T098 [P] [US5] Extend `src/hooks/__tests__/useRealtimeData.polling.test.tsx` with failing rapid-identity, duplicate-transport, connected 15-second reconciliation, 20-second lost-notification recovery, visibility restoration, reconnect and inaccessible-cache invalidation tests. Retain PR 1 transport authorization coverage from T099.

#### Implementation

- [ ] T100 [US5] Extend `src/lib/validation/schemas/restaurant.ts`, `src/app/api/restaurant-orders/route.ts` and `src/app/api/restaurant-orders/[id]/route.ts` with `running=true`, scoped counts and pagination, complete accepted projections, authorized table lookup and recovery-only paid entries. Preserve existing list filters.
- [ ] T101 [US5] Create `src/components/pos/RunningBillsModal.tsx` using ui-sdk dialog, field, button and selection behaviours. Support every service type, optional service details, sent state, confirmed totals, payment status, keyboard navigation and focus restoration. Retain all phone table columns, smaller text and internal scrolling.
- [ ] T102 [US5] Update `src/components/pos/TableSelector.tsx` and `src/components/pos/CartPanel.tsx` to open authorized occupied bills through scoped restaurant data. Expose Running bills in place of restaurant Recall. Preserve company-only directory access.
- [ ] T103 [US5] Implement normal bill hydration and deliberate switching in `src/app/c/[slug]/pos/page.tsx` and `src/components/pos/types.ts`. Restore stable `restaurant_order_items.id`, prices, instructions, server, customer, sent quantities, performer shares, delivery information and accepted adjustments. Preserve unrelated carts and attempts. Reopening creates no bill or submission.
- [ ] T104 [US5] Restore accepted payment and performer state in `src/components/pos/POSPaymentModal.tsx` and `src/components/pos/PerformerPicker.tsx`. Preserve profile authority, normalized shares, tender behaviour and original server assignment.
- [ ] T105 [US5] Complete independent bill-specific storage and recovery in `src/lib/pos/checkout-intent.ts`. Cover creation identity transfer, serialized same-bill changes, different bills' independent attempts and exact retry of the original method, endpoint, body and key.
- [ ] T106 [US5] Implement disputed ownership recovery, stale-action reload and review-before-retry in `src/app/c/[slug]/pos/page.tsx` and `src/components/pos/PendingAttemptDialog.tsx`. Preserve the rejected operator's intended input separately. Prevent automatic merging and silent replay of changed requests. T103 owns ordinary switching.
- [ ] T107 [US5] Add scoped persisted reconciliation reads to `src/app/api/kitchen-orders/route.ts` and `src/lib/validation/schemas/restaurant.ts`. Read from the last cursor minus 30 seconds in pages of 100 ordered by `kitchen_orders.updated_at`, then `kitchen_orders.id`. Keep the scan boundary stable, protect delayed commits and include departed batches independently of active work.
- [ ] T108 [US5] Extend `src/hooks/useRealtimeData.ts` and `src/lib/websocket/events.ts` to consume authorized creation identities before debounce, deduplicate by tenant and batch ID, refresh on reconnect and visibility restoration and reconcile every 15 seconds while connected. Preserve PR 1 transport policy in `src/lib/websocket/server.ts` and `server.ts`.
- [ ] T109 [US5] Integrate persisted reconciliation into `src/app/c/[slug]/pos/page.tsx`, `src/app/c/[slug]/restaurant/kitchen/page.tsx`, `src/app/c/[slug]/restaurant/orders/page.tsx` and `src/components/restaurant/OrderDetailDrawer.tsx`. Establish a mount baseline. Advance only after complete pagination. Refresh active work, notices and selected bills independently. Clear inaccessible state after authorization changes.
- [ ] T110 [P] [US5] Add matching picker, hydration, switching, stale-action, pending-attempt and freshness messages in `messages/ar/pos.json`, `messages/en/pos.json`, `messages/ar/posCheckout.json`, `messages/en/posCheckout.json`, `messages/ar/restaurant.json` and `messages/en/restaurant.json`.

**Checkpoint**: Authorized devices can restore and amend the same saved order. Interrupted commands cannot overwrite another bill's attempts. Reconciliation recovers missed changes without resubmission.

### Phase 10: US4 — Recover paid bills and synchronize table release (P1)

**Goal**: Complete the remaining B4 recovery and table-map scenarios without repeating payment or preparation.

**Independent test**: Commit a POS sale. Interrupt `runPostSaleSteps`. Verify retained table ownership. Recover the paid bill on another device. Complete it against the original sale. Reuse the table and retry the former action.

#### Tests first

- [ ] T112 [P] [US4] Create new test file `src/app/c/[slug]/pos/__tests__/order-to-kitchen-recovery.test.tsx` for paid pending-completion reload, occupied table retention, payment disabled, original sale identity, completion attempts, stale payment and no second collection.
- [ ] T113 [P] [US4] Create new test file `e2e/tests/ui-workflows/order-to-kitchen-handover.spec.ts` for B14. Cover live two-device claim, interrupted completion, release through both financial writers, reservation-aware status, cancellation, final-item removal, reconnect and stale-action prevention.

#### Implementation

- [ ] T115 [US4] Complete recovery-only presentation and checked `runPostSaleSteps` handling in `src/app/c/[slug]/pos/page.tsx`, `src/components/pos/PendingAttemptDialog.tsx` and `src/components/restaurant/OrderDetailDrawer.tsx`. Reuse the original sale, preserve unresolved completion and reject repeated collection. Keep the table occupied until confirmed completion.
- [ ] T116 [US4] Synchronize claimed and released table ownership in `src/app/c/[slug]/pos/page.tsx`, `src/components/pos/TableSelector.tsx`, `src/app/c/[slug]/restaurant/floor-plan/page.tsx` and `src/app/c/[slug]/restaurant/tables/page.tsx` through authorized confirmed refreshes. Preserve company-directory access, reservation-aware status and ui-sdk conversion.
- [ ] T117 [P] [US4] Add matching paid-recovery and table-refresh messages in `messages/ar/posCheckout.json`, `messages/en/posCheckout.json`, `messages/ar/restaurant.json` and `messages/en/restaurant.json`.

**Checkpoint**: A committed sale remains visible and recoverable. Both table maps converge on the confirmed owner and release status.

### Phase 11: PR 2 polish, validation and heavy review

- [ ] T118 Run `e2e/tests/ui-workflows/order-to-kitchen-handover.spec.ts` and applicable `e2e/tests/ui-workflows/order-to-kitchen.spec.ts` cases at 390, 820, 1024 and 1440 px in Arabic RTL and English LTR. Verify 44 × 44 px targets below 1024 px, the 1024 × 768 cart, no page overflow, all phone table columns, smaller phone font, internal scrolling, no card conversion, focus and tenant formatting.
- [ ] T119 Run `specs/002-order-to-kitchen-integrity/quickstart.md` sections 3–4, 7–10, 13–15, 17 and applicable section 22, plus B14 with an established WebSocket. Exclude section 14 step 5 and PR 3 kitchen bulk-action assertions. Record 20 handovers, 20 interrupted or repeated sends, ten repeated settlements, 20 conflicts, both payment-writer winners and delayed commits across pagination. Use separate disposable PostgreSQL 18 connections for blocking behaviour.
- [ ] T120 Repeat `src/app/api/__tests__/order-to-kitchen-parity.pglite.test.ts` and applicable focused suites. Run `npx tsc --noEmit --incremental false -p .`, `npx eslint .`, `npm run validate:migrations` and `npx jest --ci`. Require zero lint errors. Record complete results and isolated reruns.
- [ ] T121 Apply `clean-code-guard` and `test-guard` to the PR 2 diff against `.specify/memory/constitution.md` and `docs/pospay/PIPELINE.md`. Verify hydration, deliberate switching, conflict recovery, exact retries, payment ownership, scoped delivery and preserved financial assertions.
- [ ] T122 Complete independent Codex sol read-only review followed by a debate by a model outside the implementer's family (never M4 when MiniMax implemented) under `.specify/memory/constitution.md` and `docs/pospay/PIPELINE.md`. Resolve findings, rerun the four gates and observe the three-round local limit. The lead commits and opens the PR with parity, B4, B7, B14, recovery, pagination and responsive evidence. The PM requests GitHub Codex review and merges after findings and CI are resolved. Ops performs the prescribed read-only checks.

**Delivery checkpoint**: PR 2 restores authorized running bills across devices and preserves exactly-once settlement through interruptions, conflicts and handovers.

---

## PR 3 — B5 and B6, kitchen controls, receipts and void reports

**Gate and dependencies**: PR 1 and PR 2 merged, including accepted snapshots and their persistence tests, audited withdrawals, transaction-bound kitchen operations, payment parity and authorized reconciliation. No additional migration is planned.

### Phase 12: US6 — Advance kitchen lines and mark a ticket ready (P1)

**Goal**: Advance kitchen work through valid confirmed transitions and report every rejected, unknown or partial outcome.

**Independent test**: Prepare pending, preparing, ready, served and cancelled allocations. Advance individual work, induce a stale remaining quantity, execute All Ready with a recoverable failure, retry remaining work and execute Mark Served.

#### Tests first

- [ ] T123 [P] [US6] Create new test file `src/app/api/__tests__/order-to-kitchen-transitions.pglite.test.ts`. Reproduce B5. Assert pending-to-ready rejection, legal individual progression, permitted preparation cancellation, terminal protection, valid ancestry and rejection of departed work. Require `expectedStatus` and `expectedRemainingQuantity`. Withdraw one of two displayed portions concurrently and assert 409 with fresh one-portion state.
- [ ] T124 [P] [US6] Create new test file `src/app/api/__tests__/order-to-kitchen-bulk.pglite.test.ts` for All Ready, checked Mark Served, mixed statuses, per-line savepoint rollback, fatal transaction failure, skipped outcomes, partial replay, fresh retry eligibility and one publication only when confirmed work changes.
- [ ] T125 [P] [US6] Create new test file `src/app/api/__tests__/order-to-kitchen-progress.pglite.test.ts` for quantity-weighted progress, partial withdrawals, cancelled work, served units, final departure, retained unpaid bills, paid bump and agreement between list and detail.
- [ ] T126 [P] [US6] Extend `src/app/c/[slug]/restaurant/kitchen/__tests__/kitchen-i18n.test.tsx` to reproduce B5's false-success behaviour. Cover individual and bulk HTTP failures, stale remaining quantities, malformed successes, mixed outcomes, localized failed counts, confirmed statuses, retry and final removal.
- [ ] T127 [P] [US6] Extend `src/lib/pos/__tests__/restaurant-command-intent.test.ts` with failing kitchen cases for consistent partial results, contradictory outcomes, unknown responses, replay, fresh retry keys and confirmed bump and acknowledgement identities.

#### Implementation

- [ ] T128 [US6] Extend `src/lib/validation/schemas/restaurant.ts` with required `expectedStatus`, positive `expectedRemainingQuantity`, validated individual transitions and explicit `all_ready`, `mark_served` and `bump` commands. Keep preparation and financial operations separate.
- [ ] T129 [US6] Consolidate `validItemTransitions` in `src/lib/pos/restaurant-kitchen.ts` and use it in `src/app/api/kitchen-orders/[id]/items/[itemId]/route.ts`. Lock parent, ticket and `kitchen_order_items.id`. Compare prior status and remaining quantity. Return 409 with fresh authorized state on concurrent withdrawal. Update `kitchen_order_items.status`, `kitchen_orders.status`, `kitchen_orders.updated_at` and `kitchen_orders.left_screen_at` according to [data-model.md](data-model.md).
- [ ] T130 [US6] Implement server-side All Ready and Mark Served in `src/app/api/kitchen-orders/[id]/route.ts` and `src/lib/pos/restaurant-kitchen.ts`. Use stable allocation locking and one savepoint per eligible line. Preserve valid intermediate transitions. Return complete per-line outcomes. Abort the whole command on unrecoverable database failure.
- [ ] T131 [US6] Derive remaining quantities, progress and active work in `src/app/api/kitchen-orders/route.ts` and `src/app/api/kitchen-orders/[id]/route.ts`. Exclude cancelled and withdrawn quantities, include served progress and record final departure without settling an unpaid bill.
- [ ] T132 [US6] Extend `src/lib/pos/checkout-intent.ts` to validate complete and partial kitchen responses. Resolve confirmed partial attempts, retain unknown outcomes and permit a fresh intent only for remaining eligible work.
- [ ] T133 [US6] Replace unchecked loops in `handleMarkAllReady` and `handleMarkAllServed` in `src/app/c/[slug]/restaurant/kitchen/page.tsx`. Send both individual expectations. Use checked bulk results, fresh conflict state, visible partial failures, remaining-work retry, stable keys and ui-sdk controls.
- [ ] T134 [P] [US6] Add matching individual-action, stale-quantity, bulk-outcome, skipped-work, progress, retry and freshness messages in `messages/ar/restaurant.json`, `messages/en/restaurant.json`, `messages/ar/common.json` and `messages/en/common.json`.

**Checkpoint**: The kitchen displays confirmed preparation progress. A partial or failed action never reports full success.

### Phase 13: US3 — Report sent-item voids by user (P1)

**Goal**: Show exact audited withdrawal counts and values at shift close and in daily summary while preserving current permissions and financial calculations.

**Independent test**: Two users withdraw submitted items during their own open shifts. A third authorized user withdraws without an opening. Compare both shift results and daily summary against the audit facts.

#### Tests first

- [ ] T135 [P] [US3] Create new test file `src/lib/pos/__tests__/restaurant-void-summary.pglite.test.ts`. Count one affected order line per correction. Distinguish equal display names by user ID. Count multi-line cancellation separately. Exclude held removals, price-change activity alone, replays and acknowledgements. Verify three withdrawals totaling KWD 4.250, modifier-inclusive pre-discount and pre-tax valuation and the KWD 3.250 changed-price withdrawal from T049.
- [ ] T136 [P] [US3] Create new test file `src/app/api/__tests__/order-to-kitchen-shift-voids.pglite.test.ts` for two actors with independent personal openings and one authorized actor without an opening. Verify one qualifying shift group per cashier, daily-only null attribution, historical cutoff, cancellation and reclose, empty results, aggregate failure and unchanged expected cash.
- [ ] T137 [P] [US3] Create new test file `src/app/api/__tests__/order-to-kitchen-daily-voids.pglite.test.ts` for immediately before, at and after server-local `dayStart` and `dayEnd`, millisecond precision, overnight openings, different tenant display zones, all three SC-013 actors, cancelled bills, repeated closings and preserved trade populations.
- [ ] T138 [P] [US3] Extend `src/app/api/__tests__/qa-shift-close-serialize.pglite.test.ts` with failing withdrawal-versus-close cases. Verify opening-first lock ordering and refusal to stamp later withdrawals against a closed opening.
- [ ] T139 [P] [US3] Create new test file `src/app/api/__tests__/order-to-kitchen-void-audience.pglite.test.ts` for authorized same-branch detail, restricted colleague listing, owner and manager close authority, register matching, `createSales`, `manageSales`, `managePOS`, branch concealment and two-tenant isolation.
- [ ] T140 [P] [US3] Extend `src/components/pos/__tests__/ShiftCloseModal.test.tsx` and create new test file `src/app/c/[slug]/pos/daily-summary/__tests__/sent-item-voids.test.tsx`. Cover user groups, totals, zero states, unavailable aggregates, translated print output, preserved cash-count inputs and authorized refresh.

#### Implementation

- [ ] T141 [US3] Create `src/lib/pos/restaurant-void-summary.ts` to query withdrawal facts directly, qualify actor and branch scope, group by correction, original line and actor, and return `sentItemVoidsByUser`, `sentItemVoidCount` and `sentItemVoidValue`. Apply [data-model.md](data-model.md) rules for `restaurant_order_item_voids.correction_id`, `restaurant_order_item_voids.restaurant_order_item_id`, `restaurant_order_item_voids.voided_by`, `restaurant_order_item_voids.quantity`, `restaurant_order_item_voids.unit_price`, `restaurant_order_item_voids.value`, `restaurant_order_item_voids.pos_opening_entry_id` and `restaurant_order_item_voids.voided_at`. Preserve the withdrawal-time price snapshot.
- [ ] T142 [US3] Integrate the opening aggregate into `src/app/api/pos-opening-entries/[id]/route.ts`. Preserve the existing cash-detail audience, reconciliation children and applicable active closing cutoff.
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

- [ ] T148 [P] [US7] Extend `src/app/c/[slug]/restaurant/kitchen/__tests__/kitchen-i18n.test.tsx` with failing B6 presentation tests for order number, service type, batch, optional table and server, accepted item name, remaining quantity, modifiers, notes, status and distinct same-item instructions. Extend T147's `src/app/api/__tests__/order-to-kitchen-snapshots.pglite.test.ts` with authorized sale-detail projection and concealed-reference assertions.
- [ ] T149 [P] [US7] Extend `src/app/c/[slug]/pos/__tests__/receipt-i18n.test.tsx` with failing original and reprint cases for KWD 3.000 modifier-inclusive pricing, B3's KWD 4.500 corrected bill, escaped stored text, optional labels, accepted snapshots, exact discount, tax, tender, change, invoice number, 58mm, 80mm, A4 and failed sale-detail reads.

#### Implementation

- [ ] T150 [US7] Complete the limited service projection in `src/app/api/kitchen-orders/route.ts` and `src/app/api/kitchen-orders/[id]/route.ts`. Return original allocation instructions and authorized order details. Exclude tender data and financial withdrawal values.
- [ ] T151 [US7] Complete kitchen card presentation in `src/app/c/[slug]/restaurant/kitchen/page.tsx` with order number, service type, batch identity, optional table and assigned server, separate modifiers and notes, remaining quantities and confirmed statuses. Preserve distinct paid and withdrawal indicators.
- [ ] T152 [US7] Extend the authorized GET in `src/app/api/sales/[id]/route.ts` with tenant-qualified sale and child reads. Return PR 1 snapshots for `sales.restaurant_order_no`, `sales.restaurant_order_type`, `sales.restaurant_table_name`, `sales.restaurant_server_name`, `sale_items.restaurant_order_item_id`, `sale_items.restaurant_modifiers` and `sale_items.restaurant_notes`. Preserve historical financial data without reconstructing missing service details.
- [ ] T153 [US7] Update `printReceiptForSale` and inline receipt HTML in `src/app/c/[slug]/pos/page.tsx`. Render escaped accepted service details, quantities, unit prices, line totals, modifiers and notes. Preserve `quickPrint`, paper mappings, existing options, tenders, discount, tax, total and change. Omit absent labels and refuse to print an unrelated cart on detail failure.
- [ ] T154 [P] [US7] Add matching kitchen-card, receipt, reprint and print-error messages in `messages/ar/restaurant.json`, `messages/en/restaurant.json`, `messages/ar/pos.json`, `messages/en/pos.json`, `messages/ar/posCheckout.json`, `messages/en/posCheckout.json`, `messages/ar/sales.json` and `messages/en/sales.json`.

**Checkpoint**: Kitchen cards, original receipts and reprints retain accepted instructions and service details. Modifiers and discounts are applied exactly once.

### Phase 15: PR 3 polish, station acceptance and heavy review

- [ ] T155 Extend `e2e/tests/ui-workflows/order-to-kitchen.spec.ts` with failing final kitchen, receipt, reporting and responsive scenarios before remaining presentation fixes. Include long bilingual content, mixed statuses, dropped broadcasts, rapid batches, reconnect, print direction and semantic phone tables with every column, measured smaller font and internal scrolling.
- [ ] T156 Resolve remaining ui-sdk, accessibility, layout and translation issues in `src/components/pos/CartPanel.tsx`, `src/components/pos/RunningBillsModal.tsx`, `src/components/restaurant/OrderDetailDrawer.tsx`, `src/app/c/[slug]/restaurant/kitchen/page.tsx`, `src/components/pos/ShiftCloseModal.tsx` and `src/app/c/[slug]/pos/daily-summary/page.tsx`. Preserve props, exports, stable keys, keyboard operation and focus. Keep all phone table columns, smaller text and internal scrolling. Never use cards for those tables.
- [ ] T157 Run the complete responsive matrix in `specs/002-order-to-kitchen-integrity/quickstart.md` through `e2e/tests/ui-workflows/order-to-kitchen.spec.ts` and `e2e/tests/ui-workflows/order-to-kitchen-handover.spec.ts`. Check every changed screen at 390, 820, 1024 and 1440 px in Arabic RTL and English LTR. Verify 44 × 44 px minimum targets below 1024 px, no page overflow, complete phone tables, smaller computed font, internal scrolling, no table-to-card conversion, Latin digits, Gregorian dates and tenant display settings.
- [ ] T158 Run `specs/002-order-to-kitchen-integrity/quickstart.md` sections 16–18, section 14 step 5 and B14 with working WebSockets and SSE fallback. Record 20 mixed All Ready actions, deliberate failures, stale remaining-quantity conflicts, partial recovery, rapid and duplicate identities, dropped notifications, 15-second reconciliation, 20-second recovery, departed-batch discovery, reconnect and permission revocation.
- [ ] T159 Run `specs/002-order-to-kitchen-integrity/quickstart.md` sections 19–21 and the closing race using separate disposable PostgreSQL connections. Reconcile two actors with independent openings and a third authorized actor without an opening. Verify multi-batch corrections, changed-price withdrawals, cancelled and repeated closings and Q9 boundaries to KWD 0.000.
- [ ] T160 Execute the dinner-service acceptance record in `specs/002-order-to-kitchen-integrity/quickstart.md` with 60 orders comprising 30 dine-in, 15 takeaway and 15 delivery, at least 100 successful sends and 30 corrections. Measure POS confirmation to kitchen display on the same connected local network. Require 2 seconds for ordinary delivery and 20 seconds for deliberately lost notifications. Count exactly one server publication and one persisted batch per send. Verify each consumer observes each identity once under duplicate delivery. Require zero exposed held quantities and zero remaining withdrawn work.
- [ ] T161 Reconcile every settled dinner bill against its final cart, order, sale and receipt in `specs/002-order-to-kitchen-integrity/quickstart.md`. Require KWD 0.000 difference, correct exact allocation and tax, zero voided quantities, correct original and reprinted service details and no duplicate financial or preparation effects.
- [ ] T162 Verify remaining acceptance samples in `specs/002-order-to-kitchen-integrity/quickstart.md`. Run 20 completed or cancelled multi-batch orders, 20 abandoned selections, 20 handovers, 20 interrupted or repeated sends, ten repeated settlements, 20 conflicting actions and ten failed automatic submissions. Require Q1 departure and paid retention within 2 seconds. Verify table release within 2 seconds of completion or cancellation, retained ownership during interrupted completion and separate active-reservation release cases.
- [ ] T163 Run `specs/002-order-to-kitchen-integrity/quickstart.md` section 22 against all changed routes, calculations, reports, receipts, replays, WebSocket and SSE paths. Repeat the privileged two-tenant deletion test. Confirm zero unauthorized reads, changes, calculation inputs, submissions, acknowledgements, settlement effects or live delivery.
- [ ] T164 Run every focused suite in `specs/002-order-to-kitchen-integrity/quickstart.md` and the shared allocation suite in `src/lib/money/__tests__/allocate-discount.test.ts`. Run `npx tsc --noEmit --incremental false -p .`, `npx eslint .`, `npm run validate:migrations` and `npx jest --ci` from the root containing `package.json`. Require zero lint errors. Record actual counts, full-suite results and isolated rerun evidence.
- [ ] T165 Apply `clean-code-guard` and `test-guard` against `.specify/memory/constitution.md` and `docs/pospay/PIPELINE.md`. Verify B1–B7 regressions, price activity, reservation-aware release, shared discount allocation, exact server money, per-user reporting, tenant isolation, documented deletion deviation, financial ownership, translation parity, responsive evidence and SC-001–014.
- [ ] T166 Complete independent Codex sol read-only review followed by a debate by a model outside the implementer's family (never M4 when MiniMax implemented) under `.specify/memory/constitution.md` and `docs/pospay/PIPELINE.md`. Resolve findings, repeat affected suites and all gates and observe the three-round local limit. The lead commits and opens the PR with station acceptance evidence. The PM requests GitHub Codex review and merges after findings and CI are resolved. Ops performs the prescribed read-only checks.

**Delivery checkpoint**: All seven stories and SC-001–014 have recorded implementation evidence. The full restaurant pilot G3 rehearsal remains separate.

---

## Dependencies and execution order

### PR dependencies

| Delivery | Required predecessor | Completion condition |
|---|---|---|
| PR 1 | Station 1.10 and actual merged B9 integration base | B1–B3, applicable B4, migration, shared discount helper, exact restaurant arithmetic, price audit, reservation-aware release, corrections, both atomic settlement writers, Q1 rollback, Q10 protection, legacy replay, event authorization and snapshot persistence verified |
| PR 2 | Merged PR 1, B9, payments-owned drawer parity fix and passing comparison | B4 and B7 recovery, handover, financial parity and connected reconciliation verified |
| PR 3 | Merged PR 2 | B5 and B6, reporting, receipts, complete responsive matrix and SC-001–014 verified |

### Phase dependencies

| Phase | Depends on | Enables |
|---|---|---|
| 1 — Setup | Integration base identification | Regression capture and fixtures |
| 2 — Foundation | Phase 1 | Persisted operations and exact financial projection |
| 3 — US1 | Phase 2 | Explicit dine-in submission and authorized publication |
| 4 — US2 | Phases 2–3 | All service types, confirmed header edits and safe table ownership |
| 5 — US3 | Phases 2–4 | Audited corrections and notices |
| 6 — US4 | Phases 3–5 and merged B9 | Atomic payment, cancellation, snapshots, compatibility and departure |
| 7 — PR 1 delivery | Phases 1–6 | Independently safe first merge |
| 8 — Parity | PR 1 merge and payments prerequisites | PR 2 integration |
| 9 — US5 | Phase 8 | All-type handover and reconciliation |
| 10 — US4 recovery | Phase 9 | Cross-device paid recovery and table-map convergence |
| 11 — PR 2 delivery | Phases 8–10 | Second merge |
| 12 — US6 | PR 2 merge | Confirmed individual and bulk kitchen actions |
| 13 — US3 reporting | PR 2 merge and Phase 5 withdrawal records | Shift and daily reporting |
| 14 — US7 | PR 2 merge, PR 1 snapshots and confirmed kitchen projections | Accepted kitchen and receipt presentation |
| 15 — PR 3 delivery | Phases 12–14 | Final station acceptance and merge |

### Within each story

1. Write failing contract, persistence and UI tests.
2. Record original failures before implementing affected behaviour.
3. Implement validated models and shared operations before route integration.
4. Integrate routes before connecting UI controls.
5. Run focused suites and the independent story test.
6. Resolve failures before accepting the story.
7. Preserve shared-file ordering across stories and PRs.

The following implementation sequences are mandatory.

- T171 → T168 → T023. Failing allocation unit tests, shared money helper, restaurant caller.
- T167 → T073 → T075–T076. Failing restaurant financial regressions, locked financial comparison, both settlement writers.
- T040 → T043 → T056 and T077. Failing release cases, shared ownership rules, removal and completion integration.
- T049 → T055–T056. Failing price-change and withdrawal evidence, withdrawal valuation and transactional activity implementation.
- T111 → T114 → T075–T076. Legacy replay evidence before changed financial writers ship.

### Parallel execution examples

| Story | Independent work that can run together | Integration boundary |
|---|---|---|
| Foundation | T007–T013, T167 and T171 after their fixture prerequisites | T171 must fail before T168. Verify T168 before T023. |
| US1 | T026–T029 and T099 | Join before publishing kitchen changes |
| US2 | T039–T041 and T169 | Join before T042–T045 and T170 |
| US3 | T047–T052 | Join at T053 |
| US4 | T062–T071 and T147 | Run T111 after T067. Complete T114 before changed settlement writes |
| US5 | T092–T098 | Join at T100 after parity verification |
| US4 recovery | T112–T113 | Join at T115 |
| US6 | T123–T127 | Join at T128 |
| US3 reporting | T135–T140 | Join at T141 before aggregate implementation |
| US7 | T148–T149 after shared kitchen test-file work | Join at T150 |

T019–T022 can run concurrently after T018.

Reporting tests in Phase 13 can run alongside independent kitchen tests.

Serialize edits to shared routes, `src/lib/pos/restaurant-kitchen.ts`, `src/lib/pos/restaurant-bill.ts`, `src/lib/pos/checkout-intent.ts`, POS and kitchen pages, shared test files and translation files.

## Implementation strategy

### MVP first

1. Complete setup and foundation, including T167, T171 and T168.
2. Verify the shared helper before integrating its restaurant caller in T023.
3. Complete US1 T026–T038 and the moved event authorization task T099.
4. Demonstrate the four-unit first batch, empty-send no-op and independent second batch.
5. Continue through US2, US3 and US4 before proposing the first merge.
6. Verify the moved legacy compatibility and snapshot tasks T111, T114 and T147 in PR 1.

US1 is the smallest independently demonstrable increment.

PR 1 is the smallest independently shippable increment because held work requires atomic settlement protection.

### Incremental delivery

1. **PR 1** establishes authoritative restaurant bills, the shared discount helper, exact restaurant money, explicit submission, audited corrections, reservation-aware release, tenant-safe persistence, protected event delivery, compatibility and atomic settlement.
2. **PR 2** adds cross-device handover, recovery and bounded reconciliation after financial parity is established.
3. **PR 3** completes preparation commands, receipts, void reports and station acceptance.

Do not introduce a separate event store, retry framework, payment writer, release flag or temporary settlement mechanism.

Preserve the payments-owned generic retail path and existing company-only table directory.

### Task inventory

| Scope | Tasks | Count |
|---|---|---:|
| Setup and foundation | T001–T025, T167–T168, T171 | 28 |
| US1 | T026–T038, T099 | 14 |
| US2 | T039–T046, T169–T170 | 10 |
| US3 | T047–T061, T135–T146 | 27 |
| US4 | T062–T083, T111–T117 | 29 |
| US5 | T092–T098, T100–T110 | 18 |
| US6 | T123–T134 | 12 |
| US7 | T147–T154 | 8 |
| Parity and PR delivery phases | T084–T091, T118–T122, T155–T166 | 25 |
| **Total** | **T001–T171** | **171** |

| Delivery | Numbered tasks |
|---|---:|
| PR 1 | 97 |
| PR 2 | 31 |
| PR 3 | 43 |
| **Total** | **171** |

## Coverage

The revised specification contains 67 functional requirements and 14 measurable success criteria.

| Requirement | Task IDs |
|---|---|
| FR-001 | T026, T030–T031, T036, T039, T044–T045 |
| FR-002 | T028–T031, T034, T036–T037, T053–T056, T059, T169–T170 |
| FR-003 | T039–T044, T092–T094, T100–T103 |
| FR-004 | T039, T042–T044, T062, T065, T075–T077 |
| FR-005 | T039–T044 |
| FR-006 | T014, T040, T043–T045 |
| FR-007 | T029, T034, T036–T037 |
| FR-008 | T028, T033, T036–T037, T039, T044 |
| FR-009 | T026–T027, T032–T033 |
| FR-010 | T012, T027, T035, T097–T099, T107–T109, T160 |
| FR-011 | T015, T026, T032, T034 |
| FR-012 | T027–T028, T032–T033, T036, T080 |
| FR-013 | T012, T024, T027, T032–T033, T080, T105 |
| FR-014 | T026, T028, T033, T035–T037, T071 |
| FR-015 | T047, T053–T056, T059 |
| FR-016 | T047, T054, T056, T059 |
| FR-017 | T047, T054–T056 |
| FR-018 | T047, T050, T054–T060 |
| FR-019 | T048, T053–T056, T059 |
| FR-020 | T050–T051, T058–T061, T109 |
| FR-021 | T012, T016, T048–T050, T054–T056 |
| FR-022 | T049, T053–T056, T060, T067, T077 |
| FR-022a | T016, T049, T055, T135–T146, T159 |
| FR-023 | T047, T052–T057, T113, T116 |
| FR-024 | T032, T123, T128–T129 |
| FR-025 | T054, T123, T128–T129 |
| FR-026 | T123–T124, T128–T130, T133 |
| FR-027 | T124, T126–T127, T130, T132–T134 |
| FR-028 | T124, T126–T127, T130, T132–T133 |
| FR-029 | T069, T079, T123, T125, T128–T131, T133 |
| FR-030 | T069, T079, T125, T131 |
| FR-031 | T062–T063, T074–T076, T081–T082, T162 |
| FR-032 | T062, T069, T074–T076, T079, T082, T162 |
| FR-033 | T062, T077, T082 |
| FR-034 | T049–T050, T062, T074, T077, T082 |
| FR-035 | T040, T043, T062, T067, T077, T112–T116, T162 |
| FR-035a | T040, T043, T056, T062, T077, T113, T116, T162 |
| FR-036 | T017, T063, T067, T073–T077, T090, T111–T115 |
| FR-037 | T067, T070, T074–T077, T081–T082, T111–T115 |
| FR-038 | T067–T068, T077–T078 |
| FR-039 | T092–T095, T100–T103, T116 |
| FR-040 | T092–T095, T100–T104 |
| FR-041 | T093, T103–T106, T119, T169–T170 |
| FR-041a | T066, T070, T075, T081, T092, T094, T100–T103, T114 |
| FR-042 | T040, T094–T096, T103, T105–T106 |
| FR-043 | T012, T024, T095–T096, T105–T106 |
| FR-044 | T035, T058, T097–T099, T107–T109, T113, T116, T158 |
| FR-045 | T097–T098, T105, T107–T109, T119, T158 |
| FR-046 | T147–T148, T150–T151, T154 |
| FR-047 | T147–T148, T150–T151, T154 |
| FR-048 | T017, T075–T076, T147, T149, T152–T154 |
| FR-049 | T017, T067, T075–T076, T147–T149, T152–T153 |
| FR-050 | T064–T065, T149, T153, T161, T167 |
| FR-050a | T011, T023, T048, T054, T064, T073, T075–T076, T093, T103 |
| FR-050b | T049, T053, T055–T056, T059, T135, T141, T159 |
| FR-051 | T011, T023, T031, T053–T056, T065, T073, T167–T171 |
| FR-052 | T011, T023, T049, T055, T072–T076, T135, T141, T167–T168, T171 |
| FR-053 | T047–T049, T052, T055–T057, T065, T073–T076, T149, T161, T167–T171 |
| FR-054 | T065, T072–T076, T167–T168, T171 |
| FR-055 | T001, T065–T067, T072–T077, T089–T091, T120 |
| FR-056 | T007–T010, T013–T022, T024, T163 |
| FR-057 | T010, T012–T013, T020–T024, T035, T049–T050, T066–T069, T097–T099, T139, T147, T163, T169 |
| FR-058 | T010, T013, T022, T035, T050, T092, T097–T099, T108–T109, T139, T147, T163 |
| FR-059 | T038, T046, T061, T083, T110, T117, T134, T146, T154 |
| FR-060 | T004, T084, T118, T155–T157 |
| FR-061 | T004, T037, T045, T084, T101, T118, T145, T155–T157 |
| FR-062 | T084, T118, T137, T144–T145, T153, T157 |
| SC-001 | T026–T027, T035, T097–T098, T107–T109, T158, T160 |
| SC-002 | T026–T027, T035, T097–T099, T107–T109, T158, T160 |
| SC-003 | T047–T051, T054–T060, T097–T098, T107–T109, T160 |
| SC-004 | T047, T064–T065, T073–T076, T149, T153, T161, T167–T168, T171 |
| SC-005 | T040, T043, T062, T069, T074–T079, T112–T116, T162 |
| SC-006 | T123–T133, T158 |
| SC-007 | T092–T095, T100–T106, T119, T162 |
| SC-008 | T027, T063, T067, T090, T096, T105, T111, T114, T119, T162 |
| SC-009 | T012, T024, T095, T106, T119, T162 |
| SC-010 | T017, T075–T076, T147–T154, T161 |
| SC-011 | T007–T013, T019–T022, T035, T049–T050, T097–T099, T139, T147, T163 |
| SC-012 | T004, T084, T118, T145, T155–T157 |
| SC-013 | T049, T055, T135–T146, T159 |
| SC-014 | T063, T074–T076, T085, T162 |
