# Station 2.7 — the execution log

**Phase**: Phase 1 (setup and execution baseline) and Phase 2 (2.7a, the foundation)
**Branch**: `feat/i18n-2-7-formatting`
**Implementation base**: `0efbe97bf46677e557e557ba0ce43348fdca51d2`
**Worktree**: `F:\Dev\Worktrees\POSPAY_NEW\i18n-2-7`
**Date**: 2026-12-12

The planning set of the station stays three files: `spec.md`, `plan.md` and `tasks.md`.
This log, the call-site register and the inventory script are execution evidence and
live outside the station directory.

## T001 — the planning verification

| Artifact | Checked | Result |
|---|---|---|
| `docs/pospay/specs/i18n-2-7-formatting/spec.md` | D1–D6, PM1–PM6, the success criteria SC-001…SC-011 | PASS |
| `docs/pospay/specs/i18n-2-7-formatting/plan.md` | The Phase 1 data model, the formatter contracts, the channel contracts, the Quickstart and the Complexity Tracking | PASS |
| `docs/pospay/specs/i18n-2-7-formatting/tasks.md` | The 117 tasks, the phase order, the dependency graph | PASS |
| `.specify/feature.json` | `feature_directory` is `docs/pospay/specs/i18n-2-7-formatting` — the pre-constitution exception of PM1 | PASS |
| `.specify/memory/constitution.md` | Principles I–VII, version 1.0.0, ratified 2026-12-12 | PASS |
| `docs/pospay/PIPELINE.md` | The delivery stages, the model routing and the review tiers | PASS |

The decision register of the specification is complete: every decision of D1–D6 and PM1–PM6
carries its answer and its authority. The branch and the head are recorded above.

### The decision register as it is applied

| Decision | Where it lands in the foundation |
|---|---|
| D1 (Latin digits, `ar-KW-u-nu-latn`) | `src/i18n/config.ts` keeps the two tags; the factory uses `intlLocaleOf` |
| D2 (printouts, receipts, SMS, email) | The channel of the context; the print and the notification channels arrive with 2.7h and 2.7i |
| D3 (Gregorian only) | Every formatter of the factory asks for `calendar: 'gregory'` |
| D4 (tenant date pattern and clock, language fallback) | `resolveDateFormat` and `resolveTimeFormat` |
| D5 (grouped receipts) | 2.7h |
| D6 (business timezone) | `resolveTimeZone` with the precedence of PM5 |
| PM1 (pre-constitution location) | The station directory is unchanged |
| PM2 (K1, no currency change) | The foundation touches no money calculation; the K1 matrix is recorded under T004 |
| PM3 (non-GCC dealership imports) | `src/lib/dealership/import-currencies.ts` is a read-only exclusion |
| PM4 (interim routing) | Recorded under T002 and under T008 |
| PM5 (timezone precedence) | `resolveTimeZone` |
| PM6 (44 px targets below 1280 px) | No screen is touched by the foundation |

### The seven principles (the planning result, kept apart from the review rounds)

| Principle | Planning result | Note |
|---|---|---|
| I. Tenant Isolation | PASS | The foundation adds no query of its own; the branch zone is read inside the authorized context |
| II. Money Correctness | PASS | No money operation in the foundation; the K1 matrix is unchanged |
| III. Test-Backed Delivery | PASS | The foundation tests were written first and failed before the implementation |
| IV. Migration Discipline | PASS | No schema change, no migration |
| V. Arabic-First, Responsive UI | PASS | Latin digits, Gregorian dates, the tenant settings; no screen is touched |
| VI. Production and Secret Safety | PASS | PGlite only, no `.env*`, no `graphify-out/`, no push |
| VII. Spec-Driven Delivery | DEVIATION — recorded, pending K3 | The interim routing of PM4 |

This is the planning assessment of `plan.md` — Constitution Check. It is not a review
round: the rounds of T112 and T117 record their own result against their own candidate.

## T002 — the implementation brief (PM2, PM3, PM4)

- **K1 (owner item)**: the storage of money stays at scale 3 and the rounding of every
  currency keeps its own minor unit. The foundation changes no money behaviour, and the
  characterization below is the contract the later parts must preserve.
- **PM2**: the six GCC currencies keep their current storage, calculation, display and
  serialization behaviour. A payments ticket opens only if the owner rejects K1.
- **PM3**: `src/lib/dealership/import-currencies.ts` and every caller of it are read-only
  for this station. The call-site register marks them as an exclusion; nothing in the
  foundation imports or changes them. The constitutional-exception backlog ticket stays
  with the PM.
- **PM4**: the implementation and the fixes belong to MiniMax M3.1 Flash
  (`minimax/MiniMax-M3.1-Flash`, high effort) under the pipeline default; the independent
  tests belong to Gemini hydrogen 4; the heavy review belongs to Codex sol
  (`gpt-6.2-sol`, read-only) followed by the independent carbon debate
  (`gemini-4-carbon-high`). The previous assignment of Codex sol to the implementation is
  withdrawn. The deviation of Principle VII is recorded and stays pending K3.

## T003 — the call-site inventory, refreshed

The inventory of the plan was taken with the installed TypeScript parser. The same parser
and the same method run against the implementation base of this log:

```sh
node scripts/inventory-call-sites.js docs/pospay/STATION_2_7_CALL_SITES.md
```

| Expression | The plan | The base | Note |
|---|---:|---:|---|
| `toLocaleString` | 182 | 182 | — |
| `toLocaleDateString` | 161 | 161 | — |
| `toLocaleTimeString` | 34 | 34 | — |
| `Intl.NumberFormat` | 6 | 7 | the new factory of the foundation |
| `Intl.DateTimeFormat` | 11 | 9 | the base moved between the planning inventory and this head |
| `formatDate` | 129 | 129 | — |
| `useDateFormat` | 9 | 9 | — |
| `formatDistanceToNow` | 3 | 3 | — |
| Named helper calls | 141 | 141 | — |
| Direct native calls | 394 | 395 | the new factory of the foundation |

The register itself holds 2,051 occurrences (1,966 outside the tests) with the file, the
line, the expression, the consumer, the semantic type, the channel and the disposition of
every occurrence. The PM3 exclusion is marked in the register. The three original
`formatDistanceToNow` calls are still in `src/components/ui/timeline.tsx` (two) and
`src/components/ui/document-comments.tsx` (one); they belong to 2.7c.

## T004 — the implementation base against the data model

| Field | Source | Verified |
|---|---|---|
| `tenants.dateFormat` | `src/lib/db/schema.ts:322` | `varchar(20)`, not null, default `DD/MM/YYYY` |
| `tenants.timeFormat` | `src/lib/db/schema.ts:323` | `varchar(10)`, not null, default `12h` |
| `tenants.timezone` | `src/lib/db/schema.ts:324` | `varchar(50)`, not null, default `Asia/Kuwait` |
| `branches.timezone` | `src/lib/db/schema.ts:894` | nullable `text` |
| `sales.total` | `src/lib/db/schema.ts:2554` | `numeric(14,3)` |

- `src/lib/branches/timezone.ts` — `isValidTimeZone` refuses an empty value, a numeric
  offset and a zone the runtime does not know. The factory uses it for every candidate.
- `src/lib/branches/report-filter.ts` — `parseBranchParam` and `resolveBranchFilter` keep
  the authorized scope; the station does not change them.
- `src/hooks/useSelectedBranch.ts` — keeps the per-tenant selection; `null` means the
  aggregate. The selected-branch load belongs to T116.
- `src/app/api/pos-daily-summary/route.ts` — keeps `authWithCompany`, `managePOS`,
  `withTenant`, `scopeOf(session)` and `resolveBranchFilter`; the branch zone read belongs
  to T116.
- `src/lib/money/currencies.ts` — six GCC currencies; KWD, BHD and OMR with three minor
  digits, SAR, AED and QAR with two.
- `src/lib/money/money.ts` — `MONEY_STORAGE_SCALE` is 3; `toDbAmount` takes the capacity
  of the column (`integerDigits: 11` for `numeric(14,3)`).
- `src/lib/dealership/import-currencies.ts` — the PM3 exclusion, read-only.

### The K1 contract, measured on the base

```text
currency | toDbAmount('1234.567', { integerDigits: 11 }) | subMoney('1234.567', '0.001')
KWD     | 1234.567 | 1234.566
BHD     | 1234.567 | 1234.566
OMR     | 1234.567 | 1234.566
SAR     | 1234.570 | 1234.57
AED     | 1234.570 | 1234.57
QAR     | 1234.570 | 1234.57
```

This matches `docs/pospay/specs/money-3dp/spec.md` and the matrix of the plan. The
foundation changes none of it.

## T005 — the ui-sdk component inventory

The inventory of the plan is the baseline of the station. Every component that a UI task
of the station touches gets its own row before the batch that touches it. The foundation
touches three components:

| Component | File | SDK equivalent or `none, reason` | Public contract kept |
|---|---|---|---|
| `AppIntlProvider` | `src/components/i18n/AppIntlProvider.tsx` | none, the provider carries the locale and the messages of next-intl and is not a visual primitive | The named async provider export, `children`, the locale resolution and the message delivery |
| `CompanyContextProvider` | `src/components/providers/CompanyContextProvider.tsx` | none, the provider carries the authorized company context and is not a visual primitive | The named provider export, `children`, the `value` fields, `useCompany` and `useCompanyOptional`; `timezone` is added as an optional field |
| `FormattingClockProvider` | `src/components/i18n/FormattingClockProvider.tsx` | none, the provider carries the reference clock of the screen and is not a visual primitive | The named provider export, `referenceTime`, `children` and the `useFormattingClock` hook |

No new visual component is built by the foundation, so no SDK primitive is needed. The
components of the later batches keep the rows of the plan and get their own rows before
they are touched.

## T006 — the ownership of the shared files

| File | Owner |
|---|---|
| `src/i18n/formatting.ts` | the foundation (2.7a) |
| `src/i18n/formatting-server.ts` | the foundation (2.7a) |
| `src/hooks/useFormatting.ts` | the foundation (2.7a) |
| `src/components/i18n/FormattingClockProvider.tsx` | the foundation (2.7a) |
| `src/components/providers/CompanyContextProvider.tsx` | the foundation (2.7a) |
| `src/app/c/[slug]/layout.tsx` | the foundation (2.7a) for the settings of the tenant |
| `src/app/c/[slug]/pos/page.tsx` | 2.7d |
| `src/app/c/[slug]/pos/daily-summary/page.tsx` | 2.7d with T116 |
| `src/app/api/pos-daily-summary/route.ts` | 2.7d with T116 |
| the print entry points (`src/components/print/`, `src/hooks/usePrint.ts`, `src/lib/print/`) | 2.7h |
| the notification paths (`src/lib/notifications/`, `src/app/api/send-notification/`) | 2.7i |

The machine values, the identifiers and the serialized money stay untouched by every part.

## T007 — the validation environment

- **PGlite**: `@electric-sql/pglite` 0.5.16 with `src/lib/db/test-support/replay-migrations.ts`
  (`createMigratedPglite`, `pgliteAsPool`). The pool of the application is mocked, so the
  tests run in-process and never touch a shared database. `db:migrate`, `db:push`,
  `db:seed*` and `drizzle-kit` were never run.
- **Jest**: `jest.config.js` excludes `e2e/`; the unit suites run with
  `npx jest --ci --maxWorkers=4 --testTimeout=60000`.
- **Browser**: `playwright.config.ts` carries the `ui-workflows` project. The scenarios of
  the station run separately from Jest, as the Quickstart of the plan says.
- **Gates**: `npx tsc --noEmit --incremental false -p .`, `npx eslint` on the changed files,
  `npm run validate:migrations`, `npx jest --ci`.

## T008 — the analysis gate

The traceability of the specification, the plan and the tasks was checked: every task of
Phase 2 maps to FR-001…FR-007, FR-014, FR-018 and SC-001, SC-002, SC-003, SC-010; the
data model of the plan and the contracts of the plan are complete; Principles I–VI pass
and Principle VII carries the recorded deviation of PM4.

The independent money-plan critique and the `/speckit-analyze` run belong to the lead
session (the constitution: the lead session runs the commands of the Spec Kit). They are
marked **orchestrator** and are not executed by the implementer.

## Phase 2 — the foundation (2.7a)

### The evidence before the fix

The suites of the foundation were written first and ran against the base without the
implementation:

```text
FAIL src/i18n/__tests__/formatting.test.ts            Cannot find module '../formatting'
FAIL src/i18n/__tests__/formatting-performance.test.ts Cannot find module '../formatting'
FAIL src/hooks/__tests__/useFormatting.test.tsx        Cannot find module '@/components/i18n/FormattingClockProvider'
FAIL src/components/i18n/__tests__/AppIntlProvider.test.tsx  Cannot find module '../FormattingClockProvider'
FAIL src/i18n/__tests__/formatting-context.pglite.test.ts    Cannot find module '../formatting'
PASS src/i18n/__tests__/request-locale.test.ts        (the extension of the existing suite passes before and after)
```

### What the foundation contains

- `src/i18n/formatting.ts` — the pure factory: the context, the validated zone
  precedence of PM5, the ordinary numbers, the Gregorian civil dates, the wall times,
  the instants and the relative times. Every formatter belongs to its context; there is
  no global state.
- `src/i18n/formatting-server.ts` — the request adapter: `getLocale()` of next-intl, the
  settings of the caller, the formatters of the request through the cache of React.
- `src/hooks/useFormatting.ts` — the client adapter: the language of the screen, the
  authorized settings of the company, the clock of the screen, the same formatters while
  the context does not change.
- `src/components/i18n/FormattingClockProvider.tsx` — the clock of the screen, read once
  by the server and hydrated by the client with the same value.
- `src/components/providers/CompanyContextProvider.tsx` and
  `src/app/c/[slug]/layout.tsx` — the authorized zone of the tenant reaches the screen.

The money operations belong to 2.7b: the context carries the currency, the factory does
not format money yet.

### The foundation checkpoint

```sh
npx jest --ci --runInBand --runTestsByPath src/i18n/__tests__/formatting.test.ts src/hooks/__tests__/useFormatting.test.tsx src/i18n/__tests__/request-locale.test.ts src/components/i18n/__tests__/AppIntlProvider.test.tsx src/i18n/__tests__/formatting-context.pglite.test.ts src/i18n/__tests__/formatting-performance.test.ts
```

```text
Test Suites: 6 passed, 6 total
Tests:       84 passed, 84 total
```

The measured counts of the performance suite: the settings reads of one row and of a
hundred rows are equal, the formatter constructions of one row and of a hundred rows are
equal, and a warm operation builds no new formatter. The PGlite suite reads the settings
of two tenants through the production wrapper with explicit tenant predicates; the branch
of the other tenant stays invisible.

## Phase 2 — the review round (2.7a, round 1)

The review of the head `5e68efb2` (read-only) found nine issues: seven of priority P2 and
two of priority P3. The round closes with the fix of all of them, with an assertion of its
own for every defect and the full Jest gate on the result.

### The findings and their fixes

| # | The finding | The fix | The evidence |
|---|---|---|---|
| P2-1 | The request had more than one clock: the provider and the server adapter each built their own, so at the minute boundary one part of a screen read `now` and another `1 minute ago`. | `src/i18n/formatting-clock.ts` holds one epoch per request (the cache of React scopes it to the request). `AppIntlProvider` renews it when the rendering starts and hands it to the screen; `getServerFormatting` reads that epoch instead of building a `new Date()` of its own. | `AppIntlProvider.test.tsx`: the epoch of the adapter is the epoch of the provider, and two groups of settings are measured from it. The clock of the request does not move while the request runs: the test moves the clock of the runtime five minutes forward and the epoch stays. |
| P2-2 | The parsing of a timestamp changed with the device, and accepted a day the calendar does not know (`2023-02-29` became the first of March). | One strict parser, `parseInstant` in `src/i18n/formatting.ts`: the text carries `Z` or an offset, every component of the date and of the time is checked before the moment is built, and the instants and the relative times share it. | `formatting.test.ts`: `2023-02-29T12:30:00Z` is refused, an instant without a zone is refused, an offset is read. `formatting-hydration.test.tsx`: the same screen under `UTC` and under `Asia/Kuwait`, a real hydration without a difference, and the same answer in two processes with two zones of the host. |
| P2-3 | The settings of the layout were not bound to the tenant of the session, and the isolation test did not run the production path. | `src/lib/company/screen-context.ts` is the production loader: the tenant is read with `id = session.user.tenantId` and `slug = slug` inside the tenant transaction, and the membership with `users.tenantId = session.user.tenantId`. The layout keeps its guards of the slug and of the membership. | `formatting-context.pglite.test.ts` runs the production loader with two tenants: the tenant of another slug is null, the membership of another tenant is null. `layout-tenant-binding.test.tsx`: the layout calls the loader with the tenant of the session. |
| P2-4 | An empty date setting took the language fallback away: the layout passed `DD/MM/YYYY` as if it were a choice. | The layout hands the setting over as it is stored, and `resolveDateFormat` and `resolveTimeFormat` let the language decide (D4). | `layout-tenant-binding.test.tsx`: the context of the screen carries the stored value, and the language decides. `useFormatting.test.tsx`: the same from the client adapter. |
| P2-5 | Equivalent numeric inputs gave different results: `1.2345` with two digits was `1.2345` as a text and `1.23` as a number, a blank was a zero, and `+9007199254740993` lost a digit. | The numeric input is checked before it is converted, a signed whole text is read with `BigInt`, the precision of the quantity is applied to the texts and to the numbers alike, and the value keeps its own precision when no precision is asked for. | `formatting.test.ts`: the blank is `-`, the signed whole text keeps every digit, and the precision of the text and of the number is the same. |
| P2-6 | The performance test measured the factory and not the adapter, and the zone of the screen was validated for every row. | The validation of a zone is kept (`KNOWN_ZONES` in `src/i18n/formatting.ts`), and the client adapter resolves the zone once for the screen. The measurement runs through the production path. | `formatting-performance.test.tsx`: one row and a hundred rows build the same formatters, and a hundred rows validate the zone once (100 before the fix). `formatting-context.pglite.test.ts`: the statements of the database are the same for one row and for a hundred rows. |
| P2-7 | The evidence of the regressions was a missing module, and the full Jest gate was not recorded. | Every defect has an assertion of its own, and the full suite is recorded below. | The fail-before run below: 21 assertions fail, one for every defect, and no missing module. |
| P3-8 | The register of the call sites sent the later parts to change the excluded call sites. | The call sites of `formatImportMoney` carry the exclusion of PM3, and the register is refreshed from the head. | `station-call-sites.test.ts`: every row of `formatImportMoney` carries `PM3 exclusion`. The register: `docs/pospay/STATION_2_7_CALL_SITES.md`. |
| P3-9 | The years from `0001` to `0099` were shown with two digits, and the long form showed the twentieth century. | The year is written with four digits, and the long form builds its date with `setUTCFullYear`. | `formatting.test.ts`: `0099-01-02` is `02/01/0099`, and the long form never says `1999`. |

### The fail-before evidence

The sources of the round were put back to the reviewed head `5e68efb2`, the new tests
stayed, and the eight suites of the station ran:

```sh
npx jest --ci --runInBand --no-color --runTestsByPath \
  src/i18n/__tests__/formatting.test.ts \
  src/i18n/__tests__/formatting-hydration.test.tsx \
  src/i18n/__tests__/formatting-performance.test.tsx \
  src/i18n/__tests__/formatting-context.pglite.test.ts \
  src/i18n/__tests__/station-call-sites.test.ts \
  src/hooks/__tests__/useFormatting.test.tsx \
  src/components/i18n/__tests__/AppIntlProvider.test.tsx \
  "src/app/c/[slug]/__tests__/layout-tenant-binding.test.tsx"
```

```text
Test Suites: 7 failed, 1 passed, 8 total
Tests:       21 failed, 98 passed, 119 total
```

The 21 failures are assertions of behaviour, and not a missing module:

```text
● the call-site register of the station › marks every call of the PM3 exclusion as untouched
● Station 2.7: the screen context of a company (PGlite) › never shows the tenant of another slug
● Station 2.7: the screen context of a company (PGlite) › never shows the membership of another tenant
● the hydration of the formatting layer › refuses a moment without a zone in every zone of the host
● the hydration of the formatting layer › reads the same values in two processes with two zones of the host
● the formatting performance through the client adapter › validates the zone of the screen once and not once per row
● the company layout and the identity of the tenant › reads the tenant of the session and not the slug alone
● the company layout and the identity of the tenant › reads the membership inside the tenant of the session
● the company layout and the identity of the tenant › hands the date and the clock over as they are stored
● the company layout and the identity of the tenant › lets the language decide when the stored setting is not a choice
● the Gregorian civil date › writes the years before 1000 with their four digits
● the Gregorian civil date › writes the long form of a year before 1000 without the twentieth century
● the strict instant › refuses a day the calendar does not know
● the strict instant › measures a relative time only from an instant
● integer grouping › keeps every digit of a signed whole text
● integer grouping › never writes a blank as a zero
● quantity precision › applies the precision to a text and to a number alike
● quantity precision › keeps the precision of the value when no precision is asked for
● relative time › refuses a moment that carries no zone
● AppIntlProvider: the locale and the clock of the request › shares its clock with the server adapter of the same request
● AppIntlProvider: the locale and the clock of the request › measures two groups of settings from the same instant
```

The values that were wrong before the fix:

```text
Expected: "02/01/0099"             Received: "02/01/99"
Expected: "-"                      Received: "01/03/2023 3:30 PM"
Expected: "9,007,199,254,740,993" Received: "9,007,199,254,740,992"
Expected: "-"                      Received: "0"
Expected: "1.23"                   Received: "1.2345"
Expected: 1 (the validations)      Received: 100
```

The layout of the defect of the tenant is the same in the two tenants of the PGlite suite:
the row of the tenant of the other slug came back, and the membership of the other tenant
came back as well.

### What the round touched besides the findings

| File | Why |
|---|---|
| `src/lib/branches/scope-coverage.ts` | The new production loader runs a tenant transaction for the system, so it is registered in `SYSTEM_PATH_ALLOWLIST`. The ratchet of station 1.9a (`src/__tests__/branch-scope-ratchet.test.ts`) asks for it. |
| `src/i18n/__fixtures__/hydration-probe.ts` | The probe of the hydration test: it prints what the production module reads, so the test can run it in two processes with two zones of the host. |
| `docs/pospay/STATION_2_7_CALL_SITES.md` | The register of the call sites, refreshed from the head of the round. |

The zone of the branch is still read by the suite of PGlite and not by the production
loader: the loading of the zone of the selected branch belongs to T116, as the plan says.

### The gates of the round

| Gate | Command | Result |
|---|---|---|
| Type check | `npx tsc --noEmit --incremental false -p .` | PASS, no error |
| Lint | `npx eslint` on the changed files and `scripts/inventory-call-sites.js` | PASS, 0 problems |
| Migrations | `npm run validate:migrations` | PASS, 159 files, 0000 to 0158, no duplicate |
| The eight suites of the station | `npx jest --ci --runInBand` on the suites of the station | PASS, 8 suites, 119 tests |
| The full suite of the repository | `npx jest --ci --maxWorkers=4 --testTimeout=60000` | PASS, 614 suites of 618 (4 skipped), 7,465 tests of 7,475 (8 skipped, 2 todo), 1,241 s |

```text
Test Suites: 4 skipped, 614 passed, 614 of 618 total
Tests:       8 skipped, 2 todo, 7465 passed, 7475 total
Snapshots:   0 total
Time:        1241.87 s
Ran all test suites.
```

No schema file and no journal file changed by this round either: `src/lib/db/schema.ts` and
`drizzle/meta/_journal.json` carry no diff of it.

## The gates

| Gate | Command | Result |
|---|---|---|
| Type check | `npx tsc --noEmit --incremental false -p .` | PASS, no error |
| Lint | `npx eslint <the changed files> scripts/inventory-call-sites.js` | PASS, 0 problems |
| Migrations | `npm run validate:migrations` | PASS, 159 files, 0000 to 0158, no duplicate |
| Unit tests | `npx jest --ci --maxWorkers=4 --testTimeout=60000` (the new and the affected suites) | PASS, 35 suites, 260 tests |
| Foundation checkpoint | the six suites of the plan | PASS, 6 suites, 90 tests |
| Review round checkpoint | the eight suites of the station (2.7a, round 1) | PASS, 8 suites, 119 tests |
| Full suite of the round | `npx jest --ci --maxWorkers=4 --testTimeout=60000` | PASS, 614 suites (4 skipped), 7,465 tests (8 skipped, 2 todo) |

No schema file and no journal file changed: `src/lib/db/schema.ts` and
`drizzle/meta/_journal.json` carry no diff of this station.

## The deviations from `tasks.md`

| # | Deviation | Why |
|---|---|---|
| 1 | **T008 is the orchestrator**: the independent money-plan critique and the `/speckit-analyze` run are not executed by the implementer. | The constitution gives the Spec Kit commands to the lead session. The traceability, the principles and the deviations were checked and recorded here. |
| 2 | The relative time uses `Intl.RelativeTimeFormat` and not the translation keys of the account namespace. | The factory is framework independent and has no dictionary. The cutoffs of the account header are kept (a minute, an hour, a day, seven days) and the absolute fallback is the effective civil date. The wording of the account namespace is checked at its consumer in 2.7c. |
| 3 | The language convention of the date pattern is `DD/MM/YYYY` for Arabic and `MM/DD/YYYY` for English; the clock follows the convention of the locale, which is the twelve-hour clock in both languages. | D4 asks for the convention of the language when the tenant has no valid setting. The convention of `Intl` is the one of the locale. |
| 4 | The factory formats no money yet; the context carries the currency. | The money operations belong to 2.7b and to K1. The foundation touches no money calculation. |
| 5 | `scripts/inventory-call-sites.js` was added. | T003 asks for a refresh of the inventory with the TypeScript parser; the script keeps the register reproducible for the reconciliation of 2.7j. It reads only. |
| 6 | The execution log and the call-site register live in `docs/pospay/`. | The station directory holds exactly its three planning files. |
| 7 | The T005 inventory of the foundation holds three components. | The plan's table is the baseline of the station; every component of a later batch gets its own row before that batch touches it. |
| 8 | The foundation adds no new persisted settings read. | The layout already loads the tenant row of the company; the zone of the tenant comes from that row. The PGlite suite therefore covers the reads through the production wrapper and the real schema, and proves that the branch of another tenant stays invisible. |
| 9 | The fail-before evidence of the server adapter was taken by moving the module out of the tree for one run. | The module did not exist at the implementation base; the run records the same failure as the rest of the foundation. |

