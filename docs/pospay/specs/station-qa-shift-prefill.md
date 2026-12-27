# Station QA — POS cash shifts and payment prefills
> Scoped source for [POS](../../modules/register/README.md). Preserve clauses and exceptions. Dates, old status, draft numbers and suggested commands are local to this record. See [current evidence](../../management/PROJECT-STATUS.json).
Stage 2 draft. Evidence baseline: `622801b9`, the supplied worktree and its locally tracked `pospay/main`. Proposed work only. No migration required.

## Goal

Every POS sale that receives cash must belong to the cashier’s open register shift. Every amount offered for collection must reflect what the customer still owes. Receipts and opening balances must use the selected language and company currency.

## Current behaviour

1. **Cash and shifts.** `src/app/api/sales/route.ts:552–609` accepts an opening-entry ID or finds the cashier’s open shift, then resolves its register and warehouse. At `:1017–1048`, split checkout checks for a `cash` method and legacy checkout checks for explicit `paymentMethod === 'cash'` with positive `amountPaid`. Two gaps matter. A branch with no non-cancelled shift history passes with `shiftId: null`, and an omitted legacy method can ultimately be recorded as cash. The later branch lookup also reads without a row lock. (`src/lib/pos/open-shift.ts:66–82,88–106,167–187`; `src/app/api/sales/route.ts:2677–2691`.)

   Opening a shift checks register assignment, resolves the branch and records the cashier, profile and branch. The current-shift GET filters by cashier, open status and branch scope. Close locks the opening row. `shift-drawer-cash.ts` reads an **identified** drawer for reconciliation and refund capacity. (`src/app/api/pos-opening-entries/route.ts:40–53,193–200,227–235,275–310`; `[id]/close/route.ts:78–111`; `src/lib/pos/shift-drawer-cash.ts:105–115,239–256`.) Tenant POS already presents **Open shift** before checkout. Both POS clients send an optional shift ID. (`src/app/c/[slug]/pos/page.tsx:2175–2176,2788–2810`; `src/app/(dashboard)/pos/page.tsx:383–388,1162–1163`.)

2. **Link maximum and Add Payment.** Link POST already defaults to `saleOutstanding` and rejects amounts above it. Its allocation read uses session scope, whereas sale detail and payments GET read the authorised invoice’s full allocation basis. **Inference:** a collection in another branch can make the link cap too high. Provider settlement also rechecks outstanding. (`src/app/api/sales/[id]/payment-link/route.ts:136–197`; sibling `route.ts:113–128,175,300`; `payments/route.ts:141–154,197–198`; `src/lib/sales/outstanding.ts:356–357`; `src/lib/payments/gateways/tenant-sale-payment.ts:312–326`.)

   Both sales-list dialogs already open with `data.balanceDue`, although credit adjustments use floats and list summaries subtract header paid. The invoice’s **Add Payment** action instead passes `total - computedTotalPaid` to payment-entry creation, which consumes the query amount. Tenant detail re-exports that invoice. (`src/app/c/[slug]/sales/page.tsx:177–191,261–266,439,573`; `src/app/(dashboard)/sales/page.tsx:182–185,255–260,439,542`; `src/app/(dashboard)/sales/[id]/page.tsx:438–450,865–869,936–942`; tenant `[id]/page.tsx:1`; `src/app/c/[slug]/accounting/payment-entries/new/page.tsx:135–136,203–215`.) `OnlinePaymentLink` receives its maximum as a label and submits a blank amount by omission. Repository search found only its test mounting it. The generic `PaymentModal` likewise contains header subtraction but has no identified sales caller. (`src/components/sales/OnlinePaymentLink.tsx:60–67,126–129,226–235`; its test `:74`; `src/components/modals/PaymentModal.tsx:88–109`.)

3. **Receipt date.** Tenant POS prints the browser-default `toLocaleString()` inside correctly directed receipt HTML. `ReceiptTemplate` hardcodes `en-US` for both layouts. The activity log demonstrates the app’s locale-aware `useFormatter().dateTime` pattern. (`src/app/c/[slug]/pos/page.tsx:2713–2719`; `src/components/print/templates/ReceiptTemplate.tsx:82–89,131,248`; `src/app/c/[slug]/activity-log/page.tsx:96,422`.)

