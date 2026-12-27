# P2.4a implementation spec — remaining UI parts on ui-sdk
> Scoped source for [LANG](../../modules/localization/README.md). Preserve clauses and exceptions. Dates, old status, draft numbers and suggested commands are local to this record. See [current evidence](../../management/PROJECT-STATUS.json).
## Summary

One PR, one retained UI part per commit, no caller edits. **All four select migrations are `STOP - needs decision`.** Their callback signatures can be preserved inside the existing files. The installed SDK changes observable keyboard behavior in each case. The decisions below identify exactly what the owner would be accepting. The other parts and the deletion commit can proceed independently.

Use `@ui-sdk/react` **0.1.0-beta.23** (`node_modules/@ui-sdk/react/package.json:3`). Import from component entries, style SDK parts with `--ui-*`, and use `pp` utilities for markup without an SDK counterpart. Preserve files, named/default/type exports, props, defaults and behavior. Follow the controlled-wrapper examples in `src/components/ui/modal.tsx:205–243`, `dialog.tsx:174–285` and `pagination.tsx:150–170`. The last example explicitly preserves an existing callback when SDK activation differs.

Scope comes from `docs/pospay/specs/design-system-phase2.md:90–106`, narrowed by the P2.4a decision. Responsive acceptance comes from `docs/pospay/DESIGN_SYSTEM.md:212–231`. Below, UI filenames are relative to `src/components/ui/`, SDK Markdown filenames to `node_modules/@ui-sdk/react/docs/`, and tenant routes to `/c/[slug]`.

## Per-part plan

| File | SDK parts or retained markup | Preserved contract and primary risk |
|---|---|---|
| `async-creatable-select.tsx:8–54,131–160` | Candidate `Combobox`, input, list, item, clear, status and create | Keep the original option object, nullable clear argument and cache export. **High** — sole-result Enter and unconditional create action. |
| `creatable-select.tsx:6–49,63–95` | Candidate `Combobox`, input, list, item, clear and create | Keep the one-string callback and create precedence. **High** — one partial result can mean *create*, even though that result is selectable. |
| `link-field.tsx:7–38,174–230` | Candidate `Combobox`, input, content, list, item, clear and create | Keep option metadata, explicit `undefined` on clear, body-level popup and keyboard-reachable create row. **High** — highlight reset, wrap and create eligibility. |
| `warehouse-selector.tsx:6–69,79–99,195–261` | Candidate `Select`, trigger, value, content and item | Keep nullable ID, required single-result auto-selection, optional static view and `useUserWarehouse` export. **High** — native button tab order and dismissal. |
| `logo.tsx:12–26,82–118` | Retain branded SVG and wordmark, apply `pp` utilities | Keep named and default `Logo`, icon/full variants, size thresholds, subtitle, `onDark` and `className`. **Low** — verify contrast and SVG proportions. |
| `skeleton.tsx:9–30,35–112,138–160,194–212,236–312` | Retain placeholder markup, apply `pp` utilities | Preserve all nine exports, pulse/shimmer, inline `style`, final-line width, counts, sizes and page layouts. **Low** — placeholder dimensions must match loading screens. |
| `connection-status.tsx:6–89,89–127` | Retain indicator markup, apply semantic `pp` colors | Preserve `ConnectionStatus`, `ConnectionDot`, provider subscription, optional label, sizes, titles and distinct connected/connecting/reconnecting/offline states. **Low** — keep polling fallback text and pending animation. |
| `section-card.tsx:12–79,85–175,194–208,219–239,295–351` | SDK `Collapsible`, trigger and content for disclosure (`components/collapsible.md:50–68`). Retain card, display-field and grid markup with `pp` utilities | Preserve all six components and their prop exports, `defaultCollapsed`, unmounted collapsed children, class slots, no-padding mode, links, copy feedback and grid columns. Keep header actions outside the disclosure trigger and independently actionable. **Medium** — test action bubbling and the existing `defaultCollapsed` behavior even when `collapsible` is false. |
| `timeline.tsx:23–44,91–168,176–205,220–260,286–317` | SDK `Timeline`, `TimelineItem`, `TimelineMarker`, `TimelineConnector`, `TimelineTitle`, `TimelineTime`, `TimelineDescription` (`components/timeline.md:10–17,51–57`) | Preserve `Timeline`, `ActivityFeed`, `ActivityList` and exported types. Keep caller order, item cap, optional line, icons, timestamps, empty state and trimmed comment submission. **Medium** — check final connector, pending comment state and RTL alignment. |
| `logo-upload.tsx:7–55,56–169,175–213,255–279` | SDK `FileInput`, `FileInputTrigger`, `FileInputDropzone` (`components/file-input.md:59–76,443–451`) | Keep first-file selection/drop, picker `accept`, MIME validation, preview URL cleanup, default 2 MB resize threshold, 500 px longest side, manual/auto upload, POST field `logo`, DELETE, toasts and success callbacks. **High** — SDK `maxSize` rejects before resize. Test custom `accept` on picker and drop, including a multi-file drop whose first file is invalid. |
| `install-prompt-popup.tsx:8–55,63–105` | Retain nonmodal PWA prompt and body portal, apply `pp` utilities and logical anchoring. Use the existing button wrapper for actions | Preserve SSR/mount handling, two-second delay, standalone/installed suppression, iOS Safari instructions, install capability branches, dismiss and accepted-install close. **Medium** — keep background interaction and avoid stealing focus on appearance. |
| `context-menu.tsx:6–63,65–105,126–127` | SDK `Menu`, `MenuContent` with point `anchor`, `MenuItem`, `MenuSeparator` (`components/menu.md:464,1013,1042`) | Preserve `position: {x,y} \| null`, viewport-edge placement, icons, shortcuts, danger/disabled states and dividers before items. Enabled action calls `item.onClick()` then `onClose()` once. Preserve Escape, outside press, scroll and resize dismissal, including outside-click delivery. **High** — SDK focus movement and outside-press consumption require explicit parity checks before landing. |
| `error-boundary.tsx:6–58` | Retain React class boundary and fallback markup with `pp` utilities. Use the existing button wrapper for retry | Preserve error logging, custom fallback precedence, error message and local state reset on **Try Again**. **Low** — retry re-renders children without navigating or reloading. |

