# Implementation Plan: Exact 3-decimal money with KWD and Gulf defaults

**Branch**: `feat/money-3dp` | **Date**: 2026-12-03 | **Spec**: [spec.md](./spec.md)
**Input**: [spec.md](./spec.md), `TASK1_MONEY_BRIEF.md` (binding), measurements in [research.md](./research.md)

## Summary

Make money exact for Kuwait and the Gulf in five pull requests, in the brief's order: (1) this
specification and the column inventory, (2) KWD, the six GCC currencies and Asia/Kuwait as defaults,
(3) one shared money module with per-currency decimals that replaces float maths and hard-coded two
decimals, (4) a migration that moves 247 money columns in 97 tables to scale 3, vehicle tables included,
(5) money correctness tests on PGlite. The five decisions reserved for the owner (brief §8) and the sub-questions raised in the plan critique
were **answered by the owner on 2026-12-03** (he chose the recommended option each time; record in
research.md section 2). No PR waits on an owner decision any more.

## Technical Context

**Language/Version**: TypeScript 5 on Node 24 (CI), Next.js 16 App Router, React 19
**Primary Dependencies**: Drizzle ORM 0.45 and drizzle-kit 0.31, Zod 4, NextAuth v5. No decimal library is installed.
**Storage**: PostgreSQL; schema in one file, `src/lib/db/schema.ts` (210 tables, 323 numeric columns); numbered SQL migrations in `drizzle/` (last: `0129`), journal `drizzle/meta/_journal.json`, snapshots stop at `0117`
**Testing**: Jest 30 with ts-jest; PGlite 0.5.16 for database tests (`*.pglite.test.ts`, `/** @jest-environment node */`); 70 test files today, 38 of them PGlite
**Target Platform**: One Node server (`server.ts`) serving the Next.js app; browsers for POS and back office
**Project Type**: Single web application (API routes and UI in one Next.js project)
**Performance Goals**: No regression; money functions are pure and run per line, so cost is negligible. The scale migration rewrites 97 tables once; with no carried-over data (D7) it is instant.
**Constraints**: No float money maths; decimals from the currency, never a literal 2; no edits to files owned by other sessions; one migration writer at a time; never edit an applied migration; no new FORCE RLS; no squash; tests on PGlite only
**Scale/Scope**: 247 columns to alter, 76 kept; `toFixed(2)` 371 occurrences in 87 files; `Math.round(x*100)/100` 334 lines in 80 files; `FractionDigits: 2` 153 lines in 79 files; `'LKR'` 144 occurrences in 58 files under `src`; `formatCurrency` mentioned in 105 files (54 import it by name from `@/lib/utils/currency`; 109 files import from that module)

**Owner decisions (all decided 2026-12-03, see research.md section 2):**

| # | Decision | Decided by owner 2026-12-03 | Applies in |
|---|---|---|---|
| 1 | Currency list; existing non-GCC currencies; platform billing currency; wallet denomination; country-driven currency; LKR-computed import amounts | Exactly the six GCC currencies, KWD default, no data rewrite; platform billing and the wallet stay LKR-denominated behind one constant until the billing rework (D6); a non-Gulf country gives KWD; import-tax model left as is | PR 2 |
| 2 | Integer minor units or decimal library | `bigint` minor units inside the module, decimal strings at the edges, no new dependency | PR 3 |
| 3 | Rounding points, incl. several inclusive taxes on a line, partial-quantity refunds, fixed commissions, payroll pro-rating | Half-up per line; inclusive tax total shared by largest remainder; partial refund = stored line × returned/sold with the last return taking the remainder; document totals are sums of rounded lines | PR 3, PR 5 |
| 4 | Precision where 14 digits may be too small | `numeric(14,3)` standard; `numeric(16,3)` for the 70 columns now at (14,2)/(15,2) | PR 4 |
| 5 | Scale of cost and exchange-rate columns | Unit costs at scale 3; exchange rate (12,6), loyalty factors (10,4), SMS cost (10,4) unchanged | PR 4 |
| 6 | Edits to owned UI files (`c/[slug]/layout.tsx` fallback; `editable-grid.tsx` precision fallback, optional) | The UI session makes them; `editable-items-grid.tsx` is unused and deleted by the design session (P2.4a), so PR 3 does not wait on it | PR 3 |
| 7 | Order of PR 3 and PR 4 | Keep 3 then 4, with the `MONEY_STORAGE_SCALE` guard | PR 3, PR 4 |

## Constitution Check

The repository has no `.specify/memory/constitution.md`. The governing rules are `CLAUDE.md`, `AGENTS.md`,
`docs/pospay/PIPELINE.md`, `docs/pospay/PRD_GAP_ANALYSIS.md` §9, `docs/pospay/MULTITENANT_POS_SPEC.md` §5,
`docs/pospay/CODE_STATUS_REVIEW.md` and the brief.

| Gate | Source | Status | How the plan meets it |
|---|---|---|---|
| G1 Pipeline stages 1–8, incl. 3 (plan critique) and 7b (debate), for a money station | PIPELINE.md, brief §4 | Pass | Every code PR runs all stages; this plan goes to stage 3 before PR 2 starts |
| G2 Implementers never commit; orchestrator reviews, runs gates, commits | PIPELINE.md, CLAUDE.md | Pass | Stated per PR |
| G3 Four gates green before every PR | brief §4 | Pass | Run and reported for all five PRs, PR 1 included, even though hosted CI skips the code jobs for a docs-only diff; never loosen a test |
| G4 Tests on PGlite only; no `db:migrate`/`db:push`/`db:seed*`/`npm run dev` against a non-throwaway database | CLAUDE.md, brief §5 | Pass | All tests are unit or PGlite; the optional real-Postgres trial uses its own container and `.env` |
| G5 Never edit or squash an applied migration; add new ones | CLAUDE.md, brief §2 | Pass | 0130 and 0131 are new; 0000–0129 untouched |
| G6 No new FORCE RLS | brief §5 | Pass | Migrations contain only `SET DEFAULT`, `ALTER COLUMN TYPE` and one generated column |
| G7 One migration writer at a time | brief §6 | Pass with coordination | Fetch, take the next number, tell the owner before taking the writer slot **and again when the migration PR is ready** (PR 2 and PR 4) |
| G8 Do not edit `src/components/ui/**`, `src/app/globals.css`, `src/app/(landing)/**`, layout/shell files, `DESIGN_SYSTEM.md` | brief §6 | Pass with exclusions | Compatibility layer keeps owned files compiling; LKR in landing and in `src/app/c/[slug]/layout.tsx` is reported to the owner, not edited |
| G9 Queries keep explicit `tenantId` filters; bodies parsed with `validateBody()` | CLAUDE.md | Pass | No route structure changes; only money calls |
| G10 Owner-reserved decisions are asked, not assumed | brief §8 | Pass | All were put to the owner and answered on 2026-12-03; recorded in research.md |
| G11 Vehicle modules in scope | PRD_GAP_ANALYSIS §9 | Pass | 62 altered columns are in vehicle, work-order and insurance tables |
| G12 D7: no production data carried over; no data conversion | brief §2 | Pass | Migrations change types and defaults only |
| G13 Push only to `pospay`; one PR per sub-task; docs PR merges after CI; code PRs wait for the owner's yes; stage files by path; no secrets | brief §7 | Pass | Stated per PR |
| G14 Code, comments, commits, PR text and `docs/pospay` in English; replies to the owner in Arabic | CLAUDE.md | Pass | |
| G15 New UI components come from ui-sdk; no restyling | AGENTS.md, brief §3 | Pass | No new component; only calls change |

