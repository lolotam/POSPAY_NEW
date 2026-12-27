# Station 3.4 — Split payment at the POS
> Scoped source for [PAY](../../modules/payments/README.md). Preserve clauses and exceptions. Dates, old status, draft numbers and suggested commands are local to this record. See [current evidence](../../management/PROJECT-STATUS.json).
Status: approved by the owner on 2026-12-10. Migration slot: `0149`.

One sale can be paid with several tenders (cash, card, KNET, gift cards) from the same POS payment screen. Each tender shows under its own method in the shift and in the reports.

## Owner decisions (2026-12-10)

| # | Decision |
|---|---|
| D1 | KNET is its own payment method: `knet` is added to the `payment_method` enum. |
| D2 | The sale stores `cash_tendered` and `change_amount` (`decimal(14,3)`, nullable). They are for audit and printing only. |
| D3 | Re-decided by the owner on 2026-12-10, replacing the first answer (a server-only proportional split). On a refund of a sale paid with several tenders, the **cashier chooses the split** and the server enforces it. The form is pre-filled with the proportional split, which the cashier can edit. Restoring a gift-card balance on a return stays in station 3.4b. |
| D4 | Owner decision, 2026-12-10 (option A, item 5 / P1-4 of the review of 2026-12-10): **part-paid returns**. On a return of a sale that was paid part in money and part on account (or paid on account only), the money that is paid back is `min(return total, sum still refundable across the money tenders)`. The rest of the return reduces what the customer still owes (the receivable of the sale); if the sale is already settled, the rest goes to the store credit of the customer. Cash that was never received is never paid back. A sale that was paid on account only becomes returnable: no money goes out and the whole amount is applied to the receivable or to the store credit. The screen of the sale and the return itself compute these numbers from one shared function over all the active payment rows, so the screen and the server always agree. The split the cashier chooses adds up to the money part, not to the whole return. A refund that the cashier sends to the store credit of the customer follows the same rules: only the money that was really paid becomes store credit, the unpaid part reduces the receivable. || D5 | Owner decision, 2026-12-10: **a sale with any active return can never be voided**. The void of such a sale is refused with the code `SALE_HAS_ACTIVE_RETURN` (409): the return already gave the money of the customer back (in money, in the store credit, or by taking the receivable of the sale down), and a void would give it back a second time. A mistake is fixed with another return, never with a void. Every screen that shows the void action says this in Arabic and in English, instead of showing the answer of the server. |

## What already exists

- `payments` already holds one row per tender (no unique constraint on `sale_id`).
- The shift engine `computeShiftKeptByMethod` (`src/lib/utils/pos-calculations.ts`) already works per payment row. Change is taken from cash only, and credit and online are kept out of the drawer.
- Voiding a sale already voids every payment row of that sale.
- The daily-sales report, the POS daily summary and the dashboard already group by `payments.method`.

## What is missing

- The cashier screen takes one method, and `createSaleSchema` has one `paymentMethod`. A sale paid with several tenders therefore needs extra calls that are not atomic.
- `sales-summary` reads only the method stored on the sale itself, so a sale's other tenders are left out.
- Refunds ignore how the sale was originally paid.
- The change given back is never stored.

## Scope

### 1. POS payment screen

Files: `src/components/pos/POSPaymentModal.tsx` and `src/app/c/[slug]/pos/page.tsx`.

- The cashier builds a list of tenders. For each one they pick a method and enter an amount, which defaults to what is still due.
- The screen updates "Remaining" and "Change" live. A tender can be removed before the sale is confirmed.
- Methods offered: cash, card, `knet`, gift card (one or more cards, each with its own balance check). Store credit keeps the existing `creditAmount` field and its rules.
- `online` is not a POS tender. Payment links stay on the sale page.
- A card or `knet` tender takes an optional reference, such as the terminal receipt number.
- Confirm is enabled only when nothing remains due, unless the existing credit or on-account rule allows a balance.
- Only cash can exceed the amount due. The excess is the change. Card, `knet` and gift-card tenders together may never exceed the amount due.
- Change and "add overpayment to customer credit" cannot both apply to one sale. A cash excess on a sale with no customer is change.
- Built with ui-sdk components, responsive on phone, tablet and desktop. Every string exists in both ar and en.
- The tender list keeps its order and is part of the idempotent request body (`src/lib/pos/checkout-intent.ts`).

### 2. Atomic create API

