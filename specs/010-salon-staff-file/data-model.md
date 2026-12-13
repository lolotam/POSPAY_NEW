# Data Model — Salon 4.13 — Staff File

**Migration** M-413, number assigned by PM  
**Schema** `src/lib/db/schema.ts`  
**Database** PostgreSQL 18

## 1. Relationships

```text
tenants
  ├── users
  │     ├── staff_documents (subject)
  │     ├── staff_documents (uploader)
  │     └── staff_document_reminders (recipient user)
  ├── staff_documents
  │     └── staff_document_reminders
  ├── tenant_usage
  └── file_audit_logs

accounts
  ├── account_tenants
  ├── account_notifications
  └── staff_document_reminders (recipient account)

staff_documents
  └── private R2 object (immutable key)

system_settings
  └── reserved scheduler and reconciliation progress
```

Staff documents are company-level records. A normal filing requires no branch, payroll profile, employee profile or generic file row.

## 2. Enum

### `staff_document_type`

| PostgreSQL value | Meaning |
|---|---|
| `residence_permit` | Residence permit |
| `health_certificate` | Health certificate |

Use these values consistently in PostgreSQL, Drizzle, Zod and the UI registry.

## 3. Table `staff_documents`

One current revision per tenant, staff user and document type.

| Column | PostgreSQL type | Null | Default | Rules |
|---|---|---|---|---|
| `id` | `uuid` | No | `gen_random_uuid()` | Immutable revision primary key |
| `tenant_id` | `uuid` | No | — | References `tenants(id)` |
| `user_id` | `uuid` | No | — | Same-tenant staff user |
| `document_type` | `staff_document_type` | No | — | Supported type |
| `expires_on` | `date` | No | — | Finite Gregorian date from `0001-01-01` through `9999-12-31` |
| `object_key` | `text` | No | — | Exact reserved private key |
| `mime_type` | `varchar(32)` | No | — | Detected supported MIME |
| `extension` | `varchar(4)` | No | — | Canonical extension |
| `file_size` | `integer` | No | — | 1–10,485,760 bytes |
| `uploaded_by` | `uuid` | No | — | Authenticated same-tenant actor |
| `uploaded_at` | `timestamptz` | No | `now()` | Server upload instant |

### Constraints

| Name | Definition |
|---|---|
| `staff_documents_pkey` | Primary key `(id)` |
| `staff_documents_tenant_id_fkey` | Foreign key `(tenant_id)` references `tenants(id)` |
| `staff_documents_tenant_id_id_key` | Unique `(tenant_id, id)` |
| `staff_documents_user_fk` | Foreign key `(tenant_id, user_id)` references `users(tenant_id, id)` |
| `staff_documents_uploader_fk` | Foreign key `(tenant_id, uploaded_by)` references `users(tenant_id, id)` |
| `staff_documents_current_key` | Unique `(tenant_id, user_id, document_type)` |
| `staff_documents_object_key_key` | Unique `(object_key)` |
| `staff_documents_size_check` | `file_size BETWEEN 1 AND 10485760` |
| `staff_documents_content_check` | Exact supported MIME and extension pair |
| `staff_documents_object_check` | Exact generated key containing the row's tenant UUID, revision UUID and extension |
| `staff_documents_date_check` | `isfinite(expires_on)` and inclusive dates `0001-01-01` through `9999-12-31` |

Use `NO ACTION` for tenant and user deletion relationships. Explicit deletion removes dependent records in the required order.

### Allowed content pairs

| MIME | Extension |
|---|---|
| `application/pdf` | `pdf` |
| `image/jpeg` | `jpg` |
| `image/png` | `png` |

B3 may accept `.jpeg` as a compatible input extension. Persist `jpg`.

### Object-key convention

```text
private/staff-documents/{tenantId}/{documentId}.{extension}
```

All segments are server-generated. UUIDs use their canonical representation.

The equivalent internal private storage locator is:

```text
/storage/private/staff-documents/{tenantId}/{documentId}.{extension}
```

