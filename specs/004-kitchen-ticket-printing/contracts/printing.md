# Staff printing and recovery contract

Applies to POS, restaurant Orders, kitchen and branch printer settings.

All routes are proposed additions under `src/app/api/printing/`.

The [data model](../data-model.md) defines source identity and state transitions. The [document contract](documents.md) defines printable content.

## Common access rules

Resolve the authenticated company through `authWithCompany()` and use `withAuthTenant`, `withAuthTenantTransaction` or their existing tenant equivalents.

Resolve the actual tenant user with the existing user-resolution helpers.

Inside the tenant transaction:

1. Obtain `scopeOf(session)`.
2. Validate the selected branch and call `requireBranchAccess`.
3. Check tenant ownership, activity membership, business type and active state.
4. Apply the operation's current permission.
5. Validate every source, child, assignment, device, job and attempt against the selected branch.
6. Filter all queries by the explicit tenant and branch.

Use `branchFilter`, `visibleRow` and `assertRowFoundInScope` where applicable.

A company-level session still selects one operational branch. The POS derives that branch from `activeShift?.branchId`. Orders and kitchen use their authorized current branch selection.

Use `validateParams`, `validateSearchParams` and `validateBody` with strict Zod schemas. Reject client-supplied tenant identities, monetary documents, printer commands and arbitrary output content.

### Permissions

| Code | Required access |
|---|---|
| Settings | `requirePermission(session, 'manageSettings')` and authorized branch. |
| Kitchen | `requirePermission(session, 'manageRestaurantOrders')` and authorized restaurant branch. |
| Receipt | Existing authenticated sale-detail permission and visibility. Preserve the applicable POS access checks. |
| Document | Resolve Kitchen or Receipt from the stored root document. Test jobs require Settings. |

No print operation grants order-management, accounting, payment, refund or shift-close authority.

Check effective permissions and membership on every command and replay.

### Errors

| HTTP | Meaning |
|---|---|
| `400` | Invalid parameters, body, unsupported width, role, language or idempotency key. |
| `401` | Authentication or active company is missing. |
| `403` | Missing action permission or an existing explicit branch-access refusal. |
| `404` | Missing or concealed source, assignment, job, attempt or device. |
| `409` | Stale version, incompatible state, conflicting request identity or unresolved preceding delivery. |
| `422` | Authorized source cannot produce a valid document from its saved evidence. |
| `429` | Applicable request limit exceeded. |
| `503` | Printing service unavailable before command acceptance. |

Use stable application error codes and translated user messages. Never return raw SQL, stack traces, device paths, credentials or internal service information.

A failed printing request cannot convert a successful sale or kitchen submission into another payment or submission request.

Return `Cache-Control: private, no-store` for print content and operational responses.

### Command idempotency

Use an `Idempotency-Key` UUID on new staff mutations.

Reuse `src/lib/idempotency/server.ts`:

- `parseIdempotencyKey`
- `resolveMembership`
- `hashRequest`
- `runIdempotentWrite`
- `authorizeReplay`
- `operationBranch`

Include route identity, request parameters and normalized command fields in the fingerprint.

Verify current actor, membership, operation branch and source authority before returning a replay. Return `Idempotent-Replay: true` for a recorded successful command.

Use `AbortWrite` outside the transaction to preserve rollback semantics.

A replay returns identifiers and accepted operational metadata. It must never replay a physical document dispatch, pairing code, device credential or raster payload.

Keep explicit copy and test request IDs durable on their job rows.

Reads do not require an idempotency key.

## Branch selector

`GET /api/printing/branches`

**Permission.** Settings.

**Request.** Current authenticated company.

**Response.** Array of active authorized branches with `id`, `name`, `nameAr` and applicable activity identity.

Use the existing branch service and `branchFilter`. Do not expose another branch's assignments, user lists or counts.

**Errors.** Common read errors.

**Idempotency.** Read only.

This narrow read allows printer administration without broadening the existing company-wide branch-management screen.

