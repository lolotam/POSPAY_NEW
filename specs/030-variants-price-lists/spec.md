# Feature Specification: Item variants and branch/channel price lists

**Feature Branch**: `inv/6.7-variants-spec`

**Created**: 2026-12-19

**Status**: Owner-Decided (2026-12-26: C12 and C14 Option 1); final `/speckit-analyze` confirmation required before implementation.

**Input**: `F:/Dev/Temp/pospay-handoffs/owner-questions/inventory-pack.md`, section 6.7, and the owner's answers of 2026-12-19.

A merchant can group products while keeping every stocked identity intact. A cashier can tell which product will leave the warehouse and why each line has its price. Publication changes future additions. An exchange keeps two auditable commercial events.

## Clarifications

### Session 2026-12-19 — owner (card)

All eight answers select option 1 (recommended). The examples below are acceptance fixtures.

| Question | Decision | Observable result |
| --- | --- | --- |
| Q1 — Which items? | Product variants have independent SKU, barcode, stock and cost. Keep distinct services with their existing duration, booking and commission. Exclude recipe-specific sizes. | Sell one large shampoo at 4.500 KWD from 6. Keep 5 large and all 10 small at 2.500 KWD. |
| Q2 — Existing stock? | Leave existing items alone until explicit conversion. The existing identity becomes the first member with its entire balance and history. | M retains 30 pieces worth 60.000 KWD. L starts at 0. |
| Q3 — Scanning? | A member code selects it directly. A general code always opens a choice with price and availability under existing stock policy. | Show M 3 at 5.000 KWD and unavailable L 0 at 6.000 KWD even with only M available. |
| Q4 — Competing scopes? | Most matching dimensions first. Break ties by channel, then branch, then order type. | Channel 3.500 KWD beats branch 3.000 KWD and delivery 3.250 KWD. Two cost 7.000 KWD and consume 2. |
| Q5 — Missing prices? | Exact member and selling unit on a matching list, then explicit general selling-unit price, then applicable base price times conversion factor. | General carton 7.800 KWD beats deriving 24 bottles at branch 0.400 KWD. Consume 24. |
| Q6 — Open orders and reservations? | Save the price when adding a line. Apply changes to new lines and show the difference. Preserve recorded and verified offline prices. | Two at 2.500 KWD plus one at 3.000 KWD total 8.000 KWD and consume 3. |
| Q7 — Publication and loss? | Require a separate publishing permission. Warn the manager about below-cost selling and record the reason for clearance. | Four at 1.500 KWD yield 6.000 KWD against cost 8.000 KWD. |
| Q8 — Exchange? | Return at the original price and cost, sell at today's applicable price, collect or refund the difference. Account for tax and commission on each leg. | Return M at 5.000 KWD and sell L at 6.500 KWD. Collect 1.500 KWD, M gains 1 and L loses 1. |

### Session 2026-12-26 — Owner Approval (Findings C12 & C14)

- **C12 — Option 1:** Allow a unit or factor edit, automatically invalidate affected published price-list rows, and apply Q5 pricing to new sales until republication. Preserve accepted invoices and offline snapshots.
- **C14 — Option 1:** Correct via a subsequent return or exchange on the replacement item. No atomic paired reversal; the original return stays closed.

## Interim decisions — 2026-12-19

Historical 2026-12-19 provisional rows below are now settled by Walid's 2026-12-26 approvals (Option 1 for C12 and C14); confirm cross-artifact consistency with a final `/speckit-analyze` pass before implementation under Constitution VII.

| Finding | Status | Recommended rule |
| --- | --- | --- |
| 12 | Owner-approved (Walid), 2026-12-26 — Option 1 | Allow a unit or factor edit, automatically invalidate affected published price-list rows, and apply Q5 pricing to new sales until republication. Preserve accepted invoices and offline snapshots. |
| 14 | Owner-approved (Walid), 2026-12-26 — Option 1 | Correct via a subsequent return or exchange on the replacement item. No atomic paired reversal; the original return stays closed. |

## User Scenarios & Testing *(mandatory)*

Each AC is independently reset. Quantities are base pieces at the selling warehouse unless specified. Assume active products, authorized actors, adequate tender, an open shift, KWD, no discounts, tax, fees or reservations unless given. Success has no error code. For mixed offline batches apply these guarantees per action. Failures return the exact status and stable `code` shown and commit zero stock, money, reservation, price or other business changes. Reads and previews post nothing. UI cases assert the indicated backing response too.

### User Story 1 - Group existing goods safely (Priority: P1)

As a stock manager I can add sizes without reallocating a single old receipt. **Why this priority** — all other workflows depend on the correct identity. **Independent Test** — convert a stocked item, inspect both cards and try a service.

