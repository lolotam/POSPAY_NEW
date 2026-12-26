# Catalogue and pricing contracts

Applies to [US1–US3](../spec.md) and the [checkout contract](checkout.md). All new endpoints use authenticated tenant handlers, strict bodies, UUID references, ISO timestamps and decimal strings. Enforce the [model](../data-model.md) before writing. HTTP 200 unless specified. Errors carry stable `code` and translated `error`. Inherited routes keep their envelope. Reject unknown or server-owned fields with 400 `VALIDATION_FAILED` unless an inherited specific error applies.

## Authorization and response order

Authenticate first (401 `UNAUTHORIZED`), then resolve fresh grants (outage 503 `PERMISSIONS_UNAVAILABLE`). Apply the first applicable row below by operation and field. Check capability before company scope, then scoped references before eligibility, price, stock or return caps. Repeat on replay. Use explicit tenant, company, business and branch predicates. Never expose inaccessible names, counts, prices or costs.

| Endpoint or phase | Permission and scope | Missing, foreign or excluded reference |
| --- | --- | --- |
| Family creation, conversion, membership, shared label or code mutations through API, bulk writers or import | `manageItems` and `requireCompanyScreen()`. Missing grant 403 `FORBIDDEN`, branch-limited grant 403 `COMPANY_SCOPE_REQUIRED`. Inherited unit writes first require their own 403 `UOM_PERMISSION_DENIED`, then company scope for shared changes. | Existing conversion item 404 `ITEM_NOT_FOUND`, family 404 `ROW_NOT_FOUND`. |
| New family reads, channels, profile binding, price administration and price-line ownership | Missing grant 403 `FORBIDDEN`, wildcard-branch administration 403 `COMPANY_SCOPE_REQUIRED`. Explicit excluded local branch 403 `BRANCH_OUT_OF_SCOPE`. | Foreign branch or inaccessible parent/list 404 `ROW_NOT_FOUND`, ordinary item 404 `ITEM_NOT_FOUND`, ordinary warehouse 404 `WAREHOUSE_NOT_FOUND`. A structured row inside an authorized parent follows the next row. |
| Structured UOM commands, price rows, quote, accepted selection, inherited unit return previews and posts | Missing inherited unit or transaction permission 403 `UOM_PERMISSION_DENIED`. New parent grant checks above precede nested validation. | Any inaccessible structured item, unit, mapping, warehouse, branch, document or original line gives 400 `UOM_REFERENCE_INVALID` for both foreign and excluded local IDs. Only visible references can give mismatch or inactive errors. |
| Scan or barcode lookup | Missing unit lookup grant 403 `UOM_PERMISSION_DENIED`. Explicit invalid warehouse or context first gives 400 `UOM_REFERENCE_INVALID`. | Invisible or unknown code in valid context 404 `UOM_BARCODE_NOT_FOUND`. Visible inactive mapping 400 `UOM_UNIT_INACTIVE`. |
| Exchange preview and commit | Missing exchange parent sale/return or waste authority 403 `FORBIDDEN`, then any missing inherited UOM grant 403 `UOM_PERMISSION_DENIED`. | Both legs use structured 400 `UOM_REFERENCE_INVALID` before entitlement checks. Plain legacy returns without UOM fields retain their route errors. |

## Operations

