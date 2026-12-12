# Feature Specification: Restaurant POS UI batch

**Feature Branch**: `feat/restaurant-pos-ui-batch`  
**Created**: 2026-12-12  
**Status**: Draft  
**Delivery**: One medium PR  
**Baseline**: `0f5e9aad`, including PR #146 (2.6)

**Input**: Resolve the remaining B10, B11 and B13 findings from `docs/pospay/RESTAURANT_PILOT_READINESS.md`, localize the shell chat accessibility labels and deliver the application document in the correct direction before client JavaScript runs.

## Baseline findings

The following inventory reflects the current source after station 2.6. Historical browser measurements require fresh verification.

| Finding | Current source | Disposition |
|---|---|---|
| B10 cart | `CartPanel.tsx` has an unbounded header, `md:overflow-visible` and a collapsible lines region | Fix |
| Quantity, price, tip | Legacy `FormInput` bypasses the shared SDK `Input` sizing | Fix |
| Summary date | Native date input | Fix |
| Quick cash | Existing 44px height, insufficient width and no wrapping | Fix |
| Open Shift | Native select and buttons use `min-h-11 lg:min-h-0` | Fix |
| Close Shift | Native footer buttons without minimum dimensions | Fix |
| Setup wizard | Active steps and validation use `onboarding` translations | Preserve |
| Warehouse | Default is persisted, but an empty field still displays a sample name | Replace sample |
| Cost center | Default is persisted and placeholder is descriptive | Preserve |
| Setup timezone | `COMMON_TIMEZONES` contains English display labels | Translate |
| Summary breadcrumb | Literal `Selling` | Reuse `nav.labels.selling` |
| Bug report | English modal content, severity captions and local feedback | Translate |
| Cancellation | Built-in fallback translated, restaurant seed strings and stored reasons displayed raw | Fix recognized captions |
| Currency | POS uses codes, daily summary always requests symbols | Align presentation |
| Quick-cash digits | Argument-free `toLocaleString()` depends on browser locale | Fix |
| Chat FAB | Both accessible names are English | Translate |
| Root document | Static `lang="en"` without `dir` | Fix server output |

## User Scenarios & Testing

### US1 — Edit a table bill and reach payment (Priority P1)

A cashier must inspect and correct a restaurant bill on an iPad in landscape orientation.

**Independent test**: Open a dine-in register at 1024×768 with staff selection, eight tables, four cart lines, tips and kitchen actions enabled.

1. **Given** the populated register, **when** it opens, **then** at least one editable cart line and the complete Pay action are visible together.
2. **Given** additional lines, **when** the cashier scrolls through them, **then** every line is reachable and totals and payment remain accessible.
3. **Given** a visible line, **when** the cashier changes its quantity or removes it, **then** the existing callback and totals behavior is preserved.
4. **Given** a phone, **when** switching between Products and Cart, **then** both views remain usable.

### US2 — Operate controls by touch (Priority P1)

A cashier can reliably enter amounts, select a profile, open and close a shift and select a reporting date.

**Independent test**: Exercise the seven B11 control groups at their reported widths.

1. Every affected pointer target measures at least 44×44 CSS pixels below 1280px.
2. Quick-cash choices wrap without overlap, clipping or horizontal page scrolling.
3. Profile selection, disabled states, submission, cancellation and keyboard interaction remain functional.

### US3 — Work in the selected language (Priority P2)

An Arabic-speaking owner or cashier can complete the affected setup, reporting, support and cancellation interactions.

**Independent test**: Render each affected interaction in Arabic and English with identical business data.

1. The active setup wizard retains translated validation and actual saved defaults. Empty warehouse inputs look empty.
2. Known timezone options have localized captions and retain their IANA values.
3. The daily-summary breadcrumb and bug-report dialog use the selected language.
4. Recognized restaurant cancellation reasons have translated captions wherever displayed.
5. Unknown or custom reasons retain their original text. Submission preserves the original reason.
6. Quick-cash amounts use Latin digits regardless of browser language.
7. The POS and daily summary show the same currency convention and precision.

### US4 — Identify the chat action (Priority P2)

A screen-reader user can identify the floating chat action in either language.

**Independent test**: Open the chat menu, close it and verify both accessible names in each locale.

### US5 — Receive the correct document direction (Priority P1)

Arabic application pages arrive with Arabic language and RTL direction before JavaScript executes.

**Independent test**: Inspect the initial HTML response with Arabic, English, missing and invalid locale cookies.

1. `pp_locale=ar` produces `lang="ar" dir="rtl"`.
2. `pp_locale=en` produces `lang="en" dir="ltr"`.
3. Missing or unsupported cookies follow the existing locale-resolution fallback.
4. Public landing pages retain URL-based localization and static rendering.
5. Consecutive requests with different cookies never inherit another request's locale.

## Functional Requirements

- **FR-001** The cart MUST allocate usable space to item lines at 1024×768.
- **FR-002** Totals and payment MUST remain reachable while cart lines scroll independently.
- **FR-003** All B11 targets MUST meet the 44×44px minimum throughout phone and tablet widths.
- **FR-004** Existing shared hit-area improvements MUST be reused without duplicating global rules.
- **FR-005** Touched controls MUST use ui-sdk and retain public props, exports, values and handlers.
- **FR-006** New interface text MUST use existing translation namespaces with complete Arabic and English entries.
- **FR-007** Setup defaults and validation MUST retain their existing persistence behavior.
- **FR-008** Restaurant cancellation localization MUST preserve submitted and stored values.
- **FR-009** Formatting changes MUST preserve tenant currency, monetary precision, calculations and tender values.
- **FR-010** Both chat FAB states MUST expose localized accessible names.
- **FR-011** Application HTML MUST receive server-resolved language and direction.
- **FR-012** The existing boot script and account-preference synchronization MUST remain operational.
- **FR-013** Every changed screen MUST work at 390, 820, 1024 and 1440px in RTL and LTR.
- **FR-014** Pages MUST have no horizontal scrolling. Phone tables retain every column and scroll inside their container.

## Edge Cases

- Empty cart, long item names, many tables, held sales, loyalty, returns and disabled payment.
- Zero tip, fractional quantities, KWD amounts with three decimals and SAR amounts with two.
- Long Arabic labels, multiple profiles, one profile, loading and failed requests.
- A tenant reason named `Other`, an unknown reason and a reason identical to a seeded caption.
- Invalid locale cookies, signed-in account preference without a cookie and landing URLs with conflicting cookies.

## Success Criteria

- **SC-001** All four cart lines can be edited or removed at 1024×768 in both languages.
- **SC-002** Zero undersized targets among the seven B11 control groups at applicable widths.
- **SC-003** Zero horizontal page overflow across all eight width/direction combinations.
- **SC-004** Zero missing translation keys or unintended English interface captions in the scoped Arabic interactions.
- **SC-005** Correct initial application HTML for every locale test case, with no cross-request leakage.
- **SC-006** Existing payment, cancellation, setup and shift submission tests remain green.

## Assumptions and exclusions

- Use the POS currency-code convention in the daily summary for this batch. Broader currency localization remains with station 2.7.
- The cancellation API provides no seed-provenance field. Exact recognized restaurant reason matches are a presentation assumption documented in the plan.
- Exclude B12, kitchen workflow changes, permissions, monetary arithmetic, database changes, inactive setup components and unrelated chat content.
