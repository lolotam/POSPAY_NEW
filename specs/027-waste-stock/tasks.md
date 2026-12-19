# Tasks — 027 Waste Reduces Stock

Use [plan.md](plan.md), [spec.md](spec.md), [contracts/waste.md](contracts/waste.md), [data-model.md](data-model.md) and [quickstart.md](quickstart.md). Paths are relative to the repository. Each test task owns every named case in the trace table below. Prefix each test title with its exact AC ID. Verify the status and stable code, persisted quantities, monetary amounts, negative effects and accessible response separately. Each database suite uses real persistence with two tenants and branch restrictions. Independently seed each example.

## Phase 1 — Setup

- [ ] T001 Verify the seven dated owner answers (Q1–Q7) in `specs/027-waste-stock/spec.md`, heavy plan critique and the merged 018, 025 and 026 handoffs in `specs/027-waste-stock/plan.md` before implementation. Record the PM's contiguous migration filename there and substitute it for NNNN below. Read installed Next.js and ui-sdk guides before touching their surfaces.
- [ ] T002 Trace every producer and reader from `specs/027-waste-stock/spec.md` into `specs/027-waste-stock/integration.md` with exact handler, helper, scope, test, and changed or verified-unchanged disposition. Include every W06/W07/W08 caller, storage trigger, branch classification, payment-only path, offline consumer, raw SQL and alias. Reconcile dependency path changes before edits. Include 018 T119/T120, 026 T059 and main's last-sent-line regression. Track the waitstaff callers and both bill command scopes.
- [ ] T003 Build independent F/M/B/C/R/K, closed period, mixed currency, unavailable Stock Adjustment mapping, unknown, deficit, split, serial, role and replay fixtures in `src/lib/inventory/__tests__/waste-fixtures.ts`. Use cumulative migrations through 026 and per-test isolated PGlite with the application role.

## Phase 2 — Foundation

### Failing tests before schema or runtime work

- [ ] T004 [P] Test migration, rerun, rollback, historical text, conflicting identities, RLS, immutable grants, erasure and unchanged posted GL in `src/lib/db/__tests__/waste-stock-migration.pglite.test.ts`. Include actual create, list and deletion routes after migration. Seed missing or cross-tenant item, actor and mapping claims. Assert verbatim preservation without foreign joins. Exercise cumulative 0043/0099 policies, direct app_user legacy insertion, branchless and wrong-branch access, mutation and grant denial.
- [ ] T005 [P] Test tenant, module, branch, effective permission, replay after revocation, key expiry, conflicting payload, quota, fault injection after each write and publication timing in `src/app/api/__tests__/waste-stock-boundaries.pglite.test.ts`. Parameterise the complete refusal table including parent precedence and redaction. Remove each matrix grant independently on custom roles. Check every field, warning, count, link, export and cached response, including permission lookup failure and lost picker access. Check broadcasts contain no private fields. Verify that `manageItems` alone never exposes KWD cost and that adding `viewReports` permits it on authorised surfaces.
- [ ] T006 [P] Write barrier tests in `src/app/api/__tests__/waste-stock-races.pg.test.ts` for every race in the spec lock table, plus concurrent receipt/disposal versus sale, first missing keys, absent positions and same-key replay. Use independent connections and final observer on disposable local PostgreSQL only. Force opposite input order on dining tables and stock versus void/settlement. Pause after stage 12 while changing accounts and verify deferred FK timing and atomic revalidation. Race two two-piece requests with one key against four available pieces, plus a replay after cache expiry. Prove writer drain and empty-table cutover exclusion with a blocked concurrent writer.
- [ ] T007 [P] Test every registered writer and reader with actual handlers, permitted and refused requests, and a rejected unlinked insert in `src/app/api/__tests__/waste-stock-integration.pglite.test.ts`. Add static bypass detection including aliases and raw SQL in `src/lib/inventory/__tests__/waste-stock-guard.test.ts`.
- [ ] T008 [P] Write eight-combination browser workflows for all six stories in `e2e/tests/ui-workflows/64-waste-stock.spec.ts`. Cover keyboard, translated refusals, stale previews, preserved input, internal table scroll, unknown warnings, actual confirmation and redacted roles. Exercise waitstaff sent PUT and DELETE, mixed choices on one allocation, cancellation, translated errors, stale versions, lost responses and unchanged UUID on retry.
- [ ] T009 [P] Test all model relationships, wrong tenant and parent keys, full reversal uniqueness, multiple ingredient contributions, parent decisions, forbidden updates/deletes/truncate, missing movement and GL cardinality in `src/lib/db/__tests__/waste-stock-constraints.pglite.test.ts`. Simulate exhausted SQLSTATE mapping at the transaction boundary in `src/lib/inventory/__tests__/waste-stock-errors.test.ts`. Inject range gaps, overlap, duplicates, a missing child, legacy attachment, not-made contributions, duplicate recognition, orphan reversals and mismatched expense legs. Require commit failure.

### Implementation after red evidence

- [ ] T010 Extend `src/lib/db/schema.ts` per `data-model.md` fields `WasteLog.kind`, `WasteLog.operationKey`, `WasteLog.ordinal`, `WasteLog.warehouseId`, `WasteLog.branchId`, `WasteLog.quantity`, `WasteLog.physicalQuantity`, `WasteLog.reason`, `WasteLog.notes`, `WasteLog.costAmount`, `WasteLog.movementId`, `WasteLog.reversesId`, `WasteLog.replacementForId` and `WasteLog.accountingState`. Include conversion, source, fingerprint, currency, original accounts and read indexes. Implement `data-model.md` fields `WasteLog.operationalTenantId`, `WasteLog.legacyReferenceIssue` and `WasteLog.expenseEntryId`. Widen reason storage to 500 with per-source checks.
- [ ] T011 Add scoped relationships in `src/lib/db/schema.ts` per `data-model.md` fields `SaleItem.disposition`, `WithdrawalShare.withdrawalId`, `WithdrawalShare.offset`, `WithdrawalShare.quantity`, `WithdrawalShare.decision`, `WasteContribution.withdrawalShareId`, `WasteContribution.consumptionId` and `WasteContribution.share`. Also implement `data-model.md` fields `WasteCommand.key`, `WasteCommand.fingerprint`, `WasteCommand.action`, `WasteCommand.outcome`, `IngredientCost.source`, `IngredientCost.warehouseId`, `IngredientCost.quantity`, `IngredientCost.amount`, `IngredientCost.policy`, `IngredientCostLeg.allocationId`, `IngredientCostLeg.kind` and `IngredientCostLeg.voucher`.
- [ ] T012 Implement T010–T011 in `drizzle/NNNN_waste_stock.sql` and `drizzle/meta/_journal.json` with cutover, constraints, cumulative privileges, storage tracking, forced RLS and append-only enforcement per `specs/027-waste-stock/plan.md`. Run migration-only T004 and T009 assertions now. Check error mapping after T014 and route cases as their writers land. Execute the 026-compatible drain and exclusive barrier protocol in the plan on disposable fixtures. Preflight before operational FK validation. Replace cumulative permissive grants and policies, enforce restrictive branch checks and reject new legacy rows. Make all new account FKs DEFERRABLE INITIALLY DEFERRED.
- [ ] T013 Integrate storage and dependency-ordered privileged erasure in `src/lib/storage/table-modules.ts`, `src/lib/billing/delete-tenant.ts` and `src/app/api/account/companies/route.ts`. Run the erasure subset of T004 with all constraints enabled. Include command, decision, contribution and cost evidence. Remove children before sources without a cross-tenant cascade.
- [ ] T014 Extend `src/lib/inventory/stock-locks.ts`, `src/lib/inventory/stock-errors.ts` and `docs/pospay/LOCK_ORDER.md` for waste ancestry, source rediscovery, all stock keys, stage 12 tracking and stage 13 account union. Preserve inherited whole-transaction retry rules. Prelock the full sorted dining-table set immediately after restaurant headers via `src/lib/pos/restaurant-bill.ts`. Reuse held tables in release and void. Protect kitchen site references in the inherited reference pass.
- [ ] T015 Implement scoped policy, canonical fingerprint and durable replay in `src/lib/inventory/waste-command.ts` using `src/lib/idempotency/server.ts`. Register branch evidence in `src/lib/branches/scope-coverage.ts` and update `src/__tests__/branch-writers-ratchet.test.ts` as actual writers land. Keep `src/__tests__/branch-scope-ratchet.test.ts` green without broad exceptions. Serialise durable scope/key before parent reservation. Support read-only hits after HTTP cleanup and fresh allowlist projection instead of replaying stored JSON directly. Persist action predicates, scoped outcome and command links atomically, including zero-waste decisions.
- [ ] T016 Map stable codes and post-commit scoped invalidations in `src/lib/errors/catalogue.ts`, `src/lib/errors/message-keys.ts`, `messages/ar/errors.json`, `messages/en/errors.json`, `src/lib/websocket/events.ts` and `src/lib/websocket/broadcast.ts`. Verify no success publication from rolled-back or replayed writes.

