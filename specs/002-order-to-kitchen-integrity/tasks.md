# Tasks: Order-to-kitchen integrity (station 5.0)

**Input**: Design documents from `specs/002-order-to-kitchen-integrity/`

**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md), [data-model.md](data-model.md), [contracts/](contracts/), [quickstart.md](quickstart.md), [constitution.md](../../.specify/memory/constitution.md)

**Delivery**: Three ordered heavy PRs. The PM merges each independently.

**Tests**: Mandatory under Constitution III. Write and run each regression before its corresponding implementation. Record the original failure and subsequent passing result.

## Format and execution rules

- `[P]` identifies tasks that can run concurrently after their prerequisites are satisfied, with separate files and no unresolved dependencies.
- `[US1]` through `[US7]` identify the user stories in [spec.md](spec.md).
- All paths are relative to the repository root. New files are identified by their creation tasks.
- Every database behaviour test uses a `*.pglite.test.ts` file beginning with `/** @jest-environment node */`. Use real migrated tables, `createMigratedPglite`, `pgliteAsPool`, restricted tenant roles and actual route handlers.
- Every tenant-data change requires two-tenant coverage, separate authorized and unauthorized branches, explicit tenant predicates, reference validation and concealment checks. Mock only authentication and external effects when necessary.
- Run the failing tests for each implementation group before changing its production code. Where a shared implementation fixes several stories, capture all affected regressions first.
- Use exact GCC money through `@/lib/money`, bigint minor units, decimal text and three-decimal half-up rounding per line.
- For every frontend task, follow `.agents/skills/ui-sdk/SKILL.md` and `node_modules/@ui-sdk/react/docs/llms.txt`. Consult the relevant component documentation, `core.md` and `rendering.md` for new compositions. Convert touched components to ui-sdk while preserving existing props and exports.
- Follow [PIPELINE.md](../../docs/pospay/PIPELINE.md) for focused briefs, independent test authorship and implementation routing. The lead reviews the diff, runs gates and commits. Implementers never commit or push.
- Use disposable local fixtures only. No production writes, deployment changes, manual migration application or historical cleanup.

---

## PR 1 — B1–B3, submission and settlement integrity

**Gate and dependencies**: Reuse station 1.10. Rebase on the payments lead's merged B9 writer before integrating either settlement path. Obtain the PM-assigned migration number at PR time. Coordinate shared payment and cart files with their owners. Both settlement writers must include atomic submission, Q1 visibility and failed-send rollback in this PR.

### Phase 1: Setup

**Purpose**: Establish the integration base, regression fixtures and independent verification workflow.

- [ ] T001 Confirm the merged B9 transaction boundaries, tender contract, opening locks, permissions and financial effects in `src/app/api/sales/route.ts`, `src/app/api/restaurant-orders/[id]/route.ts` and `src/lib/pos/open-shift.ts` against `specs/002-order-to-kitchen-integrity/contracts/settlement-and-reporting.md`.
- [ ] T002 Prepare the isolated test environment and two-tenant A1/A2/B fixtures described in `specs/002-order-to-kitchen-integrity/quickstart.md`, using `src/app/api/__tests__/restaurant-order-sale-link.pglite.test.ts` and `src/lib/db/test-support/replay-migrations.ts` as the established fixture patterns.
- [ ] T003 [P] Record the pre-change B1–B7 observations, detached Hold/Recall, menu re-pricing and mixed-line ambiguity from `docs/pospay/RESTAURANT_PILOT_READINESS.md` and `specs/002-order-to-kitchen-integrity/quickstart.md` in the implementation briefs.
- [ ] T004 [P] Prepare the shared browser acceptance scenarios in `e2e/tests/ui-workflows/order-to-kitchen.spec.ts` using `e2e/tests/ui-workflows/ui-helpers.ts`, with separate cashier, kitchen and unauthorized contexts, both languages, all four viewport widths and a verified disposable local database target.

**Checkpoint**: Integration assumptions and fixtures are documented. Capture the applicable original failures before replacing shared code.

### Phase 2: Foundational — persistence, isolation and shared operations

**Purpose**: Establish the database, tenant boundaries, accepted-bill calculation and transaction infrastructure required by every story.

#### Tests first

- [ ] T005 Create failing cutoff and transactional replay tests in `src/lib/db/__tests__/order-to-kitchen-replay.pglite.test.ts` covering predecessor creation, pending journal application in one outer transaction, injected statement failure and unchanged default full replay.
- [ ] T006 Extend `src/lib/db/test-support/replay-migrations.ts` with a test-only journal cutoff and transactional pending replay. Preserve the existing full-replay interface and verify T005.
- [ ] T007 [P] Create failing migration tests in `src/lib/db/__tests__/order-to-kitchen-migration.pglite.test.ts` covering both tenants, valid and edited legacy allocations, nullable historical quantities and batch numbers, empty headers, occupied-table linkage, repeat-safe predicates, constraints, indexes, RLS and full replay from an empty database.
- [ ] T008 [P] Create failing rollback tests in `src/lib/db/__tests__/order-to-kitchen-migration-rollback.pglite.test.ts` for ambiguous ownership, duplicate allocations, mismatched ancestry, contradictory sale links and late migration failure. Assert complete rollback of columns, indexes, constraints, linkage changes and both tenants' business data.
- [ ] T009 [P] Create failing lifecycle tests in `src/lib/billing/__tests__/delete-tenant-restaurant.pglite.test.ts` with an occupied table, a separate linked completed sale, sale items, performers, submitted work, attributed voids and acknowledged and outstanding notices. Verify protected deletion preserves the second tenant and existing billing safeguards.
- [ ] T010 [P] Create failing shared-read isolation tests in `src/app/api/__tests__/order-to-kitchen-isolation.pglite.test.ts` for foreign item, tax template, template child, account, modifier group, modifier association, staff, opening, register, warehouse, balance, sale and reconciliation references.
- [ ] T011 [P] Create failing accepted-bill tests in `src/lib/pos/__tests__/restaurant-bill.pglite.test.ts` for GCC precision, half-up rounding, inclusive, exclusive and exempt tax, discounts, tips, permitted price overrides, modifier-inclusive pricing, performer shares and rejection of inconsistent submitted amounts.
- [ ] T012 [P] Create failing command and event tests in `src/app/api/__tests__/order-to-kitchen-commands.pglite.test.ts` for authenticated reservations, exact resource and request hashes, revoked membership, branch-aware replay, strict timestamp equality, future versions, monotonic millisecond versions, rollback and deferred effects.
- [ ] T013 [P] Extend `src/__tests__/branch-scope-ratchet.test.ts` and `src/app/api/__tests__/branch-scope-child-writes.pglite.test.ts` with failing coverage for the new audit table, new handlers, mismatched parent-child references and concealed resources.

#### Implementation

