# Phase 0 research and recovery ledger

**As of 2026-12-23**. Stage 1 supplied the external worktree inventories, selected run results, private review findings and patch attestations. This design reads local Git objects and station documents only. Revalidate changing bytes before recovery. No external artifact is a delivery receipt.

## Baseline and authority

Branch `docs/inventory-phase6-e2e-specs` at `3240a520d1e4f49aa162dc0e0d44f7029d4f14a6` matches the recorded local `pospay/main`. The tail in `drizzle/meta/_journal.json` is idx 184, tag `0184_uom_legacy_lines_unguarded`, when 1797671665395. `drizzle/meta/0184_snapshot.json` has version 7, id `5b0c1f90-0190-4c3e-9a1e-a1b2c3d4e5f6`, prevId `a29011b3-89eb-492a-b38d-9820b7f1d5b6` equal to the 0183 snapshot id.

| Landed PR and slice | Merge | Evidence or protection |
| --- | --- | --- |
| #363 (018) | 6094b06a | Unit specification |
| #364 (025) | a72454c7 | Ledger specification |
| #366 (018/025) | d9d59a3b | Shared rounding contract |
| #367 (026) | e6e4c4c8 | Batches specification |
| #370 (027) | 19a0cb19 | Waste specification |
| #371 (028) | 0ab79817 | FIFO specification |
| #378 (030) | 0f1dbcfa | Variants specification |
| #379 (029) | 376c66c6 | Materials specification |
| #380 (031) | f0c571cf | Customer specification |
| #388 (6.1-A) | 03edf032 | 40 files, 0183_units_of_measure, units_of_measure and item_units at src/lib/db/schema.ts:2079,2097 and 11 production files in src/lib/uom/ |
| #389 (6.1-A) | 13bb9d0a | Legacy lines unguarded, 0184 |
| #396 (CI) | 84277333 | PGlite timestamps |
| #397 (handoff) | 5f8aea5b | Recovery documentation |
| #399 (CI) | 5478a35e | Layaway and deposit CI |
| #400 (122) | f5a675d7 | Direct purchase payment balance |
| #401 (178) | c6b29ef2 | Purchase unreconcile pending |
| #402 (179) | 3240a520 | Return idempotency |

At this baseline 6.2–6.7 have specifications and zero new station implementation. The eight task files have 0 checked and 545 unchecked. In order 018, 025–031 the task/phase counts are 159/14, 97/8, 71/11, 57/9, 33/5, 47/9, 47/8 and 34/9. The [execution ledger](tasks.md) partitions the IDs.

## Twelve documentation and evidence corrections

| ID | Stale inference | Controlling evidence and disposition |
| --- | --- | --- |
| 01 | Unchecked means absent | Verify 018 T001–T034 against the two landed changes before syncing evidence. |
| 02 | Recover four suites or 54 paths, sometimes 34/18 | Recover the 36/20 inventory below with zero staged. Preserve private files separately. |
| 03 | A tracked diff is sufficient | Two imported runtime files and fifteen test files are untracked. Verify bytes and dependency closure. |
| 04 | 018 T070 unrun | 3/3 selected with 18 skipped. 018 T071 still needs one integrated run. |
| 05 | 018 T072 lint only and 018 T073 unproved locally | 20/20 local layaway cohort. Creation, completion and same-hold resumption are distinct. |
| 06 | 32 plus 20 order cases | The 20 reservations are included in 32. |
| 07 | Physical void closes PM70 | Zero GL entries in one physical fixture do not prove the required original and reversal. |
| 08 | Prepared patches are executable proof | One lacks seven local dependencies. The other has compile evidence only and no authorized isolation proof. |
| 09 | Approximate customer drift of 25 FKs and 20 indexes | Exact 30 FKs, 14 indexes, 7 unique constraints, 11 generated columns and 44 missing CHECKs. Tax save and posting are lines 405 and 472. |
| 10 | 0184 supplies 019 and customer 0185 is available | 0184 is UOM. No lineKind at baseline. Retire provisional 0185. Verify 019 and 032 ordering. |
| 11 | 025 F01 still describes current 018 | Current shared contract resolves the text conflict. Require independent acceptance and integrated proof. |
| 12 | Old cash and purchase worktrees can be adopted wholesale | Current guarded flows supersede parts of both. Compare residual behavior only. |