- **AC-US1.1** Given 30 pieces worth 60.000 KWD, When I convert the original to M and add L, Then HTTP 201 shows M 30 worth 60.000 KWD and L 0 worth 0.000 KWD.
- **AC-US1.2** Given a 12.000 KWD service with 0 stock, When I request a size, Then HTTP 400 `VARIANT_PRODUCT_REQUIRED` leaves the service and 0 stock intact.

### User Story 2 - Publish scoped prices (Priority: P1)

As a manager I can publish a channel price and account for a planned loss. **Why this priority** — publication controls the price offered across branches. **Independent Test** — use two roles against the same draft.

- **AC-US2.1** Given 4 pieces costing 2.000 KWD each, When a publisher acknowledges the warning with reason “clearance” and publishes 1.500 KWD, Then HTTP 200 records the reason and leaves 4 pieces.
- **AC-US2.2** Given 4 pieces at 2.500 KWD, When a stock manager with only `manageItems` publishes 1.500 KWD, Then HTTP 403 `FORBIDDEN` leaves 4 at 2.500 KWD.

### User Story 3 - Select and sell the right unit (Priority: P1)

As a cashier I can scan a family, confirm a size and charge its applicable price. **Why this priority** — a wrong selection affects both revenue and stock. **Independent Test** — seed two members and one active list, scan both code types and settle.

- **AC-US3.1** Given M 3 at 5.000 KWD and L 0 at 6.000 KWD, When I scan the general code, Then HTTP 200 shows both prices and counts, disables L under ordinary policy and adds 0 lines.
- **AC-US3.2** Given M 3 and L 0, When I submit one L at 6.000 KWD without negative authority, Then HTTP 400 `INSUFFICIENT_STOCK` leaves M 3 and L 0.

### User Story 4 - Preserve a customer's price (Priority: P1)

As a cashier I can resume an order, see what changed and keep the old line. **Why this priority** — publication must never rewrite a customer commitment. **Independent Test** — reopen a held basket after publication, add once and settle.

- **AC-US4.1** Given 10 pieces and two held at 2.500 KWD, When the price becomes 3.000 KWD and I add one and pay, Then HTTP 200 shows two separate lines, a 0.500 KWD unit difference, an 8.000 KWD total and 7 left.
- **AC-US4.2** Given 10 pieces, 2 saved at 2.500 KWD and 1 at 3.000 KWD, When I submit 9.000 KWD for these unit-aware lines, Then HTTP 400 `UOM_TOTAL_MISMATCH` leaves 10 and an unpaid basket.

### User Story 5 - Exchange without losing the original sale (Priority: P2)

As a returns manager I can swap sizes and settle the difference once. **Why this priority** — depends on correct sale and return pricing. **Independent Test** — seed a paid sale, change both prices and exchange against its original line.

- **AC-US5.1** Given M 3 and L 6 and one eligible M sold at 5.000 KWD, When I exchange it for L at 6.500 KWD, Then HTTP 200 records both documents, collects 1.500 KWD and leaves M 4 and L 5.
- **AC-US5.2** Given M 3 and L 0 with the same 5.000 KWD entitlement, When replacement stock is unavailable, Then HTTP 400 `INSUFFICIENT_STOCK` leaves M 3, L 0 and the entire 5.000 KWD entitlement unused.

### Edge Cases

- Preserve the old barcode as a direct scan on conversion. The general code is distinct. Even an equal price or a single available member never licenses substitution.
- An omitted price is different from an explicit zero. A missing carton row cannot inherit a different member's carton. A retired list remains evidence for existing lines.
- A changed quantity can consume a saved quantity only once. Cancelled quantities do not become discounted capacity for later additions.
- Reservations reduce availability once. Expired lots cannot be made eligible by a price or negative-stock permission. Returns follow original allocation and disposition.

## Requirements *(mandatory)*

### Functional Requirements

#### Catalogue and isolation (US1)

- **FR-001** — Require product kind, no gift-card flag and no recipe output link for membership, scoped prices and exchange goods. Ingredient use alone is eligible. Preserve separate service, gift-card and recipe workflows.
  - **AC-FR-001.1** Given a recipe-specific pizza size at 4.000 KWD with dough 250 g or a booked service at 12.000 KWD with 0 pieces, When conversion is attempted, Then HTTP 400 `VARIANT_PRODUCT_REQUIRED` preserves 250 g, 0 pieces, duration and commission.
  - **AC-FR-001.2** Given a product gift card or recipe output at 4.000 KWD, When grouping, pricing or selecting either exchange leg, Then HTTP 400 `VARIANT_PRODUCT_REQUIRED` leaves all balances unchanged. An ingredient-only product with 3 pieces converts with HTTP 201. Attaching a recipe as its output, enabling gift-card status or changing kind then fails with HTTP 400 `VARIANT_PRODUCT_REQUIRED` and 3 remain.
