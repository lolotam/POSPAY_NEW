# 035 integration evidence for T001, T003 and T007

This records the verified integration baseline and the offline sale-line contract. T003 still needs separate isolation evidence. No migration, freeze change or permission to run a held job is implied.

**Verification basis.** Exact object `e1abd34786ca892b4fe01c203f71247f6c9cd7bb` — current tip of `pospay/main`, commit subject `docs(024): align QR ordering with billing and kitchen locks (T001-T003) (#522)`, author `lolotam`, dated `Sun Dec 27 08:23:11 2026 +0300`, tree `0915f68e6c58f191be8f1bdab18ee404551d90eb`. The integration branch `T3-CODE/035-inventory-integration-evidence` starts from this tree.

**Scope.** Serves exactly:

- 035 `T001` — branch, baseline, predecessor snapshot and current queue.
- 035 `T003` — 018 `T051` isolation approval status and PM70 accounting/payments ownership.
- 035 `T007` — actual 019 `service_charge` / `lineKind` dependency evidence and offline-sales alignment.

Nothing else in `specs/` or `docs/` was modified.

---

## 1. Branch, baseline, predecessor and queue — serves 035 T001

### 1.1 Current predecessor (verified)

- `pospay/main` tip == `e1abd34786ca892b4fe01c203f71247f6c9cd7bb` == merge of PR **#522** ("docs(024): align QR ordering with billing and kitchen locks (T001-T003)").
- `specs/024-qr-menu-table-ordering/tasks.md` at `e1abd34`: `T001`, `T002`, `T003` are `[x]` with the evidence line `[T001–T003 evidence](integration-boundaries.md)` — "Reviewed at `7910d5f23`"; `T004` and `T005` remain `[ ]` open. The file's Migration row still reads "Pending PM allocation. `NNNN` below is a placeholder only." and the evidence line states "No migration has been allocated to QR." The evidence file `specs/024-qr-menu-table-ordering/integration-boundaries.md` exists at `e1abd34`.
- Conclusion: the delivery slot directly after #522 starts from a docs-only predecessor; station 024 holds no migration and open items `T004`/`T005`.

### 1.2 Three baselines must not be conflated (verified)

| Baseline | Commit | Migration tail | Recorded in |
| --- | --- | --- | --- |
| Spec/research baseline | `3240a520d1e4f49aa162dc0e0d44f7029d4f14a6` | idx 184, tag `0184_uom_legacy_lines_unguarded`, when `1797671665395`; snapshot id `5b0c1f90-0190-4c3e-9a1e-a1b2c3d4e5f6`, prevId `a29011b3-89eb-492a-b38d-9820b7f1d5b6` | `specs/035-inventory-phase6-e2e-closure/research.md:7` |
| 2026-12-26 reconciliation baseline | `17d4ad85e88d4db719d7efa42810223af29a4036` | 190 contiguous migrations `0000..0189` | `specs/035-inventory-phase6-e2e-closure/tasks.md` Status header |
| Current head | `e1abd34786ca892b4fe01c203f71247f6c9cd7bb` | 193 contiguous migrations `0000..0192` (see 1.3) | `drizzle/meta/_journal.json` at `e1abd34` |

### 1.3 Migration journal and chain at `e1abd34` (verified)

`drizzle/meta/_journal.json` tail entries:

- idx 189 — `0189_lock_tenant_usage_for_gl` (when `1798155600000`)
- idx 190 — `0190_restaurant_customer_display` (when `1798155660000`)
- idx 191 — `0191_kitchen_stations` (when `1798155720000`)
- idx 192 — `0192_restaurant_delivery_platforms` (when `1798155780000`)

Corresponding SQL files exist under `drizzle/`: `0184_uom_legacy_lines_unguarded.sql`, `0185_restaurant_service_charge.sql`, `0186_salon_payroll.sql`, `0187_restaurant_delivery_zones_hours.sql`, `0188_customer_credit_tags_block.sql`, `0189_lock_tenant_usage_for_gl.sql`, `0190_restaurant_customer_display.sql`, `0191_kitchen_stations.sql`, `0192_restaurant_delivery_platforms.sql` (plus earlier `0178_service_appointments.sql`, `0182_service_deposits.sql`).