## 6.1-B recovery manifest

`F:/Dev/Worktrees/POSPAY_NEW/inv-6-1-uom-b`, `inv/6.1-uom-b`, HEAD `f5305fc0350da3f4593c84d3a6482ab372628114`. Six ahead of merge-base `13bb9d0a`, 14 behind baseline. Preserve in order `102859bc` B1, `75650a4f` B1 review fixes, `a4bb784e` B2 start, `6d483cc8` transaction client and R33 fix, `ffc5128a` B2b, `f5305fc0` B2 review fixes. The following 56 paths are additional. The UOM test directory has 36 files total.

### Modified tests (7)

1. `src/__tests__/branch-writers-ratchet.test.ts`
2. `src/app/api/__tests__/branch-round1-fixes.pglite.test.ts`
3. `src/app/api/__tests__/branch-scope-cross-branch-writers.pglite.test.ts`
4. `src/app/api/__tests__/branch-stamps-stock.pglite.test.ts`
5. `src/app/api/__tests__/money-work-orders.pglite.test.ts`
6. `src/lib/uom/__tests__/legacy-compatibility.pglite.test.ts`
7. `src/lib/uom/__tests__/purchase-invoice.pglite.test.ts`

### Modified routes (21)

8. `src/app/api/insurance-estimates/[id]/route.ts`
9. `src/app/api/insurance-estimates/[id]/convert/route.ts`
10. `src/app/api/insurance-estimates/[id]/items/route.ts`
11. `src/app/api/items/route.ts`
12. `src/app/api/items/[id]/reservations/route.ts`
13. `src/app/api/layaways/route.ts`
14. `src/app/api/layaways/[id]/route.ts`
15. `src/app/api/layaways/[id]/complete/route.ts`
16. `src/app/api/purchase-orders/route.ts`
17. `src/app/api/purchase-orders/[id]/route.ts`
18. `src/app/api/purchase-orders/bulk-action/route.ts`
19. `src/app/api/purchases/route.ts`
20. `src/app/api/purchases/[id]/route.ts`
21. `src/app/api/sales-orders/route.ts`
22. `src/app/api/sales-orders/[id]/route.ts`
23. `src/app/api/sales-orders/[id]/create-invoice/route.ts`
24. `src/app/api/sales/[id]/route.ts`
25. `src/app/api/work-orders/route.ts`
26. `src/app/api/work-orders/[id]/route.ts`
27. `src/app/api/work-orders/[id]/invoice/route.ts`
28. `src/app/api/work-orders/[id]/parts/route.ts`

### Modified services and schemas (8)

29. `src/lib/sales/stock-reservations.ts`
30. `src/lib/uom/availability.ts`
31. `src/lib/uom/purchase-invoice.ts`
32. `src/lib/uom/purchase-stock.ts`
33. `src/lib/uom/purchase.ts`
34. `src/lib/uom/receiving.ts`
35. `src/lib/validation/schemas/layaways.ts`
36. `src/lib/validation/schemas/sales.ts`

### Untracked production (2)

37. `src/lib/uom/sales-order-reservations.ts`
38. `src/lib/uom/fulfilment.ts`

### Untracked test cohort (15)

39. `src/lib/uom/__tests__/availability.pglite.test.ts`
40. `src/lib/uom/__tests__/estimate-availability.pglite.test.ts`
41. `src/lib/uom/__tests__/estimate-item-availability.pglite.test.ts`
42. `src/lib/uom/__tests__/holds.pglite.test.ts`
43. `src/lib/uom/__tests__/layaways.pglite.test.ts`
44. `src/lib/uom/__tests__/purchase-commit-broadcast.pglite.test.ts`
45. `src/lib/uom/__tests__/sales-order-fulfilment.pglite.test.ts`
46. `src/lib/uom/__tests__/sales-order-invoice-void-plan.test.ts`
47. `src/lib/uom/__tests__/sales-order-invoice-void.pglite.test.ts`
48. `src/lib/uom/__tests__/sales-order-reservations.pglite.test.ts`
49. `src/lib/uom/__tests__/sales-orders.pglite.test.ts`
50. `src/lib/uom/__tests__/work-order-detail-availability.pglite.test.ts`
51. `src/lib/uom/__tests__/work-order-invoice.pglite.test.ts`
52. `src/lib/uom/__tests__/work-order-part-availability.pglite.test.ts`
53. `src/lib/uom/__tests__/work-order-reservations.pglite.test.ts`

