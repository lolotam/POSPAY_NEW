# Implementation Plan — PosPay Mobile (037)

**Branch** — `mobile/pospay-app`
**Date** — 2026-12-27
**Spec** — [PosPay Mobile](spec.md)
**Input** — [Feature specification](spec.md) and [acceptance matrix](acceptance.md) from `/specs/037-pospay-mobile/`
**Tier** — Heavy. Authentication, permissions, tenant isolation, money, stock and durable recovery.

## Android demo delivery

Owner-approved 2026-12-28: execute [T1–T7](tasks.md#android-demo-tasks) in order, at most three concurrent contributors with disjoint ownership and no nested delegation. Merge only to the independent release branch, not main. The following gates govern this prerelease; the full V1.0 plan below is retained for later work. Use focused checks per task and one integration check per phase, preserving mandatory reviews and CI. A task has one initial attempt and one targeted fix.

### Phase 1: Isolated accounts and permissions
**PHASE END GOAL (Continuous Execution Target):**
> Keep working, verifying, and merging tasks in Phase 1 without stopping until: Android owners and invited staff can sign in to a standalone demo service and only access permitted stores, branches and actions.

**Phase Exit Criteria (Binary Pass/Fail):**
- [ ] T1–T3 merged and closed on the release branch.
- [ ] Mobile build and focused onboarding checks pass. Two owners have separate data and unauthorized access fails on the server.
- [ ] No production connections or unresolved regressions in touched modules.

### Phase 2: Complete simulated sale

T4 and T5 share the [Android demo sale contract](contracts/mobile.md#android-demo-sale-contract).

**PHASE END GOAL (Continuous Execution Target):**
> Keep working, verifying, and merging tasks in Phase 2 without stopping until: a permitted cashier completes the demo shift, cart, simulated payment, receipt, stock update and shift close on phone and tablet.

**Phase Exit Criteria (Binary Pass/Fail):**
- [ ] T4–T5 merged and closed on the release branch.
- [ ] Phone and tablet emulator runs show correct KWD totals, one sale and one stock deduction per confirmation, without real payment.
- [ ] Zero unresolved regressions in touched modules.

### Phase 3: Signed GitHub prerelease

Record the build identity and verification results in the [Android release evidence](release-evidence.md).

**PHASE END GOAL (Continuous Execution Target):**
> Keep working, verifying, and merging tasks in Phase 3 without stopping until: the signed APK and checksum are published as a prerelease and the downloaded build matches, installs and connects to the demo service.

**Phase Exit Criteria (Binary Pass/Fail):**
- [ ] T6–T7 merged and closed on the release branch.
- [ ] Release build and signature verification pass; phone and tablet install and launch the signed candidate against the isolated service.
- [ ] Downloaded APK SHA-256 matches the tested artifact; zero unresolved regressions in touched modules.

## Full V1.0 summary (deferred)

Develop Android first and resume iOS when authorized Mac access is available. Retain both platforms for final release on phones and tablets with one locally bundled Capacitor V1.0 touch client. Next.js 16 continues to serve SSR and APIs backed by PostgreSQL. The app uses the same accounts and business records through a dedicated first-party HTTPS mobile API. A versioned native plugin handles the mobile-only session and approved API operations. Mobile offline work stays local and unpaid. An interrupted confirmation recovers its original server outcome before staff can collect again.

V1.0 is the PosPay Mobile release. The 2026-12-27 mobile scope includes six activities for this app. It does not expand or delay the separate G4 Release 1.0 Core milestone. The owner requested direct parallel implementation after Spec Kit on 2026-12-27. On 2026-12-28 the owner authorized the final Android APK and checksum on GitHub Releases after Android acceptance, not signing-key creation, production changes or iOS distribution.

## Technical Context

| Area | Context |
| --- | --- |
| Language and dependencies | Server retains Node 24, TypeScript, Next.js 16 (`^16.4.6` in `package.json`), Auth.js, next-intl and Drizzle. The independent `mobile/` package builds with Vite, Capacitor, React 19, TypeScript, Tailwind CSS 4 and ui-sdk. Resolve Capacitor, native SDK and adapter versions and platform targets in 037-A against current toolchains and candidate devices. Install local project dependencies during implementation only. No global installation, new spend or production change is authorized. |
| Storage | PostgreSQL remains authoritative for identity and business data. Scope server records to mobile sessions and the workflow needs already specified, including operation and print recovery. Native secure storage holds the opaque session credential. Platform-protected storage holds the minimal scoped draft and recovery records. Clear private UI state on account, company and branch switches, sign-out and authorization invalidation. |
| Testing | Existing Jest, PGlite and Playwright plus mobile client, native plugin and physical device tests. Use local throwaway PG tests for true concurrency races and an authorized isolated real PostgreSQL 18.7 QA run for affected integration and migration gates. Check physical installation and accessories. |
| Target platforms and project type | One mobile UI bundle, packaged in generated Capacitor Android and iOS projects, with the existing Next.js web experience served separately. Confirm physical devices and supported OS versions before claiming phone or tablet compatibility. |
| Performance and interaction | Measure normal checkout and reconnect-to-status on all four device classes in QA. Use scoped, bounded requests and one check loop per active unresolved operation. Keep update notices, camera denial and print routing outside the sale confirmation critical path. The spec sets behavioral success criteria and no timing SLA. |
| Constraints and scale | Six activity workspaces plus the listed daily tasks. Email/password, current server authorization, draft-only offline, GCC money and branch-scoped effects. Exclude super-admin, initiating sale gateway transactions, purchase and manufacturing workflows, credit-limit and blocking-setting edits, and public App Store distribution. Spec success criteria cover scope, layouts, peripherals and channel upgrades. |

## Constitution Check

The pre-research design gate applies [Constitution I–VII](../../.specify/memory/constitution.md) and the owner-ratified [G4/G8 delivery policy](../../docs/delivery-pipeline.md). The post-design check records whether the Phase 1 artifacts cover each principle. Execution evidence remains pending.

| Principle | Pre-research gate | Post-design check |
| --- | --- | --- |
| I. Tenant isolation | Server-owned membership, scope and authorization. RLS and explicit tenant filters, including foreign keys. | The mobile API revalidates current scope on each operation, including direct paths, recovery lookups and supervisor grants. [Data model](data-model.md) scopes new state and branch references. Two-tenant PGlite coverage is required for each tenant-data change. |
| II. Money correctness | Shared authoritative money, stock, shift and ledger rules. Safe returns and retries. | The operation fence shares the business transaction. Linked returns use per-tender limits. The model specifies currency scale, per-line rounding, drawer, ledger and Customer Advances. Run money regressions and real race checks. |
| III. Test-backed delivery | Existing four gates, independent test author and narrow real PostgreSQL race exception. | Use the fixture matrix and evidence format in [Quickstart](quickstart.md). PostgreSQL, native and channel tests remain pending. |
| IV. Migration discipline | PM numbers contiguous migrations. Startup transaction, safe replay of any data changes and no edits to applied SQL. | Additive scoped records with explicit migration impact and an approved rollout. Verify fresh-install and upgrade paths with RLS. |
| V. Arabic-first responsive UI | Shared translations and ui-sdk policy. Physical and viewport proof. | Plan covers device and account locale, theme and 44 px targets through 1024 px. Validate all eight viewport and direction combinations, native screens and print output. |
| VI. Production and secret safety | Isolated QA and explicit approvals for reserved actions. Owner controls signing material. | Plan defines rollout, separate approvals and recovery. G8 and FR-028 actions remain gated. |
| VII. Spec-driven delivery | Lead owns Spec Kit stages. Heavy requires cross-family plan debate, independent test author and dual independent code review. | The [Capacitor cross-family plan debate](#design-debate-and-disposition) is recorded below. Android A1 plus Android A2 open Android B independently of iOS. Physical acceptance belongs to H. The lead owns companion artifact alignment, `/speckit-tasks` and `/speckit-analyze`. Code reviews and runtime evidence remain pending. |

## Project Structure

### Documentation (this feature)

```text
specs/037-pospay-mobile/
├── spec.md
├── acceptance.md
├── plan.md              # Phase 0 and Phase 1 plan
├── research.md          # Phase 0 findings and decisions
├── data-model.md        # Phase 1 records and state transitions
├── contracts/mobile.md  # Phase 1 boundary and behavior
├── quickstart.md        # Phase 1 validation runbook
└── tasks.md             # Phase 2, owned by the lead
```

### Source Code (repository root)

```text
src/
├── middleware.ts                       # Existing host and company routing
├── app/(auth)/, app/account/, app/c/[slug]/, app/(dashboard)/
│                                        # Existing SSR entry points and workspaces
├── app/api/{auth,account,my,sales,pos,print-settings}/
│                                        # Existing web APIs and business logic to reuse as appropriate
├── app/api/mobile/                      # Proposed versioned server-side mobile API
├── components/{pos,print,i18n,ui}/       # Candidates for browser-safe reuse
├── i18n/                                # Existing localization configuration
└── lib/{auth,branches,db,idempotency,money,pos,print}/
                                         # Existing business and scope logic
messages/{ar,en}/                         # Existing translated messages
drizzle/                                 # Proposed additive SQL, PM-assigned numbering
mobile/
├── package.json                         # Independent mobile dependencies and build commands
├── capacitor.config.ts                  # Capacitor packaging, webDir: 'dist'
├── vite.config.ts                       # Mobile Vite and Tailwind CSS 4 build configuration
├── index.html                           # Local bundle entry point
├── src/
│   ├── features/                        # Touch workflows and route state
│   ├── api/                             # Typed calls to the versioned native API plugin
│   └── device/                          # Approved plugin interfaces and UI fallbacks
├── dist/                                # Built client assets copied into both native projects
├── android/                             # Generated Capacitor Android project
│   └── app/src/main/java/               # Android implementation of approved plugins
└── ios/App/                             # Generated Capacitor Xcode project
    └── App/                             # iOS implementation of approved plugins
e2e/tests/mobile/                        # Proposed mobile workflow tests
```

**Structure decision** — Keep business behavior within the existing server and use narrow mobile routes to invoke shared authorization and business services. Import only browser-safe components and message catalogs into the Vite graph. Check component, style and locale compatibility. Keep SSR pages, server components, server actions, Next.js routing/auth dependencies and database code outside the client graph. Follow the project ui-sdk skill and package docs before touching its components. Read the installed Next.js guide before changing framework code. Adapt touched components in the station that uses them.

### Release and session boundary

- Package `mobile/dist/` in both native projects and use Capacitor's local app origin at runtime. Prohibit whole Next.js static export, Capacitor `server.url`, remote JavaScript and remote pages or frames in the privileged WebView. Route approved invite/reset app links to local screens after validation. Open permitted external links through the system, outside the privileged WebView. Validate release bundle configuration and resource loads in 037-A.
- Bind the first-party versioned API plugin to the approved HTTPS mobile API origin. Use explicit operations, bounded typed inputs and outputs, and a version check that rejects unsupported contracts. JavaScript cannot supply arbitrary destinations, methods or headers, invoke a generic fetch bridge, obtain credentials or follow API redirects. Limit plugins and permissions to current V1 workflows, including session and private data, camera, supported print transports, approved PDF output and release metadata or an approved download link.
- Issue and use an opaque mobile-only session through the native plugin. Keep the credential in platform secure storage with non-exportable protection and exclude it from WebView storage, ordinary backups, logs and bridge results. V1 sends and accepts no browser authentication cookies for mobile. Reject web credentials on the mobile API and mobile credentials on web routes. Preserve web authentication, route protections and station 006 behavior. Limit the mobile ingress to the versioned API surface and apply the boundary at ingress and at the server handler, including direct paths, without exposing web SSR, OAuth, static offline workers or offline enrollment and replay routes to the app.
- Validate session expiry, revocation and account state, then check current tenant, company, branch and action permissions for each protected operation, including after waits in protected write transactions. Treat unavailable session validation as an authorization failure. Invalidate pending callbacks and clear scoped UI state at sign-out and context changes. Revalidate after resume or reconnect before accessing live records or issuing commands. Preserve FR-008 local draft behavior and FR-007 supervisor rules.
- React Native, complete custom Kotlin/Swift shells and future V2/V3 work are outside this plan.

## Phase 0 — Research

[Research findings](research.md) retain prior decisions, rationale and alternatives. The revised critical gaps are the locally packaged client and native API/session boundary, isolation from the web credential audience, server-side revocation and draft handoff, durable outcome beyond generic key cleanup, physical printer transport and release access. Inventory usable server operations and browser-safe components against each scoped workflow. Record endpoints that require mobile API wrappers or new scoped operations, including their authorization, validation, and recovery needs. Toolchain, integration, hardware and channel availability remain verification gates.

For each of the six activities and each FR-018 category, estimate the touch UI adaptation, reusable browser-safe components and messages, missing API operations and acceptance work in its delivery slice. Budget the client and API work separately. Track the gaps against the existing FR and SC IDs. Unresolved gaps in a specified workflow remain open for V1.0 acceptance.

## Phase 1 — Design and Delivery Slices

Use the [data model](data-model.md), [contract](contracts/mobile.md) and [validation quickstart](quickstart.md) for workflow details. This plan and the revised spec govern V1.0 architecture. Previous remote WebView, web-session and SSR mobile-client assumptions in companion artifacts are superseded. The lead verifies companion artifacts and the task list before implementation. Proposed paths below describe change boundaries for task generation. Each PR covers one slice or a clearly scoped part. Combine work only when its acceptance and review can be verified independently.

| Slice | Depends on | Scope, paths and acceptance gate |
| --- | --- | --- |
| 037-A · Capacitor platform and API proof | Owner direction, revised debate disposition, tasks and analysis | Verify the shared Capacitor client and scoped API on Android now; defer iOS verification until Mac access. Use `src/app/api/mobile/` and the server ingress/auth boundary for API-only routing, credential audience separation and station 006 denial. Use the [development gate](#development-and-final-release-gates) below to open B without physical hardware. |
| 037-B · Account and live context | Per-platform A1 + A2; Android does not depend on iOS | Adapt onboarding, invite, reset, role preview/assignment and context/landing screens under `mobile/src/features/` through `mobile/src/api/`. Reuse server behavior behind `src/app/api/invites/[token]/accept/route.ts`, `src/app/api/account/companies/`, `src/app/api/my/scope/route.ts` and `src/lib/auth/require-fresh-permission.ts`. Add scoped contact and grant records through `src/lib/db/schema.ts` and an additive migration. Cover FR-001–FR-006 with PGlite, test inbox and device tests, including denied direct mobile API access, no-branch account landing, language/theme and prior-context clearing. |
| 037-C · Draft and revoked cart | B | Adapt POS drafts under `mobile/src/features/` using scoped protected storage through `mobile/src/device/` and `src/app/api/mobile/drafts/`. Cover FR-007–FR-008 on retail and station 006-enabled restaurant fixtures. Verify the client and direct API cannot enroll, run the web worker or replay writes. Test offline draft editing, repricing, stock refusal, expiry/revocation after reconnect and limited same-branch supervisor handoff. |
| 037-D · POS, returns and recovery | B, C | Build touch shifts, retail and supermarket quick sale, returns and recovery under `mobile/src/features/`. Reuse `src/app/api/sales/route.ts`, `src/app/api/pos/payment-attempts/route.ts`, `src/app/api/pos-opening-entries/`, `src/app/api/pos-closing-entries/`, `src/lib/idempotency/server.ts` and `src/lib/money/` behavior through scoped mobile operations and additive `drizzle/` records. Cover FR-008–FR-015 with exact totals, configured tenders, shifts, mixed refunds, external review and no duplicate effects. Require PG 18.7 for confirm/close/revoke races, late work, shift close vs cash checkout, stock contention and competing refunds after two-tenant PGlite coverage. |
| 037-E1 · Restaurant | D | Adapt dine-in, tables, takeout, kitchen, delivery and split to local touch flows. Close mobile API gaps using `src/app/api/restaurant-orders/`, `src/app/api/kitchen-orders/` and `src/lib/restaurant/`. Use `e2e/tests/ui-workflows/12-restaurant-bill-split.spec.ts` as a behavior reference. Test FR-016, current branch scope, a station 006-enabled branch and idempotent kitchen effects through reconnect. Complete physical ticket acceptance with G. |
| 037-E2 · Salon, workshop and dealership | D | Adapt appointments, products and performer-linked service invoices, work-order transitions and invoicing, and vehicle records and sales. Close mobile API gaps using `src/app/api/service-appointments/`, `src/app/api/work-orders/`, `src/app/api/vehicles/` and `src/app/api/vehicle-sales/`. Use `e2e/tests/salon/` and `e2e/tests/critical/work-orders.spec.ts` as behavior references. Cover FR-017, shared record transitions and denied operations. Audit each specialized invoice and vehicle sale writer for operation fencing and require PG 18.7 races where these paths introduce contention. |
| 037-F · Daily operations | B, D for collection | Adapt team access, reports, invoices, catalog, stock and customers in `mobile/src/features/`. Audit gaps around `src/app/api/users/`, `src/app/api/reports/sales-summary/`, `src/app/api/pos-daily-summary/`, `src/app/api/{items,warehouses,stock-takes,stock-adjustments,stock-transfers,customers}/` and `src/app/api/sales/[id]/payments/route.ts`. Add mobile-scoped operations including statements at `src/app/api/mobile/customers/[id]/statement/route.ts`. Cover FR-018 with branch/day filtering, both transfer ends, tender/receivable and advances, one receipt per collection and denial in each category. Apply the same recovery rule to money/stock confirmations. |
| 037-G · Input and print | A, B for input, D and E1 for final output | `mobile/src/device/`, approved plugins in the generated projects, `src/app/api/items/barcode-lookup/`, `src/app/api/print-settings/`, `src/app/api/kitchen-orders/[id]/print/`, `src/lib/print/` and proposed `src/app/api/mobile/print-jobs/`. Cover FR-019–FR-021, automatic routing and explicit fallback, transport permissions, readable bilingual output and ambiguous delivery. Require PG 18.7 for original-claim contention. Embedded Android peripheral certification proceeds per physical model and does not gate the phone/tablet release. |
| 037-H · Release candidate and integrated acceptance | Required A–G work, verified access for channel tests | Package the same local client in both generated projects. Apply the simpler P launcher artwork with a transparent foreground surrounding the retained details and no baked-in tile. Preserve original assets and use patterned P plus PosPay on local welcome and login. Verify platform compositions on installed light/dark home screens. Close FR-022–FR-028, the viewport/device matrix and FR-001–FR-028 integration evidence, including signing continuity, APK checksum, notice deferral, TestFlight access and channel upgrades. Any actual upload, publication, spend or production action has separate approval. |

### Development and final release gates

**Owner decision, 2026-12-28.** Android proceeds first. Assess each platform independently without relaxing its own release checks. Record the gates independently in [readiness.md](readiness.md).

| Decision | Required evidence | What it permits |
| --- | --- | --- |
| Android development | Android A1: passing foundation client, API, isolation and session checks. Android A2: T008 build and actual T010 Android Emulator checks against isolated HTTPS pass on the same revision. | Open Android 037-B without waiting for iOS. Continue under slice dependencies. |
| iOS development (deferred, not passed) | When Mac access is available, verify the applicable foundation checks, T009 Xcode build and T010 iOS Simulator run against isolated HTTPS. | Record results separately. These checks remain required for the deferred iOS release. |
| Android prerelease | A working, release-signed build on the approved HTTPS service, verified on both Android phone and tablet emulators, with applicable security, CI, QA, independent reviews and SHA-256. No production schema or data migration. | Coordinate a single GitHub **prerelease**, not the stable latest channel. Do not publish a disabled, test-only, local or debug build. No iOS prerequisite. |
| Final release (037-H) | Required B–G scope complete, physical candidate checks (T047, T049–T050), security, money, real PG 18.7 where applicable, CI, independent reviews and recovery rehearsal (T051). T052 applies only to deferred iOS. T053 requires all Android gates, not TestFlight. | The tested candidate is eligible for the corresponding owner decision. No upload or publication is automatic. Verify public links and checksums only after authorized publication. |

Run Android and server checks in parallel. Resume iOS on an authorized Mac or hosted macOS runner with Xcode 27+. A missing build or virtual run is not a pass. Physical tests may run in parallel when hardware becomes available; repeat affected checks on the final candidate. Missing physical evidence withholds release, not development. A confirmed safety defect still blocks affected work regardless of where it was found. All original merge and G8 rules apply.

### 037-A foundation proof

| Task | Planned work and evidence |
| --- | --- |
| T005 | The independent test author defines server boundary tests for dedicated API ingress, web and mobile credential audience separation, contract version rejection, unavailable session validation, expiry and revocation, and scoped access across two companies and branches. Cover direct requests, excluded platform admin, OAuth, SSR and station 006 worker, enrollment and replay paths. Check existing web behavior. |
| T006 | The independent test author defines client and native checks for offline cold boot, local asset integrity, release configuration, remote page/frame/script refusal, app links, typed bridge rejection, stale callbacks, permission denial and manual fallback. Test sign-out, forced termination and backup/restore for residual credentials and private data. |
| T007 | Wire the isolated HTTPS API ingress and versioned login, scoped read, validation and sign-out handlers in `src/app/api/mobile/`. Use existing account, scope and permission services with a distinct mobile session. Enforce the API route allowlist before static rewrites and in handlers. Keep existing web routing, web sessions and station 006 behavior. |
| T008 | Create the shared Vite mobile skeleton and generated Android project. Package the local output and expose only the versioned login, scoped read and sign-out operations needed for the proof plus a narrow camera permission flow with manual fallback. Use Android secure storage and verify the Android toolchain and local build. |
| T009 | Deferred, not passed. Verify the existing `mobile/ios/App/` project, build and tests on authorized macOS with Xcode 27+ when available. |
| T010 | Run the sequence below on Android Emulator for Android 037-B. Defer the iOS Simulator run until Mac access. Defer hardware-only checks to T050. Record the tested revision, build identities, toolchain and target versions, devices, OS versions, commands, outcomes and remaining coverage. |

For T010, install the matching QA build on the virtual platform being verified. For T050, repeat the sequence on physical Android phones and tablets, iPhone and iPad using the candidate. Cold boot with networking disabled and verify that the bundled UI renders without loading remote app code. Inspect release configuration, bundled assets and runtime resource loads for remote dependencies. Enable networking against an isolated HTTPS API using synthetic fixtures, sign in through the native plugin, read a permitted record and verify denial for another company or branch and after revocation. Verify web and mobile credential separation, unsupported plugin calls and no business access when session validation is unavailable. Exercise camera denial and manual fallback. If the simulator lacks a camera, verify the unavailable path there and require the real permission grant and scan on physical hardware at T050. Force-terminate and relaunch, then verify online revalidation and sign-out. Test stale callbacks and private storage after account/context changes. Check WebView files, cache, logs and backup/restore paths for session credentials, private views and unprotected draft data.

Record the revision, build IDs, runtime versions and redacted results separately for each platform. Exclude tokens, passwords and private records. Host-only mocks, asset copies, compile-only results and an available emulator are not virtual execution. Record hardware-only limitations explicitly and carry them to T050; a simulator cannot certify hardware.

### Task handoff

Retain T001–T053. The lead owns the task file and may split PRs within these boundaries while preserving task IDs and gates. Use the local feature UI, the typed plugin-facing API and the generated native paths for client work. Existing server paths remain behavior references or integration points.

| Task IDs | Work retained for task generation |
| --- | --- |
| T001–T004 | Record owner direction, revised debate disposition, analysis and staffing (T001). Verify Android (T002) and iOS (T003) toolchain access and targets. Prepare isolated bilingual, scoped workflow and inbox fixtures (T004). |
| T005–T010 | Follow the 037-A foundation proof for server tests, native tests, mobile ingress and session, Android packaging and emulator execution now; iOS packaging and simulator execution upon Mac access. |
| T011–T016 | Cover access, invitations and onboarding in server and client tests (T011, T012). Adapt entry, registration and recovery (T013). Implement atomic scoped staff grants and optional contact details (T014), authorized context and role landing (T015), and local context clearing, theme and language (T016). |
| T017–T021 | Test drafts and revocation, sales and money, then real contention and lost outcomes (T017, T018, T019). Implement protected drafts and reviewed quote changes (T020), and an audited, online, installation-bound same-branch supervisor review (T021). |
| T022–T026 | Add scoped durable operation records and RLS (T022), reserve/discover/status/close and lock order (T023), external payment result and manual reconciliation (T024), transactionally fenced confirmation (T025), and touch shifts, quick sale and read-only recovery (T026). |
| T027–T030 | Test linked return limits and denials (T027) and competing mixed-tender races (T028). Apply original-invoice locking and fencing (T029), and adapt invoice lookup, permitted allocations and recovery in the mobile UI (T030). |
| T031–T035 | Test retail/supermarket and restaurant workflows (T031) and service/vehicle workflows (T032). Adapt and scope store and restaurant flows with fenced kitchen effects (T033), salon appointments and service invoicing (T034), and workshop and dealership workflows with fenced writers (T035). |
| T036–T040 | Test daily operations and denied actions (T036) and cross-scope stock, receivable and collection races (T037). Adapt team access and reports (T038), catalog and stock (T039), and customer history, statements and collection with receipt and recovery (T040). |
| T041–T046 | Test scanner fallback and scoped print jobs including claim races (T041), and layout, accessibility and native release behavior (T042). Implement camera/keyboard/manual entry (T043), branch output and durable print jobs (T044), certified LAN/Bluetooth and OS/PDF printing (T045), and conditional Android embedded peripheral certification (T046). |
| T047–T049 | Produce authorized icon derivatives, check source hashes, Android adaptive masks and the platform-required iOS composition, and verify installed light/dark launcher appearance (T047). Implement first-party approved Android update metadata and the optional non-blocking notice (T048). Verify candidate identity, signing custody, local clean installs and upgrades and iOS channel prerequisites (T049). |
| T050–T053 | Record physical-device and peripheral acceptance, integrated pre-upload checks and remaining channel cases (T050). Rehearse pause, reconciliation and compatible recovery (T051). With the respective explicit approvals, verify TestFlight installation and upgrade (T052) and publish and verify the Android APK, checksum and links (T053). |

## Design debate and disposition

**Capacitor V1.0 debate, 2026-12-27.** Gemini 4 Neon High challenged the revised GPT-6.2 Sol High plan. PM dispositions (three P0, one P1) below supersede the earlier assignments. This is design review, not code approval.

1. T005/T007: scope-isolated opaque sessions with an issuance baseline in the existing verifier field, fixed expiry, mandatory live checks and scoped web lookup/heartbeat. The [data model](data-model.md) defines the binding. Unlinked staff must first prove the invited account in B, never select a tenant by email alone.
2. T005/T007: deploy no new hostname now. Require MOBILE_API_HOST on the already reserved api subdomain. Reject wrong hosts, unsupported direct paths and upgrades in server.ts before Next, SSE or internal dispatch, and enforce the boundary in handlers. Leave the web matcher intact. Include isolation inventory and branch-ratchet checks. No global weakening of guards or DB grants.
3. T006/T008: separately check the mobile package and isolate it from web tsconfig.json, tsconfig.build.json, ESLint and Jest discovery. Exclude generated assets and keys from Git. Deduplicate React in Vite, block server, web offline and Next imports, and require independent mobile type, lint, test and build checks.
4. Evaluate A1 software and A2 native checks per platform: Android T008 plus Android T010 now; iOS T009 plus iOS T010 deferred until Mac access. Physical proof moves to T050. Require an isolated authorized HTTPS origin with a valid certificate; no production, cleartext, TLS bypass, local CA override or demo account fallback in release. An absent host disables the feature. A1 is not distribution or merge approval.

### Historical debate only

2026-12-27, PM — GPT-6.2 Sol High draft challenged by Gemini 4 Neon High (read-only). The owner authorized documentation corrections only. The reviewer raised four P0 and three P1 planning objections on the superseded remote WebView design. The table preserves the objections and states how their controls carry forward to the revised plan. The historical debate consumed no code review round.

| Historical objection | V1.0 disposition to validate in the new debate |
| --- | --- |
| P0: web cookies and routing | A, T005–T010: replace the earlier separate web cookie reader/issuer with a mobile-only opaque session in native secure storage. Keep dedicated HTTPS API ingress and current session checks. Verify rejection of each credential audience on the other surface and fail closed when session validation is unavailable. |
| P0: web offline entry | A/C, T005/T007/T017: package the local client without web offline assets. Enforce API-only ingress before static rewrites and in API handlers. Reject direct worker, web offline page, enrollment and replay requests. Preserve existing web behavior. |
| P0: invite scope, contact and debt | B/F, T011/T014/T037/T040: persist explicit scoped grants, tenant-local contact and invoice payment integration. Test revoked inviter, cross-branch customer and rollback. |
| P0: settlement order | D/E/F, T018–T025/T029/T033–T040: require one serialized business commit, fresh permissions, approved-but-unsettled recovery and lasting fences. Require PG 18.7 races with zero duplicate effects or deadlocks. |
| P1: supervisor handoff | C, T017/T020/T021: require separate online supervisor authentication through the mobile API plugin, an installation-bound grant, expiry and audited closure. |
| P1: device output | G, T041/T044–T046: keep branch destinations for all activities and durable job states. Test cross-branch, interrupted and concurrent originals. |
| P1: artwork and release identity | H, T042/T047–T049: keep platform composition, stable IDs and first-party approved metadata. Reject unrelated releases and verify installed launcher rendering. |

## Review and Merge Gates

1. The lead records the new cross-family Capacitor plan debate and resolves objections before implementation. Record any product decision through the owner and any technical change through the PM. Confirm actual provider/model/effort availability and compatibility before assignments.
2. Owner selection (2026-12-28): assign new independent tests to Cockpit DeepInfra `deepinfra-deepseek-v4.1-flash` in a separate session from Cockpit GPT 6.2 Sol High implementation. The owner accepted this catalog entry without a verified `1214` suffix. Start from the spec and acceptance matrix. The test author owns regressions and expected failure/success proof. The implementer owns production code. Apply repository guards and the four constitution commands before review.
3. Run applicable real PG 18.7 QA on the tested revision, including fresh and upgrade migrations where schema changes. Capture version, fixture scope, expected failure/success and teardown. Use the physical-device and installation gates for release readiness. Record any unavailable QA capability explicitly.
4. Collect dual independent cross-family `--read-only` reviews on the same revision. For this station, the owner selected Cockpit GPT 6.2 Sol High for continued implementation. GPT therefore cannot be a reviewer. Use Antigravity-PRO `gemini-4-neon` with `thought_level: medium` as the first reviewer (owner, 2026-12-28). The second must be a fresh independent reviewer from another eligible outside family. Neither reviewer may be the test author or implementer. Do not use GLM 5.4. Combine findings in one shared round. At most three shared rounds without further owner approval. `@codex review` is optional and quota exhaustion does not block after both mandatory reviews pass. P0/P1 or failed mandatory checks block merge. Create linked issues with impact and acceptance for safely deferred P2/P3 findings.
5. Lead commits, PM numbers migrations and merges per G4 when the current head/base, required CI/reviews/QA and hold status pass. Preserve the `pospay`-only push rule. Apply G8 before any merge that would itself apply production migrations or trigger active production auto-deploy. Report actual evidence and gaps, including pending or skipped checks.

## Rollout and Recovery

1. Validate the packaged assets, approved HTTPS API origin, proxy/TLS, version and audience boundary, direct API paths and web compatibility in isolated QA. Use synthetic data, physical hardware and both platforms before any separately approved pilot. An external pilot is not required for the first public APK. Keep schema changes additive and keep the previous supported clients working against the same result and reconciliation state. Gate new mobile confirmations on the supported contract version and pilot access.
2. Run the release matrix per platform. Before public Android distribution, verify the signed Android pair, signatures, hashes, physical Android devices and applicable release checks. Defer TestFlight builds and iOS verification until Mac access and iOS authorization. Only after explicit publication approval verify the live stable APK link and downloaded checksum. Never require a live link to authorize the first upload. Record any unavailable physical device, signing authority or channel access as a release blocker. Owner-held signing backup and any applicable production migration recovery procedure remain independent from routine merge.
3. For an incident, use the approved rollout controls to pause new confirmations or disable the affected adapter while keeping scoped status and manual reconciliation available. Resolve outstanding operations against durable records. Leave uncertain printer jobs suppressed and allow a marked copy only on explicit request. Preserve settled transactions, sealed drafts and evidence. Restore access with compatible server routes or a forward fix. Deliver any client code fix as an approved replacement package. Android recovery can ship a corrected build with a higher version code and the same package/signing identity. iOS can validate a corrected TestFlight build. A rollback must preserve authoritative outcomes and avoid destructive schema reversal or blind client resubmission.
4. Obtain separate explicit owner approval for FR-028 actions and each Dokploy, deployment, migration, settings, secret or irreversible action within G8. Keep production read-only until authorized. The Ops session records the separate read-only post-deploy container, migrations, logs, `/api/health` and `/login` checks after merge, and verifies the dedicated mobile API once deployed.

## Complexity Tracking

No constitution deviations are proposed. The generated platform projects package the shared client and implement only current native capability callers. The durable state serves current session, recovery and duplicate-prevention needs.
