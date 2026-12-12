# Implementation Plan: Station 2.7 — Numbers, dates, relative times and currency in Arabic and English

**Branch**: `feat/i18n-2-7-formatting` | **Date**: 2026-12-12 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/docs/pospay/specs/i18n-2-7-formatting/spec.md`

**Note**: This plan follows the Spec Kit 1.0.4 implementation plan template. It uses the station directory configured in `.specify/feature.json`.

## Summary

Provide consistent Arabic and English presentation of numbers, quantities, percentages, exact monetary amounts, Gregorian dates, wall times, timestamps and relative times across live application screens, printed documents, receipts, SMS and email.

Introduce one framework-independent formatting factory under `src/i18n/`, a thin client hook and a server adapter. Reuse the existing locale resolver, money module, tenant settings and recipient-language rules. Keep machine values, financial calculations, API contracts, document identifiers and operational dates unchanged.

The six owner decisions recorded on 2026-12-11 are binding.

| Decision | Implementation |
|---|---|
| D1 | Arabic uses `ar-KW-u-nu-latn`. English uses `en-US`. |
| D2 | Printouts, receipts, SMS and email follow D1. |
| D3 | Gregorian calendar in both languages and all channels. |
| D4 | Honor tenant date pattern and `12h` or `24h`. Without applicable settings, use language conventions. |
| D5 | Group displayed amounts on every receipt, including 58 mm and 80 mm. Test maximum amounts at both widths. |
| D6 | Respect applicable document, event or branch timezone, then tenant timezone, then `Asia/Kuwait`. |

Deliver through the ten existing parts, 2.7a–2.7j, with one independently reviewable workflow or report family per broad implementation batch.

## Technical Context

**Language/Version**: TypeScript `^5`, React `19.2.3`, Next.js `^16.4.6`, App Router.

**Primary Dependencies**: `next-intl ^4.16.3`, native `Intl`, existing `date-fns ^4.1.0`, `@ui-sdk/react ^0.1.0-beta.23`, `drizzle-orm ^0.45.4`. No framework upgrade or new runtime formatting dependency.

**Storage**: PostgreSQL 18 through Drizzle ORM. Existing `tenants` and `branches` settings are sufficient. No schema change, migration, backfill or per-user formatting preference is planned.

**Testing**: Jest `^30.5.2`, React Testing Library, existing `renderWithIntl`, PGlite `0.5.16`, Playwright `^1.58.2`, browser screenshots and print-width fixtures.

**Target Platform**: Next.js server rendering, hydrated browser application, mobile and desktop browsers, thermal receipts, A4 documents, HTML email and plain-text SMS.

**Project Type**: Single-repository full-stack web application with colocated tests.

**Performance Goals**:

- Reuse formatter instances within an effective formatting context.
- Resolve settings once per request, document, recipient or relevant render.
- Use one reference clock per rendered list or document.
- Avoid per-cell database lookups and additional per-row requests.
- Preserve existing pagination, sorting, chart ordering and report response behavior.
- Avoid caching rendered relative values beyond their applicable reference time.

**Constraints**:

- Arabic remains the default account language, KWD the default currency and `Asia/Kuwait` the default timezone.
- Financial amounts remain canonical decimal strings at presentation boundaries and bigint fils for applicable computations.
- Preserve `numeric(14,3)` and `numeric(16,3)` storage, server-authoritative totals, existing rounding and financial rules.
- Preserve the existing two-decimal GCC currency display contracts and isolated dealership import-currency behavior, subject to the constitution clarification recorded below.
- Preserve `ar` and `en` as application locales. Formatting tags remain separate.
- No changes to `common` or `nav` translations.
- No widening of tenant, company, business or branch access.
- No changes to payment protocols, serialized money, report periods, scheduling, tax, FX, ledger posting or historical messages.
- Every touched interactive component follows the ui-sdk migration rule.
- Every changed screen receives bilingual responsive and accessibility verification.
- No production mutation, deployment, database operation or external message delivery during implementation testing.

**Scale/Scope**:

The inspected implementation base is `447413e25b20c12733af33403a39c0773dc7b8ba`.

A refreshed read-only TypeScript syntax-tree inventory found 535 executable expressions across 204 files under `src/`.

| Expression | Current count |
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

The inventory includes tests under `src/`, formatter internals, operational uses, AI code and legacy routes. These counts establish coverage boundaries. They are not a target for mechanical replacement.

Additional discovery must include `format.dateTime`, `format.relativeTime`, `fDate`, `fDateTime`, `fCurrency`, `displayMoney`, `formatMoney`, `formatImportMoney`, date-fns patterns, JSX interpolation, `toFixed`, inline HTML and translation placeholders.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

Constitution version `1.0.0`, ratified 2026-12-12.

| Principle | Pre-research check | Post-design check and enforcement |
|---|---|---|
| I. Tenant Isolation | PASS with implementation prerequisites | Reuse authorized tenant context. All tenant reads and writes use `withTenant`, `withTenantTransaction` or applicable `withAuthTenant*` wrappers, explicit tenant predicates and validated company, business and branch scope. No privileged tenant-row lookup by client ID alone. Add real two-tenant PGlite coverage for every changed tenant-data path. |
| II. Money Correctness | PASS for presentation design, clarification required for existing display scales | Preserve exact decimal sources, bigint arithmetic, three-decimal storage, half-up per-line rounding and server-authoritative totals. Use `formatMoney`, `formatMoneyPlain` and `subMoney` where applicable. Preserve drawer, ledger, open-shift, tender-refund and Customer Advances rules. Require failing regression tests before monetary fixes. Resolve the interpretation of existing GCC and import display scales before affected implementation. |
| III. Test-Backed Delivery | PASS | Independent test authors write failing regression tests before fixes. Persistence tests use PGlite only. No weakened, skipped or deleted assertions. All four gates must pass before review and after fixes. Record isolated reruns of load-sensitive failures in the PR. |
| IV. Migration Discipline | PASS | Existing settings suffice. No migration is planned. Any unavoidable schema dependency returns to specification and owner review before PM numbering. Apply all migration rules below if approved. |
| V. Arabic-First, Responsive UI | PASS | Arabic RTL and English LTR, Latin digits, Gregorian dates, effective tenant settings, translated text, ui-sdk migration and preserved component contracts. Check every changed screen at 390, 820, 1024 and 1440 CSS px. Preserve every table column and internal horizontal scrolling. Use the stricter station touch-target requirement below 1280 px. |
| VI. Production and Secret Safety | PASS | PGlite and isolated fixtures only. Production remains read-only. No secrets, `.env*`, `graphify-out/`, bare `git stash`, or push to `origin`. The lead uses `pospay` only. Ops performs the required read-only post-merge checks. |
| VII. Spec-Driven Delivery | HOLD for governance reconciliation | Preserve the dated owner answers. The PM must reconcile the pre-ratification station location, missing decision attribution, currency interpretation and model-family routing. The lead then completes the required Spec Kit sequence, money critique, independent tests, gates and appropriate review tier. One station or scoped part per PR. No speculative options, flags or tables. |

**Gate decision**: The technical design is ready for planning review. Implementation authorization remains conditional on resolving the recorded constitution issues and completing `/speckit-analyze`. This draft does not assert that those decisions or execution gates have already passed.

**Product scope check**: GCC operating currencies, Arabic-first behavior, existing business types and the owner’s roadmap order remain unchanged. This station introduces no subscription, connector, pricing or pilot-scheduling changes.

## Project Structure

### Documentation (this feature)

```text
docs/pospay/specs/i18n-2-7-formatting/
├── spec.md              # Existing combined specification and earlier plan
├── plan.md              # This implementation plan
├── research.md          # Proposed Phase 0 decisions and refreshed inventory
├── data-model.md        # Proposed Phase 1 formatting contracts and constraints
├── quickstart.md        # Proposed Phase 1 validation guide
├── contracts/
│   ├── formatting.md    # Proposed formatter, adapter and compatibility contracts
│   └── channels.md      # Proposed print, receipt and notification contracts
└── tasks.md             # Phase 2 implementation task list
```

The existing directory contains `spec.md` and is selected by `.specify/feature.json`. Other entries above describe planned artifacts. The location follows the pre-2026-12-12 station exception in `docs/pospay/PIPELINE.md`, subject to the constitution reconciliation in Phase 0.

### Source Code (repository root)

```text
.specify/
├── feature.json
├── memory/constitution.md
└── templates/
    ├── plan-template.md
    └── tasks-template.md

