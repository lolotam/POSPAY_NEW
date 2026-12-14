# GET — Staff selection

**Path** `/api/hr/staff-documents`  
**Handler** `src/app/api/hr/staff-documents/route.ts`  
**Disposition** `C`

## Shared authorization and error contract

This section is authoritative for all five person-facing handlers.

| Operation | Contract |
|---|---|
| Staff selection | [list-staff.md](./list-staff.md) |
| Current staff file | [get-staff-documents.md](./get-staff-documents.md) |
| Upload and replacement | [upload-staff-document.md](./upload-staff-document.md) |
| Authenticated download | [download-staff-document.md](./download-staff-document.md) |
| Confirmed removal | [delete-staff-document.md](./delete-staff-document.md) |

### Authorization sequence

1. Authenticate through `authWithCompany`.
2. Reject missing or invalid company sessions with `401 UNAUTHORIZED`.
3. Establish the session tenant context and current branch scope.
4. Call `requireCompanyScreen(scopeOf(session))`.
5. Reject unavailable or inactive companies with `403 COMPANY_ACCESS_DENIED`.
6. Resolve the current actor and active membership when applicable.
7. Call `requireFreshPermission` for `manageStaffDocuments` inside the tenant transaction.
8. Apply the refusal mapping below.
9. Verify salon station availability. Return `403 FEATURE_UNAVAILABLE` when unavailable.
10. Apply explicit tenant, staff and revision predicates to protected operations.

The scope refusal takes precedence over protected lookups, multipart parsing, quota checks, storage access and file-row release.

Do not provision missing actors or accept caller-selected tenant context.

### Authoritative fresh-permission mapping

Implement this table once in `src/lib/staff-documents/access.ts` using an exhaustive mapping over `FreshPermissionRefusalCode`.

| `requireFreshPermission` refusal | HTTP | Public `code` |
|---|---:|---|
| `NO_TENANT_CONTEXT` | 503 | `PERMISSION_UNREADABLE` |
| `NO_ACTIVE_ACTOR` | 403 | `COMPANY_ACCESS_DENIED` |
| `AMBIGUOUS_ACTOR` | 403 | `COMPANY_ACCESS_DENIED` |
| `MEMBERSHIP_MISSING` | 403 | `COMPANY_ACCESS_DENIED` |
| `MEMBERSHIP_INACTIVE` | 403 | `COMPANY_ACCESS_DENIED` |
| `PERMISSION_NOT_HELD` | 403 | `PERMISSION_NOT_HELD` |
| `MODULE_DISABLED` | 403 | `MODULE_DISABLED` |
| `PERMISSION_UNREADABLE` | 503 | `PERMISSION_UNREADABLE` |

Missing authorization context must fail closed. No fallback to cached permissions, default roles or another identity is permitted.

A failed transaction that cannot safely continue must roll back before returning an unavailable or internal error.

### Common error envelope

```json
{
  "error": "A safe generic message",
  "code": "COMPANY_ACCESS_DENIED"
}
```

Preserve the existing scope response exactly.

```json
{
  "error": "A safe generic message",
  "reason": "COMPANY_SCOPE_REQUIRED"
}
```

The scope response uses HTTP 403 and `reason`. Other feature errors use `code`.

Never return helper diagnostic reasons, SQL errors, object paths, internal actor-resolution details or foreign-record existence.

The UI translates stable codes and reasons through its message namespace.

### Common response headers

```http
Cache-Control: private, no-store
```

Apply to successful and failed person-facing responses.

## Authorization

Authenticated active salon company actor with company scope, enabled HR and fresh `manageStaffDocuments`.

Neither payroll access nor `manageEmployees` is required.

## Request

No body.

| Query parameter | Type | Required | Default |
|---|---|---|---|
| `search` | Trimmed string, maximum 100 characters | No | Empty |
| `status` | `active`, `inactive` or `all` | No | `active` |
| `page` | Integer ≥ 1 | No | `1` |
| `pageSize` | Integer 1–100 | No | `25` |

Reject unsupported query parameters, caller-supplied tenant context and branch selectors.

Use bounded tenant-qualified search with deterministic display name and user UUID ordering.

## Response

`200 OK`

```json
{
  "data": [
    {
      "userId": "11111111-1111-4111-8111-111111111111",
      "fullName": "Sample Employee",
      "isActive": true
    }
  ],
  "pagination": {
    "page": 1,
    "pageSize": 25,
    "total": 1,
    "totalPages": 1
  }
}
```

Empty results return `data: []`.

Exclude email, phone, payroll data, account credentials, branch grants, document metadata and storage information.

## Errors

Apply the shared authorization and error contract above.

| HTTP | Code | Condition |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Invalid query or unsupported parameter |
| 500 | `INTERNAL_ERROR` | Unexpected application failure |