---

## Phase 3 — US1: exact currency presentation (2.7b)

**Base**: `ab5a2e7a5914a6c39a96d6ecb41dcef3aee3ba88` (the head of 2.7a, review round 1)
**Date**: 2026-12-12
**Story**: US1 (P1) — a cashier reads the correct monetary amount in either language.

### The evidence before the fix

The suites of the currency story were written first and ran against the base,
without the implementation of 2.7b:

```text
FAIL src/lib/money/__tests__/format.test.ts
  ● the low-level Arabic-Indic compatibility of the money formatter › writes the whole fraction in the numbering system it is asked for
    expect(received).toBe(expected) // Object.is equality
    Expected: "١٬٢٣٤٫٥٠٠"
    Received: "١٬٢٣٤٫500"

FAIL src/i18n/__tests__/money-formatting.test.ts
  ● Station 2.7: the money of the formatting layer › writes the exact amount of the matrix of the station
    expect(received).toBe(expected) // Object.is equality
    Expected: "function"
    Received: "undefined"
  ● Station 2.7: the money of the formatting layer › writes the wide amount with every digit a double cannot carry
  ● Station 2.7: the money of the formatting layer › writes the same amount in Arabic and in English
  ● Station 2.7: the money of the formatting layer › writes the prefix of the currency
  ● Station 2.7: the money of the formatting layer › uses the currency of the context and the display scale of that currency
  ● Station 2.7: the money of the formatting layer › rounds at the display scale of the currency, half away from zero
  ● Station 2.7: the money of the formatting layer › writes a zero without a sign
  ● Station 2.7: the money of the formatting layer › writes the authoritative total and the exact balance of a document
  ● Station 2.7: the money of the formatting layer › does not change the amount it is given
  ● Station 2.7: the money of the formatting layer › reads a value it cannot use as the placeholder of the layer
  ● Station 2.7: the measured cost of the money of the formatting layer › builds no new formatter for an amount that is already warm
  ● Station 2.7: the measured cost of the money of the formatting layer › builds the same number of formatters for one amount and for a hundred

FAIL src/i18n/__tests__/formatting-performance.test.tsx
  ● the formatting performance of one and a hundred rows › reads the settings once and builds the same formatters for one and a hundred rows
  ● the formatting performance of one and a hundred rows › builds no new formatter for an operation that is already warm

PASS src/hooks/__tests__/useCurrency.test.tsx
PASS src/lib/utils/__tests__/money-values.test.ts
PASS src/lib/money/__tests__/calculation-precision.test.ts
PASS src/lib/money/__tests__/storage-precision.pglite.test.ts

Test Suites: 3 failed, 3 passed, 6 total
Tests:       15 failed, 104 passed, 119 total
```

Two defects are visible in that run.

1. **The mixed digits of the low-level Arabic-Indic fixture.** The money formatter grouped
   the whole part of the amount in the numbering system it was asked for
   (`١٬٢٣٤`) and appended the fraction as it was written (`500`), so the
   amount mixed two numbering systems. The mandatory fixture of the
   specification asks for `١٬٢٣٤٫٥٠٠`.
2. **The missing money operation of the shared formatting layer.** The factory of the
   foundation formats counts, quantities, percentages, dates, wall times,
   instants and relative times, and no money. The exact amount of a document
   had no presentation of its own in the shared layer, so a screen had to
   reach for a second path.

The three characterization suites pass before the implementation and keep
passing after it: the display policy of the six currencies, the K1 calculation
matrix and the K1 storage matrix are already correct in the base. Station 2.7
asserts no financial behaviour change (owner item K1), so a characterization
that failed here would have been a defect of the test, not of the base.

### What 2.7b contains

- `src/lib/money/format.ts` — the presentation of a money amount. The module now
  holds the resources of a locale (`createMoneyLocale` for a context that owns its
  resources, `moneyLocaleOf` for the callers that share them): the grouping of the
  whole part as a bigint, the decimal separator of the language and the ten digits
  of its numbering system. The fraction is written digit by digit in the same
  numbering system as the whole part, which is what removes the mixed digits of the
  low-level fixture. `formatMoneyPlain`, the parsing of an input, the step of an
  input and every rule of the money module are untouched.
- `src/i18n/formatting.ts` — the money operation of the shared layer
  (`formatMoney`): the currency of the context unless the caller states the
  currency of its own document, the prefix of the currency (the symbol, the code or
  nothing), an explicit precision for the callers that ask for one, and the
  placeholder of the layer for a value that cannot be read. The resources of the
  locale belong to the context and are built when the first amount is shown, so a
  hundred rows share one set of them.
- `src/lib/utils/money-values.ts` — `displayMoney` takes the locale of the
  presentation and hands the exact decimal to the money module. The canonical value
  handling and the exports of the module are untouched.
- `src/hooks/useCurrency.ts` — the hook presents through the shared money module
  and no longer groups by itself. `fCurrency`, `currency` and `currencySymbol`
  keep their signatures, the explicit precision of a caller keeps working, and the
  amount of a KWD keeps its three decimals.
- `src/components/providers/CompanyContextProvider.tsx` and
  `src/app/c/[slug]/layout.tsx` — the language of the screen travels with the
  shared context, so the hook presents the amount in the language of the person.
  The layout reads it with `getLocale()` of next-intl, the same answer the
  translation provider of the request uses.

### The currency checkpoint

```sh
npx jest --ci --runInBand --runTestsByPath src/lib/money/__tests__/format.test.ts src/hooks/__tests__/useCurrency.test.tsx src/lib/utils/__tests__/money-values.test.ts src/lib/money/__tests__/calculation-precision.test.ts src/lib/money/__tests__/storage-precision.pglite.test.ts src/i18n/__tests__/money-formatting.test.ts
```

```text
Test Suites: 6 passed, 6 total
Tests:       119 passed, 119 total
```

The performance fixture of the foundation runs with the money enabled
(`src/i18n/__tests__/formatting-performance.test.tsx`): the settings reads, the
settings requests and the formatter constructions of one row and of a hundred rows
stay equal, and a warm amount builds no new formatter.

### The results of the six currencies, recorded separately

The storage and the computation are the K1 matrix of the specification; the display
is the independent input `1234.566` of the display policy.

| Currency | Storage (`toDbAmount`, scale 3) | Computation (`subMoney`) | Display of `1234.566` |
|---|---|---|---|
| KWD | `1234.567` | `1234.566` | `1,234.566` |
| BHD | `1234.567` | `1234.566` | `1,234.566` |
| OMR | `1234.567` | `1234.566` | `1,234.566` |
| SAR | `1234.570` | `1234.57` | `1,234.57` |
| AED | `1234.570` | `1234.57` | `1,234.57` |
| QAR | `1234.570` | `1234.57` | `1,234.57` |

The storage column is measured against the real column of the schema through PGlite
(`numeric(14,3)` of `suppliers.balance`), with two tenants and an explicit tenant
predicate on every read: the row of the other tenant stays invisible. The
computation column is measured against an independent bigint expectation that never
calls the money module. No financial calculation and no serialization changed, and
no payments ticket opens: the owner has not rejected K1.

### The low-level compatibility fixture

```ts
formatMoney('1234.500', 'KWD', { locale: 'ar-KW-u-nu-arab', symbol: false })
// '١٬٢٣٤٫٥٠٠'
```

The whole part, the decimal separator, the fraction and the trailing zeros are in
the numbering system that was asked for. The production Arabic
(`ar-KW-u-nu-latn`) and the production English write `1,234.500` for the same
amount, and no production switch was added.

### T025 — the PM3 boundary

| Item | Evidence |
|---|---|
| `src/lib/dealership/import-currencies.ts` | unchanged, no line of the scoped diff touches it |
| The callers of the non-GCC import currencies (`src/lib/validation/schemas/vehicles.ts`, `src/lib/dealership/vehicle-imports-server.ts`, `src/lib/dealership/import-tax-calculator.ts`, `src/app/c/[slug]/dealership/imports/new/page.tsx`, `src/app/c/[slug]/dealership/imports/[id]/page.tsx`, `src/app/api/vehicle-imports/[id]/calculate-tax/route.ts`) | unchanged, `git diff --name-only` holds no file of the dealership |
| The calculation, the formatter, the scale and the serialization of those paths | untouched; the station neither approves nor changes them |
| The existing data | untouched; no migration and no schema change of the station |

**The backlog ticket**: `STATION-2.7-PM3-EXCEPTION-01` — the non-GCC dealership
import currency paths are outside Station 2.7 under PM3, and the constitutional
exception that would bring them into a formatting station has to be requested from
the owner through the decision process of the PM. The reference is recorded here and
in T073 and T098; it is a request, not an approval and not a granted exception.

### The gates of 2.7b

| Gate | Command | Result |
|---|---|---|
| Type check | `npx tsc --noEmit --incremental false -p .` | PASS, no error |
| Lint | `npx eslint <the 14 changed files>` | PASS, 0 problems |
| Migrations | `npm run validate:migrations` | PASS, 160 files, 0000 to 0159, no duplicate |
| Currency checkpoint | the six suites of the plan | PASS, 6 suites, 119 tests |
| Affected suites | the money, the i18n, the hooks, the utils, the layout and the PGlite storage suites | PASS, 14 suites, 258 tests |
| Full suite | `npx jest --ci --maxWorkers=4 --testTimeout=60000` | PASS, 640 suites (4 skipped), 7,726 tests (8 skipped, 2 todo) |

### The call-site inventory after 2.7b

The register of T003 is regenerated with
`node scripts/inventory-call-sites.js docs/pospay/STATION_2_7_CALL_SITES.md` at the
end of the station (T098). The refresh against the tree of 2.7b moves the totals
like this:

| Expression | The base of T003 | After 2.7b | Why |
|---|---:|---:|---|
| `Intl.NumberFormat` | 7 | 7 | the hook loses its own grouping formatter (-1) and the money module holds the resources of a locale instead (+1) |
| `formatMoney` | 44 | 95 | the new suites of the currency story call the formatter of the money module |
| `fCurrency` | 7 | 22 | the new assertions of the hook |
| `displayMoney` | 659 | 669 | the new assertions of the screen helper |

No call site of a screen changed, and the PM3 exclusion keeps its own count.

### The deviations of 2.7b from `tasks.md`

| # | Deviation | Why |
|---|---|---|
| 10 | The money operation of the formatting layer is looked up at runtime in the new suites. | The suites are written before the implementation, and the lookup turns a missing operation into a real assertion failure instead of a compile error. The suites read the operation of the context exactly as a caller does. |
| 11 | The shared company context carries the language of the screen, and the tenant layout reads it with `getLocale()`. | The hook presents the amount in the language of the person. The hook may not read next-intl directly: more than a hundred components call it, and many of their unit tests render the component without the translation provider. The context is the place the foundation already put the zone of the tenant. |
| 12 | `src/app/c/[slug]/__tests__/layout-tenant-binding.test.tsx` mocks `next-intl/server`. | The layout reads the language of the request for the shared context. The existing assertions of the suite are kept. |
| 13 | The characterization suites of the display policy, the K1 calculation matrix and the K1 storage matrix pass before the implementation. | The plan allows a characterization of an already-correct contract to pass at first (plan — Quickstart, 2. Establish failing regression evidence). They are kept as the guard of the K1 contract for the rest of the station. |
| 14 | No production caller suppresses the digits of a KWD amount today, so no caller was migrated for that reason. | The hook presents the currency's own decimals (three for KWD), and no caller of `fCurrency` or `displayMoney` asks for another precision: `fCurrency` is called without a second argument everywhere outside its own test. The explicit precision of a caller is a legitimate compatibility contract and is kept. |

## Phase 3 — the review round (2.7b, round 1)

The review of `173037e7` (parent `ab5a2e7a`, tree `d7a60cfb`) returned NOT READY
with four findings. The red suite of the round was committed first (`39497264`,
`src/i18n/__tests__/review-2-7b-red.test.tsx`); it fails on `173037e7` and passes
after the fixes below, without a change to its assertions.

### The fail-before evidence

`npx jest --ci --maxWorkers=4 --testTimeout=60000 src/i18n/__tests__/review-2-7b-red.test.tsx`
on `173037e7` — 1 suite, 4 tests, **4 failed**, all of them assertion failures:

| # | Assertion | Expected | Received |
|---|---|---|---|
| 1 | `displayMoney(1.2344999, 'KWD')` | `"1.234"` | `"1.235"` |
| 1 | `fCurrency(1.2344999)` | contains `"1.234"` | `"د.ك 1.235"` |
| 3 | `createFormatting(CONTEXT).formatMoney('')` | `"-"` | `"KWD 0.000"` |
| 2 | one row against a hundred rows through `useFormatting` | `3` | `300` |

The double rounding is on the parent `ab5a2e7a` as well: `displayMoney` and
`fCurrency` both hand a number to `toAmountText`, whose `toFixed(6)` writes
`1.2344999` as `1.2345` before the currency rounds at its own decimals. The
assertion of the red suite therefore fails on the parent because of the displayed
digits, and not because an operation is missing.

The two assertions of finding 4 were checked against the wiring itself: with the
`locale` of the layout context removed, the layout suite fails with
`Expected: "ar" / Received: undefined`; with `locale: tag` removed from the call of
`fCurrency`, the hook suite fails with
`Expected: "1234.500", "KWD", ObjectContaining {"locale": "ar-KW-u-nu-latn"}` against
`Received: "1234.500", "KWD", {"decimals": undefined, "symbol": true}`. Both files were
restored after the check.

### The findings and their fixes

| # | Finding | Change | Files |
|---|---|---|---|
| 1 | A float amount is rounded twice (`toFixed(6)`, then the currency), so `1.2344999` KWD shows `1.235`. | A new `displayAmount()` reads the amount without rounding it: a decimal text is handed over as it is, and a number loses only the noise below the fifteenth significant digit — the width the money module still reads exactly. `displayMoney` and `fCurrency` read their amount with it, so the only rounding of an amount is the one of the presentation. `toAmountText` is untouched, and with it the calculation, the storage, the parsing and the serialization. | `src/lib/utils/money-values.ts`, `src/hooks/useCurrency.ts` |
| 2 | The number formatters grow with the rows: one row built 3 `Intl.NumberFormat` and a hundred rows built 300, because every row builds its own context and its own money resources. | `createFormatting` reads the resources of its language from the bounded locale cache of the money module (`moneyLocaleOf`) instead of building a set of its own. The red suite measures one row against a hundred through the real `useFormatting` hook. | `src/i18n/formatting.ts` |
| 3 | `formatMoney('')` of the factory showed `0.000` KWD, while `formatMoney(null)` showed `-`. | The factory treats an empty string as a value that is not there, like `null` and `undefined`. The legacy helpers of the money module keep reading an empty value as zero (`formatMoney('', 'KWD')` is still `KWD 0.000`). | `src/i18n/formatting.ts` |
| 4 | The suites could pass with the locale wiring removed: the layout suite returned `ar` from the mock without reading the value that reached the context, and the hook suite compared the same text in Arabic and in English. | The layout suite reads the language of the request (`ar`, then `en`) all the way to the value of `CompanyContextProvider`. The hook suite asserts the locale tag handed to the money module after the language switches on the same hook instance (`ar-KW-u-nu-latn`, then `en-US`). | `src/app/c/[slug]/__tests__/layout-tenant-binding.test.tsx`, `src/hooks/__tests__/useCurrency.test.tsx` |

### What the round changed in the suites that were already there

Finding 2 moves the money resources from the context to the process, so two
baselines of the measured cost no longer describe the layer:

| Suite | Before | Now |
|---|---|---|
| `money-formatting.test.ts` — "builds no new formatter for an amount that is already warm" | `expect(warm).toBeGreaterThan(0)`: every context built resources of its own. | The assertion of the hundred further amounts is kept. The `> 0` baseline is dropped, because a language the process already presented builds nothing, and a new test asserts the invariant of the finding: a second context of the same language builds `0` formatters. |
| `formatting-performance.test.tsx` — "reads the settings once and builds the same formatters for one and a hundred rows" | 11 constructions against 8 once the resources are shared, because the first context paid for them. | The suite warms the money resources before the two measurements, so both sides measure the same state and the equality is the same assertion as before. |

### The gates of the round

| Gate | Command | Result |
|---|---|---|
| Type check | `npx tsc --noEmit --incremental false -p .` | PASS, no error |
| Lint | `npx eslint` on the 7 changed files | PASS, 0 problems |
| Affected suites | `npx jest --ci --maxWorkers=4 --testTimeout=60000 src/i18n src/lib/money src/hooks src/lib/utils src/app/c` | PASS, 106 suites, 958 tests |

No schema, migration or journal file is touched by the round, and no call site of
a screen changed.

## Phase 3 — the review round (2.7b, round 4)
---

## Phase 4 — US2: dates and activity (2.7c)

**Base**: `74cdf63d53463eba41ec24575ec414b935a1d606` (the head of 2.7b after the K3 amendment)
**Branch**: `feat/i18n-2-7-formatting`
**Worktree**: `F:\Dev\Worktrees\POSPAY_NEW\i18n-2-7`
**Date**: 2026-12-12
**Story**: US2 (P1) — a user reads the Gregorian business dates, the appointment times and the relative activity in the language of the screen and in the zone of the business.

The part builds on the foundation of 2.7a (`src/i18n/formatting.ts`, `src/hooks/useFormatting.ts`, `src/i18n/formatting-server.ts`) and on the currency work of 2.7b. It touches no money behaviour (K1 is unchanged), no migration and no schema.

### The evidence before the fix

The six suites of the story were written first and ran against the base without the implementation:

```sh
npx jest --ci --maxWorkers=4 --testTimeout=60000 --runTestsByPath \
  src/lib/utils/__tests__/date-format.test.ts \
  src/hooks/__tests__/useDateFormat.test.tsx \
  src/components/account/__tests__/relative-time.test.tsx \
  src/components/ui/__tests__/timeline.test.tsx \
  src/components/ui/__tests__/document-comments.test.tsx \
  src/components/notifications/__tests__/NotificationLogTable.test.tsx
```

```text
Test Suites: 6 failed, 6 total
Tests:       28 failed, 31 passed, 59 total
```

The failures are real assertion failures of the behaviour, not compile errors. The new exports of `src/lib/utils/date-format.ts` are read at runtime, so a missing one is an assertion failure and not a type error (the precedent of 2.7b, deviation 10).

| Suite | Assertion | Expected | Received |
|---|---|---|---|
| `date-format.test.ts` | the shared exports of the module | `"function"` | `"undefined"` |
| `date-format.test.ts` | `formatTenantDate('2023-02-29', 'DD/MM/YYYY')` (the day that never was) | `"-"` | `"01/03/2023"` |
| `date-format.test.ts` | `formatTenantDate('2026-01-02', 'nonsense', { locale: 'en' })` (the fallback of the language) | `"01/02/2026"` | `"02/01/2026"` |
| `date-format.test.ts` | `formatTenantDateTime('09:05', 'DD/MM/YYYY', '24h')` (the wall time) | `"09:05"` | `"-"` |
| `date-format.test.ts` | `formatTenantInstant(...)` and `resolveEffectiveTimeZone(...)` | the functions | `TypeError: … is not a function` |
| `relative-time.test.tsx` | the absolute fallback after seven days | `"01/02/2026"` | `"1/2/2026"` |
| `relative-time.test.tsx` | the absolute fallback in Arabic | `"02/01/2026"` | `"2‏/1‏/2026"` |
| `relative-time.test.tsx` | the list that states no moment (`expect(...).not.toThrow()`) | no throw | `TypeError: Cannot read properties of undefined (reading 'getTime')` |
| `useDateFormat.test.tsx` | the day period in Arabic | `"ص"` | `"02/01/2026 12:05 AM"` |
| `useDateFormat.test.tsx` | the instant in the zone of the tenant (`UTC`), not in the zone of the machine (Kuwait) | `"01/01/2026 21:05"` | `"02/01/2026 00:05"` |
| `timeline.test.tsx` | the past, the future, the moment that is now, the value that cannot be read | `"3 minutes ago"`, `"in 3 minutes"`, `"now"`, `"-"` | no element with the text (the old path reads the wall clock and writes `"about 11 months ago"`) |
| `timeline.test.tsx` | the relative time in Arabic | `"قبل 3 دقائق"` | no element with the text |
| `timeline.test.tsx` | one reference for the whole list | the text does not move | the text moves with the wall clock |
| `document-comments.test.tsx` | the relative time of the comments in Arabic | `"قبل 3 دقائق"` | no element with the text |
| `NotificationLogTable.test.tsx` | the unit of the shared policy | `"1 day ago"` | no element with the text (`"about 1 day ago"`) |

### The tasks of the part

| Task | State | Evidence |
|---|---|---|
| T027 | done | `src/lib/utils/__tests__/date-format.test.ts` (new, 22 tests): the five patterns, the two clocks, the fallback of the language, the leap day, the invalid values, the civil date, the wall time, the stored business date and time, the instant, the four levels of the zone precedence of PM5, and the operational helpers (`isToday`, `isPast`, `isFuture`, `startOfDay`, `endOfDay`, `formatDuration`) with their meaning. |
| T028 | done | `src/hooks/__tests__/useDateFormat.test.tsx` (new, 6 tests): `fDate`, `fDateTime`, the public fields `dateFormat` and `timeFormat`, the month and the day period in the language of the screen, a change of the tenant settings on the same route, the zone of the tenant against the zone of the machine, and the same values on the client and on the server (the server adapter `getServerFormatting` against the hook). |
| T029 | done | `src/components/ui/__tests__/timeline.test.tsx` (5 tests added) and `src/components/ui/__tests__/document-comments.test.tsx` (2 tests added): three minutes past, three minutes future, the moment that is now, a value that cannot be read, the fixed reference of the list, the machine-readable timestamp of the item, the Arabic wording, and the path of the activity list. The existing assertions of both files are kept. |
| T030 | done | `src/components/account/__tests__/relative-time.test.tsx` (new, 4 tests) and `src/components/notifications/__tests__/NotificationLogTable.test.tsx` (3 tests added): the units of the header, the exact seven-day fallback, the language of the screen and one clock for the list. |
| T031 | done | `src/lib/utils/date-format.ts` presents the tenant pattern through the shared layer: `formatTenantDate`, `formatTenantDateTime` and the new `formatTenantInstant` build a context of `src/i18n/formatting.ts` (the pattern, the clock, the language, the effective zone of PM5 through `resolveEffectiveTimeZone`), and the operational helpers keep their meaning and their signatures. `src/hooks/useDateFormat.ts` reads the same context and keeps `fDate`, `fDateTime`, `dateFormat` and `timeFormat`. |
| T032 | done | The three original `formatDistanceToNow` calls are gone: `src/components/ui/document-comments.tsx` and `src/components/ui/timeline.tsx` (the timeline and the activity list) read the shared relative time, one context and one moment per list. The machine-readable `datetime` of the item of the timeline is kept. |
| T033 | done | `src/app/c/[slug]/activity-log/page.tsx` reads the shared context: the rows are measured from the reference of the page and the absolute moment of a row is read in the effective zone of the tenant. The `useFormatter` of next-intl is gone from the page. |
| T034 | done | `src/components/account/relative-time.ts` keeps the words and the cutoffs of the account namespace and reads the absolute fallback through the shared layer; the moment of the list is now optional and falls back to the clock of the screen. `src/components/account/MessageDropdown.tsx`, `src/components/account/NotificationDropdown.tsx` and `src/components/notifications/NotificationLogTable.tsx` read the shared reference (the log table drops `date-fns` and its own calendar map). |
| T035 | done | `src/` holds **zero** `formatDistanceToNow` and zero `formatDistance` calls. The six suites of the part pass, and the matrix of the invalid zone is checked candidate by candidate in `date-format.test.ts` and in `src/i18n/__tests__/formatting.test.ts`. |

### The regression the full run found

The full run of the suite found one screen that the six suites of the part did not cover: the dashboard of the tenant showed the expiry date of an item as the placeholder of the layer.

```text
FAIL src/app/c/[slug]/dashboard/__tests__/page.test.tsx
  ● DashboardPage › fetches expiring items for supermarket and renders alerts, SKUs, formatted dates, count badge, and View all link
    TestingLibraryElementError: Unable to find an element with the text: 03/12/2026.
```

The cause was the shape of the stored value, not the zone. The tenant stores the date and the time of its business without a zone (`expiryDate` is `2026-12-03T12:00:00`), and the shared layer accepted only three shapes: a civil date (`2026-12-03`), a wall time (`12:00`) and an instant (a value with `Z` or an offset). A stored business date and time was none of them, so it read as the placeholder.

The shared layer now reads that shape as what it is — a calendar day and a wall time of the business, without a zone (decision D3: the stored business dates keep their day):

| Value | Before | Now |
|---|---|---|
| `formatCivilDate('2026-12-03T12:00:00')` | `"-"` | `"03/12/2026"` (the pattern of the tenant) |
| `formatDateTime('2026-12-03T12:00:00')` | `"-"` | `"03/12/2026 12:00"` (the clock of the tenant) |
| `formatCivilDate('2026-12-03T12:00:00', { style: 'long' })` | `"-"` | `"3 ديسمبر 2026"` (the name of the month) |

The value keeps its day and its hour whatever the zone of the reader is, and the instant path stays strict: a value without a zone is not an instant, and `formatInstant` still refuses it. The regression is covered by a new assertion in `src/lib/utils/__tests__/date-format.test.ts`.

### The ui-sdk inventory of the part

