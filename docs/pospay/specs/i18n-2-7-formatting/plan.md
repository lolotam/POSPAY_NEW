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
- Preserve canonical decimal sources, exact arithmetic, bigint arithmetic where applicable, scale-3 storage, server-authoritative totals and existing currency-specific financial rounding rules under K1.
- Preserve established GCC display scales. Keep presentation formatting separate from storage preparation and financial calculations.
- Leave pre-existing non-GCC dealership import currency paths untouched under PM3. Record a backlog ticket requesting an explicit constitutional exception.
- No new runtime formatting dependency or framework upgrade.
- No changes to `common` or `nav`.
- No widening of tenant, company, business or branch access.
- No changes to payment protocols, serialized money, report periods, scheduling, tax, FX, ledger posting or historical messages.
- Every component touched by the station's UI tasks follows the ui-sdk migration and inventory rule.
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

Classify pre-existing non-GCC dealership import currency occurrences as PM3 exclusions. Discovery provides evidence of the boundary and grants no authority to approve or modify those paths.

The implementation baseline refresh and delivery reconciliation are execution evidence. They do not defer research or design decisions.

## Constitution Check

**Constitution**: `.specify/memory/constitution.md`, version `1.1.0`, ratified 2026-12-12, last amended 2026-12-12 (owner amendments K1–K4).

**Planning assessment**: Principles I–VII PASS. Principle VII — **PASS under K3 (constitution 1.1.0)**. K3, ratified by the owner in constitution 1.1.0 on 2026-12-12, states that the reviewer is never from the implementer's family at any tier, and that MiniMax-implemented work is reviewed by Codex sol with the heavy debate by a model outside MiniMax (carbon is the example it names). The PM4 routing of this station is that rule, so it is no longer a deviation. The assessment incorporates owner item K1, the PM decision dated 2026-12-12 and the documented pre-constitution location exception, which stays an approved station exception in Complexity Tracking.

| Principle | Status | Design and enforcement |
|---|---|---|
| I. Tenant Isolation | PASS | Reuse authorized tenant context. All tenant reads and writes use `withTenant`, `withTenantTransaction` or applicable `withAuthTenant*` wrappers, explicit tenant predicates and validated company, business and branch scope. No privileged tenant-row lookup by client ID alone. Every changed tenant-data path requires real two-tenant PGlite coverage, including the authorized daily-summary timezone read and separate renderer, automatic trigger and manual send tests. |
| II. Money Correctness | PASS | Apply owner item K1 and the merged `money-3dp` financial decisions. Preserve exact decimal sources, bigint arithmetic, scale-3 storage, existing currency-specific minor-unit rounding, half-up per-line rounding and server-authoritative totals. Characterize storage and calculation outputs for all six GCC currencies independently of display policy. Preserve drawer, ledger, open-shift, tender-refund and Customer Advances rules. Leave pre-existing non-GCC dealership import currencies untouched and outside station scope under PM3. Record a backlog ticket for an explicit constitutional exception. A separate payments ticket opens only if the owner rejects K1. Require failing regressions before presentation fixes. |
| III. Test-Backed Delivery | PASS | Independent test authors establish failing regression coverage before fixes. Persistence tests use PGlite only. No weakened, skipped or deleted assertions. All four mandatory gates pass before review and after fixes. Playwright runs separately. Record isolated reruns of load-sensitive failures. |
| IV. Migration Discipline | PASS | Existing settings suffice. No migration is planned. Any independently approved schema dependency must follow the migration contingency below. |
| V. Arabic-First, Responsive UI | PASS | Arabic RTL and English LTR, Latin digits, Gregorian dates, effective tenant settings and translated text. Inventory every component touched by UI tasks, migrate suitable equivalents to ui-sdk and preserve public contracts. Record specific reasons where no suitable equivalent exists. Verify every changed screen at 390, 820, 1024 and 1440 CSS px. Preserve every table column and internal horizontal scrolling. Require 44 × 44 CSS px targets below 1280 px. |
| VI. Production and Secret Safety | PASS | PGlite and isolated fixtures only. Production remains read-only. No secrets, `.env*`, `graphify-out/`, bare `git stash` or push to `origin`. The lead uses `pospay` only. Ops performs read-only post-merge checks. |
| VII. Spec-Driven Delivery | PASS under K3 (constitution 1.1.0) | Retain the approved pre-constitution station directory and dated decisions. Use the Spec Kit sequence, independent money-plan critique, pipeline-default MiniMax M3.1 Flash implementation and fixes, independent hydrogen tests and heavy review through read-only Codex sol followed by independent carbon debate. K3 of constitution 1.1.0 requires exactly this: a reviewer outside the implementer's family at every tier, Codex sol for MiniMax-implemented work, and a heavy debate by a model outside MiniMax. Record the routing in Complexity Tracking and examine it in every round. Preserve round limits, bot review, lead commits and PM merge responsibilities. One station or scoped part per PR. No speculative options, flags or tables. |

Every subsequent Codex sol review round and every carbon debate round must repeat the complete constitutional assessment against the exact reviewed candidate. Include all seven principles and every documented deviation in Complexity Tracking. Record the result of each principle, the disposition of each applicable deviation, the evidence examined and any findings.

The planning assessment does not substitute for execution-stage review evidence. Record the full base SHA and reviewed content fingerprint or tree hash before each round. Associate both review stages with that same candidate.

### Decision compliance

| Decision | Status | Implementation consequence |
|---|---|---|
| D1–D2 | Settled | Latin digits in every production channel. Alternate-digit coverage is limited to the specified low-level compatibility fixture. |
| D3–D4 | Settled | Gregorian dates and applicable tenant date and clock settings. |
| D5 | Settled | Grouped receipt amounts at all supported widths. |
| D6 and PM5 | Settled | Deterministic validated timezone inheritance and tenant-timezone multi-branch reports. The summary handler loads the authorized selected branch's timezone from `branches.timezone`. |
| PM1 | Approved station exception | Preserve the configured pre-constitution feature directory. |
| PM2 | K1 applied | Preserve scale-3 storage and existing financial rounding to the currency's minor unit. Pin current storage, calculation, display and serialization outputs for all six GCC currencies. A payments ticket opens only if the owner rejects K1. |
| PM3 | Outside station scope | Leave pre-existing non-GCC dealership import currency code and data untouched. The station grants no approval or exception. Record the backlog ticket for an explicit constitutional exception. |
| PM4 | PASS under K3 (constitution 1.1.0) | MiniMax M3.1 Flash implements and fixes. Hydrogen writes independent tests. Codex sol reviews, followed by independent carbon debate outside the MiniMax family. The previous Codex implementation assignment is withdrawn. K3 of constitution 1.1.0 ratifies this routing. |
| PM6 | Approved stricter UI requirement | 44 × 44 CSS px below 1280 px. |

**Planning gate**: Planning content complete; Principle VII is PASS under K3 (constitution 1.1.0). Phase 0 research, Phase 1 data-model constraints, formatter contracts, channel contracts and validation instructions are included below.

Implementation still requires the normal independent critique, updated cross-artifact analysis and execution checks. This documentation assessment makes no claim that implementation, tests, CI or reviews have already run.