- **FR-002** — Conversion must be explicit and atomic. Retain the original item, codes, units, reservations, lots, serials, cost layers, movement history and return links. Start each new sibling empty.
  - **AC-FR-002.1** Given 30 worth 60.000 KWD with 3 reserved, When I read after upgrade and then convert, Then HTTP 200 initially shows no family and HTTP 201 retains the same M ID, 30 on hand, 27 available, 60.000 KWD and zero new movements. L has 0.
  - **AC-FR-002.2** Given M 30 worth 60.000 KWD already grouped, When a second conversion races or repeats, Then HTTP 409 `VARIANT_ALREADY_GROUPED` leaves one family and 30 pieces.
  - **AC-FR-002.3** Given M 30 worth 60.000 KWD, When a sibling supplies `currentStock` of 1 or 0, nested stock, reservation, valuation, lot or serial data, Then HTTP 400 `VALIDATION_FAILED` leaves no new family, label, code claim, sibling or movement. Repeat on member insertion with the existing family unchanged.
- **FR-003** — Give members distinct labels within a family, independent item identities and independently editable SKU, barcode, price and cost. Enforce tenant code uniqueness across all writers.
  - **AC-FR-003.1** Given small 10 at 2.500 KWD costing 1.000 KWD and large 6 at 4.500 KWD costing 2.000 KWD, When one large sells, Then HTTP 200 records 4.500 KWD and 2.000 KWD COGS, leaves large 5 and small 10 and preserves both SKUs.
  - **AC-FR-003.2** Given M 3 at 5.000 KWD, When a new L duplicates M's SKU or label, Then HTTP 409 `VARIANT_SKU_DUPLICATE` or HTTP 409 `VARIANT_LABEL_DUPLICATE` respectively leaves only M 3.
  - **AC-FR-003.3** Given M 3 at 5.000 KWD, When a general or member barcode collides with a PLU, item, unit or family code in either write direction, Then HTTP 409 `UOM_BARCODE_DUPLICATE` leaves M 3 and no partial change.
- **FR-004** — Authorize every read, mutation, replay and export in tenant, company, business and branch scope before revealing any row or cost.
  - **AC-FR-004.1** Given tenant A has 3 at 5.000 KWD and B has 8 at 6.000 KWD, When A uses B's existing item ID for family conversion or B's list ID for detail, Then HTTP 404 `ITEM_NOT_FOUND` or HTTP 404 `ROW_NOT_FOUND` respectively reveals no B data and leaves 3 and 8.
  - **AC-FR-004.2** Given 3 at 5.000 KWD, When an unauthenticated user reads or a scoped publisher targets an excluded branch, Then HTTP 401 `UNAUTHORIZED` or HTTP 403 `BRANCH_OUT_OF_SCOPE` respectively leaves 3.
  - **AC-FR-004.3** Given a branch-only manager with `manageItems` and 3 M, When creating, converting, adding a sibling or changing shared labels or codes directly or via import, Then HTTP 403 `COMPANY_SCOPE_REQUIRED` leaves M 3 and all shared identities unchanged.
  - **AC-FR-004.4** Given 3 visible pieces, When using a foreign tenant reference and separately a same-tenant excluded branch reference, Then each structured quote, unit command, return and exchange preview or post returns HTTP 400 `UOM_REFERENCE_INVALID`. An invisible code in a valid warehouse gives HTTP 404 `UOM_BARCODE_NOT_FOUND`. Without inherited unit permission expect HTTP 403 `UOM_PERMISSION_DENIED` first. Verify every row of the catalogue precedence table and no disclosure or posting.

#### Publication (US2)

- **FR-005** — Allow catalog managers to save draft lists for exact product and unit pairs. Only a fresh `publishPriceLists` grant can activate, replace or withdraw a list. Keep an immutable actor, time, scope, revision and change history.
  - **AC-FR-005.1** Given 10 at 3.000 KWD, When a draft at 3.500 KWD is created, published and withdrawn, Then HTTP 201, HTTP 200 and HTTP 200 respectively leave 10 and expose 3.000, 3.500 and 3.000 KWD in order with two publication events.
  - **AC-FR-005.2** Given 10 at 3.000 KWD, When a publisher loses the grant before activation or tries a company-wide scope without company access, Then HTTP 403 `FORBIDDEN` or HTTP 403 `COMPANY_SCOPE_REQUIRED` respectively leaves 10.
