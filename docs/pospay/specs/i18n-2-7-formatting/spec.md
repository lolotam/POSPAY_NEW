# Station 2.7 — Numbers, dates, relative times and currency in Arabic and English

**Feature branch**: `feat/i18n-2-7-formatting`  
**Created**: 2026-12-11  
**Updated**: 2026-12-12  
**Status**: Station design complete under the PM4 routing decision (K3 ratified in constitution 1.1.0).  
**Plan**: [plan.md](./plan.md)  
**Tasks**: [tasks.md](./tasks.md)

## Goal

A cashier, accountant or customer can read the same transaction on screen, on a receipt and in a notification in the appropriate language. An amount of `1234.500` KWD keeps all three decimal places. A posting date keeps its business day. A comment written three minutes ago reads naturally in Arabic or English.

The station changes presentation. Currency behavior, stored amounts, document identifiers, date values, report periods, API contracts and the language-selection rules established in 2.6 retain their existing meaning.

The dated decisions below are binding for this station.

## Decision register

This register is the authoritative record of the station's owner and PM decisions. The implementation plan and tasks apply these decisions by identifier.

### Owner decisions

The owner selected option 1 on all six decision cards.

| ID | Decision | Binding answer | Authority |
|---|---|---|---|
| D1 | Digits in Arabic UI | Retain Latin digits using `ar-KW-u-nu-latn`. An amount-only KWD value reads `1,234.500`. Arabic month names, units and relative phrases remain Arabic. English uses `en-US`. | owner (card) 2026-12-11 |
| D2 | Digits on printouts, receipts, SMS and email | Apply D1 to all four channels. English also retains Latin digits. OTPs, identifiers and caller-supplied literal text remain unchanged. | owner (card) 2026-12-11 |
| D3 | Calendar | Display Gregorian dates in both languages and every channel. Preserve stored Gregorian business dates. | owner (card) 2026-12-11 |
| D4 | Numeric date order and clock | Honor the tenant's existing date pattern and `12h` or `24h` setting wherever tenant context applies. Use language conventions when the corresponding setting is absent or invalid or no tenant context applies. | owner (card) 2026-12-11 |
| D5 | Grouping on receipts | Group displayed amounts on all receipts, including 58 mm and 80 mm thermal receipts. Verify maximum supported amounts at both widths. | owner (card) 2026-12-11 |
| D6 | Business timezone | Respect the applicable document, event or branch business timezone and the tenant timezone. Use `Asia/Kuwait` as the deterministic fallback. PM5 defines the exact precedence and aggregate-report rule. | owner (card) 2026-12-11 |

### PM decisions

| ID | Decision | Binding answer | Authority |
|---|---|---|---|
| PM1 | Pre-constitution specification location | Station 2.7 was specified on 2026-12-11. Retain `docs/pospay/specs/i18n-2-7-formatting/` as its approved pre-constitution exception. Keep `.specify/feature.json` pointing to this directory. The normal `specs/NNN-<station>/` convention continues to apply to new stations. | PM (owner-delegated) 2026-12-12 |
| PM2 | Currency behavior and three-decimal storage | Apply owner item K1. Store monetary amounts at scale 3 and preserve existing half-up rounding to the currency's minor unit. KWD, BHD and OMR use three minor digits. SAR, AED and QAR use two. Preserve the existing storage preparation, calculations, plain serialization and display behavior defined by `src/lib/money/currencies.ts`, `src/lib/money/money.ts` and the merged `money-3dp` decisions. Test current storage, calculation and display outputs independently for all six currencies, including non-zero third-decimal inputs. Station 2.7 asserts no financial behavior change. A separate payments ticket opens only if the owner rejects K1. | PM (owner-delegated), applying owner item K1, 2026-12-12 |
| PM3 | Dealership import currencies | Non-GCC dealership import currencies are pre-existing code outside Station 2.7. This station neither approves nor changes them. Leave their implementation, callers, calculations, formatting, scales, serialization and existing data untouched. Operating currencies remain GCC-only. Record a backlog ticket for the PM requesting an explicit constitutional exception through the owner's decision process. No exception is granted by this station. | PM (owner-delegated) 2026-12-12 |
| PM4 | Implementation and independent heavy review | Interim decision (K3 ratified in constitution 1.1.0): Codex sol, then a debate by a model outside the implementer's family. MiniMax M3.1 Flash (`minimax/MiniMax-M3.1-Flash` through `mcode-delegate`, high effort) implements and performs implementation fixes under the pipeline default. Gemini hydrogen 4 writes independent tests. Heavy local review uses read-only Codex sol (`gpt-6.2-sol` through `codex-delegate`) followed by independent read-only Gemini carbon 4 debate (`gemini-4-carbon-high` through the agy debate route). Both reviewers are outside the MiniMax implementation family. The previous Codex implementation assignment is withdrawn. Record the substitution of carbon for the literal M4 debate requirement as a documented Principle VII deviation in `plan.md` — Complexity Tracking. Preserve review-round limits, GitHub Codex bot review and PM merge responsibilities. | PM (interim (K3 ratified in constitution 1.1.0)) 2026-12-12 |
| PM5 | Timezone precedence | For ordinary timestamp presentation, use the first valid applicable zone in this order — document/event, authorized branch, tenant, `Asia/Kuwait`. Skip missing, empty or invalid zone values at each level. Multi-branch reports use the tenant timezone for the entire report, falling back directly to `Asia/Kuwait` when necessary. Civil dates and wall times are unaffected. | PM (owner-delegated) 2026-12-12 |
| PM6 | Touch targets | Require interactive targets of at least 44 × 44 CSS px at viewport widths below 1280 CSS px. This includes the required 390, 820 and 1024 px checks. | PM (owner-delegated) 2026-12-12 |

### Decision scope

D1–D6 and PM1–PM6 establish the Station 2.7 design. PM4 is the interim station routing decision (K3 ratified in constitution 1.1.0).

PM1 documents the approved pre-constitution specification location. PM2 preserves the financial behavior established by the merged `money-3dp` decisions and applies owner item K1. PM3 excludes pre-existing non-GCC dealership import code from this station without approving it.

PM4 maintains independent implementation, testing, review and debate. Its carbon debate assignment departs from Principle VII's literal M4 debate text. The plan records that deviation explicitly. The interim decision does not amend the repository-wide constitution or establish a general exception for other stations.

The previous assignment of Codex sol to implementation and implementation fixes is withdrawn. Codex sol performs review.

A newly discovered requirement that changes product behavior, financial semantics or persisted data follows the normal decision process independently.

If subsequent analysis identifies a genuine conflict beyond the documented interim decision, the lead may reopen the conflicting decision through the PM and owner authority under T008. Record the resolution before proceeding with the affected implementation.

## Current state with evidence

The original inventory was taken from the `i18n-2-6` working tree at HEAD `091752d2bb60`, including local changes present during inspection. The implementation plan records a subsequent inventory at `447413e25b20c12733af33403a39c0773dc7b8ba`. Refresh the executable inventory against the actual implementation base and reconcile it again at delivery.

