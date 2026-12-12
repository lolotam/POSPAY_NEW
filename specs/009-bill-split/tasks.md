# Tasks: Restaurant bill split (station 5.1)

**IMPLEMENTATION GATE 1 — HOLD until station 5.0 is merged.** Revalidate the planned station 5.0 services, schema, commands, settlement writers, kitchen behaviour and recovery interfaces against the merged implementation before writing production code.

**IMPLEMENTATION GATE 2 — HOLD until shared `postIfEnabled` is on `main`.** Verify `src/lib/accounting/post-if-enabled.ts` and its actual contract. Reuse the shared helper throughout. Do not introduce a local posting rule.

**DECISION GATE — Owner confirmation pending.** Q1, Q4, Q5 and D1 use working default A below. Record final decisions, reconcile the specification and repeat analysis before implementation approval. Working defaults are provisional.

**Delivery — One integrated heavy PR.** Packages A–F have independent tests and review evidence. No intermediate release, temporary financial writer or feature flag.

**Input**: [spec.md](spec.md), [plan.md](plan.md), [research.md](research.md), [data-model.md](data-model.md), [contracts/bill-split.md](contracts/bill-split.md), [contracts/settlement-and-returns.md](contracts/settlement-and-returns.md) and [quickstart.md](quickstart.md).

**Authority**: [Constitution 1.1.0](../../.specify/memory/constitution.md), [PIPELINE.md](../../docs/pospay/PIPELINE.md) and the merged [station 5.0 contracts](../002-order-to-kitchen-integrity/contracts/).

## Decisions and expected-value changes

| Decision | Working rule | Tasks affected by a different answer |
|---|---|---|
| Q1 — Pending owner, A | Item and equal splits only. | T010–T012, T015–T016, T028–T031, T042, T045–T050, T057–T059, T062, T064–T066, T069, T082–T084, T088–T092. Remove unsupported modes and their expectations. Seat assignment requires separate scope and persistence review. |
| Q2 — PM, 2026-12-12, A | Preserve eligible header discounts. Allocate original tips proportionally. Guest-added tips belong only to their invoice. | T015, T030, T051–T056, T079, T085, T088–T089. |
| Q3 — PM, 2026-12-12, A | Equal payable remainder units go to the first numbered parts. | T045–T050, T058, T065. |
| Q4 — Pending owner, A | `manageSales` may merge every unpaid part and redistribute the remaining balance. A single unpaid part can be redistributed directly. | T006, T010–T012, T016–T017, T031–T032, T057–T059, T061–T062, T064–T066, T069, T082, T088, T091–T092. A freeze removes `remaining`, both redistribution commands, scopes, residual calculations, replacement numbering and controls. Replace positive cases with refusal and absence checks. Preserve issued snapshots, unpaid editing and audit. |
| Q5 — Pending owner, A | All eligible existing checkout tenders and reductions. Later collections use their narrower supported set. | T018–T023, T025, T028–T029, T033–T038, T040, T043–T044, T051–T056, T060–T063, T067, T070–T078, T080, T082–T090, T092. Update eligibility, refusal cases, financial fixtures, UI actions and expected postings together. |
| D1 — Pending owner with Q5, A | Named customer, positive configured credit limit, sufficient locked tenant-wide headroom. | T019–T020, T023, T034, T038, T043, T060, T071, T075, T092–T093. Change the debt admission expectations consistently. If on-account settlement is excluded, remove unused split admission behaviour and retain refusal tests. |
| D2 — PM, 2026-12-12, A | Preserve redemption minimum and pre-tip ceiling. Reject excess. Earn exactly and reverse cumulatively. | T021, T035, T051–T056, T079–T080, T085–T086. |

The PM has also confirmed split-specific later collection attribution and reuse of the shared accounting helper. The terminal protection design requires immutable preparation and verified recovery. Preserve these decisions when resolving the outstanding questions.

## Execution rules

- `[P]` identifies independent work on different files after its prerequisites pass. Serialize changes to shared writers, services, schemas, translations and test files.
- `[US1]` through `[US6]` map directly to the specification's user stories.
- All paths are relative to the repository root. `(new)` identifies a proposed station 5.1 file. `(5.0)` identifies a planned dependency whose actual merged path must be verified in T002.
- Tests are mandatory under constitution III. The independent test author writes and runs each listed failing test before its corresponding implementation. Record the revision, failing assertion and subsequent passing result. A missing import alone is insufficient evidence for an existing financial defect.
- Every tenant-data change requires a migrated `*.pglite.test.ts` suite beginning with `/** @jest-environment node */`. Exercise actual SQL through `createMigratedPglite` and `pgliteAsPool` from `src/lib/db/test-support/replay-migrations.ts`, under restricted roles, with tenants A and B and branches A1, A2, B1 and B2. Include positive, concealed, cross-tenant, cross-branch and unrelated same-branch cases.
- K2 permits `*.pg.test.ts` only for the genuine independent-connection races listed below, using disposable local PostgreSQL and explicit transaction barriers. Ordinary persistence, replay, authorization and stale-version tests remain on PGlite.
- K1 requires exact decimal strings at boundaries, `bigint` minor units for monetary calculations, half-up rounding per original line and scale 3 storage. KWD, BHD and OMR use three minor-unit decimals. SAR, AED and QAR use two.
- Every applicable financial test verifies original and resulting balances, invoice counts, payment identities, stock, allocated cost, drawer movements and vouchers. Financial failures must leave no partial result.
- All changed screens use ui-sdk where supported, preserving existing props and exports. Apply paired Arabic and English translations, Latin digits, Gregorian dates and tenant display, clock and time-zone preferences.
- All responsive checks cover Arabic RTL and English LTR at 390, 820, 1024 and 1440 px. Require no horizontal page scrolling, targets of at least 44 × 44 px below 1024 px and complete internally scrolling phone tables with 12 px cells and 11 px headers. Never replace tables with cards.
- Preserve existing accepted financial components when present. Do not introduce service-charge calculation, seat assignment, offline split functionality or general payments fixes.
- Use independent package test authorship under `docs/pospay/PIPELINE.md`. MiniMax implements, Gemini hydrogen writes its tests, and the lead owns briefs, verification, review disposition and commits.

## Internal work packages

| Package | Scope | Primary tasks | Independent evidence |
|---|---|---|---|
| A | Schema and isolation | T006–T014 | Migration replay, ancestry, RLS, upgrade, deletion and branch coverage. |
| B | Exact allocation | T015–T016, T030–T031, T045–T056, T058–T059, T065–T066 | Six currencies, quantity and component conservation, limits, preview digest and repeated redistribution. |
| C | Financial admission | T018–T022, T033–T036, T060–T061, T067 | Tender eligibility, credit race, loyalty, terminal protection and authorized replay. |
| D | Settlement | T017, T023–T026, T032, T037–T040, T064, T068 | Both payment entry points, counter ordering, kitchen rollback, inventory, GL and completion. |
| E | Returns and reconciliation | T071–T077, T079–T081, T083, T085–T087, T089 | Later collections, F3, B8, exact returns, refund ceilings and reporting. |
| F | User workflow | T027–T029, T041–T044, T047, T050, T053, T056, T062–T063, T069–T070, T074, T078, T082, T084, T088, T090 | POS, Orders, receipts, recovery, responsive layouts and connectivity. |

---

## Phase 1: Setup

**Purpose**: Confirm the integration base, resolve decision conflicts and prepare independent verification.