- [ ] T014 Define the order, table and billable-line constraints in `src/lib/db/schema.ts` following [data-model.md](data-model.md), specifically `restaurant_orders.discount_type`, `restaurant_orders.discount_value`, `restaurant_orders.discount_amount`, `restaurant_orders.discount_reason`, `restaurant_orders.tenant_id`, `restaurant_orders.branch_id`, `restaurant_orders.table_id`, `restaurant_orders.status`, `restaurant_orders.sale_id`, `restaurant_orders.updated_at`, `restaurant_tables.current_order_id`, `restaurant_tables.occupied_at`, `restaurant_order_items.tenant_id`, `restaurant_order_items.order_id`, `restaurant_order_items.quantity`, `restaurant_order_items.unit_price`, `restaurant_order_items.modifiers`, `restaurant_order_items.notes` and `restaurant_order_items.performers`. Include the partial unique running-table assignment index.
- [ ] T015 Extend `src/lib/db/schema.ts` with plural `restaurantOrdersRelations.kitchenOrders`, tenant-qualified kitchen relationships and indexes following [data-model.md](data-model.md), specifically `kitchen_orders.id`, `kitchen_orders.tenant_id`, `kitchen_orders.restaurant_order_id`, `kitchen_orders.batch_no`, `kitchen_orders.status`, `kitchen_orders.left_screen_at`, `kitchen_orders.created_at`, `kitchen_order_items.tenant_id`, `kitchen_order_items.kitchen_order_id`, `kitchen_order_items.restaurant_order_item_id`, `kitchen_order_items.submitted_quantity`, `kitchen_order_items.legacy_baseline_quantity` and `kitchen_order_items.status`.
- [ ] T016 Define `restaurant_order_item_voids` in `src/lib/db/schema.ts` with the constraints and indexes specified in [data-model.md](data-model.md) for `restaurant_order_item_voids.id`, `restaurant_order_item_voids.tenant_id`, `restaurant_order_item_voids.branch_id`, `restaurant_order_item_voids.correction_id`, `restaurant_order_item_voids.restaurant_order_id`, `restaurant_order_item_voids.restaurant_order_item_id`, `restaurant_order_item_voids.kitchen_order_item_id`, `restaurant_order_item_voids.quantity`, `restaurant_order_item_voids.unit_price`, `restaurant_order_item_voids.value`, `restaurant_order_item_voids.reason`, `restaurant_order_item_voids.voided_by`, `restaurant_order_item_voids.voided_at`, `restaurant_order_item_voids.pos_opening_entry_id`, `restaurant_order_item_voids.acknowledged_by` and `restaurant_order_item_voids.acknowledged_at`.
- [ ] T017 Add settlement snapshots and the non-void, non-return restaurant sale uniqueness constraint to `src/lib/db/schema.ts` following [data-model.md](data-model.md), specifically `sales.restaurant_order_id`, `sales.restaurant_order_no`, `sales.restaurant_order_type`, `sales.restaurant_table_name`, `sales.restaurant_server_name`, `sale_items.restaurant_order_item_id`, `sale_items.restaurant_modifiers` and `sale_items.restaurant_notes`.
- [ ] T018 Create exactly one migration, `drizzle/NNNN_restaurant_kitchen_integrity.sql` (number assigned by the PM at PR time), and its contiguous entry in `drizzle/meta/_journal.json` with a strictly later `when`. Implement T014–T017, tenant-qualified keys, tenant RLS, restrictive branch policies, ancestry validation and repeat-safe proven ownership linkage. Preserve legacy history, reject ambiguous data and omit embedded `BEGIN`/`COMMIT`. Verify T007–T008.
- [ ] T019 [P] Update `cascadeDeleteTenant` in `src/lib/billing/delete-tenant.ts` to clear tenant-owned table and order-sale cycles, handle sale-item references and remove withdrawals before kitchen allocations, restaurant lines and remaining dependent records. Preserve subscription locks and unsettled-payment checks. Verify T009.
- [ ] T020 [P] Qualify tax and modifier reads in `src/lib/utils/tax-template-resolver.ts`, `src/lib/utils/tax-recalculate.ts` and `src/lib/pos/profile-rules.ts`. Pass tenant identity through `src/app/api/work-orders/[id]/parts/route.ts` and `src/app/api/work-orders/[id]/services/route.ts` without changing their calculation policies.
- [ ] T021 [P] Qualify the opening header and every nested tenant-owned read in `src/app/api/pos-opening-entries/[id]/route.ts`, retaining `visibleRow` and the existing detail audience. Verify the opening cases in T010.
- [ ] T022 [P] Register the audit table and new restaurant and kitchen handlers in `src/lib/branches/scope-coverage.ts`. Reuse the existing tenant and branch access rules in `src/lib/db/tenant-context.ts`, `src/lib/db/with-auth-tenant.ts` and `src/lib/branches/scope.ts`. Preserve company-only table discovery.
- [ ] T023 Create `src/lib/pos/restaurant-bill.ts` to calculate accepted billable lines, subtotal, taxes, applicable adjustments and total through `src/lib/money/index.ts`, `src/lib/utils/tax-template.ts`, `src/lib/utils/money-values.ts` and existing profile rules. Validate performer shares with `src/lib/sales/performers.ts` and `src/lib/branches/staff.ts`. Apply [data-model.md](data-model.md) rules for `restaurant_order_items.item_id`, `restaurant_order_items.item_name`, `restaurant_order_items.unit_price`, `restaurant_order_items.modifiers`, `restaurant_order_items.performers`, `restaurant_orders.subtotal`, `restaurant_orders.tax_amount`, `restaurant_orders.tax_breakdown`, `restaurant_orders.tip_amount`, `restaurant_orders.delivery_fee` and `restaurant_orders.total`.
- [ ] T024 Establish shared scoped order locking, exact version comparison, monotonic version advancement and transaction-bound command handling in `src/lib/pos/restaurant-bill.ts`, reusing `src/lib/idempotency/server.ts`, `src/lib/branches/operations.ts` and `src/lib/effects/scope.ts`. Resolve authorized replay before stale checks and preserve the existing shift-first lock order.
- [ ] T025 Update affected fixture requests and assertions in `src/app/api/__tests__/restaurant-order-sale-link.pglite.test.ts`, `src/app/api/__tests__/qa-shift-restaurant-order.pglite.test.ts`, `src/app/api/__tests__/money-jsonb.pglite.test.ts`, `src/app/api/__tests__/branch-round1-fixes.pglite.test.ts`, `src/app/api/__tests__/branch-scope-stock-oracle.pglite.test.ts`, `src/app/api/__tests__/branch-scope-strict-404.pglite.test.ts` and `src/app/api/__tests__/branch-scope-round2-regressions.pglite.test.ts` for first-line creation, versions and plural batches. Preserve every original money, authorization, stock and replay invariant.

**Checkpoint**: Migration replay, rollback, deletion, isolated pricing and the shared command infrastructure are verified before story integration.

### Phase 3: US1 — Send a dine-in order in batches (P1) — MVP

**Goal**: Persist a table bill without starting preparation. Send all outstanding quantities exactly once per accepted batch.

**Independent test**: Select T7, add the four-unit KWD 4.750 dinner bill, send, attempt an empty send, add Kunafa and Orange Juice, and send again. Verify two distinct tickets and unchanged first-batch progress.

#### Tests first

- [ ] T026 [P] [US1] Reproduce B1 in `src/app/api/__tests__/order-to-kitchen-submission.pglite.test.ts`. Assert zero kitchen work during creation and addition, one complete numbered batch per non-empty send, positive immutable allocations, empty-send semantics and preserved earlier preparation.
- [ ] T027 [P] [US1] Create failing submission recovery tests in `src/app/api/__tests__/order-to-kitchen-submission-retry.pglite.test.ts` for double taps, concurrent keys, same-key replay, response loss, stale versions, an insertion failure after a partial batch and exactly one post-commit creation notification.
- [ ] T028 [P] [US1] Create failing POS tests in `src/app/c/[slug]/pos/__tests__/order-to-kitchen-send.test.tsx` for real Send requests, initial save failure, rapid additions, disabled conflicting actions, confirmed quantities, empty sends and malformed or rejected responses.
- [ ] T029 [P] [US1] Extend `src/components/pos/__tests__/CartPanel.test.tsx` and `src/components/restaurant/__tests__/restaurant-i18n.test.tsx` with failing assertions for sent and unsent quantities, stable line identity, pending changes, visible failures, translated controls and keyboard operation.

#### Implementation

- [ ] T030 [US1] Extend `src/lib/validation/schemas/restaurant.ts` and use `src/lib/validation/helpers.ts` to validate non-empty first-line creation, stable line references, positive quantities, exact prices, performer assignments, `expectedUpdatedAt` and a send request containing no client-selected allocations.
- [ ] T031 [US1] Update `src/app/api/restaurant-orders/route.ts` and `src/app/api/restaurant-orders/[id]/items/route.ts` to create the bill and initial items atomically, add subsequent confirmed lines without kitchen writes, resolve the branch with `restaurantOrderInsert`, validate references and use the shared bill calculation.
- [ ] T032 [US1] Create `src/lib/pos/restaurant-kitchen.ts` for transaction-bound allocation reads, legacy baseline handling, outstanding quantity calculation and numbered batch creation. Apply the quantity equations and first-send boundary from [data-model.md](data-model.md) for `restaurant_order_items.quantity`, `kitchen_orders.batch_no`, `kitchen_order_items.submitted_quantity`, `kitchen_order_items.legacy_baseline_quantity` and `kitchen_order_items.status`.
- [ ] T033 [US1] Create `src/app/api/restaurant-orders/[id]/send/route.ts` with `manageRestaurantOrders`, authenticated station 1.10 reservation, locked exact version, full outstanding submission and the confirmed `{ order, batch, sentQuantity }` response. Return a successful null batch for zero outstanding work.
- [ ] T034 [US1] Update `src/app/api/restaurant-orders/route.ts`, `src/app/api/restaurant-orders/[id]/route.ts` and `src/app/api/restaurant-orders/[id]/items/route.ts` to return authorized plural batch summaries, positive billable lines, accepted prices, stable IDs, sent, unsent and voided quantities, totals and the confirmed version.
- [ ] T035 [US1] Publish committed restaurant and kitchen changes through `src/lib/websocket/broadcast.ts`, `src/lib/websocket/events.ts` and `src/lib/effects/scope.ts`. Emit one branch-scoped kitchen creation per accepted batch and none for ordinary saves, empty sends, failures or replays.
- [ ] T036 [US1] Replace the toast-only `handleSendToKitchen` and unchecked addition flow in `src/app/c/[slug]/pos/page.tsx`. Persist the first addition, serialize subsequent additions, retain confirmed state on failure and use `restaurantOrderItemId` separately from `cartLineId` in `src/components/pos/types.ts`.
- [ ] T037 [US1] Convert touched controls in `src/components/pos/CartPanel.tsx` and `src/components/restaurant/OrderDetailDrawer.tsx` to ui-sdk. Display confirmed quantities, submission state, pending changes, empty-send feedback and actionable errors.
- [ ] T038 [P] [US1] Add matching submission, quantity and save-state translations in `messages/ar/restaurant.json`, `messages/en/restaurant.json`, `messages/ar/pos.json` and `messages/en/pos.json`.

**Checkpoint**: US1 independently demonstrates explicit batch submission and retry safety. This is the functional MVP checkpoint. PR 1 remains incomplete until both settlement paths are protected.

### Phase 4: US2 — Send takeaway, delivery and pre-table orders (P1)

**Goal**: Persist every service type from its first confirmed addition and safely attach an existing dine-in bill to a table.

**Independent test**: Create takeaway at KWD 3.500, delivery without optional details and pre-table dine-in at KWD 2.250. Assign T1 to the existing dine-in order and verify unchanged lines and one correct submission per order.

#### Tests first

- [ ] T039 [P] [US2] Reproduce B2 in `src/app/api/__tests__/order-to-kitchen-service-types.pglite.test.ts` for all three service types, optional delivery fields, pre-table persistence, assignment, pre-send type changes, missing-table refusal on send, close and settlement, and immutable type and table after first submission.
- [ ] T040 [P] [US2] Reproduce the abandoned-selection part of B4 in `src/app/api/__tests__/order-to-kitchen-table-claim.pglite.test.ts`. Cover reserved, unavailable and inactive tables, simultaneous claims, failed initial transactions, counter rollback, conditional release, valid server inheritance and company-only assignment.
- [ ] T041 [P] [US2] Create failing caller tests in `src/app/c/[slug]/pos/__tests__/order-to-kitchen-service-types.test.tsx` and `src/components/restaurant/__tests__/order-creation.test.tsx` for pre-table entry, type switching, failed assignment, retained local input and initial billable-item collection in Orders and waitstaff.

