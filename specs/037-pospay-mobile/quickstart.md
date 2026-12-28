# Phase 1 Validation Quickstart — PosPay Mobile (037)

This runbook is for a later implementation revision. Begin after the plan debate and implementation gates in the [plan](plan.md). The plan author inspected source and prepared design artifacts. This document records no execution or readiness result.

## Android demo verification

Use [the active beta gates](plan.md#android-demo-delivery), not the full-release hardware matrix below. At each exit record the tested revision, commands and redacted results in [readiness](readiness.md).

1. Verify both logins point only to the isolated demo database, then register two owners, exercise invitations and confirm denied cross-store and branch reads. Verify the demo host serves the Android association JSON directly without redirects. Run the targeted onboarding tests and mobile build.
2. On phone and tablet emulators, open a shift, sell a known quantity, confirm simulated payment, inspect the receipt, check one stock change and close the shift. Compare exact KWD totals to the demo records.
3. Run the release build and verify the externally signed APK using apksigner. Install and launch the candidate on both emulators. Publish only as a prerelease after gates pass. Download from the version-specific release link, compare SHA-256 and confirm the downloaded install connects to the demo, not localhost or production.

## 1. Prepare isolated fixtures and devices

- Record the tested commit, OS versions, build IDs, synthetic first-party HTTPS origin and the device/printer matrix. Use an existing authorized QA runner or local isolated instance. Use an isolated PostgreSQL 18.7 database for integration, migration and lock checks, and a QA mail sink for onboarding and reset. Use synthetic items, people, email addresses, payments, terminal references and documents. Keep private identities, operational links and signing material out of logs and receipts.
- Seed two tenants with distinct records and at least two branches, including company-only and branch-scoped roles. Include an eligible and ineligible owner, existing web user, new and existing invitees, all four landing outcomes, a cashier, authorized same-branch supervisor and unauthorized comparison users. Include separate fixtures for the six activities, branch output modes, station 006-enabled restaurant, six GCC currencies, tender cases, shift states, return history and customer debt/advance cases.
- For T010 prepare Android Emulator now; defer iOS Simulator until Mac access. For T050 prepare a physical Android phone and tablet, iPhone and iPad, an external keyboard-mode scanner, test external payment terminal or controlled reference fixture, LAN ESC/POS 58 mm and 80 mm, and a compatible Bluetooth printer and system printer including AirPrint. Record the actual compatibility matrix. Embedded-device printer and scanner claims need separate physical certification for each model.
- For release checks only, establish the approved Android signing setup outside the repository and verify owner custody and backup evidence without accessing key material. Verify Mac/Xcode or approved build access, signing, bundle registration and App Store Connect/TestFlight rights. Channel exercises involving upload or publish require specific owner approval. Treat any unavailable resource as pending for the affected acceptance cases.

### Development gate (T005–T010)

After scaffolding, run from the worktree root with the approved lockfile. Use only a disposable QA API and credentials. Do not configure production or store session material in build-time variables.

For integration, the isolated QA proxy must terminate trusted HTTPS, forward a single lowercase `Host: api.pospay.test` (without a port) and strip client-supplied forwarding or mode headers. Route to the project's custom `server.js` entry, never directly to `next start`: the Next matcher intentionally skips APIs, workers and WebSocket upgrades. Keep `MOBILE_API_HOST` unset outside an explicitly configured isolated environment. Check that the unconfigured service denies both mobile routes, then verify the permitted API pair, denied static, internal, OAuth, SSE and upgrade paths, and no effect on a normal tenant. The native test origin must match `https://api.pospay.test` exactly. Do not bypass certificate checks to make the fixture reachable.

~~~sh
npm --prefix mobile ci
npm --prefix mobile run typecheck
npm --prefix mobile run lint
npm --prefix mobile run build
npm --prefix mobile test
npm --prefix mobile run sync -- android
~~~

After Mac access is available, run `npm --prefix mobile run sync -- ios` on macOS, then the T009 Xcode build and XCTest. Copying assets on Windows is not an iOS pass.

Verify the active platform assets against the web build. Inspect its configuration for remote navigation and development overrides, then run the independent boundary checks and native build/tests. Keep generation, compilation, virtual and physical execution results separate.

Follow [the foundation protocol](contracts/mobile.md#foundation-protocol-037-a) on Android Emulator with the matching QA build. Repeat separately on iOS Simulator after Mac access. Start offline with no prior data, then connect to the isolated HTTPS service. Check session creation, allowed and rejected branch reads, revoked access, logout, resume, denial of unexpected actions and invalid contract versions, camera permission denial or hardware-unavailable behavior and manual fallback, plus grant where supported. Check no private data in storage, backups, logs or late callbacks. Record each result in [readiness.md](readiness.md). Android A1 plus Android A2 (successful T008 build and actual Android T010 checks) permit Android 037-B. Neither iOS nor physical hardware is required for this transition. Deferred iOS evidence remains required for iOS release only.

### Physical release gate (T050)

Repeat the foundation checks and sections 2–3 on the Android release candidate with a physical Android phone and tablet. Apply the same gate to iPhone and iPad separately when iOS resumes. Verify the actual camera grant and denial, barcode scan, compatible scanner, supported printers and bilingual output, protected storage after force-stop/restore, launcher artwork, signed installation and upgrade continuity. Record build IDs, device/OS and peripheral models and any omitted evidence. Missing required hardware proof blocks final release. Uncertified embedded models remain excluded, not a blocker for other devices. Complete local checks before seeking channel approval; TestFlight-only and public-link checks follow their own approvals in section 4.

## 2. Run repository and PostgreSQL gates

From the repository root with Node 24 and lockfile-installed dependencies in the isolated checkout, run the constitution commands before review.

```text
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

- Run applicable code, documentation and test guards and the PR's required `ci-gate`. The independent test author adds targeted `*.pglite.test.ts` coverage, including two-tenant isolation for every tenant-data change. Exercise the proposed `e2e/tests/mobile/` suite after it exists, using the Playwright runner with a seeded isolated target and test inbox. Use the station's eventual native project commands for Android unit/instrumented tests and iOS XCTest/UI tests once the build projects exist.
- Check the actual server version with `SHOW server_version;` on the isolated PG runner. Run fresh and prior-schema upgrade fixtures with startup migration behavior and the application RLS role where applicable. Record migration sequence, scope and repeat behavior, and verify the older supported client can still recover pre-existing operations.
- Run targeted local throwaway `*.pg.test.ts` only for real contention. Use `src/lib/pos/__tests__/shift-cash-concurrency.pg.test.ts`, `src/lib/auth/__tests__/require-fresh-permission-interleave.pg.test.ts` and `src/lib/pos/__tests__/kitchen-stations-print-concurrency.pg.test.ts` as existing precedents and regressions where touched. Configure local `TEST_PG_URL` or the authorized QA mechanism according to the particular suite. Prove mobile confirm versus late close, revocation and confirm, competing stock use and refunds, shift close versus cash, and kitchen original-print claim contention. Capture real execution and teardown. A suite skipped for missing configuration provides no PostgreSQL evidence.

## 3. Exercise the acceptance matrix

| Coverage | Run and capture |
| --- | --- |
| Identity and isolation (FR-001–FR-007) | Register and create an eligible company, block ineligible creation, sign in as a web user, accept both invite types and exercise invalid/wrong-account links, reset owner and staff passwords, and confirm contact numbers never authenticate. Verify eligible context choices, each landing and scope for direct API URLs and denial of SSR on the API host. Try a wrong-audience or stale cookie, denied OAuth entry, unavailable session store and an invitation whose issuer lost authority; check no implicit company grant and no cross-tenant contact edit. Exercise switch and sign-out with back/restore, and abrupt restart with protected cache inspection. Revoke a cashier while disconnected. On revalidation the cart locks and only an authorized same-branch supervisor can inspect the sealed revision. Test digest mismatch, expired grant, audited disposal, and no leakage of the isolated supervisor session. |
| Draft and confirmation (FR-008–FR-010) | While offline, edit an eligible draft and attempt every forbidden action, including on a station 006-enabled branch. Request the worker, static POS shell, register and offline API paths directly. Check there is no web offline grant, replay or write queue. Reconnect with changed price, missing stock or revoked access. Interrupt before the transaction begins and after commit before response, force-stop/relaunch, reauthenticate as needed, and watch only status recovery. Race a late confirmation against closure. Verify after generic key cleanup or simulated expiry that no unresolved outcome becomes a retry. Simulate an external success without an authoritative settlement result and verify scoped manual review, preserved reference and repeat-collection block. |
| Transaction invariants (FR-011–FR-014, FR-018) | Exercise all configured tenders and mixed allocations, external failure, exact rounding across six currencies, rejects for bad totals/currency, cash opening/count/closing, change, refunds, both auto-post settings and excess collection to Customer Advances. Interrupt after external approval but before settlement and after generic key cleanup. Reconcile only the original operation. Require zero deadlocks (40P01) in the race suite. Try competing refunds and repeated returns after a prior partial refund. Compare scoped before/after sale, invoice, payment, drawer, stock, ledger and output records. A committed case has one intended set of effects. A definitive no-effect case has zero. |
| Activities and daily work (FR-015–FR-018) | Show retail and supermarket receipts. Run restaurant dine-in/takeout, tables, kitchen, delivery and split. Exercise salon appointments, service/performer linkage and product sales, workshop order through invoice, and dealership vehicle file through sale. Run team and reporting, catalog, warehouse balances, count/adjust/transfer and customer/history/statement/collection scenarios. Compare results on web and mobile. Verify a branch-limited statement excludes other branches from rows and totals, and invoice payments do not write file collections. Include the matrix's denied actions and both branch endpoints of stock transfers. |
| Device, print and layout (FR-019–FR-024) | Exercise native camera, denied permission and unreadable input, keyboard scanner and manual entry. Print receipt and kitchen ticket with configured automatic destinations and explicit manual/system/PDF paths in both languages. Cover 58 mm and 80 mm LAN, qualified Bluetooth and AirPrint. Interrupt after possible printer acceptance, restart, and verify no automatic redispatch and a marked deliberate copy. Check Arabic/English, device and saved/manual locale, System/Light/Dark, Latin digits and tenant date/time settings. At 390, 820, 1024 and 1440 px in both directions, capture horizontal overflow, in-table scrolling and 44 px touch size up to and including 1024 px. Inspect installed icons on each platform in light and dark. Verify the Favicon derivative keeps the inside of the 2048 × 2048 SVG and removes the separate cream rectangle. Verify the Redraw RGB PNG welcome/login use with the wordmark and compare original asset hashes with their authorized baselines. |

## 4. Verify approved channels and record evidence

1. Before publication, verify the local signed Android pair and SHA-256. For the first release use two private builds signed by the same owner with increasing version codes and a synthetic approved manifest. Compare signer fingerprints, package ID and version codes against the previous approved signed build. On phone and tablet, test clean install and in-place upgrade. Confirm the older build offers a notice, allows deferral with the shift and draft intact, and opens the trusted release only when requested. Confirm installation requires user consent and the up-to-date build stays quiet.
2. After verified build/signing access and approved upload, use TestFlight on iPhone and iPad. Check fresh install, upgrade and reopening the same synthetic authorized account and records. Check operation and draft continuity across the upgrade as applicable. A local or simulator run does not satisfy the TestFlight gate.
3. Only after explicit publication approval, compare the version-specific APK and latest shortcut against the tested binary and checksum. After authorized metadata activation verify the real prompt, no prompt for the current version and safe behavior if a different repository release becomes latest.
4. Record the exact commit, build IDs, commands, results, server/device versions, permission denials, resolved findings and evidence paths. Include teardown evidence and a `Not verified` entry for every skipped or unavailable case. Report code merge, authorized channel publication and production readiness according to their own evidence. Apply the [rollout and recovery gates](plan.md#rollout-and-recovery) before any environment or release action.
