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

Data change for 0171_offline_pos_devices comprises four tenant-owned history and ceremony tables, zero initial device counters and company revision, and uniqueness for three targeted settings. No historical financial records or grants were created. Idle defaults to five minutes at read time.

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
| T091 | src/lib/billing/__tests__/offline-delete-tenant.pglite.test.ts — deletes only A with populated POS parents at 0171_offline_pos_devices (0168_branch_kitchen_output also passed) |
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

### 5.7b part 1 delta 2 on ee8acfb0

Uncommitted continuation in feat/5-7b-offline-credit. This is not pilot sign-off. The locally available pospay/main was ae03bec3. No PostgreSQL race, real payment, migration on a live database, full Jest, full TypeScript or physical-device acceptance was performed.

#### Dependency and task disposition

| Tasks | Payments dependency and remaining work |
| --- | --- |
| T140 | None. Rollback and generation ownership tested with PGlite. |
| T141 | None for synthetic retention and rollback tests. No live credit or late collection writer required. |
| T142, T143 | None for DDL and release on removal under the PM retention decision. Live issuance still needs R3. |
| T144, T150 | None. Configuration only. |
| T145, T146, T148, T151, T152, T153 | R3 for authoritative customer exposure, reservations, all connected debt writers and release. Stopped before enabling issuance. Device transition protection and aggregate constraints alone cannot enforce customer headroom. |
| T147 | Local storage can be tested independently. End-to-end tests need R3-backed signed assignments and settlement. No spendable balance installed. |
| T149, T154, T155 | R3 for on-account settlement and R2 for any linked loyalty calculation. Only the authorized settings UI and the blocked-transition path are present. No credit checkout or receipt. |
| T156, T157, T158, T159, T160, T161, T162, T163 | None for manual capture, original guard, review or report matching. T159 awaits actual PG18 lock observations. T160 uses simulated report responses. |
| T164, T165 | No dependency for open guest payments or verified declines. R1 for the closed-opening path and R2 for customer loyalty. Open guest card and KNET use the original sales writer, with no automatic authorization. Late, competing and customer-linked approvals stay protected. Full M1, pre-parent historical binding, additional-money follow-up and connected UI acceptance remain open. |
| T166, T167, T168, T169 | R1 for late card/KNET, R3 for credit and R2 for linked loyalty. Only authorized reference search, pending history and open-guest posting are covered. Late non-cash GL, variance, reporting and financial acceptance remain open. |
| T170 | R1, R2 and R3 for complete acceptance. Lead runs K2. Physical Windows Chrome and iPad Safari/Home Screen, personal authenticator, restart, sustained outage, print checks and SC-001–018 remain open. |
| T171, T172, T173 | No direct Payments dependency for running gates. Complete release awaits all three, full validation, independent reviews, heavy debate, G3 evidence, PM numbering, CI and merge. |

The local main still associates a collection shift only for cash in the late payment path. The sales loyalty path still uses floating arithmetic and Math.floor. The shared reservation-aware positive credit limit guard is absent. Do not enable credit or historical electronic posting from these partial results.

#### Data change

`drizzle/0172_offline_pos_credit.sql`, `drizzle/meta/0172_snapshot.json` and the journal follow 0171. Journal idx 172 and when 1797326924155 follow idx 171 and when 1797326209983. No historical customer or payment backfill.

The new financial table `pos_offline_credit_allocations` has numeric(14,3) columns `customer_cap`, `device_cap`, `assigned_amount`, `consumed_amount` and `released_amount`. The sixth money column is `pos_offline_devices.active_device_cap` of the same type. The active generation ID, allocation pointer, terminal method, identity, match attribution, review flag, report interval and digest are additional non-money fields. The two cap settings use existing settings storage. RLS is enabled and forced with a restrictive branch policy. app_user has no allocation DELETE grant.

Allocation parents and the action reference use ON DELETE RESTRICT. Device or grant revocation and customer archival retain the allocation, set state released, record the timestamp and actor, and release the remaining balance. Open is assigned minus consumed minus released. No money column was added in delta 2. Hard deletion of a protected parent fails even after archival. The unchanged erasure helper rolls back at offline_credit_customer_fk (23001).

0172 adds only invoker functions. The existing scoped challenge cleanup stays in 0171.

#### Lock order and pending K2 evidence

- Settings lock the tenant revision before writes. Allocation insertion takes the issuing device FOR NO KEY UPDATE at step 2, then validates the grant and customer under shared locks. Customer removal locks affected devices in UUID order before the customer, rechecks membership and releases active allocations. Device and credential revocation start with the device before changing grants or allocations. None of these paths subsequently acquires bill locks or posts debt.
- Registration uses sorted bill advisories, device, challenge where applicable and sorted tenant/terminal advisories before reservation and reviews. The terminal key serializes coverage with delayed registration. Opening NO KEY UPDATE precedes the branch table-bill advisory and parent FOR UPDATE. The binder preserves earlier sales.
- Report confirmation discovers bill keys, locks them in order, then takes the terminal advisory and validates the complete scoped set and revisions before assigning matches. Manager recovery and verification take the bill identity before review and action. Approval then locks the original opening, branch advisory and order before kitchen and sale work. Decline skips unused stages. No closed-opening posting was added.
- `src/lib/pos/__tests__/offline-credit-concurrency.pg.test.ts` exercises simultaneous settings updates and the database ceiling trigger, both orderings of production customer and device removals, repeat revocation and denied parent deletion. `src/lib/pos/__tests__/offline-settlement-concurrency.pg.test.ts` adds both writer directions, delayed report contention, a rejected mismatched reference, two reviewers and two orders competing for an approval. Both depend on the localhost-only DATABASE_URL_TEST harness. No observed waits claimed. Customer-wide K2 remains blocked on R3.

