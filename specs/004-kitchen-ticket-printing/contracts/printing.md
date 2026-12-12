# Staff printing and recovery contract

Applies to POS, restaurant Orders, kitchen, sales history and branch printer settings.

All routes are proposed under `src/app/api/printing/`.

The [data model](../data-model.md) defines persistence. The [document contract](documents.md) defines printed content.

Every operation involving physical binding, device administration or physical testing is **not implemented until the owner confirms Q1**.

## Common access rules

Resolve `authWithCompany()` and use `withAuthTenant`, `withAuthTenantTransaction` or the existing authenticated tenant equivalents.

Inside tenant context:

1. Resolve the actual tenant user.
2. Obtain `scopeOf(session)`.
3. Validate the current action permission.
4. Resolve the supplied branch or authorized source branch.
5. Apply `requireBranchAccess` and explicit branch equality.
6. Verify tenant, company, activity, business type and applicable active state.
7. Validate all related sources, assignments, jobs and attempts.
8. Filter every query by tenant and applicable branch.

Use `branchFilter`, `visibleRow` and `assertRowFoundInScope` where applicable.

Use `validateParams`, `validateSearchParams` and `validateBody` with strict Zod schemas.

Reject supplied tenant identities, monetary documents, raw printer instructions and unsupported destination values.

### Permissions

| Code | Required access |
|---|---|
| Settings | `requirePermission(session, 'manageSettings')` and authorized branch. |
| Kitchen | `requirePermission(session, 'manageRestaurantOrders')` and authorized restaurant branch. |
| Receipt | Existing authenticated sale-detail visibility and applicable screen access. |
| Document | Resolve Kitchen or Receipt from the stored root. Physical tests require Settings. |

Receipt recovery does not require an active opening.

The conditional drawer operation requires its own approved cash authority. Ordinary document access never grants drawer authority.

Check current membership, permissions and scope on every operation and replay.

### Errors

| HTTP | Meaning |
|---|---|
| `400` | Invalid input, unsupported role, width, locale or command identity. |
| `401` | Missing authentication or active company. |
| `403` | Missing action permission or existing explicit branch refusal. |
| `404` | Missing or concealed source, assignment, job, attempt or device. |
| `409` | Stale version, incompatible state, conflicting request, changed destination or unresolved predecessor. |
| `415` | Unsupported mutation content type. |
| `422` | Recorded printing failure prevents safe projection. |
| `429` | Applicable request budget exhausted. |
| `503` | Printing service unavailable before accepting the operation. |

Use stable error codes and translated messages.

Never return raw SQL, internal diagnostics, local printer paths, credentials or unapproved business details.

Use `Cache-Control: private, no-store` for operational responses and printable content.

## Command idempotency

Use an `Idempotency-Key` UUID on new staff mutations.

Reuse `src/lib/idempotency/server.ts`:

- `parseIdempotencyKey`
- `resolveMembership`
- `hashRequest`
- `runIdempotentWrite`
- `authorizeReplay`
- `operationBranch`

Include actor, membership, normalized command fields, operation and route resources.

Preserve existing payment and 5.0 request fingerprints.

### Stored response

`runIdempotentWrite` persists the successful handler response. Its handler must return operational metadata only.

Example:

```json
{
  "jobId": "uuid",
  "attemptId": "uuid",
  "version": 4,
  "status": "sent",
  "result": "claim_accepted"
}
```

The replay store may contain the applicable assignment or device ID, accepted revision, expiry, safe failure code and request outcome.

It must never contain:

- Pairing codes or device tokens.
- Credential hashes.
- Printable HTML or document source facts.
- Raster images or printer command bytes.
- Customer, payment or other unnecessary business details.

No credential belongs in the request hash inputs or route-resource record. Device credential exchange uses its own one-time consumption transaction.

### One-time response construction

For browser claims and conditional pairing operations:

1. Resolve current authority.
2. Prepare authorized content where applicable.
3. Execute the guarded mutation through `runIdempotentWrite`.
4. Set request-local winning evidence only inside the successfully executed handler.
5. Return safe internal metadata.
6. Commit the enclosing transaction.
7. Construct the one-time external response from the winning evidence.
8. On replay, return metadata only with `Idempotent-Replay: true`.

A replay cannot open another browser dialog, regenerate a secret or redispatch a document.

