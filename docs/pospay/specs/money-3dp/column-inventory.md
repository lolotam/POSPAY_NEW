# Column inventory: numeric columns and their 3-decimal targets
> Scoped source for [MONEY](../../../modules/money/README.md). Preserve clauses and exceptions. Dates, old status, draft numbers and suggested commands are local to this record. See [current evidence](../../../management/PROJECT-STATUS.json).
Station: money-3dp (P0 money foundation). Deliverable of PR 1. See [spec.md](./spec.md), [plan.md](./plan.md), [research.md](./research.md).

## How this was produced

- Source: `src/lib/db/schema.ts` on branch `feat/money-3dp` at commit `40c84c0` (= `pospay/main`), measured 2026-12-03.
- A script listed every `decimal(...)`, `numeric(...)`, `real(...)` and `doublePrecision(...)` column: 323 columns (322 `decimal`, 1 `real`, no `numeric` or `doublePrecision` calls) in 112 of the 210 tables.
- The class of each column was judged from its name, its table, its sibling columns and its comment. Scale alone is not the classifier: the four "scale-2 money" buckets contain one non-money column, and money also sits outside them (see "Reconciliation").
- The schema was cross-checked against the SQL in `drizzle/*.sql` by a static text scan (not by running the migrations): all 322 decimal columns have the same precision and scale in the migrations as in `schema.ts`. One live database column is missing from `schema.ts` (see "Database-only columns"). The scan cannot prove the absence of drift; PR 4 must confirm it against the PGlite catalog.

## Classes

| Class | Meaning | Rule |
|---|---|---|
| money | An amount in the tenant's (or account's) currency | Scale 3 |
| money (unit cost) | Per-unit cost or valuation rate | Scale 3 (owner decision 5) |
| money (foreign currency) | An amount in a currency named by a sibling column (the four `vehicle_imports` source amounts, in `cif_currency`) | Scale 3 |
| money (LKR, import tax) | Ten `vehicle_imports` amounts that the Sri Lankan import-tax calculator produces in LKR for every tenant | Scale 3 for storage; their currency is not the tenant's. Kept as they are (owner decision 1.2) |
| money (sub-minor-unit cost) | A provider cost finer than one minor unit | Keep the higher scale (owner decision 5) |
| money-or-percentage | One column holding an amount or a percentage, chosen by a sibling type column | Must be able to hold a 3-decimal amount |
| quantity | Stock, ordered or labour-hour quantities | Unchanged |
| rate | Exchange rate, points factor, multiplier | Unchanged |
| percentage | Tax, discount, interest or portion in percent | Unchanged |
| other | Physical measures, coordinates, day counts | Unchanged |

## Target types (owner decisions 4 and 5, decided 2026-12-03)

- Money now at (10,2) or (12,2) goes to `numeric(14,3)`, the PRD type. Integer digits grow from 8 or 10 to 11.
- Money now at (14,2) or (15,2) goes to `numeric(16,3)` so that no column loses integer digits ((14,3) would cut them from 12 or 13 to 11). These 70 rows are marked **[D4]**: the type was set by owner decision 4 on 2026-12-03.
- Rows marked **[D5]** were set by owner decision 5 on 2026-12-03 (unit costs at scale 3; exchange rate, loyalty factors and SMS cost unchanged).
- No integer-digit count is ever reduced by a recommended target.

## Summary

| Measure | Count |
|---|---|
| Numeric columns in `schema.ts` | 323 |
| Columns to alter (recommended) | 247 |
| Columns kept as they are | 76 |
| Tables with at least one altered column | 97 |
| Altered columns in vehicle tables (auto_service, dealership, insurance) | 62 |
| Rows set by owner decision 4 | 70 |
| Rows set by owner decision 5 | 11 |
| Database-only column to re-create (generated) | 1 |

By class (sums to 323):

| Class | Columns |
|---|---|
| money | 220 |
| percentage | 22 |
| money-or-percentage | 5 |
| quantity | 38 |
| money (unit cost) | 8 |
| rate | 5 |
| other | 10 |
| money (foreign currency) | 4 |
| money (LKR, import tax) | 10 |
| money (sub-minor-unit cost) | 1 |

By current type (sums to 323):

| Current type | Columns |
|---|---|
| (12,2) | 163 |
| (15,2) | 48 |
| (12,3) | 31 |
| (5,2) | 23 |
| (14,2) | 22 |
| (6,2) | 12 |
| (10,2) | 11 |
| (10,4) | 3 |
| (8,2) | 2 |
| (12,4) | 2 |
| (5,1) | 2 |
| (12,6) | 1 |
| (7,2) | 1 |
| (10,3) | 1 |
| real | 1 |

By target (sums to 323):

| Target | Columns |
|---|---|
| numeric(14,3) | 169 |
| keep as is | 76 |
| numeric(16,3) [D4] | 70 |
| numeric(14,3) [D5] | 8 |

## Reconciliation with the brief