| Component | File | SDK equivalent or `none, reason` | Public contract kept |
|---|---|---|---|
| `Timeline` | `src/components/ui/timeline.tsx` | `@ui-sdk/react/timeline`, retained and verified | The named export, `TimelineProps`, the item data, the order, the maximum of items and the callbacks |
| `ActivityFeed` | `src/components/ui/timeline.tsx` | `@ui-sdk/react/timeline` for the timeline presentation | The named export, `ActivityFeedProps`, the item data, the order and the callbacks |
| `ActivityList` | `src/components/ui/timeline.tsx` | `@ui-sdk/react/timeline` for the chronological rows, and `@ui-sdk/react/button` for the action of the list | The named export, `ActivityListProps`, `items`, `className`, `maxItems` and the semantics of the list |
| `DocumentCommentsAndActivity` | `src/components/ui/document-comments.tsx` | `@ui-sdk/react/input` and `@ui-sdk/react/button` through the local wrappers (already SDK-backed), `@ui-sdk/react/timeline` for the activity. The tabs keep two independent SDK buttons: the `Tabs` primitive of the SDK offers **one** tab stop with the arrow keys, and the plan asks for the keyboard behaviour to be preserved | The named export, `documentType`, `documentId`, `entityType`, the comment actions, the selection of the activity and the realtime updates |
| `NotificationLogTable` | `src/components/notifications/NotificationLogTable.tsx` | none, the installed SDK has no semantic notification data table. The buttons and the input of the screen are the SDK-backed local wrappers | The named export, `channel`, the filtering, the paging, the export and the columns of the table |
| `ActivityLogPage` | `src/app/c/[slug]/activity-log/page.tsx` | none, the route owns the log of the activity and the paging of the screen. The buttons and the inputs are the SDK-backed local wrappers | The default export, the filters, the paging, the export and the rows of the log |
| `useRelativeTime` | `src/components/account/relative-time.ts` | none, a hook and not a visual primitive | The named export, the signature `(date, now?)` and the words of the account namespace |
| `MessageDropdown`, `NotificationDropdown` | `src/components/account/` | none, the buttons of the header of the account are native elements of that header; the part touches only the clock of the list | The named exports, the props, the actions and the markup of the dropdowns |

No new component is built by the part, so no new primitive is needed. The touch targets of the touched controls keep the `min-h-[44px] xl:min-h-0` rule, and the table of the log of the notifications keeps its `overflow-x-auto` box, so the columns scroll inside it.

### The translations

No key was added, removed or changed. The part reads the words that already exist (`account.common.time.*`, `ui.timeline.*`, `ui.comments.*`, `notificationSettings.logs.*`), and the two files of every namespace stay identical in their key sets. `messages/ar/common.json`, `messages/en/common.json`, `messages/ar/nav.json` and `messages/en/nav.json` carry no diff.

### The gates of the part

| Gate | Command | Result |
|---|---|---|
| Type check | `npx tsc --noEmit --incremental false -p .` | PASS, no error |
| Lint | `npx eslint` on the 16 changed files (one batch of 60) | PASS, 0 problems |
| Migrations | `npm run validate:migrations` | PASS, 160 files, 0000 to 0159, no duplicate |
| The suites of the part | the six suites of T027–T030 | PASS, 6 suites, 62 tests |
| The suites of the part and the screens of the date hook | the six suites plus `work-orders/[id]/__tests__/background-refresh.test.tsx` | PASS, 7 suites, 76 tests |
| The affected areas | `src/i18n src/hooks src/lib/utils src/components/ui src/components/account src/components/notifications` | PASS, 78 suites, 834 tests |
| The screens of the date hook | the work orders, the sales, the layaways, the accounting, the customers, the dashboard, the modals and the activity log | PASS, 13 suites, 51 tests (1 todo) |
| Full suite | `npx jest --ci --maxWorkers=2 --testTimeout=60000 src/app src/lib src/components src/hooks src/i18n` and `… scripts` | PASS, 616 suites (1 skipped), 7,519 tests (3 skipped, 2 todo) |

No schema file and no journal file changed: `src/lib/db/schema.ts` and `drizzle/meta/_journal.json` carry no diff, and `db:migrate`, `db:push`, `db:seed*` and `drizzle-kit` were never run.

### The deviations of the part from `tasks.md`

| # | Deviation | Why |
|---|---|---|
| 15 | The new exports of `src/lib/utils/date-format.ts` are read at runtime in the suite of T027. | The suites are written before the implementation, and the runtime lookup turns a missing export into a real assertion failure instead of a compile error (the precedent of 2.7b, deviation 10). |
| 16 | The legacy exports of `src/lib/utils/date-format.ts` (`formatDate`, `formatTime`, `formatDateTime`, `formatRelativeTime`) keep their present behaviour: the zone of the machine and English. | Their callers are the remaining screens of the station (part 2.7g, US6). Changing them here would change the screens this part does not own, and the plan keeps the call-site reconciliation for the last part of the station. The presentation of the tenant (`formatTenantDate`, `formatTenantDateTime`, `formatTenantInstant`) and the hook read through the shared layer already. |
| 17 | `useDateFormat` reads the language and the settings of the tenant from the shared company context instead of from `next-intl`. | The screens that call the hook do not all carry the translation provider, and their unit tests render them without it: the work-order screen failed with the next-intl path. This is the pattern of the money hook of 2.7b (deviation 11): the context of the tenant is the place the station put the language of the screen. The client and the server still read the same value (the layout reads it with `getLocale()`). |
| 18 | The relative time of the log of the notifications uses a second ladder (a minute, an hour, a day, a month, a year). | The log read the ladder of `date-fns`, which reaches the months and the years. The shared layer keeps one implementation of the relative time and takes the ladder of the surface, so the cutoffs of the log stay the ones it had. |
| 19 | The absolute fallback of the header of the account writes the pattern of the shared layer (`01/02/2026`), and not the short form of `toLocaleDateString` (`1/2/2026`). | The fallback is now read through the shared layer, so it carries the pattern of the language and the zone of the presentation. The wording of the header and its cutoffs are unchanged. |
| 20 | The tabs of `DocumentCommentsAndActivity` keep two independent buttons and two tab stops. | The `Tabs` primitive of the installed SDK offers one tab stop and the arrow keys between the tabs. The plan asks for the keyboard behaviour and the accessible names to be preserved, and the existing suite asserts the two tab stops, the click, `Enter` and `Space`. |
| 21 | The rows of the activity list of the activity of a document and the rows of the log of the notifications read their own relative time; the machine-readable timestamp of the timeline is kept. | FR-007 and FR-014: the machine values stay machine values, and only the presentation moves to the shared layer. |
| 22 | The shared factory of `src/i18n/formatting.ts` reads a stored business date and time (a value without a zone) as a calendar day and a wall time. | The full run of the suite found the dashboard reading the expiry date of an item as the placeholder. The tenant stores that value without a zone, and decision D3 asks the stored business dates to keep their day. The file belongs to the foundation, and the currency part of the station (2.7b) changed it in the same way for the money operation. |

The candidate of the round is `2d3ef38c` (parent `74cdf63d`). The read-only Codex
review of that candidate returned **NOT READY**; its findings are the input of
round 5.

### What the round changed

| Change | Files |
|---|---|
| `displayAmount` drops the representation noise of a float below the twelfth decimal, so the presentation rounds an amount once | `src/lib/utils/money-values.ts` |
| The factory reads a number the way the screen helpers do (`0.1 + 0.2` is `KWD 0.300`, not the placeholder) | `src/i18n/formatting.ts` |
| The clock of the screen follows the navigation, and the clock outside a React request is renewed | `src/components/i18n/FormattingClockProvider.tsx`, `src/i18n/formatting-clock.ts` |
| The language decides the clock of an empty or unknown tenant setting (12h) | `src/i18n/formatting.ts` |
| Fourteen screens compute their money with the money module | the fourteen screens of the candidate |

### The owner's decision after the review (card of 2026-12-12)

The money of the fourteen screens is **reverted**: the screens compute their amounts
the way `pospay/main` computes them, and the screen money moves to a later part of
the station. `displayAmount`, the factory number input, the clock and the 12h default
stay. `git diff 74cdf63d -- src/app src/components` holds no screen, so the fourteen
files are byte-identical to `74cdf63d` again.

### The gates of the round

| Gate | Command | Result |
|---|---|---|
| Full suite | `npx jest --ci --maxWorkers=4 --testTimeout=60000` | PASS, 644 passed, 4 skipped, 0 failed — the result of the round-4 report, as quoted by the read-only review of the candidate |
| Targeted suites | 50 tests run by the read-only reviewer | PASS |

`src/app/c/[slug]/pos/__tests__/performers-cart.test.tsx` **failed once under load** in
the full run of the round and **passed when it was run alone**. Both outcomes are
recorded here under T110; the suite is unchanged and nothing was weakened to make a
run pass.

### The findings of the review and their disposition

| # | Finding | Disposition |
|---|---|---|
| P1 (a) | The recipe cost preview differs from the server, and a waste of `100%` throws while the screen renders | Reverted with the screens; the screen money moves to a later part |
| P1 (b) | The sales screen posts `1.173` while the server sums the rounded lines to `1.174` and refuses the invoice | Investigated in round 5: pre-existing on `pospay/main`, see below |
| P2 | `displayAmount` reads a product of large floats one fil under the decimal product, and reads `1.2344999999999997` as `1.235` | Accepted as the documented limits of the display rule (owner card 2026-12-12); stated in `review-2-7b-round4.test.tsx` |
| P2 (bot) | The clock of the screen does not follow a query-only navigation | Fixed in round 5 |
| P2 (bot) | Every row of a list builds its own `Intl` instances for counts and dates | Fixed in round 5 |
| P3 | The plan still said "interim K3", and this log had no round-4 result | Fixed in round 5 |





## Station 2.7b — review round 5 (owner card 2026-12-12)

- Head after round 5 fix: 887234b3; follow-up fix: displayAmount keeps the shortest text of an integer (Codex round 5 P2: 1000000000000000100 displayed ...128), and the K3 status wording in spec.md and tasks.md.
- Gates on 887234b3: tsc PASS; eslint on changed files PASS; validate:migrations PASS (160 files); full jest 646 suites passed, 4 skipped, 0 failed (1211 s).
- Debate: Fable 5.2 (owner card 2026-12-12, carbon unavailable).
- Accepted display-rule limits (owner card): 1 fils at large float products; 1.2344999999999997 shows 1.235.
- Screen money math moved to 2.7d/2.7e/2.7f; sales/[id] client total mismatch is pre-existing on main and belongs to 2.7d.

## Phase 5 — US3: sales, service and POS (2.7d)

> The part covers the tasks T036–T045 and T116. The review, the commit and the pull request are the orchestrator's steps and are not run here.

### The evidence before the fix

The part is written tests first. Two suites are new, and the other suites of the part are the ones that were already there, extended with the assertions of the presentation.

| Suite | What it proves | Before the implementation | After |
|---|---|---|---|
| `src/app/c/[slug]/pos/daily-summary/__tests__/formatting.test.tsx` (new, 8 tests) | the instants of the shift of the daily summary in the zone of the authorized branch, the clock of the tenant, the day period of the language, the change of the branch, the answer that arrives late and the invalid zone | 7 of 8 failed with a real assertion failure | PASS, 8 tests |
| `src/app/api/pos-daily-summary/__tests__/route.timezone.pglite.test.ts` (new, 12 tests) | the read of `branches.timezone` by the handler, the predicate of the tenant, the branch that is out of scope, the candidate that is null or invalid and the count of the reads | 4 of 12 failed with a real assertion failure | PASS, 12 tests |
| `src/app/c/[slug]/sales/__tests__/formatting.tenant.pglite.test.ts` (new, 6 tests) | the separation of two tenants, the scope of `sales.branchId`, the capacity of `numeric(14,3)` and the values that are stored | a characterization suite: 6 passed before and after | PASS, 6 tests |
| `src/app/c/[slug]/pos/__tests__/receipt-i18n.test.tsx` (extended, 26 tests) | the date, the grouped money at 58 mm and 80 mm, the largest sale of the storage, the sale of a hundred lines and the language that changes while the sale is read | 2 of 26 failed with a real assertion failure | PASS, 26 tests |
| `src/app/c/[slug]/sales/__tests__/sales-list-scoped-money.test.tsx` (extended, 6 tests) | the date, the exact money, the sign of the refund and the identifiers of the row of the sale | 2 of 6 failed with a real assertion failure | PASS, 6 tests |
| `src/app/c/[slug]/layaways/__tests__/sales-i18n.test.tsx` (extended, 8 tests) | the dates of the layaway, the exact money and the identifiers | 1 of 8 failed with a real assertion failure | PASS, 8 tests |
| `src/components/pos/__tests__/CartPanel.test.tsx` (extended, 8 tests) | the weight of a weighed line and the core charge of a line | 1 of 8 failed with a real assertion failure | PASS, 8 tests |
| `src/components/pos/__tests__/ShiftCloseModal.test.tsx` (extended, 4 tests) | the opening time of the shift in the clock and the zone of the tenant | 2 of 4 failed with a real assertion failure | PASS, 4 tests |
| `src/components/pos/__tests__/POSPaymentModal.test.tsx` (extended, 24 tests) | the exact money of the payment and of the refund | a characterization suite: 24 passed before and after | PASS, 24 tests |

The two new suites and the extended suites were run against the implementation of the base (the files of `HEAD`, before the migration of the part) to take the evidence of the failure. The files were put back after every run, and the diff of the working tree carries the migration of the part and nothing else.

The failure of the daily summary, before the implementation (the branch of `Asia/Kuwait`, the tenant of `UTC`, the host of `Asia/Kuwait`):

```text
FAIL src/app/c/[slug]/pos/daily-summary/__tests__/formatting.test.tsx
  ● The shift instants of the daily summary (T038) › reads the opening and the closing instant in the zone of the authorized branch
    Unable to find an element with the text: /02\/01\/2026 00:05 - 02\/01\/2026 02:30/.
  ● The shift instants of the daily summary (T038) › writes the localized day period of the language of the screen under the 12h clock
    Unable to find an element with the text: /02\/01\/2026 12:05 ص - 02\/01\/2026 2:30 ص/.
  ● The shift instants of the daily summary (T038) › falls back to the zone of the tenant when the selection is every branch
    Unable to find an element with the text: /01\/01\/2026 21:05 - 01\/01\/2026 23:30/.
  ● The shift instants of the daily summary (T038) › falls back to the zone of the tenant when the branch zone is invalid
    Unable to find an element with the text: /01\/01\/2026 21:05 - 01\/01\/2026 23:30/.
  ● The shift instants of the daily summary (T038) › reloads the summary and the zone of the branch together when the branch changes
    Unable to find an element with the text: /02\/01\/2026 00:05 - 02\/01\/2026 02:30/.
  ● The shift instants of the daily summary (T038) › keeps the candidate of the previous branch out of the screen while the new one is loading
    Unable to find an element with the text: /02\/01\/2026 00:05 - 02\/01\/2026 02:30/.
  ● The shift instants of the daily summary (T038) › ignores the answer of a superseded request
    Unable to find an element with the text: /02\/01\/2026 06:05 - 02\/01\/2026 08:30/.
Test Suites: 1 failed, 1 total
Tests:       7 failed, 1 passed, 8 total
```

The failure of the handler, before the implementation (the zone of the authorized branch travels as metadata of the answer):

```text
FAIL src/app/api/pos-daily-summary/__tests__/route.timezone.pglite.test.ts
  ● Station 2.7d: the zone of the authorized branch in the daily summary (PGlite) › hands the zone of the authorized branch over as response metadata
    expect(received).toBe(expected) // Object.is equality
    Expected: "Asia/Kuwait"
    Received: null
  ● Station 2.7d: the zone of the authorized branch in the daily summary (PGlite) › keeps the metadata of a closed branch of the tenant
    Expected: "Asia/Dubai"
    Received: null
  ● Station 2.7d: the zone of the authorized branch in the daily summary (PGlite) › reads the zone of the branch once, whatever the number of shifts
    Expected: 1
    Received: 0
  ● Station 2.7d: the zone of the authorized branch in the daily summary (PGlite) › never shows the zone of the branch of another tenant
    Expected: "America/New_York"
    Received: null
Test Suites: 1 failed, 1 total
Tests:       4 failed, 8 passed, 12 total
```

The failure of the receipt, of the list of the sales, of the layaways, of the cart and of the close of the shift, before the implementation:

```text
FAIL src/app/c/[slug]/pos/__tests__/receipt-i18n.test.tsx
  ● POS receipt i18n › prints the sale date in the pattern, the clock and the zone of the tenant
    expect(received).toContain(expected) // indexOf
    Expected substring: "05/12/2026 1:00 PM"
    Received string: "… <span>Date:</span><span>Dec 5, 2026, 1:00 PM</span> …"
  ● POS receipt i18n › prints the receipt in the language the cashier had when the sale was loaded
    Expected substring: "05/12/2026 1:00 PM"
Tests:       2 failed, 24 passed, 26 total

FAIL src/app/c/[slug]/sales/__tests__/sales-list-scoped-money.test.tsx
  ● The list of the sales of the tenant (station 2.7d) › writes the date of the sale in the pattern and the clock of the tenant
    Unable to find an element with the text: 01/12/2026 12:00.
  ● The list of the sales of the tenant (station 2.7d) › writes the same date and the same money in Arabic, with the digits of the product
    Unable to find an element with the text: 01/12/2026 12:00.
Tests:       2 failed, 4 passed, 6 total

FAIL src/app/c/[slug]/layaways/__tests__/sales-i18n.test.tsx
  ● layaway list — English contract › writes the dates of the layaway in the pattern and the clock of the tenant
    Unable to find an element with the text: 05/12/2026 12:00 PM.
Tests:       1 failed, 7 passed, 8 total

FAIL src/components/pos/__tests__/CartPanel.test.tsx
  ● CartPanel › writes the weight of a weighed line with the exact decimal of the quantity
    Unable to find an element with the text: 1.235 kg @ KWD 3.125/kg.
Tests:       1 failed, 7 passed, 8 total

FAIL src/components/pos/__tests__/ShiftCloseModal.test.tsx
  ● ShiftCloseModal › writes the opening time of the shift in the clock and the zone of the tenant
    Unable to find an element with the text: 11:00 AM.
  ● ShiftCloseModal › writes the opening time of the shift in Arabic with the digits of the product
    Unable to find an element with the text: 11:00 ص.
Tests:       2 failed, 2 passed, 4 total
```

### The tasks of the part

| Task | State | Evidence |
|---|---|---|
| T036 | done | `src/app/c/[slug]/sales/__tests__/sales-list-scoped-money.test.tsx` (4 tests added) and `src/app/c/[slug]/layaways/__tests__/sales-i18n.test.tsx` (3 tests added): the date of the sale and the dates of the layaway in the pattern and the clock of the tenant, the exact money, the sign of the refund, the grouping of the wide amount and the identifiers of the sale, of the customer, of the cashier and of the layaway. |
| T037 | done | `src/app/c/[slug]/pos/__tests__/receipt-i18n.test.tsx` (the expectation of the bare locale is replaced by the assertions of D1–D6, 3 tests added, 26 in the suite): the date of the receipt in the pattern, the clock and the zone of the tenant in the two languages, the grouped money at 58 mm and 80 mm, the largest sale of the storage (`99,999,999,999.999`), the sale of a hundred lines and the language that changes while the sale is read. |
| T038 | done | `src/app/c/[slug]/pos/daily-summary/__tests__/formatting.test.tsx` (new, 8 tests) and `src/components/pos/__tests__/CartPanel.test.tsx` (1 test added), `src/components/pos/__tests__/POSPaymentModal.test.tsx` (2 tests added) and `src/components/pos/__tests__/ShiftCloseModal.test.tsx` (2 tests added): the shift instants in the zone of the authorized branch, the day period of the language, the change of the branch, the answer that arrives late, the invalid zone, the weight of a weighed line, the core charge, the exact money of the payment and of the refund and the opening time of the shift. |
| T039 | done | `src/app/api/pos-daily-summary/__tests__/route.timezone.pglite.test.ts` (new, 12 tests) and `src/app/c/[slug]/sales/__tests__/formatting.tenant.pglite.test.ts` (new, 6 tests): the predicate of the tenant, the branch of the tenant that is out of scope, the branch of another tenant, the candidate that is null and the candidate that is invalid, the aggregate, the count of the reads, the separation of two tenants, the scope of `sales.branchId` and the capacity of `numeric(14,3)`. |
| T040 | done | `src/app/c/[slug]/sales/page.tsx` reads the shared context (`useFormatting`): the date of the row through `formatDateTime`, the money through `displayMoney` and the money module (`absMoney`, `compareMoney`, `subMoney`), and the modal of the payment computes with the money module and shows the text it returns. The legacy `useDateFormat` of the screen is gone. |
| T041 | done | `src/app/c/[slug]/work-orders/page.tsx`, `src/app/c/[slug]/work-orders/[id]/page.tsx`, `src/app/c/[slug]/insurance-estimates/page.tsx` and `src/app/c/[slug]/insurance-estimates/[id]/page.tsx`: the dates through the shared layer (`formatCivilDate`, `formatWallTime`, `formatDateTime`), the money through `displayMoney`, and the variance and the markdown of the estimate through `sumMoney`, `mulDivMoney` and `subMoney` of the money module. |
| T042 | done | `src/app/c/[slug]/restaurant/orders/page.tsx`, `src/app/c/[slug]/layaways/page.tsx`, `src/app/c/[slug]/layaways/[id]/page.tsx`, `src/app/c/[slug]/customers/page.tsx` and `src/app/c/[slug]/vehicles/page.tsx`: the dates, the money and the quantities of the screen through the shared layer, and the share of the layaway through `mulDivMoney`. |
| T043 | done | `src/components/pos/CartPanel.tsx`, `ProductGrid.tsx`, `POSPaymentModal.tsx`, `ShiftCloseModal.tsx`, `ReturnLookupModal.tsx` and `SaleSuccessModal.tsx`: the quantity of the line through `formatQuantity`, the stock through `formatCount`, the opening time of the shift through `formatWallTime`, the day of the sale of the return through `formatCivilDate`, and the core charge through `mulMoney` of the money module. |
| T044 | done | `src/app/c/[slug]/pos/page.tsx` (and the legacy copy `src/app/(dashboard)/pos/page.tsx`): the receipt is composed with the context of the screen (`useFormatting({ channel: 'receipt' })`), the date of the sale through `formatDateTime`, the money through `formatMoney(x, { symbol: false })`, the quantity of the line through `formatQuantity` and the share of the performer through `formatPercent`. The answer of `/api/sales/[id]` is not changed. |
| T116 | done | `src/app/api/pos-daily-summary/route.ts` reads `branches.timezone` once, after `resolveBranchFilter`, with the explicit predicates of the tenant and of the branch, and validates it with `isValidTimeZone`; the valid candidate travels in the metadata `X-PosPay-Branch-Timezone`, and the body of the answer is unchanged. `src/app/c/[slug]/pos/daily-summary/page.tsx` reads the metadata with the answer of the summary, drops the answer that arrives after a newer selection (`requestIdRef`), clears the candidate when the branch changes, and writes the instants of the shift through `formatInstant` of the shared layer. The `toLocaleTimeString([])` of the page is gone. |
| T045 | partial | The nine suites of the part pass (102 tests), the three persistence suites pass (27 tests) and the affected areas pass (58 suites, 531 tests). The journeys of Playwright are not run, so the task is not done: there is no E2E environment in this session, and the project of Playwright starts `npm run dev`, which the owner forbade against any database that is not a throwaway. The browser QA of the journeys (the two widths of the receipt, the Arabic and the English, the four widths of the screen) is run separately, and the task stays open until then. |
| review, commit, pull request | orchestrator | Not run here, by the decision of the owner. |

### The money of the part

Every screen that computes money of the part computes it with the money module of the server (`mulMoney`, `mulDivMoney`, `percentOf`, `sumMoney`, `subMoney`, `compareMoney`, `absMoney`) and shows the text that the module returns. No screen shows the product of a float: the core charge of the cart is `mulMoney(coreCharge, quantity)`, the markdown and the share of the estimate and of the layaway are `mulDivMoney`, and the balance that is still due of the sales and of the payment is `subMoney`. The presentation of the amount is `displayMoney` (the money module with the grouping of the language) and the code of the currency is written next to it, exactly as it was (K1: no change of the behaviour of the currency).

### The ui-sdk inventory of the part

| Component | File | SDK equivalent or `none, reason` | Public contract kept |
|---|---|---|---|
| `CartPanel` | `src/components/pos/CartPanel.tsx` | none, the panel is the composition of the controls of the register; the buttons and the inputs it holds are the SDK-backed local wrappers | The named export, the props of the cart, the callbacks of the quantity, of the discount and of the payment |
| `ProductGrid` | `src/components/pos/ProductGrid.tsx` | none, the grid is the list of the products; the button of the item and the toolbar are the SDK-backed local wrappers | The named export, the props of the grid, the filters and the callback of the item |
| `POSPaymentModal` | `src/components/pos/POSPaymentModal.tsx` | `@ui-sdk/react/field` for the fields of the drawer, the local SDK-backed wrappers for the buttons and the inputs | The named export, the tenders, the split of the refund and the callbacks of the payment |
| `ShiftCloseModal` | `src/components/pos/ShiftCloseModal.tsx` | none, the modal is the summary of the shift; its buttons and its inputs are the SDK-backed local wrappers | The named export, the props of the shift and the callback of the close |
| `ReturnLookupModal` | `src/components/pos/ReturnLookupModal.tsx` | none, the modal is the list of the sales of the return; its buttons and its inputs are the SDK-backed local wrappers | The named export, the search and the callback of the sale of the return |
| `SaleSuccessModal` | `src/components/pos/SaleSuccessModal.tsx` | none, the modal reads no value of the formatting layer | The named export and its props |
| `SalesPage` | `src/app/c/[slug]/sales/page.tsx` | none, the screen is a table; the buttons and the inputs are the SDK-backed local wrappers | The default export, the filters, the modal of the payment and the rows |
| `POSPage` | `src/app/c/[slug]/pos/page.tsx` | none, the screen is the register; the buttons and the inputs are the SDK-backed local wrappers | The default export, the cart, the tenders and the receipt |
| `DailySummaryPage` | `src/app/c/[slug]/pos/daily-summary/page.tsx` | none, the screen is the table of the summary; the controls are the SDK-backed local wrappers | The default export, the date, the branch and the rows |

No new component is built by the part, so no new primitive is needed. The touch targets of the touched controls keep the `min-h-[44px] xl:min-h-0` rule, and the tables of the part keep their `overflow-x-auto` box, so the columns scroll inside it.

