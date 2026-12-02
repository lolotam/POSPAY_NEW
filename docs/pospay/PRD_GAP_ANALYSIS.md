# PRD gap analysis (2026-12-02)

This compares the code in this repository (a fork of Retail Smart ERP) with the PosPay PRD
(`PosPay.systems/main/docs/PRD.md`). It answers two questions from the owner: which PRD
features are missing and must be built, and which fork features the PRD does not need.

How it was made: three read-only passes over the code (platform and identity; staff and
engagement; POS, inventory and finance), then spot checks of the key claims. Nothing was run
against a database. "Present" means the feature exists and is wired up; "Partial" means some of
it exists; "Missing" means nothing was found. Paths are relative to the repository root;
`schema.ts` means `src/lib/db/schema.ts`.

## 1. Platform, identity and settings

| Feature (PRD) | Status | Evidence and notes |
|---|---|---|
| Company → Business → Branch hierarchy | Missing | `tenants`, `account_tenants`, `warehouses` in `schema.ts`. A tenant is the company; there is no business or branch level. |
| Vertical types per business | Partial | `businessTypeEnum` has retail, restaurant, supermarket, auto_service, dealership. No salon or laundry. |
| Plans and feature flags | Partial | `pricing_tiers.features` stores flags but nothing checks them at runtime. Two plan models exist (`planEnum`/`subscription_plans` and `pricing_tiers`). |
| Permissions `action:resource:scope` | Partial | Roles in `src/lib/auth/roles.ts`, `custom_roles`, `role_permission_overrides`, `module_access`. No company/business/branch scope. |
| Cashier PIN and device binding | Missing | — |
| TOTP and phone OTP | Missing | OTP is email only (`src/app/api/register/send-otp/route.ts`). |
| Settings (hours, delivery zones, taxes, payment methods) | Partial | Key/value `settings`, `tax_templates`, `modes_of_payment`. No opening hours or delivery zones. |
| Arabic-first UI, RTL | Missing | `src/app/layout.tsx` sets `lang="en"`; no i18n library; UI text is hard-coded English. |
| Money: numeric(14,3), half-up per line | Partial | Money columns are scale 2: 163 × (12,2), 48 × (15,2), 22 × (14,2), 11 × (10,2). Scale 3 is used for quantities only. KWD fils cannot be stored. |
| Currency and timezone defaults | Conflict | `currency` defaults to `'LKR'` in 8 tables and `timezone` to `'Asia/Colombo'` in 2. |
| Audit log | Present | `activity_logs`, `logAndBroadcast` (fire-and-forget), `admin_audit_logs`, `file_audit_logs`. |
| Idempotency-Key and outbox on writes | Missing | Only the PayHere notify handler is idempotent. Sales, returns and stock writes have no dedupe key. |
| Realtime | Present | ws and SSE in `server.ts` and `src/lib/websocket`. |
| File uploads | Partial | Cloudflare R2. The client's `file.type` is trusted; no content sniffing. |
| Public API keys, webhooks, OpenAPI | Missing | — |
| Self-signup, trial, billing | Present | Email OTP, trial, PayHere card checkout, manual deposits, wallet. PayHere is Sri Lankan and not a GCC provider. |
| Tenant isolation | Present | Postgres RLS (migrations 0017, 0073, 0093) plus `withTenant`. |

## 2. Staff and engagement (PRD phase P1 and P4)

