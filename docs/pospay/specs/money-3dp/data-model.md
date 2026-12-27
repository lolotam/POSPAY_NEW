# Data model: money-3dp
> Scoped source for [MONEY](../../../modules/money/README.md). Preserve clauses and exceptions. Dates, old status, draft numbers and suggested commands are local to this record. See [current evidence](../../../management/PROJECT-STATUS.json).
Derived from [spec.md](./spec.md) and [research.md](./research.md). Types marked D4 or D5 are
owner decisions of 2026-12-03 (research.md section 2).

## 1. Value types (code, not tables)

### Currency

| Field | Type | Rule |
|---|---|---|
| code | `'KWD' \| 'BHD' \| 'OMR' \| 'SAR' \| 'AED' \| 'QAR'` | ISO 4217; the supported set (decision 1) |
| decimals | `3 \| 2` | KWD, BHD, OMR = 3; SAR, AED, QAR = 2 |
| nameEn / nameAr | string | Kuwaiti Dinar / دينار كويتي, and so on |
| symbol | string | Display symbol; the ISO code is the fallback |

Fixed table in code (`src/lib/money/currencies.ts`). There is no currency table in the database and none is added.

| Code | Name (EN) | Name (AR) | Decimals | Minor unit |
|---|---|---|---|---|
| KWD | Kuwaiti Dinar | دينار كويتي | 3 | fils (1/1000) |
| BHD | Bahraini Dinar | دينار بحريني | 3 | fils (1/1000) |
| OMR | Omani Rial | ريال عماني | 3 | baisa (1/1000) |
| SAR | Saudi Riyal | ريال سعودي | 2 | halala (1/100) |
| AED | UAE Dirham | درهم إماراتي | 2 | fils (1/100) |
| QAR | Qatari Riyal | ريال قطري | 2 | dirham (1/100) |

### Money amount

| Aspect | Rule |
|---|---|
| Inside the money module | integer minor units as `bigint` (decision 2), paired with a currency |
| In the database | `numeric(p,3)` column, read and written as a decimal string (`'12.500'`) |
| In JSON, request bodies and form state | decimal string, end to end. A JS number is a compatibility input only (at most 15 significant digits, converted through its shortest decimal text); it is never the result of float arithmetic on a money path |
| Validation | finite; at most the currency's decimals after rounding; within the column's range (FR-004); negative allowed only where the field is signed (returns, ledger, variances) |
| Storage scale vs currency decimals | Storage is always scale 3. A SAR, AED or QAR amount is rounded to 2 decimals before it is stored, so its third decimal is always 0. |

### Quantity, rate, percentage

Not money. Kept at their present scale ((12,3), (12,4), (6,2), (5,2), (10,4), (12,6)). The money module
accepts them as decimal strings or numbers when multiplying, and rounds the result once.

## 2. Table changes

### 2.1 Defaults (PR 2, migration 0130)

| Table | Column | From | To |
|---|---|---|---|
| tenants, chart_of_accounts, payment_requests, accounts | currency | 'LKR' | 'KWD' |
| pricing_tiers, payment_deposits, credit_transactions, payhere_transactions (platform billing) | currency | 'LKR' | unchanged until the billing rework (owner decision 1.1) |
| accounts, tenants | timezone | 'Asia/Colombo' | 'Asia/Kuwait' |
| accounts, tenants | country | 'LK' | 'KW' (owner decision 1.3) |
| vehicle_imports.cif_currency, exchange_rate_cache.base_currency | | 'USD' | unchanged (owner decision 1.2) |

No column is added, dropped or retyped in PR 2. No row is updated.

### 2.2 Money scale (PR 4, migration 0131)

- 247 columns in 97 tables change type: 177 to `numeric(14,3)`, 70 to `numeric(16,3)` (D4). The per-column list is [column-inventory.md](./column-inventory.md).
- 76 numeric columns are unchanged.
- `pos_closing_reconciliation.difference` (generated, not in `schema.ts`) is dropped and re-created at scale 3.
- Existing defaults (`'0'`, `'1'`) stay valid. No constraint, index, view, trigger, function or RLS policy refers to a money column, so none is rewritten. No new FORCE RLS.
- No data conversion (D7). On a database that does hold rows, the type change is exact: every scale-2 value fits in scale 3.

### 2.3 Not changed

- Table and column names (including `vehicle_imports.cif_value_lkr`; renaming is a separate decision).
- JSONB shapes stay; the value type of amounts inside them is fixed by one rule: **new records write decimal strings produced by the money module; every reader accepts a string or a number** (older payloads and client-built carts hold numbers). This applies to `tax_breakdown` (15 columns; `TaxBreakdownItem.amount` becomes `string`, with a reader helper that also takes numbers), `held_sales.cart_items`, `billing_invoices.line_items`, `vehicle_imports.additional_costs_breakdown`, `insurance_estimate_revisions.estimate_snapshot` and `restaurant_order_items.modifiers`. PR 3 inventories each writer and reader before changing them.

## 3. Relationships that carry currency

| Amount lives in | Its currency comes from |
|---|---|
| Any tenant table (sales, purchases, work orders, payroll, ledger, ...) | `tenants.currency` of the row's `tenant_id` |
| `chart_of_accounts.balance`, `gl_entries` | `chart_of_accounts.currency` (seeded from the tenant's currency) |
| `accounts.wallet_balance`, `credit_transactions`, `payment_deposits` | their own `currency` column / `accounts.currency` |
| `pricing_tiers`, `subscriptions`, `billing_invoices`, `payhere_transactions` | `pricing_tiers.currency` / the row's `currency` |
| `vehicle_imports.fob_value`, `freight_cost`, `insurance_cost`, `cif_value` | `vehicle_imports.cif_currency` (foreign) |
| `vehicle_imports.cif_value_lkr`, `customs_import_duty`, `surcharge`, `excise_duty`, `luxury_tax`, `vat_amount`, `pal_charge`, `cess_fee`, `total_taxes`, `total_landed_cost` | LKR, fixed by the Sri Lankan import-tax calculator, whatever the tenant currency (kept as is, owner decision 1.2) |
| `accounts.wallet_balance` and wallet rows | one fixed platform billing currency held in a single constant (LKR until the billing rework), never `accounts.currency`, which is a display preference only (owner decision 1.4) |

Rule: a function that rounds or formats money must receive the currency (or its decimals) explicitly;
it must not assume KWD.

## 4. Rounding points (owner decision 3, 2026-12-03)

| Point | Rule |
|---|---|
| Line net | round(quantity × unit price) − line discount |
| Line discount (percentage) | round(line gross × percent / 100), once |
| Line tax | exclusive components: each round(net × rate / 100). Inclusive components: net = round(gross × 100 / (100 + sum of rates)), total tax = gross − net, shared among components by largest remainder (ties to the first listed); never rounded independently |
| Document subtotal, tax, total | sums of stored line values |
| Document discount | allocated to lines by largest remainder; parts sum to the whole |
| Payment split | parts sum to the amount paid; the last part takes the remainder |
| Refund / return | whole line: the stored values with the sign reversed. Partial quantity: round(stored value × returned qty / sold qty); the final return takes the remainder, so partial returns sum to the stored line |
| Commission | percentage: round(base × rate / 100); fixed: the rate as an amount; per commission row; payout = sum of rows |
| Salary slip | each component rounded; pro-rated components = component × payment days / working days in one exact step; gross, deductions and net are sums; run totals are sums of slips |
| Report sums | SQL `SUM` over stored values; no `ROUND(..., 2)` |

All rounding is half-up on the absolute value (half away from zero).

## 5. State transitions

None. This feature adds no status or lifecycle.
