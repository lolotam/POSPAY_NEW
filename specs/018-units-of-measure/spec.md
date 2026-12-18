# Feature Specification: Station 6.1 — Units of measure and automatic conversion

**Feature Branch**: `018-units-of-measure` (proposed)  
**Created**: 2026-12-19  
**Status**: Draft — owner decisions pending  
**Station**: 6.1  
**Tier**: Heavy — money, inventory integrity and tenant isolation  
**Input**: Buy by carton, sell by piece, automatic conversion.  
**PRD gap**: “One free-text unit, no conversion.”

## Scope

An item has one base unit in which its stock is maintained. The same item can be purchased, sold or consumed in other configured units. The system converts quantities automatically while preserving the unit, quantity and price the user entered.

A supermarket buys two cartons of water at 6.000 KWD per carton. Each carton contains 24 bottles. Receiving the purchase adds 48 bottles to stock. Selling five bottles at 0.350 KWD each leaves 43 bottles and produces a sale of 1.750 KWD.

The carton and the bottle belong to the same item. They share one stock balance, one cost basis and one inventory history.

### Current state

Verified against repository revision `083af2a0`.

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

## User Scenarios & Testing *(mandatory)*

### User Story 1 — Configure an item's purchase and sale units (Priority: P1)

As an inventory manager, I can define the units in which an item is bought and sold, so staff do not need to calculate conversions manually.

**Why this priority**

Every subsequent purchase, sale and inventory calculation depends on a reliable conversion definition.

**Independent Test**

Create an item with a base unit of piece, a purchase unit of carton containing 24 pieces and a sale unit of piece. Save and reopen it.

**Acceptance Scenarios**

1. **Given** an item measured in pieces, **When** the manager adds a carton containing 24 pieces, **Then** the item displays `1 carton = 24 pieces`.
2. **Given** two different items, **When** one uses cartons of 12 and the other cartons of 24, **Then** both conversions are valid and independent.
3. **Given** an item with a carton purchase default and a piece sale default, **When** the manager opens the purchase and sale screens, **Then** each screen selects its corresponding default.
4. **Given** an item already used in inventory transactions, **When** the manager attempts to replace its base unit, **Then** the system refuses the change and explains why.
5. **Given** a conversion factor of zero, a negative number or a duplicate unit for the same item, **When** the manager saves it, **Then** the system refuses it without changing the existing configuration.

---

### User Story 2 — Purchase by carton and receive stock in pieces (Priority: P1)

As a purchasing employee, I can enter the supplier's quantity and price in cartons while the warehouse receives the equivalent quantity in pieces.

**Why this priority**

This closes the primary purchasing gap and prevents stock and cost discrepancies.

**Independent Test**

Purchase two cartons containing 24 pieces each at 6.000 KWD per carton against an empty warehouse.

**Acceptance Scenarios**

1. **Given** a carton contains 24 pieces, **When** two cartons are purchased at 6.000 KWD each, **Then** the purchase total is 12.000 KWD and stock increases by 48 pieces when received.
2. **Given** no previous stock, **When** the purchase is posted, **Then** the item's calculated cost is 0.250 KWD per piece.
3. **Given** a purchase order for ten cartons, **When** four cartons are received, **Then** stock increases by 96 pieces and six cartons remain outstanding.
4. **Given** stock was updated during receipt, **When** the purchase invoice is created, **Then** the same 96 pieces are not added again.
5. **Given** a supplier quotation for three cartons, **When** it becomes a purchase order and subsequently a purchase invoice, **Then** the selected unit, factor, quantity and price survive each transition.

---

### User Story 3 — Sell by piece or carton from one stock balance (Priority: P1)

As a cashier, I can sell an item in any permitted sale unit and see the correct price and available quantity.

**Why this priority**

Selling from the same balance that purchasing replenishes is the station's core business outcome.

**Independent Test**

Start with 48 pieces. Sell one carton containing 24 pieces and five individual pieces.

**Acceptance Scenarios**

1. **Given** 48 pieces in stock, **When** the cashier sells five pieces at 0.350 KWD each, **Then** the invoice totals 1.750 KWD and 43 pieces remain.
2. **Given** 43 pieces in stock, **When** the cashier sells one carton of 24, **Then** 19 pieces remain.
3. **Given** 19 available pieces, **When** the cashier requests one carton of 24, **Then** the existing insufficient-stock policy evaluates a demand of 24 pieces.
4. **Given** the same item appears in the cart as one carton and five pieces, **When** checkout validates availability, **Then** it evaluates the combined demand of 29 pieces.
5. **Given** a sale containing different units of the same item, **When** the receipt is printed, **Then** each line displays its own unit, quantity, price and total.