A request that rolls back returns no sensitive payload.

### Recorded presentation failure

A failed projection must remain visible.

Within the guarded transaction, record the failed attempt and return successful internal metadata containing `result: "print_failed"` and the safe failure code.

After commit, map that result to the external `422` printing response.

Apply the same mapping to a recorded replay.

Do not return the internal `422` from the idempotent handler. That path would invoke `AbortWrite` and discard the failure record.

Use `AbortWrite` for rejected commands that must leave no mutation.

## Discover operational branches

`GET /api/printing/branches?area={kitchen|receipts|settings}`

**Permission.**

- `kitchen` requires Kitchen.
- `receipts` requires the existing authorized receipt-access context.
- `settings` requires Settings.

**Request.** Current authenticated company and validated area.

**Response.**

```json
{
  "branches": [
    {
      "id": "uuid",
      "name": "Main restaurant",
      "nameAr": "localized-name"
    }
  ]
}
```

Return only branches accessible for the requested action. Apply the applicable activity and business filters.

Do not return printer definitions, user lists or work counts through operational branch discovery.

**Errors.** Common read errors.

**Idempotency.** Read only.

### Branch selection

Return `branchId` on the relevant authorized kitchen, retraction, restaurant-order and sale projections.

Derive kitchen branch identity through the restaurant parent.

Use the source branch for document actions. Never derive the destination from the most recently visited branch.

For the outstanding list:

- Select the only authorized branch automatically.
- Require a visible branch selection when several branches are available.
- Use the active POS shift branch as a default where applicable.
- Permit recovery through authorized sales history without an active shift.

The broader kitchen and Orders lists may retain their existing authorized scope. The outstanding printing view has one explicit selected branch.

A change of selection clears the previous list, pending document fragments and command state.

## Read printer definitions

`GET /api/printing/branches/{branchId}/printers`

**Permission.** Settings.

**Response.**

```json
{
  "branchId": "uuid",
  "printers": [
    {
      "id": "uuid",
      "role": "kitchen",
      "printerName": "Kitchen counter",
      "paperWidthMm": 80,
      "revision": 3
    }
  ]
}
```

An absent role has no defined printer.

After Q1 confirmation, include binding, authorized alias, device display identity and availability.

An unbound definition supplies no physical delivery path.

**Errors.** Common read errors.

**Idempotency.** Read only.

## Save or replace a printer definition

`PUT /api/printing/branches/{branchId}/printers/{role}`

**Permission.** Settings.

**Request.**

```json
{
  "assignmentId": "uuid",
  "printerName": "Receipt counter",
  "paperWidthMm": 58,
  "expectedRevision": 2
}
```

`role` is `kitchen` or `receipt`.

For initial creation, omit `assignmentId` and send `expectedRevision: 0`; creation fails with `409` if an assignment already exists for the role. For an update, send the current `assignmentId` and `expectedRevision`; a mismatch on either, including an assignment deleted and recreated since it was read, fails with `409`.

Accept only 58 or 80 mm.

After Q1 confirmation, explicit binding also supplies the authorized `deviceId` and advertised `printerKey`. Reject arbitrary addresses and commands.

**Response.** `201` for creation or `200` for replacement. Return the saved identity and revision.

**Errors.** Common errors. `409` for stale identity, revision or competing replacement.

**Idempotency.** Replaying an accepted request cannot advance the revision again.

An assignment change affects new requests. It cannot silently redirect queued or previously sent work.

## Remove a printer definition

`DELETE /api/printing/branches/{branchId}/printers/{role}?assignmentId={id}&expectedRevision={revision}`

**Permission.** Settings.

**Response.**

```json
{
  "role": "receipt",
  "removed": true
}
```

Remove only the selected role. Preserve every historical attempt and its destination.

**Errors.** Common errors and `409` for a stale assignment.

**Idempotency.** Recorded replay returns the same removal result.

New requests use the available fallback. Existing undispatched requests require the explicit redirect operation.

## Test a physical assignment — Q1 hold

**Not implemented until the owner confirms.**

`POST /api/printing/branches/{branchId}/printers/{role}/test`

**Permission.** Settings.

**Request.** `assignmentId` and `expectedRevision`.

Require a current bound assignment with an authorized device alias.

**Response.** `202` with `jobId`, `role`, `status` and `paperWidthMm`.