Checkpoint — migration, policy and lock primitives pass their focused suites. Keep forward route and browser tests active until their respective stories pass.

## Phase 3 — US1 (P1) Manual loss

Independent check — post 100 g of F, retry, verify 9.900 kg and 0.120 KWD once. This is the first internal demonstration.

- [ ] T017 [P] [US1] Test manual schema, exact units, reasons, missing locations, multi-line ordering, preview, holds and reservations in `src/app/api/__tests__/waste-stock-manual.pglite.test.ts`. Transition 018 T119 in `src/lib/uom/__tests__/waste.pglite.test.ts`. Run pre-cutover 100 g and 250 g writes against predecessor schema and preserve zero added movements, reservations and GL through upgrade and historical reads. On fresh F fixtures post-cutover require 9.900/9.750 kg, 0.120/0.300 KWD, one movement and one ordinary voucher each. Keep structured unit, factor, wrong-item and unresolved-label cases.
- [ ] T018 [P] [US1] Test ordinary expense, zero and missing cost, cumulative issues, all six currencies, Stock Adjustment (`5500`) across all six business types, both rounding signs, zero difference, inactive fiscal years and GL rollback in `src/lib/accounting/__tests__/waste-stock-gl.pglite.test.ts`. Assert mapping precedence, independent non-netted pairs and 025 cumulative targets for both signs. Assert `409 STOCK_ADJUSTMENT_ACCOUNT_UNAVAILABLE` and atomic rollback for each invalid or absent required mapping in FR-033.
- [ ] T019 [US1] Implement strict command input and server-resolved conversion in `src/lib/validation/schemas/waste-log.ts` and `src/lib/inventory/waste-intents.ts`. Validate every manual line independently before preparing all keys.
- [ ] T020 [US1] Implement transaction-bound orchestration and source-linked signed adjustments in `src/lib/inventory/waste-posting.ts` and `src/lib/inventory/stock-posting.ts`. Preserve 025 cumulative intervals, reservations, read-only projections and posting sequence. Never accept an unallocated tracked issue. Link each physical `adjustment` to its event kind and reason per FR-008.
- [ ] T021 [US1] Implement FR-033 posting to the existing `defaultStockAdjustmentAccountId` (`5500`) and original-account validation in `src/lib/accounting/waste.ts` with the common lock plan in `src/lib/accounting/gl.ts` and required pairs from `src/lib/accounting/stock-rounding.ts`. Prove 5910 has no fallback. Use saved eligible accounts and the full stage 13 union. Link only the signed waste expense entry for reporting. Refuse an unavailable required mapping with `409 STOCK_ADJUSTMENT_ACCOUNT_UNAVAILABLE`.
- [ ] T022 [US1] Replace log-only POST and add scoped preview in `src/app/api/waste-log/route.ts` and `src/app/api/waste-log/preview/route.ts`. Wire quota, replay, company scope, transaction rollback and after-commit publication. Register handlers in `src/lib/branches/scope-coverage.ts`.
- [ ] T023 [US1] Implement preview, selection, cost and retry feedback in `src/app/c/[slug]/restaurant/waste-log/page.tsx`. Provide a shared inventory entry at `src/app/c/[slug]/inventory/waste/page.tsx` without requiring restaurant module access. Wire `src/lib/navigation/module-sidebar.ts`, `src/lib/navigation/company-only.ts`, `messages/ar/inventory.json` and `messages/en/inventory.json`. Verify T017–T018, T004 posting cases and relevant T005/T008 cases.

## Phase 4 — US2 (P1) Identified disposal

Independent check — dispose of ten expired L1, preserve eight L2 and six unknown, reconcile 14.000 and 2.500 KWD.

- [ ] T024 [P] [US2] Test FEFO ties, unknown last, local expiry, quarantine, overrides, reservation shares, activation conflicts and lot conservation in `src/app/api/__tests__/waste-stock-batches.pglite.test.ts`.
- [ ] T025 [P] [US2] Test serial count, status, sale exclusion, item, lot, warehouse and history in `src/lib/inventory/__tests__/waste-stock-serials.pglite.test.ts`.
- [ ] T026 [US2] Add explicit physical disposal selection to `src/lib/inventory/batch-selection.ts` and `src/lib/inventory/batch-policy.ts`. Bind exact shares, reject system identities and protect ordinary checkout.
- [ ] T027 [US2] Integrate `src/lib/inventory/batch-posting.ts`, `src/lib/inventory/waste-posting.ts` and `src/lib/inventory/available-serial-stock.ts`. Preserve expiry, signed allocations and exact serial transitions.
- [ ] T028 [US2] Add authorised picker, serial input and non-blocking unknown warning to `src/app/c/[slug]/restaurant/waste-log/page.tsx` with `messages/ar/inventory.json` and `messages/en/inventory.json`. Verify T024–T025 and relevant T006/T008 cases.

## Phase 5 — US3 (P1) Customer returns

Independent check — compare identical two-piece R proposals. Refund 0.700 KWD for each, close at 22.000 or 20.000 and recognise waste only on the discarded share.