---

### User Story 4 — Return or reverse goods without losing the original conversion (Priority: P1)

As a cashier or purchasing employee, I can reverse a transaction using the quantities and prices that applied when it was recorded.

**Why this priority**

A conversion error during a return can create stock, destroy stock or refund more money than the customer paid.

**Independent Test**

Sell a carton of 24 pieces for 8.400 KWD, change the current carton configuration and return the original sale.

**Acceptance Scenarios**

1. **Given** an invoice for a carton containing 24 pieces, **When** the current carton definition changes to 20 pieces and the original invoice is voided, **Then** exactly 24 pieces are restored.
2. **Given** a customer returns part of a carton, **When** the return is permitted under Q2, **Then** the refund uses the original line's remaining refundable value and the returned base quantity.
3. **Given** 20 of the original 24 pieces have already been returned, **When** another five pieces are submitted, **Then** the return is refused.
4. **Given** a supplier purchase of two cartons, **When** one carton is returned to the supplier, **Then** stock decreases by the original carton factor and the supplier adjustment uses the original purchase amounts.
5. **Given** the same item occurs on two invoice lines with different units or prices, **When** one line is returned, **Then** only that original line's return allowance is consumed.

---

### User Story 5 — Preserve units through holds, layaways and sales orders (Priority: P1)

As a sales employee, I can save, resume and fulfil a transaction without losing its unit selection or reserving the wrong stock.

**Why this priority**

A carton reserved as one piece makes unavailable stock appear available to other cashiers.

**Independent Test**

Create a hold for one carton of 24 pieces against 30 available pieces. Check availability from another checkout and resume the hold.

**Acceptance Scenarios**

1. **Given** a held sale for one carton of 24, **When** another cashier checks availability, **Then** the hold accounts for 24 pieces.
2. **Given** the held sale is resumed, **When** it is completed, **Then** its own reservation is excluded from competing reservations and 24 pieces are deducted once.
3. **Given** a sales order for three cartons, **When** one carton is invoiced, **Then** 24 pieces are deducted and the remaining reservation represents 48 pieces.
4. **Given** an unfulfilled reservation, **When** the document is cancelled or expires under its existing rules, **Then** its corresponding base quantity is released once.
5. **Given** a layaway containing two cartons, **When** it is completed, **Then** the resulting invoice retains two cartons and inventory and cost calculations use 48 pieces.

---

### User Story 6 — Scan a barcode for a specific packaging unit (Priority: P2)

As a supermarket cashier, I can scan a carton or an individual bottle and receive the correct item, unit and price automatically.

**Why this priority**

Unit-specific scanning reduces cashier mistakes and removes manual unit selection during high-volume checkout.

**Independent Test**

Assign different barcodes to the piece and carton of the same item. Scan each once.

**Acceptance Scenarios**

1. **Given** a piece barcode and carton barcode, **When** each is scanned, **Then** the cart contains one piece and one carton with their corresponding prices.
2. **Given** that cart, **When** checkout completes, **Then** stock decreases by 25 pieces.
3. **Given** an existing barcode or PLU assigned within the company, **When** another item-unit mapping attempts to claim the same lookup value, **Then** the system refuses an ambiguous assignment.
4. **Given** two different companies, **When** each assigns the same barcode to its own item, **Then** each company resolves only its own mapping.

---

### User Story 7 — Consume ingredients and record waste in convenient units (Priority: P2)

As a restaurant or salon employee, I can enter consumption in grams or millilitres even when inventory is maintained in kilograms or litres.

**Why this priority**

Recipe costing and consumption must agree with the quantity purchased and stocked.

**Independent Test**

Configure flour with a kilogram base unit, a gram conversion factor of 0.001 and a cost of 1.200 KWD per kilogram.

**Acceptance Scenarios**

