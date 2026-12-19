# Production, fulfilment and shared command contract

[Requirements](../spec.md) · [Model](../data-model.md) · [Services](services.md)

## Shared rules for both contracts

Paths start at `/api`. Require strict schemas, UUID references, decimal strings and authenticated tenant. Reuse a mandatory parent command UUID or require a UUID `Idempotency-Key` on every other write, including all new routes, workshop creation, changes, deletion, conversion, services, parts, invoice, series deletion and unkeyed booking, recipe, tracking and POS writes. Reject missing, malformed or contradictory keys with 400 `VALIDATION_FAILED`. Persist one client key across network and offline retries.

Uniqueness is **(tenantId, operationScope, key)**. Scope is constant per operation family (method and route template). Bind actor and membership to the result. Fingerprint method, route template, concrete resource IDs, query, expected versions, sites and complete canonical intent, including ordered lines, picks, actuals and dispositions. Sort object keys, preserve array order and distinguish omission from zero. Reject protected tenant, actor, stock, cost, account, voucher, balance and allocation fields before stripping unknown keys. Validate supplied original share references.

Authenticate and check access. Serialize the identity before business locks. Read the durable outcome before mutable lifecycle or version checks. A different actor or membership gets 403 `FORBIDDEN` without result disclosure. Reauthorise both saved ends. A changed fingerprint gives 422 `IDEMPOTENCY_CONFLICT` even after HTTP expiry. Replay exact matches with original status and receipt under current field redaction, without broadcasts. Pending HTTP request gives 503 `REQUEST_IN_PROGRESS`. Insert durable outcomes at stage 12. A fresh key cannot repeat a source effect even across routes. A conflicting internal 025 posting identity gives 409 `IDEMPOTENCY_CONFLICT`. Correct rejected intent with a new key and fresh version.

New failures return `code` and a localisable message with optional scoped field details. Preserve existing parent envelopes and more specific statuses. Apply authentication, access, input, scoped ownership, lifecycle, quantity and batch eligibility, financial evidence, mandatory rounding, then ordinary account checks in that order, subject to the parent replay rules. All legs roll back together.

| Ordered stage and fields | Specific failures before generic fallbacks |
|---|---|
| Every command, protected fields then strict shape | 400 `STOCK_LEDGER_FIELDS_READ_ONLY` for computed evidence. Unknown fields, including `targetWarehouseId` on approval, give 400 `VALIDATION_FAILED`. |
| Lookup and lifecycle | Resolve scoped resources before version/state and tracking. Locked site disagreeing with document branch gives 409 `BRANCH_MISMATCH`. Explicit physical posting to a service gives 400 `SERVICE_ITEM`, to an untracked good 400 `STOCK_TRACKING_DISABLED`. |
| Inputs, output, holds, actuals and recovery | Check 018 units, snapshot and exact conversion including converted cumulative overflow (400 `UOM_QTY_OVERFLOW`) before 025 direct ledger magnitude, scale and range. Missing conversion gives 400 `STOCK_UNIT_CONVERSION_UNAVAILABLE`, invalid unit snapshot 400 `UOM_SNAPSHOT_INVALID`. Direct quantity, delta or resulting balance outside numeric(12,3) gives 400 `STOCK_QUANTITY_OVERFLOW`. |
| Returns, voids and recovery | Check cumulative original line allowance first, 400 `RETURN_ITEM_OVER_QUANTITY`. Next reject invalid, foreign, inaccessible or incompatible batch IDs with 400 `BATCH_REFERENCE_INVALID`. Then check repeated claims against each original lot remainder, 400 `BATCH_RETURN_OVER_QUANTITY`. Check serial coverage with 400 `SERIAL_MISMATCH`. |
| Physical picks | Same batch reference check. Preserve specific 026 identity, integrity, expiry and quarantine errors before physical shortage. Confirmation uses the service shortage rule for valid but insufficient eligible supply. |
| Settlement | After physical rounding checks and before generic account errors, missing required settlement accounts give 409 `FIFO_SETTLEMENT_ACCOUNT_UNAVAILABLE`. Unresolved settlement provenance, entitlement or period gives 409 `FIFO_COST_ADJUSTMENT_UNRESOLVED` absent a more specific refusal. |

Additional codes by status follow.

