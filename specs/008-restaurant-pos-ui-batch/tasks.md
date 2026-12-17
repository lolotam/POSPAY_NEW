# Tasks: Restaurant POS UI batch

**Input**: [spec.md](spec.md), [plan.md](plan.md)  
**Prerequisites**: Constitution 1.1.0 and the merged station 2.6 baseline  
**Delivery**: One medium PR

## Execution rules

- Execute T001–T012 in order.
- Write each regression first. Run it against unchanged production code and record the expected failure.
- Implement the smallest corresponding fix. Rerun the focused suite and preserve existing assertions.
- Use `renderWithIntl` from `src/test-utils/intl.tsx` with explicit `locale: 'ar'` and `locale: 'en'`.
- Reuse existing company fixtures, SDK test polyfills and mock boundaries.
- Query rendered DOM controls by role and accessible name. Assert responsive class contracts in Jest.
- jsdom cannot establish actual pixel dimensions or clipping. Verify those manually.
- Use `npx jest --runInBand --runTestsByPath "<exact-test-path>"` for focused runs.
- No Playwright, additional test framework, dependency, migration or production access.

## Phase 1 — US1: Cart layout

- [x] **T001 [US1] Establish the cart height regression and repair the flex layout.**
  - Test: `src/components/pos/__tests__/CartPanel.test.tsx`.
  - Production: `src/components/pos/CartPanel.tsx`.
  - **RED** Render a restaurant fixture with four lines, eight tables, staff, dine-in selection, tips and kitchen send. Assert the bounded root, scrollable header, `md:flex-1 md:min-h-0 md:overflow-y-auto` lines and `md:sticky md:bottom-0 md:shrink-0` footer. Assert all lines belong to the lines region and Pay belongs to the footer. Current markup fails.
  - **GREEN** Implement the three regions from plan §1. Preserve the return-mode background, held sales, loyalty, discounts and payment-disabled conditions.
  - Verify the last line can invoke removal and the Pay action invokes `onOpenPayment` exactly once.

- [x] **T002 [US1] Protect navigation and scrolling with a populated register.**
  - Test: `src/components/pos/__tests__/RegisterLayout.test.tsx`.
  - Production: `src/components/pos/RegisterLayout.tsx`, `src/components/pos/CartPanel.tsx`.
  - **RED** Before T001 production edits, render a real restaurant cart through the existing phone/desktop `matchMedia` fixture. Assert a bounded cart with independently scrollable lines at 1024px and a reachable footer after switching to Cart at 390px.
  - **GREEN** Reuse T001's layout. Change `RegisterLayout` only if necessary. Preserve Products/Cart selection, mounted state, item count, focus restoration and desktop `contents`.
  - Run `src/app/c/[slug]/pos/__tests__/cart-quantity-return.test.tsx` as a regression.

## Phase 2 — US2: Touch targets

- [x] **T003 [US2] Migrate the three cart inputs.**
  - Test: `src/components/pos/__tests__/CartPanel.test.tsx`.
  - Production: `src/components/pos/CartPanel.tsx`, `messages/ar/pos.json`, `messages/en/pos.json`.
  - **RED** Assert that quantity, price and tip are named spinbuttons with `data-pospay-input`, `max-xl:min-h-[44px]` and `max-xl:min-w-[44px]`. Current `FormInput` controls fail.
  - **GREEN** Import `Input` from `@/components/ui/input`, use `size="sm"` and remove conflicting compact heights below `xl`. Add `cart.quantityLabel` and `cart.unitPriceLabel`, including the item name where useful. Reuse `cart.tip`.
  - Exercise Enter and blur, quantity `1.125`, a three-decimal price, a positive tip and the existing negative-return fixture.

- [x] **T004 [US2] Repair the daily-summary date target.**
  - Create test: `src/app/c/[slug]/pos/daily-summary/__tests__/page.test.tsx`.
  - Production: `src/app/c/[slug]/pos/daily-summary/page.tsx`, `messages/ar/posCheckout.json`, `messages/en/posCheckout.json`.
  - **RED** Mock summary loading and selected branch. Find the date input by localized label and assert the shared SDK marker and both 44px responsive minima. The native input fails.
  - **GREEN** Use shared `Input type="date"` and `dailySummary.dateLabel`. Allow the date/print row to wrap. Preserve `selectedDate` and `handleDateChange`.
  - Change the date and verify the outgoing summary URL retains the selected branch and new date.

- [x] **T005 [US2] Repair quick-cash touch width.**
  - Test: `src/components/pos/__tests__/POSPaymentModal.test.tsx`.
  - Production: `src/components/pos/POSPaymentModal.tsx`.
  - **RED** Use the existing `7.209` KWD fixture. Inspect Exact, `7.25`, `7.5`, `8` and `10`. Assert each has a 44px minimum width and height, cannot shrink and belongs to a wrapping flex container.
  - **GREEN** Use shared SDK-backed `Button`, `type="button"`, `h-auto`, explicit minimum dimensions, `shrink-0` and `flex-wrap`.
  - Click `10` and preserve the existing `2.791` change assertion.

