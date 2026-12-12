# Implementation Plan: Station 2.7 — Numbers, dates, relative times and currency in Arabic and English

**Branch**: `feat/i18n-2-7-formatting`  
**Date**: 2026-12-12  
**Spec**: [spec.md](./spec.md)  
**Tasks**: [tasks.md](./tasks.md)  
**Feature directory**: `docs/pospay/specs/i18n-2-7-formatting/`

This plan follows the Spec Kit 1.0.4 implementation plan structure. It uses the directory selected by `.specify/feature.json` under PM1.

The specification's dated decision register is authoritative. All references to D1–D6 and PM1–PM6 use that register.

## Summary

Provide consistent Arabic and English presentation of numbers, quantities, percentages, exact monetary amounts, Gregorian dates, wall times, timestamps and relative times across live application screens, printed documents, receipts, SMS and email.

Introduce one framework-independent formatting factory under `src/i18n/`, a thin client hook and a server adapter. Reuse the existing locale resolver, money module, authorized tenant settings and recipient-language rules.

Preserve machine values, currency behavior, financial calculations, API contracts, document identifiers and operational dates.

Deliver the ten existing parts, 2.7a–2.7j, with one independently reviewable workflow or report family per broad implementation batch.

## Technical Context

**Language/Version**: TypeScript `^5`, React `19.2.3`, Next.js `^16.4.6`, App Router.

**Primary Dependencies**: `next-intl ^4.16.3`, native `Intl`, existing `date-fns ^4.1.0`, `@ui-sdk/react ^0.1.0-beta.23`, `drizzle-orm ^0.45.4`.

**Storage**: PostgreSQL 18 through Drizzle ORM. Existing tenant and branch settings are sufficient. No schema change, migration, backfill or per-user formatting preference is planned.

**Testing**: Jest `^30.5.2`, React Testing Library, existing `renderWithIntl`, PGlite `0.5.16`, Playwright `^1.58.2`, browser screenshots and print-width fixtures.

**Target Platform**: Next.js server rendering, hydrated browser application, mobile and desktop browsers, thermal receipts, A4 documents, HTML email and plain-text SMS.

**Project Type**: Single-repository full-stack web application with colocated tests.

### Performance goals

- Resolve settings once per effective request, document, recipient or relevant render.
- Reuse formatter instances for identical operations and options within an effective formatting context.
- Use one reference clock per rendered list, document or message composition.
- Avoid per-cell database lookups and additional per-row settings requests.
- Preserve existing pagination, sorting, chart ordering and report response behavior.
- Avoid caching rendered relative values beyond their applicable reference time.

The acceptance workload compares 1 row with 100 rows under the same tenant, branch, locale, channel, preferences and operation options.

The larger workload must produce zero additional settings reads, zero additional settings requests and zero additional formatter constructions for previously initialized operation/options combinations.

### Constraints

- Arabic remains the default account language, KWD the default currency and `Asia/Kuwait` the default timezone.
- Apply D1–D6 and PM1–PM6 exactly as recorded in `spec.md`.
- Preserve `ar` and `en` as application locales. Formatting tags remain separate.
- Preserve canonical decimal sources, bigint arithmetic, three-decimal storage, server-authoritative totals and existing rounding.
- Preserve established GCC display scales and isolated dealership import behavior.
- No new runtime formatting dependency or framework upgrade.
- No changes to `common` or `nav`.
- No widening of tenant, company, business or branch access.
- No changes to payment protocols, serialized money, report periods, scheduling, tax, FX, ledger posting or historical messages.
- Every touched interactive component follows the ui-sdk migration rule.
- Every changed screen receives bilingual responsive and accessibility verification.
- No production mutation, deployment, shared database operation or external message delivery during testing.

### Scale and scope

The inspected implementation base for the refreshed planning inventory is `447413e25b20c12733af33403a39c0773dc7b8ba`.

A read-only TypeScript syntax-tree inventory found 535 executable expressions across 204 files under `src/`.

| Expression | Planning baseline |
|---|---:|
| `toLocaleString` | 182 |
| `toLocaleDateString` | 161 |
| `toLocaleTimeString` | 34 |
| `Intl.NumberFormat` | 6 |
| `Intl.DateTimeFormat` | 11 |
| `formatDate` | 129 |
| `useDateFormat` | 9 |
| `formatDistanceToNow` | 3 |
| **Direct native calls** | **394** |
| **Named helper calls** | **141** |
| **Combined expressions** | **535** |

The inventory includes tests under `src/`, formatter internals, operational uses, AI code and legacy routes. These counts establish coverage boundaries. Mechanical replacement of every occurrence would change unrelated behavior.

Additional discovery includes `format.dateTime`, `format.relativeTime`, `fDate`, `fDateTime`, `fCurrency`, `displayMoney`, `formatMoney`, `formatImportMoney`, date-fns patterns, JSX interpolation, `toFixed`, inline HTML and translation placeholders.

The implementation baseline refresh and delivery reconciliation are execution evidence. They do not defer research or design decisions.

## Constitution Check

**Constitution**: `.specify/memory/constitution.md`, version `1.0.0`, ratified 2026-12-12.

**Planning assessment**: PASS. The following assessment applies to the pre-research and post-design checks. The dated decisions in the specification settle the applicable station-specific interpretations and deviations.