4. **Split cash.** `addTender` copies `activeRemainingText`, which excludes the last line so that line can be edited. Appending must include that line. `balanceDueText` already includes all tenders and applied credit and clamps at zero. (`src/components/pos/POSPaymentModal.tsx:187–203,244–253,365–384`.)

5. **Opening currency.** The opening field already renders the company currency **code**, a currency-specific placeholder and step. Dollar icons remain on some methods and the fallback. Input currently passes through `parseFloat`. The company hook exposes `currencySymbol` and `fCurrency`. (`src/components/pos/ShiftOpenModal.tsx:53–63,152–155,276–301`; `src/hooks/useCurrency.ts:40–45,61–74`.)

## Required behaviour

- In the sale transaction, derive cash from the tenders actually posted, including the legacy cash default. For any positive cash receipt, lock and validate the opening row before financial writes. Match tenant, cashier, register and resolved branch, then persist its ID on the sale. First-ever shifts follow the same rule. Preserve held-cart conflict precedence. Never substitute another register for an explicitly named one. (`src/app/api/sales/route.ts:594–609,815–835,1003–1048,2492`.)
- On definitive shift refusal, both POS clients retain the cart and tenders, refresh shift state and offer **Open shift**. After opening, the cashier reconfirms. For later `POST /sales/[id]/payments`, **keep the existing back-office collection rule**. It posts against the original invoice and branch, and the drawer reads payments through the original sale. Requiring today’s shift alone would imply attribution the write does not make. (`src/app/api/sales/[id]/payments/route.ts:345,386,574–585,641`; `src/lib/pos/shift-drawer-cash.ts:105–149`.)
- Use one authorised invoice balance for link default, maximum, action availability, payment-entry prefill and dialog reset. Recheck at submission. Preserve parental sale visibility and disclose no other branch’s payment rows. Return exact decimal text for existing string-valued balance fields. Disable collection at zero and allow `0.001` KWD. Use `src/lib/money` throughout changed calculations.
- Use the app date formatter on the original sale timestamp in both print paths. Append a tender with `balanceDueText` once, preserving edits, first-line defaults and cash change. Show the company currency symbol beside an editable decimal string, using `fCurrency` for formatted amounts and currency-neutral method icons. Accept existing numeric opening-balance clients alongside exact text. (`src/lib/validation/schemas/pos.ts:11–19`; `src/app/api/pos-opening-entries/route.ts:314–320`.)

## Files to change

- Shift guard, sale POST and both POS pages cited above. Reuse the opening/closing resolver and drawer reader.
- Link POST, sale detail/payments GET balance serialization, invoice action, payment-entry prefill, both sales-list dialogs and `OnlinePaymentLink`. Keep `outstanding.ts` as the calculation authority.
- `ReceiptTemplate.tsx`, `POSPaymentModal.tsx`, `ShiftOpenModal.tsx`, opening-balance validation and POST. Use ui-sdk for touched controls under `AGENTS.md:17–22`. Add paired strings in `messages/{ar,en}/posCheckout.json` and the existing `common.json` online-payment namespace.

## API/error contract

| Condition | HTTP and stable field | English / Arabic UI text |
|---|---|---|
| Positive cash, no matching open shift | `400 code=OPEN_SHIFT_REQUIRED` | Open a shift on this register to accept cash. / افتح وردية على نقطة البيع دي علشان تستلم نقدي. |
| Named shift closed | `409 reason=SHIFT_NOT_OPEN` | This shift has closed. Open a shift to continue. / الوردية دي اتقفلت. افتح وردية علشان تكمّل. |
| Link exceeds current due | `400 code=AMOUNT_OVER_OUTSTANDING`, decimal `outstanding` | Maximum payment is {amount}. / أقصى مبلغ للدفع هو {amount}. |
| Void, return or settled invoice | `400 code=SALE_NOT_PAYABLE` | This invoice cannot receive an online payment. / لا يمكن تحصيل دفعة إلكترونية لهذه الفاتورة. |
| Invalid link amount | `400 code=INVALID_AMOUNT` | Enter a valid positive amount. / أدخل مبلغًا صحيحًا أكبر من صفر. |

