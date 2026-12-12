---

description: "Task list for Station 2.7 — Numbers, dates, relative times and currency in Arabic and English"
---

# Tasks: Station 2.7 — Numbers, dates, relative times and currency in Arabic and English

**Input**: Design documents from `/docs/pospay/specs/i18n-2-7-formatting/`

**Prerequisites**: `plan.md` and `spec.md` required. Complete `research.md`, `data-model.md`, `contracts/` and `quickstart.md` during planning closure.

**Tests**: Required by the station specification and constitution. Write failing regression tests before implementation. Database behavior uses real PGlite with two tenants.

**Organization**: Tasks are grouped by derived user stories to enable independent implementation and testing. The original specification defines parts 2.7a–2.7j without formal FR, SC or user-story identifiers.

### Derived requirement mapping

These identifiers provide traceability to the existing specification. They introduce no additional product decisions.

| ID | Source in `spec.md` | Requirement |
|---|---|---|
| FR-001 | Design — One formatting layer | Shared pure formatter factory, client hook, server adapter and compatible exports |
| FR-002 | D1, D2, locale resolution | Latin digits across all channels, preserved application and recipient locale precedence |
| FR-003 | Value contracts — Counts, quantities and percentages | Semantic ordinary-number formatting, correct precision, percentage scaling and ICU behavior |
| FR-004 | Value contracts — Money, 2.7b | Exact currency presentation, KWD three decimals, signs, grouping, currency-specific compatibility and unchanged plain serialization |
| FR-005 | D3, D4, absolute dates | Gregorian civil dates, five tenant patterns, wall times, clock preferences and language fallback |
| FR-006 | D6, server and tenant context | Authorized timezone resolution, deterministic fallback, context isolation and stable hydration |
| FR-007 | Relative time, 2.7c | Explicit reference clock, localized past and future wording, existing cutoffs and absolute fallback |
| FR-008 | 2.7d | Sales, service, restaurant, POS, refunds, shifts and inline receipt presentation |
| FR-009 | 2.7e | Inventory, purchasing, quantities, transfers, serials and displayed label prices |
| FR-010 | 2.7f | Accounting, reports, audit, staff, commissions, advances and payroll |
| FR-011 | 2.7g | Shared controls, workspace, settings, dealership, account, chat, appointments and remaining live screens |
| FR-012 | D2, D5, 2.7h | Grouped receipts, seven shared templates and consistent captured print context |
| FR-013 | D2, 2.7i | Recipient-specific SMS/email, preview parity, typed fixtures, unchanged tokens and historical content |
| FR-014 | Messages and direction, out of scope | Preserve machine values, identifiers, APIs, operational semantics and existing language-selection rules |
| FR-015 | UI compatibility, test plan 5 | Arabic-first responsive UI, ui-sdk compatibility, accessibility and direction isolation |
| FR-016 | Messages and direction, test plan 6 | Bilingual domain translations, recursive key and ICU parity, unchanged `common` and `nav` |
| FR-017 | 2.7j, risks and out of scope | Complete call-site reconciliation and no speculative schema or unrelated changes |
| FR-018 | Test plan 6 and constitution I, IV, VI, VII | Tenant isolation, migration discipline, independent review and safe delivery |

| ID | Source in `spec.md` | Measurable acceptance |
|---|---|---|
| SC-001 | Test plan 1 | Client and server agree in both languages. Locale switching and concurrent contexts remain isolated. |
| SC-002 | Test plan 2 | Exact signed monetary fixtures, grouping, scales, count, quantity and percentage assertions pass without changing serialized values. |
| SC-003 | Test plan 3 | All five patterns, both clocks, Gregorian fixtures and timezone boundaries pass without shifting civil dates or wall times. |
| SC-004 | 2.7c, test plan 1 | All three `formatDistanceToNow` calls removed. Fixed-clock past, future, now and seven-day fallback tests pass. |
| SC-005 | D5, test plan 4 | Screen, inline receipt, shared print and message values agree. Maximum grouped fixtures fit 58 mm and 80 mm. A4 and print snapshots pass. |
| SC-006 | 2.7i, test plan 4 | Mixed recipients and preview fixtures render independently with unchanged OTPs, tokens, direct values and original machine data. |
| SC-007 | Test plan 5 | Every changed screen passes eight viewport/language combinations, internal table scrolling, accessibility and touch-target checks. |
| SC-008 | Test plan 6 | Recursive bilingual namespace and ICU parity pass, with zero diff in both `common` and `nav` files. |
| SC-009 | 2.7j | Every inventoried call has a disposition and no unexplained user-visible host-default or fixed-English formatting remains. |
| SC-010 | Constitution I, III, IV | Every changed tenant-data path has passing two-tenant PGlite coverage. All four mandatory gates pass. |
| SC-011 | Constitution VI, VII | Required independent review, findings disposition, CI, PM merge and read-only post-merge checks are recorded. |

### Derived user stories

| Story | Priority | Station part | User outcome |
|---|---|---|---|
| US1 | P1 | 2.7b | A cashier can trust exact displayed amounts. |
| US2 | P1 | 2.7c | A user can read dates and activity in the appropriate language and timezone. |
| US3 | P1 | 2.7d | A cashier sees consistent sales, refunds, shifts and inline receipts. |
| US4 | P2 | 2.7e | Inventory and purchasing users see correct dates, quantities and prices. |
| US5 | P2 | 2.7f | Accountants and staff can read reports, postings and payroll without changing business values. |
| US6 | P2 | 2.7g | Users see consistent formatting throughout shared and remaining live screens. |
| US7 | P2 | 2.7h | Customers receive documents matching the captured print context. |
| US8 | P2 | 2.7i | Recipients receive correctly formatted SMS and email in their own applicable language. |

Parts 2.7a and 2.7j are shared foundation and integration work. Priorities are proposed delivery ordering.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel after its prerequisites are complete, using separate files.
- **[Story]**: Identifies the user story served by the task.
- Every task includes repository-relative paths and requirement references.
- Test and implementation tasks affecting the same behavior run in separate, ordered stages.
- For every story, execute the applicable cross-cutting UI, isolation and delivery checks before its PR is reviewed.

## Path Conventions

- Application implementation lives under `src/`.
- Tests are colocated under `__tests__/`.
- Tenant routes use the literal directory `src/app/c/[slug]/`.
- Translation files live under `messages/ar/` and `messages/en/`.
- Station artifacts live under `docs/pospay/specs/i18n-2-7-formatting/`.
- Paths marked **new** do not yet exist.
- Additional live files discovered by the inventory must be assigned to an explicit implementation batch before modification.

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Establish the approved specification, current inventory, ownership and validation baseline.