- **FR-006** — Publish a complete revision atomically per exact scope. Reject duplicate rows, invalid amounts and stale transitions by scope generation. Bind each row to its approved mapping revision under approved rule C12.
  - **AC-FR-006.1** Given 10 at 3.000 KWD, When a draft repeats a member/unit pair or submits negative −0.001 KWD, Then HTTP 400 `PRICE_ROW_DUPLICATE` or HTTP 400 `PRICE_AMOUNT_INVALID` respectively leaves 10 at 3.000 KWD.
  - **AC-FR-006.2** Given 10 at 3.000 KWD, When two publishers replace the same revision with 3.400 and 3.600 KWD, Then one HTTP 200 and one HTTP 409 `PRICE_REVISION_STALE` leave exactly one complete winning revision and 10 pieces.
  - **AC-FR-006.3** Given draft A at empty generation 0, When B publishes at 1 and withdraws at 2, Then publishing A or retrying B's stale withdrawal returns HTTP 409 `PRICE_REVISION_STALE`. With 10 pieces the general price remains 3.000 KWD and generation stays 2.
  - **AC-FR-006.4** Given 48 bottles and a saved carton of 24 at 7.200 KWD, When factor becomes 20, Then HTTP 200 fulfillment still consumes 24 for 7.200 KWD. A new carton with only base 0.400 KWD now quotes 8.000 KWD until republication. A stale draft gets HTTP 409 `PRICE_MAPPING_STALE`. Repeat with increment change, sale disabled (HTTP 400 `UOM_CONTEXT_NOT_ALLOWED`), deactivation (HTTP 400 `UOM_UNIT_INACTIVE`) and reactivation without reviving old rows. Race each edit against publication and checkout under rule 12.
- **FR-007** — Compare tax-exclusive merchandise revenue with proven cost for the same exact quantity at publication and sale. Warn the manager and require a recorded clearance reason for known losses at publication. Retain the reason with sales and surface newly detected losses to managers without blocking checkout.
  - **AC-FR-007.1** Given 4 costing 2.000 KWD each, When a publisher submits 1.500 KWD with a blank reason, Then HTTP 409 `PRICE_REASON_REQUIRED` returns a warning, leaves 4 and keeps the old list.
  - **AC-FR-007.2** Given 4 costing 2.000 KWD each, When an authorized clearance at 1.500 KWD sells all 4, Then HTTP 200 leaves 0, records 6.000 KWD revenue and 8.000 KWD cost, and links “clearance” to the manager warning without exposing cost to the cashier.
  - **AC-FR-007.3** Given 2 pieces and a 1.500 KWD price published above known cost, When the next issue costs 2.000 KWD, Then HTTP 200 sells 1, leaves 1 and records “cost changed since publication” for manager review with a 0.500 KWD shortfall.
  - **AC-FR-007.4** Given an inclusive 2.100 KWD price containing 0.100 KWD tax and cost 2.050 KWD, When publishing without a reason, Then HTTP 409 `PRICE_REASON_REQUIRED` flags a 0.050 KWD loss. With proven free supply or only an unverified default zero, HTTP 200 records known zero or unknown respectively.
  - **AC-FR-007.5** Given a 2-piece pack at 3.000 KWD and just one layer at 1.000 KWD, When publishing with no documented fallback, Then HTTP 200 records incomplete coverage as unknown. With proven fallback 2.500 KWD for the missing piece expect HTTP 409 `PRICE_REASON_REQUIRED`. Independently sell against two full pieces costing 2.000 KWD total and adjust total cost to 3.500 KWD twice with the same correction ID. Expect one 0.500 KWD loss event and no invoice change.

#### Selection, pricing and stock (US3)

- **FR-008** — A member or unit code must select that exact member and its applicable unit. Family lookups require a confirmed member and show price and eligible availability for each.
  - **AC-FR-008.1** Given M 3 at 5.000 KWD and L 0 at 6.000 KWD, When I scan M's retained code, Then HTTP 200 selects M at 5.000 KWD directly and leaves M 3 and L 0.
  - **AC-FR-008.2** Given M 3 at 5.000 KWD, When I submit a family without a selection, Then HTTP 400 `VARIANT_REQUIRED` leaves 3 and charges 0.000 KWD.
  - **AC-FR-008.3** Given M 48, piece 0.400 KWD and default carton of 24 at 7.800 KWD, When scanning the retained item code and selling, Then HTTP 200 charges 0.400 KWD and leaves 47. On reset a separate carton code or ordinary product selection charges 7.800 KWD and leaves 24. Verify explicit audited reassignment independently.
