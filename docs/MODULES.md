# Module and source directory
[Project](PROJECT.md) · [Status and gates](ISSUES.md) · [Planning](ROADMAP.md)

Generated from the [registry](management/PROJECT-STATUS.json). Use execution/context.py with a role and ID to resolve the evidence, original wording and source files. Empty mappings require investigation.

| Module | Packages | Source tasks | Execution units |
|---|---|---:|---:|
| [General ledger and journals](modules/accounting/README.md) | GL | 0 | 1 |
| [Account membership](modules/accounts/README.md) | ACC | 0 | 1 |
| [Service booking and deposits](modules/appointments/README.md) | BOOK, DEP | 124 | 60 |
| [AI and client diagnostics](modules/assistance/README.md) | AI | 0 | 1 |
| [Attendance and shifts](modules/attendance/README.md) | ATT | 194 | 121 |
| [Document and activity history](modules/audit/README.md) | AUDIT | 0 | 1 |
| [Subscription billing](modules/billing/README.md) | BILL | 0 | 2 |
| [Branch operations](modules/branches/README.md) | BR | 0 | 1 |
| [Product catalogue and prices](modules/catalog/README.md) | CAT, VAR | 47 | 38 |
| [Commission posting](modules/commissions/README.md) | COMM | 0 | 1 |
| [Company setup](modules/companies/README.md) | ORG | 0 | 1 |
| [FIFO inventory costing](modules/costing/README.md) | FIFO | 33 | 43 |
| [Customer exposure](modules/credit/README.md) | CREDIT | 34 | 51 |
| [Customer pickup display](modules/customer-display/README.md) | DISPLAY | 102 | 60 |
| [Customer records](modules/customers/README.md) | CUS | 0 | 1 |
| [Import and export](modules/data-exchange/README.md) | DATA | 0 | 1 |
| [Vehicle dealership](modules/dealership/README.md) | DEAL | 0 | 1 |
| [Restaurant delivery](modules/delivery/README.md) | DEL, PLAT | 210 | 126 |
| [Private files and attachments](modules/files/README.md) | FILE | 0 | 1 |
| [Guest table orders](modules/guest-ordering/README.md) | QR | 127 | 96 |
| [Sign-in and account recovery](modules/identity/README.md) | ID | 0 | 8 |
| [Stock operations and reconciliation](modules/inventory/README.md) | STOCK, LEDGER, BATCH, WASTE, STOREQA | 463 | 368 |
| [Tenant reference integrity](modules/isolation/README.md) | SEC | 202 | 120 |
| [Background processing](modules/jobs/README.md) | WORK | 0 | 3 |
| [Kitchen workflow](modules/kitchen/README.md) | KDS, STATION | 227 | 138 |
| [Leave and overtime](modules/leave/README.md) | LEAVE | 74 | 49 |
| [Bilingual presentation](modules/localization/README.md) | LANG | 117 | 61 |
| [Loyalty and stored value](modules/loyalty/README.md) | LOY | 0 | 2 |
| [Exact amounts and currencies](modules/money/README.md) | MONEY | 0 | 7 |
| [Messaging and alerts](modules/notifications/README.md) | MSG | 0 | 1 |
| [Offline checkout and recovery](modules/offline/README.md) | OFF, HAND | 178 | 87 |
| [Runtime and deployment](modules/operations/README.md) | OPS | 0 | 44 |
| [Layaway and fulfilment](modules/orders/README.md) | LAY | 0 | 1 |
| [Tenders and gateways](modules/payments/README.md) | PAY, PROV | 8 | 12 |
| [Monthly payroll](modules/payroll/README.md) | PAYROLL | 41 | 19 |
| [Performance assurance](modules/performance/README.md) | PERF | 0 | 2 |
| [Role and permission checks](modules/permissions/README.md) | ACL | 0 | 1 |
| [Platform administration](modules/platform/README.md) | ADMIN | 0 | 1 |
| [Documents and printing](modules/printing/README.md) | PRINT | 3 | 5 |
| [Production and service materials](modules/production/README.md) | PROD | 47 | 37 |
| [Public site](modules/public-site/README.md) | WEB | 0 | 2 |
| [Procurement and receiving](modules/purchasing/README.md) | BUY | 17 | 14 |
| [Cashier and shifts](modules/register/README.md) | POS | 14 | 20 |
| [Reporting and exports](modules/reporting/README.md) | REPORT | 11 | 11 |
| [Table and bill service](modules/restaurant/README.md) | REST, SPLIT, FEE, RESTQA | 529 | 303 |
| [Sales and refunds](modules/sales/README.md) | SALE, RET | 0 | 5 |
| [Salon statements and acceptance](modules/salon/README.md) | SALON, SALQA | 175 | 87 |
| [Staff records](modules/staff/README.md) | HR | 86 | 52 |
| [Suppliers and quotations](modules/suppliers/README.md) | SUP | 0 | 1 |
| [Commercial and physical units](modules/units/README.md) | UNIT, CHECK, HOLD, REV, UOFF | 131 | 104 |
| [Warehouse scope](modules/warehouses/README.md) | WH | 0 | 1 |
| [Workshop and insurance](modules/workshop/README.md) | AUTO | 0 | 1 |

