> Review tier: every part in this file is **heavy** (see plan.md "Review tier per part"); each part's review tasks follow the heavy path.

---
description: "Task list for Station 2.7 — Numbers, dates, relative times and currency in Arabic and English"
---

# Tasks: Station 2.7 — Numbers, dates, relative times and currency in Arabic and English

**Input**: `docs/pospay/specs/i18n-2-7-formatting/`

**Prerequisites**: [spec.md](./spec.md) and [plan.md](./plan.md). The specification contains the binding dated decision register. The plan contains the completed Phase 0 research, Phase 1 data model, formatter contracts, channel contracts and Quickstart and validation guide.

**Tests**: Required by the specification and constitution. Write failing regression tests before corresponding implementation fixes. Database behavior uses real PGlite with two tenants.

**Organization**: Tasks are grouped by user story. Parts 2.7a and 2.7j provide shared foundation and final integration.

**Execution status**: Checkboxes remain open until execution evidence exists. The design incorporates owner item K1 and the PM4 decision under K3 (ratified in constitution 1.1.0).

## Requirement mapping

The identifiers below refer directly to the requirements and success criteria in `spec.md`.

| ID | Requirement |
|---|---|
| FR-001 | Shared pure formatter factory, adapters, compatible exports and measured formatter reuse |
| FR-002 | Latin digits across production channels and preserved application and recipient locale precedence |
| FR-003 | Semantic ordinary-number formatting, correct precision, percentage scaling and ICU behavior |
| FR-004 | Existing scale-3 storage and currency-specific minor-unit calculation behavior under K1 for all six GCC currencies, independently tested display scales, low-level compatibility, unchanged serialization and PM3 exclusions |
| FR-005 | Gregorian civil dates, five tenant patterns, wall times, clock preferences and language fallback |
| FR-006 | Authorized timezone precedence, selected-branch timezone loading and refresh, invalid-value inheritance, multi-branch tenant timezone, context isolation and stable hydration |
| FR-007 | Explicit reference clock, localized past and future wording, existing cutoffs and absolute fallback |
| FR-008 | Sales, service, restaurant, POS, refunds, shifts, authorized daily-summary timezone presentation and inline receipts |
| FR-009 | Inventory, purchasing, quantities, transfers, serials and displayed label prices |
| FR-010 | Accounting, reports, audit, staff, commissions, advances and payroll |
| FR-011 | Shared controls, workspace, settings, dealership subject to PM3, account, chat, appointments and remaining live screens |
| FR-012 | Grouped receipts, seven shared templates and captured print context |
| FR-013 | Recipient-specific SMS/email, preview parity, typed fixtures and unchanged historical content |
| FR-014 | Machine values, identifiers, APIs, financial and operational semantics and existing language-selection rules |
| FR-015 | Arabic-first responsive UI, complete touched-component ui-sdk inventory and migration, preserved public contracts, accessibility and direction isolation |
| FR-016 | Bilingual domain translations, recursive key and ICU parity, unchanged `common` and `nav` |
| FR-017 | Complete call-site reconciliation and no speculative schema or unrelated changes |
| FR-018 | Tenant isolation, migration discipline, independent review, seven-principle and documented-deviation checks in every review round, reviewed content identity and safe delivery |

| ID | Measurable acceptance |
|---|---|
| SC-001 | Client/server agreement, language switching, context isolation and constant settings-read and formatter-construction counts |
| SC-002 | Independent K1 storage and calculation characterization tests with non-zero third-decimal inputs for KWD, BHD, OMR, SAR, AED and QAR. Pin `1234.567`/`1234.566` for the three-minor-digit group and `1234.570`/`1234.57` for the two-minor-digit group using the specification's original operands. Separate signed monetary display, scale, grouping, alternate-digit compatibility, quantity and percentage assertions with unchanged serialization. A payments ticket opens only if the owner rejects K1. |
| SC-003 | Five patterns, two clocks, Gregorian fixtures, validated timezone precedence, multi-branch tenant-timezone tests and daily-summary authorized branch loading, switching, stale-response, clock and locale tests |
| SC-004 | All three original `formatDistanceToNow` calls removed. Fixed-clock past, future, now and seven-day fallback tests pass. |
| SC-005 | Cross-channel values agree. Both grouped maximum fixtures fit 58 mm and 80 mm. A4 and print snapshots pass. |
| SC-006 | Independent mixed-recipient rendering, unchanged OTPs and direct values, and passing isolation tests for all notification entry points |
| SC-007 | Every changed screen passes eight viewport/language combinations, accessibility, touch-target checks and applicable Playwright scenarios. Every touched UI component has an SDK disposition and verified public contract. |
| SC-008 | Recursive bilingual namespace and ICU parity with zero diff in both `common` and `nav` files |
| SC-009 | Every inventoried call has a disposition and no unexplained visible host-default or fixed-English formatting remains. PM3 exclusions remain untouched and the constitutional-exception backlog ticket is recorded. |
| SC-010 | Every changed tenant-data path has passing two-tenant PGlite coverage, including the selected-branch timezone read. All four mandatory gates pass. |
| SC-011 | Independent review, debate, findings disposition, exact-head CI, PM merge and read-only post-merge checks recorded. Every Codex sol review and carbon debate round records all seven principles and documented deviations separately. Each round includes the base SHA and reviewed diff fingerprint or tree hash. The final commit matches the reviewed identity or undergoes renewed review. |

## User stories

| Story | Priority | Station part | User outcome |
|---|---|---|---|
| US1 | P1 | 2.7b | A cashier can trust exact displayed amounts. |
| US2 | P1 | 2.7c | A user can read dates and activity in the appropriate language and timezone. |
| US3 | P1 | 2.7d | A cashier sees consistent sales, refunds, shifts, daily summaries and inline receipts. |
| US4 | P2 | 2.7e | Inventory and purchasing users see correct dates, quantities and prices. |
| US5 | P2 | 2.7f | Accountants and staff can read reports, postings and payroll without changing business values. |
| US6 | P2 | 2.7g | Users see consistent formatting throughout shared and remaining live screens. |
| US7 | P2 | 2.7h | Customers receive documents matching the captured print context. |
| US8 | P2 | 2.7i | Recipients receive correctly formatted SMS and email in their applicable language. |

## Task conventions

- `[P]` identifies work that can run in parallel after its prerequisites are satisfied and when file ownership is separate.
- `[US1]` through `[US8]` identify the owning story.
- Every task references applicable FR and SC identifiers.
- Test and implementation tasks affecting the same behavior run in separate, ordered stages.
- Each story includes applicable UI, isolation, performance and delivery checks before review.
- Every UI implementation task includes all components it touches in the T005 inventory. Complete applicable SDK migrations within the owning task and verify them through T104.
- A task that extends an existing test file preserves its existing meaningful assertions.
- Paths marked **new** describe proposed additions.
- `plan.md` references use the canonical sections within the station plan. No separate design-document creation is required.
- Additional live files discovered during inventory reconciliation must receive explicit batch ownership before modification.
- T116 and T117 retain the original task numbering and are placed at their required execution points. T116 precedes T045. T117 follows T112 in every applicable review round.
- Apply PM4 (K3, constitution 1.1.0) to every implementation and fix assignment. MiniMax M3.1 Flash implements and fixes. Codex sol reviews, followed by independent carbon debate. Preserve different-family review and Principle VII passes under K3 (constitution 1.1.0); debate is Fable 5.2 (owner card 2026-12-12, carbon unavailable).
- Record the full base SHA and complete candidate diff fingerprint or tree hash before each local review round. Verify the same identity at both stages and compare it with the final commit.

## Path conventions

- Application implementation lives under `src/`.
- Tests are colocated under `__tests__/`.
- Tenant routes use the literal directory `src/app/c/[slug]/`.
- Translation files live under `messages/ar/` and `messages/en/`.
- Browser workflows live under `e2e/tests/ui-workflows/`.
- Station artifacts live under `docs/pospay/specs/i18n-2-7-formatting/`.

## Phase 1 — Setup and execution baseline

**Purpose**: Establish the exact implementation baseline, execution ownership and validation environment using the completed specification and plan.

- [ ] T001 Verify `docs/pospay/specs/i18n-2-7-formatting/spec.md`, `plan.md`, `.specify/feature.json`, `.specify/memory/constitution.md` and `docs/pospay/PIPELINE.md` against D1–D6 and PM1–PM6. Confirm the configured pre-constitution station directory and record the implementation branch and exact head in the execution brief. Check all seven constitutional principles and documented deviations in `plan.md` — Complexity Tracking. Preserve the planning result separately from subsequent review-round evidence. FR-017, FR-018, SC-011.
- [ ] T002 Apply PM2–PM4 to the implementation brief. Record owner item K1, scale-3 storage, existing currency-specific minor-unit rounding for the six GCC currencies, independent characterization and display-policy tests, the payments-ticket condition solely on owner rejection of K1 and the exclusion of all pre-existing non-GCC dealership import currency paths. Assign MiniMax M3.1 Flash (`minimax/MiniMax-M3.1-Flash` through `mcode-delegate`, high effort) to implementation and fixes. Assign independent hydrogen tests and read-only heavy review through Codex sol followed by independent carbon debate. Record the withdrawal of the previous Codex implementation assignment and the interim Principle VII deviation K3 ratified in constitution 1.1.0. Confirm model availability through the applicable pipeline routes and report an unavailable required assignment to the PM. FR-004, FR-018, SC-002, SC-011.
- [ ] T003 [P] Refresh the executable call-site inventory under `src/` against the actual implementation base using the method in `spec.md` and the baseline in `plan.md`. Record file, line, expression, consumer, semantic type, channel and disposition in the implementation evidence register. Include indirect helpers, JSX, date-fns, inline HTML and legacy imports. Identify PM3-excluded non-GCC dealership import paths without modifying them. FR-017, SC-009.
- [ ] T004 [P] Verify the implementation base against `plan.md` — Phase 1 data model, using `src/lib/db/schema.ts`, `src/lib/branches/timezone.ts`, `src/lib/branches/report-filter.ts`, `src/hooks/useSelectedBranch.ts`, `src/app/api/pos-daily-summary/route.ts`, `src/lib/money/currencies.ts` and `src/lib/money/money.ts`. Confirm the K1 contract against `docs/pospay/specs/money-3dp/spec.md`. Identify `src/lib/dealership/import-currencies.ts` as a read-only PM3 exclusion. Record actual settings sources, relevant capacities, calculation-precision boundaries and authorization boundaries in the execution brief. FR-004, FR-005, FR-006, FR-018, SC-002, SC-003, SC-010.
- [ ] T005 [P] Inspect `.agents/skills/ui-sdk/SKILL.md`, `node_modules/@ui-sdk/react/docs/llms.txt` and, for new components, the relevant `core.md` headings and `rendering.md`. Build the complete touched-component inventory using `plan.md` — ui-sdk component inventory. Include every component touched by the station's UI tasks, including non-interactive, composed, partially migrated and already SDK-backed components. Record one row per component with component name, exact file, SDK equivalent or `none, reason`, and public contract kept. Inspect constituent controls independently, assign every component to its owning batch and expand the inventory before touching additional components. FR-015, FR-017, SC-007, SC-009.
- [ ] T006 Assign ownership of the shared formatter, adapters, money helpers, `src/app/c/[slug]/pos/page.tsx`, `src/app/c/[slug]/pos/daily-summary/page.tsx`, `src/app/api/pos-daily-summary/route.ts`, print entry points and notification paths according to `plan.md` — Formatter contracts and Channel contracts. Record the existing public signatures, placeholders, clock and machine-value expectations in the implementation brief. FR-001, FR-004, FR-005, FR-006, FR-007, FR-008, FR-012, FR-013, FR-014, SC-001, SC-003, SC-005, SC-006.
- [ ] T007 Verify the isolated PGlite and browser validation environment against `plan.md` — Quickstart and validation, `package.json`, `jest.config.js` and `playwright.config.ts`. Confirm controlled local fixtures, simulated transport, the `ui-workflows` project and the four mandatory gate commands. FR-015, FR-018, SC-007, SC-010.
- [ ] T008 Record the independent money-plan critique and run `/speckit-analyze` against the updated `spec.md`, `plan.md` and `tasks.md` before `/speckit-implement`. Verify traceability, the completed planning content, Principles I–VI as PASS and Principle VII as `PASS under K3 (constitution 1.1.0)`. Check the interim PM4 assignments, K1 characterization matrix, authorized branch timezone loader and pre-review candidate identity procedure. Resolve newly identified implementation-blocking findings. If a settled decision genuinely conflicts with the constitution beyond the documented interim disposition, reopen that conflicting decision through the PM and owner authority, record the dated resolution in the specification, update the affected plan and tasks and repeat the applicable analysis before proceeding. Do not silently override or reinterpret the constitution. FR-004, FR-017, FR-018, SC-009, SC-011.

