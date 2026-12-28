# Salon route map

Public entry includes www.pospay.systems/en/salon. Replace {slug} with the company subdomain. Entries below include menu aliases and detail templates. 141 menu rows resolve to 112 distinct menu paths in the enabled-feature model. A link is not proof of subscription, permission or a passing live test. Check owner, restricted branch and direct denial separately. Use /service-appointments. The old /appointments, /settings/commissions and /my/commissions paths are intentionally restricted for salons.

The phase column joins the exact contract anchors, packages and tests in [trace](TRACEABILITY.json). Routes include statically visible guards and calls, endpoints include methods, database effects and libraries. Empty calls often delegate to a client or hook and require manual tracing. A URL-derived label is a locator where a localized label was unavailable. Detail and shared screen assignments are provisional. No customer data or authenticated screen result is implied.

| Entry | Arabic or locator | English or locator | Host and path | Scope or permission lead | Phase | Source |
| --- | --- | --- | --- | --- | --- | --- |
| entry | موقع POSPAY | Home | `www.pospay.systems/` | check session and handler | 1 | `host entry` |
| entry | الصالون | Salon | `www.pospay.systems/salon` | check session and handler | 1 | `host entry` |
| entry | الحساب الرئيسي | Login | `app.pospay.systems/login` | check session and handler | 1 | `host entry` |
| entry | التسجيل | Register | `app.pospay.systems/register` | check session and handler | 1 | `host entry` |
| entry | شركاتي | Account | `app.pospay.systems/account` | check session and handler | 1 | `host entry` |
| entry | إنشاء صالون جديد | Account/Companies/New?Type=Salon | `app.pospay.systems/account/companies/new?type=salon` | check session and handler | 1 | `src/app/account/companies/new/page.tsx` |
| entry | دخول الشركة | Login | `{slug}.pospay.systems/login` | check session and handler | 1 | `src/middleware.ts` |
| entry | الإعداد الأول | Setup | `{slug}.pospay.systems/setup` | check session and handler | 1 | `src/app/c/[slug]/setup/page.tsx` |
| entry | ابدأ من هنا بعد الإعداد | Dashboard | `{slug}.pospay.systems/dashboard` | check session and handler | 1 | `src/app/c/[slug]/dashboard/page.tsx` |
| menu | المخزون والخدمات / الخدمات | Services | `{slug}.pospay.systems/items` | check branch | 2 | `src/app/c/[slug]/items/page.tsx` |
| menu | المخزون والخدمات / فئات الخدمات | Service Categories | `{slug}.pospay.systems/categories` | check branch | 2 | `src/app/c/[slug]/categories/page.tsx` |
| menu | المخزون والخدمات / المستودعات | Warehouses | `{slug}.pospay.systems/settings/warehouses` | check branch / manageSettings | 2 | `src/app/c/[slug]/settings/warehouses/page.tsx` |
| menu | المخزون والخدمات / تحويلات المخزون | Stock Transfers | `{slug}.pospay.systems/stock-transfers` | check branch / manageInventory | 2 | `src/app/c/[slug]/stock-transfers/page.tsx` |
| menu | المخزون والخدمات / جرد المخزون | Stock Takes | `{slug}.pospay.systems/stock-takes` | check branch / manageInventory | 2 | `src/app/c/[slug]/stock-takes/page.tsx` |
| menu | المخزون والخدمات / الأرقام التسلسلية | Serial Numbers | `{slug}.pospay.systems/serial-numbers` | check branch / manageItems | 1 | `src/app/c/[slug]/serial-numbers/page.tsx` |
| menu | المخزون والخدمات / دفتر المخزون | Stock Ledger | `{slug}.pospay.systems/stock-movements` | check branch / manageInventory | 2 | `src/app/c/[slug]/stock-movements/page.tsx` |
| menu | المخزون والخدمات / أصناف منخفضة المخزون | Low Stock Items | `{slug}.pospay.systems/items?filter=low-stock` | check branch | 2 | `src/app/c/[slug]/items/page.tsx` |
| menu | المخزون والخدمات / لوحة إعادة الطلب | Reorder Dashboard | `{slug}.pospay.systems/stock/reorder-dashboard` | check branch / manageInventory | 6 | `src/app/c/[slug]/stock/reorder-dashboard/page.tsx` |
| menu | المخزون والخدمات / تحديث الأسعار جماعياً | Bulk Price Update | `{slug}.pospay.systems/items/bulk-price-update` | company / manageItems | 2 | `src/app/c/[slug]/items/bulk-price-update/page.tsx` |
| menu | المخزون والخدمات / تسوية المخزون جماعياً | Bulk Stock Adjustment | `{slug}.pospay.systems/stock/bulk-adjustment` | check branch / manageInventory | 2 | `src/app/c/[slug]/stock/bulk-adjustment/page.tsx` |
| menu | المبيعات والزيارات / الزبائن | Clients | `{slug}.pospay.systems/customers` | check branch | 2 | `src/app/c/[slug]/customers/page.tsx` |
| menu | المبيعات والزيارات / الزيارات | Service Appointments | `{slug}.pospay.systems/service-appointments` | check branch / manageServiceAppointments | 4 | `src/app/c/[slug]/service-appointments/page.tsx` |
| menu | المبيعات والزيارات / ملفات نقطة البيع | POS Profiles | `{slug}.pospay.systems/settings/pos-profiles` | check branch / manageSettings | 6 | `src/app/c/[slug]/settings/pos-profiles/page.tsx` |
| menu | المبيعات والزيارات / برنامج الولاء | Loyalty Program | `{slug}.pospay.systems/settings/loyalty` | company / manageSettings | 2 | `src/app/c/[slug]/settings/loyalty/page.tsx` |
| menu | المبيعات والزيارات / نقطة البيع | Point of Sale | `{slug}.pospay.systems/pos` | check branch / createSales | 6 | `src/app/c/[slug]/pos/page.tsx` |
| menu | المبيعات والزيارات / الملخص اليومي | Daily Summary | `{slug}.pospay.systems/pos/daily-summary` | check branch / viewReports | 6 | `src/app/c/[slug]/pos/daily-summary/page.tsx` |
| menu | المبيعات والزيارات / أوامر البيع | Sales Orders | `{slug}.pospay.systems/sales-orders` | check branch / createSales | 6 | `src/app/c/[slug]/sales-orders/page.tsx` |
| menu | المبيعات والزيارات / الزيارات | Visits | `{slug}.pospay.systems/sales` | check branch | 6 | `src/app/c/[slug]/sales/page.tsx` |
| menu | المبيعات والزيارات / الحجز بالدفعات | Layaways | `{slug}.pospay.systems/layaways` | company / createSales | 1 | `src/app/c/[slug]/layaways/page.tsx` |
| menu | الباركود والملصقات / طباعة الباركود | Print Barcode | `{slug}.pospay.systems/barcode/print` | check branch | 1 | `src/app/c/[slug]/barcode/print/page.tsx` |
| menu | الباركود والملصقات / قوالب الملصقات | Label Templates | `{slug}.pospay.systems/barcode/label-templates` | check branch | 1 | `src/app/c/[slug]/barcode/label-templates/page.tsx` |
| menu | الباركود والملصقات / إعدادات الملصقات | Label Settings | `{slug}.pospay.systems/barcode/settings` | check branch / manageSettings | 1 | `src/app/c/[slug]/barcode/settings/page.tsx` |
| menu | المشتريات / الموردون | Suppliers | `{slug}.pospay.systems/suppliers` | check branch / managePurchases | 2 | `src/app/c/[slug]/suppliers/page.tsx` |
| menu | المشتريات / طلبات الشراء | Purchase Requisitions | `{slug}.pospay.systems/purchase-requisitions` | company / createRequisitions | 2 | `src/app/c/[slug]/purchase-requisitions/page.tsx` |
| menu | المشتريات / عروض أسعار الموردين | Supplier Quotations | `{slug}.pospay.systems/supplier-quotations` | company / managePurchases | 2 | `src/app/c/[slug]/supplier-quotations/page.tsx` |
| menu | المشتريات / أوامر الشراء | Purchase Orders | `{slug}.pospay.systems/purchase-orders` | check branch / managePurchases | 6 | `src/app/c/[slug]/purchase-orders/page.tsx` |
| menu | المشتريات / فواتير المشتريات | Purchase Invoices | `{slug}.pospay.systems/purchases` | check branch / managePurchases | 2 | `src/app/c/[slug]/purchases/page.tsx` |
| menu | المشتريات / أعمار الذمم الدائنة | Aged Payables | `{slug}.pospay.systems/reports/aged-payables` | check branch / managePurchases | 12 | `src/app/c/[slug]/reports/aged-payables/page.tsx` |
| menu | المشتريات / أداء الموردين | Supplier Performance | `{slug}.pospay.systems/reports/supplier-performance` | check branch / managePurchases | 12 | `src/app/c/[slug]/reports/supplier-performance/page.tsx` |
| menu | الموارد البشرية / حضوري | My Attendance | `{slug}.pospay.systems/attendance` | check branch / personal | 9 | `src/app/c/[slug]/attendance/page.tsx` |
| menu | الموارد البشرية / أرصدة الإجازات | Leave Allowances | `{slug}.pospay.systems/leave/allowances` | check branch / leaveAllowances | 10 | `src/app/c/[slug]/leave/allowances/page.tsx` |
| menu | الموارد البشرية / إجازاتي | My Leave | `{slug}.pospay.systems/leave` | check branch / myLeave | 10 | `src/app/c/[slug]/leave/page.tsx` |
| menu | الموارد البشرية / العمل الإضافي | Overtime | `{slug}.pospay.systems/leave/overtime` | check branch / leaveRequests | 10 | `src/app/c/[slug]/leave/overtime/page.tsx` |
| menu | الموارد البشرية / مراجعة الفترة | Period Review | `{slug}.pospay.systems/leave/period` | check branch / leavePeriod | 10 | `src/app/c/[slug]/leave/period/page.tsx` |
| menu | الموارد البشرية / طلبات الإجازات | Leave Requests | `{slug}.pospay.systems/leave/requests` | check branch / leaveRequests | 10 | `src/app/c/[slug]/leave/requests/page.tsx` |
| menu | الموارد البشرية / جدول الورديات | Shift Roster | `{slug}.pospay.systems/attendance/roster` | check branch / ['personalRoster', 'management'] | 10 | `src/app/c/[slug]/attendance/roster/page.tsx` |
| menu | الموارد البشرية / نتائج الحضور | Attendance Results | `{slug}.pospay.systems/attendance/results` | check branch / ['personalRoster', 'management'] | 9 | `src/app/c/[slug]/attendance/results/page.tsx` |
| menu | الموارد البشرية / إعدادات الحضور | Attendance Settings | `{slug}.pospay.systems/attendance/settings` | check branch / settings | 9 | `src/app/c/[slug]/attendance/settings/page.tsx` |
| menu | الموارد البشرية / رمز الحضور | Attendance QR | `{slug}.pospay.systems/attendance/display` | check branch / displayAttendanceQr | 9 | `src/app/c/(presentation)/[slug]/attendance/display/page.tsx` |
| menu | الموارد البشرية / تصحيح المدير | Attendance Correction | `{slug}.pospay.systems/attendance/manager-correction` | check branch / manageEmployees | 9 | `src/app/c/[slug]/attendance/manager-correction/page.tsx` |
| menu | الموارد البشرية / تصحيحات سابقة | Past Corrections | `{slug}.pospay.systems/attendance/past-corrections` | check branch / past | 9 | `src/app/c/[slug]/attendance/past-corrections/page.tsx` |
| menu | الموارد البشرية / ملف الموظف | Staff File | `{slug}.pospay.systems/hr/staff-documents` | company / manageStaffDocuments | 3 | `src/app/c/[slug]/hr/staff-documents/page.tsx` |
| menu | الموارد البشرية / الموظفون | Employees | `{slug}.pospay.systems/hr/employees` | company / manageEmployees | 3 | `src/app/c/[slug]/hr/employees/page.tsx` |
| menu | الموارد البشرية / مكونات الراتب | Salary Components | `{slug}.pospay.systems/hr/salary-components` | company / manageSalaryComponents | 11 | `src/app/c/[slug]/hr/salary-components/page.tsx` |
| menu | الموارد البشرية / هياكل الرواتب | Salary Structures | `{slug}.pospay.systems/hr/salary-structures` | company / manageSalaryComponents | 11 | `src/app/c/[slug]/hr/salary-structures/page.tsx` |
| menu | الموارد البشرية / قسائم الرواتب | Salary Slips | `{slug}.pospay.systems/hr/salary-slips` | company / viewPayroll | 11 | `src/app/c/[slug]/hr/salary-slips/page.tsx` |
| menu | الموارد البشرية / دورات الرواتب | Payroll Runs | `{slug}.pospay.systems/hr/payroll-runs` | company / processPayroll | 11 | `src/app/c/[slug]/hr/payroll-runs/page.tsx` |
| menu | الموارد البشرية / سلف الموظفين | Employee Advances | `{slug}.pospay.systems/hr/employee-advances` | company / approveAdvances | 11 | `src/app/c/[slug]/hr/employee-advances/page.tsx` |
| menu | المحاسبة / دليل الحسابات | Chart of Accounts | `{slug}.pospay.systems/accounting/chart-of-accounts` | company / manageAccounting | 12 | `src/app/c/[slug]/accounting/chart-of-accounts/page.tsx` |
| menu | المحاسبة / السنوات المالية | Fiscal Years | `{slug}.pospay.systems/accounting/fiscal-years` | company / manageAccounting | 12 | `src/app/c/[slug]/accounting/fiscal-years/page.tsx` |
| menu | المحاسبة / مراكز التكلفة | Cost Centers | `{slug}.pospay.systems/accounting/cost-centers` | company / manageAccounting | 12 | `src/app/c/[slug]/accounting/cost-centers/page.tsx` |
| menu | المحاسبة / قوالب الضريبة | Tax Templates | `{slug}.pospay.systems/accounting/tax-templates` | company / manageAccounting | 12 | `src/app/c/[slug]/accounting/tax-templates/page.tsx` |
| menu | المحاسبة / قيود الدفع | Payment Entries | `{slug}.pospay.systems/accounting/payment-entries` | company / manageAccounting | 12 | `src/app/c/[slug]/accounting/payment-entries/page.tsx` |
| menu | المحاسبة / تسوية المدفوعات | Payment Reconciliation | `{slug}.pospay.systems/accounting/payment-reconciliation` | company / manageAccounting | 12 | `src/app/c/[slug]/accounting/payment-reconciliation/page.tsx` |
| menu | المحاسبة / طلبات الدفع | Payment Requests | `{slug}.pospay.systems/accounting/payment-requests` | company / manageAccounting | 12 | `src/app/c/[slug]/accounting/payment-requests/page.tsx` |
| menu | المحاسبة / المطالبات | Dunning | `{slug}.pospay.systems/accounting/dunning` | company / manageAccounting | 12 | `src/app/c/[slug]/accounting/dunning/page.tsx` |
| menu | المحاسبة / تسويات العمولات | Commission Settlements | `{slug}.pospay.systems/accounting/commission-settlements` | company / manageAccounting | 8 | `src/app/c/[slug]/accounting/commission-settlements/page.tsx` |
| menu | المحاسبة / قيد اليومية | Journal Entry | `{slug}.pospay.systems/accounting/journal-entries` | company / manageAccounting | 12 | `src/app/c/[slug]/accounting/journal-entries/page.tsx` |
| menu | المحاسبة / القيود المتكررة | Recurring Entries | `{slug}.pospay.systems/accounting/recurring-entries` | company / manageAccounting | 12 | `src/app/c/[slug]/accounting/recurring-entries/page.tsx` |
| menu | المحاسبة / دفتر الأستاذ العام | General Ledger | `{slug}.pospay.systems/accounting/general-ledger` | company / manageAccounting | 12 | `src/app/c/[slug]/accounting/general-ledger/page.tsx` |
| menu | المحاسبة / الحسابات البنكية | Bank Accounts | `{slug}.pospay.systems/accounting/bank-accounts` | company / manageAccounting | 12 | `src/app/c/[slug]/accounting/bank-accounts/page.tsx` |
| menu | المحاسبة / الميزانيات التقديرية | Budgets | `{slug}.pospay.systems/accounting/budgets` | company / manageAccounting | 12 | `src/app/c/[slug]/accounting/budgets/page.tsx` |
| menu | المحاسبة / ميزان المراجعة | Trial Balance | `{slug}.pospay.systems/accounting/reports/trial-balance` | company / manageAccounting | 12 | `src/app/c/[slug]/accounting/reports/trial-balance/page.tsx` |
| menu | المحاسبة / الأرباح والخسائر | Profit & Loss | `{slug}.pospay.systems/accounting/reports/profit-and-loss` | company / manageAccounting | 12 | `src/app/c/[slug]/accounting/reports/profit-and-loss/page.tsx` |
| menu | المحاسبة / الميزانية العمومية | Balance Sheet | `{slug}.pospay.systems/accounting/reports/balance-sheet` | company / manageAccounting | 12 | `src/app/c/[slug]/accounting/reports/balance-sheet/page.tsx` |
| menu | المحاسبة / الذمم المدينة | Accounts Receivable | `{slug}.pospay.systems/accounting/reports/accounts-receivable` | company / manageAccounting | 12 | `src/app/c/[slug]/accounting/reports/accounts-receivable/page.tsx` |
| menu | المحاسبة / الذمم الدائنة | Accounts Payable | `{slug}.pospay.systems/accounting/reports/accounts-payable` | company / manageAccounting | 12 | `src/app/c/[slug]/accounting/reports/accounts-payable/page.tsx` |
| menu | المحاسبة / التدفق النقدي | Cash Flow | `{slug}.pospay.systems/accounting/reports/cash-flow` | company / manageAccounting | 12 | `src/app/c/[slug]/accounting/reports/cash-flow/page.tsx` |
| menu | المحاسبة / دفتر الأستاذ العام | General Ledger | `{slug}.pospay.systems/accounting/reports/general-ledger` | company / manageAccounting | 12 | `src/app/c/[slug]/accounting/reports/general-ledger/page.tsx` |
| menu | المحاسبة / دفتر اليومية | Day Book | `{slug}.pospay.systems/accounting/reports/day-book` | company / manageAccounting | 12 | `src/app/c/[slug]/accounting/reports/day-book/page.tsx` |
| menu | المحاسبة / تقرير المصروفات | Expense Report | `{slug}.pospay.systems/accounting/reports/expense-report` | company / viewReports | 12 | `src/app/c/[slug]/accounting/reports/expense-report/page.tsx` |
| menu | المحاسبة / ملخص المبيعات | Sales Summary | `{slug}.pospay.systems/accounting/reports/sales-summary` | check branch / viewReports | 12 | `src/app/c/[slug]/accounting/reports/sales-summary/page.tsx` |
| menu | المحاسبة / المبيعات حسب الصنف | Sales by Item | `{slug}.pospay.systems/accounting/reports/sales-by-item` | check branch / viewReports | 12 | `src/app/c/[slug]/accounting/reports/sales-by-item/page.tsx` |
| menu | المحاسبة / المبيعات حسب العميل | Sales by Customer | `{slug}.pospay.systems/accounting/reports/sales-by-customer` | check branch / viewReports | 12 | `src/app/c/[slug]/accounting/reports/sales-by-customer/page.tsx` |
| menu | المحاسبة / المبيعات حسب الموظف | Sales by Staff | `{slug}.pospay.systems/accounting/reports/sales-by-staff` | check branch / viewReports | 12 | `src/app/c/[slug]/accounting/reports/sales-by-staff/page.tsx` |
| menu | المحاسبة / المبيعات اليومية | Daily Sales | `{slug}.pospay.systems/accounting/reports/daily-sales` | check branch / viewReports | 12 | `src/app/c/[slug]/accounting/reports/daily-sales/page.tsx` |
| menu | المحاسبة / تحصيل المدفوعات | Payment Collection | `{slug}.pospay.systems/accounting/reports/payment-collection` | check branch / viewReports | 12 | `src/app/c/[slug]/accounting/reports/payment-collection/page.tsx` |
| menu | المحاسبة / تقرير الضريبة | Tax Report | `{slug}.pospay.systems/accounting/reports/tax-report` | check branch / viewReports | 12 | `src/app/c/[slug]/accounting/reports/tax-report/page.tsx` |
| menu | المحاسبة / رصيد المخزون | Stock Balance | `{slug}.pospay.systems/accounting/reports/stock-balance` | check branch / viewReports | 12 | `src/app/c/[slug]/accounting/reports/stock-balance/page.tsx` |
| menu | المحاسبة / حركة المخزون | Stock Movement | `{slug}.pospay.systems/accounting/reports/stock-movement` | check branch / viewReports | 12 | `src/app/c/[slug]/accounting/reports/stock-movement/page.tsx` |
| menu | المحاسبة / ملخص المشتريات | Purchase Summary | `{slug}.pospay.systems/accounting/reports/purchase-summary` | check branch / viewReports | 12 | `src/app/c/[slug]/accounting/reports/purchase-summary/page.tsx` |
| menu | المحاسبة / المشتريات حسب المورد | Purchase by Supplier | `{slug}.pospay.systems/accounting/reports/purchase-by-supplier` | check branch / viewReports | 12 | `src/app/c/[slug]/accounting/reports/purchase-by-supplier/page.tsx` |
| menu | المحاسبة / ربحية الأصناف | Item Profitability | `{slug}.pospay.systems/accounting/reports/item-profitability` | check branch / viewReports | 12 | `src/app/c/[slug]/accounting/reports/item-profitability/page.tsx` |
| menu | المحاسبة / تقرير الفاقد | Shrinkage Report | `{slug}.pospay.systems/accounting/reports/shrinkage-report` | check branch / viewReports | 12 | `src/app/c/[slug]/accounting/reports/shrinkage-report/page.tsx` |
| menu | المحاسبة / تحليل هامش الربح | Margin Analysis | `{slug}.pospay.systems/accounting/reports/margin-analysis` | check branch / viewReports | 12 | `src/app/c/[slug]/accounting/reports/margin-analysis/page.tsx` |
| menu | المحاسبة / التقارير المحفوظة | Saved Reports | `{slug}.pospay.systems/accounting/reports/saved` | check branch / viewReports | 12 | `src/app/c/[slug]/accounting/reports/saved/page.tsx` |
| menu | المحاسبة / إقفال الفترة | Period Closing | `{slug}.pospay.systems/accounting/period-closing` | company / manageAccounting | 12 | `src/app/c/[slug]/accounting/period-closing/page.tsx` |
| menu | المحاسبة / الأرصدة الافتتاحية | Opening Balances | `{slug}.pospay.systems/accounting/opening-balances` | company / manageAccounting | 12 | `src/app/c/[slug]/accounting/opening-balances/page.tsx` |
| menu | المحاسبة / طرق الدفع | Modes of Payment | `{slug}.pospay.systems/accounting/modes-of-payment` | company / manageAccounting | 12 | `src/app/c/[slug]/accounting/modes-of-payment/page.tsx` |
| menu | المحاسبة / شروط الدفع | Payment Terms | `{slug}.pospay.systems/accounting/payment-terms` | company / manageAccounting | 12 | `src/app/c/[slug]/accounting/payment-terms/page.tsx` |
| menu | المحاسبة / أنواع المطالبات | Dunning Types | `{slug}.pospay.systems/accounting/dunning-types` | company / manageAccounting | 12 | `src/app/c/[slug]/accounting/dunning-types/page.tsx` |
| menu | المحاسبة / إعدادات المحاسبة | Accounting Settings | `{slug}.pospay.systems/accounting/settings` | company / manageAccounting | 12 | `src/app/c/[slug]/accounting/settings/page.tsx` |
| menu | التقارير / ميزان المراجعة | Trial Balance | `{slug}.pospay.systems/accounting/reports/trial-balance` | company / manageAccounting | 12 | `src/app/c/[slug]/accounting/reports/trial-balance/page.tsx` |
| menu | التقارير / الأرباح والخسائر | Profit & Loss | `{slug}.pospay.systems/accounting/reports/profit-and-loss` | company / manageAccounting | 12 | `src/app/c/[slug]/accounting/reports/profit-and-loss/page.tsx` |
| menu | التقارير / الميزانية العمومية | Balance Sheet | `{slug}.pospay.systems/accounting/reports/balance-sheet` | company / manageAccounting | 12 | `src/app/c/[slug]/accounting/reports/balance-sheet/page.tsx` |
| menu | التقارير / التدفق النقدي | Cash Flow | `{slug}.pospay.systems/accounting/reports/cash-flow` | company / manageAccounting | 12 | `src/app/c/[slug]/accounting/reports/cash-flow/page.tsx` |
| menu | التقارير / دفتر الأستاذ العام | General Ledger | `{slug}.pospay.systems/accounting/reports/general-ledger` | company / manageAccounting | 12 | `src/app/c/[slug]/accounting/reports/general-ledger/page.tsx` |
| menu | التقارير / دفتر اليومية | Day Book | `{slug}.pospay.systems/accounting/reports/day-book` | company / manageAccounting | 12 | `src/app/c/[slug]/accounting/reports/day-book/page.tsx` |
| menu | التقارير / تقرير المصروفات | Expense Report | `{slug}.pospay.systems/accounting/reports/expense-report` | company / viewReports | 12 | `src/app/c/[slug]/accounting/reports/expense-report/page.tsx` |
| menu | التقارير / الذمم المدينة | Accounts Receivable | `{slug}.pospay.systems/accounting/reports/accounts-receivable` | company / manageAccounting | 12 | `src/app/c/[slug]/accounting/reports/accounts-receivable/page.tsx` |
| menu | التقارير / الذمم الدائنة | Accounts Payable | `{slug}.pospay.systems/accounting/reports/accounts-payable` | company / manageAccounting | 12 | `src/app/c/[slug]/accounting/reports/accounts-payable/page.tsx` |
| menu | التقارير / ملخص المبيعات | Sales Summary | `{slug}.pospay.systems/accounting/reports/sales-summary` | check branch / viewReports | 12 | `src/app/c/[slug]/accounting/reports/sales-summary/page.tsx` |
| menu | التقارير / المبيعات حسب الصنف | Sales by Item | `{slug}.pospay.systems/accounting/reports/sales-by-item` | check branch / viewReports | 12 | `src/app/c/[slug]/accounting/reports/sales-by-item/page.tsx` |
| menu | التقارير / المبيعات حسب العميل | Sales by Customer | `{slug}.pospay.systems/accounting/reports/sales-by-customer` | check branch / viewReports | 12 | `src/app/c/[slug]/accounting/reports/sales-by-customer/page.tsx` |
| menu | التقارير / المبيعات حسب الموظف | Sales by Staff | `{slug}.pospay.systems/accounting/reports/sales-by-staff` | check branch / viewReports | 12 | `src/app/c/[slug]/accounting/reports/sales-by-staff/page.tsx` |
| menu | التقارير / المبيعات اليومية | Daily Sales | `{slug}.pospay.systems/accounting/reports/daily-sales` | check branch / viewReports | 12 | `src/app/c/[slug]/accounting/reports/daily-sales/page.tsx` |
| menu | التقارير / تحصيل المدفوعات | Payment Collection | `{slug}.pospay.systems/accounting/reports/payment-collection` | check branch / viewReports | 12 | `src/app/c/[slug]/accounting/reports/payment-collection/page.tsx` |
| menu | التقارير / تقرير الضريبة | Tax Report | `{slug}.pospay.systems/accounting/reports/tax-report` | check branch / viewReports | 12 | `src/app/c/[slug]/accounting/reports/tax-report/page.tsx` |
| menu | التقارير / رصيد المخزون | Stock Balance | `{slug}.pospay.systems/accounting/reports/stock-balance` | check branch / viewReports | 12 | `src/app/c/[slug]/accounting/reports/stock-balance/page.tsx` |
| menu | التقارير / حركة المخزون | Stock Movement | `{slug}.pospay.systems/accounting/reports/stock-movement` | check branch / viewReports | 12 | `src/app/c/[slug]/accounting/reports/stock-movement/page.tsx` |
| menu | التقارير / ملخص المشتريات | Purchase Summary | `{slug}.pospay.systems/accounting/reports/purchase-summary` | check branch / viewReports | 12 | `src/app/c/[slug]/accounting/reports/purchase-summary/page.tsx` |
| menu | التقارير / المشتريات حسب المورد | Purchase by Supplier | `{slug}.pospay.systems/accounting/reports/purchase-by-supplier` | check branch / viewReports | 12 | `src/app/c/[slug]/accounting/reports/purchase-by-supplier/page.tsx` |
| menu | التقارير / ربحية الأصناف | Item Profitability | `{slug}.pospay.systems/accounting/reports/item-profitability` | check branch / viewReports | 12 | `src/app/c/[slug]/accounting/reports/item-profitability/page.tsx` |
| menu | التقارير / تقرير الفاقد | Shrinkage Report | `{slug}.pospay.systems/accounting/reports/shrinkage-report` | check branch / viewReports | 12 | `src/app/c/[slug]/accounting/reports/shrinkage-report/page.tsx` |
| menu | التقارير / تحليل هامش الربح | Margin Analysis | `{slug}.pospay.systems/accounting/reports/margin-analysis` | check branch / viewReports | 12 | `src/app/c/[slug]/accounting/reports/margin-analysis/page.tsx` |
| menu | التقارير / سجل النشاط | Activity Log | `{slug}.pospay.systems/activity-log` | check branch / viewReports | 1 | `src/app/c/[slug]/activity-log/page.tsx` |
| menu | التقارير / التقارير المحفوظة | Saved Reports | `{slug}.pospay.systems/accounting/reports/saved` | check branch / viewReports | 12 | `src/app/c/[slug]/accounting/reports/saved/page.tsx` |
| menu | التقارير / أعمار الذمم الدائنة | Aged Payables | `{slug}.pospay.systems/reports/aged-payables` | check branch / managePurchases | 12 | `src/app/c/[slug]/reports/aged-payables/page.tsx` |
| menu | التقارير / أداء الموردين | Supplier Performance | `{slug}.pospay.systems/reports/supplier-performance` | check branch / managePurchases | 12 | `src/app/c/[slug]/reports/supplier-performance/page.tsx` |
| menu | بوابتي / نظرة عامة | Overview | `{slug}.pospay.systems/my` | check branch / viewOwnPaySlips | 1 | `src/app/c/[slug]/my/page.tsx` |
| menu | بوابتي / قسائم راتبي | My Salary Slips | `{slug}.pospay.systems/my/salary-slips` | check branch / viewOwnPaySlips | 11 | `src/app/c/[slug]/my/salary-slips/page.tsx` |
| menu | بوابتي / سلفي | My Advances | `{slug}.pospay.systems/my/advances` | check branch / requestAdvance | 11 | `src/app/c/[slug]/my/advances/page.tsx` |
| menu | الإعدادات / الموظفون | Staff | `{slug}.pospay.systems/settings/staff` | check branch / manageUsers | 3 | `src/app/c/[slug]/settings/staff/page.tsx` |
| menu | الإعدادات / خطط العمولات | Commission Plans | `{slug}.pospay.systems/settings/commission-plans` | company / manageCommissions | 7 | `src/app/c/[slug]/settings/commission-plans/page.tsx` |
| menu | الإعدادات / استثناءات الخدمات | Service Overrides | `{slug}.pospay.systems/settings/commission-service-overrides` | company / manageCommissions | 7 | `src/app/c/[slug]/settings/commission-service-overrides/page.tsx` |
| menu | الإعدادات / كشوف الصالون | Salon Statements | `{slug}.pospay.systems/settings/salon-statements` | company / manageCommissions | 8 | `src/app/c/[slug]/settings/salon-statements/page.tsx` |
| menu | الإعدادات / الإشعارات | Notifications | `{slug}.pospay.systems/settings/notifications` | company | 1 | `src/app/c/[slug]/settings/notifications/page.tsx` |
| menu | الإعدادات / مدير الملفات | File Manager | `{slug}.pospay.systems/files` | company / manageFiles | 1 | `src/app/c/[slug]/files/page.tsx` |
| menu | الإعدادات / الذكاء الاصطناعي | AI Intelligence | `{slug}.pospay.systems/settings/ai-logs` | company / manageUsers | 1 | `src/app/c/[slug]/settings/ai-logs/page.tsx` |
| menu | الإعدادات / الأنشطة | Activities | `{slug}.pospay.systems/settings/activities` | company / manageTenant | 1 | `src/app/c/[slug]/settings/activities/page.tsx` |
| menu | الإعدادات / الفروع | Branches | `{slug}.pospay.systems/settings/branches` | check branch / manageTenant | 1 | `src/app/c/[slug]/settings/branches/page.tsx` |
| menu | الإعدادات / المستودعات | Warehouses | `{slug}.pospay.systems/settings/warehouses` | check branch | 2 | `src/app/c/[slug]/settings/warehouses/page.tsx` |
| menu | الإعدادات / ملفات نقطة البيع | POS Profiles | `{slug}.pospay.systems/settings/pos-profiles` | check branch | 6 | `src/app/c/[slug]/settings/pos-profiles/page.tsx` |
| menu | الإعدادات / برنامج الولاء | Loyalty Program | `{slug}.pospay.systems/settings/loyalty` | company | 2 | `src/app/c/[slug]/settings/loyalty/page.tsx` |
| menu | الإعدادات / بطاقات الهدايا | Gift Cards | `{slug}.pospay.systems/settings/gift-cards` | company | 6 | `src/app/c/[slug]/settings/gift-cards/page.tsx` |
| menu | الإعدادات / الترويسات | Letter Heads | `{slug}.pospay.systems/settings/letter-heads` | check branch / manageSettings | 1 | `src/app/c/[slug]/settings/letter-heads/page.tsx` |
| menu | الإعدادات / قوالب الطباعة | Print Templates | `{slug}.pospay.systems/settings/print-templates` | check branch / manageSettings | 1 | `src/app/c/[slug]/settings/print-templates/page.tsx` |
| menu | الإعدادات / قوالب الملصقات | Label Templates | `{slug}.pospay.systems/settings/label-templates` | check branch / manageSettings | 1 | `src/app/c/[slug]/settings/label-templates/page.tsx` |
| menu | الإعدادات / صلاحيات الوحدات | Module Access | `{slug}.pospay.systems/settings/module-access` | company / manageSettings | 1 | `src/app/c/[slug]/settings/module-access/page.tsx` |
| menu | الإعدادات / تدقيق النظام | System Audit | `{slug}.pospay.systems/settings/system-audit` | company / manageSettings | 1 | `src/app/c/[slug]/settings/system-audit/page.tsx` |
| detail | لوحة الشركة | Dashboard | `{slug}.pospay.systems/dashboard` | check session and handler | 1 | `src/app/c/[slug]/dashboard/page.tsx` |
| detail | إعدادات النشاط | Settings/Activities | `{slug}.pospay.systems/settings/activities` | check session and handler | 1 | `src/app/c/[slug]/settings/activities/page.tsx` |
| detail | الفروع | Settings/Branches | `{slug}.pospay.systems/settings/branches` | check session and handler | 1 | `src/app/c/[slug]/settings/branches/page.tsx` |
| detail | الصلاحيات | Settings/Role Permissions | `{slug}.pospay.systems/settings/role-permissions` | check session and handler | 1 | `src/app/c/[slug]/settings/role-permissions/page.tsx` |
| detail | الوحدات المتاحة | Settings/Module Access | `{slug}.pospay.systems/settings/module-access` | check session and handler | 1 | `src/app/c/[slug]/settings/module-access/page.tsx` |
| detail | الموظفون ونطاق الفروع | Settings/Staff | `{slug}.pospay.systems/settings/staff` | check session and handler | 3 | `src/app/c/[slug]/settings/staff/page.tsx` |
| detail | الخدمات والأسعار | Items | `{slug}.pospay.systems/items` | check session and handler | 2 | `src/app/c/[slug]/items/page.tsx` |
| detail | فئات الخدمات | Categories | `{slug}.pospay.systems/categories` | check session and handler | 2 | `src/app/c/[slug]/categories/page.tsx` |
| detail | المخازن | Settings/Warehouses | `{slug}.pospay.systems/settings/warehouses` | check session and handler | 2 | `src/app/c/[slug]/settings/warehouses/page.tsx` |
| detail | الزبائن | Customers | `{slug}.pospay.systems/customers` | check session and handler | 2 | `src/app/c/[slug]/customers/page.tsx` |
| detail | الزيارات والحجز والانتظار والعربون والإلغاء وعدم الحضور | Service Appointments | `{slug}.pospay.systems/service-appointments` | check session and handler | 4 | `src/app/c/[slug]/service-appointments/page.tsx` |
| detail | الكاشير وبيع الخدمات | Pos | `{slug}.pospay.systems/pos` | check session and handler | 6 | `src/app/c/[slug]/pos/page.tsx` |
| detail | الملخص اليومي | Pos/Daily Summary | `{slug}.pospay.systems/pos/daily-summary` | check session and handler | 6 | `src/app/c/[slug]/pos/daily-summary/page.tsx` |
| detail | الفواتير والمبيعات | Sales | `{slug}.pospay.systems/sales` | check session and handler | 6 | `src/app/c/[slug]/sales/page.tsx` |
| detail | تفاصيل عملية البيع | Sales/[Id] | `{slug}.pospay.systems/sales/[id]` | check session and handler | 6 | `src/app/c/[slug]/sales/[id]/page.tsx` |
| detail | أوامر البيع | Sales Orders | `{slug}.pospay.systems/sales-orders` | check session and handler | 6 | `src/app/c/[slug]/sales-orders/page.tsx` |
| detail | تفاصيل أمر البيع | Sales Orders/[Id] | `{slug}.pospay.systems/sales-orders/[id]` | check session and handler | 6 | `src/app/c/[slug]/sales-orders/[id]/page.tsx` |
| detail | الحجز بالدفعات للسلع | Layaways | `{slug}.pospay.systems/layaways` | check session and handler | 1 | `src/app/c/[slug]/layaways/page.tsx` |
| detail | تفاصيل حجز بالدفعات | Layaways/[Id] | `{slug}.pospay.systems/layaways/[id]` | check session and handler | 1 | `src/app/c/[slug]/layaways/[id]/page.tsx` |
| detail | إعدادات نقطة البيع | Settings/Pos Profiles | `{slug}.pospay.systems/settings/pos-profiles` | check session and handler | 6 | `src/app/c/[slug]/settings/pos-profiles/page.tsx` |
| detail | برنامج الولاء | Settings/Loyalty | `{slug}.pospay.systems/settings/loyalty` | check session and handler | 2 | `src/app/c/[slug]/settings/loyalty/page.tsx` |
| detail | بطاقات الهدايا | Settings/Gift Cards | `{slug}.pospay.systems/settings/gift-cards` | check session and handler | 6 | `src/app/c/[slug]/settings/gift-cards/page.tsx` |
| detail | خطط العمولات | Settings/Commission Plans | `{slug}.pospay.systems/settings/commission-plans` | check session and handler | 7 | `src/app/c/[slug]/settings/commission-plans/page.tsx` |
| detail | تفاصيل خطة | Settings/Commission Plans/[Id] | `{slug}.pospay.systems/settings/commission-plans/[id]` | check session and handler | 7 | `src/app/c/[slug]/settings/commission-plans/[id]/page.tsx` |
| detail | استثناءات الخدمة | Settings/Commission Service Overrides | `{slug}.pospay.systems/settings/commission-service-overrides` | check session and handler | 7 | `src/app/c/[slug]/settings/commission-service-overrides/page.tsx` |
| detail | كشوف عمولات الصالون | Settings/Salon Statements | `{slug}.pospay.systems/settings/salon-statements` | check session and handler | 8 | `src/app/c/[slug]/settings/salon-statements/page.tsx` |
| detail | تفاصيل الكشف | Settings/Salon Statements/[Id] | `{slug}.pospay.systems/settings/salon-statements/[id]` | check session and handler | 8 | `src/app/c/[slug]/settings/salon-statements/[id]/page.tsx` |
| detail | تسويات العمولات | Accounting/Commission Settlements | `{slug}.pospay.systems/accounting/commission-settlements` | check session and handler | 8 | `src/app/c/[slug]/accounting/commission-settlements/page.tsx` |
| detail | الموارد البشرية | Hr | `{slug}.pospay.systems/hr` | check session and handler | 1 | `src/app/c/[slug]/hr/page.tsx` |
| detail | بيانات الموظفين | Hr/Employees | `{slug}.pospay.systems/hr/employees` | check session and handler | 3 | `src/app/c/[slug]/hr/employees/page.tsx` |
| detail | ملفات الموظفين ومستنداتهم | Hr/Staff Documents | `{slug}.pospay.systems/hr/staff-documents` | check session and handler | 3 | `src/app/c/[slug]/hr/staff-documents/page.tsx` |
| detail | تسجيل الحضور | Attendance | `{slug}.pospay.systems/attendance` | check session and handler | 9 | `src/app/c/[slug]/attendance/page.tsx` |
| detail | عرض رمز الحضور | Attendance/Display | `{slug}.pospay.systems/attendance/display` | check session and handler | 9 | `src/app/c/(presentation)/[slug]/attendance/display/page.tsx` |
| detail | إعدادات الحضور | Attendance/Settings | `{slug}.pospay.systems/attendance/settings` | check session and handler | 9 | `src/app/c/[slug]/attendance/settings/page.tsx` |
| detail | جدول الورديات | Attendance/Roster | `{slug}.pospay.systems/attendance/roster` | check session and handler | 10 | `src/app/c/[slug]/attendance/roster/page.tsx` |
| detail | نتائج الحضور | Attendance/Results | `{slug}.pospay.systems/attendance/results` | check session and handler | 9 | `src/app/c/[slug]/attendance/results/page.tsx` |
| detail | تصحيح المدير | Attendance/Manager Correction | `{slug}.pospay.systems/attendance/manager-correction` | check session and handler | 9 | `src/app/c/[slug]/attendance/manager-correction/page.tsx` |
| detail | التصحيحات السابقة | Attendance/Past Corrections | `{slug}.pospay.systems/attendance/past-corrections` | check session and handler | 9 | `src/app/c/[slug]/attendance/past-corrections/page.tsx` |
| detail | إجازاتي | Leave | `{slug}.pospay.systems/leave` | check session and handler | 10 | `src/app/c/[slug]/leave/page.tsx` |
| detail | الأرصدة | Leave/Allowances | `{slug}.pospay.systems/leave/allowances` | check session and handler | 10 | `src/app/c/[slug]/leave/allowances/page.tsx` |
| detail | طلبات الإجازة | Leave/Requests | `{slug}.pospay.systems/leave/requests` | check session and handler | 10 | `src/app/c/[slug]/leave/requests/page.tsx` |
| detail | الساعات الإضافية | Leave/Overtime | `{slug}.pospay.systems/leave/overtime` | check session and handler | 10 | `src/app/c/[slug]/leave/overtime/page.tsx` |
| detail | مراجعة الفترة | Leave/Period | `{slug}.pospay.systems/leave/period` | check session and handler | 10 | `src/app/c/[slug]/leave/period/page.tsx` |
| detail | مكونات الراتب | Hr/Salary Components | `{slug}.pospay.systems/hr/salary-components` | check session and handler | 11 | `src/app/c/[slug]/hr/salary-components/page.tsx` |
| detail | هياكل الرواتب | Hr/Salary Structures | `{slug}.pospay.systems/hr/salary-structures` | check session and handler | 11 | `src/app/c/[slug]/hr/salary-structures/page.tsx` |
| detail | دورات الرواتب | Hr/Payroll Runs | `{slug}.pospay.systems/hr/payroll-runs` | check session and handler | 11 | `src/app/c/[slug]/hr/payroll-runs/page.tsx` |
| detail | تفاصيل الدورة | Hr/Payroll Runs/[Id] | `{slug}.pospay.systems/hr/payroll-runs/[id]` | check session and handler | 11 | `src/app/c/[slug]/hr/payroll-runs/[id]/page.tsx` |
| detail | قسائم الرواتب | Hr/Salary Slips | `{slug}.pospay.systems/hr/salary-slips` | check session and handler | 11 | `src/app/c/[slug]/hr/salary-slips/page.tsx` |
| detail | تفاصيل قسيمة | Hr/Salary Slips/[Id] | `{slug}.pospay.systems/hr/salary-slips/[id]` | check session and handler | 11 | `src/app/c/[slug]/hr/salary-slips/[id]/page.tsx` |
| detail | السلف | Hr/Employee Advances | `{slug}.pospay.systems/hr/employee-advances` | check session and handler | 11 | `src/app/c/[slug]/hr/employee-advances/page.tsx` |
| detail | سلفة جديدة | Hr/Employee Advances/New | `{slug}.pospay.systems/hr/employee-advances/new` | check session and handler | 11 | `src/app/c/[slug]/hr/employee-advances/new/page.tsx` |
| detail | تفاصيل السلفة | Hr/Employee Advances/[Id] | `{slug}.pospay.systems/hr/employee-advances/[id]` | check session and handler | 11 | `src/app/c/[slug]/hr/employee-advances/[id]/page.tsx` |
| detail | بوابتي | My | `{slug}.pospay.systems/my` | check session and handler | 1 | `src/app/c/[slug]/my/page.tsx` |
| detail | قسائمي | My/Salary Slips | `{slug}.pospay.systems/my/salary-slips` | check session and handler | 11 | `src/app/c/[slug]/my/salary-slips/page.tsx` |
| detail | تفاصيل قسيمتي | My/Salary Slips/[Id] | `{slug}.pospay.systems/my/salary-slips/[id]` | check session and handler | 11 | `src/app/c/[slug]/my/salary-slips/[id]/page.tsx` |
| detail | سلفي | My/Advances | `{slug}.pospay.systems/my/advances` | check session and handler | 11 | `src/app/c/[slug]/my/advances/page.tsx` |
| detail | إعدادات المحاسبة | Accounting/Settings | `{slug}.pospay.systems/accounting/settings` | check session and handler | 12 | `src/app/c/[slug]/accounting/settings/page.tsx` |
| detail | الأستاذ العام | Accounting/Reports/General Ledger | `{slug}.pospay.systems/accounting/reports/general-ledger` | check session and handler | 12 | `src/app/c/[slug]/accounting/reports/general-ledger/page.tsx` |
| detail | مبيعات الموظفين | Accounting/Reports/Sales By Staff | `{slug}.pospay.systems/accounting/reports/sales-by-staff` | check session and handler | 12 | `src/app/c/[slug]/accounting/reports/sales-by-staff/page.tsx` |
| detail | المبيعات اليومية | Accounting/Reports/Daily Sales | `{slug}.pospay.systems/accounting/reports/daily-sales` | check session and handler | 12 | `src/app/c/[slug]/accounting/reports/daily-sales/page.tsx` |
| detail | مبيعات العملاء | Accounting/Reports/Sales By Customer | `{slug}.pospay.systems/accounting/reports/sales-by-customer` | check session and handler | 12 | `src/app/c/[slug]/accounting/reports/sales-by-customer/page.tsx` |
| detail | تفاصيل المبيعات حسب الصنف | Accounting/Reports/Sales By Item | `{slug}.pospay.systems/accounting/reports/sales-by-item` | check session and handler | 12 | `src/app/c/[slug]/accounting/reports/sales-by-item/page.tsx` |
| detail | الذمم المدينة | Accounting/Reports/Accounts Receivable | `{slug}.pospay.systems/accounting/reports/accounts-receivable` | check session and handler | 12 | `src/app/c/[slug]/accounting/reports/accounts-receivable/page.tsx` |
| detail | التحصيل | Accounting/Reports/Payment Collection | `{slug}.pospay.systems/accounting/reports/payment-collection` | check session and handler | 12 | `src/app/c/[slug]/accounting/reports/payment-collection/page.tsx` |
| detail | بطاقات الطباعة | Settings/Print Templates | `{slug}.pospay.systems/settings/print-templates` | check session and handler | 1 | `src/app/c/[slug]/settings/print-templates/page.tsx` |
| detail | الإشعارات | Settings/Notifications | `{slug}.pospay.systems/settings/notifications` | check session and handler | 1 | `src/app/c/[slug]/settings/notifications/page.tsx` |
| detail | إعدادات الشركة | Settings | `{slug}.pospay.systems/settings` | check session and handler | 1 | `src/app/c/[slug]/settings/page.tsx` |
| detail | /salon | Salon | `www.pospay.systems/salon` | check session and handler | 1 | `src/app/(landing)/salon/page.tsx` |
| detail | /en/salon | En/Salon | `www.pospay.systems/en/salon` | check session and handler | 1 | `src/app/(landing)/en/salon/page.tsx` |
| detail | /login | Login | `app.pospay.systems/login` | check session and handler | 1 | `src/app/(auth)/login/page.tsx` |
| detail | /register | Register | `app.pospay.systems/register` | check session and handler | 1 | `src/app/(auth)/register/page.tsx` |
| detail | /forgot-password | Forgot Password | `app.pospay.systems/forgot-password` | check session and handler | 1 | `src/app/(auth)/forgot-password/page.tsx` |