#### Implementation

- [ ] T042 [US2] Update creation and order-edit validation in `src/lib/validation/schemas/restaurant.ts` to permit unassigned dine-in and optional delivery details, reject inapplicable table references, support permitted explicit clearing and enforce action-specific table requirements.
- [ ] T043 [US2] Implement transactional company-authorized claim, attachment and conditional release in `src/lib/pos/restaurant-bill.ts`, `src/app/api/restaurant-orders/route.ts` and `src/app/api/restaurant-orders/[id]/route.ts`. Follow [data-model.md](data-model.md) for `restaurant_tables.tenant_id`, `restaurant_tables.id`, `restaurant_tables.status`, `restaurant_tables.is_active`, `restaurant_tables.current_order_id`, `restaurant_tables.occupied_at`, `restaurant_tables.server_id`, `restaurant_orders.order_type`, `restaurant_orders.table_id` and `restaurant_orders.server_id`. Lock affected tables in stable order.
- [ ] T044 [US2] Replace selection-time order creation in `handleTableSelect` and `ensureRestaurantOrder` in `src/app/c/[slug]/pos/page.tsx`. Preserve pre-table line IDs, handle disputed ownership without discarding input and prevent service-type changes after submission.
- [ ] T045 [US2] Convert touched controls in `src/components/pos/TableSelector.tsx`, `src/components/pos/OrderTypeSelector.tsx`, `src/app/c/[slug]/restaurant/orders/page.tsx` and `src/app/c/[slug]/restaurant/waitstaff/page.tsx` to ui-sdk. Require an initial billable item before creation and use confirmed order versions for subsequent actions.
- [ ] T046 [P] [US2] Add paired service-type, assignment, conflict and missing-table messages in `messages/ar/restaurant.json`, `messages/en/restaurant.json`, `messages/ar/pos.json` and `messages/en/pos.json`.

**Checkpoint**: All service types persist before send. Selection alone creates no occupancy, and no table can acquire two running bills.

### Phase 5: US3 — Correct quantities and retract sent items (P1)

**Goal**: Keep cart, saved bill and kitchen allocations consistent through quantity changes, instruction replacements and audited withdrawals.

**Independent test**: Send the KWD 4.750 dinner bill, remove one Karak Tea using a listed reason, and verify KWD 4.500 in the confirmed cart and order, one KWD 0.250 withdrawal and one remaining tea. Verify final sale and receipt through US4 and US7.

#### Tests first

- [ ] T047 [P] [US3] Reproduce B3's incorrect KWD 4.750 persisted amount in `src/app/api/__tests__/order-to-kitchen-corrections.pglite.test.ts`. Assert the corrected KWD 4.500 bill, one original-batch tea withdrawal, held-only removal, increases, held-first reductions, newest-first multi-batch allocation, submitted-line removal and final-item termination.
- [ ] T048 [P] [US3] Create failing targeted replacement tests in `src/app/api/__tests__/order-to-kitchen-replacements.pglite.test.ts` for `affectedQuantity` and `affectedSentQuantity`, including two sent and three held burgers, one submitted replacement, a KWD 14.750 new total, KWD 3.000 withdrawal, held-only splits, note-only pricing, inherited performers, invalid selections, rollback and replay.
- [ ] T049 [P] [US3] Create failing Q2, Q4 and Q5 audit tests in `src/app/api/__tests__/order-to-kitchen-void-audit.pglite.test.ts` for permission separation, active `sales_order` reasons, built-in fallback, rejected free text, actual actor, shared correction time, opening attribution, no-opening withdrawal, exact pre-discount and pre-tax values, served history and paid refusal.
- [ ] T050 [P] [US3] Create failing notice tests in `src/app/api/__tests__/order-to-kitchen-retractions.pglite.test.ts` for independent outstanding notices, original preparation instructions, partial and full withdrawals, cancellation and departure survival, conditional acknowledgement, actor preservation, retry and unauthorized access.
- [ ] T051 [P] [US3] Create failing UI tests in `src/components/restaurant/__tests__/order-corrections.test.tsx` and `src/app/c/[slug]/restaurant/kitchen/__tests__/retractions.test.tsx` for targeted quantity selection, listed reasons, confirmed cart totals, failed saves, distinct notices, acknowledgement and reload.
- [ ] T052 [P] [US3] Create failing exclusion tests in `src/app/api/__tests__/order-to-kitchen-zero-lines.pglite.test.ts` for retained zero-quantity history, billable projections, recipe consumption, sale contents and `getMenuPerformance` distinct order counts.

#### Implementation

- [ ] T053 [US3] Extend `src/lib/validation/schemas/restaurant.ts` and `src/lib/validation/helpers.ts` for validated item PUT and DELETE bodies, permitted null clearing, affected quantities, notes, modifier selections, price changes, performer shares and listed cancellation reasons. Reject ambiguous instruction and absolute-quantity changes and financial-route preparation status changes.
- [ ] T054 [US3] Implement deterministic withdrawal allocation and targeted instruction replacement in `src/lib/pos/restaurant-kitchen.ts`. Freeze applicable legacy baselines before mutation, preserve submitted instructions and served history, cancel fully withdrawn nonterminal work and retain remaining preparation status. Follow [data-model.md](data-model.md) quantity and instruction replacement rules.
- [ ] T055 [US3] Enforce `manageRestaurantOrders` and active tenant-specific `sales_order` reasons in `src/lib/pos/restaurant-kitchen.ts` and `src/app/api/cancellation-reasons/route.ts`. Reuse the existing built-in reason fallback. Resolve `findOpenShiftOfCashier` before the order lock and persist immutable correction allocations using `mulMoney` under the [data-model.md](data-model.md) retraction constraints.
- [ ] T056 [US3] Replace duplicated recalculation, kitchen-status propagation and destructive deletion in `src/app/api/restaurant-orders/[id]/items/[itemId]/route.ts` with scoped, versioned, idempotent corrections. Return confirmed line and withdrawal identities, terminate empty bills without payment, release only matching ownership and publish affected changes after commit.
- [ ] T057 [US3] Restrict header deletion in `src/app/api/restaurant-orders/[id]/route.ts` to eligible previously empty open records without retained history. Exclude zero-quantity history from `getMenuPerformance` in `src/lib/reports/business-specific.ts` and from billable and ingredient projections.
- [ ] T058 [US3] Create `src/app/api/kitchen-orders/retractions/route.ts` and `src/app/api/kitchen-orders/retractions/[id]/acknowledge/route.ts` with tenant-qualified ancestry, branch authorization, confirmation-time ordering, independent notice visibility and one-time acknowledgement that preserves financial evidence.
- [ ] T059 [US3] Connect confirmed corrections in `src/app/c/[slug]/pos/page.tsx`, `src/components/pos/CartPanel.tsx`, `src/components/pos/ModifierPickerModal.tsx`, `src/components/pos/PerformerPicker.tsx`, `src/components/restaurant/OrderDetailDrawer.tsx` and `src/app/c/[slug]/restaurant/waitstaff/page.tsx`. Convert touched controls to ui-sdk and preserve original and replacement identities.
- [ ] T060 [US3] Add a listed-reason-only withdrawal mode to `src/components/modals/CancellationReasonModal.tsx` while preserving existing callers. Display separate persistent withdrawal notices and checked acknowledgement actions in `src/app/c/[slug]/restaurant/kitchen/page.tsx`.
- [ ] T061 [P] [US3] Add matching correction, reason, quantity, acknowledgement and failure messages in `messages/ar/restaurant.json`, `messages/en/restaurant.json`, `messages/ar/pos.json`, `messages/en/pos.json`, `messages/ar/sales.json` and `messages/en/sales.json`.

**Checkpoint**: Corrected bills and kitchen quantities agree immediately. Every submitted withdrawal is attributable and independently visible until acknowledged.

### Phase 6: US4 — Clear kitchen work when a bill ends (P1)

**Goal**: Protect both settlement writers, preserve truthful kitchen visibility, prevent detached checkout and complete or cancel each bill safely.

**Independent test**: Exercise POS settlement, drawer completion, failed automatic submission, unpaid close, cancellation, linked-sale recovery, retained paid takeaway, paid delivery and table reuse. Compare persisted financial effects, active work and ownership after every action.

#### Tests first