**Checkpoint**: The exact implementation base, scope, ownership, independent critique, updated analysis and isolated validation environment are recorded. The interim Principle VII deviation is visible. No planning artifact remains to be created.

---

## Phase 2 — Foundational work (2.7a)

**Purpose**: Implement the shared formatting context and adapters before user-story implementation.

**Blocking dependency**: Complete this phase before starting US1 or US2 implementation.

### Tests first

- [ ] T009 [P] Add `src/i18n/__tests__/formatting.test.ts` **(new)** for both approved formatting tags, Gregorian calendar, integer grouping, quantity precision, percentage points versus ratios, compact notation and invalid inputs. Exercise valid document/event precedence, invalid document/event fallback to branch, invalid branch fallback to tenant, invalid tenant fallback to `Asia/Kuwait`, null inheritance and all-invalid candidates independently. FR-001, FR-002, FR-003, FR-005, FR-006, SC-001, SC-002, SC-003.
- [ ] T010 [P] Add `src/hooks/__tests__/useFormatting.test.tsx` **(new)** using `src/test-utils/intl.tsx`. Cover both languages, same-route switching, changed tenant settings, absent company context, shared initial clocks, stable formatter references for unchanged context and correct invalidation after relevant changes. FR-001, FR-002, FR-006, SC-001, SC-003.
- [ ] T011 [P] Extend `src/i18n/__tests__/request-locale.test.ts` and `src/components/i18n/__tests__/AppIntlProvider.test.tsx` for cookie/account/default precedence, invalid preferences, interleaved requests, unchanged provider locales and deterministic server/client values. Add `src/i18n/__tests__/formatting-performance.test.ts` **(new)** to compare identical 1-row and 100-row workloads. Count settings-loader calls, settings requests and formatter constructions. Require equal counts, zero additional constructions for warmed operation/options combinations and correct output after a context change. FR-001, FR-002, FR-006, FR-014, SC-001.
- [ ] T012 [P] Add `src/i18n/__tests__/formatting-context.pglite.test.ts` **(new)** with two tenants, distinct preferences, permitted and forbidden branch IDs, invalid document/event, branch and tenant timezone candidates, null inheritance and unauthorized foreign-tenant lookups. Instrument actual settings queries for equivalent 1-row and 100-row renders and assert equal counts with a loader-backed fixture. Use real PGlite queries, applicable wrappers and explicit tenant predicates. Cover any new foundation settings read directly. T039 provides separate handler-level persistence coverage for the daily summary. FR-001, FR-006, FR-018, SC-001, SC-003, SC-010.

### Implementation

- [ ] T013 Implement `src/i18n/formatting.ts` **(new)** using `src/i18n/config.ts` and `src/lib/branches/timezone.ts`. Apply `plan.md` — Phase 1 data model definitions for `FormattingContext.locale`, `FormattingContext.channel`, `FormattingContext.dateFormat`, `FormattingContext.timeFormat`, `FormattingContext.timeZone`, `FormattingContext.currency` and `referenceTime`. Implement ordinary-number and temporal semantics, validated PM5 precedence, the aggregate tenant-timezone rule and context-local formatter reuse without mutable global state. FR-001, FR-002, FR-003, FR-005, FR-006, FR-007, SC-001, SC-002, SC-003, SC-004.
- [ ] T014 Expose authorized tenant timezone in `src/app/c/[slug]/layout.tsx` and `src/components/providers/CompanyContextProvider.tsx` using `plan.md` — Phase 1 data model definitions for `tenants.dateFormat`, `tenants.timeFormat`, `tenants.timezone` and `branches.timezone`. Preserve scope checks and add explicit tenant predicates to affected queries. Resolve settings outside row loops. Reject unauthorized IDs independently of timezone fallback. Keep selected-branch loading with the authorized workflow owner under T116. `useSelectedBranch` supplies the requested selection only. FR-001, FR-006, FR-018, SC-001, SC-003, SC-010.
- [ ] T015 [P] Implement `src/i18n/formatting-server.ts` **(new)** using `getLocale()` and existing configuration in `src/i18n/request.ts`. Reuse authorized settings and request-local formatters. Keep cache identity sensitive to applicable authorization and formatting inputs. Prevent per-row settings reads and cross-request state. FR-001, FR-002, FR-006, FR-014, SC-001.
- [ ] T016 [P] Implement `src/hooks/useFormatting.ts` **(new)** using active locale and optional authorized company context. Reuse formatter instances while effective inputs remain stable. Rebuild on relevant preference changes and coordinate the initial reference with `src/components/i18n/AppIntlProvider.tsx`. Accept the applicable authorized business timezone through the immutable effective context. FR-001, FR-002, FR-006, FR-007, SC-001, SC-004.
- [ ] T017 Run every foundation suite assigned in T009–T012 using the foundation checkpoint command in `plan.md`. Require passing `formatting.test.ts`, `useFormatting.test.tsx`, `request-locale.test.ts`, `AppIntlProvider.test.tsx`, `formatting-context.pglite.test.ts` and `formatting-performance.test.ts`. Record the 1-row and 100-row settings-read, settings-request and formatter-construction counts. Confirm no schema or journal diff in `src/lib/db/schema.ts` or `drizzle/meta/_journal.json`. FR-001, FR-002, FR-003, FR-005, FR-006, FR-018, SC-001, SC-002, SC-003, SC-010.

**Checkpoint**: Formatting context, ordinary numbers, temporal semantics, timezone resolution, measured performance and adapters are independently tested. Authorized settings are available without new persisted preferences.

---

## Phase 3 — US1: Exact currency presentation (P1, 2.7b)

**Goal**: A cashier reads the correct monetary amount in either language without introducing precision loss or changing established currency behavior.

**Independent test**: Render the monetary fixture matrix through the pure formatter, existing helpers and React hook. Compare complete signed strings, grouping, prefixes and unchanged serialization. Independently characterize actual scale-3 storage and currency-specific calculation outputs for all six GCC currencies under K1.

### Tests first

- [ ] T018 [P] [US1] Extend `src/lib/money/__tests__/format.test.ts` with `0.000`, `0.001`, `12.500`, `1234.500`, `-1234.500`, `99999999999.999` and `9999999999999.999`. Assert complete sign, fraction, grouping, symbol, code, amount-only and plain serialization. Require direct low-level compatibility `formatMoney('1234.500', 'KWD', { locale: 'ar-KW-u-nu-arab', symbol: false })` to equal `١٬٢٣٤٫٥٠٠`. Assert `1,234.500` for production Arabic and English amount-only output. Arabic-Indic coverage is low-level compatibility only. Add no production switch. FR-002, FR-004, FR-014, SC-002.
- [ ] T019 [P] [US1] Extend `src/hooks/__tests__/useCurrency.test.tsx` and `src/lib/utils/__tests__/money-values.test.ts` for both locales, invalid-value compatibility, explicit-precision callers and separate display-policy assertions. For exact independent input `1234.566`, require `1,234.566` for KWD, BHD and OMR and `1,234.57` for SAR, AED and QAR. Include below-half, half-up tie, above-half and negative display cases. Verify presentation does not modify underlying values or existing financial rounding. Compare canonical source strings and existing serialization independently. These display assertions cannot substitute for T020's storage and calculation tests. FR-001, FR-004, FR-014, SC-002.
- [ ] T020 [P] [US1] Add `src/lib/money/__tests__/calculation-precision.test.ts` **(new)** and `src/lib/money/__tests__/storage-precision.pglite.test.ts` **(new)**. Characterize the current K1 outputs using the authoritative matrix in `spec.md` — Storage and calculation precision. For each of KWD, BHD and OMR, pin `toDbAmount('1234.567', currency, { integerDigits: 11 })` and scale-3 persistence to `1234.567`, and independently pin `subMoney('1234.567', '0.001', currency)` to `1234.566`. For each of SAR, AED and QAR, pin the corresponding outputs to `1234.570` and `1234.57`. Assert the original canonical input separately. Include signed and small non-zero third-decimal inputs and applicable half-up boundaries. Exercise the actual affected computation paths with independent decimal or bigint expectations. Exercise real application storage preparation and persistence with two tenants, authorized scope and actual numeric columns. Verify that display does not alter stored or computed values or subsequent arithmetic. Characterizations may pass before presentation changes. Preserve failing evidence for genuine regressions against K1. Do not fail intended minor-unit rounding or open a payments ticket unless the owner rejects K1. FR-004, FR-014, FR-018, SC-002, SC-010.
- [ ] T021 [P] [US1] Add `src/i18n/__tests__/money-formatting.test.ts` **(new)** with failing precision regressions for old floating-point presentation paths. Assert exact `9,999,999,999,999.999` output from the synthetic decimal source, authoritative totals, exact pre-presentation balances, signed zero behavior and established display rounding. Verify that presentation consumes the original exact result without feeding rounded text back into calculations. Extend the performance fixture to include repeated exact-money formatting and require constant construction counts. FR-001, FR-004, FR-014, SC-001, SC-002.

### Implementation

- [ ] T022 [US1] Consolidate exact grouping and locale presentation in `src/lib/money/format.ts`, preserving `formatMoneyPlain`, input parsing and existing financial rules in `src/lib/money/money.ts`. Apply `plan.md` — Phase 1 data model definitions for `FormattingContext.currency` and `sales.total`. Keep presentation rounding at the presentation boundary and preserve the exact computational source and existing K1 financial rounding. Support the mandatory low-level alternate-digit fixture without changing production policy. Reuse locale grouping resources within effective context. FR-001, FR-002, FR-004, FR-014, SC-001, SC-002.
- [ ] T023 [US1] Integrate money presentation into `src/i18n/formatting.ts` and `src/lib/utils/money-values.ts`. Preserve actual currency, prefix behavior, amount-only callers and exact decimal sources. Keep arithmetic and serialization in their existing owners. Verify that currency-specific display rounding cannot modify the canonical stored or computed amount. FR-001, FR-002, FR-004, FR-014, SC-001, SC-002.
- [ ] T024 [P] [US1] Adapt `src/hooks/useCurrency.ts` to the shared formatting context. Remove duplicate fixed-English grouping, retain compatible public signatures and migrate presentation callers that suppress required KWD transaction digits. Preserve legitimate explicit-precision compatibility. FR-001, FR-002, FR-004, SC-001, SC-002.
- [ ] T025 [P] [US1] Record the PM3 boundary in the implementation evidence register. Leave `src/lib/dealership/import-currencies.ts` and every pre-existing non-GCC dealership import currency caller, calculation, formatter, scale, serialization path and existing data untouched. Verify the scoped diff contains no such changes. Record a backlog ticket for the PM requesting an explicit constitutional exception through the owner decision process. Include the existing code locations and scope requiring a decision. Record the ticket reference without treating it as approval or a granted exception. FR-004, FR-014, FR-017, FR-018, SC-002, SC-009, SC-011.
- [ ] T026 [US1] Run every currency suite from T018–T021 using the currency checkpoint command in `plan.md`. Require passing `src/lib/money/__tests__/format.test.ts`, `src/hooks/__tests__/useCurrency.test.tsx`, `src/lib/utils/__tests__/money-values.test.ts`, `src/lib/money/__tests__/calculation-precision.test.ts`, `src/lib/money/__tests__/storage-precision.pglite.test.ts` and `src/i18n/__tests__/money-formatting.test.ts`. Record storage, computation and display results separately for all six currencies against K1. Rerun `src/i18n/__tests__/formatting-performance.test.ts` with money enabled. Verify no financial calculation or serialization change. Preserve genuine regression evidence with currency, operands, expected and actual results, affected path, implementation identity and reproducing fixture. Record disposition before accepting the affected check. A separate payments ticket opens only if the owner rejects K1. Confirm T025's untouched scope and backlog ticket. FR-001, FR-004, FR-014, FR-018, SC-001, SC-002, SC-009, SC-010.

