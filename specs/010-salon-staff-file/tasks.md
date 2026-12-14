# Tasks — Salon 4.13 — Staff File

**Branch** `feat/salon-4-13`  
**Input** `specs/010-salon-staff-file/`  
**Constitution** `.specify/memory/constitution.md` v1.1.1  
**Review tier** Heavy  
**Prerequisites** [spec.md](./spec.md), [plan.md](./plan.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

## Execution rules

- All paths are relative to the repository root.
- `[P]` identifies tasks with independent file ownership after prerequisites are complete.
- `[US1]` through `[US4]` identify the corresponding stories in `spec.md`.
- Write and run failing tests before implementing each missing behavior. Preserve failure evidence.
- A dependency or infrastructure error does not establish a valid failing regression.
- Use journal-replayed PGlite through `src/lib/db/test-support/replay-migrations.ts` for persistence behavior.
- Seed tenants A and B for each tenant-data boundary.
- Mock only external transports, clocks and realtime delivery where necessary.
- Use disposable local PostgreSQL only for genuine database races PGlite cannot reproduce.
- Never weaken, skip or delete failing assertions.
- Preserve the owner and PM decisions dated 2026-12-13.
- The migration filename remains symbolic until PM assignment.
- Use synthetic fixtures exclusively.
- No production writes, rollout changes, live scheduler registration, deployment or purge.
- Preserve T001–T082 identifiers from the original task set. T083–T086 are additional mandatory work items placed at their actual execution points.

## Mandatory heavy-tier checks

| Check | Required tests | Implementation and acceptance |
|---|---|---|
| Private-attachments path only, no public delivery URL | T021, T038, T039 | T028, T043–T046 |
| Both `ATTACHMENTS_PRIVATE` states | T021, T038 | T028, T046 |
| Scheduler per tenant through `withTenant`, no cross-tenant staff reads | T048, T049 | T053, T055, T058 |
| Narrow, reviewed `SYSTEM_PATH_ALLOWLIST` | T049, T078 | T036, T057, T078 |
| Physical deletion of superseded stored file | T060, T063, T085 | T071, T086, T075 |
| Foreign file dependency rollback | T085 | T069–T071, T086 |
| Normal-trigger permanent deletion | T083, T065 | T084, T072, T075 |
| Same-transaction tenant deletion context | T065, T066 | T072, T073 |
| Read-time i18n and rejection constraints | T004, T007, T050 | T010, T013, T054 |
| Independent reminder windows and late filing | T047, T048, T062 | T052, T053, T069 |
| Persisted 500-row scheduler continuation | T049 | T055, T058 |
| Eight refusal codes across five handlers | T005, T020, T038, T059 | T015, T032, T044, T070 |

## Phase 1 — Setup

**Purpose**

Establish dependencies, approved dispositions, test fixtures and the inherited deletion baseline.

- [ ] T001 Verify the dated owner and PM decisions across `specs/010-salon-staff-file/spec.md`, `plan.md`, `research.md`, `data-model.md`, `quickstart.md`, all six contracts and this task set. Confirm C01 and H01–H06 have explicit implementation and test coverage. Record the actual platform dependency and PM migration assignment when available.
- [ ] T002 [P] Verify dependencies against `package.json` and `jest.config.js`. Read `.agents/skills/ui-sdk/SKILL.md`, `node_modules/@ui-sdk/react/docs/llms.txt`, relevant headings in `node_modules/@ui-sdk/react/docs/core.md`, `node_modules/@ui-sdk/react/docs/rendering.md` and installed Next.js App Router page and route-handler guides under `node_modules/next/dist/docs/`.
- [ ] T003 [P] Prepare synthetic document fixtures in `src/test-utils/file-fixtures.ts`, including valid formats, malformed signatures, MIME conflicts, missing extensions and size boundaries. Establish the two-company identities, shared account, storage fixtures and controlled clocks in `quickstart.md` §3.
- [ ] T083 [US4] Before changing `cascadeDeleteTenant`, `track_storage` or shared storage lifecycle behavior, write and run a baseline regression in `src/lib/billing/__tests__/delete-tenant-staff-documents.pglite.test.ts` using the existing migrated schema and normal triggers. Exercise a real cascade with tracked data and two companies. Confirm `track_storage` remains enabled. Record the actual failure or successful baseline independently of the new staff-document schema.

**Checkpoint**

Dependencies and synthetic fixtures are ready. The normal-trigger baseline has been established.

## Phase 2 — Foundational prerequisites

### Tests first

- [ ] T004 [P] Write failing migration tests in `src/lib/db/__tests__/migration-salon-staff-documents.pglite.test.ts` covering replay, enum values, defaults, checks, indexes, year range, object key integrity, exact MIME/extension pairs, size range, composite FKs, current-row and delivery uniqueness, forced RLS, policy predicates, DML grants and prohibited privileges. Verify unchanged unrelated attachment behavior.
- [ ] T005 [P] Write failing authorization tests in `src/lib/auth/__tests__/staff-document-permissions.pglite.test.ts` for default roles, unrelated permissions, built-in overrides, custom-role inheritance, reset, cache invalidation, owner semantics, module closure, active actor and membership, company scope and salon availability. Cover all eight `FreshPermissionRefusalCode` values against the mapping in `contracts/list-staff.md`.
- [ ] T006 [P] Write failing accounting tests in `src/lib/staff-documents/__tests__/storage.pglite.test.ts` covering effective caps, unavailable authoritative data, exact deltas, usage-row locking, rollback, recalculation and existing trigger privileges.
- [ ] T007 [P] Write failing publication tests in `src/lib/staff-documents/__tests__/reminders.pglite.test.ts` covering recipient integrity, atomic inbox publication, rollback, delivery uniqueness, dismissal independence and exact cleanup. Reject unknown keys, rendered persistence, invalid parameters, missing and surplus properties, wrong types, threshold mismatch, nulls, arrays, empty values and values exceeding 500 characters. Cover the general 500-character boundary separately from the threshold allowlist.
- [ ] T008 [P] Establish only necessary multi-connection quota and recalculation races in `src/lib/staff-documents/__tests__/concurrency.pg.test.ts`. Document why PGlite cannot reproduce each selected race.

### Storage coordination

- [ ] T084 [US4] Review the T083 result and coordinate with the platform lead before touching `track_storage`, `src/lib/files/storage.ts`, `src/lib/files/storage-lifecycle.ts`, `src/lib/utils/file-cleanup.ts` or related shared lifecycle behavior. PR #167 (007, slice 1, ticket A) does not change the cascade or `track_storage`. If T083 reproduces the defect, implement the smallest necessary correction in `src/lib/billing/delete-tenant.ts` or the pending M-413 migration. Preserve billing checks, lock order and normal trigger behavior. If the platform PR merges first, rebase before modifying overlapping helpers. Rerun T083 without disabling any trigger. Record a passing baseline without speculative trigger changes when no defect is reproduced.

**RED checkpoint**

Confirm the intended missing behavior for T004–T008. Complete T083 and the applicable coordination and correction in T084 before shared lifecycle implementation.

### Implementation

- [ ] T009 Define `staff_document_type` and `staff_documents` in `src/lib/db/schema.ts`. Implement the canonical field constraints, defaults, indexes and relationships in `data-model.md` §§2–3 for `staff_documents.id`, `staff_documents.tenant_id`, `staff_documents.user_id`, `staff_documents.document_type`, `staff_documents.expires_on`, `staff_documents.object_key`, `staff_documents.mime_type`, `staff_documents.extension`, `staff_documents.file_size`, `staff_documents.uploaded_by` and `staff_documents.uploaded_at`.
- [ ] T010 Define `staff_document_reminders` in `src/lib/db/schema.ts` according to `data-model.md` §4 for `staff_document_reminders.id`, `staff_document_reminders.tenant_id`, `staff_document_reminders.document_id`, `staff_document_reminders.recipient_user_id`, `staff_document_reminders.recipient_account_id`, `staff_document_reminders.threshold_days`, `staff_document_reminders.notification_id`, `staff_document_reminders.message_key`, `staff_document_reminders.message_params` and `staff_document_reminders.delivered_at`. Implement the fixed key and parameter constraints. Preserve evidence independently of inbox dismissal.
- [ ] T011 Create the single PM-numbered migration in `drizzle/<PM-number>_salon_staff_documents.sql`, matching `drizzle/meta/<PM-number>_snapshot.json` and contiguous `drizzle/meta/_journal.json` entry. Implement `data-model.md` §§2–6, named constraints, indexes, standard forced tenant RLS, DML grants and revocations. Include no independent transaction boundaries, attachment changes, restrictive policies or unrelated backfills.
- [ ] T012 Extend the pending M-413 migration with transactional retained-byte accounting and both storage recalculation function definitions. Implement `data-model.md` §5 `tenant_usage.file_storage_bytes` with exact integer changes, final cap enforcement, consistent locking and preserved unrelated contributions. Incorporate the tested minimal storage-trigger correction from T084 when required. Preserve function privileges.
- [ ] T013 Implement atomic publication and matching cleanup triggers in `drizzle/<PM-number>_salon_staff_documents.sql` according to `data-model.md` §5 for `account_notifications.id`, `account_notifications.account_id`, `account_notifications.type`, `account_notifications.title`, `account_notifications.message`, `account_notifications.link`, `account_notifications.is_read`, `account_notifications.read_at`, `account_notifications.metadata` and `account_notifications.created_at`. Store translation keys and validated parameters only. Validate recipient and revision integrity, derive the fixed destination, pin privileged search paths, qualify references and revoke direct execution from `PUBLIC` and `app_user`.
- [ ] T014 Add `manageStaffDocuments` to `src/lib/auth/roles.ts` and map it to `hr` in `src/lib/auth/require-fresh-permission.ts`. Apply `data-model.md` §5 for `role_permission_overrides.permission_key`, `role_permission_overrides.role`, `role_permission_overrides.custom_role_id`, `role_permission_overrides.is_granted` and `module_access.module_key`. Preserve owner behavior, override precedence, resets and refresh.
- [ ] T015 Implement shared access and feature types in `src/lib/staff-documents/access.ts` and `src/lib/staff-documents/types.ts`. Apply `authWithCompany`, tenant wrappers, `requireCompanyScreen(scopeOf(session))`, current actor and membership checks, fresh permission, enabled HR and salon availability. Implement one exhaustive typed adapter for the eight refusal codes in `contracts/list-staff.md`. Preserve `COMPANY_SCOPE_REQUIRED` as `reason` and reject unauthorized work before protected processing.
- [ ] T016 Verify the complete pending migration against the migration, RLS, grants and accounting suites. Run `npm run db:generate` and confirm no unintended schema differences. Rerun T004–T008 and the normal-trigger baseline. Confirm all applicable foundational tests pass.

**Checkpoint**

New tables are isolated, descriptor constraints are enforced, role defaults work, the inherited cascade baseline is understood and foundational persistence tests pass.

## Phase 3 — User Story 1 — Maintain staff documents (P1)

**Goal**

Authorized salon HR users can select staff, upload supported documents and review persistent expiry status.

### Tests first

- [ ] T017 [P] [US1] Write failing tests in `src/lib/staff-documents/__tests__/expiry.test.ts` for all five statuses, `D` values 31, 30, 29, 8, 7, 6, 1, 0 and −1, Gregorian years `0001–9999`, invalid year `0000`, impossible dates, leap years, month-end, year-end, midnight, daylight-saving transitions and `Asia/Kuwait` fallback.
- [ ] T018 [P] [US1] Write failing validation tests in `src/lib/staff-documents/__tests__/upload-validation.test.ts` covering the complete quickstart §6 matrix, actual byte limits, B3 detection, canonical JPEG aliases, MIME conflict, extension mismatch, duplicate fields, extra files and prohibited caller-controlled fields.
- [ ] T019 [P] [US1] Write failing two-tenant persistence tests in `src/lib/staff-documents/__tests__/documents.pglite.test.ts` for active user-only filing, independent types, historical expiry, missing payroll profiles, branch changes, occupied slots, duplicate submissions, inactive staff, foreign identifiers and reload persistence.
- [ ] T020 [P] [US1] Write failing tests in `src/app/api/hr/staff-documents/__tests__/routes.pglite.test.ts` for all three initial contracts, deterministic pagination, search, filters, response projections, two slots, successful creation, no-store caching and refusal before multipart. Exercise all eight shared refusal mappings on selection, current file and upload.
- [ ] T021 [P] [US1] Extend `src/lib/staff-documents/__tests__/storage.pglite.test.ts` with failing application checks for authoritative quota, `402 STORAGE_LIMIT`, unavailable information, exact retained bytes and cache invalidation. Run both attachment rollout settings. Assert private-attachments transport only, no public URL generation, no public write fallback, no generic deduplication and distinct objects for identical bytes across tenants.
- [ ] T022 [P] [US1] Write failing reconciliation tests in `src/lib/staff-documents/__tests__/cleanup.pglite.test.ts` for interrupted uploads, uncertain commits, busy locks, last-modified age, referenced content, invalid or foreign ownership, bounded 500-object pages, continuation persistence and retryable storage errors.
- [ ] T023 [P] [US1] Write failing upload-audit tests in `src/lib/staff-documents/__tests__/audit.pglite.test.ts` for tenant-qualified actor, revision, action, timestamp, null generic fields, privacy and rollback.
- [ ] T024 [P] [US1] Write failing tests in `src/lib/navigation/__tests__/staff-documents.test.ts` for salon availability, Employees entry, effective overrides, document-only HR landing, company scope, module closure, unresolved permissions and unchanged unrelated navigation.
- [ ] T025 [P] [US1] Write failing component tests in `src/app/c/[slug]/hr/staff-documents/__tests__/StaffFile.test.tsx` covering Arabic and English, staff selection, inactive state, independent slots, filing workflow, tenant formatting, textual statuses, loading, empty, unauthorized, unavailable, validation and successful states.

**RED checkpoint**

Run T017–T025 by exact path before implementing their corresponding behavior.

### Implementation

- [ ] T026 [US1] Implement strict Gregorian civil-date parsing and tenant-local status calculation in `src/lib/staff-documents/expiry.ts`. Reuse `src/i18n/formatting.ts` and `src/lib/utils/date-format.ts`. Implement `data-model.md` §§3 and 7 for `staff_documents.expires_on`. Apply the 30-day display window independently of reminders.
- [ ] T027 [US1] Implement strict list, identifier and upload schemas in `src/lib/validation/schemas/staff-documents.ts`. Reuse `validateFile` and B3 with required extension matching. Preserve `INVALID_FILE_TYPE` and `FILE_TYPE_MISMATCH`. Apply `data-model.md` §3 for `staff_documents.document_type`, `staff_documents.expires_on`, `staff_documents.file_size`, `staff_documents.mime_type` and `staff_documents.extension`.
- [ ] T028 [US1] After T084 coordination, implement private storage in `src/lib/staff-documents/storage.ts`, `src/lib/files/r2.ts` and applicable shared storage adapters. Implement `data-model.md` §3 `staff_documents.object_key`. Generate immutable UUID-based private keys, support key-only writes without public URL generation, ensure identical behavior for both rollout states and exclude the namespace from public storage, deduplication and unrelated slug deletion.
- [ ] T029 [US1] Implement bounded reconciliation in `src/lib/staff-documents/cleanup.ts` and paged object listing in `src/lib/files/r2.ts`. Apply `data-model.md` §9 with last-modified information, 500-object pages, a conservative background age, bounded storage requests and shared advisory locks. Preserve ambiguous, busy, referenced and foreign objects. Integrate final platform cleanup through T086.
- [ ] T030 [US1] Implement transaction-aware auditing in `src/lib/staff-documents/audit.ts` using applicable conventions from `src/lib/files/audit.ts`. Follow `data-model.md` §5 for `file_audit_logs.tenant_id`, `file_audit_logs.user_id`, `file_audit_logs.file_id`, `file_audit_logs.file_name`, `file_audit_logs.action`, `file_audit_logs.details` and `file_audit_logs.created_at`. Propagate failures.
- [ ] T031 [US1] Implement tenant-qualified staff selection, current slots and initial filing in `src/lib/staff-documents/documents.ts`. Reuse effective cap and quota infrastructure. Lock the staff row, confirm active staff and missing slot, perform uncached projected usage checks, stage private bytes and insert the revision and audit atomically. Integrate immediate reminders through T053.
- [ ] T032 [US1] Implement `src/app/api/hr/staff-documents/route.ts`, `src/app/api/hr/staff-documents/[userId]/route.ts` and initial POST in `src/app/api/hr/staff-documents/[userId]/upload/route.ts`. Enforce the shared mapping, bounded form handling, deterministic pagination, safe projections, explicit tenant conditions and private no-store headers.
- [ ] T033 [US1] Integrate effective company-only navigation in `src/lib/navigation/module-sidebar.ts`, `src/lib/workspace/shortcut-catalog.ts`, `src/components/pospay/TenantShell.tsx`, `src/components/layout/ModuleSidebar.tsx`, `src/components/layout/Navbar.tsx`, `src/app/c/[slug]/hr/employees/page.tsx` and `src/app/c/[slug]/settings/role-permissions/page.tsx`. Support a document-only HR landing without a new module flag.
- [ ] T034 [US1] Add localized permission, navigation, type, status, upload and refusal messages in `messages/ar/staff.json`, `messages/en/staff.json`, `messages/ar/nav.json`, `messages/en/nav.json`, `messages/ar/settings.json` and `messages/en/settings.json`.
- [ ] T035 [US1] Build `src/app/c/[slug]/hr/staff-documents/page.tsx` and `src/app/c/[slug]/hr/staff-documents/StaffFile.tsx` using `CompanyScopeGuard`, effective permissions and ui-sdk. Implement paginated selection, upload, independent slots, accessible textual states, Gregorian dates, Latin digits, tenant formatting, internal table scrolling and required touch targets.
- [ ] T036 [US1] Register the first three handlers as `C` in `src/lib/branches/scope-coverage.ts`. Register only genuine new system callers. Regenerate `src/lib/navigation/company-only.ts` through `scripts/generate-company-only.mjs`. Keep ordinary staff handlers outside system and raw database allowlists.
- [ ] T037 [US1] Rerun T017–T025 and execute `quickstart.md` §§4–6 and the status portion of §11. Verify all valid associations, all refused files, zero retained invalid charges and SC-001 timing across at least ten representative trials with individual durations.

**Checkpoint**

Filing and status behavior are independently demonstrable. Full station acceptance additionally requires protected download, immediate reminders and final lifecycle integration.

## Phase 4 — User Story 2 — Review documents securely (P1)

### Tests first

- [ ] T038 [P] [US2] Extend `src/app/api/hr/staff-documents/__tests__/routes.pglite.test.ts` with failing download tests for valid and inactive subjects, all eight fresh-permission refusals, exact bytes, generated filenames, content length, MIME, no-store, nosniff, missing and foreign identifiers, stale links, revocation, both privacy rollout states, missing objects and audit failure.
- [ ] T039 [P] [US2] Write failing isolation tests in `src/app/api/hr/staff-documents/__tests__/generic-files.pglite.test.ts` for list, search, preview, retrieval, linking, copying, movement, deletion, thumbnails, collections, versions and restoration. Verify no generic row is created during ordinary filing and no private namespace reuse is permitted.
- [ ] T040 [P] [US2] Extend `src/lib/auth/__tests__/staff-document-permissions.pglite.test.ts` with operation-level tests for ordinary employees, unrelated permissions, revoked overrides, disabled modules, inactive actors, membership changes, scoped actors and unavailable station context.
- [ ] T041 [P] [US2] Extend `src/lib/staff-documents/__tests__/audit.pglite.test.ts` with failing download tests requiring a committed audit before byte release and no successful audit after failed object retrieval.
- [ ] T042 [P] [US2] Extend `src/app/c/[slug]/hr/staff-documents/__tests__/StaffFile.test.tsx` with failing download, revoked access, unavailable content, inactive review and localized recovery tests.

**RED checkpoint**

Confirm intended failures in T038–T042.

### Implementation

- [ ] T043 [US2] Implement protected retrieval in `src/lib/staff-documents/documents.ts`, `storage.ts`, `access.ts` and `audit.ts`. Resolve tenant/user/revision together, validate the private key, buffer bounded content, recheck permission and current revision and commit the download audit before releasing bytes.
- [ ] T044 [US2] Implement `src/app/api/hr/staff-documents/[userId]/[documentId]/download/route.ts` using the common authorization adapter and download contract. Return generated filenames, canonical MIME, length, private no-store and nosniff. Return controlled JSON failures without exposed storage locators. Register disposition `C`.
- [ ] T045 [US2] Integrate authenticated downloads and accessible recovery in `src/app/c/[slug]/hr/staff-documents/StaffFile.tsx`, `messages/ar/staff.json` and `messages/en/staff.json`. Preserve confidential behavior in applicable storage and attachment access integrations. Regenerate company-only navigation.
- [ ] T046 [US2] Rerun T038–T042 and execute `quickstart.md` §§7–8 and 14. Require passing private-only tests with rollout enabled and disabled, distinct objects, immediate revocation and zero unauthorized application disclosure. Record bucket/CDN policy separately under Not verified. Do not change production configuration.

**Checkpoint**

SC-007 application behavior is covered in both rollout states. Deployed privacy evidence remains operational.

## Phase 5 — User Story 3 — Receive advance expiry alerts (P2)

### Tests first

- [ ] T047 [P] [US3] Extend `src/lib/staff-documents/__tests__/expiry.test.ts` with failing tests for independent thresholds, previously delivered thresholds, ordinary progression, late uploads, `D = 1` immediately before midnight, a date transition before publication and suppression at `D ≤ 0`.
- [ ] T048 [P] [US3] Extend `src/lib/staff-documents/__tests__/reminders.pglite.test.ts` with failing tests for upload-time evaluation at 7, 6 and 1 days, no direct cron dependency, both outstanding thresholds, immediate publication rollback, distinct recipient accounts, fresh overrides, scope, active membership, account linkage, disabled HR, inactive subjects, unavailable companies, absent recipients, later eligibility, offline persistence, retries, restart, reading and dismissal.
- [ ] T049 [P] [US3] Write failing tests in `src/app/api/cron/__tests__/staff-document-expiry.pglite.test.ts` for authentication before work, rejected processing overrides, ascending `(tenant_id, id)` order, batches of 500, at least 1,001 documents in A plus B, persisted continuation, crash before commit, replay after commit, sweep restart, failed-tenant continuation and bounded cleanup. Instrument separate `withTenant` contexts and assert no cross-tenant document or recipient reads. Verify narrow system callers, reserved progress protection, aggregate-only responses and post-commit refresh.
- [ ] T050 [P] [US3] Write failing tests in `src/components/account/__tests__/staff-document-notification.test.tsx` and the account notification read integration exercised by `src/lib/staff-documents/__tests__/reminders.pglite.test.ts` for persisted translation keys, exact safe parameters, read-time language changes, Arabic fallback, malformed-descriptor handling, unchanged unrelated notifications, minimal realtime payloads, expected-company verification and fresh destination authorization.
- [ ] T051 [P] [US3] Extend `src/lib/staff-documents/__tests__/concurrency.pg.test.ts` wherever genuine independent transactions are required. Prove overlapping scheduler and upload-time evaluation cannot create duplicate claims or inbox rows. Prove concurrent checkpoint writers cannot lose successful progress.

**RED checkpoint**

Confirm the intended missing reminder, rendering and progress behavior. Serialize edits to the shared T048/T050 reminder suite.

### Implementation

- [ ] T052 [US3] Implement independent threshold selection in `src/lib/staff-documents/expiry.ts` using `data-model.md` §7 and `research.md` §10. Apply `1 ≤ D ≤ threshold` independently for 30 and 7, preserve the 30-day display rule and exclude today and past dates.
- [ ] T053 [US3] Implement the shared transactional evaluator in `src/lib/staff-documents/reminders.ts` and recipient checks in `src/lib/staff-documents/access.ts`. Implement `data-model.md` §4 for `staff_document_reminders.threshold_days`, `staff_document_reminders.message_key` and `staff_document_reminders.message_params`. Resolve active recipients through their own scope and fresh permission. Lock and revalidate the revision and date. Integrate immediate evaluation for `1 ≤ D ≤ 7` into `src/lib/staff-documents/documents.ts` using the already-open filing transaction.
- [ ] T054 [US3] Implement read-time i18n in `src/app/api/account/notifications/route.ts` through existing locale resources and `src/lib/notifications/account-locale.ts`. Add window-specific title and message translations to `messages/ar/staff.json` and `messages/en/staff.json`. Validate persisted descriptors and provide safe Arabic fallback. Integrate post-commit `broadcastAccountChange` through `src/lib/websocket/broadcast.ts`. Preserve other inbox types and delivery evidence.
- [ ] T055 [US3] Implement `src/lib/staff-documents/scheduler.ts` and `src/app/api/cron/staff-document-expiry/route.ts` using `src/lib/security/internal-secret.ts`, `src/lib/db/system-tenant.ts` and `src/lib/db/tenant-context.ts`. Follow `data-model.md` §§5 and 10 for `system_settings.key`, `system_settings.value` and `system_settings.updated_at`. Reserve checkpoint records from ordinary reads and writes in `src/app/api/sys-control/settings/route.ts`. Authenticate before work, enumerate company IDs only, process through separate `withTenant` calls, use 500-row keyset pages, persist committed positions and failed-tenant retry positions, coordinate overlapping invocations, resume reconciliation and return the documented aggregate outcomes.
- [ ] T056 [US3] Implement protected reminder navigation in `src/components/account/NotificationDropdown.tsx` and `src/app/c/[slug]/login/page.tsx`. Establish the intended authenticated company context, accept only the fixed destination, verify the tenant and reopen the authorized staff-file screen with current state.
- [ ] T057 [US3] Register the scheduler under category `cron` in `src/__tests__/fixtures/tenant-isolation-allowlist.json` with a narrow reviewed reason. Register actual system callers in `SYSTEM_PATH_ALLOWLIST` in `src/lib/branches/scope-coverage.ts`. Synchronize applicable application paths with `eslint-rules/no-system-tenant-in-app.js`. Document hourly invocation, continuation, retry, operational monitoring and separate authorization in `docs/pospay/DEPLOY_DOKPLOY.md`.
- [ ] T058 [US3] Rerun T047–T051 and execute `quickstart.md` §§11–13. Demonstrate late filing before midnight, suppression on expiry day, exactly one claim per eligible threshold, multiple 500-row batches, restart from persisted progress, independent tenant recovery, no cross-tenant reads, read-time translation and correct company navigation. Record local scheduler evidence separately from live registration.

**Checkpoint**

Controlled evidence covers SC-004, SC-005, H01–H03 and tenant-local scheduler isolation. Live execution remains an operational item.

## Phase 6 — User Story 4 — Renew or remove documents (P3)

### Tests first

- [ ] T059 [P] [US4] Extend `src/app/api/hr/staff-documents/__tests__/routes.pglite.test.ts` with failing replacement and removal contract tests covering explicit confirmation, all eight shared refusal mappings for DELETE and replacement, `200`, `204`, exact missing-versus-changed revision behavior, inactive restriction, foreign identifiers and repeated deletion.
- [ ] T060 [P] [US4] Extend `src/lib/staff-documents/__tests__/documents.pglite.test.ts` with failing tests for immutable new revision UUIDs, one current slot, old-link invalidation, superseded stored-file removal, failed validation, storage failure, database rollback, stale writes, inactive retention and second-tenant preservation.
- [ ] T061 [P] [US4] Extend `src/lib/staff-documents/__tests__/storage.pglite.test.ts` with failing checks for larger, smaller and same-size renewals, net quota credit, repeated removal, unchanged failed mutations and both recalculation functions after successful changes.
- [ ] T062 [P] [US4] Extend `src/lib/staff-documents/__tests__/reminders.pglite.test.ts` with failing tests for removal of obsolete claims and inbox records, independent eligibility for a new revision, immediate renewal evaluation within seven days, rollback preservation, inactive staff and reactivation.
- [ ] T063 [P] [US4] Extend `src/lib/staff-documents/__tests__/cleanup.pglite.test.ts` with failing storage-backed checks proving the superseded object exists before replacement, remains until commit and is physically absent afterward when unreferenced. Verify replacement bytes remain readable. Cover rollback, uncertain results, surviving references, malformed and foreign keys, interrupted cleanup and reconciliation after tenant deletion.
- [ ] T064 [P] [US4] Extend `src/lib/staff-documents/__tests__/audit.pglite.test.ts` with failing replacement and removal tests. Require `documentId` and `previousDocumentId` on replacement, forbid an unnecessary previous identifier on other actions, verify actor, timestamp, privacy and atomic rollback.
- [ ] T065 [P] [US4] Extend the T083 baseline in `src/lib/billing/__tests__/delete-tenant-staff-documents.pglite.test.ts` with real staff documents and reminders. Keep all normal `track_storage` triggers enabled. Observe target `app.tenant_id` before staff queries, the same transaction identity through rollback and commit, effective tenant isolation, explicit cleanup, preserved shared accounts, financial history, unchanged B, no pooled context leakage and absence of the individual 0161 guard.
- [ ] T066 [P] [US4] Write failing account company-deletion tests in `src/app/api/account/companies/__tests__/delete-staff-documents.pglite.test.ts` exercising the existing replica-mode transaction. Verify local tenant context before staff access, same transaction identity, explicit notification/reminder/document/audit cleanup, rollback, post-commit removal, failed cleanup recovery, no individual dependency guard and unchanged B.
- [ ] T067 [P] [US4] Extend `src/app/c/[slug]/hr/staff-documents/__tests__/StaffFile.test.tsx` with failing renewal, removal, confirmation, cancellation, stale recovery, foreign dependency conflict, inactive staff, accessible dialog and localized success tests.
- [ ] T068 [P] [US4] Extend `src/lib/staff-documents/__tests__/concurrency.pg.test.ts` for genuine simultaneous replacement, replacement-versus-removal, reminder-versus-renewal and upload-versus-cleanup races requiring independent PostgreSQL connections.

### Platform integration tests

- [ ] T085 [US4] After rebasing onto PR #167 (007, slice 1, ticket A), inspect `src/app/api/work-orders/[id]/route.ts`, `src/lib/utils/file-cleanup.ts`, `src/lib/files/storage-lifecycle.ts`, `src/lib/files/storage.ts`, `src/lib/files/dedup-candidate.ts` and `src/lib/files/attachment-access.ts`. Verify the final platform migration number and `pospay_file_row_has_foreign_dependencies`. Add failing integrated tests in `src/app/api/hr/staff-documents/__tests__/generic-files.pglite.test.ts`, `src/app/api/hr/staff-documents/__tests__/routes.pglite.test.ts` and `src/lib/staff-documents/__tests__/cleanup.pglite.test.ts`. Cover no associated row, authorized associated rows, foreign dependency in B, all-row authorization before deletion, `409 FOREIGN_FILE_DEPENDENCIES` for replacement and removal, complete rollback, staged-object recovery, unchanged B, no pre-commit deletion, ownership recognition and actual successful removal after dependencies are cleared.

**RED checkpoint**

Confirm T059–T068 and T085 establish the intended missing lifecycle behavior. Run T085 after the independent tests touching the same files. Do not claim final platform integration using the pre-rebase cleanup implementation.

### Implementation

- [ ] T069 [US4] Implement replacement and removal validation in `src/lib/validation/schemas/staff-documents.ts`. Extend `src/lib/staff-documents/documents.ts`, `audit.ts` and `reminders.ts` with staff-row locking, expected revisions, active-subject rules, projected usage, private staging, revalidation, atomic obsolete reminder cleanup, independent immediate reminder evaluation, mandatory replacement audit and immutable revision changes.
- [ ] T070 [US4] Complete replacement POST in `src/app/api/hr/staff-documents/[userId]/upload/route.ts` and DELETE in `src/app/api/hr/staff-documents/[userId]/[documentId]/route.ts`. Apply the confirmation, lookup, locked recheck and conflict contracts. Map `FOREIGN_FILE_DEPENDENCIES` after rollback. Register the fifth person-facing handler as `C`.
- [ ] T071 [US4] Complete post-commit processing in `src/lib/staff-documents/cleanup.ts`, `src/lib/staff-documents/storage.ts` and `src/lib/db/storage-quota.ts`. Invalidate usage caches, refresh affected inboxes, preserve recoverable staged and released objects after failures and prevent physical deletion before commit.
- [ ] T086 [US4] Integrate the rebased shared lifecycle in `src/lib/staff-documents/documents.ts`, `cleanup.ts`, `src/lib/utils/file-cleanup.ts`, `src/lib/files/storage-lifecycle.ts`, `src/lib/files/storage.ts` and applicable attachment-access and deduplication adapters. Use `releaseDocumentFiles(tx, tenantId, attachedToType, attachedToId, authorize)` inside the tenant transaction for applicable associated file rows. Require `requireCompanyScreen`, fresh `manageStaffDocuments` and matching tenant and document association in `authorize(row)`. Propagate `Error('FOREIGN_FILE_DEPENDENCIES')` for complete rollback. Pass each returned locator and the superseded dedicated private locator to `deleteObjectIfUnreferenced` after commit. Extend ownership validation for the reserved UUID namespace, include tenant-qualified staff references in the recount and redact staff locators in diagnostics. Preserve other platform namespaces. Rerun T085.
- [ ] T072 [US4] Implement the narrowly scoped existing-transaction tenant execution form in `src/lib/db/tenant-context.ts` and integrate `src/lib/billing/delete-tenant.ts`. After locking the verified tenant, establish `SET LOCAL app.tenant_id` through parameterized `set_config('app.tenant_id', tenantId, true)` before any staff-document read or write. Preserve explicit tenant predicates, application-role isolation for feature DML, system branch scope, the same transaction, billing checks and normal triggers. Capture keys and matching notification identities, remove dependent records in order and finalize usage after tracking activity. Never call the individual file dependency guard during tenant deletion.
- [ ] T073 [US4] Integrate the same approved tenant execution form into `src/app/api/account/companies/route.ts` using its existing `adminClient` transaction. Set local target tenant context before staff access. Preserve financial checks and replica-mode behavior. Explicitly remove captured matching notifications, claims, documents and audits before the generic sweep. Use no second connection or independent commit. Perform guarded cleanup and surviving-account refresh after commit only.
- [ ] T074 [US4] Implement replacement, removal and conflict recovery in `src/app/c/[slug]/hr/staff-documents/StaffFile.tsx`, `messages/ar/staff.json` and `messages/en/staff.json`. Require explicit confirmation, reload current state after conflict, support `FOREIGN_FILE_DEPENDENCIES`, prevent inactive renewal and retain authorized review and removal. Regenerate company-only navigation.
- [ ] T075 [US4] Rerun T059–T068, T083 and T085, then execute `quickstart.md` §§9–10 and 14–15. Verify both deletion workflows, transaction-local tenant context, physical superseded-file removal, post-commit failure recovery, dependency rollback, audit, exact accounting and preservation of the previous revision in every failed replacement case.

**Checkpoint**

SC-008, SC-009 and SC-011 have direct evidence. Both permanent deletion paths and platform file release are independently verified.

## Phase 7 — Polish and cross-cutting verification

- [ ] T076 [P] Execute `quickstart.md` §16 in Arabic RTL and English LTR at 390, 820, 1024 and 1440 px across changed HR, permission, notification and login screens. Verify minimum 44 × 44 px targets below 1024 px, internal table scrolling, preserved columns, smaller phone text, keyboard focus, accessible labels, Gregorian dates, Latin digits and no page overflow.
- [ ] T077 [P] Verify translation completeness and ui-sdk adoption in `src/app/c/[slug]/hr/staff-documents/StaffFile.tsx`, `src/app/c/[slug]/hr/employees/page.tsx`, `src/app/c/[slug]/settings/role-permissions/page.tsx`, `src/app/c/[slug]/login/page.tsx`, `src/components/account/NotificationDropdown.tsx`, `src/components/layout/ModuleSidebar.tsx`, `src/components/layout/Navbar.tsx` and `src/components/pospay/TenantShell.tsx`. Preserve existing component props and exports.
- [ ] T078 [P] Verify the full route and database inventory with `src/__tests__/tenant-isolation-inventory.test.ts`, `src/__tests__/branch-scope-ratchet.test.ts`, `src/__tests__/company-only-ratchet.test.ts`, `src/__tests__/rls-coverage.test.ts` and `src/lib/db/__tests__/tenant-isolation.pglite.test.ts`. Assert exactly five company-only staff handlers, reviewed cron and system paths, no ordinary HR system caller, no broad privileged access, no new RLS exemption, no unfiltered staff reads and no cross-tenant scheduler queries. Verify reviewed platform lifecycle callers remain synchronized.
- [ ] T079 Verify `drizzle/<PM-number>_salon_staff_documents.sql`, matching snapshot and `drizzle/meta/_journal.json` after rebase. Confirm actual contiguous numbering, platform guard availability, strictly increasing timestamps, transactional compatibility, preserved grants, clean generation, from-empty replay, no applied migration edits and no unrelated data changes.
- [ ] T080 Run the focused feature and regression commands below using exact paths and `--maxWorkers=2 --runTestsByPath`. Run justified local PostgreSQL races separately. Record actual failures and rerun after correction.
- [ ] T081 Run the complete constitutional gates. Require zero TypeScript errors, zero ESLint errors, successful migration validation and passing Jest CI. Rerun any load-only failure independently and disclose it.
- [ ] T082 Complete the evidence matrix in `quickstart.md` §§18–19 for SC-001 through SC-011. Record migration number, migration scope, platform integration head, actual gate results, real concurrency evidence, normal-trigger cascade, both deletion paths, both privacy settings, physical replacement cleanup, permission mappings, scheduler continuation and isolated read-time i18n. Place bucket privacy, production rollout and external scheduler evidence under Not verified until confirmed. Follow the constitution and `docs/pospay/PIPELINE.md` for lead-owned delivery and independent heavy review.

## Dependencies and execution order

### Phase dependencies

| Phase | Required predecessors | Completion |
|---|---|---|
| Setup | None | T001–T003 and T083 |
| Foundational | Setup and PM numbering for migration creation | T004–T016 and T084 |
| US1 | Foundational | T037 |
| US2 | US1 document primitives | T046 |
| US3 | US1 filing and date primitives | T058 |
| US4 | US1, US2, US3 and integrated platform helpers for T085–T086 | T075 |
| Polish | All stories | T082 |

### Task dependencies

| Tasks | Required predecessors |
|---|---|
| T002–T003 | T001 |
| T083 | T002–T003, before storage-trigger or shared lifecycle correction |
| T004–T008 | T001–T003 |
| T084 | T083 and platform coordination before touching shared behavior |
| T009–T010 | Foundational failing tests |
| T011 | T009–T010 and PM migration assignment |
| T012–T013 | T011 and applicable T084 correction, serialized migration edits |
| T014–T015 | Authorization failing tests, T014 before T015 |
| T016 | T009–T015 and applicable T084 correction |
| T017–T025 | T016 |
| T026–T030 | US1 failing tests and T084 coordination where shared storage is involved |
| T031 | T026–T030 |
| T032 | T031 |
| T033–T035 | T015 and T032 |
| T036–T037 | T032–T035 |
| T038–T042 | US1 access primitives |
| T043–T046 | US2 failing tests and sequential integration |
| T047–T051 | T016, T026 and T031 |
| T052–T057 | US3 failing tests and sequential evaluator integration |
| T058 | T052–T057 |
| T059–T068 | T037, T046 and T058 |
| T085 | Platform rebase and relevant independent US4 test preparation |
| T069–T071 | US4 failing tests |
| T086 | T085, T069–T071 and platform coordination |
| T072–T073 | T065–T066, T083–T084 and the approved same-transaction design |
| T074–T075 | T069–T073 and T086 |
| T076–T078 | Completed story checkpoints |
| T079–T082 | T076–T078, then sequential final verification |

### Migration dependency

The PM assigns M-413 in actual merge order.

The station SQL, journal and snapshot form one migration. Incorporate trigger definitions, accounting changes and any required tested database correction before applying the migration.

Confirm the integrated platform guard function and final migration number after rebase.

Never alter an applied migration or independently renumber the platform migration.

### Platform dependency

Independent story preparation can proceed before platform integration.

The final guarded per-document release and post-commit cleanup verification require the integrated platform helper contract.

The inherited `cascadeDeleteTenant` regression belongs to 4.13 and must not wait for an unrelated platform cascade fix.

### Test-first dependency

Each failing-test checkpoint precedes the corresponding missing implementation.

Earlier passing acceptance assertions remain active through subsequent phases.

Record the T083 baseline before changing trigger behavior. Do not use a trigger-disabled-only fixture to establish acceptance.

## Parallel execution examples

| Group | Independent task preparation |
|---|---|
| Setup | T002, T003 |
| Foundational tests | T004–T008 |
| US1 tests | T017–T025 |
| US2 tests | T038–T042 |
| US3 tests | T047–T049 and T051, followed by shared-suite portions of T050 |
| US4 tests | T059–T068 before shared-suite T085 edits |
| Polish | T076–T078 |

Serialize edits to the schema, pending migration, shared domain modules, lifecycle helpers, translation files, manifests and shared test files.

## Verification gates

### TypeScript, ESLint and migration validation

```shell
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
```

### Normal-trigger baseline

```shell
npx jest --ci --maxWorkers=2 --runTestsByPath src/lib/billing/__tests__/delete-tenant-staff-documents.pglite.test.ts
```

### Focused database, authorization and domain tests

```shell
npx jest --ci --maxWorkers=2 --runTestsByPath src/lib/db/__tests__/migration-salon-staff-documents.pglite.test.ts src/lib/auth/__tests__/staff-document-permissions.pglite.test.ts src/lib/staff-documents/__tests__/expiry.test.ts src/lib/staff-documents/__tests__/upload-validation.test.ts src/lib/staff-documents/__tests__/documents.pglite.test.ts src/lib/staff-documents/__tests__/storage.pglite.test.ts src/lib/staff-documents/__tests__/cleanup.pglite.test.ts src/lib/staff-documents/__tests__/reminders.pglite.test.ts src/lib/staff-documents/__tests__/audit.pglite.test.ts
```

### Focused routes and deletion tests

```shell
npx jest --ci --maxWorkers=2 --runTestsByPath src/app/api/hr/staff-documents/__tests__/routes.pglite.test.ts src/app/api/hr/staff-documents/__tests__/generic-files.pglite.test.ts src/app/api/cron/__tests__/staff-document-expiry.pglite.test.ts src/lib/billing/__tests__/delete-tenant-staff-documents.pglite.test.ts src/app/api/account/companies/__tests__/delete-staff-documents.pglite.test.ts
```

### Focused navigation and UI tests

```shell
npx jest --ci --maxWorkers=2 --runTestsByPath src/lib/navigation/__tests__/staff-documents.test.ts "src/app/c/[slug]/hr/staff-documents/__tests__/StaffFile.test.tsx" src/components/account/__tests__/staff-document-notification.test.tsx
```

### Existing regression suites

```shell
npx jest --ci --maxWorkers=2 --runTestsByPath src/__tests__/migrations-from-empty.pglite.test.ts src/__tests__/migrations-integrity.test.ts src/__tests__/tenant-isolation-inventory.test.ts src/__tests__/rls-coverage.test.ts src/__tests__/branch-scope-ratchet.test.ts src/__tests__/company-only-ratchet.test.ts src/lib/db/__tests__/app-user-grants.pglite.test.ts src/lib/db/__tests__/tenant-isolation.pglite.test.ts src/lib/db/__tests__/branches-rls.pglite.test.ts src/lib/auth/__tests__/require-fresh-permission.pglite.test.ts src/lib/navigation/__tests__/module-sidebar.salon.test.ts src/lib/uploads/__tests__/file-signature.test.ts src/lib/billing/__tests__/delete-tenant-salon-commissions.pglite.test.ts
```

### Post-rebase platform regression

Run after integrating the platform PR and confirming its actual test paths.

```shell
npx jest --ci --maxWorkers=2 --runTestsByPath src/app/api/__tests__/tenant-refs-storage-lifecycle.pglite.test.ts src/app/api/hr/staff-documents/__tests__/generic-files.pglite.test.ts src/app/api/hr/staff-documents/__tests__/routes.pglite.test.ts src/lib/staff-documents/__tests__/cleanup.pglite.test.ts
```

### Genuine concurrency tests

Use disposable local PostgreSQL only when PGlite cannot reproduce the corresponding race.

```shell
npx jest --ci --maxWorkers=2 --runTestsByPath src/lib/staff-documents/__tests__/concurrency.pg.test.ts
```

### Complete constitutional Jest gate

```shell
npx jest --ci
```

Focused suites supplement the complete Jest CI gate.

## Implementation strategy

1. Verify the inherited normal-trigger deletion behavior.
2. Establish schema, isolation, permissions and transactional integrity.
3. Deliver filing and independent expiry statuses.
4. Deliver authenticated review and private storage behavior.
5. Deliver immediate and scheduled reminders with persisted continuation.
6. Integrate the platform file-release contract and complete renewal, removal and permanent deletion.
7. Complete acceptance evidence and constitutional gates.

The P1 filing and review experience can be demonstrated locally after its story checkpoints. Full release requires the complete station acceptance matrix and applicable operational verification.

## Delivery ownership

- Implementers do not commit.
- The lead owns integration, verification and commits.
- The PM owns migration numbering and merge coordination.
- The platform lead coordinates overlapping shared storage lifecycle changes.
- Apply the constitution's independent heavy review requirements.
- Keep production configuration, scheduling and deployment under separate authorization.

## Not verified

The delivery report must retain these items until actual evidence exists:

- Deployed bucket and CDN anonymous-access denial.
- Production `ATTACHMENTS_PRIVATE` configuration, reserved to the owner.
- External scheduler registration and sustained execution.
- Actual post-rebase platform migration position and integration results.
- Implementation, automated gates and manual acceptance outcomes.

## Task summary

| Phase | Tasks | Count |
|---|---|---:|
| Setup | T001–T003, T083 | 4 |
| Foundational | T004–T016, T084 | 14 |
| US1 | T017–T037 | 21 |
| US2 | T038–T046 | 9 |
| US3 | T047–T058 | 12 |
| US4 | T059–T075, T085–T086 | 19 |
| Polish | T076–T082 | 7 |
| **Total** | **T001–T086** | **86** |

