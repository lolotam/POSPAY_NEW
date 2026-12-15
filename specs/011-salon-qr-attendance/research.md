# Research: Salon 4.7 — QR Attendance

**Date**: 2026-12-13  
**Station**: 4.7  
**Review tier**: HEAVY  
**Reference**: [spec.md](./spec.md)

## 1. Attendance Identity

Resolve an existing tenant-local `users.id` inside the authenticated tenant transaction.

An account-backed actor requires exactly one matching local user and one unambiguous active tenant membership.

A legacy local actor must resolve the existing session user within the current tenant.

Require `employee_profiles.employment_status = 'active'` for attendance subjects and personal history.

Do not create or link users during attendance.

An authorized manager may record another eligible employee's attendance without having an employee profile.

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

Preserve company overrides, custom-role precedence and existing owner semantics.

Use existing management paths:

- `src/app/api/role-permissions/route.ts`
- `src/app/api/custom-roles/route.ts`
- `src/app/api/custom-roles/[id]/route.ts`
- `src/app/c/[slug]/settings/role-permissions/page.tsx`

Use `requireFreshPermission()` from `src/lib/auth/require-fresh-permission.ts` for issuance and settings.

Display permission operates independently of HR management and payroll browsing.

Manager correction uses the existing `manageEmployees` permission.

No role-override backfill is required.

## 3. Current Branch Authorization

Use current local identity and station 1.9 authorization.

Company scope covers eligible tenant branches.

Activity grants expand to their branches. Direct grants cover the authorized branch.

Resolved empty scope permits no branch action. Unresolved scope fails closed.

Independently enforce tenant ownership, active branch, active parent activity and FR-006. Use only `isAttendanceEnabledFor(tenant/activity)` in `src/lib/attendance/enablement.ts` for attendance enablement. It returns `true` for all business types, including mixed-business companies (owner, 2026-12-14). Future module control will turn this into a per-company toggle. Attendance routes and queries must never filter by business type.

For correction, require current manager branch authorization and current subject eligibility at the selected branch.

### Repository evidence

- `src/lib/branches/scope.ts`
- `src/lib/branches/operations.ts`
- `src/lib/branches/staff.ts`
- `src/lib/db/tenant-context.ts`

The tenant context can reuse request scope between transactions. Explicitly obtain current scope inside the transaction responsible for each protected operation after any preceding limiter transaction.

Existing generic branch option endpoints require unrelated permissions. Attendance supplies scoped options.

## 4. Rotation and Window Coordination

Support numeric `30 | 45 | 60`, default 30.

Store tenant defaults and branch overrides in `attendance_qr_settings`.

The branch row retains the coordinated current submission window.

### Resolution algorithm

1. Establish the tenant-default row when required.
2. Acquire the tenant-default read lock.
3. Establish the branch row through conflict-safe insertion.
4. Acquire the branch row lock.
5. Capture authoritative time after required blocking locks.
6. Reuse a valid established window.
7. Otherwise resolve branch override, tenant default or 30.
8. Calculate the next aligned window.
9. Persist its start and duration.
10. Sign and return a challenge for authorized display issuance only.

Authorized manager correction may establish or reuse this window without QR signing.

Use Unix epoch alignment for the first window. For later coordination, use the previous window end as anchor.

```text
anchor = previousWindowEnd
start = anchor + floor((serverNow - anchor) / N) * N
end = start + N
```

Use whole-second boundaries and full-precision validity comparisons.

Reject authoritative time preceding the retained start.

### Example

| Time | Outcome |
|---|---|
| 09:00:00 | Issue a 30-second window |
| 09:00:12 | Configure 45 seconds |
| 09:00:20 | Original window remains valid |
| 09:00:30 | Next established window uses 45 seconds |
| 09:01:15 | Following window begins |

Operators, displays, signing-key changes and authorized corrections share branch window boundaries.

Configuration changes and local midnight never reset personal consumption.

## 5. Token Format and Signing

Use Node.js `crypto` with dedicated server-controlled HMAC-SHA256 signing material.

