# GET — Download a current staff document

**Path** `/api/hr/staff-documents/{userId}/{documentId}/download`  
**Handler** `src/app/api/hr/staff-documents/[userId]/[documentId]/download/route.ts`  
**Disposition** `C`

## Authorization

Apply the [shared authorization and error contract](./list-staff.md#shared-authorization-and-error-contract) on every request.

Require an active salon company actor, company scope, enabled HR and fresh `manageStaffDocuments`.

An authorized actor may download an inactive staff member's retained document.

A previously obtained application link conveys no independent authorization.

## Request

| Parameter | Location | Type |
|---|---|---|
| `userId` | Path | UUID |
| `documentId` | Path | Current revision UUID |

No body or storage-key parameter.

Match the current tenant, user and document together.

Reject missing, foreign, mismatched and superseded identifiers identically.

## Processing

1. Authenticate and apply the common authorization rules.
2. Resolve the current tenant-qualified revision.
3. Validate the reserved private namespace and embedded tenant ownership.
4. Retrieve the object through the private storage transport.
5. Buffer no more than the permitted maximum file size.
6. Verify authorization and current revision again.
7. Commit the tenant download audit.
8. Release the response bytes.

The general `ATTACHMENTS_PRIVATE` rollout must not affect this behavior.

Do not redirect to storage, create a public URL or provide a reusable download credential.

## Response

`200 OK`

Binary content with its detected MIME type.

```http
Content-Type: application/pdf
Content-Disposition: attachment; filename="residence-permit.pdf"
Content-Length: 245760
Cache-Control: private, no-store
X-Content-Type-Options: nosniff
```

### Generated filenames

| Document type | Base filename |
|---|---|
| `residence_permit` | `residence-permit` |
| `health_certificate` | `health-certificate` |

Append the canonical detected extension `pdf`, `jpg` or `png`.

Return no original filename, public URL, raw storage key, private storage locator or signed URL.

A successful response requires a committed tenant audit event.

## Errors

Apply all shared authentication, scope, permission and availability errors.

| HTTP | Code | Condition |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Malformed identifier |
| 404 | `DOCUMENT_NOT_FOUND` | Missing, foreign, mismatched, removed or superseded revision |
| 503 | `DOCUMENT_UNAVAILABLE` | Missing or unreadable stored object |
| 500 | `INTERNAL_ERROR` | Audit or unexpected application failure |

Errors return JSON through the common envelope.

A failed storage read or audit must release no file bytes.

All responses use private no-store caching.

