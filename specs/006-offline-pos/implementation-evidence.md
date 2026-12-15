# 5.6a integration evidence

The supplied checkout includes 0166–0168 and the 5.0 integration record. No Git operations were used. The restaurant-orders/[id]/send handler uses submitHeld. BillLine.id persists through settlement as restaurantOrderItemId. priceBill uses allocateDiscount. lockBill checks the expected version. lockDiningTables and releaseTable protect ownership. POST sales calls verifyCheckout and settleKitchen. The restaurant order handler also calls settleKitchen, passing true on linked completion. These are transactional writers using planTenders and the opening guard. RunningBillsModal exports runningQuery and RunningBillsModal. Kitchen presentation uses ticketState and refreshTicket. postIfEnabled and PostingRequiredError are present. No writer is enabled offline here.

The checked-in constitution is 1.1.1. It resolves the earlier Principle II deviation by requiring one drawer count and at most one posting, exactly one with auto-post enabled. Q1–Q5 and M1–M3 retain browser tickets, the three bounded tender paths, 24 hours, permanent prefix association, fresh personal authority, append-only reconciliation, currency-specific shared caps and separate manager permissions. No preceding analysis receipt was found in the supplied spec directory.

Local verification uses synthetic PGlite fixtures. No pilot evidence, dedicated PostgreSQL, approved hosted signing or recovery material, or secure tenant browser session was supplied. Workflow number 12 is shared with browser printing. Physical feasibility remains a merge gate.

## Historical checkpoint before the delete-tenant fix

T005 initially failed twice on the absent SQL and table. T007 failed on both absent modules and four missing branch registrations. After 0169, migration and branch tests passed 27/27. PGlite returns safe int8 values as numbers. The rehearsal compares actual hashes and numeric journal timestamps. Catalog parity initially exposed missing composite foreign keys in the Drizzle declarations. After adding them the catalog suite passed. The branch policy inventory now checks all 19 tables, including all four offline tables. Its 26 tests passed in isolation.

T006 and T009 were blocked before stacking on 5314e703. The same populated deletion test runs on 0168 and 0169. After checking the unsettled gateway guard and resolving the synthetic gateway row, the unchanged cascadeDeleteTenant reaches DELETE FROM users at src/lib/billing/delete-tenant.ts:291. Both versions fail SQLSTATE 23503 on pos_opening_entries_user_id_fkey. Both check rollback, control tenant and global accounts before surfacing the failure. No constraints or triggers were disabled. The deletion success assertions remain mandatory. The lead needs to resolve the pre-existing POS parent lifecycle separately before register preparation. No enrollment, device or cashier credential, grant issuance, register installation, lock UI, snapshot readiness or business mutation has been enabled.

T010 passed the crypto and IndexedDB tests after the missing-module failures. The quota tests use deterministic capacity inputs. They cannot certify physical storage durability. T017 and T018 failed on absent modules before implementation. Authority and storage passed 10/10. The settings route passed the restricted-role two-company case. The UI tests initially failed on the missing component. Both language variants passed using native input events, including a retry with the same key. The branch handler inventory initially lacked both new handlers and passed 25/25 after company registration. T023/T026 reachability went from missing module to one passing fake-clock test. The monitor is not wired to a register.

Playwright discovery listed 724 existing tests across 15 files. No physical run, installed launch, visual matrix, or K2 evidence. Automatic approval for elevated npm and Playwright cache access was unavailable. Both worked using isolated writable temporary caches.
## Historical validation before delta 1

Station 5.0 departure uses leftScreenAt in refreshTicket. Linked completion freezes the legacy projection without another submitHeld. Both writers retain planTenders.

Data change for 0169_offline_pos_devices comprises four tenant-owned history and ceremony tables, zero initial device counters and company revision, and uniqueness for three targeted settings. No historical financial records or grants were created. Idle defaults to five minutes at read time.

Historical exploratory runs predate these review fixes. The previous notes recorded a TypeScript retry with an 8192 MiB heap after three bigint literal corrections. The earlier Jest attempt reported 981 passed suites, 10 failed, 14 skipped, 11223 passed tests, 13 failed, 63 skipped and 2 todo. In the serial rerun, 9 of 10 suites and 52 of 54 tests passed. The remaining two failures were populated tenant deletions. Isolated checks passed for staff search (4/4 after an initial 1/4 under load), commission plans (4/4) and dealers (2/2). No local full-suite or project-wide TypeScript result is accepted as evidence for T028.

T028 remains open. Full Jest and full TypeScript checks are CI gates and must not run locally. Final ESLint reported 0 errors and 151 warnings. Delta 1 resolves the populated deletion failure.

## 5.6a delta 1, 2026-12-14

The supplied stack includes 5314e703. On resumption the deletion suites passed 4/4 with the predecessor, 0169 and the foreign key coverage guard. The four tenant roots and owned child relations cascade. Enrollment actor references and credential and grant user references are deferred until transaction completion. The challenge user reference cascades. There is no immediate user or tenant edge to add to cascadeDeleteTenant. The helper and migration SQL were unchanged during this delta.

Local setup used the restricted application role with two synthetic companies, their branches, users, opening entries, payments and menu. Signing tests generated independent temporary P-256 signing and RSA recovery keys. The register requires a tenant-specific HTTPS origin derived from NEXT_PUBLIC_BASE_DOMAIN, POS_OFFLINE_SIGNING_ID, POS_OFFLINE_SIGNING_KEY (private PEM), POS_OFFLINE_PUBLIC_KEYS (key ID to public JWK map including history), POS_OFFLINE_RECOVERY_ID and POS_OFFLINE_RECOVERY_PUBLIC (public PEM). Never put private material into the shell or browser. The NextAuth peer range requires SimpleWebAuthn server 9.x. The resolved server version is 9.0.2. Its dependency @simplewebauthn/types 9.0.1 is deprecated.