The internal locator is available only to server-side storage lifecycle operations.

The canonical database value remains `object_key`.

The namespace must:

- Use private storage regardless of attachment rollout settings.
- Reject client-supplied keys, tenant identifiers and extension overrides.
- Be recognized before generic `private/{slug}/` ownership parsing.
- Resolve ownership through the embedded tenant UUID.
- Reject malformed and foreign ownership.
- Be excluded from generic deduplication, previews and bulk slug removal.
- Participate in shared post-commit reference counting.

Do not store a derived status, original filename, raw public URL, signed URL, branch identity, previous revision or document number.

### Indexes

| Name | Columns | Purpose |
|---|---|---|
| `idx_staff_documents_expiry` | `(tenant_id, expires_on, id)` | Tenant-local eligibility range |
| `idx_staff_documents_uploader` | `(tenant_id, uploaded_by)` | Uploader relationship |
| `staff_documents_tenant_id_id_key` | `(tenant_id, id)` | Composite reference and ordered scheduler traversal |

## 4. Table `staff_document_reminders`

Each row represents an atomically published reminder for a current revision.

| Column | PostgreSQL type | Null | Default | Rules |
|---|---|---|---|---|
| `id` | `uuid` | No | `gen_random_uuid()` | Primary key |
| `tenant_id` | `uuid` | No | — | Tenant identity |
| `document_id` | `uuid` | No | — | Current same-tenant revision |
| `recipient_user_id` | `uuid` | No | — | Same-tenant recipient user |
| `recipient_account_id` | `uuid` | No | — | Active linked global account |
| `threshold_days` | `smallint` | No | — | `30` or `7` |
| `notification_id` | `uuid` | No | `gen_random_uuid()` | Generated global inbox identity |
| `message_key` | `varchar(100)` | No | — | Exactly `staff.documents.expiryReminder` |
| `message_params` | `jsonb` | No | — | Validated parameter object |
| `delivered_at` | `timestamptz` | No | `now()` | Successful publication transaction time |

### Constraints

| Name | Definition |
|---|---|
| `staff_document_reminders_pkey` | Primary key `(id)` |
| `staff_document_reminders_tenant_fk` | Foreign key `(tenant_id)` references `tenants(id)` |
| `staff_document_reminders_document_fk` | Foreign key `(tenant_id, document_id)` references `staff_documents(tenant_id, id)` on delete cascade |
| `staff_document_reminders_user_fk` | Foreign key `(tenant_id, recipient_user_id)` references `users(tenant_id, id)` |
| `staff_document_reminders_account_fk` | Foreign key `(recipient_account_id)` references `accounts(id)` |
| `staff_document_reminders_threshold_check` | `threshold_days IN (30, 7)` |
| `staff_document_reminders_delivery_key` | Unique `(tenant_id, document_id, recipient_account_id, threshold_days)` |
| `staff_document_reminders_notification_key` | Unique `(notification_id)` |
| `staff_document_reminders_message_key_check` | Exact approved translation key |
| `staff_document_reminders_message_params_check` | Exact required parameter shape, types, length and threshold agreement |

### Message parameter contract

The only supported parameter object is:

```json
{
  "thresholdDays": "30"
}
```

The second valid value is `"7"`.

Enforce every condition in both database constraints and application validation:

1. The JSON value is an object.
2. `thresholdDays` exists.
3. No other property exists.
4. `thresholdDays` is a JSON string.
5. `char_length(message_params ->> 'thresholdDays')` is between 1 and 500 inclusive.
6. The string equals `threshold_days::text`.
7. The stored threshold is 30 or 7.

Enforce the exact object using equality with the server-derived object, together with explicit type and length checks. Equality must not permit additional parameters.

The 500-character ceiling applies independently to every parameter value. The current threshold allowlist is stricter than the general length limit.

Use Unicode character counts consistently between PostgreSQL and application validation.

Reject nulls, scalar JSON, arrays, missing keys, additional keys, numeric values, nested objects, unknown message keys, incorrect thresholds, empty strings and values of 501 characters.