| Feature (PRD) | Status | Evidence and notes |
|---|---|---|
| Employee records, documents, expiry alerts | Partial | `employee_profiles`. No attachments, no expiry alerts. |
| Attendance (rotating QR, geofence) | Missing | — |
| Shifts, leave, overtime | Missing | — |
| Commission rule types (PER_ITEM_PCT, REVENUE_PCT, TIERED) | Partial | Percentage and fixed only (`commission_rates`). |
| Commission split, reversals, served-by per line | Partial | `work_order_services.technician_id`, `restaurant_orders.server_id`. No served-by on sale lines, no split, no reversal on refund. |
| Commission engine runs on sales | Missing | `src/app/api/commissions/calculate/route.ts` exists but nothing in the app calls it, so commissions are never computed automatically. |
| Commission statements DRAFT→APPROVED→PAID, CSV | Partial | `commission_payouts` with a period. No approval states, no CSV. |
| Commission into salary | Partial | `src/lib/payroll/compute-salary-slip.ts`. No attendance or rating deductions. |
| Payroll | Partial | Structures, runs, slips, advances, approvals. Slip PDF is `window.print()`. No bank/WPS export. |
| Appointments | Partial | `appointments` with a conflict check. No staff or resource booking, no online channel, waitlist or deposit. |
| Notifications (SMS, WhatsApp, email) | Partial | SMS via twilio/websms/generic, email via Resend, templates. No WhatsApp. |
| Loyalty, gift cards, coupons | Partial | Points earn/redeem/reverse; expiry never enforced. Gift cards are cash value only. `coupon_codes` are platform subscription coupons, not shop coupons. No stamps or campaigns. |
| E-menu, online booking, QR ordering | Missing | — |

## 3. POS, inventory and finance (PRD phase P2, P3, P5)

| Feature (PRD) | Status | Evidence and notes |
|---|---|---|
| Catalog: categories, modifiers, barcode, cost, tax | Partial | Category tree, modifiers, barcode, cost, tax templates. No variants; no product/service kind or duration on items. |
| Price overrides per branch/channel/order type | Partial | Bulk price edit and CSV/XLSX import/export (`src/app/api/items/bulk-price-update/route.ts`). No price lists. |
| Customers: credit limit, tags, block, A/R aging | Partial | A/R aging works. `creditLimit` stored but never enforced. No tags or block. |
| Order types, discounts, service fee, tips | Partial | Dine-in, takeaway, delivery. Manual discount capped by POS profile; no approval, no discount codes, no service fee. Tips only on restaurant orders. |
| Returns with stock effect | Partial | Returns always restock; no waste option. |
| Hold/recall, tables, merge/split bill | Partial | Hold with expiry, floor map, table merge. No split bill. |
| Split payments, KNET, MyFatoorah | Partial | One main payment method per sale; more payments are added afterwards. No KNET or MyFatoorah. |
| Cash shifts | Partial | Opening float, counted vs expected, variance to ledger. No paid in/out, no variance limit or approval. |
| Offline-first POS | Missing | `public/sw.js` does no offline caching; no IndexedDB, sync queue or client-id dedupe. |
| Receipt and kitchen printing | Partial | Browser print (58/80 mm, A4). No kitchen ticket, ESC/POS or QZ Tray. |
| Units, locations, stock ledger | Partial | Multiple warehouses. One free-text unit, no conversion. Stock is updated in place; movements have no balance-after. |
| Purchases, batches, transfers, counts, wastage | Partial | Suppliers, transfers with approval, counts, adjustments. Batches exist but purchases and sales never use them. Waste log does not deduct stock. |
| Recipes, costing | Partial | Recipe cost; ingredients deducted when a restaurant order completes; weighted-average cost. No production orders, no FIFO, no materials per service. |
| Kitchen screen, stations, customer screen | Partial | Live kitchen screen. No stations, no customer waiting screen. |
| Delivery aggregators | Missing | No external order reference or commission handling. |
| Expenses and simple P&L | Partial | P&L and recurring journal entries. No expense entry screen or categories. |
| Reporting and exports | Partial | Daily, item, customer, staff, hour, payment and profitability reports. CSV/XLSX only; no PDF; no scheduled reports. |
| Accounting | Present | Chart of accounts, journals, ledger, auto-posting (`src/lib/accounting/auto-post.ts`). No export to Zoho/QuickBooks/Odoo. |

## 4. Constraint conflicts with the PRD

These are not missing features; they are places where the current code contradicts a PRD rule.

1. **Money scale.** The PRD requires numeric(14,3) and 3-decimal KWD. Every money column is scale 2.
   Changing this touches about 244 columns and every money calculation.
