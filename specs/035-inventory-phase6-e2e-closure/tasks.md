---
description: "Phase 6 recovery, station execution and Track 9 acceptance"
---

# Tasks: Inventory & Customers closure

**Input**: [spec.md](spec.md), [plan.md](plan.md), [research.md](research.md), [data-model.md](data-model.md), [quickstart.md](quickstart.md) and [contracts](contracts/merge-and-migration-sequence.md).  
**Prerequisites**: This is a future execution backlog. Obtain applicable authorizations and complete /speckit-analyze before implementation. No action is authorized by an unchecked task.  
**Tests**: Reproduce failures first. Use the [verification gates](contracts/verification-review-and-qa-gates.md) at each station and on the combined candidate.  
**Organization**: Checklist IDs belong to 035. Prose cites the station before each task ID. In each Source mapping the station prefix governs the entire inclusive range. The frozen 018 T067 is distinct from the local policy mapping 035 T067.

**Status**: Reconciled 2026-12-26 (38/238 tasks closed; 200 open — `T028`/`T030` = `018 T067`/`T069` FROZEN at Owner Gate `G3`); implementation evidence baseline: `pospay/main @ 17d4ad85e88d4db719d7efa42810223af29a4036` (`190` contiguous migrations `0000..0189`). Documentation-only reconciliation; no `src/`, `drizzle/`, `messages/`, or `021` files were modified.

Zero-migration & Phase 6 streams verified (implementation evidence baseline: `pospay/main @ 17d4ad85e88d4db719d7efa42810223af29a4036`):

