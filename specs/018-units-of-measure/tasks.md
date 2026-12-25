---
description: "Dependency-ordered implementation and acceptance tests for Station 6.1"
---

# Tasks: Station 6.1 — Units of measure and automatic conversion

**Feature** `018-units-of-measure`  
**Target** `specs/018-units-of-measure/tasks.md`  
**Branch** `inv/6.1-uom-spec`  
**Tier** Heavy — money, inventory integrity and tenant isolation  
**Constitution** v1.1.1  
**Inputs** [spec.md](./spec.md), [plan.md](./plan.md), [constitution.md](../../.specify/memory/constitution.md), [LOCK_ORDER.md](../../docs/pospay/LOCK_ORDER.md), [PIPELINE.md](../../docs/pospay/PIPELINE.md)

**Status**: Reconciled 2026-12-25 (63/159 tasks closed; 96 open — `T067` and `T069` FROZEN at Owner Gate `G3`) on `pospay/main @ 17d4ad85e88d4db719d7efa42810223af29a4036` (`190` contiguous migrations `0000..0189`). Documentation-only reconciliation; no `src/`, `drizzle/`, `messages/`, or `021` files were modified.

Merged PRs & QA receipts:

- Spec, critique & analysis: PR #363 (`6094b06a8`), PR #366 (`d9d59a3bc`).
- 6.1-A foundation & legacy fix: PR #388 (`03edf032d`, `0183_units_of_measure.sql`), PR #389 (`13bb9d0a9`, `0184_uom_legacy_lines_unguarded.sql`).
- 6.1-B slices: Slice 2A PR #418 (`407cbfc51`), Slice 2B PR #421 (`ec6a87e7d`), Slice 2C PR #427 (`3193f148d`), Slice 2D (`035 T047` / `PM70`) PR #435 (`17d4ad85e`) + QA `JOB #41` (PG `18.7`, `6/6` suites `46/46 PASS`, `0` unexpected deadlocks, `TEARDOWN_OK=True`), Slice 2E PR #439 (`6ea60431d`), return previews PR #442 (`77e72e003`), supplier returns PR #446 (`d320549b9`), Slice 2H layaways PR #450 (`895bd2041`), Slice 2I purchase/receipt cancellation PR #456 (`d61f9a23b`), Wave-2 Slice 2J `ReturnUnitSelector` PR #457 (`e847dc8c2`), Wave-2 Slice 2K wiring PR #468 (`41e02ee12`).
- Live PG `18.7` concurrency receipt for `T051` (partial — see row below): QA `JOB #38` (`pospay-qa-pg18-job38-t051`, `pospay/main @ 6d9d6c60d`, `receipt-concurrency.pg.test.ts` `1/1 PASS`, `0` deadlocks, `24`/`144`/`240` pcs, `6.000`/`36.000`/`60.000 KWD`, `TEARDOWN_OK=True`; uses `Promise.all` without deterministic barrier or `pg_blocking_pids`).

Open / frozen at reconciliation (2026-12-25):

| Task(s) | State | What is missing / frozen |
| --- | --- | --- |
| `T067`, `T069` | `[ ]` FROZEN | Owner Gate `G3` (`Rejected("approval request failed")`) — zero retry, bypass, alternate session, parser activation, or structured hold rollout |
| `T003`, `T004` | `[ ]` partial / open | `sales/route.ts` & `split-issuance.ts` restaurant handoffs open (`T003`); no Next.js/ui-sdk reading receipt (`T004`) |
| `T024`, `T029`, `T030`, `T031`, `T034` | `[ ]` partial | `app-user-grant-expectations.ts` not updated in PR #388/#389 (`T024`); `stock-transfers/[id]/route.ts:633` row-by-row lock (`T029`); `legacy-compatibility.pglite.test.ts` lacks full HTTP `uomContractVersion` matrix (`T030`); `ambiguousIdentifiers` / customised mapping outputs unasserted (`T031`); 6 of 7 test-support files untouched (`T034`) |
| `T046`, `T051`, `T053`, `T061`, `T062` | `[ ]` partial | `warehouse-stock` & scope registration landed, full `T020` open (`T046`); `receipt-concurrency.pg.test.ts` passed QA `JOB #38` without deterministic barriers / `pg_blocking_pids` (`T051`); `vehicle-imports` routes untouched (`T053`); `purchase-audit.ts:47` lacks unit/factor/original-value audit (`T061`); no single final-head Phase 5 + post-`T106` test run receipt on `17d4ad85e` (`T062`) |
| `T066`, `T068`, `T070` | `[ ]` partial | No `sales-orders.pglite.test.ts` (`T066`); `hold-stock.ts` untouched due to `G3` (`T068`); `available-serial-stock.ts` untouched (`T070`) |
| `T103`, `T104`, `T105`, `T112`, `T113`, `T141` | `[ ]` partial | Competing-return test re-runs preview rather than submit-time refusal (`T103`); return-preview handlers landed, full `T103` verification partial (`T104`); structured validation in `returns.ts`/`route.ts:71` rather than `schemas/purchases.ts` (`T105`); missing SQL join tenant-binding assertions (`T112`); `barcode-concurrency.pg.test.ts` awaiting live PG `18.7` QA JOB (`T113`); split-bill owning-bill display open pending `T125` (`T141`) |
| `T016–T021`, `T038–T039`, `T063`, `T077–T096`, `T100–T102`, `T107–T110`, `T114`, `T120`, `T124–T140`, `T142–T159` | `[ ]` open | Unstarted / remaining checkout, customer returns, voids, restaurant split/settlement, offline UOM, remaining UI, reporting/printing, E2E, 4 unstarted PG concurrency suites (`T039`, `T082`, `T083`, `T102`; `T051` & `T113` partial above), and final gates |

## Execution rules

- `[P]` identifies independent work that can run concurrently after its prerequisites pass. Shared files have one writer at a time.
- `[US1]` through `[US8]` retain the original story identifiers and priorities.
- Write and run the applicable tests before implementation. Confirm the expected failure on existing behaviour. Retain regression assertions after implementation.
- Every test identifies its story, functional requirement and numbered acceptance criterion. Use names such as `US2 FR-025 AC-3 refuses repeated receipt entries exceeding the source line`.
- Every persistence suite uses `/** @jest-environment node */`, real PGlite persistence, the application role, tenant context and at least two tenants.
- Use `*.pg.test.ts` exclusively for genuine concurrency races against verified disposable local PostgreSQL through `TEST_PG_URL`.
- Every negative API test asserts the exact HTTP status, stable code where defined by the refusal contract, usable error, unchanged documents and snapshots, unchanged stock and reservations, unchanged allowances, no partial serial or movement writes, zero additional financial effects and no foreign-data disclosure.
- Every monetary regression demonstrates the incorrect amount on the previous implementation where applicable.
- `NNNN` is the PM-assigned migration number. It is the only unresolved filename substitution. Do not independently reserve `0182`.
- The owner’s 2026-12-19 Clarifications are final. Apply Q1-A through Q6-A, Q7-B and all ten accepted business defaults.
- The restaurant lead owns integration into `src/app/api/sales/route.ts`. Inventory supplies the tested adapters and integration contract.
- The independent test writer follows the current pipeline routing. Implementers never commit or push. The orchestrator owns gates, review coordination and commits.

---

## Phase 1 — Setup

**Purpose** Establish the approved integration baseline, implementation contracts and ownership boundaries.

- [x] T001 Verify the completed heavy-tier critique (`critique.md`) for `specs/018-units-of-measure/plan.md` against `specs/018-units-of-measure/spec.md`, `.specify/memory/constitution.md` and `docs/pospay/LOCK_ORDER.md`. Verify H01–H14 and M01–M04 against the revised contracts without reopening settled owner decisions. Check Q4–Q6 against the follow-up decisions and keep Q7-B journal implementation in station 6.2 (spec 025). — Verified: PR #363 (`6094b06a8`) & PR #366 (`d9d59a3bc`) (`specs/018-units-of-measure/critique.md`, `plan.md`).
- [x] T002 Run `/speckit-analyze` against `specs/018-units-of-measure/spec.md`, `specs/018-units-of-measure/plan.md` and `specs/018-units-of-measure/tasks.md`. Resolve missing acceptance coverage, contradictions and blocking dependencies before `/speckit-implement`. — Verified: PR #363 (`6094b06a8`) & PR #366 (`d9d59a3bc`) (`specs/018-units-of-measure/analysis.md`).
- [ ] T003 Confirm the PM integration revision and migration assignment against `drizzle/meta/_journal.json`. Refresh implementation briefs for `src/lib/db/schema.ts`, `src/app/api/sales/route.ts`, `src/lib/pos/split-issuance.ts` and `docs/pospay/LOCK_ORDER.md`. Agree shared-file handoffs with the restaurant lead. — Partial: `0183`/`0184` & `schema.ts`/`LOCK_ORDER.md` settled in PR #388 (`03edf032d`) & PR #389 (`13bb9d0a9`); `src/app/api/sales/route.ts` & `src/lib/pos/split-issuance.ts` restaurant handoffs remain open.
- [ ] T004 Verify Node.js 24-compatible dependencies against `package.json` and `package-lock.json`. Read the applicable installed guides in `node_modules/next/dist/docs/`, `.agents/skills/ui-sdk/SKILL.md`, `node_modules/@ui-sdk/react/docs/llms.txt`, `node_modules/@ui-sdk/react/docs/core.md`, `node_modules/@ui-sdk/react/docs/rendering.md` and the responsive rules in `docs/pospay/DESIGN_SYSTEM.md`. — Open: no recorded reading receipt for installed Next.js / ui-sdk guides.

**Checkpoint** Plan critique and analysis complete. Migration ownership, shared-route ownership and local test environments established.

---

## Phase 2 — Foundational database, arithmetic and validation contracts

**Purpose** Establish the shared persistence, exact arithmetic, refusal, isolation and locking contracts required by every story.

### Tests first

- [x] T005 Create reusable W, WD, W12, F, P, M, S and T fixtures in `src/lib/uom/test-support/fixtures.ts`. Add authenticated tenant contexts, scoped warehouses, permissions, financial baselines, snapshot comparisons and unchanged-state assertions. Keep helper-only modules outside Jest discovery directories. — Verified: PR #388 (`03edf032d`).
- [x] T006 [P] Write migration replay and backfill tests in `src/lib/db/__tests__/units-of-measure-migration.pglite.test.ts`. Cover active and inactive items, Arabic/custom/null/blank labels, stable identifiers, repeat execution, legacy counters, ambiguous relationships and exact numerical reconciliation. Before validating FKs seed populated valid, unlinked, orphan, foreign, wrong-PO and wrong-item receipt links separately. Assert scoped diagnostics, full transaction rollback and unchanged ownership on failure. Measure baseline, trigger deltas, full recount, file bytes and repeat under FR-094.AC-5, including insert and delete. — Verified: PR #388 (`03edf032d`).
- [x] T007 [P] Write forced-RLS, policy, grant and cross-tenant CRUD tests in `src/lib/db/__tests__/units-of-measure-rls.pglite.test.ts`. Verify both new tables under `app_user`, including absent tenant context and denied administrative privileges. — Verified: PR #388 (`03edf032d`).
- [x] T008 [P] Write direct constraint tests in `src/lib/db/__tests__/units-of-measure-constraints.pglite.test.ts`. Cover composite references, wrong-item mappings, exactly one active base at commit, defaults, finite positive factors and increments, prices, immutable snapshots, receipt reconciliation, source lineage and physical split serial counts. Verify replacement atomicity, exact pricing basis and source-bound serial lineage. Check the split allocation column, independent PO and receipt units, nullable inexact PO projection and exact received and accepted amounts. Reject incomplete, mutable or wrong-tenant cost, component and PO command evidence. Verify zero versus null cost and uniqueness across cancellation. — Verified: PR #388 (`03edf032d`) & PR #389 (`13bb9d0a9`).
- [x] T009 [P] Write tenant lifecycle tests in `src/lib/billing/__tests__/delete-tenant-uom.pglite.test.ts`. Prove child-first deletion, surviving-tenant isolation and deferred base checks during authorised parent deletion. Populate both tenants with stock movements linked to sale, purchase and receipt lines, serial movements and devices, item cost history, receipt-to-PO and invoice-to-receipt allocations, command actor, supplier and customer returns, fulfilment and split ancestry. Exercise the actual §7 Phase A order through commit with forced RLS, surviving-tenant snapshots and intact protection guards. — Verified: PR #388 (`03edf032d`).
- [x] T010 [P] Write bounded decimal parsing tests in `src/lib/uom/__tests__/decimal.test.ts`. Cover malformed inputs, signs, trailing zeros, non-finite values, maximum factor `99999999999.999999999`, minimum positive factor `0.000000001` and rejected `0.0000000001`. — Verified: PR #388 (`03edf032d`).
- [x] T011 [P] Write exact conversion and deterministic generated invariant tests in `src/lib/uom/__tests__/quantity.test.ts`. Cover increments, signs, whole-piece divisibility, exact intermediate products, grouping boundaries, maximum stock, cumulative overflow and smaller-base guidance. Reject two independently returnable 0.0025 kg lines together. Accept two such ingredient contributions only in one eligible posting. — Verified: PR #388 (`03edf032d`) & PR #421 (`ec6a87e7d`).
- [x] T012 [P] Write pricing and money tests in `src/lib/uom/__tests__/money.test.ts`. Cover proportional, explicit, cleared and zero prices, per-line half-up rounding, all six GCC currencies, authoritative totals and exact minor-unit arithmetic. Show that rounding 2.400 KWD/kg × 0.001 first gives the wrong 0.700 KWD for 350 g. Assert exact 2.4 fils/g yields 0.840 KWD after one rounding, including ordinary derived rates. — Verified: PR #388 (`03edf032d`).
- [x] T013 [P] Write snapshot tests in `src/lib/uom/__tests__/snapshot.test.ts`. Cover factor-one legacy input, complete structured snapshots, partial metadata, explicit invalid identifiers, forged quantities, historical deactivation, changed factors and prevention of double conversion. Exercise every root `uomContractVersion` and per-line `unitVersion` case in plan section 4.3, including omitted and null assertions. — Verified: PR #388 (`03edf032d`).
- [x] T014 [P] Write the complete 62-pair HTTP status/code contract in `src/lib/uom/__tests__/errors.test.ts`, using the matrix in `specs/018-units-of-measure/spec.md`. Verify usable error bodies and preservation of existing named protections. — Verified: PR #388 (`03edf032d`).
- [x] T015 [P] Write scoped resolver tests in `src/lib/uom/__tests__/resolve.pglite.test.ts`. Cover batched mapping resolution, ownership, branch and business scope, permissions, item mismatch, contexts, inactive mappings, compatibility, versions and assertion mismatches. — Verified: PR #388 (`03edf032d`).
- [ ] T016 [P] Write executable refusal cases in `src/lib/uom/__tests__/refusal-contract.pglite.test.ts` for every status/code pair and representative refusal fixture in `specs/018-units-of-measure/spec.md`. Exercise actual handlers and persisted-state invariants. Implement the scenario and source matrix below. Key each case by AC ID, route, input variant and originating line or document. Run all variants even where the status and code repeat.
- [ ] T017 [P] Write atomic transaction tests in `src/lib/uom/__tests__/atomicity.pglite.test.ts` for mixed valid/invalid lines, factor mismatch, receipt overrun, precision failure, mandatory GL failure, preserved reservations, counters and complete rollback.
- [ ] T018 [P] Write the end-to-end acceptance journeys in `e2e/tests/critical/units-of-measure.spec.ts`. Cover configuration, receipt, invoice, sale, scan, holds, layaways, orders, returns, historical reprints, quotation comparison, recipes, waste, refusals and reports. For FR-076.AC-1 scan a purchase-only barcode on the purchase screen with supplier cost 0.250 KWD/piece, verify 6.000 KWD/carton and submit. Assert 24 added pieces and one supplier obligation, then verify POS refusal in a fresh fixture. Exercise FR-024.AC-4, FR-028.AC-4 and FR-040.AC-6 through the receiving, invoice, split and refund controls. Exercise both PO page callbacks under FR-107.AC-5. Inspect exact request count, keys, source IDs and decimal payloads. Force a failure after receipt preparation, retry and verify balances. Include terminal protection, approval, issue and replay for S.
- [ ] T019 [P] Write the eight-combination responsive and localisation suite in `e2e/tests/critical/units-of-measure-responsive.spec.ts`. Cover every changed screen, accessible controls, keyboard and touch, translated errors, table containment, Latin digits and identical commercial submissions. Freeze an instant across a local midnight. Vary tenant time zone, date order and 12/24-hour preference. Assert the expected Gregorian day, local time and Latin digits on forms, receipts and reports in both locales.
- [ ] T020 [P] Write report and export persistence tests in `src/lib/uom/__tests__/reporting.pglite.test.ts`. Cover base balances, reservation availability, compatible aggregation, incompatible dimensions, supplier comparisons, historical costs, margin and tenant scope. Before T147 add `src/lib/uom/__tests__/ai-projections.pglite.test.ts` and export cases covering chat tools, insights and action validation. Use identical codes with A/24 and B/12, different costs and a three-piece A return. Verify scoped net quantities, original costs, no B or out-of-branch results and unchanged B state. Add SQL predicate cases in `src/lib/uom/__tests__/tenant-predicates.pglite.test.ts` and provide shared SQL capture assertions for T036 and T112. Capture bound SQL for PO receive, receipt reads, invoice creation, linked submission, purchase and receipt cancellation, DELETE and warehouse availability. Assert tenant scope on every alias, subquery, lock and mutation with two tenants and a restricted branch, including out-of-scope failures. Verify FR-037.AC-4 net historical margin.
- [ ] T021 [P] Write historical print contract tests in `src/lib/uom/__tests__/printing.test.ts`. Cover receipts, invoices, purchase orders, sales orders, saved receipts, legacy lines, changed factors, changed prices and unchanged balances.