#### Executed cases for checked tasks

- T140 in `src/lib/db/__tests__/offline-migration.pglite.test.ts`
  - `rolls back 0172 and enforces scoped generation and report constraints`
- T141 and T143 in `src/lib/billing/__tests__/offline-delete-tenant.pglite.test.ts`
  - `deletes only A with populated POS parents at 0172_offline_pos_credit`
  - `preserves both tenants when RESTRICT protects consumed and archived allocations`
- T142 and T143 in `src/lib/db/__tests__/offline-migration.pglite.test.ts`
  - `rolls back 0172 and enforces scoped generation and report constraints` checks all seven RESTRICT edges.
- T141 and T142 in `src/app/api/__tests__/offline-credit.pglite.test.ts`
  - `releases only remaining credit on device removal and retains immutable evidence` and its customer and grant variants. Each checks refused hard deletion and conservation (5.000 assigned, 1.125 consumed, 3.875 released, 0.000 open).
  - `keeps a sibling grant active until its own removal and refuses a revoked assignment`
- T142 in `src/app/api/__tests__/offline-grant.pglite.test.ts`
  - `issues one bounded grant after actual ES256 registration and assertion, never a second from the same login` covers revocation during credential replacement.
- T144, T150 in `src/app/api/__tests__/offline-settings.pglite.test.ts`
  - `isolates revisions, idle permissions, retry and audit from other settings and companies`
- T156, T161 in `src/lib/pos/__tests__/offline-terminal.test.ts`
  - `protects a reference-free attempt across reload and never issues a paid document`
  - `signs capture separately, preserves the kitchen batch and prints only an unverified acknowledgement`
- T157, T162 in `src/app/api/__tests__/offline-terminal.pglite.test.ts`
  - `flags a delayed upload after a finalized date and refuses both competing collections or generic rejection`
  - `posts the approved open guest card once with the original reference and zero cash`
  - `posts the approved open guest knet once with the original reference and zero cash`
  - `keeps incomplete terminal evidence protected and recovers the original once before report matching`
  - `preserves a preceding POS settlement and subsequent signed terminal evidence without posting another sale`
- T158, T163 in `src/app/api/__tests__/offline-terminal-report.pglite.test.ts`
  - `requires original branch and a complete current review set, matches once and retains uncovered exposure`
  - `uses receipt instants, rejects missing capture or ambiguous references and never widens either margin`
- T158, T163 in `src/app/api/__tests__/offline-terminal.pglite.test.ts`
  - `flags a delayed upload after a finalized date and refuses both competing collections or generic rejection`
  - `flags overlapping retained reports on first receipt and keeps the same pending original on retry`
- T160 in `src/components/pos/__tests__/OfflinePayment.test.tsx`
  - `shows only enabled terminal methods, waits for durable preparation and never calls capture a paid sale`
- T160 in `src/components/pos/__tests__/OfflineReview.test.tsx`
  - `keeps terminal references as text and exposes only a report-backed decline`
  - `submits only explicitly confirmed report coverage and current revisions`
- T162 in `src/components/restaurant/__tests__/OrderDetailDrawer.money.test.tsx`
  - `hides collection while an offline payment is protected`
- T160 in `e2e/tests/ui-workflows/14-offline-pos-reconciliation.spec.ts`
  - `twenty unverified card and KNET attempts survive reload until a supplementary report and explicit decline`

#### Commands and outcomes

The test commands below use the installed repository runner. Each line of paths is a separate group for `node node_modules/jest/bin/jest.js --ci --maxWorkers=1 --runTestsByPath <paths>`. Totals count the latest result per file, excluding repeat runs. Jest JSON reports were used to distinguish native test outcomes from PowerShell stderr decoration.

