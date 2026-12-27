# Salon — roadmap stage 4, stations 4.1–4.13
> Scoped source for [SALON](../../modules/salon/README.md). Preserve clauses and exceptions. Dates, old status, draft numbers and suggested commands are local to this record. See [current evidence](../../management/PROJECT-STATUS.json).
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

**Fixed once the sale is saved.** The people of a line, and their shares, are fixed when the sale is saved: the sale keeps them, and nothing changes them afterwards. A mistake (the wrong person, or the wrong share) is corrected with a return, the same way a wrong price or a wrong quantity is: the return carries the people of the original line, and the corrected sale is a new sale. This is decision D5 of station 3.4 (`docs/pospay/specs/station-3.4-split-payment.md`): a sale with an active return can never be voided, a mistake is fixed with another return.

### 4.4 Commission rules (≈1400 lines) — money
Rule types PER_ITEM_PCT (on the service), REVENUE_PCT (of the staff member's revenue), TIERED (bands by period sales). Extends or replaces `commission_rates` (choice S4). Rules only; no computation here.

**The engine.** The money rules are not written again here: they are ported unchanged from the pure engine of the previous monorepo into `src/lib/commissions/engine` (ADR-0054) — the plan types, the validator (`validateCommissionPlan`, `validateWireCommissionPlan`), the plan-version selection (`selectCommissionPlanVersion`), the override resolution (`resolveServiceCommissionRule`), the tier evaluators (`computeTierNumerator`, `computeMarginalTierNumerator`), the invoice-discount allocation (`allocateInvoiceDiscount`) and the period computation (`computePeriod`). The engine is pure: no database, no framework, and the money is a bigint of minor units. Station 4.4 writes the rules and validates them with the engine's validator; the computation arrives with 4.5.

**The tables** (choice S4, option 2 — owner, 2026-12-10). Three new tables; `commission_rates`, `commissions` and `commission_payouts` stay exactly as they are for the auto service.

| Table | Holds | Keys and references |
|---|---|---|
| `commission_plans` | the named rule set a manager writes: `id`, `tenant_id`, `name`, `description`, `plan` (jsonb, the body), `is_active`, `created_by`, `created_at`, `updated_at` | UNIQUE (tenant_id, name); FK tenant_id → tenants(id), created_by → users(id) |
| `commission_plan_versions` | the assignment of a plan to a staff member from a date, with the body frozen: `id`, `tenant_id`, `plan_id`, `user_id`, `version`, `effective_from`, `whole_period`, `plan` (jsonb), `created_by`, `created_at` | UNIQUE (tenant_id, user_id, version); composite FK (tenant_id, plan_id) → commission_plans(tenant_id, id) ON DELETE CASCADE; composite FK (tenant_id, user_id) → users(tenant_id, id) |
| `commission_service_overrides` | the exception of one service for one staff member: `id`, `tenant_id`, `user_id`, `service_id`, `rule_kind`, `rule_pct_bps`, `rule_fixed_amount`, `effective_from`, `created_by`, `created_at` | UNIQUE (tenant_id, user_id, service_id, effective_from); composite FK (tenant_id, user_id) → users(tenant_id, id); composite FK (tenant_id, service_id) → items(tenant_id, id) — a salon service is an item (4.2) |

All three carry `tenant_id` NOT NULL, ENABLE + FORCE RLS, the standard `tenant_isolation_policy` TO app_user, GRANT SELECT/INSERT/UPDATE/DELETE and REVOKE TRUNCATE/TRIGGER/REFERENCES — the same shape as `drizzle/0152_salon_sale_item_performers.sql`. The CHECKs: the body is a jsonb object and carries the three parts; the tiers are either off or a mode, an accumulator and a list of steps; every percentage of the body is between 0 and 10000 basis points; every threshold is AMOUNT, SESSIONS or SALARY_MULTIPLE; the override carries a percentage only with its `rule_pct_bps` and an amount only with its `rule_fixed_amount`; the dates are not before 2000. The migration is `drizzle/0153_salon_commission_plans.sql` (number 0153, applied with the journaled migrations).

**The rule types in the plan model.** The body of a plan is the shape the engine validates (`CommissionPlanWire`): `base`, `tiers` and `package_sale`.

| Rule type | Plan body |
|---|---|
| PER_ITEM_PCT | `base` enabled with a PCT calc (basis points): a percentage of the net of every line the person served |
| REVENUE_PCT | `tiers` enabled, mode WHOLE, accumulator AMOUNT, one step at 0 with a PCT calc: a percentage of the revenue of the period |
| TIERED | `tiers` enabled, mode MARGINAL (decision T1), accumulator AMOUNT (bands by sales) or SESSIONS (bands by sessions), with ascending steps |

A step carries a threshold (`from`) of kind AMOUNT (a literal amount), SESSIONS (a count) or SALARY_MULTIPLE (integer hundredths of the salary: "2.00" is twice the salary) and a calc (PCT in basis points, or FIXED in minor units). The validator refuses what it does not know, with its named codes: mixed threshold kinds, descending steps, an enabled tier with no step, a percentage outside 0…10000. `package_sale` stays disabled: packages are stage P4. **SALARY_MULTIPLE is refused until the payroll of 4.12 (Q3):** the threshold is not offered by the builder and the API answers 400 with the code `COMMISSION_PLAN_INVALID`.

**Precedence (decision P1).** A per-service override beats the plan of the staff member, which beats nothing. `resolveServiceCommissionRule` takes the override of the (staff, service) whose effective date has arrived — the newest creation, then the greatest id wins — and falls back to the plan of the staff member; a line that needs a plan and has none is the named error NO_PLAN.

**The tiers are marginal (decision T1).** The rate of a band applies only to the slice of sales inside that band: `computeMarginalTierNumerator` splits the line at the band boundaries and prices every slice with the rate of the band it lies in. A line that reaches a band with a fixed amount keeps the band it started from for the whole line (Q2).

**The versions.** A version is a snapshot: the body of the plan at the moment of the assignment, the date it starts at, the sequence number of the staff member and the flag that extends it to the whole month of that date. The engine picks the version of a staff member by the business date of the line, then by the newest creation, then by the greatest version — it never sorts by the effective dates to choose the winner. A version that is in effect is never edited: a change is a new version with a later date, and the database refuses the update of a version whose date has arrived.

**The head of the plan is the draft (Q4).** An edit of the head writes the body of the head and never touches a version: the versions keep their own frozen copy. The change reaches the staff only through a new version, made per employee, or through the explicit bulk action `POST /api/commission-plans/[id]/versions/apply-all`, which creates one version per staff member that already has a version of the plan. The bulk action is never automatic: a head edit never reaches a staff member on its own.

**The invoice discount.** An invoice-level discount is allocated to the lines in proportion to their net **before the tax** (Q1) before the commission: `allocateInvoiceDiscount` floors every share and hands the remaining minor units to the largest remainder, so the allocated amounts add up to the discount exactly; a line with a net of zero or less receives nothing.

**The currency.** The money columns are numeric(14,3) for every Gulf currency, so the engine works in integer thousandths (`MINOR_PER_UNIT` = 1000) and the result is stored at scale 3. Rounding to the decimals of the currency of the tenant (2 for SAR, AED and QAR) happens only at the payout in 4.6, never in the engine.

**Who may manage the rules.** The existing permission `manageCommissions` (`src/lib/auth/roles.ts`: owner, manager, sales_manager); no new permission is added. Reading the plan of a staff member needs no permission of its own.

**The API.** The routes, in the shape of the existing commission routes of `src/app/api/commission-rates`:

- `GET`/`POST` `/api/commission-plans` — the plans of the company, and the creation of one.
- `GET`/`PUT`/`DELETE` `/api/commission-plans/[id]` — one plan; PUT writes the body of the head as a draft, the versions keep their own copy; DELETE is refused with 409 while the plan has versions.
- `GET`/`POST` `/api/commission-plans/[id]/versions` — the versions of a plan, and the assignment of a version to a staff member from a date.
- `POST` `/api/commission-plans/[id]/versions/apply-all` — the explicit bulk action of Q4: one new version per staff member that already has a version of the plan, in one transaction, idempotent per (staff, effective_from); the answer lists what was created and what was skipped.
- `GET` `/api/commission-plan-versions/[id]` — one version; there is no PUT and no PATCH: a version in effect is never edited.
- `GET`/`POST` `/api/commission-service-overrides` — the overrides, and the creation of one.
- `DELETE` `/api/commission-service-overrides/[id]` — an override that is not in effect yet.

Every route reads its body with `validateBody()`, runs its tenant work inside `withTenant` (after `authWithCompany`), and asks for `manageCommissions`. The plan body is refused when `validateWireCommissionPlan` refuses it: the answer is 400 with the code `COMMISSION_PLAN_INVALID` and the named code of the engine in `reason`. The other refusals carry their own stable codes: `COMMISSION_PLAN_NOT_FOUND`, `COMMISSION_PLAN_NAME_EXISTS`, `COMMISSION_PLAN_HAS_VERSIONS`, `COMMISSION_VERSION_NOT_FOUND`, `COMMISSION_VERSION_EXISTS`, `COMMISSION_STAFF_NOT_FOUND`, `COMMISSION_SERVICE_NOT_FOUND`, `COMMISSION_SERVICE_INVALID`, `COMMISSION_OVERRIDE_EXISTS`, `COMMISSION_OVERRIDE_INVALID`, `COMMISSION_OVERRIDE_NOT_FOUND` and `COMMISSION_OVERRIDE_IN_EFFECT`.

**The screens.** Built from the ui-sdk components, with the text of a new `commissions` namespace (`messages/ar/commissions.json` and `messages/en/commissions.json`, registered in `NAMESPACES` in `src/i18n/messages.ts`); Arabic is the default locale. Three screens: the list of the plans, the builder of a plan (base, tiers, the package sale) and the overrides of a staff member. They are checked at 390, 820, 1024 and 1440 pixels in RTL and in LTR: no horizontal scroll of the page, touch targets of at least 44 pixels, and a table keeps every column and scrolls inside its own box.

**Out of scope.** The computation at the sale (4.5), the statement and the payout (4.6), the packages and the gift cards (stage P4), and the old `commission_rates` of the auto service.

**Tests.** The engine test suite stays green (it is the money rules). Route tests: a plan is created, a body the validator refuses is refused with its named code, a version is created for a staff member from a date, the edit of a version in effect is refused, an override is created and an override without its value is refused, and nothing of another company is read or written. A PGlite migration test of the three tables against the migration 0153: the CHECKs refuse what they must, the trigger refuses the edit of a rule in effect, and the RLS of the three tables isolates them. The parity tests of the schema (`schema-catalog`, `schema-indexes`, `schema-nullability`) and `rls-coverage` pass as soon as the migration carries the three tables. The key parity of the new namespace.

### 4.5 Automatic commission (≈1400 lines) — money, needs 1.10
Computed inside the sale transaction from 4.3 served-by and 4.4 rules; split between several staff on one line; a return writes negative commission rows linked to the original. Fixed 3-decimal half-up rounding per line.

**The migration.** `drizzle/0158_salon_automatic_commission.sql` (number 0158, applied with the journaled migrations inside the single transaction drizzle-kit migrate opens; 0157 belongs to another PR and is not part of this branch). It creates the parent keys, the activation records, the accumulators of the pooled month and the immutable ledger with its isolation and its privileges, the source marks of section 2.2 with their triggers, and it runs the cutover that provisions one epoch-1 activation record with a fixed pool zone for every committed company and enables the live classifier of the invoice.

**Decisions and eligibility (recorded 2026-12-11, from `salon-4-5-plan.md` §1.1).** The ordered implementation plan of the station is `docs/pospay/specs/salon-4-5-plan.md`; the eleven decisions below are binding.

| Decision | Implementation contract |
|---|---|
| **A. The manager chooses commissionable lines per plan** | `commissionableLines` on the salon plan body, with the values `services`, `products` and `both`. The value is frozen in each assignment version. A product advances an employee's tiers only when that employee's selected version includes products. The schema, the validators, the builder, the translations and the assignment paths are in scope; product-specific overrides need a separate approval. |
| **B. Earning-branch calendar** | The business date and the rule cutoff are derived in the earning branch's IANA timezone, with the tenant timezone as the fallback. The zone and the date used are persisted. |
| **C. Company-wide salon pool** | Each employee's qualifying work is pooled across all salon branches of the tenant, separately by currency and month. Changing branch or plan preserves the progress. |
| **D. `NO_PLAN` rejects checkout** | When an assigned line needs a plan and no eligible version exists, the answer is HTTP 409 with the reason `NO_PLAN` and the submitted line and performer identifiers, and the entire operation rolls back. There is no later settlement workflow. |
| **E1. Loyalty redemption** | Only the accepted stored invoice discount is allocated. A separately recorded redeemed loyalty value reduces neither the commission base nor the employee earnings. |
| **FS1. Statement month for a clawback** | The monetary clawback is attributed to the month of the reversal event, in the timezone snapshotted by the original earning branch. A December refund of November work is December statement input, and the link to the November earn is preserved. |
| **FP1. Tier progress on reversal** | The qualifying amount of the original pool month is reduced by the cumulative prorated base reversal. The session of the performer-line is removed exactly once, at full quantity exhaustion, and the later lines of that pool see the reduced balance. |
| **G1. First live month** | The station starts prospectively at zero at the activation fence. A mid-month activation produces a partial first earning month, and epoch-0 sales supply neither opening balances nor reversible 4.5 earnings. |
| **H1. Inclusive-tax invoice discount** | Included tax is extracted before and after the conserved gross discount allocation at receipt currency precision; the differences in net bases give `Dnet`, which is allocated over the positive pre-discount net weights under Q1. |
| **I1. Live assignment cutoff** | Station 4.5 requires `effective_from <= earning_branch_business_date` for every assignment version, `wholePeriod` versions included, and ranks only eligible versions. The generic 4.4 selector keeps its existing semantics. |
| **BC1. Calendar for the pooled month** | The tenant pool timezone is fixed at activation and labels the shared `tier_month` from the posting instant. The earning branch independently supplies the business date and the rule cutoff from that same instant. |

**What earns.** An earning originates from a posted, non-return POS sale line with a positive sold quantity in a salon activity: the sale's actual `branch_id`, its activity under the same tenant and the catalog item's `kind` are resolved. The tenant's default `business_type`, the cashier's role and the presence of performers cannot establish eligibility. Gift-card issuance is a liability. Credit and partially paid invoices earn on posting. Collection, held carts, reprints and payment-only voids create no earning event.

**Eligibility per performer.**

1. The 4.3 roster is validated, including branch eligibility, unique users, at most ten performers, positive shares and a total of 10,000 basis points. An unassigned line receives its share of the invoice discount and earns nothing.
2. The employee's eligible frozen assignment is selected, and for a service the applicable override. A version that excludes the kind of the item excludes that employee's share from commission and tiers; a pricing override cannot expand the manager's merchandise scope.
3. For an included service, `ZERO`, `PCT` or `FIXED` replaces the plan price, while an explicit `FOLLOW_PLAN` or the absence of an override uses the selected plan. The 4.4 standalone service override is preserved when no eligible assignment exists and the override supplies `ZERO`, `PCT` or `FIXED`. An assigned ordinary product with no eligible version raises `NO_PLAN`, and a selected `services` version establishes that the product is excluded.
4. The line is split among **all original performers** before individual eligibility is applied; each included employee keeps their original share, and one earn is stored for every included performer, zero commission included.
5. One included product or service line contributes one session per included performer: three units on one line count once, two distinct lines count twice, a 25% share counts once, and excluded, unassigned and gift-card lines count zero. A qualifying `ZERO` line counts once.

**The scope of the lines (`commissionableLines`, decision A).** An **absent** scope field on an old head or on a frozen version means `services`, and the historical JSON is preserved. New and edited heads store an explicit value; individual and bulk assignments freeze the normalized value. An explicit `null` and an unknown value are refused. The choice is retained when the rule type changes, when a head is reopened and when it is applied to staff. The service-override API keeps refusing a product with `COMMISSION_SERVICE_INVALID`.

**Handoff to 4.6 (recorded 2026-12-11, step 7 of `salon-4-5-plan.md`).** Station 4.5 writes the evidence; station 4.6 owns everything a statement does with it. Nothing of 4.5 is a statement: the station adds no calculate, rebuild, balance or payout endpoint, and it never touches `commission_payouts`.

What 4.6 reads, one row per event in `salon_commission_entries`:

| Column | What 4.6 gets |
|---|---|
| `user_id`, `currency` | the employee and the currency of the amount; a statement is per employee and currency |
| `commission_amount` | the signed commission of the event: positive for an `earn`, zero or negative for a `return` or a `void` |
| `statement_month` | the attribution month of the amount (FS1): the business month of the earning branch for an earn, the month of the reversal event in the snapshotted zone of the original earning branch for a clawback |
| `posted_at`, `posting_zone` | the actual event time and the zone it was read in; `business_date` is that instant in that zone |
| `kind`, `parent_id` | the kind of the event and, for a clawback, the earn it answers; the link to the original is permanent |
| `source_sale_id`, `source_line_id`, `item_id`, `share_bps`, `line_ordinal` | the original document, its line, the catalog item, the original share and the checkout ordinal |
| `source_tier_month`, `progress_month`, `pool_zone` | the pool month of the tier progress (FP1). It is **not** the statement month: a December refund of November work is December statement input and November progress |
| `pricing_snapshot` | the frozen evidence of the price: scope, rule, version and override identities, the base, the allocated discount and the starting balances |

Rules 4.6 can rely on:

- The ledger is append-only: the database refuses an update or a delete of an entry, and `app_user` holds no `UPDATE` and no `DELETE` on the table. A clawback that arrives after a statement was approved or paid is a new signed row of its own statement month; it never mutates the earning it answers.
- A statement month is the sum of the signed `commission_amount` of the rows that carry it, read under the ordinary tenant and branch scope.
- The pooled month reconciles: for every `(tenant_id, user_id, currency, tier_month)`, `SUM(base_delta)` equals `salon_commission_periods.qualifying_amount`, `SUM(session_delta)` equals its `sessions` and `MAX(seq)` equals its `last_seq`.
- Epoch-0 invoices (everything written before the fence) supply no row at all, and a later return of one creates no 4.5 reversal. The first live month opens at zero (G1).
- Display and payout rounding stay in 4.6: 4.5 stores every amount at `numeric(14,3)` in integer thousandths.

### 4.6 Commission statement (≈1200 lines) — money
Per-staff statement with states DRAFT → APPROVED → PAID (reusing `commission_payouts`), approver and payer recorded, CSV export.

### 4.7 QR attendance (≈1400 lines) — needs 1.7
Staff clock in/out by scanning a QR code that rotates every N seconds (signed token with branch and time window).

### 4.8 Location, shifts, lateness (≈1300 lines) — needs 1.7–1.9
Clock-in accepted only within the branch geofence; shift schedule; lateness minutes computed.

### 4.9 Leave and overtime (≈1300 lines) — needs 1.9 for approver scope
Employees use My Leave to preview dates and annual balances, submit a request, withdraw pending dates and see the outcome. HR maintains annual openings, reasoned adjustments and retired types. Approvers review leave, decide eligible overtime and reconcile individual dates in HR → Period review. An approved date takes precedence over absence and overtime. Keep punches visible for worked-on-leave review. A roster conflict lists only authorised employee/date pairs.

**4.12 handoff.** Use `readPayrollPeriod(session, query, previous)` in `src/lib/leave/period-facts.ts` with an authenticated tenant session and fresh `processPayroll` authority. The review API `GET /api/leave/period` requires independent `approveLeaveOvertime` authority. Both use the [period facts contract](../../../specs/013-salon-leave-overtime/contracts/period-facts.md). Filter by local user ID, inclusive Gregorian dates and optionally the original branch. Preserve that branch and the recorded time zone even after transfer or termination.

- Follow `nextCursor` with the same filters. Each page repeats the whole-slice totals. Discard the batch and restart on `PERIOD_CHANGED`. Replace the authorised slice after the last page. Use stable IDs and revisions, honour zero-value tombstones and keep unmatched visits separate. An overnight occurrence belongs to its start date.
- Count only dated covered units and effective approved overtime minutes. Pending leave withholds the overtime contribution. Treat conflicts, possible absences and provisional work as review items. Keep unavailable time distinct from zero.
- Before payroll processing, the company-only warning counts overlapping pending requests and eligible undecided occurrences for the month. Unavailable counts still allow confirmation. Protection applies to employees on linked slips in processing or completed runs. The 4.8 writers retain their existing tenant-wide rule. Pay conversion, deductions and posting belong to 4.12.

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
- **T1 Tier mode.** (1) Marginal: the rate of a band applies only to the slice of sales inside that band. (2) Whole: the rate of the band reached applies to the whole amount. *Decided: option 1* (owner, 2026-12-10).
- **P1 Precedence.** (1) The per-service override beats the plan of the staff member, which beats nothing. (2) The plan of the staff member first. *Decided: option 1* (owner, 2026-12-10).

### Decisions

| Choice | Decision | By |
|---|---|---|
| S2 Appointments in 4.1 | Option 1 — hide the existing auto-service appointments screen from salon until 4.10 (it is tied to vehicles) | owner, 2026-12-07 |
| S3 Salon terms | Option 2 — add only salon keys now; the other business types move to the i18n terminology namespace later | owner, 2026-12-07 |
| S5 Module flags | Option 2 — wait for super-admin module control; 4.1 adds no `salonOnly` flag and salon simply matches none of the type-specific flags | owner, 2026-12-07 |
| S6 Laundry | Option 1 — not in this stage; laundry gets its own stage and its own enum value | owner, 2026-12-07 |
| 4.3 Performers | One or more performers per sale line (sale_item_performers, share_bps summing to 10000); "Not assigned" when none | owner, 2026-12-10 |
| 4.3 Share remainder | Line net split per share in fils; remainder 1 fils at a time in user id order (same rule as the commission engine), so the staff report equals the commission base | PM, 2026-12-10 |
| S4 Commission rules | Option 2 — new `commission_plans`, `commission_plan_versions` and `commission_service_overrides` tables; `commission_rates` stays for the auto service, untouched | owner, 2026-12-10, via PM |
| T1 Tier mode | Marginal — the rate of a band applies only to the slice of sales inside that band | owner, 2026-12-10, via PM |
| P1 Precedence | The per-service override beats the plan of the staff member, which beats nothing | owner, 2026-12-10, via PM |
| Invoice discount | An invoice-level discount is allocated to the lines in proportion to their line net (largest remainder, exact sum) before the commission | owner, 2026-12-10, via PM |
| Currency | The money columns are scale 3 for every Gulf currency: the engine works in integer thousandths and stores the result at scale 3; rounding to the decimals of the currency of the tenant (2 for SAR, AED and QAR) happens only at the payout (4.6), never in the engine | owner, 2026-12-10, via PM |
| Q1 Discount base | The invoice-level discount is allocated on the line net **before the tax** | owner, 2026-12-10, via PM |
| Q2 FIXED in a marginal band | A FIXED step of a marginal band prices the whole line with the band the line starts in | owner, 2026-12-10, via PM |
| Q3 SALARY_MULTIPLE thresholds | Hidden and refused until the payroll of 4.12: the API answers 400 `COMMISSION_PLAN_INVALID` | owner, 2026-12-10, via PM |
| Q4 Plan head edit | The edit of the head is a draft; a version is made per employee, and "apply the new version to all the staff of the plan" is an explicit action, never automatic | owner, 2026-12-10, via PM |
| Q5 Overrides | One override per (staff, service, effective_from); the unique constraint refuses the second one | owner, 2026-12-10, via PM |

## 7. Not in this stage

Online booking page, WhatsApp reminders, packages and gift cards for services (stage P4), laundry, per-branch prices.

Backlog (owner request via the PM, 2026-12-12): a customer-facing waiting-area screen for salons that shows the queue or turn order and the assigned staff member. The owner decides later what customers may see on it (for example first names only, or ticket numbers).

## Handoff — 4.2 (2026-12-10)

- **Status:** merged into main as e984585c (PR #121).
- **PR:** #121 (https://github.com/lolotam/POSPAY_NEW/pull/121), branch `feat/salon-4-2-service-catalog`. The PM merges with --merge.
- **Open follow-ups:** leftover zero-stock `warehouse_stock` rows on product→service; import preview does not show kind/duration errors; mobile filter drawer spacing (already on main); small touch targets already on main (row checkboxes 13px, 28px inputs at 820/1024); some item-form labels still English in Arabic (i18n 2.4); main's `schema.ts` lacks `users_access_mode_check` (drizzle drift from 0148); existing tenants' 4.1 seeded services stay `product` (PM: no backfill). From #117 (PM schedules): vehicle-sales 0A000, POS vs PUT vehicles deadlock, 500 vs 404.

## Handoff — 4.3 (2026-12-11)

- **Status:** merged into main as ef407ff2 (PR #124), migration 0152.
- **Follow-ups:** bot P2s fixed in 4.4; QA-050/051 fixed in 4.4; QA-052 intended (fixed once saved, corrected by return); held-sales POST runs requireBranchAccess twice (harmless); toolbar overlap at 820px, report Export/breadcrumb English, return receipt sign routed to other leads.