- The brief counts "about 244" money columns: 163 at (12,2), 48 at (15,2), 22 at (14,2), 11 at (10,2). Those four buckets do hold 244 columns.
- Not money inside those buckets: `recipes.yield_quantity`.
- Money (or possibly money) outside those buckets: `commission_rates.rate (6,2)`, `commissions.rate (6,2)`, `notification_logs.cost (10,4)`, `payment_terms.discount (5,2)`, `payment_schedules.discount (5,2)`.
- So 243 bucket columns plus the 4 small money-or-percentage columns give the 247 columns to alter; `notification_logs.cost` is money but keeps scale 4.

## Database-only columns (not in `schema.ts`)

| Table | Column | Type in the database | Source | Action |
|---|---|---|---|---|
| pos_closing_reconciliation | difference | `DECIMAL(15,2) GENERATED ALWAYS AS (actual_amount - expected_amount) STORED` | `drizzle/0024_pos_profiles_enhanced.sql` line 202; no later migration drops it (static scan) | PostgreSQL refuses to change the type of a column that a generated column uses. PR 4 must drop `difference`, alter `actual_amount` and `expected_amount`, then add `difference` again at scale 3. `drizzle-kit generate` will not emit this; it is written by hand. |

Other decimal columns found only in old migrations (`items.current_stock`, `items.min_stock`, `pos_profiles.tax_rate`, and the two bundle-component tables) appear to have been dropped later; none is money at scale 2 except `service_type_bundle_components.rate`, whose table appears dropped. PR 4 confirms this from the PGlite catalog.

## Money that is not in a numeric column

These hold amounts as JSON numbers or strings; a column type change does not reach them. Rule (data-model.md section 1): new records write amounts as decimal strings produced by the money module; readers accept both strings and the numbers older payloads hold. PR 3 lists every writer and reader of each column below before changing any; this table names the columns, not yet every call site.

| Column | Tables | Content |
|---|---|---|
| `tax_breakdown` (jsonb) | work_orders, insurance_estimates, sales, sale_items, restaurant_orders, layaways, layaway_items, purchases, purchase_items, purchase_orders, purchase_order_items, supplier_quotations, supplier_quotation_items, sales_orders, sales_order_items (15 columns) | Per-tax amounts |
| `cart_items` (jsonb) | held_sales | quantity, unitPrice, total per line |
| `line_items` (jsonb) | billing_invoices | amount per company |
| `additional_costs_breakdown` (jsonb) | vehicle_imports | cost lines |
| `estimate_snapshot` (jsonb) | insurance_estimate_revisions (line 2013) | `originalSubtotal`, `originalTaxAmount`, `originalTotal` copied as numeric strings (`src/app/api/insurance-estimates/[id]/submit/route.ts` lines 79-81) |
| `modifiers` (jsonb) | restaurant_order_items (line 2308) | modifier prices as JSON numbers (`src/app/api/restaurant-orders/[id]/items/route.ts` line 190) |
| `items_snapshot`, `items_template`, `items` (jsonb) | schema lines 2014, 2054, 4834 | document line snapshots; check for amounts in PR 3 |

No money is stored in an `integer` or `bigint` column (loyalty points are integers and are not money).

## Currency, time-zone and country default columns (for PR 2)

| Line | Table | Column | Default today | Target |
|---|---|---|---|---|
| 205 | accounts | currency | 'LKR' | 'KWD' |
| 259 | pricing_tiers | currency | 'LKR' | unchanged until the billing rework (owner decision 1.1) |
| 284 | tenants | currency | 'LKR' | 'KWD' |
| 463 | payment_deposits | currency | 'LKR' | unchanged (owner decision 1.1; wallet in the fixed billing currency, decision 1.4) |
| 518 | credit_transactions | currency | 'LKR' | unchanged (owner decisions 1.1 and 1.4) |
| 4580 | payhere_transactions | currency | 'LKR' | unchanged (owner decision 1.1) |
| 4660 | chart_of_accounts | currency | 'LKR' | 'KWD' |
| 5243 | payment_requests | currency | 'LKR' | 'KWD' |
| 1379 | vehicle_imports | cif_currency | 'USD' | unchanged (owner decision 1.2) |
| 4624 | exchange_rate_cache | base_currency | 'USD' | unchanged (owner decision 1.2) |
| 208 | accounts | timezone | 'Asia/Colombo' | 'Asia/Kuwait' |
| 287 | tenants | timezone | 'Asia/Colombo' | 'Asia/Kuwait' |
| 204 | accounts | country | 'LK' | 'KW' (owner decision 1.3) |
| 283 | tenants | country | 'LK' | 'KW' (owner decision 1.3) |

## Full inventory

Line numbers are those of `src/lib/db/schema.ts` at commit `40c84c0`. "keep" means no change.


### accounts

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 217 | wallet_balance | (10,2) | money | numeric(14,3) |  |

### pricing_tiers

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 257 | price_monthly | (10,2) | money | numeric(14,3) |  |
| 258 | price_yearly | (10,2) | money | numeric(14,3) |  |

### tenants

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 293 | tax_rate | (5,2) | percentage | keep (5,2) |  |

### subscription_plans

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 315 | price_monthly | (10,2) | money | numeric(14,3) |  |

### subscription_payments

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 328 | amount | (10,2) | money | numeric(14,3) |  |

### subscriptions

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 382 | subscribed_price_monthly | (10,2) | money | numeric(14,3) |  |
| 383 | subscribed_price_yearly | (10,2) | money | numeric(14,3) |  |

