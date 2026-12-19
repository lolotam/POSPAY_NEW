# Tasks — 028 FIFO COGS

**Implementation backlog · 2026-12-19 · Heavy**
Read [spec.md](spec.md) and [plan.md](plan.md) together. No task is marked complete by this document. T001 gates all implementation. Tests come first. [P] means independent test files after shared fixtures, using independent databases. Implementation follows the numbered order unless dependencies below permit overlap.

## Phase 0 — Entry

- [ ] T001 Confirm spec §§1, 16 and the plan Constitution Check. Verify the 2026-12-19 decisions against `specs/028-fifo-cogs/research.md`, 025 physical posting, settings-first locking, both fiscal closure prerequisites per plan Phase 3, 026 FEFO and 027 Stock Adjustment. Compare actual 018, 025, 026 and 027 paths, current graph and SQL against spec §§1.3 and 6. Update the writer and reader inventory in `specs/028-fifo-cogs/plan.md`, resolve drift, repeat analysis and verify the disposition of the stage 3 critique. Gate all nine stories.

## Phase 1 — Red tests

Use every AC ID in the matrix below as a test name or parameter label. Independently assert inputs, exact HTTP status and stable code or inherited envelope, persisted stock, financial deltas, voucher IDs and counts, actor-visible fields, rollback and replay per §2.2. Repeat relevant fixtures with tracking on and off. Use node-environment PGlite with actual handlers, migrations, app role, RLS and two tenants for every persistence suite. Never mock the database. Record the failing reason before fixing it.

