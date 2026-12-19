# Feature Specification: Station 6.1 — Units of measure and automatic conversion

**Feature Branch**: `inv/6.1-uom-spec`\
**Created**: 2026-12-19  
**Status**: Owner decisions Q1–Q7 recorded on 2026-12-19. Station 6.2 (spec 025) owns GL posting for Q7.\
**Station**: 6.1  
**Tier**: Heavy — money, inventory integrity and tenant isolation  
**Input**: Buy by carton, sell by piece, automatic conversion.  
**PRD gap**: “One free-text unit, no conversion.”

## Scope

An item has one base unit in which its stock is maintained. The same item can be purchased, sold or consumed in other configured units. The system converts quantities automatically while preserving the unit, quantity and price the user entered.

A supermarket buys two cartons of water at 6.000 KWD per carton. Each carton contains 24 bottles. Receiving the purchase adds 48 bottles to stock. Selling five bottles at 0.350 KWD each leaves 43 bottles and produces a sale of 1.750 KWD.

The carton and the bottle belong to the same item. They share one stock balance, one cost basis and one inventory history.

### Current state

Exploration baseline `083af2a0`. The plan records the later design review baseline. T003 verifies the integration head before implementation.

| Area | Current behaviour |
| --- | --- |
| Item catalogue | `items.unit` is a nullable `varchar(50)` defaulting to `pcs`. There is no conversion definition. |
| Inventory | `warehouse_stock.current_stock`, `reserved_stock` and `stock_movements.quantity` use `numeric(12,3)`. |
| Money | `items.cost_price` and `selling_price` use `numeric(14,3)`. |
| Purchasing | Purchase, purchase order, receipt and supplier quotation lines carry quantities without a structured unit or conversion factor. |
| Sales | Sale lines carry quantity and unit price. Checkout, stock deduction and cost calculations use the line quantity directly. |
| Deferred sales | Held sales store cart lines in JSON. Layaways and sales orders store line quantities. Reservations and fulfilment depend on those quantities. |
| Weighed sales | `items.is_weighable` exists. The POS supports a weight in kilograms and a quantity-one weighed line priced using that weight. |
| Recipes and waste | `recipe_ingredients.unit` and `waste_log.unit` are free text. Their quantities use `numeric(12,4)`. Ingredient deduction and waste costing currently consume the entered quantity without conversion. |
| Barcodes | The POS looks up `items.barcode` or `items.plu_code`. A barcode identifies an item without identifying a separate packaging unit. |

This station introduces structured units, item-specific conversions and conversion-aware document processing. Existing inventory and money workflows remain authoritative for when a transaction affects stock or accounting.

### Confirmed business decisions

The owner selected option A for Q1–Q6, option B for Q7 and all ten proposed business defaults on 2026-12-19.

- Alternative sale units may have an explicit selling price. Without an override, the selling price is the base selling price multiplied by the conversion factor.
- Compatible configured return units are permitted. Financial entitlement comes from the original transaction and its returned base quantity.
- Exact intermediate quantities are preserved and aggregated within the same applicable stock-posting operation. A final physical quantity that cannot be represented exactly at three decimal places is refused.
- Historical conversion snapshots remain authoritative after configuration changes.
- Waste logging retains its existing stock-posting behaviour.

The original decision cards and the owner's Clarifications section are retained at the end of this specification. Their unselected alternatives are historical decision context.

### Definitions

| Term | Meaning | Example |
| --- | --- | --- |
| Base unit | The unit in which an item's physical stock is maintained. | Bottle |
| Selected unit | The commercial or consumption unit chosen for a particular line. | Carton |
| Conversion factor | Exact number of base units represented by one selected unit. | 24 bottles per carton |
| Entered quantity | Quantity expressed in the selected unit. | 2 cartons |
| Base quantity | Physical quantity obtained using the applicable conversion or validated measurement. | 48 bottles |
| Quantity increment | Smallest permitted step in the selected unit. | 0.5 carton |
| Unit price | Price of one selected commercial unit, subject to the existing weighed-line convention. | 6.000 KWD per carton |
| Base-unit cost | Cost of one physical base unit. | 0.250 KWD per bottle |
| Conversion snapshot | Accepted unit identity, factor, quantities and applicable commercial information preserved with a document line. | 1 carton, factor 24, 24 bottles, 7.800 KWD |
| Available stock | Physical stock available under the existing location and reservation policies. | 30 bottles less 24 competing reserved bottles leaves 6 available |
| Minor unit | Smallest monetary unit of the applicable currency. | 0.001 KWD, one fils |
| Stock-posting operation | One atomic application of a physical inventory change within an existing workflow. | Ingredient deduction when a restaurant order settles |

## Acceptance contract

### Reference fixtures

Unless an acceptance criterion supplies its own figures, tests use the following independent fixtures. Each scenario starts from its stated initial state.

| Fixture | Configuration | Initial state |
| --- | --- | --- |
| **W — Water** | Base `pcs`, whole pieces, carton factor 24, purchase default carton, sale default piece, carton increment 1, piece price 0.350 KWD, purchase price 6.000 KWD/carton, base cost 0.250 KWD | 48 pieces, 0 reserved, 12.000 KWD inventory value |
| **WD — Discounted water** | Same as W with an explicit carton selling price of 7.800 KWD | 48 pieces, 0 reserved, 12.000 KWD inventory value |
| **W12 — Small carton** | Separate item, base `pcs`, carton factor 12, piece price 0.350 KWD, base cost 0.250 KWD | 24 pieces, 0 reserved, 6.000 KWD inventory value |
| **F — Flour** | Base `kg`, gram factor 0.001, base cost 1.200 KWD/kg | 10.000 kg, 0.000 kg reserved, 12.000 KWD inventory value |
| **P — Precision ingredient** | Base `kg`, gram factor 0.001, recipe increment 0.0001 g, base cost 4.000 KWD/kg | 1.000 kg, 0.000 kg reserved, 4.000 KWD inventory value |
| **M — Measured item** | Base `kg`, weighable, selling price 2.400 KWD/kg, base cost 1.200 KWD/kg | 5.000 kg, 0.000 kg reserved, 6.000 KWD inventory value |
| **S — Serial devices** | Base `pcs`, carton factor 12, twelve eligible serial numbers, carton selling price 120.000 KWD, base cost 6.000 KWD/device | 12 devices, 0 reserved, 72.000 KWD inventory value |
| **T — Tenant isolation** | Companies A and B each have their own W item, warehouse, units, users and documents | Each company independently holds 48 pieces valued at 12.000 KWD |

The Arabic box label in legacy fixtures is the string formed by Unicode code points `U+0639 U+0644 U+0628 U+0629`. Use the actual characters in tests and compare them unchanged.

Unless stated otherwise:

- The currency is KWD and tax and discounts are zero.
- Stock tracking is enabled and negative stock is prohibited.
- The actor possesses the required permissions and has an open shift where cash is involved.
- The transaction takes place in one authorised warehouse.
- The initial customer, supplier, drawer and ledger changes attributable to the tested request are 0.000 KWD.
- A successful configuration, lookup, preview or report operation leaves stock, reservations and posted money unchanged.
- A refusal produces the specified HTTP status and machine-readable `code` in the response body.
- All monetary assertions are exact to the applicable currency's minor unit.
- All physical stock assertions are exact to the applicable inventory precision.

### Stable refusal contract

The following status and code pairs form the acceptance contract for station 6.1. Existing named protections retain their established response codes. Newly specified `UOM_*` codes identify conversion-related failures.

A refusal response contains a stable `code` and a human-readable `error`. The user interface presents the corresponding translated explanation. Tests assert the HTTP status and `code` independently of translated wording.

#### Authentication, permissions and references

| HTTP | Error code | Refusal condition |
| ---: | --- | --- |
| 401 | `UOM_AUTH_REQUIRED` | A unit-specific operation has no authenticated company session. |
| 403 | `UOM_PERMISSION_DENIED` | The authenticated actor lacks the required catalogue or transaction permission. |
| 400 | `UOM_REFERENCE_INVALID` | A supplied item, unit, mapping, warehouse, branch, document or original line is absent, belongs to another tenant, or falls outside the actor's authorised scope. |
| 400 | `UOM_ITEM_MISMATCH` | An otherwise accessible mapping belongs to a different item within the authorised scope. |
| 400 | `UOM_UNIT_REQUIRED` | A new unit-aware line requiring an explicit selection has no selected mapping. |
| 400 | `UOM_UNIT_INACTIVE` | An inactive unit or mapping is selected for a new transaction. |
| 400 | `UOM_CONTEXT_NOT_ALLOWED` | The selected mapping is prohibited for the requested purchase, sale, consumption or return context. |
| 400 | `UOM_INCOMPATIBLE_UNIT` | A requested conversion has no compatible configured relationship with the item. |

#### Catalogue and configuration

| HTTP | Error code | Refusal condition |
| ---: | --- | --- |
| 400 | `UOM_DEFINITION_INVALID` | Required catalogue information is missing or invalid. |
| 409 | `UOM_CODE_DUPLICATE` | A normalised unit code already exists in the tenant. |
| 409 | `UOM_MAPPING_DUPLICATE` | The item already has a mapping for the selected unit. |
| 400 | `UOM_BASE_REQUIRED` | A configuration would leave the item without an active base mapping. |
| 409 | `UOM_BASE_DUPLICATE` | A configuration would create a second active base mapping. |
| 400 | `UOM_BASE_FACTOR_INVALID` | A base mapping has a factor other than 1. |
| 409 | `UOM_BASE_LOCKED` | A base-unit replacement is attempted after stock, movements, reservations or transaction history exist. |
| 409 | `UOM_UNIT_IN_USE` | Physical deletion is attempted for a referenced unit or mapping. |
| 400 | `UOM_FACTOR_INVALID` | A factor is missing, zero, negative, non-numeric or otherwise invalid. |
| 400 | `UOM_FACTOR_NOT_REPRESENTABLE` | A positive conversion factor cannot be represented exactly within the supported factor precision or range. |
| 400 | `UOM_CONVERSION_CHAIN` | A conversion depends on another alternative unit or creates a circular definition. |
| 400 | `UOM_INCREMENT_INVALID` | A configured quantity increment is missing, non-positive or outside supported precision. |
| 409 | `UOM_DEFAULT_DUPLICATE` | More than one active default is assigned for the same item and context. |
| 400 | `UOM_DEFAULT_INVALID` | A default is inactive or prohibited for its designated context. |
| 400 | `UOM_PRICE_INVALID` | A unit price is negative or invalid under the existing currency rules. |
| 409 | `UOM_CONFIG_STALE` | A new transaction depends on a changed configuration that cannot be accepted as the submitted selection. |

#### Quantity, inventory and document processing

| HTTP | Error code | Refusal condition |
| ---: | --- | --- |
| 400 | `UOM_QTY_INVALID` | A quantity is missing, non-numeric, zero where prohibited, or has a prohibited sign. |
| 400 | `UOM_QTY_INCREMENT` | An entered quantity is not an exact multiple of its permitted increment. |
| 400 | `UOM_QTY_NOT_REPRESENTABLE` | The final applicable physical quantity cannot be stored exactly at three decimal places. |
| 400 | `UOM_QTY_NOT_DIVISIBLE` | A conversion produces a fractional physical quantity for a whole-piece or serial-numbered item. |
| 400 | `UOM_QTY_OVERFLOW` | A converted quantity or resulting cumulative inventory quantity exceeds the supported range. |
| 400 | `UOM_FACTOR_MISMATCH` | A supplied conversion factor conflicts with the authoritative configuration or accepted snapshot. |
| 400 | `UOM_BASE_QTY_MISMATCH` | A supplied base quantity conflicts with the server's exact calculation. |
| 400 | `UOM_SNAPSHOT_INVALID` | A required structured snapshot or v1 PO invoice command identity is missing, inconsistent or unverifiable. |
| 400 | `INSUFFICIENT_STOCK` | Combined physical demand exceeds available stock under the applicable existing stock policy. |
| 400 | `UOM_RECEIPT_OVER_QUANTITY` | Combined receipt entries exceed the original line's remaining receivable quantity. |
| 400 | `UOM_RECEIPT_MISMATCH` | Received, accepted and rejected quantities do not reconcile. |
| 400 | `UOM_INVOICE_OVER_QUANTITY` | A PO invoice claims unreceived, rejected or already billed quantity, including combined claims above the remaining accepted base quantity. |
| 400 | `STOCK_ALREADY_UPDATED` | Invoice creation requests an inventory increase already posted by receiving. |
| 400 | `UOM_FULFILMENT_OVER_QUANTITY` | Fulfilment exceeds the remaining physical quantity of the specified order line. |
| 400 | `UOM_ORIGINAL_LINE_REQUIRED` | A new return line lacks its required original document-line reference. |
| 400 | `RETURN_LINE_NOT_IN_SALE` | An accessible original sale line does not belong to the identified sale. |
| 400 | `UOM_RETURN_LINE_MISMATCH` | An accessible purchase return line does not match its original purchase, or an otherwise accessible return source does not match the returned item. |
| 400 | `RETURN_ITEM_OVER_QUANTITY` | A customer return exceeds the original line's remaining returnable base quantity. |
| 400 | `RETURN_ITEM_ALREADY_RETURNED` | A customer return targets an exhausted line while other lines remain returnable. |
| 400 | `SALE_FULLY_RETURNED` | The original sale has no remaining returnable quantity. |
| 400 | `UOM_SUPPLIER_RETURN_OVER_QUANTITY` | A supplier return exceeds the original purchase line's remaining returnable quantity. |
| 400 | `UOM_SERIAL_COUNT_MISMATCH` | The number of serials does not match the required physical quantity. |
| 400 | `UOM_SERIAL_INVALID` | A serial is duplicated, unavailable, unrelated to the item or otherwise ineligible. |
| 409 | `SPLIT_SERIAL_UNAVAILABLE` | A protected split cannot secure the required physical device count or an owned device is unavailable at issue. |
| 400 | `UOM_MEASUREMENT_INVALID` | A scale measurement is missing, invalid, non-positive or uses an unsupported measurement configuration. |
| 400 | `UOM_NOT_WEIGHABLE` | Scale-based pricing or stock deduction is requested for an item that is not weighable. |
| 409 | `UOM_OFFLINE_CONVERSION_CONFLICT` | An offline sale's captured conversion cannot be verified or reconciled without changing its commercial or physical meaning. |

#### Money, POS restrictions and barcode lookup

| HTTP | Error code | Refusal condition |
| ---: | --- | --- |
| 400 | `UOM_TOTAL_MISMATCH` | A submitted financial total disagrees with the server-calculated total. |
| 403 | `RATE_CHANGE_NOT_ALLOWED` | The submitted selling price differs from the applicable authorised price and the actor cannot change it. |
| 403 | `DISCOUNT_NOT_ALLOWED` | A discount is submitted where the POS profile prohibits it. |
| 400 | `MODIFIER_SELECTION_INVALID` | A modifier selection violates the existing modifier rules. |
| 400 | `REFUND_SPLIT_OVER_CAP` | A requested refund exceeds the remaining amount available on a particular tender. |
| 400 | `OPEN_SHIFT_REQUIRED` | A cash operation requiring an open shift has none. |
| 409 | `SHIFT_NOT_OPEN` | The specified shift is no longer open. |
| 400 | `GL_ACCOUNTS_MISSING` | Existing mandatory financial posting cannot proceed because required accounts are missing. |
| 409 | `UOM_BARCODE_DUPLICATE` | A barcode assignment conflicts with an existing item barcode, PLU or unit barcode within the tenant. |
| 409 | `UOM_BARCODE_AMBIGUOUS` | Existing lookup data resolves to more than one eligible item or mapping within the tenant. |
| 404 | `UOM_BARCODE_NOT_FOUND` | No mapping or item is visible for the requested barcode within the authorised scope. |

These codes define the station's observable refusal behaviour. Unrelated existing document-state, authentication, payment and accounting protections retain their current contracts.

### Refusal invariants

Every refusal specified below includes all of these assertions, even where the scenario repeats only the directly affected quantities. For offline sync the transaction boundary is one action. Compare each refused action with its own starting state, excluding required review evidence and effects of other confirmed actions.

1. No partial document, line, movement, reservation, fulfilment, allocation, serial assignment or configuration change is committed.
2. Physical and reserved quantities remain exactly at their pre-request values.
3. Customer, supplier, drawer, tender and general-ledger balances change by exactly 0.000 KWD.
4. Previously accepted documents and conversion snapshots remain unchanged.
5. A refused request cannot consume a return, receipt or fulfilment allowance.
6. A cross-tenant or out-of-scope reference returns the same public response as an unavailable reference and reveals no foreign data.
7. A stock-precision refusal explains that the user must choose a smaller suitable base unit. No quantity is silently rounded or truncated.
8. HTTP assertions apply to API requests. Direct database constraint tests assert rejection and unchanged persisted state. Migration reconciliation, read-only reports and UI rendering tests do not manufacture HTTP responses.

## User Scenarios & Testing *(mandatory)*

### User Story 1 — Configure an item's purchase and sale units (Priority: P1)

As an inventory manager, I can define the units in which an item is bought and sold, so staff do not need to calculate conversions manually.

**Why this priority**

Every subsequent purchase, sale and inventory calculation depends on a reliable conversion definition.

**Independent Test**

Create an item with a base unit of piece, a purchase unit of carton containing 24 pieces and a sale unit of piece. Set its base selling price to 0.350 KWD and purchase price to 6.000 KWD per carton. Save and reopen it.

**Acceptance Scenarios**

1. **Given** a new item with 0 pieces and a selling price of 0.350 KWD per piece, **When** the manager adds a carton containing 24 pieces, **Then** the item displays `1 carton = 24 pieces`, derives a selling price of 8.400 KWD and retains 0 pieces in stock.
2. **Given** W and W12, **When** the manager opens both carton definitions, **Then** one carton represents 24 pieces and 8.400 KWD for W and 12 pieces and 4.200 KWD for W12. Their stock remains 48 and 24 pieces respectively.
3. **Given** W, **When** the manager opens purchase and sale entry, **Then** purchase defaults to one carton representing 24 pieces at 6.000 KWD and sale defaults to one piece at 0.350 KWD.
4. **Given** W, **When** the manager sets a carton selling price of 7.800 KWD and reopens the item, **Then** the carton price is 7.800 KWD, the piece price remains 0.350 KWD and stock remains 48 pieces.
5. **Given** W with existing inventory history, **When** the manager attempts to replace its base unit with carton, **Then** the response is HTTP 409 `UOM_BASE_LOCKED`. The item retains 48 pieces and its 0.250 KWD base cost.
6. **Given** W, **When** the manager submits factor 0 or −24, **Then** each request returns HTTP 400 `UOM_FACTOR_INVALID`. The existing factor remains 24.
7. **Given** W, **When** the manager adds another mapping for the same carton unit, **Then** the response is HTTP 409 `UOM_MAPPING_DUPLICATE`. Exactly one carton mapping remains.
8. **Given** W, **When** the manager creates a second purchase default, **Then** the response is HTTP 409 `UOM_DEFAULT_DUPLICATE`. The original 6.000 KWD carton default remains.
9. **Given** W and an actor without catalogue-management permission, **When** that actor changes the carton price to 7.800 KWD, **Then** the response is HTTP 403 `UOM_PERMISSION_DENIED`. The price remains 8.400 KWD and stock remains 48 pieces.

---

### User Story 2 — Purchase by carton and receive stock in pieces (Priority: P1)

As a purchasing employee, I can enter the supplier's quantity and price in cartons while the warehouse receives the equivalent quantity in pieces.

**Why this priority**

This closes the primary purchasing gap and prevents stock and cost discrepancies.

**Independent Test**

Purchase two cartons containing 24 pieces each at 6.000 KWD per carton against an empty warehouse.

**Acceptance Scenarios**

1. **Given** 0 pieces in stock, **When** two cartons of 24 are purchased at 6.000 KWD each, **Then** the purchase total is 12.000 KWD and inventory increases to 48 pieces at the existing stock-posting event.
2. **Given** no previous stock, **When** the purchase is posted, **Then** the calculated cost is 0.250 KWD per piece and the supplier obligation is 12.000 KWD.
3. **Given** a purchase order for ten cartons worth 60.000 KWD, **When** four cartons are received and accepted, **Then** stock increases by 96 pieces, received value is 24.000 KWD and six cartons representing 144 pieces and 36.000 KWD remain outstanding.
4. **Given** the receipt already added 96 pieces, **When** the corresponding invoice is created without a second stock update, **Then** inventory remains 96 pieces and invoicing records the applicable 24.000 KWD once.
5. **Given** the same received stock, **When** invoice creation explicitly requests a second inventory increase, **Then** the response is HTTP 400 `STOCK_ALREADY_UPDATED`. Inventory remains 96 pieces and no duplicate 24.000 KWD obligation is created.
6. **Given** a supplier quotation for three cartons at 6.000 KWD each, **When** it becomes a purchase order and subsequently a purchase invoice, **Then** every resulting line retains three cartons, factor 24, 72 pieces and 18.000 KWD.
7. **Given** two cartons representing 48 pieces remain receivable, **When** a request submits separate entries of one and two cartons against that line, **Then** the response is HTTP 400 `UOM_RECEIPT_OVER_QUANTITY`. No part of the attempted 72 pieces or 18.000 KWD is posted.
8. **Given** two cartons received, **When** the receipt declares two accepted and one rejected, **Then** the response is HTTP 400 `UOM_RECEIPT_MISMATCH`. Stock and supplier balances remain unchanged.