Synthetic ceremonies exercised registration, proof of original key access, replay refusal, fresh login and a single bounded grant. Local storage tests used fake IndexedDB and WebCrypto. A grant is read-only in 5.6a. No offline business operation is enabled. The original partition must be unlocked before rewrapping. A missing original key leaves sealed evidence for later recovery. A change of browser time origin suspends offline authority until online verification. The access check cannot extend the original deadline. Restoring a storage gap increments the enrollment version and requires fresh preparation.

The built neutral shell was served in isolation on loopback without an application server or external database. Playwright discovery found eight cases in 12-offline-pos.spec.ts. All eight passed in headless Chromium at 390, 820, 1024 and 1440 px in Arabic RTL and English LTR, including offline reload, connectivity, no credential inputs, width and mobile touch checks. This did not exercise a hosted tenant login, a real authenticator or installed iPad mode.

T003 remains open for the preceding analysis receipt. T004 and T027 still require the trusted tenant deployment and physical checks. T002, T029 and T030 belong to the pilot, independent reviewers and lead. Do not infer physical feasibility from automated tests.

### Targeted validation for T028 under delta 1

The full project Jest and TypeScript commands were excluded by dispatch. The commands below ran with one Jest worker. Counts overlap.

```powershell
# Populated deletion and parent coverage, 4/4
npx.cmd jest --ci --maxWorkers=1 --runTestsByPath src/lib/billing/__tests__/offline-delete-tenant.pglite.test.ts src/lib/billing/__tests__/delete-tenant-fk-coverage.pglite.test.ts
# Slice and related coverage, 183/183 in 33 suites
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 'offline-(device|settings|snapshot|credential|grant|migration|delete-tenant|store|crypto|authority|worker|reachability|local|installation)\.|Offline(Preparation|DeviceSettings|Lock|IdleSettings|Status)\.test|delete-tenant-fk-coverage|scope-rls|schema-indexes|schema-catalog|tenant-id-only-predicates-ratchet|branch-scope-ratchet|RegisterLayout.test|POSPaymentModal.test|middleware-matcher|middleware-domain-redirect|session-revoke.pglite|session-business-type.pglite'
# The auth/index.ts T105 baseline remains three, 26/26 in 8 suites
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 'tenant-id-only-predicates-ratchet|session-revoke.pglite|session-business-type.pglite|offline-grant.pglite|offline-credential.pglite|offline-device.pglite|offline-settings.pglite|offline-snapshot.pglite'
npm.cmd run validate:migrations
npm.cmd run build:offline
npx.cmd playwright test --list --project=ui-workflows 12-offline-pos
```

Migration validation counted 170 files through 0169. Targeted TypeScript compiler API diagnostics on 62 files returned zero errors. Targeted ESLint exited successfully. No load-only failures occurred during this delta. The earlier validation section records the prior run only.
## 5.6b implementation and targeted validation, 2026-12-14

This work builds on 0351d625. The owner's delta 2 keeps 006 in one PR and one unapplied migration. The earlier 5.6a validation describes the locked shell before order capture was enabled. No payment, kitchen submission, ledger, allowance or settlement operation was enabled for offline use in 5.6b.

### Data change

Migration 0169 adds nullable client and origin identities to restaurant orders, preserving existing rows without backfill. New order lines retain their accepted UUIDs. Permanent commands, review cases and action events are stored in pos_offline_actions, pos_offline_reviews and pos_offline_action_events. All three use tenant isolation, forced RLS and restrictive branch policies. Command and dependent evidence rows cascade with their owner. References to existing operational records that can be deleted earlier during tenant removal use deferred constraints. The origin reference clears only the nullable device identifier. No money or ledger table was added. The existing journal entry 169 and snapshot 0169 cover the complete schema.

### Operational notes

- The protected register uses the locally verified menu, a separate bill projection and shared selection controls. This prevents the standalone shell from mounting the online checkout or kitchen handlers. Users reopen the prepared partition to inspect detailed pending work. The locked shell exposes no private bill details.
- The uploader freezes encrypted per-bill manifests before sending actions. A retry uses a fresh challenge and proof with unchanged action identities. It reads the authorized result pages before applying recovery outcomes. Local unresolved projections take precedence over a new snapshot. Full catalog refresh still requires successful register preparation.
- The existing branch-scoped restaurant-order notification is a refresh hint. The command result and audit event are persisted. The notification contains the entity identifier and routing scope. No separate WebSocket or SSE topic was introduced.
- In addition to the 5.6a environment, the server needs POS_OFFLINE_RECOVERY_KEY, the private RSA PEM corresponding to POS_OFFLINE_RECOVERY_PUBLIC and POS_OFFLINE_RECOVERY_ID. Keep private material on the server. Intake rejects missing or mismatched recovery material. Test fixtures use independent ephemeral keys. Check key retention and outstanding installations before rotation.
- Verify recovery policy for deactivated users, closed shifts, changed tax rules and approvals with a different manager. Reauthorization tests include an expired original grant, denial without a fresh login and complete preparation, release under a distinct grant, and idempotent repeat.
- The permanent-command test sends 100 repetitions across simulated device sync ages up to 30 days. The interruption test simulates 20 failed transport calls. The IndexedDB test also loses a response and appends work before resending. These are simulated checks. They do not establish real elapsed retention, crash recovery on physical hardware or the two-hour pilot.

### Commands

```powershell
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 'undefined'
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 'OfflineBills.test'
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 'OfflineReview.test|OfflineQueue.test'
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 'offline-reauthorization.pglite'
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 'offline-partition-recovery.test'
npm.cmd run validate:migrations
npm.cmd run build:offline
npx.cmd playwright test --list --project=ui-workflows 12-offline-pos 13-offline-pos-recovery
```

The two Playwright workflows run with a temporary one-worker Chromium configuration against the built public assets on an isolated loopback HTTP server. The health response changes from healthy to unreachable while the browser remains online. The tests then disconnect the browser and reload under the service worker. The eight 390/820/1024/1440 RTL and LTR cases and two privacy cases cover the locked shell. No authenticated pilot, live WebAuthn device, physical iPad or POS peripheral was exercised.

