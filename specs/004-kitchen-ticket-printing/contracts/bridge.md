# Print bridge transport contract

**Q1 — Owner confirmation pending.**

**Every component in this contract is not implemented until the owner confirms.**

The drawer-specific sections also require the PM's recorded D1–D3 decisions.

This document describes the proposed transport. It does not authorize implementation, packaging, pairing, deployment or physical printer access.

## Runtime boundary

| Component | Responsibility |
|---|---|
| Hosted application | Authenticate devices, authorize branch delivery, persist jobs, render documents and record evidence. |
| Local bridge | Exchange a pairing code, collect eligible work, encode raster output, operate approved printers and report evidence. |
| Printer | Produce paper or execute the dedicated permitted drawer command. |

The bridge has no inbound HTTP or TCP listener.

It connects outbound to the configured application origin using HTTPS and to approved local printer destinations.

It cannot submit orders, calculate amounts, collect payments, change printer assignments or authorize recovery.

## Independent package

Proposed layout:

```text
bridge/
├── package.json
├── README.md
├── src/
│   ├── main.mjs
│   ├── device.mjs
│   ├── delivery.mjs
│   └── escpos.mjs
└── test/
    ├── delivery.test.mjs
    └── escpos.test.mjs
```

Use a supported Node.js LTS runtime and built-in modules for HTTPS, TCP, crypto and local configuration.

Keep the package outside the root Next.js import graph. Do not change `scripts/build-server.mjs` or application startup to launch it.

Build a versioned package independently.

```text
npm --prefix bridge test
npm --prefix bridge pack
```

Exclude credentials, local destination configurations and fixture output from the package.

Publish through the owner's approved distribution channel with a release checksum.

### Windows installation

1. Install the supported Node.js runtime on the designated PC.
2. Install the verified package under a dedicated restricted identity.
3. Configure approved local printer aliases.
4. Pair through an interactive local command.
5. Protect the issued credential using Windows service-account credential protection.
6. Start through Windows Task Scheduler with restart-on-failure and a single local instance.

### Raspberry Pi installation

1. Install the supported Node.js runtime and verified package.
2. Create a restricted service identity.
3. Grant access only to the approved printer destinations and protected credential storage.
4. Pair interactively.
5. Run through `systemd` with restart-on-failure.

Use operating-system protected credentials outside the package directory. Never supply the token through command-line arguments, ordinary configuration files or troubleshooting output.

### Updating

Stop new collection. Finish an outstanding acknowledgement where possible.

Verify the replacement package checksum. Install into a separate version directory and restart under the existing service identity.

Keep protected credentials and printer mapping outside versioned code.

Retain the preceding package for rollback. Resume collection from server state after update or rollback.

Never replay an earlier process's local document payload.

## Local printer mapping

Use bounded local aliases.

Example synthetic installation configuration:

```json
{
  "applicationOrigin": "https://approved-application.example",
  "printers": [
    {
      "key": "kitchen-main",
      "host": "192.168.20.31",
      "port": 9100
    },
    {
      "key": "counter-main",
      "host": "192.168.20.32",
      "port": 9100
    }
  ]
}
```

The installer owns the destination addresses. The application selects only an advertised alias.

The hosted application cannot supply arbitrary network addresses, filesystem paths or executable commands.

Use raw ESC/POS over TCP 9100 for the qualified network printers.

Where a USB printer is required, configure a specific local raw-print queue on Windows or a restricted printer device on Linux. Verify that the installation preserves the bytes and supports the required outcome classification.

No discovery service, vendor marketplace or configurable kitchen routing.

## Credential lifecycle

Use `randomBytes(32)` for each unpredictable credential secret.

Follow the SHA-256 precedent in `src/lib/admin/session.ts` without importing administrator session authority.

A credential includes a format version, tenant UUID, branch UUID, device UUID, intended generation and random secret.

Treat locators as untrusted until the complete credential has been verified.

Store only the 32-byte SHA-256 digest on the server.

Require a canonical bounded credential representation. Decode and validate lengths before comparison. Compare two fixed 32-byte digests using `crypto.timingSafeEqual`.

Use the same generic refusal for missing, expired, malformed, revoked and mismatched credentials. Perform a fixed-length comparison against a dummy digest when no usable stored digest exists.

