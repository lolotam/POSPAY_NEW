# QA ledger

## 2026-12-29 - Main 3d4c1239

See [connected QA](WORK-LOG.md#connected-qa-on-disposable-fixtures) for fixture boundaries, revisions and failed controls. Results overlap and must not be added.

| Tested tree or head | Evidence | Limit |
|---|---|---|
| 3d4c1239 | Staff navigation post-merge. Build 481/481, 543/543, 148/148, AR destination and EN other-company refusal. | Sibling receipt. Separate operator acceptance remains open. |
| a28b5de3 and projection d252a779 | 26/26 customers, AR/EN keyboard retry and localized alert. Full application login, search and partial failure recovery. | Intentional sales 500. Rapid navigation diagnostics remain recorded. |
| ee7e109e | Both real application dashboard refresh runs retained focus with six successful workspace reads each. | Different shell in negative control. Component matrix and real device checks remain distinct. |
| 0c1b4b77 and projection 9db9007d | 53/53 includes the cancelled journal correction. 274/274 adjacent and 48/48 PostgreSQL 18.7 on the previous main projection. | New main only changed unrelated staff navigation and tests. Refresh before integration. |

## 2026-12-29 - Main 6b789bd3

The first local recipe correction passed 45/45 in Orders and Split Kitchen. Two additional return cases then exposed over-restoration. A single 0.005 kg outbound movement was applied twice on a full return (100.005 instead of 100.000 kg) and fully consumed on a single-line return. On 49e5c059 the full return restored one 0.005 kg movement to the original warehouse. Replay added none. A single returned line could no longer claim the full group. The independent rerun passed 47/47. A separate six selected B9 controls passed, with 53 outside that filter. On projection 00a442132e68afa915e34272776749d80c8bf335 with the financial chain, the native PostgreSQL 18.7 split suite passed 24/24. These results overlap earlier checks. Equal-face gift identity and the discount remainder still block acceptance.

Local tree b55c4a7785c22a603af041a9e8938737dbd1313e combines main 6b789bd3, 6bbe384f, ed0a663a and 38d5bd13 in that order. PostgreSQL 18.7 passed 24/24 offline credit and 24/24 split tests in disposable databases. Twelve adjacent suites passed 272/272. No skips. Gift changes excluded. On 6bbe384f the exact exhausted 0.001 KWD payment-entry and journal-entry replays returned 200 with zero new allocations and stable balances. Changed amounts and duplicate lines rolled back. The isolated 51/51 purchase result overlaps the combined 272/272.

For 93dd8a3c on main 6b789bd3, projection fa71fcf78a5f5cd9c3efe1c1fcc007daeb9ca2ea passed the offline webpack build with TypeScript, 481/481 generated pages and server.js. A cross-drive dependency link caused the first build to fail. The retry used dependencies on the same drive with matching lockfile. In T3 Preview, the real customer page and pagination hook ran with stubbed layout and synthetic loopback HTTP. Two intentional sales 500s and one unfinished vehicle JSON body each left three healthy sections visible without previous client data. The hook timed out and a manual retry loaded fresh data. The console recorded the injected 500s and timeout. Network logs show three aborted attempts and one cancelled vehicle read on selection change. Docker isolation inspection timed out. The integrated browser rerun remains open.

Dokploy completed its normal deployment at 10:06:01 UTC. The public app health endpoint returned HTTP 200 and status ok. All 193 migration timestamps and hashes matched the Git inventory before and after deployment. No manual migration, configuration change or production mutation test. Isolated PostgreSQL 18.7 passed booking 29/29 and leave/overtime 83/83. GL and font checks passed 14/14. These are checks on the merged fixture and documentation change. Full Salon acceptance remains open.

The first booking run had three 5000 ms cleanup timeouts during concurrent builds. The same two suites passed with the same timeout after contention subsided. The first GL/font invocation stopped on shell stderr handling and had no Jest result. The recorded rerun captured both streams. Do not add retries to totals.

On 91979775, a successful payment followed by exhausted refresh attempts left old rows actionable. A poll 500 ms later removed the timeout before fresh data. One hanging customer fetch or JSON body hid three completed sections. Independent probes failed 4/6 with two controls. On the files committed as 93dd8a3c, unchanged probes passed 6/6 and permanent suites passed 41/41. Counts overlap. Retry issued a GET only, with one synthetic payment POST. These are local Jest checks.

Before the purchase follow-up, 4f913d6e combined 7dff8a54, ed0a663a and 38d5bd13 on cf8ed59b. PostgreSQL 18.7 credit and split each passed 24/24, with 266/266 adjacent checks. Adding 4b7290bc yielded de47267f with 126/126 adjacent checks. Neither projection includes later local fixes.

## 2026-12-29 - Dashboard read lifecycle

Sol reproduced 5 failures on `cf8ed59b` and 2 active-error controls passed. DeepSeek changed four client files. Sol repeated the same test (SHA-256 `57743f74857f4363afcf0db87327db534fbb2aed4c128ab1806b2b6b0b675737`) on the files committed as `ab96ef66`. All 7 lifecycle tests passed, included in 68/68 across 8 suites without skips. These counts belong to the initial lifecycle candidate. Persisted page transitions were simulated. Keyboard activation dropped focus with native disabled. The SDK follow-up on `9557c5dc` passed 71/71 in nine suites, including unchanged lifecycle and three new keyboard tests. Independent QA on the renderer committed at `ee7e109e` passed the 10/10 focused tests and verified 64/64 focus measurements across AR/EN, 390/820/1024/1440, light/dark, theme on/off and idle/pending. Minimum 4.28:1. Checked eight pending screenshots at 390. Runs overlap. Chromium component fixture used the actual renderer, controls, dashboard and scope guard with synthetic providers and data. All eight scope journeys withheld company reads for unknown and limited scope and discarded late results after narrowing. Keyboard runs preserved focus without duplicate activation or refocusing after Tab. No fixture console errors or external requests. Adjacent tests passed 23/23 including company-only route decisions in PGlite. Component bundle gzip increased by 723 bytes in the synthetic harness. Widget reads remained four per mount and four per refresh. Production transfer size, API latency, authenticated journeys and real bfcache remain separate checks. Separate hook, tenant shell and company-only screen checks passed 23/23. On `ee7e109e`, Windows same-drive build with offline font responses passed in 351s, including TypeScript, 481/481 static pages and server.js. Emitted CSS passed the same fixture matrix. [CI gate](https://github.com/lolotam/POSPAY_NEW/actions/runs/52486933458/job/162379228420) passed, including 16/16 full Jest shards. The related job and CodeRabbit were skipped. Docker inspection timed out, leaving the full isolated browser rerun outstanding.

In the existing isolated Chromium and PostgreSQL 18.7 fixture on tree `a64b8572e7261319906165b2c4c8add977d0de70`, the completed Salon owner submitted setup again via the API with EN and AR locale. Both returned 400 `Setup already completed`. Eleven default-table snapshots, the user ID/role/active projection and completion timestamp matched. This checks duplicate refusal, not fresh setup or role denial. Separate PGlite evidence at ee7e109e with setup code identical to cf8ed59b. Independent Sol probe DB522DCBDECD5C4067CB0E5AC4685A1ECCD423D56B1F9C8F8B5E22B120B6514D (scratch only) passed 5/5. Identical Salon payloads returned 403 for cashier, custom receptionist based on cashier, and a manager limited to the second branch. A missing session returned 401. None changed the tenant or 16 seed tables. Owner returned 200 with expected defaults and default branch links. The test used the real POST and seed code with stubbed session, quota, logging and email. No real sign-in or production database claims.

On local tree `4f913d6e24c1868faba39e4faac3199d60bd3b91`, combined reconciliation, split and cancellation checks passed 24/24 offline credit and 24/24 split on PostgreSQL 18.7 plus 266/266 adjacent tests. Adding the gift changes produced `de47267fb292a18bd44955430a6ea5cf1789ff23`, with 126/126 additional checks. Overlapping runs on different trees must not be added together.

## 2026-12-29 - Delivery checkpoint

**Browser.** R6 customer test at `6835ef50`, SHA-256 d74a10e8d2894dea74e07b3f9a336a60de172ed6f8959746eb184f220a5842f3 on isolated 666ec2423073cf659b2d7f60d7c437a90522ea71, Chromium and PostgreSQL 18.7, outbound access denied. First attempt rejected unequal DB targets. Next attempt returned 42501 with the wrong test login. Existing tenant fixture configuration restored, no new privileges. All four tests passed in 55.1 s. Synthetic records 3 to 4. Name and phone each follow a confirmed empty result and visible localized heading. SALON-CUST-003 checked the visible header container and its text. That run did not establish whether the number itself was visible. Resource evidence: 1147 HTTP 200, 18 HTTP 304, 200 aborted requests, eight warnings, 15 Failed to fetch errors. No HTTP 4xx/5xx on the successful run. This build predates #567 and does not certify that correction.

**AC-01 phone visibility.** The corrected spec at `fe6273b2` (unchanged at `8899bc15`, SHA-256 `ef29be3d3d88154159269fa0de4638e42d92c8ccd775a5ad482c5db04a7cfcc7`) checks the matching phone `bdi` itself. The [corrected 4/4 run](WORK-LOG.md) on isolated `666ec242` used that spec. The [later combined run](SALON-TASKS.md) used the same overlay on a different app build.

**R8 negative control, 2026-12-29.** In offline Chromium 145.0.7632.6, run the actual `clientDetailPane` helper and final SALON-CUST-003 assertions from each Git blob against a synthetic half-width detail pane. Keep the matching heading, email and `div.mt-1` visible. Toggle only the phone `bdi` with `display:none`, leaving the text in the DOM. All three versions passed with the number visible. With it hidden, `6835ef50` still passed incorrectly. Both `fe6273b2` and `8899bc15` failed at `toBeVisible()` as required. This isolates the assertion on a fixture. It adds no application journeys or acceptance credit.

**Combined PostgreSQL 18.7.** Financial tree ed6ff98dc89c38fdc23f3bb2008d81547db3437e is main cf8ed59b plus #564 aa258691, #563 9c08c64d and #565 38d5bd13 in order. 23/23 split checks on it and 23/23 on the standalone split candidate overlap. Joint five-suite Jest result 75/76, including 25/25 receipt batch and 17/17 void guard. The Arabic refusal test also found the previous English live announcement under load. On unchanged source the pair passed 2/2 alone and 19/19 with toast coverage. Track the intermittent result, not a clean combined run.

**Fixture comparison.** On the same financial tree, booking 8 passed, 29 FK cleanup failures. Workforce 104/111 with seven barrier failures. Tree 151d5a3dd882ad45c66d6f644c6cfe7890bb2944 adds source, messages and E2E paths from 5b3162df and f5ae9b71. Leave and overtime 83/83. Calendar and work-order 27/29, with two 5 s hook timeouts, then both affected tests passed under the unchanged limits (26 filtered). No assertion removed. Coverage overlaps earlier runs.

**Gifts.** The restored 9f3512be file set covers eight suites across batches (65 + 57 + 53 + 32 + 36 + 15 + 16 + 5 = 279). Two suites completed before interruption. The drawer setup timed out under load and passed 53/53 separately. The rejection assertion previously returned before checking GIFT_CARD_NOT_RETURNABLE. Corrected narrowing, 15/15 on the corrected suite, scoped lint and full TypeScript passed. D2 gift usage race 1/1 after isolated local migration replay on PostgreSQL 18.7. These runs do not establish a single integrated regression.

## 2026-12-29 - Candidate verification, joint PG 18.7 check and baseline audits

Each entry below is a distinct run; do not sum overlapping suites or transfer results across revisions.

- **PR #566 (`f6c58b8b`, SAL-P13-VIEW):** RED 5 fail / 59 pass on `340ab11a`; GREEN **68/68** (`middleware-domain-redirect.test.ts`), ESLint 0, CI **22/22 passed**, R2/3 dual approved (Sol + Neon).
- **PR #565 (`38d5bd13`, SAL-P12-BOOKS):** **46/46** (`sale-void-allocation.pglite.test.ts` 17/17, `money-work-orders.pglite.test.ts` 27/27 with `app_user` RLS, `cancel-allocation-error.test.tsx` 2/2 EN/AR), ESLint 0, CI **22/22 passed**, R3/3 dual approved (Sol + Neon).
- **PR #564 (`5ac68119`, SAL-P12-BOOKS / 06.07):** RED 4 fail / 15 pass on `1aefc42f`; GREEN **19/19** (`reconciliation-sale-batch.pglite.test.ts`), ESLint 0, CI **22/22 passed**.
- **PR #563 (`ab3cd164`, 06.07 PG 18.7):** real PostgreSQL 18.7 **21/21 passed (exit 0, zero `40P01`, clean teardown)** on `restaurant-bill-split-concurrency.pg.test.ts` (including new provider-vs-void race); 61/61 aligned SQL-log checks (`void.pglite.test.ts` 10/10 + `b9-drawer-sale-finalisation.pglite.test.ts` 51/51), 91/91 adjacent checks, ESLint 0, CI **22/22 passed**.
- **Joint financial overlay (`#564 5ac68119 + #563 ab3cd164 + #565 38d5bd13` on `340ab11a`):** zero patch conflicts; 5/5 suites **75/75 passed** (`reconciliation-sale-batch`, `sale-void-allocation`, `money-work-orders`, `void`, `cancel-allocation-error`); real PostgreSQL 18.7 (`sysid 7724493064149399772`) **21/21 passed (exit 0, zero `40P01`, `disposed True`)**.
- **PR #553 (`64df9d69`, SAL-P06-GIFT):** **405/405** across 13 suites + **101/101** GL suites + **51/51** `b9-drawer-sale-finalisation.pglite.test.ts` + `tsc --noEmit` 0 + ESLint 0, CI **22/22 passed**.
- **PR #567 (`4a0120be`, SAL-P01/P02):** RED 5 fail / 2 pass on `340ab11a`; GREEN **23/23** across 4 suites (`TrialBanner`, `TrialBanner.errors`, `usePaginatedData.enabled`, `usePaginatedData.abort`), ESLint 0.
- **Baseline `340ab11a` independent audits:** Phases 01 & 02 passed 19 suites (273/273) + 13 suites (127/127); Phases 09 & 10 passed 98 suites (682 passed) + `MyLeave.test.tsx` (21/21) + `check-attendance-bundle.mjs` (7/7) + Kuwait UTC+3 payroll-lock boundary (2/2).

## 2026-12-28 - Settlement and void concurrency evidence

Real PostgreSQL 18.7, isolated overlay of 6f1acb37, 1aefc42f and 38ffde28. Original suite 19/20. The existing direct SQL test still fails with 40P01. A separate diagnostic on new 2.500 KWD delivery invoices with 0.250 paid reproduced the cycle for two updates in one transaction when the parent was updated or locked FOR UPDATE. All three single-update probes and the two-update FOR NO KEY UPDATE probe succeeded (4/6). The trace shows the deferred restaurant_orders FOR KEY SHARE wait. The tenant gateway writes sales once. This is evidence of a distinction between the synthetic sequence and that handler, not permission to discard the failed test.

Separate real route race: settlement committed, the waiting cancellation returned 409 SALE_HAS_ACCOUNTING_ALLOCATIONS. The sale remained completed at 2.500 paid. Two submitted allocations retained 2.250, with 0.000 journal imbalance. Reversing the order and the terminal protection path require their own evidence.

The PE and JE overage controls failed before correction. On the corrected candidate, 166/166 tests passed in 10 suites. ESLint and TypeScript passed after the final React dependency change. Do not sum overlapping runs.

## 2026-12-28 - Receipt, return and split checkpoints

[Phase 06](phases/06-pos-sales-payments/TESTING.md) includes actual PG18.7 interleavings, the raw SQL failure, and delivery-void evidence. [Phase 12](phases/12-accounting-reports/TESTING.md) separates PGlite and real rollback checks. The staff owner reports isolated 1158/1158 in 67 suites on 1b508d07 and 208/208 in 15 suites on d734bcbe. The latter includes 0bd64eea. Neither result certifies the new accounting change or build.

## 2026-12-28 - Split receipt and staff retest

[06.07 handler comparison](phases/06-pos-sales-payments/TESTING.md) on ce1cbb70 and [T077 fixture retest](phases/03-staff-management/TESTING.md) on 3a011037 supersede earlier observations only for those cases. The earlier assembled snapshot does not contain both changes.

## 2026-12-28 · Isolated candidate

Branch heads before this checkpoint follow. All three are open against main 4a701e2c. Each input has a successful ci-gate, 22 successes, two skips and one neutral result. No result automatically applies to a later push.

- [PR #552 (SAL-P04-CLEAN / SAL-P10-RACE)](https://github.com/lolotam/POSPAY_NEW/pull/552) · [CI 5ef311b5](https://github.com/lolotam/POSPAY_NEW/actions/runs/52322655084)
- [PR #553 (SAL-P06-GIFT)](https://github.com/lolotam/POSPAY_NEW/pull/553) · [CI 59ea6a43](https://github.com/lolotam/POSPAY_NEW/actions/runs/52321528103)
- [PR #555 (033 T069 F5)](https://github.com/lolotam/POSPAY_NEW/pull/555) · [CI d23c3d33](https://github.com/lolotam/POSPAY_NEW/actions/runs/52206415442)

A and B ran independent local tests. C ran native PostgreSQL 18.7 twice per input. D verified 96 source digests, 694 original keys, snapshot/journal linkage, zero drift on a temporary copy and 138/138 across 14 suites. The Windows combined export contains the 6,203 Git blobs in the local QA tree, including 156 disjoint delta paths. Never add reruns, controls or cross-phase counts. See executionEvidence in [TRACEABILITY.json](TRACEABILITY.json) for hashes of private receipts and path-level tuples (pass, fail, pending).

| Run | Input | Files | Pass | Fail | Pending |
|---|---|---:|---:|---:|---:|
| A/p01_setup02.run | 5ef311b5 scoped | 19 | 197 | 0 | 0 |
| A/p02_setupServiceAccess.run | 5ef311b5 scoped | 10 | 75 | 0 | 0 |
| A/p04_bookingFixed.run | 5ef311b5 scoped | 3 | 37 | 0 | 0 |
| A/p04_negative.run | 5ef311b5 scoped | 1 | 1 | 0 | 0 |
| A/p04_restored.run | 5ef311b5 scoped | 1 | 8 | 0 | 0 |
| B/P1-presentation | 5ef311b5 scoped | 1 | 6 | 0 | 0 |
| B/P2-staff-files | 5ef311b5 scoped | 15 | 295 | 0 | 0 |
| B/P3-qr-policy-roster | 5ef311b5 scoped | 8 | 83 | 0 | 0 |
| B/P4-leave-overtime-pg | 5ef311b5 scoped | 3 | 85 | 0 | 0 |
| B/P5-roster-pg | 5ef311b5 scoped | 1 | 4 | 0 | 0 |
| C/c1 | 59ea6a43 | 1 | 15 | 1 | 0 |
| C/c2 | 59ea6a43 | 1 | 15 | 1 | 0 |
| C/m1 | 4a701e2c | 1 | 15 | 1 | 0 |
| C/m2 | 4a701e2c | 1 | 15 | 1 | 0 |
| QA/win11-12-0 | d75db948 contents | 15 | 272 | 0 | 0 |
| QA/win11-12-15 | d75db948 contents | 11 | 303 | 0 | 0 |
| QA/win5-0 | d75db948 contents | 15 | 90 | 2 | 0 |
| QA/win5-15 | d75db948 contents | 15 | 70 | 0 | 0 |
| QA/win5-30 | d75db948 contents | 12 | 141 | 0 | 0 |
| QA/win6-7-8-0 | d75db948 contents | 15 | 212 | 0 | 0 |
| QA/win6-7-8-15 | d75db948 contents | 15 | 163 | 0 | 0 |
| QA/win6-7-8-30 | d75db948 contents | 15 | 108 | 11 | 0 |
| QA/win6-7-8-45 | d75db948 contents | 15 | 432 | 0 | 0 |
| QA/win6-7-8-60 | d75db948 contents | 15 | 198 | 0 | 0 |
| TZ/cash-Kuwait | d75db948 contents | 1 | 7 | 2 | 0 |
| TZ/cash-UTC | d75db948 contents | 1 | 9 | 0 | 0 |
| TZ/fixedcash-Kuwait | 5ef311b5 + UTC fixture | 1 | 9 | 0 | 0 |
| TZ/fixedcash-UTC | 5ef311b5 + UTC fixture | 1 | 9 | 0 | 0 |
| repeat/posting-Kuwait | d75db948 contents | 1 | 11 | 0 | 0 |
| PG-C/book.jest | d75db948 contents | 1 | 2 | 0 | 0 |
| PG-C/depA.jest | d75db948 contents | 4 | 27 | 0 | 0 |
| PG-C/depB.jest | d75db948 contents | 3 | 11 | 0 | 0 |
| PG-C/s46.jest | d75db948 contents | 2 | 5 | 0 | 0 |
| PG-B/B2-clock-concurrency | d75db948 contents | 1 | 14 | 0 | 0 |
| PG-B/B2-past-correction | d75db948 contents | 1 | 8 | 0 | 0 |
| PG-B/B2-period-protection | d75db948 contents | 1 | 5 | 0 | 0 |
| PG-B/B2-require-fresh-permission | d75db948 contents | 1 | 2 | 0 | 0 |
| PG-B/B2-staff-documents-concurrency | d75db948 contents | 1 | 12 | 0 | 0 |
| QA2/coverage0 | 666ec242 scratch | 14 | 103 | 0 | 0 |
| QA2/coverage14 | 666ec242 scratch | 14 | 116 | 0 | 0 |
| QA2/coverage28 | 666ec242 scratch | 14 | 85 | 0 | 0 |
| QA2/coverage42 | 666ec242 scratch | 14 | 129 | 0 | 0 |
| QA2/coverage56 | 666ec242 scratch | 14 | 119 | 0 | 0 |
| QA2/coverage70 | 666ec242 scratch | 14 | 98 | 0 | 0 |
| QA2/coverage84 | 666ec242 scratch | 14 | 76 | 0 | 0 |
| QA2/coverage98 | 666ec242 scratch | 7 | 37 | 0 | 0 |
| PG18/payVerified28 | d75db948 contents | 4 | 52 | 0 | 0 |

**Browser** · Development mode T097 first attempt stopped on a 15 s API timeout and SERVICE_UNAVAILABLE. Browser captured EvalError. Retest using start mode. Neither attempt proves a business defect. OQ-12 on d75db948 only. MyFatoorah, Tap and UPayments mock health checks passed over loopback. T032 first hit HTTP 500. After correcting the synthetic tenant role the next dev run timed out on PUT /api/tenant. Warming that route moved the 15 s timeout to POST /api/service-appointments/preview. Two EvalErrors and one intentional egress denial in that run. No provider acceptance. A further warmup on d75db948 reached the deposit GET timeout. On the separate isolated candidate 666ec242 (build 676OUwx7MMjDW8BDiHTgF), webpack, Next type checking, 481 static pages and postbuild passed. Original heads did not receive this build result. The owner separately approved loopback T032 and deposit simulation only on this second build. No T110, external payment, staging or production. On this build each of the three mock endpoints responded HTTP 200 before Playwright. T032 passed once standalone in 2.6 minutes. The scheduled deposit group includes T032 again, because the group title also contains CASE-. Do not sum the two observations. The full deposits.spec.ts run passed all three tests (5.8 min), covering CASE-01–18 and T032. Remaining tenants in that database: zero. Mock processes stopped. The 169 browser error events include 89 failed-resource messages and 80 unclassified. Network included 80 subscription 404s, eight deposit 422s, two blocked requests, 69 aborts and one transport failure. Invalid webhook and unknown order controls were exercised. No clean console claim.

**Test repairs** · ddb3479c5ff6a579372769bda0c24e80554ec749 changes test fixtures only. The lead reran 14/14 cases across the two affected suites, plus ESLint. The 86 selector checks and 193 migration numbers passed. No migration changed.

**Build isolation** · Next rejected the optional first argument of GET on the pre-existing restaurant delivery-platforms route. The isolated diagnostic candidate 666ec2423073cf659b2d7f60d7c437a90522ea71 replaces the unused argument and includes the three test repair files. The separate route experiment returned 28/28 and clean lint. It is outside the committed fixture change and the OQ-12 payment scope.

**Split diagnostics** · Customer-facing impact is not established. PostgreSQL reproduced 40P01 with two updates under both lock holders. Native logs showed the deferred sales_restaurant_order_id_fkey checking restaurant_orders FOR KEY SHARE at commit. Removing the generated expression in a disposable control eliminated the conflict, but restoring it with SET EXPRESSION returned 55000. No migration is proposed. The duplicate response does not prove a successful real posting. Probe runs are diagnostic and contain failures, kept apart from the application suite.

**Native gateway follow-up** · p16–p20 were unsuccessful controls. On 59ea6a43 the final p21 probe exercised the actual gateway with open accounting and receivables. A 2.500 part, 0.250 cash and 2.250 received online produced two balanced entries and no duplicate on replay. This isolates the successful one-update case. It cannot waive the failing two-write regression or establish safety for multiple references to one sale in payment reconciliation.

**Chromium** · people1 returned 12/13. T097 (8), T096 (2), T089 and 4.8 passed. T105 timed out. There were 117 console errors including 58 failed resource messages and 59 unclassified. HTTP 404 at company subscription (48), document upload rejections (8 HTTP 400), one conflict and no page response 5xx. Storage 503 was a deliberate injection. The observer failed in booking1 before completion. The two synthetic remnants were quarantined and a fresh database received the same 193 migrations. Booking2 showed an offline message and no preview POST. Booking3 used Playwright offline then online at context creation with the same OS egress denial. Preview 200, controlled 503 and creation 201, 1/1 passed. Sixteen subscription 404s and 33 console errors prevent a clean console sign-off. No residual tenants after this retry. Counts are browser observations, not all server-side API calls.

**Build blocker** · [PR #560 (SAL-P16-GATE)](https://github.com/lolotam/POSPAY_NEW/pull/560) from fix/salon-next-route-build at fd93ba175a1d633478fc03a0caef1010cd160340 against 4a701e2c changes only the GET signature. Topic lint and settings tests 28/28. GPT-6.2 Sol and Gemini 4 Neon approved the topic at R1. A build of the combined diagnostic tree does not replace verification of this PR. The QA2 batches on the combined tree used a separate nonprivileged test process with no DB credentials. All 763 cases in 105 previously unmatched Jest files passed. No rerun was used to overwrite old results.

**Browser diagnostics** · The private run names below map to the sanitized count hashes in the trace. No passwords, headers or page payloads are included. The subscription endpoint returns 404 for absent subscriptions. Investigate the trial banner in the no-subscription fixtures before signing console quality. Response totals exclude direct request-context calls.

**Isolated stations** · The first commission fixture lacked its required database marker. The next attempt had an incorrect synthetic email domain (three failures and one unexecuted). A fresh correctly named database and generated fixture identity produced comm3 4/4, including the two intended statement 403s. There were 12 console errors and 12 warnings. Attendance seed initially lacked server-only resolution. The global react-server condition was incompatible with client UI dependencies. Resolving just that server marker to the Next server implementation in private seed setup yielded qr3 10/10. There were 89 HTTP 404s, 16 HTTP 403s, 289 console errors and 20 warnings. No credential or source changes were needed. No real camera, processor or storage was used.

**Registration** · The first wrapper failed before execution (webServer shape). reg2 used the original closure server and the repository registration spec filtered to fresh visitor and Salon. 6/6 in 13.9 seconds. Customer tests attempted before wizard completion redirected to setup. Distinguish those preconditions from any actual CRUD finding.

**Additional native tests** · PG-B ran five files for 41/41. PG-C ran ten files for 45/45 including deposit, waitlist, void, GL and payment ordering. These runs use the verified 6,203-file export, separate PostgreSQL 18.7 clusters and synthetic data. All nine clusters were torn down after use. The failing external-to-map restaurant split regression remains an additional obligation.

**Coverage boundaries** · The 316 mapped paths consist of 309 Jest files and seven browser files. Each mapped Jest file has a complete pass somewhere in this checkpoint across distinct inputs. The additional restaurant concurrency file is outside the mapping and remains red. Six browser files have passing observations across attempts. The connected phase4-closure spec was not run. No percentage here implies an integrated release result.

**Local test overlays** · 7abc84bd70253c5ce718c205693b30542eb59d78 supplies the source for setup5 and clients5 on the isolated 666ec242 application. Use the Salon closure start-mode service with outbound traffic denied, a disposable onboarded tenant, and an isolated Playwright project selecting the new critical/salon-customer.spec.ts. SALON_CLIENT_QA=1 requires loopback port 3197 and synthetic fixture owner. No provider test was repeated against a different application. Both files linted without errors. Nine existing unused-import warnings remain in the shared setup workflow. No changes to the generic customer test. Diagnostic overlays are not a build of the published topic branch.

**Client diagnostics** · clients5 had 12 Failed to fetch errors, eight warnings and 197 aborted requests (194 GET and three POST) despite passing UI and persistence assertions. Captured browser HTTP responses were 200 or 304. Correlate aborted calls with navigation on a dedicated run before attributing cause. No console clearance.

| Run | QA | Cases / scope | Passed | Failed | Not run | Console error / warning |
|---|---|---|---:|---:|---:|---:|
| people1 | 666ec242 | T096 2, T097 8, T089 1, non-device 1, T105 timeout | 12 | 1 | 0 | 117 / 0 |
| booking1 | 666ec242 | observer failure, excluded | 0 | 1 | 0 | 0 / 0 |
| booking2 | 666ec242 | T105 offline refusal | 0 | 1 | 0 | 8 / 0 |
| booking3 | 666ec242 | T105 browser reconnected, OS isolation retained | 1 | 0 | 0 | 33 / 0 |
| oq12b | d75db948 | T032 tenant timeout | 0 | 1 | 0 | 0 / 0 |
| oq12c | d75db948 | T032 preview timeout | 0 | 1 | 0 | 0 / 0 |
| oq12d | d75db948 | T032 deposit timeout | 0 | 1 | 0 | 0 / 0 |
| pay1 | 666ec242 | T032 standalone | 1 | 0 | 0 | 21 / 0 |
| deposit1 | 666ec242 | CASE-01–18 + repeated T032 | 3 | 0 | 0 | 169 / 0 |
| comm2 | 666ec242 | wrong synthetic domain | 0 | 3 | 1 | 0 / 6 |
| comm3 | 666ec242 | 4.6 statement lifecycle and access | 4 | 0 | 0 | 12 / 12 |
| qr3 | 666ec242 | 4.8 intercepted camera/UI paths | 10 | 0 | 0 | 289 / 20 |
| reg2 | 666ec242 | Arabic default, API creation, UI sign-in, visible main | 6 | 0 | 0 | 0 / 0 |
| setup1 | 666ec242 | SETUP-salon-000–002 pass, 003 timed out | 3 | 1 | 8 | 1 / 0 |
| setup2 | 666ec242 | 003 timed out again | 0 | 1 | 8 | 1 / 0 |
| setup3 | 666ec242 | 004–011 after setup API | 8 | 0 | 0 | 0 / 0 |
| customers1 | 666ec242 | setup prerequisite | 0 | 3 | 0 | 0 / 6 |
| customers2 | 666ec242 | generic create locator timeout | 2 | 1 | 0 | 15 / 6 |
| setup4 | 666ec242 | 003 slug loaded but URL glob failed | 0 | 1 | 0 | 1 / 0 |
| setup5 | 666ec242 | 003 slug and exact pathname, test overlay | 1 | 0 | 0 | 0 / 0 |
| clients3 | 666ec242 | create, search, details pass. Edit readback locator failed | 3 | 1 | 0 | 22 / 8 |
| clients4 | 666ec242 | persisted phone after reload | 4 | 0 | 0 | 12 / 8 |
| clients5 | 666ec242 | final guarded client suite | 4 | 0 | 0 | 12 / 8 |

### This checkpoint only

Unique linked Jest files by phase across the inputs above, excluding the negative control. Mixed means a complete pass and an earlier failure or partial record. Failed only counts failed files without a full pass. No new result includes Playwright and unmapped-to-run paths. The overlap between phases and the different revisions prevent a product pass rate. Manual counts are signed journeys only, all still open. See pathObservations in the trace.

| Phase | Mapped files | Green only | Mixed runs | Failed only | Partial or pending only | No new Jest result | Manual signed / listed |
|---|---:|---:|---:|---:|---:|---:|---:|
| SAL-P00-MAP | 4 | 3 | 0 | 0 | 0 | 1 | 0/3 |
| SAL-P01-ACCESS | 14 | 14 | 0 | 0 | 0 | 0 | 0/3 |
| SAL-P02-CAT | 5 | 5 | 0 | 0 | 0 | 0 | 0/3 |
| SAL-P03-FILE | 23 | 23 | 0 | 0 | 0 | 0 | 0/4 |
| SAL-P04-CLEAN | 19 | 19 | 0 | 0 | 0 | 0 | 0/5 |
| SAL-P05-HOLD | 50 | 48 | 1 | 0 | 0 | 1 | 0/4 |
| SAL-P06-GIFT | 6 | 6 | 0 | 0 | 0 | 0 | 0/7 |
| SAL-P07-RULE | 70 | 69 | 1 | 0 | 0 | 0 | 0/3 |
| SAL-P08-NET | 75 | 73 | 1 | 0 | 0 | 1 | 0/3 |
| SAL-P09-CLOCK | 75 | 74 | 0 | 0 | 0 | 1 | 0/4 |
| SAL-P10-RACE | 114 | 112 | 0 | 0 | 0 | 2 | 0/4 |
| SAL-P11-PAY | 27 | 27 | 0 | 0 | 0 | 0 | 0/4 |
| SAL-P12-BOOKS | 2 | 1 | 1 | 0 | 0 | 0 | 0/3 |
| SAL-P13-VIEW | 14 | 14 | 0 | 0 | 0 | 0 | 0/3 |
| SAL-P14-DAY | 7 | 0 | 0 | 0 | 0 | 7 | 0/3 |
| SAL-P15-PHONE | 4 | 3 | 0 | 0 | 0 | 1 | 0/3 |
| SAL-P16-GATE | 1 | 0 | 0 | 0 | 0 | 1 | 0/3 |

## Reconciliation · 2026-12-28

The [trace](TRACEABILITY.json) retains 41 earlier receipts and adds five file-level receipts with hashes. The revision field on a local run identifies its Git parent. Inspect scope and manifest before attributing a result. No tests rerun for this document checkpoint.

| Evidence | What passed | Limit |
| --- | --- | --- |
| Earlier 41 runs, excluding negative control from the path metric | 344/352 mapped paths (97.7%) with at least one recorded pass | Seven browser files and attendance presentation lack a pass in this set. Other reports may cover them. No common SHA. |
| 56d90481 | 1,696 cases / 153 files and a further batch of 1,838 / 169 | Separate selections. Neither proves the current PM edits. |
| d23c3d33 | F5 28 + supervised payroll 52 + PG void 2 = 82 / 9 files | Historical 52-case repeats do not increase this count. No Phase A staging. |
| discount-pos3, discount-gift5 and discount-linked2 | 308 + 106 + 159 = 573 / 33 distinct files | PM local checks, no independent approval. The adapted 46/46 overlaps. |
| discount-pgcurrent | Deposit 6/6, split 15/16 | Red. pgcheckout repeats the same paths. |
| discount-pgoriginal2 | Split 15/16 | Same deadlock before local discount changes. No clean main attribution. |

### Unmatched paths in the original batch

- e2e/tests/attendance/salon-qr-attendance.spec.ts
- e2e/tests/salon-commission-statements.spec.ts
- e2e/tests/salon/deposits.spec.ts
- e2e/tests/salon/leave-overtime-t097.spec.ts
- e2e/tests/salon/phase4-closure.spec.ts
- e2e/tests/salon/staff-file-t096.spec.ts
- e2e/tests/salon/stations-48-410-t089.spec.ts
- src/components/attendance/__tests__/presentation.test.ts

## Historical run ledger

Run only on disposable fixtures. This pass used loopback PostgreSQL 18.7, synthetic tenants, a different database for each station and no production access. Current-pass results refer to the 4a701e2c working tree plus named test edits in [work log](WORK-LOG.md). Failed setup, repeat and negative runs are distinct. Passing count on the six ordinary PG groups is 222 cases across 24 files excluding controls, retries and earlier failures.

| Run | Files | Result | Interpretation |
| --- | --- | --- | --- |
| booking | 3 | 8 pass / 29 fail / 0 skipped | Before UOM teardown fix |
| bookingFixed | 3 | 37 pass / 0 fail / 0 skipped | After scoped fix, zero remaining tenants |
| negative | 1 | 1 pass / 0 fail / 0 skipped | Expected exclusion absence detected only on disposable copy |
| restored | 1 | 8 pass / 0 fail / 0 skipped | Constraint restored on new DB |
| deposit | 8 | 47 pass / 0 fail / 0 skipped | See per-file results in trace |
| period | 1 | 5 pass / 0 fail / 0 skipped | See per-file results in trace |
| SALON413 | 4 | 38 pass / 0 fail / 0 skipped | See per-file results in trace |
| SALON49 | 3 | 78 pass / 7 fail / 0 skipped | Before correcting mock exports |
| leaveFixed | 3 | 85 pass / 0 fail / 0 skipped | Real tenant precheck and lock barriers |
| SALON46 | 5 | 0 pass / 10 fail / 0 skipped | Empty unmigrated DB (setup failure) |
| SALON46migrated | 5 | 10 pass / 0 fail / 0 skipped | Clean migrated clone |
| giftRed | 1 | 26 pass / 1 fail / 0 skipped | Original pure-gift regression before fix |

## Reproduction

- Use node node_modules/jest/bin/jest.js --ci --runInBand --runTestsByPath followed by the exact files in trace.runs. Provision disposable fixture URLs for SERVICE_APPOINTMENTS_TEST_DATABASE_URL, TEST_PG_URL, SALON413_PG_URL, SALON49_PG_URL or SALON46_PG_URL separately. Use app_user where required. Period tests require a migrated attendance_controls_test and ATTENDANCE_TEST_PG_PORT. Do not inherit a shared connection.
- Follow [033 quickstart](../../../../specs/033-salon-phase4-e2e-closure/quickstart.md) for negative controls and teardown. Payroll locks use a supervisor checking the actual Windows data directory, identities and system ID. No bypass or Docker identity substitution. Historical JOB #73b is not a current run.
- 317 of 352 mapped files carry earlier 832f8b74 file-level passes. The other 35 require separate evidence. Review omissions by path. A mapped file can span multiple phases. Fresh PG tests and the gift regression can extend beyond the older map.
- Run isolated Playwright only with verified server and worker egress denial, disposable tenant fixture, loopback providers and proper roles. Cover 390/820/1024/1440 widths, AR RTL and EN LTR, keyboard, labels, focus, translation, receipts, errors, bundle and network. Verify all route guards with both authorized and revoked identities. Capture real browser and operator evidence separately.
- Every case records revision, environment, synthetic preconditions, action, expected and actual results, negative variant, role, timing, sanitized proof, remediation and independent retest. Record failed, skipped, blocked and inconclusive cases explicitly. No raw QR, coordinates, credentials, customer or employee records.

## Separate financial candidate af00b109

These named runs exercised the three published blobs on top of 4a701e2c. Initial financial reruns also had the PG harness edits present outside the named files. Results overlap each other and the first ledger. Do not add. Any changed head requires affected checks again. No payroll server or real devices are implied.

| Named group | Files | Passed |
| --- | --- | --- |
| depLocal | 32 | 250 |
| payslips | 7 | 98 |
| checkoutExact | 1 | 6 |
| salesExact | 11 | 110 |

depLocal used installed Jest --ci --maxWorkers=1 --runTestsByPath for the explicit 016 step 2 deposit, migration, RLS, regression, waitlist and component paths. payslips includes timing evaluator unit tests. checkoutExact covers real PG checkout races. salesExact reproduces the narrow financial/regression scope after changes. See runs in the trace for each file. Review identified remaining tax-inclusive and payment mapping cases. Approval is withheld.

## Windows supervised rerun

On 2026-12-28 the PM ran the four unchanged payroll suites on the af00b109 checkout with separate, newly authored F5 tests excluded. Native signed EnterpriseDB PostgreSQL 18.7 bound to loopback only. Disposable cluster identity, actual data directory, distinct admin and writer, app role, membership and RLS guards were enforced by the suites. Replayed 193 SQL migrations in journal order. Ran process.pg (20), settlement.pg (14), transaction-locks.pg (10) and salary-multiple.pg (8) with PAYROLL_LOCKS_RUN=1, Jest --ci --runInBand --runTestsByPath. 52 passed, 0 failed, 0 skipped. Server stopped and temporary data removed. The same 52 passed again on a separate 4a701e2c export with both F5 product files identical to [f29fa5af](https://github.com/lolotam/POSPAY_NEW/commit/f29fa5afae47183e89fbb389157752b9570453e1). The independent suite also exercised 27 local cases and 15 additional PG cases. The first review identified a vacuous reversal-leg assertion and a possible early event on a later rollback. See the later scoped rechecks for results after correction. Do not sum these reruns or substitute for integrated verification. T069 still needs its own staging and acceptance evidence.

## Deposit source controls

On 2026-12-28 PM isolated a 4a701e2c archive and a disposable migrated 18.7 database. Ran service-deposit-cap.pg.test.ts and service-deposit-return-share.pglite.test.ts by path with Jest --ci --runInBand. No repository source edits.

- Replacing free with collected in appointments/deposits/balance.ts exposed 2.000 instead of 1.500 KWD for applied, credited, refunded and reserved funds independently.
- Returning the entire returnTotal in appointments/deposits/return-share.ts broke both posted and unposted receipt cases. The original catch reported an absent database code. An initial diagnostic used an unavailable helper and was discarded. Rethrowing the original assertion in the scratch copy exposed 2.000 vs 1.000 KWD before writing, for both cases. The whole return was 4.000 and the next allocation limit capped it at 2.000.
- Combined mutation gave 8 failed and 7 passed including two further share boundaries. Restoring source gave 15/15. Restoring the diagnostic copy gave 7/7 in the overlapping return suite. Both modules and tests matched the original blobs after LF normalization. This does not close operator acceptance.

## 2026-12-28 scoped rechecks

| Run | Revision | Scope | Files | Passed |
| --- | --- | --- | --- | --- |
| commissionUI08 | 56d90481 | Approval, statements, payment, export and access | 15 | 179 |
| setup02 | 56d90481 | Setup, entitlement and scoped booking (T2) | 19 | 197 |
| setupServiceAccess | 56d90481 | Setup completion, catalog type, customer policy, booking API | 10 | 75 |
| staff03gl12 | 56d90481 | Staff records (295) and reports including late-year GL (17) | 20 | 312 |
| salesR4 | 56d90481 | Sales, tender and posting neighbors | 17 | 181 |
| r4-finalUTC | 56d90481 | Gift-only, mixed funding and reversal | 1 | 40 |
| giftPgCheckoutR4 | 56d90481 | Checkout / deposit races on native PG | 1 | 6 |
| comm78 | 56d90481 | Commission engine and statement checks | 31 | 415 |
| clock09leave10ui13 | 56d90481 | Corrections, leave, scanner and navigation | 38 | 317 |
| gl12gift56 | 56d90481 | Accounting, grants, locks and year close on native PG | 6 | 15 |
| f5round2 | d23c3d33 | Advance rollback, GL and component guards | 4 | 28 |
| payF5round2 | d23c3d33 | Supervised payroll on native Windows PG | 4 | 52 |
| voidsalon | d23c3d33 | Salon void order on native PG | 1 | 2 |

Zero failures and skips in these named runs. Counting each suite path once per revision yields 153 files and 1,696 passed cases on 56d90481, plus a separate nine files and 82 passed cases on d23c3d33. Five files in the first group ran twice with matching test names, multiplicities and verdicts. Three case labels repeat within files, so the result count is not a count of distinct scenario names. Do not sum overlapping groups. See [per-file results and full revisions](TRACEABILITY.json) under runs. Jest used explicit paths including PGlite or isolated native PostgreSQL 18.7 where indicated. T2 (OpenCode GLM-5.3-Flash High) ran setup02 and comm78 on the gift checkout. The separate F5 scratch files were compared to the five candidate blobs. No result combines the three branches.

Gift checks include wallet credit, ordinary change, disabled posting, missing advance configuration, tender mapping, deposit exclusions, replay, cross-tenant denial, void, inclusive VAT, a free item alongside a taxed gift, and posting over midnight. The focused UTC batch supersedes an initial filtered run with a date fixture failure. Do not count filtered cases. gl12gift56 exited successfully after a Jest delayed-exit warning. The temporary server was removed.

F5 checks cover refusal paths and deferred effects after downstream failure. Payroll supervision covered processing, settlement, transaction locking and salary multiples. Keep Phase A parity open for HR, employee and PDF in AR and EN, with 325.000 − 10.000 − 10.000 + 1.250 = 306.250 KWD and a no-structure case. Local tests cannot satisfy the staging requirement.

## R4 bank reclassification

2026-12-28 · SAL-P06-GIFT. PM used isolated PostgreSQL 18.7 with two distinct backend PIDs. A temporary copy of the mixed tender fixture exercised the sales POST. A separate connection changed the mapped bank to an active current asset and committed immediately before the first FOR NO KEY UPDATE on that account. Each variant used a fresh cluster and journal replay. Compare the two affected production modules from 4a701e2c on the same 56d90481 harness, the unchanged 56d90481 code and the local DeepSeek Flash correction to auto-post.ts (LF SHA-256 0f1b90b121f2c0864fb6867415a522df1f5810fbfbab647fdd2963e92fbe5f48). These are focused checks, two cases per variant. 39 unrelated cases filtered out. No integrated build or staging receipt.

| Case | Base modules | PR head | Local correction |
| --- | --- | --- | --- |
| Valid mapped bank, gift 10.999 + regular 2.000, paid 13.235 | 200 | 200 | 200 |
| Retype immediately before lock | 400 GL_ACCOUNT_INVALID | **200, wrong account** | 400 GL_ACCOUNT_INVALID |

Success debited 10.999 and 2.236 KWD, wallet 15.236. On refusal the transaction write counts matched the initial snapshot and wallet stayed 15.000. Earlier PGlite instrumentation changed the type inside one transaction. An earlier native control hooked after the base had locked the account, returned 500 and was excluded. The matched barrier above supersedes it. The fix uses accountChecks on the locked row without a second lookup of the mode.

PM separately ran two temporary PGlite probes against both versions of the production modules. Both accepted a line discount of 1.000, paid 10.235, advances expected 0.236, issued 10.999 but credited 9.999 to the liability. Both accepted a 0.524 invoice discount on a 10.999 gift with exclusive 5% VAT, recorded tax 0.524 and credited 0.000 to VAT payable. These differ from the fixed inclusive free-line case. No assumption about lawful tax treatment or retrospective correction. See [findings](SALON-DEFECTS.md).

## Remaining inventory runs

2026-12-28 · PM on a clean 56d90481fa9d7ce4af6fa1b1a1caf821b474e681 before applying the bank correction. Jest --ci --runInBand --runTestsByPath, UTC, isolated test data. Selected previously unrecorded test paths from the Salon index. Clean HEAD checked around each batch.

| Trace run keys | Selection | Files | Passed |
| --- | --- | --- | --- |
| salon28-components0–2 | Unit and component | 72 | 972 |
| salon28-hr0–5 | HR and staff data PGlite | 62 | 484 |
| salon28-sale0–2 | Sales and other salon PGlite | 35 | 382 |

All 1,838 test cases across 169 files passed, no skips or failed suites. These results precede the local bank correction and exclude probes. [Trace](TRACEABILITY.json) now links 344 of 352 indexed paths to one or more run records across revisions. This measures evidence availability only. Seven browser paths require an isolated browser environment for fresh results. The attendance presentation suite was excluded to avoid duplicating earlier verification. No release inference or cross-revision total.

Warnings retained. BookingActions (11 act warnings) ends a buffer retry after inspecting the new idempotency key without awaiting all UI updates. The plan-rule-editor suite has three act warnings around asynchronous component updates. Check settling in each fixture before changing production UI. The tenant mismatch storage refusal and idempotency logs were not suppressed. No browser or device acceptance follows from these runs.

## Local R4 correction

Uncommitted diff on 56d90481. Product source digest in [R4 bank reclassification](#r4-bank-reclassification). Test file LF SHA-256 b36d80f87ad5df63d5e4f50aa5e4b74456f257e513e6d3691d180d7c17d7be8e. Implementation by opencode-go/deepseek-v4.1-flash High, separate test authorship by zai-coding-plan/glm-5.3-flash High, checks run by PM. No new review round.

- The initial T2 positive case had an undefined fixture alias. It was corrected before counting results. With the original auto-post module and the revised tests the stable mapping passed and the reclassification case failed with 200 instead of 400. The full credit-overpay-receivable.pglite.test.ts file then passed 42/42 against the local repair. The in-transaction simulation checks rollback of the injected fixture change. An independently committed account edit itself must survive in the two-connection scenario.
- Jest UTC --ci --runInBand --runTestsByPath ran the 17 salesR4 files and service-charge-gl, knet-bank-account-setting, r36-restaurant-knet, r36-knet-bank-only and knet-mode-disabled. 306/306 across 22 files. Native PG 18.7 service-deposit-checkout.pg.test.ts 6/6. No skipped cases in these runs.
- On the same production diff, an additional PG 18.7 two-backend control used a gift-only card payment. Success 11.235 = 10.999 + 0.236, or GL_ACCOUNT_INVALID with no sale on reclassification. These two probes and the two mixed transfer probes were filtered separately from the suites above.
- ESLint on both files, TypeScript no-emit and git diff --check passed. No remote CI on these edits. Do not add these overlapping reruns to the published baseline or count PM execution as final independent acceptance.

## Split payment concurrency

2026-12-28 · SAL-P06-GIFT, PM. Disposable loopback PostgreSQL 18.7, UTC, clean journal replay per run. In src/lib/pos/__tests__/restaurant-bill-split-concurrency.pg.test.ts:297 the payment transaction owns the sale, updates it twice and commits while settlement owns the order and requests the sale FOR UPDATE. Both local runs (pgcheckout and pgcurrent) failed this one test, 15/16 in that file, 6/6 in service-deposit-checkout.pg.test.ts. Exit 1, no skips. Never add repeat counts together.

Control pgoriginal2 ran the unchanged suite with application imports mapped to an export of 56d90481, same unchanged migrations. 15/16, same failure, exit 1. First control could not resolve a messages import and ran zero tests. The repeated run included the original messages. PostgreSQL logs show opposite waits on sales and restaurant_orders. The second trace identifies FOR KEY SHARE on the order by tenant_id and id. Inspect the deferred FK in drizzle/0166_restaurant_kitchen_integrity.sql:187–188 and the payment and settlement ordering. This does not establish a production incident or prove which code change should fix it. Keep the concurrent test and both integrity checks. Require both commits to complete without deadlock and all 16 cases to pass. No production access or schema changes.

## Issuance discount exclusion

2026-12-28 · SAL-P06-GIFT · Local PM candidate on 56d90481, including the uncommitted bank correction. SHA-256 of the sorted LF manifest of the 20 PM changes (each row is LF-normalized content SHA-256, two spaces, Git path and LF) is cef5185c9855a0c91d1cbff4e00ab435f978fa46c7aefa61d56dd69f1162b467. Evidence directory salon-discounts-20261228 outside Git. Independent GLM test authoring, DeepSeek implementation, PM local execution. No new review round, remote CI, production run, approval or historical ledger edit.

Before correction, each of two bounded PM controls accepted an illegal issuance discount with 200 on both PGlite and native PostgreSQL 18.7. After correction, each returned 400 with unchanged tenant write counts and customer wallet. These were focused probes with 40 unrelated cases filtered out per run. The last eligible return initially paid 1.000 instead of 0.999 after two prior 1.000 returns on ordinary gross 3.000 with 0.001 discount. The new test preserves the last fil and excludes the gift face.

| PM run | Scope | Suites | Passed / executed |
| --- | --- | ---: | ---: |
| pos3 | Register, UI, cart, discount helper, mixed returns, splits and commission weights | 17 | 308/308 |
| gift5 | Credit overpayment, delivery settlement, delivery pricing and restaurant bills | 4 | 106/106 |
| linked2 | Sales, service posting, split and credit returns, tax, tender, barcode and idempotency | 12 | 159/159 |

Jest UTC --ci --runInBand --runTestsByPath. 33 distinct files, exit 0, no skips. Earlier attempts exposed invalid fixture subtotals, duplicate SKU, SQL bind counts, wrong cart setup, an unavailable test helper and an assumption that a fully paid fee had no gross receivable. Corrected the fixtures and asserted both sides of settlement. A 10.999 gift plus ordinary 2.000 less 1.000 with exclusive 5% ordinary tax posts 10.999 liability, 1.000 income and 0.050 VAT. Delivery case 11.985 cash covers 10.999 face, 0.750 fee and 0.236 advance. A/R debit and credit are each 0.750, net zero, no A/R on the gift voucher.

Separate native PG 18.7 scratch adapter pgsales3 passed 46/46 on the credit file, exit 0. The first conversion (pgsales2) used a separately committed account edit, 45/46 because the rollback assertion expected that other transaction to roll back. The sale was refused and the outside edit survived correctly. The repeat injected that edit via the original transaction client to reproduce the in-transaction control. No repository assertions changed for this adapter. Do not add these cases to Jest totals or count them as independent acceptance. The [native concurrency failure](#split-payment-concurrency) blocks integration. Device, browser, release and full regression evidence remain open.

Local static checks v4 on the stable manifest passed (ESLint on all changed source and test files, TypeScript --noEmit and diff whitespace). An earlier TS2304 from a helper scoped to a different delivery test was corrected before this run. The PM checked the suite paths for uniqueness and matched the product digests after execution. Browser walkthrough and production build not performed. The owner decision clears the pricing question only.