---

### User Story 3 — Sell by piece or carton from one stock balance (Priority: P1)

As a cashier, I can sell an item in any permitted sale unit and see the correct price and available quantity.

**Why this priority**

Selling from the same balance that purchasing replenishes is the station's core business outcome.

**Independent Test**

Start with 48 pieces. Sell one carton containing 24 pieces and five individual pieces.

**Acceptance Scenarios**

1. **Given** 48 pieces in stock, **When** the cashier sells five pieces at 0.350 KWD each, **Then** the invoice totals 1.750 KWD, cost of goods sold is 1.250 KWD and 43 pieces remain.
2. **Given** 43 pieces in stock, **When** the cashier sells one carton of 24 at 8.400 KWD, **Then** 19 pieces remain and cost of goods sold is 6.000 KWD.
3. **Given** 19 available pieces and prohibited negative stock, **When** the cashier requests one carton of 24, **Then** the response is HTTP 400 `INSUFFICIENT_STOCK`. Stock remains 19 pieces and no 8.400 KWD sale is recorded.
4. **Given** W, **When** one carton and five pieces are checked out together, **Then** combined demand is 29 pieces, the invoice totals 10.150 KWD, cost of goods sold is 7.250 KWD and 19 pieces remain.
5. **Given** WD, **When** one carton and five pieces are sold, **Then** the invoice totals 9.550 KWD and the receipt displays separate lines of one carton at 7.800 KWD and five pieces at 0.350 KWD each.
6. **Given** 28 available pieces, **When** one carton and five pieces are submitted together, **Then** the response is HTTP 400 `INSUFFICIENT_STOCK`. All 28 pieces remain and the attempted 10.150 KWD sale is absent.
7. **Given** W and a cashier without rate-change permission, **When** the cashier submits a carton price of 7.000 KWD, **Then** the response is HTTP 403 `RATE_CHANGE_NOT_ALLOWED`. Stock remains 48 pieces.
8. **Given** W, **When** the submitted carton factor is 12 instead of 24, **Then** the response is HTTP 400 `UOM_FACTOR_MISMATCH`. No sale, movement or financial posting occurs.

---

### User Story 4 — Return or reverse goods without losing the original conversion (Priority: P1)

As a cashier or purchasing employee, I can reverse a transaction using the quantities and prices that applied when it was recorded.

**Why this priority**

A conversion error during a return can create stock, destroy stock or refund more money than the customer paid.

**Independent Test**

Sell a carton of 24 pieces for 8.400 KWD, change the current carton configuration and return the original sale. Repeat with a 7.800 KWD carton and a partial piece return.

**Acceptance Scenarios**

1. **Given** a sale of one carton of 24 for 8.400 KWD that reduced stock from 48 to 24 pieces, **When** the current carton definition changes to 20 and the original invoice is voided, **Then** exactly 24 pieces are restored, stock becomes 48 and the original eligible 8.400 KWD is reversed.
2. **Given** a carton of 24 sold for 7.800 KWD, **When** three bottles are returned, **Then** stock increases from 24 to 27 pieces and the refund is 0.975 KWD. The remaining allowance is 21 pieces and 6.825 KWD.
3. **Given** 20 of the original 24 pieces have already been returned for 6.500 KWD, **When** another five pieces are submitted, **Then** the response is HTTP 400 `RETURN_ITEM_OVER_QUANTITY`. Stock remains 44 pieces and the remaining entitlement stays at four pieces and 1.300 KWD.
4. **Given** a supplier purchase of two cartons for 12.000 KWD that added 48 pieces, **When** one carton is returned after its current factor changes to 20, **Then** stock decreases by the original 24 pieces and the supplier adjustment is 6.000 KWD.
5. **Given** one invoice line for a carton at 7.800 KWD and another for five pieces at 0.350 KWD each, **When** three pieces are returned against the carton line, **Then** its allowance decreases by three pieces and 0.975 KWD. The separate five-piece line retains its complete 1.750 KWD allowance.
6. **Given** an original carton sale worth 10.000 KWD, **When** one piece is returned and the remaining 23 pieces are subsequently returned, **Then** the refunds are 0.417 KWD and 9.583 KWD respectively. Total refunded is exactly 10.000 KWD and all 24 pieces are restored.
7. **Given** a 7.800 KWD carton sale, **When** a new return omits its original sale-line reference, **Then** the response is HTTP 400 `UOM_ORIGINAL_LINE_REQUIRED`. The original 24-piece and 7.800 KWD entitlement remains available.
8. **Given** a 7.800 KWD sale paid with 2.000 KWD cash and 5.800 KWD card, **When** a full refund requests 3.000 KWD cash and 4.800 KWD card, **Then** the response is HTTP 400 `REFUND_SPLIT_OVER_CAP`. No stock or tender changes occur.

---

### User Story 5 — Preserve units through holds, layaways and sales orders (Priority: P1)

As a sales employee, I can save, resume and fulfil a transaction without losing its unit selection or reserving the wrong stock.

**Why this priority**

A carton reserved as one piece makes unavailable stock appear available to other cashiers.

**Independent Test**

Create a hold for one carton of 24 pieces against 30 available pieces. Check availability from another checkout and resume the hold.

**Acceptance Scenarios**

1. **Given** 30 pieces in stock, **When** a sale of one carton at 8.400 KWD is held, **Then** the hold accounts for 24 pieces, competing availability becomes six pieces and the hold creates no completed 8.400 KWD sale.
2. **Given** that hold, **When** another cashier attempts to sell seven pieces for 2.450 KWD, **Then** the response is HTTP 400 `INSUFFICIENT_STOCK`. Physical stock remains 30 and the hold still accounts for 24.
3. **Given** the held sale is resumed, **When** it is completed, **Then** its own reservation is excluded from competing reservations, 24 pieces are deducted once, six pieces remain and one 8.400 KWD invoice exists.
4. **Given** 96 pieces and a confirmed sales order for three cartons worth 25.200 KWD, **When** one carton is invoiced, **Then** 24 pieces are deducted, 72 remain physically, 48 remain reserved and the invoice totals 8.400 KWD.
5. **Given** the remaining two-carton reservation, **When** it is cancelled or expires under the applicable workflow, **Then** exactly 48 pieces are released and no additional stock or 16.800 KWD charge is posted.
6. **Given** a layaway containing two cartons at 8.400 KWD each against 72 physical pieces, **When** it is completed, **Then** the invoice retains two cartons worth 16.800 KWD, stock becomes 24 pieces and cost of goods sold is 12.000 KWD.
7. **Given** one carton remains on an order line, **When** two cartons are submitted for fulfilment against that line, **Then** the response is HTTP 400 `UOM_FULFILMENT_OVER_QUANTITY`. Its 24-piece reservation and 8.400 KWD remaining commercial value are preserved.
8. **Given** an accepted hold for 24 pieces at 8.400 KWD, **When** the current carton changes to 20 pieces, **Then** resuming the hold preserves the accepted 24 pieces and 8.400 KWD.

---

### User Story 6 — Scan a barcode for a specific packaging unit (Priority: P2)

As a supermarket cashier, I can scan a carton or an individual bottle and receive the correct item, unit and price automatically.

**Why this priority**

Unit-specific scanning reduces cashier mistakes and removes manual unit selection during high-volume checkout.

**Independent Test**

Assign different barcodes to the piece and carton of WD. Scan each once and complete checkout.

**Acceptance Scenarios**

1. **Given** a piece barcode `000123` and carton barcode `000124`, **When** each is scanned once, **Then** the cart contains one piece at 0.350 KWD and one carton of 24 at 7.800 KWD.
2. **Given** that cart and 48 pieces, **When** checkout completes, **Then** stock decreases by 25 pieces to 23 and the invoice totals 8.150 KWD.
3. **Given** an existing barcode or PLU `000123` within the company, **When** another item-unit mapping attempts to claim it, **Then** the response is HTTP 409 `UOM_BARCODE_DUPLICATE`. The existing lookup remains unchanged.
4. **Given** companies A and B each assign `000124` to their own carton, **When** each company scans it, **Then** each resolves only its own mapping and its own 48-piece balance and 7.800 KWD price.
5. **Given** a purchase-only carton barcode, **When** a cashier attempts to sell it, **Then** the response is HTTP 400 `UOM_CONTEXT_NOT_ALLOWED`. No 24-piece deduction or 7.800 KWD sale occurs.
6. **Given** an unknown barcode `000999`, **When** it is looked up, **Then** the response is HTTP 404 `UOM_BARCODE_NOT_FOUND`. The cart remains empty and stock remains 48 pieces.
7. **Given** ambiguous legacy lookup data for `000125`, **When** a cashier scans it, **Then** the response is HTTP 409 `UOM_BARCODE_AMBIGUOUS`. No arbitrary item, unit or price is selected.

---

### User Story 7 — Consume ingredients and record waste in convenient units (Priority: P2)

As a restaurant or salon employee, I can enter consumption in grams or millilitres even when inventory is maintained in kilograms or litres.

**Why this priority**

Recipe costing and consumption must agree with the quantity purchased and stocked.

**Independent Test**

Configure flour with a kilogram base unit, a gram conversion factor of 0.001 and a cost of 1.200 KWD per kilogram. Test ordinary consumption, waste, split settlement, weighed checkout and precision refusal.

**Acceptance Scenarios**

1. **Given** F and a recipe requiring 250 g per portion, **When** four portions are prepared and posted, **Then** consumption is 1.000 kg, ingredient cost is 1.200 KWD and 9.000 kg remain.
2. **Given** F, **When** a waste entry of 100 g is recorded, **Then** its stored equivalent is 0.100 kg and its cost is 0.120 KWD.
3. **Given** the existing log-only waste workflow and 10.000 kg of flour, **When** the 100 g waste entry is saved, **Then** stock remains 10.000 kg, no movement is created and the waste record carries 0.120 KWD.
4. **Given** a restaurant order requiring four portions of 250 g, **When** its 8.000 KWD bill is settled using two payments of 4.000 KWD, **Then** total ingredient deduction across settlement is exactly 1.000 kg with cost 1.200 KWD.
5. **Given** M, **When** the cashier weighs 0.350 kg, **Then** the customer pays 0.840 KWD, stock decreases to 4.650 kg and cost of goods sold is 0.420 KWD.
6. **Given** P and one portion requiring 2.5000 g, **When** its stock deduction is submitted, **Then** the response is HTTP 400 `UOM_QTY_NOT_REPRESENTABLE`. Stock remains 1.000 kg and no 0.010 KWD cost posting is committed.
7. **Given** P and two such portions within the same stock-posting operation, **When** their exact quantities are aggregated, **Then** 0.005 kg is deducted, 0.995 kg remains and ingredient cost is 0.020 KWD.
8. **Given** F without a configured litre conversion, **When** a user submits 1 litre as a flour ingredient, **Then** the response is HTTP 400 `UOM_INCOMPATIBLE_UNIT`. Stock remains 10.000 kg and its value remains 12.000 KWD.
9. **Given** a non-weighable item, **When** a cashier submits a scale measurement of 0.350 kg to obtain a 0.840 KWD price, **Then** the response is HTTP 400 `UOM_NOT_WEIGHABLE`. No inventory or money is posted.

---

### User Story 8 — Continue operating after migration (Priority: P1)

As an existing merchant, I can continue selling and purchasing my existing items without having to configure conversions immediately.

**Why this priority**

Existing stock, historical invoices and active documents must remain usable after the feature is introduced.

**Independent Test**

Migrate a tenant containing legacy items, active holds, purchase orders, sales, recipes and existing stock. Compare balances and document amounts before and after migration.

**Acceptance Scenarios**

1. **Given** a legacy item with `unit = pcs`, 48 pieces, 6 reserved, a 0.250 KWD cost and a 0.350 KWD selling price, **When** migration completes, **Then** it has exactly one factor-one piece mapping and all four numeric values remain unchanged.
2. **Given** a legacy item with the Arabic box label, 10 units and a cost of 3.000 KWD each, **When** migration completes, **Then** the original label remains available, factor is 1 and its stock value remains 30.000 KWD.
3. **Given** an existing invoice for five units at 0.350 KWD without conversion information, **When** it is viewed or reversed, **Then** its historical quantity remains five base units and the eligible reversal restores five units and 1.750 KWD.
4. **Given** a recipe labelled `g` whose ingredient is stored as `kg`, **When** migration completes without a confirmed relationship, **Then** the discrepancy is reported for review and 10.000 kg of stock valued at 12.000 KWD remains unchanged.
5. **Given** a legacy hold for two units at 3.000 KWD each, **When** the hold is resumed after migration, **Then** it represents two base units and 6.000 KWD.
6. **Given** the migration has already created the base mappings, **When** its backfill is repeated, **Then** no duplicate unit or mapping exists and the 48-piece, 6-reserved and 12.000 KWD inventory figures remain unchanged.
7. **Given** a legacy client omits the selected unit for a sale of two units at 0.350 KWD, **When** the transaction is posted against 48 pieces, **Then** stock becomes 46 pieces and the sale totals 0.700 KWD.
8. **Given** the same client explicitly supplies a nonexistent unit identifier, **When** it submits the transaction, **Then** the response is HTTP 400 `UOM_REFERENCE_INVALID`. Stock remains 48 pieces and no 0.700 KWD sale is posted.

## Edge Cases

| Case | Required behaviour and acceptance |
| --- | --- |
| Fractional conversion | Preserve exact intermediates. A final 0.0025 kg deduction at 4.000 KWD/kg returns HTTP 400 `UOM_QTY_NOT_REPRESENTABLE`. Two such portions in the same posting deduct 0.005 kg and cost 0.020 KWD. |
| Whole-piece items | With a permitted commercial increment of 0.1, 0.1 of a 24-piece carton produces 2.4 pieces and returns HTTP 400 `UOM_QTY_NOT_DIVISIBLE`. |
| Fractional cartons | With increment 0.5, half a carton at 6.000 KWD represents 12 pieces and 3.000 KWD. With increment 1, the same input returns HTTP 400 `UOM_QTY_INCREMENT`. |
| Weighable items | A quantity-one weighed line for 0.350 kg at 2.400 KWD/kg charges 0.840 KWD and deducts 0.350 kg exactly once. |
| Sub-gram quantities | A recipe retains 0.5000 g exactly. A final 0.0005 kg deduction returns HTTP 400 `UOM_QTY_NOT_REPRESENTABLE`. Two aggregated entries deduct 0.001 kg. |
| Repeated conversion | An accepted 24-piece base quantity for one 8.400 KWD carton remains 24 throughout processing. No step converts it into 576 pieces. |
| Price rounding | A carton costing 10.000 KWD and containing 24 pieces has an exact cost of 10.000 ÷ 24 KWD per piece. The stored base cost is 0.417 KWD and the original purchase remains 10.000 KWD. |
| Different-unit returns | Three pieces returned against a 7.800 KWD carton of 24 restore three pieces and refund 0.975 KWD. |
| Last partial return | A 10.000 KWD return entitlement allocated first to one of 24 pieces leaves 9.583 KWD for the remaining 23 pieces. Total refunds equal exactly 10.000 KWD. |
| Mixed units in one document | One carton at 7.800 KWD and five pieces at 0.350 KWD remain separate commercial lines. Combined physical demand is 29 pieces and total value is 9.550 KWD. |
| Changed carton size | Changing a carton from 24 to 20 affects future selections only. An accepted 24-piece carton worth 8.400 KWD retains its original quantities and value. |
| Inactive units | A new 24-piece carton sale using an inactive mapping returns HTTP 400 `UOM_UNIT_INACTIVE`. The original 8.400 KWD invoice remains readable and reversible. |
| Duplicate barcode | A conflicting assignment returns HTTP 409 `UOM_BARCODE_DUPLICATE`. Existing ambiguous lookup data returns HTTP 409 `UOM_BARCODE_AMBIGUOUS`. |
| Serial-numbered items | A carton of 12 devices at 120.000 KWD requires 12 eligible serials. Eleven return HTTP 400 `UOM_SERIAL_COUNT_MISMATCH`. A fractional device returns HTTP 400 `UOM_QTY_NOT_DIVISIBLE`. |
| Untracked items | An untracked service sold as two packages at 6.000 KWD each produces a 12.000 KWD sale and zero stock movements. |
| Quantity overflow | Adding 0.001 kg to 999,999,999.999 kg returns HTTP 400 `UOM_QTY_OVERFLOW` before any related monetary or stock write. |
| Missing unit configuration | A legacy request for two units at 0.350 KWD uses factor 1. An explicitly invalid identifier returns HTTP 400 `UOM_REFERENCE_INVALID`. A new unit-aware line missing its mandatory selection returns HTTP 400 `UOM_UNIT_REQUIRED`. |
| Concurrent checkout | Two cashiers competing for the last 24 pieces can complete only one 8.400 KWD carton sale. The losing checkout returns HTTP 400 `INSUFFICIENT_STOCK`. |
| Offline checkout | A captured sale of 24 pieces for 8.400 KWD retains that meaning. An unverifiable or incompatible reconciliation returns HTTP 409 `UOM_OFFLINE_CONVERSION_CONFLICT`. |
| Existing ambiguous data | A legacy label `box` with 10 units at 3.000 KWD remains 10 units worth 30.000 KWD. Unknown relationships are reported without inferring a carton size. |

## Requirements *(mandatory)*

### Functional Requirements

Each numbered acceptance criterion is mandatory for its associated functional requirement. The reference fixtures and refusal invariants apply throughout.

#### A. Unit catalogue and item configuration

**FR-001 — Tenant-owned unit catalogue**

The system MUST provide a tenant-owned catalogue of units of measure with a stable identifier, code, Arabic name, English name and active status.

**Acceptance criteria**

1. Create `pcs` with Arabic name formed from `U+0642 U+0637 U+0639 U+0629`, English name `Piece` and active status in company A. Reopening returns the same identifier and fields. Its associated 48 pieces and 12.000 KWD inventory value remain unchanged.
2. Company B can independently create `pcs` with a different identifier.
3. A duplicate normalised code in company A returns HTTP 409 `UOM_CODE_DUPLICATE`.
4. Omitting a required name or code returns HTTP 400 `UOM_DEFINITION_INVALID`.

**FR-002 — Exactly one factor-one base unit**

Every item MUST have exactly one base unit. Its conversion factor MUST equal 1.

**Acceptance criteria**

1. Create W with one `pcs` base mapping. Reading 48 pieces returns 48 base units valued at 12.000 KWD.
2. Adding a second active base returns HTTP 409 `UOM_BASE_DUPLICATE`.
3. Submitting a base factor of 24 returns HTTP 400 `UOM_BASE_FACTOR_INVALID`.
4. Removing or deactivating the only base without a valid replacement returns HTTP 400 `UOM_BASE_REQUIRED`.

**FR-003 — Additional transaction units**

An item MAY have additional purchase, sale or consumption units.

**Acceptance criteria**

1. Configure W for carton purchases and piece sales. Purchasing one carton for 6.000 KWD adds 24 pieces. Selling one piece for 0.350 KWD subsequently removes one piece.
2. Configure F for gram consumption. A 250 g portion represents 0.250 kg and costs 0.300 KWD.
3. An item retaining only its base mapping can still sell two pieces at 0.350 KWD for 0.700 KWD.
4. Selecting a purchase-only carton for a sale returns HTTP 400 `UOM_CONTEXT_NOT_ALLOWED`.

**FR-004 — Positive exact conversion factors**

Every additional unit MUST define a positive, exact conversion factor representing the number of base units in one selected unit.

**Acceptance criteria**

1. Saving factor 24 for W and factor 0.001 for F preserves both exactly. Two cartons represent 48 pieces worth 12.000 KWD at purchase cost. A 100 g entry represents 0.100 kg worth 0.120 KWD.
2. Missing, zero, negative or non-numeric factors return HTTP 400 `UOM_FACTOR_INVALID`.
3. A factor requiring more precision than the supported factor representation, such as 0.0000000001 under the proposed nine-decimal contract, returns HTTP 400 `UOM_FACTOR_NOT_REPRESENTABLE`.

**FR-005 — Item-specific conversions**

Conversions MUST be item-specific. A carton may contain 12 pieces for one item and 24 pieces for another.

**Acceptance criteria**

1. One W carton represents 24 pieces costing 6.000 KWD. One W12 carton represents 12 pieces costing 3.000 KWD.
2. Changing W12 to 10 pieces per carton leaves W at 24 pieces per carton and 8.400 KWD selling price.
3. Supplying W12's mapping for W returns HTTP 400 `UOM_ITEM_MISMATCH`.

**FR-006 — Direct conversion to base**

Every conversion MUST resolve directly to the item's base unit. Chained and circular conversion definitions are prohibited.

