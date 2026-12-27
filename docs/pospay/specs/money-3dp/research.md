# Research: money-3dp
> Scoped source for [MONEY](../../../modules/money/README.md). Preserve clauses and exceptions. Dates, old status, draft numbers and suggested commands are local to this record. See [current evidence](../../../management/PROJECT-STATUS.json).
Phase 0 of the plan. Measured on branch `feat/money-3dp` at commit `40c84c0` (= `pospay/main`), 2026-12-03.
Nothing was run against a database and no migration was executed; database findings come from reading
`src/lib/db/schema.ts` and the SQL in `drizzle/`.

## 1. Measurements

### Schema

| Fact | Value |
|---|---|
| Tables in `schema.ts` | 210 |
| Numeric columns | 323 (322 `decimal`, 1 `real`) in 112 tables |
| Scale-2 columns in the four "money" buckets | 244: 163 × (12,2), 48 × (15,2), 22 × (14,2), 11 × (10,2) |
| Other types | 31 × (12,3), 23 × (5,2), 12 × (6,2), 3 × (10,4), 2 × (12,4), 2 × (8,2), 2 × (5,1), 1 each of (12,6), (10,3), (7,2), `real` |
| Columns to alter (recommended) | 247 in 97 tables; 62 of them in vehicle, work-order and insurance tables |
| Columns kept | 76 |
| Database-only money column | `pos_closing_reconciliation.difference`, generated, (15,2) (`drizzle/0024_pos_profiles_enhanced.sql` line 202) |

Full list: [column-inventory.md](./column-inventory.md).

### Sri Lankan defaults

| Fact | Value |
|---|---|
| `'LKR'` (quoted) | 144 occurrences in 58 files under `src`; 20 in 10 files under `drizzle` (5 applied migrations, 5 snapshots); 0 in `scripts` |
| `LKR` (any form) | 281 occurrences in 78 files under `src`; 28 in 10 under `drizzle`; 3 in 1 e2e file (`e2e/tests/workflows/08-advanced.spec.ts`) |
| `'LKR'` column defaults in `schema.ts` | 8 (lines 205, 259, 284, 463, 518, 4580, 4660, 5243) |
| `'USD'` column defaults in `schema.ts` | 2 (`vehicle_imports.cif_currency` line 1379, `exchange_rate_cache.base_currency` line 4624) |
| `DEFAULT_CURRENCY` in `src/lib/config/index.ts` | `USD` / `$` / `en-US` (not LKR) |
| `'Asia/Colombo'` | 9 lines in 7 files: `schema.ts` ×2 (lines 208, 287), `drizzle/0032_stock_reservation_refunds_timezone.sql` (applied), `src/app/api/appointments/route.ts` line 221, `src/app/api/appointments/[id]/route.ts` line 259, `src/app/c/[slug]/setup/_components/StepBusinessProfile.tsx` lines 95 and 295, `src/app/account/settings/_components/PreferencesTab.tsx` line 16, `src/lib/utils/countries.ts` line 182 |
| Related defaults found, not in the brief | `country` default `'LK'` (`schema.ts` lines 204, 283); `+94` in 26 files; an `Rs` symbol literal in 8 files; `'USD'` quoted in 17 files under `src` |
| LKR in files owned by other sessions | `src/app/(landing)/HomeClient.tsx` (7), `src/app/(landing)/pricing/PricingClient.tsx` (8), `src/app/(landing)/terms/page.tsx` (2) |
| PayHere | 30 files under `src` mention it; `PRD_GAP_ANALYSIS.md` §1 records it as "Sri Lankan and not a GCC provider" |
| Platform billing currency | LKR is hard-coded as the billing currency (not only as a fallback) in 15 files: subscription, wallet, payments and pricing pages and routes and `src/hooks/use-currency-display.ts` (`convertFromLKR`); see plan.md appendix A |
| Currency-less helper calls | `formatCurrency(x)` with one argument: 352 lines in 58 files; `roundCurrency(x)`: 139 lines in 35 files |

### Hard-coded two decimals