1. **Given** a recipe requiring 250 grams, **When** four portions are prepared, **Then** ingredient consumption is 1.000 kilogram and its cost is 1.200 KWD.
2. **Given** a waste entry of 100 grams, **When** it is recorded, **Then** its cost is 0.120 KWD.
3. **Given** an existing waste workflow that records a log without deducting inventory, **When** the entry is saved, **Then** conversion changes its calculated cost without introducing an additional stock movement.
4. **Given** a restaurant order settled through split payments, **When** the order finishes settlement, **Then** its converted ingredient quantities are deducted once.
5. **Given** a weighable item priced at 2.400 KWD per kilogram, **When** the cashier weighs 0.350 kilograms, **Then** the customer pays 0.840 KWD and stock decreases by 0.350 kilograms.

---

### User Story 8 — Continue operating after migration (Priority: P1)

As an existing merchant, I can continue selling and purchasing my existing items without having to configure conversions immediately.

**Why this priority**

Existing stock, historical invoices and active documents must remain usable after the feature is introduced.

**Independent Test**

Migrate a tenant containing legacy items, active holds, purchase orders, sales, recipes and existing stock. Compare balances and document amounts before and after migration.

**Acceptance Scenarios**

1. **Given** an existing item with `unit = pcs`, **When** migration completes, **Then** it has a piece base unit with factor 1 and unchanged stock and prices.
2. **Given** a legacy item with a custom unit such as `علبة`, **When** migration completes, **Then** its original label remains available without an inferred packaging factor.
3. **Given** an existing invoice without conversion information, **When** it is viewed or reversed, **Then** its historical quantity retains its original one-to-one meaning.
4. **Given** an existing recipe whose text unit differs from the item's unit, **When** migration completes, **Then** the discrepancy is identified for review without automatically rescaling inventory.
5. **Given** the migration runs again, **When** it finishes, **Then** no duplicate unit or item-unit mapping exists.

## Edge Cases

| Case | Required behaviour |
| --- | --- |
| Fractional conversion | A conversion producing more than three base-quantity decimals follows Q3. Silent truncation is prohibited. |
| Whole-piece items | An item configured for whole pieces refuses a transaction resulting in a fractional piece. |
| Fractional cartons | The permitted quantity increment determines whether `0.5 carton` is allowed. The resulting base quantity must remain valid. |
| Weighable items | A measured quantity affects stock and money exactly once. The system must distinguish a quantity-one weighed line from one kilogram. |
| Sub-gram quantities | A recipe may retain four decimal places. Its final physical inventory deduction must satisfy the stock precision policy. |
| Repeated conversion | Historical documents use their stored conversion snapshot. A quantity already expressed in base units is never converted again. |
| Price rounding | A carton costing 10.000 KWD and containing 24 pieces has a calculated unit cost of approximately 0.416666 KWD. The purchase remains 10.000 KWD even when the stored base cost rounds to 0.417 KWD. |
| Different-unit returns | Returned quantities are compared in base units against the original line. Refund allocation follows the original financial amounts. |
| Last partial return | The final eligible return receives the remaining refundable minor units so cumulative refunds equal the permitted original amount. |
| Mixed units in one document | Lines with distinct units or prices remain distinguishable. Stock validation aggregates their base quantities. |
| Changed carton size | A carton configuration changed from 24 to 20 affects future selections only. Existing accepted documents retain 24. |
| Inactive units | New transactions cannot select an inactive mapping. Historical documents remain readable and reversible. |
| Duplicate barcode | An ambiguous barcode or PLU within one tenant cannot select an arbitrary item or unit. |
| Serial-numbered items | A carton of 12 serial-numbered pieces requires 12 valid serial numbers wherever serial allocation is required. Fractional serial quantities are refused. |
| Untracked items | Unit selection does not cause an untracked item or service to start generating stock movements. |
| Quantity overflow | A conversion or cumulative balance outside the supported quantity range is refused before any stock or financial write. |
| Missing unit configuration | Legacy requests without a selected unit retain factor-one base-unit semantics. A supplied invalid unit is refused. |
| Concurrent checkout | Two cashiers competing for the last carton cannot both consume the same available pieces when negative stock is prohibited. |
| Offline checkout | A captured unit, factor and price remain identifiable during reconciliation. A changed or unverifiable conversion cannot silently reinterpret the sale. |
| Existing ambiguous data | Unknown relationships between legacy labels are reported. No conversion is inferred from spelling, translation or packaging names. |

## Requirements *(mandatory)*

### Functional Requirements

#### A. Unit catalogue and item configuration

