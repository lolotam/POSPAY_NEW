# Station 2.7 — the call-site inventory

Refreshed against the implementation base with the installed TypeScript parser.

Regenerate it with `node scripts/inventory-call-sites.js docs/pospay/STATION_2_7_CALL_SITES.md`.

## The counts

| Expression | Occurrences |
|---|---:|
| `Intl.DateTimeFormat` | 9 |
| `Intl.NumberFormat` | 7 |
| `Intl.RelativeTimeFormat` | 2 |
| `displayMoney` | 659 |
| `fCurrency` | 7 |
| `fDate` | 18 |
| `fDateTime` | 10 |
| `formatDate` | 129 |
| `formatDateTime` | 44 |
| `formatDistance` | 1 |
| `formatDistanceToNow` | 3 |
| `formatImportMoney` | 7 |
| `formatMoney` | 44 |
| `formatMoneyPlain` | 23 |
| `formatRelativeTime` | 31 |
| `formatTime` | 19 |
| `moneyText` | 448 |
| `toFixed` | 223 |
| `toLocaleDateString` | 161 |
| `toLocaleString` | 182 |
| `toLocaleTimeString` | 34 |
| `useDateFormat` | 9 |

| **Total** | **2070** |

## The register

| File | Line | Expression | Consumer | Type | Channel | Disposition |
|---|---:|---|---|---|---|---|
| `app/(dashboard)/activity-log/page.tsx` | 293 | `formatDateTime` | ActivityLogPage | date-time | screen | planned: 2.7 adoption |
| `app/(dashboard)/activity-log/page.tsx` | 294 | `formatRelativeTime` | ActivityLogPage | relative | screen | planned: 2.7 adoption |
| `app/(dashboard)/appointments/[id]/page.tsx` | 760 | `toLocaleDateString` | AppointmentDetailPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/appointments/[id]/page.tsx` | 785 | `toLocaleDateString` | AppointmentDetailPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/appointments/[id]/page.tsx` | 990 | `toLocaleDateString` | AppointmentDetailPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/appointments/page.tsx` | 233 | `Intl.DateTimeFormat` | AppointmentsPage | date-time | screen | planned: 2.7 adoption |
| `app/(dashboard)/appointments/page.tsx` | 465 | `toLocaleDateString` | AppointmentsPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/customers/page.tsx` | 403 | `displayMoney` | CustomersPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/customers/page.tsx` | 466 | `displayMoney` | CustomersPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/customers/page.tsx` | 468 | `toLocaleDateString` | CustomersPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/customers/page.tsx` | 509 | `displayMoney` | CustomersPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/customers/page.tsx` | 511 | `toLocaleDateString` | CustomersPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/customers/page.tsx` | 549 | `displayMoney` | CustomersPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/customers/page.tsx` | 551 | `toLocaleDateString` | CustomersPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/dashboard/page.tsx` | 333 | `displayMoney` | DashboardPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/dashboard/page.tsx` | 346 | `displayMoney` | DashboardPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/dashboard/page.tsx` | 359 | `toLocaleString` | DashboardPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/dashboard/page.tsx` | 601 | `toLocaleDateString` | DashboardPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/dashboard/page.tsx` | 602 | `toLocaleTimeString` | DashboardPage | time | screen | planned: 2.7 adoption |
| `app/(dashboard)/dashboard/page.tsx` | 606 | `displayMoney` | DashboardPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/dashboard/page.tsx` | 650 | `toLocaleDateString` | DashboardPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/dashboard/page.tsx` | 654 | `displayMoney` | DashboardPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/employee-advances/page.tsx` | 438 | `displayMoney` | EmployeeAdvancesPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/employee-advances/page.tsx` | 441 | `displayMoney` | EmployeeAdvancesPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/employee-advances/page.tsx` | 444 | `toLocaleDateString` | EmployeeAdvancesPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/employee-advances/page.tsx` | 554 | `moneyText` | EmployeeAdvancesPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/employee-advances/page.tsx` | 628 | `displayMoney` | EmployeeAdvancesPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/employee-advances/page.tsx` | 634 | `displayMoney` | EmployeeAdvancesPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/employee-advances/page.tsx` | 698 | `displayMoney` | EmployeeAdvancesPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/employee-advances/page.tsx` | 704 | `displayMoney` | EmployeeAdvancesPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/employee-advances/page.tsx` | 722 | `displayMoney` | EmployeeAdvancesPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/employee-advances/page.tsx` | 728 | `displayMoney` | EmployeeAdvancesPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/employee-advances/page.tsx` | 753 | `toLocaleDateString` | EmployeeAdvancesPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/employee-advances/page.tsx` | 753 | `toLocaleTimeString` | EmployeeAdvancesPage | time | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/employee-advances/page.tsx` | 760 | `toLocaleDateString` | EmployeeAdvancesPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/employee-advances/page.tsx` | 760 | `toLocaleTimeString` | EmployeeAdvancesPage | time | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/employee-advances/page.tsx` | 768 | `toLocaleDateString` | EmployeeAdvancesPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/employee-advances/page.tsx` | 768 | `toLocaleTimeString` | EmployeeAdvancesPage | time | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/employee-advances/page.tsx` | 776 | `toLocaleDateString` | EmployeeAdvancesPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/employee-advances/page.tsx` | 776 | `toLocaleTimeString` | EmployeeAdvancesPage | time | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/employees/page.tsx` | 314 | `displayMoney` | EmployeeProfilesPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/employees/page.tsx` | 435 | `toLocaleDateString` | EmployeeProfilesPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/employees/page.tsx` | 440 | `displayMoney` | EmployeeProfilesPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/payroll-runs/page.tsx` | 178 | `toLocaleDateString` | PayrollRunsPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/payroll-runs/page.tsx` | 486 | `displayMoney` | PayrollRunsPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/payroll-runs/page.tsx` | 489 | `displayMoney` | PayrollRunsPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/payroll-runs/page.tsx` | 492 | `toLocaleDateString` | PayrollRunsPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/payroll-runs/page.tsx` | 717 | `displayMoney` | PayrollRunsPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/payroll-runs/page.tsx` | 723 | `displayMoney` | PayrollRunsPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/payroll-runs/page.tsx` | 729 | `displayMoney` | PayrollRunsPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/payroll-runs/page.tsx` | 758 | `toLocaleDateString` | PayrollRunsPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/payroll-runs/page.tsx` | 820 | `displayMoney` | PayrollRunsPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/payroll-runs/page.tsx` | 823 | `displayMoney` | PayrollRunsPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/salary-slips/page.tsx` | 181 | `toLocaleDateString` | SalarySlipsPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/salary-slips/page.tsx` | 438 | `toLocaleDateString` | SalarySlipsPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/salary-slips/page.tsx` | 438 | `toLocaleDateString` | SalarySlipsPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/salary-slips/page.tsx` | 452 | `displayMoney` | SalarySlipsPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/salary-slips/page.tsx` | 455 | `displayMoney` | SalarySlipsPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/salary-slips/page.tsx` | 458 | `displayMoney` | SalarySlipsPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/salary-slips/page.tsx` | 651 | `toLocaleDateString` | SalarySlipsPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/salary-slips/page.tsx` | 651 | `toLocaleDateString` | SalarySlipsPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/salary-slips/page.tsx` | 678 | `displayMoney` | SalarySlipsPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/salary-slips/page.tsx` | 683 | `displayMoney` | SalarySlipsPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/salary-slips/page.tsx` | 689 | `displayMoney` | SalarySlipsPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/salary-slips/page.tsx` | 694 | `displayMoney` | SalarySlipsPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/salary-slips/page.tsx` | 698 | `displayMoney` | SalarySlipsPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/salary-slips/page.tsx` | 702 | `displayMoney` | SalarySlipsPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/salary-slips/page.tsx` | 719 | `displayMoney` | SalarySlipsPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/hr/salary-slips/page.tsx` | 735 | `displayMoney` | SalarySlipsPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/insurance-companies/page.tsx` | 256 | `toLocaleString` | InsuranceCompaniesPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/insurance-estimates/[id]/page.tsx` | 1875 | `toFixed` | InsuranceEstimateDetailPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/insurance-estimates/[id]/page.tsx` | 1901 | `toLocaleString` | InsuranceEstimateDetailPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/insurance-estimates/[id]/page.tsx` | 2089 | `toLocaleString` | InsuranceEstimateDetailPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/insurance-estimates/[id]/page.tsx` | 2110 | `toLocaleString` | InsuranceEstimateDetailPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/insurance-estimates/[id]/page.tsx` | 2350 | `toFixed` | InsuranceEstimateDetailPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/insurance-estimates/[id]/page.tsx` | 2353 | `toFixed` | InsuranceEstimateDetailPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/insurance-estimates/[id]/page.tsx` | 2364 | `toFixed` | InsuranceEstimateDetailPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/insurance-estimates/[id]/page.tsx` | 2374 | `moneyText` | InsuranceEstimateDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/insurance-estimates/[id]/page.tsx` | 2377 | `moneyText` | InsuranceEstimateDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/insurance-estimates/[id]/page.tsx` | 2388 | `displayMoney` | InsuranceEstimateDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/insurance-estimates/[id]/page.tsx` | 2392 | `toLocaleString` | InsuranceEstimateDetailPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/insurance-estimates/[id]/page.tsx` | 2470 | `moneyText` | InsuranceEstimateDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/insurance-estimates/[id]/page.tsx` | 2470 | `moneyText` | InsuranceEstimateDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/insurance-estimates/[id]/page.tsx` | 2471 | `moneyText` | InsuranceEstimateDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/insurance-estimates/[id]/page.tsx` | 2487 | `toLocaleString` | InsuranceEstimateDetailPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/insurance-estimates/[id]/page.tsx` | 2695 | `toFixed` | InsuranceEstimateDetailPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/insurance-estimates/[id]/page.tsx` | 2698 | `toFixed` | InsuranceEstimateDetailPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/insurance-estimates/[id]/page.tsx` | 2709 | `toFixed` | InsuranceEstimateDetailPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/insurance-estimates/[id]/page.tsx` | 2719 | `moneyText` | InsuranceEstimateDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/insurance-estimates/[id]/page.tsx` | 2722 | `moneyText` | InsuranceEstimateDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/insurance-estimates/[id]/page.tsx` | 2733 | `displayMoney` | InsuranceEstimateDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/insurance-estimates/[id]/page.tsx` | 2737 | `toLocaleString` | InsuranceEstimateDetailPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/insurance-estimates/[id]/page.tsx` | 2812 | `moneyText` | InsuranceEstimateDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/insurance-estimates/[id]/page.tsx` | 2818 | `moneyText` | InsuranceEstimateDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/insurance-estimates/[id]/page.tsx` | 2819 | `moneyText` | InsuranceEstimateDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/insurance-estimates/[id]/page.tsx` | 2836 | `toLocaleString` | InsuranceEstimateDetailPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/insurance-estimates/[id]/page.tsx` | 3005 | `toLocaleDateString` | InsuranceEstimateDetailPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/insurance-estimates/[id]/page.tsx` | 3011 | `toLocaleString` | InsuranceEstimateDetailPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/insurance-estimates/[id]/page.tsx` | 3025 | `toLocaleString` | InsuranceEstimateDetailPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/insurance-estimates/[id]/page.tsx` | 3029 | `toLocaleString` | InsuranceEstimateDetailPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/insurance-estimates/[id]/page.tsx` | 3034 | `toLocaleString` | InsuranceEstimateDetailPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/insurance-estimates/[id]/page.tsx` | 3043 | `toLocaleString` | InsuranceEstimateDetailPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/insurance-estimates/[id]/page.tsx` | 3212 | `toLocaleDateString` | InsuranceEstimateDetailPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/insurance-estimates/page.tsx` | 303 | `toLocaleString` | InsuranceEstimatesPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/insurance-estimates/page.tsx` | 308 | `toLocaleString` | InsuranceEstimatesPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/items/page.tsx` | 453 | `displayMoney` | ItemsPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/items/page.tsx` | 454 | `displayMoney` | ItemsPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/items/page.tsx` | 462 | `toFixed` | ItemsPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/items/page.tsx` | 476 | `toFixed` | ItemsPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/items/page.tsx` | 485 | `toFixed` | ItemsPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/items/page.tsx` | 566 | `toFixed` | ItemsPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/items/page.tsx` | 570 | `toFixed` | ItemsPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/items/page.tsx` | 575 | `toFixed` | ItemsPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/items/page.tsx` | 631 | `toFixed` | ItemsPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/items/page.tsx` | 697 | `toFixed` | ItemsPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/items/page.tsx` | 753 | `toFixed` | ItemsPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/items/page.tsx` | 757 | `toFixed` | ItemsPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/items/page.tsx` | 766 | `toFixed` | ItemsPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/layaways/[id]/page.tsx` | 166 | `displayMoney` | handleAddPayment | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/layaways/[id]/page.tsx` | 193 | `displayMoney` | handleAddPayment | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/layaways/[id]/page.tsx` | 357 | `toLocaleDateString` | formatDate | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/layaways/[id]/page.tsx` | 365 | `toLocaleString` | formatDateTime | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/layaways/[id]/page.tsx` | 422 | `formatDateTime` | LayawayDetailPage | date-time | screen | planned: 2.7 adoption |
| `app/(dashboard)/layaways/[id]/page.tsx` | 432 | `moneyText` | LayawayDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/layaways/[id]/page.tsx` | 497 | `formatDate` | LayawayDetailPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/layaways/[id]/page.tsx` | 530 | `toFixed` | LayawayDetailPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/layaways/[id]/page.tsx` | 533 | `displayMoney` | LayawayDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/layaways/[id]/page.tsx` | 536 | `displayMoney` | LayawayDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/layaways/[id]/page.tsx` | 577 | `formatDateTime` | LayawayDetailPage | date-time | screen | planned: 2.7 adoption |
| `app/(dashboard)/layaways/[id]/page.tsx` | 582 | `displayMoney` | LayawayDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/layaways/[id]/page.tsx` | 607 | `formatDateTime` | LayawayDetailPage | date-time | screen | planned: 2.7 adoption |
| `app/(dashboard)/layaways/[id]/page.tsx` | 626 | `displayMoney` | LayawayDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/layaways/[id]/page.tsx` | 631 | `displayMoney` | LayawayDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/layaways/[id]/page.tsx` | 636 | `displayMoney` | LayawayDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/layaways/[id]/page.tsx` | 640 | `displayMoney` | LayawayDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/layaways/[id]/page.tsx` | 644 | `displayMoney` | LayawayDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/layaways/[id]/page.tsx` | 651 | `displayMoney` | LayawayDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/layaways/[id]/page.tsx` | 683 | `formatDate` | LayawayDetailPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/layaways/[id]/page.tsx` | 707 | `displayMoney` | LayawayDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/layaways/[id]/page.tsx` | 761 | `moneyText` | LayawayDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/layaways/[id]/page.tsx` | 766 | `moneyText` | LayawayDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/layaways/[id]/page.tsx` | 833 | `displayMoney` | LayawayDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/layaways/[id]/page.tsx` | 853 | `displayMoney` | LayawayDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/layaways/[id]/page.tsx` | 859 | `displayMoney` | LayawayDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/layaways/page.tsx` | 81 | `toLocaleDateString` | formatDate | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/layaways/page.tsx` | 89 | `toLocaleString` | formatDateTime | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/layaways/page.tsx` | 211 | `displayMoney` | LayawaysPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/layaways/page.tsx` | 214 | `displayMoney` | LayawaysPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/layaways/page.tsx` | 219 | `displayMoney` | LayawaysPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/layaways/page.tsx` | 241 | `formatDate` | LayawaysPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/layaways/page.tsx` | 250 | `formatDateTime` | LayawaysPage | date-time | screen | planned: 2.7 adoption |
| `app/(dashboard)/pos/page.tsx` | 1264 | `displayMoney` | handleSaleSuccess | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/pos/page.tsx` | 1281 | `displayMoney` | handleSaleSuccess | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/pos/page.tsx` | 1300 | `moneyText` | openPaymentModal | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/pos/page.tsx` | 1711 | `displayMoney` | POSPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/pos/page.tsx` | 1714 | `toFixed` | POSPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/pos/page.tsx` | 1901 | `displayMoney` | POSPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/pos/page.tsx` | 1939 | `displayMoney` | POSPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/pos/page.tsx` | 1943 | `displayMoney` | POSPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/pos/page.tsx` | 1948 | `displayMoney` | POSPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/pos/page.tsx` | 1948 | `displayMoney` | POSPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/pos/page.tsx` | 2039 | `displayMoney` | POSPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/pos/page.tsx` | 2101 | `displayMoney` | POSPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/pos/page.tsx` | 2109 | `moneyText` | POSPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/pos/page.tsx` | 2110 | `moneyText` | POSPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/pos/page.tsx` | 2121 | `moneyText` | POSPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/pos/page.tsx` | 2152 | `moneyText` | POSPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/pos/page.tsx` | 2185 | `moneyText` | POSPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/pos/page.tsx` | 2203 | `moneyText` | POSPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/pos/page.tsx` | 2224 | `displayMoney` | POSPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/pos/page.tsx` | 2247 | `moneyText` | POSPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/pos/page.tsx` | 2256 | `moneyText` | POSPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/pos/page.tsx` | 2263 | `moneyText` | POSPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/pos/page.tsx` | 2288 | `displayMoney` | POSPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/pos/page.tsx` | 2294 | `displayMoney` | POSPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/pos/page.tsx` | 2299 | `displayMoney` | POSPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/pos/page.tsx` | 2314 | `displayMoney` | POSPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/pos/page.tsx` | 2333 | `displayMoney` | POSPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/pos/page.tsx` | 2341 | `displayMoney` | POSPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/pos/page.tsx` | 2396 | `displayMoney` | POSPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/pos/page.tsx` | 2398 | `displayMoney` | POSPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/pos/page.tsx` | 2427 | `displayMoney` | POSPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/pos/page.tsx` | 2471 | `toLocaleString` | POSPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/pos/page.tsx` | 2475 | `displayMoney` | POSPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/pos/page.tsx` | 2707 | `displayMoney` | POSPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/pos/page.tsx` | 2778 | `toLocaleDateString` | POSPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/pos/page.tsx` | 2785 | `displayMoney` | POSPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/purchase-orders/[id]/page.tsx` | 1262 | `formatDate` | PurchaseOrderDetailPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/purchase-orders/[id]/page.tsx` | 1266 | `formatDate` | PurchaseOrderDetailPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/purchase-orders/[id]/page.tsx` | 1577 | `displayMoney` | PurchaseOrderDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/purchase-orders/[id]/page.tsx` | 1581 | `displayMoney` | PurchaseOrderDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/purchase-orders/[id]/page.tsx` | 1639 | `displayMoney` | PurchaseOrderDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/purchase-orders/[id]/page.tsx` | 1644 | `displayMoney` | PurchaseOrderDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/purchase-orders/[id]/page.tsx` | 1698 | `formatDate` | PurchaseOrderDetailPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/purchase-orders/[id]/page.tsx` | 1715 | `toFixed` | PurchaseOrderDetailPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/purchase-orders/[id]/page.tsx` | 1715 | `toFixed` | PurchaseOrderDetailPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/purchase-orders/[id]/page.tsx` | 1717 | `toFixed` | PurchaseOrderDetailPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/purchase-orders/[id]/page.tsx` | 1717 | `toFixed` | PurchaseOrderDetailPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/purchase-orders/[id]/page.tsx` | 1757 | `formatDate` | PurchaseOrderDetailPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/purchase-orders/page.tsx` | 610 | `formatDate` | PurchaseOrdersPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/purchase-orders/page.tsx` | 635 | `displayMoney` | PurchaseOrdersPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/purchases/[id]/page.tsx` | 1331 | `formatDate` | PurchaseDetailPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/purchases/[id]/page.tsx` | 1335 | `formatDate` | PurchaseDetailPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/purchases/[id]/page.tsx` | 1340 | `displayMoney` | PurchaseDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/purchases/[id]/page.tsx` | 1582 | `formatDate` | PurchaseDetailPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/purchases/[id]/page.tsx` | 1666 | `displayMoney` | PurchaseDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/purchases/[id]/page.tsx` | 1670 | `displayMoney` | PurchaseDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/purchases/[id]/page.tsx` | 1727 | `displayMoney` | PurchaseDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/purchases/[id]/page.tsx` | 1732 | `displayMoney` | PurchaseDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/purchases/[id]/page.tsx` | 1737 | `displayMoney` | PurchaseDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/purchases/[id]/page.tsx` | 1742 | `displayMoney` | PurchaseDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/purchases/[id]/page.tsx` | 1777 | `formatDateTime` | PurchaseDetailPage | date-time | screen | planned: 2.7 adoption |
| `app/(dashboard)/purchases/[id]/page.tsx` | 1782 | `displayMoney` | PurchaseDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/purchases/[id]/page.tsx` | 1788 | `formatDate` | PurchaseDetailPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/purchases/[id]/page.tsx` | 1803 | `displayMoney` | PurchaseDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/purchases/[id]/page.tsx` | 1806 | `displayMoney` | PurchaseDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/purchases/[id]/page.tsx` | 1815 | `formatDate` | PurchaseDetailPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/purchases/[id]/page.tsx` | 1824 | `displayMoney` | PurchaseDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/purchases/page.tsx` | 509 | `formatDate` | PurchasesPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/purchases/page.tsx` | 527 | `displayMoney` | PurchasesPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/purchases/page.tsx` | 532 | `displayMoney` | PurchasesPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales-orders/[id]/page.tsx` | 1031 | `formatDate` | SalesOrderDetailPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales-orders/[id]/page.tsx` | 1152 | `displayMoney` | SalesOrderDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales-orders/[id]/page.tsx` | 1156 | `displayMoney` | SalesOrderDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales-orders/[id]/page.tsx` | 1195 | `displayMoney` | SalesOrderDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales-orders/[id]/page.tsx` | 1224 | `formatDate` | SalesOrderDetailPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales-orders/[id]/page.tsx` | 1232 | `displayMoney` | SalesOrderDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales-orders/[id]/page.tsx` | 1281 | `formatDate` | SalesOrderDetailPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales-orders/[id]/page.tsx` | 1296 | `formatDate` | SalesOrderDetailPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales-orders/[id]/page.tsx` | 1301 | `formatDate` | SalesOrderDetailPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales-orders/[id]/page.tsx` | 1311 | `formatDate` | SalesOrderDetailPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales-orders/[id]/page.tsx` | 1317 | `displayMoney` | SalesOrderDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales-orders/page.tsx` | 462 | `formatDate` | SalesOrdersPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales-orders/page.tsx` | 487 | `displayMoney` | SalesOrdersPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/[id]/page.tsx` | 391 | `moneyText` | handleCreate | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/[id]/page.tsx` | 392 | `moneyText` | handleCreate | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/[id]/page.tsx` | 393 | `moneyText` | handleCreate | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/[id]/page.tsx` | 394 | `moneyText` | handleCreate | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/[id]/page.tsx` | 727 | `displayMoney` | SalesInvoiceDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/[id]/page.tsx` | 762 | `displayMoney` | SalesInvoiceDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/[id]/page.tsx` | 767 | `displayMoney` | SalesInvoiceDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/[id]/page.tsx` | 773 | `displayMoney` | SalesInvoiceDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/[id]/page.tsx` | 778 | `displayMoney` | SalesInvoiceDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/[id]/page.tsx` | 842 | `displayMoney` | SalesInvoiceDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/[id]/page.tsx` | 915 | `moneyText` | SalesInvoiceDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/[id]/page.tsx` | 938 | `moneyText` | getPaymentEntryUrl | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/[id]/page.tsx` | 1129 | `toFixed` | SalesInvoiceDetailPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/[id]/page.tsx` | 1137 | `displayMoney` | SalesInvoiceDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/[id]/page.tsx` | 1138 | `displayMoney` | SalesInvoiceDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/[id]/page.tsx` | 1151 | `displayMoney` | SalesInvoiceDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/[id]/page.tsx` | 1156 | `displayMoney` | SalesInvoiceDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/[id]/page.tsx` | 1162 | `displayMoney` | SalesInvoiceDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/[id]/page.tsx` | 1167 | `displayMoney` | SalesInvoiceDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/[id]/page.tsx` | 1171 | `displayMoney` | SalesInvoiceDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/[id]/page.tsx` | 1176 | `displayMoney` | SalesInvoiceDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/[id]/page.tsx` | 1182 | `displayMoney` | SalesInvoiceDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/[id]/page.tsx` | 1191 | `displayMoney` | SalesInvoiceDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/[id]/page.tsx` | 1224 | `formatDate` | SalesInvoiceDetailPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/[id]/page.tsx` | 1229 | `displayMoney` | SalesInvoiceDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/[id]/page.tsx` | 1245 | `formatDate` | SalesInvoiceDetailPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/[id]/page.tsx` | 1248 | `displayMoney` | SalesInvoiceDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/[id]/page.tsx` | 1251 | `displayMoney` | SalesInvoiceDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/[id]/page.tsx` | 1265 | `formatDate` | SalesInvoiceDetailPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/[id]/page.tsx` | 1267 | `displayMoney` | SalesInvoiceDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/[id]/page.tsx` | 1302 | `formatDate` | SalesInvoiceDetailPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/[id]/page.tsx` | 1305 | `displayMoney` | SalesInvoiceDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/[id]/page.tsx` | 1336 | `displayMoney` | SalesInvoiceDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/[id]/page.tsx` | 1351 | `formatDate` | SalesInvoiceDetailPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/[id]/page.tsx` | 1377 | `formatDate` | SalesInvoiceDetailPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/[id]/page.tsx` | 1401 | `displayMoney` | SalesInvoiceDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/[id]/page.tsx` | 1406 | `displayMoney` | SalesInvoiceDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/page.tsx` | 311 | `toLocaleString` | formatDate | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/page.tsx` | 448 | `formatDate` | SalesPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/page.tsx` | 480 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/page.tsx` | 484 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/page.tsx` | 553 | `toFixed` | SalesPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/page.tsx` | 554 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/page.tsx` | 555 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/page.tsx` | 562 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/page.tsx` | 567 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/page.tsx` | 573 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/page.tsx` | 578 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/page.tsx` | 582 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/page.tsx` | 587 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/page.tsx` | 643 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/page.tsx` | 647 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/page.tsx` | 651 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/page.tsx` | 671 | `formatDate` | SalesPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/page.tsx` | 674 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/page.tsx` | 687 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/page.tsx` | 790 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/page.tsx` | 865 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/page.tsx` | 871 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/page.tsx` | 876 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/page.tsx` | 884 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/page.tsx` | 919 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/sales/page.tsx` | 939 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/service-types/page.tsx` | 324 | `toFixed` | ServiceTypesPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/service-types/page.tsx` | 327 | `displayMoney` | ServiceTypesPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/service-types/page.tsx` | 330 | `displayMoney` | ServiceTypesPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/service-types/page.tsx` | 399 | `toFixed` | ServiceTypesPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/service-types/page.tsx` | 402 | `displayMoney` | ServiceTypesPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/service-types/page.tsx` | 405 | `displayMoney` | ServiceTypesPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/settings/files/page.tsx` | 69 | `toFixed` | formatSize | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/settings/files/page.tsx` | 70 | `toFixed` | formatSize | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/settings/files/page.tsx` | 74 | `toLocaleDateString` | formatDate | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/settings/files/page.tsx` | 277 | `formatDate` | FileManagerPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/settings/notifications/page.tsx` | 188 | `toLocaleString` | NotificationsPage | number | sms-email | planned: 2.7 adoption |
| `app/(dashboard)/settings/notifications/page.tsx` | 188 | `toLocaleString` | NotificationsPage | number | sms-email | planned: 2.7 adoption |
| `app/(dashboard)/settings/notifications/page.tsx` | 189 | `toFixed` | NotificationsPage | number | sms-email | planned: 2.7 adoption |
| `app/(dashboard)/settings/notifications/page.tsx` | 200 | `toLocaleString` | NotificationsPage | number | sms-email | planned: 2.7 adoption |
| `app/(dashboard)/settings/notifications/page.tsx` | 200 | `toLocaleString` | NotificationsPage | number | sms-email | planned: 2.7 adoption |
| `app/(dashboard)/settings/notifications/page.tsx` | 201 | `toFixed` | NotificationsPage | number | sms-email | planned: 2.7 adoption |
| `app/(dashboard)/settings/notifications/page.tsx` | 219 | `toLocaleString` | NotificationsPage | number | sms-email | planned: 2.7 adoption |
| `app/(dashboard)/settings/notifications/page.tsx` | 219 | `toLocaleString` | NotificationsPage | number | sms-email | planned: 2.7 adoption |
| `app/(dashboard)/settings/notifications/page.tsx` | 220 | `toFixed` | NotificationsPage | number | sms-email | planned: 2.7 adoption |
| `app/(dashboard)/settings/notifications/page.tsx` | 231 | `toLocaleString` | NotificationsPage | number | sms-email | planned: 2.7 adoption |
| `app/(dashboard)/settings/notifications/page.tsx` | 231 | `toLocaleString` | NotificationsPage | number | sms-email | planned: 2.7 adoption |
| `app/(dashboard)/settings/notifications/page.tsx` | 232 | `toFixed` | NotificationsPage | number | sms-email | planned: 2.7 adoption |
| `app/(dashboard)/settings/notifications/sms-log/page.tsx` | 88 | `toLocaleString` | formatDate | number | sms-email | planned: 2.7 adoption |
| `app/(dashboard)/settings/notifications/sms-log/page.tsx` | 202 | `formatDate` | SmsLogPage | date | sms-email | planned: 2.7 adoption |
| `app/(dashboard)/settings/notifications/sms-log/page.tsx` | 257 | `formatDate` | SmsLogPage | date | sms-email | planned: 2.7 adoption |
| `app/(dashboard)/settings/staff/page.tsx` | 141 | `toLocaleDateString` | formatDate | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/settings/staff/page.tsx` | 150 | `toLocaleString` | formatDateTime | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/settings/staff/page.tsx` | 233 | `formatDate` | StaffPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/settings/staff/page.tsx` | 267 | `formatDateTime` | StaffPage | date-time | screen | planned: 2.7 adoption |
| `app/(dashboard)/settings/warehouses/[id]/stock/page.tsx` | 374 | `toFixed` | WarehouseStockPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/settings/warehouses/[id]/stock/page.tsx` | 381 | `toFixed` | WarehouseStockPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/settings/warehouses/[id]/stock/page.tsx` | 439 | `toFixed` | WarehouseStockPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/settings/warehouses/[id]/stock/page.tsx` | 462 | `toFixed` | WarehouseStockPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/settings/warehouses/[id]/stock/page.tsx` | 463 | `toFixed` | WarehouseStockPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/stock-movements/page.tsx` | 93 | `toLocaleDateString` | formatDate | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/stock-movements/page.tsx` | 264 | `formatDate` | StockMovementsPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/stock-movements/page.tsx` | 281 | `toLocaleString` | StockMovementsPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/stock-transfers/[id]/page.tsx` | 175 | `toLocaleString` | formatDate | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/stock-transfers/[id]/page.tsx` | 214 | `formatDate` | StockTransferDetailPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/stock-transfers/[id]/page.tsx` | 259 | `formatDate` | StockTransferDetailPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/stock-transfers/[id]/page.tsx` | 265 | `formatDate` | StockTransferDetailPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/stock-transfers/[id]/page.tsx` | 271 | `formatDate` | StockTransferDetailPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/stock-transfers/[id]/page.tsx` | 317 | `toFixed` | StockTransferDetailPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/stock-transfers/[id]/page.tsx` | 322 | `toFixed` | StockTransferDetailPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/stock-transfers/[id]/page.tsx` | 457 | `toFixed` | StockTransferDetailPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/stock-transfers/new/page.tsx` | 296 | `toFixed` | NewStockTransferPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/stock-transfers/new/page.tsx` | 324 | `toFixed` | NewStockTransferPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/stock-transfers/page.tsx` | 109 | `toLocaleDateString` | formatDate | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/stock-transfers/page.tsx` | 243 | `formatDate` | StockTransfersPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/suppliers/page.tsx` | 184 | `toLocaleString` | formatDate | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/suppliers/page.tsx` | 322 | `displayMoney` | SuppliersPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/suppliers/page.tsx` | 403 | `displayMoney` | SuppliersPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/suppliers/page.tsx` | 450 | `formatDate` | SuppliersPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/suppliers/page.tsx` | 461 | `displayMoney` | SuppliersPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/suppliers/page.tsx` | 465 | `displayMoney` | SuppliersPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/suppliers/page.tsx` | 468 | `displayMoney` | SuppliersPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/vehicles/page.tsx` | 223 | `toLocaleDateString` | VehiclesPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/work-orders/[id]/page.tsx` | 593 | `toFixed` | WorkOrderDetailPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/work-orders/[id]/page.tsx` | 992 | `toFixed` | handleSave | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/work-orders/[id]/page.tsx` | 1273 | `moneyText` | openPaymentModal | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/work-orders/[id]/page.tsx` | 1445 | `toLocaleString` | WorkOrderDetailPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/work-orders/[id]/page.tsx` | 1483 | `toLocaleDateString` | WorkOrderDetailPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/work-orders/[id]/page.tsx` | 1670 | `toLocaleString` | WorkOrderDetailPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/work-orders/[id]/page.tsx` | 1864 | `toLocaleDateString` | WorkOrderDetailPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/work-orders/[id]/page.tsx` | 1865 | `toLocaleString` | WorkOrderDetailPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/work-orders/[id]/page.tsx` | 1866 | `toLocaleString` | WorkOrderDetailPage | number | screen | planned: 2.7 adoption |
| `app/(dashboard)/work-orders/[id]/page.tsx` | 1965 | `displayMoney` | WorkOrderDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/work-orders/[id]/page.tsx` | 1969 | `displayMoney` | WorkOrderDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/work-orders/[id]/page.tsx` | 1974 | `displayMoney` | WorkOrderDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/work-orders/[id]/page.tsx` | 2149 | `displayMoney` | WorkOrderDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/work-orders/[id]/page.tsx` | 2158 | `displayMoney` | WorkOrderDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/work-orders/[id]/page.tsx` | 2167 | `moneyText` | WorkOrderDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/work-orders/[id]/page.tsx` | 2168 | `moneyText` | WorkOrderDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/work-orders/[id]/page.tsx` | 2219 | `displayMoney` | WorkOrderDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/work-orders/[id]/page.tsx` | 2225 | `displayMoney` | WorkOrderDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/work-orders/[id]/page.tsx` | 2230 | `displayMoney` | WorkOrderDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/work-orders/[id]/page.tsx` | 2236 | `displayMoney` | WorkOrderDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/work-orders/[id]/page.tsx` | 2242 | `displayMoney` | WorkOrderDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/work-orders/[id]/page.tsx` | 2284 | `displayMoney` | WorkOrderDetailPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/work-orders/page.tsx` | 222 | `displayMoney` | WorkOrdersPage | money | screen | planned: 2.7 adoption |
| `app/(dashboard)/work-orders/page.tsx` | 234 | `toLocaleDateString` | WorkOrdersPage | date | screen | planned: 2.7 adoption |
| `app/(dashboard)/work-orders/page.tsx` | 235 | `toLocaleTimeString` | WorkOrdersPage | time | screen | planned: 2.7 adoption |
| `app/account/activity/page.tsx` | 129 | `toLocaleDateString` | formatDate | date | screen | planned: 2.7 adoption |
| `app/account/activity/page.tsx` | 236 | `formatDate` | ActivityPage | date | screen | planned: 2.7 adoption |
| `app/account/billing/page.tsx` | 63 | `toLocaleDateString` | formatDate | date | screen | planned: 2.7 adoption |
| `app/account/billing/page.tsx` | 389 | `formatDate` | BillingPage | date | screen | planned: 2.7 adoption |
| `app/account/billing/page.tsx` | 389 | `formatDate` | BillingPage | date | screen | planned: 2.7 adoption |
| `app/account/messages/[conversationId]/page.tsx` | 44 | `toLocaleTimeString` | formatTime | time | screen | planned: 2.7 adoption |
| `app/account/messages/[conversationId]/page.tsx` | 47 | `toLocaleDateString` | formatTime | date | screen | planned: 2.7 adoption |
| `app/account/messages/[conversationId]/page.tsx` | 47 | `toLocaleTimeString` | formatTime | time | screen | planned: 2.7 adoption |
| `app/account/messages/[conversationId]/page.tsx` | 49 | `toLocaleDateString` | formatTime | date | screen | planned: 2.7 adoption |
| `app/account/messages/[conversationId]/page.tsx` | 49 | `toLocaleTimeString` | formatTime | time | screen | planned: 2.7 adoption |
| `app/account/messages/[conversationId]/page.tsx` | 218 | `formatTime` | ConversationPage | time | screen | planned: 2.7 adoption |
| `app/account/messages/page.tsx` | 88 | `toLocaleDateString` | formatRelativeTime | date | screen | planned: 2.7 adoption |
| `app/account/messages/page.tsx` | 214 | `formatRelativeTime` | MessagesPage | relative | screen | planned: 2.7 adoption |
| `app/account/messages/page.tsx` | 214 | `formatRelativeTime` | MessagesPage | relative | screen | planned: 2.7 adoption |
| `app/account/notifications/page.tsx` | 144 | `toLocaleDateString` | formatDate | date | sms-email | planned: 2.7 adoption |
| `app/account/notifications/page.tsx` | 270 | `formatDate` | NotificationsPage | date | sms-email | planned: 2.7 adoption |
| `app/account/page.tsx` | 93 | `toFixed` | formatBytes | number | screen | planned: 2.7 adoption |
| `app/account/payments/page.tsx` | 712 | `toLocaleDateString` | PaymentsContent | date | screen | planned: 2.7 adoption |
| `app/account/profile/page.tsx` | 630 | `toLocaleDateString` | ProfilePage | date | screen | planned: 2.7 adoption |
| `app/account/sites/page.tsx` | 392 | `toLocaleDateString` | SitesPage | date | screen | planned: 2.7 adoption |
| `app/account/subscription/[tenantId]/page.tsx` | 60 | `toFixed` | formatBytes | number | screen | planned: 2.7 adoption |
| `app/account/subscription/[tenantId]/page.tsx` | 64 | `toLocaleDateString` | formatDate | date | screen | planned: 2.7 adoption |
| `app/account/subscription/[tenantId]/page.tsx` | 370 | `formatDate` | SubscriptionPage | date | screen | planned: 2.7 adoption |
| `app/account/subscription/[tenantId]/page.tsx` | 386 | `formatDate` | SubscriptionPage | date | screen | planned: 2.7 adoption |
| `app/account/team/page.tsx` | 260 | `toLocaleDateString` | TeamPage | date | screen | planned: 2.7 adoption |
| `app/account/team/page.tsx` | 355 | `toLocaleDateString` | TeamPage | date | screen | planned: 2.7 adoption |
| `app/account/usage/[tenantId]/page.tsx` | 103 | `toFixed` | formatBytes | number | screen | planned: 2.7 adoption |
| `app/account/usage/[tenantId]/page.tsx` | 107 | `toLocaleDateString` | formatDate | date | screen | planned: 2.7 adoption |
| `app/account/usage/[tenantId]/page.tsx` | 118 | `toLocaleDateString` | shortDate | date | screen | planned: 2.7 adoption |
| `app/account/usage/[tenantId]/page.tsx` | 247 | `toFixed` | StorageDoughnut | number | screen | planned: 2.7 adoption |
| `app/account/usage/[tenantId]/page.tsx` | 353 | `toFixed` | DatabaseBreakdown | number | screen | planned: 2.7 adoption |
| `app/account/usage/[tenantId]/page.tsx` | 398 | `toLocaleString` | DatabaseBreakdown | number | screen | planned: 2.7 adoption |
| `app/account/usage/[tenantId]/page.tsx` | 423 | `toLocaleString` | DatabaseBreakdown | number | screen | planned: 2.7 adoption |
| `app/account/usage/[tenantId]/page.tsx` | 429 | `toFixed` | DatabaseBreakdown | number | screen | planned: 2.7 adoption |
| `app/account/usage/[tenantId]/page.tsx` | 514 | `toFixed` | FileBreakdown | number | screen | planned: 2.7 adoption |
| `app/account/usage/[tenantId]/page.tsx` | 665 | `toFixed` | StorageCard | number | screen | planned: 2.7 adoption |
| `app/account/usage/[tenantId]/page.tsx` | 968 | `formatDate` | UsagePage | date | screen | planned: 2.7 adoption |
| `app/account/wallet/page.tsx` | 54 | `toLocaleDateString` | formatDate | date | screen | planned: 2.7 adoption |
| `app/account/wallet/page.tsx` | 62 | `toLocaleTimeString` | formatTime | time | screen | planned: 2.7 adoption |
| `app/account/wallet/page.tsx` | 169 | `formatDate` | WalletPage | date | screen | planned: 2.7 adoption |
| `app/account/wallet/page.tsx` | 170 | `formatTime` | WalletPage | time | screen | planned: 2.7 adoption |
| `app/api/__tests__/billing-gateway.pglite.test.ts` | 442 | `toFixed` | setPaidStatus | number | machine | test |
| `app/api/__tests__/held-sale-consumption.pglite.test.ts` | 163 | `toFixed` | seedHeldSale | number | machine | test |
| `app/api/__tests__/money-sales.pglite.test.ts` | 602 | `toFixed` | module | number | machine | test |
| `app/api/__tests__/money-sales.pglite.test.ts` | 612 | `toFixed` | module | number | machine | test |
| `app/api/__tests__/sales-performers.pglite.test.ts` | 939 | `toFixed` | seedHistoricalInvoice | number | machine | test |
| `app/api/__tests__/send-notification-batch.test.ts` | 245 | `toLocaleDateString` | dateOf | date | sms-email | test |
| `app/api/__tests__/shift-expected-cash.pglite.test.ts` | 292 | `moneyText` | buildSalePayload | money | machine | test |
| `app/api/__tests__/shift-expected-cash.pglite.test.ts` | 293 | `moneyText` | buildSalePayload | money | machine | test |
| `app/api/__tests__/shift-expected-cash.pglite.test.ts` | 296 | `moneyText` | buildSalePayload | money | machine | test |
| `app/api/__tests__/shift-expected-cash.pglite.test.ts` | 306 | `moneyText` | buildSalePayload | money | machine | test |
| `app/api/__tests__/shift-expected-cash.pglite.test.ts` | 307 | `moneyText` | buildSalePayload | money | machine | test |
| `app/api/accounting/accounts/[id]/route.ts` | 116 | `moneyText` | PUT | money | machine | machine contract — untouched |
| `app/api/accounting/accounts/[id]/route.ts` | 120 | `formatMoneyPlain` | PUT | money | machine | machine contract — untouched |
| `app/api/accounting/accounts/route.ts` | 44 | `moneyText` | rollUpBalances | money | machine | machine contract — untouched |
| `app/api/accounting/audit/route.ts` | 118 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/accounting/audit/route.ts` | 119 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/accounting/audit/route.ts` | 120 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/accounting/audit/route.ts` | 128 | `toLocaleString` | GET | number | machine | machine contract — untouched |
| `app/api/accounting/audit/route.ts` | 128 | `toLocaleString` | GET | number | machine | machine contract — untouched |
| `app/api/accounting/audit/route.ts` | 129 | `toLocaleString` | GET | number | machine | machine contract — untouched |
| `app/api/accounting/audit/route.ts` | 129 | `toLocaleString` | GET | number | machine | machine contract — untouched |
| `app/api/accounting/audit/route.ts` | 129 | `toLocaleString` | GET | number | machine | machine contract — untouched |
| `app/api/accounting/audit/route.ts` | 170 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/accounting/audit/route.ts` | 171 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/accounting/audit/route.ts` | 172 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/accounting/dunnings/route.ts` | 113 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/accounting/payment-entries/[id]/submit/route.ts` | 133 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/accounting/payment-entries/[id]/submit/route.ts` | 144 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/accounting/payment-entries/outstanding-invoices/route.ts` | 102 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/accounting/payment-entries/outstanding-invoices/route.ts` | 162 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/accounting/payment-entries/outstanding-invoices/route.ts` | 175 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/accounting/payment-reconciliation/route.ts` | 101 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/accounting/payment-reconciliation/route.ts` | 102 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/accounting/recurring-entries/[id]/generate/route.ts` | 120 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/accounting/recurring-entries/[id]/generate/route.ts` | 121 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/accounting/reports/accounts-payable/route.ts` | 112 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/accounting/reports/accounts-payable/route.ts` | 113 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/accounting/reports/accounts-payable/route.ts` | 182 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/accounting/reports/accounts-payable/route.ts` | 194 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/accounting/reports/accounts-payable/route.ts` | 275 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/accounting/reports/accounts-payable/route.ts` | 305 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/accounting/reports/accounts-payable/route.ts` | 338 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/accounting/reports/accounts-payable/route.ts` | 346 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/accounting/reports/accounts-receivable/route.ts` | 155 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/accounting/reports/accounts-receivable/route.ts` | 250 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/accounting/reports/accounts-receivable/route.ts` | 264 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/accounting/reports/accounts-receivable/route.ts` | 391 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/accounting/reports/accounts-receivable/route.ts` | 392 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/accounting/reports/accounts-receivable/route.ts` | 393 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/accounting/reports/accounts-receivable/route.ts` | 472 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/accounting/reports/accounts-receivable/route.ts` | 484 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/accounting/reports/cash-flow/route.ts` | 91 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/accounting/reports/cash-flow/route.ts` | 92 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/accounting/reports/cash-flow/route.ts` | 135 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/accounting/reports/cash-flow/route.ts` | 136 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/accounting/reports/cash-flow/route.ts` | 189 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/accounting/reports/cash-flow/route.ts` | 190 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/accounting/reports/cash-flow/route.ts` | 236 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/accounting/reports/cash-flow/route.ts` | 237 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/appointments/[id]/route.ts` | 26 | `Intl.DateTimeFormat` | isDateTimeInPast | date-time | machine | machine contract — untouched |
| `app/api/appointments/route.ts` | 28 | `Intl.DateTimeFormat` | isDateTimeInPast | date-time | machine | machine contract — untouched |
| `app/api/dealers/[id]/balance/route.ts` | 61 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/dealers/[id]/balance/route.ts` | 62 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/dealers/[id]/balance/route.ts` | 70 | `formatMoneyPlain` | GET | money | machine | machine contract — untouched |
| `app/api/dealers/[id]/balance/route.ts` | 71 | `formatMoneyPlain` | GET | money | machine | machine contract — untouched |
| `app/api/dealers/[id]/balance/route.ts` | 72 | `formatMoneyPlain` | GET | money | machine | machine contract — untouched |
| `app/api/dealers/[id]/statement/route.ts` | 99 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/dealers/[id]/statement/route.ts` | 105 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/dealers/[id]/statement/route.ts` | 116 | `formatMoneyPlain` | GET | money | machine | machine contract — untouched |
| `app/api/dealers/[id]/statement/route.ts` | 128 | `formatMoneyPlain` | GET | money | machine | machine contract — untouched |
| `app/api/dealers/[id]/statement/route.ts` | 129 | `formatMoneyPlain` | GET | money | machine | machine contract — untouched |
| `app/api/held-sales/[id]/route.ts` | 164 | `moneyText` | PUT | money | machine | machine contract — untouched |
| `app/api/held-sales/[id]/route.ts` | 165 | `moneyText` | PUT | money | machine | machine contract — untouched |
| `app/api/held-sales/route.ts` | 120 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/held-sales/route.ts` | 121 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/insurance-estimates/[id]/apply-template/route.ts` | 147 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/insurance-estimates/[id]/convert/route.ts` | 342 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/insurance-estimates/[id]/convert/route.ts` | 350 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/insurance-estimates/[id]/convert/route.ts` | 351 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/insurance-estimates/[id]/convert/route.ts` | 352 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/insurance-estimates/[id]/convert/route.ts` | 473 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/insurance-estimates/[id]/convert/route.ts` | 474 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/insurance-estimates/[id]/convert/route.ts` | 475 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/insurance-estimates/[id]/convert/route.ts` | 552 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/insurance-estimates/[id]/convert/route.ts` | 565 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/insurance-estimates/[id]/convert/route.ts` | 566 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/insurance-estimates/[id]/items/route.ts` | 194 | `moneyText` | recalculateEstimateTotals | money | machine | machine contract — untouched |
| `app/api/insurance-estimates/[id]/items/route.ts` | 202 | `moneyText` | recalculateEstimateTotals | money | machine | machine contract — untouched |
| `app/api/insurance-estimates/[id]/items/route.ts` | 373 | `toFixed` | POST | number | machine | machine contract — untouched |
| `app/api/insurance-estimates/[id]/items/route.ts` | 609 | `toFixed` | PUT | number | machine | machine contract — untouched |
| `app/api/insurance-estimates/[id]/review/route.ts` | 167 | `moneyText` | PUT | money | machine | machine contract — untouched |
| `app/api/insurance-estimates/[id]/review/route.ts` | 178 | `moneyText` | PUT | money | machine | machine contract — untouched |
| `app/api/insurance-estimates/[id]/revise/route.ts` | 97 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/insurance-estimates/[id]/revise/route.ts` | 98 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/insurance-estimates/[id]/revise/route.ts` | 99 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/insurance-estimates/[id]/revise/route.ts` | 100 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/insurance-estimates/[id]/revise/route.ts` | 101 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/insurance-estimates/[id]/revise/route.ts` | 102 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/insurance-estimates/[id]/revise/route.ts` | 114 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/insurance-estimates/[id]/revise/route.ts` | 118 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/insurance-estimates/[id]/revise/route.ts` | 119 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/insurance-estimates/[id]/revise/route.ts` | 120 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/insurance-estimates/[id]/revise/route.ts` | 154 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/insurance-estimates/[id]/revise/route.ts` | 161 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/insurance-estimates/[id]/submit/route.ts` | 102 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/insurance-estimates/[id]/submit/route.ts` | 103 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/insurance-estimates/[id]/submit/route.ts` | 104 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/insurance-estimates/[id]/submit/route.ts` | 114 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/insurance-estimates/[id]/submit/route.ts` | 118 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/insurance-estimates/[id]/submit/route.ts` | 119 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/items/[id]/route.ts` | 168 | `moneyText` | PUT | money | machine | machine contract — untouched |
| `app/api/items/[id]/route.ts` | 169 | `moneyText` | PUT | money | machine | machine contract — untouched |
| `app/api/items/[id]/route.ts` | 347 | `moneyText` | PUT | money | machine | machine contract — untouched |
| `app/api/items/[id]/route.ts` | 382 | `moneyText` | PUT | money | machine | machine contract — untouched |
| `app/api/items/[id]/route.ts` | 383 | `moneyText` | PUT | money | machine | machine contract — untouched |
| `app/api/items/bulk-price-update/preview/route.ts` | 72 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/items/bulk-price-update/preview/route.ts` | 75 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/items/route.ts` | 77 | `toLocaleTimeString` | GET | time | machine | machine contract — untouched |
| `app/api/layaways/[id]/complete/route.ts` | 110 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/layaways/[id]/complete/route.ts` | 114 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/layaways/[id]/complete/route.ts` | 309 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/layaways/[id]/complete/route.ts` | 309 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/layaways/[id]/complete/route.ts` | 310 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/layaways/[id]/complete/route.ts` | 310 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/layaways/[id]/complete/route.ts` | 313 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/layaways/[id]/forfeit/route.ts` | 87 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/layaways/[id]/forfeit/route.ts` | 97 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/layaways/[id]/forfeit/route.ts` | 112 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/layaways/[id]/forfeit/route.ts` | 178 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/layaways/[id]/forfeit/route.ts` | 178 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/layaways/[id]/forfeit/route.ts` | 178 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/layaways/[id]/forfeit/route.ts` | 192 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/layaways/[id]/forfeit/route.ts` | 193 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/layaways/[id]/forfeit/route.ts` | 194 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/layaways/[id]/payments/route.ts` | 163 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/layaways/[id]/payments/route.ts` | 164 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/layaways/[id]/payments/route.ts` | 171 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/layaways/[id]/payments/route.ts` | 208 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/layaways/[id]/payments/route.ts` | 210 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/layaways/[id]/payments/route.ts` | 230 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/layaways/[id]/payments/route.ts` | 231 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/layaways/[id]/route.ts` | 174 | `moneyText` | PUT | money | machine | machine contract — untouched |
| `app/api/layaways/[id]/route.ts` | 337 | `moneyText` | DELETE | money | machine | machine contract — untouched |
| `app/api/layaways/route.ts` | 219 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/layaways/route.ts` | 224 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/layaways/route.ts` | 230 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/layaways/route.ts` | 230 | `toFixed` | POST | number | machine | machine contract — untouched |
| `app/api/purchase-orders/[id]/create-invoice/route.ts` | 217 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/purchase-orders/[id]/create-invoice/route.ts` | 218 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/purchase-orders/[id]/create-invoice/route.ts` | 219 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/purchase-orders/[id]/items/[itemId]/route.ts` | 118 | `moneyText` | PUT | money | machine | machine contract — untouched |
| `app/api/purchase-orders/[id]/items/[itemId]/route.ts` | 118 | `moneyText` | PUT | money | machine | machine contract — untouched |
| `app/api/purchase-orders/[id]/items/route.ts` | 187 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/purchase-orders/[id]/items/route.ts` | 199 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/purchase-orders/[id]/items/route.ts` | 210 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/purchase-orders/[id]/items/route.ts` | 332 | `moneyText` | PUT | money | machine | machine contract — untouched |
| `app/api/purchase-orders/[id]/items/route.ts` | 332 | `moneyText` | PUT | money | machine | machine contract — untouched |
| `app/api/purchase-orders/[id]/receive/route.ts` | 131 | `toFixed` | POST | number | machine | machine contract — untouched |
| `app/api/purchase-orders/[id]/receive/route.ts` | 131 | `toFixed` | POST | number | machine | machine contract — untouched |
| `app/api/purchase-orders/[id]/receive/route.ts` | 131 | `toFixed` | POST | number | machine | machine contract — untouched |
| `app/api/purchase-orders/route.ts` | 300 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/purchase-requisitions/[id]/convert-to-po/route.ts` | 159 | `toFixed` | POST | number | machine | machine contract — untouched |
| `app/api/purchases/[id]/items/[itemId]/route.ts` | 123 | `moneyText` | PUT | money | machine | machine contract — untouched |
| `app/api/purchases/[id]/items/[itemId]/route.ts` | 227 | `moneyText` | DELETE | money | machine | machine contract — untouched |
| `app/api/purchases/[id]/items/route.ts` | 37 | `moneyText` | recalculateTotals | money | machine | machine contract — untouched |
| `app/api/purchases/[id]/items/route.ts` | 45 | `moneyText` | recalculateTotals | money | machine | machine contract — untouched |
| `app/api/purchases/[id]/items/route.ts` | 46 | `moneyText` | recalculateTotals | money | machine | machine contract — untouched |
| `app/api/purchases/[id]/items/route.ts` | 48 | `moneyText` | recalculateTotals | money | machine | machine contract — untouched |
| `app/api/purchases/[id]/items/route.ts` | 55 | `moneyText` | recalculateTotals | money | machine | machine contract — untouched |
| `app/api/purchases/[id]/items/route.ts` | 59 | `moneyText` | recalculateTotals | money | machine | machine contract — untouched |
| `app/api/purchases/[id]/payments/route.ts` | 240 | `formatMoneyPlain` | POST | money | machine | machine contract — untouched |
| `app/api/purchases/[id]/return/route.ts` | 156 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/purchases/[id]/return/route.ts` | 157 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/purchases/[id]/return/route.ts` | 177 | `moneyText` | attributeReturnItem | money | machine | machine contract — untouched |
| `app/api/purchases/[id]/return/route.ts` | 178 | `moneyText` | attributeReturnItem | money | machine | machine contract — untouched |
| `app/api/purchases/[id]/return/route.ts` | 296 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/purchases/[id]/return/route.ts` | 433 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/purchases/[id]/route.ts` | 624 | `moneyText` | PUT | money | machine | machine contract — untouched |
| `app/api/purchases/[id]/route.ts` | 642 | `moneyText` | PUT | money | machine | machine contract — untouched |
| `app/api/purchases/[id]/route.ts` | 848 | `moneyText` | PUT | money | machine | machine contract — untouched |
| `app/api/purchases/[id]/route.ts` | 849 | `moneyText` | PUT | money | machine | machine contract — untouched |
| `app/api/purchases/[id]/route.ts` | 851 | `moneyText` | PUT | money | machine | machine contract — untouched |
| `app/api/purchases/route.ts` | 231 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/purchases/route.ts` | 347 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/purchases/route.ts` | 372 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/purchases/route.ts` | 375 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/purchases/route.ts` | 376 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/reports/job-card-profitability/route.ts` | 111 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/reports/job-card-profitability/route.ts` | 117 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/reports/job-card-profitability/route.ts` | 125 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/reports/supplier-performance/route.ts` | 124 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/reports/supplier-performance/route.ts` | 125 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/reports/supplier-performance/route.ts` | 126 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/restaurant-orders/[id]/items/[itemId]/route.ts` | 32 | `moneyText` | modifiersWithTextPrices | money | machine | machine contract — untouched |
| `app/api/restaurant-orders/[id]/items/[itemId]/route.ts` | 56 | `moneyText` | recalculateOrderTotals | money | machine | machine contract — untouched |
| `app/api/restaurant-orders/[id]/items/[itemId]/route.ts` | 74 | `moneyText` | recalculateOrderTotals | money | machine | machine contract — untouched |
| `app/api/restaurant-orders/[id]/items/[itemId]/route.ts` | 78 | `moneyText` | recalculateOrderTotals | money | machine | machine contract — untouched |
| `app/api/restaurant-orders/[id]/items/[itemId]/route.ts` | 89 | `moneyText` | recalculateOrderTotals | money | machine | machine contract — untouched |
| `app/api/restaurant-orders/[id]/items/[itemId]/route.ts` | 89 | `moneyText` | recalculateOrderTotals | money | machine | machine contract — untouched |
| `app/api/restaurant-orders/[id]/items/[itemId]/route.ts` | 93 | `moneyText` | recalculateOrderTotals | money | machine | machine contract — untouched |
| `app/api/restaurant-orders/[id]/items/route.ts` | 83 | `moneyText` | modifiersWithTextPrices | money | machine | machine contract — untouched |
| `app/api/restaurant-orders/[id]/items/route.ts` | 107 | `moneyText` | recalculateOrderTotals | money | machine | machine contract — untouched |
| `app/api/restaurant-orders/[id]/items/route.ts` | 125 | `moneyText` | recalculateOrderTotals | money | machine | machine contract — untouched |
| `app/api/restaurant-orders/[id]/items/route.ts` | 129 | `moneyText` | recalculateOrderTotals | money | machine | machine contract — untouched |
| `app/api/restaurant-orders/[id]/items/route.ts` | 140 | `moneyText` | recalculateOrderTotals | money | machine | machine contract — untouched |
| `app/api/restaurant-orders/[id]/items/route.ts` | 140 | `moneyText` | recalculateOrderTotals | money | machine | machine contract — untouched |
| `app/api/restaurant-orders/[id]/items/route.ts` | 144 | `moneyText` | recalculateOrderTotals | money | machine | machine contract — untouched |
| `app/api/restaurant-orders/[id]/route.ts` | 428 | `moneyText` | PUT | money | machine | machine contract — untouched |
| `app/api/restaurant-orders/[id]/route.ts` | 429 | `moneyText` | PUT | money | machine | machine contract — untouched |
| `app/api/restaurant-orders/[id]/route.ts` | 432 | `moneyText` | PUT | money | machine | machine contract — untouched |
| `app/api/restaurant-orders/[id]/route.ts` | 540 | `moneyText` | PUT | money | machine | machine contract — untouched |
| `app/api/sales-orders/[id]/create-invoice/route.ts` | 241 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales-orders/[id]/create-invoice/route.ts` | 242 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales-orders/route.ts` | 289 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales-orders/route.ts` | 290 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales/[id]/payment-link/route.ts` | 170 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales/[id]/payments/route.ts` | 174 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/sales/[id]/payments/route.ts` | 198 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/sales/[id]/payments/route.ts` | 226 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/sales/[id]/payments/route.ts` | 227 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/sales/[id]/payments/route.ts` | 245 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/sales/[id]/payments/route.ts` | 275 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/sales/[id]/payments/route.ts` | 284 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/sales/[id]/payments/route.ts` | 313 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/sales/[id]/payments/route.ts` | 314 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/sales/[id]/payments/route.ts` | 454 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales/[id]/payments/route.ts` | 560 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales/[id]/payments/route.ts` | 659 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales/[id]/payments/route.ts` | 670 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales/[id]/payments/route.ts` | 671 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales/[id]/payments/route.ts` | 682 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales/[id]/payments/route.ts` | 683 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales/[id]/route.ts` | 112 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/sales/[id]/route.ts` | 209 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/sales/[id]/route.ts` | 215 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/sales/[id]/route.ts` | 228 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/sales/[id]/route.ts` | 236 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/sales/[id]/route.ts` | 249 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/sales/[id]/route.ts` | 261 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/sales/[id]/route.ts` | 277 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/sales/[id]/route.ts` | 290 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/sales/[id]/route.ts` | 298 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/sales/[id]/route.ts` | 365 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/sales/[id]/route.ts` | 366 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/sales/[id]/route.ts` | 384 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/sales/[id]/route.ts` | 428 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/sales/[id]/route.ts` | 429 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/sales/[id]/route.ts` | 431 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/sales/route.ts` | 289 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/sales/route.ts` | 361 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/sales/route.ts` | 399 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/sales/route.ts` | 402 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/sales/route.ts` | 1274 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales/route.ts` | 1608 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales/route.ts` | 1648 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales/route.ts` | 1649 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales/route.ts` | 1658 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales/route.ts` | 1659 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales/route.ts` | 1811 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales/route.ts` | 1812 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales/route.ts` | 1864 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales/route.ts` | 1865 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales/route.ts` | 1869 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales/route.ts` | 1870 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales/route.ts` | 2132 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales/route.ts` | 2441 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales/route.ts` | 2460 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales/route.ts` | 2464 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales/route.ts` | 2470 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales/route.ts` | 2480 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales/route.ts` | 2496 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales/route.ts` | 2512 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales/route.ts` | 2528 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales/route.ts` | 2536 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales/route.ts` | 2583 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales/route.ts` | 2584 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales/route.ts` | 2585 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales/route.ts` | 2589 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales/route.ts` | 2591 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales/route.ts` | 2698 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales/route.ts` | 2752 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales/route.ts` | 3025 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales/route.ts` | 3031 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales/route.ts` | 3032 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales/route.ts` | 3094 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/sales/route.ts` | 3542 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/stock-takes/[id]/items/route.ts` | 83 | `moneyText` | PUT | money | machine | machine contract — untouched |
| `app/api/stock-takes/[id]/items/route.ts` | 108 | `moneyText` | PUT | money | machine | machine contract — untouched |
| `app/api/stock-takes/[id]/items/route.ts` | 124 | `formatMoneyPlain` | PUT | money | machine | machine contract — untouched |
| `app/api/stock-transfers/[id]/route.ts` | 414 | `toFixed` | handleSubmitForApproval | number | machine | machine contract — untouched |
| `app/api/supplier-quotations/[id]/convert-to-po/route.ts` | 79 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/supplier-quotations/[id]/convert-to-po/route.ts` | 82 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/supplier-quotations/[id]/convert-to-po/route.ts` | 85 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/supplier-quotations/[id]/convert-to-po/route.ts` | 145 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/supplier-quotations/route.ts` | 185 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/supplier-quotations/route.ts` | 211 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/suppliers/[id]/performance/route.ts` | 101 | `formatMoneyPlain` | GET | money | machine | machine contract — untouched |
| `app/api/suppliers/[id]/performance/route.ts` | 105 | `formatMoneyPlain` | GET | money | machine | machine contract — untouched |
| `app/api/suppliers/[id]/performance/route.ts` | 106 | `formatMoneyPlain` | GET | money | machine | machine contract — untouched |
| `app/api/suppliers/[id]/performance/route.ts` | 108 | `formatMoneyPlain` | GET | money | machine | machine contract — untouched |
| `app/api/suppliers/[id]/performance/route.ts` | 110 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/suppliers/[id]/performance/route.ts` | 111 | `moneyText` | GET | money | machine | machine contract — untouched |
| `app/api/work-orders/[id]/invoice/route.ts` | 291 | `toFixed` | POST | number | machine | machine contract — untouched |
| `app/api/work-orders/[id]/invoice/route.ts` | 423 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/work-orders/[id]/invoice/route.ts` | 453 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/work-orders/[id]/invoice/route.ts` | 725 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/work-orders/[id]/parts/route.ts` | 202 | `moneyText` | recalculateWorkOrderTotals | money | machine | machine contract — untouched |
| `app/api/work-orders/[id]/parts/route.ts` | 203 | `moneyText` | recalculateWorkOrderTotals | money | machine | machine contract — untouched |
| `app/api/work-orders/[id]/parts/route.ts` | 218 | `moneyText` | recalculateWorkOrderTotals | money | machine | machine contract — untouched |
| `app/api/work-orders/[id]/parts/route.ts` | 222 | `moneyText` | recalculateWorkOrderTotals | money | machine | machine contract — untouched |
| `app/api/work-orders/[id]/parts/route.ts` | 229 | `moneyText` | recalculateWorkOrderTotals | money | machine | machine contract — untouched |
| `app/api/work-orders/[id]/parts/route.ts` | 238 | `moneyText` | recalculateWorkOrderTotals | money | machine | machine contract — untouched |
| `app/api/work-orders/[id]/parts/route.ts` | 334 | `toFixed` | POST | number | machine | machine contract — untouched |
| `app/api/work-orders/[id]/parts/route.ts` | 342 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/work-orders/[id]/parts/route.ts` | 343 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/work-orders/[id]/parts/route.ts` | 358 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/work-orders/[id]/parts/route.ts` | 365 | `moneyText` | POST | money | machine | machine contract — untouched |
| `app/api/work-orders/[id]/parts/route.ts` | 522 | `toFixed` | PUT | number | machine | machine contract — untouched |
| `app/api/work-orders/[id]/parts/route.ts` | 527 | `moneyText` | PUT | money | machine | machine contract — untouched |
| `app/api/work-orders/[id]/services/route.ts` | 39 | `moneyText` | recalculateWorkOrderTotals | money | machine | machine contract — untouched |
| `app/api/work-orders/[id]/services/route.ts` | 40 | `moneyText` | recalculateWorkOrderTotals | money | machine | machine contract — untouched |
| `app/api/work-orders/[id]/services/route.ts` | 55 | `moneyText` | recalculateWorkOrderTotals | money | machine | machine contract — untouched |
| `app/api/work-orders/[id]/services/route.ts` | 59 | `moneyText` | recalculateWorkOrderTotals | money | machine | machine contract — untouched |
| `app/api/work-orders/[id]/services/route.ts` | 66 | `moneyText` | recalculateWorkOrderTotals | money | machine | machine contract — untouched |
| `app/api/work-orders/[id]/services/route.ts` | 75 | `moneyText` | recalculateWorkOrderTotals | money | machine | machine contract — untouched |
| `app/api/work-orders/route.ts` | 360 | `toFixed` | POST | number | machine | machine contract — untouched |
| `app/c/[slug]/accounting/audit/page.tsx` | 112 | `moneyText` | amountText | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/audit/page.tsx` | 114 | `moneyText` | amountText | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/audit/page.tsx` | 412 | `displayMoney` | AccountingAuditPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/audit/page.tsx` | 654 | `toLocaleString` | AccountingAuditPageInner | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/bank-accounts/[id]/page.tsx` | 547 | `displayMoney` | BankAccountDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/bank-accounts/[id]/page.tsx` | 743 | `toLocaleDateString` | BankAccountDetailPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/bank-accounts/[id]/page.tsx` | 753 | `displayMoney` | BankAccountDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/bank-accounts/[id]/page.tsx` | 760 | `displayMoney` | BankAccountDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/bank-accounts/[id]/page.tsx` | 829 | `displayMoney` | BankAccountDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/bank-accounts/[id]/page.tsx` | 835 | `displayMoney` | BankAccountDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/bank-accounts/[id]/page.tsx` | 865 | `displayMoney` | BankAccountDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/bank-accounts/[id]/page.tsx` | 871 | `displayMoney` | BankAccountDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/bank-accounts/page.tsx` | 254 | `displayMoney` | BankAccountsPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/budgets/[id]/page.tsx` | 199 | `moneyText` | updateItem | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/budgets/[id]/page.tsx` | 207 | `moneyText` | updateItem | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/budgets/[id]/page.tsx` | 487 | `moneyText` | BudgetDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/budgets/[id]/page.tsx` | 499 | `moneyText` | BudgetDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/budgets/new/page.tsx` | 142 | `moneyText` | updateItem | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/budgets/new/page.tsx` | 150 | `moneyText` | updateItem | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/budgets/new/page.tsx` | 365 | `moneyText` | NewBudgetPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/budgets/new/page.tsx` | 376 | `moneyText` | NewBudgetPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/budgets/page.tsx` | 51 | `toLocaleDateString` | formatDate | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/budgets/page.tsx` | 135 | `formatDate` | BudgetsPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/chart-of-accounts/page.tsx` | 167 | `displayMoney` | AccountTreeNode | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/dunning-types/page.tsx` | 202 | `displayMoney` | DunningTypesPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/dunning-types/page.tsx` | 205 | `toFixed` | DunningTypesPageInner | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/dunning/page.tsx` | 236 | `displayMoney` | DunningPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/dunning/page.tsx` | 239 | `displayMoney` | DunningPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/fiscal-years/page.tsx` | 230 | `toLocaleDateString` | FiscalYearsPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/fiscal-years/page.tsx` | 233 | `toLocaleDateString` | FiscalYearsPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/general-ledger/page.tsx` | 273 | `toLocaleDateString` | GeneralLedgerPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/general-ledger/page.tsx` | 285 | `displayMoney` | GeneralLedgerPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/general-ledger/page.tsx` | 292 | `displayMoney` | GeneralLedgerPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/journal-entries/[id]/page.tsx` | 56 | `useDateFormat` | JournalEntryDetailPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/journal-entries/[id]/page.tsx` | 232 | `fDate` | JournalEntryDetailPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/journal-entries/[id]/page.tsx` | 244 | `displayMoney` | JournalEntryDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/journal-entries/[id]/page.tsx` | 250 | `displayMoney` | JournalEntryDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/journal-entries/[id]/page.tsx` | 276 | `fDateTime` | JournalEntryDetailPageInner | date-time | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/journal-entries/[id]/page.tsx` | 328 | `displayMoney` | JournalEntryDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/journal-entries/[id]/page.tsx` | 335 | `displayMoney` | JournalEntryDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/journal-entries/[id]/page.tsx` | 356 | `displayMoney` | JournalEntryDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/journal-entries/[id]/page.tsx` | 359 | `displayMoney` | JournalEntryDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/journal-entries/new/page.tsx` | 473 | `moneyText` | NewJournalEntryPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/journal-entries/new/page.tsx` | 484 | `moneyText` | NewJournalEntryPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/journal-entries/new/page.tsx` | 574 | `displayMoney` | NewJournalEntryPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/journal-entries/new/page.tsx` | 577 | `displayMoney` | NewJournalEntryPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/journal-entries/new/page.tsx` | 582 | `displayMoney` | NewJournalEntryPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/journal-entries/page.tsx` | 214 | `toLocaleDateString` | JournalEntriesPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/journal-entries/page.tsx` | 220 | `displayMoney` | JournalEntriesPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/journal-entries/page.tsx` | 223 | `displayMoney` | JournalEntriesPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/opening-balances/page.tsx` | 242 | `displayMoney` | OpeningBalancesPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/opening-balances/page.tsx` | 248 | `displayMoney` | OpeningBalancesPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/opening-balances/page.tsx` | 254 | `displayMoney` | OpeningBalancesPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/opening-balances/page.tsx` | 380 | `moneyText` | OpeningBalancesPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/opening-balances/page.tsx` | 391 | `moneyText` | OpeningBalancesPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/opening-balances/page.tsx` | 416 | `displayMoney` | OpeningBalancesPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/opening-balances/page.tsx` | 419 | `displayMoney` | OpeningBalancesPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/opening-balances/page.tsx` | 433 | `displayMoney` | OpeningBalancesPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/payment-entries/[id]/page.tsx` | 297 | `displayMoney` | PaymentEntryDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/payment-entries/[id]/page.tsx` | 301 | `displayMoney` | PaymentEntryDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/payment-entries/[id]/page.tsx` | 305 | `displayMoney` | PaymentEntryDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/payment-entries/[id]/page.tsx` | 310 | `displayMoney` | PaymentEntryDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/payment-entries/[id]/page.tsx` | 341 | `displayMoney` | PaymentEntryDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/payment-entries/[id]/page.tsx` | 342 | `displayMoney` | PaymentEntryDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/payment-entries/[id]/page.tsx` | 343 | `displayMoney` | PaymentEntryDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/payment-entries/new/page.tsx` | 219 | `moneyText` | NewPaymentEntryPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/payment-entries/new/page.tsx` | 593 | `moneyText` | NewPaymentEntryPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/payment-entries/new/page.tsx` | 650 | `displayMoney` | NewPaymentEntryPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/payment-entries/new/page.tsx` | 651 | `displayMoney` | NewPaymentEntryPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/payment-entries/new/page.tsx` | 691 | `displayMoney` | NewPaymentEntryPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/payment-entries/new/page.tsx` | 694 | `displayMoney` | NewPaymentEntryPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/payment-entries/page.tsx` | 241 | `displayMoney` | PaymentEntriesPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/payment-entries/page.tsx` | 244 | `displayMoney` | PaymentEntriesPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/payment-reconciliation/page.tsx` | 119 | `moneyText` | PaymentReconciliationPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/payment-reconciliation/page.tsx` | 135 | `displayMoney` | handleAddManualAllocation | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/payment-reconciliation/page.tsx` | 139 | `displayMoney` | handleAddManualAllocation | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/payment-reconciliation/page.tsx` | 366 | `displayMoney` | PaymentReconciliationPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/payment-reconciliation/page.tsx` | 371 | `displayMoney` | PaymentReconciliationPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/payment-reconciliation/page.tsx` | 373 | `displayMoney` | PaymentReconciliationPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/payment-reconciliation/page.tsx` | 438 | `displayMoney` | PaymentReconciliationPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/payment-reconciliation/page.tsx` | 443 | `displayMoney` | PaymentReconciliationPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/payment-reconciliation/page.tsx` | 445 | `displayMoney` | PaymentReconciliationPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/payment-reconciliation/page.tsx` | 466 | `displayMoney` | PaymentReconciliationPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/payment-reconciliation/page.tsx` | 475 | `displayMoney` | PaymentReconciliationPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/payment-reconciliation/page.tsx` | 574 | `displayMoney` | PaymentReconciliationPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/payment-reconciliation/page.tsx` | 590 | `displayMoney` | PaymentReconciliationPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/payment-requests/page.tsx` | 255 | `displayMoney` | PaymentRequestsPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/period-closing/page.tsx` | 267 | `toLocaleDateString` | PeriodClosingPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/period-closing/page.tsx` | 274 | `displayMoney` | PeriodClosingPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/recurring-entries/[id]/page.tsx` | 100 | `useDateFormat` | RecurringEntryDetailPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/recurring-entries/[id]/page.tsx` | 688 | `fDate` | RecurringEntryDetailPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/recurring-entries/[id]/page.tsx` | 695 | `fDate` | RecurringEntryDetailPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/recurring-entries/[id]/page.tsx` | 703 | `fDate` | RecurringEntryDetailPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/recurring-entries/[id]/page.tsx` | 711 | `fDateTime` | RecurringEntryDetailPageInner | date-time | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/recurring-entries/[id]/page.tsx` | 718 | `displayMoney` | RecurringEntryDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/recurring-entries/[id]/page.tsx` | 724 | `displayMoney` | RecurringEntryDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/recurring-entries/[id]/page.tsx` | 822 | `moneyText` | RecurringEntryDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/recurring-entries/[id]/page.tsx` | 833 | `moneyText` | RecurringEntryDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/recurring-entries/[id]/page.tsx` | 922 | `displayMoney` | RecurringEntryDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/recurring-entries/[id]/page.tsx` | 925 | `displayMoney` | RecurringEntryDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/recurring-entries/[id]/page.tsx` | 935 | `displayMoney` | RecurringEntryDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/recurring-entries/[id]/page.tsx` | 993 | `displayMoney` | RecurringEntryDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/recurring-entries/[id]/page.tsx` | 1000 | `displayMoney` | RecurringEntryDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/recurring-entries/[id]/page.tsx` | 1024 | `displayMoney` | RecurringEntryDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/recurring-entries/[id]/page.tsx` | 1027 | `displayMoney` | RecurringEntryDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/recurring-entries/new/page.tsx` | 515 | `moneyText` | NewRecurringEntryPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/recurring-entries/new/page.tsx` | 526 | `moneyText` | NewRecurringEntryPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/recurring-entries/new/page.tsx` | 615 | `displayMoney` | NewRecurringEntryPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/recurring-entries/new/page.tsx` | 618 | `displayMoney` | NewRecurringEntryPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/recurring-entries/new/page.tsx` | 623 | `displayMoney` | NewRecurringEntryPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/recurring-entries/page.tsx` | 198 | `toLocaleDateString` | RecurringEntriesPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/recurring-entries/page.tsx` | 203 | `toLocaleDateString` | RecurringEntriesPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/accounts-payable/page.tsx` | 62 | `displayMoney` | formatCurrency | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/accounts-receivable/page.tsx` | 61 | `displayMoney` | formatCurrency | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/balance-sheet/page.tsx` | 48 | `toFixed` | formatVariancePercent | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/balance-sheet/page.tsx` | 155 | `displayMoney` | renderChange | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/balance-sheet/page.tsx` | 225 | `displayMoney` | renderSection | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/balance-sheet/page.tsx` | 230 | `displayMoney` | renderSection | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/balance-sheet/page.tsx` | 251 | `displayMoney` | renderSection | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/balance-sheet/page.tsx` | 254 | `displayMoney` | renderSection | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/balance-sheet/page.tsx` | 267 | `displayMoney` | renderSection | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/balance-sheet/page.tsx` | 272 | `displayMoney` | renderSection | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/balance-sheet/page.tsx` | 457 | `displayMoney` | BalanceSheetPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/balance-sheet/page.tsx` | 462 | `displayMoney` | BalanceSheetPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/balance-sheet/page.tsx` | 482 | `displayMoney` | BalanceSheetPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/balance-sheet/page.tsx` | 485 | `displayMoney` | BalanceSheetPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/balance-sheet/page.tsx` | 507 | `displayMoney` | BalanceSheetPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/balance-sheet/page.tsx` | 512 | `displayMoney` | BalanceSheetPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/balance-sheet/page.tsx` | 527 | `displayMoney` | BalanceSheetPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/balance-sheet/page.tsx` | 532 | `displayMoney` | BalanceSheetPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/balance-sheet/page.tsx` | 553 | `displayMoney` | BalanceSheetPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/balance-sheet/page.tsx` | 557 | `displayMoney` | BalanceSheetPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/balance-sheet/page.tsx` | 567 | `displayMoney` | BalanceSheetPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/balance-sheet/page.tsx` | 571 | `displayMoney` | BalanceSheetPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/balance-sheet/page.tsx` | 580 | `displayMoney` | BalanceSheetPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/balance-sheet/page.tsx` | 584 | `displayMoney` | BalanceSheetPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/balance-sheet/page.tsx` | 596 | `displayMoney` | BalanceSheetPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/balance-sheet/page.tsx` | 600 | `displayMoney` | BalanceSheetPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/balance-sheet/page.tsx` | 609 | `displayMoney` | BalanceSheetPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/cash-flow/page.tsx` | 34 | `displayMoney` | formatCurrency | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/category-sales/page.tsx` | 25 | `displayMoney` | formatCurrency | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/daily-sales/page.tsx` | 24 | `displayMoney` | formatCurrency | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/day-book/page.tsx` | 44 | `displayMoney` | formatCurrency | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/expense-report/page.tsx` | 32 | `displayMoney` | formatCurrency | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/food-cost-analysis/page.tsx` | 36 | `displayMoney` | formatCurrency | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/general-ledger/page.tsx` | 48 | `displayMoney` | formatCurrency | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/item-profitability/page.tsx` | 27 | `displayMoney` | formatCurrency | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/item-profitability/page.tsx` | 101 | `toFixed` | ItemProfitabilityPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/item-profitability/page.tsx` | 132 | `toFixed` | ItemProfitabilityPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/item-velocity/page.tsx` | 25 | `displayMoney` | formatCurrency | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/job-card-profitability/page.tsx` | 38 | `displayMoney` | formatCurrency | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/margin-analysis/page.tsx` | 36 | `displayMoney` | formatCurrency | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/menu-performance/page.tsx` | 23 | `displayMoney` | formatCurrency | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/parts-usage/page.tsx` | 32 | `displayMoney` | formatCurrency | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/payment-collection/page.tsx` | 21 | `displayMoney` | formatCurrency | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/payment-collection/page.tsx` | 143 | `toFixed` | PaymentCollectionPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/peak-hours/page.tsx` | 33 | `displayMoney` | formatCurrency | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/profit-and-loss/page.tsx` | 44 | `toFixed` | formatVariancePercent | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/profit-and-loss/page.tsx` | 166 | `displayMoney` | renderVariance | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/profit-and-loss/page.tsx` | 322 | `displayMoney` | ProfitAndLossPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/profit-and-loss/page.tsx` | 327 | `displayMoney` | ProfitAndLossPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/profit-and-loss/page.tsx` | 348 | `displayMoney` | ProfitAndLossPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/profit-and-loss/page.tsx` | 351 | `displayMoney` | ProfitAndLossPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/profit-and-loss/page.tsx` | 364 | `displayMoney` | ProfitAndLossPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/profit-and-loss/page.tsx` | 369 | `displayMoney` | ProfitAndLossPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/profit-and-loss/page.tsx` | 436 | `displayMoney` | ProfitAndLossPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/profit-and-loss/page.tsx` | 441 | `displayMoney` | ProfitAndLossPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/profit-and-loss/page.tsx` | 463 | `displayMoney` | ProfitAndLossPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/profit-and-loss/page.tsx` | 466 | `displayMoney` | ProfitAndLossPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/profit-and-loss/page.tsx` | 479 | `displayMoney` | ProfitAndLossPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/profit-and-loss/page.tsx` | 484 | `displayMoney` | ProfitAndLossPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/profit-and-loss/page.tsx` | 515 | `displayMoney` | ProfitAndLossPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/profit-and-loss/page.tsx` | 520 | `displayMoney` | ProfitAndLossPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/profit-and-loss/page.tsx` | 532 | `displayMoney` | ProfitAndLossPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/purchase-by-supplier/page.tsx` | 22 | `displayMoney` | formatCurrency | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/purchase-by-supplier/page.tsx` | 106 | `toLocaleDateString` | PurchaseBySupplierPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/purchase-summary/page.tsx` | 20 | `displayMoney` | formatCurrency | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/sales-by-customer/page.tsx` | 25 | `displayMoney` | formatCurrency | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/sales-by-customer/page.tsx` | 132 | `toLocaleDateString` | SalesByCustomerPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/sales-by-item/page.tsx` | 26 | `displayMoney` | formatCurrency | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/sales-by-staff/page.tsx` | 184 | `displayMoney` | SalesByStaffPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/sales-by-staff/page.tsx` | 185 | `displayMoney` | SalesByStaffPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/sales-by-staff/page.tsx` | 186 | `displayMoney` | SalesByStaffPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/sales-pipeline/page.tsx` | 35 | `displayMoney` | formatCurrency | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/sales-pipeline/page.tsx` | 163 | `toFixed` | SalesPipelinePage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/sales-summary/page.tsx` | 29 | `displayMoney` | formatCurrency | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/saved/page.tsx` | 170 | `toLocaleDateString` | SavedReportsPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/service-revenue/page.tsx` | 26 | `displayMoney` | formatCurrency | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/shrinkage-report/page.tsx` | 40 | `displayMoney` | formatCurrency | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/shrinkage-report/page.tsx` | 150 | `toLocaleDateString` | ShrinkageReportPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/stock-balance/page.tsx` | 28 | `displayMoney` | formatCurrency | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/stock-movement/page.tsx` | 146 | `toLocaleDateString` | StockMovementPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/table-turnover/page.tsx` | 25 | `displayMoney` | formatCurrency | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/tax-report/page.tsx` | 32 | `displayMoney` | formatCurrency | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/technician-performance/page.tsx` | 24 | `displayMoney` | formatCurrency | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/trial-balance/page.tsx` | 37 | `displayMoney` | formatCurrency | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/vehicle-aging/page.tsx` | 45 | `displayMoney` | formatCurrency | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/vehicle-aging/page.tsx` | 249 | `toLocaleDateString` | VehicleAgingPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/warranty-tracker/page.tsx` | 42 | `displayMoney` | formatCurrency | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/warranty-tracker/page.tsx` | 184 | `toLocaleDateString` | WarrantyTrackerPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/waste-analysis/page.tsx` | 39 | `displayMoney` | formatCurrency | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/waste-analysis/page.tsx` | 132 | `toFixed` | WasteAnalysisPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/reports/waste-analysis/page.tsx` | 158 | `toLocaleDateString` | WasteAnalysisPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/settings/page.tsx` | 285 | `toLocaleDateString` | AccountingSettingsPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/accounting/settings/page.tsx` | 285 | `toLocaleDateString` | AccountingSettingsPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/appointments/page.tsx` | 139 | `Intl.DateTimeFormat` | AppointmentsPage | date-time | screen | planned: 2.7 adoption |
| `app/c/[slug]/appointments/page.tsx` | 441 | `toLocaleDateString` | AppointmentsPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/barcode/print/page.tsx` | 232 | `displayMoney` | BarcodePrintPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/customers/page.tsx` | 147 | `useDateFormat` | CustomersPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/customers/page.tsx` | 428 | `displayMoney` | CustomersPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/customers/page.tsx` | 491 | `displayMoney` | CustomersPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/customers/page.tsx` | 493 | `fDate` | CustomersPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/customers/page.tsx` | 534 | `displayMoney` | CustomersPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/customers/page.tsx` | 536 | `fDate` | CustomersPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/customers/page.tsx` | 574 | `displayMoney` | CustomersPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/customers/page.tsx` | 576 | `fDate` | CustomersPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/dashboard/page.tsx` | 26 | `useDateFormat` | ExpiringItemsWidget | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/dashboard/page.tsx` | 133 | `fDate` | ExpiringItemsWidget | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/allocations/page.tsx` | 103 | `displayMoney` | formatAmount | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/allocations/page.tsx` | 108 | `toLocaleDateString` | formatDate | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/allocations/page.tsx` | 223 | `formatDate` | DealerAllocationsPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/allocations/page.tsx` | 234 | `formatDate` | DealerAllocationsPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/dealers/[id]/page.tsx` | 421 | `displayMoney` | OverviewTab | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/dealers/[id]/page.tsx` | 440 | `displayMoney` | OverviewTab | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/dealers/[id]/page.tsx` | 453 | `toFixed` | OverviewTab | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/dealers/[id]/page.tsx` | 488 | `toLocaleString` | OverviewTab | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/dealers/[id]/page.tsx` | 489 | `toLocaleString` | OverviewTab | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/dealers/[id]/page.tsx` | 556 | `displayMoney` | InventoryTab | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/dealers/[id]/page.tsx` | 559 | `toLocaleDateString` | InventoryTab | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/dealers/[id]/page.tsx` | 613 | `displayMoney` | PaymentsTab | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/dealers/[id]/page.tsx` | 624 | `toLocaleDateString` | PaymentsTab | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/dealers/[id]/page.tsx` | 656 | `displayMoney` | StatementTab | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/dealers/[id]/page.tsx` | 668 | `displayMoney` | StatementTab | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/dealers/[id]/page.tsx` | 700 | `toLocaleDateString` | StatementTab | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/dealers/[id]/page.tsx` | 708 | `displayMoney` | StatementTab | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/dealers/[id]/page.tsx` | 711 | `displayMoney` | StatementTab | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/dealers/[id]/page.tsx` | 716 | `displayMoney` | StatementTab | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/dealers/page.tsx` | 82 | `displayMoney` | formatAmount | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/financing/page.tsx` | 153 | `toFixed` | FinancingOptionsPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/financing/page.tsx` | 153 | `toFixed` | FinancingOptionsPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/financing/page.tsx` | 155 | `toFixed` | FinancingOptionsPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/financing/page.tsx` | 167 | `toLocaleString` | FinancingOptionsPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/financing/page.tsx` | 167 | `toLocaleString` | FinancingOptionsPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/financing/page.tsx` | 169 | `toLocaleString` | FinancingOptionsPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/imports/[id]/page.tsx` | 324 | `formatImportMoney` | OverviewTab | money | screen | PM3 exclusion — untouched |
| `app/c/[slug]/dealership/imports/[id]/page.tsx` | 343 | `formatMoney` | OverviewTab | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/imports/[id]/page.tsx` | 403 | `formatMoney` | OverviewTab | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/imports/[id]/page.tsx` | 418 | `formatMoney` | OverviewTab | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/imports/[id]/page.tsx` | 426 | `formatMoney` | OverviewTab | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/imports/[id]/page.tsx` | 434 | `formatMoney` | OverviewTab | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/imports/[id]/page.tsx` | 444 | `formatMoney` | OverviewTab | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/imports/[id]/page.tsx` | 466 | `formatMoney` | OverviewTab | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/imports/[id]/page.tsx` | 471 | `formatMoney` | OverviewTab | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/imports/[id]/page.tsx` | 473 | `formatMoney` | OverviewTab | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/imports/[id]/page.tsx` | 476 | `formatMoney` | OverviewTab | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/imports/[id]/page.tsx` | 479 | `formatMoney` | OverviewTab | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/imports/[id]/page.tsx` | 506 | `toLocaleString` | OverviewTab | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/imports/[id]/page.tsx` | 507 | `toLocaleString` | OverviewTab | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/imports/[id]/page.tsx` | 620 | `toLocaleDateString` | DocumentsTab | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/imports/[id]/page.tsx` | 751 | `formatImportMoney` | ValueCard | money | screen | PM3 exclusion — untouched |
| `app/c/[slug]/dealership/imports/new/page.tsx` | 847 | `formatImportMoney` | NewImportPageInner | money | screen | PM3 exclusion — untouched |
| `app/c/[slug]/dealership/imports/new/page.tsx` | 854 | `formatMoney` | NewImportPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/imports/new/page.tsx` | 859 | `formatImportMoney` | NewImportPageInner | money | screen | PM3 exclusion — untouched |
| `app/c/[slug]/dealership/imports/new/page.tsx` | 859 | `formatImportMoney` | NewImportPageInner | money | screen | PM3 exclusion — untouched |
| `app/c/[slug]/dealership/imports/new/page.tsx` | 859 | `formatImportMoney` | NewImportPageInner | money | screen | PM3 exclusion — untouched |
| `app/c/[slug]/dealership/imports/new/page.tsx` | 859 | `formatImportMoney` | NewImportPageInner | money | screen | PM3 exclusion — untouched |
| `app/c/[slug]/dealership/imports/new/page.tsx` | 884 | `formatMoney` | NewImportPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/imports/new/page.tsx` | 893 | `formatMoney` | NewImportPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/imports/new/page.tsx` | 899 | `formatMoney` | NewImportPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/imports/new/page.tsx` | 907 | `formatMoney` | NewImportPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/imports/new/page.tsx` | 915 | `formatMoney` | NewImportPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/imports/new/page.tsx` | 919 | `formatMoney` | NewImportPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/imports/new/page.tsx` | 919 | `formatMoney` | NewImportPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/imports/new/page.tsx` | 919 | `formatMoney` | NewImportPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/imports/page.tsx` | 91 | `formatMoney` | formatAmount | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/imports/page.tsx` | 96 | `toLocaleDateString` | formatDate | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/imports/page.tsx` | 217 | `formatDate` | VehicleImportsPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/inventory/[id]/page.tsx` | 118 | `toFixed` | VehicleDetailPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/inventory/[id]/page.tsx` | 180 | `toLocaleString` | VehicleDetailPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/inventory/[id]/page.tsx` | 219 | `displayMoney` | VehicleDetailPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/inventory/[id]/page.tsx` | 225 | `displayMoney` | VehicleDetailPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/inventory/[id]/page.tsx` | 231 | `displayMoney` | VehicleDetailPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/inventory/page.tsx` | 272 | `toLocaleString` | VehicleInventoryPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/inventory/page.tsx` | 275 | `displayMoney` | VehicleInventoryPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/payments/page.tsx` | 102 | `displayMoney` | formatAmount | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/payments/page.tsx` | 107 | `toLocaleDateString` | formatDate | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/payments/page.tsx` | 254 | `formatDate` | DealerPaymentsPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/sales/page.tsx` | 209 | `toLocaleDateString` | VehicleSalesPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/sales/page.tsx` | 218 | `displayMoney` | VehicleSalesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/sales/page.tsx` | 221 | `displayMoney` | VehicleSalesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/sales/page.tsx` | 224 | `displayMoney` | VehicleSalesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/test-drives/page.tsx` | 214 | `toLocaleDateString` | TestDrivesPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/trade-ins/page.tsx` | 196 | `toLocaleString` | TradeInsPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/trade-ins/page.tsx` | 202 | `displayMoney` | TradeInsPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/trade-ins/page.tsx` | 205 | `displayMoney` | TradeInsPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/warranties/page.tsx` | 185 | `toLocaleDateString` | VehicleWarrantiesPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/dealership/warranties/page.tsx` | 189 | `toLocaleDateString` | VehicleWarrantiesPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/files/page.tsx` | 104 | `toFixed` | formatSize | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/files/page.tsx` | 105 | `toFixed` | formatSize | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/files/page.tsx` | 109 | `toLocaleDateString` | formatDate | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/files/page.tsx` | 1345 | `formatDate` | module | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/files/page.tsx` | 1567 | `formatDate` | module | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/hr/employee-advances/[id]/page.tsx` | 67 | `displayMoney` | fmt | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/hr/employee-advances/[id]/page.tsx` | 291 | `toLocaleDateString` | AdvanceDetailPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/hr/employee-advances/new/page.tsx` | 91 | `moneyText` | NewAdvancePageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/hr/employee-advances/new/page.tsx` | 92 | `moneyText` | NewAdvancePageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/hr/employee-advances/new/page.tsx` | 139 | `moneyText` | NewAdvancePageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/hr/employee-advances/page.tsx` | 42 | `displayMoney` | fmt | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/hr/employees/page.tsx` | 118 | `displayMoney` | formatAmount | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/hr/employees/page.tsx` | 659 | `moneyText` | EmployeesPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/hr/payroll-runs/[id]/page.tsx` | 45 | `displayMoney` | fmt | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/hr/payroll-runs/page.tsx` | 41 | `displayMoney` | fmt | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/hr/salary-components/page.tsx` | 327 | `displayMoney` | SalaryComponentsPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/hr/salary-components/page.tsx` | 535 | `moneyText` | SalaryComponentsPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/hr/salary-components/page.tsx` | 725 | `displayMoney` | SalaryComponentsPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/hr/salary-components/page.tsx` | 792 | `toLocaleDateString` | SalaryComponentsPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/hr/salary-slips/[id]/page.tsx` | 57 | `displayMoney` | fmt | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/hr/salary-slips/page.tsx` | 38 | `displayMoney` | formatAmount | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/insurance-companies/page.tsx` | 257 | `toLocaleString` | InsuranceCompaniesPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/insurance-estimates/[id]/page.tsx` | 195 | `useDateFormat` | InsuranceEstimateDetailPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/insurance-estimates/[id]/page.tsx` | 1907 | `toFixed` | InsuranceEstimateDetailPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/insurance-estimates/[id]/page.tsx` | 1933 | `fDateTime` | InsuranceEstimateDetailPage | date-time | screen | planned: 2.7 adoption |
| `app/c/[slug]/insurance-estimates/[id]/page.tsx` | 2042 | `toLocaleString` | InsuranceEstimateDetailPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/insurance-estimates/[id]/page.tsx` | 2283 | `toFixed` | InsuranceEstimateDetailPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/insurance-estimates/[id]/page.tsx` | 2286 | `toFixed` | InsuranceEstimateDetailPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/insurance-estimates/[id]/page.tsx` | 2297 | `toFixed` | InsuranceEstimateDetailPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/insurance-estimates/[id]/page.tsx` | 2307 | `moneyText` | InsuranceEstimateDetailPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/insurance-estimates/[id]/page.tsx` | 2310 | `moneyText` | InsuranceEstimateDetailPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/insurance-estimates/[id]/page.tsx` | 2321 | `displayMoney` | InsuranceEstimateDetailPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/insurance-estimates/[id]/page.tsx` | 2325 | `toLocaleString` | InsuranceEstimateDetailPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/insurance-estimates/[id]/page.tsx` | 2403 | `moneyText` | InsuranceEstimateDetailPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/insurance-estimates/[id]/page.tsx` | 2403 | `moneyText` | InsuranceEstimateDetailPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/insurance-estimates/[id]/page.tsx` | 2404 | `moneyText` | InsuranceEstimateDetailPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/insurance-estimates/[id]/page.tsx` | 2420 | `toLocaleString` | InsuranceEstimateDetailPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/insurance-estimates/[id]/page.tsx` | 2630 | `toFixed` | InsuranceEstimateDetailPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/insurance-estimates/[id]/page.tsx` | 2633 | `toFixed` | InsuranceEstimateDetailPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/insurance-estimates/[id]/page.tsx` | 2644 | `toFixed` | InsuranceEstimateDetailPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/insurance-estimates/[id]/page.tsx` | 2654 | `moneyText` | InsuranceEstimateDetailPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/insurance-estimates/[id]/page.tsx` | 2657 | `moneyText` | InsuranceEstimateDetailPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/insurance-estimates/[id]/page.tsx` | 2668 | `displayMoney` | InsuranceEstimateDetailPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/insurance-estimates/[id]/page.tsx` | 2672 | `toLocaleString` | InsuranceEstimateDetailPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/insurance-estimates/[id]/page.tsx` | 2747 | `moneyText` | InsuranceEstimateDetailPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/insurance-estimates/[id]/page.tsx` | 2753 | `moneyText` | InsuranceEstimateDetailPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/insurance-estimates/[id]/page.tsx` | 2754 | `moneyText` | InsuranceEstimateDetailPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/insurance-estimates/[id]/page.tsx` | 2771 | `toLocaleString` | InsuranceEstimateDetailPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/insurance-estimates/[id]/page.tsx` | 2941 | `fDate` | InsuranceEstimateDetailPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/insurance-estimates/[id]/page.tsx` | 2947 | `toLocaleString` | InsuranceEstimateDetailPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/insurance-estimates/[id]/page.tsx` | 3149 | `fDateTime` | InsuranceEstimateDetailPage | date-time | screen | planned: 2.7 adoption |
| `app/c/[slug]/insurance-estimates/page.tsx` | 307 | `toLocaleString` | InsuranceEstimatesPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/insurance-estimates/page.tsx` | 312 | `toLocaleString` | InsuranceEstimatesPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/items/bulk-price-update/page.tsx` | 261 | `displayMoney` | BulkPriceUpdatePageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/items/bulk-price-update/page.tsx` | 263 | `displayMoney` | BulkPriceUpdatePageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/items/bulk-price-update/page.tsx` | 265 | `displayMoney` | BulkPriceUpdatePageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/items/bulk-price-update/page.tsx` | 267 | `displayMoney` | BulkPriceUpdatePageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/items/page.tsx` | 661 | `displayMoney` | ItemsPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/items/page.tsx` | 662 | `displayMoney` | ItemsPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/items/page.tsx` | 681 | `toFixed` | ItemsPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/items/page.tsx` | 698 | `toFixed` | ItemsPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/items/page.tsx` | 710 | `toFixed` | ItemsPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/items/page.tsx` | 728 | `toLocaleDateString` | ItemsPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/items/page.tsx` | 824 | `toFixed` | ItemsPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/items/page.tsx` | 828 | `toFixed` | ItemsPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/items/page.tsx` | 833 | `toFixed` | ItemsPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/items/page.tsx` | 890 | `toFixed` | ItemsPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/items/page.tsx` | 943 | `toFixed` | ItemsPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/items/page.tsx` | 1000 | `toFixed` | ItemsPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/items/page.tsx` | 1004 | `toFixed` | ItemsPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/items/page.tsx` | 1013 | `toFixed` | ItemsPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/items/serial-numbers/[itemId]/page.tsx` | 392 | `toLocaleDateString` | formatDate | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/items/serial-numbers/[itemId]/page.tsx` | 747 | `formatDate` | ItemSerialNumbersPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/items/serial-numbers/[itemId]/page.tsx` | 751 | `formatDate` | ItemSerialNumbersPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/items/serial-numbers/[itemId]/page.tsx` | 755 | `formatDate` | ItemSerialNumbersPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/items/serial-numbers/[itemId]/page.tsx` | 771 | `formatDate` | ItemSerialNumbersPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/layaways/[id]/page.tsx` | 82 | `useDateFormat` | LayawayDetailPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/layaways/[id]/page.tsx` | 157 | `displayMoney` | handleAddPayment | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/layaways/[id]/page.tsx` | 177 | `displayMoney` | handleAddPayment | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/layaways/[id]/page.tsx` | 302 | `fDateTime` | LayawayDetailPageInner | date-time | screen | planned: 2.7 adoption |
| `app/c/[slug]/layaways/[id]/page.tsx` | 315 | `fDate` | LayawayDetailPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/layaways/[id]/page.tsx` | 337 | `toFixed` | LayawayDetailPageInner | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/layaways/[id]/page.tsx` | 338 | `displayMoney` | LayawayDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/layaways/[id]/page.tsx` | 339 | `displayMoney` | LayawayDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/layaways/[id]/page.tsx` | 362 | `fDateTime` | LayawayDetailPageInner | date-time | screen | planned: 2.7 adoption |
| `app/c/[slug]/layaways/[id]/page.tsx` | 364 | `displayMoney` | LayawayDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/layaways/[id]/page.tsx` | 378 | `fDateTime` | LayawayDetailPageInner | date-time | screen | planned: 2.7 adoption |
| `app/c/[slug]/layaways/[id]/page.tsx` | 389 | `displayMoney` | LayawayDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/layaways/[id]/page.tsx` | 390 | `displayMoney` | LayawayDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/layaways/[id]/page.tsx` | 391 | `displayMoney` | LayawayDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/layaways/[id]/page.tsx` | 392 | `displayMoney` | LayawayDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/layaways/[id]/page.tsx` | 393 | `displayMoney` | LayawayDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/layaways/[id]/page.tsx` | 396 | `moneyText` | LayawayDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/layaways/[id]/page.tsx` | 413 | `fDate` | LayawayDetailPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/layaways/[id]/page.tsx` | 425 | `displayMoney` | LayawayDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/layaways/[id]/page.tsx` | 441 | `moneyText` | LayawayDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/layaways/[id]/page.tsx` | 443 | `displayMoney` | LayawayDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/layaways/[id]/page.tsx` | 462 | `displayMoney` | LayawayDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/layaways/[id]/page.tsx` | 470 | `displayMoney` | LayawayDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/layaways/[id]/page.tsx` | 471 | `displayMoney` | LayawayDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/layaways/[id]/page.tsx` | 512 | `moneyText` | LayawayDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/layaways/page.tsx` | 67 | `useDateFormat` | LayawaysPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/layaways/page.tsx` | 192 | `displayMoney` | LayawaysPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/layaways/page.tsx` | 195 | `displayMoney` | LayawaysPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/layaways/page.tsx` | 200 | `displayMoney` | LayawaysPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/layaways/page.tsx` | 216 | `fDate` | LayawaysPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/layaways/page.tsx` | 225 | `fDateTime` | LayawaysPageInner | date-time | screen | planned: 2.7 adoption |
| `app/c/[slug]/locked/page.tsx` | 20 | `toFixed` | formatBytes | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/my/advances/page.tsx` | 42 | `displayMoney` | fmt | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/my/advances/page.tsx` | 155 | `toLocaleDateString` | MyAdvancesPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/my/advances/page.tsx` | 197 | `moneyText` | MyAdvancesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/my/commissions/page.tsx` | 25 | `displayMoney` | fmt | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/my/commissions/page.tsx` | 91 | `toLocaleDateString` | MyCommissionsPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/my/salary-slips/[id]/page.tsx` | 47 | `displayMoney` | fmt | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/my/salary-slips/page.tsx` | 28 | `displayMoney` | fmt | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/pos/__tests__/receipt-i18n.test.tsx` | 518 | `Intl.DateTimeFormat` | dateOf | date-time | receipt | test |
| `app/c/[slug]/pos/__tests__/receipt-i18n.test.tsx` | 530 | `toLocaleString` | module | number | receipt | test |
| `app/c/[slug]/pos/daily-summary/page.tsx` | 135 | `toLocaleTimeString` | formatTime | time | screen | planned: 2.7 adoption |
| `app/c/[slug]/pos/daily-summary/page.tsx` | 190 | `displayMoney` | DailySummaryPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/pos/daily-summary/page.tsx` | 198 | `displayMoney` | DailySummaryPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/pos/daily-summary/page.tsx` | 206 | `displayMoney` | DailySummaryPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/pos/daily-summary/page.tsx` | 225 | `displayMoney` | DailySummaryPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/pos/daily-summary/page.tsx` | 255 | `displayMoney` | DailySummaryPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/pos/daily-summary/page.tsx` | 258 | `displayMoney` | DailySummaryPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/pos/daily-summary/page.tsx` | 261 | `displayMoney` | DailySummaryPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/pos/daily-summary/page.tsx` | 267 | `displayMoney` | DailySummaryPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/pos/daily-summary/page.tsx` | 321 | `formatTime` | DailySummaryPage | time | screen | planned: 2.7 adoption |
| `app/c/[slug]/pos/daily-summary/page.tsx` | 321 | `formatTime` | DailySummaryPage | time | screen | planned: 2.7 adoption |
| `app/c/[slug]/pos/daily-summary/page.tsx` | 328 | `displayMoney` | DailySummaryPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/pos/daily-summary/page.tsx` | 340 | `displayMoney` | DailySummaryPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/pos/daily-summary/page.tsx` | 365 | `displayMoney` | DailySummaryPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/pos/daily-summary/page.tsx` | 366 | `displayMoney` | DailySummaryPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/pos/daily-summary/page.tsx` | 367 | `displayMoney` | DailySummaryPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/pos/daily-summary/page.tsx` | 372 | `displayMoney` | DailySummaryPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/pos/page.tsx` | 1127 | `displayMoney` | handleSaleSuccess | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/pos/page.tsx` | 2373 | `moneyText` | buildSaleRequestBody | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/pos/page.tsx` | 2391 | `moneyText` | buildSaleRequestBody | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/pos/page.tsx` | 2392 | `moneyText` | buildSaleRequestBody | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/pos/page.tsx` | 2401 | `moneyText` | buildSaleRequestBody | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/pos/page.tsx` | 2406 | `moneyText` | buildSaleRequestBody | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/pos/page.tsx` | 2407 | `moneyText` | buildSaleRequestBody | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/pos/page.tsx` | 2410 | `moneyText` | buildSaleRequestBody | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/pos/page.tsx` | 2479 | `moneyText` | buildRefundTenders | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/pos/page.tsx` | 2714 | `displayMoney` | completeSale | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/pos/page.tsx` | 2715 | `displayMoney` | completeSale | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/pos/page.tsx` | 2912 | `toFixed` | printReceiptForSale | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/pos/page.tsx` | 2920 | `displayMoney` | printReceiptForSale | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/pos/page.tsx` | 2921 | `displayMoney` | printReceiptForSale | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/pos/page.tsx` | 2923 | `displayMoney` | printReceiptForSale | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/pos/page.tsx` | 2933 | `displayMoney` | printReceiptForSale | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/pos/page.tsx` | 2942 | `displayMoney` | printReceiptForSale | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/pos/page.tsx` | 2949 | `moneyText` | printReceiptForSale | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/pos/page.tsx` | 2972 | `displayMoney` | printReceiptForSale | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/pos/page.tsx` | 2973 | `displayMoney` | printReceiptForSale | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/pos/page.tsx` | 2974 | `displayMoney` | printReceiptForSale | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/pos/page.tsx` | 2975 | `displayMoney` | printReceiptForSale | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/purchase-requisitions/[id]/page.tsx` | 424 | `formatDate` | PurchaseRequisitionDetailPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/purchase-requisitions/[id]/page.tsx` | 493 | `formatDate` | PurchaseRequisitionDetailPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/purchase-requisitions/[id]/page.tsx` | 642 | `displayMoney` | PurchaseRequisitionDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/purchase-requisitions/[id]/page.tsx` | 643 | `displayMoney` | PurchaseRequisitionDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/purchase-requisitions/[id]/page.tsx` | 653 | `displayMoney` | PurchaseRequisitionDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/purchase-requisitions/[id]/page.tsx` | 666 | `formatDate` | PurchaseRequisitionDetailPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/purchase-requisitions/page.tsx` | 201 | `formatDate` | PurchaseRequisitionsPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/purchase-requisitions/page.tsx` | 202 | `displayMoney` | PurchaseRequisitionsPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/purchase-requisitions/page.tsx` | 203 | `formatDate` | PurchaseRequisitionsPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/purchases/page.tsx` | 549 | `formatDate` | PurchasesPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/purchases/page.tsx` | 567 | `displayMoney` | PurchasesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/purchases/page.tsx` | 572 | `displayMoney` | PurchasesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/reports/aged-payables/page.tsx` | 138 | `displayMoney` | AgedPayablesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/reports/aged-payables/page.tsx` | 142 | `displayMoney` | AgedPayablesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/reports/aged-payables/page.tsx` | 146 | `displayMoney` | AgedPayablesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/reports/aged-payables/page.tsx` | 150 | `displayMoney` | AgedPayablesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/reports/aged-payables/page.tsx` | 154 | `displayMoney` | AgedPayablesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/reports/aged-payables/page.tsx` | 194 | `displayMoney` | AgedPayablesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/reports/aged-payables/page.tsx` | 195 | `displayMoney` | AgedPayablesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/reports/aged-payables/page.tsx` | 196 | `displayMoney` | AgedPayablesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/reports/aged-payables/page.tsx` | 197 | `displayMoney` | AgedPayablesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/reports/aged-payables/page.tsx` | 198 | `displayMoney` | AgedPayablesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/reports/aged-payables/page.tsx` | 204 | `displayMoney` | AgedPayablesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/reports/aged-payables/page.tsx` | 205 | `displayMoney` | AgedPayablesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/reports/aged-payables/page.tsx` | 206 | `displayMoney` | AgedPayablesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/reports/aged-payables/page.tsx` | 207 | `displayMoney` | AgedPayablesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/reports/aged-payables/page.tsx` | 208 | `displayMoney` | AgedPayablesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/reports/supplier-performance/page.tsx` | 123 | `displayMoney` | SupplierPerformancePage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/reports/supplier-performance/page.tsx` | 127 | `displayMoney` | SupplierPerformancePage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/reports/supplier-performance/page.tsx` | 131 | `displayMoney` | SupplierPerformancePage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/reports/supplier-performance/page.tsx` | 169 | `displayMoney` | SupplierPerformancePage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/reports/supplier-performance/page.tsx` | 171 | `displayMoney` | SupplierPerformancePage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/reports/supplier-performance/page.tsx` | 174 | `displayMoney` | SupplierPerformancePage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/deliveries/page.tsx` | 179 | `displayMoney` | DeliveriesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/deliveries/page.tsx` | 182 | `toLocaleTimeString` | DeliveriesPage | time | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/modifiers/[groupId]/page.tsx` | 281 | `moneyText` | handleEditModifier | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/modifiers/[groupId]/page.tsx` | 739 | `displayMoney` | ModifierGroupDetailPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/modifiers/[groupId]/page.tsx` | 856 | `displayMoney` | ModifierGroupDetailPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/modifiers/[groupId]/page.tsx` | 923 | `moneyText` | ModifierGroupDetailPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/modifiers/page.tsx` | 329 | `moneyText` | handleEditModifier | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/modifiers/page.tsx` | 690 | `displayMoney` | ModifierGroupsPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/modifiers/page.tsx` | 899 | `moneyText` | ModifierGroupsPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/orders/page.tsx` | 383 | `displayMoney` | RestaurantOrdersPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/orders/page.tsx` | 396 | `toLocaleDateString` | RestaurantOrdersPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/orders/page.tsx` | 397 | `toLocaleTimeString` | RestaurantOrdersPage | time | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/recipes/[id]/page.tsx` | 482 | `displayMoney` | RecipeDetailPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/recipes/[id]/page.tsx` | 500 | `toFixed` | RecipeDetailPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/recipes/[id]/page.tsx` | 508 | `displayMoney` | RecipeDetailPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/recipes/[id]/page.tsx` | 585 | `toFixed` | RecipeDetailPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/recipes/[id]/page.tsx` | 591 | `toFixed` | RecipeDetailPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/recipes/[id]/page.tsx` | 594 | `displayMoney` | RecipeDetailPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/recipes/[id]/page.tsx` | 597 | `displayMoney` | RecipeDetailPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/recipes/[id]/page.tsx` | 621 | `displayMoney` | RecipeDetailPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/recipes/[id]/page.tsx` | 800 | `displayMoney` | RecipeDetailPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/recipes/[id]/page.tsx` | 863 | `moneyText` | RecipeDetailPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/recipes/[id]/page.tsx` | 874 | `displayMoney` | RecipeDetailPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/recipes/[id]/page.tsx` | 880 | `displayMoney` | RecipeDetailPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/recipes/page.tsx` | 253 | `displayMoney` | RecipesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/recipes/page.tsx` | 265 | `toFixed` | RecipesPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/reservations/page.tsx` | 141 | `toLocaleDateString` | formatDate | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/reservations/page.tsx` | 311 | `formatDate` | handleCancelClick | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/reservations/page.tsx` | 311 | `formatTime` | handleCancelClick | time | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/reservations/page.tsx` | 620 | `formatDate` | ReservationsPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/reservations/page.tsx` | 624 | `formatTime` | ReservationsPageInner | time | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/reservations/page.tsx` | 751 | `toLocaleDateString` | ReservationsPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/reservations/page.tsx` | 753 | `toLocaleDateString` | ReservationsPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/reservations/page.tsx` | 780 | `toLocaleDateString` | ReservationsPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/reservations/page.tsx` | 797 | `formatTime` | ReservationsPageInner | time | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/reservations/page.tsx` | 819 | `formatTime` | ReservationsPageInner | time | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/reservations/page.tsx` | 1076 | `formatDate` | ReservationsPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/reservations/page.tsx` | 1083 | `formatTime` | ReservationsPageInner | time | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/reservations/page.tsx` | 1145 | `toLocaleString` | ReservationsPageInner | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/reservations/page.tsx` | 1224 | `toLocaleString` | ReservationsPageInner | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/reservations/page.tsx` | 1226 | `toLocaleString` | ReservationsPageInner | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/waitstaff/page.tsx` | 436 | `displayMoney` | WaitstaffPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/waitstaff/page.tsx` | 481 | `displayMoney` | WaitstaffPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/waitstaff/page.tsx` | 533 | `displayMoney` | WaitstaffPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/waitstaff/page.tsx` | 590 | `displayMoney` | WaitstaffPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/waitstaff/page.tsx` | 732 | `displayMoney` | WaitstaffPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/waitstaff/page.tsx` | 786 | `displayMoney` | WaitstaffPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/waste-log/page.tsx` | 298 | `toLocaleString` | formatDateTime | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/waste-log/page.tsx` | 372 | `displayMoney` | WasteLogPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/waste-log/page.tsx` | 385 | `displayMoney` | WasteLogPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/waste-log/page.tsx` | 395 | `displayMoney` | WasteLogPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/waste-log/page.tsx` | 490 | `formatDateTime` | WasteLogPage | date-time | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/waste-log/page.tsx` | 501 | `toFixed` | WasteLogPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/waste-log/page.tsx` | 509 | `displayMoney` | WasteLogPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/restaurant/waste-log/page.tsx` | 595 | `displayMoney` | WasteLogPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/sales/page.tsx` | 174 | `useDateFormat` | SalesPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/sales/page.tsx` | 476 | `fDateTime` | SalesPage | date-time | screen | planned: 2.7 adoption |
| `app/c/[slug]/sales/page.tsx` | 499 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/sales/page.tsx` | 503 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/sales/page.tsx` | 603 | `toFixed` | SalesPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/sales/page.tsx` | 604 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/sales/page.tsx` | 605 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/sales/page.tsx` | 612 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/sales/page.tsx` | 617 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/sales/page.tsx` | 623 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/sales/page.tsx` | 628 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/sales/page.tsx` | 632 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/sales/page.tsx` | 637 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/sales/page.tsx` | 700 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/sales/page.tsx` | 704 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/sales/page.tsx` | 708 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/sales/page.tsx` | 728 | `fDateTime` | SalesPage | date-time | screen | planned: 2.7 adoption |
| `app/c/[slug]/sales/page.tsx` | 731 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/sales/page.tsx` | 744 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/sales/page.tsx` | 846 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/sales/page.tsx` | 921 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/sales/page.tsx` | 927 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/sales/page.tsx` | 932 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/sales/page.tsx` | 940 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/sales/page.tsx` | 975 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/sales/page.tsx` | 995 | `displayMoney` | SalesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/serial-numbers/page.tsx` | 110 | `toLocaleDateString` | formatDate | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/serial-numbers/page.tsx` | 119 | `toLocaleDateString` | formatDateTime | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/serial-numbers/page.tsx` | 456 | `formatDate` | SerialNumbersPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/serial-numbers/page.tsx` | 459 | `formatDate` | SerialNumbersPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/serial-numbers/page.tsx` | 496 | `formatDateTime` | SerialNumbersPage | date-time | screen | planned: 2.7 adoption |
| `app/c/[slug]/service-types/page.tsx` | 343 | `toFixed` | ServiceTypesPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/service-types/page.tsx` | 346 | `displayMoney` | ServiceTypesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/service-types/page.tsx` | 349 | `displayMoney` | ServiceTypesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/service-types/page.tsx` | 420 | `toFixed` | ServiceTypesPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/service-types/page.tsx` | 423 | `displayMoney` | ServiceTypesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/service-types/page.tsx` | 426 | `displayMoney` | ServiceTypesPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/ai-logs/page.tsx` | 245 | `toLocaleString` | formatDate | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/ai-logs/page.tsx` | 583 | `formatDate` | AILogsPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/ai-logs/page.tsx` | 585 | `formatDate` | AILogsPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/commissions/page.tsx` | 1047 | `toLocaleDateString` | formatDate | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/commissions/page.tsx` | 1055 | `displayMoney` | formatAmount | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/commissions/page.tsx` | 1218 | `formatDate` | CommissionsTab | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/commissions/page.tsx` | 1634 | `toLocaleDateString` | formatDate | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/commissions/page.tsx` | 1642 | `displayMoney` | formatAmount | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/commissions/page.tsx` | 1742 | `formatDate` | PayoutsTab | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/commissions/page.tsx` | 1742 | `formatDate` | PayoutsTab | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/commissions/page.tsx` | 1762 | `formatDate` | PayoutsTab | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/commissions/page.tsx` | 2021 | `formatDate` | PayoutsTab | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/commissions/page.tsx` | 2021 | `formatDate` | PayoutsTab | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/commissions/page.tsx` | 2081 | `formatDate` | PayoutsTab | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/gift-cards/page.tsx` | 73 | `toLocaleDateString` | formatDate | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/gift-cards/page.tsx` | 81 | `toLocaleString` | formatDateTime | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/gift-cards/page.tsx` | 374 | `displayMoney` | handleReload | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/gift-cards/page.tsx` | 464 | `displayMoney` | GiftCardsPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/gift-cards/page.tsx` | 468 | `displayMoney` | GiftCardsPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/gift-cards/page.tsx` | 477 | `formatDate` | GiftCardsPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/gift-cards/page.tsx` | 626 | `moneyText` | GiftCardsPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/gift-cards/page.tsx` | 756 | `displayMoney` | GiftCardsPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/gift-cards/page.tsx` | 762 | `displayMoney` | GiftCardsPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/gift-cards/page.tsx` | 770 | `formatDate` | GiftCardsPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/gift-cards/page.tsx` | 790 | `formatDateTime` | GiftCardsPageInner | date-time | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/gift-cards/page.tsx` | 824 | `displayMoney` | GiftCardsPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/gift-cards/page.tsx` | 828 | `displayMoney` | GiftCardsPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/gift-cards/page.tsx` | 834 | `formatDateTime` | GiftCardsPageInner | date-time | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/gift-cards/page.tsx` | 889 | `displayMoney` | GiftCardsPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/gift-cards/page.tsx` | 904 | `moneyText` | GiftCardsPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/gift-cards/page.tsx` | 914 | `displayMoney` | GiftCardsPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/import-export/page.tsx` | 327 | `toLocaleDateString` | ImportExportSettingsPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/import-export/page.tsx` | 328 | `toLocaleTimeString` | ImportExportSettingsPage | time | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/labor-guides/page.tsx` | 554 | `toFixed` | LaborGuidesPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/notifications/page.tsx` | 190 | `toLocaleString` | NotificationsPageInner | number | sms-email | planned: 2.7 adoption |
| `app/c/[slug]/settings/notifications/page.tsx` | 190 | `toLocaleString` | NotificationsPageInner | number | sms-email | planned: 2.7 adoption |
| `app/c/[slug]/settings/notifications/page.tsx` | 191 | `toFixed` | NotificationsPageInner | number | sms-email | planned: 2.7 adoption |
| `app/c/[slug]/settings/notifications/page.tsx` | 202 | `toLocaleString` | NotificationsPageInner | number | sms-email | planned: 2.7 adoption |
| `app/c/[slug]/settings/notifications/page.tsx` | 202 | `toLocaleString` | NotificationsPageInner | number | sms-email | planned: 2.7 adoption |
| `app/c/[slug]/settings/notifications/page.tsx` | 203 | `toFixed` | NotificationsPageInner | number | sms-email | planned: 2.7 adoption |
| `app/c/[slug]/settings/notifications/page.tsx` | 221 | `toLocaleString` | NotificationsPageInner | number | sms-email | planned: 2.7 adoption |
| `app/c/[slug]/settings/notifications/page.tsx` | 221 | `toLocaleString` | NotificationsPageInner | number | sms-email | planned: 2.7 adoption |
| `app/c/[slug]/settings/notifications/page.tsx` | 222 | `toFixed` | NotificationsPageInner | number | sms-email | planned: 2.7 adoption |
| `app/c/[slug]/settings/notifications/page.tsx` | 233 | `toLocaleString` | NotificationsPageInner | number | sms-email | planned: 2.7 adoption |
| `app/c/[slug]/settings/notifications/page.tsx` | 233 | `toLocaleString` | NotificationsPageInner | number | sms-email | planned: 2.7 adoption |
| `app/c/[slug]/settings/notifications/page.tsx` | 234 | `toFixed` | NotificationsPageInner | number | sms-email | planned: 2.7 adoption |
| `app/c/[slug]/settings/notifications/sms-log/page.tsx` | 101 | `toLocaleString` | formatDate | number | sms-email | planned: 2.7 adoption |
| `app/c/[slug]/settings/notifications/sms-log/page.tsx` | 212 | `formatDate` | SmsLogPageInner | date | sms-email | planned: 2.7 adoption |
| `app/c/[slug]/settings/notifications/sms-log/page.tsx` | 275 | `formatDate` | SmsLogPageInner | date | sms-email | planned: 2.7 adoption |
| `app/c/[slug]/settings/payment-connectors/PaymentConnectorsClient.tsx` | 534 | `toLocaleString` | ProviderCard | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/staff/page.tsx` | 470 | `toLocaleDateString` | formatDate | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/staff/page.tsx` | 479 | `toLocaleString` | formatDateTime | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/staff/page.tsx` | 646 | `formatDate` | StaffPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/staff/page.tsx` | 750 | `formatDate` | StaffPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/staff/page.tsx` | 762 | `formatDateTime` | StaffPage | date-time | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/system-audit/page.tsx` | 388 | `toLocaleString` | SystemAuditPageInner | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/system-audit/page.tsx` | 474 | `toLocaleString` | SystemAuditPageInner | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/system-audit/page.tsx` | 576 | `toLocaleDateString` | SystemAuditPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/warehouses/[id]/stock/page.tsx` | 365 | `toFixed` | WarehouseStockPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/warehouses/[id]/stock/page.tsx` | 372 | `toFixed` | WarehouseStockPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/warehouses/[id]/stock/page.tsx` | 460 | `toFixed` | WarehouseStockPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/warehouses/[id]/stock/page.tsx` | 483 | `toFixed` | WarehouseStockPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/settings/warehouses/[id]/stock/page.tsx` | 484 | `toFixed` | WarehouseStockPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/setup/_components/StepBusinessProfile.tsx` | 308 | `toLocaleDateString` | StepBusinessProfile | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/setup/_components/StepReview.tsx` | 184 | `toLocaleDateString` | StepReview | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/setup/_components/StepReview.tsx` | 184 | `toLocaleDateString` | StepReview | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/setup/_components/StepReview.tsx` | 193 | `toLocaleDateString` | StepReview | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/setup/_components/StepReview.tsx` | 197 | `toLocaleDateString` | StepReview | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/stock-movements/page.tsx` | 134 | `toLocaleDateString` | formatDate | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/stock-movements/page.tsx` | 282 | `formatDate` | StockMovementsPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/stock-movements/page.tsx` | 305 | `toLocaleString` | StockMovementsPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/stock-takes/[id]/page.tsx` | 269 | `displayMoney` | StockTakeDetailPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/stock-takes/[id]/page.tsx` | 272 | `formatDate` | StockTakeDetailPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/stock-takes/[id]/page.tsx` | 273 | `formatDate` | StockTakeDetailPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/stock-takes/[id]/page.tsx` | 334 | `displayMoney` | StockTakeDetailPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/stock-takes/[id]/page.tsx` | 339 | `displayMoney` | StockTakeDetailPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/stock-takes/page.tsx` | 255 | `formatDate` | StockTakesPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/stock-transfers/[id]/page.tsx` | 160 | `toLocaleString` | formatDate | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/stock-transfers/[id]/page.tsx` | 203 | `formatDate` | StockTransferDetailPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/stock-transfers/[id]/page.tsx` | 248 | `formatDate` | StockTransferDetailPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/stock-transfers/[id]/page.tsx` | 254 | `formatDate` | StockTransferDetailPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/stock-transfers/[id]/page.tsx` | 260 | `formatDate` | StockTransferDetailPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/stock-transfers/[id]/page.tsx` | 307 | `toFixed` | StockTransferDetailPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/stock-transfers/[id]/page.tsx` | 312 | `toFixed` | StockTransferDetailPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/stock-transfers/[id]/page.tsx` | 469 | `toFixed` | StockTransferDetailPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/stock-transfers/new/page.tsx` | 312 | `toFixed` | NewStockTransferPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/stock-transfers/new/page.tsx` | 341 | `toFixed` | NewStockTransferPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/stock-transfers/page.tsx` | 97 | `toLocaleDateString` | formatDate | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/stock-transfers/page.tsx` | 203 | `formatDate` | StockTransfersPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/stock/departments/page.tsx` | 114 | `displayMoney` | DepartmentsPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/stock/departments/page.tsx` | 150 | `displayMoney` | DepartmentsPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/stock/reorder-dashboard/page.tsx` | 189 | `displayMoney` | ReorderDashboardPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/stock/reorder-dashboard/page.tsx` | 219 | `displayMoney` | ReorderDashboardPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/stock/reorder-dashboard/page.tsx` | 260 | `displayMoney` | ReorderDashboardPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/stock/temperature-zones/page.tsx` | 286 | `toFixed` | TemperatureZonesPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/stock/temperature-zones/page.tsx` | 296 | `toLocaleDateString` | TemperatureZonesPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/supplier-quotations/[id]/page.tsx` | 293 | `formatDate` | SupplierQuotationDetailPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/supplier-quotations/[id]/page.tsx` | 311 | `formatDate` | SupplierQuotationDetailPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/supplier-quotations/[id]/page.tsx` | 318 | `displayMoney` | SupplierQuotationDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/supplier-quotations/[id]/page.tsx` | 438 | `displayMoney` | SupplierQuotationDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/supplier-quotations/[id]/page.tsx` | 439 | `displayMoney` | SupplierQuotationDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/supplier-quotations/[id]/page.tsx` | 440 | `displayMoney` | SupplierQuotationDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/supplier-quotations/[id]/page.tsx` | 450 | `displayMoney` | SupplierQuotationDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/supplier-quotations/[id]/page.tsx` | 455 | `displayMoney` | SupplierQuotationDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/supplier-quotations/[id]/page.tsx` | 460 | `displayMoney` | SupplierQuotationDetailPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/supplier-quotations/compare/page.tsx` | 142 | `displayMoney` | QuotationComparePageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/supplier-quotations/compare/page.tsx` | 145 | `displayMoney` | QuotationComparePageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/supplier-quotations/compare/page.tsx` | 168 | `displayMoney` | QuotationComparePageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/supplier-quotations/page.tsx` | 251 | `formatDate` | SupplierQuotationsPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/supplier-quotations/page.tsx` | 253 | `displayMoney` | SupplierQuotationsPageInner | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/supplier-quotations/page.tsx` | 254 | `formatDate` | SupplierQuotationsPageInner | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/suppliers/page.tsx` | 238 | `toLocaleString` | formatDate | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/suppliers/page.tsx` | 383 | `displayMoney` | SuppliersPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/suppliers/page.tsx` | 474 | `displayMoney` | SuppliersPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/suppliers/page.tsx` | 525 | `formatDate` | SuppliersPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/suppliers/page.tsx` | 536 | `displayMoney` | SuppliersPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/suppliers/page.tsx` | 540 | `displayMoney` | SuppliersPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/suppliers/page.tsx` | 543 | `displayMoney` | SuppliersPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/suppliers/page.tsx` | 641 | `displayMoney` | SuppliersPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/suppliers/page.tsx` | 644 | `toFixed` | SuppliersPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/suppliers/page.tsx` | 647 | `toLocaleDateString` | SuppliersPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/vehicles/page.tsx` | 224 | `toLocaleDateString` | VehiclesPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/work-orders/[id]/__tests__/background-refresh.test.tsx` | 319 | `toFixed` | setupFetchMock | number | screen | test |
| `app/c/[slug]/work-orders/[id]/__tests__/background-refresh.test.tsx` | 320 | `toFixed` | setupFetchMock | number | screen | test |
| `app/c/[slug]/work-orders/[id]/__tests__/background-refresh.test.tsx` | 321 | `toFixed` | setupFetchMock | number | screen | test |
| `app/c/[slug]/work-orders/[id]/page.tsx` | 278 | `useDateFormat` | WorkOrderDetailPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/work-orders/[id]/page.tsx` | 645 | `toFixed` | WorkOrderDetailPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/work-orders/[id]/page.tsx` | 1223 | `toFixed` | handleSave | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/work-orders/[id]/page.tsx` | 1799 | `fDate` | WorkOrderDetailPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/work-orders/[id]/page.tsx` | 1898 | `toLocaleString` | WorkOrderDetailPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/work-orders/[id]/page.tsx` | 2116 | `fDate` | WorkOrderDetailPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/work-orders/[id]/page.tsx` | 2125 | `fDate` | WorkOrderDetailPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/work-orders/[id]/page.tsx` | 2163 | `displayMoney` | WorkOrderDetailPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/work-orders/[id]/page.tsx` | 2167 | `displayMoney` | WorkOrderDetailPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/work-orders/[id]/page.tsx` | 2172 | `displayMoney` | WorkOrderDetailPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/work-orders/[id]/page.tsx` | 2215 | `fDate` | WorkOrderDetailPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/work-orders/[id]/page.tsx` | 2222 | `fDate` | WorkOrderDetailPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/work-orders/[id]/page.tsx` | 2313 | `fDate` | WorkOrderDetailPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/work-orders/[id]/page.tsx` | 2314 | `toLocaleString` | WorkOrderDetailPage | number | screen | planned: 2.7 adoption |
| `app/c/[slug]/work-orders/page.tsx` | 222 | `displayMoney` | WorkOrdersPage | money | screen | planned: 2.7 adoption |
| `app/c/[slug]/work-orders/page.tsx` | 234 | `toLocaleDateString` | WorkOrdersPage | date | screen | planned: 2.7 adoption |
| `app/c/[slug]/work-orders/page.tsx` | 235 | `toLocaleTimeString` | WorkOrdersPage | time | screen | planned: 2.7 adoption |
| `app/pay/[orderRef]/page.tsx` | 139 | `formatMoney` | PublicPaymentPage | money | screen | planned: 2.7 adoption |
| `app/sys-control/(protected)/audit-logs/AuditLogsClient.tsx` | 70 | `toLocaleString` | formatDate | number | screen | planned: 2.7 adoption |
| `app/sys-control/(protected)/audit-logs/AuditLogsClient.tsx` | 211 | `formatDate` | AuditLogsPage | date | screen | planned: 2.7 adoption |
| `app/sys-control/(protected)/companies/CompaniesClient.tsx` | 31 | `toLocaleDateString` | formatDate | date | screen | planned: 2.7 adoption |
| `app/sys-control/(protected)/companies/CompaniesClient.tsx` | 36 | `toFixed` | bytesToGbString | number | screen | planned: 2.7 adoption |
| `app/sys-control/(protected)/companies/CompaniesClient.tsx` | 86 | `formatDate` | DateCell | date | screen | planned: 2.7 adoption |
| `app/sys-control/(protected)/error-logs/ErrorLogsClient.tsx` | 182 | `toLocaleString` | formatDate | number | screen | planned: 2.7 adoption |
| `app/sys-control/(protected)/error-logs/ErrorLogsClient.tsx` | 533 | `formatDate` | SysControlErrorLogsPage | date | screen | planned: 2.7 adoption |
| `app/sys-control/(protected)/error-logs/ErrorLogsClient.tsx` | 535 | `formatDate` | SysControlErrorLogsPage | date | screen | planned: 2.7 adoption |
| `app/sys-control/(protected)/messages/MessagesClient.tsx` | 58 | `toLocaleDateString` | formatRelativeTime | date | screen | planned: 2.7 adoption |
| `app/sys-control/(protected)/messages/MessagesClient.tsx` | 257 | `formatRelativeTime` | AdminMessagesPage | relative | screen | planned: 2.7 adoption |
| `app/sys-control/(protected)/messages/MessagesClient.tsx` | 257 | `formatRelativeTime` | AdminMessagesPage | relative | screen | planned: 2.7 adoption |
| `app/sys-control/(protected)/messages/[conversationId]/ConversationClient.tsx` | 52 | `toLocaleTimeString` | formatTime | time | screen | planned: 2.7 adoption |
| `app/sys-control/(protected)/messages/[conversationId]/ConversationClient.tsx` | 53 | `toLocaleDateString` | formatTime | date | screen | planned: 2.7 adoption |
| `app/sys-control/(protected)/messages/[conversationId]/ConversationClient.tsx` | 53 | `toLocaleTimeString` | formatTime | time | screen | planned: 2.7 adoption |
| `app/sys-control/(protected)/messages/[conversationId]/ConversationClient.tsx` | 256 | `formatTime` | AdminConversationPage | time | screen | planned: 2.7 adoption |
| `app/sys-control/(protected)/messages/[conversationId]/ConversationClient.tsx` | 359 | `toLocaleString` | AdminConversationPage | number | screen | planned: 2.7 adoption |
| `app/sys-control/(protected)/notifications/NotificationsClient.tsx` | 232 | `toLocaleString` | formatDate | number | sms-email | planned: 2.7 adoption |
| `app/sys-control/(protected)/notifications/NotificationsClient.tsx` | 440 | `formatDate` | AdminNotificationsPage | date | sms-email | planned: 2.7 adoption |
| `app/sys-control/(protected)/page.tsx` | 304 | `toLocaleDateString` | AdminDashboard | date | screen | planned: 2.7 adoption |
| `app/sys-control/(protected)/page.tsx` | 403 | `toLocaleDateString` | AdminDashboard | date | screen | planned: 2.7 adoption |
| `app/sys-control/(protected)/page.tsx` | 503 | `toLocaleDateString` | AdminDashboard | date | screen | planned: 2.7 adoption |
| `app/sys-control/(protected)/page.tsx` | 531 | `toLocaleDateString` | AdminDashboard | date | screen | planned: 2.7 adoption |
| `app/sys-control/(protected)/payments/PaymentsClient.tsx` | 702 | `toLocaleDateString` | PaymentsPage | date | screen | planned: 2.7 adoption |
| `app/sys-control/(protected)/payments/PaymentsClient.tsx` | 706 | `toLocaleDateString` | PaymentsPage | date | screen | planned: 2.7 adoption |
| `app/sys-control/(protected)/payments/PaymentsClient.tsx` | 875 | `toLocaleDateString` | PaymentsPage | date | screen | planned: 2.7 adoption |
| `app/sys-control/(protected)/payments/PaymentsClient.tsx` | 878 | `toLocaleTimeString` | PaymentsPage | time | screen | planned: 2.7 adoption |
| `app/sys-control/(protected)/payments/PaymentsClient.tsx` | 962 | `toLocaleString` | PaymentsPage | number | screen | planned: 2.7 adoption |
| `app/sys-control/(protected)/payments/PaymentsClient.tsx` | 1076 | `toLocaleDateString` | PaymentsPage | date | screen | planned: 2.7 adoption |
| `app/sys-control/(protected)/payments/PaymentsClient.tsx` | 1077 | `toLocaleDateString` | PaymentsPage | date | screen | planned: 2.7 adoption |
| `app/sys-control/(protected)/payments/PaymentsClient.tsx` | 1082 | `toLocaleTimeString` | PaymentsPage | time | screen | planned: 2.7 adoption |
| `app/sys-control/(protected)/payments/PaymentsClient.tsx` | 1083 | `toLocaleTimeString` | PaymentsPage | time | screen | planned: 2.7 adoption |
| `app/sys-control/(protected)/plan/PlanClient.tsx` | 36 | `toFixed` | bytesToGbString | number | screen | planned: 2.7 adoption |
| `app/sys-control/(protected)/plan/PlanClient.tsx` | 316 | `toLocaleString` | PlanClient | number | screen | planned: 2.7 adoption |
| `app/sys-control/(protected)/settings/SettingsClient.tsx` | 1514 | `toLocaleDateString` | SettingsPage | date | screen | planned: 2.7 adoption |
| `app/sys-control/(protected)/subscriptions/SubscriptionsClient.tsx` | 63 | `toFixed` | formatBytes | number | screen | planned: 2.7 adoption |
| `app/sys-control/(protected)/subscriptions/SubscriptionsClient.tsx` | 68 | `toFixed` | bytesToGB | number | screen | planned: 2.7 adoption |
| `app/sys-control/(protected)/subscriptions/SubscriptionsClient.tsx` | 111 | `toFixed` | StorageMiniBar | number | screen | planned: 2.7 adoption |
| `app/sys-control/(protected)/subscriptions/SubscriptionsClient.tsx` | 449 | `toLocaleDateString` | SubscriptionsPage | date | screen | planned: 2.7 adoption |
| `app/sys-control/(protected)/subscriptions/SubscriptionsClient.tsx` | 451 | `toLocaleDateString` | SubscriptionsPage | date | screen | planned: 2.7 adoption |
| `app/sys-control/(protected)/subscriptions/SubscriptionsClient.tsx` | 501 | `toLocaleDateString` | SubscriptionsPage | date | screen | planned: 2.7 adoption |
| `app/sys-control/(protected)/subscriptions/SubscriptionsClient.tsx` | 623 | `toLocaleDateString` | SubscriptionsPage | date | screen | planned: 2.7 adoption |
| `app/sys-control/(protected)/subscriptions/SubscriptionsClient.tsx` | 730 | `toLocaleDateString` | SubscriptionsPage | date | screen | planned: 2.7 adoption |
| `app/sys-control/(protected)/users/UsersClient.tsx` | 188 | `toLocaleDateString` | UsersPage | date | screen | planned: 2.7 adoption |
| `app/sys-control/(protected)/users/UsersClient.tsx` | 194 | `toLocaleDateString` | UsersPage | date | screen | planned: 2.7 adoption |
| `components/account/relative-time.ts` | 39 | `toLocaleDateString` | useRelativeTime | date | screen | planned: 2.7 adoption |
| `components/admin/AdminSessionTimer.tsx` | 100 | `formatTime` | AdminSessionTimer | time | screen | planned: 2.7 adoption |
| `components/admin/AdminSessionTimer.tsx` | 123 | `formatTime` | AdminSessionTimer | time | screen | planned: 2.7 adoption |
| `components/appointments/AppointmentCalendar.tsx` | 133 | `toLocaleDateString` | AppointmentCalendar | date | screen | planned: 2.7 adoption |
| `components/appointments/AppointmentCalendar.tsx` | 218 | `toLocaleDateString` | AppointmentCalendar | date | screen | planned: 2.7 adoption |
| `components/chat/ConversationList.tsx` | 17 | `toLocaleDateString` | formatRelativeTime | date | screen | planned: 2.7 adoption |
| `components/chat/ConversationList.tsx` | 143 | `formatRelativeTime` | ConversationList | relative | screen | planned: 2.7 adoption |
| `components/chat/MessageList.tsx` | 9 | `toLocaleTimeString` | formatTime | time | screen | planned: 2.7 adoption |
| `components/chat/MessageList.tsx` | 20 | `toLocaleDateString` | formatDateLabel | date | screen | planned: 2.7 adoption |
| `components/chat/MessageList.tsx` | 161 | `formatTime` | MessageList | time | screen | planned: 2.7 adoption |
| `components/commissions/plan-body.ts` | 157 | `toFixed` | bpsToPercent | number | screen | planned: 2.7 adoption |
| `components/dashboard/AIInsightsWidget.tsx` | 179 | `toLocaleTimeString` | AIInsightsWidget | time | screen | planned: 2.7 adoption |
| `components/dashboard/__tests__/AIInsightsWidget.test.tsx` | 80 | `toLocaleTimeString` | module | time | screen | test |
| `components/documents/DocumentAttachments.tsx` | 40 | `toFixed` | formatFileSize | number | screen | planned: 2.7 adoption |
| `components/documents/DocumentAttachments.tsx` | 41 | `toFixed` | formatFileSize | number | screen | planned: 2.7 adoption |
| `components/documents/DocumentAttachments.tsx` | 198 | `formatDate` | DocumentAttachments | date | screen | planned: 2.7 adoption |
| `components/estimate/EstimatePartsGrid.tsx` | 174 | `displayMoney` | EstimatePartsGrid | money | screen | planned: 2.7 adoption |
| `components/estimate/EstimatePartsGrid.tsx` | 193 | `displayMoney` | EstimatePartsGrid | money | screen | planned: 2.7 adoption |
| `components/estimate/EstimatePartsGrid.tsx` | 196 | `displayMoney` | EstimatePartsGrid | money | screen | planned: 2.7 adoption |
| `components/estimate/EstimateServicesGrid.tsx` | 174 | `displayMoney` | EstimateServicesGrid | money | screen | planned: 2.7 adoption |
| `components/estimate/EstimateServicesGrid.tsx` | 193 | `displayMoney` | EstimateServicesGrid | money | screen | planned: 2.7 adoption |
| `components/estimate/EstimateServicesGrid.tsx` | 196 | `displayMoney` | EstimateServicesGrid | money | screen | planned: 2.7 adoption |
| `components/estimates/AttachmentBrowserModal.tsx` | 131 | `toFixed` | formatFileSize | number | screen | planned: 2.7 adoption |
| `components/estimates/AttachmentBrowserModal.tsx` | 132 | `toFixed` | formatFileSize | number | screen | planned: 2.7 adoption |
| `components/estimates/RevisionComparisonModal.tsx` | 98 | `displayMoney` | formatAmount | money | screen | planned: 2.7 adoption |
| `components/estimates/RevisionComparisonModal.tsx` | 102 | `toLocaleString` | formatDate | number | screen | planned: 2.7 adoption |
| `components/estimates/RevisionComparisonModal.tsx` | 183 | `formatDate` | RevisionComparisonModal | date | screen | planned: 2.7 adoption |
| `components/estimates/RevisionComparisonModal.tsx` | 201 | `formatDate` | RevisionComparisonModal | date | screen | planned: 2.7 adoption |
| `components/files/FileDetailPanel.tsx` | 83 | `toFixed` | formatSize | number | screen | planned: 2.7 adoption |
| `components/files/FileDetailPanel.tsx` | 84 | `toFixed` | formatSize | number | screen | planned: 2.7 adoption |
| `components/files/FileDetailPanel.tsx` | 88 | `toLocaleDateString` | formatDate | date | screen | planned: 2.7 adoption |
| `components/files/FileDetailPanel.tsx` | 96 | `toLocaleString` | formatDateTime | number | screen | planned: 2.7 adoption |
| `components/files/FileDetailPanel.tsx` | 538 | `formatDateTime` | FileDetailPanel | date-time | screen | planned: 2.7 adoption |
| `components/files/FileDetailPanel.tsx` | 542 | `formatDateTime` | FileDetailPanel | date-time | screen | planned: 2.7 adoption |
| `components/files/FileDetailPanel.tsx` | 682 | `formatDate` | FileDetailPanel | date | screen | planned: 2.7 adoption |
| `components/files/FileDetailPanel.tsx` | 730 | `formatDateTime` | FileDetailPanel | date-time | screen | planned: 2.7 adoption |
| `components/files/FileUploadModal.tsx` | 356 | `toFixed` | formatSize | number | screen | planned: 2.7 adoption |
| `components/files/FileUploadModal.tsx` | 357 | `toFixed` | formatSize | number | screen | planned: 2.7 adoption |
| `components/i18n/__tests__/AppIntlProvider.test.tsx` | 169 | `formatRelativeTime` | module | relative | screen | test |
| `components/i18n/__tests__/AppIntlProvider.test.tsx` | 170 | `formatRelativeTime` | module | relative | screen | test |
| `components/import-export/ExportDialog.tsx` | 233 | `toLocaleString` | ExportDialog | number | screen | planned: 2.7 adoption |
| `components/import-export/ExportDialog.tsx` | 234 | `toLocaleString` | ExportDialog | number | screen | planned: 2.7 adoption |
| `components/import-export/ExportDialog.tsx` | 243 | `toLocaleString` | ExportDialog | number | screen | planned: 2.7 adoption |
| `components/import-export/ExportDialog.tsx` | 274 | `toLocaleString` | ExportDialog | number | screen | planned: 2.7 adoption |
| `components/import-export/ImportWizard.tsx` | 666 | `toFixed` | renderUploadStep | number | screen | planned: 2.7 adoption |
| `components/import-export/ImportWizard.tsx` | 749 | `toLocaleString` | renderMappingStep | number | screen | planned: 2.7 adoption |
| `components/import-export/ImportWizard.tsx` | 1030 | `toLocaleString` | renderImportingStep | number | screen | planned: 2.7 adoption |
| `components/import-export/ImportWizard.tsx` | 1032 | `toLocaleString` | renderImportingStep | number | screen | planned: 2.7 adoption |
| `components/import-export/ImportWizard.tsx` | 1050 | `toLocaleString` | renderImportingStep | number | screen | planned: 2.7 adoption |
| `components/import-export/ImportWizard.tsx` | 1054 | `toLocaleString` | renderImportingStep | number | screen | planned: 2.7 adoption |
| `components/import-export/ImportWizard.tsx` | 1059 | `toLocaleString` | renderImportingStep | number | screen | planned: 2.7 adoption |
| `components/inspection/DamageMarkModal.tsx` | 137 | `toFixed` | DamageMarkModal | number | screen | planned: 2.7 adoption |
| `components/inspection/DamageMarkModal.tsx` | 137 | `toFixed` | DamageMarkModal | number | screen | planned: 2.7 adoption |
| `components/inspection/InspectionSummaryCard.tsx` | 67 | `toLocaleDateString` | InspectionSummaryCard | date | screen | planned: 2.7 adoption |
| `components/inspection/InspectionSummaryCard.tsx` | 69 | `toLocaleDateString` | InspectionSummaryCard | date | screen | planned: 2.7 adoption |
| `components/inspection/InspectionSummaryCard.tsx` | 127 | `toLocaleString` | InspectionSummaryCard | number | screen | planned: 2.7 adoption |
| `components/labels/LabelElement.tsx` | 48 | `displayMoney` | resolveValue | money | screen | planned: 2.7 adoption |
| `components/labels/LabelElement.tsx` | 52 | `displayMoney` | resolveValue | money | screen | planned: 2.7 adoption |
| `components/labels/PrintLabelsModal.tsx` | 227 | `displayMoney` | PrintLabelsModal | money | screen | planned: 2.7 adoption |
| `components/modals/CreateLayawayModal.tsx` | 265 | `displayMoney` | handleSubmit | money | screen | planned: 2.7 adoption |
| `components/modals/CreateLayawayModal.tsx` | 479 | `displayMoney` | CreateLayawayModal | money | screen | planned: 2.7 adoption |
| `components/modals/CreateLayawayModal.tsx` | 482 | `toFixed` | CreateLayawayModal | number | screen | planned: 2.7 adoption |
| `components/modals/CreateLayawayModal.tsx` | 524 | `displayMoney` | CreateLayawayModal | money | screen | planned: 2.7 adoption |
| `components/modals/CreateLayawayModal.tsx` | 541 | `displayMoney` | CreateLayawayModal | money | screen | planned: 2.7 adoption |
| `components/modals/CreateLayawayModal.tsx` | 580 | `displayMoney` | CreateLayawayModal | money | screen | planned: 2.7 adoption |
| `components/modals/CreateLayawayModal.tsx` | 592 | `displayMoney` | CreateLayawayModal | money | screen | planned: 2.7 adoption |
| `components/modals/CreateLayawayModal.tsx` | 597 | `moneyText` | CreateLayawayModal | money | screen | planned: 2.7 adoption |
| `components/modals/CreateLayawayModal.tsx` | 604 | `moneyText` | CreateLayawayModal | money | screen | planned: 2.7 adoption |
| `components/modals/CreateLayawayModal.tsx` | 611 | `moneyText` | CreateLayawayModal | money | screen | planned: 2.7 adoption |
| `components/modals/CreateLayawayModal.tsx` | 646 | `displayMoney` | CreateLayawayModal | money | screen | planned: 2.7 adoption |
| `components/modals/CreateLayawayModal.tsx` | 651 | `displayMoney` | CreateLayawayModal | money | screen | planned: 2.7 adoption |
| `components/modals/ItemFormModal.tsx` | 1116 | `toFixed` | ItemFormModal | number | screen | planned: 2.7 adoption |
| `components/modals/ItemFormModal.tsx` | 1124 | `toFixed` | ItemFormModal | number | screen | planned: 2.7 adoption |
| `components/modals/ItemFormModal.tsx` | 1604 | `displayMoney` | ItemFormModal | money | screen | planned: 2.7 adoption |
| `components/modals/ItemFormModal.tsx` | 1605 | `toFixed` | ItemFormModal | number | screen | planned: 2.7 adoption |
| `components/modals/ItemFormModal.tsx` | 1607 | `toLocaleDateString` | ItemFormModal | date | screen | planned: 2.7 adoption |
| `components/modals/ItemFormModal.tsx` | 1642 | `toLocaleDateString` | ItemFormModal | date | screen | planned: 2.7 adoption |
| `components/modals/ItemFormModal.tsx` | 1655 | `displayMoney` | ItemFormModal | money | screen | planned: 2.7 adoption |
| `components/modals/ItemFormModal.tsx` | 1657 | `displayMoney` | ItemFormModal | money | screen | planned: 2.7 adoption |
| `components/modals/ItemFormModal.tsx` | 1659 | `toFixed` | ItemFormModal | number | screen | planned: 2.7 adoption |
| `components/modals/ItemModal.tsx` | 216 | `moneyText` | ItemModal | money | screen | planned: 2.7 adoption |
| `components/modals/ItemModal.tsx` | 229 | `moneyText` | ItemModal | money | screen | planned: 2.7 adoption |
| `components/modals/MatchBankTransactionModal.tsx` | 169 | `toLocaleDateString` | MatchBankTransactionModal | date | screen | planned: 2.7 adoption |
| `components/modals/MatchBankTransactionModal.tsx` | 181 | `displayMoney` | MatchBankTransactionModal | money | screen | planned: 2.7 adoption |
| `components/modals/MatchBankTransactionModal.tsx` | 270 | `toLocaleDateString` | MatchBankTransactionModal | date | screen | planned: 2.7 adoption |
| `components/modals/MatchBankTransactionModal.tsx` | 286 | `displayMoney` | MatchBankTransactionModal | money | screen | planned: 2.7 adoption |
| `components/modals/PaymentModal.tsx` | 109 | `moneyText` | PaymentModal | money | screen | planned: 2.7 adoption |
| `components/modals/PaymentModal.tsx` | 131 | `moneyText` | handleUseCredit | money | screen | planned: 2.7 adoption |
| `components/modals/PaymentModal.tsx` | 133 | `moneyText` | handleUseCredit | money | screen | planned: 2.7 adoption |
| `components/modals/PaymentModal.tsx` | 164 | `displayMoney` | PaymentModal | money | screen | planned: 2.7 adoption |
| `components/modals/PaymentModal.tsx` | 169 | `displayMoney` | PaymentModal | money | screen | planned: 2.7 adoption |
| `components/modals/PaymentModal.tsx` | 199 | `displayMoney` | PaymentModal | money | screen | planned: 2.7 adoption |
| `components/modals/PaymentModal.tsx` | 203 | `formatDate` | PaymentModal | date | screen | planned: 2.7 adoption |
| `components/modals/PaymentModal.tsx` | 233 | `displayMoney` | PaymentModal | money | screen | planned: 2.7 adoption |
| `components/modals/PaymentModal.tsx` | 322 | `displayMoney` | PaymentModal | money | screen | planned: 2.7 adoption |
| `components/modals/PaymentModal.tsx` | 351 | `displayMoney` | PaymentModal | money | screen | planned: 2.7 adoption |
| `components/modals/PaymentModal.tsx` | 356 | `displayMoney` | PaymentModal | money | screen | planned: 2.7 adoption |
| `components/modals/PaymentModal.tsx` | 362 | `displayMoney` | PaymentModal | money | screen | planned: 2.7 adoption |
| `components/modals/PaymentModal.tsx` | 368 | `displayMoney` | PaymentModal | money | screen | planned: 2.7 adoption |
| `components/modals/PaymentModal.tsx` | 368 | `displayMoney` | PaymentModal | money | screen | planned: 2.7 adoption |
| `components/modals/StockTransferDetailModal.tsx` | 283 | `toLocaleString` | formatDate | number | screen | planned: 2.7 adoption |
| `components/modals/StockTransferDetailModal.tsx` | 389 | `formatDate` | StockTransferDetailModal | date | screen | planned: 2.7 adoption |
| `components/modals/StockTransferDetailModal.tsx` | 400 | `formatDate` | StockTransferDetailModal | date | screen | planned: 2.7 adoption |
| `components/modals/StockTransferDetailModal.tsx` | 406 | `formatDate` | StockTransferDetailModal | date | screen | planned: 2.7 adoption |
| `components/modals/StockTransferDetailModal.tsx` | 412 | `formatDate` | StockTransferDetailModal | date | screen | planned: 2.7 adoption |
| `components/modals/StockTransferDetailModal.tsx` | 464 | `toFixed` | StockTransferDetailModal | number | screen | planned: 2.7 adoption |
| `components/modals/StockTransferDetailModal.tsx` | 469 | `toFixed` | StockTransferDetailModal | number | screen | planned: 2.7 adoption |
| `components/modals/StockTransferDetailModal.tsx` | 626 | `toFixed` | StockTransferDetailModal | number | screen | planned: 2.7 adoption |
| `components/modals/SupplierFormModal.tsx` | 262 | `toLocaleString` | SupplierFormModal | number | screen | planned: 2.7 adoption |
| `components/modals/TradeInFormModal.tsx` | 270 | `moneyText` | TradeInFormModal | money | screen | planned: 2.7 adoption |
| `components/modals/TradeInFormModal.tsx` | 282 | `moneyText` | TradeInFormModal | money | screen | planned: 2.7 adoption |
| `components/modals/VehicleInventoryFormModal.tsx` | 586 | `moneyText` | VehicleInventoryFormModal | money | screen | planned: 2.7 adoption |
| `components/modals/VehicleInventoryFormModal.tsx` | 598 | `moneyText` | VehicleInventoryFormModal | money | screen | planned: 2.7 adoption |
| `components/modals/VehicleInventoryFormModal.tsx` | 610 | `moneyText` | VehicleInventoryFormModal | money | screen | planned: 2.7 adoption |
| `components/modals/VehicleInventoryFormModal.tsx` | 624 | `displayMoney` | VehicleInventoryFormModal | money | screen | planned: 2.7 adoption |
| `components/modals/VehicleInventoryFormModal.tsx` | 634 | `displayMoney` | VehicleInventoryFormModal | money | screen | planned: 2.7 adoption |
| `components/modals/VehicleInventoryFormModal.tsx` | 644 | `toFixed` | VehicleInventoryFormModal | number | screen | planned: 2.7 adoption |
| `components/notifications/NotificationLogTable.tsx` | 113 | `formatDistance` | NotificationLogTable | relative | sms-email | planned: 2.7 adoption |
| `components/notifications/NotificationLogTable.tsx` | 328 | `formatDate` | NotificationLogTable | date | sms-email | planned: 2.7 adoption |
| `components/pos/CartPanel.tsx` | 344 | `toFixed` | CartPanel | number | screen | planned: 2.7 adoption |
| `components/pos/CartPanel.tsx` | 344 | `displayMoney` | CartPanel | money | screen | planned: 2.7 adoption |
| `components/pos/CartPanel.tsx` | 349 | `displayMoney` | CartPanel | money | screen | planned: 2.7 adoption |
| `components/pos/CartPanel.tsx` | 354 | `displayMoney` | CartPanel | money | screen | planned: 2.7 adoption |
| `components/pos/CartPanel.tsx` | 421 | `displayMoney` | CartPanel | money | screen | planned: 2.7 adoption |
| `components/pos/CartPanel.tsx` | 468 | `displayMoney` | CartPanel | money | screen | planned: 2.7 adoption |
| `components/pos/CartPanel.tsx` | 490 | `displayMoney` | CartPanel | money | screen | planned: 2.7 adoption |
| `components/pos/CartPanel.tsx` | 490 | `displayMoney` | CartPanel | money | screen | planned: 2.7 adoption |
| `components/pos/CartPanel.tsx` | 501 | `displayMoney` | CartPanel | money | screen | planned: 2.7 adoption |
| `components/pos/CartPanel.tsx` | 548 | `displayMoney` | CartPanel | money | screen | planned: 2.7 adoption |
| `components/pos/CartPanel.tsx` | 553 | `displayMoney` | CartPanel | money | screen | planned: 2.7 adoption |
| `components/pos/DiscountModal.tsx` | 194 | `moneyText` | DiscountModal | money | screen | planned: 2.7 adoption |
| `components/pos/DiscountModal.tsx` | 208 | `displayMoney` | DiscountModal | money | screen | planned: 2.7 adoption |
| `components/pos/DiscountModal.tsx` | 212 | `displayMoney` | DiscountModal | money | screen | planned: 2.7 adoption |
| `components/pos/HeldSalesModal.tsx` | 45 | `toLocaleString` | HeldSalesModal | number | screen | planned: 2.7 adoption |
| `components/pos/HeldSalesModal.tsx` | 48 | `displayMoney` | HeldSalesModal | money | screen | planned: 2.7 adoption |
| `components/pos/ModifierPickerModal.tsx` | 170 | `displayMoney` | ModifierPickerModal | money | screen | planned: 2.7 adoption |
| `components/pos/ModifierPickerModal.tsx` | 245 | `displayMoney` | ModifierPickerModal | money | screen | planned: 2.7 adoption |
| `components/pos/POSPaymentModal.tsx` | 288 | `moneyText` | POSPaymentModal | money | screen | planned: 2.7 adoption |
| `components/pos/POSPaymentModal.tsx` | 299 | `moneyText` | POSPaymentModal | money | screen | planned: 2.7 adoption |
| `components/pos/POSPaymentModal.tsx` | 335 | `toLocaleString` | POSPaymentModal | number | screen | planned: 2.7 adoption |
| `components/pos/POSPaymentModal.tsx` | 344 | `toLocaleString` | POSPaymentModal | number | screen | planned: 2.7 adoption |
| `components/pos/POSPaymentModal.tsx` | 487 | `displayMoney` | POSPaymentModal | money | screen | planned: 2.7 adoption |
| `components/pos/POSPaymentModal.tsx` | 487 | `displayMoney` | POSPaymentModal | money | screen | planned: 2.7 adoption |
| `components/pos/POSPaymentModal.tsx` | 500 | `displayMoney` | POSPaymentModal | money | screen | planned: 2.7 adoption |
| `components/pos/POSPaymentModal.tsx` | 507 | `displayMoney` | POSPaymentModal | money | screen | planned: 2.7 adoption |
| `components/pos/POSPaymentModal.tsx` | 515 | `displayMoney` | POSPaymentModal | money | screen | planned: 2.7 adoption |
| `components/pos/POSPaymentModal.tsx` | 584 | `displayMoney` | POSPaymentModal | money | screen | planned: 2.7 adoption |
| `components/pos/POSPaymentModal.tsx` | 678 | `displayMoney` | POSPaymentModal | money | screen | planned: 2.7 adoption |
| `components/pos/POSPaymentModal.tsx` | 728 | `displayMoney` | POSPaymentModal | money | screen | planned: 2.7 adoption |
| `components/pos/POSPaymentModal.tsx` | 734 | `moneyText` | POSPaymentModal | money | screen | planned: 2.7 adoption |
| `components/pos/POSPaymentModal.tsx` | 836 | `displayMoney` | POSPaymentModal | money | screen | planned: 2.7 adoption |
| `components/pos/POSPaymentModal.tsx` | 931 | `displayMoney` | POSPaymentModal | money | screen | planned: 2.7 adoption |
| `components/pos/POSPaymentModal.tsx` | 938 | `displayMoney` | POSPaymentModal | money | screen | planned: 2.7 adoption |
| `components/pos/POSPaymentModal.tsx` | 976 | `moneyText` | POSPaymentModal | money | screen | planned: 2.7 adoption |
| `components/pos/POSPaymentModal.tsx` | 985 | `moneyText` | POSPaymentModal | money | screen | planned: 2.7 adoption |
| `components/pos/POSPaymentModal.tsx` | 1005 | `displayMoney` | POSPaymentModal | money | screen | planned: 2.7 adoption |
| `components/pos/POSPaymentModal.tsx` | 1018 | `displayMoney` | POSPaymentModal | money | screen | planned: 2.7 adoption |
| `components/pos/POSPaymentModal.tsx` | 1026 | `displayMoney` | POSPaymentModal | money | screen | planned: 2.7 adoption |
| `components/pos/PaymentMethodReconciliationTable.tsx` | 149 | `displayMoney` | PaymentMethodReconciliationTable | money | screen | planned: 2.7 adoption |
| `components/pos/PaymentMethodReconciliationTable.tsx` | 152 | `displayMoney` | PaymentMethodReconciliationTable | money | screen | planned: 2.7 adoption |
| `components/pos/PaymentMethodReconciliationTable.tsx` | 155 | `displayMoney` | PaymentMethodReconciliationTable | money | screen | planned: 2.7 adoption |
| `components/pos/PaymentMethodReconciliationTable.tsx` | 160 | `displayMoney` | PaymentMethodReconciliationTable | money | screen | planned: 2.7 adoption |
| `components/pos/PaymentMethodReconciliationTable.tsx` | 180 | `moneyText` | PaymentMethodReconciliationTable | money | screen | planned: 2.7 adoption |
| `components/pos/PaymentMethodReconciliationTable.tsx` | 198 | `displayMoney` | PaymentMethodReconciliationTable | money | screen | planned: 2.7 adoption |
| `components/pos/PaymentMethodReconciliationTable.tsx` | 208 | `displayMoney` | PaymentMethodReconciliationTable | money | screen | planned: 2.7 adoption |
| `components/pos/PaymentMethodReconciliationTable.tsx` | 211 | `displayMoney` | PaymentMethodReconciliationTable | money | screen | planned: 2.7 adoption |
| `components/pos/PaymentMethodReconciliationTable.tsx` | 214 | `displayMoney` | PaymentMethodReconciliationTable | money | screen | planned: 2.7 adoption |
| `components/pos/PaymentMethodReconciliationTable.tsx` | 217 | `displayMoney` | PaymentMethodReconciliationTable | money | screen | planned: 2.7 adoption |
| `components/pos/PaymentMethodReconciliationTable.tsx` | 230 | `displayMoney` | PaymentMethodReconciliationTable | money | screen | planned: 2.7 adoption |
| `components/pos/PaymentMethodReconciliationTable.tsx` | 243 | `displayMoney` | PaymentMethodReconciliationTable | money | screen | planned: 2.7 adoption |
| `components/pos/PaymentMethodReconciliationTable.tsx` | 249 | `displayMoney` | PaymentMethodReconciliationTable | money | screen | planned: 2.7 adoption |
| `components/pos/PaymentMethodReconciliationTable.tsx` | 268 | `displayMoney` | PaymentMethodReconciliationTable | money | screen | planned: 2.7 adoption |
| `components/pos/PerformerPicker.tsx` | 94 | `toFixed` | setShare | number | screen | planned: 2.7 adoption |
| `components/pos/PerformerPicker.tsx` | 109 | `toFixed` | PerformerPicker | number | screen | planned: 2.7 adoption |
| `components/pos/PerformerPicker.tsx` | 146 | `toFixed` | PerformerPicker | number | screen | planned: 2.7 adoption |
| `components/pos/ProductGrid.tsx` | 298 | `displayMoney` | ProductGrid | money | screen | planned: 2.7 adoption |
| `components/pos/ProductGrid.tsx` | 304 | `displayMoney` | ProductGrid | money | screen | planned: 2.7 adoption |
| `components/pos/ProductGrid.tsx` | 314 | `toFixed` | ProductGrid | number | screen | planned: 2.7 adoption |
| `components/pos/ReturnLookupModal.tsx` | 101 | `toLocaleDateString` | ReturnLookupModal | date | screen | planned: 2.7 adoption |
| `components/pos/ReturnLookupModal.tsx` | 105 | `displayMoney` | ReturnLookupModal | money | screen | planned: 2.7 adoption |
| `components/pos/SaleSuccessModal.tsx` | 77 | `displayMoney` | SaleSuccessModal | money | screen | planned: 2.7 adoption |
| `components/pos/SalesDashboard.tsx` | 42 | `displayMoney` | formatAmount | money | screen | planned: 2.7 adoption |
| `components/pos/ShiftCloseModal.tsx` | 216 | `toLocaleTimeString` | ShiftCloseModal | time | screen | planned: 2.7 adoption |
| `components/pos/ShiftCloseModal.tsx` | 222 | `displayMoney` | ShiftCloseModal | money | screen | planned: 2.7 adoption |
| `components/pos/ShiftCloseModal.tsx` | 237 | `displayMoney` | ShiftCloseModal | money | screen | planned: 2.7 adoption |
| `components/pos/ShiftCloseModal.tsx` | 243 | `displayMoney` | ShiftCloseModal | money | screen | planned: 2.7 adoption |
| `components/pos/ShiftOpenModal.tsx` | 339 | `formatMoneyPlain` | ShiftOpenModal | money | screen | planned: 2.7 adoption |
| `components/pos/ShiftOpenModal.tsx` | 347 | `fCurrency` | ShiftOpenModal | money | screen | planned: 2.7 adoption |
| `components/pos/ShiftStatus.tsx` | 114 | `displayMoney` | ShiftStatus | money | screen | planned: 2.7 adoption |
| `components/pos/ShiftStatus.tsx` | 134 | `toLocaleTimeString` | ShiftStatus | time | screen | planned: 2.7 adoption |
| `components/pos/ShiftStatus.tsx` | 158 | `displayMoney` | ShiftStatus | money | screen | planned: 2.7 adoption |
| `components/pos/ShiftStatus.tsx` | 164 | `displayMoney` | ShiftStatus | money | screen | planned: 2.7 adoption |
| `components/pos/ShiftStatus.tsx` | 170 | `displayMoney` | ShiftStatus | money | screen | planned: 2.7 adoption |
| `components/pos/ShiftStatus.tsx` | 187 | `displayMoney` | ShiftStatus | money | screen | planned: 2.7 adoption |
| `components/pos/WeightInputModal.tsx` | 72 | `displayMoney` | WeightInputModal | money | screen | planned: 2.7 adoption |
| `components/pos/WeightInputModal.tsx` | 99 | `toFixed` | WeightInputModal | number | screen | planned: 2.7 adoption |
| `components/pos/WeightInputModal.tsx` | 99 | `displayMoney` | WeightInputModal | money | screen | planned: 2.7 adoption |
| `components/pos/WeightInputModal.tsx` | 102 | `displayMoney` | WeightInputModal | money | screen | planned: 2.7 adoption |
| `components/print/templates/EstimateTemplate.tsx` | 87 | `displayMoney` | formatAmount | money | print | planned: 2.7 adoption |
| `components/print/templates/EstimateTemplate.tsx` | 92 | `toLocaleDateString` | formatDate | date | print | planned: 2.7 adoption |
| `components/print/templates/EstimateTemplate.tsx` | 120 | `formatDate` | EstimateTemplate | date | print | planned: 2.7 adoption |
| `components/print/templates/EstimateTemplate.tsx` | 191 | `formatDate` | EstimateTemplate | date | print | planned: 2.7 adoption |
| `components/print/templates/PurchaseInvoiceTemplate.tsx` | 74 | `displayMoney` | formatAmount | money | print | planned: 2.7 adoption |
| `components/print/templates/PurchaseInvoiceTemplate.tsx` | 79 | `toLocaleDateString` | formatDate | date | print | planned: 2.7 adoption |
| `components/print/templates/PurchaseInvoiceTemplate.tsx` | 88 | `toLocaleString` | formatDateTime | number | print | planned: 2.7 adoption |
| `components/print/templates/PurchaseInvoiceTemplate.tsx` | 138 | `formatDateTime` | PurchaseInvoiceTemplate | date-time | print | planned: 2.7 adoption |
| `components/print/templates/PurchaseInvoiceTemplate.tsx` | 143 | `formatDate` | PurchaseInvoiceTemplate | date | print | planned: 2.7 adoption |
| `components/print/templates/PurchaseInvoiceTemplate.tsx` | 199 | `toLocaleString` | PurchaseInvoiceTemplate | number | print | planned: 2.7 adoption |
| `components/print/templates/PurchaseInvoiceTemplate.tsx` | 257 | `formatDateTime` | PurchaseInvoiceTemplate | date-time | print | planned: 2.7 adoption |
| `components/print/templates/PurchaseOrderTemplate.tsx` | 60 | `displayMoney` | formatAmount | money | print | planned: 2.7 adoption |
| `components/print/templates/PurchaseOrderTemplate.tsx` | 65 | `toLocaleDateString` | formatDate | date | print | planned: 2.7 adoption |
| `components/print/templates/PurchaseOrderTemplate.tsx` | 74 | `toLocaleString` | formatDateTime | number | print | planned: 2.7 adoption |
| `components/print/templates/PurchaseOrderTemplate.tsx` | 113 | `formatDateTime` | PurchaseOrderTemplate | date-time | print | planned: 2.7 adoption |
| `components/print/templates/PurchaseOrderTemplate.tsx` | 118 | `formatDate` | PurchaseOrderTemplate | date | print | planned: 2.7 adoption |
| `components/print/templates/PurchaseOrderTemplate.tsx` | 124 | `formatDateTime` | PurchaseOrderTemplate | date-time | print | planned: 2.7 adoption |
| `components/print/templates/PurchaseOrderTemplate.tsx` | 171 | `toLocaleString` | PurchaseOrderTemplate | number | print | planned: 2.7 adoption |
| `components/print/templates/ReceiptTemplate.tsx` | 83 | `displayMoney` | formatAmount | money | print | planned: 2.7 adoption |
| `components/print/templates/ReceiptTemplate.tsx` | 87 | `Intl.DateTimeFormat` | formatDateTime | date-time | print | planned: 2.7 adoption |
| `components/print/templates/ReceiptTemplate.tsx` | 114 | `formatDateTime` | ReceiptTemplate | date-time | print | planned: 2.7 adoption |
| `components/print/templates/ReceiptTemplate.tsx` | 231 | `formatDateTime` | ReceiptTemplate | date-time | print | planned: 2.7 adoption |
| `components/print/templates/SalesOrderTemplate.tsx` | 61 | `displayMoney` | formatAmount | money | print | planned: 2.7 adoption |
| `components/print/templates/SalesOrderTemplate.tsx` | 66 | `toLocaleString` | formatDateTime | number | print | planned: 2.7 adoption |
| `components/print/templates/SalesOrderTemplate.tsx` | 77 | `toLocaleDateString` | formatDate | date | print | planned: 2.7 adoption |
| `components/print/templates/SalesOrderTemplate.tsx` | 114 | `formatDateTime` | SalesOrderTemplate | date-time | print | planned: 2.7 adoption |
| `components/print/templates/SalesOrderTemplate.tsx` | 119 | `formatDate` | SalesOrderTemplate | date | print | planned: 2.7 adoption |
| `components/print/templates/SalesOrderTemplate.tsx` | 168 | `toLocaleString` | SalesOrderTemplate | number | print | planned: 2.7 adoption |
| `components/print/templates/SalesOrderTemplate.tsx` | 169 | `toLocaleString` | SalesOrderTemplate | number | print | planned: 2.7 adoption |
| `components/print/templates/StockTransferTemplate.tsx` | 75 | `toLocaleString` | formatDateTime | number | print | planned: 2.7 adoption |
| `components/print/templates/StockTransferTemplate.tsx` | 117 | `formatDateTime` | StockTransferTemplate | date-time | print | planned: 2.7 adoption |
| `components/print/templates/StockTransferTemplate.tsx` | 122 | `formatDateTime` | StockTransferTemplate | date-time | print | planned: 2.7 adoption |
| `components/print/templates/StockTransferTemplate.tsx` | 127 | `formatDateTime` | StockTransferTemplate | date-time | print | planned: 2.7 adoption |
| `components/print/templates/StockTransferTemplate.tsx` | 132 | `formatDateTime` | StockTransferTemplate | date-time | print | planned: 2.7 adoption |
| `components/print/templates/StockTransferTemplate.tsx` | 189 | `toLocaleString` | StockTransferTemplate | number | print | planned: 2.7 adoption |
| `components/print/templates/StockTransferTemplate.tsx` | 191 | `toLocaleString` | StockTransferTemplate | number | print | planned: 2.7 adoption |
| `components/print/templates/StockTransferTemplate.tsx` | 201 | `toLocaleString` | StockTransferTemplate | number | print | planned: 2.7 adoption |
| `components/print/templates/StockTransferTemplate.tsx` | 203 | `toLocaleString` | StockTransferTemplate | number | print | planned: 2.7 adoption |
| `components/print/templates/WorkOrderTemplate.tsx` | 88 | `displayMoney` | formatAmount | money | print | planned: 2.7 adoption |
| `components/print/templates/WorkOrderTemplate.tsx` | 93 | `toLocaleDateString` | formatDate | date | print | planned: 2.7 adoption |
| `components/print/templates/WorkOrderTemplate.tsx` | 102 | `toLocaleString` | formatDateTime | number | print | planned: 2.7 adoption |
| `components/print/templates/WorkOrderTemplate.tsx` | 144 | `formatDateTime` | WorkOrderTemplate | date-time | print | planned: 2.7 adoption |
| `components/print/templates/WorkOrderTemplate.tsx` | 149 | `formatDate` | WorkOrderTemplate | date | print | planned: 2.7 adoption |
| `components/print/templates/WorkOrderTemplate.tsx` | 155 | `formatDateTime` | WorkOrderTemplate | date-time | print | planned: 2.7 adoption |
| `components/print/templates/WorkOrderTemplate.tsx` | 186 | `toLocaleString` | WorkOrderTemplate | number | print | planned: 2.7 adoption |
| `components/restaurant/DeliveryFormFields.tsx` | 60 | `moneyText` | DeliveryFormFields | money | screen | planned: 2.7 adoption |
| `components/restaurant/DeliveryStatusTracker.tsx` | 57 | `toLocaleTimeString` | DeliveryStatusTracker | time | screen | planned: 2.7 adoption |
| `components/restaurant/DeliveryStatusTracker.tsx` | 60 | `toLocaleTimeString` | DeliveryStatusTracker | time | screen | planned: 2.7 adoption |
| `components/restaurant/OrderDetailDrawer.tsx` | 498 | `displayMoney` | OrderDetailDrawer | money | screen | planned: 2.7 adoption |
| `components/restaurant/OrderDetailDrawer.tsx` | 544 | `displayMoney` | OrderDetailDrawer | money | screen | planned: 2.7 adoption |
| `components/restaurant/OrderDetailDrawer.tsx` | 613 | `displayMoney` | OrderDetailDrawer | money | screen | planned: 2.7 adoption |
| `components/restaurant/OrderDetailDrawer.tsx` | 633 | `displayMoney` | OrderDetailDrawer | money | screen | planned: 2.7 adoption |
| `components/restaurant/OrderDetailDrawer.tsx` | 637 | `displayMoney` | OrderDetailDrawer | money | screen | planned: 2.7 adoption |
| `components/restaurant/OrderDetailDrawer.tsx` | 667 | `displayMoney` | OrderDetailDrawer | money | screen | planned: 2.7 adoption |
| `components/restaurant/OrderDetailDrawer.tsx` | 673 | `displayMoney` | OrderDetailDrawer | money | screen | planned: 2.7 adoption |
| `components/ui/__tests__/pagination.test.tsx` | 226 | `toLocaleString` | module | number | screen | test |
| `components/ui/document-comments.tsx` | 255 | `formatDistanceToNow` | DocumentCommentsAndActivity | relative | screen | planned: 2.7 adoption |
| `components/ui/document-viewer.tsx` | 107 | `toFixed` | formatFileSize | number | screen | planned: 2.7 adoption |
| `components/ui/document-viewer.tsx` | 108 | `toFixed` | formatFileSize | number | screen | planned: 2.7 adoption |
| `components/ui/document-viewer.tsx` | 112 | `toLocaleString` | formatDate | number | screen | planned: 2.7 adoption |
| `components/ui/document-viewer.tsx` | 242 | `formatDate` | DocumentViewer | date | screen | planned: 2.7 adoption |
| `components/ui/editable-grid.tsx` | 165 | `toLocaleString` | EditableCell | number | screen | planned: 2.7 adoption |
| `components/ui/editable-grid.tsx` | 274 | `toLocaleString` | EditableCell | number | screen | planned: 2.7 adoption |
| `components/ui/editable-grid.tsx` | 275 | `toLocaleString` | EditableCell | number | screen | planned: 2.7 adoption |
| `components/ui/editable-grid.tsx` | 868 | `toLocaleString` | EditableGrid | number | screen | planned: 2.7 adoption |
| `components/ui/logo-upload.tsx` | 219 | `toFixed` | formatSize | number | screen | planned: 2.7 adoption |
| `components/ui/logo-upload.tsx` | 220 | `toFixed` | formatSize | number | screen | planned: 2.7 adoption |
| `components/ui/pagination.tsx` | 117 | `toLocaleString` | Pagination | number | screen | planned: 2.7 adoption |
| `components/ui/pagination.tsx` | 117 | `toLocaleString` | Pagination | number | screen | planned: 2.7 adoption |
| `components/ui/pagination.tsx` | 117 | `toLocaleString` | Pagination | number | screen | planned: 2.7 adoption |
| `components/ui/timeline.tsx` | 107 | `formatDistanceToNow` | TimelineItem | relative | screen | planned: 2.7 adoption |
| `components/ui/timeline.tsx` | 354 | `formatDistanceToNow` | ActivityList | relative | screen | planned: 2.7 adoption |
| `components/viewers/ExcelViewer.tsx` | 58 | `toLocaleString` | formatNumber | number | screen | planned: 2.7 adoption |
| `components/viewers/ExcelViewer.tsx` | 70 | `formatDate` | displayValue | date | screen | planned: 2.7 adoption |
| `components/viewers/ExcelViewer.tsx` | 524 | `toLocaleString` | ExcelViewer | number | screen | planned: 2.7 adoption |
| `components/viewers/ExcelViewer.tsx` | 524 | `toLocaleString` | ExcelViewer | number | screen | planned: 2.7 adoption |
| `components/viewers/TextViewer.tsx` | 137 | `toLocaleString` | TextViewer | number | screen | planned: 2.7 adoption |
| `components/viewers/TextViewer.tsx` | 137 | `toLocaleString` | TextViewer | number | screen | planned: 2.7 adoption |
| `components/viewers/TextViewer.tsx` | 180 | `toLocaleString` | TextViewer | number | screen | planned: 2.7 adoption |
| `components/viewers/TextViewer.tsx` | 180 | `toLocaleString` | TextViewer | number | screen | planned: 2.7 adoption |
| `components/work-order/WorkOrderPartsGrid.tsx` | 197 | `displayMoney` | WorkOrderPartsGrid | money | screen | planned: 2.7 adoption |
| `components/work-order/WorkOrderPartsGrid.tsx` | 211 | `toFixed` | WorkOrderPartsGrid | number | screen | planned: 2.7 adoption |
| `components/work-order/WorkOrderPartsGrid.tsx` | 268 | `toFixed` | WorkOrderPartsGrid | number | screen | planned: 2.7 adoption |
| `components/work-order/WorkOrderPartsGrid.tsx` | 387 | `toFixed` | WorkOrderPartsGrid | number | screen | planned: 2.7 adoption |
| `components/work-order/WorkOrderServicesGrid.tsx` | 181 | `displayMoney` | WorkOrderServicesGrid | money | screen | planned: 2.7 adoption |
| `components/workspace/blocks/NumberCardBlock.tsx` | 59 | `fCurrency` | NumberCardBlock | money | screen | planned: 2.7 adoption |
| `components/workspace/blocks/NumberCardBlock.tsx` | 59 | `toLocaleString` | NumberCardBlock | number | screen | planned: 2.7 adoption |
| `components/workspace/blocks/QuickListBlock.tsx` | 27 | `displayMoney` | formatValue | money | screen | planned: 2.7 adoption |
| `components/workspace/blocks/QuickListBlock.tsx` | 33 | `toLocaleDateString` | formatValue | date | screen | planned: 2.7 adoption |
| `components/workspace/charts/BarChart.tsx` | 108 | `toFixed` | formatValue | number | screen | planned: 2.7 adoption |
| `components/workspace/charts/BarChart.tsx` | 109 | `toFixed` | formatValue | number | screen | planned: 2.7 adoption |
| `components/workspace/charts/BarChart.tsx` | 110 | `toLocaleString` | formatValue | number | screen | planned: 2.7 adoption |
| `components/workspace/charts/DoughnutChart.tsx` | 118 | `toFixed` | formatTotal | number | screen | planned: 2.7 adoption |
| `components/workspace/charts/DoughnutChart.tsx` | 119 | `toFixed` | formatTotal | number | screen | planned: 2.7 adoption |
| `components/workspace/charts/DoughnutChart.tsx` | 120 | `toLocaleString` | formatTotal | number | screen | planned: 2.7 adoption |
| `components/workspace/charts/DoughnutChart.tsx` | 224 | `toFixed` | DoughnutChart | number | screen | planned: 2.7 adoption |
| `components/workspace/charts/DoughnutChart.tsx` | 263 | `toFixed` | DoughnutChart | number | screen | planned: 2.7 adoption |
| `components/workspace/charts/LineChart.tsx` | 103 | `toFixed` | formatValue | number | screen | planned: 2.7 adoption |
| `components/workspace/charts/LineChart.tsx` | 104 | `toFixed` | formatValue | number | screen | planned: 2.7 adoption |
| `components/workspace/charts/LineChart.tsx` | 105 | `toLocaleString` | formatValue | number | screen | planned: 2.7 adoption |
| `components/workspace/charts/PieChart.tsx` | 188 | `toFixed` | PieChart | number | screen | planned: 2.7 adoption |
| `components/workspace/charts/PieChart.tsx` | 188 | `toLocaleString` | PieChart | number | screen | planned: 2.7 adoption |
| `components/workspace/charts/PieChart.tsx` | 227 | `toFixed` | PieChart | number | screen | planned: 2.7 adoption |
| `hooks/__tests__/useCurrency.test.tsx` | 33 | `fCurrency` | module | money | screen | test |
| `hooks/__tests__/useCurrency.test.tsx` | 34 | `fCurrency` | module | money | screen | test |
| `hooks/__tests__/useCurrency.test.tsx` | 35 | `fCurrency` | module | money | screen | test |
| `hooks/__tests__/useCurrency.test.tsx` | 41 | `fCurrency` | module | money | screen | test |
| `hooks/__tests__/useCurrency.test.tsx` | 42 | `fCurrency` | module | money | screen | test |
| `hooks/__tests__/useFormatting.test.tsx` | 52 | `formatRelativeTime` | Probe | relative | screen | test |
| `hooks/__tests__/useFormatting.test.tsx` | 53 | `formatDateTime` | Probe | date-time | screen | test |
| `hooks/useCurrency.ts` | 18 | `Intl.NumberFormat` | groupDecimal | number | screen | planned: 2.7 adoption |
| `hooks/useCurrency.ts` | 62 | `formatMoney` | useCurrency | money | screen | planned: 2.7 adoption |
| `i18n/__fixtures__/hydration-probe.ts` | 24 | `formatRelativeTime` | module | relative | other | planned: 2.7 adoption |
| `i18n/__fixtures__/hydration-probe.ts` | 25 | `formatRelativeTime` | module | relative | other | planned: 2.7 adoption |
| `i18n/__fixtures__/hydration-probe.ts` | 26 | `formatDateTime` | module | date-time | other | planned: 2.7 adoption |
| `i18n/__tests__/config.test.ts` | 25 | `Intl.NumberFormat` | module | number | other | test |
| `i18n/__tests__/config.test.ts` | 26 | `Intl.NumberFormat` | module | number | other | test |
| `i18n/__tests__/formatting-context.pglite.test.ts` | 267 | `formatDateTime` | module | date-time | other | test |
| `i18n/__tests__/formatting-context.pglite.test.ts` | 273 | `formatDateTime` | module | date-time | other | test |
| `i18n/__tests__/formatting-context.pglite.test.ts` | 339 | `formatDateTime` | module | date-time | other | test |
| `i18n/__tests__/formatting-context.pglite.test.ts` | 345 | `formatDateTime` | module | date-time | other | test |
| `i18n/__tests__/formatting-hydration.test.tsx` | 44 | `formatRelativeTime` | Screen | relative | other | test |
| `i18n/__tests__/formatting-hydration.test.tsx` | 45 | `formatRelativeTime` | Screen | relative | other | test |
| `i18n/__tests__/formatting-hydration.test.tsx` | 46 | `formatDateTime` | Screen | date-time | other | test |
| `i18n/__tests__/formatting-performance.test.tsx` | 150 | `formatDateTime` | module | date-time | other | test |
| `i18n/__tests__/formatting-performance.test.tsx` | 151 | `formatRelativeTime` | module | relative | other | test |
| `i18n/__tests__/formatting-performance.test.tsx` | 166 | `formatDateTime` | module | date-time | other | test |
| `i18n/__tests__/formatting-performance.test.tsx` | 167 | `formatRelativeTime` | module | relative | other | test |
| `i18n/__tests__/formatting-performance.test.tsx` | 185 | `formatDateTime` | module | date-time | other | test |
| `i18n/__tests__/formatting-performance.test.tsx` | 186 | `formatRelativeTime` | module | relative | other | test |
| `i18n/__tests__/formatting-performance.test.tsx` | 195 | `formatDateTime` | module | date-time | other | test |
| `i18n/__tests__/formatting-performance.test.tsx` | 196 | `formatRelativeTime` | module | relative | other | test |
| `i18n/__tests__/formatting-performance.test.tsx` | 241 | `formatDateTime` | Screen | date-time | other | test |
| `i18n/__tests__/formatting-performance.test.tsx` | 241 | `formatRelativeTime` | Screen | relative | other | test |
| `i18n/__tests__/formatting.test.ts` | 142 | `formatRelativeTime` | module | relative | other | test |
| `i18n/__tests__/formatting.test.ts` | 143 | `formatRelativeTime` | module | relative | other | test |
| `i18n/__tests__/formatting.test.ts` | 273 | `formatDateTime` | module | date-time | other | test |
| `i18n/__tests__/formatting.test.ts` | 277 | `formatDateTime` | module | date-time | other | test |
| `i18n/__tests__/formatting.test.ts` | 380 | `formatRelativeTime` | module | relative | other | test |
| `i18n/__tests__/formatting.test.ts` | 384 | `formatRelativeTime` | module | relative | other | test |
| `i18n/__tests__/formatting.test.ts` | 388 | `formatRelativeTime` | module | relative | other | test |
| `i18n/__tests__/formatting.test.ts` | 392 | `formatRelativeTime` | module | relative | other | test |
| `i18n/__tests__/formatting.test.ts` | 396 | `formatRelativeTime` | module | relative | other | test |
| `i18n/__tests__/formatting.test.ts` | 400 | `formatRelativeTime` | module | relative | other | test |
| `i18n/__tests__/formatting.test.ts` | 405 | `formatRelativeTime` | module | relative | other | test |
| `i18n/__tests__/formatting.test.ts` | 409 | `formatRelativeTime` | module | relative | other | test |
| `i18n/__tests__/formatting.test.ts` | 413 | `formatRelativeTime` | module | relative | other | test |
| `i18n/__tests__/formatting.test.ts` | 446 | `formatDateTime` | module | date-time | other | test |
| `i18n/__tests__/formatting.test.ts` | 447 | `formatDateTime` | module | date-time | other | test |
| `i18n/__tests__/formatting.test.ts` | 449 | `formatRelativeTime` | module | relative | other | test |
| `i18n/__tests__/formatting.test.ts` | 450 | `formatRelativeTime` | module | relative | other | test |
| `i18n/formatting.ts` | 439 | `Intl.NumberFormat` | numberFormatter | number | other | planned: 2.7 adoption |
| `i18n/formatting.ts` | 450 | `Intl.DateTimeFormat` | dateFormatter | date-time | other | planned: 2.7 adoption |
| `i18n/formatting.ts` | 459 | `Intl.RelativeTimeFormat` | relativeFormatter | relative | other | planned: 2.7 adoption |
| `lib/accounting/auto-post.ts` | 303 | `moneyText` | postSaleToGL | money | service | planned: 2.7 adoption |
| `lib/accounting/auto-post.ts` | 324 | `moneyText` | postSaleToGL | money | service | planned: 2.7 adoption |
| `lib/accounting/auto-post.ts` | 325 | `moneyText` | postSaleToGL | money | service | planned: 2.7 adoption |
| `lib/accounting/auto-post.ts` | 723 | `moneyText` | postPurchaseToGL | money | service | planned: 2.7 adoption |
| `lib/accounting/auto-post.ts` | 738 | `moneyText` | postPurchaseToGL | money | service | planned: 2.7 adoption |
| `lib/accounting/auto-post.ts` | 1031 | `moneyText` | postStockAdjustmentToGL | money | service | planned: 2.7 adoption |
| `lib/accounting/auto-post.ts` | 1155 | `moneyText` | postWorkOrderPartsToGL | money | service | planned: 2.7 adoption |
| `lib/accounting/auto-post.ts` | 1247 | `moneyText` | postWorkOrderInvoiceWipToGL | money | service | planned: 2.7 adoption |
| `lib/accounting/auto-post.ts` | 1247 | `moneyText` | postWorkOrderInvoiceWipToGL | money | service | planned: 2.7 adoption |
| `lib/accounting/auto-post.ts` | 1325 | `moneyText` | postStockTransferToGL | money | service | planned: 2.7 adoption |
| `lib/ai/anomaly-detector.ts` | 95 | `toFixed` | _checkSaleAsync | number | service | planned: 2.7 adoption |
| `lib/ai/anomaly-detector.ts` | 98 | `toFixed` | _checkSaleAsync | number | service | planned: 2.7 adoption |
| `lib/ai/anomaly-detector.ts` | 192 | `toLocaleString` | _checkWorkOrderAsync | number | service | planned: 2.7 adoption |
| `lib/ai/anomaly-detector.ts` | 251 | `toFixed` | _checkStockAsync | number | service | planned: 2.7 adoption |
| `lib/ai/anomaly-detector.ts` | 256 | `toFixed` | _checkStockAsync | number | service | planned: 2.7 adoption |
| `lib/ai/anomaly-detector.ts` | 333 | `toLocaleString` | _checkRefundAsync | number | service | planned: 2.7 adoption |
| `lib/ai/anomaly-detector.ts` | 412 | `toFixed` | _checkPurchaseAsync | number | service | planned: 2.7 adoption |
| `lib/ai/anomaly-detector.ts` | 418 | `toFixed` | _checkPurchaseAsync | number | service | planned: 2.7 adoption |
| `lib/ai/anomaly-detector.ts` | 430 | `toLocaleString` | _checkPurchaseAsync | number | service | planned: 2.7 adoption |
| `lib/ai/anomaly-detector.ts` | 486 | `toFixed` | _checkPriceChangeAsync | number | service | planned: 2.7 adoption |
| `lib/ai/anomaly-detector.ts` | 491 | `toFixed` | _checkPriceChangeAsync | number | service | planned: 2.7 adoption |
| `lib/ai/anomaly-detector.ts` | 521 | `toFixed` | _checkPriceChangeAsync | number | service | planned: 2.7 adoption |
| `lib/ai/anomaly-detector.ts` | 526 | `toFixed` | _checkPriceChangeAsync | number | service | planned: 2.7 adoption |
| `lib/ai/calculation-auditor.ts` | 54 | `formatMoneyPlain` | _auditSaleAsync | money | service | planned: 2.7 adoption |
| `lib/ai/calculation-auditor.ts` | 54 | `formatMoneyPlain` | _auditSaleAsync | money | service | planned: 2.7 adoption |
| `lib/ai/calculation-auditor.ts` | 54 | `formatMoneyPlain` | _auditSaleAsync | money | service | planned: 2.7 adoption |
| `lib/ai/calculation-auditor.ts` | 175 | `formatMoneyPlain` | _auditWorkOrderAsync | money | service | planned: 2.7 adoption |
| `lib/ai/calculation-auditor.ts` | 175 | `formatMoneyPlain` | _auditWorkOrderAsync | money | service | planned: 2.7 adoption |
| `lib/ai/calculation-auditor.ts` | 175 | `formatMoneyPlain` | _auditWorkOrderAsync | money | service | planned: 2.7 adoption |
| `lib/ai/chat-tools.ts` | 51 | `toLocaleString` | module | number | service | planned: 2.7 adoption |
| `lib/ai/chat-tools.ts` | 82 | `toLocaleString` | module | number | service | planned: 2.7 adoption |
| `lib/ai/chat-tools.ts` | 82 | `toLocaleString` | module | number | service | planned: 2.7 adoption |
| `lib/ai/chat-tools.ts` | 110 | `toLocaleString` | module | number | service | planned: 2.7 adoption |
| `lib/ai/chat-tools.ts` | 138 | `toLocaleString` | module | number | service | planned: 2.7 adoption |
| `lib/ai/chat-tools.ts` | 202 | `toLocaleString` | module | number | service | planned: 2.7 adoption |
| `lib/ai/chat-tools.ts` | 256 | `toLocaleString` | module | number | service | planned: 2.7 adoption |
| `lib/ai/chat-tools.ts` | 302 | `toLocaleString` | module | number | service | planned: 2.7 adoption |
| `lib/ai/chat-tools.ts` | 302 | `toLocaleString` | module | number | service | planned: 2.7 adoption |
| `lib/ai/chat-tools.ts` | 326 | `toLocaleString` | module | number | service | planned: 2.7 adoption |
| `lib/ai/chat-tools.ts` | 354 | `toLocaleString` | module | number | service | planned: 2.7 adoption |
| `lib/ai/chat-tools.ts` | 390 | `toLocaleString` | module | number | service | planned: 2.7 adoption |
| `lib/ai/chat-tools.ts` | 390 | `toLocaleString` | module | number | service | planned: 2.7 adoption |
| `lib/ai/chat-tools.ts` | 408 | `toLocaleString` | module | number | service | planned: 2.7 adoption |
| `lib/ai/chat-tools.ts` | 426 | `toLocaleString` | module | number | service | planned: 2.7 adoption |
| `lib/ai/chat-tools.ts` | 452 | `toLocaleDateString` | module | date | service | planned: 2.7 adoption |
| `lib/ai/chat-tools.ts` | 606 | `toLocaleString` | module | number | service | planned: 2.7 adoption |
| `lib/ai/chat-tools.ts` | 656 | `toLocaleString` | module | number | service | planned: 2.7 adoption |
| `lib/ai/chat-tools.ts` | 754 | `toLocaleString` | module | number | service | planned: 2.7 adoption |
| `lib/ai/chat-tools.ts` | 754 | `toLocaleString` | module | number | service | planned: 2.7 adoption |
| `lib/ai/chat-tools.ts` | 817 | `toLocaleString` | module | number | service | planned: 2.7 adoption |
| `lib/ai/chat-tools.ts` | 818 | `toLocaleString` | module | number | service | planned: 2.7 adoption |
| `lib/ai/chat-tools.ts` | 870 | `toLocaleString` | module | number | service | planned: 2.7 adoption |
| `lib/ai/chat-tools.ts` | 870 | `toLocaleString` | module | number | service | planned: 2.7 adoption |
| `lib/ai/chat-tools.ts` | 870 | `toLocaleString` | module | number | service | planned: 2.7 adoption |
| `lib/ai/prompts.ts` | 88 | `toLocaleString` | formatMetricsForPrompt | number | service | planned: 2.7 adoption |
| `lib/ai/prompts.ts` | 92 | `toLocaleString` | formatMetricsForPrompt | number | service | planned: 2.7 adoption |
| `lib/ai/prompts.ts` | 96 | `toLocaleString` | formatMetricsForPrompt | number | service | planned: 2.7 adoption |
| `lib/ai/prompts.ts` | 100 | `toLocaleString` | formatMetricsForPrompt | number | service | planned: 2.7 adoption |
| `lib/ai/prompts.ts` | 102 | `toFixed` | formatMetricsForPrompt | number | service | planned: 2.7 adoption |
| `lib/ai/prompts.ts` | 110 | `toLocaleString` | formatMetricsForPrompt | number | service | planned: 2.7 adoption |
| `lib/ai/smart-warnings.ts` | 54 | `toFixed` | validateSaleWarnings | number | service | planned: 2.7 adoption |
| `lib/ai/smart-warnings.ts` | 55 | `toFixed` | validateSaleWarnings | number | service | planned: 2.7 adoption |
| `lib/ai/smart-warnings.ts` | 64 | `toFixed` | validateSaleWarnings | number | service | planned: 2.7 adoption |
| `lib/ai/smart-warnings.ts` | 65 | `toFixed` | validateSaleWarnings | number | service | planned: 2.7 adoption |
| `lib/ai/smart-warnings.ts` | 97 | `toFixed` | validateSaleWarnings | number | service | planned: 2.7 adoption |
| `lib/ai/smart-warnings.ts` | 246 | `toFixed` | validatePurchaseWarnings | number | service | planned: 2.7 adoption |
| `lib/ai/smart-warnings.ts` | 256 | `toFixed` | validatePurchaseWarnings | number | service | planned: 2.7 adoption |
| `lib/ai/smart-warnings.ts` | 272 | `toFixed` | validatePurchaseWarnings | number | service | planned: 2.7 adoption |
| `lib/ai/smart-warnings.ts` | 327 | `toFixed` | validateStockWarnings | number | service | planned: 2.7 adoption |
| `lib/ai/smart-warnings.ts` | 328 | `toFixed` | validateStockWarnings | number | service | planned: 2.7 adoption |
| `lib/ai/smart-warnings.ts` | 337 | `toFixed` | validateStockWarnings | number | service | planned: 2.7 adoption |
| `lib/ai/smart-warnings.ts` | 434 | `toFixed` | validatePriceChangeWarnings | number | service | planned: 2.7 adoption |
| `lib/ai/smart-warnings.ts` | 450 | `toFixed` | validatePriceChangeWarnings | number | service | planned: 2.7 adoption |
| `lib/ai/smart-warnings.ts` | 466 | `toFixed` | validatePriceChangeWarnings | number | service | planned: 2.7 adoption |
| `lib/ai/smart-warnings.ts` | 520 | `displayMoney` | formatAmount | money | service | planned: 2.7 adoption |
| `lib/branches/timezone.ts` | 14 | `Intl.DateTimeFormat` | isValidTimeZone | date-time | service | planned: 2.7 adoption |
| `lib/commissions/__tests__/salon-4-5-reversals.pglite.test.ts` | 397 | `toFixed` | module | number | service | test |
| `lib/config/index.ts` | 28 | `formatMoney` | formatCurrencyConfig | money | service | planned: 2.7 adoption |
| `lib/config/index.ts` | 30 | `formatMoney` | formatCurrencyConfig | money | service | planned: 2.7 adoption |
| `lib/config/index.ts` | 39 | `formatMoney` | formatCurrencyShort | money | service | planned: 2.7 adoption |
| `lib/config/index.ts` | 41 | `formatMoney` | formatCurrencyShort | money | service | planned: 2.7 adoption |
| `lib/db/storage-quota.ts` | 171 | `toFixed` | formatBytes | number | service | planned: 2.7 adoption |
| `lib/db/storage-quota.ts` | 172 | `toFixed` | formatBytes | number | service | planned: 2.7 adoption |
| `lib/db/storage-quota.ts` | 173 | `toFixed` | formatBytes | number | service | planned: 2.7 adoption |
| `lib/dealership/import-currencies.ts` | 150 | `Intl.NumberFormat` | formatImportMoney | number | service | PM3 exclusion — untouched |
| `lib/dealership/import-tax-calculator.ts` | 370 | `formatMoney` | fmt | money | service | planned: 2.7 adoption |
| `lib/import-export/import-utils.ts` | 173 | `toLocaleString` | readFirstSheetRows | number | service | planned: 2.7 adoption |
| `lib/import-export/import-utils.ts` | 243 | `toLocaleString` | parseXlsx | number | service | planned: 2.7 adoption |
| `lib/labels/label-renderer.ts` | 24 | `moneyText` | encodePriceCode | money | service | planned: 2.7 adoption |
| `lib/labels/label-renderer.ts` | 122 | `moneyText` | resolveField | money | service | planned: 2.7 adoption |
| `lib/labels/label-renderer.ts` | 124 | `moneyText` | resolveField | money | service | planned: 2.7 adoption |
| `lib/labels/label-renderer.ts` | 127 | `moneyText` | resolveField | money | service | planned: 2.7 adoption |
| `lib/labels/label-renderer.ts` | 131 | `moneyText` | resolveField | money | service | planned: 2.7 adoption |
| `lib/money/__tests__/format.test.ts` | 5 | `formatMoney` | module | money | service | test |
| `lib/money/__tests__/format.test.ts` | 6 | `formatMoney` | module | money | service | test |
| `lib/money/__tests__/format.test.ts` | 7 | `formatMoney` | module | money | service | test |
| `lib/money/__tests__/format.test.ts` | 11 | `formatMoney` | module | money | service | test |
| `lib/money/__tests__/format.test.ts` | 12 | `formatMoney` | module | money | service | test |
| `lib/money/__tests__/format.test.ts` | 16 | `formatMoney` | module | money | service | test |
| `lib/money/__tests__/format.test.ts` | 20 | `formatMoney` | module | money | service | test |
| `lib/money/__tests__/format.test.ts` | 24 | `formatMoney` | module | money | service | test |
| `lib/money/__tests__/format.test.ts` | 25 | `formatMoney` | module | money | service | test |
| `lib/money/__tests__/format.test.ts` | 26 | `formatMoney` | module | money | service | test |
| `lib/money/__tests__/format.test.ts` | 30 | `formatMoney` | module | money | service | test |
| `lib/money/__tests__/format.test.ts` | 36 | `formatMoneyPlain` | module | money | service | test |
| `lib/money/__tests__/format.test.ts` | 37 | `formatMoneyPlain` | module | money | service | test |
| `lib/money/__tests__/format.test.ts` | 38 | `formatMoneyPlain` | module | money | service | test |
| `lib/money/format.ts` | 73 | `Intl.NumberFormat` | groupDecimalString | number | service | planned: 2.7 adoption |
| `lib/money/format.ts` | 81 | `Intl.NumberFormat` | groupDecimalString | number | service | planned: 2.7 adoption |
| `lib/notifications/templates/__tests__/preview-parity.test.ts` | 35 | `toLocaleDateString` | clockVariables | date | sms-email | test |
| `lib/notifications/templates/__tests__/preview-parity.test.ts` | 40 | `toLocaleTimeString` | clockVariables | time | sms-email | test |
| `lib/notifications/templates/__tests__/preview-parity.test.ts` | 172 | `toLocaleDateString` | module | date | sms-email | test |
| `lib/notifications/templates/__tests__/preview-parity.test.ts` | 175 | `toLocaleTimeString` | module | time | sms-email | test |
| `lib/notifications/templates/__tests__/preview-parity.test.ts` | 181 | `displayMoney` | module | money | sms-email | test |
| `lib/notifications/templates/preview.ts` | 51 | `toLocaleDateString` | sampleTemplateVariables | date | sms-email | planned: 2.7 adoption |
| `lib/notifications/templates/preview.ts` | 52 | `toLocaleTimeString` | sampleTemplateVariables | time | sms-email | planned: 2.7 adoption |
| `lib/notifications/templates/preview.ts` | 99 | `displayMoney` | formatCurrencyForPreview | money | sms-email | planned: 2.7 adoption |
| `lib/notifications/templates/renderer.ts` | 89 | `formatDate` | buildVariables | date | sms-email | planned: 2.7 adoption |
| `lib/notifications/templates/renderer.ts` | 90 | `formatTime` | buildVariables | time | sms-email | planned: 2.7 adoption |
| `lib/notifications/templates/renderer.ts` | 145 | `formatDate` | buildVariables | date | sms-email | planned: 2.7 adoption |
| `lib/notifications/templates/renderer.ts` | 174 | `formatDate` | buildVariables | date | sms-email | planned: 2.7 adoption |
| `lib/notifications/templates/renderer.ts` | 177 | `formatDate` | buildVariables | date | sms-email | planned: 2.7 adoption |
| `lib/notifications/templates/renderer.ts` | 212 | `formatDate` | buildVariables | date | sms-email | planned: 2.7 adoption |
| `lib/notifications/templates/renderer.ts` | 381 | `toLocaleDateString` | formatDate | date | sms-email | planned: 2.7 adoption |
| `lib/notifications/templates/renderer.ts` | 389 | `toLocaleTimeString` | formatTime | time | sms-email | planned: 2.7 adoption |
| `lib/payments/gateways/tenant-sale-payment.ts` | 321 | `moneyText` | applyTenantSalePayment | money | service | planned: 2.7 adoption |
| `lib/payments/gateways/tenant-sale-payment.ts` | 370 | `moneyText` | applyTenantSalePayment | money | service | planned: 2.7 adoption |
| `lib/payments/gateways/tenant-sale-payment.ts` | 627 | `Intl.DateTimeFormat` | paymentDateIn | date-time | service | planned: 2.7 adoption |
| `lib/pos/open-shift.ts` | 212 | `moneyText` | cashOfTenders | money | service | planned: 2.7 adoption |
| `lib/pos/profile-rules.ts` | 476 | `moneyText` | resolveCartLinePrices | money | service | planned: 2.7 adoption |
| `lib/reports/business-specific.ts` | 64 | `moneyText` | getServiceRevenue | money | service | planned: 2.7 adoption |
| `lib/reports/export.ts` | 102 | `toFixed` | exportToCSV | number | service | planned: 2.7 adoption |
| `lib/reports/sales-by-staff.ts` | 117 | `moneyText` | inclusiveTaxMinor | money | service | planned: 2.7 adoption |
| `lib/reports/sales-by-staff.ts` | 124 | `moneyText` | inclusiveTaxMinor | money | service | planned: 2.7 adoption |
| `lib/reports/sales-by-staff.ts` | 166 | `moneyText` | saleTaxIsInclusive | money | service | planned: 2.7 adoption |
| `lib/reports/sales-by-staff.ts` | 167 | `moneyText` | saleTaxIsInclusive | money | service | planned: 2.7 adoption |
| `lib/reports/sales-by-staff.ts` | 168 | `moneyText` | saleTaxIsInclusive | money | service | planned: 2.7 adoption |
| `lib/reports/sales-by-staff.ts` | 266 | `moneyText` | getSalesByStaff | money | service | planned: 2.7 adoption |
| `lib/reports/sales.ts` | 89 | `moneyText` | getUncollectedAmounts | money | service | planned: 2.7 adoption |
| `lib/reports/sales.ts` | 90 | `moneyText` | getUncollectedAmounts | money | service | planned: 2.7 adoption |
| `lib/reports/sales.ts` | 93 | `moneyText` | getUncollectedAmounts | money | service | planned: 2.7 adoption |
| `lib/reports/sales.ts` | 102 | `moneyText` | getUncollectedAmounts | money | service | planned: 2.7 adoption |
| `lib/reports/sales.ts` | 241 | `moneyText` | getSalesSummary | money | service | planned: 2.7 adoption |
| `lib/reports/sales.ts` | 518 | `moneyText` | getDailySales | money | service | planned: 2.7 adoption |
| `lib/reports/sales.ts` | 743 | `moneyText` | getTaxReport | money | service | planned: 2.7 adoption |
| `lib/reports/sales.ts` | 744 | `moneyText` | getTaxReport | money | service | planned: 2.7 adoption |
| `lib/reports/sales.ts` | 752 | `moneyText` | getTaxReport | money | service | planned: 2.7 adoption |
| `lib/reports/sales.ts` | 753 | `moneyText` | getTaxReport | money | service | planned: 2.7 adoption |
| `lib/reports/tender-amounts.ts` | 106 | `moneyText` | getChangeByDay | money | service | planned: 2.7 adoption |
| `lib/reports/tender-amounts.ts` | 112 | `moneyText` | getChangeByDay | money | service | planned: 2.7 adoption |
| `lib/reports/tender-amounts.ts` | 113 | `moneyText` | getChangeByDay | money | service | planned: 2.7 adoption |
| `lib/reports/tender-amounts.ts` | 171 | `moneyText` | getTenderAmountsByMethod | money | service | planned: 2.7 adoption |
| `lib/sales/outstanding.ts` | 898 | `moneyText` | appliedOf | money | service | planned: 2.7 adoption |
| `lib/sales/return-amount.ts` | 261 | `moneyText` | computeReturnAmount | money | service | planned: 2.7 adoption |
| `lib/sales/return-amount.ts` | 262 | `moneyText` | computeReturnAmount | money | service | planned: 2.7 adoption |
| `lib/sales/return-amount.ts` | 263 | `moneyText` | computeReturnAmount | money | service | planned: 2.7 adoption |
| `lib/sales/return-amount.ts` | 278 | `moneyText` | attributeExistingReturnItem | money | service | planned: 2.7 adoption |
| `lib/sales/return-amount.ts` | 279 | `moneyText` | attributeExistingReturnItem | money | service | planned: 2.7 adoption |
| `lib/sales/return-amount.ts` | 280 | `moneyText` | attributeExistingReturnItem | money | service | planned: 2.7 adoption |
| `lib/sales/return-amount.ts` | 507 | `moneyText` | computeReturnAmount | money | service | planned: 2.7 adoption |
| `lib/sales/return-amount.ts` | 519 | `moneyText` | computeReturnAmount | money | service | planned: 2.7 adoption |
| `lib/utils/__tests__/money-values.test.ts` | 24 | `displayMoney` | module | money | service | test |
| `lib/utils/__tests__/money-values.test.ts` | 25 | `displayMoney` | module | money | service | test |
| `lib/utils/__tests__/money-values.test.ts` | 26 | `displayMoney` | module | money | service | test |
| `lib/utils/__tests__/money-values.test.ts` | 27 | `displayMoney` | module | money | service | test |
| `lib/utils/__tests__/money-values.test.ts` | 31 | `displayMoney` | module | money | service | test |
| `lib/utils/__tests__/money-values.test.ts` | 32 | `displayMoney` | module | money | service | test |
| `lib/utils/__tests__/money-values.test.ts` | 36 | `displayMoney` | module | money | service | test |
| `lib/utils/__tests__/money-values.test.ts` | 40 | `displayMoney` | module | money | service | test |
| `lib/utils/__tests__/money-values.test.ts` | 41 | `displayMoney` | module | money | service | test |
| `lib/utils/__tests__/money-values.test.ts` | 45 | `displayMoney` | module | money | service | test |
| `lib/utils/__tests__/money-values.test.ts` | 46 | `displayMoney` | module | money | service | test |
| `lib/utils/__tests__/money-values.test.ts` | 47 | `displayMoney` | module | money | service | test |
| `lib/utils/__tests__/money-values.test.ts` | 51 | `displayMoney` | module | money | service | test |
| `lib/utils/__tests__/money-values.test.ts` | 52 | `displayMoney` | module | money | service | test |
| `lib/utils/__tests__/money-values.test.ts` | 53 | `displayMoney` | module | money | service | test |
| `lib/utils/__tests__/money-values.test.ts` | 57 | `displayMoney` | module | money | service | test |
| `lib/utils/__tests__/money-values.test.ts` | 58 | `displayMoney` | module | money | service | test |
| `lib/utils/__tests__/money-values.test.ts` | 62 | `displayMoney` | module | money | service | test |
| `lib/utils/currency.ts` | 368 | `formatMoney` | formatMoneySafely | money | service | planned: 2.7 adoption |
| `lib/utils/currency.ts` | 371 | `formatMoney` | formatMoneySafely | money | service | planned: 2.7 adoption |
| `lib/utils/currency.ts` | 629 | `toFixed` | toDecimalString | number | service | planned: 2.7 adoption |
| `lib/utils/date-format.ts` | 50 | `toLocaleDateString` | formatDate | date | service | planned: 2.7 adoption |
| `lib/utils/date-format.ts` | 72 | `toLocaleTimeString` | formatTime | time | service | planned: 2.7 adoption |
| `lib/utils/date-format.ts` | 92 | `formatDate` | formatDateTime | date | service | planned: 2.7 adoption |
| `lib/utils/date-format.ts` | 93 | `formatTime` | formatDateTime | time | service | planned: 2.7 adoption |
| `lib/utils/date-format.ts` | 119 | `Intl.RelativeTimeFormat` | formatRelativeTime | relative | service | planned: 2.7 adoption |
| `lib/utils/date-format.ts` | 130 | `formatDate` | formatRelativeTime | date | service | planned: 2.7 adoption |
| `lib/utils/date-format.ts` | 256 | `toLocaleTimeString` | formatTenantDateTime | time | service | planned: 2.7 adoption |
| `lib/utils/item-display.ts` | 80 | `toFixed` | buildItemSearchOption | number | service | planned: 2.7 adoption |
| `lib/utils/menu-availability.ts` | 58 | `formatTime` | formatAvailabilityWindow | time | service | planned: 2.7 adoption |
| `lib/utils/menu-availability.ts` | 58 | `formatTime` | formatAvailabilityWindow | time | service | planned: 2.7 adoption |
| `lib/utils/menu-availability.ts` | 64 | `formatTime` | formatAvailabilityWindow | time | service | planned: 2.7 adoption |
| `lib/utils/menu-availability.ts` | 67 | `formatTime` | formatAvailabilityWindow | time | service | planned: 2.7 adoption |
| `lib/utils/money-values.ts` | 28 | `toFixed` | toAmountText | number | service | planned: 2.7 adoption |
| `lib/utils/money-values.ts` | 45 | `moneyText` | moneyNumber | money | service | planned: 2.7 adoption |
| `lib/utils/money-values.ts` | 72 | `formatMoney` | displayMoney | money | service | planned: 2.7 adoption |
| `lib/utils/pos-calculations.ts` | 576 | `displayMoney` | formatPOSCurrency | money | service | planned: 2.7 adoption |
| `lib/utils/tax-recalculate.ts` | 81 | `toFixed` | amountText | number | service | planned: 2.7 adoption |
| `lib/utils/tax.ts` | 302 | `toFixed` | formatTaxRate | number | service | planned: 2.7 adoption |
| `lib/utils/tax.ts` | 305 | `toFixed` | formatTaxRate | number | service | planned: 2.7 adoption |
| `lib/utils/validation.ts` | 56 | `formatMoney` | formatCurrencySimple | money | service | planned: 2.7 adoption |
| `lib/utils/validation.ts` | 58 | `formatMoney` | formatCurrencySimple | money | service | planned: 2.7 adoption |
| `lib/validation/schemas/sales.ts` | 47 | `toFixed` | module | number | service | planned: 2.7 adoption |
| `lib/workspace/metrics.ts` | 242 | `toLocaleDateString` | module | date | service | planned: 2.7 adoption |
| `lib/workspace/metrics.ts` | 292 | `moneyText` | module | money | service | planned: 2.7 adoption |
| `lib/workspace/metrics.ts` | 382 | `toLocaleDateString` | module | date | service | planned: 2.7 adoption |
