# Station 2.7 — Numbers, dates, relative times and currency in Arabic and English

**Implementation specification and plan · 2026-12-11 · Draft for owner decision**

## Goal

A cashier, accountant or customer can read the same transaction on screen, on a receipt and in a notification in the appropriate language. An amount of `1234.500` KWD keeps all three decimal places. A posting date keeps its business day. A comment written three minutes ago reads naturally in Arabic or English.

The station changes presentation. Currency, amounts, document identifiers, date values, report periods, API contracts and the language-selection rules established in 2.6 retain their existing meaning. Decisions D1–D6 below are open for this station.

## Current state with evidence

The inventory was taken from the `i18n-2-6` working tree at HEAD `091752d2bb60`, including local changes present during inspection. Refresh the counts against the implementation base. The brief names Next.js 15. This checkout declares `next: ^16.4.6` and `next-intl: ^4.16.3` and has versions `16.4.6` and `4.16.3` installed. The design uses the existing App Router and request provider and requires no framework upgrade. See `package.json:63`, `package.json:65`, `node_modules/next/package.json:3` and `node_modules/next-intl/package.json:3`.

### Scope inherited from earlier stations

| Source | Work assigned to 2.7 |
|---|---|
| `docs/pospay/specs/i18n-2-3-sales-pos.md:51` and `:206` | Adopt formatters on sales and POS surfaces while retaining money and date contracts. Close A3, the English relative-time remnant in comments and activity. |
| `docs/pospay/specs/i18n-2-4-inventory-purchases.md:3` and `:22` | Cover inventory and purchasing values, including shared document activity. |
| `docs/pospay/specs/i18n-2-5-staff-accounting-reports.md:21` and `:45` | Format staff, accounting and report values, including inventory reports rendered by the accounting shell. |
| `docs/pospay/specs/i18n-2-6-settings-registration-print.md:23` | Take ownership of digits, precision display, currency presentation and date strings. Preserve the confirmed screen, recipient and print locale rules in the same document. |
| `docs/pospay/specs/i18n-foundation.md:254` | The foundation records Latin digits in Arabic. Station 2.7 must present the owner with the choice and its channel consequences before changing that policy. |

### Call-site inventory

Counts below are executable calls and constructor expressions under `src`, counted by occurrence with the installed TypeScript parser. Two calls on one line count twice. Imports, declarations, examples in comments and tests outside `src` are excluded. Tests under `src` have their own row. `formatDate` includes local functions of that name. A helper invocation and a native call inside its implementation are separate entries.

| Area | `toLocaleString` | `toLocaleDateString` | `toLocaleTimeString` | `Intl.NumberFormat` | `Intl.DateTimeFormat` | `formatDate` | `useDateFormat` | `formatDistanceToNow` |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Tenant routes, `src/app/c` | 45 | 62 | 5 | 0 | 2 | 51 | 9 | 0 |
| Legacy `src/app/(dashboard)` | 37 | 36 | 6 | 0 | 1 | 40 | 0 | 0 |
| Account routes | 2 | 15 | 4 | 0 | 0 | 8 | 0 | 0 |
| Sys-control routes | 6 | 20 | 5 | 0 | 0 | 5 | 0 | 0 |
| API routes | 5 | 0 | 1 | 0 | 3 | 0 | 0 | 0 |
| Shared components except print | 38 | 14 | 6 | 0 | 0 | 12 | 0 | 3 |
| Print components | 15 | 5 | 0 | 0 | 0 | 6 | 0 | 0 |
| Hooks | 0 | 0 | 0 | 1 | 0 | 0 | 0 | 0 |
| `src/lib/notifications` | 0 | 2 | 2 | 0 | 0 | 5 | 0 | 0 |
| `src/lib/ai` | 32 | 1 | 0 | 0 | 0 | 0 | 0 | 0 |
| Other `src/lib` | 2 | 3 | 2 | 3 | 3 | 2 | 0 | 0 |
| Tests under `src` | 1 | 2 | 3 | 2 | 0 | 0 | 0 | 0 |
| **Total** | **183** | **160** | **34** | **6** | **9** | **129** | **9** | **3** |

