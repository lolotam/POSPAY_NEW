# P2.4b implementation spec — remaining UI parts on ui-sdk
> Scoped source for [LANG](../../modules/localization/README.md). Preserve clauses and exceptions. Dates, old status, draft numbers and suggested commands are local to this record. See [current evidence](../../management/PROJECT-STATUS.json).
## Summary

One PR. Preserve each file, export, prop, default, callback argument, and caller. The money grid has three distinct contracts worth protecting: the number an editor emits, the text a cell displays, and the total the footer computes. Test each independently.

The P2.4a owner decision approves standard SDK keyboard behavior for **four named components**. It covers the grid’s existing `LinkField` dependency. It does not cover the grid’s native `<select>`, the comments tab buttons, or the viewer overlay. The three proposed substitutions below need explicit disposition. Independent controls can migrate in the same PR. `docs/pospay/specs/p2-4a-ui-sdk.md:123–139`.

Source references below use `src/components/ui/` for component filenames and `node_modules/@ui-sdk/react/docs/components/` for SDK Markdown. Use beta.23 component entries, existing SDK-backed PosPay wrappers, `--ui-*` tokens, and `pp` utilities. Keep mobile controls at least 44 × 44 CSS px below `xl`, including clickable display cells and icon-only controls. Use logical spacing, borders, and positioning. Give every icon-only action an accessible name.

## Per-part plan with contract tables

### `editable-grid.tsx` — high risk

| Contract | Implementation |
|---|---|
| Exports and props | Keep named `EditableGrid<T extends Record<string, unknown>>`, `ColumnType`, `ColumnDef<T>`, and `EditableGridProps<T>`. Preserve all seven column types and the complete declarations, including `businessType`, custom renderers, grouping, external dirty state, and async callbacks. `:12–84,336–364` |
| Defaults | `idField='id'`, `maxHeight='400px'`, row numbers/delete/add visible, `addButtonLabel='Add Row'`, `emptyMessage='No items. Click "Add Row" to add one.'`, collapsible groups and new-row highlighting enabled, `disabled`, `loading`, and `manualSave` false. `:343–359` |
| Text and number | Replace only the two editing `<input>` elements with the SDK-backed PosPay `Input`. Forward native `type`, ref, `autoFocus`, value, and existing event handlers. Numeric editors keep `min`, `max`, and `step`. The existing wrapper supports the native element and React change event. Use neither `NumberInput` nor `InputClear`. `editable-grid.tsx:271–291,311–328`, `input.tsx:36–44,58–83`, `input.md:138,224` |
| Checkbox | Use controlled SDK `Checkbox` with its indicator. Feed `Boolean(value)`, emit only a boolean through the existing cell handler, preserve disabled behavior and a single pointer/Space activation. Keep it outside the grid editor key handler. `editable-grid.tsx:183–195`, `checkbox.md:183,885,982` |
| Fixed-option select | **STOP - needs decision.** Today a real `HTMLSelectElement` receives the grid ref, commits a string immediately on native change, includes an empty option, and passes Enter, Tab, and Alt+arrows to grid handlers. SDK `Select` focuses a trigger or popup item, uses arrows for its list, and closes the list on Tab. `Combobox` additionally introduces query editing. Decide whether to retain the native `select/option` with `pp` styles. Adopting popup navigation would change the stated money-grid contract. `editable-grid.tsx:198–221,384–392,551–598`, `select.md:1775,2016–2018` |
| Async link | Keep `LinkField` and its `fetchOptions`, `onCreateNew`, `createLabel`, placeholder, display label, and option forwarding. Its keyboard and create behavior belongs to the P2.4a wrapper. Preserve the grid-specific callback sequence below. `:117–131,225–246` |
| Buttons and tooltip | Use the SDK-backed PosPay `Button` for group headings, both delete branches, Add, Discard, and Save Changes. Keep `type="button"`, disabled conditions, labels and native `title="Delete row"`. No SDK `Tooltip` is needed for a native title. `:692–704,747–755,814–822,864–906`, `button.tsx:5,104–113` |
| Retained markup | Keep the semantic table, header, body, group rows, footer, display cells, custom content, required markers, status text and icons. Apply `pp` surface, border, focus, dirty, deletion and new-row styles. Keep widths, minimum widths, sticky header, and a bounded `maxHeight` scroll box. Every configured visible column stays reachable on phones. `:148–180,250–269,295–308,637–689,708–859` |