| Pattern | Count under `src` |
|---|---|
| `toFixed(2)` | 371 occurrences on 364 lines in 87 files: `src/app/(dashboard)` 115 lines / 11 files, `src/app/c` 101 / 24, `src/app/api` 69 / 29, `src/components` 60 / 14, `src/lib` 14 / 6, `src/app/account` and `src/app/sys-control` 5 / 3; none in `src/components/ui` or `src/app/(landing)` |
| Other `toFixed` | (0) × 109, (1) × 70, (3) × 6: mostly quantities and percentages; review, do not bulk-change |
| `Math.round(x * 100) / 100` | 334 lines in 80 files |
| `minimumFractionDigits: 2` / `maximumFractionDigits: 2` | 153 lines in 79 files |
| `parseFloat(` | 1,409 lines in 254 files (money, quantities and others mixed) |
| SQL `CAST(... AS numeric(12,2))` / `(15,2)` | 36 lines in 5 files: `src/lib/accounting/payment-entry.ts` (10), `src/lib/accounting/gl.ts` (1), `src/app/api/accounting/payment-reconciliation/reconcile/route.ts` (8), `.../unreconcile/route.ts` (8), `src/app/api/accounting/payment-entries/[id]/cancel/route.ts` (9) |
| SQL `ROUND(..., 2)` | 21 lines in 7 files under `src/lib/audit/` |
| `0.01` tolerances | 11 files (`src/lib/audit/*`, `src/lib/utils/pos-calculations.ts`) |
| Hand-written scale-2 DDL in tests | `src/lib/billing/__tests__/wallet-reservations.pglite.test.ts` |
| `toCents` (× 100) | `src/lib/billing/wallet-reservations.ts` line 20 |

These patterns matter because Drizzle returns numeric columns as strings: the type checker sees none of
them, so `tsc` cannot find a missed call site. Only greps and tests can.

### Money helpers today

| File | Lines | Contents |
|---|---|---|
| `src/lib/utils/currency.ts` | 588 | `commonCurrencies` (15 currencies, only AED is Gulf), `FALLBACK_RATES`, exchange-rate fetchers, `getCurrencySymbol`, `formatCurrencyWithSymbol`, `formatCurrencyLocale`, `getCurrencyConfig`, `formatCurrencyAuto`, `createCurrencyFormatter`, `roundCurrency(value, precision = 2)`, `parseCurrency`, `formatCurrency`, `addCurrency`, `subtractCurrency`, `multiplyCurrency`, `calculateItemTotal`, `compareCurrency`, `currencyEquals`, `currencyGte`, `currencyLte`, `toDecimalString(value, scale = 2)`. All float based. |
| `src/lib/config/index.ts` | 52 | `DEFAULT_CURRENCY` (USD), `formatCurrencyConfig` (deprecated), `formatCurrencyShort`, `getCurrencyCode` |
| `src/lib/utils/pos-calculations.ts` | 197 | shift maths on JS numbers; private `formatPOSCurrency(amount, currency = 'LKR')`; tolerance `0.01` |
| `src/lib/utils/validation.ts` | 124 | `formatCurrencySimple` (2 decimals) |
| `src/hooks/useCurrency.ts` | | `fCurrency(amount, decimals?)` from the company context; the main client formatter |
| `src/hooks/use-currency-display.ts` | | landing/account price display, `convertFromLKR`, 25 LKR mentions |
| `src/lib/utils/tax-template.ts`, `tax-recalculate.ts`, `tax.ts` | | tax maths; rounds each tax component per line with `roundCurrency` (2 decimals), then re-rounds totals |
| `src/lib/payhere/amount.ts` | | `currencyDecimals(currency)` already returns 3 for KWD/BHD/OMR, else 2 |
| `src/lib/billing/proration.ts`, `pricing.ts`, `volume-discount.ts`, `src/lib/payroll/compute-salary-slip.ts` | | billing and payroll maths on floats |

Call-site counts (each with its query): `formatCurrency` is mentioned in 105 files, 661 hits (`rg "\bformatCurrency\b" src`); 54 files import it by name from `@/lib/utils/currency`, multi-line imports included (`rg -U "import\s*\{[^}]*\bformatCurrency\b[^}]*\}\s*from\s*['\"]@/lib/utils/currency"`); 109 files import anything from that module. `formatCurrencyWithSymbol` 103 hits / 22 files; `roundCurrency(` 212 lines / 35 files.
Owned UI files and money (read in debate round 1): `src/components/ui/editable-items-grid.tsx` is the only one that formats money (`step="0.01"` at lines 297 and 312; `formatCurrency(...)` with no currency at lines 321, 359, 369, 379). `editable-grid.tsx` uses `step={column.step || 'any'}` and `document-viewer.tsx` formats file sizes only. Earlier text naming all three as money formatters was wrong. The grid cannot be made correct without an edit by its owner (plan.md, "Coordination"). Update 2026-12-03: `editable-items-grid.tsx` has no importers (only the `src/components/ui/index.ts` barrel re-exports it) and the design session deletes it as unused in P2.4a, so PR 3 does not wait on it.