The original brief names Next.js 15. This checkout declares `next: ^16.4.6` and `next-intl: ^4.16.3`. The design uses the existing App Router and request provider without a framework upgrade.

### Scope inherited from earlier stations

| Source | Work assigned to 2.7 |
|---|---|
| `docs/pospay/specs/i18n-2-3-sales-pos.md:51` and `:206` | Adopt formatters on sales and POS surfaces while retaining money and date contracts. Close A3, the English relative-time remnant in comments and activity. |
| `docs/pospay/specs/i18n-2-4-inventory-purchases.md:3` and `:22` | Cover inventory and purchasing values, including shared document activity. |
| `docs/pospay/specs/i18n-2-5-staff-accounting-reports.md:21` and `:45` | Format staff, accounting and report values, including inventory reports rendered by the accounting shell. |
| `docs/pospay/specs/i18n-2-6-settings-registration-print.md:23` | Take ownership of digits, precision display, currency presentation and date strings. Preserve the confirmed screen, recipient and print locale rules. |
| `docs/pospay/specs/i18n-foundation.md:254` | Retain the Latin-digit policy confirmed by D1 and D2. |

### Original call-site inventory

Counts are executable calls and constructor expressions under `src`, counted by occurrence with the installed TypeScript parser. Two calls on one line count twice. Imports, declarations, examples in comments and tests outside `src` are excluded. Tests under `src` have their own row. `formatDate` includes local functions of that name. A helper invocation and a native call inside its implementation are separate entries.

| Area | `toLocaleString` | `toLocaleDateString` | `toLocaleTimeString` | `Intl.NumberFormat` | `Intl.DateTimeFormat` | `formatDate` | `useDateFormat` | `formatDistanceToNow` |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Tenant routes, `src/app/c` | 45 | 62 | 5 | 0 | 2 | 51 | 9 | 0 |
| Legacy `src/app/(dashboard)` | 37 | 36 | 6 | 0 | 1 | 40 | 0 | 0 |
| Account routes | 2 | 15 | 4 | 0 | 0 | 8 | 0 | 0 |
| Sys-control routes | 6 | 20 | 5 | 0 | 0 | 5 | 0 | 0 |
| API routes | 5 | 0 | 1 | 0 | 3 | 0 | 0 | 0 |
| Shared components except print | 38 | 14 | 6 | 0 | 0 | 0 | 0 | 0 |
| Print components | 15 | 5 | 0 | 0 | 0 | 6 | 0 | 0 |
| Hooks | 0 | 0 | 0 | 1 | 0 | 0 | 0 | 0 |
| `src/lib/notifications` | 0 | 2 | 2 | 0 | 0 | 5 | 0 | 0 |
| `src/lib/ai` | 32 | 1 | 0 | 0 | 0 | 0 | 0 | 0 |
| Other `src/lib` | 2 | 3 | 2 | 3 | 3 | 2 | 0 | 0 |
| Tests under `src` | 1 | 2 | 3 | 2 | 0 | 0 | 0 | 0 |
| **Total from original inventory** | **183** | **160** | **34** | **6** | **9** | **129** | **9** | **3** |

The original inventory recorded 392 direct native formatting calls and 141 calls to the three named helpers across 203 distinct files. Shared components include the twelve original `formatDate` calls and three original `formatDistanceToNow` calls identified by the source inspection. The refreshed planning inventory in `plan.md` is the subsequent baseline for implementation.

Use these searches for discovery. The second search also finds declarations and comments, which the executable inventory excludes.

```sh
rg -n -U -o '\b(?:toLocaleString|toLocaleDateString|toLocaleTimeString|Intl\.NumberFormat|Intl\.DateTimeFormat)\s*\(' src
rg -n -U '\b(?:formatDate|useDateFormat|formatDistanceToNow)\s*\(' src
```

### Findings that determine the implementation

| Area | Evidence and consequence |
|---|---|
| Locale resolution | `src/i18n/config.ts`, `src/i18n/request.ts`, `src/components/i18n/AppIntlProvider.tsx` and `src/i18n/global.d.ts` define the Arabic default, `pp_locale`, formatting tags and application locale types. A bare provider locale does not convey the Arabic numbering-system override. |
| Exact money | `src/lib/money/format.ts` groups the whole part as `BigInt` and appends the original ASCII fraction. Explicit Arabic-Indic formatting can consequently produce mixed digits. `src/lib/utils/money-values.ts` and `src/hooks/useCurrency.ts` contain separate presentation paths. Preserve the currency contracts in PM2. |
| Currency precision | `src/lib/money/currencies.ts` defines three minor digits for KWD, BHD and OMR and two for SAR, AED and QAR. `src/lib/money/money.ts` prepares values for scale-3 storage using currency-aware half-up rounding. `subMoney` returns the difference at the currency's precision. `src/lib/money/format.ts` preserves established display and plain serialization behavior. These are the K1 characterization targets. |
| Prior financial decisions | `docs/pospay/specs/money-3dp/spec.md` records the six supported currencies, their minor digits and half-up rounding before storage. Its US2 acceptance scenarios, FR-006 and FR-016 establish the existing precision contract. |
| Absolute dates | `src/lib/utils/date-format.ts` contains fixed-English output and host-local date access. `src/hooks/useDateFormat.ts` exposes existing date and clock contracts. `src/app/c/[slug]/layout.tsx` supplies date and clock settings. `src/lib/db/schema.ts` contains tenant and branch timezone settings. |
| Relative time | The three original unlocalized `formatDistanceToNow` calls are in `src/components/ui/document-comments.tsx` and both rendering paths of `src/components/ui/timeline.tsx`, including `ActivityList`. `src/app/c/[slug]/activity-log/page.tsx` constructs reference times per entry. |
| Work already done in 2.6 | `src/components/notifications/NotificationLogTable.tsx` uses locale-aware distance formatting with an explicit clock. `src/components/account/relative-time.ts` has a seven-day absolute fallback. Account inbox, chat and sys-control have independent consumers that require consistent treatment. |
| Additional visible values | Sales date hooks, transfer details, ledger posting dates, payment-request date-fns calls, report percentages, pagination counts and workspace chart abbreviations require semantic classification beyond native-call searches. |
| POS daily summary | `src/app/c/[slug]/pos/daily-summary/page.tsx` formats shift opening and closing instants through `toLocaleTimeString([])`. It reads `branchId` through `useSelectedBranch(company?.tenantId)`. `src/app/api/pos-daily-summary/route.ts` already authorizes that selection through `resolveBranchFilter` inside `withTenant`. The authoritative setting is `branches.timezone` in `src/lib/db/schema.ts`. Load it in that authorized summary request and refresh it with the selected branch. |
| Branch selection | `src/hooks/useSelectedBranch.ts` stores the selection per tenant. `src/components/layout/BranchSwitcher.tsx` loads names and identifiers through `src/app/api/branches/options/route.ts`. Neither currently provides the selected timezone. `GET /api/branches` is a management route with separate permissions and cannot be assumed available to a POS user. |
| Print and receipts | The seven shared templates, `PrintPreview`, `usePrint`, the print executor and the separate POS inline receipt have distinct output paths. `PurchaseInvoiceTemplate.tsx` currently subtracts parsed floats for a displayed balance. |
| SMS and email | `recipient-locale.ts`, `auto-trigger.ts`, `templates/renderer.ts`, `templates/preview.ts` and `src/app/api/send-notification/route.ts` participate in recipient and value resolution. The renderer parses sale decimal strings as floats. Preview and delivery must share formatting semantics. |
| Operational boundaries | Workspace chart labels are user-visible. Appointment timezone-offset calculation, timezone validation and payment-side dates are operational uses. The legacy dashboard redirects, but live imports must be checked before excluding any file. |