Do not store rendered notification titles or messages in the reminder table.

### Recipient and publication integrity

Validate active same-tenant user identity, account linkage, active account membership and current revision before publication.

`notification_id` is an immutable correlation identifier. It has no blocking foreign key to the disposable inbox record.

Reading or dismissing an inbox notification must preserve its delivery claim.

### Indexes

| Name | Columns |
|---|---|
| `idx_staff_document_reminders_recipient` | `(tenant_id, recipient_account_id)` |
| `idx_staff_document_reminders_user` | `(tenant_id, recipient_user_id)` |

The delivery unique index covers document cleanup.

## 5. Existing tables and integration

### `role_permission_overrides`

| Field | Required behavior |
|---|---|
| `permission_key` | `manageStaffDocuments` |
| `role` | Existing built-in role when applicable |
| `custom_role_id` | Existing same-tenant custom role when applicable |
| `is_granted` | Boolean override |

Use `ROLE_PERMISSIONS` for defaults. Do not insert identical per-company seed rows.

### `module_access`

| Field | Required behavior |
|---|---|
| `module_key` | `hr` |

Use the existing fresh permission evaluator.

### `account_notifications`

Use the existing table without adding an independent delivery channel.

| Field | Stored value |
|---|---|
| `id` | Generated claim `notification_id` |
| `account_id` | Verified recipient account |
| `type` | `staff_document_expiry` |
| `title` | `staff.documents.expiryReminder.title` |
| `message` | `staff.documents.expiryReminder.message` |
| `link` | Protected relative company-entry destination, maximum 500 characters |
| `is_read` | `false` |
| `read_at` | `NULL` |
| `metadata` | Exact validated `message_params` object |
| `created_at` | Server publication instant |

The title and message values are stored translation keys.

The protected link contains only company routing information.

```text
/c/{tenantSlug}/login?destination=staff-documents&company={tenantId}
```

No staff identity, document identity, object key, original filename, document number or download credential is included.

### Read-time rendering

The authenticated account notification projection recognizes `staff_document_expiry`.

1. Restrict notification retrieval to the authenticated account.
2. Validate stored keys and parameters against the feature contract.
3. Resolve the recipient's current saved language using the existing account locale conventions.
4. Load the corresponding existing translation resources with Arabic fallback.
5. Render the title and message using the validated parameter object.
6. Return localized display strings and a safe public notification projection.
7. Do not expose internal translation descriptors or unrelated metadata.

A language change affects subsequent reads without changing delivery claims or creating another notification.

An invalid persisted descriptor must fail closed to a safe generic localized reminder and a sanitized diagnostic. Never evaluate arbitrary translation keys or expose stored content directly.

Unrelated notification types preserve existing behavior.

### Transactional publication

Use a feature-specific `AFTER INSERT` trigger on `staff_document_reminders`.

- Establish that the triggering tenant matches the current tenant setting.
- Validate the current revision, recipient relationship and approved descriptor.
- Derive company routing information from the tenant.
- Publish only the fixed notification type, keys and approved parameters.
- Abort the transaction on publication failure.

Use the delivery uniqueness constraint with `ON CONFLICT DO NOTHING`. Only newly inserted claims publish inbox records.

A corresponding ordinary cleanup trigger removes the matching inbox record when a claim is deleted.

Match notification ID, recipient account, feature type and intended company routing identity.

Permanent deletion explicitly removes matching notifications even where replica mode suppresses ordinary triggers.

### `file_audit_logs`

| Field | Value |
|---|---|
| `tenant_id` | Authenticated tenant |
| `user_id` | Verified tenant actor |
| `file_id` | `NULL` |
| `file_name` | `NULL` |
| `action` | `staff_document_uploaded`, `staff_document_downloaded`, `staff_document_replaced` or `staff_document_deleted` |
| `details` | Required current `documentId`. Replacement also requires `previousDocumentId`. |
| `created_at` | Database timestamp |