| Principle | Status | Design and enforcement |
|---|---|---|
| I. Tenant Isolation | PASS | Reuse authorized tenant context. All tenant reads and writes use `withTenant`, `withTenantTransaction` or applicable `withAuthTenant*` wrappers, explicit tenant predicates and validated company, business and branch scope. No privileged tenant-row lookup by client ID alone. Every changed tenant-data path requires real two-tenant PGlite coverage, including separate renderer, automatic trigger and manual send tests. |
| II. Money Correctness | PASS — PM2, PM3 | Preserve exact decimal sources, bigint arithmetic, three-decimal storage, half-up per-line rounding, existing currency behavior and server-authoritative totals. Preserve drawer, ledger, open-shift, tender-refund and Customer Advances rules. Keep dealership import references isolated. Record confirmed pre-existing financial mismatches in separate tickets. Require failing regressions before presentation fixes. |
| III. Test-Backed Delivery | PASS | Independent test authors establish failing regression coverage before fixes. Persistence tests use PGlite only. No weakened, skipped or deleted assertions. All four mandatory gates pass before review and after fixes. Playwright runs separately. Record isolated reruns of load-sensitive failures. |
| IV. Migration Discipline | PASS | Existing settings suffice. No migration is planned. Any independently approved schema dependency must follow the migration contingency below. |
| V. Arabic-First, Responsive UI | PASS — D1–D6, PM5, PM6 | Arabic RTL and English LTR, Latin digits, Gregorian dates, effective tenant settings, translated text, ui-sdk migration and preserved component contracts. Verify every changed screen at 390, 820, 1024 and 1440 CSS px. Preserve every table column and internal horizontal scrolling. Require 44 × 44 CSS px targets below 1280 px. |
| VI. Production and Secret Safety | PASS | PGlite and isolated fixtures only. Production remains read-only. No secrets, `.env*`, `graphify-out/`, bare `git stash` or push to `origin`. The lead uses `pospay` only. Ops performs read-only post-merge checks. |
| VII. Spec-Driven Delivery | PASS — PM1, PM4 | Retain the approved pre-constitution station directory and dated decisions. Use the Spec Kit sequence, independent money-plan critique, M4 implementation, independent hydrogen tests, read-only Codex sol review and carbon debate. One station or scoped part per PR. No speculative options, flags or tables. |

### Decision compliance

| Decision | Status | Implementation consequence |
|---|---|---|
| D1–D2 | Settled | Latin digits in every production channel. Alternate-digit coverage is limited to the specified low-level compatibility fixture. |
| D3–D4 | Settled | Gregorian dates and applicable tenant date and clock settings. |
| D5 | Settled | Grouped receipt amounts at all supported widths. |
| D6 and PM5 | Settled | Deterministic validated timezone inheritance and tenant-timezone multi-branch reports. |
| PM1 | Approved station exception | Preserve the configured pre-constitution feature directory. |
| PM2 | Approved preservation of existing behavior | Three-decimal storage, unchanged currency behavior and separate tickets for confirmed pre-existing mismatches. |
| PM3 | Approved scope boundary | Dealership non-GCC currencies remain import-only. |
| PM4 | Approved station assignment | M4 implementation, independent hydrogen tests, Codex sol review and carbon debate. |
| PM6 | Approved stricter UI requirement | 44 × 44 CSS px below 1280 px. |

**Planning gate**: Satisfied. Phase 0 research, Phase 1 data-model constraints, formatter contracts, channel contracts and validation instructions are included below. All station decisions have a single authoritative disposition.

Implementation still requires the normal independent critique, updated cross-artifact analysis and execution checks. Passing this documentation gate makes no claim that implementation, tests, CI or reviews have already run.

**Product scope**: GCC operating currencies, Arabic-first behavior, existing business types and owner roadmap order remain unchanged. No subscription, connector, pricing or pilot-scheduling changes are introduced.

## Project Structure

### Documentation

```text
docs/pospay/specs/i18n-2-7-formatting/
├── spec.md
├── plan.md
└── tasks.md
```

The three files are the complete station documentation set.

| Planning artifact | Canonical content |
|---|---|
| Feature specification and dated decisions | `spec.md` |
| Phase 0 research | `plan.md` — Phase 0 research and decisions |
| Data model | `plan.md` — Phase 1 data model |
| Formatter interface contract | `plan.md` — Formatter contracts |
| Output channel contract | `plan.md` — Channel contracts |
| Validation guide | `plan.md` — Quickstart and validation |
| Execution breakdown | `tasks.md` |

Separate `research.md`, `data-model.md`, `contracts/` and `quickstart.md` files are unnecessary for this station. Their required design content is present in this plan.

### Source code

```text
src/
├── i18n/
│   ├── config.ts
│   ├── request.ts
│   ├── global.d.ts
│   ├── messages.ts
│   ├── formatting.ts                       # New
│   ├── formatting-server.ts                # New
│   └── __tests__/
├── hooks/
│   ├── useFormatting.ts                    # New
│   ├── useCurrency.ts
│   ├── useDateFormat.ts
│   ├── usePrint.ts
│   └── __tests__/
├── components/
│   ├── i18n/AppIntlProvider.tsx
│   ├── providers/CompanyContextProvider.tsx
│   ├── ui/
│   ├── account/
│   ├── notifications/
│   ├── chat/
│   ├── files/
│   ├── pos/
│   ├── modals/
│   ├── reports/
│   ├── workspace/
│   └── print/
│       ├── PrintPreview.tsx
│       ├── templates/
│       │   ├── document-labels.ts
│       │   ├── EstimateTemplate.tsx
│       │   ├── PurchaseInvoiceTemplate.tsx
│       │   ├── PurchaseOrderTemplate.tsx
│       │   ├── ReceiptTemplate.tsx
│       │   ├── SalesOrderTemplate.tsx
│       │   ├── StockTransferTemplate.tsx
│       │   └── WorkOrderTemplate.tsx
│       └── __tests__/
├── app/
│   ├── c/[slug]/
│   │   ├── layout.tsx
│   │   ├── activity-log/
│   │   ├── sales/
│   │   ├── sales-orders/
│   │   ├── work-orders/
│   │   ├── insurance-estimates/
│   │   ├── pos/
│   │   ├── restaurant/
│   │   ├── layaways/
│   │   ├── customers/
│   │   ├── vehicles/
│   │   ├── stock-transfers/
│   │   ├── stock-movements/
│   │   ├── stock-takes/
│   │   ├── items/
│   │   ├── serial-numbers/
│   │   ├── barcode/print/
│   │   ├── suppliers/
│   │   ├── purchases/
│   │   ├── purchase-orders/
│   │   ├── accounting/
│   │   ├── hr/
│   │   ├── my/
│   │   ├── settings/
│   │   ├── dealership/
│   │   ├── appointments/
│   │   └── files/
│   ├── account/messages/
│   ├── sys-control/(protected)/messages/
│   ├── (dashboard)/layout.tsx
│   └── api/
│       ├── workspace/chart-data/route.ts
│       ├── send-notification/route.ts
│       ├── notification-templates/route.ts
│       ├── appointments/route.ts
│       └── sales/[id]/route.ts
├── lib/
│   ├── db/
│   ├── branches/
│   ├── money/
│   ├── utils/
│   ├── dealership/import-currencies.ts
│   ├── labels/
│   ├── workspace/metrics.ts
│   ├── print/print-executor.ts
│   ├── i18n/delivery-messages.ts
│   └── notifications/
│       ├── auto-trigger.ts
│       ├── delivery.ts
│       ├── recipient-locale.ts
│       ├── templates/
│       └── __tests__/
└── test-utils/intl.tsx

messages/
├── ar/
└── en/

e2e/tests/ui-workflows/
drizzle/meta/_journal.json
scripts/validate-migration-numbers.js
jest.config.js
playwright.config.ts
eslint.config.mjs
tsconfig.json
package.json
```

