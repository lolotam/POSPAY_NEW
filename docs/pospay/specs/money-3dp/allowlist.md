# Allowlist: the two-decimal money sites that stay
> Scoped source for [MONEY](../../../modules/money/README.md). Preserve clauses and exceptions. Dates, old status, draft numbers and suggested commands are local to this record. See [current evidence](../../../management/PROJECT-STATUS.json).
The money module (`src/lib/money`) rounds every amount at the currency's decimals
(three for KWD, BHD and OMR, two for the rest). This file lists every place where a
two-decimal money value, a `ROUND(..., 2)` or a `0.01` tolerance is kept on purpose,
with the reason.

Section A is the server code (`src/lib/**` and `src/app/api/**`), section C is the
screens (`src/app/c/**`, `src/app/(dashboard)/**`, `src/app/account/**`,
`src/app/sys-control/**`, `src/components/**` outside `ui/`, the print templates,
`src/lib/labels/label-renderer.ts` and the notification templates), which slice 3c
has moved onto the money module.

Read with [contracts/money-module.md](./contracts/money-module.md) and
[data-model.md](./data-model.md).

## A. Kept on purpose

| File:line | What | Reason |
|---|---|---|
| `src/lib/payhere/index.ts:77` | `options.amount.toFixed(2)` | The PayHere wire format is the provider's protocol: it takes two decimals (research 3.6). The module is not used for the wire string. |
| `src/lib/payhere/hash.ts:19` | `amount.toFixed(2)` | The hash is computed over the same two-decimal wire string. |
| `src/app/api/payhere/checkout/route.ts:182,183,192,200` | `Math.round(... * 100) / 100`, `price.toFixed(2)`, `walletCredit.toFixed(2)` | The amounts sent to PayHere and stored on `payhere_transactions` follow the provider's two decimals; the wallet is in the platform billing currency (owner decision 1.4). |
| `src/app/api/payhere/notify/route.ts:231,261` | `creditStr`, `walletCredit.toFixed(2)` | The same provider wire string, read back from `payhere_transactions`. |
| `src/app/api/account/subscriptions/[tenantId]/upgrade/route.ts:263,305,320` | `debitStr`, `paymentNeeded`, `creditStr` | Platform billing money in LKR (owner decision 1.1): the billing currency has two decimals and the provider charges in them. |
| `src/lib/utils/currency.ts:256` | `Math.round(convertedAmount * 100) / 100` | Exchange-rate conversion (`convertCurrencyAmount`), out of contract in PR 3. |
| `src/lib/reports/export.ts:102` | `(num * 100).toFixed(2)` | A percentage in a CSV export, not money. |
| `src/lib/reports/business-specific.ts:64` | `Math.round(Number(row.totalHours) * 100) / 100` | Hours count, not money. |
| `src/lib/reports/inventory.ts:283` | `Math.round(marginPercent * 100) / 100` | Margin percentage, not money. |
| `src/app/api/reports/food-cost-analysis/route.ts:85,97` | `Math.round(... * 100) / 100` | Food cost percentages, not money. |
| `src/app/api/reports/job-card-profitability/route.ts:133,148` | `Math.round(... * 100) / 100` | Margin percentages, not money. |
| `src/app/api/suppliers/[id]/performance/route.ts:105` | `Math.round(fulfillmentRate * 100) / 100` | Fulfillment rate percentage, not money. |
| `src/app/api/items/barcode-lookup/route.ts:58` | `Math.round(... * 100) / 100` | Available stock quantity, not money. |
| `src/app/api/items/[id]/reservations/route.ts:183` | `Math.round(... * 100) / 100` | Available stock quantity, not money. |
| `src/app/api/work-orders/[id]/invoice/route.ts:253` | `availableStock.toFixed(2)` | A stock quantity, not money. |
| `src/app/api/stock-transfers/[id]/route.ts:300` | `(available - reserved).toFixed(2)` | A stock quantity, not money. |
| `src/app/api/layaways/route.ts:209` | `(MIN_DEPOSIT_PERCENTAGE * 100).toFixed(0)` | A percentage, not money. |
| `src/lib/ai/calculation-auditor.ts:82,94,106,190,202,218,230,242` | `diff > 0.01` | The auditor flags a difference it found between two amounts; the tolerance is the auditor's own threshold, not a stored amount. |
| `src/lib/ai/smart-warnings.ts:169` | `refundAmount >= remainingBalance - 0.01` | A warning about a refund against a remaining balance; the tolerance avoids a warning for a rounding hair. |
| `src/lib/payroll/formula-engine.ts:40` | `DIVISION_EPSILON = 0.01` | A guard against dividing by an amount that is too small; it is not money arithmetic. |

## B. Compatibility layers

All server money maths, document writers, reports, and JSONB tax/cart writers have been
moved to `src/lib/money`. Slice 3c moved the last screen call sites off the legacy
exports:

