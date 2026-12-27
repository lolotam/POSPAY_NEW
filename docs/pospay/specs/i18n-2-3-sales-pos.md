# Station 2.3 — Sales and POS in Arabic and English
> Scoped source for [LANG](../../modules/localization/README.md). Preserve clauses and exceptions. Dates, old status, draft numbers and suggested commands are local to this record. See [current evidence](../../management/PROJECT-STATUS.json).
**Stage 2 specification and delivery plan · 2026-12-05**  
**Target file** `docs/pospay/specs/i18n-2-3-sales-pos.md`

## Goal

A cashier can open a shift, sell or return an item, take payment, print the POS receipt, close the shift and read the daily summary in Arabic or English. A sales user can manage invoices, sales orders, layaways, customers and gift cards in either language. A restaurant user can take an order, assign a table and work the kitchen queue in either language.

Ship the translated screens first. In the final slice, make Arabic the product fallback for visitors and users who have neither a supported locale cookie nor a supported account preference. Preserve explicit English choices, current English copy, transaction behavior and monetary output.

## Decisions

| ID | Owner decision, 2026-12-05 | Delivery consequence |
|---|---|---|
| **1-A** | Flip `DEFAULT_LOCALE` to `'ar'` in 2.3. | Make the change once, in the final slice. It applies across the app, including modules whose translation stations are still ahead. |
| **2-A** | Include restaurant POS screens in 2.3. | Translate **orders, tables and kitchen**, the order detail drawer, and the restaurant controls inside the register. Other restaurant administration routes retain their later-station ownership. |

**Breakpoint interpretation.** The brief mentions `<1024px` and directs implementation to the design-system rule. `docs/pospay/DESIGN_SYSTEM.md:217–230` defines tablet through **1279px** and desktop from **1280px**. Apply the 44 CSS px minimum at 390, 820 **and 1024**. Preserve the current desktop appearance at 1440. No owner decision remains open on scope or default language.

## What exists today

Paths below are relative to the repository. `T` denotes `src/app/c/[slug]`, `D` denotes `src/app/(dashboard)`, and `C` denotes `src/components`. Braces in file lists enumerate exact alternatives.

