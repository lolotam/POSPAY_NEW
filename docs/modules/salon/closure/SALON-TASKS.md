# Execution queue

The [current execution-numbered core queue](../../../../SALON-CORE-STATUS.md) reconciles phases 01–16, current code and recorded evidence. Continue independent criteria while reviews or business decisions are pending.

The active owner priority for every Salon phase is [Core Functional Completion Only](../../../../SALON-OPEN-MASTER.md#salon-core-functional-completion). Use its functional work queue and reconcile each ID against the latest checkpoint, its contract and existing evidence before assigning work.

## 2026-12-29 - Main 3d4c1239

010:T077 is integrated. Keep the sales list display fix separate from payment refresh. Preserve the ordered accounting chain and Phase A staging hold. See the [current queue](SALON-STATUS.md).

## 2026-12-29 - Main 6b789bd3

[PR #552 (SAL-P04-CLEAN / SAL-P10-RACE)](https://github.com/lolotam/POSPAY_NEW/pull/552) fixture correction and post-merge checks passed. Continue request recovery and gift fixes in parallel. Preserve order [PR #564 (SAL-P12-BOOKS / 06.07)](https://github.com/lolotam/POSPAY_NEW/pull/564), [PR #563 (06.07)](https://github.com/lolotam/POSPAY_NEW/pull/563), then [PR #565 (SAL-P12-BOOKS / 06.07)](https://github.com/lolotam/POSPAY_NEW/pull/565). Do not transfer earlier approvals to changed files.

## 2026-12-29 - Dashboard read lifecycle

SAL-P01-ACCESS 01.01 and 01.03, shared with SAL-P13-VIEW. Retain the tested setup replay and dashboard regressions. Confirm role and branch journeys with isolated sessions, independent reviews, G8, integration and post-merge checks on one baseline. See [delivery queue](SALON-STATUS.md).

## Active task contracts - 2026-12-29

This checkpoint governs the remaining work in the [delivery queue](SALON-STATUS.md). It supplements the existing phase contracts in [TRACEABILITY](TRACEABILITY.json). IDs after a slash identify a finding within that task. Preserve completed evidence at its original SHA. The integration reference is `cf8ed59b98a5696f79953ce8cdaced8584232e2b`. Separate QA overlays below are not main.

### Common rules and stopping conditions

Stage 1 finishes these open corrections first. Stage 2 checks one ready phase at a time, with independent tests in parallel within that phase. Proceed past genuine external holds only where dependencies permit. Stage 3 requires one integrated main tree for the connected operating day and closure. The 96 normalized source digests match main cf8ed59b. The 344/352 historical file count requires a complete passing file in a non-control run. Individual assertions from a failing suite cannot qualify the file.

- **Ready.** Bind one existing task and requirement to the actual worktree, branch, parent, file set, prior findings and test fixture. Verify no overlapping writer. Require independent reproduction on immutable input before product correction. Without an established cause, investigate only. Keep tests on the original blob if production is moving. Classify product, test and environment failures separately.
- **Boundaries.** Agent 2 handles existing behavior. DeepSeek owns bounded product edits and GLM Flash owns regressions unless an existing separate owner is stated. PM owns closeout files and delivery. Each entry restricts edits to its named paths. Everything else is read-only, including migrations, permissions, historical data, infrastructure and other PRs. No external effects. Use synthetic isolated data, real PostgreSQL 18.7 for races, provider approval per SHA, and no hosted writes.
- **Evidence.** Each numbered AC below is mandatory for its scope. Record test name, revision and test digest for overlays, command, result, failing assertion, impact, file and corrected retest. Report each red immediately. Give a 10-15 minute checkpoint for long investigations. Risk-adjacent controls are listed separately. Optional exploration cannot replace mandatory evidence. Log external signoff separately. A failed run remains visible even after a focused retest.
- **Role completion.** Tester returns deterministic red, green controls and fixture diagnosis. Developer returns root cause, scoped diff, passing regressions and lint. Reviewer returns a verdict for every AC on the frozen diff with severity, location, impact and disposition. Release the role after its receipt. No self-review. PM checks combined coverage, compiler, lint, required build, browser, PostgreSQL and CI. Combine both reviewers' findings before one correction. Preserve prior rounds. Sol and GLM 5.4 may review DeepSeek product work only when independent. No additional rounds without specific authority.
- **Delivery.** Every PR below still requires applicable approvals and exact-head CI, G4, dependency and conflict checks, pending migration assessment and scoped G8 before serialized main integration. Financial changes require expanded CI. Preserve all blocking findings. Defer eligible minor items only by policy. DONE requires a verified merge on pospay/main, deployment health, main CI and replay of the listed acceptance paths on that revision, including real browser or native database evidence as applicable. Update [work log](WORK-LOG.md), phase acceptance and linked evidence. No open row below claims merge, post-merge or final acceptance.

### [PR #552 (SAL-P04-CLEAN / SAL-P10-RACE / SAL-P02-CAT)](https://github.com/lolotam/POSPAY_NEW/pull/552)

Medium P1 | `docs/salon-closure-00-16` | baseline `fe6273b2a5a8ec505d5fbef1988aca26bf23ae61` | phase anchors 015:SC-002, 033:T104, 033:T105, 013:FR-046, 013:SC-001, 033:T097, 015:FR-001, 033:T110.

R7, test-only. GLM test owner, PM documentation. R6 stale name/phone false positives fixed. Sol R7 showed a visible container could contain a hidden phone. DeepSeek approved the earlier snapshot. Limit further edits to `e2e/tests/critical/salon-customer.spec.ts` and this closure directory. No product or permission changes.

Paths (read-only for frozen or sibling work): `e2e/tests/critical/salon-customer.spec.ts`.

- AC-01 PASS on 666ec242 + spec ef29be3d3d88154159269fa0de4638e42d92c8ccd775a5ad482c5db04a7cfcc7 (fe6273b2). Chromium 4/4. Require zero rows and a visible empty heading before each name/phone result, visible matching header bdi, save and reopen. The [offline negative control](SALON-TESTING.md) hid only the number. The old assertion passed incorrectly and the corrected assertion failed as expected.
- AC-02 PASS separately on fixture tree 151d5a3d. Leave/overtime 83/83, booking 27/29 plus both timeouts passed focused without changing the limit. Preserve foreign-key cleanup and transaction barriers.
- AC-03 PASS for customer persistence and search on the new isolated application. See the request evidence below for the remaining navigation diagnostics. Earlier 19 errors and 221 aborts belong to 666ec242 only. Keep accounting and font controls per [test ledger](SALON-TESTING.md).

IMPLEMENTATION_COMPLETE for test correction. R8 on 8899bc15 requested evidence corrections. The updated documentation still requires CI and authorized review of the new revision. No assertion that this changes request behavior.

### [PR #567 (SAL-P01-ACCESS / SAL-P02-CAT)](https://github.com/lolotam/POSPAY_NEW/pull/567)

Heavy P2 | `fix/salon-console-abort-hygiene` | baseline `635b237e9189fc9f5ea5594c4baa1fb37a727d83` | phase anchors 033:T110, 011:FR-001, 015:FR-001.

R5. A stalled replacement inherited the trailing WebSocket flag. HTTP 500 retained A's rows under B. Only `src/hooks/usePaginatedData.ts`, `src/app/c/[slug]/customers/page.tsx`, and their `__tests__/usePaginatedData.abort.test.tsx` and `__tests__/stale-related-data.test.tsx`. Preserve subscription enforcement, role and branch scope, no backend change.

Paths (read-only for frozen or sibling work): `src/app/c/[slug]/customers/__tests__/stale-related-data.test.tsx`, `src/app/c/[slug]/customers/page.tsx`, `src/components/layout/TrialBanner.tsx`, `src/components/layout/__tests__/TrialBanner.errors.test.tsx`, `src/hooks/__tests__/usePaginatedData.abort.test.tsx`, `src/hooks/usePaginatedData.ts`.

- AC-01 PASS. On f5ae9b71 + independent tests 013d4263/d9dd32e0, 2 failures/27. The await resolved too early and A's sales persisted. On 635b237e the unchanged two suites passed 14/14.
- AC-02 PASS. GLM's extended 32/32 checks at 635b237e include four failed-section permutations (sales, vehicles, work orders, estimates), late A after B, abort/unmount, disable, genuine errors and WebSocket controls.
- AC-03 PASS. Actual hook + collection dialog probe failed on the previous hook, passed on the fix with one POST. Six adjacent suites 32/32 include split payments, pending count, voids and return controls.
- AC-04 PASS. GLM scratch probe 91dbb5cd on 635b237e (hook 0bac2948) verified no abort at 14,999 ms, recovery at 15,000 ms, repeated stall, genuine HTTP 500, loading termination and retry clearing the error. The one simulated error remained observable.
- AC-05 PASS for role and subscription behavior in independent component probe 685b19e1 (11/11). Billing role, hidden non-billing and revoked role, active, trial, past_due, cancelled and locked, quiet 404 and one warning on 500. An expired string is a defensive input only. Chromium persistence passed, with the console limitation below. [Receipts](WORK-LOG.md).

R5 corrections passed. R6 reopened request handling on 635b237e. The new regressions are separate from the original [CI 52430625774](https://github.com/lolotam/POSPAY_NEW/actions/runs/52430625774) passed all 16 expanded Jest shards and ci-gate. The incremental related job was inapplicable. R5 consumed on f5ae9b71. R6 requested changes. See the [R6 controls](SALON-DEFECTS.md). No merge or production authority.

**Browser checkpoint for SAL-P02-CAT and SAL-P01-ACCESS.** The isolated build combined main cf8ed59b with 635b237e (tree 06ced587e06964760ff7346a485c68ed7ecba28e) plus the test-only ef29be3d overlay from fe6273b2. Webpack, TypeScript, generation 481/481 and server.js passed using offline fonts. Local PostgreSQL 18.7 and Chromium, no egress. Run req635gate passed SALON-CUST-001 through 004 in 49.4 s. One customer POST, one PUT and 16 customer GETs returned 200. The synthetic count rose from five to six. No HTTP 4xx/5xx. Empty-state checks and visible phone, detail and reload assertions passed.

**Navigation diagnostics remain separate.** Of 167 aborted requests, 163 were GETs and four were POSTs. Twelve console errors and twelve warnings were recorded. A separate one-case instrumented run req635origin passed in 29.8 s, creating one more synthetic customer. One WebSocket error and a TrialBanner warning coincided with aborted shell requests. Subsequent subscription, role, heartbeat and WebSocket setup responses were 200. Four other fetch messages lacked usable source locations. These observations do not prove zero console errors, failed customer persistence or a common cause for every abort. Keep console attribution open for Phase 13. Both isolated containers stopped after evidence capture.

### [PR #553 (SAL-P06-GIFT / SAL-P07-RULE / SAL-P12-BOOKS)](https://github.com/lolotam/POSPAY_NEW/pull/553)

Heavy P1 | `fix/salon-gift-only-excess` | baseline `9f3512bef3a1b90e4db98bf9605bcedf45a3779a` | phase anchors 033:T070, 033:FR-012, 033:FR-013, 003:FR-001, 033:T088, 003:SC-001, 033:T110.

R7. Both reviewers requested changes. Current catalogue flags can consume another line's issue evidence. Ties use different order keys and cumulative return allocations can diverge. Inspect recipe impact versus cost posting. Preserve wallet, funding, sale, return and commission controls. Only pricing/settlement, gift identity, return and accounting paths below plus `src/lib/pos/offline/cash.ts` for offline parity. The three failing CI suites are read-only controls. No new pricing rule or historical recast.

Paths (read-only for frozen or sibling work): `src/app/api/__tests__/credit-overpay-receivable.pglite.test.ts`, `src/app/api/__tests__/restaurant-order-sale-link.pglite.test.ts`, `src/app/api/restaurant-orders/[id]/route.ts`, `src/app/api/sales/route.ts`, `src/lib/accounting/auto-post.ts`, `src/lib/accounting/gift-face-tax.ts`, `src/lib/accounting/gl.ts`, `src/lib/pos/gift-discount.ts`, `src/lib/pos/restaurant-bill.ts`, `src/lib/sales/gift-issuance-evidence.ts`, `src/lib/sales/return-amount.ts`, `src/lib/sales/sale-finalisation.ts`, `src/lib/uom/__tests__/return-preview.pglite.test.ts`, `src/lib/uom/returns.ts`, `src/app/api/__tests__/restaurant-service-charge-settlement.pglite.test.ts`.

- AC-01 FAIL on 9f3512be with independent overlay efee41ff. Exchanging the two catalogue flags allowed a 10.000 KWD cash refund (200 instead of refusal), with the issued card still active. A 10.999 KWD card must fund exactly 10.999 in liability. No issue discount or invoice share. Ordinary discounts only. No phantom VAT on a free item, 0.524 VAT on the applicable 11.000 inclusive ordinary item. Exchanged flags on equal 10.000 lines must never permit cash return of an issued card. Test preview and POST.
- AC-02 FAIL on local R7 edits with independent test f86df406. A third ordinary line at 0.500 KWD invalidated the initial fixture. Corrected totals 0.012, 0.020, 0.001 with 0.003 discount allocate 0.001, 0.002, 0.000. After 0.005 and 0.015 refunds, the final B unit preview returned 0.010 instead of 0.009. The same overlay rejected an ordinary 8.100 return with 400 due to an ambiguous shared item ID. Both findings were returned to the writer. Compare the same persisted lines in either order (0.011 twice less 0.001). No missing fils on repeated partial returns, including B at 0.009 vs 0.008.
- AC-03 FAIL on [CI 52426680648](https://github.com/lolotam/POSPAY_NEW/actions/runs/52426680648). Seven offline confirmations conflict across six currencies, forward/reverse kitchen settlement 409 instead of 200 and one POS/Orders GL mismatch. Preserve rejection of genuine mismatches.
- AC-04 BLOCKED. Verify positive-cost recipe versus untracked nonrecipe on free and paid sales, exact COGS, stock and reversal, no phantom inventory, equal debits and credits.
- AC-05 NOT_RUN on correction. Compare cash, bank, mixed credit, Customer Advances, commission, liability and D2 native replay. No duplicated effects. Prior 279 and D2 1/1 are baseline controls.

The above failures are the R7 baseline. Subsequent correction 99ad7afa passed 334 distinct PGlite checks across twelve suites. The final 158 case rerun overlaps that count. PostgreSQL 18.7 on combined tree 4d13fd11301350990eebac750c2fe6bd60287b15 passed 24 split and one D2 check. The final combined tree d28cd33a5214cac83b72bf776170cc16a60cecf8 differed only in three test files. Four further CI failures remain open in the [finding register](SALON-DEFECTS.md).

### [PR #564 (SAL-P12-BOOKS / SAL-P06-GIFT)](https://github.com/lolotam/POSPAY_NEW/pull/564)

Heavy P1 | `fix/salon-reconcile-batch-boundary` | baseline `aa25869187224bfd48b3a9887f3d7dd33ba46630` | phase anchors 003:SC-001, 033:T110, 033:T070, 033:FR-012, 033:FR-013.

06.07 R5, owner atomic-batch decision. Non-posted journal rows were skipped after valid lines. Aggregate exhausted replay accepted mismatched amounts. A retry while funds remained spent them again. Limit product edits to the reconcile POST and company reconciliation page. Preserve read-side payable calculation, company-only scope and posting authority. Test the sale batch and native journal race.

Paths (read-only for frozen or sibling work): `src/app/api/__tests__/reconciliation-sale-batch.pglite.test.ts`, `src/app/api/accounting/payment-reconciliation/reconcile/route.ts`, `src/app/c/[slug]/accounting/payment-reconciliation/page.tsx`, `src/lib/pos/__tests__/offline-credit-concurrency.pg.test.ts`.

- AC-01 FAIL on aa258691 with independent overlay 86bee01f. Six red and 26 controls. On PE and journal sources, 10.000 credit against 12.000 invoice, same keyed 4.000 retry leaves paid 4.000, available 6.000, one reference and no extra broadcast. A new affordable key may take another 4.000.
- AC-02 FAIL at baseline. Require exact exhausted replay, reject different target or amount. Invalid journal, cancelled, pending terminal or over-limit line aborts the entire mixed transaction, no reference, duplicate, wallet, ledger, stock, commission or event effects, corrected retry available.
- AC-01 and AC-02 PASS on a9e64ff0 (route afc85326, independent test e7c88adc). Independent PGlite 32/32 after correcting two fixture queries at 30/32. AC-03 PASS. PostgreSQL 18.7 journal subset 6/6. Initial 5/6 reflected an obsolete 200 expectation for a distinct second target. Actual refusal 400, first sale 5.000 paid, second zero and one reference. The other 18 cases were filtered out.
- AC-04 PASS for payable amount and request identity. Sale 10.000 less 2.000 paid and 3.000 returned suggests 5.000 KWD, revalidated under lock. GLM probe 5cf76561 (1/1, real page with scripted transport) recorded the same nonempty key and identical body after a network error. A changed allocation and a new operation after success each used a fresh key.

Published a9e64ff0dd4f516ad5261dd86ad29a50ad0137e7 with scoped lint and TypeScript clean. Freeze with #563 then #565 before requesting a new shared review. No release on rollback or duplicate risk.

### [PR #563 (SAL-P06-GIFT / SAL-P12-BOOKS)](https://github.com/lolotam/POSPAY_NEW/pull/563)

Heavy P1 | `fix/salon-split-reconcile-lock-order` | baseline `9c08c64d5b94c60ae14689f112dfc99f7b96cd7f` | phase anchors 033:T070, 033:FR-012, 033:FR-013, 003:SC-001, 033:T110.

06.07 R6 historical test ownership was GLM. A separate Sol tester owns the R7 assertion corrections after the GLM quota interruption. Existing writer code read-only. Original deadlock and weak takeaway proxy are distinct. Keep the #564 prerequisite. The guard must be checked against its SQL assignment, not a projection. No replacement of transaction proof with a mock. AC-05 covers stale order-lock observers in `src/lib/pos/__tests__/customer-display-concurrency.pg.test.ts` and `src/lib/pos/__tests__/order-to-kitchen-concurrency.pg.test.ts`. The three original suites passed 48/51. After two observer fixes the same three suites passed 50/51. The drawer PUT in `src/lib/pos/__tests__/offline-settlement-concurrency.pg.test.ts` also takes NO KEY UPDATE. At line 304 the observer missed the lock before status 200. Preserve the lock and 409 checks plus one sale and 2.500 KWD under review.

Paths (read-only for frozen or sibling work): `src/lib/pos/__tests__/restaurant-bill-split-concurrency.pg.test.ts`.

- AC-01 PASS on 9c08c64d and combined ed6ff98d for the existing 23/23 race controls, including replay and balances.
- AC-02 initially FAIL on expanded overlay. Require a valid delivery PUT, observe the same backend PID locking the invoice before the guard update, release barriers before awaiting cleanup on success or failure.
- AC-03 initially FAIL on expanded overlay. Provider first must link 2.250 online to its payment ID, void it and 0.250 cash, reverse posted legs to zero. Void first must leave only voided cash, stored needs_review and no gateway tender or posting. The early 21/24 run had fixture and assertion gaps. On 9c08c64d plus the splitR6redone5 overlay, PostgreSQL 18.7 passed 24/24 with supported delivery PUT and voucher-specific postings. Check the gateway-to-tender ID explicitly on the final overlay.
- AC-04 NOT_RUN until final combination. The additional split and offline run r6pgfinal2 passed 47/48. The guard and completion observers both matched SQL statement 40. Verify the actual SET targets before accepting their order. Require no 40P01, double settlement or cancellation side effects in both orders.

AC-04 follow-up on joint tree fc3d73e5ae6b6bd8c79c8a91ad3c5d4b2ddb5954 (cf8ed59b + a9e64ff0 + ee7e768d + 38d5bd13) passed 24/24 split and 24/24 offline credit on PostgreSQL 18.7, plus 139/139 adjacent checks. R7 exposed two gaps in the proof. Require per-account reversal identity and uninterrupted transaction ownership through the guard before relying on a new joint run.

### [PR #565 (SAL-P12-BOOKS / SAL-P06-GIFT)](https://github.com/lolotam/POSPAY_NEW/pull/565)

Heavy P1 | `fix/salon-void-accounting-allocations` | baseline `38d5bd13a387c90e631d3dddba29745772b7247e` | phase anchors 003:SC-001, 033:T110, 033:T070, 033:FR-012, 033:FR-013.

06.07 R3. Owner requires active accounting allocations to block cancellation. Frozen code, no direct write authority. Protect direct, split, delivery and invoiced work-order cancellation. Never remove a reference during void.

Paths (read-only for frozen or sibling work): `src/app/(dashboard)/sales/[id]/page.tsx`, `src/app/(dashboard)/work-orders/[id]/page.tsx`, `src/app/api/__tests__/money-work-orders.pglite.test.ts`, `src/app/api/__tests__/sale-void-allocation.pglite.test.ts`, `src/app/api/sales/[id]/route.ts`, `src/app/api/work-orders/[id]/route.ts`, `src/app/c/[slug]/work-orders/[id]/__tests__/cancel-allocation-error.test.tsx`, `src/app/c/[slug]/work-orders/[id]/page.tsx`, `src/lib/accounting/void-sale-credit.ts`, `src/lib/errors/catalogue.ts`, `src/lib/errors/message-keys.ts`.

- AC-01 PASS on 38d5bd13 per recorded 46/46 controls. Active PE or journal, including 0.001 or partial removal, must refuse before stock, GL, receipt or wallet effects. Inactive/zero references and authorized full removal permit ordinary cancellation. Preserve branch denial.
- AC-02 PASS for 23/23 shared native cases on ed6ff98d.
- AC-03 BLOCKED until new #564 and #563. Repeat affected races and localized refusal after integration. The 75/76 combined run and subsequent 2/2 and 19/19 remain distinct.

REVIEW_APPROVED on existing scope only. Revalidate dependent composition before merge. No automatic historic corrections.

### [PR #555 (SAL-P11-PAY)](https://github.com/lolotam/POSPAY_NEW/pull/555)

Heavy P1 | `fix/033-f5-advance-rollback` | baseline `d23c3d3324655ddad4bc3692b13b60a6056d7bd2` | phase anchors 032:T041, 033:T068, 033:T069.

033:T069 F5. Freeze the cancellation route, GL and its independent tests. No new writer. Payroll period and fiscal-year safety remain binding.

Paths (read-only for frozen or sibling work): `src/app/api/__tests__/employee-advance-cancel-gl-f5.pglite.test.ts`, `src/app/api/employee-advances/[id]/cancel/route.ts`, `src/app/c/[slug]/hr/employee-advances/[id]/__tests__/cancel-error-handling-f5.test.tsx`, `src/lib/accounting/__tests__/gl-writers-fiscal-year-closed-f5.pglite.test.ts`, `src/lib/accounting/gl.ts`.

- AC-01 PASS per recorded F5 82/82 on the existing candidate. Closed year returns 409, foreign fiscal or account references refuse, failed reversal rolls back, approved undisbursed cancellation has no reversal. Valid retry reverses the original amounts exactly once with equal debits and credits.
- AC-02 BLOCKED. Require authorized Phase A staging evidence under payroll-corrections section 7 before Phase B. Local PostgreSQL is separate.

EXTERNAL_HOLD. Preserve dual approval and CI subject to unchanged scope. No staging or production substitution.

### [PR #562 (SAL-P03-FILE / SAL-P13-VIEW)](https://github.com/lolotam/POSPAY_NEW/pull/562)

Heavy P2 | `feat/salon-implementation-1228` | baseline `502da9e08825e56f10f606ebdce214ff4e505796` | phase anchors 010:FR-001, 010:SC-001, 033:T085, 033:T093, 013:FR-046.

010:T077. Sibling Implementation Gaps owns all writing and review. QA may adopt receipts only. R7 count and list race, separate fallback issue #570.

Paths (read-only for frozen or sibling work): `src/components/account/NotificationDropdown.tsx`, `src/components/account/__tests__/dropdown-relative-time.test.tsx`, `src/components/account/__tests__/staff-document-notification.test.tsx`, `src/components/layout/ModuleSidebar.tsx`, `src/components/layout/Navbar.tsx`, `src/components/layout/__tests__/Navbar.staff-tab.test.tsx`, `src/lib/navigation/__tests__/staff-documents.test.ts`.

- AC-01 PASS from sibling on 502da9e0 and stated assembly for prior notification navigation, with separate 153/153 and 529/529 evidence.
- AC-02 FAIL on sibling Chromium reproduction: two pending reads with newer notification counts 1/2/3. Keep newest count and correct list when reads resolve out of order.
- AC-03 NOT_RUN on correction. Verify authorized staff destination, fallback, Escape, focus, persisted reads, private document access and AR/EN mobile.

Coordinate only. Sol requested changes and GLM approved with observations at 502da9e0. Sibling reports corrected browser behavior under verification. Sibling reported 4 prior failures and 47/47 on the correction with unchanged tests. Await its published head and build receipt. [Fallback drawer issue](https://github.com/lolotam/POSPAY_NEW/issues/570) remains open.

## 2026-12-29 - Delivery checkpoint

Prioritize the [current review queue](SALON-STATUS.md). Resolve stale replacement waits and customer identity isolation. Verify journal validity, partial-source retries and delivery lock evidence before sequential settlement and cancellation delivery. Retain the separate T077 owner and payroll hold.

## 2026-12-28 - Financial corrections after main 340ab11a

[PR #564 (SAL-P12-BOOKS / 06.07)](https://github.com/lolotam/POSPAY_NEW/pull/564) at 1aefc42f enters R3 after correction of duplicate-source overage, credit selection and snapshot consistency. Pair with [PR #563 (06.07)](https://github.com/lolotam/POSPAY_NEW/pull/563) at 6f1acb37, then validate [PR #565 (SAL-P12-BOOKS / 06.07)](https://github.com/lolotam/POSPAY_NEW/pull/565) at 38ffde28. R1 for cancellation requested a translated work-order refusal and more independent boundary coverage. No finance integration until the joint check, reviews, CI and scoped G8.

[PR #553 (SAL-P06-GIFT)](https://github.com/lolotam/POSPAY_NEW/pull/553) at 59ea6a43 received two R5 change requests. Address mixed tender tax, partial returns, issuance identity, locked funding type, cost of goods and rounding. A sixth review is not authorized.

## 2026-12-28 - 06.07 and 12 execution order

[Receipt handling](phases/12-accounting-reports/TASKS.md) precedes integration of [split writer locks](phases/06-pos-sales-payments/REVIEW.md). Verify the frozen joint sources and retest after any integration. Resolve the raw SQL concurrency failure separately. Preserve pending attempts, unallocated sources, ledger history and personal task ownership. [Delivery void disposition](SALON-DEFECTS.md) is independent of the whole-batch rule.

## 2026-12-28 · Isolated candidate

Use the [phase-specific next actions](SALON-STATUS.md) with the [defect register](SALON-DEFECTS.md). First disposition the 40P01 lock cycle and failed tests. Preserve the rule against gift issuance discounts and allocate invoice discounts to ordinary items only. Continue independent checks without assigning new owners or modifying the 389 planning states.

## Reconciliation · 2026-12-28

The linked phase sheets list the primary P/U/B IDs for investigation along with source rows. 225 unchecked source rows and 94 rows without an I signal overlap. Neither group is a count of missing features. The 389 execution units retain their recorded states. No new assignment or admission.

| Phase | Immediate action | Boundary |
| --- | --- | --- |
| [00](phases/00-discovery/TASKS.md) | Trace the unproven clauses before requesting any queue transition. T006/009/013/014 have historical dispositions only. | PM must disposition historical holds. No new feature inferred. |
| [01](phases/01-foundation-setup/TASKS.md) | Prove setup can be repeated without duplicate defaults. Check branch restrictions at entry and dashboard. | Authenticated browser roles and setup fixtures. No confirmed product fix. |
| [02](phases/02-services-customers/TASKS.md) | Verify duration, buffer, assigned staff, stock separation and customer privacy from editor through POS. | Signed-in test data. No verified new defect. |
| [03](phases/03-staff-management/TASKS.md) | Reconcile unchecked 010 rows with existing files before coding. Demonstrate expiry dispatch using the approved scheduler. | Controlled storage, operator and scheduler receipts. Mock success cannot prove delivery. |
| [04](phases/04-appointments-booking/TASKS.md) | Validate the test-only UOM teardown fix. Reproduce the historical dual-message 503 case before changing UI. | T068 evidence correction on shared PR remains local. Browser and independent disposition open. |
| [05](phases/05-waitlist-deposits/TASKS.md) | Match 016:T007/T075/T076 to 033:T033. Keep the earlier cap and return-share mutation checks separate. | Scoped OQ-12 and operator receipts. Actual provider acceptance stays separate under PM-B6. |
| [06](phases/06-pos-sales-payments/TASKS.md) | Preserve the bank and discount repairs. Resolve the split-payment deadlock with the restaurant, DB and payment owners before financial sign-off. | P1 split-payment failure, unpublished changes and a new review decision. Do not deploy. |
| [07](phases/07-commission-engine/TASKS.md) | Reconcile effective service overrides, multiple performers and discount allocation against the stored statement. | Depends on checkout and GL. No independent feature cut from the shared work. |
| [08](phases/08-commission-statements/TASKS.md) | Reconcile period totals, approval, settlement and payroll consumption once per event. | Migrated fixture resolved setup failure. Signed-in export, settlement and payroll proof remain. |
| [09](phases/09-attendance-location/TASKS.md) | Check QR, correction audit and branch clock against the amended OQ-10 rule. Track the stale contract separately. | Real clock evidence deferred. Source notes alone cannot prove physical timing. |
| [10](phases/10-shifts-leave-overtime/TASKS.md) | Keep the real tenant helpers in the race tests. Verify roster, leave and overtime with payroll locks. | Shared T068 correction is local. Test harness repair is not final workflow acceptance. |
| [11](phases/11-payroll-advances/TASKS.md) | Validate Phase A on staging before integrating Phase B. Recover the original 032:T041 debate or obtain a recorded owner disposition. | Staging unavailable. F5 approval covers the patch only. T069 remains separate. |
| [12](phases/12-accounting-reports/TASKS.md) | Tie checkout, wallet, deposit, commission, advance and void to the same branch drawer and ledger. | Depends on the financial and payroll candidates. No combined receipt. |
| [13](phases/13-ui-security-performance/TASKS.md) | Verify role revocation, navigation, accessibility and keyboard focus. Inspect asynchronous act warnings before inferring defects. | Build and isolated browser walkthrough still required. |
| [14](phases/14-integrated-testing/TASKS.md) | Assemble one reviewed candidate after the affected fixes. Preserve the historical connected-day result as history. | No common candidate or current OQ-12 release and outbound-denial evidence. |
| [15](phases/15-device-acceptance/TASKS.md) | Schedule the deferred T100 operator run per device and action. Keep server-only trials as functional history. | Devices and operator. Timing deferred to pre-launch, never waived. |
| [16](phases/16-final-closure/TASKS.md) | Resolve T116, T117 and remaining upstream holds before T118. Record nine package decisions, PM-TEST-002, Item 22 and B7. | No release approval. A deployment-triggering merge requires scoped G8 separately. |

## Operational holds

The 12 blocked execution units are listed below. All other 377 units are BACKLOG. Six source tasks (T006, T009, T013, T014, T032, T068) have historical evidence but retain operational holds. Do not repeat completed work solely to remove a ledger mismatch.

| Phase | Blocked unit | Next disposition |
| --- | --- | --- |
| 00 | SALQA-033-T006 | Adopt the existing 033 disposition separately. |
| 00 | X-SALQA-033-T009 | Adopt the existing 033 disposition separately. |
| 00 | SALQA-033-T013 | Adopt the existing 033 disposition separately. |
| 05 | X-SALQA-033-T032 | Adopt the existing 033 disposition separately. |
| 11 | X-SALQA-033-T068 | Adopt the existing 033 disposition separately. |
| 15 | X-SALQA-033-T100 | Schedule the deferred T100 operator run per device and action. Keep server-only trials as functional history. |
| 16 | SALQA-033-T118 | Resolve T116, T117 and remaining upstream holds before T118. Record nine package decisions, PM-TEST-002, Item 22 and B7. |
| 16 | SALQA-ACCEPT | Resolve T116, T117 and remaining upstream holds before T118. Record nine package decisions, PM-TEST-002, Item 22 and B7. |
| 16 | PM-B7 | Resolve T116, T117 and remaining upstream holds before T118. Record nine package decisions, PM-TEST-002, Item 22 and B7. |
| 00 | S-SALQA-033-T014 | Adopt the existing 033 disposition separately. |
| 05 | S-SALQA-033-T033 | Match 016:T007/T075/T076 to 033:T033. Keep the earlier cap and return-share mutation checks separate. |
| 11 | S-SALQA-033-T069 | Validate Phase A on staging before integrating Phase B. Recover the original 032:T041 debate or obtain a recorded owner disposition. |

## Canonical queue

Use each phase contract and its original rows. These are checkpoints, not new duplicates of the unit IDs. Test leads and requirements join in [TRACEABILITY.json](TRACEABILITY.json). Resolve U first with a source trace or controlled reproduction. Resolve P clause by clause. A verified fix requires both failing and passing evidence.

| Contract | Priority | Responsible role | Requires | Next action | Status |
| --- | --- | --- | --- | --- | --- |
| [SAL-P00-MAP](phases/00-discovery/TASKS.md) | P2 | PM | source snapshot | Six historical dispositions reconciled in the decision register. Keep the operational holds until separate acceptance. Resolve unsupported clause joins individually. | PARTIAL |
| [SAL-P01-ACCESS](phases/01-foundation-setup/TASKS.md) | P2 | Agent 2 / T2 | 00, account and tenant fixtures | Capture fresh owner, cashier, receptionist and branch-limited journeys through dashboard and setup. Confirm entitlement and direct URL denial separately. | PARTIAL |
| [SAL-P02-CAT](phases/02-services-customers/TASKS.md) | P2 | Agent 2 / T2 | 01, catalog, price and customer grants | Prove service vs stock item handling and customer privacy with fresh list, editor and POS journeys. | PARTIAL |
| [SAL-P03-FILE](phases/03-staff-management/TASKS.md) | P2 | Agent 2 / T2 | 01, HR scope, isolated object storage | Check browser upload, replace and delete, expiry notifications and role denials. Keep real storage acceptance separate. | PARTIAL |
| [SAL-P04-CLEAN](phases/04-appointments-booking/TASKS.md) | P1 | Agent 2 / D1 + independent T3 | 02, 03, attendance calendar | UOM teardown repaired and PG booking reruns complete. Review the evidence and perform the preview, move, cancel and checkout browser journey. | PARTIAL |
| [SAL-P05-HOLD](phases/05-waitlist-deposits/TASKS.md) | P1 | Agent 2 / T2 | 04, shifts, PAY, OQ-12 loopback substitutes | Reconcile T033 against JOB #65d local OQ-12 simulation and the operator matrix. Keep actual provider acceptance separate under PM-B6. | HELD |
| [SAL-P06-GIFT](phases/06-pos-sales-payments/TASKS.md) | P1 | Agent 2 / D1 + independent T3 | 01, 02, PAY, GL, customer credit, inventory | Require unchanged bank mapping and valid type under lock, no voucher or wallet side effects on refusal, reject discounts on issuance and allocate invoice discounts only over ordinary lines. Recheck void and replay. Outside 033 US3 and US5. | PARTIAL |
| [SAL-P07-RULE](phases/07-commission-engine/TASKS.md) | P2 | Agent 2 / T2 | 02, 03, 06, HR and GL | Compare effective plan and split amounts against the persisted statement, including late reversal and stale plan rejection. | PARTIAL |
| [SAL-P08-NET](phases/08-commission-statements/TASKS.md) | P1 | Agent 2 / T2 | 07, GL, 11 integration | Use comm78 and migrated SALON46 as scoped proof. Reconcile the statement PDF, payment and payroll consumption with period-close results on an integrated revision. | PARTIAL |
| [SAL-P09-CLOCK](phases/09-attendance-location/TASKS.md) | P1 | Agent 2 / T2 | 03, branch time zone and OQ-10 | clock09leave10ui13 covers manager corrections, policy and recovery on 56d90481. Check browser denial and audit read-back. Physical timing remains P15. | PARTIAL |
| [SAL-P10-RACE](phases/10-shifts-leave-overtime/TASKS.md) | P1 | Agent 2 / D1 + independent T3 | 09, payroll periods and manager grants | Review the repaired PG preconditions, then verify leave and overtime in a signed-in journey. Component and decision checks passed in clock09leave10ui13. | PARTIAL |
| [SAL-P11-PAY](phases/11-payroll-advances/TASKS.md) | P1 | Agent 2 / T2 | 08, 10, HR, GL | Verify Phase A slip parity on staging before integrating F5. Reconcile T041/T069 including original process evidence. | HELD |
| [SAL-P12-BOOKS](phases/12-accounting-reports/TASKS.md) | P1 | Agent 2 / T2 | 05, 06, 08, 11, GL | Reconcile drawer, branch and vouchers on the integrated candidate. Confirm statement, advance and void effects exactly once. | PARTIAL |
| [SAL-P13-VIEW](phases/13-ui-security-performance/TASKS.md) | P2 | Agent 2 / T2 | 01–12 affected pages, production build | clock09leave10ui13 covers navigation and component cases. Browser layouts, measured timing and device checks remain open. | PARTIAL |
| [SAL-P14-DAY](phases/14-integrated-testing/TASKS.md) | P1 | Agent 2 / T2 | 01–13, controlled PostgreSQL and local substitutes | Obtain revision-specific OQ-12 release and prove network isolation before provider simulation. Repeat both locales on an integrated revision with sanitized evidence and teardown. | HELD |
| [SAL-P15-PHONE](phases/15-device-acceptance/TASKS.md) | P1 | Agent 2 / T2 + operator | 09, OQ-10, operator and two physical phones | Collect denominators, failures, versions, operator sign-off and anonymized timing sheets. Do not substitute desktop emulation. | HELD |
| [SAL-P16-GATE](phases/16-final-closure/TASKS.md) | P1 | PM | 00–15, CI and owner dispositions | Reconcile per-candidate gates, close all nine package acceptances and PM-TEST-002, then obtain PM Item 22 and B7 disposition. Keep production G8 separate. | HELD |