- [ ] T001 Reconcile `docs/pospay/specs/i18n-2-7-formatting/spec.md`, `.specify/feature.json`, `.specify/memory/constitution.md` and `docs/pospay/PIPELINE.md`. Record the PM's station-location determination and retain the dated D1–D6 owner-card answers. FR-017, FR-018, SC-011.
- [ ] T002 Resolve the existing display-scale interpretation, reviewer-family assignment and other outstanding product or technical questions in `docs/pospay/specs/i18n-2-7-formatting/spec.md`. Record the date and `owner (card)` or `PM` attribution for each answer. FR-004, FR-018, SC-002, SC-011.
- [ ] T003 [P] Refresh the executable call-site inventory under `src/` and record file, line, expression, consumer, channel and disposition in `docs/pospay/specs/i18n-2-7-formatting/research.md` **(new)**. Include indirect helpers, JSX, date-fns, inline HTML and legacy imports. FR-017, SC-009.
- [ ] T004 [P] Document existing settings, monetary field capacities, authorization boundaries and formatting-context constraints from `src/lib/db/schema.ts`, `src/lib/branches/timezone.ts`, `src/lib/money/currencies.ts` and `src/lib/dealership/import-currencies.ts` in `docs/pospay/specs/i18n-2-7-formatting/data-model.md` **(new)**. FR-004, FR-005, FR-006, FR-018, SC-010.
- [ ] T005 [P] Inspect `.agents/skills/ui-sdk/SKILL.md`, `node_modules/@ui-sdk/react/docs/llms.txt`, `node_modules/@ui-sdk/react/docs/core.md` and `node_modules/@ui-sdk/react/docs/rendering.md`. Record touched component ownership and SDK compatibility requirements in `docs/pospay/specs/i18n-2-7-formatting/contracts/formatting.md` **(new)**. FR-015, SC-007.
- [ ] T006 Complete formatter and channel contracts in `docs/pospay/specs/i18n-2-7-formatting/contracts/formatting.md` and `docs/pospay/specs/i18n-2-7-formatting/contracts/channels.md` **(new)**. Define legacy compatibility, explicit clock, invalid inputs, snapshots and machine-value invariants. FR-001, FR-004, FR-005, FR-006, FR-007, FR-012, FR-013, FR-014, SC-001, SC-005, SC-006.
- [ ] T007 Create `docs/pospay/specs/i18n-2-7-formatting/quickstart.md` **(new)** with PGlite-only setup, fixtures, bilingual responsive scenarios, paper-width checks and the four gate commands from `package.json` and `docs/pospay/PIPELINE.md`. FR-015, FR-018, SC-007, SC-010.
- [ ] T008 Complete the independent money-plan critique, constitution recheck and `/speckit-analyze` against `docs/pospay/specs/i18n-2-7-formatting/spec.md`, `plan.md` and `tasks.md`. Resolve findings and confirm compliant author, implementation, test and review assignments before `/speckit-implement`. FR-004, FR-018, SC-011.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Implement part 2.7a and shared tests before any user-story implementation.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [ ] T009 [P] Write failing pure formatter tests in `src/i18n/__tests__/formatting.test.ts` **(new)** for the two approved tags, Gregorian calendar, integer grouping, quantity precision, percentage points versus ratios, compact notation and invalid inputs. FR-001, FR-002, FR-003, FR-005, SC-001, SC-002, SC-003.
- [ ] T010 [P] Write failing context and hydration tests in `src/hooks/__tests__/useFormatting.test.tsx` **(new)** using `src/test-utils/intl.tsx`. Cover both languages, same-route switching, tenant settings, absent company context and shared initial clocks. FR-001, FR-002, FR-006, SC-001, SC-003.
- [ ] T011 [P] Extend `src/i18n/__tests__/request-locale.test.ts` and `src/components/i18n/__tests__/AppIntlProvider.test.tsx` for cookie/account/default precedence, interleaved requests, unchanged provider locales and deterministic server/client values. FR-001, FR-002, FR-006, FR-014, SC-001.
- [ ] T012 [P] Add `src/i18n/__tests__/formatting-context.pglite.test.ts` **(new)** with two tenants, distinct settings, permitted and forbidden branch IDs, null inheritance and unauthorized cross-tenant lookups. Use real PGlite queries and explicit tenant predicates. FR-006, FR-018, SC-003, SC-010.
- [ ] T013 Implement `src/i18n/formatting.ts` **(new)** using `src/i18n/config.ts` and `src/lib/branches/timezone.ts`. Apply `data-model.md` definitions for `FormattingContext.locale`, `FormattingContext.channel`, `FormattingContext.dateFormat`, `FormattingContext.timeFormat`, `FormattingContext.timeZone`, `FormattingContext.currency` and `referenceTime`. Implement semantic ordinary-number and temporal formatting without mutable global state. FR-001, FR-002, FR-003, FR-005, FR-006, FR-007, SC-001, SC-002, SC-003, SC-004.
- [ ] T014 Expose authorized tenant timezone in `src/app/c/[slug]/layout.tsx` and `src/components/providers/CompanyContextProvider.tsx` using `data-model.md` definitions for `tenants.dateFormat`, `tenants.timeFormat`, `tenants.timezone` and applicable `branches.timezone`. Preserve scope checks and add explicit tenant filters to affected tenant queries. FR-006, FR-018, SC-003, SC-010.
- [ ] T015 [P] Implement `src/i18n/formatting-server.ts` **(new)** using `getLocale()` and existing request configuration in `src/i18n/request.ts`. Keep settings explicit, cache identity context-specific and request isolation intact. FR-001, FR-002, FR-006, FR-014, SC-001.
- [ ] T016 [P] Implement `src/hooks/useFormatting.ts` **(new)** using the active locale and optional authorized company context. Rebuild formatters on effective settings changes and coordinate initial reference time with `src/components/i18n/AppIntlProvider.tsx`. FR-001, FR-002, FR-006, FR-007, SC-001, SC-004.
- [ ] T017 Verify the foundation tests in `src/i18n/__tests__/formatting.test.ts`, `src/hooks/__tests__/useFormatting.test.tsx` and `src/i18n/__tests__/formatting-context.pglite.test.ts`. Confirm no schema diff in `src/lib/db/schema.ts` or `drizzle/meta/_journal.json`. FR-001, FR-006, FR-018, SC-001, SC-003, SC-010.

**Checkpoint**: Formatting context, ordinary-number formatting, temporal semantics and adapters are independently tested. Authorized settings are available without new persisted preferences.

---

## Phase 3: User Story 1 - Exact currency presentation (Priority: P1) 🎯 MVP

**Goal**: A cashier reads the exact monetary amount in either language without losing a fil or changing machine values.

**Independent Test**: Render the monetary fixture matrix using the pure formatter, existing helpers and React hook. Compare signed strings, grouping, currency prefixes and unchanged canonical serialization.

### Tests for User Story 1 ⚠️

> **NOTE: Write these tests FIRST, ensure they FAIL before implementation**

- [ ] T018 [P] [US1] Extend `src/lib/money/__tests__/format.test.ts` with `0.000`, `0.001`, `12.500`, `1234.500`, `-1234.500`, `99999999999.999` and `9999999999999.999`. Assert complete sign, fraction, grouping, symbol, code, amount-only and plain serialization. Cover existing lower-level alternate-digit compatibility without adding a production switch. FR-002, FR-004, FR-014, SC-002.
- [ ] T019 [P] [US1] Extend `src/hooks/__tests__/useCurrency.test.tsx` and `src/lib/utils/__tests__/money-values.test.ts` for both locales, invalid-value compatibility, explicit precision callers, KWD three-place presentation and existing two-decimal GCC behavior. FR-001, FR-004, FR-014, SC-002.
- [ ] T020 [P] [US1] Add `src/lib/dealership/__tests__/import-currencies-formatting.test.ts` **(new)** covering existing zero-, two- and three-decimal import formatting and unchanged import serialization. FR-004, FR-014, SC-002.
- [ ] T021 [P] [US1] Add failing precision-regression cases in `src/i18n/__tests__/money-formatting.test.ts` **(new)** demonstrating the old floating-point loss and preserving authoritative totals, exact subtraction and signed zero behavior. FR-004, FR-014, SC-002.

### Implementation for User Story 1