### Migrations and database objects

| Fact | Value |
|---|---|
| Last migration | `0129_admin_rate_limit_bucket_key.sql`; journal has 130 entries (idx 0–129); 130 numbered SQL files plus `rls_comprehensive.sql` and `triggers.sql` |
| Next free numbers | 0130, 0131 (re-check after `git fetch pospay main` before writing) |
| Snapshots in `drizzle/meta` | 21, the newest is `0117_snapshot.json`. Migrations 0118–0129 have journal entries but no snapshot. |
| Views / materialized views | none (no `CREATE VIEW` in `drizzle`, no `pgView` in `src/lib/db`) |
| Generated columns | one: `pos_closing_reconciliation.difference` (see above). It depends on two columns that must change type. |
| CHECK constraints on money | none. The only CHECK constraints are in 0026 (files), 0109 (roles) and 0128 (billing cycle). |
| Indexes on money columns | none found |
| Triggers | 60 textual `CREATE TRIGGER` matches in `drizzle/*.sql` (`rg -o "CREATE TRIGGER"`; 63 case-insensitively, the extra three are comment lines; one match in 0096 is dynamic SQL inside `format(...)` that creates one trigger per table). This is a text count, not the number of installed triggers; PR 4 reads `pg_trigger` in PGlite. `notify_table_change()` sends only table, action, tenant id and row id; the usage and storage triggers (0020, 0040, 0041, 0076, 0096–0098) count rows and bytes; `update_setup_progress_updated_at` sets a timestamp. |
| SQL functions | 12 distinct functions in 27 definitions: `calculate_tenant_storage_bytes`, `create_tenant_usage_on_insert`, `get_tenant_usage_summary`, `notify_table_change`, `recalculate_tenant_usage`, `track_storage_bytes`, `update_all_tenant_storage`, `update_file_storage_bytes`, `update_setup_progress_updated_at`, `update_tenant_storage`, `update_tenant_usage_accounting` (no-op), `update_tenant_usage_count`. A text scan of all 27 bodies found no money column name; the only numeric operations are byte sums in the storage functions. Static scan only; PR 4 re-checks. |
| RLS policies | all compare `tenant_id` (or account/admin settings); none references a money column. A column type change does not drop or alter a policy. |
| Money in JSONB | 15 `tax_breakdown` columns, `held_sales.cart_items`, `billing_invoices.line_items`, `vehicle_imports.additional_costs_breakdown` and three document snapshots |

### Test and tooling facts

- Jest 30 with `ts-jest`, default environment jsdom; 70 test files, 38 of them `*.pglite.test.ts`. `@electric-sql/pglite` 0.5.16 is a dev dependency.
- `src/__tests__/migrations-from-empty.pglite.test.ts` applies every journaled migration to an empty PGlite and expects zero failures. It is the proof that a new migration applies, and it will catch the generated-column error.
- No decimal or big-number library is installed (`package.json` has none of decimal.js, big.js, bignumber.js, dinero.js, currency.js).
- `drizzle.config.ts` loads `dotenv` and reads `DATABASE_URL_ADMIN` / `DATABASE_URL`; the worktree has only `.env.example`. `drizzle-kit generate` compares `schema.ts` with the newest snapshot and should not connect to a database, but this was **not verified** here (nothing was run).

## 2. Owner-reserved decisions (brief §8)

**All five decisions, and the sub-questions added in debate round 1, were answered by the owner on 2026-12-03. He chose the recommended option in every case.** The "Recommended" text under each heading is therefore the decision; the alternatives are kept for history.

