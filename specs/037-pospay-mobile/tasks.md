# Tasks: PosPay Mobile (037)

**Inputs**: [spec](spec.md), [acceptance](acceptance.md), [plan](plan.md), [contract](contracts/mobile.md), [model](data-model.md), [research](research.md), [validation](quickstart.md).

**Format**: `[P]` identifies disjoint work after prerequisites. Paths are repo-relative; Capacitor projects, mobile routes, mobile suites and evidence files are proposed. The owner requested direct implementation on 2026-12-27. No distribution or production approval is implied.

## Android demo tasks

The owner-approved Android prerelease uses these seven work packages. They group existing scope; the historical T001–T053 list below is not an additional beta queue. See [phase goals](plan.md#android-demo-delivery).

| Phase / task | Priority | Dependency | Owned modules | Binary acceptance criteria |
| --- | --- | --- | --- | --- |
| 1 / T1 · Sandbox | P0 | None | deploy/mobile-demo, demo gateway and PostgreSQL | Separate database and identities; demo store and branch provisioned; production connection refused. |
| 1 / T2 · Accounts | P0 | T1 for integration | src/app/api/mobile, src/lib/mobile, account services | Registration and sign-in succeed; new and existing invitees join with scoped permissions; foreign or revoked access denied. |
| 1 / T3 · Android account UI | P0 | T2 contract, then T2 integration | mobile/src/features/auth, mobile/src/features/account, Android account bridge | Role-specific landing works; unauthorized actions are absent; mobile build and targeted tests pass. |
| 2 / T4 · Sale service | P0 | Phase 1 | Demo POS data, server sale, stock and shift modules | Open and close a shift; server computes correct KWD totals; one confirmation records one simulated payment, sale and stock deduction. |
| 2 / T5 · Checkout UI | P0 | T4 contract, then T4 integration | mobile/src/features/pos, sale bridge | Cart quantities can be edited; simulated payment displays the demo receipt; phone and tablet complete the shift flow. |
| 3 / T6 · Sign and verify | P0 | Phase 2 | mobile/android and external signing environment | Release build and signature pass; signed APK installs on both emulators; service is the isolated demo endpoint. |
| 3 / T7 · Distribute | P0 | T6 and release gates | GitHub Releases, lolotam/POSPAY_NEW | Public prerelease contains APK and SHA-256; downloaded bytes match; downloaded app installs and connects to demo. |

## Full V1.0 backlog (separate from beta)

## Phase 1: Setup

- [X] T001 Record owner implementation direction, plan debate disposition, analysis clearance, Heavy staffing (independent test author, implementer, two separate outside-family reviewers) and per-slice gates in `specs/037-pospay-mobile/readiness.md` before application work.
- [X] T002 [P] Pin the supported Android toolchain, minimum target and Capacitor compatibility in `mobile/README.md`; verify JDK/SDK availability without modifying global settings.
- [X] T003 [P] Document Mac, Xcode, minimum iPhone/iPad targets, Capacitor compatibility and access checks in `specs/037-pospay-mobile/readiness.md`; do not provision or upload.
- [X] T004 [P] Prepare isolated bilingual role, subscription, branch, currency, activity, shift, printer and inbox fixtures in `e2e/tests/mobile/fixtures.ts` per `quickstart.md`; refuse shared or production targets.

## Phase 2: Foundation — 037-A

- [X] T005 [P] Write independent red tests for the [foundation protocol](contracts/mobile.md#foundation-protocol-037-a) in `src/app/api/__tests__/mobile-foundation.pglite.test.ts` and `src/__tests__/mobile-boundary.test.ts`: real two-tenant persistence, expiry, version, credential isolation, host, denied branch, revocation, OAuth, worker and station 006 denial without changing web behavior.
- [X] T006 [P] Cover packaged assets, local launch, permission fallback, blocked remote navigation, stale calls, sign-out and private storage in `mobile/tests/`, `mobile/android/app/src/androidTest/java/systems/pospay/mobile/HostTest.java` and `mobile/ios/App/AppTests/HostTests.swift`. Author mobile checks independently before production changes; add platform tests after generating targets.
- [X] T007 [P] Enforce trusted API-only routing before static rewrites and in handlers. Implement versioned session create/read/revoke and scoped branch proof in `server.ts` (HTTP and upgrades), `src/lib/auth/session-manager.ts`, `src/app/api/mobile/session/route.ts`, `src/app/api/mobile/branch/route.ts`, `src/lib/mobile/` and `src/middleware.ts` per [data-model.md](data-model.md#field-references-for-task-coverage) `Session.context`. Deny web credentials, offline enrollment, worker and replay; test invalidation and no-store. Include explicit isolation inventory and branch-scope ratchets.
- [X] T008 [P] Isolate `mobile/` from web discovery in `tsconfig.json`, `tsconfig.build.json`, `jest.config.js` and `eslint.config.mjs`, then run independent mobile checks. Create the shared React 19/TypeScript/Tailwind 4/ui-sdk touch proof and lockfile in `mobile/package.json`, `mobile/vite.config.ts`, `mobile/index.html`, `mobile/src/` and `mobile/capacitor.config.ts`. Bundle `dist`, generate `mobile/android/` and implement bounded PosPayApi/PosPayDevice plugins in `mobile/android/app/src/main/java/` including secure storage and permission fallback. Verify Android build.
- [ ] T009 **Deferred until Mac access, not passed.** Verify `mobile/ios/App/` with Xcode 27+ on authorized macOS. Not an Android 037-B prerequisite.
- [X] T010 **Android passed 2026-12-28; iOS deferred.** Run the [development gate](plan.md#development-and-final-release-gates) on Android Emulator against isolated HTTPS fixtures. Record the revision, build ID, cold boot, assets, scope denials, lifecycle, permission fallback, storage and recovery in `specs/037-pospay-mobile/readiness.md`. Android A1 plus Android A2 (T008 and actual Android T010) unlock Android 037-B. Defer the iOS Simulator portion until Mac access, not as a pass. Carry hardware-only checks to T050.

## Phase 3: US1 — Sign in and reach authorized work (P1, 037-B)

**Independent proof**: seeded accounts and invitations reach only the permitted landing on four device classes without a sale (FR-001–FR-006).

- [X] T011 [P] [US1] Cover both invite branches, changed inviter authority, optional contact-only phone, wrong-account and expired links, scope switches and direct access across two tenants in `src/app/api/__tests__/mobile-access.pglite.test.ts`.
- [X] T012 [P] [US1] Cover registration, eligible/ineligible company creation, email reset for owner and staff, all roles, back navigation and device/account locale precedence in `e2e/tests/mobile/onboarding.spec.ts`.
- [X] T013 [US1] **Android verified.** Implement permitted email-only entry, registration, subscription checks, owner/staff recovery and vetted link returns in `mobile/src/features/auth/Login.tsx`, `mobile/src/features/auth/Register.tsx` and `src/app/api/account/companies/route.ts`.
- [X] T014 [US1] **Android verified.** Add tenant-local optional contact and explicit per-tenant invitation grants in `src/lib/db/schema.ts` and a PM-numbered `drizzle/` migration. Write access mode, custom role and user scopes atomically on acceptance by any client, never default a scoped user to company-wide. Show effective role permissions, bind eligible branch assignments, validate both new password fields or existing password and contact-only edits in `src/app/api/users/invites/route.ts`, `src/app/api/invites/[token]/accept/route.ts` and `mobile/src/features/auth/Invite.tsx` per [data-model.md](data-model.md#field-references-for-task-coverage) `Invitation.grant`.
- [X] T015 [US1] **Android verified.** Implement context selection, current authorization on all protected actions, landing and session invalidation in `src/app/api/mobile/context/route.ts`, `src/lib/auth/require-fresh-permission.ts` and `mobile/src/features/account/Landing.tsx` per [data-model.md](data-model.md#field-references-for-task-coverage) `Session.context`.
- [X] T016 [US1] **Android verified.** Integrate context clearing in both Capacitor targets, translated choice/empty/error screens and system/manual theme in `mobile/src/features/account/ContextGate.tsx`, `messages/ar/mobile.json` and `messages/en/mobile.json`; prove no previous-context UI on resume.

## Phase 4: US2 — Complete and recover a sale (P1, 037-C/D)

**Independent proof**: seeded retail and supermarket registers complete checkout once through restart; a restaurant with web offline enabled cannot trade offline on mobile (FR-007–FR-013, FR-015).

Android 037-C (T017, T020, T021) merged in [PR #561 (037-C)](https://github.com/lolotam/POSPAY_NEW/pull/561) at `9fec48590`. Native Android uses the existing Java plugin stack. Verified 18 PGlite tests, 7 synthetic Playwright tests, Android build and 7 JVM tests. Tablet emulator recovery and explicit demo sale were exercised before review fixes. Native 24-hour expiry was not timed on device. iOS remains deferred.

- [X] T017 [P] [US2] Test draft-only offline, invalidated sessions, revised quotes, stock refusal and same-branch supervisor restrictions in `e2e/tests/mobile/drafts.spec.ts` and `src/app/api/__tests__/mobile-draft.pglite.test.ts`.
- [ ] T018 [P] [US2] Test authorization, all configured tender combinations, external success/failure, rounding, cash shifts, advanced payments, terminal outcomes and cleanup in `src/app/api/__tests__/mobile-sales.pglite.test.ts` with two tenants.
- [ ] T019 [P] [US2] Write real contention tests for confirm, generation closure, revocation, stock and shift close in `src/lib/pos/__tests__/mobile-confirm.pg.test.ts`; simulate lost responses, repeat taps, restart and lost local index in `e2e/tests/mobile/recovery.spec.ts`.
- [X] T020 [US2] Implement encrypted, scoped draft-only saves, sealed revocation transitions and reviewed quote changes in `mobile/android/app/src/main/java/DraftStore.kt`, `mobile/ios/App/App/DraftStore.swift` and `mobile/src/features/pos/Draft.tsx` per [data-model.md](data-model.md#field-references-for-task-coverage) `Draft.state`, `Draft.binding`, `Draft.revision`.
- [X] T021 [US2] Implement audited, online same-branch supervisor access and a restricted native review view in `src/app/api/mobile/drafts/[draftId]/review-access/route.ts` and both draft plugins. Test isolated supervisor authentication, expired, changed-digest and wrong-installation grants, sealed expiry, audited disposal and no automatic sale.
- [ ] T022 [US2] Define scoped operation constraints, RLS, foreign keys, pending uniqueness and terminal markers in `src/lib/db/schema.ts`, a PM-numbered additive `drizzle/` migration and `drizzle/meta/_journal.json` per [data-model.md](data-model.md#field-references-for-task-coverage) `Operation.tenant_id`, `Operation.work`, `Operation.generation`, `Operation.state`, `Operation.terms`.
- [ ] T023 [US2] Document slot 0 before shared locks in `docs/pospay/LOCK_ORDER.md`. Implement reserve, scoped discovery, status and serialized no-effect closure in `src/app/api/mobile/operations/route.ts`, `src/app/api/mobile/operations/[id]/route.ts` and `src/app/api/mobile/operations/[id]/close/route.ts`; prove a late confirm cannot revive a closed generation.
- [ ] T024 [US2] Integrate online external start, result and authorized settlement/review through `src/app/api/mobile/operations/[id]/external/route.ts`, `src/app/api/mobile/operations/[id]/resolve/route.ts` and `src/app/api/pos/payment-attempts/route.ts` per [data-model.md](data-model.md#field-references-for-task-coverage) `Payment.exposure`. Test a crash after approval but before settlement; keep the original operation blocked. Never initiate a gateway payment.
- [ ] T025 [US2] Apply `requireFreshPermission` after waits in each protected write transaction. Implement confirmed revision, fresh access, shared totals, tenders, shift, cash, stock, ledger and output intent in one transaction through `src/app/api/mobile/operations/[id]/confirm/route.ts` and `src/app/api/sales/route.ts` per [data-model.md](data-model.md#field-references-for-task-coverage) `Money.amount`; close unfenced mobile write paths.
- [ ] T026 [US2] Integrate open/count/close, quick sale and receipt, protected operation index and read-only recovery on resume in `mobile/src/features/pos/Checkout.tsx`, `mobile/src/features/pos/Payment.tsx` and both protected stores per [data-model.md](data-model.md#field-references-for-task-coverage) `Recovery.binding`. Block collection on ambiguous outcomes; check the same operation, never resubmit on reconnect.

## Phase 5: US3 — Linked returns (P1, 037-D)

**Independent proof**: seeded paid and partly refunded invoices enforce remaining amounts by original tender; no new sale required (FR-013–FR-014).

- [ ] T027 [P] [US3] Cover full, partial, excess, cross-branch, missing permission and replay cases in `src/app/api/__tests__/mobile-returns.pglite.test.ts`.
- [ ] T028 [P] [US3] Race competing mixed-tender refunds with prior returns in `src/lib/pos/__tests__/mobile-refunds.pg.test.ts`; verify stock, drawer and ledger effects.
- [ ] T029 [US3] Apply the operation fence and original-invoice locking in `src/app/api/sales/route.ts` per [data-model.md](data-model.md#field-references-for-task-coverage) `Return.remaining`; distinguish repeated intent from a valid later partial return.
- [ ] T030 [US3] Connect invoice lookup, permitted allocations and unresolved return status in `mobile/src/features/pos/Return.tsx`; run independent return scenarios against the shared web records.

## Phase 6: US4 — Activity workflows (P2, 037-E1/E2)

**Independent proof**: run each of six activity fixtures with authorized and denied roles, compare web records and count outputs (FR-015–FR-017).

- [ ] T031 [P] [US4] Test quick sale, tables, dine-in/takeout, kitchen routing, delivery, bill split and reconnect in `e2e/tests/mobile/store-restaurant.spec.ts`.
- [ ] T032 [P] [US4] Test service appointment, performer, product, work order, vehicle and duplicate submission scenarios in `e2e/tests/mobile/services-vehicles.spec.ts`.
- [ ] T033 [P] [US4] Adapt store and restaurant touch journeys and fence shared order and kitchen effects in `mobile/src/features/restaurant/Orders.tsx`, `mobile/src/features/restaurant/Kitchen.tsx`, `src/app/api/restaurant-orders/route.ts` and `src/app/api/kitchen-orders/route.ts`. Verify no offline kitchen action.
- [ ] T034 [P] [US4] Connect salon appointment creation/edit, performer, service invoicing and product sale in `mobile/src/features/salon/Appointments.tsx` and `src/app/api/service-appointments/route.ts`; verify scoped invoice references.
- [ ] T035 [P] [US4] Adapt workshop order opening/execution/invoicing and vehicle file/sale flows in `mobile/src/features/vehicles/WorkOrders.tsx`, `src/app/api/work-orders/route.ts`, `src/app/api/vehicles/route.ts` and `src/app/api/vehicle-sales/route.ts`; prove all specialized writers honor authorization and recovery.

## Phase 7: US5 — Daily management (P2, 037-F)

**Independent proof**: use seeded branches, stock, sales and debt; test a permitted and denied action per category and one collection receipt (FR-018).

- [ ] T036 [P] [US5] Exercise team reassignment, summary filters, invoice detail, catalog and customer maintenance and excluded functionality in `e2e/tests/mobile/management.spec.ts`.
- [ ] T037 [P] [US5] Verify two-sided warehouse scope, conflicting stock changes, receivables, overpayments and collection recovery in `src/app/api/__tests__/mobile-management.pglite.test.ts` and real races in `src/lib/pos/__tests__/mobile-management.pg.test.ts`.
- [ ] T038 [P] [US5] Connect role and branch management, branch/day sales and shift reports and invoice drilldown in `mobile/src/features/team/Management.tsx`, `src/app/api/reports/sales-summary/route.ts` and `src/app/api/pos-daily-summary/route.ts`.
- [ ] T039 [P] [US5] Adapt catalog/prices, warehouse balances, counts, adjustments and transfers in `mobile/src/features/stock/Items.tsx`, `mobile/src/features/stock/Transfers.tsx` and `src/app/api/stock-transfers/route.ts`; fence each stock mutation and validate both endpoints.
- [ ] T040 [P] [US5] Adapt profile creation/edit, history, statement, collection, advances and single receipt in `mobile/src/features/customers/Customers.tsx` and `src/app/api/mobile/customers/[id]/statement/route.ts` with filtered balances and `src/app/api/sales/[id]/payments/route.ts` using shared recovery; omit credit-limit and blocking controls.

## Phase 8: US6 — Devices, brand and distribution (P2, 037-G/H)

**Independent proof**: use existing documents, test accessory routes and both platform builds without new sales. Separate local checks from approved channel evidence (FR-019–FR-028).

- [ ] T041 [P] [US6] Test scanner fallback, stale capability messages, scoped document access, original/copy routing and ambiguous delivery in `src/app/api/__tests__/mobile-print.pglite.test.ts` and claim races in `src/lib/pos/__tests__/mobile-print.pg.test.ts`.
- [ ] T042 [P] [US6] Add direction, table, theme, locale, accessibility and overflow assertions in `e2e/tests/mobile/layout.spec.ts`; add icon, permission, update deferral, upgrade continuity and invalid source cases in `mobile/android/app/src/androidTest/java/ReleaseTest.kt` and `mobile/ios/App/AppUITests/ReleaseTests.swift`.
- [ ] T043 [US6] Implement bounded camera scanning, denied permission fallback, keyboard input and manual lookup in `mobile/src/features/pos/Scan.tsx`, `mobile/android/app/src/main/java/Scan.kt` and `mobile/ios/App/App/Scan.swift`.
- [ ] T044 [US6] Create all-activity branch destinations and durable mobile print jobs with shared kitchen original exclusion in `src/lib/print/branch-outputs.ts`, `src/lib/db/schema.ts`, PM-numbered `drizzle/` migration and `src/app/api/mobile/print-jobs/[id]/{claim,outcome}/route.ts` per [data-model.md](data-model.md#field-references-for-task-coverage) `PrintClaim.destination`, `PrintClaim.state`.
- [ ] T045 [US6] Implement certified LAN and Bluetooth adapters, readable Arabic 58/80 mm output, manual OS/AirPrint and private PDF sharing in `mobile/android/app/src/main/java/Print.kt` and `mobile/ios/App/App/Print.swift`. Test each supported path, marked copies and failure without automatic resend.
- [ ] T046 [P] [US6] When a model is available, implement and test integrated printer/scanner adapters in `mobile/android/app/src/main/java/EmbeddedPos.kt` and record per-model physical results in `mobile/android/compatibility.md`; do not advertise uncertified models. This lane does not block phones/tablets.
- [ ] T047 [P] [US6] From authorized derivatives only, remove the outer background rectangle of the simple P, preserve inner details, package platform layers in `mobile/android/app/src/main/res/` and `mobile/ios/App/App/Assets.xcassets/`, and use patterned P with PosPay in `mobile/src/features/auth/Login.tsx` and welcome. Compare original hashes; verify Android adaptive safe-zone masks and iOS opaque default plus supported appearances per `specs/037-pospay-mobile/research.md`. Show installed icons in light/dark for visual review.
- [ ] T048 [P] [US6] Implement first-party approved metadata in `src/app/api/mobile/release-manifest/route.ts`, test a latest release unrelated to the app, and implement version metadata checks and an optional user-confirmed upgrade behind a non-blocking notice in `mobile/android/app/src/main/java/Updates.kt`. Test stale, unrelated, unavailable and current releases with an active shift and draft.
- [ ] T049 [US6] Verify proposed identifiers are available and consistent, build the Android install/upgrade pair and record signed build pair identity, secure owner custody and backup evidence, Android signature and SHA-256, clean install/upgrade on phone/tablet and defer iOS build/account evidence in `specs/037-pospay-mobile/release-evidence.md` without storing credentials or uploading builds.

## Phase 9: Polish and controlled release

- [ ] T050 Run the [physical release gate](quickstart.md#physical-release-gate-t050) on Android phone and tablet and account for all 47 cases, marking iOS-only evidence deferred until Mac access. Repeat the T010 scenarios on the candidate and verify real camera, scanner, printer, secure storage, signed install/upgrade and home-screen behavior. Missing required hardware evidence blocks final release, not development. Mark channel-only cases pending T052/T053. Record actual revision, per-platform outcomes, eight viewport combinations per changed screen, 44 px checks through 1024 px, peripherals, interrupted recovery and gaps in `specs/037-pospay-mobile/release-evidence.md`.
- [ ] T051 Rehearse pause, reconciliation, compatible rollback and higher-version recovery on isolated fixtures per `specs/037-pospay-mobile/plan.md`; verify mandatory per-slice gates on the candidate and obtain separate owner decisions before any reserved action.
- [ ] T052 Deferred for iOS; only after specific upload approval, test the two approved TestFlight builds on iPhone/iPad; capture fresh install, upgrade, identity and outstanding-work recovery in `specs/037-pospay-mobile/release-evidence.md`. No App Store release.
- [ ] T053 Only after applicable checks and explicit public-release approval, publish the tested APK and checksum to `lolotam/POSPAY_NEW`, verify the stable APK shortcut, version-specific link, matching downloaded binary, approved metadata and notice after publication, then record links and actual results in `specs/037-pospay-mobile/release-evidence.md`. No production changes implied.

## Dependencies and execution order

T001 starts setup. Run Android A2 alongside independent server checks. T005/T006 define failing checks before T007–T009. Android B depends only on Android A1 and Android A2 (T008 and a passing Android T010 run), not the overall T010 checkbox, iOS or physical devices. T009 and iOS T010 remain open until verified on macOS. T050 holds physical evidence for H. B enables C and nonfinancial F. C precedes D checkout, then D returns. D enables E1/E2 and financial F. G input requires A/B, final print requires D/E1. H integrates all required slices. T046 can continue separately. Android T050 → T051 → T053; T052 is deferred for iOS; G8 and FR-028 are per action, never inherited.

**Parallel examples**: US1 T011/T012; US2 T017/T018/T019; US3 T027/T028; US4 T033/T034/T035 after shared contract and tests; US5 T038/T039/T040 after tests; US6 T047/T048 after platform tests. Serialize shared schema, translation, host and route edits.

## Implementation strategy

For each feature use bundled touch screens and map approved operations through `mobile/src/api/` and `mobile/src/device/` to `src/app/api/mobile/`; existing web routes are service references, not mobile network targets. Check per-activity parity and missing API adapters. Demonstrate US1 as the first internal checkpoint, not a public release. Add one independently tested vertical slice at a time. P2 here describes story order, not optional scope. Before each implementation task, the [assigned independent test author](plan.md#review-and-merge-gates) supplies the failing cases for its actual writers, including two-tenant PGlite for every tenant change and isolated PostgreSQL 18.7 races where applicable. Implementers own production code only. Follow [plan gates](plan.md#review-and-merge-gates) for every slice, including migrations, four CI commands, dual outside-family reviews and G8. Apply ui-sdk, translations and responsive checks as each screen changes, not just at T050. Do not waive unavailable hardware or channel tests.
