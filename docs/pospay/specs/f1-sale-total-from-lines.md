# F1: the sale route computes the sale total itself
> Scoped source for [SALE](../../modules/sales/README.md). Preserve clauses and exceptions. Dates, old status, draft numbers and suggested commands are local to this record. See [current evidence](../../management/PROJECT-STATUS.json).
Follow-up F1 of `docs/pospay/specs/money-3dp/follow-ups.md`; requirement FR-013 of
`docs/pospay/specs/money-3dp/spec.md` ("a document total MUST equal the sum of its stored line
amounts").

Owner decisions, 2026-12-04 (all on cards, recommended option each time):

1. The server computes the total, stores its own value and refuses a request whose total differs.
2. The document discount stays on the sale header (`sales.discount_amount`); it is not written into
   `sale_items`. No migration.
3. The server derives the loyalty redemption value itself; the tip comes from the request.

## Problem

`POST /api/sales` writes `sales.total` straight from the request body (`total`). Nothing checks it
against the lines it stores, so a client can store any total. The subtotal is checked only within
0.05.

## Callers

| Caller | Live | Sale or return | Sends `taxBreakdown` | Total it sends |
|---|---|---|---|---|
| `src/app/c/[slug]/pos/page.tsx` (`completeSale`) | yes | both | when the cart has tax | `max(0, subtotal − discount + exclusive tax − loyalty value + tip)` |
| `src/app/(dashboard)/pos/page.tsx` | no: the `(dashboard)` layout always redirects | both | no | — |
| `src/app/(dashboard)/sales/[id]/page.tsx` | no: same layout | sale | no | — |

The rule below reproduces the live caller exactly. Returns are out of scope: the return branch
already computes its own total from the original sale.

## The rule (sales only, `isReturn` false)

All amounts are exact decimal text through `@/lib/money`, rounded at the tenant currency's decimals.

```
linesSum      = Σ cart line totals computed by the server (quantity × unit price − line discount)
exclusiveTax  = Σ amounts of the stored tax breakdown whose includedInPrice is false
loyaltyValue  = loyaltyPointsRedeemed × program conversion factor × customer tier redeem rate
tip           = tipAmount (≥ 0, default 0)
serverTotal   = max(0, linesSum − discount + exclusiveTax − loyaltyValue + tip)
```

- **Subtotal.** The client subtotal must equal `linesSum` exactly; the 0.05 tolerance goes. The POS
  computes its subtotal with the same money module from the same line totals, so a valid cart
  matches. `sales.subtotal` stores `linesSum`.
- **Stored breakdown.** It is the request's `taxBreakdown` when sent, otherwise the server
  recalculation (`recalculateDocumentTax`), as today. `sales.tax_amount` stores the request's `tax`
  (validated within the 0.50 tolerance against the breakdown or server recalculation until F2), while
  the computed total (`computePosExclusiveTax` in `src/lib/pos/cart-money.ts`) uses the stored
  breakdown. The GL tax lines use the stored breakdown when present, and fall back to the request's
  `tax` (posted to `defaultTaxAccountId`) when no breakdown exists.
- **Tax-exempt customer.** The POS sends no breakdown and a zero tax. The server recalculation now
  passes `taxExempt` from the customer row, so it also gives zero tax. Today it ignores the flag and
  can store a breakdown the customer never paid.
- **Loyalty.** Only when `loyaltyPointsRedeemed > 0`. The request is refused (400) when:
  - no customer is given;
  - there is no active loyalty program;
  - the customer has fewer points than requested.

  The tier is the customer's `loyaltyTier` (default `bronze`); an active tier row of that name
  supplies the redeem rate, otherwise the rate is 1, as in the POS. The product is computed exactly
  and rounded once (half-up), so a cart where the POS's float product lands on a half-way digit
  could differ by one minor unit. That is accepted: the server value is the correct one.
- **Comparison.** `compareMoney(serverTotal, total, currency) !== 0` gives 400
  `Cart total mismatch. Please refresh and try again.` and nothing is written.
- **What is stored.** `serverTotal` replaces `finalTotal` everywhere it is used: the header, the
  payment split, the status, the loyalty points earned and the GL posting. For an accepted request
  this is the value the client sent, so ledger behaviour does not change.

## Out of scope (follow-ups)

- F2: the POS taxes the discounted line, the server recalculation taxes the undiscounted line.
  The total uses the stored breakdown, so F2 does not block this rule; the 0.50 tax tolerances stay.
- The tip is part of the total but has no column of its own, and no GL line separates it from
  revenue.
- Per-line distribution of the document discount (FR-013's "shared discount distributed so the parts
  sum to the whole") needs a column and a change to returns.
- Points can still be spent between the pre-check and the transaction. The transaction keeps its
  `min(requested, current)` guard, so the stored total can then include a loyalty value for points
  that were not all deducted. That race existed before this change.

## Tests (PGlite, `src/app/api/__tests__/money-sales.pglite.test.ts`)

- The existing F1 test (lines sum to 12.239, the client sends 12.240) flips: it now expects 400 and
  no sale, sale line, payment or GL row.
- Cases that are accepted, with the stored total:
  - a document discount with an exclusive tax;
  - a mixed inclusive and exclusive cart;
  - loyalty points;
  - a tip;
  - a total floored at zero;
  - a tax-exempt customer with a taxable item.
- Cases that are refused:
  - a total one minor unit off;
  - a subtotal one minor unit off;
  - more points than the customer holds;
  - points with no active program;
  - a negative `taxBreakdown` amount;
  - `tax` differing by more than 0.50 from the breakdown or server recalculation (including with a
    tax-exempt customer or no tax template and no breakdown);
  - amounts with more decimals than the currency allows (`tipAmount`, `discount`,
    `cartItems[].discount`, `taxBreakdown[].amount`);
  - a sale line with no `itemId` or an `itemId` outside the tenant.

## Done when

- The four gates pass.
- The PR body states that the hold on F1 was lifted by the owner directly.