**Checkpoint**: Existing monetary entry points preserve their currency contracts. KWD transaction amounts retain all three fractional digits. Independent storage and calculation tests confirm existing scale-3 storage and currency-specific minor-unit behavior for all six GCC currencies. Separate display-policy, precision-loss and low-level compatibility regressions pass. PM3-excluded paths remain untouched and the backlog ticket is recorded.

---

## Phase 4 — US2: Dates and activity (P1, 2.7c)

**Goal**: Users can read Gregorian business dates, appointment times and relative activity correctly in Arabic and English.

**Independent test**: Freeze `now` at `2026-01-02T09:00:00Z`. Render the temporal matrix in Kuwait, UTC and a timezone west of UTC.

### Tests first

- [ ] T027 [P] [US2] Add `src/lib/utils/__tests__/date-format.test.ts` **(new)** for the five tenant patterns, both clocks, language fallback, leap days, invalid input, `2026-01-02`, `09:05` and `2026-01-01T21:05:00Z`. Verify valid document priority, invalid document fallback, invalid branch fallback and invalid tenant fallback separately. Preserve operational date helpers. FR-005, FR-006, FR-014, SC-003.
- [ ] T028 [P] [US2] Add `src/hooks/__tests__/useDateFormat.test.tsx` **(new)** for `fDate`, `fDateTime`, public preference fields, localized month and day-period text, same-route setting changes and consistent client/server output. FR-001, FR-005, FR-006, SC-001, SC-003.
- [ ] T029 [P] [US2] Extend `src/components/ui/__tests__/document-comments.test.tsx` and `src/components/ui/__tests__/timeline.test.tsx` for three minutes past, three minutes future, just now, invalid dates, fixed-reference consistency and both timeline render paths, including `ActivityList`. FR-007, FR-015, SC-004.
- [ ] T030 [P] [US2] Add `src/components/account/__tests__/relative-time.test.tsx` **(new)** and extend `src/components/notifications/__tests__/NotificationLogTable.test.tsx` for existing unit policies, exact seven-day fallback, locale switching and one clock per list. FR-005, FR-007, SC-003, SC-004.

### Implementation

- [ ] T031 [US2] Adapt presentation exports in `src/lib/utils/date-format.ts` and `src/hooks/useDateFormat.ts` to the shared formatter. Preserve `isToday`, `isPast`, `isFuture`, `startOfDay`, `endOfDay`, duration semantics and compatible signatures. Apply the shared validated timezone resolver for instant presentation. FR-001, FR-005, FR-006, FR-014, SC-003.
- [ ] T032 [P] [US2] Replace all three original `formatDistanceToNow` calls in `src/components/ui/document-comments.tsx` and `src/components/ui/timeline.tsx`, including `ActivityList`. Share one reference per list and preserve machine-readable timestamps and SDK behavior. FR-007, FR-015, SC-004, SC-007.
- [ ] T033 [P] [US2] Adapt `src/app/c/[slug]/activity-log/page.tsx` to share one reference per render and use the effective zone for absolute timestamps. FR-005, FR-006, FR-007, FR-015, SC-003, SC-004.
- [ ] T034 [P] [US2] Adapt `src/components/account/relative-time.ts`, `src/components/account/MessageDropdown.tsx`, `src/components/account/NotificationDropdown.tsx` and `src/components/notifications/NotificationLogTable.tsx`. Preserve their existing cutoffs and localized absolute fallback. FR-005, FR-007, FR-015, SC-003, SC-004.
- [ ] T035 [US2] Verify zero executable `formatDistanceToNow` occurrences in `src/components/ui/document-comments.tsx` and `src/components/ui/timeline.tsx`. Run all T027–T030 suites, including the date utility, date hook, comments, timeline, account relative-time and notification log tests. Recheck the shared invalid-timezone matrix. FR-005, FR-006, FR-007, FR-017, SC-003, SC-004, SC-009.

**Checkpoint**: Civil dates and wall times remain stable, instants respect valid effective zones and activity wording is localized at every identified path.

---

## Phase 5 — US3: Sales, service and POS (P1, 2.7d)

**Goal**: Cashiers can reconcile screen totals, sale details, refunds, shift values, daily summaries and inline receipts in either language.

**Independent test**: Use the same canonical sale through the sales list, detail, POS checkout, refund, shift close, daily summary and receipt reprint. Confirm exact totals, branch-local shift times and unchanged machine values.

### Tests first

- [ ] T036 [P] [US3] Extend `src/app/c/[slug]/sales/__tests__/sales-list-scoped-money.test.tsx` and `src/app/c/[slug]/layaways/__tests__/sales-i18n.test.tsx` with localized dates, exact amounts, refund signs and unchanged identifiers. FR-004, FR-005, FR-008, FR-014, SC-002, SC-003.
- [ ] T037 [P] [US3] Extend `src/app/c/[slug]/pos/__tests__/receipt-i18n.test.tsx` for captured locale, settings, applicable branch zone, grouped 58 mm and 80 mm amounts, asynchronous language switching, maximum sale and synthetic stress fixtures. Replace obsolete bare-locale expectations with D1–D6 assertions while retaining equivalent or stronger coverage. FR-002, FR-004, FR-006, FR-008, FR-012, SC-002, SC-005.
- [ ] T038 [P] [US3] Extend `src/components/pos/__tests__/CartPanel.test.tsx`, `src/components/pos/__tests__/POSPaymentModal.test.tsx` and `src/components/pos/__tests__/ShiftCloseModal.test.tsx` for exact payment and refund displays and unchanged tender, open-shift and total behavior. Add `src/app/c/[slug]/pos/daily-summary/__tests__/formatting.test.tsx` **(new)** before T116. Establish a failing regression for the current host-default `toLocaleTimeString([])` behavior. Exercise both opening and closing instants, an authorized `Asia/Kuwait` branch with UTC tenant and host, both `12h` and `24h`, Arabic and English, localized day periods, branch switching and invalid-zone inheritance. Use the optional authorized timezone metadata from the summary response. Test `useSelectedBranch` selection changes, an older response arriving after a newer selection, a return to `null`/`all`, and missing or invalid branch metadata. Verify `2026-01-01T21:05:00Z` produces `00:05` in Kuwait under `24h` and the corresponding localized 12-hour presentation under `12h`. Preserve the selected business date, original timestamps, branch filtering and summary totals. FR-002, FR-004, FR-005, FR-006, FR-008, FR-014, SC-002, SC-003.
- [ ] T039 [P] [US3] Add `src/app/c/[slug]/sales/__tests__/formatting.tenant.pglite.test.ts` **(new)** proving two-tenant separation, authorized sale and branch settings, `sales.branchId` scope, actual `numeric(14,3)` capacity and unchanged stored values. Keep the larger synthetic fixture outside `sales.total`. Add `src/app/api/pos-daily-summary/__tests__/route.timezone.pglite.test.ts` **(new)** before T116 for the actual `GET` handler and its new `branches.timezone` read. Use two tenants with distinct settings and authorized, foreign and same-tenant out-of-scope branches. Verify the explicit tenant predicate, existing `managePOS` and branch-scope enforcement, valid timezone metadata, null and invalid candidates, aggregate selection and historical authorized branch behavior where supported. Assert no foreign or refused branch metadata, unchanged summary JSON and no per-shift timezone lookups. Preserve the existing branch-report, scope-report and money-report persistence suites. FR-004, FR-006, FR-008, FR-014, FR-018, SC-002, SC-003, SC-010.

### Implementation

- [ ] T040 [US3] Migrate `src/app/c/[slug]/sales/page.tsx`, `src/app/c/[slug]/sales/[id]/page.tsx`, `src/app/c/[slug]/sales-orders/page.tsx` and `src/app/c/[slug]/sales-orders/[id]/page.tsx`. Preserve filters, raw values, identifiers and API contracts. Apply `plan.md` — Phase 1 data model definitions for `sales.total` and `sales.branchId` where document context is needed. FR-004, FR-005, FR-006, FR-008, FR-014, FR-015, SC-002, SC-003, SC-007.
- [ ] T041 [P] [US3] Migrate service and estimate displays in `src/app/c/[slug]/work-orders/page.tsx`, `src/app/c/[slug]/work-orders/[id]/page.tsx`, `src/app/c/[slug]/insurance-estimates/page.tsx` and `src/app/c/[slug]/insurance-estimates/[id]/page.tsx`. Release the shared preview entry points to US7 after the presentation changes are complete. FR-004, FR-005, FR-008, FR-015, SC-002, SC-003.
- [ ] T042 [P] [US3] Migrate restaurant, layaway, customer and vehicle values through `src/app/c/[slug]/restaurant/orders/page.tsx`, `src/app/c/[slug]/layaways/page.tsx`, `src/app/c/[slug]/layaways/[id]/page.tsx`, `src/app/c/[slug]/customers/page.tsx` and `src/app/c/[slug]/vehicles/page.tsx`. Follow the inventory into live shared consumers. FR-003, FR-004, FR-005, FR-008, FR-014, FR-015, SC-002, SC-003.
- [ ] T043 [P] [US3] Migrate register presentation in `src/components/pos/CartPanel.tsx`, `src/components/pos/ProductGrid.tsx`, `src/components/pos/POSPaymentModal.tsx`, `src/components/pos/ShiftCloseModal.tsx`, `src/components/pos/ReturnLookupModal.tsx` and `src/components/pos/SaleSuccessModal.tsx`. Preserve financial calculations and interaction contracts. FR-003, FR-004, FR-008, FR-014, FR-015, SC-002, SC-007.
- [ ] T044 [US3] Assign one owner to `src/app/c/[slug]/pos/page.tsx`. Migrate register values and inline HTML together. Capture complete print context before asynchronous loading, preserve escaping, isolate signed amounts and retain serial numbers, codes and payment semantics. Verify the authorized source in `src/app/api/sales/[id]/route.ts` without changing legacy response contracts. FR-002, FR-004, FR-006, FR-008, FR-012, FR-014, FR-018, SC-002, SC-005, SC-010.
- [ ] T116 [US3] After T038 and T039 establish the daily-summary regressions and before T045, implement `plan.md` — Selected-branch timezone loader in `src/app/api/pos-daily-summary/route.ts` and `src/app/c/[slug]/pos/daily-summary/page.tsx`. Retain `authWithCompany`, `managePOS`, `withTenant` and `resolveBranchFilter(db, session.user.tenantId, branchParam, scopeOf(session))`. Only after successful single-branch authorization, read `branches.timezone` from `src/lib/db/schema.ts` once using explicit tenant and resolved branch-ID predicates. Validate with `isValidTimeZone` from `src/lib/branches/timezone.ts`. Return a valid authorized candidate through optional `X-PosPay-Branch-Timezone` response metadata without changing the summary JSON. Omit the header for invalid, absent or aggregate candidates and refused requests. Retain existing scope refusals. Consume the header with the active summary response and the tenant settings from `CompanyContextProvider`. Observe `useSelectedBranch(company?.tenantId)`, reload summary and timezone together on branch switch, clear the previous candidate and reject superseded responses. Apply tenant-timezone presentation to `null`/`all`. Replace `new Date(dateStr).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })` in the local `formatTime` path with the shared instant formatter for `shift.openingTime` and `shift.closingTime`. Apply PM5, the tenant's validated clock preference and the active application locale. Recompute after authorized branch, locale or preference changes. Preserve `selectedDate`, branch request parameters, shift calculations, expansion behavior, source timestamps and summary totals. Update the T005 component inventory and complete applicable SDK migrations. Run the new component and handler-level PGlite suites and verify zero host-default time formatting remains in the page. FR-002, FR-005, FR-006, FR-008, FR-014, FR-015, FR-018, SC-003, SC-007, SC-009, SC-010.
- [ ] T045 [US3] After T116, run all T036–T039 suites, including `src/app/c/[slug]/pos/daily-summary/__tests__/formatting.test.tsx` and `src/app/api/pos-daily-summary/__tests__/route.timezone.pglite.test.ts`. Run the existing `src/app/api/__tests__/branch-reports.pglite.test.ts`, `src/app/api/__tests__/branch-scope-reports.pglite.test.ts` and `src/app/api/__tests__/money-reports.pglite.test.ts` suites. Validate sale, return, shift close, daily summary and reprint journeys through `src/app/c/[slug]/pos/daily-summary/page.tsx`, `e2e/tests/ui-workflows/04-pos-sales.spec.ts` and `e2e/tests/ui-workflows/05-work-orders.spec.ts` using the explicit Playwright project in `plan.md`. Record the authorized timezone load, branch switching, aggregate selection, stale-response handling, clock-preference and locale results for daily-summary opening and closing times. Capture both thermal widths and bilingual responsive evidence. FR-005, FR-006, FR-008, FR-012, FR-015, FR-018, SC-002, SC-003, SC-005, SC-007, SC-010.