## Source stations
Original requirements, exceptions, acceptance conditions and tasks remain authoritative. Additional sources are in [the source catalog](management/SOURCES.md).

- i18n-2-7-formatting · Station 2.7 — Numbers, dates, relative times and currency in Arabic and English · [spec](../docs/pospay/specs/i18n-2-7-formatting/spec.md) · [plan](../docs/pospay/specs/i18n-2-7-formatting/plan.md) · [taskFile](../docs/pospay/specs/i18n-2-7-formatting/tasks.md) · LANG
- money-3dp · Feature Specification: Exact 3-decimal money with Kuwaiti dinar and Gulf defaults · [spec](../docs/pospay/specs/money-3dp/spec.md) · [plan](../docs/pospay/specs/money-3dp/plan.md) · MONEY
- 002 · Feature Specification: Order-to-kitchen integrity (station 5.0) · [spec](../specs/002-order-to-kitchen-integrity/spec.md) · [plan](../specs/002-order-to-kitchen-integrity/plan.md) · [taskFile](../specs/002-order-to-kitchen-integrity/tasks.md) · REST
- 003 · Feature Specification: Salon 4.6 — Commission Statement · [spec](../specs/003-salon-commission-statement/spec.md) · [plan](../specs/003-salon-commission-statement/plan.md) · [taskFile](../specs/003-salon-commission-statement/tasks.md) · SALON, COMM
- 004 · Feature Specification: Kitchen output and browser printing (station 5.3) · [spec](../specs/004-kitchen-ticket-printing/spec.md) · [plan](../specs/004-kitchen-ticket-printing/plan.md) · [taskFile](../specs/004-kitchen-ticket-printing/tasks.md) · KDS, PRINT
- 005 · Feature Specification: Constant-time password recovery responses · [spec](../specs/005-forgot-password-constant-time/spec.md) · [plan](../specs/005-forgot-password-constant-time/plan.md) · ID
- 006 · Feature Specification: Offline POS with a durable queue (stations 5.6/5.7) · [spec](../specs/006-offline-pos/spec.md) · [plan](../specs/006-offline-pos/plan.md) · [taskFile](../specs/006-offline-pos/tasks.md) · OFF
- 007 · Feature Specification: Tenant-Scoped References on Writes · [spec](../specs/007-tenant-scoped-references/spec.md) · [plan](../specs/007-tenant-scoped-references/plan.md) · [taskFile](../specs/007-tenant-scoped-references/tasks.md) · SEC, AUTO, DEAL
- 008 · Feature Specification: Restaurant POS UI batch · [spec](../specs/008-restaurant-pos-ui-batch/spec.md) · [plan](../specs/008-restaurant-pos-ui-batch/plan.md) · [taskFile](../specs/008-restaurant-pos-ui-batch/tasks.md) · POS
- 009 · Feature Specification: Restaurant bill split (station 5.1) · [spec](../specs/009-bill-split/spec.md) · [plan](../specs/009-bill-split/plan.md) · [taskFile](../specs/009-bill-split/tasks.md) · SPLIT
- 010 · Feature Specification — Salon 4.13 — Staff File · [spec](../specs/010-salon-staff-file/spec.md) · [plan](../specs/010-salon-staff-file/plan.md) · [taskFile](../specs/010-salon-staff-file/tasks.md) · HR
- 011 · Feature Specification: Salon 4.7 — QR Attendance · [spec](../specs/011-salon-qr-attendance/spec.md) · [plan](../specs/011-salon-qr-attendance/plan.md) · [taskFile](../specs/011-salon-qr-attendance/tasks.md) · ATT
- 012 · Feature Specification: Station 4.8 — Attendance Location, Shifts and Lateness · [spec](../specs/012-salon-location-shifts-lateness/spec.md) · [plan](../specs/012-salon-location-shifts-lateness/plan.md) · [taskFile](../specs/012-salon-location-shifts-lateness/tasks.md) · ATT
- 013 · Feature Specification: Salon 4.9 — Leave and Overtime · [spec](../specs/013-salon-leave-overtime/spec.md) · [plan](../specs/013-salon-leave-overtime/plan.md) · [taskFile](../specs/013-salon-leave-overtime/tasks.md) · LEAVE
- 014 · R1–R3 — Payment correctness · [spec](../specs/014-payments-r1-r3/spec.md) · [plan](../specs/014-payments-r1-r3/plan.md) · RET, LOY
- 015 · Feature Specification: Salon 4.10 — Staff appointments and booking · [spec](../specs/015-salon-appointments-booking/spec.md) · [plan](../specs/015-salon-appointments-booking/plan.md) · [taskFile](../specs/015-salon-appointments-booking/tasks.md) · BOOK
- 016 · Feature Specification: Salon 4.11 — Waitlist, deposit and no-show · [spec](../specs/016-salon-waitlist-deposit-noshow/spec.md) · [plan](../specs/016-salon-waitlist-deposit-noshow/plan.md) · [taskFile](../specs/016-salon-waitlist-deposit-noshow/tasks.md) · DEP
- 017 · 016 — Payments stage 3 money closure · [spec](../specs/017-payments-stage3-money/spec.md) · [plan](../specs/017-payments-stage3-money/plan.md) · [taskFile](../specs/017-payments-stage3-money/tasks.md) · PAY, LOY
- 018 · Feature Specification: Station 6.1 — Units of measure and automatic conversion · [spec](../specs/018-units-of-measure/spec.md) · [plan](../specs/018-units-of-measure/plan.md) · [taskFile](../specs/018-units-of-measure/tasks.md) · UNIT, CHECK, HOLD, REV, UOFF, BUY, REPORT
- 019 · Feature Specification: Restaurant service charge (station 5.2) · [spec](../specs/019-service-charge/spec.md) · [plan](../specs/019-service-charge/plan.md) · [taskFile](../specs/019-service-charge/tasks.md) · FEE
- 020 · Feature Specification — Restaurant delivery zones, fees and branch opening hours · [spec](../specs/020-delivery-zones-hours/spec.md) · [plan](../specs/020-delivery-zones-hours/plan.md) · [taskFile](../specs/020-delivery-zones-hours/tasks.md) · DEL
- 021 · Feature Specification: Restaurant customer display (station 5.5) · [spec](../specs/021-customer-display/spec.md) · [plan](../specs/021-customer-display/plan.md) · [taskFile](../specs/021-customer-display/tasks.md) · DISPLAY
- 022 · Feature Specification — Kitchen stations and item routing (station 5.4) · [spec](../specs/022-kitchen-stations/spec.md) · [plan](../specs/022-kitchen-stations/plan.md) · [taskFile](../specs/022-kitchen-stations/tasks.md) · STATION, HAND
- 023 · Feature Specification: Restaurant delivery platforms — Phase 1 (station 5.8 part 1) · [spec](../specs/023-delivery-platforms-p1/spec.md) · [plan](../specs/023-delivery-platforms-p1/plan.md) · [taskFile](../specs/023-delivery-platforms-p1/tasks.md) · PLAT
- 024 · Feature Specification — QR menu and table ordering · [spec](../specs/024-qr-menu-table-ordering/spec.md) · [plan](../specs/024-qr-menu-table-ordering/plan.md) · [taskFile](../specs/024-qr-menu-table-ordering/tasks.md) · QR
- 025 · 025 — Stock ledger with running balance · [spec](../specs/025-stock-ledger/spec.md) · [plan](../specs/025-stock-ledger/plan.md) · [taskFile](../specs/025-stock-ledger/tasks.md) · LEDGER
- 026 · Feature Specification: Station 6.3 — Batches and expiry tracking · [spec](../specs/026-batches-expiry/spec.md) · [plan](../specs/026-batches-expiry/plan.md) · [taskFile](../specs/026-batches-expiry/tasks.md) · BATCH
- 027 · Feature Specification: Station 6.4 — Waste Reduces Stock · [spec](../specs/027-waste-stock/spec.md) · [plan](../specs/027-waste-stock/plan.md) · [taskFile](../specs/027-waste-stock/tasks.md) · WASTE
- 028 · Feature Specification: Station 6.5 — FIFO Cost of Goods Sold · [spec](../specs/028-fifo-cogs/spec.md) · [plan](../specs/028-fifo-cogs/plan.md) · [taskFile](../specs/028-fifo-cogs/tasks.md) · FIFO
- 029 · Feature Specification: Production orders and service materials · [spec](../specs/029-production-service-materials/spec.md) · [plan](../specs/029-production-service-materials/plan.md) · [taskFile](../specs/029-production-service-materials/tasks.md) · PROD
- 030 · Feature Specification: Item variants and branch/channel price lists · [spec](../specs/030-variants-price-lists/spec.md) · [plan](../specs/030-variants-price-lists/plan.md) · [taskFile](../specs/030-variants-price-lists/tasks.md) · VAR
- 031 · Feature Specification: Station 6.8 — Customer credit limits, tags and blocks · [spec](../specs/031-customer-credit-tags-block/spec.md) · [plan](../specs/031-customer-credit-tags-block/plan.md) · [taskFile](../specs/031-customer-credit-tags-block/tasks.md) · CREDIT
- 032 · Feature Specification — Salon 4.12 · Payroll with attendance and commission · [spec](../specs/032-salon-payroll/spec.md) · [plan](../specs/032-salon-payroll/plan.md) · [taskFile](../specs/032-salon-payroll/tasks.md) · PAYROLL
- 033 · Feature Specification: Salon Phase 4 end-to-end closure · [spec](../specs/033-salon-phase4-e2e-closure/spec.md) · [plan](../specs/033-salon-phase4-e2e-closure/plan.md) · [taskFile](../specs/033-salon-phase4-e2e-closure/tasks.md) · SALQA
- 034 · Feature Specification — Restaurant Phase 5 end-to-end closure · [spec](../specs/034-restaurant-phase5-e2e-closure/spec.md) · [plan](../specs/034-restaurant-phase5-e2e-closure/plan.md) · [taskFile](../specs/034-restaurant-phase5-e2e-closure/tasks.md) · RESTQA
- 035 · Feature Specification: Phase 6 Inventory & Customers end-to-end closure · [spec](../specs/035-inventory-phase6-e2e-closure/spec.md) · [plan](../specs/035-inventory-phase6-e2e-closure/plan.md) · [taskFile](../specs/035-inventory-phase6-e2e-closure/tasks.md) · STOREQA