**Acceptance criteria**

1. Configure a pack of six pieces and a carton of 24 pieces directly against W's base. Four packs and one carton each represent 24 pieces and 8.400 KWD at proportional sale pricing.
2. Defining the carton as four alternative packs returns HTTP 400 `UOM_CONVERSION_CHAIN`.
3. Defining a circular pack-to-carton and carton-to-pack relationship returns HTTP 400 `UOM_CONVERSION_CHAIN`.

**FR-007 — Independent purchase and sale defaults**

The system MUST support one default purchase unit and one default sale unit per item, falling back to its base unit.

**Acceptance criteria**

1. Opening W for purchase selects one carton, 24 pieces and 6.000 KWD. Opening W for sale selects one piece and 0.350 KWD.
2. Removing both alternative defaults makes both contexts select the eligible base unit, representing one piece.
3. Assigning two active defaults for one context returns HTTP 409 `UOM_DEFAULT_DUPLICATE`.
4. Assigning an inactive or purchase-prohibited mapping as the purchase default returns HTTP 400 `UOM_DEFAULT_INVALID`.

**FR-008 — Unique item-unit mappings**

The system MUST prevent duplicate mappings for the same tenant, item and unit.

**Acceptance criteria**

1. Saving W's carton mapping twice as separate mappings leaves exactly one factor-24 definition and returns HTTP 409 `UOM_MAPPING_DUPLICATE` for the second creation.
2. A separate item's carton mapping is allowed. W retains 48 pieces worth 12.000 KWD and W12 retains 24 pieces worth 6.000 KWD.

**FR-009 — Quantity increments and contexts**

Each mapping MUST define its permitted quantity increment and applicable transaction contexts. Validate the step against every enabled input column before saving. Purchase, sale and return quantities at scale three accept `0.0010` but reject `0.0001` with HTTP 400 `UOM_INCREMENT_INVALID`. Consumption-only recipe and waste inputs at scale four accept `0.0001`. Enabling a stricter context must revalidate the step. Physical divisibility and final posting precision are separate checks.

**Acceptance criteria**

1. With a carton increment of 0.5, purchasing 0.5 carton at 6.000 KWD adds 12 pieces for 3.000 KWD.
2. With increment 1, entering 0.5 carton returns HTTP 400 `UOM_QTY_INCREMENT`.
3. Configuring increment 0, −0.5 or 0.00001 under the four-decimal increment contract returns HTTP 400 `UOM_INCREMENT_INVALID`.
4. Selling a consumption-only unit returns HTTP 400 `UOM_CONTEXT_NOT_ALLOWED`.

**FR-010 — Protected base-unit identity**

The system MUST refuse a base-unit replacement after the item has stock, movements, reservations or transaction history.

**Acceptance criteria**

1. An unused item with 0 stock, 0 reserved, no movements and 0.000 KWD transaction history can be configured with its intended base before trading. Require a complete replacement configuration, including explicit removal or redefinition of each former alternative against the new base, base costs and prices, overrides, barcodes, contexts and defaults. Reject omissions with HTTP 400 `UOM_DEFINITION_INVALID` and preserve the entire prior configuration.
2. Independently test 48 current pieces, six reserved pieces, a historical 24-piece movement with zero closing stock, and a historical 8.400 KWD invoice. Each attempted replacement returns HTTP 409 `UOM_BASE_LOCKED`.
3. The original base identity, historical quantities, monetary values and reservations remain unchanged in every refusal.

**FR-011 — Deactivation and historical references**

An authorised user MUST be able to deactivate a conversion without removing its historical references.

**Acceptance criteria**

1. Deactivate the carton after a 24-piece sale for 8.400 KWD. The historical invoice and reprint still show one carton, factor 24 and 8.400 KWD.
2. A new carton sale returns HTTP 400 `UOM_UNIT_INACTIVE`.
3. Voiding the original sale restores 24 pieces and reverses its eligible 8.400 KWD.
4. Attempting physical deletion of the referenced mapping returns HTTP 409 `UOM_UNIT_IN_USE`.

**FR-012 — Auditable configuration changes**

Changes to conversion factors, defaults, prices, barcodes and activation status MUST be auditable with the actor, timestamp, previous value and new value.

**Acceptance criteria**

1. An authorised manager changes factor 24 to 20, price 8.400 KWD to 7.800 KWD, barcode `000124` to `000125`, the purchase default and active status. Each change records the correct actor, timestamp, old value and new value.
2. Existing 48-piece stock and a historical 8.400 KWD invoice remain unchanged.
3. An unauthorised change returns HTTP 403 `UOM_PERMISSION_DENIED` and creates no successful configuration-change record.

#### B. Quantity conversion and precision

**FR-013 — Canonical base quantity**

The canonical stock quantity MUST be the entered quantity multiplied by the applicable conversion factor. For weighed goods use the validated measurement (FR-038). Convert a split order line once at parent level and distribute that exact physical total under FR-040.

**Acceptance criteria**

1. Purchasing two W cartons calculates `2 × 24 = 48` pieces for 12.000 KWD.
2. Consuming 250 g of F calculates `250 × 0.001 = 0.250` kg at 0.300 KWD.
3. Submitting 47 base pieces for the two-carton purchase returns HTTP 400 `UOM_BASE_QTY_MISMATCH`.

**FR-014 — Base-unit inventory records**

All stock balances, reservation quantities, minimum-stock thresholds and physical stock movements MUST be expressed in the item's base unit.

**Acceptance criteria**

1. Starting with 48 pieces, reserve one carton, set minimum stock to 12 pieces and sell five unreserved pieces for 1.750 KWD.
2. The resulting physical balance is 43 pieces, reservations are 24 pieces, minimum stock is 12 pieces and available stock is 19 pieces.
3. The sale movement represents five pieces under the existing direction convention. The cost change is 1.250 KWD.

**FR-015 — Authoritative conversion source**

The server MUST derive the conversion factor from the authorised item-unit configuration or an existing document snapshot. A client-supplied factor is never authoritative.

**Acceptance criteria**

1. A request selecting W's carton without a supplied factor resolves to 24 pieces and 8.400 KWD.
2. Supplying factor 12 against that mapping returns HTTP 400 `UOM_FACTOR_MISMATCH`.
3. After a current factor change to 20, an accepted historical carton worth 8.400 KWD still resolves to 24 pieces.
4. An incomplete required historical snapshot returns HTTP 400 `UOM_SNAPSHOT_INVALID`.

**FR-016 — Exact arithmetic**

Quantity conversion MUST use exact decimal or rational arithmetic. Floating-point arithmetic MUST NOT determine persisted converted quantities or financial amounts.

**Acceptance criteria**

1. Aggregate ten entries of 0.100 kg against F. The result is exactly 1.000 kg and 1.200 KWD.
2. Convert 2.5000 g using factor 0.001. The intermediate result remains exactly 0.0025 kg with a cost of 0.010 KWD at 4.000 KWD/kg.
3. A carton costing 10.000 KWD divided across 24 pieces produces a stored 0.417 KWD base cost while preserving the original 10.000 KWD amount.

**FR-017 — Inventory precision and range**

Converted inventory quantities MUST fit the existing `numeric(12,3)` stock precision and range.

**Acceptance criteria**

1. A resulting stock balance of 999,999,999.999 base units is representable.
2. Adding 0.001 to that balance returns HTTP 400 `UOM_QTY_OVERFLOW`. Any associated 0.001 KWD financial change remains unposted.
3. A conversion producing 1,000,000,000.000 base units returns HTTP 400 `UOM_QTY_OVERFLOW`.
4. A final physical quantity of 0.0025 kg returns HTTP 400 `UOM_QTY_NOT_REPRESENTABLE`.

**FR-018 — Owner-selected precision policy**

The system MUST apply Q3 option A. It MUST preserve exact intermediate quantities, aggregate within the same applicable stock-posting operation and refuse an unrepresentable final physical quantity. It MUST request a smaller suitable base unit without rounding or expanding inventory precision. Each commercial snapshot (including a hold, order, quotation, sale, purchase or layaway), receipt component, reservation, fulfilment, return and serial allocation carries an independent physical entitlement. Validate it before aggregation for availability. Only exact consumption intermediates sharing one posting, tenant, location, item and direction can combine before the precision check. Log-only waste has no stock boundary.

**Acceptance criteria**

1. One 2.5000 g portion of P produces an exact 0.0025 kg intermediate and 0.010 KWD cost. Posting returns HTTP 400 `UOM_QTY_NOT_REPRESENTABLE` and leaves 1.000 kg in stock.
2. Two such portions in the same applicable operation produce exactly 0.005 kg, cost 0.020 KWD and leave 0.995 kg.
3. Separate postings, locations or items cannot be combined to conceal an unrepresentable quantity. Each independently unrepresentable posting returns HTTP 400 `UOM_QTY_NOT_REPRESENTABLE`. Two independently returnable sale lines of 0.0025 kg each fail together even though two ingredient contributions of that size in one deduction succeed.
4. A suitable gram-based item can represent 2.500 g exactly. No existing kilogram-based balance is automatically rescaled.

**FR-019 — Quantity validity and physical divisibility**

The system MUST validate quantity increments, physical divisibility, permitted signs and cumulative quantities before committing a transaction.

**Acceptance criteria**

1. A permitted half-carton purchase converts to 12 whole pieces and 3.000 KWD.
2. A 0.1 carton selection with a permitted 0.1 increment and factor 24 produces 2.4 pieces and returns HTTP 400 `UOM_QTY_NOT_DIVISIBLE`.
3. A 0.5 carton selection against increment 1 returns HTTP 400 `UOM_QTY_INCREMENT`.
4. A zero or negative ordinary purchase quantity returns HTTP 400 `UOM_QTY_INVALID`. Existing authorised reversal sign conventions remain valid.
5. A valid individual quantity that causes the resulting balance to exceed 999,999,999.999 returns HTTP 400 `UOM_QTY_OVERFLOW`.

**FR-020 — Aggregate availability**

The system MUST aggregate demand by tenant, stock location and item across all selected units before checking availability.

**Acceptance criteria**

1. One carton and five pieces of W require 29 pieces and total 10.150 KWD. With 48 available, 19 remain.
2. With 28 available, the request returns HTTP 400 `INSUFFICIENT_STOCK` and leaves all 28 pieces unchanged.
3. Ten additional pieces in a different unauthorised warehouse or company cannot satisfy the shortage. The response remains HTTP 400 `INSUFFICIENT_STOCK`.

**FR-021 — Atomic conversion failure**

A conversion failure MUST refuse the complete affected transaction without leaving partial stock, reservation, money or accounting changes.

**Acceptance criteria**

1. Submit a valid W carton worth 8.400 KWD together with an invalid whole-piece conversion of 2.4 pieces.
2. The response is HTTP 400 `UOM_QTY_NOT_DIVISIBLE`. W retains 48 pieces, reservations remain zero and all posted monetary changes are 0.000 KWD.
3. Repeat with an invalid supplied factor. HTTP 400 `UOM_FACTOR_MISMATCH` produces the same complete rollback.

#### C. Purchasing and supplier quotations

**FR-022 — Purchase-unit selection**

Supplier quotations, purchase orders, purchase receipts and direct purchases MUST allow an authorised purchase unit to be selected. For PO-linked receiving, the accepted source remains authoritative under FR-024. A receipt may use a different eligible purchase unit from the PO, even when the PO requires whole cartons.

**Acceptance criteria**

1. In each supported workflow, select two cartons of W at 6.000 KWD each. The commercial quantity is two cartons, equivalent quantity is 48 pieces and amount is 12.000 KWD.
2. Quotation and order creation alone produce zero stock change. The applicable inventory-posting event adds 48 pieces once.
3. Selecting a sale-only mapping returns HTTP 400 `UOM_CONTEXT_NOT_ALLOWED`.

**FR-023 — Purchase-line presentation**

Purchase entry MUST display the selected quantity, unit, price per selected unit, equivalent base quantity and line total.

**Acceptance criteria**

1. Enter two cartons at 6.000 KWD. The screen displays `2 cartons`, `6.000 KWD/carton`, `48 pieces` and `12.000 KWD`.
2. Change quantity to three cartons. The equivalent updates to 72 pieces and total to 18.000 KWD before posting.
3. Editing the preview leaves the initial 48-piece inventory and 12.000 KWD inventory value unchanged.

**FR-024 — Purchase document transitions**

The purchasing workflow MUST preserve the accepted PO line, factor and price through receiving and invoicing. Store the actual receipt unit and factor separately. Convert to base quantities and prorate the original value using cumulative half-up minor-unit allocation. Assign any remainder to the last quantity. The open PO balance is the unreceived quantity and its unallocated value.

**Acceptance criteria**

1. Convert a quotation of three cartons at 6.000 KWD each through order, receipt and invoice. Every accepted line retains three cartons, factor 24, 72 pieces and 18.000 KWD.
2. Change the current carton factor to 20 after the order is accepted. Receiving the original three cartons still applies 72 pieces and 18.000 KWD.
3. Submitting a conflicting factor of 20 against the original accepted line returns HTTP 400 `UOM_FACTOR_MISMATCH`.
4. **Given** zero stock and one 24-piece carton ordered for 6.000 KWD, **When** staff receive and accept 12 loose pieces, **Then** HTTP 200 records 12 pieces at factor 1 against the unchanged factor-24 PO, adds 12 pieces worth 3.000 KWD and leaves 12 pieces worth 3.000 KWD open. Receiving the last 12 brings stock to 24 and value to 6.000 KWD.
5. **Given** the first 12 pieces received, **When** staff request 13 more, **Then** HTTP 400 `UOM_RECEIPT_OVER_QUANTITY` leaves 12 in stock and 12 open. In a separate attempt claiming 6.000 KWD for the remaining 12, HTTP 400 `UOM_TOTAL_MISMATCH` preserves the same 3.000 KWD balance.

**FR-025 — Partial receiving limits**

Partial receiving MUST enforce the original line's remaining receivable base quantity, including repeated entries for that line in one request. Track received base quantity independently of accepted, invoiced and returned amounts. Invoicing existing receipts consumes no further receiving allowance.

**Acceptance criteria**

1. An order for ten cartons worth 60.000 KWD has received four cartons. The remaining allowance is 144 pieces and 36.000 KWD.
2. Submitting two entries of three cartons each against that line receives exactly 144 pieces and exhausts the allowance.
3. Submitting three and four cartons instead returns HTTP 400 `UOM_RECEIPT_OVER_QUANTITY`. The original 96 received pieces remain unchanged.

**FR-026 — Received, accepted and rejected quantities**

Received, accepted and rejected quantities MUST remain distinguishable in the selected unit and their corresponding base quantities.

**Acceptance criteria**

1. Receive five cartons at 6.000 KWD each. Accept four and reject one.
2. The receipt records 120 received pieces worth 30.000 KWD, 96 accepted pieces worth 24.000 KWD and 24 rejected pieces worth 6.000 KWD.
3. Declaring five received, four accepted and two rejected returns HTTP 400 `UOM_RECEIPT_MISMATCH`.
4. Accept three pieces with an inclusive 1.000 KWD total, 0.950 subtotal and two recorded tax components of 0.030 and 0.020, eligible cost 0.950. Change the tax template before billing one then two. The two invoices reproduce 0.317 + 0.633 subtotal, 0.010 + 0.020 and 0.007 + 0.013 tax, and 0.950 combined cost. Submission and cancellation use these saved shares. Repeat with an applicable discount and verify exact exhaustion by component, excluding rejected units.

**FR-027 — Accepted inventory only**

Only accepted quantities that the existing workflow posts to inventory MUST affect stock.

**Acceptance criteria**

1. From zero stock, receive five cartons and accept four. The resulting stock is 96 pieces and the accepted cost contribution is 24.000 KWD.
2. Rejecting all five cartons leaves zero stock and 0.000 KWD inventory cost contribution.
3. A quotation for the same 120 pieces and 30.000 KWD produces no stock movement.

**FR-028 — Prevent duplicate stock increases**

Creating an invoice for stock already received MUST NOT add that stock a second time. Existing `STOCK_ALREADY_UPDATED` protection MUST remain effective. Every billed quantity and value must be traceable to an accepted source line. Exclude rejected quantities and prevent duplicate billing under retry or concurrent submission. Allow further invoices on the same PO. Total active invoiced base quantity and value per receipt line MUST stay within its received and accepted quantity and value. A combined receive-and-invoice operation must first establish that acceptance atomically.

**Acceptance criteria**

1. Receive four cartons worth 24.000 KWD into an empty warehouse. Stock becomes 96 pieces.
2. Create the corresponding invoice without additional stock posting. Stock remains 96 pieces and the supplier obligation is recorded once.
3. Requesting another inventory update during invoice creation returns HTTP 400 `STOCK_ALREADY_UPDATED`. No duplicate 96-piece movement or 24.000 KWD obligation exists.
4. **Given** ten cartons ordered at 6.000 KWD each and four received and invoiced for 24.000 KWD, **When** six more are received and accepted, then billed on a second invoice, **Then** HTTP 200 leaves 240 pieces in stock, 96 and 144 pieces billed respectively, obligations of 24.000 and 36.000 KWD and zero open quantity. Replaying the same keyed command creates no third obligation.
5. **Given** 96 accepted pieces already billed for 24.000 KWD and 144 still unreceived, **When** a new invoice claims one more piece, **Then** HTTP 400 `UOM_INVOICE_OVER_QUANTITY` preserves stock 96 and liability 24.000 KWD. Apply the same refusal to rejected pieces and repeated entries totalling 145 against 144 newly accepted pieces, preserving stock 240 and the first invoice in the latter case.
6. **Given** both invoices in AC-4, **When** the second receipt-backed invoice is validly cancelled, **Then** HTTP 200 leaves stock 240, active billing 96 pieces for 24.000 KWD and 144 billable for 36.000 KWD. Rebilling them once restores 60.000 KWD without receiving again.
7. **Given** 24 accepted pieces worth 6.000 KWD, **When** a v1 invoice bills 12 pieces for 3.000 KWD and is retried with the same `Idempotency-Key`, **Then** HTTP 200 returns the original invoice. Stock remains 24 and 12 pieces worth 3.000 KWD remain billable. A changed payload under that key or a missing key gives HTTP 400 `UOM_SNAPSHOT_INVALID`. A new key claiming 6.000 KWD for the remaining 12 gives HTTP 400 `UOM_TOTAL_MISMATCH`. Each refusal preserves the balance. After seven-day cache cleanup the same key still returns that invoice, even after cancellation. Reuse with changed input still fails. Cancellation releases the allocation once and only a distinct command may rebill it.

**FR-029 — Purchase cancellation, reversal and supplier returns**

Purchase cancellation, reversal and supplier returns MUST use the original converted quantities and applicable historical amounts. Compatible different-unit supplier returns apply Q2 option A. Invoice cancellation reverses only its own postings. For a physical supplier return, follow `purchase_receipt_item_id` when the receipt posted stock. A receipt-backed invoice with `stock_posted=false` still supports returning three of its 24 posted pieces for 0.750 KWD. A source that never posted stock cannot cause a physical reversal.

**Acceptance criteria**

1. Purchase two cartons of 24 for 12.000 KWD. Change the current factor to 20. Returning one original carton removes 24 pieces and adjusts the supplier by 6.000 KWD.
2. Returning three individual pieces against the original purchase removes three pieces and adjusts the supplier by 0.750 KWD.
3. In an independent full cancellation, reverse all 48 pieces and the eligible 12.000 KWD.
4. Attempting to return 49 pieces against the original 48 returns HTTP 400 `UOM_SUPPLIER_RETURN_OVER_QUANTITY`.
5. Naming a different accessible purchase's source line returns HTTP 400 `UOM_RETURN_LINE_MISMATCH`.
6. DELETE removes only an eligible unposted, unpaid, unlinked draft. Refuse physical deletion of pending, posted, billed or source-linked documents with the existing HTTP 400 state protection. Cancel an eligible linked invoice instead. Preserve its lines, serial, cost, movement and replay evidence, restore only its billing allowance and reverse only its own effects once. Retry cannot erase history or release the claim again.

**FR-030 — Comparable supplier quotations**

Supplier quotation comparison MUST compare equivalent costs per base unit while retaining each supplier's quoted packaging, quantity and amount.

**Acceptance criteria**

1. Supplier A quotes one carton of 24 for 6.000 KWD. Supplier B quotes two packs of 12 at 2.880 KWD each.
2. The comparison shows A at 0.250 KWD per piece and B at 0.240 KWD per piece. B's original quote remains two packs and 5.760 KWD.
3. Comparing quotations changes neither the 48-piece stock balance nor its 12.000 KWD inventory value.
4. An unconfigured supplier unit returns HTTP 400 `UOM_INCOMPATIBLE_UNIT` when conversion is requested.

**FR-031 — Supplier cost history**

Supplier cost history and cumulative supplier purchase quantities MUST distinguish the supplier's original pricing unit from the item's base-unit cost and quantity.

**Acceptance criteria**