- [ ] T002 Build §2 fixtures, independent bigint cumulative oracle and before/after snapshot helpers in `src/lib/inventory/__tests__/fifo-fixtures.ts` and `src/lib/inventory/__tests__/fifo-allocation.test.ts`. Include fractional exhaustion, equal timestamps, opposite signs, zero, sub-minor costs, 9.992/9.996, all six currencies, §13.1 partitions and the wrong 18.000 versus 14.000 KWD regression. Supports all suites, especially FR-048 and FR-054.
- [ ] T003 [P] [US8] In `src/lib/db/__tests__/fifo-migration.pglite.test.ts` verify exact and stored-only openings, zero, missing or conflicting valuation, negative balances, in-flight documents, unchanged historical posts, rerun, injected rollback, composite FKs, grants, two-tenant erasure and protected warehouse history. Check shared item cursor, UUID prefix residual, fractional transfer and in-transit openings, signed Inventory and 5910, live draws and releases, preflight versus SQL abort. Prove effective grants, normal app_user posting and mutation and TRUNCATE denial.
- [ ] T004 [P] [US1] In `src/app/api/__tests__/fifo-supply.pglite.test.ts` exercise W01 including imports, W02–04, W10, W12–15, non-posting receipts, mixed billing, partial PO cancellation, UOM conversion, valuation tie-breaks, protected commitments, stale counts and W03 partial-error envelopes. Assert §3.4.1 cumulative Inventory, payable, 5910 and Uo after each billing, reversal and return with both posting modes.
- [ ] T005 [P] [US1] In `src/app/api/__tests__/fifo-issues.pglite.test.ts` exercise W06, W08–11, W17–18, repeated lines, repricing, offline sync, POS and ordinary restaurant settlement, split ownership, WIP and excluded charges. Check every applicable F sale, zero cost, cash, tender and suppressed posting. Exercise v1 replay, v2 replacement, intervening FIFO depletion, pending fulfilment payment and void, mixed WIP/direct recognition and missing provenance.
- [ ] T006 [P] [US2] In `src/lib/accounting/__tests__/fifo-rounding.pglite.test.ts` verify §§3.4–3.7 and 13.1–13.2 against actual vouchers. Parameterise 5910 resolution, account changes, historical reversal, each sign, zero, batch aggregation, separate movements, auto-post modes, all GCC currencies and failure of each leg. Check physical and monetary mappings independently, including invalid or foreign identities, no fallback, no lookup by number and zero corrections. Test cost-only posting and returns, fully discounted and mixed gift-card sales, ordinary mapping failures, conversion-free amounts, separate tax and non-stock charges and no purchase COGS fallback.
- [ ] T007 [P] [US3] In `src/app/api/__tests__/fifo-returns.pglite.test.ts` compare both 018 previews with commit. Cover W06–07, mixed historical allocations, quantity caps, serials, split refunds, front insertion before opening and receipts, multiple returns, void priority, replay, active returns, out-of-order releases, pre-FIFO and pre-Q7 histories and later intervening draws.
- [ ] T008 [P] [US3] In `src/app/api/__tests__/fifo-supplier-returns.pglite.test.ts` cover W14–16, source eligibility, direct and partial returns and the exact original remainder. Test depleted and over-remainder requests, equal-price stock, customer restock versus proven reinstatement, resale of a released interval, repeated lines, stale previews, refusal precedence, §3.9 message and zero side effects. Assert each fils in §3.9 including 23-piece exhaustion, 417 versus 416, saved interval undo, out-of-order cancellation, deletion, replay and suppression. Check 5910 and settlement separately, changed or unusable saved accounts and rollback after each failed leg.
- [ ] T009 [P] [US4] In `src/app/api/__tests__/fifo-batches.pglite.test.ts` compare FEFO and manual selection with equivalent untracked costs. Exercise blocked classes, repeated lots, quarantine, serials, unknown identification, activation and parent rounding. Check original-batch restoration, earlier competing expiry and blocked returns with separate financial front consumption under AC-FR-038.4–6.
- [ ] T010 [P] [US5] In `src/app/api/__tests__/fifo-waste.pglite.test.ts` run 027 standalone issue, return plus disposal, correction, made and unmade withdrawal, reissue, location, settlement, suppression, saved-account, reason, period and reversed-share cases. Verify no second cost or stock deduction. Exercise §3.8 settled waste, mapped 5500, missing mapping, both settlement signs, partial and suppressed releases. Cover sent PUT/DELETE, whole cancellation, last-line denial, replacement, acknowledgement, offline retries, retained and reclassified consumption with one ingredient debit.
- [ ] T011 [P] [US6] In `src/app/api/__tests__/fifo-transfer.pglite.test.ts` exercise W05 reserve, ship, receipt order, expiry, named loss, serial requirements, partial carrying intervals, cancellation and reversal. Reconcile source, transit and destination.
- [ ] T012 [P] [US7] In `src/app/api/__tests__/fifo-deficits.pglite.test.ts` test applicable W06 authority only, provisional evidence, oldest matching, partial supply, rematch, suppressed and closed periods, same-sale true-up separate from settlement, missing settlement mapping, both residual signs and zero, historical release and supplier bounds. Check exact movement and monetary voucher counts independently, including retry and rollback. Include AC-FR-046.8–9, unequal pool costs, both signs, partial inverse identities across fiscal years, closed originals, zero net residual with nonzero shares and exact exhaustion.
- [ ] T013 [P] [US9] In `src/app/api/__tests__/fifo-reports.pglite.test.ts` check historical profit, stock, food and shrinkage reports, signed statement classifications and exports. Verify FR-063 settlement and 5500 splits for both periods, signed inverses, remaps, zero-net lines with both signed details in posted and suppressed cases, no double counting, totals and exact export labels. Exercise the reconciliation bridge with missing, doubled and misclassified links, 0.001 differences, actor, branch and tenant projections, generic lookups, protected audit and cached responses. Include both service reports, branch reassignment, both-end redaction, company-only stamps, restricted replay and linked corrections under app_user. In `src/lib/reports/__tests__/fifo-export.test.ts` parse actual CSV and reopen generated XLSX cells per FR-067.
- [ ] T014 [P] In `src/app/api/__tests__/fifo-integrity.pglite.test.ts` exercise all W01–20 and 027 writers with valid and invalid sources. Parameterise §11 refusal precedence, forbidden fields, all key types, revoked access, quota, no writes on reads, faults after each stage and post-commit publication. In `src/lib/inventory/__tests__/fifo-writers.test.ts` detect direct stock or actual-cost writers outside the integrated boundary.
- [ ] T015 [P] In `e2e/tests/ui-workflows/fifo-cogs.spec.ts` cover FR-068 and the linked reports, permissions, trace, export, “rounding differences settlement” line, translated failures, exact digits and dates, table scrolling and 44 px targets in both directions at all four widths. In `src/app/api/__tests__/fifo-races.pg.test.ts` implement all §9.3 races that require independent connections, including activation versus issue, account remap versus reversal, duplicate receipt and simultaneous settlement. Use barriers, both orders and a final independent observer on local disposable PostgreSQL only. Assert exact permitted serial outcomes and no unexplained 40P01. Keep deterministic counterparts in PGlite. Race 5910 and COGS mapping edits and both fiscal endpoints against forward postings and inverses. Prove the two distinct FR-072.1 histories and stale writer exclusion. Download each report through the browser.

