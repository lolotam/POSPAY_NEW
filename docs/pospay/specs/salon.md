# Salon — roadmap stage 4, stations 4.1–4.13

Status: spec for owner review, 2026-12-05. Code PRs 4.1 and 4.2 wait for migration numbers from the PM.
Sources: roadmap artifact (stage 4 "الصالون", PRD phase P1), `PRD_GAP_ANALYSIS.md` §2/§3/§8/§9, `specs/platform-foundation.md` (stage 1.7–1.12), `specs/i18n-foundation.md` (stage 2.1), and a code survey of `main` at 91355af.
Line references use `S:` for `src/lib/db/schema.ts`.

## 0. What exists today (reuse, do not rebuild)

Checked against the code, not only the gap analysis (some of its rows are older than the 3-decimal money change).

| Need | Exists | Gap |
|---|---|---|
| Business type | `businessTypeEnum` (S:8): retail, restaurant, supermarket, auto_service, dealership. `BUSINESS_TYPES` in `src/lib/constants/business-types.ts`; terms in `src/lib/terminology.ts`; seed in `src/lib/setup/seed-data.ts` and `create-seed-data.ts` | no `salon` value; ~42 non-test files branch on `auto_service` and must be checked for a `salon` case |
| Module visibility | `module-sidebar.ts` flags `autoServiceOnly`, `restaurantOnly`, `supermarketOnly` | no salon flag; owner chose super-admin module control for later (gap §9) |
| Translation | `next-intl` (stage 2.1): `messages/{en,ar}/*.json`, `NAMESPACES` in `src/i18n/messages.ts`, sidebar labels translated where drawn by `translateNavLabel` (`src/i18n/nav-label.ts`), key-parity test | `terminology.ts` is English literals |
| Items | `items` (S:1728): money columns (14,3), `trackStock`, restaurant `preparationTime` | no product/service kind, no duration |
| Services (auto) | `service_types` (S, `serviceTypes`): name, `defaultHours` (6,2), `defaultRate`; used by `appointments` and `commission_rates` | hours not minutes; not sellable on the POS as an item |
| Sale lines | `sale_items`: item, qty, price, tax, total | no served-by staff |
| Commission | `commission_rates` (percentage/fixed per user, service type or category), `commissions`, `commission_payouts`; `api/commissions/calculate` is never called | no PER_ITEM_PCT/REVENUE_PCT/TIERED, no split, no reversal, no approval states, no CSV |
| Staff / HR | `employee_profiles` (1:1 with users), salary structures, slips, payroll runs; `compute-salary-slip.ts` adds commission | no attendance, shifts, leave, documents or expiry alerts; slip PDF is `window.print()` |
| Appointments | `appointments` (S:2075): date, time, `durationMinutes`, status enum incl. `no_show`, recurrence; tied to `vehicles`/`work_orders`; sidebar entry `autoServiceOnly` | no staff, no overlap check per staff, no deposit |
| Waitlist | `reservations` (restaurant): `waitlistPosition`, `no_show` (migration 0082) | restaurant tables only |

## 1. Dependencies on stage 1 and money