## User scenarios and testing

### US1 — Exact currency presentation (P1)

A cashier can read the correct amount, sign, grouping, currency and fractional digits in Arabic and English.

**Independent test**: Render the complete monetary fixture matrix through the pure formatter, existing money helpers and React hook. Compare complete strings with the expected currency contract and separately assert the canonical inputs, stored values, computed values and serialized outputs.

Acceptance scenarios:

1. A sale of `1234.500` KWD displays `1,234.500` in an amount-only cell in either language.
2. A refund of `-1234.500` KWD retains the sign, grouping and three fractional digits.
3. One fil and zero display as `0.001` and `0.000`.
4. Existing currency-specific display scale, prefix, explicit-precision and plain serialization behavior is preserved under PM2.
5. A precision-sensitive decimal reaches the presentation boundary without floating-point loss.
6. For KWD, BHD and OMR, `toDbAmount('1234.567', currency, { integerDigits: 11 })` returns `1234.567` and `subMoney('1234.567', '0.001', currency)` returns `1234.566`.
7. For SAR, AED and QAR, the same calls return `1234.570` and `1234.57` respectively. These are intended K1 outputs.
8. Actual scale-3 persistence and existing calculation results remain unchanged by presentation. Display tests independently verify the approved currency scales.
9. An introduced regression fails the affected check and is corrected within scope. A payments-policy ticket opens only if the owner rejects K1.

### US2 — Dates and activity (P1)

A user can interpret Gregorian business dates, appointment times and relative activity in the applicable language and timezone.

**Independent test**: Freeze the reference time at `2026-01-02T09:00:00Z`. Exercise both languages, five tenant date patterns, two clock settings and the timezone precedence matrix.

Acceptance scenarios:

1. A posting date of `2026-01-02` stays January 2 in every timezone.
2. A stored appointment wall time of `09:05` retains its local hour and minute.
3. An instant of `2026-01-01T21:05:00Z` displays January 2 in Kuwait and January 1 in UTC.
4. A comment from three minutes ago and a future event three minutes away use localized relative wording.
5. The account's seven-day cutoff and absolute fallback remain intact.

### US3 — Sales, service and POS (P1)

Cashiers can reconcile sales, returns, shifts and inline receipts across the active language and captured print context.

**Independent test**: Use the same canonical sale through the sales list, detail, POS checkout, refund, shift close, daily summary and receipt reprint.

Acceptance requires matching exact amounts, unchanged tender and transaction semantics, readable grouped receipts at both thermal widths and preserved machine identifiers.

The daily summary must display both shift opening and closing instants using the authorized selected branch timezone under the applicable tenant clock preference and active locale.

The summary route loads the selected branch's `branches.timezone` after validating the requested branch through its existing tenant and branch scope. The page obtains the selection through `useSelectedBranch` and consumes the timezone associated with the authorized summary response.

Exercise Arabic and English, `12h` and `24h`, conflicting host and branch timezones and a branch change. On branch switch, reload the authorized summary and timezone together. Prevent a delayed response for an earlier selection from restoring its data or timezone.

When the selection is `null` or `all`, apply PM5's multi-branch rule. Use the tenant timezone consistently, including when only one branch contributes visible shifts.

Preserve the selected business date, branch filtering, source timestamps and summary totals.

### US4 — Inventory and purchasing (P2)

Inventory and purchasing users see consistent dates, quantities, supplier prices and barcode-label prices.

**Independent test**: Compare the same transfer in its list, detail and modal around a midnight boundary. Verify fractional quantities, exact supplier amounts and unchanged serial and barcode payloads.

### US5 — Accounting, reports and staff (P2)

Accountants and staff can interpret posting days, balances, report percentages, audit timestamps and payroll values without altering reporting or financial behavior.

**Independent test**: Exercise posting dates, negative balances, percentage points, ratios, salary-slip amounts and audit instants. Compare filters, sort keys, report boundaries, totals and exports with the original data.

A multi-branch report containing branches in different timezones must render all report instants using the tenant timezone. Changing branch order must not change the displayed results.

### US6 — Shared and remaining live screens (P2)

Users see consistent formatting across shared controls, workspace charts, settings, dealership screens, appointments, account messages, chat, files and sys-control.

**Independent test**: Exercise grouped pagination, editable quantities, chart labels, tooltips, appointment times and file timestamps. Verify original edit values, chart values, ordering and compatible API responses.

Dealership presentation work excludes all pre-existing non-GCC import currency paths under PM3.

### US7 — Shared print documents (P2)

A customer receives a document whose language, dates, amounts and settings match the context captured when printing began.

**Independent test**: Open a preview, switch application language and settings, print the existing preview and reopen it. Compare the original and refreshed contexts across preview, direct printing, iframe and popup execution.

### US8 — SMS and email (P2)

Recipients receive correctly formatted product-authored values in their applicable language.

**Independent test**: Compose a simulated mixed-language recipient batch under an opposite-language operator and without request cookies. Compare preview variables, outgoing content, exact balances, appointment times, tokens and machine data. Exercise the renderer, automatic trigger and manual send route independently with two tenants on PGlite.

## Functional requirements

