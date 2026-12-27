# Reservations and transaction boundaries

## Current candidate · 6613847d

The [path manifest](../execution/01-BASELINE-SYNC/manifest.json) supersedes the earlier draft and slot observations below for this candidate. PR #503 (018-2S), PR #506 (018-2T), PR #502 (022-5A), PR #517 (022-5B), PR #504 (023-1), PR #505 (account executive) and PR #524 (account settings) have selected product changes here. Journal 0192 is committed, never reusable. No inference about live databases. Check prospective slots afresh. Carry G3, GUARD_034, overlap fences and prior review limits forward. Obtain PM acknowledgement before any new writer.

Historical record follows. Do not follow its slot instructions.

## Historical public observations · 2026-12-27

[PR #503 (018-2S)](https://github.com/lolotam/POSPAY_NEW/pull/503) and [PR #502 (022-5A)](https://github.com/lolotam/POSPAY_NEW/pull/502) were merged on `main` at the comparison with `1209ff84b5bc75c3570ff6a59cc9da0ba9d9c439`. The `master` product evidence remains pinned to `b4dd35bf`. Reconcile before writing. Do not duplicate or claim local acceptance of the remote work. [PR #504 (023-1)](https://github.com/lolotam/POSPAY_NEW/pull/504) had an earlier failing observation. At the later read of `1c8aeb226b62272708b8fb8fcca16f01a3de23e5` it was still a draft with ten green checks. This does not authorize merge, extend the review limit or release a migration. Retain the 0192 reservation and round limit. No active checkout ownership has been inferred. The earlier records below are historical.


[Project](../PROJECT.md) · [Ownership records](PROJECT-STATUS.json) · [Sequence](../ROADMAP.md)

The management snapshot is historical. Zero live grants confirmed in this phase. Protect these overlaps until the authorized manager obtains an exact published head, owner acknowledgement, remaining scope and review history. Never inspect another worktree to infer abandonment. Record a new handover rather than overwriting history.

| Report|Package and branch|Task IDs|Expected overlap and exit |
|---|---|---|---|
| 018-2S | REV · feat/018-slice-2s-concurrency-commissions | 018:T082, 018:T100, 018:T108 | src/lib/sales/loyalty-return.ts, src/lib/commissions/posting.ts and reversals.ts, src/lib/uom/__tests__/commissions.pglite.test.ts and checkout-concurrency.pg.test.ts · Collect committed delta and exact PG race result first. T100 is commission-only here. Hold the next sales schema adoption behind 023 coordination. |
| 022-5A | STATION · feat/022-kitchen-stations-s5a | 022:T104, 022:T105, 022:T107, 022:T108, 022:T110, 022:T111, 022:T112 | src/app/api/kitchen-orders/[id] and its print route, src/lib/print/documents.ts, src/lib/pos/offline/documents.ts, src/lib/print/device-print-state.ts, kitchen-stations-print, kitchen-station-documents, offline-station-print, kitchen-stations-offline-print and kitchen-stations-print-concurrency suites · Keep GUARD_034. Verify latest main after 2R, obtain review, real PG duplicate original claims and later 5B UI and physical evidence. |
| 023-1 | PLAT · feat/023-delivery-platforms-s1 | 023:T004, 023:T005, 023:T006, 023:T007, 023:T008, 023:T009, 023:T010, 023:T011, 023:T013 | drizzle/0192_restaurant_delivery_platforms.sql, ORM schema, replay and scope helpers, fixture and migration/isolation tests, delivery-platforms, restaurant and sales schemas. Expected areas only, no local diff inspected. · Retain branch and 0192 reservation. Obtain owner disposition before extra review. Reconcile the expected fixture population, immutable financial lines, platform marker consistency and explicit null input handling. T029 remains a later intake condition. |

T100 is reported commission-only. Quarantine the whole row until separated. The earlier reservation was superseded by committed 0192. Preserve 0188/0189 and every applied migration. PLAT needs owner disposition after three shared rounds. Preserve G3 and GUARD_034. Confirm exact task, writer, SQL and acceptance boundaries in the receiving record.

## Exclusive resources

The [machine map](execution/reservations.json) includes eleven canonical shared boundaries plus validation schemas. Derive canonical paths from the approved worktree, reject symlink escapes, alternate streams and ambiguous aliases before granting. Compare normalized paths and ancestor prefixes plus semantic transaction keys. Require one holder per overlapping resource even for separate files in a shared transaction.

| Lock domain|Affected packages|Coordination contract |
|---|---|---|
| Sales commit | SALE, RET, CHECK, REV, PAY, GL, CREDIT, LOY, STATION, SPLIT, PLAT | One integrator. Keep idempotency, shift, line locks, consumption, payment and GL in transaction order. Do not overlap 2S follow-up with platform schema changes. |
| POS shell | POS, UNIT, SPLIT, KDS, DEL, PRINT, OFF | One shell writer. Isolate selectors, cart identity, replay and printing behind agreed props. Retest stale carts. |
| DDL and journal | LEDGER, BATCH, FIFO, PROD, QR, PLAT, VAR, CREDIT | PM assigns numbers. One maintainer at a time generates and checks successors, snapshots, test replay and RLS. Never renumber an applied migration. |
| Finance | GL, MONEY, PAY, RET, REV, COMM, PAYROLL, DEP | Single voucher and tender contract. Compare currency scale, persisted COGS, balanced rollback and one reversal per source. |
| Stock and holds | LEDGER, UNIT, CHECK, HOLD, BUY, BATCH, FIFO, WASTE, PROD, VAR | Serialize position and lock-order changes, preserve source line and historic factor. Inventory ingress and unwind use the same posting contract. G3 disposition first for holds. |
| Customer exposure | CREDIT, CUS, PAY, OFF, SALE, DEAL | Keep one owner for ordinary and device credit, shared customer locks and final allowance races. |
| Identity | ID, ACC, ACL, BR, SEC, HR, FILE | Application versus bypass context is shared. Test revoked role, wrong branch and cross-tenant negative cases together. |
| Kitchen | REST, QR, PLAT, STATION, KDS, PRINT, DISPLAY, DEL | Lock station identity at handoff, retraction and print. Coordinate T029 platform marker before intake. Keep enable guard until signed. |
| Offline commit | OFF, UOFF, HAND, STATION, CREDIT | Version payloads once. Coordinate client store, replay, reconciliation and device claim writers. |
| Presentation | LANG, PRINT, CAT, UNIT, QR, HR, POS | Split by namespace and feature. One component contract steward. Preserve both locales and placeholders. |
| Operations | WORK, OPS, PERF, PROV | One release custodian. Separate PR verification, migration, production start and restore authority. |

Validation schemas need joint consumer, API and offline compatibility checks. Serialize translation namespace changes and shared component contracts. Non-overlapping local changes and independent test design may proceed after grant. The PM alone sequences schema, journal, snapshot and replay support as one resource, including fresh and upgrade evidence. Retain [business lock order](../pospay/LOCK_ORDER.md) separately from management leases.

Preload reported freezes, then acquire the task, file set, semantic keys and any authorized migration reservation in one serialized operation. Include cross-package conflicts from [dependencies](../ROADMAP.md). Stop on conflict, preserve unpublished work, collect receipts and either narrow scope or wait. An expired lease fences the writer. Preserve the integration reservation through review, repair and retest until verified disposition. Reconcile changes before any release or takeover.


The ledger fields activeWork, sharedBoundaries, dependencies and migrationRegister contain exact source paths, previous evidence, PM holds and reported owners. The local fixture has no authority to grant these resources. Keep 018:T067, 018:T069 and 035:T030 under G3. No retry, alternate session or activation. No fourth shared round for 023 without owner approval.


Prospective namespace `src/lib/pos/delivery-platforms/` remains fenced for 023-1 even though absent at this revision. A missing directory does not release ownership.

## Cross-station conflicts found during review

| Source | Coordination rule | Evidence before handoff |
|---|---|---|
| 002 → 004 T001, 006 T001, 009 T002–003 | Verify the actual merged restaurant writer and its payment prerequisites. Keep design parallel to evidence collection. | Exact accepted predecessor and scoped regression, including tenders and tip recovery where applicable. |
| 023 and 024 → 034 T092–148 | Reconcile the source delta through a single authorized writer. Historical slots 0189/0190 in 034 do not allocate a migration. Respect 0192. | PM allocation and predecessor, feature-specific RLS, separate delivery and integration receipts. |
| 024 T050, 034 T120 and 034 T122 | Reserve `src/app/api/__tests__/qr-acceptance.pg.test.ts` once. 024 T049 uses PGlite. 024 T120 and T122 are different tasks. | Exercise both lock winners, held-line preservation, rollback and turnover on an approved isolated database. |
| 022 → 034 T070/T090 | Maintain activation protection at service, PUT and UI. | T040 and every US7 T075–T084 signed on the candidate. Default-off and permission checks survive any later authorized release. |
| 031 → 035 T100/T101 | Check 0188 history, final Neon 1 parity before dependent writes, and joint evidence afterwards. Never recreate applied history. | Keep Neon 2 fail-closed and Neon 5 separately tracked under T102. |
| 025 → 028 → 029/030 | Finish all-writer inventory, physical posting and diagnostics before the cutover. Verify actual 019 lineKind separately from migration numbering. | Existing owner choices, required artifact refresh, preflight and drain. Do not release partial writer coverage. |

## Local trial restrictions

018:T125 and 018:T126 need a split, restaurant and sales writer review even when classified as offline investigation. Additional conservative local fences are not file edit grants. Expand every actual touched path and check current ownership before admission. CAT-DELIVER must include the items route and affected consumer in addition to Presentation. Seed worktrees carry no active claims. Recheck remote revision, PM confirmation and migration journal before releasing any historical hold.
