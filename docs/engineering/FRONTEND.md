# Frontend · engineering standard

Canonical front-end rules verified at `master` `b4dd35bfd3a7`. Sources: [Constitution V](../../.specify/memory/constitution.md), the owner's ui-sdk and responsive instructions (`docs/engineering/REFERENCE.md`, sections `ui-sdk` and responsive, 2026-12-03), [src/i18n/config.ts](../../src/i18n/config.ts). Siblings: [ARCHITECTURE](ARCHITECTURE.md) · [BUSINESS-INVARIANTS](BUSINESS-INVARIANTS.md) · [TESTING](TESTING.md). Layout rules per viewport: [DESIGN_SYSTEM](../pospay/DESIGN_SYSTEM.md) ("Responsive").

## 1. Stack and surfaces

- React 19.2.3 + Next.js 16 App Router (read `node_modules/next/dist/docs/` before code — conventions differ from training data), Tailwind CSS 4, `next-intl` (plugin `./src/i18n/request.ts` in [next.config.ts](../../next.config.ts)), `zustand` for client state, `zod` for validation, `lucide-react` icons, `framer-motion`.
- Surfaces: tenant workspace `src/app/c/[slug]/*` (incl. `/pos`), route groups `(auth)`/`(dashboard)`/`(landing)`, standalone `pos`, `pay`, `customer-display`, `sys-control` (super-admin), `design-system` showcase. The same rules cover the company app, POS, super-admin and landing.
- Shared widgets: [src/components/ui](../../src/components/ui) (button, input, modal/dialog, toast, pagination, editable-grid, document-viewer, creative selects, …) with [DESIGN_TOKENS.md](../../src/components/ui/DESIGN_TOKENS.md), [COMPONENT_USAGE_GUIDE.md](../../src/components/ui/COMPONENT_USAGE_GUIDE.md), [FORM_PATTERNS.md](../../src/components/ui/FORM_PATTERNS.md), [touch-target.ts](../../src/components/ui/touch-target.ts).
- Offline POS renders from its own bundle: [src/lib/pos/offline/entry.tsx](../../src/lib/pos/offline/entry.tsx) → `public/pos-shell.js` (see [BUSINESS-INVARIANTS](BUSINESS-INVARIANTS.md) INV-7). Realtime UI uses [src/hooks/useRealtimeData.ts](../../src/hooks/useRealtimeData.ts) over the ws events.

## 2. UI SDK adoption contract (owner decisions — binding)

Exact obligations from the owner's ui-sdk instructions (2026-12-02, updated 2026-12-03):

1. Before ui-sdk work: follow the `ui-sdk` skill if installed and read `node_modules/@ui-sdk/react/docs/llms.txt`; for a NEW component also search `node_modules/@ui-sdk/react/docs/core.md` by headings and read `rendering.md` beside it.
2. Transition rule (2026-12-02): manual `src/components/ui` components are replaced by ui-sdk ONE AT A TIME, inside the roadmap station that touches the same screen. NO wholesale UI rewrite and NO standalone replacement station.
3. Update (2026-12-03): every front-end task CONVERTS the components it touches to ui-sdk — never merely recolors them. Keep the calling style (props and exports) unchanged while swapping the implementation. Phase-2 slices P2.3 and P2.4 move `src/components/ui` to ui-sdk; each module slice moves what it touches.
4. Any NEW component is built from ui-sdk, not manually, unless nothing in ui-sdk fits.

Current state at this SHA (verified): `@ui-sdk/core`/`@ui-sdk/react` `^0.1.0-beta.23` are dependencies and jest whitelists them for ESM transform, but no file under `src/` imports `@ui-sdk/react` yet — `src/components/ui` is still the manual set. Adoption is pending on the stations that touch each screen; treat the four obligations above as the rule for every future front-end task.

## 3. RTL, Arabic-first and localization (Constitution V)

