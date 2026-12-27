# Contract: shared money module (`src/lib/money`)
> Scoped source for [MONEY](../../../../modules/money/README.md). Preserve clauses and exceptions. Dates, old status, draft numbers and suggested commands are local to this record. See [current evidence](../../../../management/PROJECT-STATUS.json).
Public API that PR 3 must deliver. It is the only place that rounds, adds, multiplies, compares, parses or
formats money. The internal representation is `bigint` minor units (owner decision 2, 2026-12-03);
the contract below does not expose it, so it holds for either choice.

## 1. Files

| File | Exports |
|---|---|
| `src/lib/money/currencies.ts` | `CURRENCIES`, `SUPPORTED_CURRENCY_CODES`, `DEFAULT_CURRENCY_CODE`, `DEFAULT_TIMEZONE`, `CurrencyCode`, `CurrencyInfo`, `isSupportedCurrency`, `getCurrencyInfo`, `currencyDecimals`, `getCurrencySymbol` |
| `src/lib/money/money.ts` | `MoneyInput`, `toMinor`, `fromMinor`, `roundMoney`, `addMoney`, `subMoney`, `sumMoney`, `mulMoney`, `percentOf`, `extractInclusiveTax`, `allocate`, `compareMoney`, `compareMoneyExact`, `isZeroMoney`, `toDbAmount`, `mulDivMoney`, `allocateInclusiveTaxes`, `MONEY_STORAGE_SCALE`, `MoneyRangeError`, `MoneyScaleError` |
| `src/lib/money/format.ts` | `formatMoney`, `formatMoneyPlain`, `parseMoneyInput`, `moneyInputStep` |
| `src/lib/money/index.ts` | re-exports all of the above |
| `src/lib/utils/currency.ts` | compatibility layer: existing export names kept, implemented with the module (section 6) |

The module has no React, Next.js, database or network import, so server routes, client components and
tests can all use it.

## 2. Types

```ts
type CurrencyCode = 'KWD' | 'BHD' | 'OMR' | 'SAR' | 'AED' | 'QAR'

interface CurrencyInfo {
  code: CurrencyCode
  decimals: 2 | 3
  nameEn: string
  nameAr: string
  symbol: string
}

/** Display-only descriptor for a code outside the supported set; never accepted for a write. */
interface UnknownCurrencyInfo {
  code: string
  decimals: 2
  nameEn: string
  nameAr: string
  symbol: string
  supported: false
}

/**
 * Canonical form: a decimal string ('12.500') from the database, a form or a request body.
 * A JS number is a compatibility input only: accepted when it has at most 15 significant
 * digits (so its shortest text is the decimal that was typed), rejected otherwise.
 * Never NaN/Infinity.
 */
type MoneyInput = string | number
```

Constants: `DEFAULT_CURRENCY_CODE = 'KWD'`, `DEFAULT_TIMEZONE = 'Asia/Kuwait'`,
`SUPPORTED_CURRENCY_CODES = ['KWD','BHD','OMR','SAR','AED','QAR']` (order = display order).

## 3. Functions