### billing_invoices

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 448 | subtotal | (12,2) | money | numeric(14,3) |  |
| 449 | volume_discount | (12,2) | money | numeric(14,3) |  |
| 450 | total | (12,2) | money | numeric(14,3) |  |

### payment_deposits

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 462 | amount | (12,2) | money | numeric(14,3) |  |

### credit_transactions

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 517 | amount | (12,2) | money | numeric(14,3) |  |
| 520 | balance_after | (12,2) | money | numeric(14,3) |  |

### coupon_codes

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 708 | discount_value | (10,2) | money-or-percentage | numeric(14,3) | Meaning set by coupon_codes.discount_type (percentage | fixed_amount); must hold a 3-decimal amount |

### warehouse_stock

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 794 | current_stock | (12,3) | quantity | keep (12,3) |  |
| 795 | reserved_stock | (12,3) | quantity | keep (12,3) |  |
| 796 | min_stock | (12,3) | quantity | keep (12,3) |  |
| 797 | reorder_qty | (12,3) | quantity | keep (12,3) |  |

### stock_transfer_items

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 836 | quantity | (12,3) | quantity | keep (12,3) |  |
| 837 | received_quantity | (12,3) | quantity | keep (12,3) | May differ on receipt |
| 838 | unit_cost | (10,2) | money (unit cost) | numeric(14,3) [D5] | Unit cost / valuation; scale 3 by owner decision 5 |
| 839 | total_cost | (10,2) | money | numeric(14,3) |  |

### pos_profiles

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 873 | max_discount_percent | (5,2) | percentage | keep (5,2) |  |

### pos_opening_balances

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 955 | opening_amount | (15,2) | money | numeric(16,3) [D4] |  |

### pos_closing_entries

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 972 | total_sales | (15,2) | money | numeric(16,3) [D4] |  |
| 973 | total_returns | (15,2) | money | numeric(16,3) [D4] |  |
| 974 | net_sales | (15,2) | money | numeric(16,3) [D4] |  |

### pos_closing_reconciliation

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 994 | opening_amount | (15,2) | money | numeric(16,3) [D4] |  |
| 995 | expected_amount | (15,2) | money | numeric(16,3) [D4] |  |
| 996 | actual_amount | (15,2) | money | numeric(16,3) [D4] |  |

### loyalty_programs

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 1007 | collection_factor | (10,4) | rate | keep (10,4) | Points per currency unit |
| 1008 | conversion_factor | (10,4) | rate | keep (10,4) [D5] | Currency per point; default 0.01 was tuned for LKR, PR 2 must review the default for KWD |

### customers

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 1063 | balance | (12,2) | money | numeric(14,3) |  |
| 1064 | credit_limit | (12,2) | money | numeric(14,3) |  |

### customer_credit_transactions

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 1097 | amount | (12,2) | money | numeric(14,3) |  |
| 1098 | balance_after | (12,2) | money | numeric(14,3) |  |

### vehicle_inventory

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 1203 | purchase_price | (12,2) | money | numeric(14,3) |  |
| 1204 | asking_price | (12,2) | money | numeric(14,3) |  |
| 1205 | minimum_price | (12,2) | money | numeric(14,3) |  |
| 1215 | sold_price | (12,2) | money | numeric(14,3) |  |
| 1223 | landed_cost | (14,2) | money | numeric(16,3) [D4] |  |
| 1224 | total_expenses | (14,2) | money | numeric(16,3) [D4] |  |
| 1227 | engine_power_kw | (8,2) | other | keep (8,2) | Physical measure |

### trade_in_vehicles

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 1264 | appraisal_value | (12,2) | money | numeric(14,3) |  |
| 1265 | trade_in_allowance | (12,2) | money | numeric(14,3) |  |

### financing_options

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 1280 | min_amount | (12,2) | money | numeric(14,3) |  |
| 1281 | max_amount | (12,2) | money | numeric(14,3) |  |
| 1284 | interest_rate_min | (5,2) | percentage | keep (5,2) |  |
| 1285 | interest_rate_max | (5,2) | percentage | keep (5,2) |  |

### vehicle_sale_details

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 1298 | trade_in_allowance | (12,2) | money | numeric(14,3) |  |
| 1300 | down_payment | (12,2) | money | numeric(14,3) |  |
| 1301 | finance_amount | (12,2) | money | numeric(14,3) |  |
| 1303 | interest_rate | (5,2) | percentage | keep (5,2) |  |
| 1304 | monthly_payment | (12,2) | money | numeric(14,3) |  |
| 1308 | warranty_price | (12,2) | money | numeric(14,3) |  |
| 1310 | commission_amount | (12,2) | money | numeric(14,3) |  |

### vehicle_warranties

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 1331 | price | (12,2) | money | numeric(14,3) |  |

### dealers

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 1351 | commission_rate | (5,2) | percentage | keep (5,2) |  |
| 1352 | credit_limit | (14,2) | money | numeric(16,3) [D4] |  |
| 1353 | current_balance | (14,2) | money | numeric(16,3) [D4] |  |