- [ ] T022 [US1] Consolidate exact grouping and locale presentation in `src/lib/money/format.ts`, preserving `formatMoneyPlain`, input parsing and existing rounding in `src/lib/money/money.ts`. Use `data-model.md` definitions for `FormattingContext.currency` and `sales.total`. FR-002, FR-004, FR-014, SC-002.
- [ ] T023 [US1] Integrate money presentation into `src/i18n/formatting.ts` and `src/lib/utils/money-values.ts`. Preserve actual currency, prefix behavior, amount-only callers and exact decimal sources. FR-001, FR-004, FR-014, SC-002.
- [ ] T024 [P] [US1] Adapt `src/hooks/useCurrency.ts` to the shared formatting context. Remove duplicate fixed-English grouping, retain compatible public signatures and migrate KWD display callers requesting insufficient precision. FR-001, FR-002, FR-004, SC-002.
- [ ] T025 [P] [US1] Verify and adapt the existing display boundary in `src/lib/dealership/import-currencies.ts` under the approved currency interpretation. Preserve its independent existing scales and prevent non-GCC operating-currency expansion. FR-004, FR-014, SC-002.
- [ ] T026 [US1] Run the currency regression suites in `src/lib/money/__tests__/format.test.ts`, `src/hooks/__tests__/useCurrency.test.tsx` and `src/lib/dealership/__tests__/import-currencies-formatting.test.ts`. Verify no financial calculation or serialization changes. FR-004, FR-014, SC-002.

**Checkpoint**: Exact presentation works independently across existing monetary entry points. KWD retains all three fractional digits.

---

## Phase 4: User Story 2 - Dates and activity (Priority: P1)

**Goal**: Users can read Gregorian business dates, appointment times and relative activity correctly in Arabic and English.

**Independent Test**: Freeze `now` at `2026-01-02T09:00:00Z`. Render the date and relative-time matrix in Kuwait, UTC and a zone west of UTC.

### Tests for User Story 2 ⚠️

> **NOTE: Write these tests FIRST, ensure they FAIL before implementation**

- [ ] T027 [P] [US2] Add `src/lib/utils/__tests__/date-format.test.ts` **(new)** for five tenant patterns, both clocks, language fallback, leap days, invalid input, `2026-01-02`, `09:05` and `2026-01-01T21:05:00Z`. Preserve operational date helpers. FR-005, FR-006, FR-014, SC-003.
- [ ] T028 [P] [US2] Add `src/hooks/__tests__/useDateFormat.test.tsx` **(new)** for `fDate`, `fDateTime`, public preference fields, localized month/day-period text and same-route settings changes. FR-001, FR-005, FR-006, SC-001, SC-003.
- [ ] T029 [P] [US2] Extend `src/components/ui/__tests__/document-comments.test.tsx` and `src/components/ui/__tests__/timeline.test.tsx` for three minutes past, three minutes future, just now, invalid dates, fixed-reference consistency and both timeline render paths. FR-007, FR-015, SC-004.
- [ ] T030 [P] [US2] Add `src/components/account/__tests__/relative-time.test.tsx` **(new)** and extend `src/components/notifications/__tests__/NotificationLogTable.test.tsx` for existing unit policies, exact seven-day fallback, locale switching and one clock per list. FR-005, FR-007, SC-003, SC-004.

### Implementation for User Story 2

- [ ] T031 [US2] Adapt presentation exports in `src/lib/utils/date-format.ts` and `src/hooks/useDateFormat.ts` to the shared formatter. Preserve `isToday`, `isPast`, `isFuture`, `startOfDay`, `endOfDay`, duration semantics and existing compatible signatures. FR-001, FR-005, FR-006, FR-014, SC-003.
- [ ] T032 [P] [US2] Replace all three `formatDistanceToNow` calls in `src/components/ui/document-comments.tsx` and `src/components/ui/timeline.tsx`, including `ActivityList`. Share a reference per list and preserve machine-readable timestamps and SDK behavior. FR-007, FR-015, SC-004, SC-007.
- [ ] T033 [P] [US2] Adapt `src/app/c/[slug]/activity-log/page.tsx` to share one reference per render and use the approved zone for absolute timestamps. FR-005, FR-006, FR-007, FR-015, SC-003, SC-004.
- [ ] T034 [P] [US2] Adapt `src/components/account/relative-time.ts`, `src/components/account/MessageDropdown.tsx`, `src/components/account/NotificationDropdown.tsx` and `src/components/notifications/NotificationLogTable.tsx`. Preserve their existing cutoffs and localized absolute fallback. FR-005, FR-007, FR-015, SC-003, SC-004.
- [ ] T035 [US2] Verify zero executable `formatDistanceToNow` occurrences in `src/components/ui/document-comments.tsx` and `src/components/ui/timeline.tsx`. Run the date, timeline, comments, notification log and account relative-time tests. FR-005, FR-007, FR-017, SC-003, SC-004, SC-009.

**Checkpoint**: Civil dates and wall times remain stable, instants respect effective zones and activity wording is localized at every identified path.

---

## Phase 5: User Story 3 - Sales, service and POS (Priority: P1)

**Goal**: Cashiers can reconcile screen totals, sale details, refunds, shift values and inline receipts in either language.

**Independent Test**: Use the same canonical sale fixture through the sales list, detail, POS checkout, refund, shift close and receipt reprint. Confirm identical exact totals and original machine values.

### Tests for User Story 3 ⚠️

> **NOTE: Write these tests FIRST, ensure they FAIL before implementation**

- [ ] T036 [P] [US3] Extend `src/app/c/[slug]/sales/__tests__/sales-list-scoped-money.test.tsx` and `src/app/c/[slug]/layaways/__tests__/sales-i18n.test.tsx` with localized dates, exact amounts, refund signs and unchanged identifiers. FR-004, FR-005, FR-008, FR-014, SC-002, SC-003.
- [ ] T037 [P] [US3] Extend `src/app/c/[slug]/pos/__tests__/receipt-i18n.test.tsx` for captured locale, applicable settings, branch zone, grouped 58 mm and 80 mm amounts, asynchronous language switching, maximum sale and synthetic stress fixtures. Replace obsolete bare-locale expectations with approved D1–D6 assertions while retaining coverage. FR-002, FR-004, FR-006, FR-008, FR-012, SC-002, SC-005.
- [ ] T038 [P] [US3] Extend `src/components/pos/__tests__/CartPanel.test.tsx`, `src/components/pos/__tests__/POSPaymentModal.test.tsx` and `src/components/pos/__tests__/ShiftCloseModal.test.tsx` for exact payment and refund displays and unchanged tender, open-shift and total behavior. FR-004, FR-008, FR-014, SC-002.
- [ ] T039 [P] [US3] Add `src/app/c/[slug]/sales/__tests__/formatting.tenant.pglite.test.ts` **(new)** proving two-tenant separation, authorized sale and branch settings, actual `numeric(14,3)` capacity and unchanged stored values. FR-006, FR-008, FR-018, SC-002, SC-010.

### Implementation for User Story 3