| Method and path | Actor and input | Result |
| --- | --- | --- |
| POST `/api/item-families` | Company-wide `manageItems`. Send `name`, optional `barcode`, `existingItemId`, `firstLabel` and optional `siblings` using the strict schema below. For a new range first create the first product through the item route. | 201 with family ID, name, code and scoped members (ID, label, SKU, barcode, units). Preserve first identity. |
| POST `/api/item-families/[id]/members` | Company-wide `manageItems` and one strict sibling. No starting balances. | 201 with new member ID and zero on hand. |
| GET `/api/item-families/[id]` | `manageItems` or authorized seller. Require a scoped warehouse for availability. | Ordered members by label then item ID. For each active member include selected default sale mapping, price, currency, available base quantity, selectable state and permitted warnings. |
| POST `/api/item-families/scan` | `createSales` with scan text, quantity, warehouse and sale context reference. | `choice` and member projections for a family, `selected` and exact item/unit for member or unit barcode. A retained item barcode selects its base mapping unless deliberately reassigned with permission and audit under 018 FR-071. Unit codes select their bound mapping. Only ordinary selection, including a confirmed family choice without an explicit unit, uses the sale default. No mutation. Preserve existing plain item and weighed PLU scans. |
| POST and GET `/api/sales-channels` | Company-wide `publishPriceLists` creates a named channel. Authorized list editors can read available names and IDs. | 201 on create, 200 on scoped read. Duplicate normalized name gives 409 `CHANNEL_DUPLICATE`. |
| PUT `/api/pos-profiles/[id]/channel` | Profile administration and `publishPriceLists`. Send `channelId` or explicit null to detach. | Updated binding and audit event. Generic profile writes cannot assign it. |
| POST `/api/price-lists` | `manageItems`. Send nullable `branchId`, `channelId`, `orderType`, `expectedActiveId`, `expectedGeneration` and nonempty `rows` of `itemId`, `itemUnitId`, `amount`. Currency is server-derived. | 201 immutable draft, normalized rows and current predecessor, generation and mapping evidence. Draft permissions never activate prices. |
| GET `/api/price-lists` and GET `/api/price-lists/[id]` | `manageItems` or `publishPriceLists` in scope. Filter by dimensions and state. Use existing pagination. | Scoped revisions, detail rows, current generation even for an empty exact scope, mapping validity and event history. Publisher sees warning and affected rows. Show measured costs only with independent cost access. |
| POST `/api/price-lists/[id]/publish` | `publishPriceLists`. Send `expectedGeneration` and `expectedActiveId` (nullable) matching the draft and live scope and optional `reason`. | New generation, active revision ID, previous ID, actor, timestamp and warning summary. Retire predecessor in the same transaction. |
| POST `/api/price-lists/[id]/withdraw` | `publishPriceLists`. Send `expectedGeneration`. ID must still be active. | New generation, retired ID and event. Matching falls through immediately for new adds. |
| POST `/api/price-lists/quote` | Authorized seller or scoped editor. Send source/profile reference, warehouse, order context and product/unit/quantity selections. | Per line return item, mapping, unit display rate, exact computed line amount, currency, origin, applicable revision ID if any and eligible availability. Preview grants no price entitlement. |

**Sibling input.** Accept only required `name`, `sellingPrice` and `variantLabel`, optional `sku`, `barcode`, `categoryId`, `unit` and `trackStock` using item constraints and model decimal validation. All are scalar. Reject unknown fields at every depth before any insert, including `currentStock` even zero, opening balances, costs or valuation evidence, reservations, warehouse payloads, lots, serials and client identities. Use 400 `VALIDATION_FAILED` and roll back the whole request. Server creates a product with no gift-card or recipe association, fresh identity and empty stock.