- [ ] T062 [P] [US4] Reproduce B4 in `src/app/api/__tests__/order-to-kitchen-settlement.pglite.test.ts` for unpaid close, cancellation with earlier withdrawals, both payment writers, all Q1 service-type and batch combinations, conditional table release, abandonment, retained paid work, final served work and repeated bump.
- [ ] T063 [P] [US4] Create the mandatory Q1 failed-send-no-payment test in `src/app/api/__tests__/order-to-kitchen-settlement-rollback.pglite.test.ts`. Inject failures after header insertion, after a submitted line and after automatic send during financial writing. Run ten failed automatic sends across both writers. Assert zero new batches, allocations, sales, sale items, tenders, cash, customer, loyalty, gift-card, stock, recipe, GL, successful reservation or creation-event effects. Preserve the original bill, version, ownership and retry identity.
- [ ] T064 [P] [US4] Create the Q7 menu-price-change test in `src/app/api/__tests__/order-to-kitchen-ring-prices.pglite.test.ts`. Ring a KWD 2.750 burger with KWD 0.250 Extra cheese, change both menu prices, deactivate the modifier and settle through each writer. Assert KWD 3.000, accepted instructions, validated new additions, note-only edits and performer shares.
- [ ] T065 [P] [US4] Create failing complete-bill comparison tests in `src/app/api/__tests__/order-to-kitchen-settlement-validation.pglite.test.ts` for duplicate, omitted and substituted lines, swapped instructions, changed performers, identical grand totals with different contents, one-fils discrepancies, stale payment, missing tables, invalid shifts, tender rules and permission separation. Include the corrected B3 cash KWD 2.000 and card KWD 2.500 settlement.
- [ ] T066 [P] [US4] Create the Q10 detached-sale refusal test in `src/app/api/__tests__/order-to-kitchen-detached-sale.pglite.test.ts` for missing `restaurantOrderId`, omitted or mismatched `orderType`, generic held-sale substitution and failed first saves. Preserve supported retail sales and returns.
- [ ] T067 [P] [US4] Extend `src/app/api/__tests__/restaurant-order-sale-link.pglite.test.ts` with failing recovery tests for competing payment keys, committed POS sale followed by failed completion, original-sale reuse from open and closed orders, contradictory links, revoked access, completion retries, terminal guards, snapshot preservation and reused-table races.
- [ ] T068 [P] [US4] Create failing delivery tests in `src/app/api/__tests__/order-to-kitchen-delivery.pglite.test.ts` for authorized post-payment progression, dispatch fields, delivered timestamps, failed delivery, repeated operations, cancelled orders and rejected mixed financial changes.
- [ ] T069 [P] [US4] Create failing kitchen visibility tests in `src/app/api/__tests__/order-to-kitchen-visibility.pglite.test.ts` for empty and legacy headers, inactive legacy parents, remaining quantities, departed-ticket detail, retained paid batches, acknowledgement independence and rejection of blind child-status overwrites.
- [ ] T070 [P] [US4] Create failing UI tests in `src/app/c/[slug]/pos/__tests__/order-to-kitchen-payment.test.tsx` and `src/components/restaurant/__tests__/order-completion.test.tsx` for hidden Hold, guarded handlers and shortcuts, generic Recall refusal, failed automatic send, accepted payment with failed completion, paid guards and verified original-sale recovery.
- [ ] T071 [P] [US4] Create failing attempt tests in `src/lib/pos/__tests__/restaurant-command-intent.test.ts` for exact method, endpoint, body and key retention, operation-specific response validation, malformed successful responses, empty sends and serialization of conflicting commands on one bill.

#### Implementation

- [ ] T072 [US4] Extend `src/lib/validation/schemas/sales.ts` and `src/lib/validation/schemas/restaurant.ts` with restaurant association, confirmed version, stable line IDs, accepted instructions, adjustment comparisons, completion, cancellation, bump and separate delivery-operation validation. Preserve existing sale and return fingerprints.
- [ ] T073 [US4] Extend `src/lib/pos/restaurant-bill.ts` and `src/lib/pos/profile-rules.ts` to compare the full locked accepted bill, including normalized performers and exact amounts. Use stored prices for unchanged restaurant lines while retaining current payment authority, stock, profile, staff and adjustment checks.
- [ ] T074 [US4] Implement shared settlement submission, verified paid-state detection, Q1 departure, conditional bump and cancellation withdrawal operations in `src/lib/pos/restaurant-kitchen.ts`. Use the enclosing transaction, the automatic batch ID and [data-model.md](data-model.md) rules for `restaurant_orders.sale_id`, `sales.restaurant_order_id` and `kitchen_orders.left_screen_at`. Preserve preparation history and outstanding notices.
- [ ] T075 [US4] Integrate the shared submission into `src/app/api/sales/route.ts` after locked bill validation and before financial writes. Enforce authenticated restaurant-mode association even when the client omits type or supplies a held-sale ID. Preserve `sale.create` replay, shift and tender checks, existing financial effects, accepted sale and line snapshots, Q1 visibility and deferred broadcasts.
- [ ] T076 [US4] Integrate the same transaction-bound submission into the merged B9 completion writer in `src/app/api/restaurant-orders/[id]/route.ts` before financial writes. Require a closed unpaid bill for new drawer settlement, preserve the B9 tender contract, write accepted snapshots, apply Q1 visibility and roll back the entire operation on failure.
- [ ] T077 [US4] Implement unpaid close, cancellation, verified linked completion from open or closed orders, paid and terminal mutation guards, positive-only recipe consumption and matching-pointer table release in `src/app/api/restaurant-orders/[id]/route.ts`. Reuse original sale effects without another payment, batch or collection-shift prerequisite.
- [ ] T078 [US4] Implement the separate delivery progression operation in `src/app/api/restaurant-orders/[id]/route.ts` and update `src/app/c/[slug]/restaurant/deliveries/page.tsx` with checked ui-sdk actions. Apply [data-model.md](data-model.md) rules for `restaurant_orders.delivery_status`, `restaurant_orders.driver_name`, `restaurant_orders.driver_phone`, `restaurant_orders.estimated_delivery_time` and `restaurant_orders.actual_delivery_time`.
- [ ] T079 [US4] Update `src/app/api/kitchen-orders/route.ts` and `src/app/api/kitchen-orders/[id]/route.ts` with scoped remaining-work projections, paid markers, inactive legacy filtering, authorized departed-ticket reads and idempotent bump. Remove blind ticket-wide child-status overwrites. Exclude empty, fully served, fully withdrawn and departed work.
- [ ] T080 [US4] Extend `src/lib/pos/checkout-intent.ts` for restaurant operation identity, method preservation, exact request recovery, validated command outcomes and serialization. Preserve existing sale and return prefixes and old records with implicit POST.
- [ ] T081 [US4] Update `src/app/c/[slug]/pos/page.tsx`, `src/components/pos/CartPanel.tsx` and `src/components/pos/POSPaymentModal.tsx` to prevent detached checkout and generic Hold/Recall, wait for confirmed mutations, submit accepted bill identity and version, expose failed sends and preserve `runPostSaleSteps` recovery against the original sale.
- [ ] T082 [US4] Update `src/components/restaurant/OrderDetailDrawer.tsx`, `src/app/c/[slug]/restaurant/orders/page.tsx` and `src/app/c/[slug]/restaurant/kitchen/page.tsx` with checked close, cancellation, completion and bump handling, paid-state feedback, recovery-only controls and ui-sdk conversion.
- [ ] T083 [P] [US4] Add matching payment, recovery, delivery, cancellation, paid-ticket and error messages in `messages/ar/posCheckout.json`, `messages/en/posCheckout.json`, `messages/ar/restaurant.json`, `messages/en/restaurant.json`, `messages/ar/pos.json`, `messages/en/pos.json`, `messages/ar/common.json` and `messages/en/common.json`.

**Checkpoint**: Both settlement writers submit outstanding quantities atomically. All ten failed-send attempts leave zero additional financial or kitchen effects. A paid bill cannot be charged or edited again.

### Phase 7: PR 1 polish, validation and heavy review

- [ ] T084 Extend and run `e2e/tests/ui-workflows/order-to-kitchen.spec.ts` for the PR 1 UI surfaces. Verify Arabic RTL and English LTR at 390, 820, 1024 and 1440 px, 44 × 44 px targets below 1024 px, no page overflow, internally scrolling complete phone tables, keyboard access, focus restoration, Latin digits, Gregorian dates and tenant display formatting.
- [ ] T085 Run `specs/002-order-to-kitchen-integrity/quickstart.md` Setup, Fixture, Automated regression baseline, sections 1–7, 9–12, applicable 14–15, 19 and 22, and Migration and lifecycle rehearsal. Exercise the PR 1 portions of recovery scenarios without depending on the PR 2 picker. Record B1–B4, B3 money, Q1, Q7, Q10 and tenant-isolation evidence.
- [ ] T086 Run the focused suites in `specs/002-order-to-kitchen-integrity/quickstart.md` Delivery gates, then run `npx tsc --noEmit --incremental false -p .`, `npx eslint .`, `npm run validate:migrations` and `npx jest --ci` from the root containing `package.json`. Require zero lint errors and record full results and any isolated reruns.
- [ ] T087 Apply `clean-code-guard` and `test-guard` to the PR 1 diff against `.specify/memory/constitution.md` and `docs/pospay/PIPELINE.md`. Check transaction boundaries, tenant predicates, migration discipline, preserved assertions, ui-sdk conversion and the absence of unrelated financial changes.
- [ ] T088 Complete independent Codex sol read-only review followed by M4 debate under `.specify/memory/constitution.md` and `docs/pospay/PIPELINE.md`. Resolve findings, repeat affected tests and all four gates, and observe the three-round local limit. The lead commits and opens the PR with the B9 base, **Data change** scope, legacy baseline, rollback and acceptance evidence. The PM requests GitHub Codex review and merges after findings and CI are resolved. Ops performs the prescribed read-only post-merge checks.

**Delivery checkpoint**: PR 1 is independently safe for all supported service types. No automatic-send or financial-integrity work may be deferred to PR 2.

---

## PR 2 — B4 and B7, handover and recovery

**Gate and dependencies**: **BLOCKED until PR 1 is merged, the payments lead's drawer-completion product-stock and GL parity fix lands, and the passing POS-versus-drawer comparison test exists.** Rebase on B9 and the merged PR 1. Preserve the payments-owned financial implementation.

### Phase 8: PR 2 setup and financial parity gate

**Purpose**: Establish equivalent financial outcomes before extending recovery and handover.

