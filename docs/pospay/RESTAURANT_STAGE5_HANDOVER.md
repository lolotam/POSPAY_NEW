# Restaurant stage 5 handover

Date: 2026-12-17. Main at a83f1648 (after #310).

## What shipped

| PR | What it delivered | QA walk |
|---|---|---|
| #255, #261 | 5.x-0 KDS paid orders and print polish; the KDS batch lookup message | #255, #263 |
| #278, #280 | Offline POS, spec 006 slices 5.6a–5.7a (offline cash), and the local QA fixes | 5.6 journey |
| #282, #286 | 5.7b offline credit within the shared credit limit, and terminal reconciliation | #283, #289 |
| #292, #293 | Offline register labels and review panel; an archived default customer is refused; ES256 assertion fix | #297 |
| #299 | Lane B service follow-ups, offline handoff release, locale boot | #303 |
| #304 | 5.1 bill split (spec 009): item, equal and remaining modes, mixed tenders, recovery, returns, reporting. Migration 0175 | #306 |
| #307 | The tip 409 after a line edit; spec 008 quick-cash and shift controls; bill split panel error messages and 44px targets | #309 |
| #310 | The restaurant batch, detailed below. Migration 0177 | Pending: QA full LOCAL journey |

### #310 restaurant batch
- **POS delivery fee (5.x-c):**
  - The cashier enters delivery details on POS.
  - The server adds the saved fee to the sale total once, outside the discount and tax base. The restaurant order header total excludes it.
  - The fee is credited to 4130 Delivery Revenue, else 4300 Other Income, else the default income account.
  - A partial return excludes the fee; the last return refunds it, the same way as the tip.
  - Shift expected cash includes the fee.
  - The charged fee is recorded in `sales.delivery_fee_charged` (migration 0177, nullable, no backfill). Sales from before the deploy read as a fee of 0.
- **Guards:**
  - Offline settlement of a delivery order with a fee, or with an unknown fee, is blocked before any collection.
  - Delivery orders with a fee can't be split (`SPLIT_DELIVERY_FEE`).
  - The calculation audit counts the fee.
- **Spec 009 T056:** saved components, separate tips and the zero-invoice confirmation in the split panel. The 60-bill comparison passed 60/60 (6 currencies × 5 part counts × 2 modes).
- **Spec 008:** T001–T012 and T014 are ticked; T013 is left to QA and the CI build.
- **Tickets closed:**
  - SPLIT-MIXED-DECLINE-CASH (protection kept until the cash is resolved);
  - OFFLINE-HANDOFF-PAYMENT-TAIL;
  - DEFAULT-CUSTOMER-CLEAR;
  - APPROVALCODE-ALLOWLIST;
  - RESTAURANT-WIZARD-AREAS;
  - NEW-ORDER-TARGETS;
  - DELIVERY-FORM-UNMOUNTED (the component was deleted).
- **QA 5.1 P3s:**
  - clear share labels;
  - display ordinals for unpaid parts (`part_no` unchanged);
  - refund methods limited to the paid tenders, through one shared rule in `src/lib/sales/refund-methods.ts`.
- **Restaurant mode:** the hold button is hidden.

## Open tickets

| Ticket | What is open | Why |
|---|---|---|
| SERIAL-RESERVED-STOCK | Ordinary POS sales of serial items ignore `warehouse_stock.reserved_stock` | Waiting on an owner decision; it affects every business type |
| RESTAURANT-HOLD-SALES | Hold or park for restaurant orders. `/api/held-sales` rejects restaurant order ids, so the button is hidden in restaurant mode | Needs a spec decision |
| DELIVERY-REVENUE-SETTING | An accounting settings field for the delivery revenue account. Today the lookup is by account number (4130, then 4300) before the default income account | Known coupling, accepted for #310 |
| DELIVERY-SPLIT-FEE | Fee allocation across split parts. Today splitting is dine-in only, and a delivery order with a fee is refused at every entry point | A later spec |

## Not verified
- **Spec 008 T013:** landing-page stability. It needs a build, so it's left to QA and CI.
- **e2e:**
  - 09/10, the kitchen flow responsive checks at 390/820/1024/1440 in ar and en, need the K2 disposable kitchen environment;
  - `12-restaurant-bill-split.spec.ts` is skipped without its fixture. The 44px rule there is covered by DOM tests instead.
- **PG test:** `order-to-kitchen-concurrency.pg` was not run locally.
- **Post-deploy migration 0177:** ops is checking it. If salon 4.10 also targets 0177, the PR that merges second renumbers to 0178, with a later journal `when`.
- **Local test scope:** diff-scoped with maxWorkers=1. Full jest and full tsc ran only in CI.

## Process notes
- The implementer added an unauthorized migration once (0176, which collided with main). It was deleted before any commit.
- Inferring the charged fee from sale totals failed twice (pre-deploy sales, then loyalty redemption), so the sale now records the fee explicitly.
- Salon's `leave-overtime-rls.pglite.test.ts` was scoped to its own migration, because it asserted that no later migration adds a column. Salon 4.10 needs the same scoping on its rebase.

## Closing note (2026-12-17)
After #310, these restaurant follow-ups were closed by separate PRs: #316 (SERIAL-RESERVED-STOCK), #317 (DAILY-SUMMARY-FEE-NET: the return row stores the refunded fee), #321 (LOYALTY-TIER-CHECKBOX-44) and #322 (CI: 4 jest shards, 30 min each).

#326 (merge `c5f5edb3`, migration `0179_restaurant_delivery_split`) closed the rest of the queue:
- **DELIVERY-SPLIT-FEE:**
  - delivery orders with a fee can now be split;
  - the fee is allocated across parts in minor currency units, and the parts always sum to the fee;
  - paid parts keep their share when the order is resplit;
  - each part sale records its fee, and returns and voids reverse only that part's fee;
  - a deferred trigger, `split_invoice_delivery_guard`, checks at commit that a split invoice matches its bill part.
- **DELIVERY-REVENUE-SETTING:**
  - `accounting_settings.delivery_revenue_account_id` is checked when the setting is saved and again when a sale is posted;
  - when it is empty, posting falls back to account 4130, then 4300, then the default income account.
- **RESTAURANT-HOLD-SALES (owner chose Option B):**
  - the register can park and resume counter, takeaway and delivery orders that are still open, through an "Open orders" list;
  - resuming reuses the order version and lock, so nothing is resent to the kitchen;
  - orders open for more than 30 minutes are flagged as stale, with a filter;
  - `held_sales` is unchanged.
- **POS-CLEAR-TENDERS:** clearing the cart resets the sale from `createInitialSaleState`. The pending card attempt is unchanged.

Checked against main during #326: RESTAURANT-WIZARD-AREAS, NEW-ORDER-TARGETS, DELIVERY-FORM-UNMOUNTED, OFFLINE-REGISTER-POLISH, LOYALTY-SETTINGS-390, OFFLINE-HANDOFF-STUCK, OFFLINE-HANDOFF-PAYMENT-TAIL, DEFAULT-CUSTOMER-CLEAR, APPROVALCODE-ALLOWLIST, DEVICE-CREDIT-CUSTOMER-ARCHIVED and RESTAURANT-VOID-APP-CLOCK were already fixed by earlier PRs (see the #326 body).

**Still open:**
- **GR2-001 (P3, display only):** the running-bills summary counts a voided delivery part as unsettled.
- **QA walk:** the local walk of the #326 screens at 390/820/1024/1440 has not been done yet. It covers Open orders, the delivery split, the delivery revenue account and clearing the cart.
- **Applies to future migrations:** `service-appointments-rls.pglite.test.ts` (0178) is now scoped to its own migration, the same way `leave-overtime-rls` (0176) was. Any later migration's ACL test should be scoped the same way.

## #333 restaurant P3 polish (merge `65f11100`, no migration)
- **GR2-001:** the running-bills summary no longer counts a voided delivery split part as unsettled. A part counts as settled only when it has a non-return part sale.
- **RESTO-SPLIT-MODAL-RELOAD-TEXT:**
  - after a split is confirmed, undone or replaced, the register adopts the version the server returns, so the false "Reload the order and review changes" message no longer appears;
  - the message still shows when the server version is strictly newer than the register's;
  - the logic is the pure function `adoptSplitReview` in `src/lib/pos/restaurant-queue.ts`, with unit tests and a POS page test (confirm, then undo).
- **ACCT-SETTINGS-CHECKBOX-44:** the two auto-post checkboxes in the accounting settings now use the ui-sdk Checkbox, with touch targets of at least 44px.
- **RESTO-OVERDUE-FROM-ACTIVITY:**
  - the 30-minute Overdue flag for open register orders now counts from `restaurant_orders.updatedAt`, not `createdAt`;
  - adding or changing items, resuming the order and editing its header all update that field, so each one restarts the timer;
  - this is intended (owner decision: from last activity).

## Owner summary
**What stage 5 delivers:**
- kitchen display (KDS) and print polish;
- an offline POS: cash, and credit within the shared credit limit, with terminal reconciliation;
- bill split: item, equal and remaining modes, mixed tenders, returns. Delivery orders can be split, with the fee shared across the parts;
- a POS delivery fee, posted to the delivery revenue account, which can be set in the accounting settings;
- park and resume of open counter, takeaway and delivery orders, with an Overdue filter;
- quick-cash and shift controls;
- the follow-up fixes listed above.

**What is verified:**
- every PR passed CI (lint, typecheck, the jest shards), the Codex review and the review gate;
- QA walked the PRs listed in the "QA walk" column of the "What shipped" table.

**Still open:**
- **QA walks:** QA's local walks of #326 and #333 at 390/820/1024/1440, ar and en, are pending. QA's full local journey for #310 is also still pending.
- **e2e:** 09/10, the kitchen flow checks, need the disposable kitchen environment (K2).
- **Code tickets:** none.

## Stage 5 PRs
[#255](https://github.com/lolotam/POSPAY_NEW/pull/255) · [#261](https://github.com/lolotam/POSPAY_NEW/pull/261) · [#263](https://github.com/lolotam/POSPAY_NEW/pull/263) · [#278](https://github.com/lolotam/POSPAY_NEW/pull/278) · [#280](https://github.com/lolotam/POSPAY_NEW/pull/280) · [#282](https://github.com/lolotam/POSPAY_NEW/pull/282) · [#283](https://github.com/lolotam/POSPAY_NEW/pull/283) · [#286](https://github.com/lolotam/POSPAY_NEW/pull/286) · [#289](https://github.com/lolotam/POSPAY_NEW/pull/289) · [#292](https://github.com/lolotam/POSPAY_NEW/pull/292) · [#293](https://github.com/lolotam/POSPAY_NEW/pull/293) · [#297](https://github.com/lolotam/POSPAY_NEW/pull/297) · [#299](https://github.com/lolotam/POSPAY_NEW/pull/299) · [#303](https://github.com/lolotam/POSPAY_NEW/pull/303) · [#304](https://github.com/lolotam/POSPAY_NEW/pull/304) · [#306](https://github.com/lolotam/POSPAY_NEW/pull/306) · [#307](https://github.com/lolotam/POSPAY_NEW/pull/307) · [#309](https://github.com/lolotam/POSPAY_NEW/pull/309) · [#310](https://github.com/lolotam/POSPAY_NEW/pull/310) · [#311](https://github.com/lolotam/POSPAY_NEW/pull/311) · [#316](https://github.com/lolotam/POSPAY_NEW/pull/316) · [#317](https://github.com/lolotam/POSPAY_NEW/pull/317) · [#321](https://github.com/lolotam/POSPAY_NEW/pull/321) · [#322](https://github.com/lolotam/POSPAY_NEW/pull/322) · [#326](https://github.com/lolotam/POSPAY_NEW/pull/326) · [#328](https://github.com/lolotam/POSPAY_NEW/pull/328) · [#333](https://github.com/lolotam/POSPAY_NEW/pull/333)