- **FR-001**: The system MUST provide a tenant-owned catalogue of units of measure with a stable identifier, code, Arabic name, English name and active status.
- **FR-002**: Every item MUST have exactly one base unit. Its conversion factor MUST equal 1.
- **FR-003**: An item MAY have additional purchase, sale or consumption units.
- **FR-004**: Every additional unit MUST define a positive, exact conversion factor representing the number of base units in one selected unit.
- **FR-005**: Conversions MUST be item-specific. A carton may contain 12 pieces for one item and 24 pieces for another.
- **FR-006**: Every conversion MUST resolve directly to the item's base unit. Chained and circular conversion definitions are prohibited.
- **FR-007**: The system MUST support one default purchase unit and one default sale unit per item, falling back to its base unit.
- **FR-008**: The system MUST prevent duplicate mappings for the same tenant, item and unit.
- **FR-009**: Each mapping MUST define its permitted quantity increment and applicable transaction contexts.
- **FR-010**: The system MUST refuse a base-unit replacement after the item has stock, movements, reservations or transaction history.
- **FR-011**: An authorised user MUST be able to deactivate a conversion without removing its historical references.
- **FR-012**: Changes to conversion factors, defaults, prices, barcodes and activation status MUST be auditable with the actor, timestamp, previous value and new value.

#### B. Quantity conversion and precision

- **FR-013**: The canonical stock quantity MUST be the entered quantity multiplied by the applicable conversion factor.
- **FR-014**: All stock balances, reservation quantities, minimum-stock thresholds and physical stock movements MUST be expressed in the item's base unit.
- **FR-015**: The server MUST derive the conversion factor from the authorised item-unit configuration or an existing document snapshot. A client-supplied factor is never authoritative.
- **FR-016**: Quantity conversion MUST use exact decimal or rational arithmetic. Floating-point arithmetic MUST NOT determine persisted converted quantities or financial amounts.
- **FR-017**: Converted inventory quantities MUST fit the existing `numeric(12,3)` stock precision and range.
- **FR-018**: The system MUST apply the owner-selected policy for quantities that cannot be represented exactly at inventory precision. See Q3.
- **FR-019**: The system MUST validate quantity increments, physical divisibility, permitted signs and cumulative quantities before committing a transaction.
- **FR-020**: The system MUST aggregate demand by tenant, stock location and item across all selected units before checking availability.
- **FR-021**: A conversion failure MUST refuse the complete affected transaction without leaving partial stock, reservation, money or accounting changes.

#### C. Purchasing and supplier quotations

- **FR-022**: Supplier quotations, purchase orders, purchase receipts and direct purchases MUST allow an authorised purchase unit to be selected.
- **FR-023**: Purchase entry MUST display the selected quantity, unit, price per selected unit, equivalent base quantity and line total.
- **FR-024**: The purchasing workflow MUST retain the original unit and factor when converting a quotation into a purchase order and an order into a receipt or invoice.
- **FR-025**: Partial receiving MUST enforce the original line's remaining receivable base quantity, including repeated entries for that line in one request.
- **FR-026**: Received, accepted and rejected quantities MUST remain distinguishable in the selected unit and their corresponding base quantities.
- **FR-027**: Only accepted quantities that the existing workflow posts to inventory MUST affect stock.
- **FR-028**: Creating an invoice for stock already received MUST NOT add that stock a second time. Existing `STOCK_ALREADY_UPDATED` protection MUST remain effective.
- **FR-029**: Purchase cancellation, reversal and supplier returns MUST use the original converted quantities and applicable historical amounts.
- **FR-030**: Supplier quotation comparison MUST compare equivalent costs per base unit while retaining each supplier's quoted packaging, quantity and amount.
- **FR-031**: Supplier cost history and cumulative supplier purchase quantities MUST distinguish the supplier's original pricing unit from the item's base-unit cost and quantity.

#### D. Sales and POS

- **FR-032**: POS and ordinary sale entry MUST allow selection of an active sale unit for an eligible item.
- **FR-033**: Changing the selected unit MUST refresh the applicable price, equivalent base quantity, available quantity and line total.
- **FR-034**: A sale line MUST retain its selected unit independently of other lines for the same item.
- **FR-035**: The POS MUST NOT merge lines whose unit, conversion snapshot, price or other commercially significant attributes differ.
- **FR-036**: The server MUST validate the selected unit price against the applicable catalogue, unit pricing and existing price-override permissions. See Q1.
- **FR-037**: Checkout, stock deduction, stock movements and cost-of-goods calculations MUST use the same validated base quantity.
- **FR-038**: A weighed sale MUST derive its physical quantity from the validated measurement and its configured measurement unit. The system MUST NOT multiply an already weighted price by the same weight a second time.
- **FR-039**: The existing `is_weighable` permission MUST remain authoritative for scale-based pricing.
- **FR-040**: Existing modifier, discount, tax, serial-number, split-bill and POS profile restrictions MUST remain effective after unit selection.
- **FR-041**: Serial-number requirements MUST be evaluated against the number of physical base units being allocated or returned.
- **FR-042**: Receipts, invoices, document details and reprints MUST display the unit and price that applied when the transaction was recorded.