- [ ] T029 [P] [US3] Test strict v1 preview, mixed and repeated claims, historical units, stale entitlement, branch scope, split ownership, tender and credit caps, permissions, sale void and payment-only boundaries in `src/app/api/__tests__/waste-stock-returns.pglite.test.ts`. Test supplier preview and submit with forbidden keys at root, item and nested levels including null and blank. Exercise mixed cart missing, blank, repeated and malformed keys, lost response, expired cache, changed-to-restock conflict, revocation and remaining entitlement. Verify both destination scope checks.
- [ ] T030 [P] [US3] Test receipt then bound disposal, exhausted and historical allocations, settled and unmatched draws, original serials, whole rollback, paired rounding and auto-post matrix in `src/lib/sales/__tests__/waste-stock-disposition.pglite.test.ts`. Execute FR-037 1 then 23, both mixed orders, the 9.996 KWD half-up tie, both signs, changed valid defaults, invalid originals, issues predating the 025 rounding cutover, intervening cost versions and out-of-order release. Assert saved A/V/D, voucher accounts, original released interval and newer cursor after each step. Test known, unknown, historical, serial, quarantined, conflicting, missing and existing destination positions and cross-site settled and open draws. Verify the disposal debit to `5500` when enabled and rollback of both legs and the refund if its required mapping is unavailable.
- [ ] T031 [US3] Extend `src/lib/validation/schemas/sales.ts`, `src/lib/uom/returns.ts`, `src/lib/inventory/batch-returns.ts` and `src/app/api/sales/[id]/return-preview/route.ts` with disposition, reason, historical allocation and complete read-only preview. Plan destination positions and both lock keys per FR-047. Enforce original source caps, same-key releases and identity checks on preview and submit.
- [ ] T032 [US3] Apply the locked resolver in `src/app/api/sales/route.ts` and `src/lib/sales/sale-finalisation.ts`. Preserve original stock, cost, serial and receipt ownership. Extend `src/lib/accounting/auto-post.ts` and `src/lib/accounting/waste.ts` for ordinary on/off and independent movement pairs. Require a UUID header before any waste return write. Use T015 for all keyed returns, `src/lib/pos/offline/sale-fingerprint.ts` for ordered intent and FR-037 saved interval arithmetic. Post both FR-047 children at destination with scoped origin evidence.
- [ ] T033 [US3] Preserve access, void protection, source availability and signed readers in `src/app/api/sales/[id]/route.ts`, `src/lib/sales/return-replay.ts`, `src/app/api/refunds/route.ts` and `src/lib/branches/inserts.ts`. Reject supplier waste input at `src/app/api/purchases/[id]/return/route.ts`. Verify `src/app/api/payments/webhook/[provider]/[connectionId]/route.ts` cannot dispose independently. Extend `src/lib/validation/schemas/purchases.ts` and `src/app/api/purchases/[id]/return-preview/route.ts` with raw forbidden-key detection before stripping via strictBody and dedicated issue mapping. Apply the projection matrix to both sales readers and replay.
- [ ] T034 [US3] Retain line choices through `src/lib/pos/return-cart.ts`, `src/lib/pos/sale-state.ts`, `src/lib/pos/checkout-intent.ts`, `src/components/pos/types.ts`, `src/components/pos/ReturnLookupModal.tsx`, `src/components/pos/CartPanel.tsx` and `src/components/pos/POSPaymentModal.tsx`. Refresh stale proposals and preserve tender limits. Persist the accepted intent's UUID across uncertain retries. Renew only for an explicitly new intent.
- [ ] T035 [US3] Wire both `src/app/c/[slug]/pos/page.tsx` and `src/app/(dashboard)/pos/page.tsx`, `src/app/(dashboard)/sales/[id]/page.tsx`, `src/lib/print/saved-receipt.ts`, `messages/ar/pos.json` and `messages/en/pos.json`. Verify scoped history, no cost leakage and offline refusal via T029–T030, T005–T008.

## Phase 6 — US4 (P2) Full standalone correction

Independent check — reverse ten, post eight separately, verify all three events, 16.000 stock and 2.000 KWD net.

- [ ] T036 [P] [US4] Test reversal access, uniqueness, partial and source-controlled refusals, direct mutation, replay, failed replacement and closed periods in `src/app/api/__tests__/waste-stock-reversal.pglite.test.ts`.
- [ ] T037 [P] [US4] Test changed costs, original account validation, exact 5910 compensation, serial conflicts, original expired and quarantined allocations in `src/lib/inventory/__tests__/waste-stock-compensation.pglite.test.ts`. Prove original accounts and interval ownership survive changed defaults and later cost versions. Check compensation of a compensation against T030 values.
- [ ] T038 [US4] Implement original-share restoration, reversal and replacement links in `src/lib/inventory/waste-reversal.ts`, `src/lib/inventory/waste-posting.ts` and `src/lib/accounting/waste.ts`. Validate historical account identities, current period and ownership.
- [ ] T039 [US4] Add protected detail, mutation refusal and full reversal POST in `src/app/api/waste-log/[id]/route.ts` and `src/app/api/waste-log/[id]/reverse/route.ts`. Register each method in `src/lib/branches/scope-coverage.ts`.
- [ ] T040 [US4] Wire reason, confirmation, fresh corrected entry and retry of failed replacement in `src/app/c/[slug]/restaurant/waste-log/page.tsx`, `messages/ar/inventory.json` and `messages/en/inventory.json`. Verify T036–T037 and relevant T005/T006/T008 cases.

## Phase 7 — US5 (P2) Ingredient and kitchen loss

Independent check — withdraw sent K with each decision, repeat after consumption and reissue. Assert zero or 0.600 KWD loss, at most 0.500 kg consumed and distinct 3.000 KWD withdrawal.