- 25 targeted Jest suites passed 108/108 unique cases. Before implementation the three removal variants failed on missing grant_id and the migration case failed on the RESTRICT count.
- 15 repository gates passed 603/604 cases after removing four resolved customer predicates from the T105 baseline and rerunning the ratchet. Only `src/lib/billing/__tests__/delete-tenant-fk-coverage.pglite.test.ts` failed in `freezes the uncovered foreign keys of the erasure helper`. Six new edges from pos_offline_credit_allocations remain uncovered. They are offline_credit_archiver_fk and offline_credit_user_fk to users, offline_credit_customer_fk to customers, offline_credit_device_fk to pos_offline_devices, offline_credit_grant_fk to pos_offline_grants and offline_credit_tenant_fk to tenants. The helper and its coverage baseline are unchanged.
- `npm run validate:migrations` passed for 173 files with no gap. `src/__tests__/migrations-integrity.test.ts` passed 4/4. Offline drizzle-kit generate with a dummy DATABASE_URL reported No schema changes, nothing to migrate.
- `node node_modules/typescript/bin/tsc -p .delta-tsconfig.json --pretty false` passed with a temporary include list of 51 touched TS/TSX files, noEmit and incremental false. `node node_modules/eslint/bin/eslint.js <same files>` returned zero errors and warnings. The generated temporary config and logs were removed.
- Playwright ui-workflows discovery found 762 tests in 18 files. After `npm.cmd run build:offline`, workflows 12, 13 and 14 passed 21/21 on Chromium with one worker using built assets and simulated APIs on loopback port 35742. No physical device or provider was used.

```text
src/lib/billing/__tests__/offline-delete-tenant.pglite.test.ts src/lib/db/__tests__/offline-migration.pglite.test.ts
src/app/api/__tests__/offline-credit.pglite.test.ts src/app/api/__tests__/offline-settings.pglite.test.ts
src/app/api/__tests__/offline-terminal.pglite.test.ts src/app/api/__tests__/offline-terminal-report.pglite.test.ts
src/app/api/__tests__/offline-grant.pglite.test.ts src/lib/pos/__tests__/offline-terminal.test.ts
src/app/api/__tests__/offline-limits.pglite.test.ts src/app/api/__tests__/offline-quarantine.pglite.test.ts
src/app/api/__tests__/offline-money-disposition.pglite.test.ts src/app/api/__tests__/offline-late-sale.pglite.test.ts src/app/api/__tests__/offline-audit.pglite.test.ts
src/app/api/__tests__/offline-sync.pglite.test.ts src/lib/accounting/__tests__/offline-late-sale.pglite.test.ts src/app/api/__tests__/offline-variance.pglite.test.ts
src/lib/pos/__tests__/offline-sync.test.ts src/lib/pos/__tests__/offline-checkout.test.ts src/lib/pos/__tests__/offline-cash.test.ts
src/components/pos/__tests__/OfflineReview.test.tsx src/components/pos/__tests__/OfflineQueue.test.tsx src/components/pos/__tests__/OfflinePayment.test.tsx
src/components/pos/__tests__/RunningBillsModal.test.tsx src/components/restaurant/__tests__/OrderDetailDrawer.money.test.tsx src/components/pos/__tests__/OfflineIdleSettings.test.tsx
src/app/api/__tests__/offline-terminal.pglite.test.ts src/lib/billing/__tests__/offline-delete-tenant.pglite.test.ts src/lib/pos/__tests__/offline-terminal.test.ts
src/app/api/__tests__/offline-terminal.pglite.test.ts src/app/api/__tests__/offline-terminal-report.pglite.test.ts src/lib/pos/__tests__/offline-terminal.test.ts
src/app/api/__tests__/offline-terminal.pglite.test.ts src/components/pos/__tests__/OfflineReview.test.tsx src/app/api/__tests__/offline-terminal-report.pglite.test.ts
src/__tests__/branch-scope-ratchet.test.ts src/__tests__/attendance-inventory.test.ts src/__tests__/attachment-public-url-ratchet.test.ts
src/__tests__/company-only-ratchet.test.ts src/__tests__/branch-writers-ratchet.test.ts src/__tests__/invoice-writers-ratchet.test.ts
src/__tests__/no-hardcoded-plan-price.test.ts src/__tests__/storage-reuse-lock-ratchet.test.ts src/__tests__/permission-load-ratchet.test.ts
src/app/api/__tests__/company-only-403.pglite.test.ts src/__tests__/tenant-id-only-predicates-ratchet.test.ts src/__tests__/tenant-isolation-inventory.test.ts
src/lib/db/__tests__/migration-0150-branch-rls.pglite.test.ts src/lib/billing/__tests__/delete-tenant-fk-coverage.pglite.test.ts src/lib/db/__tests__/app-user-grants.pglite.test.ts
```

### 5.7b delta 3 on 279d1039 — T159 PostgreSQL 18.7

The original pair reproduced 23 passes and three failures in 377.763 s. Both manager cases submitted lowercase method names inside an uppercase-only terminal ID (400 before contention). Orders tried open to completed without an existing linked sale (INVALID_TRANSITION). The fixture now issues a real close PUT and carries its version into the contenders. No production race was reproduced. The lead's all-26 failures were not reproduced locally and counts alone do not identify their cause.

The previous harness replayed migrations six times and created eleven additional clones per invocation. PostgreSQL showed WalSync during DDL and CheckpointDone during disposal. Some tests reused a pool, login and installation. The revised harness replays the journal once per file in a fresh template0 database, with asynchronous commit only for the temporary migration connection. Each test uses a fresh tenant namespace, matching origin, host and RP ID, new installation and a separate two-connection pool. Application transactions retain server defaults. The admin connection observes pg_blocking_pids on the same local server and port. No reset or data cleanup runs against the supplied parent database.

