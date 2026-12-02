# POSPAY_NEW — Multitenant POS: Specification & Implementation Plan

Status: draft for owner review, 2026-12-01.

## 0. How to read this

- **"The missing sections"** in the request is read as the gaps found in the code-base review:
  missing setup docs and test tooling, unverified tenant isolation, migration hygiene, upstream
  branding and Sri Lanka defaults, 2-decimal money, English-only UI, and no CI. Each one maps to a
  phase below. If a different meaning was intended, this section is the one to correct.
- Baseline: the code is a GPL-3.0 fork of Retail Smart ERP (Next.js 16, React 19, Drizzle,
  PostgreSQL with RLS, NextAuth v5, subdomain tenancy, five business types). Bugs and hardening
  items are tracked in [DEBUGGING_PLAN.md](DEBUGGING_PLAN.md) as `F<n>`.

## 1. Open decisions (block later phases)

| # | Decision | Why it matters | Default if undecided |
|---|---|---|---|
| D1 | Target country/market | Tax rules, phone format, payment providers, legal pages | Kuwait first, other Gulf markets later — taken from the PosPay PRD (§1 and §4), owner to confirm |
| D2 | Base currency, and multi-currency or not | KWD/BHD/OMR need 3 decimals (F15c) | **Decided by the owner, 2026-12-01:** remove the existing currencies and support Gulf currencies only (§5). One currency per tenant. |
| D3 | UI languages; Arabic/RTL needed? | Requires an i18n library and RTL layout pass | Arabic first with full English and RTL, as the PRD states; owner to confirm |
| D4 | Brand name, domain, sender e-mail | Middleware, CSP, cookies, e-mail (F15b) | `NEXT_PUBLIC_*` env + config file |
| D5 | Which business types to keep | Five exist: retail, restaurant, supermarket, auto_service, dealership | keep retail, restaurant, supermarket |
| D6 | SaaS billing provider (replaces PayHere) and in-store payment terminals | Billing module and POS payment flow | provider-agnostic interface first |
| D7 | Is any existing database being carried over? | Decides migration baseline (F9) | **Decided by the owner, 2026-12-01:** no existing database is carried over; new installations start from a fresh baseline. Writing the baseline still needs the owner's separate approval (Phase 2). |
| D8 | Hosting target (Railway, Dokploy/VPS, other) | Deploy pipeline, WebSocket support | Docker image, any host |

## 2. Product scope

### 2.1 Tenancy model
- **Platform** (super admin, `sys-control`): manages plans, tenants, billing, support.
- **Account** (business owner): owns one or more **tenants** (companies), billing and users.
- **Tenant**: isolated data space, reached at `<slug>.<base-domain>`; has branches/warehouses,
  POS profiles, registers and staff.
- Every tenant-scoped row carries `tenant_id`; every tenant-scoped query runs inside
  `withTenant`, under a non-owner DB role, with RLS enforced (fail closed, F6).

### 2.2 Functional requirements (POS core)
| Area | Must have |
|---|---|
| Catalogue | items, variants, barcodes/SKU (unique per tenant), categories, price lists, tax templates, label printing |
| Selling | POS screen (offline-tolerant cart), held sales, layaways, returns/refunds, discounts with permission, gift cards, coupons, split tender, receipts (print/e-mail/WhatsApp) |
| Shifts & cash | open/close shift, cash in/out, over/short posting, Z-report |
| Stock | multi-warehouse, transfers, stock takes, batches/serials, reservations, low-stock alerts |
| Buying | suppliers, requisitions, quotations, purchase orders, receipts, supplier balances |
| Customers | profiles, loyalty/credit, statements |
| Accounting | chart of accounts, auto journal entries from sales/purchases, cost centres, reports |
| Staff | roles & permissions (15 built-in + custom), commissions, HR/payroll (optional module) |
| Reporting | sales, margin, tax, stock valuation, shift and cashier reports, export |
| Platform | plans, trials, usage limits, subscription billing, tenant suspension, audit log |

Business-type modules (restaurant tables/kitchen, auto-service work orders, dealership) stay as
optional modules per D5.

