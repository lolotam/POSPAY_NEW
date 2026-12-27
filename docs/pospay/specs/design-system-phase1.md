# Spec: design system, phase 1 (tokens and living preview)
> Scoped source for [LANG](../../modules/localization/README.md). Preserve clauses and exceptions. Dates, old status, draft numbers and suggested commands are local to this record. See [current evidence](../../management/PROJECT-STATUS.json).
Station of the visual-identity work. Phase 1 adds the PosPay tokens and a preview page. It does not
change the look of any existing screen; that is phase 2 and needs the owner's approval of this
preview first.

## Decisions

- **Isolation.** The `--pp-*` tokens are global and inert. The new look applies only under
  `html[data-theme="pospay"]`. `ThemeScope` sets that attribute (and `dir`, `lang`) on `<html>`,
  because ui-sdk popups render in the top layer or under `<body>` and would miss a wrapper element.
- **Legacy rules.** `globals.css` styles bare `button`, `input`, `select`, `th`, `td`, `h1`–`h4`
  outside any cascade layer, which beats `web.css` and Tailwind utilities. Inside the scope,
  `pospay-theme.css` returns those properties with `revert-layer`. Phase 2 deletes both.
- **Palette.** Ink `#182033` for text and primary actions, vermilion `#d64020` as the brand accent
  (selection, links, focus ring, progress), warm paper for the landing page. Destructive actions use
  crimson `#be123c`, kept apart from the accent in hue.
- **Type.** Inter for Latin, IBM Plex Sans Arabic for Arabic (both OFL). Token sizes are in px,
  because the inherited root font size is 14px and Tailwind's rem scale is therefore 12.5% smaller
  than its names suggest.
- **Components.** Interactive parts come from `@ui-sdk/react/*`. Parts ui-sdk does not ship (badge,
  stat card, shell frames) are plain markup with Tailwind `pp` utilities in `src/components/pospay/`.

## Files

| File | Purpose |
|---|---|
| `src/app/pospay-theme.css` | Tokens, Tailwind `@theme`, `--ui-*` mapping, scoped resets, part styles |
| `src/components/design-system/ThemeScope.tsx` | Activates the scope on `<html>` |
| `src/app/design-system/` | Preview route, 404 in production unless `DESIGN_SYSTEM_PREVIEW=1` |
| `src/components/design-system/*` | Preview-only sections |
| `src/components/pospay/*` | Reusable primitives and the app-shell frames |
| `docs/pospay/DESIGN_SYSTEM.md` | Tokens, component specs, shell, RTL rules, do and don't |

## Preview contents

Toolbar with theme (light, dark) and language (English LTR, Arabic RTL) switches, then:

1. Colour roles, type scale, radii, shadows, spacing.
2. Buttons: five variants, three sizes, icon-only, disabled, pending.
3. Form controls: input, textarea, select, checkbox, switch, segmented control, field with error.
4. Tabs (underline, with icons), badges and status pills, tooltip, menu.
5. Cards and stat cards, table with status column and row actions.
6. Dialog and toast.
7. App shell: icon rail, collapsible sidebar with nested sub-menus, top bar with breadcrumb, centred
   search and actions, right-hand detail panel.

## Done

- `/design-system` renders all of the above in light, dark and RTL with no console errors.
- No file outside the list above changes, and no existing screen changes appearance.
- Text contrast is at least 4.5:1 and control edges 3:1 in both themes.
- The four gates in `PIPELINE.md` pass.

## Out of scope

Rewiring `src/app/c/[slug]`, restyling `src/components/ui`, the landing page, and translating the app.
