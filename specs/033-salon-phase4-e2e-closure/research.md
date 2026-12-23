# Phase 0 — Salon closure evidence

**Snapshot** 2026-12-23 · `pospay/main` at `3240a520d1e4f49aa162dc0e0d44f7029d4f14a6`. Consolidates the supplied baseline and recovery audits, checked against the checkout, file inventories and selected contracts. A = merged behaviour, B = local draft, C = missing behaviour or evidence. References to external drafts are read-only provenance. Historical results are not fresh executions.

## Commit and migration anchors

Line numbers refer to `drizzle/meta/_journal.json` at this snapshot. They locate migrations, not proof of live execution. PR labels use the station or decision identifier.

| Station | Main history | Journal line and related evidence |
|---|---|---|
| 4.1 | 1ad83cdc15702a66046c065270ce889deea4fee3 | 1024 |
| 4.2 | e984585cfa689386ccee56433978c3cb082278ea | 1052 |
| 4.3 | ef407ff2864f9b24cc059d992f6cc52afb9e381d | 1073 |
| 4.4 | e375af4ca76f365073cf37d84f61e9c9e43189fd | 1080 |
| 4.5 | 44c61ad218a0de63f236d62557c3e41b83e01693 | 1115 |
| 4.6 | 769b16626846bd3804106ef4556e17ec54b55cfa | 1129, posting 707da8f11a19a5f61ef3cac216abfbaa50a346b5 |
| 4.7 | be3765dbc31a0f5c11376ef6af1987dd55fc5df1 | 1199, bundle check 8826d4455700826ac12ea673a7e8979d047845ed |
| 4.8 | e5c8cc20909932605cce9eb0d85765afc1b79d4a | 1227, geolocation 9963cc48 / 1082ccee, UI cd7d1ca7 / 7ae20f99 |
| 4.9 | c5f0a561a5331165c4298525ebc320c804514b56 | 1241, notices/transfer 5bb552a3 and 30724ed2, roster da8b94ee, date a14add43 |
| 4.10 | e93b5a6404138a029c5a844711c7f7e9478fe697 | 1255, lock and 503 299e7367 / 50476704, message a947e8c1 |
| 4.11 | PR #340 (4.11) 352b7d9c235926da81ba38efc3c97f860f7d13d7 | 1283, 0182_service_deposits.sql |
| 4.11 | PR #372 (4.11) 69116853f56969295299aac302761ee80648708d, PR #392 (4.11) 6765e6a8553fcce6cc75ac9b981dc594dd0d03fb | Includes source allocation repair |
| 4.11 | PR #395 (4.11) b28ec3590ee336cd09b988db495f76da3876f356, PR #399 (4.11) 5478a35ead14c89fa1417aae4b7dee507b055f30 | Retain merged fixes |
| 4.12 | PR #391 (4.12) d783209f68e94cfc8d09df0449c2306128000f3a, PR #394 (4.12) 073217ebf7630c732bbaa5e9e97dcef200610f1c | Decisions and route inventory only |
| 4.13 | d28aef812350bcd84a4ad1d33317036bdaf1ef7b | 1164 |
| Baseline P2-4 and P3 | a6602415147bbcae3dc389da79356c4194ff36a0 merged 4ad7690e339218f6ad2e5ba6fb31b352d01b2316 | Workshop exclusion and copy |
| Void and currency | a4bba1f74ad48b2b8452eefe12366740438a126b, 6f73933652f73bf892732404201fb5d60e463128, 042758b0c7d727070fb666c0034abb4969b9f7c7 | Toast, reasons, gift-card display |
| Accounting | 466241f20ff1d377b916334f2012341644e2139b | Split AR credits |
| Leave reader | 35d47e40565e20863bdf923550ffe43e34b03419 | readPayrollPeriod |
| Return keys | PR #402 (179) 3240a520d1e4f49aa162dc0e0d44f7029d4f14a6 | Snapshot head. Last migration 0184_uom_legacy_lines_unguarded, lines 1296–1297, when 1797671665395 |