- [ ] T040 [US3] Migrate `src/app/c/[slug]/sales/page.tsx`, `src/app/c/[slug]/sales/[id]/page.tsx`, `src/app/c/[slug]/sales-orders/page.tsx` and `src/app/c/[slug]/sales-orders/[id]/page.tsx`. Preserve filters, raw values, identifiers and API contracts. FR-004, FR-005, FR-008, FR-014, FR-015, SC-002, SC-003, SC-007.
- [ ] T041 [P] [US3] Migrate service and estimate displays in `src/app/c/[slug]/work-orders/page.tsx`, `src/app/c/[slug]/work-orders/[id]/page.tsx`, `src/app/c/[slug]/insurance-estimates/page.tsx` and `src/app/c/[slug]/insurance-estimates/[id]/page.tsx`. Coordinate preview integration ownership with US7. FR-004, FR-005, FR-008, FR-015, SC-002, SC-003.
- [ ] T042 [P] [US3] Migrate restaurant, layaway, customer and vehicle values through `src/app/c/[slug]/restaurant/orders/page.tsx`, `src/app/c/[slug]/layaways/page.tsx`, `src/app/c/[slug]/layaways/[id]/page.tsx`, `src/app/c/[slug]/customers/page.tsx` and `src/app/c/[slug]/vehicles/page.tsx`. Follow the inventory into their live shared consumers. FR-003, FR-004, FR-005, FR-008, FR-014, FR-015, SC-002, SC-003.
- [ ] T043 [P] [US3] Migrate register presentation in `src/components/pos/CartPanel.tsx`, `src/components/pos/ProductGrid.tsx`, `src/components/pos/POSPaymentModal.tsx`, `src/components/pos/ShiftCloseModal.tsx`, `src/components/pos/ReturnLookupModal.tsx` and `src/components/pos/SaleSuccessModal.tsx`. Preserve financial calculations and interaction contracts. FR-003, FR-004, FR-008, FR-014, FR-015, SC-002, SC-007.
- [ ] T044 [US3] Assign one owner to `src/app/c/[slug]/pos/page.tsx`. Migrate register values and inline HTML together, capture the complete print context before asynchronous loading, preserve HTML escaping, isolate signed amounts and retain serial numbers, codes and payment semantics. Verify the authorized source in `src/app/api/sales/[id]/route.ts` without changing legacy response contracts. FR-002, FR-004, FR-006, FR-008, FR-012, FR-014, SC-002, SC-005, SC-010.
- [ ] T045 [US3] Validate sale, return, shift close, daily summary and reprint journeys through `src/app/c/[slug]/pos/daily-summary/page.tsx`, `src/app/c/[slug]/pos/__tests__/receipt-i18n.test.tsx` and `e2e/tests/ui-workflows/04-pos-sales.spec.ts`. Capture both thermal widths and bilingual responsive evidence. FR-008, FR-012, FR-015, SC-005, SC-007.

**Checkpoint**: The POS and sales workflow preserves canonical transaction amounts and produces readable grouped inline receipts.

---

## Phase 6: User Story 4 - Inventory and purchasing (Priority: P2)

**Goal**: Inventory and purchasing users read consistent business dates, fractional quantities and supplier amounts without changing stock or barcode data.

**Independent Test**: Load the same transfer in list, detail and modal views across a midnight boundary. Compare fractional quantities, supplier prices, serials and encoded barcode values.

### Tests for User Story 4 ⚠️

> **NOTE: Write these tests FIRST, ensure they FAIL before implementation**

- [ ] T046 [P] [US4] Add `src/app/c/[slug]/stock-transfers/__tests__/formatting.test.tsx` **(new)** for list, detail and modal parity, midnight transitions, civil transfer dates and fractional quantities. FR-003, FR-005, FR-006, FR-009, SC-002, SC-003.
- [ ] T047 [P] [US4] Add `src/app/c/[slug]/purchases/__tests__/formatting.test.tsx` **(new)** for supplier prices, exact balances, purchase dates and unmodified document numbers. FR-004, FR-005, FR-009, FR-014, SC-002, SC-003.
- [ ] T048 [P] [US4] Extend `src/app/c/[slug]/barcode/print/__tests__/page.test.tsx` and add `src/lib/labels/__tests__/label-formatting.test.ts` **(new)**. Assert localized visible prices and byte-for-byte unchanged barcode, price-code and serial payloads. FR-004, FR-009, FR-014, SC-002.
- [ ] T049 [P] [US4] Add `src/app/c/[slug]/stock-transfers/__tests__/formatting.tenant.pglite.test.ts` **(new)** for two tenants and authorized source and destination branch zones. FR-006, FR-009, FR-018, SC-003, SC-010.

### Implementation for User Story 4

- [ ] T050 [US4] Migrate `src/app/c/[slug]/stock-transfers/page.tsx`, `src/app/c/[slug]/stock-transfers/[id]/page.tsx`, `src/components/modals/StockTransferDetailModal.tsx` and `src/app/c/[slug]/stock-movements/page.tsx`. Preserve operational stock dates and movement rules. FR-003, FR-005, FR-006, FR-009, FR-014, FR-015, SC-002, SC-003.
- [ ] T051 [P] [US4] Migrate `src/app/c/[slug]/items/page.tsx`, `src/app/c/[slug]/items/serial-numbers/[itemId]/page.tsx`, `src/app/c/[slug]/serial-numbers/page.tsx`, `src/app/c/[slug]/stock-takes/page.tsx` and `src/app/c/[slug]/stock-takes/[id]/page.tsx`. Preserve serial and input values. FR-003, FR-004, FR-009, FR-014, FR-015, SC-002, SC-007.
- [ ] T052 [P] [US4] Migrate supplier documents in separate workflow batches through `src/app/c/[slug]/suppliers/page.tsx`, `src/app/c/[slug]/supplier-quotations/page.tsx`, `src/app/c/[slug]/purchase-orders/page.tsx`, `src/app/c/[slug]/purchase-orders/[id]/page.tsx`, `src/app/c/[slug]/purchases/page.tsx` and `src/app/c/[slug]/purchases/[id]/page.tsx`. FR-003, FR-004, FR-005, FR-009, FR-015, SC-002, SC-003.
- [ ] T053 [P] [US4] Separate visible price formatting from encoded values in `src/lib/labels/label-renderer.ts` and `src/app/c/[slug]/barcode/print/page.tsx`. Preserve the existing encoding behavior in `src/lib/labels/barcode-renderer.ts`. FR-004, FR-009, FR-014, SC-002.
- [ ] T054 [US4] Validate the changed journeys through `e2e/tests/ui-workflows/03-purchasing.spec.ts` and `e2e/tests/ui-workflows/07-inventory.spec.ts`. Verify consistent fixtures, unchanged machine values and responsive tables. FR-009, FR-014, FR-015, SC-002, SC-003, SC-007.

**Checkpoint**: Inventory and purchasing values agree across related surfaces, with stock semantics and encoded identifiers unchanged.

---

## Phase 7: User Story 5 - Accounting, reports and staff (Priority: P2)

**Goal**: Accountants and staff can read postings, audit entries, reports and payslips without changing financial or reporting behavior.

**Independent Test**: Render a posting day, negative balance, percentage, KWD payslip and audit timestamp. Compare raw filters, sorting, exported values and report totals before and after formatting.

### Tests for User Story 5 ⚠️

> **NOTE: Write these tests FIRST, ensure they FAIL before implementation**

- [ ] T055 [P] [US5] Extend `src/app/c/[slug]/accounting/__tests__/accounting-i18n.test.tsx` and `src/app/c/[slug]/accounting/audit/__tests__/page.audit-i18n.test.tsx` for posting dates, negative amounts, timezone-aware audit text and stable legacy responses. FR-004, FR-005, FR-006, FR-010, FR-014, SC-002, SC-003.
- [ ] T056 [P] [US5] Extend `src/components/reports/__tests__/report-i18n.test.tsx` and `src/app/c/[slug]/accounting/reports/__tests__/export-i18n.test.tsx` for percentage points, ratios, filters, sort order, report-period boundaries, exact totals and unchanged exported values. FR-003, FR-004, FR-010, FR-014, SC-002, SC-003.
- [ ] T057 [P] [US5] Extend `src/app/c/[slug]/hr/__tests__/staff-i18n.test.tsx` for KWD payslips, commissions, advances and payroll dates in both languages. FR-004, FR-005, FR-010, SC-002, SC-003.
- [ ] T058 [P] [US5] Add `src/app/c/[slug]/accounting/__tests__/formatting.tenant.pglite.test.ts` **(new)** covering two tenants, branch scope and unchanged stored posting days, balances and payroll values for affected data paths. FR-006, FR-010, FR-018, SC-003, SC-010.

