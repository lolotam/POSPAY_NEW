# POS register on phones (spec)
> Scoped source for [POS](../../modules/register/README.md). Preserve clauses and exceptions. Dates, old status, draft numbers and suggested commands are local to this record. See [current evidence](../../management/PROJECT-STATUS.json).
Written by gpt-6.2-astra (read-only) for the phone POS slice after P2.3. Owner scope: layout only,
no money logic, nothing changes from 768px up, built from ui-sdk parts.

## Decision

Use **Products** and **Cart** tabs below 768px. A cashier can add several items while watching the cart count, then open Cart when ready. Payment and held sales keep their existing dialogs without a second modal focus trap.

## Files and exact changes

- **`src/app/c/[slug]/pos/page.tsx`** — Wrap the existing `ProductGrid` and `CartPanel`, in that order, in `RegisterLayout`. Pass the existing `itemCount` and the two elements as slots. Keep every modal as a sibling after the layout. Preserve both shell branches. In the legacy branch use `h-[calc(100dvh-48px)] md:h-[calc(100vh-48px)]` to handle phone browser bars and preserve desktop height.
- **`src/components/pos/RegisterLayout.tsx`** — Add a client component using `Tabs`, `TabsList`, `TabsTab` and `TabsPanel` from `@ui-sdk/react/tabs`. Use the parts directly because `PageTabs` does not expose `keepMounted` or panel rendering. Set `defaultValue="products"`. Render the list first, followed by the `products` and `cart` panels. Set `keepMounted` on **both** panels.
- On phones, give the root `flex min-h-0 min-w-0 flex-1 flex-col`. Give the list `grid shrink-0 grid-cols-2` and `aria-label="Register views"`. Label the tabs `Products` and `Cart ({itemCount})`. Give each a minimum height of `min-h-[44px]`, a visible selected state and a visible keyboard focus ring. Put a persistent `sr-only` status outside the tablist that politely announces the updated cart count. Adding an item keeps focus and selection on Products.
- Give the visible phone panel `flex min-h-0 min-w-0 flex-1 flex-col`. Preserve the SDK’s `hidden` attribute and hidden styling on the inactive panel so its controls stay out of keyboard navigation and the accessibility tree.
- At `md`, use the existing `useBreakpoint('md')` and the SDK parts’ `render` callbacks to emit neutral `div` elements with `display: contents` for the root and both panel wrappers. Keep their element types, children and refs stable across the breakpoint. Omit the tablist and status on desktop, and omit panel `hidden`, `inert`, tab roles, `tabIndex` and tab-related ARIA attributes there. Both original component roots then participate directly in the existing flex row. This also avoids relying on CSS to override SDK-hidden content.
- **`src/components/pos/CartPanel.tsx`** — Replace root `w-[420px]` with `w-full min-w-0 md:w-[420px]` and `border-l` with `md:border-s`. Keep `flex-shrink-0`, column layout, background and shadow. On phones, allow the whole cart to scroll when the picker, rows and footer exceed the available height (`overflow-y-auto md:overflow-visible` on the root, `flex-none overflow-visible md:flex-1 md:overflow-y-auto` on the item list). Pay must remain reachable with the software keyboard open.

## Behaviour at 390, 820, 1440

| Viewport | Expected register |
|---|---|
| 390px | Products opens full-width with its existing two-column grid. Adding the same unit item twice shows `Cart (2)`. Cart opens full-width and preserves search, customer and quantity input state across switches. |
| 820px | Both panes visible immediately. Grid takes the remaining width, cart stays 420px, and keyboard navigation reaches both. |
| 1440px | Existing desktop row, grid density, cart width and modal placement. No tab controls or extra focus stops. |

## RTL notes

Inherit document direction so ui-sdk handles horizontal arrow keys. Keep Products first in DOM order and place the cart divider at inline start with `md:border-s`. Keep the English labels in both directions.

## Tests to add

**`src/components/pos/__tests__/RegisterLayout.test.tsx`** — Use Jest, React Testing Library and `userEvent`. Mock `matchMedia('(min-width: 768px)')` with a change listener. jsdom can verify semantics and DOM identity. Browser checks cover dimensions and scrolling.

- In phone mode, assert Products starts selected, each tab controls its labelled panel, and only the active panel is accessible. Click Cart and switch back by keyboard. Assert the same input DOM nodes and draft values survive.
- Update `itemCount` from 1 to 2 while Products has focus. Assert `Cart (2)`, the updated status, unchanged focus and unchanged selection.
- With Cart selected, dispatch a desktop media change. Assert both panes are accessible, only one instance of each input exists, and the tablist and tabpanel roles are absent. Switch back and verify the inputs retain identity.

## Out of scope

CartPanel props, page state and handlers, money calculations, totals, payment processing, tax, discounts, currency, translations and shared `PageTabs` changes.

## Done when

Tests pass. In a real browser, check both shell modes at 390, 768, 820, 1024 and 1440px in LTR and RTL. Verify no horizontal page scroll, 44px phone tab targets, and the 420px cart from 768px up. At 390px, select a customer, edit a quantity, open and dismiss both Pay and Held Sales, and confirm focus returns to the invoking control with Cart still selected.