## 4.11 — audit of 016

[Tasks](../016-salon-waitlist-deposit-noshow/tasks.md) show 73/76 checked. T007 has merged code at `src/lib/appointments/__tests__/service-deposit-lock.pg.test.ts` (114–126, 137–188, 207–234) and `src/lib/appointments/test-support/service-deposit-postgres.ts`. T007 execution, T075 and T076 are open. The applied migration is 0182. Record errata for historical 0181 in tasks lines 3/11 and quickstart lines 9/18/45/108 without rewriting history.

Checked T065 hides `NoShowAttention` inside `isCompany` in `src/app/c/[slug]/dashboard/page.tsx` (171, 208–213). T051 lacks daily provider detail and signed net in `src/app/api/pos-daily-summary/route.ts` (83–108, 313–319), `src/app/c/[slug]/pos/daily-summary/page.tsx` (58–63, 355–386) and `messages/{ar,en}/serviceAppointments.json`. T031's cap boundaries alone cannot prove each mutation. T075 says four, [quickstart](../016-salon-waitlist-deposit-noshow/quickstart.md) defines five. NEG-DEPOSIT-LOCK, NEG-WEBHOOK-ONCE and NEG-REFUND-ONCE exist. The cap and return-share mutants need red and restored evidence.

### External proposals

All folders below are under `F:/Dev/Temp/`, exclusively 016. The drafts are B. A/C classify their subject and remaining work. Compare overlapping assertions before selecting hunks.

| Folder | File | Verdict |
|---|---|---|
| pospay-03-fr016-excess-rtl-proposed-221226-1 | DepositExcess.test.tsx | A behaviour, C Arabic RTL |
| pospay-03-fr017-ws-proposed-221226-1 | page.company-only.test.tsx | C branch alert defect |
| pospay-03-fr024-followup-ui-proposed-221226-1 | page.test.tsx | C masked lists, 101 pending, two review, latest 100 |
| pospay-03-fr024-j17-report-proposed-221226-1 | service-deposit-webhook.pglite.test.ts | A branch storage, C provider report |
| pospay-03-fr024-j17-webhook-proposed-221226-1 | service-deposit-webhook.pglite.test.ts | A binding and replay, C East to West composite, combine with report |
| pospay-03-fr024-net-ui-proposed-221226-1 | page.test.tsx | C signed net, combine with follow-up UI |
| pospay-03-fr024-sc007-proposed-221226-1 | deposit-provider-daily.pglite.test.ts | C 7.615 East / 8.624 combined |
| pospay-03-fr026-wamd-elig-proposed-221226-1 | service-deposit-collect.pglite.test.ts | A tenant rule, C transfer, retries, SA/KWD and KW/SAR |
| pospay-03-journey16-proposed-221226-1 | service-deposit-access.pglite.test.ts | A exceptions and transaction guards, C revoke payServiceDepositRefunds then replay |
| pospay-03-journey89-proposed-221226-1 | salon-411-checkout-commission-return.pglite.test.ts | A sale and deposit return, C 8.000/2.000/6.000/0.800 then 4.000 split |
| pospay-03-sc001-proposed-221226-1 | service-waitlist.pglite.test.ts | A waitlist, C stale FIFO composite |
| pospay-03-sc009-b-payout-proposed-221226-1 | salon-411-fix-rest.pglite.test.ts | A allocation in liability.ts and refunds.ts, C unposted receipt B cash continuation |
| fr015-snap-8219eb13fc7d449b9a5b89dc79db5f86 | page.tsx | C FR-024 view only despite name. No matching response or translations |

### QA staging under the same root

