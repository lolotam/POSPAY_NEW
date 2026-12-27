# Station 2.4 — Inventory and purchasing in Arabic and English (spec delta)
> Scoped source for [LANG](../../modules/localization/README.md). Preserve clauses and exceptions. Dates, old status, draft numbers and suggested commands are local to this record. See [current evidence](../../management/PROJECT-STATUS.json).
**Draft 2026-12-10.** Inherits every rule of `i18n-foundation.md` and `i18n-2-3-sales-pos.md` (English is a regression contract, ICU plurals, logical classes, `<bdi dir="ltr">` for codes, stable API values, formatting untouched until 2.7, responsive rules at 390/820/1024/1440 RTL+LTR). This delta lists only what is new. `T` = `src/app/c/[slug]`, `D` = `src/app/(dashboard)`, `C` = `src/components`.

## Goal
A storekeeper can manage items, categories, suppliers, stock movements, transfers, stock takes, bulk adjustments, reorder dashboard, barcode labels and serial numbers, and a buyer can run requisitions, supplier quotations, purchase orders and purchase invoices, entirely in Arabic or English.

## New namespaces
`inventory` (items, categories, stock, movements, transfers, takes, barcode, serials, departments, temperature zones) and `purchasing` (suppliers, requisitions, quotations, purchase orders, purchases). Register both in `src/i18n/messages.ts` (`NAMESPACES` + typed from English JSON). One `en` and one `ar` file each.

## Reachability (verified)
`D/layout.tsx` redirects every direct visit, so a `D/...` file matters only when a `T/...` page re-exports it. Live via re-export: `D/purchases/[id]`, `D/purchase-orders/{page,[id]}`. **Dead, not translated, listed for a deletion follow-up:** `D/items`, `D/categories`, `D/suppliers`, `D/stock-movements`, `D/stock-transfers/**`, `D/purchases/page.tsx`, `D/settings/warehouses`. `T/purchases/page.tsx` is a real implementation; only `T/purchases/[id]` re-exports. `StockTransferFormModal`, `StockTransferDetailModal`, `WarehouseFormModal` are reachable only from dead D pages: not translated. `StockAdjustmentModal` belongs to insurance estimates (another station).

## Screens in scope (slice owner)
| Slice | Files |
|---|---|
| a Items, categories, suppliers | `T/items/page.tsx`, `T/items/bulk-price-update`, `T/items/serial-numbers/[itemId]` (item-owned, so here, not with barcode), `T/serial-numbers/page.tsx`, `T/categories`, `T/suppliers`, `C/modals/{ItemFormModal,CategoryFormModal,SupplierFormModal,SupplierModal}.tsx`, `C/labels/PrintLabelsModal.tsx` (opened from items) |
| b Stock | `T/stock/{bulk-adjustment,departments,reorder-dashboard,temperature-zones}`, `T/stock-movements`, `T/stock-takes/{page,[id]}`, `T/stock-transfers/{page,new,[id]}`, `T/settings/warehouses/{page,[id]/stock}` only for the stock-by-warehouse view |
| c Barcode and labels | `T/barcode/{print,settings,label-templates/**}`, `T/settings/label-templates/**`, `T/barcode/page.tsx` redirect check, `C/labels/*` (designer, toolbox, properties, canvas, preview, preset picker, element), `src/lib/labels/label-print.ts` (print HTML gets `lang`/`dir`, `<bdi dir="ltr">` codes) |
| d Purchasing | `T/purchase-requisitions/**`, `T/supplier-quotations/**`, `T/purchases/page.tsx`, `D/purchases/[id]`, `D/purchase-orders/{page,[id]}`, `C/modals/{CreatePurchaseInvoiceModal,ReceiveItemsModal}.tsx` |

Shared callers to handle: `src/lib/utils/item-display.ts` (pass the 2.3 `stockLabel` formatter from every purchasing/stock caller; fix `'Unknown Item'` in `T/stock-transfers/[id]`), `DetailPageActions`, `DocumentCommentsAndActivity` (2.3 A3 relative time stays a known English remnant until 2.7), `CancellationReasonModal` (from 2.3b), `SectionCard.valueDir` (from 2.3, needed for supplier phone/email).

## Out of scope
- Stock and purchase **reports** (`T/accounting/reports/{stock-movement,stock-balance,shrinkage-report,item-velocity,item-profitability,purchase-summary,purchase-by-supplier}`, `T/reports/{supplier-performance,aged-payables}`) go to 2.5.
- Warehouse administration pages and POS profile admin go to 2.6; document print templates (purchase order, invoice, `StockTransferTemplate`) and the `PrintPreview` shell go to 2.6. Page-owned print title and button text are in scope.
- Vehicle inventory, dealership, insurance estimates: their owners.
- `T/stock/page.tsx`, `T/buying/page.tsx` (2.2 workspaces); `ItemModal`, `CategoryModal` (2.3): re-check only.

## Terminology
`src/lib/terminology.ts` has no supplier/buyer/warehouse/stock take/purchase order/requisition/quotation keys. Decision for 2.4: `inventory` and `purchasing` own those words directly; terminology is extended only for item/category wording that already exists there.

## Responsive and ui-sdk contract (inherited from 2.3, restated)
Below 768px every table keeps all columns and scrolls sideways in its box (header 11px, body 12px, nowrap, never cards); controls are at least 44x44 below 1280 and restored at xl; no page overflow. Primitives: a caller-side translation change needs no migration (2.3 spec line 53), but every `src/components/ui` piece a slice edits is moved to ui-sdk with the same props and exports, and the PR body lists them.

## Per-slice manifests
Each slice commit carries its own implementation and test list in the implementation brief (as 2.3 did). Tests: convert existing English-literal suites (`barcode/print`, `barcode/label-templates`, `barcode/settings`, `components/labels/__tests__/*`, `items/bulk-price-update`) to `renderWithIntl` in English; add Arabic-mode tests (plural 0/1/2/3/11/100) per namespace; extend `src/i18n/__tests__/messages.test.ts` for the two new namespaces in both locales.

## Delivery (per `docs/pospay/PIPELINE.md`)
Stage 4 MiniMax 3.1 Flash (mcode; hydrogen only as fallback), stage 5 hydrogen tests, test-guard and clean-code-guard, stage 7 light review (no migration) with 7b after it, max 2 review rounds. Gates: tsc, eslint, `jest --ci`, `validate:migrations`. Browser check 390/820/1024/1440 in ar and en needs a throwaway DB: wait for the PM's Docker go. One PR for 2.4.