| Function | Signature | Behaviour |
|---|---|---|
| `isSupportedCurrency` | `(code: string) => code is CurrencyCode` | Exact, case-sensitive match |
| `getCurrencyInfo` | `(code: string) => CurrencyInfo \| UnknownCurrencyInfo` | A supported code returns its `CurrencyInfo`. Any other code returns an `UnknownCurrencyInfo` (two decimals, the code as name and symbol); never throws, so a screen does not crash on stray data. Write paths use `isSupportedCurrency` and never this fallback. (Owner decision 1.) |
| `currencyDecimals` | `(code: string) => 2 \| 3` | 3 for KWD, BHD, OMR; otherwise 2 |
| `roundMoney` | `(value: MoneyInput, currency: string) => string` | Half-up (away from zero) to the currency's decimals; returns a fixed-decimal string at those decimals |
| `addMoney` / `subMoney` | `(a: MoneyInput, b: MoneyInput, currency: string) => string` | Exact; result at the currency's decimals |
| `sumMoney` | `(values: readonly MoneyInput[], currency: string) => string` | Exact sum; `[]` gives zero |
| `mulMoney` | `(amount: MoneyInput, factor: MoneyInput, currency: string) => string` | Exact product of two decimals (either may be a quantity or a unit cost with up to 6 decimals), rounded once at the end. A sub-minor-unit unit cost is therefore multiplied before rounding, whatever decision 5 says about how it is stored. |
| `percentOf` | `(amount: MoneyInput, percent: MoneyInput, currency: string) => string` | amount × percent / 100, rounded once |
| `extractInclusiveTax` | `(gross: MoneyInput, ratePercent: MoneyInput, currency: string) => { net: string; tax: string }` | net = round(gross × 100 / (100 + rate)); tax = gross − net; net + tax = gross always |
| `allocate` | `(total: MoneyInput, weights: readonly MoneyInput[], currency: string) => string[]` | Splits by weight with the largest-remainder method; the parts always sum to `total`; all-zero weights split equally |
| `compareMoney` | `(a: MoneyInput, b: MoneyInput, currency: string) => -1 \| 0 \| 1` | Compares after rounding each side to the currency's decimals |
| `compareMoneyExact` | `(a: MoneyInput, b: MoneyInput) => -1 \| 0 \| 1` | Compares without rounding either side: `'20.00'` and `'20.000'` are the same amount, `'19.999'` and `'20.000'` are not. A value that carries a third decimal is a different amount, not a rounded one, so a comparison that decides whether money was paid in full uses this one. The currency is not an argument because nothing is rounded: only the two values decide the result. |
| `isZeroMoney` | `(a: MoneyInput, currency: string) => boolean` | |
| `toMinor` / `fromMinor` | `(value: MoneyInput, currency: string) => bigint` / `(minor: bigint, currency: string) => string` | Escape hatch for code that must keep running totals; KWD `'12.500'` ⇄ `BigInt(12500)` |
| `toDbAmount` | `(value: MoneyInput, currency: string, column: { integerDigits: number }) => string` | Rounded value as a fixed-scale string for a numeric money column (`'1.50'` SAR → `'1.500'`). `integerDigits` is the column's whole-digit capacity from the inventory (11 for `numeric(14,3)`, 13 for `numeric(16,3)`; owner decision 4), so no width is baked into the API. Throws `MoneyRangeError` when the whole part does not fit. Throws `MoneyScaleError` when the value has a non-zero digit beyond `MONEY_STORAGE_SCALE`. |
| `MONEY_STORAGE_SCALE` | `2 \| 3` constant | The scale the money columns have. **2 in PR 3, changed to 3 in the same PR as the scale migration (PR 4).** While it is 2, a KWD amount with a third decimal cannot be written: `toDbAmount` throws before any statement runs, instead of PostgreSQL rounding lines and totals differently. |
| `mulDivMoney` | `(amount: MoneyInput, numerator: MoneyInput, denominator: MoneyInput, currency: string) => string` | amount × numerator / denominator as one exact rational step, rounded once (payroll pro-rating by `paymentDays / totalWorkingDays`, partial-quantity refunds). Throws on a zero denominator. |
| `allocateInclusiveTaxes` | `(gross: MoneyInput, ratesPercent: readonly MoneyInput[], currency: string) => { net: string; taxes: string[] }` | net = round(gross × 100 / (100 + sum of rates)); total tax = gross − net; the total is split across the components by rate with the largest-remainder method (ties go to the earlier component). net + sum(taxes) = gross always. (Owner decision 3.) |
| `formatMoney` | `(value: MoneyInput \| null \| undefined, currency: string, opts?: { symbol?: boolean; locale?: string }) => string` | Grouped, exactly the currency's decimals, symbol or code prefix by default: `'KWD 1,234.500'`. `null`/`undefined`/`''` format as zero. |
| `formatMoneyPlain` | `(value: MoneyInput \| null \| undefined, currency: string) => string` | No grouping, no symbol: `'1234.500'`. For inputs, CSV and provider-neutral text. |
| `parseMoneyInput` | `(text: string, currency: string) => { ok: true; value: string } \| { ok: false; reason: 'empty' \| 'not_a_number' \| 'too_many_decimals' \| 'out_of_range' }` | Accepts `','` grouping and Arabic-Indic digits; rejects extra decimals instead of rounding (FR-017) |
| `moneyInputStep` | `(currency: string) => '0.001' \| '0.01'` | For `<input step>` |