**Structure decision**: Retain the existing single application. Put framework-independent logic in `src/i18n/formatting.ts`, Next.js request integration in `src/i18n/formatting-server.ts` and React integration in `src/hooks/useFormatting.ts`.

Keep arithmetic in `src/lib/money/` and operational date logic with its existing owners. Reuse existing components and colocated tests.

## Phase 0 — Research and decisions

### R1. Shared presentation boundary

**Selected approach**: One pure factory with thin client and server adapters.

**Evidence**: Locale-aware provider configuration already exists. `useCurrency`, `useDateFormat`, shared money formatting, date helpers, print templates and notifications currently contain independent presentation paths.

**Reason**: A shared factory provides deterministic output across rendering environments while preserving existing application locale and helper contracts.

**Alternatives considered**: Replacing each native call independently would retain duplicated context resolution. A second localization provider or general preferences framework would duplicate existing infrastructure.

### R2. Exact currency sources

**Selected approach**: Retain canonical decimal strings until the existing exact money module formats them.

**Evidence**: `src/lib/money/currencies.ts` defines existing GCC scales. `src/lib/money/money.ts` supplies exact arithmetic and currency-aware rounding. `src/lib/money/format.ts` already groups whole digits through `BigInt`. Purchase invoice and notification paths currently parse decimal values as floats.

For example, converting `9999999999999.999` through a JavaScript floating-point number can produce `9999999999999.998` when rendered to three decimal places. The exact source must remain available.

**Reason**: Grouping can be localized without changing financial rules. PM2 preserves existing behavior. PM3 retains the separate import formatter.

**Alternatives considered**: Floating-point currency formatting loses precision. Changing the supported scales, currency selection or arithmetic exceeds station scope.

### R3. Temporal semantics

**Selected approach**: Distinguish Gregorian civil dates, stored wall times, absolute instants and relative times.

**Evidence**: Existing date helpers contain host-local getters and English locale defaults. The tenant schema already exposes date, clock and timezone preferences. An existing branch timezone validator is available.

**Reason**: Civil dates and wall times carry different semantics from instants. Explicit timezone resolution avoids host-dependent rendering and hydration differences.

**Alternatives considered**: Parsing every input into a host-local `Date` can shift business days. Viewer-local time conflicts with D6 and PM5.

### R4. Timezone selection and multi-branch reports

**Selected approach**: Validate timezones using `src/lib/branches/timezone.ts`. Resolve each applicable level independently. Resolve aggregate report context once using the tenant timezone.

**Reason**: A multi-branch report requires one consistent display reference. Selecting a row's branch timezone can make the report change when rows are reordered.

**Alternatives considered**: Taking the first available branch, silently using the browser timezone or defaulting immediately when a higher level is invalid would violate PM5.

### R5. Output channels

**Selected approach**: Capture print context before asynchronous work. Resolve notification context per recipient. Share typed value formatting between preview and delivery.

**Evidence**: `PrintPreview` and `usePrint` already capture parts of the print context. Recipient locale handling already exists in 2.6. Notification rendering and preview contain distinct date and amount formatting.

**Reason**: Printed documents must preserve the state at the start of the action. Recipient-facing values must follow the recipient's established language contract.

**Alternatives considered**: Reading current UI state at print execution risks inconsistent documents. Reading operator cookies during background delivery risks incorrect recipient language.

### R6. Tenant authorization

**Selected approach**: Reuse approved tenant wrappers, explicitly filter by tenant and validate applicable scope before reading settings or referenced rows.

**Evidence**: The renderer, automatic trigger and manual send route are distinct tenant-data entry points. The renderer has existing PGlite coverage. Each additional changed path requires direct persistence coverage.

**Reason**: Renderer-level tests alone cannot prove the automatic trigger's template lookup, deduplication or recipient resolution, or the manual route's authorization and write behavior.

**Alternatives considered**: Mocking database responses would conceal tenant filtering and persistence behavior.

### R7. Formatter lifetime and performance

**Selected approach**: Create reusable formatter instances scoped to the effective rendering context. Resolve context before the row loop.

**Reason**: Repeated settings reads and formatter construction scale unnecessarily with report size. Context-local reuse avoids exposing tenant-specific mutable state.

**Alternatives considered**: Unbounded process-global caches risk cross-context contamination. A formatter per cell creates unnecessary work.

### R8. Interface and translation compatibility

**Selected approach**: Preserve public helper signatures, component contracts, encoded identifiers, operational values and existing namespaces.

**Reason**: The formatting migration crosses many workflows. Existing consumers need stable inputs and outputs outside human-readable presentation.

**Alternatives considered**: Replacing raw API fields with localized strings or rewriting whole screens would alter integrations and exceed station scope.

### Research outcome

D1–D6 and PM1–PM6 settle the required decisions. Existing settings support the design. No database migration, framework upgrade or new runtime formatting dependency is required.

The baseline inventory above and the specification's evidence identify the affected workflow families. Exact-head discovery and final reconciliation remain execution checks.

## Phase 1 — Data model

### Formatting context

The following table is the canonical data-model definition for the station. Field references in `tasks.md` refer to this section.

The context is immutable and scoped to the applicable request, render, document or recipient. It contains presentation inputs, never persisted preferences or a privileged database connection.