**Six direct grid callers, verified with `git grep`.** Under `src/app/`, `(dashboard)/work-orders/[id]/page.tsx:18` and `c/[slug]/work-orders/[id]/page.tsx:17`. Under `src/components/`, `estimate/EstimatePartsGrid.tsx:7`, `estimate/EstimateServicesGrid.tsx:7`, `work-order/WorkOrderPartsGrid.tsx:7`, and `work-order/WorkOrderServicesGrid.tsx:7`. The four component callers supply **column properties** `precision: currencyDecimals(currency)` and `step: Number(moneyInputStep(currency))`. See the estimate files at `:162–163,189–190`, work-order parts at `:174–175,185–186`, and work-order services at `:169–170`.

### `document-comments.tsx` — 24 importers

| Contract | Implementation and risk |
|---|---|
| Public API | Sole named export `DocumentCommentsAndActivity`. Required `documentType: string`, `documentId: string`, `entityType: EntityType \| EntityType[]`. No public callbacks. Initial tab is `comments`. `:29–33,47–59` |
| Data and mutations | Preserve both GETs on mount/identity change, empty-ID guard, and realtime refresh of both lists with `{ entityType, refreshOnMount: false }`. POST trimmed `{ documentType, documentId, content }`. Success clears the draft and refreshes comments. DELETE by comment ID removes that entry locally on success. Preserve failure toasts and draft retention. `:61–145` |
| Composition | Use SDK-backed `Input` for the single-line draft and `Button` for send/delete. Keep the existing `Timeline`, activity mapping, nonzero count badges, loading/empty states, initials, dates and bounded lists. Apply `pp` styling and make own-comment delete reachable by touch and keyboard. `:148–155,169–193,199–269` |
| Tab navigation | **STOP - needs decision** for SDK `Tabs`. Both current buttons are sequential Tab stops and activate by click, Enter or Space. SDK Tabs has one Tab stop and handles arrows/Home/End even with manual activation. Decide whether to retain the two SDK-backed `Button` controls or approve SDK tab navigation. `document-comments.tsx:159–193`, `tabs.md:868–869,966` |

### `detail-page-actions.tsx` — 16 importers

| Contract | Implementation and risk |
|---|---|
| Exports and props | Keep `DetailPageActions`, `DetailPageActionsProps`, `ActionConfig`, `ActionConfirmation`, and `ActionVariant`. Props are `actions` and optional `className`. Each action requires `key`, `label`, `onClick: () => void \| Promise<void>`. Preserve optional `icon`, `variant`, `confirmation`, `disabled`, `hidden`, `loading`, `position`, and `className`. Confirmation requires `title`, `message`, with optional `confirmText`, `cancelText`, `variant`. `:10–37` |
| Rendering | Retain existing SDK-backed `Button` and `ConfirmDialog`. Apply `pp` styling to the sticky footer and wrapping groups. Preserve source order within groups, explicit `left` versus default `right`, six variant mappings, default `outline`, loading icon suppression, and `null` when all actions are hidden. `:39–64,84–129` |
| Callback risk | A direct action receives zero arguments. A confirmed action runs only on confirm, also with zero arguments. Await it, guard close during processing, close in `finally`. Keep label fallbacks to action label, `Cancel`, and variant `default`. `:60–82,131–143` |

### `document-viewer.tsx` and `document-viewer-context.tsx` — one viewer feature