## 4. Rules every function obeys

1. **No float arithmetic, and no float transport on money paths.** The canonical input is a decimal string, kept as text from the form through request validation, arithmetic and the database write. A `number` is accepted only for compatibility: it is converted through its shortest round-trip text (`String(n)`, exponent forms expanded) and must have at most 15 significant digits, the range in which that text is exactly the decimal that was written; beyond that it throws. This recovers a typed value such as `1.005` (→ `'1.01'` at two decimals); it cannot repair a number that already went through float arithmetic, so server money code must not compute on numbers before calling the module.
2. **Signed half-up.** `roundMoney('-0.0005','KWD') === '-0.001'`; `roundMoney('0.0005','KWD') === '0.001'`; `roundMoney('0.0004','KWD') === '0.000'`. Never `'-0.000'`.
3. **Invalid input throws** a `TypeError` (`NaN`, `Infinity`, non-numeric text), except in `formatMoney` / `formatMoneyPlain`, which treat `null`, `undefined` and `''` as zero, and `parseMoneyInput`, which returns a result object.
4. **Outputs are strings** with exactly the currency's decimals, safe for JSON and for Drizzle numeric columns.
5. **Decimals come from the currency argument.** No function has a default currency and none has a default precision of 2.
6. **Pure and deterministic.** No locale-dependent output unless `opts.locale` is passed; the default grouping is `en-US` style so server and client render the same text.

### Compile target

`tsconfig.json` targets `ES2017`, where BigInt literals (`12500n`) do not compile. The module therefore uses `BigInt(...)` calls and plain operators only, no literals; raising the target is a separate, reviewed change and is not assumed. The examples below are written to compile under the present configuration.

### Decimal count is validated against the currency, after the currency is known

Request schemas cannot know the currency. They accept a decimal string (or a safe number) with any number of decimals; the route resolves the currency from the authorised tenant, account or stored transaction and then calls `parseMoneyInput` / `roundMoney` with it. So `1.235` is rejected for a SAR company and accepted for a KWD company.

## 5. Examples (become unit tests in PR 3)