```text
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 --runTestsByPath src/lib/pos/__tests__/offline-credit-concurrency.pg.test.ts src/lib/pos/__tests__/offline-settlement-concurrency.pg.test.ts
```

Ten consecutive invocations on the same loopback instance passed 26/26 each (260/260), with no retries. Durations in seconds were 107.716, 117, 108.506, 108.599, 107.757, 114.331, 104.713, 106.363, 104.157 and 104.915. After the tenth invocation, there were zero leftover test databases, other test sessions or advisory locks.

#### Negative controls

Each mutation was temporary. The changed files were restored byte for byte after each group. All 26 distinct Jest cases failed under at least one matching mutation. A failed lock probe establishes missing exclusion, without implying a second sale occurred.

| Case and variants | Reversal and observed failure |
| --- | --- |
| Credit settings | Removing the revision lock let the winner return 200 without the lock. |
| Frozen generation | Without the device lock the NOWAIT probe succeeded. Separately, disabling the aggregate limit admitted 9.000 against 8.000 instead of raising 23514. |
| Allocation archival, customer first and device first | Removing the customer route's ordered device lock lost the leader lock and the follower's expected device wait respectively. |
| Recovery across installations, both winners | Removing the bill advisory let the probe acquire the same key. |
| I1 | Restoring the catalog FOR SHARE blocked the independent item writer. |
| I2, deferred and immediate | Taking the opening before reservation prevented both backends from reaching the barrier in both modes. Separately, changing NO KEY UPDATE to UPDATE deadlocked with immediate FK checking. The deferred variant alone passed that second mutation. |
| F2 | Removing parent row locks allowed settlement to return 200 without the observed order lock. |
| F4 | Reverting to the shared opening lock let the independent SHARE probe succeed. |
| F3 | Removing the target opening lock let the independent writer probe succeed. |
| N1 | Restoring the bound PUT's extra shift scan and locking caused a PostgreSQL deadlock. |
| Closing, sale first and close first | Downgrading both initial opening locks to SHARE made close return a non-OK response after sale, and deadlocked with close first. Downgrading to KEY SHARE alone missed the close-first lock but the sale-first case still passed. |
| Interrupted cash and terminal registration first, POS and Orders | Removing the pending guards yielded [409, 200] instead of [409, 409] in all four cases. |
| Delayed terminal registration | Removing the terminal advisory let report finalization return 200 without the lock. |
| Two reviewers, card and KNET | Without the review row lock the independent NOWAIT probe succeeded in both cases. |
| POS and Orders first | Removing order locks let each online writer return 200 without acquiring the required parent lock. |
| One approval across two orders, both winners | Without the terminal advisory the independent probe acquired the key. Removing the prior-claim check alone lost the inconsistent competitor. Removing that check and offline_approved_once together produced two matched_approved rows with null sale IDs for one approval. |

After restoration, both PostgreSQL suites passed 26/26 again in 112.88 s. The final cleanup checks also returned zero. Targeted TypeScript and ESLint checks passed on eight changed TypeScript files.

The PM-approved DT-OFFLINE-CREDIT baseline in `src/lib/billing/__tests__/delete-tenant-fk-coverage.pglite.test.ts` passed 3/3. Tenant erasure with allocations still fails closed by design. No erasure helper, production lock or migration change remains. T159 sign-off stays with the lead.

### 5.7b part 1 review round 1 on f55fc645

All five findings reproduced or were confirmed by inspection. The changes require no new Payments dependency, monetary column, table, elevated branch scope or SECURITY DEFINER. Issuance remains gated on R3. Card authorization remains manual.

| Finding | Fix and evidence |
| --- | --- |
| P1 report lock order | `src/lib/pos/offline/terminal.ts:122-141` discovers only unresolved reviews. It locks distinct sorted bill identities, then the terminal, then rechecks the same action/review/bill set without row locks. New candidates cause STALE_TERMINAL_REPORT before the restricted FOR UPDATE. `src/app/api/__tests__/offline-terminal-report.pglite.test.ts:6` covers resolved reviews. `src/lib/pos/__tests__/offline-settlement-concurrency.pg.test.ts:205` adds `rechecks newly discovered bills before terminal recovery, unsafe locking join %s`. |
| P1 duplicate approval | `terminal.ts:73,164,177` and `src/lib/pos/offline/replay.ts:131` keep writes under the original branch scope. A savepoint handles only 23505 on offline_approved_once. The existing approval stays intact and the competitor becomes inconsistent and flagged without discarding unrelated matches. The deferred report FK allows recording the final classifications in the immutable event. A duplicate report identity aborts the transaction with 409. `src/app/api/__tests__/offline-terminal-report.pglite.test.ts:6`, `requires original branch and a complete current review set, matches once and retains uncovered exposure`, and `offline-terminal.pglite.test.ts:189`, `keeps cross-branch approvals inconsistent on upload and confirmation without losing other entries`, failed before the fix with 409 and CONFLICT respectively. |
| P2 customer archive | `drizzle/0172_offline_pos_credit.sql:8-16`, `src/lib/db/schema.ts:1417-1418` and the customer POST/PUT duplicate checks exclude archived rows. The existing delete decision is unchanged. `src/lib/pos/offline/orders.ts:90` refuses archived associations. `src/app/api/__tests__/offline-credit.pglite.test.ts:37`, customer removal variant, checks contact reuse, duplicate refusal and PUT. `offline-review.pglite.test.ts:99`, `corrects an association and transfers or cancels closed-opening work using the confirmed dependency`, rejects the archived association before accepting a valid correction. The old behavior gave 400 on reuse and 200 on an archived association. |
| P2 device cap | `src/lib/pos/__tests__/offline-credit-concurrency.pg.test.ts:33`, `serializes different customers sharing one frozen generation`, seeds customers before the race and asserts app_user and active row security on both connections with transaction-local tenant and branch settings. Both transactions commit explicitly to exercise the deferred aggregate check. `src/lib/db/__tests__/offline-migration.pglite.test.ts:123`, `rolls back 0172 and enforces scoped generation and report constraints`, also exercises the restricted insert and 23514 on commit. |
| Revocation integrity | `0172_offline_pos_credit.sql:19-28,330` and `schema.ts:8717` pair revoked_by with revoked_at. Validation runs immediately when historical data permits. For a 0171 revocation lacking an actor, the CHECK enforces all subsequent writes while preserving the unknown historical actor. The migration rollback test covers both paths. `offline-credit.pglite.test.ts:127`, `requires both grant revocation fields even without allocations`, and the three removal cases cover one-sided writes and a clock behind assigned_at. |

