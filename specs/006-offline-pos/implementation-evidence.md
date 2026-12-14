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

TypeScript passed with an 8192 MiB Node heap after the default heap exhausted and three ES2017 bigint literal errors were corrected. Migration numbering passed for 170 files. The full Jest run began before catalog corrections. It reported 981 passed suites, 10 failed, 14 skipped, 11223 passed tests, 13 failed, 63 skipped and 2 todo. No full green run is claimed.

After fixes, the same 10 failing suites ran serially with 9 suites passing and 52 of 54 tests passing. Only the two populated deletion cases remained red. The index and foreign key inventories, both branch policy inventories, historical salon cutover and R2 column classification now pass. The staff search suite initially failed 1 of 4 even in isolation during heavy load. After the full run, its separate rerun passed 4/4. The commission plans page passed 4/4 and the dealer page passed 2/2 separately. No timeout or assertion was relaxed.

T028 records execution of the gates. Final ESLint reported 0 errors and 151 warnings. Delta 1 resolves the populated deletion failure.

## 5.6a delta 1, 2026-12-14

The supplied stack includes 5314e703. On resumption the deletion suites passed 4/4 with the predecessor, 0169 and the foreign key coverage guard. The four tenant roots and owned child relations cascade. Enrollment actor references and credential and grant user references are deferred until transaction completion. The challenge user reference cascades. There is no immediate user or tenant edge to add to cascadeDeleteTenant. The helper and migration SQL were unchanged during this delta.

Local setup used the restricted application role with two synthetic companies, their branches, users, opening entries, payments and menu. Signing tests generated independent temporary P-256 signing and RSA recovery keys. The register requires an exact trusted HTTPS POS_OFFLINE_ORIGIN, POS_OFFLINE_SIGNING_ID, POS_OFFLINE_SIGNING_KEY (private PEM), POS_OFFLINE_PUBLIC_KEYS (key ID to public JWK map including history), POS_OFFLINE_RECOVERY_ID and POS_OFFLINE_RECOVERY_PUBLIC (public PEM). Never put private material into the shell or browser. The NextAuth peer range requires SimpleWebAuthn server 9.x. The resolved server version is 9.0.2. Its dependency @simplewebauthn/types 9.0.1 is deprecated.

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
# After reducing the auth/index.ts T105 baseline from three to zero, 26/26 in 8 suites
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 'tenant-id-only-predicates-ratchet|session-revoke.pglite|session-business-type.pglite|offline-grant.pglite|offline-credential.pglite|offline-device.pglite|offline-settings.pglite|offline-snapshot.pglite'
npm.cmd run validate:migrations
npm.cmd run build:offline
npx.cmd playwright test --list --project=ui-workflows 12-offline-pos
```

Migration validation counted 170 files through 0169. Targeted TypeScript compiler API diagnostics on 62 files returned zero errors. Targeted ESLint exited successfully. No load-only failures occurred during this delta. The earlier validation section records the prior run only.