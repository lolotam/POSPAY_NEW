# Salon checkpoint • 2026-12-29

## 2026-12-29 - R8 recovery and independent retests

Base 6b789bd377d80794aaa8927023858b2922ab8f4c. These results supersede earlier entries only for the named candidates. The two authorized R8 reviews on 6bbe384f and 93dd8a3c are consumed. Sol requested changes on both and Neon approved both. Neither disposition transfers to a new revision. No release or acceptance change.

- [PR #564 (SAL-P12-BOOKS / 06.07)](https://github.com/lolotam/POSPAY_NEW/pull/564) P2. A single cancelled journal source could report a no-op success for 0.002 KWD against 0.001 outstanding. Same tests passed 52/53 before and 53/53 after the guard in 0c1b4b77. The valid 0.001 no-op remains. TypeScript and scoped lint passed. [CI on 0c1b4b77](https://github.com/lolotam/POSPAY_NEW/actions/runs/52509281379) passed all 16 Jest shards and ci-gate. The ordered projection with #563 (06.07) ed0a663a and #565 (SAL-P12-BOOKS / 06.07) 38d5bd13 produced tree 9db9007db57a1f20b20f00d3788344ae719554a8. All 274 adjacent tests passed including purchase coverage. PostgreSQL 18.7 split and offline credit passed 24/24 each. Keep integration order and require fresh main comparison.
- [PR #567 (SAL-P01-ACCESS / SAL-P02-CAT)](https://github.com/lolotam/POSPAY_NEW/pull/567) P1. A late payment detail response could enable submission after a successful payment and failed refresh. The independent test stopped after one simulated POST. The initial fix also stalled on a hung same-sale GET or JSON body. Final controls restored the fresh 20 balance and ignored late 30. P2 customer sections now recover independently after HTTP, transport or body failures. PM published 6fb6de5e after TypeScript passed. Frozen sales ebee605e and customers 10983286 passed 93/93 in eight suites, including 24 customer tests. After correcting the old-b fixture type alone, the same 24 passed again. A component browser check used synthetic loopback reads. A deliberately incomplete vehicle response produced ERR_ABORTED after 60 seconds. A sales 500 produced one console error. Each retry requested only its failed section and showed fresh data without stale rows. Full application browser verification remains open.
- [PR #562 (010:T077)](https://github.com/lolotam/POSPAY_NEW/pull/562) sibling receipt on 08a0eb89 reports R9 dual approval, green CI and 59/59 on projection c702cdce906981586b7bba62d9eb4cdd7fdb7212. The following main refresh supersedes this pre-merge receipt. [PR #555 (033 T069 F5)](https://github.com/lolotam/POSPAY_NEW/pull/555) still requires Phase A staging.

### Main refresh and targeted checks

- [PR #562 (010:T077)](https://github.com/lolotam/POSPAY_NEW/pull/562) merged under the sibling's scoped G8 at [3d4c1239](https://github.com/lolotam/POSPAY_NEW/commit/3d4c123967571f45ad056938b9f0ee6727023704). PM fetched the commit and matched parent 6b789bd3 and tree c702cdce906981586b7bba62d9eb4cdd7fdb7212. Seven staff navigation and test files changed. No migration delta. The sibling reported [push CI](https://github.com/lolotam/POSPAY_NEW/actions/runs/52513576154) green, Dokploy done at 11:54:03 UTC, public health and login HTTP 200, 543/543 in 18 suites, 148/148 and 20 visual scenarios. Counts may overlap. No authenticated production test.
- [PR #567 (SAL-P01-ACCESS / SAL-P02-CAT)](https://github.com/lolotam/POSPAY_NEW/pull/567) on 6fb6de5e over the previous base 6b789bd3 built offline at tree ddda24a923a01ff6c8b1020ece3d3e00c25ab3ac. Webpack, TypeScript, 481/481 static pages and server.js succeeded. Pricing logged the expected unavailable annual plan with no DATABASE_URL. This build predates the accessibility fix and the staff merge.
- The independent EN and AR controls isolated a missing announcement when a related section failed. On 6fb6de5e, 24/26 passed. The identical test blob b7d93c70 passed 26/26 after the localized alert and SDK retry button change (page blob 109e5d51). Scoped ESLint passed. T3 Preview retained 16 before/after component captures in EN and AR at 390, 820, 1024 and 1440 px. An injected sales 500 produced one console error per language. A single retry fetched only sales and the correct invoice returned. The alert was removed. At the three narrower widths the button measured 44 px high. These were synthetic loopback component checks with mocked providers, not a full browser login or a physical screen reader test.

The ordered projection on 3d4c1239 is 9bc07be55276b4d62ae83c80cc95d454ee2c59ea. Comparing with tested tree 9db9007d showed only seven staff navigation and test files changed. No additional database run is counted. All three financial PRs still require their own delivery gates.

### Connected QA on disposable fixtures

The sibling verified the merged staff build (481/481 and server.js). Their isolated Arabic staff journey reached the document page and its API. A different-company English journey requested neither. Both recorded two successful updates and three read notifications. Local CSP, console and navigation cancellations remain diagnostic evidence.

- [PR #567 (SAL-P01-ACCESS / SAL-P02-CAT)](https://github.com/lolotam/POSPAY_NEW/pull/567) pushed a28b5de3a9e69dbff7fd6bbee36919031a86ac88. [CI](https://github.com/lolotam/POSPAY_NEW/actions/runs/52516036805) passed 16/16 Jest shards and ci-gate. A separate local build of the projected tree d252a779dde60edcf54fc2442b948989017eb197 over 3d4c1239 passed TypeScript, 481/481 pages and postbuild. The offline build logged unavailable annual pricing without a database. On disposable PostgreSQL 18.7 after 193 migrations, Chromium EN 1440 and AR 390 entered through the tenant login. Switching between two synthetic customers produced four successful reads on the first customer and an injected sales 500 plus three successful reads on the second. Enter retried only sales and cleared the error after HTTP 200. Immediate navigation produced aborted requests and Arabic WebSocket and fetch diagnostics. A settled navigation control also checked search Alpha, Beta and clear, including disappearance of the old result. Both languages passed with only the expected injected resource error. No hosted login, payment or real device.
- [PR #573 (SAL-P01-ACCESS / SAL-P13-VIEW)](https://github.com/lolotam/POSPAY_NEW/pull/573) at ee7e109e. Native Chromium on disposable PostgreSQL 18.7 checked EN 1440 and AR 390 after tenant login. The initial harness read network idle too early. The next expected five widget GETs but excluded the configuration GET. After counting all six, both languages held focus after Enter and returned exactly one configuration, one number-card, two quick-list and two chart-data responses, all 200. No console error or failed API in either run. Cancelled route prefetches are recorded separately. JS transfer 711,352 bytes in 47 resources before and after refresh. A separate control on d252a779 used the unchanged old workspace renderer and lost focus twice. The control includes other shell changes, so no causal transfer-size claim. Sol and Neon independently approved R1 on ee7e109ed7cbbcff3fbe2691b7608b5127b4cdf2. The merge projection over 3d4c1239 is 0b55208b16e5324012e095a09ddf2b1f97baccad, with six UI and test files, 193 existing SQL migrations and no migration delta. No integration or G8 at capture.

### Sales list and collection recovery

[PR #576 (SAL-P06-GIFT / 06.01)](https://github.com/lolotam/POSPAY_NEW/pull/576) at 1863c9a50b65afc6f39b65b394d1f510b0092154 on 3d4c1239. Independent Jest blob 97a1f28063534cf34e29fedbeb249658219a04f2 passed 4/4 within 40/40 after two failures on main. Scoped ESLint, TypeScript and diff checks passed. R1 Sol and Neon approved. To address the attribution coverage note, a separate exact-text matrix passed 8/8 on this same head. For both routes use a pending sale with paymentMethod null and paymentMethods empty. Cross customer present or absent with creator present or absent. Expect exactly Customer One, Walk-in Customer, Customer One | Cashier or Walk-in Customer | Cashier, with an enabled collection button. No trailing separator or substitute creator. This supplementary check is separate from CI.

The [customer branch](https://github.com/lolotam/POSPAY_NEW/pull/567) at a28b5de3 plus this correction on 3d4c1239 produced local tree 7365b0592ecf4aa23e2077ab7a53438320c522bc. All source, message and migration blobs matched. Offline webpack, TypeScript, 481/481 and server.js passed. Annual pricing was unavailable during the offline build without DATABASE_URL. On disposable PostgreSQL 18.7 after 193 migrations both invoices had null created_by and no linked customer. Chromium EN 1440 and AR 390 used separate synthetic invoices and a local open shift. In each case the dialog opened at 30.000, one cash payment POST returned 200, a deliberate GET 500 disabled collection and retry restored 20.000. SQL verified one payment of 10.000 and 20.000 due per invoice. Both consoles reported the injected resource and pagination failure. Navigation also recorded aborted requests, including subscription and sales in Arabic. No uncaught exception in either run. No hosted writes, provider transaction, post-merge claim or package acceptance.

## 2026-12-29 - Main 6b789bd3

Reconciled payment and journal replay, refreshed the financial chain on 6b789bd3 and verified customer timeout recovery on the local component harness. See [results by revision](SALON-TESTING.md). No follow-up integration or acceptance credited.

[PR #552 (SAL-P04-CLEAN / SAL-P10-RACE)](https://github.com/lolotam/POSPAY_NEW/pull/552) was squash-merged from cbb2e87d after Sol and Neon approved R9 and the owner authorized this revision only. The [main commit](https://github.com/lolotam/POSPAY_NEW/commit/6b789bd377d80794aaa8927023858b2922ab8f4c) has parent cf8ed59b and tree 7c8037282992569ccef135bf87883305a73d676a, identical to the pre-merge projection. The [main run](https://github.com/lolotam/POSPAY_NEW/actions/runs/52495700852) passed typecheck, lint, 16/16 Jest shards and ci-gate. Related selection was skipped on the full path.

Dokploy completed its normal deployment at 10:06:01 UTC. The public app health endpoint returned HTTP 200 and status ok. All 193 migration timestamps and hashes matched the Git inventory before and after deployment. No manual migration, configuration change or production mutation test. Isolated PostgreSQL 18.7 passed booking 29/29 and leave/overtime 83/83. GL and font checks passed 14/14. These are checks on the merged fixture and documentation change. Full Salon acceptance remains open.

## 2026-12-29 - Dashboard read lifecycle

Main at capture was `cf8ed59b`. [PR #573 (SAL-P01-ACCESS / SAL-P13-VIEW)](https://github.com/lolotam/POSPAY_NEW/pull/573) at `ee7e109e` fixes obsolete widget reads and keeps keyboard focus visible during refresh. Independent focused tests passed. Local Windows build and [full CI](https://github.com/lolotam/POSPAY_NEW/actions/runs/52486933458) passed. Component browser evidence uses synthetic data. Dual independent review remains open. Integrated account journeys remain open. No release approval, main integration or phase acceptance is implied. On local tree `4f913d6e24c1868faba39e4faac3199d60bd3b91`, combined reconciliation, split and cancellation checks passed 24/24 offline credit and 24/24 split on PostgreSQL 18.7 plus 266/266 adjacent tests. Adding the gift changes produced `de47267fb292a18bd44955430a6ea5cf1789ff23`, with 126/126 additional checks. Overlapping runs on different trees must not be added together. See [test boundaries](SALON-TESTING.md).

## 2026-12-29 - Customer verification follow-up

- Review R8 of 8899bc15. DeepSeek approved with a digest attribution note. Sol requested correction of AC-01 evidence. The [test ledger](SALON-TESTING.md) separates the earlier container check from the visible-number run and records the new isolated negative control. Only the evidence changed. No approval transfers to a replacement head.

- SALON-CUST-003 with the corrected spec from fe6273b2, SHA-256 ef29be3d3d88154159269fa0de4638e42d92c8ccd775a5ad482c5db04a7cfcc7. Header phone element visibility is now required. Isolated Chromium on 666ec242 passed 4/4, synthetic count 4 to 5. HTTP 200 x1148 and 304 x18, 221 aborted requests, eight warnings and 19 console errors. This is the earlier app, so it cannot certify request recovery. Both isolated containers returned to stopped. TypeScript and scoped ESLint passed.
- SAL-P01-ACCESS / SAL-P02-CAT on f5ae9b71: 25 passed and two independently reproduced failures. Awaited recovery completed early and A's sales persisted under B on partial HTTP 500. On 635b237e the caller follows replacement reads, and related collections are keyed to customer identity. Independent 32/32 including WebSocket control, partial failures for all four collections and late superseded reads. The coordinator's 56/56 before the extra cases overlaps those suites. Separate six-suite 32/32 on payments, voids, pending counts and returns. A local Jest probe with the real sales page and paginated hook, simulated network and clock found the dialog absent before replacement on f5ae9b71, visible until replacement with one POST on the correction. Final TypeScript and ESLint passed. No live payment or hosted login.

## 2026-12-29 - Resumption after provider interruption

- Remote main verified at `cf8ed59b98a5696f79953ce8cdaced8584232e2b`. The transport interruption and provider exit 3221226505 interrupted local checks. Neither is a reproduced application defect.
- [PR #563 (06.07)](https://github.com/lolotam/POSPAY_NEW/pull/563) published at `9c08c64d5b94c60ae14689f112dfc99f7b96cd7f`. Independent local PostgreSQL 18.7 on ab3cd164 plus the final test file (SHA-256 `a5f9f5b1ed7b28d76d3c209f1f460a2b069b498837172c9e8fc0ca5cbb7a9355`): 23/23, no skips. The 22/23 run sent an unsupported posOpeningEntryId to the completion PUT. Removing it exercised the actual handler without relaxing order, balance, or delivery cancellation assertions. The tested file matches the published content. Review R5 consumed. No merge.
- Workforce verification on 5b3162df: 31/31 isolated checks in five temporary suites after correcting test assumptions (leave cursors, QR clock, roster, location, overtime). No physical or browser credit.
- Login inspection on the production-backed test hostname: Arabic RTL at 390 and 1280 CSS px, HTTP 200, required email and password controls, no horizontal overflow or HTTP 4xx/5xx in the recorded resource timing entries. No credentials submitted, no signed-in acceptance, no deployed revision inferred.
- Previous PR review counters remain in effect. No G8 approval carries forward. The implementation team retains 010:T077.

## 2026-12-29 - Candidate freezes, dual approvals and joint PG 18.7 proof

- Completed independent baseline QA audits on `340ab11a` for Phases 01/02 (400 tests, 0 correctness blockers; console/abort hygiene split to PR #567) and Phases 09/10 (682 + 21 + 7 + 2 Kuwait TZ boundary tests, 0 defects).
- Shipped and obtained R2/3 dual approval + CI 22/22 on [PR #566](https://github.com/lolotam/POSPAY_NEW/pull/566) (`f6c58b8b`, SAL-P13-VIEW) and R3/3 dual approval + CI 22/22 on [PR #565](https://github.com/lolotam/POSPAY_NEW/pull/565) (`38d5bd13`, SAL-P12-BOOKS).
- Completed cross-family Heavy plan challenge (Sol + Neon) and zero-migration PG 18.7 `40P01` fix on [PR #563](https://github.com/lolotam/POSPAY_NEW/pull/563) (`ab3cd164`), achieving 21/21 real PG 18.7 (zero `40P01`) and CI 22/22 passed; verified jointly with [PR #564](https://github.com/lolotam/POSPAY_NEW/pull/564) (`5ac68119`, CI 22/22) and [PR #565](https://github.com/lolotam/POSPAY_NEW/pull/565) (`38d5bd13`) on `340ab11a` (75/75 + 21/21 real PG 18.7).
- Froze R5 fixes on [PR #553](https://github.com/lolotam/POSPAY_NEW/pull/553) (`64df9d69`) and R3 fixes on [PR #567](https://github.com/lolotam/POSPAY_NEW/pull/567) (`4a0120be`), preserving strict review-round caps and G8 separation.
- Coordinated cleanly with sibling UI thread (`567d6f30`): PR #562 (`010:T077`) and separate `AnalyticsConsent` language follow-up remain exclusively with that thread; PR #566 (`f6c58b8b`) remains owned here.

## 2026-12-28 - Financial corrections after main 340ab11a

[PR #564 (SAL-P12-BOOKS / 06.07)](https://github.com/lolotam/POSPAY_NEW/pull/564) at 1aefc42f enters R3 after correction of duplicate-source overage, credit selection and snapshot consistency. Pair with [PR #563 (06.07)](https://github.com/lolotam/POSPAY_NEW/pull/563) at 6f1acb37, then validate [PR #565 (SAL-P12-BOOKS / 06.07)](https://github.com/lolotam/POSPAY_NEW/pull/565) at 38ffde28. R1 for cancellation requested a translated work-order refusal and more independent boundary coverage. No finance integration until the joint check, reviews, CI and scoped G8.

[PR #553 (SAL-P06-GIFT)](https://github.com/lolotam/POSPAY_NEW/pull/553) at 59ea6a43 received two R5 change requests. Address mixed tender tax, partial returns, issuance identity, locked funding type, cost of goods and rounding. A sixth review is not authorized.

## 2026-12-28 - SAL-P16-GATE integrated and deployed

[PR #560 (SAL-P16-GATE)](https://github.com/lolotam/POSPAY_NEW/pull/560) merged into main at [340ab11a](https://github.com/lolotam/POSPAY_NEW/commit/340ab11a8a5635df28823e0a9534cee92e0c7e15). Only the GET handler signature changed. The tree `7c6783f295bcae336b26e692e0c0d0e3722d8365` equals reviewed `fd93ba175a1d633478fc03a0caef1010cd160340` (two approvals, 481/481 build routes). Scoped G8 consumed for this PR only. Read-only migration comparison before and after found 193/193 matching timestamps and hashes through 0192 with no pending entries. Normal Dokploy finished at 20:38:59 UTC, app health returned HTTP 200. No operator migration or settings change.

[Main CI](https://github.com/lolotam/POSPAY_NEW/actions/runs/52379384241) passed lint, typecheck, 16/16 full Jest shards and ci-gate. Related-only selection was skipped. Local merged archive passed 90/90 across six delivery suites, with a separate overlapping 28/28 settings run by the T077 team. Do not sum these. This closes the build-signature correction, not the full Salon day, package acceptance or T116.

## 2026-12-28 - Sale void decision

The owner requires the accountant to release any live accounting allocation before a sale may be voided. Ordinary cancellation stays available under existing rules. This is independent of the batch rollback rule. Reproduced on the original delivery invoice and the combined candidates. See [phase 12](phases/12-accounting-reports/ACCEPTANCE.md).

## 2026-12-28 - Owner rollback rule and R4

PM reproduced stale receipt acceptance and implemented the owner rule through DeepSeek with independent GLM cases in [PR #564 (SAL-P12-BOOKS / 06.07)](https://github.com/lolotam/POSPAY_NEW/pull/564). Verified PostgreSQL 18.7 rollback/replay, including committed and abandoned protection. Owner authorized exactly one R4 review of [PR #563 (06.07)](https://github.com/lolotam/POSPAY_NEW/pull/563). Published the probe correction only to the topic branch. [Evidence](phases/06-pos-sales-payments/TESTING.md). No merge, deployment or production database access.

## 2026-12-28 - Second opening and staff findings

The direct-cash risk is now reproduced on both heads. A scratch SQL adapter control returned 200/409 after narrowing order locks. It also intercepted setup queries and is not application verification. Sol and Neon R2 on c6406ce4 apply only to the earlier later-protection change. T077 needs repairs despite the successful five-input run. No further review authority inferred for the closure PR.

## 2026-12-28 - R1 retest and financial hold

The 06.07 regression was rerun on c6406ce4. Both new cases passed. The original SQL deadlock and the independent cash-first and pending-attempt findings keep the gate open. [P06 evidence](phases/06-pos-sales-payments/TESTING.md). The separate 67-suite staff rerun passed, excluding this change.

## 2026-12-28 - 06.07 and T077

Opened [PR #563 (06.07)](https://github.com/lolotam/POSPAY_NEW/pull/563) as a draft for the later protection lock correction on ce1cbb70. [06.07](phases/06-pos-sales-payments/TESTING.md) remains held at 17/18. Added the separate [T077](phases/03-staff-management/TESTING.md) receipt. No integration, deployment, production migration or phase closure.

## 2026-12-28 - Peer handoff

Interim T077 and SAL-P16-GATE receipts in [staff testing](phases/03-staff-management/TESTING.md) and [release testing](phases/16-final-closure/TESTING.md). T077 stays with the separate UI owner. No duplicate assignment.

## 2026-12-28 - 06.07 application reproduction

PM retained sole QA coordination for the financial correction on `fix/salon-split-reconcile-lock-order` from `4a701e2c`. Separate from PR #553 (SAL-P06-GIFT). One application writer only after the Heavy plan challenge and independent failing control. GLM owns the test only. The T077 team owns its notification/navigation scope and isolated browser resources. No change to review counts, staging, G8 or release acceptance.


## 2026-12-28 · Isolated candidate

PM used GPT-6.3 Astra High. A/C/D ran with GLM-5.3-Flash, B and fixture repair with DeepSeek V4.1 Flash. GPT-6.2 Sol challenged the lock plan. No extra round on the three input PRs. The independent Next build repair entered R1 separately. The local PG 18.7 installation applied 193 migrations in an empty disposable database. Only loopback was present, with ENETUNREACH in Node and ERR_NAME_NOT_RESOLVED twice in Chromium. No host port. The first diagnostics preload failed at startup. The first export lacked Git metadata. Both attempts were invalid and excluded. A temporary Git commit identified the assembled test tree only. See [current results](SALON-TESTING.md) before older entries. No activation, branch merge, public issue or deployment.

## Reconciliation · 2026-12-28

Status-only pass on docs/salon-closure-00-16 at 2ed3e8c3. Read the existing 17 phase folders and source crosswalk. Checked pospay main 4a701e2c, open heads and CI, 96 source fingerprints, original receipts, branch diffs and the 20-file PM manifest. See [candidate ledger](SALON-STATUS.md) and [test boundaries](SALON-TESTING.md). The T2 controls and D1 changes have PM results only on the latest local patch. GPT and Gemini verdicts apply to their named heads.

Updated the eight existing central records and 85 phase pages. No task transitions, source edits, application test runs, new review, commit, push, merge, migration or deployment in this reconciliation. Earlier entries below retain their original revision context.

## Earlier work

Source main at 4a701e2c2acf4fe57953a9cdb2b7e7fad9e70672. PM used an isolated test database. No live access or customer data changes.

1. Compared source tasks and success criteria with registry and original files. Indexed 315 numbered scenarios. Cross-checked merged historical PR heads for 425, 448, 449, 467, 498, 549 and 550. No original pre-implementation debate established by an absent keyword.
2. Validated migration numbering. Ran drizzle-kit check and generation on a shadow copy. Verified no generated changes, retained warning disposition. No production migration.
3. Reproduced booking and leave harness failures. Updated only calendar.pg.test.ts, workorder-lock-inversion.pg.test.ts, leave-decisions.pg.test.ts and overtime.pg.test.ts. See [test ledger](SALON-TESTING.md). No runtime behavior inferred from a harness edit.
4. Reproduced gift-only discrepancy independently with PGlite. Escalated separate Heavy scope per handoff. No backfill.
5. Use PR metadata for commit and review status. This capture precedes final candidate, merge and rollout. Update evidence on changed scope only.

## Follow-up evidence

The initial fixture head 68b276e9 received independent review. Both reviewers found the fixture boundaries sound. Corrected the two timing populations, operator scope, stale queue, digest normalization and false persistence token. The separate af00b109 candidate passed scoped checks. Gift-inclusive tax, mapping consistency and additional coverage were returned for correction. Neither candidate is recorded as accepted or deployed.

## 2026-12-28 follow-up

Reconciled six historical source dispositions without advancing registry states. Split shared checks under P01, P02, P07 and P12. Recorded separate gift, payroll, staff, attendance, setup, commissions and reporting [rechecks](SALON-TESTING.md#2026-12-28-scoped-rechecks). See [candidate dispositions](SALON-STATUS.md#2026-12-28-separate-candidates). No production operations.

R4 evidence correction for X-SALQA-033-T068 — replaced the outdated execution claim in the planning unit with dated station references. Historical source disposition and operational hold remain distinct. No new test run, approval or delivery inferred.

### PR #552 (SAL-P04-CLEAN / SAL-P10-RACE) · shared round 4

One authorized read-only round on 2ed3e8c33131049a9983026fa1d07ddb6f66edb7 against 4a701e2c2acf4fe57953a9cdb2b7e7fad9e70672. Gemini 4 Neon High approved. GPT-6.2 Sol High requested changes for the P2 inconsistency in X-SALQA-033-T068. Both found the scoped test harness sound. The coordinator confirmed that the published unit still contradicted the [historical receipt](SALON-ACCEPTANCE.md#pm-reconciliation-of-the-six-source-differences). The local correction distinguishes executed checks from the planning hold. T069, 032:T041 and staging remain open. Neither verdict covers the local edits. No further round, publication, integration or deployment authorized by this decision.

### 2026-12-28 · independent work continues

The owner confirmed no staging environment is available. Phase A is a pre-merge hold on PR #555 (033 T069 F5) only. Local verification of independent scenarios continues. The owner authorized one read-only shared R4 on PR #553 (SAL-P06-GIFT), 56d90481fa9d7ce4af6fa1b1a1caf821b474e681. Requested independent GPT-6.2 Sol High and Gemini 4 Neon High verdicts after verifying the free-line, priced-line and midnight receipts. No authorization for spending, merge, publication or deployment.

### 2026-12-28 · R4 disposition

PR #553 (SAL-P06-GIFT) held after the split verdict on 56d90481. PM reproduced the lock regression on native PG and confirmed two inherited discount discrepancies. See [controls](SALON-TESTING.md#r4-bank-reclassification). No new review, publication, merge or production operation.

### 2026-12-28 · Independent of Phase A

PM completed twelve [local batches](SALON-TESTING.md#remaining-inventory-runs) on 56d90481 without changing the supervised payroll hold. 169 additional test paths, 1,838 passes, 0 failures and 0 skips. Seven browser files and the earlier isolated attendance check remain outside this result. No registry status changed.

### 2026-12-28 · Bank repair verified locally

SAL-P06-GIFT now checks the prepared bank ID under the existing ledger lock for both voucher paths. See [local tests](SALON-TESTING.md#local-r4-correction). The original gift and bank findings remain on hold for financial disposition and reviewed delivery. No change to main, task ownership, autoDeploy or any production data.

### 2026-12-28 · Owner decision on discounted issuance

SAL-P06-GIFT (Heavy). Reject gift-card line discounts. Invoice discounts apply only to ordinary lines after their own discounts. Example: 10.999 KWD issuance plus 2.000 merchandise at 10% yields 0.200 discount. Neither the card nor a delivery fee funds that discount. Redemption as tender is unaffected.

PM confirmed both discounted gift-only cases still succeeded on 56d90481 plus the local bank repair. Independent GLM challenge identified a now-ineligible fee-offset fixture and the need to check order splits, commissions, tax and linked refunds. Replace the impossible positive case with rejection plus valid delivery settlement. Roll out the API and cashier changes together after review, CI and G8. If inconsistent, stop affected checkout and roll back the scoped change through reviewed delivery. No automatic data repair or migration. No extra review round was started.

### 2026-12-28 · SAL-P06-GIFT local retest

D1 applied tenant catalogue classification to the register, scanned items, sales API, restaurant pricing and settlement, commission discount weights and partial returns. T2 authored targeted cases. PM verified the stable digest and 573/573 selected cases across 33 files plus 46/46 in the adapted native run. [Receipts and limitations](SALON-TESTING.md#issuance-discount-exclusion). Separate native checks 21/22. Split gateway deadlock reproduced on unchanged base. Preserve sale, invoice and order constraints. Keep this slice open pending the independent concurrency fix, browser and full checks, owner-authorized further review, exact-head CI and G8 before any production trigger. Remote gift head still 56d90481, main still 4a701e2c. No commit, push, migration change or deploy.
