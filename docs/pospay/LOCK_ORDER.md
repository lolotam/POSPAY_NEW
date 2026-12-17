# Row-lock order

One global order for the row locks and the transaction-scoped advisory locks of a
request. Every path that locks more than one of these rows takes them in this order,
so two requests that share rows meet on them in the same order and never on two locks
in the opposite order (PostgreSQL answers that with `40P01`).

Verified against the code on 2026-12-17. The comment beside `loadSimpleKinds`
(`src/lib/validation/tenant-references.ts`) carries the same order.

## The order

1. `pos_opening_entries` — the row of the shift, when the request writes cash.
2. The POS branch-bills advisory lock — `pg_advisory_xact_lock('pos_open_table_bills', …)`,
   one per branch, taken in the order of the branch ids
   (`src/lib/pos/open-table-bills.ts:117`).
3. `restaurant_orders`, `sales_orders` — the order a table bill or a sales order belongs to.
4. `work_orders`.
5. `sales` — the invoice a request voids, pays, returns or cancels.
6. `users`.
7. `customers`.
8. `gift_cards`, `items` and stock — the rows a sale moves.
9. The document-number counter advisory lock — `nextCounterNumber`
   (`src/lib/db/document-number.ts:136`) — and then the writes themselves.

A feature advisory lock that guards no row of this chain is taken before the first
row of the chain it belongs to: the booking key of
`src/lib/appointments/booking/transaction.ts:20` comes before the `users` of the staff.

## Why

- **The invoice before its customer.** Every writer of an invoice locks the row of the
  sale and only then the row of its customer, so a request that took the customers
  first met those writers on the two rows in the opposite order.
- **The users before the customers.** A booking takes the users of its actor and staff
  with `FOR NO KEY UPDATE` and only then the customer.
- **The counter after the customers.** An invoice writer takes the number of the
  document after the customer it names; a path that took the counter first met the
  invoice writer on the counter and on the customer in the opposite order
  (`src/__tests__/deadlock/f1-invoice-customer-order.pg.test.ts`).
- **The shift row and the branch-bills lock first.** They decide the whole set of rows
  a POS request may write, so no row of that set is locked before them.

## Verified paths

| Path | Order it takes |
|---|---|
| `POST /api/sales` | shift `sales/route.ts:1136` → branch bills `:1616`, `:1624` → work_order `:2226` → sale `:2514` (return origin) → customers `:2373` → gift_cards `:3203` → counter `:3328` → insert `:3336` |
| `PUT /api/sales/[id]` (void) | branch bills `sales/[id]/route.ts:764` → restaurant_orders `:781` → sales_orders `:796` → sale `:807` → customers `:817` → customers again `:868` → gift_cards `:899` → stock `:1022` |
| `POST /api/sales/[id]/payments` | shift `branches/operations.ts:750` → branch bills `payments/route.ts:628` → sale `:652` → customers `:891` |
| `lockInvoiceExposure` | sale `customers/credit-limit.ts:170` → customers `:173` |
| `PUT /api/work-orders/[id]` (cancel) | estimates `work-orders/[id]/route.ts:379` → work_order `:388` → sale `tenant-references.ts:524` → users `:535` → customers `:546` → sale again `commissions/cancellation.ts:49` → payments `:73` → customers again `accounting/void-sale-credit.ts:36` → stock `work-orders/[id]/route.ts:916` |
| `loadSimpleKinds` | estimates `tenant-references.ts:479` → work_order `:504` → sale `:524` → users `:535` → customers `:546` |
| Booking create | booking key `booking/transaction.ts:20` → users `:8` → customers `booking/create.ts:122` |
| Booking change | booking key `booking/transaction.ts:20` → users `:8` (no customer lock) |
| Layaway complete | layaway `layaways/[id]/complete/route.ts:100` → customers `:507` → counter `:518` → items `:603` |
| Gift card redeem | sale `gift-cards/[id]/redeem/route.ts:149` (key share) → gift_cards `:162` |
| Shift close | shift `pos-opening-entries/[id]/close/route.ts:145` → branch bills `:169` → users `:227` |
| Held sale | shift `held-sales/[id]/route.ts:227` (share) → branch bills `:297` → held_sales `:308` |
| Payment entry cancel | payment_entries `accounting/payment-entries/[id]/cancel/route.ts:46` → branch bills `:98` → sale `credit-limit.ts:170` → customers `:173` |

## Violations

Not fixed here; they are listed so a later station can close them.

| Path | Order it takes | Meets in the opposite order |
|---|---|---|
| `POST /api/work-orders/[id]/invoice` | work_order `invoice/route.ts:108` → customers `:222` → **shift** `:446` → counter `:587` | `POST /api/sales` (shift `sales/route.ts:1136` → customers `:2373`) |
| `PUT /api/work-orders/[id]` (cancel, no stored `saleId`, invoice outside the branch scope) | work_order `:388` → **customers** `tenant-references.ts:546` → **sale** `commissions/cancellation.ts:49` | `PUT /api/sales/[id]` (sale `:807` → customers `:817`) |