### Private untracked review evidence only (3)

54. `.review/r33.txt`
55. `.review/rv-B1-neon.md`
56. `.review/rv-B2-neon.md`

Keep 54–56 outside any PR. Rounds 1 and 2 correspond to rv-B1-neon and rv-B2-neon and fixes 75650a4f and f5305fc0. Round 3/3, integration diff review and GitHub Codex remain pending.

Path 37 SHA-256 `B00A92AF04335C93B9E485C281B572DDF8F791350B4E12E5FB30C116A5B92778` (prefix B00A92AF) is imported directly by `src/lib/uom/fulfilment.ts:12`, `src/app/api/sales-orders/route.ts:24` and `src/app/api/sales-orders/[id]/route.ts:25`. Path 38 SHA-256 prefix `1210A3A7`. Record fresh full hashes for all authorized recovery bytes before transfer. Only the supplied prefixes or full digest are historical comparisons. Do not infer missing digests.

### Evidence limits

- 018 T067 remains frozen at `Rejected("approval request failed")`. No retry, bypass, alternate worker or activation. Owner decision only. 018 T068 5/5 selected, 16 skipped. 018 T070 3/3, 18 skipped. Decision 181 standard 30/26/4, serialized 15/14/1, second warehouse 40/27/13 and owner 70/53/17 in on-hand/reserved/available order.
- 018 T071 estimates and work orders have overlapping focused evidence including a pre-fix 386 passed / 37 failed. Never sum runs. Verify all affected handlers on one final integrated head.
- 018 T072/018 T073 20/20 locally. FR-044 separate sale on 30 stock and 24 held refuses 7 pcs for 2.450 KWD and accepts 6 for 2.100 KWD at 1.500 KWD cost leaving 24. FR-045 same-hold resumption still lacks full green unit proof. FR-046 AC-1 before completion has 2 × 24 = 48 pcs demand, 72 on hand, 0 reserved, 16.800 KWD total, 1.680 deposit and 15.120 remaining. FR-091 AC-3 separately covers a legacy four-base-unit layaway without metadata. 018 T073 keeps 24 after edit to 20, deducts 48 at 12.000 KWD leaving 24, refuses at 47.
- 018 T074–T076 32/32 = 20 reservation + 12 fulfilment. Guards 76/76 and broadcast 4/4 are separate. Compatibility 11/11 selected, four skipped for structured hold spoof, signed structured return, legacy recipe/waste and gram waste mapping. Preserve each gap.
- 018 T066/018 T110 physical `sales-order-invoice-void.pglite.test.ts` 1/1 restores 24 pcs / 7.800 KWD, explicitly expecting zero GL entries. Original `sales-orders.pglite.test.ts:582–586` AC-3 / PM70 requires before debit 8.400 / credit 0.000 / count 1, after debit 8.400 / credit 8.400 / count 2. `src/app/api/sales-orders/[id]/create-invoice/route.ts` lacks direct `postSaleToGL`. Accounting/payments must trace the original and inverse. Retain both assertions.
- 018 T077–T159 span phases 7–14. Preserve 018 T153's 434 functional acceptance criteria, 65 story scenarios, 18 success criteria and 62 rejection pairs, 018 T155's six concurrency files and 018 T156's two browser suites.

### Patch custody