| Area | Verified implementation and consequence |
|---|---|
| Messages and providers | `src/i18n/messages.ts:14–33` registers `common`, `nav`, `ui`, `layout`, `importExport` and `workspace`, types them from English JSON and loads every registered namespace for the resolved locale. `src/i18n/global.d.ts:4–8` supplies the `next-intl` types. `src/test-utils/intl.tsx:8–35` loads the same list and explicitly defaults test renders to English. |
| Locale resolution | `src/i18n/config.ts:12–16,47–52` temporarily defaults to `'en'`. `src/i18n/request.ts:13–20` tries a valid cookie first, then the signed-in account, then the product fallback. `src/i18n/account-language.ts:22–38` selects the company or account session by request area. `C/i18n/AppIntlProvider.tsx:19–30` and `C/i18n/AppLocale.tsx:23–31` distinguish an account-derived locale from the uncached product default. The “Changes made while building 2.1” section of the foundation spec is the applicable contract. |
| Register | `T/pos/page.tsx:1573–1869` composes the register, product grid, cart, shift, payment, return, discount, customer, vehicle, serial, weight and modifier flows. `C/pos/CartPanel.tsx:184–192,448` adds restaurant controls. `src/hooks/usePOSBusinessConfig.ts:10–22` selects features by business type. `C/pos/RegisterLayout.tsx:135–139` builds both the cart tab label and the live item count. |
| Receipt and daily summary | `T/pos/page.tsx:1416–1516` builds the receipt HTML, handles optional serials, overrides and tax, and calls `quickPrint('receipt', title, html, { paperSize })`. `src/hooks/usePrint.ts:89` passes that fragment to a separate print document. `T/pos/daily-summary/page.tsx:50–58,195–215,326` owns its payment labels and summary tables. `C/pos/PaymentMethodReconciliationTable.tsx:58` is a separate component used by the shift flow. Both surfaces need translation. |
| Sales routes | `T/sales/page.tsx:87–95,141,178,234` owns the list, collection and void flows. `T/sales/[id]/page.tsx:1`, `T/sales-orders/page.tsx:1` and `T/sales-orders/[id]/page.tsx:1` re-export their implementations from `D`. Edit those three implementations. The standalone legacy layout redirects at `D/layout.tsx:17,35–43`. `T/selling/page.tsx:6` already delegates to the 2.2 workspace renderer. |
| Reachable sales components | `D/sales/[id]/page.tsx:754–762` and `D/sales-orders/[id]/page.tsx:1337–1345` open item and customer dialogs. `C/modals/ItemModal.tsx:275` opens the category dialog. `T/pos/page.tsx:1755–1762` opens customer and vehicle dialogs. `C/modals/VehicleModal.tsx:9–11` brings in make, model and customer creation. `T/layaways/[id]/page.tsx:411–443` implements payment inline. Editing the similarly named standalone `PaymentModal.tsx` would miss that flow. |
| Layaways, customers and gift cards | `T/layaways/page.tsx:12,142–152` includes creation and a table with columns currently hidden on phones. `T/customers/page.tsx:8–10,111,264` uses customer creation, import/export and business-specific terms. `T/settings/gift-cards/page.tsx:244,275,364,394–395` issues, activates and reloads cards. `C/pos/POSPaymentModal.tsx:222,481–502` accepts them at checkout. Gift-card settings therefore belong in this station. |
| Restaurant | `T/restaurant/orders/page.tsx:18,71–81` uses `OrderDetailDrawer` and maps order status and type. `T/restaurant/tables/page.tsx:56` owns table status labels. `T/restaurant/kitchen/page.tsx:37,206–211` owns kitchen statuses and elapsed-time copy. `C/restaurant/OrderDetailDrawer.tsx:12,569` uses cancellation and menu availability. `src/lib/utils/menu-availability.ts:30` also produces visible `From` and `Until` wording. |
| Account targets | `C/account/AccountShell.tsx:12–17` mounts the actual header and sidebar. Inspect the menu, theme and profile triggers at `C/account/AccountHeader.tsx:38,69,84`, message and notification triggers at `C/account/MessageDropdown.tsx:97` and `C/account/NotificationDropdown.tsx:165`, and sidebar, wallet Add and bottom navigation links at `C/account/AccountSidebar.tsx:136,164,191,242`. The source shows padding and icon sizes. Actual hit rectangles require browser measurement. |
| Existing tests and RTL gaps | `C/pos/__tests__/RegisterLayout.test.tsx:1` and `PaymentMethodReconciliationTable.test.tsx:1` import bare `render`. The other five POS component suites already use `renderWithIntl`. `D/sales-orders/page.tsx:223–225` has unmirrored breadcrumb chevrons. `C/pos/ProductGrid.tsx:88,112` already mirrors its scroll controls. A count of physical Tailwind classes alone cannot establish RTL readiness. |

### Scope boundaries

The print deliverable is the receipt generated by `printReceiptForSale`, including its print title. The sales-order detail page imports `PrintPreview` and **`SalesOrderTemplate`** at `D/sales-orders/[id]/page.tsx:23`. Translate its page-owned print action and caller-supplied UI copy. The general preview, document templates and their settings belong to 2.6.

Restaurant waitstaff, deliveries, floor plan, modifier administration, reservations, recipes and waste log fall outside decision 2-A. Selecting a delivery order type or choosing modifiers **inside POS** is in scope. POS profile administration, dealership sales, inventory screens, API error localization and independent print templates retain their roadmap owners.

## Translation and interaction contract