There are **392 direct native formatting calls** and **141 calls to the three named helpers**, across **203 distinct files** in the combined inventory. To recover the source locations, run the following read-only searches. The second search also finds helper declarations and comments, which the table excludes.

```sh
rg -n -U -o '\b(?:toLocaleString|toLocaleDateString|toLocaleTimeString|Intl\.NumberFormat|Intl\.DateTimeFormat)\s*\(' src
rg -n -U '\b(?:formatDate|useDateFormat|formatDistanceToNow)\s*\(' src
```

### Findings that determine the implementation

| Area | Evidence and consequence |
|---|---|
| Locale resolution | `src/i18n/config.ts:17`, `:20`, `:26`, `:44` and `:52` define the Arabic default, `pp_locale`, `ar-KW-u-nu-latn`, `en-US` and cookie → linked account → default precedence. `src/i18n/request.ts:28` resolves the language. `src/components/i18n/AppIntlProvider.tsx:14` obtains it for the provider. `src/i18n/global.d.ts:6` types the application locale as `ar` or `en`. A bare provider locale does not convey the Arabic numbering-system override. |
| Exact money | `src/lib/money/format.ts:15` defaults to `en-US`. At `:73` it groups the whole part as `BigInt`. At `:88` it appends the original ASCII fraction. Passing an Arabic-Indic locale alone would produce mixed digits. `formatMoney` at `:103` owns display, while `formatMoneyPlain` at `:119` serves inputs, CSV and provider-neutral text. `src/lib/utils/money-values.ts:72` drops the locale at the display boundary. `src/hooks/useCurrency.ts:18` has another `en-US` grouping path, including an explicit precision override at `:52`. |
| Absolute dates | `src/lib/utils/date-format.ts:50` and `:72` use `en-US`. `formatTenantDate` at `:205` assembles five date patterns using host-local getters. `formatTenantDateTime` at `:244` uses English time formatting. `src/hooks/useDateFormat.ts:16` exposes `fDate`, `fDateTime`, `dateFormat` and `timeFormat`. `src/app/c/[slug]/layout.tsx:156` supplies tenant date and clock preferences. The stored tenant timezone is available at `src/lib/db/schema.ts:318`. |
| Relative time | The three unlocalized `formatDistanceToNow` calls are `src/components/ui/document-comments.tsx:255`, `src/components/ui/timeline.tsx:107` and `src/components/ui/timeline.tsx:354`. The last one is the separate `ActivityList` path. `src/lib/utils/date-format.ts:119` also fixes relative wording to English. `src/app/c/[slug]/activity-log/page.tsx:423` already passes a reference time, but constructs it per entry. |
| Work already done in 2.6 | `src/components/notifications/NotificationLogTable.tsx:109` now uses locale-aware `formatDistance` with an explicit clock. `src/components/account/relative-time.ts:22` accepts `now` and switches to an absolute date at seven days. Its minute, hour and day branches pass `String(count)` as display text. Preserve the cutoff and cover the selected digits. Account inbox, chat and sys-control still have independent implementations at `src/app/account/messages/page.tsx:71`, `src/components/chat/ConversationList.tsx:8` and `src/app/sys-control/(protected)/messages/MessagesClient.tsx:50`. |
| Visible values beyond the native-call search | `src/app/c/[slug]/sales/page.tsx:132` uses the shared date hook. `src/app/c/[slug]/stock-transfers/[id]/page.tsx:160` formats locally. The ledger renders a posting date at `src/app/c/[slug]/accounting/general-ledger/page.tsx:273`. `src/app/c/[slug]/accounting/payment-requests/page.tsx:20` imports date-fns `format`. `src/app/c/[slug]/accounting/reports/balance-sheet/page.tsx:48` builds a percent string. `src/components/ui/pagination.tsx:117` formats three counts. `src/components/workspace/charts/BarChart.tsx:108` builds English `M` and `K` labels. Trace these display paths as well as raw calls. |
| Print and receipts | The seven shared print templates contain 20 native calls. `src/components/print/PrintPreview.tsx:69` already snapshots locale and title. `src/hooks/usePrint.ts:72` and `:116` resolve direct-print locale. `src/components/print/templates/ReceiptTemplate.tsx:85` still fixes the date to English. `src/app/c/[slug]/pos/page.tsx:2744` and `:2789` build a separate receipt with amounts and a host-default timestamp. `src/components/print/templates/PurchaseInvoiceTemplate.tsx:97` computes a displayed balance by subtracting parsed floats. |
| SMS and email | `src/lib/notifications/recipient-locale.ts:14` documents the recipient precedence. `src/lib/notifications/auto-trigger.ts:111` resolves it and `:123` passes it into rendering. `src/lib/notifications/templates/renderer.ts:74` formats current date and time, `:159` formats an appointment date and `:193`–`:202` parse stored decimal strings for sale amounts and balance due. `src/lib/notifications/templates/preview.ts:39`–`:52` mixes sample amounts, literal English dates and fixed English locales. Both preview and delivery need the same value formatter. |
| Display versus operational use | `src/lib/workspace/metrics.ts:242` and `:382` construct English chart labels on the server. By contrast, `src/app/api/appointments/route.ts:28` derives a timezone offset, `src/lib/branches/timezone.ts:14` validates a zone, and `src/lib/payments/gateways/tenant-sale-payment.ts:619` produces a payment-side date. The legacy dashboard layout redirects at `src/app/(dashboard)/layout.tsx:35`. Check imports from live routes before classifying a legacy file as unreachable. |