**Deviations to acknowledge (not violations, but they differ from a literal reading):**

- `PIPELINE.md` and the brief name the spec `docs/pospay/specs/money-3dp.md`. That file exists as the canonical entry point (summary, rounding rule, currency list, links); the detailed spec-kit artifacts live in `docs/pospay/specs/money-3dp/`.
- `PIPELINE.md` says a spec lands with its station's code; the brief makes it a separate docs-only PR. The brief is followed.
- "No LKR left" cannot be met literally; see "Exclusions" below.

**Post-design re-check (after Phase 1):** no new violation. The design adds one directory (`src/lib/money`), two migrations and tests; no new dependency, table, policy or component.

## Project Structure

### Documentation (this feature)

```text
docs/pospay/specs/money-3dp/
├── spec.md                  # feature specification (final; owner decisions recorded)
├── plan.md                  # this file
├── research.md              # measurements; the five reserved decisions with recommendations
├── data-model.md            # currency and money types, table changes, rounding points
├── column-inventory.md      # all 323 numeric columns, class and target type
├── quickstart.md            # how to validate each PR
├── debate-round-1.md        # plan critique (stage 3) and what changed
├── contracts/
│   └── money-module.md      # public API of src/lib/money
└── checklists/
    └── requirements.md      # spec quality checklist
```

`tasks.md` is not produced by this stage.

### Source Code (repository root)

```text
src/lib/money/                         # NEW (PR 3; currencies.ts lands in PR 2)
├── currencies.ts                      # six GCC currencies, defaults, decimals
├── money.ts                           # exact arithmetic and half-up rounding
├── format.ts                          # formatting and input parsing
├── index.ts
└── __tests__/                         # unit tests (PR 2: currencies; PR 3: module; PR 5: scenarios)
src/lib/utils/currency.ts              # becomes a compatibility layer over src/lib/money
src/lib/config/index.ts                # DEFAULT_CURRENCY from the module
src/lib/utils/pos-calculations.ts      # shift maths through the module
src/lib/utils/validation.ts            # formatCurrencySimple through the module
src/lib/utils/tax.ts, tax-template.ts, tax-recalculate.ts
src/lib/accounting/, src/lib/audit/, src/lib/billing/, src/lib/payroll/
src/lib/db/schema.ts                   # defaults (PR 2), scales (PR 4)
src/lib/db/__tests__/                  # NEW catalog tests (PR 2, PR 4)
src/hooks/useCurrency.ts, use-currency-display.ts
src/app/api/**                         # money call sites
src/app/c/[slug]/**, src/app/(dashboard)/**, src/app/account/**, src/components/** (not ui/)
drizzle/0130_*.sql, drizzle/0131_*.sql, drizzle/meta/_journal.json (+ snapshots if generated)
```

**Structure Decision**: Keep the single Next.js project. Add one framework-free directory, `src/lib/money`, and keep `src/lib/utils/currency.ts` as a compatibility layer so that the 109 files importing from it compile unchanged.

## Phase 0: Research

Done: [research.md](./research.md). It holds the measurements, the five owner decisions (decision,
rationale, alternatives kept for history) and the engineering findings. The technical unknowns are
resolved and every owner decision is recorded.

## Phase 1: Design

Done: [data-model.md](./data-model.md), [contracts/money-module.md](./contracts/money-module.md),
[quickstart.md](./quickstart.md), [column-inventory.md](./column-inventory.md).

## Delivery: five pull requests

Order is the brief's and is binding: PR 1 → PR 2 → PR 3 → PR 4 → PR 5. Each branch is cut from
`pospay/main` after the previous PR merges (suggested names: `feat/money-3dp` for PR 1, then
`feat/money-3dp-defaults`, `-module`, `-scale`, `-tests`). Push only to `pospay`.

### PR 1 — Spec and column inventory (docs only)

- **Files**: `docs/pospay/specs/money-3dp.md` (the canonical entry point the brief and `PIPELINE.md` name: summary and links) and the nine files under `docs/pospay/specs/money-3dp/` (spec, plan, research, data model, inventory, quickstart, contract, checklist, debate record).
- **Gates**: the four gates are run locally and reported for PR 1 like for any other PR (brief §4: "before every PR"); hosted CI skips the code jobs for a docs-only diff and `ci-gate` still reports. `docs-guard` on the claims (counts, paths, line numbers).
- **Merge**: after CI, without asking (docs-only rule).
- **Before merge**: the stage 3 plan critique is incorporated (done: [debate-round-1.md](./debate-round-1.md)).
- **Owner decisions**: answered on 2026-12-03 and recorded in spec.md, research.md, the inventory and this plan, so they land with PR 1. There is no sixth, docs-only follow-up PR.

### PR 2 — Currency and time-zone defaults

**Owner decisions applied**: 1 and 1.1 to 1.5. **Migration**: `drizzle/0130_gcc_currency_timezone_defaults.sql` (tell the owner before taking the writer slot and again when the PR is ready; fetch first; renumber if another migration lands).

Changes:

1. `src/lib/money/currencies.ts` (new) with `CURRENCIES`, `SUPPORTED_CURRENCY_CODES`, `DEFAULT_CURRENCY_CODE = 'KWD'`, `DEFAULT_TIMEZONE = 'Asia/Kuwait'`, `isSupportedCurrency`, `getCurrencyInfo`, `currencyDecimals`, `getCurrencySymbol`; unit tests in `src/lib/money/__tests__/currencies.test.ts`. `src/lib/payhere/amount.ts` takes `currencyDecimals` from it.
2. `src/lib/db/schema.ts`: `currency` defaults to `'KWD'` for `tenants` (line 284), `chart_of_accounts` (4660), `payment_requests` (5243) and `accounts` (205). The four billing tables, `pricing_tiers` (259), `payment_deposits` (463), `credit_transactions` (518) and `payhere_transactions` (4580), keep `'LKR'`: platform billing stays in LKR until the billing rework (owner decision 1.1), so the brief's "no LKR default" holds everywhere except these four, by his decision. Two `timezone` defaults to `'Asia/Kuwait'` (lines 208, 287). Two `country` defaults to `'KW'` (lines 204, 283; owner decision 1.3).
   Wallet (owner decision 1.4): one constant for the platform billing currency (LKR until D6) is added and used wherever a wallet, deposit, credit transaction or reservation amount is stored or labelled: `src/app/api/account/payments/route.ts` lines 80 and 133 (deposit currency), `src/app/api/account/wallet/route.ts` line 56 (label), and the wallet pages that fall back to `'LKR'`. `accounts.currency` becomes a display preference only. Stage 1 (explore) lists every other reader of `accounts.currency` on a billing path before coding.
