# POST — Evaluate staff-document expiry

**Path** `/api/cron/staff-document-expiry`  
**Handler** `src/app/api/cron/staff-document-expiry/route.ts`  
**Classification** Reviewed system scheduler route

## Authorization

Use `isValidCronAuthorization(request.headers.get('authorization'))` from `src/lib/security/internal-secret.ts`.

Authenticate before database, checkpoint or storage access.

An ordinary company or account session does not authorize this request.

Never include scheduler credentials in logs or responses.

## Schedule

Invoke hourly through the existing external scheduling mechanism documented in `docs/pospay/DEPLOY_DOKPLOY.md`.

Each eligible company must receive successful evaluation at least once per local calendar day under normal operation.

The upload and replacement path also invokes the shared evaluator for `1 ≤ D ≤ 7` without calling this HTTP endpoint.

## Request

```http
POST /api/cron/staff-document-expiry
Authorization: Bearer <scheduler-provided-secret>
```

No body.

Reject tenant IDs, recipient IDs, document IDs, date overrides, cursor parameters, batch-size controls and administrative execution options supplied by callers.

Controlled dates belong to isolated tests.

## Processing

### Scheduler coordination

Load internal progress using the reviewed system path.

Protect checkpoint updates from overlapping executions. A concurrent invocation that cannot acquire processing ownership must leave the existing cursor unchanged and report incomplete work.

Privileged access is restricted to company identifier enumeration and internal job progress.

### Tenant isolation

For each enumerated company, establish a separate `withTenant(systemTenant(tenantId, reason), callback)` context.

Document, staff, recipient, membership, scope and delivery queries must remain inside that company's tenant context.

Every tenant-owned query must include the explicit tenant condition.

No cross-tenant staff-document or recipient scan is allowed.

Skip companies outside station availability and companies that are locked, suspended or cancelled.

### Ordering and continuation

1. Enumerate company identifiers in ascending order.
2. Within each tenant, select eligible current documents by ascending `id`.
3. Process the logical `(tenant_id, id)` order.
4. Limit each document batch to 500.
5. Commit each successful tenant batch.
6. Persist the last committed keyset position.
7. Continue from the persisted position on the next batch or invocation.
8. Preserve independent retry positions for failed tenants.
9. Continue later companies after an isolated failure.
10. Restart the ordered scan after completing the sweep.

A failure before commit must not advance the affected successful position.

A crash after commit but before checkpoint persistence may replay the batch. Database delivery uniqueness prevents duplicates.

Process multiple batches per invocation as capacity permits. Return incomplete status with persisted continuation when the invocation cannot finish the sweep.

Do not restart from the first document on every invocation.

### Reminder evaluation

Resolve the local date using the company's timezone with `Asia/Kuwait` fallback.

For each current document belonging to an active staff member, evaluate:

```text
D = expiryDate - tenantToday
```

| Days remaining | Outstanding thresholds to consider |
|---|---|
| Above 30 | None |
| 8–30 | 30 |
| 1–7 | 30 and 7 |
| 0 or below | None |

Resolve distinct linked active account recipients with active same-tenant membership, company-wide scope, enabled HR and effective `manageStaffDocuments`.

Lock and recheck the current revision, recipient eligibility and tenant-local date before delivery.

Never create a new advance reminder on the expiry day.

Insert each missing claim and publish the corresponding inbox record atomically.

### Upload-time evaluation

The shared evaluator accepts an existing tenant transaction and a newly published revision.

For `1 ≤ D ≤ 7`, evaluate the eligible outstanding thresholds before committing the upload or replacement.

A filing at `D = 1` immediately before midnight must not depend on the next hourly invocation.

When the tenant-local date has already reached expiry before publication, suppress the advance reminder.

### Private-object reconciliation

Process an independent bounded listing page of at most 500 private objects using the persisted cleanup continuation.

Require valid ownership, sufficient background age, the shared object lock and no remaining references.

Use the platform guarded object lifecycle after integration.

Preserve busy, referenced, malformed, ambiguously owned and retryable objects.