| Configuration | Purpose |
|---|---|
| `ATTENDANCE_QR_HMAC_KEYS` | Server-only mapping of key identifiers to independently generated base64-encoded signing material |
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
| `purpose` | `attendance` |
| `kid` | Non-empty key identifier, maximum 64 characters |
| `tenantId` | Tenant UUID |
| `branchId` | Branch UUID |
| `windowStart` | Integer Unix seconds |
| `windowEnd` | Integer Unix seconds |
| `windowSeconds` | 30, 45 or 60 |

Use deterministic canonical serialization, strict encoding and a maximum encoded token length of 2048 characters.

Reject unsupported versions, purposes, malformed claims and unavailable key identities. No production tokens have been issued. Replace the B1 purpose `salon-attendance` outright in both issuance and verification. Keep version `1`.

Use constant-time comparison for valid equal-length signature representations.

```text
windowSeconds ∈ {30, 45, 60}
windowEnd - windowStart = windowSeconds
windowStart <= serverNow < windowEnd
```

Match new QR transitions to the established branch window. Preserve signed duration after settings changes.

### Key lifecycle

1. Provision a replacement key with a distinct identifier.
2. Make verification available across all instances.
3. Switch issuance to the replacement.
4. Retain the previous key only through its final authorized window, bounded by 60 seconds after last issuance.
5. Remove the retired key consistently.

A compromised key requires immediate revocation.

Missing or invalid configuration prevents new QR issuance and QR transitions.

Authorized retained idempotency responses remain recoverable without reprocessing retired challenges.

Manager correction is independent of signing configuration.

### Repository evidence

- `src/lib/admin/device-cookie.ts`
- `src/lib/security/internal-secret.ts`

## 6. Authoritative Time and Business Date

**Decision**: PM, 2026-12-13. Manager correction approved. Backdating is restricted to the current business day.

Use PostgreSQL `clock_timestamp()` after relevant blocking locks.

Use one captured recording instant for validity, submission-window membership and recording evidence.

### Existing timezone implementation

| Source | Finding |
|---|---|
| `src/lib/db/schema.ts:324` | `tenants.timezone` is non-null with default `Asia/Kuwait` |
| `src/lib/db/schema.ts:894` | `branches.timezone` is nullable `text` |
| `src/lib/branches/timezone.ts:10` | `isValidTimeZone` supplies shared IANA validation |
| `src/lib/utils/date-format.ts:48` | `resolveEffectiveTimeZone` delegates to the station 2.7 formatting resolver |
| `src/i18n/formatting.ts` | Resolves valid candidates and uses the station 1.7 validator |

Reuse the existing resolver unchanged:

```ts
import { resolveEffectiveTimeZone } from '@/lib/utils/date-format'

const effectiveTimeZone = resolveEffectiveTimeZone({
  branchTimeZone: branch.timezone,
  tenantTimeZone: tenant.timezone,
})
```

Pass only the authorized branch and tenant candidates.

The resolver handles valid branch precedence, tenant fallback and its existing deterministic final fallback.

`isValidTimeZone` validates one candidate. It does not implement the branch-to-tenant resolution policy.

`detectCountryFromTimezone()` in `src/lib/utils/countries.ts` is unrelated to business-date authorization.

No additional timezone resolver or extension to the existing function is required.

### Calendar semantics

Use the Gregorian calendar date in the effective timezone.

QR actions use database recording time as effective time.

Manager actions use the supplied offset-bearing effective instant or recording time when omitted.

For a new manager mutation:

```text
occurredAt <= recordedAt

localDate(occurredAt, effectiveTimeZone)
  = localDate(recordedAt, effectiveTimeZone)
```

Apply append-only chronological validation independently.

The beginning of the local business date is inclusive. Earlier local dates remain excluded even when less than 24 hours old.

Do not compare UTC date prefixes, browser-local dates or rolling elapsed durations.

Use after-lock database time to handle requests delayed across midnight.

Persist the effective instant, timezone, Gregorian local date, local time and actual offset for each endpoint.

