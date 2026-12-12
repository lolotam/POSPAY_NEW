# Restaurant pilot readiness

Status: walkthrough of 2026-12-12 by the restaurant lead (roadmap stage 5, prep only). No product code was
changed.

This document answers one question: can a Kuwaiti restaurant run a full dinner service on PosPay today? It
also says what stage 5 must build first so the restaurant pilot can pass the PRD G3 exit gate:

> One full day of trading with no stop; shift close matches counted cash; receipts and kitchen tickets print
> correctly; offline period survives with no lost or duplicated order.

## 1. How it was tested

- **Build:** `main` at `c9fe7612` (PR #139 merged), production build, served by `server.js`. Earlier passes on
  `8a5f8061` gave the same results, except the second-tender default, which PR #139 fixed (end of section 4).
- **Database:** a throwaway local Docker PostgreSQL 18 with all migrations up to 0157, the two-login model
  (WSR-004) and the system seed. No production system was touched.
- **Data:**
  - An owner registered through `/api/register`.
  - A `restaurant` company created through `/api/account/companies`.
  - The setup wizard completed through its own API: 8 tables in two areas, 5 menu categories, cash, card and
    KNET.
  - 6 menu items.
  - A "Burger extras" modifier group (Extra cheese +0.250, No onion), linked to the burger.
- **Driver:** headless Chromium (Playwright) signed in as the owner, using the real UI, with database reads
  after each step.
- **Full dinner flow, run at every size and language:** 390, 820, 1024 and 1440 px, in Arabic (RTL) and English
  (LTR). The flow was: open shift → pick a table → add three plain items and one item with a modifier → send to
  kitchen → remove one item → split payment cash + card → receipt print.
- **Closing steps:** shift close and the daily summary were run at 1440 Arabic and 390 English. The kitchen,
  tables, orders and daily summary pages were checked at all eight size and language combinations.
- **Harness workarounds (the app was not changed):**
  - A production build sets the auth cookies with `Domain=.pospay.systems; Secure`
    (`src/lib/auth/index.ts:47`, `src/lib/auth/account-auth.ts:17`), so sign-in fails on `localhost` with
    `MissingCSRF`. The harness re-added the cookies host-only. See B15.
  - The Chromium build in use blocks WebSockets to `*.localhost` (local network access check). That check was
    switched off; realtime then connected.

Each finding is marked **live** (seen in the running app and, where useful, in the database) or **code** (read
in the source, not reproduced).

## 2. Verdict

**Not ready for a pilot.**

- **The money side works end to end.** Open shift with a float, table order, split payment cash + card,
  receipt, shift close with zero difference, daily summary. It works at every size and in both languages.
- **The kitchen side is broken:**
  - The kitchen receives every table item the moment the cashier taps it.
  - It never receives items rung before a table is picked, and never receives takeaway items.
  - It never hears about removals or cancellations.
  - It does not see modifiers.
  - Its "All Ready" button fails silently.
- **Result:** a restaurant would cook the wrong food on the first night.
- **The blocking work** is order-to-kitchen integrity (section 7, rank 1). It is not one of the planned stage-5
  stations.

## 3. What works

| Step | Result | Evidence |
|---|---|---|
| Register owner, create restaurant company, finish setup | Works (wizard issues, B13) | live |
| Menu items, modifier group, link group to item | Works | live (API) |
| Open shift with an opening float per method (cash, card, KNET) | Works | live, all sizes |
| Pick a table: creates restaurant order `RO-…`, table turns occupied | Works | live |
| Item with modifier: 2.750 + 0.250 = 3.000 on the line and in the order total | Works | live |
| Split payment: cash 2.000, then "add another payment method" pre-fills the 2.500 remainder; switch it to card; complete | Works: one sale, a cash and a card payment row, sale linked to the shift and the restaurant order, order `completed`, table `available` | live, all 8 combinations |
| Receipt print after payment | Prints through an iframe: lines, total, both tenders, in the page language (B3) | live, ar and en |
| Shift close: expected cash = float + cash taken (24.000), card 5.000; counted equal; difference 0.000 | Works | live, ar 1440 and en 390 |
| Daily summary after close: totals, per-method reconciliation, shift list, print | Works | live |
| Orders list on a phone: the table keeps its columns and scrolls sideways in its box | Works | live, 390 |

## 4. Broken, with repro steps

### B1: Table items reach the kitchen on tap; "Send to kitchen" does nothing (critical, live)

1. Open a shift and pick table T7.
2. Add Hummus, Karak Tea, Karak Tea and Beef Burger. Each opens the customize dialog; confirm it.
3. Before pressing anything else, read `kitchen_order_items`. All four lines exist with status `pending` and
   show on the kitchen screen.
4. Press "Send to kitchen". A success toast appears and nothing changes in the database.

**Cause (code):** every add on a table goes through `addToCartWithModifiers`
(`src/app/c/[slug]/pos/page.tsx:1282`) to `sendItemToRestaurantOrder` (`:1634`). That function inserts the
restaurant line and the kitchen line at once. `handleSendToKitchen` (`:1655`) only shows a toast.

**Effect:** the kitchen starts cooking while the waiter is still taking the order. There is no hold, batch or
course.

### B2: Items rung before a table, and all takeaway items, never reach the kitchen (critical, live)

**Items before a table:**

1. Open the POS with no table picked.
2. Add Kunafa and Orange Juice.
3. Pick a free table (T1).
4. Result: the new restaurant order has 0 lines and total 0.000. Nothing reaches the kitchen, before or after
   "Send to kitchen".

**Takeaway:**

1. Tap "Takeaway" and add Grilled Chicken (the cart shows 1 item, 3.500).
2. Result: no restaurant order is created and nothing reaches the kitchen, before or after "Send to kitchen".

**Effect:** these items can be paid for and still never be cooked.

### B3: Removing an item after it was added never reaches the order or the kitchen (critical, live)

1. Continue from B1. In the cart, delete one Karak Tea. The cart total drops to 4.500.
2. `restaurant_orders.total` stays 4.750, and both teas stay in `restaurant_order_items` and on the kitchen
   screen.
3. Pay. The sale has 3 lines (one tea, 4.500). The restaurant order total is corrected to 4.500 at checkout,
   but its lines still list two teas, and the kitchen still shows both as `pending`.

**Effect:** there is no void ticket, and the order lines disagree with the sale. Quantity changes use the same
local-cart path (code).

### B4: Paid and cancelled orders stay on the kitchen screen (high, live)

- After payment, the order is `completed` but its four kitchen lines stay `pending`. This happened in all 8
  runs.
- Completing an order from the Orders drawer (`RO-000003`) has the same result.
- Cancelling an order from the Orders drawer (`RO-000004`, reason "Customer left") frees the table, but its four
  kitchen lines stay `pending`. The kitchen keeps a cancelled order on screen.
- **Empty tickets:** picking a table creates the restaurant order at once (total 0). If the cashier leaves, the
  empty order stays `open`, the table stays occupied, and an empty ticket sits on the kitchen screen.

### B5: "All Ready" on the kitchen screen fails silently (high, live)

**Repro:** press "All Ready" on a ticket. Each item update returns `400`, every status stays `pending`, and the
screen still shows the success toast.

**Cause (code):**
- The button sends `pending → ready` (`src/app/c/[slug]/restaurant/kitchen/page.tsx:160-177`).
- The route only allows `pending → preparing → ready`
  (`src/app/api/kitchen-orders/[id]/items/[itemId]/route.ts:124-133`).
- The client never checks the response.

### B6: Modifiers are invisible to the kitchen and on the receipt (high, live)

**Repro:** order a burger with "Extra cheese".
- **Kitchen card:** shows `1x Beef Burger` only. The card renders quantity, name and notes, and never the
  modifiers (`kitchen/page.tsx:318-326`).
- **Receipt:** shows `Beef Burger 1 x 3.000`, with no modifier line. It also has no table number and no server
  name.
- **Storage is correct:** the modifier is saved in `restaurant_order_items.modifiers`.

### B7: A running table bill cannot be reopened in the POS (high, live)

- **Occupied tables cannot be picked:** they are disabled in the POS (`src/components/pos/TableSelector.tsx:39`).
  Clicking one does nothing.
- **The cart is local state:** a reload, a second device or a waiter change starts with an empty cart. The
  table's restaurant order stays open, and the table stays occupied.
- **The only way out is the Orders drawer:** it can add items and settle the bill, but its settlement records
  cash only (B9).

### B8: Shift closes with open table bills (high, live)

The shift was closed twice, with 6 and then 4 restaurant orders still `open`. Neither the close dialog nor the
daily summary mentions them. Money owed by seated guests can drop out of the day.

### B9: Settling a bill from the Orders drawer records cash only (high, live)

**Repro:**
1. Open `RO-000003` in Orders.
2. Press "Close order", then "Complete order".
3. Result: sale `INV-000005` is recorded as a cash payment for the full 4.750. No tender is offered.

**Cause (code):** `src/app/api/restaurant-orders/[id]/route.ts:514` and `:561` hard-code `'cash'`.

**Effect:**
- A card bill settled there inflates the expected cash at shift close. In the second shift, the expected cash
  included this 4.750.
- PR #139 added the open-shift rule to this path, but kept cash as the only tender.

### B10: Cart lines have no visible height on iPad landscape (high, live)

**Repro:** at 1024×768, with 4 items in the cart, the cart panel shows the customer, staff, order type, table
grid and totals. The item lines have no visible height, so the cashier cannot see or edit them, and the Pay
button is cut off at the bottom edge. This happens in Arabic and English.

### B11: Touch targets below 44 px on tablet and phone (medium, live)

| Width | Element | Size |
|---|---|---|
| 820 and 1024 | Cart quantity input | 49×25 |
| 820 and 1024 | Unit price input | 70×21 |
| 820 and 1024 | Tip input | 84×25 |
| 820 and 1024 | Daily summary date input | 134×30 |
| 390 | Quick-cash buttons | 35–43 px wide |
| 390 | Close Shift dialog buttons | 34 px tall |
| 1024 | Open Shift dialog: profile select and buttons | 34 px tall |

At 1440 nothing is flagged; at 390 the cart controls pass.

### B12: Every table item opens the customize dialog; cart prices are editable (low, live)

- With or without a table, tapping any item opens "Customize <item>", even when the item has no modifier groups.
  Each plain item costs an extra tap.
- Every cart line has an editable unit-price field. Whether a cashier role may change prices there needs a
  permission check.

### B13: Setup wizard and i18n gaps (low, live + code)

- **The wizard is hard-coded English.** Its validation errors are literals in `SetupWizard.tsx`, and only
  `SalonConfig.tsx` uses translations. In an Arabic session the wizard is laid out RTL with English text, so
  sentence periods land on the wrong side. Its logo uploader is Arabic.
- **Empty required fields look filled.** The warehouse name field shows a sample value as its placeholder
  ("e.g. Main Warehouse"). An owner who presses Continue gets "At least one warehouse with a name is required"
  next to a field that looks filled. The accounting step showed "Main" in the cost-center field and still
  refused. The field's placeholder in the code is "Cost center name" (`StepAccounting.tsx:236`), so "Main" was
  probably a suggested value that the wizard showed but did not apply. Not confirmed.
- **Untranslated text on Arabic pages:**
  - "Selling" in the daily-summary breadcrumb.
  - The whole "Report a Bug" dialog.
  - The order cancel reasons ("Customer left", "Wrong order" …).
- **Mixed formats:**
  - The POS writes `KWD`, while the daily summary writes `د.ك`, even on the English page.
  - The Arabic quick-cash buttons show Arabic-Indic digits (٥ ١٠ ٢٠), while amounts use Latin digits (owner
    decision for station 2.7: Latin digits).

### B14: Table map not refreshed after payment (low, live on the first pass, needs a recheck)

After paying T7, the database showed T7 `available`, but the POS table grid kept it occupied until a reload.
WebSockets were blocked by the harness during that pass (section 1), so this may not happen in a normal
browser.

### B15: Auth cookie domain is hard-coded (environment, code + live)

A production build always sets `Domain=.pospay.systems` on the company and account session cookies. So a
production build cannot sign in on any host outside `*.pospay.systems`: a local rehearsal, a staging domain
elsewhere, or a future custom domain for a tenant. A staging host under `*.pospay.systems` would work.

### Fixed by PR #139

**Second tender default (seen on `8a5f8061`):** "add another payment method" filled the new line with the full
total, so the dialog showed a false 2.000 "change due". On `c9fe7612` the new line takes the remaining amount.
Live, all sizes.

## 5. Missing for a pilot

Compared with the PRD restaurant scope:
- P2-T4.7: kitchen submission events.
- P2-T4.1: service fee.
- P2-T9: offline.
- P2-T10: ESC/POS receipt and kitchen ticket.
- P2-T12: end-to-end test.
- Phase 3: KDS.

What the pilot needs:

- **Order-to-kitchen events:**
  - Send in batches (`OrderSentToKitchen`) for every order type: table, takeaway, and items rung before a
    table.
  - Hold and fire.
  - Void tickets that retract removed, reduced or cancelled items.
  - Close kitchen lines when the bill is paid (B1–B5).
- **Running table bills:** reopen, add to, transfer and merge a table bill from the POS on any device (B7).
- **Bill split:** by item, by guest or seat, or equally, into several invoices. Today only one invoice with
  several tenders exists.
- **Service charge (`serviceFee`):** tip and a header discount exist; a service charge does not.
- **Printing:** kitchen ticket printing and ESC/POS receipt printing. Today the receipt is a browser print and
  kitchen tickets exist only on screen.
- **Kitchen organisation:** stations (route items to grill, cold or bar screens or printers), courses, seat
  numbers.
- **Offline:** an offline POS with a durable queue, and no duplicate orders on reconnect.
- **Shift-close guard:** a check for open table bills before the shift closes (B8).

## 6. Responsive and language check

**Full dinner flow at all 8 combinations** (390, 820, 1024 and 1440 px × Arabic and English):

- Every run reached payment and a completed sale. At 1024 the remove-item step could not run, because the cart
  lines are hidden (B10).
- The page `dir` and `lang` matched the language on every screen.
- No page scrolled sideways at any size.
- Dialogs (customize, payment, success, shift close) stayed inside the screen and had no inner horizontal
  overflow.
- On a phone (390) the POS splits into "Products" and "Cart" tabs. The table grid sits in the Cart tab.

**Other pages, at all 8 combinations:** the kitchen screen, the tables page, the orders page and the daily
summary all loaded their content.

**Problems found:**
- The cart panel at 1024×768 (B10).
- Touch targets below 44 px on 820 and 1024, and a few on 390 (B11).
- The language gaps in B13.

## 7. Ranked stage-5 stations for the pilot

| Rank | Station | Why first | G3 criterion |
|---|---|---|---|
| 1 | **New, unnumbered: order-to-kitchen integrity** (B1–B7): one send event for every order type, hold and fire, void tickets on removal, quantity change and cancel, modifiers and notes on the kitchen card and receipt, kitchen lines closed with the bill, a working "All Ready", reopen a table bill in the POS | The kitchen cooks wrong food on the first night without it. It must come before 5.3 and 5.4: printing or routing wrong tickets does not help. | "one full day of trading with no stop" |
| 2 | **5.3 kitchen output and browser printing** (owner, 2026-12-12: browser only for now) | Printing is browser-only and per branch: (a) one printer on the cashier PC or laptop prints the receipt and the optional kitchen ticket, one tap each; or (b) a kitchen PC opens the kitchen screen in the browser and prints kitchen tickets on its own printer. On a PC whose Chrome or Edge is started with `--kiosk-printing`, an opt-in per-device "auto-print on this screen" toggle prints each new batch once without a dialog (flag to be verified on current builds). The kitchen screen is an optional per-branch output. iPads keep working for the screens only. A per-branch output-mode setting lets the later native apps plug in. ESC/POS printing, automatic printing, the print-job queue and the drawer kick moved to the end-of-roadmap station below. | "receipts and kitchen tickets print correctly" |
| 3 | **5.6/5.7 offline** | An explicit G3 exit item and the largest station. It depends on the platform idempotency and outbox work (stage 1, outbox deferred to stage 7), so its spec should start early even if its code lands after ranks 1–2. | "offline period survives with no lost or duplicated order" |
| 4 | **5.1 bill split** | A daily need in dine-in. Split tenders cover one-payer bills today, so a pilot can start with a workaround. | — |
| 5 | **5.4 kitchen stations** | Needed once the kitchen has more than one screen or printer. A single-screen pilot can start without it. | — |
| 6 | **5.2 service charge / tip / discount** | Tip and discount exist. A service charge only matters if the pilot restaurant charges one. | — |

**End of roadmap — "Native apps + print agent"** (owner, 2026-12-12). After the product is finished and piloted: an iOS app and an Android app (thin wrappers around the web app with native printing) and a Windows print agent. They plug into 5.3's per-branch output-mode setting. This station owns what 5.3 deferred: automatic printing, the server print-job queue, ESC/POS raster printing, the cash drawer kick (5.3 decisions D1–D3 apply here), and device pairing.

**Fixes that need no station**, for the leads who own them:
- B8: warn on shift close when table bills are open.
- B9: tender choice in the Orders drawer (payments).
- B10 and B11: cart layout and touch targets (i18n/UI).
- B13: wizard and cancel-reason translation (i18n/UI).
- B14: recheck with realtime on.
- B15: cookie domain from configuration (platform/ops).