### 2.3 Non-functional requirements
- **Isolation:** automated cross-tenant tests must prove zero leakage for every tenant table and API route class.
- **Security:** no secrets in git; secrets only via env/secret store; rate limits on auth; audit log for privileged actions; dependency audit in CI.
- **Performance:** POS search < 200 ms p95 at 50k items per tenant; checkout write < 500 ms p95.
- **Reliability:** migrations run once per deploy and fail the deploy on error (F12); daily backups with tested restore.
- **i18n:** all UI strings externalised; RTL-correct layouts; locale-aware number/currency/date formatting with per-currency decimals.
- **Quality gates in CI:** `tsc`, lint, unit tests, migration validation, build, Playwright smoke.

## 3. Implementation plan (phases)

Each phase ends with all CI gates green and is merged by PR.

### Phase 0 — Clean foundation (this pass + next steps)
- Done in working tree: secrets removed, seed super-admin neutralised, owner details removed,
  `.env.example`, label-template migrations journaled, unit-test runner restored.
- Next: create the new GitHub repository **from a fresh, squashed history** (old history contains
  secrets); upgrade the runtime dependencies with published advisories (F23); add a CI workflow
  running all gates plus `npm audit`; remove tracked `.bak` journal files (F13).

### Phase 1 — Tenant isolation hardening (P0)
1. Fail-closed role check (F6). Done without a database: production refuses tenant queries when
   `DATABASE_APP_ROLE` is unset, and on the first tenant query per process refuses a role that is
   missing, a superuser or `BYPASSRLS`. Still to do: a deploy-time check that the role owns no
   tenant table.
2. Review the app role's grants on the five RLS-exempt and the system tables (F7).
3. Audit and wrap the 130 API routes listed in `src/__tests__/fixtures/tenant-isolation-allowlist.json`;
   the ratchet test that lists them exists (F8b). 27 routes were audited
   ([F8B_ROUTE_AUDIT.md](F8B_ROUTE_AUDIT.md)); A1, A2 and A3 are fixed, A3 including the policy
   split (migration 0123); the `settings` table got the same split (A4, migration 0124); `ai_error_logs` is tenant-only, with
   system rows written only on the privileged login (A5, migration 0125). The global vehicle and inspection defaults are seeded only by an
   operator with `npm run db:seed-system-defaults` on a superuser or `BYPASSRLS` connection.
4. Audit `withoutTenant` call sites (F8).
5. Integration test suite on disposable Postgres (docker) proving cross-tenant reads/writes fail.
6. Done in the working tree (`DEBUGGING_PLAN.md` §2.2): explicit tenant filters on the subscription,
   invite-list and six `c/[slug]` routes; staff invites are per tenant and no longer return their
   token; an existing account joins a tenant only by accepting an invite with its own password;
   per-tenant advisory locks and tenant-filtered document numbering (17 series go through
   `nextDocumentNumber` in `src/lib/db/document-number.ts`, including the POS closing entry; the
   others take a per-tenant lock inline); store-credit guards on sales; neither the invite `GET` nor
   the accept `POST` reveals whether an account exists for the invite email.

### Phase 2 — Migration baseline (P1)
1. D7 is decided: no data is carried over. Squash 0000–0122 + `rls_comprehensive.sql` +
   `triggers.sql` into one baseline migration with a fresh snapshot, creating the app role first
   (F9, F8c, F11, F17). Not started: the squash waits for the owner's explicit go-ahead.
2. Delete the legacy migration-table rewrite scripts (F10).
3. Single migration step in deploy; runtime start skips migrations (F12).

### Phase 3 — Rebrand & configuration
1. Central `src/lib/config/brand.ts` (name, domains, e-mails, logos) driven by env.
2. Replace hard-coded domains in middleware, CSP, cookie domain, allow-list, SEO/landing pages,
   `llms*.txt`, package name (F15, F15b).
3. Replace seed/e2e Sri Lanka data with neutral fixtures.

### Phase 4 — Localisation & money
1. Add i18n (e.g. `next-intl`), extract strings, add Arabic + RTL (D3).
2. Replace the currency set with the Gulf currencies and move money to per-currency minor units,
   as laid out in §5 (D2, F15c).
3. Tax engine review for the target market (D1).