T008 may reopen a conflicting settled decision through the PM and owner authority if subsequent analysis establishes a genuine constitutional conflict beyond the K3 routing ratified in constitution 1.1.0. Record the resolution and repeat the affected planning checks before implementation proceeds.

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
│   ├── useSelectedBranch.ts
│   ├── usePrint.ts
│   └── __tests__/
├── components/
│   ├── i18n/AppIntlProvider.tsx
│   ├── providers/CompanyContextProvider.tsx
│   ├── layout/BranchSwitcher.tsx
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
│   │   │   └── daily-summary/page.tsx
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
│       ├── branches/options/route.ts
│       ├── pos-daily-summary/route.ts
│       ├── workspace/chart-data/route.ts
│       ├── send-notification/route.ts
│       ├── notification-templates/route.ts
│       ├── appointments/route.ts
│       └── sales/[id]/route.ts
├── lib/
│   ├── db/
│   ├── branches/
│   │   ├── report-filter.ts
│   │   ├── scope.ts
│   │   └── timezone.ts
│   ├── money/
│   ├── utils/
│   ├── dealership/import-currencies.ts      # PM3 exclusion, untouched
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

**Selected approach**: Retain canonical decimal strings until the existing exact money module formats them. Preserve K1 storage and currency-aware financial rounding.

**Evidence**: `src/lib/money/currencies.ts` defines existing GCC minor-unit scales. `src/lib/money/money.ts` supplies exact arithmetic and currency-aware rounding. `src/lib/money/format.ts` already groups whole digits through `BigInt`. Purchase invoice and notification paths currently parse decimal values as floats.

For example, converting `9999999999999.999` through a JavaScript floating-point number can produce `9999999999999.998` when rendered to three decimal places. The exact source must remain available.

`subMoney` derives its output precision from `currencyDecimals(currency)`. `toDbAmount` rounds to that precision before converting the result to the storage scale.

The merged `docs/pospay/specs/money-3dp/spec.md` records the owner decisions governing these scales and rounding boundaries. Its US2 scenarios explicitly cover two-decimal calculation and half-up rounding before storage for SAR, AED and QAR.

The read-only analysis of implementation head `5e0d237f24737ac7f93cfdd19e0216ecc83454ff` identified the existing helper outputs reproduced in the specification's K1 matrix. Those results are characterization targets. Real PGlite persistence evidence remains an implementation task.

**Reason**: Grouping can be localized without changing financial rules. PM2 preserves scale-3 storage, currency-specific computation and presentation separately. PM3 excludes all pre-existing non-GCC dealership import currency paths. The station provides no approval for those paths.

**Alternatives considered**: Floating-point currency formatting loses precision. Changing the supported scales, currency selection or arithmetic exceeds station scope. Requiring three minor digits for SAR, AED and QAR would contradict K1 and the merged financial decisions.

### R3. Temporal semantics

**Selected approach**: Distinguish Gregorian civil dates, stored wall times, absolute instants and relative times.

**Evidence**: Existing date helpers contain host-local getters and English locale defaults. The tenant schema already exposes date, clock and timezone preferences. An existing branch timezone validator is available.

**Reason**: Civil dates and wall times carry different semantics from instants. Explicit timezone resolution avoids host-dependent rendering and hydration differences.

**Alternatives considered**: Parsing every input into a host-local `Date` can shift business days. Viewer-local time conflicts with D6 and PM5.

### R4. Timezone selection and multi-branch reports

**Selected approach**: Validate timezones using `src/lib/branches/timezone.ts`. Resolve each applicable level independently. Resolve aggregate report context once using the tenant timezone.

The authoritative single-branch setting is `branches.timezone` in `src/lib/db/schema.ts`. For the POS daily summary, the existing authorized summary handler owns its retrieval.

**Evidence**:

- `src/hooks/useSelectedBranch.ts` exposes the selected branch identifier and normalizes `all` to `null`.
- `src/components/layout/BranchSwitcher.tsx` loads the permitted active branch choices through `/api/branches/options`.
- `src/app/api/branches/options/route.ts` currently returns branch names, codes, identifiers and default status without timezone.
- `src/app/api/branches/route.ts` exposes timezone for management operations under separate permissions.
- `src/app/api/pos-daily-summary/route.ts` already checks `managePOS`, establishes tenant context and resolves the scope-aware report selection.
- `src/lib/branches/report-filter.ts` validates branch existence and membership while preserving report access to authorized historical branches.
- `src/lib/branches/timezone.ts` exports `isValidTimeZone`.

For the selected-branch summary, perform one explicit tenant-and-authorized-branch lookup inside the existing summary transaction. Pass a valid candidate through optional response metadata. Preserve the summary JSON contract and existing operation selection.

**Reason**: The summary handler already establishes the authority to read the selected report. Loading its applicable timezone within that boundary avoids a management permission dependency and prevents the selected identifier from acting as authorization.

A multi-branch report requires one consistent display reference. Selecting a row's branch timezone can make the report change when rows are reordered.

**Alternatives considered**: Taking the first available branch, trusting a browser-stored timezone, querying the management endpoint, silently using the browser timezone or defaulting immediately when a higher level is invalid would violate PM5 or the existing scope contract.

### R5. Output channels

**Selected approach**: Capture print context before asynchronous work. Resolve notification context per recipient. Share typed value formatting between preview and delivery.

**Evidence**: `PrintPreview` and `usePrint` already capture parts of the print context. Recipient locale handling already exists in 2.6. Notification rendering and preview contain distinct date and amount formatting.

**Reason**: Printed documents must preserve the state at the start of the action. Recipient-facing values must follow the recipient's established language contract.

**Alternatives considered**: Reading current UI state at print execution risks inconsistent documents. Reading operator cookies during background delivery risks incorrect recipient language.

### R6. Tenant authorization

**Selected approach**: Reuse approved tenant wrappers, explicitly filter by tenant and validate applicable scope before reading settings or referenced rows.

**Evidence**: The renderer, automatic trigger and manual send route are distinct tenant-data entry points. The renderer has existing PGlite coverage. Each additional changed path requires direct persistence coverage.

The daily-summary timezone lookup is an additional tenant-data read and requires direct coverage of the actual summary handler.

**Reason**: Renderer-level tests alone cannot prove the automatic trigger's template lookup, deduplication or recipient resolution, or the manual route's authorization and write behavior. Component fixtures alone cannot prove the scope of the branch timezone lookup.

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

D1–D6 and PM1–PM6 establish the required station decisions, including K1 and the PM4 routing, which K3 of constitution 1.1.0 ratifies. Existing settings support the design. No database migration, framework upgrade or new runtime formatting dependency is required.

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
| `FormattingContext.timeZone` | Validated authorized business context | Required effective IANA timezone. PM5 determines inheritance. A selected daily-summary branch candidate comes from the authorized summary response. The final fallback is `Asia/Kuwait`. |
| `FormattingContext.currency` | Authorized tenant or document currency | Existing supported GCC operating currency for monetary consumers. Preserve the actual code and current compatibility rules. Exclude pre-existing non-GCC dealership import currency paths under PM3. |
| `referenceTime` | Request, list, document or message composition clock | Explicit valid reference instant shared across consumers of the same rendering operation. Required for relative-time and current-time output. |

Use `intlLocaleOf` to derive the formatting tag. Apply Gregorian calendar semantics explicitly.

The provider locale, translation dictionaries and HTML language remain `ar` or `en`. The channel identifies a current consumer and does not create configurable speculative policies.

### Existing persisted settings

| Existing field | Verified source | Constraint and treatment |
|---|---|---|
| `tenants.dateFormat` | `src/lib/db/schema.ts:322` | Existing non-null `varchar(20)` with default `DD/MM/YYYY`. Validate against the five supported presentation patterns. |
| `tenants.timeFormat` | `src/lib/db/schema.ts:323` | Existing non-null `varchar(10)` with default `12h`. Validate against `12h` and `24h`. |
| `tenants.timezone` | `src/lib/db/schema.ts:324` | Existing non-null `varchar(50)` with default `Asia/Kuwait`. Validate before use. |
| `branches.timezone` | `src/lib/db/schema.ts:894` | Existing nullable text. Load within authorized tenant and branch scope. Null, empty or invalid values inherit the next valid authorized level. |
| `sales.total` | `src/lib/db/schema.ts:2554` | Existing non-null `numeric(14,3)`. Maximum positive value `99999999999.999`. Preserve the canonical decimal source and K1 storage-preparation behavior. |
| `sales.branchId` | `src/lib/db/schema.ts` | Existing required UUID. Validate the document's tenant relationship and applicable branch scope before using its settings. |

