# Station 6.4 verification guide

Run after resolving the [new questions](spec.md#open-questions-for-owner) and integrating 018, 025 and 026. Use an isolated checkout with installed dependencies. Keep production and shared databases disconnected. All paths below are planned until implementation.

## Red then green

1. Use `src/lib/inventory/__tests__/waste-fixtures.ts` to initialise a fresh PGlite instance with cumulative schema, `app_user`, two companies, two branches, role overrides and F/M/B/C/R/K from [the specification](spec.md#acceptance-conventions). Reset between cases. Enable ordinary auto-posting unless testing suppression. Apply the additive change twice and inspect historical rows and settings.
2. Write the relevant [test tasks](tasks.md) first. Run `npx jest --runInBand --testPathPatterns=waste-stock` against the pre-change behaviour, capture the failing assertion, implement and rerun. Use the exact AC ID in the test name. Verify committed rows through an independent scoped read. Compare before and after snapshots for failures.
3. With an authorised company session follow [the API contract](contracts/waste.md). Preview and post 100 g of F, retry the same key, reverse, then replace with 250 g. Expect 9.900, 10.000 and 9.750 kg, net 0.300 KWD and no duplicate. Check the history, export, separate expense and audit.
4. Dispose of expired L1. Verify 14.000 pieces left and 2.500 KWD loss. Reverse and verify expiry still excludes it. Waste two R pieces and compare with an independent restock fixture. Both refund 0.700 KWD, with 20.000 versus 22.000 final pieces. Repeat with disabled auto-posting. Dispose of C and verify 10.000 KWD waste plus 0.008 KWD debit to 5910. Remove the mapping in a fresh fixture and verify atomic refusal.
5. On separate sent K fixtures choose each decision. Expect either 9.500 kg and 0.600 KWD waste or 10.000 kg and zero waste. Keep 3.000 KWD withdrawal value in each. Test already consumed shares, acknowledgement, settlement and reissue.

## Additional evidence

Run `npx jest --runInBand src/app/api/__tests__/waste-stock-races.pg.test.ts` only with the project's local disposable Postgres harness and separate connections. Require real execution of all barriers and final checks, with no skipped races. Run `npx playwright test e2e/tests/ui-workflows/64-waste-stock.spec.ts` against a disposable local app with the repository E2E configuration. Check both directions at 390, 820, 1024 and 1440 px. Time ten independent entry attempts and one accountant trace under SC-019–020.

Run the four [delivery gates](spec.md#delivery-gates) and record commands, results, migration scope and review findings. A documentation scan proves traceability only.