- [ ] T089 Verify the payments lead's existing comparison test and merged writer in `src/app/api/sales/route.ts` and `src/app/api/restaurant-orders/[id]/route.ts`. Confirm the parity matrix from `specs/002-order-to-kitchen-integrity/quickstart.md` section 13. Stop PR 2 integration if either prerequisite is absent.
- [ ] T090 Extend or create the station-specific comparison suite in `src/app/api/__tests__/order-to-kitchen-parity.pglite.test.ts` using equivalent confirmed restaurant fixtures. Compare normalized sales, accepted lines, taxes, tenders, opening attribution, expected cash, product stock, recipe stock, customer balances and balanced GL effects. Exercise both writers winning the same-bill settlement race and recovery of the losing attempt. Require passing parity before proceeding.
- [ ] T091 Run existing financial regressions in `src/app/api/__tests__/money-sales.pglite.test.ts`, `src/app/api/__tests__/split-payment.pglite.test.ts`, `src/app/api/__tests__/sale-idempotency.pglite.test.ts` and `src/app/api/__tests__/sale-idempotency-rollback.pglite.test.ts`. Record payments-owned baseline behaviour and preserve existing assertions across integration.

**Checkpoint**: Both writers have equivalent verified financial effects. A missing or failing parity comparison blocks PR 2.

### Phase 9: US5 — Reopen a running table bill on another device (P1)

**Goal**: Restore every authorized running restaurant bill after reload or handover, including pre-table dine-in, takeaway, delivery, closed unpaid and paid pending-completion orders.

**Independent test**: Cashier A saves and sends part of T7's bill. Cashier B opens occupied T7, restores its complete contents, adds and sends only outstanding quantities, then settles through the existing POS. Both devices converge on the same completed bill.

#### Tests first

- [ ] T092 [P] [US5] Reproduce B7 in `src/app/api/__tests__/order-to-kitchen-running-bills.pglite.test.ts`. Cover all running service types, closed unpaid and paid recovery-only entries, excluded terminal bills, table filtering, scoped pagination and counts, concealed references, read-only reopening and complete detail hydration.
- [ ] T093 [P] [US5] Create failing handover tests in `src/app/api/__tests__/order-to-kitchen-handover.pglite.test.ts` for stable order and line IDs, original assigned server, customer, modifiers, notes, sent quantities, confirmed prices, discounts, tax, tips, delivery details and 6000/4000 performer shares. Exercise authorized edits, send and mixed-tender settlement after reopening.
- [ ] T094 [P] [US5] Create failing UI tests in `src/components/pos/__tests__/RunningBillsModal.test.tsx` and `src/components/pos/__tests__/TableSelector.test.tsx` for occupied-table reopening, all-type filters, pre-table recovery, restricted directory access, deliberate cart switching, preserved unrelated input, loading, empty and failure states.
- [ ] T095 [P] [US5] Create failing conflict tests in `src/app/c/[slug]/pos/__tests__/order-to-kitchen-handover.test.tsx` for two-device simultaneous claims, stale correction and payment, future timestamps, confirmed-state reload, explicit reapplication, failed assignment, pending attempts and prevention of silent merging.
- [ ] T096 [P] [US5] Extend `src/lib/pos/__tests__/checkout-intent.test.ts` with failing two-bill recovery tests for independent pending commands, creation-intent transfer, rapid additions, exact PUT and DELETE recovery, altered-key payloads, 503, expired authentication, unreadable 2xx responses and payment blocked by unresolved edits.
- [ ] T097 [P] [US5] Create failing reconciliation tests in `src/app/api/__tests__/order-to-kitchen-reconciliation.pglite.test.ts` for bounded `submittedSince` pagination, stable time and batch-ID ordering, overlapping reads, rapidly departed batches, legacy exclusion, failed-page recovery and branch isolation.
- [ ] T098 [P] [US5] Extend `src/hooks/__tests__/useRealtimeData.polling.test.tsx`, `src/lib/websocket/__tests__/branch-delivery.test.ts` and `src/lib/websocket/__tests__/company-only-delivery.test.ts` with failing rapid-identity, connected 15-second reconciliation, reconnect, visible-tab refresh, duplicate transport, company-only table and WebSocket/SSE permission-loss scenarios.
- [ ] T099 [P] [US5] Add failing persisted authorization tests in `src/app/api/__tests__/ws-scope.pglite.test.ts` for restaurant, kitchen and table delivery following membership or branch changes. Verify unauthorized connections receive no concealed identity, instructions or payment state.

#### Implementation

- [ ] T100 [US5] Extend `src/lib/validation/schemas/restaurant.ts`, `src/app/api/restaurant-orders/route.ts` and `src/app/api/restaurant-orders/[id]/route.ts` with the validated `running=true` filter, scoped count and pagination, complete accepted projections, authorized table lookup and recovery-only paid entries. Preserve existing list filters.
- [ ] T101 [US5] Create `src/components/pos/RunningBillsModal.tsx` using ui-sdk dialog, field, button and selection behaviours. Support all service types, optional service details, sent state, confirmed totals, payment status, keyboard navigation and focus restoration.
- [ ] T102 [US5] Update `src/components/pos/TableSelector.tsx` and `src/components/pos/CartPanel.tsx` to open authorized occupied bills through scoped restaurant reads, expose Running bills in place of restaurant Recall and preserve company-only directory access.
- [ ] T103 [US5] Implement complete hydration and deliberate bill switching in `src/app/c/[slug]/pos/page.tsx` and `src/components/pos/types.ts`. Restore stable line identities, prices, instructions, server, customer, sent quantities, performers, delivery details and accepted adjustments without creating an order or submission.
- [ ] T104 [US5] Restore accepted payment and performer state in `src/components/pos/POSPaymentModal.tsx` and `src/components/pos/PerformerPicker.tsx`. Preserve profile authority, normalized shares, existing tender behaviour and the original service assignment.
- [ ] T105 [US5] Complete bill-specific storage and recovery in `src/lib/pos/checkout-intent.ts`, including creation identities, serialized same-bill changes, independent attempts on different bills, operation-specific success validation and exact retry of the original method, endpoint, body and key.
- [ ] T106 [US5] Implement explicit switching, disputed ownership recovery, stale-action reload and review-before-retry in `src/app/c/[slug]/pos/page.tsx` and `src/components/pos/PendingAttemptDialog.tsx`. Preserve unrelated carts and unresolved attempts. Prevent silent replay of a changed request.
- [ ] T107 [US5] Add scoped persisted batch reconciliation reads to `src/app/api/kitchen-orders/route.ts` and `src/lib/validation/schemas/restaurant.ts`. Use server-defined overlapping boundaries, stable pagination by `kitchen_orders.created_at` and `kitchen_orders.id` from [data-model.md](data-model.md), and include verified departed batches independently of active work.
- [ ] T108 [US5] Extend `src/hooks/useRealtimeData.ts`, `src/lib/websocket/events.ts`, `src/lib/websocket/server.ts` and `server.ts` to consume authorized creation identities before debounce, deduplicate by tenant and batch ID, refresh immediately on reconnect and visibility restoration, reconcile every 15 seconds while connected and enforce current permissions for WebSocket and SSE.
- [ ] T109 [US5] Integrate persisted reconciliation into `src/app/c/[slug]/pos/page.tsx`, `src/app/c/[slug]/restaurant/kitchen/page.tsx`, `src/app/c/[slug]/restaurant/orders/page.tsx` and `src/components/restaurant/OrderDetailDrawer.tsx`. Establish a mount baseline, advance the boundary only after complete reads, refresh active work and notices separately and clear inaccessible state on identity changes.
- [ ] T110 [P] [US5] Add matching picker, hydration, switching, stale-action, pending-attempt and freshness messages in `messages/ar/pos.json`, `messages/en/pos.json`, `messages/ar/posCheckout.json`, `messages/en/posCheckout.json`, `messages/ar/restaurant.json` and `messages/en/restaurant.json`.

**Checkpoint**: Authorized devices can reopen and amend the same saved bill. An interrupted operation cannot overwrite another bill's attempt or silently replace confirmed work.

### Phase 10: US4 — Recover paid bills and synchronize table release (P1)

**Goal**: Complete the remaining B4 recovery and table-map scenarios without repeating payment or preparation.

**Independent test**: Commit a POS sale, interrupt `runPostSaleSteps`, reload on another device, recover the linked sale and reuse the table. Retry the original action and verify the new table owner and financial effects remain unchanged.

#### Tests first

- [ ] T111 [P] [US4] Extend `src/app/api/__tests__/sale-idempotency.pglite.test.ts` and `src/app/api/__tests__/restaurant-order-sale-link.pglite.test.ts` with failing pre-deployment checkout cases for unchanged request fingerprints, recorded authorized replay before new requirements, uncommitted detached-attempt refusal, verified original-sale completion and revoked access.
- [ ] T112 [P] [US4] Create failing recovery UI tests in `src/app/c/[slug]/pos/__tests__/order-to-kitchen-recovery.test.tsx` covering paid pending-completion reload, payment disabled, original sale identity, retained attempts, confirmed completion, stale payment and no second collection.
- [ ] T113 [P] [US4] Create failing B14 browser scenarios in `e2e/tests/ui-workflows/order-to-kitchen-handover.spec.ts` for live two-device table claim, release through both writers, cancellation, final-item removal, reconnect and stale-action prevention.

#### Implementation