### vehicle_imports

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 1375 | fob_value | (14,2) | money (foreign currency) | numeric(16,3) [D4] | Amount in cif_currency (import-tax-calculator.ts lines 13-15) |
| 1376 | freight_cost | (14,2) | money (foreign currency) | numeric(16,3) [D4] | Amount in cif_currency (import-tax-calculator.ts lines 13-15) |
| 1377 | insurance_cost | (14,2) | money (foreign currency) | numeric(16,3) [D4] | Amount in cif_currency (import-tax-calculator.ts lines 13-15) |
| 1378 | cif_value | (14,2) | money (foreign currency) | numeric(16,3) [D4] | Amount in cif_currency, not tenant currency |
| 1380 | exchange_rate | (12,6) | rate | keep (12,6) [D5] | Exchange rate |
| 1381 | cif_value_lkr | (14,2) | money (LKR, import tax) | numeric(16,3) [D4] | CIF converted to LKR (cif_value x exchange_rate); the column name carries LKR; renaming is a separate decision |
| 1383 | customs_import_duty | (14,2) | money (LKR, import tax) | numeric(16,3) [D4] | Computed in LKR by calculateImportTax, whatever the tenant currency |
| 1384 | customs_import_duty_rate | (5,2) | percentage | keep (5,2) |  |
| 1385 | surcharge | (14,2) | money (LKR, import tax) | numeric(16,3) [D4] | Computed in LKR by calculateImportTax, whatever the tenant currency |
| 1386 | surcharge_rate | (5,2) | percentage | keep (5,2) |  |
| 1387 | excise_duty | (14,2) | money (LKR, import tax) | numeric(16,3) [D4] | Computed in LKR by calculateImportTax, whatever the tenant currency |
| 1388 | excise_duty_rate | (7,2) | percentage | keep (7,2) | Used as a percentage (exciseBase x rate / 100, import-tax-calculator.ts line 149); (7,2) because Sri Lankan excise rates exceed 999.99 % |
| 1389 | luxury_tax | (14,2) | money (LKR, import tax) | numeric(16,3) [D4] | Computed in LKR by calculateImportTax, whatever the tenant currency |
| 1390 | luxury_tax_rate | (5,2) | percentage | keep (5,2) |  |
| 1391 | vat_amount | (14,2) | money (LKR, import tax) | numeric(16,3) [D4] | Computed in LKR by calculateImportTax, whatever the tenant currency |
| 1392 | vat_rate | (5,2) | percentage | keep (5,2) |  |
| 1393 | pal_charge | (14,2) | money (LKR, import tax) | numeric(16,3) [D4] | Computed in LKR by calculateImportTax, whatever the tenant currency |
| 1394 | cess_fee | (14,2) | money (LKR, import tax) | numeric(16,3) [D4] | Computed in LKR by calculateImportTax, whatever the tenant currency |
| 1395 | total_taxes | (14,2) | money (LKR, import tax) | numeric(16,3) [D4] | Computed in LKR by calculateImportTax, whatever the tenant currency |
| 1396 | total_landed_cost | (14,2) | money (LKR, import tax) | numeric(16,3) [D4] | Computed in LKR by calculateImportTax, whatever the tenant currency |
| 1400 | engine_power_kw | (8,2) | other | keep (8,2) | Physical measure |
| 1413 | additional_costs | (14,2) | money | numeric(16,3) [D4] |  |

### dealer_allocations

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 1436 | asking_price | (12,2) | money | numeric(14,3) |  |
| 1437 | minimum_price | (12,2) | money | numeric(14,3) |  |

### vehicle_expenses

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 1450 | amount | (12,2) | money | numeric(14,3) |  |

### dealer_payments

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 1490 | amount | (14,2) | money | numeric(16,3) [D4] |  |
| 1498 | balance_before | (14,2) | money | numeric(16,3) [D4] |  |
| 1499 | balance_after | (14,2) | money | numeric(16,3) [D4] |  |

### items

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 1581 | cost_price | (12,2) | money (unit cost) | numeric(14,3) [D5] | Unit cost / valuation; scale 3 by owner decision 5 |
| 1582 | selling_price | (12,2) | money | numeric(14,3) |  |
| 1583 | valuation_rate | (12,2) | money (unit cost) | numeric(14,3) [D5] | Unit cost / valuation; scale 3 by owner decision 5 |
| 1584 | core_charge | (12,2) | money | numeric(14,3) | Deposit for returnable parts |
| 1599 | weight | (10,3) | other | keep (10,3) | Weight in kg |

### stock_movements

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 1643 | quantity | (12,3) | quantity | keep (12,3) |  |

### service_types

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 1679 | default_hours | (6,2) | quantity | keep (6,2) | Labour hours |
| 1680 | default_rate | (12,2) | money | numeric(14,3) | Hourly labour price (money per hour), not a percentage |

### labor_guides

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 1693 | hours | (6,2) | quantity | keep (6,2) | Labour hours |

### work_orders

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 1714 | subtotal | (12,2) | money | numeric(14,3) |  |
| 1715 | tax_amount | (12,2) | money | numeric(14,3) |  |
| 1717 | total | (12,2) | money | numeric(14,3) |  |

### work_order_services

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 1735 | hours | (6,2) | quantity | keep (6,2) | Labour hours |
| 1736 | rate | (12,2) | money | numeric(14,3) | Hourly labour price |
| 1737 | amount | (12,2) | money | numeric(14,3) |  |