## Phase 2 — Shared implementation after red evidence

- [ ] T016 [US8] Extend `src/lib/db/schema.ts`, `drizzle/NNNN_fifo_cogs.sql` and `drizzle/meta/_journal.json` per plan Phase 2. Implement immutable evidence, unique economic shares, composite FKs, constraints, indexes, storage tracking, deferred account references, RLS and grants. Include the opening operation in this PM-numbered migration. Preserve existing settings and all prior balances. Include branch stamps and both endpoints, pool and interval bounds, versioned split evidence, invoice timing, typed event IDs, unique scoped settlement legs, layer priority and original offsets, effective app_user grant checks and deferred pairing per plan Phase 2.
- [ ] T017 [US8] Implement boundary validation and diagnostics in `src/lib/inventory/fifo-posting.ts` and `src/lib/inventory/stock-history.ts`. Protect W19 in `src/app/api/warehouses/[id]/route.ts` and scope W20 dependency deletion in `src/lib/billing/delete-tenant.ts` and `src/app/api/account/companies/route.ts`. Verify rollback and rerun with T003. Expose FR-072 legacy-compatible preflight via `src/app/api/audit/route.ts` and `src/lib/audit/runner.ts`. Match FR-069–070 migration fixtures and verify drained-writer barrier before activation.
- [ ] T018 [US1] Implement §3 pure interval ordering including §2.4 front priority, exhaustion, direct and carried allocation, historical entitlement and rebasing in `src/lib/inventory/fifo-allocation.ts`. Reuse `src/lib/inventory/stock-rounding.ts` and `src/lib/money/currencies.ts`. Pass T002 without using floating-point money.
- [ ] T019 Extend `src/lib/inventory/stock-locks.ts`, `stock-posting.ts`, `stock-errors.ts` and `fifo-posting.ts` in that directory. Integrate 026 at 11c.1 and complete §9 protection at 11c.2. Enforce stock-key scope, line order, replay, drift restart, commitment exclusions, tenant guards and immutable movement coverage. Document actual order in `docs/pospay/LOCK_ORDER.md` during implementation. At 11c.2 use plain scoped reads under sorted 11c stock advisory locks and warehouse FOR UPDATE only. No locking reads of immutable evidence.
- [ ] T020 [US2] Verify and complete the plan Phase 3 settings lock order in `src/app/api/accounting/setup/route.ts` and `src/app/api/accounting/settings/route.ts` for FR-050. Serialize absent settings and lock existing settings FOR UPDATE before validating any account. Exercise T006 and T015 with 5910 and COGS edits. Preserve existing mappings and explicit clears.
- [ ] T021 [US2] Extend `src/lib/accounting/stock-rounding.ts`, `src/lib/accounting/gl.ts` and `src/lib/accounting/auto-post.ts` at the shared posting boundary. Implement complete stage 13 union, movement and monetary uniqueness, historical account validation, separate physical 5910, same-sale COGS and typed settlement COGS legs, suppression, correction inverses and exact error precedence. Verify T006 and §13.2. Implement exact decimal-text contracts in §3.10 for purchase, adjustments, WIP, transfer and loss. Eliminate purchase COGS fallback, reconstructed net cost and rounded unit products. Enforce positive-cost trigger and mandatory accounts for every enabled sale and return. Use typed current-period Q1 corrections and partial inverses, exclude blanket reversal and post W16 ordinary K only for acquisition credit. Require the 025 locking changes in `src/app/api/accounting/fiscal-years/[id]/route.ts` and `src/app/api/accounting/period-closing/[id]/submit/route.ts`.

## Phase 3 — Story integration

Paths below are under `src/app/api/` for route files unless fully qualified. Include all callers listed in spec §1.3. Build the shared cost resolver before committing any writer to FIFO. Keep activation and the complete writer set in the same coordinated release.