K2 — not run: no local Postgres. DATABASE_URL_TEST was unset. The PostgreSQL harness models competing inserts using copied indexes and a separate revision race. Validate the application transactions with two independent connections before accepting K2. Heavy reviews, physical checks, CI and the single PR belong to the lead and PM.

### Results

The targeted Jest run passed 332 tests in 66 suites, including all three mandatory ratchets. A final rerun of the changed UI, recovery, worker and permanent identity paths passed 49 tests in 18 suites. Counts overlap.

```powershell
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 'OfflineBills.test|ProductGrid\.(toolbar|service)\.test|TableSelector.test|ModifierPickerModal.test|OfflineQueue.test|offline-queue.test|offline-sync.test|offline-local.test|offline-partition-recovery.test|OfflineLock.test|OfflineStatus.test|RunningBillsModal.test|OfflineReview.test|offline-reauthorization.pglite|offline-worker.test|offline-reachability.test|offline-permanent-command.pglite'
npx.cmd eslint src/lib/pos/offline src/lib/pos/restaurant-bill.ts src/lib/db/schema.ts src/lib/db/test-support/offline-commands.ts src/app/api/pos/offline src/app/api/restaurant-orders src/lib/validation/schemas/offline-pos.ts src/lib/validation/schemas/restaurant.ts src/lib/branches/scope-coverage.ts src/components/pos/Offline*.tsx src/components/pos/PreparedRegister.tsx src/components/pos/offline-reason.ts src/components/pos/RegisterChoice.tsx src/components/pos/OrderTypeSelector.tsx src/components/pos/ProductGrid.tsx src/components/pos/TableSelector.tsx src/components/pos/ModifierPickerModal.tsx src/components/pos/CartPanel.tsx src/components/pos/POSPaymentModal.tsx src/components/pos/RunningBillsModal.tsx src/components/pos/__tests__/RunningBillsModal.test.tsx src/components/pos/__tests__/Offline*.tsx src/lib/pos/__tests__/offline-*.ts src/app/api/__tests__/offline-*.ts src/lib/billing/__tests__/offline-delete-tenant.pglite.test.ts src/lib/db/__tests__/offline-migration.pglite.test.ts src/__tests__/branch-*-ratchet.test.ts 'src/app/c/*/pos/page.tsx' e2e/tests/ui-workflows/*offline-pos*.ts
```

Targeted TypeScript compiler API diagnostics reported zero errors across 113 files. Targeted ESLint exited 0. Migration validation found 170 files through 0169. Shell build passed. Playwright listed 10 tests in two files and passed 10/10 on the isolated server. The first browser pass exposed two status regions. The first broad targeted Jest pass included a failing pending-save test. Both were corrected and rerun. No final load-only failures remained. No full-project TypeScript or Jest command was used in this slice.

T048 uses the existing post-commit transport, with a single scoped broadcast verified for repeated submissions. Its K2 dependency remains open along with T044, T051 and T065. T067 and T068 remain with the lead and PM.

## 5.6a review and 5.6c local verification (14–15 December 2026)

Data change for the single unapplied 0169 migration, journal index 169. All 35 CHECK constraints have names and matching schema declarations. Kitchen handoff evidence is nullable, historical delivery defaults to false, and action links use the original kitchen order ID. Existing kitchen RLS and tenant ownership remain in effect. The actor reference is deferred. No new money or ledger table or financial cascade. No changes to the tenant deletion implementation. Generated the snapshot offline with dummy loopback URLs and compared it with drizzle-kit generate against isolated metadata. The CLI reported no schema changes. Migration numbering passed for 170 files (0000–0169).

The shared tenant host resolver selects the configured trusted hop. The authenticated owner or signed recovery tenant must match the slug. The trusted host sets the HTTPS origin and WebAuthn RP ID. Previously prepared snapshots without the authenticated key ring and descriptor require fresh online preparation. Locked recovery uses the public verification keys returned over the same tenant's online recovery or reset request. Failed personal ceremonies expire their challenges without populating consumed_at. Expiry cleanup runs in bounded batches on challenge requests.

Explicit-send testing created 30 distinct persisted batches, retried every send and read the KDS without notifications. All 30 were present once, with 20 outstanding deliveries and 10 actionable preparations. A separate test repeated one original request 100 times at simulated day 30 after idempotency cleanup. A revision race between signing and the durable upload marker now aborts the write before POST. The existing scoped, post-commit transport carries kitchen updates. Reconnect and polling read persisted state. No automatic settlement behavior was added.

The original KDS regression suite caught a new request changing the polling sequence. Delivery reads now require an authorized scoped response advertising support. The kitchen rerun passed 40/40 in 4 suites. The branch writer manifest initially lacked the event writer and two child mutation counts. After updating the exact sorted inventory the isolated guard passed 18/18. A validation error includes details for checks.storage, now asserted along with its code. The isolated grant rerun passed 2/2. No load-only failures were classified in this run.

Targeted local commands (all Jest invocations used one worker)