**Checkpoint**: The POS and sales workflows preserve canonical transaction amounts and produce readable grouped inline receipts. Daily-summary shift times follow the authorized branch timezone, clock preferences and locale independently of host defaults. Two-tenant PGlite evidence verifies the timezone read and existing scope restrictions. Switching branches refreshes both summary and timezone without stale results.

---

## Phase 6 — US4: Inventory and purchasing (P2, 2.7e)

**Goal**: Inventory and purchasing users read consistent business dates, fractional quantities and supplier amounts without changing stock or barcode data.

**Independent test**: Load the same transfer in list, detail and modal views across a midnight boundary. Compare quantities, supplier prices, serials and encoded barcode values.

### Tests first

- [ ] T046 [P] [US4] Add `src/app/c/[slug]/stock-transfers/__tests__/formatting.test.tsx` **(new)** for list, detail and modal parity, midnight transitions, civil transfer dates and fractional quantities. FR-003, FR-005, FR-006, FR-009, SC-002, SC-003.
- [ ] T047 [P] [US4] Add `src/app/c/[slug]/purchases/__tests__/formatting.test.tsx` **(new)** for supplier prices, exact balances, purchase dates and unmodified document numbers. FR-004, FR-005, FR-009, FR-014, SC-002, SC-003.
- [ ] T048 [P] [US4] Extend `src/app/c/[slug]/barcode/print/__tests__/page.test.tsx` and add `src/lib/labels/__tests__/label-formatting.test.ts` **(new)**. Assert localized visible prices and byte-for-byte unchanged barcode, price-code and serial payloads. FR-004, FR-009, FR-014, SC-002.
- [ ] T049 [P] [US4] Add `src/app/c/[slug]/stock-transfers/__tests__/formatting.tenant.pglite.test.ts` **(new)** for two tenants, authorized source and destination branch zones, invalid-setting inheritance and refused foreign or out-of-scope references. FR-006, FR-009, FR-018, SC-003, SC-010.

### Implementation

- [ ] T050 [US4] Migrate `src/app/c/[slug]/stock-transfers/page.tsx`, `src/app/c/[slug]/stock-transfers/[id]/page.tsx`, `src/components/modals/StockTransferDetailModal.tsx` and `src/app/c/[slug]/stock-movements/page.tsx`. Preserve operational stock dates and movement rules. FR-003, FR-005, FR-006, FR-009, FR-014, FR-015, SC-002, SC-003.
- [ ] T051 [P] [US4] Migrate `src/app/c/[slug]/items/page.tsx`, `src/app/c/[slug]/items/serial-numbers/[itemId]/page.tsx`, `src/app/c/[slug]/serial-numbers/page.tsx`, `src/app/c/[slug]/stock-takes/page.tsx` and `src/app/c/[slug]/stock-takes/[id]/page.tsx`. Preserve serial and input values. FR-003, FR-004, FR-005, FR-009, FR-014, FR-015, SC-002, SC-003, SC-007.
- [ ] T052 [P] [US4] Migrate supplier documents in separate workflow batches through `src/app/c/[slug]/suppliers/page.tsx`, `src/app/c/[slug]/supplier-quotations/page.tsx`, `src/app/c/[slug]/purchase-orders/page.tsx`, `src/app/c/[slug]/purchase-orders/[id]/page.tsx`, `src/app/c/[slug]/purchases/page.tsx` and `src/app/c/[slug]/purchases/[id]/page.tsx`. Preserve currency, price, quantity and document contracts. FR-003, FR-004, FR-005, FR-009, FR-015, SC-002, SC-003.
- [ ] T053 [P] [US4] Separate visible price formatting from encoded values in `src/lib/labels/label-renderer.ts` and `src/app/c/[slug]/barcode/print/page.tsx`. Preserve the existing encoding behavior in `src/lib/labels/barcode-renderer.ts`. FR-004, FR-009, FR-014, SC-002.
- [ ] T054 [US4] Run all T046–T049 suites and the affected `e2e/tests/ui-workflows/03-purchasing.spec.ts` and `e2e/tests/ui-workflows/07-inventory.spec.ts` through the `ui-workflows` Playwright project. Verify consistent fixtures, unchanged machine values, tenant isolation and responsive tables. FR-009, FR-014, FR-015, FR-018, SC-002, SC-003, SC-007, SC-010.

**Checkpoint**: Inventory and purchasing values agree across related surfaces. Stock semantics and encoded identifiers remain unchanged.

---

## Phase 7 — US5: Accounting, reports and staff (P2, 2.7f)

**Goal**: Accountants and staff can read postings, audit entries, reports and payslips without changing financial or reporting behavior.

**Independent test**: Render a posting day, negative balance, percentage, KWD payslip and audit timestamp. Compare filters, sorting, exported values and report totals before and after formatting. Exercise a multi-branch report with conflicting branch zones.

### Tests first

- [ ] T055 [P] [US5] Extend `src/app/c/[slug]/accounting/__tests__/accounting-i18n.test.tsx` and `src/app/c/[slug]/accounting/audit/__tests__/page.audit-i18n.test.tsx` for posting dates, negative amounts, timezone-aware audit text and stable legacy responses. FR-004, FR-005, FR-006, FR-010, FR-014, SC-002, SC-003.
- [ ] T056 [P] [US5] Extend `src/components/reports/__tests__/report-i18n.test.tsx` and `src/app/c/[slug]/accounting/reports/__tests__/export-i18n.test.tsx` for percentage points, ratios, filters, sort order, report boundaries, exact totals and unchanged exports. Add a multi-branch report with tenant `UTC`, branches `Asia/Kuwait` and `America/New_York` and instant `2026-01-01T21:05:00Z`. Require January 1 at `21:05` in both rows under a 24-hour clock, unchanged after reversing branch order. Verify January 2 at `00:05` for a single Kuwait branch and for aggregate fallback when the tenant zone is invalid. Run in both languages. FR-003, FR-004, FR-005, FR-006, FR-010, FR-014, SC-002, SC-003.
- [ ] T057 [P] [US5] Extend `src/app/c/[slug]/hr/__tests__/staff-i18n.test.tsx` for KWD payslips, commissions, advances and payroll dates in both languages. FR-004, FR-005, FR-010, SC-002, SC-003.
- [ ] T058 [P] [US5] Add `src/app/c/[slug]/accounting/__tests__/formatting.tenant.pglite.test.ts` **(new)** covering two tenants, authorized branch scope, conflicting branch zones, valid and invalid tenant zones and the PM5 multi-branch report rule. Verify tenant-timezone selection independently of row order and pagination. Assert unchanged stored posting days, balances, payroll values, report boundaries and exclusion of foreign or unauthorized branch data. FR-006, FR-010, FR-014, FR-018, SC-003, SC-010.

### Implementation

- [ ] T059 [US5] Migrate `src/app/c/[slug]/accounting/general-ledger/page.tsx`, `src/app/c/[slug]/accounting/payment-requests/page.tsx` and `src/app/c/[slug]/accounting/audit/page.tsx`. Preserve posting dates, filters, payment behavior and legacy audit contracts. FR-004, FR-005, FR-006, FR-010, FR-014, FR-015, SC-002, SC-003.
- [ ] T060 [P] [US5] Migrate financial report families separately, beginning with `src/app/c/[slug]/accounting/reports/balance-sheet/page.tsx`, `src/app/c/[slug]/accounting/reports/profit-and-loss/page.tsx`, `src/app/c/[slug]/accounting/reports/trial-balance/page.tsx` and `src/app/c/[slug]/accounting/reports/general-ledger/page.tsx`. Resolve the tenant timezone once for every multi-branch report. Preserve the authorized single-branch and document precedence for ordinary output. Keep period selection, totals and export semantics unchanged. FR-003, FR-004, FR-005, FR-006, FR-010, FR-014, SC-002, SC-003.
- [ ] T061 [P] [US5] Migrate sales, purchasing, inventory and operational report families through `src/app/c/[slug]/accounting/reports/sales-summary/page.tsx`, `src/app/c/[slug]/accounting/reports/purchase-summary/page.tsx`, `src/app/c/[slug]/accounting/reports/stock-balance/page.tsx`, `src/app/c/[slug]/accounting/reports/stock-movement/page.tsx` and the remaining assigned report inventory. Apply PM5's tenant-timezone rule across all multi-branch rows, independently of branch order, pagination and visible row selection. FR-003, FR-004, FR-005, FR-006, FR-010, FR-014, SC-002, SC-003, SC-009.
- [ ] T062 [P] [US5] Migrate staff and payroll batches through `src/app/c/[slug]/hr/employees/page.tsx`, `src/app/c/[slug]/hr/payroll-runs/[id]/page.tsx`, `src/app/c/[slug]/hr/salary-slips/[id]/page.tsx`, `src/app/c/[slug]/my/commissions/page.tsx`, `src/app/c/[slug]/my/advances/page.tsx` and `src/app/c/[slug]/my/salary-slips/[id]/page.tsx`. FR-004, FR-005, FR-010, FR-015, SC-002, SC-003.
- [ ] T063 [US5] Run all T055–T058 suites and `e2e/tests/ui-workflows/06-accounting.spec.ts` using the explicit Playwright project. Verify dense ledger and payroll displays, aggregate tenant-timezone output, reversed branch order, single-branch controls, report-family coverage and legacy exports. Record actual results and responsive evidence. FR-006, FR-010, FR-014, FR-015, FR-018, SC-002, SC-003, SC-007, SC-009, SC-010.

**Checkpoint**: Accounting and staff displays preserve business values and exports. Every multi-branch report uses the tenant timezone consistently.

---

## Phase 8 — US6: Shared and remaining live screens (P2, 2.7g)

**Goal**: Users encounter consistent values in shared controls, charts, settings, appointments, personal screens and administrative screens.

**Independent test**: Render grouped pagination, fractional grid quantities, localized chart labels, appointment wall times, account messages and file timestamps. Compare machine values and legacy responses.

### Tests first