- [x] **T006 [US2] Repair Open Shift controls.**
  - Test: `src/components/pos/__tests__/ShiftOpenModal.test.tsx`.
  - Production: `src/components/pos/ShiftOpenModal.tsx`.
  - **RED** Return two active profiles. Assert a named SDK profile trigger and Cancel/Open Shift buttons have 44px minima through tablet widths. Reject `lg:min-h-0` and `min-h-11` as the sole sizing rule.
  - **GREEN** Follow the SDK select composition in `CartPanel.tsx`. Preserve profile IDs, warehouse captions, default selection, inactive filtering and payment-method initialization. Use shared buttons and SDK textarea.
  - Select the second profile by keyboard, verify its balances and submit the existing request shape. Retain setup-required tests.

- [x] **T007 [US2] Repair Close Shift footer controls.**
  - Test: `src/components/pos/__tests__/ShiftCloseModal.test.tsx`.
  - Production: `src/components/pos/ShiftCloseModal.tsx`.
  - **RED** Render the existing zero-balance fixture. Assert Cancel and Close Shift have 44px minimum dimensions and their container supports wrapping. Current native buttons fail.
  - **GREEN** Use shared buttons, explicit button types, responsive minima and a wrapping footer. Retain `loading`, `hasActualAmounts`, notes and existing handlers.
  - Verify Cancel issues no close request. Preserve the existing zero-cash submission assertion.

## Phase 3 — US3: Remaining localization

- [ ] **T008 [US3] Correct the summary breadcrumb and currency convention.**
  - Main has the localized selling breadcrumb and locale-aware currency, but the Arabic summary still uses the localized currency symbol.
  - Test: `src/app/c/[slug]/pos/daily-summary/__tests__/page.test.tsx`.
  - Production: `src/app/c/[slug]/pos/daily-summary/page.tsx`.
  - **RED** Render the non-mobile breadcrumb in Arabic and assert `المبيعات` links to the tenant selling route. Render an English KWD summary with expanded reconciliation and assert `KWD 12.500` instead of `د.ك`. Existing output fails.
  - **GREEN** Reuse `nav.labels.selling`. Change every summary currency presentation to `displayMoney(value, currency, { symbol: 'code' })`.
  - Cover positive and negative variance, expanded rows, Arabic output and SAR two-decimal formatting.