src/
├── i18n/
│   ├── config.ts
│   ├── request.ts
│   ├── global.d.ts
│   ├── messages.ts
│   ├── formatting.ts                        # New
│   ├── formatting-server.ts                 # New
│   └── __tests__/
├── hooks/
│   ├── useFormatting.ts                     # New
│   ├── useCurrency.ts
│   ├── useDateFormat.ts
│   ├── usePrint.ts
│   └── __tests__/
├── components/
│   ├── i18n/AppIntlProvider.tsx
│   ├── providers/CompanyContextProvider.tsx
│   ├── ui/
│   │   ├── document-comments.tsx
│   │   ├── timeline.tsx
│   │   ├── pagination.tsx
│   │   └── editable-grid.tsx
│   ├── account/relative-time.ts
│   ├── notifications/NotificationLogTable.tsx
│   ├── chat/ConversationList.tsx
│   ├── files/FileDetailPanel.tsx
│   ├── pos/
│   ├── modals/StockTransferDetailModal.tsx
│   ├── reports/__tests__/report-i18n.test.tsx
│   ├── workspace/
│   │   ├── blocks/NumberCardBlock.tsx
│   │   ├── blocks/ChartBlock.tsx
│   │   └── charts/BarChart.tsx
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
│   ├── account/messages/page.tsx
│   ├── sys-control/(protected)/messages/MessagesClient.tsx
│   ├── (dashboard)/layout.tsx
│   └── api/
│       ├── workspace/chart-data/route.ts
│       ├── send-notification/route.ts
│       ├── notification-templates/route.ts
│       ├── appointments/route.ts
│       └── sales/[id]/route.ts
├── lib/
│   ├── db/
│   │   ├── index.ts
│   │   └── schema.ts
│   ├── branches/
│   │   ├── scope.ts
│   │   └── timezone.ts
│   ├── money/
│   │   ├── currencies.ts
│   │   ├── format.ts
│   │   ├── money.ts
│   │   └── __tests__/
│   ├── utils/
│   │   ├── date-format.ts
│   │   └── money-values.ts
│   ├── dealership/import-currencies.ts
│   ├── labels/label-renderer.ts
│   ├── workspace/metrics.ts
│   ├── print/print-executor.ts
│   ├── i18n/delivery-messages.ts
│   └── notifications/
│       ├── auto-trigger.ts
│       ├── delivery.ts
│       ├── recipient-locale.ts
│       ├── templates/
│       │   ├── renderer.ts
│       │   ├── preview.ts
│       │   ├── substitute.ts
│       │   └── __tests__/
│       └── __tests__/
└── test-utils/intl.tsx

