# Device enrollment and readiness contract

All routes below are proposed under `/api/pos/offline`.

The [data model](../data-model.md) defines installation, personal credential, grant and company settings.

## 1. Common rules

Use `validateBody`, `validateParams` and `validateSearchParams`.

Resolve `authWithCompany()` for authenticated operations.

Use `withAuthTenant`, `withAuthTenantTransaction` or the corresponding authorized tenant context.

Qualify every tenant row explicitly. Verify the actual activity, original branch, profile, current membership, company user and linked account.

Apply `requireBranchAccess`, `scopeOf`, `visibleRow` and applicable company restrictions.

The inspected `roles.ts` does not grant `manageRestaurantOrders` to the default cashier role. Prepare restaurant users with the actual effective permissions required by their operations.

Require same-origin state changes.

Use `Cache-Control: private, no-store` for authenticated responses.

Do not place grants, challenges, installation signatures or private evidence in URLs.

| Status | Meaning |
|---|---|
| 400 | Invalid request or unsupported format. |
| 401 | Online company authentication required. |
| 403 | Missing permission, failed proof or confirmed authority loss. |
| 404 | Absent or concealed resource. |
| 409 | Incompatible enrollment, revision or business state. |
| 422 | Invalid evidence, monetary precision or changed idempotent content. |
| 429 | Rate limited. |
| 503 | Temporary service failure. |

Use UUID `Idempotency-Key` values for retriable mutations unless the operation is a single-use authentication ceremony.

## 2. Prepared-register installation

Provide a dedicated installation page and manifest.

On the tenant origin:

```json
{
  "id": "/pos/register",
  "start_url": "/pos/register",
  "scope": "/pos/",
  "display": "standalone"
}
```

Keep ordinary account and dashboard manifests unchanged.

Supply the normal required icons and translated application identity.

Install a neutral locked entry containing no company business data.

Verify the installed application's own storage and origin before preparation.

The existing root service worker handles only the prepared register entry, its approved POS navigation and exact shell assets.

Use the verified active cache for the launch entry.

Limit ordinary prepared POS network navigation to three seconds before the locked offline fallback.

Do not cache personalized HTML, RSC payloads, authentication responses, business APIs or unrelated applications.

Version every shell asset through a generated build manifest with content digests.

An incomplete update must leave the active shell available.

## 3. Issue a challenge

`POST /api/pos/offline/challenges`

**Permission.** Current company authentication and the permission required by the requested ceremony.

**Request.**

```json
{
  "purpose": "credential_register",
  "deviceId": "10000000-0000-4000-8000-000000000001"
}
```

Allowed purposes:

- `enroll`.
- `credential_register`.
- `credential_assert`.
- `grant_issue`.
- `prepare`.
- `sync`.

Enrollment supplies its intended profile, branch and public-key fingerprint before a device ID exists.

Generate a cryptographically random challenge of at least 32 bytes.

Bind the challenge to the current tenant, actor, applicable branch, purpose, online session and installation identity.

Store its digest and expiry. Consume it atomically once.

**Response.** 200 with opaque challenge ID, challenge, expected purpose, applicable registration or assertion parameters and expiry.

**Errors.** Reject an incompatible original binding or already consumed challenge.

**Idempotency.** A new challenge creates no business effect. A consumed challenge cannot authorize another operation.

## 4. Enroll a register

`POST /api/pos/offline/devices`

**Permission.** Owner or manager with effective `managePOS` and access to the original branch.

**Request.**

```json
{
  "branchId": "20000000-0000-4000-8000-000000000001",
  "posProfileId": "30000000-0000-4000-8000-000000000001",
  "label": "Dining register 1",
  "publicKey": {
    "kty": "EC",
    "crv": "P-256",
    "x": "base64url-public-coordinate",
    "y": "base64url-public-coordinate"
  },
  "challengeId": "40000000-0000-4000-8000-000000000001",
  "deviceProof": "base64url-signature"
}
```

The installation generates a non-extractable private signing key locally.

Verify the challenge signature and the original enrollment binding.

Require an active tenant, restaurant activity, branch and valid profile.

The installation key must survive an IndexedDB close and reopen.

Generate the device UUID and unused receipt prefix server-side.

**Response.** 201.

```json
{
  "deviceId": "10000000-0000-4000-8000-000000000001",
  "receiptPrefix": "7D31A4C2",
  "grantVersion": 1,
  "status": "enrolled",
  "requiresFreshSignIn": true
}
```