- `pospay-016-cases-20261222-2208-a7f3c91b/` — `cases-v2.json` NOT RUN, `fixture-overrides-v2.json` lacks UUIDs, accounting links and CASE-11 credit conversion. `run-order.json` has 24 unrun steps and nine conflicts.
- `pm03-waitlist-01-03-02-20261223-0206-1/manifest.json` — DRAFT_STAGED_NOT_RUN. Preserve 01/03/02 ordering and separate CASE-18.
- `pm03-case04-deposit-bounds-231226-1/salon-411-case04-deposit-bounds.spec.ts` — NOT RUN. STEP-07 needs its own 14.000 collection and 20.000 to 34.000 drawer proof. Never use the 12.000 ceiling fixture for that receipt.
- Obtain `boundaryCheck03` and `waitlistSequence03` results under OQ-09 before scheduling uncovered steps.

## 4.12 — recovery inventory

`F:/Dev/Worktrees/POSPAY_NEW/salon-032-foundation` · `feat/032-payroll-foundation` at `073217eb`. Seven modified (+250/−11), ten untracked. The [handoff](../../docs/pospay/handoff/04-SALON.md) count of 15 is stale. M = modified, U = untracked.

| State | Relative file | Reconciliation |
|---|---|---|
| M | `drizzle/meta/_journal.json` | Journal order and time |
| M | `src/app/api/account/companies/route.ts` | Company deletion |
| M | `src/app/api/payroll-runs/route.ts` | Partial creation path |
| M | `src/lib/billing/__tests__/delete-tenant-fk-coverage.pglite.test.ts` | FK coverage |
| M | `src/lib/billing/delete-tenant.ts` | Tenant purge |
| M | `src/lib/db/schema.ts` | Schema and tenant keys |
| M | `src/lib/validation/schemas/hr.ts` | Legacy 30-day default |
| U | `drizzle/0185_salon_payroll.sql` | Unassigned SQL |
| U | `drizzle/meta/0185_snapshot.json` | Relink prevId |
| U | `src/app/api/__tests__/salon-payroll-access.pglite.test.ts` | 35 cases, four exclusions unresolved |
| U | `src/lib/db/__tests__/salon-payroll.pglite.test.ts` | Schema and cleanup cases |
| U | `src/lib/payroll/__tests__/monthly.test.ts` | Missing calculateMonthlyPayroll |
| U | `src/lib/payroll/__tests__/period.pglite.test.ts` | Missing period module |
| U | `src/lib/payroll/__tests__/transaction-locks.pg.test.ts` | Five races, unexecuted |
| U | `src/lib/payroll/__tests__/transaction.pglite.test.ts` | Review only |
| U | `src/lib/payroll/test-support/fixtures.ts` | Missing scale and transfer |
| U | `src/lib/payroll/transaction.ts` | Review receipt too narrow |

Two A (T001–T002), nine B (T003–T010 and T015), 30 C (T011–T014 and T016–T041). Prior local receipts were 84/84 schema/cleanup, 15/15 inventory, 3/3 FK coverage and 22/22 direct review. No single 35/35 access pass. Supervisor `OUTER_ERROR` proves no PG execution. The draft POST (payroll-runs/route.ts lines 117–123, 260–286, 345–354 and 453) validates a UUID but skips `runIdempotentWrite`, returns 200 with expanded warnings, lacks private no-store, reviewVersion and the minimal receipt, catches calculation failures and incompletely checks live identities and month-end eligibility. Direct `payroll.review` accepts only id/version. Keep creation separate. Review flags belong in its own receipt.

The tests import missing `../period` and `calculateMonthlyPayroll`. Reuse `src/lib/leave/period-facts.ts` (195–243) and extend `src/lib/payroll/compute-salary-slip.ts`. Current floating-point operations and the 30-day default in `src/lib/validation/schemas/hr.ts` cannot implement D1–D2. Both dashboard and tenant payroll clients supply `totalWorkingDays` without a key. Slip editing and pending indicators remain legacy. Settlement, recovery, processing, salary multiples and PDF need the [mapped work](contracts/closure-contracts.md).

