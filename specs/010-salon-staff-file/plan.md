# Implementation Plan — Salon 4.13 — Staff File

**Branch** `feat/salon-4-13`  
**Date** 2026-12-13  
**Spec** [spec.md](./spec.md)  
**Baseline** `pospay/main` at `769b16626846bd3804106ef4556e17ec54b55cfa`  
**Constitution** `.specify/memory/constitution.md` v1.1.1  
**Migration** M-413, number assigned by PM  
**Review tier** Heavy

## Summary

Provide confidential company-level staff documents through salon HR. Use dedicated current-document and reminder-delivery tables, existing private object storage, B3 validation, tenant quota accounting, transactional audit and the existing account inbox.

The binding product and technical decisions are recorded in [spec.md](./spec.md#clarifications).

The implementation preserves one current revision per document type. It evaluates independent 30-day and 7-day reminders using tenant-local civil dates and performs immediate eligible evaluation during late filing.

## Technical context

| Area | Decision |
|---|---|
| Language and framework | TypeScript 5, React 19.2.3, Next.js App Router `^16.4.6` |
| Dependencies | Drizzle ORM `^0.45.4`, Zod `^4.6.7`, next-intl `^4.16.3`, `@ui-sdk/react`, existing AWS S3-compatible R2 client |
| Persistence | PostgreSQL 18, private R2 objects, existing quota, audit, notification and internal settings infrastructure |
| Testing | Jest 30, Testing Library and PGlite 0.5.16 with journal replay |
| Concurrency | Disposable local PostgreSQL only for genuine races PGlite cannot reproduce |
| Platform | Existing Node.js application and responsive browser UI |
| Performance | SC-001 filing target, SC-004 delivery target, hourly scheduling and resumable batches of 500 |
| File constraints | PDF, JPEG and PNG, maximum 10 MiB, private path only |
| Scope | Two types, one current revision per tenant/user/type, two independent reminder thresholds |

No new external storage provider, queue platform, public upload endpoint or notification channel is required.

## Constitution Check

The assessment covers the proposed design. Test and operational evidence remain outstanding.

| Principle | Before correction | After design | Required evidence |
|---|---|---|---|
| I. Tenant Isolation | C01 unresolved | PASS by design | Tenant wrappers, explicit predicates, composite FKs, forced RLS, independent `withTenant` scheduler processing and two-tenant tests. Both permanent deletion workflows establish transaction-local tenant context inside the locked outer transaction and execute feature-owned tenant DML through the same-transaction tenant wrapper. T049, T065–T066, T072–T073 and T078. |
| II. Money Correctness | PASS | PASS | Integer byte accounting only. Existing billing lock order, unsettled-payment checks, credit handling and preserved account financial history remain unchanged. |
| III. Test-Backed Delivery | PASS | PASS | Failing tests before behavior changes, normal-trigger regression first, PGlite persistence coverage, justified real concurrency tests and four mandatory gates. |
| IV. Migration Discipline | PASS | PASS | One contiguous PM-numbered migration, increasing journal timestamp, matching snapshot and from-empty replay. No applied migration edits. |
| V. Arabic-First, Responsive UI | PASS | PASS | Read-time i18n, existing namespaces, Arabic RTL, English LTR, Gregorian dates, Latin digits, four viewports, 44 px targets and ui-sdk adoption. |
| VI. Production and Secret Safety | PASS | PASS | Synthetic fixtures and isolated storage tests. Production switch changes remain owner-reserved. Bucket privacy and live scheduling remain under Not verified. |
| VII. Spec-Driven Delivery | Pending dispositions | PASS by design | Owner decisions and PM dispositions dated 2026-12-13 incorporated. Heavy review, lead-owned commits, PM-owned numbering and merge. |

### Principle I evidence for permanent deletion

The existing `withTenantTransaction` implementation acquires a connection and owns its transaction. Calling it normally from an existing deletion transaction would create a separate transaction.

Implement a narrowly scoped existing-transaction execution form in `src/lib/db/tenant-context.ts` for the two approved deletion integrations.

It must:

1. Accept the already-open deletion transaction or its existing client.
2. Require the verified, locked target tenant UUID.
3. Establish `SET LOCAL app.tenant_id` semantics using parameterized `set_config('app.tenant_id', tenantId, true)`.
4. Establish the company-wide system branch context for this deletion operation.
5. Apply the existing application-role isolation rules while executing feature-owned tenant DML.
6. Require explicit tenant conditions on every tenant-owned query.
7. Preserve the application's role and context boundaries when returning to the administrative deletion workflow.
8. Leave transaction ownership, commit and rollback exclusively with the existing caller.

The wrapper must not acquire another connection, begin an independent transaction or commit the outer transaction.

The administrative operation retains responsibility for matching global notification cleanup and existing billing operations. No new general-purpose privileged staff-document access is permitted.

The account company-deletion path retains its existing replica-mode behavior. It must explicitly remove dependent records because ordinary triggers are suppressed there.

## Project structure

### Documentation

```text
specs/010-salon-staff-file/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── tasks.md
└── contracts/
    ├── list-staff.md
    ├── get-staff-documents.md
    ├── upload-staff-document.md
    ├── download-staff-document.md
    ├── delete-staff-document.md
    └── evaluate-expiry.md
```

### Database

```text
drizzle/<PM-number>_salon_staff_documents.sql
drizzle/meta/<PM-number>_snapshot.json
drizzle/meta/_journal.json
src/lib/db/schema.ts
src/lib/db/tenant-context.ts
src/lib/db/system-tenant.ts
src/lib/db/storage-quota.ts
src/lib/db/test-support/replay-migrations.ts
```

### Authorization and domain

```text
src/lib/auth/roles.ts
src/lib/auth/require-fresh-permission.ts
src/lib/auth/permission-cache.ts
src/lib/auth/resolve-user.ts
src/lib/staff-documents/access.ts
src/lib/staff-documents/types.ts
src/lib/staff-documents/documents.ts
src/lib/staff-documents/expiry.ts
src/lib/staff-documents/reminders.ts
src/lib/staff-documents/scheduler.ts
src/lib/staff-documents/storage.ts
src/lib/staff-documents/cleanup.ts
src/lib/staff-documents/audit.ts
src/lib/validation/schemas/staff-documents.ts
src/lib/uploads/file-signature.ts
src/lib/billing/plan.ts
src/lib/billing/delete-tenant.ts
```

### Storage and notifications

```text
src/lib/files/storage.ts
src/lib/files/r2.ts
src/lib/files/attachment-storage.ts
src/lib/files/attachment-refcount.ts
src/lib/files/attachment-access.ts
src/lib/files/storage-lifecycle.ts
src/lib/files/dedup-candidate.ts
src/lib/utils/file-cleanup.ts
src/lib/files/audit.ts
src/lib/notifications/account-locale.ts
src/lib/websocket/broadcast.ts
src/lib/security/internal-secret.ts
```

Platform lifecycle paths are consumed after integrating PR #167 (007, slice 1, ticket A).

### Routes

```text
src/app/api/hr/staff-documents/route.ts
src/app/api/hr/staff-documents/[userId]/route.ts
src/app/api/hr/staff-documents/[userId]/upload/route.ts
src/app/api/hr/staff-documents/[userId]/[documentId]/route.ts
src/app/api/hr/staff-documents/[userId]/[documentId]/download/route.ts
src/app/api/cron/staff-document-expiry/route.ts
src/app/api/account/notifications/route.ts
src/app/api/account/companies/route.ts
src/app/api/cron/calculate-storage/route.ts
src/app/api/sys-control/settings/route.ts
```

Reuse the existing role-permissions, effective-permissions, reset and custom-role endpoints.

### Navigation, localization and inventory

```text
src/lib/branches/scope-coverage.ts
src/lib/navigation/company-only.ts
src/lib/navigation/module-sidebar.ts
src/lib/workspace/shortcut-catalog.ts
src/__tests__/fixtures/tenant-isolation-allowlist.json
eslint-rules/no-system-tenant-in-app.js
scripts/generate-company-only.mjs

src/app/c/[slug]/hr/employees/page.tsx
src/app/c/[slug]/hr/staff-documents/page.tsx
src/app/c/[slug]/hr/staff-documents/StaffFile.tsx
src/app/c/[slug]/settings/role-permissions/page.tsx
src/app/c/[slug]/login/page.tsx
src/components/pospay/TenantShell.tsx
src/components/layout/ModuleSidebar.tsx
src/components/layout/Navbar.tsx
src/components/account/NotificationDropdown.tsx
src/hooks/useEffectivePermissions.ts
src/hooks/usePermission.ts
src/i18n/formatting.ts
src/lib/utils/date-format.ts

messages/ar/staff.json
messages/en/staff.json
messages/ar/nav.json
messages/en/nav.json
messages/ar/settings.json
messages/en/settings.json

docs/pospay/DEPLOY_DOKPLOY.md
```

## Implementation design

### 1. Authorization and navigation

Add `manageStaffDocuments` to `ROLE_PERMISSIONS` with `owner` and `hr_manager` defaults. Add the HR permission category, localized settings label and `PERMISSION_MODULE.manageStaffDocuments = 'hr'`.

Preserve existing owner semantics, custom-role inheritance, override precedence, reset and cache invalidation. Do not introduce an owner-only restriction or permission backfill.

All five handlers share the authorization sequence and refusal mapping in [contracts/list-staff.md](./contracts/list-staff.md#shared-authorization-and-error-contract).

Authenticate through `authWithCompany`, establish the session tenant transaction and require `requireCompanyScreen(scopeOf(session))` before protected work.

Resolve current identity without provisioning a missing actor. Apply `requireFreshPermission` inside the transaction and supply the authenticated account identity whenever applicable.

Reject inactive companies and unavailable station contexts. Use explicit tenant, staff and revision predicates.

Implement an exhaustive mapping typed against `FreshPermissionRefusalCode`. Never forward diagnostic helper reasons to clients.

Recipient eligibility uses the same effective authorization with the recipient's own company scope.

Add a dedicated `/c/[slug]/hr/staff-documents` page, an Employees entry and an HR sidebar entry. A document-only company grant must open the staff-file page without granting other employee-management capabilities.

Pass effective permissions through navigation selectors. Hide confidential navigation while scope, eligibility or permissions remain unresolved.

### 2. Documents and private storage

Implement [data-model.md](./data-model.md) using dedicated current-document and delivery tables.

Use B3 `checkUploadedFileType` with explicit MIME restrictions, extension matching and the 10 MiB limit.

The server generates an immutable private key for each revision. The storage transport must support a private write that does not construct or return a public delivery URL.

Use only the private-attachments storage mechanism. The general rollout switch cannot change the privacy of a staff document.

Keep normal staff-document creation outside generic `files`, versions, collections, thumbnails and content-hash reuse.

Protect the staff namespace from generic operations, including attachment access, storage reuse and bulk slug deletion.

Provide authenticated downloads with fresh authorization, safe filenames, bounded buffering, audit before response and private no-store headers.

### 3. Replacement, removal and storage accounting

Use the tenant staff row and current document row to serialize filing, renewal and removal.

Preflight the current revision and calculate projected usage with credit for the old document. Read authoritative quota state inside the transaction.

Stage new private bytes under an object-specific advisory lock. Revalidate the current document and authorization before committing.

Atomically apply document changes, corresponding reminder cleanup or publication, usage adjustments and mandatory audit.

A stale expected replacement revision yields `409 DOCUMENT_CONFLICT`.

DELETE performs an initial tenant-qualified lookup. A missing revision yields `404 DOCUMENT_NOT_FOUND`. If the verified revision changes before authoritative locked mutation, return `409 DOCUMENT_CONFLICT`.

After commit, invalidate quota caches, refresh affected inboxes and release unreferenced stored files.

#### Platform integration

Coordinate changes to shared storage helpers before editing them.

PR #167 (007, slice 1, ticket A) supplies:

- `src/lib/utils/file-cleanup.ts` with tenant-scoped file-row release.
- `src/lib/files/storage-lifecycle.ts` with post-commit reference recounting.
- `src/lib/files/storage.ts` with storage-key ownership validation.
- `src/lib/files/dedup-candidate.ts` and `attachment-access.ts` with related integration boundaries.
- `pospay_file_row_has_foreign_dependencies` for guarded individual file-row deletion.

Use `src/app/api/work-orders/[id]/route.ts` as the integration precedent after rebase.

Whenever replacement or removal releases associated `files` rows, call the following inside the authoritative tenant transaction.

```ts
releaseDocumentFiles(
  tx,
  tenantId,
  attachedToType,
  attachedToId,
  authorize,
)
```

The mandatory `authorize(row)` callback verifies the expected tenant, attachment identity, company scope and fresh `manageStaffDocuments`.

The helper locks rows in ID order and verifies all dependencies before deletion.

Map `Error('FOREIGN_FILE_DEPENDENCIES')` to `409 FOREIGN_FILE_DEPENDENCIES` outside the transaction. Roll back the complete mutation.

Collect every returned URL. Pass each released URL to `deleteObjectIfUnreferenced` only after successful commit.

Also pass the superseded dedicated staff-document object through the shared guarded lifecycle using its internal private storage locator. Normal staff-document filing does not create synthetic generic file rows.

Extend shared ownership recognition and reference counting to recognize the reserved staff namespace and `staff_documents.object_key`. Preserve existing ownership checks for other namespaces.

The shared lifecycle must protect surviving references, reject ambiguous ownership and avoid logging staff storage locators.

### 4. Expiry evaluation

Implement independent threshold calculation in `expiry.ts`.

Use the same transactional reminder evaluator for:

- Scheduled processing of documents with `1 ≤ D ≤ 30`.
- Upload and replacement with `1 ≤ D ≤ 7`.

Upload-time evaluation receives the already-open tenant transaction. It must not create a second transaction for immediate reminders.

Validate the current tenant-local date immediately before publication. Never create an advance reminder at `D ≤ 0`.

Resolve distinct eligible recipient accounts. Lock and revalidate the current revision. Insert claims using database uniqueness and conflict handling.

The publication trigger produces one inbox record per inserted claim within the same transaction.

Store only the approved translation key and safe parameters. Render through existing i18n resources in the authenticated account notification read path. Do not change unrelated notification behavior.

Broadcast account-targeted refreshes after commit.

#### Scheduler progress

Use `POST /api/cron/staff-document-expiry`, authenticated through `isValidCronAuthorization`.

Schedule hourly through authorized operations.

Enumerate company identifiers in ascending order using the reviewed system connection. Keep privileged access restricted to company enumeration and internal checkpoint maintenance.

For each company, enter an independent:

```ts
withTenant(
  systemTenant(tenantId, 'Staff document expiry evaluation'),
  callback,
)
```

Read documents and resolve recipients exclusively inside that tenant context with explicit tenant conditions.

Process ascending `(tenant_id, id)` keyset pages with at most 500 documents per batch. Persist only successful progress. Maintain failed work separately from successful progress so that another company can continue.

Use the internal checkpoint model and recovery rules in [data-model.md](./data-model.md#10-scheduler-progress-and-reminder-processing).

Use independent bounded reconciliation progress. Never load an unbounded object inventory.

### 5. Permanent tenant deletion

Integrate:

- `cascadeDeleteTenant` in `src/lib/billing/delete-tenant.ts`.
- Account company deletion in `src/app/api/account/companies/route.ts`.

Before implementing a trigger or storage-lifecycle correction, run the normal-trigger regression in T083.

The platform lead confirmed that PR #167 (007, slice 1, ticket A) does not change these deletion workflows or `track_storage`.

If the regression reproduces the inherited defect, implement the smallest necessary correction in this station after coordination. Preserve the existing billing lock sequence and all financial deletion checks.

Within the existing deletion transaction:

1. Lock and verify the target tenant.
2. Establish transaction-local tenant context through the existing-transaction tenant wrapper.
3. Capture tenant-qualified document keys and matching notification identities.
4. Remove matching global inbox records.
5. Remove tenant reminder rows, current documents and associated audit records.
6. Continue existing FK-safe deletion.
7. Finalize usage removal after relevant tracking-trigger activity.
8. Commit once.

The replica-mode account workflow explicitly performs cleanup before generic table deletion.

Neither permanent deletion path invokes the per-file migration 0161 dependency guard.

Physical deletion and inbox refresh occur only after commit. Continue recoverable cleanup after the tenant row disappears.

### 6. Isolation inventory

Register all five person-facing routes with disposition `C` in `src/lib/branches/scope-coverage.ts`.

Regenerate `src/lib/navigation/company-only.ts` using `scripts/generate-company-only.mjs` and verify `CompanyScopeGuard` coverage.

Register the cron route in `src/__tests__/fixtures/tenant-isolation-allowlist.json` under category `cron` with a specific justification.

Register only actual `systemTenant()` callers in `SYSTEM_PATH_ALLOWLIST`. Synchronize applicable application paths with `eslint-rules/no-system-tenant-in-app.js`.

System paths may perform scheduling, verified post-commit storage reference checks and approved permanent deletion responsibilities. They cannot substitute for person-facing authorization.

Do not introduce generic system-context helpers callable by ordinary staff routes.

Keep new tenant tables out of the RLS exemption list, unfiltered-read allowlist and branch-stamped table inventory.

### 7. UI and localization

Provide staff selection, active state, two independent slots, expiry status, upload timestamps, authenticated download, confirmed replacement and confirmed removal.

Implement loading, empty, unauthorized, unavailable, validation, conflict and successful states.

Use `staff`, `nav` and `settings` translations. Render the reminder from its stored key and parameters at read time.

Use installed ui-sdk components where available. Before writing code, read the installed Next.js guides, ui-sdk skill and required SDK documentation.

Verify Arabic RTL and English LTR at 390, 820, 1024 and 1440 px. Preserve all table columns through internal horizontal scrolling. Require 44 × 44 px targets below 1024 px.

## Test strategy

Write failing tests first. Use `createMigratedPglite` from `src/lib/db/test-support/replay-migrations.ts` and synthetic tenants A and B.

| Test file | Coverage |
|---|---|
| `src/lib/db/__tests__/migration-salon-staff-documents.pglite.test.ts` | Schema, checks, composite FKs, uniqueness, RLS, privileges and migration replay |
| `src/lib/auth/__tests__/staff-document-permissions.pglite.test.ts` | Defaults, overrides, module closure, scope and all eight refusal mappings |
| `src/lib/staff-documents/__tests__/expiry.test.ts` | Gregorian boundaries, display window, independent thresholds and timezone fallback |
| `src/lib/staff-documents/__tests__/upload-validation.test.ts` | B3, extension, MIME, size and multipart validation |
| `src/lib/staff-documents/__tests__/documents.pglite.test.ts` | Filing, retention, locking, revision checks, rollback and immediate reminders |
| `src/lib/staff-documents/__tests__/storage.pglite.test.ts` | Both rollout settings, private paths, quota, recalculation and rollback |
| `src/lib/staff-documents/__tests__/cleanup.pglite.test.ts` | Actual stored-file removal, ownership, references, pagination and interrupted cleanup |
| `src/lib/staff-documents/__tests__/reminders.pglite.test.ts` | Publication, constraints, parameter rejection, deduplication and recipient changes |
| `src/lib/staff-documents/__tests__/audit.pglite.test.ts` | Actor, action, revision identities, mandatory previous revision and rollback |
| `src/app/api/hr/staff-documents/__tests__/routes.pglite.test.ts` | Five contracts, refusal mapping, protected work ordering and lifecycle conflicts |
| `src/app/api/hr/staff-documents/__tests__/generic-files.pglite.test.ts` | Generic access isolation and platform release integration |
| `src/app/api/cron/__tests__/staff-document-expiry.pglite.test.ts` | Authentication, tenant contexts, 500-row batches, persisted continuation, failure isolation and cleanup |
| `src/lib/billing/__tests__/delete-tenant-staff-documents.pglite.test.ts` | Normal-trigger cascade, transaction-local context, rollback and second-tenant preservation |
| `src/app/api/account/companies/__tests__/delete-staff-documents.pglite.test.ts` | Replica-mode cleanup, transaction-local context and rollback |
| `src/lib/navigation/__tests__/staff-documents.test.ts` | Effective navigation, scope, availability and document-only entry |
| `src/app/c/[slug]/hr/staff-documents/__tests__/StaffFile.test.tsx` | Localized UX, filing, replacement, removal and conflict recovery |
| `src/components/account/__tests__/staff-document-notification.test.tsx` | Read-time language changes, generic copy, protected destination and reauthorization |
| `src/lib/staff-documents/__tests__/concurrency.pg.test.ts` | Genuine concurrent database races only |

Run the exact focused commands in [tasks.md](./tasks.md#verification-gates), including the existing isolation, grants, migration, authorization and storage regression suites.

## Delivery gates

1. Obtain the PM-assigned migration number.
2. Confirm clean generation, journal continuity and from-empty replay.
3. Complete the normal-trigger deletion regression and required correction.
4. Complete platform integration and post-rebase dependency-refusal tests.
5. Pass the four mandatory gates.

```shell
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

6. Execute the [quickstart](./quickstart.md) acceptance matrix.
7. Record actual results and outstanding operational verification.
8. Follow the independent heavy review and merge process required by the constitution and `docs/pospay/PIPELINE.md`.

## Not verified

- Deployed bucket and CDN access restrictions.
- Production attachment rollout settings.
- External hourly scheduler registration and actual execution.
- Rebased platform migration position and integration tests.
- Normal-trigger cascade behavior in the implemented station.
- Implementation gates and acceptance results.

No live scheduler configuration, deployment, production purge or production switch change is authorized.

## Complexity Tracking

No constitutional exception is proposed.

The existing-transaction tenant wrapper preserves atomic permanent deletion without acquiring another connection. Dedicated document rows preserve the confidential access boundary. Durable delivery evidence survives notification dismissal. Persisted scheduler progress prevents large workloads from repeatedly restarting at the beginning. Recoverable object reconciliation addresses the independent PostgreSQL and object-storage lifecycles.