| Field | Source | Constraint |
|---|---|---|
| `FormattingContext.locale` | `useLocale()`, `getLocale()`, captured print locale or verified recipient locale | Required `AppLocale`, either `ar` or `en` |
| `FormattingContext.channel` | Calling surface | Required `screen`, `print`, `receipt`, `sms` or `email` |
| `FormattingContext.dateFormat` | Authorized tenant setting when applicable | Optional validated `DD/MM/YYYY`, `MM/DD/YYYY`, `YYYY-MM-DD`, `DD.MM.YYYY` or `YYYY/MM/DD`. Invalid or absent settings use the language convention. |
| `FormattingContext.timeFormat` | Authorized tenant setting when applicable | Optional validated `12h` or `24h`. Invalid or absent settings use the language convention. |
| `FormattingContext.timeZone` | Validated authorized business context | Required effective IANA timezone. PM5 determines inheritance. The final fallback is `Asia/Kuwait`. |
| `FormattingContext.currency` | Authorized tenant or document currency | Existing supported operating currency for monetary consumers. Preserve the actual code and current compatibility rules. Do not route dealership non-GCC import references through an operating-currency expansion. |
| `referenceTime` | Request, list, document or message composition clock | Explicit valid reference instant shared across consumers of the same rendering operation. Required for relative-time and current-time output. |

Use `intlLocaleOf` to derive the formatting tag. Apply Gregorian calendar semantics explicitly.

The provider locale, translation dictionaries and HTML language remain `ar` or `en`. The channel identifies a current consumer and does not create configurable speculative policies.

### Existing persisted settings

| Existing field | Verified source | Constraint and treatment |
|---|---|---|
| `tenants.dateFormat` | `src/lib/db/schema.ts:322` | Existing non-null `varchar(20)` with default `DD/MM/YYYY`. Validate against the five supported presentation patterns. |
| `tenants.timeFormat` | `src/lib/db/schema.ts:323` | Existing non-null `varchar(10)` with default `12h`. Validate against `12h` and `24h`. |
| `tenants.timezone` | `src/lib/db/schema.ts:324` | Existing non-null `varchar(50)` with default `Asia/Kuwait`. Validate before use. |
| `branches.timezone` | `src/lib/db/schema.ts:894` | Existing nullable text. Null, empty or invalid values inherit the next valid authorized level. |
| `sales.total` | `src/lib/db/schema.ts:2554` | Existing non-null `numeric(14,3)`. Maximum positive value `99999999999.999`. Preserve the canonical decimal source. |
| `sales.branchId` | `src/lib/db/schema.ts` | Existing required UUID. Validate the document's tenant relationship and applicable branch scope before using its settings. |

`src/app/c/[slug]/layout.tsx` currently supplies date and clock settings. Extend `src/components/providers/CompanyContextProvider.tsx` with the authorized timezone using the existing settings source.

Use `useCompanyOptional()` for surfaces that legitimately operate without tenant context. Tenant-only consumers retain their required-context behavior.

No new table, column, preference or persisted formatting record is introduced.

### Authorization and settings resolution

1. Establish the authenticated tenant or the authorized system-job tenant.
2. Establish applicable company, business and branch scope.
3. Validate supplied IDs and document relationships within that scope.
4. Resolve existing tenant settings once.
5. Resolve applicable authorized document, event and branch settings without per-row lookups.
6. Validate each candidate timezone using the existing zone validator.
7. Construct the immutable effective context.
8. Format human-facing values without further settings reads inside row loops.

Every tenant query uses the appropriate approved wrapper and an explicit tenant predicate. Existing client-supplied foreign keys must be checked before use.

A privileged `db` connection must never load a tenant-owned row by ID alone.

### Effective timezone algorithm

For ordinary business output:

```text
1. Valid applicable document/event timezone
2. Valid authorized branch timezone
3. Valid tenant timezone
4. Asia/Kuwait
```

For multi-branch reports:

```text
1. Valid tenant timezone
2. Asia/Kuwait
```

Treat missing, null, empty, malformed, unrecognized and numeric-offset timezone settings as invalid candidates. Skip them individually.

Use the existing `isValidTimeZone` semantics. Do not replace an invalid document timezone with `Asia/Kuwait` while a valid branch or tenant setting remains available.

Determine aggregate report scope from the authorized report selection. A report spanning multiple branches uses one tenant context even when a particular page contains rows from only one branch.

The report timezone affects presentation only. Preserve data selection, report-period boundaries, business-day calculations and exported machine values.

### Money data boundaries

| Boundary | Required representation |
|---|---|
| Database money | Existing `numeric(14,3)` or `numeric(16,3)` |
| Application exact money | Canonical decimal strings and applicable bigint arithmetic |
| Operating currency | Existing GCC currency set |
| Dealership import purchase reference | Existing import-specific currency code and scale |
| Display | Existing currency-aware rounding, localized grouping and compatible prefix behavior |
| Input, CSV and provider-neutral output | Existing `formatMoneyPlain` and serialization contracts |

Keep the original decimal text independent from its localized output. Never reconstruct canonical values by parsing rendered strings.

A confirmed existing financial mismatch must produce a separate reproducible ticket under PM2. The formatting change must not create an additional loss or alter policy.

### Migration contingency

No migration is part of this design.

If implementation discovers an unavoidable persisted dependency:

1. Stop the affected schema work and document the reason and alternatives in the specification.
2. Describe the proposed migration as `<MIGRATION_NUMBER>` pending separate owner review.
3. Obtain the PM's contiguous migration number in merge order after approval.
4. Add a numbered SQL file under `drizzle/` and a corresponding `drizzle/meta/_journal.json` entry with a strictly newer `when`.
5. Never edit an applied migration.
6. Keep the migration compatible with the single startup transaction. Omit its own `BEGIN` and `COMMIT`.
7. Make data-moving statements idempotent.
8. Prove behavior on PGlite with two tenants, including defaults and existing rows.
9. Run `npm run validate:migrations`.
10. Include a `Data change` section in the PR if existing data changes, specifying affected rows and scope.
11. Never hand-apply SQL or perform production cleanup or purge without the owner's explicit authorization at that time.

## Formatter contracts

### Public integration points