Pairing codes expire after five minutes and can be consumed once.

The server returns a device token only to the successful exchanging bridge. Staff settings never display it.

## Request budgets

Use distinct print-specific categories. The existing `src/lib/auth/rate-limit.ts` supplies a database-backed precedent. Existing login and password-reset budgets do not apply.

Use an atomic admission operation on the existing `rate_limit_attempts` storage. Preserve unrelated rate-limit behaviour.

| Operation | Proposed budget | Scope |
|---|---:|---|
| Staff pairing or rotation issuance | 5 per 15 minutes | Authorized tenant, branch and actor |
| Credential exchange | 10 per 5 minutes | Source address and indicated pending device, enforced independently |
| Invalid device authentication | 30 per minute | Source address |
| Authenticated pull | 120 per minute | Live device and generation |
| Authenticated progress | 60 per minute | Live device and generation |
| Authenticated acknowledgement | 120 per minute | Live device and generation |

Count admission consistently across application instances. Avoid raw credentials and personal content in limiter keys.

Return `429` with `Retry-After` when the applicable budget is exhausted.

If required credential-protection counters cannot be evaluated, refuse new credential issuance or exchange with `503`. Do not consume the code.

Keep acknowledgement and progress budgets separate from collection. A collection burst cannot suppress evidence for an already claimed job.

Limit request body size before processing. Reject malformed credential envelopes before tenant work.

## Staff device operations

Apply the [staff contract](printing.md) Settings permission, validated tenant and branch, authorized replay and metadata-only response rules.

### Read the current device

`GET /api/printing/branches/{branchId}/device`

**Response.** Current device ID, display name, language, pairing state, generation, advertised aliases, last authenticated contact and revocation state.

Exclude credentials, hashes, local addresses and private device configuration.

**Errors.** Common staff errors.

**Idempotency.** Read only.

### Create a pairing code

`POST /api/printing/branches/{branchId}/device/pairing`

**Request.**

```json
{
  "name": "Restaurant print PC",
  "locale": "ar"
}
```

Create an authorized pending device. Refuse a second active station in the same branch.

Generate the pairing credential inside the winning execution. Persist its digest and expiry.

**Stored idempotency result.** Device ID, generation, pending state and expiry.

**First external response.** `201` with the safe metadata and one-time pairing code after commit.

**Replay response.** Safe metadata with `Idempotent-Replay: true`. No pairing code.

**Errors.** `409 DEVICE_ALREADY_PAIRED`, `409 PAIRING_PENDING`, `429`, `503` or common staff errors.

A lost code requires explicit reissue. Reissue invalidates the previous pending code.

### Rotate a device credential

`POST /api/printing/branches/{branchId}/device/{deviceId}/rotate`

**Request.** `expectedCredentialVersion`.

Lock the current device. Prepare a pairing code for the next generation.

The old credential remains usable until the replacement exchange commits. Revoke immediately instead when compromise is suspected.

**Stored result.** Device ID, expected replacement generation and pairing expiry.

**First external response.** `201` with the one-time replacement code.

**Replay response.** Metadata only.

**Errors.** `404` for concealed device. `409` for a stale generation or concurrent rotation.

The replacement exchange follows the in-flight ownership rules below.

### Revoke a device

`DELETE /api/printing/branches/{branchId}/device/{deviceId}?expectedCredentialVersion={version}`

Lock the device and its live attempt.

Invalidate pending pairing credentials and the active token. Record the responsible user and database instant.

Apply the required in-flight disposition before commit.

**Response.** `200` with device ID and revocation instant.

**Errors.** Common staff errors and `409` for conflicting generation.

**Idempotency.** A matching replay returns the recorded result. No further physical command is created.

## Device authentication

Device endpoints run in the Next.js Node runtime.

They accept neither browser sessions nor human WebSocket credentials as device authority.

The middleware excludes the ordinary API routes from host rewriting. Each handler authenticates its own request.

For exchange, pull, progress and acknowledgement:

1. Validate structure, size and canonical UUID syntax.
2. Select the indicated tenant and single branch through the internal device context.
3. Enter `withTenantTransaction`.
4. Set `app.tenant_id` and the singleton `app.branch_ids`.
5. Switch to the restricted application role.
6. Read the exact tenant, branch and device row.
7. Verify the fixed-length credential digest and current generation.
8. Check tenant, branch, applicable activity and revocation state.
9. Execute only the authorized device operation.

