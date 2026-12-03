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
| `src/app/api/payhere/checkout/route.ts:192,200` | `price.toFixed(2)`, `walletCredit.toFixed(2)` | The amounts sent to PayHere and stored on `payhere_transactions` follow the provider's two decimals; the wallet is in the platform billing currency (owner decision 1.4). |
| `src/app/api/payhere/notify/route.ts:231,261` | `creditStr`, `walletCredit.toFixed(2)` | The same provider wire string, read back from `payhere_transactions`. |
| `src/app/api/account/subscriptions/[tenantId]/upgrade/route.ts:263,320` | `debitStr`, `creditAmount.toFixed(2)` | Platform billing money in LKR (owner decision 1.1): the billing currency has two decimals and the provider charges in them. |
| `src/lib/billing/proration.ts:157,161,166,168` | `creditAmount.toFixed(2)` and the summary text | The proration is platform billing money in LKR (owner decision 1.1). The proration itself is pro-rated exactly with `mulDivMoney`. |
| `src/lib/utils/pos-calculations.ts:82,83` | `minimumFractionDigits: 2`, `maximumFractionDigits: 2` | The POS helper formats a variance for a message; it is a display helper without a currency and is replaced by slice 3c. |
| `src/lib/ai/smart-warnings.ts:519` | `toLocaleString(..., 2)` | A warning message about an amount, not a stored or computed money value; it is display work for slice 3c. |
| `src/lib/notifications/templates/preview.ts:58,59` | `minimumFractionDigits: 2` | The notification preview renders a message, not a stored amount; display work for slice 3c. |
| `src/lib/reports/export.ts:102` | `(num * 100).toFixed(2)` | A percentage in a CSV export, not money. |
| `src/lib/ai/calculation-auditor.ts:49,157` | `expected.toFixed(2)`, `difference.toFixed(2)` | The auditor prints the difference it found between two amounts; it is a diagnostic message, not a stored amount. |
| `src/app/api/insurance-estimates/[id]/convert/route.ts:412` | `finalRate.toFixed(2)` | A tax rate in percent, not money. |
| `src/app/api/work-orders/[id]/invoice/route.ts:231` | `availableStock.toFixed(2)` | A stock quantity, not money. |
| `src/app/api/stock-transfers/[id]/route.ts:300` | `(available - reserved).toFixed(2)` | A stock quantity, not money. |
| `src/app/api/layaways/route.ts:176` | `(MIN_DEPOSIT_PERCENTAGE * 100).toFixed(0)` | A percentage, not money. |
| `src/lib/ai/calculation-auditor.ts:82,94,106,190,202,218,230,242` | `diff > 0.01` | The auditor flags a difference it found between two amounts; the tolerance is the auditor's own threshold, not a stored amount. |
| `src/lib/ai/smart-warnings.ts:169` | `refundAmount >= remainingBalance - 0.01` | A warning about a refund against a remaining balance; the tolerance avoids a warning for a rounding hair. |
| `src/lib/payroll/formula-engine.ts:40` | `DIVISION_EPSILON = 0.01` | A guard against dividing by an amount that is too small; it is not money arithmetic. |

## B. Money sites that are still to move

These write or read money with two decimals. They are listed so the review can see what
slice 3b did not reach; they are the first work of the next slice.