messages/
├── ar/
└── en/

drizzle/
└── meta/_journal.json

e2e/tests/ui-workflows/
scripts/validate-migration-numbers.js
jest.config.js
playwright.config.ts
eslint.config.mjs
tsconfig.json
package.json
```

**Structure Decision**: Retain the existing single application structure. Put framework-independent presentation logic in `src/i18n/formatting.ts`, Next.js request integration in `src/i18n/formatting-server.ts`, and React integration in `src/hooks/useFormatting.ts`. Keep monetary arithmetic in `src/lib/money/` and operational date logic with its existing owners. Reuse existing components and colocated tests. No additional application, package, database table or generalized preferences framework.

### Phase 0 — Research and decision closure

1. Reconcile the existing combined specification with the ratified constitution and `docs/pospay/PIPELINE.md`.
2. Preserve D1–D6 as dated owner-card decisions. Remove contradictory language describing those decisions as open.
3. Obtain PM rulings on technical questions and Arabic owner cards for unresolved product or money behavior.
4. Record the refreshed inventory by file, expression, consumer, semantic type, channel and disposition.
5. Trace authorization and settings sources for screen, branch, document, print and delivery contexts.
6. Confirm exact decimal sources before every monetary presentation boundary, especially POS, purchase invoices, template rendering, grids and workspace charts.
7. Verify redirect-only legacy routes and shared imports before excluding any file.
8. Record the selected approaches, alternatives and reasons in `research.md`.
9. Complete one independent money-plan critique before implementation.

### Phase 1 — Design and data model

#### Formatting context

Use an immutable, request-local or render-local context. Its fields are presentation inputs.

| Field | Source | Constraint |
|---|---|---|
| `FormattingContext.locale` | `useLocale()`, `getLocale()`, captured print locale or verified recipient locale | `ar` or `en` |
| `FormattingContext.channel` | Calling surface | Screen, print, receipt, SMS or email |
| `FormattingContext.dateFormat` | Authorized tenant settings | One of the five supported patterns, otherwise language fallback |
| `FormattingContext.timeFormat` | Authorized tenant settings | `12h` or `24h`, otherwise language fallback |
| `FormattingContext.timeZone` | Existing document, event, branch or tenant context | Valid IANA zone, ultimately `Asia/Kuwait` |
| `FormattingContext.currency` | Existing authorized tenant or document currency | Preserve the actual supported code and existing compatibility rules |
| `referenceTime` | Request, list, document or message composition clock | Explicit valid reference instant shared by consumers |

Derive the formatting tag through `intlLocaleOf`. Apply Gregorian calendar semantics explicitly. The channel supplies context for current consumers and must not introduce speculative configurable policies.

Keep the application provider, translation dictionaries and HTML language on `ar` or `en`.

#### Existing persisted settings

| Existing field | Verified location | Treatment |
|---|---|---|
| `tenants.dateFormat` | `src/lib/db/schema.ts:322` | Read existing value |
| `tenants.timeFormat` | `src/lib/db/schema.ts:323` | Read existing value |
| `tenants.timezone` | `src/lib/db/schema.ts:324` | Expose through authorized company context |
| `branches.timezone` | `src/lib/db/schema.ts:894` | Respect applicable authorized branch override, including inheritance when null |
| `sales.total` | `src/lib/db/schema.ts` | Preserve `decimal(14,3)` and canonical representation |
| `sales.branchId` | `src/lib/db/schema.ts` | Use the existing authorized document branch relationship |

`src/app/c/[slug]/layout.tsx` currently supplies date and clock settings. `src/components/providers/CompanyContextProvider.tsx` does not expose timezone. Extend that existing context without creating another settings store.

Use `useCompanyOptional()` for surfaces that can legitimately exist without tenant context. Tenant-only consumers retain their required-context behavior.

#### Migration contingency

No migration is part of the approved design.

If an unavoidable persisted setting is discovered:

1. Stop the affected schema work and document the reason and alternatives in the station specification.
2. Describe the proposed migration as `<MIGRATION_NUMBER>` pending owner review.
3. Obtain PM assignment of a contiguous migration number in merge order.
4. Add a numbered SQL file under `drizzle/` and a corresponding `drizzle/meta/_journal.json` entry with a strictly newer `when`.
5. Never edit an applied migration.
6. Keep the migration compatible with the single startup transaction and omit its own `BEGIN` and `COMMIT`.
7. Make data-moving statements idempotent.
8. Prove behavior on PGlite with two tenants, including defaults and existing rows.
9. Run `npm run validate:migrations`.
10. Include a `Data change` section in the PR if existing data changes, specifying affected rows and scope.
11. Never hand-apply SQL or perform production cleanup or purge without the owner's explicit authorization at that time.

#### Formatter contracts

| Operation | Required behavior |
|---|---|
| Count | Integer grouping, Latin digits, raw count retained for ICU plural selection |
| Quantity | Preserve domain precision and the original numeric or canonical value |
| Percentage | Distinguish percentage points from ratios and scale exactly once |
| Compact number | Use localized compact notation only for existing abbreviated chart displays |
| Money | Canonical decimal input, actual currency, exact grouping, sign and applicable scale, symbol/code/amount-only compatibility |
| Civil date | Validate Gregorian components and preserve the calendar day independently of timezone |
| Wall time | Preserve stored hour and minute, applying clock presentation only |
| Instant | Convert a validated instant with `Z` or offset into the effective display timezone |
| Relative time | Require `relativeTime(value, now)`, preserve surface-specific unit policy and absolute fallback thresholds |
| Missing or invalid input | Preserve the caller's established placeholder |

Supported tenant date patterns are `DD/MM/YYYY`, `MM/DD/YYYY`, `YYYY-MM-DD`, `DD.MM.YYYY` and `YYYY/MM/DD`.

Preserve existing public exports and compatible signatures in `src/lib/utils/date-format.ts`, `src/hooks/useDateFormat.ts`, `src/lib/utils/money-values.ts` and `src/hooks/useCurrency.ts`.

Do not use `Number`, `parseFloat`, `toFixed` or an `Intl` currency formatter to produce monetary displays. Use the existing exact money module. Retain `formatMoneyPlain` for machine-facing serialization.

For display balances, prefer an authoritative balance. Otherwise use `subMoney` with the original operands and business rule.

#### Channel contracts

- **Screen** — Read the active application locale and applicable company preferences. Recompute on changes without changing source values.
- **Server** — Obtain the request language through `getLocale()`. Scope cached output by all relevant authorization and formatting inputs. Avoid globally shared mutable formatting state.
- **Print** — Capture locale, settings, zone and relevant reference time when preview opens or direct print starts. Preserve the snapshot through asynchronous loading, iframe and popup execution. Reopening captures a new snapshot.
- **Receipt** — Apply the print contract to both the shared receipt template and inline POS HTML. Group monetary amounts at every supported width.
- **Notification** — Resolve verified recipient preference, then validated self-service flow language where applicable, then Arabic. Resolve every recipient separately. Preview uses its explicit locale. Background rendering must work without request cookies.

Preserve tenant-authored text, direct values, template tokens, HTML escaping, sent history and machine identifiers.

#### Component and translation contracts

Read `.agents/skills/ui-sdk/SKILL.md` and `node_modules/@ui-sdk/react/docs/llms.txt` before selecting primitives. For new components also consult `node_modules/@ui-sdk/react/docs/core.md` and `node_modules/@ui-sdk/react/docs/rendering.md`.

Migrate handwritten interactive components touched by each front-end batch to matching ui-sdk primitives. Preserve props, exports, refs, callbacks, keyboard behavior, accessible names and focus return. Use a custom implementation only when no suitable SDK primitive exists.

Keep semantic print markup and data tables. Isolate mixed-direction amounts and identifiers using appropriate markup.

Reuse `src/i18n/messages.ts` and existing domain namespaces. Update both language files together when placeholders change. Require recursive key and ICU argument parity. Preserve zero diff in:

- `messages/ar/common.json`
- `messages/en/common.json`
- `messages/ar/nav.json`
- `messages/en/nav.json`

**Phase 1 gate**: Complete the formatter and channel contracts, data-model constraints and validation guide. Recheck all seven constitutional principles and resolve outstanding decisions before `/speckit-analyze` and implementation.

### Phase 2 — Implementation and verification sequence

| Part | Delivery boundary | Acceptance |
|---|---|---|
| 2.7a | Formatting factory, adapters, context and isolation | Client/server parity, deterministic timezone and locale behavior |
| 2.7b | Exact currency and compatibility helpers | Exact signed values, grouping, proper scales and unchanged serialization |
| 2.7c | Dates, comments, timeline and relative times | Correct civil dates and wall times, shared clock, localized wording and preserved cutoffs |
| 2.7d | Sales, service, POS and inline receipt | Consistent sale, refund, shift and reprint values |
| 2.7e | Inventory, purchasing and barcode labels | Consistent quantities, dates and prices with unchanged encoded values |
| 2.7f | Accounting, report families and staff | Correct posting days, balances, percentages, payroll and audit displays |
| 2.7g | Shared controls, workspace, settings and remaining live screens | Localized display values with stable raw contracts |
| 2.7h | Seven shared templates and print execution | Snapshot consistency across preview, direct print, iframe and popup |
| 2.7i | SMS, email, previews and product-authored delivery | Recipient-specific exact rendering without cookie dependence |
| 2.7j | Inventory reconciliation and integration | Complete dispositions, responsive evidence and passing gates |

The POS batch owns `src/app/c/[slug]/pos/page.tsx` for both register presentation and inline receipt generation. Shared files receive one implementation owner per batch.

### Testing approach

#### Tests-first delivery

- Write a failing regression test before each bug fix, including monetary precision and timezone defects.
- Assign tests to a different model from the implementation writer.
- Use real PGlite persistence for database behavior.
- Include two tenants and permitted versus out-of-scope branches in every changed tenant-data path.
- Mock external notification transport only. Never mock database behavior when persistence is being tested.
- Preserve existing meaningful regression assertions. Update obsolete presentation expectations only with a documented owner decision and equivalent or stronger coverage.

#### Required fixtures

| Area | Fixtures and expected behavior |
|---|---|
| Locale | Arabic and English, opposite cookies and account preferences, invalid preferences, request isolation and same-route switching |
| Reference time | `2026-01-02T09:00:00Z`, three minutes before and after, just now, invalid input and seven-day boundary |
| Money | `0.000`, `0.001`, `12.500`, `1234.500`, `-1234.500`, `99999999999.999`, `9999999999999.999` |
| Receipt capacity | Render `99,999,999,999.999` at the current sale-column maximum and `9,999,999,999,999.999` as a synthetic formatter/layout stress fixture at 58 mm and 80 mm |
| Currency compatibility | Code, symbol, amount-only, an existing two-decimal GCC currency, import scales and unchanged plain serialization |
| Ordinary numbers | Zero, plural counts, fractional quantities, percentage points `12.5`, ratio `0.125` |
| Civil dates | `2026-01-02`, `2024-02-29`, invalid leap day, missing values, five tenant patterns |
| Wall time | `09:05`, both clock choices, localized day periods |
| Instant | `2026-01-01T21:05:00Z`, January 2 in Kuwait and January 1 in UTC |
| Zones | `Asia/Kuwait`, UTC, a zone west of UTC, valid branch override, null inheritance and invalid-zone fallback |
| Channels | Same document on screen, inline receipt, shared print, SMS and email, including opposing recipient languages |
| Machine contracts | Raw API fields, CSV values, input values, identifiers, barcode payloads, OTPs, report ordering and date boundaries |

Keep Arabic-Indic digit coverage limited to existing lower-level locale compatibility or direct unit fixtures where supported. Do not introduce a production digit-preference flag.

#### Responsive and accessibility QA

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
- No table-to-card adaptation.
- Interactive targets are at least 44 × 44 CSS px below 1280 px.
- Signs, decimal tails, currency codes, long identifiers and dates remain visible and correctly ordered.
- Keyboard interaction, accessible names, focus return and logical alignment remain intact.
- Thermal 58 mm, thermal 80 mm and A4 output remain legible without clipping.

#### Mandatory gates

Run from the repository root before review of every implementation PR and after each fix round.

```sh
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