Use no company-wide system context, fabricated person, `withoutTenant` or privileged tenant-row lookup.

Require HTTPS certificate verification and prevent credential forwarding across redirects.

### Authority

A valid device credential permits only:

- Collecting its branch's eligible bound work.
- Reporting progress for its own active document attempt.
- Acknowledging its own authorized delivery.

It cannot:

- Read ordinary application APIs, sale details or kitchen order details.
- Read staff printer settings, job lists or historical documents.
- Choose another branch or arbitrary job ID for delivery.
- Request an original, retry, COPY, redirect or manual drawer opening.
- Confirm paper on behalf of staff.
- Issue or rotate its own credential.
- Subscribe to authenticated user WebSocket or SSE channels.

The server trusts the paired device to report local printer evidence honestly. A compromised local device can misreport its own output or retain received pixels. Limit exposure to the authorized branch, allow immediate revocation and retain attempt evidence.

### Errors

| HTTP | Meaning |
|---|---|
| `400` | Malformed protocol request or unsupported version. |
| `401` | Invalid, expired, revoked or superseded credential. |
| `404` | Missing or concealed authorized attempt. |
| `409` | Conflicting ownership, progress or terminal evidence. |
| `429` | Rate budget exhausted. |
| `503` | Temporary service or required admission failure. |

Never log bearer headers, pairing codes, raw credential bodies, raster data or printer responses containing document content.

## Exchange a pairing code

`POST /api/print-bridge/exchange`

**Request.**

```json
{
  "pairingCode": "one-time-value",
  "printerKeys": ["kitchen-main", "counter-main"]
}
```

**Permission.** Valid unconsumed pairing credential for the indicated branch and device.

Validate bounded unique aliases.

Lock the device row. Verify the digest, generation and expiry against database time.

For initial pairing, consume the code and establish the first active credential.

For rotation, apply the in-flight rules and replace the active generation atomically.

Persist only the new token digest. Return the raw token after successful commit.

**Response.** `201`.

```json
{
  "deviceId": "uuid",
  "deviceToken": "one-time-device-value",
  "credentialVersion": 1,
  "locale": "ar"
}
```

**Errors.** Device errors.

**Idempotency.** Atomic consumption is the duplicate protection. Do not store exchange responses in station 1.10.

Two concurrent exchanges have one winner. The losing request receives no credential.

A lost successful response requires authorized rotation or replacement.

## Exclusive delivery ownership

The pilot allows one active device registration per branch and one live thermal attempt per branch.

Enforce both conditions in PostgreSQL.

A process-local mutex is insufficient. Two independent collectors may present the same valid credential.

For a final claim:

1. Validate the live device and indicated credential generation.
2. Acquire the device lock.
3. Acquire applicable source locks using the existing financial or 5.0 hierarchy.
4. Confirm that the branch has no live thermal attempt or outstanding physical-output fence.
5. Revalidate the current assignment, alias, revision, source and job version.
6. Change exactly one eligible queued attempt to `sent`.
7. Store its `device_id`, `credential_version` and deadline.
8. Commit before returning output.

Use a guarded write and the partial unique index to settle competing collectors. A losing collector receives no document.

Every progress and acknowledgement operation rechecks the current device under lock and matches the attempt's tenant, branch, claiming device and credential generation.

### Rotation and revocation during output

When a credential changes:

- The previous generation immediately loses collection and acknowledgement authority.
- A dispatched document without accepted completion becomes unconfirmed.
- A dispatched drawer command without accepted evidence becomes uncertain.
- A queued attempt retains its undispatched destination history.
- The new generation cannot acknowledge the previous generation's attempt.
- Preserve the old deadline and require reconciliation before a conflicting replacement reaches that destination.

An already released physical command cannot be recalled. The device checks expiry before starting output and stops issuing further data when its authority expires.

Releasing the old device registration does not authorize immediate replay of its documents.

### Different physical destinations

One active attempt serializes the pilot station.

On confirmed non-delivery, close the attempt immediately and continue to the next eligible job. Do not keep retrying the failed destination.

On possible output, preserve the uncertain document and its physical-output fence. Continue other independent destinations once there is no live output attempt.

