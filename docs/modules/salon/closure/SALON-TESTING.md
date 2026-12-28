# QA ledger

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

On 2026-12-28 the PM ran the four unchanged payroll suites on the af00b109 checkout with separate, newly authored F5 tests excluded. Native signed EnterpriseDB PostgreSQL 18.7 bound to loopback only. Disposable cluster identity, actual data directory, distinct admin and writer, app role, membership and RLS guards were enforced by the suites. Replayed 193 SQL migrations in journal order. Ran process.pg (20), settlement.pg (14), transaction-locks.pg (10) and salary-multiple.pg (8) with PAYROLL_LOCKS_RUN=1, Jest --ci --runInBand --runTestsByPath. 52 passed, 0 failed, 0 skipped. Server stopped and temporary data removed. The same 52 passed again on a separate 4a701e2c export with both F5 product files identical to [f29fa5af](https://github.com/lolotam/POSPAY_NEW/commit/f29fa5afae47183e89fbb389157752b9570453e1). The independent suite also exercised 27 local cases and 15 additional PG cases. The first review identified a vacuous reversal-leg assertion and a possible early event on a later rollback. Require new evidence after correction. Do not sum these reruns or substitute for integrated verification. T069 still needs its own staging and acceptance evidence.


## Deposit source controls

On 2026-12-28 PM isolated a 4a701e2c archive and a disposable migrated 18.7 database. Ran service-deposit-cap.pg.test.ts and service-deposit-return-share.pglite.test.ts by path with Jest --ci --runInBand. No repository source edits.

- Replacing free with collected in appointments/deposits/balance.ts exposed 2.000 instead of 1.500 KWD for applied, credited, refunded and reserved funds independently.
- Returning the entire returnTotal in appointments/deposits/return-share.ts broke both posted and unposted receipt cases. The original catch reported an absent database code. An initial diagnostic used an unavailable helper and was discarded. Rethrowing the original assertion in the scratch copy exposed 2.000 vs 1.000 KWD before writing, for both cases. The whole return was 4.000 and the next allocation limit capped it at 2.000.
- Combined mutation gave 8 failed and 7 passed including two further share boundaries. Restoring source gave 15/15. Restoring the diagnostic copy gave 7/7 in the overlapping return suite. Both modules and tests matched the original blobs after LF normalization. This does not close operator acceptance.