| Stage 1 location | Decision | Rationale and rejected alternative |
| --- | --- | --- |
| `F:/Dev/Temp/pm04-t110-t066-patch-261223-0251-dfb3a5dd33519dc8/` | PREPARED_NOT_APPLIED, patch SHA-256 prefix 7F3898E7 | 5/5 SHA-256 match the observed live tree with mixed CRLF/LF. Byte identity does not establish a standalone patch. |
| `F:/Dev/Temp/pm04-t110-t066-deps-261223-0259-f4e92c4358d29be7/` | Preserve dependency report | 74 files scanned, seven extra dependencies listed below. Reject five-file-only recovery. |
| `F:/Dev/Temp/pm04-051-patch-20261223-0146-1/` | NOT_APPROVED_FOR_APPLY_BEFORE_ISOLATED_PG_TEST, prefix 408E5668 | Six extra local files beyond f5305fc0 require manifest verification. Candidate tsc exit 0 only. Live Promise.all lacks proof of lock interleaving. |

Runtime dependencies are `src/lib/validation/schemas/sales.ts`, `src/lib/uom/sales-order-reservations.ts`, `src/lib/uom/purchase.ts`, `src/lib/sales/stock-reservations.ts` and `src/lib/uom/availability.ts`. Tests also reach `src/app/api/sales-orders/route.ts` and `src/app/api/sales-orders/[id]/route.ts`.

018 T051 requires explicit owner approval for a throwaway local PostgreSQL 18 container due to cluster roles and grants. Observe `pg_stat_activity` and `pg_blocking_pids` before release. Require one last 24 pcs / 6.000 KWD and one `400 UOM_RECEIPT_OVER_QUANTITY`, one last 144 pcs / 36.000 KWD and one `400 UOM_INVOICE_OVER_QUANTITY`, final 240 pcs / 60.000 KWD. No patch applied here.

## 6.8 independent recovery

`F:/Dev/Worktrees/POSPAY_NEW/inv-6-8-customers-code`, `inv/6.8-customers-code`, HEAD `7b025bd89135c6e8b341aeb7c195c61c85c7a9a8`, one ahead of `0dac8e49`, eleven behind baseline. Only untracked path `.review/rv-68a-neon.md` stays private. The local Git object for provisional `drizzle/0185_customer_credit_tags_block.sql` supplies the [field inventory](data-model.md). Retire that name and `0185_snapshot.json` before numbering.

Three failed suites (schema-catalog, schema-indexes, schema-nullability), five failed and three passed out of eight. Missing 2 + 9 generated columns, 30 FKs and 14 standalone indexes + 7 uniqueness constraints. Both snapshots still show 327 CHECKs, missing the 44 added checks. All 25 defaults and 6 composite PKs match. 031 T001 remains open. Confirm D1–D3 provenance and owner decisions, then repeat /speckit-analyze.

### Neon REQUEST CHANGES at 7b025bd8

1. **BLOCKER** Align `src/lib/db/schema.ts:10646–10679`, SQL 27–149 and complete snapshot including all drift above. Verify all six new tables and extensions.
2. **HIGH** `src/app/api/vehicle-sales/route.ts:241–244` and `src/lib/validation/schemas/vehicles.ts:471–475` compare downPayment with applied money. Separate received, applied and excess. Verify bank transfer, posOpeningEntryId and settlementId.
3. **HIGH** Vehicle route 221–238 and `src/lib/idempotency/server.ts:44–50` require UUID key, `409 CUSTOMER_REQUEST_CONFLICT` and `Cache-Control: private, no-store`.
4. **HIGH** Vehicle route 245–280 and 354–376 resolve and authorize branch before vehicle lock and verify again under lock.
5. **HIGH** `src/app/api/customers/route.ts:101–102`, `src/app/api/customers/[id]/route.ts:76–77` and `src/components/modals/CustomerFormModal.tsx:228` remove creditLimit including null from generic writes and deliver the policy surface together.
6. **MEDIUM** Vehicle route saves taxBreakdown at 405 and invokes postSaleToGL at 472 within 470–479. Pass the breakdown and surface glRefusal before generic 500.
7. **MEDIUM** `src/lib/validation/schemas/customers.ts:77–90`, `src/lib/customers/policy.ts:30–41`, `src/app/api/import/execute/route.ts:158–161` and `src/app/api/import/preview/route.ts:171–174` unify errorResponse, issue.code, translations, no-store, CREDIT_REASON_REQUIRED and INVALID_CUSTOMER_POLICY.
8. **MEDIUM** Replace synthetic SQL races in `src/lib/customers/__tests__/capacity.pg.test.ts` with real HTTP handlers. Prove AC-03c/d, AC-04d/e, AC-07c, AC-09c, vehicle key conflict, full/credit_only invoices, HTTP policy rejection, NFC/casefold collisions, currency/status constraints, block/display_reason coupling, offline receipt RLS and deletion order.
9. **LOW** Pin `search_path = public, pg_temp` on SQL functions (117–134 and related definitions). Remove duplicate auth at vehicle-sales:202 and work-orders/[id]/invoice:47.