| File:line | What | Reason it is still there |
|---|---|---|
| `src/lib/utils/currency.ts` (`roundCurrency`, `parseCurrency`, `addCurrency`, `subtractCurrency`, `multiplyCurrency`, `compareCurrency`, `toDecimalString`, `formatCurrency`) | the compatibility layer over the money module | The layer keeps the export names so the files that were not migrated keep compiling. No screen calls a currency-less `formatCurrency(x)` or `roundCurrency(x)` any more; the only one-argument calls left are in the compatibility test `src/lib/utils/__tests__/currency.compat.test.ts`, which tests the layer itself. |
| `src/lib/utils/tax-template.ts` (`calculateItemTax`, `aggregateTaxBreakdown`) | the legacy two-decimal calculation | Deleted in slice 3c with the POS screen, which now calls `calculateItemTaxForCurrency` and `aggregateTaxBreakdownForCurrency`. |

## C. Screens: the two-decimal sites that stay

Slice 3c moved every money call on the screens onto `src/lib/money` (through
`displayMoney` for the text a screen shows and `moneyText` for the text a form
holds). The hits below are **not** money of the tenant, so they keep their two
decimals, or they are money of another currency.

| File:line | What | Reason it stays |
|---|---|---|
| `src/app/c/[slug]/insurance-estimates/[id]/page.tsx:2240,2243,2254` | `toFixed(2)` on `item.hours` | Hours of work, not money. |
| `src/app/(dashboard)/insurance-estimates/[id]/page.tsx:2350,2353,2364` | `toFixed(2)` on `item.hours` | Hours of work, not money. |
| `src/app/c/[slug]/service-types/page.tsx:338,413` and `src/app/(dashboard)/service-types/page.tsx:324,399` | `toFixed(2)` on `hours` | Hours of work, not money. |
| `src/app/c/[slug]/settings/labor-guides/page.tsx:394` | `toFixed(2)` on `guide.hours` | Hours of work, not money. |
| `src/app/c/[slug]/accounting/dunning-types/page.tsx:202` | `toFixed(2)` on `interestRate` | An interest rate in percent, not money. |
| `src/app/c/[slug]/restaurant/recipes/[id]/page.tsx:584` | `toFixed(2)` on `ingredient.quantity` | A quantity of an ingredient, not money. |
| `src/app/c/[slug]/restaurant/waste-log/page.tsx:497` | `toFixed(2)` on `entry.quantity` | A quantity of a wasted item, not money. |
| `src/app/c/[slug]/restaurant/recipes/[id]/page.tsx:818`, `src/app/c/[slug]/restaurant/waste-log/page.tsx:612` | `placeholder="0.00"` | The placeholder of a quantity input, not a money input. |
| `src/app/account/usage/[tenantId]/page.tsx:108`, `src/app/sys-control/(protected)/pricing/page.tsx:30,35`, `src/app/sys-control/(protected)/subscriptions/page.tsx:57,62` | `toFixed(2)` on a byte count | A file size, not money. |
| `src/app/c/[slug]/accounting/tax-templates/page.tsx:435` | `placeholder="0.00"` | The placeholder of a tax rate in percent, not a money input. |
| `src/app/c/[slug]/accounting/payment-terms/page.tsx:520` | `step="0.01"` and `placeholder="0.00"` | A discount in percent, not a money input. |
| `src/app/account/payments/page.tsx:544,545` | `step="0.01"` and `placeholder="0.00"` | The platform billing currency is LKR (owner decision 1.1), which has two decimals. |
| `src/app/c/[slug]/dealership/imports/new/page.tsx:606,609,617,620,628,631,665,672,711,719,746` and `src/app/c/[slug]/dealership/imports/[id]/page.tsx:314,329,425,445,706,729` | two decimals on the import amounts | The import tax model is denominated in the source currency and in LKR, not in the tenant currency (plan exclusion, owner decision 1.2); it needs its own decision. The list page (`src/app/c/[slug]/dealership/imports/page.tsx`) therefore formats through `displayMoney(value, 'LKR')`. |
| `src/app/c/[slug]/setup/_components/AutoServiceConfig.tsx:131`, `src/app/c/[slug]/setup/_components/DealershipConfig.tsx:265` | `step="0.01"` | The setup wizard has no tenant currency yet (the company chooses it later in the wizard), so the step stays at two decimals until one is known. |
| `src/app/c/[slug]/restaurant/modifiers/page.tsx:86`, `src/app/c/[slug]/restaurant/modifiers/[groupId]/page.tsx:89` | `price: '0'` | The initial value of the modifier form, before the tenant currency is known; zero has no decimals in any currency. |
| `src/components/ui/editable-items-grid.tsx:298,313,321,359,369,379` | `step="0.01"`, `placeholder="0.00"`, `formatCurrency(x)` without a currency | **Owned file, unused** (no importers besides the `ui/index.ts` barrel); deleted by the design session in P2.4a. PR 3 does not wait on it. |
| `src/components/ui/editable-grid.tsx:160,264,850` | `column.precision || 2` | **Owned file.** The grid takes the precision from the column; the four grids that feed it (`src/components/estimate/*`, `src/components/work-order/*`) now pass `currencyDecimals(currency)` and `moneyInputStep(currency)`. |
| every `toFixed(0)` on a stock quantity, a received quantity, a usage percentage or a temperature | `toFixed(0)` | Not money: a count of items, a percentage or a temperature has no minor units. The three money cases were changed (`src/components/pos/CartPanel.tsx:252` the modifier price, `src/components/pos/ProductGrid.tsx:265` the core charge and `src/components/pos/ProductGrid.tsx:271` the selling price). |