Continue reconciliation after tenant deletion.

## Reminder content

The following values are internal persisted descriptors.

| Property | Value |
|---|---|
| Type | `staff_document_expiry` |
| Message key | `staff.documents.expiryReminder` |
| Title key | `staff.documents.expiryReminder.title` |
| Message translation key | `staff.documents.expiryReminder.message` |
| Parameters | `{"thresholdDays":"30"}` or `{"thresholdDays":"7"}` |
| Link | Fixed protected company entry |
| Realtime | Account notification identity and action only |

Each parameter must be an approved string value of at most 500 characters. The parameter must match its delivery threshold.

Reject invalid keys, additional properties, nested values, missing values, unsupported thresholds and overlength values atomically.

Render title and message through i18n at read time using the recipient's current saved language with Arabic fallback.

The display text identifies the applicable reminder window without claiming an exact number of remaining days during catch-up.

Exclude employee names, staff identifiers, revision identifiers, document numbers, filenames, content and storage references from notification copy, metadata and broadcast payloads.

## Response

`200 OK` after a complete successful run.

```json
{
  "success": true,
  "tenantsEvaluated": 12,
  "tenantsSkipped": 2,
  "tenantsFailed": 0,
  "documentsEvaluated": 538,
  "batchesCommitted": 3,
  "notificationsCreated": 14,
  "duplicateClaimsSkipped": 9,
  "objectsDeleted": 3,
  "cleanupPending": 0,
  "hasMore": false
}
```

All counters are nonnegative integers.

`notificationsCreated` counts committed publications only.

`batchesCommitted` counts successful document-processing batches.

`hasMore` identifies unfinished scheduled traversal or reconciliation.

Return aggregate information only. Never expose checkpoint values, tenant names, staff identifiers, recipient identities, storage paths or credentials.

## Errors and partial completion

| HTTP | Code | Condition |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Unsupported parameters or request body |
| 401 | `UNAUTHORIZED` | Missing or invalid scheduler authorization |
| 503 | `EVALUATION_INCOMPLETE` | Tenant failure, unfinished work, unavailable coordination or retryable cleanup |
| 500 | `INTERNAL_ERROR` | Scheduler initialization or global enumeration failure |

Example partial completion:

```json
{
  "success": false,
  "code": "EVALUATION_INCOMPLETE",
  "tenantsEvaluated": 11,
  "tenantsSkipped": 2,
  "tenantsFailed": 1,
  "documentsEvaluated": 500,
  "batchesCommitted": 1,
  "notificationsCreated": 12,
  "duplicateClaimsSkipped": 8,
  "objectsDeleted": 2,
  "cleanupPending": 1,
  "hasMore": true
}
```

Previously committed tenant results remain valid.

A retry resumes outstanding work. Realtime broadcast failure must not generate another notification or undo committed inbox delivery.

## Idempotency

The database uniqueness key is:

```text
(tenant_id, document_id, recipient_account_id, threshold_days)
```

| Situation | Expected behavior |
|---|---|
| Repeated execution | No duplicate notification |
| Overlapping executions | One committed claim per unique key |
| Read notification | Existing evidence prevents redelivery |
| Dismissed notification | Delivery evidence remains |
| Application restart | Persisted claims and progress remain authoritative |
| Crash before batch commit | Retry the uncommitted position |
| Crash after commit before checkpoint update | Replay safely without duplicate publication |
| Renewal | New revision starts independent eligibility |
| Removal | No subsequent eligibility |
| No eligible recipient | No claim. Reconsider during a later eligible evaluation. |
| Lost permission | No new delivery |
| Late filing at `D = 1–7` | Immediate evaluation of all outstanding thresholds |
| Expiry today or earlier | No advance reminder |
| Failed tenant | Persist retry position and continue later companies |
| More than 500 documents | Resume subsequent batches until traversal completes |

## Operational evidence

Local invocation and controlled-clock tests establish application behavior.

External registration, actual scheduled execution and sustained delivery timing remain operational verification items under Not verified until supporting evidence is available.

