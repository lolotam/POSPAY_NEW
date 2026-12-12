# Print bridge transport contract

**Q1 — Owner confirmation pending.**

**Nothing in this transport contract is implemented until the owner confirms.**

The PM's proposed transport is a small PosPay bridge on one always-on device inside the restaurant.

The core printing model, document facts, recovery rules and browser fallback remain independent of this decision.

## Runtime boundary

| Component | Responsibility |
|---|---|
| Hosted application | Authenticate staff and devices, resolve branch scope, persist jobs, render documents, authorize delivery and record outcomes. |
| Local bridge | Exchange a pairing credential, collect eligible work, encode raster output, operate approved local printers and report evidence. |
| Printer | Produce paper or execute the dedicated drawer command. |

The bridge cannot access ordinary application APIs using its device token.

It has no inbound TCP or HTTP listener. It initiates HTTPS connections to the configured hosted application and local output connections to approved printers.

Do not install the bridge on the hosted application server.

## Package and installation

Proposed repository layout:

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

Use a supported Node.js LTS runtime and built-in modules for HTTPS, crypto, local files and TCP.

Keep the independent package outside the Next.js import graph. Use `.mjs` sources so the root TypeScript configuration does not treat the bridge as application source.

Do not change the root build, `server.ts` bundling or hosted application startup to launch the bridge.

Produce a versioned package with:

```text
npm --prefix bridge test
npm --prefix bridge pack
```

Publish the package through the owner's approved release channel. Supply a release checksum and installation instructions.

### Windows

1. Install the supported Node.js runtime on the designated PC.
2. Install the verified bridge package in its own versioned application directory.
3. Create a dedicated restricted service identity.
4. Configure the approved printer aliases and local output destinations.
5. Pair interactively through the local bridge command.
6. Store the issued credential under operating-system protection for that identity.
7. Run at startup using Windows Task Scheduler with restart-on-failure and a single running instance.

### Raspberry Pi

1. Install the supported Node.js runtime on the chosen Raspberry Pi OS installation.
2. Install the verified package under a dedicated service account.
3. Restrict access to the configured printer destinations and credential storage.
4. Pair interactively.
5. Run through a `systemd` service with restart-on-failure.

Use service-managed protected credential delivery where supported. Otherwise use encrypted local credential storage protected by the operating system and restricted account permissions.

Do not expose the token in command-line arguments, environment diagnostics or ordinary JSON configuration.

### Updates

Stop collecting new work. Finish the active acknowledgement where possible.

Verify the new release checksum, install into a separate version directory and restart the same service identity with the existing protected credential.

Preserve printer aliases and credential storage outside the version directory.

Keep the previous package available for rollback.

After update or rollback, query current server work. Never replay a local print payload from a prior process.

## Local printer mapping

The bridge owns the local mapping between a bounded alias and its physical destination.

Example non-secret configuration:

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

Addresses belong to the local installer. Staff assignment requests select an advertised alias.

The hosted server cannot instruct the device to connect to an arbitrary host, URL, filesystem path or executable.

Use TCP 9100 for the pilot network printer.

For a USB installation, configure a specific local raw printer queue on Windows or a restricted printer device on Linux. Verify exact byte preservation before enabling physical output.

Serialize output to the same physical destination even when kitchen and receipt roles share it.

No automatic printer discovery or general-purpose print server is required.

## Pairing and credential format

Use high-entropy opaque credentials generated through Node `crypto.randomBytes(32)`.

Follow the `hashAdminSessionToken` SHA-256 precedent in `src/lib/admin/session.ts`. Keep print-device code separate from administrator authentication.

Each credential contains a format version, tenant UUID, branch UUID, device UUID, credential generation and unpredictable secret.

The UUIDs are untrusted routing hints until the complete credential hash matches the device row.

Hash the full credential. Store only its SHA-256 digest on the server.

Pairing codes expire after five minutes and work once.

Return the device token exactly once to the exchanging bridge. Do not display it in staff settings or return it through a later read.

### Staff operations

