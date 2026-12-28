# Status at evidence capture

## Reconciliation · 2026-12-28

Main 4a701e2c2acf4fe57953a9cdb2b7e7fad9e70672. 0/17 phases, 0/68 acceptance checklist entries and 0/9 package acceptances signed off. 12 PARTIAL, 5 HELD. Original source checkmarks 469/694 (67.6%). The implementation evidence indicator covers 600/694 (86.5%). Actual verified implementation, full testing and full program review percentages remain unknown. There is no common signed candidate with a complete clause-to-test verdict.

I/P/U/B mean implementation evidence, partial, unresolved and blocked in the original registry. Shared phases reuse primary tasks assigned elsewhere. File passes count at least one non-control passing receipt per path in the first 41 runs, on different revisions. Across the 352 mapped files 344 (97.7%) meet this limited measure. Phase lists overlap, omit some mapped files and include an extra credit probe. Reviews cover specific published patches only. The shared fixture PR counts once. 4/6 reviewer slots approved (66.7%), 1/3 PRs fully approved (33.3%). No approval transfers to local edits.

| Phase | Primary | Checked | I / P / U / B | I evidence | File passes | PR approvals | Sign-offs | State |
| --- | ---: | --- | --- | --- | --- | --- | --- | --- |
| [00](phases/00-discovery/STATUS.md) | 14 | 14/14 (100.0%) | 8 / 3 / 0 / 3 | 8/14 (57.1%) | 3/4 (75.0%) | N/A | 0/4 | PARTIAL |
| [01](phases/01-foundation-setup/STATUS.md) | 0 | shared | shared | shared | 14/14 (100.0%) | N/A | 0/4 | PARTIAL |
| [02](phases/02-services-customers/STATUS.md) | 0 | shared | shared | shared | 5/5 (100.0%) | N/A | 0/4 | PARTIAL |
| [03](phases/03-staff-management/STATUS.md) | 86 | 0/86 (0.0%) | 70 / 5 / 11 / 0 | 70/86 (81.4%) | 23/23 (100.0%) | N/A | 0/4 | PARTIAL |
| [04](phases/04-appointments-booking/STATUS.md) | 50 | 40/50 (80.0%) | 40 / 8 / 2 / 0 | 40/50 (80.0%) | 19/19 (100.0%) | 1/2 (50%) shared | 0/4 | PARTIAL |
| [05](phases/05-waitlist-deposits/STATUS.md) | 95 | 91/95 (95.8%) | 91 / 4 / 0 / 0 | 91/95 (95.8%) | 49/50 (98.0%) | N/A | 0/4 | HELD |
| [06](phases/06-pos-sales-payments/STATUS.md) | 10 | 10/10 (100.0%) | 10 / 0 / 0 / 0 | 10/10 (100.0%) | 6/6 (100.0%) | 1/2 (50%) | 0/4 | PARTIAL |
| [07](phases/07-commission-engine/STATUS.md) | 0 | shared | shared | shared | 70/70 (100.0%) | N/A | 0/4 | PARTIAL |
| [08](phases/08-commission-statements/STATUS.md) | 57 | 0/57 (0.0%) | 47 / 2 / 8 / 0 | 47/57 (82.5%) | 74/75 (98.7%) | N/A | 0/4 | PARTIAL |
| [09](phases/09-attendance-location/STATUS.md) | 184 | 165/184 (89.7%) | 150 / 14 / 20 / 0 | 150/184 (81.5%) | 73/75 (97.3%) | N/A | 0/4 | PARTIAL |
| [10](phases/10-shifts-leave-overtime/STATUS.md) | 84 | 79/84 (94.0%) | 78 / 5 / 1 / 0 | 78/84 (92.9%) | 111/114 (97.4%) | 1/2 (50%) shared | 0/4 | PARTIAL |
| [11](phases/11-payroll-advances/STATUS.md) | 77 | 37/77 (48.1%) | 73 / 4 / 0 / 0 | 73/77 (94.8%) | 27/27 (100.0%) | 2/2 (100%) F5 | 0/4 | HELD |
| [12](phases/12-accounting-reports/STATUS.md) | 0 | shared | shared | shared | 2/2 (100.0%) | N/A | 0/4 | PARTIAL |
| [13](phases/13-ui-security-performance/STATUS.md) | 22 | 22/22 (100.0%) | 22 / 0 / 0 / 0 | 22/22 (100.0%) | 14/14 (100.0%) | N/A | 0/4 | PARTIAL |
| [14](phases/14-integrated-testing/STATUS.md) | 10 | 10/10 (100.0%) | 10 / 0 / 0 / 0 | 10/10 (100.0%) | 0/7 (0.0%) | N/A | 0/4 | HELD |
| [15](phases/15-device-acceptance/STATUS.md) | 2 | 1/2 (50.0%) | 1 / 1 / 0 / 0 | 1/2 (50.0%) | 3/4 (75.0%) | N/A | 0/4 | HELD |
| [16](phases/16-final-closure/STATUS.md) | 3 | 0/3 (0.0%) | 0 / 1 / 1 / 1 | 0/3 (0.0%) | 0/1 (0.0%) | N/A | 0/4 | HELD |