Use a transaction-aware writer. Propagate failures.

Exclude filenames, employee details, document numbers, content, URLs and storage keys.

### `tenant_usage`

`tenant_usage.file_storage_bytes` is the authoritative retained-byte counter.

| Operation | Byte delta |
|---|---:|
| Initial upload | `+new_size` |
| Replacement | `new_size - old_size` |
| Removal | `-old_size` |
| Failed mutation | `0` |
| Reminder delivery | `0` |
| Physical deletion | `0` |

Read the effective cap through the existing authoritative plan or override path.

Perform an uncached projected check before storage. Apply transactional accounting under the usage-row lock.

For replacement, remove the old document row and insert the new revision in one transaction. Enforce the resulting retained balance and avoid duplicate charges.

Existing accounting for separately released general files remains independent.

Fail safely if authoritative usage or cap information cannot be established.

Invalidate the storage cache after commit.

Extend both recalculation functions using null-safe integer sums and tenant-qualified queries.

```text
SUM(files.file_size)
+ SUM(items.image_size)
+ tenants.logo_size
+ SUM(staff_documents.file_size)
```

Preserve database-storage calculations, existing privileges and unrelated storage contributions.

### `system_settings`

Use existing platform settings persistence for reserved operational checkpoint records.

| Field | Value |
|---|---|
| `key` | Reserved identifier of at most 100 characters |
| `value` | Non-null versioned JSON object conforming to §10 |
| `updated_at` | Server checkpoint update time |

Reserve:

```text
staff_documents.expiry.cursor
staff_documents.cleanup.cursor
```

Only the reviewed scheduler progress implementation may maintain these records. Exclude them from ordinary settings listing, retrieval and updates.

The checkpoint must contain no employee identity, recipient identity, file contents, original filenames, credentials or notification copy.

No new owner-facing configuration option is introduced.

## 6. Row-level security and grants

Apply explicit standard policies in the numbered migration.

```sql
ALTER TABLE "staff_documents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "staff_documents" FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation_policy
ON "staff_documents"
FOR ALL TO app_user
USING (
  tenant_id = current_setting('app.tenant_id', true)::uuid
)
WITH CHECK (
  tenant_id = current_setting('app.tenant_id', true)::uuid
);

GRANT SELECT, INSERT, UPDATE, DELETE
ON "staff_documents" TO app_user;

REVOKE TRUNCATE, TRIGGER, REFERENCES
ON "staff_documents" FROM app_user;
```

```sql
ALTER TABLE "staff_document_reminders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "staff_document_reminders" FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation_policy
ON "staff_document_reminders"
FOR ALL TO app_user
USING (
  tenant_id = current_setting('app.tenant_id', true)::uuid
)
WITH CHECK (
  tenant_id = current_setting('app.tenant_id', true)::uuid
);

GRANT SELECT, INSERT, UPDATE, DELETE
ON "staff_document_reminders" TO app_user;

REVOKE TRUNCATE, TRIGGER, REFERENCES
ON "staff_document_reminders" FROM app_user;
```

No restrictive policy, RLS exemption, attachment backfill or branch reassignment is permitted.

Feature-specific privileged trigger functions must:

- Restrict operations to the approved triggering table and operation.
- Verify tenant context and tenant-qualified identities.
- Use schema-qualified object references.
- Pin `search_path` to `public, pg_temp` in accordance with existing grant tests.
- Revoke direct execution from `PUBLIC` and `app_user`.
- Preserve migration `0138` platform-table restrictions.

Ordinary application operations use tenant wrappers and explicit tenant predicates.

Deletion integration follows §11.

## 7. Document state transitions