### Implementation for User Story 5

- [ ] T059 [US5] Migrate `src/app/c/[slug]/accounting/general-ledger/page.tsx`, `src/app/c/[slug]/accounting/payment-requests/page.tsx` and `src/app/c/[slug]/accounting/audit/page.tsx`. Preserve posting dates, filters, payment behavior and legacy audit contracts. FR-004, FR-005, FR-006, FR-010, FR-014, FR-015, SC-002, SC-003.
- [ ] T060 [P] [US5] Migrate financial report families separately, beginning with `src/app/c/[slug]/accounting/reports/balance-sheet/page.tsx`, `src/app/c/[slug]/accounting/reports/profit-and-loss/page.tsx`, `src/app/c/[slug]/accounting/reports/trial-balance/page.tsx` and `src/app/c/[slug]/accounting/reports/general-ledger/page.tsx`. FR-003, FR-004, FR-005, FR-010, FR-014, SC-002, SC-003.
- [ ] T061 [P] [US5] Migrate sales, purchasing, inventory and operational report families through `src/app/c/[slug]/accounting/reports/sales-summary/page.tsx`, `src/app/c/[slug]/accounting/reports/purchase-summary/page.tsx`, `src/app/c/[slug]/accounting/reports/stock-balance/page.tsx`, `src/app/c/[slug]/accounting/reports/stock-movement/page.tsx` and the remaining assigned report inventory. FR-003, FR-004, FR-005, FR-010, FR-014, SC-002, SC-003, SC-009.
- [ ] T062 [P] [US5] Migrate staff and payroll batches through `src/app/c/[slug]/hr/employees/page.tsx`, `src/app/c/[slug]/hr/payroll-runs/[id]/page.tsx`, `src/app/c/[slug]/hr/salary-slips/[id]/page.tsx`, `src/app/c/[slug]/my/commissions/page.tsx`, `src/app/c/[slug]/my/advances/page.tsx` and `src/app/c/[slug]/my/salary-slips/[id]/page.tsx`. FR-004, FR-005, FR-010, FR-015, SC-002, SC-003.
- [ ] T063 [US5] Verify dense ledger and payroll displays, report-family coverage and legacy exports using `src/components/reports/__tests__/report-i18n.test.tsx`, `src/app/c/[slug]/accounting/reports/__tests__/export-i18n.test.tsx` and `e2e/tests/ui-workflows/06-accounting.spec.ts`. FR-010, FR-014, FR-015, SC-002, SC-003, SC-007, SC-009.

**Checkpoint**: Accounting and staff displays are localized while their underlying business values and exported representations remain stable.

---

## Phase 8: User Story 6 - Shared and remaining live screens (Priority: P2)

**Goal**: Users encounter consistent values in shared controls, charts, settings, appointments, personal screens and administrative screens.

**Independent Test**: Render grouped pagination, fractional grid quantities, localized chart labels, appointment wall times, account messages and file timestamps. Compare machine values and legacy responses.

### Tests for User Story 6 ⚠️

> **NOTE: Write these tests FIRST, ensure they FAIL before implementation**

- [ ] T064 [P] [US6] Extend `src/components/ui/__tests__/pagination.test.tsx`, `src/components/ui/__tests__/editable-grid.cells.test.tsx` and `src/components/ui/__tests__/editable-grid.keyboard-and-callbacks.test.tsx` for grouped counts, quantity precision, exact currency, raw edits and preserved keyboard behavior. FR-003, FR-004, FR-011, FR-014, FR-015, SC-002, SC-007.
- [ ] T065 [P] [US6] Extend `src/components/workspace/blocks/__tests__/NumberCardBlock.test.tsx` and `src/components/workspace/charts/__tests__/BarChart.test.tsx` for localized abbreviations, tooltips, labels and unchanged raw point ordering. FR-003, FR-004, FR-011, FR-014, SC-002.
- [ ] T066 [P] [US6] Add `src/lib/workspace/__tests__/formatting.pglite.test.ts` **(new)** covering two tenants, different zones, localized weekday and month labels, immutable chart values and compatible responses. FR-006, FR-011, FR-014, FR-018, SC-001, SC-003, SC-010.
- [ ] T067 [P] [US6] Add `src/components/chat/__tests__/formatting.test.tsx` **(new)** and `src/app/c/[slug]/appointments/__tests__/formatting.test.tsx` **(new)** for account/chat relative times, appointment civil dates, stored wall times and display-zone boundaries. FR-005, FR-006, FR-007, FR-011, SC-003, SC-004.
- [ ] T068 [P] [US6] Add `src/components/files/__tests__/FileDetailPanel.formatting.test.tsx` **(new)** and extend `src/app/c/[slug]/settings/notifications/logs/__tests__/page.company-only.test.tsx` for file timestamps, quantities, notification logs and preserved scope restrictions. FR-003, FR-005, FR-006, FR-011, FR-014, SC-002, SC-003.

### Implementation for User Story 6

- [ ] T069 [US6] Migrate `src/components/ui/pagination.tsx` and `src/components/ui/editable-grid.tsx`. Separate displayed counts, quantities, money and percentages from numeric indexes, canonical edits and calculation inputs. FR-003, FR-004, FR-011, FR-014, FR-015, SC-002, SC-007.
- [ ] T070 [P] [US6] Migrate workspace presentation in `src/components/workspace/blocks/NumberCardBlock.tsx`, `src/components/workspace/blocks/ChartBlock.tsx`, `src/components/workspace/charts/BarChart.tsx`, `src/components/workspace/charts/LineChart.tsx`, `src/components/workspace/charts/PieChart.tsx` and `src/components/workspace/charts/DoughnutChart.tsx`. FR-003, FR-004, FR-011, FR-015, SC-002, SC-007.
- [ ] T071 [P] [US6] Localize first-party chart label construction in `src/lib/workspace/metrics.ts` and `src/app/api/workspace/chart-data/route.ts`. Preserve raw data, order, authorized scope and legacy responses. Include the formatting context in applicable cache identity. FR-005, FR-006, FR-011, FR-014, FR-018, SC-001, SC-003, SC-010.
- [ ] T072 [P] [US6] Migrate settings and file displays through `src/app/c/[slug]/settings/page.tsx`, `src/app/c/[slug]/settings/activities/page.tsx`, `src/app/c/[slug]/settings/notifications/logs/page.tsx`, `src/app/c/[slug]/files/page.tsx` and `src/components/files/FileDetailPanel.tsx`. Preserve filenames and historical payloads. FR-003, FR-005, FR-006, FR-011, FR-014, FR-015, SC-003, SC-007.
- [ ] T073 [P] [US6] Migrate dealership screens in `src/app/c/[slug]/dealership/imports/page.tsx`, `src/app/c/[slug]/dealership/imports/[id]/page.tsx`, `src/app/c/[slug]/dealership/inventory/page.tsx` and `src/app/c/[slug]/dealership/reports/page.tsx`. Preserve approved import currency scales. FR-004, FR-005, FR-011, FR-014, SC-002, SC-003.
- [ ] T074 [P] [US6] Migrate `src/app/account/messages/page.tsx`, `src/app/account/messages/[conversationId]/page.tsx`, `src/components/chat/ConversationList.tsx`, `src/components/chat/MessageList.tsx` and `src/app/sys-control/(protected)/messages/MessagesClient.tsx`. Preserve independent clocks and language fallback outside tenant context. FR-005, FR-006, FR-007, FR-011, FR-015, SC-003, SC-004.
- [ ] T075 [P] [US6] Migrate `src/app/c/[slug]/appointments/page.tsx` and `src/app/c/[slug]/appointments/[id]/page.tsx`. Preserve operational timezone calculations in `src/app/api/appointments/route.ts`. FR-005, FR-006, FR-011, FR-014, SC-003.
- [ ] T076 [US6] Trace `src/app/(dashboard)/layout.tsx` and all inventory-listed remaining live consumers against `docs/pospay/specs/i18n-2-7-formatting/research.md`. Migrate confirmed live display paths in scoped batches and document redirect-only exclusions. FR-011, FR-014, FR-017, SC-009.