- **FR-009** — Match published exact item/unit rows against trusted sales context. Rank by number of matching non-wildcard dimensions, then channel presence, branch presence and order-type presence in that order.
  - **AC-FR-009.1** Given 10 and branch 3.000 KWD, channel 3.500 KWD and delivery 3.250 KWD, When I sell 2 in all three contexts, Then HTTP 200 charges 7.000 KWD and leaves 8.
  - **AC-FR-009.2** Given 10 and channel 3.500 KWD, When I quote after adding branch plus delivery 3.100 KWD, then channel plus delivery 3.200 KWD, then channel plus branch 3.400 KWD, then all three at 3.600 KWD, Then HTTP 200 picks 3.100 KWD over the singleton, 3.200 KWD over 3.100 KWD, 3.400 KWD over both pairs and a triple at 3.600 KWD over all, leaving 10.
  - **AC-FR-009.3** Given 10 with branch 3.000 KWD and delivery 3.250 KWD but no matching channel, When I quote and then claim another profile's channel at 1.000 KWD, Then HTTP 200 quotes 3.000 KWD and HTTP 409 `PRICE_CONTEXT_MISMATCH` rejects the claim with 10 left.
  - **AC-FR-009.4** Given 10 at channel A 3.000 KWD or B 4.000 KWD, When rebinding the profile races fresh checkout, Then HTTP 200 commits one coherent channel and amount for 1 and leaves 9, or HTTP 409 `PRICE_CONTEXT_MISMATCH` rejects a stale channel assertion leaving 10. A previously held A line stays at 3.000 KWD.
- **FR-010** — Resolve the selected member's exact selling unit across all matching lists first. Next use its explicit general unit price, then its applicable base price times factor. Preserve zero, unit increments and physical precision.
  - **AC-FR-010.1** Given 48 bottles, a 24-pack generally at 7.800 KWD and branch bottle at 0.400 KWD, When a pack sells without a pack row, Then HTTP 200 charges 7.800 KWD and leaves 24.
  - **AC-FR-010.2** Given 48 bottles and the same prices, When a matching pack row at 7.200 KWD exists or all explicit pack prices are absent, Then HTTP 200 charges 7.200 KWD or 9.600 KWD respectively and leaves 24 in either run.
  - **AC-FR-010.3** Given M 10 and L 10 at 3.000 KWD with a published M zero, When I sell one M then quote L, Then HTTP 200 charges 0.000 KWD, quotes L 3.000 KWD and leaves M 9 and L 10.
  - **AC-FR-010.4** Given M 10 at 3.000 KWD, When I use L's mapping or demand an otherwise valid final 0.0005 base pieces, Then HTTP 400 `UOM_ITEM_MISMATCH` or HTTP 400 `UOM_QTY_NOT_REPRESENTABLE` respectively leaves 10.
  - **AC-FR-010.5** Given M 48 bottles with a channel base price of 0.400 KWD, branch carton price of 7.200 KWD and general carton price of 7.800 KWD, When the cashier scans the 24-pack unit code and sells it in that channel and branch, Then HTTP 200 selects M and the carton, charges 7.200 KWD and leaves 24 bottles.
- **FR-011** — Enforce aggregate availability and reservation ownership by member. Keep existing negative authority, physical FEFO and independent warehouse FIFO cost.
  - **AC-FR-011.1** Given M 3 with 1 reserved for another and L 6 at 5.000 KWD each, When two lines demand 3 M, Then HTTP 400 `INSUFFICIENT_STOCK` leaves M 3 and L 6. With applicable authority a separate sale of 4 unreserved L plus 3 more L with a valid provisional cost returns HTTP 200 for 35.000 KWD and leaves L −1.
  - **AC-FR-011.2** Given M 2 with first receipt costing 1.000 KWD expiring later and second costing 2.000 KWD expiring today and L 6, When one M sells at 5.000 KWD today, Then HTTP 200 picks the second lot, posts 1.000 KWD FIFO cost and leaves M 1 and L 6.
  - **AC-FR-011.3** Given M 1 expired yesterday at 5.000 KWD and L 6, When the expired batch is selected, Then HTTP 409 `BATCH_EXPIRED` leaves M 1 and L 6.
- **FR-012** — Preserve movement valuation, waste and monetary settlement classifications. Price operations must never generate physical or accounting entries.
  - **AC-FR-012.1** Given M 0 and L 6, When receiving 24 M for 10.000 KWD then wasting all 24 as ordinary waste, Then HTTP 200 on each operation leaves M 0 and L 6, debits 5500 by 10.000 KWD and posts one receipt credit and one issue debit of 0.008 KWD each to 5910.
  - **AC-FR-012.2** Given M 0 and L 6 with required 5910 unavailable, When receiving 24 M for 10.000 KWD, Then HTTP 409 `STOCK_ROUNDING_ACCOUNT_UNAVAILABLE` leaves M 0 and L 6 with no partial layer.

#### Price evidence and checkout (US4)

