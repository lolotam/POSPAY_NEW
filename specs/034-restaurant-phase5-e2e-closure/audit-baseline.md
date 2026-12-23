# Restaurant Phase 5 evidence ledger

**Cutoff** 2026-12-23 · **Evidence** read-only audits 1A and 1B, station records and source inspection. This is a dated recovery index. No new runtime result is asserted. Relative paths below belong to the named tree at the audited revision including its recorded working changes. External evidence is identified by sanitized delivery names. Revalidate file hashes on receipt.

## A. Merged baseline

`docs/restaurant-phase5-e2e-specs` started clean at `pospay/main` = `3240a520d1e4f49aa162dc0e0d44f7029d4f14a6`. Local `main` at `b0e9d547` is stale. `drizzle/meta/_journal.json` ends at index 184, tag `0184_uom_legacy_lines_unguarded`, version `7`, when `1797671665395`. Its 185 entries correspond to numbered SQL. Of 187 SQL files, `rls_comprehensive.sql` and `triggers.sql` are outside the chain. First successor must reference `drizzle/meta/0184_snapshot.json:2` ID `5b0c1f90-0190-4c3e-9a1e-a1b2c3d4e5f6` if this remains the tip.

### Core implementation to retain

| PR and merged revision | Evidence | Historical checklist done/open |
|---|---|---|
| #209 (5.0 / 002) `a51a2b02`, implementation `ea80bcc8` | `src/lib/pos/restaurant-kitchen.ts:138–186,236–245` | 149/27 |
| #231 (5.3 / 004) `d58fd25d`, implementation `c8b98d55` | `src/app/api/kitchen-orders/[id]/print/route.ts:21,55` | 93/14 |
| #278 (5.6–5.7a / 006) `ae03bec3`, #280 (006) `e3ab177e` | `src/lib/pos/offline/cash.ts:11–66` | 152/23 for all 006 |
| #282 (5.7b / 006) `ee3da698`, #286 (006) `dd5f6ec2` | `src/lib/pos/offline/credit.ts:8–27` and `terminal.ts:20–48` | Included above |
| #292 (006) `df329ecf`, #293 (006) `e92c7ee4`, #299 (006) `b859eba9` | Offline follow-ups and locale compatibility | Included above |
| #159 (008) `2f18aaf5`, #307 (008) `10bf51ac`, #310 (008) `a83f1648` | POS UI and migration 0177 | 13/1 |
| #304 (5.1 / 009) `3b41007e` | 0175 and `src/lib/pos/restaurant-bill-split.ts:26,76,109,184–211` | 85/19 |

### Merged fixes and adjacent protections