1. Purchase two cartons for 12.000 KWD and subsequently 12 pieces for 3.000 KWD from the same supplier.
2. Cumulative purchased quantity is 60 base pieces. The equivalent last cost is 0.250 KWD per piece.
3. Purchase history displays the original two cartons at 6.000 KWD each and 12 pieces at 0.250 KWD each, totalling 15.000 KWD.

#### D. Sales and POS

**FR-032 — Sale-unit selection**

POS and ordinary sale entry MUST allow selection of an active sale unit for an eligible item.

**Acceptance criteria**

1. W offers a piece at 0.350 KWD and a carton of 24 at 8.400 KWD in both sale interfaces.
2. Selecting a carton against 48 pieces displays 24 equivalent pieces and permits checkout.
3. Selecting an inactive carton returns HTTP 400 `UOM_UNIT_INACTIVE`. Selecting a purchase-only carton returns HTTP 400 `UOM_CONTEXT_NOT_ALLOWED`.

**FR-033 — Refresh commercial and physical quantities**

Changing the selected unit MUST refresh the applicable price, equivalent base quantity, available quantity and line total.

**Acceptance criteria**

1. With 48 available pieces, one piece displays 0.350 KWD, one base piece and 48 available pieces.
2. Changing the selection to one carton displays 8.400 KWD, 24 base pieces and availability equivalent to two cartons.
3. Changing quantity to two cartons displays 48 pieces and 16.800 KWD. No stock changes occur before checkout.

**FR-034 — Independent sale-line units**

A sale line MUST retain its selected unit independently of other lines for the same item.

**Acceptance criteria**

1. Add one WD carton at 7.800 KWD and five WD pieces at 0.350 KWD. Both lines retain their own unit identity, factor and quantity.
2. Editing the piece line to four pieces leaves the carton unchanged. Combined demand becomes 28 pieces and total becomes 9.200 KWD.
3. Completing from 48 pieces leaves 20 pieces.

**FR-035 — Commercially distinct cart lines**

The POS MUST NOT merge lines whose unit, conversion snapshot, price or other commercially significant attributes differ.

**Acceptance criteria**

1. One carton at 7.800 KWD and five pieces at 0.350 KWD remain two lines representing 29 pieces and 9.550 KWD.
2. Two authorised one-piece lines priced at 0.350 and 0.300 KWD remain separate and total 0.650 KWD.
3. Two valid carton snapshots representing 24 and 20 pieces remain separate. At 8.400 and 7.000 KWD respectively, they represent 44 pieces and 15.400 KWD.

**FR-036 — Authorised sale-unit prices**

The server MUST validate the selected unit price against the applicable catalogue, unit pricing and existing price-override permissions. Q1 option A applies.

**Acceptance criteria**

1. W accepts 8.400 KWD for one carton. WD accepts its explicit 7.800 KWD price without treating the configured price as an unauthorised override.
2. A cashier lacking rate-change permission who submits 7.000 KWD for W's carton receives HTTP 403 `RATE_CHANGE_NOT_ALLOWED`.
3. An authorised override to 7.000 KWD retains 24 physical pieces and records the actual 7.000 KWD commercial amount.
4. A negative configured price returns HTTP 400 `UOM_PRICE_INVALID`.

**FR-037 — Consistent checkout, stock and cost**

Checkout, stock deduction, stock movements and cost-of-goods calculations MUST use the same validated base quantity.

**Acceptance criteria**

1. Sell one carton and five pieces of W. Validation and movements account for exactly 29 pieces.
2. Stock falls from 48 to 19, revenue is 10.150 KWD and cost of goods sold is 7.250 KWD.
3. A submitted base quantity of 28 for the same sale returns HTTP 400 `UOM_BASE_QTY_MISMATCH`.
4. Sell 24 pieces at a cost of 0.250 KWD each. After a purchase changes the current cost to 0.400, return three. The original line retains 6.000 KWD COGS, the return reverses 0.750 and 5.250 remains for 21 pieces in reports and future reversals. Cancelling the return restores 6.000. A fresh full void reverses exactly 6.000 once.

**FR-038 — Weighed sale processing**

A weighed sale MUST derive its physical quantity from the validated measurement and its configured measurement unit. The system MUST NOT multiply an already weighted price by the same weight a second time.

**Acceptance criteria**

1. A quantity-one weighed line for M measuring 0.350 kg at 2.400 KWD/kg charges 0.840 KWD and reduces stock from 5.000 to 4.650 kg.
2. A supported 350 g measurement produces the same 0.350 kg deduction and 0.840 KWD charge. Carry the exact 0.0024 KWD/g rate through multiplication. Using 0.002 KWD/g and charging 0.700 KWD fails acceptance.
3. A missing, zero or negative required weight returns HTTP 400 `UOM_MEASUREMENT_INVALID`.
4. A submitted total of 0.294 KWD arising from applying the weight twice returns HTTP 400 `UOM_TOTAL_MISMATCH`.

**FR-039 — Weighable-item eligibility**

The existing `is_weighable` permission MUST remain authoritative for scale-based pricing.

**Acceptance criteria**

1. With `is_weighable` enabled, M accepts 0.350 kg for 0.840 KWD.
2. With `is_weighable` disabled, an attempted scale-priced 0.350 kg line returns HTTP 400 `UOM_NOT_WEIGHABLE`. Stock remains 5.000 kg and no 0.840 KWD charge is posted.
3. Selecting an otherwise eligible ordinary unit remains governed by its existing sale permissions.

**FR-040 — Existing POS restrictions**

Existing modifier, discount, tax, serial-number, split-bill and POS profile restrictions MUST remain effective after unit selection. For separate bills, staff MUST allocate whole pieces of an indivisible line explicitly. Each bill owns its allocated pieces and the refund entitlement for them. Retain its commercial share independently.

**Acceptance criteria**

1. An authorised 0.400 KWD discount on an 8.400 KWD carton produces an 8.000 KWD pre-tax amount. A configured 5% exclusive tax produces 0.400 KWD tax and an 8.400 KWD total. Physical demand remains 24 pieces.
2. With discounts disabled, the same discount returns HTTP 403 `DISCOUNT_NOT_ALLOWED`.
3. An invalid required modifier selection returns HTTP 400 `MODIFIER_SELECTION_INVALID`.
4. Splitting the valid 8.400 KWD bill into two 4.200 KWD payments consumes 24 pieces once. A payment split creates no new physical entitlement. For separate restaurant invoices preserve the commercial fractions and independently reversible physical allocations.
5. A serial-numbered carton with eleven of twelve required serials returns HTTP 400 `UOM_SERIAL_COUNT_MISMATCH`.
6. **Given** five pieces in stock and a 6.000 KWD five-piece carton split equally in money, **When** staff assign two pieces to A and three to B and issue both bills, **Then** HTTP 200 records 3.000 KWD per bill and two and three pieces respectively, leaving zero stock. Returning one B piece restores one and refunds 1.000 KWD to B alone. A retains two pieces and 3.000 KWD of entitlement. At 0.250 KWD cost per piece, A owns 0.500 and B owns 0.750 KWD COGS. B’s refund reverses 0.250 cost, leaving 0.500 on B and 0.500 on A.
7. **Given** the unissued split in AC-6, **When** staff allocate 2.5 pieces each, **Then** HTTP 400 `UOM_QTY_NOT_DIVISIBLE` leaves five pieces and 0.000 KWD posted. Missing allocations give HTTP 400 `UOM_SNAPSHOT_INVALID` and totals of four or six give HTTP 400 `UOM_BASE_QTY_MISMATCH` with the same rollback.
8. **Given** the issued bills before returns, **When** A claims B’s line, **Then** HTTP 400 `RETURN_LINE_NOT_IN_SALE` leaves stock zero and both 3.000 KWD bills unchanged. Claiming three against A’s own two gives HTTP 400 `RETURN_ITEM_OVER_QUANTITY` with zero refunded.
9. **Given** both bills issued and no returns, **When** A is voided and reissued, **Then** HTTP 200 restores two pieces and reverses 3.000 KWD once, then consumes two and records 3.000 KWD once. Replay leaves stock zero. Only the replacement owns those two pieces. B retains three. With the AC-6 costs, reverse and reissue A’s 0.500 KWD only, including when current cost changes. A concurrent replacement issue can consume that allocation at most once.

**FR-041 — Physical serial allocation**

Serial-number requirements MUST be evaluated against the number of physical base units being allocated or returned. At purchase receipt or direct stock posting, one S carton requires twelve distinct eligible serials for the tenant, item and location. Reject shortages, duplicates and foreign serials without partial writes. After a factor change, supplier returns remove only the selected original serials and an independent full cancellation reverses all twelve once. Receipt-backed billing creates no additional serials.

**Acceptance criteria**

1. Selling one S carton for 120.000 KWD assigns exactly twelve distinct eligible serial numbers and leaves zero devices in stock.
2. Returning three eligible devices restores the corresponding three serials and refunds 30.000 KWD.
3. Supplying eleven serials for the carton returns HTTP 400 `UOM_SERIAL_COUNT_MISMATCH`.
4. Supplying twelve entries containing an ineligible or duplicate serial returns HTTP 400 `UOM_SERIAL_INVALID`.
5. A permitted commercial increment resulting in 1.2 devices returns HTTP 400 `UOM_QTY_NOT_DIVISIBLE`.
6. Protect a permitted split payment for one S carton. Eleven available devices cause the existing HTTP 409 `SPLIT_SERIAL_UNAVAILABLE` before protection. With twelve, protect and approve, then issue five devices to the first bill, reserving seven for the second bill until its issue. Recheck availability before issue. Losing a required serial prevents issue. Retrying a successful issue creates no duplicate reservation, charge or serial movement.

**FR-042 — Historical commercial presentation**

Receipts, invoices, document details and reprints MUST display the unit and price that applied when the transaction was recorded.

**Acceptance criteria**

1. Record one WD carton and five pieces for 9.550 KWD. All four views show one carton at 7.800 KWD and five pieces at 0.350 KWD.
2. Change the current carton factor to 20 and price to 7.000 KWD. Reprints still show the original 24-piece carton, original price and 9.550 KWD total.
3. Reprinting leaves the closing 19 pieces and all financial balances unchanged.

#### E. Held sales, layaways and sales orders

**FR-043 — Held-sale conversion metadata**

Held-sale cart data MUST retain the selected unit identity, conversion factor, entered quantity and converted base quantity.

**Acceptance criteria**

1. Hold one WD carton against 30 pieces. Reopening returns its mapping identity, factor 24, entered quantity 1, base quantity 24 and price 7.800 KWD.
2. The held document accounts for 24 pieces without a completed sale or drawer posting.
3. An inconsistent structured hold claiming 12 base pieces returns HTTP 400 `UOM_BASE_QTY_MISMATCH`.

**FR-044 — Consistent reservation readers**

All reservation readers, including checkout and layaway completion, MUST interpret held quantities using the same base-unit calculation.

**Acceptance criteria**

1. With 30 physical pieces and a 24-piece hold worth 8.400 KWD, competing checkout and layaway completion each calculate six available pieces.
2. An independent seven-piece sale worth 2.450 KWD returns HTTP 400 `INSUFFICIENT_STOCK`.
3. An independent six-piece sale worth 2.100 KWD succeeds. The remaining 24 physical pieces remain accounted for by the hold.
4. Repeat AC-1 for work-order creation and insurance-estimate conversion. A competing seven-piece part cannot reserve seven. For that part alone expect HTTP 400 and no work order or part. Preserve the estimate skip and partial-conversion rules. Six succeed in independent fixtures. Replacing a qualifying own commitment counts it once. The unrelated hold remains 24.

**FR-045 — Hold resumption**

Resuming a held sale MUST preserve the captured conversion and exclude that hold from competing reservations.

**Acceptance criteria**

1. Resume a 24-piece, 8.400 KWD hold against 30 physical pieces. Checkout permits its own 24-piece demand and leaves six pieces.
2. Changing the current factor to 20 before resumption does not change the accepted 24-piece snapshot.
3. If a separate valid reservation leaves fewer than 24 pieces available to that resumed sale, completion returns HTTP 400 `INSUFFICIENT_STOCK` and preserves the hold.

**FR-046 — Layaway processing**

Layaway creation and completion MUST preserve the agreed unit, quantity and price while applying the appropriate base quantity to availability, stock and cost calculations.

**Acceptance criteria**

1. Create a two-carton company layaway for 16.800 KWD against 72 pieces. Persist demand of 48 pieces. Creation leaves warehouse stock at 72 and reserved quantity at zero. Resolve the warehouse and check availability at completion.
2. Complete the layaway after a current factor change to 20. The resulting invoice preserves two cartons, 48 pieces and 16.800 KWD.
3. Stock becomes 24 pieces and cost of goods sold is 12.000 KWD exactly once. No warehouse reservation remains.
4. If competing commitments leave only 47 pieces available at a required availability check, the response is HTTP 400 `INSUFFICIENT_STOCK`.

**FR-047 — Sales-order lifecycle**

Sales-order confirmation, partial invoicing, cancellation and invoice reversal MUST reserve, fulfil and release the corresponding base quantities.

**Acceptance criteria**

1. Confirm three W cartons against 96 pieces. The order represents 72 reserved pieces and 25.200 KWD.
2. Invoice one carton. Physical stock becomes 72 pieces, fulfilled quantity becomes 24 and reserved quantity becomes 48. The invoice totals 8.400 KWD.
3. Void that invoice while the order remains eligible. Restore 24 physical pieces, reverse 8.400 KWD and restore the original 72-piece reservation.
4. Cancel the unfulfilled order. Reserved quantity becomes zero and physical stock remains 96 pieces.
5. Repeated cancellation or replay produces no second release or monetary reversal.

**FR-048 — Original order-line fulfilment**

Fulfilment MUST be tracked against the original order line. Different lines of the same item MUST NOT consume each other's remaining quantity.

**Acceptance criteria**

1. Confirm one carton at 7.800 KWD and five pieces at 0.350 KWD on separate lines. Total reservation is 29 pieces and order value is 9.550 KWD.
2. Fulfil three pieces against the piece line. Its remaining allowance is two pieces and 0.700 KWD. The carton line retains 24 pieces and 7.800 KWD.
3. Attempting to fulfil another three pieces against the piece line returns HTTP 400 `UOM_FULFILMENT_OVER_QUANTITY`, even though the carton line remains open.

**FR-049 — Preserve reservation and deduction timing**

This station MUST preserve the existing timing of reservations and stock deductions for each workflow.

**Acceptance criteria**

1. A held carton worth 8.400 KWD against 30 pieces reduces competing availability to six without immediately deducting 24 physical pieces.
2. Completing the held transaction deducts exactly 24 pieces and records one 8.400 KWD sale.
3. Cancelling an unfulfilled carton reservation releases 24 pieces without producing a sale or a 6.000 KWD cost-of-goods posting.
4. Verify layaway and sales-order lifecycle events against their existing posting rules using a two-carton, 48-piece, 16.800 KWD document.

#### F. Returns, cancellations and historical documents

**FR-050 — Exact return origin**

Every new return line MUST identify its original sale or purchase line.

**Acceptance criteria**

1. Returning three pieces against an identified 7.800 KWD carton of 24 restores three pieces and allocates 0.975 KWD to that exact line.
2. Omitting the source line returns HTTP 400 `UOM_ORIGINAL_LINE_REQUIRED`.
3. Naming an accessible line from another sale returns HTTP 400 `RETURN_LINE_NOT_IN_SALE`.
4. Naming a mismatched accessible purchase line returns HTTP 400 `UOM_RETURN_LINE_MISMATCH`.
5. A foreign-tenant line returns HTTP 400 `UOM_REFERENCE_INVALID`. Exercise AC-1–5 through the two new read-only return previews as applicable and through posting. Both previews enforce posting permissions and branch scope. An inaccessible source gives `400 UOM_REFERENCE_INVALID`, a missing permission `403 UOM_PERMISSION_DENIED`. No allowance or counter changes on preview.

**FR-051 — Remaining physical return allowance**

Return eligibility MUST be calculated from the original base quantity less all previously accepted, non-cancelled return quantities for that line.

**Acceptance criteria**

1. A 24-piece carton sold for 7.800 KWD with 20 pieces already returned retains four pieces and 1.300 KWD.
2. A five-piece return returns HTTP 400 `RETURN_ITEM_OVER_QUANTITY`.
3. Cancelling a previously accepted three-piece return restores three pieces and 0.975 KWD to the eligible allowance, subject to the original transaction state.
4. A return against an exhausted line with another eligible line returns HTTP 400 `RETURN_ITEM_ALREADY_RETURNED`.
5. A return against a completely returned sale returns HTTP 400 `SALE_FULLY_RETURNED`.

**FR-052 — Different-unit returns**

The system MUST apply Q2 option A. Compatible configured return units are allowed, with physical eligibility evaluated in base units.

**Acceptance criteria**

1. Return three bottles against a 7.800 KWD carton of 24. Restore three pieces and refund 0.975 KWD without requiring a complete carton.
2. Return six bottles against an original 6.000 KWD supplier carton. Remove six pieces and adjust the supplier by 1.500 KWD.
3. Returning an unconfigured litre unit against the bottle line returns HTTP 400 `UOM_INCOMPATIBLE_UNIT`.
4. A new alternative return selection using an inactive mapping returns HTTP 400 `UOM_UNIT_INACTIVE`. Reversing the original historical unit remains possible.

**FR-053 — Original financial allocation**

A permitted different-unit return MUST calculate its financial entitlement from the original line's stored amounts, discounts, tax and previous refunds.

**Acceptance criteria**

1. A carton priced at 8.400 KWD receives a 0.400 KWD discount and 0.400 KWD exclusive tax. Its recorded total is 8.400 KWD for 24 pieces.
2. Return six pieces. Allocate 2.100 KWD of gross price, 0.100 KWD discount and 0.100 KWD tax. The refund is 2.100 KWD.
3. The remaining 18-piece entitlement is 6.300 KWD, including the remaining eligible tax and discount allocations.
4. A submitted refund total inconsistent with the calculated entitlement returns HTTP 400 `UOM_TOTAL_MISMATCH`.

**FR-054 — Independence from current prices**

A return MUST NOT use the current catalogue selling price or a replacement packaging price to determine the original refund entitlement.

**Acceptance criteria**

1. Sell a carton of 24 at 7.800 KWD. Subsequently change the piece price to 0.500 KWD and carton price to 9.000 KWD.
2. Returning three original pieces refunds exactly 0.975 KWD and restores three pieces.
3. A client claiming 1.500 KWD for that return receives HTTP 400 `UOM_TOTAL_MISMATCH`.

**FR-055 — Exact partial refunds and final reconciliation**

Partial financial allocations MUST use exact minor-unit arithmetic. The final eligible return MUST reconcile the remaining refundable amount without exceeding the original entitlement. After cancellation, retain the actual allocations of active returns. For each component magnitude, clamp the cumulative target less the amount already allocated to the range from zero through the remaining entitlement. Assign the full residual on exhaustion. Apply direction only after allocation.

**Acceptance criteria**

1. A 10.000 KWD carton represents 24 pieces. Returning one piece refunds 0.417 KWD.
2. Returning the remaining 23 pieces refunds exactly 9.583 KWD. Total restored quantity is 24 and cumulative refunds are exactly 10.000 KWD.
3. Exercise repeated partial returns with different group sizes. At every step cumulative refunds remain at or below 10.000 KWD. Include nonconsecutive cancellations where prior rounding exceeds the next cumulative target. Neither party receives a negative allocation.
4. A further return after full reconciliation returns HTTP 400 `SALE_FULLY_RETURNED`.

**FR-056 — Historical physical reversals**

Sale voids, purchase reversals and cancelled returns MUST reverse the actual historical physical quantity associated with the affected line.

**Acceptance criteria**

1. Void one original 24-piece sale worth 8.400 KWD after the current factor changes to 20. Restore 24 pieces and reverse 8.400 KWD.
2. Reverse an original two-carton purchase worth 12.000 KWD. Remove 48 pieces and reverse the eligible 12.000 KWD.
3. Cancel a three-piece customer return originally refunding 0.975 KWD. Reverse its three-piece restoration and its 0.975 KWD refund effect.
4. No reversal applies the current factor to a quantity already stored in base units.

**FR-057 — Existing financial protections**

Existing tender-level refund caps, shift requirements, loyalty reversal rules and accounting protections MUST remain effective.

**Acceptance criteria**

1. For a 7.800 KWD sale paid with 2.000 KWD cash and 5.800 KWD card, a full refund allocating 3.000 KWD cash returns HTTP 400 `REFUND_SPLIT_OVER_CAP`.
2. A permitted refund of 2.000 KWD cash and 5.800 KWD card restores 24 pieces and reverses the corresponding eligible loyalty and accounting effects once.
3. A cash operation without the required open shift returns HTTP 400 `OPEN_SHIFT_REQUIRED`. A specifically named closed shift returns HTTP 409 `SHIFT_NOT_OPEN`.
4. A mandatory posting blocked by missing ledger accounts returns HTTP 400 `GL_ACCOUNTS_MISSING`. The 24-piece stock and 7.800 KWD refund effects remain uncommitted.

**FR-058 — Immutable accepted snapshots**