- [ ] T064 [P] [US6] Extend `src/components/ui/__tests__/pagination.test.tsx`, `src/components/ui/__tests__/editable-grid.cells.test.tsx` and `src/components/ui/__tests__/editable-grid.keyboard-and-callbacks.test.tsx` for grouped counts, quantity precision, exact currency, raw edits and preserved keyboard behavior. Include a representative repeated-row rendering assertion for formatter reuse. FR-001, FR-003, FR-004, FR-011, FR-014, FR-015, SC-001, SC-002, SC-007.
- [ ] T065 [P] [US6] Extend `src/components/workspace/blocks/__tests__/NumberCardBlock.test.tsx` and `src/components/workspace/charts/__tests__/BarChart.test.tsx` for localized abbreviations, tooltips, labels and unchanged raw point ordering. Verify that repeated labels with matching options reuse the initialized formatting resources. FR-001, FR-003, FR-004, FR-011, FR-014, SC-001, SC-002.
- [ ] T066 [P] [US6] Add `src/lib/workspace/__tests__/formatting.pglite.test.ts` **(new)** covering two tenants, different zones, localized weekday and month labels, immutable chart values and compatible responses. Compare actual settings-query counts for equivalent 1-row and 100-row datasets and require no increase. FR-001, FR-006, FR-011, FR-014, FR-018, SC-001, SC-003, SC-010.
- [ ] T067 [P] [US6] Add `src/components/chat/__tests__/formatting.test.tsx` **(new)** and `src/app/c/[slug]/appointments/__tests__/formatting.test.tsx` **(new)** for account/chat relative times, appointment civil dates, stored wall times and display-zone boundaries. FR-005, FR-006, FR-007, FR-011, SC-003, SC-004.
- [ ] T068 [P] [US6] Add `src/components/files/__tests__/FileDetailPanel.formatting.test.tsx` **(new)** and extend `src/app/c/[slug]/settings/notifications/logs/__tests__/page.company-only.test.tsx` for file timestamps, quantities, notification logs and preserved scope restrictions. FR-003, FR-005, FR-006, FR-011, FR-014, SC-002, SC-003.

### Implementation

- [ ] T069 [US6] Migrate `src/components/ui/pagination.tsx` and `src/components/ui/editable-grid.tsx`. Separate displayed counts, quantities, money and percentages from numeric indexes, canonical edits and calculation inputs. Reuse the formatting context across rows. FR-001, FR-003, FR-004, FR-011, FR-014, FR-015, SC-001, SC-002, SC-007.
- [ ] T070 [P] [US6] Migrate workspace presentation in `src/components/workspace/blocks/NumberCardBlock.tsx`, `src/components/workspace/blocks/ChartBlock.tsx`, `src/components/workspace/charts/BarChart.tsx`, `src/components/workspace/charts/LineChart.tsx`, `src/components/workspace/charts/PieChart.tsx` and `src/components/workspace/charts/DoughnutChart.tsx`. Reuse formatters for labels and tooltips. FR-001, FR-003, FR-004, FR-011, FR-015, SC-001, SC-002, SC-007.
- [ ] T071 [P] [US6] Localize first-party chart label construction in `src/lib/workspace/metrics.ts` and `src/app/api/workspace/chart-data/route.ts`. Preserve raw data, ordering, authorized scope and legacy responses. Include the formatting context in applicable cache identity and resolve settings outside point loops. FR-001, FR-005, FR-006, FR-011, FR-014, FR-018, SC-001, SC-003, SC-010.
- [ ] T072 [P] [US6] Migrate settings and file displays through `src/app/c/[slug]/settings/page.tsx`, `src/app/c/[slug]/settings/activities/page.tsx`, `src/app/c/[slug]/settings/notifications/logs/page.tsx`, `src/app/c/[slug]/files/page.tsx` and `src/components/files/FileDetailPanel.tsx`. Preserve filenames and historical payloads. FR-003, FR-005, FR-006, FR-011, FR-014, FR-015, SC-002, SC-003, SC-007.
- [ ] T073 [P] [US6] Migrate only the in-scope dealership presentation in `src/app/c/[slug]/dealership/imports/page.tsx`, `src/app/c/[slug]/dealership/imports/[id]/page.tsx`, `src/app/c/[slug]/dealership/inventory/page.tsx` and `src/app/c/[slug]/dealership/reports/page.tsx`. Apply PM5 to applicable multi-branch reports. Identify and leave untouched every pre-existing non-GCC dealership import currency caller, formatter, calculation, scale and serialization path under PM3. Keep excluded expressions unchanged even in files containing other in-scope presentation work. Reconcile the diff with T025 and record the exclusion and backlog ticket reference. FR-004, FR-005, FR-006, FR-011, FR-014, FR-017, SC-002, SC-003, SC-009.
- [ ] T074 [P] [US6] Migrate `src/app/account/messages/page.tsx`, `src/app/account/messages/[conversationId]/page.tsx`, `src/components/chat/ConversationList.tsx`, `src/components/chat/MessageList.tsx` and `src/app/sys-control/(protected)/messages/MessagesClient.tsx`. Share one reference per list and preserve language fallback outside tenant context. FR-005, FR-006, FR-007, FR-011, FR-015, SC-003, SC-004.
- [ ] T075 [P] [US6] Migrate `src/app/c/[slug]/appointments/page.tsx` and `src/app/c/[slug]/appointments/[id]/page.tsx`. Preserve operational timezone calculations in `src/app/api/appointments/route.ts`. FR-005, FR-006, FR-011, FR-014, SC-003.
- [ ] T076 [US6] Trace `src/app/(dashboard)/layout.tsx` and remaining inventory-listed consumers against the T003 execution register. Migrate confirmed live display paths in scoped batches and document redirect-only exclusions. Run every T064–T068 suite and verify workspace settings-read counts, formatter reuse and legacy responses. FR-001, FR-011, FR-014, FR-017, FR-018, SC-001, SC-002, SC-003, SC-004, SC-007, SC-009, SC-010.

**Checkpoint**: Shared and remaining live screens use the approved formatter contracts without disturbing machine-facing behavior. Representative repeated-row and chart workloads satisfy the measured performance requirements. PM3-excluded currency paths remain untouched.

---

## Phase 9 — US7: Shared print documents (P2, 2.7h)

**Goal**: A customer receives a document whose language, dates and amounts match the context captured when printing began.

**Independent test**: Open a preview, switch language and settings, print the existing preview, then reopen. Verify original and refreshed contexts separately through preview, direct print, iframe and popup.

### Tests first

- [ ] T077 [P] [US7] Extend `src/components/print/__tests__/templates.test.tsx` for all seven templates, exact purchase balance, Gregorian dates, receipt grouping, maximum amounts and both languages. For purchase balances, exercise non-zero third-decimal inputs separately for KWD, BHD, OMR, SAR, AED and QAR. Assert the authoritative balance or applicable K1 calculation result before formatting and the display policy independently using the PM2 matrix. Verify that no rounded display value becomes a computational input. FR-004, FR-005, FR-012, FR-014, SC-002, SC-003, SC-005.
- [ ] T078 [P] [US7] Extend `src/components/print/__tests__/PrintPreview.test.tsx` for captured locale, title, date pattern, clock, effective zone, reference time, language switching and reopening. FR-002, FR-005, FR-006, FR-012, SC-001, SC-005.
- [ ] T079 [P] [US7] Extend the existing `src/lib/print/__tests__/print-executor.test.ts` and `src/hooks/__tests__/usePrint.test.tsx`. Preserve existing assertions and add direct printing, iframe and popup parity, context capture before asynchronous work and unchanged identifier coverage. FR-012, FR-014, SC-005.
- [ ] T080 [P] [US7] Add `src/components/print/__tests__/receipt-widths.test.tsx` **(new)** covering 58 mm, 80 mm and A4 with grouped sale-column maximum, synthetic `numeric(16,3)` presentation maximum, negative refunds, trailing zeros and mixed-direction codes. FR-004, FR-012, FR-015, SC-005, SC-007.

### Implementation

- [ ] T081 [US7] Extend the print snapshot in `src/components/print/PrintPreview.tsx`, `src/hooks/usePrint.ts` and `src/components/print/templates/document-labels.ts` using `plan.md` — Channel contracts. Preserve existing public props, exports, locale, title and captured formatting settings. FR-002, FR-005, FR-006, FR-012, FR-015, SC-005.
- [ ] T082 [US7] Ensure `src/lib/print/print-executor.ts` consumes already composed document content and the captured locale consistently across iframe and popup paths. Preserve escaping and print execution behavior. FR-012, FR-014, SC-005.
- [ ] T083 [P] [US7] Migrate `src/components/print/templates/ReceiptTemplate.tsx` to the shared formatting context for thermal and full-page variants. Preserve grouping, exact comparisons, signed values and all KWD fractional digits. FR-004, FR-005, FR-012, SC-002, SC-005.
- [ ] T084 [P] [US7] Migrate `src/components/print/templates/PurchaseInvoiceTemplate.tsx` and `src/components/print/templates/PurchaseOrderTemplate.tsx`. Replace floating-point balance subtraction with the authoritative exact balance or an existing arithmetic path proven by T020 and T077 to preserve the applicable K1 result with unchanged operands and business rules. Verify `subMoney` suitability before use because it applies currency-specific precision. Apply display formatting only after obtaining the established financial balance. Record and correct any introduced regression without changing financial policy. FR-003, FR-004, FR-005, FR-012, FR-014, SC-002, SC-005.
- [ ] T085 [P] [US7] Migrate `src/components/print/templates/EstimateTemplate.tsx`, `src/components/print/templates/SalesOrderTemplate.tsx`, `src/components/print/templates/StockTransferTemplate.tsx` and `src/components/print/templates/WorkOrderTemplate.tsx`. Preserve document numbers, source values and semantic markup. FR-003, FR-004, FR-005, FR-012, FR-014, SC-002, SC-005.
- [ ] T086 [US7] Integrate the completed snapshot contract through `src/app/c/[slug]/work-orders/[id]/page.tsx` and `src/app/c/[slug]/insurance-estimates/[id]/page.tsx` after T041 releases those files. Run every T077–T080 suite, including the existing `usePrint` suite. Validate preview-switch-print, reopening and direct print on every required paper size. FR-012, FR-015, SC-005, SC-007.

**Checkpoint**: All seven templates and print execution paths retain the captured context and display complete exact values.

---

## Phase 10 — US8: SMS and email (P2, 2.7i)

**Goal**: Recipients receive correctly formatted product-authored values in their applicable language without changing tenant-authored content or historical messages.

**Independent test**: Render a simulated mixed-language recipient batch under an opposite-language operator without request cookies. Compare preview variables, outgoing content, exact balances, appointment times, tokens and original machine data. Exercise all three tenant-data entry points directly.

### Tests first

- [x] T087 [P] [US8] Extend `src/lib/notifications/templates/__tests__/preview-parity.test.ts` for typed sample values, civil appointment dates, wall times, exact sale balances, Gregorian current year, both clocks and both locales. Exercise non-zero third-decimal inputs for KWD, BHD, OMR, SAR, AED and QAR. Compare authoritative balances or K1 calculation results before rendering independently from currency-specific display expectations under PM2. FR-004, FR-005, FR-006, FR-013, FR-014, SC-002, SC-003, SC-006.
- [x] T088 [P] [US8] Extend `src/lib/notifications/__tests__/recipient-locale.test.ts` for verified recipient precedence, opposite operator language, validated self-service fallback, manual addresses and cookie-free background rendering. FR-002, FR-013, FR-014, SC-006.
- [x] T089 [P] [US8] Establish separate real two-tenant PGlite regression suites for all three affected entry points before T091, T092 and T094. Extend `src/lib/notifications/templates/__tests__/renderer.tenant.pglite.test.ts`. Add `src/lib/notifications/__tests__/auto-trigger.tenant.pglite.test.ts` **(new)** and `src/app/api/send-notification/__tests__/route.tenant.pglite.test.ts` **(new)**. Apply the entry-point-specific assertions below. FR-004, FR-006, FR-013, FR-014, FR-018, SC-002, SC-003, SC-006, SC-010.

  - **Renderer** — Invoke `renderTemplate` with authorized and foreign customer, vehicle, sale, appointment and applicable document references. Verify different tenant settings, authorized branch scope, exact sale balances, correct appointment values and absence of foreign data.
  - **Automatic trigger** — Invoke `triggerNotification` using two tenants with distinguishable templates, saved recipient settings, contacts and logs. Verify authorized output, foreign record exclusion, tenant-local template selection, recipient resolution, deduplication and log writes. Preserve the authorized system-job scope.
  - **Manual send route** — Invoke the actual `POST` handler with authorized company context, foreign template and recipient references, a restricted user and distinct tenant settings. Verify the company-screen restriction, recipient isolation, applicable failure responses, unchanged batch semantics and absence of cross-tenant writes or delivery.
  - **All suites** — Use actual PGlite queries and persistence. Exercise approved tenant wrappers and explicit scope checks. Isolate authentication fixtures where necessary and mock external SMS/email transport. Do not substitute canned database behavior. Assert that no foreign tenant's content, settings, contact details or logs cross the boundary.