- **English is a regression contract.** Copy the currently rendered English verbatim, including punctuation, capitalization, ellipses, accessible names and per-screen variants. For example, checkout uses `Transfer` and `Mobile` at `C/pos/POSPaymentModal.tsx:15–21`, while daily summary uses `Bank Transfer` and `Mobile Payment`. Reuse an existing key only when meaning and English output match.
- **Translate where copy is produced.** Include headings, tabs, actions, option captions, filters, placeholders, field help, titles, ARIA labels, live announcements, validation, app-authored errors and success messages, print labels, empty/loading states and confirmation text. Keep caller-supplied titles, labels, warning text, children and tenant overrides authoritative. Keep existing API error precedence and translate local fallbacks.
- **Use complete ICU messages.** Preserve word order and business-specific vocabulary in each language. Use English `one`/`other` and Arabic `zero`/`one`/`two`/`few`/`many`/`other` for count-bearing phrases. Exercise 0, 1, 2, 3, 11 and 100. Preserve English outputs such as `Cart (0)`, `Cart: 1 item`, `Cart: 2 items` and `Items (3)`. Keep existing digit presentation when inserting already formatted values. A plural selector may take a numeric count while a separate argument supplies the displayed value.
- **Keep data stable.** Translate known status, type and payment captions at display time. Preserve API values such as `cash`, `bank_transfer`, `gift_card`, `dine_in`, `takeaway` and `delivery`, status transitions, sort order, request bodies, document types, URLs, CSS classes, storage keys, test IDs and keyboard keys. Preserve tenant-entered reasons, notes, custom names, product and modifier names, serials and identifiers. Unknown codes retain the existing raw fallback. Built-in cancellation reason captions may translate while `onConfirm` receives the same value as today.
- **Preserve business terminology.** Use `src/lib/terminology.ts` and `src/hooks/useTerminology.ts` as the source for existing English variants and the retail fallback. Localize the values used by these screens, including customer names for different business types, `currentSale`, `payNow`, search hints and full sentences such as `No … found`. Keep the shared English terminology contract for existing callers and nav-key derivation.
- **Preserve formatting and calculations.** Keep `displayMoney`, `moneyText`, `moneyInputStep`, `formatDate`, `useDateFormat`, `toLocaleString`, rounding, currency precision, date parsing and elapsed-time arithmetic as they are. Translate surrounding words and time-unit captions. Keep the separate money default in `src/lib/money/format.ts:15` and the locale tags in `src/i18n/config.ts:24–27`. Formatter adoption belongs to 2.7.
- **RTL and accessibility.** Use logical spacing, borders, positioning and alignment. Apply `rtl:-scale-x-100` to directional icons once. Keep object icons and vertical expand/collapse indicators oriented by meaning. Isolate displayed phones, emails, invoice/order numbers, card numbers, serials, barcodes and similar codes with `<bdi dir="ltr">`, including in receipt HTML. Preserve editable input behavior and avoid enclosing an Arabic currency label and its amount together in an LTR isolate. Keep focus order, shortcuts, live regions and accessible names working after a language switch.
- **ui-sdk applicability.** The planned edits are in feature screens, feature components and account-shell controls. They consume existing 2.2 UI primitives. **No `src/components/ui` implementation is on the planned edit list.** If an actual primitive edit becomes necessary, the owner’s `CLAUDE.md:19–26` rule applies to that primitive. Follow the `ui-sdk` skill and SDK docs, migrate the touched hand-written part where an equivalent exists, and preserve its props and exports. A translation-only caller change requires no primitive migration.

## Namespaces and slice ownership

Add one English and one Arabic JSON file per namespace. Keep semantic keys nested within each file. The source manifests below identify exactly which files feed each namespace.

| Namespace | Source of messages | Owner |
|---|---|---|
| `pos` | Register controls, product search, cart, order type/table selection, item pickers, held sales, returns and vehicle dialogs | 2.3a |
| `sales` | Invoice and sales-order pages, sales dashboard, customer and layaway flows, shared document and creation dialogs reached from those pages | 2.3b |
| `posCheckout` | POS page orchestration, payment, shifts, reconciliation, daily summary, gift cards and inline receipt | 2.3c |
| `restaurant` | Orders, tables, kitchen and order detail drawer, including availability captions | 2.3d |

