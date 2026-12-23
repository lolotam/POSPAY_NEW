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
2b. *(Phase 5 planned, Station 020)* Direct-delivery policy lock (`restaurant_delivery_policies`) —
   after all affected branch-bills advisory locks (slot 2, sorted by `branch_id`) and before
   slots 3a and 4.
2c. *(Phase 5 planned, Station 023)* Delivery platform catalogue and branch assignments —
   the parent platform row first, then the assignments sorted by `(platform_id, branch_id)`.
   Slots 2b and 2c are mutually exclusive on a saved order.
3. Booking/staff advisory keys (sorted by staff id), then the waitlist queue lock (per tenant), then the salon service-deposit advisory key,
   keyed by (tenant, appointment), even when no deposit exists. Waitlist promotion holds both keys; its normal booking writer reacquires only the already-held staff key. Queue-only join, withdraw and message operations skip the staff and deposit keys. The row of the deposit
   (`service_deposits`) is locked with that key, right after the appointment: a return that a
   deposit funded and a payout of a deposit take it in the same order.
3a. *(Phase 5 planned, Station 022)* Kitchen station routing lock — after the salon resources
   (slot 3) and before slots 3b and 4. Direct delivery with routing takes 2b → 3a → 4.
   Routed QR approval takes 3a → 3b → 4.
3b. *(Phase 5 planned, Station 024 §9.2)* QR advisory keys — keyed solely by
   `(tenant_id, physical_table_id)`, sorted by `table_id`. A physical table keeps the same
   key across branch reassignment. Ordinary table merges, reassignments, every `releaseTable`
   path and QR openings and requests take all affected keys before locking `restaurant_orders`
   (slot 4). Recheck the physical table and branch against the locked order. If either differs,
   roll back and rediscover both. Never take an earlier lock while holding slot 4.
4. `restaurant_orders`, `sales_orders` — the order a table bill or a sales order belongs to.
5. `work_orders`.
6. `sales` — the invoice a request voids, pays, returns or cancels.
7. `users`.
8. `customers`.
9. `gift_cards`.
10. The document-number counter advisory lock — `nextCounterNumber`
   (`src/lib/db/document-number.ts:278`), whose lock is taken in `incrementCounter`
   (`src/lib/db/document-number.ts:226`).
10a. Units of measure namespace advisory keys — sorted tenant namespace keys for barcode, PLU,
   item match, auto-created lookup, unit-code and serial uniqueness, including absent keys.
11a. `items` — all affected rows, sorted by identifier.
11b. Referenced `units_of_measure` and `item_units` — sorted by identifier.
11c. `warehouse_stock` — sorted by item and warehouse.
11d. Applicable serial rows — sorted by identifier.
12. `tenant_usage` — the row the `track_storage` trigger (AFTER INSERT OR DELETE) updates on
    every insert into a tracked table. The inserts into those tables therefore go after the
    stock locks and before the accounts of the ledger.
13. `chart_of_accounts` — the accounts of the ledger, `FOR NO KEY UPDATE`
    (`src/lib/accounting/gl.ts:438` in `acquireGLLocks` and `src/lib/accounting/gl.ts:610`
    in `createGLEntries`), and the `fiscal_years` rows `FOR KEY SHARE`
    (`src/lib/accounting/gl.ts:403`) that precede them inside the same plan. Then the
    writes themselves.

Slots 2b, 2c, 3a and 3b are **Phase 5 planned/conditional subpositions** recorded ahead of the implementation merges for Stations 020, 022, 023 and 024. They do not move anchors 1–13. Add each station's paths to **Verified paths** only after it lands on `main` and passes its PG18 contention tests.

Station 6.1 adds the positions 10a and 11a–11d as subpositions of the existing order; they do not move the established shift, order, invoice, customer, counter, stock or ledger anchors. A whole request locks items first (`FOR UPDATE`), then vocabulary and mappings, then warehouse stock, then serials. Deferred base-integrity triggers verify the locked final state and take no later locks.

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
- **The work order before the invoice, for a return too.** The row of a return
  carries a `workOrderId` (`src/app/api/sales/route.ts:3498`), so its insert takes a
  `FOR KEY SHARE` on `work_orders` through `sales_work_order_id_work_orders_id_fk`.
  The return therefore locks that work order (`src/app/api/sales/route.ts:2554`, key
  share) BEFORE the invoice (`:2566`): the work order of the invoice it answers, and
  the one its body names when it is another row, in one statement ordered by
  identifier. A return that held the invoice and asked for the work order at the
  insert met the cancellation of a work order (work order, then invoice) in the
  opposite order. The rows that statement returns are the rows the transaction
  holds, and only the ones inside the branch scope of the person are available: a
  work order the body names that is not among them (it belongs to another company,
  it does not exist, or it is outside the scope of the person), or that is not the
  work order of the original invoice, is refused with a 400 before the counter and
  before the insert.