`package.json` lacks `pdfkit`. `public/fonts/ibm-plex-sans-arabic/` contains WOFF2 weights 400/500/600/700 only, no TTF/OTF or OFL.txt. `docs/pospay/DESIGN_SYSTEM.md` mentions OFL and Inter. Web use in `src/app/layout.tsx`, `globals.css` and `pospay-theme.css` grants no PDF authority. Both salary detail pages call `window.print()`. OQ-07 governs the replacement.

## Credit recovery inventory

`F:/Dev/Worktrees/POSPAY_NEW/credit-overpay` · `test/credit-overpay-receivable` at `54827868`, ahead 1 / behind 7 at audit. 27 modified (+844/−342), zero staged or untracked. Compare only modified paths to the snapshot. Exclude the 20 identical and two comment-only paths. Five active deltas need review, never wholesale copying.

| # | Relative file | Against main |
|---|---|---|
| 1 | `src/app/api/__tests__/branch-scope-operations.pglite.test.ts` | Identical |
| 2 | `src/app/api/__tests__/branch-stamps-sales.pglite.test.ts` | Identical |
| 3 | `src/app/api/__tests__/credit-overpay-receivable.pglite.test.ts` | B — Cap and AR regression |
| 4 | `src/app/api/__tests__/gl-cash-change.pglite.test.ts` | B — Drawer and change |
| 5 | `src/app/api/__tests__/layaway-fix-round3.pglite.test.ts` | Identical |
| 6 | `src/app/api/__tests__/layaway-fix-round4.pglite.test.ts` | Identical |
| 7 | `src/app/api/__tests__/layaway-tender-readers.pglite.test.ts` | Identical |
| 8 | `src/app/api/__tests__/money-returns.pglite.test.ts` | Identical |
| 9 | `src/app/api/__tests__/money-sales.pglite.test.ts` | B — Keep 179 keys, repair both stale expectations |
| 10 | `src/app/api/__tests__/pos-returns.pglite.test.ts` | Comment only |
| 11 | `src/app/api/__tests__/qa-pos-guards.pglite.test.ts` | Identical |
| 12 | `src/app/api/__tests__/qa-shift-no-cash-returns.pglite.test.ts` | Identical |
| 13 | `src/app/api/__tests__/sales-return-mixed-refund-method.pglite.test.ts` | Identical |
| 14 | `src/app/api/__tests__/sales-return-refund.pglite.test.ts` | Identical |
| 15 | `src/app/api/__tests__/sales-return-service.pglite.test.ts` | Identical |
| 16 | `src/app/api/__tests__/sales-return-store-credit-method.pglite.test.ts` | Identical |
| 17 | `src/app/api/__tests__/salon-4-5-return-clawback.pglite.test.ts` | Identical |
| 18 | `src/app/api/__tests__/salon-4-5-sale-posting.pglite.test.ts` | Identical |
| 19 | `src/app/api/__tests__/salon-4-5-step7-rollout.pglite.test.ts` | Identical |
| 20 | `src/app/api/__tests__/salon-411-fix-p0-1.pglite.test.ts` | Comment only |
| 21 | `src/app/api/__tests__/service-deposit-carbon-r5.pglite.test.ts` | B — Replace aggregate-only GL checks |
| 22 | `src/app/api/__tests__/shift-expected-cash.pglite.test.ts` | Identical |
| 23 | `src/app/api/__tests__/split-payment-fix5.pglite.test.ts` | Identical |
| 24 | `src/app/api/__tests__/split-payment-fix6.pglite.test.ts` | Identical |
| 25 | `src/app/api/__tests__/split-payment.pglite.test.ts` | Identical |
| 26 | `src/app/api/accounting/reports/__tests__/accounts-receivable.pglite.test.ts` | Identical |
| 27 | `src/app/api/sales/route.ts` | B — Legacy cap only, mixed sale still open |