## Design

### One formatting layer, explicit context

Implement one framework-independent formatter factory under `src/i18n`, with a thin client hook and a server entry point. The factory accepts an `AppLocale`, output channel, applicable date and clock preferences, and an explicit display timezone. It derives formatting tags from `intlLocaleOf`. Keep the translation provider, dictionary lookup and `<html lang>` on `ar` or `en`.

| Entry point | Locale and context | Required behavior |
|---|---|---|
| Client screen | The hook reads `useLocale()` from the active provider. Tenant screens read existing company settings. | Return formatters for counts, quantities, percentages, money, civil dates, times, timestamps and relative times. Rebuild when the language or relevant preference changes. Keep `useDateFormat` and `useCurrency` as compatible entry points. |
| Server component or route producing human-readable output | Use the existing request resolver through `getLocale()`. Pass the authorized tenant or document settings already available to the caller. | Call the same factory. Where a route also serves integrations, format at the first-party display boundary or use an explicit compatible display representation. Keep raw fields, types and legacy responses stable. Locale-dependent cached results must include the formatting context in their cache key. |
| Print or direct receipt | Capture the screen locale when preview opens or direct print starts. Capture the display settings needed to reproduce that document. | Compose values under the captured context before creating HTML. Preview, iframe and popup consume the same result. A new print action captures a new context. This applies to both the shared templates and inline POS HTML. |
| Notification and sample preview | Delivery uses the verified recipient preference, then the validated self-service flow locale where applicable, then `ar`. Preview uses its explicit preview locale. | Pass locale, channel, timezone and a single reference time into variable construction. A queued job must work without request cookies. Resolve each recipient independently. Preserve tenant-authored template text, token names, explicit caller-supplied text and sent history. |

### Value contracts