| ID | Requirement |
|---|---|
| FR-001 | Provide one framework-independent formatting factory, a client hook, a server adapter and compatible existing public entry points. Reuse formatter instances and resolve applicable settings independently of row count. |
| FR-002 | Apply D1 and D2 across production channels. Preserve the established application, print and recipient locale-resolution rules. |
| FR-003 | Format counts, quantities, percentages and existing compact chart values according to their semantic meaning. Preserve raw ICU plural inputs and computational values. |
| FR-004 | Preserve scale-3 monetary storage and the existing currency-specific minor-unit rounding and calculation behavior under PM2 and K1. Characterize current outputs for all six GCC currencies independently of display. Preserve signs, grouping, prefix contracts and plain serialization. Display KWD amounts with three fractional digits. Leave pre-existing non-GCC dealership import currency paths untouched under PM3. |
| FR-005 | Apply Gregorian semantics, the five supported tenant date patterns, clock preferences and language fallbacks. Keep civil dates, wall times and instants distinct. |
| FR-006 | Resolve authorized timezone context according to PM5, including invalid-zone inheritance and tenant-wide multi-branch report presentation. Use the authorized `branches.timezone` source for applicable single-branch output. Refresh selected-branch context on branch changes. Isolate requests, renders, documents and recipients. |
| FR-007 | Require an explicit reference instant for relative time. Preserve established unit policies, thresholds and absolute fallbacks. |
| FR-008 | Migrate sales, service, restaurant, POS, refund, shift, daily summary and inline receipt presentation without changing transaction behavior. Apply authorized branch timezone, clock preference and locale to daily-summary shift times. Load and refresh the timezone through the authorized summary request and use the tenant timezone for aggregate selection. |
| FR-009 | Migrate inventory and purchasing displays while preserving stock semantics, exact quantities, serials and encoded labels. |
| FR-010 | Migrate accounting, financial and operational reports, audit, staff, commissions, advances and payroll displays while preserving reporting and export contracts. |
| FR-011 | Migrate shared controls, workspace, settings, dealership, account, chat, appointment and remaining live display paths, subject to PM3's explicit exclusion. |
| FR-012 | Capture a consistent print context for all seven shared templates and inline receipts. Group receipt amounts and verify every required paper width. |
| FR-013 | Use recipient-specific formatting for SMS and email, typed preview fixtures and cookie-independent background composition. Preserve authored text, direct values, tokens and historical content. |
| FR-014 | Preserve machine values, identifiers, financial calculations, APIs, operational dates, localization precedence and legacy compatibility. |
| FR-015 | Provide Arabic RTL and English LTR responsive behavior, accessible interaction and direction isolation. Inventory every component touched by the station's UI tasks, migrate each to suitable ui-sdk equivalents, preserve public contracts and document the reason wherever no suitable equivalent exists. |
| FR-016 | Maintain recursive bilingual translation-key and ICU argument parity. Keep `common` and `nav` unchanged. |
| FR-017 | Reconcile the complete executable and indirect formatting inventory against the delivery head. Exclude speculative schema, framework and unrelated changes. |
| FR-018 | Enforce tenant isolation, PGlite-only persistence testing, migration discipline, independent testing and review, required gates and safe delivery. Every review round must check all seven constitutional principles and documented deviations, with its own recorded result. Record the base SHA and reviewed diff fingerprint or tree hash before each round. Verify that the final commit matches the reviewed content or repeat review. |

## Design

### One formatting layer, explicit context

Implement one framework-independent formatter factory under `src/i18n`, with a thin client hook and a server entry point. The factory accepts an `AppLocale`, output channel, applicable date and clock preferences, effective display timezone and actual currency. A rendering operation supplies its explicit reference time.

Derive formatting tags from `intlLocaleOf`. Keep the translation provider, dictionary lookup and `<html lang>` on `ar` or `en`.

| Entry point | Locale and context | Required behavior |
|---|---|---|
| Client screen | `useLocale()` and existing authorized company settings | Return semantic formatters. Rebuild when relevant settings change. Preserve `useDateFormat` and `useCurrency` compatibility. |
| Server component or human-readable route output | Existing request resolver through `getLocale()` and authorized tenant or document settings | Use the same factory. Preserve raw fields, types and legacy integrations. Include authorization and formatting context in applicable cache identity. |
| Print or direct receipt | Capture the screen locale and effective settings when preview opens or direct printing starts | Compose values under the captured context. Preview, iframe and popup consume the same document content. A new action captures a fresh context. |
| Notification and sample preview | Verified recipient preference, applicable validated self-service locale, then Arabic. Preview uses its explicit locale. | Resolve each recipient independently. Pass locale, channel, zone and one reference time to composition. Background work must operate without request cookies. |

### Ordinary-number contracts

- Counts are integers.
- Quantities retain their domain precision.
- A percentage expressed in points, such as `12.5`, and a ratio, such as `0.125`, must both produce the intended 12.5 percent exactly once.
- Use localized compact notation only where an existing chart abbreviates its values.
- Pass raw counts to ICU plural selection. Use formatted text in display placeholders where necessary.
- Keep sort keys, chart points, pagination indexes, form values and calculation inputs numeric or canonical.

### Money contracts

Use canonical decimal strings and the actual currency at the presentation boundary. Route monetary presentation through `src/lib/money`.

Preserve:

- Three-decimal `numeric(14,3)` and `numeric(16,3)` storage.
- Exact decimal and bigint arithmetic where applicable, with the existing currency-specific minor-unit rounding.
- Half-up per-line rounding and server-authoritative totals.
- KWD, BHD and OMR three-decimal financial and presentation behavior.
- SAR, AED and QAR two-decimal financial and presentation behavior, represented at scale 3 when stored.
- Existing `symbol` behavior, currency-code prefixes and amount-only cells.
- Existing explicit-precision helper compatibility.
- Existing `formatMoneyPlain` output, parsing and machine-facing serialization.

Owner item K1 distinguishes database scale from currency minor-unit precision. Scale 3 permits a three-decimal representation for every supported operating currency. The existing money module rounds to the currency's minor unit at its established financial boundaries.

The merged `money-3dp` decisions and `src/lib/money/currencies.ts` establish the three- and two-minor-digit groups. Station 2.7 preserves these rules.

Pre-existing non-GCC dealership import currencies, including their formatting and calculation paths, are outside this station under PM3. Do not modify them or introduce new support for them. Record the separate backlog ticket requesting an explicit constitutional exception.

Display ordinary KWD transaction amounts with all three decimals. Remove insufficient-precision overrides from presentation callers where they suppress required KWD amount digits. Preserve legitimate non-money and explicit-precision contracts.

Never pass an exact monetary source through `Number`, `parseFloat`, `toFixed` or an `Intl` currency formatter to produce its display.

Where a print or notification balance currently uses floating-point subtraction, prefer the authoritative exact balance. Use an existing arithmetic helper only after independently proving that the chosen path preserves the applicable K1 result with the same operands, actual currency and business rule.

`subMoney` applies currency-specific precision. For a two-minor-digit currency, its corresponding two-decimal result is intended. Do not use a formatted display string as the source for stored values, subsequent calculations or reconciliation.

Verify the following independently:

1. The canonical input remains unchanged.
2. Storage preparation and actual persistence retain their existing scale-3 representation after currency-specific rounding.
3. The computed result matches the existing minor-unit financial contract before presentation.
4. Presentation applies the established display scale and grouping.
5. The canonical source, computational value and existing machine-facing serialization remain unchanged by presentation.

Record the currency, operands, expected and actual values, affected path and implementation identity for any regression against the K1 baseline.

Correct presentation regressions introduced by this station within its scope. Do not silently change financial calculations, currency scales or historical values. A genuine regression against the established contract fails the affected check.

A separate payments-policy ticket opens only if the owner rejects K1. The intended SAR, AED and QAR outputs do not trigger a payments ticket.

#### Low-level Arabic-Indic compatibility

Arabic-Indic coverage is restricted to direct low-level money formatter compatibility.

The following amount-only fixture is mandatory:

```ts
formatMoney('1234.500', 'KWD', {
  locale: 'ar-KW-u-nu-arab',
  symbol: false,
})
```

Expected output:

```text
١٬٢٣٤٫٥٠٠
```

The whole part, decimal separator, fraction and trailing zeros must use the requested low-level numbering system consistently.

The production Arabic formatter uses `ar-KW-u-nu-latn` and produces `1,234.500` for the same amount-only fixture. English also produces `1,234.500`.

This compatibility test introduces no production digit preference, alternate UI mode or Arabic-Indic channel matrix.

### Civil dates, wall times and instants

Accept these as distinct inputs.

- A posting date or appointment day such as `2026-01-02` must stay January 2 in every timezone.
- Validate Gregorian components before formatting civil dates.
- A stored appointment time such as `09:05` retains its wall time.
- An instant carrying `Z` or an explicit offset uses the effective display timezone.
- Preserve `DD/MM/YYYY`, `MM/DD/YYYY`, `YYYY-MM-DD`, `DD.MM.YYYY` and `YYYY/MM/DD`.
- Use localized month names and day-period text.
- Missing or invalid values keep the caller's established placeholder, such as `-` in a table or an empty notification variable.
- Preserve operational date calculations, scheduling, expiry and report boundaries.

### Timezone resolution

Apply PM5 only after establishing authorization for the document, event and branch.

| Context | Resolution |
|---|---|
| Ordinary document or event | First valid document/event zone, authorized branch zone, tenant zone, then `Asia/Kuwait` |
| Single-branch presentation | Applicable document/event zone, authorized branch zone, tenant zone, then `Asia/Kuwait` |
| Multi-branch report | Valid tenant zone, otherwise `Asia/Kuwait`, consistently across the report |
| Personal or non-tenant surface without an applicable business zone | `Asia/Kuwait` |

A missing, null, empty or invalid timezone value is skipped independently at its level. Reject unrecognized zone names and numeric offset strings as timezone settings using the existing validation rules.

An unauthorized branch or foreign document ID must be refused according to its existing access contract. Invalid-setting fallback never grants access or substitutes a foreign tenant's settings.

#### Authorized selected-branch timezone

The authoritative branch timezone is the nullable `branches.timezone` column defined in `src/lib/db/schema.ts`.

`src/hooks/useSelectedBranch.ts` supplies the selected identifier per tenant. Its browser-stored value establishes the requested selection only. Server authorization is required before resolving that branch's settings.

For the daily summary, the existing `GET` handler in `src/app/api/pos-daily-summary/route.ts` owns the timezone load:

1. Authenticate through `authWithCompany()` and retain the existing `managePOS` permission requirement.
2. Validate the existing date and branch parameters.
3. Inside `withTenant`, call `resolveBranchFilter(db, session.user.tenantId, branchParam, scopeOf(session))` from `src/lib/branches/report-filter.ts`.
4. Preserve existing malformed, foreign, missing and out-of-scope refusal behavior.
5. For a successful single-branch selection, read `branches.timezone` once using explicit predicates on `branches.tenantId` and the authorized `branch.branchId`. Preserve applicable branch scope. Never load a tenant-owned branch by ID alone.
6. Use `isValidTimeZone` from `src/lib/branches/timezone.ts` and apply PM5 to missing or invalid settings.
7. Convey the authorized branch timezone to the page with the same successful summary response through optional first-party response metadata, preserving existing JSON fields, types and request parameters. Use the `X-PosPay-Branch-Timezone` response header for a valid authorized branch candidate. Omit it for absent, invalid or aggregate candidates.
8. For `null`, omitted, empty or `all` selection, use the tenant timezone for the report. Do not infer a branch timezone from the first returned shift.
9. The page combines the candidate with the authorized tenant timezone supplied through `CompanyContextProvider`, the tenant clock preference and active locale.

The page reloads the summary and branch timezone when `useSelectedBranch(company?.tenantId)` changes. Clear the previous branch's effective context, associate responses with the active tenant, branch and selected date, and ignore superseded responses. Recompute when locale or relevant tenant preferences change.

Keep settings reads independent of shift count. No new management permission, unrestricted branch-list lookup, per-shift query, schema change or persisted preference is authorized.

Every new or changed tenant-data read requires a real two-tenant PGlite test. Exercise the actual summary handler, permitted and refused branch selections, null or invalid timezone inheritance and aggregate selection. Component tests exercise switching and stale-response protection.

### Relative time

Require `relativeTime(value, now)` at the formatting boundary.

Obtain one reference instant per rendered list, document or message composition. Share the initial reference between server rendering and hydration. Inject fixed references in tests.

Preserve existing cutoffs, including the account header's seven-day fallback. Preserve independently defined elapsed-duration and expiry calculations.

### Performance and isolation

Resolve formatting settings once per effective request, render, document or recipient context. Reuse formatter instances for identical operation options within that context.

For an identical fixture and formatting configuration, increasing a representative render from 1 row to 100 rows must cause:

- Zero additional tenant or branch settings reads.
- Zero additional settings requests.
- Zero additional formatter constructions for an already-used operation and options combination after initial construction.
- No change to raw values, ordering, pagination or the selected reference time.

A legitimate context change must produce the appropriate new output without leaking settings or cached text between contexts.

### Messages and direction

`src/i18n/messages.ts` remains the namespace registry.

Prefer existing messages and native locale data. When a sentence needs a changed placeholder, update both owning domain files together and verify identical nested keys and compatible ICU arguments.

Never edit the `common` or `nav` namespace in either language.

Isolate mixed-direction amount and currency-code runs in markup. Preserve OTPs, barcodes, document numbers, phone numbers, URLs and provider identifiers verbatim.

### UI compatibility

Every component touched by a Station 2.7 UI task falls within the ui-sdk migration requirement. This includes existing wrappers, controls, display-only components, composed components, route components, providers, charts, tables and print components where touched. The requirement applies regardless of whether the component is handwritten, already partially migrated or interactive.

Consult `.agents/skills/ui-sdk/SKILL.md` and `node_modules/@ui-sdk/react/docs/llms.txt` before selecting primitives. For a new component, also consult the relevant headings in `core.md` and read `rendering.md`.

Maintain a component inventory for every UI batch using the table in `plan.md` — Component and translation contracts. Each row must identify the component, file, suitable SDK equivalent or `none, reason`, and the public contract kept.

For components with suitable SDK equivalents, migrate the applicable implementation within the owning UI batch. Retain existing SDK-backed implementations where they already satisfy the requirement. Preserve public exports, props, refs, callbacks, keyboard behavior, accessible names and focus return.

Where no equivalent exists, document the specific reason in the inventory. Check individual constituent controls for SDK equivalents even when the containing domain component has no direct equivalent. Preserve semantic tables and suitable print markup.

Reconcile the inventory against every touched component at the exact delivery head. An omitted component, an unexplained absence of a suitable SDK equivalent or a broken public contract fails the UI acceptance check.

## Parts

`T` means `src/app/c/[slug]` and `C` means `src/components`. Paths identify existing integration points.