| PR and SHA | Retain in every integration |
|---|---|
| #313 (RESTAURANT-POS-GRID-IPAD) `ceae614a` | `ProductGrid.tsx:291–302` |
| #316 (SERIAL-RESERVED-STOCK) `aab37f30` | `available-serial-stock.ts:2`, `items/route.ts:329`, `sale-finalisation.ts:175` |
| #317 (DAILY-SUMMARY-FEE-NET) `86183c68` | `pos-daily-summary/route.ts:279–295` |
| #321 (LOYALTY-TIER-CHECKBOX-44) `7099d3f1` | `settings/loyalty/page.tsx:400–410`, `touch-target.ts:14` |
| #326 (DELIVERY-SPLIT-FEE) `c5f5edb3` | `drizzle/0179_restaurant_delivery_split.sql:8–11`, DELIVERY-REVENUE-SETTING, RESTAURANT-HOLD-SALES option B, POS-CLEAR-TENDERS |
| #333 (GR2-001) `65f11100` | RESTO-SPLIT-MODAL-RELOAD-TEXT, ACCT-SETTINGS-CHECKBOX-44, RESTO-OVERDUE-FROM-ACTIVITY |
| #337 (refund labels) `6d0e161b`, #341 (voided split) `ba5d7f94` | Refund labels, voided split and running bills 44 px |
| #344 (RESTO-CART-FOOTER-OVERLAP) `98452547`, #345 (payments docs) `cf0e9894` | Footer correction and documentation only for payments |
| #346 (kitchen E2E) `0051bfb2` | UI workflows 09/10 harness |
| #347 (restaurant roles) `46ac39f9` | `takeRestaurantOrders`, `0181_restaurant_drive_through.sql:7` and `restaurant-order-type-policy.ts` |
| #348 (daily summary) `69f883df`, #349 (POS React keys) `a9e3f45d` | 11/12 px responsive table text and key mitigation only |
| #350 (SALE-VOID-STOCK-LOOP-ORDER) `5b83aec0`, #351 (kitchen sibling keys) `a0ab158b` | `sales/[id]/route.ts:763–784` and sibling key uniqueness |
| #358 (E2E-LOCAL-PROD-COOKIE) `cf1ada20` | `auth-cookie-options.ts:22–40` |
| #362 (restaurant journeys) `dd8db729`, #365 (restaurant journeys) `a83ddc7c` | Follow-ups and latest journey update at cutoff |
| #368 (manual returns) `65ab63aa`, #369 (POS clear) `87b4f5c4` | Manual-entry returns, clear and touch targets |
| #386 (RESTO-BUGHUNT-1) `0dac8e49`, #390 (RESTO-DRAFT-VERSION) `6d3e12f3` | `tax-context/route.ts:47–51,75,94` and CartPanel delivery draft version |
| #396 (timestamp parity) `84277333` | `src/lib/db/test-support/replay-migrations.ts:95,154–163` and `pglite-timestamp-parity.pglite.test.ts:41–72` |
| #397 (handoff docs) `5f8aea5b`, #399 (deposit/layaway) `5478a35e` | Recovery notes and verified test stability change |
| #400 (purchase direct payments) `f5a675d7` | Purchase behavior and common ancestor of 019/020 |
| #401 (178) `c6b29ef2` | Reconciliation restores pending status, retain `fixtureDb` in `offline-fixture.ts` |
| #402 (179) `3240a520` | `src/app/api/sales/route.ts:936–939` rejects manual and linked returns without `Idempotency-Key` with 400 |

Only the **specifications** landed for #374 (019 / 5.2) `781dd629`, #376 (020 / 5.10) `1a000c9c`, #382 (021 / 5.5) `4cdfd341`, #381 (022 / 5.4) `a1aa0b09`, #383 (023 / 5.8) `5f36ac1b` and #384 (024 / 5.9) `a21a303a`. Unchecked core tasks can be obsolete. Reopen only evidenced gaps.

## B. Local recovery inventory

Ahead/behind is relative to the pinned tracking ref. Union includes tracked changes since base and untracked paths.

| Tree and branch | Exact HEAD | Base, divergence | Working state and union |
|---|---|---|---|
| `resto-019-impl` · `feat/019-service-charge` | `d3ba6482e34e15b7a47e73b6676b7be1ce86e6bb` | `f5a675d7` +13/−2 | 43 modified + 12 untracked = 55 dirty, 216 union |
| `resto-020-impl` · `feat/020-delivery-zones` | `1eb3a7225d5cc5b6fbce6cbf92301992ee24492a` | `f5a675d7` +10/−2 | Clean, 190 paths |
| `resto-021-impl` · `feat/021-customer-display` | `9f38045344905be540902585695083587ee689e2` | `0dac8e49` +4/−11 | 11 modified + 14 untracked = 25 (4 specs, 11 code, 8 tests, 2 translations), 80 union |
| `resto-022-impl` · `feat/022-kitchen-stations` | `9329945255b110908986b6bd3e24f85d1c70e8f2` | `0dac8e49` +2/−11 | 9 modified + 7 untracked = 16 (2 specs, 5 code, 6 tests, 1 fixture, 2 translations), 59 union |

All four propose index 185 and the **same** 0184 parent above.

