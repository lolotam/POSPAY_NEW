# Post-approval validation guide

Use from the repository root in PowerShell on the relevant future candidate. This guide records procedures. No step was executed as delivery verification during drafting. Fail closed on an unavailable file, failed command, unexpected skip or unverified target. Preserve the first failure. Keep private material out of logs.

## 1. Confirm scope before execution

- [ ] PM confirms candidate, clean integration owner, scope, queue, actual dependency heads and migration slot per [sequence](contracts/merge-and-migration-sequence.md).
- [ ] Keep 018 T067 frozen at `Rejected("approval request failed")`. Do not retry or bypass it. Exclude activation from the MVP. If a command would perform the denied action, leave it blocked and report that status.
- [ ] Confirm separate accounting/payments ownership for PM70, and signed-off comparisons for lay-cash and purchases-balance-due.
- [ ] Obtain owner approval for the isolated 018 T051 protocol before its environment or patch work. No use of shared infrastructure.
- [ ] Verify all eight [owner decisions approved on 2026-12-26](spec.md#session-2026-12-26--owner-decisions-8-phase-6-cards), actual 019 service-line proof, 006 alignment and refreshed `/speckit-analyze` before execution; refresh 029 plan and tasks first.
- [ ] Use the project dependency set, isolated fixtures and current local framework guidance. Verify no production, shared or secret-bearing configuration in test output.

## 2. Verify recovery without applying artifacts

Only after recovery access is released, compare [all 56 paths](research.md) in the original recovery checkout. Record full hashes in authorized private custody before any copy, including private review material separately. Compare destination raw bytes before normalizing line endings. Do not stage private files.

```powershell
$root = 'F:/Dev/Worktrees/POSPAY_NEW/inv-6-1-uom-b'
if ((git -C $root rev-parse HEAD) -ne 'f5305fc0350da3f4593c84d3a6482ab372628114') { throw 'Recovery head changed' }
$rows = @(git -C $root -c core.quotePath=false status --porcelain=v1 -uall)
if ($rows.Count -ne 56 -or @($rows -cmatch '^ M ').Count -ne 36 -or @($rows -cmatch '^\?\? ').Count -ne 20) { throw 'Recovery inventory changed' }
$manifest = Get-Content -Encoding UTF8 'specs/035-inventory-phase6-e2e-closure/research.md'
$expected = @($manifest | ForEach-Object { if ($_ -match '^\d+\. `((?:src/|\.review/)[^`]+)`$') { $Matches[1] } })
$actual = @($rows | ForEach-Object { $_.Substring(3).Trim('"') })
if ($expected.Count -ne 56 -or (Compare-Object $expected $actual -CaseSensitive)) { throw 'Path mismatch' }
$hashes = @{}
foreach ($p in $actual) { $hashes[$p] = (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $root $p)).Hash }
if ($hashes['src/lib/uom/sales-order-reservations.ts'] -ne 'B00A92AF04335C93B9E485C281B572DDF8F791350B4E12E5FB30C116A5B92778') { throw 'Reservation bytes changed' }
if (-not $hashes['src/lib/uom/fulfilment.ts'].StartsWith('1210A3A7')) { throw 'Fulfilment prefix changed' }
```

Review both prepared patch digests from authorized manifests. Use `Get-FileHash -Algorithm SHA256 -LiteralPath $approvedPatchPath` for each verified file, comparing full digest where available and recorded prefixes 7F3898E7 and 408E5668. Require the five matching source files plus seven dependencies for the former and the six additional dependencies for the latter. A prefix cannot establish full identity. Do not apply either patch from this guide.

## 3. Targeted checks

Run only the relevant station block once its files exist, then the complete upstream suite list on the same head. These are initial checks. Use two tenants and scoped staff for all persistence probes.

```powershell
# 018
npx jest --ci --runInBand --runTestsByPath 'src/lib/db/__tests__/units-of-measure-migration.pglite.test.ts' 'src/lib/db/__tests__/units-of-measure-rls.pglite.test.ts' 'src/lib/db/__tests__/units-of-measure-constraints.pglite.test.ts'
# 031
npx jest --ci --runInBand --runTestsByPath 'src/lib/db/__tests__/customer-policy.pglite.test.ts' 'src/app/api/__tests__/customer-capacity.pglite.test.ts' 'src/app/api/__tests__/order-credit.pglite.test.ts'
# 025
npx jest --ci --runInBand --runTestsByPath 'src/app/api/__tests__/stock-ledger-writers.pglite.test.ts' 'src/app/api/__tests__/stock-ledger-refusals.pglite.test.ts' 'src/app/api/__tests__/stock-ledger-money.pglite.test.ts'
# 026
npx jest --ci --runInBand --runTestsByPath 'src/app/api/__tests__/batches-expiry-core.pglite.test.ts' 'src/app/api/__tests__/batches-expiry-scope.pglite.test.ts' 'src/app/api/__tests__/batches-expiry-cutover.pglite.test.ts'
# 027
npx jest --ci --runInBand --runTestsByPath 'src/lib/db/__tests__/waste-stock-migration.pglite.test.ts' 'src/app/api/__tests__/waste-stock-boundaries.pglite.test.ts' 'src/app/api/__tests__/waste-stock-integration.pglite.test.ts'
# 028
npx jest --ci --runInBand --runTestsByPath 'src/lib/db/__tests__/fifo-migration.pglite.test.ts' 'src/app/api/__tests__/fifo-supply.pglite.test.ts' 'src/app/api/__tests__/fifo-issues.pglite.test.ts'
# 029
npx jest --ci --runInBand --runTestsByPath 'src/app/api/__tests__/materials-scope.pglite.test.ts' 'src/lib/inventory/__tests__/materials-upgrade.pglite.test.ts' 'src/app/api/__tests__/production-mode.pglite.test.ts'
# 030
npx jest --ci --runInBand --runTestsByPath 'src/lib/pricing/__tests__/scope.pglite.test.ts' 'src/lib/db/__tests__/variants-migration.pglite.test.ts' 'src/lib/variants/__tests__/conversion.pglite.test.ts'
```

| Station | Expected proof before advancing |
| --- | --- |
| 018 | Preserve legacy snapshots, pass the layaway and order probes below, recheck 018 T071 in one integrated run and account for every skip. |
| 031 | Verify parity below and exercise real policy and capacity routes. Keep combined inventory acceptance separate. |
| 025 | Verify all writers, compensations, negative authority and 10.000 KWD purchase with 0.008 KWD balanced residual or full 409 refusal. |
| 026 | Exercise FEFO, local midnight refusal, permitted override, visible unknown fallback and inverse lot allocation. |
| 027 | Compare prepared, unprepared, recovered and reversed quantities, 5500, 5910 and hidden cost. |
| 028 | Compare unchanged cutover totals, front returns, consumed-layer refusal, deficit and separate COGS adjustment. |
| 029 | Reconcile atomic run, single consumption, appointment hold, release and disposition against confirmed cards. |
| 030 | Verify catalog identity, publication precedence, price retention, atomic exchange and funding caps. |

```powershell
npx jest --ci --runInBand --runTestsByPath src/lib/uom/__tests__/layaways.pglite.test.ts src/lib/uom/__tests__/sales-order-reservations.pglite.test.ts src/lib/uom/__tests__/sales-order-fulfilment.pglite.test.ts
npx jest --ci --runInBand --runTestsByPath src/lib/uom/__tests__/sales-order-invoice-void.pglite.test.ts src/lib/uom/__tests__/sales-orders.pglite.test.ts
npx jest --ci --runInBand --runTestsByPath src/lib/db/__tests__/schema-catalog.pglite.test.ts src/lib/db/__tests__/schema-indexes.pglite.test.ts src/lib/db/__tests__/schema-nullability.pglite.test.ts
```

Observe creation **before** completing the layaway. Compare all [US1](spec.md) amounts and Decision 181 counts. Require physical restoration and separate PM70 receivables entries. For 031 reproduce 5 failed / 3 passed of 8 on the old candidate, then require all eight and added regressions green. Before PM allocation compare draft ORM and unnumbered candidate SQL for Neon 1 and check Neon 2–4 and 6–9 under 035 T100. After allocation verify the journal chain under 035 T101 and compare final numbered SQL, schema, snapshot and isolated catalog to [the data model](data-model.md), including all 11 generated expressions, 30 FKs, 14 indexes, 7 unique constraints, 44 checks, 25 defaults and 6 composite PKs. Verify policies, grants, trigger functions, search paths, branch refusal and both erasure paths independently. Recalculate deltas from the assigned predecessor for final Neon 1 sign-off. Require the policy surface and generic-write refusal together for Neon 5 at 035 T102.

## 4. Authorized K2 protocol

1. Obtain the environment owner's isolated disposable local PostgreSQL 18 container and approval receipt. Verify unique cluster, loopback endpoint, throwaway data, role/grant isolation, no shared mounts, matching schema and two scoped fixtures. Do not print connection strings. The authorized operator provides the test environment through protected configuration. Never point a generic application URL at another database.
2. Check the actual harness for each suite. The recorded 018 receipt fixture reads TEST_PG_URL for a disposable test database. The 031 offline harness reads DATABASE_URL_TEST and can change cluster roles or grants. Use separate isolated environments per harness. A variable name or hostname alone cannot prove isolation.
3. In the authorized isolated evaluation only, verify candidate bytes and dependencies separately from the recovery tree. Use two actual handler sessions with distinct commands. Pause the winner at the PO lock. A third observer must see the waiting backend in pg_stat_activity and the expected blocker in pg_blocking_pids before releasing the winner. Use the [Phase 2 PM-confirmed observation and race limits](plan.md#workload-and-contention-checks) with cleanup on failure. Repeat in reverse order. Promise.all without observed blocking is inconclusive.
4. At the final carton require one 24 pcs / 6.000 KWD receipt and one 400 UOM_RECEIPT_OVER_QUANTITY. At final billing require one 144 pcs / 36.000 KWD invoice and one 400 UOM_INVOICE_OVER_QUANTITY. Independently read 240 pcs unchanged at billing and 60.000 KWD billed. Verify no duplicate allocations or side effects. No adoption before isolated proof and PM disposition.

```powershell
# Run separately in each verified harness only.
npx jest --ci --runInBand --runTestsByPath src/lib/uom/__tests__/receipt-concurrency.pg.test.ts
npx jest --ci --runInBand --testPathPatterns='uom.*\.pg\.test\.ts$'
npx jest --ci --runInBand --runTestsByPath src/lib/customers/__tests__/capacity.pg.test.ts
npx jest --ci --runInBand --runTestsByPath src/app/api/__tests__/fifo-races.pg.test.ts
```

Require 018 T155 six files and 15 named races, real 031 HTTP races, 028 both lock directions and all remaining station-specific races per [QA contract](contracts/verification-review-and-qa-gates.md). Retain sanitized blocker and outcome records. Return the isolated resource to its authorized operator for disposal.

## 5. Browser and release walkthrough

Use the approved local browser fixture with its test tenant and seeded roles. For each changed screen repeat in ar RTL and en LTR at 390, 820, 1024 and 1440 px.

**Phase 2 discovery prerequisite (035 T018).** The default Chromium project ignores workflows. Extend the two-digit prefix matcher for `ui-workflows` in `playwright.config.ts` with the two exact unnumbered paths below. Preserve numbered matches. Verify the matcher in Phase 2. Once each suite exists, list it in that project before its first run (031 before 035 T106, 028 before 035 T174). Zero listed cases for either file blocks that check. Repeat discovery and run all suites on the integrated head at 035 T218.

```powershell
npx playwright test --list
npx playwright test --project=ui-workflows --list e2e/tests/ui-workflows/customer-credit.spec.ts
npx playwright test --project=ui-workflows --list e2e/tests/ui-workflows/fifo-cogs.spec.ts
npx playwright test e2e/tests/critical/units-of-measure.spec.ts
npx playwright test e2e/tests/critical/units-of-measure-responsive.spec.ts
npx playwright test --project=ui-workflows e2e/tests/ui-workflows/customer-credit.spec.ts
npx playwright test e2e/tests/stock-ledger.spec.ts
npx playwright test --project=ui-workflows e2e/tests/ui-workflows/63-batches-expiry.spec.ts e2e/tests/ui-workflows/64-waste-stock.spec.ts e2e/tests/ui-workflows/fifo-cogs.spec.ts
npx playwright test --project=ui-workflows e2e/tests/ui-workflows/69-inventory-customers-closure.spec.ts e2e/tests/ui-workflows/69-inventory-cost-closure.spec.ts
```

1. Receive and select the product, compare base and alternate entry, confirm 29 pcs / 9.550 KWD and verify printed values. Inspect keyboard and touch, focus, loading, empty, retry and refusal states. Measure no page overflow, internal table scroll with every column, and targets ≥44 px below 1024 px. Check Latin digits, Gregorian dates, tenant time and translated errors.
2. Follow US9 through lot selection, scoped variant, tagged buyer, separate deposit, partial and final invoices, return, collection and replay. Compare each US9 balance, including 21 pcs and one 6.300 KWD collection after retry. Compare warehouse movements, FIFO costs, GL, buyer statement and tender. Complete 029 production/service and 030 exchange walkthroughs against confirmed cards. Repeat unauthorized views with another tenant and limited branch.
3. Inspect each changed component against the ui-sdk transition rule. Record all eight results per screen. Reconcile 018 T153 coverage and both trainer handoffs.

```powershell
Get-ChildItem docs/pospay/user-journeys -Recurse -File -Filter '*.md' | Select-Object FullName
Get-Content -Encoding UTF8 docs/pospay/handoff/06-INVENTORY.md,docs/pospay/handoff/BRANCHES-AND-MIGRATIONS.md
git rev-parse HEAD
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

Require Arabic draft marking per the repository template until a real merged walkthrough. Verify all 11 `<activity>/stations/<number>-<name>.md` links from `docs/pospay/user-journeys/README.md`. Compare each station link, owner, SHA, migration, blocker and proof. Require the four gates before review, then review, bot, exact-head CI and read-only ops receipts per contract. Missing evidence leaves the station open.