## Read assignments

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
      "printerKey": "kitchen-main",
      "paperWidthMm": 80,
      "revision": 3,
      "binding": "active",
      "availability": "online"
    }
  ]
}
```

An absent role has no active assignment.

`binding` distinguishes `unbound` and `active`. A previously active assignment retains its binding while its device is unavailable.

The confirmed transport supplies availability. Before Q1 implementation, saved definitions are unbound.

**Errors.** Common read errors.

**Idempotency.** Read only.

## Save or replace an assignment

`PUT /api/printing/branches/{branchId}/printers/{role}`

**Permission.** Settings.

**Request.**

```json
{
  "printerName": "Receipt counter",
  "printerKey": "counter-main",
  "paperWidthMm": 58,
  "expectedRevision": 2
}
```

`role` is `kitchen` or `receipt`.

Use `expectedRevision: 0` for initial creation. Require the current revision for an update.

Accept only a bounded local alias. Reject URLs, command strings and raw printer instructions.

After Q1 confirmation, an explicit binding supplies the authorized `deviceId`. Check that the named alias belongs to that active device and branch.

**Response.** `201` for creation or `200` for replacement. Return the authorized assignment and new revision.

**Errors.** Common errors. Return `409` for stale assignment, unavailable binding or concurrent replacement.

**Idempotency.** Replay the same accepted assignment metadata. A matching already-applied request cannot advance the revision again.

Material changes affect new requests. Existing attempts preserve their original destination.

## Remove an assignment

`DELETE /api/printing/branches/{branchId}/printers/{role}?expectedRevision={revision}`

**Permission.** Settings.

**Response.**

```json
{
  "role": "receipt",
  "removed": true
}
```

Remove only the selected role. Preserve historical destination snapshots and unresolved work.

**Errors.** Common errors. Return `409` on revision conflict.

**Idempotency.** Recorded replay returns the same removal result.

New documents for the removed role use their browser fallback. Previously dispatched work requires reconciliation.

## Test an assignment

`POST /api/printing/branches/{branchId}/printers/{role}/test`

**Permission.** Settings.

**Request.**

```json
{
  "expectedRevision": 3
}
```

**Response.** `202` with `jobId`, `status`, `role` and `paperWidthMm`.

Create exactly one test job for the request ID. Use the saved revision and current authorized binding.

The test identifies the branch, selected role, paper width and bilingual sample from the document contract.

**Errors.** `404` for a missing assignment. `409 PRINTER_NOT_BOUND` for an unbound definition. Other common errors apply.

**Idempotency.** The same command creates one test document. A deliberately new test uses a new key.

A browser layout check before binding is explicitly labelled a layout check. It cannot report successful physical printer setup.

No order, batch, sale, payment or drawer command is created.

## Read print jobs

`GET /api/printing/jobs?branchId={id}&area={kitchen|receipts|tests}&outstanding={boolean}&cursor={cursor}`

Optional validated filters are `restaurantOrderId`, `kitchenOrderId` and `saleId`.

**Permission.**

- `kitchen` requires Kitchen.
- `receipts` requires Receipt.
- `tests` requires Settings.

Check the visibility of associated sources before returning rows or counts. Do not combine unauthorized categories.

**Response.**

```json
{
  "jobs": [
    {
      "id": "uuid",
      "kind": "void_ticket",
      "documentKind": "void_ticket",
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
      "actions": ["retry", "browser"]
    }
  ],
  "nextCursor": null,
  "serverTime": "2026-12-12T16:20:05.000Z"
}
```

For receipts return the authorized `saleId` and `invoiceNo` instead of kitchen identity.

Return a safe drawer outcome against the eligible original sale where applicable. Do not expose a general drawer-operation endpoint.

Use a stable cursor ordered by request time and ID. Return up to 100 rows. Restrict continuation to the same branch and authorized filters.

Outstanding work includes awaiting, in-progress, failed and unconfirmed requested documents. Exclude successfully resolved replacements and unrequested receipt records.

Do not filter by active kitchen membership, current order status, personal opening or shift ownership.

**Errors.** Common read errors.

**Idempotency.** Read only. Expired dispatch state may be classified through the shared guarded expiry operation.

## Read one job

`GET /api/printing/jobs/{jobId}?branchId={id}`

**Permission.** Document.

**Response.** Current job summary, source identity, permitted destination details, available actions and attempt history.

Each attempt includes its number, initiation time, trigger, destination, outcome, failure classification and applicable actor or device display identity.

Exclude credentials and document contents from ordinary status history.

**Errors.** `404` for absent or concealed work.

**Idempotency.** Read only.

## Request an original receipt

`POST /api/printing/receipts/{saleId}`

**Permission.** Receipt.

**Request.**

```json
{
  "branchId": "uuid",
  "locale": "ar"
}
```

Validate the saved sale and its branch. Resolve the stored original receipt.

If the receipt is awaiting manual request, set its first request metadata and resolve the applicable destination.

If automatic printing already requested it, return the current job.

If the original printed or may have printed, return its outcome and authorized copy or confirmation actions. Do not create a copy implicitly.

Historical reprinting follows the historical document rules in the data model.

**Response.** `200` or `202` with `jobId`, `status`, `version`, `path`, `paperSize` and available actions.

**Errors.** Common errors.

**Idempotency.** One original for the saved sale regardless of client keys or payment replays.

### Automatic initiation

The initial financial writer reads the effective `printReceiptOnComplete` setting.

For an enabled successful sale, request the original in the same transaction. Preserve the requesting cashier's language.

For a disabled setting, retain the saved receipt facts without requesting output.

For ordinary return handling, preserve the existing manual receipt behaviour and refund labels. Do not introduce automatic return printing.

`runPostSaleSteps` discovers the existing job after both ordinary and recovered payment responses. It does not create another original.

The existing 5.0 `skipSaleCreation` completion path cannot produce an additional receipt or drawer command.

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

Allow initial browser output for an unconfigured role or an A4 receipt. Allow explicitly selected browser recovery after confirmed non-delivery.

A configured thermal failure cannot automatically invoke this route.

Reject a live competing attempt. Require COPY for successful or uncertain originals.

**Response.** `200` with a new `attemptId`, current `jobId`, `version`, `paperSize`, localized title and authorized printable presentation.

Use the document contract for the HTML and raster projection. Do not return raw internal database records.

The delivery response is single-use. Persist only the claim metadata for idempotency. A repeated claim returns operational state without another printable payload.

**Errors.** `409` for a competing attempt, stale version, unresolved earlier destination or required copy. `422` for invalid document evidence.

**Idempotency.** Guard the atomic transition from eligible job to browser attempt. Recovered commands cannot spawn a second dialog.

## Report a browser attempt

`POST /api/printing/jobs/{jobId}/attempts/{attemptId}/browser-result`

**Permission.** Document and the current authorized browser attempt.

**Request.**

```json
{
  "branchId": "uuid",
  "result": "opened"
}
```

Supported results:

| Result | Meaning |
|---|---|
| `blocked` | Confirmed failure before any possible print invocation. |
| `opened` | Printing was invoked. Physical completion remains unknown. |
| `unknown` | The browser may have invoked printing before an interruption. |

The server accepts `blocked` only for a pre-invocation failure. The client cannot use this command to report physical success.

**Response.** `200` with the accepted status and available actions.

**Errors.** `409` for stale or conflicting attempt evidence. Other common errors apply.

**Idempotency.** Repeated matching evidence returns the existing outcome. Conflicting evidence cannot reopen an original.

## Retry confirmed non-delivery

`POST /api/printing/jobs/{jobId}/retry`

**Permission.** Document.

**Request.**

```json
{
  "branchId": "uuid",
  "expectedVersion": 5,
  "path": "assigned"
}
```

`path` is `assigned` or `browser`.

Require confirmed non-delivery. Check the current assignment and its revision. If the destination changed, show the replacement destination before the user confirms.

For a browser retry, return eligibility for a single browser claim. For thermal delivery, queue the existing job.

A failed copy retries as a copy.

**Response.** `202` with the existing job ID and new version.

**Errors.** `409` for an uncertain, printed, live or stale attempt.

**Idempotency.** One accepted transition per failed version. Competing devices cannot schedule two original attempts.

## Confirm existing paper

`POST /api/printing/jobs/{jobId}/confirm`

**Permission.** Document.

**Request.**

```json
{
  "branchId": "uuid",
  "attemptId": "uuid",
  "expectedVersion": 6
}
```

The screen requires explicit confirmation that staff inspected the complete document.

Record the actual tenant user and database time. Preserve the delivery evidence that caused uncertainty.

**Response.** `200` with `status: "printed"` and staff confirmation metadata.

**Errors.** `409` for incorrect attempt, changed state or competing resolution.

**Idempotency.** Replaying the same confirmation cannot create output or alter the responsible user.

## Request a marked copy

`POST /api/printing/jobs/{jobId}/copies`

**Permission.** Document.

**Request.**

```json
{
  "branchId": "uuid",
  "expectedVersion": 6,
  "locale": "en",
  "path": "assigned",
  "warningAccepted": true
}
```

Show a translated warning that the existing document may already have printed.

Require a printed or unconfirmed document. Resolve its original identity and current authorized destination.

Use the original submitted or sold facts. Apply the current kitchen withdrawal overlay.

Always render the COPY marking. A copied withdrawal retains VOID.

**Response.** `201` with the new copy job ID, root original ID, status and selected path.

**Errors.** `409` for stale state or unresolved live delivery. `400` for missing explicit confirmation.

**Idempotency.** One copy per confirmed request UUID. A deliberately separate request receives a fresh UUID.

No copy may create a drawer job.

## Live updates and reconciliation

Preserve the planned [5.0 kitchen event contract](../../002-order-to-kitchen-integrity/contracts/kitchen.md).

For branch-scoped connections, the permitted envelope remains exactly:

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

`id` remains the batch ID. PM A2 adds only `restaurantOrderId`. Preserve the existing company-level payload.

Do not publish job bodies, job IDs, printer details, device credentials or print outcomes inside that envelope.

Preserve the current membership, branch and action check before WebSocket and SSE delivery.

An authorized kitchen or restaurant update may trigger a scoped refresh. Never create or dispatch a print from event observation.

Refresh pending print outcomes every two seconds while the relevant screen is visible. Refresh immediately after a command, reconnection, return to the screen or scope establishment.

Preserve 5.0's separate kitchen reconciliation cadence and active-work behaviour.

Cancel requests and discard previous-scope responses on sign-out, company change, branch change or permission loss. Clear document fragments and print-action state. Require the new scope before accepting another claim.

## UI contract

Use the existing ui-sdk skill and documentation before implementing controls. Preserve the props and exports of touched shared components.

### Settings

Show the selected branch and independent kitchen and receipt forms.

Each form provides printer name, destination alias, paper width, save, replace and remove.

After Q1 confirmation, show pairing, current device, availability, rotation, revocation, binding and physical test results.

Mask consumed pairing codes. Never display a persistent bearer token.

### Kitchen and Orders

Show the print outcome against each relevant batch and withdrawal.

Provide a branch-wide outstanding list from both screens. Include completed, cancelled and departed orders.

Offer only the server-authorized actions. Keep preparation controls and withdrawal acknowledgements separate.

### POS

Show the original invoice identity and its print outcome.

Preserve manual receipt printing through `SaleSuccessModal`. Provide recovery after the modal closes or the shift changes.

Keep a confirmed sale available even if receipt printing fails. Never repeat checkout as a recovery action.

### Responsive behaviour

Check Arabic RTL and English LTR at 390, 820, 1024 and 1440 px.

Use logical spacing and mobile-first layouts. Keep 44 × 44 px minimum hit areas below 1024 px.

At phone widths, keep every table column with 12 px cells, 11 px headers, no wrapping and horizontal scrolling inside the table container.

Use the existing full-width phone sheet, tablet overlay and desktop detail-panel conventions. No page-level horizontal scrolling or card conversion.
