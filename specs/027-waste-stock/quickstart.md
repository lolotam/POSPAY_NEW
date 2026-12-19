# Station 6.4 verification guide

Run after integrating 018, 025 and 026. Use an isolated checkout with installed dependencies. Keep production and shared databases disconnected. All paths below are planned until implementation.

## Red then green

1. Use `src/lib/inventory/__tests__/waste-fixtures.ts` to initialise a fresh PGlite instance with cumulative schema, `app_user`, two companies, two branches, role overrides and F/M/B/C/R/K from [the specification](spec.md#acceptance-conventions). Reset between cases. Enable ordinary auto-posting unless testing suppression. Apply the waste migration twice and check historical rows. Use the existing Stock Adjustment mapping for `5500`.
2. Write the relevant [test tasks](tasks.md) first. Run `npx jest --runInBand --testPathPatterns=waste-stock` against the pre-change behaviour, capture the failing assertion, implement and rerun. Use the exact AC ID in the test name. Verify committed rows through an independent scoped read. Compare before and after snapshots for failures.
3. With an authorised company session follow [the API contract](contracts/waste.md). Preview and post 100 g of F, retry the same key, reverse, then replace with 250 g. Expect 9.900, 10.000 and 9.750 kg, net 0.300 KWD and no duplicate. Check the history, export, signed `5500` entries and audit.
4. Dispose of expired L1. Verify 14.000 pieces left and 2.500 KWD loss. Reverse and verify expiry still excludes it. Waste two R pieces and compare with an independent restock fixture. Both refund 0.700 KWD, with 20.000 versus 22.000 final pieces. Repeat with disabled auto-posting. Dispose of C and verify 10.000 KWD waste plus 0.008 KWD debit to 5910. Remove the `5910` mapping in a fresh fixture and verify atomic refusal.
5. On separate sent K fixtures choose each decision. Expect either 9.500 kg and 0.600 KWD waste or 10.000 kg and zero waste. Keep 3.000 KWD withdrawal value in each. Test already consumed shares, acknowledgement, settlement and reissue.
6. With M, discard three spoiled pieces and compare with a 1.000 KWD count shortage on the same `5500` account. Check that Waste Analysis returns only 0.750 KWD by movement type and reason. Reconcile 1.750 KWD in total expense. Verify that a history reader without `viewReports` sees no measured cost.
7. On a fresh M fixture without the Stock Adjustment mapping, repeat the disposal. Expect `409 STOCK_ADJUSTMENT_ACCOUNT_UNAVAILABLE`, 24.000 pieces and no new event, movement or GL entry.

## Additional evidence

Run `npx jest --runInBand src/app/api/__tests__/waste-stock-races.pg.test.ts` only with the project's local disposable Postgres harness and separate connections. Require real execution of all barriers and final checks, with no skipped races. Run `npx playwright test e2e/tests/ui-workflows/64-waste-stock.spec.ts` against a disposable local app with the repository E2E configuration. Check both directions at 390, 820, 1024 and 1440 px. Time ten independent entry attempts and one accountant trace under SC-019–020.

Run the four [delivery gates](spec.md#delivery-gates) and record commands, results, migration scope and review findings. A documentation scan proves traceability only.