#### E. Held sales, layaways and sales orders

- **FR-043**: Held-sale cart data MUST retain the selected unit identity, conversion factor, entered quantity and converted base quantity.
- **FR-044**: All reservation readers, including checkout and layaway completion, MUST interpret held quantities using the same base-unit calculation.
- **FR-045**: Resuming a held sale MUST preserve the captured conversion and exclude that hold from competing reservations.
- **FR-046**: Layaway creation and completion MUST preserve the agreed unit, quantity and price while applying the appropriate base quantity to availability, stock and cost calculations.
- **FR-047**: Sales-order confirmation, partial invoicing, cancellation and invoice reversal MUST reserve, fulfil and release the corresponding base quantities.
- **FR-048**: Fulfilment MUST be tracked against the original order line. Different lines of the same item MUST NOT consume each other's remaining quantity.
- **FR-049**: This station MUST preserve the existing timing of reservations and stock deductions for each workflow.

#### F. Returns, cancellations and historical documents

- **FR-050**: Every new return line MUST identify its original sale or purchase line.
- **FR-051**: Return eligibility MUST be calculated from the original base quantity less all previously accepted, non-cancelled return quantities for that line.
- **FR-052**: The system MUST apply the owner-selected different-unit return policy. See Q2.
- **FR-053**: A permitted different-unit return MUST calculate its financial entitlement from the original line's stored amounts, discounts, tax and previous refunds.
- **FR-054**: A return MUST NOT use the current catalogue selling price or a replacement packaging price to determine the original refund entitlement.
- **FR-055**: Partial financial allocations MUST use exact minor-unit arithmetic. The final eligible return MUST reconcile the remaining refundable amount without exceeding the original entitlement.
- **FR-056**: Sale voids, purchase reversals and cancelled returns MUST reverse the actual historical physical quantity associated with the affected line.
- **FR-057**: Existing tender-level refund caps, shift requirements, loyalty reversal rules and accounting protections MUST remain effective.
- **FR-058**: Changing or deactivating an item-unit mapping MUST NOT change posted transactions or accepted historical document snapshots.

#### G. Money and costing

- **FR-059**: `items.cost_price` and `items.selling_price` MUST continue to represent amounts per base unit.
- **FR-060**: A document's unit price MUST represent the price of its selected commercial unit, subject to the existing weighed-line convention.
- **FR-061**: The system MUST support the owner-selected sale-unit pricing policy. See Q1.
- **FR-062**: A purchase line's cost contribution MUST use its original eligible purchase value and converted base quantity. The system MUST NOT reconstruct that value by multiplying a rounded base-unit cost by the converted quantity.
- **FR-063**: Existing weighted-average costing MUST use the previous stock in base units, the previous base-unit cost, the eligible incoming line value and the incoming base quantity.
- **FR-064**: Purchase cost history and supplier last-cost records used for cost comparison MUST store or expose the equivalent cost per base unit.
- **FR-065**: Cost of goods sold, recipe costing and waste costing MUST use the converted base quantity and the applicable base-unit cost.
- **FR-066**: All financial calculations MUST follow Constitution II. Money is stored at scale 3, calculated using exact minor units and rounded half-up per line to the currency's minor unit.
- **FR-067**: KWD, BHD and OMR MUST retain three currency decimals. SAR, AED and QAR MUST retain two. Existing authorised dealership import-currency rules remain unchanged.
- **FR-068**: The server MUST calculate and validate financial totals independently of the client.
- **FR-069**: Unit conversion MUST NOT introduce duplicate customer, supplier, cash drawer or general-ledger postings.

#### H. Barcodes and lookup