A later Clock Out can have different timezone evidence. Preserve prior endpoint evidence.

The business-date rule does not alter absolute QR expiry, rotation or rate-counter periods.

### Deferred scope

Earlier-business-day corrections require later attendance reporting and payroll treatment. Record the follow-up for 4.8/4.9 without implementing additional correction modes in 4.7.

## 7. Atomic Attendance State

Use an interval table and separate immutable action consumption records.

| Current state | Requested action | Outcome |
|---|---|---|
| No open interval | Clock In | Create one interval |
| Open interval | Clock In | Refuse |
| No open interval | Clock Out | Refuse |
| Expected open interval at same branch | Clock Out | Close exactly once |
| Different branch or stale target | Clock Out | Refuse |
| Personal window already consumed | Either | Refuse |
| Inaccessible open interval | Either | Assistance required without hidden details |

Serialize attendance through tenant-local subject user rows.

Lock multiple participating users in deterministic identifier order.

Enforce one open interval through a partial unique index.

Enforce personal consumption uniqueness across tenant, subject, branch and window start.

Clock Out uses the expected interval identifier from authorized personal or manager selection state.

Repeat tenant, subject, branch, expected interval, chronology and open-state predicates in the conditional update.

Preserve independent QR and manual endpoint evidence across mixed-source intervals.

## 8. Request Idempotency

Reuse `src/lib/idempotency/server.ts`.

- `parseIdempotencyKey`
- `hashRequest`
- `resolveMembership`
- `runIdempotentWrite`
- `authorizeReplay`
- `operationBranch`
- `AbortWrite`

| Operation | Scope | Key |
|---|---|---|
| QR attendance | `attendance.clock.v1` | Optional under station 1.10 |
| Manager correction | `attendance.manager-correction.v1` | Mandatory UUID |

Generate one UUID per deliberate operation.

Bind fingerprints to the complete validated semantic body. Include authenticated QR evidence for scanning and normalized reason plus effective-time intent for correction.

Preserve omitted effective-time intent in the correction fingerprint.

Store the request hash, authorized result evidence, resource ID and actual operation branch.

Unkeyed QR operations retain database uniqueness guarantees.

Perform current replay authorization against persisted actor, membership, subject, interval and branch. Manager replay additionally requires fresh authority and target eligibility.

The custom `authorizeReplay` callback explicitly checks stored branch scope.

A committed authorized replay preserves original evidence after midnight and avoids a repeated correction audit.

Use existing retention cleanup in `src/app/api/cron/cleanup-idempotency-keys/route.ts`.

## 9. Rate Limiting

### Repository finding

`drizzle/0138_tenant_login_and_app_user_grants.sql` revokes INSERT, UPDATE and DELETE on `rate_limit_attempts` from `app_user`.

`src/lib/db/__tests__/app-user-grants.pglite.test.ts` enforces the platform grant boundary.

### Decision

Introduce `attendance_rate_limits` under standard tenant RLS.

Use one persistent counter per tenant, authenticated local actor and category.

| Category | Allowance | Period |
|---|---:|---:|
| `attendance-issue` | 20 | 60 seconds |
| `attendance-scan` | 12 | 60 seconds |
| `attendance-settings` | 10 | 60 seconds |
| `attendance-correction` | 10 | 60 seconds |

Use authoritative database time and atomic upsert.

Start a new period when the preceding period has elapsed.

Calculate a positive whole-second `Retry-After` for exhausted allowances.

Commit the allowance decision before entering the attendance mutation transaction.

Refused operations consume admission allowance without consuming attendance windows.

Correction limits belong to the recorder and span all selected branches and subjects.

Limiter failure returns `503`.

Do not introduce privileged attendance access, platform grant changes or shared IP-only throttling.

## 10. Camera and QR Presentation

### Rendering

Render QR directly to canvas using `bwip-js/browser`.

Avoid external renderers, persistent image data and token-bearing URLs.

Clear presentation on expiry, branch change, lost authorization, failed refresh and lifecycle invalidation.