Skip work blocked by its own original or unresolved destination.

A failed kitchen printer cannot permanently block a healthy receipt printer.

## Collect one eligible job

`POST /api/print-bridge/pull`

Authentication uses `Authorization: Bearer <device-token>`.

**Request.**

```json
{
  "protocolVersion": 1
}
```

Do not accept a caller-supplied tenant, branch or chosen job identity.

**Permission.** Current active device credential.

Select eligible work using:

- The device's exact tenant and branch.
- A requested queued physical attempt.
- A matching active binding and assignment revision.
- An advertised local alias.
- Applicable preceding-document and destination checks.
- No competing station attempt.
- Applicable drawer eligibility when the operation is a drawer command.

Prepare the printable raster outside the claim transaction.

For kitchen documents, repeat the source check under the 5.0 restaurant-parent and allocation locks. A changed projection causes re-rendering before dispatch.

**Response.** `204` if no eligible work exists.

For a printable document, return `200`.

```json
{
  "protocolVersion": 1,
  "jobId": "uuid",
  "attemptId": "uuid",
  "credentialVersion": 1,
  "printerKey": "kitchen-main",
  "operation": "print",
  "widthDots": 576,
  "totalRows": 256,
  "strips": [
    {
      "rows": 128,
      "data": "base64-packed-monochrome-raster"
    },
    {
      "rows": 128,
      "data": "base64-packed-monochrome-raster"
    }
  ],
  "expiresAt": "2026-12-12T16:20:07.000Z",
  "hardDeadlineAt": "2026-12-12T16:20:15.000Z"
}
```

Each strip contains exactly `rows × widthDots / 8` decoded bytes. The sum of strip rows must equal `totalRows`.

Reject malformed output locally before writing.

The device receives no original sale, guest record, payment references or underlying order JSON.

**Errors.** Device errors. A competing claim may return `204`.

**Idempotency.** Pull cannot reproduce an existing sent payload. A lost response leaves the attempt subject to conservative expiry.

## Collection schedule

Run one active collection loop per local installation.

- Poll approximately once per second when idle.
- Pull immediately after completing an acknowledgement.
- Use exponential reconnect backoff with jitter from one second to a maximum of 30 seconds.
- Honor `Retry-After`.
- Stop collection on `401`.
- Keep active output in memory only.
- Update authenticated contact at a bounded interval.

The hosted application remains the durable source of work.

Missing station contact and old queued work become visible to staff without requiring a device response.

## Report document progress

`POST /api/print-bridge/progress`

**Permission.** Exact live credential generation and owned sent document.

**Request.**

```json
{
  "jobId": "uuid",
  "attemptId": "uuid",
  "credentialVersion": 1,
  "rowsWritten": 384
}
```

Report actual output transfer progress during a long document, approximately every two seconds while progress continues.

The reported count must be positive, monotonic and no greater than the prepared `totalRows`.

Verify the attempt is still live and the current database time precedes both its inactivity and absolute deadlines.

For a genuine increase:

```text
expires_at = min(database_now + 7 seconds, hard_deadline_at)
```

The absolute deadline is fixed at claim using the prepared raster size, a qualified minimum throughput and measured startup and cutting allowances.

**Response.** `200` with the accepted row count and current expiry.

**Errors.** `409` for decreasing progress, expired attempts, incompatible job kinds or invalid totals.

**Idempotency.** Repeated identical progress returns the recorded deadline without extending it. A stale generation cannot renew delivery.

A new collector cannot claim the same or another thermal document while a valid live attempt exists.

No progress message establishes physical completion.

## Printer I/O

Verify the local alias and attempt deadline before output.

1. Open the approved destination.
2. Check supported printer readiness.
3. Encode buffered raster strips using the qualified ESC/POS graphics sequence.
4. Preserve the strip order.
5. Feed and cut where supported.
6. Obtain a correlated completion response where available.
7. Report evidence for the same attempt.

Use a fresh correlation identity for each qualifying output. Reject stale printer responses.

Do not treat connection success, socket acceptance, queue acceptance or generic readiness as complete physical paper.

A possible partial write requires uncertainty. Never automatically send the same original again.

## Acknowledge a document

`POST /api/print-bridge/ack`

