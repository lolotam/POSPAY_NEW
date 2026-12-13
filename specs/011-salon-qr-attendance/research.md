# Research: Salon 4.7 — QR Attendance

**Date**: 2026-12-13  
**Station**: 4.7  
**Review tier**: HEAVY  
**Reference**: [spec.md](./spec.md)

## 1. Attendance Identity

Resolve an existing tenant-local `users.id` inside the authenticated tenant transaction.

An account-backed actor requires exactly one matching local user and exactly one active current tenant membership, with ambiguous membership data refused.

A legacy local actor must resolve the existing session user within the current tenant.

Require `employee_profiles.employment_status = 'active'` for clock operations and personal history.

Do not create or link users during attendance.

### Repository evidence

- `src/lib/auth/index.ts`
- `src/lib/auth/resolve-user.ts`
- `src/lib/db/tenant-context.ts`
- `src/lib/db/schema.ts`

`session.user.id` may contain an account identifier. Existing provisioning helpers are unsuitable for establishing an attendance subject.

## 2. Display Permission

Add `displayAttendanceQr` to the existing permission matrix, labels and categories in `src/lib/auth/roles.ts`.

| Role | Default |
|---|---|
| `owner` | Granted |
| `manager` | Granted |
| `hr_manager` | Granted |
| Other built-in roles | Denied |

Preserve company overrides and custom-role precedence.

Use existing management paths.

- `src/app/api/role-permissions/route.ts`
- `src/app/api/custom-roles/route.ts`
- `src/app/api/custom-roles/[id]/route.ts`
- `src/app/c/[slug]/settings/role-permissions/page.tsx`

Use `requireFreshPermission()` from `src/lib/auth/require-fresh-permission.ts` for issuance and settings.

The attendance permission operates independently of HR management and payroll browsing.

Verify fresh permission behavior against the existing permission matrix and company overrides.

No role-override backfill is required.

## 3. Current Branch Authorization

Use current local identity and station 1.9 authorization.

Company scope covers eligible branches of the tenant.

Activity grants expand to their branches. Direct grants cover the authorized branch.

Empty resolved scope permits no branch action.

Unresolved scope fails closed.

Independently enforce active branch, active parent activity and `activities.business_type = 'salon'`.

Support mixed-business companies.

### Repository evidence

- `src/lib/branches/scope.ts`
- `src/lib/branches/operations.ts`
- `src/lib/branches/staff.ts`
- `src/lib/db/tenant-context.ts`

The tenant context can reuse request scope between transactions. Attendance must explicitly obtain current scope inside the transaction responsible for the protected operation after any preceding limiter transaction.

Existing generic branch option endpoints require unrelated permissions. Attendance supplies its own scoped options.

## 4. Rotation and Window Coordination

Support numeric `30 | 45 | 60`, default 30.

Store tenant defaults and branch overrides in `attendance_qr_settings`.

The branch row retains the current issued window.

### Resolution algorithm

1. Establish the tenant-default row when required for coordination.
2. Acquire the tenant-default read lock.
3. Establish the branch row using conflict-safe insertion.
4. Acquire the branch row lock.
5. Capture authoritative database time.
6. Reuse a currently valid window.
7. Otherwise resolve branch override, tenant default or 30.
8. Calculate the next aligned window.
9. Persist its start and duration.
10. Sign the challenge and return actual boundaries.

Use Unix epoch alignment for the first window.

For later issuance, use the previous window end as anchor.

```text
anchor = previousWindowEnd
start = anchor + floor((serverNow - anchor) / N) * N
end = start + N
```

Use whole-second boundaries and full-precision authoritative validity comparisons.

Reject authoritative time that precedes the retained window start.

### Example

| Time | Outcome |
|---|---|
| 09:00:00 | Issue a 30-second window |
| 09:00:12 | Configure 45 seconds |
| 09:00:20 | Original window remains valid |
| 09:00:30 | Next issued window uses 45 seconds |
| 09:01:15 | Following window begins |

The same branch window is reused across operators, displays and signing-key changes.

Changing configuration never resets the personal consumption resource.

## 5. Token Format and Signing

Use Node.js `crypto` with dedicated server-controlled HMAC-SHA256 signing material.

| Configuration | Purpose |
|---|---|
| `ATTENDANCE_QR_HMAC_KEYS` | Server-only mapping of signing key identifiers to independently generated base64-encoded key material |
| `ATTENDANCE_QR_ACTIVE_KID` | Active issuance key identifier |

Require at least 32 decoded random bytes per key.

Production values remain under owner control.

### Token format

```text
AQ1.<base64url(canonical payload)>.<base64url(HMAC-SHA256)>
```

Authenticate the prefix and encoded payload together.