2. **Sri Lanka defaults.** `LKR`, `Asia/Colombo`, PayHere. The owner limited currencies to GCC with
   KWD as default.
3. **No idempotency or outbox.** A retried sale or return can be written twice. The PRD's offline
   POS depends on this.
4. **No Business/Branch level.** Every module keys on `tenantId` (and sometimes a warehouse). The PRD
   scopes permissions, prices, shifts and reports by branch.
5. **No i18n.** All UI text is English literals; RTL is not set up.

## 5. Architecture difference

The PRD targets a NestJS/Fastify API, a Vite PWA for the POS, a Next.js admin and a BullMQ worker.
This repository is one Next.js 16 app with API routes and a custom `server.ts` for websockets. The
choice between evolving this code and rebuilding to the PRD layout is an owner decision; it is not
made here.

## 6. Fork modules the PRD does not ask for

Candidates to remove, pending the owner's decision:

- Vehicles and dealership: vehicle catalog, `vehicle_makes`/`vehicle_models`, dealership screens.
- Auto service: work orders, inspection templates, labor guides.
- Insurance estimates and assessors.
- PayHere checkout (Sri Lankan provider; the PRD names MyFatoorah/KNET).
- The legacy `src/app/(dashboard)` tree and the legacy plan model (`planEnum`, `subscription_plans`).
- Unsure, owner to decide: layaways, the Gemini AI module and chat, supermarket-specific screens.

## 7. Other findings

- The landing page (`src/app/(landing)/features/FeaturesClient.tsx`), `src/app/llms-full.txt` and the AI
  knowledge file `src/lib/ai/system-knowledge.ts` advertise attendance, leave and split payments
  that the app does not have.
- Restaurant reservations already have waitlist and no-show fields (migration 0082); they could be
  reused for salon appointments.

## 8. What this means for the build order

The PRD phases are P0 foundation, P1 salon pilot, P2 restaurant pilot, P3 inventory/kitchen,
P4 appointments/engagement, P5 reporting/platform. Measured against this code:

- **P0 is mostly not done**: hierarchy, PIN/devices, idempotency/outbox, 3-decimal money and Arabic
  are all missing. Tenant isolation and the audit log are in place.
- **P1 salon** needs attendance (missing), a service catalog with durations (partial) and a real
  commission engine (partial, never runs). Payroll and appointments give a head start.
- **P2 restaurant** has the most existing code (tables, kitchen screen, modifiers, recipes) but
  lacks offline POS, split bill, KNET/MyFatoorah and kitchen printing.

## 9. Owner decisions (2026-12-02)

- **Architecture:** evolve this Next.js code base; no rebuild to the PRD's NestJS/Vite layout.
- **First slice:** P0 money foundation: 3-decimal money columns, KWD and GCC defaults in place of
  LKR and Asia/Colombo.
- **Vehicle modules:** keep them. The owner first chose removal, then reversed it the same day:
  removal costs effort and risks breaking shared code, and car service is a real market. They stay
  visible only to `auto_service` and `dealership` companies. The 3-decimal money change must
  therefore cover the vehicle tables too.
- **False marketing claims:** leave the landing page and AI knowledge file as they are until the
  features are built.
- **Module control by the super admin** (PRD P5-T4.4 and P5-T4.5). Today, which modules a
  business type sees is hard-coded (`restaurantOnly`, `supermarketOnly` and similar flags in
  `src/lib/navigation/module-sidebar.ts`). `module_access` is set by the company owner per role, and
  only the UI reads it; no API route checks it. The owner chose:
  - The super admin edits default modules per business type. Defaults are read live, so a change
    reaches every company of that type at once. Per-company overrides set by the super admin win.
  - The first version covers modules (top tabs) and the pages inside them. Smaller feature flags
    come later.
  - Access is also checked on the server, not only hidden in the menu.
  - Build order: the 3-decimal money change comes before module control. The full order of the main
    tasks is not decided yet.