**Permission.** Exact current device, credential generation, branch and owned attempt.

**Request.**

```json
{
  "jobId": "uuid",
  "attemptId": "uuid",
  "credentialVersion": 1,
  "outcome": "printed",
  "evidence": "printer_completion"
}
```

| Outcome | Evidence | Result |
|---|---|---|
| `printed` | `printer_completion` | Record completed paper. |
| `failed` | `no_output` | Permit authorized original retry. |
| `unconfirmed` | `possible_output` | Require inspection or COPY. |

Allow a bounded safe failure code such as `PRINTER_OFFLINE`, `PAPER_OUT`, `WRITE_INTERRUPTED` or `COMPLETION_TIMEOUT`.

Lock the device and current attempt. Verify matching generation, existing ownership and the accepted transition.

**Response.** `200` with job ID, attempt ID and accepted status.

**Errors.** `404` for concealed work. `409` for incompatible evidence or ownership. `401` for a revoked or superseded credential.

**Idempotency.** Repeated matching acknowledgements return the recorded outcome. Conflicting acknowledgements cannot create another delivery.

A lost acknowledgement response causes acknowledgement retry only. A restarted process without retained evidence leaves the uncertainty visible.

## Drawer command contract

**Not implemented until the owner confirms Q1 and the PM records D1–D3.**

The following rules implement the recommended answers.

### Automatic eligibility

The eligible sale writer establishes eligibility from the original saved positive cash tender.

Require:

- An accepted qualifying checkout writer.
- A successfully committed non-return sale.
- At least one original `payments.method = 'cash'` row with a positive accepted amount.
- A verified original collection opening.
- An assigned physical receipt printer.
- No existing automatic obligation for that sale.

Use the original receipt identity even when receipt printing is manual or the receipt uses A4.

Never infer cash from `sales.payment_method`, a change amount, the current cart or a subsequent payment.

Insert the unique drawer job and first queued attempt inside the qualifying financial transaction.

Only a successful commit makes it visible to the device.

### Drawer writer acceptance matrix

| Writer or action | Positive cash evidence | Expected automatic drawer commands |
|---|---|---:|
| `POST /api/sales` from eligible POS checkout | Original accepted cash tender | 1 |
| Eligible POS mixed cash and card | At least one positive original cash tender | 1 |
| Eligible POS several cash tenders | Several positive original cash rows | 1 |
| `PUT /api/restaurant-orders/{id}` creating the accepted restaurant sale | Original accepted cash tender | 1 |
| Linked-sale completion reusing an accepted POS sale | Existing sale | 0 additional |
| Replayed checkout or Orders completion | Existing sale | 0 additional |
| `POST /api/sales` return | Refund or return payment | 0 |
| `POST /api/sales` outside eligible POS checkout | Any | 0 |
| `POST /api/work-orders/{id}/invoice` | Actual cash payment permitted by that writer | 0 |
| `POST /api/layaways/{id}/complete` | Cash-labelled summary payment | 0 |
| `POST /api/sales/{id}/payments` | Later cash collection or materialized historical money | 0 |
| `POST /api/sales-orders/{id}/create-invoice` | Invoice creation | 0 |
| `POST /api/vehicle-sales` | Vehicle sale | 0 |
| Accounting, migration or reporting summary | Any payment classification | 0 |
| Rejected payment or rolled-back settlement | No committed qualifying sale | 0 |
| Receipt retry, reprint, kitchen document or test | No new eligible sale | 0 |

Use the actual validated POS checkout context at the eligible writer. The existence of an automatically resolved shift alone cannot promote an unrelated back-office or work-order invoice.

Exclude work-order invoice creation even when a shared sale-writing path is involved.

Add no generic `payments` insert trigger.

### Destination and timing

| Condition | Recommended outcome |
|---|---|
| No physical receipt printer | Browser receipt only. No drawer job. |
| Physical receipt printer and thermal receipt | Independent eligible drawer command. |
| Physical receipt printer and A4 preference | Browser receipt and independent eligible drawer command. |
| Physical receipt printer and automatic receipt disabled | No automatic receipt. Eligible drawer command remains. |
| Ineligible or non-cash sale | No automatic drawer command. |

The automatic command must start within seven seconds of its recorded obligation and while the original qualifying opening remains open.