| Claim | Definition |
|---|---|
| `v` | Version `1` |
| `purpose` | `salon-attendance` |
| `kid` | Non-empty key identifier, maximum 64 characters |
| `tenantId` | Tenant UUID |
| `branchId` | Branch UUID |
| `windowStart` | Integer Unix seconds |
| `windowEnd` | Integer Unix seconds |
| `windowSeconds` | 30, 45 or 60 |

Use deterministic canonical serialization, strict encoding and a maximum encoded token length of 2048 characters.

Reject unsupported versions, purposes, malformed claims and unavailable key identities.

Use constant-time comparison for valid equal-length signature representations.

Require the following conditions.

```text
windowSeconds ∈ {30, 45, 60}
windowEnd - windowStart = windowSeconds
windowStart <= serverNow < windowEnd
```

For new transitions, match the authenticated claims to the established branch window.

Never substitute a newly configured duration for the signed duration.

### Key lifecycle

1. Provision a replacement key with a distinct identifier.
2. Make verification available across all application instances.
3. Switch issuance to the replacement.
4. Retain the previous key only through its final authorized window, bounded by 60 seconds after last issuance.
5. Remove the retired key consistently.

A compromised key requires immediate revocation.

Missing or invalid configuration prevents new issuance and new transitions.

An authorized retained idempotency response may still be recovered without processing the retired challenge again.

### Repository evidence

- `src/lib/admin/device-cookie.ts`
- `src/lib/security/internal-secret.ts`

## 6. Authoritative Time

Use PostgreSQL `clock_timestamp()` after relevant blocking locks.

Use the same captured instant for validity, endpoint evidence and consumption.

Do not rely on transaction-start time after a lock wait.

Resolve the endpoint timezone independently.

1. Valid branch IANA timezone.
2. Valid tenant IANA timezone.
3. `Asia/Kuwait`.

Persist the authoritative instant, timezone, Gregorian local date, local time and offset.

A later Clock Out can have different effective timezone evidence.

Use `src/lib/branches/timezone.ts`, `src/i18n/formatting.ts` and `src/i18n/formatting-server.ts`.

## 7. Atomic Attendance State

Use an interval table and separate immutable personal consumption records.

| Current state | Requested action | Outcome |
|---|---|---|
| No open interval | Clock In | Create one interval |
| Open interval | Clock In | Refuse |
| No open interval | Clock Out | Refuse |
| Expected open interval at same branch | Clock Out | Close exactly once |
| Different branch or stale target | Clock Out | Refuse |
| Personal window already consumed | Either | Refuse |
| Inaccessible open interval | Either | Assistance required without hidden details |

Serialize attendance transitions using the tenant-local user row.

Enforce one open interval with a partial unique index.

Enforce personal consumption with a unique constraint across tenant, user, branch and window start.

Clock Out uses the expected interval identifier obtained from personal status.

Repeat tenant, user, branch, expected interval and open-state predicates in the conditional update.

## 8. Request Idempotency

Reuse `src/lib/idempotency/server.ts`.

- `parseIdempotencyKey`
- `hashRequest`
- `resolveMembership`
- `runIdempotentWrite`
- `authorizeReplay`
- `operationBranch`
- `AbortWrite`

Use common scope `attendance.clock.v1`.

Bind the fingerprint to the complete validated semantic body, including signed QR evidence.

Store only the resulting hash for the request content.

Persist authorized result evidence, resource ID and actual operation branch.

Retain station 1.10 optional-header behavior.

The application always generates a UUID per deliberate operation.

Unkeyed operations retain database-enforced attendance and consumption guarantees.

Perform current replay authorization against the persisted actor, membership, interval and branch.

The custom `authorizeReplay` callback must perform the stored-branch check explicitly.

The existing cleanup path retains completed keys according to `src/app/api/cron/cleanup-idempotency-keys/route.ts`.

## 9. Rate Limiting

### Repository finding

`drizzle/0138_tenant_login_and_app_user_grants.sql` revokes INSERT, UPDATE and DELETE on `rate_limit_attempts` from `app_user`.

`src/lib/db/__tests__/app-user-grants.pglite.test.ts` enforces the platform grant boundary.

### Decision

Introduce `attendance_rate_limits` under standard tenant RLS.

Use one persistent counter per tenant, local actor and category.

| Category | Allowance | Period |
|---|---:|---:|
| `attendance-issue` | 20 | 60 seconds |
| `attendance-scan` | 12 | 60 seconds |
| `attendance-settings` | 10 | 60 seconds |

Use authoritative database time and an atomic upsert.

Start a new counter period when the preceding period has elapsed.

Calculate a positive whole-second `Retry-After` for exhausted allowances.

Commit the allowance decision before entering the attendance mutation transaction.

Refused scans consume admission allowance without consuming attendance windows.

Limiter failure returns `503`.