- **The deposit of the returned invoice before the invoice and the customer.** A return of an
  invoice that a deposit funded takes the key of the deposit (slot 3) and then the row of the
  deposit, BEFORE the invoice (slot 6) and the customer (slot 8)
  (`src/app/api/sales/route.ts:2771`, then `:2780`). The payout of a deposit takes the same key
  and then the row of the deposit, and only then the customer
  (`src/lib/appointments/deposits/refunds.ts`, `src/lib/appointments/deposits/credit.ts`). The
  return used to reach the row of the deposit at the very end of the transaction, without the key
  and without the version of the row it wrote: the two paths met on the two rows in the opposite
  order (`40P01`). The row is now written with the version it was read with, so a return that
  meets a concurrent change of the deposit never writes over it (proof
  `src/lib/appointments/__tests__/service-deposit-lock-order.test.ts`).
- **The row of the customer FOR UPDATE when the money of a deposit may become the credit of the
  customer.** The payout of a deposit took the row of the customer FOR SHARE and raised it to
  FOR UPDATE later, inside the write of the credit: two writers of the same customer took the
  two rows in the opposite order and met with `40P01`. The row is now taken FOR UPDATE from the
  start when the operation may convert the money of the deposit, and FOR SHARE otherwise
  (`src/lib/appointments/deposits/customer-lock.ts`, used by
  `src/lib/appointments/deposits/refunds.ts`). The order of the slots never changes: the key of
  the deposit (slot 3) and the row of the deposit come before the customer (slot 8).
- **The stock rows of a void, before any insert.** The void of an invoice takes
  every row of the stock it is going to write in one pass before its first insert:
  the `items` rows by identifier (`FOR KEY SHARE`: the lock its inserts take anyway, so a stock
  writer that holds `warehouse_stock` and then inserts into `stock_movements` never waits on it),
  then the `warehouse_stock` rows by `item_id` (`src/app/api/sales/[id]/route.ts`,
  `lockVoidStockRows`). Its loops then insert into `stock_movements`,
  `serial_number_movements` or `warehouse_stock` (the row a line finds missing):
  all three fire `track_storage` (rule 12), and the `item_id` foreign key of
  `stock_movements` and of that insert into `warehouse_stock` takes `FOR KEY SHARE`
  on `items`. A stock row locked by a later line used to come after both, and met
  the other stock writers (`POST /api/sales`, the completion of a layaway, the
  invoice of a work order) on `items` and `warehouse_stock` in the opposite order.
  The lines themselves are read ordered by `sale_items.item_id` (then
  `sale_items.id`), the order of the rows the pass locks.
- **The stock before the accounts of the ledger.** Every writer of both takes the rows
  of `warehouse_stock` first and the accounts of `chart_of_accounts` after them
  (`POST /api/sales`, the void of an invoice, the completion of a layaway, the invoice
  of a work order). The cancellation of a work order used to take the accounts first
  and the stock after them, and met those writers in the opposite order.

## Verified paths