- [x] **T009 [US3] Make quick-cash captions deterministic.** (#299)
  - Test: `src/components/pos/__tests__/POSPaymentModal.test.tsx`.
  - Production: `src/components/pos/POSPaymentModal.tsx`.
  - **RED** Temporarily spy on `Number.prototype.toLocaleString` so calls without a locale simulate an Arabic-digit browser. Render Arabic cash payment and assert Latin note and rounded captions. Restore the spy after each test.
  - **GREEN** Use `intlLocaleOf` from `src/i18n/config.ts` with the active locale for both label-generation branches. Preserve the translated Exact caption and numeric values.
  - Confirm selecting `10` produces the same paid amount and change in both locales.

- [x] **T010 [US3] Complete the remaining active setup captions.** (#299)
  - Test: `src/app/c/[slug]/setup/_components/__tests__/SetupWizard.test.tsx`.
  - Production: `src/app/c/[slug]/setup/_components/StepBusinessProfile.tsx`, `src/app/c/[slug]/setup/_components/StepWarehouses.tsx`, `messages/ar/onboarding.json`, `messages/en/onboarding.json`.
  - **RED** Render the business profile in Arabic with `Asia/Kuwait`. Assert the visible timezone caption contains `الكويت` and retains its UTC offset. Clear the warehouse name and reject sample-name placeholders in both languages.
  - **GREEN** Translate the existing timezone option captions under `businessProfile.timezones`. Preserve all 27 IANA values and unknown-zone fallback. Replace `warehouses.namePlaceholder` with `Enter warehouse name` and `أدخل اسم المستودع`.
  - Preserve the existing tests for saved default warehouse, saved default cost center and empty-name validation. Leave `StepAccounting.tsx` unchanged.

- [x] **T011 [US3] Localize support and restaurant cancellation interactions.** (#299)
  - Tests: `src/components/modals/__tests__/BugReportAndAIConsentModals.test.tsx`, `src/components/modals/__tests__/sales-i18n.test.tsx`, `src/components/restaurant/__tests__/restaurant-i18n.test.tsx`.
  - Create test: `src/app/c/[slug]/restaurant/orders/__tests__/page.test.tsx`.
  - Production: `src/components/modals/BugReportModal.tsx`, `src/components/modals/CancellationReasonModal.tsx`, `src/components/modals/cancellation-reasons.ts`, `src/components/restaurant/OrderDetailDrawer.tsx`, `src/app/c/[slug]/restaurant/orders/page.tsx`.
  - Messages: `messages/ar/common.json`, `messages/en/common.json`, `messages/ar/sales.json`, `messages/en/sales.json`.
  - **RED — support** Assert Arabic heading, instructions, title, description, placeholders, four severity choices and descriptions, AI actions, feedback and submission captions. Verify the submitted severity remains `error` when High is selected.
  - **GREEN — support** Move owned strings to `common.bugReport.*`. Replace native severity buttons and textarea with SDK controls. Retain endpoint payloads and server-provided content.
  - **RED — cancellation** Mock a successful reasons response containing all eight restaurant seed strings, `Other` and a custom reason. Assert localized known captions in the modal, drawer, list and tooltip. Current raw output fails.
  - **GREEN — cancellation** Add `customerLeft`, `kitchenIssue`, `ingredientUnavailable`, `longWaitTime` and `wrongOrder` under `sales.cancellation.builtin`. Share the scoped exact-match lookup. Preserve raw submission and separate free-text selection.
  - Verify selecting the Arabic caption for `Wrong order` still submits `cancellationReason: 'Wrong order'`. Preserve invoice collision tests.

## Phase 4 — US4 and US5: Shell and document

- [x] **T012 [US4] Localize both chat FAB names.** (#299)
  - Test: `src/app/c/[slug]/chat/__tests__/page.test.tsx`.
  - Production: `src/components/chat/ChatHub.tsx`, `messages/ar/common.json`, `messages/en/common.json`.
  - **RED** Enable the existing AI menu fixture. Render outside `/chat`, find `فتح المحادثة`, click it and find `إغلاق قائمة المحادثة`. Verify both English names separately.
  - **GREEN** Use `common.openChat` and `common.closeChatMenu` on the SDK-backed FAB. Preserve `handleFabClick`, menu state, badge, route suppression and direct staff-chat behavior.

- [ ] **T013 [US5] Resolve server HTML locale and preserve static landing rendering.**
  - Server locale and landing path precedence are present (#299). Static landing rendering still requires build verification.
  - Create test: `src/app/__tests__/root-layout-locale.test.tsx` using `@jest-environment node`.
  - Production: `src/app/layout.tsx`, `src/app/(landing)/layout.tsx`.
  - **RED** Mock asynchronous `next/headers` cookies, account-language lookup and `next/font/google`. Await `RootLayout({ children })` and inspect the returned HTML element's `lang` and `dir` before running scripts.
  - Cover `ar`, `en`, missing and invalid cookies, account fallback and sequential differently localized requests. Current hard-coded English root fails.
  - **GREEN** Implement plan §4. Retain the existing static metadata export. Assert the head boot script remains present.
  - Run `src/i18n/__tests__/boot-locale.test.ts`, `src/i18n/__tests__/request-locale.test.ts` and `src/i18n/__tests__/config.test.ts`.
  - Compare pre-change and post-change `npm run build` route classifications. Reject static landing regressions and cross-request locale leakage.

- [x] **T014 [US3] [US4] Enforce bilingual message coverage.** (#299)
  - Create test: `src/i18n/__tests__/restaurant-pos-ui-batch-keys.test.ts` using `@jest-environment node`.
  - **RED** Before adding the messages in T003–T012, read the actual Arabic and English JSON files using the pattern in `src/i18n/__tests__/station-2-6-keys.test.ts`. Assert every planned new key exists, is nonempty and has matching interpolation arguments. Assert Arabic captions contain Arabic script.
  - **GREEN** Complete the paired keys in `messages/{ar,en}/{common,onboarding,pos,posCheckout,sales}.json`. Verify existing `messages/{ar,en}/nav.json` selling labels without modifying them.

## Manual browser verification

Run every row in Arabic RTL and English LTR against local test data.

| Viewport | Required checks |
|---|---|
| 390×844 | Products/Cart tabs, quick-cash wrapping, Close Shift, bug dialog, chat FAB, table scrolling |
| 820×1180 | Cart inputs, date, profile selection, setup fields, payment and cancellation |
| 1024×768 | Four-line dine-in cart, eight tables, edit/remove final line, sticky totals, complete Pay button, Open Shift |
| 1440×900 | Desktop density, full register, summary, dialogs and language switching |

- Measure affected controls with `getBoundingClientRect()` below 1280px.
- Confirm `document.documentElement.scrollWidth <= document.documentElement.clientWidth`.
- Inspect initial response HTML with JavaScript disabled for both cookies.
- Verify `/`, `/en` and `/en/pricing` retain their URL-selected landing language with conflicting application cookies.
- Check keyboard focus, modal dismissal, RTL layout and absence of hydration warnings.

## Final gates

1. `npx tsc --noEmit --incremental false -p .`
2. `npx eslint .`
3. `npm run validate:migrations`
4. `npx jest --ci`
5. `npm run build`

Record focused red/green evidence, build comparison and manual results. Complete both medium-tier reviews before the lead commits.

---

**ملاحظات التسليم**

- المستندات مسودة للقراءة فقط. لم أعدّل ملفات أو أشغّل الاختبارات أو البناء.
- اخترت توحيد العملة على `KWD` مؤقتًا بما يطابق الـPOS الحالي.
- أسباب الإلغاء المحفوظة لا تحتوي على علامة تميّز الافتراضي عن النص المخصص المطابق له. وثّقت القيد داخل الخطة.
- الحفاظ على صفحات الهبوط الثابتة يحتاج إثباتًا فعليًا من `npm run build` أثناء التنفيذ.
--- end report ---