### Phase 5 — Payments & billing
1. Provider-agnostic billing interface; implement the chosen provider (D6); keep PayHere behind the
   interface or remove.
2. In-store payment terminal integration behind a `PaymentTerminal` adapter.

### Phase 6 — POS feature completion
Prioritised backlog from §2.2 gaps found during Phases 1–5 (each as its own spec + PR):
offline-tolerant POS queue, receipt channels, Z-report, loyalty, label designer polish.

### Phase 7 — Release readiness
Load test POS search/checkout, backup/restore drill, security review, Playwright critical-path
suite green, production runbook.

## 4. Working method
- One feature = one short spec section + one PR; tests written with the feature.
- Use the knowledge graph in `graphify-out/` to locate affected code before changing it.
- Definition of done: gates green, guard review passed, docs updated, migration (if any) journaled.

## 5. Currency replacement (decided 2026-12-01)

**Decision (owner):** remove every currency the fork ships with and replace them with the Gulf
currencies.

**Reading of "Gulf currencies"** — the six GCC currencies; correct this list if another set is meant:

| Code | Currency | Minor units |
|---|---|---|
| KWD | Kuwaiti dinar | 3 |
| BHD | Bahraini dinar | 3 |
| OMR | Omani rial | 3 |
| SAR | Saudi riyal | 2 |
| AED | UAE dirham | 2 |
| QAR | Qatari riyal | 2 |

KWD is the default: the PRD is written for Kuwait and formats money to three decimals.

**What has to change (measured on this tree):**

| Area | Today | Change |
|---|---|---|
| Currency list | `commonCurrencies` in `src/lib/utils/currency.ts` lists 15 currencies (USD, LKR, EUR, GBP, INR, …); only AED is a Gulf currency | replace with the six above, each with its minor-unit count and Arabic and English names |
| Schema defaults | 8 columns default to `'LKR'`, 2 to `'USD'` | default `'KWD'`, in the baseline migration |
| Hard-coded LKR | 72 files under `src` mention LKR; 9 use an `Rs` symbol literal; 5 migrations mention LKR | read the tenant currency everywhere; no currency literals outside the currency module |
| Precision | 282 schema columns use scale 2; formatters use `minimumFractionDigits: 2`; payroll rounds to 2 decimals | store money so that 3 decimals are exact. The PRD specifies `bigint` mills with `numeric(14,3)` columns; adopt that or decide otherwise in the PRD gap analysis |
| Rounding | `roundCurrency(value, 2)` and `Math.round(x * 100) / 100` | one rounding function driven by the currency's minor units, half-up at line level, with tests at 0.001 |
| Exchange rates | USD-based rate fetch with a fallback table that includes LKR | drop it unless multi-currency is in scope (the PRD puts multi-currency in its last phase) |
| Billing | PayHere (Sri Lanka) in 22 files, prices in LKR | replace with the provider chosen in D6, prices in KWD |
| Dealership import tax | currency list with USD, GBP, EUR, INR | decide with D5 whether the dealership module stays at all |

**Order:** currency module and tests first, then schema precision in the baseline migration (Phase 2),
then the call sites, then billing (Phase 5).

## 6. Next: gap analysis against the PosPay PRD

The owner's product requirements live in `F:\Dev\Projects\PosPay.systems\main\docs\PRD.md`
(version 1.1, 2026-09-22; 1,165 lines; seven phases). After the open findings in
[DEBUGGING_PLAN.md](DEBUGGING_PLAN.md) are dealt with, this code base is to be compared with that PRD
to list what is missing, and a specification and plan written for the missing parts.

Points already visible from the PRD's outline that the comparison must settle:

- **Verticals.** The PRD names restaurant, salon, laundry, retail and services. This fork has retail,
  restaurant, supermarket, auto service and dealership. Salon (appointments, commissions) and the
  QR attendance feature are the PRD's first priorities and need checking against what exists here.
- **Architecture.** The PRD expects `company_id`, UUID v7 keys, `FORCE ROW LEVEL SECURITY` on
  every tenant table and an i18n package. This fork uses `tenant_id`, forces RLS on 106 of 185
  tenant tables and has no i18n layer. Each difference is an adapt-or-rebuild decision.
- **Money.** See §5.