| Local SQL under drizzle | Lines | when | Snapshot evidence |
|---|---:|---:|---|
| `0185_restaurant_service_charge.sql` | 293 | 1797700963176 | `21f0db62-fc5f-4587-abe7-ffc68b874947` |
| `0185_restaurant_delivery_zones_hours.sql` | 176 | 1797704759937 | `07011323-396b-4b45-9548-180f5daf1638` |
| `0185_restaurant_customer_display.sql` | 186 | 1797671666395 | Commit `fa0bf410` |
| `0185_kitchen_stations.sql` | 176 | 1797671666395 | Commit `5190c30f` |

### 019 · Preserve three distinct deliveries

1. Published #393 (019) `55bc639b` trails local HEAD by 19 commits. Recover historical `908e0223`, `6ab50cb8` with `073217eb` and `3d9cc857` by ancestry, then compare the four files in `docs/pospay/handoff/05-RESTAURANT.md:9–17` against current content. Local spec delta +32/−26 includes 0184 to 0185 and T072/T074. Only 2/85 tasks ticked.
2. `pm02-019-nine-addendum-231226-1/manifest.json` and `qa02-019-nine-20261223-0305-1f53ebc2` identify nine byte-matched files. T026 `src/app/api/commissions/calculate/route.ts:218–258` +16/−2 and tests below. Jest 7/8 suites, 143/144 tests in 103.437 s, ESLint 9/9 with zero errors/warnings, isolation 4235/4235.
3. Separate `pm02-019-review-five-45e0a63e8fb3c2bd/019-n01-ac074-ac045-u04.patch` remains **unapplied**. SHA256 `42980e853a9a05b27408bc43963d2307c43ed0c1dd59d60ef2a7b9e7e4daf06a`, 25,048 bytes, +446/−11. Match preimages below and confirm final U04 delivery before a single application in a preserved candidate.

| Nine-file test stem | Result |
|---|---|
| money-commissions | 21/21 |
| restaurant-service-charge-posting-exceptions | 21/21 |
| restaurant-service-charge-returns | 27/27 |
| restaurant-service-charge-settings | 12/12 |
| restaurant-service-charge-settlement | **17/18** |
| BillSplitPanel.test.tsx | 38/38 |
| offline-local.test.ts | 2/2 |
| offline-queue.test.ts | 5/5 |

| Five-file preimage | Delta to preserve |
|---|---|
| `8eec4c39` · `src/lib/pos/offline/queue.ts` | Estimate/budget failure maps to `SERVICE_CHARGE_REMOVAL_NOT_SAVED` |
| `ffc95722` · `src/lib/pos/__tests__/offline-service-charge.test.ts` | Offline persistence failure |
| `a6af49d2` · `src/components/pos/__tests__/offline-service-charge.test.tsx` | Cashier feedback |
| `66001818` · `src/app/api/__tests__/service-charge-exceptions-report.pglite.test.ts` | AC-045 Kuwait midnight and branch isolation |
| `11d67dc3` · `src/app/api/__tests__/offline-service-charge.pglite.test.ts` | U04 legacy cash 10.000 vs 11.000 |

`u04Chain02` has content lineage `11d67dc3 → db978642 → ebd75ad3` in the manifest and `qa02-019-u04-type-12fb961cdffe462d/run.txt:33` (1 passed / 26 filtered). No separate formal signoff under that literal name. No 14-file union run. The older 655 tests in 48 files and 60 distinct English HTML invoices in the handoff prove neither current integration nor browser translation.

Untracked `scripts/qa/restaurant-019-supervisor.ts`, `src/lib/db/test-support/restaurant-019-verified-pool.ts`, `src/lib/db/__tests__/restaurant-019-supervisor.test.ts` and `restaurant-019-verified-pool.test.ts` have a reported 169/169 synthetic result only.

### 020 · Receipts supersede old pending notes

Local `specs/020-delivery-zones-hours/tasks.md` records T001–T050 and T096–T097 done (52/98). T051–T095 and T098 remain open (46). Local `verification.md` and associated `result.json` receipts cover Asia/Kuwait and UTC. Keep runs separate because cases overlap.