| Entry point | Contract |
|---|---|
| `src/i18n/formatting.ts` | Pure framework-independent formatting factory using explicit validated context |
| `src/i18n/formatting-server.ts` | Request adapter using `getLocale()` and authorized settings supplied by the caller |
| `src/hooks/useFormatting.ts` | Client adapter using active locale, applicable company context and stable formatter reuse |
| `src/hooks/useCurrency.ts` | Preserve `fCurrency`, `currency`, `currencySymbol` and existing compatible call signatures |
| `src/hooks/useDateFormat.ts` | Preserve `fDate`, `fDateTime`, `dateFormat`, `timeFormat` and existing compatible call signatures |
| `src/lib/utils/date-format.ts` | Preserve existing public exports and operational date helpers |
| `src/lib/utils/money-values.ts` | Preserve existing public exports and canonical-value handling |
| `src/lib/money/format.ts` | Exact currency grouping, compatible prefix and low-level locale handling |
| `src/lib/dealership/import-currencies.ts` | Existing import-specific display, scale and serialization behavior |

### Semantic operations

| Operation | Required behavior |
|---|---|
| Count | Integer grouping, Latin digits and raw count retained for ICU plural selection |
| Quantity | Preserve domain precision and original numeric or canonical value |
| Percentage | Distinguish percentage points from ratios and scale exactly once |
| Compact number | Localized compact notation only for existing abbreviated chart displays |
| Money | Canonical decimal input, actual currency, exact grouping, sign, applicable scale and symbol/code/amount-only compatibility |
| Civil date | Validate Gregorian components and preserve calendar day independently of timezone |
| Wall time | Preserve stored hour and minute and apply clock presentation only |
| Instant | Convert a validated instant carrying `Z` or an offset into the effective display timezone |
| Relative time | Require `relativeTime(value, now)`, preserve unit policies and absolute fallback thresholds |
| Missing or invalid input | Preserve the caller's established placeholder or existing invalid-value contract |

Use locale-aware parts for date patterns, month names, day periods and monetary separators.

Do not use `Number`, `parseFloat`, `toFixed` or an `Intl` currency formatter to produce monetary displays.

Prefer authoritative balances. Otherwise use existing `subMoney` with unchanged operands and business rules.

### Low-level Arabic-Indic compatibility

This is a mandatory direct unit test of the existing money formatter's locale option.

```ts
expect(
  formatMoney('1234.500', 'KWD', {
    locale: 'ar-KW-u-nu-arab',
    symbol: false,
  }),
).toBe('١٬٢٣٤٫٥٠٠')
```

The formatter must render the complete fraction, including trailing zeros, in the requested numbering system.

Production Arabic and English amount-only expectations are both `1,234.500`. Do not add an Arabic-Indic production preference, alternate channel policy or application-level digit switch.

### Formatter lifetime

Create formatter instances once for each distinct effective option set within the active context.

- Reuse integer, quantity, percentage, date, time, relative-time and money-grouping formatters where their operation options match.
- Preserve exact monetary strings while reusing locale-specific grouping and separator resources.
- Memoize the client adapter against effective inputs.
- Keep server-side context request-local.
- Resolve settings before rendering rows.
- Avoid unbounded process-wide mutable caches.
- Do not use a previous reference time after a new rendering operation begins.
- Recompute affected output after a language, date pattern, clock, timezone, currency or applicable channel change.

Tests may instrument constructor calls or formatter creation through test-local spies. Do not add production diagnostic flags or a separate public instrumentation API solely for tests.

## Channel contracts

### Screen

Use the active application locale and applicable authorized company preferences. Recompute presentation after relevant changes while preserving source values.

For tenant-independent screens, use language conventions for missing date and clock settings and the deterministic timezone fallback.

### Server

Resolve the existing request locale through `getLocale()`.

Reuse authorized settings already supplied by the caller. Avoid globally shared mutable formatting state. Scope cached output by all applicable authorization and formatting inputs.

Where an endpoint also serves integrations, format at the first-party display boundary or use an existing compatible display representation. Preserve raw fields, types and legacy responses.

### Print

Capture locale, date pattern, clock setting, effective timezone, currency and applicable reference time when preview opens or direct printing starts.

Capture before asynchronous loading. Preserve the snapshot across preview rendering, iframe and popup execution. Reopening captures a new snapshot.

Preserve title, escaping, document identifiers and existing execution behavior.

### Receipt

Apply the print contract to both `ReceiptTemplate.tsx` and inline POS HTML.

Group monetary amounts at every supported width. Verify complete signs, currency codes and fractions at 58 mm, 80 mm and A4 where applicable.

Use the actual sale-column maximum and the larger synthetic layout fixture independently.

### Notifications

Resolve the language for each destination through the established recipient-language contract:

1. Verified saved recipient preference.
2. Applicable validated self-service flow language.
3. Arabic.

An operator's current language does not replace the recipient's preference. Manual addresses retain the existing fallback behavior.

Use one composition reference for the message. Resolve current date, time and year in the effective zone. Preserve appointment civil dates and stored wall times.

Preview uses explicit preview language and typed sample values. Delivery uses authorized records and the verified recipient context.

Preserve tenant-authored text, direct caller-supplied values, token names, escaping, sent history, OTPs and machine identifiers.

Background execution must work without request cookies.

### Notification persistence coverage

| Entry point | Required PGlite suite | Required evidence |
|---|---|---|
| `src/lib/notifications/templates/renderer.ts` | `src/lib/notifications/templates/__tests__/renderer.tenant.pglite.test.ts` | Authorized records and settings resolve correctly. Foreign records and out-of-scope branches supply no data. Exact balances and appointment values remain correct. |
| `src/lib/notifications/auto-trigger.ts` | `src/lib/notifications/__tests__/auto-trigger.tenant.pglite.test.ts` | Two tenants with distinct templates, recipients and settings. Trigger lookup, contact resolution, deduplication and log writes remain tenant-local. Foreign references cannot contribute data or cause cross-tenant delivery. |
| `src/app/api/send-notification/route.ts` | `src/app/api/send-notification/__tests__/route.tenant.pglite.test.ts` | Exercise the real `POST` route with authorized company context, foreign template and recipient references, restricted users and distinct tenant settings. Preserve company-screen restrictions, batch behavior and tenant-local writes. |

Each suite must exercise the named entry point directly with real PGlite persistence. Seed distinct tenant values that make accidental crossover observable.

Mock external transport. Use isolated authentication fixtures where necessary to establish the test identity. Do not replace database queries, tenant selection or persistence behavior with canned results.

Preserve the automatic trigger's established system-job scope and the manual route's existing company-screen restriction. Do not introduce branch access to an otherwise company-only route.

## Component and translation contracts

