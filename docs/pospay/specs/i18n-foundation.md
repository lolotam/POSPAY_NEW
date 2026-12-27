# Stage 2.1: translation foundation (Arabic and English, page direction)
> Scoped source for [LANG](../../modules/localization/README.md). Preserve clauses and exceptions. Dates, old status, draft numbers and suggested commands are local to this record. See [current evidence](../../management/PROJECT-STATUS.json).
Roadmap stage 2 (Arabic and RTL), station 2.1. This station builds the layer that the other six stations
use. It translates only the app shell (sidebar, top bar, the language switch itself). Each later station
moves its own screens onto the layer:

| Station | Scope |
|---|---|
| 2.2 | Shared lists and components |
| 2.3 | Sales and POS |
| 2.4 | Inventory and purchasing |
| 2.5 | Staff, accounting and reports |
| 2.6 | Settings, registration, printouts, email and SMS |
| 2.7 | Numbers, dates and currency per language |

## What exists today

| Area | State | Where |
|---|---|---|
| Translation library | None. No i18n package in `package.json`. | `package.json` |
| `<html>` | Hard-coded `lang="en"`, no `dir`. The root layout reads no cookies or headers. | `src/app/layout.tsx:91` |
| Landing site | Has its own system. The URL decides the language (no prefix = Arabic, `/en` = English). Two TypeScript dictionaries, about 1,200 lines each. `HtmlLocale` copies `lang`/`dir` onto `<html>` on the client, because ui-sdk dialogs and menus open in the top layer and read the direction from `<html>`. | `src/components/landing/i18n/locale.ts`, `src/components/landing/i18n/ar.ts`, `src/components/landing/i18n/en.ts`, `src/components/landing/shell/LandingShell.tsx:34`, `src/components/landing/shell/HtmlLocale.tsx` |
| Design-system preview | A third small dictionary for its own AR/EN toggle. | `src/components/design-system/strings.ts` |
| RTL rules | Already written: `dir`/`lang` on `<html>`, logical properties only (`ps-`, `me-`, `text-start`), flip arrow icons, `<bdi dir="ltr">` for phones and codes, digits stay left to right. | `docs/pospay/DESIGN_SYSTEM.md`, section "Right to left" |
| Physical-direction classes still in the app | About 97 uses of `ml-`/`mr-`/`pl-`/`pr-`/`left-`/`right-`/`text-left`/`text-right` in `src/app/c` and `src/components`, against about 428 logical ones. Each station fixes the ones on its screens. | grep count, 2026-12-05 |
| Language preference | `accounts.language` exists (`varchar(10)`, default `'en'`). The account settings page saves it through `PATCH /api/account/preferences`, but nothing reads it. The picker offers eight languages, and validation accepts any string of up to 10 characters. | `src/lib/db/schema.ts:207`, `src/app/account/settings/_components/PreferencesTab.tsx:30`, `src/lib/validation/schemas/account.ts:16` |
| Company-side users | `users` has no language column, and `users.accountId` is nullable, so some company users have no account to read a preference from. `tenants` has `country`, `currency` and `timezone` but no language. | `src/lib/db/schema.ts` (`users`, `tenants`) |
| Cookies across hosts | Auth cookies use `Domain=.pospay.systems` in production, so they cover the app domain and every tenant subdomain. In development they are host-only. | `src/lib/auth/account-auth.ts:16`, `src/lib/auth/index.ts:46` |
| Formatting | `formatMoney` defaults to `en-US`. Date helpers hard-code `en-US`/`en`. | `src/lib/money/format.ts:15`, `src/lib/utils/date-format.ts:50`, `:72`, `:119`, `:256` |

## Recommendation: `next-intl`, without locale routing

Use `next-intl` (4.x; peer range `next ^16`, `react ^19`) in its documented "without i18n routing" mode:

- **No `/ar` or `/en` in app URLs.** Tenant subdomain routing in `src/middleware.ts` stays untouched; no
  middleware change in this station.
- **Locale per request.** `getRequestConfig` in `src/i18n/request.ts` reads the locale cookie, loads that
  locale's messages and returns them. It runs only in the app-side layouts listed below, so the static
  landing site does not become dynamic.
- **Server and client both work.** Server Components call `getTranslations`, and Client Components call
  `useTranslations` under `NextIntlClientProvider`.
- **Types.** The English messages are the type source (`AppConfig` augmentation), so a missing key or a
  typo fails `tsc`.

### Rejected