Use the [model predicate](../data-model.md#products-and-selling-contexts) on conversion, insertion, draft, publish and both exchange legs. Reject ineligible products and conflicting changes including recipe attachment with 400 `VARIANT_PRODUCT_REQUIRED`. Lock the same item on edits from either side, including bulk and import.

Add `publishPriceLists` separately to the role registry and permission editor. Default owner and manager only, subject to existing role overrides. Never imply it from `manageItems` or profile access. Existing item price edits and imports affect general prices only. All item, unit, PLU and import writers share code collision checks. Recheck product eligibility on kind or recipe changes. Return 400 `VARIANT_PRODUCT_REQUIRED` on ineligible membership, 409 `VARIANT_ALREADY_GROUPED` on repeat conversion, 409 `VARIANT_LABEL_DUPLICATE` or `VARIANT_SKU_DUPLICATE` on conflicts and 409 `UOM_BARCODE_DUPLICATE` on code collision. Refuse legacy ambiguity with 409 `UOM_BARCODE_AMBIGUOUS`. A family alone gives 400 `VARIANT_REQUIRED` on add. Never silently switch sizes.

## Transition guards

Require the current generation and active identity on draft creation, publication and withdrawal under the [plan lock matrix](../plan.md#locking-and-failure-boundaries). The withdrawal path ID supplies the identity. Reject stale comparisons with 409 `PRICE_REVISION_STALE` before row checks. Increment on publish or withdrawal only. Empty after withdrawal is a later generation than empty before publication.

**Finding 12 — Owner-approved (Walid), 2026-12-26 — Option 1.** Compare the full mapping evidence at publish, rejecting drift with 409 `PRICE_MAPPING_STALE`. On edit advance the mapping revision under the common locks. Show invalidated rows to editors. Ignore them for new selections, continue ranking eligible rows and use Q5 fallback on the current mapping. Reject an inactive or disallowed selection before fallback. Enforce the current increment. Reverting an edit cannot restore approval. Require a new draft, comparison and publication. Preserve original mapping and price for already accepted lines including verified offline snapshots. An edit race can yield only a complete earlier decision or a revalidated later one.

## Deterministic selection

Resolve branch from the authoritative sale sources (shift, order, hold and warehouse must agree). Use the originating authorized profile's channel and actual order type validated by existing policy. Persisted sources retain their context. Validate new selections against authorized branch/profile and order types. A mismatched channel assertion returns 409 `PRICE_CONTEXT_MISMATCH`. Keep inherited branch and order errors. Never infer a platform from `delivery`.

Discard drafts, retired rows, other tenants, other products and nonmatching dimensions. A null list dimension matches any value. A missing sale dimension only matches null. Among rows for a single requested mapping use the first existing match below. C means channel, B branch and O order type.

| Priority | Required exact dimensions |
| --- | --- |
| 1 | C + B + O |
| 2 | C + B |
| 3 | C + O |
| 4 | B + O |
| 5 | C |
| 6 | B |
| 7 | O |
| 8 | All wildcards |

For an alternative unit, try the entire ranking on that unit, then the general explicit unit price, then the entire ranking on its base mapping, then the general base selling price. Multiply a base result by the exact 018 factor. For a base sale use just its ranked rows and general base price. Missing rows fall through. Zero wins. A unit row for another member never qualifies. Recheck active mappings. Preserve 400 `UOM_UNIT_INACTIVE`, `UOM_ITEM_MISMATCH` and `UOM_CONTEXT_NOT_ALLOWED`. Duplicate input row gives 400 `PRICE_ROW_DUPLICATE` and invalid price gives 400 `PRICE_AMOUNT_INVALID`. Concurrent or outdated transitions give 409 `PRICE_REVISION_STALE`.

## Below-cost sale

For each row and each applicable selling warehouse, simulate one selling unit (if off increment, the smallest legal increment multiple at least one) using the approved exact factor. Use the existing server tax engine and effective product tax settings for each applicable selling context. Strip included tax, omit added tax and non-merchandise charges, and compare net merchandise against cost in the same currency for exactly that quantity. No hypothetical discounts. Use exact ratios and the sale engine's component rounding, never rounded display rates. Record a missing tax basis as unknown.

Under the stock locks simulate the next 028 FIFO draw without consuming it, in financial priority and posting order, splitting the final layer at the required base quantity with 028 residual allocation. Ignore physical FEFO for cost. Cover only the uncovered tail with an independently documented current unit cost (source ID, quantity basis, currency and timestamp). An explicit free receipt or evidenced zero is known. A default `items.costPrice` of zero proves nothing. Without full evidence mark the comparison unknown and disclose the uncovered quantity. A proven loss in any warehouse requires a reason even if another warehouse is unknown. Unknown alone warns without requiring clearance. Missing mandatory issue evidence remains a ledger error.

Return 409 `PRICE_REASON_REQUIRED` with affected rows until a trimmed reason is supplied for all known losses. Save the comparison inputs and one reason for the flagged rows of the revision. Suppress measured costs without independent cost access.

At sale compare net merchandise revenue excluding tax with actual assigned effective FIFO cost for that same quantity, after applicable merchandise discounts and authorized overrides. Recompute the net shortfall on corrections, retaining prior events and marking a resolved loss in history. Link the publisher reason when available. For a new loss, record the observed cause (cost changed, cost became known or authorized discount with its existing reason), identify the original publication and surface the event to scoped managers in list history. Apply the same comparison to late effective cost adjustments, deduplicated by sale line and adjustment identity. Do not rewrite the invoice or require a second checkout approval. No cost data in seller quotes, general scan results or offline menus.
