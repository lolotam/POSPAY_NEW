# Tasks: Restaurant bill split (station 5.1)

**IMPLEMENTATION GATE 1 — HOLD until station 5.0 merges.** Verify the actual merged restaurant services, schema, commands, financial writers, kitchen behaviour and recovery contracts before production implementation.

**IMPLEMENTATION GATE 2 — HOLD until shared `postIfEnabled` is on `main`.** Verify `src/lib/accounting/post-if-enabled.ts` and its actual contract. Reuse the shared operation throughout.

**Product decisions — Complete.** Q1-A, Q4-A, Q5 and D1-B were confirmed by the owner on 2026-12-12. D2 is the PM's confirmed correctness decision.

**Delivery — One integrated heavy PR.** Owner decision, 2026-12-12. Packages A–F have independent tests and review evidence. No intermediate release, temporary writer or feature flag.

**Input**: [spec.md](spec.md), [plan.md](plan.md), [research.md](research.md), [data-model.md](data-model.md), [contracts/bill-split.md](contracts/bill-split.md), [contracts/settlement-and-returns.md](contracts/settlement-and-returns.md) and [quickstart.md](quickstart.md).

**Authority**: [Constitution 1.1.0](../../.specify/memory/constitution.md), approved C2 clarification for 1.1.1, [PIPELINE.md](../../docs/pospay/PIPELINE.md) and [station 5.0 contracts](../002-order-to-kitchen-integrity/contracts/).

## Final decisions

| Decision | Rule |
|---|---|
| Q1 — A, owner | Item and equal division only. No seat assignment. |
| Q2 — A, PM | Retain eligible discounts and proportional original tip. Additional tips belong to the selected invoice. |
| Q3 — A, PM | Equal remainder units go to the first numbered parts. |
| Q4 — A, owner | `manageSales` may merge all unpaid parts and redistribute the residual. A single remaining part may be redistributed directly. |
| Q5 — Owner | Every existing eligible tender applies separately to each part under its existing rules. |
| D1 — B, owner | Reuse the existing credit check unchanged. An eligible customer without a configured limit is unlimited. |
| D2 — A, PM | Preserve minimum redemption and pre-tip ceiling. Reject excess. Earn exactly and reverse cumulatively. |
| Later collections — PM | Correct collecting-opening attribution on split invoices. Preserve unrelated payment behaviour. |
| C2 — Approved | Post at most once, exactly once when auto-post is on. Constitution amendment PR pending merge. |
| Delivery — Owner | One integrated feature PR. |

All decisions above are dated 2026-12-12.

Concurrency locking of the existing credit-limit check belongs to the general payments ticket.

### Open questions

None.

## Execution rules

- `[P]` identifies independent work on different files after prerequisites pass. Serialize changes to shared files.
- `[US1]` through `[US6]` correspond to the specification's user stories.
- Paths are relative to the repository root. New station files are proposed. Verify planned station 5.0 paths in T002.
- The independent test author records failing tests before corresponding implementation. A missing import alone is insufficient evidence for an existing financial defect.
- Record the tested revision, failing assertion and later passing result.
- Every tenant-data change requires migrated `*.pglite.test.ts` tests with `/** @jest-environment node */`. Use `createMigratedPglite` and `pgliteAsPool` from `src/lib/db/test-support/replay-migrations.ts`.
- Exercise restricted roles with tenants A and B and branches A1, A2, B1 and B2. Include positive, concealed, cross-tenant, cross-branch and same-branch unrelated references.
- K2 permits `*.pg.test.ts` only for genuine independent-connection races against disposable local PostgreSQL. Use explicit barriers.
- K1 requires exact decimal strings at boundaries, `bigint` minor units, half-up original-line rounding and scale 3 storage.
- KWD, BHD and OMR use three minor-unit decimals. SAR, AED and QAR use two.
- Preserve ordinary customer credit admission. Retain existing protections for actual balance consumption, gift cards and loyalty.
- Applicable financial tests compare balances, invoice counts, payment identities, stock, allocated cost, drawer effects and vouchers. Failed operations must leave no partial effect.
- Use ui-sdk for changed controls where supported. Preserve existing props and exports.
- Apply paired Arabic and English translations, Latin digits, Gregorian dates and tenant display preferences.
- Verify Arabic RTL and English LTR at 390, 820, 1024 and 1440 px. Require no horizontal page overflow, 44 × 44 px targets below 1024 px and complete scrolling phone tables with 12 px cells and 11 px headers.
- Exclude new service-charge calculation, seat assignment, offline split functionality and general payment-policy changes.
- Follow `docs/pospay/PIPELINE.md`. MiniMax implements through the current route. Gemini hydrogen independently writes its tests. The lead owns briefs, verification, review disposition and commits.

## Internal work packages

| Package | Scope | Primary tasks | Independent evidence |
|---|---|---|---|
| A | Schema and isolation | T006–T014 | Migration replay, ancestry, RLS, upgrade, deletion and branch coverage. |
| B | Allocation | T015–T016, T030–T031, T045–T056, T058–T059, T065–T066 | Currency, component and quantity conservation, bounds, digest and redistribution. |
| C | Financial admission | T018–T022, T033–T036, T060–T061, T067 | Existing credit parity, tender eligibility, D2, terminal protection and authorized replay. |
| D | Settlement | T017, T023–T026, T032, T037–T040, T064, T068 | Both writers, counter order, submission rollback, inventory, GL and completion. |
| E | Returns and reconciliation | T071–T077, T079–T081, T083, T085–T087, T089 | Later collections, F3, B8, exact returns, refund limits and reports. |
| F | User workflow | T027–T029, T041–T044, T047, T050, T053, T056, T062–T063, T069–T070, T074, T078, T082, T084, T088, T090 | POS, Orders, receipts, manager recovery, responsive layout and connectivity. |

## Phase 1: Setup

**Purpose**: Confirm the implementation base and prepare independent verification.