| # | Decision (owner, 2026-12-03) |
|---|---|
| 1 | Six GCC currencies, KWD default (KWD, BHD, OMR three decimals; SAR, AED, QAR two) |
| 1.1 | Platform billing stays LKR until the billing rework (D6) |
| 1.2 | Vehicle-import currencies and the LKR-computed duties stay as they are |
| 1.3 | Default country `'KW'` |
| 1.4 | The wallet is in one fixed billing currency behind one constant, independent of the display preference |
| 1.5 | A company created for a non-Gulf country gets KWD |
| 2 | `bigint` minor units inside the module, decimal strings at the edges, no new dependency |
| 3 | Half-up (away from zero) per line and per line tax; document totals are sums of rounded lines; several inclusive taxes on a line are split by largest remainder; a partial refund is stored line × returned / sold and the last return takes the remainder |
| 4 | `numeric(14,3)` standard; `numeric(16,3)` for the 70 columns now at (14,2) or (15,2) |
| 5 | The 8 unit-cost columns at scale 3; exchange rate (12,6), loyalty factors and SMS cost (10,4) unchanged |
| 6 | Owned UI files: the UI session changes the `c/[slug]/layout.tsx` fallback; `editable-items-grid.tsx` turned out unused and is deleted by the design session, so PR 3 does not wait on it |
| 7 | PR order stays 3 then 4, with the `MONEY_STORAGE_SCALE` guard refusing third-decimal writes until the migration lands |

### Decision 1 — Currency list and existing non-GCC currencies · DECIDED by owner 2026-12-03 (recommended option, with sub-questions 1 to 5 as recommended)

- **Recommended:** The supported set is exactly KWD, BHD, OMR (3 decimals), SAR, AED, QAR (2 decimals), KWD default. Company and account currency choosers and validation accept only these six. No data conversion: owner decision D7 says no production database is carried over, so no tenant can hold a non-GCC currency. A row with another code (possible only in a developer database) is not rewritten; the money module formats it with two decimals and its ISO code, and any attempt to save an unsupported code is rejected.
- **Rationale:** Matches `MULTITENANT_POS_SPEC.md` §5 and the owner's "Gulf currencies only" decision; avoids a data migration that would change the meaning of stored amounts; no silent failure for stray rows.
- **Alternatives considered:** (a) Rewrite every non-GCC currency to KWD in the PR 2 migration: simple, but relabels amounts without converting them. (b) Keep USD as a seventh currency for platform billing and imports: contradicts the owner's decision. (c) Throw on any unsupported code when reading: breaks screens on developer data.
- **Sub-questions (all decided by the owner 2026-12-03 as recommended):**
  1. **Platform billing.** `pricing_tiers.currency` and `payhere_transactions.currency` default to LKR, PayHere charges in LKR, and 15 files treat LKR as the billing currency itself (prices stored in LKR, labels "all prices in LKR", conversion from LKR for display). Recommended: leave platform billing in LKR as a whole until the billing rework (D6): keep those 15 files and the PayHere code unchanged, keep the LKR defaults of the four billing tables (`pricing_tiers`, `payment_deposits`, `credit_transactions`, `payhere_transactions`) unless the owner wants the literal "no LKR default" now, and record the rest as an acknowledged exclusion. `accounts.currency` does move to KWD because new companies inherit it; PR 2 must first trace whether a KWD account would then see LKR wallet amounts labelled KWD, and bring that to the owner if so (not traced in this stage). Relabelling plan prices as KWD without re-pricing them would misstate every amount. Alternative: move billing to KWD in this station (new prices from the owner, PayHere checkout disabled or left failing until a Gulf provider exists).
  2. **Foreign-trade currencies.** `vehicle_imports.cif_currency` (default USD; `MULTITENANT_POS_SPEC.md` §5 records a dealership currency list of USD, GBP, EUR, INR) is the currency a vehicle was bought in, not the tenant's currency, and `exchange_rate_cache.base_currency` is the rate base. Recommended: leave both as they are in this station and treat the Sri Lankan import-tax calculator as a separate task. Alternative: remove non-GCC codes there too, which removes the import cost feature's purpose. The ten LKR-computed import columns (3.8) raise the same question: a KWD dealership today gets Sri Lankan duties in LKR. Recommended for this station: store them at scale 3 like other amounts, do not relabel or convert them, and schedule the import-tax model as its own task.
  3. **Country default.** `accounts.country` and `tenants.country` default to `'LK'`. Recommended: change to `'KW'` in the same PR 2 migration. Not in the brief; needs a yes.
  4. **Wallet denomination (new, debate round 1; blocks the `accounts.currency` default).** See 3.8. Recommended: the wallet, deposits, credit transactions and reservations are denominated in one fixed platform billing currency (LKR until the billing rework, D6), held in a single constant, and never labelled from the account's display preference; `accounts.currency` then becomes a pure display preference and its default can move to KWD. This is a small change in billing code (the deposit route, the wallet route and the 15 billing files stay in LKR explicitly). Alternatives: (a) do not change `accounts.currency`'s default in this station and accept that user story 2 is met for companies only; (b) move billing and the wallet to KWD now (needs new prices and a decision on existing balances and on PayHere).
  5. **Country-driven currency (new).** Company creation derives the currency from the chosen country. Recommended: a Gulf country gives its own currency; any other country gives KWD, and the request is rejected if an unsupported currency is submitted directly. Alternative: restrict the country list to the six Gulf states.

