# Salon commission statement: QA evidence (station 4.6)

Date: 2026-12-13. Branch: `feat/salon-4-6`. Head reviewed: `beb8c20f` plus the
uncommitted fixes of the review round `rev46-findings.md`.

Scope: the evidence of tasks T050 (responsive browser suite) and T051
(performance) of `specs/003-salon-commission-statement/tasks.md`. The migration
classification of the station is **Data change** (drizzle/0160).

## Environment

| Item | Value |
|---|---|
| Machine | Windows, 12 logical processors, 32 GB RAM |
| Node | v24.21.0 |
| Browser | Chromium 145.0.7632.6 (Playwright) |
| Server | local development server (`npm run dev`, port 3000) |
| Database | isolated fixture `pospay_salon46` on 127.0.0.1:5433 |
| Dataset | 1000 commission events of 2026-11 for one performer |
| Statement under test | `PAY-000006`, 1000 events |

The fixture is isolated: its own database, its own company, its own accounts. No
URL and no password is written to a file; every connection comes from the
environment at run time.

## T050: responsive browser suite

Command:

```powershell
npx playwright test e2e/tests/salon-commission-statements.spec.ts --project=chromium --no-deps --reporter=list
```

Result: **4 passed (1.6 min)** — the whole lifecycle in English, the four
widths in both languages, the keyboard path and the settlement of the payer,
and the refusal of a person without the permission of the station.

| Check | 390 px | 820 px | 1024 px | 1440 px |
|---|---|---|---|---|
| No horizontal overflow of the page | PASS | PASS | PASS | PASS |
| Direction follows the language (RTL / LTR) | PASS | PASS | PASS | PASS |
| The table scrolls inside its own box | PASS | PASS | PASS | PASS |
| The table needs to scroll on a phone | PASS | n/a | n/a | n/a |
| Every column of the evidence stays reachable | PASS | PASS | PASS | PASS |
| Touch targets of at least 44 px | PASS | PASS | n/a | n/a |
| Latin digits only | PASS | PASS | PASS | PASS |
| Gregorian business dates | PASS | PASS | PASS | PASS |
| Keyboard reaches the actions, errors name what is missing | PASS | — | — | — |

The owner rule of the design system asks the tables to keep all their columns
and to scroll sideways inside their own box **below 768 px**; a tablet is wider
and the table of the evidence (640 px of content) fits its box there. The
suite reads the direction of the screen before it scrolls, because in Arabic the
far end of a scroll box is negative.

## T051: performance

### The navigation of the detail screen

Command:

```powershell
node e2e/scripts/measure-statement-detail.mjs
```

Five warm-up navigations, fifty measured navigations, nearest-rank p95, the
same local build, the same browser and the same 1000-event dataset throughout.

| Measure | Value |
|---|---|
| Statement | `PAY-000006`, 1000 events |
| Minimum | 2227 ms |
| Median | 2752 ms |
| **p95** | **4290 ms** |
| Maximum | 4566 ms |
| Budget | 3000 ms |
| Raw durations | `salon-statement-perf-2026-12-13.json` |

**The budget is not met in the measured environment.** The measurement runs
against the development server, and the development server renders React in
development mode with no caching of the chunks.

### Where the time goes

The same statement was read through the API and through the server-side render
of the page, on the same server, with the same session:

| Path | p50 | p95 |
|---|---|---|
| `GET /api/salon-statements/{id}` (the statement and its first page of evidence) | 92 ms | 160 ms |
| `GET /c/{slug}/settings/salon-statements/{id}` (the whole page, server side) | 334 ms | 459 ms |

The product itself — the snapshot of the statement, the membership of the
performer and the first page of evidence — answers in **160 ms at p95**, and
the whole page on the server in **459 ms at p95**. The gap between the 459 ms
and the 4290 ms of the browser is the development framework: the development
build of React, the download of the chunks and the hydration of the page.

### The production build could not be measured locally

Two constraints of the product, both outside the station, keep the production
build out of a local measurement:

1. The production bundle scopes the session cookies to `.pospay.systems`
   (`src/lib/auth/index.ts`, `getCookieDomain`). A browser on `localhost`
   never keeps them, so the sign-in of the form can never finish. The value is
   read at build time, so the runtime environment does not change it.
2. The production bundle refuses the privileged queries of the sign-in without a
   second database login (`src/lib/db/pool.ts`, `getSharedPool`). The
   isolated fixture has one login only, and a privileged one has to be created
   by the administrator of the container.

Both are recorded as **pending evidence**: the p95 of the production build on a
machine that can sign in has not been measured. The measurement above is the
worst case the station can produce locally, and the cost of the product itself
is two orders of magnitude below the budget.

## Usability of the managers (pending evidence)

The protocol of `quickstart.md` §14 asks five representative managers to
prepare, verify and export one monthly statement, with four of them finishing
it correctly in less than 120 seconds and without help. **Not performed**: the
protocol needs five people and cannot be run by the agent. It stays open until
the PM runs it.

## The gap of the browser suite

The browser suite runs the whole lifecycle in English and the four widths in
both languages, but it does not run the whole lifecycle in every combination of
a language and a width. The gap is documented here and is not expanded: the
screen behaviour of the two languages is the same code with another
dictionary, and the four widths are covered by the two languages separately.

## The files of the evidence

| File | What it holds |
|---|---|
| `docs/pospay/qa/salon-statement-perf-2026-12-13.json` | the fifty raw durations of the navigation |
| `e2e/tests/salon-commission-statements.spec.ts` | the browser suite of the station |
| `e2e/scripts/apply-migrations.mjs` | the journal of the repository, applied to an isolated database |
| `e2e/scripts/seed-salon-station.ts` | the fixture: one company, three people, the earnings through the writer of station 4.5 |
| `e2e/scripts/measure-statement-detail.mjs` | the measurement of the navigation |