| Evidence | Result |
|---|---|
| Core | 10 suites, 448/448 |
| Dispatch integration | 9 suites, 136/136. Decision 182 passed 4/4 in 12/12 suite, superseding `restaurant-019-024-handoff-2026-12-22.md:31` |
| Offline AC-049 and split | 6 suites, 67/67 |
| Expanded exceptions | 2 suites, 66/66 |
| T088 | 178 Arabic and 178 English keys, zero key or placeholder differences, 84 localization tests |
| T090 | Single worker, 100 zones and 365 exceptions. p95 575.553 ms (87/100) then 119.936 ms then 180.279 ms (100/100 below 500 ms) |
| T092 | Migration 5/5, history 47/47, FK 3/3, deletion 1/1, branch isolation 2/2, populated deletion 1/1 (conditional trigger-disabled fallback allowed, executed branch unverified), offline 4/4, catalogue 8/8, branch checks 29/29, hours 9/9, quantities 6/6. Incomplete calendar rejected with `23514` |

The historical 020 populated deletion pass (1/1) allowed a conditional fallback. Only after `tenant_usage_tenant_id_fkey` failure and verified rollback could the test retry with `track_storage` disabled on `tenant_usage` alone. The executed branch remains unverified unless a run-specific receipt establishes it. See `1eb3a722:specs/020-delivery-zones-hours/verification.md:84,89` and `1eb3a722:src/lib/billing/__tests__/delete-tenant-restaurant-delivery.pglite.test.ts:308-319`. Credit delivery dependencies only. Repeat populated deletion with triggers intact, reconcile storage against recount and verify the other tenant is unchanged. If blocked, track a separate blocker with owner and evidence and leave this gate open.

### 021 · Local work beyond 0/102 ticks

`fa0bf410` covers schema, migration and contracts. `1abc0cde` covers T019/T031 authority, `f7c2f8fe` T022/T031 membership and `9f380453` Phase 3 device management and pairing. The delegated PM decisions of 2026-12-20 (021 O1–O3, decisions 08–10) survive in the uncommitted files `F:/Dev/Worktrees/POSPAY_NEW/resto-021-impl/specs/021-customer-display/spec.md:52-60` and `analyze.md:682-758` in that directory. Both `pospay/main` at `4cdfd341` and committed `9f380453` still show pending labels. Capture both Git blob hashes before transfer and verify them on receipt in T051. 

Raw working-file Git blob IDs observed read-only on 2026-12-23 were `4ea7187cce2967941773cfbf47b11c5b3259a950` for `spec.md` and `75888ce5a61ce240876cd9081adddc8a78476f64` for `analyze.md` (no filters). Recompute both in T051 before transferring the uncommitted record. Investigate any drift before relying on these decisions.

T019/T022 revocation already exists at permission and hook layers. See `authority.pglite.test.ts:178–229`, `customer-display-access.test.tsx:200–203,260–315`, `effective/route.ts:40–60`, `restaurant-order-type-access.ts:102–107` and `useCustomerDisplayAccess.ts:29–38`. Re-execute and extend through pickup. Recover activation, `projection.ts:29–88`, strict number identity, `evidence.ts`, `snapshot.ts` and its route, `tenant-context.ts:283–304`, `scope-coverage.ts`, `pos/page.tsx:3277–3284,4554–4559`, middleware, root layout, service worker and `GuestBoard.tsx`.

### 022 · Local work beyond 0/126 ticks

Preserve T030 `groupDestinations` in `src/lib/pos/kitchen-routing.ts:54–67,91–127`, called in `restaurant-kitchen.ts:209–216` and covered in `kitchen-routing.test.ts:156–375`. Recover T031–T033 tests, T035–T037 routing and T039 `sentToStations` / `fallbackToGeneral`. External 53/53 and 66/66 claims have no saved repository receipt. Static US2 inventory is 54 (16+8+8+4+18). Count actual execution separately.

## C. Open work and proof boundaries