`src/app/c/[slug]/layout.tsx` currently supplies date and clock settings. Extend `src/components/providers/CompanyContextProvider.tsx` with the authorized tenant timezone using the existing settings source.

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

### Selected-branch timezone loader

The POS daily-summary workflow uses these existing integration points.

| Responsibility | Existing owner | Station behavior |
|---|---|---|
| Company identity and tenant preferences | `src/app/c/[slug]/layout.tsx` and `src/components/providers/CompanyContextProvider.tsx` | Expose authorized `tenantId`, `dateFormat`, `timeFormat` and `timezone`. |
| Requested branch selection | `src/hooks/useSelectedBranch.ts` | Continue supplying the per-tenant `branchId` from the shared header selection. `null` means aggregate selection. |
| Branch selection UI | `src/components/layout/BranchSwitcher.tsx` and `src/app/api/branches/options/route.ts` | Preserve the existing authorized options and switch behavior. No management permission is added. |
| Report authorization | `src/app/api/pos-daily-summary/route.ts` and `src/lib/branches/report-filter.ts` | Retain `authWithCompany`, `managePOS`, `withTenant`, `scopeOf(session)` and `resolveBranchFilter`. |
| Branch setting | `branches.timezone` in `src/lib/db/schema.ts` | Read once for the successfully authorized single branch, filtered by tenant and resolved branch ID. |
| Zone validation | `src/lib/branches/timezone.ts` | Validate with `isValidTimeZone`. Apply PM5 inheritance when a setting is missing or invalid. |
| First-party transport | Successful `GET /api/pos-daily-summary` response | Set optional `X-PosPay-Branch-Timezone` metadata for a valid authorized branch timezone. Preserve existing response JSON, status codes and parameters. Omit metadata for aggregate, invalid or absent candidates and all refusals. |
| Refresh and display | `src/app/c/[slug]/pos/daily-summary/page.tsx` | Re-fetch the summary and candidate together on selection changes. Use one active request identity and recompute both shift times through the shared formatter. |

The summary owner performs the lookup inside the existing `withTenant` callback, after the current call to `resolveBranchFilter` returns a successful result.

Use the resolved `branch.branchId` when present. The lookup must include both `eq(branches.tenantId, session.user.tenantId)` and `eq(branches.id, branch.branchId)` and retain the authorized scope established by the resolver.

An absent or aggregate selection performs no selected-branch timezone lookup. An invalid or missing timezone value falls through to the tenant setting. A branch refusal remains a refusal and must never be converted into an authorized fallback response.

Use the existing report-filter semantics for inactive historical branches. Do not change the report's data access by substituting the active-only switcher list.

The page must associate its loaded summary and timezone with the current tenant, branch and selected date. On a branch change, invalidate the previous branch candidate and request the new authorized summary. Ignore a stale response after a newer request has become active. Avoid displaying the old branch's shifts using the new branch's timezone.

Changing locale, clock preference or tenant timezone recomputes the applicable presentation without modifying original timestamps or summary calculations.

Cover the read directly through `src/app/api/pos-daily-summary/__tests__/route.timezone.pglite.test.ts` using real PGlite, two tenants and authorized and unauthorized branch fixtures. Retain the existing `branch-reports.pglite.test.ts`, `branch-scope-reports.pglite.test.ts` and `money-reports.pglite.test.ts` coverage.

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

The daily summary follows the aggregate algorithm for `branchId = null`, omitted branch selection, an empty branch parameter or `all`.

The report timezone affects presentation only. Preserve data selection, report-period boundaries, business-day calculations and exported machine values.

### Money data boundaries

| Boundary | Required representation |
|---|---|
| Database money | Existing `numeric(14,3)` or `numeric(16,3)` at scale 3, after established currency-specific financial rounding |
| Application exact money | Canonical decimal strings and applicable bigint arithmetic, retaining established currency minor-unit results |
| Operating currency | Existing GCC currency set |
| Pre-existing non-GCC dealership import currencies | Outside Station 2.7 under PM3. Leave all related implementation and data untouched. Record the separate constitutional-exception backlog ticket. |
| Display | Existing currency-specific presentation scales, localized grouping, compatible prefix behavior and presentation rounding without mutation of the source |
| Input, CSV and provider-neutral output | Existing `formatMoneyPlain` and serialization contracts |

Keep the original decimal text independent from its localized output. Never reconstruct canonical values by parsing rendered strings.

Test three distinct boundaries independently:

1. Exercise the existing `toDbAmount` preparation and verify the scale-3 value read back through real PGlite persistence.
2. Exercise the actual affected computational path and compare its pre-presentation value with an independent expectation at the currency's established minor-unit precision.
3. Render the exact source using the established currency display scale. Verify that rendering changes neither the stored nor the computational representation.

For KWD, BHD and OMR, `toDbAmount('1234.567', currency, { integerDigits: 11 })` returns `1234.567`. The original subtraction fixture `1234.567 - 0.001` returns `1234.566` through `subMoney`.

For SAR, AED and QAR, the corresponding outputs are `1234.570` and `1234.57`. These are the intended existing financial results under K1.

The complete characterization matrix is in `spec.md` — Storage and calculation precision.

A localized display string cannot satisfy the independent computation check. Do not feed it into further calculations, persistence or reconciliation.

Record and resolve regressions against the K1 contract. Preserve the affected currency, path, original values, calculation operands, expected and actual results and exact candidate identity. The formatting change must not create an additional loss or alter financial policy.

A payments-policy ticket opens only if the owner rejects K1. The existing two-minor-digit rounding is accepted behavior and creates no ticket.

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

`src/lib/dealership/import-currencies.ts` and pre-existing non-GCC dealership import currency callers are excluded from integration under PM3. Leave them untouched.

### Semantic operations

| Operation | Required behavior |
|---|---|
| Count | Integer grouping, Latin digits and raw count retained for ICU plural selection |
| Quantity | Preserve domain precision and original numeric or canonical value |
| Percentage | Distinguish percentage points from ratios and scale exactly once |
| Compact number | Localized compact notation only for existing abbreviated chart displays |
| Money | Canonical exact decimal input, actual GCC currency, exact grouping, sign, applicable presentation scale and symbol/code/amount-only compatibility. Preserve existing K1 financial behavior. |
| Civil date | Validate Gregorian components and preserve calendar day independently of timezone |
| Wall time | Preserve stored hour and minute and apply clock presentation only |
| Instant | Convert a validated instant carrying `Z` or an offset into the effective display timezone |
| Relative time | Require `relativeTime(value, now)`, preserve unit policies and absolute fallback thresholds |
| Missing or invalid input | Preserve the caller's established placeholder or existing invalid-value contract |

Use locale-aware parts for date patterns, month names, day periods and monetary separators.

Do not use `Number`, `parseFloat`, `toFixed` or an `Intl` currency formatter to produce monetary displays.

Prefer authoritative exact balances. Otherwise use an existing arithmetic path with unchanged operands and business rules only after proving that it preserves the applicable K1 result before presentation.

`subMoney` applies currency precision. Verify its suitability independently for each affected currency and the actual business rule. Preserve intended two-minor-digit results for SAR, AED and QAR. Do not substitute formatted text for an exact computational source.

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

For `src/app/c/[slug]/pos/daily-summary/page.tsx`, replace the local `toLocaleTimeString([])` presentation for `shift.openingTime` and `shift.closingTime` with the shared instant formatter.