- `createSaleSchema` accepts `payments: [{ method, amount, reference?, giftCardId? }]`.
- The old single `paymentMethod` body keeps working and is mapped on the server to a list with one tender.
- The legacy POS at `src/app/(dashboard)/pos/page.tsx` keeps the single-method body and its UI does not change.

The server does everything inside the existing sale transaction, under the existing idempotency key:

- Validate each method with the recordable list (`online` is refused).
- Validate amounts as exact decimal text at the tenant currency's decimals, using `@/lib/money` and `toDbAmount`. No floats.
- Card, `knet` and gift-card tenders together must be at most the total.
- All tenders together must be at least the total, unless the credit or on-account rules allow a balance. This rule applies only to the new `payments[]` path. The back-office partial-sale flow is unchanged.
- Compute change as tenders minus total, taken from cash only.
- Insert one `payments` row per tender. The create path now writes `payments.reference`.
- Gift cards:
  - Several cards are allowed in one sale.
  - They are locked in a fixed order, by id, after the customer. This keeps the D2 deadlock test valid.
  - Balance checks use `compareMoney` instead of float tolerances.
- GL: the sale voucher keeps the AR line and gets one debit line per tender, posted to that tender's mode-of-payment account. The overpayment and advance rules, and the GL for gift-card items sold, are preserved.
- The method stored on the sale itself (`sales.paymentMethod`) is the method of the largest tender. Reports must not rely on it.

### 3. Change storage (D2)

- `sales.cash_tendered` and `sales.change_amount`: `decimal(14,3)`, nullable, written with `toDbAmount`.
- The cash payment row stays gross, meaning it holds the full cash handed over. The shift engine keeps deriving change exactly as today. The two new columns are for audit and printing only.
- `getDailySales` and the dashboard chart subtract change from cash, using the same rule as the shift engine.
- `GET /api/sales/[id]` returns the tenders, the cash tendered and the change. The POS receipt builder prints them.

### 4. KNET (D1)

- The migration adds only the enum value, with `ALTER TYPE ... ADD VALUE 'knet'`. It does not insert any `knet` rows in the same transaction.
- The `PaymentMethod` union and the recordable list (with its test) include `knet`.
- POS-profile validation and shift open/close validation accept `knet`.
- Card and `knet` lines reconcile in the shift.
- Every tenant gets a `modes_of_payment` row with `methodKey` `knet` mapped to the bank account. This is added to seeding and setup, and a backfill in app code covers existing tenants.
- GL posting has an explicit `knet` branch, so a KNET tender is never posted to the Cash fallback account.
- Every payment-method label map has `knet` in ar and en.

### 5. Shifts and reports

- The shift engine does not change. Tests cover a sale paid with cash, card and `knet`, with change, and check the expected amount per method.
- `sales-summary` groups by `payments.method`.
- `payment-collection` is GL-based and keeps counting POS collections through the sale voucher. It only needs per-method labels.

### 6. Refunds (D3, D4)

- The POS return screen shows each original tender with its net amount still refundable:
  - the original amount, minus change for cash, minus earlier refunds on that method;
  - voided rows are excluded;
  - only the tenders that carry money are shown: the store credit of the customer and the
    payments of a provider are not money of the drawer, so they are never paid back as money.
- The form is pre-filled with the proportional split of the refund total. Each share is rounded to 3 decimals and the remainder goes to the last tender. The cashier can edit any amount.
- The server enforces the split, with the original sale locked:
  - each tender's refund is at most that tender's net amount still refundable;
  - the split adds up exactly to the server-derived refund total, at 3 decimals;
  - a cash refund must fit the cash available in the shift's drawer, under the existing shift rules;
  - a `knet` or card refund is recorded only, because the refund on the terminal is done by hand.
- One negative `payments` row and one `refunds` row are written per method.
- The GL entries balance (debits equal credits).
- A return is refused if the payment rows of the original sale are inconsistent.
- The return method enum accepts `knet`.
- Restoring a gift-card balance on a return is station 3.4b.

#### 6.1 The return of a sale that was paid part in money and part on account (D4)

A sale can be paid part in money and part on account (the tender `credit` of the cashier,
which is not money), or on account only. The return of such a sale is planned by one shared
function over all the active payment rows of the original sale
(`computeReturnRefundPlan`, `src/lib/sales/tenders.ts`). The screen of the sale
(`GET /api/sales/[id]`) and the return itself (`POST /api/sales`) run it over the same basis,
so the screen and the server never disagree.