Do not introduce privileged attendance access, platform grant changes or shared IP-only throttling.

## 10. Camera and QR Presentation

### Rendering

Render QR directly to a canvas using `bwip-js/browser`.

Avoid external renderers, persistent image data and token-bearing URLs.

Clear presentation on expiry, branch change, lost authorization, failed refresh and lifecycle invalidation.

Use monotonic elapsed time and conservatively account for transit time.

### Decoding

Request camera access only after the employee chooses an action and confirms the intended branch.

Use native `BarcodeDetector` when available with `qr_code` support.

If native QR detection is unavailable, unsupported or fails operationally, load the approved local decoder through a dynamic import inside the active scanner fallback.

An ordinary frame containing no readable QR does not trigger a decoder switch.

Do not statically import the decoder runtime.

Decode synchronously or asynchronously within the active client scanning lifecycle without retaining frames.

Stop after the first accepted decode.

Release all camera tracks and invalidate outstanding callbacks on completion, cancellation, navigation, unmount or visibility loss.

Never navigate to decoded text.

### Camera recovery

| Condition | Required recovery |
|---|---|
| Permission denied | Translated browser-permission guidance, retry and status refresh |
| No available camera | Translated device guidance, another supported device and status refresh |
| Camera busy or hardware failure | Translated recovery, release resources and retry |
| Native detector unsupported | Dynamic local decoder fallback |
| Decoder cannot load | Translated retry and supported-device guidance |
| Connectivity unavailable | Explain online requirement and avoid queueing |

Manual code entry, clipboard submission and image upload are forbidden.

A short manual code would introduce another transferable attendance representation without an established equivalent protection mechanism.

### Repository evidence

- `src/lib/labels/barcode-renderer.ts`
- `src/components/files/FileUploadModal.tsx`
- `next.config.ts`
- `public/sw.js`

## 11. Dependency Approval and License

Approved dependency: `jsqr@1.4.0`.

The published [jsqr 1.4.0 LICENSE](https://unpkg.com/jsqr@1.4.0/LICENSE) identifies Apache License Version 2.0.

Require the implementation to verify:

- `package.json` contains the exact version without a range.
- `package-lock.json` resolves `1.4.0` with integrity metadata.
- The installed package identifies the expected version.
- The distributed license agrees with `Apache-2.0`.
- Required distribution notices are preserved.
- No additional decoder dependency is introduced.

### Required PR body section

```markdown
## New dependencies

- jsqr@1.4.0
- Purpose: Local QR decoding where native BarcodeDetector QR support is unavailable.
- License: Apache-2.0.
- Published license: https://unpkg.com/jsqr@1.4.0/LICENSE
- Exact package and lockfile verification: include actual result.
- Installed license verification: include actual result.
- Production bundle isolation: include actual chunk and browser verification results.
```

Do not record pending implementation checks as passed.

## 12. Bundle Isolation

Check the production build using `scripts/check-attendance-bundle.mjs`.

Obtain module-to-chunk ownership from the installed Next.js build tooling or a local analysis build with equivalent production splitting.

The check must fail if:

- Decoder ownership cannot be identified.
- `jsqr` appears in an initial application or route chunk.
- Its runtime is reachable through an eager import.
- The fallback chunk is automatically fetched before it is needed.
- The native successful path fetches the decoder.
- Unsupported-native fallback cannot decode a valid current QR.

Keep analysis artifacts local and exclude sensitive source maps from deployment.

## 13. Audit and Privacy

Successful consumption provides durable personal attendance evidence.

Write an `activity_logs` entry for each actual settings change in the configuration transaction.

Include actor, tenant, affected scope, previous value, new value and server time.

Use sanitized diagnostic classifications for authentication failures, invalid challenges, denied scope, consumption conflicts, idempotency conflicts, throttling and signing availability.

Never emit raw QR payloads, signing material, camera frames, unfiltered request bodies or raw exception objects.

Avoid generic attendance broadcasts.

## 14. Tenant Deletion

Extend `cascadeDeleteTenant` before referenced users and branches are deleted.

Remove attendance retry rows, counters, consumption, records and settings in dependency order.

Exercise active employee profiles and dependent HR references.

Existing fixtures in `src/lib/billing/__tests__/delete-tenant-salon-commissions.pglite.test.ts` document a `track_storage` issue.

Run a complete normal-trigger deletion test as the acceptance test.

An isolated ordering fixture may diagnose foreign-key dependencies but cannot establish SC-010.

An inherited failure requires an explicit blocker and separately scoped resolution if it exceeds attendance ownership.

## 15. Residual Limitation

An eligible employee can receive a photograph of a current challenge remotely.

The feature establishes identity, authorization, valid issuance, authoritative timing and personal consumption.

Physical-presence verification belongs to station 4.8.