Keep existing access refusals, hidden-sale `404` and held-cart `409`. (`src/lib/branches/operations.ts:329–333`; `src/app/api/sales/route.ts:1003–1010,3784`; link POST `:140–197`.)

## Edge cases and tests

| Named test | Acceptance |
|---|---|
| `cash_requires_matching_open_shift` — PGlite | First-use branch, closed/cancelled shift, wrong cashier/register/branch, legacy omitted method, and card-dominant split with `0.001` cash. Refusals leave no sale, stock, tender or GL effects. Valid cash binds the exact shift. |
| `close_and_checkout_serialize` — PGlite | Exercise both orderings. Close-first refuses. Sale-first includes cash once in close. A committed idempotent replay after close returns the original result. An unknown network result retries the same body/key before starting another attempt. POS already retains pending attempts (`tenant POS:854–894,2452–2465`; `public/sw.js:2`). |
| `no_cash_and_returns` — PGlite | Card-only and on-account sales pass the cash guard. A zero cash placeholder is omitted by the UI; explicit zero split rows retain positive-amount validation. Refunds retain drawer limits; active-return voids retain `SALE_HAS_ACTIVE_RETURN`. (`src/lib/validation/schemas/sales.ts:87–91`; sale POST `:3174–3200`; sale detail `:826`.) |
| `collection_uses_real_due` — PGlite + UI | `10.000` invoice, `3.000` paid, `2.000` return applied to debt gives `5.000` everywhere. Test cash-refunded and voided returns, legacy header-only/mixed rows, payment-entry/journal allocations, cross-branch collection, zero due and one-fils excess. Verify later cash collection without a POS shift. (`outstanding.ts:416–435,737–747,799–852,877–896`.) |
| `append_cash_uses_all_lines` | `10.000` less `4.125` card and `1.000` credit defaults to `4.875`. Covered or overpaid defaults to `0.000`. Editing cash still permits change. |
| `receipt_locale_and_opening_currency` | Arabic UI on English browser and reverse, both receipt layouts, KWD symbol and `0.001` entry, second company currency, RTL and no overlap at 390/820/1024/1440 px. |

## OWNER DECISIONS NEEDED

**Shared sale-create endpoint.** POS and back-office invoice creation share `POST /api/sales` and `createSales`; the legacy request has no trusted channel discriminator (`src/app/api/sales/route.ts:384`; `src/lib/validation/schemas/sales.ts:110–149`; dashboard invoice `:342–349`).

1. **Recommended:** require a shift for positive cash received at sale creation through this endpoint. Back-office users can create an unpaid invoice and collect later.
2. If simultaneous back-office cash creation must remain shift-free, authorise a distinct back-office creation capability. An optional client flag would let POS callers bypass enforcement.

## Plan and done criteria

1. Resolve the shared-endpoint decision and run the money-station plan critique.
2. Implement the locked cash guard, error mapping and checkout recovery.
3. Align link and Add Payment reads, prefills and decimal comparisons.
4. Correct tender append, receipt formatting and opening-balance input.
5. Have the independent test writer cover the matrix. Require PGlite for DB paths, the four stage-6 gates, review and debate before completion (`docs/pospay/PIPELINE.md:15–21,29–38,103–108,185–187`).

## Out of scope

Historical drawer reassignment, new offline sales, provider changes, new payment-link placement, refund-policy changes and per-branch switches.
## Stage 3 critique (Codex astra 6.2, one round) — accepted changes