| Call | Result |
|---|---|
| `roundMoney(1.2345, 'KWD')` | `'1.235'` |
| `roundMoney(1.2345, 'SAR')` | `'1.23'` |
| `roundMoney('1.235', 'SAR')` | `'1.24'` |
| `mulMoney('1.235', 3, 'KWD')` | `'3.705'` |
| `percentOf('3.705', 5, 'KWD')` | `'0.185'` |
| `sumMoney(['0.005','1.235','10.999'], 'KWD')` | `'12.239'` |
| `addMoney(0.1, 0.2, 'KWD')` | `'0.300'` |
| `extractInclusiveTax('10.999', 5, 'KWD')` | `{ net: '10.475', tax: '0.524' }` |
| `allocate('1.000', [1,1,1], 'KWD')` | `['0.334','0.333','0.333']` |
| `percentOf(500, 5, 'KWD')` | `'25.000'` |
| `formatMoney('12.5', 'KWD')` | `'KWD 12.500'` |
| `formatMoney(1234.5, 'SAR', { symbol: false })` | `'1,234.50'` |
| `toDbAmount('1.5', 'SAR')` | `'1.500'` |
| `toMinor('12.500', 'KWD')` | `BigInt(12500)` |
| `allocateInclusiveTaxes('0.011', [5, 5], 'KWD')` | `{ net: '0.010', taxes: ['0.001', '0.000'] }` |
| `mulDivMoney('100.000', 1, 3, 'KWD')` | `'33.333'` |
| `mulMoney('0.0125', 3, 'KWD')` | `'0.038'` (0.0375 rounded once) |
| `roundMoney('1.235', 'SAR')` then `parseMoneyInput('1.235', 'SAR')` | `'1.24'`; `{ ok: false, reason: 'too_many_decimals' }` |
| `toDbAmount('0.005', 'KWD', { integerDigits: 11 })` while `MONEY_STORAGE_SCALE` is 2 | throws `MoneyScaleError` |
| `roundMoney(9999999999999.999, 'KWD')` (16 significant digits as a number) | throws `TypeError`; the same value as a string is accepted |
| `parseMoneyInput('1.2345', 'KWD')` | `{ ok: false, reason: 'too_many_decimals' }` |
| `compareMoneyExact('20.00', '20.000')` | `0` (the same amount) |
| `compareMoneyExact('19.999', '20.000')` | `-1` (not the same amount) |

## 6. Compatibility layer (`src/lib/utils/currency.ts`)

Existing exports keep their names and argument order so that the 105 importing files, including the
owned file `src/components/ui/editable-items-grid.tsx` (unused: no importers; deleted by the design session in P2.4a),
compile without edits.

| Existing export | After PR 3 |
|---|---|
| `roundCurrency(value, precision = 2)` | Half-up through the module. The default precision becomes the decimals of the default currency (3). Callers that mean "tenant currency" are moved to `roundMoney(value, currency)`; the default remains only for unmigrated callers. |
| `formatCurrency(value, currencyCode?)` | `formatMoney`; without a code it formats with the default currency's decimals and no symbol |
| `formatCurrencyWithSymbol`, `formatCurrencyLocale`, `formatCurrencyAuto`, `createCurrencyFormatter`, `getCurrencyConfig` | Delegate to `formatMoney` / `getCurrencyInfo`; decimals from the currency |
| `parseCurrency`, `addCurrency`, `subtractCurrency`, `multiplyCurrency`, `calculateItemTotal`, `compareCurrency`, `currencyEquals`, `currencyGte`, `currencyLte` | Same results as numbers, computed exactly; return type `number` kept for compatibility and marked `@deprecated` in favour of the string API |
| `toDecimalString(value, scale = 2)` | Default scale becomes 3; marked `@deprecated` in favour of `toDbAmount` |
| `commonCurrencies`, `getCurrencySymbol` | Built from `CURRENCIES` (six entries) |
| `FALLBACK_RATES`, exchange-rate fetchers | Unchanged in PR 3; not money arithmetic. Their removal belongs to decision 1. |

`useCurrency().fCurrency(amount, decimals?)` (`src/hooks/useCurrency.ts`) keeps its signature and uses
`formatMoney` with the company's currency; an explicit `decimals` argument still wins.

Currency-less calls (`formatCurrency(x)`, `roundCurrency(x)`) fall back to the default currency's three decimals. That is wrong for a two-decimal-currency company, so PR 3 passes the currency at every money call site and treats the remaining currency-less calls as a gate (plan.md, PR 3).

Known limit of the compatibility layer: helpers that return `number` are exact only up to
`Number.MAX_SAFE_INTEGER` minor units; server money maths (sales, GL, payroll) must use the string API.

## 7. Out of contract

- Currency conversion and exchange rates.
- Tax rule selection (stays in `src/lib/utils/tax-template.ts` and `tax-recalculate.ts`, which call this module).
- Payment-provider wire formats (`src/lib/payhere/` keeps two decimals).
- Any React component. Screens call `useCurrency()` or `formatMoney`.
