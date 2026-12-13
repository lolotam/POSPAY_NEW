# Station 2.7j — component and tenant-path review

Scope is the production source changed by the merged commits whose subject contains `i18n-2.7` after the station specification merge `f4dd1d0d`, plus the current integration diff. The relevant commits are `122504df`, `d994a8d3`, `2fccd01d`, `88883c6c`, `f8198f9e`, `d180306b`, `90bfd426`, `3784d843`, `ba5f4ba2`, `b14dd481`, `3d446158`, `b7c4c411`, `ded2d92a`, `f9319fd4`, `342e23bb`, `a0d8a97f`, `0f3235db`, `0c4bb33a`, `9a84432a`, `57569dba`, `94245d2d`, `3e705331`, `3c57b11f`, `887234b3`, `2d3ef38c`, `74cdf63d`, `8840af54`, `9ee0622e`, `39497264`, `173037e7`, `ab5a2e7a`, `2c58e8f7`, `18866fb8`, `e15e1b4b`, `f755844b`, `3b732b3b`, `e151927a`, `1e656782`.

## T104 — Component inventory

The rows identify named JSX declarations and the contract to verify. SDK names and native HTML are source observations. Review native controls for a suitable SDK equivalent; ordinary links and semantic data tables provide navigation and data structure. Props, refs, focus, keyboard behavior and accessible names still need individual verification where no direct evidence is named in the execution log.

