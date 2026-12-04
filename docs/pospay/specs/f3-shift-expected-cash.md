# F3: shift expected cash counts the money actually kept

Follow-up F3 of `docs/pospay/specs/money-3dp/follow-ups.md`.

Owner decision, 2026-12-05 (card, recommended option): expected cash per payment method is the money
actually kept in the drawer.

## Problem

Two places compute a shift's expected amounts, and they disagree.

**The close route** (`src/app/api/pos-opening-entries/[id]/close/route.ts`):

- It counts each sale twice: once from the sale header (`sales.total` under `sales.payment_method`)
  and again from every payment row of the same sale.
- It counts the cash the customer handed over, including the change given back.
- It turns a cash refund row (negative) into money in.
- It counts voided sales.
- It counts an unpaid or partly paid sale at its full total.
- It refuses to close any shift with a sale whose method is not among the opening balances, such as
  a sale on credit: "Transaction count mismatch".

**The shift screen** (`GET /api/pos-opening-entries/[id]`, shown by `ShiftCloseModal`):

- It counts sale headers only, at full total.
- It counts returns under `cash` whatever the refund method.
- It counts voided sales.

## The rule

All arithmetic is exact decimal text through `@/lib/money`, at the tenant currency's decimals.

For each payment method `m`:

```
expected(m) = opening(m) + Σ kept(sale, m)   over the shift's sales whose status is not 'void'
```

`kept(sale, m)` is worked out per sale:

- **The sale has payment rows.** Add every row of method `m`:
  - a refund row is already negative, so it is added as stored;
  - a later payment row (`/api/sales/[id]/payments`) is added too.

  For a non-return sale, the change handed back is then subtracted from `cash`:

  ```
  change = max(0, Σ payment rows of the sale − sales.total − overpayment credited to the customer)
  ```

  The credited overpayment is the `customer_credit_transactions` row of type `overpayment` that
  references the sale. That cash stays in the drawer.
- **The sale has no payment rows** (data written by other routes or before payment rows existed).
  - A non-return sale adds `sales.paid_amount` once under `sales.payment_method`.
  - A return adds nothing: a cash or card refund always writes a payment row, so a return without one
    was refunded to store credit.

Store credit (`credit`) is not money in the drawer: payment rows and header amounts of method `credit`
are ignored, so its expected amount is its opening amount.

The shift screen and the close route use the same pure function, so the figure the cashier sees is
the figure stored at close.

The close no longer refuses a shift because a sale's method has no opening balance. Methods without an
opening balance are not reconciled, as before. The transaction count is the number of the shift's
non-void sales, each counted once.

Shifts that are already closed keep their stored figures; nothing is recomputed.

## Before and after on one shift

The scenario is `src/app/api/__tests__/shift-expected-cash.pglite.test.ts`, KWD, opening cash 10.000
and card 0.000. The "before" figures were recorded by running that test on `8ec9954`, before this
change.

| # | Step | Kept in the drawer (after) |
|---|---|---|
| 1 | Cash sale 5.000 | cash +5.000 |
| 2 | Cash sale 3.250, tendered 5.000, change 1.750 | cash +3.250 |
| 3 | Cash sale 2.000, tendered 3.000, 1.000 credited to the customer | cash +3.000 |
| 4 | Sale 4.000: 1.500 store credit + 2.500 cash | cash +2.500 |
| 5 | Card sale 6.125 | card +6.125 |
| 6 | Sale on credit 7.000 | — |
| 7 | Sale 8.000, 3.000 paid in cash | cash +3.000 |
| 8 | Later card payment 2.000 on sale 7 | card +2.000 |
| 9 | Cash refund of sale 1 | cash −5.000 |
| 10 | Store-credit refund of one line of sale 5 | — |
| 11 | Cash sale 1.111, then voided | — |

| Figure | Before | After |
|---|---|---|
| Shift screen, cash | 26.236 | 21.750 |
| Shift screen, card | 6.125 | 8.125 |
| Shift screen, credit | 7.000 | 0.000 |
| Close | 400: "Net sales mismatch", "Transaction count mismatch: 9 vs 10" | 200; expected cash 21.750, card 8.125 |

## Out of scope (follow-ups)

- The sale's GL posting debits cash with the amount tendered, change included (`postSaleToGL`
  `amountPaid`).
- A later payment has no shift of its own. It counts in the shift of the sale it pays, even when it
  was taken in another shift.
- POS returns are refused: the POS sends a negative subtotal and total, and the schema has
  `.min(0)`. This is pinned in the scenario test and given to the group C session as an urgent task.

## Tests

- The scenario test flips to the "after" figures for both the shift screen and the close, and
  asserts the stored `pos_closing_reconciliation.expected_amount` values.
- Unit tests of the pure function cover each rule:
  - change;
  - credited overpayment;
  - refund rows;
  - void;
  - a header-only sale and a header-only return;
  - a method without an opening balance;
  - a later payment.
- The existing shift tests in `money-reports.pglite.test.ts` keep passing: they use header-only sales.
