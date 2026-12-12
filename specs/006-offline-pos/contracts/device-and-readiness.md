# Device enrollment and readiness contract

All routes below are proposed additions under `/api/pos/offline`.

The [data model](../data-model.md) defines the original scope and device identity.

## Common rules

Use `validateBody`, `validateParams` and `validateSearchParams`.

Resolve `authWithCompany()` for normal operations.

Use tenant transactions and explicit tenant predicates. Validate branch access, restaurant activity, POS profile, active user, linked account, membership and every referenced record.

Read current effective permissions. Default role names alone are insufficient.

`manageRestaurantOrders` is not a default cashier permission in the inspected `roles.ts`. A prepared restaurant cashier needs the applicable effective restaurant and payment permissions.

Use concealed 404 responses for inaccessible objects.

Require same-origin requests for state changes. Do not place grants, device proofs or recovery evidence in URLs.

Use `Cache-Control: private, no-store` for all responses.

Use UUID `Idempotency-Key` values for retriable mutations. Bind retries to their original actor, tenant, branch, target and canonical fingerprint.

| Status | Meaning |
|---|---|
| 400 | Malformed or unsupported input. |
| 401 | Current company authentication required. |
| 403 | Insufficient permission, invalid proof or confirmed authority loss. |
| 404 | Missing or concealed resource. |
| 409 | Conflicting enrollment, version or readiness state. |
| 422 | Reused key with changed content or invalid required business evidence. |
| 429 | Rate limited. Respect `Retry-After`. |
| 503 | Temporary service or transaction failure. |

A failed request cannot silently replace a device or extend a grant.

## 1. Enroll a register

`POST /api/pos/offline/devices`

**Permission.** Authenticated owner or manager with effective `managePOS` and access to the original branch.

**Request.**

```json
{
  "branchId": "10000000-0000-4000-8000-000000000001",
  "posProfileId": "20000000-0000-4000-8000-000000000001",
  "label": "Dining register 1",
  "publicKey": {
    "kty": "EC",
    "crv": "P-256",
    "x": "base64url-public-coordinate",
    "y": "base64url-public-coordinate"
  },
  "challengeId": "30000000-0000-4000-8000-000000000001",
  "deviceProof": "base64url-signature"
}
```

The browser generates a non-extractable signing key before enrollment.

Obtain a short-lived one-use server challenge through the authenticated device preparation operation. Sign the challenge, intended scope and public-key fingerprint.

Verify:

1. Effective manager permission.
2. Active tenant, restaurant activity and branch.
3. Active profile belonging to that branch.
4. Public key shape, algorithm and proof of possession.
5. No outstanding enrollment replacement conflict.

Generate the device UUID and unused receipt prefix on the server.

**Response.** 201.

```json
{
  "deviceId": "40000000-0000-4000-8000-000000000001",
  "receiptPrefix": "7D31A4C2",
  "grantVersion": 1,
  "status": "enrolled",
  "requiresFreshSignIn": true
}
```

**Errors.** Common errors. Return 409 for a conflicting existing key or attempted replacement.

**Idempotency.** An identical authorized retry returns the existing enrollment. Do not allocate another prefix.

**Audit.** Record the manager, branch, profile, public-key thumbprint and server time. Exclude private material.

## 2. Obtain a device challenge

`POST /api/pos/offline/challenges`

**Permission.** Current authorized company user for the requested operation. Enrollment requires the enrollment permission.

**Request.**

```json
{
  "purpose": "prepare",
  "deviceId": "40000000-0000-4000-8000-000000000001"
}
```

Allowed purposes are enrollment, initial grant issuance, snapshot preparation and ordinary synchronization.

Enrollment supplies the public-key thumbprint before a device ID exists.

**Response.** 200 with a random challenge, opaque challenge ID, original purpose and server expiry.

Expire within five minutes. Bind the challenge to the authenticated actor, tenant, purpose and requested installation.

**Errors.** Common errors. Conceal inaccessible existing devices.

**Idempotency.** A challenge is single-use. A repeated request can obtain a fresh challenge. It cannot create business effects.

The challenge operation does not issue offline selling authority.

## 3. List enrolled registers

`GET /api/pos/offline/devices?branchId={branchId}`

**Permission.** Owner or manager with `managePOS` and current branch access.

**Response.** Return the permitted devices, labels, status, prefix, profile, last authorized synchronization, outstanding review count and effective device credit cap.

Do not return signed grants, credential identifiers, private keys or recovery payloads.

**Errors.** Common read errors.