## Select parts — contract tables and keep-or-STOP verdicts

SDK evidence applies to all four. `Combobox` separates committed value from query, opens/navigates on arrows, chooses the highlight on Enter, closes on Tab, and can clear a single selection when the user deletes all text. `ComboboxCreate` hides on an exact match. `allowCustomValue` commits text; the app’s create callbacks open a separate flow. See `components/combobox.md:292,1495,1617,2183,3454–3457,3499,3554–3556`.

`Autocomplete` changes its string value while typing and can submit unhighlighted text (`components/autocomplete.md:818,1268,1915–1937`). `Listbox` supplies arrow navigation (`components/listbox.md:1128`). `Popover` supplies the popup structure (`components/popover.md:52`), and `useAsyncOptions` supplies request state with a default 200 ms debounce (`hooks/async-options.md:10,195–200`). None establishes exact parity for these four selection contracts.

### `AsyncCreatableSelect` — 10 importers in the PM inventory

| Contract | Current behavior |
|---|---|
| Props and exports | `fetchOptions(search: string): Promise<AsyncSelectOption[]>`, `value: string`, `onChange(value: string, option: AsyncSelectOption \| null)`. Optional `onCreateNew(searchText)`, `placeholder='Search...'`, `createLabel='Create new'`, `disabled=false`, `selectedOption=null`, `className`, `cacheTtl=30000` ms. Exported `AsyncSelectOption` is `{value: string, label: string, data?: Record<string, unknown>}`. Preserve `clearAsyncSelectCache()`. `:8–54` |
| Select, clear, create | Select calls `onChange(option.value, option)` with the fetched object. The closed enabled clear button calls `onChange('', null)`. With a create callback, its separate button is present for empty text, exact matches, loading and errors. It calls `onCreateNew(search)` with raw text, closes and resets search. `:131–149,209–219,268–277` |
| Keyboard | Closed trigger is a focusable `div` with click handling only. Clicking opens and schedules input focus. Typing searches. Arrows do not highlight. Input Enter prevents default and selects only when the current options array has exactly one item. Escape closes and resets. Tab follows native focus order, including the create button, without explicitly closing. Backspace edits search only. `:124–129,151–160,167–198,268–277` |
| Async and display | Fetch on open and on 300 ms debounced query. Module-wide cache key is the raw query alone, with TTL in ms. Request IDs guard competing cache misses. Previously loaded rows remain visible while refreshing. Show `Searching...` on loading with no rows. Rejection empties results silently. Empty text is `Type to search...` or `No results found` according to query. A supplied non-null `selectedOption` supplies/synchronizes the label. `:37–42,67–110,163,220–247` |
| Real callers (`git grep`) | `src/app/c/[slug]/accounting/journal-entries/new/page.tsx:496–505` stores the returned option per line. `accounting/payment-entries/new/page.tsx:524–531` passes `selectedOption` and remounts by party type. |
| Verdict | **STOP - needs decision.** Payload is preservable. SDK arrow navigation, highlighted-item Enter, Tab dismissal and gated create visibility differ. Decide whether to retain this implementation or approve those keyboard/create changes. |