- [x] T090 [P] [US8] Extend `src/lib/notifications/__tests__/delivery.test.ts`, `src/lib/notifications/templates/__tests__/substitute.test.ts`, `src/lib/notifications/templates/__tests__/email-sanitize.test.ts` and `src/app/api/__tests__/send-notification-batch.test.ts` for simulated multi-recipient delivery, unchanged OTPs, caller text, token names, escaped HTML, historical content and partial batch behavior. Preserve `src/lib/notifications/__tests__/auto-trigger-recipient-country.test.ts` coverage. Mock external transport. FR-013, FR-014, SC-006.

### Implementation

- [x] T091 [US8] After the T089 entry-point regressions are established, refactor affected tenant reads in `src/lib/notifications/templates/renderer.ts` and `src/lib/notifications/auto-trigger.ts` behind approved tenant wrappers with explicit tenant predicates and applicable scope validation. Preserve authorized system-job scope, tenant-local template selection and deduplication. FR-006, FR-013, FR-018, SC-006, SC-010.
- [x] T092 [US8] Update `src/lib/notifications/templates/renderer.ts` to use explicit recipient context and one composition reference. Format current date, time and year in the effective zone, preserve civil appointment dates and wall times, and replace float-based monetary presentation and balance subtraction with authoritative exact balances or existing helpers proven by T020 and T087 to preserve the applicable K1 calculation result. Verify `subMoney` suitability before use. Preserve existing financial rounding, keep presentation formatting separate and record and correct any introduced regression. FR-002, FR-004, FR-005, FR-006, FR-013, FR-014, SC-002, SC-003, SC-006.
- [x] T093 [P] [US8] Update `src/lib/notifications/templates/preview.ts` using typed sample fixtures and the same presentation functions as delivery. Remove literal English sample dates and preserve explicit preview language. FR-002, FR-004, FR-005, FR-013, SC-006.
- [x] T094 [US8] After T091 releases the shared automatic-trigger file, integrate per-recipient context through `src/lib/notifications/auto-trigger.ts`, `src/app/api/send-notification/route.ts` and `src/lib/notifications/recipient-locale.ts`. Validate caller-supplied IDs against the current tenant and applicable user scope. Preserve company-screen restrictions, authorized job behavior, cookie-independent rendering, manual-address fallback and tenant-local writes. FR-002, FR-006, FR-013, FR-014, FR-018, SC-006, SC-010.
- [x] T095 [P] [US8] Trace product-authored delivery values in `src/lib/i18n/delivery-messages.ts`, `src/lib/email/system-email.ts`, `src/app/api/register/send-otp/route.ts` and `src/app/api/auth/forgot-password/route.ts`. Migrate applicable display values while preserving OTPs, URLs, provider payloads and existing recipient rules. FR-002, FR-013, FR-014, SC-006, SC-009.
- [x] T096 [US8] Verify editor and delivery parity through `src/app/c/[slug]/settings/notifications/templates/page.tsx` and every T087–T090 suite. Run the explicit notification isolation checkpoint command in `plan.md` and record independent passing results for `renderer.tenant.pglite.test.ts`, `auto-trigger.tenant.pglite.test.ts` and `route.tenant.pglite.test.ts`. Confirm authorized output, refused foreign references, tenant-local logs, preserved batch behavior and zero external SMS or email deliveries. FR-013, FR-014, FR-015, FR-018, SC-006, SC-007, SC-010.

**Checkpoint**: Preview and delivery share exact recipient-specific formatting. Renderer, automatic trigger and manual route each have direct passing two-tenant persistence evidence.

---

## Phase 11 — Integration and delivery (2.7j)

**Purpose**: Complete final cross-story verification. Apply the relevant checks to earlier implementation PRs as well.

- [x] T097 [P] Extend `src/i18n/__tests__/messages.test.ts` and `src/i18n/__tests__/plural-messages.test.ts` for recursive domain-key parity, compatible ICU arguments, raw plural counts and formatted display values. FR-003, FR-016, SC-008.
- [ ] T098 [P] Reconcile the final executable inventory under `src/` against the T003 evidence register and the baseline in `plan.md`. Record every remaining location as formatter internal, machine contract, test fixture, unreachable route, documented PM3 exclusion or outstanding visible display. Include indirect helpers, inline HTML and live legacy imports. Verify PM3-excluded non-GCC dealership currency paths remain untouched and link the backlog ticket from T025. FR-014, FR-017, SC-009.
- [ ] T099 Resolve all outstanding in-scope visible display findings from T098 through the owning story and recorded files. Require failing regressions before fixes and repeat inventory reconciliation until no unexplained user-visible formatting remains. Preserve the explicit PM3 exclusions. FR-001, FR-017, SC-009.
- [x] T100 Update affected domain files in matching pairs, including `messages/ar/ui.json` and `messages/en/ui.json`, `messages/ar/workspace.json` and `messages/en/workspace.json`, `messages/ar/print.json` and `messages/en/print.json`, and `messages/ar/communications.json` and `messages/en/communications.json` where required. Run T097 suites. Verify zero diff in `messages/ar/common.json`, `messages/en/common.json`, `messages/ar/nav.json` and `messages/en/nav.json`. FR-016, SC-008.
- [ ] T101 [P] Add `e2e/tests/ui-workflows/09-formatting-responsive.spec.ts` **(new)** using `playwright.config.ts` and isolated fixtures. Exercise every changed screen at 390, 820, 1024 and 1440 CSS px in Arabic RTL and English LTR. Assert page width, internal table scrolling, retained columns, smaller phone table text, final-column reachability and 44 × 44 CSS px targets below 1280 px. Fail clearly when required fixture state is unavailable. FR-015, SC-007.
- [x] T102 [P] Add `e2e/tests/ui-workflows/10-formatting-channels.spec.ts` **(new)** for the same canonical document across screen, inline receipt, shared preview and simulated notification. Verify complete signed grouped amounts at 58 mm, 80 mm and A4, snapshot reuse after language switching, reopening and the original machine values. Execute mixed-recipient scenarios without external delivery. FR-004, FR-008, FR-012, FR-013, FR-014, SC-005, SC-006.
- [ ] T103 Execute the explicit Playwright commands below against the isolated local fixture environment. Inspect every changed screen recorded in T003 and T098. Capture all eight bilingual viewport combinations, long mixed-direction rows, keyboard interaction, accessible names, focus return and final-column reachability. Record exact implementation identity, executed scenarios, passed/failed/skipped counts, report locations, screenshot evidence and paper-width results. Required scenarios must execute and pass. FR-012, FR-013, FR-015, SC-005, SC-006, SC-007.

```sh
npx playwright test --project=ui-workflows e2e/tests/ui-workflows/09-formatting-responsive.spec.ts e2e/tests/ui-workflows/10-formatting-channels.spec.ts
npx playwright test --project=ui-workflows e2e/tests/ui-workflows/03-purchasing.spec.ts e2e/tests/ui-workflows/04-pos-sales.spec.ts e2e/tests/ui-workflows/05-work-orders.spec.ts e2e/tests/ui-workflows/06-accounting.spec.ts e2e/tests/ui-workflows/07-inventory.spec.ts
```

- [ ] T104 Verify ui-sdk compliance for every component touched by the station's UI tasks against T005 and `plan.md` — ui-sdk component inventory. Reconcile the actual changed components in every file, including route components, wrappers, display-only components, providers, charts, reports, tables, print components and all affected constituent controls. Begin with `src/components/ui/document-comments.tsx`, `src/components/ui/timeline.tsx`, `src/components/ui/pagination.tsx`, `src/components/ui/editable-grid.tsx` and `src/app/c/[slug]/pos/daily-summary/page.tsx`, then cover every remaining touched component. Require an individual row containing component, exact file, SDK equivalent or `none, reason`, and public contract kept. Complete suitable migrations within each owning batch. Verify existing SDK-backed components, documented absence reasons, exports, props, refs, callbacks, keyboard behavior, accessible names and focus return. Run affected component tests and repeat browser checks after changes. Missing rows, unexplained omissions and broken contracts fail this task. FR-015, FR-017, SC-007, SC-009.
- [ ] T105 Audit every changed tenant-data path beginning with `src/app/c/[slug]/layout.tsx`, sales, `src/app/api/pos-daily-summary/route.ts`, transfers, accounting, `src/lib/notifications/templates/renderer.ts`, `src/lib/notifications/auto-trigger.ts`, `src/app/api/send-notification/route.ts` and `src/app/api/workspace/chart-data/route.ts`. Confirm approved wrappers, explicit tenant predicates, authorized foreign IDs and corresponding two-tenant `*.pglite.test.ts` coverage. Verify the selected-branch read against T039 and T116, including refusal responses and absence of unauthorized timezone metadata. Require independent entry-point evidence from T089 and T096. Rerun the actual settings-query assertions from T012 and T066. FR-001, FR-006, FR-008, FR-013, FR-018, SC-001, SC-003, SC-006, SC-010.
- [x] T106 Verify that the 26 relation definitions changed in `src/lib/db/schema.ts` use composite `(tenantId, id)` references and that all 11 target tables already have `tenantId NOT NULL`. These changes affect Drizzle relations only, so no migration is needed. `drizzle/` and `drizzle/meta/_journal.json` have zero branch diff. If an unavoidable persisted dependency is discovered, stop affected schema work and apply the Migration contingency in `plan.md` before proceeding. FR-017, FR-018, SC-010.
- [x] T107 Run `npx tsc --noEmit --incremental false -p .` against `tsconfig.json` for every implementation PR and fix round. Resolve all type errors before review. FR-018, SC-010.
- [x] T108 Run `npx eslint .` against `eslint.config.mjs` for every implementation PR and fix round. Require zero errors. FR-018, SC-010.
- [x] T109 Run `npm run validate:migrations` through `package.json` and `scripts/validate-migration-numbers.js` for every implementation PR and fix round. Require successful validation even when no migration is added. FR-018, SC-010.
- [ ] T110 Run `npx jest --ci` using `jest.config.js` for every implementation PR and fix round. Require all suites to pass. Investigate load-sensitive failures, rerun affected suites independently and record both outcomes without weakening tests. Confirm the performance, independent K1 storage and calculation characterizations, separate display-policy, daily-summary timezone and clock, branch timezone PGlite, aggregate-timezone and all three notification PGlite suites are included in final integration. Playwright evidence remains separate. FR-001, FR-004, FR-006, FR-008, FR-013, FR-018, SC-001, SC-002, SC-003, SC-006, SC-010.
- [ ] T111 Verify the complete implementation against `spec.md`, `plan.md` — Quickstart and validation, and `tasks.md`. Record FR/SC coverage, responsive evidence, the complete touched-component ui-sdk inventory, inventory dispositions, separate notification isolation results, aggregate-timezone and daily-summary results, authorized branch read and refresh evidence, independent six-currency K1 storage and calculation results, separate display-policy results, genuine regression dispositions, the PM3 exclusion and backlog ticket, low-level compatibility output, 1-row and 100-row query and formatter counts, Playwright execution and mandatory gate results for the exact delivery candidate. Record any payments ticket only in the event of owner rejection of K1. Reconcile the candidate identity with the final commit under T113. FR-017, FR-018, SC-001, SC-002, SC-003, SC-004, SC-005, SC-006, SC-007, SC-008, SC-009, SC-010.
- [ ] T112 Before every applicable local review round, have the lead capture the full base SHA and SHA-256 fingerprint of the complete binary diff or the exact candidate tree hash using `plan.md` — Reviewed content identity. Reconcile intended staged, unstaged and new files. Ensure the candidate contains all scoped implementation, test and documentation changes. After T107–T110 and applicable focused and Playwright checks pass, execute the read-only Codex sol review stage of every applicable heavy local review round through `codex-delegate` using `gpt-6.2-sol`. Inspect the identified candidate against `.specify/memory/constitution.md` and `plan.md` — Complexity Tracking. Check all seven principles individually: I. Tenant Isolation, II. Money Correctness, III. Test-Backed Delivery, IV. Migration Discipline, V. Arabic-First, Responsive UI, VI. Production and Secret Safety and VII. Spec-Driven Delivery. Check every documented deviation, its authority, reason and scope, including the interim PM4 deviation K3 ratified in constitution 1.1.0, and identify undocumented deviations. Record an individual result and evidence for every principle and deviation, plus the round number, model, route, full base SHA, fingerprint or tree hash, candidate completeness, findings, disposition and overall result in the review evidence log. Proceed to T117 even if this stage reports no findings. Report unavailable Codex review capacity to the PM. FR-018, SC-011.
- [ ] T117 Execute the independent read-only Gemini carbon 4 debate stage after T112 in every applicable heavy local review round using `gemini-4-carbon-high` through the agy debate route. Verify the actual reviewer is outside the MiniMax implementation family. Confirm that the base SHA and candidate diff fingerprint or tree hash still match T112 before debating. If the content has changed, invalidate the incomplete round and repeat review on the corrected candidate. Independently check all seven principles: I. Tenant Isolation, II. Money Correctness, III. Test-Backed Delivery, IV. Migration Discipline, V. Arabic-First, Responsive UI, VI. Production and Secret Safety and VII. Spec-Driven Delivery. Independently examine every documented deviation in `plan.md` — Complexity Tracking, including its authority, reason and scope. Record the interim Principle VII deviation K3 ratified in constitution 1.1.0 and a separate result and evidence for every other principle and deviation, the round number, model, route, base SHA, reviewed identity, findings, debate disposition and overall result. Assign accepted implementation fixes to MiniMax M3.1 Flash under PM4. Rerun T107–T110 and affected focused and Playwright checks after every fix round, then repeat T112 and T117 with new evidence and a freshly recorded candidate identity. Respect the three-round heavy limit and any stricter applicable UI limit. A fourth heavy round requires owner approval. FR-018, SC-011.
- [ ] T113 After T112 and T117 are complete for the applicable candidate, have the lead inspect the final diff and confirm no secrets, `.env*` or `graphify-out/`. Verify the intended commit contents still match the last reviewed candidate. Commit the scoped station artifacts and code. Record the final commit SHA, its parent SHA and its tree hash or complete binary-diff SHA-256 fingerprint using the method recorded before review. Require the parent to match the reviewed base and the committed content to match the reviewed fingerprint or tree hash. A changed base or content mismatch requires renewed review and applicable checks before delivery. Preserve the comparison evidence. Push only to `pospay` and open the PR under `docs/pospay/PIPELINE.md` after the match is established. Include actual gate, browser, performance and review results, separate constitutional review and debate evidence, candidate-to-commit verification and any independently required `Data change` disclosure. Implementers never commit or push. FR-017, FR-018, SC-010, SC-011.
- [ ] T114 Have the PM request `@codex review` for heavy PRs, verify CI, local review, debate, bot findings and dispositions on the exact head, and merge only after applicable checks are green. Verify the evidence log contains all seven constitutional principles, documented-deviation results and the recorded base SHA and fingerprint or tree hash for every local review and debate round. Require a matching final commit verification. Record the constitutional assessment and disposition of any additional review findings against the reviewed head. If a fix or head change invalidates the reviewed identity, repeat the applicable gates and review process. Preserve independent migration and deployment authority. FR-018, SC-011.
- [ ] T115 Have ops record read-only post-merge checks of the container, migrations, logs, `/api/health` and `/login`, using `src/app/api/health/route.ts` and `src/app/(auth)/login/page.tsx` as application references. No production mutation is authorized by this task. FR-018, SC-011.

