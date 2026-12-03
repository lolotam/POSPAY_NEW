# Allowlist: the two-decimal money sites that stay

The money module (`src/lib/money`) rounds every amount at the currency's decimals
(three for KWD, BHD and OMR, two for the rest). This file lists every place in the
server code (`src/lib/**` and `src/app/api/**`) where a two-decimal money value, a
`ROUND(..., 2)` or a `0.01` tolerance is kept on purpose, with the reason.

The screens (`src/app/c/**`, `src/app/(dashboard)/**`, `src/components/**`) are slice 3c
and are not covered here.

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
| `src/lib/utils/pos-calculations.ts:82,83` | `minimumFractionDigits: 2`, `maximumFractionDigits: 2` | The POS helper formats a variance for a message; it is a display helper without a currency and is replaced by slice 3c. |
| `src/lib/ai/smart-warnings.ts:519` | `toLocaleString(..., 2)` | A warning message about an amount, not a stored or computed money value; it is display work for slice 3c. |
| `src/lib/notifications/templates/preview.ts:58,59` | `minimumFractionDigits: 2`, `maximumFractionDigits: 2` | The notification preview renders a message, not a stored amount; display work for slice 3c. |
| `src/lib/labels/label-renderer.ts:20,117,119,122,126` | `toFixed(2)` on label prices | `'use client'` label renderer display helper; display work for slice 3c. |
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

## B. Compatibility layers kept until slice 3c

All server money maths, document writers, reports, and JSONB tax/cart writers have been moved to `src/lib/money`. Only the legacy compatibility exports still imported by client screens (slice 3c) remain:

| File:line | What | Reason it is still there |
|---|---|---|
| `src/lib/utils/currency.ts` (`roundCurrency`, `parseCurrency`, `addCurrency`, `subtractCurrency`, `multiplyCurrency`, `compareCurrency`, `toDecimalString`) | the compatibility layer over the money module | The layer keeps the export names so client screens keep compiling; client call sites move to the module in slice 3c. |
| `src/lib/utils/tax-template.ts` (`calculateItemTax`, `aggregateTaxBreakdown`) | the legacy two-decimal calculation | The POS screen still calls it; the server calls `calculateItemTaxForCurrency`. The legacy functions are deleted with the screen in slice 3c. |