Decision 179 already guards returns at `src/app/api/sales/route.ts` 902–904, 935–939. Audit found zero omissions across global and tenant POS, checkout intent, payment attempts, offline settlement, shift close, restaurant orders/splits and legacy invoice. Preserve three negative omissions in `pos-returns.pglite.test.ts` (1290–1294, 2509–2536) and `salon-411-fix-p0-1.pglite.test.ts` (349–364).

Draft sales delta +21/−2 (2348–2349, 2421–2438, 2489) caps eligible legacy tender only. Main 5433–5457 suppresses `overpaymentCredit` on gift-card items. The 10.999 + 2.000 sale leaves −0.236 AR. `src/lib/accounting/auto-post.ts` (720–729, 870–905, 916–959) already splits funding credits. Correct `money-sales` 1716–1724 and `service-deposit-carbon-r5` 783–796 after release. Preserve return keys.

## Baseline and station verdicts

| Area | Finding and evidence | Disposition |
|---|---|---|
| P2-1, 4.5 | `src/lib/pos/sale-refusal.ts` 170–227 falls through for NO_PLAN. Sale rejection remains sound | C guidance |
| P2-2, 4.1–3 | `src/app/api/users/[id]/scope/route.ts` 471 increments updatedAt. Staff page keeps stale version after UserScopeSection saves | C propagate saved version, retain real conflicts |
| P2-3, 4.3 | PerformerPicker omits guidance. Scope, branches and activities reads take about 14 s in reported modal | C explain and profile before optimising |
| P2-4 | `src/app/c/[slug]/appointments/layout.tsx` 21–32 and page test 66–79 reject salon. API guard also exists | A recheck /appointments 404 and /service-appointments in Item 22 |
| P2-5, 4.6 | StatementSettlement retains referenceMissing and misses 409 ACCOUNTING_CONFIGURATION_REQUIRED | C fix feedback and verify configured bank |
| Baseline P3 | DRAFT/APPROVED, share grammar, invoice typo, legacy commissions, engine-parts, client/visit and HR examples, void toast/reasons and touch code fixed | A remeasure items/sales, verify currency consistency |
| 4.6 and performer P3 | Raw actorId, at, cutoffAt, pre-payment label, controls above denial, blur-only sum | C localise, check Arabic selection direction |
| 4.7 | 012 FR-008 and FR-009 supersede no-GPS AC23. Bundle checker exists | C named script and 011 T096/T097/T101 proof |
| 4.8 | Geolocation policy in next.config.ts and touch, missing profile and lateness fixes merged | A physical and integrated regression only |
| 4.9 | LocaleDateInput fixed | C plurals, date errors, backdating preview, repeated protection copy, zero-slip and remaining walkthrough |
| 4.10 | booking/http.ts sets lock_timeout 5000 ms on create/change, buffer excluded. BookingEditor duplicate 503 fixed | A retain. C statement deadline absent in helper/pool, Ops ticket and AC8/10/14/15/16 |
| 4.13 | StaffFile.tsx 198–211, 346–360 masks nine errors with loadFailed | C fifth live P2 plus units, wording, targets, notice locale and AC gaps |

## Architectural decisions

| Decision | Rationale | Alternatives considered |
|---|---|---|
| Extend the scoped daily read and dashboard | Existing movements and authority determine totals and prompts | A separate ledger or company-only widget would duplicate facts or hide work |
| Recover deltas per writer on fresh main | Preserves 179 and current shared changes | Whole worktree import reintroduces unrelated drift |
| Keep payroll creation, review and posting distinct inside existing transaction conventions | Minimal replay receipts differ and D4 requires strict validation | One generic receipt loses change flags. Changing the shared posting helper affects other modules |
| Use disposable sessions only for true races | Observed blockers distinguish waiting from serial execution | Timer delays and PGlite alone cannot establish lock order |
| Require bundled, tested fonts before renderer adoption | Offline Arabic shaping and licensing need independent proof | Browser print and web font presence cannot certify downloadable files |
| Use one script and fresh fixtures per layout | Reproducible evidence can be reconciled across roles | Mixing historic screenshots or unrun drafts hides gaps |
