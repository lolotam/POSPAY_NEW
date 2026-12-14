# GET — Current staff file

**Path** `/api/hr/staff-documents/{userId}`  
**Handler** `src/app/api/hr/staff-documents/[userId]/route.ts`  
**Disposition** `C`

## Authorization

Apply the [shared authorization and error contract](./list-staff.md#shared-authorization-and-error-contract), including its exhaustive fresh-permission mapping and company-scope precedence.

An authorized actor may review an inactive staff member's retained documents.

## Request

| Parameter | Location | Type |
|---|---|---|
| `userId` | Path | UUID |

No body, branch identifier or caller-selected tenant.

Resolve the staff member using the current tenant and submitted user UUID together.

## Response

`200 OK`

```json
{
  "staff": {
    "userId": "11111111-1111-4111-8111-111111111111",
    "fullName": "Sample Employee",
    "isActive": true
  },
  "asOfDate": "2026-12-13",
  "timeZone": "Asia/Kuwait",
  "documents": [
    {
      "documentType": "residence_permit",
      "status": "expiring_soon",
      "document": {
        "id": "22222222-2222-4222-8222-222222222222",
        "expiresOn": "2027-01-12",
        "uploadedAt": "2026-12-13T08:30:00.000Z",
        "mimeType": "application/pdf",
        "fileSize": 245760
      }
    },
    {
      "documentType": "health_certificate",
      "status": "missing",
      "document": null
    }
  ]
}
```

Return one slot per supported document type, including missing records.

### Response types

| Field | Schema |
|---|---|
| `asOfDate` | Tenant-local Gregorian `YYYY-MM-DD` |
| `timeZone` | Resolved IANA timezone |
| `documentType` | `residence_permit` or `health_certificate` |
| `status` | `missing`, `valid`, `expiring_soon`, `expires_today` or `expired` |
| `document.id` | Current immutable revision UUID |
| `expiresOn` | Gregorian `YYYY-MM-DD`, year `0001–9999` |
| `uploadedAt` | ISO 8601 UTC instant |
| `mimeType` | `application/pdf`, `image/jpeg` or `image/png` |
| `fileSize` | Integer 1–10,485,760 bytes |

### Status rules

| Condition | API status |
|---|---|
| Missing revision | `missing` |
| `D > 30` | `valid` |
| `1 ≤ D ≤ 30` | `expiring_soon` |
| `D = 0` | `expires_today` |
| `D < 0` | `expired` |

The English display of `expires_today` is `Expires today`.

The current UUID supplies the expected revision for replacement and removal.

The client constructs the protected application download path using the returned identifiers.

Return no storage key, private locator, public URL, signed URL, original filename or generic file identifier.

```http
Cache-Control: private, no-store
```

## Errors

Apply all shared authentication, scope, authorization and availability errors.

| HTTP | Code | Condition |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Invalid UUID |
| 404 | `STAFF_NOT_FOUND` | Missing or foreign staff user |
| 500 | `INTERNAL_ERROR` | Unexpected failure |

Missing and foreign staff identifiers produce identical status and response bodies.