- [ ] T001 Record final owner answers and dated PM decisions in `specs/009-bill-split/spec.md`. Reconcile Q1 scope, Q4 with the freeze assumption, FR-038 with additional tips, Q5 checkout versus later collection eligibility, D1, D2, terminal protection and shift attribution. Update `specs/009-bill-split/plan.md`, `data-model.md`, both contracts and `quickstart.md` consistently. Resolve the planning hold through `/speckit-analyze`.
- [ ] T002 Verify merged station 5.0 against `specs/002-order-to-kitchen-integrity/plan.md`, `tasks.md` and `contracts/restaurant-orders.md`, `contracts/kitchen.md`, `contracts/settlement-and-reporting.md`. Confirm actual `src/lib/pos/restaurant-bill.ts` (5.0), `src/lib/pos/restaurant-kitchen.ts` (5.0), `src/app/api/restaurant-orders/[id]/send/route.ts` (5.0), `src/components/pos/RunningBillsModal.tsx` (5.0), `allocateDiscount`, exact tax output, version precision, sale snapshots, original-sale indexes, automatic batch handling, running bills and FR-035a release. Reconcile path or interface differences before implementation.
- [ ] T003 Confirm `src/lib/accounting/post-if-enabled.ts` is on `main` and inspect `src/lib/accounting/auto-post.ts`, `src/app/api/sales/route.ts`, `src/app/api/restaurant-orders/[id]/route.ts`, `src/lib/pos/open-shift.ts` and `src/lib/db/document-number.ts`. Verify merged B9, tracked-product and GL parity, linked-tip recovery, B8 and the agreed shared financial lock order in [data-model.md §14](data-model.md#14-lifecycle-and-transaction-boundaries). Identify the actual debt-increasing connected writers. Hold integration while any required dependency remains unavailable.
- [ ] T004 [P] Prepare synthetic fixtures following `specs/009-bill-split/quickstart.md` §§1–4 and `src/lib/db/test-support/replay-migrations.ts`. Include two tenants, four branches, independently scoped staff and openings, six currencies, tracked, serial and recipe products, separate no-shift/no-profile deletion fixtures, terminal reports and enabled/disabled GL configurations. Record the baseline financial evidence and verify disposable local targets without exposing connection strings.
- [ ] T005 [P] Read `.agents/skills/ui-sdk/SKILL.md`, `node_modules/@ui-sdk/react/docs/llms.txt`, applicable headings in `node_modules/@ui-sdk/react/docs/core.md`, `node_modules/@ui-sdk/react/docs/rendering.md` and `docs/pospay/DESIGN_SYSTEM.md`. Inspect `playwright.config.ts`, `e2e/tests/ui-workflows/ui-helpers.ts`, `specs/004-kitchen-ticket-printing/contracts/documents.md` and `specs/006-offline-pos/contracts/settlement-and-kitchen.md`. Confirm the two-digit workflow filename is available and identify the merged receipt and offline conflict integration points.

**Checkpoint**: Product decisions, merged prerequisites, lock ordering, test ownership and local verification targets are confirmed.

---

## Phase 2: Foundational — Package A

**Purpose**: Establish durable allocation ownership, financial ancestry and tenant isolation before any story implementation.

### Mandatory failing tests

- [ ] T006 [P] Create `src/lib/db/__tests__/restaurant-bill-split-migration.pglite.test.ts` (new). Test populated predecessor upgrade, transaction rollback on contradictory ancestry and injected SQL failure, nullable historical extensions, unchanged unsplit invoices and payment attribution, schema constraints, mode restrictions, pending-field pairing, active-attempt uniqueness, original-sale uniqueness and rejection of conflicting financial associations.
- [ ] T007 [P] Create `src/lib/db/__tests__/restaurant-bill-split-ancestry.pglite.test.ts` (new). Reject cross-tenant, same-tenant cross-branch and same-branch unrelated orders, parts, source lines, invoices, original sale items, return links, payments, refunds, automatic batches and later parent repointing. Exercise deferred checks, duplicate original lines, invalid rational quantities, terminal reference uniqueness and ordinary deletion protection.
- [ ] T008 [P] Create `src/lib/billing/__tests__/delete-tenant-restaurant-bill-split.pglite.test.ts` (new). Populate every new table for both tenants, including unpaid and issued allocations, linked financial and kitchen evidence. Execute unchanged `cascadeDeleteTenant` on the supported no-shift/no-profile company. Require complete deletion for A and unchanged operational and financial evidence for B. Exercise opening-linked records separately.
- [ ] T009 [P] Extend `src/__tests__/branch-scope-ratchet.test.ts`, `src/__tests__/branch-writers-ratchet.test.ts` and `src/app/api/__tests__/branch-scope-child-writes.pglite.test.ts`. Require scoped registration of both tables, split handlers, moved financial writes and the bounded customer exposure read. Add restricted-role RLS and explicit predicate assertions to `src/lib/branches/__tests__/scope-rls-operational.pglite.test.ts`. Preserve existing coverage floors.

### Implementation

- [ ] T010 Implement the order and part definitions in `src/lib/db/schema.ts` after T006–T009. Apply [data-model.md §2](data-model.md#2-restaurant-order) to `restaurant_orders.split_mode`, `restaurant_orders.split_currency`, `restaurant_orders.split_automatic_batch_id`, `restaurant_orders.sale_id`, `restaurant_orders.updated_at` and `restaurant_orders.table_id`. Apply [data-model.md §3](data-model.md#3-bill-parts) to `restaurant_bill_parts.id`, `restaurant_bill_parts.tenant_id`, `restaurant_bill_parts.branch_id`, `restaurant_bill_parts.order_id`, `restaurant_bill_parts.part_no`, `restaurant_bill_parts.mode`, `restaurant_bill_parts.subtotal`, `restaurant_bill_parts.discount_amount`, `restaurant_bill_parts.tax_amount`, `restaurant_bill_parts.tax_breakdown`, `restaurant_bill_parts.tip_amount`, `restaurant_bill_parts.total`, `restaurant_bill_parts.pending_attempt_key`, `restaurant_bill_parts.pending_attempt`, `restaurant_bill_parts.created_by` and `restaurant_bill_parts.created_at`. Include the scoped indexes, original order ownership and single active protection constraint.
- [ ] T011 Implement allocation lines in `src/lib/db/schema.ts` after T006–T007. Apply [data-model.md §4](data-model.md#4-bill-part-lines) to `restaurant_bill_part_lines.id`, `restaurant_bill_part_lines.tenant_id`, `restaurant_bill_part_lines.branch_id`, `restaurant_bill_part_lines.order_id`, `restaurant_bill_part_lines.part_id`, `restaurant_bill_part_lines.restaurant_order_item_id`, `restaurant_bill_part_lines.quantity_numerator`, `restaurant_bill_part_lines.quantity_denominator`, `restaurant_bill_part_lines.posting_quantity`, `restaurant_bill_part_lines.gross_amount`, `restaurant_bill_part_lines.discount_amount`, `restaurant_bill_part_lines.tax_amount`, `restaurant_bill_part_lines.tax_breakdown`, `restaurant_bill_part_lines.total` and `restaurant_bill_part_lines.allocated_cost`. Include unique source assignments, qualified ownership and exact quantity constraints.
- [ ] T012 Extend `src/lib/db/schema.ts` after T006–T007. Apply [data-model.md §5](data-model.md#5-financial-ancestry-and-snapshots) to `sales.restaurant_order_id`, `sales.restaurant_bill_part_id`, `sales.restaurant_part_no`, `sales.restaurant_part_count`, `sales.restaurant_part_mode`, `sales.restaurant_allocated_total`, `sales.restaurant_allocated_tip`, `sales.restaurant_added_tip`, `sales.restaurant_loyalty_reduction`, `sales.restaurant_receipt_evidence`, `sales.is_return`, `sales.return_against`, `sale_items.restaurant_bill_part_line_id`, `sale_items.restaurant_bill_part_id`, `sale_items.restaurant_order_id`, `sale_items.restaurant_branch_id`, `sale_items.restaurant_order_item_id`, `sale_items.original_sale_item_id`, `sale_items.restaurant_return_quantity_numerator`, `sale_items.restaurant_return_quantity_denominator`, `sale_items.restaurant_allocated_cost`, `sale_items.quantity`, `payments.split_collection_unassigned`, `payments.terminal_id`, `payments.terminal_business_date`, `payments.reference`, `payments.method`, `payments.pos_opening_entry_id`, `payments.sale_id`, `refunds.sale_id` and `refunds.original_sale_id`. Preserve the merged snapshots and separate unsplit and part-original uniqueness.
- [ ] T013 Create `drizzle/NNNN_restaurant_bill_split.sql` (new, **number assigned by the PM at PR time**) and update `drizzle/meta/_journal.json` after T010–T012. Follow [data-model.md §16](data-model.md#16-migration-and-lifecycle). Recheck the preceding migration and merged 5.0 constraints. Use the next contiguous number and strictly later `when`. Install composite keys, deferred ancestry and parent-change checks, indexes, terminal uniqueness, direct tenant cascades, qualified allocation cascades and deferred `NO ACTION` financial references. Enable and force tenant RLS with `USING` and `WITH CHECK`, restrictive `app_user` branch policies and minimum grants. Register storage accounting consistently with `src/lib/storage/table-modules.ts`. Preserve historical rows without backfill. No embedded `BEGIN` or `COMMIT`, edits to applied migrations or new statements in `src/lib/billing/delete-tenant.ts`.
- [ ] T014 Register scoped tables, handlers and insert ownership in `src/lib/branches/scope-coverage.ts`, `src/lib/branches/operations.ts` and `src/lib/branches/inserts.ts` after T009. Reuse `src/lib/db/tenant-context.ts`, `src/lib/db/with-auth-tenant.ts` and `src/lib/branches/scope.ts`. Require explicit tenant predicates, validated original branch ancestry and effective authority throughout. Run T006–T009 and `src/lib/db/__tests__/schema-catalog.pglite.test.ts`, `schema-indexes.pglite.test.ts` and `schema-nullability.pglite.test.ts` against the journaled migration.

**Checkpoint**: Package A passes independently. Populated migration replay, transactional rollback, financial ancestry, restrictive access and unchanged tenant deletion are verified. All stories depend on this checkpoint.

---

## Phase 3: User Story 1 — Split a table bill by item and pay separately (Priority: P1) MVP

**Goal**: Divide a saved dine-in bill into exact item allocations, collect any selected part from POS or Orders, issue separate invoices and preserve the original table and kitchen lifecycle.

**Independent test**: On T7, allocate the burger and one tea to part 1 for KWD 3.250 and the salad and two teas to part 2 for KWD 2.000. Pay part 2 first by card. Confirm that KWD 3.250 remains outstanding. Pay part 1 with KWD 1.000 cash and KWD 2.250 card. Verify two invoices, two independently printable receipts, one completed order, one kitchen history and unchanged ordinary mixed-tender checkout.

### Mandatory failing tests

- [ ] T015 [P] [US1] Create `src/lib/pos/__tests__/restaurant-bill-split.test.ts` (new). Test exact item coverage, stable source identities, permitted quantity precision, partial quantities, modifiers, notes, performer evidence, withdrawn and voided lines, duplicate and missing assignments, empty parts, free items, stable largest remainders, capped gross and discount allocation, finite posting ticks and cost conservation. Cover all six currencies and one remaining minor unit.
- [ ] T016 [P] [US1] Create `src/app/api/__tests__/restaurant-bill-split.pglite.test.ts` (new) against [contracts/bill-split.md](contracts/bill-split.md) §§1–6 and 10. Test eligible saved open and unpaid closed dine-in bills, table ownership, effective `manageRestaurantOrders` plus `createSales`, unsupported order types, strict request shapes, exact versions, pure preview, canonical digest, same-total component substitution, atomic confirmation and failed replacement. Verify no financial, inventory, kitchen or preview audit effects.
- [ ] T017 [P] [US1] Create `src/app/api/__tests__/restaurant-bill-split-guards.pglite.test.ts` (new). Exercise conflicting header, customer, price, discount, tip, item, cancellation, table reassignment, grouping, whole-bill checkout, Hold, Recall and direct invoice void actions. Verify required undo before underlying changes, frozen issued allocations, uninterrupted authorized kitchen preparation and refusal of protected mutations.
- [ ] T018 [P] [US1] Extend `src/lib/sales/__tests__/tenders.test.ts` and create `src/app/api/__tests__/split-payment-admission.pglite.test.ts` (new). Cover [contracts/settlement-and-returns.md](contracts/settlement-and-returns.md) §4 for POS, Orders and later collections. Test profile restrictions, exact mixed tenders, cash change, gift-card redemption, store-credit-only settlement, accepted receivables, advance-account validation, unsupported excess, prohibited change and missing coverage. Reproduce unsupported later tender acceptance before correction.
- [ ] T019 [P] [US1] Create `src/lib/sales/__tests__/split-payment-credit.pglite.test.ts` (new). With KWD 10.000 limit and outstanding debt of KWD 3.000 in A1 and KWD 4.000 in A2, accept KWD 3.000 and refuse KWD 3.001. Reject missing, zero and negative limits. Include stale headers, direct payments, payment-entry and journal allocations, receivable-reducing returns, voids, store credit, active reservations when present and scope restoration without foreign invoice disclosure.
- [ ] T020 [US1] Create `src/lib/pos/__tests__/restaurant-bill-split-concurrency.pg.test.ts` (new) following `src/lib/pos/__tests__/shift-cash-concurrency.pg.test.ts`. Under K2, race two KWD 2.000 on-account obligations on different orders against KWD 3.000 headroom. Repeat against an applicable ordinary connected credit writer. Assert exclusive customer blocking, reread of committed exposure and at most one accepted obligation.
- [ ] T021 [P] [US1] Create `src/lib/sales/__tests__/split-payment-loyalty.test.ts` (new) and `src/app/api/__tests__/split-payment-loyalty.pglite.test.ts` (new). Reproduce excessive redemption and floating-point earning errors. Test inactive programs, tier defaults and changes, insufficient points, below-minimum redemption, exact pre-tip ceiling, excess despite additional tips, scale-4 factors, scale-2 tier rates, intervening balance changes and replay. Require exactly 29 earned points for KWD 0.290 at `100.0000` and `1.00`.
- [ ] T022 [P] [US1] Create `src/app/api/__tests__/split-payment-terminal.pglite.test.ts` (new). Test complete immutable preparation for POS, Orders and later collections, separate command and financial keys, protected versions, revisioned evidence, ordered mixed legs, leading-zero references, changed intent rejection, terminal uniqueness, verified declines, partial approval, unknown outcomes, retained protection after admission failure and manager resolution through existing writers. Cover every terminal error in [contracts/settlement-and-returns.md](contracts/settlement-and-returns.md) §§5 and 11.
- [ ] T023 [P] [US1] Create `src/app/api/__tests__/restaurant-bill-split-settlement.pglite.test.ts` (new). Compare POS-first and Orders-first settlement, explicit part selection, operational close, B9 tender parity, original invoice links, exact response fields, unauthorized substitutions, one sale per part, accepted receivables, ordinary unsplit checkout and replay after shift closure. Verify 422 changed evidence, 503 in-progress requests, concealed replay after revoked access and recovery of an already settled part.
- [ ] T024 [P] [US1] Create `src/app/api/__tests__/restaurant-bill-split-kitchen.pglite.test.ts` (new). Cover 20 submitted, unsent and partly submitted configurations and 10 automatic submission failures. Verify transactional counter rollback, no early kitchen changes, first successful submission once, intermediate visibility, preserved first automatic batch, final 5.0 departure, interrupted linked completion, recipe consumption once, matching table release, reservation restoration and safe table reuse.
- [ ] T025 [P] [US1] Create `src/app/api/__tests__/restaurant-bill-split-accounting.pglite.test.ts` (new). Test cash, card, mixed, gift-card, customer credit, on-account and advance paths with enabled, disabled, missing-result, missing-component, failed and replayed posting dispositions. Reproduce missing positive COGS on zero-price tracked products. Compare both writers, original stock, serial assignment, gift-card product issuance, saved cost, balanced vouchers and rollback.
- [ ] T026 [US1] Extend `src/lib/pos/__tests__/restaurant-bill-split-concurrency.pg.test.ts` after T020. Race different keys paying the same part, POS versus Orders, competing final settlements and first automatic submission versus ordinary checkout. Repeat with shared tracked inventory and an ordinary return. Observe counter-before-usage-before-inventory ordering, unique committed invoice numbers, rollback of failed reservations, absence of deadlocks and exact committed stock and cost.
- [ ] T027 [P] [US1] Create `src/app/api/__tests__/restaurant-bill-split-sale-detail.pglite.test.ts` (new). Test authorized saved sale evidence, original table and order, issue-time part identity, accepted source instructions, correct ordered tenders, remaining receivable, positive change and payment visibility. Verify no disclosure of another guest's payment evidence or sale receipt for failed or pending collection.
- [ ] T028 [P] [US1] Create `src/components/pos/__tests__/BillSplitPanel.test.tsx` (new) and `src/components/pos/__tests__/split-payment.test.tsx` (new). Test eligibility, keyboard quantity moves, full server preview, digest invalidation, original and combined totals, selected-part payment, tender restrictions, terminal preparation before instructions, decline, uncertain outcome and both ordinary and split checkout. Require translated messages and accessible focus management.
- [ ] T029 [P] [US1] Create `e2e/tests/ui-workflows/12-restaurant-bill-split.spec.ts` (new). Add failing Playwright workflows titled with `bill split` for both directions of POS and Orders payment, occupied T7, separate receipts, ordinary one-invoice checkout, kitchen visibility, interrupted completion and table reuse. Use independent scoped browser contexts, synthetic terminal evidence and all eight language and width combinations. Verify discovery with `npx playwright test --list --project=ui-workflows`.

### Implementation — Package B, item allocation

- [ ] T030 [US1] Create `src/lib/pos/restaurant-bill-split.ts` (new) after T015. Implement pure item allocation following [data-model.md §§6–8](data-model.md#6-accepted-financial-projection) and [§10](data-model.md#10-quantity-inventory-and-cost). Use `src/lib/money/index.ts`, `src/lib/money/money.ts` and `src/lib/money/currencies.ts`. Normalize rational quantities, require complete source coverage, preserve accepted instructions and exact eligible components, calculate cumulative finite posting ticks and allocate saved cost by stable exact weights. Reject invalid precision, noncanonical fractions, overflow and impossible capacities.
- [ ] T031 [US1] Implement strict item preview and confirmation in `src/lib/validation/schemas/restaurant.ts`, `src/lib/validation/helpers.ts`, `src/lib/pos/restaurant-bill.ts` (5.0) and `src/app/api/restaurant-orders/[id]/split/route.ts` (new) after T016 and T030. Validate eligibility and references before expansion. Apply the provisional 50 active part, 2,000 active line and 128-digit fraction bounds. Bind the full canonical server projection with a domain-specific SHA-256 digest. Rebuild under the order lock, compare the exact version, preserve retained identities, generate new UUIDs, save atomically, advance the version and record before/after evidence through `logActivityTx`. Use `restaurant.split.save` with station 1.10 replay semantics. Keep preview free of writes.

### Implementation — Protection and financial admission

- [ ] T032 [US1] Enforce T017 in `src/app/api/restaurant-orders/route.ts`, `src/app/api/restaurant-orders/[id]/route.ts`, `src/app/api/restaurant-orders/[id]/items/route.ts`, `src/app/api/restaurant-orders/[id]/items/[itemId]/route.ts`, `src/app/api/restaurant-orders/[id]/send/route.ts` (5.0), `src/app/api/restaurant-tables/[id]/route.ts`, `src/app/api/restaurant-tables/merge/route.ts`, `src/app/api/restaurant-tables/merge/[id]/route.ts`, `src/app/api/held-sales/route.ts`, `src/app/api/held-sales/[id]/route.ts` and `src/app/api/sales/[id]/route.ts`. Centralize locked eligibility in `src/lib/pos/restaurant-bill.ts` (5.0). Preserve company-screen restrictions, ordinary permissions and allowed preparation progress. Refuse conflicting edits, ownership changes, direct voids and unsplit fallback.
- [ ] T033 [US1] Implement T018 in `src/lib/sales/tenders.ts`, `src/lib/validation/schemas/sales.ts`, `src/lib/validation/schemas/restaurant.ts` and `src/lib/pos/profile-rules.ts`. Select strict split variants before generic monetary coercion. Apply one operation-aware eligibility rule, ordered `planTenders` validation, locked balance-backed credit, eligible gift-card references, authorized receivables, existing change rules and Customer Advances. Reject manually recorded `online`, missing coverage and unsupported later methods. Project permitted actions to both checkout callers.
- [ ] T034 [US1] Implement T019–T020 in `src/lib/sales/outstanding.ts`, `src/lib/branches/scope.ts`, `src/lib/branches/scope-coverage.ts`, `src/app/api/sales/route.ts` and `src/app/api/restaurant-orders/[id]/route.ts`. Apply [data-model.md §12, D1](data-model.md#d1-credit-exposure) to `customers.credit_limit` and `customers.balance`. Take tenant-qualified customer `FOR UPDATE` before debt admission, including pure on-account sales. Read bounded tenant-wide exposure through `withScopeElevated`, `COMPANY_SCOPE`, `readSalePaymentAllocationsBatch` and `saleOutstanding`. Include active reservations when available and restore caller scope before writes. Verify the shared lock in applicable debt-increasing paths identified in T003, including `src/app/api/sales-orders/[id]/create-invoice/route.ts`, `src/app/api/work-orders/[id]/invoice/route.ts` and `src/app/api/vehicle-sales/route.ts`. Limit changes there to necessary shared serialization.
- [ ] T035 [US1] Implement T021 in `src/lib/pos/restaurant-bill-split.ts` and the applicable locked sale paths in `src/app/api/sales/route.ts` and `src/app/api/restaurant-orders/[id]/route.ts`. Apply [data-model.md §12, D2](data-model.md#d2-loyalty) to `loyalty_programs.collection_factor`, `loyalty_programs.conversion_factor`, `loyalty_tiers.earn_rate` and `loyalty_tiers.redeem_rate`. Use exact integer coefficients, half-up redemption and floor earning. Reject redemption beyond the pre-tip amount. Revalidate the active program, tier and locked points. Preserve invoice-linked movements, applicable tier updates and replay safety.
- [ ] T036 [US1] Implement T022 in `src/lib/validation/schemas/restaurant.ts`, `src/app/api/restaurant-orders/[id]/split/route.ts`, `src/lib/pos/restaurant-bill.ts` (5.0), `src/lib/idempotency/server.ts` and `src/lib/utils/activity-log.ts`. Apply [data-model.md §3, protected intent](data-model.md#protected-intent) to `restaurant_bill_parts.pending_attempt_key` and `restaurant_bill_parts.pending_attempt`. Implement `protect_payment`, `record_terminal_evidence` and `resolve_terminal_payment` with `restaurant.split.protect`, `restaurant.split.evidence` and `restaurant.split.resolve`. Preserve original and protected versions, immutable intent digest, independent attempt revision, evidence and decision replay, original operator and authorized resolver. Never hold a transaction during physical collection. Keep discrepancies protected and exclude sensitive card data.

### Implementation — Package D, settlement

- [ ] T037 [US1] Integrate the shared transaction sequence in `src/app/api/sales/route.ts`, `src/app/api/restaurant-orders/[id]/route.ts`, `src/lib/pos/restaurant-bill.ts` (5.0) and `src/lib/pos/restaurant-kitchen.ts` (5.0) after T023–T026 and T033–T036. Follow [data-model.md §14](data-model.md#14-lifecycle-and-transaction-boundaries). Resolve authorized replay before mutable checks. Lock opening, parent, table, parts and existing kitchen records, then customer and ordered gift cards. Reserve `INV` through `nextCounterNumber` before storage-triggering writes. Establish `tenant_usage` ownership before inventory locks. Use `AbortWrite` for full rollback and flush deferred effects only after commit.
- [ ] T038 [US1] Implement selected-part settlement in `src/app/api/sales/route.ts` and `src/app/api/restaurant-orders/[id]/route.ts` after T023 and T037. Preserve `sale.create`, existing unsplit fingerprints and the merged B9 contract. Compare complete authorized part evidence, reject client-selected stock quantities and conflicting financial inputs, verify protected attempts, and issue one original sale per part. Preserve separate allocated and additional tips, loyalty, tender identities and accepted receivables. Support versioned operational close without collection or kitchen effects. Require a closed order for a new Orders collection. Return the contract's invoice identity, remaining amount, outstanding count, version and completion state.
- [ ] T039 [US1] Implement T024 in `src/lib/pos/restaurant-kitchen.ts` (5.0), `src/lib/pos/restaurant-bill.ts` (5.0) and `src/app/api/restaurant-orders/[id]/route.ts`. Submit outstanding original quantities exactly once on the first successful settlement. Persist the automatic batch identity. Keep intermediate work visible and apply 5.0 departure only after every part is invoiced. Verify all current invoice associations during `skipSaleCreation` recovery, require no new collection opening for linked-only completion, consume recipes once and release only the matching table through FR-035a.
- [ ] T040 [US1] Implement T025–T026 in `src/app/api/sales/route.ts`, `src/app/api/restaurant-orders/[id]/route.ts` and `src/lib/accounting/auto-post.ts` using `src/lib/accounting/post-if-enabled.ts`. Freeze all affected source cost shares together on first settlement, consume only assigned finite inventory, enforce unique serial and physical gift-card issuance and retain zero-tick financial lines. Supply saved cost to `postSaleToGL`, including balanced cost-only posting. Require exactly one applicable enabled posting and atomic rollback on missing results or components. Preserve disabled disposition and existing voucher ownership.

### Implementation — Package F, item workflow

- [ ] T041 [US1] Implement T027 in `src/app/api/sales/[id]/route.ts`, `src/lib/sales/payment-order.ts` and `src/app/c/[slug]/pos/page.tsx`. Load the authorized sale before related evidence. Preserve `paymentRowsInTenderOrder`, saved issue-time identity, quantities, modifiers, notes, performers, tender visibility, original adjustments and positive change. Reuse `printReceiptForSale` and the station 5.3 saved-sale browser path for each successful invoice.
- [ ] T042 [US1] Create `src/components/pos/BillSplitPanel.tsx` (new) after T028. Use ui-sdk for source selection, accessible quantity moves, destinations, original order and table, numbered parts, complete allocation tables, financial components, combined totals, preview review, confirmation and refusal states. Convert touched controls in `src/components/pos/CartPanel.tsx` with unchanged props and exports. Add paired text to `messages/ar/restaurant.json`, `messages/en/restaurant.json`, `messages/ar/pos.json`, `messages/en/pos.json`, `messages/ar/errors.json` and `messages/en/errors.json`.
- [ ] T043 [US1] Implement T028's payment workflow in `src/components/pos/POSPaymentModal.tsx`, `src/components/pos/PendingAttemptDialog.tsx`, `src/components/pos/types.ts` and `src/lib/pos/checkout-intent.ts`. Convert touched controls to ui-sdk while preserving public interfaces. Show only eligible selected-part tenders and reductions. Preserve exact decimal input, ordered tender evidence, protected terminal instructions and separate decline, pending and unknown states. Translate through `messages/ar/posCheckout.json` and `messages/en/posCheckout.json`.
- [ ] T044 [US1] Integrate T029 in `src/app/c/[slug]/pos/page.tsx`, `src/app/c/[slug]/restaurant/orders/page.tsx`, `src/components/restaurant/OrderDetailDrawer.tsx` and `src/components/pos/TableSelector.tsx`. Reuse the panel and payment controls, retain ordinary checkout and call `runPostSaleSteps` for linked completion only after every part is invoiced. Offer the accepted part receipt independently. Convert touched handwritten controls to ui-sdk with existing props and exports. Run both settlement directions and the complete T7 independent test.

**Checkpoint**: The US1 MVP works independently. The original bill remains one restaurant order with separate invoices. Package C and D evidence includes actual financial effects, successful recovery and independent K2 results. This checkpoint is an internal validation milestone within the single heavy PR.

---

## Phase 4: User Story 2 — Divide the bill equally (Priority: P1)

**Goal**: Produce exact equal financial shares while preserving original quantities, monetary components, finite stock assignments and saved costs.

**Independent test**: Divide KWD 10.000 into three parts, settle 3, 2, 1 and verify KWD 3.334, 3.333 and 3.333 in original part-number order. Confirm exact thirds, one physical dish and unchanged remainder ownership after reopening.

### Mandatory failing tests

- [ ] T045 [P] [US2] Extend `src/lib/pos/__tests__/restaurant-bill-split.test.ts` with 30 indivisible equal splits across two to ten parts and all six currencies. Cover every remainder from zero through `n - 1`, one payable unit per part, multiple cursor wraps, three one-unit contributions yielding `1,1,1`, separate discount remainders, reconstructed gross, included and exclusive taxes, original tips, stable source ordering and zero contributions. Require AED 10.00 to yield 3.34, 3.33 and 3.33. Refuse KWD 0.002 across three parts and accept KWD 0.003.
- [ ] T046 [P] [US2] Create `src/app/api/__tests__/restaurant-bill-split-equal.pglite.test.ts` (new). Test `quantityShare`, reduced fractions, reverse settlement, menu and cost changes, zero-tick financial lines, three posting quantities of 0.333, 0.333 and 0.334, indivisible assignments of 0, 0 and 1, serial uniqueness and saved cost conservation. Test the proposed 50-part/2,000-line boundary, 51 parts, 50 × 41 lines, 100,000 requested parts, fraction overflow and conflicting client quantities.
- [ ] T047 [P] [US2] Extend `src/components/pos/__tests__/BillSplitPanel.test.tsx` and `e2e/tests/ui-workflows/12-restaurant-bill-split.spec.ts`. Test whole-number part count, exact share labels, original quantity context, insufficient minor units, reverse payment, reopening, shared-dish receipt visibility and unchanged physical kitchen quantities in both languages.

### Implementation

- [ ] T048 [US2] Implement equal allocation in `src/lib/pos/restaurant-bill-split.ts` after T045. Follow [data-model.md §9](data-model.md#9-equal-allocation) and [§10](data-model.md#10-quantity-inventory-and-cost). Divide each original source quantity exactly. Use one continuous cursor over stable nonnegative payable contributions, separate discount allocation and reconstructed gross. Enforce quotient-plus-first-remainder targets and exact component sums. Retain zero-tick financial shares and deterministic cumulative physical assignment.
- [ ] T049 [US2] Extend `src/lib/validation/schemas/restaurant.ts`, `src/lib/validation/schemas/sales.ts`, `src/app/api/restaurant-orders/[id]/split/route.ts`, `src/lib/pos/restaurant-bill.ts` (5.0), `src/app/api/sales/route.ts` and `src/app/api/restaurant-orders/[id]/route.ts` after T046 and T048. Count expansion before construction, validate canonical rational input, bind exact shares and posting evidence into preview and settlement, and preserve saved quantity and cost ownership independently of payment order.
- [ ] T050 [US2] Implement T047 in `src/components/pos/BillSplitPanel.tsx`, `src/components/pos/POSPaymentModal.tsx`, `src/components/restaurant/OrderDetailDrawer.tsx`, `messages/ar/restaurant.json`, `messages/en/restaurant.json`, `messages/ar/errors.json` and `messages/en/errors.json`. Show exact financial shares, numbered targets and actionable bounds errors. Verify the equal-split independent test through POS and Orders.

**Checkpoint**: Package B passes all equal-split remainder and rational quantity cases. Reopening, sorting and payment order cannot alter allocations.

---

## Phase 5: User Story 3 — Preserve discounts, tax and tips across invoices (Priority: P1)

**Goal**: Reconcile every original monetary component across item and equal invoices, including valid zero-value parts and part-specific reductions.

**Independent test**: Allocate KWD 6.000 and 4.000 items with KWD 1.000 header discount, 5% exclusive tax and KWD 0.500 original tip. Require KWD 5.970 and 3.980. Add KWD 0.100 to part 2 and require its invoice to become KWD 4.080 while part 1 stays unchanged.

### Mandatory failing tests

- [ ] T051 [P] [US3] Extend `src/lib/pos/__tests__/restaurant-bill-split.test.ts` with 30 item cases and the combined 60-bill matrix across all six currencies. Test accepted fixed and percentage discounts, partial quantities, modifier-inclusive prices, stable one-fils ties, saturated recipients and redistribution of capacity, zero targets, unequal weights, exempt lines and customers, multiple inclusive and exclusive components, discounted taxable bases, fully discounted lines, fallback gross tip weights and equal tip fallback when every gross weight is zero.
- [ ] T052 [P] [US3] Create `src/app/api/__tests__/restaurant-bill-split-components.pglite.test.ts` (new). Compare both settlement writers against the accepted original projection and every invoice component. Require discounts of KWD 0.600 and 0.400, taxes of 0.270 and 0.180 and original tips of 0.300 and 0.200. Test guest-added tips, loyalty reconciliation, exact pre-tip redemption, free bills by item, positive and zero-cost free lines, explicit `confirmZero`, refusal of fabricated tenders and changed tax or discount evidence.
- [ ] T053 [P] [US3] Extend `src/components/pos/__tests__/split-payment.test.tsx`, `src/app/c/[slug]/pos/__tests__/receipt-i18n.test.tsx` and `e2e/tests/ui-workflows/12-restaurant-bill-split.spec.ts`. Require separate original and added tip presentation, discount reasons, inclusive/exclusive tax labels, explicit zero settlement, translated rejection of excessive loyalty and correct receipt amounts after menu and tax configuration changes.

### Implementation

- [ ] T054 [US3] Complete T051 in `src/lib/pos/restaurant-bill-split.ts` and `src/lib/pos/restaurant-bill.ts` (5.0). Consume the accepted `allocateDiscount` and exact tax outputs from `src/lib/utils/tax-template.ts` and `src/lib/utils/tax-recalculate.ts`. Implement [data-model.md §§6–9](data-model.md#6-accepted-financial-projection) capacity-aware floors, largest remainders, stable ties, gross and included-tax caps, separate taxable weights and both original-tip fallbacks. Preserve original eligibility, discount selection and reason. Assert every component and nonnegative payable amount before saving.
- [ ] T055 [US3] Complete T052 in `src/app/api/sales/route.ts`, `src/app/api/restaurant-orders/[id]/route.ts`, `src/lib/validation/schemas/sales.ts` and `src/lib/pos/restaurant-bill.ts` (5.0). Apply [data-model.md §12](data-model.md#12-settlement-credit-and-loyalty) to `sales.restaurant_allocated_total`, `sales.restaurant_allocated_tip`, `sales.restaurant_added_tip` and `sales.restaurant_loyalty_reduction`. Require explicit zero settlement without invented cash or change. Verify issued totals plus loyalty reductions plus unpaid allocations equal original payable plus issued guest-added tips. Count zero and on-account invoices as settled.
- [ ] T056 [US3] Implement T053 in `src/components/pos/BillSplitPanel.tsx`, `src/components/pos/POSPaymentModal.tsx`, `src/app/c/[slug]/pos/page.tsx`, `messages/ar/posCheckout.json`, `messages/en/posCheckout.json`, `messages/ar/print.json` and `messages/en/print.json`. Display saved component evidence, separate tips and confirmation for zero-value settlement. Run the complete 60-bill matrix and compare every minor unit, quantity and issued receipt.

**Checkpoint**: All 60 accepted bills reconcile exactly. No repeated header discount, independently repriced tax, duplicated included tax or fabricated payment is possible.

---

## Phase 6: User Story 4 — Correct an unpaid split and resume a partly paid bill (Priority: P1)

**Goal**: Support safe unpaid editing, authorized residual redistribution, protected payment recovery and consistent multi-device reopening.

**Independent test**: Confirm a three-part split, edit and undo it, confirm again, settle one part and reopen from another register. Verify the issued invoice remains immutable, outstanding parts can be recovered and only authorized remaining-balance operations succeed. Interrupt the final completion and recover without another payment.

### Mandatory failing tests

- [ ] T057 [P] [US4] Create `src/app/api/__tests__/restaurant-bill-split-edit.pglite.test.ts` (new). Cover 20 replacements and undo operations, quantity moves, part-count changes, mode switches, retained UUIDs, fresh preview requirements, earlier and future versions, atomic rollback, audit history and restoration of customer, server, prices, adjustments, table and kitchen state. Require refusal after any issued invoice or unresolved attempt.
- [ ] T058 [P] [US4] Create `src/lib/pos/__tests__/restaurant-bill-split-residual.test.ts` (new). Test exact unpaid vectors, repeated equal-to-item redistribution, inherited fractions, sparse numbering, remaining finite ticks and frozen costs, zero-value replacements, residual included-tax capacity reconstruction, 128-digit overflow and payment-order independence. Reproduce the twelve-unit example from [data-model.md §11](data-model.md#11-editing-and-q4-redistribution), preserving two unpaid units, one exclusive tax fils and one tip fils after ten settlements.
- [ ] T059 [P] [US4] Create `src/app/api/__tests__/restaurant-bill-split-redistribute.pglite.test.ts` (new). Require ordinary split authority plus `manageSales`, merge of every unpaid part, direct redistribution of a single remaining part, separate digest-bound commands, distinct idempotency scopes and full before/after audit. Verify KWD 6.666 becomes two KWD 3.333 allocations, high-numbered paid parts retain their identities and issue-time count, and repeated redistribution preserves paid invoices and receipt values.
- [ ] T060 [P] [US4] Create `src/app/api/__tests__/restaurant-bill-split-recovery.pglite.test.ts` (new). Test authorized detail and `running=true` projections, one order row, unpaid zero-value visibility, `unpaid`, `partly_settled`, `paid_awaiting_completion` and `completed` states, exact restored requests, stale and concealed reads, audit rollback, confirmed decline, manager review, immutable terminal determination and M1 closed-opening resolution. Test replay after staff, opening, stock and balance changes.
- [ ] T061 [US4] Extend `src/lib/pos/__tests__/restaurant-bill-split-concurrency.pg.test.ts` after T026. Race settlement against replacement, undo, cancellation and permitted redistribution. Race competing terminal protection or verified resolution of the same attempt. Use independent transactions to prove serialization, committed evidence recovery, single financial success and absence of silently overwritten edits.
- [ ] T062 [P] [US4] Extend `src/lib/pos/__tests__/checkout-intent.test.ts`, `src/components/pos/__tests__/RunningBillsModal.test.tsx` (5.0) and `src/components/pos/__tests__/BillSplitPanel.test.tsx`. Cover independent bill attempts, restored method, key and payload, retained unknown outcomes, authorized action visibility, direct redistribution, sparse number display, operational close, stale refresh, pending verification and completion-only recovery.
- [ ] T063 [P] [US4] Create `src/app/api/__tests__/restaurant-bill-split-realtime.pglite.test.ts` (new) and extend `e2e/tests/ui-workflows/12-restaurant-bill-split.spec.ts`. Verify authorized post-commit identities, absence of foreign event delivery, rollback silence, lost and duplicate notifications, 20 interruption/replay/competition cases and 10 connectivity interruptions. Include a conflicting synthetic offline unsplit action, preserved queued evidence, no offline part invoice or receipt, and mandatory recovery before new collection.

### Implementation

- [ ] T064 [US4] Implement T057 in `src/lib/pos/restaurant-bill.ts` (5.0), `src/app/api/restaurant-orders/[id]/split/route.ts` and `src/lib/validation/schemas/restaurant.ts`. Apply [data-model.md §11](data-model.md#11-editing-and-q4-redistribution) to `restaurant_orders.split_mode`, `restaurant_orders.split_currency`, `restaurant_orders.updated_at`, `restaurant_bill_parts.id` and `restaurant_bill_parts.part_no`. Implement full replacement with fresh preview and `restaurant.split.undo` with exact version and absence of issued invoices or protected attempts. Preserve original financial and operational facts and complete audit history.
- [ ] T065 [US4] Implement T058 in `src/lib/pos/restaurant-bill-split.ts`. Follow [data-model.md §11, residual inputs](data-model.md#residual-inputs) and [residual tax fallback](data-model.md#residual-tax-fallback). Repartition saved unpaid components, rational quantities, posting ticks and allocated costs only. Use exact eligible source quantities for inherited positive exclusive tax with zero discounted basis. Reconstruct included contributions when capacity requires it. Preserve paid identities and assign available replacement numbers in ascending order.
- [ ] T066 [US4] Implement T059 in `src/app/api/restaurant-orders/[id]/split/route.ts`, `src/lib/pos/restaurant-bill.ts` (5.0), `src/lib/validation/schemas/restaurant.ts` and `src/lib/utils/activity-log.ts` after T065. Implement `merge_unpaid` and `resplit_unpaid` with `restaurant.split.merge` and `restaurant.split.resplit`. Require full residual preview, locked authority and no unresolved collection. Allow direct single-part redistribution, include retained settled rows in bounds and audit each operation separately.
- [ ] T067 [US4] Implement T060–T061 in `src/app/api/restaurant-orders/route.ts`, `src/app/api/restaurant-orders/[id]/route.ts`, `src/app/api/restaurant-orders/[id]/split/route.ts`, `src/lib/pos/restaurant-bill.ts` (5.0), `src/lib/idempotency/server.ts` and `src/lib/pos/checkout-intent.ts`. Restore authorized current allocations, invoice links, unpaid counts and independent payment verification. Resolve historical replay before new admission. Finalize only verified original intent, record manager and operator separately and preserve the original attempt association. For closed openings require reviewed M1 evidence, locked original opening and closure, exact cash reconciliation and separate late activity. Preserve submitted closure figures. Treat unavailable required recovery as unfinished.
- [ ] T068 [US4] Implement T063's server and synchronization requirements in `src/lib/effects/scope.ts`, `src/lib/websocket/broadcast.ts`, `src/lib/websocket/events.ts`, `src/lib/websocket/server.ts`, `src/hooks/useRealtimeData.ts`, `src/app/api/sales/route.ts` and `src/app/api/restaurant-orders/[id]/route.ts`. Publish only scoped identities after commit. Reuse 5.0 connected reconciliation, 15-second refresh and full reload within 60 seconds. Preserve the existing offline reconciliation contract, refuse whole-bill intake over confirmed splits and retain queued evidence without creating a split queue.
- [ ] T069 [US4] Implement T062's editing and reopening controls in `src/components/pos/BillSplitPanel.tsx`, `src/components/pos/RunningBillsModal.tsx` (5.0), `src/components/pos/TableSelector.tsx`, `src/components/restaurant/OrderDetailDrawer.tsx`, `src/app/c/[slug]/restaurant/orders/page.tsx`, `messages/ar/restaurant.json` and `messages/en/restaurant.json`. Show the original total, settled invoices, pending parts and remaining balance. Support authorized replacement, undo, merge and direct redistribution. Preserve stable part numbers separately from current count and issue-time count. Convert touched controls to ui-sdk.
- [ ] T070 [US4] Implement T062–T063 recovery behaviour in `src/app/c/[slug]/pos/page.tsx`, `src/app/c/[slug]/restaurant/orders/page.tsx`, `src/components/pos/PendingAttemptDialog.tsx`, `src/components/pos/POSPaymentModal.tsx`, `messages/ar/posCheckout.json`, `messages/en/posCheckout.json`, `messages/ar/errors.json` and `messages/en/errors.json`. Distinguish stale, protected, uncertain, verified decline, paid-awaiting-completion and completed states. Disable disconnected split operations and printing. Restore the pending request and reload current authorized evidence before enabling payment. Provide keyboard-accessible manager review and completion-only recovery without automatic terminal retries.

**Checkpoint**: Unpaid editing restores the original bill exactly. Issued parts remain immutable through corrections, refunds and retries. Twenty competing or interrupted operations and ten connectivity interruptions produce no duplicate or lost confirmed effect.

---

## Phase 7: User Story 5 — Reconcile separate payments with the shift (Priority: P1)

**Goal**: Attribute actual money to the correct collecting shift, preserve closed figures and display outstanding restaurant obligations once.

**Independent test**: Open with KWD 20.000. Collect KWD 5.000 for a KWD 3.250 part and give KWD 1.750 change. Collect KWD 0.500 cash and KWD 1.500 card for the second part. Require KWD 23.750 expected cash and KWD 1.500 card. Repeat across openings with an unpaid part and a later invoice collection.

### Mandatory failing tests

- [ ] T071 [P] [US5] Create `src/app/api/__tests__/split-payment-later.pglite.test.ts` (new). Reproduce incorrect later noncash opening attribution and unsupported later methods. Test locked outstanding debt, cash, protected card and KNET, bank transfer, balance-backed `creditAmount`, missing monetary method, unsupported `gift_card`, `credit`, manual `online`, loyalty and additional tip. Verify payment replay, overpayment disposition, unassigned eligible noncash, financial rollback and unchanged restaurant settlement.
- [ ] T072 [P] [US5] Create `src/app/api/__tests__/restaurant-bill-split-shift.pglite.test.ts` (new) and extend `src/lib/utils/__tests__/shift-drawer.test.ts`. Run 20 shift cases covering the T7 cash sequence, gross and applied amounts, change, credited excess, multiple invoices, gift cards, store credit, unpaid receivables, later collections, voided movements, negative payment rows, refund fallback, historical null openings, B8, late activity and unchanged submitted snapshots.
- [ ] T073 [US5] Extend `src/lib/pos/__tests__/restaurant-bill-split-concurrency.pg.test.ts` after T061. Race cash part settlement and eligible later cash collection against closure of the applicable opening. Verify opening-first serialization, committed drawer figures, blocked unresolved protection and no payment committed against a closed opening through ordinary admission.
- [ ] T074 [P] [US5] Create `src/components/pos/__tests__/split-payment-shift.test.tsx` (new) and extend `e2e/tests/ui-workflows/12-restaurant-bill-split.spec.ts`. Compare shift detail, `ShiftCloseModal`, stored close results and sales history. Verify one outstanding order, visible unpaid zero-value parts, B8 behaviour, collector attribution, later tender restrictions and separate historical late activity in both languages.

### Implementation

- [ ] T075 [US5] Implement T071 in `src/app/api/sales/[id]/payments/route.ts`, `src/lib/validation/schemas/sales.ts`, `src/lib/sales/tenders.ts` and `src/lib/sales/outstanding.ts`. Apply [data-model.md §5, payment attribution](data-model.md#payment-attribution-and-terminal-identity) to `payments.pos_opening_entry_id`, `payments.split_collection_unassigned`, `payments.amount`, `payments.applied_amount`, `payments.received_by`, `payments.terminal_id`, `payments.terminal_business_date` and `payments.reference`. Preserve `payment.create`, revalidate the locked invoice and balance, enforce split-specific later eligibility, require protected terminal evidence and apply shared posting to monetary, credit and advance effects. Keep ordinary later-payment behaviour outside this change.
- [ ] T076 [US5] Implement T072–T073 in `src/lib/pos/open-shift.ts`, `src/lib/pos/shift-drawer-cash.ts` and `src/lib/utils/pos-calculations.ts`. Reuse `loadShiftDrawerEntry`, `computeShiftDrawerSummary` and `computeShiftKeptByMethod`. Attribute explicit payment openings to their collectors, exclude explicitly unassigned split collections, preserve historical null fallback and calculate actual money kept once per method. Require an applicable locked open shift for every positive cash collection.
- [ ] T077 [US5] Integrate T072–T073 in `src/app/api/pos-opening-entries/[id]/route.ts`, `src/app/api/pos-opening-entries/[id]/close/route.ts` and `src/app/api/pos-daily-summary/route.ts`. Apply the merged B8 policy to one original order with the sum of unpaid allocations. Keep zero-value unsettled parts visible. Block closure with unresolved financial protection, preserve submitted cutoffs, expose approved late activity separately and retain outstanding table ownership.
- [ ] T078 [US5] Implement T074 in `src/components/pos/ShiftCloseModal.tsx`, `src/components/pos/PaymentMethodReconciliationTable.tsx`, `src/app/c/[slug]/pos/daily-summary/page.tsx`, `src/app/c/[slug]/sales/page.tsx`, `messages/ar/pos.json`, `messages/en/pos.json`, `messages/ar/sales.json` and `messages/en/sales.json`. Convert touched controls to ui-sdk with unchanged props and exports. Show exact per-method totals, outstanding orders and eligible later collection actions without floating-point split input conversion. Verify all 20 shift cases.

**Checkpoint**: Package E's shift and later-collection evidence reconciles actual money kept to the minor unit. No original, subsequent or unassigned payment is attributed twice. Submitted closing figures remain unchanged.

---

## Phase 8: User Story 6 — Print and return an individual part (Priority: P2)

**Goal**: Find, reprint, return and report each issued invoice independently while preserving original payment, stock, kitchen and restaurant history.

**Independent test**: Settle two parts with different tenders. Reuse T7, change menu and tax settings, then reprint the earlier invoice. Return one tea against the invoice containing two teas. Verify only that invoice's remaining entitlement changes. Refuse KWD 1.500 cash against an invoice containing KWD 1.000 cash and KWD 2.250 card.

### Mandatory failing tests

- [ ] T079 [P] [US6] Extend `src/lib/sales/__tests__/return-amount-quantity.test.ts` and `src/lib/sales/__tests__/split-payment-loyalty.test.ts`. Cover rational item and equal-share returns, one-third increments of two gross fils and one discount fils, included and exclusive component rounding, cumulative loyalty reductions, zero pre-tip basis, original and additional final tip residual, zero monetary increments, zero posting ticks, cumulative finite stock and saved cost. Require one earned point returned in two halves to reverse zero then one point. Include more than two partial reversals and exact final residuals.
- [ ] T080 [P] [US6] Create `src/app/api/__tests__/restaurant-bill-split-returns.pglite.test.ts` (new). Exercise 20 partial, repeated, full and equal-share return cases, duplicate and excessive claims, unrelated original items, `processReturns`, original branch authority, linked nonvoid history, later collections, receivable reductions, store-credit channels, net tender caps and saved financial evidence. Reproduce missing cash opening admission for explicit, mixed, automatic and single-method fallback refunds. Test closed, foreign, unreadable and insufficient drawers, exact rollback, original invoice immutability and return while another part remains unpaid.
- [ ] T081 [US6] Extend `src/lib/pos/__tests__/restaurant-bill-split-concurrency.pg.test.ts` after T073. Race simultaneous returns against the same remaining invoice share and a positive cash refund against opening closure. Verify serialized quantity, tender, drawer, cost and stock consumption. Require no double refund or duplicate restoration.
- [ ] T082 [P] [US6] Extend `src/app/api/__tests__/restaurant-bill-split-sale-detail.pglite.test.ts` and `src/app/c/[slug]/pos/__tests__/receipt-i18n.test.tsx`. Cover 30 original receipts and 30 explicit reprints, issue-time part number and count, changed menu and table, exact fractions, zero-tick lines, saved customer-visible evidence, original versus later tenders, gross payment ordering, positive change, permission filtering, translated COPY, escaped text, locale capture, printing failure and 58 mm, 80 mm and A4 browser formats.
- [ ] T083 [P] [US6] Create `src/app/api/__tests__/restaurant-bill-split-reporting.pglite.test.ts` (new). Prepare 20 original orders and 60 original invoices with multiple payments, returns, guest-added tips, loyalty, receivables, advances and different accounting periods. Require independent order, invoice, payment and return aggregation, exact sold and returned rational quantities, original branch filtering, unassigned money visibility and bidirectional invoice traceability. Verify refund rows, counts and original invoice lookups under all four branches.
- [ ] T084 [P] [US6] Extend `src/app/c/[slug]/pos/__tests__/cart-quantity-return.test.tsx` and `e2e/tests/ui-workflows/12-restaurant-bill-split.spec.ts`. Test invoice lookup from an active or completed bill, authorized reprint, exact return picker quantities, remaining tender limits, zero-tick shares, original invoice links and responsive sales, returns and restaurant reports.

### Implementation — Package E, returns

- [ ] T085 [US6] Implement T079 in `src/lib/sales/return-amount.ts`, `src/lib/sales/refund-consumption.ts` and `src/lib/pos/restaurant-bill-split.ts`. Follow [data-model.md §13](data-model.md#13-partial-and-final-returns). Calculate each cumulative nonnegative contribution using half-up entitlement less prior entitlement. Reconstruct gross from discounted components and discount. Apply cumulative loyalty reduction, final eligible tip residual, cumulative earned-point target less prior reversals, floor stock ticks and half-up cost reversal. Preserve zero-value quantity progress and reject inconsistent history.
- [ ] T086 [US6] Implement T080–T081 in `src/app/api/sales/route.ts`, `src/lib/validation/schemas/sales.ts`, `src/lib/sales/tenders.ts`, `src/lib/sales/refund-consumption.ts` and `src/lib/sales/return-replay.ts`. Apply [data-model.md §5, sale items](data-model.md#sale-items) to `sale_items.original_sale_item_id`, `sale_items.restaurant_return_quantity_numerator`, `sale_items.restaurant_return_quantity_denominator`, `sale_items.restaurant_allocated_cost` and `sale_items.quantity`. Preserve `sale.return`, original invoice and branch authority, candidate opening before invoice locks, exact prior quantities and `RTN` before triggered writes and inventory. Use `computeRefundedByMethod`, `computeTenderChannels`, `computeReturnRefundPlan`, `computeStoreCreditRefundPlan`, `splitRefundByTender` and `validateRefundSplit`. Enforce net remaining tender and receivable limits.
- [ ] T087 [US6] Complete T080–T081 in `src/app/api/sales/route.ts`, `src/app/api/refunds/route.ts`, `src/lib/pos/shift-drawer-cash.ts` and `src/lib/accounting/auto-post.ts`. Sum final server-derived positive cash shares and require the previously locked applicable opening, readable drawer and sufficient available cash. Apply [data-model.md §5](data-model.md#5-financial-ancestry-and-snapshots) to `sales.return_against`, `refunds.sale_id` and `refunds.original_sale_id`. Persist exact reversal evidence, balance adjustments, nonnegative point balance with full required loyalty history, stock, saved cost, shared posting and transactional audit. Qualify refund rows, counts and original sale joins explicitly. Preserve every other invoice, restaurant settlement, kitchen history and table ownership.

### Implementation — Receipts, reporting and user workflow

- [ ] T088 [US6] Implement T082 in `src/app/api/sales/[id]/route.ts`, `src/lib/sales/payment-order.ts`, `src/app/c/[slug]/pos/page.tsx` and `src/components/restaurant/OrderDetailDrawer.tsx`. Apply [data-model.md §5, original sales](data-model.md#original-sales) to `sales.restaurant_receipt_evidence`, `sales.restaurant_part_no`, `sales.restaurant_part_count` and `sales.restaurant_part_mode`. Reuse the merged station 5.3 browser receipt preparation through `printReceiptForSale`. Print saved facts only, include exact financial shares and original tender identities, distinguish later collections, capture locale before asynchronous work, escape user text and apply translated COPY on explicit reprints. Preserve `thermal_58mm`, `thermal_80mm` and `a4` mappings. Keep printing independent of payment and completion.
- [ ] T089 [US6] Implement T083 in `src/lib/reports/sales.ts`, `src/lib/reports/business-specific.ts`, `src/app/api/reports/table-turnover/route.ts`, `src/app/api/reports/sales-by-item/route.ts`, `src/app/api/reports/sales-summary/route.ts` and `src/app/api/reports/payment-collection/route.ts`. Keep `getTableTurnover` on original operational orders. Aggregate original sales, payments and linked returns separately before joining. Sum and reduce exact financial fractions, retain zero-tick lines and preserve finite stock reporting. Reconcile original allocations, additional tips, loyalty, outstanding parts, collections, returns, advances and receivables across their own dates.
- [ ] T090 [US6] Implement T084 in `src/app/c/[slug]/pos/page.tsx`, `src/components/pos/ReturnLookupModal.tsx`, `src/components/pos/CartPanel.tsx`, `src/components/pos/types.ts`, `src/app/c/[slug]/sales/page.tsx`, `src/app/c/[slug]/sales/[id]/page.tsx`, `src/components/restaurant/OrderDetailDrawer.tsx`, `src/app/c/[slug]/accounting/reports/table-turnover/page.tsx`, `src/app/c/[slug]/accounting/reports/sales-by-item/page.tsx` and `src/app/c/[slug]/accounting/reports/payment-collection/page.tsx`. Preserve exact invoice-linked return selection, remaining shares, refund ceilings and bidirectional history. Convert touched controls to ui-sdk with unchanged props and exports. Complete paired translations in `messages/ar/sales.json`, `messages/en/sales.json`, `messages/ar/print.json`, `messages/en/print.json`, `messages/ar/reports.json`, `messages/en/reports.json`, `messages/ar/errors.json` and `messages/en/errors.json`.

**Checkpoint**: Twenty returns respect all quantity, balance and method limits. Thirty receipts and thirty reprints reproduce saved financial evidence. Twenty restaurant orders reconcile to sixty original sales and their linked returns.

---

## Phase 9: Polish and cross-cutting concerns

**Purpose**: Verify the integrated heavy PR against every acceptance threshold, constitutional requirement and delivery gate.

- [ ] T091 Add failing cross-cutting assertions to `e2e/tests/ui-workflows/12-restaurant-bill-split.spec.ts` and `src/app/api/__tests__/restaurant-bill-split.pglite.test.ts` for any uncovered responsive, localization, isolation, audit or capacity requirement. Complete all changed-screen combinations at 390, 820, 1024 and 1440 px in Arabic RTL and English LTR. Measure the largest accepted preview and confirmation for memory, query count and response time. Verify bounded reads and rejection before oversized expansion. Record PM confirmation of final technical limits in `specs/009-bill-split/plan.md`.
- [ ] T092 Resolve failures from T091 in the corresponding production files identified in T030–T090, beginning with `src/lib/pos/restaurant-bill-split.ts`, `src/components/pos/BillSplitPanel.tsx` and the affected paired translation files. Run `specs/009-bill-split/quickstart.md` §§1–21 against isolated local fixtures. Execute `npx playwright test --list --project=ui-workflows` and `npx playwright test --project=ui-workflows --grep "bill split"`. Confirm actual discovery, all six package results, SC-001–SC-014 sample counts, financial differences, posting counts and recovery outcomes. Record observed evidence against the tested revision.
- [ ] T093 Run `npx jest --ci --runInBand --runTestsByPath src/lib/pos/__tests__/restaurant-bill-split-concurrency.pg.test.ts` against verified disposable local `TEST_PG_URL`. Confirm every K2 race actually executed with independent connections and observed barriers. Record results separately from PGlite. A skipped suite supplies no concurrency evidence.
- [ ] T094 Recheck `drizzle/NNNN_restaurant_bill_split.sql`, `drizzle/meta/_journal.json`, `src/lib/db/schema.ts`, `src/lib/branches/scope-coverage.ts` and `src/lib/billing/delete-tenant.ts` against the PM-assigned migration number and latest integration base. Verify journal order, populated upgrade, complete tenant cascades, deferred checks, unchanged historical data and absence of additional tenant deletion statements. Prepare the PR's explicit **Data change** statement with the actual migration scope and historical row effects.
- [ ] T095 Run the four mandatory gates from the repository root against `tsconfig.json`, `package.json`, the journaled migration and the complete test suite, in order: `npx tsc --noEmit --incremental false -p .`, `npx eslint .`, `npm run validate:migrations`, `npx jest --ci`. Require zero TypeScript and ESLint errors and passing migration validation. Record full-suite results. Rerun every load-only failure independently by exact test path and require an isolated pass before review. Disclose the full-run failure and isolated result in the PR.
- [ ] T096 Conduct the local heavy review under `.specify/memory/constitution.md` and `docs/pospay/PIPELINE.md`. Apply `clean-code-guard`, `test-guard`, `docs-guard` and `waleed-security-reviewer` to the integrated diff, package evidence, `specs/009-bill-split/tasks.md` and both contracts. Under K3, use independent Codex sol (`gpt-6.2-sol`) read-only review for MiniMax implementation, followed by heavy debate with a non-MiniMax model. If Codex implements any portion, use M4 review for that portion. Record findings, disagreements and dispositions.
- [ ] T097 For each accepted local finding, add a reproducing failure in the exact affected test file from T006–T093 before correcting its production path. Rerun focused tests, the four gates and affected review checks against the revised head. Record dispositions in the review evidence for `specs/009-bill-split/plan.md`. Limit local review to three rounds unless the owner authorizes additional rounds.
- [ ] T098 After local review clears, have the lead inspect the complete diff against `specs/009-bill-split/tasks.md`, commit the single integrated station 5.1 change and open the heavy PR through the `pospay` remote only. Implementers never commit or push. Include package A–F evidence, decision record, migration number, **Data change** statement, quickstart and SC results, dedicated K2 execution, four gates, any load-only suite disclosure and local review dispositions. Exclude `.env*` and `graphify-out/`.
- [ ] T099 Have the PM request GitHub Codex review with `@codex review` after the PR opens, following `docs/pospay/PIPELINE.md`. Resolve actionable bot findings with failing regressions first, rerun affected package tests and all four gates, and verify CI and review disposition against the exact final PR head. Preserve K3 reviewer independence for any follow-up local review.
- [ ] T100 Have the PM verify final migration order, decision closure, independent package results, acceptance evidence and green CI before merging the single heavy PR. Follow `.specify/memory/constitution.md` VI–VII and `docs/pospay/PIPELINE.md` for the ops session's read-only post-merge container, migrations, logs, `/api/health` and `/login` checks. Record the actual outcome without performing unapproved production changes.

**Checkpoint**: All stories and packages pass together, with complete acceptance evidence, independent heavy review, migration discipline and exact-head CI.

---

## Dependencies and execution order

### Phase dependencies

| Phase | Depends on | Completion condition |
|---|---|---|
| 1 — Setup | Owner decisions, merged 5.0, shared accounting helper and payments prerequisites | T001–T005 complete. |
| 2 — Foundation | Phase 1 | T006–T014 pass. Blocks every story. |
| 3 — US1 | Phase 2 | Item allocation, protected financial admission, both settlement writers and MVP workflow pass. |
| 4 — US2 | US1 allocation, financial and workflow interfaces | Equal allocation and exact physical assignment pass independently. |
| 5 — US3 | US1 and US2 allocation interfaces | Both modes reconcile every accepted component. |
| 6 — US4 | US1 settlement and protection, US2–US3 exact components | Editing, residual conservation and recovery pass independently. |
| 7 — US5 | US1 financial admission and settlement, US4 protected recovery | Shift and later-collection reconciliation pass. |
| 8 — US6 | US1–US3 saved allocations and invoices, US4 history, US5 drawer and collections | Independent returns, receipts and reporting pass. |
| 9 — Final verification | All six stories and packages A–F | T091–T100 complete. |

### Implementation dependency graph

```text
Owner decisions + merged 5.0 + postIfEnabled + payments prerequisites
    |
    T001–T005
    |
    T006–T014  Package A
    |
    +-- T015–T017 --> T030–T032  Item allocation and guards
    |
    +-- T018–T022 --> T033–T036  Financial admission
    |                       |
    +-- T023–T026 ----------+--> T037–T040  Settlement
    |                                |
    +-- T027–T029 -------------------> T041–T044  US1 MVP
                                        |
                                  T045–T050  US2
                                        |
                                  T051–T056  US3
                                        |
                                  T057–T070  US4
                                        |
                                  T071–T078  US5
                                        |
                                  T079–T090  US6
                                        |
                                  T091–T100  Integrated heavy PR
```

### Within each story

1. Write independent failing tests against the agreed contract.
2. Confirm failures demonstrate the missing behaviour or incorrect financial result.
3. Implement calculations and validated models before transactional services.
4. Integrate services before route and UI workflows.
5. Run focused tests and the story's independent acceptance scenario.
6. Retain passing earlier-story tests throughout subsequent work.
7. Keep implementation commits under the lead's control.

### Shared-file serialization

Serialize changes to `src/lib/db/schema.ts`, `src/lib/pos/restaurant-bill-split.ts`, `src/lib/pos/restaurant-bill.ts`, `src/lib/pos/restaurant-kitchen.ts`, `src/lib/pos/checkout-intent.ts`, both settlement routes, the split route, shared validation schemas, POS and Orders pages, the K2 suite, the Playwright workflow and paired translation namespaces.

Do not execute two tasks concurrently when their actual merged file sets overlap.

## Parallel execution examples

### User Story 1

```text
T015  Pure item allocation tests
T016  Preview and confirmation contract tests
T017  Order and table protection tests
T018  Tender eligibility tests
T019  Customer exposure tests
T021  Loyalty exactness tests
T022  Terminal protection tests
T023  Settlement parity tests
T024  Kitchen and completion tests
T025  Accounting tests
T027  Saved sale detail tests
T028  Component tests
T029  Browser workflow baseline
```

Run T020 and T026 sequentially in their shared K2 file. Begin implementation only after the corresponding failing evidence is captured.

### User Story 2

```text
T045  Equal allocation and remainder tests
T046  Persistence, physical quantity and bounds tests
T047  Equal-split UI and browser tests
```

Complete T048 before T049. Integrate T050 after the equal contract passes.

### User Story 3

```text
T051  Six-currency component conservation tests
T052  Financial projection and zero-invoice integration tests
T053  Adjustment presentation and receipt tests
```

Complete T054 before T055. Verify T056 against both modes.

### User Story 4

```text
T057  Unpaid editing and undo tests
T058  Pure residual allocation tests
T059  Manager redistribution contract tests
T060  Reopening and terminal recovery tests
T062  Checkout intent and UI tests
T063  Scoped realtime and connectivity tests
```

T064 and T065 can proceed independently after their own failing tests when their file sets remain separate. T066 depends on both. Serialize T061 with the other K2 tasks.

### User Story 5

```text
T071  Later collection eligibility tests
T072  Shift and drawer reconciliation tests
T074  Shift UI and cross-opening browser tests
```

T075 and T076 can proceed independently after their respective failing tests and T073. T077 integrates their results before T078.

### User Story 6

```text
T079  Exact cumulative return and loyalty reversal tests
T080  Invoice-linked return and refund admission tests
T082  Receipt and reprint tests
T083  Financial and operational reporting tests
T084  Return picker and reporting browser tests
```

T085, T088 and T089 can proceed on separate files once their tests fail. T086 and T087 depend on the return calculations. Serialize browser and shared presentation changes in T090.

## Implementation strategy

### MVP first

1. Clear both implementation gates and the owner-decision hold.
2. Complete Package A and its migration and isolation evidence.
3. Complete US1 through T044, including protected settlement, independent invoice issuance, inventory, GL, kitchen submission and completion recovery.
4. Stop for the T7 independent test and ordinary checkout regression comparison.
5. Retain the MVP as an internal checkpoint of the integrated heavy PR.

### Incremental delivery

1. Add US2 equal shares and demonstrate exact monetary and physical conservation.
2. Complete US3 financial component reconciliation across both modes.
3. Add US4 corrections, authorized redistribution and recovery.
4. Complete US5 shift attribution and later collections.
5. Complete US6 invoice-linked returns, receipts and reporting.
6. Run the integrated quickstart, independent K2 races, four gates and heavy review.
7. The lead commits and opens one PR. The PM requests GitHub Codex review and controls merge.

### Package acceptance

| Package | Required independent sign-off |
|---|---|
| A | Populated migration, RLS, explicit scope, financial ancestry and tenant deletion. |
| B | Sixty bills, six currencies, all remainder classes, rational quantities, bounded previews and residual conservation. |
| C | Operation-aware tender rules, D1 exposure race, D2 exactness, terminal preparation and verified recovery. |
| D | Thirty settlement sequences, twenty kitchen configurations, ten failed submissions, parity, inventory, GL and completion. |
| E | Twenty shifts, twenty returns and the twenty-order, sixty-invoice reporting rehearsal. |
| F | Thirty originals, thirty reprints, all eight responsive combinations, authorized realtime recovery and ten connectivity interruptions. |

## Task summary

| Phase | Tasks | Count |
|---|---|---:|
| Setup | T001–T005 | 5 |
| Foundational | T006–T014 | 9 |
| US1 — Item split and settlement | T015–T044 | 30 |
| US2 — Equal split | T045–T050 | 6 |
| US3 — Financial components | T051–T056 | 6 |
| US4 — Editing and recovery | T057–T070 | 14 |
| US5 — Shift reconciliation | T071–T078 | 8 |
| US6 — Receipts, returns and reporting | T079–T090 | 12 |
| Final verification | T091–T100 | 10 |
| **Total** | **T001–T100** | **100** |

All implementation tasks have preceding mandatory test tasks. Every checklist entry includes a sequential task ID and file path. Story labels appear only in story phases. Parallel markers identify independent file work.

## Coverage

| Requirement | Tasks | Verification |
|---|---|---|
| FR-001 | T016, T031, T042 | Authorized saved dine-in bill with positive billable work and valid table ownership. |
| FR-002 | T015–T016, T030–T031, T045–T050 | Supported item and equal modes under Q1. |
| FR-003 | T016–T017, T031–T032, T039 | One original order, table assignment and kitchen history. |
| FR-004 | T015, T028, T030, T042 | Whole-line and permitted positive quantity moves. |
| FR-005 | T015, T027, T030, T041 | Stable source identity, accepted prices, instructions and financial treatment. |
| FR-006 | T015–T016, T030–T031 | Complete exact coverage with rejection of invalid assignments. |
| FR-007 | T045–T050, T082, T088–T089 | Exact financial shares independent of physical divisibility. |
| FR-008 | T016, T028, T031, T042, T047, T050 | Complete server preview and numbered component presentation. |
| FR-009 | T016, T031, T057, T064 | Atomic confirmation without financial or kitchen effects. |
| FR-010 | T006, T010, T031, T059, T066 | Stable identities, numbers and immutable issued evidence. |
| FR-011 | T016, T023, T031, T038, T052, T055 | Server-authoritative projection and strict discrepancy refusal. |
| FR-012 | T015, T030, T045, T048, T051–T055 | K1 currency precision, integer minor units and scale 3 storage. |
| FR-013 | T002, T015, T030, T051–T055 | Accepted ring-time projection and original-line half-up rounding. |
| FR-014 | T015, T045, T051–T055 | Exact component sums and nonnegative payable amounts. |
| FR-015 | T015, T030, T051, T054 | Capacity-aware proportional floors, largest remainders and stable ties. |
| FR-016 | T015, T030, T051–T056 | Quantity-based gross and discount, proportional original tip and invoice-only added tip. |
| FR-017 | T051–T055 | Fixed and percentage discount applied once with accepted selection and reason. |
| FR-018 | T045, T051–T055 | Exemptions, included and exclusive component conservation. |
| FR-019 | T051, T054 | Discounted, gross and equal fallback tip weights. |
| FR-020 | T030, T048, T051, T054 | Preserve applicable accepted components when supplied. No station 5.2 calculation or settings. |
| FR-021 | T045–T050 | Quotient and ascending first-part remainder assignment. |
| FR-022 | T045, T048, T051, T054 | Continuous payable cursor and separate discount reconstruction. |
| FR-023 | T045–T050, T052–T056 | Insufficient equal minor units refused and explicit non-empty zero settlement. |
| FR-024 | T046–T050, T057–T060, T064–T067 | Reproducible saved allocation and stable recalculation. |
| FR-025 | T057, T062, T064, T069 | Pre-settlement editing, count changes, mode switch and undo. |
| FR-026 | T057, T064 | Exact restoration with retained audit and no financial effect. |
| FR-027 | T017, T032, T057, T064 | Undo required before underlying financial or order changes. |
| FR-028 | T017, T032, T058–T059, T065–T066, T069 | Issued freeze and Q4-authorized exact residual redistribution. |
| FR-029 | T019, T023, T034, T038, T052, T055 | Zero and on-account invoices count as settlement. |
| FR-030 | T016, T023, T026, T031, T037–T038, T057, T061, T067 | Locked version, allocation, payment and conflict checks. |
| FR-031 | T060, T062–T063, T067–T070 | Authorized running bills, live refresh and restored invoice evidence. |
| FR-032 | T022, T036, T060–T063, T067, T070 | Definite failure, protected uncertainty and verified recovery. |
| FR-033 | T006–T007, T012–T013, T023, T038, T041 | Exactly one independent original sale and receipt per issued part. |
| FR-034 | T018, T023, T028–T029, T033, T038, T043–T044 | Arbitrary part payment order and eligible multiple tenders. |
| FR-035 | T018–T023, T033–T038 | Existing profile, customer, tender, credit and permission controls. |
| FR-036 | T019–T020, T034, T038, T071, T075 | D1 locked tenant-wide headroom, invoice receivable and linked later collection. |
| FR-037 | T018–T021, T025, T033–T035, T038, T079, T085–T087 | Atomic gift-card and store-credit consumption, exact loyalty and reversals. |
| FR-038 | T052, T055–T056, T083, T089 | Original allocations distinguished from reductions, added tips, payments and change. |
| FR-039 | T018, T033, T038, T071, T075 | Full coverage, authorized change and separate Customer Advances. |
| FR-040 | T022–T026, T036–T040, T060–T061, T067 | Successful replay and single committed financial effect under competition. |
| FR-041 | T017, T023, T029, T032, T038, T044 | POS and Orders parity with explicit part selection. |
| FR-042 | T023–T024, T038–T039, T060, T067, T069 | Occupied table, exact outstanding parts and accepted receivable distinction. |
| FR-043 | T024, T029, T039, T044, T060, T067, T070 | Verified linked completion and paid-awaiting-completion recovery. |
| FR-044 | T024–T026, T039–T040, T046, T048–T049, T079, T085–T087 | Physical stock, frozen cost, recipe ownership and exact reversal. |
| FR-045 | T016, T024, T031, T057, T064 | Allocation commands leave kitchen work unchanged. |
| FR-046 | T024, T026, T037, T039 | First automatic submission and complete failure rollback. |
| FR-047 | T024, T039 | Intermediate settlement preserves active kitchen work. |
| FR-048 | T024, T039, T044 | Final 5.0 departure with preserved automatic batch visibility. |
| FR-049 | T024, T080, T082, T087–T088 | Financial shares, printing and returns leave preparation history intact. |
| FR-050 | T025, T040, T071–T077, T080–T081, T087 | Locked cash opening, drawer and shared posting exactly once. |
| FR-051 | T071–T072, T075–T077, T080, T087 | F3 actual money kept by method, change, voids and refund treatment. |
| FR-052 | T072–T078 | Detail, close and collecting-opening agreement with preserved snapshots. |
| FR-053 | T072, T074, T077–T078 | One outstanding order under the existing B8 policy. |
| FR-054 | T079–T080, T084–T087, T090 | Authorized invoice-specific returns using saved evidence. |
| FR-055 | T046, T079–T081, T085–T087 | Exact remaining quantities, financial shares, physical ticks and cost limits. |
| FR-056 | T071–T072, T079–T081, T085–T087 | Net tender caps, receivable disposition and mandatory derived-cash drawer guard. |
| FR-057 | T017, T032, T080, T086–T087 | Original invoice retained without reopening or changing other parts. |
| FR-058 | T083, T089–T090 | Independent operational, sales, collection and return aggregates. |
| FR-059 | T027, T041, T060, T067, T082–T084, T088–T090 | Authorized bidirectional financial history. |
| FR-060 | T027, T041, T082, T088 | Independent original order, table, part and invoice receipt identity. |
| FR-061 | T027, T041, T047, T050, T082, T088 | Item instructions and exact equal financial shares. |
| FR-062 | T052–T056, T082, T088 | Saved financial details, authorized tenders, credit, change and isolation. |
| FR-063 | T005, T027, T041, T082, T088 | Station 5.3 saved-sale printing, supported sizes, translated COPY and failure handling. |
| FR-064 | T016–T019, T022–T023, T031–T038, T059, T066, T080, T086 | Effective restaurant, checkout, management, return and financial authority. |
| FR-065 | T006–T014, T016–T019, T023, T027, T071, T080, T083 | Tenant, company, business, branch and financial ancestry validation. |
| FR-066 | T007–T009, T014, T027, T060, T063, T067–T068, T080, T082–T083 | Concealed reads, mutations, replay, receipts, reports and events. |
| FR-067 | T016, T022–T024, T031, T036–T039, T059–T060, T066–T067, T075, T087 | Transactional actor, time, shift, evidence, invoice, recovery, completion and return audit. |
| FR-068 | T016, T057–T060, T064–T067 | Previous and new allocations, retained undo evidence and single successful audit per action. |
| FR-069 | T017, T032, T063, T068, T070 | Connected-only mutations, no offline split invoice, receipt or unsplit fallback. |
| FR-070 | T060, T062–T063, T067–T070 | Reconnect recovery and preservation of conflicting offline evidence. |
| FR-071 | T028–T029, T042–T044, T047, T050, T053, T056, T062, T069–T070, T074, T078, T082, T084, T088, T090–T092 | Complete Arabic RTL and English LTR translation coverage. |
| FR-072 | T005, T029, T047, T053, T063, T074, T084, T091–T092 | Eight screen combinations, contained overflow and minimum touch targets. |
| FR-073 | T028–T029, T042, T047, T062, T074, T084, T090–T092 | Complete phone tables with smaller type and internal horizontal scrolling. |
| FR-074 | T005, T029, T053, T074, T082, T084, T088, T090–T092 | Latin digits, Gregorian dates and tenant display and time settings. |
| SC-001 | T015, T045, T051–T056, T092 | 60 bills across six currencies, 30 item and 30 equal splits, zero component difference. |
| SC-002 | T045–T050, T092 | 30 indivisible equal splits across two to ten parts, maximum one minor unit difference and zero reordered allocations. |
| SC-003 | T015–T016, T030–T031, T051–T056, T092 | 30 item splits with complete exact quantity coverage and no voided quantity invoiced. |
| SC-004 | T057, T064, T069, T092 | 20 edits and undo operations with exact restoration and zero financial movements. |
| SC-005 | T023–T026, T029, T037–T044, T046, T052, T092 | 30 table settlement sequences, one invoice per settled part, occupied until completion and no whole-bill sale. |
| SC-006 | T020, T022–T026, T060–T063, T067–T070, T073, T081, T092–T093 | 20 interrupted or competing operations with zero duplicated or silently overwritten effects. |
| SC-007 | T024, T026, T037, T039, T092–T093 | 20 kitchen configurations and 10 failed submissions with exact submission and rollback. |
| SC-008 | T071–T078, T080, T087, T092 | 20 shifts with zero difference between actual money kept, detail and close. |
| SC-009 | T079–T081, T085–T087, T090, T092–T093 | 20 partial, repeated and equal-share returns within remaining entitlements. |
| SC-010 | T027, T041, T082, T084, T088, T092 | 30 originals and 30 explicit reprints matching saved evidence and translated COPY. |
| SC-011 | T083, T089–T090, T092 | 20 original restaurant orders, 60 original sales and independently reconciled linked returns. |
| SC-012 | T004, T006–T009, T014, T016–T019, T022–T025, T027, T059–T063, T071–T072, T080, T082–T083, T091–T092 | Two tenants with two branches each and differentiated permissions, zero unauthorized access or updates. |
| SC-013 | T029, T047, T053, T062–T063, T074, T084, T091–T092 | Eight language and viewport combinations per changed screen, no page overflow and all applicable targets at least 44 × 44 px. |
| SC-014 | T060, T062–T063, T067–T070, T092 | 10 connectivity interruptions, zero offline split invoices or duplicate collections and complete confirmed-allocation recovery. |