| Current state | Operation | Preconditions | Result |
|---|---|---|---|
| Missing | Upload | Active staff, valid private content, sufficient quota | New current revision |
| Current | Replace | Active staff, expected revision, validation and guarded release succeed | New current revision |
| Current | Remove | Authorized actor, matching revision and guarded release succeed | Missing |
| Current | Deactivate staff | Existing staff deactivation | Retained with no new reminders |
| Retained inactive | Review or download | Authorized actor | Unchanged |
| Retained inactive | Upload or replace | Staff inactive | Refused |
| Retained inactive | Remove | Authorized actor and matching revision | Missing |
| Retained inactive | Reactivate | Existing staff reactivation | Eligibility reconsidered |
| Current | Foreign dependency refusal | Applicable guarded file release fails | Original state preserved |
| Any | Permanent tenant deletion | Existing authorized company deletion | Tenant feature records removed |

### Derived expiry status

```text
D = GregorianDate(expires_on) - GregorianDate(tenantToday)
```

| Condition | API status |
|---|---|
| No current row | `missing` |
| `D > 30` | `valid` |
| `1 ≤ D ≤ 30` | `expiring_soon` |
| `D = 0` | `expires_today` |
| `D < 0` | `expired` |

For each threshold in `[30, 7]`:

```text
eligible =
    currentRevision
    AND activeCompany
    AND activeSubject
    AND eligibleRecipient
    AND 1 <= D
    AND D <= threshold
    AND noDeliveryForRevisionRecipientThreshold
```

At `1 ≤ D ≤ 7`, execute this rule during successful upload and renewal.

At `D ≤ 0`, accept a valid historical filing without creating reminders.

Use tenant-local Gregorian date arithmetic. Recheck the date before publication when the operation crosses a local date boundary.

## 8. Transaction ordering

### Upload and replacement

1. Authenticate and authorize before multipart, quota or storage work.
2. Validate the form, actual length, B3 result, expiry and replacement preconditions.
3. Generate the new revision UUID and private key.
4. Enter the authoritative tenant transaction and repeat authorization.
5. Lock the tenant staff row and current slot.
6. Validate active staff and the expected missing or current revision.
7. Calculate projected retained usage.
8. Acquire the object-specific transaction advisory lock.
9. Stage the new validated private object with a bounded timeout.
10. Revalidate applicable state.
11. For replacement, execute applicable guarded file-row release before deleting the old document or its reminders.
12. Capture the old dedicated object locator and matching notification identities.
13. Remove obsolete reminder and inbox state and the previous current row.
14. Insert the new revision and apply transactional accounting.
15. For `1 ≤ D ≤ 7`, evaluate immediate outstanding reminders in this same transaction.
16. Write the mandatory audit event.
17. Commit once.
18. Invalidate quota cache and refresh affected accounts.
19. Pass released locators and the superseded dedicated object through guarded post-commit cleanup.

A failed database transaction preserves the previous document, file references, reminders, usage and audit state.

After the database outcome is known, reconcile the new staged object without deleting an object referenced by a committed revision.

### Individual file-row release

After platform integration, when associated generic file rows are present, use:

```ts
releaseDocumentFiles(
  tx,
  tenantId,
  attachedToType,
  attachedToId,
  authorize,
)
```

Use the agreed company-scope association for a staff-document revision. Never accept attachment type or attachment identity from arbitrary client input.

The callback verifies tenant and association identity and applies `requireCompanyScreen` and fresh `manageStaffDocuments`.

The helper locks rows in ID order and checks all foreign dependencies before removal.

`FOREIGN_FILE_DEPENDENCIES` aborts the transaction and maps to HTTP 409. The previous record stays current. No released object is deleted after rollback.

Normal staff filing creates no artificial `files` row.

### Removal

1. Authenticate and authorize.
2. Resolve the exact tenant/user/revision through an initial lookup.
3. Return `404 DOCUMENT_NOT_FOUND` if that lookup fails.
4. Lock the staff and current document identity.
5. Return `409 DOCUMENT_CONFLICT` if the previously verified revision changed.
6. Require explicit confirmation.
7. Release applicable associated file rows through the guarded helper.
8. Capture the private locator and linked notification identities.
9. Delete matching inbox records, delivery evidence and current document.
10. Apply the byte decrement and mandatory audit.
11. Commit.
12. Invalidate quota cache, refresh accounts and process released objects.

