**Implementation gate — HOLD.** Start implementation only after station 5.0 and its financial prerequisites are merged into `main`. Revalidate every planned 5.0 interface, transaction boundary, lock, permission, pricing rule, settlement writer and recovery path against the merged implementation.

**Additional 5.7a gate — HOLD.** The shared `postIfEnabled` helper and `PostingRequiredError` in `src/lib/accounting/post-if-enabled.ts` must be available on `main` before 5.7a. Reuse that implementation.

**Physical feasibility gate — OPEN.** Record the results of `specs/006-offline-pos/quickstart.md` §1 on the intended pilot hardware. The design documents contain no completed feasibility record. Unsupported browser and authenticator combinations cannot become offline-ready. T002 is the first implementation task in 5.6a after prerequisite checks. No slice code merges without this evidence.

# Tasks: Offline POS with a durable queue (stations 5.6/5.7)

**Input**: Design documents from `specs/006-offline-pos/`

**Prerequisites**: [spec.md](spec.md), [plan.md](plan.md), [research.md](research.md), [data-model.md](data-model.md), [contracts/](contracts/), [quickstart.md](quickstart.md), [constitution 1.1.0](../../.specify/memory/constitution.md) and [PIPELINE.md](../../docs/pospay/PIPELINE.md).

**Tests**: Mandatory under constitution III. Independent test authorship and failing evidence precede implementation.

**Organization**: Five ordered, independently shippable heavy PRs. Each slice includes the recovery, isolation, review and acceptance work required for its enabled operations.

| Slice | Tier | Independently shippable outcome | Tasks |
|---|---|---|---|
| 5.6a | Heavy | Enrolled, protected and prepared register with a locked offline shell. Offline business mutations remain unavailable. | T001–T030 |
| 5.6b | Heavy | Durable restaurant orders, running bills, ordered synchronization, permanent identities, conflicts and quarantine recovery. | T031–T068, T174–T175 |
| 5.6c | Heavy | Offline kitchen tickets, handoff evidence, browser presentation and complete kitchen recovery. | T069–T088 |
| 5.7a | Heavy | Cash-only offline settlement, receipts, drawer accounting and approved late-cash reconciliation. | T089–T139 |
| 5.7b | Heavy | Capped on-account sales, standalone card/KNET verification, late non-cash reconciliation and complete offline pilot evidence. | T140–T173 |

## Format and execution rules

- `[P]` marks tasks that can run concurrently after their phase prerequisites pass. Parallel tasks have separate write targets.
- `[US1]`–`[US9]` identify the stories in `spec.md`. Setup, foundational and final-phase tasks have no story label.
- All paths are repository-relative. `(new)` identifies a proposed file at its first creation. Later references extend that file.
- `(5.0)` identifies an interface or file planned by `specs/002-order-to-kitchen-integrity/`. Resolve its actual merged location and signature in T001 before implementation. T174 and T175 run in phase 10. Their IDs preserve the original numbering.
- Every red task requires executable assertions and recorded failure against the preceding implementation. Reproduce incorrect monetary results before fixing them. A missing import alone does not establish a financial regression.
- Every implementation task must make its preceding applicable tests pass. Preserve earlier assertions, original failure evidence and independent test ownership.
- Every database behaviour test uses a `*.pglite.test.ts` file beginning with `/** @jest-environment node */`. Use migrated PGlite and actual persistence through `src/lib/db/test-support/replay-migrations.ts`. Never mock the persistence behaviour under test.
- Every tenant-data change includes two tenants with two branches each, A1/A2 and B1/B2. Exercise restricted application-role RLS, company and branch permissions, inaccessible references, inactive actors and unchanged control-tenant records.
- K2 permits `*.pg.test.ts` only for the independent-connection races listed in `quickstart.md` §28. Verify a dedicated disposable local PostgreSQL target, distinct backend identities, actual blocking, both winners and interruption after commit. A skipped required race is missing evidence.
- Browser tests use deterministic IndexedDB, Cache Storage, service worker lifecycle, transport, clock and authenticator fakes. Physical feasibility and browser rehearsals remain separate requirements.
- Each migration uses the stated `drizzle/NNNN_<name>.sql` placeholder. The number is assigned by the PM at PR time. Update `drizzle/meta/_journal.json` contiguously with a strictly increasing `when`. Never edit applied migrations or add internal `BEGIN` or `COMMIT`.
- Apply [data-model.md](data-model.md) §§6–8 to every migration and lifecycle change. Enable and force tenant RLS, apply restrictive branch policies, qualify foreign keys, preserve required ownership, grant minimum privileges and retain unresolved evidence. Require direct tenant and owned-child cascades only for non-financial offline rows. Under 0172 use ON DELETE RESTRICT for credit allocations and action references to them. On device retirement, customer archival or grant revocation, release the affected open credit and archive the allocation with its actor and timestamp. Preserve consumed amounts and all allocation rows. Tenant erasure with retained allocations fails closed with full rollback (DT-OFFLINE-CREDIT). Leave `src/lib/billing/delete-tenant.ts` unchanged.
- Every UI task uses the `ui-sdk` skill and reads `node_modules/@ui-sdk/react/docs/llms.txt` first. Read relevant `core.md` sections and `rendering.md` before creating components. Convert touched manual controls to ui-sdk while preserving props and exports. Use existing controls only where no suitable SDK component exists.
- Every changed screen and document requires paired Arabic and English translations, Latin digits, Gregorian dates and tenant date, clock and time-zone settings. Check 390, 820, 1024 and 1440 px in RTL and LTR. Require 44 × 44 px targets below 1024 px, no horizontal page overflow, and complete phone tables with internal horizontal scrolling, 12 px cells, 11 px headers and no wrapping or card conversion.
- The offline indicator and distinct waiting-action count remain visible at every POS size, including Products, Cart, payment, running bills and ticket presentation.
- The lead owns briefs, gates, review, commits and PR preparation. Use the current `docs/pospay/PIPELINE.md` implementation and independent test-author routing. Implementers never commit or push.
- Under K3, MiniMax implementation receives Codex sol `gpt-6.2-sol` read-only review and a heavy debate with a non-MiniMax model. Codex implementation receives M4 review and debate outside the implementer's family. Apply the four guard lenses, resolve findings, rerun gates after fixes and limit local review to three rounds without further owner approval.
- Each PR records its actual `Data change` scope, migration tag, original failing tests, final results, isolated results for every load-only suite, K2 evidence where applicable, browser evidence and remaining limitations. The PM requests GitHub Codex review and merges only after the required findings and CI are resolved. Push only to `pospay`. Ops retains the read-only post-merge checks.
- Use isolated synthetic fixtures throughout. Never use production data, shared databases, live payment terminals, real payment credentials or production writes. Keep secrets and reusable proofs out of evidence.

---

# Slice 5.6a — Enrollment, protected storage and readiness

**PR**: 5.6a · Heavy

**Release boundary**: A prepared register can launch, lock, unlock, verify authority and explain its readiness. No offline order, kitchen or payment mutation is enabled.

## Phase 1 — Setup and prerequisite verification

- [x] T001 Verify merged station 5.0 and its payments prerequisites against `specs/002-order-to-kitchen-integrity/plan.md`, `specs/002-order-to-kitchen-integrity/tasks.md`, `specs/002-order-to-kitchen-integrity/contracts/restaurant-orders.md`, `specs/002-order-to-kitchen-integrity/contracts/kitchen.md` and `specs/002-order-to-kitchen-integrity/contracts/settlement-and-reporting.md`. Record actual interfaces for `src/lib/pos/restaurant-bill.ts` (5.0), `src/lib/pos/restaurant-kitchen.ts` (5.0), `src/components/pos/RunningBillsModal.tsx` (5.0), send, stable line IDs, `allocateDiscount`, both settlement writers, linked completion, table ownership and kitchen departure. Stop implementation on an incompatible dependency.
- [ ] T002 As the first implementation task of 5.6a, complete the physical exercise in `specs/006-offline-pos/quickstart.md` §1 using physical Windows Chrome, physical iPad Safari and the installed iPad Home Screen application. Record OS, browser, installation mode, authenticator, non-extractable key persistence, WebAuthn UV and PRF, original-user unlock, rejection of another user and repeated assertions, shared-passcode isolation, restart, sleep, clock discontinuity, online recovery and PC printer capability. Record unsupported combinations explicitly.
- [ ] T003 Confirm the preceding `/speckit-analyze` result and alignment with Q1–Q5 and M1–M3 in `specs/006-offline-pos/spec.md`, plan, research and contracts. Record the Principle II deviation. Analysis precedes `/speckit-implement`.
- [ ] T004 Establish the isolated validation environment from `specs/006-offline-pos/quickstart.md` §§2–4. Verify `package.json`, `package-lock.json`, `playwright.config.ts`, `e2e/tests/ui-workflows/ui-helpers.ts`, `src/lib/db/test-support/replay-migrations.ts`, signing and recovery key availability, secure tenant origin, restricted application role and available workflow numbers. Prepare synthetic users, menu, shifts, customers and two-tenant fixtures without recording secrets.

**Checkpoint**: The dependency, physical feasibility, specification and isolated-environment gates are evidenced.

## Phase 2 — Foundational persistence and tenant lifecycle

### Tests first

- [x] T005 [P] Create `src/lib/db/__tests__/offline-migration.pglite.test.ts` (new). Write failing migration tests for enrollment, credential, grant and challenge constraints, targeted settings uniqueness, duplicate-key refusal, tenant-qualified relationships, restrictive branch RLS and historical defaults. Rehearse all pending migrations in one outer transaction from the predecessor using `createMigratedPglite({ until })` and `applyJournaledMigration`, force the last migration to fail, verify complete rollback, repeat successfully and replay the complete journal from empty. Exercise the test migration table per `data-model.md` §7. Verify pending hash and timestamp rows before injected failure, exact rollback and successful replay.
- [x] T006 [P] Create `src/lib/billing/__tests__/offline-delete-tenant.pglite.test.ts` (new). Establish the pre-migration parent deletion baseline with two complete tenants containing profiles, payment methods, user and item-group assignments, openings, opening balances, submitted closures, reconciliation rows, restaurant dependencies and all applicable original references. Assert successful authorized deletion of A, unchanged B and preserved global accounts. Exercise invalid lifecycle pointers and existing unsettled-payment guards.
- [x] T007 [P] Create `src/lib/pos/__tests__/offline-store.test.ts` (new) and `src/lib/pos/__tests__/offline-crypto.test.ts` (new). Fail on partition crossover, key export, missing or altered authenticated data, write abort, quota exhaustion, encryption failure, counter regression, concurrent-tab revision conflicts, interrupted upgrade and unsafe eviction. Extend `src/__tests__/branch-scope-ratchet.test.ts` with failing coverage for the new branch-owned tables.

### Implementation