`src/i18n/messages.ts` is the only shared registration file. Each namespace owner adds its English type import, `NAMESPACES` entry and `AppMessages` member alongside the populated locale pair. Integrate these small registry edits in slice order. Do not register missing files or duplicate 2.2 namespaces. The account touch-target repair adds no messages.

## Implementation plan

Each slice is one bounded Stage 4 brief plus a separate Stage 5 test brief. Paths in the **implementation** and **test** lists are the write manifests. Existing regression suites named under **verify** can run without edits. The coordinator saves this document in the station PR. The temporary exploration report is not a deliverable.

### 2.3a — Register, cart and item selection

**Implementation**

- `messages/{en,ar}/pos.json`, `src/i18n/messages.ts`
- `C/pos/{RegisterLayout,ProductGrid,CartPanel,OrderTypeSelector,TableSelector,DiscountModal,HeldSalesModal,ReturnLookupModal,VehicleMismatchDialog,WeightInputModal,SerialPickerModal,ModifierPickerModal}.tsx`
- `C/modals/{VehicleModal,VehicleMakeModal,VehicleModelModal}.tsx`

Translate the register from product selection through the handoff to payment. Cover the mobile tab and live region, category scrolling, search, customer/vehicle selection, loyalty, discounts, hold/recall, return lookup and restaurant-only cart actions. Translate business-type terms at these render sites. `CustomerFormModal` has one owner in 2.3b.

**Tests** — `C/pos/__tests__/{RegisterLayout,CartPanel,ModifierPickerModal}.test.tsx`. Convert the bare register render, retain keyboard and focus tests, and assert literal English and Arabic accessible output. Exercise all six Arabic cart-count categories and a supplied modifier name. Verify restaurant order selection still emits the original enum. Run the existing `DiscountModal.test.tsx` suite.

### 2.3b — Sales documents, customers and layaways

**Implementation**

- `messages/{en,ar}/sales.json`, `src/i18n/messages.ts`
- `T/sales/page.tsx`, `D/sales/[id]/page.tsx`, `D/sales-orders/page.tsx`, `D/sales-orders/[id]/page.tsx`
- `T/customers/page.tsx`, `T/layaways/page.tsx`, `T/layaways/[id]/page.tsx`
- `C/pos/SalesDashboard.tsx`
- `C/modals/{CancellationReasonModal,CreateSalesInvoiceModal,CustomerFormModal,CreateLayawayModal,ItemModal,CategoryModal}.tsx`

Cover list, new and existing document states, collection, credit, cancellation, invoice creation from an order, partial fulfillment, layaway deposits/installments and customer import/export entry points. Translate caller-owned copy passed to shared controls. Preserve English terminology across business types and keep names and historical document data intact. Restore all phone columns in the layaway table, contain overflow, and mirror the sales-order list breadcrumbs.

**Tests** — new `C/modals/__tests__/sales-i18n.test.tsx` and `T/layaways/__tests__/sales-i18n.test.tsx`. Render in both locales. Cover one business-specific customer label, a caller title overriding the Arabic default, built-in versus tenant-authored cancellation reasons and their submitted values, and a populated layaway row with an LTR identifier. Verify the English sales and order flows retain their current actions and existing monetary text.

### 2.3c — Checkout, shifts, gift cards and receipt

**Implementation**

- `messages/{en,ar}/posCheckout.json`, `src/i18n/messages.ts`
- `T/pos/page.tsx`, `T/pos/daily-summary/page.tsx`, `T/settings/gift-cards/page.tsx`
- `C/pos/{POSPaymentModal,ShiftOpenModal,ShiftCloseModal,ShiftStatus,PaymentMethodReconciliationTable,SaleSuccessModal}.tsx`