- [ ] T041 [P] [US5] Test raw spills, recipe yield, waste allowance, precise grouping, split shares, prior consumption, suppressed GL, reopen, void and reissue in `src/lib/pos/__tests__/waste-stock-consumption.pglite.test.ts`. Extend `src/app/api/__tests__/batches-expiry-recipes.pglite.test.ts` (026 T059) and `src/lib/uom/__tests__/restaurant-settlement.pglite.test.ts` (018 T120). Preserve full compensation and partial inconsistency cases. Test ordinary and split settlement, commercial void, reopen, cancellation, reclassification, reissue, replay and actual reversed embedded COGS with both auto-post states and later toggles. Verify exact effective vouchers, menu cost different from ingredient A, no duplicate 025 rounding pair and rollback of failed retention. Verify FR-003 site selection with the shift warehouse, branch default, missing default, changed defaults, original inactive site and missing stock. Assert retained expense on void, a single `5500` debit on disposal and rollback if the required mapping is unavailable.
- [ ] T042 [P] [US5] Test sent and unsent reduction, replacement, deletion, mixed whole cancellation, missing choice, permission, replay, rollback and acknowledgement in `src/app/api/__tests__/waste-stock-kitchen.pglite.test.ts`. Extend `src/app/api/__tests__/restaurant-order-withdraw-last-sent-line.pglite.test.ts` from main. Cover waitstaff PUT and DELETE and whole cancellation, two choices against one allocation and one parent value, rejected gaps/overlap, 100/101/500-character reasons and independent grant revocations on cached and expired-key retries. Retain the existing last-line denial with valid new input.
- [ ] T043 [US5] Extend `src/lib/validation/schemas/restaurant.ts` and `src/lib/pos/restaurant-kitchen.ts` with server projection, explicit decisions, source evidence and complete idempotency input. Reuse `src/lib/recipes/cost.ts` and `src/lib/recipes/ingredients.ts` for exact contributions. Validate ordered ranges before writes, retain one parent per take, persist decision children and contributions, and preserve the exact configured reason.
- [ ] T044 [US5] Bind demand and consumed shares in `src/lib/inventory/waste-kitchen.ts`, `src/lib/pos/split-issuance.ts`, `src/lib/pos/split-terminal.ts` and `src/lib/accounting/waste.ts`. Reclassify recognised cost to `5500` once or retain proven suppression. Refuse missing provenance. Share the FR-003 resolver via `src/lib/sales/sale-finalisation.ts`. Persist and revalidate source locations. Implement FR-043 allocation and effective voucher chains in `src/lib/accounting/auto-post.ts` and `src/lib/accounting/gl.ts`. Exclude overlapping menu COGS and retain or restore exactly one ordinary ingredient debit when required.
- [ ] T045 [US5] Integrate transaction planning before withdrawal writes in `src/app/api/restaurant-orders/[id]/items/[itemId]/route.ts` and `src/app/api/restaurant-orders/[id]/route.ts`. Preserve effective shares in `src/app/api/sales/route.ts`, `src/app/api/sales/[id]/route.ts` and `src/lib/pos/restaurant-bill-void-split.ts`. Keep `src/app/api/kitchen-orders/retractions/[id]/acknowledge/route.ts` free of disposal writes. Update the cancellation field allowlist and both settlement paths. Extend `billCommand` in `src/lib/pos/restaurant-bill.ts` to enforce persisted sent/last-line/made predicates and all FR-046 grants before either replay. Ensure early dispatch in `src/lib/pos/offline/replay.ts` cannot bypass these gates.
- [ ] T046 [US5] Collect both decisions without a default in `src/components/restaurant/OrderDetailDrawer.tsx`, `src/app/c/[slug]/restaurant/orders/page.tsx` and `src/app/c/[slug]/pos/page.tsx`. Preserve notices and separate selling values in `src/lib/pos/restaurant-void-summary.ts`, `src/components/pos/SentItemVoids.tsx` and `src/components/pos/ShiftCloseModal.tsx`. Update `messages/ar/restaurant.json` and `messages/en/restaurant.json`. Verify T041–T042 and relevant T005/T006/T008 cases. Update `src/app/c/[slug]/restaurant/waitstaff/page.tsx` for sent PUT and DELETE, order detail projection, share entry, exact reason, stable retry key, refreshed version and translated refusal feedback.

## Phase 8 — US6 (P2) Reconciliation

Independent check — mix standalone and return losses, an unrelated shortage and legacy estimate. Verify 1.250 KWD gross and 0.500 KWD net after reversing 0.750 KWD.

- [ ] T047 [P] [US6] Test scope, history, local day and week, shared-account split, statement totals, shift, margin, export cardinality and rejected imports in `src/app/api/__tests__/waste-stock-reports.pglite.test.ts`. Compare current and comparison posting dates and cost centers with linked `5500` debits, later reversal credits, unrelated `5500` charges and reclassification. Assert residual plus linked equals original per account, net profit and total expenses unchanged. Exercise all matrix redactions. For AC-FR-052.1 assert the movement type and reason isolate spoilage from an unrelated count adjustment on the same account.
- [ ] T048 [P] [US6] Test the actual reconciliation modules with clean and isolated inconsistent fixtures including missing, duplicate, orphan, wrong-share and 0.001 KWD differences in `src/lib/audit/__tests__/waste-stock-audit.pglite.test.ts`.
- [ ] T049 [US6] Build scoped signed aggregates in `src/lib/reports/waste.ts`. Apply to `src/app/api/waste-log/route.ts`, `src/app/api/waste-log/summary/route.ts`, `src/app/api/reports/waste-analysis/route.ts` and `src/app/api/accounting/reports/profit-and-loss/route.ts`. Preserve legacy visibility, current-cost independence and the waste portion of `5500`. Change `getProfitAndLoss` in `src/lib/accounting/reports.ts` before account aggregation. Segment signed expense by unique scoped GL entry link under identical date and cost-center filters for both calls. Use stable segment keys. Classify physical waste by movement type and reason via the scoped event link. Include reclassified consumption once per FR-052.
- [ ] T050 [US6] Integrate authoritative source links in `src/app/api/stock-movements/route.ts`, `src/app/c/[slug]/stock-movements/movement-notes.ts`, `src/lib/reports/inventory.ts` and `src/lib/reports/sales.ts`. Check `src/app/api/reports/food-cost-analysis/route.ts`, `src/app/api/reports/margin-analysis/route.ts` and `src/app/api/pos-daily-summary/route.ts` against T047.
- [ ] T051 [US6] Implement export projections and preserve import prohibitions in `src/app/api/export/route.ts`, `src/lib/import-export/entity-config.ts`, `src/components/import-export/ExportDialog.tsx`, `src/app/api/import/preview/route.ts` and `src/app/api/import/execute/route.ts`.
- [ ] T052 [US6] Add read-only evidence checks in `src/lib/audit/stock-audit.ts`, `src/lib/audit/accounting-audit.ts`, `src/lib/audit/sale-audit.ts` and `src/lib/audit/pos-shift-audit.ts`. Verify HTTP 200 start and subsequent GET of completed findings through `src/app/api/audit/route.ts` in T048. Reconcile decision ranges, original cost shares, effective voucher chains and GL expense entry links without child multiplication.
- [ ] T053 [US6] Connect scoped filters and source drill-down in `src/app/c/[slug]/restaurant/waste-log/page.tsx`, `src/app/c/[slug]/accounting/reports/waste-analysis/page.tsx`, `src/app/c/[slug]/accounting/reports/profit-and-loss/page.tsx` and `src/app/c/[slug]/stock-movements/page.tsx`. Update `messages/ar/accounting.json` and `messages/en/accounting.json`. Verify T047–T048 and T007–T008.

## Phase 9 — Integration and release evidence

- [ ] T054 Complete `specs/027-waste-stock/integration.md` against T002. Exercise every entry through T007 including payment, offline, shift, workspace, AI, notification and audit readers. Verify no undocumented writer or shortcut. Rerun `src/__tests__/branch-scope-ratchet.test.ts` and `src/__tests__/branch-writers-ratchet.test.ts`. Run T017, T041 and T042 inherited suites explicitly before the full CI run. Preserve historical assertions without skips, deletions or weakening.
- [ ] T055 Run `src/app/api/__tests__/waste-stock-races.pg.test.ts` using the disposable harness in `src/lib/pos/__tests__/shift-cash-concurrency.pg.test.ts`. Record observed serial order or refusal, final balances, no duplicate commercial or GL effects and independent snapshots for every barrier.
- [ ] T056 Run `e2e/tests/ui-workflows/64-waste-stock.spec.ts` and timed trials from `specs/027-waste-stock/quickstart.md`. Record both directions at 390/820/1024/1440 px, no page overflow, all columns retained, 44 px targets on mobile and tablet, focus, Latin digits and local Gregorian formatting. Record SC-019 and SC-020 results.
- [ ] T057 Recheck `specs/027-waste-stock/analysis.md` and enforce `docs/pospay/PIPELINE.md`. Run `npx tsc --noEmit --incremental false -p .`, `npx eslint .`, `npm run validate:migrations` and `npx jest --ci` before independent review. Include Data change scope, counts, conflicts, migration and gate evidence. Require cross-family heavy review, debate, fixes with reruns and GitHub bot review. Lead owns commits and PM owns numbering and merge.