**Checkpoint**: Shared and remaining live screens use the approved formatter contracts without disturbing machine-facing behavior.

---

## Phase 9: User Story 7 - Shared print documents (Priority: P2)

**Goal**: A customer receives a document whose language, dates and amounts match the context captured when printing began.

**Independent Test**: Open a preview, switch language and settings, print the existing preview, then reopen. Verify original and refreshed contexts separately through preview, direct print, iframe and popup.

### Tests for User Story 7 ⚠️

> **NOTE: Write these tests FIRST, ensure they FAIL before implementation**

- [ ] T077 [P] [US7] Extend `src/components/print/__tests__/templates.test.tsx` for all seven templates, exact purchase balance, Gregorian dates, receipt grouping, maximum amounts and both languages. FR-004, FR-005, FR-012, SC-002, SC-003, SC-005.
- [ ] T078 [P] [US7] Extend `src/components/print/__tests__/PrintPreview.test.tsx` for captured locale, title, date pattern, clock, effective zone, reference time, language switching and reopening. FR-002, FR-006, FR-012, SC-001, SC-005.
- [ ] T079 [P] [US7] Extend `src/lib/print/__tests__/print-executor.test.ts` and add `src/hooks/__tests__/usePrint.test.tsx` **(new)** for direct printing, iframe and popup parity, context capture before asynchronous work and unchanged identifiers. FR-012, FR-014, SC-005.
- [ ] T080 [P] [US7] Add `src/components/print/__tests__/receipt-widths.test.tsx` **(new)** covering 58 mm, 80 mm and A4 with grouped sale-column maximum, synthetic 16-digit precision maximum, negative refunds, trailing zeros and mixed-direction codes. FR-004, FR-012, FR-015, SC-005, SC-007.

### Implementation for User Story 7

- [ ] T081 [US7] Extend the print snapshot in `src/components/print/PrintPreview.tsx`, `src/hooks/usePrint.ts` and `src/components/print/templates/document-labels.ts` using the context contract in `docs/pospay/specs/i18n-2-7-formatting/contracts/channels.md`. Preserve existing public props and exports. FR-002, FR-005, FR-006, FR-012, FR-015, SC-005.
- [ ] T082 [US7] Ensure `src/lib/print/print-executor.ts` consumes already composed document content and the captured locale consistently across iframe and popup paths. Preserve escaping and print execution behavior. FR-012, FR-014, SC-005.
- [ ] T083 [P] [US7] Migrate `src/components/print/templates/ReceiptTemplate.tsx` to the shared formatting context for thermal and full-page variants. Preserve grouping, exact comparisons, signed values and all KWD fractional digits. FR-004, FR-005, FR-012, SC-002, SC-005.
- [ ] T084 [P] [US7] Migrate `src/components/print/templates/PurchaseInvoiceTemplate.tsx` and `src/components/print/templates/PurchaseOrderTemplate.tsx`. Replace floating-point balance subtraction with authoritative values or `subMoney` using unchanged operands. FR-003, FR-004, FR-005, FR-012, SC-002, SC-005.
- [ ] T085 [P] [US7] Migrate `src/components/print/templates/EstimateTemplate.tsx`, `src/components/print/templates/SalesOrderTemplate.tsx`, `src/components/print/templates/StockTransferTemplate.tsx` and `src/components/print/templates/WorkOrderTemplate.tsx`. Preserve document numbers, source values and semantic markup. FR-003, FR-004, FR-005, FR-012, FR-014, SC-005.
- [ ] T086 [US7] Integrate the completed snapshot contract through `src/app/c/[slug]/work-orders/[id]/page.tsx` and `src/app/c/[slug]/insurance-estimates/[id]/page.tsx` after US3 ownership is released. Validate preview-switch-print, reopening and direct print on all required paper sizes. FR-012, FR-015, SC-005, SC-007.

**Checkpoint**: All seven templates and print execution paths retain the captured context and display complete exact values.

---

## Phase 10: User Story 8 - SMS and email (Priority: P2)

**Goal**: Recipients receive correctly formatted product-authored values in their applicable language without changing tenant-authored content or historical messages.

**Independent Test**: Render a simulated mixed-language recipient batch under an opposite-language operator without request cookies. Compare preview variables, outgoing content, exact balances, appointment times, tokens and original machine data.

### Tests for User Story 8 ⚠️

> **NOTE: Write these tests FIRST, ensure they FAIL before implementation**

- [ ] T087 [P] [US8] Extend `src/lib/notifications/templates/__tests__/preview-parity.test.ts` for typed sample values, civil appointment dates, wall times, exact sale balances, Gregorian current year, both clocks and both locales. FR-004, FR-005, FR-006, FR-013, SC-002, SC-003, SC-006.
- [ ] T088 [P] [US8] Extend `src/lib/notifications/__tests__/recipient-locale.test.ts` for verified recipient precedence, opposite operator language, validated self-service fallback, manual addresses and cookie-free background rendering. FR-002, FR-013, FR-014, SC-006.
- [ ] T089 [P] [US8] Extend `src/lib/notifications/templates/__tests__/renderer.tenant.pglite.test.ts` for real two-tenant data, unauthorized record IDs, branch scope, different settings, exact sale balances and authorized appointment values. FR-004, FR-006, FR-013, FR-018, SC-006, SC-010.
- [ ] T090 [P] [US8] Extend `src/lib/notifications/__tests__/delivery.test.ts`, `src/lib/notifications/templates/__tests__/substitute.test.ts` and `src/lib/notifications/templates/__tests__/email-sanitize.test.ts` for simulated multi-recipient delivery, unchanged OTPs, caller text, token names, escaped HTML and historical content. Mock external transport only. FR-013, FR-014, SC-006.

### Implementation for User Story 8