1. **Payment-entry submit can overpay a settled invoice.** Draft creation checks the client-sent balance; submit locks the entry and adds to `sales.paidAmount` without re-reading the live balance, so two 5.000 drafts can both post against one 5.000 debt. In scope: lock the sales in a fixed order, sum each sale's allocations, recompute `saleOutstanding` before posting; refuse the second draft with no GL effect. (`src/app/api/accounting/payment-entries/route.ts:173-193`, `[id]/submit/route.ts:43-55,77-103`, `src/lib/accounting/payment-entry.ts:253-264,280-289`.)
2. **Manual payment-link check reads branch-scoped allocations** while auto-settlement reads company scope. After the invoice is authorised, read total allocations at company scope in both link creation and settlement; test manual check and webhook for the same case. (`payment-link/route.ts:140-150`, `tenant-sale-payment.ts:285-289,309-329`.)
3. **Later cash collection bypasses the shift in two steps** (shift-free invoice, then cash collect; or collect after the original shift closed). Behaviour follows owner decision B below; test both paths. (`src/app/api/sales/[id]/payments/route.ts:606-622`, `shift-drawer-cash.ts:115-145`, `close/route.ts:299-314,342-349`.)
4. **Lock placement:** take the lock the guard needs (`FOR SHARE` vs close's `FOR UPDATE`) on the first read, not as a late upgrade; keep held-cart conflict precedence. Concurrency test uses two real PostgreSQL connections; PGlite covers only the two orderings. (`sales/route.ts:552-603,1003-1037`, `branches/operations.ts:311`, `close/route.ts:75-89`.)
5. **Balance in lists and the payment-entry form:** the sales list GET returns each visible invoice's aggregated balance; both lists use it for the button and display (including `partial` and 0.001 due; drop the `> 0.01` display guards). The payment-entry form updates the received amount and the allocation together when it fetches a fresher balance. (`sales/route.ts:234-244,272-275`, both `sales/page.tsx:437-439,458`, `payment-entries/new/page.tsx:174,196-215`, `(dashboard)/sales/[id]/page.tsx:1096,1304`.)

Non-blocking, also in scope: resolve the default payment method before computing `cashTendered`/change (test 12.000 on 10.000 with method omitted; `sales/route.ts:1574-1586,2687-2691`); resuming payment after opening a shift must keep the saved split and credit (`c/[slug]/pos/page.tsx:2382-2396`); `OnlinePaymentLink` shows text by error code, not `payload.error`.

**Arabic strings (Modern Standard Arabic, replace the table above):**
- OPEN_SHIFT_REQUIRED: افتح وردية على جهاز نقطة البيع هذا لتحصيل المدفوعات النقدية.
- SHIFT_NOT_OPEN: أُغلقت هذه الوردية. افتح وردية للمتابعة.
- AMOUNT_OVER_OUTSTANDING: الحد الأقصى لمبلغ الدفع هو {amount}.
- SALE_NOT_PAYABLE: لا يمكن تحصيل دفعة إلكترونية لهذه الفاتورة.
- INVALID_AMOUNT: أدخل مبلغًا صالحًا أكبر من صفر.

## Owner decisions (decided 2026-12-11, owner via PM: recommended on both)

- **A.** Any positive cash at sale creation through `POST /api/sales` requires the cashier's open shift. The back office creates the sale unpaid and collects later.
- **B.** Later cash collection (`POST /sales/[id]/payments`) is refused unless the collector has an open shift; that cash counts in the collector's current drawer.

### Consequence of B: migration

`payments` has no shift column (`src/lib/db/schema.ts:2696`); the drawer reaches payments only through `sale.posOpeningEntryId` (`src/lib/pos/shift-drawer-cash.ts:105-145`). Add nullable `payments.pos_opening_entry_id uuid` (tenant-scoped FK to `pos_opening_entries`), set on every new cash payment row (at sale creation = the sale's shift; on later collection = the collector's shift). Drawer reads: a payment counts in shift S when `payment.pos_opening_entry_id = S`, or, for legacy rows where it is NULL, when its sale belongs to S (today's rule). No backfill. Close, refund capacity and reconciliation use the same reader. Tests: later collection lands in the collector's drawer and not the original closed shift; legacy NULL rows unchanged; non-cash later payments are not shift-gated.