- [ ] T114 [US4] Preserve legacy sale request normalization and authorized replay in `src/app/api/sales/route.ts` and `src/lib/pos/checkout-intent.ts`. Recover recorded sale responses before applying new-write requirements. Refuse uncommitted incompatible attempts without silently minting another key.
- [ ] T115 [US4] Complete recovery-only presentation and checked `runPostSaleSteps` handling in `src/app/c/[slug]/pos/page.tsx`, `src/components/pos/PendingAttemptDialog.tsx` and `src/components/restaurant/OrderDetailDrawer.tsx`. Reuse the original sale and stored financial inputs, retain unresolved completion and reject repeated collection.
- [ ] T116 [US4] Synchronize claimed and released table ownership in `src/app/c/[slug]/pos/page.tsx`, `src/components/pos/TableSelector.tsx`, `src/app/c/[slug]/restaurant/floor-plan/page.tsx` and `src/app/c/[slug]/restaurant/tables/page.tsx` through authorized confirmed refreshes. Preserve directory access and apply ui-sdk conversion to touched controls.
- [ ] T117 [P] [US4] Add matching paid-recovery and table-refresh messages in `messages/ar/posCheckout.json`, `messages/en/posCheckout.json`, `messages/ar/restaurant.json` and `messages/en/restaurant.json`.

**Checkpoint**: A committed sale remains visible and recoverable. Both maps converge on the confirmed table owner without manual reload.

### Phase 11: PR 2 polish, validation and heavy review

- [ ] T118 Run `e2e/tests/ui-workflows/order-to-kitchen-handover.spec.ts` and the applicable scenarios in `e2e/tests/ui-workflows/order-to-kitchen.spec.ts` at 390, 820, 1024 and 1440 px in Arabic RTL and English LTR. Verify 44 × 44 px targets below 1024 px, the 1024 × 768 cart, no page overflow, complete internally scrolling phone tables, focus behaviour and tenant formatting.
- [ ] T119 Run `specs/002-order-to-kitchen-integrity/quickstart.md` sections 3–4, 7–10, 13–15, 17 and 22, plus B14 with an established WebSocket. Record 20 handovers, 20 interrupted or repeated sends, ten repeated settlements, 20 conflicting actions and both payment-writer race winners. Use separate connections to disposable local PostgreSQL 18 for blocking behaviour while retaining PGlite assertions.
- [ ] T120 Repeat the parity comparison in `src/app/api/__tests__/order-to-kitchen-parity.pglite.test.ts` and the focused suites from `specs/002-order-to-kitchen-integrity/quickstart.md`. Run `npx tsc --noEmit --incremental false -p .`, `npx eslint .`, `npm run validate:migrations` and `npx jest --ci` from the root containing `package.json`. Require zero lint errors and record full results and isolated reruns.
- [ ] T121 Apply `clean-code-guard` and `test-guard` against `.specify/memory/constitution.md` and `docs/pospay/PIPELINE.md`. Verify complete hydration, command recovery, payment ownership, authorization, scoped realtime delivery and unchanged financial assertions.
- [ ] T122 Complete independent Codex sol read-only review followed by M4 debate under `.specify/memory/constitution.md` and `docs/pospay/PIPELINE.md`. Resolve findings, rerun the four gates and observe the three-round local limit. The lead commits and opens the PR with parity, B4, B7, B14, recovery and responsive evidence. The PM requests GitHub Codex review and merges after findings and CI are resolved. Ops performs the prescribed read-only post-merge checks.

**Delivery checkpoint**: PR 2 restores authorized running bills across devices and preserves exactly-once settlement through interruptions, conflicts and handovers.

---

## PR 3 — B5 and B6, kitchen controls, receipts and void reports

**Gate and dependencies**: PR 1 and PR 2 merged, including accepted snapshots, audited withdrawals, transaction-bound kitchen operations, payment parity and authorized reconciliation. Rebase on their merged implementation. No additional migration is planned.

### Phase 12: US6 — Advance kitchen lines and mark a ticket ready (P1)

**Goal**: Advance kitchen work through valid confirmed transitions and report every rejected, unknown or partial outcome.

**Independent test**: Prepare pending, preparing, ready, served and cancelled allocations. Advance an individual line, execute All Ready with a recoverable failure, retry remaining work and execute Mark Served. Compare both kitchen displays with persisted statuses.

#### Tests first

- [ ] T123 [P] [US6] Reproduce B5 in `src/app/api/__tests__/order-to-kitchen-transitions.pglite.test.ts`. Assert the existing pending-to-ready rejection, legal individual progression, permitted preparation cancellation, terminal-state protection, exact prior status, remaining quantity, valid ancestry and rejection of departed or withdrawn work.
- [ ] T124 [P] [US6] Create failing bulk-command tests in `src/app/api/__tests__/order-to-kitchen-bulk.pglite.test.ts` for All Ready, checked Mark Served, mixed statuses, per-line savepoint rollback, fatal transaction failure, skipped outcomes, partial replay, new retry eligibility and one deferred update only when confirmed work changes.
- [ ] T125 [P] [US6] Create failing progress tests in `src/app/api/__tests__/order-to-kitchen-progress.pglite.test.ts` for quantity-weighted progress, partial withdrawals, cancelled work, served units, final departure, retained unpaid bills, paid bump and agreement between list and detail.
- [ ] T126 [P] [US6] Reproduce the false-success B5 UI behaviour in `src/app/c/[slug]/restaurant/kitchen/__tests__/kitchen-i18n.test.tsx`. Cover individual and bulk HTTP failures, malformed successful responses, mixed outcomes, localized failed counts, retained confirmed statuses, retry and final removal.
- [ ] T127 [P] [US6] Extend `src/lib/pos/__tests__/restaurant-command-intent.test.ts` with failing kitchen-specific cases for internally consistent partial results, conflicting outcomes, unknown responses, replayed prior commands, fresh retry keys and confirmed bump or acknowledgement identities.

#### Implementation

- [ ] T128 [US6] Extend `src/lib/validation/schemas/restaurant.ts` with `expectedStatus`, validated individual transitions and explicit `all_ready`, `mark_served` and `bump` ticket commands. Preserve separate preparation and financial operations.
- [ ] T129 [US6] Consolidate `validItemTransitions` in `src/lib/pos/restaurant-kitchen.ts` and use it in `src/app/api/kitchen-orders/[id]/items/[itemId]/route.ts`. Lock the scoped parent, ticket and allocation, validate prior status and remaining quantity, and return confirmed progress. Follow [data-model.md](data-model.md) rules for `kitchen_order_items.status`, `kitchen_orders.status` and `kitchen_orders.left_screen_at`.
- [ ] T130 [US6] Implement server-side All Ready and Mark Served in `src/app/api/kitchen-orders/[id]/route.ts` and `src/lib/pos/restaurant-kitchen.ts`. Use stable allocation locking and one savepoint per eligible line, preserve valid intermediate transitions, return complete per-line outcomes and abort the whole command on unrecoverable database failure.
- [ ] T131 [US6] Derive quantity-based progress and active work from confirmed remaining allocations in `src/app/api/kitchen-orders/route.ts` and `src/app/api/kitchen-orders/[id]/route.ts`. Exclude cancelled and withdrawn quantities, include served progress and record final departure without settling an unpaid bill.
- [ ] T132 [US6] Extend `src/lib/pos/checkout-intent.ts` to validate complete and partial kitchen command responses. Resolve confirmed partial attempts, retain unknown outcomes and allow a new intent only for remaining eligible work.
- [ ] T133 [US6] Replace unchecked loops in `handleMarkAllReady` and `handleMarkAllServed` in `src/app/c/[slug]/restaurant/kitchen/page.tsx`. Use checked individual and bulk actions, confirmed progress, visible partial failures, remaining-work retry, stable keys and ui-sdk controls.
- [ ] T134 [P] [US6] Add matching individual-action, bulk-outcome, skipped-work, progress, retry and freshness messages in `messages/ar/restaurant.json`, `messages/en/restaurant.json`, `messages/ar/common.json` and `messages/en/common.json`.

**Checkpoint**: The kitchen displays only confirmed preparation progress. A partial or failed action never reports full success.

### Phase 13: US3 — Report sent-item voids by user (P1)

**Goal**: Show exact audited withdrawal counts and values in shift close and daily summary while preserving their existing permissions and financial calculations.

**Independent test**: Record withdrawals by two users, including a correction spanning two batches, and a waiter without an opening. Compare shift detail, final close and daily summary against the audit facts. Verify Q9 day boundaries and zero monetary difference.

#### Tests first

- [ ] T135 [P] [US3] Create failing Q4 aggregation tests in `src/lib/pos/__tests__/restaurant-void-summary.pglite.test.ts`. Count one affected order line per correction, distinguish equal display names by user ID, count multi-line cancellation separately and exclude held removals, duplicate retries and acknowledgements. Verify the three-withdrawal KWD 4.250 example and modifier-inclusive pre-discount, pre-tax valuation.
- [ ] T136 [P] [US3] Create failing Q5 shift tests in `src/app/api/__tests__/order-to-kitchen-shift-voids.pglite.test.ts` for the actual voiding user's opening, two audited actors attributed to one opening, independent openings, null opening, historical closing cutoff, cancellation and reclose, empty totals, aggregate failure and unchanged expected cash.
- [ ] T137 [P] [US3] Create failing Q9 daily tests in `src/app/api/__tests__/order-to-kitchen-daily-voids.pglite.test.ts` for immediately before, exactly at and immediately after server-local `dayStart` and `dayEnd`, millisecond precision, overnight shifts, a differing tenant display zone, unassigned withdrawals, cancelled bills, repeated closings and preserved trade populations.
- [ ] T138 [P] [US3] Extend `src/app/api/__tests__/qa-shift-close-serialize.pglite.test.ts` with failing withdrawal-versus-close cases. Verify opening-first lock ordering and refusal to attach a later withdrawal to a closed opening.
- [ ] T139 [P] [US3] Create failing audience tests in `src/app/api/__tests__/order-to-kitchen-void-audience.pglite.test.ts` for direct same-branch opening detail, restricted colleague listing, owner and manager close authority, register matching, `createSales`, `manageSales`, `managePOS`, cross-branch concealment and two-tenant isolation.
- [ ] T140 [P] [US3] Extend `src/components/pos/__tests__/ShiftCloseModal.test.tsx` and create `src/app/c/[slug]/pos/daily-summary/__tests__/sent-item-voids.test.tsx` with failing tests for per-user groups, totals, zero states, unavailable aggregates, translated print output, preserved cash-count inputs and scoped realtime refresh.