Require successful exits and zero ESLint errors. Investigate any load-sensitive failure, rerun the affected suite independently and document both outcomes in the PR.

Do not run `db:migrate`, `db:push`, `db:seed*` or `drizzle-kit` against a database.

### Delivery and review

The lead owns briefs, Spec Kit commands, gate execution, diff inspection, commits and PR creation. Implementers never commit or push.

Follow the constitution and compatible current routing in `docs/pospay/PIPELINE.md`.

1. Complete `/speckit-specify`, `/speckit-clarify`, `/speckit-plan`, `/speckit-tasks`, `/speckit-analyze` and `/speckit-implement` in order, reconciling the existing pre-ratification specification.
2. Delegate specification and plan drafting and the money-plan critique through the prescribed read-only author route.
3. Confirm live model availability and choose a constitution-compliant implementation, independent-test and review assignment before dispatch.
4. Use read-only review and apply the appropriate tier. Documentation requires no review, light requires one M4 review, medium requires two M4 reviews, and heavy requires Codex sol followed by M4 debate and the GitHub Codex bot.
5. Treat money and tenancy changes as heavy. Never assign a reviewer from the implementer's model family.
6. Limit heavy local review to three rounds. A fourth requires the owner's approval. Respect any stricter applicable UI round limit.
7. Disposition findings, fix accepted findings and rerun all gates after fixes.
8. The PM posts `@codex review` on heavy PRs and merges only after the applicable reviews, findings and CI are green.
9. Push only to `pospay`. Keep secret-bearing files and local graph output out of commits.
10. After every merge, the ops session performs read-only checks of the container, migrations, logs, `/api/health` and `/login`. Production mutations remain separately authorized.