### Decision 2 — Integer minor units or a decimal library · DECIDED by owner 2026-12-03 (recommended option)

- **Recommended:** Integer minor units held as `bigint` inside the money module (KWD: mills, 1 KWD = 1000 mills), with decimal strings at every boundary (database numeric strings, JSON, form values). No new dependency.
- **Rationale:** It is what the PRD specifies (P0-T3.1: "`Money` as `bigint` mills; construction from decimal string and from DB `numeric` string; lossless JSON transport (string)"). `bigint` is exact at any size; a JS `number` of minor units is not safe for the widest columns (13 whole digits + 3 decimals = 16 digits, above `Number.MAX_SAFE_INTEGER` ≈ 9.007 × 10^15). Multiplying by a quantity or a percentage is integer maths with one explicit half-up division, so every rounding point is visible in code. The repository already uses the idea in `src/lib/billing/wallet-reservations.ts` (`toCents`).
- **Alternatives considered:** (a) A decimal library (decimal.js or big.js): easier division and familiar API, but a new runtime dependency in server and client bundles, and rounding becomes a call-site option that is easy to forget. (b) Minor units as JS `number`: simplest, unsafe above 9 × 10^15 minor units and still tempts float maths. (c) Keep floats and round more carefully: rejected by the brief.
- **Cost of the recommendation:** `bigint` does not serialise to JSON and does not mix with `number`; the module therefore exposes strings and numbers at its edges and keeps `bigint` private (see [contracts/money-module.md](./contracts/money-module.md)). The project compiles to `ES2017` (`tsconfig.json` line 3), so BigInt literals such as `1000n` are not available: the module must use `BigInt(...)` calls, or the target must be raised in a separately reviewed change. Decimal strings, not numbers, are the transport on money paths (contract, rule 1).

### Decision 3 — Rounding points · DECIDED by owner 2026-12-03 (recommended option, including the rules added in debate round 1)

- **Recommended:** Half-up, away from zero for negatives, to the currency's decimals, at these points only:
  1. **Line net** = round(quantity × unit price) − line discount; a percentage line discount is rounded once.
  2. **Line tax**: each tax component of a line is rounded on that line.
  3. **Document totals** (subtotal, tax, total) are sums of the stored rounded line values, never recomputed from unrounded numbers.
  4. **Document-level discount** is allocated to lines in proportion and the remainder is given to the lines with the largest fractions, so the parts sum to the discount exactly.
  5. **Payments, refunds, payroll components, commissions**: each stored amount is rounded once when it is computed; totals are sums of stored amounts.