The basis of the plan:

- the payment rows of the original sale that are not voided;
- the overpayment of the sale that was credited to the credit of the customer;
- the refunds that were already made against the original sale;
- what the customer still owes on the original sale (its receivable, from the payments of
  the sale, the payment entries allocated to it and the journal entries reconciled with it).

The rules of the plan:

- The money that is paid back is `min(return total, sum still refundable across the money
  tenders)`. Cash that was never handed over is never paid back.
- The rest of the return (`return total - money`) is not money:
  - it reduces what the customer still owes on the sale, up to what is still owed;
  - what is left of it goes to the store credit of the customer. A sale that is settled
    owes nothing, so the whole rest goes to the store credit.
- A sale that was paid on account only is returnable: no money goes out and the whole
  amount is applied to the receivable of the sale, or to the store credit of the customer
  when the sale is settled.
- The split the cashier chooses adds up to the **money part**, not to the whole return.
  The server checks every share against what is left of its tender, and the sum against
  the money part.
- The cash of the money part still has to fit the drawer of the shift.

What is written:

- the money part: one negative `payments` row and one `refunds` row per method, as in D3;
- the part that goes to the store credit: the balance of the customer grows, a
  `customer_credit_transactions` row of type `refund` and a `refunds` row of method
  `credit` (the store credit is not money of the drawer, so the engine of the shift keeps
  it out of the drawer);
- the part that reduces what the customer owes: nothing in the money tables. It is the
  receivable of the sale that goes down, and the voucher of the return carries it.

The GL of the return (the debits equal the credits):

- the revenue and the tax of the returned goods are reversed (debit);
- the money part is credited on the account of the mode of payment of every tender
  (cash, bank, card, KNET);
- the part that reduces what the customer owes is credited on the receivable of the
  customer;
- the part that goes to the store credit is credited on the liability of the customer
  (customer advances).

The screen of the return shows the money part and the part that is not money (the part that
reduces what the customer owes, or the part that goes to the store credit), in Arabic and in
English.

The cashier can still send the whole refund to the store credit of the customer (the refund
method `credit`). The rules of this section are the rules of that path too: the part of the
return that was really paid becomes store credit, the part the customer never paid reduces what
the customer still owes on the sale (the receivable of the sale), and only what is left of it goes
to the store credit. The debt of the customer is never turned into spendable money. The classic
path (D3) is unchanged: a sale that was paid in money and whose whole refund comes out of that
money sends the whole refund to the credit of the customer, and the receivable of the sale is
credited with it, as it was before D4.

### 7. Void

The current behaviour stays. A test voids a sale with 3 payment rows. It checks that a row voided earlier keeps its timestamp and that no voucher is reversed twice.

**Decision D5 (owner, 2026-12-10):** a sale with any active return can never be voided. A return that was posted against the invoice already gave the money of the customer back, so a void would give it back a second time: the void is refused with `SALE_HAS_ACTIVE_RETURN` (409), and the invoice keeps its state, its money and its vouchers. A mistake is fixed with another return. The screens that show the void action (the list of the sales and the invoice) map that code to a clear message in Arabic and in English: the sale has an active return and cannot be voided, make a return instead.

## Tests

PGlite tests (`*.pglite.test.ts`) plus UI tests:

- Atomic create with 3 tenders and change.
- The create is refused for: card or `knet` over-tender, `online`, a zero or negative amount, a total not covered without credit, and change combined with overpayment-to-credit.
- Replaying with the same idempotency key adds no rows.
- **GL balance:** for every sale voucher, debits equal credits, and there is one debit line per tender on the right account (`knet` goes to bank).
- Several gift cards in one sale.
- Shift expected amount per method.
- `sales-summary`, daily-sales and the dashboard with change.
- Refunds:
  - the proportional pre-fill at 3 decimals puts the remainder on the last tender, and the shares add up exactly;
  - an over-cap amount on any tender is rejected;
  - a split that does not add up to the refund total is rejected;
  - a cash refund larger than the cash in the drawer is rejected;
  - a valid custom split is accepted;
  - the GL debits equal the credits.
- Void with 3 rows.
- UI: tender list, remaining amount, change, and the receipt.

Gates: `tsc --noEmit`, `eslint`, `validate:migrations`, `jest --ci`.

## Out of scope

- Payment links or `online` inside the POS.
- An integrated card terminal.
- Any currency other than the company currency.
- Station 3.4b: restoring a gift-card balance on a return.