### Risks

| Risk | Mitigation | Verification |
|---|---|---|
| Decimal precision lost before display | Trace values to their canonical source and remove floating-point presentation paths | One-fil, negative, maximum and balance regressions |
| Unsupported sale fixture inserted into storage | Separate the `numeric(14,3)` sale boundary from the `numeric(16,3)` synthetic presentation fixture | PGlite storage-boundary test and independent layout fixtures |
| Civil day shifts across zones | Validate civil dates separately from instants | UTC, Kuwait and west-of-UTC fixtures |
| Missing timezone context | Reuse authorized settings and existing branch inheritance | Two-tenant and branch-scope PGlite tests |
| Host-dependent or stale relative wording | Pass one explicit clock and share the initial hydration reference | Fixed-clock component and hydration tests |
| Cached output leaks another locale or tenant | Scope caches by authorization and presentation context | Interleaved opposing-context tests |
| Receipt or preview changes after language switching | Capture complete settings before asynchronous work | Preview-switch-print and reopen tests |
| Notification uses the operator language | Resolve each recipient independently without request cookies | Mixed-recipient batch and manual-address tests |
| Existing database reads fail constitutional isolation requirements | Move affected tenant reads behind approved wrappers and explicit predicates | Real two-tenant PGlite tests |
| Raw API or chart values change | Format at first-party display boundaries and preserve legacy contract shapes | Response, order, value and export assertions |
| Thermal or RTL clipping | Test complete signed amounts at real paper widths | Screenshot and print fixtures |
| Inventory misses indirect formatting | Reconcile helper calls, templates, JSX, providers and live legacy imports | Final call-site disposition register |
| Broad UI migration causes unrelated regressions | Restrict SDK work to touched components and retain public contracts | Keyboard, focus, callback and responsive coverage |