Changing or deactivating an item-unit mapping MUST NOT change posted transactions or accepted historical document snapshots.

**Acceptance criteria**

1. Record a 24-piece, 8.400 KWD carton invoice and an accepted two-carton order worth 16.800 KWD.
2. Change the factor to 20, set a 7.000 KWD selling price and deactivate the mapping.
3. The invoice remains 24 pieces and 8.400 KWD. The order remains 48 pieces and 16.800 KWD.
4. A new sale using the inactive mapping returns HTTP 400 `UOM_UNIT_INACTIVE`.

#### G. Money and costing

**FR-059 — Base-unit catalogue money**

`items.cost_price` and `items.selling_price` MUST continue to represent amounts per base unit.

**Acceptance criteria**

1. Purchase two cartons for 12.000 KWD against zero stock. The resulting 48 pieces have a stored base cost of 0.250 KWD.
2. Set an explicit carton sale price of 7.800 KWD. The base selling price remains 0.350 KWD.
3. Selling one piece records 0.350 KWD revenue, 0.250 KWD cost and leaves 47 pieces.

**FR-060 — Commercial unit price**

A document's unit price MUST represent the price of its selected commercial unit, subject to the existing weighed-line convention.

**Acceptance criteria**

1. A purchase of two cartons stores quantity 2, unit price 6.000 KWD, factor 24, base quantity 48 and total 12.000 KWD.
2. A sale of one WD carton stores quantity 1, unit price 7.800 KWD and base quantity 24.
3. A weighed line using the existing quantity-one convention stores the validated 0.350 kg measurement and 0.840 KWD commercial charge.

**FR-061 — Optional alternative-unit selling price**

The system MUST support Q1 option A. An explicit alternative-unit selling price takes precedence. Without an override, the applicable selling price is the base selling price multiplied by the conversion factor. Retain the exact rate and its source through pricing, snapshots, replay and reprints. Multiply by the entered quantity or validated measurement before rounding the line once. A rounded display rate never determines a total.

**Acceptance criteria**

1. A 24-piece carton with base selling price 0.350 KWD and no override derives 8.400 KWD.
2. Setting an explicit 7.800 KWD carton price changes only the carton price. The physical quantity remains 24.
3. Clearing the override restores 8.400 KWD.
4. Where zero-priced items are permitted, an explicit 0.000 KWD price remains zero and still consumes 24 pieces.
5. A negative explicit price returns HTTP 400 `UOM_PRICE_INVALID`.

**FR-062 — Authoritative purchase value**

A purchase line's cost contribution MUST use its original eligible purchase value and converted base quantity. The system MUST NOT reconstruct that value by multiplying a rounded base-unit cost by the converted quantity. Station 6.1 MUST persist the exact source amount, quantity and posting lineage for station 6.2 (spec 025).

**Acceptance criteria**

1. Purchase one carton containing 24 pieces for 10.000 KWD against zero stock.
2. The stored unit cost rounds to 0.417 KWD. The purchase, supplier obligation and eligible purchase cost contribution each remain 10.000 KWD.
3. Full reversal removes 24 pieces and reverses 10.000 KWD.
4. A client submitting 10.008 KWD as the reconstructed original total receives HTTP 400 `UOM_TOTAL_MISMATCH`.
5. **Given** zero stock and the 10.000 KWD carton, **When** a receipt adds 24 pieces and its invoice is saved and reloaded in 6.1, **Then** HTTP 200 preserves 10,000 fils and 24 pieces as the exact basis (0.41666… KWD each, displayed 0.417), one 10.000 KWD obligation and no new rounding journal. See the separate spec 025 acceptance cases below.

**FR-063 — Weighted-average costing**

Existing weighted-average costing MUST use the previous stock in base units, the previous base-unit cost, the eligible incoming line value and the incoming base quantity.

**Acceptance criteria**

1. Start with 24 pieces at 0.200 KWD each, representing 4.800 KWD.
2. Receive one carton of 24 for 6.000 KWD.
3. Combined quantity is 48 pieces and combined value is 10.800 KWD. The resulting weighted-average cost is exactly 0.225 KWD per piece.
4. An unposted quotation for another 24 pieces at 6.000 KWD does not change that cost or balance.

**FR-064 — Comparable cost history**

Purchase cost history and supplier last-cost records used for cost comparison MUST store or expose the equivalent cost per base unit.

**Acceptance criteria**

1. Purchasing one carton of 24 for 6.000 KWD records or exposes 0.250 KWD per piece and retains the original carton price.
2. A later carton of 24 for 10.000 KWD exposes 0.417 KWD at stored KWD precision and retains the original 10.000 KWD amount.
3. History identifies the corresponding 24-piece receipt for each purchase and distinguishes its cost from the item's weighted-average cost.

**FR-065 — Converted cost calculations**

Cost of goods sold, recipe costing and waste costing MUST use the converted base quantity and the applicable base-unit cost.

**Acceptance criteria**

1. Selling one W carton deducts 24 pieces and records 6.000 KWD cost of goods sold.
2. Four 250 g flour portions consume 1.000 kg and cost 1.200 KWD.
3. Logging 100 g of flour records 0.120 KWD waste cost with no additional stock deduction.
4. A weighed 0.350 kg sale of M records 0.420 KWD cost.

**FR-066 — Constitutional money arithmetic**

All financial calculations MUST follow Constitution II. Money is stored at scale 3, calculated using exact minor units and rounded half-up per line to the currency's minor unit.

**Acceptance criteria**

1. A 0.5 increment applied to a 0.335 KWD price produces an exact 0.1675 KWD amount and rounds to 0.168 KWD.
2. Two separate such lines total 0.336 KWD after line rounding. For a factor-two mapping, they consume two physical base units in total.
3. A 10.000 KWD carton of 24 preserves its original 10,000 fils and its stored base cost is 417 fils.
4. No persisted financial calculation depends on binary floating-point rounding.

**FR-067 — Currency-specific precision**

KWD, BHD and OMR MUST retain three currency decimals. SAR, AED and QAR MUST retain two. Existing authorised dealership import-currency rules remain unchanged.

**Acceptance criteria**

1. An exact commercial line calculation of 1.2345 in KWD, BHD and OMR rounds to 1.235 in each currency.
2. An exact commercial line calculation of 1.235 in SAR, AED and QAR rounds to 1.24 in each currency.
3. One carton of 24 consumes exactly 24 pieces regardless of currency. A KWD carton at 8.400 KWD remains 8.400 KWD.
4. Repeat an existing authorised dealership import purchase with a configured unit and preserve its existing permitted currency and converted physical quantity. No new foreign-currency eligibility is introduced. Link a USD CIF record through `vehicle_imports.purchase_order_id` to an authorised PO with a configured unit. Verify the PO snapshot and receipt quantity independently of the import currency. Ordinary purchases remain in company currency.

**FR-068 — Server-calculated totals**

The server MUST calculate and validate financial totals independently of the client.

**Acceptance criteria**

1. One WD carton and five pieces produce an independently calculated 9.550 KWD total and 29-piece demand.
2. Submitting 9.549 KWD or 9.551 KWD returns HTTP 400 `UOM_TOTAL_MISMATCH`.
3. Stock remains 48 pieces, and customer, drawer and ledger changes remain 0.000 KWD.
4. A valid 9.550 KWD submission leaves 19 pieces and records exactly 9.550 KWD.

**FR-069 — Exactly-once financial effects**

Unit conversion MUST NOT introduce duplicate customer, supplier, cash drawer or general-ledger postings.

**Acceptance criteria**

1. A cash sale of one W carton records one 8.400 KWD customer-sale amount, one 8.400 KWD drawer increase and one 24-piece deduction.
2. With automatic posting enabled, its eligible ledger posting occurs exactly once. With automatic posting disabled, no duplicate ledger posting occurs.
3. A receipt followed by its invoice records one 48-piece inventory increase and one 12.000 KWD supplier obligation.
4. Replaying the same accepted operation under the existing duplicate-submission protection produces zero additional pieces and 0.000 KWD additional financial effect.

#### H. Barcodes and lookup

**FR-070 — Optional unit barcode**

A tenant MUST be able to associate a distinct barcode with an active item-unit mapping. Deactivation retains the existing claim under FR-073. A visible inactive match returns HTTP 400 `UOM_UNIT_INACTIVE`. An invisible match remains indistinguishable from a missing code. Reuse requires explicit authorised, audited clearing or reassignment under FR-071.

**Acceptance criteria**

1. Assign `000124` to WD's carton. Scanning selects one carton, 24 pieces and 7.800 KWD.
2. Leaving another mapping without a barcode remains valid and permits manual selection.
3. Assigning a barcode to an inactive mapping for new use returns HTTP 400 `UOM_UNIT_INACTIVE`.
4. Configuration alone leaves 48 pieces and 12.000 KWD inventory value unchanged.

**FR-071 — Existing item barcode compatibility**

Existing item barcodes MUST continue to resolve to the item's base unit unless an explicit authorised reassignment is made.

**Acceptance criteria**

1. The existing `000123` item barcode resolves to one piece at 0.350 KWD after a carton mapping is added.
2. A separate `000124` carton barcode resolves to 24 pieces and 7.800 KWD.
3. An unauthorised reassignment returns HTTP 403 `UOM_PERMISSION_DENIED`. Both original lookups remain unchanged.
4. An authorised reassignment preserves an unambiguous lookup and an audit record without changing the 48-piece balance.

**FR-072 — Complete barcode lookup result**

Exact barcode lookup MUST return the item, selected unit, conversion factor, applicable unit price and available stock information.

**Acceptance criteria**

1. With 48 physical pieces and 24 competing reserved pieces, scanning WD's carton returns its item identity, carton mapping, factor 24, 7.800 KWD price and 24 available pieces equivalent to one carton.
2. Scanning the piece barcode returns factor 1, price 0.350 KWD and 24 available pieces.
3. An unknown barcode returns HTTP 404 `UOM_BARCODE_NOT_FOUND`.
4. No lookup changes stock or posts money.

**FR-073 — Unambiguous barcode and PLU namespace**

Barcode and PLU lookup MUST resolve unambiguously within the tenant across existing item identifiers and new unit barcodes.

**Acceptance criteria**

1. Claim an existing item barcode, PLU and unit barcode in three independent mapping assignments. Each conflicting request returns HTTP 409 `UOM_BARCODE_DUPLICATE`.
2. Another tenant may independently assign the same value to its own 24-piece carton at 7.800 KWD.
3. Existing ambiguous data returns HTTP 409 `UOM_BARCODE_AMBIGUOUS` and selects no item. Stock remains 48 pieces.

**FR-074 — Concurrent barcode uniqueness**

Duplicate assignments MUST be prevented under concurrent writes.

**Acceptance criteria**

1. Two authorised actors concurrently assign `000777` to different mappings in one tenant.
2. Exactly one assignment succeeds. The other returns HTTP 409 `UOM_BARCODE_DUPLICATE`.
3. Lookup returns exactly one item-unit mapping with its correct factor and price, such as 24 pieces at 7.800 KWD.
4. Both items' stock and the tenant's financial balances remain unchanged.

**FR-075 — Leading zeros and stock scope**

Barcode lookup MUST preserve leading zeros and existing authorised warehouse and branch scope.

**Acceptance criteria**

1. Assign `000123` to a 0.350 KWD piece and `123` to a different 7.800 KWD carton. Each exact scan resolves independently.
2. A cashier authorised for a warehouse containing 48 pieces sees only those 48 pieces, even when another warehouse contains 72.
3. Explicitly requesting the unauthorised warehouse returns HTTP 400 `UOM_REFERENCE_INVALID`.
4. A barcode visible only outside the authorised scope returns HTTP 404 `UOM_BARCODE_NOT_FOUND`.

**FR-076 — Purchase-only barcode restrictions**

A purchase-only unit barcode MUST NOT permit an otherwise prohibited sale.

**Acceptance criteria**

1. A purchase-only carton barcode selects 24 pieces at 6.000 KWD in authorised purchase entry. Scan in purchase context with a valid supplier source and post one carton. Verify 6.000 KWD, 24 added pieces and no sale. Reset W before the POS refusal.
2. Using it for POS checkout returns HTTP 400 `UOM_CONTEXT_NOT_ALLOWED`.
3. Stock remains 48 pieces and no 8.400 KWD sale, 6.000 KWD cost posting or reservation is created.

#### I. Recipes, waste and measured inventory

**FR-077 — Compatible consumption-unit selection**

Recipe ingredients and waste entry MUST allow selection of a compatible configured unit for the referenced item.

**Acceptance criteria**

1. Select 250 g of F as an ingredient. The equivalent is 0.250 kg and its cost is 0.300 KWD.
2. For a litre-based item costing 2.000 KWD/litre, select 150 ml with factor 0.001. The equivalent is 0.150 litre and its cost is 0.300 KWD.
3. Selecting an unconfigured litre unit for F returns HTTP 400 `UOM_INCOMPATIBLE_UNIT`.
4. Selecting a compatible mapping prohibited for consumption returns HTTP 400 `UOM_CONTEXT_NOT_ALLOWED`.

**FR-078 — Recipe cost conversion**

Recipe costing MUST convert the entered ingredient quantity to its base quantity before applying the item's base-unit cost.

**Acceptance criteria**

1. A 250 g flour ingredient at 1.200 KWD/kg costs exactly 0.300 KWD.
2. Four portions of the same quantity cost 1.200 KWD and represent 1.000 kg.
3. An exact 2.5000 g ingredient at 4.000 KWD/kg costs 0.010 KWD for recipe costing. A subsequent unrepresentable physical posting returns HTTP 400 `UOM_QTY_NOT_REPRESENTABLE`.

**FR-079 — Recipe yield, portions and waste**

Ingredient deduction MUST apply the existing recipe yield, portion and waste rules together with the unit conversion exactly once.

**Acceptance criteria**

1. A recipe batch yielding four portions uses 1,000 g of flour with zero waste. Two portions consume 0.500 kg costing 0.600 KWD.
2. Four portions consume exactly 1.000 kg costing 1.200 KWD.
3. Under the existing waste-adjusted calculation, 900 g of usable flour at 10% waste requires 1,000 g of input and costs 1.200 KWD. Its applicable stock posting consumes 1.000 kg once.
4. The yield and conversion are each applied once. A four-portion posting starts at 10.000 kg and closes at 9.000 kg.

**FR-080 — Ingredient input precision**

Ingredient quantities MUST retain the existing four-decimal input precision until the final applicable inventory precision boundary.

**Acceptance criteria**

1. Store and reopen 2.5000 g of P. The entered quantity and exact 0.0025 kg equivalent remain available for costing.
2. A single final deduction returns HTTP 400 `UOM_QTY_NOT_REPRESENTABLE` and leaves 1.000 kg and 4.000 KWD inventory value.
3. Two entries within the same applicable posting deduct exactly 0.005 kg and cost 0.020 KWD.
4. Four-decimal recipe input does not change the three-decimal stock schema.

**FR-081 — Ordinary and split restaurant settlement**

Both ordinary and split restaurant settlement MUST use the same conversion semantics and preserve existing prevention of duplicate ingredient deductions.

**Acceptance criteria**

1. Settle an 8.000 KWD restaurant order requiring four 250 g flour portions in one payment. Deduct 1.000 kg and record 1.200 KWD ingredient cost.
2. Repeat from the same initial state using two 4.000 KWD payments. Total deduction and cost remain 1.000 kg and 1.200 KWD.
3. Replaying the final settlement produces zero additional ingredient movement and 0.000 KWD additional cost.
4. If the final aggregate is unrepresentable, HTTP 400 `UOM_QTY_NOT_REPRESENTABLE` preserves the pre-request stock and financial state.
5. Exercise ordinary order completion and POS settlement independently. A stocked carton of 24 at 0.250 KWD cost consumes 24 and records 6.000 KWD COGS. With a required recipe, force a deduction failure after sale preparation. Both paths roll back sale, lines, stock, ingredients, order state, payment and GL together. Retry succeeds once.

**FR-082 — Waste quantity and cost**

Waste logging MUST retain the entered unit and quantity and calculate the cost from the converted quantity.

**Acceptance criteria**

1. Log 100.0000 g of F. The record retains the entered grams, factor 0.001, equivalent 0.100 kg and cost 0.120 KWD.
2. Log 250.0000 g independently. Its equivalent is 0.250 kg and cost is 0.300 KWD.
3. An invalid supplied factor of 1 for grams returns HTTP 400 `UOM_FACTOR_MISMATCH`.

**FR-083 — Preserve waste stock-posting behaviour**

Waste logging MUST preserve its existing stock-posting behaviour. Introducing a new automatic waste deduction is outside this station.

**Acceptance criteria**

1. Starting from 10.000 kg of F, record waste of 100 g costing 0.120 KWD.
2. Physical stock remains 10.000 kg and reserved quantity remains 0.000 kg. No additional stock movement is generated.
3. The waste log retains its 0.120 KWD calculated cost without creating a new automatic inventory or ledger deduction.

**FR-084 — No inferred measurement conversions**

A unit label alone MUST NOT establish a conversion between incompatible measurements, such as litres and kilograms.

**Acceptance criteria**

1. A kilogram-based flour item with an unconfigured `litre` label cannot convert one litre into kilograms. The transaction returns HTTP 400 `UOM_INCOMPATIBLE_UNIT`.
2. Stock remains 10.000 kg and inventory value remains 12.000 KWD.
3. A legacy ambiguous litre label is reported for review without fabricating a density or modifying historical costs.

#### J. Existing data and compatibility

**FR-085 — Factor-one backfill**

Migration MUST create one factor-one base mapping for every existing item.

**Acceptance criteria**

1. Migrate three existing items with 48 pieces, 10 boxes and 10.000 kg respectively.
2. Exactly three base mappings exist, each with factor 1 and its owning tenant and item.
3. Their respective inventory values of 12.000 KWD, 30.000 KWD and 12.000 KWD remain unchanged.

**FR-086 — Preserve legacy labels**

Existing non-empty item unit labels MUST be preserved. Null or blank labels MUST receive the existing `pcs` fallback.

**Acceptance criteria**

1. Existing `pcs`, `kg` and Arabic box labels remain available after migration.
2. Null, empty and whitespace-only labels receive the `pcs` fallback.
3. Ten existing units with the Arabic box label costing 3.000 KWD each remain ten base units worth 30.000 KWD. No packaging factor is inferred.

**FR-087 — Numerical migration invariants**

Existing stock balances, reservations, minimum-stock values, movement quantities, item costs, selling prices and historical document totals MUST remain numerically unchanged.

**Acceptance criteria**

1. Before migration, record 48 current pieces, six reserved, 12 minimum, a previous 24-piece movement, 0.250 KWD cost and 0.350 KWD selling price.
2. After migration, every recorded number matches exactly.
3. Historical invoices of 8.400 KWD, supplier obligations of 12.000 KWD and customer balances of 1.750 KWD each reconcile with a difference of 0.000 KWD.
4. The migration introduces zero inventory movements.

**FR-088 — No guessed legacy relationships**

Migration MUST NOT infer carton sizes, weights, densities or other relationships from legacy text.

**Acceptance criteria**

1. Migrate items labelled `carton`, `box`, the Arabic box label and `kg` without explicit relationships.
2. Each mapping has factor 1. Ten legacy cartons at 3.000 KWD remain ten inventory units valued at 30.000 KWD.
3. No inferred 12-piece, 24-piece or 1,000-gram alternative is created.
4. A new transaction requesting an unconfigured inferred conversion receives HTTP 400 `UOM_INCOMPATIBLE_UNIT`.

**FR-089 — Historical factor-one semantics**

Legacy transaction lines without a structured conversion MUST retain their historical factor-one interpretation.

**Acceptance criteria**

1. A legacy invoice for five units at 0.350 KWD displays five base units and 1.750 KWD after migration.
2. Adding a new carton factor of 24 does not reinterpret the original invoice as 120 pieces.
3. An eligible full reversal restores exactly five pieces and 1.750 KWD.

**FR-090 — Ambiguous ingredient and waste relationships**

Ambiguous recipe and waste unit relationships MUST be identified for review. Historical financial records MUST remain unchanged.

**Acceptance criteria**

1. Migrate a recipe labelled `g` and a waste record labelled `litre` against a kilogram-based item with no confirmed conversions.
2. Both unresolved relationships appear in the reconciliation report with their tenant-scoped record and item references.
3. Existing 10.000 kg stock, 12.000 KWD inventory value and historical 0.120 KWD waste amount remain unchanged.
4. A new operation attempting to rely on the unresolved relationship returns HTTP 400 `UOM_INCOMPATIBLE_UNIT`.

**FR-091 — Resumable open documents**

Existing open orders, holds and layaways MUST remain resumable using their original quantitative meaning.

**Acceptance criteria**

1. A legacy hold for two units at 3.000 KWD resumes as two base units and 6.000 KWD.
2. A legacy order for five units with two fulfilled resumes with three base units outstanding and 9.000 KWD outstanding at the same price.
3. A legacy layaway for four units at 3.000 KWD completes as four physical units and 12.000 KWD.
4. Adding a future carton mapping of 24 does not multiply any of those original quantities.