**Checkpoint**: Every user story has execution evidence. Inventory, financial compatibility, tenant isolation, performance, responsive behavior, browser scenarios and delivery requirements are verified at the exact head. Every review and debate round has recorded results for all seven constitutional principles and documented deviations. The final commit matches the reviewed base and content identity.

---

## Dependencies and execution order

### Phase dependencies

- **Setup, Phase 1** — T001–T008 consume the completed planning artifacts. Establish the implementation baseline and perform the required pre-implementation checks.
- **Foundation, Phase 2** — Depends on Phase 1. Blocks user-story implementation.
- **US1 and US2, Phases 3–4** — Independent after the foundation checkpoint, subject to separate file ownership.
- **US3–US7, Phases 5–9** — Require the completed US1 monetary contract and T031 temporal compatibility contract.
- **US8, Phase 10** — Requires the completed US1 monetary contract and Phase 2 temporal contracts. It does not depend on completion of unrelated screen migrations.
- **Integration, Phase 11** — Final cross-story integration depends on all eight stories. Applicable isolation, responsive, performance, gate, review and delivery tasks repeat for every earlier implementation PR. Each heavy local round executes T112 followed by T117 against the same recorded candidate.

### User-story dependencies

| Story | Required predecessors | Additional integration dependency |
|---|---|---|
| US1 | Phase 2 | None |
| US2 | Phase 2 | None |
| US3 | US1 and T031 | Owns inline POS receipt and service-page presentation. T038 and T039 establish daily-summary component and authorized-read regressions before T116, which completes before T045. |
| US4 | US1 and T031 | Shared inventory print contracts verified in US7 |
| US5 | US1 and T031 | Coordinate shared reporting and control ownership with US6 |
| US6 | US1 and T031 | Relative-time consumers use the shared US2 contract |
| US7 | US1 and T031 | T086 follows T041's release of shared service pages |
| US8 | US1 and Phase 2 temporal contracts | Final same-document parity requires US3 and US7 |
| Final integration | US1–US8 | T102 requires completed US3, US7 and US8 channel paths. T117 follows T112 before T113. T113 verifies the committed identity against the reviewed candidate. |

### Dependency graph

```mermaid
flowchart TD
    Setup["Phase 1 — Execution baseline"]
    Foundation["Phase 2 — Foundation"]
    US1["US1 — Exact currency"]
    US2["US2 — Dates and activity"]
    T031["T031 — Temporal compatibility"]
    Shared["Shared monetary and temporal contracts"]
    US3["US3 — Sales and POS"]
    US4["US4 — Inventory"]
    US5["US5 — Accounting and reports"]
    US6["US6 — Shared screens"]
    US7["US7 — Shared print"]
    US8["US8 — Notifications"]
    T038["T038 — Daily-summary regression"]
    T039["T039 — Authorized timezone read regression"]
    T116["T116 — Daily-summary implementation"]
    T045["T045 — POS workflow verification"]
    T041["T041 — Service-page ownership released"]
    T086["T086 — Print entry-point integration"]
    Channels["T102 — Cross-channel verification"]
    Integration["Phase 11 — Final integration and delivery"]
    T112["T112 — Candidate identity and Codex sol review"]
    T117["T117 — Independent carbon debate"]
    T113["T113 — Lead commit, identity verification and PR"]

    Setup --> Foundation
    Foundation --> US1
    Foundation --> T031
    T031 --> US2

    US1 --> Shared
    T031 --> Shared

    Shared --> US3
    Shared --> US4
    Shared --> US5
    Shared --> US6
    Shared --> US7

    Foundation --> US8
    US1 --> US8

    US3 --> T038
    US3 --> T039
    T038 --> T116
    T039 --> T116
    T116 --> T045

    US3 --> T041
    T041 --> T086
    US7 --> T086

    US3 --> Channels
    T086 --> Channels
    US8 --> Channels

    US1 --> Integration
    US2 --> Integration
    US3 --> Integration
    T045 --> Integration
    US4 --> Integration
    US5 --> Integration
    US6 --> Integration
    T086 --> Integration
    US8 --> Integration
    Channels --> Integration

    Integration --> T112
    T112 --> T117
    T117 --> T113
    T113 -. "Identity mismatch requires renewed review" .-> T112
```

The shared contract milestone requires both US1 and T031. US1 and US2 can progress independently after Phase 2. US8 can start after its own prerequisites. Final integration joins every story.

T038 and T039 establish daily-summary regression coverage before T116. T116 completes before T045. Applicable heavy-review rounds run T112 and T117 in sequence after the required gates, including repeated rounds after fixes.

### Within each user story

1. Assign an independent test author.
2. Write the applicable failing regressions and contract characterization tests.
3. Confirm that failures demonstrate the intended missing or incorrect behavior.
4. Complete applicable context and data-access changes before presentation integration.
5. Implement shared behavior before migrating its consumers.
6. Preserve machine contracts, operational semantics and tenant scope.
7. Inventory every touched UI component through T005 and complete required ui-sdk work alongside affected screens. Record suitable equivalents or specific absence reasons and verify public contracts through T104.
8. Run every focused suite assigned to the story.
9. Run applicable responsive, performance and Playwright checks.
10. Complete all four mandatory gates before review.
11. Record the full base SHA and complete candidate binary-diff SHA-256 fingerprint or tree hash before each round.
12. Execute T112 and T117 for each applicable heavy round against the same candidate. Record all seven constitutional principles, documented deviations, findings, disposition and repeated checks after fixes independently for each stage.
13. The lead commits logical groups and verifies the final commit against the reviewed base and content identity. Repeat review on mismatch. Implementers never commit.

### Shared-file sequencing

| Shared resource | Ownership rule |
|---|---|
| `src/i18n/formatting.ts` | T013 before T023. Coordinate subsequent changes through the shared formatter owner. |
| `src/i18n/__tests__/formatting-performance.test.ts` | Foundation establishes the measurement contract. US1 extends money coverage after the foundation checkpoint. |
| `src/app/c/[slug]/pos/page.tsx` | T044 exclusively owns register and inline receipt integration. |
| `src/app/c/[slug]/pos/daily-summary/page.tsx` | T038 establishes the regression before T116 implements the presentation changes. T045 verifies the completed workflow. |
| `src/app/api/pos-daily-summary/route.ts` | T039 establishes the authorized timezone read regression. T116 owns the scoped loader and compatible response metadata. T045 and T105 verify the implementation. |
| Work-order and insurance-estimate detail pages | T041 completes its changes before T086 begins. |
| `src/lib/notifications/templates/renderer.ts` | T091 completes tenant-read changes before T092 updates presentation. |
| `src/lib/notifications/auto-trigger.ts` | T091 completes tenant-read changes before T094 integrates recipient context. |
| Translation files | A single owner coordinates each domain pair. T100 verifies the integrated result. |
| Shared reporting and chart helpers | Coordinate US5 and US6 assignments before edits. |
| Browser fixture state | Use isolated state and serialize workflows that share mutable fixture data. |
| ui-sdk component inventory | T005 establishes and expands the component rows before each UI batch. Each owning task maintains its rows. T104 reconciles the delivery diff. |
| Pre-existing non-GCC dealership currency paths | T025 records the PM3 exclusion and backlog ticket. T073 and T098 verify that the excluded paths remain untouched. |

## Parallel opportunities

- T003–T005 can proceed together after the baseline and execution brief are established.
- T009–T012 can proceed together as independent test work using separate files.
- T015 and T016 can proceed together after T013 and applicable settings integration.
- US1 and US2 can proceed independently after T017.
- T018–T021 can proceed together after foundation completion.
- T027–T030 can proceed together after foundation completion.
- Inventory, accounting, shared screens and shared print can proceed in separate batches once the shared monetary and temporal prerequisites are met.
- US8 can proceed once US1 and the foundation temporal contracts are ready.
- T087–T090 can proceed together with separate test-file ownership.
- The three PGlite suites in T089 can be authored separately.
- T097 and T098 can proceed together.
- T101 and T102 can proceed together after their respective fixture and integration dependencies are ready.
- Parallel work always retains separate file ownership and the same review, isolation and delivery requirements.

## Parallel example — US1