Use monotonic elapsed time and conservatively account for transit time.

### Decoding

Request camera access only after deliberate action and branch confirmation.

Use native `BarcodeDetector` with `qr_code` support when available.

If native QR detection is unavailable, unsupported or fails operationally, load the approved local decoder through dynamic import inside the active scanner fallback.

An ordinary frame containing no readable QR does not trigger a decoder switch.

Do not statically import the decoder runtime.

Decode within the active client lifecycle without retaining frames.

Stop after the first accepted decode.

Release camera tracks and invalidate outstanding callbacks on completion, cancellation, navigation, unmount or visibility loss.

Never navigate to decoded text.

### Camera recovery

| Condition | Required recovery |
|---|---|
| Permission denied | Translated permission guidance, retry, status refresh and manager assistance |
| No available camera | Translated device guidance, another supported device, status refresh and manager assistance |
| Camera busy or hardware failure | Translated recovery, resource release, retry and manager assistance |
| Native detector unsupported | Dynamic local decoder fallback |
| Decoder cannot load | Translated retry and supported-device guidance |
| Connectivity unavailable | Explain online requirement and avoid queueing |

Manual code entry, clipboard submission and image upload remain forbidden.

Manager correction uses a separate authenticated interface.

### Repository evidence

- `src/lib/labels/barcode-renderer.ts`
- `src/components/files/FileUploadModal.tsx`
- `next.config.ts`
- `public/sw.js`

## 11. Dependency Approval and License

Approved dependency: `jsqr@1.4.0`.

The existing research records the [published jsqr 1.4.0 license](https://unpkg.com/jsqr@1.4.0/LICENSE) as Apache License Version 2.0.

Require implementation verification that:

- `package.json` contains the exact version without a range.
- `package-lock.json` resolves `1.4.0` with integrity metadata.
- Installed package metadata identifies the expected version.
- Distributed license agrees with `Apache-2.0`.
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

Obtain module-to-chunk ownership from installed Next.js tooling or a local analysis build with equivalent production splitting.

Fail verification when:

- Decoder ownership cannot be identified.
- `jsqr` appears in an initial application or route chunk.
- Its runtime is reachable through an eager import.
- The fallback chunk is automatically fetched before it is needed.
- Successful native scanning loads the decoder.
- Manager correction loads the decoder.
- Unsupported-native fallback cannot decode a valid current QR.

Keep analysis artifacts local and exclude sensitive source maps from deployment.

## 13. Audit and Privacy

Successful consumption provides durable personal evidence.

Write an `activity_logs` entry for each actual settings change in the configuration transaction, including actor, tenant, scope, previous value, new value and server time.

Await `logActivityTx` for each committed manual correction using the attendance transaction.

Require exactly one audit per successful manual action and none on rejection or committed replay.

Use sanitized diagnostic classifications for authentication failures, invalid challenges, denied scope, consumption conflicts, idempotency conflicts, date-bound rejection, throttling and signing availability.

Exclude raw QR payloads, signing material, camera frames, correction reasons, unfiltered request bodies and raw exception objects.

Avoid generic attendance broadcasts.

## 14. Tenant Deletion

Extend `cascadeDeleteTenant` before referenced users and branches are deleted.

Remove attendance retry rows, counters, consumptions, intervals and settings in dependency order.

Cover correction and configuration audits, active employee profiles and dependent HR references.

Existing fixtures in `src/lib/billing/__tests__/delete-tenant-salon-commissions.pglite.test.ts` document a `track_storage` issue.

Run a complete normal-trigger deletion test as the acceptance test.

An isolated ordering fixture may diagnose foreign-key dependencies. SC-010 requires the complete deletion flow.

An inherited failure requires an explicit blocker and separately scoped resolution if it exceeds attendance ownership.

## 15. Residual Limitation

An eligible employee can receive a photograph of a current challenge remotely.

Station 4.7 establishes identity, authorization, valid issuance, authoritative timing and personal consumption.

Physical-presence verification remains outside this station.