Use the authorized candidate returned by `src/app/api/pos-daily-summary/route.ts` according to the Selected-branch timezone loader contract. Apply PM5, the applicable `12h` or `24h` preference and active locale.

Use `useSelectedBranch(company?.tenantId)` to observe branch changes. Reload the summary and branch candidate together, discard superseded responses and recompute settings-dependent output. For aggregate selection use the tenant timezone across the entire summary.

Preserve business-date selection, existing request parameters, branch authorization, shift values and summary totals.

### Server

Resolve the existing request locale through `getLocale()`.

Reuse authorized settings already supplied by the caller. Avoid globally shared mutable formatting state. Scope cached output by all applicable authorization and formatting inputs.

Where an endpoint also serves integrations, format at the first-party display boundary or use an existing compatible display representation. Preserve raw fields, types and legacy responses.

The daily-summary timezone is transmitted as optional first-party response metadata on successful authorized requests. No localized shift timestamps replace the response's raw timestamps.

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

Every component touched by a Station 2.7 UI task is subject to the ui-sdk migration rule. Include interactive and non-interactive components, existing wrappers, route components, domain components, providers, tables, charts and print components. Include each affected component in a file containing multiple component definitions.

Migrate every suitable equivalent within its owning batch. Retain already compliant SDK implementations and verify their contracts. Preserve props, exports, refs, callbacks, keyboard behavior, accessible names and focus return.

When no direct equivalent exists, document the specific reason. Inspect the constituent controls independently and adopt suitable SDK primitives for them. A domain-specific container does not exempt its controls.

Keep semantic print markup and data tables. Isolate mixed-direction amounts and identifiers with appropriate markup.

### ui-sdk component inventory

The following table establishes the inventory format and initial component mappings. It identifies known integration points available at planning time. T005 expands it against the exact implementation base before each UI batch. T104 reconciles the complete inventory against the delivery diff and verifies the migration and preserved contract for every component.

The execution inventory must contain a separate row for every touched component, including additional components discovered while implementing a workflow. Use exact component identifiers and file paths. Record the actual SDK entry or `none, reason` with a specific explanation. A general statement that a component is non-interactive, pre-existing or domain-specific is insufficient without checking the available SDK equivalents.

| Component | File | SDK equivalent or `none, reason` | Public contract kept |
|---|---|---|---|
| `AppIntlProvider` | `src/components/i18n/AppIntlProvider.tsx` | none, the application locale and message provider integrates Next.js and `next-intl` | Named async provider export, `children`, locale resolution and message delivery |
| `CompanyContextProvider` | `src/components/providers/CompanyContextProvider.tsx` | none, the provider carries authorized company context rather than a visual primitive | Named provider export, `children`, existing `value` fields, `useCompany` and `useCompanyOptional` behavior |
| `DocumentCommentsAndActivity` | `src/components/ui/document-comments.tsx` | `@ui-sdk/react/tabs`, `@ui-sdk/react/input`, `@ui-sdk/react/button` and `@ui-sdk/react/timeline` for the corresponding constituent behaviors | Named export, `documentType`, `documentId`, `entityType`, comment actions, activity selection and realtime updates |
| `Timeline` | `src/components/ui/timeline.tsx` | `@ui-sdk/react/timeline`, retain and verify existing integration | Named export, `TimelineProps`, item data, ordering, maximum-item behavior and existing callbacks |
| `ActivityFeed` | `src/components/ui/timeline.tsx` | `@ui-sdk/react/timeline` for the timeline presentation | Named export, `ActivityFeedProps`, item data, ordering and existing callbacks |
| `ActivityList` | `src/components/ui/timeline.tsx` | `@ui-sdk/react/timeline` for applicable chronological item presentation | Named export, `ActivityListProps`, `items`, `className`, `maxItems` and existing list semantics |
| `Pagination` | `src/components/ui/pagination.tsx` | `@ui-sdk/react/pagination`, retain and verify existing integration, and `@ui-sdk/react/select` for applicable page-size selection | Named export, page indexes, page size, total counts, `onPageChange`, `onPageSizeChange` and optional display props |
| `EditableGrid` | `src/components/ui/editable-grid.tsx` | `@ui-sdk/react/checkbox`, `@ui-sdk/react/input`, `@ui-sdk/react/select`, `@ui-sdk/react/button` and applicable constituent controls. No direct editable data-grid primitive is available in the installed SDK. | Generic named export, `EditableGridProps`, `ColumnDef`, row callbacks, raw edit values, keyboard navigation, grouping, totals and manual-save behavior |
| `NotificationLogTable` | `src/components/notifications/NotificationLogTable.tsx` | none, the installed SDK has no semantic notification data-table equivalent. Use SDK buttons, selection and pagination where applicable. | Named export, `channel`, existing filtering, paging, export behavior and semantic table columns |
| `StockTransferDetailModal` | `src/components/modals/StockTransferDetailModal.tsx` | `@ui-sdk/react/dialog` and `@ui-sdk/react/button` for dialog and action behavior | Named export, existing modal props, transfer identity, close and action callbacks and focus return |
| `DailySummaryPage` | `src/app/c/[slug]/pos/daily-summary/page.tsx` | none, the Next.js route owns branch-specific summary data and business-date selection. Use SDK button and compatible date controls for applicable constituents. | Default route export, selected date, branch selection, request parameters, shift expansion, opening and closing timestamps and totals |
| `PrintPreview` | `src/components/print/PrintPreview.tsx` | `@ui-sdk/react/dialog`, `@ui-sdk/react/button` and `@ui-sdk/react/input` for corresponding interactive behavior | Named export, `isOpen`, `onClose`, `documentType`, `title`, `children`, `onPrint`, `locale` and captured preview behavior |
| `EstimateTemplate` | `src/components/print/templates/EstimateTemplate.tsx` | none, the printable estimate layout and paper-specific document structure have no SDK equivalent | Existing export, template props, document identifiers, semantic markup and print dimensions |
| `PurchaseInvoiceTemplate` | `src/components/print/templates/PurchaseInvoiceTemplate.tsx` | none, the printable invoice layout and document-specific balance presentation have no SDK equivalent | Existing export, template props, canonical invoice values, balance source and semantic markup |
| `PurchaseOrderTemplate` | `src/components/print/templates/PurchaseOrderTemplate.tsx` | none, the printable purchase-order document structure has no SDK equivalent | Existing export, template props, canonical quantities, identifiers and semantic markup |
| `ReceiptTemplate` | `src/components/print/templates/ReceiptTemplate.tsx` | none, thermal and full-page receipt layouts have no SDK document equivalent | Existing export, template props, transaction values, thermal widths and full-page output |
| `SalesOrderTemplate` | `src/components/print/templates/SalesOrderTemplate.tsx` | none, the printable sales-order document structure has no SDK equivalent | Existing export, template props, source values, identifiers and semantic markup |
| `StockTransferTemplate` | `src/components/print/templates/StockTransferTemplate.tsx` | none, the printable stock-transfer document structure has no SDK equivalent | Existing export, template props, quantities, identifiers and semantic markup |
| `WorkOrderTemplate` | `src/components/print/templates/WorkOrderTemplate.tsx` | none, the printable work-order document structure has no SDK equivalent | Existing export, template props, service details, identifiers and semantic markup |

For each remaining screen, modal, report, shared control, card, chart, chat component, file component, notification component and other component touched by the station, add an individual row using the same four columns before changing it. Check the installed documentation and current implementation for the actual fit. Record the preserved public contract and link the corresponding execution evidence.

The inventory remains scoped to components touched by Station 2.7 UI tasks. It does not authorize an unrelated application-wide rewrite.

### Translation contracts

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