```text
T018  src/lib/money/__tests__/format.test.ts
T019  src/hooks/__tests__/useCurrency.test.tsx
      src/lib/utils/__tests__/money-values.test.ts
T020  src/lib/money/__tests__/calculation-precision.test.ts
      src/lib/money/__tests__/storage-precision.pglite.test.ts
T021  src/i18n/__tests__/money-formatting.test.ts
```

## Parallel example — US2

```text
T027  src/lib/utils/__tests__/date-format.test.ts
T028  src/hooks/__tests__/useDateFormat.test.tsx
T029  src/components/ui/__tests__/document-comments.test.tsx
      src/components/ui/__tests__/timeline.test.tsx
T030  src/components/account/__tests__/relative-time.test.tsx
      src/components/notifications/__tests__/NotificationLogTable.test.tsx
```

## Parallel example — US3

```text
T036  src/app/c/[slug]/sales/__tests__/sales-list-scoped-money.test.tsx
T037  src/app/c/[slug]/pos/__tests__/receipt-i18n.test.tsx
T038  src/components/pos/__tests__/ShiftCloseModal.test.tsx
      src/app/c/[slug]/pos/daily-summary/__tests__/formatting.test.tsx
T039  src/app/c/[slug]/sales/__tests__/formatting.tenant.pglite.test.ts
      src/app/api/pos-daily-summary/__tests__/route.timezone.pglite.test.ts
```

## Parallel example — US4

```text
T046  src/app/c/[slug]/stock-transfers/__tests__/formatting.test.tsx
T047  src/app/c/[slug]/purchases/__tests__/formatting.test.tsx
T048  src/lib/labels/__tests__/label-formatting.test.ts
T049  src/app/c/[slug]/stock-transfers/__tests__/formatting.tenant.pglite.test.ts
```

## Parallel example — US5

```text
T055  src/app/c/[slug]/accounting/__tests__/accounting-i18n.test.tsx
T056  src/components/reports/__tests__/report-i18n.test.tsx
      src/app/c/[slug]/accounting/reports/__tests__/export-i18n.test.tsx
T057  src/app/c/[slug]/hr/__tests__/staff-i18n.test.tsx
T058  src/app/c/[slug]/accounting/__tests__/formatting.tenant.pglite.test.ts
```

## Parallel example — US6

```text
T064  src/components/ui/__tests__/pagination.test.tsx
T065  src/components/workspace/charts/__tests__/BarChart.test.tsx
T066  src/lib/workspace/__tests__/formatting.pglite.test.ts
T067  src/components/chat/__tests__/formatting.test.tsx
T068  src/components/files/__tests__/FileDetailPanel.formatting.test.tsx
```

## Parallel example — US7

```text
T077  src/components/print/__tests__/templates.test.tsx
T078  src/components/print/__tests__/PrintPreview.test.tsx
T079  src/lib/print/__tests__/print-executor.test.ts
      src/hooks/__tests__/usePrint.test.tsx
T080  src/components/print/__tests__/receipt-widths.test.tsx
```

## Parallel example — US8

```text
T087  src/lib/notifications/templates/__tests__/preview-parity.test.ts
T088  src/lib/notifications/__tests__/recipient-locale.test.ts
T089  src/lib/notifications/templates/__tests__/renderer.tenant.pglite.test.ts
      src/lib/notifications/__tests__/auto-trigger.tenant.pglite.test.ts
      src/app/api/send-notification/__tests__/route.tenant.pglite.test.ts
T090  src/lib/notifications/__tests__/delivery.test.ts
      src/app/api/__tests__/send-notification-batch.test.ts
```

## Implementation strategy

### First independently deliverable increment

1. Complete T001–T008.
2. Complete T009–T017.
3. Complete T018–T026.
4. Validate the full monetary matrix, independent K1 storage and calculation characterizations, separate display policy, precision regression, low-level digit compatibility and measured formatter reuse independently.
5. Complete applicable responsive checks and mandatory gates. Record the base SHA and candidate identity. Complete PM4 review through T112 followed by T117 for the scoped increment.
6. Demonstrate the approved presentation behavior without production mutation.
7. Verify the committed content against the reviewed candidate under T113.

### Incremental delivery

1. Deliver 2.7a foundation with deterministic locale, timezone, context and performance behavior.
2. Deliver 2.7b exact currency and 2.7c temporal compatibility independently after the foundation.
3. Deliver 2.7d sales, service and POS in separate workflow batches, including T116 daily-summary implementation and authorized timezone loading before T045 verification.
4. Deliver 2.7e inventory and purchasing in separate workflow batches.
5. Deliver 2.7f accounting and staff one report family or workflow at a time, including tenant-timezone multi-branch evidence.
6. Deliver 2.7g shared controls and remaining live screens in scoped batches.
7. Deliver 2.7h shared print and 2.7i recipient-specific communications according to their independent dependencies.
8. Complete 2.7j inventory reconciliation and cross-channel validation after all eight stories.
9. Apply the required PR, review, candidate verification, CI and post-merge process to each independently delivered part.

### Team responsibilities

1. The lead owns sequencing, briefs, shared-file assignments, gate execution, diff inspection, candidate identity capture, commits and PR creation.
2. MiniMax M3.1 Flash (`minimax/MiniMax-M3.1-Flash` through `mcode-delegate`, high effort) implements the station and applicable fixes under the pipeline default and interim PM4. The previous Codex implementation assignment is withdrawn.
3. Gemini hydrogen 4 authors independent tests and establishes applicable pre-fix regression evidence.
4. Codex sol (`gpt-6.2-sol` through `codex-delegate`) performs the first read-only heavy review stage under T112, including all seven constitutional principles and documented deviations in every round.
5. Gemini carbon 4 (`gemini-4-carbon-high` through the agy debate route) independently debates the findings under T117 and checks all seven constitutional principles and documented deviations in every round. Carbon belongs to a different model family from the MiniMax implementer.
6. The lead records findings, dispositions, separate constitutional results for both review stages, the interim Principle VII deviation K3 ratified in constitution 1.1.0, repeated verification and the final commit's match to the reviewed candidate.
7. The PM coordinates any separately approved migration numbering, GitHub Codex bot review and merge order.
8. Ops records read-only post-merge checks.

## Execution evidence

For each delivery, record:

- Exact branch and implementation base SHA.
- Scoped station part, workflows and file ownership.
- Applicable FR and SC identifiers.
- Pre-fix regression evidence and focused suite results.
- Actual PGlite results by changed tenant-data entry point.
- Timezone precedence and aggregate report evidence.
- Daily-summary opening and closing time results by branch timezone, clock preference and locale.
- Authorized `branches.timezone` load, two-tenant isolation, refused branch responses, aggregate selection, settings-read counts and stale-response handling.
- Canonical monetary fixtures and established currency compatibility.
- Independent K1 scale-3 storage and calculation results for non-zero third-decimal inputs in KWD, BHD, OMR, SAR, AED and QAR.
- Separate display-policy results, including rounding-boundary cases and unchanged exact underlying values.
- Genuine K1 regression evidence and disposition. Record a separate payments-ticket reference only if the owner rejects K1.
- PM3-excluded locations, evidence of unchanged implementation and the explicit constitutional-exception backlog ticket reference.
- Measured 1-row and 100-row settings-read, settings-request and formatter-construction counts.
- Browser commands, executed scenarios, outcomes and screenshot locations.
- Translation parity and protected namespace diff results.
- Inventory dispositions and remaining exclusions.
- Complete ui-sdk component inventory with individual component, file, SDK equivalent or `none, reason`, public contract kept and verification evidence.
- Four mandatory gate results.
- Independent review, debate, findings and dispositions.
- Full base SHA and binary-diff SHA-256 fingerprint or candidate tree hash recorded before each local review round.
- Separate seven-principle and documented-deviation results for every review and debate round using the evidence log below.
- Final commit SHA and parent SHA, committed fingerprint or tree hash and verified match to the reviewed candidate.
- Renewed review evidence for any candidate or committed-content mismatch.
- Exact-head CI and applicable bot review.
- PM merge and read-only post-merge verification when completed.

### Review evidence log

Maintain a separate entry for each execution of T112 and T117, including repeated rounds after fixes. Record actual results against the reviewed candidate. The initial setup check and previous review rounds cannot substitute for the current stage's assessment.

| Field | Required evidence for each stage of each round |
|---|---|
| Delivery | Station part, PR where applicable and complete scoped candidate |
| Base SHA | Full base commit identifier recorded before the review round |
| Reviewed fingerprint | SHA-256 of the complete binary diff or exact candidate tree hash, with the method and options recorded |
| Candidate completeness | Intended tracked and new files represented, staged and unstaged changes reconciled, and the candidate unchanged between the two stages |
| Round | Local round number and any required fourth-round owner approval |
| Stage | T112 Codex sol review or T117 independent carbon debate |
| Model and route | Actual model identifier, delegate route, read-only execution and implementation-family relationship |
| I. Tenant Isolation | `PASS` or `FAIL`, evidence examined and findings, including the authorized branch timezone read where applicable |
| II. Money Correctness | `PASS` or `FAIL`, independent K1 storage and calculation evidence, display policy, PM3 scope and findings |
| III. Test-Backed Delivery | `PASS` or `FAIL`, regression evidence, persistence tests, gates and findings |
| IV. Migration Discipline | `PASS` or `FAIL`, schema and migration evidence and findings |
| V. Arabic-First, Responsive UI | `PASS` or `FAIL`, bilingual checks, touched-component inventory, SDK dispositions, preserved contracts and findings |
| VI. Production and Secret Safety | `PASS` or `FAIL`, delivery boundaries, authorized remote, secret exclusion and findings |
| VII. Spec-Driven Delivery | `PASS under K3 (constitution 1.1.0)` for the interim PM4 routing while applicable. Separately assess scope, planning traceability, model roles, review independence, round limits, candidate identity and any additional findings. |
| Documented deviations | Each Complexity Tracking entry examined, authority, reason, permitted scope, continued validity and individual result. Record any undocumented deviation as a finding. |
| Findings and disposition | Finding identifiers, severity, evidence, accepted or rejected disposition, fixes and unresolved decisions |
| Overall stage result | `PASS` or `FAIL` under the documented interim routing, with unresolved blockers identified |
| Reverification | Repeated focused tests, mandatory gates, affected Playwright results and subsequent round reference where applicable |
| Final content verification | Final commit SHA, parent SHA, committed fingerprint or tree hash, comparison with the reviewed identity and renewed review reference where required |

Both stages must record all seven principles and documented deviations even when there are no findings. A stage with missing results or reviewed content identity remains incomplete. Preserve each round's separate evidence and repeat the assessment after every applicable fix.

The lead captures the candidate identity before review using `plan.md` — Reviewed content identity. A base commit SHA by itself is insufficient for an uncommitted candidate.

Use the same tree-hash or byte-preserving binary-diff SHA-256 method for the final comparison. Any difference in base or content requires renewed review of the actual delivery candidate before push or merge.

## Notes

- Total task count is **117**, numbered T001–T117.
- Setup contains 8 tasks and foundation contains 9 tasks.
- US1 contains 9 tasks, US2 contains 9, US3 contains 11, US4 contains 9, US5 contains 9, US6 contains 13, US7 contains 10 and US8 contains 10.
- Final integration and delivery contain 20 tasks.
- T116 belongs to US3 and executes after the T038 component regression and T039 authorized-read regression and before T045.
- T117 belongs to final integration and delivery and follows T112 in every applicable heavy review round.
- T112 records the pre-review base SHA and candidate identity. T113 verifies the final commit against that identity.
- `[P]` denotes independent work after prerequisites are satisfied.
- T089 contains three mandatory, separately executable tenant-isolation suites.
- T039 includes direct two-tenant PGlite coverage for the authorized daily-summary branch timezone read.
- T079 extends the existing `usePrint.test.tsx` and preserves its current coverage.
- Design content is complete within `plan.md`. Execution tasks verify and implement those contracts.
- PM4 remains an interim documented Principle VII deviation (K3 ratified in constitution 1.1.0).
- No task authorizes a new currency policy, a non-GCC dealership currency exception, schema migration, production write or real notification delivery.
- All checkboxes remain open until their corresponding execution evidence exists.