```text
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 'offline-migration.pglite|offline-delete-tenant.pglite|delete-tenant-fk-coverage.pglite|branch-(scope|writers)-ratchet|tenant-id-only-predicates-ratchet|offline-(origin|parents|limits|grant|device|credential|authority|installation|audit|kitchen|delivery|review|quarantine|pricing|orders|snapshot|settings|permanent-command|savepoint|reauthorization)\.|session-revoke.pglite|order-to-kitchen-(submission|submission-retry|visibility|reconciliation|isolation|retractions|progress|settlement|handover|parity)\.pglite'
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 'offline-migration.pglite|offline-delete-tenant.pglite|delete-tenant-fk-coverage.pglite|branch-(scope|writers)-ratchet|tenant-id-only-predicates-ratchet|offline-(local|store|queue|partition-recovery|documents|handoff|worker|crypto|reachability|sync|review|reauthorization|quarantine|origin)\.|Offline(Preparation|DeviceSettings|Lock|IdleSettings|Status|Bills|Review|Queue|Ticket|Delivery)\.test|client-ip.test|middleware-(matcher|domain-redirect)|KitchenPrintActions.test|kitchen-(print|i18n)\.test|branch-delivery.test|broadcast-call-sites.test|useRealtimeData.polling.test|CartPanel.test|output-mode.test|retractions.test|KitchenAutoPrintToggle.test|useKitchenAutoPrint.test|offline-delivery.pglite'
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 'offline-(grant|credential|kitchen).pglite'
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 'offline-grant.pglite'
npx.cmd eslint src/__tests__/branch-writers-ratchet.test.ts src/lib/pos/offline src/lib/pos/restaurant-kitchen.ts src/lib/db/schema.ts src/lib/db/test-support/offline-commands.ts src/lib/db/test-support/offline-fixture.ts src/app/api/pos/offline src/app/api/kitchen-orders 'src/app/api/restaurant-orders/*/send/route.ts' 'src/app/api/pos-profiles/*/route.ts' 'src/app/api/warehouses/*/route.ts' src/lib/validation/schemas/offline-pos.ts src/lib/validation/schemas/restaurant.ts src/lib/branches/scope-coverage.ts src/components/pos/Offline*.tsx src/components/pos/CartPanel.tsx src/components/pos/__tests__/Offline*.tsx src/lib/pos/__tests__/offline-*.ts src/app/api/__tests__/offline-*.ts src/lib/billing/__tests__/offline-delete-tenant.pglite.test.ts src/lib/db/__tests__/offline-migration.pglite.test.ts 'src/app/c/*/pos/page.tsx' 'src/app/c/*/restaurant/kitchen/page.tsx' src/lib/auth/index.ts src/middleware.ts src/lib/http/client-ip.ts src/lib/http/tenant-host.ts src/hooks/usePrint.ts public/sw.js e2e/tests/ui-workflows/*offline-pos*.ts src/components/restaurant/OfflineDelivery.tsx src/components/restaurant/__tests__/OfflineDelivery.test.tsx
npm.cmd run validate:migrations
npm.cmd run build:offline
npx.cmd playwright test --list --project=ui-workflows 12-offline-pos 13-offline-pos-recovery
```

Targeted TypeScript compiler API diagnostics covered 120 files, with zero diagnostics. Targeted ESLint passed. The shell build passed. Playwright discovered 10 tests in two workflows. An isolated Chromium run against the built loopback assets passed 10/10, including both languages and all four widths for locked shell recovery. These checks cover privacy and locked reloads. They do not establish authenticated layout, printing, peripheral behavior or an installed iPad recovery. T085 remains open. Full Jest and project-wide TypeScript are CI gates for T028 and T086. Independent reviews, pilot acceptance, PR and merge remain with the lead and PM. Automatic settlement batches belong to 5.7a.

The first backend group passed 154/158 tests in 37/38 suites before the branch writer inventory correction. All four failures belonged to that inventory. The updated writer suite passed 18/18. The final targeted group passed 245/245 tests in 46/46 suites, exit 0, including the FK, tenant-id, branch scope and branch writer guards. A prior 245/245 run had emitted a late HTTP broadcast error. The delivery test now registers and restores a local broadcast processor, asserts no event on a stale revision and exactly one scoped event on success. Its isolated rerun and the final group exited cleanly. The 30-batch case was added after the initial backend run and passed alongside the original kitchen test. Counts across overlapping groups are not additive.

## T089 financial contract check

Both 5.0 writers use planTenders, sale finalisation and settleKitchen. Direct checkout verifies the locked restaurant prices. Completion with skipSaleCreation and the matching sale ID skips ordinary sale creation and retains the linked tip path. Cash is retained net of change and linked to the opening in recordSaleTenders. Shift drawer calculation uses the bounded payment and sale reads. postIfEnabled returns the effective setting and throws PostingRequiredError on a missing required result. The new late adjustment must use this helper. The restaurant writer has a legacy catch for recipe stock failure. Do not treat that catch as proof of financial atomicity. R1 late electronic collection and R3 on-account exposure remain disabled offline. R2 automatic loyalty earnings in the current sales route still use floating-point multiplication followed by Math.floor. Do not route affected offline customer settlements through that arithmetic.

T090 and T092 passed the receipt, rollback and scope migration checks. T091 and the deletion portion of T093 remain open. With actual GL and chart rows in both tenants, the authorized deletion reaches delete-tenant.ts:440 and fails on chart_of_accounts_tenant_id_fkey. That pre-existing path does not explicitly remove gl_entries or chart_of_accounts. The rollback and tenant B preservation checks ran. No cascade or change to the deletion implementation was made.

## Fable follow-up and 5.7a local scope

- Reconciliation now separates reviewers from original cashiers. A terminal unpaid decision explicitly resolves blocked descendants with PARENT_REJECTED and an event. A financial descendant instead enters review with its full original amount.
- Recovery uses database limits per network source and verified device/grant pair. Kitchen delivery fixtures run replay and include frozen disposition revisions.
- K2 uses a disposable localhost database and real route writers, including both direct and synchronized command races and two reviewers. No DATABASE_URL_TEST was supplied here. T044, T051 and T096 remain pending PostgreSQL execution.
- The 0169 snapshot is generated offline. Financial additions are nullable, preserving existing records. No additional migration or cascading money relation was introduced.
- T091 and the deletion proof in T093 are blocked. With actual posted financial evidence the shared deletion routine leaves chart_of_accounts rows, then fails on chart_of_accounts_tenant_id_fkey. The financial fixture stays enabled. The lead owns delete-tenant.ts.
- The prepared register is a separate render tree. Its durable queue and batch uploader replace the connected checkout's submit and completion callbacks. Unprovable legacy responses stay protected. A verified sale and a stable versioned completion share a strict local commit.
- The approved cash lane accepts guest sales only. It does not invoke late KNET/card collection (R1), loyalty accrual/redemption (R2) or credit issuance (R3). Customer-linked loyalty is excluded because exact earning arithmetic is unavailable.