- [ ] T001 Validate `specs/009-bill-split/spec.md`, `plan.md`, `research.md`, `data-model.md`, both contracts, `quickstart.md` and `tasks.md` against the final owner and PM decisions. Confirm Q1-A, Q4-A including direct redistribution, Q5, D1-B, D2, C2 and one integrated PR. Check FR-038 against the additional-tip reconciliation equation. Run `/speckit-analyze`.
- [ ] T002 Verify the merged station 5.0 implementation against `specs/002-order-to-kitchen-integrity/plan.md`, `tasks.md` and its contracts. Confirm actual `src/lib/pos/restaurant-bill.ts`, `src/lib/pos/restaurant-kitchen.ts`, `[id]/send/route.ts`, `RunningBillsModal.tsx`, `allocateDiscount`, exact tax output, versions, sale snapshots, original-sale indexes, automatic batch handling, running bills and FR-035a.
- [ ] T003 Confirm `src/lib/accounting/post-if-enabled.ts` is on `main`. Inspect `src/lib/accounting/auto-post.ts`, `src/app/api/sales/route.ts`, `src/app/api/restaurant-orders/[id]/route.ts`, `src/lib/pos/open-shift.ts` and `src/lib/db/document-number.ts`. Verify B9, drawer stock and GL parity, linked-tip recovery, existing credit admission, B8 and [financial lock ordering](data-model.md#14-lifecycle-and-transaction-boundaries). Record the approved C2 amendment status.
- [ ] T004 [P] Prepare synthetic fixtures following [quickstart.md §§1–4](quickstart.md#1-prerequisites) and `src/lib/db/test-support/replay-migrations.ts`. Include two tenants, four branches, separate staff and openings, six currencies, eligible customers with and without configured limits, tracked, serial and recipe products, terminal reports and enabled/disabled GL configurations. Prepare separate no-shift/no-profile lifecycle fixtures.
- [ ] T005 [P] Read `.agents/skills/ui-sdk/SKILL.md`, `node_modules/@ui-sdk/react/docs/llms.txt`, relevant `core.md` headings, `rendering.md` and `docs/pospay/DESIGN_SYSTEM.md`. Inspect `playwright.config.ts`, `e2e/tests/ui-workflows/ui-helpers.ts`, station 5.3 document contracts and station 5.6 settlement contracts. Verify workflow filename availability and integration points.

**Checkpoint**: Final decisions, merged dependencies, lock ordering, test ownership and local targets are verified.

## Phase 2: Foundational — Package A

**Purpose**: Establish durable allocation ownership and financial isolation.

### Mandatory failing tests

- [ ] T006 [P] Create `src/lib/db/__tests__/restaurant-bill-split-migration.pglite.test.ts`. Test populated predecessor upgrade, transactional failure rollback, nullable historical fields, unchanged unsplit invoices, historical payment attribution, mode constraints, pending-field pairing, protection uniqueness and original-sale uniqueness.
- [ ] T007 [P] Create `src/lib/db/__tests__/restaurant-bill-split-ancestry.pglite.test.ts`. Reject cross-tenant, cross-branch and unrelated same-branch orders, parts, source lines, invoices, returns, payments, refunds, automatic batches and parent repointing. Test deferred checks, duplicate source assignments, rational constraints, terminal reference uniqueness and deletion protection.
- [ ] T008 [P] Create `src/lib/billing/__tests__/delete-tenant-restaurant-bill-split.pglite.test.ts`. Populate both new tables for both tenants with unpaid and issued allocations. Execute unchanged `cascadeDeleteTenant` on the supported fixture. Verify complete A cleanup and unchanged B evidence. Exercise opening-linked records separately.
- [ ] T009 [P] Extend `src/__tests__/branch-scope-ratchet.test.ts`, `src/__tests__/branch-writers-ratchet.test.ts`, `src/app/api/__tests__/branch-scope-child-writes.pglite.test.ts` and `src/lib/branches/__tests__/scope-rls-operational.pglite.test.ts`. Require scoped registration of allocation tables and relevant handlers. Verify restricted RLS and explicit tenant predicates. Preserve existing coverage floors.

### Implementation

- [ ] T010 Implement [data-model.md §§2–3](data-model.md#2-restaurant-order) in `src/lib/db/schema.ts` after T006–T009. Add order split metadata and `restaurant_bill_parts` with all monetary fields, qualified ownership, stable numbers, pending evidence, scoped indexes and single active protection.
- [ ] T011 Implement [allocation lines](data-model.md#4-bill-part-lines) in `src/lib/db/schema.ts` after T006–T007. Include exact rational quantities, posting quantity, accepted components, saved cost, unique source assignments and original line ancestry.
- [ ] T012 Implement [financial ancestry and snapshots](data-model.md#5-financial-ancestry-and-snapshots) in `src/lib/db/schema.ts`. Extend `sales`, `sale_items` and `payments`. Preserve station 5.0 snapshots. Add exact return quantity fields, allocated cost, terminal evidence, unassigned collection marker and separate unsplit and original part uniqueness.
- [ ] T013 Create `drizzle/NNNN_restaurant_bill_split.sql` using the PM-assigned number. Update `drizzle/meta/_journal.json` after T010–T012. Install composite keys, deferred ancestry and parent checks, terminal uniqueness, allocation cascades, deferred financial references, forced tenant RLS, restrictive branch policies, minimum grants and applicable storage tracking. Preserve historical data. Use no embedded transaction boundaries.
- [ ] T014 Register scoped tables, operations and insert ownership in `src/lib/branches/{scope-coverage,operations,inserts}.ts`. Reuse `src/lib/db/{tenant-context,with-auth-tenant}.ts` and branch scope helpers. Require explicit tenant predicates throughout. Run T006–T009 and existing schema catalog, index and nullability tests against the journaled migration.

**Checkpoint**: Both allocation tables and all financial ancestry checks pass independently. This phase blocks every story.

## Phase 3: User Story 1 — Split by item and settle separately (Priority P1)

**Goal**: Create an item allocation and issue one independent invoice per selected guest.

**Independent test**: T7 contains one burger, one salad and three teas. Confirm KWD 3.250 and KWD 2.000 parts. Pay separately through both settlement directions.

### Mandatory failing tests

- [ ] T015 [P] [US1] Create `src/lib/pos/__tests__/restaurant-bill-split.test.ts`. Test exact source coverage, permitted precision, modifiers, notes, performers, withdrawn lines, duplicates, omissions, free items, capped discounts, stable remainders, posting ticks and cost conservation across six currencies.
- [ ] T016 [P] [US1] Create `src/app/api/__tests__/restaurant-bill-split.pglite.test.ts`. Cover saved open and unpaid closed dine-in eligibility, ownership, combined permissions, unsupported types, strict requests, versions, pure preview, full digest, unchanged-total component substitution, atomic confirmation and failed replacement.
- [ ] T017 [P] [US1] Create `src/app/api/__tests__/restaurant-bill-split-guards.pglite.test.ts`. Exercise conflicting header, customer, price, adjustment, item, cancellation, table ownership, grouping, unsplit checkout, Hold, Recall and direct void actions. Preserve authorized kitchen progress.
- [ ] T018 [P] [US1] Extend `src/lib/sales/__tests__/tenders.test.ts` and create `src/app/api/__tests__/split-payment-admission.pglite.test.ts`. Test both settlement entry points and later operations against [settlement contract §4](contracts/settlement-and-returns.md#4-shared-tender-and-reduction-rule). Include all eligible methods, mixed tender coverage, cash change, gift cards, store credit, on-account settlement and Customer Advances. Reproduce unsupported later method acceptance.
- [ ] T019 [P] [US1] Create `src/lib/sales/__tests__/split-payment-credit.pglite.test.ts`. Compare ordinary checkout, POS part checkout and Orders part checkout for equivalent customer and credit inputs. Require acceptance of an eligible customer without a configured limit. Preserve configured-limit behaviour, customer requirements, ordinary refusal responses and store-credit distinctions.
- [ ] T020 [P] [US1] Create `src/app/api/__tests__/restaurant-bill-split-on-account.pglite.test.ts`. Verify an accepted receivable settles only the selected restaurant part. Assert no invented collection, exact original invoice balance, unchanged other parts, successful replay, linked completion and later collection against the same invoice.
- [ ] T021 [P] [US1] Create `src/lib/sales/__tests__/split-payment-loyalty.test.ts` and `src/app/api/__tests__/split-payment-loyalty.pglite.test.ts`. Reproduce excessive redemption and floating-point earning errors. Cover program and tier changes, insufficient points, redemption minimum, pre-tip ceiling, additional tips, exact factor scales, balance revalidation and replay. Require 29 points for KWD 0.290 at `100.0000` and `1.00`.
- [ ] T022 [P] [US1] Create `src/app/api/__tests__/split-payment-terminal.pglite.test.ts`. Test full immutable preparation, separate command and financial keys, protected versions, revisioned evidence, ordered mixed legs, leading-zero references, changed intent refusal, terminal uniqueness, declines, partial approval, unknown results and manager resolution.
- [ ] T023 [P] [US1] Create `src/app/api/__tests__/restaurant-bill-split-settlement.pglite.test.ts`. Compare POS-first and Orders-first payment, operational close, B9 parity, original links, exact response fields, selected-part validation, receivables, ordinary checkout and replay after closure. Verify 422, 503, authorization loss and competing settled-part recovery.
- [ ] T024 [P] [US1] Create `src/app/api/__tests__/restaurant-bill-split-kitchen.pglite.test.ts`. Cover twenty submitted, held and partly submitted configurations and ten automatic failures. Verify counter rollback, first submission once, intermediate visibility, retained automatic batch, final departure, interrupted completion, recipe consumption, matching release and table reuse.
- [ ] T025 [P] [US1] Create `src/app/api/__tests__/restaurant-bill-split-accounting.pglite.test.ts`. Cover money, gift-card, customer credit, on-account and advance paths under enabled, disabled, missing-result, missing-component, failed and replayed posting. Reproduce missing positive COGS on a zero-price tracked product. Verify balanced vouchers, unique physical issuance and rollback.
- [ ] T026 [US1] Create `src/lib/pos/__tests__/restaurant-bill-split-concurrency.pg.test.ts` following `src/lib/pos/__tests__/shift-cash-concurrency.pg.test.ts`. Race different keys paying one part, POS versus Orders, competing last settlements and automatic first submission versus ordinary checkout and a shared-stock return. Verify counter-before-usage-before-inventory ordering, no deadlocks and exact committed effects.
- [ ] T027 [P] [US1] Create `src/app/api/__tests__/restaurant-bill-split-sale-detail.pglite.test.ts`. Verify authorized saved order, table, part number, accepted instructions, tenders, remaining receivable and change. Refuse unauthorized payment evidence and receipts for failed or pending operations.
- [ ] T028 [P] [US1] Create `src/components/pos/__tests__/BillSplitPanel.test.tsx` and `src/components/pos/__tests__/split-payment.test.tsx`. Cover eligibility, accessible quantity moves, complete preview, invalidated digest, selected-part payment, all applicable tender controls, terminal preparation, decline, uncertainty and ordinary checkout.
- [ ] T029 [P] [US1] Create `e2e/tests/ui-workflows/12-restaurant-bill-split.spec.ts`. Add failing workflows titled with `bill split` for POS and Orders in both directions, occupied T7, independent receipts, ordinary checkout, kitchen visibility, interrupted completion and table reuse. Verify discovery in `ui-workflows`.

### Implementation

- [ ] T030 [US1] Create `src/lib/pos/restaurant-bill-split.ts` after T015. Implement pure item allocation using `src/lib/money/{index,money,currencies}.ts`. Follow [data-model.md §§6–8](data-model.md#6-accepted-financial-projection) and [§10](data-model.md#10-quantity-inventory-and-cost). Normalize fractions, preserve accepted source evidence and allocate exact amounts, finite ticks and cost.
- [ ] T031 [US1] Implement T016 and T030 in `src/lib/validation/schemas/restaurant.ts`, `src/lib/validation/helpers.ts`, `src/lib/pos/restaurant-bill.ts` and new `src/app/api/restaurant-orders/[id]/split/route.ts`. Apply bounds before expansion, canonical SHA-256 digest, locked reconstruction, exact version checks, retained identities, transactional audit and `restaurant.split.save`.
- [ ] T032 [US1] Implement T017 in restaurant order, item, send, table, merge, held-sale and sale-detail routes. Centralize locked eligibility in `src/lib/pos/restaurant-bill.ts`. Preserve company-screen restrictions and preparation progress. Reject conflicting mutations, direct invoice void and unsplit fallback.
- [ ] T033 [US1] Implement T018 in `src/lib/sales/tenders.ts`, `src/lib/validation/schemas/{sales,restaurant}.ts` and `src/lib/pos/profile-rules.ts`. Use strict exact split inputs and one operation-aware tender rule. Preserve applicable customer, profile, gift-card, store-credit, receivable and Customer Advances behaviour.
- [ ] T034 [US1] Integrate T019–T020 in `src/app/api/sales/route.ts`, `src/app/api/restaurant-orders/[id]/route.ts` and `src/lib/pos/restaurant-bill.ts`. Reuse ordinary on-account admission unchanged. Preserve unlimited treatment without a configured limit. Record only the selected invoice's accepted receivable and derive restaurant settlement from its original association. Preserve current customer and balance handling.
- [ ] T035 [US1] Implement T021 in `src/lib/pos/restaurant-bill-split.ts` and both settlement writers. Apply [data-model.md §12, D2](data-model.md#d2-loyalty). Use exact scale-4 program and scale-2 tier coefficients. Enforce minimum, pre-tip maximum and protected point revalidation. Preserve original invoice movements and tier updates.
- [ ] T036 [US1] Implement T022 in `src/lib/validation/schemas/restaurant.ts`, the split route, `src/lib/pos/restaurant-bill.ts`, `src/lib/idempotency/server.ts` and `src/lib/utils/activity-log.ts`. Add `protect_payment`, `record_terminal_evidence` and `resolve_terminal_payment`. Preserve immutable intent, protected version, independent revision, resolver evidence and original attempt recovery.
- [ ] T037 [US1] Integrate T023–T026 and T033–T036 in both financial routes and `restaurant-bill.ts` and `restaurant-kitchen.ts`. Resolve authorized replay before mutable checks. Preserve existing customer operations and gift-card ordering. Reserve `INV` before triggered kitchen writes. Establish usage ownership before inventory. Abort completely on failure. Defer publication until commit.
- [ ] T038 [US1] Implement selected-part settlement in `src/app/api/sales/route.ts` and `src/app/api/restaurant-orders/[id]/route.ts`. Preserve `sale.create`, unsplit fingerprints and the merged B9 contract. Compare complete accepted evidence, reject client-selected posting quantities, verify protected attempts and issue one sale per part. Support operational close, closed Orders admission and exact response projections.
- [ ] T039 [US1] Implement T024 in `src/lib/pos/restaurant-kitchen.ts`, `src/lib/pos/restaurant-bill.ts` and `src/app/api/restaurant-orders/[id]/route.ts`. Submit outstanding original quantities once, save automatic batch identity, preserve intermediate work, apply final departure and verify all invoice links before completion. Consume recipes and release the matching table once.
- [ ] T040 [US1] Implement T025–T026 in the sale and Orders writers and `src/lib/accounting/auto-post.ts` through the shared `postIfEnabled`. Freeze source cost shares, consume assigned finite stock, ensure unique physical issuance and preserve zero-tick lines. Post saved COGS, including cost-only vouchers. Apply approved C2 and abort missing required results.
- [ ] T041 [US1] Implement T027 in `src/app/api/sales/[id]/route.ts`, `src/lib/sales/payment-order.ts` and `src/app/c/[slug]/pos/page.tsx`. Preserve authorized issue-time facts, instructions, tender ordering, remaining receivable and positive change. Reuse `printReceiptForSale`.
- [ ] T042 [US1] Create `src/components/pos/BillSplitPanel.tsx` after T028. Build source selection, moves, destinations, original order, table, numbered parts, complete financial preview and confirmation with ui-sdk. Convert touched `CartPanel.tsx` controls. Add paired restaurant, POS and error translations.
- [ ] T043 [US1] Implement the payment workflow in `src/components/pos/{POSPaymentModal,PendingAttemptDialog}.tsx`, `src/components/pos/types.ts` and `src/lib/pos/checkout-intent.ts`. Preserve eligible ordinary credit behaviour, exact inputs, ordered tenders, terminal instructions and pending states. Add paired `posCheckout` translations.
- [ ] T044 [US1] Integrate T029 in `src/app/c/[slug]/pos/page.tsx`, `src/app/c/[slug]/restaurant/orders/page.tsx`, `src/components/restaurant/OrderDetailDrawer.tsx` and `src/components/pos/TableSelector.tsx`. Share the panel and payment controls. Call `runPostSaleSteps` for completion only after the last invoice. Run T7 and ordinary checkout comparisons.

**Checkpoint**: US1 passes independently through both checkout entry points. Retain this as an internal milestone of the single integrated PR.

## Phase 4: User Story 2 — Equal division (Priority P1)

**Goal**: Divide the accepted bill exactly without multiplying physical stock.

**Independent test**: Divide KWD 10.000 among three guests and settle in reverse order.

### Mandatory failing tests

- [ ] T045 [P] [US2] Extend `src/lib/pos/__tests__/restaurant-bill-split.test.ts` with thirty indivisible equal cases across two to ten parts and six currencies. Exercise every remainder class, repeated cursor wraps, three one-unit contributions, separate discounts, mixed tax and original tip. Test AED 10.00, KWD 0.002 and KWD 0.003.
- [ ] T046 [P] [US2] Create `src/app/api/__tests__/restaurant-bill-split-equal.pglite.test.ts`. Verify exact reduced fractions, reverse payment, menu and cost changes, zero ticks, `0.333/0.333/0.334`, indivisible assignments, serial uniqueness and saved cost. Test the 50-part, 2,000-line and 128-digit limits and rejection of oversized expansion.
- [ ] T047 [P] [US2] Extend `src/components/pos/__tests__/BillSplitPanel.test.tsx` and `e2e/tests/ui-workflows/12-restaurant-bill-split.spec.ts`. Verify equal count controls, exact share labels, original quantity context, insufficient units, reverse payment, reopening and receipt visibility.

### Implementation

- [ ] T048 [US2] Implement equal allocation in `src/lib/pos/restaurant-bill-split.ts` after T045. Follow [data-model.md §9](data-model.md#9-equal-allocation). Use the continuous payable cursor, separate discount distribution, reconstructed gross and exact share projection.
- [ ] T049 [US2] Extend restaurant and sales schemas, the split route, `restaurant-bill.ts` and both settlement writers after T046 and T048. Validate expansion before construction. Bind fractions and posting evidence into preview and settlement. Preserve zero-tick financial shares and payment-order-independent costs.
- [ ] T050 [US2] Implement T047 in `src/components/pos/{BillSplitPanel,POSPaymentModal}.tsx`, `src/components/restaurant/OrderDetailDrawer.tsx` and paired restaurant and error translations. Show exact shares, numbered targets and actionable bound errors. Run equal payment through POS and Orders.

**Checkpoint**: Equal settlement preserves original quantities, component amounts, cost and deterministic remainder assignment.

## Phase 5: User Story 3 — Financial components (Priority P1)

**Goal**: Preserve all original financial components and separate guest-added adjustments.

**Independent test**: Compare the two-item KWD 9.950 example before and after splitting.

### Mandatory failing tests

- [ ] T051 [P] [US3] Extend `src/lib/pos/__tests__/restaurant-bill-split.test.ts` with thirty item cases and the combined sixty-bill matrix. Cover discounts, shared quantities, stable ties, saturation, zero weights, modifiers, exemptions, mixed taxes, fully discounted lines and both original-tip fallbacks.
- [ ] T052 [P] [US3] Create `src/app/api/__tests__/restaurant-bill-split-components.pglite.test.ts`. Compare both writers against every original component. Require KWD 0.600 and 0.400 discounts, 0.270 and 0.180 tax, and 0.300 and 0.200 original tips. Test additional tips, exact loyalty, free bills, zero-cost and positive-cost free lines, explicit zero confirmation and altered evidence.
- [ ] T053 [P] [US3] Extend `src/components/pos/__tests__/split-payment.test.tsx`, `src/app/c/[slug]/pos/__tests__/receipt-i18n.test.tsx` and the browser workflow. Test separate tips, discount reasons, tax inclusion labels, zero settlement, translated excess redemption refusal and historical receipt values.

### Implementation

- [ ] T054 [US3] Implement T051 in `src/lib/pos/{restaurant-bill-split,restaurant-bill}.ts`. Consume station 5.0's `allocateDiscount` and exact tax outputs. Apply capacity-aware largest remainders, stable ties, discount and included-tax capacities, eligible taxable weights and original-tip fallbacks.
- [ ] T055 [US3] Implement T052 in both settlement writers, `src/lib/validation/schemas/sales.ts` and `src/lib/pos/restaurant-bill.ts`. Persist original allocation, original tip, added tip and loyalty reduction. Require explicit zero settlement. Verify issued amounts plus reductions plus unpaid allocations equal original payable plus issued additional tips.
- [ ] T056 [US3] Implement T053 in `src/components/pos/{BillSplitPanel,POSPaymentModal}.tsx`, POS page and paired `posCheckout` and `print` translations. Show saved component evidence, distinct tips and zero-value confirmation. Run the complete sixty-bill comparison.

**Checkpoint**: Every component reconciles in both modes and all six currencies.

## Phase 6: User Story 4 — Editing and recovery (Priority P1)

**Goal**: Correct unpaid allocations and recover partly settled tables without invalidating any invoice.

**Independent test**: Undo a three-part bill, confirm a replacement, settle one guest and redistribute the remaining balance on another device.

### Mandatory failing tests

- [ ] T057 [P] [US4] Create `src/app/api/__tests__/restaurant-bill-split-edit.pglite.test.ts`. Cover twenty replacements and undo operations, retained UUIDs, changed quantities and modes, fresh digest requirements, stale and future versions, rollback, audit and exact restoration.
- [ ] T058 [P] [US4] Create `src/lib/pos/__tests__/restaurant-bill-split-residual.test.ts`. Test inherited fractions, repeated equal-to-item redistribution, sparse numbering, remaining ticks and cost, zero-value replacements, included-tax reconstruction and rational overflow. Reproduce the twelve-unit residual counterexample in [data-model.md §11](data-model.md#11-editing-and-q4-redistribution).
- [ ] T059 [P] [US4] Create `src/app/api/__tests__/restaurant-bill-split-redistribute.pglite.test.ts`. Require `manageSales`, merge of all unpaid parts, direct redistribution of a single remaining part, distinct digests, scopes and audits. Verify KWD 6.666 becomes two KWD 3.333 allocations and earlier invoices remain unchanged.
- [ ] T060 [P] [US4] Create `src/app/api/__tests__/restaurant-bill-split-recovery.pglite.test.ts`. Test authorized running and detail projections, outstanding zero-value parts, all split states, exact stored attempts, concealed reads, audit rollback, manager review, immutable terminal decisions and M1 closed-opening reconciliation. Replay after opening, staff, inventory and balance changes.
- [ ] T061 [US4] Extend `src/lib/pos/__tests__/restaurant-bill-split-concurrency.pg.test.ts` after T026. Race settlement against replacement, undo, cancellation and redistribution. Race competing terminal protection and resolution. Require one committed financial result and no silently overwritten allocation.
- [ ] T062 [P] [US4] Extend `src/lib/pos/__tests__/checkout-intent.test.ts`, `src/components/pos/__tests__/RunningBillsModal.test.tsx` and `BillSplitPanel.test.tsx`. Test independent bill attempts, restored operation and payload, retained unknown outcomes, permission-based actions, direct redistribution, sparse numbering and completion-only recovery.
- [ ] T063 [P] [US4] Create `src/app/api/__tests__/restaurant-bill-split-realtime.pglite.test.ts` and extend the browser workflow. Test scoped post-commit events, rollback silence, lost and duplicate notifications, twenty interruptions or competing operations and ten connectivity interruptions. Verify preserved offline conflicts and no offline split invoice or receipt.

### Implementation

- [ ] T064 [US4] Implement T057 in `src/lib/pos/restaurant-bill.ts`, the split route and restaurant schema. Require full fresh replacement and exact versions. Implement `restaurant.split.undo`. Preserve original service, financial and audit facts.
- [ ] T065 [US4] Implement T058 in `src/lib/pos/restaurant-bill-split.ts`. Repartition only saved unpaid quantities, monetary components, inventory ticks and cost. Apply the [residual tax fallback](data-model.md#residual-tax-fallback). Preserve paid identities and assign available replacement numbers deterministically.
- [ ] T066 [US4] Implement T059 after T065 in the split route, `restaurant-bill.ts`, restaurant schema and `src/lib/utils/activity-log.ts`. Add `merge_unpaid` and `resplit_unpaid` with `restaurant.split.merge` and `restaurant.split.resplit`. Permit direct single-part redistribution. Include settled rows in technical bounds and audit each action separately.
- [ ] T067 [US4] Implement T060–T061 in restaurant list, detail and split routes, `restaurant-bill.ts`, `src/lib/idempotency/server.ts` and `src/lib/pos/checkout-intent.ts`. Recover original financial results before new admission. Preserve protected intent and reviewer evidence. Implement M1 reviewed late activity with original opening and closure locks and unchanged submitted figures.
- [ ] T068 [US4] Implement T063 in `src/lib/effects/scope.ts`, `src/lib/websocket/{broadcast,events,server}.ts`, `src/hooks/useRealtimeData.ts` and both settlement routes. Publish only authorized committed identities. Reuse 5.0's 15-second reconciliation and full reload within 60 seconds. Preserve conflicting offline evidence.
- [ ] T069 [US4] Implement T062 in `src/components/pos/{BillSplitPanel,RunningBillsModal,TableSelector}.tsx`, `src/components/restaurant/OrderDetailDrawer.tsx`, Orders page and paired restaurant translations. Show original, issued and outstanding amounts. Support replacement, undo, merge and direct redistribution. Preserve stable numbering and historical counts.
- [ ] T070 [US4] Implement recovery in POS and Orders pages, `src/components/pos/{PendingAttemptDialog,POSPaymentModal}.tsx` and paired `posCheckout` and error translations. Distinguish stale, protected, uncertain, declined, awaiting-completion and completed states. Disable disconnected operations and printing. Require original attempt recovery before another collection.

**Checkpoint**: Paid invoices remain immutable. Authorized unpaid redistribution and all recovery paths preserve financial and kitchen history.

## Phase 7: User Story 5 — Shift reconciliation (Priority P1)

**Goal**: Count actual retained money in the applicable collecting shift.

**Independent test**: Reconcile KWD 20.000 opening cash with mixed part tenders, change, subsequent collections and refunds.

### Mandatory failing tests

- [ ] T071 [P] [US5] Create `src/app/api/__tests__/split-payment-later.pglite.test.ts`. Reproduce later noncash misattribution and unsupported later method acceptance. Cover invoice outstanding, eligible cash, protected card and KNET, bank transfer, balance-backed `creditAmount`, unsupported `gift_card`, monetary `credit`, manual `online`, loyalty and extra tip. Verify replay, advance disposition, rollback and unchanged restaurant settlement.
- [ ] T072 [P] [US5] Create `src/app/api/__tests__/restaurant-bill-split-shift.pglite.test.ts` and extend `src/lib/utils/__tests__/shift-drawer.test.ts`. Run twenty shift cases covering T7, cash change, advances, gift cards, store credit, receivables, later collections, voids, negative rows, refund fallback, legacy null attribution, B8, late activity and historical snapshots.
- [ ] T073 [US5] Extend `src/lib/pos/__tests__/restaurant-bill-split-concurrency.pg.test.ts` after T061. Race cash settlement and later cash collection against opening closure. Verify opening-first serialization and retained protection for unresolved work.
- [ ] T074 [P] [US5] Create `src/components/pos/__tests__/split-payment-shift.test.tsx` and extend the browser workflow. Compare shift detail, `ShiftCloseModal`, stored closing results and sales history. Verify one outstanding order, unpaid zero-value parts, B8, collecting-opening attribution and separate approved late activity.

### Implementation

- [ ] T075 [US5] Implement T071 in `src/app/api/sales/[id]/payments/route.ts`, `src/lib/validation/schemas/sales.ts`, `src/lib/sales/tenders.ts` and existing invoice outstanding helpers. Preserve `payment.create`. Validate the selected invoice, existing customer balance and eligible later methods. Stamp the collecting opening or explicit unassigned marker. Preserve terminal evidence and shared posting.
- [ ] T076 [US5] Implement T072–T073 in `src/lib/pos/{open-shift,shift-drawer-cash}.ts` and `src/lib/utils/pos-calculations.ts`. Reuse `loadShiftDrawerEntry`, `computeShiftDrawerSummary` and `computeShiftKeptByMethod`. Respect explicit collection attribution, unassigned split collections, legacy fallback, actual money kept and mandatory open cash shifts.
- [ ] T077 [US5] Integrate T072–T073 in `src/app/api/pos-opening-entries/[id]/route.ts`, `[id]/close/route.ts` and `src/app/api/pos-daily-summary/route.ts`. Apply B8 to one original bill. Keep unpaid zero-value parts visible. Preserve submitted cutoffs, block unresolved financial work and show approved late activity separately.
- [ ] T078 [US5] Implement T074 in `src/components/pos/{ShiftCloseModal,PaymentMethodReconciliationTable}.tsx`, POS daily summary, sales page and paired POS and sales translations. Preserve exact per-method totals, outstanding bills and authorized later collection controls. Verify every shift case.

**Checkpoint**: Shift detail and closing figures agree with actual retained money by method.

## Phase 8: User Story 6 — Receipts, returns and reporting (Priority P2)

**Goal**: Print and return an individual guest's invoice without changing the other obligations.

**Independent test**: Reprint after table reuse. Process a partial invoice return. Verify exact remaining quantities, method limits, inventory and operational reporting.

### Mandatory failing tests

- [ ] T079 [P] [US6] Extend `src/lib/sales/__tests__/return-amount-quantity.test.ts` and `split-payment-loyalty.test.ts`. Cover rational returns, one-third increments of two gross fils and one discount fils, included and exclusive tax, cumulative loyalty reduction, zero basis, final tip residual, zero monetary increments, posting ticks and saved cost. Require one earned point returned in halves to reverse zero then one.
- [ ] T080 [P] [US6] Create `src/app/api/__tests__/restaurant-bill-split-returns.pglite.test.ts`. Exercise twenty partial, repeated, full and equal-share returns. Test original branch authority, unrelated claims, receivable reductions, later collections, store credit and method caps. Reproduce cash opening failures for explicit, mixed, automatic and single-method allocations. Test missing, closed, foreign, unreadable and insufficient drawers.
- [ ] T081 [US6] Extend `src/lib/pos/__tests__/restaurant-bill-split-concurrency.pg.test.ts` after T073. Race simultaneous claims against the same remaining quantity and cash refund against opening closure. Prove serialized quantity, tender, drawer, cost and stock consumption.
- [ ] T082 [P] [US6] Extend `src/app/api/__tests__/restaurant-bill-split-sale-detail.pglite.test.ts` and `src/app/c/[slug]/pos/__tests__/receipt-i18n.test.tsx`. Cover thirty originals and thirty reprints, historical part identity, changed menu and table, exact fractions, zero ticks, gross tender ordering, later collections, payment visibility, change, COPY, escaping, locale and paper formats.
- [ ] T083 [P] [US6] Create `src/app/api/__tests__/restaurant-bill-split-reporting.pglite.test.ts`. Prepare twenty original orders and sixty original invoices with multiple tenders, returns, additional tips, loyalty, receivables, advances and different periods. Verify independent aggregates, rational quantities, original branch filters, unassigned collections, invoice relationships and scoped refund rows and counts.
- [ ] T084 [P] [US6] Extend `src/app/c/[slug]/pos/__tests__/cart-quantity-return.test.tsx` and the browser workflow. Test invoice lookup, authorized reprint, exact return picker quantities, remaining method limits, zero-tick shares, linked history and responsive reports.

### Implementation

- [ ] T085 [US6] Implement T079 in `src/lib/sales/{return-amount,refund-consumption}.ts` and `src/lib/pos/restaurant-bill-split.ts`. Follow [data-model.md §13](data-model.md#13-partial-and-final-returns). Calculate cumulative nonnegative contributions, reconstruct gross, apply loyalty reduction and final tips, reverse cumulative earned points, floor stock ticks and round saved cost. Preserve zero-value quantity progress.
- [ ] T086 [US6] Implement T080–T081 in `src/app/api/sales/route.ts`, the sale schema and `src/lib/sales/{tenders,refund-consumption,return-replay}.ts`. Preserve `sale.return`, original invoice ancestry, rational return quantity and the opening-before-invoice hierarchy. Reserve `RTN` before triggered writes and inventory. Use existing refund channels, plans, prior consumption and split validation.
- [ ] T087 [US6] Complete T080–T081 in sale and refund routes, `src/lib/pos/shift-drawer-cash.ts` and `src/lib/accounting/auto-post.ts`. Require the previously locked readable drawer for final positive cash shares. Persist original links, balance adjustments, full reversal history, stock, saved cost, shared posting and transactional audit. Explicitly qualify refund reads and joins. Preserve every other invoice and kitchen operation.
- [ ] T088 [US6] Implement T082 in `src/app/api/sales/[id]/route.ts`, `src/lib/sales/payment-order.ts`, POS page and `src/components/restaurant/OrderDetailDrawer.tsx`. Use `printReceiptForSale` and the station 5.3 browser path. Print saved values, exact shares and tender identities. Distinguish later collections. Capture locale, escape text and apply translated COPY. Preserve `thermal_58mm`, `thermal_80mm` and `a4`.
- [ ] T089 [US6] Implement T083 in `src/lib/reports/{sales,business-specific}.ts` and applicable table-turnover, sales-by-item, sales-summary and payment-collection API routes. Keep `getTableTurnover` on original operational orders. Aggregate invoices, payments and returns separately. Sum financial fractions exactly and retain zero-tick lines. Reconcile issues, returns, advances and receivables across their own dates.
- [ ] T090 [US6] Implement T084 in POS page, `src/components/pos/{ReturnLookupModal,CartPanel}.tsx`, `src/components/pos/types.ts`, sales list and detail, `OrderDetailDrawer.tsx` and applicable restaurant and sales reports. Preserve invoice-linked return selection and bidirectional history. Convert touched controls to ui-sdk and complete paired sales, print, report and error translations.

**Checkpoint**: Every issued part is independently printable and returnable. Original operational counts and financial aggregates reconcile.

## Phase 9: Integrated verification and delivery

**Purpose**: Verify the complete station as one heavy feature change.

- [ ] T091 Add failing cross-cutting assertions where needed in `e2e/tests/ui-workflows/12-restaurant-bill-split.spec.ts` and `src/app/api/__tests__/restaurant-bill-split.pglite.test.ts`. Complete every changed-screen language and viewport combination. Measure accepted preview and confirmation limits. Verify bounded reads and rejection before expansion. Record PM-confirmed technical limits in `specs/009-bill-split/plan.md`.
- [ ] T092 Correct T091 failures in the applicable production files and translations. Run [quickstart.md §§1–21](quickstart.md#1-prerequisites) against isolated local fixtures. Run `npx playwright test --list --project=ui-workflows` and `npx playwright test --project=ui-workflows --grep "bill split"`. Confirm discovery, package outcomes, SC-001–014 sample counts, monetary differences, ordinary credit parity, posting counts and recovery results.
- [ ] T093 Run `npx jest --ci --runInBand --runTestsByPath src/lib/pos/__tests__/restaurant-bill-split-concurrency.pg.test.ts` against the verified disposable `TEST_PG_URL`. Confirm execution of all K2 cases from T026, T061, T073 and T081. Record actual independent connections, barriers and committed results. A skipped suite supplies no evidence.
- [ ] T094 Recheck `drizzle/NNNN_restaurant_bill_split.sql`, `drizzle/meta/_journal.json`, `src/lib/db/schema.ts`, `src/lib/branches/scope-coverage.ts` and `src/lib/billing/delete-tenant.ts`. Verify the PM-assigned number, journal order, populated upgrade, direct cascades, deferred checks and unchanged deletion service. Prepare the PR's **Data change** statement.
- [ ] T095 Run `npx tsc --noEmit --incremental false -p .`, `npx eslint .`, `npm run validate:migrations` and `npx jest --ci`. Require zero TypeScript and ESLint errors and successful migration validation. Rerun load-only failures independently by exact test path. Record and disclose both results.
- [ ] T096 Conduct integrated heavy review under `.specify/memory/constitution.md` and `docs/pospay/PIPELINE.md`. Apply `clean-code-guard`, `test-guard`, `docs-guard` and `waleed-security-reviewer`. Under K3, use independent Codex sol read-only review for MiniMax work followed by non-MiniMax debate. Use M4 review for Codex-authored implementation. Record findings and dispositions.
- [ ] T097 For each accepted review finding, add a reproducing failure in the applicable test file before correcting the production path. Rerun affected tests, all four gates and relevant review checks. Preserve the three-round local limit unless the owner permits more.
- [ ] T098 Have the lead inspect the complete diff, commit the integrated station 5.1 change and open **one heavy feature PR** through `pospay`. Include package A–F evidence, final decisions, migration number, **Data change**, quickstart, acceptance results, K2 execution, four gates, load-only disclosures and review dispositions. Exclude `.env*` and `graphify-out/`. Implementers never commit or push.
- [ ] T099 Have the PM request GitHub Codex review with `@codex review`. Resolve actionable findings with reproducing tests. Repeat affected package tests and all four gates. Verify CI and review disposition against the exact final PR head.
- [ ] T100 Have the PM verify migration order, final decision compliance, independent package outcomes, complete acceptance evidence and green CI before merging the single feature PR. Ops performs read-only post-merge container, migration, log, `/api/health` and `/login` checks. Record actual outcomes without unapproved production changes.

**Checkpoint**: All stories and packages pass together under the required migration, review and CI gates.

## Dependencies and execution order

### Phase dependencies

| Phase | Depends on | Completion condition |
|---|---|---|
| 1 — Setup | Merged 5.0, shared accounting helper and payments prerequisites | T001–T005 complete. |
| 2 — Foundation | Phase 1 | T006–T014 pass. Blocks every story. |
| 3 — US1 | Foundation | Item allocation, financial admission, settlement and cashier workflow pass. |
| 4 — US2 | US1 allocation, financial and UI interfaces | Equal allocation and finite assignment pass. |
| 5 — US3 | US1 and US2 allocation interfaces | Both modes preserve every accepted component. |
| 6 — US4 | US1 settlement and protection, US2–US3 exact allocation | Editing, redistribution and recovery pass. |
| 7 — US5 | US1 settlement and US4 recovery | F3 and later collection reconciliation pass. |
| 8 — US6 | US1–US3 financial evidence, US4 history, US5 drawer and collections | Returns, receipts and reporting pass. |
| 9 — Verification | All six stories and packages A–F | T091–T100 complete. |

### Implementation dependency graph

```text
Merged 5.0 + postIfEnabled + payments prerequisites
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
    +-- T027–T029 -------------------> T041–T044  US1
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

1. Write independent tests against the accepted contract.
2. Confirm the failing assertions demonstrate the missing behaviour or incorrect amount.
3. Implement the exact calculation and validation before financial integration.
4. Integrate transactional services before UI workflows.
5. Execute focused tests and the independent story scenario.
6. Preserve earlier passing tests throughout subsequent work.
7. Keep implementation commits under the lead's control.

For existing behaviour that must remain unchanged, establish a passing parity baseline and add failing split-integration cases.

### Shared-file serialization

Serialize changes to:

- `src/lib/db/schema.ts`.
- `src/lib/pos/restaurant-bill-split.ts`.
- `src/lib/pos/restaurant-bill.ts`.
- `src/lib/pos/restaurant-kitchen.ts`.
- `src/lib/pos/checkout-intent.ts`.
- Both settlement routes and the split command route.
- Shared validation and financial helpers.
- POS and Orders screens.
- The shared K2 suite.
- The browser workflow.
- Paired translation namespaces.

Do not run implementation tasks concurrently when their actual merged file sets overlap.

## Parallel execution examples

### User Story 1

Independent tests after foundation:

```text
T015  Item allocation
T016  Preview and confirmation
T017  Order and table protection
T018  Tender eligibility
T019  Existing credit parity
T020  On-account invoice lifecycle
T021  Loyalty exactness
T022  Terminal protection
T023  Settlement parity
T024  Kitchen and completion
T025  Accounting and stock
T026  Genuine settlement and inventory races
T027  Saved sale detail
T028  Component workflow
T029  Browser workflow
```

Begin each implementation only after its corresponding test evidence is established.

### User Story 2

T045, T046 and T047 can proceed independently on separate files.

Complete T048 before T049. Integrate T050 after the equal allocation contract passes.

### User Story 3

T051, T052 and T053 can proceed independently.

Complete T054 before T055. Verify T056 against both modes.

### User Story 4

T057, T058, T059, T060, T062 and T063 can proceed on separate files.

Serialize T061 with the existing K2 suite.

T064 and T065 can proceed independently when their file sets remain separate. T066 depends on both.

### User Story 5

T071, T072 and T074 can proceed independently.

Serialize T073 with the K2 suite.

T075 and T076 can proceed on separate files after their respective tests. T077 integrates the results before T078.

### User Story 6

T079, T080, T082, T083 and T084 can proceed independently across separate files.

Serialize T081 with the K2 suite.

T085, T088 and T089 can proceed on independent files after their tests. T086 and T087 require the return calculations. Integrate the shared presentation workflow in T090.

## Implementation strategy

### Internal milestones

1. Clear the two implementation dependencies.
2. Complete Package A and its migration and isolation evidence.
3. Complete US1, including protected settlement, separate invoices, inventory, GL, kitchen and completion recovery.
4. Run the T7 independent scenario and ordinary checkout comparison.
5. Complete US2 and demonstrate equal-share conservation.
6. Complete US3 and verify every financial component.
7. Complete US4 and verify authorized redistribution and recovery.
8. Complete US5 and verify collecting-opening attribution.
9. Complete US6 and verify returns, receipts and reporting.
10. Run integrated acceptance, K2, gates and independent heavy review.
11. The lead opens one feature PR. The PM requests GitHub Codex review and controls merge.

### Package acceptance

| Package | Required independent evidence |
|---|---|
| A | Populated upgrade, RLS, explicit scope, financial ancestry and tenant deletion. |
| B | Sixty bills, six currencies, remainder classes, rational quantities, bounded previews and remaining-balance conservation. |
| C | Eligible tender matrix, ordinary credit parity including unlimited unconfigured customers, exact loyalty, terminal preparation and verified recovery. |
| D | Thirty settlement sequences, twenty kitchen configurations, ten failed submissions, financial parity, inventory, GL and completion. |
| E | Twenty shifts, twenty returns and the twenty-order, sixty-invoice reporting rehearsal. |
| F | Thirty original receipts, thirty reprints, eight responsive combinations, authorized realtime recovery and ten connectivity interruptions. |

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

All production changes have preceding mandatory test tasks. Task IDs remain sequential. Story labels appear within the corresponding story phases.

## Coverage

| Requirement | Tasks | Verification |
|---|---|---|
| FR-001 | T016, T031, T042 | Eligible saved dine-in order and valid table ownership. |
| FR-002 | T015–T016, T030–T031, T045–T050 | Owner-approved item and equal modes. |
| FR-003 | T016–T017, T031–T032, T039 | One original order, table and kitchen history. |
| FR-004 | T015, T028, T030, T042 | Whole-line and permitted positive quantity moves. |
| FR-005 | T015, T027, T030, T041 | Accepted source identity, price, instructions and financial treatment. |
| FR-006 | T015–T016, T030–T031 | Complete exact source coverage and invalid-assignment rejection. |
| FR-007 | T045–T050, T082, T088–T089 | Exact financial shares independently of physical divisibility. |
| FR-008 | T016, T028, T031, T042, T047, T050 | Complete preview and numbered component presentation. |
| FR-009 | T016, T031, T057, T064 | Atomic confirmation without financial or kitchen effects. |
| FR-010 | T006, T010, T031, T059, T066 | Stable part identities, numbers and issued evidence. |
| FR-011 | T016, T023, T031, T038, T052, T055 | Server authority and exact discrepancy rejection. |
| FR-012 | T015, T030, T045, T048, T051–T055 | K1 precision, integer minor units and scale 3 storage. |
| FR-013 | T002, T015, T030, T051–T055 | Accepted ring-time projection and original-line half-up rounding. |
| FR-014 | T015, T045, T051–T055 | Exact component conservation and nonnegative amounts. |
| FR-015 | T015, T030, T051, T054 | Capacity-aware floors, largest remainders and stable ties. |
| FR-016 | T015, T030, T051–T056 | Quantity allocation, shared original tip and invoice-only added tip. |
| FR-017 | T051–T055 | Fixed and percentage discount applied once with original reason. |
| FR-018 | T045, T051–T055 | Exemptions, included and exclusive tax conservation. |
| FR-019 | T051, T054 | Discounted, gross and equal tip fallback weights. |
| FR-020 | T030, T048, T051, T054 | Preserve future accepted charge components without introducing calculation. |
| FR-021 | T045–T050 | Quotient and ascending first-part remainder assignment. |
| FR-022 | T045, T048, T051, T054 | Continuous cursor and separate discount reconstruction. |
| FR-023 | T045–T050, T052–T056 | Equal eligibility and explicit non-empty zero settlement. |
| FR-024 | T046–T050, T057–T060, T064–T067 | Reproducible allocations and stable recalculation. |
| FR-025 | T057, T062, T064, T069 | Editing, count and mode changes and undo before settlement. |
| FR-026 | T057, T064 | Original bill restoration and retained audit. |
| FR-027 | T017, T032, T057, T064 | Undo before underlying bill changes. |
| FR-028 | T017, T032, T058–T059, T065–T066, T069 | Issued freeze, manager merge and direct single-part redistribution. |
| FR-029 | T019–T020, T023, T034, T038, T052, T055 | Zero and authorized receivable invoices count as settlement. |
| FR-030 | T016, T023, T026, T031, T037–T038, T057, T061, T067 | Locked version, allocation and payment checks. |
| FR-031 | T060, T062–T063, T067–T070 | Authorized running bills, events and recovered invoice evidence. |
| FR-032 | T022, T036, T060–T063, T067, T070 | Definite failure, protected uncertainty and verified recovery. |
| FR-033 | T006–T007, T012–T013, T023, T038, T041 | Exactly one independent original sale and receipt per issued part. |
| FR-034 | T018, T023, T028–T029, T033, T038, T043–T044 | Arbitrary payment order and eligible multiple tenders. |
| FR-035 | T018–T023, T033–T038 | Existing profile, customer, tender, credit and financial permissions. |
| FR-036 | T019–T020, T034, T038, T071, T075 | Existing on-account admission, unlimited unconfigured customer, invoice-specific receivable and later collection. |
| FR-037 | T018, T021, T025, T033–T035, T038, T079, T085–T087 | Atomic gift-card and store-credit consumption, exact loyalty and cumulative reversals. |
| FR-038 | T052, T055–T056, T083, T089 | Original allocations, loyalty, additional tips, payments and change reconciled separately. |
| FR-039 | T018, T033, T038, T071, T075 | Full coverage, authorized change and Customer Advances. |
| FR-040 | T022–T026, T036–T040, T060–T061, T067 | Replay and single committed financial effect under competition. |
| FR-041 | T017, T023, T029, T032, T038, T044 | POS and Orders parity and explicit part selection. |
| FR-042 | T020, T023–T024, T038–T039, T060, T067, T069 | Occupied table and correct remaining allocation. |
| FR-043 | T024, T029, T039, T044, T060, T067, T070 | Verified linked completion and recovery. |
| FR-044 | T024–T026, T039–T040, T046, T048–T049, T079, T085–T087 | Stock, saved cost, recipe ownership and exact reversal. |
| FR-045 | T016, T024, T031, T057, T064 | Allocation commands preserve kitchen work. |
| FR-046 | T024, T026, T037, T039 | First automatic submission and full rollback. |
| FR-047 | T024, T039 | Intermediate settlement preserves preparation visibility. |
| FR-048 | T024, T039, T044 | Final departure and retained automatic batch visibility. |
| FR-049 | T024, T080, T082, T087–T088 | Financial shares, printing and returns preserve preparation. |
| FR-050 | T025, T040, T071–T077, T080–T081, T087 | Open cash shift, drawer admission and approved conditional posting. |
| FR-051 | T071–T072, T075–T077, T080, T087 | F3 actual money kept by method, change, voids and refund treatment. |
| FR-052 | T072–T078 | Detail, close and collection attribution agreement. |
| FR-053 | T072, T074, T077–T078 | One outstanding order under B8. |
| FR-054 | T079–T080, T084–T087, T090 | Authorized invoice-specific returns using saved evidence. |
| FR-055 | T046, T079–T081, T085–T087 | Exact remaining quantities, posting ticks and cost caps. |
| FR-056 | T071–T072, T079–T081, T085–T087 | Remaining tender caps, financial disposition and mandatory cash drawer guard. |
| FR-057 | T017, T032, T080, T086–T087 | Original invoice retained without reopening or changing other parts. |
| FR-058 | T083, T089–T090 | Separate order, invoice, payment and return aggregates. |
| FR-059 | T027, T041, T060, T067, T082–T084, T088–T090 | Authorized bidirectional financial history. |
| FR-060 | T027, T041, T082, T088 | Original order, table, part and invoice on each receipt. |
| FR-061 | T027, T041, T047, T050, T082, T088 | Item instructions and exact financial shares. |
| FR-062 | T052–T056, T082, T088 | Saved components, authorized tender evidence, credit and change. |
| FR-063 | T005, T027, T041, T082, T088 | Station 5.3 browser printing, formats, COPY and failure handling. |
| FR-064 | T016–T019, T022–T023, T031–T038, T059, T066, T080, T086 | Effective restaurant, checkout, manager and return permissions. |
| FR-065 | T006–T014, T016–T019, T023, T027, T071, T080, T083 | Tenant, company, business, branch and financial ancestry. |
| FR-066 | T007–T009, T014, T027, T060, T063, T067–T068, T080, T082–T083 | Concealed reads, writes, replay, receipts, reports and events. |
| FR-067 | T016, T022–T024, T031, T036–T039, T059–T060, T066–T067, T075, T087 | Transactional financial and operational audit. |
| FR-068 | T016, T057–T060, T064–T067 | Before and after allocations, undo history and single success per command. |
| FR-069 | T017, T032, T063, T068, T070 | Online-only split operations and no offline fallback. |
| FR-070 | T060, T062–T063, T067–T070 | Reconnect verification and preserved conflicting offline evidence. |
| FR-071 | T028–T029, T042–T044, T047, T050, T053, T056, T062, T069–T070, T074, T078, T082, T084, T088, T090–T092 | Arabic RTL and English LTR coverage. |
| FR-072 | T005, T029, T047, T053, T063, T074, T084, T091–T092 | Eight screen combinations, contained scrolling and minimum targets. |
| FR-073 | T028–T029, T042, T047, T062, T074, T084, T090–T092 | Smaller complete phone tables with internal scrolling. |
| FR-074 | T005, T029, T053, T074, T082, T084, T088, T090–T092 | Latin digits, Gregorian dates and tenant settings. |
| SC-001 | T015, T045, T051–T056, T092 | Sixty bills across six currencies with zero component difference. |
| SC-002 | T045–T050, T092 | Thirty indivisible equal splits across two to ten parts. |
| SC-003 | T015–T016, T030–T031, T051–T056, T092 | Thirty item splits with exact quantity coverage. |
| SC-004 | T057, T064, T069, T092 | Twenty edits and undo operations without financial effects. |
| SC-005 | T020, T023–T026, T029, T037–T044, T046, T052, T092 | Thirty settlement sequences and no whole-bill sale. |
| SC-006 | T022–T026, T060–T063, T067–T070, T073, T081, T092–T093 | Twenty interrupted or competing operations without duplicate effects. |
| SC-007 | T024, T026, T037, T039, T092–T093 | Twenty kitchen configurations and ten failed submissions. |
| SC-008 | T071–T078, T080, T087, T092 | Twenty shifts with zero difference between actual kept money and close. |
| SC-009 | T079–T081, T085–T087, T090, T092–T093 | Twenty returns within original entitlements. |
| SC-010 | T027, T041, T082, T084, T088, T092 | Thirty originals and thirty matching explicit reprints. |
| SC-011 | T083, T089–T090, T092 | Twenty original orders and sixty independently reconciled original invoices. |
| SC-012 | T004, T006–T009, T014, T016–T020, T022–T025, T027, T059–T063, T071–T072, T080, T082–T083, T091–T092 | Two tenants with two branches each and no unauthorized disclosure or changes. |
| SC-013 | T029, T047, T053, T062–T063, T074, T084, T091–T092 | Eight language and viewport combinations per changed screen. |
| SC-014 | T060, T062–T063, T067–T070, T092 | Ten connectivity interruptions with complete allocation recovery and no duplicate collection. |