## Dependencies and implementation strategy

T001–T003 precede T004–T009. Write those tests together, capture red behaviour and then execute T010–T016 in order. For each story write both parallel test tasks before its implementation. Keep the named failures visible until the owning step lands. Execute implementation tasks within a story in order. Serialise shared files. Recheck branch registration, negative permissions, bilingual messages and compatible ui-sdk props with each change.

| Story | Requires | Parallel test example | Implementation |
|---|---|---|---|
| US1 | Foundation | T017 with T018 | T019–T023 |
| US2 | US1 | T024 with T025 | T026–T028 |
| US3 | US1 and US2 | T029 with T030 | T031–T035 |
| US4 | US1 and US2, seeded parent fixtures | T036 with T037 | T038–T040 |
| US5 | US1 and US2, coordinate sales edits after US3 | T041 with T042 | T043–T046 |
| US6 | Seeded fixtures for tests, all writers for end-to-end acceptance | T047 with T048 | T049–T053 |

US1 is the MVP checkpoint. Confirm each independent outcome before advancing. Complete T054–T057 after all six stories. No partial cutover. The independent test author follows the project's model routing, including for tests written before implementation.

## AC to test traceability

Each row assigns one primary executable test. T005, T007 and T008 also exercise shared permission, integration and UI behaviours. T009 covers database invariants in addition to the error mapping file listed below.