## Complexity Tracking

### PM decisions 2026-12-12 (owner-delegated)

| # | Item | Decision |
|---|---|---|
| 1 | Spec path vs Principle VII `specs/NNN-<station>/` | Pre-constitution exception: stays in `docs/pospay/specs/i18n-2-7-formatting/` |
| 2 | Principle II 3 decimals vs SAR/AED/QAR display | 2.7 changes no currency behaviour; storage stays 3 decimals; a real stored/displayed mismatch becomes a separate ticket |
| 3 | Dealership import currencies (non-GCC) | Import scope only; operating currencies stay GCC |
| 4 | Review independence | M4 implements; heavy review: Codex sol, then carbon debate |
| 5 | Timezone precedence | document/event TZ > branch > tenant > Asia/Kuwait; multi-branch reports use tenant TZ |
| 6 | Touch target breakpoint | 44px under 1280px |


| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| Existing station directory differs from `specs/NNN-<station>/` | The station was specified on 2026-12-11 and `.specify/feature.json` selects the existing directory. `PIPELINE.md` preserves earlier stations. | Silently moving the specification would break the configured feature location. The PM must confirm grandfathering or coordinate the canonical move before implementation. |
| Existing GCC display scales and dealership import compatibility require interpretation of Principle II | The current money module uses two decimals for SAR, AED and QAR. The existing dealership import formatter also handles non-GCC purchase references. The station explicitly preserves those contracts. | Silently changing currency scales or expanding supported operating currencies would exceed presentation scope. Record the owner's interpretation before changing affected behavior. |
| Default MiniMax implementation conflicts with mandatory M4 review-family independence | The constitution requires a different reviewer family, including M4 debate for heavy work. The latest pipeline defaults to MiniMax implementation. | Proceeding with the default assignment would violate Principle VII. The PM must arrange a compliant assignment or obtain an explicit governance decision. |

No exception is granted by this table. Unresolved violations block the affected implementation.
