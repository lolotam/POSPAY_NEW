# Tasks: Order-to-kitchen integrity (station 5.0)

**Input**: Design documents from `specs/002-order-to-kitchen-integrity/`

**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md), [data-model.md](data-model.md), [contracts/](contracts/), [quickstart.md](quickstart.md), [constitution.md](../../.specify/memory/constitution.md)

**Delivery**: Three ordered heavy PRs. The PM merges each independently.

**Implementation hold**: K1, K2 and K3 were approved by the owner on 2026-12-12 and recorded in constitution 1.1.0 ([plan.md](plan.md#constitution-110-rules-used-by-this-plan)). Start PR 1 only after the G1 payments prerequisites in T001 are merged.

**Tests**: Mandatory under Constitution III. Write and run each regression before its corresponding implementation. Record original failure and subsequent passing result.

## Format and execution rules

- `[P]` identifies tasks that can run concurrently after their prerequisites are satisfied, with separate files and no unresolved dependencies.
- `[US1]` through `[US7]` identify stories in [spec.md](spec.md).
- Paths are relative to the repository root. New files are identified by creation tasks.
- Task IDs remain stable across revisions. Execute in phase order.
- T089–T091, T099, T111, T114, T123–T134 and T147 belong to PR 1.
- T019 covers migration lifecycle verification. It requires no edit to the privileged tenant-deletion operation.
- T167–T175 are inserted into their implementing phases.
- T176 captures all original regression evidence before shared production changes. T003 records observations only.
- Database behaviour tests use `*.pglite.test.ts` beginning with `/** @jest-environment node */`. Use migrated tables, `createMigratedPglite`, `pgliteAsPool`, restricted tenant roles and actual handlers.
- Under K2, real-concurrency tests alone use `*.pg.test.ts` against disposable local PostgreSQL. Follow `src/lib/pos/__tests__/shift-cash-concurrency.pg.test.ts`. Never use shared or production databases.
- Every tenant-data change requires two-tenant coverage, separate branch access, explicit tenant predicates, reference validation and concealment checks.
- Mock only authentication and external effects where necessary.
- Preserve later-slice red evidence against the unchanged baseline. Integrate the tests with their implementing PR. Never weaken or skip existing regressions.
- Under K1, use `@/lib/money`, decimal text, bigint minor units and half-up rounding per line. Store at scale 3 and respect supported currency precision.
- For frontend tasks, follow `.agents/skills/ui-sdk/SKILL.md` and `node_modules/@ui-sdk/react/docs/llms.txt`. Consult applicable component documentation, `core.md` and `rendering.md` for new compositions. Preserve existing props and exports.
- Every changed phone table retains all columns, uses smaller text and scrolls inside its own container. Never replace tables with cards.
- Follow [PIPELINE.md](../../docs/pospay/PIPELINE.md) for focused briefs, independent test authorship and implementation routing. The lead reviews the diff, runs gates and commits. Implementers never commit or push.
- Record four guard lenses and independent heavy-review evidence for every PR.
- Use disposable local fixtures only. No production writes, deployment changes, manual production migrations or historical cleanup.

---

## PR 1 — B1–B3 and B5, submission, settlement and preparation integrity

**Gate and dependencies**: G1 supersedes Q8's original sequence. Require merged B9, drawer tracked-product stock and GL parity fix (a), its passing POS-versus-drawer comparison and linked-sale tip recovery fix (b) before station integration.

The inspected cash-only implementation is not the integration base.

Obtain the PM-assigned migration number at PR time. Coordinate shared payment and cart files with their owners.

Both settlement integrations, exact restaurant money, Q1 visibility, cancellation withdrawals, paid guards, failed-send rollback, individual and bulk preparation protection, saved-bill recovery, snapshot persistence, legacy sale replay and event authorization are mandatory in PR 1.

### Phase 1: Setup

**Purpose**: Establish the authorized integration base, financial evidence, regression fixtures and original failures before shared production implementation.

- [x] T001 Confirm constitution 1.1.0 (K1–K3) is merged on the integration base. Inspect the merged B9 transaction boundaries, tender contract, opening locks, permissions, drawer stock and GL fix and linked-tip recovery in `src/app/api/sales/route.ts`, `src/app/api/restaurant-orders/[id]/route.ts` and `src/lib/pos/open-shift.ts`. Apply `specs/002-order-to-kitchen-integrity/contracts/settlement-and-reporting.md`. Hold PR 1 integration while the required payments base is unavailable.
- [x] T002 Prepare isolated two-tenant A1/A2/B fixtures from `specs/002-order-to-kitchen-integrity/quickstart.md` using `src/app/api/__tests__/restaurant-order-sale-link.pglite.test.ts` and `src/lib/db/test-support/replay-migrations.ts`. Include independent openings, an authorized actor without an opening and an actor with openings in different branches. Prepare a separate deletion company without POS shifts or profiles.
- [x] T003 [P] Record pre-change B1–B7 observations, detached Hold/Recall, menu repricing, floating discount allocation, client tax persistence, numeric tax results, mixed-line ambiguity and unchecked kitchen status propagation from `docs/pospay/RESTAURANT_PILOT_READINESS.md` and `specs/002-order-to-kitchen-integrity/quickstart.md`. This task records observations only.
- [ ] T004 [P] Create new test file `e2e/tests/ui-workflows/09-order-to-kitchen.spec.ts` using `e2e/tests/ui-workflows/ui-helpers.ts`. Prepare cashier, kitchen and unauthorized contexts, languages, widths, table font and overflow assertions, confirmation-to-display timing and a verified disposable local target. Confirm discovery with `npx playwright test --list --project=ui-workflows`.
- [x] T089 Verify the payments lead's merged fixes and passing comparison against `src/app/api/sales/route.ts`, `src/app/api/restaurant-orders/[id]/route.ts` and quickstart section 13. Require tender, tracked-product stock, recipe stock, customer balance and balanced GL parity. Require corrected linked-tip recovery under inclusive tax, mixed tax and loyalty redemption. Stop PR 1 integration if evidence is missing.
- [ ] T090 Create new test file `src/app/api/__tests__/order-to-kitchen-parity.pglite.test.ts` for equivalent restaurant fixtures. Compare normalized sales, accepted lines, discount allocation, tax, tenders, opening attribution, expected cash, product stock, recipe stock, customer balances and balanced GL effects. Verify recovered KWD 0.100 tip on the inclusive-tax example, mixed tax and loyalty combinations. Run against the payments base before integration and repeat after T075–T077.
- [ ] T176 After T002–T004 and T089, capture executable B1–B7 regressions against the unchanged integration base. Create new test file `e2e/tests/ui-workflows/11-order-to-kitchen-baseline.spec.ts` in the independent regression-authoring checkout. Exercise B1 premature preparation and toast-only send, B2 persistence, B3 KWD 4.750 versus 4.500, B4 abandonment and stale terminal work, B5 false bulk success, B6 missing card and receipt details and B7 occupied-table reopening. In that same unchanged checkout capture the additional original failures for detached checkout, repricing, money allocation, supplied taxes, numeric tax results, mixed instruction replacement, status-only actions and blind propagation using the focused cases later integrated under T048, T064–T066, T070, T123, T126, T167, T172 and T174. Verify discovery. Record revision, test path and failing assertion for every case. Retain equivalent assertions in T026, T028, T039–T041, T047, T062, T092, T094 and T147–T149. Keep independent red evidence outside intermediate production PRs. Complete before any shared production edit, including T014–T024.
  - **Amended (PM 2026-12-14, owner-delegated):** T176 is satisfied by the focused jest/pglite red evidence recorded on unchanged production code at revision bd7c9774 (no production edits before this commit), with revision, test paths and each failing assertion in `implementation-evidence.md`. The Playwright baseline `11-order-to-kitchen-baseline.spec.ts` is deferred to a QA run; QA's walk on main a963af9c reproduced the B-class failures. The evidence commit precedes any production edit (T014+).

**Checkpoint**: The owner decisions and financial prerequisites are recorded. All seven original defects and additional shared-path failures have executable revision-specific evidence.

### Phase 2: Foundational — persistence, isolation and shared operations

**Purpose**: Establish database integrity, tenant boundaries, exact calculation and transaction infrastructure.

#### Tests first

- [x] T005 Create new test file `src/lib/db/__tests__/order-to-kitchen-replay.pglite.test.ts` with failing predecessor cutoff, transactional pending replay, injected statement failure and unchanged default replay tests.
- [x] T006 Extend `src/lib/db/test-support/replay-migrations.ts` with a test-only journal cutoff and transactional pending replay. Preserve the full-replay interface. Verify T005.
- [x] T007 [P] Create new test file `src/lib/db/__tests__/order-to-kitchen-migration.pglite.test.ts` covering two tenants, edited legacy allocations, duplicate legacy allocations for one line that migrate without failure and produce one per-tenant duplicate-count notice with tenant id and count only, nullable historical quantities and batch numbers, empty headers, unassigned empty orders, table linkage, ownership cascades, pointer nulling, deferred financial references, repeat safety, constraints, RLS and full replay. Separately verify deleting an eligible opening clears only the withdrawal's opening reference and preserves daily audit facts.
- [x] T008 [P] Create new test file `src/lib/db/__tests__/order-to-kitchen-migration-rollback.pglite.test.ts` for ambiguous ownership, unsafe assigned empty orders, mismatched ancestry, contradictory sale links and late migration failure. Assert complete rollback of schema and both tenants' business data.
- [x] T009 [P] Create new test file `src/lib/billing/__tests__/delete-tenant-restaurant.pglite.test.ts` exercising unchanged `cascadeDeleteTenant` with a company containing no POS openings or profiles. Include an occupied table, separate historical linked completed sale without an opening, sale items, performers, price activity, submitted work and withdrawals with null opening references. Check both acknowledgement states, the second tenant and billing safeguards. Assert standalone order removal cannot commit with surviving financial references.
- [x] T010 [P] Create new test file `src/app/api/__tests__/order-to-kitchen-isolation.pglite.test.ts` for foreign item, tax template, component, account, modifier group, association, customer, staff, opening, register, warehouse, balance, sale and reconciliation references.
- [x] T011 [P] Create new test file `src/lib/pos/__tests__/restaurant-bill.pglite.test.ts` for GCC precision, half-up rounding, inclusive, exclusive and exempt taxes, discounts, tips, overrides, modifier-inclusive pricing, performer shares and inconsistent submitted amounts.
- [x] T012 [P] Create new test file `src/app/api/__tests__/order-to-kitchen-commands.pglite.test.ts` for authenticated reservations, resource and request hashes, revoked membership, branch-aware replay, strict timestamp equality, future versions, monotonic millisecond versions, rollback and deferred effects.
- [ ] T013 [P] Extend `src/__tests__/branch-scope-ratchet.test.ts` and `src/app/api/__tests__/branch-scope-child-writes.pglite.test.ts` with failing coverage for the withdrawal table, new handlers, mismatched child references and concealed resources. Update the exact writer manifest in `src/__tests__/branch-writers-ratchet.test.ts` for every kitchen write that moves into `src/lib/pos/restaurant-kitchen.ts` or is removed from the creation and item routes, with a branch-scope assertion for each moved writer. Never lower a count without the matching moved or removed writer.
- [x] T171 [P] Create new test file `src/lib/money/__tests__/allocate-discount.test.ts`. Import `allocateDiscount` from `@/lib/money`. Write and run failing tests for remainder distribution, deterministic ties, zero discount, full discount, zero-valued lines, all-zero lines, excessive discounts, KWD at three decimals and AED at two decimals. Verify exact sums and output order before T168.
- [ ] T172 [P] Create new test files `src/lib/utils/__tests__/tax-exact.test.ts` and `src/lib/utils/__tests__/tax-exact.pglite.test.ts`. Retain T176's numeric-result evidence. Establish failing exact-text result tests for `src/lib/utils/tax-template.ts` and `src/lib/utils/tax-recalculate.ts`. Cover line bases, component amounts, aggregation, exclusive tax, document totals, mixed inclusion, exemption, zero inputs, half-up boundaries, qualified templates and existing numeric caller compatibility.
- [ ] T167 [P] Create new test file `src/app/api/__tests__/order-to-kitchen-exact-money.pglite.test.ts`. Preserve T176's original money failures. Cover one-fils discrepancies, largest remainders, reordered input, excessive discounts, mixed tax, exemption, manipulated client amounts and equal-grand-total substitutions. Verify full POS comparison and refusal of unsupported drawer overrides or a stale reviewed version.

#### Implementation

- [ ] T014 Define order, table and billable-line constraints in `src/lib/db/schema.ts` following [data-model.md — Restaurant order](data-model.md#restaurant-order), [Restaurant table](data-model.md#restaurant-table) and [Restaurant order line](data-model.md#restaurant-order-line). Cover `restaurant_orders.discount_type`, `restaurant_orders.discount_value`, `restaurant_orders.discount_amount`, `restaurant_orders.discount_reason`, `restaurant_orders.tenant_id`, `restaurant_orders.branch_id`, `restaurant_orders.table_id`, `restaurant_orders.customer_id`, `restaurant_orders.status`, `restaurant_orders.sale_id`, `restaurant_orders.updated_at`, `restaurant_tables.current_order_id`, `restaurant_tables.occupied_at`, `restaurant_order_items.id`, `restaurant_order_items.tenant_id`, `restaurant_order_items.order_id`, `restaurant_order_items.quantity`, `restaurant_order_items.unit_price`, `restaurant_order_items.modifiers`, `restaurant_order_items.notes`, `restaurant_order_items.status` and `restaurant_order_items.performers`. Include partial running-table uniqueness.
- [ ] T015 Extend `src/lib/db/schema.ts` with plural `restaurantOrdersRelations.kitchenOrders`, tenant-qualified relationships and indexes following [data-model.md — Kitchen batch](data-model.md#kitchen-batch) and [Kitchen line](data-model.md#kitchen-line). Cover `kitchen_orders.id`, `kitchen_orders.tenant_id`, `kitchen_orders.restaurant_order_id`, `kitchen_orders.batch_no`, `kitchen_orders.status`, `kitchen_orders.left_screen_at`, `kitchen_orders.created_at`, `kitchen_orders.updated_at`, `kitchen_order_items.id`, `kitchen_order_items.tenant_id`, `kitchen_order_items.kitchen_order_id`, `kitchen_order_items.restaurant_order_item_id`, `kitchen_order_items.submitted_quantity`, `kitchen_order_items.legacy_baseline_quantity` and `kitchen_order_items.status`. Add the reconciliation index.
- [ ] T016 Define `restaurant_order_item_voids` in `src/lib/db/schema.ts` using [data-model.md — Sent-item retraction](data-model.md#sent-item-retraction). Cover `restaurant_order_item_voids.id`, `restaurant_order_item_voids.tenant_id`, `restaurant_order_item_voids.branch_id`, `restaurant_order_item_voids.correction_id`, `restaurant_order_item_voids.restaurant_order_id`, `restaurant_order_item_voids.restaurant_order_item_id`, `restaurant_order_item_voids.kitchen_order_item_id`, `restaurant_order_item_voids.quantity`, `restaurant_order_item_voids.unit_price`, `restaurant_order_item_voids.value`, `restaurant_order_item_voids.reason`, `restaurant_order_item_voids.voided_by`, `restaurant_order_item_voids.voided_at`, `restaurant_order_item_voids.pos_opening_entry_id`, `restaurant_order_item_voids.acknowledged_by` and `restaurant_order_item_voids.acknowledged_at`. Add ownership cascades, reporting indexes and opening-reference `ON DELETE SET NULL` for the nullable column only.
- [ ] T017 Add settlement snapshots and partial uniqueness in `src/lib/db/schema.ts` according to [data-model.md — Sale association](data-model.md#sale-association) and [Service snapshots](data-model.md#service-snapshots). Enforce uniqueness on `sales.tenant_id` with `sales.restaurant_order_id` when the order reference is non-null, `sales.status <> 'void'` and `sales.is_return = false`. Cover `sales.restaurant_order_no`, `sales.restaurant_order_type`, `sales.restaurant_table_name`, `sales.restaurant_server_name`, `sale_items.restaurant_order_item_id`, `sale_items.restaurant_modifiers` and `sale_items.restaurant_notes`. Preserve financial ownership.
- [ ] T018 Create `drizzle/NNNN_restaurant_kitchen_integrity.sql` using the next free number, assigned by the PM, and a contiguous `drizzle/meta/_journal.json` entry with strictly later `when`. Implement T014–T017 and [data-model.md — Migration boundaries](data-model.md#migration-boundaries). Validate ancestry and assignments. Limit data changes to provable linkage. Count, per tenant, the duplicate legacy allocations that [data-model.md — Legacy baseline selection](data-model.md#legacy-baseline-selection) rule 4 will set to 0, and emit each non-zero count with `RAISE NOTICE` as tenant id and count only, no personal data. Preserve historical visibility and nullable legacy quantities. Refuse ambiguity. Omit embedded transaction statements.
- [ ] T019 Implement and verify [data-model.md — Foreign-key deletion actions](data-model.md#foreign-key-deletion-actions) in `drizzle/NNNN_restaurant_kitchen_integrity.sql` and `src/lib/db/schema.ts`. Use tenant-qualified ownership cascades. Replace `restaurant_tables.current_order_id` with pointer-only `ON DELETE SET NULL`. Apply opening-only `ON DELETE SET NULL` to `restaurant_order_item_voids.pos_opening_entry_id`. Defer reverse financial checks. Verify T007–T009, rollback and unchanged `cascadeDeleteTenant` with no shifts or profiles. Do not edit `src/lib/billing/delete-tenant.ts`.
- [ ] T020 [P] Qualify tax and modifier reads in `src/lib/utils/tax-template-resolver.ts`, `src/lib/utils/tax-recalculate.ts` and `src/lib/pos/profile-rules.ts`. Pass tenant identity through both existing restaurant callers in `src/app/api/restaurant-orders/[id]/items/route.ts` and `src/app/api/restaurant-orders/[id]/items/[itemId]/route.ts`, and both `src/app/api/work-orders/[id]/parts/route.ts` and `src/app/api/work-orders/[id]/services/route.ts`. Update affected recalculation callers together. Verify all resolver references and T010 before T173 or T023. Full TypeScript compilation is not a checkpoint here: T015 removes the singular kitchen relationship that existing consumers use until T034, and T171 imports `allocateDiscount` before T168 adds it. Run `npx tsc --noEmit --incremental false -p .` after T034 and T168.
- [ ] T021 [P] Qualify opening headers and nested tenant-owned reads in `src/app/api/pos-opening-entries/[id]/route.ts`. Preserve `visibleRow` and the existing detail audience. Verify T010.
- [ ] T022 [P] Register the withdrawal table and new handlers in `src/lib/branches/scope-coverage.ts`. Reuse `src/lib/db/tenant-context.ts`, `src/lib/db/with-auth-tenant.ts` and `src/lib/branches/scope.ts`. Preserve company-only table discovery.
- [ ] T168 After T171 fails, implement `allocateDiscount(lineTotals, discount, currency)` in `src/lib/money/money.ts`. Export it through `src/lib/money/index.ts`. Build it on `allocate(discount, lineTotals, currency)`. Return exact shares in input order. Validate bounds and handle zero and full discounts. Keep tax and restaurant policy outside the helper. Verify T171 before T023.
- [ ] T173 After T172 and T020, extend `src/lib/utils/tax-template.ts` and `src/lib/utils/tax-recalculate.ts` with the exact-text result path defined in [data-model.md — Tax and payable amount](data-model.md#tax-and-payable-amount). Preserve exact operands, line amounts, components, exclusive totals, aggregated breakdowns and document totals. Preserve numeric caller behaviour. Verify T172 before T023.
- [ ] T023 After T168 and T173 pass, create `src/lib/pos/restaurant-bill.ts`. Apply [data-model.md — Restaurant order line](data-model.md#restaurant-order-line), [Restaurant order](data-model.md#restaurant-order) and [Exact restaurant financial projection](data-model.md#exact-restaurant-financial-projection) to `restaurant_order_items.item_id`, `restaurant_order_items.item_name`, `restaurant_order_items.unit_price`, `restaurant_order_items.modifiers`, `restaurant_order_items.performers`, `restaurant_orders.customer_id`, `restaurant_orders.subtotal`, `restaurant_orders.discount_amount`, `restaurant_orders.tax_amount`, `restaurant_orders.tax_breakdown`, `restaurant_orders.tip_amount`, `restaurant_orders.delivery_fee` and `restaurant_orders.total`. Validate customer-dependent exemption. Sort eligible lines by stable identity, call `allocateDiscount`, subtract shares and call the exact-text tax path. Preserve Q6 and current adjustment policy.
- [ ] T024 Establish scoped order locking, exact version comparison, monotonic advancement and transaction-bound command handling in `src/lib/pos/restaurant-bill.ts`. Reuse `src/lib/idempotency/server.ts`, `src/lib/branches/operations.ts` and `src/lib/effects/scope.ts`. Resolve authorized replay before stale checks. Preserve opening-first lock ordering.
- [ ] T025 Update affected fixtures in `src/app/api/__tests__/restaurant-order-sale-link.pglite.test.ts`, `src/app/api/__tests__/qa-shift-restaurant-order.pglite.test.ts`, `src/app/api/__tests__/money-jsonb.pglite.test.ts`, `src/app/api/__tests__/branch-round1-fixes.pglite.test.ts`, `src/app/api/__tests__/branch-scope-stock-oracle.pglite.test.ts`, `src/app/api/__tests__/branch-scope-strict-404.pglite.test.ts` and `src/app/api/__tests__/branch-scope-round2-regressions.pglite.test.ts` for first-line creation, versions and plural batches. Preserve original money, authorization, stock and replay invariants.

**Checkpoint**: Migration replay, rollback, supported tenant deletion, opening reference behaviour, shared allocation, exact tax, isolated pricing and the restaurant bill caller are verified. Complete the settlement cases from T167 in Phase 6.

### Phase 3: US1 — Send a dine-in order in batches (P1)

**Goal**: Persist a bill without starting preparation. Submit all outstanding quantities exactly once per accepted batch.

**Independent test**: Verify first-line persistence, full submission, empty-send handling and a second batch using an authorized assigned-order fixture. Complete the interactive demonstration after Phase 4 supplies first-item claim.

#### Tests first

- [ ] T026 [P] [US1] Create new test file `src/app/api/__tests__/order-to-kitchen-submission.pglite.test.ts`. Preserve T176's B1 failure. Assert zero work during creation and addition, one numbered batch per non-empty send, immutable allocations, readable submitted details, empty-send semantics and preserved earlier preparation.
- [ ] T027 [P] [US1] Create new test file `src/app/api/__tests__/order-to-kitchen-submission-retry.pglite.test.ts` for double taps, competing keys, replay, response loss, stale versions, partial insertion failure and deferred publication. Assert exactly one recorded batch and at most one creation notification carrying the batch and order IDs. Require one ordinary publication. Simulate interruption after commit before publication. Verify zero publications and no extra broadcast on replay. Capture the server commit boundary for lost-response timing.
- [ ] T028 [P] [US1] Create new test file `src/app/c/[slug]/pos/__tests__/order-to-kitchen-send.test.tsx` for T176's toast-only Send regression, actual requests, initial save failure, rapid additions, pending protection, confirmed quantities, empty sends and malformed or rejected responses.
- [ ] T029 [P] [US1] Extend `src/components/pos/__tests__/CartPanel.test.tsx` and `src/components/restaurant/__tests__/restaurant-i18n.test.tsx` with failing assertions for quantities, stable identities, pending state, visible errors, translated controls and keyboard operation.
- [ ] T099 [P] [US1] Extend `src/app/api/__tests__/ws-scope.pglite.test.ts`, `src/lib/websocket/__tests__/branch-delivery.test.ts` and `src/lib/websocket/__tests__/company-only-delivery.test.ts` with authorization tests for restaurant, kitchen and table events. Cover tenant, branch, permission, revoked membership, permission loss and branch loss on WebSocket and SSE. Require zero unauthorized identities or detail delivery. Assert the exact key set a branch-scoped connection receives for kitchen events (the B19 keys the source event carries, with `userId` present only when the source has it, plus `restaurantOrderId`, nothing else; cover events with and without `userId`) on WebSocket and SSE, that a company connection keeps today's payload, and that a scoped connection never receives an event for an order outside its branches (PM A2).

#### Implementation

- [ ] T030 [US1] Extend `src/lib/validation/schemas/restaurant.ts` and use `src/lib/validation/helpers.ts` for non-empty creation, stable references, positive initial quantities, exact prices, performer assignments, `expectedUpdatedAt` and a send request without client-selected allocations.
- [ ] T031 [US1] Update `src/app/api/restaurant-orders/route.ts` and `src/app/api/restaurant-orders/[id]/items/route.ts` to save the bill and initial lines atomically without kitchen writes. Retain existing opening lookup and `resolveBranch` route logic. Check branch access and pass the resolved branch to `restaurantOrderInsert`. Apply [data-model.md — Restaurant order](data-model.md#restaurant-order) to `restaurant_orders.customer_id`. Validate references and use the shared calculation.
- [ ] T032 [US1] Create `src/lib/pos/restaurant-kitchen.ts` for transaction-bound allocations, legacy baselines per [data-model.md — Legacy baseline selection](data-model.md#legacy-baseline-selection), outstanding quantities and numbered batches. Test every row of its worked-examples table (no allocation, one pending, one cancelled, edited line, duplicates with earlier header, duplicates with equal header time, duplicates in the same header) in `src/lib/pos/__tests__/restaurant-kitchen.pglite.test.ts`, including a reduction after freezing and freeze-once behaviour. Apply [data-model.md — Kitchen batch](data-model.md#kitchen-batch) and [Kitchen line](data-model.md#kitchen-line) to `restaurant_order_items.id`, `restaurant_order_items.quantity`, `kitchen_orders.batch_no`, `kitchen_orders.updated_at`, `kitchen_order_items.id`, `kitchen_order_items.submitted_quantity`, `kitchen_order_items.legacy_baseline_quantity` and `kitchen_order_items.status`. Start new allocations pending.
- [ ] T033 [US1] Create `src/app/api/restaurant-orders/[id]/send/route.ts` with `manageRestaurantOrders`, station 1.10 reservation, locked version, full outstanding submission and confirmed `{ order, batch, sentQuantity }` response. Return a successful null batch for zero outstanding work.
- [ ] T034 [US1] Update `src/app/api/restaurant-orders/route.ts`, `src/app/api/restaurant-orders/[id]/route.ts` and `src/app/api/restaurant-orders/[id]/items/route.ts` to return authorized plural batches, positive billable lines, stable `restaurant_order_items.id`, accepted prices, sent, held and voided quantities, totals and version. Run `npx tsc --noEmit --incremental false -p .` once T034 and T168 are both complete.
- [ ] T035 [US1] Implement current membership, tenant, branch and action authorization in `src/lib/websocket/events.ts`, `src/lib/websocket/server.ts` and `server.ts`. Publish through `src/lib/websocket/broadcast.ts` and `src/lib/effects/scope.ts`. Verify T099 before exposing payloads. Schedule at most one branch-scoped creation identifying the order and batch. In `eventForClient` in `src/lib/websocket/server.ts`, add only `restaurantOrderId` to the scoped identity-only envelope for kitchen events (PM A2). Publish none for saves, empty sends, failures or replays. Verify T027's interrupted-publication case. Keep submitted details in scoped persisted reads.
- [ ] T036 [US1] Replace toast-only `handleSendToKitchen` and unchecked additions in `src/app/c/[slug]/pos/page.tsx`. Persist first addition, serialize subsequent additions, retain confirmed state on failure and use `restaurantOrderItemId` separately from `cartLineId` in `src/components/pos/types.ts`.
- [ ] T037 [US1] Convert touched controls in `src/components/pos/CartPanel.tsx` and `src/components/restaurant/OrderDetailDrawer.tsx` to ui-sdk. Show confirmed quantities, pending changes, empty-send feedback and visible errors. Preserve smaller-font phone tables with all columns and internal scrolling.
- [ ] T038 [P] [US1] Add matching submission, quantity and save-state messages in `messages/ar/restaurant.json`, `messages/en/restaurant.json`, `messages/ar/pos.json` and `messages/en/pos.json`.

**Checkpoint**: Explicit submission, publication limits and authorized delivery work against assigned-order fixtures.

### Phase 4: US2 — Send takeaway, delivery and pre-table orders (P1)

**Goal**: Persist every service type from first accepted addition.

**Independent test**: Create takeaway at KWD 3.500, delivery without optional details and pre-table dine-in at KWD 2.250. Assign T1 to the existing order and verify unchanged identities.

#### Tests first

- [ ] T039 [P] [US2] Create new test file `src/app/api/__tests__/order-to-kitchen-service-types.pglite.test.ts`. Preserve T176's B2 failure. Cover every service type, optional delivery details, pre-table persistence, assignment, pre-send type changes, missing-table refusal on send, close and payment, and immutable type and table after first send.
- [ ] T040 [P] [US2] Create new test file `src/app/api/__tests__/order-to-kitchen-table-claim.pglite.test.ts`. Preserve the abandoned-selection B4 failure. Cover available and reserved first-item claims, unavailable and inactive tables, competing ownership, counter rollback, server inheritance, matching-pointer release and company-only assignment. Test `reserved` with current pending or confirmed reservations and `available` otherwise. Include foreign, inactive and other-date reservations. Test administrative status protection, deactivation refusal and valid layout edits.
- [ ] T041 [P] [US2] Create new test files `src/app/c/[slug]/pos/__tests__/order-to-kitchen-service-types.test.tsx` and `src/components/restaurant/__tests__/order-creation.test.tsx` for pre-table entry, type switching, reserved selection, failed assignment, preserved input and first-item collection in Orders and waitstaff.
- [ ] T169 [P] [US2] Create new test files `src/app/api/__tests__/order-to-kitchen-header-edits.pglite.test.ts` and `src/app/c/[slug]/pos/__tests__/order-to-kitchen-header-edits.test.tsx`. Cover customer assignment and clearing, exemption changes, tips, discounts, reasons, delivery address, phone, notes and fee. Check recalculation, scope, stale rejection, replay and UI rollback.

#### Implementation

- [ ] T042 [US2] Update creation and header-edit schemas in `src/lib/validation/schemas/restaurant.ts`. Permit unassigned dine-in and optional delivery details. Reject inapplicable tables. Support explicit permitted clearing and action-specific table requirements.
- [ ] T043 [US2] Implement transactional claim and conditional release in `src/lib/pos/restaurant-bill.ts`, `src/app/api/restaurant-orders/route.ts` and `src/app/api/restaurant-orders/[id]/route.ts`. Apply [data-model.md — Restaurant table](data-model.md#restaurant-table) and [Restaurant order](data-model.md#restaurant-order) to `restaurant_tables.tenant_id`, `restaurant_tables.id`, `restaurant_tables.status`, `restaurant_tables.is_active`, `restaurant_tables.current_order_id`, `restaurant_tables.occupied_at`, `restaurant_tables.server_id`, `restaurant_orders.order_type`, `restaurant_orders.table_id`, `restaurant_orders.server_id`, `reservations.tenant_id`, `reservations.table_id`, `reservations.reservation_date` and `reservations.status`. Lock tables in stable order. Claim available and reserved tables on first saved work. Apply FR-035a at every release. Protect occupied tables in `src/app/api/restaurant-tables/[id]/route.ts`.
- [ ] T044 [US2] Replace selection-time creation in `handleTableSelect` and `ensureRestaurantOrder` in `src/app/c/[slug]/pos/page.tsx`. Preserve pre-table identities, handle disputed ownership without losing input and prevent type changes after submission.
- [ ] T045 [US2] Convert touched controls in `src/components/pos/TableSelector.tsx`, `src/components/pos/OrderTypeSelector.tsx`, `src/app/c/[slug]/restaurant/orders/page.tsx` and `src/app/c/[slug]/restaurant/waitstaff/page.tsx` to ui-sdk. Obtain the initial item before creation. Use confirmed versions. Preserve complete smaller-font phone tables with internal scrolling.
- [ ] T170 [US2] Implement customer, tip, discount and delivery-detail PUT in `src/app/api/restaurant-orders/[id]/route.ts` using `src/lib/pos/restaurant-bill.ts`. Apply [data-model.md — Restaurant order](data-model.md#restaurant-order) and [Tax and payable amount](data-model.md#tax-and-payable-amount) to `restaurant_orders.customer_id`, including clearing and exemption recalculation. Synchronize confirmed values, totals and versions in `src/app/c/[slug]/pos/page.tsx`, `src/components/pos/CartPanel.tsx`, `src/components/pos/POSPaymentModal.tsx` and `src/components/restaurant/OrderDetailDrawer.tsx`. Preserve Q6. Verify T169.
- [ ] T046 [P] [US2] Add paired service-type, header-edit, assignment, discount, conflict and missing-table messages in `messages/{ar,en}/{restaurant,pos}.json`.

**Checkpoint**: Every service type and supported header change persists. Selection alone creates no occupancy. Release respects current reservations.

**Interactive MVP checkpoint**: Demonstrate US1 and US2 together. Select T7, save four held units, send all four, perform an empty send, add two more units and send the second batch.

### Phase 5: US3 — Correct quantities and retract sent items (P1)

**Goal**: Keep cart, confirmed bill and kitchen allocations consistent through corrections.

**Independent test**: Send the KWD 4.750 dinner bill. Remove one tea. Verify KWD 4.500, one KWD 0.250 withdrawal and one remaining tea.

#### Tests first

- [ ] T047 [P] [US3] Create new test file `src/app/api/__tests__/order-to-kitchen-corrections.pglite.test.ts`. Preserve B3's incorrect KWD 4.750 result. Assert KWD 4.500 after correction, held-only removal, increases, held-first reductions, newest-first allocation, submitted removal and final-item termination. Compare DELETE and PUT quantity zero for held, submitted and mixed bills.
- [ ] T048 [P] [US3] Create new test file `src/app/api/__tests__/order-to-kitchen-replacements.pglite.test.ts`. Preserve T176's mixed-line failure. Add two burgers, send both and add three. Replace one submitted portion using both affected quantities. Verify KWD 14.750, KWD 3.000 withdrawal, stable identities, held splits, note-only pricing, performers, invalid selection, rollback and replay. Test mandatory newest-first selection with newer served and older preparing allocations and the reverse.
- [ ] T049 [P] [US3] Create new test file `src/app/api/__tests__/order-to-kitchen-void-audit.pglite.test.ts` for permissions, listed reasons, fallback, free-text rejection, actor, branch opening choice, multiple openings, absent openings, served history and paid refusal. Write and run a failing submitted price change from KWD 3.000 to KWD 3.250. Require actor, exact prices and post-lock confirmation time in `activity_logs`. Verify delayed transactions, no withdrawal for price-only change, subsequent KWD 3.250 withdrawal, rollback and replay.
- [ ] T050 [P] [US3] Create new test file `src/app/api/__tests__/order-to-kitchen-retractions.pglite.test.ts` for independent notices, original instructions, partial and full withdrawals, cancellation survival, departure survival, acknowledgement, actor preservation, replay and unauthorized access.
- [ ] T051 [P] [US3] Create new test files `src/components/restaurant/__tests__/order-corrections.test.tsx` and `src/app/c/[slug]/restaurant/kitchen/__tests__/retractions.test.tsx` for targeted quantities, listed reasons, confirmed totals, failures, distinct notices, acknowledgement and reload.
- [ ] T052 [P] [US3] Create new test file `src/app/api/__tests__/order-to-kitchen-zero-lines.pglite.test.ts` for zero-quantity history, billable projections, recipe consumption, sale contents and `getMenuPerformance` distinct order counts. Verify equivalent removal, replay and permission refusal.
- [ ] T174 [P] [US6] Create new test file `src/app/api/__tests__/order-to-kitchen-individual.pglite.test.ts` and extend `src/app/c/[slug]/restaurant/kitchen/__tests__/kitchen-i18n.test.tsx`. Retain T176's stale-action and propagation failures. Require `expectedStatus` and `expectedRemainingQuantity`. Reject status-only, exhausted and departed updates. Withdraw one of two displayed portions and require 409 with fresh state. Verify no propagation to the restaurant line or sibling allocations. Record failures before T175.

#### Implementation

- [ ] T053 [US3] Extend `src/lib/validation/schemas/restaurant.ts` and use `src/lib/validation/helpers.ts` for item PUT and DELETE, explicit clearing, affected quantities, notes, modifiers, prices, performers and reasons. Normalize quantity zero to removal. Reject negative quantities, ambiguous replacements, client-selected batch overrides and financial-route preparation status changes.
- [ ] T054 [US3] Implement deterministic withdrawal and targeted replacement in `src/lib/pos/restaurant-kitchen.ts`. Apply [data-model.md — Quantity equations](data-model.md#quantity-equations) and [Instruction replacement](data-model.md#instruction-replacement). Freeze applicable legacy baselines. Preserve submitted instructions, `restaurant_order_items.id` and served history. Restrict `restaurant_order_items.status` to legacy presentation. Always withdraw submitted portions newest-first regardless of status. Preserve surviving status and cancel fully withdrawn nonterminal work.
- [ ] T055 [US3] Enforce `manageRestaurantOrders` and active tenant-specific `sales_order` reasons in `src/lib/pos/restaurant-kitchen.ts` and `src/app/api/cancellation-reasons/route.ts`. Reuse the fallback. Apply [data-model.md — Shift and daily membership](data-model.md#shift-and-daily-membership). Call `findOpenShiftOfCashier(tx, tenantId, actorUserId, billBranchId)` before locking the order and recheck its branch. Stamp the matching opening or null. Snapshot the accepted `restaurant_order_items.unit_price` in force at withdrawal. Calculate values using `mulMoney`.
- [ ] T056 [US3] Replace duplicated recalculation, status propagation and destructive deletion in `src/app/api/restaurant-orders/[id]/items/[itemId]/route.ts`. Use one removal operation for DELETE and quantity-zero PUT. Apply [data-model.md — Submitted-line price audit](data-model.md#submitted-line-price-audit) to `activity_logs.tenant_id`, `activity_logs.user_id`, `activity_logs.action`, `activity_logs.entity_type`, `activity_logs.entity_id`, `activity_logs.metadata` and `activity_logs.created_at`. Use `logActivityTx` in `src/lib/utils/activity-log.ts` with explicit post-lock confirmation time. Record `update`, `restaurant_order_item`, line UUID, order ID and exact old and new prices. Preserve existing callers. Roll back on audit failure. Terminate empty bills without payment and apply T043 release.
- [ ] T175 [US6] After T174, protect `src/app/api/kitchen-orders/[id]/items/[itemId]/route.ts`, `src/lib/validation/schemas/restaurant.ts`, `src/lib/pos/restaurant-kitchen.ts` and `src/app/c/[slug]/restaurant/kitchen/page.tsx`. Apply [data-model.md — Preparation transitions and visibility](data-model.md#preparation-transitions-and-visibility) and [Aggregate status](data-model.md#aggregate-status). Require both expectations. Lock parent, ticket and allocation. Refuse stale, withdrawn and departed work. Return fresh authorized state on 409. Update `kitchen_order_items.status`, confirmed `kitchen_orders.status`, `kitchen_orders.updated_at` and applicable `kitchen_orders.left_screen_at`. Never propagate to `restaurant_order_items.status`. Send both expectations from the UI. Complete T123–T134 before PR 1 can ship.
- [ ] T057 [US3] Restrict header deletion in `src/app/api/restaurant-orders/[id]/route.ts` to eligible empty open records without retained history or financial links. Exclude zero-quantity history from `getMenuPerformance` in `src/lib/reports/business-specific.ts` and billable and ingredient projections.
- [ ] T058 [US3] Create `src/app/api/kitchen-orders/retractions/route.ts` and `src/app/api/kitchen-orders/retractions/[id]/acknowledge/route.ts` with tenant-qualified ancestry, branch authorization, confirmation-time ordering, independent notice visibility and one-time acknowledgement.
- [ ] T059 [US3] Connect confirmed corrections in `src/app/c/[slug]/pos/page.tsx`, `src/components/pos/CartPanel.tsx`, `src/components/pos/ModifierPickerModal.tsx`, `src/components/pos/PerformerPicker.tsx`, `src/components/restaurant/OrderDetailDrawer.tsx` and `src/app/c/[slug]/restaurant/waitstaff/page.tsx`. Convert touched controls to ui-sdk. Preserve original and replacement identities.
- [ ] T060 [US3] Add a listed-reason-only withdrawal mode to `src/components/modals/CancellationReasonModal.tsx`. Preserve existing callers. Display independent persistent notices and checked acknowledgement actions in `src/app/c/[slug]/restaurant/kitchen/page.tsx`.
- [ ] T061 [P] [US3] Add matching correction, price-change, reason, quantity, preparation conflict, acknowledgement and failure messages in `messages/{ar,en}/{restaurant,pos,sales}.json`.

**Checkpoint**: Corrected bills and allocations agree. Price changes and withdrawals retain separate evidence. Individual actions cannot advance withdrawn or departed work. Bulk compatibility remains mandatory before the first merge.

### Phase 6: US4 — Clear kitchen work when a bill ends (P1)

**Goal**: Ensure both financial writers submit held work atomically and preserve the correct preparation and ownership state.

**Independent test**: Settle previously sent and held quantities through both writers. Fail automatic submission and verify complete rollback. Recover an interrupted POS completion against its original sale.

#### Tests first

- [ ] T062 [P] [US4] Create new test file `src/app/api/__tests__/order-to-kitchen-settlement.pglite.test.ts`. Preserve T176's B4 failure. Cover unpaid close, cancellation after earlier withdrawals, both writers, every Q1 service and batch combination, missing table refusal, paid guards and reservation-aware release.
- [ ] T063 [P] [US4] Create new test file `src/app/api/__tests__/order-to-kitchen-settlement-rollback.pglite.test.ts`. Inject failures after batch header, allocation and later financial insertion. Run ten failed automatic sends. Require zero new batches, sales, payments, cash movements, financial effects, publications and successful reservations.
- [ ] T064 [P] [US4] Create new test file `src/app/api/__tests__/order-to-kitchen-ring-prices.pglite.test.ts`. Retain T176's catalogue failure. Ring a KWD 2.750 burger with KWD 0.250 cheese, change both prices, disable the modifier and settle through each writer. Require KWD 3.000.
- [ ] T065 [P] [US4] Create new test file `src/app/api/__tests__/order-to-kitchen-settlement-validation.pglite.test.ts` for duplicate, missing and substituted lines, swapped instructions, changed performers, matching totals with different contents, customer mismatch, stale versions, unauthorized prices, tender authority and missing openings. Cover drawer reconstruction, unexpected overrides and a changed reviewed version with the same total.
- [ ] T066 [P] [US4] Create new test file `src/app/api/__tests__/order-to-kitchen-detached-sale.pglite.test.ts` for missing `restaurantOrderId`, omitted or mismatched `orderType`, held-sale substitution and failed first saves. Preserve supported unrelated sales and returns.
- [ ] T067 [P] [US4] Extend `src/app/api/__tests__/restaurant-order-sale-link.pglite.test.ts` for competing keys, interrupted completion, retained ownership, original-sale recovery from open and closed orders, contradictory associations, revoked access, repeated completion, snapshots, corrected tip and table reuse. Cover the legacy linked-only request shape in [contracts/settlement-and-reporting.md](contracts/settlement-and-reporting.md): equal `tipAmount` accepted, different `tipAmount` refused with no change, extra fields refused, and version-without-key or key-without-version refused as malformed. Create new test file `src/lib/pos/__tests__/order-to-kitchen-concurrency.pg.test.ts` under K2 for independent settlement winners, table claims, send races, payment versus correction, table reuse, preparation versus withdrawal, final service versus bump and delivery progression versus linked completion.
- [ ] T068 [P] [US4] Create new test file `src/app/api/__tests__/order-to-kitchen-delivery.pglite.test.ts` for authorized post-payment dispatch, operational fields, delivered timestamps, terminal failure, rejected progression after `failed`, monotonic version advancement, conflicting linked completion, replay and refusal of financial or table edits.
- [ ] T069 [P] [US4] Create new test file `src/app/api/__tests__/order-to-kitchen-visibility.pglite.test.ts` for empty and legacy headers, previously terminal legacy parents, running legacy dine-in, takeaway and delivery settled after migration, and recovered linked historical sales without snapshots. Require frozen-baseline evidence, paid retention, bump-first and full-service-first departure, no fabricated served history and no duplicate departure.
- [ ] T070 [P] [US4] Create new test files `src/app/c/[slug]/pos/__tests__/order-to-kitchen-payment.test.tsx` and `src/components/restaurant/__tests__/order-completion.test.tsx`. Preserve T176's detached Hold/Recall failure. Test guarded shortcuts, failed saves, payment confirmation, automatic-send failure, paid recovery and navigation through Orders and Open in POS for every service type, including unassigned dine-in before table selection.
- [ ] T071 [P] [US4] Create new test file `src/lib/pos/__tests__/restaurant-command-intent.test.ts` for exact method, endpoint, body and key retention, command-specific validation, malformed responses, empty sends and per-bill serialization.
- [ ] T111 [US4] Extend `src/app/api/__tests__/sale-idempotency.pglite.test.ts` and `src/app/api/__tests__/restaurant-order-sale-link.pglite.test.ts` after T067 with failing pre-deployment checkout cases. Verify original fingerprints, authorized recorded replay, missing method metadata, incompatible uncommitted attempts and original-sale recovery before changed writers ship.
- [ ] T147 [P] [US7] Create new test file `src/app/api/__tests__/order-to-kitchen-snapshots.pglite.test.ts`. Preserve T176's B6 persistence failure. Verify [data-model.md — Sale association](data-model.md#sale-association), [Service snapshots](data-model.md#service-snapshots) and [Server-derived sale lines](data-model.md#server-derived-sale-lines) through both writers. Cover accepted server, table, type, instructions, exact amounts, absent details, duplicate item IDs, retained history, replay and tenant isolation.

#### Implementation

- [ ] T072 [US4] Extend `src/lib/validation/schemas/sales.ts` and `src/lib/validation/schemas/restaurant.ts` with restaurant association, accepted version, stable line identity, decimal-text monetary inputs, instructions, adjustments and validated payment evidence. Preserve existing generic retail parsing and reject unsupported drawer cart overrides.
- [ ] T114 [US4] Preserve legacy sale normalization and authorized replay in `src/app/api/sales/route.ts` and `src/lib/pos/checkout-intent.ts`. Recover recorded results before new-write requirements. Treat missing method metadata as POST. Refuse incompatible uncommitted attempts. Verify T111 before T075.
- [ ] T073 [US4] Extend `src/lib/pos/restaurant-bill.ts` and `src/lib/pos/profile-rules.ts` to compare complete locked accepted bills and normalized performers. Apply [data-model.md — Restaurant order](data-model.md#restaurant-order) and [Settlement comparison](data-model.md#settlement-comparison) to `restaurant_orders.customer_id` and applicable exemption. Derive exact sale lines through T023. Validate POS evidence and reconstruct drawer input from the reviewed locked order. Preserve accepted prices and existing financial authority.
- [ ] T074 [US4] Implement shared atomic submission, verified paid state, Q1 departure, conditional bump, frozen legacy baselines and cancellation withdrawals in `src/lib/pos/restaurant-kitchen.ts`. Apply [data-model.md — Sale association](data-model.md#sale-association), [Paid visibility](data-model.md#paid-visibility) and [Legacy visibility](data-model.md#legacy-visibility) to `restaurant_orders.sale_id`, `sales.tenant_id`, `sales.restaurant_order_id`, `kitchen_orders.left_screen_at`, `kitchen_orders.updated_at` and `kitchen_order_items.legacy_baseline_quantity`. Exclude the exact automatic dine-in batch from earlier departure.
- [ ] T075 [US4] Integrate shared submission and exact projection into `src/app/api/sales/route.ts` before financial writes. Enforce association even if type is omitted or generic hold supplied. Apply [data-model.md — Server-derived sale lines](data-model.md#server-derived-sale-lines) to `sale_items.quantity`, `sale_items.unit_price`, `sale_items.discount`, `sale_items.tax_amount`, `sale_items.tax_rate`, `sale_items.tax_template_id`, `sale_items.tax_breakdown` and `sale_items.total`. Apply [Sale association](data-model.md#sale-association) and [Service snapshots](data-model.md#service-snapshots) to `sales.tenant_id`, `sales.restaurant_order_id`, `sales.restaurant_order_no`, `sales.restaurant_order_type`, `sales.restaurant_table_name`, `sales.restaurant_server_name`, `sale_items.restaurant_order_item_id`, `sale_items.restaurant_modifiers` and `sale_items.restaurant_notes`. Preserve `sale.create` replay and existing financial effects.
- [ ] T076 [US4] Integrate the same submission and exact calculation into the merged B9 completion writer in `src/app/api/restaurant-orders/[id]/route.ts`. Require a closed unpaid bill for new collection. Preserve the tender contract. Apply [data-model.md — Server-derived sale lines](data-model.md#server-derived-sale-lines) to `sale_items.quantity`, `sale_items.unit_price`, `sale_items.discount`, `sale_items.tax_amount`, `sale_items.tax_rate`, `sale_items.tax_template_id`, `sale_items.tax_breakdown` and `sale_items.total`. Apply [Sale association](data-model.md#sale-association) and [Service snapshots](data-model.md#service-snapshots) to `sales.tenant_id`, `sales.restaurant_order_id`, `sales.restaurant_order_no`, `sales.restaurant_order_type`, `sales.restaurant_table_name`, `sales.restaurant_server_name`, `sale_items.restaurant_order_item_id`, `sale_items.restaurant_modifiers` and `sale_items.restaurant_notes`. Reject supplied substitutions and preserve B9 financial effects.
- [ ] T077 [US4] Implement unpaid close, cancellation, verified linked completion from open or closed orders, paid and terminal guards, positive-only recipe consumption and matching-pointer release in `src/app/api/restaurant-orders/[id]/route.ts`. Retain ownership until completion. Use T043 release. Reuse corrected financial recovery without another payment, submission or opening. Freeze legacy baselines on linked completion. Preserve concurrent operational delivery fields. Resolve authorized replay before stale checks.
- [ ] T078 [US4] Implement separate delivery progression in `src/app/api/restaurant-orders/[id]/route.ts` and checked ui-sdk actions in `src/app/c/[slug]/restaurant/deliveries/page.tsx`. Apply [data-model.md — Paid delivery progression](data-model.md#paid-delivery-progression) and [Version](data-model.md#version) to `restaurant_orders.delivery_status`, `restaurant_orders.driver_name`, `restaurant_orders.driver_phone`, `restaurant_orders.estimated_delivery_time`, `restaurant_orders.actual_delivery_time` and `restaurant_orders.updated_at`. Require the current version, advance it under lock and handle conflicts with linked completion. Preserve terminal `failed`.
- [ ] T079 [US4] Update `src/app/api/kitchen-orders/route.ts` and `src/app/api/kitchen-orders/[id]/route.ts` for scoped remaining-work projections, verified paid markers, historical terminal exclusion, frozen legacy recovery, authorized departed reads and idempotent bump. Apply the first-of-bump-or-full-service rule to every retained category. Remove blind child-status overwrites. Preserve T175.
- [ ] T080 [US4] Extend `src/lib/pos/checkout-intent.ts` for restaurant command identity, method preservation, exact recovery, validated command-specific outcomes and per-bill serialization. Preserve sale and return prefixes, existing fingerprints and old pending attempts.
- [ ] T081 [US4] Update `src/app/c/[slug]/pos/page.tsx`, `src/components/pos/CartPanel.tsx` and `src/components/pos/POSPaymentModal.tsx` to prevent detached checkout and generic Hold/Recall. Wait for confirmed mutations. Use accepted order identities and exact totals. Hydrate an authorized order selected from Orders after reload. Preserve unrelated input, missing-table recovery and existing payment flow. In the same PR, change `runPostSaleSteps` to send the confirmed post-payment version and a command idempotency key and to send no financial fields, including `tipAmount`; the accepted tip follows the payments-owned correction in [contracts/settlement-and-reporting.md](contracts/settlement-and-reporting.md). Verify the changed request in T070 before the changed writers ship.
- [ ] T082 [US4] Update `src/components/restaurant/OrderDetailDrawer.tsx`, `src/app/c/[slug]/restaurant/orders/page.tsx` and `src/app/c/[slug]/restaurant/kitchen/page.tsx` with checked close, cancellation, completion and bump handling. Add authorized Open in POS for every running service type. Show paid awaiting completion, reject further payment and persist recovery against the original sale. Verify T070.
- [ ] T083 [P] [US4] Add matching payment, Orders recovery, delivery, cancellation, paid-ticket and error messages in `messages/{ar,en}/{posCheckout,restaurant,pos}.json`.
- [ ] T091 Repeat T090 after T075–T077. Run `src/app/api/__tests__/money-sales.pglite.test.ts`, `src/app/api/__tests__/split-payment.pglite.test.ts`, `src/app/api/__tests__/sale-idempotency.pglite.test.ts` and `src/app/api/__tests__/sale-idempotency-rollback.pglite.test.ts`. Repeat T167 and linked-tip tests. Execute T067's real races under K2. Require both writers winning, one sale and one set of financial effects. Verify delivery, preparation and departure races.

**Checkpoint**: Both financial writers are protected. Failed submission rolls back completely. Every saved bill is recoverable through Orders. Snapshots and legacy fingerprints are verified.

### Phase 6A: US6 — Advance kitchen lines and mark a ticket ready (P1)

**Goal**: Ship checked individual and bulk kitchen actions in the same first delivery.

**Independent test**: Run mixed All Ready and Mark Served actions against a ticket containing pending, preparing, ready, served and cancelled work. Inject individual failures and recover only eligible work.

#### Tests first

- [ ] T123 [P] [US6] Create new test file `src/app/api/__tests__/order-to-kitchen-transitions.pglite.test.ts`. Preserve T176's B5 failure and T174's individual protection. Verify pending-to-ready rejection, legal progression, cancellation, terminal history, withdrawn quantities, stale remaining quantity and departure guards.
- [ ] T124 [P] [US6] Create new test file `src/app/api/__tests__/order-to-kitchen-bulk.pglite.test.ts` for server-side All Ready and Mark Served, mixed statuses, savepoints, fatal rollback, skipped outcomes, partial replay, eligible-only retries, no false success and tenant isolation.
- [ ] T125 [P] [US6] Create new test file `src/app/api/__tests__/order-to-kitchen-progress.pglite.test.ts` for quantity-weighted progress, partial withdrawals, cancelled work, served units, aggregate precedence, terminal mixtures, unpaid bill preservation and retained paid departure through either final service or bump.
- [ ] T126 [P] [US6] Extend `src/app/c/[slug]/restaurant/kitchen/__tests__/kitchen-i18n.test.tsx` after T174. Preserve T176's false-success regression. Replace obsolete per-item bulk URL and raw `ready` or `served` assertions with failing ticket-level PUT assertions for `action: "all_ready"` and `action: "mark_served"`. Preserve Arabic labels, interaction checks and separate individual expectation tests. Cover HTTP failure, stale quantity, malformed success, partial outcomes and visible retry.
- [ ] T127 [P] [US6] Extend `src/lib/pos/__tests__/restaurant-command-intent.test.ts` after T071 with failing cases for consistent partial results, contradictory outcomes, unknown responses, exact replay, fresh retry keys, confirmed bump and acknowledgement.

#### Implementation

- [ ] T128 [US6] Extend `src/lib/validation/schemas/restaurant.ts` with explicit `all_ready`, `mark_served` and `bump` commands. Preserve T175's individual expectations. Reject blanket child-status requests.
- [ ] T129 [US6] Consolidate `validItemTransitions` for individual and bulk work in `src/lib/pos/restaurant-kitchen.ts` and `src/app/api/kitchen-orders/[id]/items/[itemId]/route.ts`. Apply [data-model.md — Preparation transitions and visibility](data-model.md#preparation-transitions-and-visibility) and [Aggregate status](data-model.md#aggregate-status) to `kitchen_order_items.id`, `kitchen_order_items.status`, `kitchen_orders.status`, `kitchen_orders.updated_at` and `kitchen_orders.left_screen_at`. Preserve status and remaining-quantity expectations. Keep the first confirmed departure.
- [ ] T130 [US6] Implement server-side All Ready and Mark Served in `src/app/api/kitchen-orders/[id]/route.ts` and `src/lib/pos/restaurant-kitchen.ts`. Lock allocations in stable order. Use one savepoint per eligible allocation. Preserve legal intermediate transitions, confirmed skipped and failed results, fatal rollback, exact replay and committed updates.
- [ ] T131 [US6] Complete remaining-quantity progress and active-work projections in `src/app/api/kitchen-orders/route.ts` and `src/app/api/kitchen-orders/[id]/route.ts`. Apply [data-model.md — Aggregate status](data-model.md#aggregate-status) and [Paid visibility](data-model.md#paid-visibility). Exclude exhausted work. Retain eligible paid preparation only until bump or final service.
- [ ] T132 [US6] Extend `src/lib/pos/checkout-intent.ts` to validate complete and partial kitchen responses. Resolve confirmed partial attempts, retain unknown outcomes and permit fresh intents only for remaining eligible work.
- [ ] T133 [US6] Replace unchecked `handleMarkAllReady` and `handleMarkAllServed` loops in `src/app/c/[slug]/restaurant/kitchen/page.tsx`. Use the validated ticket-level commands. Preserve individual expectations. Display confirmed statuses, partial failures, conflicts, progress and eligible-only retries. Convert touched controls to ui-sdk. Verify T126's Arabic and English coverage.
- [ ] T134 [P] [US6] Add paired individual-action, stale-quantity, bulk-outcome, skipped-work, progress, retry, departure and freshness messages in `messages/{ar,en}/{restaurant,common}.json`.

**Checkpoint**: Individual and bulk preparation controls work together. Both bulk actions report partial failure accurately. No status-only client loop remains. Retained paid work leaves on bump or final service.

### Phase 7: PR 1 polish, validation and heavy review

- [ ] T084 Extend and run `e2e/tests/ui-workflows/09-order-to-kitchen.spec.ts` for PR 1 surfaces, including both checked bulk commands and Orders navigation recovery. Confirm discovery through `npx playwright test --list`. Verify Arabic RTL and English LTR at 390, 820, 1024 and 1440 px. Check 44 × 44 px targets below 1024 px, complete smaller-font phone tables, internal scrolling and tenant formatting.
- [ ] T085 Run `specs/002-order-to-kitchen-integrity/quickstart.md` Setup, Fixture, Automated regression baseline, sections 1–7, 9–16, section 19, applicable section 22 and Migration and lifecycle rehearsal. Exclude only section 3 steps 5–6 using the picker, section 4 picker reload, section 7 picker and cross-device performer restoration, section 8, section 9 picker steps 4–6, section 10 picker step 3, section 14 picker step 7, section 15 cross-device picker recovery, section 17, rendered receipt checks and report displays. Exercise Orders recovery alternatives. Run section 14 step 5 and all section 16 actions. Verify Q1, B5, parity, exact tax, legacy replay, event authorization and snapshots.
- [ ] T086 Run focused PR 1 suites, including T040, T049, T067, T090–T091, T099, T111, T123–T134, T147, T167, T171–T175 and both lifecycle fixtures. Run `npx tsc --noEmit --incremental false -p .`, `npx eslint .`, `npm run validate:migrations` and `npx jest --ci`. Require zero lint errors. Record actual results and independently executed K2 cases. The PR description MUST include a "Data change" section stating the migration's scope (linkage backfill, legacy allocations, table pointer cleanup) and telling Ops to read the per-tenant duplicate-allocation notices in the post-deploy check, under constitution IV, and MUST name any suite that fails only under load and confirm it passes when run alone, under constitution III.
- [ ] T087 Apply `clean-code-guard`, `test-guard`, `docs-guard` and `waleed-security-reviewer` to the PR 1 diff against `.specify/memory/constitution.md` and `docs/pospay/PIPELINE.md`. Record findings and dispositions. Check financial authority, transition compatibility, both bulk controls, authorization, migration safety, exact money and recovery.
- [ ] T088 Complete independent Codex sol read-only review followed by debate under K3 (constitution 1.1.0): a model outside the implementer's family, never M4 when MiniMax implements. Resolve findings, repeat affected suites and four gates, observe the three-round limit and obtain lead-only commit, PM migration numbering, GitHub Codex review, CI and PM merge. Record Ops read-only post-merge checks.

**Checkpoint**: PR 1 includes B1–B3 and B5. No intermediate merge may expose held bills to unprotected payment or break individual or bulk preparation controls.

---

## PR 2 — B4 and B7, handover and recovery

**Gate and dependencies**: Start from merged PR 1. G1 establishes no separate payments gate.

### Phase 8: PR 2 setup

Confirm the PR 1 authorized Orders recovery and hydration path. Reuse it for picker and occupied-table selection.

Retrieve T176's original B4 and B7 regression evidence.

Confirm the connected reconciliation contract and timing measurements before implementing the client.

### Phase 9: US5 — Reopen a running table bill on another device (P1)

**Goal**: Restore every running bill from confirmed state and recover missing connected changes.

**Independent test**: Reopen T7 on another device. Restore the original service details and quantities. Add an item, detect a stale edit and settle exactly once.

#### Tests first

- [ ] T092 [P] [US5] Create new test file `src/app/api/__tests__/order-to-kitchen-running-bills.pglite.test.ts`. Preserve T176's B7 evidence. Cover assigned and unassigned dine-in, takeaway, delivery, closed unpaid and paid recovery-only bills, excluded historical empty orders, filtered pagination and non-discovery.
- [ ] T093 [P] [US5] Create new test file `src/app/api/__tests__/order-to-kitchen-handover.pglite.test.ts` for stable order and line IDs, original server, accepted customer, modifiers, notes, sent quantities, stored prices, discounts, tax, tips, delivery fields, performers and settlement after catalogue changes.
- [ ] T094 [P] [US5] Create new test files `src/components/pos/__tests__/RunningBillsModal.test.tsx` and `src/components/pos/__tests__/TableSelector.test.tsx` for occupied-table recovery, all-type filters, pre-table recovery, reserved selection, explicit switching, scoped discovery and company-only directory access.
- [ ] T095 [P] [US5] Create new test file `src/app/c/[slug]/pos/__tests__/order-to-kitchen-handover.test.tsx` for competing claims, stale correction and payment, future timestamps, confirmed reload, explicit reapplication, failed hydration and preservation of unrelated input.
- [ ] T096 [P] [US5] Extend `src/lib/pos/__tests__/checkout-intent.test.ts` with two-bill recovery cases, independent pending commands, creation identity transfer, rapid additions, exact PUT and DELETE retry, altered-key payloads, 503 handling and unknown results.
- [ ] T097 [P] [US5] Create new test file `src/app/api/__tests__/order-to-kitchen-reconciliation.pglite.test.ts` for active baseline server time, the exact 30-second overlap, ordered tuple pagination, 100 rows per page, equal timestamps, more than 200 changes, the ten-page limit, missing boundaries, departed identities, retractions, empty cycles and scope. Extend `src/lib/pos/__tests__/order-to-kitchen-concurrency.pg.test.ts` under K2 for delayed commits across pages and older than the overlap. Require surviving work by the next full reload within 60 seconds. Cover a batch that departs between a cursor reset and the next read: the full reload's departed-since read returns it once (PM I4). Under K2, cover a batch that commits late, already departed, with `updated_at` older than the overlap and the previous cursor: the 12-minute departed window returns it once, including the boundary case of a transaction stamped 9 minutes 30 seconds before its commit. Cover a late commit combined with a lost response: it appears within 60 seconds of commit.
- [ ] T098 [P] [US5] Extend `src/hooks/__tests__/useRealtimeData.polling.test.tsx` with failing creation-identity capture before debounce, duplicate delivery, missing notification, commit-before-publication interruption, persisted detail lookup, connected 15-second checks, periodic 60-second reload, reconnect, visibility restoration, refreshing fallback and departure before first display. Require one observation per batch, 20-second recovery after lost notification and lost-response timing from server commit.

#### Implementation

- [ ] T100 [US5] Extend `src/lib/validation/schemas/restaurant.ts`, `src/app/api/restaurant-orders/route.ts` and `src/app/api/restaurant-orders/[id]/route.ts` with `running=true`, scoped counts and pagination, complete accepted projections and authorized occupied-table lookup. Preserve recovery-only payment state and company-directory restrictions.
- [ ] T101 [US5] Create `src/components/pos/RunningBillsModal.tsx` with ui-sdk dialog, field, button and selection behaviours. Support every service type, optional details, confirmed totals, sent state, payment status, keyboard navigation and complete smaller-font phone tables with internal scrolling.
- [ ] T102 [US5] Update `src/components/pos/TableSelector.tsx` and `src/components/pos/CartPanel.tsx` to open authorized occupied bills through scoped restaurant data. Expose Running bills instead of restaurant Recall. Preserve company-only directory access.
- [ ] T103 [US5] Extend the PR 1 hydration operation in `src/app/c/[slug]/pos/page.tsx` and `src/components/pos/types.ts` for normal picker recovery and deliberate switching. Apply [data-model.md — Restaurant order](data-model.md#restaurant-order) and [Restaurant order line](data-model.md#restaurant-order-line) to `restaurant_orders.customer_id` and `restaurant_order_items.id`. Restore prices, instructions, server, quantities, adjustments and delivery details. Preserve unrelated input. Leave disputed ownership and stale-action recovery to T106.
- [ ] T104 [US5] Restore accepted payment and performer state in `src/components/pos/POSPaymentModal.tsx` and `src/components/pos/PerformerPicker.tsx`. Preserve profile authority, normalized shares, tender policy and original server assignment.
- [ ] T105 [US5] Complete independent bill-specific storage and recovery in `src/lib/pos/checkout-intent.ts`. Cover creation identity transfer, serialized same-bill changes, separate attempts for different bills and exact retry of original requests.
- [ ] T106 [US5] Implement disputed ownership, stale-action reload and review-before-retry in `src/app/c/[slug]/pos/page.tsx` and `src/components/pos/PendingAttemptDialog.tsx`. Preserve rejected input separately. Refuse automatic merging, silent overwrite and changed-body replay.
- [ ] T107 [US5] Add scoped reconciliation reads to `src/app/api/kitchen-orders/route.ts` and `src/lib/validation/schemas/restaurant.ts`. Apply [data-model.md — Kitchen batch](data-model.md#kitchen-batch) and [contracts/kitchen.md — Bounded reconciliation](contracts/kitchen.md#bounded-reconciliation) to `kitchen_orders.id`, `kitchen_orders.created_at` and `kitchen_orders.updated_at`. Return active baseline server time. Read after `(cursor.updated_at - 30 seconds, '')`, order by timestamp and ID, use strict continuation tuples and pages of 100. Include departed and retracted rows without exposing other branches. Give the full active reload a departed read covering departures since the previous cursor and every departure or update in the last 12 minutes, paged until exhausted and not cut by the ten-page limit (PM I4). In the restaurant kitchen writers' transaction helper, measure transaction age at commit and log an error with age and route, no personal data, when it exceeds 10 minutes (server fault, PM 2026-12-12); cover it with a unit test using a fake clock.
- [ ] T108 [US5] Extend `src/hooks/useRealtimeData.ts` and `src/lib/websocket/events.ts` to capture authorized creation identities before debounce, deduplicate observations by tenant and batch ID within one in-memory screen session that ends on reload, new sign-in, branch-scope change or full cursor reset, without replaying new-order alerts for batches already active at session start (PM A1), accept subsequent state changes and refresh after reconnect or visibility restoration. Use a 15-second connected reconciliation interval.
- [ ] T109 [US5] Integrate reconciliation into `src/app/c/[slug]/pos/page.tsx`, `src/app/c/[slug]/restaurant/kitchen/page.tsx`, `src/app/c/[slug]/restaurant/orders/page.tsx` and `src/components/restaurant/OrderDetailDrawer.tsx`. Load all active work on mount. Initialize and reset to server time minus 30 seconds. Apply ordered pages and advance to the last applied tuple. Preserve the cursor on an empty cycle. Remove departed work and apply surviving quantities. At ten pages or missing boundary show refreshing and perform a full active reload. Reload fully at least every 60 seconds. Refresh bills and notices independently. Verify T097–T098.
- [ ] T110 [P] [US5] Add matching picker, hydration, switching, conflict, pending-attempt, refreshing and freshness messages in `messages/{ar,en}/{pos,posCheckout,restaurant}.json`.

**Checkpoint**: Every service type is recoverable through the picker. Connected devices observe each submission identity once, process later state changes and recover missing live updates.

### Phase 10: US4 — Recover paid bills and synchronize table release (P1)

**Goal**: Make interrupted completion and actual table availability visible across devices.

**Independent test**: Interrupt after POS payment. Verify continued table ownership and payment refusal. Complete against the original sale and observe FR-035a release on both devices.

#### Tests first

- [ ] T112 [P] [US4] Create new test file `src/app/c/[slug]/pos/__tests__/order-to-kitchen-recovery.test.tsx` for paid pending-completion reload, occupied table retention, disabled payment, original sale identity, checked recovery, stale completion after delivery progression and refusal of unrelated sales.
- [ ] T113 [P] [US4] Create new test file `e2e/tests/ui-workflows/10-order-to-kitchen-handover.spec.ts` for B14. Cover two-device claim, interrupted completion, release through both writers, both FR-035a statuses, cancellation, final removal and table reuse. Use live WebSockets. Suppress notifications and require connected convergence within 20 seconds. Confirm Playwright discovery.

#### Implementation

- [ ] T115 [US4] Complete recovery-only presentation and the remaining checked `runPostSaleSteps` handling (the request change ships in PR 1 under T081) in `src/app/c/[slug]/pos/page.tsx`, `src/components/pos/PendingAttemptDialog.tsx` and `src/components/restaurant/OrderDetailDrawer.tsx`. Reuse the original sale and post-payment version. Reload fresh state following delivery conflicts without recollection.
- [ ] T116 [US4] Synchronize claimed and released ownership in `src/app/c/[slug]/pos/page.tsx`, `src/components/pos/TableSelector.tsx`, `src/app/c/[slug]/restaurant/floor-plan/page.tsx` and `src/app/c/[slug]/restaurant/tables/page.tsx`. Refresh from authorized events, reconnect and independent 15-second connected checks. Preserve company-screen access, matching-owner protection and both FR-035a statuses. Verify 2-second normal and 20-second lost-notification release.
- [ ] T117 [P] [US4] Add matching paid-recovery, delivery-conflict and table-refresh messages in `messages/{ar,en}/{posCheckout,restaurant}.json`.

**Checkpoint**: Both screens distinguish paid pending completion from completion. A later recovery cannot release a newer bill's table.

### Phase 11: PR 2 polish, validation and heavy review

- [ ] T118 Run `e2e/tests/ui-workflows/10-order-to-kitchen-handover.spec.ts` and applicable `e2e/tests/ui-workflows/09-order-to-kitchen.spec.ts` cases. Confirm discovery with `npx playwright test --list`. Check all eight responsive combinations, smaller-font phone tables, internal scrolling, 44 × 44 px targets and tenant formatting.
- [ ] T119 Run `specs/002-order-to-kitchen-integrity/quickstart.md` sections 3–4, 7–10, 14–17 and applicable section 22, plus B14 with established WebSockets. Include confirmed partial bulk recovery. Record 20 handovers, 20 interrupted or repeated sends, ten repeated settlements and 20 conflicts. Verify the 15-second reconciliation, 20-second recovery and separate 60-second delayed-commit example. Execute T097's dedicated K2 cases.
- [ ] T120 Repeat `src/app/api/__tests__/order-to-kitchen-parity.pglite.test.ts` as regression coverage. Run applicable focused suites, `npx tsc --noEmit --incremental false -p .`, `npx eslint .`, `npm run validate:migrations` and `npx jest --ci`. Record actual results. No separate payments gate applies. The PR description MUST name any suite that fails only under load and confirm it passes when run alone, under constitution III, and MUST state "Data change: none" unless this PR adds a migration that changes existing data, in which case it states the scope under constitution IV.
- [ ] T121 Apply `clean-code-guard`, `test-guard`, `docs-guard` and `waleed-security-reviewer` to the PR 2 diff against `.specify/memory/constitution.md` and `docs/pospay/PIPELINE.md`. Verify hydration, switching, stale recovery, connected reconciliation, authorization and table release.
- [ ] T122 Complete independent Codex sol read-only review followed by debate under K3 (constitution 1.1.0). Preserve the cross-family rule, review limit, repeated gates, lead-only commit, PM GitHub Codex review, CI, PM merge and Ops read-only checks.

**Checkpoint**: PR 2 completes B4 and B7 handover and connected recovery. The PR 1 kitchen controls remain covered.

---

## PR 3 — B6, kitchen presentation, receipts and void reports

**Gate and dependencies**: Start from merged PR 2. Use the accepted snapshots and checked individual and bulk preparation operations already shipped in PR 1.

### Phase 12: PR 3 setup and kitchen regression verification

Retrieve T176's original B6 evidence.

Repeat T123–T134 against the merged PR 2 base before changing kitchen presentation.

Preserve the confirmed transition, progress, withdrawal and paid departure behaviours.

Prepare bilingual long-content fixtures for the kitchen card, receipt and report surfaces.

### Phase 13: US3 — Report sent-item voids by user (P1)

**Goal**: Show audited withdrawal counts and exact aggregate values in shift and daily summaries.

**Independent test**: Two users withdraw during independent openings. A third authorized actor withdraws without an opening. Verify the two separate shift groups and all three daily groups.

#### Tests first

- [ ] T135 [P] [US3] Create new test file `src/lib/pos/__tests__/restaurant-void-summary.pglite.test.ts`. Count one affected order line per correction. Distinguish equal display names. Count multi-line cancellation separately. Exclude held removal and standalone activity entries. Verify the changed-price burger and tea produce one user row with count 2 and KWD 3.500. Verify the individual KWD 3.000 to 3.250 edit remains in the activity log only.
- [ ] T136 [P] [US3] Create new test file `src/app/api/__tests__/order-to-kitchen-shift-voids.pglite.test.ts` for two actors with independent personal openings and one authorized actor without an opening. Verify one qualifying shift group per cashier, branch-specific selection, more recent other-branch openings, no-opening daily membership, historical close, cancelled close and reclose.
- [ ] T137 [P] [US3] Create new test file `src/app/api/__tests__/order-to-kitchen-daily-voids.pglite.test.ts` for immediately before, at and after server-local `dayStart` and `dayEnd`, millisecond precision, overnight openings, differing display time, daily-only actors, cleared opening references, branch filters and unchanged trade totals.
- [ ] T138 [P] [US3] Extend `src/app/api/__tests__/qa-shift-close-serialize.pglite.test.ts` with withdrawal-versus-close state checks. Verify opening-first lock ordering and refusal to stamp subsequent withdrawals against a closed opening. Extend `src/lib/pos/__tests__/order-to-kitchen-concurrency.pg.test.ts` under K2 for independent blocking in both operation orders.
- [ ] T139 [P] [US3] Create new test file `src/app/api/__tests__/order-to-kitchen-void-audience.pglite.test.ts` for same-branch detail, restricted colleague listing, owner and manager authority, register validation, `createSales`, `manageSales`, `managePOS`, current branch filters, foreign openings and concealed references.
- [ ] T140 [P] [US3] Extend `src/components/pos/__tests__/ShiftCloseModal.test.tsx` and create new test file `src/app/c/[slug]/pos/daily-summary/__tests__/sent-item-voids.test.tsx`. Cover user groups, totals, zero states, unavailable aggregates, preserved cash input, bilingual formatting, print output, changed-price aggregate values and absence of individual price-change rows.

#### Implementation

- [ ] T141 [US3] Create `src/lib/pos/restaurant-void-summary.ts` to query withdrawal facts directly, qualify actor and branch scope, group by correction, original line and actor, and return `sentItemVoidsByUser`, `sentItemVoidCount` and `sentItemVoidValue`. Apply [data-model.md — Sent-item retraction](data-model.md#sent-item-retraction) and [Shift and daily membership](data-model.md#shift-and-daily-membership) to `restaurant_order_item_voids.correction_id`, `restaurant_order_item_voids.restaurant_order_item_id`, `restaurant_order_item_voids.voided_by`, `restaurant_order_item_voids.quantity`, `restaurant_order_item_voids.unit_price`, `restaurant_order_item_voids.value`, `restaurant_order_item_voids.pos_opening_entry_id` and `restaurant_order_item_voids.voided_at`. Use immutable changed-price snapshots. Exclude activity entries from summary rows.
- [ ] T142 [US3] Integrate opening aggregation into `src/app/api/pos-opening-entries/[id]/route.ts`. Preserve existing cash-detail audience, reconciliation children and applicable active closing cutoff.
- [ ] T143 [US3] Calculate final withdrawal totals under the opening lock in `src/app/api/pos-opening-entries/[id]/close/route.ts`. Preserve ownership, register, branch, permission, accounting and reconciliation checks. Return the aggregate under `summary`.
- [ ] T144 [US3] Integrate daily aggregation into `src/app/api/pos-daily-summary/route.ts` using the existing inclusive server-time bounds and `resolveBranchFilter` from `src/lib/branches/report-filter.ts`. Include qualifying withdrawals without openings. Preserve trade membership and cancelled closing treatment.
- [ ] T145 [US3] Convert touched controls in `src/components/pos/ShiftCloseModal.tsx` and `src/app/c/[slug]/pos/daily-summary/page.tsx` to ui-sdk. Display per-user counts and aggregate values, totals, empty states, failures and existing daily print presentation. Keep individual price changes in the audit log. Preserve tenant formatting, cash-count input and complete smaller-font phone tables with internal scrolling.
- [ ] T146 [P] [US3] Add paired headings, actor labels, counts, values, totals, unavailable and print messages in `messages/{ar,en}/{posCheckout,restaurant,pos}.json`.

**Checkpoint**: Shift and daily aggregates reconcile exactly to immutable withdrawal records. Price changes remain separately auditable.

### Phase 14: US7 — Show preparation instructions and service details (P2)

**Goal**: Display accepted instructions on kitchen cards and preserve original service details in receipts and reprints.

**Independent test**: Submit two burgers with different modifiers and notes. Settle and reprint after changing menu and table details.

#### Tests first

- [ ] T148 [P] [US7] Extend `src/app/c/[slug]/restaurant/kitchen/__tests__/kitchen-i18n.test.tsx` with T176's B6 presentation failures for order number, service type, batch, optional table and server, accepted item name, remaining quantity, modifiers, notes and status. Preserve the PR 1 individual and bulk assertions.
- [ ] T149 [P] [US7] Extend `src/app/c/[slug]/pos/__tests__/receipt-i18n.test.tsx` with T176's original and reprint failures. Cover KWD 3.000 modifier-inclusive pricing, B3's KWD 4.500 corrected bill, escaped text, optional labels, snapshot immutability, accepted tip recovery, existing tender information and historical fallback.

#### Implementation

- [ ] T150 [US7] Complete authorized service projection in `src/app/api/kitchen-orders/route.ts` and `src/app/api/kitchen-orders/[id]/route.ts`. Return original allocation instructions and service details. Exclude tender information and withdrawal values.
- [ ] T151 [US7] Complete the kitchen card in `src/app/c/[slug]/restaurant/kitchen/page.tsx` with order number, service type, batch, optional table and server, separate modifiers and notes, remaining quantities and confirmed status. Preserve existing checked controls, retraction visibility and departure rules.
- [ ] T152 [US7] Extend the authorized GET in `src/app/api/sales/[id]/route.ts` with tenant-qualified sale and child reads. Apply [data-model.md — Service snapshots](data-model.md#service-snapshots) to `sales.restaurant_order_no`, `sales.restaurant_order_type`, `sales.restaurant_table_name`, `sales.restaurant_server_name`, `sale_items.restaurant_order_item_id`, `sale_items.restaurant_modifiers` and `sale_items.restaurant_notes`. Preserve historical missing-snapshot behaviour.
- [ ] T153 [US7] Update `printReceiptForSale` and inline receipt HTML in `src/app/c/[slug]/pos/page.tsx`. Render escaped accepted service details, quantities, unit prices, totals, modifiers and notes. Preserve `quickPrint`, paper mappings, language, direction, discounts, taxes, tender and change. Prevent a second modifier charge.
- [ ] T154 [P] [US7] Add paired kitchen-card, receipt, reprint and print-error messages in `messages/{ar,en}/{restaurant,pos,posCheckout}.json`.

**Checkpoint**: Kitchen instructions and original receipt details match accepted records after handover and subsequent catalogue or assignment changes.

### Phase 15: PR 3 polish, station acceptance and heavy review

- [ ] T155 Extend `e2e/tests/ui-workflows/09-order-to-kitchen.spec.ts` with failing final kitchen, receipt, reporting and responsive scenarios before remaining presentation fixes. Include long bilingual content, mixed statuses, dropped notifications, phone table font, all columns and internal scroll.
- [ ] T156 Resolve remaining ui-sdk, accessibility, layout and translation issues in `src/components/pos/CartPanel.tsx`, `src/components/pos/RunningBillsModal.tsx`, `src/components/restaurant/OrderDetailDrawer.tsx`, `src/app/c/[slug]/restaurant/kitchen/page.tsx`, `src/components/pos/ShiftCloseModal.tsx` and `src/app/c/[slug]/pos/daily-summary/page.tsx`. Preserve public props, exports and business behaviour.
- [ ] T157 Confirm both implementing workflows through `npx playwright test --list` and `npx playwright test --list --project=ui-workflows`. Run both `e2e/tests/ui-workflows/09-order-to-kitchen.spec.ts` and `e2e/tests/ui-workflows/10-order-to-kitchen-handover.spec.ts` in Arabic and English at 390, 820, 1024 and 1440 px. Require no page overflow, 44 × 44 px targets below 1024 px, every phone table column, smaller phone text, internal scrolling and tenant display settings.
- [ ] T158 Run `specs/002-order-to-kitchen-integrity/quickstart.md` sections 16–18, section 14 step 5 and B14 with working WebSockets and SSE fallback. Repeat 20 mixed All Ready actions and checked Mark Served. Verify deliberate failures, partial recovery, stale remaining quantities, duplicate delivery, interrupted publication, persisted detail reads, reconnect, baseline initialization, ten-page fallback, missing boundaries and the separate 60-second delayed-commit example.
- [ ] T159 Run quickstart sections 19–21. Execute the closing race in `src/lib/pos/__tests__/order-to-kitchen-concurrency.pg.test.ts` under K2 against disposable local PostgreSQL. Reconcile two independent actor openings and a third authorized actor without an opening. Verify bill-branch attribution, multi-batch corrections, KWD 3.500 changed-price aggregate, separate price activity, cancelled and repeated closings and Q9 boundaries to KWD 0.000.
- [ ] T160 Execute the dinner acceptance record in `specs/002-order-to-kitchen-integrity/quickstart.md` with 60 orders comprising 30 dine-in, 15 takeaway and 15 delivery, at least 100 successful sends and 30 corrections. Measure up to 50 concurrent batches. Require one recorded batch per non-empty send and zero batches for each separately counted empty send, at most one creation publication and one observation per authorized screen with persisted details. Require 2-second normal visibility, 20-second lost-notification recovery and 20 seconds from server commit for lost send responses, except late commits older than the overlap, which are held to 60 seconds from commit (SC-001). Count departed identities without active redisplay.
- [ ] T161 Reconcile every settled dinner bill against cart, order, sale and receipt in `specs/002-order-to-kitchen-integrity/quickstart.md`. Require KWD 0.000 difference, correct allocation and taxes, accepted tip recovery, zero voided quantities and unchanged reprint details.
- [ ] T162 Complete the remaining acceptance samples in `specs/002-order-to-kitchen-integrity/quickstart.md`. Run 20 completed or cancelled multi-batch orders, 20 abandoned selections, 20 handovers, 20 interrupted or repeated sends, ten repeated settlements, 20 conflicts and ten failed automatic submissions. Require both retained paid departure paths. Measure SC-005 kitchen changes from settlement or cancellation and FR-035a table release from completion or cancellation. Require 2 seconds normally and 20 seconds after notification loss. Verify interrupted completion retains ownership.
- [ ] T163 Run quickstart section 22 against all changed routes, calculations, reports, receipts, replays, WebSocket and SSE paths. Repeat supported two-tenant deletion without openings or profiles and the separate opening-FK fixture. Require zero unauthorized discovery, reads, mutations, event deliveries or cross-tenant deletions.
- [ ] T164 Run every applicable focused suite in `specs/002-order-to-kitchen-integrity/quickstart.md`, allocation and exact-tax tests and the dedicated K2 race suite against its verified local target. Run `npx tsc --noEmit --incremental false -p .`, `npx eslint .`, `npm run validate:migrations` and `npx jest --ci`. Require zero lint errors and record actual results. The PR description MUST name any suite that fails only under load and confirm it passes when run alone, under constitution III, and MUST state "Data change: none" unless this PR adds a migration that changes existing data, in which case it states the scope under constitution IV.
- [ ] T165 Apply `clean-code-guard`, `test-guard`, `docs-guard` and `waleed-security-reviewer` against `.specify/memory/constitution.md` and `docs/pospay/PIPELINE.md`. Record dispositions. Verify B1–B7 red and green evidence, G1 payments prerequisites, SC-001–014, constrained-field coverage and responsive results.
- [ ] T166 Complete independent Codex sol read-only review followed by debate under K3 (constitution 1.1.0). Resolve findings, repeat affected suites and gates and observe the review limit. Obtain lead-only commit, PM GitHub Codex review, CI, PM merge and Ops read-only post-merge evidence. Record remaining pilot G3 dependencies separately.

**Checkpoint**: Complete station acceptance requires every SC-001–014 sample and all three heavy delivery records.

---

## Dependencies and execution order

### PR dependencies

1. Require merged B9, fix (a), the passing POS-versus-drawer comparison and fix (b) before PR 1.
3. Complete PR 1 through Phase 7, including T123–T134.
4. Start PR 2 from merged PR 1. No separate payments gate applies.
5. Start PR 3 from merged PR 2.
6. Preserve separate platform ownership for branch-scoped table discovery and company deletion with POS openings or profiles.

### Phase dependencies

| Phase | Depends on | Required outcome |
|---|---|---|
| 1 | Owner and payment prerequisites | Original executable evidence and verified financial base. |
| 2 | Phase 1 | Tenant-safe persistence and exact calculation. |
| 3 | Phase 2 | Authoritative creation and submission. |
| 4 | Phase 3 | First-item ownership and all-type persistence. |
| 5 | Phases 3–4 | Corrections, audit and allocation-aware individual actions. |
| 6 | Phase 5 and payments evidence | Atomic settlement, saved-bill recovery, snapshots and paid guard. |
| 6A | T071, T079–T080, T174–T175 | Checked bulk commands and complete preparation compatibility. |
| 7 | Phases 1–6A | First heavy delivery. |
| 8–9 | Merged PR 1 | All-type picker, hydration and connected recovery. |
| 10 | Phase 9 | Paid recovery and synchronized table release. |
| 11 | Phases 8–10 | Second heavy delivery. |
| 12 | Merged PR 2 | Kitchen preparation regression baseline. |
| 13 | PR 1 withdrawal facts | Shift and daily aggregates. |
| 14 | PR 1 snapshots and Phase 12 | Kitchen and receipt presentation. |
| 15 | Phases 12–14 | Complete acceptance and third heavy delivery. |

### Within each story

- Capture shared original failures in T176 before production implementation.
- Write and run focused failing tests before the relevant change.
- Qualify shared resolver callers together at T020.
- Verify T171 before T168 and T172 before T173.
- Require passing T168 and T173 before T023.
- Verify T049 before T056.
- Verify T099 before T035 exposes new event identities.
- Verify T111 before T114 and T075.
- Verify T174 before T175.
- Verify T123–T127 before implementing T128–T134.
- Complete all individual and bulk controls before the first merge.
- Complete both snapshot writers and T147 together in PR 1.
- Preserve settlement evidence before adding presentation and reporting.

### Parallel execution examples

| Area | Independent tasks | Join point |
|---|---|---|
| Foundation | T007–T013, T167, T171–T172 | Join before corresponding production changes. |
| US1 | T026–T029, T099 | Join at T030 and T035. |
| US2 | T039–T041, T169 | Join at T042. |
| US3 correction | T047–T052, T174 | Join at T053. |
| US4 | T062–T071, T147 | Join at T072, with T111 after T067. |
| US6 | T123–T127 after applicable shared tests exist | Join at T128 in PR 1. |
| US5 | T092–T098 | Join at T100. |
| US4 recovery | T112–T113 | Join at T115. |
| US3 reporting | T135–T140 | Join at T141. |
| US7 | T148–T149 after shared kitchen test work | Join at T150. |

T020–T022 can run independently after applicable schema work. T173 follows T020 because both touch tax recalculation.

Serialize edits to shared routes, `src/lib/pos/restaurant-kitchen.ts`, `src/lib/pos/restaurant-bill.ts`, `src/lib/pos/checkout-intent.ts`, POS and kitchen pages, shared test files and translations.

## Implementation strategy

### MVP first

1. Complete owner and payments prerequisites.
2. Capture all original failures in T176.
3. Complete foundation, including T167–T168 and T171–T173.
4. Verify allocation and exact-text tax before T023.
5. Complete US1 submission and T099 authorization.
6. Complete US2 table claim, assignment and header persistence.
7. Demonstrate first batch, empty-send no-op and independent second batch.
8. Complete corrections, individual protection, settlement and existing Orders recovery.
9. Complete checked All Ready and Mark Served in Phase 6A.
10. Verify legacy compatibility, snapshots, parity, linked-tip recovery and settlement races before the first merge.

US1 and the required US2 table claim form the smallest independently demonstrable interactive increment.

PR 1 is the smallest independently shippable increment because held work requires atomic settlement and compatible allocation-aware preparation controls.

### Incremental delivery

1. **PR 1** establishes authoritative bills, exact allocation and tax, explicit submission, audited corrections, reservation-aware release, tenant-safe persistence, individual and bulk preparation, saved-bill recovery, event authorization, parity and atomic settlement.
2. **PR 2** adds direct cross-device handover, picker recovery and bounded reconciliation.
3. **PR 3** completes kitchen presentation, receipts, void reports and station acceptance.

Do not introduce a separate event store, retry framework, payment writer, release flag or temporary settlement mechanism.

Preserve the payments-owned generic retail path and company-only table directory.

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
| PR 1 | 117 |
| PR 2 | 28 |
| PR 3 | 31 |
| **Total** | **176** |

## Coverage

The revised specification contains 67 functional requirements and 14 measurable success criteria.

The table identifies direct implementation and verification tasks.

T002–T006 provide supporting fixtures, observations, workflow discovery and migration replay infrastructure. T025 preserves existing regression coverage. T086–T088, T120–T122 and T164–T166 provide delivery gates and review evidence.

T176 supplies original failure evidence for B1–B7 and related shared paths. Story-specific tests retain the corresponding assertions.

| Requirement | Task IDs |
|---|---|
| FR-001 | T026, T030–T031, T036, T039, T044–T045, T176 |
| FR-002 | T028–T031, T034, T036–T037, T053–T056, T059, T169–T170 |
| FR-003 | T039, T041–T045, T070, T081–T082, T092–T094, T100–T103, T176 |
| FR-004 | T039, T042–T044, T062, T065, T075–T077 |
| FR-005 | T039–T044 |
| FR-006 | T007–T008, T014, T040, T043–T045, T067, T176 |
| FR-007 | T029, T034, T036–T037 |
| FR-008 | T028, T033, T036–T037, T039, T044, T176 |
| FR-009 | T026–T027, T032–T033 |
| FR-010 | T026–T027, T035, T079, T097–T099, T107–T109, T158, T160 |
| FR-011 | T015, T026, T032, T034 |
| FR-012 | T027–T028, T032–T033, T036, T080 |
| FR-013 | T012, T024, T027, T032–T033, T067, T080, T105 |
| FR-014 | T026, T028, T033, T035–T037, T071 |
| FR-015 | T047, T053–T056, T059 |
| FR-016 | T047, T054, T056, T059 |
| FR-017 | T047, T054–T056 |
| FR-018 | T047, T050, T054–T056, T058–T060 |
| FR-019 | T048, T053–T056, T059, T176 |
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
| FR-030 | T069, T074, T079, T125, T129–T131, T158, T162, T174–T175 |
| FR-031 | T062–T063, T074–T076, T081–T082, T162 |
| FR-032 | T062, T067, T069, T074–T077, T079, T082, T125, T129–T131, T162 |
| FR-033 | T062, T077, T082 |
| FR-034 | T049–T050, T062, T074, T077, T082, T176 |
| FR-035 | T040, T043, T062, T067, T077, T112–T113, T115–T116, T162 |
| FR-035a | T040, T043, T056, T062, T077, T113, T116, T162 |
| FR-036 | T017, T063, T067, T073–T077, T089–T091, T111, T114–T115 |
| FR-037 | T067–T068, T070, T074–T078, T081–T082, T089–T091, T111–T112, T114–T115 |
| FR-038 | T067–T068, T077–T078 |
| FR-039 | T092–T095, T100–T103, T116, T176 |
| FR-040 | T070, T081–T082, T092–T095, T100–T104 |
| FR-041 | T070, T081–T082, T093, T103–T106, T119, T169–T170 |
| FR-041a | T066, T070, T075, T081–T082, T092, T094, T100–T103, T114 |
| FR-042 | T040, T070, T081, T094–T096, T103, T105–T106 |
| FR-043 | T012, T024, T068, T078, T095–T096, T105–T106, T115 |
| FR-044 | T035, T058, T097–T099, T107–T109, T113, T116, T158, T162 |
| FR-045 | T097–T098, T105, T107–T109, T116, T119, T158 |
| FR-046 | T147–T148, T150–T151, T154, T176 |
| FR-047 | T147–T148, T150–T151, T154, T176 |
| FR-048 | T017, T075–T076, T147, T149, T152–T154, T176 |
| FR-049 | T017, T067, T075–T076, T147–T149, T152–T153 |
| FR-050 | T064–T065, T090–T091, T149, T153, T161, T167 |
| FR-050a | T011, T023, T048, T054, T064, T073, T075–T076, T093, T103, T176 |
| FR-050b | T049, T053, T055–T056, T059, T135, T140–T141, T159 |
| FR-051 | T011, T023, T031, T053–T056, T065, T073, T167–T173 |
| FR-052 | T011, T023, T049, T055, T072–T076, T135, T141, T167–T168, T171–T173 |
| FR-053 | T047–T049, T052, T055–T057, T065, T073–T076, T090–T091, T149, T161, T167–T173 |
| FR-054 | T065, T072–T076, T167, T173 |
| FR-055 | T001, T065–T067, T072–T077, T089–T091 |
| FR-056 | T007–T010, T013–T022, T024, T163 |
| FR-057 | T010, T012–T013, T020–T024, T035, T040, T043, T049–T050, T066–T069, T099, T107–T109, T139, T147, T163, T169, T174–T175 |
| FR-058 | T010, T013, T022, T035, T050, T092, T097–T100, T107–T109, T139, T147, T163 |
| FR-059 | T038, T046, T061, T083, T110, T117, T134, T146, T154 |
| FR-060 | T004, T084, T113, T118, T155–T157 |
| FR-061 | T004, T037, T045, T084, T101, T118, T145, T155–T157 |
| FR-062 | T084, T118, T137, T144–T145, T153, T157 |
| SC-001 | T026–T027, T035, T097–T098, T107–T109, T158, T160 |
| SC-002 | T026–T027, T035, T097–T098, T107–T109, T158, T160 |
| SC-003 | T047–T051, T054–T056, T058–T060, T097–T098, T107–T109, T160 |
| SC-004 | T047, T064–T065, T073–T076, T090–T091, T149, T153, T161, T167–T168, T171–T173 |
| SC-005 | T040, T043, T062, T069, T074–T077, T079, T097–T098, T107–T109, T112–T113, T115–T116, T125, T131, T162 |
| SC-006 | T123–T126, T128–T133, T085, T158 |
| SC-007 | T092–T095, T100–T106, T119, T162 |
| SC-008 | T027, T063, T067, T090–T091, T096, T105, T111, T114, T119, T162 |
| SC-009 | T012, T024, T067–T068, T095, T106, T119, T162 |
| SC-010 | T017, T075–T076, T147–T154, T161 |
| SC-011 | T007–T013, T019–T022, T035, T049–T050, T097–T099, T139, T147, T163 |
| SC-012 | T004, T084, T113, T118, T145, T155–T157 |
| SC-013 | T049, T055, T135–T146, T159 |
| SC-014 | T063, T074–T076, T085, T162 |