| HTTP | Stable code and condition |
|---|---|
| 400 | `VALIDATION_FAILED` malformed command, missing required key, incompatible state-independent fields or invalid reason. `STOCK_LEDGER_FIELDS_READ_ONLY` protected evidence. `WAREHOUSE_REQUIRED` no unambiguous posting warehouse. |
| 400 | `INVALID_STOCK_QUANTITY` invalid magnitude, `STOCK_QUANTITY_PRECISION` excessive direct base precision, `UOM_QTY_NOT_REPRESENTABLE` inexact final conversion, `UOM_QTY_OVERFLOW` conversion overflow, `INSUFFICIENT_STOCK` uncovered issue. Retain 018 serial and unit-specific refusals. |
| 401, 403 | `UNAUTHORIZED` missing session, `FORBIDDEN` missing grant, `BRANCH_OUT_OF_SCOPE` explicit inaccessible branch. Keep existing concealed parent responses. |
| 404 | `ROW_NOT_FOUND`, `ITEM_NOT_FOUND` or `WAREHOUSE_NOT_FOUND` for missing or invisible resources of the corresponding type. |
| 409 | `BATCH_EXPIRED`, `BATCH_QUARANTINED`, `BATCH_NO_ELIGIBLE_STOCK` for mixed blocks, `BATCH_BALANCE_INCONSISTENT` for physical mismatch. Honour 026 specific selection and identity errors. |
| 409 | `STOCK_LEDGER_INCONSISTENT` incomplete source or cost proof, `STOCK_CONCURRENCY_CONFLICT` exhausted rediscovery, `STOCK_ROUNDING_ACCOUNT_UNAVAILABLE` invalid required 5910 or Inventory, `STOCK_ADJUSTMENT_ACCOUNT_UNAVAILABLE` invalid required 5500. |
| 400, 500, 503 | 400 `GL_ACCOUNTS_MISSING` other required ordinary mapping missing, 500 `STOCK_POSTING_FAILED` persistence failure, 500 `GL_POSTING_FAILED` required voucher failure, 503 `STOCK_LOCK_TIMEOUT` lock timeout. |

Read only within authorised locations, including counts, pagination, exports and linked resources. Operational access alone exposes no cost. Require `viewReports` in addition for costs, `viewAccounting` for journal links and `manageInventory` for stock balances or movement drill-down. Reapply target grants on links. No cost in batch objects, public receipts or notifications.

## Production resources

Require effective `manageInventory`, the active inventory module and branch/warehouse access on every operation, including replay. Method changes also require the parent catalogue edit permission. Identified disposal retains the 027 `manageItems` check and company scope where required. No new negative-stock permission.

| Method and path | Accepted intent | Success |
|---|---|---|
| PUT `/items/[id]/production-mode` | Expected current method and requested method, sale_recipe or ready_stock. Require a valid linked recipe for sale_recipe and a stock-tracked output for ready_stock. | 200 item ID and effective method |
| POST `/production-orders` | Warehouse ID, output item ID, expected quantity and unit, either recipe ID and requested scale or manual material rows. Optional actuals and output batch details. | 201 draft ID, version 1, resolved snapshot and state |
| GET `/production-orders`, GET `/production-orders/[id]` | Optional list filters warehouse, status, tenant-local date range and cursor. Stable descending date and ID. | 200 scoped page with next cursor or detail with origin, expected and actual quantities, input/output links, history and permitted costs |
| PUT `/production-orders/[id]` | Expected version and complete replacement draft intent. Revalidate the snapshot. | 200 new draft version and resolved lines |
| POST `/production-orders/[id]/approve` | Expected version, actual productive rows, separately identified spoilage rows, good quantity and required output lot/serials. No stage or target warehouse override. | 200 posted order ID, version, warehouse, movement and lot links, warnings and permitted cost breakdown |
| POST `/production-orders/[id]/cancel` | Expected version and trimmed reason (1–500 characters), draft only | 200 cancelled, version incremented, claim removed, history retained, no posting |
| POST `/production-orders/[id]/reverse` | Expected version, reason, recovery confirmation per original input and matching physical lot/serial evidence. Entire run only. | 200 reversed order ID, version and linked compensation IDs |

Every material row names a stock item, entered quantity, configured unit and source ordinal. Support 026 explicit batch picks only with the applicable permission. Spoilage rows must identify a reason. For tracked production receipts provide a valid known lot identity and required dates, with exact serial coverage. Preserve 026 validation. A receipt cannot be labelled legacy unknown. An output never consumes itself. Reject zero yield, negative actuals, cycles within this run, empty productive lists and partial requests with 400 `VALIDATION_FAILED`.

### Demand protection