#### Implementation

- [ ] T141 [US3] Create `src/lib/pos/restaurant-void-summary.ts` to query audit rows directly, qualify actor and branch scope, group by correction, original line and actor, and return `sentItemVoidsByUser`, `sentItemVoidCount` and `sentItemVoidValue`. Follow [data-model.md](data-model.md) rules for `restaurant_order_item_voids.correction_id`, `restaurant_order_item_voids.restaurant_order_item_id`, `restaurant_order_item_voids.voided_by`, `restaurant_order_item_voids.quantity`, `restaurant_order_item_voids.unit_price`, `restaurant_order_item_voids.value`, `restaurant_order_item_voids.pos_opening_entry_id` and `restaurant_order_item_voids.voided_at`.
- [ ] T142 [US3] Integrate the shift aggregate into `src/app/api/pos-opening-entries/[id]/route.ts` with the existing visibility audience and applicable active-closing cutoff. Preserve cash detail, reconciliation children and historical membership.
- [ ] T143 [US3] Calculate final void totals under the existing opening lock in `src/app/api/pos-opening-entries/[id]/close/route.ts`. Retain ownership, register, branch, permission, concurrency, accounting and reconciliation checks. Return the aggregate under `summary` without accepting client-supplied withdrawal totals.
- [ ] T144 [US3] Integrate daily aggregation into `src/app/api/pos-daily-summary/route.ts` using the same inclusive server-time `dayStart` and `dayEnd` and `resolveBranchFilter` from `src/lib/branches/report-filter.ts`. Include qualifying withdrawals without an opening and preserve existing trade and closing-time calculations.
- [ ] T145 [US3] Convert touched controls in `src/components/pos/ShiftCloseModal.tsx` and `src/app/c/[slug]/pos/daily-summary/page.tsx` to ui-sdk. Display per-user counts and exact values, total and empty states, visible aggregate failures and the daily print section. Refresh authorized changes without resetting cash-count inputs.
- [ ] T146 [P] [US3] Add paired void-report headings, actor labels, counts, values, total, unavailable and print messages in `messages/ar/posCheckout.json`, `messages/en/posCheckout.json`, `messages/ar/restaurant.json` and `messages/en/restaurant.json`.

**Checkpoint**: Shift and daily summaries reproduce their qualifying audit facts by actor with KWD 0.000 difference. Reporting creates no independent financial movements.

### Phase 14: US7 — Show preparation instructions and service details (P2)

**Goal**: Preserve accepted preparation and service details on kitchen cards, original receipts and reprints.

**Independent test**: Submit two burgers with different instructions, assign T7 and a named server, settle and print. Change the menu and service assignments, then reprint. Repeat for takeaway without optional service details.

#### Tests first

- [ ] T147 [P] [US7] Reproduce B6 in `src/app/api/__tests__/order-to-kitchen-snapshots.pglite.test.ts` for original kitchen identities, accepted service snapshots from both settlement writers, distinct same-item lines, historical sales without snapshots, menu changes, reused tables, renamed servers, foreign receipt references and immutable repeated completion.
- [ ] T148 [P] [US7] Extend `src/app/c/[slug]/restaurant/kitchen/__tests__/kitchen-i18n.test.tsx` with failing B6 presentation tests for order number, service type, batch, optional table and assigned server, accepted item name, remaining quantity, modifiers, notes, status and distinguishable same-item instructions.
- [ ] T149 [P] [US7] Extend `src/app/c/[slug]/pos/__tests__/receipt-i18n.test.tsx` with failing original and reprint cases for KWD 3.000 modifier-inclusive pricing, B3's KWD 4.500 corrected bill, escaped stored text, optional labels, accepted snapshots, tender, discount, tax, change, invoice number, 58mm, 80mm, A4 and failed sale-detail reads.

#### Implementation

- [ ] T150 [US7] Complete the limited service projection in `src/app/api/kitchen-orders/route.ts` and `src/app/api/kitchen-orders/[id]/route.ts`. Return original allocation instructions and authorized order details while excluding tender data and financial audit values.
- [ ] T151 [US7] Complete kitchen card presentation in `src/app/c/[slug]/restaurant/kitchen/page.tsx` with order number, service type, batch identity, optional table and assigned server, separate modifiers and notes, remaining quantities and confirmed statuses. Preserve distinct paid and withdrawal indicators.
- [ ] T152 [US7] Extend the authorized GET in `src/app/api/sales/[id]/route.ts` with tenant-qualified sale and child reads. Return the accepted [data-model.md](data-model.md) snapshots for `sales.restaurant_order_no`, `sales.restaurant_order_type`, `sales.restaurant_table_name`, `sales.restaurant_server_name`, `sale_items.restaurant_order_item_id`, `sale_items.restaurant_modifiers` and `sale_items.restaurant_notes`. Preserve historical financial data without reconstructing missing service details.
- [ ] T153 [US7] Update `printReceiptForSale` and inline receipt HTML in `src/app/c/[slug]/pos/page.tsx` to render escaped accepted service details, quantities, unit prices, line totals, modifiers and notes. Preserve `quickPrint`, paper mappings, existing receipt options, tender, tax, discount, total and change. Omit absent labels and refuse to print an unrelated current cart on detail failure.
- [ ] T154 [P] [US7] Add matching kitchen-card, receipt, reprint and print-error messages in `messages/ar/restaurant.json`, `messages/en/restaurant.json`, `messages/ar/pos.json`, `messages/en/pos.json`, `messages/ar/posCheckout.json`, `messages/en/posCheckout.json`, `messages/ar/sales.json` and `messages/en/sales.json`.

**Checkpoint**: Kitchen cards and original and reprinted receipts retain the accepted instructions and service details. Modifiers are charged exactly once.

### Phase 15: PR 3 polish, station acceptance and heavy review

- [ ] T155 Extend `e2e/tests/ui-workflows/order-to-kitchen.spec.ts` with failing final kitchen, receipt, reporting and responsive scenarios before remaining presentation fixes. Cover long bilingual names and notes, mixed statuses, dropped broadcasts, rapid batches, disconnected recovery, print direction and preserved semantic tables.
- [ ] T156 Resolve remaining ui-sdk, accessibility, layout and translation issues in `src/components/pos/CartPanel.tsx`, `src/components/pos/RunningBillsModal.tsx`, `src/components/restaurant/OrderDetailDrawer.tsx`, `src/app/c/[slug]/restaurant/kitchen/page.tsx`, `src/components/pos/ShiftCloseModal.tsx` and `src/app/c/[slug]/pos/daily-summary/page.tsx`. Preserve props, exports, stable keys, keyboard operation, focus restoration and directional isolation.
- [ ] T157 Run the complete responsive matrix in `specs/002-order-to-kitchen-integrity/quickstart.md` through `e2e/tests/ui-workflows/order-to-kitchen.spec.ts` and `e2e/tests/ui-workflows/order-to-kitchen-handover.spec.ts`. Check every changed screen at 390, 820, 1024 and 1440 px in Arabic RTL and English LTR, 44 × 44 px minimum targets below 1024 px, no horizontal page overflow, internally scrolling complete phone tables, Latin digits, Gregorian dates and tenant display settings.
- [ ] T158 Run `specs/002-order-to-kitchen-integrity/quickstart.md` sections 16–18 and B14 with working WebSockets and SSE fallback. Record 20 mixed All Ready actions, every induced failure, rapid and repeated identities, dropped broadcasts, 15-second reconciliation, departed-batch recovery, reconnect convergence and permission revocation.
- [ ] T159 Run `specs/002-order-to-kitchen-integrity/quickstart.md` sections 19–21 and the closure race using separate disposable PostgreSQL connections. Reconcile the two-actor shift fixture, daily-only unassigned withdrawals, multi-batch corrections, cancelled and repeated closings and Q9 boundaries to KWD 0.000.
- [ ] T160 Execute the full dinner-service acceptance record in `specs/002-order-to-kitchen-integrity/quickstart.md` with 60 orders comprising 30 dine-in, 15 takeaway and 15 delivery, at least 100 successful sends and 30 corrections. Record commit-to-display timings within 2 seconds under normal connected conditions, zero exposed unsent quantities, one observable identity per batch and zero remaining withdrawn work.
- [ ] T161 Reconcile every settled dinner bill against its final cart, restaurant order, sale and receipt in `specs/002-order-to-kitchen-integrity/quickstart.md`. Require KWD 0.000 difference, zero voided quantities, correct original and reprinted service details, and no duplicate billing or preparation effects.
- [ ] T162 Verify the remaining acceptance samples in `specs/002-order-to-kitchen-integrity/quickstart.md`: 20 completed or cancelled multi-batch orders, 20 abandoned selections, 20 handovers, 20 interrupted or repeated sends, ten repeated settlements, 20 conflicting actions and ten failed automatic submissions. Apply Q1 retention exceptions and record actual counts, timing and identities.
- [ ] T163 Run `specs/002-order-to-kitchen-integrity/quickstart.md` section 22 against all changed routes, calculations, reports, receipts, replays, WebSocket and SSE paths. Confirm zero unauthorized reads, changes, calculation inputs, submissions, acknowledgements, settlement effects or live updates across tenants and branches.
- [ ] T164 Run every focused suite listed in `specs/002-order-to-kitchen-integrity/quickstart.md` Delivery gates. Run `npx tsc --noEmit --incremental false -p .`, `npx eslint .`, `npm run validate:migrations` and `npx jest --ci` from the root containing `package.json`. Require zero lint errors, record actual counts and preserve full-suite results and any isolated rerun evidence.
- [ ] T165 Apply `clean-code-guard` and `test-guard` against `.specify/memory/constitution.md` and `docs/pospay/PIPELINE.md`. Verify all B1–B7 regressions, per-user reporting, exact money, tenant isolation, preserved financial ownership, translation parity, responsive evidence and SC-001–014 results.
- [ ] T166 Complete independent Codex sol read-only review followed by M4 debate under `.specify/memory/constitution.md` and `docs/pospay/PIPELINE.md`. Resolve findings, rerun affected suites and all four gates, and observe the three-round local limit. The lead commits and opens the PR with the complete station acceptance record. The PM requests GitHub Codex review and merges after findings and CI are resolved. Ops performs the prescribed read-only post-merge checks.