After candidate checks and PM allocation, reverify final Neon 1 parity. Close Neon 5 with the dedicated policy surface in 035 T102. Retain 031 T011–T034 and the later combined checkpoint. Do not infer completion from branch presence.

## Other branches and dependencies

- `lay-cash` at 31720681, two ahead of f15414a5, 855 behind baseline. 45 paths = 27 modified, 2 deleted, 16 untracked. Reject wholesale port and obsolete local 0160/0161. Independent post-if-enabled, deposit, tax and advance protections already landed. Nine overlaps follow.

  - `src/app/api/layaways/route.ts`
  - `src/lib/validation/schemas/layaways.ts`
  - `src/app/api/layaways/[id]/route.ts`
  - `src/app/api/layaways/[id]/complete/route.ts`
  - `src/app/api/sales/[id]/route.ts`
  - `src/__tests__/branch-writers-ratchet.test.ts`
  - `src/lib/accounting/auto-post.ts`
  - `src/lib/setup/create-seed-data.ts`
  - `src/lib/validation/helpers.ts`

- `purchases-balance-due` at 0dac8e49, zero ahead and eleven behind, 16 modified and 2 untracked. Preserve #400 (122) and #401 (178). Compare only purchasePaymentState, payment-entry submit/cancel/reconcile and UI, print and report deltas. Coordinate purchases validation and auto-post with 6.1-B.
- Seven direct 6.1-B/6.8 intersections include committed changes beyond the dirty manifest. See [single-writer assignments](contracts/shared-surface-coordination.md).
- **025 F01 disposition**. Close the stale textual discrepancy in this analysis against `specs/018-units-of-measure/spec.md:1929–1933` and 025 FR-081. 018 retains exact inputs. Only 025 provisions and posts 5910 with composite mapping and 409 STOCK_ROUNDING_ACCOUNT_UNAVAILABLE. Reject 5900 fallback. Keep upstream 025 T001 independent review and 025 T002 integrated verification open.
- **019 mismatch**. References in 029/030/031 to 0184 for service charge cannot establish readiness. Verify actual `service_charge` and `lineKind` from 019 after merge. Maintain 006 alignment. The conditional first claim after 0184 belongs to 019, then 032, subject to PM sequencing.
- **Track 9**. 48 Markdown files under `docs/pospay/user-journeys/`, zero dedicated 6.1–6.8 journeys at baseline. Apply the Arabic exception there only.

## Repository anchors

Use `src/lib/db/schema.ts`, `src/lib/billing/delete-tenant.ts`, `src/app/api/account/companies/route.ts`, `src/lib/branches/scope-coverage.ts` and `src/lib/storage/table-modules.ts`. Inspect `src/lib/sales/stock-reservations.ts`, `src/lib/inventory/available-serial-stock.ts`, `src/lib/inventory/serial-numbers.ts`, `src/lib/customers/credit-limit.ts`, `src/lib/pos/offline/credit-server.ts` and `src/lib/reports/inventory.ts`. Financial ownership spans `src/lib/accounting/auto-post.ts`, `src/lib/accounting/gl.ts`, `src/lib/accounting/default-coa.ts`, `src/lib/accounting/payment-entry.ts` and `src/lib/accounting/post-if-enabled.ts`. [Coordination](contracts/shared-surface-coordination.md) lists the four ratchets and lock order.