- [ ] T022 [US7] Implement `src/lib/inventory/fifo-settlement.ts` and integrate `src/lib/inventory/fifo-posting.ts`. Bind 026 events to financial draws and intervals, apply protected incoming supply, current-period signed Q1 cost, residuals, release and rematch. Keep opening exposure separate and enforce FR-041–047. Separate FR-082 parent, available, provisional and actual pools. Bind release and disposal monetary events separately per §3.8.
- [ ] T023 [US3] Implement `src/lib/inventory/fifo-compensation.ts` with `src/lib/inventory/purchase-stock-reversal.ts`. Validate live 018/025 allowances, 026 physical caps, effective Q1 releases, front restock priority, single-use restored offsets and cumulative original receipt bounds in W16 preview and commit, atomic `409 SUPPLIER_RETURN_LAYER_CONSUMED` and §3.9 message, supplier credit, original accounts and reversal chains. Compute K, Ah/Vh, Af/Vf, E and ΔR independently, preserve actual interval holes and reverse saved amounts only.
- [ ] T024 [US1] Wire W01–04 in `items/route.ts`, `src/lib/import-export/run-import-job.ts`, `warehouses/[id]/stock/route.ts`, `stock-adjustments/bulk/route.ts`, `stock-takes/route.ts`, `stock-takes/[id]/items/route.ts` and `stock-takes/[id]/complete/route.ts`. Preserve W01 opening semantics, server-side variance and independent line outcomes.
- [ ] T025 [US3] Wire W12–16 in `purchase-orders/[id]/receive/route.ts`, `purchase-orders/[id]/create-invoice/route.ts`, `purchase-receipts/[id]/route.ts`, `purchases/[id]/route.ts`, `purchases/[id]/return-preview/route.ts` and `purchases/[id]/return/route.ts`. Preserve strict supplier validation in `src/lib/validation/schemas/purchases.ts`. Verify T004 and T008 including partial and depleted source refusals, return deletion and signed settlement reversal. Invoice alone owns ordinary purchase posting. Track Uo by source and remove numeric coercions at every caller. Apply 025 FR-061 precedence on deletion.
- [ ] T026 [US1] Wire W06–07 and W09–11 in `sales/route.ts`, `sales/[id]/route.ts`, `sales/[id]/return-preview/route.ts`, `layaways/[id]/complete/route.ts`, `sales-orders/[id]/route.ts`, `sales-orders/[id]/create-invoice/route.ts` and `src/lib/sales/{sale-finalisation,return-amount,split-return}.ts`. Cover sync, split, commercial and physical authority, WIP exclusion, authorisation and compensation. Rerun T007 and T012. Update both zero-revenue gates. W11 owns the fulfilment voucher under FR-014. Check `sales/[id]/payments/route.ts` excludes repeat cost.
- [ ] T027 [US4] Integrate 026 eligibility and event references in `src/lib/inventory/stock-posting.ts` and `src/lib/inventory/fifo-posting.ts`. Preserve serial order, original batch restoration, physical FEFO ahead of independent warehouse valuation, deficit constraints and no-op reclassifications. Exercise T009 across writers.
- [ ] T028 [US5] Wire W08, W17–18 and 027 through `restaurant-orders/[id]/route.ts`, `src/lib/pos/{restaurant-bill-split-apply,restaurant-bill-split,split-issuance,split-terminal}.ts`, `work-orders/[id]/invoice/route.ts`, `work-orders/[id]/route.ts`, `waste-log/route.ts`, `waste-log/preview/route.ts`, `waste-log/[id]/reverse/route.ts` and `waste-log/summary/route.ts`. Share cost ownership with parent sale and kitchen actions. Rerun T005 and T010. Include `restaurant-orders/[id]/items/[itemId]/route.ts`, `kitchen-orders/retractions/[id]/acknowledge/route.ts` (no disposal), `sales/route.ts`, `sales/[id]/route.ts`, `src/lib/validation/schemas/restaurant.ts`, `src/lib/pos/{restaurant-kitchen,restaurant-bill,restaurant-bill-void-split,offline/replay}.ts`, `src/lib/recipes/{cost,ingredients}.ts`, `src/lib/sales/sale-finalisation.ts`, `src/lib/inventory/waste-kitchen.ts` and `src/lib/accounting/{waste,auto-post,gl}.ts` per 027 T043–T046. Bind v2 digest, issue cost, void and reissue per FR-017. Cover individual and whole withdrawal, replacement, retained or discarded consumption and replay with one recognition on mapped 5500 for waste. Partition work-order parts from `work-orders/[id]/parts/route.ts` by FR-018 prior issue and WIP evidence.
- [ ] T029 [US6] Wire W05 in `stock-transfers/[id]/route.ts` and `src/lib/inventory/fifo-posting.ts`. Preserve interval lineage in transit, reserve named losses, establish destination order and reverse original shares only. Pass T011.
- [ ] T030 [US9] Integrate `src/lib/reports/inventory.ts`, `src/lib/accounting/reports.ts`, `src/lib/workspace/metrics.ts`, `src/lib/ai/chat-tools.ts`, `src/lib/audit/{fifo,runner}.ts`, `audit/route.ts`, `stock-movements/route.ts`, `reports/{stock-balance,stock-movement,item-profitability,margin-analysis,food-cost-analysis,waste-analysis,shrinkage-report}/route.ts`, `accounting/reports/profit-and-loss/route.ts`, `accounting/opening-balances/route.ts` and `export/route.ts`. Authorise before aggregation, preserve 025 audit restrictions and classify actual costs without duplication. Partition typed settlement legs and linked waste within 5500 before grouping per FR-063. Verify T013. Add `reports/job-card-profitability/route.ts` and `reports/parts-usage/route.ts` with FR-062 issued cost, WIP and cancellation. Scope linked reads to immutable event stamps.