### work_order_parts

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 1746 | quantity | (12,3) | quantity | keep (12,3) |  |
| 1747 | unit_price | (12,2) | money | numeric(14,3) |  |
| 1748 | discount | (12,2) | money | numeric(14,3) |  |
| 1749 | total | (12,2) | money | numeric(14,3) |  |
| 1750 | core_charge | (12,2) | money | numeric(14,3) |  |

### core_returns

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 1775 | deposit_amount | (12,2) | money | numeric(14,3) |  |

### inspection_damage_marks

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 1857 | position_x | (6,2) | other | keep (6,2) | Image coordinate, 0-100 |
| 1858 | position_y | (6,2) | other | keep (6,2) | Image coordinate, 0-100 |

### insurance_companies

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 1919 | estimate_threshold | (12,2) | money | numeric(14,3) |  |

### insurance_estimates

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 1957 | original_subtotal | (12,2) | money | numeric(14,3) |  |
| 1958 | original_tax_amount | (12,2) | money | numeric(14,3) |  |
| 1959 | original_total | (12,2) | money | numeric(14,3) |  |
| 1960 | approved_subtotal | (12,2) | money | numeric(14,3) |  |
| 1961 | approved_tax_amount | (12,2) | money | numeric(14,3) |  |
| 1962 | approved_total | (12,2) | money | numeric(14,3) |  |

### insurance_estimate_items

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 1987 | hours | (6,2) | quantity | keep (6,2) | Labour hours |
| 1988 | rate | (12,2) | money | numeric(14,3) | Hourly labour price |
| 1992 | quantity | (12,3) | quantity | keep (12,3) |  |
| 1993 | unit_price | (12,2) | money | numeric(14,3) |  |
| 1995 | original_amount | (12,2) | money | numeric(14,3) |  |
| 1996 | approved_amount | (12,2) | money | numeric(14,3) |  |

### sales

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 2093 | subtotal | (12,2) | money | numeric(14,3) |  |
| 2094 | discount_amount | (12,2) | money | numeric(14,3) |  |
| 2097 | tax_amount | (12,2) | money | numeric(14,3) |  |
| 2099 | total | (12,2) | money | numeric(14,3) |  |
| 2100 | paid_amount | (12,2) | money | numeric(14,3) |  |

### sale_items

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 2122 | quantity | (12,3) | quantity | keep (12,3) |  |
| 2123 | unit_price | (12,2) | money | numeric(14,3) |  |
| 2124 | discount | (12,2) | money | numeric(14,3) | Sibling discount_type enum exists; PR 3 must confirm the stored value is always the computed amount |
| 2126 | tax | (12,2) | money | numeric(14,3) | Deprecated/unused column, still converted so no scale-2 money column remains |
| 2127 | tax_amount | (15,2) | money | numeric(16,3) [D4] |  |
| 2128 | tax_rate | (5,2) | percentage | keep (5,2) |  |
| 2131 | total | (12,2) | money | numeric(14,3) |  |

### payments

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 2139 | amount | (12,2) | money | numeric(14,3) |  |

### refunds

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 2156 | amount | (12,2) | money | numeric(14,3) |  |

### held_sales

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 2176 | subtotal | (12,2) | money | numeric(14,3) |  |

### modifiers

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 2248 | price | (12,2) | money | numeric(14,3) |  |

### restaurant_orders

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 2276 | subtotal | (12,2) | money | numeric(14,3) |  |
| 2277 | tax_amount | (12,2) | money | numeric(14,3) |  |
| 2279 | tip_amount | (12,2) | money | numeric(14,3) |  |
| 2280 | total | (12,2) | money | numeric(14,3) |  |
| 2293 | delivery_fee | (12,2) | money | numeric(14,3) |  |

### restaurant_order_items

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 2307 | unit_price | (12,2) | money | numeric(14,3) |  |

### recipes

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 2339 | yield_quantity | (12,2) | quantity | keep (12,2) | Portions/yield, not money, although it sits in the (12,2) bucket |

### recipe_ingredients

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 2353 | quantity | (12,4) | quantity | keep (12,4) |  |
| 2355 | waste_percentage | (5,2) | percentage | keep (5,2) |  |

### waste_log

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 2366 | quantity | (12,4) | quantity | keep (12,4) |  |
| 2370 | cost_amount | (12,2) | money | numeric(14,3) |  |

### layaways

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 2411 | subtotal | (12,2) | money | numeric(14,3) |  |
| 2412 | tax_amount | (12,2) | money | numeric(14,3) |  |
| 2415 | total | (12,2) | money | numeric(14,3) |  |
| 2416 | deposit_amount | (12,2) | money | numeric(14,3) |  |
| 2417 | paid_amount | (12,2) | money | numeric(14,3) |  |
| 2418 | balance_due | (12,2) | money | numeric(14,3) |  |

### layaway_items

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 2435 | quantity | (12,3) | quantity | keep (12,3) |  |
| 2436 | unit_price | (12,2) | money | numeric(14,3) |  |
| 2437 | tax_rate | (5,2) | percentage | keep (5,2) |  |
| 2438 | tax_amount | (15,2) | money | numeric(16,3) [D4] |  |
| 2441 | total | (12,2) | money | numeric(14,3) |  |