Read `.agents/skills/ui-sdk/SKILL.md` and `node_modules/@ui-sdk/react/docs/llms.txt` before selecting primitives.

For new components, consult the relevant headings in `node_modules/@ui-sdk/react/docs/core.md` and read `node_modules/@ui-sdk/react/docs/rendering.md`.

Migrate handwritten interactive components touched by each front-end batch to matching ui-sdk primitives. Preserve props, exports, refs, callbacks, keyboard behavior, accessible names and focus return.

Keep semantic print markup and data tables. Isolate mixed-direction amounts and identifiers with appropriate markup.

Reuse `src/i18n/messages.ts` and existing domain namespaces. Update both language files together when placeholders change.

Require recursive key and ICU argument parity. Preserve zero diff in:

- `messages/ar/common.json`
- `messages/en/common.json`
- `messages/ar/nav.json`
- `messages/en/nav.json`

## Quickstart and validation

This section is the station's complete validation guide.

### 1. Establish an isolated test environment

Work from the repository root and the assigned feature worktree.

Confirm the implementation branch and record the exact head before collecting evidence.

```sh
git branch --show-current
git rev-parse HEAD
git status --short
```

Use the repository's installed dependencies and existing Jest, React Testing Library, PGlite and Playwright infrastructure.

Use real isolated PGlite instances for persistence behavior. Follow the existing journal-based test setup where migrations are needed inside a disposable PGlite instance.

Never run `db:migrate`, `db:push`, `db:seed*` or `drizzle-kit` against a database. Never connect tests to shared or production data.

For browser tests, use an isolated local application with controlled fixtures and simulated notification transport. Verify the effective test URL and browser fixture configuration before running workflows. Ensure no pre-existing application server connected to another environment is reused.

### 2. Establish failing regression evidence

The independent test author writes tests before the corresponding implementation changes.

Record the failing assertion for each applicable defect or missing behavior. Preserve existing meaningful assertions. A characterization test for an already-correct contract may pass initially.

Require pre-fix evidence for precision loss, invalid timezone resolution, aggregate report timezone selection and incorrect recipient/context handling wherever the old code exhibits those defects.

### 3. Foundation checkpoint

Run all foundation suites after implementation:

```sh
npx jest --ci --runInBand --runTestsByPath src/i18n/__tests__/formatting.test.ts src/hooks/__tests__/useFormatting.test.tsx src/i18n/__tests__/request-locale.test.ts src/components/i18n/__tests__/AppIntlProvider.test.tsx src/i18n/__tests__/formatting-context.pglite.test.ts src/i18n/__tests__/formatting-performance.test.ts
```

Verify:

- Both application locales and formatting tags.
- Cookie, account and default precedence.
- Interleaved request isolation.
- Same-route language and setting changes.
- Gregorian civil dates and clock preferences.
- Every timezone precedence and invalid-value case.
- Two tenants and authorized versus forbidden branches.
- Stable initial rendering and hydration.
- Measured settings-read and formatter-construction counts.

### 4. Currency checkpoint

Run all currency suites, including the precision regression:

```sh
npx jest --ci --runInBand --runTestsByPath src/lib/money/__tests__/format.test.ts src/hooks/__tests__/useCurrency.test.tsx src/lib/utils/__tests__/money-values.test.ts src/lib/dealership/__tests__/import-currencies-formatting.test.ts src/i18n/__tests__/money-formatting.test.ts
```

Verify the complete monetary matrix, low-level Arabic-Indic fixture, actual currency scales, unchanged plain serialization, independent import scales and exact subtraction.

Extend the measured formatter-reuse checks to the completed money path.

### 5. Temporal and workflow checkpoints

Run each story's focused suites using `npx jest --ci --runInBand --runTestsByPath` with the complete test paths assigned to that story in `tasks.md`.

Include the date utility and hook, timeline, comments, account relative-time, notification log, sales, POS, inventory, report, export, staff, workspace and print suites as applicable.

For report tests, exercise both a single-branch control and a multi-branch aggregate report with reversed row order.

For every tenant-data story, run the assigned PGlite suites alongside its presentation tests.

### 6. Notification isolation checkpoint

Run all three entry-point suites directly:

```sh
npx jest --ci --runInBand --runTestsByPath src/lib/notifications/templates/__tests__/renderer.tenant.pglite.test.ts src/lib/notifications/__tests__/auto-trigger.tenant.pglite.test.ts src/app/api/send-notification/__tests__/route.tenant.pglite.test.ts
```

Run preview, recipient-locale, delivery, substitution, sanitization and existing batch tests as well.

Record separate results for renderer, automatic trigger and manual route. Confirm that simulated delivery produced no external request.

### 7. Required fixtures

| Area | Fixtures and expected behavior |
|---|---|
| Locale | Arabic and English, opposing cookies and account preferences, invalid preferences, request isolation and same-route switching |
| Reference time | `2026-01-02T09:00:00Z`, three minutes before and after, just now, invalid input and seven-day boundary |
| Money | `0.000`, `0.001`, `12.500`, `1234.500`, `-1234.500`, `99999999999.999`, `9999999999999.999` |
| Receipt capacity | `99,999,999,999.999` at the sale-column maximum and `9,999,999,999,999.999` as a synthetic formatter/layout fixture at 58 mm and 80 mm |
| Currency compatibility | Code, symbol, amount-only, established three- and two-decimal GCC behavior, import scales, unchanged plain serialization |
| Low-level digit compatibility | `ar-KW-u-nu-arab` amount-only `1234.500` KWD produces `١٬٢٣٤٫٥٠٠` |
| Production digits | Arabic and English amount-only `1234.500` KWD produce `1,234.500` |
| Ordinary numbers | Zero, plural counts, fractional quantities, percentage points `12.5`, ratio `0.125` |
| Civil dates | `2026-01-02`, `2024-02-29`, invalid leap day, missing values, five tenant patterns |
| Wall time | `09:05`, both clock choices, localized day periods |
| Instant | `2026-01-01T21:05:00Z`, January 2 at `00:05` in Kuwait and January 1 at `21:05` in UTC |
| Zones | `Asia/Kuwait`, `UTC`, `Asia/Dubai`, `America/New_York`, null inheritance and invalid candidates at every level |
| Aggregate report | Tenant `UTC`, branches `Asia/Kuwait` and `America/New_York`, same instant in both rows, tenant time in both rows, unchanged result after reversing row order |
| Channels | Same document on screen, inline receipt, shared print, SMS and email, including opposing recipient languages |
| Machine contracts | Raw API fields, CSV values, inputs, identifiers, barcode payloads, OTPs, report ordering and date boundaries |