### Phase 26 targeted validation, 2026-12-15

The local gate was restricted to targeted Jest with one worker and targeted TypeScript diagnostics. Full Jest and project-wide tsc remain CI gates. These counts use the last run of each distinct group. Repeated and filtered runs are excluded.

Each row below uses the command `node node_modules/jest/bin/jest.js --ci --maxWorkers=1 '<pattern>'`. Run the lines separately in PowerShell to capture each exit code.

```powershell
# scope  5 suites, 57 passed
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 'offline-migration.pglite|delete-tenant-fk-coverage.pglite|branch-(scope|writers)-ratchet|tenant-id-only-predicates-ratchet'
# review  6 suites, 18 passed
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 'offline-(review|kitchen|quarantine|limits|delivery|origin).pglite'
# money  6 suites, 14 passed
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 'offline-(close|settlement|receipt|money|money-disposition|reauthorization).pglite'
# late  4 suites, 15 passed
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 'offline-(late-sale|audit|variance).pglite'
# sync  7 suites, 14 passed
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 'offline-(sync|orders|pricing|savepoint|permanent-command|snapshot|grant).pglite'
# ui  15 suites, 92 passed
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 '(RunningBillsModal|Offline(Bills|Lock|Payment|Queue|Review|Status|Ticket|Delivery)|LateSales|ShiftCloseModal|PaymentMethodReconciliationTable|receipt-i18n|order-to-kitchen-(payment|recovery))\.test'
# unit  18 suites, 132 passed
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 '(offline-(authority|cash|checkout|crypto|documents|handoff|installation|local|money|partition-recovery|queue|reachability|store|sync|worker)|checkout-intent|post-if-enabled|tenders)\.test'
# regression  12 suites, 95 passed
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 'order-to-kitchen-(settlement|settlement-rollback|settlement-validation|exact-money|parity|daily-voids|shift-voids|delivery|service-types).pglite|shift-expected-cash.pglite|qa-shift-cash-guard.pglite|pos-daily-summary/__tests__/route.timezone'
# delete  1 suites, 1 passed, 1 failed
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 'offline-delete-tenant.pglite'
# writers  4 suites, 62 passed
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 'b9-drawer-sale-finalisation.pglite|sale-idempotency(-rollback)?.pglite|branch-scope-strict-404.pglite'
# access  5 suites, 7 passed
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 'offline-(device|credential|settings|parents).pglite|offline-credential.test'
# sales  4 suites, 16 passed
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 'sales-list-(split-payment|void|scoped-money).test'
```

Across 87 distinct suites, 86 passed and 1 failed. 523 tests passed and 1 test failed. The isolated deletion suite passed its 0168 control and failed its 0169 fixture on the existing chart FK described above. There was no failed new edge in the FK coverage guard. The initial review group reported all 18 passing but exited with an asynchronous HTTP broadcast after teardown. A verbose rerun also showed background requests. The shared test fixture now installs the in-process broadcast processor per test and restores it afterward. The final review group exited cleanly. The delivery test still verifies actual post-commit messages.

- `node node_modules/jest/bin/jest.js --ci --maxWorkers=1 --silent=false -t 'SC-001' 'offline-sync.pglite'` reported 33,517 ms for stable authorized recovery of 40 orders. This measures the local scripted scenario only.
- `npm.cmd run build:offline` succeeded. Playwright ran the isolated Chromium workflows 12, 13 and 14 with one worker against the built assets and fixture routes. 20 passed including the simulated outage and the 50 interrupted attempts. Workflow 14 passed its eight Arabic and English width combinations again after the review UI changes. The temporary loopback server and runner configuration were removed. `npx.cmd playwright test --list --project=ui-workflows` listed 761 tests in 18 files.
- Targeted TypeScript compiler API diagnostics covered 169 selected roots including offline workflows and affected route and UI files. No syntactic or semantic diagnostics.
- `npm.cmd run validate:migrations` passed with 170 files, 0000 through 0169. Offline Drizzle comparison of the refreshed 0169 snapshot reported no schema changes. No database migration was applied.
- `npx.cmd eslint .` initially failed on 10 errors in generated minified public/pos-shell.js. ESLint now ignores that output file. The source modules remain linted. The rerun passed with 0 errors and 151 warnings.
- K2 **not run: no local Postgres**. With a disposable localhost DATABASE_URL_TEST, the lead can run `node node_modules/jest/bin/jest.js --ci --maxWorkers=1 'offline-(review|settlement)-concurrency.pg.test'` on PostgreSQL 18. This is outstanding for T044, T051 and T096. Physical printing, iPad restart, pilot measurements, independent review and release remain outstanding.

### Financial scope and evidence

T089 checked the contract and the relevance of R1–R3. For each of T090–T139 the guest cash path has no runtime dependency on R1 (late electronic collections), R2 (loyalty arithmetic) or R3 (credit-limit enforcement). No result here certifies those capabilities. This slice excludes customer-linked settlement, card, KNET, credit and loyalty. The prepared register uses OfflinePayment in the isolated shell. The connected POSPaymentModal, RegisterLayout and shift and return overlays are not imported into that shell.

The F3 reference uses KWD 20.000 opening cash and 35.750 retained cash, giving 55.750 expected and no variance at that count. M1 covers KWD 4.750 already counted in full, received separately in full, and split 3.000 counted plus 1.750 separately received. In the split posted case the adjustment debits Cash Over/Short and credits Cash for 3.000. The submitted closure stays unchanged. With posting disabled no GL or adjustment is created. Required posting failures leave the review open with 4.750 outstanding. The closed-shift tests include collected and interrupted attempts whose original bill had not yet been created.

The single 0169 migration adds 22 nullable columns in this slice. No financial backfill or new ledger table is required.