Use the [staff contract's](printing.md) Settings permission, validation, branch checks, concealment and error handling.

#### Read current device

`GET /api/printing/branches/{branchId}/device`

**Response.** Current device ID, display name, language, pairing state, last contact, advertised aliases and revocation state.

No raw token, pairing code, token digest or private local address.

**Idempotency.** Read only.

#### Create a pairing code

`POST /api/printing/branches/{branchId}/device/pairing`

**Request.**

```json
{
  "name": "Restaurant print PC",
  "locale": "ar"
}
```

**Response.** `201` with `deviceId`, a one-time `pairingCode` and `expiresAt`.

Create a pending device in the authorized branch. Refuse replacement of an existing active device through this operation.

Generate and store the hash inside the transaction. Return the raw code only after commit.

**Errors.** `409 DEVICE_ALREADY_PAIRED`, `409 PAIRING_PENDING`, `429` or common staff errors.

**Idempotency.** Persist request identity and safe outcome metadata only. A repeated request cannot recover the raw code. Reissue explicitly and invalidate the previous code when necessary.

#### Rotate a credential

`POST /api/printing/branches/{branchId}/device/{deviceId}/rotate`

**Request.**

```json
{
  "expectedCredentialVersion": 3
}
```

**Response.** `201` with a replacement one-time pairing code and expiry.

Require the current device identity, generation, Settings permission and branch membership.

The current credential remains valid until successful replacement exchange. That exchange invalidates the old credential atomically and increments the generation.

When compromise is suspected, revoke immediately instead of waiting for replacement.

**Errors.** `404` for concealed device. `409` for stale generation or concurrent rotation.

**Idempotency.** One pending replacement per accepted request. Never replay a secret.

#### Revoke a device

`DELETE /api/printing/branches/{branchId}/device/{deviceId}?expectedCredentialVersion={version}`

**Response.** `200` with `deviceId` and `revokedAt`.

Clear usable token and pairing hashes. Record the actual revoking user and instant.

Stop future collection immediately. Preserve historical destination and device references.

Queued jobs remain available for reconciliation and authorized replacement binding. Previously dispatched work remains uncertain unless completion evidence exists.

**Errors.** Common staff errors and `409` for a conflicting generation.

**Idempotency.** A matching repeated revocation returns the recorded revoked state.

## Device authentication

Device routes run in the Next.js Node runtime.

They do not accept a browser session, a WebSocket JWT or the internal broadcast secret as device authority.

The application middleware excludes ordinary API routes from its host rewrite matcher. Every device handler must perform its own authentication.

For each exchange, pull or acknowledgement:

1. Validate credential structure and UUID syntax.
2. Open `withTenantTransaction` using the proposed internal device context.
3. Set `app.tenant_id` and exactly one `app.branch_ids` value before any tenant-row lookup.
4. Switch to the restricted application role.
5. Read only the indicated tenant, branch and device row.
6. Verify the complete credential digest and generation.
7. Verify the active tenant, branch and applicable activity.
8. Check revocation and required operation state.
9. Perform the authorized operation using explicit tenant and branch predicates.

The device context cannot select company scope.

A failed credential returns the same generic authentication error whether the device exists or not.

Require HTTPS with certificate validation. Disable credential forwarding to redirects. Apply bounded request sizes and the existing rate-limit conventions.

Do not log authorization headers, credentials, pairing bodies, raster contents or raw printer responses.

### Device errors

| HTTP | Meaning |
|---|---|
| `400` | Malformed request or unsupported protocol version. |
| `401` | Invalid, expired, consumed, revoked or superseded credential. |
| `404` | Missing or concealed attempt under an authenticated device. |
| `409` | Conflicting acknowledgement, job ownership or generation. |
| `429` | Rate limit. Honor `Retry-After`. |
| `503` | Temporary service failure. Reconnect with backoff. |

## Exchange a pairing code

`POST /api/print-bridge/exchange`

**Request.**

```json
{
  "pairingCode": "one-time-value",
  "printerKeys": ["kitchen-main", "counter-main"]
}
```

**Permission.** Valid unconsumed pairing credential for the indicated device and branch.

Validate bounded aliases and reject duplicate or malformed values.

Lock the device row. Compare the pairing hash and expiry. Consume the code, set the device token hash and commit the active generation atomically.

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

**Idempotency.** A code has one successful exchange. Concurrent exchange requests cannot both issue credentials.

A lost exchange response requires authorized rotation or replacement. The server cannot reconstruct the issued token.

## Collect one eligible job

`POST /api/print-bridge/pull`

Authentication uses `Authorization: Bearer <device-token>`.

**Request.**

```json
{
  "protocolVersion": 1
}
```

The caller does not supply a tenant, branch, source identity or arbitrary job selection.

**Permission.** Live device credential and exact bound branch.

Select only work that satisfies all conditions.

- Requested and queued.
- Same tenant and branch.
- Physical delivery path.
- Current binding belongs to this device.
- Selected local alias is advertised.
- Assignment revision remains compatible.
- No unresolved earlier delivery prevents this document.
- No current competing attempt.

Prepare the authorized raster outside the claim transaction. Revalidate device state, job version, assignment and source withdrawal evidence before committing the claim.

Use a conditional transition to `sent`. The winning transaction creates the attempt.

Return output only after that transaction commits.

**Response.** `204` when no eligible work exists.

For a printable document return `200`.

```json
{
  "protocolVersion": 1,
  "jobId": "uuid",
  "attemptId": "uuid",
  "credentialVersion": 1,
  "printerKey": "kitchen-main",
  "operation": "print",
  "widthDots": 576,
  "strips": [
    {
      "rows": 128,
      "data": "base64-packed-monochrome-raster"
    }
  ],
  "expiresAt": "2026-12-12T16:20:07.000Z"
}
```

A strip contains exactly `rows × widthDots / 8` decoded bytes. Validate lengths, supported widths and ordering before local output.

The payload contains no customer data outside the rendered document. It carries no order JSON, payment references, addresses, credential material or raw printer commands.

**Errors.** Device errors. A claim conflict may return `204` without output.

**Idempotency.** A pull cannot dispatch a second live attempt for the same job. A repeated pull cannot replay an already dispatched payload.

A lost response after claim leaves the attempt unresolved. Never resend that original automatically.

### Collection schedule

Maintain one active collection loop per device.

- Poll approximately once per second while idle.
- Pull immediately after finishing an acknowledgement when more work may be waiting.
- Reconnect after transient failures using exponential backoff with jitter, starting around one second and capped at 30 seconds.
- Stop collection on `401` and require authorized repair of pairing.
- Honor `Retry-After`.
- Keep active work in process memory only.

Update `last_seen_at` at a bounded interval on successful authenticated contact.

Use per-destination serialization. Different physical printers may progress independently.

A missing device is visible through the server's pending-job age and last contact. The server remains the durable source of outstanding work.

## Printer I/O

Validate the alias against the local mapping.

1. Verify the attempt is current and has not expired.
2. Open the configured local destination.
3. Check supported printer readiness before output.
4. Encode the ordered image strips using the qualified ESC/POS graphics command sequence.
5. Feed and cut where supported by the selected pilot equipment.
6. Obtain correlated completion evidence where supported.
7. Report the outcome against the same attempt.

Use the printer's documented graphics and completion protocol. Validate model compatibility during setup.

For a qualified printer, use a fresh correlated completion identifier for each output. Do not accept a stale response from a previous attempt.

Never interpret socket acceptance, queue acceptance or generic printer availability as proof of completed paper.

A device must not automatically repeat an output after a write might have started.

## Acknowledge delivery

`POST /api/print-bridge/ack`

Authentication uses the current device credential.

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

Supported combinations:

| Outcome | Evidence | Effect |
|---|---|---|
| `printed` | `printer_completion` | Record correlated completed output. |
| `failed` | `no_output` | Permit safe retry of the same job. |
| `unconfirmed` | `possible_output` | Require staff reconciliation or COPY. |

A failure may include a safe `failureCode`.

Examples include `PRINTER_OFFLINE`, `PAPER_OUT`, `DESTINATION_UNAVAILABLE`, `WRITE_INTERRUPTED`, `COMPLETION_TIMEOUT` and `OUTPUT_UNCONFIRMED`.

**Permission.** Exact authenticated device, tenant, branch, credential generation and owned attempt.

Lock the current attempt and job. Validate their association and accepted outcome transition.

**Response.**

```json
{
  "jobId": "uuid",
  "attemptId": "uuid",
  "status": "printed"
}
```

**Errors.** `404` for concealed attempts. `409` for another device's attempt, incompatible evidence, superseded generation or conflicting resolution.

**Idempotency.** The same acknowledgement can be repeated without printing. Return the recorded outcome for matching evidence.

A lost acknowledgement response causes acknowledgement retry only. A process restart without retained evidence leaves the server's uncertainty visible.

No acknowledgement may create another receipt, change a kitchen allocation or acknowledge a 5.0 withdrawal notice.

## Drawer dispatch

**Q5 applies. The unresolved physical recovery cases remain subject to the decisions in [plan.md](../plan.md#open-questions).**

The accepted sale writer establishes eligibility from its original saved tender rows.

An eligible sale:

- Committed successfully.
- Is not a return.
- Contains a positive original cash tender.
- Has not already produced another drawer obligation.

Use the actual cash method. Do not infer cash from the sale's aggregate `payment_method`, a change amount or the current payment modal.

Mixed cash and card qualifies once. Multiple eligible cash rows still qualify once.

Create a `drawer_kick` job linked to the sale and original receipt identity. The unique sale constraint applies independently of receipt printing.

The committed job becomes eligible only after the financial transaction completes.

A drawer payload contains:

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

The bridge accepts a drawer operation only through the authorized receipt-printer mapping. Generate the fixed qualified ESC/POS drawer pulse locally.

Do not accept caller-supplied pulse bytes, timings or commands.

Record the command outcome separately from receipt completion.

The following never produce a drawer job or pulse:

- Failed or rolled-back sale.
- Failed settlement submission.
- Card-only, KNET-only or other non-cash sale.
- Return receipt.
- Receipt retry or reprint.
- Kitchen document.
- Printer test.
- Replayed checkout or linked-sale completion.

Automatic receipt printing being disabled does not remove the committed sale's drawer obligation.

A possible drawer pulse is never automatically repeated. The device cannot manufacture another drawer command.

No general-purpose drawer button or financial ledger action is added.

## Isolation acceptance

Use two tenants with two branches each.

Assign distinct fake printers and credentials to A1, A2, B1 and B2.

Verify:

1. A1 receives only A1 work.
2. A1 cannot supply a different branch through the request.
3. Altering credential locators fails authentication.
4. A1 cannot acknowledge A2, B1 or B2 attempts.
5. An old credential fails immediately after rotation.
6. A revoked device cannot pull or acknowledge further work.
7. Re-pairing another branch requires a fresh authorized registration.
8. A staff scope change cannot expose the previous branch's documents.
9. A device never receives raw customer records, sale objects or another branch's printer settings.
10. No credentials appear in application logs, browser history, ordinary settings, job lists or captured realtime messages.
