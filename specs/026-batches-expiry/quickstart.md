# 6.3 validation guide

Run after 6.1, 6.2 and the planned 6.3 implementation are integrated locally. Use repository dependencies from the lockfile. Run `npm ci` in an isolated implementation checkout if missing. Use fixtures only. No shared database, production URL, seed command or manual migration.

1. Use Node Jest suites with fresh PGlite, tenant T1, BA/A and BB/B, a second tenant T2, application-role RLS and the [acceptance fixtures](spec.md#acceptance-conventions). Apply the journalled SQL inside the test harness. Check the backfill a second time and with an injected rollback.
2. Run focused checks from the repository root.

```text
npx jest --runInBand batches-expiry --testPathIgnorePatterns=concurrency.pg.test.ts
npx jest --runInBand batches-expiry-concurrency.pg.test.ts
npx playwright test --project=ui-workflows 63-batches-expiry.spec.ts
```

The second command requires the existing `TEST_PG_URL` harness pointed solely at disposable local PostgreSQL 18. Require independent connections, observed blocking and exact post-commit assertions. A skipped race suite is incomplete. Use the project's isolated E2E setup and its existing `E2E_*` configuration for the third command. Never print secrets.

3. Execute each independent walkthrough in both directions at 390, 820, 1024 and 1440 px. Inspect responses against [contracts](contracts/batches.md) and compare persisted positions against [the model](data-model.md).

| Walkthrough | Expected evidence |
|---|---|
| Start at zero. Time entry from opening the receiving form to confirmation of one 6.000 KWD carton split 10/14. Invoice it. | Under 60 seconds, 24.000 pieces, one physical posting, one obligation. Missing expiry without a reliable calculation refuses the entire receipt. |
| Sell 12 automatically, then return three from L1. | Zero selection clicks, 4.200 KWD charged, 12.000 left, then 1.050 KWD refunded and 15.000 left. No duplicate parent in export. |
| Reset. Pick four from L2 first with the dedicated grant, then repeat without it on a fresh fixture. | Manual history and 20.000 left for 1.400 KWD. HTTP `403 FORBIDDEN` on the second fixture with 24.000 left. |
| Inspect warnings at day seven, today and the following local midnight. Sell from the only dated lot across that boundary. | Visible through printed day, then HTTP `409 BATCH_EXPIRED`. Expiry moves no stock. |
| Start a year after cutover with two eligible pieces and six unknown. Sell four. | Known two first, unknown two next, visible “unknown batch” without acknowledgement, 4.000 remaining, 1.400 KWD once. |
| Transfer six and receive five. Count and resolve a separate zero-net change. | Destination balances 6.000 then 5.000, 0.250 KWD loss equivalent. Composition-only change has no movement. |
| Settle two flour portions via two shares then replay. | 0.500 kg consumed once at 0.600 KWD, 6.000 KWD sale. |
| Read a filtered movement and audit from allowed and restricted scopes. | Stored parent balance, no duplicated totals, no foreign rows or aggregates. A 0.001 discrepancy is reported without repair. |

4. Run `npx tsc --noEmit --incremental false -p .`, `npx eslint .`, `npm run validate:migrations` and `npx jest --ci`. Record results, isolated reruns, timing, viewport evidence and the migration's data change for the lead. Do not count this guide as a test run.
