# Tasks: Restaurant bill split (station 5.1)

**Implementation HOLD**. Require merged station 5.0, its payment parity prerequisites, all three general payments fixes and shared `postIfEnabled` on `main`.

**Product decisions**. Complete. See [spec.md](spec.md#clarifications).

**Delivery**. One integrated heavy PR. Owner decision of 2026-12-12. No intermediate release, temporary writer or feature flag.

**Input**: [spec.md](spec.md), [plan.md](plan.md), [research.md](research.md), [data-model.md](data-model.md), [bill-split.md](contracts/bill-split.md), [settlement-and-returns.md](contracts/settlement-and-returns.md) and [quickstart.md](quickstart.md).

**Authority**: [Constitution 1.1.1](../../.specify/memory/constitution.md), [PIPELINE.md](../../docs/pospay/PIPELINE.md) and [station 5.0 contracts](../002-order-to-kitchen-integrity/contracts/).

## Final decisions

| Decision | Rule |
|---|---|
| Q1-A | Item and equal division only |
| Q2-A | Apply recorded Q2 through FR-016. Preserve accepted source discounts and proportional original tips |
| Q3-A | Equal remainder units go to the first numbered parts |
| Q4-A | Merge all unpaid parts and divide again. Permit direct redistribution of one unpaid part |
| Q5 | Apply all existing eligible tenders per part |
| D1-B | Preserve ordinary credit admission, including unlimited treatment without a configured limit |
| D2-B | Follow ordinary redemption and R2 floor rounding without an enforced minimum or pre-tip ceiling. Earn exactly and reverse cumulatively |
| Permissions | `manageRestaurantOrders` and `createSales` together. Add `manageSales` for Q4 |
| Later collections | Reuse corrected collecting-opening attribution and preserve historical fallback |
| C2 | Count cash once. Post at most once and exactly once when `autoPostSales` is on through `postIfEnabled` |
| Delivery | One integrated heavy PR |

All recorded product decisions are dated 2026-12-12.

### Open questions

None.

## Execution rules

- `[P]` permits independent work on different files after prerequisites pass. Serialize shared-file changes.
- `[US1]` through `[US6]` identify the specification's stories.
- Paths are repository-relative. New files are proposed. Verify planned dependency paths before editing.
- Independent test authors establish passing inherited baselines and failing new split cases before implementation.
- For existing money defects, retain evidence of the incorrect amount on the affected old code. Do not require merged corrections to fail again.
- Record tested revision, assertion, expected result, actual result and passing verification.
- Use migrated `*.pglite.test.ts` with `/** @jest-environment node */`, `createMigratedPglite` and `pgliteAsPool`.
- Test restricted roles with tenants A and B and branches A1, A2, B1 and B2.
- K2 permits `*.pg.test.ts` only for genuine independent-connection races against disposable local PostgreSQL. Use explicit barriers.
- Use decimal strings, bigint minor units, half-up original-line rounding and scale 3 monetary storage.
- Preserve existing balance, credit, gift-card and loyalty protections.
- Compare invoices, payments, balances, drawer effects, stock, reservations, costs and vouchers. Verify complete rollback.
- Apply ui-sdk to touched controls where supported. Preserve props and exports.
- Use paired translations, Latin digits, Gregorian dates and tenant preferences.
- Verify both languages at 390, 820, 1024 and 1440 px.
- Exclude seats, new charge calculations, offline splitting and general payments policy changes.
- Follow the current pipeline routing. MiniMax implements. Gemini hydrogen independently writes tests for MiniMax work. The lead owns briefs, verification, findings disposition and commits.

## Internal work packages

| Package | Scope | Tasks | Independent evidence |
|---|---|---|---|
| A | Schema and isolation | T006–T014 | Migration, ancestry, RLS, deletion and scoped registration |
| B | Allocation | T015–T016, T030–T031, T045–T056, T058–T059, T065–T066 | Conservation, exact quantities, bounds, digest and redistribution |
| C | Financial admission | T018–T022, T033–T036, T060–T061, T067 | Tender capabilities, credit, loyalty, protection, compensation and replay |
| D | Settlement and editing | T017, T023–T026, T032, T037–T040, T057, T064, T068 | Both writers, replacement and undo, counter order, reservation, kitchen, GL and completion |
| E | Returns and reconciliation | T071–T077, T079–T081, T083, T085–T087, T089 | Later collection, F3, B8, returns, refunds and reporting |
| F | User workflow | T027–T029, T041–T044, T047, T050, T053, T056, T062–T063, T069–T070, T074, T078, T082, T084, T088, T090 | POS, Orders, receipts, recovery, responsive layout and connectivity |

Setup and final verification apply across all packages. Shared tasks contribute evidence to each listed package.

## Phase 1: Setup

Existing task IDs remain stable. T101–T104 are prerequisite tasks added after analysis round 1. Execute them in this phase.

- [x] T001 Validate all eight station artifacts against constitution 1.1.1, Q1–Q5, D1-B, D2, C2 and one integrated PR. Check both FR-038 equations and exact field citations. Run `/speckit-analyze`.
- [x] T002 Verify merged station 5.0 against `specs/002-order-to-kitchen-integrity/plan.md`, `tasks.md` and contracts. Confirm actual restaurant bill and kitchen services, send route, running bills, `allocateDiscount`, tax output, versions, snapshots, indexes, automatic batch identity and FR-035a.
- [x] T003 Verify merged B9, tracked-product and GL fix (a), its passing POS-versus-drawer comparison and linked-tip recovery fix (b). Inspect both financial writers, `src/lib/pos/open-shift.ts` and `src/lib/db/document-number.ts`. Confirm B8 and [data-model.md §14](data-model.md#14-lifecycle-and-transaction-boundaries) lock ordering.
- [ ] T101 Verify the general credit-limit concurrency ticket on the merged integration base. Inspect ordinary sales and credit admission. Run the inherited concurrency regression. Require existing configured-limit behaviour and unlimited eligibility without a configured limit. Record the actual ticket, revision and result.
- [ ] T102 Verify the merged loyalty correctness ticket. Inspect ordinary checkout, loyalty earning and invoice-linked return reversal. Run ordinary minimum bypass, insufficient balance, above-pre-tip redemption, exact earning and cumulative reversal regressions. Record the actual ticket, revision and passing results.
- [ ] T103 Verify the merged later noncash attribution ticket in `src/app/api/sales/[id]/payments/route.ts` and `src/lib/pos/shift-drawer-cash.ts` or their merged equivalents. Require passing collector-opening, historical null and closed-snapshot regressions. Record the actual ticket, revision and results.
- [x] T104 Verify `src/lib/accounting/post-if-enabled.ts` on `main`. Inspect its actual contract and tests. Confirm enabled success, disabled disposition, missing-result failure and `PostingRequiredError`. Verify compatibility with `src/lib/accounting/auto-post.ts`. Record the revision and passing evidence.
- [x] T004 [P] Prepare [quickstart §§1–5](quickstart.md#1-prerequisites) synthetic fixtures using `src/lib/db/test-support/replay-migrations.ts`. Include permissions, four branches, separate openings, six currencies, customer limits, serials, indivisible inventory, recipes, protected terminal reports, compensation evidence, both GL configurations and maximum allocation fixtures.
- [x] T005 [P] Read `.agents/skills/ui-sdk/SKILL.md`, `node_modules/@ui-sdk/react/docs/llms.txt`, relevant `core.md` headings, `rendering.md` and `docs/pospay/DESIGN_SYSTEM.md`. Inspect Playwright discovery, `e2e/tests/ui-workflows/ui-helpers.ts`, station 5.3 documents and station 5.6/5.7 recovery contracts.

**Checkpoint**. T001–T005 and T101–T104 pass. Record dependency evidence and actual paths. Keep implementation on HOLD if any required dependency is missing.

## Phase 2: Foundation — Package A

### Mandatory failing tests

- [x] T006 [P] Create `src/lib/db/__tests__/restaurant-bill-split-migration.pglite.test.ts`. Cover populated upgrade, transactional rollback, historical nulls, unchanged unsplit invoices, mode domains, pending-field pairing, protection uniqueness and original-sale uniqueness.
- [x] T007 [P] Create `src/lib/db/__tests__/restaurant-bill-split-ancestry.pglite.test.ts`. Reject foreign and unrelated order, part, source, invoice, return, payment, refund and batch relationships. Test parent repointing, deferred checks, reduced rational bounds, serial evidence, terminal uniqueness and issued-history protection.
- [x] T008 [P] Create `src/lib/billing/__tests__/delete-tenant-restaurant-bill-split.pglite.test.ts`. Populate unpaid and issued allocations for both tenants. Run unchanged `cascadeDeleteTenant` with the supported no-shift, no-profile fixture. Verify complete A cleanup and preserved B evidence. Test opening-linked records separately.
- [x] T009 [P] Extend `src/__tests__/branch-scope-ratchet.test.ts`, `src/__tests__/branch-writers-ratchet.test.ts`, `src/app/api/__tests__/branch-scope-child-writes.pglite.test.ts` and `src/lib/branches/__tests__/scope-rls-operational.pglite.test.ts`. Require scoped registration, restricted RLS and explicit predicates. Preserve coverage floors.

### Implementation

- [x] T010 Implement order metadata and the part schema in `src/lib/db/schema.ts` after T006–T009. Apply [data-model.md §2](data-model.md#2-restaurant-order) to `restaurant_orders.split_mode`, `restaurant_orders.split_currency`, `restaurant_orders.split_automatic_batch_id`, `restaurant_orders.order_type`, `restaurant_orders.table_id`, `restaurant_orders.sale_id` and `restaurant_orders.updated_at`. Apply [data-model.md §3](data-model.md#3-bill-parts) to `restaurant_bill_parts.id`, `restaurant_bill_parts.tenant_id`, `restaurant_bill_parts.branch_id`, `restaurant_bill_parts.order_id`, `restaurant_bill_parts.part_no`, `restaurant_bill_parts.mode`, `restaurant_bill_parts.subtotal`, `restaurant_bill_parts.discount_amount`, `restaurant_bill_parts.tax_amount`, `restaurant_bill_parts.tax_breakdown`, `restaurant_bill_parts.tip_amount`, `restaurant_bill_parts.total`, `restaurant_bill_parts.pending_attempt_key`, `restaurant_bill_parts.pending_attempt`, `restaurant_bill_parts.created_by` and `restaurant_bill_parts.created_at`. Implement qualified ownership, supported modes, monetary checks, stable numbering, pending pairing, partial uniqueness and indexes. Add `restaurant_orders.split_allocation_digest` ([data-model.md §2](data-model.md#2-restaurant-order)).
- [x] T011 Implement allocation lines in `src/lib/db/schema.ts`. Apply [data-model.md §4](data-model.md#4-bill-part-lines) to `restaurant_bill_part_lines.id`, `restaurant_bill_part_lines.tenant_id`, `restaurant_bill_part_lines.branch_id`, `restaurant_bill_part_lines.order_id`, `restaurant_bill_part_lines.part_id`, `restaurant_bill_part_lines.restaurant_order_item_id`, `restaurant_bill_part_lines.quantity_numerator`, `restaurant_bill_part_lines.quantity_denominator`, `restaurant_bill_part_lines.posting_quantity`, `restaurant_bill_part_lines.gross_amount`, `restaurant_bill_part_lines.discount_amount`, `restaurant_bill_part_lines.tax_amount`, `restaurant_bill_part_lines.tax_breakdown`, `restaurant_bill_part_lines.total` and `restaurant_bill_part_lines.allocated_cost`. Enforce qualified relationships, positive reduced quantities, monetary capacity, zero posting support and source uniqueness.
- [x] T012 Extend `sales`, `sale_items` and `payments` in `src/lib/db/schema.ts`. Apply [data-model.md §5](data-model.md#5-financial-ancestry-and-snapshots) to `sales.restaurant_bill_part_id`, `sales.restaurant_part_no`, `sales.restaurant_part_count`, `sales.restaurant_part_mode`, `sales.restaurant_allocated_total`, `sales.restaurant_allocated_tip`, `sales.restaurant_added_tip`, `sales.restaurant_loyalty_reduction`, `sales.restaurant_receipt_evidence`, `sales.restaurant_order_id`, `sales.is_return`, `sales.return_against` and `sales.branch_id`. Apply [data-model.md §5](data-model.md#sale-items) to `sale_items.restaurant_bill_part_line_id`, `sale_items.restaurant_bill_part_id`, `sale_items.restaurant_order_id`, `sale_items.restaurant_branch_id`, `sale_items.restaurant_return_quantity_numerator`, `sale_items.restaurant_return_quantity_denominator`, `sale_items.restaurant_allocated_cost`, `sale_items.sale_id`, `sale_items.restaurant_order_item_id`, `sale_items.original_sale_item_id`, `sale_items.quantity` and `sale_items.serial_number_ids`. Apply [data-model.md §5](data-model.md#payment-attribution-and-terminal-identity) to `payments.split_collection_unassigned`, `payments.terminal_id`, `payments.terminal_business_date`, `payments.pos_opening_entry_id`, `payments.reference`, `payments.method`, `payments.sale_id` and `payments.branch_id`. Preserve merged snapshots and historical data.
- [x] T013 Create PM-numbered `drizzle/NNNN_restaurant_bill_split.sql` and update `drizzle/meta/_journal.json`. Install all T010–T012 definitions. Apply [data-model.md §§2–4](data-model.md#2-restaurant-order) to `restaurant_orders.split_mode`, `restaurant_orders.split_currency`, `restaurant_orders.split_automatic_batch_id`, `restaurant_orders.sale_id`, `restaurant_bill_parts.id`, `restaurant_bill_parts.tenant_id`, `restaurant_bill_parts.branch_id`, `restaurant_bill_parts.order_id`, `restaurant_bill_parts.part_no`, `restaurant_bill_parts.mode`, `restaurant_bill_parts.pending_attempt_key`, `restaurant_bill_parts.pending_attempt`, `restaurant_bill_parts.created_by`, `restaurant_bill_parts.created_at`, `restaurant_bill_part_lines.id`, `restaurant_bill_part_lines.tenant_id`, `restaurant_bill_part_lines.branch_id`, `restaurant_bill_part_lines.order_id`, `restaurant_bill_part_lines.part_id`, `restaurant_bill_part_lines.restaurant_order_item_id`, `restaurant_bill_part_lines.quantity_numerator` and `restaurant_bill_part_lines.quantity_denominator`. Apply [data-model.md §5](data-model.md#5-financial-ancestry-and-snapshots) to `sales.restaurant_bill_part_id`, `sales.restaurant_order_id`, `sales.is_return`, `sales.return_against`, `sales.branch_id`, `sale_items.sale_id`, `sale_items.restaurant_order_item_id`, `sale_items.restaurant_bill_part_line_id`, `sale_items.restaurant_bill_part_id`, `sale_items.restaurant_order_id`, `sale_items.restaurant_branch_id`, `sale_items.restaurant_return_quantity_numerator`, `sale_items.restaurant_return_quantity_denominator`, `payments.split_collection_unassigned`, `payments.terminal_id`, `payments.terminal_business_date`, `payments.reference`, `payments.method`, `payments.sale_id` and `payments.branch_id`. Install composite keys, monetary checks, deferred ancestry and parent validation, terminal uniqueness, ownership cascades, forced RLS, restrictive branch policies, grants and applicable storage tracking under [data-model.md §16](data-model.md#16-migration-and-lifecycle). Use no embedded transaction boundaries. Include `restaurant_orders.split_allocation_digest`.
- [x] T014 Register allocation tables and operations in `src/lib/branches/{scope-coverage,operations,inserts}.ts`. Apply [data-model.md §§3–4](data-model.md#3-bill-parts) to `restaurant_bill_parts.tenant_id`, `restaurant_bill_parts.branch_id`, `restaurant_bill_part_lines.tenant_id` and `restaurant_bill_part_lines.branch_id`. Use tenant context and explicit qualification. Run T006–T009 and existing schema, index and nullability regressions against the journaled migration. Register the new tables only; the split handler is registered in T031.

**Checkpoint**. Migration, financial ancestry, branch scope and lifecycle tests pass. Foundation blocks every story.

## Phase 3: User Story 1 — Item split and settlement (P1)

**Independent test**. Confirm T7 parts of KWD 3.250 and KWD 2.000. Settle through both entry points.

### Independent tests

- [x] T015 [P] [US1] Create `src/lib/pos/__tests__/restaurant-bill-split.test.ts`. Test source coverage, precision, instructions, performers, withdrawn lines, duplicates, free items, gross capacity, stable remainders, finite ticks and cost conservation in six currencies.
- [x] T016 [P] [US1] Create `src/app/api/__tests__/restaurant-bill-split.pglite.test.ts`. Cover dine-in eligibility, table ownership, both required permissions, strict requests, stale and future versions, digest substitution, pure preview, atomic confirmation, 200/201 source and invoice-line boundaries, and failed writes.
- [x] T017 [P] [US1] Create `src/app/api/__tests__/restaurant-bill-split-guards.pglite.test.ts`. Exercise underlying bill, customer, price, item, cancellation, grouping, table ownership, whole-bill settlement, Hold, Recall and direct void guards. Preserve kitchen progress.
- [x] T018 [P] [US1] Extend `src/lib/sales/__tests__/tenders.test.ts` with the shared operation-aware capability matrix, including later-operation permissions and refusals. Create `src/app/api/__tests__/split-payment-admission.pglite.test.ts` for the two initial settlement writers. Test mixed coverage, cash change, gift cards, credit, advances and 20/21 tender boundaries. Defer actual later-payment endpoint assertions to T071.
- [ ] T019 [P] [US1] Create `src/lib/sales/__tests__/split-payment-credit.pglite.test.ts`. Verify inherited configured-limit and concurrency behaviour. Compare eligible unlimited customers, required customer identity, ordinary refusals and store-credit distinctions across ordinary, POS and Orders checkout.
- [x] T020 [P] [US1] Create `src/app/api/__tests__/restaurant-bill-split-on-account.pglite.test.ts`. Verify an accepted receivable settles one part, creates no invented money, preserves other parts, retains invoice outstanding, supports replay and permits linked completion. Verify later-payment integration in T071 and T075.
- [x] T021 [P] [US1] Create `src/lib/sales/__tests__/split-payment-loyalty.test.ts` and `src/app/api/__tests__/split-payment-loyalty.pglite.test.ts`. Verify T102's corrected behaviour through both split writers. Cover D2 option B (no minimum or pre-tip cap), insufficient balance rejection, program and tier changes, insufficient points, additional tips, exact rates, protected balance revalidation and replay. Require 29 points for KWD 0.290 at `100.0000` and `1.00`.
- [x] T022 [P] [US1] Create `src/app/api/__tests__/split-payment-terminal.pglite.test.ts`. Cover complete immutable preparation, independent keys, revision 1, revision-only evidence requests, protected order comparison, mixed legs, leading-zero references, unique assignments, changed terms, declines, unknown outcomes, partial approval and manager resolution. Test verified compensation and incomplete restitution. Apply the key-ownership rule ([contracts/settlement-and-returns.md](contracts/settlement-and-returns.md) §5): test both actors, a revoked membership, resolution after idempotency cleanup and reuse of a compensated `attemptKey`.
- [x] T023 [P] [US1] Create `src/app/api/__tests__/restaurant-bill-split-settlement.pglite.test.ts`. Verify POS-first and Orders-first settlements, operational close, B9 parity, order links, selected parts, exact responses, receivables, ordinary checkout and replay after closure. Test 422, 503 and lost authorization.
- [x] T024 [P] [US1] Create `src/app/api/__tests__/restaurant-bill-split-kitchen.pglite.test.ts`. Cover twenty kitchen configurations, ten automatic failures, counter rollback, first submission, intermediate visibility, retained batch, departure, interrupted completion, recipe consumption, matching release and table reuse.
- [x] T025 [P] [US1] Create `src/app/api/__tests__/restaurant-bill-split-accounting.pglite.test.ts`. Test enabled, disabled, missing-result, missing-component, failed and replayed posting. Cover gift cards, advances, receivables, store credit and free tracked products with positive cost. Verify exact physical issuance, reservation rollback and balanced vouchers. Use fixtures for stock-free, regular and serial-tracked items ([data-model.md](data-model.md) inventory ticks) and test first-share reservation.
- [x] T026 [US1] Create `src/lib/pos/__tests__/restaurant-bill-split-concurrency.pg.test.ts` following the shift concurrency precedent. Race different financial keys, POS versus Orders, competing final settlement and automatic submission versus ordinary checkout and shared-stock returns. Verify lock order, rollback and committed effects.
- [x] T027 [P] [US1] Create `src/app/api/__tests__/restaurant-bill-split-sale-detail.pglite.test.ts`. Verify authorized saved invoice evidence, instructions, original table and order, tender visibility, receivables and change. Refuse unauthorized detail and failed-attempt receipts.
- [x] T028 [P] [US1] Create `src/components/pos/__tests__/BillSplitPanel.test.tsx` and `src/components/pos/__tests__/split-payment.test.tsx`. Test eligibility, accessible moves, preview invalidation, selected-part payment, eligible tenders, terminal preparation, uncertainty and ordinary checkout.
- [ ] T029 [P] [US1] Create `e2e/tests/ui-workflows/12-restaurant-bill-split.spec.ts`. Add `bill split` workflows for both entry-point directions, occupied T7, independent receipts, ordinary checkout, kitchen visibility, interrupted completion and table reuse. Verify workflow discovery.

### Implementation

- [x] T030 [US1] Create `src/lib/pos/restaurant-bill-split.ts` after T015. Use `src/lib/money/{index,money,currencies}.ts`. Apply [data-model.md §§4 and 6–10](data-model.md#4-bill-part-lines) to `restaurant_bill_part_lines.quantity_numerator`, `restaurant_bill_part_lines.quantity_denominator`, `restaurant_bill_part_lines.posting_quantity`, `restaurant_bill_part_lines.gross_amount`, `restaurant_bill_part_lines.total`, `restaurant_bill_parts.subtotal` and `restaurant_bill_parts.total`. Implement pure exact allocation, fraction normalization, bounded calculations, ticks and cost conservation.
- [x] T031 [US1] Implement T016 in `src/lib/validation/schemas/restaurant.ts`, `src/lib/validation/helpers.ts`, planned `src/lib/pos/restaurant-bill.ts` and new `src/app/api/restaurant-orders/[id]/split/route.ts`. Apply [data-model.md §§2–3](data-model.md#2-restaurant-order) to `restaurant_orders.order_type`, `restaurant_orders.table_id`, `restaurant_orders.split_mode`, `restaurant_orders.split_currency`, `restaurant_orders.updated_at`, `restaurant_bill_parts.id`, `restaurant_bill_parts.part_no` and `restaurant_bill_parts.mode`. Require both ordinary permissions. Implement preflight limits, batched reads, canonical digest, parent locking, exact versions, atomic confirmation, audit and `restaurant.split.save`. Register the new split handler in the branch-scope manifest checked by `src/__tests__/branch-scope-ratchet.test.ts` and rerun that ratchet immediately.
- [x] T032 [US1] Implement T017 in restaurant order, item, send, table, merge, held-sale and sale-detail routes. Apply [data-model.md §2](data-model.md#2-restaurant-order) to `restaurant_orders.order_type`, `restaurant_orders.table_id` and `restaurant_orders.sale_id`. Preserve company-screen restrictions and authorized kitchen progress. Refuse conflicting changes and unsplit fallback.
- [x] T033 [US1] Implement T018 in `src/lib/sales/tenders.ts`, `src/lib/validation/schemas/{sales,restaurant}.ts` and `src/lib/pos/profile-rules.ts`. Add strict exact split inputs and one operation-aware tender rule. Enforce cart and tender limits. Preserve applicable customer, card, balance, credit and advance admission.
- [x] T034 [US1] Integrate T019–T020 in both settlement routes and `src/lib/pos/restaurant-bill.ts`. Reuse T101's ordinary credit admission and locking. Preserve unlimited eligibility without a configured limit. Record only the selected invoice's receivable and derive settlement from original invoice association.
- [x] T035 [US1] Integrate T021 in `src/lib/pos/restaurant-bill-split.ts` and both financial writers. Reuse T102's corrected [data-model.md §12](data-model.md#d2-loyalty) behaviour. Preserve exact coefficients, ordinary floor rounding without a minimum or pre-tip cap, point revalidation, invoice-linked movements and tier updates.
- [x] T036 [US1] Implement T022 in the split route, restaurant validation, `restaurant-bill.ts`, `src/lib/idempotency/server.ts` and `src/lib/utils/activity-log.ts`. Apply [data-model.md §§2–3](data-model.md#3-bill-parts) to `restaurant_orders.updated_at`, `restaurant_bill_parts.pending_attempt_key` and `restaurant_bill_parts.pending_attempt`. Apply [data-model.md §5](data-model.md#payment-attribution-and-terminal-identity) to `payments.terminal_id`, `payments.terminal_business_date`, `payments.reference` and `payments.method`. Implement immutable `protect_payment`, revision-based `record_terminal_evidence` and `resolve_terminal_payment`, complete compensation evidence, protected release and original-key recovery. Store and replace `restaurant_orders.split_allocation_digest` at confirmation; validate the confirmed `allocationDigest` (never `previewDigest`) at terminal preparation and later settlement. Apply the key-ownership rule from [contracts/settlement-and-returns.md](contracts/settlement-and-returns.md) §5: the attempt is the authority; the idempotency helper is unchanged.
- [x] T037 [US1] Integrate T023–T026 and T033–T036 in both financial writers and planned restaurant services. Resolve replay before mutable checks. Preserve customer and gift-card ordering. Reserve `INV` before triggered kitchen writes. Establish usage ownership before inventory. Roll back completely. Publish after commit.
- [x] T038 [US1] Implement selected-part issuance in `src/app/api/sales/route.ts` and `src/app/api/restaurant-orders/[id]/route.ts`. Apply [data-model.md §§2 and 5](data-model.md#5-financial-ancestry-and-snapshots) to `restaurant_orders.sale_id`, `sales.restaurant_order_id`, `sales.restaurant_bill_part_id`, `sales.is_return`, `sales.branch_id`, `sales.restaurant_part_no`, `sales.restaurant_part_count`, `sales.restaurant_part_mode`, `sale_items.sale_id`, `sale_items.restaurant_order_item_id`, `sale_items.restaurant_bill_part_line_id`, `sale_items.restaurant_bill_part_id`, `sale_items.restaurant_order_id` and `sale_items.restaurant_branch_id`. Preserve `sale.create`, unsplit fingerprints and B9. Verify protected attempts and issue one original sale per part. Support operational close and exact response projections.
- [x] T039 [US1] Implement T024 in `restaurant-kitchen.ts`, `restaurant-bill.ts` and the Orders route. Apply [data-model.md §2](data-model.md#2-restaurant-order) to `restaurant_orders.split_automatic_batch_id`, `restaurant_orders.sale_id`, `restaurant_orders.table_id` and `restaurant_orders.updated_at`. Submit outstanding work once, preserve intermediate visibility, verify all invoices, apply departure, consume recipes and release the matching table once.
- [x] T040 [US1] Implement T025–T026 in both financial writers, `src/lib/inventory/serial-numbers.ts` and `src/lib/accounting/auto-post.ts`. Apply [data-model.md §10](data-model.md#10-quantity-inventory-and-cost) to `restaurant_bill_part_lines.allocated_cost`, `restaurant_bill_part_lines.posting_quantity`, `sale_items.restaurant_allocated_cost`, `sale_items.serial_number_ids`, `sales.restaurant_receipt_evidence`, `warehouse_stock.current_stock`, `warehouse_stock.reserved_stock` and `item_serial_numbers.status`. Freeze cost. Reserve indivisible sources on first affected settlement. Integrate owner-aware checks with competing ordinary issuance. Consume assigned units once. Use `postIfEnabled` for required vouchers and cost-only effects. Classify only by `items.trackStock` and `items.trackSerialNumbers` per [data-model.md](data-model.md) inventory ticks; never by `items.isWeighable` or `items.unit`. Assert all three classes and both prohibitions.
- [x] T041 [US1] Implement T027 in `src/app/api/sales/[id]/route.ts`, `src/lib/sales/payment-order.ts` and `src/app/c/[slug]/pos/page.tsx`. Apply [data-model.md §5](data-model.md#original-sales) to `sales.restaurant_receipt_evidence`, `sales.restaurant_part_no`, `sales.restaurant_part_count` and `sales.restaurant_part_mode`. Preserve authorized issue-time facts, tender order, receivable and change. Reuse `printReceiptForSale`.
- [x] T042 [US1] Create `src/components/pos/BillSplitPanel.tsx` after T028. Build source selection, movement, numbered parts, original table and order, complete preview and confirmation with ui-sdk. Convert touched `CartPanel.tsx` controls. Add paired restaurant, POS and error translations.
- [x] T043 [US1] Implement payment controls in `src/components/pos/{POSPaymentModal,PendingAttemptDialog}.tsx`, `src/components/pos/types.ts` and `src/lib/pos/checkout-intent.ts`. Preserve eligible credit, exact values, ordered tenders, terminal preparation and pending states. Add paired `posCheckout` translations.
- [ ] T044 [US1] Integrate T029 in POS and Orders pages, `src/components/restaurant/OrderDetailDrawer.tsx` and `src/components/pos/TableSelector.tsx`. Share the panel and payment controls. Call `runPostSaleSteps` only after the last invoice. Run T7 and ordinary checkout comparisons.

**Checkpoint**. Item allocation, both initial settlement writers, shared tender capabilities, receivable creation, protected settlement and linked completion pass. Actual later-payment endpoint integration belongs to US5 T071–T078. This is an internal milestone only.

## Phase 4: User Story 2 — Equal division (P1)

**Independent test**. Divide KWD 10.000 among three guests and settle in reverse order.

### Mandatory failing tests

- [x] T045 [P] [US2] Extend `src/lib/pos/__tests__/restaurant-bill-split.test.ts`. Run the 30-case indivisible acceptance sample across counts 2–10 and six currencies. Separately test all 45 nonzero remainder pairs and zero-remainder controls. Cover repeated cursor wraps, three one-unit contributions, separate discount distribution, mixed tax, original tips, AED 10.00, KWD 0.002 and KWD 0.003.
- [x] T046 [P] [US2] Create `src/app/api/__tests__/restaurant-bill-split-equal.pglite.test.ts`. Test exact fractions, reverse payment, frozen cost, `0.333/0.333/0.334`, indivisible `0/0/1`, first zero-tick settlement reservation, competing sequential issuance, serial ownership, rollback and physical-first settlement. Test 50/51 parts, 2,000/2,001 lines, 200/201 sources and 128/129 digits. Extend the K2 suite after T026 with competing ordinary and split issuance of the last unit and serial.
- [x] T047 [P] [US2] Extend `BillSplitPanel.test.tsx` and the browser workflow. Verify equal counts, exact shares, original quantity context, bound errors, reverse payment, reopening and receipts.

### Implementation

- [x] T048 [US2] Implement [data-model.md §9](data-model.md#9-equal-allocation) in `src/lib/pos/restaurant-bill-split.ts`. Use the continuous cursor, separate discount allocation and reconstructed gross. Apply [data-model.md §4](data-model.md#4-bill-part-lines) to `restaurant_bill_part_lines.quantity_numerator`, `restaurant_bill_part_lines.quantity_denominator` and `restaurant_bill_part_lines.gross_amount`.
- [x] T049 [US2] Extend restaurant and sales validation, the split route, `restaurant-bill.ts` and both writers after T046 and T048. Apply [data-model.md §10](data-model.md#10-quantity-inventory-and-cost) to `restaurant_bill_part_lines.posting_quantity`, `restaurant_bill_part_lines.allocated_cost`, `warehouse_stock.current_stock`, `warehouse_stock.reserved_stock`, `item_serial_numbers.status`, `sale_items.serial_number_ids` and `sales.restaurant_receipt_evidence`. Bind exact fractions and posting evidence to preview and settlement. Preserve zero-tick lines and reservation ownership. Verify competing issuance fails when reservation wins.
- [ ] T050 [US2] Implement T047 in `src/components/pos/{BillSplitPanel,POSPaymentModal}.tsx`, `OrderDetailDrawer.tsx` and paired translations. Show exact shares, targets and actionable limit errors. Run both settlement directions.

**Checkpoint**. Equal division conserves components, exact quantities, posting ticks and costs. Indivisible issuance is protected from the first affected settlement.

## Phase 5: User Story 3 — Financial components (P1)

**Independent test**. Reconcile the KWD 9.950 example with an extra KWD 0.100 tip and optional KWD 0.200 loyalty reduction.

### Mandatory failing tests

- [x] T051 [P] [US3] Extend `restaurant-bill-split.test.ts` with 30 item cases and the combined 60-bill matrix. Test shared quantities, original eligible discounts, ties, saturation, exemptions, mixed taxes, zero weights and both tip fallbacks. Add a conditional fixture for accepted service-charge and charge-tax evidence in both modes. Introduce no charge calculation.
- [x] T052 [P] [US3] Create `src/app/api/__tests__/restaurant-bill-split-components.pglite.test.ts`. Assert the worked original components, added tip, partial and complete FR-038 equations, exact loyalty, free lines, positive cost, zero confirmation and altered evidence through both writers.
- [x] T053 [P] [US3] Extend `split-payment.test.tsx`, `src/app/c/[slug]/pos/__tests__/receipt-i18n.test.tsx` and the browser workflow. Check separate tips, discount reasons, tax labels, zero settlement, translated redemption errors and saved receipt values.

### Implementation

- [x] T054 [US3] Implement T051 in `src/lib/pos/{restaurant-bill-split,restaurant-bill}.ts`. Apply [data-model.md §§3–4 and 6–9](data-model.md#8-item-allocation) to `restaurant_bill_parts.discount_amount`, `restaurant_bill_parts.tax_amount`, `restaurant_bill_parts.tax_breakdown`, `restaurant_bill_parts.tip_amount`, `restaurant_bill_part_lines.discount_amount`, `restaurant_bill_part_lines.tax_amount`, `restaurant_bill_part_lines.tax_breakdown`, `restaurant_bill_part_lines.gross_amount` and `restaurant_bill_part_lines.total`. Consume accepted `allocateDiscount` and tax results. Preserve capacity, eligibility, accepted charges and original-tip fallbacks.
- [x] T055 [US3] Implement T052 in both writers, `src/lib/validation/schemas/sales.ts` and `restaurant-bill.ts`. Apply [data-model.md §§5 and 12](data-model.md#12-settlement-credit-and-loyalty) to `restaurant_bill_parts.total`, `sales.restaurant_allocated_total`, `sales.restaurant_allocated_tip`, `sales.restaurant_added_tip` and `sales.restaurant_loyalty_reduction`. Require explicit zero settlement. Verify issued invoices plus issued loyalty plus unpaid allocations equal original payable plus issued added tips.
- [x] T056 [US3] Implement T053 in `BillSplitPanel.tsx`, `POSPaymentModal.tsx`, POS page and paired checkout and print translations. Show saved components, separate tips and zero confirmation. Run the complete 60-bill comparison.
  - 60-case comparison run 2026-12-17: npx jest src/lib/pos/__tests__/restaurant-bill-split.test.ts -t 'compares saved components' -> 60 passed (6 currencies x 5 part counts x 2 modes).

**Checkpoint**. Every original component reconciles across both modes and six currencies. Part-specific adjustments satisfy FR-038.

## Phase 6: User Story 4 — Editing and recovery (P1)

**Independent test**. Undo a split, replace it, settle one guest and redistribute remaining obligations on another device.

### Mandatory failing tests

- [x] T057 [P] [US4] Create `src/app/api/__tests__/restaurant-bill-split-edit.pglite.test.ts`. Package D owns this test and T064. Cover twenty replacements and undo operations, retained UUIDs, retired identities, available-number reuse, mode changes, digest, exact versions, audit rollback and restoration.
- [x] T058 [P] [US4] Create `src/lib/pos/__tests__/restaurant-bill-split-residual.test.ts`. Test inherited fractions, repeated redistribution, remaining ticks, reservations, saved cost, sparse numbering, included-tax reconstruction and rational overflow. Reproduce [data-model.md §11](data-model.md#11-editing-and-q4-redistribution)'s twelve-unit example.
- [x] T059 [P] [US4] Create `src/app/api/__tests__/restaurant-bill-split-redistribute.pglite.test.ts`. Require all three permissions for Q4 previews and mutations. Verify merge, direct single-part redistribution, `remaining` mode, fresh identities, available numbers, retained issued rows, distinct digests, scopes and separate audits. Verify KWD 6.666 becomes two KWD 3.333 parts.
- [x] T060 [P] [US4] Create `src/app/api/__tests__/restaurant-bill-split-recovery.pglite.test.ts`. Cover authorized projections, zero-value outstanding parts, all split states, protected versions, stale revisions, manager evidence, atomic compensation, duplicate decisions, closed-opening reconciliation and replay after authorization, opening, inventory and balance changes.
- [x] T061 [US4] Extend the K2 suite after T026 and T046. Race settlement against replacement, undo, eligible cancellation, Q4 and protection. Race evidence and resolution commands. Require one accepted outcome per exclusive resource. A settlement winner creates one invoice. An edit, undo, permitted cancellation, preparation, evidence-only review, decline or compensation winner creates zero financial effects. Verify the loser cannot overwrite, charge or consume stock.
- [x] T062 [P] [US4] Extend `src/lib/pos/__tests__/checkout-intent.test.ts`, planned `RunningBillsModal.test.tsx` and `BillSplitPanel.test.tsx`. Cover restored payloads, unknown outcomes, manager compensation, permission-based actions, direct redistribution, sparse numbering and completion-only recovery.
- [ ] T063 [P] [US4] Create `src/app/api/__tests__/restaurant-bill-split-realtime.pglite.test.ts` and extend the browser workflow. Test scoped events, rollback silence, duplicate and lost notifications, twenty competing or interrupted operations and ten connectivity interruptions. Measure 2-second connected kitchen and table visibility, 20-second recovery and applicable 60-second late commits. Preserve offline conflicts.

### Implementation

- [x] T064 [US4] Implement T057 in `restaurant-bill.ts`, the split route and restaurant schema. Apply [data-model.md §§2–3 and 11](data-model.md#11-editing-and-q4-redistribution) to `restaurant_orders.updated_at`, `restaurant_orders.split_mode`, `restaurant_orders.split_currency`, `restaurant_bill_parts.id` and `restaurant_bill_parts.part_no`. Require both ordinary permissions, fresh replacement and exact versions. Implement `restaurant.split.undo`. Preserve original history.
- [x] T065 [US4] Implement T058 in `restaurant-bill-split.ts`. Apply [data-model.md §11](data-model.md#11-editing-and-q4-redistribution) to `restaurant_bill_part_lines.quantity_numerator`, `restaurant_bill_part_lines.quantity_denominator`, `restaurant_bill_part_lines.posting_quantity`, `restaurant_bill_part_lines.allocated_cost`, `restaurant_bill_part_lines.tax_amount` and `restaurant_bill_part_lines.tax_breakdown`. Repartition unpaid components only. Preserve reservations, issued evidence and source-specific residual tax fallback.
- [x] T066 [US4] Implement T059 after T064–T065 in the split route, `restaurant-bill.ts`, restaurant schema and `src/lib/utils/activity-log.ts`. Apply [data-model.md §§2–3 and 11](data-model.md#11-editing-and-q4-redistribution) to `restaurant_orders.updated_at`, `restaurant_orders.split_mode`, `restaurant_bill_parts.id`, `restaurant_bill_parts.part_no` and `restaurant_bill_parts.mode`. Require all three permissions. Add `merge_unpaid` and `resplit_unpaid` with separate scopes, fresh UUIDs, deterministic numbers, retained issued rows and independent audit.
- [x] T067 [US4] Implement T060–T061 in restaurant list, detail and split routes, `restaurant-bill.ts`, idempotency and checkout-intent helpers. Apply [data-model.md §3](data-model.md#protected-intent) to `restaurant_bill_parts.pending_attempt_key`, `restaurant_bill_parts.pending_attempt` and [data-model.md §2](data-model.md#2-restaurant-order) to `restaurant_orders.updated_at`. Recover accepted results before mutable checks. Preserve revisioned evidence, terminal compensation and reviewed M1 activity. Keep submitted figures immutable. Apply the same key-ownership rule to manager finalization and recovery.
- [ ] T068 [US4] Implement T063 in `src/lib/effects/scope.ts`, `src/lib/websocket/{broadcast,events,server}.ts`, `src/hooks/useRealtimeData.ts` and both writers. Publish authorized committed identities. Preserve 15-second reconciliation, full reload within 60 seconds, departed-batch observation and offline conflict evidence. Meet measured visibility targets.
- [x] T069 [US4] Implement T062 in `src/components/pos/{BillSplitPanel,RunningBillsModal,TableSelector}.tsx`, Orders drawer and page, and paired restaurant translations. Show original, issued and outstanding amounts. Support authorized replacement, undo, merge and direct redistribution with historical numbering.
- [x] T070 [US4] Implement recovery in POS and Orders pages, `PendingAttemptDialog.tsx`, `POSPaymentModal.tsx` and paired translations. Distinguish stale, protected, uncertain, declined, compensated, awaiting-completion and completed states. Block disconnected operations and receipts. Require original attempt recovery before new collection.

**Checkpoint**. Issued evidence remains immutable. Both Q4 operations, protected recovery, compensation and authorized live updates pass.

## Phase 7: User Story 5 — Shift reconciliation (P1)

**Independent test**. Reconcile KWD 20.000 opening cash with mixed tender, change, later collections and refunds.

### Independent tests

- [x] T071 [P] [US5] Create `src/app/api/__tests__/split-payment-later.pglite.test.ts`. Verify T103's corrected collecting-opening behaviour through the split endpoint. Add failing route-integration cases for invoice-derived ancestry, completed orders, table reuse, exact reviewed outstanding, stale invoice refusal, eligible cash, protected card and KNET, bank transfer, balance-backed `creditAmount`, unsupported methods, loyalty, extra tips, replay, advances and rollback. Verify unchanged restaurant settlement. T018 owns shared capability assertions. Test that the provider settlement path marks a payment `needs_review` on a part invoice with an uncertain terminal attempt.
- [x] T072 [P] [US5] Create `src/app/api/__tests__/restaurant-bill-split-shift.pglite.test.ts` and extend `src/lib/utils/__tests__/shift-drawer.test.ts`. Run twenty shift cases covering change, advances, gift cards, store credit, receivables, later collections, voids, negative rows, refund fallback, historical null pointers, explicit unassigned receipts, B8 and late activity.
- [x] T073 [US5] Extend the K2 suite after T061. Race initial cash settlement and later cash collection against opening closure. Verify opening-first serialization. A closure winner prevents new ordinary cash effects. A payment winner records the collection once before an eligible close. Preserve protection for unresolved work. After T075, race a provider settlement against a terminal approval on the same part invoice: exactly one is applied.
- [x] T074 [P] [US5] Create `src/components/pos/__tests__/split-payment-shift.test.tsx` and extend the browser workflow. Compare shift detail, `ShiftCloseModal`, submitted closing and sales history. Test invoice collection after completion, zero-value outstanding parts, B8, collecting openings and separate late activity.

### Implementation

- [x] T075 [US5] Implement T071 in `src/app/api/sales/[id]/payments/route.ts`, `src/lib/validation/schemas/sales.ts`, `src/lib/sales/tenders.ts`, the split preparation route and `src/lib/sales/outstanding.ts`. Apply [data-model.md §5](data-model.md#payment-attribution-and-terminal-identity) to `payments.sale_id`, `payments.branch_id`, `payments.method`, `payments.reference`, `payments.pos_opening_entry_id`, `payments.split_collection_unassigned`, `payments.terminal_id` and `payments.terminal_business_date`. Apply [data-model.md §5](data-model.md#original-sales) to `sales.restaurant_bill_part_id`, `sales.restaurant_order_id`, `sales.is_return` and `sales.branch_id`. Preserve `payment.create`. Derive the part from the invoice, validate locked outstanding and permit completed orders. Reuse merged attribution, protection and shared posting. Include the provider settlement path (`src/lib/payments/gateways/tenant-sale-payment.ts`) in the protected-invoice conflict rule and its concurrency test.
- [x] T076 [US5] Implement T072–T073 in `src/lib/pos/{open-shift,shift-drawer-cash}.ts` and `src/lib/utils/pos-calculations.ts`. Apply [data-model.md §5](data-model.md#payment-attribution-and-terminal-identity) to `payments.pos_opening_entry_id`, `payments.split_collection_unassigned`, `payments.method`, `payments.sale_id` and `payments.branch_id`. Reuse `loadShiftDrawerEntry`, `computeShiftDrawerSummary` and `computeShiftKeptByMethod`. Preserve historical fallback, explicit unassigned evidence and mandatory open cash shifts.
- [x] T077 [US5] Integrate T072–T073 in `src/app/api/pos-opening-entries/[id]/route.ts`, its close route and `src/app/api/pos-daily-summary/route.ts`. Apply B8 to one original bill. Keep zero-value obligations visible. Preserve cutoffs, block known unresolved work and show approved late activity separately.
- [ ] T078 [US5] Implement T074 in `src/components/pos/{ShiftCloseModal,PaymentMethodReconciliationTable}.tsx`, POS daily summary, sales page and paired translations. Preserve exact per-method amounts and eligible later collection controls. Rerun T018, T020 and the complete later-payment route suite.

**Checkpoint**. Later collections now pass through the actual invoice endpoint, including completed orders. Shift detail and close agree with actual retained money.

## Phase 8: User Story 6 — Receipts, returns and reporting (P2)

**Independent test**. Reprint after table reuse. Process an invoice-specific return. Compare exact entitlement, inventory, drawer, financial history and operational counts.

### Mandatory failing tests

- [x] T079 [P] [US6] Extend `src/lib/sales/__tests__/return-amount-quantity.test.ts` and `split-payment-loyalty.test.ts`. Cover rational claims, two gross fils and one discount fils, thirds, taxes, cumulative loyalty reductions, final tips, zero increments, posting ticks and cost. Verify inherited earned-point reversal through split returns.
- [x] T080 [P] [US6] Create `src/app/api/__tests__/restaurant-bill-split-returns.pglite.test.ts`. Exercise twenty partial, repeated, full and exact-share returns. Test mutually exclusive negative ordinary and positive rational variants, invalid signs, unrelated claims, receivables, later payments, store credit, tender limits, explicit and derived cash, missing or insufficient drawers, and zero-tick reservation preservation.
- [x] T081 [US6] Extend the K2 suite after T073. Race simultaneous remaining-entitlement claims, physical restoration and cash refunds against opening closure. Verify winner-specific quantity, tender, drawer, cost, reservation and stock outcomes.
- [x] T082 [P] [US6] Extend the split sale-detail and receipt-i18n tests. Cover thirty original receipts and thirty reprints, historical numbering, menu and table changes, fractions, zero ticks, gross tender order, later payments, authorized details, change, COPY, escaping, captured locale and paper formats.
- [x] T083 [P] [US6] Create `src/app/api/__tests__/restaurant-bill-split-reporting.pglite.test.ts`. Prepare twenty original orders and sixty invoices with multiple tenders, returns, tips, loyalty, receivables, advances and different periods. Verify both FR-038 equations, independent aggregates, exact quantities, branch scope, unassigned collections, receipt links and refund rows and counts.
- [x] T084 [P] [US6] Extend `src/app/c/[slug]/pos/__tests__/cart-quantity-return.test.tsx` and the browser workflow. Cover invoice lookup, reprint, exact quantity selection, remaining tender limits, zero-tick shares, linked history and responsive reports.

### Implementation

- [x] T085 [US6] Implement T079 in `src/lib/sales/{return-amount,refund-consumption}.ts` and `src/lib/pos/restaurant-bill-split.ts`. Apply [data-model.md §13](data-model.md#13-partial-and-final-returns) to `sale_items.restaurant_allocated_cost`, `sale_items.restaurant_return_quantity_numerator`, `sale_items.restaurant_return_quantity_denominator` and `sale_items.quantity`. Calculate monotone contributions, reconstructed gross, loyalty, final tips, cumulative earned-point reversal, finite ticks and saved cost.
- [x] T086 [US6] Implement T080–T081 in `src/app/api/sales/route.ts`, sales validation and `src/lib/sales/{tenders,refund-consumption,return-replay}.ts`. Apply [data-model.md §5](data-model.md#sale-items) to `sales.return_against`, `sales.branch_id`, `sales.is_return`, `sale_items.sale_id`, `sale_items.original_sale_item_id`, `sale_items.restaurant_order_item_id`, `sale_items.restaurant_bill_part_line_id`, `sale_items.restaurant_bill_part_id`, `sale_items.restaurant_order_id`, `sale_items.restaurant_branch_id`, `sale_items.restaurant_return_quantity_numerator`, `sale_items.restaurant_return_quantity_denominator`, `sale_items.quantity` and `sale_items.restaurant_allocated_cost`. Normalize request signs. Preserve `sale.return`, original ancestry, opening-first ordering and `RTN` before triggered writes. Reuse refund channels, plans and prior consumption.
- [x] T087 [US6] Complete T080–T081 in sales and refund routes, `shift-drawer-cash.ts` and `auto-post.ts`. Apply [data-model.md §§10 and 13](data-model.md#13-partial-and-final-returns) to `sale_items.quantity`, `sale_items.restaurant_allocated_cost`, `sale_items.serial_number_ids`, `warehouse_stock.current_stock`, `warehouse_stock.reserved_stock` and `item_serial_numbers.status`. Require a previously locked readable drawer for positive cash. Restore only actual issued units. Persist financial links, balances, reversals, shared posting and audit. Qualify refund reads and joins.
- [x] T088 [US6] Implement T082 in sale detail, `src/lib/sales/payment-order.ts`, POS page and Orders drawer. Apply [data-model.md §5](data-model.md#original-sales) to `sales.restaurant_receipt_evidence`, `sales.restaurant_part_no`, `sales.restaurant_part_count`, `sales.restaurant_part_mode`, `sales.restaurant_allocated_total`, `sales.restaurant_allocated_tip`, `sales.restaurant_added_tip` and `sales.restaurant_loyalty_reduction`. Use `printReceiptForSale` and station 5.3 browser output. Preserve exact shares, checkout tender identity, COPY, escaping and supported sizes. Exclude internal inventory evidence.
- [x] T089 [US6] Implement T083 in `src/lib/reports/{sales,business-specific}.ts` and applicable table-turnover, sales-by-item, sales-summary and payment-collection routes. Preserve `getTableTurnover` operational counts. Aggregate invoices, tenders and returns separately. Sum rational financial quantities exactly. Reconcile issued amounts, outstanding allocations, added tips, loyalty, returns, advances and receivables by their own dates.
- [x] T090 [US6] Implement T084 in POS page, `src/components/pos/{ReturnLookupModal,CartPanel}.tsx`, `src/components/pos/types.ts`, sales list and detail, Orders drawer and applicable reporting screens. Preserve invoice-linked return selection and bidirectional history. Use ui-sdk and complete paired translations.

**Checkpoint**. Every issued part supports authorized printing and returns. Exact quantities, financial totals and original operational counts reconcile.

## Phase 9: Integrated verification and delivery

- [x] T091 Add integrated boundary and performance assertions to the bill-split browser workflow and `src/app/api/__tests__/restaurant-bill-split.pglite.test.ts`. Follow [quickstart §5](quickstart.md#5-item-split-and-confirmation). Exercise both maximum modes, boundary refusals and pre-expansion guards. Measure 100 requests per operation and mode after warm-up. Require preview at most 32 statements, 750 ms p95 and 128 MiB RSS increase. Require confirmation at most 48 statements, 1,500 ms p95 and 128 MiB. Require rejection at most 16 statements, 250 ms p95 and 32 MiB. Verify all eight language and viewport combinations.
- [ ] T092 Correct T091 failures in affected production paths and translations. Run [quickstart §§1–21](quickstart.md#1-prerequisites) against isolated fixtures. Run `npx playwright test --list --project=ui-workflows` and `npx playwright test --project=ui-workflows --grep "bill split"`. Record discovery, SC-001–015 evidence, performance samples, financial differences, ordinary checkout parity, posting counts and recovery outcomes.
- [ ] T093 Run `npx jest --ci --runInBand --runTestsByPath src/lib/pos/__tests__/restaurant-bill-split-concurrency.pg.test.ts` against verified disposable `TEST_PG_URL`. Confirm all T026, T046, T061, T073 and T081 races execute. Record independent connections, barriers, lock observations, winner-specific effects and loser recovery. Skipped execution supplies no evidence.
- [ ] T094 Recheck the PM-numbered migration, journal, `src/lib/db/schema.ts`, `src/lib/branches/scope-coverage.ts` and unchanged `src/lib/billing/delete-tenant.ts`. Verify numbering, journal order, populated upgrade, direct cascades, deferred checks and historical preservation. Prepare the PR's **Data change** statement.
- [ ] T095 Run `npx tsc --noEmit --incremental false -p .`, `npx eslint .`, `npm run validate:migrations` and `npx jest --ci`. Require zero TypeScript and ESLint errors and successful validation. Rerun load-sensitive failures independently by exact path. Record and disclose both results.
- [ ] T096 Conduct integrated heavy review under constitution 1.1.1 and `docs/pospay/PIPELINE.md`. Apply `clean-code-guard`, `test-guard`, `docs-guard` and `waleed-security-reviewer`. Use independent Codex sol read-only review for MiniMax implementation and a non-MiniMax debate. Use M4 review for Codex implementation. Record findings and dispositions.
- [ ] T097 For each accepted finding, add reproducing evidence before correction. Rerun affected tests, all four gates and applicable review checks. Preserve the three-round local limit unless the owner authorizes more.
- [ ] T098 Have the lead inspect the complete diff, commit station 5.1 and open one integrated heavy feature PR through `pospay`. Include prerequisite receipts, all six packages, final decisions, actual migration number, **Data change**, acceptance results, performance evidence, K2 execution, four gates, load-only disclosures and review dispositions. Exclude `.env*` and `graphify-out/`. Implementers never commit or push.
- [ ] T099 Have the PM request GitHub Codex review with `@codex review`. Resolve actionable findings with reproducing tests. Repeat affected package tests and all four gates. Verify CI and review disposition against the exact final PR head.
- [ ] T100 Have the PM verify migration order, decision compliance, package evidence and green CI before merging the single feature PR. Ops performs read-only container, migration, log, `/api/health` and `/login` checks. Record outcomes without unapproved production changes.

**Checkpoint**. All stories and packages pass together under the required migration, review and CI gates.

## Dependencies and execution order

| Phase | Depends on | Completion condition |
|---|---|---|
| 1 — Setup | Required merged external baseline | T001–T005 and T101–T104 pass |
| 2 — Foundation | Phase 1 | T006–T014 pass |
| 3 — US1 | Foundation | Initial item checkout, shared capabilities, receivables and completion pass |
| 4 — US2 | US1 interfaces | Equal allocation and first-share reservation pass |
| 5 — US3 | Both allocation modes | Component conservation and FR-038 pass |
| 6 — US4 | US1–US3 | Editing, redistribution, terminal recovery and realtime acceptance pass |
| 7 — US5 | US1 settlement and US4 protection | Later-payment endpoint, attribution, F3 and B8 pass |
| 8 — US6 | Earlier financial and operational evidence | Returns, receipts and reporting pass |
| 9 — Verification | All six stories and packages | T091–T100 complete |

### Implementation dependency graph

```text
Merged 5.0 and G1
Merged general payments fixes
Shared postIfEnabled on main
    |
T001–T005 and T101–T104
    |
T006–T014  Foundation
    |
T015–T029  US1 independent tests
    |
T030–T044  US1 initial settlement
    |
T045–T050  US2 equal allocation
    |
T051–T056  US3 financial components
    |
T057–T070  US4 editing and recovery
    |
T071–T078  US5 later collections and shifts
    |
T079–T090  US6 returns and reporting
    |
T091–T100  One integrated heavy PR
```

### Within each story

1. Verify inherited passing behaviour.
2. Write independent failing split-specific tests.
3. Implement calculations and validation.
4. Integrate transactional services.
5. Integrate user workflows.
6. Run focused tests and the independent scenario.
7. Preserve earlier passing tests and lead-controlled commits.

### Shared-file serialization

Serialize changes to schema, allocation helpers, restaurant services, financial routes, split route, validation, checkout intent, stock admission, POS and Orders screens, translations, the K2 suite and browser workflow.

Do not run implementation tasks concurrently when their actual merged file sets overlap.

## Parallel execution examples

- **US1**. T015–T029 may proceed independently where files differ. Coordinate shared fixtures and K2 resources. Begin each implementation only after corresponding test evidence.
- **US2**. Run T045–T047 on separate files. Complete T048 before T049. Integrate T050 after validation.
- **US3**. Run T051–T053 independently. Complete T054 before T055. Verify both modes in T056.
- **US4**. Run T057–T060 and T062–T063 independently where files differ. Serialize T061 with the K2 suite. T066 depends on T064 and T065.
- **US5**. Run T071, T072 and T074 independently. Serialize T073 with K2. Integrate T075 and T076 before T077 and T078.
- **US6**. Run T079, T080 and T082–T084 independently where files differ. Serialize T081 with K2. Complete T085 before T086–T087. Integrate T088–T089 before final presentation verification in T090.

## Package acceptance

| Package | Required evidence |
|---|---|
| A | Populated upgrade, RLS, scoped predicates, financial ancestry and tenant deletion |
| B | Sixty bills, six currencies, 45 remainder classes, rational quantities, bounded previews and residual conservation |
| C | Eligible tender matrix, inherited credit and loyalty parity, terminal preparation, compensation and recovery |
| D | Thirty settlement sequences, twenty replacement and undo operations, twenty kitchen configurations, ten failures, stock reservation, GL and completion |
| E | Twenty shifts, twenty returns, later collection after completion and twenty-order reporting rehearsal |
| F | Thirty receipts, thirty reprints, responsive combinations, live timing evidence and ten interruptions |

## Task summary

| Phase | Tasks | Count |
|---|---|---:|
| Setup | T001–T005, T101–T104 | 9 |
| Foundation | T006–T014 | 9 |
| US1 | T015–T044 | 30 |
| US2 | T045–T050 | 6 |
| US3 | T051–T056 | 6 |
| US4 | T057–T070 | 14 |
| US5 | T071–T078 | 8 |
| US6 | T079–T090 | 12 |
| Final verification | T091–T100 | 10 |
| **Total** | **T001–T104** | **104** |

## Coverage

| Requirement | Tasks |
|---|---|
| FR-001 | T016, T031, T042 |
| FR-002 | T015–T016, T030–T031, T045–T050 |
| FR-003 | T016–T017, T031–T032, T039 |
| FR-004 | T015, T028, T030, T042 |
| FR-005 | T015, T027, T030, T041 |
| FR-006 | T015–T016, T030–T031 |
| FR-007 | T045–T050, T082, T088–T089 |
| FR-008 | T016, T028, T031, T042, T047, T050 |
| FR-009 | T016, T031, T057, T064 |
| FR-010 | T006, T010, T031, T057–T059, T064–T066 |
| FR-011 | T016, T023, T031, T038, T052, T055 |
| FR-012 | T015, T030, T045, T048, T051–T055 |
| FR-013 | T002, T015, T030, T051–T055 |
| FR-014 | T015, T045, T051–T055 |
| FR-015 | T015, T030, T051, T054 |
| FR-016 | T015, T030, T051–T056 |
| FR-017 | T051–T055 |
| FR-018 | T045, T048, T051–T055, T058, T065 |
| FR-019 | T051, T054, T058, T065 |
| FR-020 | T030, T048, T051, T054 |
| FR-021 | T045–T050 |
| FR-022 | T045, T048, T051, T054 |
| FR-023 | T045–T050, T052–T056 |
| FR-024 | T046–T050, T057–T060, T064–T067 |
| FR-025 | T057, T062, T064, T069 |
| FR-026 | T057, T064 |
| FR-027 | T017, T032, T057, T064 |
| FR-028 | T017, T032, T058–T059, T065–T066, T069 |
| FR-029 | T019–T020, T023, T034, T038, T052, T055 |
| FR-030 | T016, T022–T023, T026, T031, T036–T038, T057, T061, T067, T071, T075 |
| FR-031 | T060, T062–T063, T067–T070 |
| FR-032 | T022, T036, T060–T063, T067–T070 |
| FR-033 | T006–T007, T012–T013, T023, T038, T041 |
| FR-034 | T016, T018, T023, T028–T029, T031, T033, T038, T043–T044 |
| FR-035 | T018–T023, T033–T038, T101–T102 |
| FR-036 | T019–T020, T034, T038, T071, T075, T101 |
| FR-037 | T018, T021, T025, T033–T035, T038, T079, T085–T087, T102 |
| FR-038 | T001, T052, T055–T056, T083, T089 |
| FR-039 | T018, T033, T038, T071, T075 |
| FR-040 | T022–T026, T036–T040, T060–T061, T067, T071, T075 |
| FR-041 | T017, T023, T029, T032, T038, T044 |
| FR-042 | T020, T023–T024, T038–T039, T060, T067, T069 |
| FR-043 | T024, T029, T039, T044, T060, T067, T070 |
| FR-044 | T024–T026, T039–T040, T046, T048–T049, T058, T065, T079–T081, T085–T087 |
| FR-045 | T016, T024, T031, T057, T064 |
| FR-046 | T024, T026, T037, T039 |
| FR-047 | T024, T039, T063, T068 |
| FR-048 | T024, T039, T044, T063, T068 |
| FR-049 | T024, T080, T082, T087–T088 |
| FR-050 | T003, T025, T040, T071–T077, T080–T081, T087, T104 |
| FR-051 | T071–T072, T075–T077, T080, T087, T103 |
| FR-052 | T072–T078, T103 |
| FR-053 | T072, T074, T077–T078 |
| FR-054 | T079–T080, T084–T087, T090 |
| FR-055 | T046, T079–T081, T085–T087 |
| FR-056 | T071–T072, T079–T081, T085–T087 |
| FR-057 | T017, T032, T080, T086–T087 |
| FR-058 | T083, T089–T090 |
| FR-059 | T027, T041, T060, T067, T082–T084, T088–T090 |
| FR-060 | T027, T041, T082, T088 |
| FR-061 | T027, T041, T047, T050, T082, T088 |
| FR-062 | T052–T056, T082, T088 |
| FR-063 | T005, T027, T041, T082, T088 |
| FR-064 | T016–T019, T022–T023, T031–T038, T059, T066, T080, T086 |
| FR-065 | T006–T014, T016–T019, T023, T027, T071, T080, T083, T094 |
| FR-066 | T007–T009, T014, T027, T060, T063, T067–T068, T080, T082–T083 |
| FR-067 | T016, T022–T024, T031, T036–T039, T059–T060, T066–T067, T075, T087 |
| FR-068 | T016, T057–T060, T064–T067 |
| FR-069 | T017, T032, T063, T068, T070 |
| FR-070 | T060, T062–T063, T067–T070 |
| FR-071 | T028–T029, T042–T044, T047, T050, T053, T056, T062, T069–T070, T074, T078, T082, T084, T088, T090–T092 |
| FR-072 | T005, T029, T047, T053, T063, T074, T084, T091–T092 |
| FR-073 | T028–T029, T042, T047, T062, T074, T084, T090–T092 |
| FR-074 | T005, T029, T053, T074, T082, T084, T088, T090–T092 |
| SC-001 | T015, T045, T051–T056, T092 |
| SC-002 | T045–T050, T092 |
| SC-003 | T015–T016, T030–T031, T051–T056, T092 |
| SC-004 | T057, T064, T069, T092 |
| SC-005 | T020, T023–T026, T029, T037–T044, T046, T052, T092 |
| SC-006 | T022–T026, T046, T060–T063, T067–T070, T073, T081, T092–T093 |
| SC-007 | T024, T026, T037, T039, T063, T068, T092–T093 |
| SC-008 | T071–T078, T080, T087, T092 |
| SC-009 | T079–T081, T085–T087, T090, T092–T093 |
| SC-010 | T027, T041, T082, T084, T088, T092 |
| SC-011 | T083, T089–T090, T092 |
| SC-012 | T004, T006–T009, T014, T016–T020, T022–T025, T027, T059–T063, T071–T072, T080, T082–T083, T091–T092 |
| SC-013 | T029, T047, T053, T062–T063, T074, T084, T091–T092 |
| SC-014 | T060, T062–T063, T067–T070, T092 |
| SC-015 | T004, T016, T018, T031, T033, T046, T049, T059, T066, T091–T092 |

## Delivery acceptance

All 74 functional requirements and 15 success criteria require evidence.

T001–T005 and T101–T104 establish the integration baseline. T094–T100 establish migration, verification, review and delivery evidence.

Keep all packages in one integrated heavy PR. The lead controls commits. The PM controls migration numbering and merge.