- **Rationale:** It is the PRD rule (P0-T3.2: "half-up at line level, incl. signed rounding ... totals summed from rounded lines"; P2-T4.1). It is also what the code does today at two decimals (`calculateItemTax` in `src/lib/utils/tax-template.ts` rounds each tax component per line), so behaviour changes only in precision. Lines always add up to the total, which is what receipts and audits check.
- **Alternatives considered:** (a) Round once per document: smaller total rounding error, but lines no longer add up and per-tax reports differ from documents. (b) Round per tax component per document (some VAT regimes require it): not needed in Kuwait today; can be added per tax rule later.
- **Note:** JavaScript `Math.round` rounds halves towards positive infinity (−2.5 → −2) while PostgreSQL `ROUND` on numeric rounds halves away from zero (−2.5 → −3). The module must implement signed half-up itself and the tests must pin it against PostgreSQL.
- **Rules added in debate round 1 (part of this decision; decided by the owner 2026-12-03 as recommended):**
  1. **Several inclusive taxes on one line:** net = round(gross × 100 / (100 + sum of rates)); total tax = gross − net; the total is shared among the components in proportion to their rates by largest remainder, ties to the component listed first in the template. Components are never rounded independently. Exclusive components on the same line are each round(net × rate / 100).
  2. **Partial-quantity refund:** refund for a line = round(stored line total × returned quantity / sold quantity) (`mulDivMoney`); the return that brings the returned quantity to the sold quantity takes whatever remains, so repeated partial returns sum exactly to the stored line and never exceed it. Tax and discount parts of the refund follow the same rule per stored component.
  3. **Commissions:** percentage → round(base × rate / 100); fixed → the rate itself as an amount, rounded to the currency. Both are kept.
  4. **Payroll pro-rating:** component × payment days / working days in one exact step (`mulDivMoney`), rounded once; a non-terminating ratio (for example 1/3) is never materialised as a float.
  Alternative for 1: round each component independently and accept that net + taxes can exceed gross by a minor unit (today's behaviour). Alternative for 2: recompute the refund from unit price and quantity (can differ from the stored line by a minor unit).

### Decision 4 — Precision where 14 digits may be too small · DECIDED by owner 2026-12-03 (recommended option)

- **Recommended:** Two widths. `numeric(14,3)` (the PRD type, up to 99,999,999,999.999) for the 177 money columns now at (10,2), (12,2), (6,2) or (5,2); `numeric(16,3)` for the 70 columns now at (14,2) or (15,2): ledger, payment-entry, bank, budget, POS-closing, dealer and vehicle-import amounts and the six `tax_amount` line columns. No column loses whole-number digits.
- **Rationale:** (15,2) holds 13 whole digits; (14,3) holds 11. Narrowing is never needed and a ledger total is the one place a large number is plausible.
- **Alternatives considered:** (a) Uniform `numeric(14,3)`, exactly as the PRD writes it: one overflow boundary to test; 99.9 billion KWD is beyond any tenant; safe because D7 means no data exists. This is the simpler option if the owner prefers PRD conformity over "never narrow". (b) Uniform `numeric(16,3)` or (18,3): never narrow and one boundary, but departs from the PRD on every column. (c) Keep 15 digits, `numeric(15,3)`, for the wide tier: narrows the (15,2) columns by one whole digit.
- **Consequence for decision 2:** with a 16-digit tier, minor units must be `bigint`, not `number`.

### Decision 5 — Scale of cost and exchange-rate columns · DECIDED by owner 2026-12-03 (recommended option)

- **Recommended:** Unit-cost columns become money at scale 3 like every other amount: `items.cost_price`, `items.valuation_rate`, `stock_transfer_items.unit_cost`, `item_supplier_costs.last_cost_price`, `item_cost_history.previous_cost_price` / `new_cost_price` / `purchase_price`, `stock_take_items.cost_price` (8 columns). Keep unchanged: `vehicle_imports.exchange_rate` (12,6), `loyalty_programs.collection_factor` and `conversion_factor` (10,4), `notification_logs.cost` (10,4). (`vehicle_imports.excise_duty_rate` (7,2) is a percentage and was never part of this decision; corrected in debate round 1.)
- **Rationale:** One money type and one rounding rule; the PRD measures cost of goods "to 0.001 KWD" (Phase 3 exit); rates and per-message costs already have the precision they need.
- **Alternatives considered:** (a) Unit costs at scale 6 (a separate "unit cost" type): a weighted-average cost keeps sub-fils precision and stock valuation drifts less over many receipts, at the price of a second type and a rule for when cost becomes money. Sensible to revisit in the inventory phase (PRD P3) when costing is rebuilt. (b) Everything at scale 3 including exchange rates: loses real precision for no gain.
- **Side note:** `loyalty_programs.conversion_factor` defaults to 0.01 currency per point, tuned for rupees; at KWD it gives 10 fils per point. PR 2 lists it for the owner; the default is not changed without a decision.

## 3. Engineering findings that shape the plan (not owner decisions)

### 3.1 Module location and compatibility

- **Decision:** New module `src/lib/money/`; `src/lib/utils/currency.ts` stays as a thin compatibility layer whose exports keep their names and call the new module.
- **Rationale:** 109 files import from `@/lib/utils/currency` (54 of them import `formatCurrency` by name). Keeping the export names lets PR 3 change behaviour before every call site is rewritten. It does **not** make the owned grid correct: `src/components/ui/editable-items-grid.tsx` calls `formatCurrency(total)` without a currency and hard-codes `step="0.01"` (finding 3.8 below).
- **Alternatives considered:** Rename everything at once (touches owned files, huge diff); leave two implementations (violates "one shared module").

### 3.2 Migration authoring with stale snapshots

- **Finding:** The newest snapshot is 0117 but the journal ends at 0129. `npm run db:generate` will diff `schema.ts` against 0117, so its output will probably repeat DDL that migrations 0118–0129 already applied (label templates, the 0121 drift fixes, 0128, 0129), and it may ask interactive rename questions. This is a prediction from the files; it was not run.
- **Decision (revised in debate round 1):** Run `npm run db:generate` as the brief says, in a clean process with `DATABASE_URL_ADMIN` and `DATABASE_URL` unset. Then: (1) for every generated statement that is not one of this PR's intended ones, show from the PGlite catalog (journal applied from empty) that the database already has that state; only then delete it, and list each deleted statement with its proof in the PR. A statement the catalog does not already satisfy is real drift: stop and tell the owner, do not delete it and do not keep a snapshot that records it. (2) Check the new snapshot's `prevId` lineage. (3) After the migration is final and the branch is rebased, run `db:generate` again: it must report no changes. (4) If generation cannot run without interactive prompts, stop and ask the owner; do not hand-write the journal as a silent substitute for the brief's generation step. The only hand-written statements are the three for the generated column, which the tool cannot know. The proof is `migrations-from-empty.pglite.test.ts` plus the catalog assertions, not the tool's output.
- **Alternatives considered:** Trust the generated file as is (would re-run applied DDL and fail from empty); edit old migrations (forbidden).

### 3.3 The generated column

- **Decision:** In the scale migration: `ALTER TABLE pos_closing_reconciliation DROP COLUMN difference`, alter `opening_amount`, `expected_amount`, `actual_amount`, then `ADD COLUMN difference numeric(16,3) GENERATED ALWAYS AS (actual_amount - expected_amount) STORED`. Keep it out of `schema.ts` as today (the code computes the difference itself in `src/app/api/pos-closing-entries/`).
- **Rationale:** PostgreSQL rejects `ALTER COLUMN ... TYPE` on a column used by a generated column.

### 3.4 Defaults need a migration too

- **Decision:** PR 2 carries migration 0130 (`SET DEFAULT` statements only); PR 4 carries 0131. Both fall under the one-migration-writer rule.
- **Rationale:** A `schema.ts` default that differs from the database default would make the next generated migration emit it anyway and would leave fresh databases on LKR. Some database defaults may also differ from `schema.ts` today (0013 created `accounts`, `tenants` and `pricing_tiers` currency with default USD; only `pricing_tiers` has a visible later `SET DEFAULT 'LKR'`), so 0130 sets every changed default explicitly and a PGlite catalog test asserts the result.

### 3.5 Order of PR 3 and PR 4

- **Finding:** With the brief's order, between PR 3 and PR 4 the code computes three decimals but the columns hold two, so PostgreSQL rounds on write and a KWD document's lines can disagree with its total by a fils.
- **Decision (revised in debate round 1):** Keep the brief's order, and make the gap safe by construction instead of by timing. The module carries `MONEY_STORAGE_SCALE` (2 in PR 3, 3 from PR 4). While it is 2, `toDbAmount` throws `MoneyScaleError` for a value with a non-zero third decimal, before any statement runs, so a KWD document cannot be written with lines and totals rounded differently by PostgreSQL (two lines of 0.005 stored as 0.01 each against a total of 0.010 stored as 0.01). PR 3 tests this refusal on the scale-2 schema; PR 4 flips the constant in the same commit as the migration and tests the round trip. D7 covers data carry-over, not deployment order, so "nothing is deployed in between" is not relied on.
- **Alternative for the owner:** Swap them (widen the columns first, then switch the maths). Widening is harmless to two-decimal code apart from strings reading `'10.000'` instead of `'10.00'`. The planner considers the swap slightly safer; it is the owner's call. **Decided by owner 2026-12-03: keep PR 3 then PR 4 with the `MONEY_STORAGE_SCALE` guard; no swap.**

### 3.6 Provider formats

- **Decision:** PayHere amount strings and hashes keep two decimals (`src/lib/payhere/`); that is the provider's protocol, not a display choice. The scale change only widens `payhere_transactions.amount` and `wallet_credit_applied`; `toCents` in `wallet-reservations.ts` moves to the money module's minor units.

### 3.8 Findings added in debate round 1 (verified against the code)

- **Wallet denomination.** A wallet deposit is stored with `currency: userCurrency` = `account.currency` (`src/app/api/account/payments/route.ts` lines 80, 133); the wallet API labels the balance with `account.currency` (`src/app/api/account/wallet/route.ts` line 56); the account can change that currency at any time (`PUT /api/account/preferences`, `route.ts` line 64); and `getFreeWalletAmount` subtracts PayHere reservations from `accounts.wallet_balance` with no currency condition (`src/lib/billing/wallet-reservations.ts` lines 63–80). So the wallet is one number whose label follows a display preference while plan prices and PayHere amounts are LKR. This exists today; changing `accounts.currency`'s default to KWD makes it the normal case. It is now part of decision 1 (sub-question 1) and blocks the `accounts.currency` default.
- **Vehicle import amounts are not tenant-currency money.** `fob_value`, `freight_cost`, `insurance_cost` and `cif_value` are in `cif_currency`; `cif_value_lkr` and the nine duty/tax/total columns are computed in LKR by `calculateImportTax` (`src/lib/dealership/import-tax-calculator.ts` lines 13–16, 135–176); `excise_duty_rate` is a percentage (line 149). The inventory is corrected; the number of altered columns is unchanged.
- **Inclusive multi-tax rounding is wrong today.** `calculateItemTax` rounds each inclusive component separately (`src/lib/utils/tax-template.ts` lines 92–103): a 0.011 KWD gross with two 5 % inclusive taxes has 0.010 net and 0.001 total tax, but two half-fils components each round to 0.001, giving 0.002.
- **Fixed commissions exist** (`src/app/api/commissions/calculate/route.ts` lines 118–124: a non-percentage `rateType` pays `rate` as an amount) and **payroll pro-rates by a ratio** (`src/lib/payroll/compute-salary-slip.ts` lines 174, 192–193: `amount * (paymentDays / totalWorkingDays)`).
- **Request schemas coerce money to numbers** (`src/lib/validation/schemas/common.ts` lines 55–58, 153–156: `z.coerce.number()`), and cannot know the currency.
- **Compile target is ES2017** (`tsconfig.json` line 3): BigInt literals do not compile.
- **More money in JSONB:** `insurance_estimate_revisions.estimate_snapshot` and `restaurant_order_items.modifiers`; `TaxBreakdownItem.amount` is typed `number` (`tax-template.ts` line 27).
- **`toFixed(0)` can hide fils on money:** 109 lines in 38 files use `toFixed(0)`; `src/components/pos/CartPanel.tsx` line 250 prints a modifier price with it.
- **Real currency writers:** the two `/currency` routes are GET-only. Currency is written by `PUT /api/account/preferences` and by company creation, where `getCurrencyByCountry(country)` (`src/app/api/account/companies/route.ts` line 280; `src/lib/utils/countries.ts` lines 92–101) returns the country's own currency, so choosing a non-Gulf country yields an unsupported currency even after the fallback is changed.
- **PayHere tests assert two-decimal database strings** (`payhere-checkout.pglite.test.ts` lines 301–302, `payhere-notify.pglite.test.ts` line 305); these read-back assertions move to three decimals in PR 4, while the wire and hash strings stay at two.
- **`drizzle.config.ts` prefers `DATABASE_URL_ADMIN`** over `DATABASE_URL` (line 10), including a value inherited from the shell.

### 3.7 Things that cannot satisfy "no LKR left" literally

Listed so the owner can acknowledge them instead of discovering them:

- Applied migrations and snapshots under `drizzle/` (10 files) are never edited.
- PayHere code and its tests (LKR is the provider's currency) until the billing rework (D6).
- The column name `vehicle_imports.cif_value_lkr` and the Sri Lankan import-tax calculator (`src/lib/dealership/import-tax-calculator.ts`, 19 mentions).
- Landing pages owned by another session (3 files, 17 mentions).
- `src/lib/utils/countries.ts` keeps Sri Lanka as one country among others (a lookup table, not a default); only its fallback `|| 'LKR'` changes.