**FR-092 — Legacy omission and explicit selection**

An omitted unit identifier from a legacy client MUST mean the base unit. New unit-aware screens MUST submit the actual selected unit. The request root carries integer `uomContractVersion: 1` for structured submissions. Omission is legacy only when every line lacks UOM fields. Mixed submissions require explicit selection on every eligible line. Null, empty and malformed values never trigger legacy fallback. The per-line `unitVersion` identifies a mapping revision only. See plan section 4.3 for validation order.

**Acceptance criteria**

1. A legacy sale of two units against W without a unit identifier deducts two pieces and charges 0.700 KWD.
2. A unit-aware sale of two cartons submits the carton mapping, deducts 48 pieces and charges 16.800 KWD.
3. An explicitly nonexistent mapping returns HTTP 400 `UOM_REFERENCE_INVALID`.
4. A unit-aware line that omits its required selection returns HTTP 400 `UOM_UNIT_REQUIRED`.
5. A supplied invalid identifier never falls back to the base mapping.

**FR-093 — Compatibility text and structured identity**

Existing `items.unit`, `recipe_ingredients.unit` and `waste_log.unit` text MUST remain available during compatibility migration. Structured unit identities become authoritative for new unit-aware writes.

**Acceptance criteria**

1. Reopen a migrated item with the Arabic box label, a recipe labelled `g` and a waste log labelled `g`. All original labels remain readable.
2. A new 100 g flour waste entry uses the structured gram mapping and calculates 0.100 kg and 0.120 KWD.
3. A conflicting mapping for another accessible item returns HTTP 400 `UOM_ITEM_MISMATCH`.
4. A free-text label without a configured relationship cannot alter 10.000 kg of inventory or establish an inferred conversion.

**FR-094 — Repeatable migration**

The migration MUST be repeatable without creating duplicate records or changing previously migrated balances.

**Acceptance criteria**

1. Run the data backfill twice against the same representative dataset.
2. The second run creates zero additional unit definitions and zero additional item mappings. Existing stable identifiers remain unchanged.
3. A 48-piece stock balance, six reservations, 12-piece minimum and 12.000 KWD inventory value remain identical after both runs.
4. A previously configured legitimate 24-piece alternative remains intact.
5. In each tenant, each new vocabulary or mapping row contributes 300 bytes including index overhead. Compare incremental usage with a full recount after backfill, insert, delete and replay. The second backfill adds zero bytes. File usage is unchanged.

#### K. Tenant isolation, permissions and transaction integrity

**FR-095 — Forced tenant isolation**

Every new tenant-owned table MUST carry `tenant_id` and enforce enabled and forced PostgreSQL RLS using the existing `app.tenant_id` policy.

**Acceptance criteria**

1. In a two-tenant PGlite fixture, company A reads its own W mappings and cannot read company B's mappings.
2. Company A cannot create, change or delete a mapping owned by company B under the application role.
3. An API request naming company B's mapping returns HTTP 400 `UOM_REFERENCE_INVALID`.
4. Both companies retain their independent 48-piece balances and 12.000 KWD inventory values.
5. Database inspection confirms both RLS flags and tenant-scoped visibility and write checks for every new tenant table.

**FR-096 — Composite tenant and item references**

Every new tenant-owned reference MUST use an appropriate composite tenant foreign key. An item-unit reference MUST also belong to the referenced item.

**Acceptance criteria**

1. Persist a valid company A line for one W carton, 24 pieces and 8.400 KWD.
2. A direct database write combining company A's item with company B's mapping fails its composite reference constraints. The API returns HTTP 400 `UOM_REFERENCE_INVALID`.
3. An accessible W12 mapping paired with W fails the item-bound constraint. The API returns HTTP 400 `UOM_ITEM_MISMATCH`.
4. No invalid line, 24-piece deduction or 8.400 KWD posting survives either refusal.
5. Preflight populated legacy receipt links before adding constraints. A missing parent, wrong tenant, different PO or mismatched item aborts migration with a scoped diagnostic and no ownership changes. On valid populated graphs, authorised test teardown removes one tenant’s dependent history before its sources without touching the other tenant.

**FR-097 — Scoped tenant access**

All tenant reads and writes MUST run through the existing tenant-scoped helpers and explicitly filter by tenant.

**Acceptance criteria**

1. Company A and B each use a unit code `carton` and barcode `000124`. Each authorised query returns only its own mapping, stock and 8.400 KWD price.
2. Access without an authenticated company session returns HTTP 401 `UOM_AUTH_REQUIRED` for the unit-specific operation.
3. A foreign reference returns HTTP 400 `UOM_REFERENCE_INVALID` and reveals no foreign names, quantities or prices.
4. Review confirms explicit tenant predicates and tenant-scoped execution for every new read and write path. Capture SQL and bound values for receiving, PO invoicing, receipt and purchase cancellation, DELETE and warehouse availability. With two tenants and a branch-restricted actor verify tenant filters on each alias and mutation, scoped results and no out-of-scope effects. For import, AI and export, include unit-sensitive operations and the shared helpers they require. Record unrelated issues separately.

**FR-098 — Ownership and actor scope**

The server MUST validate item, unit, original line, warehouse, branch and document ownership and the actor's company, business and branch scope.

**Acceptance criteria**

1. Independently substitute a foreign item, unit, document line, warehouse, branch and document into an otherwise valid one-carton 8.400 KWD transaction.
2. Every substitution returns HTTP 400 `UOM_REFERENCE_INVALID`.
3. Repeat with an existing same-company warehouse or branch outside the actor's scope. The response is HTTP 400 `UOM_REFERENCE_INVALID`.
4. Authorised and inaccessible locations retain their original physical quantities, including the tested 48 pieces, and all financial changes remain 0.000 KWD.

**FR-099 — Existing permissions**

Unit configuration MUST follow existing catalogue-management permissions. Unit selection MUST follow the permissions of the originating transaction.

**Acceptance criteria**

1. An authorised catalogue manager changes the carton factor from 24 to 20 on the existing mapping without changing historical 48-piece stock or 12.000 KWD inventory value.
2. A cashier without management permission attempting that change receives HTTP 403 `UOM_PERMISSION_DENIED`.
3. An actor without purchase permission attempting a 6.000 KWD carton purchase receives HTTP 403 `UOM_PERMISSION_DENIED`.
4. An authorised cashier can select an eligible 24-piece carton at 8.400 KWD without gaining configuration permission.

**FR-100 — Atomic transaction boundaries**

Conversion, quantity validation, reservation changes, stock changes and related financial writes MUST be atomic within their existing transaction boundaries.

**Acceptance criteria**

1. Complete a valid 29-piece mixed sale for 10.150 KWD. Stock falls from 48 to 19 and all required financial records agree.
2. Force a mandatory posting failure after conversion validation. HTTP 400 `GL_ACCOUNTS_MISSING` leaves 48 physical pieces, original reservations and 0.000 KWD of new financial effects.
3. A failed receipt exceeding its allowance returns HTTP 400 `UOM_RECEIPT_OVER_QUANTITY` without preserving an earlier valid line from that request.
4. A failed precision check returns HTTP 400 `UOM_QTY_NOT_REPRESENTABLE` without releasing the originating reservation.

**FR-101 — Global lock order**

The system MUST follow `docs/pospay/LOCK_ORDER.md`. Conversion changes and document processing MUST NOT introduce an opposite lock order.

**Acceptance criteria**

1. Exercise concurrent checkout and reversal sharing the same items, customer and financial records, including a 24-piece sale for 8.400 KWD.
2. The final stock and financial results match a valid sequential execution. No introduced `40P01` deadlock or `57014` statement timeout occurs.
3. Review each changed multi-lock path against the documented global order, including applicable shift, advisory, order, invoice, user, customer, gift-card, counter, stock, storage and ledger locks.
4. Any losing last-carton checkout returns HTTP 400 `INSUFFICIENT_STOCK` with no partial 8.400 KWD sale.

**FR-102 — Deterministic item and stock locking**

Where stock locks are required, affected item rows MUST be acquired in deterministic identifier order before the corresponding warehouse-stock rows. A Unit-of-Measure configuration lock, if required, MUST have a documented consistent position in that order.

**Acceptance criteria**

1. Submit simultaneous requests listing W and W12 in opposite input orders. Each request contains one W carton and one W12 carton, representing 36 total physical pieces across the two items and 12.600 KWD at proportional prices.
2. Both requests acquire shared item and stock rows in the documented deterministic order.
3. Starting from 48 W pieces and 24 W12 pieces, two valid completed requests leave both items at zero and total sales at 25.200 KWD.
4. No introduced deadlock or statement timeout occurs. Any configuration lock has a documented position shared by all relevant paths. Race checkout separately against transfer, bulk adjustment and stock-take completion on the same items. Include movement FK locks and compare stock and movements to a legal serial execution.

**FR-103 — Stock, storage and ledger ordering**

Tracked inserts affecting `tenant_usage` and subsequent ledger locks MUST respect the established stock-before-storage-before-ledger order.

**Acceptance criteria**

1. Execute a sale of one W carton for 8.400 KWD with automatic ledger posting enabled.
2. The changed path acquires the required stock locks before tracked inserts affecting `tenant_usage`, then takes the applicable fiscal-year and account locks in the established order.
3. The completed transaction deducts 24 pieces, records 6.000 KWD cost and posts its financial effects once.
4. A concurrent reversal sharing those rows completes without an introduced `40P01` or `57014`. For split void, lock order and part ancestry before the sale, insert the replacement after stock locks and before GL, and run all reversals last. Race reissue and verify FR-040.AC-9.

**FR-104 — Concurrent configuration consistency**

Concurrent configuration changes MUST NOT allow a transaction to combine a quantity calculated using one factor with a price or stock movement calculated using another.

**Acceptance criteria**

1. Race a new carton checkout against a change from factor 24 at 8.400 KWD to factor 20 at 7.000 KWD.
2. A successfully accepted transaction uses one consistent result, either 24 pieces and 8.400 KWD or 20 pieces and 7.000 KWD, according to its authoritative selection.
3. A stale submitted selection that cannot be accepted consistently returns HTTP 409 `UOM_CONFIG_STALE`, leaving the initial 48 pieces and 0.000 KWD new financial effect.
4. A 24-piece deduction with a 7.000 KWD derived price, or a 20-piece deduction with an 8.400 KWD derived price, fails acceptance unless that price was independently authorised and recorded as an explicit override.

**FR-105 — Retry, duplicate submission and offline reconciliation**

Existing retry, duplicate-submission and offline-reconciliation protections MUST preserve the captured conversion and prevent duplicate inventory or financial effects.

**Acceptance criteria**

1. Submit the same protected one-carton checkout for 8.400 KWD twice. Exactly one 24-piece deduction and one 8.400 KWD sale exist.
2. Reconcile a valid offline sale captured as one carton of 24 at 8.400 KWD. Its accepted physical quantity remains 24 pieces.
3. If its conversion can no longer be verified without changing the captured transaction, return HTTP 409 `UOM_OFFLINE_CONVERSION_CONFLICT`. No stock or money is posted by that attempt. Sync is atomic per action. A conversion conflict yields HTTP 409 with the ordered `results` for the batch, including successful actions and the conflicted action ID, code and error. Preserve successful outcomes on retry. Do not execute dependent actions whose prerequisite failed.
4. Reconciliation never substitutes a current factor of 20 for an unverified historical factor of 24.

#### L. User interface and reporting

**FR-106 — Item editor**

The item editor MUST expose the base unit, additional units, conversion factors, purchase and sale defaults, applicable pricing, barcodes and active status.

**Acceptance criteria**

1. Configure W with base `pcs`, carton factor 24, purchase default carton, sale default piece, piece price 0.350 KWD, carton override 7.800 KWD and barcode `000124`.
2. Save and reopen. Every selected value and active status is preserved, with `1 carton = 24 pieces` visible.
3. Stock remains 48 pieces and inventory value remains 12.000 KWD.
4. Saving factor zero displays the translated HTTP 400 `UOM_FACTOR_INVALID` explanation and preserves the last accepted configuration.

**FR-107 — Commercial and physical transaction quantities**

Transaction screens MUST clearly distinguish the selected commercial quantity from its equivalent base quantity.

**Acceptance criteria**

1. Purchase entry displays two cartons, 48 pieces, 6.000 KWD per carton and 12.000 KWD total as distinct values.
2. Sale entry displays one carton, 24 pieces and 7.800 KWD for WD.
3. A flour ingredient screen displays 250 g, 0.250 kg and 0.300 KWD.
4. A refused 0.0025 kg physical posting displays the translated HTTP 400 `UOM_QTY_NOT_REPRESENTABLE` explanation and guidance to use a smaller suitable base unit.
5. After one of 24 pieces is received, a null carton projection still shows 23 outstanding. Invoice existing accepted lines by their IDs. For combined receiving and billing, send one keyed command with exact decimal strings. Force invoice failure after receipt preparation and verify no receipt, progress, stock, cost, invoice, supplier or journal change. Retry with the same key commits once.

**FR-108 — Base-unit stock reporting**

Stock reports and inventory availability MUST identify their base unit. Where a packaging equivalent is shown, the underlying base balance MUST remain visible.

**Acceptance criteria**

1. A balance of 48 pieces at 0.250 KWD per piece displays 48 pieces and 12.000 KWD inventory value. An optional equivalent displays two cartons.
2. After five pieces are sold, the report displays 43 pieces and 10.750 KWD at unchanged base cost.
3. If a whole-carton equivalent is displayed, it identifies one complete carton and 19 remaining pieces without hiding the 43-piece balance.
4. A 24-piece reservation against 43 pieces displays 19 available pieces.

**FR-109 — Common-basis aggregation**

Document and report aggregation MUST NOT add quantities from different units without first converting them to a common basis.

**Acceptance criteria**

1. An invoice containing one carton of 24 at 7.800 KWD and five pieces at 0.350 KWD aggregates to 29 base pieces and 9.550 KWD.
2. A report containing 1.000 kg and 250 g of the same configured ingredient aggregates to 1.250 kg and 1.500 KWD at 1.200 KWD/kg.
3. Incompatible quantities such as kilograms and litres remain separately identified. An explicit unsupported conversion request returns HTTP 400 `UOM_INCOMPATIBLE_UNIT`.

**FR-110 — Arabic and English interface text**

All new interface text MUST support Arabic RTL and English LTR through the project's translation files.

**Acceptance criteria**

1. In Arabic and English, the item editor, transaction screens, receipts and reports display equivalent meanings for one carton, 24 pieces and 7.800 KWD.
2. Both languages display Latin digits, the correct KWD precision and the tenant's applicable Gregorian date, clock and time-zone settings.
3. A 0.0025 kg posting refusal displays translated guidance corresponding to HTTP 400 `UOM_QTY_NOT_REPRESENTABLE` in both directions.
4. No new untranslated key or hard-coded single-language interface string remains.

**FR-111 — Responsive behaviour**

Changed screens MUST satisfy the project's responsive requirements at 390, 820, 1024 and 1440 px in both directions, including contained table scrolling and the applicable 44 px touch targets.

**Acceptance criteria**

1. Test every changed screen at all eight viewport and direction combinations using a 24-piece carton at 7.800 KWD and a five-piece line at 1.750 KWD.
2. No horizontal page overflow occurs. Unit selection, quantity, price, equivalent base quantity, validation messages and submission controls remain accessible.
3. Mobile and tablet touch controls meet the applicable 44 px minimum.
4. Tables retain their columns, use contained horizontal scrolling where required and keep the 29-piece and 9.550 KWD totals accessible.
5. Changing the unit and completing the transaction produces identical quantities and money at every tested size and direction.

**FR-112 — ui-sdk component migration**

New and touched interface components MUST follow the project's ui-sdk migration rules.

**Acceptance criteria**

1. Inventory the components created or modified for unit selection, configuration, pricing and reporting. Each applicable component uses the supported ui-sdk equivalent.
2. Existing migrated components retain their public props and exports. A component without a suitable ui-sdk equivalent has its exception documented.
3. Using the migrated controls, select one 24-piece carton at 7.800 KWD and five pieces at 0.350 KWD. The submitted selection retains both units, 29 pieces and 9.550 KWD.
4. Keyboard, touch, RTL and LTR interactions preserve the same values and display the translated HTTP 400 `UOM_QTY_INCREMENT` refusal for a prohibited half-carton quantity.

### Key Entities

The following is the proposed data contract. Final migration numbering is assigned by the PM in merge order.

#### 1. `units_of_measure` — new

A tenant's reusable measurement and packaging vocabulary.

| Proposed column | Type | Purpose |
| --- | --- | --- |
| `id` | UUID | Stable unit identifier |
| `tenant_id` | UUID | Owning company |
| `code` | varchar(50) | Stable tenant-local code, such as `pcs`, `kg`, `g`, `carton` |
| `name_en` | varchar(100) | English display name |
| `name_ar` | varchar(100) | Arabic display name |
| `is_active` | boolean | Availability for new configuration |
| `created_at` | timestamptz | Creation time |
| `updated_at` | timestamptz | Last change |

**Constraints**

- Unique `(tenant_id, id)`.
- Unique tenant-local normalised code.
- Tenant foreign key to `tenants`.
- A referenced unit cannot be physically deleted.
- Packaging factors belong to individual items.

#### 2. `item_units` — new

An item's relationship with one configured unit.

| Proposed column | Type | Purpose |
| --- | --- | --- |
| `id` | UUID | Stable item-unit identifier |
| `tenant_id` | UUID | Owning company |
| `item_id` | UUID | Referenced item |
| `unit_id` | UUID | Referenced unit of measure |
| `conversion_factor` | numeric(20,9) | Base units represented by one selected unit |
| `quantity_increment` | numeric(12,4) | Smallest permitted entry increment |
| `is_base` | boolean | Identifies the factor-one base mapping |
| `allow_purchase` | boolean | Available for purchasing |
| `allow_sale` | boolean | Available for selling |
| `allow_consumption` | boolean | Available for ingredient and waste entry |
| `is_default_purchase` | boolean | Purchase default |
| `is_default_sale` | boolean | Sale default |
| `selling_price` | numeric(14,3), nullable | Optional selected-unit price under Q1 |
| `barcode` | varchar(100), nullable | Unit-specific barcode |
| `is_active` | boolean | Available for new transactions |
| `version` | integer | Detects stale configuration |
| `created_at` | timestamptz | Creation time |
| `updated_at` | timestamptz | Last change |

**Constraints**

- Unique `(tenant_id, id)`.
- Unique `(tenant_id, item_id, id)` for item-bound document references.
- Unique `(tenant_id, item_id, unit_id)`.
- Composite `(tenant_id, item_id)` references `items(tenant_id, id)`.
- Composite `(tenant_id, unit_id)` references `units_of_measure(tenant_id, id)`.
- Exactly one active base mapping per item, enforced across configuration writes and database constraints.
- Base factor equals 1.
- Conversion factor and quantity increment are positive.
- At most one active purchase default and one active sale default per item.
- A default mapping must be active and permitted for its corresponding context.
- Unit prices cannot be negative.
- Barcode assignments must be unambiguous across the tenant's existing barcode and PLU lookup space.

The planning stage must confirm that the proposed factor precision represents every supported conversion without silent approximation. Unsupported factors return HTTP 400 `UOM_FACTOR_NOT_REPRESENTABLE`.

#### 3. `items` — existing

| Column | Proposed treatment |
| --- | --- |
| `unit` | Retain as the compatibility label for the base unit. |
| `cost_price` | Continue storing the cost per base unit. |
| `selling_price` | Continue storing the catalogue selling price per base unit. |
| `barcode` | Retain existing base-unit lookup behaviour. |
| `plu_code` | Retain existing supermarket lookup behaviour. |
| `is_weighable` | Continue controlling eligibility for scale-based pricing. |
| `track_stock` | Continue controlling inventory tracking. |
| `track_serial_numbers` | Continue controlling physical serial allocation. |

The base `item_units` mapping is the structured source of the item's base-unit identity. A second independently editable base-unit definition is prohibited.

#### 4. Commercial document lines — existing tables extended

Applicable tables:

- `supplier_quotation_items`
- `purchase_order_items`
- `purchase_receipt_items`
- `purchase_items`
- `sale_items`
- `layaway_items`
- `sales_order_items`

Proposed common information for item-linked lines:

| Proposed column | Type | Purpose |
| --- | --- | --- |
| `item_unit_id` | UUID | Selected item-unit mapping |
| `unit_code` | varchar(50) | Historical unit label or code |
| `base_unit_code` | varchar(50) | Historical stock unit |
| `conversion_factor` | numeric(20,9) | Factor accepted for this line |
| `base_quantity` | numeric(12,3) | Validated physical quantity |
| `pricing_base_amount` | numeric(14,3), nullable | Accepted base selling rate when a derived price must be reproduced |

Existing `quantity` and `unit_price` retain their commercial meaning. Existing financial fields remain authoritative for the document's recorded money. For derived rates, snapshot the base selling price and factor so sub-minor-unit rates remain reproducible. The stored line amount is authoritative.

Where the document uses a different quantity field, such as `quantity_received`, the corresponding snapshot follows that field's meaning.