- `restaurant_orders` adds `pending_offline_action_id`.
- `sales` adds `offline_receipt_no`. The final invoice uses the existing `invoice_no`.
- `pos_offline_actions` adds `offline_receipt_no`, `sale_id`, `currency`, `amount`, `cash_retained`.
- `pos_offline_reviews` adds `original_amount`, `unresolved_amount`, `currency`, `result_sale_id`, `reconciliation_reference`.
- `pos_offline_action_events` adds `opening_entry_id`, `closing_entry_id`, `sale_id`, `currency`, `sale_amount`, `cash_retained`, `cash_already_counted`, `cash_received_separately`, `auto_post_sales`, `adjustment_voucher_id`.

### Delta 5 — K2 on local PostgreSQL 18

Only the two files below used DATABASE_URL_TEST. Each command ran separately against disposable databases after the localhost check.

```powershell
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 --runTestsByPath src/lib/pos/__tests__/offline-settlement-concurrency.pg.test.ts
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 --runTestsByPath src/lib/pos/__tests__/offline-review-concurrency.pg.test.ts
```

The initial settlement run failed 5/6. The shared Drizzle instance outlived its first pool, so a later database's challenge limiter reached an ended pool. Resetting the cache between disposable databases restored both closure and both interrupted-collection paths. The original 5-second hook budget also expired during cleanup. Database creation and disposal now have explicit Jest lifecycle hooks and separate 120-second budgets. The blocked-backend observation deadline remains 5 seconds.

The remaining reversed-winner deadlock reproduced even with the cash lock ahead of the profile check. SQL tracing located the winner at the restaurant order update and the other installation waiting for the cash identity while holding its device row. The originating device is a foreign-key parent of the bill. The tenant and client-order advisory lock now precedes device and business row locks. Batch paths acquire unique, sorted identities. No deadlock retry is used.

Real route calls run on two PostgreSQL connections. The second connection first probes the intended row with FOR NO KEY UPDATE NOWAIT (55P03 required), or the advisory key with pg_try_advisory_xact_lock (false required). A separate observer checks pg_blocking_pids before the leader may continue. A temporary test-only change omitted the indicated lock in the SQL sent to PostgreSQL, preserving the synchronization point. All mutations and tracing were removed before the positive runs.

| Suite | Race and leader | Omitted lock | Negative result | Restored |
| --- | --- | --- | --- | --- |
| settlement | Same bill, original installation first and second | Tenant + client-order cash advisory lock | Key probe succeeded, both tests failed | 2 passed |
| settlement | Settlement before close and close before settlement | Original pos_opening_entries row lock | Row probe succeeded, both tests failed | 2 passed |
| settlement | Interrupted cash versus POS POST and drawer PUT | restaurant_orders parent row lock | Row probe succeeded, both tests failed | 2 passed |
| review | Direct first and sync first | pos_offline_devices row lock | Row probe succeeded, both tests failed | 2 passed |
| review | Two managers deciding one revision | pos_offline_reviews row lock | Row probe succeeded, test failed | 1 passed |

T044, T051 and T096 remain unchecked for the lead's independent PostgreSQL 18 rerun.

### Delta 5 — deletion and reviewer policy

This run supersedes the earlier environment and blocker notes. PostgreSQL was available for K2. The PM limited the tenant-deletion fixture to 006 ownership. The original 0169 case failed at chart_of_accounts_tenant_id_fkey before the fixture change. No chart_of_accounts or gl_entries records are seeded by this test now. It still snapshots populated 006 rows for both tenants, verifies rollback, deletes all of A's offline records and checks B and global accounts for equality. This does not prove general ledger deletion. No deletion routine, migration, journal or production FK changed.

`node node_modules/jest/bin/jest.js --ci --maxWorkers=1 'offline-delete-tenant.pglite|offline-migration.pglite'` passed 6/6.

| Task | File and passing case |
| --- | --- |
| T091 | src/lib/billing/__tests__/offline-delete-tenant.pglite.test.ts — deletes only A with populated POS parents at 0169_offline_pos_devices (0168_branch_kitchen_output also passed) |
| T093 | src/lib/db/__tests__/offline-migration.pglite.test.ts — adds nullable cash evidence, scoped receipt uniqueness and deferred money ownership without backfill. Also names each offline SQL check and records it in the schema and snapshot. The T091 case checks the typed late event, posting evidence, duplicate approval and deletion. |

The approving manager uses their own current branch and manageSales authority. There is no live device lookup or assignment check for the reviewer. Device proofs and frozen submission signatures are verified on direct replay and sealed intake before storage. The manager verifies immutable action provenance, opening ownership and frozen evidence consistency. In offline-quarantine.pglite.test.ts the two assignment variants cover a different manager approving with the original cashier deactivated, membership removed and the device revoked. restaurant_orders.created_by stays with the cashier. pos_offline_reviews.resolved_by and pos_offline_action_events.actor_user_id identify the manager. The cash cases verify ten sales and their review owners.

Recovery uses getClientIp with one trusted hop and a second shared counter keyed by verified device and grant. Local memory stores at most 4096 confirmed denials, never positive allowances. Eviction removes the oldest denial and falls back to the database. offline-limits.pglite.test.ts covers forged leftmost values, denial isolation across addresses and devices, a verified grant across addresses, and eviction under capacity pressure.

### Delta 5 — final targeted checks

All 128 tests across 29 distinct suites passed after restoration. This total includes the nine K2 tests and the six migration and tenant deletion tests above. It excludes retries and deliberate negative checks. The remaining commands ran with DATABASE_URL_TEST removed from the child environment.

```powershell
# 53 passed
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 'tenant-id-only-predicates-ratchet|branch-(scope|writers)-ratchet|delete-tenant-fk-coverage.pglite'
# 26 passed
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 'offline-(review|quarantine|kitchen|reauthorization|limits|orders|permanent-command|origin|delivery).pglite'
# 34 passed
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 'offline-(sync|pricing|savepoint|settlement|money-disposition|late-sale|audit|variance|close|money|receipt).pglite'
```