Deliver broad route families one workflow or report family per review batch. Assign shared files to one owner at a time, particularly `T/pos/page.tsx`, which owns both register and inline receipt presentation.

| Part | Files and delivery boundary | Tests and acceptance |
|---|---|---|
| **2.7a — Formatting foundation** | `src/i18n/config.ts`, `src/i18n/request.ts`, `C/i18n/AppIntlProvider.tsx`, `C/providers/CompanyContextProvider.tsx`, `T/layout.tsx` and `src/lib/utils/date-format.ts`. Add the pure factory and thin adapters. | Pure tests and `renderWithIntl` with identical inputs. Verify cookie/account precedence, request isolation, provider locale, existing exports, timezone inheritance, stable hydration and measurable formatter reuse. |
| **2.7b — Exact currency** | `src/lib/money/format.ts`, `src/lib/utils/money-values.ts` and `src/hooks/useCurrency.ts`. Leave `src/lib/dealership/import-currencies.ts` and its non-GCC currency paths untouched under PM3. | Exercise grouping, signs, zero, one fil, maximum sizes, prefixes, display scales, low-level Arabic-Indic compatibility and unchanged serialization. Separately characterize K1 storage and calculation outputs for all six GCC currencies with non-zero third-decimal inputs. |
| **2.7c — Dates and activity** | `src/hooks/useDateFormat.ts`, `C/ui/document-comments.tsx`, both paths in `C/ui/timeline.tsx`, `T/activity-log/page.tsx`, `C/account/relative-time.ts`, `C/notifications/NotificationLogTable.tsx` and their live consumers. | Verify Gregorian date handling, past and future wording, one fixed reference, seven-day cutoff and localized absolute fallback. Remove all three original `formatDistanceToNow` calls. |
| **2.7d — Sales, service and POS** | Separate batches for `T/sales`, `T/work-orders`, `T/pos` and `C/pos`. Include `T/pos/daily-summary/page.tsx`, `src/app/api/pos-daily-summary/route.ts`, the inline receipt and follow live callers into restaurant, layaways, estimates, customer and vehicle displays. | Exercise sale, refund, shift close, daily-summary opening and closing times and receipt reprint. Extend `T/pos/__tests__/receipt-i18n.test.tsx`. Verify the authorized daily-summary timezone read through PGlite, branch switching, clock preference and locale. Preserve exact transaction values and authorized document context. |
| **2.7e — Inventory and purchasing** | Start with `T/stock-transfers`, `C/modals/StockTransferDetailModal.tsx` and `T/stock-movements`. Cover items, serials, counts, stock takes, suppliers, purchases and visible barcode-label prices. | Verify a transfer across midnight, fractional quantities, supplier prices and unchanged serial and barcode payloads. |
| **2.7f — Accounting, reports and staff** | Start with `T/accounting/general-ledger`, `T/accounting/payment-requests` and `T/accounting/audit`. Deliver report families separately, then staff, commissions, advances and payroll. | Verify posting days, negative balances, percentage scaling, payslips, audit timestamps and tenant-timezone multi-branch reports. Preserve filters, order, totals, exports and legacy audit responses. |
| **2.7g — Shared and remaining live screens** | Shared pagination and grids, workspace charts and cards, settings, dealership, account, chat, files, appointments and sys-control. Include `src/lib/workspace/metrics.ts` and `src/app/api/workspace/chart-data/route.ts`. Exclude pre-existing non-GCC dealership currency paths under PM3. | Verify grouped pagination, localized chart labels and tooltips, account/chat relative times, appointment semantics, stable chart ordering and legacy compatibility. Classify legacy redirects and live imports. |
| **2.7h — Shared print** | `C/print/PrintPreview.tsx`, `C/print/templates/document-labels.ts`, the seven shared templates, `src/hooks/usePrint.ts` and `src/lib/print/print-executor.ts`. Exercise work-order and insurance-estimate preview entry points. | Extend existing template, preview, executor and `usePrint` tests. Verify captured context through language switching, reopening, direct printing, iframe and popup execution. |
| **2.7i — SMS and email** | `src/lib/notifications/templates/renderer.ts`, `templates/preview.ts`, `auto-trigger.ts`, `src/app/api/send-notification/route.ts` and product-authored delivery paths. | Verify recipient precedence, preview parity, cookie-independent jobs, manual-address fallback, exact balances, appointment values and unchanged tokens. Require separate two-tenant PGlite coverage of all three tenant-data entry points. |
| **2.7j — Coverage and integration** | Reconcile every inventory entry against the delivery head. Include indirect helpers, JSX, date-fns, inline HTML and message placeholders. Reconcile the ui-sdk component inventory against all touched UI components. | No unexplained user-visible host-default or fixed-English formatting remains. Require bilingual evidence, channel fixtures, namespace parity, performance assertions and all delivery gates. |

## Test plan

### 1. Locale, clock and formatter reuse

Run component tests with `renderWithIntl(ui, { locale: 'ar' })` and `renderWithIntl(ui, { locale: 'en' })` from `src/test-utils/intl.tsx`.

The existing helper defaults to English and fixes `Asia/Kuwait`. Explicitly exercise another timezone through the formatting context.

Freeze `now` at `2026-01-02T09:00:00Z`. Test three minutes before, three minutes after, just now, existing absolute fallback thresholds and invalid input.

Switch language on the same route and assert recomputation without changing source data. Interleave conflicting request and tenant contexts.

Instrument a representative 1-row and 100-row render with identical formatting options. Assert equal settings-read counts and equal formatter-construction counts. Verify stable formatter identity within a context and correct invalidation when relevant preferences change.

### 2. Money and ordinary numbers

Use canonical KWD decimal strings:

| Input | Expected grouped amount-only output |
|---|---|
| `0.000` | `0.000` |
| `0.001` | `0.001` |
| `12.500` | `12.500` |
| `1234.500` | `1,234.500` |
| `-1234.500` | `-1,234.500` |
| `99999999999.999` | `99,999,999,999.999` |
| `9999999999999.999` | `9,999,999,999,999.999` |

Use `99999999999.999` as the `numeric(14,3)` sale-column maximum. The larger `numeric(16,3)` fixture is a synthetic formatter and layout stress case. Never insert it into `sales.total`.

#### Storage and calculation precision

The following K1 matrix is the authoritative characterization of current financial behavior for Station 2.7. Run it independently of display assertions.

Use the existing production functions with these inputs:

```ts
toDbAmount('1234.567', currency, { integerDigits: 11 })
subMoney('1234.567', '0.001', currency)
```

| Currency | Minor digits | Canonical input | Expected `toDbAmount` and scale-3 read-back | Expected `subMoney` |
|---|---:|---|---|---|
| KWD | 3 | `1234.567` | `1234.567` | `1234.566` |
| BHD | 3 | `1234.567` | `1234.567` | `1234.566` |
| OMR | 3 | `1234.567` | `1234.567` | `1234.566` |
| SAR | 2 | `1234.567` | `1234.570` | `1234.57` |
| AED | 2 | `1234.567` | `1234.570` | `1234.57` |
| QAR | 2 | `1234.567` | `1234.570` | `1234.57` |

