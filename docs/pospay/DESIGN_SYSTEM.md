# PosPay design system

The visual language of the PosPay web app and landing page. The tokens live in
`src/app/pospay-theme.css`; the living preview is the `/design-system` route (development only,
or with `DESIGN_SYSTEM_PREVIEW=1`). It is served on the landing host and on `localhost`; the
middleware sends the same path on the app host or a tenant subdomain elsewhere.

Status: phase 2. Product screens carry the scope by default; `NEXT_PUBLIC_POSPAY_PHASE2=0` turns it
off and restores the legacy look. See [Rollout](#rollout).

## Principles

1. **Ink does the work, vermilion points.** Text and primary buttons are ink. The accent marks one
   thing per view: the selected tab, the active filter, the focus ring, a link, a progress bar.
2. **Quiet surfaces.** White cards on a light grey canvas and one-pixel borders. Cards carry a
   hairline shadow; anything stronger is for things that float.
3. **Dense but calm.** 32px controls and 13px text suit a cashier or an accountant who looks at the
   screen all day.
4. **Two directions, one layout.** Every component works in Arabic (right to left) and English
   without a second stylesheet.

## How the theme is applied

- `--pp-*` tokens are defined on `:root` and `.dark`. They change nothing by themselves.
- The look applies under `html[data-theme="pospay"]`. The boot script in the root layout and
  `ProductThemeScope` (`src/components/providers/ProductThemeScope.tsx`) own that attribute:
  product screens carry the scope when the flag is on, and the preview always carries it.
  `ThemeScope` (`src/components/design-system/ThemeScope.tsx`) owns the preview's `dir`, `lang`
  and colour scheme only. The attribute must be on `<html>`: ui-sdk dialogs, menus and toasts
  render outside the page's wrapper elements.
- Inside the scope, `--ui-*` (the ui-sdk stylesheet's tokens) are mapped to `--pp-*`, so ui-sdk parts
  and Tailwind classes share one source.
- Dark mode is the existing `.dark` class from `ThemeProvider`. Never write `dark:` colour variants;
  use the `pp` utilities and they follow the theme.
- The inherited `globals.css` styles bare elements (`button`, `input`, `th`, `h1`…) outside any
  cascade layer. Those rules are limited to the legacy scope with
  `:where(html:not([data-theme="pospay"]))`, which adds no specificity, so each rule keeps the weight
  of the bare selector it replaces. Inside the scope, token-based defaults in Tailwind's base layer
  take their place, written with `:where()` so a utility class or a ui-sdk part always wins.
- Inside the scope the legacy variables (`--page-bg`, `--content-bg`, `--sidebar-*`, `--navbar-*`,
  the shadcn HSL channels) point at `--pp-*` values, so unmigrated screens take the new palette.
  Hard-coded Tailwind palette classes (`bg-white`, `text-gray-*`, `bg-blue-*`) do not; the module
  sweeps replace them.
- Activation: `src/lib/navigation/product-theme.ts` decides which routes carry the scope
  (`/design-system` always; `/c/*`, `/account/*`, `/sys-control/*` and tenant subdomains unless
  `NEXT_PUBLIC_POSPAY_PHASE2=0`). A boot script in the root layout applies it before the first paint,
  and `ProductThemeScope` keeps it in step on client navigation. "Always" means the preview route
  always carries the scope when it is reachable; the route itself answers 404 in production unless
  `DESIGN_SYSTEM_PREVIEW=1`.

## Colour

Use the role, not the hex. Tailwind utilities are the token name without the dashes:
`bg-pp-surface`, `text-pp-fg-muted`, `border-pp-border`.

| Role | Token | Light | Dark | Use |
|---|---|---|---|---|
| Canvas | `--pp-bg` | `#f7f8fa` | `#080d18` | Page background |
| Surface | `--pp-surface` | `#ffffff` | `#141d30` | Cards, sidebar, top bar, inputs, popups |
| Surface 2 | `--pp-surface-2` | `#f1f3f7` | `#1c2740` | Hover, selected row, table header |
| Surface 3 | `--pp-surface-3` | `#e7eaf0` | `#26324d` | Pressed, track of a progress bar |
| Paper | `--pp-paper` | `#fbf7f1` | `#111b2e` | Landing-page sections |
| Text | `--pp-fg` | `#182033` | `#eef1f6` | Body and headings |
| Text soft | `--pp-fg-soft` | `#3f4a5f` | `#c5ccd8` | Secondary text |
| Text muted | `--pp-fg-muted` | `#596579` | `#98a3b5` | Hints, placeholders, table headers |
| Border | `--pp-border` | `#e3e6ec` | `#2e3b56` | Dividers, card edges |
| Border strong | `--pp-border-strong` | `#848da0` | `#66738e` | Edges of inputs and other controls |
| Primary | `--pp-primary` / `-fg` | `#182033` / `#ffffff` | `#eef1f6` / `#111b2e` | The main action of a view |
| Accent | `--pp-accent` / `-fg` | `#d64020` / `#ffffff` | `#f0643e` / `#111b2e` | Selection, links, focus ring, brand |
| Accent soft | `--pp-accent-soft` / `-soft-fg` | `#fdece7` / `#a92f18` | `#3a1c18` / `#f8a38b` | Active nav icon, accent badge |
| Success | `--pp-success` / `-soft` | `#1c7c57` / `#e4f4ec` | `#4ccb96` / `#12322a` | Paid, completed, in stock |
| Warning | `--pp-warning` / `-soft` | `#8f5a06` / `#fbf0d9` | `#e5b04a` / `#33280f` | Due soon, low stock |
| Danger | `--pp-danger` / `-soft` | `#be123c` / `#fde7ec` | `#fb7185` / `#3b1422` | Errors, destructive actions, overdue |
| Info | `--pp-info` / `-soft` | `#3159c7` / `#e8edfb` | `#8aa6f2` / `#18244a` | Neutral status, draft |
| Gold | `--pp-gold` | `#d99a3a` | `#d99a3a` | Decoration on the landing page only |

Accent and danger are both warm. They are kept apart by hue (orange-red against crimson) and by
use: the accent never marks an error, and a destructive button always carries a verb ("Delete",
"Void"), never colour alone.

### Contrast

Computed with the WCAG 2 formula from the token values. Text needs 4.5:1, control edges and focus
rings 3:1.

| Pair | Light | Dark |
|---|---|---|
| Text on surface | 16.24 | 14.86 |
| Text soft on surface | 8.91 | 10.42 |
| Text muted on surface | 5.90 | 6.60 |
| Text muted on canvas | 5.55 | 7.62 |
| Text muted on surface 2 | 5.31 | 5.83 |
| Primary text on primary | 16.24 | 15.20 |
| Accent text on accent | 4.55 | 5.41 |
| Accent on surface | 4.55 | 5.29 |
| Accent soft text on accent soft | 5.90 | 7.80 |
| Success on success soft | 4.53 | 6.79 |
| Warning on warning soft | 5.11 | 7.33 |
| Danger on danger soft | 5.33 | 5.96 |
| Info on info soft | 5.30 | 6.34 |
| Border strong on surface | 3.33 | 3.53 |
| Focus ring on canvas | 4.28 | 6.10 |

`--pp-border` is a divider, not a control edge, and is below 3:1 on purpose.

## Typography

- **Latin:** Inter. **Arabic:** IBM Plex Sans Arabic. Both are SIL Open Font License. The stack is
  `--pp-font-sans`; the browser picks the Arabic face per glyph, so mixed text needs no markup.
- The Arabic face is `"PosPay Arabic"`: the Arabic subset of Plex served from
  `public/fonts/ibm-plex-sans-arabic/`, with an Arabic-only `unicode-range`. It goes first in the
  stack. Do not load Plex through `next/font/google`: that also emits a Latin face, which takes Latin
  text away from Inter, and Inter cannot go first because next/font gives it an Arial fallback that
  has Arabic glyphs.
- Numbers that line up (money, quantities, stat cards) use `tabular-nums`.
- Money is written with three decimals for KWD: `124.500 KWD`, `124.500 د.ك`.

| Token | Size | Use |
|---|---|---|
| `--pp-text-2xs` | 11px | Section titles in the sidebar (uppercase), keyboard hints |
| `--pp-text-xs` | 12px | Badges, table headers, captions |
| `--pp-text-sm` | 13px | Controls, navigation, table cells: the default UI size |
| `--pp-text-md` | 14px | Body text |
| `--pp-text-lg` | 16px | Card titles |
| `--pp-text-xl` | 18px | Page titles |
| `--pp-text-2xl` | 22px | Section headings |
| `--pp-text-3xl` | 28px | Stat-card numbers |
| `--pp-text-4xl` | 36px | Landing sub-headings |

Weights: 400 body, 500 controls and navigation, 600 headings and numbers. The sizes are px because
the inherited root font size is 14px, which makes Tailwind's rem scale 12.5% smaller than its names
(`p-4` is 14px, `text-sm` is 12.25px). Use the `text-pp-*` utilities for type, and arbitrary px
values where a size must be exact.

## Shape, depth, spacing

| Token | Value | Use |
|---|---|---|
| `--pp-radius-sm` | 6px | Chips, menu items |
| `--pp-radius-md` | 8px | Buttons, inputs, nav items |
| `--pp-radius-lg` | 12px | Cards, popups |
| `--pp-radius-xl` | 16px | Dialogs, large panels |
| `--pp-shadow-xs` | hairline | Cards, secondary buttons |
| `--pp-shadow-sm` | small | Reserved for sticky bars; not used yet |
| `--pp-shadow-md` | medium | Menus, popovers, toasts |
| `--pp-shadow-lg` | large | Dialogs |
| `--pp-space` | 4px | The unit for layout gaps and paddings. Inside a control, 6px is also used |
| `--pp-control-sm` / `-md` / `-lg` | 28 / 32 / 40px | Control heights |

## Motion

| Token | Value | Use |
|---|---|---|
| `--pp-duration-fast` | 120ms | Hover and press colour changes |
| `--pp-duration` | 200ms | Sidebar width, collapsible height |
| `--pp-duration-slow` | 320ms | Reserved for dialog and panel entrances; not used yet |
| `--pp-ease` | `cubic-bezier(0.2, 0, 0, 1)` | Movement between two states |
| `--pp-ease-out` | `cubic-bezier(0.16, 1, 0.3, 1)` | Reserved for things entering; not used yet |

Animate `opacity` and `transform`; `width` only for the sidebar and `height` only for a
collapsible panel. The global
`prefers-reduced-motion` rule in `globals.css` already shortens every animation and transition.

## Components

Interactive parts come from `@ui-sdk/react/*` (see `AGENTS.md`, section `ui-sdk`). Read the part's
page in `node_modules/@ui-sdk/react/docs/components/` before using it.

| Component | Source | Notes |
|---|---|---|
| Button | `@ui-sdk/react/button` | `data-variant`: `primary`, `accent`, `secondary`, `ghost`, `danger`. `data-size`: `sm`, default, `lg`. One primary per view. |
| Input, Textarea, Field | `@ui-sdk/react/input`, `textarea`, `field` | Inside a `Field` with a `FieldLabel` in forms. A lone search box may use `aria-label` instead, as the top bar does. |
| Select, Checkbox, Switch, Segmented control | `@ui-sdk/react/*` | Segmented control for filters with two to four choices. |
| Tabs | `src/components/pospay/PageTabs.tsx` | Underline style with an icon; the selected tab gets a 2px accent line. Pass `panels` so each tab owns its content. |
| Dialog, Menu, Tooltip | `@ui-sdk/react/*` | Pass a `Button` through `render` to style a trigger. |
| Toast | `@ui-sdk/react/toast` | One `ToastRegion` at the root; call `toast.success()` and its siblings from handlers. |
| Badge | `src/components/pospay/Badge.tsx` | Tones: `neutral`, `accent`, `success`, `warning`, `danger`, `info`. Status needs a word, not colour alone. |
| Card, Stat card | `src/components/pospay/Card.tsx`, `StatCard.tsx` | Surface, 1px border, 12px radius, 16px padding. |
| Table | plain `<table>` in a `Card` | 12px uppercase header on surface 2, 40px rows, money at the inline end in tabular numbers. |

### ui-sdk Button behaviour to remember

- Its default `type` is `button`. A form's submit button must say `type="submit"`.
- It stays pending while a Promise returned from `onClick` is unsettled.
- It catches an error thrown in `onClick` and exposes it as `state.error`; nothing reaches an error
  boundary, so handle the failure in the handler or read that state.

## App shell

```
┌────┬──────────────┬──────────────────────────────┬──────────┐
│rail│ sidebar      │ top bar                      │ detail   │
│52px│ 240px        │ 52px high                    │ panel    │
│    │ collapsible  ├──────────────────────────────┤ 320px    │
│    │              │ page tabs                    │ optional │
│    │              │ content                      │          │
└────┴──────────────┴──────────────────────────────┴──────────┘
```

- **Icon rail** (`shell/IconRail.tsx`): one icon per module, each named by a tooltip. The active
  module is accent soft. Help, notifications and the user sit at the bottom.
- **Sidebar** (`shell/AppSidebar.tsx`): the pages of the active module in titled sections. A section
  collapses; an item can hold a nested list. Collapsing the sidebar hides it and gives the width to
  the content.
- **Top bar** (`shell/TopBar.tsx`): breadcrumb at the start, search in the centre, actions at the end.
- **Detail panel** (`shell/DetailPanel.tsx`): the selected record, beside the list it came from.
- `shell/AppShell.tsx` arranges them and holds no navigation data. Phase 2 feeds it from
  `src/lib/navigation/module-sidebar.ts`; permissions and module visibility stay in that file.

## Responsive

Owner rule (2026-12-03): every screen works on a phone, a tablet and a desktop. Design for the
phone width first, then add room.

| Size | Width | Shell | Content |
|---|---|---|---|
| Phone (iPhone) | below 768px | Rail and sidebar leave the page; one menu button in the top bar opens them as a drawer over the content. Search collapses to an icon. The detail panel opens as a full-width sheet. | One column. Every table keeps all its columns and scrolls sideways inside its own box, with smaller text (cells 12px, headers 11px, no wrapping); never a list of cards. The page itself never scrolls sideways. Stat cards stack. |
| Tablet (iPad) | 768px to 1279px | Rail stays. The sidebar starts collapsed and opens over the content. The detail panel overlays the content from the inline end. | Two columns where it helps. Tables keep their columns and may hide the least important ones. |
| Desktop | 1280px and up | Rail, sidebar, content and detail panel side by side, as in the diagram above. | Full tables and multi-column forms. |

- Touch targets are at least 44px on phone and tablet. The 28px and 32px controls keep their look
  there and get a larger hit area; primary actions use the 40px size.
- Below 768px every table keeps all its columns and scrolls sideways inside its own box; the cells
  are 12px, the headers 11px and nothing wraps. The P2.1 scoped base layer in
  `src/app/pospay-theme.css` applies this to every bare table; an existing overflow container owns
  the scrolling when there is one. P2.4a removed `ResponsiveTable` and `data-table`, which no screen
  used, so no table switches to a card view.
- Check each screen at 390px, 820px, 1024px and 1440px, in both directions, before it is shown.
- Use Tailwind's `md:` (768px) and `xl:` (1280px) variants for these steps. Media queries measure
  rem against the browser default, not the 14px root, so these two keep their usual pixel values.

- Mobile first: write the phone layout without a variant, then add `md:` and `xl:`.
- A component that lives in different widths (a card in a grid, the detail panel, a table) adapts
  with a container query (`@container` on the parent, `@md:` on the child), not the viewport.
- No fixed widths on content; use `min-w-0`, `max-w-*`, `flex-1` and grid tracks with `minmax()`.
  Fixed pixel sizes are for controls, icons and the shell frames only.
- Full-height areas use `dvh`, not `vh`: mobile browsers change the viewport when their bars hide.

Status: the phase 1 preview and shell frames are built for desktop width. Phase 2 implements the
phone and tablet behaviour above when the shell is wired into the app.

## Right to left

- Set `dir="rtl"` and `lang="ar"` on `<html>`. ui-sdk reads the direction from the page.
- Use logical properties only: `ps-`, `pe-`, `ms-`, `me-`, `start-`, `end-`, `border-s`, `border-e`,
  `text-start`, `text-end`. Never `left`, `right`, `ml-`, `pr-`, `text-left`.
- Icons that mean "forward" or "back" (chevrons, arrows) flip with `rtl:-scale-x-100`. Icons of
  things (a cart, a clock, a check) do not.
- Numbers, money and dates stay left to right inside Arabic text; do not reverse digit order.
- Phone numbers, emails, codes and other left-to-right strings go in `<bdi dir="ltr">`; without it a
  number with spaces or a leading `+` is reordered in an Arabic line.
- Do not wrap an amount together with its Arabic currency (`124.500 د.ك`) in `<bdi dir="ltr">`: the
  currency would jump to the wrong side. Plain text already puts the number first.

The app translates with `next-intl` (`src/i18n`, `messages/<locale>/<namespace>.json`); see
`docs/pospay/specs/i18n-foundation.md`. `<html lang dir>` is set before the first paint by the boot
script in the root layout. The landing site and the design-system preview keep their own dictionaries
(`src/components/landing/i18n`, `src/components/design-system/strings.ts`).

## Do and don't

- Do use `pp` utilities and ui-sdk parts for anything new.
- Do join classes with `cn` from `src/lib/utils.ts`. It knows that `text-pp-sm` is a size and
  `text-pp-fg` a colour; plain `tailwind-merge` drops one of them.
- Do give every control a name: a `FieldLabel`, visible text, or `aria-label` on an icon button.
- Don't write a hex colour, a `dark:` colour variant or a physical direction in a component.
- Don't use the accent for a second action in the same view, or for errors.
- Don't hand-write a `role=` attribute for something ui-sdk ships.
- Don't add a rule for a bare element (`button { … }`) to any stylesheet.

## Rollout

Phase 1 changed no product screen. Phase 2 moves the scope to the tenant app and the super admin,
rebuilds the shell under `src/app/c/[slug]`, converts `src/components/ui` to ui-sdk, and sweeps the
screens module by module; the plan is `docs/pospay/specs/design-system-phase2.md`. The scope is on by
default since 2026-12-03 (owner decision). `NEXT_PUBLIC_POSPAY_PHASE2=0` is the off switch: it is
read at build time, so turning it off means a rebuild and redeploy.