- [ ] T091 [US8] Refactor affected tenant reads in `src/lib/notifications/templates/renderer.ts` and `src/lib/notifications/auto-trigger.ts` behind approved tenant wrappers with explicit tenant predicates and applicable branch validation. Preserve authorized system-job scope. FR-006, FR-013, FR-018, SC-006, SC-010.
- [ ] T092 [US8] Update `src/lib/notifications/templates/renderer.ts` to use explicit recipient context and one composition reference. Format current date, time and year in the effective zone, preserve civil appointment dates and wall times, and replace float-based monetary presentation and balance subtraction. FR-002, FR-004, FR-005, FR-006, FR-013, FR-014, SC-002, SC-003, SC-006.
- [ ] T093 [P] [US8] Update `src/lib/notifications/templates/preview.ts` using typed sample fixtures and the same presentation functions as delivery. Remove literal English sample dates and preserve explicit preview language. FR-002, FR-004, FR-005, FR-013, SC-006.
- [ ] T094 [P] [US8] Integrate per-recipient context through `src/lib/notifications/auto-trigger.ts`, `src/app/api/send-notification/route.ts` and `src/lib/notifications/recipient-locale.ts`. Validate caller-supplied IDs against tenant and user scope. Preserve cookie-free background rendering and manual-address fallback. FR-002, FR-006, FR-013, FR-018, SC-006, SC-010.
- [ ] T095 [P] [US8] Trace product-authored delivery values in `src/lib/i18n/delivery-messages.ts`, `src/lib/email/system-email.ts`, `src/app/api/register/send-otp/route.ts` and `src/app/api/auth/forgot-password/route.ts`. Migrate applicable display values while preserving OTPs, URLs, provider payloads and existing recipient rules. FR-002, FR-013, FR-014, SC-006, SC-009.
- [ ] T096 [US8] Verify editor and delivery parity through `src/app/c/[slug]/settings/notifications/templates/page.tsx`, `src/lib/notifications/templates/__tests__/preview-parity.test.ts` and `src/lib/notifications/templates/__tests__/renderer.tenant.pglite.test.ts`. Confirm no actual SMS or email is sent. FR-013, FR-014, FR-015, FR-018, SC-006, SC-007, SC-010.

**Checkpoint**: Preview and delivery share exact recipient-specific formatting with real tenant-isolation coverage and simulated transport.

---

## Phase 11: Polish & Cross-Cutting Concerns

**Purpose**: Complete part 2.7j and enforce every applicable gate across all implementation batches.

- [ ] T097 [P] Extend `src/i18n/__tests__/messages.test.ts` and `src/i18n/__tests__/plural-messages.test.ts` for recursive domain key parity, compatible ICU arguments, raw plural counts and formatted display values. FR-003, FR-016, SC-008.
- [ ] T098 [P] Reconcile the final executable inventory under `src/` with `docs/pospay/specs/i18n-2-7-formatting/research.md`. Record every remaining location as formatter internal, machine contract, test fixture, unreachable route or outstanding visible display. Include indirect helpers and inline HTML. FR-014, FR-017, SC-009.
- [ ] T099 Resolve all outstanding visible display findings from `docs/pospay/specs/i18n-2-7-formatting/research.md` through the owning story and its exact recorded files. Require failing regressions before fixes and repeat inventory reconciliation. FR-001, FR-017, SC-009.
- [ ] T100 Update affected domain files in matching pairs, including `messages/ar/ui.json` and `messages/en/ui.json`, `messages/ar/workspace.json` and `messages/en/workspace.json`, `messages/ar/print.json` and `messages/en/print.json`, and `messages/ar/communications.json` and `messages/en/communications.json` where required. Verify zero diff in `messages/ar/common.json`, `messages/en/common.json`, `messages/ar/nav.json` and `messages/en/nav.json`. FR-016, SC-008.
- [ ] T101 [P] Add `e2e/tests/ui-workflows/09-formatting-responsive.spec.ts` **(new)** using `playwright.config.ts` and isolated fixtures. Exercise every changed screen at 390, 820, 1024 and 1440 CSS px in Arabic RTL and English LTR. Assert page width, internal table scrolling, retained columns, smaller phone table text and 44 × 44 px targets below 1280 px. FR-015, SC-007.
- [ ] T102 [P] Add `e2e/tests/ui-workflows/10-formatting-channels.spec.ts` **(new)** for the same canonical document across screen, inline receipt, shared preview and simulated notification. Verify complete signed grouped amounts at 58 mm, 80 mm and A4, plus snapshot reuse after language switching. FR-004, FR-008, FR-012, FR-013, SC-005, SC-006.
- [ ] T103 Inspect every changed screen recorded in `docs/pospay/specs/i18n-2-7-formatting/quickstart.md`. Capture all eight bilingual viewport combinations, long mixed-direction rows, keyboard interaction, accessible names, focus return and final-column reachability. Record evidence by screen and implementation head. FR-015, SC-007.
- [ ] T104 Verify ui-sdk compliance for changed wrappers beginning with `src/components/ui/document-comments.tsx`, `src/components/ui/timeline.tsx`, `src/components/ui/pagination.tsx` and `src/components/ui/editable-grid.tsx`. Complete any required component migrations within the owning batch while preserving exports, props, refs and callbacks. FR-015, SC-007.
- [ ] T105 Audit changed tenant-data paths in `src/app/c/[slug]/layout.tsx`, `src/lib/notifications/templates/renderer.ts`, `src/lib/notifications/auto-trigger.ts`, `src/app/api/send-notification/route.ts` and `src/app/api/workspace/chart-data/route.ts`. Confirm approved wrappers, explicit tenant predicates, authorized foreign IDs and corresponding two-tenant `*.pglite.test.ts` coverage. FR-006, FR-018, SC-010.
- [ ] T106 Confirm `src/lib/db/schema.ts`, `drizzle/` and `drizzle/meta/_journal.json` remain unchanged. If an unavoidable dependency exists, stop affected work and apply the migration contingency in `docs/pospay/specs/i18n-2-7-formatting/plan.md` before proceeding. FR-017, FR-018, SC-010.
- [ ] T107 Run `npx tsc --noEmit --incremental false -p .` against `tsconfig.json` for every implementation PR and fix round. Resolve all type errors before review. FR-018, SC-010.
- [ ] T108 Run `npx eslint .` against `eslint.config.mjs` for every implementation PR and fix round. Require zero errors. FR-018, SC-010.
- [ ] T109 Run `npm run validate:migrations` through `package.json` and `scripts/validate-migration-numbers.js` for every implementation PR and fix round. Require a successful result even when no migration is added. FR-018, SC-010.
- [ ] T110 Run `npx jest --ci` using `jest.config.js` for every implementation PR and fix round. Require all suites to pass. Investigate load-sensitive failures, rerun affected suites independently and record both outcomes in the PR without weakening tests. FR-018, SC-010.
- [ ] T111 Verify the completed implementation against `docs/pospay/specs/i18n-2-7-formatting/quickstart.md`, `spec.md`, `plan.md` and `tasks.md`. Record FR/SC coverage, responsive evidence, inventory dispositions and gate results for the exact delivery head. FR-017, FR-018, SC-001, SC-002, SC-003, SC-004, SC-005, SC-006, SC-007, SC-008, SC-009, SC-010.
- [ ] T112 Execute the constitution-compliant read-only review and debate specified by `.specify/memory/constitution.md` and `docs/pospay/PIPELINE.md` for each scoped PR. Record findings, disposition and fixes, rerun T107–T110 after every fix round and respect the applicable round limit. FR-018, SC-011.
- [ ] T113 Have the lead inspect the final diff, confirm no secrets, `.env*` or `graphify-out/`, commit the scoped station artifacts and code, and open the PR against the authorized `pospay` remote under `docs/pospay/PIPELINE.md`. Include actual gate results and any required `Data change` disclosure. FR-017, FR-018, SC-010, SC-011.
- [ ] T114 Have the PM request `@codex review` for heavy PRs, verify CI and findings on the exact head, and merge only after the required checks in `.specify/memory/constitution.md` and `docs/pospay/PIPELINE.md` are green. FR-018, SC-011.
- [ ] T115 Have the ops session record the required read-only post-merge checks of the container, migrations, logs, `/api/health` and `/login`, using `src/app/api/health/route.ts` and `src/app/(auth)/login/page.tsx` as application references. No production mutation is authorized by this task. FR-018, SC-011.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: Begins with the existing specification. T001–T008 must resolve all outstanding planning and governance decisions.
- **Foundational (Phase 2)**: Depends on Phase 1 and blocks all user-story implementation.
- **User Stories (Phases 3–10)**: Depend on the foundation. Money-consuming stories require the completed exact-money contract. Stories relying on existing date-hook compatibility require T031.
- **Polish (Phase 11)**: Final integration depends on all eight stories. Applicable isolation, responsive, gate, review and delivery tasks repeat for every earlier implementation PR.