- **Counts, quantities and percentages.** Give each display a semantic formatter. Counts are integers. Quantities keep their domain precision. Distinguish an existing percentage in points (`12.5`) from a ratio (`0.125`) so the display reads 12.5 percent exactly once. Use localized compact notation only where the chart already abbreviates. Pass raw counts into ICU plural selection and formatted text into display placeholders where required. Keep sort keys, chart points, pagination indexes and form values numeric or canonical.
- **Money.** Pass canonical decimal strings and the actual currency into `src/lib/money`. Extend only its presentation options where required for digits or grouping. Preserve existing `symbol` behavior, including amount-only cells whose heading already supplies the currency. For Arabic-Indic output, render the whole and fraction with the same digit system, including trailing zeros. Keep rounding, sign and zero handling in the money module. Never pass an amount through `Number`, `parseFloat`, `toFixed`, or an `Intl` currency formatter to produce its display. Where a print or notification balance currently uses float subtraction, use the authoritative balance or existing `subMoney` with the same operands and business rule. A KWD amount always shows three decimals, including a negative refund and zero. Keep legacy helper signatures and explicit-precision compatibility for other callers. Migrate any KWD amount caller that requests fewer than three decimals.
- **Civil dates, wall times and instants.** Accept these as distinct inputs. A posting date or appointment day such as `2026-01-02` must stay January 2 in every zone. Validate its components and format them as a calendar day. A stored appointment time such as `09:05` stays at that wall time. An instant with `Z` or an offset uses the applicable display zone. Preserve the supported tenant patterns `DD/MM/YYYY`, `MM/DD/YYYY`, `YYYY-MM-DD`, `DD.MM.YYYY` and `YYYY/MM/DD` according to D4. Use localized parts for month names, digits and day periods. Missing or invalid values keep the caller’s established placeholder, such as `-` in a table or an empty notification variable.
- **Relative time.** Require `relativeTime(value, now)` at the formatting boundary. The next-intl client form can use `format.relativeTime(value, { now, numberingSystem })`. Supply `unit` where a surface has an existing unit policy. Obtain one clock value per rendered list or document, share the initial reference between server render and hydration, and inject a fixed reference in tests. Keep established cutoffs such as the account header’s seven-day fallback. Preserve elapsed-duration and expiry calculations separately.
- **Messages and direction.** `src/i18n/messages.ts:35` remains the namespace registry. Prefer existing messages and native locale data. If a sentence needs a changed placeholder, update the two owning domain files together and verify identical nested keys and compatible ICU arguments. Never edit the `common` or `nav` namespace in either language. Isolate mixed-direction amount/code runs in markup. Keep OTPs, barcodes, document numbers, phone numbers, URLs, and provider identifiers verbatim.

### UI compatibility

On each touched screen, migrate the handwritten interactive components it uses to the corresponding `ui-sdk` primitives. Preserve public exports, props, refs, callbacks, keyboard behavior, accessible names and focus return. Reuse existing wrappers so their callers keep working. Consult `.agents/skills/ui-sdk/SKILL.md` and `node_modules/@ui-sdk/react/docs/llms.txt` before selecting primitives. Keep semantic tables and print markup suitable for their output medium.

## Owner decisions

Option 1 in each row is the recommendation. Record the owner’s selections before changing affected output expectations. D1 and D2 are separate choices.

| Decision | Option 1 — recommended | Other options and consequences |
|---|---|---|
| **D1 · Digits in Arabic UI** | **Retain Latin digits** using `ar-KW-u-nu-latn`, e.g. `1,234.500`. This carries forward the foundation decision and makes amounts easy to compare with terminals. Arabic month names, units and relative phrases still use Arabic. | **Use Arabic-Indic digits**, e.g. `١٬٢٣٤٫٥٠٠`. Set the numbering system explicitly to `arab`. Whole amounts, fractions, percentages, dates and relative counts must all follow it. Update the current Latin-digit expectation at `src/i18n/__tests__/config.test.ts:25`. |
| **D2 · Digits on printouts, receipts, SMS and email** | **Use D1 for all four Arabic channels.** A customer can compare the same amount across UI, receipt and message. English retains Latin digits. | **Use Latin digits on all four output channels**, which simplifies copying and terminal comparison if D1 selects Arabic-Indic. Or **specify exceptions per channel**, e.g. Latin for thermal receipts and SMS, D1 for full-page print and email. Record all four choices explicitly and test each exception. OTPs and identifiers stay literal under every option. |
| **D3 · Calendar** | **Display Gregorian dates in both languages.** Accounting, stock and appointment dates remain directly comparable with their source records. | **Display Hijri in Arabic**, specifying the calendar variant and applicable channels, or **show Gregorian plus Hijri**. The latter consumes extra receipt and table space. Either choice needs conversion fixtures at month and year boundaries. All options keep stored business dates Gregorian. |
| **D4 · Numeric date order and clock** | **Honor the tenant’s stored date pattern and `12h`/`24h` choice** wherever tenant context applies. Use the language’s date order and clock convention on surfaces without that context. This preserves configured document and register behavior. | **Use locale-native order and clock everywhere**, which changes how existing tenant settings affect these surfaces. Or **standardize operational documents on one named pattern**, with locale-native UI. Specify the exact pattern and documents for that exception. |
| **D5 · Grouping on receipts** | **Group displayed amounts**, including 58 mm and 80 mm receipts. A grouped `1,234.500` reads like the corresponding screen total. Test the largest supported amount at both widths. | **Disable grouping on thermal receipts only**, giving `1234.500` in Latin digits and saving paper width. Or **disable grouping on all receipts** for uniform reconciliation copies. Each choice preserves the decimal separator and all three KWD fraction digits. |
| **D6 · Zone for timestamps without an explicit document zone** | **Use the existing tenant timezone for tenant business output**, respecting an already-defined event or branch zone. Use `Asia/Kuwait` as a deterministic fallback where POSPAY has no applicable setting. Expose the effective zone through existing context when needed. | **Use a viewer-local zone on personal screens**, retaining the business zone on documents and deliveries. The same instant can then show different dates on screen and paper, and server rendering needs a known viewer zone or a deliberate client update. Civil dates and stored wall times are unaffected. |