- **FR-070**: A tenant MUST be able to associate a distinct barcode with an active item-unit mapping.
- **FR-071**: Existing item barcodes MUST continue to resolve to the item's base unit unless an explicit authorised reassignment is made.
- **FR-072**: Exact barcode lookup MUST return the item, selected unit, conversion factor, applicable unit price and available stock information.
- **FR-073**: Barcode and PLU lookup MUST resolve unambiguously within the tenant across existing item identifiers and new unit barcodes.
- **FR-074**: Duplicate assignments MUST be prevented under concurrent writes.
- **FR-075**: Barcode lookup MUST preserve leading zeros and existing authorised warehouse and branch scope.
- **FR-076**: A purchase-only unit barcode MUST NOT permit an otherwise prohibited sale.

#### I. Recipes, waste and measured inventory

- **FR-077**: Recipe ingredients and waste entry MUST allow selection of a compatible configured unit for the referenced item.
- **FR-078**: Recipe costing MUST convert the entered ingredient quantity to its base quantity before applying the item's base-unit cost.
- **FR-079**: Ingredient deduction MUST apply the existing recipe yield, portion and waste rules together with the unit conversion exactly once.
- **FR-080**: Ingredient quantities MUST retain the existing four-decimal input precision until the final applicable inventory precision boundary.
- **FR-081**: Both ordinary and split restaurant settlement MUST use the same conversion semantics and preserve existing prevention of duplicate ingredient deductions.
- **FR-082**: Waste logging MUST retain the entered unit and quantity and calculate the cost from the converted quantity.
- **FR-083**: Waste logging MUST preserve its existing stock-posting behaviour. Introducing a new automatic waste deduction is outside this station.
- **FR-084**: A unit label alone MUST NOT establish a conversion between incompatible measurements, such as litres and kilograms.

#### J. Existing data and compatibility

- **FR-085**: Migration MUST create one factor-one base mapping for every existing item.
- **FR-086**: Existing non-empty item unit labels MUST be preserved. Null or blank labels MUST receive the existing `pcs` fallback.
- **FR-087**: Existing stock balances, reservations, minimum-stock values, movement quantities, item costs, selling prices and historical document totals MUST remain numerically unchanged.
- **FR-088**: Migration MUST NOT infer carton sizes, weights, densities or other relationships from legacy text.
- **FR-089**: Legacy transaction lines without a structured conversion MUST retain their historical factor-one interpretation.
- **FR-090**: Ambiguous recipe and waste unit relationships MUST be identified for review. Historical financial records MUST remain unchanged.
- **FR-091**: Existing open orders, holds and layaways MUST remain resumable using their original quantitative meaning.
- **FR-092**: An omitted unit identifier from a legacy client MUST mean the base unit. New unit-aware screens MUST submit the actual selected unit.
- **FR-093**: Existing `items.unit`, `recipe_ingredients.unit` and `waste_log.unit` text MUST remain available during compatibility migration. Structured unit identities become authoritative for new unit-aware writes.
- **FR-094**: The migration MUST be repeatable without creating duplicate records or changing previously migrated balances.

#### K. Tenant isolation, permissions and transaction integrity

- **FR-095**: Every new tenant-owned table MUST carry `tenant_id` and enforce enabled and forced PostgreSQL RLS using the existing `app.tenant_id` policy.
- **FR-096**: Every new tenant-owned reference MUST use an appropriate composite tenant foreign key. An item-unit reference MUST also belong to the referenced item.
- **FR-097**: All tenant reads and writes MUST run through the existing tenant-scoped helpers and explicitly filter by tenant.
- **FR-098**: The server MUST validate item, unit, original line, warehouse, branch and document ownership and the actor's company, business and branch scope.
- **FR-099**: Unit configuration MUST follow existing catalogue-management permissions. Unit selection MUST follow the permissions of the originating transaction.
- **FR-100**: Conversion, quantity validation, reservation changes, stock changes and related financial writes MUST be atomic within their existing transaction boundaries.
- **FR-101**: The system MUST follow `docs/pospay/LOCK_ORDER.md`. Conversion changes and document processing MUST NOT introduce an opposite lock order.
- **FR-102**: Where stock locks are required, affected item rows MUST be acquired in deterministic identifier order before the corresponding warehouse-stock rows. A Unit-of-Measure configuration lock, if required, MUST have a documented consistent position in that order.
- **FR-103**: Tracked inserts affecting `tenant_usage` and subsequent ledger locks MUST respect the established stock-before-storage-before-ledger order.
- **FR-104**: Concurrent configuration changes MUST NOT allow a transaction to combine a quantity calculated using one factor with a price or stock movement calculated using another.
- **FR-105**: Existing retry, duplicate-submission and offline-reconciliation protections MUST preserve the captured conversion and prevent duplicate inventory or financial effects.