**Errors.** 409 for conflicting public-key ownership or unreconciled replacement exposure.

**Idempotency.** Recover the same authorized enrollment after a lost response. Never issue another prefix for the identical request.

**Audit.** Record manager, profile, branch, thumbprint and server time.

## 5. List and revoke installations

### List

`GET /api/pos/offline/devices?branchId={branchId}`

**Permission.** Effective enrollment administration permission and applicable branch access.

Return authorized device identity, label, profile, prefix, status, last synchronization and unresolved exposure summary.

Exclude grants and personal credential material.

Read only.

### Revoke

`POST /api/pos/offline/devices/{deviceId}/revoke`

**Permission.** Same as enrollment. Verify the stored original branch.

```json
{
  "expectedGrantVersion": 1,
  "reason": "Register removed from service"
}
```

Lock the enrollment. Validate the expected version. Increment it once and record the reviewing actor and revocation time.

Prevent ordinary selling and synchronization. Preserve the historical verification key and protected evidence channel.

**Response.** 200 with device identity, new version, revocation time and retained recovery requirement.

**Errors.** 409 for a competing version or outstanding replacement attempt.

**Idempotency.** Matching retries return the recorded revocation.

A revoked device is retired. A replacement requires a new key and prefix after prior exposure is reconciled.

## 6. Register a personal unlock credential

`POST /api/pos/offline/credentials`

**Permission.** Freshly authenticated company cashier on the enrolled installation.

Use the `credential_register` challenge.

Generate registration options with:

- Exact trusted relying-party ID and origin.
- Opaque user handle bound to the company user.
- ES256.
- User verification required.
- PRF support requested.
- Existing credential exclusions where applicable.

**Request.** Challenge ID, device ID and the complete WebAuthn registration response.

Verify registration with `@simplewebauthn/server`.

Validate the trusted origin, relying party, challenge, user verification, supported public-key algorithm and original user binding.

Persist the verified public-key record, credential identity, counter and version.

**Response.** 201 with binding identity, public verification descriptor and requirement for a verification assertion.

**Errors.**

- 403 `CREDENTIAL_BINDING_INVALID`.
- 409 `CREDENTIAL_ALREADY_BOUND`.
- 409 `UNLOCK_UNAVAILABLE`.
- 422 `UNSUPPORTED_CREDENTIAL`.

**Idempotency.** Recover an existing verified registration for the same ceremony. Never register another user's credential silently.

## 7. Verify personal possession online

`POST /api/pos/offline/credentials/{credentialId}/verify`

**Permission.** The original authenticated cashier and enrolled device.

Require a fresh `credential_assert` challenge.

Use the original credential ID in `allowCredentials`. Require user verification.

Verify the assertion against the registered public key with `@simplewebauthn/server`.

Check challenge, origin, relying party, user handle, credential binding, flags, signature and applicable counter.

Require local PRF evaluation and successful cryptographic wrapping and unwrapping.

Do not send the PRF result to the server.

**Response.** 200 with verified credential version, signed public unlock descriptor and successful ceremony reference.

**Errors.** Reject expired challenges, mismatched credential, invalid assertion, unexpected counter regression and unsupported PRF.

**Idempotency.** One successful assertion consumes one challenge. A repeated challenge cannot create new authority.

## 8. Issue an offline grant

`POST /api/pos/offline/grants`

**Permission.** Existing fresh company authentication on the enrolled installation with successful personal verification and applicable restaurant and sale permissions.

The fresh sign-in proof is issued from the successful company authentication boundary. It cannot originate from a session refresh.

**Request.**

```json
{
  "deviceId": "10000000-0000-4000-8000-000000000001",
  "credentialId": "50000000-0000-4000-8000-000000000001",
  "challengeId": "40000000-0000-4000-8000-000000000002",
  "deviceProof": "base64url-signature",
  "signInProof": "single-use-opaque-proof"
}
```

Use the stored verified credential. Do not trust a submitted credential digest.

Consume the original proof and grant challenge once within five minutes.

Verify current user, active account, membership, tenant, restaurant activity, branch, assigned profile, enrolled public key and current versions.

Sign a grant containing:

| Claim | Required fact |
|---|---|
| `iss`, `aud`, `jti` | Trusted issuer, offline POS audience and unique grant. |
| `tenantId`, `userId`, `membershipId` | Original company and actor. |
| `activityId`, `branchId` | Original restaurant scope. |
| `deviceId`, `deviceKeyThumbprint` | Enrolled installation. |
| `grantVersion` | Current enrollment version. |
| `credentialId`, `credentialVersion`, `credentialDigest` | Verified personal unlock binding. |
| `posProfileId` | Original register. |
| `allowedActions` | Effective permitted operations. |
| `idleMinutes` | Current tenant setting or five-minute default. |
| `iat`, `exp` | Server issue time and expiry within 86,400 seconds. |