K1 characterization tests may pass against existing financial helpers before the presentation work. Preserve those expectations throughout implementation. Do not manufacture a failing test by requiring three minor digits for SAR, AED or QAR.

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

Run all currency suites, including the separate calculation and storage precision characterizations:

```sh
npx jest --ci --runInBand --runTestsByPath src/lib/money/__tests__/format.test.ts src/hooks/__tests__/useCurrency.test.tsx src/lib/utils/__tests__/money-values.test.ts src/lib/money/__tests__/calculation-precision.test.ts src/lib/money/__tests__/storage-precision.pglite.test.ts src/i18n/__tests__/money-formatting.test.ts
```

Verify the complete monetary matrix, low-level Arabic-Indic fixture, actual currency display scales, unchanged plain serialization and existing subtraction behavior.

Run the storage and calculation checks independently of the display-policy assertions. Apply the authoritative K1 matrix in `spec.md` using original input `1234.567`, subtraction operand `0.001` and the existing `toDbAmount` capacity `{ integerDigits: 11 }`.

| Currency | Expected scale-3 storage | Expected `subMoney` | Expected amount-only display of independent input `1234.566` |
|---|---|---|---|
| KWD | `1234.567` | `1234.566` | `1,234.566` |
| BHD | `1234.567` | `1234.566` | `1,234.566` |
| OMR | `1234.567` | `1234.566` | `1,234.566` |
| SAR | `1234.570` | `1234.57` | `1,234.57` |
| AED | `1234.570` | `1234.57` | `1,234.57` |
| QAR | `1234.570` | `1234.57` | `1,234.57` |

Use the actual affected calculation path and independent exact decimal or bigint expectations. Verify positive, negative and small non-zero third-decimal inputs. Include below-half, half-up tie and above-half cases for the two-minor-digit currencies.

For persistence, exercise real application storage behavior with isolated PGlite, two tenants and applicable authorized scope. Confirm the original input, the prepared storage value, the value read back and the separate result before presentation. A raw database capacity check alone cannot establish application-level behavior.

Verify the original source and computed values again after presentation. Do not allow display formatting to modify calculations, storage or downstream numeric inputs.

If any result differs from the K1 baseline, retain the failing assertion, investigate the affected path and record currency, input, expected and actual values and candidate identity. Correct introduced regressions. Preserve the established financial contract.

A separate payments ticket opens only if the owner rejects K1. Existing currency-specific rounding does not trigger such a ticket.

Verify zero changes to the PM3-excluded non-GCC dealership import currency implementation and paths. Record the backlog ticket requesting an explicit constitutional exception.

Extend the measured formatter-reuse checks to the completed money path.

### 5. Temporal and workflow checkpoints

Run each story's focused suites using `npx jest --ci --runInBand --runTestsByPath` with the complete test paths assigned to that story in `tasks.md`.

Include the date utility and hook, timeline, comments, account relative-time, notification log, sales, POS, daily summary, inventory, report, export, staff, workspace and print suites as applicable.

For the daily summary, execute:

```sh
npx jest --ci --runInBand --runTestsByPath "src/app/c/[slug]/pos/daily-summary/__tests__/formatting.test.tsx" src/app/api/pos-daily-summary/__tests__/route.timezone.pglite.test.ts src/app/api/__tests__/branch-reports.pglite.test.ts src/app/api/__tests__/branch-scope-reports.pglite.test.ts src/app/api/__tests__/money-reports.pglite.test.ts
```

Verify both opening and closing instants under active Arabic and English locales, `12h` and `24h`, a branch zone different from the tenant and host, branch switching and invalid-zone inheritance. Assert removal of host-dependent `toLocaleTimeString([])` presentation.

Verify the actual summary handler reads `branches.timezone` only after authorization, uses an explicit tenant predicate and respects existing branch refusals. Exercise a foreign tenant, a same-tenant out-of-scope branch, an authorized branch, a historical authorized branch where supported and an aggregate selection.

Ensure a delayed response for an earlier branch cannot replace the current branch's summary or timezone. Verify absent and invalid header candidates use tenant inheritance, aggregate selection has no branch override and the JSON response remains compatible.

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
| Storage and computation | K1 matrix in `spec.md`. For `1234.567` and subtraction of `0.001`, KWD/BHD/OMR produce `1234.567` storage and `1234.566` calculation. SAR/AED/QAR produce `1234.570` storage and `1234.57` calculation. Include signed and small non-zero third-decimal inputs. |
| Display policy | Independent input `1234.566` displays as `1,234.566` for KWD/BHD/OMR and `1,234.57` for SAR/AED/QAR. Verify separate rounding-boundary cases and unchanged underlying values. |
| Receipt capacity | `99,999,999,999.999` at the sale-column maximum and `9,999,999,999,999.999` as a synthetic formatter/layout fixture at 58 mm and 80 mm |
| Currency compatibility | Code, symbol, amount-only, established three- and two-decimal GCC presentation and unchanged plain serialization |
| Low-level digit compatibility | `ar-KW-u-nu-arab` amount-only `1234.500` KWD produces `١٬٢٣٤٫٥٠٠` |
| Production digits | Arabic and English amount-only `1234.500` KWD produce `1,234.500` |
| Ordinary numbers | Zero, plural counts, fractional quantities, percentage points `12.5`, ratio `0.125` |
| Civil dates | `2026-01-02`, `2024-02-29`, invalid leap day, missing values, five tenant patterns |
| Wall time | `09:05`, both clock choices, localized day periods |
| Instant | `2026-01-01T21:05:00Z`, January 2 at `00:05` in Kuwait and January 1 at `21:05` in UTC |
| Zones | `Asia/Kuwait`, `UTC`, `Asia/Dubai`, `America/New_York`, null inheritance and invalid candidates at every level |
| Aggregate report | Tenant `UTC`, branches `Asia/Kuwait` and `America/New_York`, same instant in both rows, tenant time in both rows, unchanged result after reversing row order |
| POS daily summary | Opening and closing instants, authorized Kuwait branch, UTC tenant and host, Arabic and English, both clock preferences, branch switching, stale-response rejection, invalid-zone inheritance, aggregate selection and unchanged date selection |
| Branch timezone persistence | Two tenants, distinguishable branch zones, authorized branch, foreign branch, out-of-scope branch, null and invalid settings, `all` and unchanged JSON response |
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

For the daily-summary loader, verify that a single authorized branch requires at most one additional branch timezone lookup per summary request regardless of shift count. Aggregate selection requires no branch timezone lookup.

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
- Every component touched by the UI tasks appears in the component inventory with its SDK equivalent or specific absence reason and verified public contract.
- Every suitable SDK migration is complete within its owning UI batch, including applicable constituent controls of domain-specific components.

Capture evidence by screen, locale, viewport and exact implementation identity.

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

Record the exact command, candidate identity, project, executed scenarios, pass/fail/skip counts, report location and screenshot evidence. Investigate failures and rerun affected scenarios following fixes.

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

**Planning content complete — Principle VII PASS under K3 (constitution 1.1.0).**

This plan contains the research outcomes, constrained data-model fields, formatter contract, channel contract, isolation strategy, performance acceptance method and complete validation guide.

The specification contains the dated authoritative answers and the PM4 disposition (K3, ratified in constitution 1.1.0). The tasks consume these completed definitions.

No implementation task is responsible for creating missing planning artifacts or obtaining confirmation of the settled decisions. T008 retains the authority to escalate a newly discovered conflicting decision through the PM and owner process.

## Phase 2 — Implementation and verification sequence