| Option | Why not |
|---|---|
| Extend the landing dictionary pattern (typed TS objects, no library) | It has no plurals, no ICU interpolation and no server/client split, and the app has about 500 screen files to move. It is fine for a marketing site. |
| `i18next` / `react-i18next` | Its client-first design needs extra plumbing for Server Components. `next-intl` is built for the App Router. |
| Locale prefix in URLs (`/en/...`) | Clashes with the subdomain rewrite to `/c/[slug]/...` and doubles every route. A per-user app needs no shareable language URLs. The landing site keeps its prefix scheme. |

## How the language is chosen

The database is the source of truth. A cookie is the per-request cache, so no request reads the
database for the language.

Resolution order for each request:

1. **Cookie `pp_locale`** (`ar` | `en`). Same `Domain` rule as the auth cookies, so the app domain and
   every tenant subdomain see it.
2. **Signed-in user's account preference.** `accounts.language` is copied into the cookie at login and
   whenever the user changes it.
3. **Company default** (open choice B). Used for company users without an account, and on a company's
   signed-out pages (`/login`, `/forgot-password`).
4. **Product default `ar`** (open choice A). The landing site is Arabic-first and the market is the GCC.

The cookie is written in three places:

- **Login (both auths):** set from `accounts.language`.
- **Language switch:** sets the cookie and, when signed in, calls the existing
  `PUT /api/account/preferences`. The page then refreshes with `router.refresh()`, with no full
  reload.
- **Signed-out switch** on the company login page: cookie only.

A company user without an account (`users.accountId` null) gets a cookie-only choice until 2.6 decides
whether `users` gets its own column.

Development note: dev cookies are host-only, so a language chosen on `localhost:3000` does not follow to
`<slug>.localhost:3000`. This is acceptable for dev, and the spec does not change the cookie-domain
helper.

## Page direction (`dir`) and `lang` on `<html>`

ui-sdk portals read the direction from `<html>`, so a wrapper `div` is not enough. The root layout must
stay static for the landing site, so it cannot read the cookie on the server.

Recommended (open choice C):

- **Before paint.** A small inline script in `<head>`, next to the existing `themeScript`
  (`src/app/layout.tsx:79`), reads `pp_locale`. On hosts that are not the landing host, it sets
  `document.documentElement.lang` and `.dir` before first paint. The root layout already knows the base
  domain, so the landing host is known when the script is built. On the landing host the script does
  nothing, and `HtmlLocale` keeps its current role.
- **After a switch.** An `AppLocale` client component in the app-side layouts mirrors the locale onto
  `<html>`, the same way `HtmlLocale` does.

With this there is no flash of the wrong direction on first paint, and the landing site stays static.

Rejected for this station: reading `cookies()` in the root layout. It is the simplest fix, but it makes
every route dynamic, landing pages included.

## Where the provider goes

`NextIntlClientProvider` plus `AppLocale` go into the app-side layouts only:

- `src/app/c/[slug]/layout.tsx`, which covers the public tenant pages too, since they render through it
- `src/app/account/layout.tsx`
- `src/app/sys-control/layout.tsx`
- the `(auth)` group layout (login, register)

The landing route group is not wrapped.

Client bundles receive only the namespaces a layout needs (`pick` from the messages object). Not every
station's strings go to every page.

## Message files

```
messages/
  en/common.json   en/nav.json   en/<namespace>.json ...
  ar/common.json   ar/nav.json   ar/<namespace>.json ...
src/i18n/
  config.ts        # locales = ['ar','en'] as const, defaultLocale, cookie name, dir(locale)
  request.ts       # getRequestConfig: cookie -> locale, load and merge namespaces
  messages.ts      # namespace list, loader, the type-source import of en
```

- **One file per namespace per language.** Each later station adds its own files: `sales`, `pos`,
  `inventory`, `purchasing`, `hr`, `accounting`, `reports`, `settings`, `auth`, `errors`. Stations
  working in parallel never edit the same JSON file.
- **Shared namespaces.** 2.1 creates `common` (Save, Cancel, Delete, Search, status words) and `nav`
  (sidebar and top bar). Other stations add to `common` only through station 2.2.
- **Keys.** Keys are dotted English meanings (`nav.sales.invoices`), not the English sentence.
  Interpolation uses ICU (`{count, plural, ...}`).
- **English text.** English messages are the current English strings verbatim, so the English UI does
  not change.
- **Arabic text.** Arabic messages are written for the screen, not machine-translated word for word.
  The landing dictionary (`src/components/landing/i18n/ar.ts`) and `src/components/design-system/strings.ts`
  are the glossary for shared terms (فاتورة, مخزون, نقطة البيع...).