Repeated removal cannot decrement storage twice.

### Download

1. Authenticate, check company scope and perform fresh authorization.
2. Resolve the current revision with explicit tenant and user predicates.
3. Validate the exact private key and ownership.
4. Read bounded private content.
5. Recheck authorization and current revision.
6. Commit the download audit.
7. Return the buffered bytes and safe headers.

A missing object yields `503 DOCUMENT_UNAVAILABLE`. A failed storage read produces no successful download audit.

## 9. Object reconciliation

Use a recoverable inventory of the reserved private namespace.

The storage adapter must support bounded listing equivalent to:

```ts
type StaffObjectPage = {
  objects: Array<{
    key: string
    lastModified: Date
  }>
  nextContinuationToken: string | null
}
```

Limit each page to 500 objects.

Use the following initial implementation defaults:

| Setting | Value |
|---|---:|
| Minimum age for background orphan scanning | 24 hours |
| Individual storage operation timeout | 15 seconds |
| Maximum objects per listing page | 500 |

A confirmed post-commit release can proceed immediately.

For each background candidate:

1. Confirm its last-modified age.
2. Validate the exact reserved namespace, tenant UUID, revision UUID and extension.
3. Establish the verified tenant context.
4. Acquire the same object-specific advisory lock used during upload.
5. Skip busy objects without losing eventual retry eligibility.
6. Check current staff-document references.
7. Use the shared lifecycle reference scan for other valid references.
8. Preserve referenced or ambiguously owned objects.
9. Remove only an unreferenced, verified tenant-owned object.
10. Persist continuation and sanitized recovery counts.

After platform integration, translate the dedicated key into its approved internal private locator and invoke `deleteObjectIfUnreferenced`.

The shared reference scan must include tenant-qualified `staff_documents.object_key` references and existing general file and version references.

Reconciliation must continue after tenant deletion. The UUID embedded in the reserved namespace permits ownership verification without depending on a live tenant slug.

Persist the opaque listing continuation separately from document evaluation progress. Restart at the beginning after a complete scan. If a provider continuation expires, restart the scan safely.

Failures remain discoverable through subsequent sweeps. Never advance past unrecorded failed work permanently.

Do not log raw keys, locators, original filenames or document contents.

## 10. Scheduler progress and reminder processing

### Internal progress model

Use versioned JSON in the two reserved settings records from §5.

The expiry cursor includes:

| Property | Constraint |
|---|---|
| `version` | Integer `1` |
| `lastTenantId` | Canonical UUID or null |
| `lastDocumentId` | Canonical UUID or null |
| `sweepStartedAt` | Server-generated UTC instant |
| `retryTenants` | Deduplicated internal retry positions for incomplete tenants |

A retry position contains only a tenant UUID and the last successfully committed document UUID or null.

The cleanup cursor includes:

| Property | Constraint |
|---|---|
| `version` | Integer `1` |
| `continuationToken` | Opaque provider continuation string or null |
| `sweepStartedAt` | Server-generated UTC instant |

Internal cursor values are server-generated. Reject invalid structure and never consume a client-provided checkpoint.

### Processing algorithm

1. Authenticate the scheduler request.
2. Acquire scheduler coordination ownership using the existing PostgreSQL locking mechanism. Overlapping requests must not overwrite one another's progress.
3. Load and validate persisted progress.
4. Enumerate company identifiers in ascending order through the reviewed system path.
5. Enter `withTenant(systemTenant(tenantId, reason), callback)` separately for each company.
6. Resolve station availability, active company state and local date within that tenant.
7. Select current documents in ascending `id` order using `tenant_id = currentTenantId`, the keyset boundary and `LIMIT 500`.
8. Evaluate active staff documents and independently eligible thresholds.
9. Resolve distinct current recipients using explicit tenant predicates and the recipient's own scope.
10. Lock and revalidate the document and date before publication.
11. Insert eligible delivery claims and publish inbox rows atomically.
12. Commit the tenant batch.
13. Persist the last committed `(tenant_id, id)` checkpoint.
14. Issue account-targeted refresh for committed publications.
15. Continue subsequent batches within the invocation budget.
16. Persist incomplete tenant positions and continue later companies after an isolated failure.
17. Revisit failed positions on subsequent invocations without abandoning the main sweep.
18. Complete the sweep, return to the initial cursor and begin the next cycle.
19. Process bounded storage reconciliation using its independent continuation.