- **FR-013** — Freeze the accepted price and quantity on each addition to carts, holds, orders and reservations. Show old and new prices. Treat increases as new additions and reductions as releases. Conserve each accepted monetary component across partial invoices, releases and reversals. Persist command results beyond HTTP cache cleanup.
  - **AC-FR-013.1** Given 10 with 2 reserved at 2.500 KWD, When I resume after publication at 3.000 KWD, reduce to 1, add 1 and invoice, Then HTTP 200 charges 5.500 KWD, shows the 0.500 KWD difference, leaves 8 and releases all owned reservations.
  - **AC-FR-013.2** Given 10 at 2.500 KWD, When an add races publication at 3.000 KWD, Then HTTP 200 saves one complete old or new revision with its corresponding amount and leaves 10. A later add after commit uses 3.000 KWD.
  - **AC-FR-013.3** Given 2.000 kg and one accepted 1.000 kg order at 1.001 KWD, When invoicing two halves, Then HTTP 200 invoices allocate 0.501 and 0.500 KWD and leave 1.000 kg. Void the first eligible unpaid invoice and reissue it for 0.501 KWD without changing the second. Separately cancel the unused half after one invoice and retire 0.500 KWD permanently, leaving 1.500 kg. Repeat with discounts, tax, commission and nonconsecutive reversals.
  - **AC-FR-013.4** Given an initial cart creation, further add, reduction and hold transfer, When replaying each key after seven-day cache cleanup and cancellation, Then authorized retries return the original 201 or 200 with the same IDs and no restored capacity. Changed content returns HTTP 422 `IDEMPOTENCY_CONFLICT`, pending HTTP 503 `REQUEST_IN_PROGRESS`, revoked grant HTTP 403 `FORBIDDEN` with no cached data.
  - **AC-FR-013.5** Given the real POS page and 10 pieces, When adding 2 at 2.500 KWD, holding, restoring after publication and increasing by 1 at 3.000 KWD, Then HTTP 200 checkout sends two distinct accepted IDs, totals 8.000 KWD and leaves 7. Repeat with equal rates, family choice, scans, weights and modifiers, checking each submitted identity, reduction and amount.
- **FR-014** — Recompute line amounts and totals from trusted evidence in company minor units, half-up per line. Refuse forged, reused or transplanted evidence and stale client totals.
  - **AC-FR-014.1** Given 2.000 kg priced at 1.001 KWD per kg, When I sell two separate 0.500 kg lines, Then HTTP 200 charges 0.501 KWD each and 1.002 KWD total, leaving 1.000 kg.
  - **AC-FR-014.2** Given 10 and a saved 2.500 KWD line, When another cart claims it or the client changes its price to 1.000 KWD, Then HTTP 409 `PRICE_EVIDENCE_INVALID` leaves 10.
  - **AC-FR-014.3** Given 10 at scoped 3.000 KWD and general 4.000 KWD with `allowRateChange` off, When a fresh direct sale forces 2.500 KWD even with wrong totals, Then HTTP 403 `RATE_CHANGE_NOT_ALLOWED` leaves 10. The scoped 3.000 KWD succeeds with HTTP 200 and leaves 9.
  - **AC-FR-014.4** Given the same prices with `allowRateChange` on, When explicitly overriding to 2.500 KWD, Then HTTP 200 records baseline, actor and override and leaves 9. With either setting a valid rate and wrong total give HTTP 400 `TOTAL_MISMATCH` (legacy) or `UOM_TOTAL_MISMATCH` (unit-aware), and forged saved terms give HTTP 409 `PRICE_EVIDENCE_INVALID`.
  - **AC-FR-014.5** Given scoped 3.000 KWD per kg, When selling 0.500 kg or independently one unit plus a verified 0.200 KWD modifier, Then HTTP 200 charges 1.500 or 3.200 KWD with either setting. Repeat at requested 2.500 KWD, expecting HTTP 403 `RATE_CHANGE_NOT_ALLOWED` when off and HTTP 200 at 1.250 or 2.700 KWD when authorized. Repeat through restaurant billing.
- **FR-015** — Preserve verified offline ring-time prices, audit differences and reject unverifiable evidence using existing ordered sync and replay.
  - **AC-FR-015.1** Given 10 and one verified offline M at 2.500 KWD, When the list reaches 3.000 KWD before sync and the device retries, Then HTTP 200 twice records one 2.500 KWD sale and one difference, leaving 9.
  - **AC-FR-015.2** Given 10 and unverified offline price 1.000 KWD, When sync cannot prove the price, Then HTTP 409 `PRICE_UNPROVEN` preserves 10 and blocks dependent actions.
  - **AC-FR-015.3** Given an offline picker with scoped 2.500 KWD, general 3.000 KWD and stock 10, When syncing a proven sale of 1, an unproven sale and its dependent, Then the real client consumes HTTP 409 ordered results, acknowledges only the first at 2.500 KWD, leaves 9 and blocks the dependent. Restart and retry without resending the success. Repeat alongside unit and batch conflicts.
- **FR-016** — Keep goods separate from service charge. Preserve accepted split, tax, discount, commission, booking and receipt semantics through reprint and return.
  - **AC-FR-016.1** Given 10 and two eligible dine-in goods at 5.000 KWD with accepted 10% service, When both settle and the receipt is reprinted after repricing, Then HTTP 200 shows goods 10.000 KWD and service 1.000 KWD once, 11.000 KWD total, 8 left and no service stock effect.