**Errors.** `404` for a missing definition. `409 PRINTER_NOT_BOUND` for a definition without physical delivery.

**Idempotency.** One physical test per explicit request UUID.

Use the bilingual test format in [documents.md](documents.md). Create no order, batch, sale, payment or drawer command.

Before Q1 implementation, a browser layout check is explicitly identified as a layout check. It cannot report physical printer availability.

## List print jobs

`GET /api/printing/jobs?branchId={id}&area={kitchen|receipts|tests}&outstanding={boolean}&cursor={cursor}`

Optional validated filters are `restaurantOrderId`, `kitchenOrderId` and `saleId`.

The `tests` area is available only with physical test support.

**Permission.** Kitchen, Receipt or Settings according to area.

Verify associated source visibility before returning rows or counts.

**Response.**

```json
{
  "jobs": [
    {
      "id": "uuid",
      "kind": "void_ticket",
      "documentKind": "void_ticket",
      "branchId": "uuid",
      "restaurantOrderId": "uuid",
      "orderNo": "ORD-104",
      "kitchenOrderId": "uuid",
      "batchNo": 2,
      "retractionId": "uuid",
      "sourceAt": "2026-12-12T16:20:00.000Z",
      "destinationName": "Kitchen counter",
      "status": "failed",
      "failureCode": "PAPER_OUT",
      "attemptCount": 1,
      "version": 3,
      "actions": ["retry", "redirect"]
    }
  ],
  "nextCursor": null,
  "serverTime": "2026-12-12T16:20:05.000Z"
}
```

For historical unnumbered kitchen headers, return the durable batch ID and original timestamp. The UI applies the translated legacy label.

For receipts, return the authorized `saleId` and `invoiceNo`.

Expose conditional drawer outcome separately from document actions. Never include drawer work as a printable document.

Use a stable request-time and ID cursor with a maximum of 100 rows. Bind continuation to the authorized branch and filters.

Include requested queued, sent, failed and unconfirmed work. Exclude unrequested manual receipt roots, historical roots and successfully resolved original obligations.

Retain completed, cancelled and departed kitchen work.

**Errors.** Common read errors.

**Idempotency.** Read only. Classify expired work through the shared guarded expiry operation.

## Read one job

`GET /api/printing/jobs/{jobId}?branchId={id}`

**Permission.** Document.

**Response.** Authorized source identity, current state, available actions and attempt history.

Include attempt number, destination, trigger, actor, timestamps, safe failure cause and applicable device display identity.

Do not return raw source evidence or credentials.

**Errors.** `404` for absent or concealed work.

**Idempotency.** Read only.

## Discover a saved sale receipt

`GET /api/printing/receipts/{saleId}?branchId={id}`

**Permission.** Receipt.

**Response.**

```json
{
  "saleId": "uuid",
  "branchId": "uuid",
  "jobId": "uuid",
  "automatic": true,
  "status": "queued",
  "version": 1,
  "path": "browser",
  "paperSize": "thermal_80mm",
  "actions": ["browser"]
}
```

Use the original saved preference and current job state.

An unrequested manual receipt returns `automatic: false` and the available first-request action.

A historical sale without a root returns the authorized historical-copy action. This read never creates an original.

**Errors.** Common read errors.

**Idempotency.** Read only.

### Shared automatic initiation

The eligible financial writer captures the original receipt preference and accepted cashier locale.

If enabled, create the original requested receipt and queued attempt in the same transaction.

If disabled, preserve the unrequested receipt evidence.

After a successful response:

1. POS `runPostSaleSteps` passes the accepted sale ID to shared receipt discovery.
2. Orders `handleCompleteOrder` reads the accepted sale ID returned by the merged 5.0 completion contract.
3. Orders invokes the same discovery operation before discarding receipt access.
4. An authorized recovered payment or completion response follows the same operation.
5. A verified linked-sale completion discovers the existing receipt identity.
6. Only a queued automatic browser receipt can acquire an original browser claim.
7. Existing printed, sent or uncertain work opens recovery instead of dispatching again.

An automatic receipt waiting for a missing browser response remains available in the branch's outstanding receipts.

Do not use a generic Orders refresh or a kitchen event to initiate browser printing.

## Request the first manual receipt

`POST /api/printing/receipts/{saleId}`

**Permission.** Receipt.