### `CreatableSelect` — 12 importers

| Contract | Current behavior |
|---|---|
| Props | `options: {value: string, label: string}[]`, `value: string`, `onChange(value: string)`. Optional `onCreateNew(searchValue)`, `placeholder='Select...'`, `disabled=false`, `className=''`, `createLabel='Create new'`. Label comes from `options.find` by value. `:6–40` |
| Filter, empty, create | Synchronous case-insensitive label substring search uses the **untrimmed** query. Among filtered rows, exact comparison uses the trimmed, lowercased query. Create row requires a handler, nonblank text and no exact match. Click invokes `onCreateNew(search.trim())`, closes and resets. With no rows and no create row, show `Type to search...` or `No results found`. No async, loading or error channel. `:37–49,75–79,145–179` |
| Select and keyboard | Select calls `onChange(option.value)` with exactly one argument. Closed clear button calls `onChange('')`. Closed field is a click-only `div`; click opens and focuses the input. Arrows do not navigate. Enter prevents default and takes the create path first, even with one partial match. Nonblank zero matches also closes/resets when no create handler exists. Otherwise Enter selects the sole match, or does nothing with multiple matches. Escape/outside press closes and resets. Tab moves naturally without explicit close. Backspace edits search only. `:51–95,98–136,153–179` |
| Real callers (`git grep`) | `src/app/c/[slug]/insurance-estimates/[id]/page.tsx:1530–1539` supplies vehicle choices and a custom create label. `src/app/(dashboard)/appointments/[id]/page.tsx:552–558` uses the create text to seed a service-type modal. |
| Verdict | **STOP - needs decision.** One-string selection/clear is preservable. SDK arrow highlighting and highlighted-item Enter conflict with create-first Enter and the zero-results close without a callback. Decide explicitly whether those existing branches can change. |

### `LinkField` — 12 importers

