# Row-lock order

One global order for the row locks and the transaction-scoped advisory locks of a
request. Every path that locks more than one of these rows takes them in this order,
so two requests that share rows meet on them in the same order and never on two locks
in the opposite order (PostgreSQL answers that with `40P01`).

Verified against the code on 2026-12-18. The comment beside `loadSimpleKinds`
(`src/lib/validation/tenant-references.ts`) carries the same order.

## The order

1. `pos_opening_entries` — the row of the shift, when the request writes cash.
2. The POS branch-bills advisory lock — `pg_advisory_xact_lock('pos_open_table_bills', …)`,
   one per branch, taken in the order of the branch ids
   (`src/lib/pos/open-table-bills.ts:117`).
3. The salon service-deposit advisory lock, keyed by (tenant, appointment) (salon 4.11; its
   apply-at-checkout step takes it here).
4. `restaurant_orders`, `sales_orders` — the order a table bill or a sales order belongs to.
5. `work_orders`.
6. `sales` — the invoice a request voids, pays, returns or cancels.
7. `users`.
8. `customers`.
9. `gift_cards`.
10. The document-number counter advisory lock — `nextCounterNumber`
   (`src/lib/db/document-number.ts:278`), whose lock is taken in `incrementCounter`
   (`src/lib/db/document-number.ts:226`).
11. `items` / `warehouse_stock`, and then the writes themselves.

Every series of documents has a counter key of its own — `'INV'` and `'RTN'` for the
invoices and the returns, `'WO'` for the work orders — so two requests that number
different kinds of documents never meet on one counter.

A feature advisory lock that guards no row of this chain is taken before the first
row of the chain it belongs to: the booking key of
`src/lib/appointments/booking/transaction.ts:20` comes before the `users` of the staff.

A booking transaction runs `setBookingLockTimeout` (`SET LOCAL lock_timeout = '5s'`) before
its first lock, so a wait on any lock of this chain ends with `55P03` after 5 seconds.

## Why

- **The invoice before its customer.** Every writer of an invoice locks the row of the
  sale and only then the row of its customer, so a request that took the customers
  first met those writers on the two rows in the opposite order.
- **The users before the customers.** A booking takes the users of its actor and staff
  with `FOR NO KEY UPDATE` and only then the customer.
- **The counter after the customers and the gift cards.** An invoice writer takes the
  number of the document after the customer it names; a path that took the counter
  first met the invoice writer on the counter and on the customer in the opposite
  order (`src/__tests__/deadlock/f1-invoice-customer-order.pg.test.ts`).
- **The shift row and the branch-bills lock first.** They decide the whole set of rows
  a POS request may write, so no row of that set is locked before them.

## Verified paths

| Path | Order it takes |
|---|---|
| `POST /api/sales` | shift `sales/route.ts:1136` → branch bills `:1616`, `:1624` → work_order `:2226` → sale `:2514` (return origin) → customers `:2373` → gift_cards `:3203` → counter `:3328` → insert `:3336` |
| `PUT /api/sales/[id]` (void) | branch bills `sales/[id]/route.ts:764` → restaurant_orders `:781` → sales_orders `:796` → sale `:807` → customers `:817` → customers again `:868` → gift_cards `:899` → stock `:1022` |
| `POST /api/sales/[id]/payments` | shift `branches/operations.ts:750` → branch bills `payments/route.ts:628` → sale `:652` → customers `:891` |
| `lockInvoiceExposure` | sale `customers/credit-limit.ts:170` → customers `:173` |
| `PUT /api/work-orders/[id]` (cancel) | estimates `work-orders/[id]/route.ts:379` → work_order `:388` → sale `tenant-references.ts:563` → users `:574` → customers `:585` → sale again `commissions/cancellation.ts:49` → payments `:73` → customers again `accounting/void-sale-credit.ts:36` → stock `work-orders/[id]/route.ts:926` |
| `loadSimpleKinds` | estimates `tenant-references.ts:518` → work_order `:543` → sale `:563` → users `:574` → customers `:585` → vehicle `:596` → costCenter `:607` → serviceType `:618` → item `:629` → insuranceCompany `:640` → estimateTemplate `:678` → warehouse `:696` → branch `:707` → appointment `:725` |
| Booking create | booking key `booking/transaction.ts:20` → users `:8` → customers `booking/create.ts:122` |
| Booking change | booking key `booking/transaction.ts:20` → users `:8` (no customer lock) |
| Layaway complete | layaway `layaways/[id]/complete/route.ts:100` → customers `:507` → counter `:518` → warehouse_stock `:603` |
| Gift card redeem | sale `gift-cards/[id]/redeem/route.ts:149` (key share) → gift_cards `:162` |
| Shift close | shift `pos-opening-entries/[id]/close/route.ts:145` → branch bills `:169` → users `:227` |
| Held sale | shift `held-sales/[id]/route.ts:227` (share) → branch bills `:297` → held_sales `:308` |
| Payment entry cancel | payment_entries `accounting/payment-entries/[id]/cancel/route.ts:46` → branch bills `:98` → sale `credit-limit.ts:170` → customers `:173` |

## Violations

Not fixed here; they are listed so a later station can close them.

| Path | Order it takes | Meets in the opposite order |
|---|---|---|
| `POST /api/work-orders/[id]/invoice` | work_order `invoice/route.ts:108` → customers `:222` → **shift** `:446` → counter `:587` | `POST /api/sales` (shift `sales/route.ts:1136` → customers `:2373`) |
| `PUT /api/work-orders/[id]` (cancel, no stored `saleId`, pre-read finds no invoice) | work_order `:388` → **customers** `tenant-references.ts:585` → **sale** `commissions/cancellation.ts:49` | `PUT /api/sales/[id]` (sale `:807` → customers `:817`). Tracked by the ticket LOCK-WO-CANCEL-NOLINK |
