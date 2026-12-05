# GCC customs calculation for vehicle imports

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

- `exchange rate` converts the CIF currency into the company currency; when the CIF currency is the
  company currency the rate is 1.
- `customs duty rate` is a percentage chosen per import, prefilled with `5.00`, from 0 to 100,
  at most 2 decimals.
- Rounding is half-up once per line, as everywhere else in the money module.

## Data

- Migration `0133_vehicle_imports_cif_value_local.sql` (slot reserved by the project manager, 2026-12-05):
  `ALTER TABLE vehicle_imports RENAME COLUMN cif_value_lkr TO cif_value_local;` Nothing else.
- `customs_import_duty` and `customs_import_duty_rate` hold the GCC duty and its rate.
- The Sri Lankan columns (`surcharge`, `surcharge_rate`, `excise_duty`, `excise_duty_rate`, `luxury_tax`,
  `luxury_tax_rate`, `vat_amount`, `vat_rate`, `pal_charge`, `cess_fee`) stay in the table so no data is
  dropped. New calculations do not write them. Dropping them is a later decision.
- `total_taxes` = the customs duty. `total_landed_cost` as above.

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