### The translations

No key was added, removed or changed. The part reads the words that already exist (`salesList.*`, `layaways.*`, `posCheckout.*`, `shiftClose.*`), and the two files of every namespace stay identical in their key sets. `messages/ar/common.json`, `messages/en/common.json`, `messages/ar/nav.json` and `messages/en/nav.json` carry no diff.

### The gates of the part

| Gate | Command | Result |
|---|---|---|
| Type check | `npx tsc --noEmit --incremental false -p .` | PASS, no error |
| Lint | `npx eslint` on the 38 changed files (one batch of 60) | PASS, 0 errors and 3 warnings (`pos/page.tsx` and `work-orders/[id]/page.tsx`) that the diff of the part does not touch |
| Migrations | `npm run validate:migrations` | PASS, 160 files, 0000 to 0159, no duplicate |
| The new and the extended suites of the part | the nine suites of T036–T039 | PASS, 9 suites, 102 tests |
| The persistence suites of the part | `branch-reports.pglite.test.ts`, `branch-scope-reports.pglite.test.ts`, `money-reports.pglite.test.ts` | PASS, 3 suites, 27 tests |
| The affected areas | the sales, the layaways, the work orders, the estimates, `src/components/pos` and `src/app/c/[slug]/pos` | PASS, 58 suites, 531 tests |
| The journeys of the browser | `e2e/tests/ui-workflows/04-pos-sales.spec.ts` and `05-work-orders.spec.ts` | SKIPPED: there is no `E2E_*` variable in this session, and the project of Playwright starts `npm run dev`, which is forbidden against a database that is not a throwaway |

No schema file and no journal file changed: `src/lib/db/schema.ts` and `drizzle/meta/_journal.json` carry no diff, and `db:migrate`, `db:push`, `db:seed*` and `drizzle-kit` were never run.

### The deviations of the part from `tasks.md`

| # | Deviation | Why |
|---|---|---|
| 23 | The screens of the part were migrated before the suites of T036, T037 and T038 were extended, so the evidence of the failure of those suites is the run against the implementation of the base (the files of `HEAD`), and not a run against an empty screen. | The owner asked for the evidence of the failure to be a real assertion failure. The two new suites (T038 and T039) were written before their implementation and failed as they should; the suites that were already there were extended after the migration of the screens they cover, and their new assertions were run against the implementation of the base to take the same kind of evidence. |
| 24 | `src/app/c/[slug]/sales/[id]/page.tsx`, `src/app/c/[slug]/sales-orders/page.tsx` and `src/app/c/[slug]/sales-orders/[id]/page.tsx` carry no change of their own: they are one line that re-exports the screen of `(dashboard)`. | The migration of those screens is in the files of `(dashboard)`, and the legacy copy of the register (`src/app/(dashboard)/pos/page.tsx`) was migrated with them. |
| 25 | The zone of the branch of the daily summary travels as the metadata of the answer (`X-PosPay-Branch-Timezone`) and not as a field of the summary. | T116 asks for the metadata, and the body of the answer of the summary is a contract that the other parts and the clients read. |
| 26 | The money of the screens of the part is written with `displayMoney` and the code of the currency next to it, and the receipt uses `formatMoney(x, { symbol: false })` with the code of the currency written separately. | K1: the behaviour of the currency does not change (the code of the currency, the three decimals of KWD and the sign of the amounts stay as they were). The grouping of the amount follows the language of the presentation, and the receipt keeps the grouping of the language that was captured for the sale. |
| 27 | The journeys of Playwright of T045 are not run. | There is no `E2E_*` variable in this session, and the project of Playwright starts `npm run dev`, which the owner forbade against any database that is not a throwaway. |

## Round 2.7e — the rebase fallout and the money rule of the PM (2026-12-12)

**Branch**: `feat/i18n-2-7cd` (rebased on `main` at `f829342d`)
**Base of the round**: `0c4bb33a` (2.7d, the last commit of the branch)
**Implementation base**: `main` `f829342d` (`44105774` added the same-key and the stale-answer logic of the daily summary)

### The rebase fallout of T116 (the daily summary)

The rebase onto `main` reset `src/app/c/[slug]/pos/daily-summary/page.tsx` to the
version of `main`, so the branch-timezone work of T116 (2.7d) was lost from the
screen, while the route (`src/app/api/pos-daily-summary/route.ts`) kept it.

The work of T116 was re-applied **on top of** the logic of `main`, and neither of
the two was lost:

| The logic of `main` (`44105774`) | The work of T116 (2.7d) | What the page does now |
|---|---|---|
| The answer of another day or another branch never reaches the screen (`latestKeyRef`) | The zone of the authorized branch travels with the summary it belongs to | The answer of another key is still dropped; the zone travels with the answer that is kept |
| The totals of another day never stay under a new day (`loadedKey`/`currentKey`) | The instants of the shifts are read in the zone of the branch, never in the zone of the machine | The totals of another day never stay under a new day; the zone of the branch that is on the screen is the only candidate that is used |
| The print waits for the summary of the day in the picker | The invalid zone falls back to the zone of the tenant | The print waits for the summary of the chosen day **and** the chosen branch; an unknown zone is no zone |
| The failure belongs to the day and the branch | The zone of the previous branch never dresses the shifts that are still on the screen | The failure belongs to the day and the branch; the candidate of the branch carries the branch it belongs to, so the candidate of another branch is never used |

The candidate of the zone is **derived** from the branch of the screen and not
cleared inside an effect, because `react-hooks/set-state-in-effect` is an error
of the lint gate. The behaviour is the same: the candidate of the branch before is
never used for the shifts that are still on the screen.

**The failure before the implementation** (`npx jest --ci --testPathPatterns "daily-summary"`):

```text
FAIL src/app/c/[slug]/pos/daily-summary/__tests__/formatting.test.tsx
  ● The shift instants of the daily summary (T038) › reads the opening and the closing instant in the zone of the authorized branch
  ● The shift instants of the daily summary (T038) › writes the localized day period of the language of the screen under the 12h clock
  ● The shift instants of the daily summary (T038) › falls back to the zone of the tenant when the selection is every branch
  ● The shift instants of the daily summary (T038) › falls back to the zone of the tenant when the branch zone is invalid
  ● The shift instants of the daily summary (T038) › reloads the summary and the zone of the branch together when the branch changes
  ● The shift instants of the daily summary (T038) › keeps the candidate of the previous branch out of the screen while the new one is loading
  ● The shift instants of the daily summary (T038) › ignores the answer of a superseded request
Tests:       7 failed, 25 passed, 32 total
Test Suites: 1 failed, 2 passed, 3 total
```

**After the implementation**: `Test Suites: 3 passed, 3 total` — `Tests: 32 passed, 32 total`
(the suite of `main`, `page.test.tsx`, keeps its own assertions and passes).

### The leftovers of the rebase in `POSPaymentModal`

`src/components/pos/POSPaymentModal.tsx` imported `useLocale`, `intlLocaleOf` and
`AppLocale` and used none of them (the leftovers of the rebase). The type check
passed, but the lint gate reported three warnings. The imports are gone; the file
has no warning.

### The money rule of the PM (every screen of the scope computes money with the money module)

Every screen of the 2.7d scope that computes money (multiplies, takes a share,
adds up or compares) now computes it with the exports of `src/lib/money` — the
same functions its server route uses — and shows the text that the module
returns. The tests are per screen, and every one of them compares the result of
the screen with the result of the route.

| Screen | The route it answers | The test | The failure before | The result |
|---|---|---|---|---|
| `sales/[id]` (the invoice the cashier creates) | `src/app/api/sales/route.ts` (`calculatedSubtotal`) | `src/app/(dashboard)/sales/[id]/__tests__/create-mode-total.test.tsx` (new) | `Unable to find an element with the text: KWD 1.174` (the screen showed `1.173`) | PASS |
| `pos` (the cart of the register) | `src/app/api/sales/route.ts` | `src/app/c/[slug]/pos/__tests__/receipt-i18n.test.tsx` (1 test added, the cart of the mock shows the totals) | the totals already agreed (the lines of the cart were already read with `mulMoney`) | PASS (characterization) |
| `restaurant/recipes/[id]` (the preview of the cost) | `src/app/api/recipes/[id]/route.ts` | `src/app/c/[slug]/restaurant/recipes/[id]/__tests__/cost-preview.test.tsx` (new) | `TypeError: Invalid money value: Infinity` at a waste of 100% (the screen fell over) | PASS |
| `layaways/[id]` (the forfeiture) | `src/app/api/layaways/[id]/forfeit/route.ts` | `src/app/c/[slug]/layaways/[id]/__tests__/forfeit-refund.test.tsx` (new) | `Unable to find an element with the text: KWD 8.576` (the screen showed `8.577`: the share of the store was computed as a share of the paid amount instead of as what is left of it) | PASS |
| `CreateLayawayModal` (the deposit of 10%) | `src/app/api/layaways/route.ts` | `src/components/modals/__tests__/CreateLayawayModal.money.test.tsx` (new) | the total and the deposit already agreed | PASS (characterization) |
| `restaurant/OrderDetailDrawer` (the lines of the order) | `src/app/api/restaurant-orders/[id]/items/[itemId]/route.ts` | `src/components/restaurant/__tests__/OrderDetailDrawer.money.test.tsx` (new) | `Found multiple elements with the text: 0.02` (the screen showed `0.01`: the price of the line was multiplied before it was read at the decimals of the currency) | PASS |
| `service-types` (the hours times the rate) | `src/app/api/work-orders/route.ts` | `src/app/c/[slug]/service-types/__tests__/money.test.tsx` (new) | the line already agreed | PASS (characterization) |
| `pos/WeightInputModal` (the weight times the price) | `src/lib/pos/profile-rules.ts` (`computeWeightedLinePrice`) | `src/components/pos/__tests__/WeightInputModal.test.tsx` (new) | the line already agreed | PASS (characterization) |

The four characterization tests are honest: the screen already showed the same
number as the route, and the tests pin that agreement so the next change cannot
break it silently. The four other screens showed a **different** number than the
route, and the tests failed before the implementation.

**The canonical cases of the round**

| Case | The screen before | The route | After |
|---|---|---|---|
| 2 lines of 2.300 at 0.255 (KWD) | `1.173` | `1.174` | `1.174` |
| 10.090 at 15% (the share of a forfeiture) | `1.514` | `1.514` | `1.514` (the rest of the paid amount: `8.576`, not `8.577`) |
| 2.760 at 0.255 with a waste of 18.4% (KWD) | `0.863` | the route threw | `0.863` in both |
| 2.760 at 0.255 with a waste of 100% (KWD) | the screen fell over (`Infinity`) | the route threw | `0.704` in both (the quantity that is needed) |
| a unit price of 0.005 times 2 (SAR) | `0.01` | `0.02` | `0.02` |

**The changes of the screens**

- `src/app/(dashboard)/sales/[id]/page.tsx`: the lines of the invoice are rounded
  the way the route rounds them (`mulMoney`), the lines are added up
  (`sumMoney`), the discount is taken off the total and the tax is added to it
  (`subMoney`, `addMoney`). The discount of a line is a discount of the
  invoice: the route takes it off the total of the invoice, so the screen sends
  it there and never takes it off a line as well.
- `src/app/c/[slug]/pos/page.tsx`: the discount of the cart is `percentOf` and
  the total after it is `subMoney`.
- `src/components/modals/CreateLayawayModal.tsx`: the lines of the cart are
  `mulMoney`, the total is `sumMoney`, the smallest deposit is `mulMoney`
  with the same share of ten percent the route uses, the quick deposits of 25%
  and 50% are `percentOf`, and the balance that is left is `subMoney`.
- `src/app/c/[slug]/layaways/[id]/page.tsx`: the share the customer gets is
  `percentOf` (the function of the route of the forfeiture) and the share the
  store keeps is what is left of the paid amount (`subMoney`).
- `src/components/restaurant/OrderDetailDrawer.tsx`: the line of the order is
  `mulMoney(moneyText(unitPrice), quantity)`, the order of the rounding of the
  route of the order items.
- `src/app/c/[slug]/service-types/page.tsx`: the line of the service is
  `mulMoney(hours, rate)`, the function of the route of the work orders (in
  the grouped view and in the ungrouped view).
- `src/components/pos/WeightInputModal.tsx`: the line of a weighed item is
  `computeWeightedLinePrice`, the helper the route of the sale prices it with.
- `src/lib/recipes/cost.ts` **(new)**: `recipeLineCost` and `recipeTotalCost`.
  The route of the recipe and the screen of the recipe read the lines with this
  module, so the cost of the screen and the cost of the answer are the same
  number. The route no longer multiplies the price by a float quantity (it threw
  `Money value has more than 15 significant digits` for every waste that did
  not divide exactly), and a waste of 100% never breaks a screen.

### The bug of the base: the total of the invoice (the "Cart total mismatch")

The screen of the invoice added the lines as floats and sent `1.173` for two
lines of 2.300 at 0.255; the route rounds every line at the decimals of the
currency and adds the rounded lines, so it answered `1.174` and refused the
invoice with `Cart total mismatch`. The screen computes the totals with the
money module now, and the suite of the screen is the evidence.

### The gates of the round

| Gate | Command | Result |
|---|---|---|
| Type check | `npx tsc --noEmit --incremental false -p .` | PASS, no error |
| Lint | `npx eslint` on the 12 changed files and the 8 new ones | PASS, 0 errors; one warning that the diff of the round does not touch (`pos/page.tsx`, the dependency `t` of an effect) |
| Migrations | `npm run validate:migrations` | PASS, 160 files, 0000 to 0159, no duplicate |
| The suites of the round | the daily summary, the invoice, the recipes, the layaways, the drawer, the service types, the weight, the modal of the layaway and the receipt | PASS, 11 suites, 67 tests |
| The whole suite | `npx jest --ci --maxWorkers=4 --testTimeout=60000` | PASS, exit code 0: 673 suites passed (4 skipped), 8089 tests passed (8 skipped, 2 todo), 1050.681 s |

No schema file and no journal file changed: `src/lib/db/schema.ts` and
`drizzle/meta/_journal.json` carry no diff, and `db:migrate`, `db:push`,
`db:seed*` and `drizzle-kit` were never run.

### The deviations of the round from `tasks.md`

| # | Deviation | Why |
|---|---|---|
| 28 | The scope of the money rule of the round is the list of the screens of the PM (the sale, the cart, the recipe, the layaway, the forfeiture, the drawer, the service types, the weight and the modal of the layaway). The other screens of the 2.7d scope that still compute money with a float (`insurance-estimates/[id]`: the markdown of the estimate; `(dashboard)/sales-orders/[id]`: the lines of the order; `(dashboard)/pos`: the copy of the register) were not touched. | The list of the PM is the scope of this round. The three places are recorded here as the inventory of the next round: `insurance-estimates/[id]/page.tsx` (two markdowns), `src/app/(dashboard)/sales-orders/[id]/page.tsx` (the lines of the order) and `src/app/(dashboard)/pos/page.tsx` (the legacy copy of the register). |
| 29 | The zone of the branch of the daily summary is derived from the branch of the screen and is not cleared inside an effect. | `react-hooks/set-state-in-effect` is an error of the lint gate. The behaviour is the same: the candidate of the branch before is never used. |
| 30 | The preview of the recipe and the route of the recipe share the module `src/lib/recipes/cost.ts`. | The screen and the route must read the line the same way; a module is the only place where both can meet. |
| 31 | A waste of 100% prices the line of the recipe at the quantity the recipe needs. | The quantity that has to be bought is not finite when nothing is left of the ingredient. The line is priced at the lowest finite amount and no screen falls over. |

## Round 2.7f — the review round 1 of Codex sol (2026-12-12)

