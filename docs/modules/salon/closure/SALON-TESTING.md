# QA ledger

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