Translate page-owned notifications and dialogs, payment and refund captions, gift-card issue/lookup/reload/status, shift open/close, reconciliation and the summary’s independent label map. Separate display labels from behavior wherever English doubles as a sentinel, particularly the `Exact` quick amount at `C/pos/POSPaymentModal.tsx:162–190`. Keep available tenders, refund restrictions, calculations and submitted codes identical.

For `printReceiptForSale`, translate the title and all receipt-owned text, including business/footer defaults, `S/N:`, item discount, receipt/date/customer labels, subtotal, inclusive/exclusive tax, total and payment captions. English must retain its current spelling, including the current raw-method fallback where applicable. Put `lang` and `dir` on a wrapper **inside the HTML fragment** so both the iframe and fallback window receive the direction. Preserve tenant header/footer overrides, conditional lines, escaping, paper-size mapping and the `quickPrint` API. Escape dynamic text inserted into HTML, including the invoice number and fallback tender. Pass the title as plain text to the existing title-escaping print executor.

**Tests** — `C/pos/__tests__/{POSPaymentModal,PaymentMethodReconciliationTable,ShiftCloseModal}.test.tsx` and new `T/pos/__tests__/receipt-i18n.test.tsx`. Convert bare table renders. Assert Arabic labels beside unchanged payment values, `Exact` behavior, a custom/unknown tender, and a gift-card or credit guard. Exercise the real print action with mocked sale data and capture `quickPrint` arguments in both locales. Assert title, fragment direction, identifier isolation, special-character escaping, supplied footer precedence, tax/discount visibility, identical monetary strings and paper size. Cover explicit print and the automatic path through the same builder.

### 2.3d — Restaurant service and carried account targets

**Implementation**

- `messages/{en,ar}/restaurant.json`, `src/i18n/messages.ts`
- `T/restaurant/{orders,tables,kitchen}/page.tsx`
- `C/restaurant/OrderDetailDrawer.tsx`, `src/lib/utils/menu-availability.ts`
- `C/account/{AccountHeader,AccountSidebar,MessageDropdown,NotificationDropdown}.tsx`

Translate order creation/detail/actions, order type, table status/capacity/assignment, kitchen tickets and status actions, counts, elapsed-time wording and availability prefixes. Preserve the current availability decisions and time strings. Keep the existing `formatAvailabilityWindow` call contract usable with its current English output. The drawer consumes the shared cancellation dialog from 2.3b.

Increase the effective hit area of visible account header icon triggers, sidebar links, bottom navigation links and wallet **Add** to at least **44 × 44 CSS px** below `xl`. Preserve visibility rules, icon size and desktop spacing. Use explicit CSS px or measured equivalent, and keep adjacent hit areas independently clickable. This follow-up changes hit areas only.

**Tests** — new `C/restaurant/__tests__/restaurant-i18n.test.tsx` and `T/restaurant/kitchen/__tests__/kitchen-i18n.test.tsx`. Render an Arabic order or table status and a kitchen action, assert raw status/action payloads and tenant table/item names, and check an English and Arabic availability or elapsed-time phrase with the same time value. Verify account hit areas in a browser. A JSDOM class assertion cannot establish a 44px target.

### 2.3e — Arabic product default and final verification

**Dependency** — integrate 2.3a–d and verify their Arabic renders before changing the fallback. This slice is last.

**Implementation** — `src/i18n/config.ts` only. Set `DEFAULT_LOCALE: AppLocale = 'ar'` and update the temporary English-default comment. Preserve resolution order, cookie lifetime, authentication behavior, the schema and money defaults.

**Tests** — `src/i18n/__tests__/{config,boot-locale}.test.ts`, new `src/i18n/__tests__/request-locale.test.ts`, and registration coverage in `src/app/api/__tests__/register-verification-aud.pglite.test.ts`. Use the following impact matrix.