### layaway_payments

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 2448 | amount | (12,2) | money | numeric(14,3) |  |

### gift_cards

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 2462 | initial_balance | (12,2) | money | numeric(14,3) |  |
| 2463 | current_balance | (12,2) | money | numeric(14,3) |  |

### gift_card_transactions

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 2477 | amount | (12,2) | money | numeric(14,3) |  |
| 2478 | balance_after | (12,2) | money | numeric(14,3) |  |

### loyalty_tiers

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 2492 | earn_rate | (6,2) | rate | keep (6,2) | Points multiplier |
| 2493 | redeem_rate | (6,2) | rate | keep (6,2) | Points multiplier |

### commission_rates

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 2517 | rate | (6,2) | money-or-percentage | numeric(14,3) | Meaning set by rate_type (percentage | fixed); a fixed commission is a money amount |

### commissions

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 2529 | amount | (12,2) | money | numeric(14,3) |  |
| 2530 | rate | (6,2) | money-or-percentage | numeric(14,3) | Snapshot of commission_rates.rate; meaning set by rate_type |
| 2532 | commission_amount | (12,2) | money | numeric(14,3) |  |

### commission_payouts

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 2547 | total_amount | (12,2) | money | numeric(14,3) |  |

### employee_profiles

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 2579 | base_salary | (12,2) | money | numeric(14,3) |  |

### salary_components

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 2617 | default_amount | (12,2) | money | numeric(14,3) |  |

### salary_structure_components

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 2653 | override_amount | (12,2) | money | numeric(14,3) |  |

### salary_slips

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 2673 | total_working_days | (5,1) | other | keep (5,1) | Days |
| 2674 | payment_days | (5,1) | other | keep (5,1) | Days |
| 2675 | base_salary | (12,2) | money | numeric(14,3) | snapshot |
| 2677 | gross_pay | (12,2) | money | numeric(14,3) |  |
| 2678 | total_deductions | (12,2) | money | numeric(14,3) |  |
| 2679 | total_employer_contributions | (12,2) | money | numeric(14,3) |  |
| 2680 | net_pay | (12,2) | money | numeric(14,3) |  |
| 2683 | commission_amount | (12,2) | money | numeric(14,3) |  |
| 2685 | advance_deduction | (12,2) | money | numeric(14,3) |  |

### salary_slip_components

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 2720 | amount | (12,2) | money | numeric(14,3) |  |

### payroll_runs

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 2740 | total_gross_pay | (15,2) | money | numeric(16,3) [D4] |  |
| 2741 | total_deductions | (15,2) | money | numeric(16,3) [D4] |  |
| 2742 | total_employer_contributions | (15,2) | money | numeric(16,3) [D4] |  |
| 2743 | total_net_pay | (15,2) | money | numeric(16,3) [D4] |  |
| 2744 | total_commissions | (15,2) | money | numeric(16,3) [D4] |  |

### employee_advances

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 2770 | requested_amount | (12,2) | money | numeric(14,3) |  |
| 2771 | approved_amount | (12,2) | money | numeric(14,3) |  |
| 2772 | disbursed_amount | (12,2) | money | numeric(14,3) |  |
| 2773 | recovered_amount | (12,2) | money | numeric(14,3) |  |
| 2774 | balance_amount | (12,2) | money | numeric(14,3) |  |
| 2778 | recovery_amount_per_installment | (12,2) | money | numeric(14,3) |  |

### advance_recovery_records

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 2812 | amount | (12,2) | money | numeric(14,3) |  |
| 2813 | balance_after | (12,2) | money | numeric(14,3) |  |

### day_end_sessions

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 2865 | opening_cash | (12,2) | money | numeric(14,3) |  |
| 2866 | closing_cash | (12,2) | money | numeric(14,3) |  |
| 2867 | expected_cash | (12,2) | money | numeric(14,3) |  |
| 2868 | difference | (12,2) | money | numeric(14,3) |  |
| 2869 | total_sales | (12,2) | money | numeric(14,3) |  |
| 2870 | total_returns | (12,2) | money | numeric(14,3) |  |

### suppliers

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 2889 | balance | (12,2) | money | numeric(14,3) |  |

### purchases

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 2909 | subtotal | (12,2) | money | numeric(14,3) |  |
| 2910 | tax_amount | (12,2) | money | numeric(14,3) |  |
| 2913 | total | (12,2) | money | numeric(14,3) |  |
| 2914 | paid_amount | (12,2) | money | numeric(14,3) |  |

### purchase_items

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 2936 | quantity | (12,3) | quantity | keep (12,3) |  |
| 2937 | unit_price | (12,2) | money | numeric(14,3) |  |
| 2938 | tax | (12,2) | money | numeric(14,3) | Legacy flat tax amount |
| 2939 | tax_rate | (5,2) | percentage | keep (5,2) |  |
| 2940 | tax_amount | (15,2) | money | numeric(16,3) [D4] |  |
| 2943 | total | (12,2) | money | numeric(14,3) |  |

