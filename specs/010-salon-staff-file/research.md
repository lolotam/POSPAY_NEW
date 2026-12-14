# Research — Salon 4.13 — Staff File

**Date** 2026-12-13  
**Spec** [spec.md](./spec.md)  
**Constitution** 1.1.1  
**Baseline** `769b16626846bd3804106ef4556e17ec54b55cfa`

## 1. Binding decisions

The owner decisions and PM dispositions in [spec.md](./spec.md#clarifications) govern the design.

The station introduces one permission, `manageStaffDocuments`. Both management and reminder eligibility use it.

The owner selected independent 30-day and 7-day reminders, one current revision per type and retention of inactive staff records.

## 2. Staff identity

### Decision

Reference `users` through `(tenant_id, user_id)`. Require active staff for filing and renewal. Permit authorized review, download and removal of retained inactive staff files.

### Rationale

`src/lib/db/schema.ts` provides the unique `(tenant_id, id)` parent key. `src/lib/commissions/staff.ts` establishes the company-level staff precedent.

Employee profiles are optional. Branch ownership would fragment the record when staff assignments change. Account ownership would combine employment records across companies.

## 3. Permission and module ownership

### Decision

Seed `manageStaffDocuments` in `src/lib/auth/roles.ts` for `owner` and `hr_manager`.

Associate it with `hr` in `src/lib/auth/require-fresh-permission.ts`.

Reuse existing built-in overrides, custom roles, permission reset and effective-permission refresh.

Use the exhaustive HTTP mapping in [contracts/list-staff.md](./contracts/list-staff.md#shared-authorization-and-error-contract).

### Rationale

The existing fresh permission helper evaluates current tenant context, actor identity, account membership, role inheritance, override precedence and module availability.

Its `FreshPermissionRefusalCode` union contains eight cases. A shared exhaustive adapter prevents route-specific drift.

An absent tenant context indicates an unavailable authorization boundary. Missing or ambiguous actors and invalid membership receive a generic company-access refusal. The established scope response retains its `reason` property.

Permission caches remain presentation aids.

## 4. Navigation

### Decision

Provide `/c/[slug]/hr/staff-documents` as a dedicated company-only page with links from Employees and the HR sidebar.

Support an alternative HR entry permission for actors holding only `manageStaffDocuments`.

### Rationale

The existing Employees experience requires `manageEmployees`. The dedicated entry allows a company-specific document grant without creating unrelated employee-management access.

Navigation selectors must use effective permissions and preserve salon business-type availability. The existing HR module remains the parent module.

## 5. Document persistence

### Decision

Define a PostgreSQL enum containing `residence_permit` and `health_certificate`.

Use `staff_documents` for current revisions and `staff_document_reminders` for durable delivery evidence.

Each document UUID identifies one immutable revision.

### Rationale

The fixed owner-approved type set needs no configurable catalog. A unique tenant/user/type constraint prevents simultaneous current revisions.

Dedicated rows avoid the broad generic file-management surface. Ordinary filing creates no general file, file version, thumbnail or collection membership.

## 6. B3 and private storage

### Decision

Use `checkUploadedFileType` from `src/lib/uploads/file-signature.ts` with:

```text
application/pdf
image/jpeg
image/png

requireExtensionMatch = true
maximumBytes = 10485760
```

Persist detected MIME and canonical extension.

Use an immutable server-generated key under:

```text
private/staff-documents/{tenantId}/{documentId}.{extension}
```

Use a private storage transport that avoids public locator generation.

Exercise the complete filing and retrieval path with `ATTACHMENTS_PRIVATE=true` and with the switch disabled.

### Rationale

`src/lib/files/storage.ts` supports private file locators. `src/lib/files/attachment-privacy.ts` controls a reversible rollout for general attachments.

The existing `uploadToR2` returns a CDN URL. Private staff writes require a key-only transport operation or an equivalent private implementation that does not construct a public delivery URL.

`src/lib/files/attachment-storage.ts` checks stored privacy classes. Staff documents additionally require exclusion from generic object reuse.

The reserved namespace must be recognized before generic private slug parsing. Otherwise a generic `private/{slug}/` parser can interpret `staff-documents` as a tenant slug.

### Not verified

- Deployed bucket and CDN denial of anonymous access.
- Production rollout state.

`docs/pospay/ATTACHMENTS_PRIVATE_ROLLOUT.md` establishes the operational verification precedent. Production changes belong to the owner.

A storage double can establish application behavior. It cannot establish deployed CDN policy.

## 7. Download delivery

### Decision

Use the authenticated application download endpoint. Resolve the tenant, person, current revision and private key before reading through the existing R2 transport.

Revalidate authorization and current revision and commit the audit event before releasing bytes.

### Rationale

An authenticated application endpoint permits immediate revocation and avoids reusable storage credentials.

Generated filenames, correct detected MIME, private no-store caching and MIME sniffing protection preserve the download boundary.

## 8. Replacement and orphan recovery

### Decision

Use immutable keys, revision preconditions, staff-row locking and an object-specific transaction advisory lock.

Preserve the previous database state until the replacement transaction succeeds.

Use a bounded private namespace reconciliation scan with persisted continuation and last-modified information.

### Platform integration

PR #167 (007, slice 1, ticket A) establishes the shared lifecycle.

Follow `src/app/api/work-orders/[id]/route.ts` for transactional release and post-commit object processing.

The platform contract is:

```ts
releaseDocumentFiles(
  tx,
  tenantId,
  attachedToType,
  attachedToId,
  authorize,
)
```

The helper requires an authorization callback, locks matching rows in ID order and checks foreign file dependencies before deleting any row.

A staff-document callback must verify company scope, effective `manageStaffDocuments`, tenant ownership and expected attachment identity.

A refusal throws `Error('FOREIGN_FILE_DEPENDENCIES')`. The route returns `409` with the same stable code after complete rollback.

Call `deleteObjectIfUnreferenced` for released locators after commit. Include the superseded dedicated private object even when the revision has no general `files` row.

The reviewed platform implementation resolves private storage ownership using the slug segment. Extend it narrowly to recognize the reserved UUID-based staff namespace, include staff references in its recount and redact staff locators from operational output.

### Rationale

PostgreSQL cannot roll back an R2 write. Immutable keys keep the previously committed document available until publication succeeds.

A recovery scan covers process termination, uncertain commit outcomes and cleanup failures even after company deletion.

`src/lib/files/r2.ts` currently exposes `listByPrefix` returning a complete list without object ages. The required bounded adapter must expose page continuation and `lastModified`.

Use conservative implementation defaults of a 24-hour background orphan age and a 15-second individual storage-operation timeout. Confirmed post-commit cleanup may run immediately. These are implementation defaults and can be adjusted through the PM's technical review.

## 9. Storage quota and recalculation

### Decision

Reuse `getFileStorageCapBytes(tenantId, tx)` and apply authoritative projected quota checks before staging.

Use transaction-aware accounting for `staff_documents` with a usage-row lock and exact retained-byte deltas.

Extend both `update_tenant_storage` and `update_all_tenant_storage`.

### Rationale

`src/lib/db/storage-quota.ts` contains cached quota reads. A stale cache cannot authorize additional storage.

Migration `0096` recalculates general files, item images and tenant logos. Both recalculation functions must include staff documents.

Migration `0138` prevents direct application-role writes to `tenant_usage`. A narrowly scoped accounting trigger preserves existing privileges.

Replacement evaluates final retained usage, crediting the superseded document. Prevent double-counting of any separately released generic file row.

## 10. Calendar arithmetic and reminder windows

### Decision

Store expiry as PostgreSQL `date` with finite Gregorian years `0001–9999`.

Calculate civil-day differences using the tenant's configured timezone and `Asia/Kuwait` fallback.

| D | API status | Eligible thresholds |
|---|---|---|
| Above 30 | `valid` | None |
| 8–30 | `expiring_soon` | 30 |
| 1–7 | `expiring_soon` | 30 and 7 |
| 0 | `expires_today` | None |
| Below 0 | `expired` | None |

Evaluate each outstanding threshold when `1 ≤ D ≤ threshold`.

During upload and renewal at `1 ≤ D ≤ 7`, execute the evaluator inside the authoritative filing transaction. For other eligible filings, scheduled processing handles outstanding reminders.

Recheck the tenant-local date at publication. Never create a reminder on or after expiry.

### Rationale

Exact-day-only delivery would miss late filings and interrupted evaluations.

A five-day filing can legitimately produce two notifications. A revision previously notified at 30 days can produce only its outstanding 7-day notification.

Upload-time evaluation addresses filings shortly before midnight on the final eligible day.

Wording describes a reminder window without claiming the precise number of remaining days during catch-up.

## 11. Notification delivery and database privileges

### Decision

Persist one durable claim per tenant, revision, recipient account and threshold.

Use a fixed message key:

```text
staff.documents.expiryReminder
```

Use the validated parameter object:

```json
{
  "thresholdDays": "30"
}
```

The permitted value is `"30"` or `"7"`, matching the stored threshold.

Every parameter value is a string limited to 500 Unicode characters. Unknown keys, additional values, nested structures and invalid types are rejected.

An `AFTER INSERT` trigger publishes the existing inbox row atomically. The stored inbox title and message fields carry translation keys, and feature metadata carries validated parameters.

The account notification GET path resolves the recipient's language at read time using the existing account locale conventions and Arabic fallback.

The response presents localized title and message. The internal message descriptors remain server-controlled.

### Rationale

The existing `account_notifications.title` and `message` fields are non-null. Translation keys satisfy their storage requirements while allowing changes in recipient language.

The read endpoint currently projects stored text directly. Feature-specific rendering must be added there or through its shared server-side projection.

Migration `0138` revokes direct application writes to global account notifications. Transactional trigger publication preserves the existing permission structure.

A failed publication must roll back its delivery claim. Reading or deleting the inbox record must preserve durable delivery evidence.

## 12. Scheduler and reminder navigation

### Decision

Expose `POST /api/cron/staff-document-expiry`, authenticated through `isValidCronAuthorization`.

Invoke hourly through the authorized scheduler.

Use ascending company identifiers and ascending document UUIDs inside each tenant. The resulting logical document order is `(tenant_id, id)`.

Use batches of 500, a persisted keyset checkpoint and a separate bounded reconciliation continuation.

Use the existing `system_settings` infrastructure for internal operational progress. Reserve the scheduler keys from ordinary settings GET and PUT operations. Keep the checkpoint payload minimal.

Process every company through `withTenant(systemTenant(...))`. Privileged enumeration must never load staff documents, staff identities or recipient data across companies.

Persist successful progress after committed delivery. Replay is safe if termination occurs before checkpoint advancement.

Revisit failed companies independently. Continue later companies without waiting indefinitely for a failing tenant.

Emit account refresh after commit and use the existing company login/transfer workflow with a fixed protected destination.

### Rationale

A stateless scan starting at the first 500 records can indefinitely skip later documents. Offset pagination can drift as revisions are replaced or removed.

Keyset continuation preserves deterministic progress.

An in-process timer cannot reliably cover restarts or multiple application instances.

The company-switch endpoint alone does not establish the required authenticated target session.

## 13. Audit logging

### Decision

Use `file_audit_logs` through a transaction-aware writer.

Set `file_id` and `file_name` to null. Record the resolved actor, operation, document UUID and server time.

For replacement, require both `documentId` and `previousDocumentId`.

### Rationale

The conventional best-effort file audit helper catches failures and can use an independent transaction. Staff-document operations require audit success before mutation commit or download release.

Storage keys, original names, document contents and employee information are excluded.

## 14. Permanent tenant deletion

### Decision

Test `cascadeDeleteTenant` before implementing the storage-trigger correction. Enable normal `track_storage` behavior throughout the new test.

Preserve the existing permanent deletion transaction in both company workflows.

After locking the target tenant and before accessing staff-document rows, establish transaction-local tenant context using:

```sql
SELECT set_config('app.tenant_id', $1, true)
```

Use the existing transaction through a deletion-specific tenant execution form that applies RLS to tenant-owned feature work.

Keep explicit tenant predicates, capture notification identities and remove matching global notifications, reminder rows, documents and audit rows before their parents.

Finalize usage cleanup after relevant tracking activity.

The account deletion route continues its existing replica-mode transaction and performs feature cleanup explicitly.

### Rationale

`src/lib/billing/delete-tenant.ts` owns a Drizzle transaction.

`src/app/api/account/companies/route.ts` owns an administrative client transaction with replica mode.

`src/lib/db/tenant-context.ts` currently allocates another connection for the normal tenant wrappers. Reusing the existing transaction requires a narrowly scoped execution form.

The existing salon commission deletion test disables `track_storage` because of a reported inherited deletion-order defect. That fixture cannot establish normal cascade behavior.

The platform lead confirmed that the per-file lifecycle work does not correct this cascade. A reproduced failure requires a minimal 4.13 correction after shared-storage coordination.

The migration 0161 per-file guard is outside permanent tenant deletion.

## 15. Migration and isolation

### Decision

Deliver one PM-numbered M-413 migration with standard permissive tenant RLS, application DML grants and prohibited privilege revocations.

Preserve grants on existing storage recalculation functions. Restrict new privileged trigger functions to their required operations.

### Rationale

The existing isolation inventory and RLS coverage enforce tenant-aware structures. Dedicated tenant tables require standard policies and no exemptions.

PR #167 (007, slice 1, ticket A) is a merge-order dependency for the final shared lifecycle integration. The PM relay describes migration `0161`. The inspected PR head `227c8a3efdb652e14046dd0c0b9ef52ca8377a13` still listed `0160_inspection_cascade_guard.sql`, while this station's baseline already contains `0160_salon_commission_statements.sql`.

Confirm the final contiguous journal and function availability after rebase. Never assign or modify the platform migration in 4.13.

## Research outcome

All product decisions and C01/H01–H06 have recorded dispositions.

Remaining implementation and operational dependencies are:

- PM assignment of M-413.
- Post-rebase platform helper and migration verification.
- Normal-trigger cascade regression and minimal correction if reproduced.
- Actual application, migration and acceptance results.

## Not verified

- Anonymous access denial on the deployed private namespace.
- Production attachment privacy switch state.
- Authorized external scheduler registration and execution.