Progress rules:

- Each document batch contains at most 500 rows.
- Normal traversal follows ascending `(tenant_id, id)`.
- Retry positions follow the same keyset order within their tenant.
- Persist advancement only after successful tenant commit.
- A crash between commit and checkpoint advancement may repeat work. Delivery uniqueness prevents duplicate publication.
- A rollback must never advance that tenant's successful position.
- Newly inserted UUIDs behind the cursor are reconsidered on the next sweep. Immediate filing covers the late-upload window.
- The scheduler must drain enough batches under normal operation to complete every eligible tenant-local day.
- At an invocation time limit, persist progress and report incomplete work for prompt continuation.
- A failed tenant must not consume all retry capacity before other companies are visited.
- Protect checkpoint updates from stale writers and release scheduler coordination after completion or failure.

The server exposes only aggregate counters.

### Immediate filing

Use the same recipient, authorization, threshold and publication routines within the filing transaction.

A successful new revision with `1 ≤ D ≤ 7` must complete evaluation before the filing transaction commits.

A publication failure rolls back the filing transaction and associated reminder claims. An absence of eligible recipients is a successful evaluation with no claims.

Reading, dismissing or losing a realtime refresh does not change delivery uniqueness.

## 11. Permanent tenant deletion

Both deletion paths execute feature cleanup inside their existing transaction.

1. Preserve the existing billing lock order and financial checks.
2. Lock the target tenant.
3. Establish transaction-local `app.tenant_id` before any staff-document query.

```sql
SELECT set_config('app.tenant_id', $1, true)
```

4. Use the existing-transaction tenant execution form described in `plan.md` with company system scope and application-role isolation.
5. Apply explicit `tenant_id = targetTenantId` conditions to every tenant-owned operation.
6. Capture private object locators and matching notification references.
7. Delete only the matching global inbox entries.
8. Delete the target tenant's reminder records.
9. Delete its current staff documents.
10. Delete associated audit records before their user parents.
11. Remove corresponding internal retry positions without changing unrelated company progress.
12. Continue existing FK-safe permanent deletion and final usage cleanup.
13. Commit once.
14. Perform guarded physical cleanup and surviving-account refresh after commit.

The same-transaction tenant wrapper cannot allocate an independent connection or commit separately.

Restore the administrative role boundary before existing privileged administrative work. Preserve context for the intended transaction and prevent pooled-session leakage.

Account company deletion explicitly performs its feature cleanup while replica mode suppresses ordinary triggers.

`cascadeDeleteTenant` must pass with `track_storage` enabled. If the inherited issue is reproduced, apply the smallest necessary correction after platform coordination.

Permanent tenant deletion does not call `pospay_file_row_has_foreign_dependencies` or `releaseDocumentFiles` as an individual document-release operation.

A deletion rollback preserves the complete original state and private objects. Another company's data, notifications and accounting remain unchanged.

## 12. Migration discipline

- Deliver one PM-numbered SQL migration under `drizzle/`.
- Add its contiguous journal entry with a strictly increasing `when`.
- Produce the matching schema snapshot.
- Preserve compatibility with the all-pending-migrations transaction.
- Include no independent `BEGIN` or `COMMIT`.
- Preserve existing function grants and storage contributions.
- Explicitly define new trigger privileges.
- Include the minimal normal-trigger correction in M-413 if database changes are required.
- Verify the final platform migration number after integration.
- Run from-empty replay and clean generation.
- Include no unrelated attachment conversion, branch assignment, tenant override backfill or production cleanup.