- Locales: `ar` and `en` ONLY; Arabic is the product default (owner decision A1) — [src/i18n/config.ts](../../src/i18n/config.ts). Language cookie `pp_locale` (1 year); `dirOf(locale)` gives `rtl`/`ltr`.
- Intl tags: `ar-KW-u-nu-latn` (Arabic text with LATIN digits, owner decision D1) and `en-US`. Dates are Gregorian; the tenant's date, clock and time-zone settings apply (formatting in [src/i18n](../../src/i18n) `formatting*.ts`; tenant time in [src/lib/db/statement-time.ts](../../src/lib/db/statement-time.ts)).
- New text goes through the translation files, never hard-coded: namespaces under [messages/ar](../../messages/ar) and [messages/en](../../messages/en) (31 namespaces: common, pos, sales, inventory, purchasing, accounting, restaurant, settings, …). The landing site keeps its own dictionary in `src/components/landing/i18n`.
- Money display uses the money module formatter (`displayMoney`, [src/lib/money/format.ts](../../src/lib/money/format.ts)) — never local formatting.
- Every screen must work in Arabic (RTL) and English (LTR). RTL checks at the required viewports are part of acceptance (below) and of the e2e formatting suites ([09-formatting-responsive](../../e2e/tests/ui-workflows/09-formatting-responsive.spec.ts), [10-formatting-channels](../../e2e/tests/ui-workflows/10-formatting-channels.spec.ts)).

## 4. Responsive rules (owner instructions, 2026-12-03 — binding)

- Three device classes everywhere: phone (iPhone), tablet (iPad), desktop.
- Any new or changed screen is checked at **390 px**, **820 px** (iPad portrait), **1024 px** (iPad landscape) and **1440 px**, in **both RTL and LTR**, before showing it to the owner.
- No horizontal page scroll at any size; touch targets ≥ 44 px on phone/tablet. The shared helper [touch-target.ts](../../src/components/ui/touch-target.ts) enforces 44 px through the `xl` (1280 px) breakpoint — stricter than, and covering, the binding <1024 px floor.
- Phone tables keep EVERY column and scroll left/right inside their own box with a smaller font. Never convert a table to cards.
- Build mobile-first: container queries for components, flexible values instead of fixed widths, `dvh` instead of `vh` for full-height on mobile. Per-size layout rules (sidebar, tables, detail panels) live in [DESIGN_SYSTEM](../pospay/DESIGN_SYSTEM.md) "Responsive".

## 5. Accessibility

- Touch targets per §4; visible focus (`focus-visible` outline tokens, e.g. `touch-target.ts`); DOM/order semantics via testing-library + `jest-dom` matchers in unit tests.
- Localization evidence includes direction, widths, overflow, touch, pluralization, amounts, dates and print layout — so accessibility-relevant regressions are caught by the localization and printing suites (see [TESTING](TESTING.md) evidence families).
- Printing is a first-class surface: print layouts have dedicated e2e ([13-print-layout](../../e2e/tests/ui-workflows/13-print-layout.spec.ts), [12-browser-printing](../../e2e/tests/ui-workflows/12-browser-printing.spec.ts)).

## 6. Security and hygiene in UI code

- CSP is enforced app-wide ([content-security-policy.ts](../../src/lib/security/content-security-policy.ts)); no raw palette colors (ESLint `no-raw-palette`) — use the design tokens; user-supplied HTML is sanitized (`sanitize-html`); `next/image` remote patterns are allowlisted in [next.config.ts](../../next.config.ts).
- Sensitive parameters never appear in URLs on auth routes ([src/middleware.ts](../../src/middleware.ts) scrubbing).

## Proposals (not contract)

- Add an automated axe-core a11y pass to the ui-workflows suite (currently a11y is covered by tokens, jest-dom and the localization evidence, not an automated scan). Not ratified — proposal only.
- Use [Project](../PROJECT.md) as the entry point.

## Coverage

Verified by direct read: src/i18n/config.ts, touch-target.ts, components/ui listing, next.config.ts, middleware.ts (head), messages/ar listing, money/format presence, offline entry build script, e2e ui-workflows file list, AGENT-CONTEXT ui-sdk + responsive sections, Constitution V, jest ESM whitelist. Not audited: per-screen markup of all dashboard pages — the rules above govern any screen you touch.
