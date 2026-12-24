# Validation quickstart · Restaurant Phase 5

This guide is for later authorized implementation checkouts. It records no run. Use the [specification](spec.md), [ledger](audit-baseline.md), [proof design](research.md) and [plan](plan.md) at the candidate revision. Record a distinct result for each expected outcome. A missing target, fixture, real device, permission, reviewer or participant leaves the corresponding evidence open.

## 1. Identify the target and isolate it

Use PowerShell from the candidate root. Compare the actual branch, working state, predecessor and candidate SHA with the approved transfer record. Preserve local changes and stop dependent integration on any unexplained mismatch.

```powershell
git --no-optional-locks status --short --branch
git rev-parse HEAD pospay/main
git diff --name-status
git diff --cached --name-status
git ls-files --others --exclude-standard
(Get-Content -Raw drizzle/meta/_journal.json | ConvertFrom-Json).entries | Select-Object -Last 2
```

Use a dedicated dependency installation for the approved candidate, synthetic companies A and B with two branches each, independent devices and fresh browser profiles. Confirm the local app, isolated disposable data store, browser origin, fixture identities and blocked external traffic with Ops. Never reuse a personal browser, arbitrary server, inherited database, production data or live provider. Do not print credentials, private references, environment contents or tokens. Record the production-build revision and configuration separately from the development server.

## 2. Local regression and migration evidence

Run only after the named files have been recovered. Use a clean process with real database variables absent, including `TEST_PG_URL` and `DATABASE_URL_TEST`. The standard suite must never pick up a live race target. Use PGlite for persistence. Verify failures on the old behavior before applying corrections.

```powershell
if ($env:TEST_PG_URL -or $env:DATABASE_URL_TEST -or $env:DATABASE_URL) { throw 'Use a clean isolated test process' }
npx jest --ci --maxWorkers=1 --runTestsByPath src/__tests__/branch-scope-ratchet.test.ts src/__tests__/tenant-isolation-inventory.test.ts
```

For 019 compare the full nine-file manifest, five preimages and final U04 hash first. The two non-test inputs are the commission route and queue. Check actual discovery of all twelve tests, including the fixture-dependent settlement suite. Run again after fixture and T026 changes.

```powershell
$names = @(
  'money-commissions.pglite.test.ts','restaurant-service-charge-posting-exceptions.pglite.test.ts',
  'restaurant-service-charge-returns.pglite.test.ts','restaurant-service-charge-settings.pglite.test.ts',
  'restaurant-service-charge-settlement.pglite.test.ts','BillSplitPanel.test.tsx',
  'offline-local.test.ts','offline-queue.test.ts','offline-service-charge.test.ts',
  'offline-service-charge.test.tsx','service-charge-exceptions-report.pglite.test.ts',
  'offline-service-charge.pglite.test.ts'
)
$cases = @(Get-ChildItem -LiteralPath src -Recurse -File | Where-Object { $_.Name -in $names })
foreach ($name in $names) {
  if (@($cases | Where-Object Name -eq $name).Count -ne 1) { throw "Verify discovery for $name" }
}
$paths = $cases.FullName
npx eslint src/app/api/commissions/calculate/route.ts src/lib/pos/offline/queue.ts @paths
if ($LASTEXITCODE) { throw 'Affected lint failed' }
$priorZone = $env:TZ
try {
  foreach ($zone in 'Asia/Kuwait','UTC') {
    $env:TZ = $zone
    npx jest --ci --maxWorkers=1 --runTestsByPath @paths
    if ($LASTEXITCODE) { throw "Union failed in $zone" }
  }
} finally { $env:TZ = $priorZone }
```

Compare raw and normalized instants, require fresh 400 and stale 409, verify no service commission on negative linked returns, one audited removal, 10.000 legacy cash and Kuwait midnight branch separation. For 020 repeat the [17 evidence groups](research.md) in fresh time-zone processes. For 021 run projection, authority, management, pickup and handover tests. For 022 require discovered US2 tests, queue, translations, five T040 regressions and US7 payment tests before enabling routing. For 023 and 024 run every source test group, including both guest isolation and financial refusal paths.

For each assigned migration inspect the schema, journal and cumulative snapshot together. Run station migration tests on empty and populated PGlite, compare historical documents and counts, simulate invalid parent and cross-branch writes, check restricted role grants, recount and tenant deletion. Inspect a schema-only generation comparison on an isolated copy with no database connection. Any unexpected SQL, missing delta, broken chain, non-increasing journal time or mismatch blocks clearance. 