**Delivery checkpoint**: All seven stories and SC-001–014 have recorded implementation evidence. The complete restaurant pilot G3 rehearsal remains separate.

---

## Dependencies and execution order

### PR dependencies

| Delivery | Required predecessor | Completion condition |
|---|---|---|
| PR 1 | Station 1.10 and merged B9 integration base | B1–B3, applicable B4, migration, corrections, both atomic settlement paths, Q1 rollback and Q10 protection verified |
| PR 2 | Merged PR 1, B9, payments-owned drawer parity fix and passing comparison test | B4 and B7 recovery, handover, financial parity and connected reconciliation verified |
| PR 3 | Merged PR 2 | B5 and B6, reporting, receipts, full responsive matrix and SC-001–014 verified |

### Phase dependencies

| Phase | Depends on | Enables |
|---|---|---|
| 1 — Setup | Integration base | Regression capture and fixtures |
| 2 — Foundation | Phase 1 | All persisted restaurant operations |
| 3 — US1 | Phase 2 | Explicit dine-in submission |
| 4 — US2 | Phases 2–3 | All service types and safe table ownership |
| 5 — US3 | Phases 2–4 | Audited corrections and notices |
| 6 — US4 | Phases 3–5 and merged B9 | Atomic payment, cancellation and departure |
| 7 — PR 1 delivery | Phases 1–6 | Independently safe first merge |
| 8 — Parity | PR 1 merge and payments prerequisites | PR 2 integration |
| 9 — US5 | Phase 8 | All-type handover and reconciliation |
| 10 — US4 recovery | Phase 9 | Cross-device paid recovery and map convergence |
| 11 — PR 2 delivery | Phases 8–10 | Second merge |
| 12 — US6 | PR 2 merge | Confirmed kitchen actions |
| 13 — US3 reporting | PR 2 merge and Phase 5 audit records | Shift and daily void reporting |
| 14 — US7 | PR 2 merge and confirmed kitchen projections | Accepted kitchen and receipt presentation |
| 15 — PR 3 delivery | Phases 12–14 | Station acceptance and final merge |

### Within each story

1. Write the failing contract, persistence and UI tests.
2. Record the original failure before implementing the affected behaviour.
3. Implement validated models and shared operations before integrating routes.
4. Integrate routes before connecting their UI controls.
5. Run the focused suites and independent story test.
6. Resolve failures before treating the story as complete.
7. Preserve shared-file ordering across stories and PR boundaries.

### Parallel execution examples

| Story | Independent work that can run together | Integration boundary |
|---|---|---|
| US1 | T026, T027, T028 and T029 | Join at T030 before replacing creation and send behaviour |
| US2 | T039, T040 and T041 | Join at T042 before changing service-type validation |
| US3 | T047–T052 | Join at T053 before correction implementation |
| US4 | T062–T071 | Join at T072 before settlement integration |
| US5 | T092–T099 | Join at T100 after the parity gate |
| US4 recovery | T111–T113 | Join at T114 before legacy retry integration |
| US6 | T123–T127 | Join at T128 before transition implementation |
| US3 reporting | T135–T140 | Join at T141 before aggregate implementation |
| US7 | T147–T149 | Join at T150 after shared kitchen test-file work is complete |

T019–T022 can run concurrently after T018. The reporting tests in Phase 13 can run alongside Phase 12's kitchen tests. Serialize changes to shared routes, `src/lib/pos/restaurant-kitchen.ts`, `src/lib/pos/checkout-intent.ts`, POS and kitchen pages, and shared translation files.

## Implementation strategy

### MVP first

1. Complete setup and foundational tasks T001–T025.
2. Complete US1 T026–T038.
3. Demonstrate the four-unit first batch, empty-send no-op and independent second batch.
4. Continue through US2, US3 and US4 before proposing the first merge.

The US1 checkpoint is the smallest independently demonstrable increment. PR 1 is the smallest independently shippable increment because held quantities require atomic settlement protection.

### Incremental delivery

1. **PR 1** establishes authoritative restaurant bills, explicit submission, corrective withdrawals, tenant-safe persistence and atomic settlement.
2. **PR 2** adds cross-device handover, recovery and bounded reconciliation after financial parity is proven.
3. **PR 3** completes kitchen transitions, receipts, void reports and full station acceptance.

Do not introduce a separate event store, retry framework, payment writer, release flag or temporary settlement mechanism. Preserve the payments-owned financial policies and the existing company-only table directory.

### Task inventory

| Scope | Tasks | Count |
|---|---|---:|
| Setup and foundation | T001–T025 | 25 |
| US1 | T026–T038 | 13 |
| US2 | T039–T046 | 8 |
| US3 | T047–T061, T135–T146 | 27 |
| US4 | T062–T083, T111–T117 | 29 |
| US5 | T092–T110 | 19 |
| US6 | T123–T134 | 12 |
| US7 | T147–T154 | 8 |
| Parity and PR delivery phases | T084–T091, T118–T122, T155–T166 | 25 |
| **Total** | **T001–T166** | **166** |

## Coverage

| Requirement | Task IDs |
|---|---|
| FR-001–FR-002 | T026, T028–T031, T034, T036–T037, T039, T041, T056, T059 |
| FR-003–FR-006 | T039–T046, T062, T065, T075–T077 |
| FR-007–FR-009 | T026, T028–T034, T036–T037, T039, T044 |
| FR-010–FR-014 | T012, T024, T026–T028, T032–T036, T097–T099, T107–T109 |
| FR-015–FR-017 | T047, T053–T056, T059 |
| FR-018–FR-021 | T048–T051, T054–T060 |
| FR-022 | T049, T053–T056, T060, T067, T077 |
| FR-022a | T049, T055, T135–T146, T159 |
| FR-023 | T047, T052, T056–T057, T113, T116 |
| FR-024–FR-026 | T032, T054, T123–T125, T128–T131 |
| FR-027–FR-030 | T069, T079, T124–T134 |
| FR-031–FR-032 | T062–T063, T074–T076, T079, T081–T082, T162 |
| FR-033–FR-035 | T040, T043, T062, T074, T076–T077, T113–T116 |
| FR-036–FR-038 | T063, T065, T067–T068, T073–T078, T090, T111–T115 |
| FR-039–FR-041 | T092–T095, T100–T106, T119 |
| FR-041a | T066, T070, T075, T081, T092, T094, T100–T103, T114 |
| FR-042–FR-043 | T012, T024, T040, T095–T096, T103, T105–T106 |
| FR-044–FR-045 | T035, T058, T097–T099, T107–T109, T113, T116, T158 |
| FR-046–FR-047 | T147–T148, T150–T151, T154 |
| FR-048–FR-050 | T017, T075–T076, T147, T149, T152–T154, T161 |
| FR-050a | T011, T023, T048, T054, T064, T073, T075–T076, T093, T103 |
| FR-051–FR-053 | T011, T023, T031, T047–T049, T052, T055–T057, T065, T073, T149, T161 |
| FR-054–FR-055 | T065–T067, T072–T077, T089–T091, T120 |
| FR-056–FR-058 | T007–T022, T024, T049–T050, T066–T069, T092, T097–T099, T139, T147, T163 |
| FR-059 | T038, T046, T061, T083, T110, T117, T134, T146, T154 |
| FR-060–FR-062 | T004, T084, T118, T137, T144–T145, T153, T155–T157 |
| SC-001–SC-002 | T026–T027, T035, T097–T109, T158, T160 |
| SC-003 | T047–T051, T054–T060, T160 |
| SC-004 | T047, T064–T065, T149, T153, T161 |
| SC-005 | T040, T062, T074–T079, T113, T116, T162 |
| SC-006 | T123–T133, T158 |
| SC-007 | T092–T095, T100–T106, T119, T162 |
| SC-008 | T027, T063, T067, T090, T096, T105, T119, T162 |
| SC-009 | T012, T024, T095, T106, T119, T162 |
| SC-010 | T147–T154, T161 |
| SC-011 | T007–T013, T049–T050, T097–T099, T139, T147, T163 |
| SC-012 | T084, T118, T155–T157 |
| SC-013 | T135–T146, T159 |
| SC-014 | T063, T074–T076, T085, T162 |