### 8. Measurable performance test

Use a deterministic fixture with identical operation options and the same effective context.

1. Prepare 1-row and 100-row datasets containing the same types of counts, quantities, percentages, dates, instants and monetary amounts.
2. Reset test-local counters before each independent workload.
3. Count actual calls to the authorized settings loader and settings requests. Instrument real settings queries in the PGlite context suite separately from unrelated business-data queries.
4. Count formatter constructions for the distinct operation/options combinations used by the workload. Exclude test setup, fixture creation and unrelated framework initialization.
5. Render each workload through the same production adapter and formatting paths.
6. Assert that displayed values, row count, raw data, order and reference time are correct.
7. Assert that settings-read and request counts are identical for both sizes.
8. Assert that formatter-construction counts are identical for both sizes and stable formatter references are reused within the same effective context.
9. Repeat the operations within an already initialized context and assert zero additional constructions for existing operation/options combinations.
10. Change a relevant preference and verify correct output invalidation, then interleave another tenant to verify isolation.

Required relationships:

```text
settingsReads(100) = settingsReads(1)
settingsRequests(100) = settingsRequests(1)
formatterConstructions(100) = formatterConstructions(1)
additionalConstructionsForWarmOptions = 0
```

The underlying fixture must exercise real formatting and context resolution. Where settings are supplied by an existing authorized parent, zero additional settings reads is valid. Include a loader-backed case proving that the measurement detects an actual settings read.

Use construction and query counts as the acceptance measurements. Wall-clock timings alone cannot satisfy this test.

### 9. Responsive and accessibility QA

Check every changed screen in all eight combinations.

| CSS viewport | Arabic RTL | English LTR |
|---|---|---|
| 390 px | Required | Required |
| 820 px | Required | Required |
| 1024 px | Required | Required |
| 1440 px | Required | Required |

Include dense ledger rows, stock lists, POS totals and refunds, activity lists, settings logs, account messages, charts and print previews.

Verify:

- `document.documentElement.scrollWidth <= document.documentElement.clientWidth`.
- Phone tables retain every column, use a smaller font and scroll within their own container.
- The final column remains reachable without page movement.
- No table-to-card conversion.
- Interactive targets are at least 44 × 44 CSS px below 1280 px.
- Signs, decimal tails, currency codes, long identifiers and dates remain visible and correctly ordered.
- Keyboard interaction, accessible names, focus return and logical alignment remain intact.
- Thermal 58 mm, thermal 80 mm and A4 output remain legible without clipping.

Capture evidence by screen, locale, viewport and exact head.

### 10. Explicit Playwright execution

`jest.config.js` excludes `e2e/`. Run Playwright independently.

After the corresponding scenarios and isolated fixture environment are ready, execute:

```sh
npx playwright test --project=ui-workflows e2e/tests/ui-workflows/09-formatting-responsive.spec.ts e2e/tests/ui-workflows/10-formatting-channels.spec.ts
```

Run the affected existing workflows against the same isolated environment:

```sh
npx playwright test --project=ui-workflows e2e/tests/ui-workflows/03-purchasing.spec.ts e2e/tests/ui-workflows/04-pos-sales.spec.ts e2e/tests/ui-workflows/05-work-orders.spec.ts e2e/tests/ui-workflows/06-accounting.spec.ts e2e/tests/ui-workflows/07-inventory.spec.ts
```

Provide the required isolated fixture state before execution. A successful command that discovers no applicable tests, skips the required scenarios or returns early because state is absent does not establish coverage.

Record the exact command, head, project, executed scenarios, pass/fail/skip counts, report location and screenshot evidence. Investigate failures and rerun affected scenarios following fixes.

### 11. Mandatory gates

Run from the repository root before review of every implementation PR and after each fix round.