| Component | File | SDK constituents observed | Native controls and tables observed | Contract to verify |
| --- | --- | --- | --- | --- |
| `AppointmentDetailPage` | `src/app/(dashboard)/appointments/[id]/page.tsx` | `Button`, `Modal` in source | `button`, `select`, `textarea` | Route params and request contract |
| `EmployeeAdvancesPage` | `src/app/(dashboard)/hr/employee-advances/page.tsx` | `Modal`, `Pagination` in source | `button`, `input`, `select`, `table`, `textarea` | Route params and request contract |
| `LayawayDetailPage` | `src/app/(dashboard)/layaways/[id]/page.tsx` | `Modal` in source | `button`, `input`, `table`, `textarea` | Route params and request contract |
| `POSPage` | `src/app/(dashboard)/pos/page.tsx` | `Modal` in source | `button` | Route params and request contract |
| `PurchaseOrderDetailPage` | `src/app/(dashboard)/purchase-orders/[id]/page.tsx` | `Button`, `Input`, `PrintPreview` in source | `a`, `button`, `input`, `select`, `table`, `textarea` | Route params and request contract |
| `PurchaseDetailPage` | `src/app/(dashboard)/purchases/[id]/page.tsx` | `Button`, `Input`, `PrintPreview` in source | `a`, `button`, `input`, `select`, `table`, `textarea` | Route params and request contract |
| `SalesOrderDetailPage` | `src/app/(dashboard)/sales-orders/[id]/page.tsx` | `PrintPreview` in source | `button`, `input`, `select`, `table`, `textarea` | Route params and request contract |
| `SortIcon` | `src/app/(dashboard)/sales-orders/page.tsx` | None for route, navigation and business state | No native controls or tables in this declaration | Route params and request contract |
| `SalesOrdersPage` | `src/app/(dashboard)/sales-orders/page.tsx` | None for route, navigation and business state | `button`, `input`, `select` | Route params and request contract |
| `SalesInvoiceDetailPage` | `src/app/(dashboard)/sales/[id]/page.tsx` | `Tooltip` in source | `button`, `input`, `select`, `table`, `textarea` | Route params and request contract |
| `SalesPage` | `src/app/(dashboard)/sales/page.tsx` | `Modal`, `Pagination` in source | `button`, `table` | Route params and request contract |
| `ConversationPage` | `src/app/account/messages/[conversationId]/page.tsx` | None for route, navigation and business state | `button`, `textarea` | Route params and request contract |
| `MessagesPage` | `src/app/account/messages/page.tsx` | None for route, navigation and business state | `button` | Route params and request contract |
| `AccountingAuditPageInner` | `src/app/c/[slug]/accounting/audit/page.tsx` | `Button` in source | `button`, `table` | Route params and request contract |
| `AccountingAuditPage` | `src/app/c/[slug]/accounting/audit/page.tsx` | None for route, navigation and business state | No native controls or tables in this declaration | Route params and request contract |
| `BankAccountDetailPageInner` | `src/app/c/[slug]/accounting/bank-accounts/[id]/page.tsx` | None for route, navigation and business state | `a`, `button`, `input`, `select`, `table` | Route params and request contract |
| `BankAccountDetailPage` | `src/app/c/[slug]/accounting/bank-accounts/[id]/page.tsx` | None for route, navigation and business state | No native controls or tables in this declaration | Route params and request contract |
| `BudgetsPageInner` | `src/app/c/[slug]/accounting/budgets/page.tsx` | `Pagination` in source | `button`, `table` | Route params and request contract |
| `BudgetsPage` | `src/app/c/[slug]/accounting/budgets/page.tsx` | None for route, navigation and business state | No native controls or tables in this declaration | Route params and request contract |
| `DunningTypesPageInner` | `src/app/c/[slug]/accounting/dunning-types/page.tsx` | `Pagination` in source | `button`, `input`, `table`, `textarea` | Route params and request contract |
| `DunningTypesPage` | `src/app/c/[slug]/accounting/dunning-types/page.tsx` | None for route, navigation and business state | No native controls or tables in this declaration | Route params and request contract |
| `FiscalYearsPageInner` | `src/app/c/[slug]/accounting/fiscal-years/page.tsx` | `Pagination` in source | `button`, `input`, `table` | Route params and request contract |
| `FiscalYearsPage` | `src/app/c/[slug]/accounting/fiscal-years/page.tsx` | None for route, navigation and business state | No native controls or tables in this declaration | Route params and request contract |
| `GeneralLedgerPageInner` | `src/app/c/[slug]/accounting/general-ledger/page.tsx` | `Button`, `Input`, `Pagination`, `Select`, `SelectContent`, `SelectItem`, `SelectLabel`, `SelectTrigger`, `SelectValue` in source | `table` | Route params and request contract |
| `GeneralLedgerPage` | `src/app/c/[slug]/accounting/general-ledger/page.tsx` | None for route, navigation and business state | No native controls or tables in this declaration | Route params and request contract |
| `JournalEntriesPageInner` | `src/app/c/[slug]/accounting/journal-entries/page.tsx` | `Pagination` in source | `button`, `input`, `select`, `table` | Route params and request contract |
| `JournalEntriesPage` | `src/app/c/[slug]/accounting/journal-entries/page.tsx` | None for route, navigation and business state | No native controls or tables in this declaration | Route params and request contract |
| `OpeningBalancesPageInner` | `src/app/c/[slug]/accounting/opening-balances/page.tsx` | `Button`, `Input`, `Select`, `SelectContent`, `SelectItem`, `SelectItemIndicator`, `SelectTrigger`, `SelectValue` in source | `table` | Route params and request contract |
| `OpeningBalancesPage` | `src/app/c/[slug]/accounting/opening-balances/page.tsx` | None for route, navigation and business state | No native controls or tables in this declaration | Route params and request contract |
| `PeriodClosingPageInner` | `src/app/c/[slug]/accounting/period-closing/page.tsx` | `Pagination` in source | `button`, `input`, `select`, `table` | Route params and request contract |
| `PeriodClosingPage` | `src/app/c/[slug]/accounting/period-closing/page.tsx` | None for route, navigation and business state | No native controls or tables in this declaration | Route params and request contract |
| `RecurringEntryDetailPageInner` | `src/app/c/[slug]/accounting/recurring-entries/[id]/page.tsx` | None for route, navigation and business state | `button`, `input`, `select`, `table` | Route params and request contract |
| `RecurringEntryDetailPage` | `src/app/c/[slug]/accounting/recurring-entries/[id]/page.tsx` | None for route, navigation and business state | No native controls or tables in this declaration | Route params and request contract |
| `RecurringEntriesPageInner` | `src/app/c/[slug]/accounting/recurring-entries/page.tsx` | `Pagination` in source | `button`, `select`, `table` | Route params and request contract |
| `RecurringEntriesPage` | `src/app/c/[slug]/accounting/recurring-entries/page.tsx` | None for route, navigation and business state | No native controls or tables in this declaration | Route params and request contract |
| `BalanceSheetPageInner` | `src/app/c/[slug]/accounting/reports/balance-sheet/page.tsx` | None for route, navigation and business state | `button`, `input`, `select`, `table` | Route params and request contract |
| `BalanceSheetPage` | `src/app/c/[slug]/accounting/reports/balance-sheet/page.tsx` | None for route, navigation and business state | No native controls or tables in this declaration | Route params and request contract |
| `ItemProfitabilityPage` | `src/app/c/[slug]/accounting/reports/item-profitability/page.tsx` | None for route, navigation and business state | `button`, `input`, `table` | Route params and request contract |
| `PaymentCollectionPage` | `src/app/c/[slug]/accounting/reports/payment-collection/page.tsx` | None for route, navigation and business state | `button`, `input`, `table` | Route params and request contract |
| `PurchaseBySupplierPage` | `src/app/c/[slug]/accounting/reports/purchase-by-supplier/page.tsx` | None for route, navigation and business state | `button`, `input`, `table` | Route params and request contract |
| `SalesByCustomerPage` | `src/app/c/[slug]/accounting/reports/sales-by-customer/page.tsx` | None for route, navigation and business state | `button`, `input`, `table` | Route params and request contract |
| `SalesPipelinePage` | `src/app/c/[slug]/accounting/reports/sales-pipeline/page.tsx` | None for route, navigation and business state | `button`, `input`, `table` | Route params and request contract |
| `SavedReportsPage` | `src/app/c/[slug]/accounting/reports/saved/page.tsx` | None for route, navigation and business state | `button` | Route params and request contract |
| `ShrinkageReportPage` | `src/app/c/[slug]/accounting/reports/shrinkage-report/page.tsx` | None for route, navigation and business state | `button`, `input`, `table` | Route params and request contract |
| `StockBalancePage` | `src/app/c/[slug]/accounting/reports/stock-balance/page.tsx` | None for route, navigation and business state | `button`, `input`, `table` | Route params and request contract |
| `StockMovementPage` | `src/app/c/[slug]/accounting/reports/stock-movement/page.tsx` | None for route, navigation and business state | `button`, `input`, `select`, `table` | Route params and request contract |
| `VehicleAgingPage` | `src/app/c/[slug]/accounting/reports/vehicle-aging/page.tsx` | None for route, navigation and business state | `button`, `input`, `table` | Route params and request contract |
| `WarrantyTrackerPage` | `src/app/c/[slug]/accounting/reports/warranty-tracker/page.tsx` | None for route, navigation and business state | `button`, `input`, `table` | Route params and request contract |
| `WasteAnalysisPage` | `src/app/c/[slug]/accounting/reports/waste-analysis/page.tsx` | None for route, navigation and business state | `button`, `input`, `table` | Route params and request contract |
| `AccountingSettingsPageInner` | `src/app/c/[slug]/accounting/settings/page.tsx` | None for route, navigation and business state | `button`, `input`, `select` | Route params and request contract |
| `AccountingSettingsPage` | `src/app/c/[slug]/accounting/settings/page.tsx` | None for route, navigation and business state | No native controls or tables in this declaration | Route params and request contract |
| `ActivityLogPage` | `src/app/c/[slug]/activity-log/page.tsx` | `Button`, `Input` in source | `select` | Route params and request contract |
| `AppointmentsPage` | `src/app/c/[slug]/appointments/page.tsx` | `Pagination` in source | `button`, `input`, `select` | Route params and request contract |
| `CustomersPage` | `src/app/c/[slug]/customers/page.tsx` | `Button`, `Pagination` in source | `a`, `button`, `table` | Route params and request contract |
| `ImportDetailPageInner` | `src/app/c/[slug]/dealership/imports/[id]/page.tsx` | None for route, navigation and business state | `button` | Route params and request contract |
| `OverviewTab` | `src/app/c/[slug]/dealership/imports/[id]/page.tsx` | None for route, navigation and business state | No native controls or tables in this declaration | Route params and request contract |
| `DocumentsTab` | `src/app/c/[slug]/dealership/imports/[id]/page.tsx` | None for route, navigation and business state | `input`, `table` | Route params and request contract |
| `TimelineTab` | `src/app/c/[slug]/dealership/imports/[id]/page.tsx` | None for route, navigation and business state | No native controls or tables in this declaration | Route params and request contract |
| `InfoField` | `src/app/c/[slug]/dealership/imports/[id]/page.tsx` | None for route, navigation and business state | No native controls or tables in this declaration | Route params and request contract |
| `ImportDetailPage` | `src/app/c/[slug]/dealership/imports/[id]/page.tsx` | None for route, navigation and business state | No native controls or tables in this declaration | Route params and request contract |
| `ValueCard` | `src/app/c/[slug]/dealership/imports/[id]/page.tsx` | None for route, navigation and business state | No native controls or tables in this declaration | Route params and request contract |
| `VehicleImportsPageInner` | `src/app/c/[slug]/dealership/imports/page.tsx` | `Pagination` in source | `button`, `table` | Route params and request contract |
| `VehicleImportsPage` | `src/app/c/[slug]/dealership/imports/page.tsx` | None for route, navigation and business state | No native controls or tables in this declaration | Route params and request contract |
| `VehicleInventoryPage` | `src/app/c/[slug]/dealership/inventory/page.tsx` | `Pagination` in source | `button`, `table` | Route params and request contract |
| `FilesPageInner` | `src/app/c/[slug]/files/page.tsx` | `Button`, `Pagination` in source | `button` | Route params and request contract |
| `GridView` | `src/app/c/[slug]/files/page.tsx` | None for route, navigation and business state | No native controls or tables in this declaration | Route params and request contract |
| `FileCard` | `src/app/c/[slug]/files/page.tsx` | None for route, navigation and business state | `a`, `button`, `input` | Route params and request contract |
| `ListView` | `src/app/c/[slug]/files/page.tsx` | None for route, navigation and business state | `a`, `button`, `input`, `table` | Route params and request contract |
| `FilesPage` | `src/app/c/[slug]/files/page.tsx` | None for route, navigation and business state | No native controls or tables in this declaration | Route params and request contract |
| `AdvanceDetailPageInner` | `src/app/c/[slug]/hr/employee-advances/[id]/page.tsx` | `Button`, `Modal`, `ModalFooter` in source | `table`, `textarea` | Route params and request contract |
| `AdvanceDetailPage` | `src/app/c/[slug]/hr/employee-advances/[id]/page.tsx` | None for route, navigation and business state | No native controls or tables in this declaration | Route params and request contract |
| `SalaryComponentsPageInner` | `src/app/c/[slug]/hr/salary-components/page.tsx` | `Button`, `Input`, `Modal`, `ModalFooter`, `Pagination` in source | `input`, `select`, `table`, `textarea` | Route params and request contract |
| `SalaryComponentsPage` | `src/app/c/[slug]/hr/salary-components/page.tsx` | None for route, navigation and business state | No native controls or tables in this declaration | Route params and request contract |
| `InsuranceEstimateDetailPage` | `src/app/c/[slug]/insurance-estimates/[id]/page.tsx` | `Button`, `Modal`, `PrintPreview` in source | `button`, `input`, `select`, `table`, `textarea` | Route params and request contract |
| `InsuranceEstimatesPage` | `src/app/c/[slug]/insurance-estimates/page.tsx` | `Pagination` in source | `button`, `select`, `table` | Route params and request contract |
| `ItemsPage` | `src/app/c/[slug]/items/page.tsx` | `Button`, `Modal`, `Pagination`, `Select`, `SelectContent`, `SelectItem`, `SelectItemIndicator`, `SelectTrigger`, `SelectValue` in source | `button`, `input`, `select`, `table` | Route params and request contract |
| `ItemSerialNumbersPage` | `src/app/c/[slug]/items/serial-numbers/[itemId]/page.tsx` | `Button`, `Input`, `Modal`, `Pagination` in source | `button`, `select`, `table`, `textarea` | Route params and request contract |
| `LayawayDetailPageInner` | `src/app/c/[slug]/layaways/[id]/page.tsx` | `Modal` in source | `button`, `input`, `table`, `textarea` | Route params and request contract |
| `LayawayDetailPage` | `src/app/c/[slug]/layaways/[id]/page.tsx` | None for route, navigation and business state | No native controls or tables in this declaration | Route params and request contract |
| `LayawaysPageInner` | `src/app/c/[slug]/layaways/page.tsx` | `Pagination` in source | `button`, `select`, `table` | Route params and request contract |
| `LayawaysPage` | `src/app/c/[slug]/layaways/page.tsx` | None for route, navigation and business state | No native controls or tables in this declaration | Route params and request contract |
| `CompanyLayout` | `src/app/c/[slug]/layout.tsx` | Composite needs manual SDK review | No native controls or tables in this declaration | Component props, rendered content and callbacks where present |
| `CompanyLayoutContent` | `src/app/c/[slug]/layout.tsx` | Composite needs manual SDK review | No native controls or tables in this declaration | Component props, rendered content and callbacks where present |
| `MyAdvancesPage` | `src/app/c/[slug]/my/advances/page.tsx` | `Button`, `Modal`, `ModalFooter`, `Pagination` in source | `table`, `textarea` | Route params and request contract |
| `MyCommissionsPage` | `src/app/c/[slug]/my/commissions/page.tsx` | `Pagination` in source | `table` | Route params and request contract |
| `DailySummaryPage` | `src/app/c/[slug]/pos/daily-summary/page.tsx` | `Button`, `Input` in source | `table` | Route params and request contract |
| `POSPage` | `src/app/c/[slug]/pos/page.tsx` | None for route, navigation and business state | `button` | Route params and request contract |
| `DeliveriesPage` | `src/app/c/[slug]/restaurant/deliveries/page.tsx` | `Button`, `Input`, `Modal`, `ModalFooter`, `Pagination` in source | `button`, `select` | Route params and request contract |
| `RestaurantOrdersPage` | `src/app/c/[slug]/restaurant/orders/page.tsx` | `Button`, `Modal`, `ModalFooter`, `Pagination` in source | `button`, `select`, `table` | Route params and request contract |
| `RecipeDetailPage` | `src/app/c/[slug]/restaurant/recipes/[id]/page.tsx` | `Button`, `Modal`, `ModalFooter` in source | `button`, `table` | Route params and request contract |
| `RecipesPage` | `src/app/c/[slug]/restaurant/recipes/page.tsx` | `Button`, `Modal`, `ModalFooter`, `Pagination` in source | `table` | Route params and request contract |
| `ReservationsPageInner` | `src/app/c/[slug]/restaurant/reservations/page.tsx` | `Button`, `Modal`, `ModalFooter`, `Pagination` in source | `button`, `input`, `select`, `table` | Route params and request contract |
| `ReservationsPage` | `src/app/c/[slug]/restaurant/reservations/page.tsx` | None for route, navigation and business state | No native controls or tables in this declaration | Route params and request contract |
| `WaitstaffPage` | `src/app/c/[slug]/restaurant/waitstaff/page.tsx` | `Button`, `Input`, `Modal` in source | `button` | Route params and request contract |
| `WasteLogPage` | `src/app/c/[slug]/restaurant/waste-log/page.tsx` | `Button`, `Modal`, `ModalFooter`, `Pagination` in source | `button`, `input`, `table` | Route params and request contract |
| `SalesPage` | `src/app/c/[slug]/sales/page.tsx` | `Input`, `Pagination`, `Tooltip` in source | `button`, `select`, `table` | Route params and request contract |
| `ServiceTypesPage` | `src/app/c/[slug]/service-types/page.tsx` | `Button`, `Input`, `Modal`, `Pagination` in source | `button`, `table` | Route params and request contract |
| `GiftCardsPageInner` | `src/app/c/[slug]/settings/gift-cards/page.tsx` | `Button`, `Input`, `Modal`, `ModalFooter`, `Pagination` in source | `button`, `select`, `table` | Route params and request contract |
| `GiftCardsPage` | `src/app/c/[slug]/settings/gift-cards/page.tsx` | None for route, navigation and business state | No native controls or tables in this declaration | Route params and request contract |
| `StockTransferDetailPage` | `src/app/c/[slug]/stock-transfers/[id]/page.tsx` | `Button`, `Input`, `Modal` in source | `table` | Route params and request contract |
| `NewStockTransferPage` | `src/app/c/[slug]/stock-transfers/new/page.tsx` | `Button`, `Input`, `Textarea` in source | `table` | Route params and request contract |
| `StockTransfersPage` | `src/app/c/[slug]/stock-transfers/page.tsx` | `Button`, `Pagination` in source | `select`, `table` | Route params and request contract |
| `VehiclesPage` | `src/app/c/[slug]/vehicles/page.tsx` | `Button`, `Pagination` in source | `button`, `table` | Route params and request contract |
| `WorkOrderDetailPage` | `src/app/c/[slug]/work-orders/[id]/page.tsx` | `EditableGrid`, `PrintPreview` in source | `button`, `input`, `select`, `table` | Route params and request contract |
| `WorkOrdersPage` | `src/app/c/[slug]/work-orders/page.tsx` | `Pagination` in source | `button`, `select`, `table` | Route params and request contract |
| `AdminMessagesPage` | `src/app/sys-control/(protected)/messages/MessagesClient.tsx` | `Input` in source | `select`, `table` | Component props, rendered content and callbacks where present |
| `MessageDropdown` | `src/components/account/MessageDropdown.tsx` | Composite needs manual SDK review | `button` | Component props, rendered content and callbacks where present |
| `NotificationDropdown` | `src/components/account/NotificationDropdown.tsx` | Composite needs manual SDK review | `button` | Component props, rendered content and callbacks where present |
| `AppointmentCalendar` | `src/components/appointments/AppointmentCalendar.tsx` | Composite needs manual SDK review | `button` | Component props, rendered content and callbacks where present |
| `ConversationList` | `src/components/chat/ConversationList.tsx` | `Input` in source | `button` | Component props, rendered content and callbacks where present |
| `MessageList` | `src/components/chat/MessageList.tsx` | `Button` in source | No native controls or tables in this declaration | Component props, rendered content and callbacks where present |
| `FileDetailPanel` | `src/components/files/FileDetailPanel.tsx` | Composite needs manual SDK review | `button`, `input`, `textarea` | Component props, rendered content and callbacks where present |
| `AppIntlProvider` | `src/components/i18n/AppIntlProvider.tsx` | None for React context and provider lifecycle | No native controls or tables in this declaration | Provider props and context value |
| `FormattingClockProvider` | `src/components/i18n/FormattingClockProvider.tsx` | None for React context and provider lifecycle | No native controls or tables in this declaration | Provider props and context value |
| `CreateLayawayModal` | `src/components/modals/CreateLayawayModal.tsx` | `Modal` in source | `button`, `input` | Component props, rendered content and callbacks where present |
| `CustomerFormModal` | `src/components/modals/CustomerFormModal.tsx` | `Modal` in source | `button`, `input` | Component props, rendered content and callbacks where present |
| `ItemModal` | `src/components/modals/ItemModal.tsx` | `Button`, `Input`, `Modal` in source | `select` | Component props, rendered content and callbacks where present |
| `VehicleInventoryFormModal` | `src/components/modals/VehicleInventoryFormModal.tsx` | `Button`, `Modal` in source | `button`, `textarea` | Component props, rendered content and callbacks where present |
| `NotificationLogTable` | `src/components/notifications/NotificationLogTable.tsx` | `Button`, `Input`, `Pagination` in source | `select`, `table` | Component props, rendered content and callbacks where present |
| `TemplateSelect` | `src/components/notifications/TemplateEditor.tsx` | `Select`, `SelectContent`, `SelectItem`, `SelectLabel`, `SelectTrigger`, `SelectValue` in source | No native controls or tables in this declaration | Component props, rendered content and callbacks where present |
| `TemplateEditor` | `src/components/notifications/TemplateEditor.tsx` | `Button`, `Checkbox`, `Input`, `Modal`, `Textarea` in source | No native controls or tables in this declaration | Component props, rendered content and callbacks where present |
| `VariablePicker` | `src/components/notifications/VariablePicker.tsx` | `Button`, `Modal` in source | No native controls or tables in this declaration | Component props, rendered content and callbacks where present |
| `CartPanel` | `src/components/pos/CartPanel.tsx` | `Input`, `Select`, `SelectContent`, `SelectItem`, `SelectItemIndicator`, `SelectTrigger`, `SelectValue` in source | `button` | Component props, rendered content and callbacks where present |
| `POSPaymentModal` | `src/components/pos/POSPaymentModal.tsx` | `Button`, `Input`, `Modal` in source | `button` | Component props, rendered content and callbacks where present |
| `CategoryPillBar` | `src/components/pos/ProductGrid.tsx` | Composite needs manual SDK review | `button` | Component props, rendered content and callbacks where present |
| `ProductGrid` | `src/components/pos/ProductGrid.tsx` | Composite needs manual SDK review | `button` | Component props, rendered content and callbacks where present |
| `ReturnLookupModal` | `src/components/pos/ReturnLookupModal.tsx` | `Input`, `Modal` in source | `button` | Component props, rendered content and callbacks where present |
| `ShiftCloseModal` | `src/components/pos/ShiftCloseModal.tsx` | `Button`, `Modal`, `Textarea` in source | No native controls or tables in this declaration | Component props, rendered content and callbacks where present |
| `WeightInputModal` | `src/components/pos/WeightInputModal.tsx` | `Button`, `Input`, `Modal` in source | No native controls or tables in this declaration | Component props, rendered content and callbacks where present |
| `PrintPreview` | `src/components/print/PrintPreview.tsx` | Composite needs manual SDK review | No native controls or tables in this declaration | Component props, rendered content and callbacks where present |
| `PrintPreviewDialog` | `src/components/print/PrintPreview.tsx` | `Button`, `Dialog`, `DialogBackdrop`, `DialogClose`, `DialogContent`, `DialogTitle`, `Input`, `Select`, `SelectContent`, `SelectItem`, `SelectLabel`, `SelectTrigger`, `SelectValue` in source | `button`, `input` | Component props, rendered content and callbacks where present |
| `PrintFormattingProvider` | `src/components/print/print-formatting.tsx` | None for React context and provider lifecycle | No native controls or tables in this declaration | Provider props and context value |
| `EstimateTemplate` | `src/components/print/templates/EstimateTemplate.tsx` | None for paper-specific document markup | `table` | Component props, rendered content and callbacks where present |
| `PurchaseInvoiceTemplate` | `src/components/print/templates/PurchaseInvoiceTemplate.tsx` | None for paper-specific document markup | `table` | Component props, rendered content and callbacks where present |
| `PurchaseOrderTemplate` | `src/components/print/templates/PurchaseOrderTemplate.tsx` | None for paper-specific document markup | `table` | Component props, rendered content and callbacks where present |
| `ReceiptTemplate` | `src/components/print/templates/ReceiptTemplate.tsx` | None for paper-specific document markup | `table` | Component props, rendered content and callbacks where present |
| `SalesOrderTemplate` | `src/components/print/templates/SalesOrderTemplate.tsx` | None for paper-specific document markup | `table` | Component props, rendered content and callbacks where present |
| `StockTransferTemplate` | `src/components/print/templates/StockTransferTemplate.tsx` | None for paper-specific document markup | `table` | Component props, rendered content and callbacks where present |
| `WorkOrderTemplate` | `src/components/print/templates/WorkOrderTemplate.tsx` | None for paper-specific document markup | `table` | Component props, rendered content and callbacks where present |
| `CompanyContextProvider` | `src/components/providers/CompanyContextProvider.tsx` | None for React context and provider lifecycle | No native controls or tables in this declaration | Provider props and context value |
| `OrderDetailDrawer` | `src/components/restaurant/OrderDetailDrawer.tsx` | `Button` in source | `button` | Component props, rendered content and callbacks where present |
| `DocumentCommentsAndActivity` | `src/components/ui/document-comments.tsx` | `Button`, `Input`, `Timeline` in source | No native controls or tables in this declaration | Component props, rendered content and callbacks where present |
| `EditableCell` | `src/components/ui/editable-grid.tsx` | `Checkbox`, `Input` in source | `select` | Component props, rendered content and callbacks where present |
| `EditableGrid` | `src/components/ui/editable-grid.tsx` | `Button` in source | `table` | Component props, rendered content and callbacks where present |
| `Pagination` | `src/components/ui/pagination.tsx` | `PaginationEllipsis`, `PaginationFirst`, `PaginationItem`, `PaginationLast`, `PaginationLink`, `PaginationList`, `PaginationNext`, `PaginationPrevious`, `SdkPagination` in source | `select` | Component props, rendered content and callbacks where present |
| `TimelineItem` | `src/components/ui/timeline.tsx` | `SdkTimelineConnector`, `SdkTimelineDescription`, `SdkTimelineItem`, `SdkTimelineMarker`, `SdkTimelineTime`, `SdkTimelineTitle` in source | No native controls or tables in this declaration | Component props, rendered content and callbacks where present |
| `Timeline` | `src/components/ui/timeline.tsx` | `Button`, `SdkTimeline` in source | No native controls or tables in this declaration | Component props, rendered content and callbacks where present |
| `ActivityFeed` | `src/components/ui/timeline.tsx` | `Button`, `Input`, `Timeline` in source | No native controls or tables in this declaration | Component props, rendered content and callbacks where present |
| `ActivityList` | `src/components/ui/timeline.tsx` | `Button`, `SdkTimeline`, `SdkTimelineItem`, `SdkTimelineMarker`, `SdkTimelineTime`, `SdkTimelineTitle` in source | No native controls or tables in this declaration | Component props, rendered content and callbacks where present |
| `ChartBlock` | `src/components/workspace/blocks/ChartBlock.tsx` | Composite needs manual SDK review | No native controls or tables in this declaration | Component props, rendered content and callbacks where present |
| `NumberCardBlock` | `src/components/workspace/blocks/NumberCardBlock.tsx` | Composite needs manual SDK review | No native controls or tables in this declaration | Component props, rendered content and callbacks where present |
| `BarChart` | `src/components/workspace/charts/BarChart.tsx` | None for the canvas chart | No native controls or tables in this declaration | Component props, rendered content and callbacks where present |
| `DoughnutChart` | `src/components/workspace/charts/DoughnutChart.tsx` | None for the canvas chart | No native controls or tables in this declaration | Component props, rendered content and callbacks where present |
| `LineChart` | `src/components/workspace/charts/LineChart.tsx` | None for the canvas chart | No native controls or tables in this declaration | Component props, rendered content and callbacks where present |
| `PieChart` | `src/components/workspace/charts/PieChart.tsx` | None for the canvas chart | No native controls or tables in this declaration | Component props, rendered content and callbacks where present |