**Branch**: `feat/i18n-2-7cd` (PR #165)
**Base of the round**: `0f3235db` (2.7d, the last commit of the branch)
**Review**: Codex sol, round 1, read only (`F:/Dev/Temp/claude/s/030428246104/scratchpad/revcd1.md`), against `pospay/main`
**Result of the review**: NOT READY — five findings of P1, four of P2 and two of P3

Every finding of the review is closed in this round. The rule of the round is the
one of the PM: the money of a screen is the money of the route that serves it, so
the test of a screen drives the request the screen really sends into the route and
asserts that the route accepts it.

### The findings and their fixes

| Finding | What was wrong | The fix | The evidence |
|---|---|---|---|
| P1-1 | The invoice with a value added tax was refused: the screen showed and sent `1.000` for a line of 1.000 KWD with a 5% exclusive VAT, the route computed `1.050` and answered `Cart total mismatch`. The request of the save was outside the test. | `src/app/(dashboard)/sales/[id]/page.tsx` reads the tax templates of the company, prices every line the way the route of the sale prices it (the template of the item, else the default template of the company), and sends the breakdown with the request. The customer that is exempt is not taxed. | `src/app/(dashboard)/sales/[id]/__tests__/create-mode-vat.test.tsx` (the body of the screen is asserted character for character) and `src/app/api/__tests__/sales-screen-body.pglite.test.ts` (that very body is driven into `POST /api/sales`: 200, the stored total is 1.050; the body without the tax is refused with `Cart total mismatch` and writes nothing). |
| P1-2 | The total of the lines was rounded differently in three screens: two lines of 2.300 at 0.255 showed 1.173 in the sales order, in the work order and in the copy of the register, while the routes add the rounded lines (1.174). | The three screens compute the total of every line with the money module and add the rounded lines: `(dashboard)/pos/page.tsx`, `(dashboard)/sales-orders/[id]/page.tsx` and `c/[slug]/work-orders/[id]/page.tsx`. | Three new suites, one test each: `(dashboard)/pos/__tests__/line-totals.test.tsx`, `(dashboard)/sales-orders/[id]/__tests__/line-totals.test.tsx`, `c/[slug]/work-orders/[id]/__tests__/line-totals.test.tsx`. |
| P1-3 | The register added a fil of tax with an ordinary discount (0.145 instead of 0.144, and a total of 1.108 instead of 1.107). | `src/app/c/[slug]/pos/page.tsx` shares the discount over the lines with `mulDivMoney` (the line times what is left of the subtotal, over the subtotal) and adds the taxes of the lines with `sumMoney`. | `src/app/c/[slug]/pos/__tests__/cart-tax-discount.test.tsx`: the tax is 0.144, the total is 1.107, and the body the screen sends is the body the route computes. |
| P1-4 | The markdown of the estimate of the insurance changed the approved amount even at 0%: a line of 1.234 KWD was sent as 1.23 and stored as 1.230. | `src/app/c/[slug]/insurance-estimates/[id]/page.tsx` computes the markdown with `mulDivMoney` and compares the amount with `moneyText`, so a markdown of 0% leaves 1.234 as 1.234. | `src/app/c/[slug]/insurance-estimates/[id]/__tests__/review-amounts.test.tsx`: no request at 0%, and 1.111 (the amount of the route) at a markdown of 10%. |
| P1-5 | Switching the branch showed the totals and the shifts of the branch before, and a late answer of a read that was superseded could restore them. | `src/app/c/[slug]/pos/daily-summary/page.tsx` keys the selection (the key of the request and a number of the selection), so the numbers of another branch never stay under the branch of the header, and the answer of a superseded read never reaches the screen. | `src/app/c/[slug]/pos/daily-summary/__tests__/formatting.test.tsx`: three tests, the numbers of the branch before, the refused read of the new branch and the late answer of a superseded read. |
| P2-6 | The preview of the cost of the recipe was apart from the save and the read: the button sent `itemId` and `wastePercent` (the schema of the route refuses the request), and the screen summed a `totalCost` of a line that the route never writes, so a recipe with a cost could show zero. The test of the preview answered with a made-up body. | The screen of the recipe sends the body the schema of the route accepts (`ingredientItemId` and `wastePercentage`), reads the cost of the lines with `src/lib/recipes/cost.ts` (the module the route reads) and shows the cost of the recipe on the recipe. The route `src/app/api/recipes/[id]/ingredients/route.ts` names the tenant in its query. | `src/app/c/[slug]/restaurant/recipes/[id]/__tests__/recipe-cost.test.tsx` (the body of the screen is asserted character for character, and the cost of the lines and of the recipe is the cost of the module of the route) and `src/app/api/__tests__/recipes-ingredients-screen.pglite.test.ts` (the body of the screen is accepted and written, the request on the recipe of another company is refused, and the cost of the recipe is answered on the recipe). |
| P2-7 | The read of one recipe had no explicit condition of the tenant and no PGlite test with two tenants. | `src/app/api/recipes/[id]/route.ts` filters by the tenant inside `withTenant`. | `src/app/api/__tests__/recipes-get-tenant.pglite.test.ts`: the recipe of the other company is answered with 404. |
| P2-8 | The receipt of the sale skipped the timing of the branch (a sale of 21:05Z in a branch of Kuwait was printed with the day of the tenant), and the total of a return was printed in a plain `<span>`, without the isolation of the direction that T044 asks for. | The register reads the zone of its branches (`/api/branches/options` carries `branches.timezone`, and the route keeps its explicit predicate of the tenant), and the receipt of a sale is printed in the zone of the branch the sale happened at. The total of a return is isolated with `<bdi dir="ltr">`. | `src/app/c/[slug]/pos/__tests__/receipt-i18n.test.tsx` (the day and the hour of the branch, and the isolated total of the refund) and `src/app/api/__tests__/branches-options-tenant.pglite.test.ts` (the branches of the company of the session, with their zone, and the branches of the other company never in the answer). |
| P2-9 | The Latin digits were not guaranteed in the estimate of the insurance (a bare `toLocaleString()` follows the device), and T045 was recorded as done while the journeys of the browser were not run. | The amounts of the estimate are written with `displayMoney` (the formatting layer of the product) and with `formatting.formatQuantity` for the odometer. The record of T045 is `partial` now. | `src/app/c/[slug]/insurance-estimates/[id]/__tests__/review-amounts.test.tsx`: the amounts are written with the layer, whatever the digits of the device. |
| P3-10 | `formatTenantInstant` accepted a value that carries no offset (`2026-01-01T21:05:00` was read as an instant). | `src/lib/utils/date-format.ts` reads through `formatInstant` of the layer, which accepts `Z` and an offset only. | `src/lib/utils/__tests__/date-format.test.ts`: the value without a zone is refused, the value with an offset is read in the effective zone. |
| P3-11 | The deviations 28–31 were recorded in the execution record only. | They are in the Complexity Tracking of `docs/pospay/specs/i18n-2-7-formatting/plan.md` now, with the two deviations of this round (32 and 33). | The table of the deviations of the round below. |

### A boundary the round does not move

The tax templates are a company read (station 1.9c, part C): a branch-limited
person reads neither the templates of the register nor the ones of the invoice,
so neither screen prices the tax of the document, and the route of the sale
prices the invoice with its own template. That boundary is the one of the base
and this round does not move it; it is a product question (the register of a
branch-limited cashier in a company with a tax template), not a question of the
presentation of the station.

### The fail-before evidence

Every test of the round was run against the code of the base (`0f3235db`), one
file at a time, and the file was put back after the run. The evidence is the
output of those runs.

| The file that was put back to the base | The suites that were run | The result on the base |
|---|---|---|
| `src/app/c/[slug]/pos/page.tsx` | `cart-tax-discount.test.tsx`, `receipt-i18n.test.tsx` | `Tests: 4 failed, 25 passed, 29 total` — the tax of the cart with a discount, the date of the receipt in the zone of the branch, and the two totals of the refund |
| `src/app/(dashboard)/pos/page.tsx`, `(dashboard)/sales-orders/[id]/page.tsx`, `(dashboard)/sales/[id]/page.tsx` | the three suites of the lines | `Tests: 3 failed, 3 total` — the total of the register of the old POS, the total of the lines of the order, and the invoice with the value added tax |
| `src/app/c/[slug]/work-orders/[id]/page.tsx` | `line-totals.test.tsx` | `Tests: 1 failed, 1 total` — the total of the lines of the work order |
| `src/app/c/[slug]/insurance-estimates/[id]/page.tsx`, `c/[slug]/pos/daily-summary/page.tsx` | `review-amounts.test.tsx`, `daily-summary/__tests__/formatting.test.tsx` | `Tests: 6 failed, 7 passed, 13 total` — the markdown at 0%, the markdown of 10%, the digits of the device, and the three tests of the change of the branch |
| `src/app/c/[slug]/restaurant/recipes/[id]/page.tsx`, `src/lib/utils/date-format.ts` | `recipe-cost.test.tsx`, `date-format.test.ts` | `Tests: 3 failed, 23 passed, 26 total` — the cost of the recipe and its request, and the instant without a zone |
| `src/app/api/recipes/[id]/route.ts`, `src/app/api/recipes/[id]/ingredients/route.ts` | `recipes-get-tenant.pglite.test.ts`, `recipes-ingredients-screen.pglite.test.ts` | `Tests: 2 failed, 3 passed, 5 total` — the recipe of the other company, read and written |
| `src/app/api/branches/options/route.ts` | `branches-options-tenant.pglite.test.ts` | `Tests: 2 failed, 2 total` — the zone of the branches |

### The deviations of the round from `tasks.md`

| # | Deviation | Why |
|---|---|---|
| 32 | The receipt of a sale is printed with a formatter of the shared layer that is built from the context captured before the first wait, with the zone of the branch of the sale. | T044 captures the whole print context before the asynchronous load, and the zone of the branch of the sale is only known after the sale is read, so it cannot be a render-time value of `useFormatting`. The formatter is `createFormatting` of `src/i18n/formatting.ts` with the context of `useFormatting`; only the zone changes, and the zone is validated with `isValidTimeZone` before it is used. |
| 33 | The body that the screen of the invoice and the screen of the recipe really send lives in a module of support (`src/lib/pos/test-support/screen-sale-bodies.ts`, `src/lib/recipes/test-support/screen-requests.ts`), and the route tests drive that very body into the route. | The money rule of the station asks the test of a screen to assert what the route accepts, and the review of round 1 found the save path of the invoice and of the recipe untested. A body that lives in one place is the only way for the test of the screen and the test of the route to speak of the same request. |

Both deviations are written in the Complexity Tracking of `plan.md` now (the
findings P3-11).

## Round 2.7g — the review round 2 of Codex sol (2026-12-13)

**Branch**: `feat/i18n-2-7cd` (PR #165)
**Base of the round**: `a0d8a97f` (review round 1, the last commit of the branch)
**Review**: Codex sol, round 2, read only (`F:/Dev/Temp/claude/s/030428246104/scratchpad/revcd2.md`), against `pospay/main`
**Result of the review**: NOT READY — four findings of P1, six of P2 and one of P3

Every finding of the review is closed in this round. Nothing is committed: the
working tree carries the whole round, and the owner forbids the commit, the
stash and the push.

### The findings and their fixes

| Finding | What was wrong | The fix | The evidence |
|---|---|---|---|
| P1-1 | The invoice with a value added tax was refused for a person who may sell: the cashier has `createSales`, while the screen read the tax from a route that asks for `viewAccounting` and the scope of the company. At `403` the screen showed and sent `1.000 KWD` for a line with a 5% exclusive VAT, the server computed `1.050` and answered `Cart total mismatch`. The test of the round covered the loading of the settings. | A new route `GET /api/sales/tax-context` answers the tax templates of the company to the people who may price a document (`createSales`, `manageSales`, `invoiceWorkOrders`, `manageWorkOrders`), with an explicit predicate of the tenant inside `withTenant`. The screens read it and price every line the way the route of the sale prices it. A screen that may not read the templates sends `taxComputedOnServer`, and the server then owns the tax, the total and the breakdown of the document, and the tax of every line with it. | `src/app/api/__tests__/sales-tax-context.pglite.test.ts` (a cashier reads the templates of the company, never the ones of the other company, and a person who may not price a document is refused with 403) and `src/app/api/__tests__/sales-screen-body.pglite.test.ts` (the body of a screen that could not read the templates is accepted, and the tax the server computed is stored with the line). Fail-before: the invoice was refused with `Cart total mismatch` (400) and the tax of the line was `0.000` instead of `0.050` → pass-after: 6 tests pass. |
| P1-2 | The tax of the invoice was lost from the lines, so the value of the partial return fell. The screen sent the `taxBreakdown` of the invoice only; that skipped the recalculation that fills the tax of the lines, so it was stored as zero. `computeReturnAmount` was run directly on an invoice of two lines of 1.000 KWD with a 5% tax: the return of one line gave `1.000` instead of `1.050`. | The screen of the invoice sends the tax of every line with its breakdown, and the route stores the tax of the line it computed with it. A screen that asks the server to price the invoice keeps no tax of its own: the server writes the tax it computed with every line. | `src/app/api/__tests__/sales-screen-body.pglite.test.ts`: the tax of every line is stored with it (`['0.050','0.050']`) and the partial return of one line carries `1.050` and `0.050`. Fail-before: the tax of the lines was `['0.000','0.000']` → pass-after. |
| P1-3 | The recipe could fall with an ordinary waste percentage: `0.1%` turned the remaining percentage into `0.9990000000000001` before `roundDecimal`, and the module threw `TypeError`. The preview uses the same function while it shows, and the saved recipe with that value answered `500`. | `src/lib/recipes/cost.ts` computes the share of the line as an exact decimal (`costPrice × quantity × 100 / (100 − waste)`) through the money module, and never as a float (`1 − waste/100`). | `src/lib/recipes/__tests__/cost.test.ts` (8 tests). Fail-before: `TypeError: Money value has more than 15 significant digits and cannot be exact: 0.9990000000000001` (3 tests failed) → pass-after: 8 tests pass. |
| P1-4 | The isolation of the ingredients of the recipe was incomplete: the POST checked the tenant of the recipe, then stored `ingredientItemId` without checking the ownership of the item; the foreign key names `items.id` only, so a link to an item of another tenant could be stored. The read of the ingredients and the update of the recipe in the same route carried no explicit `tenantId` predicate. | The POST verifies the item with `and(eq(items.id, …), eq(items.tenantId, …))` and answers `404 Ingredient item not found`; the read of the ingredients and the update of the recipe filter by the tenant; the read of the recipe filters its relation `ingredients` by the tenant as well. | `src/app/api/__tests__/recipes-ingredients-screen.pglite.test.ts` (a recipe of A with an item of B is refused, and the cost of the recipe never carries the item of the other tenant). Fail-before: 3 tests failed (200 instead of 404, the line of the other tenant answered, the cost `21.667` instead of `6.667`) → pass-after: 5 tests pass. The isolation of the update and of the delete of the recipe and of its line was closed with the same rule in this round: the `PUT` and the `DELETE` of `/api/recipes/[id]` and the `PUT` and the `DELETE` of `/api/recipes/[id]/ingredients/[ingredientId]` named the tenant in every query, and the update of a line checks the company of the item it writes (`src/app/api/__tests__/recipes-tenant-isolation.pglite.test.ts`, 5 tests: the recipe of B is never updated and never deleted, the item of B is refused on the update of a line). Fail-before: 3 tests failed (200 instead of 404) → pass-after: 5 tests pass. |
| P2-5 | The current POS could compute the tax on a part of the discount: two lines of 0.005 KWD and a discount of 0.001 leave 0.009; the independent rounding gives the two lines 0.005 and 0.005, so the tax is 0.002 at 10%. The distribution of 0.009 that keeps the sum gives a tax of 0.001. | `src/app/c/[slug]/pos/page.tsx` distributes the discount over the lines with `allocate` of the money module (the sum of the lines is the sum, to the fil) and computes the tax of the distributed lines. | `src/app/c/[slug]/pos/__tests__/cart-tax-discount.test.tsx`. Fail-before: the tax of the cart was `0.002` and the total `0.011` → pass-after: the tax is `0.001`, 2 tests pass. |
| P2-6 | The old POS matched the server only in the zero-tax case the test covered: with the old tax setting at zero and a 5% template of the company, the screen sent `1.000 KWD` for a line of one dinar; without a `taxBreakdown` the route of the sale applies the template and asks for `1.050`. | The old register reads the tax context of the company and prices every line the way the route of the sale prices it: the template of the item, else the template of the company. It sends the breakdown of the document with the tax of every line. | `src/app/(dashboard)/pos/__tests__/line-totals.test.tsx` (the tax is 0.058 and the total 1.232) with the new test of the line that has a template of its own (the tax of the line is 0.059 and the total 1.262). Fail-before: the test failed → pass-after: 3 tests pass. |
| P2-7 | The total of the work order was apart from the saved one after the conversion of an insurance estimate: a part of a quantity of 3 and an approved amount of 1.234 KWD could be stored with a unit price of 0.411 and a total of 1.234; the screen multiplied again and showed 1.233. The field `Total` also added the services and the parts without the value added tax the server computes. | The totals of the screen live in `src/lib/work-orders/screen-totals.ts` (a module, so they can be tested without the screen): the part is priced the way the route of the parts prices it, and the total of the order carries the tax of the company. | `src/lib/work-orders/__tests__/screen-totals.test.ts` (4 tests: the old formula gives 1.233 where the saved line carries 1.234, and the tax is added to the total). Fail-before: the module multiplied the quantity again and the total of the order carried no tax (3 tests failed) → pass-after: 4 tests pass. |
| P2-8 | Leaving the discount of the insurance could change an approved amount that is saved: an original of 10.000 KWD and an approved 8.765 open the field at 12%. Leaving it without an edit stored 8.800. Entering 0% after a saved discount left the old discount, because the guard compared with the original. Both cases, the labour and the parts. | The screen of the estimate compares the markdown with the approved amount that is open now, so leaving the field without an edit keeps the approved amount, and a markdown of 0% clears a discount that is saved. The same for the labour and for the parts. The guard of `handleSaveItemReview` compares the new approval with the approval that is saved now and not with the original amount, so the approval of the original is saved too. | `src/app/c/[slug]/insurance-estimates/[id]/__tests__/review-amounts.test.tsx` (`does not change the approved amount when the field is left at 0%`). Fail-before: the request carried the approved amount changed → pass-after: no request at all. The guard inside `handleSaveItemReview` was closed with the same rule in this round: it compared the new approval with the original, so a markdown of `0%` after a saved markdown was dropped and the old discount stayed (`src/app/c/[slug]/insurance-estimates/[id]/__tests__/review-amounts.test.tsx`, the two new tests of the markdown of a line that carries a saved approval). Fail-before: 2 tests failed (the request carried `approvedAmount: 8.8` when the field was left at `12%`, and no request at all when the markdown was `0%`) → pass-after: 5 tests pass. |
| P2-9 | The summary could show old data after the return to a branch: A was loaded, the branch was switched to B and its read answered `403`, then the branch came back to A and the new read answered `403`. The old data of A came back and stayed printable, because the screen compared `loadedKey` only. The test of A→B→A started with a pending request of A, so it covered the late answer and left the loaded state of the data. | The screen keeps the number of the selection in its state (and not only in a ref), and the numbers on the screen belong to the selection that answered: a read that failed leaves no numbers under the ones of another selection, and the print waits for them. | `src/app/c/[slug]/pos/daily-summary/__tests__/formatting.test.tsx` (`never shows the numbers of a branch whose new read failed after the branch came back`). Fail-before: `CL-0001` stayed on the screen → pass-after: 11 tests pass. |
| P2-10 | The reprint of a sale of a closed branch fell back to the zone of the tenant: `branches/options` excludes the branches that are not active, so after the branch of Kuwait was closed the receipt of an old sale at `21:05Z` printed the day before for a tenant on `UTC`. The isolation of the direction of the total of the refund was fixed, and the discounts of the line and of the signed invoice were still in a plain `<span>`. | The route of the branches answers the closed branches when the request asks for them, the modern register reads them, and the discount of the line and of the signed invoice is isolated with `<bdi dir="ltr">`. | `src/app/c/[slug]/pos/__tests__/receipt-i18n.test.tsx` (the closed branch prints `06/12/2026 12:05 AM`, and the two discounts are isolated). Fail-before: the expected `06/12/2026 12:05 AM` was not found → pass-after: 30 tests pass. |
| P3-11 | The `Timeline` still read a timestamp without an offset as the zone of the machine: the text uses the formatter that refuses the value, but `<time dateTime>` uses `new Date(...)`, so `2026-01-01T21:05:00` gives `21:05Z` on `UTC` and `18:05Z` on `Asia/Kuwait`, and the attribute may differ between the server and the hydration. | `src/components/ui/timeline.tsx` builds the `dateTime` of the attribute through `parseInstant` of the shared layer, so the attribute carries the same instant as the text, and the attribute is left out when the value is not an instant. | `src/components/ui/__tests__/timeline.test.tsx`. Fail-before: the attribute was `2026-01-02T05:57:00.000Z` (the zone of the machine) instead of absent → pass-after: 12 tests pass. |

### The two hardenings the round adds on its own

The review found the screens that price a document against the route that prices
it. Two gaps were closed with the same rule, because the saved sale must equal
what the server computes:

- The server owns the tax of every line when it prices the invoice itself
  (`taxComputedOnServer`): the tax of the line is the tax the server computed
  and not the estimate of the screen, and the breakdown of the document is the
  one the server computed. Fail-before: the tax of the line was `0.999` (the
  estimate of the screen) instead of `0.050` → pass-after:
  `src/app/api/__tests__/sales-screen-body.pglite.test.ts` passes.
- The register of the old POS prices a line with the template of its own item,
  the way the route of the sale prices it (the template of the item, else the
  template of the company). Fail-before: the tax of the line was `0.029`
  (the template of the company) instead of `0.059` (the template of the item)
  → pass-after: `src/app/(dashboard)/pos/__tests__/line-totals.test.tsx` passes.

### The fail-before evidence

Every test of the round was run against the code without the fix of its own
finding, one file at a time, and the file was put back after the run. The
evidence is the output of those runs.

| The file that was put back | The suites that were run | The result without the fix |
|---|---|---|
| `src/lib/recipes/cost.ts` | `src/lib/recipes/__tests__/cost.test.ts` | `Tests: 3 failed, 5 passed, 8 total` — the cost of a line with a waste of 0.1% threw `TypeError: Money value has more than 15 significant digits and cannot be exact: 0.9990000000000001` |
| `src/app/api/recipes/[id]/ingredients/route.ts`, `src/app/api/recipes/[id]/route.ts` | `src/app/api/__tests__/recipes-ingredients-screen.pglite.test.ts` | `Tests: 3 failed, 2 passed, 5 total` — the item of the other tenant was answered with 200 instead of 404, the line of the other tenant was in the answer, and the cost of the recipe was `21.667` instead of `6.667` |
| `src/app/api/recipes/[id]/route.ts`, `src/app/api/recipes/[id]/ingredients/[ingredientId]/route.ts` | `src/app/api/__tests__/recipes-tenant-isolation.pglite.test.ts` | `Tests: 3 failed, 2 passed, 5 total` — the update of a line with the item of the other company was answered with 200 instead of 404, the update of the recipe of the other company was answered with 200, and the delete of the recipe of the other company was answered with 200 |
| `src/app/api/sales/route.ts`, `src/app/api/sales/tax-context/route.ts`, `src/app/(dashboard)/sales/[id]/page.tsx` | `src/app/api/__tests__/sales-screen-body.pglite.test.ts` | `Tests: 3 failed, 3 passed, 6 total` — the invoice that the server was asked to price was refused with 400 (`Cart total mismatch`), and the tax of the two lines was `['0.000','0.000']` instead of `['0.050','0.050']` |
| `src/app/c/[slug]/pos/page.tsx` (the share of the discount alone) | `src/app/c/[slug]/pos/__tests__/cart-tax-discount.test.tsx` | `Tests: 1 failed, 1 passed, 2 total` — the tax of the cart was `0.002` and the total `0.011` instead of the tax `0.001` and the total `0.010` |
| `src/app/(dashboard)/pos/page.tsx` | `src/app/(dashboard)/pos/__tests__/line-totals.test.tsx` | `Tests: 2 failed, 1 passed, 3 total` — the total `1.232` of the templates of the company was never shown, and the tax of the line was `undefined` |
| `src/lib/work-orders/screen-totals.ts` (the total of the part and the tax of the order) | `src/lib/work-orders/__tests__/screen-totals.test.ts` | `Tests: 3 failed, 1 passed, 4 total` — the total of the part was `1.233` where the line saved carries `1.234`, and the total of the order carried no tax |
| `src/app/c/[slug]/insurance-estimates/[id]/page.tsx` | `src/app/c/[slug]/insurance-estimates/[id]/__tests__/review-amounts.test.tsx` | `Tests: 2 failed, 3 passed, 5 total` — leaving the field at `12%` sent the approved amount changed to `8.8`, and a markdown of `0%` after a saved markdown sent no request at all |
| `src/app/c/[slug]/pos/daily-summary/page.tsx` | `src/app/c/[slug]/pos/daily-summary/__tests__/formatting.test.tsx` | `Tests: 1 failed, 10 passed, 11 total` — `CL-0001` stayed on the screen |
| `src/app/api/branches/options/route.ts`, `src/app/c/[slug]/pos/page.tsx` | `src/app/c/[slug]/pos/__tests__/receipt-i18n.test.tsx` | `Tests: 2 failed, 28 passed, 30 total` — the closed branch printed the day before (`05/12/2026 9:05 PM`), and the discounts were not isolated |
| `src/components/ui/timeline.tsx` | `src/components/ui/__tests__/timeline.test.tsx` | `Tests: 1 failed, 11 passed, 12 total` — the attribute was `2026-01-02T05:57:00.000Z` (the zone of the machine) instead of absent |

### The suites of the round

| The suite | The tests |
|---|---|
| `src/app/api/__tests__/sales-tax-context.pglite.test.ts` | 3 |
| `src/app/api/__tests__/sales-screen-body.pglite.test.ts` | 6 |
| `src/app/api/__tests__/recipes-ingredients-screen.pglite.test.ts` | 5 |
| `src/app/api/__tests__/recipes-get-tenant.pglite.test.ts` | 2 |
| `src/app/api/__tests__/recipes-tenant-isolation.pglite.test.ts` | 5 |
| `src/app/(dashboard)/sales/[id]/__tests__/create-mode-vat.test.tsx` | 2 |
| `src/app/(dashboard)/pos/__tests__/line-totals.test.tsx` | 3 |
| `src/app/c/[slug]/pos/__tests__/cart-tax-discount.test.tsx` | 2 |
| `src/app/c/[slug]/pos/__tests__/receipt-i18n.test.tsx` | 30 |
| `src/app/c/[slug]/pos/daily-summary/__tests__/formatting.test.tsx` | 11 |
| `src/app/c/[slug]/insurance-estimates/[id]/__tests__/review-amounts.test.tsx` | 5 |
| `src/components/ui/__tests__/timeline.test.tsx` | 12 |
| `src/lib/recipes/__tests__/cost.test.ts` | 8 |
| `src/lib/work-orders/__tests__/screen-totals.test.ts` | 4 |

### The gates of the round

| Gate | Command | Result |
|---|---|---|
| Type check | `npx tsc --noEmit --incremental false -p .` | PASS, no error |
| Lint | `npx eslint` on the 17 changed files and the 5 new ones | PASS, 0 errors; 5 warnings, none of them in the diff of the round (the unused `isNull` and `notInArray` of the route of the sale, the dependency `t` of an effect of the register, the unused `History` of the work order and the dependency `businessType` of a memo) |
| Migrations | `npm run validate:migrations` | PASS, 160 files, 0000 to 0159, no duplicate |
| The whole suite | `npx jest --ci --maxWorkers=2 --testTimeout=60000` | NOT RUN in this round: the orchestrator runs the whole suite (the machine ran out of memory twice during the round). The 14 suites of the round pass together: `Test Suites: 14 passed, 14 total`, `Tests: 98 passed, 98 total`. The list is in the table below. |

No schema file and no journal file changed: `src/lib/db/schema.ts` and
`drizzle/meta/_journal.json` carry no diff, and `db:migrate`, `db:push`,
`db:seed*` and `drizzle-kit` were never run.

### The record of T045

The record of T045 stays `partial`: the journeys of Playwright were not run in
this round either, and the browser QA of the journeys is run separately. The
project of Playwright starts `npm run dev`, which the owner forbade against
any database that is not a throwaway, and the configuration of Playwright was
not touched by this round.

### The deviations of the round from `tasks.md`

| # | Deviation | Why |
|---|---|---|
| 34 | The tax templates of the company are read by a new route with pricing permissions (`GET /api/sales/tax-context`), and not by the accounting module. | The boundary of round 1 (`a branch-limited person reads neither the templates of the register nor the ones of the invoice`) made the invoice of a cashier impossible to save. The route reads the price rules of the company and no amount and no ledger, and it names the tenant in its query. |
| 35 | Round 2 allowed `taxComputedOnServer` when the screen could not read the templates. Round 4 removed that fallback and requires readable tax context before payment or invoice creation. | The saved sale must match the amount collected, and partial returns must carry the tax of the returned lines. |
| 36 | The totals of the screen of the work order live in a module (`src/lib/work-orders/screen-totals.ts`) and not in the screen. | The screen of the work order is too large to be tested as a unit, and the totals of the screen are the money rule of the station. A module is the only place where the screen and the test can meet. |
| 37 | The share of the ingredient of a recipe is an exact decimal (`costPrice × quantity × 100 / (100 − waste)`) and never the float `1 − waste/100`. | The money module refuses a value with more than 15 significant digits, and `0.9990000000000001` is one. The module of the money is not touched. |
| 38 | The number of the selection of the daily summary is kept in the state of the screen and not only in a ref. | The render compares the answer with the selection it waits for, and a ref read during a render is an error of the lint gate (`react-hooks/refs`). The behaviour is the same: the answer of a superseded read never reaches the screen. |
| 39 | The isolation of the update and of the delete of a recipe and of its line was closed in the routes of the recipe: every query names the tenant, and the update of a line checks the company of the item it writes. | The review of round 2 found the read and the add of a line isolated, and the update and the delete of the recipe and of its line isolated by RLS alone, which the principle I does not accept. | The `PUT` and the `DELETE` of `/api/recipes/[id]` and of `/api/recipes/[id]/ingredients/[ingredientId]` name the tenant in every query, and the update of a line refuses the item of another company. `src/app/api/__tests__/recipes-tenant-isolation.pglite.test.ts` carries the two companies. |
| 40 | The guard of the screen of the estimate compares the new approval with the approval that is saved now, and not with the original amount. | A markdown of `0%` after a saved markdown is the approval of the original, and the guard that compared with the original dropped it. | The guard of `handleSaveItemReview` and the guard of the field of the markdown compare with the approval that is saved, so leaving the field alone changes nothing and a markdown of `0%` clears the discount. |

The seven deviations are written in the Complexity Tracking of `plan.md` now
(the findings P3-11 of the round 1 ask for it).

## Review round 4 (2.7c+d)

- Both POS screens and sales invoice creation block payment or saving when
  `/api/sales/tax-context` fails and offer a retry. The sale request no longer
  supports `taxComputedOnServer`. The server verifies the submitted total and
  derives tax exemption from the customer's record.
- `repriceLegacySaleTax` supports older clients that submit legacy tax
  components when no templates resolve. It prices those components on discounted
  line amounts before the route checks the sale total.
- `/api/branches/options?includeInactive=true` accepts `createSales` for receipt
  time-zone lookup. Tenant and branch scope still apply.

## Phase 8 — US6: shared and remaining live screens (2.7g)

> The part covers the tasks T064–T076. The review, the commit and the pull request are the orchestrator's steps and are not run here.

**Branch**: `feat/i18n-2-7ghi`
**Base of the part**: `0f3235db287b27eedb58e752735666c22a32a3c1` (the head of the branch before the part)
**The diff of the part**: 37 files changed and 5 files added, 1267 insertions and 208 deletions (the log of the execution included).

### The evidence before the fix

The part is written tests first. Four suites are new and six suites that were already there are extended with the assertions of the presentation.

| Suite | What it proves | Before the implementation | After |
|---|---|---|---|
| `src/components/ui/__tests__/pagination.test.tsx` (extended, 2 tests added, 17 in the suite) | the counts of the pager in the language of the screen and not with the default locale of the runtime; the indexes of the pages stay raw | 1 of 17 failed with a real assertion failure | PASS, 17 tests |
| `src/components/ui/__tests__/editable-grid.cells.test.tsx` (extended, 4 tests added, 17 in the suite) | the quantity of a cell through the shared layer, the exact money of a currency cell, the precision of a number cell and the reuse of one formatter over the rows | 1 of 17 failed with a real assertion failure | PASS, 17 tests |
| `src/components/ui/__tests__/editable-grid.keyboard-and-callbacks.test.tsx` (extended, 1 test added, 8 in the suite) | the keyboard of a numeric cell survives the migration and the quantity is read through the shared layer | 1 of 8 failed with a real assertion failure | PASS, 8 tests |
| `src/components/workspace/blocks/__tests__/NumberCardBlock.test.tsx` (extended, 2 tests added, 7 in the suite) | the money of a money card and the count of a non-money card through the shared layer and not with the default locale of the runtime | 1 of 7 failed with a real assertion failure | PASS, 7 tests |
| `src/components/workspace/charts/__tests__/BarChart.test.tsx` (extended, 3 tests added, 7 in the suite) | the abbreviated values of the chart in the compact form of the language, the labels of the axis and the tooltips, and the order of the points | 1 of 7 failed with a real assertion failure | PASS, 7 tests |
| `src/lib/workspace/__tests__/formatting.pglite.test.ts` (new, 6 tests) | the weekday and the month in the language of the screen, the values of the chart and the order of its rows, the shape of the answer of the route, the zone of each tenant and the count of the reads of the settings | 3 of 6 failed with a real assertion failure | PASS, 6 tests |
| `src/components/chat/__tests__/formatting.test.tsx` (new, 4 tests) | the distance to a conversation, the separation of the messages of today and of yesterday, the day of a message in the effective zone and the day of an older message | 4 of 4 failed with a real assertion failure | PASS, 4 tests |
| `src/app/c/[slug]/appointments/__tests__/formatting.test.tsx` (new, 2 tests) | the civil date of an appointment in the language of the screen and the time of the appointment in the clock of the tenant | 2 of 2 failed with a real assertion failure | PASS, 2 tests |
| `src/components/files/__tests__/FileDetailPanel.formatting.test.tsx` (new, 3 tests) | the size of a file with the grouping of the language, the timestamps of the file in the zone of the screen, and the name of the file left as it is | 1 of 3 failed with a real assertion failure | PASS, 3 tests |
| `src/app/c/[slug]/settings/notifications/logs/__tests__/page.company-only.test.tsx` (extended, 2 tests added, 4 in the suite) | the notification logs of the company only, with the scope of the screen left as it was | a characterization suite: 4 passed before and after | PASS, 4 tests |

The evidence of the failure was taken **without touching the working tree**. The files of `HEAD` (the ten changed modules of the part and the closure of their imports) were extracted with `git archive` into the ignored folder `jest-cache/failbefore/`, and a jest configuration (`jest-cache/failbefore/jest.failbefore.config.js`) maps the ten changed modules to those copies through `moduleNameMapper`. The suites of the part then run against the implementation of the base and against the tests of the part, so the failures that follow are the failures of the new tests against the code they were written for. The run of the ten suites: **9 suites failed, 1 passed; 16 tests failed, 59 passed, 75 in total**.

Fifteen of the sixteen failures are the assertions of the part. The sixteenth is an artefact of the harness and not a signal of the formatting: the assertion of the barrel (`expect(BarrelPagination).toBe(Pagination)`) compares the direct import with the barrel import, and the barrel of the working tree imports the current file relatively, so the two are two modules under the harness. The assertion passes in the ordinary run of the suite.

The failure of the pager and of the grid, before the implementation:

```text
FAIL src/components/ui/__tests__/pagination.test.tsx
  ● Pagination through the shared formatting layer (station 2.7) › groups the counts of the pager with the language of the screen and not with the default locale of the runtime
    TestingLibraryElementError: Unable to find an element with the text: 26-50 / 1,234,567. This could be because the text is broken up by multiple elements. In this case, you can provide a function for your text matcher to make your matcher more flexible.

FAIL src/components/ui/__tests__/editable-grid.cells.test.tsx
  ● EditableGrid — the formatting of station 2.7 › reads the quantity of a cell through the shared layer and not with the default locale of the runtime
    TestingLibraryElementError: Unable to find an element with the text: 1,234. This could be because the text is broken up by multiple elements. In this case, you can provide a function for your text matcher to make your matcher more flexible.

FAIL src/components/ui/__tests__/editable-grid.keyboard-and-callbacks.test.tsx
  ● EditableGrid — the keyboard behavior with the formatting of station 2.7 › keeps the keyboard of a numeric cell and reads the quantity through the shared layer
    TestingLibraryElementError: Unable to find an element with the text: 2. This could be because the text is broken up by multiple elements. In this case, you can provide a function for your text matcher to make your matcher more flexible.
```

The failure of the cards, of the charts and of the labels of the workspace, before the implementation:

```text
FAIL src/components/workspace/blocks/__tests__/NumberCardBlock.test.tsx
  ● NumberCardBlock through the shared formatting layer › reads the count of a non-money card through the shared layer and not with the default locale of the runtime
    TestingLibraryElementError: Unable to find an element with the text: 1,234,567. This could be because the text is broken up by multiple elements. In this case, you can provide a function for your text matcher to make your matcher more flexible.

FAIL src/components/workspace/charts/__tests__/BarChart.test.tsx
  ● BarChart through the shared formatting layer (station 2.7) › writes the abbreviated values of the chart in the compact form of the language
    expect(received).toContain(expected) // indexOf
    Expected substring: "مليون"
    Received string:    "0400.0K800.0K1.2M1.6M2.0Mيناير"

FAIL src/lib/workspace/__tests__/formatting.pglite.test.ts
  ● the labels of the workspace charts (PGlite) › names the days of the week in the language of the screen
    expect(received).not.toMatch(expected)
    Expected pattern: not /^[A-Za-z]/
    Received string:      "Sun"

  ● the labels of the workspace charts (PGlite) › names the months in the language of the screen
    expect(received).not.toMatch(expected)
    Expected pattern: not /^[A-Za-z]/
    Received string:      "Jul"

  ● the labels of the workspace charts (PGlite) › keeps the values of the chart and the order of its rows
    expect(received).toBe(expected) // Object.is equality
    Expected: "الكمية المباعة"
    Received: "Qty Sold"
```

The failure of the chat, of the appointments and of the files, before the implementation:

```text
FAIL src/components/chat/__tests__/formatting.test.tsx
  ● the chat through the shared formatting layer › names the distance to a conversation in the language of the screen
    TestingLibraryElementError: Unable to find an element with the text: قبل 5 دقائق. This could be because the text is broken up by multiple elements. In this case, you can provide a function for your text matcher to make your matcher more flexible.

  ● the chat through the shared formatting layer › separates the messages of today and of yesterday in the language of the screen
    TestingLibraryElementError: Unable to find an element with the text: اليوم. This could be because the text is broken up by multiple elements. In this case, you can provide a function for your text matcher to make your matcher more flexible.

  ● the chat through the shared formatting layer › reads the day of a message in the effective zone and not in the zone of the runtime
    TestingLibraryElementError: Unable to find an element with the text: اليوم. This could be because the text is broken up by multiple elements. In this case, you can provide a function for your text matcher to make your matcher more flexible.

  ● the chat through the shared formatting layer › names an older message with the day it falls on
    TestingLibraryElementError: Unable to find an element with the text: 14 ديسمبر 2023. This could be because the text is broken up by multiple elements. In this case, you can provide a function for your text matcher to make your matcher more flexible.

FAIL src/app/c/[slug]/appointments/__tests__/formatting.test.tsx
  ● the appointments through the shared formatting layer › names the day of an appointment in the language of the screen
    Unable to find an element with the text: /5 يناير 2024/. This could be because the text is broken up by multiple elements. In this case, you can provide a function for your text matcher to make your matcher more flexible.

  ● the appointments through the shared formatting layer › writes the time of an appointment in the clock of the tenant
    Unable to find an element with the text: 2:30 م. This could be because the text is broken up by multiple elements. In this case, you can provide a function for your text matcher to make your matcher more flexible.

FAIL src/components/files/__tests__/FileDetailPanel.formatting.test.tsx
  ● the file panel through the shared formatting layer › writes the timestamps of a file in the language and in the zone of the screen
    expect(received).toBeNull()
    Received: <span class="text-pp-fg">Jan 5, 2024, 05:30 AM</span>
```

### The tasks of the part

| Task | State | Evidence |
|---|---|---|
| T064 | done | The three suites of the pager and of the grid are extended (2, 4 and 1 tests added): the counts of the pager in the language of the screen, the quantity of a cell through the shared layer, the exact money of a currency cell, the precision of a number cell, the reuse of one formatter over the rows of the grid, and the keyboard of a numeric cell with its callbacks. |
| T065 | done | `NumberCardBlock.test.tsx` (2 tests added) and `BarChart.test.tsx` (3 tests added): the money of a money card, the count of a non-money card, the abbreviated values of the chart in the compact form of the language, the labels of the axis, the tooltips, the order of the points, and the reuse of the initialized formatting resources by the labels with the same options. |
| T066 | done | `src/lib/workspace/__tests__/formatting.pglite.test.ts` (new, 6 tests): two tenants with two zones, the weekday and the month in the language of the screen, the values of the chart and the order of its rows, the shape of the answer of the route, and the count of the reads of the settings (the same for a dataset of one row and for a dataset of a hundred rows). |
| T067 | done | `src/components/chat/__tests__/formatting.test.tsx` (new, 4 tests) and `src/app/c/[slug]/appointments/__tests__/formatting.test.tsx` (new, 2 tests): the distance to a conversation, the separation of today and of yesterday, the day of a message in the effective zone, the day of an older message, the civil date of an appointment and the time of the appointment in the clock of the tenant. |
| T068 | done | `src/components/files/__tests__/FileDetailPanel.formatting.test.tsx` (new, 3 tests) and the suite of the notification logs (2 tests added): the size of a file with the grouping of the language, the timestamps of the file in the zone of the screen, the name of the file left as it is, and the scope of the screen of the logs (the company only) left as it was. |
| T069 | done | `src/components/ui/pagination.tsx` and `src/components/ui/editable-grid.tsx` read the shared layer: the counts of the pager are separated from the indexes of the pages, the quantities from the canonical edits, and the money from the calculation inputs. The grid builds the context of the formatting **once** and hands it to every cell of every row. |
| T070 | done | `NumberCardBlock.tsx`, `ChartBlock.tsx`, `BarChart.tsx`, `LineChart.tsx`, `PieChart.tsx` and `DoughnutChart.tsx`: the money and the counts of the card, the abbreviations of the values, the percentages, the labels and the tooltips, all through the shared layer and not through the locale of the runtime. |
| T071 | done | `src/lib/workspace/metrics.ts` and `src/app/api/workspace/chart-data/route.ts`: the names of the days and of the months come from the shared layer, the words of the datasets, of the statuses and of the payment methods come from the namespace `workspace` with the legacy words as a fallback, the values and the order of the rows do not change, the settings of the tenant are read once per answer (and not once per row), and the shape of the answer of the route is the shape it has always had. |
| T072 | done | `src/app/c/[slug]/files/page.tsx` and `src/components/files/FileDetailPanel.tsx`: the size of a file, the instant of a file and the names of the files, with the names and the historical payloads left as they are. The screens `settings/page.tsx`, `settings/activities/page.tsx` and `settings/notifications/logs/page.tsx` carry no change: they read no date, no time and no number of their own (the logs read the table that 2.7c already migrated), and their suite is a characterization suite that passed before and after. |
| T073 | done | Only the dates of `dealership/imports/page.tsx`, of `dealership/imports/[id]/page.tsx` and the mileage of `dealership/inventory/page.tsx` are migrated. `dealership/reports/page.tsx` carries no change (it reads no date, no time and no number). Every PM3 path of the dealership import (the module `src/lib/dealership/import-currencies.ts`, `formatImportMoney`, `sumImportMoney`, `toImportDbAmount` and the money of the rows) is byte-identical to the base — see the deviation 33. |
| T074 | done | `src/app/account/messages/page.tsx`, `src/app/account/messages/[conversationId]/page.tsx`, `src/components/chat/ConversationList.tsx`, `src/components/chat/MessageList.tsx` and `src/app/sys-control/(protected)/messages/MessagesClient.tsx`: the distance to a conversation, the day of a message, the separation of today and of yesterday, and the language fallback outside the context of a tenant. The list of the messages shares one reference. |
| T075 | done | `src/app/c/[slug]/appointments/page.tsx` and the detail of the appointment. The detail of the appointment lives in `src/app/(dashboard)/appointments/[id]/page.tsx` and the route of the tenant is a re-export of it, so the live screen is that file. The civil date, the wall time and the name of the zone follow the language of the screen and the settings of the tenant. `src/app/api/appointments/route.ts` carries no change: the calculations of the zone of the operation stay as they were. |
| T076 | done | The trace of `src/app/(dashboard)/layout.tsx` and of the consumers that the register of T003 lists is written below. The ten suites of T064–T068 pass (75 tests), the count of the reads of the settings of the workspace is the same for one row and for a hundred rows, the formatters of the grid and of the charts are built once per screen, and the answers of the route of the chart data keep their shape. |
| review, commit, pull request | orchestrator | Not run here, by the decision of the owner. |

### The shared layer of the part

The part needed three additions to the layer of 2.7a, and they are additive:

| Addition | File | Why |
|---|---|---|
| `formatWeekday(value, { style })`, `formatMonth(value, { style })`, `formatDayNumber(value)` | `src/i18n/formatting.ts` | The names of the days and of the months of the charts of the workspace, and the comparison of the day of a message with today and with yesterday, are reads of the shared layer and not calls of `Intl` inside a consumer. The week and the month are read in the zone of the context (UTC inside the layer, as the other civil reads of the layer). |
| `sumDecimals(values)` | `src/lib/money/money.ts` | The total of the footer of the grid is a sum of decimals: the sum is exact at the widest scale and is not rounded. The private helper of the module was renamed `sumDecimalValues` and the public one carries the name that the module of the money of the server uses. |
| `loadNamespace(locale, namespace)` | `src/i18n/messages.ts` | The route of the chart data reads the words of the namespace `workspace` on the server, one namespace and not the whole set. |
| `getTenantPresentationSettings(db, tenantId)` | `src/lib/utils/tenant-settings.ts` (new) | The route of the chart data reads the currency, the zone, the pattern of the date and the clock of the tenant in one query and not in four. |

### The money of the part

The grid of the part is the only surface of the part that computes money: the total of its footer is the sum of the decimals of its cells, computed with `sumDecimals` of the money module and written with `formatMoney` of the shared layer. No cell of the part writes the product of a float. The money of the dealership, of the charts, of the cards and of the files is read (never computed), so the behaviour of the currency does not change (K1).

### The ui-sdk inventory of the part

| Component | File | SDK equivalent or `none, reason` | Public contract kept |
|---|---|---|---|
| `Pagination` | `src/components/ui/pagination.tsx` | `@ui-sdk/react/pagination` (the wrapper of the station is already the SDK-backed one) | The named export, the props of the pager, the callbacks of the page and the index of the page |
| `EditableGrid`, `EditableCell` | `src/components/ui/editable-grid.tsx` | `@ui-sdk/react/checkbox` for the cell of the selection; the grid is the composition of the SDK-backed local wrappers | The named exports, the columns, the rows, the callbacks of the edit and of the manual save |
| `NumberCardBlock` | `src/components/workspace/blocks/NumberCardBlock.tsx` | none, the card is the display of one number | The named export and its props |
| `ChartBlock` | `src/components/workspace/blocks/ChartBlock.tsx` | none, the block is the host of the chart and of its own header | The named export, the scope and the key of the chart |
| `BarChart`, `LineChart`, `PieChart`, `DoughnutChart` | `src/components/workspace/charts/*.tsx` | none, the charts draw with the chart library of the project; the legend, the axis and the tooltip are the display of the values | The named exports, the data and the options |
| `FileDetailPanel` | `src/components/files/FileDetailPanel.tsx` | none, the panel is the display of the metadata of a file | The named export, the file and the callbacks |
| `ConversationList` | `src/components/chat/ConversationList.tsx` | none, the list is the display of the conversations; the search is the SDK-backed local wrapper `Input` | The named export, the conversations and the callback of the selection |
| `MessageList` | `src/components/chat/MessageList.tsx` | none, the list is the display of the messages; the actions are the SDK-backed local wrapper `Button` | The named export and its props |
| `MessagesClient` | `src/app/sys-control/(protected)/messages/MessagesClient.tsx` | `@ui-sdk/react/input` for the field of the search | The default export and its props |
| `FilesPage` | `src/app/c/[slug]/files/page.tsx` | none, the screen is the list of the files; the buttons and the pager are the SDK-backed local wrappers | The default export, the filters and the rows |
| `AppointmentsPage` | `src/app/c/[slug]/appointments/page.tsx` | none, the screen is the table of the appointments; the buttons, the inputs and the pager are the SDK-backed local wrappers | The default export, the filters, the rows and the actions |
| `AppointmentDetailPage` | `src/app/(dashboard)/appointments/[id]/page.tsx` | none, the screen is the file of the appointment; the controls are the SDK-backed local wrappers | The default export, the appointment and the callbacks |

No new component is built by the part, so no new primitive is needed. The touch targets of the touched controls keep the `min-h-[44px] xl:min-h-0` rule, and the tables of the part keep their `overflow-x-auto` box, so the columns scroll inside it.

### The translations

The part adds keys to its own namespaces only: `ui.chat.today` and `ui.chat.yesterday` (the words that separate the messages of today and of yesterday), and in the namespace `workspace`: `charts.unknown`, `charts.datasets.*` (7 keys), `charts.paymentMethods.*` (7 keys) and `blocks.status.invoice_created`. The files `messages/en/common.json`, `messages/ar/common.json`, `messages/en/nav.json` and `messages/ar/nav.json` carry no diff. The key sets of the two files of every namespace of the part stay identical: `ui` 171 keys on both sides, `workspace` 119 keys on both sides.

### The trace of the live screens (T076)

The layout `src/app/(dashboard)/layout.tsx` redirects every request of the group: to `/c/<slug>/dashboard` when the account has a company, to `/account` when it has none, and to `/login` when there is no session. The pages of the group are therefore **redirect-only**, except the ones whose implementation a route of `/c/[slug]` re-exports. The detail of the appointment is one of them (`src/app/c/[slug]/appointments/[id]/page.tsx` is `export { default } from '@/app/(dashboard)/appointments/[id]/page'`), so that implementation is a live path and the part migrated it.

The consumers of the register of T003 (`docs/pospay/STATION_2_7_CALL_SITES.md`) that are still live and still carry a call of the old formatting, and where they belong:

| Group | Screens | Disposition |
|---|---|---|
| The part (2.7g) | the pager, the grid, the cards and the charts of the workspace, the route of the chart data, the files, the panel of a file, the messages of the account and of the super admin, the appointments, the dates of the dealership import and the mileage of its inventory | migrated by this part |
| The inventory and the purchasing (2.7e, the other team) | `items`, `items/serial-numbers`, `serial-numbers`, `stock-movements`, `stock-transfers`, `stock/temperature-zones`, `suppliers`, `restaurant/deliveries`, `restaurant/waste-log` | out of the scope of this part, not touched |
| The accounting, the reports and the staff (2.7f, the other team) | `accounting/**`, `hr/**`, `settings/staff`, `my/advances`, `my/commissions`, `insurance-companies`, `insurance-estimates/[id]` | out of the scope of this part, not touched |
| The dealership, outside the four files of T073 | `dealership/allocations`, `dealership/dealers/[id]`, `dealership/financing`, `dealership/inventory/[id]`, `dealership/payments`, `dealership/sales`, `dealership/test-drives`, `dealership/trade-ins`, `dealership/warranties` | T073 names the four files of the phase; these screens are left to the reconciliation of the inventory of T098 and T099 |
| The settings and the restaurant, outside the files of T072 | `settings/ai-logs`, `settings/commissions`, `settings/gift-cards`, `settings/import-export`, `settings/notifications`, `settings/notifications/sms-log`, `settings/system-audit`, `restaurant/reservations` | out of the scope of this part, left to the reconciliation of the inventory of T098 and T099 |

### The gates of the part

| Gate | Command | Result |
|---|---|---|
| Lint | `npx eslint` on the 37 changed and added TypeScript files (one batch of 60) | PASS, 0 errors and 0 warnings |
| Migrations | `npm run validate:migrations` | PASS, 160 files, 0000 to 0159, no duplicate |
| The new and the extended suites of the part | the ten suites of T064–T068 | PASS, 10 suites, 75 tests |
| The affected areas | `src/components/ui`, `src/components/workspace`, `src/components/chat`, `src/components/files`, `src/lib/workspace`, `src/lib/money`, `src/i18n`, the appointments, the messages of the account, the messages of the super admin, the route of the chart data, the files, the dealership, the settings and the legacy copy of the appointments | PASS, 89 suites, 949 tests |
| The whole suite | `npx jest --ci --maxWorkers=4 --testTimeout=60000` | PASS, exit code 0: 677 suites passed (4 skipped), 8118 tests passed (8 skipped, 2 todo), 1433.079 s |
| The journeys of the browser | the workflows of the screens of the part | SKIPPED: there is no `E2E_*` variable in this session, and the project of Playwright starts `npm run dev`, which the owner forbade against any database that is not a throwaway |

No schema file and no journal file changed: `src/lib/db/schema.ts` and `drizzle/meta/_journal.json` carry no diff, and `db:migrate`, `db:push`, `db:seed*` and `drizzle-kit` were never run.

### The deviations of the part from `tasks.md`

| # | Deviation | Why |
|---|---|---|
| 32 | The evidence of the failure of the part was taken with a harness (the files of `HEAD` extracted into `jest-cache/failbefore/` and mapped through `moduleNameMapper`) and not by putting the implementation back in the working tree. | The owner asked for the evidence of the failure to be a real assertion failure, and the commands that change the working tree are not allowed in this session. The harness reads the same files of the base, and the working tree keeps the migration of the part and nothing else. The one assertion that the harness breaks (`expect(BarrelPagination).toBe(Pagination)`) is an artefact of the mapping and not a signal of the formatting: it passes in the ordinary run. |
| 33 | The money of the dealership import is untouched: `src/lib/dealership/import-currencies.ts`, `formatImportMoney`, `sumImportMoney`, `toImportDbAmount` and the money of the rows of the imports are byte-identical to the base, and the four files of T073 carry the dates and the mileage only. | PM3 excludes every pre-existing non-GCC dealership import currency path, and T073 asks for the exclusion and the reference of the backlog ticket to be recorded. The exclusion was recorded by T025 with its ticket, and T073 reconciles the diff with it; the migration of the money of those paths is not part of this station. |
| 34 | Calculated currency cells without a custom `render` use `formatting.formatMoney` with the column precision. | The shared formatter applies the screen language and preserves the decimal value in calculated currency cells. |
| 35 | The answer of the route of the chart data takes the language of the screen from the cookie `pp_locale` and then from the parameter `locale`, and falls back to `en` (the legacy English words) when neither is there. | The route carries no layout of its own, so it has no language of the screen; the cookie is the language the browser carries, the client of the screen sends its own language in the query, and the legacy answer stays the legacy answer. The route holds no cache of its own: the settings of the tenant are read once per answer, the formatters are built once per answer, and the answer of the route is never kept between two requests. |
| 36 | The suite `src/app/c/[slug]/dealership/imports/__tests__/legacy-lkr-display.test.tsx` was changed: it renders the screens with `renderWithIntl` and its mock of the company now carries `useCompanyOptional`. | The screens of the imports read the shared layer, and the shared layer reads the language of the screen (the provider of the tenant) and the settings of the company. The suite rendered the screens without the provider and without the optional company, so it fell over after the migration. The behaviour of the screens is unchanged, and the assertions of the suite (the badge of the legacy LKR, the formula of the import and the figures that are not calculated) still hold. |
| 37 | The journeys of the browser of the part are not run. | There is no `E2E_*` variable in this session, and the project of Playwright starts `npm run dev`, which the owner forbade against any database that is not a throwaway. |

---

## Phase 9 — US7: Shared print documents (2.7h)

> The part covers the tasks T077–T086. The review, the commit and the pull request are the orchestrator's steps and are not run here.

**Branch**: `feat/i18n-2-7ghi`
**Base of the part**: `0a96792cd804f0709b93ebc8c535dea44580375e` (the head of the branch before the part)

### The evidence before the fix

The part is written tests first. One suite is new, three suites that were already there are extended, and one suite (the executor) is extended with the coverage of the two execution paths.

| Suite | What it proves | Before the implementation | After |
|---|---|---|---|
| `src/components/print/__tests__/templates.test.tsx` (extended, 13 tests added, 33 in the suite) | the date of the receipt in the pattern, the clock and the zone of the captured context, the same document in Arabic with the Latin digits of the product, the dates of the other six documents, the grouping of the amounts, the identifiers of the documents, the balance of the purchase invoice for the six currencies (the authoritative balance of the money module and the display policy of the currency, separately), and the exact comparison of a discrepancy of a stock transfer | 4 of 33 failed with a real assertion failure | PASS, 33 tests |
| `src/components/print/__tests__/PrintPreview.test.tsx` (extended, 3 tests added, 12 in the suite) | the capture of the pattern, the clock and the zone when the preview opens, the capture kept while the page changes its language and its settings, and a new capture when the preview is opened again | 3 of 12 failed with a real assertion failure | PASS, 12 tests |
| `src/components/print/__tests__/receipt-widths.test.tsx` **(new, 10 tests)** | the grouped amounts at 58 mm, 80 mm and A4 (the maximum of the sale column and the larger synthetic maximum), the sign of a refund, the trailing zeros of an amount, and the direction of a mixed code in an Arabic receipt | 1 of 10 failed with a real assertion failure | PASS, 10 tests |
| `src/lib/print/__tests__/print-executor.test.ts` (extended, 2 tests added, 13 in the suite) | the frame and the popup carry the same composed document, the same captured language and the same direction, and the identifier of the document is escaped in both | a characterization suite: 13 passed before and after | PASS, 13 tests |
| `src/hooks/__tests__/usePrint.test.tsx` (extended, 2 tests added, 5 in the suite) | the context of the tenant captured when the preview opens, and the capture of the language, the title and the content before the first wait of the direct print | 1 of 5 failed with a real assertion failure | PASS, 5 tests |
| `src/lib/print/__tests__/print-context.test.ts` **(new, 4 tests)** | the zone of the capture (the document, the branch, the tenant, then Kuwait, and an invalid zone skipped on its own), the convention of the language for the pattern and for the clock, and the formatters of a captured context | a characterization suite of the module that the part adds: the module *is* the capture, so it cannot fail before it exists | PASS, 4 tests |

The evidence of the failure was taken **without touching the working tree**, the same way the phase 8 took it. The print modules of the delivery head were extracted with `git archive` into the ignored folder `jest-cache/failbefore9b/` (the seven templates, `document-labels.ts`, `PrintPreview.tsx`, `usePrint.ts`, `print-executor.ts`, the types of the printer and the four message files they read), and a jest configuration (`jest-cache/failbefore9b/jest.failbefore9.config.js`) maps those modules to the copies of the head through `moduleNameMapper`. The two modules that the part adds (`src/lib/print/print-context.ts` and `src/components/print/print-formatting.tsx`) stay as they are: they are the capture itself, and the failure that is measured is the failure of the *consumers* of the capture.

The run of the five suites against the implementation of the base: **4 suites failed, 1 passed; 9 tests failed, 64 passed, 72 in total**. The sixth suite (`print-context.test.ts`, the characterization of the module that the part adds) brings the run of the six suites to **4 suites failed, 2 passed; 9 tests failed, 68 passed, 77 in total**.

The run was repeated in the session that continued the part (2026-12-13), against the same harness and the same copies of the head: the same nine failures, the same 68 passes, and the same 77 tests. The copies of the harness were compared with `git show HEAD:<file>` one by one: they are the implementation of the base.

The failures before the implementation:

```text
FAIL src/components/print/__tests__/templates.test.tsx
  ● the captured context of the seven printed documents (station 2.7h) › writes the date of the receipt in the pattern and in the clock of the tenant
    TestingLibraryElementError: Unable to find an element with the text: /01\.12\.2026 12:30/.

  ● the captured context of the seven printed documents (station 2.7h) › writes the date of the receipt in Arabic with the Latin digits of the product
    TestingLibraryElementError: Unable to find an element with the text: /01\.12\.2026 12:30/.

  ● the captured context of the seven printed documents (station 2.7h) › writes the dates of the other six documents in the pattern and in the clock of the tenant
    TestingLibraryElementError: Unable to find an element with the text: /02\.12\.2026 11:00/.

  ● the captured context of the seven printed documents (station 2.7h) › marks a real discrepancy of a stock transfer and not a difference of a hundredth
    expect(received).not.toContain(expected) // indexOf
    Expected substring: not "bg-yellow-50"
    Received string:        "border-b bg-yellow-50"

FAIL src/components/print/__tests__/PrintPreview.test.tsx
  ● the captured context of the print preview (station 2.7h) › captures the pattern, the clock and the zone of the tenant when the preview opens
    TestingLibraryElementError: Unable to find an element with the text: /01\.12\.2026 12:30/.

  ● the captured context of the print preview (station 2.7h) › keeps the captured context while the page changes its language and its settings
    TestingLibraryElementError: Unable to find an element with the text: /01\.12\.2026 12:30/.

  ● the captured context of the print preview (station 2.7h) › captures a new context when the preview is opened again
    TestingLibraryElementError: Unable to find an element with the text: /01\.12\.2026 12:30/.

FAIL src/hooks/__tests__/usePrint.test.tsx
  ● the captured context of a printed document › captures the settings of the tenant when the preview opens
    expect(received).toBe(expected) // Object.is equality
    Expected: "ar|DD.MM.YYYY|24h|Asia/Kuwait|KWD"
    Received: "none"

FAIL src/components/print/__tests__/receipt-widths.test.tsx
  ● the widths of the printed receipt (station 2.7h) › keeps the direction of a mixed code in an Arabic receipt
    expect(received).not.toBeNull()
    Received: null
```

The dates of the documents of the base are written with `toLocaleDateString('en-US', …)` and `toLocaleString('en-US', …)`: they carry the month of the runtime in English, the digits of the runtime in an Arabic document, and the zone of the machine. The failure of the receipt in Arabic is the failure of the digits: the base wrote "١ ديسمبر ٢٠٢٦، ٩:٣٠ ص" where the product writes Latin digits in the pattern of the tenant.

The assertions of the money of the balance of the purchase invoice **passed before and after**: the display of the base and the display of the part agree on the text, because the presentation of the base dropped the noise of the float before it rounded. They are the characterization of the K1 result and not a signal of the migration; the guarantee that the part adds is the *path* of the balance (the exact difference of the money module, and not a float of a browser), and the assertion "does not feed a rounded display value back into the balance" pins it.

### The tasks of the part

| Task | State | Evidence |
|---|---|---|
| T077 | done | `src/components/print/__tests__/templates.test.tsx` (12 tests added): the date of the receipt in the pattern, the clock and the zone of the captured context in English and in Arabic (with the Latin digits of the product), the dates of the other six documents, the grouping of the amounts, the identifiers of the documents left as they are, and the balance of the purchase invoice for the six currencies — the authoritative balance (`subMoney`) and the display policy asserted separately, and the guarantee that the rounded display of the total never becomes an input of the balance. |
| T078 | done | `src/components/print/__tests__/PrintPreview.test.tsx` (3 tests added): the capture of the pattern, the clock and the zone when the preview opens, the capture kept while the page changes its language and the settings of the tenant, and a new capture when the preview is opened again. The language and the title of the existing suite keep their assertions. |
| T079 | done | `src/lib/print/__tests__/print-executor.test.ts` (2 tests added): the frame carries the composed content, the captured language, the direction and the escaped title, and the popup carries the same document. `src/hooks/__tests__/usePrint.test.tsx` (2 tests added): the context of the tenant captured when the preview opens, and the capture of the language, the title and the content before the first wait of the direct print. The existing assertions of both suites are kept. |
| T080 | done | `src/components/print/__tests__/receipt-widths.test.tsx` (new, 10 tests): the three widths (58 mm, 80 mm and A4), the grouped maximum of the sale column (99,999,999,999.999) and the larger synthetic maximum (9,999,999,999,999.999), the sign of a refund (-1,234.500), the trailing zeros of an amount (0.500), and the direction of a mixed code inside an Arabic receipt. |
| T081 | done | The print snapshot of `src/components/print/PrintPreview.tsx`, `src/hooks/usePrint.ts` and `src/components/print/templates/document-labels.ts` carries the context of the document: the language, the date pattern, the clock, the effective zone, the currency and the reference time. The capture happens before the loading of the settings, it is kept while the preview stays open, and reopening captures a new one. The public props, the exports and the shape of the return of `usePrint` are kept (`previewLocale` stays; `previewContext` is added). |
| T082 | done | `src/lib/print/print-executor.ts` consumes the content that was composed for the print and the captured language in the two execution paths: the frame and the popup are built by the same document builder (`buildStandaloneDocument`), and the popup adds only the script that prints the window (`buildPopupDocument`, extracted so the parity is testable). The escaping of the title and the behaviour of the execution are unchanged. |
| T083 | done | `src/components/print/templates/ReceiptTemplate.tsx` reads the captured context: the amounts through `formatMoney`, the instant through `formatDateTime` in the zone and in the clock of the document, the quantities through `formatQuantity`, and the comparisons of the discounts and of the change through the comparison of the money module (`isPositiveAmount`), not through `parseFloat`. The grouping, the sign and every fractional digit of the KWD amounts are kept. |
| T084 | done | `src/components/print/templates/PurchaseInvoiceTemplate.tsx` and `PurchaseOrderTemplate.tsx` read the captured context. The balance of the invoice is no longer a float: it is `subMoney(total, paidAmount, currency)`, the exact difference of the two stored amounts at the minor unit of the currency, and the display is applied to that result afterwards. `subMoney` was checked for its suitability: it rounds at the minor unit of the currency, which is the K1 rule, so KWD, BHD and OMR keep the third decimal and SAR, AED and QAR keep the second one. |
| T085 | done | `src/components/print/templates/EstimateTemplate.tsx`, `SalesOrderTemplate.tsx`, `StockTransferTemplate.tsx` and `WorkOrderTemplate.tsx` read the captured context: the dates, the amounts, the quantities and the counts. The document numbers, the source values and the semantic markup are kept; the codes of a mixed direction are isolated with `<bdi>` where the value stands on its own. The sums and the comparison of the stock transfer are the exact decimals of the money module, never a float of a browser (the regression of the difference of a hundredth is proved by the new test of the suite of the templates). |
| T086 | done | The work order and insurance estimate detail routes return the authorized document branch time zone and tenant currency. Round 2 extends the same contract to the purchase invoice, purchase order and sales order. `PrintPreview` captures those values with the locale, title and tenant date and clock settings when it opens. The Chromium receipt layout suite runs independently of the application browser journeys (see deviation 39). |
| review, commit, pull request | orchestrator | Not run here, by the decision of the owner. |

### The shared layer of the part

The part needed two additions to the layer of 2.7a, and they are additive:

| Addition | File | Why |
|---|---|---|
| `capturePrintContext(input)` and `createPrintFormatting(context)` | `src/lib/print/print-context.ts` | The context of a printed document is a value that is captured once and kept: the language, the date pattern, the clock, the effective zone (PM5), the currency and the reference time. The module is framework free, so the preview, the hook and the tests capture the same context. |
| `PrintFormattingProvider` and `usePrintFormatting()` | `src/components/print/print-formatting.tsx` | The preview hands the captured context to the templates. A template that is printed outside a preview (a test, a document that is not printed through the preview) reads the live context of the screen through the shared layer, so it never fails and never reads a setting of its own. |

The templates read the context through `usePrintDocument()` (`document-labels.ts`), which keeps its public shape and adds the formatters of the document.

### The money of the part

The money of the part is computed with the money module, never with a float:

| Place | Before | After |
|---|---|---|
| The balance of the purchase invoice | `parseFloat(total) - parseFloat(paidAmount)` | `subMoney(total, paidAmount, currency)` — the exact difference at the minor unit of the currency (K1), and the display is applied to that result |
| The totals of the stock transfer | `items.reduce((sum, item) => sum + parseFloat(item.quantity), 0)` | `sumDecimals(items.map((item) => item.quantity))` — the exact sum of the stored quantities, rounded by nobody. A quantity that is not a number is left out of the sum instead of making it a `NaN` (`decimalQuantityText`) |
| The amounts of the seven documents | `displayMoney(value, currency, { symbol })` (the locale of the runtime) | `formatting.formatMoney(value, { currency, symbol })` — the same rounding at the same minor unit, with the grouping and the digits of the language of the document |
| The discounts, the change and the amounts above zero | `parseFloat(value) > 0` | `isPositiveAmount(value, currency)` — the comparison of the money module, at the minor unit of the currency |
| The discrepancy of a stock transfer | `Math.abs(parseFloat(received) - parseFloat(requested)) > 0.01` | `compareMoneyExact(received, sumDecimals([requested, '0.01']))` and `compareMoneyExact(received, sumDecimals([requested, '-0.01']))` — the exact difference of the money module. A difference of exactly 0.01 is not a discrepancy; the float of the base read it as 0.010000000000000009 and marked the line |

The thermal receipt uses the shared formatter for the currency symbol and amount. Chromium verifies the symbol's visual position and the sign beside the digits in English and Arabic. The K1 matrix retains its currencies, scales and rounding rules.

### The ui-sdk inventory of the part

| Component | File | SDK equivalent | Public contract kept |
|---|---|---|---|
| `PrintPreview` | `src/components/print/PrintPreview.tsx` | SDK Dialog and Select, plus the SDK-backed Button and Input in `src/components/ui` | The existing props and export are retained. `branchTimeZone` and `currencyCode` are optional capture inputs. |
| The seven templates | `src/components/print/templates/*.tsx` | none, reason: the printed documents are the markup of a sheet of paper, not the controls of a screen; they carry no interactive primitive | the props and the exports of the seven templates are unchanged |

No new component is built by the part, so no new primitive is needed. The touch targets of the touched controls keep the `min-h-[44px] xl:min-h-0` rule, and the tables of the printed documents are the tables of a sheet of paper: they keep every column and scroll inside their own box.

### The translations

The part adds no key and touches no message file: the words of the seven documents were already in the namespace `print`, in the two languages. The files `messages/en/common.json`, `messages/ar/common.json`, `messages/en/nav.json` and `messages/ar/nav.json` carry no diff, and the key sets of the two files of the namespace `print` stay identical.

### The gates of the part

| Gate | Command | Result |
|---|---|---|
| Type check | `npx tsc --noEmit --incremental false -p .` | PASS, no error (run again in the session that continued the part, after the last change) |
| Lint | `npx eslint` on the 21 changed and added TypeScript files (one batch of 60) | PASS, 0 errors and 2 warnings (the two warnings of the page of the work order are of the base, at its lines 12 and 655) |
| Migrations | `npm run validate:migrations` | PASS, 160 files, 0000 to 0159, no duplicate |
| The new and the extended suites of the part | the six suites of T077–T080 and the suite of the capture | PASS, 6 suites, 77 tests (run in the session that continued the part, `--maxWorkers=2`) |
| The affected areas | the work orders, the insurance estimates and the point of sale (the two pages of T086 and the receipt of the point of sale) | PASS, 8 suites, 62 tests: `background-refresh`, `payment-balance`, `assessor-form-refresh`, `receipt-i18n`, `shift-recovery`, `cart-quantity-return`, `performers-cart`, `company-only-reads` |
| The whole suite | `npx jest --ci --maxWorkers=4 --testTimeout=60000` | NOT RUN in the session that continued the part: another implementer runs the phases 6 and 7 in parallel on another worktree, and the owner forbade a full run in parallel. The orchestrator runs the whole suite once, on the merged candidate |
| The whole lint | `npx eslint .` | NOT RUN in the session that continued the part, for the same reason; the lint of every changed and added file is green, and the orchestrator runs the whole lint on the merged candidate |
| Browser coverage | `PRINT_LAYOUT_BROWSER=1`, `receipt-widths.test.tsx` | Chromium measures the rendered `ReceiptTemplate` at 58 mm and 80 mm in English and Arabic. The application browser journeys were not run. |

### The continuation of the part (2026-12-13)

A session that was stopped for a lack of memory left the part in the working tree without a commit. The session that continued it reviewed the whole diff of the part, kept it, finished it and checked it again.

| What | Result |
|---|---|
| The review of the diff of the part | The migration of the seven templates, the capture of the preview, the hook and the executor were kept as they are: the public props, the exports, the language, the title and the captured settings are unchanged, and the money of the part is the money of the module. |
| The one float that was left | The comparison of the discrepancy of a stock transfer was still `Math.abs(parseFloat(received) - parseFloat(requested)) > 0.01`. It is now the exact comparison of the money module, and a new test proves that a difference of exactly 0.01 is not a discrepancy. The test fails against the implementation of the base (the float of the base reads 0.29 - 0.3 as 0.010000000000000009 and marks the line) and passes against the implementation of the part. |
| The evidence before the fix | The harness was checked file by file against `git show HEAD:<file>`: the copies are the implementation of the base. The run was repeated: the same nine failures and the same 68 passes. |
| The gates | The type check, the lint of the changed files, the migrations and the suites of the part were run again after the last change. The whole suite and the whole lint are left to the orchestrator (another implementer runs the phases 6 and 7 in parallel). |

No schema file and no journal file changed: `src/lib/db/schema.ts` and `drizzle/meta/_journal.json` carry no diff, and `db:migrate`, `db:push`, `db:seed*` and `drizzle-kit` were never run.

### The deviations of the part from `tasks.md`

| # | Deviation | Why |
|---|---|---|
| 38 | The evidence of the failure of the part was taken with a harness (the print modules of `HEAD` extracted into `jest-cache/failbefore9b/` and mapped through `moduleNameMapper`) and not by putting the implementation back in the working tree. | The owner asked for the evidence of the failure to be a real assertion failure, and the commands that change the working tree are not allowed in this session. The harness reads the same files of the base, and the working tree keeps the migration of the part and nothing else. The two modules that the part adds stay as they are, because they are the capture itself and not a consumer of it: the failure that is measured is the failure of the consumers of the capture. |
| 39 | The application browser journeys were not run. | The opt-in Chromium receipt layout suite uses generated markup and runs without an app server or database. Targeted Jest suites cover preview capture, reopening and direct print. |
| 40 | T086 includes functional changes in the detail routes and preview entry points. | The effective branch time zone and tenant currency travel with the authorized document response and are captured by the shared preview. |
| 41 | The identifier of a mixed direction is isolated with `<bdi>` only where the value stands on its own (the number of the receipt, the code of a line, the reference of a payment, the code of a warehouse). | The label and the value of a line stay in one text node, because the assertions of the existing suite of the documents read them as one text ("Plate: 12345", "PO: PO-4001") and the markup of a printed document is part of its contract. |

### Review closeout (2.7h)

| Round | Finding | Fix and evidence |
|---|---|---|
| 1 | Work order and estimate previews lacked document branch time zones. | Detail routes return branch time zone and tenant currency. Two-tenant PGlite reads and template assertions cover authorization and the day boundary. |
| 1 | Purchase invoice balance could disagree with the payments route. | Both operands are normalized to the currency minor unit before subtraction. Template and PGlite tests cover rounding order. |
| 1 | Preview currency could follow live settings. | `PrintPreview` captures currency when opening. Preview tests cover a company settings change while open and a fresh capture on reopening. |
| 1 | Direct print could reuse stale paper settings. | `usePrint` reads current paper settings for each direct print, covered by its hook tests. |
| 1 | Thermal widths lacked browser measurements and RTL amounts needed isolation. | Chromium measures grouped and signed amounts on 58 mm and 80 mm paper in both locales. Round 1 recorded 14 passing tests with `PRINT_LAYOUT_BROWSER=1`. |
| 1 | Work order part quantities were typed as integers. | The template accepts decimal strings. Round 2 corrects the display of their storage scale. |
| 1 | Preview controls needed SDK components and 44 px touch targets. | SDK Dialog and Select drive the preview. Tests cover the controls, touch target classes and keyboard focus. |
| 2 | P2-1. Work order parts printed storage padding. | Parts use the same quantity formatter as hours. The template test checks `2.000` displays as `2` and `0.500` displays as `0.5`. |
| 2 | P2-2. Purchase invoice, purchase order and sales order previews used live currency and omitted the branch time zone. | The GET routes return tenant-scoped print metadata and preserve branch authorization. PGlite covers both tenants and out-of-branch reads. The sales order page test switches company currency while a preview is open and verifies reopening uses the refreshed document currency. |
| 2 | P3. The thermal receipt assembled its own currency symbol. | `ReceiptTemplate` uses the shared formatter with `symbol: true`. Chromium checks the visual symbol position, sign and printable bounds in both locales. |

Round 2 recorded seven assertion failures before the fixes. After the fixes, TypeScript and ESLint on the changed TypeScript files passed. The ten targeted Jest files passed 189 tests when run individually with `--maxWorkers=2`, and `receipt-widths.test.tsx` passed all 16 tests with `PRINT_LAYOUT_BROWSER=1`.

Pre-existing coverage gap. `ReceiptTemplate` and the `usePrint` hook have no production consumer. The live POS receipt is HTML built by `src/app/c/[slug]/pos/page.tsx` and sent through `quickPrint`. The Chromium measurements cover `ReceiptTemplate` only.


## 2.7i — SMS and email

Phase 10 (US8) working tree based on `2fccd01d59c755e8a001d096deb81ff266f2a5ca`, stacked on PR #171 (2.7h). The implementation follows the owner's 2026-12-13 routing and local gate instructions.

| Task | Evidence |
| --- | --- |
| T087 | Preview tests cover explicit Arabic and English, both clocks, Gregorian year rollover, civil dates and wall times. The six GCC currency cases pin K1 storage and subtraction independently of the rendered amount. |
| T088 | Tests pin verified recipient preference, validated self-service language and Arabic fallback for manual and unlinked addresses. The manual route verifies the saved staff preference with an opposite operator language. The automatic job runs without a request. |
| T089 | Three separate entry points use real migrated PGlite with two tenants and the `app_user` role. Fixtures cover foreign IDs, branch and company restrictions, distinct tenant settings, recipient resolution, actual notification logs and deduplication. |
| T090 | Delivery, substitution, sanitizer and batch tests cover OTPs, encoded URLs, token spelling, entered text, HTML escaping, historical log content and partial batch results. Country-resolution coverage remains in the checkpoint. |
| T091 | Renderer, automatic trigger, sender settings, usage and notification persistence use tenant transactions and explicit tenant predicates. Provider calls run outside those transactions. Automatic deduplication still uses five minutes and checks each channel's own destination. |
| T092 | Shared formatters render exact decimal strings. The renderer uses the sales API's `readSalePaymentAllocations` and `saleOutstanding` calculation. Authorized document branches supply the zone with tenant and Kuwait inheritance. One composition reference supplies the current date, time and year. |
| T093 | The editor preview and variable picker use typed examples and the delivery formatters. The active editor locale and authorized company currency, date and clock settings drive the sample. |
| T094 | The manual handler validates named template, entity and recipient references. A refused recipient keeps its ordered failure result while valid destinations send. Company-screen authorization remains enforced. Automatic triggers retain system-tenant scope and refuse foreign record references. |
| T095 | System emails use a Gregorian footer year in the Kuwait zone and Latin digits for OTP and invitation expiry counts. OTP persistence and the displayed expiry share a 10-minute lifetime. Registration keeps validated flow language. Account recovery keeps verified preference before flow language. Recovery transport, signed tokens and URLs retain their existing behavior. Catalogue changes are paired in `communications`. |
| T096 | The company templates page test opens the editor and verifies the 24-hour clock, civil date, AED balance and matching variable-picker sample. Independent notification persistence results are recorded below. |

The tests-first preview run failed eight assertions on the base. All six arithmetic assertions held before the display checks failed. The renderer fixture's authoritative KWD balance was `1200.566` for a `1234.567` invoice with a persisted `34.001` cash payment. The base rendered `1,234.566` using the stale `0.001` sale header. The candidate renders `1,200.566` in the shared currency presentation. The base trigger sent once when the context supplied a foreign customer ID with an explicit destination. The base manual route returned HTTP 200 for an unavailable foreign template. The candidate refuses those paths. A separate red check exposed the system email footer's host-calendar year at the Kuwait year boundary.

### UI SDK inventory (T005)

| Component | File | SDK equivalent and contract |
| --- | --- | --- |
| Template editor | `src/components/notifications/TemplateEditor.tsx` | SDK-backed Modal, Button, Input and Label wrappers and SDK Checkbox preserve editor props, callbacks and fields. |
| Channel and trigger selects | `src/components/notifications/TemplateEditor.tsx` | SDK Select, Label, Trigger, Content and Item. Existing labels and selected machine values are preserved. Triggers and options have 44 px minimum height below 1280 px. |
| SMS and email body fields | `src/components/notifications/TemplateEditor.tsx` | SDK Textarea keeps controlled values, rows, placeholders and focus handlers. Text fields have 44 px minimum height below 1280 px. |
| Variable picker | `src/components/notifications/VariablePicker.tsx` | SDK Button and existing SDK-backed Modal. Picker props, callbacks and token names are preserved. Variable actions have 44 px minimum height below 1280 px. |

### Verification

The notification isolation checkpoint in `plan.md` used three separate commands with `--ci --maxWorkers=2 --runTestsByPath <file>` under the owner's single-file Jest instruction.

| Entry point | Tests | Result |
| --- | ---: | --- |
| `renderTemplate` — `renderer.tenant.pglite.test.ts` | 8 | PASS |
| `triggerNotification` — `auto-trigger.tenant.pglite.test.ts` | 1 | PASS |
| `POST /api/send-notification` — `route.tenant.pglite.test.ts` | 1 | PASS |

Targeted Jest passed 179 tests in 16 files. Preview, recipient locale, delivery, substitution, email sanitation, manual batch and automatic country routing accounted for 101 tests beyond the checkpoint. Company page and editor wiring accounted for nine tests, touch targets for six, messages for 30, and OTP rate limits, self-service locale and account recovery for 23. No external SMS or email was sent.

The OTP rate-limit regression initially returned 500 because its transport mock replaced a module that exported the shared lifetime. Moving the constant to the transport-independent OTP policy restored all four PGlite tests and kept the stored window at 10 minutes.

Migration numbering validation passed for 160 existing files. The schema, migrations and both `common` and `nav` catalogues have zero diff. Live viewport measurements and cross-channel Playwright belong to Phase 11. Phase 10 used the company page DOM test and touch-target assertions without running the dev server.

Final gates passed. TypeScript used `tsc --noEmit --incremental false -p .`. ESLint covered every changed or new TypeScript and TSX file with zero problems. The 60 bilingual `communications` keys and their placeholder lists match. `git diff --check` passed.

## Phase 11 — Integration and delivery (2.7j)

Working tree on `feat/i18n-2-7j`, based on `8f257e2147d4b8322d3fe4b9d535bf191c2dd1c9`. The owner assigned this implementation directly and limited local gates to changed-file ESLint and individually invoked Jest files with two workers. Browser execution, review, publication and post-merge operations remain with the delivery team.

| Task | Result |
| --- | --- |
| T097 | Recursive key and nonempty-value checks cover all shipped catalogues. ICU argument signatures include nested branches and cover `ui`, `workspace`, `print` and `communications`. Plural assertions vary the numeric selector separately from the grouped display value. 36 catalogue tests and 12 plural tests passed. |
| T098 | The [delivery register](STATION_2_7_DELIVERY_CALL_SITES.md) contains 2,392 call sites, of which 2,020 are outside tests. Its additional matches include shared helpers, date-fns imports, the live inline receipt and static legacy imports. The original T003 expression set counts 2,130 versus the refreshed T003 baseline of 2,070. Native date calls fell from 161 to 129, time calls from 34 to 22 and number locale calls from 182 to 139. The planning baseline of 535 used a narrower set. Caller, contract and reachability classification is incomplete for rows marked for review. |
| T099 | Fixed grouped grid counts, invalid nested table sections, the print CSS placeholder and the ledger's host-dependent posting date and dropped negative amount. Outstanding visible paths include item and stock-transfer quantities, HR dates, settings, restaurant views and accounting report families. The register records locations for the remaining trace. |
| T100 | Paired edits to `ui`, `workspace` and `print`. The `communications` checks passed with its existing catalogues. All four `common` and `nav` files have zero diff against the 2.7j base. |
| T101 | `09-formatting-responsive.spec.ts` implements the eight locale and viewport combinations, measures page width and touch targets and checks table columns, phone font and final-column access. It requires explicit fixture entries and can check Escape and focus return for fixture dialogs. Complete touched-component and screen coverage and fixture validation remain open. |
| T102 | `10-formatting-channels.spec.ts` implements a persisted return read, a simulated checkout replay with the real POS print frame, render of the shared receipt template, snapshot reuse and fresh capture, mixed-locale template substitution and an exact API reread. It measures the signed text against printable bounds on 58 mm, 80 mm and A4. The shared template has no production receipt-preview consumer. The test therefore renders that template with the captured provider and measures the output in Chromium when the orchestrator runs it. Actual shared preview interaction and independent delivery entry-point results are separate; this specification uses simulated notification substitution. |
| T103 | Pending orchestrator execution. Commands and fixture contract below. |
| T104 | Reviewed the priority components and migrated the daily summary and ledger controls below. The station-wide individual component and browser audit remains open. |
| T105 | Reran ten focused PGlite files and added a two-tenant regression for the ledger route. The confirmed paths and remaining coverage gaps are below. |
| T106 | 2.7j changes 26 Drizzle relation definitions in `src/lib/db/schema.ts` to composite `(tenantId, id)` references. All 11 target tables already have `tenantId NOT NULL`. The changes affect relations only, so no migration is needed. `drizzle/` and `drizzle/meta/_journal.json` have zero branch diff. The branch base already includes salon migration 0160. |
| T107 | TypeScript passed with `node node_modules/typescript/bin/tsc --noEmit --incremental false -p .`. |
| T108 | ESLint passed with zero warnings or errors on changed and new code under the owner's scope. |
| T109 | `node scripts/validate-migration-numbers.js` passed for all 161 migration files, 0000 through 0160. |
| T110 | 424 targeted tests passed across 33 files using `node node_modules/jest/bin/jest.js --ci --maxWorkers=2 --runTestsByPath <file>`, one file per invocation. Four opt-in Chromium cases were skipped. The whole-repository suite was outside this run. |
| T111–T115, T117 | Pending browser and audit evidence, independent review, candidate identity, publication, merge and read-only operations as applicable. |

PM3 remains covered by [STATION-2.7-PM3-EXCEPTION-01](#t025--the-pm3-boundary). The 2.7j diff leaves dealership currency files and callers untouched. The earlier T073 date and mileage changes are recorded in 2.7g.

### Failing regressions before fixes

| Regression | Observed on the prior implementation | Verified result |
| --- | --- | --- |
| ICU and CSS placeholder | Five catalogue assertions failed. The English grid and shortcut messages ignored the raw ICU count. Both CSS placeholders raised `MALFORMED_ARGUMENT`. | Catalogue signatures and formatting pass. The English grid test now expects the singular `1 item`. |
| Grid count and HTML | Both locales lacked `1,234` for 1,234 rows. The separate DOM regression found an inner `tbody` and React reported invalid table nesting. | Grouped text and valid DOM pass, with original grouping, total, keyboard and callback checks. |
| General ledger presentation | Both locale assertions found `1/5/2026` instead of `05.01.2026`. The rendered debit cell displayed a dash for `-1234.567`. | Both locales show the civil-date pattern and retain the sign and decimal digits. Account code `001100` is preserved. |
| General ledger tenant query | The two-tenant test captured the count query without an explicit `gl_entries.tenant_id` predicate. The account join compared IDs alone. | Both statements name the tenant. Account and cost-centre filters bind to tenant-qualified joins. Foreign accounts return no rows, and stored date and decimal strings round-trip. |

### Priority ui-sdk audit

| Component | Exact file | SDK equivalent or gap | Public contract checked |
| --- | --- | --- | --- |
| DocumentCommentsAndActivity | `src/components/ui/document-comments.tsx` | Button and Input wrappers, Timeline. Tab constituent audit open. | Named export, entity selectors and realtime/comment behavior. 13 tests passed. |
| Timeline / TimelineItem | `src/components/ui/timeline.tsx` | SDK Timeline and Timeline parts. Native show-more control remains for review. | Item data, dates, status text and max-items behavior. |
| ActivityFeed | `src/components/ui/timeline.tsx` | Timeline inside existing form. Native text field and submit button remain suitable migration candidates. | Optional input and trimmed comment callback. |
| ActivityList | `src/components/ui/timeline.tsx` | SDK Timeline and item, marker, title and time parts. | Props and maximum-item behavior. The timeline file test suite passed all 13 tests. |
| Pagination | `src/components/ui/pagination.tsx` | SDK Pagination with native render adapter for disabled steps. Page-size select remains open. | The native disabled state, page numbers, count, and page and page-size callbacks. 17 tests passed. |
| EditableGrid / EditableCell | `src/components/ui/editable-grid.tsx` | SDK Checkbox and Button/Input wrappers. No editable data-grid primitive in the installed SDK. Link and select constituents need the remaining audit. | Generic props, callbacks, raw edits, keyboard behavior, grouping, totals and save. 40 tests across three files passed. |
| DailySummaryPage | `src/app/c/[slug]/pos/daily-summary/page.tsx` | No SDK equivalent for route data/shift presentation. SDK Button for print and shift expand, SDK-backed Input for the date. | Business date, filters and API remain stable. Focus and `aria-expanded` stay on the keyboard-operated shift action. 24 tests across two files passed. |
| GeneralLedgerPage / GeneralLedgerPageInner | `src/app/c/[slug]/accounting/general-ledger/page.tsx` | No SDK equivalent for ledger route and semantic data table. SDK Select for account, voucher and cost centre. SDK-backed Input and Button for date bounds and clear. SDK-backed Pagination. | Date and filter values sent to the same endpoint. Ledger account and voucher identifiers remain verbatim. The voucher selection preserves the request's machine value and returns focus to the trigger. 11 component tests passed. |
| PrintPreview | `src/components/print/PrintPreview.tsx` | SDK Dialog and Select with shared formatting provider. | Captured preferences, reopening and keyboard focus behavior. 15 tests passed. |

### Tenant and precision evidence

| Path | Scope and evidence |
| --- | --- |
| Tenant layout and settings | The layout resolves presentation from session tenant context. `formatting-context.pglite.test.ts` passed 13 tests, including the actual production-loader query parity at 1 and 100 rows. |
| Sales | `formatting.tenant.pglite.test.ts` passed six cases for owned, foreign and branch-scoped sales and original stored amounts. |
| POS daily summary | `route.timezone.pglite.test.ts` passed 12 cases. The selected branch is authorized before the tenant-and-branch timezone query. Invalid, aggregate and refused requests do not expose the optional header. |
| Transfers and accounting | Branch-scoped transfer (5), accounting refusal/rollback (8), scoped reports (7), money reports (7) and branch report (14) suites passed. The ledger regression covers count and data joins independently. The separate aggregate-timezone family and per-path transfer and accounting audit remain open. |
| Notification renderer, background trigger and manual route | Independent PGlite suites passed 8, 1 and 1 tests respectively. Renderer and manual delivery use `withTenant`; the background trigger derives system-tenant scope. Each path checks tenant identity and authorized reference loads. Preview substitution independently passed 18 tests. |
| Workspace chart data | `formatting.pglite.test.ts` passed eight tests, including one actual settings read for both the small and large datasets and equal statement counts. The chart route uses `withTenant`, company-screen authorization and tenant-specific settings. |
| K1 / print | Independent currency storage (11), arithmetic (36), display (13) and POS receipt (30) tests passed. The static receipt width suite passed 12 with four opt-in Chromium cases left to browser execution. Formatting performance passed six tests, including equal formatter construction counts for the 1- and 100-row cases. |

### Continuation from `122504df`

| Task | Continuation result and remaining work |
| --- | --- |
| T097, T100 | Existing completion retained. All 36 catalogue tests and 12 plural tests passed again. `common` and `nav` have zero diff against the integration base in both languages. |
| T098 | Regenerated the [delivery register](STATION_2_7_DELIVERY_CALL_SITES.md) with 2,444 occurrences, 2,046 outside tests. It records the call text, JSX output or control-attribute context where detectable, and static importers that bypass the legacy dashboard layout. Native date, time and locale-string calls are 100, 21 and 133, down from 129, 22 and 139 at the start of this continuation. The expanded scanner also includes counts, weekdays, months and day comparisons. The original T003 expression set now counts 2,051 versus the recorded T003 baseline of 2,070. Rows marked for caller verification still need semantic and reachability review. The 2.7j PM3 paths retain zero diff. |
| T099 | Item and transfer displays keep fractional quantities. Transfer, serial detail, HR recovery and self-service, restaurant delivery and reservations, accounting, audit and operational reports use shared date, clock, quantity and percentage formatters where changed. The tests for transfer quantities, HR recovery, HR self-service, delivery time and stock movement exposed the old output in both locales. All ten passed after the fixes. The register still flags the all-items serial search, warehouse stock, legacy purchase-order receipt quantities, insurance estimate quantities, balance-sheet and profit-and-loss variances, settings, and in-scope dealership dates and counts. Remaining fixed-English restaurant captions and raw outputs without an inventoried helper also require review. |
| T101 | 101 distinct screen keys map to existing route files, including the stock workspace and live dashboard. Added setup actions for reports, mixed-direction row checks, and dialog keyboard/focus checks at every width. The isolated records, selectors, per-dialog states and browser evidence still need provisioning and validation. Shared component usage outside this list needs a route-by-route check. |
| T102 | Added both maximum-amount fixtures for all three papers, direction and reopened capture checks, and separate simulated SMS and escaped email assertions. Browser run pending. A production shared receipt-preview interaction for the persisted return is still required by the spec. The browser test renders the actual shared receipt template as standalone HTML and tests the inline POS print frame. Independent renderer, automatic and manual notification tests ran in embedded PGlite. |
| T103 | Pending orchestrator execution. Use the commands and fixture contract below. |
| T104 | [Component and path audit](STATION_2_7_DELIVERY_AUDIT.md) records 155 named JSX declarations. Timeline uses existing SDK-backed Button and Input wrappers, and its 13 tests pass. Native interactive constituents are identified for review. Remaining work includes Pagination page-size select, EditableGrid select/link contracts, constituent controls across the indexed screens, and individual props, refs, keyboard, name and focus evidence. |
| T105 | The [tenant-path audit](STATION_2_7_DELIVERY_AUDIT.md#t105--changed-backend-source-and-tenant-predicate-trace) indexes 43 paths with wrapper and predicate evidence. The stock-movement PGlite regression found an ID-only item join and now passes with a tenant-qualified join. The report still uses tenant presentation context when a single branch is selected. The PM5 multi-branch, reversed-order, single-branch and invalid-zone cases from T056/T058 remain open. The indexed purchase and purchase-order child reads, sales-order/work-order and recipe child reads, and other flagged filters need explicit tenant predicate and two-tenant caller verification. Some filters run after parent authorization. |
| T106, T109 | See T106 above for the branch's relation changes. Migration paths have zero branch diff. Migration numbering validation passed for 0000–0160. |
| T107–T110 | TypeScript passed. ESLint inspected all 52 changed code files with zero errors or warnings. The targeted Jest continuation passed 206 tests in 19 files, one file per Jest invocation. The full suite is still due under T110. |
| T111–T115, T117 | Pending complete audit, browser evidence and full gate, then independent review, publication and post-merge verification as applicable. |

The targeted PGlite counts were 13 for the layout formatting context and its 1/100-row query check, 8 for the workspace chart context and its 1/100-row query check, 12 for daily-summary timezone and refusal metadata, 5 for transfers, 15 for branch reports, 7 for scoped reports, 7 for money reports, and 8, 1 and 1 for the independent notification renderer, automatic trigger and manual route. Notification preview parity passed 18 tests and shared PrintPreview passed 15.

The delivery register flags 303 live JSX display expressions for policy review, plus 158 native conversions without a confirmed consumer, 81 indirect formatting helper uses, 388 plain decimal adapter calls and 20 remaining API-path entries requiring contract checks. These are review queues. A verified display adapter, infrastructure serialization and an unresolved display regression can have the same syntax.

### Continuation from `d431deed`

| Task | Result and remaining work |
| --- | --- |
| T097 / T100 | 36 message tests and 12 plural tests passed. The receipt action adds one paired key under the sales namespace. Both `common` files and both `nav` files have zero diff. |
| T098 | Refreshed the [executable register](STATION_2_7_DELIVERY_CALL_SITES.md) to 2,444 occurrences, including 2,042 outside tests. The T003 expression set counts 2,037 against its 2,070 baseline. The remaining review dispositions still require caller-level classification and resolution of visible findings. PM3 dealership currency paths have zero diff against the integration base. |
| T099 | The new regressions failed against the previous displays. The invoice and estimate lines dropped grouping or fractional digits, serial dates followed the fixed English pattern, comparison percentages omitted grouping, and notification return totals dropped the sign. Both locales pass after the changes. Remaining visible work includes the receipt quantities on the live legacy purchase-order detail, indirect stock quantities in item selectors, in-scope dealership presentation, settings and residual restaurant captions. Other rows awaiting semantic review remain in the delivery register. |
| T101 | The Kuwaiti UI bootstrap and source-checked fixtures for sale detail and the stock-movement report use the canonical app-created return. The other 99 screen keys still need records, selectors and explicit table or dialog states. |
| T102 | Specification and authenticated receipt-preview entry point complete. The sales screen, POS print and shared receipt use the same persisted return. Shared preview uses the active paper settings with the captured locale and authorized branch timezone. Inline, shared preview and simulated notification share the exact signed total rule. The browser paper and screenshot evidence belongs to T103. |
| T103 | Left open for the orchestrator. The commands and seed contract are below. |
| T104 | Page-size and grid select now use SDK controls and retain existing callbacks, values, labels and focus contracts. The grid LinkField already uses the SDK Combobox. Also migrated the stock report and serial filters and the estimate part input. Remaining work is constituent-level review and browser verification for the additional components in the [audit](STATION_2_7_DELIVERY_AUDIT.md). |
| T105 | Actual PGlite handlers cover the new stock-movement PM5 behavior, sale/daily-summary branch metadata and five detail routes with explicit tenant predicates. The report discards a stale result even if a branch switch happens after a report date is cleared. The layout and workspace settings loaders were rerun against their query assertions. Remaining work covers flagged ID-only mutation queries, delegated write helpers and one-to-one relations, plus broader aggregate report coverage. |
| T106 / T109 | See T106 above for the branch's relation changes. Migration paths have zero branch diff. Migration numbering passed for 161 files, `0000` through `0160`. |
| T107 | `node node_modules/typescript/bin/tsc --noEmit --incremental false -p .` passed after the final code change. |
| T108 | ESLint checked 82 changed code files relative to the integration base, with zero errors. The pre-existing POS checkout-recovery effect still emits one `react-hooks/exhaustive-deps` warning for `t`. |
| T110 / T111 | 314 targeted Jest tests passed in 28 files, using `--ci --maxWorkers=2 --runTestsByPath` with one file per invocation. Full Jest, complete fixture/browser evidence and the complete T098/T104/T105 audits remain prerequisites for delivery verification. |
| T112–T115 / T117 | Independent review and debate, final identity, publication, merge and post-merge checks remain downstream. |

This continuation uses base `8f257e2147d4b8322d3fe4b9d535bf191c2dd1c9` and existing HEAD `d431deed90dcb2c8f74f2a51957a2e60211c090a`. During verification the local `pospay/main` ref advanced to `857731b45962ef5f80e3fadf6f40fbf39d04a1b7`, leaving HEAD two commits ahead and 22 behind that ref. The work is in the original worktree. Freshness and gates need to be checked again on the coordinated delivery candidate.

The tenant verification reran the two production settings-query suites at 1 and 100 rows (layout 13, workspace 8), the sale-detail suite (6), branch reports (17), daily-summary PGlite and component suites (12 each), recipes (7, 2 and 5) and scoped transfers (5). Three independent notification entry points passed (renderer 10, automatic 1 and manual 1). These runs used embedded PGlite or component fixtures and generated no external deliveries.

#### T098 caller dispositions reviewed in this continuation

| Source | Verified consumer and disposition |
| --- | --- |
| `src/app/(dashboard)/sales/[id]/page.tsx` and `src/components/print/templates/ReceiptTemplate.tsx` | The company route re-exports the archived-location sales file. Its table and receipt are live. Receipt line quantity stays decimal text and the preview takes the same signed presentation total as POS. |
| `src/app/c/[slug]/pos/page.tsx` and `src/lib/sales/presentation-total.ts` | The POS writes live inline HTML with the shared formatter, then calls `quickPrint`. The signed total helper serves the inline receipt, shared preview, and notification output. The sales API preserves the positive header and negative line amounts. |
| `src/lib/notifications/templates/renderer.ts` | `sale_total` is recipient presentation. The allocation and outstanding calculations still consume the stored header value and retain their machine semantics. The tenants table lookup itself binds the tenant primary key from the verified render context. |
| `src/lib/reports/variance.ts` and `src/lib/reports/export.ts` | Balance sheet and profit-and-loss comparison cells use the shared money and percent formatters. The exporter still uses the existing row keys and plain numeric CSV serialization. |
| `src/lib/utils/menu-availability.ts` | The live `OrderDetailDrawer` passes the shared wall-clock formatter. The default formatter path has no live production consumer. |
| `src/lib/utils/pos-calculations.ts` and `src/lib/utils/validation.ts` | `getVarianceDescription` and `formatCurrencySimple` have no callers under `src/`. The private `formatPOSCurrency` is reached only from `getVarianceDescription`. |
| `src/lib/workspace/metrics.ts` | `GET /api/workspace/chart-data` is the production caller of `fetchChartData` and passes its authorized formatting context. The bare weekday fallback is a compatibility path. |
| `src/lib/utils/item-display.ts` and `src/app/(dashboard)/purchase-orders/[id]/page.tsx` | The stock label from `buildItemSearchOption` reaches live work-order and insurance-estimate selectors. The company purchase-order route re-exports the legacy detail and renders rounded receipt quantities. These remain visible findings. |

### PM must-ship scope for 2.7j

This working-tree pass is on `feat/i18n-2-7j` at `d2eda3bf`.

| Task | Disposition and exact remaining rows |
| --- | --- |
| T098 | **moved to 2.7-gap**. In the checked-in [call-site register](STATION_2_7_DELIVERY_CALL_SITES.md#the-register), every row carrying one of these exact Disposition values requires census reconciliation: “Outstanding visible display; verify presentation policy”, “Native conversion; verify display, form state, computation or serialization”, “Indirect formatting helper; confirm caller contract”, “Plain decimal adapter; verify caller preserves the intended value contract”, “API path; confirm machine contract or indirect display”, and “Shared money adapter; check currency-prefix and locale contract where displayed”. Identify each occurrence by File, Line, Expression and Call expression as printed there. Reconcile the now-corrected T099 occurrences against the existing row identities during that census. |
| T104 | **moved to 2.7-gap**. Every named JSX declaration row in the [component inventory](STATION_2_7_DELIVERY_AUDIT.md#t104--component-inventory) retains its unverified component or constituent contracts and browser evidence. The [nine control-contract rows](STATION_2_7_DELIVERY_AUDIT.md#continuation-control-contracts) carry the existing local evidence. The remaining browser checks for those rows are also in 2.7-gap. |
| T101 uncovered | **moved to 2.7-gap**. The 99 screen keys below require app-created records, fixture selectors and view states, and browser evidence. Shared component usage outside the responsive screen list also needs caller verification. The canonical fixture keys are `sales/detail` and `accounting/reports/stock-movement`. |

#### Deferred T101 screen rows

| Area | Exact keys in `09-formatting-responsive.spec.ts` |
| --- | --- |
| accounting | `accounting/bank-accounts/detail`, `accounting/budgets`, `accounting/dunning-types`, `accounting/fiscal-years`, `accounting/journal-entries`, `accounting/opening-balances`, `accounting/period-closing`, `accounting/recurring-entries`, `accounting/recurring-entries/detail`, `accounting/reports/item-profitability`, `accounting/reports/payment-collection`, `accounting/reports/purchase-by-supplier`, `accounting/reports/sales-by-customer`, `accounting/reports/sales-pipeline`, `accounting/reports/saved`, `accounting/reports/shrinkage-report`, `accounting/reports/vehicle-aging`, `accounting/reports/warranty-tracker`, `accounting/reports/waste-analysis`, `accounting/settings`, `accounting/audit`, `accounting/commission-settlements`, `accounting/general-ledger`, `accounting/payment-requests`, `accounting/reports/balance-sheet`, `accounting/reports/general-ledger`, `accounting/reports/profit-and-loss`, `accounting/reports/purchase-summary`, `accounting/reports/sales-summary`, `accounting/reports/stock-balance`, `accounting/reports/trial-balance` |
| hr | `hr/employee-advances`, `hr/employee-advances/detail`, `hr/salary-components`, `hr/employees`, `hr/payroll-runs/detail`, `hr/salary-slips/detail` |
| items | `items/serial-numbers/detail`, `items` |
| restaurant | `restaurant/deliveries`, `restaurant/recipes`, `restaurant/reservations`, `restaurant/waitstaff`, `restaurant/waste-log`, `restaurant/orders`, `restaurant/recipes/detail` |
| settings | `settings/gift-cards`, `settings`, `settings/activities`, `settings/salon-statements`, `settings/salon-statements/detail`, `settings/notifications/templates`, `settings/notifications/logs`, `settings/print-templates` |
| stock-transfers | `stock-transfers/new`, `stock-transfers`, `stock-transfers/detail` |
| account | `account/messages`, `account/messages/detail` |
| activity-log | `activity-log` |
| appointments | `appointments`, `appointments/detail` |
| auto-service | `auto-service` |
| buying | `buying` |
| customers | `customers` |
| dashboard | `dashboard` |
| dealership | `dealership/imports`, `dealership/imports/detail`, `dealership/inventory`, `dealership/reports` |
| files | `files` |
| insurance-estimates | `insurance-estimates`, `insurance-estimates/detail` |
| layaways | `layaways`, `layaways/detail` |
| my | `my/advances`, `my/commissions`, `my/salary-slips/detail` |
| pos | `pos`, `pos/daily-summary` |
| purchases | `purchases`, `purchases/detail` |
| purchase-orders | `purchase-orders`, `purchase-orders/detail` |
| reports | `reports` |
| sales | `sales` |
| sales-orders | `sales-orders`, `sales-orders/detail` |
| selling | `selling` |
| serial-numbers | `serial-numbers` |
| service-types | `service-types` |
| stock | `stock` |
| stock-movements | `stock-movements` |
| stock-takes | `stock-takes`, `stock-takes/detail` |
| suppliers | `suppliers` |
| vehicles | `vehicles` |
| work-orders | `work-orders`, `work-orders/detail` |

#### Dispositions (2.7-gap PR3)

- T098 census rows — deferred to T103 live evidence run; not covered by unit tests.
- T104 ui-sdk inventory — deferred to T103 live evidence run; not covered by unit tests.
- The 99 uncovered T101 screens — deferred to T103 live evidence run; not covered by unit tests.

#### Must-ship implementation

- The stock-movement report keeps its date-only column and uses the authorized zone to resolve the calendar day. The Jest fetch fixture includes the Response headers API. The original Arabic and English date and quantity assertions are unchanged.
- T099 adds regressions for fractional receipt and selector quantities, dealership civil dates, settings dates and quantities, and restaurant presentation. Receipt quantities use separate labels and numeric presentation so the digits of fractional values remain visible in both languages.
- T105 adds tenant predicates to flagged write and aggregate queries and tenant-qualified Drizzle relations for tenant-owned records. Shared vehicle types retain their existing RLS rules for system defaults. The Drizzle changes affect relation metadata only.
- This scope uses TypeScript, ESLint on changed code files, and individually invoked Jest files with two workers. Browser fixture evidence and the full Jest run were outside this pass.

| T105 path | Local proof |
| --- | --- |
| Stock movement | Dedicated test in `branch-reports.pglite.test.ts` asserts the tenant on the movement predicate and item join and exercises the report with two tenants. The separate timezone test covers authorized and refused branch selections. |
| Purchase, purchase-order, sales-order, work-order and estimate details | The same suite exercises the real GET handlers, line queries and joined customer relation. It checks owner writes and deletes, foreign tenant refusals and explicit tenant conditions on locks and deletes. |
| Work-order part and service writes | The same suite exercises add, update and delete with the owning tenant and a second tenant. It checks tenant conditions on the parent lock and child write statements. `branch-scope-child-writes.pglite.test.ts` covers branch refusals and side effects. |
| Purchase defaults, transaction overrides and item tax templates | The same suite resolves each tenant's own templates and components, and rejects the other tenant's override and item on an unscoped PGlite connection. The production callers pass the authenticated tenant into the shared resolver. |
| Inventory, purchasing, aged payables, tender and workspace aggregates | The same suite checks independent tenant data, predicates and joined presentation fields. It uses an unscoped PGlite connection for these helpers so RLS cannot mask a missing predicate. |

The targeted Jest gate passed 173 tests across 10 files, one file per invocation with `--maxWorkers=2 --runTestsByPath`. This includes 21 tests in `delivery-formatting.test.tsx` and 21 in `branch-reports.pglite.test.ts`. ESLint passed for all 51 changed TypeScript and TSX files. The four changed message catalogues parse as JSON. The final project-wide `tsc --noEmit` passed with its incremental cache in the temporary directory.

The work-order delete fixture removes its parts and services through their handlers before deleting the parent. The existing foreign keys restrict direct deletion while those child rows exist.

### T103 — orchestrator handoff

Use the exact delivery candidate at `http://localhost:3000` with a fresh throwaway database. The environment needs the app schema and disconnected or simulated payment, email and SMS providers. Start with no `e2e/.ui-test-state.json` from a different database. Keep the generated account state and the file at `FORMATTING_E2E_FIXTURES` out of the candidate. In the orchestrator process set `TEST_BASE_URL=http://localhost:3000` and set `FORMATTING_E2E_FIXTURES` to the fixture manifest's absolute path. Playwright's configured web server belongs to the orchestrator run.

```sh
npx playwright test --project=ui-workflows e2e/tests/ui-workflows/00-register-login.spec.ts e2e/tests/ui-workflows/01-setup-infrastructure.spec.ts e2e/tests/ui-workflows/02-master-data.spec.ts
```

Provision the canonical document through the app with these steps after registration and setup.

1. Use the retail owner from the generated state. Confirm KWD, `DD/MM/YYYY`, `24h` and `Asia/Kuwait` on its company, and `Asia/Kuwait` on the branch of its register. Leave one accessible POS register and enable cash. Turn off taxes and automatic outbound notifications for the fixture.
2. Create one stock-tracked, non-serial, non-batch item with no tax or discount and a selling price of `1234.567`. Use a unique name containing Arabic and Latin characters, for example `FormattingFixtureLongIdentifier0123456789 مرحباً ببيانات اختبار إيصال المرتجع`. Receive at least one unit into the register's own warehouse through the app.
3. Open a shift as that owner at the register with at least `1234.567` opening cash. Sell exactly one unit for `1234.567` in cash. In the POS return lookup select that original invoice and refund the full line to cash. Leave the owner's shift open and the item available in the register's product list. Save the return ID from the sale details URL.
4. Read the return as that owner from `GET /api/sales/{saleId}`. Copy `invoiceNo`, `createdAt`, `total` and `items[0].itemName` into the manifest. Expect `isReturn: true`, header total `1234.567`, and one line with quantity `-1.000` and total `-1234.567`. The positive header is the machine contract. The signed amount is a presentation of the refund.

```json
{
  "screens": {},
  "channel": {
    "business": "retail",
    "saleId": "<return UUID>",
    "invoiceNo": "<return invoice number>",
    "itemName": "<exact itemName from the return line>",
    "total": "1234.567",
    "createdAt": "<exact createdAt from the return GET>"
  }
}
```

The sample is enough for the channel spec and the responsive sales detail and stock-movement report cases. The other 99 responsive entries still need their app-created records and view state. Add them to `screens` using the full list in `09-formatting-responsive.spec.ts` and the schema in `formatting-fixtures.ts`. Use `{slug}` in company paths, require a visible loaded marker and name the affected controls. Seed transactions for reports, purchases, sales, work orders and inventory via their app workflows. Use the matching company activity for HR, automotive, dealership and restaurant workflows. Use a long mixed Arabic/Latin name or description for every table row. Supply generation and selection actions to load reports, plus dialog triggers and readiness selectors for the workflows that require them. Each table entry needs the row text, expected column count and internal-scroll expectation. Empty states, a missing manifest entry and redirects fail the relevant scenario.

The channel spec reads the original stored return through the real sales GET. It enters manual return mode with that item and intercepts the return POST so no second refund or stock movement is posted. The opening-entry response retains the real authorized shift and overrides the receipt format inside that browser only. The spec opens POS's print frame and the return detail's shared receipt preview and captures both outputs on 58 mm, 80 mm and A4. It simulates notification substitution locally and blocks browser sends. The dedicated PrintPreview Jest cases exercise the snapshot with a live provider locale change.

Run the two required commands after provisioning the complete manifest.

```sh
npx playwright test --project=ui-workflows e2e/tests/ui-workflows/09-formatting-responsive.spec.ts e2e/tests/ui-workflows/10-formatting-channels.spec.ts
npx playwright test --project=ui-workflows e2e/tests/ui-workflows/03-purchasing.spec.ts e2e/tests/ui-workflows/04-pos-sales.spec.ts e2e/tests/ui-workflows/05-work-orders.spec.ts e2e/tests/ui-workflows/06-accounting.spec.ts e2e/tests/ui-workflows/07-inventory.spec.ts
```

Preserve the first HTML report before the second command replaces `playwright-report/`. Save the report, scenario counts, all eight viewport screenshots per screen, keyboard and accessible-name evidence, focus-return evidence and 58 mm, 80 mm and A4 captures under the exact candidate identity. Required missing, failing or skipped scenarios leave T103 open.