PG18 remains with the lead. The report race pauses discovery, commits another registration and pauses the production recovery route after it locks the new review. The safe case requires 409 on the report, 200 on recovery and no report event. The negative control reinstates FOR UPDATE on the report connection's recheck with the same parameters, coordinates the two backends through pg_blocking_pids and requires PostgreSQL 40P01. No production switch or retry is involved.

Final local checks used targeted Jest with --ci --maxWorkers=1. The latest results per file were 116/116 across 26 targeted suites and 608/608 across 16 repository suites including migrations-integrity 4/4. The branch writer inventory stayed unchanged. The migration suite passed 5/5 after flushing the old fixture's deferred FK events inside the rollback test. Offline Drizzle generation reported no schema changes after regenerating the 0172 snapshot. Numbering validation covered 173 migrations through 0172. Chromium workflows 12 through 14 passed 21/21 against built assets on loopback with simulated APIs. No PostgreSQL concurrency sign-off is claimed.

### 5.7b delta 5 on f590e2ae (PG 18.7)

The unmodified pair failed 1/28 on the new instance. The second retained-approval variant received RATE_LIMITED from the enrollment challenge before contention. The fixtures shared the fallback IP key `unknown` across restaurants and could exceed 60 challenges in 60 seconds. Each case now uses a distinct documentation IP and verifies exactly two persisted challenge attempts after seeding. The production quota and transaction paths are unchanged.

The initial invocation started about 15 seconds after PostgreSQL startup. The reported 28/28 startup failures did not reproduce. Each file already created its own UUID database from template0. The setup now waits for a writable server and holds one session advisory lock on the shared control database across creation and journal replay, including cluster role provisioning. Only readiness may repeat. The six offline-bootstrap unit cases cover startup, permanent failures, lock lifetime and single execution on DDL failure.

```text
npx.cmd --no-install jest --ci --maxWorkers=1 src/lib/pos/__tests__/offline-credit-concurrency.pg.test.ts src/lib/pos/__tests__/offline-settlement-concurrency.pg.test.ts
```

The ten-run proof used a newly named control database created from template0 on the supplied loopback instance. There was no container restart or cluster role reset. All ten runs passed 28/28 (280/280). Durations in seconds were 129.052, 123.885, 156.989, 133.639, 132.713, 128.126, 159.993, 132.070, 121.650 and 118.158.

Fourteen temporary mutation groups produced 32 expected failures covering all 28 distinct cases. The delta 3 controls above still caught missing exclusion, 9.000 against 8.000, competing 200 responses and deadlocks. Removing the single-approval index allowed duplicate matching. Restoring the locking join in confirmReport deadlocked. Disabling the unsafe-join injection in the companion control yielded null instead of 40P01. Each group restored its inputs byte for byte. After restoration, both suites passed 28/28 in 113.751 seconds. Cleanup left zero QA databases, other clients or advisory locks.

### 5.7b review round 2 on 5d5e15aa