### Continuation control contracts

| Component or constituent | Exact file | SDK equivalent or absence | Contract evidence |
| --- | --- | --- | --- |
| DocumentCommentsAndActivity switches | `src/components/ui/document-comments.tsx` | SDK-backed Button wrappers. The two independently tabbable pressed buttons preserve the pre-existing keyboard contract. | Entity selectors, Enter/Space, focus order, comment submission and realtime refresh remain under the existing component suite. |
| Page-size control | `src/components/ui/pagination.tsx` | SDK Select, Label, Trigger, Value, Content and Item. | Controlled size, default and custom options, numeric callback, zero implicit page resets, distinct label/trigger association and keyboard focus return. |
| EditableCell select | `src/components/ui/editable-grid.tsx` | SDK Select with virtual focus and a named Trigger. | The focus ref now points to the trigger. Immediate string commit, empty-string reset and no duplicate blur callback. The existing keyboard and manual-save suites cover the grid outside the picker. |
| EditableCell relation picker | `src/components/ui/editable-grid.tsx` / `src/components/ui/link-field.tsx` | Already SDK Combobox and controller. | Existing `LinkField` props, asynchronous options, selected option metadata, create-new handler, clear, and Escape behavior. |
| Return receipt action | `src/app/(dashboard)/sales/[id]/page.tsx` | SDK-backed Button and shared PrintPreview. The route and receipt data table retain semantic HTML. | Receipt opens from the authorized sale detail. Machine totals stay in the API, and the preview receives the signed presentation and authorized zone. |
| Shared print document content | `src/components/print/PrintPreview.tsx` | Existing SDK Dialog and Select. No SDK equivalent for printable receipt content. | Static children still work. Receipt rendering may also consume the active paper settings. The established preview suite checks provider changes and refocus. |
| Stock-movement report filters | `src/app/c/[slug]/accounting/reports/stock-movement/page.tsx` | SDK Select for the movement type, SDK-backed Input and Button wrappers for named dates and report generation. | The API still receives the same bounds, type values and branch parameter. An older response cannot replace data or zone for a newer request. |
| All-items serial search and history | `src/app/c/[slug]/serial-numbers/page.tsx` | SDK Select for status and SDK-backed Button for history expansion; SDK-backed Input for search. | Existing search parameters and row click remain, with a named keyboard action for history and the stored identifiers unchanged. |
| Estimate part quantity | `src/app/c/[slug]/insurance-estimates/[id]/page.tsx` | SDK-backed Input with the existing blur commit. The read-only value is isolated as numeric text. | The stored decimal initializes the editor. Decimal units and unchanged-value comparison remain accepted by the route. |