3. Migration 0130: one explicit `ALTER TABLE ... ALTER COLUMN ... SET DEFAULT` per column changed in step 2: nine statements (four `currency`, two `timezone`, two `country`, and `credit_transactions.currency` set to `'LKR'`). The ninth is an alignment, not a Gulf default: 0013 left the database default of `credit_transactions.currency` at `'USD'` while the schema says `'LKR'`, and because the wallet ledger rows are written without a currency, that default decides what a wallet credit or debit is denominated in (owner decision 1.4). Nothing else. No `UPDATE`.
4. `src/lib/utils/currency.ts`: `commonCurrencies` built from `CURRENCIES`; the `'LKR'` case removed from `getCurrencyConfig`. `src/lib/config/index.ts`: `DEFAULT_CURRENCY` becomes KWD.
5. Fallback literals `|| 'LKR'` and `useState('LKR')` replaced by `DEFAULT_CURRENCY_CODE`: the 45 files in the first group of appendix A (for example `src/lib/setup/create-seed-data.ts` lines 240 and 767, `src/lib/auth/account-auth.ts` line 222, `src/app/account/settings/page.tsx`, `src/app/api/geoip/route.ts`, `src/lib/utils/countries.ts` lines 94 and 100, the six print templates, `src/lib/utils/pos-calculations.ts`).
6. Validation, at the places that actually write a currency (the two `/currency` routes are GET-only and validate nothing): `PUT /api/account/preferences` (`updatePreferencesSchema`; `account.ts` line 19); company creation in `src/app/api/account/companies/route.ts` line 280, where `getCurrencyByCountry(country)` returns the chosen country's own currency (`src/lib/utils/countries.ts` lines 92–101), so a non-Gulf country maps to KWD (owner decision 1.5) and a directly submitted unsupported code must be rejected; `accounting.ts` lines 117 and 581 (ledger account and payment request currency); `sys-control.ts` lines 78 and 92 are billing and stay as they are (owner decision 1.1). `src/app/api/c/[slug]/setup/complete/route.ts` line 120 only reads `tenant.currency` and passes it to seeding. One shared Zod schema built from `SUPPORTED_CURRENCY_CODES`. Stage 1 (explore) completes this map of writers before coding; a writer found later is added to the PR, not left.
7. Setup wizards and settings: `src/app/c/[slug]/setup/_components/SetupWizard.tsx`, `StepBusinessProfile.tsx` (line 295 fallback; add Gulf time zones to the list), `hooks/useSetupWizard.ts`, `src/app/account/companies/new/page.tsx`, `src/app/account/settings/_components/PreferencesTab.tsx`, `src/app/api/c/[slug]/setup/ai-suggest/route.ts`.
8. Time-zone fallbacks: `src/app/api/appointments/route.ts` line 221 and `[id]/route.ts` line 259 use `DEFAULT_TIMEZONE`.
9. Tests: a PGlite catalog test (`src/lib/db/__tests__/column-defaults.pglite.test.ts`) that applies the journal and asserts every default changed in step 2; update tests that assert LKR as a default (`create-seed-data.pglite.test.ts`, `payment-deposit-bounds.pglite.test.ts`). Route tests on PGlite: an unsupported currency submitted directly to `PUT /api/account/preferences` and to company creation is rejected and nothing is saved; a company created with a non-Gulf country gets the default currency; a company created with a Gulf country gets that country's currency. Wallet (owner decision 1.4): a KWD-preference account with a pending LKR reservation sees the same free wallet amount before and after changing its preference, and the wallet label does not change.

Not in PR 2: the 15 platform-billing files where LKR is the billing currency itself (appendix A; owner decision 1.1; only the wallet-denomination constant of step 2 touches them), PayHere request and hash currency (7 files), the dealership import calculator (5 files), landing pages (3 files), `src/app/c/[slug]/layout.tsx` (layout file: changed by the UI session, owner decision 6), the `Rs` symbol in `src/app/llms-full.txt/route.ts` (marketing text; the owner decided to leave marketing claims), `+94` phone defaults (26 files), `exchange_rate_cache` and `FALLBACK_RATES`.

**Gates**: the four gates; plus `rg -n "'LKR'|Asia/Colombo" src/lib/db/schema.ts` prints only the billing defaults the owner chose to keep (nothing, if he chose to change all eight), and the remaining `LKR` files equal the exclusion list.
**Interim state**: KWD is the default but amounts still show two decimals until PR 3. Acceptable because nothing is deployed (D7); say so in the PR.

### PR 3 — Shared money module

**Owner decisions applied**: 2 (`bigint` minor units), 3 (rounding rules), 6 and 7. `toDbAmount` takes the column's whole-digit capacity as an argument and `mulMoney` multiplies before rounding at any cost scale. **Coordination**: the UI session changes the `c/[slug]/layout.tsx` fallback; `editable-items-grid.tsx` is unused and is deleted by the design session, so PR 3 does not wait on it. **No migration.**

Because of its size (about 250 files touched), the implementation brief is split into three slices that land
as separate commits in one PR. If the diff is too large to review, ask the owner to allow three stacked PRs
(3a, 3b, 3c); do not decide that alone.

