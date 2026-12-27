# GCC customs calculation for vehicle imports
> Scoped source for [DEAL](../../modules/dealership/README.md). Preserve clauses and exceptions. Dates, old status, draft numbers and suggested commands are local to this record. See [current evidence](../../management/PROJECT-STATUS.json).
Owner decision, 2026-12-05 (via the project manager): replace the Sri Lankan import-tax model of the
dealership module with a GCC customs calculation in the company's currency. The customs duty rate is set
by the user, default 5% of CIF. Money uses 3-decimal exact arithmetic (`@/lib/money`).

## The rule

All amounts are exact decimal text at the company currency's decimals.

```
CIF (original currency) = FOB + freight + insurance
CIF (company currency)  = round(CIF (original) × exchange rate)
customs duty            = round(CIF (company currency) × customs duty rate / 100)
total landed cost       = CIF (company currency) + customs duty + additional costs
```

- Source amounts (`fob_value`, `freight_cost`, `insurance_cost`, `cif_value`) are validated and
  summed at `cif_currency`'s decimals; converted amounts (`cif_value_local`, `customs_import_duty`,
  `total_taxes`, `additional_costs`, `total_landed_cost`) use the company currency's decimals.
- `exchange rate` converts the CIF currency into the company currency (`numeric(12,6)`: up to 6
  whole digits and 6 decimal places); when the CIF currency is the company currency the rate must be `1`.
- `customs duty rate` is a percentage chosen per import, prefilled with `5.00`, from 0 to 100,
  at most 2 decimals.
- Rounding is half-up once per line, as everywhere else in the money module.

## Data

- Migration `0133_vehicle_imports_cif_value_local.sql` (slot reserved by the project manager, 2026-12-05):
  `ALTER TABLE vehicle_imports RENAME COLUMN cif_value_lkr TO cif_value_local;` Nothing else.
- `customs_import_duty` and `customs_import_duty_rate` hold the GCC duty and its rate.
- The Sri Lankan columns (`surcharge`, `surcharge_rate`, `excise_duty`, `excise_duty_rate`, `luxury_tax`,
  `luxury_tax_rate`, `vat_amount`, `vat_rate`, `pal_charge`, `cess_fee`) stay in the table so no data is
  dropped. New calculations and recalculations explicitly write `NULL` to these columns, clearing any
  pre-existing Sri Lankan values. Dropping the columns is a later decision.
- Any row that still has a non-null value in one of the Sri Lankan columns is a historical LKR record:
  the list and detail views label and format its local figures in `LKR`, and recalculating it requires
  a fresh exchange rate (defaulting the customs duty rate to `5.00%` instead of reusing the Sri Lankan rate).
- `total_taxes` = the customs duty. `total_landed_cost` as above.
- Derived totals (`cif_value`, `cif_value_local`, `customs_import_duty`, `total_taxes`, `total_landed_cost`)
  are computed server-side from the final input values on create, update, and calculate-tax.

## Code

- `src/lib/dealership/import-tax-calculator.ts` becomes the GCC calculator; `tax-rates.ts` keeps only the
  default duty rate. No `PLATFORM_BILLING_CURRENCY`/LKR: the currency is the company's.
- API routes under `src/app/api/vehicle-imports/**` and the pages under
  `src/app/c/[slug]/dealership/imports/**` show and store the new fields, labelled with the company currency.
- `docs/pospay/specs/money-3dp/plan.md` exclusion row for the dealership import tax is removed.

## Out of scope

- VAT on imports (Saudi Arabia, UAE and others charge import VAT; Kuwait has none). A later, per-country
  option.
- Dropping the Sri Lankan columns.