| Contract | Implementation and risk |
|---|---|
| Viewer | Named `DocumentViewer({ isOpen, onClose, attachments, initialIndex = 0 })`. `onClose: () => void`. Preserve attachment fields `id`, `fileName`, `fileType`, `fileSize`, `filePath`, `createdAt`, and optional nullable `thumbnailPath`, `category`, `description`, `uploadedByUser: { fullName }`. Keep the viewer’s prop types private. `document-viewer.tsx:72–90,125–140` |
| Provider | Keep exported `ViewerAttachment`, `DocumentViewerProvider({ children })`, and `useDocumentViewer()`. Hook returns `{ openViewer(attachments, initialIndex?), closeViewer(), isOpen }`. Open defaults to index `0`. Close changes only `isOpen`. Preserve the exact outside-provider error. Context needs no SDK markup. `document-viewer-context.tsx:6–65` |
| Entry points | The files screen imports the viewer dynamically and controls it directly (`src/app/c/[slug]/files/page.tsx:15,1034`). There is also a relative import in `document-viewer-context.tsx:4`, a provider in `src/components/layout/ClientProviders.tsx:4`, and hook imports in both insurance-estimate detail pages at `:17`. Test both opening paths. |
| Controls and content | Use SDK-backed buttons for close, download, zoom, rotate, previous/next, thumbnails and fallback download. Preserve native titles. Keep media elements, thumbnail strip, loading states, metadata, lazy sub-viewers and file routing. Use `pp` styles and local overflow for oversized media. `document-viewer.tsx:10–69,193–204,222–293,296–463` |
| Overlay | **STOP - needs decision** for SDK `Dialog`. Current fixed overlay leaves focus in place, has no Tab trap or backdrop dismissal, and listens for Escape on `window` whenever `isOpen`, including when an invalid index renders nothing. SDK modal focus, inert background and dismissal differ. Even nonmodal Dialog scopes Escape to focus inside. Decide whether to retain the overlay with `pp` styles or approve specific focus/dismissal changes. `document-viewer.tsx:157–189,204–209`, `dialog.md:288,523,1193–1201` |

## Editable-grid: what must not change and the regression tests

Run these cases first against the existing grid with a controlled parent. Assert rendered values, focus, complete callback argument arrays, call order and object identity. A test should distinguish a stored value of `''` from `0`, and an explicit final `undefined` from an omitted argument.