**Request.**

```json
{
  "branchId": "uuid",
  "locale": "ar"
}
```

Verify the saved sale and original receipt identity.

Activate a previously unrequested receipt. Resolve its authorized destination and create its first attempt.

If the original was already requested, return its current metadata.

If the original printed or may have printed, return the available inspection and COPY actions. Do not produce an implicit copy.

**Response.** `200` or `202` with job identity, status, version and path.

**Errors.** Common errors.

**Idempotency.** Original receipt uniqueness applies independently of request keys.

## Request a historical receipt copy

`POST /api/printing/receipts/{saleId}/copies`

**Permission.** Receipt.

**Request.** `branchId`, current `locale`, selected authorized path and `warningAccepted: true`.

Check that this is an authorized historical sale without a dispatchable original.

Establish the historical root from provable evidence and create the tagged COPY in one transaction.

Use the first accepted projection on later historical copies.

**Response.** `201` with original identity, copy identity, path and safe historical limitation codes.

**Errors.** Common errors. Refuse a historical request against a live original with `409`.

**Idempotency.** One COPY per confirmed request ID. Competing first requests share one historical root.

## Claim browser output

`POST /api/printing/jobs/{jobId}/browser`

**Permission.** Document.

**Request.**

```json
{
  "branchId": "uuid",
  "expectedVersion": 4
}
```

Require a queued browser attempt.

