# Station 2.5 — Staff, accounting and reports in Arabic and English
> Scoped source for [LANG](../../modules/localization/README.md). Preserve clauses and exceptions. Dates, old status, draft numbers and suggested commands are local to this record. See [current evidence](../../management/PROJECT-STATUS.json).
**Stage 2 station spec · 2026-12-10 · Tier: light**

## Goal

An accountant, HR user or manager can use every accounting, HR, staff self-service and report screen in Arabic or English, with correct direction (RTL/LTR). This includes the shared report header: the breadcrumb, title, **Export** menu and **Save report** button.

## Scope

`T` = `src/app/c/[slug]`, `C` = `src/components`. Line counts are from `pospay/main` at 5f1c2a31.

| Area | Files | Lines |
|---|---|---|
| Report shell | `C/reports/{ReportPageLayout,ReportExportButton,SaveReportButton}.tsx` | ~990 |
| Reports | `T/reports/**` (aged payables, supplier performance), `T/accounting/reports/**` (37 reports, including saved) | ~8,450 |
| Accounting setup | `T/accounting/{page.tsx,chart-of-accounts,cost-centers,fiscal-years,modes-of-payment,payment-terms,tax-templates,settings,dunning,dunning-types,audit,budgets,period-closing,opening-balances}` | ~6,600 |
| Accounting documents | `T/accounting/{journal-entries,payment-entries,payment-reconciliation,payment-requests,recurring-entries,bank-accounts,general-ledger}` | ~7,140 |
| Staff | `T/hr/**`, `T/my/**` (advances, commissions, salary slips), `T/activity-log/**` | ~5,500 |

Out of scope: 2.4 (inventory and purchasing), 2.6 (settings, registration, printouts, email/SMS, API errors) and 2.7 (number, date and currency formatting). Inventory reports inside `accounting/reports` (stock balance, stock movement, shrinkage) are in scope here because they share the report shell. Their data and labels from the inventory domain stay as data.

## Namespaces and parts

The coordinator registers all four namespaces in `src/i18n/messages.ts` once, before dispatch, with empty English and Arabic files. Implementers fill only their own pair and never edit `messages.ts`, `common` or `nav`. English and Arabic key counts must match.

| Part | Namespace | Write manifest |
|---|---|---|
| 2.5a | `reports` | `C/reports/*.tsx`, `T/reports/**`, `T/accounting/reports/**` |
| 2.5b | `accounting` | accounting setup row above |
| 2.5c | `accountingDocs` | accounting documents row above |
| 2.5d | `staff` | `T/hr/**`, `T/my/**`, `T/activity-log/**` |

Parts have disjoint write manifests, so they may run in parallel.

## Contract (every part)

- Use `useTranslations('<namespace>')` in client components and `getTranslations` in server components. Use ICU plurals and interpolation, never string concatenation.
- Keep stored values, enum codes, API payloads, sort keys and export column **keys** unchanged. Translate only what is displayed. When English text doubles as a value (a status or a select value), split the label from the value.
- Export headings (Excel, CSV, print) follow the screen language. File names stay ASCII.
- Tenant data (account names, employee names, document numbers) is not translated. Wrap codes, numbers and phones in `<bdi dir="ltr">`.
- Replace physical direction classes (`ml-`, `mr-`, `pl-`, `pr-`, `left-`, `right-`, `text-left`, `text-right`) with logical ones. Flip arrow icons in RTL.
- ui-sdk: move every component the screen renders from `src/components/ui` to ui-sdk, keeping the same props and exports (AGENTS.md, ui-sdk section).
- Responsive at 390, 820, 1024 and 1440 in RTL and LTR: no horizontal page scroll; touch targets at least 44px below 1280px; tables on phone keep all columns and scroll sideways inside their box with a smaller font, never as cards.
- Number, date and currency formatting stays as it is (2.7 owns it).

## Tests

One test file per part, rendered with `src/test-utils/intl.tsx` in both locales:

- 2.5a: `C/reports/__tests__/report-i18n.test.tsx`: Arabic breadcrumb, title and Export menu; export columns receive translated headers and unchanged keys.
- 2.5b: `T/accounting/__tests__/accounting-i18n.test.tsx`: one setup list and one form in both locales; submitted values unchanged.
- 2.5c: `T/accounting/__tests__/accounting-docs-i18n.test.tsx`: journal entry status label vs value, and debit/credit captions.
- 2.5d: `T/hr/__tests__/staff-i18n.test.tsx`: employee list and a salary slip in both locales; an LTR identifier.

A key-parity check (same key set in `en` and `ar` for the four namespaces) is included in one of these files.

## Definition of done

- Every screen in scope shows no hard-coded English in Arabic mode (manual browser check across the four widths, both directions).
- `tsc`, `eslint`, `validate:migrations` and `jest` pass. No migration.
- PR body states "Tier: light". One M4 review round.
