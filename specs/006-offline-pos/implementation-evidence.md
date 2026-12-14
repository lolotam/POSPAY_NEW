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
