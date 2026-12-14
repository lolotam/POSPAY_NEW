# Contract: Attendance QR Settings

**Methods**: `GET /api/attendance/settings`, `PUT /api/attendance/settings`  
**Handler**: `src/app/api/attendance/settings/route.ts`

## Purpose

Return authorized display branches and configure rotation.

## Shared Authorization

Require an authenticated active local company user, applicable active membership and fresh `displayAttendanceQr` permission.

Apply current station 1.9 scope.

Check `isAttendanceEnabledFor(tenant/activity)` (FR-006) for reads and updates across all business types. Use the current tenant for company defaults. Offer only authorized active branches of active parent activities with attendance enabled.

Configuration and display do not require an employee profile.

## GET

No query parameters or request body.

### Success

`200 OK`

```json
{
  "allowedSeconds": [30, 45, 60],
  "tenantDefaultSeconds": 30,
  "canEditTenantDefault": true,
  "branches": [
    {
      "id": "11111111-1111-4111-8111-111111111111",
      "code": "SAL-01",
      "name": "Salon One",
      "nameAr": "الصالون الأول",
      "overrideSeconds": 45,
      "effectiveSeconds": 45
    },
    {
      "id": "22222222-2222-4222-8222-222222222222",
      "code": "SAL-02",
      "name": "Salon Two",
      "nameAr": "الصالون الثاني",
      "overrideSeconds": null,
      "effectiveSeconds": 30
    }
  ]
}
```

`nameAr` may be null.

`effectiveSeconds` represents the configured duration for the next newly established window.

The display-token response remains authoritative for the active window.

Scoped operators receive only authorized branches, the inherited default and `canEditTenantDefault: false`.

A valid operator with no eligible branches receives an empty branch list and an actionable unavailable state.

No employee or attendance evidence is returned.

## PUT

Use a strict discriminated request union.

### Change tenant default

```json
{
  "scope": "tenant",
  "rotationSeconds": 45
}
```

Requires company scope and `displayAttendanceQr`.

### Change branch override

```json
{
  "scope": "branch",
  "branchId": "11111111-1111-4111-8111-111111111111",
  "rotationSeconds": 60
}
```

Requires current access to the selected active branch under FR-006.

### Restore branch inheritance

```json
{
  "scope": "branch",
  "branchId": "11111111-1111-4111-8111-111111111111",
  "inherit": true
}
```

Apply the same branch authorization and FR-006 checks as for changing an override. Clear the configured override while preserving the active issued window.

### Validation

```ts
z.union([
  z.literal(30),
  z.literal(45),
  z.literal(60),
])
```

Reject numeric strings, booleans, null, fractions, unsupported values and additional fields.

Reject requests combining `inherit` with `rotationSeconds`.

Reject tenant-level changes containing a branch ID.

Reject caller-supplied tenant identifiers, actor identifiers, current window fields and expiration values.

### Branch success

`200 OK`

```json
{
  "scope": "branch",
  "branchId": "11111111-1111-4111-8111-111111111111",
  "overrideSeconds": 60,
  "effectiveSeconds": 60,
  "appliesFrom": "2026-12-13T06:00:30.000Z"
}
```

For inheritance, `overrideSeconds` is null.

`appliesFrom` is the current window end when an active window exists.

When no active window exists, `appliesFrom` is null and the next issuance uses the configured value.

### Tenant success

```json
{
  "scope": "tenant",
  "tenantDefaultSeconds": 45,
  "application": "next_inherited_branch_window"
}
```

Inherited branches adopt the change independently at their next issued windows.

Explicit branch overrides remain unchanged.

### Persistence

1. Commit the settings-write allowance.
2. Enter the authenticated tenant transaction.
3. Revalidate identity, permission and current scope.
4. Lock configuration rows in tenant-then-branch order.
5. Apply the validated configuration.
6. Preserve all active window fields.
7. Write the actual change audit in the same transaction.
8. Return the committed configured value.

An unchanged PUT preserves configuration and creates no duplicate change audit.

### Rate Limit

Ten settings writes per tenant and local operator per 60 seconds.

Return a positive whole-second `Retry-After` when exhausted.

The GET operation does not consume the settings-write allowance.

## Errors

| HTTP | Code |
|---|---|
| 400 | `INVALID_REQUEST` |
| 400 | `INVALID_ROTATION_SECONDS` |
| 401 | `UNAUTHENTICATED` |
| 403 | `DISPLAY_FORBIDDEN` |
| 403 | `COMPANY_SCOPE_REQUIRED` |
| 403 | `BRANCH_FORBIDDEN` |
| 404 | `BRANCH_UNAVAILABLE` |
| 429 | `RATE_LIMITED` |
| 503 | `SERVICE_UNAVAILABLE` |

All responses use `Cache-Control: private, no-store`.

Configuration changes preserve existing valid challenges.

Branch deactivation, current subject authorization and signing-key revocation retain independent enforcement.