| Consumer or test | Required result |
|---|---|
| `src/i18n/__tests__/config.test.ts:7,31–41` | Replace the literal English-default assertion and obsolete description. Missing/unsupported cookie and missing/unsupported account resolve to `ar`. A valid `en` cookie wins over an `ar` account. Missing or invalid cookie plus a valid `en` account resolves to `en`. |
| `src/i18n/request.ts:13–20`, `src/i18n/account-language.ts:22–38` | A valid cookie skips account lookup. With no valid cookie, honor the preference of the session for that area. Signed-out users, unlinked company users and failed/missing/unsupported account lookups fall through to Arabic. Cover both locale and loaded messages. |
| `src/lib/navigation/product-theme.ts:263,326–335`, `src/i18n/__tests__/boot-locale.test.ts:28–60` | Existing symbolic assertions follow the new constant. Pin at least one no-cookie and one invalid-cookie result to `ar`/`rtl`. Explicit `en` remains `en`/`ltr`. Preserve landing-host and design-system-preview exceptions and the tenant-host landing-path test. The boot script sees the cookie and fallback; the provider supplies a saved account preference when applicable. |
| `C/i18n/AppIntlProvider.tsx:19–30`, `C/i18n/AppLocale.tsx:23–31` | A saved account language may be cached. Product fallback alone never writes `pp_locale`. Re-run `src/i18n/__tests__/cookie.test.ts` and `C/i18n/__tests__/LanguageSwitch.test.tsx`, including explicit English, switch persistence and clearing on auth transitions. |
| `src/app/api/register/route.ts:105` | New registration with no valid locale cookie explicitly stores `ar`. A supported visitor cookie stores its actual value, including `en`. Assert the stored preference using PGlite. Existing accounts retain their saved value. `src/lib/db/schema.ts:218` stays outside the change. |
| `src/app/account/settings/page.tsx:34,49,86` | Initial form state, original-preferences state and missing/unsupported server values follow `ar`. A valid saved `en` continues to display English. Check both fallback and saved-English cases in the account verification. |
| `src/test-utils/intl.tsx:21,29–35` and English UI automation | `renderWithIntl` and `IntlTestProvider` continue to default explicitly to `en`. Existing English browser workflows must establish an English test preference or cookie through the supported flow before checking English labels, including the shift actions at `e2e/tests/ui-workflows/04-pos-sales.spec.ts:175–218`. Use a fresh, unpinned context for default-language checks. Browser `Accept-Language` alone does not select the app language. |
| Independent defaults | Landing URLs/dictionaries, design-system preview, the static root layout and `src/lib/money/format.ts:15` retain their respective behavior. Verify English and Arabic landing routes plus the preview as smoke cases. |

**Integration order.** Author 2.3a, 2.3b and the restaurant/account surfaces against their own manifests. Integrate **a → b → c → d → e** so registry edits are serialized, the terminal can consume the completed register and customer dialogs, and the restaurant drawer can use the completed cancellation dialog. Run each slice’s targeted tests at integration. A namespace must be loadable in both languages as soon as its consumers land.

## Gates and review

1. Run one read-only Stage 3 plan critique for this multi-screen station. Give each Stage 4 writer the relevant graph excerpt, exact file manifest, English source strings and behavioral invariants. The 2026-12-05 pipeline update assigns code and Stage 8 fixes to **MiniMax 3.1 flash** through `mcode-delegate`, `--model minimax/MiniMax-M3.1-Flash --effort medium`. The Stage 5 test writer is **gemini hydrogen 4** through agy. Apply the documented fallback on implementation failure and retain a different test writer family if the fallback writes code.
2. Run every component test that renders a translated component, directly or through a child, with `renderWithIntl`. Preserve other required providers and test actual Arabic output from each new namespace. Run `src/i18n/__tests__/messages.test.ts` for file and leaf-key parity and nonempty Arabic leaves. Also verify all four namespaces load through `loadMessages` in both locales. Filesystem parity alone cannot catch an omitted registry entry.
3. The coordinator runs all four Stage 6 gates on the integrated head, and again after fixes. Tests use PGlite where a database is required.

   ```sh
   npx tsc --noEmit --incremental false -p .
   npx eslint .
   npm run validate:migrations
   npx jest --ci
   ```