| Part | Delivery boundary | Acceptance |
|---|---|---|
| 2.7a | Formatting factory, adapters, context and isolation | Client/server parity, deterministic timezone resolution, request isolation, measured settings and formatter reuse |
| 2.7b | Exact currency and compatibility helpers | Independent K1 scale-3 storage and minor-unit calculation characterizations for all six GCC currencies, separate display-scale tests, exact signed values, grouping, complete low-level digit compatibility and unchanged serialization |
| 2.7c | Dates, comments, timeline and relative times | Stable civil dates and wall times, shared clock, localized wording and preserved cutoffs |
| 2.7d | Sales, service, POS, daily summary and inline receipt | Consistent sale, refund, shift and reprint values. Daily-summary opening and closing times follow authorized branch timezone, clock preference and locale. Authorized loading, refresh and PGlite isolation pass. |
| 2.7e | Inventory, purchasing and barcode labels | Consistent quantities, dates and prices with unchanged encoded values |
| 2.7f | Accounting, report families and staff | Correct posting days, balances, percentages, payroll, audit output and multi-branch tenant-timezone reports |
| 2.7g | Shared controls, workspace, settings and remaining live screens | Localized display values, measured reuse and stable raw contracts. PM3-excluded currency paths remain untouched. |
| 2.7h | Seven shared templates and print execution | Snapshot consistency across preview, direct print, iframe and popup |
| 2.7i | SMS, email, previews and product-authored delivery | Recipient-specific exact rendering and independent two-tenant coverage of all changed notification entry points |
| 2.7j | Inventory reconciliation and integration | Complete dispositions, full touched-component ui-sdk inventory, responsive and channel evidence, Playwright results and passing gates |

The POS batch owns `src/app/c/[slug]/pos/page.tsx` for both register presentation and inline receipt generation.

The US3 batch also owns `src/app/c/[slug]/pos/daily-summary/page.tsx` and `src/app/api/pos-daily-summary/route.ts` and completes their explicit implementation and regression checks before T045.

The US3 owner releases work-order and insurance-estimate preview entry points before US7 integrates its snapshot contract.

Shared files receive one implementation owner per batch.

## Testing approach

- Write a failing regression test before each applicable bug fix, including monetary presentation precision and timezone defects.
- Assign tests to a different model from the implementation writer.
- Use real PGlite persistence for database behavior.
- Include two tenants, permitted scope and applicable out-of-scope references in every changed tenant-data path.
- Exercise the selected-branch timezone read directly through the actual daily-summary handler.
- Mock external notification transport and isolate the authentication boundary where required. Preserve actual database behavior.
- Preserve existing meaningful regression assertions.
- Update obsolete presentation expectations only with a documented decision and equivalent or stronger coverage.
- Run every focused suite assigned to the current phase before declaring its checkpoint complete.
- Repeat applicable isolation, performance, responsive, Playwright and delivery checks for every independently delivered part.
- Characterize K1 storage and calculation outputs independently from display policy for all six GCC currencies. Preserve failing evidence for genuine regressions. A payments ticket opens only if the owner rejects K1.
- Verify the public contracts of every component inventoried by the station's UI tasks.

## Delivery and review

The lead owns briefs, Spec Kit commands, gate execution, diff inspection, commits and PR creation. Implementers never commit or push.

Follow `.specify/memory/constitution.md`, `docs/pospay/PIPELINE.md` and the binding station decisions, including the PM4 routing ratified by K3 of constitution 1.1.0.

1. Preserve the required sequence of `/speckit-specify`, `/speckit-clarify`, `/speckit-plan`, `/speckit-tasks`, `/speckit-analyze` and `/speckit-implement`, accounting for the existing pre-constitution specification.
2. Use the prescribed read-only specification-author route for specification and plan drafting and the independent money-plan critique.
3. Confirm live model availability before dispatch. Apply PM4's station assignment.
4. Assign MiniMax M3.1 Flash through `mcode-delegate`, using `minimax/MiniMax-M3.1-Flash --effort high`, for implementation and applicable fixes. The previous Codex implementation assignment is withdrawn.
5. Assign independent tests to `gemini-4-hydrogen-high`.
6. Classify money and tenancy work as heavy.
7. Run the four mandatory gates and affected Playwright scenarios before review.
8. Before every review round, record the full base SHA and complete candidate diff fingerprint or tree hash using the procedure below.
9. Conduct the heavy-review sequence (K3, constitution 1.1.0) through read-only Codex sol (`gpt-6.2-sol` through `codex-delegate`) followed by read-only Gemini carbon 4 debate (`gemini-4-carbon-high` through the agy debate route). Both stages are outside the MiniMax implementation family. Each stage checks all seven constitutional principles and documented deviations and records its own result against the same candidate.
10. Limit heavy local review to three rounds. A fourth requires the owner's approval. Respect any stricter applicable UI round limit.
11. Record findings and disposition. Assign accepted implementation fixes to MiniMax M3.1 Flash and rerun all mandatory gates and affected focused checks. Repeat the complete constitutional review and debate checks for each subsequent round with a fresh candidate identity.
12. The lead inspects the final diff, verifies the reviewed candidate identity, commits and compares the resulting commit with the reviewed base and fingerprint or tree hash. A mismatch requires renewed review before delivery. Push only to `pospay`.
13. The PM posts `@codex review` on heavy PRs and merges only after applicable reviews, findings and exact-head CI are green.
14. After every merge, ops performs read-only checks of the container, migrations, logs, `/api/health` and `/login`.

If an assigned model becomes unavailable, report the affected stage to the PM. Preserve independent model-family review under PM4. Any change to the implementation assignment must retain independent testing and review and receive an explicit disposition.

Production mutations remain separately authorized. Keep secrets, `.env*` and `graphify-out/` out of commits.

### Reviewed content identity

Local review takes place before the lead creates the final commit. The base commit SHA alone cannot establish the contents of an uncommitted implementation.

Before each review round, the lead must:

1. Record the full base SHA using `git rev-parse HEAD`.
2. Inspect `git status --short` and reconcile all intended tracked, staged and new files against the scoped delivery.
3. Ensure every intended new file and change is represented in the candidate. Exclude unrelated work, generated artifacts and secrets.
4. Record either the complete binary diff's SHA-256 fingerprint or the candidate Git tree hash.
5. Supply the same base and content identity to Codex sol review and carbon debate. Verify that the candidate remains unchanged between stages.
6. Preserve the round's identity and evidence separately from previous rounds.

The preferred tree-hash method uses the lead's reviewed, scoped index. Stage only the intended candidate files before capturing its identity. Staging does not authorize an implementer to commit.

```sh
git rev-parse HEAD
git status --short
git diff --cached --binary HEAD
git write-tree
```

Record the output of `git write-tree` as the candidate tree hash. Confirm that no intended unstaged or untracked content is missing and that the reviewed source and tests match the candidate index.

The alternative binary-diff method records a SHA-256 digest of the complete candidate diff relative to the recorded base. Use a byte-preserving pipeline equivalent to `git diff --binary | sha256` covering the full scoped candidate, including new files.

For a fully staged candidate, the following commands illustrate the binary-diff method in a byte-preserving shell:

```sh
BASE=$(git rev-parse HEAD)
git diff --cached --binary --full-index --no-ext-diff --no-textconv "$BASE" -- | sha256sum
```

Use the same Git options, repository configuration and byte-preserving hashing method for both measurements. Do not hash a reformatted text representation of the patch. A plain working-tree diff that omits staged or untracked candidate files is insufficient.

After the lead creates the final commit, record its full SHA and compare its parent and tree or binary diff with the reviewed identity.

```sh
git rev-parse HEAD
git rev-parse HEAD^
git rev-parse "HEAD^{tree}"
```

For the binary-diff method:

```sh
git diff --binary --full-index --no-ext-diff --no-textconv "$BASE" HEAD -- | sha256sum
```

Require the recorded base to match the final commit's parent and the selected fingerprint or tree hash to match the reviewed value.