| Contract | Current behavior |
|---|---|
| Props and exports | Export `LinkFieldProps` and `LinkFieldOption`. Required `value: string`, `onChange(value: string, option?: LinkFieldOption)`, `fetchOptions(search: string): Promise<LinkFieldOption[]>`. Optional `onCreateNew(searchTerm)`, `placeholder='Select...'`, `createLabel='Create new'`, `disabled=false`, `className=''`, `displayValue`, `autoFocus=false`. Option is `{value: string, label: string, sublabel?: string, data?: Record<string, unknown>}`. `:7–44` |
| Select, clear, create | Selection calls `onChange(option.value, option)` and retains its label. Clear calls **two arguments**, `onChange('', undefined)`. Defined `displayValue` updates the label. Create is always the last row when supplied, including empty query, exact match and loading. Click or highlighted Enter calls `onCreateNew(search)` with raw text, closes and resets. `:123–129,174–188,199–218,283–306` |
| Keyboard and focus | Closed markup is a clickable `div` and span. The closed Enter/Down/Space branch exists, but the listener is attached only to the **open** input; `autoFocus` also applies there. Successful fetch resets highlight to `-1`. Down/Up wrap across results **plus create**. From `-1`, first Up computes `N−2` for `N≥2`. Enter with no highlight consumes the key without selecting. Escape and Tab close/reset; Tab continues normally. Backspace edits the query without clearing selection. `:73–77,190–236,319–359` |
| Async and popup | Opening immediately calls `fetchOptions('')`; typing debounces 300 ms. No cache. Latest request wins; rejection logs `LinkField fetch error:` and latest failure empties rows. `Loading...` replaces results. Empty copy is `No items found` for empty query, otherwise `No results found`. Body portal tracks field width and position on captured scroll/resize; outside press excludes the portal. `:54–121,131–171,238–255,305–306` |
| Real callers (`git grep`) | `src/app/c/[slug]/insurance-estimates/[id]/page.tsx:2110–2119` consumes `(value, option)` and opens a seeded create modal. `src/app/(dashboard)/sales-orders/[id]/page.tsx:1085–1092` supplies item creation and a formatted `displayValue`. |
| Verdict | **STOP - needs decision.** Original object and explicit `undefined` are preservable. SDK create disappears on exact matches; the current last row remains keyboard-selectable. SDK navigation also changes closed-field access, initial Up behavior and deletion-to-empty selection. Decide on these differences before converting. |

### `WarehouseSelector` — 10 importers

| Contract | Current behavior |
|---|---|
| Props and exports | `value: string \| null`, `onChange(warehouseId: string \| null)`. Optional `userOnly=false`, `className=''`, `placeholder='Select warehouse'`, `disabled=false`, `required=false`, `showCode=true`, `size='sm' \| 'md' \| 'lg'` (default `md`). Retain separate `useUserWarehouse()` hook, its profile GET/POST, return fields and result shape. `:6–36,195–261` |
| Load, empty, error | GET `/api/warehouses?all=true&activeOnly=true` plus `userOnly=true` when requested. Effect depends on `userOnly`, `required`, `value`, `onChange`. Initial spinner disables trigger. HTTP/network failure logs and retains prior rows; initially empty shows `No warehouses available` when opened. No search, filter, error row or create action. `:41–69,94–112,183–187` |
| Select and clear | Warehouse click calls `onChange(warehouse.id)` once, including a re-pick; optional `None` calls `onChange(null)`. Both close. One required result with falsy `value` auto-emits its ID on successful fetch, including when disabled. One optional result renders a static name/code without emitting. Preserve code visibility and `Default` badge. `:49–56,79–91,137–185` |
| Keyboard | Trigger and rows are native buttons. Enter/Space activates the focused button. Tab/Shift+Tab traverse buttons; tabbing out leaves popup open. Arrows, Escape, typing and Backspace have no component action. Outside overlay click closes. `:94–100,130–161` |
| Real callers (`git grep`) | `src/app/c/[slug]/items/page.tsx:413–421` uses nullable filter, `size="sm"` and resets pagination. `insurance-estimates/[id]/page.tsx:1593–1599` requests `userOnly` and `required`. `stock-transfers/new/page.tsx:214–222` clears lines when the source changes. |
| Verdict | **STOP - needs decision.** SDK single `Select` supports `string \| null`, but its arrows move focus, typing navigates, Escape dismisses and Tab leaves the list. Current rows are separate Tab stops. Decide whether to adopt SDK navigation and dismissal; preserve callback arity, re-pick and auto-selection independently. `components/select.md:1602,1946–1950,2016–2018,2032–2045` |