**Response.** 201 with signed grant, trusted public verification material, recovery key ID and server time.

**Errors.**

- 403 `FRESH_SIGN_IN_REQUIRED`.
- 403 `DEVICE_REVOKED`.
- 403 `USER_INACTIVE`.
- 403 `MEMBERSHIP_INACTIVE`.
- 403 `DEVICE_PROOF_INVALID`.
- 409 `DEVICE_SCOPE_CHANGED`.
- 409 `UNLOCK_UNAVAILABLE`.

**Idempotency.** Recovery of interrupted issuance cannot increase the original expiry. Require fresh sign-in when the ceremony cannot be recovered safely.

Never store a reusable grant inside the ordinary idempotency response table.

## 9. Unlock locally

This operation makes no network request.

1. Verify the signed original public unlock descriptor.
2. Generate a fresh random challenge of at least 32 bytes.
3. Bind it to the current locked partition and original credential.
4. Require WebAuthn user verification and PRF output.
5. Validate the assertion locally against the registered public key.
6. Consume the local challenge once.
7. Derive the wrapping key and unwrap the original data key.
8. Validate the encrypted grant, installation key and elapsed authority.
9. Restore the authorized local projection.

Use the verification algorithm in [research.md](../research.md#5-how-is-a-personal-unlock-credential-established).

Expire the local challenge after 60 seconds.

Reject mismatched origin, credential, signature, user verification, challenge or user binding.

A successful personal assertion cannot renew authority or create a new company session.

Lock on cold start, idle timeout and scope change. Clear decrypted data on lock.

Allow only the original cashier to unlock. Provide online recovery when personal verification is unavailable.

### Replacement

Require a fresh authenticated credential registration and verification.

An existing personal credential must unlock the old partition before rewrapping.

If it is unavailable, preserve the sealed original evidence for recovery. Never grant the replacement credential access to another partition.

Revoke the old binding, advance its version and issue new authority only through fresh online sign-in.

## 10. Download selling information

`POST /api/pos/offline/snapshot`

**Permission.** Current original company user, active enrolled installation, valid grant, applicable restaurant and payment authority.

**Request.** Device ID, grant ID, explicitly named original opening, preparation challenge and device proof.

Resolve the original opening, cashier, active profile, warehouse and branch inside the tenant transaction.

Use `resolveBranch` with the shift source for ordinary preparation.

Validate every restaurant, item, modifier, tax, customer and assignment reference.

Apply `requireCompanyScreen` for restricted table discovery and assignment.

**Response.** 200 with:

- Snapshot ID, format version and server time.
- Existing grant expiry.
- Original tenant, user, membership, activity, branch, device, opening, warehouse and profile.
- Currency and tenant display settings.
- Effective permissions and enabled payment methods.
- Menu, item groups, modifiers, taxes and exact pricing evidence.
- Minimum eligible customer data and tax facts.
- Customer assignments and installation-wide generation consumption.
- Confirmed running orders, exact versions, payment guards and kitchen facts.
- Authorized table information.
- Receipt and ticket presentation inputs.
- Signed manifest and independently verifiable historical price records.

**Errors.**

- 403 for confirmed authority loss.
- 404 for concealed resources.
- 409 `OPEN_SHIFT_REQUIRED`.
- 409 `REGISTER_MISMATCH`.
- 409 `SNAPSHOT_INCOMPLETE`.
- 409 `CURRENCY_CHANGED`.
- 409 `RECONCILIATION_REQUIRED`.
- 503 for temporary failure.

**Idempotency.** Repeated downloads do not issue grants, replenish credit, release attempts or discard evidence.

Activate the complete snapshot atomically.

Keep earlier signed evidence referenced by unresolved commands.

## 11. Confirm readiness

`POST /api/pos/offline/ready`

**Permission.** Original authorized cashier and installation.

**Request.** Device ID, original grant, snapshot ID, verified manifest digest, installation counters and successful local checks.

Require:

- Secure context.
- Verified complete shell.
- Confirmed personal credential and working installation proof.
- Valid signed authority.
- Confirmed active opening and current profile.
- Complete selling information.
- Supported currency.
- Sufficient durable storage.
- Recoverable encrypted data.
- No unexplained counter reset or outstanding replacement exposure.

**Response.** 200 with the confirmed preparation time, original snapshot identity and readiness.

**Errors.** 409 for incomplete preparation, incompatible version or detected data gap.

**Idempotency.** Retry of the same confirmation returns its original boundary.

The first delivery slice proves readiness without enabling offline business mutations.

Later slices expose only their fully implemented eligible operations.

## 12. Read offline settings

`GET /api/pos/offline/settings`

**Permission.** Authenticated company-level access through `requireCompanyScreen`.

Return only authorized sections.

- `manageCustomerCredit` receives both cap settings.
- `manageSettings` receives idle minutes.
- A user with both receives the complete response.
- An applicable setting is excluded when its permission is absent.

**Response.**

```json
{
  "currency": "KWD",
  "revision": "3",
  "credit": {
    "customerCap": "10.000",
    "deviceCap": "50.000",
    "source": "currency_default"
  },
  "idleMinutes": 5
}
```

Return each effective field's source when some settings are explicit.

Resolve M2 defaults from the tenant currency. A missing customer credit limit or assignment still gives zero usable allowance.

**Errors.** 401 without authentication. 403 without company scope or any relevant permission.

**Idempotency.** Read only.

## 13. Change offline settings

`PUT /api/pos/offline/settings`

**Permission.** Company-level access. Check each supplied section independently.

**Request.**

```json
{
  "expectedRevision": "3",
  "currency": "KWD",
  "credit": {
    "customerCap": "10.000",
    "deviceCap": "50.000"
  },
  "idleMinutes": 5,
  "reason": "Approved restaurant register policy"
}
```

Accept a permitted subset. Reject the complete request if any submitted field is unauthorized.

Require:

- `manageCustomerCredit` for either cap.
- `manageSettings` for idle minutes.
- Supported actual company currency.
- Exact non-negative monetary text.
- Positive whole idle minutes.
- Current settings revision and non-empty reason.

Serialize through the tenant configuration lock.

Use only the three targeted tenant-owned settings keys.

Apply changes to future authorized snapshots. Freeze new credit capacity where reductions fall below outstanding exposure.

Do not release active reservations or change a previously captured amount.

**Response.** 200 with the new revision, effective authorized values and any outstanding exposure warning.

**Errors.** 409 for stale revision or currency change. Return 422 for invalid monetary precision.

**Idempotency.** A matching key recovers the original response. A changed body under that key fails.

**Audit.** Record original and new values, actor, time and reason.

## 14. Assign offline credit

`PUT /api/pos/offline/devices/{deviceId}/credit`

**Permission.** Company-level `manageCustomerCredit`.

Verify the original enrolled branch and customer eligibility.

**Request.**

```json
{
  "currency": "KWD",
  "settingsRevision": "4",
  "allocations": [
    {
      "customerId": "60000000-0000-4000-8000-000000000001",
      "amount": "6.000"
    }
  ],
  "reason": "Dinner service allocation"
}
```

Do not accept client-supplied overrides of tenant caps.

Lock customers in stable UUID order. Lock the enrolled device.

Calculate actual posted outstanding exposure and reservations across all branches.

Require the constraints in [data-model.md](../data-model.md#29-pos_offline_credit_allocations).

Reject issuing or replacing an unreconciled generation.

**Response.** 200 with generation ID, authorized assignments, customer limits, device cap, confirmed consumption and remaining capacity.

**Errors.** 409 for an exceeded cap, outstanding previous generation or changed eligible exposure. Return 422 for invalid precision.

**Idempotency.** A retry returns the same generation. It cannot create additional allowance.

## 15. Reconcile an allocation generation

`POST /api/pos/offline/devices/{deviceId}/credit/reconcile`

**Permission.** Company-level `manageCustomerCredit`.

**Request.** Generation ID, expected generation state, confirmed command identities, original reason and a stable decision ID.

Verify every consumption, outstanding action and prior protected recovery receipt.

Require an accounted final device sequence for the generation. A missing device or unexplained sequence gap requires explicit reviewed exposure disposition.

Close the generation only after all accepted consumption is posted or accounted for and unused capacity is confirmed.

**Response.** Confirmed consumption, released capacity, remaining unresolved exposure and final generation state.

**Errors.** 409 `EXPOSURE_UNRESOLVED` for missing, uncertain or quarantined financial evidence.

**Idempotency.** Repeated reconciliation cannot release the same capacity twice.