### purchase_orders

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 2956 | subtotal | (12,2) | money | numeric(14,3) |  |
| 2957 | tax_amount | (12,2) | money | numeric(14,3) |  |
| 2960 | total | (12,2) | money | numeric(14,3) |  |

### purchase_order_items

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 2980 | quantity | (12,3) | quantity | keep (12,3) |  |
| 2981 | received_quantity | (12,3) | quantity | keep (12,3) |  |
| 2982 | unit_price | (12,2) | money | numeric(14,3) |  |
| 2983 | tax | (12,2) | money | numeric(14,3) | Legacy flat tax amount |
| 2984 | tax_rate | (5,2) | percentage | keep (5,2) |  |
| 2985 | tax_amount | (15,2) | money | numeric(16,3) [D4] |  |
| 2988 | total | (12,2) | money | numeric(14,3) |  |

### purchase_payments

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 2996 | amount | (12,2) | money | numeric(14,3) |  |

### supplier_balance_audit

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 3011 | amount | (12,2) | money | numeric(14,3) |  |
| 3012 | previous_balance | (12,2) | money | numeric(14,3) |  |
| 3013 | new_balance | (12,2) | money | numeric(14,3) |  |

### item_supplier_costs

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 3028 | last_cost_price | (12,2) | money (unit cost) | numeric(14,3) [D5] | Unit cost / valuation; scale 3 by owner decision 5 |
| 3031 | total_purchased_qty | (12,3) | quantity | keep (12,3) |  |

### item_cost_history

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 3045 | previous_cost_price | (12,2) | money (unit cost) | numeric(14,3) [D5] | Unit cost / valuation; scale 3 by owner decision 5 |
| 3046 | new_cost_price | (12,2) | money (unit cost) | numeric(14,3) [D5] | Unit cost / valuation; scale 3 by owner decision 5 |
| 3047 | purchase_price | (12,2) | money (unit cost) | numeric(14,3) [D5] | Unit cost / valuation; scale 3 by owner decision 5 |
| 3048 | quantity | (12,3) | quantity | keep (12,3) |  |
| 3049 | stock_before | (12,3) | quantity | keep (12,3) |  |
| 3050 | stock_after | (12,3) | quantity | keep (12,3) |  |

### purchase_receipt_items

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 3086 | quantity_received | (12,3) | quantity | keep (12,3) |  |
| 3087 | quantity_accepted | (12,3) | quantity | keep (12,3) |  |
| 3088 | quantity_rejected | (12,3) | quantity | keep (12,3) |  |

### stock_takes

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 3112 | total_variance_value | (12,2) | money | numeric(14,3) |  |

### stock_take_items

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 3127 | expected_quantity | (12,3) | quantity | keep (12,3) |  |
| 3128 | counted_quantity | (12,3) | quantity | keep (12,3) |  |
| 3129 | variance | (12,3) | quantity | keep (12,3) |  |
| 3130 | variance_value | (12,2) | money | numeric(14,3) |  |
| 3131 | cost_price | (12,2) | money (unit cost) | numeric(14,3) [D5] | Unit cost / valuation; scale 3 by owner decision 5 |

### item_batches

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 3147 | initial_quantity | (12,3) | quantity | keep (12,3) |  |
| 3148 | current_quantity | (12,3) | quantity | keep (12,3) |  |

### purchase_requisitions

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 3204 | estimated_total | (12,2) | money | numeric(14,3) |  |

### purchase_requisition_items

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 3223 | quantity | (12,3) | quantity | keep (12,3) |  |
| 3224 | ordered_quantity | (12,3) | quantity | keep (12,3) |  |
| 3225 | estimated_unit_price | (12,2) | money | numeric(14,3) |  |
| 3226 | estimated_total | (12,2) | money | numeric(14,3) |  |

### supplier_quotations

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 3244 | subtotal | (12,2) | money | numeric(14,3) |  |
| 3245 | tax_amount | (12,2) | money | numeric(14,3) |  |
| 3248 | total | (12,2) | money | numeric(14,3) |  |

### supplier_quotation_items

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 3265 | quantity | (12,3) | quantity | keep (12,3) |  |
| 3266 | unit_price | (12,2) | money | numeric(14,3) |  |
| 3267 | tax | (12,2) | money | numeric(14,3) | Legacy flat tax amount |
| 3268 | tax_rate | (5,2) | percentage | keep (5,2) |  |
| 3269 | tax_amount | (15,2) | money | numeric(16,3) [D4] |  |
| 3272 | total | (12,2) | money | numeric(14,3) |  |

### notification_logs

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 3514 | cost | (10,4) | money (sub-minor-unit cost) | keep (10,4) [D5] | Per-message provider cost; already finer than 3 decimals |

### notification_usage

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 3532 | total_cost | (10,2) | money | numeric(14,3) | Sum of notification_logs.cost |

### sales_orders

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 4514 | subtotal | (12,2) | money | numeric(14,3) |  |
| 4515 | discount_amount | (12,2) | money | numeric(14,3) |  |
| 4517 | tax_amount | (12,2) | money | numeric(14,3) |  |
| 4520 | total | (12,2) | money | numeric(14,3) |  |