4. Complete the browser matrix below. Stage 7 uses `gpt-6.2-sol`, medium, through read-only Codex with `waleed_general_reviewer`. Stage 7b debates findings through agy with `gemini-pro-orchestrator-argon`. Record findings, dispositions and reruns. The coordinator owns the diff, commit and PR. Implementers do not commit or push.

## Definition of done

Each cell below requires **two recorded results**, Arabic/RTL and English/LTR, on the integrated build. `□` means pending. For grouped rows, record the outcome of **each named route or state**. Stage 2 was read-only. No browser measurement, implementation test or gate result is claimed here.

| Tenant route or additional surface | 390px AR / EN | 820px AR / EN | 1024px AR / EN | 1440px AR / EN |
|---|---|---|---|---|
| `/pos` — closed/open shift, product/cart tabs, hold/recall, payment, return, success and print | □ / □ | □ / □ | □ / □ | □ / □ |
| `/pos` — restaurant table/type/modifier, supermarket weight, serial and vehicle dialogs on applicable fixtures | □ / □ | □ / □ | □ / □ | □ / □ |
| `/pos/daily-summary` — expanded shift and reconciliation | □ / □ | □ / □ | □ / □ | □ / □ |
| `/sales` and `/sales/[id]` — list, new/existing detail, collect and void | □ / □ | □ / □ | □ / □ | □ / □ |
| `/sales-orders` and `/sales-orders/[id]` — list, new/existing detail, fulfillment and invoice dialog | □ / □ | □ / □ | □ / □ | □ / □ |
| `/layaways` and `/layaways/[id]` — create, detail, payment and cancellation | □ / □ | □ / □ | □ / □ | □ / □ |
| `/customers` — populated list, create/edit and import/export entry points | □ / □ | □ / □ | □ / □ | □ / □ |
| `/settings/gift-cards` — list, issue, detail, transactions and reload | □ / □ | □ / □ | □ / □ | □ / □ |
| `/restaurant/orders` — list, new order and populated drawer | □ / □ | □ / □ | □ / □ | □ / □ |
| `/restaurant/tables` — tables, assignment and edit dialog | □ / □ | □ / □ | □ / □ | □ / □ |
| `/restaurant/kitchen` — populated queue and status action | □ / □ | □ / □ | □ / □ | □ / □ |
| Account portal — visible header triggers, opened sidebar, bottom links where present, wallet Add | □ / □ | □ / □ | □ / □ | □ / □ |

**Browser acceptance**

- Use an authenticated test tenant with suitable data and permissions. Include long Arabic names and a leading-`+` phone number, a mixed-character identifier and a populated wide table. Record route, state, viewport, language, build head and failures. An auth redirect or an empty fixture cannot pass a populated-state check.
- Verify `<html lang dir>` before interacting, after switching and after reloading. Exercise one fresh session without a language source and one saved-English session. Check portalled menus and dialogs as well as the page. Inspect the generated receipt independently of the app DOM, including configured thermal paper output.
- The page has no horizontal overflow. At 390px every table retains all columns, scrolls sideways inside its own box where needed, and uses nonwrapping **12px cells and 11px headers**. At tablet widths, overflow stays inside the table region and lower-priority columns may follow the design-system tablet rule. A table never becomes a card list. Existing register product tiles and kitchen tickets remain their native interactions.
- At 390, 820 and 1024, measure visible interactive hit areas at **at least 44 × 44 CSS px**. Verify edge taps activate the intended control, including account wallet Add. At 1440 compare the account controls against the desktop baseline. Verify keyboard access, directional icons, readable codes and untruncated primary actions in both languages.
- All four gates pass, each new namespace has a real Arabic render test, English copy and caller overrides are preserved, and review findings are resolved or explicitly dispositioned. Record actual browser results before marking the station complete.

## Risks to verify during delivery