Targeted TypeScript diagnostics for 17 files returned zero errors. Targeted ESLint passed after renaming the test fixture setup function to configurePostgresFixture. No full Jest or project-wide type check ran. No schema changes were needed in this delta.

### Delta 6 — PostgreSQL 18 lock order on c60de727

The order for affected writes is sorted cash identities, register, challenge/action/review rows, opening rows, branch table-bill advisory lock, order and tables. A repeated acquisition of an already held lock is re-entrant. The device write lock in the earlier K2 notes is now FOR NO KEY UPDATE in both device and recovery paths. It still serializes register writers and permits the KEY SHARE taken by offline_order_origin. The same-bill contention matcher requires pg_advisory_xact_lock(hashtextextended(...)) so waiting on the branch lock cannot satisfy it.

Each new PostgreSQL case ran with the repair, then with just its corresponding change temporarily reversed using the same file and `-t F1` through `-t F4` respectively. Each negative run failed one test. The source was restored byte for byte before the next experiment. The two complete suites passed again after restoration.

| Case | Positive observation | Isolated negative check |
| --- | --- | --- |
| F1, review suite | Manager accepts a held create while another bill on the same register waits on the opening. Both return 200, both actions are confirmed and neither has a Shift closed review. | Restoring FOR UPDATE in device.ts reproduced deadlock detected on the origin-device FK insert. |
| F2, settlement suite | Settlement holds the branch before the order. DELETE waits and returns the business rejection 400 after settlement returns 200. The sale stays linked and there is no payment review. | Removing the early settlement branch advisory lock made DELETE return 500 instead of 400. |
| F3, settlement suite | Transfer holds the target opening immediately after the original. The concurrent online header PUT waits, then receives 409 after transfer succeeds with 200. | Moving the target opening after the order let the NOWAIT probe succeed at the order gate instead of raising 55P03. |
| F4, settlement suite | Both installations can create bills with the opening locked FOR UPDATE before the branch advisory. The second writer waits at the opening. Both return 200. | Removing the upfront exclusive opening lock allowed FOR SHARE NOWAIT at the branch gate, exposing the potential late upgrade in bindCashGuard. |

F3 and F4 fail at the lock probe before starting the follower when the fix is absent. Only F1 exposed the database deadlock error directly. The early branch acquisition also covers closed-shift and financial review, late settlement, cash binding and kitchen writes.

The order and kitchen resolvers map only hierarchy and branch access errors to Shift closed. The two new offline-savepoint.pglite cases exercise 40P01, 55P03, 57014 and 40001 as direct, query-wrapped and AbortWrite-attached errors. Before the change the submissions resolved instead of rejecting. After the change neither tenant has an action or review for the failed attempt and the same request succeeds on retry. The offline-limits.pglite missing-IP case observed two shared unknown attempts before the fix. With the fix it observes only the verified recovery identity counter and a 429 when exhausted.

Commands ran sequentially. Both PostgreSQL test URL variables were removed from the child environment for the final three commands.

```powershell
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 --runTestsByPath src/lib/pos/__tests__/offline-review-concurrency.pg.test.ts
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 --runTestsByPath src/lib/pos/__tests__/offline-settlement-concurrency.pg.test.ts
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 'tenant-id-only-predicates-ratchet|branch-(scope|writers)-ratchet|delete-tenant-fk-coverage.pglite'
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 'offline-(review|quarantine|kitchen|reauthorization|limits|savepoint|orders|permanent-command|device|delivery|grant).pglite'
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 'offline-(sync|pricing|settlement|money-disposition|late-sale|audit|variance|close|money|receipt).pglite'
```

Final results in command order were 4/4, 9/9, 53/53, 36/36 and 32/32. All 134 tests across 28 suites passed, excluding deliberate negative runs and repeats. Targeted ESLint and TypeScript diagnostics passed for the 12 changed TypeScript files. No full Jest or project-wide type check ran. No schema changes. T044, T051 and T096 remain open for the lead.


### Global lock order for 006

This is the acquisition order for shared resources in 006. Skip stages a path does not use. Reading an immutable key to discover the lock set, inserting private rows, and re-reading an already locked row do not acquire a competing writer lock. The branch advisory serializes the bill work for a branch, including multiple bills in a replay batch.

1. Take cash-identity advisory locks (`pg_advisory_xact_lock`) in sorted, distinct tenant/bill key order. A manager discovers the key before locking the review. Device reset discovers all relevant keys before locking the register, then rechecks the set and asks for retry if intake introduced another key.
2. Lock the device with `FOR NO KEY UPDATE`. A historical manager decision uses its own session and can skip the device. Origin-device foreign keys can take `KEY SHARE`.
3. Lock challenge, action and review rows under the appropriate device and bill locks. Reauthorization locks the batch actions and reviews up front. Intake reserves all actions before processing holds. Updates to the same bill's dependent actions and review records are serialized by the cash key.
4. Lock opening rows (`pos_opening_entries`) with `FOR NO KEY UPDATE` on first access. This excludes competing writers and remains compatible with FK `KEY SHARE`. Transfer checks the original closed opening then the open target. Reauthorization and intake lock distinct openings in database UUID order before processing the batch. The offline shift resolver requests this mode even for a line or kitchen operation. Snapshot downloads use the default FOR SHARE. The bound order.complete PUT reuses the caller’s locked opening and performs no shift lookup. It touches no other shift.
5. Late settlement locks the submitted closing row (`pos_closing_entries`), then reads its cash reconciliation row `FOR SHARE`. It does not upgrade that lock.
6. Take the branch table-bill advisory (`lockBranchTableBills`) before locking existing restaurant orders or inserting a new one. Lock the parent order before mutating its lines or related kitchen work. Batches replay in dependency order under the branch advisory. The bound completion PUT inherits this advisory and the order lock from settlement. It skips lockTableBillWrites because scanning all open shifts here would reverse steps 4 and 6. Online PUT still acquires its own locks.
7. For kitchen writes, take the order before the kitchen header and its allocations. For an acknowledgement or reset that only checks delivery, the kitchen row is read `FOR SHARE` and no order lock follows. Dining table changes follow their parent order, with multi-table locks in id order. Completion settles kitchen work before releasing a table.
8. Financial decisions lock an existing sale or refund reference after the parent order. Checkout settles kitchen work, inserts the sale and locks stock items `FOR UPDATE` before inserting sale lines. Stock finalization reuses the item locks. The offline historical item and modifier lookups are plain reads. They compare current eligibility, tax settings and prices at read time with the signed evidence. The snapshot supplies the accepted historical price. These lookups reserve no stock and hold no catalog row locks across opening or branch acquisition.