The remaining T104 review is the constituent-level audit of the additional screens in the inventory and its browser evidence. The lines in the original inventory describe the candidate before this continuation.

## T105 — Changed backend source and tenant predicate trace

The table records candidate locations at `d431deed`. The continuation evidence below points to the handlers whose predicates and tests changed. Scope can also be enforced by a delegated helper, a relational query or an enclosing authorization check. Single-column filters remain candidates for caller and query verification. The execution log records the two-tenant tests that ran.

| Path | Entry points | Wrapper or delegated scope visible in file | Tenant predicates spotted | Single-column ID filters to review |
| --- | --- | --- | --- | --- |
| `src/app/c/[slug]/layout.tsx` | CompanyLayout | resolveCompanyScreenContext delegates to withTenant | See `src/lib/company/screen-context.ts` | — |
| `src/app/api/accounting/gl-entries/route.ts` | GET | withTenant | 30, 31, 32 | — |
| `src/app/api/branches/options/route.ts` | GET | withTenant | 69 | — |
| `src/app/api/insurance-estimates/[id]/route.ts` | GET, PUT, DELETE | withTenant | 56, 63, 64, 98, 99, 370, 732 | 354, 541, 568, 716, 745, 749, 753 |
| `src/app/api/pos-daily-summary/route.ts` | GET | withTenant | 33, 101, 129 | — |
| `src/app/api/purchase-orders/[id]/route.ts` | GET, PUT, DELETE | withAuthTenant, withAuthTenantTransaction | 72, 76 | 102, 113, 166, 198, 266, 346, 358, 362 |
| `src/app/api/purchases/[id]/route.ts` | GET, PUT, DELETE | withAuthTenant, withAuthTenantTransaction | 76, 81, 304, 681, 921, 984 | 106, 121, 183, 253, 261, 294, 316, 346, 364, 411, 430, 444, 470, 486, 539, 593, 643, 652, 693, 727, 777, 793, 831, 859, 1066, 1091, 1099, 1158, 1179, 1223, 1227, 1231 |
| `src/app/api/recipes/[id]/ingredients/[ingredientId]/route.ts` | PUT, DELETE | withTenant | 42, 54, 70, 96, 111, 153, 166, 181 | — |
| `src/app/api/recipes/[id]/ingredients/route.ts` | GET, POST | withTenant | 38, 89, 104, 131 | — |
| `src/app/api/recipes/[id]/route.ts` | GET, PUT, DELETE | withTenant | 39, 48, 110, 119, 137, 182 | — |
| `src/app/api/recipes/route.ts` | GET, POST | withTenant | 36, 64, 133 | — |
| `src/app/api/sales-orders/[id]/route.ts` | GET, PUT, DELETE | withAuthTenant, withAuthTenantTransaction | 75, 76, 78 | 106, 119, 182, 196, 206, 237, 292, 301, 330, 353, 361, 391, 445, 526, 538, 549, 553 |
| `src/app/api/sales/route.ts` | GET, POST | withTenant | 136, 138, 305, 658, 949, 986, 1092, 1109, 1130, 1281, 1414, 1466, 1608, 1619, 1782, 2026, 2072, 2109, 2130, 2162, 2190, 2257, 2312, 2335, 2347, 2408, 2421, 2464, 2478, 2492, 2495, 2814, 2926, 3018, 3066, 3083, 3235, 3417, 3893, 3904, 3973, 3995, 4009, 4024, 4045, 4240 | 2830, 3203, 3287, 3320, 3492, 3754, 3779, 3837, 3862 |
| `src/app/api/sales/tax-context/route.ts` | GET | withTenant | 56, 59, 64 | — |
| `src/app/api/send-notification/route.ts` | POST | withTenant | 100 | — |
| `src/app/api/sms-settings/test/route.ts` | POST | withTenant | 49 | — |
| `src/app/api/work-orders/[id]/parts/route.ts` | POST, PUT, DELETE | withAuthTenantTransaction | — | 221, 286, 315, 322, 392, 466, 473, 531, 561, 568 |
| `src/app/api/work-orders/[id]/route.ts` | GET, PUT, DELETE | withTenant | 68, 101, 440, 635 | 314, 459, 467, 475, 512, 563, 574, 646, 713, 725, 733, 753, 771, 787, 793, 989, 1002, 1008, 1013, 1016 |
| `src/app/api/work-orders/[id]/services/route.ts` | POST, PUT, DELETE | withAuthTenantTransaction | — | 57, 116, 202, 267, 320, 350 |
| `src/app/api/work-orders/route.ts` | GET, POST | withTenant | — | — |
| `src/app/api/workspace/chart-data/route.ts` | GET | withTenant | — | — |
| `src/lib/branches/scope-coverage.ts` | Module | Caller or delegated scope requires trace | — | — |
| `src/lib/commissions/posting.ts` | computeSalonPostingBasis, postSalonCommission | Caller or delegated scope requires trace | 325, 355, 357, 375, 435, 641, 780, 813, 831, 845 | 388 |
| `src/lib/company/screen-context.ts` | loadCompanyTenant, loadCompanyMembership | withTenant | 98 | — |
| `src/lib/db/system-tenant.ts` | systemTenant, isSystemTenant, tenantIdOf | Caller or delegated scope requires trace | — | — |
| `src/lib/db/tenant-context.ts` | __resetAppRoleCheckForTests, withTenant, withTenantTransaction, closeAllPools, withoutTenant | withTenant, withTenantTransaction | 177, 189, 201 | 274 |
| `src/lib/notifications/auto-trigger.ts` | triggerNotification | withTenant | 49, 56, 78 | — |
| `src/lib/notifications/email/index.ts` | sendEmail | withTenant | — | — |
| `src/lib/notifications/email/send.ts` | sendEmailWithLogging | withTenant | 74, 130, 148 | — |
| `src/lib/notifications/recipient-locale.ts` | recipientLocaleOf, flowLocaleOf, savedLocaleOfRecipient, resolveRecipientLocale, recipientReference | withTenant | 83, 126, 131, 136 | — |
| `src/lib/notifications/sms/send.ts` | sendSmsWithLogging, getSmsUsage, companyCountry, recipientCountry | withTenant | 24, 104, 142, 161, 226, 234, 247, 308 | — |
| `src/lib/notifications/templates/renderer.ts` | renderTemplate, prepareTemplate | withTenant | 118, 306, 312, 320, 330, 340, 370, 375, 384 | 300 |
| `src/lib/notifications/test-fixtures/notification-fixtures.ts` | notificationPool, seedNotificationTenant | Caller or delegated scope requires trace | — | — |
| `src/lib/notifications/types.ts` | Module | Caller or delegated scope requires trace | — | — |
| `src/lib/pos/test-support/screen-sale-bodies.ts` | Module | Caller or delegated scope requires trace | — | — |
| `src/lib/recipes/ingredients.ts` | readRecipeIngredients | Caller or delegated scope requires trace | 13, 17 | — |
| `src/lib/recipes/test-support/screen-requests.ts` | Module | Caller or delegated scope requires trace | — | — |
| `src/lib/reports/inventory.ts` | getStockBalance, getStockMovement, getPurchaseSummary, getPurchaseBySupplier, getItemProfitability, getAgedPayables, getReorderSuggestions | Caller or delegated scope requires trace | 20, 44, 49, 91, 123, 161, 190, 237, 267, 366, 430, 515, 547 | 461 |
| `src/lib/reports/tender-amounts.ts` | getChangeByDay, getTenderAmountsByMethod | Caller or delegated scope requires trace | 55, 73, 93, 155 | — |
| `src/lib/utils/tax-recalculate.ts` | recalculateDocumentTax | Caller or delegated scope requires trace | — | — |
| `src/lib/utils/tax-template-resolver.ts` | resolveTaxTemplatesForItems, getDefaultTaxTemplate, getDefaultPurchaseTaxTemplate, resolveTransactionTaxTemplate, getEffectiveTaxTemplate | Caller or delegated scope requires trace | 56, 68, 69, 99, 105, 106, 122 | — |
| `src/lib/utils/tenant-settings.ts` | getTenantPresentationSettings | Caller or delegated scope requires trace | — | — |
| `src/lib/work-orders/server-totals.ts` | workOrderTotalsForWrite, recalculateWorkOrderTotals | Caller or delegated scope requires trace | 50, 59, 63 | — |
| `src/lib/workspace/metrics.ts` | getMetricKeys, fetchMetric, fetchMetrics, getChartKeys, fetchChartData, getQuickListKeys, fetchQuickListData | Caller or delegated scope requires trace | 299, 325, 327, 378, 425, 427, 468, 490, 527, 529, 531 | — |