- **Out of scope.** The landing dictionaries stay where they are; merging them is not part of stage 2.

## Language switch

- **App switch.** A two-option control in the top bar's user menu: "العربية" and "English", each label
  written in its own language. It is built from ui-sdk (owner rule: new components come from ui-sdk).
  Touch target is at least 44 px on phone and tablet.
- **Signed-out switch.** The same control, compact, on the company login page.
- **Account settings.** The picker is cut to Arabic and English. Validation becomes `z.enum(['ar','en'])`.
  A saved value that is not `ar`/`en` (one of the six other languages) falls back to the product
  default. No data migration is needed.

## Formatting hook (no behaviour change in 2.1)

2.1 exposes `useAppLocale()` / `getAppLocale()` returning `{ locale, dir, intlLocale }`.

- **`intlLocale`** maps `ar` to the formatting tag and `en` to `en-US`.
- **Digits.** Node's ICU gives Arabic-Indic digits for `ar-KW` (١٬٢٣٤٫٥) and Latin digits for
  `ar-KW-u-nu-latn` (1,234.5). The choice is open choice D, and 2.7 wires it into `formatMoney` and
  `date-format.ts`.
- **Money formatter.** 2.1 does not edit `src/lib/money/format.ts`. That file belongs to the money
  session.

## Tests

- **Test helper.** `src/test-utils/intl.tsx` exports `renderWithIntl(ui, { locale = 'en', messages })`.
  The English default keeps every existing test that pins English text passing unchanged.
- **Jest setup.** `next-intl` ships ESM. Add it to `transformIgnorePatterns` once in `jest.config.js`, and
  verify it with one test before the station's other tests.
- **Parity test.** `messages/ar/*.json` and `messages/en/*.json` have the same files and the same keys.
  It fails on a missing translation and on a stale key.
- **Unit tests.**
  - Cookie resolution order: cookie, then account at login, then company default, then product
    default.
  - `dir('ar') === 'rtl'`.
  - An invalid cookie value falls back to the default.
- **Shell render test.** The sidebar and top bar render Arabic labels with `lang="ar"` and `dir="rtl"`
  on `<html>` after `AppLocale` mounts.
- **Responsive check.** 390, 820, 1024 and 1440 px, both directions (owner rule): shell, switch and
  login page.

## Files this station touches

New:

- `src/i18n/*`
- `messages/{ar,en}/{common,nav}.json`
- `AppLocale` component
- language-switch component
- `src/test-utils/intl.tsx`

Edited:

- `package.json`
- `next.config.ts` (the `next-intl` plugin)
- `src/app/layout.tsx` (head script only)
- the four app-side layouts listed above
- the sidebar and top-bar components (labels only)
- `PreferencesTab.tsx` (language list)
- `src/lib/validation/schemas/account.ts`
- the login callbacks that set the cookie
- `jest.config.js`

Before code, check these three against the `next-intl` plugin:

- `server.ts`
- `scripts/build-server.mjs`
- the `postinstall` patches

**Avoid until those sessions land:**