| Track | Evidence and remaining action |
|---|---|
| 0 · core | `src/lib/pos/__tests__/order-to-kitchen-concurrency.pg.test.ts:78–121,213–379` has 14 cases. `specs/002-order-to-kitchen-integrity/implementation-evidence.md:194` records 11/11 twice in UTC on an older PG18 target. No current run. `008/tasks.md:115–123` T013 needs static landing and cookie isolation proof against `src/app/layout.tsx:106–113`. `e2e/tests/ui-workflows/09-order-to-kitchen.spec.ts:56,164` requires 2000 ms on a production build. English 390 once needed 5000 ms in dev. Both 820 px cases simulate loss at line 102 and cannot prove connected timing. |
| 0 · product | `src/lib/db/schema.ts:1159–1170`, `0024_pos_profiles_enhanced.sql:98–107` and `0088_add_tenant_id_child_tables.sql` lack profile/method uniqueness. 034 preserves #349 (POS React keys) with read-only inventory and audit only. OD-4 sets privacy sequencing. **Kitchen exposes modifier price 0.250 on main** at `src/lib/pos/restaurant-kitchen.ts:108,245,339`. Require safe projections on every output. |
| 0 · physical and journey | `004/tasks.md:157,201–205` needs physical device and printer samples. `009/tasks.md:255` needs final matrix. `5.x-full-journey-all-roles.md:205` excludes offline snapshot, actual shift close and manager resplit. P3 applies only to the desktop 1440 px (`xl`) touch-target relaxation. Both Arabic and English 1440 px cells remain mandatory for layout, functionality and timing. See `touch-target.ts:14`, `POSPaymentModal.tsx:752,1166,1179`, `CartPanel.tsx:766,799`. |
| 1 · 019 | `restaurant-service-charge-settlement.pglite.test.ts:181–188,298–320` and `kitchen-settlement.ts:75–81` isolate a likely timestamp mismatch. No saved PM_DIAG. Verify OD-1 in both zones, add negative linked commission case (manifest lines 697–703), reconcile #402 (179), verify patch and union. T070 seven races, T072 0/64 accepted (fixture skip at `restaurant-service-charge.spec.ts:50`). T071/T073–T075, third review, integration delta and #393 (019) update remain. |
| 2 · 020 | T093 lacks independent area, route parity, post-cutoff dispatch/completion and legacy samples. See [proof design](research.md) for all 17 criteria including PG18, real upgrade, participants and browser. Reconcile shared money and return paths before T094/T095. |
| 3 · 021 | T042 `OrderDetailDrawer.tsx:579` uses loose `documents.ts:6–8`. T048–T051 `snapshot.ts:73–85` sorts by submission and emits empty announcements. T052–T064 lack pickup, coverage writer and KDS convergence. T070–T072/T080 require returns, replacement and offline evidence including `021/plan.md:352`. Full type check and review outstanding. |
| 4 · 022 | Block enablement immediately. `foundation.md:18` conflicts with `KitchenStationSettings.tsx:159–160` and `kitchen-stations.ts:128–136,209`. T040 failures at `kitchen-stations-board.pglite.test.ts:312–314,344–349,560,668–671,741,784–816,833–854,1051–1063,1133–1181` require all fixes in [research](research.md). T034, T038, four handler registrations, US7 settlement, rollback, print and offline evidence remain. |
| 5 · 023 | 112/112 open. Implement manual platform entry, four tables, four new route files, nine UI components and report page. Preserve 019–022 boundaries, current timestamp, return keys, CartPanel version and branch manifest. |
| 6 · 024 | 127/127 open. Implement ten tables, seven public operations, ten staff route files, guest pages, five staff components and two hooks. Separate QR and display identity. Dispatch only approved lines. Preserve service, routing lock and return keys. |
| 7 · integrated | 66 exact paths shared by 019/020, 75 across the four local trees, 130 including planned references for 023/024. These are overlapping inventories. Assign one writer per path using [the reconciliation matrix](plan.md). Regenerate cumulative snapshots and increasing timestamps. Close eight role perspectives, six journeys, eight locale/width pairs, three handoffs, 21 existing journeys and six missing station records. |

Each unmerged station still requires its applicable acceptance matrix, four gates, independent review, debate, bot and PM-controlled merge. A prior receipt never approves a changed head.