| Acceptance ID | Test task | Test file |
|---|---|---|
| AC-US1.1 | T017 | `src/app/api/__tests__/waste-stock-manual.pglite.test.ts` |
| AC-US1.2 | T017 | `src/app/api/__tests__/waste-stock-manual.pglite.test.ts` |
| AC-US1.3 | T017 | `src/app/api/__tests__/waste-stock-manual.pglite.test.ts` |
| AC-US1.4 | T017 | `src/app/api/__tests__/waste-stock-manual.pglite.test.ts` |
| AC-US1.5 | T017 | `src/app/api/__tests__/waste-stock-manual.pglite.test.ts` |
| AC-US1.6 | T017 | `src/app/api/__tests__/waste-stock-manual.pglite.test.ts` |
| AC-US2.1 | T024 | `src/app/api/__tests__/waste-stock-batches.pglite.test.ts` |
| AC-US2.2 | T024 | `src/app/api/__tests__/waste-stock-batches.pglite.test.ts` |
| AC-US2.3 | T024 | `src/app/api/__tests__/waste-stock-batches.pglite.test.ts` |
| AC-US2.4 | T024 | `src/app/api/__tests__/waste-stock-batches.pglite.test.ts` |
| AC-US2.5 | T024 | `src/app/api/__tests__/waste-stock-batches.pglite.test.ts` |
| AC-US2.6 | T024 | `src/app/api/__tests__/waste-stock-batches.pglite.test.ts` |
| AC-US3.1 | T029 | `src/app/api/__tests__/waste-stock-returns.pglite.test.ts` |
| AC-US3.2 | T029 | `src/app/api/__tests__/waste-stock-returns.pglite.test.ts` |
| AC-US3.3 | T029 | `src/app/api/__tests__/waste-stock-returns.pglite.test.ts` |
| AC-US3.4 | T029 | `src/app/api/__tests__/waste-stock-returns.pglite.test.ts` |
| AC-US3.5 | T029 | `src/app/api/__tests__/waste-stock-returns.pglite.test.ts` |
| AC-US3.6 | T029 | `src/app/api/__tests__/waste-stock-returns.pglite.test.ts` |
| AC-US3.7 | T029 | `src/app/api/__tests__/waste-stock-returns.pglite.test.ts` |
| AC-US4.1 | T036 | `src/app/api/__tests__/waste-stock-reversal.pglite.test.ts` |
| AC-US4.2 | T036 | `src/app/api/__tests__/waste-stock-reversal.pglite.test.ts` |
| AC-US4.3 | T036 | `src/app/api/__tests__/waste-stock-reversal.pglite.test.ts` |
| AC-US4.4 | T036 | `src/app/api/__tests__/waste-stock-reversal.pglite.test.ts` |
| AC-US4.5 | T036 | `src/app/api/__tests__/waste-stock-reversal.pglite.test.ts` |
| AC-US4.6 | T036 | `src/app/api/__tests__/waste-stock-reversal.pglite.test.ts` |
| AC-US5.1 | T041 | `src/lib/pos/__tests__/waste-stock-consumption.pglite.test.ts` |
| AC-US5.2 | T042 | `src/app/api/__tests__/waste-stock-kitchen.pglite.test.ts` |
| AC-US5.3 | T042 | `src/app/api/__tests__/waste-stock-kitchen.pglite.test.ts` |
| AC-US5.4 | T041 | `src/lib/pos/__tests__/waste-stock-consumption.pglite.test.ts` |
| AC-US5.5 | T042 | `src/app/api/__tests__/waste-stock-kitchen.pglite.test.ts` |
| AC-US5.6 | T042 | `src/app/api/__tests__/waste-stock-kitchen.pglite.test.ts` |
| AC-US5.7 | T042 | `src/app/api/__tests__/waste-stock-kitchen.pglite.test.ts` |
| AC-US6.1 | T047 | `src/app/api/__tests__/waste-stock-reports.pglite.test.ts` |
| AC-US6.2 | T047 | `src/app/api/__tests__/waste-stock-reports.pglite.test.ts` |
| AC-US6.3 | T047 | `src/app/api/__tests__/waste-stock-reports.pglite.test.ts` |
| AC-US6.4 | T047 | `src/app/api/__tests__/waste-stock-reports.pglite.test.ts` |
| AC-US6.5 | T047 | `src/app/api/__tests__/waste-stock-reports.pglite.test.ts` |
| AC-FR-001.1 | T017 | `src/app/api/__tests__/waste-stock-manual.pglite.test.ts` |
| AC-FR-001.2 | T017 | `src/app/api/__tests__/waste-stock-manual.pglite.test.ts` |
| AC-FR-002.1 | T017 | `src/app/api/__tests__/waste-stock-manual.pglite.test.ts` |
| AC-FR-002.2 | T017 | `src/app/api/__tests__/waste-stock-manual.pglite.test.ts` |
| AC-FR-003.1 | T017 | `src/app/api/__tests__/waste-stock-manual.pglite.test.ts` |
| AC-FR-003.2 | T017 | `src/app/api/__tests__/waste-stock-manual.pglite.test.ts` |
| AC-FR-003.3 | T017 | `src/app/api/__tests__/waste-stock-manual.pglite.test.ts` |
| AC-FR-003.4 | T041 | `src/lib/pos/__tests__/waste-stock-consumption.pglite.test.ts` |
| AC-FR-004.1 | T017 | `src/app/api/__tests__/waste-stock-manual.pglite.test.ts` |
| AC-FR-004.2 | T017 | `src/app/api/__tests__/waste-stock-manual.pglite.test.ts` |
| AC-FR-005.1 | T017 | `src/app/api/__tests__/waste-stock-manual.pglite.test.ts` |
| AC-FR-005.2 | T017 | `src/app/api/__tests__/waste-stock-manual.pglite.test.ts` |
| AC-FR-005.3 | T017 | `src/app/api/__tests__/waste-stock-manual.pglite.test.ts` |
| AC-FR-006.1 | T017 | `src/app/api/__tests__/waste-stock-manual.pglite.test.ts` |
| AC-FR-006.2 | T017 | `src/app/api/__tests__/waste-stock-manual.pglite.test.ts` |
| AC-FR-006.3 | T017 | `src/app/api/__tests__/waste-stock-manual.pglite.test.ts` |
| AC-FR-007.1 | T017 | `src/app/api/__tests__/waste-stock-manual.pglite.test.ts` |
| AC-FR-007.2 | T017 | `src/app/api/__tests__/waste-stock-manual.pglite.test.ts` |
| AC-FR-008.1 | T017 | `src/app/api/__tests__/waste-stock-manual.pglite.test.ts` |
| AC-FR-008.2 | T017 | `src/app/api/__tests__/waste-stock-manual.pglite.test.ts` |
| AC-FR-009.1 | T017 | `src/app/api/__tests__/waste-stock-manual.pglite.test.ts` |
| AC-FR-009.2 | T017 | `src/app/api/__tests__/waste-stock-manual.pglite.test.ts` |
| AC-FR-009.3 | T017 | `src/app/api/__tests__/waste-stock-manual.pglite.test.ts` |
| AC-FR-010.1 | T017 | `src/app/api/__tests__/waste-stock-manual.pglite.test.ts` |
| AC-FR-010.2 | T017 | `src/app/api/__tests__/waste-stock-manual.pglite.test.ts` |
| AC-FR-010.3 | T017 | `src/app/api/__tests__/waste-stock-manual.pglite.test.ts` |
| AC-FR-011.1 | T017 | `src/app/api/__tests__/waste-stock-manual.pglite.test.ts` |
| AC-FR-011.2 | T017 | `src/app/api/__tests__/waste-stock-manual.pglite.test.ts` |
| AC-FR-011.3 | T017 | `src/app/api/__tests__/waste-stock-manual.pglite.test.ts` |
| AC-FR-012.1 | T041 | `src/lib/pos/__tests__/waste-stock-consumption.pglite.test.ts` |
| AC-FR-012.2 | T041 | `src/lib/pos/__tests__/waste-stock-consumption.pglite.test.ts` |
| AC-FR-012.3 | T041 | `src/lib/pos/__tests__/waste-stock-consumption.pglite.test.ts` |
| AC-FR-013.1 | T041 | `src/lib/pos/__tests__/waste-stock-consumption.pglite.test.ts` |
| AC-FR-013.2 | T041 | `src/lib/pos/__tests__/waste-stock-consumption.pglite.test.ts` |
| AC-FR-014.1 | T024 | `src/app/api/__tests__/waste-stock-batches.pglite.test.ts` |
| AC-FR-014.2 | T024 | `src/app/api/__tests__/waste-stock-batches.pglite.test.ts` |
| AC-FR-015.1 | T024 | `src/app/api/__tests__/waste-stock-batches.pglite.test.ts` |
| AC-FR-015.2 | T024 | `src/app/api/__tests__/waste-stock-batches.pglite.test.ts` |
| AC-FR-015.3 | T024 | `src/app/api/__tests__/waste-stock-batches.pglite.test.ts` |
| AC-FR-016.1 | T024 | `src/app/api/__tests__/waste-stock-batches.pglite.test.ts` |
| AC-FR-016.2 | T024 | `src/app/api/__tests__/waste-stock-batches.pglite.test.ts` |
| AC-FR-016.3 | T024 | `src/app/api/__tests__/waste-stock-batches.pglite.test.ts` |
| AC-FR-017.1 | T024 | `src/app/api/__tests__/waste-stock-batches.pglite.test.ts` |
| AC-FR-017.2 | T024 | `src/app/api/__tests__/waste-stock-batches.pglite.test.ts` |
| AC-FR-017.3 | T024 | `src/app/api/__tests__/waste-stock-batches.pglite.test.ts` |
| AC-FR-018.1 | T025 | `src/lib/inventory/__tests__/waste-stock-serials.pglite.test.ts` |
| AC-FR-018.2 | T025 | `src/lib/inventory/__tests__/waste-stock-serials.pglite.test.ts` |
| AC-FR-018.3 | T025 | `src/lib/inventory/__tests__/waste-stock-serials.pglite.test.ts` |
| AC-FR-018.4 | T025 | `src/lib/inventory/__tests__/waste-stock-serials.pglite.test.ts` |
| AC-FR-019.1 | T029 | `src/app/api/__tests__/waste-stock-returns.pglite.test.ts` |
| AC-FR-019.2 | T029 | `src/app/api/__tests__/waste-stock-returns.pglite.test.ts` |
| AC-FR-019.3 | T029 | `src/app/api/__tests__/waste-stock-returns.pglite.test.ts` |
| AC-FR-020.1 | T029 | `src/app/api/__tests__/waste-stock-returns.pglite.test.ts` |
| AC-FR-020.2 | T029 | `src/app/api/__tests__/waste-stock-returns.pglite.test.ts` |
| AC-FR-021.1 | T029 | `src/app/api/__tests__/waste-stock-returns.pglite.test.ts` |
| AC-FR-021.2 | T029 | `src/app/api/__tests__/waste-stock-returns.pglite.test.ts` |
| AC-FR-021.3 | T029 | `src/app/api/__tests__/waste-stock-returns.pglite.test.ts` |
| AC-FR-022.1 | T030 | `src/lib/sales/__tests__/waste-stock-disposition.pglite.test.ts` |
| AC-FR-022.2 | T030 | `src/lib/sales/__tests__/waste-stock-disposition.pglite.test.ts` |
| AC-FR-022.3 | T006 | `src/app/api/__tests__/waste-stock-races.pg.test.ts` |
| AC-FR-023.1 | T030 | `src/lib/sales/__tests__/waste-stock-disposition.pglite.test.ts` |
| AC-FR-023.2 | T030 | `src/lib/sales/__tests__/waste-stock-disposition.pglite.test.ts` |
| AC-FR-024.1 | T029 | `src/app/api/__tests__/waste-stock-returns.pglite.test.ts` |
| AC-FR-024.2 | T029 | `src/app/api/__tests__/waste-stock-returns.pglite.test.ts` |
| AC-FR-024.3 | T029 | `src/app/api/__tests__/waste-stock-returns.pglite.test.ts` |
| AC-FR-025.1 | T030 | `src/lib/sales/__tests__/waste-stock-disposition.pglite.test.ts` |
| AC-FR-025.2 | T030 | `src/lib/sales/__tests__/waste-stock-disposition.pglite.test.ts` |
| AC-FR-025.3 | T030 | `src/lib/sales/__tests__/waste-stock-disposition.pglite.test.ts` |
| AC-FR-025.4 | T030 | `src/lib/sales/__tests__/waste-stock-disposition.pglite.test.ts` |
| AC-FR-026.1 | T030 | `src/lib/sales/__tests__/waste-stock-disposition.pglite.test.ts` |
| AC-FR-026.2 | T030 | `src/lib/sales/__tests__/waste-stock-disposition.pglite.test.ts` |
| AC-FR-026.3 | T030 | `src/lib/sales/__tests__/waste-stock-disposition.pglite.test.ts` |
| AC-FR-027.1 | T030 | `src/lib/sales/__tests__/waste-stock-disposition.pglite.test.ts` |
| AC-FR-027.2 | T030 | `src/lib/sales/__tests__/waste-stock-disposition.pglite.test.ts` |
| AC-FR-027.3 | T030 | `src/lib/sales/__tests__/waste-stock-disposition.pglite.test.ts` |
| AC-FR-028.1 | T029 | `src/app/api/__tests__/waste-stock-returns.pglite.test.ts` |
| AC-FR-028.2 | T029 | `src/app/api/__tests__/waste-stock-returns.pglite.test.ts` |
| AC-FR-028.3 | T029 | `src/app/api/__tests__/waste-stock-returns.pglite.test.ts` |
| AC-FR-029.1 | T029 | `src/app/api/__tests__/waste-stock-returns.pglite.test.ts` |
| AC-FR-029.2 | T029 | `src/app/api/__tests__/waste-stock-returns.pglite.test.ts` |
| AC-FR-030.1 | T029 | `src/app/api/__tests__/waste-stock-returns.pglite.test.ts` |
| AC-FR-030.2 | T029 | `src/app/api/__tests__/waste-stock-returns.pglite.test.ts` |
| AC-FR-030.3 | T029 | `src/app/api/__tests__/waste-stock-returns.pglite.test.ts` |
| AC-FR-031.1 | T029 | `src/app/api/__tests__/waste-stock-returns.pglite.test.ts` |
| AC-FR-031.2 | T029 | `src/app/api/__tests__/waste-stock-returns.pglite.test.ts` |
| AC-FR-031.3 | T029 | `src/app/api/__tests__/waste-stock-returns.pglite.test.ts` |
| AC-FR-032.1 | T018 | `src/lib/accounting/__tests__/waste-stock-gl.pglite.test.ts` |
| AC-FR-032.2 | T018 | `src/lib/accounting/__tests__/waste-stock-gl.pglite.test.ts` |
| AC-FR-032.3 | T018 | `src/lib/accounting/__tests__/waste-stock-gl.pglite.test.ts` |
| AC-FR-033.1 | T018 | `src/lib/accounting/__tests__/waste-stock-gl.pglite.test.ts` |
| AC-FR-033.2 | T018 | `src/lib/accounting/__tests__/waste-stock-gl.pglite.test.ts` |
| AC-FR-034.1 | T018 | `src/lib/accounting/__tests__/waste-stock-gl.pglite.test.ts` |
| AC-FR-034.2 | T018 | `src/lib/accounting/__tests__/waste-stock-gl.pglite.test.ts` |
| AC-FR-034.3 | T018 | `src/lib/accounting/__tests__/waste-stock-gl.pglite.test.ts` |
| AC-FR-035.1 | T030 | `src/lib/sales/__tests__/waste-stock-disposition.pglite.test.ts` |
| AC-FR-035.2 | T030 | `src/lib/sales/__tests__/waste-stock-disposition.pglite.test.ts` |
| AC-FR-035.3 | T030 | `src/lib/sales/__tests__/waste-stock-disposition.pglite.test.ts` |
| AC-FR-036.1 | T018 | `src/lib/accounting/__tests__/waste-stock-gl.pglite.test.ts` |
| AC-FR-036.2 | T018 | `src/lib/accounting/__tests__/waste-stock-gl.pglite.test.ts` |
| AC-FR-036.3 | T018 | `src/lib/accounting/__tests__/waste-stock-gl.pglite.test.ts` |
| AC-FR-036.4 | T030 | `src/lib/sales/__tests__/waste-stock-disposition.pglite.test.ts` |
| AC-FR-037.1 | T030 | `src/lib/sales/__tests__/waste-stock-disposition.pglite.test.ts` |
| AC-FR-037.2 | T037 | `src/lib/inventory/__tests__/waste-stock-compensation.pglite.test.ts` |
| AC-FR-037.3 | T037 | `src/lib/inventory/__tests__/waste-stock-compensation.pglite.test.ts` |
| AC-FR-037.4 | T030 | `src/lib/sales/__tests__/waste-stock-disposition.pglite.test.ts` |
| AC-FR-037.5 | T030 | `src/lib/sales/__tests__/waste-stock-disposition.pglite.test.ts` |
| AC-FR-037.6 | T030 | `src/lib/sales/__tests__/waste-stock-disposition.pglite.test.ts` |
| AC-FR-038.1 | T018 | `src/lib/accounting/__tests__/waste-stock-gl.pglite.test.ts` |
| AC-FR-038.2 | T018 | `src/lib/accounting/__tests__/waste-stock-gl.pglite.test.ts` |
| AC-FR-038.3 | T018 | `src/lib/accounting/__tests__/waste-stock-gl.pglite.test.ts` |
| AC-FR-039.1 | T036 | `src/app/api/__tests__/waste-stock-reversal.pglite.test.ts` |
| AC-FR-039.2 | T036 | `src/app/api/__tests__/waste-stock-reversal.pglite.test.ts` |
| AC-FR-039.3 | T036 | `src/app/api/__tests__/waste-stock-reversal.pglite.test.ts` |
| AC-FR-039.4 | T036 | `src/app/api/__tests__/waste-stock-reversal.pglite.test.ts` |
| AC-FR-039.5 | T036 | `src/app/api/__tests__/waste-stock-reversal.pglite.test.ts` |
| AC-FR-040.1 | T037 | `src/lib/inventory/__tests__/waste-stock-compensation.pglite.test.ts` |
| AC-FR-040.2 | T037 | `src/lib/inventory/__tests__/waste-stock-compensation.pglite.test.ts` |
| AC-FR-040.3 | T037 | `src/lib/inventory/__tests__/waste-stock-compensation.pglite.test.ts` |
| AC-FR-041.1 | T036 | `src/app/api/__tests__/waste-stock-reversal.pglite.test.ts` |
| AC-FR-041.2 | T036 | `src/app/api/__tests__/waste-stock-reversal.pglite.test.ts` |
| AC-FR-042.1 | T042 | `src/app/api/__tests__/waste-stock-kitchen.pglite.test.ts` |
| AC-FR-042.2 | T042 | `src/app/api/__tests__/waste-stock-kitchen.pglite.test.ts` |
| AC-FR-042.3 | T042 | `src/app/api/__tests__/waste-stock-kitchen.pglite.test.ts` |
| AC-FR-042.4 | T042 | `src/app/api/__tests__/waste-stock-kitchen.pglite.test.ts` |
| AC-FR-042.5 | T042 | `src/app/api/__tests__/waste-stock-kitchen.pglite.test.ts` |
| AC-FR-043.1 | T041 | `src/lib/pos/__tests__/waste-stock-consumption.pglite.test.ts` |
| AC-FR-043.2 | T041 | `src/lib/pos/__tests__/waste-stock-consumption.pglite.test.ts` |
| AC-FR-043.3 | T041 | `src/lib/pos/__tests__/waste-stock-consumption.pglite.test.ts` |
| AC-FR-043.4 | T041 | `src/lib/pos/__tests__/waste-stock-consumption.pglite.test.ts` |
| AC-FR-044.1 | T042 | `src/app/api/__tests__/waste-stock-kitchen.pglite.test.ts` |
| AC-FR-044.2 | T042 | `src/app/api/__tests__/waste-stock-kitchen.pglite.test.ts` |
| AC-FR-044.3 | T042 | `src/app/api/__tests__/waste-stock-kitchen.pglite.test.ts` |
| AC-FR-044.4 | T042 | `src/app/api/__tests__/waste-stock-kitchen.pglite.test.ts` |
| AC-FR-045.1 | T005 | `src/app/api/__tests__/waste-stock-boundaries.pglite.test.ts` |
| AC-FR-045.2 | T005 | `src/app/api/__tests__/waste-stock-boundaries.pglite.test.ts` |
| AC-FR-045.3 | T005 | `src/app/api/__tests__/waste-stock-boundaries.pglite.test.ts` |
| AC-FR-046.1 | T005 | `src/app/api/__tests__/waste-stock-boundaries.pglite.test.ts` |
| AC-FR-046.2 | T005 | `src/app/api/__tests__/waste-stock-boundaries.pglite.test.ts` |
| AC-FR-046.3 | T005 | `src/app/api/__tests__/waste-stock-boundaries.pglite.test.ts` |
| AC-FR-046.4 | T005 | `src/app/api/__tests__/waste-stock-boundaries.pglite.test.ts` |
| AC-FR-046.5 | T005 | `src/app/api/__tests__/waste-stock-boundaries.pglite.test.ts` |
| AC-FR-046.6 | T005 | `src/app/api/__tests__/waste-stock-boundaries.pglite.test.ts` |
| AC-FR-046.7 | T042 | `src/app/api/__tests__/waste-stock-kitchen.pglite.test.ts` |
| AC-FR-046.8 | T005 | `src/app/api/__tests__/waste-stock-boundaries.pglite.test.ts` |
| AC-FR-047.1 | T029 | `src/app/api/__tests__/waste-stock-returns.pglite.test.ts` |
| AC-FR-047.2 | T029 | `src/app/api/__tests__/waste-stock-returns.pglite.test.ts` |
| AC-FR-047.3 | T029 | `src/app/api/__tests__/waste-stock-returns.pglite.test.ts` |
| AC-FR-047.4 | T029 | `src/app/api/__tests__/waste-stock-returns.pglite.test.ts` |
| AC-FR-047.5 | T029 | `src/app/api/__tests__/waste-stock-returns.pglite.test.ts` |
| AC-FR-048.1 | T005 | `src/app/api/__tests__/waste-stock-boundaries.pglite.test.ts` |
| AC-FR-048.2 | T005 | `src/app/api/__tests__/waste-stock-boundaries.pglite.test.ts` |
| AC-FR-048.3 | T005 | `src/app/api/__tests__/waste-stock-boundaries.pglite.test.ts` |
| AC-FR-048.4 | T005 | `src/app/api/__tests__/waste-stock-boundaries.pglite.test.ts` |
| AC-FR-048.5 | T005 | `src/app/api/__tests__/waste-stock-boundaries.pglite.test.ts` |
| AC-FR-048.6 | T029 | `src/app/api/__tests__/waste-stock-returns.pglite.test.ts` |
| AC-FR-049.1 | T005 | `src/app/api/__tests__/waste-stock-boundaries.pglite.test.ts` |
| AC-FR-049.2 | T005 | `src/app/api/__tests__/waste-stock-boundaries.pglite.test.ts` |
| AC-FR-049.3 | T005 | `src/app/api/__tests__/waste-stock-boundaries.pglite.test.ts` |
| AC-FR-050.1 | T004 | `src/lib/db/__tests__/waste-stock-migration.pglite.test.ts` |
| AC-FR-050.2 | T004 | `src/lib/db/__tests__/waste-stock-migration.pglite.test.ts` |
| AC-FR-050.3 | T004 | `src/lib/db/__tests__/waste-stock-migration.pglite.test.ts` |
| AC-FR-051.1 | T047 | `src/app/api/__tests__/waste-stock-reports.pglite.test.ts` |
| AC-FR-051.2 | T047 | `src/app/api/__tests__/waste-stock-reports.pglite.test.ts` |
| AC-FR-051.3 | T047 | `src/app/api/__tests__/waste-stock-reports.pglite.test.ts` |
| AC-FR-052.1 | T047 | `src/app/api/__tests__/waste-stock-reports.pglite.test.ts` |
| AC-FR-052.2 | T047 | `src/app/api/__tests__/waste-stock-reports.pglite.test.ts` |
| AC-FR-052.3 | T047 | `src/app/api/__tests__/waste-stock-reports.pglite.test.ts` |
| AC-FR-052.4 | T047 | `src/app/api/__tests__/waste-stock-reports.pglite.test.ts` |
| AC-FR-053.1 | T047 | `src/app/api/__tests__/waste-stock-reports.pglite.test.ts` |
| AC-FR-053.2 | T047 | `src/app/api/__tests__/waste-stock-reports.pglite.test.ts` |
| AC-FR-054.1 | T047 | `src/app/api/__tests__/waste-stock-reports.pglite.test.ts` |
| AC-FR-054.2 | T047 | `src/app/api/__tests__/waste-stock-reports.pglite.test.ts` |
| AC-FR-054.3 | T047 | `src/app/api/__tests__/waste-stock-reports.pglite.test.ts` |
| AC-FR-055.1 | T048 | `src/lib/audit/__tests__/waste-stock-audit.pglite.test.ts` |
| AC-FR-055.2 | T048 | `src/lib/audit/__tests__/waste-stock-audit.pglite.test.ts` |
| AC-FR-055.3 | T048 | `src/lib/audit/__tests__/waste-stock-audit.pglite.test.ts` |
| AC-FR-056.1 | T004 | `src/lib/db/__tests__/waste-stock-migration.pglite.test.ts` |
| AC-FR-056.2 | T004 | `src/lib/db/__tests__/waste-stock-migration.pglite.test.ts` |
| AC-FR-057.1 | T008 | `e2e/tests/ui-workflows/64-waste-stock.spec.ts` |
| AC-FR-057.2 | T008 | `e2e/tests/ui-workflows/64-waste-stock.spec.ts` |
| AC-FR-057.3 | T008 | `e2e/tests/ui-workflows/64-waste-stock.spec.ts` |
| AC-FR-058.1 | T006 | `src/app/api/__tests__/waste-stock-races.pg.test.ts` |
| AC-FR-058.2 | T006 | `src/app/api/__tests__/waste-stock-races.pg.test.ts` |
| AC-FR-058.3 | T006 | `src/app/api/__tests__/waste-stock-races.pg.test.ts` |
| AC-FR-059.1 | T009 | `src/lib/inventory/__tests__/waste-stock-errors.test.ts` |
| AC-FR-059.2 | T009 | `src/lib/inventory/__tests__/waste-stock-errors.test.ts` |
| AC-FR-060.1 | T007 | `src/app/api/__tests__/waste-stock-integration.pglite.test.ts` |
| AC-FR-060.2 | T007 | `src/app/api/__tests__/waste-stock-integration.pglite.test.ts` |
| AC-FR-060.3 | T007 | `src/app/api/__tests__/waste-stock-integration.pglite.test.ts` |