A database lock failure (`40P01`, `55P03`, `57014` or `40001`) must abort the transaction. If a nested sales POST or completion PUT reports a server failure, settlement throws before response conversion or durable conflict handling. Business refusals remain eligible for review. This order supersedes the earlier opening `FOR UPDATE` wording in the Delta 6 experiments.

### Delta 7 — retry and lock checks on ffdbb72c

Each negative check temporarily reversed the named change and restored the file byte for byte before further validation. The PostgreSQL suites ran in separate invocations on the local throwaway instance. No migration was changed.

| Finding | Positive proof | Negative result |
| --- | --- | --- |
| B1 | `offline-savepoint.pglite.test.ts`, filter `B1`. Both sale.create and order.complete receive a synthetic 503 and four trigger exceptions on the real nested sales insert or order update (40P01, 55P03, 57014, 40001). Each failure leaves no action or review in either tenant and no pending action on the bill. The same command then succeeds. A separate 409 INSUFFICIENT_STOCK case retains its review. | Removing the status check caused both 503 cases to resolve instead of rejecting. The stock case still passed. |
| I1 | `offline-settlement-concurrency.pg.test.ts`, filter `I1`. At the branch gate an independent connection acquires the item's NO KEY UPDATE lock NOWAIT. The original and duplicate submissions succeed. | Restoring historical FOR SHARE queries failed the stock writer probe on items. The probe exercises the item path. Both item and modifier lookups use plain reads. |
| I2 | Same suite, filter `I2`. Two distinct backend PIDs pause after inserting different actions on one opening. Both submissions succeed with distinct confirmed orders under default FK timing and with the opening FK set IMMEDIATE in both transactions. | The 0169 opening FK is DEFERRABLE INITIALLY DEFERRED. The default race also passed before the repair. With the early FK check, restoring FOR UPDATE reproduced deadlock detected, both on the original explicit select and on reversing the final resolver mode. |
| I3 reauthorization | `offline-reauthorization.pglite.test.ts`, filter `I3`. A line add followed by a new bill releases both. SQL tracing shows sorted opening locks before the branch and no opening FOR SHARE. | Omitting the batch lock failed the order assertion. Independently reverting the resolver to its default produced two opening FOR SHARE statements. |
| I3 intake | `offline-quarantine.pglite.test.ts`, filter `I3`. Three sealed commands carry two openings in reverse order with one duplicate. One ordered lock query covers the two distinct ids before the first hold. | Removing intake pre-locking yielded zero ordered opening locks. |
| I3 reset | Same suite, filter `accepts revoked`. Both manager assignment variants check the actual cash key and its position before the device lock. | Removing the advisory call failed both cases with a missing lock index of -1. |

The reservation barrier confirms both inserts before releasing either transaction. The immediate constraint setting is test-local. The original deadlock was not observed with the migration defaults.

The first broader PGlite run passed 40 of 41 cases. The old automatic-kitchen rollback test expected a durable 409 for both incorrect quantities and an injected invoice database failure. The quantity case still expects 409. The invoice case now requires the nested HTTP 500 to abort, verifies empty kitchen, sales and payments tables in both tenants, checks for no pin or review, removes the fixture failure and retries the identical request. Exactly one ticket, sale and payment result. The two affected suites passed 12/12 in isolation. Reversing B1 again failed both nested 503 cases and the invoice case while the stock refusal passed. The tests mock asynchronous error logging to avoid sharing the fixture connection with background writes and verify the actual SQLSTATE supplied to the logger.

Final commands ran sequentially with the two PostgreSQL URL variables removed from the child environment for non-PostgreSQL tests.


```powershell
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 --runTestsByPath src/lib/pos/__tests__/offline-review-concurrency.pg.test.ts
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 --runTestsByPath src/lib/pos/__tests__/offline-settlement-concurrency.pg.test.ts
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 'tenant-id-only-predicates-ratchet|branch-(scope|writers)-ratchet|delete-tenant-fk-coverage.pglite'
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 'offline-(review|quarantine|kitchen|reauthorization|limits|savepoint|orders|permanent-command|device|delivery|grant).pglite'
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 'offline-(sync|pricing|settlement|money-disposition|late-sale|audit|variance|close|money|receipt).pglite'
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 'lib/branches/__tests__/operations.pglite|branch-scope-operations.pglite'
```

Final results in command order were 4/4, 12/12, 53/53, 41/41, 32/32 and 49/49. All 191 tests in 30 distinct suites passed, excluding deliberate negative experiments and repeat runs. Targeted TypeScript diagnostics and ESLint passed for 20 TypeScript files. No full Jest or project-wide tsc ran. T044, T051 and T096 remain open for the lead.

### Delta 8 — bound completion on b5348031

The N1 PostgreSQL 18 race pauses A after the branch advisory and observes B waiting on it while adding a line on a second opening. Before the fix and again with the PUT guards temporarily reverted, PostgreSQL reported deadlock detected. After byte-for-byte restoration both returned 200, A completed and B had two lines. Snapshot and stock tests also verified FOR SHARE on download and the real sales 400 Insufficient stock response retained for review (outer 409).

Final targeted Jest runs used --ci --maxWorkers=1. Settlement and review ran separately (13/13 and 4/4), T105 and branch scope passed 32/32, and six PGlite suites passed 42/42. Targeted TypeScript diagnostics and ESLint passed for five files.