```sh
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

Require successful exits and zero ESLint errors.

Investigate any load-sensitive failure, rerun the affected suite independently and record both outcomes in the PR. Never weaken, delete or skip tests to make a run pass.

### Phase 1 gate

**PASS — planning content complete.**

This plan contains the research outcomes, constrained data-model fields, formatter contract, channel contract, isolation strategy, performance acceptance method and complete validation guide.

The specification contains the dated authoritative answers. The tasks consume these completed definitions.

No implementation task is responsible for creating missing planning artifacts or obtaining confirmation of the settled decisions.

## Phase 2 — Implementation and verification sequence

| Part | Delivery boundary | Acceptance |
|---|---|---|
| 2.7a | Formatting factory, adapters, context and isolation | Client/server parity, deterministic timezone resolution, request isolation, measured settings and formatter reuse |
| 2.7b | Exact currency and compatibility helpers | Exact signed values, grouping, established scales, complete low-level digit compatibility and unchanged serialization |
| 2.7c | Dates, comments, timeline and relative times | Stable civil dates and wall times, shared clock, localized wording and preserved cutoffs |
| 2.7d | Sales, service, POS and inline receipt | Consistent sale, refund, shift and reprint values |
| 2.7e | Inventory, purchasing and barcode labels | Consistent quantities, dates and prices with unchanged encoded values |
| 2.7f | Accounting, report families and staff | Correct posting days, balances, percentages, payroll, audit output and multi-branch tenant-timezone reports |
| 2.7g | Shared controls, workspace, settings and remaining live screens | Localized display values, measured reuse and stable raw contracts |
| 2.7h | Seven shared templates and print execution | Snapshot consistency across preview, direct print, iframe and popup |
| 2.7i | SMS, email, previews and product-authored delivery | Recipient-specific exact rendering and independent two-tenant coverage of all changed notification entry points |
| 2.7j | Inventory reconciliation and integration | Complete dispositions, responsive and channel evidence, Playwright results and passing gates |

The POS batch owns `src/app/c/[slug]/pos/page.tsx` for both register presentation and inline receipt generation.

The US3 owner releases work-order and insurance-estimate preview entry points before US7 integrates its snapshot contract.

Shared files receive one implementation owner per batch.

## Testing approach

- Write a failing regression test before each applicable bug fix, including monetary precision and timezone defects.
- Assign tests to a different model from the implementation writer.
- Use real PGlite persistence for database behavior.
- Include two tenants, permitted scope and applicable out-of-scope references in every changed tenant-data path.
- Mock external notification transport and isolate the authentication boundary where required. Preserve actual database behavior.
- Preserve existing meaningful regression assertions.
- Update obsolete presentation expectations only with a documented decision and equivalent or stronger coverage.
- Run every focused suite assigned to the current phase before declaring its checkpoint complete.
- Repeat applicable isolation, performance, responsive, Playwright and delivery checks for every independently delivered part.

## Delivery and review

The lead owns briefs, Spec Kit commands, gate execution, diff inspection, commits and PR creation. Implementers never commit or push.

Follow `.specify/memory/constitution.md`, `docs/pospay/PIPELINE.md` and the binding station decisions.

1. Preserve the required sequence of `/speckit-specify`, `/speckit-clarify`, `/speckit-plan`, `/speckit-tasks`, `/speckit-analyze` and `/speckit-implement`, accounting for the existing pre-constitution specification.
2. Use the prescribed read-only specification-author route for specification and plan drafting and the independent money-plan critique.
3. Confirm live model availability before dispatch. Apply PM4's station assignment.
4. Assign MiniMax M4 through `mcode` for implementation and applicable fixes. Use `minimax/MiniMax-M4` with the pipeline's applicable effort.
5. Assign independent tests to `gemini-4-hydrogen-high`.
6. Classify money and tenancy work as heavy.
7. Run the four mandatory gates and affected Playwright scenarios before review.
8. Conduct read-only heavy review through Codex sol, `gpt-6.2-sol`, followed by carbon debate, `gemini-4-carbon-high`. Both families differ from the MiniMax implementer.
9. Limit heavy local review to three rounds. A fourth requires the owner's approval. Respect any stricter applicable UI round limit.
10. Record findings and disposition. Fix accepted findings and rerun all mandatory gates and affected focused checks.
11. The lead inspects the final diff, commits and pushes only to `pospay`.
12. The PM posts `@codex review` on heavy PRs and merges only after applicable reviews, findings and exact-head CI are green.
13. After every merge, ops performs read-only checks of the container, migrations, logs, `/api/health` and `/login`.

Production mutations remain separately authorized. Keep secrets, `.env*` and `graphify-out/` out of commits.

## Risks

| Risk | Mitigation | Verification |
|---|---|---|
| Decimal precision lost before display | Trace canonical sources and remove floating-point presentation conversions | One-fil, negative, maximum and balance regressions |
| Existing stored/displayed mismatch | Preserve PM2 behavior and record reproducing evidence separately | Source-versus-display comparison and separate ticket when confirmed |
| Unsupported sale fixture inserted into storage | Separate `numeric(14,3)` sale capacity from the larger synthetic fixture | PGlite storage-boundary test and independent layout fixtures |
| Civil day shifts across zones | Validate civil dates separately from instants | UTC, Kuwait and west-of-UTC fixtures |
| Invalid timezone suppresses a valid lower-level setting | Validate and skip each invalid candidate independently | Candidate-by-candidate precedence tests |
| Aggregate report follows a branch timezone | Resolve tenant context once per multi-branch report | Opposing branch zones, reversed row order and tenant fallback cases |
| Host-dependent or stale relative wording | Supply one explicit clock and share initial hydration reference | Fixed-clock component and hydration tests |
| Cached output leaks another locale or tenant | Scope caches by authorization and presentation context | Interleaved opposing-context tests |
| Settings reads or formatter construction scale with row count | Resolve context before loops and reuse instances | Instrumented 1-row and 100-row workloads |
| Receipt changes after language switching | Capture complete settings before asynchronous work | Preview-switch-print and reopen tests |
| Notification uses operator language | Resolve each recipient independently without request cookies | Mixed-recipient batch and manual-address tests |
| Tenant data crosses notification entry points | Apply wrappers, explicit predicates and applicable scope validation | Separate renderer, trigger and route PGlite suites |
| Raw API or chart values change | Format at first-party display boundaries | Response, order, value and export assertions |
| Thermal or RTL clipping | Exercise complete signed amounts at actual paper widths | Browser and print evidence |
| Inventory misses indirect formatting | Reconcile helpers, templates, JSX and live legacy imports | Final call-site disposition register |
| Broad UI migration causes unrelated regressions | Restrict SDK work to touched components | Keyboard, focus, callback and responsive coverage |
| Browser tests appear covered by Jest | Execute the Playwright project explicitly | Recorded executed scenario counts and reports |

## Complexity Tracking

The following entries record how the binding PM decisions apply to this station. The authoritative decision text and attribution are in `spec.md`.

| Decision | Status | Reason and scope | Alternative excluded |
|---|---|---|---|
| PM1 — Specification location | Approved station exception | Station 2.7 predates ratification. Its configured directory remains `docs/pospay/specs/i18n-2-7-formatting/`. The exception is limited to this pre-existing station. | Moving the directory would disrupt the existing feature pointer and station history. |
| PM2 — Currency behavior | Approved preservation | Keep storage at three decimals and preserve established currency-specific presentation, arithmetic and serialization. Confirmed pre-existing financial discrepancies receive separate tickets. | Changing SAR, AED or QAR policy or rewriting historical amounts exceeds this presentation station. |
| PM3 — Dealership imports | Approved scope boundary | Retain existing import-only purchase currencies and precision. Operating currencies remain GCC-only. | Extending the operating currency set changes product scope. |
| PM4 — Review independence | Approved station routing | M4 implements. Hydrogen writes independent tests. Codex sol reviews, followed by carbon debate. The reviewer families differ from the implementer's family. The heavy review depth, round limits, bot review and PM merge remain applicable. | Assigning M4 to debate M4's implementation would violate reviewer independence. |
| PM5 — Timezone precedence | Approved technical decision | Validate document/event, authorized branch, tenant and fallback candidates in order. Use the tenant timezone for multi-branch reports. | Host-local or row-dependent report zones create inconsistent presentation. |
| PM6 — Touch-target breakpoint | Approved stricter requirement | Require 44 × 44 CSS px below 1280 CSS px. | Applying the lower constitutional minimum alone would omit the station's 1024 px touch requirement. |