- Before the change, the four online calls in `offline-credit.pglite.test.ts` returned 200 for an archived buyer. Order POST, header PUT and credit GET/POST now return 404. The test also verifies no new order link or credit transaction, then exercises an active buyer.
- The customer removal case returned 200 for a profile default, then 400 when an unrelated dependency hid the archive conflict. Company-wide archive checks now return 409 with CUSTOMER_POS_DEFAULT or CUSTOMER_OPEN_ORDER in both the legacy code field and the requested issue descriptor. The test covers another branch, open and closed orders, an unchanged active allocation, the ordinary dependency refusal and successful archival after cancellation. Both codes have Arabic and English messages. Hard deletion without allocation history retains the existing policy.
- When a header changes the buyer, online and offline writers lock the parent first and take customer FOR KEY SHARE during pricing. Creation already has the foreign key lock. Ordinary repricing and settlement acquire no additional customer lock. Archival keeps the existing device then customer FOR UPDATE order and reads references without locking orders. The new case in `offline-credit-concurrency.pg.test.ts` pauses after reading tax exemption, probes with FOR UPDATE NOWAIT before the header write and requires the real archive route to wait and return 409. Removing KEY SHARE would allow the probe to succeed. PG18 execution remains with the lead.
- `offline-bootstrap.test.ts` reproduced rejection of localhost and [::1] and now checks all three loopback spellings and rejection of external hosts, query strings and fragments.
- Targeted Jest with `--ci --maxWorkers=1 --runTestsByPath` passed 206/206 across 47 suites and 608/608 across 16 repository gates. T105 dropped the credit route's three resolved predicates. Targeted TypeScript and ESLint passed. No schema or money columns changed.
- Separate follow-up outside 5.7b: the POS profile editor at `src/app/api/pos-profiles/[id]/route.ts` assigns defaultCustomerId directly. It needs its own eligibility check when assigning a default after or concurrently with archival.

### 5.7b part 2 — T0 exposure audit before implementation

Baseline ee3da698, including Payments R1–R3 (15986deb). Locations below refer to this baseline. Paths are relative to src/ unless prefixed with drizzle/. Decisions describe intended behavior, not test results.

| Rule | R3 connected sale | 5.7b part 1 | Decision for part 2 |
| --- | --- | --- | --- |
| Posted debt O | lib/customers/credit-limit.ts:50–94 selects tenant-wide non-return, non-void invoices for one customer inside withScopeElevated. lib/sales/outstanding.ts:638–785,858–1015 counts direct payments, submitted payment entries, journal allocations and receivable reductions from returns, with legacy header residuals. | lib/pos/offline/credit.ts:3–18 defines settings only. No exposure reader. | Share customerUnpaidBalance. Compare stale-header cases against the batch reader and saleOutstanding including legacy residuals. Never spend customers.balance. Keep invoice rows inside elevated scope and restore before writes. |
| Personal limit L | app/api/sales/route.ts:2104,2290–2359 and lib/customers/credit-limit.ts:107–116 compare O + positive new receivable y with L. Equality passes, zero blocks, null skips. | drizzle/0172_offline_pos_credit.sql:54–61 bounds each row against stored caps only. No positive personal limit check. | Require positive L for issue. With open reservations require O + R + y <= L and freeze increases if L becomes unavailable. Keep ordinary R3 semantics without reservations. app/api/customers/[id]/route.ts:87–95,152 already locks limit edits. Preserve earlier evidence on reductions. |
| Customer cap C and open reservations R | app/api/sales/route.ts:2338–2359 ignores allocations, so connected sales can reuse reserved capacity. | app/api/pos/offline/settings/route.ts:43–61,68–99 supplies caps and revision. drizzle/0172_offline_pos_credit.sql:54–61,109–115 guards individual amounts and active uniqueness, not the customer sum across devices. | Sum assigned minus consumed minus released for this tenant/customer across all branches under the same customer lock. Expose only aggregate headroom. Freeze min(C, max(0,L − O)). Require x > 0, R + x <= C and O + R + x <= L. A1 5.000 and A2 3.000 against O 12.000 and L 20.000 leave zero for either writer. |
| Other connected debt | R3 is local to sales POST. app/api/restaurant-orders/[id]/route.ts:1041–1077 uses KEY SHARE before the counter. app/api/work-orders/[id]/invoice/route.ts:627–640, sales-orders/[id]/create-invoice/route.ts:275–292 and vehicle-sales/route.ts:315–331 under app/api/ insert invoices independently. | No reservation guard in these writers. app/api/layaways/[id]/complete/route.ts:520–531 carries full payment. | Serialize positive receivables before counter allocation. Apply the reservation guard only to actual debt increases. Re-read committed O after collections, reversals, returns and reconciliation under the customer lock. Never increment a second debt ledger. |
| Device D and installation | No device dimension in R3 (lib/customers/credit-limit.ts:50–55). | drizzle/0171_offline_pos_devices.sql:28,200 permits one live enrollment per installation. drizzle/0172_offline_pos_credit.sql:238–283 checks device, grant, revision, currency and total original assignments against frozen D at commit. lib/pos/offline/device.ts:189–191 blocks moves. | Lock enrollment before issuing one generation within D. Reject replacement until closure. Share one encrypted installation/generation counter across cashiers. Check original device separately. A successor requires fresh authorization. |
| Consumption | app/api/sales/route.ts:2338–2359 would count x twice if R were simply added on replay. | drizzle/0172_offline_pos_credit.sql:132–137,225–237 restricts action shape and monotonic consumption but does not post a sale. | Only a verified original assignment can substitute O + x and R − x in one transaction. Never add consumed amounts to O again. No cash, no replenishment on retry or collection. Hold uncertain commands. |
| Release and archive | Posted debt survives until settled or voided (lib/customers/credit-limit.ts:59–93). | drizzle/0172_offline_pos_credit.sql:287–356 releases only unused amounts on retirement, explicit grant revocation or customer archive. app/api/customers/[id]/route.ts:298–307,345 locks devices then customer and rechecks. Released rows are permanent (0172:225–237). | Expiry alone releases nothing. Confirm final sequence and all consumption before ordinary reconciliation. Close remaining rows and clear the generation pair together. Never post against a released row. |
| Lock order | app/api/sales/route.ts:2205–2220,2266–2327,2570 locks source order or return reference before customer, customer before invoice counter. | 0172:238–251 rechecks device, grant and customer on insert. Customer archival already takes device first. | Follow global steps 1–8 above. Issue takes device, grant and sorted customer locks before assignment inserts. Settlement takes relevant bill, device, evidence, opening, closing, branch and parent locks first, then customer and original assignment before counter and stock. Never lock a device after a customer. Use plain aggregate reads for other devices. |