### Owner answers — 2026-12-11

All six decisions: option 1 (recommended), confirmed by the owner via PM cards.

- **D1:** Latin digits in the Arabic UI (`ar-KW-u-nu-latn`).
- **D2:** printouts, receipts, SMS and email follow D1.
- **D3:** Gregorian only, in both languages.
- **D4:** tenant's stored date pattern and 12h/24h; fallback to the language convention.
- **D5:** group amounts on all receipts, including 58 mm and 80 mm; test the largest amount at both widths.
- **D6:** tenant/branch business timezone; fallback `Asia/Kuwait`.

## Parts

`T` below means `src/app/c/[slug]` and `C` means `src/components`. Paths name existing integration points. The formatter factory and hook are proposed additions. For broad route families, deliver one listed workflow or report family per review batch. Assign shared files once, particularly `T/pos/page.tsx`, which owns both the register and its inline receipt.

| Part | Files and delivery boundary | Tests and acceptance |
|---|---|---|
| **2.7a · Formatting foundation** | `src/i18n/config.ts`, `src/i18n/request.ts`, `C/i18n/AppIntlProvider.tsx`, `C/providers/CompanyContextProvider.tsx`, `T/layout.tsx` and `src/lib/utils/date-format.ts`. Add the pure factory and thin adapters. Wire approved locale, channel, date, clock and zone options. | Pure tests with explicit settings and clock, plus `renderWithIntl` against the same inputs. Client and server agree for each locale. Cookie/account precedence, request isolation, provider locale and legacy helper exports pass. |
| **2.7b · Exact currency** | `src/lib/money/format.ts`, `src/lib/utils/money-values.ts` and `src/hooks/useCurrency.ts`. Route display formatting through the money module. Check the distinct import-currency formatter at `src/lib/dealership/import-currencies.ts:150` and retain its existing currency scale. | Extend `src/lib/money/__tests__/format.test.ts` and `src/hooks/__tests__/useCurrency.test.tsx`. Cover digits, grouping, signs, zero, one fil, maximum size, symbol/code/amount-only, an existing two-decimal currency and plain serialization. |
| **2.7c · Dates and activity** | Adapt `src/hooks/useDateFormat.ts`. Migrate `C/ui/document-comments.tsx`, both render paths in `C/ui/timeline.tsx` and `T/activity-log/page.tsx`. Follow with `C/account/relative-time.ts`, `C/notifications/NotificationLogTable.tsx` and their live consumers. | Extend `C/ui/__tests__/document-comments.test.tsx` and `C/ui/__tests__/timeline.test.tsx`. Assert past/future wording in both languages, a single fixed reference, the seven-day cutoff and localized absolute fallback. All three `formatDistanceToNow` calls are removed. |
| **2.7d · Sales, service and POS** | Separate batches for `T/sales`, `T/work-orders`, and `T/pos` with `C/pos`. The POS batch also owns the inline receipt in `T/pos/page.tsx`. Follow live callers into restaurant, layaways, estimates, customer and vehicle displays. | Exercise sale, refund, shift close and receipt reprint. Extend `T/pos/__tests__/receipt-i18n.test.tsx`. The same transaction shows the exact total on screen and receipt, with only approved channel differences. |
| **2.7e · Inventory and purchasing** | Start with `T/stock-transfers`, `C/modals/StockTransferDetailModal.tsx` and `T/stock-movements`. Separate batches cover items and serials, counts and stock takes, supplier documents and purchases. Include displayed barcode-label prices while preserving encoded data. | Test a transfer across midnight, a fractional quantity, a supplier price and an unchanged serial/barcode. Check list, detail and modal values against the same fixture. |
| **2.7f · Accounting, reports and staff** | Start with `T/accounting/general-ledger`, `T/accounting/payment-requests` and `T/accounting/audit`. Deliver report families under `T/accounting/reports` separately, then staff, commissions, advances and payroll displays. Include date-fns patterns, percent interpolation and `displayMoney` callers missed by the native-call search. | Extend `C/reports/__tests__/report-i18n.test.tsx`. Assert a posting day, negative balance, percent, KWD payslip amount and audit timestamp. Filters, sort order, report totals, exported values and legacy audit responses retain their contracts. |
| **2.7g · Shared and remaining live screens** | Separate shared pagination and grids, workspace charts and cards, then settings, dealership, account and sys-control display batches. Entry points include `C/ui/pagination.tsx`, `C/workspace/blocks/NumberCardBlock.tsx`, `src/lib/workspace/metrics.ts`, `src/app/api/workspace/chart-data/route.ts`, `src/app/account/messages/page.tsx` and `C/chat/ConversationList.tsx`. Trace settings, file viewers, appointments and other live consumers from the inventory. | Test grouped pagination, chart labels and tooltips, account/chat relative times and timezone-aware appointments. Localize server-produced chart labels while retaining raw order, values and legacy response compatibility. Verify legacy dashboard redirects and any live imports from that tree. |
| **2.7h · Shared print** | `C/print/PrintPreview.tsx`, `C/print/templates/document-labels.ts`, the seven templates in `C/print/templates`, `src/hooks/usePrint.ts` and `src/lib/print/print-executor.ts`. Exercise live previews from `T/work-orders/[id]/page.tsx` and `T/insurance-estimates/[id]/page.tsx`. | Extend `C/print/__tests__/templates.test.tsx`, `C/print/__tests__/PrintPreview.test.tsx` and `src/lib/print/__tests__/print-executor.test.ts`. Preview → language switch → print retains the open document’s formatting. Reopening captures the new language. Direct print, iframe and popup agree. |
| **2.7i · SMS and email** | `src/lib/notifications/templates/renderer.ts`, `src/lib/notifications/templates/preview.ts`, `src/lib/notifications/auto-trigger.ts`, `src/app/api/send-notification/route.ts` and product-authored delivery paths. Use the verified recipient locale and format sample date literals from typed fixtures. | Extend `src/lib/notifications/templates/__tests__/preview-parity.test.ts` and `src/lib/notifications/__tests__/recipient-locale.test.ts`. Cover Arabic and English recipients under an opposite-language operator, manual-address fallback, appointment wall time, exact sale balance and unchanged OTP/token values. Use mocked transport. |
| **2.7j · Coverage and integration** | Reconcile every inventory row against the delivery head. For each remaining raw call, record its location and actual use in the review brief: approved formatter internals, machine contract, test fixture, unreachable route, or display still requiring migration. Also follow `fDate`, `fDateTime`, `fCurrency`, `displayMoney`, JSX interpolation, date-fns and `toFixed` in touched journeys. | No unexplained user-visible host-default or fixed-English formatting remains. Both-language screenshots, output fixtures, namespace parity and all pipeline gates pass. |