### Continuation tenant evidence

| Path | Verified scope and remaining trace |
| --- | --- |
| Stock movement report and the shared branch-timezone loader | A tenant-qualified branch read runs once after authorization for an explicit branch. Aggregate selection reads no branch zone. Two-tenant PGlite asserts the unchanged timestamps, tenant UTC across both branches in either row order, Kuwait after an authorized selection, Kuwait fallback for an invalid tenant zone, and absence of metadata on foreign and invalid branch selections. |
| Daily summary and sale detail | The same loader supplies optional metadata after authorization. Existing daily-summary and sale PGlite cover unauthorized and foreign branch/tenant refusals. A sale detail's JSON stays intact. |
| Purchase, purchase-order and sales-order detail GET | Parent, direct child queries, item/catalog joins and related invoice/payment reads use explicit tenant predicates. The branch-report PGlite suite checks owned fractional detail lines, SQL predicates on the actual child reads and a foreign tenant's refusal on each handler. |
| Work-order and estimate detail GET | Direct child, stock and reservation queries carry the tenant predicate. The same two-tenant suite checks the child statements, owned lines and foreign refusals. One-to-one ORM relations and ID-only predicates in the broader mutation handlers still need individual caller review. |
| Recipe routes and transfer scope | Dedicated two-tenant recipe suites and the scoped-transfer suite exercise those routes. The T105 trace still needs to reconcile every flagged mutation helper and its exact persistence test. |
| Shared tenant settings and scope registry | `getTenantPresentationSettings` selects by the primary key of `tenants`. Its workspace caller supplies the authenticated tenant within `withTenant`, and the actual settings-query comparison exercises both fixture sizes. `scope-coverage.ts` declares the scope registries and performs no database reads. |