Additional proposed fields:

| Table | Proposed field | Purpose |
| --- | --- | --- |
| `purchase_order_items` | `received_base_quantity` | Cumulative received physical quantity |
| `purchase_receipt_items` | `base_quantity_received` | Physical quantity received |
| `purchase_receipt_items` | `base_quantity_accepted` | Physical quantity accepted |
| `purchase_receipt_items` | `base_quantity_rejected` | Physical quantity rejected |
| `purchase_receipt_items` | `unit_price`, `received_value`, `accepted_value`, `stock_posted` | Entered-unit price projection, allocated PO values and posting evidence. Rejected value equals received less accepted. |
| `purchase_order_items`, `purchase_receipt_items`, `purchase_items` | `ordered_components`, `received_components` and `accepted_components`, `allocated_components` respectively | Frozen line subtotal, discounts, tax breakdown, total and eligible cost by source and stage |
| `purchases` | `po_command_id`, `po_command_actor_id`, `po_command_hash`, `po_command_result` | Durable PO invoice identity and original response across cancellation and cache expiry |
| `sales_order_items` | `fulfilled_base_quantity` | Cumulative fulfilled physical quantity |
| `purchase_items` | `original_purchase_item_id` | Exact source line for supplier returns |
| `purchase_items` | `purchase_order_item_id`, `purchase_receipt_item_id`, `stock_posted` | Identify accepted sources and whether the invoice itself moved stock |
| `restaurant_bill_part_lines` | `allocated_base_quantity` | Saved physical share of a split order line before invoice issue |
| `sale_items` | `original_sale_item_id` | Reuse the existing customer-return reference |
| `sale_items` | `base_quantity` with existing split ancestry | Whole pieces assigned to this bill, independent of the commercial fraction |
| `sale_items` | `line_cogs`, `returned_cogs` | Immutable original line cost or actual return allocation in currency units, including physical split shares |
| `sale_items` | `measured_quantity` | Preserve the physical measurement when commercial quantity alone is insufficient |

**Constraints**

- Composite `(tenant_id, item_id, item_unit_id)` references `item_units(tenant_id, item_id, id)`.
- Return-origin references use composite tenant foreign keys.
- The originating document and item must also match the return line.
- Legacy and permitted non-catalogue lines may have no structured mapping.
- New eligible item-linked lines must have complete conversion information.
- Posted conversion snapshots are immutable.
- Receipt quantity fields must reconcile accepted and rejected quantities.
- Commercial amounts must remain traceable to the selected quantity and applicable unit price.
- An accepted historical snapshot must remain usable independently of subsequent factor or price changes.

#### 5. `held_sales.cart_items` — existing JSON extended

Each eligible cart line retains:

- Item-unit identifier.
- Unit and base-unit codes.
- Conversion factor and configuration version.
- Entered quantity.
- Converted base quantity.
- Applicable unit price.
- Validated measurement where applicable.

The server must validate the tenant and item relationship before storing or consuming this information. JSON references cannot rely on relational foreign keys.

Existing holds without conversion metadata retain factor-one semantics.

A held one-carton sale worth 8.400 KWD must reopen as one carton representing 24 pieces. A conflicting structured quantity returns HTTP 400 `UOM_BASE_QTY_MISMATCH`. An unverifiable required snapshot returns HTTP 400 `UOM_SNAPSHOT_INVALID`.

#### 6. `recipe_ingredients` and `waste_log` — existing tables extended

| Proposed column | Type | Purpose |
| --- | --- | --- |
| `item_unit_id` | UUID, nullable for unresolved legacy records | Structured unit selection |
| `conversion_factor` | numeric(20,9) | Applicable conversion snapshot |
| `base_quantity` | Exact decimal with sufficient intermediate precision | Converted ingredient or waste quantity |

Existing `quantity` remains `numeric(12,4)`. Existing `unit` retains the entered or historical label.

For recipe ingredients, the composite mapping reference uses `ingredient_item_id`. For waste, it uses `item_id`.

An ingredient of 2.5000 g with factor 0.001 retains its exact 0.0025 kg intermediate quantity. Final stock movements must satisfy the three-decimal inventory precision policy.

#### 7. Inventory and cost records — existing tables

| Entity | Required meaning |
| --- | --- |
| `warehouse_stock.current_stock` | Physical balance in base units |
| `warehouse_stock.reserved_stock` | Reserved physical quantity in base units |
| `warehouse_stock.min_stock` | Reorder threshold in base units |
| `stock_movements.quantity` | Base quantity using the existing movement direction convention |
| `item_supplier_costs.last_cost_price` | Equivalent cost per base unit |
| `item_supplier_costs.total_purchased_qty` | Purchased base quantity |
| `item_cost_history` | Base-unit cost changes with traceability to the original commercial unit, quantity and amount |

Existing movement references must allow an authorised user to trace a converted stock movement to its originating document and conversion snapshot.

For a two-carton purchase at 6.000 KWD each, the movement must trace to 48 received pieces and the original 12.000 KWD purchase.

This station does not introduce an additional inventory ledger.

#### 8. Tenant isolation and database grants

All new tenant tables require:

- `tenant_id` referencing the owning tenant.
- PostgreSQL RLS enabled and forced.
- Tenant policies using `app.tenant_id` for both visibility and write checks.
- Composite tenant foreign keys and matching unique parent keys.
- Minimum required `app_user` grants.
- Tenant-scoped reads and writes with explicit tenant predicates.
- No privileged cross-tenant lookup or `SECURITY DEFINER` shortcut.

Company A must be unable to read or change company B's 48-piece stock, 8.400 KWD carton pricing, mappings or historical conversion snapshots.

### Conversion and costing examples

#### Purchase and sale

| Operation | Entered quantity | Factor | Base stock change | Commercial amount |
| --- | ---: | ---: | ---: | ---: |
| Purchase | 2 cartons | 24 | +48 pieces | 12.000 KWD |
| Sale | 5 pieces | 1 | −5 pieces | 1.750 KWD |
| Sale | 1 carton | 24 | −24 pieces | 8.400 KWD |
| Customer return | 2 pieces | 1 | +2 pieces | 0.700 KWD refund |
| Closing balance | | | 21 pieces | |

The example assumes a 0.350 KWD piece selling price, proportional carton pricing and Q2 option A.

#### Alternative selling price

| Operation | Selected quantity | Base quantity | Amount |
| --- | ---: | ---: | ---: |
| Derived carton sale | 1 carton | 24 pieces | 8.400 KWD |
| Explicit carton sale | 1 carton | 24 pieces | 7.800 KWD |
| Individual piece sale | 3 pieces | 3 pieces | 1.050 KWD |
| Return against explicit carton sale | 3 pieces | 3 pieces | 0.975 KWD |

The return uses the original 7.800 KWD carton value. The independent 0.350 KWD piece selling price does not determine the refund.

#### Weighted-average purchase cost

| Input | Quantity | Value |
| --- | ---: | ---: |
| Existing stock | 24 pieces | 4.800 KWD |
| New purchase | 1 carton of 24 pieces | 6.000 KWD |
| Combined stock | 48 pieces | 10.800 KWD |
| New cost per piece | 1 piece | 0.225 KWD |

The previous cost is 0.200 KWD per piece. The calculation uses the purchase's original 6.000 KWD value and the 24 physical pieces received.

#### Fractional base cost

A carton of 24 pieces costs 10.000 KWD.

- Exact unit-cost calculation is 10.000 divided by 24.
- Stored KWD unit cost rounds to 0.417 KWD.
- The purchase invoice and supplier obligation remain 10.000 KWD.
- The system must never replace the original purchase amount with 24 multiplied by 0.417 KWD, which is 10.008 KWD.
- Full reversal uses the original eligible amount and physical quantity.

Station 6.1 retains the exact source amount and quantity alongside the scale-three cost. Its existing GL behaviour stays unchanged.

#### Stock rounding differences — station 6.2 (spec 025)

The owner’s shared account contract (2026-12-19) applies to both stations. Station 6.1 preserves the exact valuation inputs. Station 6.2 alone provisions accounts, changes accounting settings and posts the Q7-B journals for each nonzero movement difference, independently of `autoPostSales` and `autoPostPurchases`.

Use one dedicated debit-normal system expense leaf **5910 Stock rounding differences** under **5000 Expenses**. Map `defaultStockRoundingDifferencesAccountId` by composite tenant/account FK. Seed new charts and additively backfill existing charts once, preserving mappings and history. Never rerun destructive setup or repurpose a collision. Require the dedicated leaf and a distinct, explicitly mapped Inventory asset leaf (`defaultStockAccountId`), both active, postable, same tenant and company currency. No silent fallback to 5900, 5500, COGS or a number lookup. For a required pair, missing settings or an unavailable or invalid mapping gives HTTP 409 `STOCK_ROUNDING_ACCOUNT_UNAVAILABLE` and full rollback. The existing 6.1 document error `GL_ACCOUNTS_MISSING` remains separate.

For each movement compute two magnitudes in minor units. `E` is the authoritative allocated valuation, rounded once from the exact source amount and quantity. `R` is the movement quantity times the rounded carrying rate, rounded to the currency minor unit. Use cumulative allocation with final remainder for partial movements from one basis. Use cost, never sale revenue. Set `D = direction × (R − E)`, with +1 for increases and −1 for decreases. The normal journal uses `E`. Add the following balanced adjustment once per movement in the same transaction, leaving the original invoice and counterparty amounts intact.

| Movement | Rule |
| --- | --- |
| Receipt, direct purchase, positive count or adjustment | Increase. For positive D debit Inventory and credit Stock rounding differences by D. For negative D swap sides using its magnitude. |
| Sale, supplier return, ingredient issue, stock loss, negative count or adjustment | Decrease. Apply the same signed rule. For R greater than E debit Stock rounding differences and credit Inventory. |
| Customer return, void, cancellation or reversal | Allocate the original E and R separately by cumulative quantity, then reverse their difference using the saved accounts. The final reversal exhausts both amounts. A supplier return linked to a receipt likewise reverses its allocated inbound basis. |
| Transfer | Match the outbound leg to the inbound leg at the same cost basis. Post each leg separately with opposite signs and zero net rounding across locations. |
| Zero difference or no movement | No rounding line for zero, ledger opening balances or historical cutover evidence. No movement on a quotation, reservation, log-only waste or billing stock already posted. |

**Deferred acceptance cases for spec 025**

- **025-AC-1. Given** zero stock and purchase auto-posting enabled, **When** a direct purchase posts a 10.000 KWD carton of 24 at 0.41666… KWD per piece (displayed 0.417), **Then** HTTP 200 posts Inventory debit 10.008, payable credit 10.000 and 5910 credit 0.008 KWD in total. Stock is 24. The invoice remains 10.000 KWD. Retry adds nothing.
- **025-AC-2. Given** those 24 pieces with the exact source basis and sales auto-posting enabled, **When** all leave in one sale, **Then** HTTP 200 leaves zero stock, debits COGS 10.000 and 5910 0.008 and credits Inventory 10.008 KWD. Full return restores 24 and reverses those cost entries exactly once. Independently, issues of one then 23 allocate 0.417 and 9.583 KWD with rounding debits of zero and 0.008 KWD.
- **025-AC-3. Given** the same basis, **When** 24 pieces transfer, **Then** HTTP 200 moves balances from 24/0 to 0/24 and posts opposite 0.008 KWD differences. Independently verify ±24 adjustments and consumption against the table. A separate 11.000 KWD/24 receipt at 0.458 KWD debits Inventory 10.992 and 5910 0.008 KWD. A 6.000 KWD/24 receipt has zero difference and no rounding line.
- **025-AC-4. Given** two new and two existing charts, **When** provisioned twice, **Then** each clean chart has one mapped 5910 and unchanged prior balances. Preserve conflicting accounts and report collisions. With auto-posting disabled, the same purchase posts just the 0.008 KWD pair. Missing settings, null mappings, collisions or invalid accounts fail with HTTP 409 `STOCK_ROUNDING_ACCOUNT_UNAVAILABLE` even with valid 5900, 5500 or COGS. No stock, invoice or journal survives. Zero difference requires no rounding account. An unauthorised mapping change is denied. Saving a foreign account fails with HTTP 400 `VALIDATION_FAILED` and leaves the setting intact. Direct cross-tenant storage fails with SQLSTATE `23503`.

#### Partial return reconciliation

| Operation | Returned quantity | Refund | Remaining quantity | Remaining entitlement |
| --- | ---: | ---: | ---: | ---: |
| Original sale | 0 pieces | 0.000 KWD | 24 pieces | 10.000 KWD |
| First return | 1 piece | 0.417 KWD | 23 pieces | 9.583 KWD |
| Final return | 23 pieces | 9.583 KWD | 0 pieces | 0.000 KWD |
| Total | 24 pieces | 10.000 KWD | 0 pieces | 0.000 KWD |

The final return receives the remaining eligible minor units. An additional return receives HTTP 400 `SALE_FULLY_RETURNED`.

#### Precision boundary

| Input | Exact base quantity | Exact cost | Stock-posting outcome |
| --- | ---: | ---: | --- |
| 1 portion × 2.5000 g | 0.0025 kg | 0.010 KWD | HTTP 400 `UOM_QTY_NOT_REPRESENTABLE` |
| 2 portions × 2.5000 g in one posting | 0.005 kg | 0.020 KWD | Deduct exactly 0.005 kg |
| 4 portions × 250 g at 1.200 KWD/kg | 1.000 kg | 1.200 KWD | Deduct exactly 1.000 kg |
| 100 g waste at 1.200 KWD/kg | 0.100 kg | 0.120 KWD | Record waste cost with no new automatic deduction |

The first two examples use an ingredient costing 4.000 KWD/kg.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A merchant can configure an item with a carton of 24 pieces, purchase two cartons and sell five pieces without manually entering any converted quantity. Closing stock is exactly 43 pieces, the purchase is 12.000 KWD and the sale is 1.750 KWD.
- **SC-002**: Across all acceptance examples, the selected commercial quantity and equivalent base quantity remain consistent through quotation, order, receipt, invoice, sale, return and cancellation.
- **SC-003**: Receiving a purchase order and subsequently invoicing it produces exactly one inventory increase for the quantity received. Four accepted cartons produce 96 pieces and one applicable 24.000 KWD obligation. Six more received and invoiced on the same PO bring totals to 240 pieces and 60.000 KWD.
- **SC-004**: A sale containing one carton of 24 and five pieces consumes exactly 29 pieces, including when the two lines have different prices. The total is 10.150 KWD with proportional pricing and 9.550 KWD with the specified carton override.
- **SC-005**: Every tested hold, layaway demand and sales-order reservation uses the correct physical quantity. Completing or cancelling a document releases or consumes that quantity exactly once.
- **SC-006**: Every tested full return or void restores the original physical quantity and eligible financial value, including transactions whose current conversion configuration has changed. On separate bills only the owning invoice releases its pieces and money.
- **SC-007**: Cumulative partial refunds never exceed the original refundable amount. A final full return reconciles to the original permitted amount within zero minor units of difference. For split invoices enforce the cap independently per bill.
- **SC-008**: Supplier quotations expressed in different packaging units can be compared by equivalent base-unit cost without losing their original quoted amounts. The reference comparison identifies 0.240 KWD per piece as cheaper than 0.250 KWD.
- **SC-009**: Scanning a piece barcode and a carton barcode identifies the correct unit in every configured barcode acceptance case.
- **SC-010**: A weighed sale of 0.350 kg at 2.400 KWD/kg charges exactly 0.840 KWD and consumes exactly 0.350 kg.
- **SC-011**: Four recipe portions of 250 g consume exactly 1.000 kg of stock. A 100 g waste entry at 1.200 KWD/kg records exactly 0.120 KWD of waste cost.
- **SC-012**: Migration changes zero existing stock balances, reserved balances, historical invoice totals, supplier obligations or customer balances.
- **SC-013**: All tested attempts to use another tenant's unit, mapping, document line or barcode configuration are refused without exposing or changing that tenant's data.
- **SC-014**: Concurrent transactions cannot consume the same unavailable stock, exceed the original return allowance or assign an ambiguous barcode.
- **SC-015**: All changed screens pass the eight required viewport and language-direction combinations without horizontal page overflow or inaccessible unit-selection controls.
- **SC-016**: Every tested unrepresentable final stock quantity is refused without rounding, truncation or partial financial effects. Two eligible 2.5000 g portions aggregate successfully to 0.005 kg in the same posting.
- **SC-017**: Every refusal covered by the acceptance contract returns its specified HTTP status and stable error code. The monetary difference after every refused operation is exactly 0.000 KWD.
- **SC-018**: Every user story and all 112 functional requirements have independently identifiable acceptance criteria with observable outcomes.

## Acceptance and Verification

### Requirements coverage

Every implementation test or documented manual verification must identify the applicable user story and functional requirement.

| User story | Primary requirement coverage |
| --- | --- |
| US1 — Configure units | FR-001–FR-012, FR-059–FR-061, FR-095–FR-099, FR-106 |
| US2 — Purchase and receive | FR-013–FR-031, FR-062–FR-064, FR-068–FR-069 |
| US3 — Sell by different units | FR-013–FR-021, FR-032–FR-042, FR-059–FR-069 |
| US4 — Return and reverse | FR-029, FR-050–FR-058, FR-066–FR-069 |
| US5 — Deferred sales | FR-043–FR-049, FR-058, FR-100–FR-105 |
| US6 — Barcode selection | FR-070–FR-076 |
| US7 — Consumption and measurement | FR-016–FR-021, FR-038–FR-041, FR-065, FR-077–FR-084 |
| US8 — Migration and compatibility | FR-085–FR-094 |
| All applicable stories | FR-095–FR-105, FR-106–FR-112 |

Positive and negative cases must verify resulting quantities and monetary amounts. A refusal test that checks only an error message without checking the status, stable code and persisted state is insufficient.

### Database behaviour

PGlite tests with at least two tenants must cover:

- Unit creation and tenant isolation.
- Duplicate base units and default units.
- Invalid factors and quantity increments.
- Cross-tenant and wrong-item composite references.
- Barcode and PLU assignment conflicts.
- Purchase and receipt conversion.
- Prevention of duplicate receipt and invoice stock updates.
- Weighted-average cost calculations.
- Mixed-unit checkout.
- Partial and full returns.
- Purchase cancellation and sale void.
- Held-sale reservation calculations.
- Layaway completion.
- Sales-order reservation, fulfilment and cancellation.
- Recipe conversion and waste costing.
- Legacy backfill, compatibility and migration idempotency.
- Historical snapshots after deactivation and factor changes.
- Exact intermediate quantities and final precision refusal.
- Transaction rollback after a conversion or financial refusal.

Each affected workflow requires positive and negative cases. Regression tests must demonstrate the incorrect pre-feature behaviour where applicable.

Database behaviour tests use `*.pglite.test.ts` with the Node test environment. Persistence tests exercise the real database behaviour under the application role.

### Money correctness

Tests must cover:

- 6.000 KWD divided across 24 pieces, producing 0.250 KWD per piece.
- 10.000 KWD divided across 24 pieces, producing a stored 0.417 KWD base cost while preserving 10.000 KWD.
- Mixed-unit discounts and taxes.
- Partial returns with remaining minor-unit allocation.
- Final full-return reconciliation.
- Zero-priced permitted items.
- KWD, BHD and OMR three-decimal rounding.
- SAR, AED and QAR two-decimal rounding.
- Rejection of inconsistent client totals with HTTP 400 `UOM_TOTAL_MISMATCH`.
- Weighed-line pricing without double multiplication.
- Configured selling-price overrides and proportional fallback pricing.
- Tender-level caps, open shifts and exactly-once drawer effects.
- Original supplier and customer financial amounts after historical factor changes.
- No additional money posting following any conversion refusal.

Every money regression must include an assertion that demonstrates the incorrect amount on the old behaviour where applicable.

### Refusal verification

Each negative API test must assert:

1. The exact HTTP status.
2. The exact machine-readable `code`.
3. A usable human-readable error.
4. The original physical stock and reservation quantities.
5. The original document, receipt, fulfilment or return allowance.
6. Zero additional customer, supplier, drawer, tender and ledger changes.
7. No cross-tenant data disclosure.
8. An appropriate translated user-facing explanation where the operation is available through a changed screen.

Representative mandatory refusal cases:

| Scenario | Initial stock | Attempted amount | Expected response | Closing stock | Posted amount |
| --- | ---: | ---: | --- | ---: | ---: |
| Zero conversion factor | 48 pieces | 8.400 KWD | HTTP 400 `UOM_FACTOR_INVALID` | 48 pieces | 0.000 KWD |
| Replace used base | 48 pieces | 0.000 KWD | HTTP 409 `UOM_BASE_LOCKED` | 48 pieces | 0.000 KWD |
| Prohibited half-carton increment | 48 pieces | 4.200 KWD | HTTP 400 `UOM_QTY_INCREMENT` | 48 pieces | 0.000 KWD |
| Fractional indivisible piece | 48 pieces | 0.840 KWD | HTTP 400 `UOM_QTY_NOT_DIVISIBLE` | 48 pieces | 0.000 KWD |
| Unrepresentable ingredient deduction | 1.000 kg | 0.010 KWD | HTTP 400 `UOM_QTY_NOT_REPRESENTABLE` | 1.000 kg | 0.000 KWD |
| Insufficient carton stock | 19 pieces | 8.400 KWD | HTTP 400 `INSUFFICIENT_STOCK` | 19 pieces | 0.000 KWD |
| Repeat receipt stock posting | 96 pieces | 24.000 KWD | HTTP 400 `STOCK_ALREADY_UPDATED` | 96 pieces | 0.000 KWD |
| Over-return after 20 of 24 pieces | 44 pieces | 1.625 KWD | HTTP 400 `RETURN_ITEM_OVER_QUANTITY` | 44 pieces | 0.000 KWD |
| Unauthorised price change | 48 pieces | 7.000 KWD | HTTP 403 `RATE_CHANGE_NOT_ALLOWED` | 48 pieces | 0.000 KWD |
| Incorrect mixed-cart total | 48 pieces | 9.549 KWD | HTTP 400 `UOM_TOTAL_MISMATCH` | 48 pieces | 0.000 KWD |
| Foreign mapping | 48 pieces | 8.400 KWD | HTTP 400 `UOM_REFERENCE_INVALID` | 48 pieces | 0.000 KWD |
| Unverifiable offline conversion | 48 pieces | 8.400 KWD | HTTP 409 `UOM_OFFLINE_CONVERSION_CONFLICT` | 48 pieces | 0.000 KWD |

### Concurrency

Real concurrency races that PGlite cannot reproduce require `*.pg.test.ts` against a local throwaway PostgreSQL instance.

Required races:

| Race | Initial state | Required result |
| --- | --- | --- |
| Two checkouts compete for the last available carton | 24 available pieces, two 8.400 KWD requests | One sale succeeds. One returns HTTP 400 `INSUFFICIENT_STOCK`. Closing stock is zero and total sales are 8.400 KWD. |
| Two partial receipts compete for the final receivable quantity | One outstanding carton, 24 pieces and 6.000 KWD | One receipt succeeds. One returns HTTP 400 `UOM_RECEIPT_OVER_QUANTITY`. Exactly 24 pieces are added. |
| Two new invoices claim the same remaining accepted receipt | 144 pieces worth 36.000 KWD unbilled after 96 billed for 24.000 KWD | One succeeds, one returns HTTP 400 `UOM_INVOICE_OVER_QUANTITY`. Stock remains 240 and total obligations equal 60.000 KWD. |
| Two returns compete for the final refundable quantity | Four pieces and 1.300 KWD remaining on a single-line sale | One complete remaining return succeeds. The other returns HTTP 400 `SALE_FULLY_RETURNED`. Exactly four pieces and 1.300 KWD are restored. |
| An item-unit change overlaps checkout | Factor 24 at 8.400 KWD changes to factor 20 at 7.000 KWD | A successful sale uses a consistent accepted snapshot. A stale conflicting request returns HTTP 409 `UOM_CONFIG_STALE`. |
| Two users assign the same barcode concurrently | `000777` is available | Exactly one assignment succeeds. The other returns HTTP 409 `UOM_BARCODE_DUPLICATE`. Stock and money remain unchanged. |
| Converted multi-item checkout overlaps a stock reversal using the same item rows | W and W12 share the affected transaction paths | The result matches a valid sequential execution with exact physical and monetary effects. No partial state survives. |
| Multi-item checkout in opposite input orders | Two carts each contain one W and one W12 carton | Both complete for 25.200 KWD in total, leaving both stocks at zero. |
| Barcode assignment overlaps an item barcode or PLU change | Shared identifier in one tenant | One assignment wins. The other receives HTTP 409 `UOM_BARCODE_DUPLICATE`. |
| Mixed create/update import overlaps configuration | Reverse W and W12 order and include a new item whose trigger creates its base | Exactly one base per item, no lost configuration or partial update. |
| Mixed create/update import overlaps checkout | Use the same batch and sell an affected carton | Checkout uses one consistent snapshot or returns HTTP 409 `UOM_CONFIG_STALE`. Stock and money match the accepted operations. |
| Checkout versus transfer | Same source stock, reverse item input order | Serial-equivalent shipment and checkout, no duplicated movement or reservation release. |
| Checkout versus bulk adjustment | Same stock and item FK parents | Serial-equivalent variance, sale and movement totals. |
| Checkout versus stock-take completion | Same counted stock | One application of each committed variance and sale. |
| Split void versus reissue | FR-040.AC-9, shared order, stock and GL | One reversal and one replacement identity. After eligible issue or retry only the replacement owns A’s two pieces and 0.500 KWD cost. |

The resulting transactions must preserve stock and money invariants and complete without an introduced `40P01` deadlock or `57014` statement timeout.

Where an existing valid transaction policy determines the losing request, its status and code must match the applicable refusal contract. A concurrency test cannot treat an unexpected server error as a valid refusal.

### Lock-order compliance

All changed paths must respect `docs/pospay/LOCK_ORDER.md`.

Where applicable, the established order is:

1. `pos_opening_entries`.
2. POS branch-bills advisory locks in branch identifier order.
3. Salon service-deposit advisory locks.
4. `restaurant_orders` and `sales_orders`.
5. `work_orders`.
6. `sales`.
7. `users`.
8. `customers`.
9. `gift_cards`.
10. Document-number counter advisory locks.
11. `items`, followed by `warehouse_stock`.
12. Tracked inserts affecting `tenant_usage`.
13. Applicable fiscal-year and `chart_of_accounts` locks, followed by ledger writes.

A new conversion-related lock must have one documented position consistent with the existing order. Shared item rows must be acquired in deterministic identifier order before their corresponding warehouse-stock rows.

The implementation plan must identify every affected transaction path and show how it preserves this order, including implicit foreign-key locks and tracked inserts.

### Migration discipline

- Use a contiguous, PM-assigned numbered migration and journal entry.
- The journal `when` must be newer than the preceding entry.
- Preserve applied migrations.
- Keep the migration compatible with the existing transaction-wrapped migration runner.
- Do not introduce independent `BEGIN` or `COMMIT` statements.
- Make data backfill idempotent.
- Include a migration reconciliation report covering item counts, base mappings, unresolved labels, stock totals and historical financial totals.
- Declare the backfill as a data change in the implementation PR.
- No production cleanup, relabelling or purge is authorised by this specification.

The reconciliation report must make the following outcomes independently verifiable:

| Measure | Required result |
| --- | --- |
| Existing item count | Unchanged |
| Items with exactly one base mapping | Equal to the existing item count |
| Duplicate base mappings | 0 |
| Missing base mappings | 0 |
| Existing physical stock difference | 0.000 base units per item and location |
| Existing reserved-stock difference | 0.000 base units per item and location |
| Existing minimum-stock difference | 0.000 base units per item and location |
| Historical movement quantity difference | 0.000 base units per movement |
| Historical invoice total difference | 0.000 KWD for KWD documents |
| Supplier obligation difference | 0.000 KWD for KWD obligations |
| Customer balance difference | 0.000 KWD for KWD balances |
| Additional inventory movements | 0 |
| Unresolved legacy relationships | Explicitly listed for review |
| Additional mappings on a repeated backfill | 0 |

Equivalent monetary reconciliation applies at the appropriate minor-unit precision for every supported currency.

### UI verification

Every changed screen must be verified in all eight combinations.

| Width | Device class | Arabic RTL | English LTR |
| ---: | --- | --- | --- |
| 390 px | Phone | Required | Required |
| 820 px | Portrait tablet | Required | Required |
| 1024 px | Landscape tablet | Required | Required |
| 1440 px | Desktop | Required | Required |

Verification must include:

- Item configuration, defaults, factors, prices, barcode assignment and activation.
- Purchasing, receiving and quotation comparison.
- POS and ordinary sale entry.
- Holds, layaways and sales orders.
- Returns and historical document details.
- Recipes and waste entry.
- Stock availability and inventory reports.
- Clear commercial and base quantities.
- Correct currency formatting and Latin digits.
- Accessible translated refusal messages.
- No horizontal page overflow.
- Applicable 44 px touch targets.
- All table columns retained with contained horizontal scrolling where needed.
- ui-sdk migration of applicable touched components while preserving existing public interfaces.

The same one-carton and five-piece transaction must display 29 physical pieces and 9.550 KWD in all eight combinations when the explicit carton price is 7.800 KWD.

### Constitution Check

| Principle | Station 6.1 acceptance |
| --- | --- |
| I. Tenant Isolation | Two-tenant persistence tests, forced RLS, explicit tenant predicates, composite references and scoped document validation. |
| II. Money Correctness | Exact minor-unit calculations, currency-specific half-up rounding, server totals, historical entitlement and exactly-once financial effects. |
| III. Test-Backed Delivery | PGlite coverage for persistence, local PostgreSQL for genuine concurrency races, regression tests and four passing gates. |
| IV. Migration Discipline | PM-assigned contiguous migration, transaction compatibility, repeatable backfill and documented data reconciliation. |
| V. Arabic-First, Responsive UI | Arabic RTL, English LTR, eight viewport-direction combinations, applicable touch-target sizes and ui-sdk compliance. |
| VI. Production and Secret Safety | No production write, deployment change, purge or secret handling is authorised by this specification. |
| VII. Spec-Driven Delivery | Owner decisions incorporated, explicit acceptance criteria for every story and requirement, heavy review and independent model-family review. |

### Delivery gates

The implementation must pass the four constitutional gates before review:

```bash
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

Required outcomes:

- Type checking completes without errors.
- ESLint reports zero errors.
- Migration validation passes.
- The Jest suite passes under the constitutional test rules.
- Existing tests are not weakened, skipped or deleted to obtain a passing result.
- Relevant regression tests reproduce incorrect pre-feature behaviour where applicable.
- Real concurrency tests run only against a local throwaway PostgreSQL instance.

The heavy review process applies because the station changes money, inventory and tenant-owned data.

The implementation plan requires the applicable plan critique. Review must use a different model family from the implementer, followed by the heavy-tier debate and applicable GitHub Codex review. The orchestrator runs gates and commits. Implementers do not commit.

## Assumptions

- A unit of measure describes a quantity of an existing item. It does not create a separate inventory item.
- Packaging relationships are fixed per item while a particular document snapshot is in use.
- Existing purchase and sale permissions determine who can enter transactions.
- Existing catalogue-management permissions determine who can maintain item conversions.
- Existing stock-location and branch-scoping rules remain authoritative.
- Existing tax, discount, tender and accounting policies remain authoritative.
- Existing clients that do not submit a unit continue operating in base units.
- Existing stock transfers, stock takes, adjustments and other inventory consumers continue using base quantities unless their current user journey explicitly selects a configured unit.
- Quantity changes do not introduce a new negative-stock policy.
- A new standalone unit is not created automatically from an unrecognised transaction label.
- A packaging conversion can be added after an item starts trading, provided the base unit and historical quantities remain unchanged.
- Unit-specific purchase prices come from supplier documents and supplier cost history. A separate permanent supplier packaging-price catalogue is outside this station.
- Technical choices concerning migration numbering, indexes, exact decimal representation and lock placement are settled by the PM during planning.
- The stable HTTP status and error-code list defines the station's required acceptance contract. Newly introduced codes do not imply that those codes already exist in the current application.
- Historical documents accepted by the server are distinguishable from pending new transactions whose submitted configuration has become stale.
- Quantity aggregation for Q3 is limited to compatible demand within the same applicable inventory-posting operation, tenant, stock location and item. It cannot combine unrelated transactions or obscure individual receipt, return or serial-allocation limits.

## Dependencies

- Existing tenant isolation helpers and composite tenant-reference conventions.
- Existing currency and minor-unit money utilities.
- Existing inventory availability, reservation and serial-number validation.
- Existing purchase receiving, purchase invoicing and purchase return workflows.
- Existing sale finalisation, return allocation, void and split-bill protections.
- Existing offline POS reconciliation where unit-aware sale data is captured.
- Project constitution v1.1.1.
- `docs/pospay/LOCK_ORDER.md`.
- `docs/pospay/PIPELINE.md`.

Station 6.1 must provide a stable base-unit quantity and historical conversion contract that subsequent inventory stations can consume.

It does not depend on completion of stations 6.2, 6.3 or 6.7.

## Out of scope

- **Station 6.2 — Inventory ledger.** New balance-after movement accounting, inventory ledger reconstruction, valuation layers and per-movement rounding journals under Q7-B (spec 025).
- **Station 6.3 — Batches.** Lot allocation, batch-specific conversion factors, expiry allocation, FIFO or FEFO selection.
- **Station 6.7 — Variants.** Separate stock identities for size, colour, flavour or other product variants.
- Manufacturing, repacking or assembly documents that transform one item into another.
- Physical tracking of unopened cartons separately from loose pieces.
- Catch-weight products whose actual weight varies between individual packages.
- Automatic density conversion between mass and volume.
- Arbitrary chained conversion graphs.
- Supplier-specific packaging contracts for different factors under the same item-unit mapping.
- New barcode printer hardware protocols or scale-device integrations.
- New accounting policies, chart-of-accounts mappings or tax rules.
- A redesign of weighted-average valuation across multiple warehouses.
- Automatic rescaling of historical stock based on guessed legacy unit relationships.
- New automatic stock deductions for waste logging.
- A general rewrite of inventory or POS screens unrelated to unit selection.
- Expansion of inventory stock or reservation precision to four decimal places.
- Silent rounding or truncation of unrepresentable final physical quantities.

## Historical owner decisions

The following business decisions were settled before `/speckit-plan`. The original decision options and recommendations are retained for traceability. The owner selected option A for all three questions on 2026-12-19. The examples use KWD and exclude tax unless stated otherwise.

### Q1 — Selling price of an alternative unit

Should the merchant be able to set a separate selling price for a carton?

A bottle sells for 0.350 KWD. A carton contains 24 bottles. The proportional price is 8.400 KWD.

| Option | Policy | Example |
| --- | --- | --- |
| **A — Recommended** | Allow an explicit selling price per unit. Derive it from the base price when no override exists. | One bottle sells for 0.350 KWD. The merchant can sell a carton for 7.800 KWD instead of 8.400 KWD. |
| B | Always derive the price from the base selling price and factor. | Every carton sells for 8.400 KWD. |
| C | Require a separately entered selling price for every sale unit. | The carton cannot be sold until the merchant enters its price, such as 7.800 KWD. |

**Recommendation**

Option A supports wholesale and retail pricing on the same stock balance while keeping configuration optional for simple items.

**Affected requirements**

FR-036, FR-060, FR-061 and FR-072.

### Q2 — Returning goods in a different unit

Can a customer return individual pieces from a carton, or can the merchant return loose pieces against a supplier carton purchase?

A customer buys a carton of 24 bottles for 7.800 KWD. The ordinary individual bottle price is 0.350 KWD. The customer returns three bottles.

| Option | Policy | Example |
| --- | --- | --- |
| **A — Recommended** | Allow compatible configured return units. Allocate the original transaction value proportionally using base quantities. | Three bottles restore three pieces and refund 0.975 KWD. |
| B | Require the same commercial unit as the original transaction. | The customer must return the complete carton. The eligible full refund is 7.800 KWD. |
| C | Allow a different return unit only with manager authorisation. Use the original proportional value. | Returning three bottles requires approval and refunds 0.975 KWD. |

**Recommendation**

Option A handles damaged or partially returned packaging and prevents customers receiving the higher individual retail price for discounted carton purchases.

The same original-value principle applies to supplier returns. Existing tender and supplier-credit protections remain mandatory.

**Affected requirements**

FR-029 and FR-050 through FR-057.

### Q3 — Conversion precision and fractional physical quantities

How should the system handle a conversion that produces a physical quantity smaller than the supported inventory precision?

An ingredient costs 4.000 KWD per kilogram. A recipe requires 2.5 grams, equivalent to 0.0025 kg. The exact ingredient cost is 0.010 KWD. Inventory currently stores three decimal places in kilograms.

| Option | Policy | Example |
| --- | --- | --- |
| **A — Recommended** | Preserve exact intermediate quantities. Aggregate within the same stock-posting operation, then refuse an unrepresentable final quantity and request a smaller base unit. | Two portions consume 0.005 kg and cost 0.020 KWD. One portion requires a gram-based item to represent 2.500 g exactly. |
| B | Round each final inventory deduction half-up to three decimals and disclose the difference. | One portion deducts 0.003 kg, equivalent to 0.012 KWD of stock instead of 0.010 KWD. |
| C | Expand inventory quantity precision across the affected stock and reservation workflows. | One portion deducts exactly 0.0025 kg and retains its 0.010 KWD cost. |

**Recommendation**

Option A preserves the existing stock schema and prevents cumulative hidden inventory losses. Option C is appropriate if sub-gram consumption must work routinely for items already maintained in kilograms, but it expands the migration and verification scope.

Whole-piece and serial-numbered items remain subject to physical divisibility constraints under every option.

**Affected requirements**

FR-016 through FR-020, FR-078 through FR-082 and the inventory quantity data contract.

## Accepted business defaults

All ten recommended defaults below were accepted as written by the owner on 2026-12-19. The alternatives are retained as the original decision context.

| Decision | Recommended option | Alternative | Concrete example |
| --- | --- | --- | --- |
| Base-unit choice | Use the smallest practical stock unit. | Maintain a larger base unit and permit fractional balances. | A 6.000 KWD carton of 24 bottles is stocked as 24 pieces costing 0.250 KWD each. |
| Purchase and sale defaults | Configure independently for each item. | Require manual unit selection on every transaction. | Purchase one carton for 6.000 KWD and sell one piece for 0.350 KWD by default. |
| Partial packaging | Permit it only where the configured quantity increment allows it. | Require whole packages for every alternative packaging unit. | Half a 24-piece carton costing 6.000 KWD represents 12 pieces and 3.000 KWD when permitted. |
| Barcode assignment | Permit one optional barcode per item-unit mapping. | Retain a single item barcode and select packaging manually. | The piece barcode selects 0.350 KWD. The carton barcode selects 7.800 KWD. |
| Weighed items | Use the validated measured quantity for stock and the applicable measurement price for billing. | Restrict weighable items to kilogram-based inventory. | Selling 350 g at 2.400 KWD/kg charges 0.840 KWD and consumes 350 g or 0.350 kg according to the base unit. |
| Purchase cost | Preserve the original purchase amount and calculate the base cost from the converted quantity. | Require purchases to use amounts exactly divisible into three-decimal base costs. | A 10.000 KWD carton of 24 remains a 10.000 KWD purchase with a displayed base cost of 0.417 KWD. |
| Historical conversions | Preserve the accepted factor and price on existing documents. | Prevent configuration changes while any related commercial document remains open. | An existing 6.000 KWD carton of 24 continues to represent 24 pieces after a new carton of 20 is configured. |
| Existing data | Backfill factor-one mappings and require explicit review of ambiguous relationships. | Require merchants to map every legacy unit before enabling conversions. | Existing stock of 10 boxes costing 3.000 KWD each remains 10 boxes with its original 30.000 KWD value until deliberately reconfigured. |
| Waste posting | Retain the existing log-only stock behaviour and convert waste cost. | Introduce automatic warehouse deduction as a separately approved scope extension. | Recording 100 g of flour costing 1.200 KWD/kg records 0.120 KWD of waste without a new automatic stock deduction. |
| Serial-numbered cartons | Require one serial number per physical base item. | Disable alternative units for serial-numbered items. | A carton of 12 devices sold for 120.000 KWD requires 12 eligible serial numbers. |

## Clarifications

### Session 2026-12-19 — owner (card), relayed by PM

- Q1 → A: optional explicit selling price per unit; without one, price = factor × base selling price (carton of 24 at 0.350 = 8.400, or a set wholesale price such as 7.800).
- Q2 → A: returns in a different configured unit are allowed; the refund is prorated on the sold unit's price using base quantities (3 bottles from a 7.800 carton of 24 = 0.975).
- Q3 → A: refuse a final quantity that cannot be stored exactly at 3 decimals and ask the user to use a smaller base unit; no rounding, no 4-decimal migration.
- Proposed business defaults: all 10 accepted as written.

### Session 2026-12-19 (follow-up) — owner (card), relayed by PM

- **Q4 (H02) → A.** Split an indivisible line by whole pieces per bill, for example two and three from a five-piece carton. Refund the bill that owns the returned piece.
- **Q5 (H05) → A.** Allow PO-linked receiving in another unit. Twelve of 24 pieces of a 6.000 KWD carton receive 3.000 KWD of value. The remaining 12 pieces and 3.000 KWD stay open on the PO.
- **Q6 (H06) → A.** Allow further invoices on the same PO up to received and accepted quantities. Four cartons for 24.000 KWD followed by six for 36.000 KWD total ten cartons and 60.000 KWD.
- **Q7 → B (non-recommended option chosen).** From station 6.2 (spec 025), every stock movement posts its valuation rounding difference to “Stock rounding differences”. The invoice stays exact. Station 6.1 stores the exact amounts and quantities. Spec 025 implements posting.