**Migration identity.** [PR #447 (021-S1)](https://github.com/lolotam/POSPAY_NEW/pull/447) merged as `ed8f167c15474778f8afb196914220820a8f93e2`. The file `drizzle/0190_restaurant_customer_display.sql` has blob `0e54b054d0bd7e7ce6cf7c26548d4506456cf9c7` at the reviewed head `1026fd757`, the squash commit and `e1abd3478`. The earlier pending designation is obsolete.

### 1.4 Queue and allocation facts (verified, no new allocation made here)

- Merge order contract: strict inventory order **6.1-B → 6.2 → 6.3 → 6.4 → 6.5 → 6.6 → 6.7**, with 6.8/031 already holding merged `0188_customer_credit_tags_block.sql` (`contracts/merge-and-migration-sequence.md`, "Dependency and delivery order" table).
- Conditional priority "019 then 032" (same contract) is already consumed in the landed chain: `0185_restaurant_service_charge.sql` (station 019) precedes `0186_salon_payroll.sql` (station 032). No provisional customer number remains on `main`: research.md:153 required retiring `0185_customer_credit_tags_block.sql` / `0185_snapshot.json`, and the landed `0188_customer_credit_tags_block.sql` (PR #413) is the delivered 031 foundation.
- **No migration slot is taken or reserved by this documentation delivery.** The next contiguous idx at `e1abd34` would be 193; it is unassigned, and per the allocation protocol only the PM assigns numbers after inspecting the journal tail immediately before assignment. This delivery also does not preassign inventory numbers for 035's later stations (`NNNN_stock_ledger.sql` … remain placeholders).
- Migration ledger `docs/pospay/handoff/BRANCHES-AND-MIGRATIONS.md` at `e1abd34` is dated "As of 2026-12-21" with source `main` at `073217ebf7630c732bbaa5e9e97dcef200610f1c` — it predates #435, #522 and the 0190–0192 tail. `git grep` for `0190|#447|0189|#522|e1abd34` in that file returns no matches. The ledger is **stale relative to `e1abd34`**; updating it is 035 T230 (`[ ]` open), not this document's task.

---

## 2. 018 T051 status and PM70 ownership — serves 035 T003

### 2.1 018 T051 status (verified; caveat open)

- Source state at `e1abd34`: `specs/018-units-of-measure/tasks.md:168` — 018 T051 is `[ ]` **partial**: `src/lib/uom/__tests__/receipt-concurrency.pg.test.ts` authored in PR #418 (`407cbfc51`) and passed QA `JOB #38` (PG `18.7`, `pospay/main @ 6d9d6c60d`: `1/1 PASS`, `0` deadlocks, `24`/`144`/`240` pcs, `6.000`/`36.000`/`60.000 KWD`, `TEARDOWN_OK=True`), "but uses `Promise.all` without deterministic barriers (`plan.md §9.5`) or direct `pg_blocking_pids` lock-wait observation (`specs/035-inventory-phase6-e2e-closure/contracts/verification-review-and-qa-gates.md:21`). Tracked under `035 T025`." The same receipt is recorded at `specs/018-units-of-measure/tasks.md:21` and in the 035 `tasks.md` "Live PostgreSQL 18.7 QA receipts" block (`JOB #38`).
- 035 `T025` (which holds adoption of the candidate) is `[ ]` partial with exactly this caveat. 035 `T003` is `[ ]` with the recorded partial note: "018 T051 passed QA JOB #38 (1/1 PASS, 0 deadlocks) and PM70 closed in PR #435 (17d4ad85e) + QA JOB #41; T051 pg_blocking_pids / deterministic barrier observation caveat remains open" (`specs/035-inventory-phase6-e2e-closure/tasks.md:63`).
- Owner authorization gate (verified): `contracts/verification-review-and-qa-gates.md`, "K2 concurrency" — "Require explicit 018 T051 owner authorization before provisioning its container or evaluating its candidate in isolation," with controlled barriers, observed lock wait and independent final reads required. This authorization is **not recorded as granted** anywhere found at `e1abd34`; it remains an unresolved gate (035 spec.md "Owner Decision Gates & External Blockers" row "018 T051": "Owner authorization to prove competing receipts and invoices are handled safely on an isolated throwaway local database before accepting the correction").

### 2.2 PM70 accounting/payments ownership (verified)

- Ownership rule: `specs/035-inventory-phase6-e2e-closure/contracts/shared-surface-coordination.md:50` — "PM70 belongs to accounting/payments. Trace `src/app/api/sales-orders/[id]/create-invoice/route.ts` into `src/lib/accounting/post-if-enabled.ts`, `src/lib/accounting/auto-post.ts`, `src/lib/accounting/gl.ts` and the void path. Establish the missing original posting before evaluating reversal. Require exactly one enabled posting and one inverse, at most one original in every mode." The same ownership is stated at `spec.md:241`, `analysis.md:493`, and the intake item at `quickstart.md:9`.
- Resolution evidence: 035 `T047` is `[x]` verified — "PR #435 (`17d4ad85e`, `Slice 2D` / `PM70`) + QA `JOB #41` (PG `18.7`, `190` migrations `0000..0189`, `6/6` suites `46/46 PASS`, `sales-order-invoice-gl.pglite.test.ts` `14/14`, `0` unexpected deadlocks, `TEARDOWN_OK=True`)" (`specs/035-inventory-phase6-e2e-closure/tasks.md:127`, station list at line 18).
- Recorded doc tension (unknown, not a new gate): `plan.md:48` still reads "PM70 remains blocked" and the `plan.md:125` risk row still lists "018 T051 / PM70 | Missing isolated proof or original posting", while `T047` is verified closed and `analysis.md:339` says "PM70 remains open" in the same analysis pass that marks the money row PASS. These are stale plan/analysis wordings written against earlier baselines; reconciling them belongs to the 035 analysis refresh (T001/T009 scope), not to this document. No PM70 work is authorized or described here beyond the recorded ownership rule.

---

## 3. Actual 019 `service_charge` / `lineKind` vs offline sales — serves 035 T007

### 3.1 What landed (verified at `e1abd34`)

- **Discriminator.** `src/lib/db/schema.ts:2949` — `sale_items.lineKind` varchar(40), nullable. Constraints: `:2985` `sale_items_line_kind_check` (`line_kind IS NULL OR line_kind IN ('goods','service_charge')`); `:2987` `sale_items_service_line_check` (a `service_charge` line must have `item_id` NULL, zero discount/tax, no serials, no restaurant modifiers/bill-part linkage); `:2988` partial unique index `sale_items_service_line_once` — at most one `service_charge` line per `(tenant_id, sale_id)`. GL side: `src/lib/db/schema.ts:8254` `gl_entries.lineKind`, `:8269`–`:8270` checks (single-sided positive, `voucher_type IN ('sale','refund','journal_entry')`).
- **Tenant policy.** `src/lib/db/schema.ts:323`–`:326` — `service_charge_enabled`, `service_charge_rate_bps`, `service_charge_revision`, `service_charge_updated_at` on `tenants`; checks `:366`–`:367` (enabled ⟺ rate 1–10000 bps; revision ≥ 0).
- **Line builders.** `src/lib/sales/service-charge-line.ts:56` builds the positive stored `service_charge` line; `:89` the negative linked-return line; `:28` the `goods` fallback for return evidence. Constant `SERVICE_CHARGE_LINE_KIND = 'service_charge'` at `src/lib/sales/service-charge-return.ts:31`, matcher at `:84`.
- **GL rules.** `src/lib/accounting/gl.ts:36`–`:39` (typed entry contract), `:506`–`:526` (Station 5.2: single positive side; `service_charge` refused outside sale/refund/journal vouchers), original-posting finder `:840`/`:891`; separate posting of service vs goods revenue in `src/lib/accounting/auto-post.ts:363`, `:669`, `:846`.
- **Migration identity — 0184 is NOT 019.** `drizzle/0184_uom_legacy_lines_unguarded.sql` belongs to 018/6.1-B (`contracts/merge-and-migration-sequence.md:11` "Reuse 0183 and 0184"; `research.md:7`, `research.md:44` "0184 is UOM. No lineKind at baseline."). Station 019's landed migration is `drizzle/0185_restaurant_service_charge.sql`; `specs/019-service-charge/spec.md:43` records the original PM assignment of `0184` as superseded, and `specs/019-service-charge/spec.md:44` / `analyze.md:63` record PM decision I01: station 019 owns the generic persisted `lineKind` on sale and GL lines with initial values `'goods' | 'service_charge'`, later extended by inventory station 028. **That extension has not landed:** the check constraints at `schema.ts:2985` / `:8269` still admit only `'goods' | 'service_charge'`; no `cogs_rounding_settlement` value exists at `e1abd34` — 035 US6 planning must not assume it. Any reference treating 0184 as 019 is rejected by the sources above (035 `T007` wording).

### 3.2 Concrete dependency vs offline sales (verified)

- **Offline snapshot.** `src/lib/pos/offline/snapshot.ts:67`–`:68` and `:167`–`:171` capture the tenant service-charge policy (`serviceChargeEnabled`, `serviceChargeRateBps`, `serviceChargeRevision`) into the offline snapshot via `buildOfflineServicePolicy` — offline devices price service from the same 019 policy columns.
- **Offline pricing.** `src/lib/pos/offline/pricing.ts:74` reads the tenant policy fields for offline price computation.
- **Offline replay/removal.** `src/lib/pos/offline/replay.ts:93`–`:97` carries `serviceCharge` evidence (`removalId`, `percentage`, `base`, `amount`) for the `service.remove` operation on confirmed replays; `src/lib/pos/offline/late.ts:125` propagates `serviceCharge` in late-sync results.
- **Offline test receipts (existing, not to be re-implemented).** `src/app/api/__tests__/offline-service-charge.pglite.test.ts` — policy seeding `:32`, service-line assertions `:402`/`:527`/`:663`/`:916`, zero-service takeaway offline cash `:561`, removal audit events `:202`/`:689`/`:1014`; `offline-service-removal.pglite.test.ts` (`:37`, `:48`, `:661`, `:673`), `offline-service-removal-conflicts.pglite.test.ts` (`:28`, `:233`), `offline-service-removal-recovery.pglite.test.ts` (`:24`, `:244`); matrix `restaurant-service-charge-offline-matrix.pglite.test.ts:1082`–`:1090` (sale-line vs GL-line sums per tenant).
- **Cart identity.** `src/lib/uom/sale.ts:731` — `saleCartLineIdentity` includes the normalized `lineKind`, so `goods` vs `service_charge` lines are distinct merge identities in the UOM sale path (relevant to offline replay identity).
- **006 alignment boundary.** `specs/006-offline-pos/spec.md:444` lists "Station 5.2 — Service charges and changes to tip or discount policy" as a boundary of 006, and `specs/006-offline-pos/tasks.md:721` states no 006 work implements new service-charge policy. Alignment therefore means: offline behavior consumes the **landed 019** policy and evidence chain above; 006 contributes no competing service-charge definition. No 006 conflict was found at `e1abd34`.

### 3.3 Exclusion surface downstream of `lineKind` (verified; prevents double counting in 035 planning)

`service_charge` lines are excluded from merchandise/quantity/valuation paths at: commissions (`src/app/api/commissions/calculate/route.ts:223`, `:255`), reports (`src/lib/reports/business-specific.ts:260`–`:261`, `src/lib/reports/inventory.ts:302`–`:303`, `src/lib/reports/sales-by-staff.ts:197`–`:198`, `src/lib/reports/sales.ts:519`, `src/app/api/reports/food-cost-analysis/route.ts:84`), returns (`src/lib/pos/return-sources.ts:442`, `:622`; `src/lib/sales/return-amount.ts:182`, `:257`; `src/lib/uom/returns.ts:1876`, `:1999`, `:2231`; `src/lib/sales/split-return.ts:66`), receipts (`src/lib/print/saved-receipt.ts:148`, `src/components/print/templates/ReceiptTemplate.tsx:97`), audit (`src/lib/audit/sale-audit.ts:47`, `:59`), workspace metrics (`src/lib/workspace/metrics.ts:477`–`:478`), and kitchen preparation (AC-102: `src/lib/restaurant/customer-display/__tests__/returns.pglite.test.ts:887`). 019 FR-021/FR-049 (`specs/019-service-charge/spec.md:285`, `:350`) bind commercial entitlement to the **original stored `service_charge` sale line**, never to GL evidence.

### 3.4 Two distinct `lineKind` vocabularies (recorded to prevent cross-domain misreading)

A second, unrelated `lineKind` exists on POS cart-identity objects with values like `'standard'` / `'combo'` / `'item'` (`src/lib/pos/cart-quantity.ts:353`, `:494`; `src/lib/pos/__tests__/cart-quantity.test.ts:273`, `:297`; `src/lib/pos/__tests__/return-sources.test.ts:219`, `src/components/uom/__tests__/DocumentReturnModal.test.tsx:164`, `src/lib/uom/__tests__/sale.test.ts:157`). Only the sale_items / gl_entries `line_kind` (`'goods' | 'service_charge' | NULL`) is the station-019 discriminator. 035 evidence writing must keep the two apart.

---

## 4. Freezes and constraints preserved (verified)

- **018 T067 / T069 / Owner Gate G3.** `specs/018-units-of-measure/tasks.md:14` (status: "`T067` and `T069` FROZEN at Owner Gate `G3`"), `:27` ("zero retry, bypass, alternate session, parser activation, or structured hold rollout"), `:203` (T067 — `src/lib/uom/holds.ts` + `src/lib/validation/schemas/held-sales.ts` + `src/lib/held-sales/references.ts`, FROZEN), `:205` (T069 — `src/app/api/held-sales/route.ts` / `[id]/route.ts` persistence blocked while T067 frozen; structured hold persistence disabled), `:196` (T063 blocked by the same freeze). Mirrored in 035 `tasks.md`: `T002` `[x]` (intake only), `T028`/`T030` FROZEN rows, and the spec's gate table ("Frozen at `Rejected("approval request failed")`. No retry, bypass or new hold format."). This document performs no retry, no bypass, no parser activation, no structured hold work and proposes none.
- **No migration slot.** Section 1.4: nothing numbered, nothing reserved; next idx (193) left to the PM per the allocation protocol.

---

## 5. Unknowns and unresolved gates (consolidated)

1. **G3 freeze** — owner decision pending; 018 T067/T069 (and blocked T063) stay frozen. No release condition is known beyond "Owner decision required" (`spec.md` gate table).
2. **018 T051 owner authorization** for the isolated PG 18 container plus the deterministic-barrier / `pg_blocking_pids` observation caveat (`verification-review-and-qa-gates.md` K2; 035 T025) — not granted as of `e1abd34`.
3. **Migration ledger staleness** — `BRANCHES-AND-MIGRATIONS.md` frozen at 2026-12-21 / `073217eb`; update is 035 T230, open.
4. **PM70 plan/analysis wording drift** — `plan.md:48`/`:125` and `analysis.md:339` predate the verified `T047` resolution; reconciliation pending in the 035 analysis refresh, with no new work authorized.
5. **024 residuals** — `T004`/`T005` open; no QR migration allocated; 024 `T005` (PM allocation confirmation for `NNNN_qr_menu_table_ordering.sql`) is itself a PM queue decision that interacts with the same next-idx-193 question.
6. **028 `cogs_rounding_settlement` extension** — not landed; 035 US6 must not assume it (3.1).
7. **Final-head receipt gaps recorded in 035 tasks.md** (e.g. `T032`–`T034` "no explicit final-head recheck receipt", `T062` "no single final-head Phase 5 + post-T106 test run receipt on `17d4ad85e`") — quoted as recorded; nothing here re-runs or re-proves them.