R1 collection attribution (app/api/sales/[id]/payments/route.ts:528–577,941) uses the collector's shift. Historical sale approval must retain its original opening and separate late evidence. R2 (lib/loyalty/points.ts:85,121,153 and app/api/sales/route.ts:2266–2300,4170) supplies exact earning under the customer lock. Offline redemption remains excluded by settlement-and-kitchen.md § payment eligibility. Card authorization remains manual.

### 5.7b part 2 implementation and verification, 2026-12-16

The local base is `4e241170`. The original red writer test returned 200 for a KWD 1.250 sale with KWD 5.000 reserved against KWD 6.249. The same request now returns 409 with `CREDIT_LIMIT_EXCEEDED`. At KWD 6.250 the sale succeeds. Both issue and connected checkout call `creditCapacity` in `src/lib/customers/credit-limit.ts`. The tenant-wide outstanding reader still recognizes a historical payment residual above ledger allocations. A separate stale-zero fixture isolates payment entry and journal reversals. The elevated queries return aggregate amounts and flags only. A limit reduction prevents renewal on the next snapshot. An earlier signed receipt can still replace its original reservation.

#### Transactions and lock order

* Issue takes the enrollment, settings revision and issuing grant, then sorted customer rows FOR UPDATE. Reconciliation takes the enrollment, sorted customers and their allocations. A generation stays open on missing confirmations or a sequence gap. Grant expiry does not release it. The explicit retirement and archival triggers in 0172 retain their existing semantics.
* Checkout retains the existing parent or return reference before customer FOR UPDATE. Reserved checkout locks its original allocation after that customer and before the invoice counter and stock. A consumption decision, invoice, receivable and loyalty award commit together. No other device is locked during aggregate reads.
* Sales orders and vehicle sales take their document before customer FOR NO KEY UPDATE. This conflicts with competing debt writers and allows ownership FK checks. The vehicle lock targets only the inventory row in the outer join. Work invoices take UPDATE on the first customer read for an unpaid amount or balance change. Direct restaurant completion writes total paid. Layaway completion requires exact full payment.
* Collection and reversal writers coordinate the affected invoice rows and sorted customers before updating exposure. Payment reconciliation allocation preview is read-only. The existing customer edit locks the customer before changing its limit. No second debt cache was introduced.
* Historical approval uses the existing bill identity, review, action, opening and submitted closing locks before historical parent binding and checkout. The original cashier and manager remain distinct. Money, stock, required GL, review and matching evidence share the transaction. Electronic approval requires the immutable report and exact reference. No processor request is made.
* The browser commits the encrypted generation balance, command, receipt, projection and sequence in one strict IndexedDB transaction. Closing freezes spending before reconciliation. A subsequent closure cannot reactivate another cashier's old snapshot. The settings form issues one customer per submission. The API supports a batch of up to 250 at issue time.

#### Executed cases

Paths in the table use `api/` for `src/app/api/__tests__/`, `pos/` for `src/lib/pos/__tests__/`, `ui/` for `src/components/pos/__tests__/`, `gl/` for `src/lib/accounting/__tests__/` and `web/` for `e2e/tests/ui-workflows/`. Case names below are searchable substrings.