The calls exercise separate boundaries using the stated original operands. The subtraction fixture does not use the rounded database value as its first operand.

Exercise actual application storage preparation, real persistence through isolated PGlite and the affected calculation paths. Use fixed independent decimal or bigint expectations.

Assert the original canonical amount, storage-preparation result, actual stored value and actual computed result separately. Exercise positive, negative and small non-zero third-decimal cases.

For SAR, AED and QAR, `1234.570` in scale-3 storage and `1234.57` from the subtraction helper are passing K1 results. No assertion may require the third digit of the original input to survive an existing minor-unit rounding boundary for those currencies.

Verify that formatting leaves every original value and subsequent financial calculation unchanged. Preserve the existing handling of historical decimal values.

#### Display policy

Apply the established display policy to an independent exact decimal input.

| Currency | Exact input | Expected grouped amount-only display |
|---|---|---|
| KWD | `1234.566` | `1,234.566` |
| BHD | `1234.566` | `1,234.566` |
| OMR | `1234.566` | `1,234.566` |
| SAR | `1234.566` | `1,234.57` |
| AED | `1234.566` | `1,234.57` |
| QAR | `1234.566` | `1,234.57` |

Exercise values on both sides of a rounding boundary and exact half-up ties. Verify the same presentation contract in Arabic and English.

Display formatting operates only at the presentation boundary. It does not change the existing financial rounding performed before persistence or by calculation helpers.

Record and correct any introduced regression against the K1 baseline. Preserve the failing evidence and disposition before accepting an affected regression check. Open a separate payments ticket only if the owner rejects K1.

Verify prefix, symbol, code, amount-only, zero handling, actual currency scale and unchanged plain serialization.

Exercise the mandatory low-level Arabic-Indic compatibility fixture directly. The expected complete amount-only output for `1234.500` KWD with `ar-KW-u-nu-arab` is `١٬٢٣٤٫٥٠٠`. Production expectations remain Latin digits in every channel.

Test ordinary-number zero, plural counts, fractional quantities, percentage points and ratios independently.

### 3. Dates and timezones

Use `2026-01-02`, `09:05`, `2024-02-29`, an invalid leap day and `2026-01-01T21:05:00Z`.

Verify the five supported tenant patterns, both clock choices, localized month and day-period text and established missing-value placeholders.

Test each valid precedence level and each invalid level independently.

| Document/event | Branch | Tenant | Expected effective zone |
|---|---|---|---|
| `UTC` | `Asia/Dubai` | `Asia/Kuwait` | `UTC` |
| Invalid | `Asia/Dubai` | `Asia/Kuwait` | `Asia/Dubai` |
| Missing | Invalid | `UTC` | `UTC` |
| Missing | Null | `Asia/Kuwait` | `Asia/Kuwait` |
| Missing | Missing | Invalid | `Asia/Kuwait` |
| Invalid | Invalid | Invalid | `Asia/Kuwait` |

For a multi-branch report, use tenant `UTC`, branches `Asia/Kuwait` and `America/New_York` and instant `2026-01-01T21:05:00Z`.

Every report row representing that instant must resolve to January 1 at `21:05` in the tenant timezone under a 24-hour clock, independently of branch and row order. A single-branch Kuwait presentation of the same instant must resolve to January 2 at `00:05`.

Repeat the aggregate case with an invalid tenant timezone and require `Asia/Kuwait`.

For `src/app/c/[slug]/pos/daily-summary/page.tsx`, use an authorized `Asia/Kuwait` branch with tenant and host set to `UTC`. Verify opening and closing instants including `2026-01-01T21:05:00Z`. Require `00:05` for the Kuwait branch under the 24-hour clock and the corresponding localized 12-hour time and day period under `12h`.

Exercise both locales, an authorized branch switch, an older response arriving after the switch, invalid-zone inheritance and a return to aggregate selection. Preserve the selected business date and source timestamps.

Exercise `GET /api/pos-daily-summary` through real two-tenant PGlite coverage. Seed branches with distinguishable timezone settings. Verify authorized selection, a foreign branch, an out-of-scope branch, aggregate selection and null or invalid settings. Confirm that unauthorized responses contain no branch timezone metadata and retain their established refusal behavior.

Verify unchanged report boundaries, source timestamps, civil dates and wall times.

### 4. Screen, print and delivery parity

Use the same document data for a detail view, POS receipt, shared print preview and notification.

Cover 58 mm and 80 mm thermal output and A4. Open a preview, change the UI language and print it. Reopen the preview and verify the newly captured context.

Compose a simulated batch for two recipients with different language preferences. Assert the formatted text and original machine values independently.

Run separate real two-tenant PGlite tests for:

1. `renderTemplate` in `src/lib/notifications/templates/renderer.ts`.
2. `triggerNotification` in `src/lib/notifications/auto-trigger.ts`.
3. `POST` in `src/app/api/send-notification/route.ts`.

Each test must exercise authorized behavior, foreign-tenant records, applicable company or branch restrictions, distinct tenant settings and absence of cross-tenant content or writes. Mock external transport. Do not deliver a real SMS or email.

### 5. Responsive and accessibility evidence

Capture 390, 820, 1024 and 1440 CSS px in Arabic RTL and English LTR for every changed screen.

Include a dense ledger, stock table, POS total and refund, activity list, settings log, account messages, chart and print preview.

Use a long amount, date and identifier in the same row. Assert:

```ts
document.documentElement.scrollWidth <=
  document.documentElement.clientWidth
```

Scroll wide tables inside their containers to reach the last column while the page stays still. Preserve every column, use smaller phone table text and retain semantic tables.

Verify signs, decimal tails, currency codes, keyboard controls, accessible names, focus return and logical alignment. Require at least 44 × 44 CSS px touch targets below 1280 CSS px.

Verify every component in the ui-sdk inventory against the actual changed components. Record the selected equivalent or specific absence reason and evidence that the public contract survives each migration.

Run the Playwright scenarios explicitly using the `ui-workflows` project. Record actual outcomes and screen evidence against the implementation identity.

### 6. Integration and delivery

Verify identical recursive Arabic and English key sets, ICU argument parity and zero diff in both languages' `common` and `nav` files.

Follow `docs/pospay/PIPELINE.md` with PM4's interim station assignment, independent money-plan critique, independent tests, read-only Codex sol review followed by independent carbon debate.

MiniMax M3.1 Flash (`minimax/MiniMax-M3.1-Flash` through `mcode-delegate`, high effort) owns implementation and applicable fixes. Gemini hydrogen 4 writes independent tests.

Codex sol (`gpt-6.2-sol`) reviews. Gemini carbon 4 (`gemini-4-carbon-high`) performs the independent debate outside the MiniMax implementation family.

If a required assigned model is unavailable, report the affected stage to the PM. Preserve implementation and review independence. Do not silently substitute a reviewer from the implementation family.