**Idempotency.** Read only.

## 4. Revoke a register

`POST /api/pos/offline/devices/{deviceId}/revoke`

**Permission.** Same as enrollment. Validate the stored branch.

**Request.**

```json
{
  "expectedGrantVersion": 1,
  "reason": "Register removed from service"
}
```

**Processing.**

1. Lock the enrollment.
2. Check the current version.
3. Record manager, reason and server time.
4. Increment the grant version.
5. Revoke ordinary selling and synchronization authority.
6. Preserve outstanding evidence and historical public-key verification.

**Response.** 200 with device ID, revoked state, new version and revocation time.

**Errors.** 409 for an unexpected version. Return the existing committed decision for a matching retry.

**Idempotency.** Increment once. Repeating the original request must preserve the first revocation time.

**Realtime.** Refresh current access and affected sessions through the existing scope mechanisms. Do not depend on an offline device receiving the event.

## 5. Issue an offline grant

`POST /api/pos/offline/grants`

**Permission.** Fresh authenticated company sign-in on an enrolled device. Require effective restaurant management and applicable POS and sale permissions.

**Request.**

```json
{
  "deviceId": "40000000-0000-4000-8000-000000000001",
  "challengeId": "30000000-0000-4000-8000-000000000002",
  "deviceProof": "base64url-signature",
  "credentialIdDigest": "sha256-hex",
  "signInProof": "single-use-opaque-proof"
}
```

Verify the original company sign-in event and consume its one-use proof atomically.

A JWT refresh is insufficient.

Verify the enrolled public key, current enrollment version, active user, account, membership, activity, branch and profile assignment.

Validate the personal unlock credential binding established in the authenticated preparation ceremony.

**Response.** 201 with the signed grant, trusted verification key ID, server time and recovery public-key information.

Illustrative signed claims:

```json
{
  "iss": "pospay",
  "aud": "restaurant-pos-offline",
  "jti": "50000000-0000-4000-8000-000000000001",
  "tenantId": "60000000-0000-4000-8000-000000000001",
  "activityId": "70000000-0000-4000-8000-000000000001",
  "branchId": "10000000-0000-4000-8000-000000000001",
  "deviceId": "40000000-0000-4000-8000-000000000001",
  "userId": "80000000-0000-4000-8000-000000000001",
  "posProfileId": "20000000-0000-4000-8000-000000000001",
  "grantVersion": 1,
  "idleMinutes": 5,
  "allowedActions": [
    "order.create",
    "line.add",
    "kitchen.send",
    "sale.create"
  ],
  "iat": 1797076800,
  "exp": 1797163200
}
```

The actual signed claims also bind the membership, device key thumbprint and personal credential digest.

Use a maximum `exp - iat` of 86,400 seconds.

**Errors.**

- 403 `FRESH_SIGN_IN_REQUIRED`.
- 403 `DEVICE_REVOKED`.
- 403 `USER_INACTIVE`.
- 403 `MEMBERSHIP_INACTIVE`.
- 403 `DEVICE_PROOF_INVALID`.
- 409 `DEVICE_SCOPE_CHANGED`.
- 409 `UNLOCK_UNAVAILABLE`.

**Idempotency.** An interrupted issuance must never extend the original expiry. Recover the same issuance within its authenticated ceremony where safe. Otherwise require another genuine online sign-in.

Never use ordinary idempotency response storage to persist a reusable grant in cleartext.

## 6. Download selling information

`POST /api/pos/offline/snapshot`

**Permission.** Current company authentication, active device proof and effective restaurant, POS and sale access.

**Request.**

```json
{
  "deviceId": "40000000-0000-4000-8000-000000000001",
  "grantId": "50000000-0000-4000-8000-000000000001",
  "posOpeningEntryId": "90000000-0000-4000-8000-000000000001",
  "challengeId": "30000000-0000-4000-8000-000000000003",
  "deviceProof": "base64url-signature"
}
```

Resolve the original opening through `resolveBranch` with the shift source and actual cashier.

Validate opening status, original branch, profile, warehouse and authorized user. Validate branch activity independently of branch visibility.

Require the selling grant and device to match the original actor and enrollment version.

**Response.** 200.