## Deletions and doc edit

- In one deletion-only commit remove `data-table.tsx`, `ResponsiveTable.tsx`, `form-sheet.tsx`, `status-bar.tsx`, `install-prompt-banner.tsx` and `select.tsx`. Remove the two actual table re-export lines in `index.ts:54–55` and their orphan heading. `ResponsiveTable.tsx:4,431` consumes `DataTable` inside the deletion set. The other four have no corresponding barrel lines. Retain `FormSelect` from `form-elements` (`index.ts:19–30`).
- At implementation head, run `git grep` for module paths, dynamic/namespace imports and exported names, including `ActionMenu`, `GroupedSelect`, `FormSheet*` and `useResponsiveTableConfig`, across source and tests. Distinguish documentation examples from runtime consumers. A live external consumer blocks deletion of that file.
- In the following docs commit, replace `docs/pospay/DESIGN_SYSTEM.md:223–225` with: “Below 768px, the P2.1 scoped base layer keeps all bare-table columns visible through local horizontal scrolling. An existing overflow container owns scrolling when present. Cells use 12px text, headers use 11px, and neither wraps.” Implementation: `src/app/pospay-theme.css:446–474`, under `html[data-theme="pospay"]`.
- **Separate hold:** `editable-items-grid.tsx` and its `index.ts:87` export await a PM decision. It is also a `LinkField` caller at `editable-items-grid.tsx:256–260`.

## Commit order

1. One commit each, with its tests where applicable: `logo`, `skeleton`, `connection-status`, `section-card`, `timeline`, `logo-upload`, `install-prompt-popup`, `context-menu`.
2. For each select, record the owner’s disposition. For an approved conversion, land its contract tests and implementation together, one part per commit, in order `async-creatable-select`, `creatable-select`, `link-field`, `warehouse-selector`. For an approved deferral, record the retained implementation and its decision in the PR.
3. Delete the six verified-unused files and their barrel entries in one commit. Follow with the phone-table documentation commit. Use the project pipeline and full P2.4 review gate (`docs/pospay/PIPELINE.md`, `docs/pospay/specs/design-system-phase2.md:103`).

## Tests to add

Use **Jest + React Testing Library in jsdom**, snapshot-free. Run characterization cases against the current wrappers first. Use real focus transitions, fake timers for debounce/TTL, controlled parent rerenders, deferred promises for request ordering and `mock.calls` assertions for exact arity and object identity. For any approved behavior change, identify the changed expectation by owner decision.

| Part | Required cases |
|---|---|
| Async creatable | Open/focus, arrows then Enter with zero/one/many results, Escape, Tab to create, Backspace with a selected value. Assert select `[id, originalOption]`, clear `['', null]`, raw create text including `''` and exact match. Cover initial load, stale result, populated refresh, empty/rejected fetch, TTL hit/expiry, exported cache reset and preselected label. |
| Creatable | Case-insensitive substring, exact/partial match, whitespace, create-first Enter, sole result, multiple results, zero results without handler, click create, Escape, Tab and Backspace. Assert `[id]`, `['']`, trimmed create text and no selection on create. Supply empty `options` and rerender populated options; this part exposes no async/error state. |
| Link field | Open with pointer before keyboard tests. Assert no initial highlight, first Up, Down/wrap through create, Enter with no highlight, exact-match create, Escape, Tab and Backspace. Assert `[id, originalOption]`, `['', undefined]` and raw create text. Test immediate empty-query load, 300 ms debounce, stale success, rejection/log, both empty messages, label sync and portal/outside clicks. |
| Warehouse | Mock GET and assert query parameters, loading/disabled trigger, empty, failed HTTP and rejected fetch. Cover required auto-select, optional singleton, multiple rows, re-pick, optional `None` and disabled state. Test native Enter/Space, Tab sequence, Escape/arrows, typing and Backspace against the decision. Assert `[id]` or `[null]`, with no create/search action. |
| Small parts | Exercise collapse versus header action, timeline truncation/comment submit, upload browse/drop/oversize resize/rejection and success callbacks, PWA timer/install outcomes, menu action/close order and boundary retry. Assert rendered text, state and callback counts. |

