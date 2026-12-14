# POST — Upload or replace a staff document

**Path** `/api/hr/staff-documents/{userId}/upload`  
**Handler** `src/app/api/hr/staff-documents/[userId]/upload/route.ts`  
**Disposition** `C`

## Authorization

Apply the [shared authorization and error contract](./list-staff.md#shared-authorization-and-error-contract).

Require company-wide scope, enabled HR and fresh `manageStaffDocuments` before parsing multipart content, checking quota or accessing storage.

The target staff user must be active and belong to the current tenant.

Repeat authoritative authorization before mutation.

## Request

```http
Content-Type: multipart/form-data
```

| Field | Location | Type | Required |
|---|---|---|---|
| `userId` | Path | UUID | Yes |
| `documentType` | Form | `residence_permit` or `health_certificate` | Yes |
| `expiresOn` | Form | Gregorian `YYYY-MM-DD` with year `0001–9999` | Yes |
| `file` | Form | Exactly one binary file | Yes |
| `expectedDocumentId` | Form | UUID | Replacement only |
| `confirmReplacement` | Form | Literal `true` | Replacement only |

Initial upload omits both replacement fields and requires the selected slot to be missing.

Replacement requires both fields and an exact match with the current tenant/user/type revision.

Reject duplicate fields, additional files and caller-controlled tenant, uploader, privacy, object-key, storage, notification or branch fields.

### Validation

- Bound multipart processing.
- Require actual file size from 1 through 10,485,760 bytes inclusive.
- Apply `validateFile` with the station-specific limit.
- Call B3 `checkUploadedFileType` with PDF, JPEG and PNG.
- Set `requireExtensionMatch: true`.
- Preserve B3 refusal codes.
- Store the detected MIME and canonical extension.
- Reject malformed or impossible Gregorian dates, including year `0000`.
- Accept valid past expiry dates.

### Storage quota

Calculate projected retained bytes using authoritative usage and credit for the replaced revision.

Refuse projected usage above the effective cap before accepting permanent storage. Recheck the final mutation transactionally.

### Storage privacy

Use the private-attachments transport exclusively.

Both `ATTACHMENTS_PRIVATE=true` and the disabled setting must produce the same confidential behavior.

Do not create a public URL, public preview, reusable signed URL, general file row, thumbnail or generic deduplication candidate for a normal filing.

## Revision and transaction behavior

Lock the tenant-qualified staff row and current slot before authoritative comparison.

For initial filing, an occupied slot returns `409 DOCUMENT_CONFLICT`.

For replacement, compare `expectedDocumentId` only with the current tenant-qualified slot. A missing or changed expected revision returns `409 DOCUMENT_CONFLICT`.

Never perform a global identifier lookup to explain a mismatch.

Capture the superseded revision, existing notification identities and internal object locator.

After platform integration, use `releaseDocumentFiles(tx, tenantId, attachedToType, attachedToId, authorize)` inside the same tenant transaction whenever associated generic file rows must be released.

The callback requires company scope, fresh `manageStaffDocuments`, matching tenant and matching attachment identity.

A foreign dependency refusal aborts the entire filing transaction and returns `409 FOREIGN_FILE_DEPENDENCIES`.

Do not delete the previous document, its stored file, notifications or usage on refusal.

A newly staged object from a failed attempt remains inaccessible and must be reconciled.

## Immediate reminder evaluation

Calculate `D` from the tenant-local date.

| Days remaining | Filing behavior |
|---|---|
| `D > 30` | No reminder |
| `8 ≤ D ≤ 30` | Scheduled evaluation |
| `1 ≤ D ≤ 7` | Evaluate both outstanding thresholds inside the filing transaction |
| `D ≤ 0` | No advance reminder |

Apply the same recipient, threshold, uniqueness and publication rules as [evaluate-expiry.md](./evaluate-expiry.md).

A late filing with no prior claims and an eligible recipient produces one 30-day claim and one 7-day claim.

Publication failure rolls back filing. No eligible recipients is a successful evaluation with zero claims.

Never publish an advance reminder on the expiry day.

## Response

`201 Created` for initial upload.

`200 OK` for replacement.

```json
{
  "operation": "replaced",
  "documentType": "residence_permit",
  "status": "valid",
  "document": {
    "id": "33333333-3333-4333-8333-333333333333",
    "expiresOn": "2027-12-13",
    "uploadedAt": "2026-12-13T09:00:00.000Z",
    "mimeType": "application/pdf",
    "fileSize": 318400
  }
}
```

`operation` is `created` or `replaced`.

Use the current document schema in [get-staff-documents.md](./get-staff-documents.md).

Do not include recipient identities, notification descriptors, internal storage paths or released object URLs.

```http
Cache-Control: private, no-store
```

## Errors

Apply the shared authentication and authorization errors.

| HTTP | Code | Condition |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Invalid UUID, missing fields, duplicated fields or malformed form |
| 400 | `INVALID_DOCUMENT_TYPE` | Unsupported document type |
| 400 | `INVALID_EXPIRY_DATE` | Missing, malformed, impossible or out-of-range date |
| 400 | `EMPTY_FILE` | Zero bytes |
| 400 | `INVALID_FILE_TYPE` | B3 unsupported or unidentified content |
| 400 | `FILE_TYPE_MISMATCH` | Contradictory MIME, missing extension or mismatched extension |
| 400 | `REPLACEMENT_CONFIRMATION_REQUIRED` | Incomplete replacement request |
| 402 | `STORAGE_LIMIT` | Insufficient tenant quota |
| 404 | `STAFF_NOT_FOUND` | Missing or foreign staff |
| 409 | `STAFF_INACTIVE` | Inactive target staff |
| 409 | `DOCUMENT_CONFLICT` | Occupied initial slot or stale replacement |
| 409 | `FOREIGN_FILE_DEPENDENCIES` | Guarded file-row release refused |
| 413 | `FILE_TOO_LARGE` | File exceeds 10 MiB |
| 415 | `UNSUPPORTED_MEDIA_TYPE` | Request is not multipart |
| 503 | `STORAGE_UNAVAILABLE` | Storage or authoritative quota information unavailable |
| 500 | `INTERNAL_ERROR` | Unexpected transaction, audit or reminder publication failure |

Quota refusals additionally include `"quotaType": "file"`.

The foreign dependency response contains a safe localized conflict message and no details about the other tenant or its records.

## Post-commit effects

- Invalidate the quota cache.
- Refresh affected inboxes.
- Submit each released locator to the shared `deleteObjectIfUnreferenced` helper.
- Delete the superseded dedicated private file when its final reference has been removed.
- Preserve pending cleanup after transient storage failure.

A successful replacement creates a new revision UUID and immediately invalidates the old application download link.

A cleanup failure after commit does not revert the successful replacement.