- **D6 billing (PR #80 and follow-ups):** `src/app/account/{page,payments,plans,subscription}/**`,
  `src/app/api/account/billing`, `src/app/api/{pricing,account/pricing-tiers,sys-control/pricing-tiers}`,
  `src/app/sys-control/(protected)/page.tsx`, `src/lib/money/**`, `src/lib/utils/currency.ts`,
  `src/hooks/use-currency-display.ts`.
- **Money session:** sales files, `src/lib/money/format.ts`.
- **`src/lib/db/schema.ts`:** only if open choice B needs a column, and then in its own migration slot
  announced by the PM.

## Out of scope (later stations)

| Station | Work |
|---|---|
| 2.2 to 2.6 | Screen strings, and physical-direction classes on those screens |
| 2.6 | API error messages; email, SMS and print templates (`src/lib/email`, `src/components/print`); a language column on `users` if wanted |
| 2.7 | Number, date and currency formatting per language |

Also out of scope: the landing dictionaries, and any locale in URLs.

## Done means

- **Library and switching.**
  - `next-intl` is installed and configured without routing.
  - The language switch works signed in and signed out, and the choice survives a reload and a move
    between the app domain and a tenant subdomain (production cookie domain).
- **Shell and direction.**
  - The shell (sidebar and top bar) shows Arabic and English with no English left in Arabic mode.
  - `<html lang dir>` is correct before first paint on app hosts.
  - The landing site behaves exactly as before and stays static.
- **Tests and gates.**
  - The key-parity test and the resolution tests pass.
  - The four CI gates are green.
  - The responsive check passes on the four widths in both directions.

## Decisions (2026-12-05)

Recorded from the owner on PR #81; C was a technical call by the PM.

| Choice | Decision | Effect on this spec |
|---|---|---|
| A | A1: Arabic is the product default | Step 4 of the resolution order is `ar`. |
| B | B2: no company default language | Resolution order is cookie, then account preference, then product default. No migration, no `schema.ts` change. Company users without an account and signed-out company pages use the cookie, else `ar`. |
| C | C1: head script before paint plus `AppLocale` | The landing site stays static; the root layout does not read cookies. |
| D | D1: Latin digits in Arabic | `intlLocale` for `ar` is `ar-KW-u-nu-latn` (wired into formatting in 2.7). |
| E | E1: Arabic and English only | The six other picker entries are removed; validation is `z.enum(["ar","en"])`. |

The choices below are kept as the record of what was offered.

## Changes made while building 2.1

Where these differ from the sections above, these win.

- **Default is English for now** (owner, 2026-12-05). `DEFAULT_LOCALE` is `'en'` until station 2.3
  has translated the sales and POS screens; then it turns to `'ar'` in one line (A1). Before that,
  untranslated English screens would render right to left.
- **Sign-in and sign-out reset the cookie** (PM, 2026-12-05; review). Every sign-out, company or account
  (button, expiry, idle), clears it, and every sign-in drops a language the previous user left unless it
  was picked on that sign-in page. With no cookie the request reads the signed-in account's language and
  `AppLocale` caches it; the product default is never cached. This all runs in `broadcastAuthEvent`.
  A session that expires while the tab is closed is covered by the next sign-in, not by the sign-out.
- **Registration saves the visitor's language** into `accounts.language` (PM, 2026-12-05).
- **The company app's switch writes the cookie only.** `PUT /api/account/preferences` acts on the account
  session, which can belong to someone else on the same browser, so the company shell never calls it.
  The account area's settings page still saves to the account. Follow-up: persist the language for
  company users through their own company session.
- **Session by area.** With no cookie, a company page reads the language of the company session's
  account and every other page the account session's; a sign-out of one never brings back the other's.
  Every company sign-out (button, expiry, idle) clears the cookie through `broadcastAuthEvent`.
- **Nav keys** come from the English label (`Barcode & Labels` becomes `nav.labels.barcodeAndLabels`),
  because the labels are picked by business type in `module-sidebar.ts` and `terminology.ts`; they are
  translated where the shell draws them. Other namespaces use meaning keys as above.
- **Not built in 2.1:** `useAppLocale()`/`getAppLocale()` (2.7 adds them with the formatters;
  `intlLocaleOf()` in `src/i18n/config.ts` holds the D1 tag) and per-layout `pick` (two small namespaces
  so far; revisit when a station adds a large one).
- **Shell scope:** the phase 2 shells (`TenantShell`, `AdminShell`) are translated. The legacy `Navbar`
  and `ModuleSidebar` (phase 2 flag off) and the account area's header and sidebar are not.

## Open choices for the owner (decided)

Option 1 in each is the recommendation.

**A. Product default language** (first visit, no cookie, no preference)

1. Arabic. Matches the Arabic-first landing site and the GCC market.
2. English. Matches the current app.

**B. Company default language**

1. Add `tenants.default_language` (`ar`|`en`, default `ar`), set in company settings. It covers company
   users without an account and the signed-out company pages. It needs one migration and touches
   `schema.ts`, so it waits for the D6 PRs to land.
2. No company default for now: cookie, then account, then product default. No migration.

**C. How `<html dir>` is set**

1. A head script reads the cookie before paint, and `AppLocale` mirrors switches. No flash, and the
   landing stays static.
2. The root layout reads the cookie on the server. Simplest, but every route, landing included,
   becomes dynamic.

**D. Digits in Arabic mode** (applied in 2.7)

1. Latin digits (`1,234.500`, `ar-KW-u-nu-latn`). Same as receipts, payment terminals and most Kuwaiti
   POS screens.
2. Arabic-Indic digits (`١٬٢٣٤٫٥٠٠`, `ar-KW`).

**E. Languages offered**

1. Arabic and English only. The six other picker entries are removed.
2. Keep the eight-language list. The six languages beyond Arabic and English show English text.