## Manual checks

Run **390, 820, 1024 and 1440 CSS px**, each in **RTL and LTR**, using a seeded tenant. Check light and dark; repeat affected popup and bare-table paths with `NEXT_PUBLIC_POSPAY_PHASE2=0` to verify rollback (`docs/pospay/DESIGN_SYSTEM.md:8,267–272`).

| Real screen | Exercise |
|---|---|
| `/c/[slug]/accounting/journal-entries/new` and `/c/[slug]/accounting/payment-entries/new` | Choose a party type; search, select and clear the party. Verify the displayed label and parent state. Try Enter with one and multiple results. |
| `/c/[slug]/work-orders/[id]` and `/c/[slug]/insurance-estimates/[id]` | Use an editable record. Search/create a vehicle or customer. Open a service/part `LinkField`, scroll its container, select the create row and verify the seeded modal, popup alignment and focus. |
| `/c/[slug]/items` and `/c/[slug]/stock-transfers/new` | Exercise optional `None`, required source/destination, keyboard focus and warehouse code. At 390 px, scroll a wide table locally and confirm all columns remain reachable. |
| `/c/[slug]/customers`, `/c/[slug]/files`, `/c/[slug]/settings` and `/c/[slug]/setup` | Expand a customer card and activate a header action. Open the file menu near both viewport edges. Pick/drop a logo in settings and exercise setup auto-upload with a test tenant. Check install UI in eligible browser and standalone modes. |

At every size assert `document.documentElement.scrollWidth <= document.documentElement.clientWidth` with popups open and closed. At 390, 820 and 1024 px measure **44 × 44 CSS px** non-overlapping interactive targets, including clear, create, dismiss and menu rows. Verify logical alignment, visible focus, popup contrast, unclipped content and access to the last action with the phone keyboard open.

## Out of scope

P2.4b owns `editable-grid`, `document-comments`, `detail-page-actions` and `document-viewer*`. `editable-items-grid` remains a separate hold. No consumer rewrites, cache redesign, API changes or shared table replacement.

## Done when

Every in-scope file has a disposition. Each select has either an owner-approved, tested conversion or an explicit deferral. Each retained part preserves its public contract, each deleted export has zero surviving consumers, and the guide describes the actual scoped CSS. The PR records exact-head test/build/review results and the eight viewport/direction checks. This was a read-only specification review; no files were edited and no implementation tests or browser checks were run.
## Owner decision on the select parts (2026-12-03)

Option A, owner's words: "سلوك ui-sdk القياسي (موصى به)". All four adopt the ui-sdk keyboard
(Combobox for AsyncCreatableSelect, CreatableSelect and LinkField; Select for WarehouseSelector).
Every `onChange` call keeps its current arguments, including each clear shape, re-pick and the
required single-result auto-select.

- **Exact match** (when the create row hides): CreatableSelect keeps its current rule, the label equals
  the typed text after `trim()` and lower-casing. AsyncCreatableSelect and LinkField have no exact
  comparison today (their create row always shows), so they take the same rule. The create row's
  visibility follows this rule, not ui-sdk's own accent-insensitive match: render it only when the rule
  finds no match.
- **Enter in CreatableSelect** (PM condition): with no row highlighted, a nonblank query and no exact
  match, Enter still calls `onCreateNew(query.trim())`. Track the highlight with `Combobox`'s
  `onHighlight` and handle Enter in the input's `onKeyDown` before ui-sdk does. Do not set
  `autoHighlight` on CreatableSelect, so typing alone never highlights a row.
- Keyboard tests assert the new behaviour and name this decision in their `describe` title.