| File:line | What | Reason it is still there |
|---|---|---|
| `src/lib/reports/inventory.ts` (25), `src/lib/reports/sales.ts` (24), `src/lib/reports/business-specific.ts` (13), `src/lib/accounting/reports.ts` (13) | `Math.round(x * 100) / 100` on report totals | The report functions take no currency today; the currency has to be threaded from the route (tenant) before they can round at its decimals. |
| `src/app/api/accounting/reports/accounts-receivable/route.ts` (23), `accounts-payable/route.ts` (23), `src/app/api/reports/**` (general-ledger 7, job-card-profitability 9, food-cost-analysis 8, day-book 6, trial-balance 6, cash-flow 6, peak-hours 4, parts-usage 2, expense-report 2, waste-analysis 2) | `Math.round(x * 100) / 100` on report totals | Same: the report routes must resolve the tenant currency first. |
| `src/app/api/purchases/[id]/route.ts` (10), `src/app/api/purchases/[id]/items/route.ts` (6), `src/app/api/purchases/[id]/items/[itemId]/route.ts` (6), `src/app/api/purchases/[id]/payments/route.ts` (7), `src/app/api/purchases/route.ts` (4) | `Math.round(x * 100) / 100` on purchase amounts | The purchase money still travels as numbers through the purchase routes; the decimal text end to end for purchases is not done yet. |
| `src/lib/dealership/import-tax-calculator.ts` (9) | `Math.round(x * 100) / 100` on the import duties | The import duties stay in LKR (owner decision 1.2) and the calculator has no currency of its own yet. |
| `src/app/api/accounting/payment-reconciliation/reconcile/route.ts` (7) | `Math.round(x * 100) / 100` on the allocated amounts | The reconciliation amounts are written by SQL casts that are now at the target scale; the JavaScript rounding of the allocated amounts still needs the currency. |
| `src/app/api/payroll-runs/route.ts` (5), `src/app/api/sales-orders/route.ts` (6), `src/app/api/sales-orders/[id]/route.ts` (5), `src/app/api/purchase-orders/route.ts` (4), `src/app/api/accounting/payment-entries/outstanding-invoices/route.ts` (5), `src/app/api/accounting/period-closing/[id]/submit/route.ts` (3), `src/app/api/accounting/dunnings/route.ts` (3), `src/app/api/accounting/payment-entries/route.ts` (2), `src/app/api/accounting/opening-balances/route.ts` (2) | `Math.round(x * 100) / 100` on document amounts | Document writers that still round with the legacy helper; they are behind `toDbAmount` only where slice 3b reached them. |
| `src/app/api/dealers/[id]/balance/route.ts:53-55`, `src/app/api/dealers/[id]/statement/route.ts:103,115,116` | `toFixed(2)` on dealer balances | Dealer balances are money; the dealer routes are not behind `toDbAmount` yet. |
| `src/app/api/items/bulk-price-update/route.ts:33,37`, `src/app/api/items/bulk-price-update/preview/route.ts:41,42,44,45` | `toFixed(2)` on cost and selling prices | The item prices are money; the bulk price update writes them with the legacy rounding. |
| `src/app/api/layaways/route.ts:144` (`estimatedTotal`), `src/app/api/layaways/[id]/payments/route.ts:185,186`, `src/app/api/layaways/[id]/forfeit/route.ts:148,162,163,164`, `src/app/api/layaways/[id]/complete/route.ts:104` | `toFixed(2)` on layaway amounts | Layaway money still travels as numbers. |
| `src/app/api/purchase-requisitions/route.ts:144,155,156`, `src/app/api/purchase-requisitions/[id]/items/route.ts:84,85,140,153`, `src/app/api/purchase-requisitions/[id]/convert-to-po/route.ts:99,108,109` | `toFixed(2)` on the estimated prices and totals | A requisition is an estimate, but the amounts are money; the requisition routes are not behind `toDbAmount` yet. |
| `src/app/api/supplier-quotations/route.ts:156,157,158,172,173,174`, `src/app/api/supplier-quotations/[id]/items/route.ts:50,51,52`, `src/app/api/supplier-quotations/compare/route.ts:109` | `toFixed(2)` on the quotation amounts | Quotation money still travels as numbers. |
| `src/app/api/recipes/route.ts:77`, `src/app/api/recipes/[id]/route.ts:58` | `totalCost.toFixed(2)` | The recipe cost is money; the recipe routes are not behind `toDbAmount` yet. |
| `src/app/api/insurance-estimates/[id]/convert/route.ts:413,501,502` | `finalAmount.toFixed(2)`, `finalUnitPrice.toFixed(2)` | The converted estimate amounts are money; the conversion route is not behind `toDbAmount` yet. |
| `src/app/api/sales/[id]/route.ts:258,270,271`, `src/app/api/work-orders/[id]/route.ts:494,504,505` | `newBalance.toFixed(2)`, `balanceChange.toFixed(2)` | The customer balance and the work-order balance are money; those routes are not behind `toDbAmount` yet. |
| `src/app/api/sales/route.ts:374,408,410` | `price.toFixed(2)` in a cache key | The key identifies a price, not an amount that is stored; it is a key, not money arithmetic. |
| `src/app/api/stock-takes/[id]/items/route.ts:96`, `src/app/api/suppliers/[id]/performance/route.ts:89` | `totalVarianceValue.toFixed(2)`, `outstandingBalance.toFixed(2)` | The variance and the outstanding balance are money; those routes are not behind `toDbAmount` yet. |
| `src/lib/labels/label-renderer.ts:20,117,119,122,126` | `toFixed(2)` on the label amount and prices | The label renderer prints money on a label; it has no currency and is display work for slice 3c. |
| `src/lib/utils/currency.ts` (`roundCurrency`, `parseCurrency`, `addCurrency`, `subtractCurrency`, `multiplyCurrency`, `compareCurrency`, `toDecimalString`) | the compatibility layer over the money module | The layer keeps the export names so the files that import them keep compiling; the call sites move to the module in slices 3b and 3c. |
| `src/lib/utils/tax-template.ts` (`calculateItemTax`, `aggregateTaxBreakdown`) | the legacy two-decimal calculation | The POS screen still calls it; the server calls `calculateItemTaxForCurrency`. The legacy functions are deleted with the screen in slice 3c. |