| Case | Required assertions |
|---|---|
| Text and fallback editors | Display `String(value ?? '')` or placeholder/`'-'`. Editing retains raw strings, including whitespace. External value changes resync local state. Missing `options` on select or missing `fetchOptions` on link falls through to the text path. Changed blur/Enter emits once, unchanged blur emits nothing. `:117–146,198–199,225–226,295–328` |
| Number and currency parsing | Editor uses native `type="number"`. Clearing stores `''`; other valid input goes through `parseFloat`. Preserve negative values, zero, fractional input, `min`, `max`, and `step \|\| 'any'`. Check off-step values at the callback boundary. No new clamp, rounding, integer conversion, localization or scaling on commit. `:250–291` |
| Precision and display | Display parses non-number inputs with `parseFloat(String(value)) \|\| 0`. Test numeric strings, numeric prefixes, invalid strings and null. Currency and numeric readonly values use `en-US` fixed `precision \|\| 2`; ordinary numbers use zero minimum and `precision \|\| 3` maximum. Exercise omitted, `0`, `2`, and `3` precision. With KWD, `1234.5678` displays `1,234.568` at precision 3 while the committed value remains `1234.5678`. `:148–162,250–281,847–852` |
| Readonly, calculated and custom | `readonly`/`calculate` wins before editor selection. Numeric readonly gets fixed decimals; a calculated currency result without `render` takes the string branch. Assert `calculate(row)` and `render(displayValue, row, originalIndex)`. An ordinary custom-rendered cell opens its editor only when enabled and editable. `:148–180` |
| Checkbox, select and link | Checkbox reads `Boolean(value)` and emits the checked boolean immediately. Native select commits an option string or `''` immediately; blur ends editing. Link selection emits the ID and original option object; clear propagates `''` and explicit `undefined`. Check initial/external link display, label after selection, `fetchOptions(search)`, and `onCreateNew(name)`. `:117–131,183–246` |
| Update payloads | `column.onChange(value, oldRow, originalIndex, option)` can return extra fields that override the keyed update. Grid emits `onChange(newData)` with a new array and changed row, preserving other row identities. Auto mode then calls `onRowChange(updatedRow, originalIndex, keyString, value, option)`. For links the cell calls `column.onChange` a **second** time with the old row after grid handling; only the first return is merged. Pin select and clear counts. `:228–239,404–448` |
| Focus and keyboard | Click to edit, focus the input and select its text. Enter prevents default, commits and ends editing in place. Escape ends editing without an explicit commit; assert emitted calls and the draft seen on reopening. Tab/Shift+Tab prevent default and seek the next eligible visible column. Crossing to another row occurs only when scanning past an ineligible neighbor; from the actual last/first column the out-of-range branch stays put. Test changed drafts during focus transitions against baseline. `:133–146,382–392,551–586` |
| Arrows and locks | Only Alt+Down/Up moves vertically, same visible column, bounded at first/last row. Plain arrows retain native control behavior. Test text, numeric and fixed-select handlers separately. Checkbox and `LinkField` own their key events. Cover `editable=false`, `readonly`, calculated, hidden, grid disabled/loading, and pending-deletion flat cells. `:183–246,551–598,730–741,796–807` |
| Add, delete and order | Await zero-argument `onRowAdd()` or construct from `emptyRow`/empty object with `temp-${Date.now()}` in `idField`. Append once, focus the first eligible column after 50 ms, highlight for 2 s when enabled. Saved auto-delete awaits `onRowDelete(originalRow, originalIndex)` before publishing filtered data. `temp-` IDs and truthy `isNew` skip that callback. There is **no reorder control or callback**. Rerender reordered `data`, verify display, edit/delete indices and surviving order. `:45–83,394–402,451–516,612–622` |
| Grouping and totals | Preserve original data indices, row numbering, group encounter order as currently rendered, `groupHeader(stringKey, rows)`, collapse and ungrouped sentinel. Footer sums all `data`, including collapsed and pending-deletion rows, using `calculate(row)` when present, numbers directly, otherwise `parseFloat(String(value)) \|\| 0`. Round only the displayed numeric/currency total with `col.precision \|\| 2`. Test two sub-precision values whose displayed sum differs from the sum of their displays, empty data and unconfigured columns. `:600–635,668–741,830–859` |
| Manual save and discard | Edits still publish `onChange(newData)`. Track latest raw change per key and dirty IDs as `Set<string>` through `onDirtyChange(set)` or internal state. Only a link **with an option** also calls `onRowChange` in manual mode. Saved deletion stays in data, drops that row’s edits, and enters pending deletions. Temp/new deletion is immediate. Assert `onSaveChanges([{ row, index, changes }], deletedRowsOrExplicitUndefined)` in current data order, including deletion-only `[]`. Clear tracking after successful await; rejection retains it. Discard clears tracking without restoring parent data or calling save/delete. `:376–380,423–448,478–549,864–906` |

## Tests to add

Use Jest + React Testing Library in jsdom with `userEvent.setup({ delay: null })`. Use `findByRole`, `waitFor`, or disappearance conditions. Use deferred promises for pending requests and saves. Where grid timers matter, use `jest.useFakeTimers({ doNotFake: ['performance'] })`, advance the specific timer inside `act`, and restore real timers. Keep SDK controls real; mock network, session, realtime and heavy file renderers at their boundaries.