- **Needs branches/scoped permissions (stage 1.7–1.9, coming soon):** 4.3 (staff on a line must be allowed in the sale's branch), 4.7 and 4.8 (attendance is per branch location and shift), 4.9 (leave approver per branch), 4.10 and 4.11 (appointments per branch and staff), 4.12 (payroll by branch is a filter, not a blocker). 4.1, 4.2, 4.4 and 4.13 do not need them.
- **Touches money:** 4.4, 4.5, 4.6 (commissions) and 4.12 (payroll), as briefed. **Also 4.11**: a booking deposit is a customer payment and needs the payment, refund and shift path. These PRs get the full review (Codex review + debate), not the light pipeline.
- **Needs idempotency/outbox (1.10/1.11):** 4.5 (commission written with the sale must not double on a retried sale), 4.11 (deposit payment), and reminders in 4.10/4.11 if they send SMS.

## 2. Stations

### 4.1 Salon business type (≈1000 lines) — light pipeline

- **Migration:** `ALTER TYPE business_type ADD VALUE 'salon'`. Postgres does not allow the new value to be used in the same transaction, so the migration contains only this statement. **Conflict to settle:** `platform-foundation.md` §2 (1.7) says salon/laundry are added "by a stage-2 enum PR"; the brief puts it in 4.1. This spec assumes 4.1 adds `salon` only; laundry stays with its own stage (choice S6).
- **Code:** `BUSINESS_TYPES` entry; `TERMINOLOGY.salon` (Service/Services, Client, Visit …); seed categories and sample services (Haircut, Colour, Blow-dry, Manicure, Pedicure, Facial) in `seed-data.ts` and the setup wizard; default chart of accounts reused from retail with a "Service revenue" account; walk every `auto_service` switch and add a salon case or confirm the default is right.
- **Sidebar:** no `salonOnly` flag (choice S5, option 2). Salon is not a flag in `module-sidebar.ts`: it simply matches none of the type-specific flags (`autoServiceOnly`, `restaurantOnly`, `supermarketOnly`, `dealershipOnly`), so the existing filter gives it the generic modules (POS, Items as Services, Customers, Staff, HR/Payroll, Reports, Accounting, Settings) and none of the vehicles, work orders, insurance, restaurant, supermarket or dealership screens. Appointments stay hidden from salon (choice S2, option 1) because the appointments entries are `autoServiceOnly`/`dealershipOnly`. Super-admin module control (gap §9) replaces these flags later.
- **i18n:** new labels go through `nav.labels.*` keys (en + ar). The salon terms get keys in a `terminology` namespace (or under `common`), choice S3; no new English literals reach the screen.
- **Tests:** sidebar filter unit test (salon sees/does not see), terminology/seed tests, i18n key parity, PGlite migration test.

### 4.2 Service catalog (≈1200 lines) — light pipeline

- **Model (choice S1, option 1):** `items.kind` enum `product | service` (default `product`) and `items.duration_minutes integer` (NULL for products; CHECK `kind <> 'service' OR duration_minutes > 0`). A service is forced to `track_stock = false` (CHECK or server rule). Sales, tax, pricing and reports keep working because a service is still an item.
- **Screens:** item form gains a Product/Service switch and a duration field (minutes) shown only for services; item list gains a kind filter and a duration column. Built from ui-sdk components, checked at 390/820/1024/1440 in RTL and LTR. All text from i18n keys.
- **API:** items create/update/import accept `kind` and `durationMinutes`; validation rejects a service without duration and stock fields on a service.
- **POS:** a service adds to the cart like an item; no stock check.
- **Tests:** route tests (create service, reject zero duration, service ignores stock), POS stock-skip test, import mapping test, form test.

### 4.3 Served by (≈1200 lines) — needs 1.9 for branch checks
`sale_items.served_by_user_id` (composite FK to users in the tenant), picked per line on the POS; shown on the invoice and in a staff sales report. Without 1.9 the check is "active staff of the company"; with 1.9 "may work in the sale's branch".

### 4.4 Commission rules (≈1400 lines) — money
Rule types PER_ITEM_PCT (on the service), REVENUE_PCT (of the staff member's revenue), TIERED (bands by period sales). Extends or replaces `commission_rates` (choice S4). Rules only; no computation here.

### 4.5 Automatic commission (≈1400 lines) — money, needs 1.10
Computed inside the sale transaction from 4.3 served-by and 4.4 rules; split between several staff on one line; a return writes negative commission rows linked to the original. Fixed 3-decimal half-up rounding per line.

### 4.6 Commission statement (≈1200 lines) — money
Per-staff statement with states DRAFT → APPROVED → PAID (reusing `commission_payouts`), approver and payer recorded, CSV export.

### 4.7 QR attendance (≈1400 lines) — needs 1.7
Staff clock in/out by scanning a QR code that rotates every N seconds (signed token with branch and time window).

### 4.8 Location, shifts, lateness (≈1300 lines) — needs 1.7–1.9
Clock-in accepted only within the branch geofence; shift schedule; lateness minutes computed.

### 4.9 Leave and overtime (≈1300 lines) — needs 1.9 for approver scope
Leave request, approval and balance; overtime hours from attendance.

### 4.10 Appointments per staff (≈1400 lines) — needs 1.7–1.9
Book with a named staff member; reject overlapping bookings for the same staff (DB exclusion constraint on staff + time range); duration taken from the 4.2 service.

### 4.11 Waitlist, deposit, no-show (≈1200 lines) — money, needs 1.10
Waitlist, booking deposit (a real customer payment), no-show recorded; deposit kept or refunded by rule.

### 4.12 Payroll with attendance and commission (≈1300 lines) — money
Absence deducted and approved commission added in the salary slip; real PDF slip.

### 4.13 Staff file (≈1100 lines)
Upload staff documents (residence permit, health certificate) with expiry date and an alert before expiry. Uploads go through the magic-byte check from the security stage (B3).

## 3. Migrations (numbers to be assigned by the PM)

| PR | Migration | Contents |
|---|---|---|
| 4.1 | M-S1 | `ALTER TYPE business_type ADD VALUE 'salon'` (alone) |
| 4.2 | M-S2 | `item_kind` enum, `items.kind`, `items.duration_minutes`, CHECKs |
| 4.3 | M-S3 | `sale_items.served_by_user_id` + composite FK + index |
| 4.4–4.13 | later | one per PR, listed in each PR's spec update |

Each: journal entry, snapshot, `db:generate` clean, PGlite from-empty test; the journal-contiguity test means numbers are given in merge order.

## 4. RLS / tenant-isolation impact

4.1 and 4.2 add no table; `items` RLS is unchanged. New tables from 4.4 on (rules, attendance, leave, staff documents) carry `tenant_id`, ENABLE + FORCE RLS, the standard policy, and are added to the isolation allowlist test. Staff references use composite FKs `(tenant_id, user_id)` so a line cannot name another company's staff.

## 5. PR plan and order

| # | PR | Depends on | Review |
|---|---|---|---|
| 1 | A1 this spec | — | docs |
| 2 | 4.1 salon type | migration number | light |
| 3 | 4.2 service catalog | 2, migration number | light |
| 4 | 4.3 served by | 3; 1.9 for branch check | light |
| 5 | 4.13 staff file | B3 upload check | light |
| 6 | 4.4 → 4.5 → 4.6 commissions | 4; 1.10 | full (money) |
| 7 | 4.7 → 4.8 → 4.9 attendance | 1.7–1.9 | full (location/security) |
| 8 | 4.10 → 4.11 appointments | 3; 1.7–1.10 | full (money for 4.11) |
| 9 | 4.12 payroll | 6, 7 | full (money) |

Not now (owner brief 2026-12-05): commissions, attendance, payroll and appointments-per-staff are not built until stage 1.7–1.10 lands.

## 6. Open choices for the owner (option 1 = recommended)

- **S1 Service model.** (1) `items.kind` + `duration_minutes`: one catalog, POS and tax unchanged. (2) Reuse `service_types` (auto service) and make it sellable. (3) A new `services` table.
- **S2 Appointments in 4.1.** (1) Hide the existing auto-service appointments screen from salon until 4.10 (it is tied to vehicles). (2) Show it now as is.
- **S3 Salon terms.** (1) Move terms for all business types into an i18n `terminology` namespace in 4.1. (2) Add only salon keys now; migrate the others later.
- **S4 Commission rules.** (1) Extend `commission_rates` with a rule type and tiers. (2) New `commission_rules` table, old one kept for auto service.
- **S5 Module flags.** (1) Add `salonOnly` now; super-admin module control (gap §9) replaces all such flags later. (2) Wait for module control.
- **S6 Laundry.** (1) Not in this stage. (2) Add the `laundry` enum value in the same 4.1 migration.

### Decisions

| Choice | Decision | By |
|---|---|---|
| S2 Appointments in 4.1 | Option 1 — hide the existing auto-service appointments screen from salon until 4.10 (it is tied to vehicles) | owner, 2026-12-07 |
| S3 Salon terms | Option 2 — add only salon keys now; the other business types move to the i18n terminology namespace later | owner, 2026-12-07 |
| S5 Module flags | Option 2 — wait for super-admin module control; 4.1 adds no `salonOnly` flag and salon simply matches none of the type-specific flags | owner, 2026-12-07 |
| S6 Laundry | Option 1 — not in this stage; laundry gets its own stage and its own enum value | owner, 2026-12-07 |

## 7. Not in this stage

Online booking page, WhatsApp reminders, packages and gift cards for services (stage P4), laundry, per-branch prices.