| Field | Content |
|---|---|
| `snapshotId` | Unique snapshot identity. |
| `serverTime` | Server time of the consistent read. |
| `grantExpiresAt` | Existing grant expiry. |
| `scope` | Tenant, activity, branch, user, device, profile, warehouse and opening. |
| `currency` | Supported GCC currency. |
| `display` | Language, time zone, calendar, clock and receipt configuration. |
| `permissions` | Effective permitted offline operations. |
| `profile` | Applicable POS rules and enabled methods. |
| `catalog` | Eligible items, categories, modifier groups, exact prices and selling rules. |
| `taxes` | Applicable calculation inputs and exact authorized tax evidence. |
| `customers` | Eligible scoped customer identifiers, labels, relevant tax facts and allocation references. |
| `allowances` | Customer assignment IDs, remaining amounts and aggregate device remainder. |
| `runningBills` | Authorized confirmed station 5.0 bill projections and exact versions. |
| `tables` | Permitted last-known assignment and availability information. |
| `priceEvidence` | Signed authorized snapshot manifest and verifiable record digests. |
| `formatVersion` | Supported client data format. |

Respect `requireCompanyScreen` for available or reserved table discovery and assignment.

A branch-scoped user can receive visible existing restaurant bills through the scoped order query.

Exclude inaccessible table directories and unrelated customer data.

**Errors.**

- 403 for confirmed loss of authority.
- 404 for an inaccessible requested opening or device.
- 409 `OPEN_SHIFT_REQUIRED`.
- 409 `REGISTER_MISMATCH`.
- 409 `SNAPSHOT_INCOMPLETE`.
- 409 `CURRENCY_CHANGED`.
- 409 `RECONCILIATION_REQUIRED`.
- 503 for temporary failure.

**Idempotency.** Downloading the snapshot does not issue a new grant, consume credit or clear attempts. An existing allocation cannot be duplicated by repeated downloads.

The client marks a snapshot active only after complete validation and an atomic local write.

Do not overwrite an unresolved local change with refreshed server data.

## 7. Confirm preparation

`POST /api/pos/offline/ready`

**Permission.** Same current device and cashier authority as the snapshot.

**Request.** Device ID, grant ID, snapshot ID, manifest digest, last local sequence and confirmation that storage, shell and unlock checks succeeded.

**Response.** 200 with confirmed snapshot identity, server time, readiness and any detected recovery gap.

A different snapshot, unexpected counter reset or incomplete local setup returns 409.

**Idempotency.** Repeated confirmation of the same snapshot returns the original synchronization boundary. It does not repeatedly move the offline deadline.

The browser displays readiness only after its local transaction and this confirmation succeed.

## 8. Configure offline credit

`PUT /api/pos/offline/devices/{deviceId}/credit`

**Permission.** Authorized owner or manager with `managePOS`, `manageCustomerCredit` and applicable branch access.

**Request.**

```json
{
  "currency": "KWD",
  "deviceCap": "20.000",
  "allocations": [
    {
      "customerId": "a0000000-0000-4000-8000-000000000001",
      "amount": "10.000"
    }
  ],
  "reason": "Dinner service allocation"
}
```

Validate each customer, currency and amount. Preserve the approved customer-level offline cap separately from the device allocation.

Lock customer rows in stable order. Check the total assigned to all devices and existing financial exposure. Lock the device before changing its applicable generation.

Do not release an unreconciled assignment to another device.

**Response.** 200 with the confirmed allocation generation, permitted assigned amount and remaining device cap.

**Errors.** 409 for outstanding exposure or an exceeded cap. Return 422 for invalid monetary precision.

**Idempotency.** Apply one allocation generation per original command. Repeated requests cannot create additional capacity.

## 9. Change the idle interval

Use the existing authenticated tenant settings write path for `pos_offline_idle_minutes`.

**Permission.** Effective `manageSettings`.

**Request.** A positive whole number of minutes.

**Response.** Confirm the tenant-owned value. Missing configuration resolves to five minutes.

**Errors.** Reject zero, negative, fractional or unsupported input. Reject attempts to modify another tenant.

**Idempotency.** Repeating the same setting preserves its value.

Apply the new interval to subsequent signed preparation. A client-supplied offline setting change is invalid.

## 10. Readiness and launch contract

Readiness requires all of:

- Secure browser context.
- Enrolled device and functioning proof key.
- Fresh signed authority for the current cashier.
- Verified personal unlock.
- Complete scoped selling snapshot.
- Matching active opening, profile and warehouse.
- Supported currency and exact pricing data.
- Verified complete POS shell.
- Available durable storage and capacity.
- No unaccounted installation reset.

The offline shell must remain operable without contacting `/api/auth`, `/account` or the company server layout.

An unavailable prerequisite produces a translated explanation and disables offline acceptance.