- [x] T008 Implement `drizzle/NNNN_offline_pos_devices.sql` (new, number assigned by the PM at PR time), `drizzle/meta/_journal.json`, `src/lib/db/schema.ts` and `src/lib/branches/scope-coverage.ts`. Apply [data-model.md §2.1](data-model.md#21-pos_offline_devices) to `pos_offline_devices.id`, `pos_offline_devices.tenant_id`, `pos_offline_devices.activity_id`, `pos_offline_devices.branch_id`, `pos_offline_devices.pos_profile_id`, `pos_offline_devices.label`, `pos_offline_devices.receipt_prefix`, `pos_offline_devices.public_key`, `pos_offline_devices.key_thumbprint`, `pos_offline_devices.grant_version`, `pos_offline_devices.last_received_sequence`, `pos_offline_devices.last_receipt_sequence`, `pos_offline_devices.last_sync_at`, `pos_offline_devices.enrolled_by`, `pos_offline_devices.enrolled_at`, `pos_offline_devices.revoked_by`, `pos_offline_devices.revoked_at` and `pos_offline_devices.revocation_reason`. Apply §§2.2–2.4 to `pos_offline_credentials.id`, `pos_offline_credentials.tenant_id`, `pos_offline_credentials.branch_id`, `pos_offline_credentials.device_id`, `pos_offline_credentials.user_id`, `pos_offline_credentials.credential_id`, `pos_offline_credentials.public_key`, `pos_offline_credentials.algorithm`, `pos_offline_credentials.user_handle`, `pos_offline_credentials.rp_id`, `pos_offline_credentials.origin`, `pos_offline_credentials.sign_count`, `pos_offline_credentials.version`, `pos_offline_credentials.registered_at`, `pos_offline_credentials.revoked_at`, `pos_offline_grants.id`, `pos_offline_grants.tenant_id`, `pos_offline_grants.branch_id`, `pos_offline_grants.device_id`, `pos_offline_grants.user_id`, `pos_offline_grants.membership_id`, `pos_offline_grants.credential_id`, `pos_offline_grants.credential_version`, `pos_offline_grants.grant_version`, `pos_offline_grants.signing_key_id`, `pos_offline_grants.grant_digest`, `pos_offline_grants.permissions`, `pos_offline_grants.idle_minutes`, `pos_offline_grants.issued_at`, `pos_offline_grants.expires_at`, `pos_offline_grants.revoked_at`, `pos_offline_grants.revocation_reason`, `pos_offline_challenges.id`, `pos_offline_challenges.tenant_id`, `pos_offline_challenges.branch_id`, `pos_offline_challenges.user_id`, `pos_offline_challenges.device_id`, `pos_offline_challenges.purpose`, `pos_offline_challenges.challenge_digest`, `pos_offline_challenges.session_digest`, `pos_offline_challenges.binding`, `pos_offline_challenges.expires_at` and `pos_offline_challenges.consumed_at`. Apply §2.5 to `settings.tenant_id` and `settings.key` for the three targeted offline keys. Check duplicates before indexing. Implement §6 RLS and lifecycle constraints. Apply [data-model.md §2.1](data-model.md#21-pos_offline_devices) to `pos_offline_devices.installation_id` and `pos_offline_devices.storage_gap`. Apply [data-model.md §2.5](data-model.md#25-company-settings) to `tenants.pos_offline_settings_revision`. Cite [data-model.md §1](data-model.md) for `tenants.id`, `branches.activity_id`, `activities.business_type` and `users.id` as the ownership and validation sources.
- [x] T009 Extend `src/lib/billing/__tests__/offline-delete-tenant.pglite.test.ts` per [data-model.md §6](data-model.md#6-tenant-isolation-and-lifecycle). Seed devices, credentials, grants and challenges for both tenants. Extend through T032, T070, T091 and T141 with actions, reviews, events, allocations and real parents. Assert nonzero rows for both tenants in every new table before calling unchanged `cascadeDeleteTenant` for A. Without allocations verify zero A rows, identical B rows and preserved global accounts. With allocation history verify ON DELETE RESTRICT and full rollback for both tenants and global accounts (T141, DT-OFFLINE-CREDIT). Report baseline blockers separately. Never bypass constraints.
- [x] T010 Implement `src/lib/pos/offline/store.ts` (new) and `src/lib/pos/offline/crypto.ts` (new). Apply [data-model.md §§3–4](data-model.md#3-browser-database) to `installation.deviceId`, `installation.counters`, `installation.writerLease`, `authority.tenantId`, `authority.activityId`, `authority.branchId`, `authority.deviceId`, `authority.userId`, `authority.posProfileId`, `authority.wrappedDataKey`, `authority.elapsedCheckpoints` and `snapshots.snapshotId`. Use native versioned `pospay-offline` IndexedDB, non-extractable P-256 keys, AES-256-GCM with fresh nonces and authenticated partition metadata, personal key wrapping, transactional compare-and-write and safe writer ownership. Enforce the encrypted-record budgets and recovery headroom in `research.md` §3. Preserve unresolved records across upgrades and storage pressure. Apply [data-model.md §3](data-model.md#3-browser-database) to `installation.installationId`.

**Checkpoint**: Migration rollback, restricted RLS, populated deletion and encrypted durable storage pass before any register preparation work.

## Phase 3 — US7 · Protect sales from expired or revoked devices (P1)

**Goal**: Enroll and revoke installations, establish a personal credential and issue bounded selling authority only at fresh online company sign-in.

**Independent test**: Enroll two installations. Verify distinct prefixes, reject invalid enrollment and grant proofs, revoke one installation and confirm normal access stops while its historical verification identity survives.

### Tests first

- [x] T011 [P] [US7] Create `src/app/api/__tests__/offline-device.pglite.test.ts` (new). Fail the challenge, enrollment, list and revocation contracts in `contracts/device-and-readiness.md` §§3–5. Cover owner/manager `managePOS`, original branch access, unavailable profiles, key conflicts, challenge reuse, changed versions, repeated requests, unauthorized replacement and retained historical keys. Test transition proof, both branches, unchanged installation, new enrollment, gap refusal, counters and idempotent retry.
- [x] T012 [P] [US7] Create `src/app/api/__tests__/offline-credential.pglite.test.ts` (new) and `src/lib/pos/__tests__/offline-credential.test.ts` (new). Fail registration and online assertion verification for incorrect origin, relying party, challenge, user handle, credential, algorithm, UV, counter and PRF capability. Exercise original-user binding, shared-register isolation, replacement and known valid/invalid ES256 assertions. Compare the restricted local verifier with the server verifier.
- [x] T013 [P] [US7] Create `src/app/api/__tests__/offline-grant.pglite.test.ts` (new). Fail Q5 cases covering fresh sign-in versus JWT refresh or account-only authentication, one-use proof expiry, installation binding, all grant claims, maximum expiry, historical key verification, disabled company user, linked account, membership, device and changed branch access. Verify failure recovery never increases the original expiry.

### Implementation

- [x] T014 [US7] Implement `src/lib/pos/offline/device.ts` (new), `src/lib/validation/schemas/offline-pos.ts` (new), `src/app/api/pos/offline/challenges/route.ts` (new), `src/app/api/pos/offline/devices/route.ts` (new) and `src/app/api/pos/offline/devices/[deviceId]/revoke/route.ts` (new). Use `src/lib/validation/helpers.ts`, `src/lib/db/with-auth-tenant.ts`, `src/lib/branches/scope.ts` and `src/lib/auth/roles.ts`. Implement purpose-bound single-use challenges, installation proof, server-issued immutable prefix, idempotent enrollment, scoped listing and version-checked audited revocation. Enforce same-origin mutations and private no-store responses. Implement `src/app/api/pos/offline/devices/[deviceId]/transition/route.ts` (new) per device §4. Require tenant context before every enrollment and grant lookup. Reserve ordinary challenges for authenticated ceremonies. Validate ownership against `tenants.id`, `branches.activity_id`/`activities.business_type` and `users.id` per [data-model.md §1](data-model.md).
- [x] T015 [US7] After T012, verify compatibility and add the server-only `@simplewebauthn/server` dependency in `package.json` and `package-lock.json`. Implement `src/lib/pos/offline/credential.ts` (new), `src/app/api/pos/offline/credentials/route.ts` (new) and `src/app/api/pos/offline/credentials/[credentialId]/verify/route.ts` (new). Follow `research.md` §5 for ES256 registration, authenticated assertion, user verification, local PRF proof, signed public descriptor, applicable counter rules and replacement requiring original-key access or sealed recovery.
- [x] T016 [US7] Implement `src/lib/pos/offline/grant.ts` (new), `src/app/api/pos/offline/grants/route.ts` (new) and the fresh company authentication boundary in `src/lib/auth/index.ts`, `src/lib/auth/account-auth.ts`, `src/lib/auth/session-manager.ts` and `src/app/c/[slug]/login/page.tsx`. Consume a session-bound proof once within five minutes. Sign the complete `contracts/device-and-readiness.md` §8 ES256 grant, including tenant, activity, branch, device, user, membership, credential, versions, profile, permissions, idle interval and expiry within 86,400 seconds. Enforce AC5, historical key availability and separate signing/recovery keys. Never issue authority through refresh, local unlock or offline renewal. Bind the stable installation ID. Bind the grant to `tenants.id`, the branch's `branches.activity_id`/`activities.business_type` and `users.id` per [data-model.md §1](data-model.md).

**Checkpoint**: Enrollment, personal binding, fresh issuance, revocation and original authority verification work independently of offline selling.

## Phase 4 — US6 · Stop selling when offline authority expires (P1)

**Goal**: Bound offline use to verified authority and protect the screen after inactivity.

**Independent test**: Disconnect a prepared register, expire the ordinary JWT, advance through the final hour and 24-hour boundary, restart and move the clock backward. Verify no additional authority and successful same-user recovery where eligible.

### Tests first

- [x] T017 [P] [US6] Create `src/lib/pos/__tests__/offline-authority.test.ts` (new). Fail the 15-minute online session expiry distinction, earlier grant deadline, 22:59, 23:00, 23:59 and 24:00 boundaries, sleep, restart, backward clock, missing checkpoints, partial uploads and health-only reconnect. Verify uncertainty suspends selling and preserves evidence.
- [x] T018 [P] [US6] Create `src/app/api/__tests__/offline-settings.pglite.test.ts` (new). Fail the five-minute idle default, positive whole minutes, company-only `manageSettings`, stale revision, reason, unauthorized mixed updates, idempotent retry and immutable audit. Verify the three targeted setting keys cannot affect unrelated settings.
- [x] T019 [P] [US6] Create `src/components/pos/__tests__/OfflineLock.test.tsx` (new). Fail cold-start, idle, scope-change and replacement behaviour. Verify only real user activity resets inactivity, decrypted data disappears, repeated assertions fail, another cashier cannot unlock and offline sign-in, switching, password retention and cashier PIN entry are unavailable.

### Implementation

- [x] T020 [US6] Implement `src/lib/pos/offline/authority.ts` (new) and extend `src/lib/pos/offline/store.ts`. Apply [data-model.md §§3 and 5](data-model.md#3-browser-database) to `authority.lockState`, `authority.elapsedCheckpoints` and the signed authority interval. Use the earlier of grant expiry and the last complete authorized selling sync plus 24 hours. Persist monotonic high-water checkpoints, detect sleep and rollback, suspend on uncertainty, show the final-hour warning and preserve expired evidence for recovery.
- [x] T021 [US6] Implement the idle section of `src/app/api/pos/offline/settings/route.ts` (new), `src/lib/validation/schemas/offline-pos.ts` and `src/app/c/[slug]/settings/page.tsx`. Apply [data-model.md §2.5](data-model.md#25-company-settings) to `settings.key` and `settings.value` for `pos_offline_idle_minutes`. Serialize configuration updates, apply effective field permissions, reject stale or mixed unauthorized requests and audit previous/new values through `src/lib/utils/activity-log.ts`. Add paired `messages/ar/settings.json` and `messages/en/settings.json` text. Apply [data-model.md §2.5](data-model.md#25-company-settings) to `tenants.pos_offline_settings_revision`.
- [x] T022 [US6] Implement `src/components/pos/OfflineLock.tsx` (new) with `src/lib/pos/offline/credential.ts`, `src/lib/pos/offline/crypto.ts` and `src/app/c/[slug]/pos/page.tsx`. Verify the signed descriptor and a fresh single-use local challenge expiring after 60 seconds. Validate the original ES256 assertion, derive the wrapping key through PRF and HKDF, unwrap only the original partition and recheck authority. Clear working keys and business state on lock. Provide online recovery without creating a new local session.

**Checkpoint**: The original authorized cashier can resume eligible work. Expired, unreliable or incompatible authority cannot extend selling time.

## Phase 5 — US2 · Know connection and readiness state (P1)

**Goal**: Launch the installed register safely and expose actual hosted-service reachability and preparation state.

**Independent test**: Keep the restaurant network available while the hosted service stops responding. Launch the installed register offline and inspect readiness, status, last sync, remaining authority and the zero-action count before business mutations are enabled.

### Tests first

- [x] T023 [P] [US2] Create `src/lib/pos/__tests__/offline-worker.test.ts` (new) and `src/lib/pos/__tests__/offline-reachability.test.ts` (new). Use Cache Storage, service worker lifecycle, network and clock fakes. Fail verified shell installation, digest/type checks, interrupted update, controlled activation, three-second navigation fallback, uncached health checks, five-second polling and the ten-second loss indication. Assert authenticated HTML, RSC, APIs and unrelated pages never enter the shell cache.
- [x] T024 [P] [US2] Create `src/app/api/__tests__/offline-snapshot.pglite.test.ts` (new), `src/components/pos/__tests__/OfflineStatus.test.tsx` (new) and `e2e/tests/ui-workflows/12-offline-pos.spec.ts` (new). Fail snapshot and readiness contracts §§10–11, incomplete scope, foreign records, expired authority, unsupported storage, missing opening, missing prices, inactive profile, counter gaps, installation administration and all eight status/lock layouts. Cover visible storage gaps, unauthorized decisions, recovery, retirement and readiness restoration. Verify the manager gap list and evidence in both tenants.

### Implementation

- [x] T025 [US2] Implement the dedicated prepared installation in `src/app/pos/register/page.tsx` (new), `src/app/pos/manifest.webmanifest/route.ts` (new), `public/pos-register.html` (new), `scripts/build-offline-pos-shell.mjs` (new), `package.json`, `public/sw.js`, `src/middleware.ts` and `src/app/c/[slug]/login/page.tsx`. Generate a content-digested shell asset manifest containing neutral HTML, scripts, CSS, fonts, translations and document assets. Use `/pos/register` for identity and launch with `/pos/` scope. Preserve `src/app/manifest.ts` and `src/app/api/c/[slug]/manifest.json/route.ts`. Activate only compatible complete versions after safe writer release and successful startup.
- [x] T026 [US2] Implement `src/lib/pos/offline/snapshot.ts` (new), `src/lib/pos/offline/sync.ts` (new), `src/app/api/pos/offline/snapshot/route.ts` (new), `src/app/api/pos/offline/ready/route.ts` (new), `src/components/pos/OfflineStatus.tsx` (new) and `src/components/pos/OfflineDeviceSettings.tsx` (new). Integrate `src/components/pos/RegisterLayout.tsx`, `src/components/pos/POSPaymentModal.tsx`, `src/app/c/[slug]/pos/page.tsx` and `src/app/c/[slug]/settings/page.tsx`. Verify the original opening, profile, warehouse, cashier, permissions, menu, signed prices, taxes, permitted customers, restaurant facts, currency, shell, encrypted storage and counters. Activate complete snapshots atomically. Probe `src/app/api/health/route.ts` without caching. Expose administration, readiness, failure reasons, last sync, remaining time and persistent status. Add paired `messages/ar/pos.json`, `messages/en/pos.json`, `messages/ar/errors.json` and `messages/en/errors.json` text. Implement device §11 in `src/app/api/pos/offline/devices/[deviceId]/resolve-gap/route.ts` (new) and device settings. Persist gaps, audit dispositions and block readiness until reconciliation and fresh preparation. Include authorized branch transition in device settings.

**Checkpoint**: The register launches locked, survives unsupported network conditions and reports honest readiness without accepting offline business actions.

## Phase 6 — Final validation and heavy review

- [ ] T027 Execute `specs/006-offline-pos/quickstart.md` §§1–7, 11, 23 and 26–30 for the implemented device, idle, authorization, isolation and shell paths. Verify physical installed launch, restart, original-user unlock, persistence, clock uncertainty, failed updates and external storage loss on the pilot PC and iPads. Record the eight-layout matrix and workflow discovery through `npx playwright test --list --project=ui-workflows`.
- [ ] T028 Run the lead gates from `docs/pospay/PIPELINE.md` and `specs/006-offline-pos/quickstart.md` §31. Run `npx tsc --noEmit --incremental false -p .`, `npx eslint .`, `npm run validate:migrations` and `npx jest --ci`. Require zero lint errors. Reproduce any load-only failure in isolation and retain both results.
- [ ] T029 Complete `clean-code-guard`, `test-guard`, `docs-guard` and `waleed-security-reviewer` against the 5.6a diff under `.specify/memory/constitution.md` VII and `docs/pospay/PIPELINE.md`. Require independent Codex sol read-only review for MiniMax implementation and a non-MiniMax heavy debate. Resolve findings, rerun T028 and obtain a fresh review of changed work.
- [ ] T030 Prepare the 5.6a PR using `specs/006-offline-pos/quickstart.md` §32 and `drizzle/meta/_journal.json`. Include the `Data change` statement covering new device and authority records, zero counters, targeted settings uniqueness, read-time defaults and absence of historical backfill. Disclose load-only suites and isolated results, physical limitations and the disabled offline mutation boundary. Complete the PM review, CI and merge process.

---

# Slice 5.6b — Durable restaurant orders and synchronization

**PR**: 5.6b · Heavy

**Dependency**: Merged 5.6a.

**Release boundary**: Offline restaurant order entry, parking, ordered replay, conflict resolution and protected recovery are usable. Offline kitchen submissions and settlement remain unavailable.

## Phase 7 — Foundational command identity and review persistence

### Tests first

- [x] T031 [P] Extend `src/lib/db/__tests__/offline-migration.pglite.test.ts` for permanent client order IDs, original line UUIDs, action IDs, idempotency keys, device sequences, immutable digests, review revisions, event ownership, indexes, FK failures, RLS and transaction rollback. Assert historical orders retain null offline identities.
- [x] T032 [P] Extend `src/lib/billing/__tests__/offline-delete-tenant.pglite.test.ts` with actual original commands, confirmed order links, conflicts, quarantined actions, resolved decisions and event histories in both tenants. Fail invalid deletion order, evidence loss and cross-tenant changes. Extend `src/__tests__/branch-scope-ratchet.test.ts` and `src/__tests__/branch-writers-ratchet.test.ts` with focused assertions for the new records and transaction-bound writers.

### Implementation

- [x] T033 Implement `drizzle/NNNN_offline_pos_commands.sql` (new, number assigned by the PM at PR time), `drizzle/meta/_journal.json`, `src/lib/db/schema.ts` and `src/lib/branches/scope-coverage.ts`. Apply [data-model.md §§2.6–2.7](data-model.md#26-restaurant-order-and-line-identity) to `restaurant_orders.client_order_id`, `restaurant_orders.origin_device_id`, `restaurant_order_items.id`, `pos_offline_actions.id`, `pos_offline_actions.tenant_id`, `pos_offline_actions.branch_id`, `pos_offline_actions.device_id`, `pos_offline_actions.grant_id`, `pos_offline_actions.user_id`, `pos_offline_actions.membership_id`, `pos_offline_actions.pos_profile_id`, `pos_offline_actions.pos_opening_entry_id`, `pos_offline_actions.warehouse_id`, `pos_offline_actions.client_order_id`, `pos_offline_actions.restaurant_order_id`, `pos_offline_actions.device_sequence`, `pos_offline_actions.idempotency_key`, `pos_offline_actions.operation`, `pos_offline_actions.origin`, `pos_offline_actions.command_digest`, `pos_offline_actions.request_hash`, `pos_offline_actions.request_body`, `pos_offline_actions.depends_on`, `pos_offline_actions.snapshot_id`, `pos_offline_actions.base_version`, `pos_offline_actions.captured_at`, `pos_offline_actions.received_at`, `pos_offline_actions.confirmed_at`, `pos_offline_actions.state`, `pos_offline_actions.reason_code`, `pos_offline_actions.result` and `pos_offline_actions.updated_at`. Implement permanent uniqueness, scoped relationships and §6 RLS. Add financial, kitchen and allocation-specific fields with their first callers in later slices. Cite [data-model.md §1](data-model.md) ownership fields (`tenants.id`, `users.id`) for replayed actions.
- [x] T034 Complete the same migration and `src/lib/db/schema.ts` for [data-model.md §§2.11–2.12](data-model.md#211-pos_offline_reviews). Apply the canonical definitions to `pos_offline_reviews.id`, `pos_offline_reviews.tenant_id`, `pos_offline_reviews.branch_id`, `pos_offline_reviews.action_id`, `pos_offline_reviews.category`, `pos_offline_reviews.reason_code`, `pos_offline_reviews.state`, `pos_offline_reviews.revision`, `pos_offline_reviews.chain_digest`, `pos_offline_reviews.opened_at`, `pos_offline_reviews.updated_at`, `pos_offline_reviews.confirmed_snapshot`, `pos_offline_reviews.resolved_by`, `pos_offline_reviews.resolved_at`, `pos_offline_reviews.resolution`, `pos_offline_reviews.resolution_reason`, `pos_offline_action_events.id`, `pos_offline_action_events.tenant_id`, `pos_offline_action_events.branch_id`, `pos_offline_action_events.action_id`, `pos_offline_action_events.review_id`, `pos_offline_action_events.event_type`, `pos_offline_action_events.actor_user_id`, `pos_offline_action_events.decision_id`, `pos_offline_action_events.decision_hash`, `pos_offline_action_events.decision_result`, `pos_offline_action_events.review_revision`, `pos_offline_action_events.recorded_at` and `pos_offline_action_events.details`. Preserve append-only history with tenant and owned-child cascades per data model §6.

**Checkpoint**: Permanent identities, review history and populated tenant deletion work before synchronization is enabled.

## Phase 8 — US1 · Keep selling during an outage, order-entry increment (P1)

**Goal**: Create, correct, park and reopen local restaurant bills with their original identity and accepted selling facts.

**Independent test**: Disconnect a prepared register, create all three service types, park the KWD 4.750 dine-in bill, start another order, restart and recover the original bill without creating a generic held sale.

### Tests first

- [x] T035 [P] [US1] Create `src/lib/pos/__tests__/offline-queue.test.ts` (new). Fail acceptance before transaction completion, action and bill write failure, stale writer races, permanent UUID and sequence allocation, missing dependency evidence, replay after restart, scope switching, unsafe age cleanup and sealed-envelope integrity.
- [x] T036 [P] [US1] Create `src/app/api/__tests__/offline-orders.pglite.test.ts` (new). Fail creation with first items, header updates, held-line add/update/remove, stable line UUIDs, confirmed-order identity, exact `expectedUpdatedAt`, original profile and shift validation, inaccessible tables, foreign children and unauthorized previously submitted corrections.
- [x] T037 [P] [US1] Create `src/components/pos/__tests__/OfflineBills.test.tsx` (new) and extend `e2e/tests/ui-workflows/12-offline-pos.spec.ts`. Fail dine-in, takeaway and delivery entry, modifiers, notes, unsent quantity changes, KWD 4.750 → 5.000 → 4.750, deliberate switching, parked-bill recovery, stale table and stock warnings, reload and refusal of unavailable offline operations.

### Implementation

- [x] T038 [US1] Implement `src/lib/pos/offline/queue.ts` (new), `src/lib/pos/offline/store.ts` and `src/lib/pos/offline/crypto.ts`. Apply [data-model.md §§3–5](data-model.md#3-browser-database) to `bills.clientOrderId`, `bills.confirmedVersion`, `bills.localRevision`, `bills.protectedAttempt`, `actions.formatVersion`, `actions.actionId`, `actions.idempotencyKey`, `actions.deviceSequence`, `actions.clientOrderId`, `actions.operation`, `actions.dependsOn`, `actions.snapshotId`, `actions.capturedAt`, `actions.body`, `actions.state` and `actions.recoveryEnvelope`. Prepare cryptography outside short transactions. Commit original scope, bill projection, sequence, dependencies and sealed evidence atomically. Use fresh recovery content keys, RSA-OAEP SHA-256 wrapping and installation signatures.
- [x] T039 [US1] Extend `src/lib/pos/restaurant-bill.ts` (5.0), `src/lib/validation/schemas/restaurant.ts`, `src/lib/validation/schemas/offline-pos.ts`, `src/app/api/restaurant-orders/route.ts`, `src/app/api/restaurant-orders/[id]/route.ts`, `src/app/api/restaurant-orders/[id]/items/route.ts` and `src/app/api/restaurant-orders/[id]/items/[itemId]/route.ts`. Preserve the permanent client ID, exact original or predecessor version, validated final line UUID, accepted modifiers, notes, performers, customer and service type. Retain existing restaurant authorization, table ownership, release and held-portion rules. Require new identity fields only for prepared requests.
- [x] T040 [US1] Integrate `src/app/c/[slug]/pos/page.tsx`, `src/components/pos/RunningBillsModal.tsx` (5.0), `src/components/pos/CartPanel.tsx`, `src/components/pos/ProductGrid.tsx`, `src/components/pos/OrderTypeSelector.tsx`, `src/components/pos/TableSelector.tsx` and `src/components/pos/ModifierPickerModal.tsx`. Hydrate confirmed and local bills, preserve original orders across parking and switching, explain stale menu, stock, table and bill visibility, and refuse unapproved operations before queueing. Update paired `messages/ar/pos.json`, `messages/en/pos.json`, `messages/ar/restaurant.json` and `messages/en/restaurant.json`.

**Checkpoint**: Local order entry is durable before network submission. Failed writes preserve the previous bill.

## Phase 9 — US3 · Sync completed work exactly once, command increment (P1)

**Goal**: Give every enabled prepared online and offline command permanent duplicate protection from its first submission.

**Independent test**: Lose an online creation response, recover the original command after ordinary cleanup and day 30, interrupt replay repeatedly and verify an unrelated bill proceeds while dependent work remains blocked.

### Tests first

- [x] T041 [P] [US3] Create `src/app/api/__tests__/offline-permanent-command.pglite.test.ts` (new). Fail first-online and first-offline creation, header and line command recovery, 100 repeated submissions at immediate, 24-hour, 72-hour and 30-day boundaries, seven-day cleanup, different content under the original action/key, duplicate creation under another key and unauthorized replay. Test ordinary online requests unchanged and refuse incomplete prepared metadata without fallback.
- [x] T042 [P] [US3] Create `src/app/api/__tests__/offline-savepoint.pglite.test.ts` (new). Fail partial business writes, `AbortWrite`, incomplete station 1.10 reservation rollback, discarded deferred effects, durable definitive rejection, interrupted review recording and temporary failure recovery. Verify tenant and branch transaction settings survive savepoint rollback.
- [x] T043 [P] [US3] Create `src/lib/pos/__tests__/offline-sync.test.ts` (new) and `src/app/api/__tests__/offline-sync.pglite.test.ts` (new). Fail bounded batch validation, signed complete-chain manifests, missing prerequisites, committed prefixes, successor boundaries, unknown responses, ordered retry, independent bills, current authorization, outcome pagination and refresh merging. Simulate 20 connection interruptions with fake transport and clocks.
- [x] T044 [P] [US3] Create `src/lib/pos/__tests__/offline-review-concurrency.pg.test.ts` (new). Under K2, reproduce two independent initial submissions reserving the same permanent action. Observe the losing connection block, exercise either winner and interrupt after commit. Require one authoritative business or review outcome.

### Implementation

- [x] T045 [US3] Implement `src/lib/pos/offline/replay.ts` (new) and extend `src/lib/idempotency/server.ts` and `src/lib/effects/scope.ts`. Apply `contracts/queue-and-sync.md` §§1–3 and 7–9. Reserve the permanent identity in one outer tenant transaction, compare canonical immutable digests independently of the station 1.10 fingerprint, recover authorized matching results before stale checks and retain existing `resolveMembership`, `hashRequest` and `runIdempotentWrite` behaviour. Run underlying writes inside a same-connection savepoint. Commit either the successful result or durable review. Discard failed effects and flush successful effects only after outer commit.
- [x] T046 [US3] Implement `src/app/api/pos/offline/sync/route.ts` (new), `src/app/api/pos/offline/actions/route.ts` (new), `src/lib/validation/schemas/offline-pos.ts` and the prepared adapters in `src/app/api/restaurant-orders/route.ts`, `src/app/api/restaurant-orders/[id]/route.ts`, `src/app/api/restaurant-orders/[id]/items/route.ts` and `src/app/api/restaurant-orders/[id]/items/[itemId]/route.ts`. Reuse transaction-bound operations for direct and batch execution. Enforce 50 actions, 2 MiB per request, 256 KiB per action, ordered manifest ancestry, per-action current authority, explicit outcomes, original opening checks and scoped cursor pagination. Apply queue §2 to prepared identities only. Keep ordinary connected clients unchanged. Route closed unpaid chains to review §9.
- [x] T047 [US3] Extend `src/lib/pos/offline/sync.ts`, `src/lib/pos/offline/queue.ts` and `src/lib/pos/offline/snapshot.ts`. Persist before first transmission, freeze each order-chain boundary, preserve original keys, maintain one uploader, recover interrupted uploads as unknown, retry after 1/2/4/8/16/30 seconds with bounded jitter and longer `Retry-After`, and resume on authorized reconnect, launch, focus and manual retry. Block descendants only. Apply complete authorized refresh without replacing unresolved local evidence.
- [ ] T048 [US3] Integrate post-commit delivery and persisted recovery in `server.ts`, `src/lib/websocket/broadcast.ts`, `src/lib/websocket/events.ts`, `src/lib/websocket/server.ts` and `src/hooks/useRealtimeData.ts`. Preserve current membership, branch and operation checks across WebSocket and SSE. Exclude grants, private queue contents, balances and review evidence. Treat notifications as refresh hints. Verify T041–T044 and existing `src/app/api/__tests__/sale-idempotency.pglite.test.ts` and `src/app/api/__tests__/sale-idempotency-rollback.pglite.test.ts`.

**Checkpoint**: Enabled commands recover their original results beyond ordinary idempotency expiry. A rejected command cannot leave partial business effects or bypassed dependencies.

## Phase 10 — US5 · Resolve conflicting bills and prices (P1)

**Goal**: Preserve original prices and evidence while protecting confirmed orders, table claims and unrelated edits.

**Independent test**: Prepare two devices, claim T7 independently, change a price and deactivate an item or modifier. Reconnect both devices and resolve competing changes under original-branch authority.

### Tests first

- [x] T049 [P] [US5] Create `src/app/api/__tests__/offline-pricing.pglite.test.ts` (new). Fail verified KWD 2.500 versus current KWD 2.750 pricing, changed modifier prices, altered or unavailable proofs, inactive items and modifiers, stable quantities, future additions after refresh and complete actor/device/time price audit.
- [x] T050 [P] [US5] Create `src/app/api/__tests__/offline-review.pglite.test.ts` (new). Fail conflicting table claims, stale versions, completed or cancelled bills, customer and table reassociation, stock discrepancies, manager eligibility, reason requirements, revision conflicts, changed decision digests, durable matching decisions and explicit dependency reconsideration. Test keep, approved same-branch transfer and audited cancellation after closure. Cover existing kitchen evidence, duplicate decisions, unauthorized or closed targets and zero financial effects.
- [x] T051 [P] [US5] Create `src/components/pos/__tests__/OfflineReview.test.tsx` (new) and `e2e/tests/ui-workflows/13-offline-pos-recovery.spec.ts` (new). Fail confirmed-versus-local comparison, visible original quantities, authorized decision options and unchanged unrelated confirmed work. Extend `src/lib/pos/__tests__/offline-review-concurrency.pg.test.ts` for two managers deciding the same revision. Reuse `src/lib/pos/__tests__/order-to-kitchen-concurrency.pg.test.ts` (5.0) for T7 unless the table-lock path changes.
- [x] T174 [P] [US5] Create `src/app/api/__tests__/offline-audit.pglite.test.ts` (new). Test reviewed late actions and directly confirmed late actions without cases. Test distinct results, event history, scope before counts, filters, pagination and revoked access.

### Implementation

- [x] T052 [US5] Extend `src/lib/pos/offline/snapshot.ts`, `src/lib/pos/offline/replay.ts`, `src/lib/pos/restaurant-bill.ts` (5.0), `src/lib/pos/profile-rules.ts` and `src/lib/utils/activity-log.ts`. Validate signed historical item, modifier, profile, tax, adjustment and line evidence before current catalogue resolution. Preserve proved ring-time prices, audit captured/current amounts, quantity, cashier, device and timestamps, and hold unverifiable or inactive lines. Use refreshed prices only for future additions.
- [x] T053 [US5] Implement `src/lib/pos/offline/review.ts` (new), `src/app/api/pos/offline/reviews/route.ts` (new), `src/app/api/pos/offline/reviews/[reviewId]/route.ts` (new), `src/app/api/pos/offline/reviews/[reviewId]/resolve/route.ts` (new) and `src/app/api/pos/offline/reviews/[reviewId]/reject/route.ts` (new). Apply `contracts/review-and-recovery.md` §§1–2, 6, 9 and 12. Enforce current `manageSales`, original branch, separate business permissions, stable review locking and decision replay before revision comparison. Retain confirmed table ownership and original evidence. Support valid acceptance, permitted correction and reasoned rejection. Implement §9 unpaid dispositions in 5.6b independently of M1. Preserve original scope, history and delivery obligations.
- [x] T054 [US5] Implement `src/components/pos/OfflineReview.tsx` (new) and integrate `src/components/pos/RunningBillsModal.tsx` (5.0) and `src/app/c/[slug]/pos/page.tsx`. Show confirmed and local versions, changed prices, preserved quantities, stock exceptions, decisions and resulting records. Require reasons and current revisions. Refresh authorized review data on focus and after decisions. Update `messages/ar/sales.json`, `messages/en/sales.json`, `messages/ar/errors.json` and `messages/en/errors.json`. Show unpaid dispositions. After T175 show authorized audit results including actions without reviews.
- [x] T175 [US5] Implement `src/app/api/pos/offline/audit/route.ts` (new) with `src/lib/pos/offline/review.ts` and `src/lib/validation/schemas/offline-pos.ts` per review §15. Query actions with optional reviews. Enforce `manageSales`, original branch, distinct action history, scoped filters, counts and stable cursors. Add money and terminal fields as their slices land. Verify T174.

**Checkpoint**: A competing bill cannot silently overwrite confirmed work. Every accepted decision retains its original evidence and reviewer.

## Phase 11 — US7 · Quarantine and authorized recovery (P1)

**Goal**: Preserve protected work through expiry, revocation, deactivation and company changes.

**Independent test**: Revoke an installation or cashier during an outage, interrupt protected transfer, restart and sign into another company. Confirm no previous-company access or upload, then recover through authorized original-scope review.

### Tests first

- [x] T055 [P] [US7] Create `src/app/api/__tests__/offline-quarantine.pglite.test.ts` (new). Fail sealed intake with invalid provenance, wrong routing, altered content, revoked device, deactivated user or linked account, removed membership, changed branch and repeated transfers. Verify write-only intake, durable opaque receipts, no restored login, no ordinary sale and no business disclosure. Test revoked sessionless challenge issuance, expiry, reuse, swapped scope, key, purpose and digest, denied ordinary use and tenant context before every lookup. Add cold-start recovery: revocation before first upload on a locked installation; the complete chain (actions, manifest revisions, kitchen handoff revisions) uploads from the sealed recovery log ([data-model.md](data-model.md) frozen handoff, recoverability without unlock).
- [x] T056 [P] [US7] Create `src/app/api/__tests__/offline-reauthorization.pglite.test.ts` (new). Fail expiry-only release without fresh original-user authentication, matching device and membership, complete snapshot and unchanged business prerequisites. Test manager-only review for revocation, incompatible scope and changed membership, original decision replay and signed final acknowledgements.
- [x] T057 [P] [US7] Create `src/lib/pos/__tests__/offline-partition-recovery.test.ts` (new) and extend `e2e/tests/ui-workflows/13-offline-pos-recovery.spec.ts`. Fail interrupted intake, reset before final disposition, scope switching during queued upload, expired session, sign-out, revoked-device restart and company B attempting to display, upload, relabel, decrypt or erase company A evidence.

### Implementation

- [x] T058 [US7] Implement `src/app/api/pos/offline/quarantine/route.ts` (new) and `src/app/api/pos/offline/quarantine/status/route.ts` (new) with `src/lib/pos/offline/crypto.ts`, `src/lib/pos/offline/replay.ts`, `src/lib/db/system-tenant.ts` and `src/lib/db/tenant-context.ts`. Follow `contracts/review-and-recovery.md` §§4 and 14. Authenticate historical sealed evidence before deriving the tenant. Use narrowly scoped recovery transactions, bounded/rate-limited intake, original identities, opaque signed receipts and signed final disposition without exposing tenant data or enabling sales. Add `src/app/api/pos/offline/quarantine/challenges/route.ts` (new) and extend T014 device logic. Implement device §3 recovery challenges for upload and acknowledgement only. Verify signed grant routing before tenant reads. Open the approved tenant transaction before loading enrollment or grant. Bind the original branch and installation. Consume once within 60 seconds. Accept the sealed recovery log as the transferable chain source for installations that never synchronized.
- [x] T059 [US7] Implement `src/app/api/pos/offline/reauthorize/route.ts` (new), `src/app/api/pos/offline/reviews/[reviewId]/approve/route.ts` (new), `src/lib/pos/offline/authority.ts` and `src/lib/pos/offline/review.ts`. Release eligible expiry-only work under a recorded fresh original-user authorization. Keep inactive users, revoked devices and incompatible scope in quarantine. Authenticate the `manageSales` reviewer independently of the historical cashier. Preserve the original grant, command digest, membership and business identity without impersonation.
- [x] T060 [US7] Integrate protected transfer, partition locking, scope-change cancellation and controlled clearing in `src/lib/pos/offline/store.ts`, `src/lib/pos/offline/sync.ts`, `src/components/pos/OfflineLock.tsx`, `src/components/pos/OfflineDeviceSettings.tsx` and `src/app/c/[slug]/pos/page.tsx`. Reject cross-company uploads even from a previously scheduled uploader. Retain failed uploads and warn against clearing storage. Require every receipt, final decision, verified signed acknowledgement, applicable zero exposure and authorized manager confirmation before controlled reset. Use sealed routing proof and fresh purpose-specific challenges on every recovery attempt.

**Checkpoint**: Revoked or expired authority cannot post ordinary work. Protected recovery survives interruptions and a new company session cannot upload the previous company's queue.

## Phase 12 — US2 · Show unresolved work accurately (P1)

**Goal**: Make the saved, syncing, confirmed and unresolved states visible throughout the POS.

**Independent test**: Save three actions, reload offline, then send five actions with four successes and one rejection. Confirm exactly one unresolved action with the correct bill, reason and permitted next step.

### Tests first

- [x] T061 [P] [US2] Create `src/components/pos/__tests__/OfflineQueue.test.tsx` (new). Fail distinct counts across queued, uploading, unknown, blocked, rejected, conflicting and accessible quarantined actions. Test repeated notifications, retry deduplication, missing outcomes, last sync, reason, recovery permissions and refresh failure.
- [x] T062 [P] [US2] Extend `e2e/tests/ui-workflows/12-offline-pos.spec.ts` and `src/components/pos/__tests__/OfflineStatus.test.tsx`. Fail ten-second hosted loss detection with a working LAN, persistent phone Products/Cart status, modal visibility, exact counts after every transition, manual retry and all eight responsive combinations.

### Implementation

- [x] T063 [US2] Implement `src/components/pos/OfflineQueue.tsx` (new) and extend `src/lib/pos/offline/queue.ts`, `src/lib/pos/offline/sync.ts` and `src/components/pos/OfflineStatus.tsx`. Derive counts from distinct accessible non-final action IDs. Preserve unknown results and blocked dependencies. Show affected bills, capture times, action reasons and permitted retries. Report synchronized only after final authorized outcomes and successful required refresh.
- [x] T064 [US2] Integrate status and queue access into `src/components/pos/RegisterLayout.tsx`, `src/components/pos/CartPanel.tsx`, `src/components/pos/POSPaymentModal.tsx`, `src/components/pos/RunningBillsModal.tsx` (5.0) and `src/app/c/[slug]/pos/page.tsx`. Preserve visibility through overlays, tabs and offline explanations. Complete paired `messages/ar/pos.json`, `messages/en/pos.json`, `messages/ar/posCheckout.json` and `messages/en/posCheckout.json` translations.

**Checkpoint**: The displayed count matches durable outstanding work, including unresolved failures after a successful connection.

## Phase 13 — Final validation and heavy review

- [ ] T065 Execute `specs/006-offline-pos/quickstart.md` §§8–14, 18–19, 22–23 and 26–30 for enabled order, queue, conflict and recovery paths. Run the permanent-reservation and manager-decision K2 races, verify 30-day recovery, 20 interruptions, protected intake and eight-layout checks. Confirm both workflows through `npx playwright test --list --project=ui-workflows`. Keep financial and kitchen acceptance open for their owning slices.
- [x] T066 Run `npx tsc --noEmit --incremental false -p .`, `npx eslint .`, `npm run validate:migrations` and `npx jest --ci` against the 5.6b revision per `specs/006-offline-pos/quickstart.md` §31. Require zero lint errors and verify load-only failures separately.
- [ ] T067 Complete `clean-code-guard`, `test-guard`, `docs-guard` and `waleed-security-reviewer` under `.specify/memory/constitution.md` VII and `docs/pospay/PIPELINE.md`. Obtain Codex sol read-only review for MiniMax implementation and a non-MiniMax heavy debate. Resolve findings and repeat T066 before final review.
- [ ] T068 Prepare the 5.6b PR against `specs/006-offline-pos/quickstart.md` §32 and `drizzle/meta/_journal.json`. State `Data change` for nullable restaurant identities, permanent commands, reviews and append-only events with no historical identity backfill. Disclose load-only suites, isolated outcomes, K2 lock evidence, browser results and disabled operations. Complete PM review, CI and merge.

---

# Slice 5.6c — Offline kitchen handoff and recovery

**PR**: 5.6c · Heavy

**Dependency**: Merged 5.6b.

**Release boundary**: Explicit offline kitchen submissions support safe presentation, recorded handoff and recovery. Offline settlement remains unavailable.

## Phase 14 — Foundational kitchen persistence

### Tests first

- [x] T069 [P] Extend `src/lib/db/__tests__/offline-migration.pglite.test.ts` for stable batch ownership, action links, handoff actor references, legal revisions and dispositions, historical nulls, default delivery flag, scoped indexes, RLS and complete migration rollback.
- [x] T070 [P] Extend `src/lib/billing/__tests__/offline-delete-tenant.pglite.test.ts` with actual batches, submitted quantities, handoff actors, revision events, withdrawals, unresolved delivery and authorized disposition in both tenants. Verify deletion after disposition and preservation of B's kitchen evidence.

### Implementation

- [x] T071 Implement `drizzle/NNNN_offline_pos_kitchen.sql` (new, number assigned by the PM at PR time), `drizzle/meta/_journal.json` and `src/lib/db/schema.ts`. Apply [data-model.md §§2.7–2.8](data-model.md#28-kitchen-handoff) to `pos_offline_actions.kitchen_order_id`, `kitchen_orders.id`, `kitchen_orders.batch_no`, `kitchen_orders.offline_submitted_at`, `kitchen_orders.offline_handoff`, `kitchen_orders.offline_handoff_revision`, `kitchen_orders.offline_handoff_digest`, `kitchen_orders.offline_handoff_at`, `kitchen_orders.offline_handoff_by`, `kitchen_orders.offline_delivery_required`, `kitchen_orders.left_screen_at` and `kitchen_order_items.submitted_quantity`. Preserve historical preparation and departure. Apply §6 scoped references and existing kitchen RLS. Apply [data-model.md §2.8](data-model.md#28-kitchen-handoff) to `kitchen_orders.created_at` and `kitchen_orders.updated_at`.
- [x] T072 Integrate kitchen scope in `src/lib/branches/scope-coverage.ts`. Verify tenant-qualified deferred references, cascades and original actor attribution with T069–T070.

**Checkpoint**: Kitchen delivery obligations can survive departure and authorized lifecycle deletion remains possible.

## Phase 15 — US4 · Get kitchen work through an outage (P1)

**Goal**: Make each saved submission identifiable and record what actually reached the kitchen without repeating an original instruction.

**Independent test**: Disconnect the register and kitchen screen. Send two batches, hand over one and mark the other uncertain. Restart, reconnect and verify the original batches, quantities, history and required actions.

### Tests first

- [x] T073 [P] [US4] Create `src/lib/pos/__tests__/offline-handoff.test.ts` (new). Fail atomic submitted counters, empty sends, additional quantities, stable UUIDs, increasing disposition revisions, immutable submission bodies, freeze-before-replay, changed history digests, interrupted split uploads and prohibition of a second uncertain original.
- [x] T074 [P] [US4] Create `src/app/api/__tests__/offline-kitchen.pglite.test.ts` (new). Fail explicit prepared online and offline sends, replay after cleanup, parent-locked numbering, preserved submission time, original and surviving quantities, modifiers, notes, withdrawal relationships, payment-independent handoff and unauthorized branch access. Test all unpaid dispositions with offline kitchen history and no duplicate instructions.
- [x] T075 [P] [US4] Create `src/app/api/__tests__/offline-delivery.pglite.test.ts` (new). Fail recovery for `unspecified`, `handed`, `not_handed`, `uncertain` and `resolved`, missing frozen evidence, delayed KDS reconnect, departure, completed preparation, cancellation, withdrawal, quarantined orders and explicit delivery acknowledgement.
- [x] T076 [P] [US4] Create `src/components/pos/__tests__/OfflineTicket.test.tsx` (new) and `src/lib/pos/__tests__/offline-documents.test.ts` (new). Fail escaped Arabic/English ticket facts, omitted private and financial details, cancelled or failed browser printing, user-confirmed handoff, copy markers, unsupported iPad printing and persistent status.

### Implementation

- [x] T077 [US4] Extend `src/lib/pos/offline/queue.ts`, `src/lib/pos/offline/store.ts` and `src/lib/pos/offline/sync.ts`. Apply [data-model.md §§2.8, 4 and 5](data-model.md#28-kitchen-handoff) to `kitchen_orders.offline_handoff_revision`, `kitchen_orders.offline_handoff_digest` and `kitchen_orders.offline_delivery_required`. Store batch UUID, original quantities, instructions, counters and initial disposition atomically. Freeze the latest signed disposition and complete history before first upload. Preserve retries and later corrections as distinct revisions. Prevent original reissue while uncertain or in flight.
- [x] T078 [US4] Integrate `kitchen.send` and `kitchen.handoff` into `src/lib/pos/restaurant-kitchen.ts` (5.0), `src/lib/pos/offline/replay.ts`, `src/lib/validation/schemas/offline-pos.ts` and `src/app/api/restaurant-orders/[id]/send/route.ts` (5.0). Use the original batch UUID, parent lock and existing submitted-portion logic. Validate frozen evidence before preparation release. Preserve timestamps and handoff history without advancing preparation or service status. Apply [data-model.md §2.8](data-model.md#28-kitchen-handoff) to `kitchen_orders.created_at` and `kitchen_orders.updated_at`. Preserve server timestamps and ordinary connected sends.
- [x] T079 [US4] Extend `src/app/api/kitchen-orders/route.ts`, `src/app/api/kitchen-orders/[id]/route.ts`, `src/lib/validation/schemas/restaurant.ts`, `src/lib/pos/restaurant-kitchen.ts` (5.0) and `src/lib/pos/offline/review.ts`. Implement `offlineDeliveryRequired=true` and authorized delivery disposition. Keep obligations discoverable independently of `left_screen_at`, preserve withdrawn portions and rejected-order evidence, suppress previously handed originals and require verification of uncertain handoffs. Extend the 5.6b unpaid disposition to offline batches.
- [x] T080 [US4] Implement `src/lib/pos/offline/documents.ts` (new) and `src/components/pos/OfflineTicket.tsx` (new). Integrate `src/hooks/usePrint.ts`, `src/app/c/[slug]/pos/page.tsx` and `src/components/pos/CartPanel.tsx`. Render escaped frozen ticket facts with cached fonts. Offer cashier PC browser printing and iPad screen presentation. Distinguish local save, actual handoff, uncertainty and server confirmation. Require explicit disposition and translated copies. Update `messages/ar/print.json`, `messages/en/print.json`, `messages/ar/restaurant.json` and `messages/en/restaurant.json`.

**Checkpoint**: Replaying a handed batch neither instructs preparation again nor marks the food prepared. A missing delivery remains visible.

## Phase 16 — US3 · Recover kitchen work exactly once (P1)

**Goal**: Deliver persisted kitchen results across disconnects, missed notifications, lost responses and delayed kitchen startup.

**Independent test**: Commit submissions while the kitchen remains disconnected. Lose the first response, repeat the original requests and reconnect the kitchen after departure. Verify one batch and one traceable disposition per submission.

### Tests first

- [x] T081 [P] [US3] Extend `src/app/api/__tests__/offline-permanent-command.pglite.test.ts` and `src/app/api/__tests__/offline-savepoint.pglite.test.ts` for first-online kitchen commit, lost response, day-30 recovery, rollback after a partial allocation, duplicate notification suppression, incomplete frozen evidence and current kitchen delivery authorization.
- [x] T082 [P] [US3] Extend `e2e/tests/ui-workflows/13-offline-pos-recovery.spec.ts` and `src/lib/pos/__tests__/offline-sync.test.ts` for delayed kitchen reconnect, missing notifications, duplicate events, split evidence, additional batches, cancelled printing, departed preparation, explicit recovery and quarantined history. Establish the explicit-send portion of the 30-batch SC-007 sample.

### Implementation

- [x] T083 [US3] Extend `src/lib/pos/offline/replay.ts`, `src/lib/pos/offline/sync.ts`, `src/lib/effects/scope.ts`, `src/lib/websocket/broadcast.ts`, `src/lib/websocket/events.ts`, `src/lib/websocket/server.ts`, `server.ts` and `src/hooks/useRealtimeData.ts`. Preserve 5.0's scoped batch envelope and post-commit delivery. Recover matching committed results before stale checks, retain frozen dependencies and use persisted reads after missing or duplicated WebSocket/SSE notifications.
- [x] T084 [US3] Extend `src/app/c/[slug]/restaurant/kitchen/page.tsx`, `src/components/pos/OfflineReview.tsx`, `src/lib/pos/offline/documents.ts` and paired `messages/ar/restaurant.json` and `messages/en/restaurant.json`. Separate recovered history, actionable preparation and outstanding departed delivery. Preserve original batch identity and disposition history, avoid reopening terminal work and permit authorized confirmed-ticket printing on the kitchen PC.

**Checkpoint**: The kitchen can recover all eligible submitted batches without depending on an active POS connection or a particular notification.

## Phase 17 — Final validation and heavy review

- [ ] T085 Execute `specs/006-offline-pos/quickstart.md` §§9–10, 13–14, 17–18, 22–24 and 26–30 for explicit kitchen work. Verify browser printing in Arabic and English on the cashier PC and kitchen PC, cancellation and failure handling, iPad screen recovery, delayed KDS launch and the eight-layout matrix. Confirm discovery using `npx playwright test --list --project=ui-workflows`. Retain the automatic settlement cases for 5.7a.
- [ ] T086 Run `npx tsc --noEmit --incremental false -p .`, `npx eslint .`, `npm run validate:migrations` and `npx jest --ci` per `specs/006-offline-pos/quickstart.md` §31. Require zero lint errors and record isolated reruns for load-only failures.
- [ ] T087 Complete `clean-code-guard`, `test-guard`, `docs-guard` and `waleed-security-reviewer` under `.specify/memory/constitution.md` VII and `docs/pospay/PIPELINE.md`. Obtain independent Codex sol read-only review for MiniMax implementation and a non-MiniMax heavy debate. Resolve findings and repeat T086.
- [ ] T088 Prepare the 5.6c PR using `specs/006-offline-pos/quickstart.md` §32 and `drizzle/meta/_journal.json`. State `Data change` for nullable handoff evidence, original batch references and the historical false delivery default. Disclose load-only suites and isolated results, device printing evidence, outstanding automatic-batch validation and review outcomes. Complete PM review, CI and merge.

---

# Slice 5.7a — Offline cash, receipts and late-sale reconciliation

**PR**: 5.7a · Heavy

**Dependencies**: Merged 5.6c, verified payments prerequisites and shared `src/lib/accounting/post-if-enabled.ts` on `main`.

**Release boundary**: Offline cash becomes available only with durable payment protection, atomic kitchen submission, original receipt recovery, drawer accounting and complete manager reconciliation. Credit and electronic attempts remain unavailable.

## Phase 18 — Foundational cash persistence and accounting prerequisite

- [x] T089 Verify the merged `src/lib/accounting/post-if-enabled.ts` contract, `PostingRequiredError`, `src/lib/accounting/auto-post.ts`, `src/lib/accounting/gl.ts`, `src/lib/pos/open-shift.ts`, `src/lib/pos/shift-drawer-cash.ts`, `src/lib/sales/tenders.ts` and both 5.0 financial writers against `specs/006-offline-pos/quickstart.md` §2. Confirm F3, stock/GL parity, accepted-price handling, tender references and linked-tip recovery. Stop 5.7a if the shared helper is absent.

### Tests first

- [x] T090 [P] Extend `src/lib/db/__tests__/offline-migration.pglite.test.ts` for receipt association, protected payment pointer, action money, review exposure and typed late-sale event constraints. Fail receipt reuse, wrong parent, duplicate approval, invalid cash components, inconsistent posting evidence, historical backfill and incomplete rollback.
- [x] T091 [P] Extend `src/lib/billing/__tests__/offline-delete-tenant.pglite.test.ts` with protected attempts, completed sales, payments, original receipt numbers, manager dispositions, submitted closing evidence and approved late events. Verify authorized resolution, tenant cascades and that B's sales, closure, receipts and GL evidence remain unchanged.

### Implementation

- [x] T092 Implement `drizzle/NNNN_offline_pos_cash.sql` (new, number assigned by the PM at PR time), `drizzle/meta/_journal.json` and `src/lib/db/schema.ts`. Apply [data-model.md §§2.6–2.7, 2.10–2.11](data-model.md#210-receipt-association) to `restaurant_orders.pending_offline_action_id`, `sales.offline_receipt_no`, `sales.invoice_no`, `pos_offline_actions.sale_id`, `pos_offline_actions.offline_receipt_no`, `pos_offline_actions.currency`, `pos_offline_actions.amount`, `pos_offline_actions.cash_retained`, `pos_offline_reviews.original_amount`, `pos_offline_reviews.unresolved_amount`, `pos_offline_reviews.currency`, `pos_offline_reviews.result_sale_id` and `pos_offline_reviews.reconciliation_reference`. Enforce tenant-qualified ownership, permanent receipt uniqueness, scale-3 money and the protected original order association.
- [x] T093 Complete the same migration and `src/lib/db/schema.ts` using [data-model.md §2.12](data-model.md#212-pos_offline_action_events) for `pos_offline_action_events.opening_entry_id`, `pos_offline_action_events.closing_entry_id`, `pos_offline_action_events.sale_id`, `pos_offline_action_events.currency`, `pos_offline_action_events.sale_amount`, `pos_offline_action_events.cash_retained`, `pos_offline_action_events.cash_already_counted`, `pos_offline_action_events.cash_received_separately`, `pos_offline_action_events.auto_post_sales` and `pos_offline_action_events.adjustment_voucher_id`. Enforce one accepted reconciliation per sale and unique adjustment identity. Verify §6 cascades and deferred financial references. Verify T090–T091.

**Checkpoint**: Receipt identity, financial review and late-event persistence are available without changing existing sale or closure history.

## Phase 19 — US3 · Recover checkout and linked completion exactly once (P1)

**Goal**: Preserve the original checkout across online response loss, prolonged outages and interrupted completion.

**Independent test**: Submit a prepared restaurant checkout online, lose the accepted response and disconnect. Recover the same sale and linked completion after ordinary expiry and verify no second financial or kitchen effect.

### Tests first

- [x] T094 [P] [US3] Extend `src/lib/pos/__tests__/checkout-intent.test.ts` and create `src/lib/pos/__tests__/offline-checkout.test.ts` (new). Fail loss of original method, endpoint, body, start time, key, `checkoutId`, restaurant identity or attempt beyond 24 hours. Cover legacy missing method, import before expiry removal, changed cart, absent sale ID, unreadable response and unauthorized replacement payment.
- [x] T095 [P] [US3] Create `src/app/api/__tests__/offline-settlement.pglite.test.ts` (new). Fail matching first-online sale recovery after cleanup, original `sale.create` fingerprint with `normalizePerformers`, changed bodies, day-30 replay, linked completion versioning, competing settlement, repeated completion, lost response and preservation of tip, invoice, inventory, payment, ledger and recipe effects. Test interrupted cash registration, duplicate receipt, missing parent and both connected writers.
- [x] T096 [P] [US3] Create `src/lib/pos/__tests__/offline-settlement-concurrency.pg.test.ts` (new). Under K2, reproduce two installations settling one restaurant bill and financial replay racing shift closure. Exercise both winners, actual blocking and lost responses after commit. Require one sale or an explicit unresolved competing-money case and either ordinary closure accounting or late review. Race interrupted cash registration against both settlement writers.

### Implementation

- [x] T097 [US3] Extend `src/lib/pos/checkout-intent.ts`, `src/lib/pos/offline/queue.ts`, `src/lib/pos/offline/store.ts` and `src/app/c/[slug]/pos/page.tsx`. Import surviving legacy attempts before `getPendingAttempt` can remove them. Persist the original prepared command before `submitCheckout`. Preserve `resolveSubmitAttempt`, `resendPendingAttempt`, default legacy POST, `attemptMatchesCheckout` and the original normalized body. Route unprovable outcomes to review without creating another payment.
- [x] T098 [US3] Integrate the permanent transaction boundary in `src/app/api/sales/route.ts`, `src/app/api/restaurant-orders/[id]/route.ts`, `src/lib/pos/offline/replay.ts`, `src/lib/idempotency/server.ts` and `src/lib/sales/performers.ts`. Retain station 1.10 request fingerprints and current authorized replay, lock the original opening before the restaurant parent, recover matching accepted sales and protect both settlement writers against competing collection. Apply queue §2 without changing ordinary request requirements. Check interrupted cash protection in both writers.
- [x] T099 [US3] Replace prepared-register fire-and-forget completion in `runPostSaleSteps` and `handleSaleSuccess` in `src/app/c/[slug]/pos/page.tsx`. Extend `src/lib/pos/offline/sync.ts`, `src/lib/pos/offline/queue.ts`, `src/app/api/restaurant-orders/[id]/route.ts` and `src/components/pos/PendingAttemptDialog.tsx`. Persist payment confirmation and one stable `order.complete` in the same local transaction. Use verified `saleId`, `skipSaleCreation` and original confirmed `expectedUpdatedAt`. Keep the paid bill protected until completion recovers.

**Checkpoint**: A lost response cannot become another offline collection, invoice, completion or original print.

## Phase 20 — US1 · Complete cash sales and issue receipts (P1, MVP)

**Goal**: Accept exact cash against the original open shift, preserve collected money through interruption and issue a durable offline receipt.

**Independent test**: Disconnect, park and reopen the KWD 4.750 bill. Accept KWD 5.000, verify KWD 0.250 change, restart, print a copy and reconnect. Confirm one sale, permanent invoice association and exactly KWD 4.750 retained once.

### Tests first

- [x] T100 [P] [US1] Create `src/lib/pos/__tests__/offline-money.test.ts` (new) and `src/app/api/__tests__/offline-money.pglite.test.ts` (new). Reproduce incorrect rounding, changed line ordering and catalogue repricing. Test all six GCC currencies, equal-price mixed-tax lines, reversed insertion order, one-minor-unit discount, modifier totals, inclusive/exclusive/mixed taxes, exemptions, tip policy, tender and change. Reject each independently altered submitted amount without partial effects.
- [x] T101 [P] [US1] Create `src/lib/pos/__tests__/offline-cash.test.ts` (new). Fail durable preparation, physical collection confirmation, double taps, concurrent tabs, uncertain handoff, quota, encryption, receipt-sequence, bill, automatic-batch and final commit failures. Assert no collection instruction before preparation and no second collection after possible receipt of money.
- [x] T102 [P] [US1] Create `src/app/api/__tests__/offline-receipt.pglite.test.ts` (new) and extend `src/lib/pos/__tests__/offline-documents.test.ts`. Fail permanent references, tenant-qualified sale lookup, escaped searches, scoped counts, inaccessible detail, identical reference text in separate tenants, replacement prefixes, copies and original presentation ownership. Include 100 originals and 30 reprints.
- [x] T103 [P] [US1] Extend `e2e/tests/ui-workflows/12-offline-pos.spec.ts` and `src/app/c/[slug]/pos/__tests__/receipt-i18n.test.tsx`. Add the failing scripted two-hour outage with two installations, 40 eligible cash orders, three service types, parked bills, change, automatic batches, independent financial records and stable-reconnect timing. Fail the 50 interrupted payment cases, printable frozen receipt, translated copies, reload and exact waiting count.

### Implementation

- [x] T104 [US1] Implement the exact restaurant adapter in `src/lib/validation/schemas/offline-pos.ts`, `src/lib/validation/schemas/sales.ts`, `src/lib/pos/restaurant-bill.ts` (5.0), `src/lib/pos/profile-rules.ts` and `src/lib/pos/offline/replay.ts`. Use `src/lib/money/currencies.ts`, `src/lib/money/index.ts`, `src/lib/utils/tax-template.ts` and `src/lib/utils/tax-recalculate.ts`. Validate exact decimal text before numeric coercion. Recompute accepted lines, modifier prices, discount, taxes, existing adjustments, tender, received amount and change on the server. Use bigint minor units, scale-3 storage, half-up per line, three digits for KWD/BHD/OMR and two for SAR/AED/QAR. Sort by original line UUID before `allocateDiscount`. Reject any mismatch.
- [x] T105 [US1] Implement protected cash preparation and confirmation in `src/lib/pos/offline/queue.ts`, `src/lib/pos/offline/store.ts`, `src/lib/pos/offline/authority.ts` and `src/components/pos/POSPaymentModal.tsx`. Apply [data-model.md §§3–5](data-model.md#3-browser-database) to `installation.counters`, `bills.protectedAttempt`, `actions.state`, `receipts.receiptReference` and `receipts.printOwnership`. Reserve the action, original opening, exact amount, receipt sequence and automatic kitchen facts before asking for cash. Commit confirmed payment, sale protection, batch, receipt and sealed evidence atomically. Preserve `prepared_uncertain` after interruption.
- [x] T106 [US1] Integrate the transaction-bound cash writer in `src/app/api/sales/route.ts`, `src/lib/pos/offline/replay.ts`, `src/lib/pos/open-shift.ts`, `src/lib/sales/tenders.ts` and `src/lib/db/document-number.ts`. Require `createSales`, restaurant authority, original cashier/profile/warehouse and original `posOpeningEntryId`. Preserve `checkOpenShiftForCash` and `planTenders`. Record the tendered, applied, change and retained amounts exactly. Allocate `nextCounterNumber(tx, tenantId, 'INV')` only for a new accepted sale. Commit the sale, offline reference, effects and original action result together.
- [x] T107 [US1] Extend `src/lib/pos/offline/documents.ts`, `src/app/c/[slug]/pos/page.tsx`, `src/hooks/usePrint.ts`, `src/app/api/sales/route.ts`, `src/app/api/sales/[id]/route.ts` and `src/app/c/[slug]/sales/page.tsx`. Apply [data-model.md §2.10](data-model.md#210-receipt-association) to `sales.offline_receipt_no`, `sales.invoice_no` and `pos_offline_actions.sale_id`. Generate `OFF-<device-prefix>-<padded-sequence>` with installation-wide counters. Preserve frozen receipt facts, translated offline/copy markers and original presentation ownership. Search both references with explicit tenant and branch conditions before counts and pagination. Qualify all touched relationships. Update paired `messages/ar/print.json`, `messages/en/print.json`, `messages/ar/sales.json` and `messages/en/sales.json`.

**Checkpoint**: Cash settlement and receipt presentation survive reload and retry. The MVP still requires the following kitchen, financial recovery and drawer phases before release.

## Phase 21 — US4 · Preserve automatic settlement batches (P1)

**Goal**: Make settlement and required kitchen submission one recoverable operation.

**Independent test**: Pay a bill with unsent quantities. Force a local or server submission failure, then a financial failure after submission. Verify the unpaid bill remains recoverable and successful retry creates exactly one batch.

### Tests first

- [x] T108 [P] [US4] Extend `src/lib/pos/__tests__/offline-cash.test.ts` and `src/lib/pos/__tests__/offline-handoff.test.ts` for reserved automatic batch identity, failed preparation, failed final storage, frozen automatic dispositions and uncertain physical collection. Assert no premature paid state or submitted quantity.
- [x] T109 [P] [US4] Extend `src/app/api/__tests__/offline-kitchen.pglite.test.ts`, `src/app/api/__tests__/offline-delivery.pglite.test.ts` and `e2e/tests/ui-workflows/13-offline-pos-recovery.spec.ts` for automatic submission rollback in both directions, departure of earlier dine-in batches, retained settlement work, takeaway and delivery visibility, delayed reconnect and the complete 30-batch SC-007 sample.

### Implementation

- [x] T110 [US4] Integrate automatic batch reservation and frozen handoff in `src/lib/pos/offline/queue.ts`, `src/lib/pos/offline/sync.ts`, `src/components/pos/OfflineTicket.tsx` and `src/components/pos/POSPaymentModal.tsx`. Preserve the original required submission with settlement, reuse its UUID and keep the previous unpaid bill intact on failed preparation.
- [x] T111 [US4] Integrate `src/lib/pos/restaurant-kitchen.ts` (5.0), `src/lib/pos/offline/replay.ts`, `src/app/api/sales/route.ts` and `src/app/api/restaurant-orders/[id]/route.ts` inside the financial transaction. Validate outstanding quantities and frozen evidence before shared submission. Roll back partial financial or kitchen changes together. Preserve 5.0 preparation, departure, terminal and withdrawal rules plus independent unresolved delivery obligations.

**Checkpoint**: Cash settlement cannot omit required kitchen work or create a duplicate original instruction.

## Phase 22 — US8 · Restrict offline payments to supported operations (P1)

**Goal**: Make the cash-only release boundary explicit and prevent unsupported operations from becoming deferred financial actions.

**Independent test**: Disconnect the register and attempt all available tender, refund, void, shift and report entry points, including keyboard actions. Verify only eligible cash can complete during 5.7a.

### Tests first

- [x] T112 [P] [US8] Create `src/components/pos/__tests__/OfflinePayment.test.tsx` (new). Fail unsupported tender selection, mixed payments, credit and electronic attempts before 5.7b, advances, gift cards, loyalty, refunds, post-payment voids, offline shift changes, reporting and unavailable approval actions. Exercise menus, keyboard shortcuts and payment overlays.
- [x] T113 [P] [US8] Extend `src/app/api/__tests__/offline-settlement.pglite.test.ts` and `src/lib/pos/__tests__/offline-authority.test.ts` for unsupported commands, disabled payment profiles, unauthorized actions, original opening mismatches, renewed permissions attempted offline and zero deferred financial writes.

### Implementation

- [x] T114 [US8] Enforce the enabled command and tender allowlist in `src/lib/pos/offline/authority.ts`, `src/lib/pos/offline/queue.ts`, `src/lib/validation/schemas/offline-pos.ts` and `src/lib/pos/offline/replay.ts`. Require current eligible cash authority, one permitted tender and the original opening. Reject unsupported requests before durable acceptance or financial processing.
- [x] T115 [US8] Integrate translated restrictions into `src/app/c/[slug]/pos/page.tsx`, `src/components/pos/RegisterLayout.tsx`, `src/components/pos/POSPaymentModal.tsx`, `src/components/pos/ShiftOpenModal.tsx`, `src/components/pos/ShiftCloseModal.tsx` and `src/components/pos/ReturnLookupModal.tsx`. Preserve the status and waiting count across all payment views. Update `messages/ar/posCheckout.json`, `messages/en/posCheckout.json`, `messages/ar/pos.json` and `messages/en/pos.json`.

**Checkpoint**: Refused operations create no queued command or financial effect.

## Phase 23 — US5 · Resolve competing payments and stock exceptions (P1)

**Goal**: Recover the original settlement while preserving every additional collection and inventory exception for authorized disposition.

**Independent test**: Settle a bill elsewhere before replay and sell the last tracked item from two disconnected devices. Verify no second sale for the settled bill, no silent loss of collected money and visible stock discrepancies.

### Tests first

- [x] T116 [P] [US5] Create `src/app/api/__tests__/offline-money-disposition.pglite.test.ts` (new). Fail competing settlement, unidentified extra money, `prepared_uncertain`, verified no-money release, duplicate financial reference, partial disposition, unsupported rejection and current branch/financial authority. Require the original decision result on retry. Verify matching-guard release, pending M1, rollback and competing guards.
- [x] T117 [P] [US5] Extend `src/app/api/__tests__/offline-review.pglite.test.ts` for the 20 conflict cases in `quickstart.md` §19, four each for price changes, inactive items/modifiers, T7 claims, competing edits and existing different settlements. Test last-item inventory shortages, retained kitchen evidence and terminal-order refusal.
- [x] T118 [P] [US5] Extend `src/components/pos/__tests__/OfflineReview.test.tsx` and `src/components/pos/__tests__/OfflineQueue.test.tsx` for original and confirmed amounts, amount remaining, separate financial disposition, protected preparation, stock review, stale manager decisions and retries without count inflation.

### Implementation

- [x] T119 [US5] Implement `src/app/api/pos/offline/reviews/[reviewId]/money-disposition/route.ts` (new), `src/app/api/pos/offline/reviews/[reviewId]/resolve-preparation/route.ts` (new), `src/lib/pos/offline/review.ts` and `src/lib/validation/schemas/offline-pos.ts`. Apply `contracts/review-and-recovery.md` §§12–13. Require the current review version, exact evidence, applicable financial authority and verified scoped references. Use the original preparation for received, verified absent or still uncertain cash. Prevent repeated disposition. Clear only the matching guard under lock with a verified final disposition per settlement §6.
- [x] T120 [US5] Extend `src/lib/pos/offline/replay.ts`, `src/app/api/sales/route.ts`, `src/app/api/restaurant-orders/[id]/route.ts` and `src/app/api/pos/offline/reviews/[reviewId]/reject/route.ts`. Recover matching sales, refuse competing settlement under the bill lock, retain extra money in `awaiting_money_disposition`, preserve unresolved stock and kitchen evidence and prevent generic rejection from clearing received funds. Register interrupted cash on sync or quarantine under the opening and parent locks. Set the pending pointer atomically with the action and review. Guard by tenant and client order ID until parent creation. Reject competing collection in both writers. Expose protection on running bills. Preserve unknown or partial outcomes.
- [x] T121 [US5] Extend `src/components/pos/OfflineReview.tsx`, `src/components/pos/OfflineQueue.tsx`, `src/components/pos/RunningBillsModal.tsx` (5.0) and `src/components/pos/PendingAttemptDialog.tsx`. Show conflicting amounts, confirmed sale, stock discrepancies, physical collection uncertainty and remaining permitted actions. Add paired `messages/ar/sales.json`, `messages/en/sales.json`, `messages/ar/errors.json` and `messages/en/errors.json` translations.

**Checkpoint**: A rejected bill cannot conceal unresolved money. Only verified, auditable financial dispositions reduce outstanding exposure.

## Phase 24 — US7 · Recover protected financial work (P1)

**Goal**: Reconcile original cash transactions after revocation without restoring the former cashier's authorization.

**Independent test**: Save a cash transaction, deactivate its cashier, fail the first protected upload, restart and approve the original evidence through a scoped manager. Confirm original attribution, one sale and no restored cashier session.

### Tests first

- [x] T122 [P] [US7] Extend `src/app/api/__tests__/offline-quarantine.pglite.test.ts` and `src/app/api/__tests__/offline-reauthorization.pglite.test.ts` for ten revoked-device and ten expired-authority cases, inactive linked accounts, manager approval, original opening ownership, historical cashier attribution, interrupted collection, stale review and denied cross-branch decisions.
- [x] T123 [P] [US7] Extend `src/lib/pos/__tests__/offline-partition-recovery.test.ts` and `e2e/tests/ui-workflows/13-offline-pos-recovery.spec.ts` for real financial queue partitions, failed quarantine, sign-out, company switch, installation reset, receipt concealment, final-disposal acknowledgements and preservation of every unresolved amount.

### Implementation

- [x] T124 [US7] Extend `src/lib/pos/offline/review.ts`, `src/lib/pos/offline/replay.ts` and `src/app/api/pos/offline/reviews/[reviewId]/approve/route.ts`. Implement the dedicated transaction-bound reviewed financial operation from `contracts/review-and-recovery.md` §10. Separate authenticated reviewer, historical cashier, original membership, installation, opening, profile and branch. Reuse original financial operations under reviewer-owned decision identity. Require M1 review when the opening is closed.
- [x] T125 [US7] Extend `src/lib/pos/offline/store.ts`, `src/lib/pos/offline/sync.ts`, `src/app/api/pos/offline/quarantine/route.ts`, `src/app/api/pos/offline/quarantine/status/route.ts` and `src/components/pos/OfflineDeviceSettings.tsx`. Include protected preparations, receipt evidence, unresolved money and required kitchen facts in sealed transfer. Enforce zero undisposed money and outstanding obligations before verified final disposal.

**Checkpoint**: All 20 authority-loss cases preserve evidence and prevent unauthorized financial posting.

## Phase 25 — US9 · Reconcile late sales and shift cash (P2, required for cash release)

**Goal**: Count retained cash once, preserve submitted closures and make late transactions independently traceable.

**Independent test**: Reconcile KWD 20.000 opening cash and KWD 35.750 retained offline cash. Then approve an offline KWD 4.750 sale against a closed opening with and without auto-post. Compare the unchanged submitted variance, separate late-sales line and ledger evidence.

### Tests first

- [x] T126 [P] [US9] Extend `src/app/api/__tests__/shift-expected-cash.pglite.test.ts` and `src/app/api/__tests__/qa-shift-cash-guard.pglite.test.ts`. Reproduce incorrect retained cash, duplicate replay and closing with known unresolved financial work. Test F3 with KWD 20.000 + 35.750 = 55.750, 40 cash sales with change, KWD 0.000 unexplained difference and the original closing-time boundary.
- [x] T127 [P] [US9] Create `src/app/api/__tests__/offline-late-sale.pglite.test.ts` (new). Fail detection before ordinary order creation, incomplete chain approval, wrong opening, missing closing, rejected actor substitution, duplicate decision, lost response, already-counted KWD 4.750, separately received KWD 4.750 and mixed KWD 3.000/1.750 treatment. Verify immutable submitted expected, actual, reconciliation rows and variance.
- [x] T128 [P] [US9] Create `src/lib/accounting/__tests__/offline-late-sale.pglite.test.ts` (new). Fail the shared auto-post off/on matrix with real transaction persistence. Cover disabled posting replay after a settings change, enabled ordinary posting, evidenced correction, absent original GL recognition, unique vouchers, cumulative evidence reuse, missing configuration, closed posting period, null required result, `PostingRequiredError`, thrown posting, inventory failure and reconciliation failure. Require complete rollback and preserved review.
- [x] T129 [P] [US9] Create `src/app/api/__tests__/offline-variance.pglite.test.ts` (new). Fail tenant-qualified opening, closing and daily-summary reads, approved late-event aggregation, exclusion of unresolved amounts, original and final receipt search, branch/shift/cashier/device/order filters, distinct capture/receipt/confirmation times and KWD 4.750 counted variance remaining unchanged. Extend `src/app/api/__tests__/offline-audit.pglite.test.ts` for direct and reviewed receipts, separate unresolved amounts and no double-counting.
- [x] T130 [P] [US9] Extend `src/components/pos/__tests__/ShiftCloseModal.test.tsx` and create `e2e/tests/ui-workflows/14-offline-pos-reconciliation.spec.ts` (new). Fail local shift closure with unresolved money, manager reason and cash evidence, rejected permissions, linked late-sale details, unchanged variance, translated separate “late sales” line and all eight responsive combinations.

### Implementation

- [x] T131 [US9] Integrate `src/lib/pos/shift-drawer-cash.ts`, `src/lib/utils/pos-calculations.ts`, `src/app/api/pos-opening-entries/[id]/route.ts`, `src/app/api/pos-opening-entries/[id]/close/route.ts` and `src/components/pos/ShiftCloseModal.tsx`. Reuse `loadShiftDrawerEntry`, `computeShiftDrawerSummary` and `computeShiftKeptByMethod`. Count actual retained cash through existing sale effects once. Block register closure with local unresolved money and server-known applicable financial actions under the opening lock. Preserve submitted closing-time calculations and explicit tenant predicates.
- [x] T132 [US9] Implement `src/app/api/pos/offline/reviews/[reviewId]/reconcile-late-sale/route.ts` (new), `src/lib/pos/offline/review.ts`, `src/lib/pos/offline/replay.ts` and `src/lib/validation/schemas/offline-pos.ts`. Follow `contracts/review-and-recovery.md` §11. Detect closure before the first dependent mutation, hold the complete original chain, verify its digest and committed prefix, require original-branch `manageSales`, resolve the historical opening and closing under lock and validate the retained-cash split. Preserve ordinary opening enforcement. Keep unpaid dispositions in §9.
- [x] T133 [US9] Implement the late-sale posting function in `src/lib/accounting/auto-post.ts` using `src/lib/accounting/gl.ts` and the prerequisite `src/lib/accounting/post-if-enabled.ts`. Call `postIfEnabled` inside the reviewed transaction. With auto-post off, commit business effects and reconciliation without GL entries or voucher. With auto-post on, post the applicable sale once and debit Cash Over/Short and credit Cash only for the already-counted portion previously recognized by the closing GL. Use a distinct linked voucher. Propagate `PostingRequiredError` and roll back all new effects on required-posting failure.
- [x] T134 [US9] Extend `src/lib/pos/offline/review.ts`, `src/app/api/pos/offline/reviews/route.ts` and `src/app/api/pos/offline/reviews/[reviewId]/route.ts`. Append the immutable `late_sale_reconciled` event after verified financial results in the same transaction. Record original opening, closing, sale, amounts, tender, cash components, reviewer, reason, posting setting and references. Recover matching decisions without reevaluating a completed posting rule. Implement scoped audit search and distinguish unresolved from posted money. Extend `src/app/api/pos/offline/audit/route.ts` for both receipt numbers, directly confirmed sales, reviewed actions and distinct financial totals.
- [x] T135 [US9] Extend `src/app/api/pos-opening-entries/[id]/route.ts`, `src/app/api/pos-closing-entries/[id]/route.ts`, `src/app/api/pos-daily-summary/route.ts`, `src/app/c/[slug]/pos/daily-summary/page.tsx`, `src/components/pos/ShiftCloseModal.tsx`, `src/components/pos/PaymentMethodReconciliationTable.tsx` and `src/components/pos/OfflineReview.tsx`. Display a separate “late sales” line aggregated by original tenant, branch and opening, linked to approved sales, tender, cash evidence and posting references. Preserve submitted expected, actual and counted variance. Complete paired `messages/ar/pos.json`, `messages/en/pos.json`, `messages/ar/sales.json` and `messages/en/sales.json` text.

**Checkpoint**: The cash-only MVP is ready for acceptance after all original, competing and late payment paths pass. Every financial effect has one auditable owner.

## Phase 26 — Final validation and heavy review

- [ ] T136 Execute `specs/006-offline-pos/quickstart.md` §§8–19 and 22–30 for cash. Run the scripted two-hour outage, 40 cash orders, five-minute authorized recovery, 50 interrupted attempts, 30 kitchen batches, 20 conflicts, 100 repeated submissions, 100 receipts, 30 copies, authority-loss cases, six currencies, F3 and both auto-post modes. Run dedicated settlement and closure K2 races. Verify physical PC receipt/ticket printing, iPad presentation and restart, eight layouts and `npx playwright test --list --project=ui-workflows`.
- [ ] T137 Run `npx tsc --noEmit --incremental false -p .`, `npx eslint .`, `npm run validate:migrations` and `npx jest --ci` per `specs/006-offline-pos/quickstart.md` §31. Require zero lint errors, passing financial regression comparisons and isolated reruns for any load-only failures.
- [ ] T138 Complete `clean-code-guard`, `test-guard`, `docs-guard` and `waleed-security-reviewer` under `.specify/memory/constitution.md` VII and `docs/pospay/PIPELINE.md`. Require independent Codex sol read-only review for MiniMax implementation and a non-MiniMax heavy debate covering money, historical attribution, GL rollback, recovery and isolation. Resolve findings and repeat T137.
- [ ] T139 Prepare the 5.7a PR using `specs/006-offline-pos/quickstart.md` §32 and `drizzle/meta/_journal.json`. Include `Data change` for nullable receipt/payment links, review amounts and append-only late reconciliation without historical financial backfill. Disclose load-only suites and isolated results, K2 outcomes, the original-versus-final money comparisons, device evidence and cash-only release boundary. Complete PM review, CI and merge.

---

# Slice 5.7b — Capped credit and standalone terminal reconciliation

**PR**: 5.7b · Heavy

**Dependency**: Merged 5.7a.

**Release boundary**: All owner-approved offline tenders become available with their complete reservation, verification, escalation and recovery controls.

## Phase 27 — Foundational credit and terminal persistence

### Tests first

- [x] T140 [P] Extend `src/lib/db/__tests__/offline-migration.pglite.test.ts` for credit allocation constraints, one active assignment, enrollment generation ownership, typed terminal fields, unique approved assignment, report interval and identity, nullable report references, review flags, RLS, historical defaults and complete rollback. Test generation and cap null pairing, frozen settings revision and enrollment ownership.
- [x] T141 [P] Extend `src/lib/billing/__tests__/offline-delete-tenant.pglite.test.ts` with real allocations, consumption, protected terminal attempts, matched and unmatched reports, review events, approved non-cash late sales and reconciled generations in both tenants. Repeat T009 across all eight populated offline tables. Verify A cascades without allocations. With retained allocations verify RESTRICT and rollback with both tenants unchanged. Check nonzero devices, credentials, grants, challenges, actions, allocations, reviews and events for both tenants.

### Implementation

- [x] T142 Implement `drizzle/0172_offline_pos_credit.sql`, `drizzle/meta/_journal.json`, `src/lib/db/schema.ts` and `src/lib/branches/scope-coverage.ts`. Apply [data-model.md §2.9](data-model.md#29-pos_offline_credit_allocations) to `pos_offline_credit_allocations.id`, `pos_offline_credit_allocations.tenant_id`, `pos_offline_credit_allocations.branch_id`, `pos_offline_credit_allocations.device_id`, `pos_offline_credit_allocations.generation_id`, `pos_offline_credit_allocations.customer_id`, `pos_offline_credit_allocations.currency`, `pos_offline_credit_allocations.customer_cap`, `pos_offline_credit_allocations.device_cap`, `pos_offline_credit_allocations.assigned_amount`, `pos_offline_credit_allocations.consumed_amount`, `pos_offline_credit_allocations.released_amount`, `pos_offline_credit_allocations.assigned_by`, `pos_offline_credit_allocations.assigned_at`, `pos_offline_credit_allocations.reconciled_at` and `pos_offline_credit_allocations.settings_revision`. Apply [data-model.md §2.7](data-model.md#27-pos_offline_actions) to `pos_offline_actions.allocation_id`. Apply [data-model.md §2.1](data-model.md#21-pos_offline_devices) to `pos_offline_devices.active_generation_id` and `pos_offline_devices.active_device_cap`. Persist the active generation and aggregate ceiling under the enrollment lock. Bind the issuing grant. Release and archive on device retirement, customer removal or grant revocation without deleting allocation history. Apply §6 scoped relationships and RLS.
- [x] T143 Complete the same migration and `src/lib/db/schema.ts` using [data-model.md §§2.7, 2.11 and 2.12](data-model.md#terminal-fields-on-pos_offline_actions) for `pos_offline_actions.terminal_id`, `pos_offline_actions.terminal_business_date`, `pos_offline_actions.terminal_reference`, `pos_offline_actions.terminal_reference_normalized`, `pos_offline_actions.terminal_method`, `pos_offline_actions.terminal_match_state`, `pos_offline_actions.terminal_report_event_id`, `pos_offline_actions.terminal_matched_by`, `pos_offline_actions.terminal_matched_at`, `pos_offline_reviews.flagged_at`, `pos_offline_action_events.report_reference`, `pos_offline_action_events.report_terminal_id`, `pos_offline_action_events.report_business_date`, `pos_offline_action_events.coverage_from`, `pos_offline_action_events.coverage_to` and `pos_offline_action_events.report_digest`. Enforce approved assignment uniqueness and typed report coverage. Apply §6 non-financial cascades, allocation RESTRICT and deferred terminal references. Verify T140–T141.

**Checkpoint**: Terminal evidence and credit reservations have complete ownership, lifecycle and transactional constraints.

## Phase 28 — US8 · Enforce capped offline on-account sales (P1)

**Goal**: Allow eligible known customers to purchase on account without spending the same authorized credit twice across devices, branches or cashiers.

**Independent test**: Give a customer KWD 20.000 credit with KWD 12.000 outstanding. Reserve KWD 5.000 in A1 and KWD 3.000 in A2. Refuse another KWD 0.001, protect reserved capacity against connected sales, and verify a shared device balance survives cashier and branch changes.

### Tests first

- [x] T144 [P] [US8] Extend `src/app/api/__tests__/offline-settings.pglite.test.ts` for all M2 defaults, exact precision, explicit zero, independent `manageCustomerCredit` and `manageSettings` permissions, company-only access, changed currency, stale revision, unauthorized mixed request, repeated update and audited previous/new values.
- [x] T145 [P] [US8] Create `src/app/api/__tests__/offline-credit.pglite.test.ts` (new). Fail effective customer and device caps, original assignment, shared generation, customer-wide exposure across A1/A2, stale sale headers, direct payments, payment-entry allocations, journal allocations, returns, reduced limits, unavailable limits and interrupted generation reconciliation. Reject transitions before full reconciliation. Test generation expiry without release, stale settings, wrong owner and authorized successor.
- [x] T146 [P] [US8] Create `src/app/api/__tests__/offline-credit-writers.pglite.test.ts` (new). Fail connected credit increases against active reservations in both restaurant writers and applicable invoice writers. Cover collection, cancellation, returns, reconciliation and credit-limit changes. Require bounded aggregate reads, restored branch scope after failures and no disclosure of another branch's customer records. Add focused coverage to `src/__tests__/branch-writers-ratchet.test.ts`.
- [x] T147 [P] [US8] Create `src/lib/pos/__tests__/offline-credit.test.ts` (new). Fail one device balance across bills, reload, retries, two cashiers, branch changes, replacement, revocation, quarantine and interrupted acknowledgements. Use the KWD 8.000 device example with KWD 5.000 consumed, KWD 3.001 refused and KWD 3.000 accepted. Force an allowance write failure during settlement. Test the refused move before reconciliation and stable installation after it. Require explicit new allocation.
- [x] T148 [P] [US8] Create `src/lib/pos/__tests__/offline-credit-concurrency.pg.test.ts` (new). Under K2, reproduce competing A1/A2 customer allocations and connected credit versus offline allocation. Observe actual lock contention, exercise both winners and verify aggregate authorized exposure cannot be exceeded.
- [x] T149 [P] [US8] Extend `src/components/pos/__tests__/OfflinePayment.test.tsx`, `e2e/tests/ui-workflows/14-offline-pos-reconciliation.spec.ts` and `src/app/api/__tests__/shift-expected-cash.pglite.test.ts` for visible customer/device allowance, settings permissions, eligible on-account receipt, missing customer, exhausted capacity, one receivable, zero received cash and unchanged expected drawer cash.

### Implementation

- [x] T150 [US8] Implement `src/lib/pos/offline/credit.ts` (new), `src/app/api/pos/offline/settings/route.ts` and `src/lib/validation/schemas/offline-pos.ts`. Apply [data-model.md §2.5](data-model.md#25-company-settings) to `settings.key` and `settings.value` for `pos_offline_customer_cap` and `pos_offline_device_cap`. Use one currency-default definition with KWD/BHD/OMR 10.000 per customer and 50.000 per device, SAR/AED/QAR 100.00 and 500.00. Resolve absent settings at read time. Enforce company `manageCustomerCredit`, exact non-negative amounts, revision locking, explicit zero and audited changes. Apply [data-model.md §2.5](data-model.md#25-company-settings) to `tenants.pos_offline_settings_revision`.
- [x] T151 [US8] Implement `src/app/api/pos/offline/devices/[deviceId]/credit/route.ts` (new), `src/app/api/pos/offline/devices/[deviceId]/credit/reconcile/route.ts` (new) and `src/lib/pos/offline/credit.ts`. Use `src/lib/sales/outstanding.ts` with `readSalePaymentAllocationsBatch` and `saleOutstanding`. Lock customers in stable order and the device. Calculate posted exposure `O`, reservations `R`, positive limit `L`, tenant cap `C` and device cap `D` per [data-model.md §2.9](data-model.md#29-pos_offline_credit_allocations). Require `O + R + x <= L`, `R + x <= C` and total installed assignments within `D`. Bound the snapshot customer allowance by remaining credit. Hold uncertain exposure until confirmed generation reconciliation. Apply [data-model.md §2.9](data-model.md#29-pos_offline_credit_allocations) to `customers.credit_limit`, `customers.balance` and `pos_offline_credit_allocations.settings_revision`. Require a positive limit. Never spend the balance. Set and clear the enrollment generation and cap atomically. Block transition in `src/app/api/pos/offline/devices/[deviceId]/transition/route.ts` until reconciliation.
- [x] T152 [US8] Apply the common customer lock and reservation guard in `src/app/api/sales/route.ts`, `src/app/api/restaurant-orders/[id]/route.ts`, `src/app/api/work-orders/[id]/invoice/route.ts`, `src/app/api/sales-orders/[id]/create-invoice/route.ts`, `src/app/api/vehicle-sales/route.ts` and `src/app/api/layaways/[id]/complete/route.ts` wherever they increase debt against a reserved customer. Enforce `O + R + y <= L` for connected increases. Use narrowly bounded `withScopeElevated` from `src/lib/branches/scope.ts` to return only aggregate headroom. Restore scope before writes and preserve ordinary policy without reserved exposure.
- [x] T153 [US8] Coordinate the same exposure calculation and customer locking with `src/app/api/customers/[id]/route.ts`, `src/app/api/sales/[id]/route.ts`, `src/app/api/sales/[id]/payments/route.ts`, `src/app/api/accounting/payment-entries/[id]/submit/route.ts`, `src/app/api/accounting/payment-entries/[id]/cancel/route.ts`, `src/app/api/accounting/journal-entries/[id]/submit/route.ts`, `src/app/api/accounting/journal-entries/[id]/cancel/route.ts`, `src/app/api/accounting/payment-reconciliation/allocate/route.ts`, `src/app/api/accounting/payment-reconciliation/reconcile/route.ts` and `src/app/api/accounting/payment-reconciliation/unreconcile/route.ts`. Recompute committed exposure once. Freeze new capacity after incompatible reductions while retaining earlier evidence.
- [x] T154 [US8] Extend `src/lib/pos/offline/store.ts`, `src/lib/pos/offline/queue.ts`, `src/lib/pos/offline/snapshot.ts`, `src/lib/pos/offline/replay.ts`, `src/lib/pos/offline/credit.ts` and `src/lib/sales/tenders.ts`. Apply [data-model.md §§2.9 and 3](data-model.md#3-browser-database) to `allowances.tenantId`, `allowances.installationId`, `allowances.deviceId`, `allowances.generationId` and customer assignment consumption. Keep one encrypted device balance across cashiers and branches. Reserve locally with the sale and receipt. Replace the original reservation with posted receivable atomically. Use `credit`, zero paid amount and zero drawer cash. Apply [data-model.md §2.9](data-model.md#29-pos_offline_credit_allocations) to `customers.credit_limit` and `customers.balance`. Require a positive limit. Never spend the balance or replenish unreconciled capacity.
- [x] T155 [US8] Integrate authorized settings and allocations into `src/app/c/[slug]/settings/page.tsx` and `src/components/pos/OfflineDeviceSettings.tsx`. Extend `src/components/pos/POSPaymentModal.tsx`, `src/components/pos/OfflineQueue.tsx`, `src/app/c/[slug]/pos/page.tsx` and `src/lib/pos/offline/documents.ts` to show both remaining limits, authorized receipt debt, exhausted capacity and preserved unpaid bills. Update `messages/ar/settings.json`, `messages/en/settings.json`, `messages/ar/posCheckout.json`, `messages/en/posCheckout.json`, `messages/ar/print.json` and `messages/en/print.json`.

**Checkpoint**: Customer-wide and installation-wide exposure remain bounded, including after reconnect, another cashier, another branch or a connected credit attempt.

## Phase 29 — US8 · Reconcile standalone card and KNET (P1)

**Goal**: Record electronic attempts without claiming payment, reconcile every pending attempt against terminal reports and escalate unresolved transactions.

**Independent test**: Capture standalone attempts, reconnect, inspect the manager queue and confirm a report containing approvals, declines, omissions and inconsistent entries. Verify a supplementary report resolves the original attempt without another charge.

### Tests first

- [x] T156 [P] [US8] Create `src/lib/pos/__tests__/offline-terminal.test.ts` (new). Fail durable preparation before terminal operation, interrupted physical collection, preserved leading zeros, original method/reference/date/amount/currency, pending acknowledgements, accidental paid documents, repeated charge attempts and settlement with outstanding kitchen work. Test reference-free preparation, capture with approval code when shown and recovery of missing facts.
- [x] T157 [P] [US8] Create `src/app/api/__tests__/offline-terminal.pglite.test.ts` (new). Fail pending registration, both ordinary settlement guards, running-bill visibility, matching original recovery, different existing settlement, method/amount/currency mismatch, missing approval, explicit decline, preserved reference, approved assignment uniqueness, absent card credentials and zero premature financial effects.
- [x] T158 [P] [US8] Create `src/app/api/__tests__/offline-terminal-report.pglite.test.ts` (new). Fail original-branch `manageSales`, report identity, complete review set, revision checking, inclusive-start/exclusive-end coverage, empty confirmed reports, late-arriving attempts, missing and ambiguous references, persistent flags, supplementary decisions, idempotent report replay and refusal of automatic cancellation or unsupported no-money decisions. Test tenant-local first receipt, date mismatch, midnight, both five-minute margins, skew, overlaps, late retries and scoped terminal-reference audit search. Check normalized terminal-reference filtering in both reviews and audit.
- [x] T159 [P] [US8] Extend `src/lib/pos/__tests__/offline-settlement-concurrency.pg.test.ts` under K2 for pending registration versus POS settlement, pending registration versus Orders settlement and two orders claiming one approved terminal transaction. Verify actual blocking, both winners, retained competing evidence and no duplicate financial effects.
- [x] T160 [P] [US8] Extend `src/components/pos/__tests__/OfflinePayment.test.tsx`, `src/components/pos/__tests__/OfflineReview.test.tsx` and `e2e/tests/ui-workflows/14-offline-pos-reconciliation.spec.ts` for at least 20 unverified card/KNET attempts. Cover manager flags after reload and several days, no paid receipt before approval, unknown state, confirmed decline, supplementary report recovery and zero repeat charges.

### Implementation

- [x] T161 [US8] Extend `src/lib/pos/offline/queue.ts`, `src/lib/pos/offline/store.ts`, `src/lib/pos/offline/authority.ts`, `src/lib/validation/schemas/offline-pos.ts` and `src/lib/pos/offline/documents.ts`. Persist protected `payment.verify` before standalone operation and separately signed capture confirmation. Preserve original terminal facts and pending kitchen obligations. Render only a translated unverified acknowledgement using the attempt reference. Retain no payment credentials, unrestricted slips or provider secrets. Validate all three stages in settlement §8. Require reference and actual amount only at confirmation and approval code if shown. Keep incomplete evidence protected.
- [x] T162 [US8] Extend `src/lib/pos/offline/replay.ts`, `src/app/api/sales/route.ts`, `src/app/api/restaurant-orders/route.ts`, `src/app/api/restaurant-orders/[id]/route.ts` and `src/components/restaurant/OrderDetailDrawer.tsx`. Register pending verification under the restaurant parent lock and inspect `restaurant_orders.pending_offline_action_id` in both settlement writers. Return `409 PAYMENT_VERIFICATION_PENDING` for competing collection. Preserve a preceding sale and any additional physical evidence. Expose guard state through authorized running-bill reads. Extend `src/app/api/pos/offline/reviews/[reviewId]/resolve-preparation/route.ts` for original terminal evidence under review §13.
- [x] T163 [US8] Implement `src/app/api/pos/offline/terminal-reports/route.ts` (new) and extend `src/lib/pos/offline/review.ts` and `src/lib/validation/schemas/offline-pos.ts`. Apply `contracts/review-and-recovery.md` §7. Serialize confirmed report identity and coverage with late attempt registration. Verify the complete current review set, canonical reference without losing leading zeros, method, exact amount and currency. Store minimal normalized reviewed facts. Persist `awaiting_report`, `unmatched`, `inconsistent`, `matched_approved` or `matched_declined` and flag missing or inconsistent attempts immediately, including later arrivals. Use first durable server receipt in tenant time, exact terminal business date and §7's five-minute review tolerance. Ignore device skew for coverage. Add the delayed-upload case: an attempt arriving after its business date's report was finalized becomes `unmatched` and is flagged at once (prolonged-outage acceptance test).
- [x] T164 [US8] Implement `src/app/api/pos/offline/reviews/[reviewId]/verify-payment/route.ts` (new) and extend `src/lib/pos/offline/review.ts`, `src/lib/pos/offline/replay.ts` and `src/lib/sales/tenders.ts`. Require original report evidence and unique transaction assignment. Settle approved original `card` or `knet` tenders once with `payments.reference` preserved. Route closed openings to M1. Release a verified decline under lock without received funds. Keep unknown, unmatched and inconsistent attempts protected. Never initiate a repeat charge or automatically cancel an unmatched transaction. Apply [data-model.md §2.7](data-model.md#terminal-fields-on-pos_offline_actions) to `payments.reference`. Cover a closed-opening chain with a card/KNET attempt: pre-parent registration keyed by the original client order identity, matching on the review case, then historical parent binding in one transaction.
- [x] T165 [US8] Extend `src/app/api/pos/offline/reviews/route.ts`, `src/app/api/pos/offline/reviews/[reviewId]/route.ts`, `src/components/pos/OfflineReview.tsx`, `src/components/pos/OfflineQueue.tsx`, `src/components/pos/RunningBillsModal.tsx` (5.0), `src/components/pos/POSPaymentModal.tsx` and `src/app/c/[slug]/pos/page.tsx`. Show every pending attempt until matched, persistent `manageSales` escalation, report coverage, pending amounts, approved follow-up, decline and permitted corrective decisions. Prevent generic rejection from clearing unmatched evidence. Update paired `messages/ar/sales.json`, `messages/en/sales.json`, `messages/ar/posCheckout.json`, `messages/en/posCheckout.json`, `messages/ar/errors.json` and `messages/en/errors.json`.

**Checkpoint**: Every standalone transaction is traceable through report matching. No unverified payment appears successful, disappears automatically or produces a second charge.

## Phase 30 — US9 · Reconcile late non-cash sales and complete financial audit (P2)

**Goal**: Apply the same approved late-sale rules to on-account, card and KNET while keeping counted cash and original closures unchanged.

**Independent test**: Close the original opening before an on-account upload and before card/KNET verification. Approve the three original transactions with auto-post off and on. Verify one applicable receivable or electronic tender, zero retained cash, separate late-sales reporting and complete review history.

### Tests first

- [x] T166 [P] [US9] Extend `src/app/api/__tests__/offline-late-sale.pglite.test.ts`, `src/lib/accounting/__tests__/offline-late-sale.pglite.test.ts` and `src/app/api/__tests__/offline-variance.pglite.test.ts` for late credit, card and KNET with both auto-post settings. Test zero cash components, original allocation consumption, verified transaction assignment, settings changes after approval, required-posting rollback, failed inventory, preserved reservation and no partial reconciliation.
- [x] T167 [P] [US9] Extend `e2e/tests/ui-workflows/14-offline-pos-reconciliation.spec.ts`, `src/components/pos/__tests__/OfflineReview.test.tsx` and `src/components/pos/__tests__/ShiftCloseModal.test.tsx` for tender breakdown, separate late-sales totals, unchanged counted variance, applicable GL links, terminal-reference search and original cashier versus deciding manager across all permissions and layouts.

### Implementation

- [x] T168 [US9] Extend `src/lib/pos/offline/review.ts`, `src/lib/pos/offline/credit.ts`, `src/app/api/pos/offline/reviews/[reviewId]/reconcile-late-sale/route.ts` and `src/lib/accounting/auto-post.ts`. Reuse the original historical-opening operation with `src/lib/accounting/post-if-enabled.ts`. Consume original credit once or settle only the verified electronic reference. Require zero retained, previously counted and separately received cash. With auto-post off commit without GL. With auto-post on require the applicable receivable or electronic posting. Roll back the reviewed transaction on required failure without losing its evidence.
- [x] T169 [US9] Extend `src/app/api/pos-opening-entries/[id]/route.ts`, `src/app/api/pos-closing-entries/[id]/route.ts`, `src/app/api/pos-daily-summary/route.ts`, `src/app/api/pos/offline/reviews/route.ts`, `src/app/c/[slug]/pos/daily-summary/page.tsx`, `src/components/pos/OfflineReview.tsx` and `src/components/pos/PaymentMethodReconciliationTable.tsx`. Include approved late credit, card and KNET once in the separate “late sales” line. Show tender-specific evidence, decision history, posting state and independent timestamps. Preserve original submitted totals and counted variance. Complete paired `messages/ar/pos.json`, `messages/en/pos.json`, `messages/ar/sales.json` and `messages/en/sales.json` translations. Implement authorized `terminalReference` search in reviews and `src/app/api/pos/offline/audit/route.ts`. Preserve leading zeros and scope before totals.

**Checkpoint**: All four accepted offline tender types follow the original opening, payment, audit and reconciliation rules.

## Phase 31 — Final validation, pilot evidence and heavy review

- [ ] T170 Execute every applicable section of `specs/006-offline-pos/quickstart.md` §§1–30 and complete the SC-001–018 acceptance record in §32. Run `e2e/tests/ui-workflows/12-offline-pos.spec.ts`, `e2e/tests/ui-workflows/13-offline-pos-recovery.spec.ts` and `e2e/tests/ui-workflows/14-offline-pos-reconciliation.spec.ts` after confirming discovery with `npx playwright test --list --project=ui-workflows`. Complete the two-hour outage, 20 reloads, 10 device restarts, 100 repeated submissions, 50 interrupted payments, 40 cash comparisons, six currencies, 30 kitchen batches, 20 interruptions, 20 conflicts, all credit limits, 20 electronic attempts, ten revoked and ten expired cases, two-tenant isolation, 100 receipts, 30 copies, all late tenders and eight-layout checks. Repeat physical storage, personal credential, restart, update, suspension and recovery checks on Windows Chrome, iPad Safari and installed iPad Home Screen. Print Arabic and English receipts and tickets on the PC. Verify screen-only iPad presentation. Run all required K2 suites and compare independent recorded business effects.
- [ ] T171 Run `npx tsc --noEmit --incremental false -p .`, `npx eslint .`, `npm run validate:migrations` and `npx jest --ci` per `specs/006-offline-pos/quickstart.md` §31. Require zero lint errors. Run any load-only suite separately and record the complete and isolated outcomes. Confirm no required persistence, browser or race suite was skipped.
- [ ] T172 Complete `clean-code-guard`, `test-guard`, `docs-guard` and `waleed-security-reviewer` under `.specify/memory/constitution.md` VII and `docs/pospay/PIPELINE.md`. Obtain independent Codex sol read-only review for MiniMax implementation and a non-MiniMax heavy debate covering the complete queue, authorization, credit, terminal, migration, GL and recovery behaviour. Resolve findings, rerun T171 and repeat affected acceptance checks.
- [ ] T173 Prepare the 5.7b PR and final offline G3 evidence using `specs/006-offline-pos/quickstart.md` §32 and `drizzle/meta/_journal.json`. State `Data change` for allocations, active generations, terminal evidence, report coverage and read-time defaults without historical customer or payment backfill. Disclose load-only suites and isolated outcomes, measured timings, browser/OS/authenticator combinations, migration tags, observed lock waits, retests, remaining limitations and SC-001–018 results. Complete PM-requested GitHub Codex review, CI and merge. Preserve the separate full restaurant pilot acceptance gate.

---

## Dependencies and execution order

### Slice dependencies

```text
Merged station 5.0 and financial prerequisites
    |
    +-- /speckit-analyze
            |
            v
          5.6a begins implementation with physical feasibility
            |
            v
          5.6b
            |
            v
          5.6c
            |
            +-- Shared postIfEnabled merged on main
                    |
                    v
                  5.7a
                    |
                    v
                  5.7b
                    |
                    v
              Offline G3 evidence
```

Each slice requires its predecessor's merged interfaces. Run each slice's final validation and heavy review before moving to the next release boundary.

### Story dependencies

| Story | Priority | Required foundation | Completion boundary |
|---|---|---|---|
| US1 — Cash trading | P1 | US6/US7 authority, US2 readiness, durable restaurant commands, US3 recovery and US4 submission | Order entry in 5.6b, cash MVP after 5.7a |
| US2 — Connection and waiting work | P1 | Verified installation and durable local storage | Base status in 5.6a, queue in 5.6b, extended through both payment slices |
| US3 — Exactly-once synchronization | P1 | Permanent command identities and tenant transactions | Orders in 5.6b, kitchen in 5.6c, financial operations through 5.7b |
| US4 — Kitchen continuity | P1 | US1 order entry and US3 permanent replay | Explicit sends in 5.6c, settlement-generated batches in 5.7a, terminal preservation in 5.7b |
| US5 — Conflict resolution | P1 | Durable original evidence, confirmed versions and review revisions | Order conflicts in 5.6b, financial conflicts in 5.7a |
| US6 — Authority expiry | P1 | Signed grant, verified credential and elapsed checkpoints | 5.6a with mutation checks extended in subsequent slices |
| US7 — Protected recovery | P1 | Enrolled installation, scoped encryption and original evidence | Authority in 5.6a, quarantine in 5.6b, financial recovery in 5.7a–5.7b |
| US8 — Tender eligibility | P1 | Cash protection, exact settlement, recovery and original-opening rules | Cash restrictions in 5.7a, capped credit and terminal verification in 5.7b |
| US9 — Late sales and drawer reconciliation | P2 | Financial writer, reviewed historical opening and shared accounting helper | Mandatory cash recovery in 5.7a, non-cash extension in 5.7b |

US9's priority does not permit releasing offline money without its required reconciliation path.

### Within each phase

1. Confirm merged prerequisites and the actual files and symbols.
2. Assign independent test and implementation authors.
3. Execute the red tasks and retain original failure evidence.
4. Implement persistence constraints before dependent business writes.
5. Implement services before their route and UI integrations.
6. Run focused tests, including applicable two-tenant and K2 evidence.
7. Validate the independent story scenario.
8. Complete the slice's final gates and review before release.

### Parallel execution examples

| Story | Parallel work after prerequisites | Synchronization point |
|---|---|---|
| US1 | T035, T036 and T037. Later T100, T101, T102 and T103. | Integrate original order identity before replay. Complete cash preparation before accepting money. |
| US2 | T023 and T024. Later T061 and T062. | Combine shell, reachability and readiness before evaluating displayed counts. |
| US3 | T041–T044. Later T081–T082 and T094–T096. | Establish the permanent transaction boundary before direct or batch execution. |
| US4 | T073–T076. Later T108 and T109. | Freeze complete handoff evidence before releasing preparation or settlement. |
| US5 | T049–T051. Later T116–T118. | Establish durable decision identity before manager resolution. |
| US6 | T017–T019. | Verify both authority and idle behaviour before enabling readiness. |
| US7 | T011–T013, T055–T057 and T122–T123 in their respective phases. | Establish historical provenance before protected intake or financial reconciliation. |
| US8 | T112–T113, T144–T149 and T156–T160 in their respective phases. | Complete reservation and report protection before exposing the relevant tender. |
| US9 | T126–T130. Later T166 and T167. | Verify the shared posting rule and original closing evidence before approving late work. |

Parallel work does not authorize concurrent edits to the same file. Serialize integration changes to `src/lib/db/schema.ts`, `drizzle/meta/_journal.json`, `src/app/c/[slug]/pos/page.tsx`, shared offline modules, financial writers and translation files.

## Implementation strategy

### MVP first

1. Deliver 5.6a with verified preparation and no offline mutations.
2. Deliver 5.6b with durable unpaid restaurant bills and complete recovery.
3. Deliver 5.6c with safe kitchen handoff and recovery.
4. Deliver 5.7a with cash settlement, receipts, automatic submission, financial protection, drawer parity and late-cash reconciliation.
5. Stop and validate US1 independently using the physical and scripted cash scenarios before expanding the tender set.

The minimum usable **offline cash MVP** is the merged 5.7a boundary with its preceding dependencies. It includes the supporting P1 stories and required US9 cash recovery.

### Incremental delivery

- Keep the existing connected restaurant workflows available throughout.
- Enable each new offline operation only when its associated storage, recovery, authorization and reconciliation behaviour ships.
- Maintain one authoritative restaurant and financial implementation.
- Keep historical command formats readable across releases.
- Add capped credit and standalone terminal reconciliation together in 5.7b.
- Complete offline G3 evidence without treating it as acceptance of the separate full-day restaurant pilot.

### Scope limits

No work in these slices implements offline back-office operations, live stock sharing between disconnected devices, bill splitting, new service-charge or tip policies, kitchen routing, native applications, printer agents, printer protocols, automatic offline card authorization or historical production cleanup.

### Task inventory

| Category | Count |
|---|---:|
| Setup, foundational and final-phase tasks | 47 |
| US1 | 14 |
| US2 | 8 |
| US3 | 18 |
| US4 | 12 |
| US5 | 14 |
| US6 | 6 |
| US7 | 16 |
| US8 | 26 |
| US9 | 14 |
| **Total** | **175** |

## Coverage

### Functional requirements

| Requirement | Task IDs |
|---|---|
| FR-001 | T002, T024–T026, T038–T040 |
| FR-002 | T011–T016, T024, T026 |
| FR-003 | T007, T010, T023–T027 |
| FR-004 | T010, T024, T026, T038, T080, T107, T154 |
| FR-005 | T016, T024, T026, T036, T106, T112–T115 |
| FR-006 | T013, T016, T019, T022, T057, T060 |
| FR-007 | T012–T016, T017, T020, T022 |
| FR-007a | T013, T016, T055–T060, T122–T125 |
| FR-007b | T012, T017–T022, T027 |
| FR-008 | T017, T020, T023, T026, T059 |
| FR-009 | T013, T016–T017, T020, T113–T114 |
| FR-010 | T017, T020, T026, T047 |
| FR-011 | T017, T020, T024, T026, T027 |
| FR-012 | T020, T038, T055–T060, T122–T125 |
| FR-013 | T035–T040 |
| FR-014 | T036–T040, T049, T052 |
| FR-015 | T035–T040 |
| FR-016 | T037, T040, T054, T064 |
| FR-017 | T031, T033, T035, T038–T039, T041, T045 |
| FR-018 | T036, T038–T039, T043, T047 |
| FR-019 | T007, T010, T035, T038, T073, T077, T101, T105, T108–T111 |
| FR-020 | T031, T033, T035, T038, T045–T047 |
| FR-021 | T007, T010, T037–T038, T057, T103, T170 |
| FR-022 | T007, T010, T035, T038, T101, T105 |
| FR-023 | T007, T010, T035, T038, T047, T057, T060, T097 |
| FR-024 | T036, T039–T040, T073, T077–T079, T114 |
| FR-025 | T023, T026, T062, T064 |
| FR-026 | T024, T026, T061–T064, T080, T115, T165 |
| FR-027 | T043, T047, T061–T064, T118, T121, T165 |
| FR-028 | T026, T054, T061–T064, T118, T121 |
| FR-029 | T043, T047–T048, T082–T083 |
| FR-030 | T041, T043, T047, T061–T064, T097–T099 |
| FR-031 | T038, T043, T045–T047, T053 |
| FR-032 | T042–T047, T061, T063 |
| FR-033 | T024, T026, T043, T047, T083, T154 |
| FR-034 | T061–T064, T099, T165 |
| FR-035 | T031, T033, T035, T038–T039, T045–T046 |
| FR-036 | T031, T033, T041, T044–T046 |
| FR-037 | T041–T046, T081, T083, T095, T098–T099 |
| FR-038 | T041, T045–T046, T050, T053 |
| FR-039 | T094–T099, T101, T105 |
| FR-040 | T041–T048, T074, T078, T095–T099, T106, T111, T154, T164 |
| FR-041 | T007, T035, T044, T051, T096, T101, T148, T159 |
| FR-042 | T041, T045–T046, T053, T056, T059, T098 |
| FR-043 | T089, T100–T106, T126, T131 |
| FR-044 | T105–T106, T112–T115, T144–T155, T156–T165 |
| FR-044a | T143, T157–T165 |
| FR-044b | T008, T144, T150, T155 |
| FR-045 | T145, T147, T149–T151, T154–T155 |
| FR-046 | T145, T147, T150–T155 |
| FR-047 | T145, T147, T151, T154 |
| FR-048 | T145–T148, T151–T154 |
| FR-049 | T149, T154, T166, T168 |
| FR-050 | T156–T157, T160–T162, T165 |
| FR-051 | T157–T165, T168 |
| FR-052 | T112–T115 |
| FR-053 | T096, T126, T130–T131, T162 |
| FR-054 | T100, T104, T106, T154, T164 |
| FR-055 | T092–T093, T100, T104, T142, T150 |
| FR-056 | T036, T039, T049, T052, T100, T104 |
| FR-057 | T095–T096, T106, T126, T131, T133 |
| FR-058 | T096, T124, T127–T129, T132–T135 |
| FR-059 | T127–T135, T166–T169 |
| FR-060 | T094–T099, T101, T105, T116–T121, T157, T162–T164 |
| FR-061 | T102–T103, T105, T107, T136 |
| FR-062 | T008, T090, T092, T102, T105–T107, T129, T134, T175 |
| FR-063 | T100, T102–T103, T107, T155 |
| FR-064 | T011, T014, T090, T102, T105, T107 |
| FR-066 | T076, T080, T102–T103, T107 |
| FR-067 | T156, T160–T161, T165 |
| FR-068 | T069, T071, T073–T074, T077–T078 |
| FR-069 | T076, T080–T085 |
| FR-070 | T073, T075–T080 |
| FR-071 | T071, T073–T074, T077–T078 |
| FR-072 | T073–T079, T081–T084 |
| FR-073 | T075–T080, T082–T084 |
| FR-074 | T074–T075, T078–T080 |
| FR-075 | T101, T105, T108–T111, T156, T161 |
| FR-076 | T075, T079, T082–T084, T109, T111 |
| FR-077 | T070, T075, T079, T082, T120, T125 |
| FR-078 | T049, T052, T100, T104 |
| FR-079 | T049, T052, T054, T117 |
| FR-080 | T049, T052–T054, T117, T120 |
| FR-081 | T036, T039, T050–T054, T117 |
| FR-082 | T043, T047, T050–T054, T117 |
| FR-083 | T095–T099, T116–T121, T162–T164 |
| FR-084 | T050, T053–T054, T117, T120 |
| FR-085 | T050–T054, T116, T119–T121 |
| FR-086 | T116–T121, T125, T158, T164–T165 |
| FR-087 | T037, T040, T050, T117, T120–T121 |
| FR-088 | T007–T010, T033–T034, T038, T046, T092 |
| FR-089 | T011–T016, T024, T026, T041, T045–T046, T053, T059 |
| FR-090 | T005–T009, T031–T034, T055–T060, T069–T072, T090–T093, T102, T107, T140–T143, T170 |
| FR-091 | T007, T019, T022, T057, T060, T123, T125, T147, T154 |
| FR-092 | T013, T016–T020, T055–T060, T122–T125 |
| FR-093 | T055, T057–T060, T122–T125 |
| FR-094 | T056, T059, T122, T124 |
| FR-095 | T050, T053, T056, T059, T122, T124, T132 |
| FR-096 | T041, T045, T055–T059, T081, T124 |
| FR-097 | T055–T060, T123, T125, T141, T151 |
| FR-098 | T007, T010, T012–T016, T024, T026, T156, T161 |
| FR-099 | T007, T010, T019, T022, T057, T060, T125 |
| FR-100 | T007, T010, T024, T026–T027, T060, T170 |
| FR-101 | T033–T034, T045, T053, T129, T134, T174–T175 |
| FR-102 | T034, T041–T045, T053, T058–T059, T134 |
| FR-103 | T092–T093, T106–T107, T119, T134, T168–T169 |
| FR-104 | T071, T073–T079, T083–T084, T111 |
| FR-105 | T034, T050–T054, T119, T124, T132–T134, T163–T164 |
| FR-106 | T053–T054, T102, T107, T129, T134–T135, T169, T174–T175 |
| FR-107 | T033–T034, T045, T052, T129, T134, T169 |
| FR-108 | T021–T026, T040, T054, T064, T080, T084, T107, T115, T121, T135, T155, T165, T169–T170 |
| FR-109 | T024, T027, T062, T065, T085, T130, T136, T160, T167, T170 |
| FR-110 | T024, T026–T027, T062–T064, T080, T115, T136, T165, T170 |
| FR-111 | T051, T054, T061–T065, T084–T085, T121, T135–T136, T165, T169–T170 |
| FR-112 | T024, T026–T027, T076, T080, T102–T103, T107, T135–T136, T169–T170 |

### Success criteria

| Criterion | Acceptance evidence | Task IDs |
|---|---|---|
| SC-001 | Two-hour outage, 40 eligible cash orders on two devices, all eligible work synchronized within five minutes, zero loss or duplication. | T103, T106, T111, T136, T170 |
| SC-002 | 20 reloads and 10 device restarts with complete recovery of intact evidence. | T007, T010, T027, T037, T057, T101, T123, T147, T156, T170 |
| SC-003 | 100 repeated submissions, including 24 hours, 72 hours and 30 days, with permanent order and sale identity. | T041, T044–T046, T081, T095, T098–T099, T136, T170 |
| SC-004 | 50 interrupted payment attempts with zero duplicate financial, inventory or kitchen effects. | T094–T099, T101, T103, T106, T111, T136, T170 |
| SC-005 | 40 cash sales with change and KWD 0.000 unexplained drawer difference. | T106, T126, T131, T136, T149, T170 |
| SC-006 | Six GCC currencies with exact minor-unit agreement, stable allocation and rejection of every inconsistent submitted amount. | T100, T104, T106, T136, T150, T154, T164, T170 |
| SC-007 | 30 kitchen batches with traceable dispositions and zero repeat original preparation instructions. | T073–T084, T108–T111, T136, T161, T170 |
| SC-008 | 20 synchronization interruptions with automatic recovery and no dependency bypass. | T043–T047, T065, T082–T083, T136, T170 |
| SC-009 | 20 conflict cases covering all five categories, with zero silent overwrites. | T049–T054, T116–T121, T136, T170 |
| SC-010 | Customer and device credit limits respected across branches, cashiers, retries and connected writers. Zero expected drawer cash from credit. | T144–T155, T166, T168, T170 |
| SC-011 | 20 unverified electronic attempts with no premature success, automatic repeat charge or automatic cancellation. | T156–T165, T170 |
| SC-012 | Zero new selling at or beyond verified authority, including restart and backward clock changes. Earlier evidence remains recoverable. | T017–T022, T027, T056–T060, T113–T114, T170 |
| SC-013 | Ten revoked and ten expired cases with zero unauthorized sales and complete protected financial recovery. | T055–T060, T122–T125, T136, T170 |
| SC-014 | Two tenants with two branches each. Zero unauthorized reads, uploads, replays, receipt disclosures, kitchen deliveries or review decisions. | T005–T016, T031–T034, T041–T046, T055–T060, T069–T075, T090–T093, T102, T107, T122–T125, T140–T148, T157–T159, T170 |
| SC-015 | 100 original receipts and 30 copies, permanent unique references and final invoice linkage. | T090, T092, T102–T103, T105–T107, T136, T170 |
| SC-016 | Complete late-action histories, explicit dispositions, both auto-post settings, required-posting rollback, unchanged closures and separate late-sales reporting. | T126–T136, T166–T170, T174–T175 |
| SC-017 | Hosted-service loss visible within ten seconds and exact waiting counts after every acceptance, confirmation and recovery. | T023–T026, T043, T047, T061–T064, T103, T118, T121, T165, T170 |
| SC-018 | All eight width/language combinations, continuous checkout status, no horizontal page overflow, required touch targets and complete internally scrolling phone tables. | T024, T027, T062–T065, T076, T080, T084–T085, T103, T112, T115, T130, T135–T136, T149, T160, T165, T167, T169–T170 |
