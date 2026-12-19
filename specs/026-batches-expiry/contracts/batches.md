# Batch interfaces

Extend the existing JSON contracts. Validate with `validateBody()` and the operation schema. All physical quantities below are exact base-unit decimal strings. Retain entered units and commercial amounts on the parent line. Read [field constraints](../data-model.md) and [refusal precedence](../spec.md#refusal-precedence) together.

## Writes

| Boundary | Accepted input and result |
|---|---|
| POST `/api/items/[id]/batches` | Scoped warehouse, lot metadata and zero initial quantity. HTTP 201 for metadata only. Reject independent stock creation. |
| PUT `/api/item-batches/[id]` | Notes and authorised quarantine or release with reason. No direct quantity, date or identity edits. HTTP 200. |
| W01, W02–W04, W12–W15 and supported opening imports | A tracked increase carries `batches` per line. Each entry has `quantity` and either `batchId` or `batchNumber` with dates per FR-004. Existing IDs inherit dates. Validate accepted quantity only, never rejected goods. Keep dated input on non-posting receipts. Include batch inputs in the W13 v1 command fingerprint. Return HTTP `400 UOM_SNAPSHOT_INVALID` on a missing, malformed or reused v1 key with conflicting contents. The generic 6.2 posting conflict remains HTTP `409 IDEMPOTENCY_CONFLICT`. HTTP 200 on submission. |
| W06, W08–W11, W17 and restaurant checkout | Omit `batches` for automatic allocation. With `selectSaleBatch`, submit the complete explicit list of `batchId` and `quantity` for that line. An empty or partial list fails with HTTP `400 BATCH_QUANTITY_MISMATCH`. Server checks effective entitlement on each use. No client mode, actor, cost, balance, status, authority or warning fields. |
| W06 returns, W07, W14–W16, W18 | Use source line, `originalAllocationId` and positive returned quantity when disambiguation is required. Derive forced reversals server-side. No override permission needed for original-lot restoration. HTTP 201 on W16, 200 on other successes. |
| W05 and counts | Transfer line retains reserved shares and shipment links. Receipt reports actual amounts, reason and required serials per lost lot. Counts supply per-lot actual amounts against the saved reference. HTTP 200 on the state change. |
| POST `/api/item-batches/reclassify` (new) | `manageInventory`, scoped item and warehouse, source position, known target ID or dated identity, positive quantity, reason and operation ID. For conflict resolution submit verified evidence IDs and complete accepted composition against the locked balance instead of a move. Require company scope for unresolved locationless evidence. HTTP 200 returns revision and resulting positions. Preserve evidence. Refuse mismatched keys with `400 BATCH_RECLASSIFICATION_INVALID`, mismatched totals with `400 BATCH_QUANTITY_MISMATCH` and changed content under the same operation ID with `409 IDEMPOTENCY_CONFLICT`. Replay identical operations once. |

Examples for independent lines, excluding their unchanged document fields

```json
{"batches":[{"batchNumber":"L1","expiryDate":"2026-12-22","quantity":"10.000"},{"batchNumber":"L2","expiryDate":"2027-01-10","quantity":"14.000"}]}
```

```json
{"batches":[{"batchId":"00000000-0000-4000-8000-000000000002","quantity":"4.000"}]}
```

## Return previews

Extend 018 T104's strict v1 POST `/api/sales/[id]/return-preview` and POST `/api/purchases/[id]/return-preview` and their matching submission schemas. Retain source line, mapping, entered quantity and optional customer tender split. For each proposed line accept optional `batches` entries with `originalAllocationId` and positive exact base `quantity` only. Omission follows FR-025. Let the authorised source detail and 018 return lookup supply the same remaining original shares before the first proposal so an ambiguous line can be selected. Require selected sums to equal converted demand. No client total needed for preview. Never accept client entitlement, position substitutions or cost.

In one consistent read snapshot use `src/lib/uom/returns.ts` and `allocateReturnEntitlement` plus the same scoped batch resolver as posting. Validate the original document, line and where applicable the receipt that actually posted. Aggregate active prior claims and repeated submitted lines by original line and allocation. Bound the line first, then the named shares. A foreign or inaccessible allocation in a body gives `400 BATCH_REFERENCE_INVALID`, a visible wrong source `400 BATCH_SOURCE_MISMATCH`, an exhausted share `400 BATCH_RETURN_OVER_QUANTITY`. Preserve 018 permission and source refusals (`403 UOM_PERMISSION_DENIED`, `400 UOM_REFERENCE_INVALID`), quantity, tender and total errors, including `400 UOM_TOTAL_MISMATCH` on stale submitted totals. No counters, writes, holds or reservations.

HTTP 200 retains currency, source IDs, requested and remaining base before/after, component amounts, refund or supplier credit and applicable tender caps. Add `batchEntitlements` per source line with authorised original allocation ID, lot label, expiry and decimal strings `remainingBefore`, `requested`, `remainingAfter` in base units, respecting supplier physical bounds. A historical unidentified return has no invented allocation ID. No picker grant required. Drop stale responses, re-preview on changed input or refusal. Recompute from locked active claims and tenders at submission. No preview token grants entitlement.

## Preview, results and sync

- New POST `/api/item-batches/preview` uses the caller's document permission, scoped warehouse and normalised transaction lines including recipe demand. No side effects. HTTP 200 returns the projected shares for the current request and warnings. Only authorised pickers receive alternative eligible known IDs, labels, available quantities and expiry dates. No cost, supplier, unrelated stock or history. Refresh on demand or warehouse change. Revalidate the full transaction at posting.
- Return actual per-line `batchAllocations` in existing success payloads with position ID, display label, expiry (null for unknown), positive consumed quantity and mode. For unknown use include `warnings` containing `{ "code": "UNKNOWN_BATCH", "quantity": "2.000" }` on the affected line. Render “unknown batch” visibly in English and its Arabic translation even when final allocations differ from preview. Never require a click to accept it. Store and replay the original outcome.
- Offline capture retains explicit inputs and trusted UOM context in existing versioned evidence. Preview with available scoped snapshot data, clearly provisional. On sync recheck permission, conversion and batches. HTTP 409 carries ordered `results` with `actionId`, status, code, error and existing outcome for conflicts. Keep 6.1 top-level `UOM_OFFLINE_CONVERSION_CONFLICT` precedence when present, otherwise use the first batch conflict. Keep confirmed results and warnings, block dependent actions and replay by original IDs. Preserve existing authentication and permission errors.
- Prefer HTTP `409 BATCH_EXPIRED` or `409 BATCH_QUARANTINED` for those specific exclusions. A stale depleted manual pick returns `400 BATCH_INSUFFICIENT_STOCK` online or `409 BATCH_OFFLINE_CONFLICT` on sync. Only mixed blocked classes use `409 BATCH_NO_ELIGIBLE_STOCK`. Follow spec tables for all other errors, including the existing HTTP 200 bulk envelope with per-line refusal status. Never return partial financial success for a failed action.

## Inventory reads

GET `/api/items/[id]/batches`, `/api/item-batches` and `/api/item-batches/[id]` return scoped physical and eligible quantities, lot identity, expiry, remaining days, effective status and identification state. Use `manageInventory`. Filter by scoped warehouse, item, status and expiry interval. Keep unknown separate. Page by expiry then ID with null dates last. The seven-day filter includes today. Invalidate on committed changes and refresh on tenant-local date rollover.

Add `batchId`, scoped source and date filters to existing movement history, stock-movement report and export. Expose authorised allocation details including original links, choices and post-allocation quantities. Apply batch filters by existence, project matching children separately and count the parent once. Use GET `/api/stock-movements` with a scoped batch filter to return a separately paged `batchEvents` collection for activation, reclassification, settlement and status history even when no movement matches. Authorise by historical stamps, including for a former branch. Never add events to movement counts. Current detail may request this history separately. Preserve unavailable legacy fields, historical branch stamps, report/export permissions and cost redaction. Apply company audit rules to start, progress and results.

## Permissions and projections

Check effective grants per request, including custom roles and overrides. Enforce tenant, module, operation and branch checks before searching, counting or paginating. Use explicit allowlists also for exports, offline results, warnings and cached replays. No new batch projection includes unit or total cost, margin, valuation basis, Q7 accounts, supplier prices or aggregates derived from those fields. Existing authorised commercial fields stay on their own document or financial surface. Illustrative values in tests are persistence assertions. No implicit cost grant from a role name.

| Operation | Required effective access | Allowed batch fields |
|---|---|---|
| B01/B03/B04, alerts and current positions | `manageInventory`, current warehouse scope | Scoped identity, dates, quantities, identification and status as above. No unrelated source details. |
| B02/B05, tracking configuration and S01/S02 | Existing `manageItems` plus warehouse scope where applicable | Metadata or mutation outcome only. No inventory list. Enforce FR-009 and FR-036. |
| Adjustment, reclassification and conflict resolution | Reclassification and adjustment require `manageInventory`. B05 status-only edits retain `manageItems`. Company scope for unresolved locations. | Affected positions and revision within scope. |
| Movement history, allocation children and standalone event history | `manageInventory`, historical occurrence scope | Parent fields allowed by 025, scoped child IDs, labels, signed quantities, balances, mode, choice and provenance. Omit links to inaccessible legs. |
| Stock-movement report | `viewReports` per `reports/stock-movement/route.ts` | Scoped parent, matching lot labels, dates, signed shares and mode. No standalone history, private notes, actor details or drill-through without independent permission. |
| `stock-movements` export | `manageInventory` from `entity-config.ts` via `api/export/route.ts` | Same scoped movement projection as history. No extra fields or repeated parent totals. |
| Sale preview and actual receipt | `createSales` for regular sales, corresponding posting grants for other documents | Only proposed or actual transaction shares and warnings. Alternative known lots require additional `selectSaleBatch`. Picker alone authorises nothing. |
| Customer and supplier return previews | `processReturns` and `managePurchases` respectively plus 018 posting checks | Only authorised source allowances and commercial values in Return previews. No unrelated inventory. |
| Audit | Company scope and existing route checks (`manageSettings` for start, authenticated results, `viewActivityLogs` for progress), 025 selector precedence | Company-scoped reconciliation counts and findings. No new cost fields. |

Movement children inherit the parent's branch. Standalone events use their own immutable stamp. A warehouse reassignment changes current visibility only. Permit authorised historical reads independent of current lot visibility. Filter each transfer leg independently, including linked labels, counts and search matches. Company-only evidence stays hidden from branch-only readers. Never issue a current-inventory DTO from a historical join.
