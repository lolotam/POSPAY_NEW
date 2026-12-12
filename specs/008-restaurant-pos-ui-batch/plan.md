# Implementation Plan: Restaurant POS UI batch

**Branch**: `feat/restaurant-pos-ui-batch` | **Date**: 2026-12-12 | **Spec**: [spec.md](spec.md)

**Input**: `specs/008-restaurant-pos-ui-batch/spec.md`

## Summary

Repair the restaurant register's vertical layout, migrate remaining affected controls to existing ui-sdk primitives, close verified localization gaps and resolve application document direction on the server.

Deliver one medium PR containing application changes, regression tests and browser verification evidence.

## Technical Context

| Area | Decision |
|---|---|
| Application | Next.js 16.4.6 App Router, React 19, TypeScript |
| UI | Tailwind CSS, `@ui-sdk/react`, existing PosPay wrappers |
| Localization | `next-intl`, `messages/{ar,en}/*.json` |
| Tests | Jest, React Testing Library, `user-event`, Node server-render tests |
| Browser checks | Manual browser and DevTools, no Playwright |
| Storage | No schema, migration, seed or persistence changes |
| Breakpoints | `md` 768px, `xl` 1280px |
| Minimum touch area | 44×44 CSS pixels below `xl` |

## Constitution Check

| Principle | Design compliance |
|---|---|
| I. Tenant isolation | No new tenant reads, writes or query changes |
| II. Money correctness | Presentation only. Preserve existing money helpers and payloads |
| III. Test-backed delivery | Every implementation task begins with a failing regression |
| IV. Migration discipline | No migrations |
| V. Arabic-first responsive UI | Eight browser combinations, Latin digits, SDK controls |
| VI. Production safety | Local verification only |
| VII. Spec-driven delivery | One medium PR, MiniMax implementation, two independent Codex sol reviews |

Recheck these constraints after implementation. A change to financial calculations, tenant persistence or API behavior requires separate scope assessment.

## Project Structure

All paths below are relative to the repository root.

| Area | Production files |
|---|---|
| Cart | `src/components/pos/CartPanel.tsx` |
| Register boundary | `src/components/pos/RegisterLayout.tsx` |
| Payment | `src/components/pos/POSPaymentModal.tsx` |
| Shifts | `src/components/pos/ShiftOpenModal.tsx`, `src/components/pos/ShiftCloseModal.tsx` |
| Summary | `src/app/c/[slug]/pos/daily-summary/page.tsx` |
| Setup | `src/app/c/[slug]/setup/_components/StepBusinessProfile.tsx`, `StepWarehouses.tsx` |
| Support | `src/components/modals/BugReportModal.tsx` |
| Cancellation | `src/components/modals/CancellationReasonModal.tsx`, `src/components/modals/cancellation-reasons.ts` |
| Order displays | `src/components/restaurant/OrderDetailDrawer.tsx`, `src/app/c/[slug]/restaurant/orders/page.tsx` |
| Chat | `src/components/chat/ChatHub.tsx` |
| Document | `src/app/layout.tsx`, `src/app/(landing)/layout.tsx` |
| Messages | `messages/{ar,en}/{common,onboarding,pos,posCheckout,sales}.json` |

Reuse `src/test-utils/intl.tsx`. Keep regression tests beside the existing suites.

## Implementation Design

### 1. Cart height allocation — FR-001, FR-002

The shell already supplies a bounded register through `TenantShell.tsx` focus mode and `src/app/c/[slug]/pos/page.tsx`. Desktop `RegisterLayout` uses `contents`.

Work inside `CartPanel.tsx` first.

- Replace the tablet `md:overflow-visible` behavior with a bounded flex column using `min-h-0`, `md:h-full` and `md:overflow-hidden`.
- Preserve the existing phone scrolling and Products/Cart tab behavior.
- Give the customer, staff, order type and table header a bounded scrollable region on tablet. Start with `md:max-xl:max-h-[30dvh]`, `md:shrink-0` and `md:overflow-y-auto`.
- Give item lines `md:flex-1 md:min-h-0 md:overflow-y-auto`.
- Keep totals and actions together in a `md:sticky md:bottom-0 md:shrink-0` footer with an opaque background.
- Reduce tablet-only padding and gaps where necessary. Allow secondary footer content to scroll if exceptional content exhausts available height. Keep Pay outside that scrolling subsection.
- Use stable region identifiers such as `data-cart-region="header"`, `"lines"` and `"footer"` for structural tests.
- Inspect `RegisterLayout.tsx` only if the active panel still prevents shrinking. Preserve its existing desktop neutral wrappers.

A `min-h-0` change alone cannot guarantee space when the header and footer consume the entire panel.

### 2. Touch controls — FR-003 to FR-005

The 14px root makes `min-h-11` equal to 38.5px. Use explicit pixel minima.