#### Returns and exchange (US5)

- **FR-017** — Cap refunds at the original line's remaining entitlement in base quantities. Restore original cost to the FIFO front and original lot on eligible restock. Apply existing waste disposition separately.
  - **AC-FR-017.1** Given M 0 after a 24-pack sold for 7.800 KWD costing 6.000 KWD, When 3 bottles return after repricing to 0.400 KWD, Then HTTP 200 refunds 0.975 KWD, restores 0.750 KWD and 3 M to the original lot, leaving 21 returnable.
  - **AC-FR-017.2** Given M 3 and 21 remaining from that sale, When 22 are claimed, Then HTTP 400 `RETURN_ITEM_OVER_QUANTITY` preserves M 3 and 6.825 KWD refundable.
  - **AC-FR-017.3** Given M 3 at later cost 2.000 KWD, When one original M costing 1.000 KWD is restocked then one sells at 5.000 KWD, Then HTTP 200 restores then consumes 1.000 KWD first and leaves 3. In a separate waste return HTTP 200 leaves 3 and measures 1.000 KWD loss. With original cost posted and ordinary return posting enabled, debit Inventory and credit COGS 1.000 KWD, then debit 5500 and credit Inventory 1.000 KWD. With either suppressed, require no 5500 configuration and zero ordinary cost legs. Both runs have zero 5910 here.
  - **AC-FR-017.4** Given 24 sold for an original cost of 10.000 KWD with movement valuation 10.008 KWD, When all return as waste, Then HTTP 200 leaves stock unchanged, measures 10.000 KWD and credits then debits 5910 by 0.008 KWD each even with ordinary posting suppressed and no adjustment account. Missing required 5910 returns HTTP 409 `STOCK_ROUNDING_ACCOUNT_UNAVAILABLE` without either leg.
- **FR-018** — Atomically link the original-price return to a fresh sale priced at exchange commit. Preserve tax and commission on each leg and settle only the signed difference. Protect both documents under approved rule C14.
  - **AC-FR-018.1** Given M 3 originally sold at 6.500 KWD now 7.000 KWD and L 6 now 5.000 KWD, When I exchange one, Then HTTP 200 refunds 1.500 KWD, leaves M 4 and L 5 and reverses the original commission while computing the replacement commission independently.
  - **AC-FR-018.2** Given M 3 sold for 5.000 KWD plus 0.250 KWD tax and L 6 now 5.000 KWD plus 0.250 KWD tax, When exchanged at 10% commission on net goods, Then HTTP 200 settles 0.000 KWD with no drawer movement, reverses and records 0.250 KWD tax and 0.500 KWD commission each way, leaving M 4 and L 5.
  - **AC-FR-018.3** Given M 3 and L 6 with an exchange preview for a 5.000 KWD return and 6.500 KWD replacement, When L rises to 7.000 KWD before commit and I submit the old 1.500 KWD difference, Then HTTP 400 `UOM_TOTAL_MISMATCH` preserves M 3, L 6 and the full refund right.
  - **AC-FR-018.4** Given a committed swap leaving M 4 and L 5, When voiding the return, replacement or original respectively, Then HTTP 400 `RETURN_CANNOT_BE_VOIDED`, HTTP 409 `EXCHANGE_VOID_FORBIDDEN` or HTTP 409 `SALE_HAS_ACTIVE_RETURN` preserves stock, settlement and FIFO evidence. Return L once by ordinary return at its saved 6.500 KWD and historical cost, leaving L 6. A subsequent replacement void gets HTTP 409 `SALE_HAS_ACTIVE_RETURN`. Replaying either successful command changes nothing.
  - **AC-FR-018.5** Given M and L in two warehouses, When opposite exchanges each restock 1 in one and issue 1 in the other while prices publish, Then both HTTP 200 commits at unchanged payable amounts conserve quantities and rights with one INV and RTN each. On a stale payable expect HTTP 400 `UOM_TOTAL_MISMATCH` and no partial effect. Verify the lock sequence in both orders.