## Test plan

1. **Locale and clock.** Run Jest component tests with `renderWithIntl(ui, { locale: 'ar' })` and `{ locale: 'en' }` from `src/test-utils/intl.tsx:31`. It defaults to English and fixes `Asia/Kuwait`, so explicitly exercise another zone in formatter tests. Freeze `now` at `2026-01-02T09:00:00Z`. Test three minutes before, three minutes after, just now, the existing absolute fallback thresholds and invalid input. Switch the language on the same route and assert recomputation without changing the source data.
2. **Money and ordinary numbers.** Use decimal strings `0.000`, `0.001`, `12.500`, `-1234.500` and `9999999999999.999` KWD. Verify the complete whole part, all three fractional digits, sign, separator, prefix and approved grouping. For an Arabic-Indic policy, assert `١٬٢٣٤٫٥٠٠` for grouped `1234.500` with no prefix. Exercise both digit policies directly in unit fixtures even though production selects one. Verify non-money zero, plural counts, fractional quantities and `12.5%`. Test canonical input, CSV and API values separately.
3. **Dates and zones.** Use the civil date `2026-01-02`, wall time `09:05`, leap day `2024-02-29` and instant `2026-01-01T21:05:00Z`. The instant is January 2 in Kuwait and January 1 in UTC. The civil date stays January 2 in both zones and west of UTC. Cover the five tenant date patterns, both clock settings, localized month/day-period text, missing values and invalid dates.
4. **Screen, print and delivery parity.** Use the same document data for a detail view, POS receipt, shared print preview and notification. Assert values per approved channel policy. Cover 58 mm and 80 mm thermal output and A4. Open a preview, change the UI language and print it. Send a simulated batch to two recipients with different language preferences. Assert the formatted text and original machine values independently.
5. **Responsive and accessibility evidence.** Capture **390, 820, 1024 and 1440 CSS px in Arabic RTL and English LTR** for each changed screen family. Include a dense ledger, stock table, POS total and refund, activity list, settings log and print preview. Use a long amount, date and identifier in the same row. Assert `document.documentElement.scrollWidth <= document.documentElement.clientWidth`. On a wide table, scroll the table container to reach the last column while the page stays still. Check signs, decimal tails and currency codes visually. Verify keyboard controls, focus return, logical alignment and existing 44 × 44 px touch targets below 1280 px.
6. **Integration gates.** Verify identical recursive Arabic and English key sets, ICU argument parity and zero diff in either language’s `common` or `nav` file. Follow `docs/pospay/PIPELINE.md`, including the money plan critique, independent tests, read-only review and findings debate. Run `npx tsc --noEmit --incremental false -p .`, `npx eslint .`, `npm run validate:migrations` and `npx jest --ci`. Run database-backed tests on PGlite only.