### User Story Dependencies

| Story | Required predecessors | Integration dependency |
|---|---|---|
| US1 | Phase 2 | None |
| US2 | Phase 2 | None |
| US3 | US1, T031 | Owns inline POS receipt and service pages |
| US4 | US1, T031 | Shared inventory print contracts verified in US7 |
| US5 | US1, T031 | Shared reporting and control ownership coordinated with US6 |
| US6 | US1, T031 | Relative-time consumers use the US2 contract |
| US7 | US1, T031 | T086 follows US3 changes to shared service pages |
| US8 | US1 and Phase 2 temporal contracts | Final same-document parity follows US3 and US7 |

```text
Phase 1
  └── Phase 2
      ├── US1
      └── US2
          └── Shared monetary and date contracts ready
              ├── US3
              ├── US4
              ├── US5
              ├── US6
              ├── US7
              └── US8
                  └── Phase 11 integration and final coverage
```

### Within Each User Story

1. Assign an independent test author and write failing regression tests.
2. Confirm the failures demonstrate the intended behavior.
3. Complete applicable context and data-access changes before presentation integration.
4. Implement shared formatting behavior before migrating consumers.
5. Preserve machine contracts and actual tenant scope.
6. Complete required ui-sdk work alongside the affected screens.
7. Run focused tests and responsive QA.
8. Complete all four mandatory gates before review.
9. Disposition findings and repeat applicable checks.
10. The lead commits logical groups. Implementers never commit.

### Parallel Opportunities

- T003–T005 can proceed together after the specification decisions are settled.
- T009–T012 can proceed together as independent test work.
- T015 and T016 can proceed together after their shared dependencies.
- US1 and US2 test design can proceed in parallel after the foundation.
- Inventory, accounting, shared screens, print and notification work can proceed in separate batches once their shared dependencies are complete.
- T097 and T098 can proceed together.
- T101 and T102 can proceed together after their respective fixture contracts are stable.
- Parallel work must retain separate file ownership. Shared translation files, shared helpers, `src/app/c/[slug]/pos/page.tsx` and live preview entry points require explicit sequencing.

---

## Parallel Example: User Story 1

```text
T018  src/lib/money/__tests__/format.test.ts
T019  src/hooks/__tests__/useCurrency.test.tsx
T020  src/lib/dealership/__tests__/import-currencies-formatting.test.ts
T021  src/i18n/__tests__/money-formatting.test.ts
```

## Parallel Example: User Story 2

```text
T027  src/lib/utils/__tests__/date-format.test.ts
T028  src/hooks/__tests__/useDateFormat.test.tsx
T029  src/components/ui/__tests__/timeline.test.tsx
T030  src/components/account/__tests__/relative-time.test.tsx
```

## Parallel Example: User Story 3

```text
T036  src/app/c/[slug]/sales/__tests__/sales-list-scoped-money.test.tsx
T037  src/app/c/[slug]/pos/__tests__/receipt-i18n.test.tsx
T038  src/components/pos/__tests__/ShiftCloseModal.test.tsx
T039  src/app/c/[slug]/sales/__tests__/formatting.tenant.pglite.test.ts
```

## Parallel Example: User Story 4

```text
T046  src/app/c/[slug]/stock-transfers/__tests__/formatting.test.tsx
T047  src/app/c/[slug]/purchases/__tests__/formatting.test.tsx
T048  src/lib/labels/__tests__/label-formatting.test.ts
T049  src/app/c/[slug]/stock-transfers/__tests__/formatting.tenant.pglite.test.ts
```

## Parallel Example: User Story 5

```text
T055  src/app/c/[slug]/accounting/__tests__/accounting-i18n.test.tsx
T056  src/components/reports/__tests__/report-i18n.test.tsx
T057  src/app/c/[slug]/hr/__tests__/staff-i18n.test.tsx
T058  src/app/c/[slug]/accounting/__tests__/formatting.tenant.pglite.test.ts
```

## Parallel Example: User Story 6

```text
T064  src/components/ui/__tests__/pagination.test.tsx
T065  src/components/workspace/charts/__tests__/BarChart.test.tsx
T066  src/lib/workspace/__tests__/formatting.pglite.test.ts
T067  src/components/chat/__tests__/formatting.test.tsx
T068  src/components/files/__tests__/FileDetailPanel.formatting.test.tsx
```

## Parallel Example: User Story 7

```text
T077  src/components/print/__tests__/templates.test.tsx
T078  src/components/print/__tests__/PrintPreview.test.tsx
T079  src/lib/print/__tests__/print-executor.test.ts
T080  src/components/print/__tests__/receipt-widths.test.tsx
```

## Parallel Example: User Story 8

```text
T087  src/lib/notifications/templates/__tests__/preview-parity.test.ts
T088  src/lib/notifications/__tests__/recipient-locale.test.ts
T089  src/lib/notifications/templates/__tests__/renderer.tenant.pglite.test.ts
T090  src/lib/notifications/__tests__/delivery.test.ts
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete T001–T008.
2. Complete T009–T017.
3. Complete T018–T026.
4. **STOP and VALIDATE** the exact monetary formatting matrix independently.
5. Complete applicable responsive checks, gates and review for the scoped increment.
6. Demonstrate the approved presentation behavior without production mutation.

### Incremental Delivery

1. Deliver 2.7a foundation with deterministic locale, timezone and context behavior.
2. Deliver 2.7b exact currency and 2.7c temporal compatibility.
3. Deliver 2.7d sales, service and POS in separate workflow batches.
4. Deliver 2.7e inventory and purchasing in separate workflow batches.
5. Deliver 2.7f accounting and staff one report family or workflow at a time.
6. Deliver 2.7g shared controls and remaining live screens in scoped batches.
7. Deliver 2.7h print and 2.7i recipient-specific communications.
8. Complete 2.7j final inventory reconciliation and cross-channel validation.
9. Apply the required PR, review, CI and post-merge process to each independently delivered part.

### Parallel Team Strategy

1. The lead owns sequencing, briefs, shared-file assignments and gates.
2. Independent test authors establish regression coverage before implementation.
3. After foundation completion, assign separate workstreams for precise money and temporal presentation.
4. After shared contracts stabilize, assign independent route families to separate implementation batches.
5. Reserve overlapping components, translation files and preview integration points for one owner at a time.
6. Confirm review-family independence before dispatching each batch.
7. The PM coordinates migration numbering if needed, bot review and merge order.

---

## Notes

- Total task count is **115**.
- Setup contains 8 tasks and foundation contains 9 tasks.
- US1 contains 9 tasks, US2 contains 9, US3 contains 10, US4 contains 9, US5 contains 9, US6 contains 13, US7 contains 10 and US8 contains 10.
- Final integration and delivery contain 19 tasks.
- `[P]` denotes independent work after prerequisites are satisfied.
- Story labels map to the derived story table above.
- Every task references applicable FR and SC identifiers.
- Existing verified files and proposed new files are distinguished.
- No task authorizes a new currency policy, schema migration, production write or real notification delivery.
- All checkboxes remain open until execution evidence exists.