- **FR-019** — Enforce authorized tenders, open cash shifts, refund ceilings and idempotent posting. Post each cash difference once to the drawer and at most once to GL, exactly once with auto-post enabled.
  - **AC-FR-019.1** Given M 3 and L 6, When the same exchange collecting 1.500 KWD cash is sent twice, Then HTTP 200 twice leaves M 4, L 5, one 1.500 KWD drawer increase and one cash GL effect with auto-post on, zero cash GL effects with it off. Changed HTTP content returns HTTP 422 `IDEMPOTENCY_CONFLICT`.
  - **AC-FR-019.2** Given M 3 and L 6, When a 1.500 KWD cash refund exceeds 1.000 KWD originally received in cash or the specified shift is closed, Then HTTP 400 `REFUND_SPLIT_OVER_CAP` or HTTP 409 `SHIFT_NOT_OPEN` respectively preserves M 3 and L 6.
  - **AC-FR-019.3** Given M 3 and L 6, When an exchange collecting 1.500 KWD lacks return authority or mandatory cost evidence fails after preparation, Then HTTP 403 `FORBIDDEN` or HTTP 409 `STOCK_LEDGER_INCONSISTENT` respectively leaves M 3 and L 6 and zero linked documents.
  - **AC-FR-019.4** Given return and replacement amounts of 5.000/6.500, 6.500/5.000 or 5.000/5.000 KWD, When settling, Then HTTP 200 applies 5.000 KWD internally, settles both documents with zero open balance and moves +1.500, −1.500 or 0.000 KWD externally. Assert each journal in the checkout matrix, balanced with auto-post on and zero ordinary journals with it off. Reconcile drawer and invoice independently.
  - **AC-FR-019.5** Given 6.000 KWD card received of which 1.000 KWD went to Customer Advances, When exchanging the 5.000 KWD sale for two units totaling 6.500 KWD with 1.500 KWD cash, Then HTTP 200 carries 5.000 KWD card and 1.500 KWD cash rights. Return one for 2.500 card and 0.750 cash, exchange the other at par and return its successor for the remaining 2.500 and 0.750 KWD. A full direct replacement return on reset exhausts both methods too. Verify no reusable ancestor right, advance untouched, HTTP 400 `REFUND_SPLIT_OVER_CAP` on excess method and HTTP 400 `RETURN_ITEM_OVER_QUANTITY` on exhausted line.
  - **AC-FR-019.6** Given a keyed exchange or inherited return, When retrying with a changed HTTP body, retrying during processing or colliding on a durable stock posting under a distinct command, Then HTTP 422 `IDEMPOTENCY_CONFLICT`, HTTP 503 `REQUEST_IN_PROGRESS` or HTTP 409 `IDEMPOTENCY_CONFLICT` respectively adds no effect. Repeat authorized exact replay after cache expiry and revoked access before replay.

#### User experience (US1–US5)

- **FR-020** — Localize all touched views, errors, receipts and warnings. Retain accessible selection, full tables, Latin digits and tenant-local dates.
  - **AC-FR-020.1** Given M 3 at 5.000 KWD, When HTTP 200 loads the editor, list, picker, cart and exchange views in Arabic RTL and English LTR at 390, 820, 1024 and 1440 px, Then 3 and 5.000 KWD remain legible, all columns remain reachable, no page scrolls horizontally and targets measure at least 44 px below 1024 px.
  - **AC-FR-020.2** Given L 0 at 6.000 KWD, When checkout reports HTTP 400 `INSUFFICIENT_STOCK`, Then both locales show the translated failure, preserve L 0 and leave focus on the affected selection.

### Key Entities

A **family** groups sellable **items**. Each member owns its **unit mappings** and warehouse positions. A **channel** identifies the selling outlet or platform. A **price list revision** owns scoped unit prices. A **line snapshot** proves the accepted terms. **Events** retain publication and loss reasons. A **scope generation** orders transitions. A **command** identifies a durable result. **Allocations** conserve line and funding entitlements. An **exchange** links two documents and their settlement.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001** — All conversion fixtures retain 100% of quantity, cost, reservations and historical links. Zero sibling stock leakage.
- **SC-002** — All eight scope combinations (including no dimensions), unit fallback cases and both tie levels resolve identically on preview and unchanged-context add.
- **SC-003** — Every resumed and verified offline fixture preserves all accepted prices. Zero duplicate drawer, stock or ledger effects on replay.
- **SC-004** — Every exchange reconciles to the original refund and new invoice to the minor unit. Zero partial exchanges across refusal cases.
- **SC-005** — Zero cross-tenant disclosures and zero page overflows across the required locale and viewport matrix.

## Assumptions

The following are design choices for this station. They are separate from the dated owner answers.

- Use the item as the sellable identity. Ungrouped products can also have price rows. A family has no balance or selling price. Conversion requires no automatic data split.
- Bind a named channel to an authorized POS profile or inherit the originating context on a stored document. A channel can cover multiple profiles. No channel means only channel-neutral matches. No new marketplace connector.
- Use one active revision per identical scope. A revision replaces the whole scope. A partial list falls through by exact row before general prices. Apply existing authorized discounts and adjustments after price resolution.
- Record known loss reasons at publication and link later losses to the actual cost evidence. Preserve current offline and historical commitments, including service bookings. No new offline exchange workflow, promotions engine, multi-currency pricing, recipe variants or automatic stock transfers.
