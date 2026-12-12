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

## The gates

| Gate | Command | Result |
|---|---|---|
| Type check | `npx tsc --noEmit --incremental false -p .` | PASS, no error |
| Lint | `npx eslint <the changed files> scripts/inventory-call-sites.js` | PASS, 0 problems |
| Migrations | `npm run validate:migrations` | PASS, 159 files, 0000 to 0158, no duplicate |
| Unit tests | `npx jest --ci --maxWorkers=4 --testTimeout=60000` (the new and the affected suites) | PASS, 35 suites, 260 tests |
| Foundation checkpoint | the six suites of the plan | PASS, 6 suites, 90 tests |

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