#### L. User interface and reporting

- **FR-106**: The item editor MUST expose the base unit, additional units, conversion factors, purchase and sale defaults, applicable pricing, barcodes and active status.
- **FR-107**: Transaction screens MUST clearly distinguish the selected commercial quantity from its equivalent base quantity.
- **FR-108**: Stock reports and inventory availability MUST identify their base unit. Where a packaging equivalent is shown, the underlying base balance MUST remain visible.
- **FR-109**: Document and report aggregation MUST NOT add quantities from different units without first converting them to a common basis.
- **FR-110**: All new interface text MUST support Arabic RTL and English LTR through the project's translation files.
- **FR-111**: Changed screens MUST satisfy the project's responsive requirements at 390, 820, 1024 and 1440 px in both directions, including contained table scrolling and the applicable 44 px touch targets.
- **FR-112**: New and touched interface components MUST follow the project's ui-sdk migration rules.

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

Constraints:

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

Constraints:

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

The planning stage must confirm that the proposed factor precision represents every supported conversion without silent approximation. Unsupported factors must be refused explicitly.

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

Existing `quantity` and `unit_price` retain their commercial meaning. Existing financial fields remain authoritative for the document's recorded money.

Where the document uses a different quantity field, such as `quantity_received`, the corresponding snapshot follows that field's meaning.

Additional proposed fields:

| Table | Proposed field | Purpose |
| --- | --- | --- |
| `purchase_order_items` | `received_base_quantity` | Cumulative received physical quantity |
| `purchase_receipt_items` | `base_quantity_received` | Physical quantity received |
| `purchase_receipt_items` | `base_quantity_accepted` | Physical quantity accepted |
| `purchase_receipt_items` | `base_quantity_rejected` | Physical quantity rejected |
| `sales_order_items` | `fulfilled_base_quantity` | Cumulative fulfilled physical quantity |
| `purchase_items` | `original_purchase_item_id` | Exact source line for supplier returns |
| `sale_items` | `original_sale_item_id` | Reuse the existing customer-return reference |
| `sale_items` | `measured_quantity` | Preserve the physical measurement when commercial quantity alone is insufficient |

Constraints:

- Composite `(tenant_id, item_id, item_unit_id)` references `item_units(tenant_id, item_id, id)`.
- Return-origin references use composite tenant foreign keys.
- The originating document and item must also match the return line.
- Legacy and permitted non-catalogue lines may have no structured mapping.
- New eligible item-linked lines must have complete conversion information.
- Posted conversion snapshots are immutable.
- Receipt quantity fields must reconcile accepted and rejected quantities.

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

#### 6. `recipe_ingredients` and `waste_log` — existing tables extended

| Proposed column | Type | Purpose |
| --- | --- | --- |
| `item_unit_id` | UUID, nullable for unresolved legacy records | Structured unit selection |
| `conversion_factor` | numeric(20,9) | Applicable conversion snapshot |
| `base_quantity` | Exact decimal with sufficient intermediate precision | Converted ingredient or waste quantity |

Existing `quantity` remains `numeric(12,4)`. Existing `unit` retains the entered or historical label.

For recipe ingredients, the composite mapping reference uses `ingredient_item_id`. For waste, it uses `item_id`.

Final stock movements must satisfy the three-decimal inventory precision policy.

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