- **`reports-day-boundary` (`6/6` MERGED, `0` remaining):** PR #458 (`e5800656a`), PR #459 (`03980fad5`), PR #460 (`7fb203eea`), PR #461 (`7fbc13784`), PR #462 (`2ca517006`), PR #463 (`b26145ce4`).
- **`lay-cash` zero-migration slices (`4/4` MERGED, `0` remaining zero-migration):** `A0` PR #464 (`ab3e444af`), `A2` PR #466 (`9868c5e23`), `A1` PR #469 (`7ddec442a`), `A1b` PR #471 (`9d60163a1`).
- **Station 6.1 (Spec `018`, `6.1-A` + `6.1-B` + `PM70`/`Slice 2D`) & `0189` prerequisite:** PR #388 (`03edf032d`), PR #389 (`13bb9d0a9`), PR #418 (`407cbfc51`), PR #421 (`ec6a87e7d`), PR #427 (`3193f148d`), PR #439 (`6ea60431d`), PR #442 (`77e72e003`), PR #446 (`d320549b9`), PR #450 (`895bd2041`), PR #456 (`d61f9a23b`), PR #457 (`e847dc8c2`), PR #468 (`41e02ee12`), PR #473 (`3365f58dc`, `0189_lock_tenant_usage_for_gl`), PR #435 (`17d4ad85e`, `035 T047` / `PM70`).
- **Station 6.8 (Spec `031`, slot `0188` foundation & Neon guards):** PR #413 (`6d9d6c60d`, `0188_customer_credit_tags_block.sql`; PM recorded `G2` `D1`/`D2`/`D3` Option 1 authorization prior to merge, superseded for D2 by Walid’s 2026-12-26 Option 2 under `T004`; `0188` remains immutable and its online review objects remain inert).
- **Live PostgreSQL `18.7` QA receipts (`T3-QA-Test-Runner`):**
  - `JOB #36` (PR #413 `775552ece`, merged as `6d9d6c60d`, `189` migrations): `15/15` suites `124/124 PASS`, `capacity.pg.test.ts` `11/11`, `0` deadlocks, `WARN_0188_COUNT=0`, `CHAIN_OK=true`.
  - `JOB #38` (`018 T051` on `6d9d6c60d`, `189` migrations): `receipt-concurrency.pg.test.ts` `1/1 PASS`, `0` deadlocks, `24`/`144`/`240` pcs, `6.000`/`36.000`/`60.000 KWD`, `TEARDOWN_OK=True` (`Promise.all`, no deterministic barrier or `pg_blocking_pids`).
  - `JOB #41` (PR #435 `6b5242330`, merged as `17d4ad85e`, `190` migrations `0000..0189`): `6/6` suites `46/46 PASS` (`sales-order-invoice-gl.pglite.test.ts` `14/14`, `lock-tenant-usage-for-gl.pg.test.ts` `5/5`, `lock-stock-gl-order.pg.test.ts` `1/1`, `salon-4-6-gl-cancel-deadlock.pg.test.ts` `2/2`, `branch-writers-ratchet.test.ts` `19/19`, `tenant-id-only-predicates-ratchet.test.ts` `5/5`), `0` unexpected deadlocks (`1` expected negative-control `40P01`), `TEARDOWN_OK=True`.

Queue verified at `e1abd3478`. The customer display migration 0190 is merged. The journal now ends at 0192. The migration-dependent `lay-cash` remainder still requires a separate allocation. [Integration evidence](integration-evidence.md).

Open / frozen at reconciliation (2026-12-26; 38/238 closed, 200 open):

| Task(s) | State | What is missing / frozen |
| --- | --- | --- |
| `T028`, `T030` (`018 T067`, `T069`) | `[ ]` FROZEN | Owner Gate `G3` (`Rejected("approval request failed")`) — zero retry, bypass, alternate session, parser activation, or structured hold rollout |
| `T001`, `T003`, `T007–T015`, `T017–T018` | `[ ]` open / partial | Phase 1 setup & owner-gate records (`T001`, `T003` `T051` caveat, `T007–T009`; owner-decision intake `T004–T006` closed 2026-12-26) and Phase 2 recovery/overlap/Playwright setup (`T010–T015`, `T012` `7F3898E7`/`408E5668` unapplied, `T017–T018`) |
| `T019`, `T022`, `T023`, `T025–T027`, `T029`, `T031–T034`, `T040`, `T042–T044`, `T046`, `T048–T049`, `T051` | `[ ]` partial | Remaining `018` tests/caveats: `T051` barriers/`pg_blocking_pids` (`T025`), `vehicle-imports`/`purchase-audit`/final-head receipt (`T026`), `hold-stock.ts` (`T029`), `available-serial-stock.ts` (`T031`), final-head receipts & 76 guards/4 broadcasts (`T032–T034`), `originalPurchaseItemId` (`T040`), `originalSaleItemId` (`T043`), `T103–T105` & customer returns (`T046`), `T112`–`T114` (`T048`), restaurant split/settlement (`T049`), remaining commercial UI (`T051`) |
| `T045`, `T050`, `T052–T058` | `[ ]` open | Unstarted `018` checkout (`T077–T096`), offline UOM (`T127–T129`), reporting/printing (`T144–T151`), integrated lock audit, E2E, full 6-file PG concurrency, and final gates |
| `T059–T064`, `T083–T090`, `T092–T094`, `T096`, `T100–T106` | `[ ]` partial / open | `031` D2 analysis refresh (`T059`), `customer-policy.pglite.test.ts` API suite (`T060`/`T064`), pre-change reproduction (`T061`), `D1` bank-transfer fail-closed (`T062`/`T093`/`T100`), deferred `AC-03d`/`AC-07c`/`AC-09c` (`T063`), `policy.ts` history/replay (`T083–T085`), order holds, D2 online eligibility rechecks and tags (`T086–T090`), `idempotency/server.ts` (`T094`), `031` policy UI (`T096`/`T102`), `031 T011–T034` & `customer-credit.spec.ts` (`T101`, `T103–T106`) |
| `T107–T238` | `[ ]` open | Stations `025`–`030` and Track 9 integrated Phase 6 closure |

## Format and path conventions

Each numbered checklist entry is an execution or verification task. [P] means separate files eligible concurrently after prerequisites within the same stage. [US1]–[US9] identify stories. Source paths are repository-relative. Design citations resolve beside this file. The first column of each model table supplies the exact field identifiers. Field tasks implement or reconcile the corresponding projections, never duplicate existing columns.

## Upstream accountability

| Story | Source task file | Inclusive mapping | Count | Acceptance rule |
| --- | --- | --- | ---: | --- |
| US1 | `specs/018-units-of-measure/tasks.md` | 018 T001–T159 | 159 | A verification, B recovery and remaining flows. 018 T067 owner gate only. |
| US2 | `specs/031-customer-credit-tags-block/tasks.md` | 031 T001–T034 | 34 | 031 T001 decisions, 031 T002–T010 remediation and 031 T011–T034 completion. |
| US3 | `specs/025-stock-ledger/tasks.md` | 025 T001–T097 | 97 | F01 verification through release. |
| US4 | `specs/026-batches-expiry/tasks.md` | 026 T001–T071 | 71 | All lot and trace phases. |
| US5 | `specs/027-waste-stock/tasks.md` | 027 T001–T057 | 57 | All loss, return and correction phases. |
| US6 | `specs/028-fifo-cogs/tasks.md` | 028 T001–T033 | 33 | Entry, red tests, activation and settlement. |
| US7 | `specs/029-production-service-materials/tasks.md` | 029 T001–T047 | 47 | Three owner cards and service lineage. |
| US8 | `specs/030-variants-price-lists/tasks.md` | 030 T001–T047 | 47 | Two owner cards, offline and exchange. |

The eight ranges cover **545** upstream source IDs (originally all unchecked at spec creation; see the Status reconciliation header above and each station's `tasks.md` for current closed vs. open counts). The disjoint work packages below assign each ID once. Additional verification and field tasks refine those packages without increasing the source count. Every upstream assertion, test and delivery condition remains required subject to the explicit freezes, actual migration tail and corrected dependency facts. Record source ID, status, revision, evidence and unresolved owner in the station receipt. A blocked source task remains open.

## Phase 1: Setup & Owner Decision Gates

**Purpose**: Establish status and release conditions. Logging a blocked decision completes only its intake. Affected implementation must wait for actual release.

- [x] T001 Verify branch, baseline, predecessor snapshot and current queue against `specs/035-inventory-phase6-e2e-closure/research.md` and `drizzle/meta/_journal.json`. [Verified at e1abd3478](integration-evidence.md).
- [x] T002 Record the 018 T067 freeze at `Rejected("approval request failed")` against `specs/018-units-of-measure/tasks.md`. No retry, bypass, alternate session, parser activation or structured hold rollout. — Verified: `018 T067` & `018 T069` freeze recorded in `specs/018-units-of-measure/tasks.md` and `specs/035-inventory-phase6-e2e-closure/tasks.md` (intake only; both remain `[ ]` frozen at Owner Gate `G3`).
- [ ] T003 Record 018 T051 isolation approval status and PM70 accounting/payments ownership in the release evidence for `specs/035-inventory-phase6-e2e-closure/contracts/verification-review-and-qa-gates.md`. — Partial: `018 T051` passed QA `JOB #38` (`1/1 PASS`, `0` deadlocks) and `PM70` closed in PR #435 (`17d4ad85e`) + QA `JOB #41`; `T051` `pg_blocking_pids` / deterministic barrier observation caveat remains open.
- [x] T004 Record Walid’s 2026-12-26 owner decisions for 031: D1 Option 1, D2 Option 2 (NON-DEFAULT), and D3 Option 1. D2 supersedes the PM’s pre-PR #413 interim Option 1; immutable `0188` is unchanged and its online review objects stay inert. `T009`, `T059`, `T175`, and `T195` remain `[ ]` pending the required analysis refresh and downstream prerequisites.
- [x] T005 Record Walid’s 2026-12-26 owner decisions closing 029 C1/U1 owner input: Q7 Shortage Option 2 (NON-DEFAULT), Q8 Partial Refund Option 1, and Salon Interruption Option 3 (NON-DEFAULT). `T009`, `T059`, `T175`, and `T195` remain `[ ]` pending the required analysis refresh and downstream prerequisites.
- [x] T006 Record Walid’s 2026-12-26 owner decisions for 030 C12/C14: Option 1 for each. `T009`, `T059`, `T175`, and `T195` remain `[ ]` pending the required analysis refresh and downstream prerequisites.
- [x] T007 Confirm actual 019 service_charge and lineKind dependency evidence against `specs/019-service-charge/spec.md` and align offline behavior with `specs/006-offline-pos/spec.md`. Reject references treating 0184 as 019. [Verified at e1abd3478](integration-evidence.md).
- [ ] T008 Reserve single-writer assignments and PM sequencing under `specs/035-inventory-phase6-e2e-closure/contracts/merge-and-migration-sequence.md`. Retire the provisional customer number in the future candidate and preserve conditional 019 then 032 priority.
- [ ] T009 Have the lead reconcile owner cards, review routing and affected /speckit-analyze results under `docs/pospay/PIPELINE.md`. Record which scopes can proceed.

## Phase 2: Foundational Recovery, Overlap Triage & Shared-Surface Prerequisites

**Purpose**: Preserve source evidence and assign integration ownership before affected changes.

- [ ] T010 Preserve the six commits through f5305fc0, compare 36 modified and 20 untracked paths with zero staged against `specs/035-inventory-phase6-e2e-closure/research.md`, and isolate the three private review records outside the PR.
- [ ] T011 Verify raw hashes, importers and line endings for `src/lib/uom/sales-order-reservations.ts` and `src/lib/uom/fulfilment.ts`. Preserve all fifteen untracked tests including `src/lib/uom/__tests__/sales-order-invoice-void-plan.test.ts`.
- [ ] T012 Check 7F3898E7 against five files and all seven additional dependencies, and 408E5668 against its six extra files per `specs/035-inventory-phase6-e2e-closure/research.md`. Keep both unapplied pending their own gates. — Open: `7F3898E7` and `408E5668` remain unapplied and absent from `pospay/main @ 17d4ad85e`.
- [ ] T013 Preserve 7b025bd8 and privately separate its review notes. Compare the candidate against current `src/lib/db/schema.ts` and preserve drift evidence without importing the provisional journal tail.
- [ ] T014 Resolve all seven direct 018/031 overlaps under `specs/035-inventory-phase6-e2e-closure/contracts/shared-surface-coordination.md` with one writer per changed path and consumer sign-off.
- [ ] T015 Compare all nine lay-cash overlaps starting at `src/app/api/layaways/route.ts`. Preserve deposit, advance, tax and posting protections. Exclude old 0160/0161 and wholesale porting.
- [x] T016 Triage purchasePaymentState, submit/cancel/reconcile and presentation deltas in `src/lib/accounting/payment-entry.ts`, `src/lib/validation/schemas/purchases.ts` and `src/lib/accounting/auto-post.ts`. Protect #400 (122) and #401 (178). — Verified: PR #439 (`6ea60431d`, `payment-entry.ts` & purchase settlement deltas), PR #418 (`407cbfc51`, `schemas/purchases.ts`) & PR #435 (`17d4ad85e`, `auto-post.ts`).
- [ ] T017 Trace explicit and implicit locks, permissions and trigger writes against `docs/pospay/LOCK_ORDER.md` before shared edits. Require scoped two-tenant fixtures and fresh authorization. Confirm the [proposed race thresholds](plan.md#workload-and-contention-checks) with the PM and record limits before testing. Baseline both deletion paths at `src/lib/billing/delete-tenant.ts` and `src/app/api/account/companies/route.ts` along with `src/lib/branches/scope-coverage.ts`, `src/lib/storage/table-modules.ts` and the four named ratchets in `specs/035-inventory-phase6-e2e-closure/contracts/shared-surface-coordination.md`.
- [ ] T018 Configure Playwright discovery in `playwright.config.ts` for the exact `ui-workflows` files `e2e/tests/ui-workflows/customer-credit.spec.ts` (031) and `e2e/tests/ui-workflows/fifo-cogs.spec.ts` (028) alongside existing numbered specs. Check both paths against the matcher now. Require nonzero listed cases per file as soon as authored, before 035 T106 and 035 T174 respectively.

## Phase 3: User Story 1 - Recover units and complete 6.1-B (Priority: P1) — MVP

**Goal**: Preserve accepted commercial and physical evidence through reversal. FR-001–005, SC-001–002.

**Independent Test**: Compete for final purchase shares and compare layaway creation, completion, order cancellation, cost and receivables separately.

### Entry, tests and upstream work packages

- [ ] T019 [US1] Verify 6.1-A setup, foundation and compatibility against #388 (6.1-A) and #389 (6.1-A). Reconcile evidence and checkbox-sync recommendations only, with no reimplementation or edits to applied history. Source 018: T001–T034 in `specs/018-units-of-measure/tasks.md`. — Partial: `018 T001–T002`, `T005–T015`, `T022–T023`, `T025–T028`, `T032–T033` verified in PR #363/#366/#388/#389/#418/#421; `018 T003`, `T004`, `T016–T021`, `T024`, `T029–T031`, `T034` remain open/partial.
- [x] T020 [P] [US1] Reproduce affected catalogue and source-line regressions in `src/lib/uom/__tests__/catalogue.pglite.test.ts` and check original conversion after edits. — Verified: PR #418 (`407cbfc51`) — catalogue regressions in `src/lib/uom/__tests__/catalogue.pglite.test.ts` and original-conversion preservation after edits in `src/lib/uom/__tests__/purchase-invoice.pglite.test.ts:262`.
- [x] T021 [P] [US1] Reproduce layaway creation and completion in `src/lib/uom/__tests__/layaways.pglite.test.ts` with separate FR-044, FR-046 AC-1 and FR-091 AC-3 fixtures. Keep FR-045 separately open. — Verified: PR #450 (`895bd2041`, `layaways.pglite.test.ts`).
- [ ] T022 [P] [US1] Protect the actual receivable assertion in `src/lib/uom/__tests__/sales-orders.pglite.test.ts:582–586` and the distinct zero-GL fixture in `src/lib/uom/__tests__/sales-order-invoice-void.pglite.test.ts`. — Partial: `sales-orders.pglite.test.ts` does not exist under that filename, while the receivable assertion is covered in `src/lib/uom/__tests__/sales-order-invoice-gl.pglite.test.ts:495` (PR #435 `17d4ad85e`, QA `JOB #41`) alongside `sales-order-invoice-void.pglite.test.ts` (PR #421 `ec6a87e7d`).
- [ ] T023 [US1] Reconcile B1 catalogue, lifecycle, barcode assignment, imports, bulk prices and scoped availability with the integrated base. Source 018: T035–T046 in `specs/018-units-of-measure/tasks.md`. — Partial: `018 T035–T037`, `T040–T045` verified in PR #418 (`407cbfc51`); `018 T038` (`ItemUnitsEditor.test.tsx`), `T039` (`configuration-concurrency.pg.test.ts`), and `T046` (full `T020` verification) remain open/partial.
- [x] T024 [US1] Retain purchase cost, quotation, receipt and purchase-invoice regressions through B2. Source 018: T047–T050 in `specs/018-units-of-measure/tasks.md`. — Verified: PR #418 (`407cbfc51`, `purchase-cost`, `quotation`, `receiving`, `purchase-invoice`, `dealership-import`).
- [ ] T025 [US1] Hold candidate adoption pending owner-approved isolated PostgreSQL 18 proof in `src/lib/uom/__tests__/receipt-concurrency.pg.test.ts`. Observe actual blocking, the 24/144/240 pcs outcomes, 6.000/36.000/60.000 KWD and both over-quantity refusals. Source 018: T051 in `specs/018-units-of-measure/tasks.md`. — Partial: QA `JOB #38` (PG `18.7`, `pospay/main @ 6d9d6c60d`) passed `receipt-concurrency.pg.test.ts` `1/1` (`0` deadlocks, `24`/`144`/`240` pcs, `6.000`/`36.000`/`60.000 KWD`, `TEARDOWN_OK=True`); uses `Promise.all` without deterministic barriers or direct `pg_blocking_pids` lock-wait observation.
- [ ] T026 [US1] Reconcile source-linked purchase commands, costing, receiving, invoicing, audit and final regression runs including unchanged guarded balances. Source 018: T052–T062 in `specs/018-units-of-measure/tasks.md`. — Partial: `018 T052`, `T054–T060` verified in PR #418/#421/#439/#446/#456/#468; `018 T053` (`vehicle-imports`), `T061` (`purchase-audit.ts`), and `T062` (final-head receipt) remain partial.
- [ ] T027 [US1] Reconcile approved availability, hold, layaway and order evidence. Preserve blocked dependent assertions separately without running any denied action. Source 018: T063–T066 in `specs/018-units-of-measure/tasks.md`. — Partial: `018 T064`–`T065` verified in PR #421/#450; `T063` (`holds.pglite.test.ts`) blocked by `G3` and `T066` partial (no `sales-orders.pglite.test.ts`).
- [ ] T028 [US1] Maintain owner decision gate only at `Rejected("approval request failed")`. No retry, bypass or activation. Keep the upstream item open. Source 018: T067 in `specs/018-units-of-measure/tasks.md`. — FROZEN at Owner Gate `G3` (`Rejected("approval request failed")` — zero retry, bypass, or activation).
- [ ] T029 [US1] Verify shared availability and serial selection in `src/lib/uom/availability.ts` against decision 181 including 70/53/17. Source 018: T068 in `specs/018-units-of-measure/tasks.md`. — Partial: `src/lib/uom/availability.ts` landed in PR #421 (`ec6a87e7d`); `src/lib/pos/hold-stock.ts` untouched while `018 T067` is frozen.
- [ ] T030 [US1] Keep 018 T069 structured persistence blocked in `src/app/api/held-sales/route.ts` while 018 T067 is frozen. Preserve existing readers. Source 018: T069 in `specs/018-units-of-measure/tasks.md`. — FROZEN at Owner Gate `G3` (blocked while `018 T067` is frozen).
- [ ] T031 [US1] Recheck `src/app/api/items/[id]/reservations/route.ts` across warehouses. Retain the 3/3 selected and 18 skipped historical distinction. Source 018: T070 in `specs/018-units-of-measure/tasks.md`. — Partial: `src/app/api/items/[id]/reservations/route.ts` landed in PR #421 (`ec6a87e7d`); `src/lib/inventory/available-serial-stock.ts` untouched.
- [ ] T032 [US1] Reconcile work orders and estimates with a single final-head run including `src/lib/uom/__tests__/work-order-invoice.pglite.test.ts`. Never add overlapping focused outcomes. Source 018: T071 in `specs/018-units-of-measure/tasks.md`. — Partial: work-order & estimate integration and `src/lib/uom/__tests__/work-order-invoice.pglite.test.ts` landed in PR #421 (`ec6a87e7d`), but no single final-head execution receipt on `17d4ad85e` is recorded.
- [ ] T033 [US1] Reconcile creation at 72/0 with 48 demand, deposit and balance before completion. Verify factor 24 after edit to 20, 12.000 KWD issue and refusal at 47 in `src/app/api/layaways/[id]/complete/route.ts`. Source 018: T072–T073 in `specs/018-units-of-measure/tasks.md`. — Partial: layaway creation & locked completion landed in PR #450 (`895bd2041`, `src/app/api/layaways/[id]/complete/route.ts` & `src/lib/uom/layaway.ts`), but no dedicated final-head execution receipt on `17d4ad85e` is recorded.
- [ ] T034 [US1] Integrate reservation, repeated lines, partial fulfilment, cancellation and replay in `src/lib/uom/fulfilment.ts`. Count 20 + 12 once. Recheck 76 guards and 4 broadcasts. Source 018: T074–T076 in `specs/018-units-of-measure/tasks.md`. — Partial: `src/lib/uom/fulfilment.ts` & `sales-orders` routes landed in PR #421 (`ec6a87e7d`) and `create-invoice/route.ts` GL posting in PR #435 (`17d4ad85e`, QA `JOB #41` `sales-order-invoice-gl.pglite.test.ts` `14/14` + ratchets), but no explicit final-head recheck receipt for the `76` guards and `4` broadcasts is recorded.

### Field implementation within the source packages

- [x] T035 [US1] Reconcile and remediate recovered ItemUnit persistence in `src/lib/db/schema.ts` and validation in `src/lib/uom/catalogue.ts`. Correct only mismatches and retain verified behavior per `data-model.md` (`ItemUnit.id`), `data-model.md` (`ItemUnit.tenantId`), `data-model.md` (`ItemUnit.itemId`), `data-model.md` (`ItemUnit.unitId`), `data-model.md` (`ItemUnit.conversionFactor`), `data-model.md` (`ItemUnit.quantityIncrement`). — Verified: PR #388 (`03edf032d`) & PR #418 (`407cbfc51`).
- [x] T036 [US1] Reconcile active mapping and permission checks in `src/lib/uom/catalogue.ts` per `data-model.md` (`ItemUnit.isBase`), `data-model.md` (`ItemUnit.isActive`), `data-model.md` (`ItemUnit.version`), `data-model.md` (`ItemUnit.allowPurchase`), `data-model.md` (`ItemUnit.allowSale`), `data-model.md` (`ItemUnit.allowConsumption`), `data-model.md` (`ItemUnit.isDefaultPurchase`), `data-model.md` (`ItemUnit.isDefaultSale`), `data-model.md` (`ItemUnit.sellingPrice`), `data-model.md` (`ItemUnit.barcode`). — Verified: PR #418 (`407cbfc51`).
- [x] T037 [US1] Bind accepted mapping versions in `src/lib/uom/purchase.ts` per `data-model.md` (`UnitLine.itemUnitId`), `data-model.md` (`UnitLine.unitCode`), `data-model.md` (`UnitLine.baseUnitCode`), `data-model.md` (`UnitLine.conversionFactor`), `data-model.md` (`UnitLine.quantityIncrement`), `data-model.md` (`UnitLine.unitVersion`). — Verified: PR #418 (`407cbfc51`).
- [x] T038 [US1] Preserve accepted quantity, terms and pricing in `src/lib/uom/purchase.ts` per `data-model.md` (`UnitLine.quantity`), `data-model.md` (`UnitLine.baseQuantity`), `data-model.md` (`UnitLine.pricingBaseAmount`), `data-model.md` (`PurchaseOrderLine.receivedBaseQuantity`), `data-model.md` (`PurchaseOrderLine.orderedComponents`). — Verified: PR #418 (`407cbfc51`).
- [x] T039 [US1] Post accepted receipt quantities and amounts in `src/lib/uom/receiving.ts` per `data-model.md` (`Receipt.baseQuantityReceived`), `data-model.md` (`Receipt.baseQuantityAccepted`), `data-model.md` (`Receipt.baseQuantityRejected`), `data-model.md` (`Receipt.unitPrice`), `data-model.md` (`Receipt.receivedValue`), `data-model.md` (`Receipt.acceptedValue`), `data-model.md` (`Receipt.stockPosted`). — Verified: PR #418 (`407cbfc51`).
- [ ] T040 [US1] Allocate and trace billed shares in `src/lib/uom/purchase-invoice.ts` per `data-model.md` (`Receipt.receivedComponents`), `data-model.md` (`Receipt.acceptedComponents`), `data-model.md` (`PurchaseLine.allocatedComponents`), `data-model.md` (`PurchaseLine.purchaseOrderItemId`), `data-model.md` (`PurchaseLine.purchaseReceiptItemId`), `data-model.md` (`PurchaseLine.originalPurchaseItemId`), `data-model.md` (`PurchaseLine.stockPosted`). — Partial: `receivedComponents`, `acceptedComponents`, `allocatedComponents`, `purchaseOrderItemId`, `purchaseReceiptItemId`, `stockPosted` landed in `src/lib/uom/purchase-invoice.ts` (PR #418 `407cbfc51`); `originalPurchaseItemId` is absent from `purchase-invoice.ts`.
- [x] T041 [US1] Enforce purchase replay in `src/lib/uom/purchase-invoice.ts` per `data-model.md` (`Purchase.poCommandId`), `data-model.md` (`Purchase.poCommandActorId`), `data-model.md` (`Purchase.poCommandHash`), `data-model.md` (`Purchase.poCommandResult`). — Verified: PR #418 (`407cbfc51`, `poCommand*` in `src/lib/uom/purchase-invoice.ts`).
- [ ] T042 [US1] Unify physical claims in `src/lib/uom/availability.ts` per `data-model.md` (`StockClaim.source`), `data-model.md` (`StockClaim.warehouseId`), `data-model.md` (`StockClaim.itemId`), `data-model.md` (`StockClaim.baseQuantity`), `data-model.md` (`StockClaim.serials`). — Partial: `src/lib/uom/availability.ts` landed in PR #421 (`ec6a87e7d`); hold-stock integration awaits `G3`.
- [ ] T043 [US1] Bind fulfilment and original source in `src/lib/uom/fulfilment.ts` per `data-model.md` (`OrderLine.fulfilledBaseQuantity`), `data-model.md` (`SaleLine.salesOrderItemId`), `data-model.md` (`SaleLine.originalSaleItemId`). — Partial: `fulfilledBaseQuantity` & `salesOrderItemId` landed in `src/lib/uom/fulfilment.ts` (PR #421 `ec6a87e7d`); `originalSaleItemId` awaits `018 T107`.
- [ ] T044 [US1] Reconcile issue and return cost and measurement projections in `src/lib/db/schema.ts` per `data-model.md` (`SaleLine.lineCogs`), `data-model.md` (`SaleLine.returnedCogs`), `data-model.md` (`SaleLine.measuredQuantity`), `data-model.md` (`SaleLine.measurementUnitCode`). — Partial: schema columns landed in PR #388 (`03edf032d`); checkout/return population awaits `018 T086–T095` & `T107–T110`.

### Integration and verification

- [ ] T045 [US1] Complete checkout, measured quantities, exact stock, cost, financial effects and integration regressions on the coordinated head. Keep hold-dependent cases explicitly blocked. Source 018: T077–T096 in `specs/018-units-of-measure/tasks.md`.
- [ ] T046 [US1] Complete source-linked customer and supplier returns, serials, invoice void, cost and reversal races. Preserve 018 T110 and 018 T066 accounting evidence independently. Source 018: T097–T111 in `specs/018-units-of-measure/tasks.md`. — Partial: `018 T097–T099`, `T106`, `T111` verified in PR #418/#442/#446/#456/#457; `018 T103–T105` partial and `018 T100–T102`, `T107–T110` remain open.
- [x] T047 [US1] Resolve PM70 with accounting/payments across `src/app/api/sales-orders/[id]/create-invoice/route.ts` and `src/lib/accounting/auto-post.ts`. Require one 8.400 debit before, matched 8.400 credit after and two entries. Preserve physical 24 pcs / 7.800 KWD proof. — Verified: PR #435 (`17d4ad85e`, `Slice 2D` / `PM70`) + QA `JOB #41` (PG `18.7`, `190` migrations `0000..0189`, `6/6` suites `46/46 PASS`, `sales-order-invoice-gl.pglite.test.ts` `14/14`, `0` unexpected deadlocks, `TEARDOWN_OK=True`).
- [ ] T048 [US1] Complete exact packaging barcode resolution and collision races. Source 018: T112–T116 in `specs/018-units-of-measure/tasks.md`. — Partial: `018 T115–T116` verified in PR #427 (`3193f148d`); `T112` lacks join tenant-binding capture assertions, `T113` awaits live PG `18.7` QA JOB, and `T114` (`UnitSelect.test.tsx`) is absent.
- [ ] T049 [US1] Complete consumption, recipe and waste conversions including legacy and gram cases. Source 018: T117–T126 in `specs/018-units-of-measure/tasks.md`. — Partial: `018 T117–T119`, `T121–T123` verified in PR #427 (`3193f148d`); `T120`, `T124–T126` (restaurant split/settlement) remain open.
- [ ] T050 [US1] Complete offline evidence and reconciliation, including signed structured returns. Account individually for all four compatibility skips. Source 018: T127–T129 in `specs/018-units-of-measure/tasks.md`.
- [ ] T051 [US1] Complete commercial screens, wrapper compatibility, imports and translations. Source 018: T130–T143 in `specs/018-units-of-measure/tasks.md`. — Partial: non-split `018 T141` shipped in PR #457 (`e847dc8c2`) & PR #468 (`41e02ee12`); `T130–T140`, `T142–T143` and split-return owning-bill UI remain open.
- [ ] T052 [US1] Complete reports, exports and historical print with locked accepted values. Source 018: T144–T151 in `specs/018-units-of-measure/tasks.md`.
- [ ] T053 [US1] Audit every integrated lock path against `docs/pospay/LOCK_ORDER.md`. Source 018: T152 in `specs/018-units-of-measure/tasks.md`.
- [ ] T054 [US1] Map all 434 FR acceptance criteria, 65 scenarios, 18 success criteria and 62 rejection pairs to exact evidence with no residual cases credited from 025. Source 018: T153 in `specs/018-units-of-measure/tasks.md`.
- [ ] T055 [US1] Run targeted migration, permission, constraints, deletion, fixture, UI and volume checks against the [plan budgets](plan.md#workload-and-contention-checks). Source 018: T154 in `specs/018-units-of-measure/tasks.md`.
- [ ] T056 [US1] Prove six concurrency files and fifteen distinct race scenarios under K2 with separate outcomes. Source 018: T155 in `specs/018-units-of-measure/tasks.md`.
- [ ] T057 [US1] Run `e2e/tests/critical/units-of-measure.spec.ts` and `e2e/tests/critical/units-of-measure-responsive.spec.ts` across eight cells. Reconcile 29 pcs / 9.550 KWD. Source 018: T156 in `specs/018-units-of-measure/tasks.md`.
- [ ] T058 [US1] Require full gates, round 3/3 within budget, integrated diff, independent debate, scoped disclosure, Codex bot, CI and ops evidence. Report every blocked item. Source 018: T157–T159 in `specs/018-units-of-measure/tasks.md`.

**Checkpoint**: Authorized UOM evidence reconciles. Frozen and blocked work remains visible.


## Phase 4: User Story 2 - Repair customer policy and qualify 6.8 (Priority: P1)

**Goal**: Protect capacity and policy history under R3, 6.8-Q1–Q8 and P1–P4. FR-006–011, SC-003–004.

**Independent Test**: Compete for the last credit across two branches, block, collect and replay a covered offline sale. Compare the cashier view to manager history.

### Entry, tests and upstream work packages

- [ ] T059 [US2] Reconcile Walid’s 2026-12-26 D1–D3 approvals with R3/Q1–Q8 and preserve P1–P4. Rerun `/speckit-analyze` before 031 T011–T034 for D2 Option 2. D2 resumes online work automatically after fresh credit/eligibility checks; offline Q7 manual review is still required. PR #413 already landed immutable `0188`; track any follow-on allocation through T101. Source 031: T001 in `specs/031-customer-credit-tags-block/tasks.md`.
- [ ] T060 [US2] Rebuild two-tenant fixtures and reproduce migration, policy, RLS and customer review failures. Source 031: T002–T003 in `specs/031-customer-credit-tags-block/tasks.md`. — Partial: `customer-policy.pglite.test.ts` (db) & `customer-credit.ts` fixtures landed in PR #413 (`6d9d6c60d`); `src/app/api/__tests__/customer-policy.pglite.test.ts` remains open.
- [ ] T061 [P] [US2] Reproduce Neon 1 across `src/lib/db/__tests__/schema-catalog.pglite.test.ts`, `src/lib/db/__tests__/schema-indexes.pglite.test.ts` and `src/lib/db/__tests__/schema-nullability.pglite.test.ts` before changes. — Open: no pre-change reproduction receipt recorded; `schema-catalog`/`schema-indexes`/`schema-nullability` passed post-fix in QA `JOB #36` without referencing `customer_policy_events`.
- [ ] T062 [P] [US2] Reproduce Neon 2–7 with real vehicle, generic policy, import and branch requests in `src/app/api/__tests__/customer-capacity.pglite.test.ts`. — Partial: `customer-capacity.pglite.test.ts` landed in PR #413 (`6d9d6c60d`) & passed QA `JOB #36` (`Neon 3–7` assertions present); `Neon 2` bank-transfer settlement fails closed under owner-approved `D1` Option 1 (2026-12-26) pending verified bank-transfer settlement.
- [ ] T063 [US2] Address Neon 8 by replacing synthetic races in `src/lib/customers/__tests__/capacity.pg.test.ts` with HTTP handler contention. Cover AC-03c/d, AC-04d/e, AC-07c and AC-09c. In 031 T008 distinguish candidate checks from real writer reruns after 031 T014, 031 T019, 031 T023 and 031 T027. Require actual handler evidence at each boundary for sign-off. — Partial: `src/lib/customers/__tests__/capacity.pg.test.ts` landed in PR #413 (`6d9d6c60d`) and passed `11/11` in QA `JOB #36`, but `capacity.pg.test.ts:2` explicitly defers `AC-03d`, `AC-07c`, and `AC-09c` themselves (not merely reruns) until downstream writers (`031 T014`/`T019`/`T023`/`T027`) land.
- [ ] T064 [US2] Add missing vehicle conflict, full and credit_only invoice, HTTP policy rejection, NFC/casefold, currency/status, block/display reason, offline RLS and tenant deletion cases in `src/lib/db/__tests__/customer-policy.pglite.test.ts` and `src/app/api/__tests__/customer-policy.pglite.test.ts` with corresponding handler suites. — Partial: `src/lib/db/__tests__/customer-policy.pglite.test.ts` landed in PR #413 (`6d9d6c60d`); `src/app/api/__tests__/customer-policy.pglite.test.ts` is absent.
- [x] T065 [US2] Prepare the Neon 1 candidate in `src/lib/db/schema.ts` against preserved SQL and the model. Reconcile generated fields, references, constraints, predicates and defaults. Defer numbered SQL, snapshot and journal work for 031 T004 and 031 T005 to 035 T101. Source 031: T004–T005 in `specs/031-customer-credit-tags-block/tasks.md`. — Verified: PR #413 (`6d9d6c60d`, slot `0188_customer_credit_tags_block.sql` allocated & merged) + QA `JOB #36` (`15/15` suites `124/124 PASS`, `WARN_0188_COUNT=0`, `CHAIN_OK=true`).

### Field implementation within the source packages

- [x] T066 [US2] Reconcile customer extension in `src/lib/db/schema.ts` per `data-model.md` (`customers.credit_limit`), `data-model.md` (`customers.block_status`), `data-model.md` (`customers.display_reason`), `data-model.md` (`customers.policy_version`). — Verified: PR #413 (`6d9d6c60d`, `0188` + `schema.ts`) + QA `JOB #36`.
- [x] T067 [US2] Map policy event identity and server timing in `src/lib/db/schema.ts` per `data-model.md` (`customer_policy_events.tenant_id`), `data-model.md` (`customer_policy_events.customer_id`), `data-model.md` (`customer_policy_events.version`), `data-model.md` (`customer_policy_events.actor_id`), `data-model.md` (`customer_policy_events.request_key`), `data-model.md` (`customer_policy_events.occurred_at`). — Verified: PR #413 (`6d9d6c60d`, `0188` + `schema.ts`) + QA `JOB #36`.
- [x] T068 [US2] Constrain immutable event payload in `src/lib/db/schema.ts` per `data-model.md` (`customer_policy_events.reason`), `data-model.md` (`customer_policy_events.before`), `data-model.md` (`customer_policy_events.after`), `data-model.md` (`customer_policy_events.response`). — Verified: PR #413 (`6d9d6c60d`, `0188` + `schema.ts`) + QA `JOB #36`.
- [x] T069 [US2] Map tag vocabulary, links and search in `src/lib/db/schema.ts` per `data-model.md` (`customer_tags.tenant_id`), `data-model.md` (`customer_tags.id`), `data-model.md` (`customer_tags.name`), `data-model.md` (`customer_tags.name_key`), `data-model.md` (`customer_tag_links.tenant_id`), `data-model.md` (`customer_tag_links.customer_id`), `data-model.md` (`customer_tag_links.tag_id`). — Verified: PR #413 (`6d9d6c60d`, `0188` + `schema.ts`) + QA `JOB #36`.
- [x] T070 [US2] Implement scoped order operation identity in `src/lib/db/schema.ts` per `data-model.md` (`customer_order_operations.tenant_id`), `data-model.md` (`customer_order_operations.branch_id`), `data-model.md` (`customer_order_operations.actor_id`), `data-model.md` (`customer_order_operations.request_key`), `data-model.md` (`customer_order_operations.kind`), `data-model.md` (`customer_order_operations.source_id`). — Verified: PR #413 (`6d9d6c60d`, `0188` + `schema.ts`) + QA `JOB #36`.
- [x] T071 [US2] Bind order replay and inverse in `src/lib/db/schema.ts` per `data-model.md` (`customer_order_operations.customer_id`), `data-model.md` (`customer_order_operations.revision`), `data-model.md` (`customer_order_operations.binding`), `data-model.md` (`customer_order_operations.result`), `data-model.md` (`customer_order_operations.invoice_id`), `data-model.md` (`customer_order_operations.inverse_of`). — Verified: PR #413 (`6d9d6c60d`, `0188` + `schema.ts`) + QA `JOB #36`.
- [x] T072 [US2] Restore both generated order references in `src/lib/db/schema.ts` per `data-model.md` (`customer_order_operations.sales_orders_id`), `data-model.md` (`customer_order_operations.work_orders_id`). — Verified: PR #413 (`6d9d6c60d`, `0188` generated column + `schema.ts`) + QA `JOB #36`.
- [x] T073 [US2] Map source review identity in `src/lib/db/schema.ts` per `data-model.md` (`customer_source_reviews.tenant_id`), `data-model.md` (`customer_source_reviews.branch_id`), `data-model.md` (`customer_source_reviews.actor_id`), `data-model.md` (`customer_source_reviews.request_key`), `data-model.md` (`customer_source_reviews.kind`), `data-model.md` (`customer_source_reviews.source_id`). — Verified: PR #413 (`6d9d6c60d`, `0188` + `schema.ts`) + QA `JOB #36`.
- [x] T074 [US2] Constrain review decision and expected revision in `src/lib/db/schema.ts` per `data-model.md` (`customer_source_reviews.customer_id`), `data-model.md` (`customer_source_reviews.event_version`), `data-model.md` (`customer_source_reviews.reason`), `data-model.md` (`customer_source_reviews.decision`), `data-model.md` (`customer_source_reviews.occurred_at`), `data-model.md` (`customer_source_reviews.expected_revision`). — Verified: PR #413 (`6d9d6c60d`, `0188` + `schema.ts`) + QA `JOB #36`.
- [x] T075 [US2] Persist review result and payload in `src/lib/db/schema.ts` per `data-model.md` (`customer_source_reviews.revision`), `data-model.md` (`customer_source_reviews.payload`), `data-model.md` (`customer_source_reviews.response`). — Verified: PR #413 (`6d9d6c60d`, `0188` + `schema.ts`) + QA `JOB #36`.
- [x] T076 [US2] Restore order, hold, restaurant and appointment generated references in `src/lib/db/schema.ts` per `data-model.md` (`customer_source_reviews.sales_orders_id`), `data-model.md` (`customer_source_reviews.work_orders_id`), `data-model.md` (`customer_source_reviews.held_sales_id`), `data-model.md` (`customer_source_reviews.restaurant_orders_id`), `data-model.md` (`customer_source_reviews.appointments_id`). — Verified: PR #413 (`6d9d6c60d`, `0188` generated columns + `schema.ts`) + QA `JOB #36`.
- [x] T077 [US2] Restore service, waitlist, layaway and reservation generated references in `src/lib/db/schema.ts` per `data-model.md` (`customer_source_reviews.service_appointments_id`), `data-model.md` (`customer_source_reviews.service_waitlist_entries_id`), `data-model.md` (`customer_source_reviews.layaways_id`), `data-model.md` (`customer_source_reviews.reservations_id`). — Verified: PR #413 (`6d9d6c60d`, `0188` generated columns + `schema.ts`) + QA `JOB #36`.
- [x] T078 [US2] Bind offline grant identity in `src/lib/db/schema.ts` per `data-model.md` (`pos_offline_policy_receipts.tenant_id`), `data-model.md` (`pos_offline_policy_receipts.branch_id`), `data-model.md` (`pos_offline_policy_receipts.device_id`), `data-model.md` (`pos_offline_policy_receipts.generation_id`), `data-model.md` (`pos_offline_policy_receipts.customer_id`), `data-model.md` (`pos_offline_policy_receipts.grant_id`), `data-model.md` (`pos_offline_credit_allocations.tenant_id`), `data-model.md` (`pos_offline_credit_allocations.branch_id`), `data-model.md` (`pos_offline_credit_allocations.device_id`), `data-model.md` (`pos_offline_credit_allocations.generation_id`), `data-model.md` (`pos_offline_credit_allocations.customer_id`), `data-model.md` (`pos_offline_credit_allocations.grant_id`). — Verified: PR #413 (`6d9d6c60d`, `0188` + `schema.ts`) + QA `JOB #36`.
- [x] T079 [US2] Constrain offline receipt boundary in `src/lib/db/schema.ts` per `data-model.md` (`pos_offline_policy_receipts.policy_version`), `data-model.md` (`pos_offline_policy_receipts.high_water`), `data-model.md` (`pos_offline_policy_receipts.receipt`), `data-model.md` (`pos_offline_action_events.tenant_id`), `data-model.md` (`pos_offline_action_events.action_id`), `data-model.md` (`pos_offline_action_events.event_type`). — Verified: PR #413 (`6d9d6c60d`, `0188` + `schema.ts`) + QA `JOB #36`.
- [x] T080 [US2] Apply order commitments and cursors in `src/lib/db/schema.ts` per `data-model.md` (`sales_orders.policy_cursor`), `data-model.md` (`sales_orders.credit_revision`), `data-model.md` (`sales_orders.credit_held`), `data-model.md` (`sales_orders.credit_currency`), `data-model.md` (`work_orders.policy_cursor`), `data-model.md` (`work_orders.credit_revision`), `data-model.md` (`work_orders.credit_held`), `data-model.md` (`work_orders.credit_currency`). — Verified: PR #413 (`6d9d6c60d`, `0188` + `schema.ts`) + QA `JOB #36`.
- [x] T081 [US2] Apply hold, restaurant and appointment revisions in `src/lib/db/schema.ts` per `data-model.md` (`held_sales.policy_cursor`), `data-model.md` (`held_sales.policy_revision`), `data-model.md` (`restaurant_orders.policy_cursor`), `data-model.md` (`restaurant_orders.policy_revision`), `data-model.md` (`appointments.policy_cursor`), `data-model.md` (`appointments.policy_revision`). — Verified: PR #413 (`6d9d6c60d`, `0188` + `schema.ts`) + QA `JOB #36`.
- [x] T082 [US2] Apply remaining source cursors and revisions in `src/lib/db/schema.ts` per `data-model.md` (`service_appointments.policy_cursor`), `data-model.md` (`service_appointments.policy_revision`), `data-model.md` (`service_waitlist_entries.policy_cursor`), `data-model.md` (`service_waitlist_entries.policy_revision`), `data-model.md` (`layaways.policy_cursor`), `data-model.md` (`layaways.policy_revision`), `data-model.md` (`reservations.policy_cursor`), `data-model.md` (`reservations.policy_revision`). — Verified: PR #413 (`6d9d6c60d`, `0188` + `schema.ts`) + QA `JOB #36`.
- [ ] T083 [US2] Implement confirmed policy projection in `src/lib/customers/policy.ts` per `data-model.md` (`Customer.creditLimit`), `data-model.md` (`Customer.blockStatus`), `data-model.md` (`Customer.displayReason`), `data-model.md` (`Customer.policyVersion`). — Partial: `policyView` & guards landed in `src/lib/customers/policy.ts` (PR #413 `6d9d6c60d`); policy-event persistence belongs to `031 T018` / `035 T102`.
- [ ] T084 [US2] Assemble protected policy history in `src/lib/customers/policy.ts` per `data-model.md` (`PolicyEvent.customerId`), `data-model.md` (`PolicyEvent.version`), `data-model.md` (`PolicyEvent.actorId`), `data-model.md` (`PolicyEvent.reason`), `data-model.md` (`PolicyEvent.before`), `data-model.md` (`PolicyEvent.after`). — Open: `customer_policy_events` history writer belongs to `031 T018` / `035 T102`.
- [ ] T085 [US2] Bind policy replay to authorized changes in `src/lib/customers/policy.ts` per `data-model.md` (`PolicyEvent.occurredAt`), `data-model.md` (`PolicyEvent.requestKey`), `data-model.md` (`PolicyEvent.response`). — Open: `requestKey`/`occurredAt` policy replay handler belongs to `031 T018` / `035 T102`.
- [ ] T086 [US2] Implement order exposure transitions in `src/lib/customers/order-holds.ts` per `data-model.md` (`SalesOrder.creditHeld`), `data-model.md` (`WorkOrder.creditHeld`), `data-model.md` (`SalesOrder.creditCurrency`), `data-model.md` (`WorkOrder.creditCurrency`), `data-model.md` (`SalesOrder.creditRevision`), `data-model.md` (`WorkOrder.creditRevision`).
- [ ] T087 [US2] Persist substitution outcomes in `src/lib/customers/order-holds.ts` per `data-model.md` (`OrderOperation.requestKey`), `data-model.md` (`OrderOperation.binding`), `data-model.md` (`OrderOperation.result`).
- [ ] T088 [US2] Apply D2 Option 2: after explicit lift of full block, interrupted online commitments resume automatically after fresh locked credit/eligibility checks, without a separate manual review endpoint. Keep `Source.revision` active and leave the immutable `0188` online review objects inert; offline Q7 still requires `/pos/offline/reviews`.
- [ ] T089 [US2] Authenticate receipt and completion boundaries in `src/lib/pos/offline/credit-server.ts` per `data-model.md` (`Notice.policyVersion`), `data-model.md` (`Notice.highWater`), `data-model.md` (`Notice.receipt`), `data-model.md` (`Completion.policyVersion`), `data-model.md` (`Completion.sequence`).
- [ ] T090 [US2] Implement canonical tag operations in `src/lib/customers/tags.ts` per `data-model.md` (`Tag.id`), `data-model.md` (`Tag.name`), `data-model.md` (`Tag.nameKey`), `data-model.md` (`CustomerTag.customerId`), `data-model.md` (`CustomerTag.tagId`).

### Integration and verification

- [x] T091 [US2] Integrate policy codes, allowlists, fresh permissions, import refusal and validation. Source 031: T006 in `specs/031-customer-credit-tags-block/tasks.md`. — Verified: PR #413 (`6d9d6c60d`, `policy.ts`, `schemas/customers.ts`, `import/{preview,execute}` reusing existing `require-fresh-permission.ts`).
- [ ] T092 [US2] Complete capacity tests, customer locks and vehicle and invoice adapters. Reconcile all initial implementation work with current main. Source 031: T007–T010 in `specs/031-customer-credit-tags-block/tasks.md`. — Partial: `credit-limit.ts` & `capacity.pg.test.ts` landed in PR #413 (`6d9d6c60d`) + QA `JOB #36`; full `031 T007–T010` completion awaits `Neon 2` bank settlement and `T014` live substitution.
- [ ] T093 [US2] Fix Neon 2 in `src/app/api/vehicle-sales/route.ts` and `src/lib/validation/schemas/vehicles.ts`. Separate received, applied and excess, verify bank transfers and match posOpeningEntryId and settlementId. — Partial: `vehicle-sales/route.ts` separates received/applied/excess and checks `posOpeningEntryId` in PR #413 (`6d9d6c60d`); `bank_transfer` fails closed (`VEHICLE_PAYMENT_UNVERIFIED`) because no verified bank-settlement writer / `settlementId` matching exists yet.
- [ ] T094 [US2] Fix Neon 3 in `src/app/api/vehicle-sales/route.ts` and `src/lib/idempotency/server.ts` with UUID command keys, 409 CUSTOMER_REQUEST_CONFLICT and private, no-store responses. — Partial: `vehicle-sales/route.ts` enforces UUID `Idempotency-Key`, `409 CUSTOMER_REQUEST_CONFLICT` and `private, no-store` in PR #413 (`6d9d6c60d`); `src/lib/idempotency/server.ts` was untouched.
- [x] T095 [US2] Fix Neon 4 in `src/app/api/vehicle-sales/route.ts` by resolving branch authority before the vehicle lock and rechecking it under lock. — Verified: PR #413 (`6d9d6c60d`, pre-lock `preLockBranchId` read & under-lock `resolveBranch`/`requireBranchAccess` in `src/app/api/vehicle-sales/route.ts`).
- [ ] T096 [US2] Prepare the generic-write half of Neon 5 in `src/app/api/customers/route.ts`, `src/app/api/customers/[id]/route.ts` and `src/components/modals/CustomerFormModal.tsx`. Reject creditLimit including null. Hold release and closure for the dedicated policy surface in 035 T102. — Partial: generic-write half landed in PR #413 (`6d9d6c60d`, `customers/route.ts`, `customers/[id]/route.ts`, `CustomerFormModal.tsx`); held open pending dedicated policy surface in `035 T102`.
- [x] T097 [US2] Fix Neon 6 in `src/app/api/vehicle-sales/route.ts` by passing the saved taxBreakdown to postSaleToGL and returning glRefusal before generic 500. — Verified: PR #413 (`6d9d6c60d`, `taxBreakdown` & `glRefusal` in `src/app/api/vehicle-sales/route.ts`).
- [x] T098 [US2] Fix Neon 7 in `src/lib/validation/schemas/customers.ts`, `src/lib/customers/policy.ts`, `src/app/api/import/preview/route.ts` and `src/app/api/import/execute/route.ts`. Use issue.code, translated errorResponse, no-store, CREDIT_REASON_REQUIRED and INVALID_CUSTOMER_POLICY. — Verified: PR #413 (`6d9d6c60d`, `schemas/customers.ts`, `policy.ts`, `import/{preview,execute}/route.ts`, `private, no-store` via `customerRefusal`).
- [x] T099 [US2] Fix Neon 9 by pinning candidate SQL function search paths to public, pg_temp per `specs/035-inventory-phase6-e2e-closure/data-model.md` and deduplicating auth in `src/app/api/vehicle-sales/route.ts` and `src/app/api/work-orders/[id]/invoice/route.ts`. — Verified: PR #413 (`6d9d6c60d`, `SET search_path = public, pg_temp` in `0188` SQL functions & single `authWithCompany()` per handler in `vehicle-sales/route.ts` and `work-orders/[id]/invoice/route.ts`).
- [ ] T100 [US2] Run the pre-allocation checkpoint. Compare the draft ORM with the unnumbered SQL candidate for Neon 1 and verify Neon 2–4 and Neon 6–9 against `specs/035-inventory-phase6-e2e-closure/research.md` on the candidate. Record handler coverage and pending reruns. Keep Neon 5 open for 035 T102. Request PM allocation only after candidate checks pass. — Partial: slot `0188` allocated and merged in PR #413 (`6d9d6c60d`) with QA `JOB #36` (`15/15` `124/124 PASS`, `WARN_0188_COUNT=0`); `Neon 2` bank-transfer settlement fails closed under owner-approved `D1` Option 1 (2026-12-26) pending verified bank-transfer settlement and `Neon 5` remains open for `035 T102`.
- [ ] T101 [US2] Run the post-allocation checkpoint once the PM assigns the real number and predecessor. Carry the verified draft into the final numbered SQL and replace the provisional snapshot, update `drizzle/meta/_journal.json` and recheck the chain, ORM, SQL, snapshot and isolated catalog against that predecessor. Require final Neon 1 sign-off before implementing order commitments, invoice substitution, cancellation and replay with cross-branch and repeated-line tests. Source 031: T011–T014 in `specs/031-customer-credit-tags-block/tasks.md`. — Partial: slot `0188` SQL/snapshot/journal parity landed in PR #413 (`6d9d6c60d`) + QA `JOB #36`; `031 T011–T014` (`order-holds.ts`, substitution & order-credit tests) remain open.
- [ ] T102 [US2] Deliver dedicated policy controls, blocks, history and translations together with 035 T096 to close Neon 5. Enforce 031 Q5 (6.8-Q5) and 031 FR-013. Search shows status, limit, total debt, available credit and approved public reason without private details. Preview shows total required and remaining to collect after coverage, separate from wallet and customer advances. Revalidate on submission. Source 031: T015–T020 in `specs/031-customer-credit-tags-block/tasks.md`.
- [ ] T103 [US2] Preserve blocked settlement, refund rights and exact stock effects. Defer integrated sign-off until dependencies land. Source 031: T021–T023 in `specs/031-customer-credit-tags-block/tasks.md`.
- [ ] T104 [US2] Implement authenticated offline receipts, mandatory offline Q7 review (online sources resume automatically after fresh credit/eligibility checks under D2 Option 2), and once-only reconciliation. Source 031: T024–T028 in `specs/031-customer-credit-tags-block/tasks.md`.
- [ ] T105 [US2] Deliver management, linking and filtering with price, access and loyalty neutrality. Source 031: T029–T032 in `specs/031-customer-credit-tags-block/tasks.md`.
- [ ] T106 [US2] After 035 T018, list and run `e2e/tests/ui-workflows/customer-credit.spec.ts`. Require all nine Neon fixes, repeat 031 T008 after each dependent writer per its rerun schedule, verify UI and success criteria and obtain independent standalone review. Keep combined acceptance open until 018, 025–028 and actual 019 are verified. Source 031: T033–T034 in `specs/031-customer-credit-tags-block/tasks.md`.

**Checkpoint**: Record standalone disposition and the separate combined acceptance state.


## Phase 5: User Story 3 - Establish the 6.2 stock ledger (Priority: P1)

**Goal**: Explain authoritative stock, compensation and 5910. FR-012–014, SC-005.

**Independent Test**: Post the 24-piece 10.000 KWD carton, inspect 0.008 KWD, compensate and reject a missing account without residue.

### Entry, tests and upstream work packages

- [ ] T107 [US3] Formally reconcile F01 in the delivery record against `specs/018-units-of-measure/spec.md:1929–1933` and FR-081. Require independent plan critique before 025 T002. Source 025: T001 in `specs/025-stock-ledger/tasks.md`.
- [ ] T108 [US3] Verify the integrated 018 source contracts, refresh all stock writers and obtain PM numbering. Source 025: T002–T004 in `specs/025-stock-ledger/tasks.md`.
- [ ] T109 [US3] Build two-tenant fixtures and red tests for writers, money, refusal and concurrency. Source 025: T005–T010 in `specs/025-stock-ledger/tasks.md`.
- [ ] T110 [P] [US3] Prove missing and conflicting 5910 mapping rollback in `src/app/api/__tests__/stock-ledger-rounding-accounts.pglite.test.ts`.
- [ ] T111 [P] [US3] Prove additive opening and untouched history, including NULL legacy count references requiring recount before completion, per 025 T011 and 025 T094 in `src/lib/inventory/__tests__/stock-ledger-migration.pglite.test.ts`.

### Field implementation within the source packages

- [ ] T112 [US3] Implement ledger cutover and nullable count references with mandatory recount for missing or stale positions in `src/lib/db/schema.ts` per `data-model.md` (`warehouse_stock.ledger_position`), `data-model.md` (`stock_take_items.expected_ledger_position`), `data-model.md` (`stock_movements.is_legacy`), `data-model.md` (`stock_movements.opening_origin`), `data-model.md` (`stock_movements.posting_position`), `data-model.md` (`stock_movements.balance_after`), `data-model.md` (`stock_movements.base_unit_code`).
- [ ] T113 [US3] Bind movement ownership and source trace in `src/lib/inventory/stock-posting.ts` per `data-model.md` (`stock_movements.type`), `data-model.md` (`stock_movements.quantity`), `data-model.md` (`stock_movements.posting_key`), `data-model.md` (`stock_movements.source_line_id`), `data-model.md` (`stock_movements.purchase_receipt_id`), `data-model.md` (`stock_movements.reverses_movement_id`), `data-model.md` (`purchase_receipt_items.posted_base_quantity`).
- [ ] T114 [US3] Preserve exact valuation and allocation cursor in `src/lib/inventory/stock-rounding.ts` per `data-model.md` (`stock_movements.valuation_currency`), `data-model.md` (`stock_movements.valuation_amount`), `data-model.md` (`stock_movements.rounded_stock_value`), `data-model.md` (`stock_movements.rounding_difference`), `data-model.md` (`stock_movements.valuation_basis_amount`), `data-model.md` (`stock_movements.valuation_basis_quantity`), `data-model.md` (`items.basis_amount`), `data-model.md` (`items.basis_quantity`), `data-model.md` (`items.basis_version`), `data-model.md` (`items.issued_thousandths`).
- [ ] T115 [US3] Implement mapped account pairs and deferred pairing checks in `src/lib/accounting/stock-rounding.ts` per `data-model.md` (`accounting_settings.defaultStockRoundingDifferencesAccountId`), `data-model.md` (`accounting_settings.defaultStockAccountId`), `data-model.md` (`stock_movements.rounding_account_id`), `data-model.md` (`stock_movements.rounding_stock_account_id`), `data-model.md` (`RoundingLeg.voucherType`), `data-model.md` (`RoundingLeg.voucherId`), `data-model.md` (`RoundingLeg.accountId`).
- [ ] T116 [US3] Retain scoped purchase deletion evidence in `src/lib/inventory/purchase-stock-reversal.ts` per `data-model.md` (`stock_purchase_deletion_refs.tenant_id`), `data-model.md` (`stock_purchase_deletion_refs.purchase_id`), `data-model.md` (`stock_purchase_deletion_refs.purchase_no`), `data-model.md` (`stock_purchase_deletion_refs.source_movement_id`), `data-model.md` (`stock_purchase_deletion_refs.reversal_movement_id`), `data-model.md` (`stock_purchase_deletion_refs.purchase_item_id`), `data-model.md` (`stock_purchase_deletion_refs.purchase_order_item_id`), `data-model.md` (`stock_purchase_deletion_refs.purchase_receipt_item_id`).
- [ ] T117 [US3] Capture authorized deleted shares in `src/lib/inventory/purchase-stock-reversal.ts` per `data-model.md` (`stock_purchase_deletion_refs.allocated_quantity`), `data-model.md` (`stock_purchase_deletion_refs.allocated_amount`), `data-model.md` (`stock_purchase_deletion_refs.deleted_by`), `data-model.md` (`stock_purchase_deletion_refs.deleted_at`).
- [ ] T118 [US3] Persist audit summary and truncation evidence in `src/lib/audit/runner.ts` per `data-model.md` (`StockAudit.tenantId`), `data-model.md` (`StockAudit.auditId`), `data-model.md` (`StockAudit.status`), `data-model.md` (`StockAudit.completedAt`), `data-model.md` (`StockAudit.counts`), `data-model.md` (`StockAudit.truncated`).

### Integration and verification

- [ ] T119 [US3] Implement migration, opening history, settings and additive account mapping in `src/lib/accounting/default-coa.ts`. Source 025: T011–T022 in `specs/025-stock-ledger/tasks.md`.
- [ ] T120 [US3] Implement prepareStockPosting and postStockMovement in `src/lib/inventory/stock-posting.ts` with exact sequencing, valuation, refusal and shared writer integration. Source 025: T023–T041 in `specs/025-stock-ledger/tasks.md`.
- [ ] T121 [US3] Complete transfers, receipt ownership, compensations and purchase deletion history. Source 025: T042–T060 in `specs/025-stock-ledger/tasks.md`.
- [ ] T122 [US3] Deliver scoped movement history, balances, exports and bilingual screens. Source 025: T061–T077 in `specs/025-stock-ledger/tasks.md`.
- [ ] T123 [US3] Reconcile counts, stale references, audit summaries, discrepancy investigation and permissions. Source 025: T078–T086 in `specs/025-stock-ledger/tasks.md`.
- [ ] T124 [US3] Measure 025 T094 against the [plan fixtures](plan.md#workload-and-contention-checks). Verify 20 writers, 38 scenarios, 45 refusal pairs and 17 Q7 checks plus UI, race, disclosure and release evidence. Source 025: T087–T097 in `specs/025-stock-ledger/tasks.md`.

**Checkpoint**: Opening, running balance, source and financial proof agree.


## Phase 6: User Story 4 - Trace 6.3 batches and expiry (Priority: P2)

**Goal**: Allocate by eligibility and preserve lot history. FR-015–016, SC-006.

**Independent Test**: Sell across the local cutoff, override an eligible lot, restore it and exhaust known stock before unknown fallback.

### Entry, tests and upstream work packages

- [ ] T125 [US4] Confirm merged 018 and 025, number and fixtures including unknown, deficit and restricted branches. Source 026: T001–T003 in `specs/026-batches-expiry/tasks.md`.
- [ ] T126 [P] [US4] Reproduce lot cutover and rollback in `src/app/api/__tests__/batches-expiry-cutover.pglite.test.ts`.
- [ ] T127 [P] [US4] Exercise tenant and branch boundaries in `src/app/api/__tests__/batches-expiry-scope.pglite.test.ts`.

### Field implementation within the source packages

- [ ] T128 [US4] Validate scoped lot identity and expiry in `src/lib/inventory/batch-policy.ts` per `data-model.md` (`Key.tenantId`), `data-model.md` (`Key.itemId`), `data-model.md` (`Key.warehouseId`), `data-model.md` (`Position.kind`), `data-model.md` (`Position.batchNumber`), `data-model.md` (`Position.expiryDate`).
- [ ] T129 [US4] Implement position states, serial links and legacy isolation in `src/lib/db/schema.ts` per `data-model.md` (`Position.manufacturingDate`), `data-model.md` (`Position.currentQuantity`), `data-model.md` (`Position.status`), `data-model.md` (`Position.firstReceiptAt`), `data-model.md` (`Serial.positionId`), `data-model.md` (`Position.operationalTenantId`), `data-model.md` (`Position.legacyReason`).
- [ ] T130 [US4] Persist ordered movement shares in `src/lib/inventory/batch-posting.ts` per `data-model.md` (`Allocation.movementId`), `data-model.md` (`Allocation.positionId`), `data-model.md` (`Allocation.ordinal`), `data-model.md` (`Allocation.delta`), `data-model.md` (`Allocation.balanceAfter`).
- [ ] T131 [US4] Record selection and original allocation, using `BatchEvent.sourceBridge` for verified pre-activation transfers without an original batch child, in `src/lib/inventory/batch-selection.ts` per `data-model.md` (`Allocation.mode`), `data-model.md` (`Allocation.choice`), `data-model.md` (`Allocation.originalId`).
- [ ] T132 [US4] Order activation and event replay in `src/lib/inventory/batch-state.ts` per `data-model.md` (`State.activationPosition`), `data-model.md` (`State.revision`), `data-model.md` (`State.phase`), `data-model.md` (`BatchEvent.evidence`), `data-model.md` (`BatchEvent.postingPosition`), `data-model.md` (`BatchEvent.ordinal`).
- [ ] T133 [US4] Bind event, reservation and count evidence in `src/lib/inventory/batch-posting.ts` per `data-model.md` (`BatchEvent.branchId`), `data-model.md` (`BatchEvent.settlement`), `data-model.md` (`BatchEvent.sourceBridge`), `data-model.md` (`Line.batchIntent`), `data-model.md` (`Reservation.shares`), `data-model.md` (`Count.batchSnapshot`).

### Integration and verification

- [ ] T134 [US4] Implement activation, state, serial bindings, locks, permissions and allocation integration. Source 026: T004–T021 in `specs/026-batches-expiry/tasks.md`.
- [ ] T135 [US4] Receive dated lots, reject missing dates and reconcile incoming quantity. Source 026: T022–T027 in `specs/026-batches-expiry/tasks.md`.
- [ ] T136 [US4] Allocate FEFO and permissioned overrides through checkout and competing reservations. Source 026: T028–T038 in `specs/026-batches-expiry/tasks.md`.
- [ ] T137 [US4] Verify tenant-local expiry warnings and 409 BATCH_EXPIRED on the next day. Source 026: T039–T042 in `specs/026-batches-expiry/tasks.md`.
- [ ] T138 [US4] Restore original lot and serial evidence on returns and reversals. Source 026: T043–T047 in `specs/026-batches-expiry/tasks.md`.
- [ ] T139 [US4] Trace transfer legs and stale count snapshots. Source 026: T048–T053 in `specs/026-batches-expiry/tasks.md`.
- [ ] T140 [US4] Prove legacy activation and visible unknown fallback without deadline or acknowledgement. Source 026: T054–T058 in `specs/026-batches-expiry/tasks.md`.
- [ ] T141 [US4] Integrate ingredient selection and linked kitchen effects. Source 026: T059–T063 in `specs/026-batches-expiry/tasks.md`.
- [ ] T142 [US4] Deliver trace and reconciliation views with scoped access. Source 026: T064–T068 in `specs/026-batches-expiry/tasks.md`.
- [ ] T143 [US4] Run mutation inventory, concurrency, responsive, review and release checks. Source 026: T069–T071 in `specs/026-batches-expiry/tasks.md`.

**Checkpoint**: Physical and lot balances reconcile with no expired issue.


## Phase 7: User Story 5 - Reconcile 6.4 waste (Priority: P2)

**Goal**: Charge actual loss once and restrict measured cost. FR-017–018, SC-007.

**Independent Test**: Compare sent portions made and discarded versus never made. Fully reverse and replace a separate loss.

### Entry, tests and upstream work packages

- [ ] T144 [US5] Confirm Q1–Q7 and integrated producers, readers and negative fixtures. Source 027: T001–T003 in `specs/027-waste-stock/tasks.md`.
- [ ] T145 [P] [US5] Reproduce legacy migration cases in `src/lib/db/__tests__/waste-stock-migration.pglite.test.ts`.
- [ ] T146 [P] [US5] Test authority and accounting rollback in `src/app/api/__tests__/waste-stock-boundaries.pglite.test.ts`.

### Field implementation within the source packages

- [ ] T147 [US5] Map waste identity and site in `src/lib/db/schema.ts` per `data-model.md` (`WasteLog.kind`), `data-model.md` (`WasteLog.operationKey`), `data-model.md` (`WasteLog.ordinal`), `data-model.md` (`WasteLog.warehouseId`), `data-model.md` (`WasteLog.branchId`).
- [ ] T148 [US5] Implement quantity, reason and historical valuation in `src/lib/inventory/waste-posting.ts` per `data-model.md` (`WasteLog.quantity`), `data-model.md` (`WasteLog.physicalQuantity`), `data-model.md` (`WasteLog.reason`), `data-model.md` (`WasteLog.notes`), `data-model.md` (`WasteLog.costAmount`).
- [ ] T149 [US5] Bind movement, correction and expense evidence in `src/lib/db/schema.ts` per `data-model.md` (`WasteLog.movementId`), `data-model.md` (`WasteLog.reversesId`), `data-model.md` (`WasteLog.replacementForId`), `data-model.md` (`WasteLog.accountingState`), `data-model.md` (`WasteLog.operationalTenantId`), `data-model.md` (`WasteLog.legacyReferenceIssue`), `data-model.md` (`WasteLog.expenseEntryId`).
- [ ] T150 [US5] Implement durable action replay in `src/lib/inventory/waste-command.ts` per `data-model.md` (`WasteCommand.key`), `data-model.md` (`WasteCommand.fingerprint`), `data-model.md` (`WasteCommand.action`), `data-model.md` (`WasteCommand.outcome`).
- [ ] T151 [US5] Classify return and withdrawal shares in `src/lib/inventory/waste-intents.ts` per `data-model.md` (`SaleItem.disposition`), `data-model.md` (`WithdrawalShare.withdrawalId`), `data-model.md` (`WithdrawalShare.offset`), `data-model.md` (`WithdrawalShare.quantity`), `data-model.md` (`WithdrawalShare.decision`).
- [ ] T152 [US5] Bind waste contributions in `src/lib/inventory/waste-kitchen.ts` per `data-model.md` (`WasteContribution.withdrawalShareId`), `data-model.md` (`WasteContribution.consumptionId`), `data-model.md` (`WasteContribution.share`).
- [ ] T153 [US5] Allocate ingredient cost in `src/lib/inventory/waste-kitchen.ts` per `data-model.md` (`IngredientCost.source`), `data-model.md` (`IngredientCost.warehouseId`), `data-model.md` (`IngredientCost.quantity`), `data-model.md` (`IngredientCost.amount`), `data-model.md` (`IngredientCost.policy`).
- [ ] T154 [US5] Map expense legs and adjustment account in `src/lib/inventory/waste-posting.ts` per `data-model.md` (`IngredientCostLeg.allocationId`), `data-model.md` (`IngredientCostLeg.kind`), `data-model.md` (`IngredientCostLeg.voucher`), `data-model.md` (`accounting_settings.defaultStockAdjustmentAccountId`).

### Integration and verification

- [ ] T155 [US5] Complete schema, durable command, scope, posting and replay foundation. Source 027: T004–T016 in `specs/027-waste-stock/tasks.md`.
- [ ] T156 [US5] Post manual loss and prove 5500 plus independent 5910 when required. Source 027: T017–T023 in `specs/027-waste-stock/tasks.md`.
- [ ] T157 [US5] Cover identified disposal, expiry and serial effects. Source 027: T024–T028 in `specs/027-waste-stock/tasks.md`.
- [ ] T158 [US5] Apply customer return disposition and original warehouse for deficit-origin returns. Source 027: T029–T035 in `specs/027-waste-stock/tasks.md`.
- [ ] T159 [US5] Implement full standalone correction and preserve all linked events. Source 027: T036–T040 in `specs/027-waste-stock/tasks.md`.
- [ ] T160 [US5] Classify each sent portion, preserve surviving consumption and prevent duplicate waste. Source 027: T041–T046 in `specs/027-waste-stock/tasks.md`.
- [ ] T161 [US5] Reconcile reports and exports behind viewReports and surface permissions. Source 027: T047–T053 in `specs/027-waste-stock/tasks.md`.
- [ ] T162 [US5] Verify integration and race evidence per 027 T006 and 027 T055. Race two 2-piece requests sharing one key against 4 pcs, replay after cache expiry and require one issue with 2 pcs left. Apply [race limits](plan.md#workload-and-contention-checks). For 027 T056 require ≥9 of 10 users to record waste unaided in <60 seconds and an accountant to trace a record within 120 seconds. Retain UI and release evidence. Source 027: T054–T057 in `specs/027-waste-stock/tasks.md`.

**Checkpoint**: Loss and compensation reconcile without duplicate expense.


## Phase 8: User Story 6 - Activate 6.5 FIFO cost (Priority: P2)

**Goal**: Preserve exact layer and adjustment evidence. FR-019–020, SC-008.

**Independent Test**: Issue across layers, settle a deficit, restore a customer share at the front and refuse a consumed supplier share.

### Entry, tests and upstream work packages

- [ ] T163 [US6] Verify 018 and 025–027, activation prerequisites, dated answers, lock ownership and PM sequencing. Source 028: T001 in `specs/028-fifo-cogs/tasks.md`.
- [ ] T164 [US6] Build independent exact oracle and failing migration, supply, reversal, return, posting, UI and race cases. Source 028: T002–T015 in `specs/028-fifo-cogs/tasks.md`.
- [ ] T165 [P] [US6] Exercise specific consumption and return rights in `src/app/api/__tests__/fifo-returns.pglite.test.ts`.
- [ ] T166 [P] [US6] Prove settings, fiscal-year and period-close locks in both orders with `src/app/api/__tests__/fifo-races.pg.test.ts` under K2.

### Field implementation within the source packages

- [ ] T167 [US6] Implement activation evidence in `src/lib/db/schema.ts` per `data-model.md` (`FifoBoundary.key`), `data-model.md` (`FifoBoundary.position`), `data-model.md` (`FifoBoundary.at`), `data-model.md` (`FifoBoundary.quantity`), `data-model.md` (`FifoBoundary.basis`), `data-model.md` (`FifoBoundary.anchor`), `data-model.md` (`FifoBoundary.prefixes`), `data-model.md` (`FifoBoundary.transit`).
- [ ] T168 [US6] Create cost layers and priority ordering in `src/lib/inventory/fifo-allocation.ts` per `data-model.md` (`FifoLayer.origin`), `data-model.md` (`FifoLayer.ordinal`), `data-model.md` (`FifoLayer.priority`), `data-model.md` (`FifoLayer.position`), `data-model.md` (`FifoLayer.quantity`), `data-model.md` (`FifoLayer.ratio`), `data-model.md` (`FifoLayer.amounts`), `data-model.md` (`FifoLayer.parentInterval`).
- [ ] T169 [US6] Allocate bounded source intervals in `src/lib/inventory/fifo-allocation.ts` per `data-model.md` (`FifoAllocation.movementId`), `data-model.md` (`FifoAllocation.ordinal`), `data-model.md` (`FifoAllocation.interval`), `data-model.md` (`FifoAllocation.owner`), `data-model.md` (`FifoAllocation.kind`), `data-model.md` (`FifoAllocation.amounts`), `data-model.md` (`FifoAllocation.inverseOf`).
- [ ] T170 [US6] Settle and release source deficits in `src/lib/inventory/fifo-settlement.ts` per `data-model.md` (`FifoDeficit.draw`), `data-model.md` (`FifoDeficit.basis`), `data-model.md` (`FifoDeficit.position`), `data-model.md` (`FifoSettlement.drawId`), `data-model.md` (`FifoSettlement.interval`), `data-model.md` (`FifoSettlement.quantity`), `data-model.md` (`FifoSettlement.ordinal`), `data-model.md` (`FifoSettlement.releaseOf`).
- [ ] T171 [US6] Post and invert monetary adjustments in `src/lib/inventory/fifo-settlement.ts` per `data-model.md` (`CostAdjustment.owner`), `data-model.md` (`CostAdjustment.difference`), `data-model.md` (`CostAdjustment.period`), `data-model.md` (`CostAdjustment.policy`), `data-model.md` (`CostAdjustment.expenseLeg`), `data-model.md` (`CostAdjustment.voucher`), `data-model.md` (`CostAdjustment.inverseOf`).

### Integration and verification

- [ ] T172 [US6] Deliver audit preflight, protected activation, layer allocation, posting, settlement and compensation. Source 028: T016–T021 in `specs/028-fifo-cogs/tasks.md`.
- [ ] T173 [US6] Integrate all writers with separate monetary rounding differences settlement, front restock preserving FEFO and consumed-layer supplier refusal. Source 028: T022–T030 in `specs/028-fifo-cogs/tasks.md`.
- [ ] T174 [US6] After 035 T018, list and run `e2e/tests/ui-workflows/fifo-cogs.spec.ts`. Verify history, permissions, activation and cost against 028 T002 and 028 T003. Run 028 T015 races with two competing sessions, both lock orders and an independent observer under the [plan thresholds](plan.md#workload-and-contention-checks). Prove zero partial effects on forced lock expiry. Require heavy review and release evidence. Source 028: T031–T033 in `specs/028-fifo-cogs/tasks.md`.

**Checkpoint**: Each cost share and period is independently explainable.


## Phase 9: User Story 7 - Integrate 6.6 production and service materials (Priority: P2)

**Goal**: Conserve materials and cost across production and service. FR-021–022, SC-007.

**Independent Test**: Approve a run and separately reserve, use and recover appointment materials. Match lost and restored quantities.

### Entry, tests and upstream work packages

- [ ] T175 [US7] Verify actual 019 `service_charge`/`lineKind` and parent ownership. Refresh `/speckit-plan`, `/speckit-tasks`, and `/speckit-analyze` before implementing 029’s two non-default choices. Recheck AC-033/034/036/081 (partial hold and deficit alert), AC-049 (single disposition), and AC-090 (direct arrived cancellation). Source 029: T001–T002 in `specs/029-production-service-materials/tasks.md`.
- [ ] T176 [P] [US7] Test production mode against ready-stock double issue in `src/app/api/__tests__/production-mode.pglite.test.ts`.
- [ ] T177 [P] [US7] Test scope and replay in `src/app/api/__tests__/materials-scope.pglite.test.ts`.

### Field implementation within the source packages

- [ ] T178 [US7] Bind method and command evidence in `src/lib/inventory/production-mode.ts` per `data-model.md` (`Evidence.tenant_id`), `data-model.md` (`Evidence.source`), `data-model.md` (`Evidence.actor`), `data-model.md` (`Evidence.command`), `data-model.md` (`Item.method`), `data-model.md` (`Demand.method`).
- [ ] T179 [US7] Implement production identity and state in `src/lib/inventory/production.ts` per `data-model.md` (`Order.warehouse`), `data-model.md` (`Order.output`), `data-model.md` (`Order.origin`), `data-model.md` (`Order.state`), `data-model.md` (`Order.version`).
- [ ] T180 [US7] Allocate inputs over good output in `src/lib/inventory/production.ts` per `data-model.md` (`Order.expected`), `data-model.md` (`Order.good`), `data-model.md` (`Order.receipt`), `data-model.md` (`Order.reversal`), `data-model.md` (`Input.role`), `data-model.md` (`Input.material`), `data-model.md` (`Input.measure`), `data-model.md` (`Input.reason`).
- [ ] T181 [US7] Implement conserved shares and service defaults in `src/lib/inventory/service-materials.ts` per `data-model.md` (`Share.quantity`), `data-model.md` (`Share.physical`), `data-model.md` (`Share.financial`), `data-model.md` (`Share.posting`), `data-model.md` (`Default.service`), `data-model.md` (`Default.material`), `data-model.md` (`Default.measure`), `data-model.md` (`Default.version`).
- [ ] T182 [US7] Bind occurrence and dynamic claim in `src/lib/inventory/service-reservations.ts` per `data-model.md` (`Visit.owner`), `data-model.md` (`Visit.service`), `data-model.md` (`Visit.warehouse`), `data-model.md` (`Visit.snapshot`), `data-model.md` (`Visit.state`), `data-model.md` (`Hold.owner`), `data-model.md` (`Hold.quantity`), `data-model.md` (`Hold.state`).
- [ ] T183 [US7] Link actual use to disposition in `src/lib/inventory/service-disposition.ts` per `data-model.md` (`Use.actual`), `data-model.md` (`Use.reason`), `data-model.md` (`Use.issue`), `data-model.md` (`Use.performer`), `data-model.md` (`Disposition.owner`), `data-model.md` (`Disposition.returned`), `data-model.md` (`Disposition.lost`), `data-model.md` (`Disposition.evidence`).
- [ ] T184 [US7] Protect site ownership and replay in `src/lib/inventory/material-commands.ts` per `data-model.md` (`Evidence.site`), `data-model.md` (`Evidence.branch`), `data-model.md` (`MaterialCommand.key`), `data-model.md` (`MaterialCommand.operationScope`), `data-model.md` (`MaterialCommand.fingerprint`), `data-model.md` (`MaterialCommand.result`).
- [ ] T185 [US7] Bind demand and occurrence lineage in `src/lib/db/schema.ts` per `data-model.md` (`Demand.recipe`), `data-model.md` (`Visit.id`), `data-model.md` (`Visit.origin`), `data-model.md` (`SaleItem.occurrenceId`), `data-model.md` (`SaleItem.originalLine`).
- [ ] T186 [US7] Retain retired sources and extend waste lineage in `src/lib/inventory/service-disposition.ts` per `data-model.md` (`Source.retiredAt`), `data-model.md` (`MaterialWaste.kind`), `data-model.md` (`MaterialWaste.source`).

### Integration and verification

- [ ] T187 [US7] Complete foundation, schema, references, lock-order tests and shared parent commands. Source 029: T003–T008 in `specs/029-production-service-materials/tasks.md`.
- [ ] T188 [US7] Bind one sale consumption method through conversions and retries. Source 029: T009–T013 in `specs/029-production-service-materials/tasks.md`.
- [ ] T189 [US7] Post one atomic production run with actual yield and identified spoilage. Source 029: T014–T021 in `specs/029-production-service-materials/tasks.md`.
- [ ] T190 [US7] Implement Q7 Shortage Option 2: valid confirmation or replacement succeeds with a partial or zero eligible hold and a pending shortage deficit alert for manager replenishment, including on branch moves. Completion still enforces physical availability. Source 029: T022–T028 in `specs/029-production-service-materials/tasks.md`.
- [ ] T191 [US7] Consume actual use once at completion and preserve performer, reason and billing identity. Source 029: T029–T033 in `specs/029-production-service-materials/tasks.md`.
- [ ] T192 [US7] Reverse only a complete eligible production run with full recoverability. Source 029: T034–T037 in `specs/029-production-service-materials/tasks.md`.
- [ ] T193 [US7] Apply Q8 Partial Refund Option 1: resolve the entire occurrence once on the first accepted linked quantity refund, recover only documented quantities and reclassify unrecovered 5100 cost to 5500 once. Apply Salon Interruption Option 3: direct `arrived` cancellation releases 100% of holds by default, with no automatic deduction or waste; log actual waste later via 027. Source 029: T038–T043 in `specs/029-production-service-materials/tasks.md`.
- [ ] T194 [US7] Check all story receipts, translations, 100 repeated rows (029 T015), [lock races](plan.md#workload-and-contention-checks), UI, review, disclosure and handoff. Source 029: T044–T047 in `specs/029-production-service-materials/tasks.md`.

**Checkpoint**: Every service and production share has one disposition.


## Phase 10: User Story 8 - Resolve 6.7 variants and prices (Priority: P2)

**Goal**: Bind scoped price and linked exchange funding. FR-023–025, SC-009.

**Independent Test**: Publish competing scopes, scan general and exact codes and exchange a 5.000 KWD sale for 6.000 KWD.

### Entry, tests and upstream work packages

- [ ] T195 [US8] Verify Walid’s 2026-12-26 C12/C14 Option 1 approvals in a final `/speckit-analyze` pass; require 018 and 025–028, actual 019 discriminator and 006 alignment. Confirm restaurant writer and fixtures. Do not treat 0184 as service charge. Source 030: T001–T002 in `specs/030-variants-price-lists/tasks.md`.
- [ ] T196 [P] [US8] Exercise scoped denial in `src/lib/pricing/__tests__/scope.pglite.test.ts`.
- [ ] T197 [P] [US8] Prove identity preservation in `src/lib/variants/__tests__/conversion.pglite.test.ts`.

### Field implementation within the source packages

- [ ] T198 [US8] Implement product identity and grouping in `src/lib/variants/families.ts` per `data-model.md` (`Owned.tenantId`), `data-model.md` (`Family.name`), `data-model.md` (`Family.barcode`), `data-model.md` (`Item.familyId`), `data-model.md` (`Item.variantLabel`), `data-model.md` (`Item.sku`), `data-model.md` (`Item.barcode`).
- [ ] T199 [US8] Bind channel and exact scope in `src/lib/pricing/scope.ts` per `data-model.md` (`Channel.name`), `data-model.md` (`Profile.channelId`), `data-model.md` (`Source.channelId`), `data-model.md` (`Scope.dimensions`), `data-model.md` (`Scope.generation`).
- [ ] T200 [US8] Implement publication transitions in `src/lib/pricing/publication.ts` per `data-model.md` (`Revision.expectedGeneration`), `data-model.md` (`Revision.branchId`), `data-model.md` (`Revision.channelId`), `data-model.md` (`Revision.orderType`), `data-model.md` (`Revision.currency`), `data-model.md` (`Revision.state`), `data-model.md` (`Revision.predecessorId`).
- [ ] T201 [US8] Validate price and mapping evidence in `src/lib/pricing/publication.ts` per `data-model.md` (`Price.revisionId`), `data-model.md` (`Price.itemId`), `data-model.md` (`Price.itemUnitId`), `data-model.md` (`Mapping.saleRevision`), `data-model.md` (`Price.mappingEvidence`), `data-model.md` (`Price.amount`).
- [ ] T202 [US8] Record price and clearance events in `src/lib/pricing/clearance.ts` per `data-model.md` (`Event.action`), `data-model.md` (`Event.actorId`), `data-model.md` (`Event.reason`), `data-model.md` (`Event.evidence`).
- [ ] T203 [US8] Bind accepted products and durable commands in `src/lib/pricing/sale.ts` per `data-model.md` (`Command.key`), `data-model.md` (`Command.binding`), `data-model.md` (`Command.outcome`), `data-model.md` (`Line.source`), `data-model.md` (`Line.itemId`), `data-model.md` (`Line.itemUnitId`).
- [ ] T204 [US8] Maintain accepted quantity and price context in `src/lib/pricing/lines.ts` per `data-model.md` (`Line.quantity`), `data-model.md` (`Line.remaining`), `data-model.md` (`Line.context`), `data-model.md` (`Line.origin`).
- [ ] T205 [US8] Freeze price basis and components in `src/lib/pricing/resolve.ts` per `data-model.md` (`Line.priceId`), `data-model.md` (`Line.rate`), `data-model.md` (`Line.override`), `data-model.md` (`Line.components`).
- [ ] T206 [US8] Bind forward and inverse allocations in `src/lib/pricing/lines.ts` per `data-model.md` (`Allocation.lineId`), `data-model.md` (`Allocation.quantity`), `data-model.md` (`Allocation.kind`), `data-model.md` (`Allocation.components`).
- [ ] T207 [US8] Bind both exchange documents in `src/lib/pricing/exchange.ts` per `data-model.md` (`Exchange.key`), `data-model.md` (`Exchange.requestDigest`), `data-model.md` (`Exchange.returnId`), `data-model.md` (`Exchange.saleId`).
- [ ] T208 [US8] Conserve net settlement and funding rights in `src/lib/pricing/exchange.ts` per `data-model.md` (`Exchange.difference`), `data-model.md` (`Exchange.applied`), `data-model.md` (`Exchange.posting`), `data-model.md` (`Funding.root`), `data-model.md` (`Funding.parentId`), `data-model.md` (`Funding.destination`), `data-model.md` (`Funding.amount`).

### Integration and verification

- [ ] T209 [US8] Implement shared validation, membership, scope, migration and funding foundations. Source 030: T003–T011 in `specs/030-variants-price-lists/tasks.md`.
- [ ] T210 [US8] Group products, preserve SKU and stock, and prove exact and general scans. Source 030: T012–T016 in `specs/030-variants-price-lists/tasks.md`.
- [ ] T211 [US8] Implement authorized publication, scope precedence, approved mapping behavior and loss clearance. Source 030: T017–T022 in `specs/030-variants-price-lists/tasks.md`.
- [ ] T212 [US8] Resolve prices and bind accepted terms with item, unit and offline evidence. Source 030: T023–T028 in `specs/030-variants-price-lists/tasks.md`.
- [ ] T213 [US8] Conserve accepted line components through partial fulfilment, cancellation and replay. Source 030: T029–T037 in `specs/030-variants-price-lists/tasks.md`.
- [ ] T214 [US8] Post linked exchange legs with original return terms, current price, tax, commission, net settlement and confirmed correction rule. Source 030: T038–T042 in `specs/030-variants-price-lists/tasks.md`.
- [ ] T215 [US8] Verify equal price query counts for 1 and 100 lines (030 T024), [concurrent cases](plan.md#workload-and-contention-checks) under 030 T044, translations, screen matrix, evidence, bot and merge gates. Source 030: T043–T047 in `specs/030-variants-price-lists/tasks.md`.

**Checkpoint**: Accepted prices, funding and replacement documents reconcile.


## Phase 11: User Story 9 - Track 9 integration, QA and handoff (Priority: P3)

**Goal**: Demonstrate the combined phase and document operational limits. FR-026–030, SC-010–012.

**Independent Test**: Follow each Arabic journey on the integrated candidate and reconcile screens, stock, cost, receivables and refunds with the eight-cell evidence matrix.

### Combined scenarios and later documentation

- [ ] T216 [P] [US9] Implement [US9 scenario 2](spec.md#user-story-9---us9-verify-integrated-journeys-and-hand-off-track-9-priority-p3) in `e2e/tests/ui-workflows/69-inventory-customers-closure.spec.ts`. Check the tagged buyer, separate 1.000 KWD deposit and scoped price through each row. Assert 24/22/20/21 pcs, 8.400/4.200/0.000 commitment, 0.200/0.400/0.300 tax, 8.400 then 6.300 receivable and one 6.300 collection leaving zero debt. Retry return and collection without changes. Test restricted branch and second tenant refusal.
- [ ] T217 [P] [US9] Reproduce the US9 fixture independently in `e2e/tests/ui-workflows/69-inventory-cost-closure.spec.ts`. Reconcile original-lot value 6.000/5.500/5.000/5.250 KWD and cumulative cost 0.000/0.500/1.000/0.750 KWD through purchase, both invoices and return. Require unchanged reports, cost and tender on retry. Add separate production, service, waste and exchange conservation probes.
- [ ] T218 [US9] Run final integrated cross-station Playwright verification after 035 T106, 035 T174, 035 T216 and 035 T217. Recheck nonzero discovery and run all named suites on one head. Verify combined 031 acceptance after 018, 025–028 and actual 019. Prove service exclusion, commitment replacement, refund rights and offline retry.
- [ ] T219 [US9] Reconcile all seven customer and nine cash intersections plus residual purchase deltas at the final head per `specs/035-inventory-phase6-e2e-closure/contracts/shared-surface-coordination.md`.
- [ ] T220 [US9] Run the eight-cell matrix for every changed screen per `specs/035-inventory-phase6-e2e-closure/contracts/verification-review-and-qa-gates.md`. Verify RTL/LTR, 44 px below 1024 px, internal phone table scroll, zero page overflow, Latin digits, Gregorian dates, tenant clock and KWD formatting.
- [ ] T221 [US9] Check ui-sdk imports, retained props, exports and justified exceptions against `src/components/uom/__tests__/ItemUnitsEditor.test.tsx` and the station wrapper inventories.
- [ ] T222 [P] [US9] Write the later Arabic units and stock history journeys at `docs/pospay/user-journeys/retail/stations/6.1-units.md` and `docs/pospay/user-journeys/retail/stations/6.2-stock-ledger.md`.
- [ ] T223 [P] [US9] Write the later Arabic FEFO and legacy fallback journey at `docs/pospay/user-journeys/supermarket/stations/6.3-batches-expiry.md`.
- [ ] T224 [P] [US9] Write the later Arabic kitchen and production journeys at `docs/pospay/user-journeys/restaurant/stations/6.4-waste.md` and `docs/pospay/user-journeys/restaurant/stations/6.6-production.md`.
- [ ] T225 [P] [US9] Write the later Arabic FIFO and exchange journeys at `docs/pospay/user-journeys/retail/stations/6.5-fifo.md` and `docs/pospay/user-journeys/retail/stations/6.7-variants.md`.
- [ ] T226 [P] [US9] Write the later Arabic appointment and workshop materials journeys at `docs/pospay/user-journeys/salon/stations/6.6-service-materials.md` and `docs/pospay/user-journeys/auto-service/stations/6.6-service-materials.md`.
- [ ] T227 [P] [US9] Write the later Arabic vehicle payment and customer policy journeys at `docs/pospay/user-journeys/dealership/stations/6.8-credit.md` and `docs/pospay/user-journeys/retail/stations/6.8-customers.md`.
- [ ] T228 [US9] Update `docs/pospay/user-journeys/README.md` with links to all 11 Arabic station journeys from 035 T222–T227 and apply its exact draft marker. Walk after merge and retain draft status on any unverified flow. Record role, prerequisites, steps, visible results and failures.
- [ ] T229 [US9] Update `docs/pospay/handoff/06-INVENTORY.md` with actual station outcomes, corrected evidence, private custody boundaries and remaining decisions.
- [ ] T230 [US9] Update `docs/pospay/handoff/BRANCHES-AND-MIGRATIONS.md` with verified heads, queue, migration chain and recovery status. Reconcile links and confirm no unverified delivery claims.

**Checkpoint**: All station and activity receipts link to verified evidence or named holds.

## Phase 12: Polish, Full-Phase Verification Gates, Review, Codex Bot & Handoff Closure

**Purpose**: Apply these controls at each applicable release and again to final closure.

- [ ] T231 Audit all 545 source assignments, field citations and FR/SC evidence against `specs/035-inventory-phase6-e2e-closure/tasks.md`. Distinguish passed, blocked, failed and unverified items.
- [ ] T232 Reconcile all shared lock paths in `docs/pospay/LOCK_ORDER.md` and verify every scoped registry, deletion path, branch ratchet, balance and reversal on the final candidate.
- [ ] T233 Repeat the authorized focused, isolated race and bilingual checks in `specs/035-inventory-phase6-e2e-closure/quickstart.md`. Require complete coverage and explain each unavailable proof.
- [ ] T234 Have the orchestrator run the four mandatory gates from `docs/pospay/PIPELINE.md` on each exact candidate and combined head. Record actual counts, load-only reruns and final outcomes.
- [ ] T235 Obtain independent K3 read-only review, debate and integration diff disposition per `.specify/memory/constitution.md`. Reproduce accepted findings, repair and repeat applicable gates without exceeding authorized rounds.
- [ ] T236 Verify scoped lead PR, Data change disclosure, PM ordering, current-head CI and GitHub Codex bot disposition under `specs/035-inventory-phase6-e2e-closure/contracts/merge-and-migration-sequence.md` before each eligible merge.
- [ ] T237 Collect read-only ops evidence for each merged head and reconcile deployed revision, migration state, container, logs, health and login in the release record for `docs/pospay/handoff/BRANCHES-AND-MIGRATIONS.md`.
- [ ] T238 Confirm final walkthrough evidence and handoff in `docs/pospay/handoff/06-INVENTORY.md`. Keep Phase 6 open until every required gate passes or a dated authorized scope change is independently reconciled.

## Dependencies & Execution Order

1. Complete setup and relevant foundation checks before affected changes. Complete 035 T018 before US2 and US6 browser checks. Track external decisions separately. Independent scopes may proceed once their own prerequisites clear. No dependent action inherits authorization from intake.
2. US1 supplies integrated 018 to US3. Then US3 precedes US4, US4 precedes US5 and US5 precedes US6. US7 and US8 both require US6 plus actual 019 and their own owner cards. US8 also aligns with 006. US8 has no functional dependency on US7. The PM serializes their merges in that order.
3. US2 may qualify separately after 031 T001 owner decisions, candidate checks (035 T100), PM allocation and final parity (035 T101), policy delivery (035 T102) and independent review (035 T106). Rejoin US1 and US3–US6 plus 019 for full customer acceptance. US9 consumes all eight integrated stations. Final closure follows US9 and post-merge evidence.
4. Within each story honor upstream internal order. Establish entry gates, fixtures and red evidence before fields, then schema, services, handlers, presentation and integration. Field tasks are implementation details of the relevant upstream packages. Execute them at the corresponding source step, after its red cases. No field task overrides a gate. For every new relation synchronize schema, SQL, snapshot, grants, both erasure paths, branch classification and storage accounting in the same scoped delivery.
5. Apply final-phase gates per PR throughout delivery. The combined final check revisits their receipts. Post-merge walks and ops checks occur after their respective merge, never as a prerequisite for the same merge.

## Parallel Opportunities

Eligible work uses distinct paths after fixtures and contracts settle. Parallel testing does not change the merge queue. Shared schema, registries, route handlers and migration metadata always have a single assigned writer.

| Story | Parallel example |
| --- | --- |
| US1 | Catalogue reproduction and layaway fixtures while accounting inspects the original posting separately. |
| US2 | Catalog drift proof and vehicle HTTP reproduction after 031 T001 owner decisions. |
| US3 | Rounding mapping and opening-history tests. |
| US4 | Cutover rollback and branch isolation fixtures. |
| US5 | Legacy migration and accounting refusal tests. |
| US6 | Return fixtures and separately authorized close-race evidence. |
| US7 | Production source and permission tests after the three cards. |
| US8 | Scope and conversion fixtures after C12/C14. |
| US9 | Separate browser scenarios and later activity-specific draft files. Serialize index and handoff updates. |

## Implementation Strategy

**MVP first**. Recover US1 6.1-B and close the authorized scope independently. Exclude frozen 018 T067 and identify every dependent hold explicitly. Never mark a blocked requirement green. A demonstration does not release a downstream dependency.

**Incremental merge strategy**. Deliver one station or named part per PR. Repeat the shared contracts and exact-head gates at each boundary. Merge 6.1-B → 6.2 → 6.3 → 6.4 → 6.5 → 6.6 → 6.7 with the independent 6.8 slot assigned by PM. Preserve the later combined checkpoint. Complete Track 9 against actual landed behavior, then update the final receipt. Only the lead commits and only the PM merges.