**020 T092.** The historical 020 populated deletion pass (1/1) allowed a conditional fallback. Only after `tenant_usage_tenant_id_fkey` failure and verified rollback could the test retry with `track_storage` disabled on `tenant_usage` alone. The executed branch remains unverified unless a run-specific receipt establishes it. See `1eb3a722:specs/020-delivery-zones-hours/verification.md:84,89` and `1eb3a722:src/lib/billing/__tests__/delete-tenant-restaurant-delivery.pglite.test.ts:308-319`. Credit delivery dependencies only. Repeat populated deletion with triggers intact, reconcile storage against recount and verify the other tenant is unchanged. If blocked, track a separate blocker with owner and evidence and leave this gate open.

## 3. Four constitutional gates

The lead obtains all four results on the actual candidate before review and after changes. Use the approved CI lane for the broad Jest gate where local work is limited to affected suites. Run each command independently and retain its exit code.

```powershell
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

Require successful type checking, zero lint errors, valid chain and successful full suite. Record failures under load and rerun the exact suite alone with `npx jest --ci --runInBand --runTestsByPath` followed by its path. Disclose both results. A targeted pass cannot replace a missing full result. Reconcile skipped race cases to independent authorized evidence, never to a green aggregate.

## 4. Disposable PG18 concurrency protocol

1. Complete T004 and T007. Build a runnable `scripts/qa/restaurant-pg18-cli.ts` adapter around `scripts/qa/restaurant-019-supervisor.ts` and `src/lib/db/test-support/restaurant-019-verified-pool.ts`. The supervisor alone creates and drops each disposable database. In supervised mode all suites skip their own create/drop hooks, use only verified pools and fail closed without a valid lease. In particular bypass the service suite's own create/drop at lines 123/149 in supervised mode. Never invoke the raw suite.
2. Complete T008. Independently verify T007 with synthetic hooks and fault injection before any live run. Verify a single create/drop cycle per successful run and zero unsafe drops on failure. Check the pinned instance, database name/OID, role and lease on every checkout. On expiry or cancellation stop admission, cancel workers and drain connections. Revalidate ownership before cleanup and quarantine on identity loss or incomplete drain. Require signed Ops review and owner OD-2 authorization before any real PG18 execution, plus specific approval for additional races. Record the signed suite allowlist, SHA, run ID, expiry, isolated local Docker resource and network checks. Reject inherited URLs.
3. Bind the admin session and every test checkout to the verified instance, database name and OID, ownership and run lease. Fail closed on mismatch, loss, timeout or reuse. Start scoped test processes only from the approved supervisor. Give each contender an independent checked connection and a deterministic barrier. Observe real lock waits and both winner orders.
4. Record test names, executed counts, winner and loser effects, lock observations, rollback, replay, absence of deadlock and duplicates. Cancel admission and drain all work before releasing handles. Revalidate ownership before supervised cleanup. On lost proof, quarantine the target and report to Ops without dropping anything.

| Authorized selection | Required observations |
|---|---|
| `src/lib/pos/__tests__/order-to-kitchen-concurrency.pg.test.ts` | 14 cases. This suite reads `DATABASE_URL_TEST`. Prove independent contenders and one intended kitchen outcome. |
| `src/lib/pos/__tests__/restaurant-service-charge-concurrency.pg.test.ts` | Seven cases at lines 317, 334, 362, 389, 418, 450–453. This suite reads `TEST_PG_URL`. Verify original sale, removal, mutation and refund invariants. |
| 020 lock order | Retain all six two-writer cases including first policy creation in `src/app/api/__tests__/restaurant-delivery-lock-order.pg.test.ts`. Add a PG18 regression for 020 SC-010 with three simultaneous business transactions on independent connections at a barrier, one policy configuration writer, one new delivery acceptance writer and one existing-order writer. Observe real lock waits, coherent winner state, bounded completion, zero deadlocks and no duplicate effects. Report executed two-writer and three-writer counts separately. Record the blocker graph and policy revision seen by each transaction. An observer session cannot count as a writer. |
| `src/lib/pos/__tests__/customer-display-concurrency.pg.test.ts` | Cashier vs cashier, KDS, correction, return, void, pairing and administration. One final actor per covered cycle. |
| `src/lib/pos/__tests__/kitchen-stations-submission-concurrency.pg.test.ts` | Configuration vs send and duplicate send. Frozen station allocation once. Separately qualify preparation, settlement, offline and print races. |

Keep split, platform, QR admission, approval, payment, withdrawal and expiry races in their respective authorized scopes. PGlite serialization, synthetic supervisor success and skipped test discovery cannot replace contention evidence.

## 5. Browser and physical acceptance

Use an isolated, approved production **build** with local-only traffic, never the live service. Compare landing classifications before and after `npm run build` in matched isolated checkouts. Start the approved local build with `npm run start` in its dedicated environment. Disable external connections and confirm the exact loopback process. The repository's default Playwright config can start `npm run dev` and reuse a server. Use a reviewed isolated config with automatic server launch and reuse removed, the approved base URL, fresh authenticated contexts and no inherited setup/teardown that writes elsewhere. If missing, stop browser execution until QA supplies this isolation. Never substitute dev timings.

Set `RESTAURANT_QA_CONFIG` to the reviewed local config path and `TEST_BASE_URL` to its verified loopback root. Prepare local kitchen fixtures under `e2e/fixtures/kitchen-seed-guard.ts`, the required role sessions and the full split inventory below. Verify fixture origins independently. The examples assume the isolated config preserves project names and test directories.

```powershell
if (-not $env:RESTAURANT_QA_CONFIG -or -not (Test-Path -LiteralPath $env:RESTAURANT_QA_CONFIG -PathType Leaf)) { throw 'Isolated config required' }
$target = [uri]$env:TEST_BASE_URL
if (-not $target.IsAbsoluteUri -or $target.Scheme -notin 'http','https' -or -not $target.IsLoopback -or $target.UserInfo -or $target.PathAndQuery -ne '/' -or $target.Fragment) { throw 'Verified loopback root required' }
$env:KITCHEN_E2E_DELIVERY_MS = '2000'
npx playwright test --config $env:RESTAURANT_QA_CONFIG --project=ui-workflows --list
npx playwright test --config $env:RESTAURANT_QA_CONFIG --project=ui-workflows 09-order-to-kitchen.spec.ts 10-order-to-kitchen-handover.spec.ts 12-restaurant-bill-split.spec.ts --workers=1
```

### Track 0 timing and bill-split fixtures

Add normal connected Arabic and English 820 px cases to `e2e/tests/ui-workflows/09-order-to-kitchen.spec.ts` for 8/8 connected cells at `KITCHEN_E2E_DELIVERY_MS=2000`. Run lost notification (20,000 ms) and late-commit recovery (60,000 ms) in separate suites with independent assertions and denominators. Separate network fault injection from the viewport loop. Keep en 390 at 2,000 ms. For late commit, record the delayed commit and subsequent recovery independently. Report handover separately. P3 applies only to the desktop 1440 px (`xl`) touch-target relaxation. Both Arabic and English 1440 px cells remain mandatory for layout, functionality and timing.

For `e2e/tests/ui-workflows/12-restaurant-bill-split.spec.ts` use authenticated, same-origin, disposable fixtures. Use [009 implementation evidence L41](../009-bill-split/implementation-evidence.md#L41) and [L46–47](../009-bill-split/implementation-evidence.md#L46-L47). Supply `SPLIT_T7_URL` for preview, independent occupied `SPLIT_T7_POS_URL` and `SPLIT_T7_ORDERS_URL` (Orders closed), opposite-surface `SPLIT_T7_POS_PEER_URL` and `SPLIT_T7_ORDERS_PEER_URL` on the respective bills, `SPLIT_MAX_URL`, `SPLIT_ZERO_URL`, `SPLIT_INTERRUPTED_URL`, `SPLIT_ORDINARY_URL`, `SPLIT_RETURN_URL`, `SPLIT_RETURN_INVOICE`, `SPLIT_HISTORY_URL`, `SPLIT_DAILY_URL`, `SPLIT_REPORT_URL`, `SPLIT_LIVE_URL`, `SPLIT_POLL_URL`, `SPLIT_FULL_URL`, `SPLIT_KITCHEN_URL`, `SPLIT_TABLES_URL` and `SPLIT_COLLECTION_URL`. Report discovery, execution and mandatory skips separately. Fail on missing fixtures or mandatory skips. Require both cross-surface directions independently of same-writer reload.

| Group | Required independent starting state |
|---|---|
| Large, zero, interrupted, ordinary | Fresh unallocated 40 × 50 for each equal/item run, confirmed free first part and positive second, two unpaid parts for response loss, unsplit cash control. |
| Returns and collection | POS, partially returned non-serial invoice identifier and matching history. Separate completed part with receivable and a new collector shift. |
| Reporting | Submitted shift with late money and corresponding split sales report. |
| Kitchen and tables | Three distinct two-part orders with unsent lines, same-branch observers, LIVE 2 s, POLL 20 s and FULL 60 s. FULL suppresses incremental rows and cannot certify a real late commit. |

Capture discovered titles, executed outcomes and each peer observation. The optional 100-request `SPLIT_BENCHMARK=1` sample and supervised split concurrency (`TEST_PG_URL` only inside an authorized adapter) are separate from browser coverage.

### 019 service charge fixtures

For 019 establish a fresh interactive cashier login, actual synthetic shift and branch, eight unique unpaid unsplit dine-in bills on distinct tables, each KWD 10.000 plus 1.000 service. Supply `SERVICE_POS_REMOVAL_{AR,EN}_{390,820,1024,1440}` as eight different same-origin POS URLs with only `restaurantOrderId`. Use separate fresh Orders bills per destructive run, including `SERVICE_ORDERS_URL_AR` and `SERVICE_ORDERS_URL_EN`. Prepare `SERVICE_SETTINGS_URL`, `SERVICE_POS_URL`, `SERVICE_REMOVAL_DENIED_URL`, `SERVICE_OFFLINE_QUEUE_URL`, `SERVICE_SALE_DETAIL_URL`, `SERVICE_ACCOUNTANT_URL`, `SERVICE_CASHIER_URL`, `SERVICE_EXCEPTIONS_URL` and `SERVICE_GL_URL` for their correct roles. Check authentication before opt-in.

```powershell
$env:ALLOW_SERVICE_POS_REMOVAL_E2E = '1'
try {
  npx playwright test --config $env:RESTAURANT_QA_CONFIG --project=chromium restaurant-service-charge.spec.ts restaurant-service-charge-pos-removal.spec.ts --workers=1
  if ($LASTEXITCODE) { throw 'Service acceptance failed' }
} finally { Remove-Item Env:ALLOW_SERVICE_POS_REMOVAL_E2E -ErrorAction SilentlyContinue }
```

**019 T072 evidence plan.** Baseline accepted 0/64. In `e2e/tests/restaurant-service-charge.spec.ts:72-76` replace the 40 px settings height assertion with checks of both width and height ≥44 px (≥44 × 44 px) below 1024 px. Supply fresh destructive fixtures per cell and retry. Record automated and manual results separately. Reject missing cells or mandatory skips. A denotes an automated check to run. A+M requires automated layout evidence and manual completion of the functional gap until equivalent automated coverage is demonstrated. Attach revision, fixture ID, named assertion, outcome and receipt for each cell. Viewport loops and previews alone cannot prove a commit.

| Surface | ar 390 | ar 820 | ar 1024 | ar 1440 | en 390 | en 820 | en 1024 | en 1440 |
|---|---|---|---|---|---|---|---|---|
| Settings and authorization | A | A | A | A | A | A | A | A |
| POS totals | A | A | A | A | A | A | A | A |
| POS removal | A | A | A | A | A | A | A | A |
| Orders removal | A+M | A+M | A | A+M | A+M | A+M | A | A+M |
| Offline recovery | A+M | A+M | A+M | A+M | A+M | A+M | A+M | A+M |
| Receipt and COPY | A+M | A | A+M | A+M | A+M | A | A+M | A+M |
| Accounting exceptions | A+M | A+M | A+M | A+M | A+M | A+M | A+M | A+M |
| GL classification | A | A | A | A | A | A | A | A |

Orders submits at 1024 only and receipt opens at 820 only. Complete the other widths individually. Use a new Orders bill per locale and width even when reusing a variable name. Exercise actual offline recovery and role-specific exception visibility at each size. Verify revoked removal separately. Require 64/64 documented outcomes.

### Required matrix per changed screen

| Direction | Phone | Tablet | Small desktop | Desktop |
|---|---|---|---|---|
| Arabic RTL | ar 390 | ar 820 | ar 1024 | ar 1440 |
| English LTR | en 390 | en 820 | en 1024 | en 1440 |

Require complete translated loading, empty, success, denial, conflict, error and recovery states. Check Latin digits, tenant clock/time zone, Gregorian dates, keyboard and focus, no page overflow, 44 × 44 px targets below 1024 px, phone table headers 11 px and cells 12 px inside their own scroll container, all columns retained.

| Station | Exercise in every cell and collect additional evidence |
|---|---|
| Core | Landing locale and cookies, register, kitchen, split and handover. Verify 2000 ms including en 390. Follow [004 §§7–17](../004-kitchen-ticket-printing/quickstart.md) for 12 manual batches, 10 withdrawals, 12 sales, 12 thermal combinations, A4, physical iPad and printers. Follow [009 §§1–21](../009-bill-split/quickstart.md) for the complete matrix. |
| 019 | All eight surfaces above, authorized and denied removal, refreshed amount, restart and one audit event. Verify saved receipt, COPY, GL and accountant visibility separately. |
| 020 | Branch schedules, areas, POS and Orders quotes, exception dialog, dispatch, reconnect and history. Verify a real register upgrade. Time cashiers and manager independently. |
| 021 | Policies, pairing, number surfaces, guest board, pickup and KDS. Test all 15 selections, silent recovery, sound and 20-minute blinking. Rotate 60 numbers on 1920 × 1080 within 30 seconds. Run the 3-metre participant test. |
| 022 | Settings, assignment warnings, station selector, dedicated and combined queues, staff progress, correction notices, checkout, receipt review and print. Test kds, cashier, cashier_kds and kitchen_pc with competing devices. |
| 023 | Settings, rates, entry, price authority, POS, Orders, KDS, receipt, corrections, recovery and report. Verify both print widths, estimate confidentiality and the ten-cashier exercise. |
| 024 | Menu, cart, quote revision, status, publication, table controls, inbox, detail, activity and export. Verify two private contexts, shared Wi-Fi, 100 sessions, first-time participant exercise, turnover, expiry and offline denial. |

## 6. Final integrated walkthrough

Run each journey in the eight cells on one merged revision. Exercise all applicable actors, including denied paths for incompatible roles. Use independent devices, named synthetic records, live local shift state and actual register restart. Preserve the baseline counters for both companies.

1. **Owner and manager** configure service, zones, kitchen destinations, display, clearing, platform rates and table publication. Try cross-company and cross-branch lookups. Open the cashier shift and confirm restricted waiter permissions.
2. **Dine-in** · Waiter saves discounted goods with priced modifiers. Cashier sends mixed stations. Two chefs prepare independently, acknowledge a correction and reprint. Verify the guest display shows only the number. Exercise removal on one unpaid bill and split another by item and equal amount. Have the manager undo and resplit while eligible. Settle, partially return and verify service residual and no duplicate preparation.
3. **Takeaway and drive-through** · Run direct payment and send then pay separately for each. Verify no service, one routed send, correct departure and eligible display readiness. Race cashier pickup with kitchen handover. Revoke a custom grant and retry. Test void, valid replacement and full return suppression.
4. **Direct delivery** · Save offline, restart, change the quote, review terms, confirm once and lose the response. Recover the same send, dispatch through an authorized dispatcher after cutoff, settle one fee and reconcile returns. Test independent minimum waiver and failed audit.
5. **Platform delivery** · Record a full external reference, retry from another register, verify platform driver handling and price-free ticket. Confirm platform collection. Reject split and local payment. Record confirmed partial refund and waste, then test an erroneous invoice void on a separate order. Verify clearing, unchanged cash and report-only estimates.
6. **QR table** · Staff open a table. Two guests submit while a staff line remains held. Reprice and reconfirm one, withdraw or refuse another. Approve once, verify only approved portions arrive and guest histories stay separate. Test deadline, turnover and inactivity with unchanged bill. Collect through cashier or authorized waiter and verify linked return.
7. **Cashier and manager** restore an offline snapshot, reconcile pending and recovered actions and actually close the shift. Compare per-method retained cash, invoices, refunds, voids, advances, stock, tax, fees, reports and balanced GL with posting on and off. Confirm no mutation in control branches or company B.

For every row record revision, candidate or merged state, scenario and criterion, synthetic role and scope, locale, width, device or worker, time zone, input, expected and actual outcome, measurements, counts, sanitized evidence link, disposition and retest revision. Classify passed, failed, skipped, blocked and historical separately. QA verifies each merged revision independently. Ops verifies runtime, migrations, logs, `/api/health` and `/login` read-only. Publish no live action or release claim from this guide.