Use the same [transaction order](../plan.md#phase-1--transaction-design) for demand creation, method changes, recipe create/edit, ingredient replacement, relinking, disable, detach, delete and item tracking changes (including bulk writers). Discover old and new links and lock the union. At first binding freeze method and complete recipe revision, yield, component identities and exact conversions on sale-time demand. All descendants consume the snapshot. Missing required evidence gives 409 `STOCK_LEDGER_INCONSISTENT`, never silent omission. Preflight existing open demand at cutover and block activation if its version cannot be proven.

Refuse changes invalidating open demand including splits with 409 `PRODUCTION_MODE_IN_USE`. Keep a valid recipe for an active sale_recipe item. Preserve referenced revisions. Guard tracking and method against open drafts, claims, nonzero finished balances and dependent materials. A recipe-only revision may supersede a draft snapshot, requiring explicit refresh before approval. Cancel an abandoned draft under the same locks even if its recipe changed. Stale or terminal draft writes give 409 `PRODUCTION_CHANGED`.

### Approval and sale

1. An incompatible output gives 409 `PRODUCTION_MODE_REQUIRED`. Block a switch with any outstanding production draft, open fulfilment, reservation, unclosed split or nonzero finished balance anywhere in scope with 409 `PRODUCTION_MODE_IN_USE`. Require company-wide authority to change a shared item. Do not leak the blocking location. Stale method, version or state gives 409 `PRODUCTION_CHANGED`. Capture a recipe revision or content digest at draft. Require refresh on drift.
2. Resolve one warehouse for every input, receipt and spoilage. Reject destination overrides at strict validation. Prepare all keys once. Issue productive quantities in stable line order, then identified discarded inputs as separate 027 physical waste. Quantities are disjoint. If finished stock actually spoils after receipt, use its own later 027 disposal. Never count that loss as a yield variance as well.
3. Receive the full good quantity at summed productive FIFO A. Cost legs are Dr finished Inventory 1140 and Cr raw Inventory 1140 for equal A. Within the same mapped account and dimensions retain balanced subledger evidence with no redundant net GL voucher. Post identified loss Dr 5500 Cr 1140 independently of sales auto-posting. Apply 025 D separately on each physical parent including receipt. Example: KWD 10.000 into 24 gives V KWD 10.008, D +KWD 0.008. A subsequent complete sell-through exhausts KWD 10.000 and inverses the KWD 0.008 physical difference. No revenue or WIP on approval.
4. Distribution goes through existing `/stock-transfers/[id]` approval, shipment, in-transit evidence and receipt. Preserve batch and financial shares. Production has no implicit transfer.
5. Every POS, restaurant completion, split, deferred sale, offline replay and kitchen withdrawal uses the saved method. For sale_recipe keep 018 recipe demand and 027 portion ownership. Exclude overlapping parent product cost. For ready_stock skip recipe expansion and take the product once through 025/028. No raw fallback. Apply existing W06 negative policy only where independently verified. Unmade withdrawals release commitments. Made and discarded portions use 027 on the selected source, reclassifying already issued cost without a second issue. Refunds, voids and reopens preserve that ownership. Do not auto-restock raw ingredients on a commercial refund.
6. Send the sale integration and tests to the restaurant lead for `src/app/api/sales/route.ts`. Reuse 019 migration 0184 `lineKind` and 028's extension. Exclude service charges and settlement lines from physical demand. A service item is recognised by the scoped service identity, never by the service-charge label.

### Output settlement

Apply [028 §3.8](../../028-fifo-cogs/spec.md#38-negative-stock-and-late-cost) inside approval. After protected obligations, match eligible receipt intervals once to oldest same-key deficit draws. Save both cumulative boundaries, draw, sale, source and posting status. Only unmatched quantity is free. For actual less provisional matched values compute ΔA, ΔV and ΔR = ΔV − ΔA. Append positive ΔA as Dr 5100 Cr 1140 to the original sale in the current open period, reversing directions for negatives. Preserve original ordinary suppression and use the opening bridge for opening deficits. Independently post positive ΔR as Dr 5100 Cr 1140 on the separate rounding differences settlement line (negative reverses), even under suppression. Validate distinct active scoped mapped accounts for required entries. Zero deltas create no correction or mapping requirement. Only the full physical receipt D uses 5910 on receipt. No movement on a match. Roll back inputs, spoilage and output together on failure.

Production spoilage and ready-stock kitchen discards use [typed 027 sources](../data-model.md#waste-ownership). Independent reversal gives 409 `WASTE_SOURCE_CONTROLLED`.

### Reversal

Under the same locks prove that the entire original financial layer and physical receipt remain at the originating warehouse, unconsumed, untransferred and free of claims. For fungible balances without unique serials use recorded source intervals and lot history. Any output used for deficit settlement fails with 409 `PRODUCTION_OUTPUT_UNAVAILABLE` even after replenishment. If intervening outflows make original physical survival unprovable, refuse. A later purchase or replacement cannot cure this. Return 409 `PRODUCTION_OUTPUT_UNAVAILABLE` for unavailable or encumbered output and 409 `PRODUCTION_INPUT_NOT_RECOVERABLE` for incomplete recovery or irreversible linked waste. Missing evidence is a ledger inconsistency.

Remove the exact original output via linked compensation and restore each original input share with its batches, serials, historical A/V and inverse D using 025–028. Preserve expiry and quarantine. Never pick a substitute layer or reprice at current cost. Record the reason and actor and retain the posted run. Once reversed no edit, second reversal or partial re-approval is legal. Use normal independent adjustment procedures when physical recovery is impossible.