| Task | File and case |
| --- | --- |
| T145 | api/offline-credit.pglite.test.ts — `bounds a generation by cross-branch posted debt`, `holds expired A1 exposure against A2`, `refuses a move through partial reconciliation`, `bounds assignments, refuses replacement`. |
| T146 | api/offline-credit-writers.pglite.test.ts — `refuses connected debt against an open reservation` exercises checkout, sales order, work order and vehicle. api/sales-credit-limit.pglite.test.ts — `restores branch scope after the aggregate succeeds or throws`, `counts collections and linked returns`. src/__tests__/branch-writers-ratchet.test.ts — `keeps connected debt behind the shared reservation check`. |
| T147 | pos/offline-credit.test.ts — `shares KWD 8 across bills`, `rolls back the receipt and bill on allowance failure` including second cashier, suspended authority, replacement, retry and reload. api/offline-credit.pglite.test.ts — `releases only remaining credit`. |
| T149 | ui/OfflinePayment.test.tsx — `shows both balances`, `keeps a buyer bill unpaid`. web/14-offline-pos-reconciliation.spec.ts — `credit balances and zero-cash receipt`. api/shift-expected-cash.pglite.test.ts — `keeps a fully on-account bill out of the expected drawer`. |
| T151 | api/offline-credit.pglite.test.ts — `bounds assignments, refuses replacement and reconciles a final sequence exactly once`, `holds expired A1 exposure against A2`. |
| T152 | api/offline-credit-writers.pglite.test.ts — `refuses connected debt against an open reservation and permits exact remaining headroom`. api/sales-credit-limit.pglite.test.ts — `rejects branch A when branch B holds the debt`. |
| T153 | api/offline-credit-writers.pglite.test.ts — `recomputes reservation headroom after entry cancellation, journal reversal and unreconciliation`. The test calls the production routes for journal and payment submission, reconciliation, unreconciliation, payment cancellation and journal cancellation. It checks capacity and issuance after reversals and verifies that another tenant’s ledger rows remain intact. |
| T154 | api/offline-credit.pglite.test.ts — `replaces the original reservation once with an unpaid invoice at the limit`, `earns once on a linked cash bill without redeeming offline`. pos/offline-cash.test.ts — `prepares cash for a buyer included in this signed snapshot`. |
| T155 | ui/OfflineDeviceSettings.test.tsx — `limits allocation controls to the authorized manager`. web/14-offline-pos-reconciliation.spec.ts — `credit balances and zero-cash receipt` in both languages at 390, 820, 1024 and 1440 pixels. The offline shell hosts checkout and queue controls. |
| T164 | api/offline-late-sale.pglite.test.ts — `requires a matched %s report before historical settlement` including pre-parent card and KNET. api/offline-terminal.pglite.test.ts — `posts the approved open guest`, `keeps incomplete terminal evidence protected`. |
| T165 | web/14-offline-pos-reconciliation.spec.ts — `twenty unverified card and KNET attempts survive reload`. ui/OfflineReview.test.tsx — `keeps terminal references as text`, `submits late non-cash evidence`. The existing protected running bill and manager review surfaces are reused. |
| T166 | gl/offline-late-sale.pglite.test.ts — `consumes late credit once`, `keeps the original review and stock intact`. api/offline-late-sale.pglite.test.ts — `requires a matched %s report`. api/offline-variance.pglite.test.ts — `keeps the submitted variance separate from M1`. |
| T167 | ui/ShiftCloseModal.test.tsx — `shift with historical KNET and credit`. ui/LateSales.test.tsx — `limits historical KNET ledger links`. ui/OfflineReview.test.tsx — `searches history by the exact terminal reference`. web/14-offline-pos-reconciliation.spec.ts — `late credit excludes drawer fields`, `late knet excludes drawer fields`. |
| T168 | gl/offline-late-sale.pglite.test.ts — `consumes late credit once with no drawer effect`, `rolls back a missing original GL recognition`. api/offline-late-sale.pglite.test.ts — `requires a matched %s report` with posting on and off and a missing bank account. |
| T169 | api/offline-variance.pglite.test.ts — `keeps the submitted variance separate from M1 across opening, closing, daily and scoped receipt search`. ui/OfflineReview.test.tsx — `searches history by the exact terminal reference`. ui/LateSales.test.tsx — `limits historical KNET ledger links to accounting access`. |

T148 remains unchecked. The lead runs `pos/offline-credit-concurrency.pg.test.ts` on PG18. The new cases `serializes A1/A2 reservations` and `serializes a winning %s against the same buyer` exercise both orders through production handlers. They check NOWAIT 55P03, a blocked backend, one refusal and the final committed exposure. With the capacity guard omitted the competing writes would both fit independently. No PG18 execution or guard-removal result is claimed here.

#### Migration

`drizzle/0174_offline_pos_credit_decisions.sql` is provisional. Its tenant and decision identity are unique. Allocation and actor references restrict deletion. Forced RLS, the restrictive branch policy and SELECT/INSERT grants protect the evidence. Snapshot generation used a dummy URL offline and retained the handwritten SQL. A second generate reported `No schema changes, nothing to migrate`. The journal follows 0172 at idx 173 with when 1797370830911. `validate:migrations` accepts 174 files with a 0173 gap warning. `src/__tests__/migrations-integrity.test.ts:48` correctly rejects the 0174 prefix at idx 173. The PM must re-slot after the salon migration and recheck the chain. No migration was applied to a real database.

#### Local validation result

The diff and requested suite selection covered 430 test paths in src and the schema importer scripts/__tests__/verify-branch-links.test.ts. Jest used --ci --maxWorkers=1 per invocation. The initial batches included skipped tests and one todo. Follow-up runs passed branch-scope-ratchet, tenant-refs-error-contract, offline-delete-tenant, offline-variance and offline-cash after fixes. The final repository gate run passed 650 of 651 cases across 20 suites, with only the provisional journal prefix mismatch above. Chromium passed 33 of 33 cases in 14-offline-pos-reconciliation.spec.ts with a single worker, isolated browser fixtures, real IndexedDB for the credit receipt and mocked review responses. Changed-file TypeScript diagnostics and git diff --check were clean. Full Jest, full tsc and PG18 were not run.