- Reuse `src/components/ui/input.tsx` for quantity, price, tip and date. It already supplies both `max-xl:min-h-[44px]` and `max-xl:min-w-[44px]`.
- Replace `inputSize="sm"` with `size="sm"`. Restrict compact price and tip height overrides to `xl`.
- Preserve `defaultValue`, remount keys, `step`, blur handling and Enter behavior.
- Reuse `src/components/ui/button.tsx`. Its icon variant has the existing touch fix. Text variants still need explicit minimum dimensions where required.
- Quick cash needs `flex-wrap`, minimum width and non-shrinking buttons. Keep the current minimum height.
- Replace the Open Shift native profile control with SDK `Select`, `SelectTrigger`, `SelectValue`, `SelectContent` and `SelectItem` from `@ui-sdk/react/select`. Follow the existing staff selector in `CartPanel.tsx`.
- Give profile triggers, selectable options and both shift footers explicit touch minima. Remove `lg:min-h-0` resets.
- Preserve modal boundaries, loading states, selected profile IDs, submit types and cancellation handlers.
- Use SDK `Textarea` for touched multiline controls.

Do not change shared checkbox, switch, input or button sizing globally.

### 3. Localization and formatting — FR-006 to FR-010

| Surface | Implementation |
|---|---|
| Cart controls | Add localized quantity and unit-price accessible names under `pos.cart`. Reuse `cart.tip` |
| Daily summary | Reuse `nav.labels.selling`. Add `posCheckout.dailySummary.dateLabel` |
| Currency | Replace all summary `{ symbol: true }` options with `{ symbol: 'code' }` through `displayMoney`, including expanded reconciliation rows |
| Quick cash | Use `intlLocaleOf(useLocale())` for both note and rounded captions. Preserve IDs, amounts, sorting and tender selection |
| Warehouse | Change `onboarding.warehouses.namePlaceholder` to a descriptive prompt in both languages |
| Timezones | Replace English captions in `COMMON_TIMEZONES` with typed translation keys under `onboarding.businessProfile.timezones`. Preserve IANA values, offset text and unknown-zone fallback |
| Bug report | Add `common.bugReport.*` for all owned captions, severity descriptions, loading states, local validation and toast fallbacks. Reuse `common.cancel` |
| Chat FAB | Add `common.openChat` and `common.closeChatMenu`. Use both in `ChatHub` |
| Cancellation | Reuse existing `sales.cancellation.builtin` keys and add the five restaurant captions there |

For cancellation, read the exact seed strings in `src/lib/setup/seed-data.ts`:

`Customer left`, `Kitchen issue`, `Ingredient unavailable`, `Long wait time`, `Wrong order`.

Extend the caption lookup in `cancellation-reasons.ts`. Translate the three common seed values through their existing keys.

Apply restaurant-specific lookup only in the restaurant sales-order context. Keep shared invoice, work-order and other tenant reason behavior unchanged.

Keep option IDs, raw values, the free-text sentinel and `onConfirm` semantics. Apply the same caption lookup to the drawer and orders list before truncating visible text or setting its title.

The API cannot distinguish a tenant-authored exact match from a seed string. Restrict matching to the explicit allowlist and preserve stored text. No fuzzy matching or data rewrite.

### 4. Server document locale — FR-011, FR-012

- Make `RootLayout` asynchronous in `src/app/layout.tsx`.
- Read `LOCALE_COOKIE` using `await cookies()` from `next/headers`.
- Reuse `resolveLocale` and `dirOf` from `src/i18n/config.ts`.
- Preserve the existing account-language fallback from `src/i18n/account-language.ts` for application requests without a usable cookie.
- Set `lang={locale}` and `dir={dirOf(locale)}` on the actual `<html>` element.
- Preserve `metadata`, `viewport`, fonts, providers, hydration attributes and `buildThemeBootScript`.
- Preserve `src/components/i18n/AppIntlProvider.tsx` and its account synchronization.
- Avoid module-level locale storage and shared caching of request-specific HTML.

**Static rendering risk.** Reading cookies in a layout introduces request-dependent rendering. The current landing site deliberately uses URL-based localization. Protect its static boundary in `src/app/(landing)/layout.tsx` with route-local `dynamic = 'force-static'` where supported by the existing Next configuration. Verify that the landing build remains static and its `LandingShell` still supplies URL-derived language and direction. See [Next.js cookies](https://nextjs.org/docs/app/api-reference/functions/cookies) and [route segment caching](https://nextjs.org/docs/app/guides/caching-without-cache-components).

If the shared root prevents that isolation, use separate static landing and dynamic application root layouts with a shared document shell. Do not accept a silent conversion of landing pages to dynamic rendering.

## Verification and Delivery

- Execute the ordered red/green tasks in [tasks.md](tasks.md).
- Run the four constitution gates and `npm run build`.
- Compare landing route classification with the baseline build.
- Record manual measurements, document response attributes and browser results for all eight combinations.
- Complete two read-only medium-tier reviews. MiniMax does not commit or push.

## Complexity Tracking

No constitutional exception requested. The only potential structural expansion is separating root layouts if the static landing verification demonstrates that it is necessary.