## Phase 4 — Presentation, verification and handoff

- [ ] T031 [US9] Update `src/app/c/[slug]/accounting/reports/{stock-balance,stock-movement,item-profitability,margin-analysis,food-cost-analysis,waste-analysis,shrinkage-report,job-card-profitability,parts-usage,profit-and-loss}/page.tsx`, `src/app/c/[slug]/stock/departments/page.tsx` and affected dictionaries in `messages/ar/` and `messages/en/`. Use ui-sdk and preserve touched component APIs. Check T015 with both directions at 390/820/1024/1440 px. Pass decimal strings and explicit currency and quantity scale through `src/components/reports/{ReportPageLayout,ReportExportButton}.tsx` and `src/lib/reports/export.ts`. Render “rounding differences settlement” and its signed detail, localise the new refusals and verify T013 generated files and service totals.
- [ ] T032 Run T002–T015 and §13 regressions across all writers. Record exact isolated race results and automated UI checks. Lead runs `npx tsc --noEmit --incremental false -p .`, `npx eslint .` (zero errors), `npm run validate:migrations` and `npx jest --ci` per `docs/pospay/PIPELINE.md`. Reproduce any load-only failure alone and disclose it. No weakened or skipped tests.
- [ ] T033 Lead checks all SCs and writer coverage against `specs/028-fifo-cogs/analysis.md`, requests independent read-only heavy review and debate per `docs/pospay/PIPELINE.md`, reruns gates after fixes and records “Data change” scope. Lead alone commits. PM coordinates migration numbering, GitHub Codex bot and merge. Ops checks container, migrations, logs, health and login after merge.

## Dependencies and independent verification

T002 follows T001. T003–T015 may proceed concurrently after T002. Complete the red phase before T016. T016–T021 are shared foundations. T022 and T023 provide the logic consumed by all integrations. T024–T030 share posting and parent paths, so integrate sequentially. Recheck each story's own suite when its last mapped task lands. T031 follows T030. T032–T033 require the entire matrix. Package T017 legacy-compatible diagnostics without activating T016 first. Require preflight and drain before the coordinated migration and writer release. No partially converted writer set may ship.

## AC-to-test matrix

Each row assigns every listed AC to the named test task's file. Comma-separated test tasks require each suite to check its applicable layer (pure arithmetic, persistence, race or UI). T014 additionally checks common boundaries. For a row spanning suites, use T008 for US1.5, T010 for US2.3 and FR-046.4–5, T008 for FR-047.1–2 and T012 for FR-047.3. For FR-023 use T002 for arithmetic, T008 for FR-023.3 and FR-023.5 supplier cancellation and T007 for customer claims. Use T015 for FR-043.3 and FR-072.1. Use T005 for US1.1–4, T006 for the other US2 cases, T012 for FR-043.1–2 and all remaining FR-046 cases, and T003 for FR-072.2–3. T013 covers data and generated file checks, T015 covers browser downloads. T015 uses the race file for contention and the UI file for presentation. T001, T032 and T033 gate every row.