- **3a Module and compatibility layer.** `src/lib/money/money.ts`, `format.ts`, `index.ts` per the [contract](./contracts/money-module.md); unit tests for every example in its section 5 plus signed rounding, exponent-form numbers, range errors and `allocate` remainders (`src/lib/money/__tests__/`). Rewrite `src/lib/utils/currency.ts` (keep the exchange-rate part), `src/lib/config/index.ts` (`formatCurrencyConfig`, `formatCurrencyShort`), `src/lib/utils/validation.ts` (`formatCurrencySimple`), `src/hooks/useCurrency.ts`. The module ships with `MONEY_STORAGE_SCALE = 2`: `toDbAmount` refuses a value with a non-zero third decimal (`MoneyScaleError`) so that no route can write a KWD fils into a scale-2 column and let PostgreSQL round lines and totals differently. A PGlite test in this PR proves the refusal happens before any row is written. Under the `ES2017` target the module uses `BigInt(...)` calls, no BigInt literals.
- **3b Server maths.** `src/lib/utils/tax.ts`, `tax-template.ts`, `tax-recalculate.ts`, `pos-calculations.ts`; `src/lib/accounting/gl.ts` (line 50) and `payment-entry.ts`; `src/lib/billing/proration.ts`, `pricing.ts`, `volume-discount.ts`, `wallet-reservations.ts` (`toCents`); `src/lib/payroll/compute-salary-slip.ts`; `src/app/api/commissions/**`; `src/lib/audit/*` (`ROUND(..., 2)` on 21 lines in 7 files and `0.01` tolerances in 11 files become exact comparisons); the 36 SQL `CAST(... AS numeric(12,2)|(15,2))` lines in 5 files (cast to the inventory's target type); `toFixed(2)` in `src/app/api` (69 lines, 29 files) and `src/lib` (14 lines, 6 files); `Math.round(x*100)/100` on money (appendix C); writers of `tax_breakdown`, `cart_items`, `line_items`; `src/lib/validation/schemas/common.ts` (`currencyAmountSchema`, `positiveCurrencySchema` reject more than three decimals). **Decimal text end to end:** money fields in request schemas (`currencyAmountSchema`, `positiveCurrencySchema`, `unitPrice`, `discount` at `common.ts` lines 55–58 and 153–154, and their siblings) stop using `z.coerce.number()`; they accept a decimal string, or a number with at most 15 significant digits, and pass it on as text. The route resolves the currency from the authorised tenant, account or stored transaction and only then validates the decimal count, so `1.235` is rejected for SAR and accepted for KWD. Rounding rules from decision 3: `allocateInclusiveTaxes` replaces per-component rounding in `calculateItemTax` (`tax-template.ts` lines 92–103); fixed commissions are kept (`src/app/api/commissions/calculate/route.ts` lines 118–124); payroll pro-rating uses `mulDivMoney` (`compute-salary-slip.ts` lines 174, 192–193); partial-quantity refunds use `mulDivMoney` with the last-return remainder. JSONB writers and readers are inventoried first (seven column families in the inventory), then writers emit decimal strings and readers accept both.
- **3c Display calls.** `toFixed(2)`, `FractionDigits: 2` and literal `'0.00'` (27 lines, 11 files) on money in `src/app/c/[slug]/**` (101 lines, 24 files), `src/app/(dashboard)/**` (115 lines, 11 files), `src/components/**` outside `ui/` (60 lines, 14 files), `src/app/account/**`, `src/app/sys-control/**`, print templates, `src/lib/labels/label-renderer.ts`, notification templates. Replace with `useCurrency().fCurrency` or `formatMoney(value, currency)`; money inputs get `step={moneyInputStep(currency)}`. Only the call changes; no markup, class or layout change. Also audit `toFixed(0)` (109 lines in 38 files): where the value is money it hides fils entirely, as in `src/components/pos/CartPanel.tsx` line 250 (modifier price).

Rules for the implementer:

- Every hit is judged: a `toFixed(2)` on a percentage, quantity, hours, file size or coordinate stays, and is listed in the PR's allowlist with a reason.
- `src/lib/payhere/` keeps two-decimal wire strings.
- Owned files are not edited by this station. One of them is known to need a change: `src/components/ui/editable-items-grid.tsx` hard-codes `step="0.01"` (lines 297, 312) and calls `formatCurrency(...)` without a currency (lines 321, 359, 369, 379), so it cannot show three decimals for KWD and two for SAR at once whatever the global default is. `src/app/c/[slug]/layout.tsx` line 138 supplies `tenant.currency || 'LKR'` to the company context. Owner decision 6 (2026-12-03): the UI session makes both changes (a currency or decimals prop on the grid; the fallback constant in the layout), and PR 3 is not complete until theirs has landed. The exact change request is handed over before PR 3 starts. `editable-grid.tsx` (`step={column.step || 'any'}`) and `document-viewer.tsx` (file sizes) need nothing. Update 2026-12-03: `editable-items-grid.tsx` has no importers (only the `src/components/ui/index.ts` barrel re-exports it) and the design session deletes it as unused in P2.4a, so PR 3 does not wait on it. The live grid `editable-grid.tsx` only has a `column.precision || 2` fallback (lines 160, 264, 850); all six callers pass the precision for money columns through the four estimate/work-order grid components.
- A function that rounds or formats takes the currency from its caller (tenant, account or row); no new default-currency shortcuts.
- **Currency-less calls are the main trap.** Today `formatCurrency(x)` with one argument appears on 352 lines in 58 files and `roundCurrency(x)` on 139 lines in 35 files. The compatibility layer gives them the default currency's three decimals, which is wrong for a SAR, AED or QAR company (FR-014) and passes `tsc` and the `toFixed` greps. Every such call on a money path must receive the currency in PR 3 (3b for server code, 3c for screens); the PR lists the ones left and why. `roundCurrency` is also used for non-money values (for example the effective tax percentage in `src/lib/utils/tax-template.ts` line 130); those move to a plain decimal-rounding helper, not to the money module.

**Gates**: the four gates; the five greps in quickstart section 3 print only allowlisted lines; `git diff --stat` on owned paths is empty.
**Interim state**: columns hold two decimals until PR 4. This is made safe by the `MONEY_STORAGE_SCALE` guard above, not by timing: a third-decimal write fails loudly before any mutation. Two-decimal values (SAR, AED, QAR, and KWD amounts with a zero third decimal) keep working. The owner confirmed this order and this guard on 2026-12-03 (decision 7).

### PR 4 — Schema migration to scale 3

**Owner decisions applied**: 4 (`numeric(14,3)` standard, `numeric(16,3)` for the 70 wide columns) and 5 (unit costs at scale 3; rates unchanged). **Migration**: `drizzle/0131_money_scale_3.sql` (tell the owner it is coming so no other session adds a migration in between, and again when it is ready; fetch, take the next free number, renumber on conflict).

1. `src/lib/db/schema.ts`: change precision and scale of the 247 columns exactly as [column-inventory.md](./column-inventory.md) says. The 76 "keep" columns are not touched.
2. Generate: `npm run db:generate` in a clean process with `DATABASE_URL_ADMIN` and `DATABASE_URL` unset (`drizzle.config.ts` line 10 prefers the admin variable, including one inherited from the shell). The newest snapshot is 0117, so expect statements that repeat migrations 0118–0129. Each statement not intended by this PR is deleted only after the PGlite catalog (journal applied from empty) shows the database already has that state; each deletion is listed with its proof in the PR. A statement the catalog does not satisfy is real drift: stop and tell the owner. Check the new snapshot's lineage, and after the final rebase run `db:generate` once more: it must report no changes. If generation needs interactive answers, stop and ask the owner; no hand-written journal entry as a silent substitute (research.md 3.2).
3. Hand-written part: drop `pos_closing_reconciliation.difference` before altering its base columns and add it back as a generated scale-3 column (research.md 3.3).
4. The final file contains only `ALTER TABLE ... ALTER COLUMN ... SET DATA TYPE numeric(p,3)` for the 247 columns plus the three statements for `difference`. No `UPDATE`, no policy, no index, no FORCE RLS.
5. Checked and found not affected (re-verify in review): no views; no CHECK constraint, index, trigger, SQL function or RLS policy refers to a money column; `drizzle/rls_comprehensive.sql` and `drizzle/triggers.sql` need no change.
6. Code that depends on the type: `MONEY_STORAGE_SCALE` becomes 3 in this PR, in the same commit as the migration; any remaining `AS numeric(…,2)` cast (must be zero after PR 3); the hand-written DDL in `src/lib/billing/__tests__/wallet-reservations.pglite.test.ts`; database read-back assertions that expect two-decimal strings, for example `payhere-checkout.pglite.test.ts` lines 301–302 (`'40.00'`, `'0.00'`) and `payhere-notify.pglite.test.ts` line 305 (`'30.00'`), which become three-decimal strings. PayHere wire and hash strings keep two decimals and keep their own separate assertions; `isExactPaidAmount` (`src/lib/payhere/amount.ts`) compares decimal strings through the module instead of `parseFloat`, and it compares them exactly rather than rounding to the currency's decimals: `'20.00'` and `'20.000'` are the same amount, `'19.999'` and `'20.000'` are not.
7. New test `src/lib/db/__tests__/money-columns.pglite.test.ts`: applies the journal to PGlite and asserts from `information_schema.columns` that (a) every column the inventory marks for change has scale 3 and the expected precision, (b) every numeric column with scale below 3 is on the non-money allowlist copied from the inventory, (c) `difference` exists, is generated, has scale 3 and computes `actual_amount - expected_amount`: the opening amount differs from the expected amount in both rows and every amount carries a third decimal, so one row with actual above expected gives a positive difference and one with actual below expected gives a negative one; a reversed expression or a two-decimal rounding then fails; (d) `pg_trigger` and `pg_proc` hold the same triggers and functions before and after 0131; (e) a KWD document with lines 0.005 and 0.005 now round-trips with total 0.010. This is the guard for FR-022.

**Gates**: the four gates (`validate:migrations` and `migrations-from-empty.pglite.test.ts` are the important ones here).
**Optional**: a trial on a throwaway Docker PostgreSQL (quickstart section 6) if the owner wants proof beyond PGlite.

### PR 5 — Money correctness tests

**Owner decision applied**: 3 (the expected values follow the decided rounding rules). **No migration.**

| Area | Test file (new) | Covers |
|---|---|---|
| Line totals, tax, discounts | `src/lib/money/__tests__/document-totals.test.ts`, `src/lib/utils/__tests__/tax-template.money.test.ts` | 0.005, 1.235, 10.999; exclusive and inclusive tax; several taxes; percentage and fixed discounts; allocation of a document discount; 0.011 gross with two 5 % inclusive taxes (net 0.010, tax 0.001 in total); a mixed inclusive/exclusive template; SAR 1.235 rejected; a wide amount 9999999999999.999 as a string; a sub-fils unit cost multiplied before rounding |
| Sales, split payments | `src/app/api/__tests__/money-sales.pglite.test.ts` | sale saved and read back; total = sum of lines; split payment; 0.001 outstanding; customer credit |
| Refunds and returns | `src/app/api/__tests__/money-returns.pglite.test.ts` | whole-line refund equals the stored line; repeated partial-quantity returns sum exactly to the stored line, ties included; signed rounding; stock and balance effects |
| Payroll and commissions | `src/lib/payroll/__tests__/compute-salary-slip.money.test.ts`, `src/app/api/__tests__/money-commissions.pglite.test.ts` | PRD worked example (25.000); a fixed commission; pro-rating by a non-terminating ratio (10 of 30 days); slip and run sums |
| Ledger and report sums | `src/app/api/__tests__/money-reports.pglite.test.ts` | debits = credits; shift expected vs counted; report totals = sum of rows |
| Vehicle tables | `src/app/api/__tests__/money-work-orders.pglite.test.ts` | work order with parts and labour at fils prices |
| Vehicle imports | `src/lib/dealership/__tests__/import-tax-calculator.money.test.ts` | a KWD tenant importing a USD vehicle: the four source amounts stay in `cif_currency`, the ten computed amounts are in LKR, none is formatted as KWD |
| JSONB money | `src/app/api/__tests__/money-jsonb.pglite.test.ts` | held-cart resume, estimate revision read-back, modifier prices, tax-breakdown aggregation into GL; readers accept numbers and strings |
| Two-decimal currencies | inside each file | the same scenarios for SAR: third stored decimal is 0 |

Written by a different model family from the PR 3 implementer (PIPELINE stage 5) and reviewed with `test-guard`. PGlite runs one connection, so these tests prove arithmetic and storage, not row-lock behaviour; say so in the PR.

**Gates**: the four gates. A failing test is a product finding: fix the code (stage 8), never the expectation.

## Gates (every code PR, run by the orchestrator)

```
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

Then stage 7 review (`gpt-6.2-sol` with `clean-code-guard`, `test-guard`, `docs-guard`, `waleed-security-reviewer`), stage 7b debate (`debate-review`, gemini carbon), stage 8 fixes, gates again. "Green" only when all four pass. Report after each PR: what changed, gate results, what is not done or not verified.

## Coordination

- **Migrations**: one writer at a time. Before 0130 and before 0131: `git fetch pospay main`, take the next free number, tell the owner the migration PR is coming, and tell him again when it is ready to merge. If another migration lands first: rebase, renumber the file, the journal entry and the snapshot.
- **Owned files, never edited here**: `src/components/ui/**`, `src/app/globals.css`, `src/app/(landing)/**`, layout and shell files (`src/app/layout.tsx`, `src/app/c/[slug]/layout.tsx`, `src/components/layout/**`; confirm the exact list with the owner), `docs/pospay/DESIGN_SYSTEM.md` (named in the brief; it does not exist on this branch yet). A money change that needs one of them stops and goes to the owner. Known need: `src/app/c/[slug]/layout.tsx` line 140 (fallback currency `'LKR'` → `DEFAULT_CURRENCY_CODE`). `editable-items-grid.tsx` is unused and deleted by the design session.
- **Rebase** on `pospay/main` before each PR and after each merge of the UI sessions.
- **Git**: push only to `pospay`; stage by explicit path; scan each diff for secrets; never commit `.env*` or `graphify-out/`; no bare `git stash`. Code PRs wait for the owner's explicit yes.

## Database safety

- Tests run on PGlite only. Nothing in this plan needs a server database.
- Never run `db:migrate`, `db:push`, `db:seed*`, `drizzle-kit migrate/push`, `npm run dev` or `npm start` against a database that is not a local throwaway. `npm run db:generate` only writes files; run it with no `.env` pointing at a real database.
- A real-PostgreSQL trial uses a new container (`pospay-money-pg`, 127.0.0.1:55431) and a new `.env` in this worktree. Never `pospay-uisdk-pg` (55430). Never copy the main checkout's `.env`. Never print secrets.
- No new FORCE RLS, no squash, no edit to migrations 0000–0129.

## Exclusions the owner should acknowledge

"No `'LKR'` or `'Asia/Colombo'` default left in code" holds for defaults and fallbacks outside platform billing. By the owner's decisions of 2026-12-03 (1.1, 1.2, 6) these mentions remain:

| What | Where | Why |
|---|---|---|
| Applied migrations and snapshots | `drizzle/` (10 files), `0032` for Colombo | Never edited |
| PayHere | `src/lib/payhere/**`, `src/app/api/payhere/**` and their tests (7 files) | Provider charges in LKR; replaced in the billing rework (D6) |
| Platform billing currency | 15 files: subscription, wallet, payments and pricing pages and routes, `src/hooks/use-currency-display.ts` (appendix A) | Plan prices are stored and charged in LKR today; changing the label without changing prices and the provider would misstate amounts. Owner decision 1.1 (2026-12-03): stays LKR until D6 |
| Platform billing currency in the schema | `src/lib/db/schema.ts` (4 defaults: `pricing_tiers`, `payment_deposits`, `credit_transactions`, `payhere_transactions`) | The four billing tables keep their LKR default by owner decision 1.1; migration 0130 aligns `credit_transactions` with the schema |
| Platform billing currency constant | `src/lib/money/currencies.ts` (`PLATFORM_BILLING_CURRENCY`) and the tests that assert it: `src/lib/money/__tests__/currencies.test.ts`, `src/lib/db/__tests__/column-defaults.pglite.test.ts`, `src/app/api/__tests__/currency-defaults.pglite.test.ts` | One fixed billing currency behind one constant (owner decision 1.4) until the billing rework (D6) |
| Exchange rates | `src/lib/utils/currency.ts` (`FALLBACK_RATES` and the rate comments) | Rate base and fallback table; out of scope in PR 2, replaced with the billing rework |
| Registration legal text | `src/app/(auth)/register/_components/LegalModal.tsx` (2 mentions) | States the platform's own prices and liability cap, which are still LKR (owner decision 1.1) |
| Dealership import tax | `src/lib/dealership/**`, `src/app/c/[slug]/dealership/imports/**` (5 files), column `cif_value_lkr` | Sri Lankan tax model; needs its own decision |
| Landing pages | `src/app/(landing)/**` (3 files, 17 mentions) | Owned by another session |
| Company layout | `src/app/c/[slug]/layout.tsx` (1 mention) | Layout file; changed by the UI session (owner decision 6) |
| Country lookup | `src/lib/utils/countries.ts` rows for Sri Lanka and the `'Asia/Colombo': 'LK'` map entry | Data, not a default |
| Time-zone picker options | `StepBusinessProfile.tsx` line 95, `PreferencesTab.tsx` line 16 | A choice among world time zones, not a default |

## Risks

| Risk | Effect | Mitigation |
|---|---|---|
| Stale snapshots (0117 vs 0129) | Generated migration repeats applied DDL or prompts | Review and trim; hand-write if needed; prove with the from-empty test |
| Generated column `difference` | 0131 fails on PostgreSQL | Drop and re-create; covered by the from-empty test |
| Missed call site (types cannot see strings) | An amount silently shown or rounded at two decimals | Greps with a reviewed allowlist; PR 5 scenarios; catalog test |
| Currency-less `formatCurrency(x)` / `roundCurrency(x)` (352 and 139 lines) | A two-decimal-currency company sees or stores three decimals | Fifth grep gate in PR 3; SAR scenarios in PR 5 |
| `editable-items-grid.tsx` (owned) hard-codes `step="0.01"` and currency-less formatting | None in practice: the component has no importers | Deleted as unused by the design session (P2.4a); the live `editable-grid.tsx` takes precision and step from its callers |
| PR 3 before PR 4 | Third-decimal writes into scale-2 columns would be rounded differently per row | `MONEY_STORAGE_SCALE` guard: such writes fail before any mutation until PR 4; tested in PR 3 and PR 4 |
| Wallet labelled by a changeable account preference | A KWD-preference account sees LKR balances and reservations as KWD | Owner decision 1.4: one fixed billing-currency constant in PR 2; tested there |
| Vehicle import amounts are in `cif_currency` and LKR | Shown or summed as tenant currency | Inventory classes corrected; test in PR 5; model change is a separate task |
| Money coerced to JS numbers at the request boundary | Precision loss before the module sees the value | Decimal text end to end; numbers limited to 15 significant digits |
| Platform billing is priced and charged in LKR | Relabelling to KWD would misstate plan prices | Owner decision 1.1: billing stays LKR until D6; four billing-table defaults stay `'LKR'` |
| `bigint` leaks into JSON or React state | Runtime error on serialise | Contract returns strings; `bigint` stays inside the module |
| `ES2017` compile target | BigInt literals fail `tsc` | `BigInt(...)` calls only; examples in the contract compile under the present target |
| Optional real-PostgreSQL trial reads the wrong variable | A migration could run against a database named by an inherited `DATABASE_URL_ADMIN` | Clean process, effective URL resolved with Drizzle's precedence, abort unless host, port and database match the throwaway (quickstart 6) |
| Parallel migration from another session | Duplicate number | One-writer rule; `validate:migrations` fails on duplicates |
| Size of PR 3 | Review quality | Three slices; optional split with the owner's yes |
| Static drift scan only | A database-only money column could be missed | PR 4 catalog test reads the real catalog in PGlite |

## Complexity Tracking

| Item | Why needed | Simpler alternative rejected because |
|---|---|---|
| Compatibility layer in `src/lib/utils/currency.ts` | 109 importing files must keep compiling while call sites are migrated | Renaming every import at once makes PR 3 unreviewable |
| Two money widths, (14,3) and (16,3) (owner decision 4) | No column may lose whole-number digits | Uniform (14,3) would narrow 70 columns |
| Hand-edited generated migration | Stale snapshots and a generated column the tool does not know | Trusting the tool's output would re-run applied DDL and fail on `difference` |

## Appendix A — files under `src` that mention LKR (78; count per file)

Grouped by reading the LKR lines, not only by path.

**PR 2: defaults and fallbacks (45)**

- `src/app/(auth)/register/_components/LegalModal.tsx` (2)
- `src/app/(dashboard)/dashboard/page.tsx` (1)
- `src/app/(dashboard)/insurance-companies/page.tsx` (1)
- `src/app/(dashboard)/insurance-estimates/[id]/page.tsx` (5)
- `src/app/(dashboard)/insurance-estimates/page.tsx` (2)
- `src/app/(dashboard)/work-orders/[id]/page.tsx` (9)
- `src/app/account/companies/new/page.tsx` (4)
- `src/app/account/settings/_components/PreferencesTab.tsx` (1)
- `src/app/account/settings/page.tsx` (3)
- `src/app/api/accounting/accounts/route.ts` (1)
- `src/app/api/accounting/payment-requests/route.ts` (1)
- `src/app/api/c/[slug]/setup/ai-suggest/route.ts` (3)
- `src/app/api/geoip/route.ts` (4)
- `src/app/api/search/route.ts` (1)
- `src/app/c/[slug]/accounting/payment-requests/page.tsx` (1)
- `src/app/c/[slug]/insurance-companies/page.tsx` (1)
- `src/app/c/[slug]/insurance-estimates/page.tsx` (2)
- `src/app/c/[slug]/pos/page.tsx` (1)
- `src/app/c/[slug]/settings/commissions/page.tsx` (4)
- `src/app/c/[slug]/setup/_components/hooks/useSetupWizard.ts` (1)
- `src/app/c/[slug]/setup/_components/SetupWizard.tsx` (5)
- `src/app/c/[slug]/setup/_components/StepBusinessProfile.tsx` (1)
- `src/components/estimates/RevisionComparisonModal.tsx` (1)
- `src/components/modals/InsuranceCompanyFormModal.tsx` (1)
- `src/components/modals/SupplierFormModal.tsx` (1)
- `src/components/pos/POSPaymentModal.tsx` (1)
- `src/components/print/templates/EstimateTemplate.tsx` (1)
- `src/components/print/templates/PurchaseInvoiceTemplate.tsx` (1)
- `src/components/print/templates/PurchaseOrderTemplate.tsx` (1)
- `src/components/print/templates/ReceiptTemplate.tsx` (1)
- `src/components/print/templates/SalesOrderTemplate.tsx` (1)
- `src/components/print/templates/WorkOrderTemplate.tsx` (1)
- `src/lib/ai/anomaly-detector.ts` (4)
- `src/lib/ai/prompts.ts` (5)
- `src/lib/ai/smart-warnings.ts` (1)
- `src/lib/auth/account-auth.ts` (1)
- `src/lib/db/schema.ts` (8)
- `src/lib/notifications/templates/preview.ts` (3)
- `src/lib/notifications/templates/renderer.ts` (1)
- `src/lib/notifications/templates/variables.ts` (9)
- `src/lib/setup/create-seed-data.ts` (2)
- `src/lib/setup/transaction-safety.ts` (1)
- `src/lib/utils/countries.ts` (4)
- `src/lib/utils/currency.ts` (6)
- `src/lib/utils/pos-calculations.ts` (1)

**PR 2, updated tests that assert the default (2)**

- `src/app/api/__tests__/payment-deposit-bounds.pglite.test.ts` (2)
- `src/lib/setup/__tests__/create-seed-data.pglite.test.ts` (2)

**Platform billing: LKR is the hard-coded billing currency, not a fallback (15). Owner decision 1.1: they stay in LKR until the billing rework (D6); PR 2 touches them only to use the single billing-currency constant (decision 1.4).** Examples: `formatCurrencyWithSymbol(..., 'LKR')` in the subscription pages, "all prices in LKR" in the pricing admin page, `convertCurrencyAmount(priceMonthly, 'LKR', targetCurrency)` in `src/app/api/pricing/route.ts`, `convertFromLKR` in `src/hooks/use-currency-display.ts` (imported by two landing pages).

- `src/app/account/payments/page.tsx` (4)
- `src/app/account/subscription/[tenantId]/page.tsx` (6)
- `src/app/account/wallet/page.tsx` (2)
- `src/app/api/account/billing/route.ts` (3)
- `src/app/api/account/payments/route.ts` (1)
- `src/app/api/account/pending-companies/[id]/route.ts` (1)
- `src/app/api/account/pricing-tiers/route.ts` (1)
- `src/app/api/account/wallet/route.ts` (1)
- `src/app/api/pricing/route.ts` (6)
- `src/app/api/sys-control/pricing-tiers/route.ts` (1)
- `src/app/sys-control/(protected)/pricing/page.tsx` (7)
- `src/app/sys-control/(protected)/subscriptions/page.tsx` (2)
- `src/components/account/AccountSidebar.tsx` (2)
- `src/hooks/use-currency-display.ts` (25)
- `src/lib/validation/schemas/sys-control.ts` (1)

**Layout file, changed by the UI session, owner decision 6 (1)**

- `src/app/c/[slug]/layout.tsx` (1)

**Owned landing pages, never edited here (3)**

- `src/app/(landing)/HomeClient.tsx` (7)
- `src/app/(landing)/pricing/PricingClient.tsx` (8)
- `src/app/(landing)/terms/page.tsx` (2)

**PayHere (7)**

- `src/app/api/__tests__/payhere-checkout.pglite.test.ts` (1)
- `src/app/api/__tests__/payhere-notify.pglite.test.ts` (28)
- `src/app/api/payhere/checkout/route.ts` (3)
- `src/lib/payhere/__tests__/amount.test.ts` (5)
- `src/lib/payhere/__tests__/hash.test.ts` (1)
- `src/lib/payhere/hash.ts` (1)
- `src/lib/payhere/index.ts` (1)

**Dealership import tax (5)**

- `src/app/c/[slug]/dealership/imports/[id]/page.tsx` (7)
- `src/app/c/[slug]/dealership/imports/new/page.tsx` (7)
- `src/app/c/[slug]/dealership/imports/page.tsx` (1)
- `src/lib/dealership/import-tax-calculator.ts` (19)
- `src/lib/dealership/tax-rates.ts` (1)

## Appendix B — files with `toFixed(2)` (87; lines per file)

- `src/app/(dashboard)/dashboard/page.tsx` (2)
- `src/app/(dashboard)/insurance-estimates/[id]/page.tsx` (13)
- `src/app/(dashboard)/items/page.tsx` (2)
- `src/app/(dashboard)/layaways/[id]/page.tsx` (17)
- `src/app/(dashboard)/layaways/page.tsx` (3)
- `src/app/(dashboard)/pos/page.tsx` (31)
- `src/app/(dashboard)/sales/[id]/page.tsx` (4)
- `src/app/(dashboard)/sales/page.tsx` (22)
- `src/app/(dashboard)/service-types/page.tsx` (6)
- `src/app/(dashboard)/work-orders/[id]/page.tsx` (14)
- `src/app/(dashboard)/work-orders/page.tsx` (1)
- `src/app/account/usage/[tenantId]/page.tsx` (1)
- `src/app/api/account/subscriptions/[tenantId]/upgrade/route.ts` (2)
- `src/app/api/accounting/accounts/[id]/route.ts` (1)
- `src/app/api/dealers/[id]/balance/route.ts` (3)
- `src/app/api/dealers/[id]/statement/route.ts` (3)
- `src/app/api/insurance-estimates/[id]/convert/route.ts` (4)
- `src/app/api/items/bulk-price-update/preview/route.ts` (4)
- `src/app/api/items/bulk-price-update/route.ts` (2)
- `src/app/api/layaways/[id]/complete/route.ts` (1)
- `src/app/api/layaways/[id]/forfeit/route.ts` (5)
- `src/app/api/layaways/[id]/payments/route.ts` (3)
- `src/app/api/layaways/route.ts` (1)
- `src/app/api/payhere/checkout/route.ts` (2)
- `src/app/api/payhere/notify/route.ts` (2)
- `src/app/api/purchase-requisitions/[id]/convert-to-po/route.ts` (3)
- `src/app/api/purchase-requisitions/[id]/items/route.ts` (4)
- `src/app/api/purchase-requisitions/route.ts` (3)
- `src/app/api/purchases/[id]/payments/route.ts` (1)
- `src/app/api/recipes/[id]/route.ts` (1)
- `src/app/api/recipes/route.ts` (1)
- `src/app/api/sales/[id]/route.ts` (3)
- `src/app/api/sales/route.ts` (3)
- `src/app/api/stock-takes/[id]/items/route.ts` (1)
- `src/app/api/stock-transfers/[id]/route.ts` (1)
- `src/app/api/supplier-quotations/[id]/items/route.ts` (3)
- `src/app/api/supplier-quotations/compare/route.ts` (1)
- `src/app/api/supplier-quotations/route.ts` (6)
- `src/app/api/suppliers/[id]/performance/route.ts` (1)
- `src/app/api/work-orders/[id]/invoice/route.ts` (1)
- `src/app/api/work-orders/[id]/route.ts` (3)
- `src/app/c/[slug]/accounting/budgets/[id]/page.tsx` (2)
- `src/app/c/[slug]/accounting/budgets/new/page.tsx` (2)
- `src/app/c/[slug]/accounting/dunning-types/page.tsx` (1)
- `src/app/c/[slug]/accounting/general-ledger/page.tsx` (2)
- `src/app/c/[slug]/accounting/payment-reconciliation/page.tsx` (1)
- `src/app/c/[slug]/barcode/print/page.tsx` (1)
- `src/app/c/[slug]/hr/employee-advances/new/page.tsx` (1)
- `src/app/c/[slug]/insurance-estimates/[id]/page.tsx` (13)
- `src/app/c/[slug]/items/page.tsx` (2)
- `src/app/c/[slug]/layaways/[id]/page.tsx` (17)
- `src/app/c/[slug]/layaways/page.tsx` (3)
- `src/app/c/[slug]/pos/page.tsx` (11)
- `src/app/c/[slug]/restaurant/deliveries/page.tsx` (1)
- `src/app/c/[slug]/restaurant/modifiers/[groupId]/page.tsx` (1)
- `src/app/c/[slug]/restaurant/modifiers/page.tsx` (1)
- `src/app/c/[slug]/restaurant/orders/page.tsx` (1)
- `src/app/c/[slug]/restaurant/recipes/[id]/page.tsx` (1)
- `src/app/c/[slug]/restaurant/waitstaff/page.tsx` (6)
- `src/app/c/[slug]/restaurant/waste-log/page.tsx` (1)
- `src/app/c/[slug]/sales/page.tsx` (22)
- `src/app/c/[slug]/service-types/page.tsx` (6)
- `src/app/c/[slug]/settings/labor-guides/page.tsx` (1)
- `src/app/c/[slug]/work-orders/[id]/page.tsx` (3)
- `src/app/c/[slug]/work-orders/page.tsx` (1)
- `src/app/sys-control/(protected)/pricing/page.tsx` (2)
- `src/app/sys-control/(protected)/subscriptions/page.tsx` (2)
- `src/components/labels/LabelElement.tsx` (2)
- `src/components/labels/PrintLabelsModal.tsx` (1)
- `src/components/modals/CreateLayawayModal.tsx` (11)
- `src/components/modals/ItemFormModal.tsx` (3)
- `src/components/modals/PaymentModal.tsx` (3)
- `src/components/pos/CartPanel.tsx` (8)
- `src/components/pos/DiscountModal.tsx` (2)
- `src/components/pos/HeldSalesModal.tsx` (1)
- `src/components/pos/ModifierPickerModal.tsx` (2)
- `src/components/pos/POSPaymentModal.tsx` (15)
- `src/components/pos/ReturnLookupModal.tsx` (1)
- `src/components/pos/SaleSuccessModal.tsx` (1)
- `src/components/pos/WeightInputModal.tsx` (3)
- `src/components/restaurant/OrderDetailDrawer.tsx` (7)
- `src/lib/ai/calculation-auditor.ts` (2)
- `src/lib/billing/proration.ts` (4)
- `src/lib/labels/label-renderer.ts` (5)
- `src/lib/payhere/hash.ts` (1)
- `src/lib/payhere/index.ts` (1)
- `src/lib/reports/export.ts` (1)

## Appendix C — files with `Math.round(x * 100) / 100` (80; lines per file)

- `src/app/(dashboard)/insurance-estimates/[id]/page.tsx` (2)
- `src/app/(dashboard)/pos/page.tsx` (1)
- `src/app/(dashboard)/purchase-orders/[id]/page.tsx` (1)
- `src/app/(dashboard)/purchases/[id]/page.tsx` (1)
- `src/app/(dashboard)/sales/[id]/page.tsx` (1)
- `src/app/account/companies/new/page.tsx` (1)
- `src/app/account/payments/page.tsx` (3)
- `src/app/account/plans/page.tsx` (1)
- `src/app/api/account/subscriptions/[tenantId]/upgrade/route.ts` (1)
- `src/app/api/accounting/accounts/route.ts` (1)
- `src/app/api/accounting/dunnings/route.ts` (3)
- `src/app/api/accounting/journal-entries/[id]/route.ts` (1)
- `src/app/api/accounting/journal-entries/route.ts` (1)
- `src/app/api/accounting/opening-balances/route.ts` (2)
- `src/app/api/accounting/payment-entries/[id]/route.ts` (1)
- `src/app/api/accounting/payment-entries/outstanding-invoices/route.ts` (5)
- `src/app/api/accounting/payment-entries/route.ts` (2)
- `src/app/api/accounting/payment-reconciliation/allocate/route.ts` (1)
- `src/app/api/accounting/payment-reconciliation/reconcile/route.ts` (7)
- `src/app/api/accounting/payment-reconciliation/route.ts` (6)
- `src/app/api/accounting/period-closing/[id]/submit/route.ts` (3)
- `src/app/api/accounting/recurring-entries/[id]/route.ts` (1)
- `src/app/api/accounting/recurring-entries/route.ts` (1)
- `src/app/api/accounting/reports/accounts-payable/route.ts` (23)
- `src/app/api/accounting/reports/accounts-receivable/route.ts` (23)
- `src/app/api/accounting/reports/cash-flow/route.ts` (6)
- `src/app/api/accounting/reports/trial-balance/route.ts` (6)
- `src/app/api/employee-advances/[id]/approve/route.ts` (1)
- `src/app/api/employee-advances/[id]/route.ts` (1)
- `src/app/api/employee-advances/route.ts` (1)
- `src/app/api/insurance-estimates/[id]/revise/route.ts` (1)
- `src/app/api/items/[id]/reservations/route.ts` (1)
- `src/app/api/items/barcode-lookup/route.ts` (1)
- `src/app/api/my/advances/route.ts` (1)
- `src/app/api/payhere/checkout/route.ts` (2)
- `src/app/api/payroll-runs/route.ts` (5)
- `src/app/api/pos-daily-summary/route.ts` (1)
- `src/app/api/pos-opening-entries/[id]/close/route.ts` (7)
- `src/app/api/purchase-orders/route.ts` (4)
- `src/app/api/purchases/[id]/items/[itemId]/route.ts` (6)
- `src/app/api/purchases/[id]/items/route.ts` (6)
- `src/app/api/purchases/[id]/payments/route.ts` (7)
- `src/app/api/purchases/[id]/return/route.ts` (1)
- `src/app/api/purchases/[id]/route.ts` (10)
- `src/app/api/purchases/route.ts` (4)
- `src/app/api/reports/day-book/route.ts` (6)
- `src/app/api/reports/expense-report/route.ts` (2)
- `src/app/api/reports/food-cost-analysis/route.ts` (8)
- `src/app/api/reports/general-ledger/route.ts` (7)
- `src/app/api/reports/job-card-profitability/route.ts` (9)
- `src/app/api/reports/parts-usage/route.ts` (2)
- `src/app/api/reports/peak-hours/route.ts` (4)
- `src/app/api/reports/waste-analysis/route.ts` (2)
- `src/app/api/sales-orders/[id]/route.ts` (5)
- `src/app/api/sales-orders/route.ts` (6)
- `src/app/api/stock-takes/[id]/items/route.ts` (1)
- `src/app/api/suppliers/[id]/performance/route.ts` (1)
- `src/app/api/waste-log/route.ts` (1)
- `src/app/c/[slug]/accounting/journal-entries/new/page.tsx` (1)
- `src/app/c/[slug]/accounting/payment-entries/new/page.tsx` (2)
- `src/app/c/[slug]/accounting/payment-reconciliation/page.tsx` (1)
- `src/app/c/[slug]/accounting/recurring-entries/[id]/page.tsx` (1)
- `src/app/c/[slug]/accounting/recurring-entries/new/page.tsx` (1)
- `src/app/c/[slug]/accounting/reports/balance-sheet/page.tsx` (1)
- `src/app/c/[slug]/accounting/reports/expense-report/page.tsx` (1)
- `src/app/c/[slug]/insurance-estimates/[id]/page.tsx` (2)
- `src/app/c/[slug]/stock/departments/page.tsx` (1)
- `src/hooks/use-currency-display.ts` (1)
- `src/lib/accounting/gl.ts` (3)
- `src/lib/accounting/payment-entry.ts` (4)
- `src/lib/accounting/reports.ts` (13)
- `src/lib/billing/proration.ts` (3)
- `src/lib/billing/volume-discount.ts` (2)
- `src/lib/dealership/import-tax-calculator.ts` (9)
- `src/lib/payroll/compute-salary-slip.ts` (5)
- `src/lib/payroll/formula-engine.ts` (1)
- `src/lib/reports/business-specific.ts` (13)
- `src/lib/reports/inventory.ts` (25)
- `src/lib/reports/sales.ts` (24)
- `src/lib/utils/currency.ts` (1)