### [PR #552 (SAL-P04-CLEAN / SAL-P10-RACE)](https://github.com/lolotam/POSPAY_NEW/pull/552)

Open to main, 123 paths. Head 2ed3e8c33131049a9983026fa1d07ddb6f66edb7. [ci-gate passed](https://github.com/lolotam/POSPAY_NEW/actions/runs/52206061894/job/161443814351). 22 successes, two skipped, one neutral. No failure or pending check at capture.

- 2ed3e8c3 docs(salon): align phase 11 with supervised receipts and record deposit controls
- 4545ec14 docs(salon): correct indoor tolerance and reconcile payroll and deposit evidence
- 9978d7ae docs(salon): separate device clocks and reconcile tested obligations
- 68b276e9 test(salon): restore booking and leave PG barriers and map station closure

### [PR #553 (SAL-P06-GIFT)](https://github.com/lolotam/POSPAY_NEW/pull/553)

Open to main, 5 paths. Head 56d90481fa9d7ce4af6fa1b1a1caf821b474e681. [ci-gate passed](https://github.com/lolotam/POSPAY_NEW/actions/runs/52216379131/job/161475104234). 22 successes, two skipped, one neutral. No failure or pending check at capture.

- 56d90481 fix(sales): separate inclusive gift tax and share the voucher posting date
- 63363732 fix(sales): preserve offset delivery revenue in retained gift settlements
- 6372bcf6 fix(sales): isolate retained gift settlement from tax and reuse the tender account
- af00b109 fix(sales): post retained gift-only excess to customer advances

### [PR #555 (033 T069 F5)](https://github.com/lolotam/POSPAY_NEW/pull/555)

Open to main, 5 paths. Head d23c3d3324655ddad4bc3692b13b60a6056d7bd2. [ci-gate passed](https://github.com/lolotam/POSPAY_NEW/actions/runs/52206415442/job/161445391380). 22 successes, two skipped, one neutral. No failure or pending check at capture.

- d23c3d33 fix(payroll): defer reversal events until commit and verify both reversal legs
- f29fa5af fix(payroll): roll back advance cancellation on failed ledger reversal (033 F5)

### Local and published boundaries

All three heads descend directly or transitively from main 4a701e2c2acf4fe57953a9cdb2b7e7fad9e70672. No merge or deployed verification of these changes. The 118 closure files are on the documentation branch, absent on main. The checkout entered this pass with 72 modified paths including 65 inside closure. This pass targets eight central and 85 phase records in place. Other tracked edits preserved:

- docs/execution/04-DONE-UNTESTED/SALQA/README.md
- docs/execution/PROJECT-TIMELINE.html
- docs/execution/execution-index.json
- docs/execution/roles/T2.md
- docs/management/PROJECT-STATUS.json
- docs/management/TASK-IMPORT-MANIFEST.json
- docs/modules/salon/TASKS.md

PM gift checkout, 18 modified and two new files. Local evidence fingerprint (SHA-256 of the LF manifest) cef5185c9855a0c91d1cbff4e00ab435f978fa46c7aefa61d56dd69f1162b467. The 20 files below are outside published CI.

- Modified — docs/engineering/BUSINESS-INVARIANTS.md
- Modified — src/app/api/__tests__/credit-overpay-receivable.pglite.test.ts
- Modified — src/app/api/__tests__/restaurant-delivery-money.pglite.test.ts
- Modified — src/app/api/__tests__/restaurant-delivery-pricing.pglite.test.ts
- Modified — src/app/api/sales/route.ts
- Modified — src/app/c/[slug]/pos/__tests__/cart-tax-discount.test.tsx
- Modified — src/app/c/[slug]/pos/page.tsx
- Modified — src/components/pos/DiscountModal.tsx
- Modified — src/components/pos/types.ts
- Modified — src/lib/accounting/auto-post.ts
- Modified — src/lib/commissions/engine/__tests__/posting-basis.test.ts
- Modified — src/lib/commissions/engine/posting-basis.ts
- Modified — src/lib/commissions/posting.ts
- New — src/lib/pos/__tests__/gift-discount.test.ts
- Modified — src/lib/pos/__tests__/restaurant-bill.pglite.test.ts
- New — src/lib/pos/gift-discount.ts
- Modified — src/lib/pos/restaurant-bill.ts
- Modified — src/lib/sales/__tests__/return-amount-quantity.test.ts
- Modified — src/lib/sales/return-amount.ts
- Modified — src/lib/uom/barcode.ts

No separate F5 checkout registered. The 13 local worktrees include the older master workspace (nine tracked changes, seven untracked), D1 attendance test (LF-equivalent to main), D2 QR design note, four clean tester trees and two clean sync/trial trees. The old repo/main index has 5,854 deletion entries and is not a delivery diff. Local master e6ee3682 and remote master 744de478 are behind main. All outside work preserved. Android 037-B targets a separate release branch.

## Source and historical evidence

The 442 requirement and success-criterion records include 94 SC rows. Their older clause signals are two I, 36 P and 404 U. None of these counts proves a product gap without checking behavior. The 315 numbered scenarios include cross-links rather than a complete set of independently measured outcomes. Of 225 unchecked source rows, 161 already have an I signal. Of 469 checked rows, 30 lack one. Use both views before assigning work.

The 17 phase sheets reference 315 distinct paths from the 352-path inventory, plus the credit probe outside it. Keep the other 37 leads in the crosswalk. Their absence from phase lists is a mapping issue, not a failed test.

Discovery indexed. Semantic evidence is bounded by [read scope](evidence/README.md). Planning covers 17 checkpoints. Implementation, full regression, independent candidate reviews and release acceptance are open. No phase or package accepted by this report. No deployment.

The nine original files have **469 checked and 225 open**. The older registry records 463 checked. It classifies 600 rows with implementation evidence, 47 partial, 43 unresolved and four blocked. That is historical evidence, never a release percentage. Only the six 033 checkbox deltas below are reconciled here. The operational registry still shows 377 BACKLOG and 12 BLOCKED. No automatic closure.

| Spec | Task rows | Checked now | Requirements incl SC | Numbered cases | Source |
| --- | --- | --- | --- | --- | --- |
| 003 | 57 | 0 | 59 | 51 | [spec](../../../../specs/003-salon-commission-statement/spec.md) |
| 010 | 86 | 0 | 73 | 39 | [spec](../../../../specs/010-salon-staff-file/spec.md) |
| 011 | 126 | 114 | 87 | 71 | [spec](../../../../specs/011-salon-qr-attendance/spec.md) |
| 012 | 68 | 60 | 52 | 27 | [spec](../../../../specs/012-salon-location-shifts-lateness/spec.md) |
| 013 | 74 | 70 | 58 | 39 | [spec](../../../../specs/013-salon-leave-overtime/spec.md) |
| 015 | 48 | 38 | 20 | 18 | [spec](../../../../specs/015-salon-appointments-booking/spec.md) |
| 016 | 76 | 73 | 38 | 38 | [spec](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md) |
| 032 | 41 | 2 | 19 | 18 | [spec](../../../../specs/032-salon-payroll/spec.md) |
| 033 | 118 | 112 | 36 | 14 | [spec](../../../../specs/033-salon-phase4-e2e-closure/spec.md) |

## Registry holds

| Unit | Original rows | Disposition |
| --- | --- | --- |
| SALQA-033-T006 | `033:T006` | [Historical disposition](SALON-ACCEPTANCE.md#pm-reconciliation-of-the-six-source-differences) only. Operational hold retained. |
| X-SALQA-033-T009 | `033:T009` | [Historical disposition](SALON-ACCEPTANCE.md#pm-reconciliation-of-the-six-source-differences) only. Operational hold retained. |
| SALQA-033-T013 | `033:T013` | [Historical disposition](SALON-ACCEPTANCE.md#pm-reconciliation-of-the-six-source-differences) only. Operational hold retained. |
| X-SALQA-033-T032 | `033:T032` | [Historical disposition](SALON-ACCEPTANCE.md#pm-reconciliation-of-the-six-source-differences) only. Operational hold retained. |
| X-SALQA-033-T068 | `033:T068` | [Both deletion paths and 52/52 on PostgreSQL 18.7](../../../pospay/user-journeys/salon/stations/4.12-payroll-attendance-commission.md#L192-L204) verified historically. [Separate reruns](SALON-TESTING.md#windows-supervised-rerun). Queue held for PM disposition. T069 and 032:T041 remain on hold. |
| X-SALQA-033-T100 | `033:T100` | Open. See gate register and original contract. |
| SALQA-033-T118 | `033:T118` | Open. See gate register and original contract. |
| SALQA-ACCEPT | — | Open. See gate register and original contract. |
| PM-B7 | — | Open. See gate register and original contract. |
| S-SALQA-033-T014 | `033:T014` | [Historical disposition](SALON-ACCEPTANCE.md#pm-reconciliation-of-the-six-source-differences) only. Operational hold retained. |
| S-SALQA-033-T033 | `033:T033` | Open. See gate register and original contract. |
| S-SALQA-033-T069 | `033:T069` | Open. See gate register and original contract. |

## 2026-12-28 separate candidates

| Candidate at capture | Review and checks | Next action |
| --- | --- | --- |
| [PR #552 (SAL-P04-CLEAN / SAL-P10-RACE)](https://github.com/lolotam/POSPAY_NEW/pull/552) · 2ed3e8c3 before this evidence edit | CI passed on the published head. R4 Gemini approved. GPT requested one P2 correction for T068. | Corrected locally only. No dual approval. Further review requires a new owner decision. |
| [PR #553 (SAL-P06-GIFT)](https://github.com/lolotam/POSPAY_NEW/pull/553) · 56d90481 | R3 split on 63363732. Fixed phantom VAT on the free line and date consistency. CI gate passed. | R4 split, P1 confirmed. Local fix passed targeted checks. Fresh review and CI outstanding. Owner ruled out gift discounts. Local [discount checks](SALON-TESTING.md#issuance-discount-exclusion) passed in 33 targeted suites. [Split-payment deadlock](SALON-TESTING.md#split-payment-concurrency) reproduced on base and candidate. Hold for correction and acceptance. No publication or merge. |
| [PR #555 (033 T069 F5)](https://github.com/lolotam/POSPAY_NEW/pull/555) · d23c3d33 | CI gate and two independent approvals on F5. | Owner confirms staging unavailable. Keep Phase A verification open before any merge. Independent local work continues. |

No integration or deployment. Recheck the target after any merge. Production-triggering merges require scoped G8. See [test ledger](SALON-TESTING.md#2026-12-28-scoped-rechecks) and [open decisions](SALON-ACCEPTANCE.md).