The existing scale-three item cost remains an approximation where the exact allocation contains fractions of a fils. This station preserves the authoritative transaction amount. Inventory valuation residual accounting belongs to station 6.2.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A merchant can configure an item with a carton of 24 pieces, purchase two cartons and sell five pieces without manually entering any converted quantity. Closing stock is exactly 43 pieces.
- **SC-002**: Across all acceptance examples, the selected commercial quantity and equivalent base quantity remain consistent through quotation, order, receipt, invoice, sale, return and cancellation.
- **SC-003**: Receiving a purchase order and subsequently invoicing it produces exactly one inventory increase for the quantity received.
- **SC-004**: A sale containing one carton of 24 and five pieces consumes exactly 29 pieces, including when the two lines have different prices.
- **SC-005**: Every tested hold, layaway and sales-order reservation uses the correct physical quantity. Completing or cancelling a document releases or consumes that quantity exactly once.
- **SC-006**: Every tested full return or void restores the original physical quantity and eligible financial value, including transactions whose current conversion configuration has changed.
- **SC-007**: Cumulative partial refunds never exceed the original refundable amount. A final full return reconciles to the original permitted amount within zero minor units of difference.
- **SC-008**: Supplier quotations expressed in different packaging units can be compared by equivalent base-unit cost without losing their original quoted amounts.
- **SC-009**: Scanning a piece barcode and a carton barcode identifies the correct unit in every configured barcode acceptance case.
- **SC-010**: A weighed sale of 0.350 kg at 2.400 KWD/kg charges exactly 0.840 KWD and consumes exactly 0.350 kg.
- **SC-011**: Four recipe portions of 250 g consume exactly 1.000 kg of stock. A 100 g waste entry at 1.200 KWD/kg records exactly 0.120 KWD of waste cost.
- **SC-012**: Migration changes zero existing stock balances, reserved balances, historical invoice totals, supplier obligations or customer balances.
- **SC-013**: All tested attempts to use another tenant's unit, mapping, document line or barcode configuration are refused without exposing or changing that tenant's data.
- **SC-014**: Concurrent transactions cannot consume the same unavailable stock, exceed the original return allowance or assign an ambiguous barcode.
- **SC-015**: All changed screens pass the eight required viewport and language-direction combinations without horizontal page overflow or inaccessible unit-selection controls.

## Acceptance and Verification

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

Each affected workflow requires positive and negative cases. Regression tests must demonstrate the incorrect pre-feature behaviour where applicable.

### Money correctness

Tests must cover:

- 6.000 KWD divided across 24 pieces.
- 10.000 KWD divided across 24 pieces.
- Mixed-unit discounts and taxes.
- Partial returns with remaining minor-unit allocation.
- Final full-return reconciliation.
- Zero-priced permitted items.
- KWD, BHD and OMR three-decimal rounding.
- SAR, AED and QAR two-decimal rounding.
- Rejection of inconsistent client totals.
- Weighed-line pricing without double multiplication.

### Concurrency

Real concurrency races that PGlite cannot reproduce require `*.pg.test.ts` against a local throwaway PostgreSQL instance.

Required races:

1. Two checkouts compete for the last available carton.
2. Two partial receipts compete for the final receivable quantity.
3. Two returns compete for the final refundable quantity.
4. An item-unit change overlaps checkout.
5. Two users assign the same barcode concurrently.
6. Converted multi-item checkout overlaps a stock reversal using the same item rows.

The resulting transactions must preserve stock and money invariants and complete without an introduced `40P01` deadlock or `57014` statement timeout.

### Migration discipline

- Use a contiguous, PM-assigned numbered migration and journal entry.
- Preserve applied migrations.
- Keep the migration compatible with the existing transaction-wrapped migration runner.
- Make data backfill idempotent.
- Include a migration reconciliation report covering item counts, base mappings, unresolved labels, stock totals and historical financial totals.
- Declare the backfill as a data change in the implementation PR.
- No production cleanup, relabelling or purge is authorised by this specification.

### Delivery gates

The implementation must pass the four constitutional gates before review:

- `npx tsc --noEmit --incremental false -p .`
- `npx eslint .`
- `npm run validate:migrations`
- `npx jest --ci`

The heavy review process applies because the station changes money, inventory and tenant-owned data.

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

- **Station 6.2 — Inventory ledger.** New balance-after movement accounting, inventory ledger reconstruction, valuation layers and cumulative rounding-residual accounting.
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

## Owner questions

The following business decisions must be settled before `/speckit-plan`. Recommended choices are listed first. The examples use KWD and exclude tax unless stated otherwise.

### Q1 — Selling price of an alternative unit

**[NEEDS CLARIFICATION]**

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

**[NEEDS CLARIFICATION]**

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

**[NEEDS CLARIFICATION]**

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

## Proposed business defaults for owner confirmation

These defaults allow the draft to remain limited to three blocking clarification markers. They are proposals and may be overridden during clarification.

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

## Clarification record

No owner decisions have been recorded for this station.

Q1, Q2 and Q3 remain open. Accepted answers and any changes to the proposed business defaults must be recorded with their decision date and `owner (card)` attribution before planning. Technical resolutions must be recorded with `PM` attribution.