A changed base, changed candidate, omitted file, additional file, hook-generated modification or different final fingerprint invalidates the applicable local review evidence. Re-establish the candidate, repeat affected checks and complete renewed review before pushing or merging it. Respect the applicable review-round limits.

Keep review evidence outside the candidate content when recording its final identity would otherwise change the reviewed tree. Attach that evidence to the delivery record and PR.

### Mandatory constitutional review evidence

For each local round, record separate Codex sol review and carbon debate results against the same reviewed candidate. Each stage checks the complete implementation diff, relevant test evidence, the seven principles below and the documented deviations in Complexity Tracking.

| Check | Required review evidence |
|---|---|
| I. Tenant Isolation | Tenant wrappers, explicit predicates, authorization, selected-branch timezone loader, scope and two-tenant persistence coverage |
| II. Money Correctness | K1 storage and computed values, independent display assertions, GCC-only station scope, PM3 exclusions and disposition of genuine regressions |
| III. Test-Backed Delivery | Pre-fix regressions, independent test authorship, real persistence coverage, meaningful assertions and actual gate results |
| IV. Migration Discipline | Schema and journal diff, applicable migration approvals, numbering, transaction compatibility and data-change disclosure |
| V. Arabic-First, Responsive UI | Bilingual output, settings, responsive evidence, complete touched-component inventory, SDK equivalents and preserved contracts |
| VI. Production and Secret Safety | Production read-only boundary, secret exclusion, authorized remote and safe delivery evidence |
| VII. Spec-Driven Delivery | Approved scope, planning traceability, model assignments, independent Codex sol review and carbon debate, K3 routing (ratified in constitution 1.1.0), round limits, candidate identity, findings disposition and delivery responsibilities |
| Documented deviations | Each applicable Complexity Tracking entry, its authority, reason, permitted scope and continued validity. Identify any undocumented deviation as a finding. |

Record the following fields for every review and debate stage:

| Field | Required content |
|---|---|
| Round and stage | Round number and Codex sol review or carbon debate |
| Base SHA | Full base commit identifier recorded before the round |
| Reviewed content | SHA-256 fingerprint of the complete binary diff or candidate tree hash, including the method used |
| Candidate completeness | Scoped files, new files, staged and unstaged reconciliation and confirmation that both stages examined the same content |
| Model and route | Actual model, delegate route, implementation-family relationship and read-only execution |
| Principles I–VI | Separate `PASS` or `FAIL` result and evidence for each principle |
| Principle VII | `PASS` under K3 (constitution 1.1.0) for the routing, plus independent findings and results for every other requirement |
| Documented deviations | Entries examined, scope verification, decision authority and individual result |
| Findings | Finding identifiers, severity, evidence and applicable principle |
| Disposition | Accepted, rejected with evidence, fixed or pending decision |
| Overall result | `PASS` or `FAIL` for the stage under the K3 routing of constitution 1.1.0, including unresolved blockers |
| Follow-up | Fixes, repeated gate results and subsequent review round where applicable |
| Final commit verification | Final commit SHA, parent SHA, corresponding committed fingerprint or tree hash, comparison result and renewed review reference on mismatch |

A review stage with missing constitutional results or candidate identity is incomplete. The carbon debate independently verifies the seven principles and documented deviations even when the preceding Codex sol stage reported no findings.

Repeat the checks after changes without copying a prior round's outcome. The PM4 routing stays visible in Complexity Tracking, now as the rule of K3 in constitution 1.1.0 and no longer as a deviation. A stage that cannot show a reviewer outside the implementer's family, at every tier, is a finding against K3.

## Risks

| Risk | Mitigation | Verification |
|---|---|---|
| Decimal precision lost before display | Trace canonical sources and remove floating-point presentation conversions | One-fil, negative, maximum and balance regressions |
| Database scale confused with financial precision | Preserve PM2 and K1 financial boundaries | Independent scale-3 storage and currency-specific calculation characterizations for all GCC currencies, with separate display comparisons |
| Unsupported sale fixture inserted into storage | Separate `numeric(14,3)` sale capacity from the larger synthetic fixture | PGlite storage-boundary test and independent layout fixtures |
| Civil day shifts across zones | Validate civil dates separately from instants | UTC, Kuwait and west-of-UTC fixtures |
| Invalid timezone suppresses a valid lower-level setting | Validate and skip each invalid candidate independently | Candidate-by-candidate precedence tests |
| Aggregate report follows a branch timezone | Resolve tenant context once per multi-branch report | Opposing branch zones, reversed row order and tenant fallback cases |
| Selected branch timezone is stale or unauthorized | Resolve the branch setting inside the authorized summary request and invalidate superseded responses | Real two-tenant route coverage, branch switching, refused branch fixtures and delayed-response component tests |
| Host-dependent or stale relative wording | Supply one explicit clock and share initial hydration reference | Fixed-clock component and hydration tests |
| Cached output leaks another locale or tenant | Scope caches by authorization and presentation context | Interleaved opposing-context tests |
| Settings reads or formatter construction scale with row count | Resolve context before loops and reuse instances | Instrumented 1-row and 100-row workloads |
| Receipt changes after language switching | Capture complete settings before asynchronous work | Preview-switch-print and reopen tests |
| Notification uses operator language | Resolve each recipient independently without request cookies | Mixed-recipient batch and manual-address tests |
| Tenant data crosses notification entry points | Apply wrappers, explicit predicates and applicable scope validation | Separate renderer, trigger and route PGlite suites |
| Raw API or chart values change | Format at first-party display boundaries | Response, order, value and export assertions |
| Thermal or RTL clipping | Exercise complete signed amounts at actual paper widths | Browser and print evidence |
| Inventory misses indirect formatting | Reconcile helpers, templates, JSX and live legacy imports | Final call-site disposition register |
| Broad UI migration causes unrelated regressions | Restrict SDK work to every component touched by the station's UI tasks and preserve public contracts | Complete component inventory, SDK disposition, keyboard, focus, callback and responsive coverage |
| Browser tests appear covered by Jest | Execute the Playwright project explicitly | Recorded executed scenario counts and reports |
| Reviewer shares the implementer's family | Apply PM4 under K3 and use Codex sol followed by carbon for MiniMax implementation | Record actual model identities, family independence and the Principle VII result under K3 in both stages |
| Final commit differs from local review | Bind both stages to the base SHA and complete fingerprint or tree hash | Verify commit parent and content identity, repeat review on mismatch |

## Complexity Tracking

The following entries record how the binding PM decisions apply to this station. The authoritative decision text and attribution are in `spec.md`.

PM1 is the documented pre-constitution location exception. PM3 grants no exception for non-GCC currencies. PM4 is the review routing of this station; the owner ratified it as K3 in constitution 1.1.0 on 2026-12-12, so it is a constitutional rule and no longer a deviation from Principle VII.

Every review and debate round must inspect these entries and record its findings against all seven principles.