Use database time and lock the applicable opening before final dispatch. Preserve the existing opening lock hierarchy.

Require the original authorized destination and revision. A different assignment cannot receive the delayed command automatically.

Reject stale work before dispatch. Mark it failed with an explicit non-delivery cause.

The bridge rejects expired commands locally. No progress renewal is available for a drawer pulse.

### Drawer payload

```json
{
  "protocolVersion": 1,
  "jobId": "uuid",
  "attemptId": "uuid",
  "credentialVersion": 1,
  "printerKey": "counter-main",
  "operation": "drawer_kick",
  "expiresAt": "2026-12-12T16:20:07.000Z"
}
```

Only this operation may generate the qualified local ESC/POS drawer command.

Do not accept arbitrary command bytes or pulse settings from the server request.

### Drawer acknowledgement

Use `POST /api/print-bridge/ack` with the same authenticated ownership checks.

| Outcome | Evidence | Result |
|---|---|---|
| `issued` | `pulse_issued` | The qualified local command was issued. Terminal. |
| `failed` | `no_output` | No pulse could have been issued. No automatic retry. |
| `uncertain` | `possible_pulse` | A pulse may have occurred. No automatic retry. |

A missing acknowledgement after dispatch becomes uncertain.

`issued` describes command issuance. Do not claim confirmed mechanical drawer movement without suitable hardware evidence.

Browser, COPY, paper confirmation and ordinary document retry endpoints reject drawer jobs.

### Manual Open drawer

`POST /api/printing/receipts/{saleId}/open-drawer`

**Permission.** Proposed D2 cash authority.

Require:

- `requirePermission(session, 'createSales')`.
- Current authorized visibility of the eligible sale.
- The actual tenant user's open shift in the sale branch.
- Current assignment to an active POS profile in that branch.
- Cash enabled under the effective register payment-method configuration.
- An available authorized physical receipt destination.
- A failed or uncertain drawer outcome for this qualifying sale.

Use `findOpenShiftOfBranch` and existing register and branch checks. Verify the applicable opening again under lock.

The current role catalogue has no dedicated drawer-open permission. The PM accepted this mapping on 2026-12-12 with two conditions: audit every manual open with user, sale and time, and rate-limit manual opens per sale.

**Request.**

```json
{
  "branchId": "uuid",
  "expectedVersion": 4,
  "previousAttemptId": "uuid",
  "warningAccepted": true
}
```

Show a translated warning that a previous pulse may already have occurred. Require a deliberate user action.

Resolve the clerk's current qualifying opening. Record the actor, sale, current opening, previous evidence, selected destination, accepted request ID and database instant.

Create a fresh manual attempt on the existing drawer root. Give it a seven-second dispatch limit.

**Response.** `202` with drawer job ID, attempt ID and safe state.

**Errors.** `403` for missing cash authority. `404` for concealed sale. `409` for an issued, live, stale or otherwise ineligible command.

**Idempotency.** One attempt per explicit `Idempotency-Key`. The permanent manual request constraint prevents repeated execution after ordinary replay retention expires.

Concurrent manual requests against the same previous version have one winner.

A manual command that fails or becomes uncertain remains recorded. It never retries automatically.

No permitted drawer operation inserts or updates a sale, payment, cash movement, shift balance, inventory movement or financial posting.

## Isolation and lifecycle acceptance

Use two tenants with two branches each and distinct synthetic device credentials.

Verify:

1. Each device receives only its own branch's work.
2. Altering a credential locator fails authentication.
3. A device cannot acknowledge or renew another device's work.
4. A valid device credential cannot access ordinary application APIs, staff operations or human realtime connections.
5. A pairing code expires after five minutes.
6. Two simultaneous exchanges issue one credential.
7. A consumed pairing code cannot be reused.
8. Rotation invalidates the previous generation.
9. Rotation during output prevents generation takeover.
10. Revocation during output preserves uncertainty and prevents further claims.
11. Two concurrent collectors cannot acquire distinct live jobs on the same station.
12. Shared printer roles do not interleave output.
13. A failed destination releases capacity for independent eligible work.
14. Stale progress cannot prolong an expired attempt.
15. Request budgets reject excess operations and remain independent.
16. No credential, hash, printable document or raster is stored in idempotency responses or ordinary diagnostic output.