| Suite | Additional acceptance cases |
|---|---|
| Comments | Assert exact GET URLs and realtime options, independent counts and panels, draft persistence across tabs, mapping/fallback of activity records, own-only delete, disabled blank/posting states, Enter versus Shift+Enter, trimmed POST body, success refetch, failed POST retaining text, successful and failed DELETE. Characterize tab focus before substitution. `document-comments.tsx:35–45,61–155,195–269` |
| Detail actions | Cover empty/hidden, group order, all variants, custom classes, disabled/loading and icon visibility. Assert direct `mock.calls` equals `[[]]`. Cancel has no action call. Confirm calls once, remains open while pending, guards dismissal and closes after resolution or rejection. Check default and custom confirmation copy. `detail-page-actions.tsx:39–84,95–143` |
| Viewer and context | Check hook error, initial closed state, default/explicit index, reopen, empty/out-of-range, bounded physical Left/Right in both directions, thumbnail selection, zero-argument close and global listener cleanup. Image zoom advances 0.25 within 0.5–3, rotation advances 90° modulo 360; changing index resets zoom/rotation/loading. Check thumbnail-to-full-image load, PDF URL fragment, MIME/extension priority, lazy viewer props for Excel/Word/video/CSV/text, spreadsheet shortcut pass-through, unsupported download `href`/filename, and category/description. `document-viewer.tsx:40–99,125–204,296–461`, `document-viewer-context.tsx:25–62` |

## Manual checks

Run **both screens at 390 px RTL and 1440 px LTR** using seeded records. In each, check keyboard focus, long labels, light/dark tokens and `document.documentElement.scrollWidth <= document.documentElement.clientWidth`. Measure hit areas below `xl` in the browser.

| Real screen | Exercise |
|---|---|
| `/c/[slug]/work-orders/[id]` | Use the two real grids (`page.tsx:1817,1844`) and fixed select/currency columns (`:495,513,569`). Edit a fractional price, blur and reopen, navigate with Enter/Tab/Alt+arrows, add/remove a disposable row, and check the displayed total against baseline. At 390 scroll the table to its final column while the page stays stationary. |
| `/c/[slug]/insurance-estimates/[id]` | Open an attachment from its actual index (`page.tsx:3020`), navigate, zoom, download and close. Exercise the sticky action groups and cancel a confirmation (`:3129`), then post/delete a test comment and switch to activity (`:3523`). At 390 verify that viewer controls wrap, thumbnails scroll locally and footer actions remain reachable. |

## Commit order

1. `editable-grid` with its characterization tests and recorded fixed-select disposition.
2. `document-comments` with request, mutation and keyboard tests.
3. `detail-page-actions` with confirmation and pending-state tests.
4. `document-viewer` with direct-render and provider tests. Treat the context as part of this feature; its existing implementation already supplies the required contract.

## Out of scope

Caller edits, dependency upgrades, money helper changes, new rounding rules, row-reordering features, keyboard fixes, callback deduplication, API changes, file-renderer rewrites, and changes to the four P2.4a select contracts.

## Done when

Each STOP has an explicit owner disposition recorded in the PR. The six grid callers compile unchanged. Characterization tests pass before and after each approved migration, both screens pass both manual configurations, and the PR records exact-head results for typecheck, ESLint, migration validation, Jest, and the money-station review and debate gates. `docs/pospay/PIPELINE.md:14–22,29–47`.

This deliverable is the read-only specification. No files were edited. Implementation tests and browser checks were not run.
## Decisions on the STOP points (PM, 2026-12-04, owner away)

1. **Grid fixed-option select: keep the native `<select>`** with `pp` styles. A cell editor inside the keyboard-driven money grid is the owner rule's exception (no ui-sdk part keeps its contract). The PR's `ui-sdk:` line names it as still hand-written, with this reason.
2. **Comments/Activity tabs: two ui-sdk `Button` controls**, same keyboard as today (two Tab stops, click/Enter/Space). No SDK `Tabs`.
3. **Document viewer overlay: ui-sdk `Dialog`.** Layering cannot happen today (the files page and both insurance-estimate pages open the viewer at page level, and the viewer opens no Menu or ConfirmDialog), and the PDF iframe does not fight a focus trap. Dialog is chosen because the provider is global: a future caller inside a Modal or Drawer would render a `position: fixed` overlay underneath it. Behaviour change: focus is trapped in the viewer and Escape closes it only when focus is inside; Left/Right navigation keeps working. Escape and Left/Right work when focus is in the viewer's own document; keys typed inside the PDF iframe stay in the iframe.