## Risks

| Risk | Control |
|---|---|
| A large amount loses one fil before the formatter receives it. | Trace the value to its decimal source. Use exact existing money helpers for display balances and compare the largest supported fixture end to end. Padding a rounded float to three places cannot recover the lost fil. |
| Arabic digits change in the whole part but remain ASCII after the decimal or inside a relative phrase. | Test complete signed amounts and complete relative phrases. Apply numbering policy to both the money helper and relative formatter. |
| A locale or timezone switch changes a posting day, appointment slot, stock rule or payment date. | Separate civil dates, wall times and instants at the call site. Preserve operational formatters and assert machine values alongside human output. |
| Preview, hydration, cache reuse or batch delivery applies another person’s formatting. | Snapshot print context, supply a shared initial clock, resolve recipients independently and key locale-sensitive output by context. Test opposing locales in the same run. |
| A broad search changes legacy API prose, AI prompts or redirect-only copies while missing a live local formatter. | Follow each value to its consumer. Review route imports, display wrappers, inline HTML and message placeholders. Keep a disposition for remaining calls at the implementation head. |
| Correct text clips on thermal paper or changes visual order in RTL. | Use actual paper widths and mixed-direction fixtures. Inspect the sign, fraction, currency and final table column at every required viewport. |

## Out of scope

- Locale routing, new languages, framework upgrades, a new language preference, tenant-wide UI redesign or a general translation sweep.
- Changes to financial calculations, stored precision, tax, FX, ledger posting, currency selection, payment protocols, serialized money, import/export schemas, scheduling rules or report-period boundaries.
- Formatting OTPs, phone numbers, barcodes, SKUs, document numbers, URLs, filenames, machine timestamps or provider payloads as ordinary numbers. Tenant-authored text and already-sent messages remain historical data.
- Landing-site localization, rewriting AI prompts or model-generated prose, and rewriting unreachable legacy pages solely because they contain search hits. Product-authored values displayed by a live app surface remain in scope.
- Database migration, backfill or per-user formatting settings. Existing locale and tenant settings suffice. If implementation uncovers an unavoidable schema dependency, document its reason and proposed migration as `<MIGRATION_NUMBER>` for owner review before assigning a number.