Every Codex sol review round and every carbon debate round must independently check all seven constitutional principles and the documented deviations in `plan.md` — Complexity Tracking. Record the principle-by-principle result, deviations examined, findings, disposition and reviewed content identity for each stage of each round.

Record Principle VII's interim routing as `PASS under K3 (constitution 1.1.0)` while the owner amendment remains pending. Record any additional violation separately.

Before each review round, record the full base commit SHA and a SHA-256 fingerprint of the complete binary diff or the exact candidate tree hash. Include all intended tracked and new files. Both stages must review the same content. A base commit SHA alone cannot identify uncommitted changes.

After fixes, repeat the gates and record a fresh identity before the next review round. Preserve separate review and debate evidence.

The lead verifies that the final commit has the reviewed base and matching fingerprint or tree hash. Any discrepancy requires renewed review of the changed candidate before delivery. Record the final commit SHA and verification result alongside the review evidence.

Run the four mandatory gates:

```sh
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

Run persistence tests on PGlite only. Run Playwright separately because `jest.config.js` excludes `e2e/`.

## Success criteria

| ID | Measurable outcome |
|---|---|
| SC-001 | Client and server produce matching values for identical inputs in both languages. Context-switch and request-isolation tests pass. Settings reads and formatter constructions remain constant between equivalent 1-row and 100-row renders. |
| SC-002 | All signed money, grouping, scale, one-fil, maximum-size, low-level compatibility, ordinary-number, quantity and percentage assertions pass. Independent tests pin existing K1 behavior for KWD, BHD, OMR, SAR, AED and QAR. For input `1234.567`, scale-3 storage produces `1234.567` for KWD/BHD/OMR and `1234.570` for SAR/AED/QAR. Subtracting `0.001` from the original input produces `1234.566` and `1234.57` respectively. Display-policy tests pass separately. Canonical inputs, financial logic and existing serialization remain unchanged. A payments ticket is conditional solely on owner rejection of K1. |
| SC-003 | Five date patterns, two clocks, Gregorian fixtures, all timezone precedence and invalid-value cases, tenant-timezone multi-branch report tests and daily-summary branch-timezone, clock and locale tests pass without shifting civil dates or wall times. Authorized branch loading, branch switching, stale-response protection and two-tenant PGlite coverage pass. |
| SC-004 | All three original executable `formatDistanceToNow` calls are removed. Past, future, now, shared-clock and seven-day fallback tests pass. |
| SC-005 | Screen, inline receipt, shared print and notification values agree under their approved contexts. Both grouped maximum fixtures fit 58 mm and 80 mm. A4 and captured-context tests pass. |
| SC-006 | Mixed recipients, preview and delivery render independently. OTPs, tokens, caller text and machine data remain unchanged. Renderer, automatic trigger and manual route isolation tests all pass. |
| SC-007 | Every changed screen passes eight viewport/language combinations, internal table scrolling, accessibility and PM6 touch-target checks. Every touched UI component has an inventory row, a suitable SDK implementation or documented absence reason, and verified public-contract preservation. Required Playwright scenarios pass with execution evidence. |
| SC-008 | Recursive bilingual namespace and ICU parity pass with zero diff in both `common` and `nav` files. |
| SC-009 | Every inventoried call has a disposition. No unexplained user-visible host-default or fixed-English formatting remains. PM3 exclusions remain untouched and the constitutional-exception backlog ticket is recorded. |
| SC-010 | Every changed tenant-data path has passing two-tenant PGlite coverage, including the selected-branch timezone read. The four mandatory gates pass. No unapproved schema or migration change exists. |
| SC-011 | Independent heavy review, debate, findings disposition, exact-head CI, PM merge and read-only post-merge verification are recorded for each applicable delivery. Every Codex sol review and carbon debate round has separate recorded results covering all seven principles and documented deviations, including the interim Principle VII deviation K3 ratified in constitution 1.1.0. Every round records the full base SHA and reviewed diff fingerprint or tree hash. The final commit is verified against that identity, with renewed review after any mismatch. |

## Risks

| Risk | Control |
|---|---|
| A large amount loses one fil before formatting | Trace the canonical decimal source and test the maximum synthetic fixture before and after presentation. |
| Storage scale is confused with currency precision | Characterize K1 storage preparation and calculation results separately for all six GCC currencies. Preserve established minor-unit rounding and verify display independently. |
| Alternate digits mix ASCII fractions with Arabic-Indic whole digits | Require the complete low-level compatibility assertion while keeping all production channels on D1 and D2. |
| A timezone switch changes a posting day or operational date | Separate civil dates, wall times and instants. Assert source values and operational semantics independently. |
| Branch order changes aggregate report output | Resolve the tenant timezone once for multi-branch reports and test reversed branch order. |
| A stale or unauthorized branch timezone is displayed | Resolve `branches.timezone` inside the authorized summary request, validate the selection, discard superseded responses and test real two-tenant isolation. |
| Preview, hydration or cached output leaks another context | Snapshot print context, supply one initial reference and scope caches to authorization and presentation inputs. |
| A notification reads another tenant's data | Require direct two-tenant PGlite coverage of renderer, automatic trigger and manual send paths. |
| Formatting generates per-row settings queries or repeated formatter construction | Instrument settings reads and formatter construction for equivalent 1-row and 100-row workloads. |
| A broad search changes machine contracts while missing a live display | Trace each consumer and reconcile the inventory at the delivery head. |
| Correct text clips on thermal paper or reorders in RTL | Verify actual paper widths, mixed-direction fixtures and every required viewport. |
| A review covers different content from the final commit | Record the base SHA and complete candidate fingerprint or tree hash before every round. Verify the committed content and repeat review on mismatch. |

## Out of scope

- New languages, locale routing changes, framework upgrades, new language or digit preferences, tenant-wide redesign or a general translation sweep.
- Changes to currency behavior, financial calculations, stored precision, tax, FX, ledger posting, currency selection, payment protocols, serialized money, import/export schemas, scheduling rules or report-period boundaries.
- Correction of pre-existing financial discrepancies or a change to K1's currency minor-unit policy. A separate payments ticket opens only if the owner rejects K1.
- Expansion of operating currencies beyond the existing GCC set.
- Approval or modification of pre-existing non-GCC dealership import currencies, including their implementation, callers, formatting, calculations, scales, serialization and data. PM3 requires a separate backlog ticket for an explicit constitutional exception.
- Formatting OTPs, phone numbers, barcodes, SKUs, document numbers, URLs, filenames, machine timestamps or provider payloads as ordinary numbers.
- Rewriting tenant-authored text, historical messages, landing-site localization, AI prompts or model-generated prose.
- Rewriting unreachable legacy pages solely because they contain search hits. Product-authored values on live application surfaces remain in scope.
- Database migration, backfill or new persisted formatting settings. Any unavoidable schema dependency requires separate specification and owner review before PM numbering.
- Amendment of the repository-wide constitution. K3 remains an owner amendment pending separately from the interim PM4 station routing.
- Production mutation, deployment, real message delivery or changes to production configuration.