### sales_order_items

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 4538 | quantity | (12,3) | quantity | keep (12,3) |  |
| 4539 | fulfilled_quantity | (12,3) | quantity | keep (12,3) |  |
| 4540 | unit_price | (12,2) | money | numeric(14,3) |  |
| 4541 | discount | (12,2) | money | numeric(14,3) | Sibling discount_type enum exists; PR 3 must confirm the stored value is always the computed amount |
| 4543 | tax | (12,2) | money | numeric(14,3) | Legacy flat tax amount |
| 4544 | tax_amount | (15,2) | money | numeric(16,3) [D4] |  |
| 4545 | tax_rate | (5,2) | percentage | keep (5,2) |  |
| 4548 | total | (12,2) | money | numeric(14,3) |  |

### payhere_transactions

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 4579 | amount | (12,2) | money | numeric(14,3) | PayHere wire format stays 2 decimals (provider protocol); only storage widens |
| 4592 | wallet_credit_applied | (12,2) | money | numeric(14,3) |  |

### chart_of_accounts

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 4661 | balance | (15,2) | money | numeric(16,3) [D4] |  |

### gl_entries

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 4682 | debit | (15,2) | money | numeric(16,3) [D4] |  |
| 4683 | credit | (15,2) | money | numeric(16,3) [D4] |  |

### journal_entries

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 4781 | total_debit | (15,2) | money | numeric(16,3) [D4] |  |
| 4782 | total_credit | (15,2) | money | numeric(16,3) [D4] |  |

### journal_entry_items

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 4808 | debit | (15,2) | money | numeric(16,3) [D4] |  |
| 4809 | credit | (15,2) | money | numeric(16,3) [D4] |  |

### payment_allocations

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 4854 | allocated_amount | (15,2) | money | numeric(16,3) [D4] |  |

### bank_accounts

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 4893 | current_balance | (15,2) | money | numeric(16,3) [D4] |  |

### bank_transactions

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 4912 | debit | (15,2) | money | numeric(16,3) [D4] |  |
| 4913 | credit | (15,2) | money | numeric(16,3) [D4] |  |

### budget_items

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 4951 | monthly_amount | (15,2) | money | numeric(16,3) [D4] |  |
| 4952 | annual_amount | (15,2) | money | numeric(16,3) [D4] |  |

### tax_template_items

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 4981 | rate | (5,2) | percentage | keep (5,2) |  |

### period_closing_vouchers

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 5000 | net_profit_loss | (15,2) | money | numeric(16,3) [D4] |  |

### payment_terms

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 5051 | invoice_portion | (5,2) | percentage | keep (5,2) | percentage e.g. 100, 50 |
| 5055 | discount | (5,2) | money-or-percentage | numeric(14,3) | Meaning set by discount_type (percentage | amount) |

### payment_schedules

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 5100 | invoice_portion | (5,2) | percentage | keep (5,2) |  |
| 5101 | payment_amount | (15,2) | money | numeric(16,3) [D4] |  |
| 5102 | paid_amount | (15,2) | money | numeric(16,3) [D4] |  |
| 5103 | outstanding | (15,2) | money | numeric(16,3) [D4] |  |
| 5105 | discount | (5,2) | money-or-percentage | numeric(14,3) | Meaning set by discount_type (percentage | amount) |

### payment_entries

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 5133 | paid_amount | (15,2) | money | numeric(16,3) [D4] |  |
| 5134 | received_amount | (15,2) | money | numeric(16,3) [D4] |  |
| 5135 | total_allocated_amount | (15,2) | money | numeric(16,3) [D4] |  |
| 5136 | unallocated_amount | (15,2) | money | numeric(16,3) [D4] |  |
| 5137 | write_off_amount | (15,2) | money | numeric(16,3) [D4] |  |

### payment_entry_references

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 5178 | total_amount | (15,2) | money | numeric(16,3) [D4] |  |
| 5179 | outstanding_amount | (15,2) | money | numeric(16,3) [D4] |  |
| 5180 | allocated_amount | (15,2) | money | numeric(16,3) [D4] |  |

### payment_entry_deductions

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 5198 | amount | (15,2) | money | numeric(16,3) [D4] |  |

### payment_ledger

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 5222 | amount | (15,2) | money | numeric(16,3) [D4] | positive = increases outstanding, negative = reduces |

### payment_requests

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 5242 | amount | (15,2) | money | numeric(16,3) [D4] |  |

### dunning_types

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 5270 | dunning_fee | (12,2) | money | numeric(14,3) |  |
| 5271 | interest_rate | (5,2) | percentage | keep (5,2) |  |

### dunnings

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 5288 | outstanding_amount | (15,2) | money | numeric(16,3) [D4] |  |
| 5289 | dunning_fee | (12,2) | money | numeric(14,3) |  |
| 5290 | dunning_interest | (12,2) | money | numeric(14,3) |  |
| 5291 | grand_total | (15,2) | money | numeric(16,3) [D4] |  |

### label_templates

| Line | Column | Current | Class | Target | Note |
|---|---|---|---|---|---|
| 5475 | width_mm | (6,2) | other | keep (6,2) | Millimetres |
| 5476 | height_mm | (6,2) | other | keep (6,2) | Millimetres |
| 5478 | corner_radius | real | other | keep real | Only `real` column in the schema |