### Database implementation

- [x] T022 Define `units_of_measure`, `item_units`, `items.requires_whole_quantity`, commercial and restaurant snapshots, consumption snapshots, source references, physical counters, posting evidence and movement lineage in `src/lib/db/schema.ts` according to [plan.md §1](./plan.md#1-data-model). Preserve existing stock precision and compatibility fields. Include the derived base price basis, receipt-to-invoice lineage and physical serial source references. Include the §1.7 physical split allocation and §5.1 receipt values and nullable PO-unit projection. Define §1.6 line_cogs, returned_cogs, ordered, received, accepted and allocated component snapshots and durable PO command tuple with tenant/actor FK and unique key across cancelled invoices. — Verified: PR #388 (`03edf032d`).
- [x] T023 Create `drizzle/NNNN_units_of_measure.sql` following [plan.md §2](./plan.md#2-migration-and-backfill). Include composite keys, indexes, checks, deferred base integrity, invoker-rights item creation, barcode enforcement, snapshot protection, updated `split_invoice_guard()`, idempotent factor-one backfill, provable legacy metadata, forced RLS, minimum grants and storage registration. Use statement breakpoints and the existing transaction wrapper. Use the prelocked creation protocol in plan section 6.3 before any trigger can touch `tenant_usage`. Check deferred triggers take no later locks. Migrate these counters and split fields with the compatibility rules in §§1.7 and 5.1. Run §2.2 ownership preflight before FK validation. Abort with scoped diagnostics on corruption. Register both storage triggers before backfill, then reconcile incremental bytes with recount once. Include T022 evidence checks and indexes. — Verified: PR #388 (`03edf032d`, assigned `drizzle/0183_units_of_measure.sql`) & PR #389 (`13bb9d0a9`, `drizzle/0184_uom_legacy_lines_unguarded.sql`).
- [ ] T024 Register `drizzle/meta/NNNN_snapshot.json` and `drizzle/meta/_journal.json` with the PM-assigned contiguous number and strictly newer `when`. Update `src/lib/storage/table-modules.ts`, `src/lib/billing/delete-tenant.ts` and `src/lib/db/test-support/app-user-grant-expectations.ts`. Verify existing schema, grants and deletion coverage without weakening assertions. Register both estimates at 250 base bytes (300 tracked). Replace the early source deletions and late movement deletion with §7 Phase A child-first order. Run T009 and the FK coverage ratchet at commit. — Partial: `drizzle/meta/0183_snapshot.json`, `drizzle/meta/_journal.json`, `src/lib/storage/table-modules.ts`, and `src/lib/billing/delete-tenant.ts` landed in PR #388 (`03edf032d`) & PR #389 (`13bb9d0a9`); neither PR updated `src/lib/db/test-support/app-user-grant-expectations.ts` for `018` tables.

### Shared conversion implementation

- [x] T025 Create exact commercial, rational, physical and snapshot types in `src/lib/uom/types.ts` and bounded decimal parsers in `src/lib/uom/decimal.ts`. Preserve decimal strings at boundaries and use `bigint` coefficients internally. — Verified: PR #388 (`03edf032d`).
- [x] T026 Implement `src/lib/uom/quantity.ts` and `src/lib/uom/money.ts`. Provide direct conversion, increment validation, rational aggregation, physical divisibility, three-decimal representability, cumulative range checking, Q1 pricing and currency-specific half-up rounding using `src/lib/money/money.ts` and `src/lib/money/currencies.ts`. Keep proportional rates rational through multiplication and round each line once. Apply the independent-line and consumption boundaries in plan section 3.5. Define shared physical serial count, eligibility and uniqueness checks in `src/lib/uom/serials.ts` for T054 and T089. — Verified: PR #388 (`03edf032d`), PR #389 (`13bb9d0a9`) & PR #421 (`ec6a87e7d`).
- [x] T027 Implement typed refusals in `src/lib/uom/errors.ts` and strict unit-aware request schemas in `src/lib/validation/schemas/uom.ts`. Adjust `src/lib/validation/helpers.ts` and `src/lib/validation/schemas/common.ts` to distinguish omitted, null, empty and malformed identifiers without changing unrelated validation contracts. Implement the root v1 discriminator and whole-request validation order in plan section 4.3 before null or blank preprocessing. — Verified: PR #388 (`03edf032d`) & PR #418 (`407cbfc51`).
- [x] T028 Implement `src/lib/uom/snapshot.ts` and `src/lib/uom/resolve.ts`. Batch-load scoped references with explicit tenant predicates, validate contexts and ownership, resolve accepted evidence, enforce assertions and distinguish legacy omission from mandatory structured selection. — Verified: PR #388 (`03edf032d`).
- [ ] T029 Implement deterministic locking in `src/lib/uom/locks.ts` and document the proposed subpositions in `docs/pospay/LOCK_ORDER.md`. Acquire sorted namespace keys after counters, then items, vocabulary, mappings, warehouse stock and serial rows before tracked writes and ledger locks. Include implicit FK locks and rollback handling. Implement the complete per-transaction matrix in plan section 6.3, including missing-key protection, preplanned trigger inputs and no late parent discovery. Provide the whole-request item-first prelock pass for competing stock writers, including both transfer locations. Do not acquire a stronger item mode after stock. — Partial: `src/lib/uom/locks.ts` (`prelockInventory`) & `docs/pospay/LOCK_ORDER.md` landed in PR #388 (`03edf032d`); `src/app/api/stock-transfers/[id]/route.ts:633` still locks source warehouse stock row-by-row rather than whole-request item-first prelocking across both transfer locations.

**Checkpoint** T006–T015 pass against real persistence and exact arithmetic. T016–T021 remain executable acceptance suites whose workflow-specific cases become green as their integrations land.

---

## Phase 3 — US8: Continue operating after migration (P1)

**Goal** Preserve existing commercial and inventory meaning through migration and subsequent configuration changes.

**Independent test** Migrate representative legacy tenants twice. Verify factor-one mappings, unchanged balances, historical reversals, resumable documents and explicitly reported ambiguities.

### Tests first

- [ ] T030 [P] [US8] Write legacy workflow tests in `src/lib/uom/__tests__/legacy-compatibility.pglite.test.ts`. Cover five-unit historical invoices, two-unit holds, partially fulfilled orders, four-unit layaways, legacy weighed and split records, new carton configuration, omitted selections and explicit invalid identifiers. Against real handlers test absent version with metadata-free lines, unversioned structured and mixed lines, v1 base selection, omitted versus null IDs, invalid versions and unchanged state on refusal. — Partial: `src/lib/uom/__tests__/legacy-compatibility.pglite.test.ts` (PR #388 `03edf032d` & PR #421 `ec6a87e7d`) covers legacy compatibility via parser/resolver (`L561`) and sale-void handler (`L1111`), but does not exercise the full `uomContractVersion` request matrix through real HTTP handlers.
- [ ] T031 [P] [US8] Extend `src/lib/db/__tests__/units-of-measure-migration.pglite.test.ts` with reconciliation-output assertions covering per-row identities, tenant and location differences, historical financial amounts, unresolved recipe/waste references, ambiguous identifiers and previously customised mappings. Verify scoped preflight reasons and storage reconciliation per tenant. — Partial: `src/lib/db/__tests__/units-of-measure-migration.pglite.test.ts:335` verifies repeat backfill & storage deltas (PR #388 `03edf032d`), but does not assert `ambiguousIdentifiers` or previously customised mapping outputs.

### Implementation

- [x] T032 [US8] Implement tenant-scoped read-only reconciliation in `src/lib/uom/reconciliation.ts` and the local report runner in `scripts/reconcile-units-of-measure.ts`. Compare item counts, mappings, stock, reservations, minimums, movements, prices, financial balances, unresolved relationships and repeat-backfill effects. Include the §2.2 preflight and incremental versus full usage deltas. — Verified: PR #388 (`03edf032d`).
- [x] T033 [US8] Complete legacy interpretation in `src/lib/uom/snapshot.ts` and `src/lib/uom/resolve.ts`. Preserve factor-one historical quantities, accepted legacy measurements and evidence-backed posting decisions. Refuse unsafe new allocations and unconfirmed consumption relationships. — Verified: PR #388 (`03edf032d`).
- [ ] T034 [US8] Align required fixture projections in `src/lib/db/test-support/replay-migrations.ts`, `src/lib/db/test-support/replay-pglite.ts`, `src/lib/db/test-support/restaurant-bill-split-fixture.ts`, `src/lib/db/test-support/restaurant-fixture.ts`, `src/lib/db/test-support/shift-checkout.ts`, `src/lib/db/test-support/offline-fixture.ts` and `src/lib/db/test-support/offline-commands.ts`. Preserve existing coverage ratchets. — Partial: `src/lib/db/test-support/restaurant-fixture.ts` updated in PR #388 (`03edf032d`); other 6 test-support files untouched.

**Checkpoint** Backfill is repeatable. Existing numerical values reconcile exactly. Historical compatibility assertions remain mandatory in each downstream workflow.

---

## Phase 4 — US1: Configure purchase and sale units (P1)

**Goal** Maintain tenant-owned units, item-specific direct factors, eligibility, independent defaults, optional prices and auditable configuration.

**Independent test** Configure W and W12 independently. Save and reopen factor 24 and factor 12, verify derived prices `8.400` and `4.200 KWD`, apply and clear the `7.800 KWD` override, then attempt prohibited changes.

### Tests first

- [x] T035 [P] [US1] Write catalogue handler tests in `src/lib/uom/__tests__/catalogue.pglite.test.ts` for all vocabulary and mapping endpoints, normalised duplicate codes, bilingual names, direct factors, chains, contexts, defaults, increments, whole-item rules, optional prices, deactivation, permissions and audit records. Accept `0.0010` at scale three and `0.0001` for consumption only. Reject `0.0001` on sale, purchase or mixed configuration and when enabling those contexts later. — Verified: PR #418 (`407cbfc51`).
- [x] T036 [P] [US1] Write lifecycle tests in `src/lib/uom/__tests__/item-lifecycle.pglite.test.ts` covering item creation, import, onboarding, direct inserts, safe base replacement, independent stock/reservation/movement/history locks, deletion, omitted update fields and bulk price changes. Replace an unused piece base with a pair. Require explicit carton redefinition from 24 to 12, fresh prices, contexts and defaults. Omitting the carton must roll back all fields. Extend `src/lib/uom/__tests__/tenant-predicates.pglite.test.ts` for T044 ID and alternate-key access and updates, including colliding values and foreign IDs. Reuse T020’s SQL assertions. — Verified: PR #418 (`407cbfc51`).
- [x] T037 [P] [US1] Write assignment-side tests in `src/lib/uom/__tests__/barcode.pglite.test.ts` for item barcode, PLU and mapping collisions, inactive assignments, batch duplicates, leading zeros, authorised reassignment, audit records and unchanged stock. Deactivate a claimed mapping, deny reuse across all sources, reactivate it, then explicitly clear or transfer the claim with authorisation and audit. — Verified: PR #418 (`407cbfc51`) & PR #427 (`3193f148d`).
- [ ] T038 [P] [US1] Write editor tests in `src/components/uom/__tests__/ItemUnitsEditor.test.tsx` for base and alternative definitions, defaults, increments, pricing previews, barcode persistence, activation, protected base identity and translated invalid-factor refusal.
- [ ] T039 [P] [US1] Write the configuration-versus-checkout race in `src/lib/uom/__tests__/configuration-concurrency.pg.test.ts`. Assert complete `24 / 8.400` or `20 / 7.000` snapshots, legitimate explicit overrides and `409 UOM_CONFIG_STALE` for incompatible stale submissions. In the same file race a mixed create/update import separately against configuration and checkout. Use W/W12 in opposite order, one missing vocabulary and the base trigger. Synchronise independent connections at the pre-write barrier and assert both outcomes in plan section 9.5, including no deadlock or timeout.

### Implementation

- [x] T040 [US1] Implement `src/lib/uom/catalogue.ts` with atomic configuration, direct mapping validation, protected base identity, active defaults, version increments, historical-reference protection and transactional `activity_logs` entries containing actor, time and previous/new values. Validate the step against each enabled column and require the complete atomic replacement in plan section 1.3. Revalidate old alternatives, defaults, prices and retained barcode claims. — Verified: PR #418 (`407cbfc51`).
- [x] T041 [US1] Implement assignment validation in `src/lib/uom/barcode.ts`. Lock sorted old and new tenant identifier keys, recheck all three identifier sources and same-batch conflicts, preserve leading zeros and translate database conflicts to `UOM_BARCODE_DUPLICATE`. Keep inactive claims until explicitly cleared or reassigned. — Verified: PR #418 (`407cbfc51`) & PR #427 (`3193f148d`).
- [x] T042 [US1] Implement GET/POST in `src/app/api/units-of-measure/route.ts`, PUT/DELETE in `src/app/api/units-of-measure/[id]/route.ts`, GET/PUT in `src/app/api/items/[id]/units/route.ts` and DELETE in `src/app/api/items/[id]/units/[unitId]/route.ts`. Use tenant helpers, `validateBody()`, existing permissions and committed-change broadcasts. — Verified: PR #418 (`407cbfc51`).
- [x] T043 [US1] Integrate validated base creation, structured updates, guarded deletion and barcode coordination in `src/lib/validation/schemas/items.ts`, `src/app/api/items/route.ts` and `src/app/api/items/[id]/route.ts`. Preserve `items.unit` as the compatibility label. — Verified: PR #418 (`407cbfc51`), PR #421 (`ec6a87e7d`) & PR #427 (`3193f148d`).
- [x] T044 [P] [US1] Integrate item lifecycle and batch namespace validation in `src/lib/import-export/entity-config.ts`, `src/lib/import-export/run-import-job.ts` and `src/lib/setup/create-seed-data.ts`. Preserve tenant ownership and existing non-serial fractional capability. Fix `run-import-job.ts` item reads at 219/236 and dynamic update predicates at 460/471: bind `tenant_id` with both ID and alternate-key conditions for item/UOM paths and shared helpers they require. Scope their lookups and joins. Track unrelated import remediation separately. Stage each full batch and prelock all existing parents, namespaces, inventory and trigger inputs before auto-creation or tracked writes. Apply the same protocol to onboarding. — Verified: PR #418 (`407cbfc51`).
- [x] T045 [P] [US1] Adapt `src/app/api/items/bulk-price-update/route.ts` and `src/app/api/items/bulk-price-update/preview/route.ts` so base-price changes refresh future proportional alternatives while retaining explicit prices and accepted snapshots. — Verified: PR #418 (`407cbfc51`).
- [ ] T046 [US1] Register applicable scope coverage in `src/lib/branches/scope-coverage.ts` and expose scoped base-unit stock information in `src/app/api/items/[id]/warehouse-stock/route.ts`. Verify `manageItems` remains separate from transaction selection permissions. Constrain item, visible-warehouse subquery, warehouses and warehouse stock by tenant and actor scope. Run T020. T104 registers the new preview routes later. — Partial: `src/lib/branches/scope-coverage.ts` & `src/app/api/items/[id]/warehouse-stock/route.ts` landed in PR #418 (`407cbfc51`) with warehouse-scope SQL predicate checks in `src/lib/uom/__tests__/tenant-predicates.pglite.test.ts:168`, while full `T020` (`reporting.pglite.test.ts` / `ai-projections.pglite.test.ts`) remains open.

**Checkpoint** Catalogue and lifecycle APIs pass T035–T037. T038 completes with the editor in T134. T039 completes with authoritative checkout.

---

## Phase 5 — US2: Purchase by carton and receive stock in pieces (P1)

**Goal** Preserve commercial packaging while receiving, invoicing and costing exact physical quantities once.

**Independent test** Purchase two cartons of 24 at `6.000 KWD` each against empty stock. Verify 48 pieces, `0.250 KWD` base cost and one `12.000 KWD` supplier obligation.

### Tests first

- [x] T047 [P] [US2] Write cost tests in `src/lib/uom/__tests__/purchase-cost.test.ts` for exact incoming value, `6.000 / 24`, `10.000 / 24`, `0.225 KWD` weighted average, grouped receipts, original-value reversal and rejection of reconstructed `10.008 KWD`. Test 12 + 12 pieces for 3.000 + 3.000 KWD and 1 + 23 for 0.417 + 9.583 KWD. Verify exact final remainders. — Verified: PR #418 (`407cbfc51`).
- [x] T048 [P] [US2] Write quotation and PO tests in `src/lib/uom/__tests__/quotation.pglite.test.ts`. Cover context permissions, distinct packaging, exact `0.240` versus `0.250 KWD` ranking, original supplier prices, draft edits, requisition conversion, accepted-source preservation and zero quotation stock effects. — Verified: PR #418 (`407cbfc51`).
- [x] T049 [P] [US2] Write receipt tests in `src/lib/uom/__tests__/receiving.pglite.test.ts` for partial and repeated entries, `3 + 3` acceptance, `3 + 4` refusal, five received/four accepted/one rejected, all rejected, source factor changes, mismatches, physical overflow and atomic rollback. Exercise FR-024.AC-4–5 through PO receive. Verify factor-1 entry against factor 24, two 3.000 KWD allocations, overrun and amount mismatch. Test 1/24 with null commercial progress and exact base progress. Receive a 12-device carton with 12 eligible serials. Reject 11, duplicates, wrong-item and foreign serials atomically. Verify rejected units create no serials. Exercise FR-026.AC-4 through reload and separate accepted and rejected allocations. — Verified: PR #418 (`407cbfc51`) & PR #421 (`ec6a87e7d`).
- [x] T050 [P] [US2] Write direct purchase and invoice tests in `src/lib/uom/__tests__/purchase-invoice.pglite.test.ts` for selected commercial prices, half-cartons, base-cost updates, receipt-backed invoices, duplicate prevention, supplier history, ordered counters, replay and company currency. Test serialised direct posting and no duplicate serials on receipt-backed billing. Test FR-028.AC-4–7 with 4 + 6 cartons, 96/144 pieces and 24.000/36.000 KWD. Assert partial, fully received and billed statuses, rejection of unreceived, rejected, duplicate and combined excess claims, keyed replay, missing or malformed keys, key reuse with changed input, exact 12/24 replay, mismatched value, ambiguous legacy billing, cancellation and rebilling. Verify partial claims on one receipt, same-transaction receipt rollback and separate source caps. For FR-062.AC-5 reload 10,000 fils and 24 pieces, 0.417 KWD displayed, exact obligation and no new rounding journal. Verify component sums after tax-template changes, inclusive breakdown, discounts, eligible cost and final residuals at linked submission and cancellation. Execute delayed replay after seven-day cache cleanup with identical and changed payloads, revoked access, cancellation, old-key replay and distinct-key rebilling. Check 400 instead of 422 for same-owner mismatches and full rollback after staged receipt. In `src/lib/uom/__tests__/dealership-import.pglite.test.ts` create a USD CIF vehicle import linked to an authorised configured PO, update it and recalculate tax. Confirm original factor 24 after a change to 20, 24 received once, company-currency purchase and rejection of foreign PO and unsupported currency. — Verified: PR #418 (`407cbfc51`).
- [ ] T051 [P] [US2] Write the final-receivable-carton race in `src/lib/uom/__tests__/receipt-concurrency.pg.test.ts`. Assert exactly one 24-piece receipt, one `400 UOM_RECEIPT_OVER_QUANTITY` and no duplicate `6.000 KWD` cost contribution. Race two distinct invoices for the final accepted 144 pieces under one PO. Assert one 36.000 KWD winner, one `400 UOM_INVOICE_OVER_QUANTITY`, 240 pieces unchanged and 60.000 KWD total billed. — Partial: `src/lib/uom/__tests__/receipt-concurrency.pg.test.ts` authored in PR #418 (`407cbfc51`) and passed QA `JOB #38` (PG `18.7`, `pospay/main @ 6d9d6c60d`: `1/1 PASS`, `0` deadlocks, `24`/`144`/`240` pcs, `6.000`/`36.000`/`60.000 KWD`, `TEARDOWN_OK=True`), but uses `Promise.all` without deterministic barriers (`plan.md §9.5`) or direct `pg_blocking_pids` lock-wait observation (`specs/035-inventory-phase6-e2e-closure/contracts/verification-review-and-qa-gates.md:21`). Tracked under `035 T025`.

### Implementation

- [x] T052 [US2] Implement purchase-line resolution and accepted-source propagation in `src/lib/uom/purchase.ts`. Extend `src/lib/validation/schemas/purchases.ts` with exact quantities, mapping versions, source identifiers, commercial values and receipt assertions. Validate exact component assertions and combined intent. Keep the command tuple and allocation evidence server-owned. — Verified: PR #418 (`407cbfc51`) & PR #421 (`ec6a87e7d`).
- [ ] T053 [P] [US2] Implement equivalent cost and grouped weighted-average calculations in `src/lib/uom/cost.ts`. Preserve original eligible incoming amounts, existing valuation policies and currency-specific rounding. Retain the existing exception in `src/lib/dealership/import-currencies.ts`. Verify scoped `purchaseOrderId` resolution and `cifCurrency` isolation in `src/app/api/vehicle-imports/route.ts`, `src/app/api/vehicle-imports/[id]/route.ts` and `src/app/api/vehicle-imports/[id]/calculate-tax/route.ts`. Keep configured quantities on the linked PO. — Partial: `src/lib/uom/cost.ts` landed in PR #418 (`407cbfc51`); `src/app/api/vehicle-imports/**` routes untouched for `018`.
- [x] T054 [US2] Implement source-line-grouped receiving in `src/lib/uom/receiving.ts`. Reconcile commercial and base received, accepted and rejected quantities. Enforce remaining allowance, cumulative range, actual stock-posting evidence and accepted value. Resolve eligible alternate receipt mappings separately from the PO snapshot. Allocate received, accepted and rejected value cumulatively with exact final remainders under §5.1. Integrate T026 physical serial checks with receiving before T057 and T059. Associate accepted serials with their exact posting source. Allocate each §5.1 component independently and reconcile tax and discount shares to source totals. — Verified: PR #418 (`407cbfc51`).
- [x] T055 [US2] Integrate selected units and exact comparison into `src/app/api/supplier-quotations/route.ts`, `src/app/api/supplier-quotations/[id]/route.ts`, `src/app/api/supplier-quotations/[id]/items/route.ts`, `src/app/api/supplier-quotations/compare/route.ts` and `src/app/api/supplier-quotations/[id]/convert-to-po/route.ts`. — Verified: PR #418 (`407cbfc51`).
- [x] T056 [US2] Integrate draft and accepted PO snapshots in `src/app/api/purchase-orders/route.ts`, `src/app/api/purchase-orders/[id]/route.ts`, `src/app/api/purchase-orders/[id]/items/route.ts`, `src/app/api/purchase-orders/[id]/items/[itemId]/route.ts`, `src/app/api/purchase-orders/bulk-action/route.ts` and `src/app/api/purchase-requisitions/[id]/convert-to-po/route.ts`. Read progress and status from base counters. Expose remaining receivable and billable quantities and values separately. Freeze ordered components on acceptance. Return exact source IDs, component shares and nullable commercial projections to the page. — Verified: PR #418 (`407cbfc51`) & PR #421 (`ec6a87e7d`).
- [x] T057 [US2] Apply source locks, receipt numbering before stock locks, accepted-only posting, physical counters and movement lineage in `src/app/api/purchase-orders/[id]/receive/route.ts`, `src/app/api/purchase-orders/[id]/receipts/route.ts`, `src/app/api/purchase-receipts/route.ts` and `src/app/api/purchase-receipts/[id]/route.ts`. Record and lock distinct accepted serials by tenant, item, location and source. Exclude rejected quantities. Persist both unit identities via PO lineage, exact value allocations and base progress. Project PO-unit progress only where exact. Store received and accepted component snapshots. Add explicit tenant and branch constraints on every applicable read, join, lock and mutation per T020. — Verified: PR #418 (`407cbfc51`) & PR #456 (`d61f9a23b`).
- [x] T058 [US2] Implement receipt-backed versus outstanding-quantity invoicing in `src/app/api/purchase-orders/[id]/create-invoice/route.ts`. Preserve source-line separation, accepted historical pricing, duplicate-invoice protection and `STOCK_ALREADY_UPDATED`. Replace the one-invoice guard with §5.1 source caps, required v1 keyed replay, legacy source checks and derived PO states. Return `400 UOM_INVOICE_OVER_QUANTITY` on excess. For combined operations establish acceptance before billing atomically. Lock each accepted source, subtract active billed base and value, aggregate repeated claims and retain `purchase_receipt_item_id` even when `stock_posted=false`. Do not issue receipt serials again. Implement §5.1 durable command lookup on purchases before mutable status checks, scoped access before replay and the PO-specific 422 to 400 adapter. Reuse T054 in the same transaction for combined acceptance. Store exact allocated components and original response atomically. Remove live tax recalculation and apply T020 to source, invoice, supplier, stock and status queries. Defer GL until all tracked writes finish. — Verified: PR #418 (`407cbfc51`) & PR #446 (`d320549b9`).
- [x] T059 [US2] Integrate direct purchase resolution, stock locks, exact costs and posting evidence in `src/app/api/purchases/route.ts`, `src/app/api/purchases/[id]/route.ts`, `src/app/api/purchases/[id]/items/route.ts` and `src/app/api/purchases/[id]/items/[itemId]/route.ts`. Validate and create exactly one serial per physical device at direct posting. Apply T058 caps to every PO-linked entry or edit so no alternate writer can overbill. Reuse T058 identity checks and component evidence on linked claims. Submit from stored amounts and historic tax breakdown without reconstructing line totals or applying current templates. Enforce T020 predicates. T106 owns cancellation and DELETE. — Verified: PR #418 (`407cbfc51`), PR #439 (`6ea60431d`), PR #446 (`d320549b9`), PR #456 (`d61f9a23b`) & PR #468 (`41e02ee12`).
- [x] T060 [US2] Expose original commercial quantities, equivalent base costs, cumulative base purchases and receipt lineage in `src/app/api/items/[id]/supplier-costs/route.ts`, `src/app/api/items/[id]/cost-history/route.ts`, `src/app/api/suppliers/[id]/item-costs/route.ts` and `src/app/api/suppliers/[id]/performance/route.ts`. — Verified: PR #418 (`407cbfc51`).
- [ ] T061 [US2] Preserve selected units, accepted factors, original values and actual posting evidence in `src/lib/audit/purchase-audit.ts`. Ensure document transitions remain traceable without adding a separate inventory ledger. — Partial: `src/lib/audit/purchase-audit.ts:47` links stock movements to sources (PR #418 `407cbfc51`), but does not record/audit selected units, accepted conversion factors, or original commercial values.
- [ ] T062 [US2] Execute and reconcile the Phase 5 cases in `src/lib/uom/__tests__/quotation.pglite.test.ts`, `src/lib/uom/__tests__/receiving.pglite.test.ts`, `src/lib/uom/__tests__/purchase-invoice.pglite.test.ts` and `src/lib/uom/__tests__/purchase-cost.test.ts` against both tenants. Include T050 dealership and serial cases. Run receipt and billing successes and duplicate refusals here, then run cancellation-dependent cases after T106. — Partial: Phase 5 test suites landed in PR #418 (`407cbfc51`) and cancellation suites in PR #456 (`d61f9a23b`), but no single final-head execution/reconciliation receipt covers both receipt/billing and post-`T106` cancellation suites on `17d4ad85e`.

**Checkpoint** Supplier quotation through invoice preserves accepted commercial meaning. Receipt-backed invoicing produces one stock increase and one applicable supplier obligation.

---

## Phase 6 — US5: Preserve units through holds, layaways and sales orders (P1)

**Goal** Establish consistent physical reservation and fulfilment semantics before checkout integration.

**Independent test** Hold one 24-piece carton against 30 pieces. Verify six available to competitors, preserved historical meaning on resume, and one physical deduction on successful completion.

### Tests first

- [ ] T063 [P] [US5] Write hold tests in `src/lib/uom/__tests__/holds.pglite.test.ts`. Cover structured JSON, factor and quantity assertions, accepted revisions, historical changes, partial snapshots, legacy holds, own-hold exclusion, failed resume and successful single consumption. — Open: `src/lib/uom/__tests__/holds.pglite.test.ts` absent; blocked by Owner Gate `G3` freeze on `T067`/`T069`.
- [x] T064 [P] [US5] Write shared availability tests in `src/lib/uom/__tests__/availability.pglite.test.ts`. Compare checkout, layaway, item, work-order, estimate and serial readers. Verify persistent and dynamic commitments are counted once, including the 30/24/6 fixture. Exercise work-order POST and estimate conversion through handlers with 30 on hand and 24 held. Refuse seven, permit six, verify partial/skip decisions, repeated part aggregation, locked recheck, own replacement and branch isolation. — Verified: PR #421 (`ec6a87e7d`).
- [x] T065 [P] [US5] Write layaway tests in `src/lib/uom/__tests__/layaways.pglite.test.ts`. Cover agreed prices, company-scoped creation, existing location timing, 48-piece completion, `12.000 KWD` COGS, 47-piece refusal, legacy completion and replay. At creation assert 48 demand, 72 on hand and zero reserved. After completion assert 24 on hand and zero reserved. Preserve both balances on failed completion. — Verified: PR #450 (`895bd2041`).
- [ ] T066 [P] [US5] Write sales-order tests in `src/lib/uom/__tests__/sales-orders.pglite.test.ts`. Cover 72-piece reservation, partial invoicing, exact source-line fulfilment, independent allowances, over-fulfilment, eligible invoice void, cancellation, expiry where applicable and replay. — Partial: split across `sales-order-{reservations,fulfilment,invoice-void,invoice-void-plan,invoice-gl}` in PR #421 (`ec6a87e7d`) & PR #435 (`17d4ad85e`); no `sales-orders.pglite.test.ts`.

### Implementation

- [ ] T067 [US5] Implement validated structured and legacy hold parsing in `src/lib/uom/holds.ts`. Extend `src/lib/validation/schemas/held-sales.ts` and `src/lib/held-sales/references.ts` with scoped mapping validation, exact quantities, measurements and accepted revisions. — FROZEN at Owner Gate `G3` (`Rejected("approval request failed")` — zero retry, bypass, alternate session, parser activation, or structured hold rollout).
- [ ] T068 [US5] Implement shared physical availability in `src/lib/uom/availability.ts`, `src/lib/pos/hold-stock.ts` and `src/lib/sales/stock-reservations.ts`. Combine persistent and dynamic commitments once, exclude only eligible own commitments and revalidate under locks. — Partial: `src/lib/uom/availability.ts` & `src/lib/sales/stock-reservations.ts` landed in PR #421 (`ec6a87e7d`); `src/lib/pos/hold-stock.ts` untouched while `T067` is frozen.
- [ ] T069 [US5] Persist server-constructed snapshots and preserve revision-controlled updates in `src/app/api/held-sales/route.ts` and `src/app/api/held-sales/[id]/route.ts`. Preserve existing shift, branch and hold locking. — FROZEN at Owner Gate `G3` (blocked while `T067` is frozen; structured hold persistence remains disabled).
- [ ] T070 [US5] Apply shared availability to `src/app/api/items/route.ts`, `src/app/api/items/[id]/reservations/route.ts` and `src/lib/inventory/available-serial-stock.ts`. Return physical quantities with base identity. — Partial: `src/app/api/items/route.ts` & `src/app/api/items/[id]/reservations/route.ts` landed in PR #421 (`ec6a87e7d`); `src/lib/inventory/available-serial-stock.ts` untouched.
- [x] T071 [P] [US5] Update held-quantity interpretation and factor-one invoice compatibility in `src/app/api/work-orders/[id]/route.ts`, `src/app/api/work-orders/[id]/parts/route.ts`, `src/app/api/work-orders/[id]/invoice/route.ts`, `src/app/api/insurance-estimates/[id]/route.ts` and `src/app/api/insurance-estimates/[id]/items/route.ts`. In `src/app/api/work-orders/route.ts` and `src/app/api/insurance-estimates/[id]/convert/route.ts` replace draft-only and raw stock checks with T068 during selection and locked creation. Prelock the full set before inserts per §6.3. Exclude only the commitment actually being replaced. Preserve base-unit entry and store applicable invoice COGS per §1.6. — Verified: PR #421 (`ec6a87e7d`).
- [x] T072 [P] [US5] Persist agreed layaway commercial and physical snapshots in `src/lib/validation/schemas/layaways.ts`, `src/app/api/layaways/route.ts` and `src/app/api/layaways/[id]/route.ts`. Preserve existing company-scoped creation and payment terms. Record demand without a warehouse reservation or deduction. — Verified: PR #450 (`895bd2041`).
- [x] T073 [US5] Implement locked completion in `src/app/api/layaways/[id]/complete/route.ts`. Resolve the existing stock location, use shared availability, acquire complete stock locks before tracked inserts and post accepted physical quantities and COGS once. Persist §1.6 line COGS from locked physical demand. — Verified: PR #450 (`895bd2041`).
- [x] T074 [US5] Implement source-specific fulfilment in `src/lib/uom/fulfilment.ts` and extend `src/lib/validation/schemas/sales.ts`. Validate original order-line identity and aggregate repeated fulfilment entries before updating commercial and physical counters. — Verified: PR #421 (`ec6a87e7d`).
- [x] T075 [US5] Integrate physical confirmation, remaining reservation release and lifecycle replay protection in `src/app/api/sales-orders/route.ts` and `src/app/api/sales-orders/[id]/route.ts`. — Verified: PR #421 (`ec6a87e7d`).
- [x] T076 [US5] Integrate accepted order snapshots, exact `sales_order_item_id` lineage and physical fulfilment in `src/app/api/sales-orders/[id]/create-invoice/route.ts`. Preserve numbering, customer locks and stock-before-storage-before-ledger ordering. Persist §1.6 line COGS from locked physical demand. — Verified: PR #421 (`ec6a87e7d`) & PR #435 (`17d4ad85e`) + QA `JOB #41` (PG `18.7`, `6/6` suites `46/46 PASS`, `0` unexpected deadlocks, `TEARDOWN_OK=True`).

**Checkpoint** Every reservation reader agrees on physical availability. Layaway and sales-order completion preserve their existing posting timing. Checkout and void integration complete the remaining lifecycle assertions.

---

## Phase 7 — US3: Sell by piece or carton from one stock balance (P1)

**Goal** Validate commercial prices and physical demand consistently through checkout, measurement, serial allocation, stock, COGS and financial posting.

**Independent test** Sell one carton and five pieces from 48 pieces. Verify 19 remaining, `7.250 KWD` COGS and `10.150 KWD` proportional revenue or `9.550 KWD` explicit-price revenue.

### Tests first

- [ ] T077 [P] [US3] Write sale adapter and cart identity tests in `src/lib/uom/__tests__/sale.test.ts`. Cover mapping, factor, version, price, measurement, modifiers, performer, tax, discount, serial and restaurant identity. Verify distinct commercial lines and exact server price calculations.
- [ ] T078 [P] [US3] Write mixed checkout tests in `src/lib/uom/__tests__/checkout.pglite.test.ts`. Cover 29-piece success, 28-piece refusal, insufficient carton stock, inactive and purchase-only mappings, forged quantities, zero prices, explicit overrides, non-stock services, unit-aware omissions and cross-location aggregation. Exercise the entire plan section 4.3 request matrix across multiple lines. Reject missing, null or invalid versions, IDs and assertions as specified, verify legacy omission separately and prove atomic rollback. Verify immutable issue COGS and zero-cost lines under §1.6.
- [ ] T079 [P] [US3] Write physical serial tests in `src/lib/uom/__tests__/serials.pglite.test.ts`. Cover twelve eligible serials, eleven supplied, duplicates, ineligible serials, fractional devices, request-wide uniqueness and three-device returns.
- [ ] T080 [P] [US3] Write measured-sale tests in `src/lib/uom/__tests__/weighed-sale.pglite.test.ts`. Cover quantity-one charging, `0.350 kg` and `350 g` equivalence, `0.840 KWD` revenue, `0.420 KWD` COGS, invalid measurements, non-weighable items and rejected double-weight totals. Assert the unrounded 0.0024 KWD/g basis survives storage and historical reads. Reject the prematurely rounded 0.700 KWD total.
- [ ] T081 [P] [US3] Write financial-effect tests in `src/lib/uom/__tests__/financial-effects.pglite.test.ts`. Cover price permissions, authorised overrides, discounts, modifiers, inclusive/exclusive taxes, split payments, mismatching totals, drawer effects, automatic posting states, payment attempts and duplicate submissions.
- [ ] T082 [P] [US3] Write checkout races in `src/lib/uom/__tests__/checkout-concurrency.pg.test.ts`. Cover the final available carton and opposite W/W12 input order. Assert one winning last-carton sale, the exact losing refusal, deterministic stock locks and `25.200 KWD` for two successful multi-item requests. Race checkout separately against transfer, bulk adjustment and stock-take completion with opposite line order. Synchronise at inventory acquisition and verify §9.5 outcomes, including movement FK parents, usage, GL and no `40P01` or `57014`.
- [ ] T083 [P] [US3] Write overlapping checkout and reversal races in `src/lib/uom/__tests__/stock-reversal-concurrency.pg.test.ts`. Exercise shared customer, stock, tracked storage and GL rows. Verify sequentially valid outcomes and reject `40P01`, `57014` or unexpected server errors. Add split void versus reissue under FR-103.AC-4. Verify order, part and line locks before invoice, replacement before GL, one replacement identity, A’s two pieces and 0.500 KWD restored and consumed once after retry. Run this case after T125–T126.
- [ ] T084 [P] [US3] Write offline evidence tests in `src/lib/uom/__tests__/offline.test.ts` for mapping identity, version, factor, increment, commercial quantity, measurement, physical quantity, price, existing fingerprints and compatible legacy evidence.
- [ ] T085 [P] [US3] Write offline reconciliation tests in `src/lib/uom/__tests__/offline-replay.pglite.test.ts`. Verify trusted `24 / 8.400` replay after configuration change, duplicate protection, incompatible evidence conflict and zero effects from rejected replay. Submit a real mixed sync batch with a success, a conversion conflict, its dependent and an independent success. Verify HTTP 409, ordered results, review state and zero effects for blocked actions. Retry with the same action IDs and fresh valid evidence. Assert no duplicate sale, stock, tender or review and correct local acknowledgements.

### Implementation

- [ ] T086 [US3] Implement `prepareSaleUnits`, `saleUnitSnapshot`, `saleStockLine` and `saleLineCost` in `src/lib/uom/sale.ts`. Batch-resolve new and accepted selections, calculate grouped physical demand and keep commercial and physical representations separate. Calculate immutable §1.6 line COGS from locked base quantities, using saved physical allocations for split lines.
- [ ] T087 [US3] Extend `src/lib/pos/cart-money.ts`, `src/lib/pos/cart-quantity.ts` and `src/lib/validation/schemas/sales.ts` with decimal commercial inputs, selected-unit pricing, quantity refresh, measured-line handling and complete commercial merge identity.
- [ ] T088 [US3] Adapt `src/lib/pos/profile-rules.ts` to validate the authorised selected-unit price and measured charge while retaining existing rate-change, modifier, discount and tax policies.
- [ ] T089 [US3] Use the T026 serial validator for sales in `src/lib/inventory/serial-numbers.ts` and `src/lib/inventory/available-serial-stock.ts`. Enforce one eligible serial per whole physical item and deterministic allocation.
- [ ] T090 [US3] Integrate physical stock projections and movement source lineage into `src/lib/sales/sale-finalisation.ts` and `src/lib/sales/stock-reservations.ts`. Preserve negative-stock policy, movement direction, untracked-item behaviour and existing reservation timing. Apply T029 before per-line work. Coordinate the same lock ordering in `src/app/api/stock-transfers/route.ts`, `src/app/api/stock-transfers/[id]/route.ts`, `src/app/api/stock-adjustments/bulk/route.ts` and `src/app/api/stock-takes/[id]/complete/route.ts`. Cover transfer reservation, issue, receipt and reversal. Keep existing base-unit functionality.
- [ ] T091 [P] [US3] Preserve complete unit-aware checkout identity through `src/lib/pos/checkout-intent.ts`, `src/lib/pos/payment-attempts.ts` and `src/app/api/pos/payment-attempts/route.ts`. Maintain existing duplicate-submission and payment-attempt protections.
- [ ] T092 [US3] Implement `lockAndValidateSaleUnits` in `src/lib/uom/sale.ts`. Acquire the complete product and supplied ingredient lock set after counters, revalidate mapping versions and physical availability, refuse stale inconsistent selections and finalise immutable posting plans.
- [ ] T093 [US3] Have the restaurant lead integrate `prepareSaleUnits`, authorised pricing, grouped preflight and `lockAndValidateSaleUnits` in `src/app/api/sales/route.ts` according to [plan.md §5.2](./plan.md#52-sales-adapter-and-restaurant-coordination). Move complete inventory locking before tracked sale inserts.
- [ ] T094 [US3] Have the restaurant lead integrate locked hold evidence, own-hold exclusion, accepted order snapshots and successful-only hold consumption in `src/app/api/sales/route.ts`. Preserve existing shift, branch-bill, service-deposit and document locks.
- [ ] T095 [US3] Have the restaurant lead integrate `saleUnitSnapshot`, `saleStockLine` and `saleLineCost` in `src/app/api/sales/route.ts`. Preserve existing payment, loyalty, credit, split, accounting and idempotency control flow. Persist `line_cogs` and sum those amounts for the voucher.
- [ ] T096 [US3] Run T039, T063–T065, T077–T078 and T080–T082 on the coordinated integration revision. Run T066 confirmation, fulfilment, standalone cancellation and replay, plus T079 sale-only cases. Verify `src/lib/uom/__tests__/checkout.pglite.test.ts` and `src/lib/uom/__tests__/financial-effects.pglite.test.ts` including stock-before-storage-before-ledger ordering. Record the outstanding T066 invoice-void sequence, T079 serial returns and T083 reversal race for Phase 8. Use named test filters without disabling any tests.

**Checkpoint** Mixed-unit checkout, measurement, serial allocation and authoritative financial effects pass. Historical reversal cases complete in US4 and offline integration completes in Phase 11.

---

## Phase 8 — US4: Return or reverse goods using original conversions (P1)

**Goal** Preserve original physical quantities and financial entitlement across partial returns, supplier adjustments, voids and cancellations.

**Independent test** Sell a discounted carton for `7.800 KWD`, change its factor and price, then return three pieces for `0.975 KWD`. Independently reconcile a `10.000 KWD` carton using refunds of `0.417` and `9.583 KWD`.

### Tests first

- [x] T097 [P] [US4] Write deterministic allocation tests in `src/lib/uom/__tests__/returns.test.ts`. Cover cumulative half-up allocation, multiple partial groupings, exact residuals, discounts, tax, prior cancelled returns, historical prices and component-level caps. For 3 fils over seven pieces cancel returns 1 and 3 of the first four one-piece returns. Verify the next allocation is zero, the last four receive 1 fil and active allocations total 3 fils. — Verified: PR #442 (`77e72e003`).
- [x] T098 [P] [US4] Write supplier-return tests in `src/lib/uom/__tests__/supplier-return.pglite.test.ts`. Cover original carton returns after factor changes, three-piece and six-piece adjustments, missing and mismatched sources, foreign references, repeated entries, inactive alternatives and over-return. For a 24-piece posted receipt and non-posting invoice, remove three pieces for 0.750 KWD once. Test never-posted and ambiguous origins separately. After changing S’s factor, return only three original serials, reject unrelated or previously returned serials and verify nine remain. — Verified: PR #446 (`d320549b9`).
- [x] T099 [P] [US4] Write purchase and receipt cancellation tests in `src/lib/uom/__tests__/purchase-reversal.pglite.test.ts`. Verify actual posting evidence, full 48-piece reversal, original `10.000 KWD` amounts, unposted receipt handling and independent receipt-backed invoice cancellation. Cancelling a non-posting invoice leaves all 24 received pieces. Cancel its eligible receipt once to reach zero. In an independent serial fixture after a factor change reverse exactly the original twelve serials. Reject ineligible or already reversed serials and prevent double reversal after partial supplier returns. Cover DELETE of a clean standalone draft versus refused pending, posted, paid, source-linked and already cancelled purchases. Follow with eligible cancellation and retry. Verify retained references, compensation, command and exact allocation release through both cancellation handlers. — Verified: PR #456 (`d61f9a23b`).
- [ ] T100 [P] [US4] Write customer-return tests in `src/lib/uom/__tests__/customer-return.pglite.test.ts`. Cover exact source lines, mixed-unit allowances, different-unit returns, historical prices, cancelled returns, exhaustion distinctions, original allocations, mismatching totals, tender caps, shifts, loyalty and GL failure. Reproduce T097 cancellation residuals through the handler. Before T108 add `src/lib/uom/__tests__/commissions.pglite.test.ts` for posting, partial reversal and cancellation using A/24 and B/12, different rates, three returned A pieces, historical 3/24 allocation, replay, foreign source rejection and unchanged B commissions. Exercise FR-037.AC-4 after cost changes from 0.250 to 0.400. Inspect 6.000 original, 0.750 reversed and 5.250 remaining, then cancel, retry and exhaust with exact GL reconciliation.
- [ ] T101 [P] [US4] Write sale-void tests in `src/lib/uom/__tests__/void.pglite.test.ts`. Cover historical factor and deactivation changes, 24-piece restoration, cancelled three-piece returns, eligible sales-order reservation restoration, original serials and exactly-once reversals. Verify saved 6.000 COGS after cost change and rollback of a split replacement on late GL failure. Run split cases after T125.
- [ ] T102 [P] [US4] Write the final-return-allowance race in `src/lib/uom/__tests__/return-concurrency.pg.test.ts`. Assert one restoration of four pieces and `1.300 KWD`, one `400 SALE_FULLY_RETURNED` and zero excess refund.
- [ ] T103 [P] [US4] Write return selector tests in `src/components/uom/__tests__/ReturnUnitSelector.test.tsx`. Verify original unit and price, remaining physical allowance, compatible selection, calculated refund preview, tender limits and translated refusals. Before backend work add `src/lib/uom/__tests__/return-preview.pglite.test.ts` for both preview handlers. Verify repeated previews leave all counters and allowances unchanged, exact parity with posting, foreign and out-of-scope refusal, and a competing return between preview and submission. Verify `403 UOM_PERMISSION_DENIED`, `400 UOM_REFERENCE_INVALID`, wrong-parent and overrun cases, including branch-restricted actors through both new POST routes. — Partial: `src/lib/uom/__tests__/return-preview.pglite.test.ts` (PR #442 `77e72e003`) & `src/components/uom/__tests__/ReturnUnitSelector.test.tsx` (PR #457 `e847dc8c2`) landed, but the competing-return test (`return-preview.pglite.test.ts:1389`) inserts a return and re-runs preview rather than asserting submit-time refusal after stale preview.

### Implementation

- [ ] T104 [US4] Implement exact original-line entitlement and `allocateReturnEntitlement` in `src/lib/uom/returns.ts`. Aggregate active historical and repeated submitted quantities by source line, preserve recorded allocations and assign final residual minor units exactly. Clamp each unsigned component to zero through its remaining entitlement before applying direction. As sole owner create both new read-only POST handlers `src/app/api/sales/[id]/return-preview/route.ts` and `src/app/api/purchases/[id]/return-preview/route.ts` using the shared allocator, scoped permissions, validated source lines and response contract in plan section 5.3. Register both POST handlers in `src/lib/branches/scope-coverage.ts` after T046. Verify `src/__tests__/branch-scope-ratchet.test.ts` and T103. — Partial: `src/lib/uom/returns.ts`, POST `src/app/api/sales/[id]/return-preview/route.ts`, POST `src/app/api/purchases/[id]/return-preview/route.ts`, and `src/lib/branches/scope-coverage.ts` registration landed in PR #442 (`77e72e003`), while full `T103` verification remains partial (`return-preview.pglite.test.ts:1419` re-runs preview rather than asserting submit-time refusal).
- [ ] T105 [US4] Integrate source-specific supplier returns in `src/app/api/purchases/[id]/return/route.ts` and `src/lib/validation/schemas/purchases.ts`. Lock original purchase lines, resolve eligible alternative units and apply historical physical and supplier amounts. Recompute after preview under PO, receipt and purchase locks in that order. Follow `purchase_receipt_item_id` when the receipt posted stock. Cap by physical origin and active invoice entitlement, validating serial lineage. — Partial: supplier return handler & serial lineage landed in `src/app/api/purchases/[id]/return/route.ts` and `src/lib/uom/returns.ts` (`parsePurchaseReturnPostRequest`, PR #446 `d320549b9`, 21 tests in `supplier-return.pglite.test.ts`), but structured validation lives in `returns.ts` / `route.ts:71` rather than extending `src/lib/validation/schemas/purchases.ts`.
- [x] T106 [US4] Integrate posting-evidence-based cancellation in `src/app/api/purchases/[id]/route.ts`, `src/app/api/purchase-receipts/[id]/route.ts`, `src/lib/uom/receiving.ts` and `src/lib/uom/cost.ts`. Lock the PO before receipt sources and reverse only quantities actually posted. Release billing allocations on invoice cancellation without unwinding separate receipts. Check downstream returns, serial eligibility and prior reversal evidence. Recompute PO status and remaining value after each reversal. Run T050 cancellation and rebilling cases. Restrict purchase DELETE to eligible standalone drafts per §5.1. Refuse destructive pending and linked deletes. Use the existing cancellation transition for permitted reversals. Remove document-level reconstruction and movement deletion. Preserve commands, actual component shares and compensation evidence. Run T020 predicates on both writers. — Verified: PR #418 (`407cbfc51`, `receiving.ts`/`cost.ts`) & PR #456 (`d61f9a23b`, `purchases/[id]/route.ts`, `purchase-receipts/[id]/route.ts`, `purchase-stock.ts`, `purchasing-predicates.pglite.test.ts`).
- [ ] T107 [US4] Implement `prepareSaleReturnUnits` in `src/lib/uom/sale.ts`. Update `src/lib/sales/return-amount.ts`, `src/lib/sales/return-replay.ts`, `src/lib/sales/split-return.ts` and `src/lib/validation/schemas/sales.ts` for original-sale-line identity, physical allowances and historical financial allocation. Allocate remaining cost from original `line_cogs` less active `returned_cogs` using §3.8, independent of current item cost.
- [ ] T108 [P] [US4] Adapt `src/lib/sales/loyalty-return.ts`, `src/lib/commissions/posting.ts` and `src/lib/commissions/reversals.ts` to use applicable historical allocation fractions while retaining existing loyalty and commission policies. Run the T100 two-tenant commission posting and reversal suite.
- [ ] T109 [US4] Have the restaurant lead integrate `prepareSaleReturnUnits` into `src/app/api/sales/route.ts` under original invoice locks. Preserve work-order-before-invoice ordering, tender caps, shift validation, physical serial returns and atomic financial rollback. Reload actual entitlements and recompute under lock regardless of preview results. Persist actual `returned_cogs` on each return line and reverse that amount in GL.
- [ ] T110 [US4] Update `src/app/api/sales/[id]/route.ts` and `src/lib/uom/fulfilment.ts` to reverse stored base quantities directly, rebuild cancelled-return allowances, restore eligible exact order-line counters and preserve deterministic stock and GL ordering. Reverse saved cost and restore cancelled allocations. In `src/lib/pos/restaurant-bill-void-split.ts` separate early ancestry locks at 4 from replacement writes at 12. Lock sale at 6, stock at 11, then insert replacement before moving `planGLReversals` and every `postVoidToGL` to 13. Coordinate T125 against this interface.
- [x] T111 [US4] Update `src/lib/pos/return-cart.ts` to retain original-line identity, compatible return selections, historical price basis, remaining physical quantities and server-calculated refund inputs. Call the scoped preview endpoints, ignore superseded responses and refresh after a stale refusal. — Verified: PR #457 (`e847dc8c2`).

**Checkpoint** Every completed return or reversal reconciles its original physical and financial entitlement, including changed and inactive mappings. After T109 and T110 run the full T066 and T079 suites, the checkout reversal in T083, non-split T097–T102 cases, T103 backend previews and T050 cancellation cases. Reconcile the T096 list. T103 UI cases complete with T141. Run the split-specific T083 and T101 cases after T125–T126.

---

## Phase 9 — US6: Scan a barcode for a specific packaging unit (P2)

**Goal** Resolve an exact authorised barcode or PLU to one commercial unit, effective price and physical availability.

**Independent test** Scan `000123` and `000124` for WD. Verify distinct piece and carton lines, `8.150 KWD` total, 25 pieces deducted and 23 remaining.

### Tests first

- [ ] T112 [P] [US6] Extend `src/lib/uom/__tests__/barcode.pglite.test.ts` with exact lookup tests for legacy base barcodes, PLUs, optional mapping barcodes, scoped availability, leading zeros, ambiguous data, unknown codes, purchase-only mappings and independent tenant assignments. Assert inactive visible 400, hidden 404 and reactivated success. Test `context=purchase`, supplier source and 6.000 KWD price, sale denial, and explicit tenant bindings on item, PLU, category, warehouse and supplier joins using T036 predicate checks. — Partial: `src/lib/uom/__tests__/barcode.pglite.test.ts` (PR #418 `407cbfc51` & PR #427 `3193f148d`) verifies lookup behavior and tenant isolation, but lacks explicit SQL tenant-binding capture assertions on item, PLU, category, warehouse, and supplier joins (`T036` predicate checks).
- [ ] T113 [P] [US6] Write mapping-versus-mapping and cross-table barcode/PLU races in `src/lib/uom/__tests__/barcode-concurrency.pg.test.ts`. Assert one successful `000777` assignment, one `409 UOM_BARCODE_DUPLICATE`, one effective lookup and unchanged inventory and money. — Partial: `src/lib/uom/__tests__/barcode-concurrency.pg.test.ts` authored in PR #427 (`3193f148d`); awaiting live PG 18.7 QA JOB receipt.
- [ ] T114 [P] [US6] Write selection and scanning interaction tests in `src/components/uom/__tests__/UnitSelect.test.tsx`. Cover exact mapping selection, manual fallback, activation, permitted contexts, keyboard operation, leading zeros, ambiguous refusal and price/availability refresh.

### Implementation

- [x] T115 [US6] Implement exact scoped lookup in `src/lib/uom/barcode.ts` and `src/app/api/items/barcode-lookup/route.ts`. Resolve item barcode and PLU to base mappings, deduplicate equivalent matches, reject genuine ambiguity and return the complete mapping, price, version and availability contract. Replace the unscoped `findFirst` at lines 28–35 with tenant-filtered exact candidate queries including the grouped barcode/PLU condition. Audit each joined alias. Distinguish hidden and inactive matches. Extend `src/lib/validation/schemas/items.ts` for sale and purchase context, supplier and source line. Return the validated price source and exact rate per plan section 4.5. — Verified: PR #427 (`3193f148d`).
- [x] T116 [US6] Integrate exact scan selection into `src/lib/pos/cart-quantity.ts` and `src/lib/pos/cart-money.ts`. Preserve distinct commercially significant lines, current selected-unit availability and existing purchase-only restrictions. — Verified: PR #427 (`3193f148d`).

**Checkpoint** Exact lookup returns one authorised mapping or the specified refusal. Concurrent identifiers remain unambiguous across all three assignment sources.

---

## Phase 10 — US7: Consume ingredients and record waste in convenient units (P2)

**Goal** Preserve exact recipe and waste quantities, apply yield and waste once, and post compatible ingredient demand at the existing physical boundary.

**Independent test** Consume four 250 g portions from 10 kg flour. Verify 9 kg remaining and `1.200 KWD` cost. Log 100 g waste for `0.120 KWD` without a stock movement. Verify one 2.5000 g posting fails and two compatible portions succeed.

### Tests first

- [x] T117 [P] [US7] Write exact consumption tests in `src/lib/uom/__tests__/consumption.test.ts`. Cover gram/kilogram and millilitre/litre conversion, rational yield, portions, `900 g` with 10% waste, sub-gram precision, aggregation boundaries and prohibited inferred density. — Verified: PR #427 (`3193f148d`).
- [x] T118 [P] [US7] Write ingredient persistence tests in `src/lib/uom/__tests__/recipes.pglite.test.ts`. Verify four-decimal inputs, exact `numeric(32,13)` equivalents, configured contexts, incompatible units, historical labels, exact cost and physical posting refusal. — Verified: PR #427 (`3193f148d`).
- [x] T119 [P] [US7] Write waste tests in `src/lib/uom/__tests__/waste.pglite.test.ts` for 100 g and 250 g costs, structured identity, mismatching factors, wrong-item mappings, unresolved legacy labels and zero additional movement, reservation or ledger effects. — Verified: PR #427 (`3193f148d`).
- [ ] T120 [P] [US7] Write ordinary and split settlement tests in `src/lib/uom/__tests__/restaurant-settlement.pglite.test.ts`. Cover `8.000 KWD` versus two `4.000 KWD` payments, once-only ingredient deduction, reopening, replay, combined precision, complete rollback and physical split consistency. Exercise FR-040.AC-6–9 with two 3.000 KWD bills owning two and three pieces. Check B’s one-piece preview and refund of 1.000 KWD, cross-bill and excess refusals, missing, fractional and non-conserving splits, independent void, reissue on delivery and ordinary bills, and replay. Test returns and GL effects through real handlers. Contrast two 0.0025 kg ingredient contributions with two independently returnable lines. Verify distinct replacement line IDs, no reuse of voided entitlement, unpaid redistribution and unchanged historical share handling. Test FR-040.AC-6/9 costs of 0.500 and 0.750, 0.250 reversed, and replacement after a valuation change. Test FR-041.AC-6 terminal protection with 11 then 12 devices and physical shares of five and seven, approval, lost availability, issue, sibling reservation and retry. Invoke both settlement writers with FR-081.AC-5 conversion and post-insert deduction failures. Verify no partial sale, stock, payment or GL survives.

### Implementation

- [x] T121 [US7] Implement `src/lib/uom/consumption.ts` with exact rational yield and waste calculations, compatible demand grouping by tenant, posting, location, item and direction, final physical validation and precomputed ingredient lock sets. — Verified: PR #427 (`3193f148d`).
- [x] T122 [US7] Integrate configured ingredient snapshots and exact costing in `src/lib/validation/schemas/restaurant.ts`, `src/lib/recipes/ingredients.ts`, `src/lib/recipes/cost.ts`, `src/app/api/recipes/route.ts`, `src/app/api/recipes/[id]/route.ts`, `src/app/api/recipes/[id]/ingredients/route.ts` and `src/app/api/recipes/[id]/ingredients/[ingredientId]/route.ts`. — Verified: PR #427 (`3193f148d`).
- [x] T123 [P] [US7] Integrate structured waste entries and exact log-only cost in `src/lib/validation/schemas/waste-log.ts`, `src/app/api/waste-log/route.ts` and `src/app/api/waste-log/summary/route.ts`. Retain entered labels and historical records. — Verified: PR #427 (`3193f148d`).
- [ ] T124 [US7] Coordinate accepted restaurant line snapshots in `src/app/api/restaurant-orders/route.ts`, `src/app/api/restaurant-orders/[id]/route.ts`, `src/app/api/restaurant-orders/[id]/items/route.ts`, `src/app/api/restaurant-orders/[id]/items/[itemId]/route.ts` and `src/app/api/restaurant-orders/[id]/split/route.ts`. Preserve integer portions and existing modifier and kitchen rules. Validate explicit `allocatedBaseQuantity` per line and bill before issuance. Keep the split request validation and error responses consistent with FR-040.
- [ ] T125 [US7] Coordinate physical split allocation and once-only ingredient planning in `src/lib/pos/restaurant-bill.ts`, `src/lib/pos/restaurant-bill-split.ts`, `src/lib/pos/restaurant-bill-split-apply.ts`, `src/lib/pos/split-issuance.ts`, `src/lib/pos/restaurant-bill-void-split.ts` and `src/lib/sales/split-return.ts`. Retain existing commercial split fractions and restrictions. Persist whole-piece counts and split ancestry on bill part lines and issued sale lines independently of rounded `postingQuantity`. Use the owning bill’s amount and count for T104 preview and final refund. Validate whole pieces, conservation and remaining entitlement on return, void and reissue. Carry counts into split digests and fresh replacement lines. Derive returned commercial fractions from the allocated physical share under §1.7. Compute parent cost on physical quantity, allocate it by owned base with exact final remainder and preserve it through replacement and re-split. Integrate `src/lib/pos/split-terminal.ts` and both `partReservationIssue` and `reserveSerialShare` using physical parent, outstanding and bill counts for checks, selection and release. Recheck at issue under T029 locks.
- [ ] T126 [US7] Have the restaurant lead integrate both `src/app/api/restaurant-orders/[id]/route.ts` ordinary completion and `src/app/api/sales/route.ts` including `finishSplit`. Before any tracked write plan and lock products, ingredients, reservations and serials together. Use physical stock and persisted COGS, consume ingredients once under the order guard, propagate every conversion and deduction failure through transaction rollback and post GL last. Remove the ordinary catch-and-continue branch. Pass physical counts to split serial issuance.

**Checkpoint** Recipe costing retains exact intermediates. Physical posting follows Q3-A. Ordinary and split settlement deduct once. Waste remains log-only. Run T120 and the deferred T083 and T101 split cases on the integrated revision.

---

## Phase 11 — Offline evidence and reconciliation

**Purpose** Complete US3 and US5 replay guarantees against the integrated checkout and restaurant contracts.

**Prerequisites** T084–T085 must already demonstrate missing or inconsistent conversion evidence.

- [ ] T127 Implement `src/lib/uom/offline.ts` and extend `src/lib/validation/schemas/offline-pos.ts`, `src/lib/pos/offline/snapshot.ts`, `src/lib/pos/offline/pricing.ts` and `src/app/api/pos/offline/snapshot/route.ts`. Bind mapping, version, codes, exact factor, increment and price to the existing trusted evidence.
- [ ] T128 Extend captured commercial and physical values through `src/lib/pos/offline/documents.ts`, `src/lib/pos/offline/local.ts`, `src/lib/pos/offline/queue.ts`, `src/lib/pos/offline/orders.ts` and `src/lib/pos/offline/sale-fingerprint.ts`. Preserve existing legacy evidence and idempotency compatibility.
- [ ] T129 Integrate authoritative reconciliation in `src/lib/pos/offline/replay.ts`, `src/lib/pos/offline/settlement.ts`, `src/lib/pos/offline/sync.ts`, `src/lib/pos/offline/review.ts` and `src/app/api/pos/offline/sync/route.ts`. Preserve verified historical conversion or return `409 UOM_OFFLINE_CONVERSION_CONFLICT` through existing review handling. Implement the per-action rollback, complete 409 envelope, dependency handling and acknowledgment rules in plan section 5.9.

**Checkpoint** T084–T085 pass. Verified offline transactions preserve captured commercial and physical meaning exactly once.

---

## Phase 12 — Commercial UI and translations

**Purpose** Complete the user-facing portions of US1–US8 after the authoritative contracts are stable.

### Tests first

- [ ] T130 Write unit quantity, increment, equivalent quantity, price and accessibility tests in `src/components/uom/__tests__/UnitQuantityField.test.tsx`. Run T018, T019, T038, T103 and T114 against the existing interfaces and capture the missing behaviours before implementing controls. Before T131 capture the public interface of each migrated control in `src/components/ui/__tests__/public-contracts.test.tsx`. Compile representative pre-migration props, refs and named/default imports and render event, value and focus interactions for every wrapper. Repeat after migration and compare exports.

### Shared controls

- [ ] T131 Inventory touched controls in `src/components/ui/button.tsx`, `src/components/ui/input.tsx`, `src/components/ui/dialog.tsx`, `src/components/ui/creatable-select.tsx`, `src/components/ui/async-creatable-select.tsx` and `src/components/ui/editable-grid.tsx`. Reuse compliant wrappers and migrate applicable handwritten implementations to ui-sdk while preserving public props and exports. Document any unsupported equivalent in `specs/018-units-of-measure/plan.md`.
- [ ] T132 [P] Add matching translated keys, placeholders, plurals and refusal explanations in `messages/ar/catalog.json`, `messages/en/catalog.json`, `messages/ar/inventory.json`, `messages/en/inventory.json`, `messages/ar/purchasing.json`, `messages/en/purchasing.json`, `messages/ar/sales.json`, `messages/en/sales.json`, `messages/ar/pos.json`, `messages/en/pos.json`, `messages/ar/posCheckout.json`, `messages/en/posCheckout.json`, `messages/ar/restaurant.json`, `messages/en/restaurant.json`, `messages/ar/reports.json`, `messages/en/reports.json`, `messages/ar/print.json`, `messages/en/print.json`, `messages/ar/errors.json` and `messages/en/errors.json`.
- [ ] T133 Implement accessible ui-sdk controls in `src/components/uom/UnitSelect.tsx`, `src/components/uom/UnitQuantityField.tsx`, `src/components/uom/UnitPriceField.tsx`, `src/components/uom/BaseQuantityPreview.tsx` and `src/components/uom/UnitLineSummary.tsx`. Keep controlled decimal text, stable mapping keys, labelled fields, focus restoration, translated guidance and responsive layout.

### US1 — Catalogue configuration

- [ ] T134 [P] Implement `src/components/uom/UnitCatalogueDialog.tsx` and `src/components/uom/ItemUnitsEditor.tsx`. Integrate them into `src/components/modals/ItemFormModal.tsx`, `src/components/modals/ItemModal.tsx`, `src/app/(dashboard)/items/page.tsx` and `src/app/c/[slug]/items/page.tsx`. Expose factors, increments, whole-item rules, eligibility, defaults, prices, barcodes, activation and base protection.

### US2 — Purchasing and receiving

- [ ] T135 Integrate selected quantities, commercial prices, equivalent base quantities, totals and exact quotation comparisons in `src/app/(dashboard)/purchase-orders/[id]/page.tsx`, `src/app/(dashboard)/purchases/[id]/page.tsx`, `src/app/c/[slug]/supplier-quotations/page.tsx`, `src/app/c/[slug]/supplier-quotations/[id]/page.tsx`, `src/app/c/[slug]/supplier-quotations/compare/page.tsx` and `src/app/c/[slug]/suppliers/page.tsx`. Wire scanning on the purchase detail editor to T115 with purchase context, supplier, warehouse and source. Preserve the returned mapping, factor, price source and exact rate on refresh and submit. Display active invoices and remaining billable sources after each partial invoice. Own both `handleReceiveItems` and `handleCreateInvoice`. Implement §8.2 callbacks, including receipt-only, one atomic keyed combined command and existing receipt-line billing. Send exact decimal strings, PO or accepted source IDs as applicable and component assertions. Never rebuild tax or treat a null quantity as zero. Retain key and payload for retries. Use a fresh key for each distinct claim.
- [ ] T136 Update `src/components/modals/ReceiveItemsModal.tsx` and `src/components/modals/CreatePurchaseInvoiceModal.tsx` to distinguish ordered, previously received, outstanding, received, accepted and rejected quantities in both representations. Preserve receipt-backed invoicing protection. Support alternate receipt mappings and prorated PO balances. Allow subsequent invoices up to accepted unbilled amounts and pass the selected sources and exact strings through `onConfirm` to T135. The page sends `Idempotency-Key`. Run T018 through posting and FR-107.AC-5 after wiring both modals.

### US5 — Deferred transactions

- [ ] T137 [P] Integrate accepted-unit summaries, remaining physical allowances and lifecycle actions in `src/app/(dashboard)/sales-orders/page.tsx`, `src/app/(dashboard)/sales-orders/[id]/page.tsx`, `src/app/(dashboard)/layaways/[id]/page.tsx`, `src/app/c/[slug]/layaways/[id]/page.tsx`, `src/components/modals/CreateSalesInvoiceModal.tsx`, `src/components/modals/CreateLayawayModal.tsx` and `src/components/pos/HeldSalesModal.tsx`.

### US3 and US6 — Checkout and scanning

- [ ] T138 Integrate exact mapping selection, scanning, commercial line identity, physical availability and structured checkout/hold projections in `src/components/pos/types.ts`, `src/app/(dashboard)/pos/page.tsx`, `src/app/c/[slug]/pos/page.tsx`, `src/components/pos/CartPanel.tsx` and `src/components/pos/ProductGrid.tsx`.
- [ ] T139 Update `src/components/pos/WeightInputModal.tsx`, `src/components/pos/SerialPickerModal.tsx`, `src/components/pos/SaleSuccessModal.tsx`, `src/components/pos/POSPaymentModal.tsx` and `src/components/pos/BillSplitPanel.tsx` to preserve measured charges, physical serial counts, accepted summaries, payment intent and split identity. Collect and validate explicit whole-piece allocations per bill, showing the parent total and unallocated count.
- [ ] T140 [P] Integrate explicit selected mappings, quantity and price refresh, distinct lines and historical detail presentation in `src/app/(dashboard)/sales/page.tsx`, `src/app/c/[slug]/sales/page.tsx` and `src/app/(dashboard)/sales/[id]/page.tsx`.

### US4 — Customer and supplier returns

- [ ] T141 Implement `src/components/uom/ReturnUnitSelector.tsx` and integrate it into `src/components/pos/ReturnLookupModal.tsx`, `src/app/(dashboard)/sales/[id]/page.tsx` and `src/app/(dashboard)/purchases/[id]/page.tsx`. Show original prices, remaining physical entitlement, compatible units, server refund previews and tender caps. Use the T104 preview API and refresh the remaining entitlement on posting refusal. Show the owning bill and its remaining pieces for split returns. — Partial: non-split `ReturnUnitSelector.tsx`, `DocumentReturnModal.tsx`, `ReturnLookupModal.tsx`, `return-sources.ts`, sales & purchases detail wiring shipped in PR #457 (`e847dc8c2`) & PR #468 (`41e02ee12`); split-bill owning-bill display remains open pending `T125`.

### US3 and US8 — Offline compatibility

- [ ] T142 [P] Display captured commercial and physical quantities, original prices and translated reconciliation conflicts in `src/components/pos/OfflineBills.tsx`, `src/components/pos/OfflineTicket.tsx`, `src/components/pos/OfflineReview.tsx` and `src/components/pos/offline-reason.ts`.

### US7 — Consumption

- [ ] T143 [P] Integrate configured consumption selection, four-decimal entry, exact equivalents, cost previews and smaller-base guidance in `src/app/c/[slug]/restaurant/recipes/page.tsx`, `src/app/c/[slug]/restaurant/recipes/[id]/page.tsx` and `src/app/c/[slug]/restaurant/waste-log/page.tsx`.

**Checkpoint** Component tests pass. Every new unit-aware screen submits the selected mapping, including the base mapping. Existing tenant re-exports reuse their dashboard implementation.

---

## Phase 13 — Reporting, exports and historical printing

**Purpose** Complete cross-story presentation and aggregation without changing existing commercial revenue or accounting policies.

**Prerequisites** T020–T021 establish the report and print regression tests before implementation.

- [ ] T144 Implement `src/lib/uom/reporting.ts` with historical commercial projections, factor-one legacy fallback, compatible base aggregation, base cost, packaging equivalents and explicitly separated incompatible dimensions. Use stored line COGS net of actual active returned cost. Preserve §1.6 legacy handling.
- [ ] T145 [P] Integrate base-unit balances, reservations, minimums, movement lineage and available quantities in `src/lib/reports/inventory.ts`, `src/app/api/stock-movements/route.ts`, `src/app/api/warehouses/[id]/stock/route.ts`, `src/app/api/reports/stock-balance/route.ts` and `src/app/api/reports/stock-movement/route.ts`.
- [ ] T146 [P] Correct physical quantity and cost aggregation in `src/lib/reports/sales.ts`, `src/lib/reports/sales-by-staff.ts`, `src/lib/reports/business-specific.ts`, `src/lib/workspace/metrics.ts`, `src/app/api/reports/sales-by-item/route.ts`, `src/app/api/reports/sales-by-staff/route.ts`, `src/app/api/reports/item-profitability/route.ts`, `src/app/api/reports/food-cost-analysis/route.ts`, `src/app/api/reports/margin-analysis/route.ts` and `src/app/api/reports/menu-performance/route.ts`. Use T144 for historical margins and verify T020 after subsequent cost changes.
- [ ] T147 [P] Correct applicable unit-sensitive export and downstream projections in `src/lib/import-export/entity-config.ts`, `src/app/api/export/route.ts`, `src/lib/ai/chat-tools.ts`, `src/app/api/ai/insights/route.ts` and `src/app/api/ai/validate-action/route.ts`. Preserve existing report and actor scope. Repair missing tenant filters, including the purchase history group and item-by-ID query in `validate-action/route.ts` around lines 72–79 and 116–117. Compare equivalent base costs using exact arithmetic, including the purchase price average. Verify each UOM-related chat, insights, validation and export query, subquery, join, update and necessary shared helper has an explicit tenant predicate and actor scope. Run T020 AI, predicate and export cases. Record unrelated query cleanup separately.
- [ ] T148 Update base-unit movement and warehouse presentation in `src/app/(dashboard)/stock-movements/page.tsx`, `src/app/c/[slug]/stock-movements/page.tsx`, `src/app/(dashboard)/settings/warehouses/[id]/stock/page.tsx` and `src/app/c/[slug]/settings/warehouses/[id]/stock/page.tsx`.
- [ ] T149 [P] Integrate physical quantities and comparable costs into `src/app/c/[slug]/accounting/reports/stock-balance/page.tsx`, `src/app/c/[slug]/accounting/reports/stock-movement/page.tsx`, `src/app/c/[slug]/accounting/reports/sales-by-item/page.tsx`, `src/app/c/[slug]/accounting/reports/sales-by-staff/page.tsx`, `src/app/c/[slug]/accounting/reports/item-profitability/page.tsx`, `src/app/c/[slug]/accounting/reports/food-cost-analysis/page.tsx` and `src/app/c/[slug]/accounting/reports/margin-analysis/page.tsx`.
- [ ] T150 [P] Extend historical print projections in `src/lib/print/types.ts`, `src/lib/print/documents.ts`, `src/lib/print/saved-receipt.ts` and `src/lib/print/template-renderer.ts`. Resolve accepted snapshots directly and retain historical factor-one display.
- [ ] T151 Update `src/components/print/templates/ReceiptTemplate.tsx`, `src/components/print/templates/PurchaseInvoiceTemplate.tsx`, `src/components/print/templates/PurchaseOrderTemplate.tsx`, `src/components/print/templates/SalesOrderTemplate.tsx`, `src/components/print/templates/document-labels.ts` and `src/components/restaurant/OrderReceipt.tsx` with translated historical units, commercial prices, quantities and applicable physical equivalents.

**Checkpoint** Reprints preserve original accepted prices and units after configuration changes. Reports expose physical balances and aggregate compatible quantities only.

---

## Phase 14 — Polish, integrated verification and delivery

**Purpose** Produce the complete acceptance evidence and satisfy the heavy-tier delivery gates.

- [ ] T152 Verify every changed multi-lock path against `docs/pospay/LOCK_ORDER.md` and update its verified-path inventory. Include catalogue writes, imports, PO receiving and cancellation, purchase returns, checkout, hold consumption, layaway completion, order fulfilment, sale voids, customer returns and restaurant settlement. Verify implicit FK locks and tracked writes. Compare each row of plan section 6.3, including implicit trigger writes, bulk pricing, estimates, work orders, supplier sources and offline replay. Record first tracked write and acquired parent order for each. Include both settlement writers, terminal protection, void versus reissue, estimate conversion, work-order creation, transfer, bulk adjustment, stock-take and purchase DELETE.
- [ ] T153 Audit the acceptance evidence in `specs/018-units-of-measure/tasks.md` against `specs/018-units-of-measure/spec.md`. Verify all 434 numbered functional acceptance criteria, 65 story scenarios, 18 success criteria and 62 refusal pairs have independently identifiable tests or applicable documented checks. Inspect explicit tenant predicates, exact-money arithmetic and ui-sdk exceptions. Match negative AC IDs and variants to actual handler calls and state comparisons. Check T019 tenant clock/date evidence and T130 import and prop contracts for every migrated component.
- [ ] T154 Run focused Jest suites for `src/lib/uom/test-support/fixtures.ts` consumers, `src/lib/db/__tests__/units-of-measure-migration.pglite.test.ts`, `src/lib/db/__tests__/units-of-measure-rls.pglite.test.ts`, `src/lib/db/__tests__/units-of-measure-constraints.pglite.test.ts`, `src/lib/db/__tests__/schema-catalog.pglite.test.ts`, `src/lib/db/__tests__/app-user-grants.pglite.test.ts`, `src/lib/billing/__tests__/delete-tenant-fk-coverage.pglite.test.ts` and `src/components/uom/__tests__/ItemUnitsEditor.test.tsx`. Rehearse representative-volume migration and capture reconciliation through `scripts/reconcile-units-of-measure.ts`. Use plan section 9.3 budgets on PGlite: 10,000 items, 20,000 balances, 50,000 lines, 120 seconds per migration or replay, zero drift and at most three catalogue reads per pass for 1, 50 and 500 lines. Capture indexed plans and Jest discovery excluding the fixture helper.
- [ ] T155 Run all six dedicated concurrency files under `src/lib/uom/__tests__/` using `npx jest --ci --runInBand --testPathPatterns="uom.*\.pg\.test\.ts$"` against verified disposable local PostgreSQL. Record separate outcomes for all fifteen race scenarios including both import races, three independent stock writers and split void versus reissue. Investigate every unexpected refusal, deadlock or timeout.
- [ ] T156 Run `npx playwright test e2e/tests/critical/units-of-measure.spec.ts` and `npx playwright test e2e/tests/critical/units-of-measure-responsive.spec.ts`. Record every changed screen at 390, 820, 1024 and 1440 px in Arabic RTL and English LTR, including keyboard, touch, focus, 44 px targets, contained tables and `29 pieces / 9.550 KWD` equivalence. Record tenant-zone and clock assertions and verify the T130 wrapper matrix with Jest and TypeScript.
- [ ] T157 Have the orchestrator run all four gates from `docs/pospay/PIPELINE.md` against the integrated revision. Require passing TypeScript, zero ESLint errors, valid migration numbering and passing Jest. Rerun any load-sensitive failure independently and document the result.
- [ ] T158 Complete independent read-only review and heavy-tier debate under `docs/pospay/PIPELINE.md` and `.specify/memory/constitution.md`. Resolve surviving findings, add failing regressions before fixes and rerun T154–T157 after each applicable fix round. Respect the three-round local review limit.
- [ ] T159 Have the lead prepare the scoped `pospay` PR containing `specs/018-units-of-measure/spec.md`, `specs/018-units-of-measure/plan.md`, `specs/018-units-of-measure/tasks.md` and the implementation. Include a **Data change** section, reconciliation differences, unresolved legacy references, race evidence, responsive evidence and gate results. Preserve PM migration ordering, GitHub Codex review, exact-head CI, merge control and authorised read-only post-merge checks.

### Required constitutional gates

```bash
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

### Required primary acceptance sequence

| Step | Action | Expected result |
|---|---|---|
| 1 | Configure piece and carton | 1 carton = 24 pieces |
| 2 | Enter purchase price | 6.000 KWD/carton, 0.250 KWD/piece |
| 3 | Receive two cartons | 48 pieces, 12.000 KWD |
| 4 | Invoice accepted receipt | 48 pieces, one 12.000 KWD obligation |
| 5 | Sell five pieces | 43 pieces, 1.750 KWD revenue |
| 6 | Sell one proportional carton | 19 pieces, 8.400 KWD revenue |
| 7 | Return two individual pieces | 21 pieces, 0.700 KWD refund |
| 8 | Change current carton factor to 20 | Historical carton retains factor 24 |
| 9 | Reprint original invoice | Original quantity, factor and price |

---

## Dependencies and execution order

### Phase dependencies

```text
Phase 1   Setup and mandatory analysis
    |
Phase 2   Shared database and exact conversion contracts
    |
Phase 3   US8 — Legacy compatibility
    |
Phase 4   US1 — Catalogue and identifier assignment
    |
    +--------------------------+
    |                          |
Phase 5                     Phase 6
US2 — Purchasing           US5 — Reservations
    |                          |
    |                       Phase 7
    |                       US3 — Checkout
    |                          |
    +-------------+------------+
                  |
               Phase 8
               US4 — Returns
                  |
        +---------+---------+
        |                   |
     Phase 9             Phase 10
     US6 — Scanning      US7 — Consumption
        |                   |
        +---------+---------+
                  |
               Phase 11
               Offline reconciliation
                  |
               Phase 12
               Commercial UI
                  |
               Phase 13
               Reports and printing
                  |
               Phase 14
               Integrated verification and delivery
```

### Story dependencies

| Story | Priority | Required dependencies | Completion evidence |
|---|---|---|---|
| US8 | P1 | Shared schema and conversion contracts | T006, T030–T034 and downstream compatibility cases |
| US1 | P1 | US8 compatibility and shared validation | T035–T039, T134 |
| US2 | P1 | US1 catalogue, exact quantities and locking | T047–T051, T062, T135–T136 |
| US5 | P1 | US1 catalogue and accepted snapshots | T063–T066, T094, T110, T137 |
| US3 | P1 | US1 and US5 shared availability | T077–T085, T096, Phase 8 reversal checks, T127–T129, T138–T140 |
| US4 | P1 | US2 purchase lineage and US3 sale snapshots | T097–T103, T141 |
| US6 | P2 | US1 namespace, US5 availability and US3 cart | T018, T112–T114, T135, T138 |
| US7 | P2 | Shared exact arithmetic and US3 settlement contract | T117–T120, T126, T143 |

US5 precedes US3 because checkout requires the shared reservation reader. US8 precedes catalogue processing because migrated factor-one identity must be available to every downstream writer.

The diagram gives the conservative integration order. Independent tests and isolated helpers may begin as soon as their own contracts are stable.

### Shared-file handoffs

| File | Ownership and order |
|---|---|
| `src/lib/db/schema.ts` | Inventory lead integrates T022 against the PM integration revision. |
| `drizzle/meta/_journal.json` | PM controls numbering and timestamp order in T003 and T024. |
| `src/app/api/sales/route.ts` | Restaurant lead integrates T093–T095, T109 and T126 sequentially. |
| `src/lib/validation/schemas/sales.ts` | T074, then T087, then T107. |
| `src/lib/uom/sale.ts` | T086, T092, then T107. |
| `src/lib/uom/barcode.ts` | T041 establishes assignment safety. T115 adds exact lookup. |
| `src/lib/sales/split-return.ts` | T107 precedes coordinated T125. |
| `src/lib/pos/split-issuance.ts` | Restaurant lead coordinates T125 and T126. |
| `src/app/api/restaurant-orders/[id]/route.ts` | T124 then restaurant lead T126 for settlement. |
| `src/lib/pos/restaurant-bill-void-split.ts` | T110 establishes the lock and write phases before T125 carries physical shares and costs. |
| Both new return-preview POST handlers | T104 alone creates and registers them after T046. T103 supplies tests. |
| `src/lib/import-export/entity-config.ts` | T044 precedes T147. |
| `src/app/(dashboard)/purchases/[id]/page.tsx` | T135 precedes T141. |
| `src/app/(dashboard)/sales/[id]/page.tsx` | T140 precedes T141. |
| `docs/pospay/LOCK_ORDER.md` | T029 establishes positions. T152 verifies the final combined paths. |

### Parallel execution examples

| Story | Tasks that can run together | Prerequisite |
|---|---|---|
| US8 | T030, T031 | Foundation and fixtures |
| US1 | T035, T036, T037, T038, T039 | Foundation and fixtures |
| US2 | T047, T048, T049, T050, T051 | Catalogue contract |
| US5 | T063, T064, T065, T066 | Catalogue and snapshot contracts |
| US3 | T077, T078, T079, T080, T081, T082, T083, T084, T085 | Reservation contracts |
| US4 | T097, T098, T099, T100, T101, T102, T103 | Purchase and sale source contracts |
| US6 | T112, T113, T114 | Assignment and checkout contracts |
| US7 | T117, T118, T119, T120 | Exact conversion and settlement contracts |
| Shared UI | T134, T137 | T131–T133 |
| Reporting | T145, T146, T147, T150 | T144 |

---

## Acceptance criterion traceability

The specification numbers acceptance criteria locally within each requirement. The table uses the unambiguous composite identifier `FR-NNN.AC-n`.

For example, the intersection of `FR-025` and `AC-3` identifies `FR-025.AC-3`. Each populated cell names at least one **test task**. A dash means the specification contains no criterion at that ordinal.

### A. Catalogue and item configuration

| Requirement | AC-1 | AC-2 | AC-3 | AC-4 | AC-5 |
|---|---|---|---|---|---|
| FR-001 | T035 | T035 | T035, T016 | T035, T016 | — |
| FR-002 | T008, T035 | T008, T016, T035 | T008, T016, T035 | T008, T016, T035 | — |
| FR-003 | T050 | T118 | T078 | T078, T016 | — |
| FR-004 | T035 | T035, T016 | T010, T016, T035 | — | — |
| FR-005 | T035 | T035 | T015, T016 | — | — |
| FR-006 | T035 | T035, T016 | T035, T016 | — | — |
| FR-007 | T038 | T035 | T035, T016 | T035, T016 | — |
| FR-008 | T035, T016 | T035 | — | — | — |
| FR-009 | T050 | T011, T016, T050 | T035, T016 | T015, T016, T078 | — |
| FR-010 | T036, T016 | T036, T016 | T036, T016 | — | — |
| FR-011 | T021 | T078, T016 | T101 | T036, T016 | — |
| FR-012 | T035 | T035 | T035, T016 | — | — |

### B. Quantity conversion and precision

| Requirement | AC-1 | AC-2 | AC-3 | AC-4 | AC-5 |
|---|---|---|---|---|---|
| FR-013 | T050 | T118 | T050, T016 | — | — |
| FR-014 | T064 | T064 | T078 | — | — |
| FR-015 | T015 | T015, T016, T078 | T013 | T013, T016, T063 | — |
| FR-016 | T011 | T117 | T047 | — | — |
| FR-017 | T011 | T049, T016 | T011, T016, T050 | T011, T016, T120 | — |
| FR-018 | T120, T016 | T120 | T117, T016, T120, T078 | T011 | — |
| FR-019 | T050 | T011, T016, T050 | T011, T016, T050 | T050, T016 | T049, T016 |
| FR-020 | T078 | T078, T016 | T078, T016 | — | — |
| FR-021 | T017, T016 | T017, T016 | T017, T016 | — | — |

### C. Purchasing and supplier quotations

| Requirement | AC-1 | AC-2 | AC-3 | AC-4 | AC-5 | AC-6 | AC-7 |
|---|---|---|---|---|---|---|---|
| FR-022 | T048, T050 | T049 | T048, T016, T049, T050 | — | — | — | — |
| FR-023 | T018 | T018 | T018 | — | — | — | — |
| FR-024 | T048, T049 | T049 | T049, T016 | T047, T049, T018 | T049, T016 | — | — |
| FR-025 | T049 | T049 | T049, T016 | — | — | — | — |
| FR-026 | T049 | T049 | T049, T016 | T049, T050, T047 | — | — | — |
| FR-027 | T049 | T049 | T048 | — | — | — | — |
| FR-028 | T050, T049, T099 | T050, T049, T099 | T050, T016 | T050, T051, T018 | T050, T051, T016 | T050, T099 | T050, T016, T099 |
| FR-029 | T098 | T098, T099 | T099 | T098, T016 | T098, T016 | T099 | — |
| FR-030 | T048 | T048 | T048 | T048, T016 | — | — | — |
| FR-031 | T050 | T050 | T020 | — | — | — | — |

### D. Sales and POS

| Requirement | AC-1 | AC-2 | AC-3 | AC-4 | AC-5 | AC-6 | AC-7 | AC-8 | AC-9 |
|---|---|---|---|---|---|---|---|---|---|
| FR-032 | T018 | T018 | T078, T016 | — | — | — | — | — | — |
| FR-033 | T114 | T114 | T130 | — | — | — | — | — | — |
| FR-034 | T077 | T077 | T078 | — | — | — | — | — | — |
| FR-035 | T077 | T077 | T077 | — | — | — | — | — | — |
| FR-036 | T081 | T081, T016 | T081 | T035, T016 | — | — | — | — | — |
| FR-037 | T078 | T078 | T078, T016 | T078, T100, T101, T020 | — | — | — | — | — |
| FR-038 | T080 | T080, T012 | T080, T016 | T080, T016 | — | — | — | — | — |
| FR-039 | T080 | T080, T016 | T080 | — | — | — | — | — | — |
| FR-040 | T081 | T081, T016 | T081, T016 | T081, T120 | T079, T016 | T120, T018 | T120, T016 | T120, T016 | T120, T083, T101 |
| FR-041 | T079, T049, T050 | T079, T098, T099 | T079, T016, T049, T050, T098 | T079, T016, T049, T050, T098 | T079, T016, T049, T050, T098 | T120, T018, T016 | — | — | — |
| FR-042 | T021 | T021 | T018 | — | — | — | — | — | — |

### E. Held sales, layaways and sales orders

| Requirement | AC-1 | AC-2 | AC-3 | AC-4 | AC-5 |
|---|---|---|---|---|---|
| FR-043 | T063 | T063 | T063, T016 | — | — |
| FR-044 | T064 | T064, T016 | T064 | T064 | — |
| FR-045 | T063 | T063 | T063, T016 | — | — |
| FR-046 | T065 | T065 | T065 | T065, T016 | — |
| FR-047 | T066 | T066 | T101, T066 | T066 | T066 |
| FR-048 | T066 | T066 | T066, T016 | — | — |
| FR-049 | T063 | T063 | T066 | T065, T066 | — |

### F. Returns, cancellations and historical documents

| Requirement | AC-1 | AC-2 | AC-3 | AC-4 | AC-5 |
|---|---|---|---|---|---|
| FR-050 | T100, T103 | T100, T016 | T100, T016 | T098, T016 | T100, T098, T103, T016 |
| FR-051 | T100, T103 | T100, T016 | T100 | T100, T016 | T100, T016 |
| FR-052 | T100, T103 | T098, T103 | T100, T016 | T100, T016 | — |
| FR-053 | T100 | T097 | T097 | T100, T016 | — |
| FR-054 | T100 | T100 | T100, T016 | — | — |
| FR-055 | T097 | T097 | T097, T100 | T100, T016 | — |
| FR-056 | T101 | T099 | T101 | T101 | — |
| FR-057 | T100, T016 | T100 | T100, T016 | T100, T016 | — |
| FR-058 | T013 | T035 | T013 | T078, T016 | — |

### G. Money and costing

| Requirement | AC-1 | AC-2 | AC-3 | AC-4 | AC-5 |
|---|---|---|---|---|---|
| FR-059 | T050 | T035 | T078 | — | — |
| FR-060 | T050 | T078 | T080 | — | — |
| FR-061 | T012 | T012 | T012 | T078 | T035, T016 |
| FR-062 | T050 | T047, T050 | T099 | T047, T050, T016 | T047, T050 |
| FR-063 | T047 | T050 | T047 | T048 | — |
| FR-064 | T050 | T050 | T020 | — | — |
| FR-065 | T078 | T120 | T119 | T080 | — |
| FR-066 | T012 | T012 | T047 | T012, T080 | — |
| FR-067 | T012 | T012 | T012 | T050 | — |
| FR-068 | T078 | T081, T016 | T081 | T078 | — |
| FR-069 | T081 | T081 | T050 | T081, T085 | — |

### H. Barcodes and lookup

| Requirement | AC-1 | AC-2 | AC-3 | AC-4 | AC-5 |
|---|---|---|---|---|---|
| FR-070 | T112 | T114 | T037, T016 | T037 | — |
| FR-071 | T112 | T112 | T037, T016 | T037 | — |
| FR-072 | T112 | T112 | T112, T016 | T112 | — |
| FR-073 | T037, T016 | T112 | T112, T016 | — | — |
| FR-074 | T113 | T113, T016 | T113 | T113 | — |
| FR-075 | T112 | T112 | T112, T016 | T112, T016 | — |
| FR-076 | T112, T018 | T112, T016, T078, T018 | T112, T078, T018, T016 | — | — |

### I. Recipes, waste and measured inventory

| Requirement | AC-1 | AC-2 | AC-3 | AC-4 | AC-5 |
|---|---|---|---|---|---|
| FR-077 | T118 | T117 | T118, T016 | T118, T016 | — |
| FR-078 | T118 | T117 | T118, T016, T120 | — | — |
| FR-079 | T117 | T117 | T117 | T120 | — |
| FR-080 | T118 | T120, T016 | T120 | T008 | — |
| FR-081 | T120 | T120 | T120 | T120, T016 | T120 |
| FR-082 | T119 | T119 | T119, T016 | — | — |
| FR-083 | T119 | T119 | T119 | — | — |
| FR-084 | T118, T016 | T118, T016 | T031 | — | — |

### J. Existing data and compatibility

| Requirement | AC-1 | AC-2 | AC-3 | AC-4 | AC-5 |
|---|---|---|---|---|---|
| FR-085 | T006 | T006 | T006 | — | — |
| FR-086 | T006 | T006 | T006 | — | — |
| FR-087 | T006 | T006 | T031 | T006 | — |
| FR-088 | T006 | T006 | T006 | T030, T016 | — |
| FR-089 | T030 | T030 | T030 | — | — |
| FR-090 | T031 | T031 | T031 | T118, T016 | — |
| FR-091 | T030 | T030 | T030 | T030 | — |
| FR-092 | T030 | T078 | T030, T016 | T078, T016 | T013, T016, T030, T078 |
| FR-093 | T030 | T119 | T119, T016 | T118, T016 | — |
| FR-094 | T006 | T006 | T006 | T031 | T006, T031 |

### K. Tenant isolation, permissions and transaction integrity

| Requirement | AC-1 | AC-2 | AC-3 | AC-4 | AC-5 |
|---|---|---|---|---|---|
| FR-095 | T007 | T007 | T015, T016 | T007 | T007 |
| FR-096 | T008 | T008, T015, T016 | T008, T015, T016 | T008, T016 | T006, T008, T009 |
| FR-097 | T112 | T016 | T015, T016 | T015, T153, T020, T036, T112 | — |
| FR-098 | T015, T016, T078, T100 | T015, T016, T078, T100 | T015, T016, T078, T100 | T015, T016, T078, T100 | — |
| FR-099 | T035 | T035, T016 | T050, T016 | T078 | — |
| FR-100 | T078 | T017, T016 | T017, T016 | T017, T016 | — |
| FR-101 | T083 | T083 | T083, T152, T039 | T082, T016 | — |
| FR-102 | T082 | T082 | T082 | T082, T152, T039 | — |
| FR-103 | T083 | T083 | T081 | T083, T101, T120, T152 | — |
| FR-104 | T039 | T039 | T039, T016 | T039 | — |
| FR-105 | T081 | T085 | T085, T016 | T085 | — |

### L. User interface and reporting

| Requirement | AC-1 | AC-2 | AC-3 | AC-4 | AC-5 |
|---|---|---|---|---|---|
| FR-106 | T038 | T038 | T018 | T038, T016 | — |
| FR-107 | T018 | T018 | T018 | T019, T016 | T018, T050 |
| FR-108 | T020 | T020 | T020 | T020 | — |
| FR-109 | T020 | T020 | T020, T016 | — | — |
| FR-110 | T019 | T019 | T019, T016 | T019, T153 | — |
| FR-111 | T019 | T019 | T019 | T019 | T019 |
| FR-112 | T019, T153, T130 | T130, T153 | T019 | T019, T130, T016 | — |

---

## User story acceptance scenario traceability

Each column identifies the numbered scenario within the corresponding story. For example, `US4.AC-6` identifies the final partial-return reconciliation scenario.

| Story | AC-1 | AC-2 | AC-3 | AC-4 | AC-5 | AC-6 | AC-7 | AC-8 | AC-9 |
|---|---|---|---|---|---|---|---|---|---|
| US1 | T038 | T035 | T018 | T038 | T036, T016 | T035, T016 | T035, T016 | T035, T016 | T035, T016 |
| US2 | T050 | T050 | T049 | T050 | T050, T016 | T048 | T049, T016 | T049, T016 | — |
| US3 | T078 | T078 | T078, T016 | T078 | T078 | T078, T016 | T081, T016 | T078, T016 | — |
| US4 | T101 | T100 | T100, T016 | T098 | T100 | T097 | T100, T016 | T100, T016 | — |
| US5 | T063 | T064, T016 | T063 | T066 | T066 | T065 | T066, T016 | T063 | — |
| US6 | T114 | T018 | T037, T016 | T112 | T112, T016, T078 | T112, T016 | T112, T016 | — | — |
| US7 | T120 | T119 | T119 | T120 | T080 | T120, T016 | T120 | T118, T016 | T080, T016 |
| US8 | T006 | T006 | T030 | T031 | T030 | T006 | T030 | T030, T016 | — |

---

## Success criteria traceability

| ID | Required evidence | Test tasks |
|---|---|---|
| SC-001 | Configure, purchase 48 pieces, sell five, close at 43 | T018, T050, T078 |
| SC-002 | Commercial and physical consistency across document transitions | T048, T049, T050, T078, T098, T100, T101 |
| SC-003 | Receipt and invoice reconcile at 96 pieces and 24.000 KWD, then 240 and 60.000 KWD across both invoices | T049, T050, T051 |
| SC-004 | 29-piece mixed sale under proportional and explicit pricing | T077, T078 |
| SC-005 | Correct reservation, consumption and release exactly once | T063, T064, T065, T066, T101 |
| SC-006 | Historical quantities and amounts restored on return or void | T098, T099, T100, T101, T120 |
| SC-007 | Partial refunds capped and reconciled to zero minor-unit difference | T097, T100, T102, T120 |
| SC-008 | Exact supplier comparison of 0.240 versus 0.250 KWD | T048, T020 |
| SC-009 | Correct packaging resolution for every barcode fixture | T037, T112, T113, T114, T018 |
| SC-010 | 0.350 kg sale charged once at 0.840 KWD | T012, T080 |
| SC-011 | 1.000 kg ingredient consumption and 0.120 KWD waste | T117, T118, T119, T120 |
| SC-012 | Zero migration differences in existing quantities and finances | T006, T030, T031 |
| SC-013 | Cross-tenant references refused without disclosure | T007, T008, T015, T016, T020, T036, T100, T112 |
| SC-014 | Concurrent stock, return and identifier claims remain valid | T039, T051, T082, T083, T102, T113 |
| SC-015 | Eight responsive viewport and direction combinations | T019, T156 |
| SC-016 | Exact precision refusal and compatible aggregation | T011, T017, T117, T118, T120 |
| SC-017 | Stable HTTP refusal contracts and zero financial effects | T014, T016, T017 |
| SC-018 | Independently identifiable acceptance evidence for all stories and requirements | T014, T018, T019, T153 |

---

## Refusal contract coverage

T014 verifies the typed contract. T016 exercises every pair through an applicable API handler. The following suites provide workflow-specific regression evidence.

Each T016 cell requires a named case in this handler matrix. Use the linked criterion’s input, status, code and pre/post state. Exercise each substitution and applicable source separately. Preserve the adjacent constraint, arithmetic, UI and race tests. For races, reproduce the losing request against the committed winning state in T016 and prove the race separately on PostgreSQL.

| Criteria and scenarios | Handler and fixtures |
|---|---|
| FR-001–012, FR-036.AC-4, FR-061.AC-5, FR-106, US1 | Unit and mapping CRUD. Separate second base, wrong factor, removal and deactivation of sole base, excessive scale, incomplete replacement, each history lock, default and permission variant. Use checkout for prohibited sale selections and purchase entry for step violations. |
| FR-013–021, FR-032, FR-036–041, FR-058, FR-068, US3 | Purchase creation for asserted base, step, sign and conversion overflow. Receipt for resulting overflow. Checkout for forged factors, mixed lines, shortages, rate, discount, modifier, measurement and serial cases. Resume a corrupt hold for snapshot failure. Test ordinary and split settlement for precision. Use split issue for missing, fractional and non-conserving allocations, then preview and return for sibling and excess claims. Test terminal serial unavailability before protection and issue. |
| FR-022–030, FR-062, FR-067, US2 | Each quotation, PO, receipt and purchase writer for prohibited contexts. PO receive for conflicting factors, repeated lines and mismatched totals, create-invoice for double stock, unreceived, rejected, duplicate and combined excess claims, wrong amount, missing or malformed key, changed retry payload and ambiguous historical sources, purchase POST for reconstructed value, quotation comparison for incompatible units, vehicle import for scope. Repeat key checks after cache cleanup and cancellation. |
| FR-043–049, US5 | Hold write and resumed checkout, competing checkout, layaway completion and sales-order create-invoice. Inspect each original reservation and source separately. Include both work-order creation and estimate conversion. |
| FR-029, FR-050–057, US4 | Customer and supplier return POST handlers for missing, foreign, unrelated and exhausted lines, inactive or incompatible selections, repeat quantities, amounts, tender, shift and GL cases. Repeat applicable validation on both previews. Cover purchase DELETE state refusals and evidence-preserving cancellation. |
| FR-070–076, US6 | Assignment PUT, lookup GET and POS POST. Separate collisions by source, inactive, ambiguous, unknown, inaccessible and explicitly forbidden warehouse cases. |
| FR-077–084, FR-088, FR-090, FR-093, US7 | Recipe ingredient and waste writers for incompatible labels, wrong item, context and factor. Use settlement for final precision and measured checkout for scale eligibility. |
| FR-092, FR-095–099, US8 | Unit CRUD, checkout, receipt and both returns. Test legacy and v1 failures, missing session, denied roles, each foreign item, mapping, unit, document, line, warehouse and branch, and same-tenant scope exclusions against missing-ID controls. Capture receipt, invoice, cancellation and warehouse queries with T020. |
| FR-100–105 | Mandatory GL failure at checkout, receipt overrun, precision failure with a hold, losing stock and stale configuration cases, and offline sync conflict envelope. Compare balances per action. |
| FR-107, FR-109–110, FR-112 | Settlement precision, report conversion and commercial step refusals. Pair API results with T019 and T130 for translated interactions. |

| HTTP | Codes | Additional test tasks |
|---|---|---|
| 401 | `UOM_AUTH_REQUIRED` | T015, T035 |
| 403 | `UOM_PERMISSION_DENIED` | T035, T037, T050 |
| 403 | `RATE_CHANGE_NOT_ALLOWED`, `DISCOUNT_NOT_ALLOWED` | T081 |
| 404 | `UOM_BARCODE_NOT_FOUND` | T112 |
| 409 | `UOM_CODE_DUPLICATE`, `UOM_MAPPING_DUPLICATE`, `UOM_BASE_DUPLICATE`, `UOM_DEFAULT_DUPLICATE` | T008, T035 |
| 409 | `UOM_BASE_LOCKED`, `UOM_UNIT_IN_USE` | T036 |
| 409 | `UOM_CONFIG_STALE` | T039 |
| 409 | `UOM_BARCODE_DUPLICATE`, `UOM_BARCODE_AMBIGUOUS` | T037, T112, T113 |
| 409 | `UOM_OFFLINE_CONVERSION_CONFLICT` | T085 |
| 409 | `SPLIT_SERIAL_UNAVAILABLE` | T120, T018 |
| 409 | `SHIFT_NOT_OPEN` | T100 |
| 400 | `UOM_REFERENCE_INVALID`, `UOM_ITEM_MISMATCH`, `UOM_UNIT_REQUIRED`, `UOM_UNIT_INACTIVE`, `UOM_CONTEXT_NOT_ALLOWED`, `UOM_INCOMPATIBLE_UNIT` | T013, T015, T030, T078, T112, T118 |
| 400 | `UOM_DEFINITION_INVALID`, `UOM_BASE_REQUIRED`, `UOM_BASE_FACTOR_INVALID`, `UOM_FACTOR_INVALID`, `UOM_FACTOR_NOT_REPRESENTABLE`, `UOM_CONVERSION_CHAIN`, `UOM_INCREMENT_INVALID`, `UOM_DEFAULT_INVALID`, `UOM_PRICE_INVALID` | T008, T010, T035 |
| 400 | `UOM_QTY_INVALID`, `UOM_QTY_INCREMENT`, `UOM_QTY_NOT_REPRESENTABLE`, `UOM_QTY_NOT_DIVISIBLE`, `UOM_QTY_OVERFLOW` | T011, T017, T049, T050, T120 |
| 400 | `UOM_FACTOR_MISMATCH`, `UOM_BASE_QTY_MISMATCH`, `UOM_SNAPSHOT_INVALID` | T013, T015, T049, T063, T078, T119 |
| 400 | `INSUFFICIENT_STOCK` | T064, T065, T078, T082 |
| 400 | `UOM_RECEIPT_OVER_QUANTITY`, `UOM_RECEIPT_MISMATCH`, `UOM_INVOICE_OVER_QUANTITY`, `STOCK_ALREADY_UPDATED` | T049, T050, T051 |
| 400 | `UOM_FULFILMENT_OVER_QUANTITY` | T066 |
| 400 | `UOM_ORIGINAL_LINE_REQUIRED`, `RETURN_LINE_NOT_IN_SALE`, `UOM_RETURN_LINE_MISMATCH` | T098, T100 |
| 400 | `RETURN_ITEM_OVER_QUANTITY`, `RETURN_ITEM_ALREADY_RETURNED`, `SALE_FULLY_RETURNED`, `UOM_SUPPLIER_RETURN_OVER_QUANTITY` | T098, T100, T102 |
| 400 | `UOM_SERIAL_COUNT_MISMATCH`, `UOM_SERIAL_INVALID` | T049, T050, T079, T098, T099 |
| 400 | `UOM_MEASUREMENT_INVALID`, `UOM_NOT_WEIGHABLE` | T080 |
| 400 | `UOM_TOTAL_MISMATCH`, `MODIFIER_SELECTION_INVALID` | T047, T080, T081, T100 |
| 400 | `REFUND_SPLIT_OVER_CAP`, `OPEN_SHIFT_REQUIRED`, `GL_ACCOUNTS_MISSING` | T017, T100 |

---

## Implementation strategy

### First independently testable increment

Complete T001–T046 and the applicable catalogue UI work in T130–T134.

The merchant can configure direct item-specific units while existing items retain factor-one meaning. Validate this increment through T006–T015, T030–T031 and T035–T038.

### Minimum end-to-end business increment

Complete purchasing, reservations and authoritative checkout through T096, together with the required commercial interfaces.

Demonstrate the primary business outcome using T018.

1. Configure a carton of 24 pieces.
2. Receive two cartons for 12.000 KWD.
3. Verify 48 pieces and 0.250 KWD base cost.
4. Invoice without duplicating inventory.
5. Sell five pieces for 1.750 KWD.
6. Verify 43 remaining pieces.

This milestone is an integration demonstration. Full Station 6.1 acceptance requires all eight stories, historical reversals, offline reconciliation, reporting and delivery gates.

### Incremental completion

1. Complete historical returns and reversals.
2. Complete exact barcode scanning and concurrency enforcement.
3. Complete consumption, restaurant settlement and log-only waste.
4. Complete offline evidence and replay.
5. Complete translated commercial interfaces, reporting and printing.
6. Run the complete acceptance matrix, reconciliation, race suites, browser matrix and constitutional gates.
7. Complete heavy-tier review and PM-controlled delivery.

### Scope boundaries

Preserve the existing inventory ledger, valuation policies, reservation timing, accounting policies and three-decimal physical inventory.

Station 6.1 excludes inventory ledger reconstruction, per-movement rounding journals (spec 025), batches, variants, manufacturing, repacking, catch-weight packaging, inferred density, chained conversions, new hardware protocols, automatic waste deductions, historical stock rescaling and production cleanup.

Stations 6.2, 6.3 and 6.7 are future work. Station 6.2 consumes the exact amounts and source quantities from 6.1.

### Deferred Q7-B tests for station 6.2 (spec 025)

T153 checks this handoff against the [movement contract](./spec.md#stock-rounding-differences--station-62-spec-025). These cases belong to spec 025 T008 in `src/app/api/__tests__/stock-ledger-rounding.pglite.test.ts` and `src/app/api/__tests__/stock-ledger-rounding-accounts.pglite.test.ts`, outside the 6.1 checklist and coverage totals. Exercise real postings and both tenants. T153 must flag any older 025 setting or fallback before implementation. Only 6.2 adds the system leaf, `SYSTEM_ACCOUNT_DEFAULTS.defaultStockRoundingDifferencesAccountId`, nullable setting with composite tenant FK, provisioning, additive migration, audited API, UI, configuration validation and journal logic. Never rerun destructive setup. Declare both accounts with the full GL lock set before the first ledger write.

| Spec case | Test name | Required evidence |
|---|---|---|
| 025-AC-1 | `receiptAndReplay` | 24 pieces, 10.000 KWD payable, 10.008 inventory, 0.008 credit to 5910 once. |
| 025-AC-2 | `issuesAndReversals` | 0.008 debit on full issue, exact inverse on return, cancellation and void. Test 1 + 23 issues and a supplier return against the saved basis. |
| 025-AC-3 | `movementDirections` | Both adjustment signs, consumption, matching transfer legs, zero differences and no movement on receipt-backed billing. Include a rounded-down rate to reverse the difference sign. |
| 025-AC-4 | `tenantAccountResolution` | Repeat new and existing chart provisioning. Verify one dedicated 5910 Stock rounding differences, no overwritten settings, collision safety, scoped settings validation and `400 VALIDATION_FAILED` on invalid save, FK rejection (`23503`) and resolver refusal in a scoped transaction. Require eligible mapped Inventory and dedicated expense leaves. Test missing settings, null, inactive, group, foreign, wrong type or currency, valid custom Inventory, disabled auto-post flags, zero and nonzero amounts. No fallback to 5900, 5500 or COGS. Assert `409 STOCK_ROUNDING_ACCOUNT_UNAVAILABLE` and atomic rollback for unusable required pairs. |

---

## Task generation summary

| Phase | Task range | Count |
|---|---|---:|
| Setup | T001–T004 | 4 |
| Foundation | T005–T029 | 25 |
| US8 — Migration and compatibility | T030–T034 | 5 |
| US1 — Catalogue configuration | T035–T046 | 12 |
| US2 — Purchasing | T047–T062 | 16 |
| US5 — Deferred sales | T063–T076 | 14 |
| US3 — Checkout | T077–T096 | 20 |
| US4 — Returns and reversals | T097–T111 | 15 |
| US6 — Barcode scanning | T112–T116 | 5 |
| US7 — Consumption | T117–T126 | 10 |
| Offline reconciliation | T127–T129 | 3 |
| Commercial UI | T130–T143 | 14 |
| Reporting and printing | T144–T151 | 8 |
| Integrated verification and delivery | T152–T159 | 8 |
| **Total** | **T001–T159** | **159** |

| Traceability measure | Coverage |
|---|---:|
| User stories | 8/8 |
| Numbered story scenarios | 65/65 |
| Functional requirements | 112/112 |
| Numbered functional acceptance criteria | 434/434 |
| Success criteria | 18/18 |
| Stable HTTP refusal pairs | 62/62 |
| Required concurrency scenarios | 15/15 |
| Required viewport-direction combinations | 8/8 |

**Format validation** Sequential checklist IDs, scoped `[P]` markers, story labels, repository-relative file paths and test-first ordering are included. Cross-cutting UI and reporting work is grouped by its consuming stories.
