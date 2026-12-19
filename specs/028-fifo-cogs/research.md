# 028 FIFO COGS — accounting decision

**2026-12-19 · OQ-01 / Q4 · Option (b), explicit report line**

The owner requires money-only precision corrections in cost of sales, visible as “rounding differences settlement”. Use the tenant's mapped COGS account and identify the settlement expense leg by its immutable posting evidence. Keep 6.2 physical rounding on its own account.

## Repository evidence

| Source | Observation | Design consequence |
| --- | --- | --- |
| `src/lib/accounting/default-coa.ts`, common chart and defaults | `5000 Expenses` contains the postable `5100 Cost of Goods Sold` leaf of type `cost_of_goods_sold`. The chart also defines `5500 Stock Adjustment` and `5900 Round Off`. | A child under 5100 would require changing a posting leaf. Another expense sibling would still need explicit reporting classification. Reuse the existing COGS mapping with no chart conversion, new setting or chart backfill. |
| `src/lib/db/schema.ts`, `accountingSettings` | `defaultCOGSAccountId`, `defaultStockAccountId` and `defaultStockAdjustmentAccountId` reference chart IDs. The individual references alone do not prove tenant ownership. | Validate under the tenant and account locks. Enforce same-tenant composite references on new evidence. Use the saved accounts for inverses. Never infer an ID from a chart number. |
| `src/lib/db/schema.ts`, `glEntries` | Entries carry tenant, account, voucher type and UUID, with a tenant/voucher index. | Persist the exact expense entry link with each event. Type and ID locate the voucher. The entry link distinguishes its cost leg from Inventory. |
| `src/lib/accounting/reports.ts`, `getProfitAndLoss` | The baseline groups by account before producing expense rows. | Partition before grouping. Preserve the same tenant, date, branch and cost-centre filters in both comparison periods and exports. Account totals and net profit must reconcile. |

## Posting and reporting

Under [§3.8](spec.md#38-negative-stock-and-late-cost), a nonzero settlement uses mapped COGS against Inventory even when ordinary posting is suppressed. Missing required identities fail atomically with `409 FIFO_SETTLEMENT_ACCOUNT_UNAVAILABLE`. No zero voucher. No extra physical pair.

Only the linked expense legs of `fifo_rounding_adjustment` and `fifo_rounding_inverse` contribute debit less credit to “rounding differences settlement”. Split those legs out of the ordinary account row. Retain the signed entries for drill-down and count each exactly once. Keep same-sale price adjustments separate. For a 9.600 KWD provisional sale settled by C, 9.600 + 0.400 + 0.008 gives 10.008 KWD cost of sales. The physical receipt independently credits 5910 by 0.008 KWD.

Apply 027 FR-033 and FR-052 to the existing 5500 mapping. Report linked waste separately from other adjustments by movement type and reason, including kitchen reclassifications. The 025 physical account is a dependency of that station's contract. Neither its setup nor a new account is part of this reporting choice.