| Decision | Status | Reason and scope | Alternative excluded |
|---|---|---|---|
| PM1 — Specification location | Approved station exception | Station 2.7 predates ratification. Its configured directory remains `docs/pospay/specs/i18n-2-7-formatting/`. The exception is limited to this pre-existing station. | Moving the directory would disrupt the existing feature pointer and station history. |
| PM2 — Currency behavior | K1 applied, no deviation | Preserve scale-3 storage and existing currency minor-unit rounding under the merged `money-3dp` decisions. Pin all six currencies' current storage, calculation, display and serialization behavior independently. Open a payments ticket only if the owner rejects K1. | Changing SAR, AED or QAR financial policy, requiring three minor digits for those currencies or rewriting historical amounts exceeds this presentation station. |
| PM3 — Dealership imports | Outside station scope, no exception granted | Non-GCC dealership import currency code predates Station 2.7. Leave its implementation, callers, calculations, formatting, serialization and data untouched. Record a backlog ticket for the PM requesting an explicit constitutional exception through the owner. | Approval, modification or expansion of non-GCC currency support is outside the station's authority. |
| PM4 — Review independence | PASS under K3 (constitution 1.1.0), no deviation | PM decision dated 2026-12-12, ratified by the owner as K3 in constitution 1.1.0 on the same day: Codex sol, then a debate by a model outside the implementer's family. MiniMax M3.1 Flash (`minimax/MiniMax-M3.1-Flash`, `mcode-delegate`, high effort) implements and fixes under the pipeline default. Hydrogen writes independent tests. Read-only Codex sol (`gpt-6.2-sol`) reviews, followed by independent read-only carbon (`gemini-4-carbon-high`) debate. Constitution 1.1.0 states in Principle VII that the reviewer is never from the implementer's model family at every tier, that MiniMax-implemented work is reviewed by Codex sol, and that the heavy debate is by a model outside MiniMax, carbon being the example it names; the 1.0.0 wording that named M4 for the debate is superseded by K3. Heavy review depth, round limits, bot review and PM merge remain applicable. | The previous Codex implementation assignment is withdrawn. Codex implementation followed by Codex review would breach independence. A debate by a model inside the MiniMax family would place a reviewer in the implementation family, which K3 forbids. No same-family reviewer or silent routing substitution is authorized. |
| PM5 — Timezone precedence | Approved technical decision | Validate document/event, authorized branch, tenant and fallback candidates in order. Load the selected branch's `branches.timezone` within the authorized summary request. Use the tenant timezone for multi-branch reports. | Host-local, browser-trusted or row-dependent report zones create inconsistent presentation or bypass the intended settings boundary. |
| PM6 — Touch-target breakpoint | Approved stricter requirement | Require 44 × 44 CSS px below 1280 CSS px. | Applying the lower constitutional minimum alone would omit the station's 1024 px touch requirement. |

### Deviations of the execution rounds

The constitution writes every deviation in this section with its reason. The deviations below were recorded in the execution record of the station (`docs/pospay/STATION_2_7_EXECUTION.md`); they are listed here so every review round examines them against the seven principles.

| # | Deviation | Authority and reason | Scope and limit |
|---|---|---|---|
| 28 | The scope of the money rule of the 2.7d round was the list of the screens of the PM. The screens that still computed money with a float (`insurance-estimates/[id]`: the markdown of the estimate; `(dashboard)/sales-orders/[id]`: the lines of the order; `(dashboard)/pos`: the copy of the register) were left for the next round. | The list of the PM is the scope of that round. The three places are the inventory of the next round, and the next round (review round 1) closed them. | Closed by the round of review 1: the three screens compute their money with the money module now. |
| 29 | The zone of the branch of the daily summary is derived from the branch of the screen and is not cleared inside an effect. | `react-hooks/set-state-in-effect` is an error of the lint gate. | The behaviour is the same: the candidate of the branch before is never used. |
| 30 | The preview of the recipe and the route of the recipe share the module `src/lib/recipes/cost.ts`. | The screen and the route must read the line the same way; a module is the only place where both can meet. | The module holds the two functions of the cost and nothing else. |
| 31 | A waste of 100% prices the line of the recipe at the quantity the recipe needs. | The quantity that has to be bought is not finite when nothing is left of the ingredient. | The line is priced at the lowest finite amount and no screen falls over. |
| 32 | The receipt of a sale is printed with a formatter of the shared layer that is built from the context captured before the first wait, with the zone of the branch of the sale. | T044 captures the whole print context before the asynchronous load, and the zone of the branch of the sale is only known after the sale is read, so it cannot be a render-time value of `useFormatting`. | The formatter is `createFormatting` of `src/i18n/formatting.ts` with the context of `useFormatting`; only the zone changes, and the zone is validated with `isValidTimeZone` before it is used. No value is formatted outside the shared layer. |
| 33 | The body that the screen of the invoice and the screen of the recipe really send lives in a module of support (`src/lib/pos/test-support/screen-sale-bodies.ts`, `src/lib/recipes/test-support/screen-requests.ts`), and the route tests drive that very body into the route. | The money rule of the station asks the screen test to assert what the route accepts, and the review of round 1 found the save path of the invoice and of the recipe untested. A body that lives in one place is the only way for the screen test and the route test to speak of the same request. | The modules hold test fixtures only; they are imported by the tests of the screens and of the routes. |
| 34 | The tax templates of the company are read by a new route with pricing permissions (`GET /api/sales/tax-context`), and not by the accounting module. | The boundary of round 1 (a branch-limited person reads neither the templates of the register nor the ones of the invoice) made the invoice of a cashier impossible to save, and the review of round 2 found it. The route reads the price rules of the company and no amount and no ledger. | The route answers the templates and the default template of the company only, names the tenant in its query, and refuses a person who may not price a document. The permissions of the accounting module are not changed. |
| 35 | The server owns the tax, the total and the breakdown of the document when the screen asks for it (`taxComputedOnServer`), and it owns the tax of every line with it. | The saved sale must be equal to what the server computes, and the partial return of a line must carry the tax of that line. A screen that cannot read the templates (a 403) sends no tax of its own. | The flag is optional and a body without it keeps the old contract: a client that sends a wrong total without the flag is still refused with `Cart total mismatch`. |
| 36 | The totals of the screen of the work order live in a module (`src/lib/work-orders/screen-totals.ts`) and not in the screen. | The screen of the work order is too large to be tested as a unit, and the totals of the screen are the money rule of the station. A module is the only place where the screen and the test can meet. | The module holds the totals and the prices of the parts and the services; the screen reads them. No route is changed by it. |
| 37 | The share of the ingredient of a recipe is an exact decimal (`costPrice × quantity × 100 / (100 − waste)`) and never the float `1 − waste/100`. | The money module refuses a value with more than 15 significant digits, and `0.9990000000000001` is one. | The module of the money is not touched: the calculation goes through `roundDecimal`, `mulMoney`, `mulDivMoney` and `subMoney`. A waste of 100% keeps the lowest finite amount. |
| 38 | The number of the selection of the daily summary is kept in the state of the screen and not only in a ref. | The render compares the answer with the selection it waits for, and a ref read during a render is an error of the lint gate (`react-hooks/refs`). | The behaviour is the same: the answer of a superseded read never reaches the screen, and the print waits for the numbers of the selection that answered. |
| 39 | The update and the delete of a recipe and of its line name the tenant in every query, and the update of a line checks the company of the item it writes. | The read and the add of a line were isolated, and the update and the delete were isolated by RLS alone, which the principle I does not accept. | The `PUT` and the `DELETE` of `/api/recipes/[id]` and of `/api/recipes/[id]/ingredients/[ingredientId]` name the tenant in every query, and the update of a line refuses the item of another company. `src/app/api/__tests__/recipes-tenant-isolation.pglite.test.ts` carries the two companies. |
| 40 | The guard of the screen of the estimate compares the new approval with the approval that is saved now, and not with the original amount. | A markdown of `0%` after a saved markdown is the approval of the original, and the guard that compared with the original dropped it. | The guard of `handleSaveItemReview` and the guard of the field of the markdown compare with the approval that is saved, so leaving the field alone changes nothing and a markdown of `0%` clears the discount. |

### Review tier per part (resolves analyze E1)

Every 2.7 part (2.7a through the last part in tasks.md) is review tier **heavy**: the station touches printed receipts, money display and timezone of business days across many screens, so no part is classified light or medium. Each part therefore runs the full heavy path recorded above (Codex sol review, then the non-MiniMax debate under the K3 routing ratified in constitution 1.1.0), with the per-round constitution check and diff fingerprint.