For kernel kitchen operations, follow the synchronized source claim in the [data model](../data-model.md#source-synchronization-and-delivery-order).

Prepare the authorized presentation outside the claim transaction. Verify that the source, version and destination still match before authorizing output.

**Response.** `200` for the winning execution with `jobId`, `attemptId`, `version`, applicable paper size, localized title and the one-time printable presentation.

A replay contains metadata only. The caller must not open another dialog from that response.

**Errors.** `409` for changed state, competing claim or incompatible destination. A committed presentation failure maps to `422`.

**Idempotency.** One successful dispatchable response per accepted attempt. The stored idempotency response contains no printable content.

## Report browser output

`POST /api/printing/jobs/{jobId}/attempts/{attemptId}/browser-result`

**Permission.** Document, and the caller must be the attempt's `claimed_by` user in the same tenant and branch. The claim lasts 60 seconds by database time; a result reported at or after `expires_at` is refused with `409` and the attempt becomes `unconfirmed`.

**Request.** `branchId` and `result`.

| Result | Meaning |
|---|---|
| `blocked` | Confirmed failure before possible invocation. |
| `opened` | Printing was invoked. Physical output remains unconfirmed. |
| `unknown` | An interruption may have followed invocation. |

Only confirmed pre-invocation failure permits safe retry.

A browser cannot report physical success through this endpoint.

**Response.** `200` with accepted status and available actions.

**Errors.** `403` when the caller is not the claimant. `409` for incompatible evidence, an obsolete attempt or an expired claim.

**Idempotency.** Matching repeated evidence returns the recorded outcome.

## Redirect an undispatched job

`POST /api/printing/jobs/{jobId}/redirect`

**Permission.** Document.

**Request.**

```json
{
  "branchId": "uuid",
  "expectedVersion": 5,
  "attemptId": "uuid",
  "previousAssignmentId": "uuid",
  "previousRevision": 2,
  "path": "browser"
}
```

For a physical replacement, also supply its current authorized assignment identity and revision.

Require a queued attempt that has never acquired output authority, or a failed attempt with confirmed non-delivery.

Compare the stored previous destination with the user's confirmed selection. A removed assignment can still be matched through the immutable attempt snapshot.

Under the job lock:

1. Verify that a competing claim has not won.
2. Verify the old attempt has no possible output.
3. Close the old queued attempt with recorded non-delivery.
4. Record the responsible actor.
5. Validate the chosen new destination.
6. Create a queued attempt for the same original or COPY.
7. Increment the job version.

**Response.** `202` with the existing job ID, new attempt ID, version and path.

**Errors.** `409` for conflicting claim, stale destination, uncertainty or unresolved earlier output.

**Idempotency.** One accepted destination change per previous version.

Use this operation after removal, replacement, unavailable binding or device revocation. The new destination must be chosen explicitly.

## Retry confirmed non-delivery

`POST /api/printing/jobs/{jobId}/retry`

**Permission.** Document.

**Request.** `branchId`, `attemptId` and `expectedVersion`.

Require `failed` and `no_output`.

Reuse the same authorized destination only while its identity and revision remain valid. Otherwise require redirect.

Create the next queued attempt on the existing job.

**Response.** `202` with job ID, attempt ID and new version.

**Errors.** `409` for stale state, changed destination or possible output.

**Idempotency.** A single accepted retry per failed attempt. A failed copy remains a COPY.

## Confirm existing paper

`POST /api/printing/jobs/{jobId}/confirm`

**Permission.** Document.

**Request.** `branchId`, `attemptId` and `expectedVersion`.

Require explicit staff inspection of the complete paper.

Record the authenticated actor and database timestamp. Preserve preceding uncertainty evidence.

**Response.** `200` with `status: "printed"` and staff confirmation metadata.

**Errors.** `409` for changed state or competing resolution.

**Idempotency.** A matching replay cannot produce output or replace the original confirming actor.

## Request a marked copy

`POST /api/printing/jobs/{jobId}/copies`

**Permission.** Document.

**Request.**

```json
{
  "branchId": "uuid",
  "expectedVersion": 6,
  "locale": "en",
  "path": "browser",
  "warningAccepted": true
}
```

Require printed or unconfirmed output. Reject live delivery.

Show a translated warning that the original may already exist.

Resolve the root and use its original accepted facts. Apply current withdrawal information to kitchen copies.

Create one marked reprint for the confirmed request ID. A void copy includes VOID and COPY.

If the copy replaces uncertain output, record the relationship and resolve the original only when the replacement succeeds.

**Response.** `201` with copy ID, root identity, status and path.

**Errors.** Common errors. `409` for stale state or an incompatible live attempt.

**Idempotency.** One copy per deliberate request. A separate confirmed action requires a fresh UUID.

## Drawer exclusion

All document operations reject `drawer_kick`, including browser claim, paper confirmation, retry, redirect and COPY.

Use the conditional [drawer contract](bridge.md#drawer-command-contract) for cash-authorized recovery.

## Live updates

Preserve the planned [5.0 kitchen event contract](../../002-order-to-kitchen-integrity/contracts/kitchen.md).

Branch-scoped connections retain exactly:

```json
{
  "type": "kitchen-order",
  "action": "created",
  "tenantId": "uuid",
  "userId": "uuid",
  "id": "batch-uuid",
  "timestamp": "event-time",
  "restaurantOrderId": "order-uuid"
}
```

`id` remains the batch identity. PM A2 adds only `restaurantOrderId`.

Keep company-level event delivery unchanged.

Validate current membership, tenant, parent branch and action permission before WebSocket or SSE delivery.

Do not add printer identity, job contents, device credentials or printing actions to this message.

Refresh authorized print outcomes after relevant events, reconnects, screen activation and accepted commands.

Refresh outstanding print states every two seconds while visible. Preserve the independent 5.0 kitchen reconciliation intervals.

Cancel previous requests and discard prior-scope results on sign-out, tenant change, branch selection change or permission loss.

## UI contract

Use the existing ui-sdk skill and documentation before implementing controls. Preserve touched shared component props and exports.

### Settings

Show branch selection, kitchen and receipt definitions, printer names and paper widths.

Support independent save, replace, remove and browser layout verification.

Physical pairing, binding, credential management and testing follow Q1 confirmation.

### Kitchen and Orders

Show outcomes against each relevant batch and retraction.

Provide a scoped branch selector and outstanding list to authorized kitchen workers without requiring Settings permission.

Retain completed, cancelled and departed work.

Keep preparation controls and retraction acknowledgement separate.

### POS and sales history

Show receipt state against the accepted sale.

Keep the existing manual receipt action in `SaleSuccessModal`.

Provide access to outstanding receipts when no shift is open and through authorized sales history.

Do not require another checkout or payment for receipt recovery.

### Responsive behaviour

Check Arabic RTL and English LTR at 390, 820, 1024 and 1440 px.

Use logical spacing, mobile-first layout, container queries where appropriate and 44 × 44 px targets below 1024 px.

At phone widths, preserve all table columns, 12 px cells, 11 px headers and internal horizontal scrolling.

Use full-width phone sheets, tablet overlays and desktop detail panels. No horizontal page scrolling or card conversion.