| Story or requirement | Acceptance IDs | Test tasks | Implementation |
| --- | --- | --- | --- |
| US1 | AC-US1.1, AC-US1.2, AC-US1.3, AC-US1.4, AC-US1.5 | T005, T008 | T018, T019, T021, T023, T025, T026 |
| US2 | AC-US2.1, AC-US2.2, AC-US2.3, AC-US2.4 | T006, T010 | T018, T021, T026, T028 |
| US3 | AC-US3.1, AC-US3.2, AC-US3.3, AC-US3.4, AC-US3.5 | T007 | T023, T026 |
| US4 | AC-US4.1, AC-US4.2, AC-US4.3, AC-US4.4 | T009 | T019, T027 |
| US5 | AC-US5.1, AC-US5.2, AC-US5.3, AC-US5.4, AC-US5.5 | T010 | T021, T028 |
| US6 | AC-US6.1, AC-US6.2, AC-US6.3, AC-US6.4 | T011 | T029 |
| US7 | AC-US7.1, AC-US7.2, AC-US7.3, AC-US7.4, AC-US7.5, AC-US7.6 | T012 | T021, T022, T026 |
| US8 | AC-US8.1, AC-US8.2, AC-US8.3, AC-US8.4 | T003 | T016, T017 |
| US9 | AC-US9.1, AC-US9.2, AC-US9.3, AC-US9.4 | T013 | T030, T031 |
| FR-001 | AC-FR-001.1, AC-FR-001.2 | T014 | T016, T019 |
| FR-002 | AC-FR-002.1, AC-FR-002.2, AC-FR-002.3 | T003 | T016, T017 |
| FR-003 | AC-FR-003.1, AC-FR-003.2, AC-FR-003.3 | T004 | T018, T025 |
| FR-004 | AC-FR-004.1, AC-FR-004.2, AC-FR-004.3, AC-FR-004.4, AC-FR-004.5, AC-FR-004.6 | T004 | T016, T019, T021, T025 |
| FR-005 | AC-FR-005.1, AC-FR-005.2 | T004 | T018, T019 |
| FR-006 | AC-FR-006.1, AC-FR-006.2, AC-FR-006.3 | T004 | T018, T019 |
| FR-007 | AC-FR-007.1, AC-FR-007.2 | T005 | T018, T019 |
| FR-008 | AC-FR-008.1, AC-FR-008.2, AC-FR-008.3 | T004 | T019, T024, T026 |
| FR-009 | AC-FR-009.1, AC-FR-009.2 | T005 | T018, T026 |
| FR-010 | AC-FR-010.1, AC-FR-010.2 | T005 | T019, T026 |
| FR-011 | AC-FR-011.1, AC-FR-011.2 | T005 | T018, T026 |
| FR-012 | AC-FR-012.1, AC-FR-012.2 | T005 | T026, T030 |
| FR-013 | AC-FR-013.1, AC-FR-013.2, AC-FR-013.3 | T005 | T019, T026 |
| FR-014 | AC-FR-014.1, AC-FR-014.2, AC-FR-014.3, AC-FR-014.4 | T005 | T021, T026 |
| FR-015 | AC-FR-015.1, AC-FR-015.2, AC-FR-015.3 | T005 | T026, T028 |
| FR-016 | AC-FR-016.1, AC-FR-016.2, AC-FR-016.3 | T005 | T028 |
| FR-017 | AC-FR-017.1, AC-FR-017.2, AC-FR-017.3, AC-FR-017.4, AC-FR-017.5 | T005, T007 | T016, T023, T026, T028 |
| FR-018 | AC-FR-018.1, AC-FR-018.2, AC-FR-018.3 | T005 | T021, T028 |
| FR-019 | AC-FR-019.1, AC-FR-019.2 | T005 | T026 |
| FR-020 | AC-FR-020.1, AC-FR-020.2 | T007 | T023, T026 |
| FR-021 | AC-FR-021.1, AC-FR-021.2, AC-FR-021.3 | T007 | T023, T026 |
| FR-022 | AC-FR-022.1, AC-FR-022.2, AC-FR-022.3, AC-FR-022.4 | T007 | T018, T023, T026 |
| FR-023 | AC-FR-023.1, AC-FR-023.2, AC-FR-023.3, AC-FR-023.4, AC-FR-023.5 | T002, T007, T008 | T018, T021, T023, T025, T026 |
| FR-024 | AC-FR-024.1, AC-FR-024.2 | T007, T008 | T023, T025, T026 |
| FR-025 | AC-FR-025.1, AC-FR-025.2, AC-FR-025.3 | T007, T009 | T023, T026, T027 |
| FR-026 | AC-FR-026.1, AC-FR-026.2, AC-FR-026.3, AC-FR-026.4, AC-FR-026.5, AC-FR-026.6, AC-FR-026.7, AC-FR-026.8 | T008 | T019, T021, T023, T025, T031 |
| FR-027 | AC-FR-027.1, AC-FR-027.2, AC-FR-027.3, AC-FR-027.4, AC-FR-027.5, AC-FR-027.6 | T008 | T021, T023, T025 |
| FR-028 | AC-FR-028.1, AC-FR-028.2, AC-FR-028.3 | T010 | T021, T028 |
| FR-029 | AC-FR-029.1, AC-FR-029.2, AC-FR-029.3, AC-FR-029.4, AC-FR-029.5 | T010 | T021, T022, T023, T026, T028 |
| FR-030 | AC-FR-030.1, AC-FR-030.2, AC-FR-030.3 | T010 | T023, T028 |
| FR-031 | AC-FR-031.1, AC-FR-031.2, AC-FR-031.3, AC-FR-031.4 | T010 | T021, T028 |
| FR-032 | AC-FR-032.1, AC-FR-032.2, AC-FR-032.3, AC-FR-032.4 | T004 | T019, T024 |
| FR-033 | AC-FR-033.1, AC-FR-033.2, AC-FR-033.3 | T004 | T019, T024 |
| FR-034 | AC-FR-034.1, AC-FR-034.2, AC-FR-034.3 | T011 | T019, T029 |
| FR-035 | AC-FR-035.1, AC-FR-035.2, AC-FR-035.3 | T011 | T018, T029 |
| FR-036 | AC-FR-036.1, AC-FR-036.2, AC-FR-036.3 | T011 | T021, T029 |
| FR-037 | AC-FR-037.1, AC-FR-037.2, AC-FR-037.3 | T011 | T023, T029 |
| FR-038 | AC-FR-038.1, AC-FR-038.2, AC-FR-038.3, AC-FR-038.4, AC-FR-038.5, AC-FR-038.6 | T009 | T018, T023, T027 |
| FR-039 | AC-FR-039.1, AC-FR-039.2, AC-FR-039.3 | T009 | T019, T027 |
| FR-040 | AC-FR-040.1, AC-FR-040.2 | T009 | T019, T027 |
| FR-041 | AC-FR-041.1, AC-FR-041.2, AC-FR-041.3, AC-FR-041.4 | T012 | T019, T022, T026 |
| FR-042 | AC-FR-042.1, AC-FR-042.2, AC-FR-042.3 | T012 | T016, T022 |
| FR-043 | AC-FR-043.1, AC-FR-043.2, AC-FR-043.3 | T012, T015 | T019, T022 |
| FR-044 | AC-FR-044.1, AC-FR-044.2, AC-FR-044.3, AC-FR-044.4 | T012 | T021, T022 |
| FR-045 | AC-FR-045.1, AC-FR-045.2, AC-FR-045.3, AC-FR-045.4, AC-FR-045.5, AC-FR-045.6, AC-FR-045.7, AC-FR-045.8, AC-FR-045.9, AC-FR-045.10 | T006, T012 | T021, T022 |
| FR-046 | AC-FR-046.1, AC-FR-046.2, AC-FR-046.3, AC-FR-046.4, AC-FR-046.5, AC-FR-046.6, AC-FR-046.7, AC-FR-046.8, AC-FR-046.9 | T010, T012 | T021, T022, T023, T026, T028 |
| FR-047 | AC-FR-047.1, AC-FR-047.2, AC-FR-047.3 | T008, T012 | T022, T023, T025 |
| FR-048 | AC-FR-048.1, AC-FR-048.2, AC-FR-048.3 | T002, T006 | T018, T021 |
| FR-049 | AC-FR-049.1, AC-FR-049.2, AC-FR-049.3 | T006 | T019, T021 |
| FR-050 | AC-FR-050.1, AC-FR-050.2, AC-FR-050.3, AC-FR-050.4, AC-FR-050.5 | T006 | T020, T021 |
| FR-051 | AC-FR-051.1, AC-FR-051.2, AC-FR-051.3 | T006 | T018, T021 |
| FR-052 | AC-FR-052.1, AC-FR-052.2, AC-FR-052.3, AC-FR-052.4, AC-FR-052.5, AC-FR-052.6 | T005, T006 | T021, T025, T026 |
| FR-053 | AC-FR-053.1, AC-FR-053.2, AC-FR-053.3 | T006 | T021, T023 |
| FR-054 | AC-FR-054.1, AC-FR-054.2, AC-FR-054.3 | T002, T006 | T018, T021 |
| FR-055 | AC-FR-055.1, AC-FR-055.2, AC-FR-055.3 | T014 | T019, T021 |
| FR-056 | AC-FR-056.1, AC-FR-056.2, AC-FR-056.3, AC-FR-056.4 | T014 | T019, T025, T026 |
| FR-057 | AC-FR-057.1, AC-FR-057.2, AC-FR-057.3, AC-FR-057.4 | T015 | T019, T026, T028 |
| FR-058 | AC-FR-058.1, AC-FR-058.2, AC-FR-058.3 | T004, T014 | T019, T026, T029 |
| FR-059 | AC-FR-059.1, AC-FR-059.2, AC-FR-059.3, AC-FR-059.4 | T014 | T019, T025, T026 |
| FR-060 | AC-FR-060.1, AC-FR-060.2, AC-FR-060.3 | T003, T014 | T016, T017, T030 |
| FR-061 | AC-FR-061.1, AC-FR-061.2, AC-FR-061.3, AC-FR-061.4 | T013 | T030, T031 |
| FR-062 | AC-FR-062.1, AC-FR-062.2, AC-FR-062.3, AC-FR-062.4 | T013 | T030, T031 |
| FR-063 | AC-FR-063.1, AC-FR-063.2, AC-FR-063.3, AC-FR-063.4, AC-FR-063.5, AC-FR-063.6, AC-FR-063.7 | T013, T015 | T021, T030, T031 |
| FR-064 | AC-FR-064.1, AC-FR-064.2, AC-FR-064.3 | T013 | T030, T031 |
| FR-065 | AC-FR-065.1, AC-FR-065.2, AC-FR-065.3, AC-FR-065.4, AC-FR-065.5, AC-FR-065.6 | T013 | T030 |
| FR-066 | AC-FR-066.1, AC-FR-066.2, AC-FR-066.3, AC-FR-066.4, AC-FR-066.5, AC-FR-066.6, AC-FR-066.7 | T013, T014 | T016, T019, T030, T031 |
| FR-067 | AC-FR-067.1, AC-FR-067.2, AC-FR-067.3, AC-FR-067.4 | T013, T015 | T030, T031 |
| FR-068 | AC-FR-068.1, AC-FR-068.2, AC-FR-068.3 | T013, T015 | T030, T031 |
| FR-069 | AC-FR-069.1, AC-FR-069.2, AC-FR-069.3, AC-FR-069.4, AC-FR-069.5 | T003 | T016, T017 |
| FR-070 | AC-FR-070.1, AC-FR-070.2, AC-FR-070.3, AC-FR-070.4, AC-FR-070.5 | T003, T012 | T016, T017, T022 |
| FR-071 | AC-FR-071.1, AC-FR-071.2, AC-FR-071.3, AC-FR-071.4 | T003, T007 | T017, T023, T026 |
| FR-072 | AC-FR-072.1, AC-FR-072.2, AC-FR-072.3 | T003, T015 | T016, T017, T019 |
| FR-073 | AC-FR-073.1, AC-FR-073.2 | T003 | T016, T017 |