| Risk | Verification |
|---|---|
| Translating a string changes business behavior | Test exact tender selection, shift payloads, refund guards, restaurant actions and the cancellation `Other` sentinel in Arabic. Check both built-in and tenant-authored reasons. |
| English text survives in indirect paths | Open nested item/category and vehicle/make/model dialogs, trigger validation, inspect live announcements, expand daily-summary reconciliation and print a receipt with serials and a custom footer. |
| English copy drifts when keys are shared | Compare the same states in English, especially short and long tender names, singular/plural live text and terminology across business types. Preserve the original per-surface distinctions. |
| The separate print document loses direction or interprets user text as markup | Inspect the fragment received by `quickPrint`, verify mixed-direction identifiers and escaped text, then inspect printed output. Keep amount formatting, optional receipt lines and paper selection intact. |
| Global fallback obscures a stale preference or creates misleading test failures | Test cookie, saved account preference and fresh fallback separately. Existing saved English remains English. Later-station screens can temporarily show English inside an Arabic shell under decision 1-A. |
| New dictionaries increase every app provider’s payload | Record the combined locale-file size for the new namespaces in review. The existing loader sends all registered namespaces. Any future provider partitioning needs its own measured scope and coverage for shared dialogs. |
## Amendments after the Stage 3 critique (2026-12-05)

| # | Finding | Change to the plan |
|---|---|---|
| A1 | `buildItemSearchOption(..., { showStock: true })` appends ` (3 avail)` inside the option label (`src/lib/utils/item-display.ts:75`), outside every manifest. | Add `src/lib/utils/item-display.ts` to 2.3b. Accept an optional stock-label formatter; without it the current English stays for all other callers. The sales invoice and sales-order pages pass a translated formatter. Test a stocked search result in both languages. |
| A2 | Customer phone and email go to `Field` with `copyable` (`T/customers/page.tsx:381`); `Field` shows the copy button only for a string `value` (`C/ui/section-card.tsx:205`), so wrapping the value in `<bdi>` would hide copying. | Add `C/ui/section-card.tsx` to 2.3b with one additive prop on `Field` (display direction for the rendered text, e.g. `valueDir="ltr"`, rendered as a `<bdi>` around the string) while the copied value stays the raw string. This is a one-prop change, not a primitive rewrite; the ui-sdk migration of `section-card` stays with its own design-system slice. Test that copying a `+`-prefixed phone returns it verbatim. |
| A3 | `formatDistanceToNow` in `C/ui/document-comments.tsx:255` and `C/ui/timeline.tsx:107` runs without a locale, so "3 minutes ago" stays English in Arabic documents. | Relative and absolute time formatting belongs to station 2.7 (numbers, dates and currency per language). Not changed in 2.3; listed as a known English remnant in the browser check. |
| A4 | `CancellationReasonModal` keeps tenant and built-in reasons as plain strings and uses the text `Other` to open free text (`C/modals/CancellationReasonModal.tsx:62,89`); a tenant reason named `Other` or `Customer request` collides. | 2.3b models each option with a source (`builtin` or `tenant`) and a separate id for the free-text option. Only built-in captions translate; tenant reasons render and submit exactly as entered; `onConfirm` receives the same values as today for built-in and free-text choices. Test both collisions and the submitted values. |
| A5 | English e2e flows register without `pp_locale` and look for English shift actions (`e2e/tests/ui-workflows/00-register-login.spec.ts:26`, `04-pos-sales.spec.ts:46`); after the flip they would store and show Arabic. | 2.3e adds the shared Playwright context setup to its test manifest: set `pp_locale=en` before registration and before English UI checks, and use a separate clean context for the Arabic-default check. |
| A6 | `RegisterLayout` shows the product/cart tabs only below `48rem` (`C/pos/RegisterLayout.tsx:15,124`). | Browser matrix for `/pos`: at 390 test tab switching and the live announcement; at 820, 1024 and 1440 test that both panes show together and no `tablist` renders. |