| Path | Order it takes |
|---|---|
| `POST /api/sales` | shift `sales/route.ts:1103` (`findOpenShiftOfCashier`, FOR UPDATE) → shift `:1136` (a return, FOR UPDATE) → branch bills `:1616`, `:1624` → deposit key (`lockAppointmentDeposit`, a return whose invoice a deposit funded) → the row of the deposit (FOR UPDATE) → work_order `:2226` (invoice of a work order) → work_order `:2554` (key share, the work order of the invoice a return answers) → sale `:2566` (return origin) → customers `:2373` → gift_cards `:3312` → counter `:3437` → insert `:3445` → stock `:3756` (`finaliseSaleLineStock`) → accounts of the ledger `gl.ts:438`, `:610` (reached from `sales/route.ts:4591` `postSaleVoucherToGL`, `:4627` `postSaleToGL`) |
| `PUT /api/sales/[id]` (void) | branch bills `sales/[id]/route.ts:846` → restaurant_orders `:858` → sales_orders `:873` → sale `:884` → customers `:894` → gift_cards `:976` → items `:746` → stock `:757` (both in `lockVoidStockRows`, called at `:1089`; the loops re-lock the stock at `:1121`) → accounts of the ledger `gl.ts:438`, `:610` (reached from `sales/[id]/route.ts:1351` `planGLReversals`, `:1366` `postVoidToGL`) |
| `POST /api/sales/[id]/payments` | shift `branches/operations.ts:750` → branch bills `payments/route.ts:628` → sale `:652` → customers `:891` |
| `lockInvoiceExposure` | sale `customers/credit-limit.ts:170` → customers `:173` |
| `PUT /api/work-orders/[id]` (cancel) | estimates `work-orders/[id]/route.ts:490` → work_order `:499` → sale `tenant-references.ts:567` → users `:578` → customers `:589` → sale again `commissions/cancellation.ts:64` → payments `:134` → customers again `accounting/void-sale-credit.ts:36` → stock `work-orders/[id]/route.ts:1043` → accounts of the ledger `gl.ts:438`, `:610` (reached from `work-orders/[id]/route.ts:1117`, `:1121`) |
| `POST /api/work-orders/[id]/invoice` | shift `invoice/route.ts:112` (`findOpenShiftOfCashier`, FOR UPDATE) → branch bills `:119` (`lockBranchTableBills`) → work_order `:136` → customers `:250` (`lockReferences`) → counter `:617` → items `:633` → stock `:767` (`warehouse_stock` FOR UPDATE) → accounts of the ledger `gl.ts:438`, `:610` (reached from `invoice/route.ts:922` `postSaleToGL`, `:941` `postWorkOrderInvoiceWipToGL`) |
| `loadSimpleKinds` | estimates `tenant-references.ts:522` → work_order `:547` → sale `:567` → users `:578` → customers `:589` → vehicle `:600` → costCenter `:611` → serviceType `:622` → item `:633` → insuranceCompany `:644` → estimateTemplate `:682` → warehouse `:700` → branch `:711` → appointment `:729` |
| Booking create | booking/staff key `booking/transaction.ts:24` → deposit key `booking/transaction.ts:26` → users `:8` → customers `booking/create.ts:122` |
| Booking change | booking/staff key `booking/transaction.ts:24` → deposit key `booking/transaction.ts:26` → users `:8` (no customer lock) |
| Layaway complete | layaway `layaways/[id]/complete/route.ts:100` → customers `:507` → counter `:518` → warehouse_stock `:603` → accounts of the ledger `gl.ts:438`, `:610` (`postSaleToGL` from `layaways/[id]/complete/route.ts:680`) |
| Gift card redeem | sale `gift-cards/[id]/redeem/route.ts:149` (key share) → gift_cards `:162` |
| Shift close | shift `pos-opening-entries/[id]/close/route.ts:145` → branch bills `:169` → users `:227` |
| Held sale | shift `held-sales/[id]/route.ts:227` (share) → branch bills `:297` → held_sales `:308` |
| Payment entry cancel | payment_entries `accounting/payment-entries/[id]/cancel/route.ts:46` → branch bills `:98` → sale `credit-limit.ts:170` → customers `:173` |

## Violations

Not fixed here; they are listed so a later station can close them.

| Path | Order it takes | Meets in the opposite order |
|---|---|---|

None known. The three that were listed here are closed:

- `POST /api/work-orders/[id]/invoice` took the work order and the customer before the
  shift. It now takes the shift and the branch-bills lock first (LOCK-WO-INVOICE-SHIFT,
  proof `src/app/api/__tests__/lock-wo-invoice-shift.pg.test.ts`).
- `PUT /api/work-orders/[id]` (cancel, no stored `saleId`, pre-read finds no invoice)
  locked a customer before it asked for an invoice it could not reach. It is now
  refused without a row lock on a customer, a user or a sale, after the checks that
  take none (the optimistic locking, the transitions, the stock location) and after
  an unlocked availability check of the references, and before
  `assertReferencesAvailable` takes any row lock
  (LOCK-WO-CANCEL-NOLINK, `src/app/api/work-orders/[id]/route.ts`, whose refusal is
  decided by `refuseUnlinkedCancellation` in `src/lib/commissions/cancellation.ts`).
- `POST /api/sales` (return) held the invoice and asked for the work order at the
  insert. It now locks that work order first (LOCK-RETURN-WO-FK, proof
  `src/app/api/__tests__/lock-return-wo-fk.pg.test.ts`).

`PUT /api/work-orders/[id]` (cancel) took the accounts of the ledger before the stock;
it now takes the stock first (LOCK-STOCK-GL-ORDER, proof
`src/app/api/__tests__/lock-stock-gl-order.pg.test.ts`).
