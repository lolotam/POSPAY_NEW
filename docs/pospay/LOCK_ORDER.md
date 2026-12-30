# Row-lock order

One global order for the row locks and the transaction-scoped advisory locks of a
request. Every path that locks more than one of these rows takes them in this order,
so two requests that share rows meet on them in the same order and never on two locks
in the opposite order (PostgreSQL answers that with `40P01`).

Verified against the code on 2026-12-25. The comment beside `loadSimpleKinds`
(`src/lib/validation/tenant-references.ts`) carries the same order.

## The order

1. `pos_opening_entries` — the row of the shift, when the request writes cash.
2. The POS branch-bills advisory lock — `pg_advisory_xact_lock('pos_open_table_bills', …)`,
   one per branch, taken in the order of the branch ids
   (`src/lib/pos/open-table-bills.ts:117`).
2b. The branch delivery policy row — `restaurant_delivery_policies` locked `FOR SHARE`
    on delivery acceptance and evaluation, and `FOR UPDATE` on configuration writers
    (activation, areas, hours, revision, exceptions). While the branch has no policy row,
    the scoped parent `branches` row is locked in the same mode (`FOR SHARE` on acceptance,
    `FOR UPDATE` on first configuration creation), and the policy is re-read after the parent
    lock is held; if a row appeared during the wait it is locked in the same mode. The policy
    row is retained after deactivation as the stable lock target. Configuration publication
    uses slot 2b only for this global business-lock chain: it must not lock restaurant orders
    or take any later order, customer, counter or GL lock. Slot 2b comes after slot 2 and
    before slots 3 and 4 (`lockDeliveryPolicy`, `src/lib/pos/delivery/locks.ts:37`).
2c. *(Station 023, in implementation — paths join Verified paths only after the
   station lands on `main` and passes its PG18 contention tests)* Delivery platform
   catalogue and branch assignments. Configuration writers
   (`POST`/`PUT /api/restaurant/delivery-platforms*`) take `tenants FOR KEY SHARE`
   (station 0189 pattern), then the parent `restaurant_delivery_platforms` row
   `FOR UPDATE`, then the targeted `restaurant_delivery_platform_branches` rows
   `FOR UPDATE` sorted by `(platform_id, branch_id)`, then write, and close with
   the `activity_logs` audit insert of `logActivityTx` (slot 12; the `0192`
   tables carry no `track_storage` trigger — the slot-12 touch of this station
   is the audit insert alone). Publication must not lock restaurant orders or
   take any later order, customer, counter or GL lock. Slots 2b and 2c are
   mutually exclusive on a saved order.
3. Booking/staff advisory keys (sorted by staff id), then the waitlist queue lock (per tenant), then the salon service-deposit advisory key,
   keyed by (tenant, appointment), even when no deposit exists. Waitlist promotion holds both keys; its normal booking writer reacquires only the already-held staff key. Queue-only join, withdraw and message operations skip the staff and deposit keys. The row of the deposit
   (`service_deposits`) is locked with that key, right after the appointment: a return that a
   deposit funded and a payout of a deposit take it in the same order.
3a. Kitchen routing advisory keys, ordered by branch UUID within the tenant, after
   applicable branch-bills, delivery-policy (2b) and service locks. Acquire the full
   set without upgrades. Callers that acquire slot 3a in Slice 1, Slice 2A,
   Slice 2B and Slice 3B (US7): configuration (`PUT /api/branches/[id]/kitchen-stations`) first locks
   the target `branches` rows `FOR NO KEY UPDATE` in sorted branch-UUID order, then
   takes the exclusive `kitchen-routing` advisory keys, serializing against a slot 2b
   fallback that locks a parent `branches` row `FOR SHARE` / `FOR UPDATE` while
   staying compatible with `confirmDraft`'s `INSERT INTO restaurant_orders` FK
   `FOR KEY SHARE` lock on `branches(tenant_id, id)`, which resolves the
   `confirmDraft` ↔ station-config lock cycle;
   `GET /api/branches/[id]/kitchen-stations`, `GET /api/kitchen-orders/stations`,
   `POST /api/restaurant-orders/[id]/send` and `confirmDraft` take shared keys
   (after slot 2b, the delivery-policy lock, when applicable);
   `PUT /api/kitchen-orders/[id]` and `PUT /api/kitchen-orders/[id]/items/[itemId]`
   (via `lockTicket`) take a non-locking branch preview, then the shared slot `3a`
   `lockKitchenRouting`, then slot `4` `restaurant_orders FOR UPDATE` with branch
   revalidation; `lockTicket` locks all kitchen batches of `parent.order.id` in
   ascending `id` order, then portions and allocations in ascending `id` order,
   before `kitchenProjection(freeze=true)` and `readiness` inside
   `ensureLegacyOrderReadiness`/`syncOrderReadiness`;
   `PUT`/`DELETE /api/restaurant-orders/[id]/items/[itemId]`: non-locking preview ->
   slot `1`/`2` -> slot `2b` (when delivery) -> shared slot `3a` -> slot `4`
   `lockBill` (`restaurant_orders FOR UPDATE`) -> `restaurant_order_items FOR UPDATE`
   -> `kitchenProjection(freeze=true)` ascending child locks (`kitchen_orders` ->
   `kitchen_station_portions` -> `kitchen_order_items`, taken before any legacy
   baseline update) -> `ensureLegacyOrderReadiness` (`readiness`) -> `withdraw`
   writes -> `syncOrderReadiness`;
   `PUT /api/restaurant-orders/[id]` (`status === 'cancelled'`): non-locking preview
   -> slot `1`/`2` -> slot `2b` (when delivery) -> shared slot `3a` -> slot `4`
   `restaurant_orders FOR NO KEY UPDATE` -> `kitchenProjection(freeze=true)` ascending child
   locks (`kitchen_orders` -> `kitchen_station_portions` -> `kitchen_order_items`,
   taken before any legacy baseline update) -> `withdraw` writes;
   `PUT /api/restaurant-orders/[id]` (`status === 'completed'`, when `!binding`):
   slot `1` -> slot `2` (`lockTableBillWrites`) -> slot `2b` (`lockDeliveryPolicy`
   when delivery) -> shared slot `3a` (`lockKitchenRouting`) -> slot `4`
   (`restaurant_orders FOR NO KEY UPDATE` with branch revalidation) -> `settleKitchen`
   (ascending kitchen children) -> `syncOrderReadiness`; and
   `POST /api/sales` (via `verifyCheckout(..., { acquireRouting: !binding })`):
   slot `1` -> slot `2` (`lockBranchTableBills`) -> slot `2b` (`lockDeliveryPolicy`
   when delivery) -> shared slot `3a` (`lockKitchenRouting`, skipped when `binding`
   already holds slot 4) -> slot `4` (`lockBill` with branch revalidation) ->
   counter/items/stock -> `settleKitchen` (ascending kitchen children); and
   `POST /api/kitchen-orders/retractions/[id]/acknowledge`: non-locking preview ->
   shared slot `3a` -> slot `4` `restaurant_orders FOR UPDATE` (with branch
   revalidation) -> `kitchen_orders` -> `kitchen_station_portions` sorted by `id` ->
   `restaurant_order_item_voids FOR UPDATE`; idempotent replays re-authorize current
   station scope under shared slot `3a` without taking write locks. Slice `4B`
   (`US8`) takes shared slot `3a` in offline replay (`kitchenWrite` in `replay.ts`),
   bound offline settlement (`settlement.ts` -> `POST /api/sales`), offline review
   (`review.ts` `decide`/`financial`/`verifyTerminal`), late reconciliation
   (`late.ts` `reconcileLate`) and station-specific `resolve_delivery`
   (`PUT /api/kitchen-orders/[id]` via `lockTicket`), after the applicable
   shift/branch-bills/delivery-policy locks and before slot `4` (`restaurant_orders`),
   locking kitchen children in `kitchen_orders` -> `kitchen_station_portions` ->
   `kitchen_order_items` order. Revalidate a previewed branch under the original
   order lock. Lock kitchen children in batch, portion, allocation order. Never acquire routing
   inside `submitHeld`, `settleKitchen`, `withdraw` or a print claim after locking the
   order.
3b. *(Phase 5 planned, Station 024 §9.2)* QR advisory keys — keyed solely by
   `(tenant_id, physical_table_id)`, sorted by `table_id`. A physical table keeps the same
   key across branch reassignment. Ordinary table merges, reassignments, every `releaseTable`
   path and QR openings and requests take all affected keys before locking `restaurant_orders`
   (slot 4). Recheck the physical table and branch against the locked order. If either differs,
   roll back and rediscover both. Never take an earlier lock while holding slot 4.
4. `restaurant_orders`, `sales_orders` — the order a table bill or a sales order belongs to.
   Order-linked sale writers take `restaurant_orders` (and, when the bill is
   split, its `restaurant_bill_parts` in part-number order) with
   `FOR NO KEY UPDATE` before the `sales` lock at slot 6, and keep `FOR UPDATE`
   on the sale and on `restaurant_bill_part_lines`. This still excludes competing
   writers while allowing the deferred foreign-key checks of a concurrent
   invoice writer or reconciliation holding the sale to take `KEY SHARE` on both
   parents at COMMIT. Keep `FOR UPDATE` on the sale at slot 6 and recheck the
   outstanding balance after waiting. Changing just the order lock leaves the
   same cycle on the part.
   The order-linked writers are `PUT /api/restaurant-orders/[id]` (status
   completion/close), non-split, split and delivery restaurant voids in
   `PUT /api/sales/[id]`, the split parent locked by a return in
   `POST /api/sales`, and direct collection of an existing split invoice.
   Direct collection reads the parts without taking an exclusive part lock.
   The split `protect_payment` with `later_collection` and the refused dine-in
   split void follow the same rule on the order and parts; the refused path
   checks the original split identity again before refusal. Never acquire parent
   locks after the sale.
   Migration `0192` adds the stored generated column `platform_source` (part of
   the unique keys and the deferred `ro_sale_platform_source_fk` /
   `sales_order_platform_source_fk` foreign keys) and the BEFORE UPDATE row
   triggers `guard_restaurant_order_platform_identity` and
   `guard_sales_platform_marker`. In PostgreSQL 18.7 an UPDATE of
   `restaurant_orders` can therefore require `FOR UPDATE`, which conflicts with
   the deferred FK `KEY SHARE` of a concurrent sale writer at COMMIT. Update
   `restaurant_orders` only after holding the linked `sales` row `FOR UPDATE`
   when an invoice exists; the order row then never upgrades its parent lock
   while the concurrent sale writer still needs the compatible `KEY SHARE`.
   The shift and branch locks still precede the order.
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
    The row is taken explicitly by `public.lock_tenant_usage_for_gl(uuid)` (migration `0189`),
    which locks `public.tenant_usage FOR NO KEY UPDATE` (`:84`) and does not lock
    `public.tenants`, so pure-`DELETE` routes and multi-slot callers never take a new
    `tenants` lock after holding earlier locks; standalone create/upsert/replace/submit
    handlers where `0189` added locks ahead of `INSERT` lock `tenants FOR KEY SHARE`
    strictly first (see **Unified accounting lock order** below). Every writer that takes
    the accounts of the ledger takes `tenant_usage` BEFORE them. The callers updated by
    `0189` are:
      - `acquireGLLocks` (`src/lib/accounting/gl.ts:407`, the call at `:410`), which covers
        every writer of a voucher that goes through `createGLEntries` (after
        `createGLEntries` locks `cost_centers FOR KEY SHARE` at `gl.ts:573` before
        `acquireGLLocks` at `:575`);
      - `lockGLAccounts` (`src/lib/accounting/gl.ts:1119`, the call at `:1128`);
      - `createExactGLEntries` (`src/lib/accounting/gl.ts:1149`, the call at `:1186`);
      - `src/lib/accounting/commission-statement.ts:330`, before `resolveBankAccountId`
        (`:331`) locks `modes_of_payment` (`:186`, `FOR SHARE` at `:190`), and `:264`, before the
        `fiscal_years` `FOR SHARE` of the settlement (`:278`); the lock is taken once per
        transaction, so the second call takes nothing again;
        `readLockedSalonAccountingSnapshot` takes `accounting_settings FOR UPDATE` at
        `:92` first;
      - `src/lib/accounting/salon-payroll.ts:535` (the posting) and `:918` (the reversal),
        before the `fiscal_years FOR SHARE` of the run (`:550` and `:933`);
        `readLockedPayrollAccountingSettings` (called at `:292`) takes
        `accounting_settings FOR UPDATE` at `:231` first, and the run takes the same row
        `FOR UPDATE` earlier still, at `src/lib/payroll/process.ts:624` (`.for` at `:628`),
        before Step 11 (`:632`, `applySalonAdvanceRecoveries`) writes the rows of
        `advance_recovery_records` that fire `track_storage`;
      - `src/app/api/accounting/period-closing/[id]/submit/route.ts:55`, after `tenants
        FOR KEY SHARE` (`:53`) and before `period_closing_vouchers FOR UPDATE` (`:62`) and
        `fiscal_years FOR UPDATE` (`:76`);
      - `src/app/api/accounting/period-closing/[id]/route.ts:107` (`DELETE`), after `tenants
        FOR KEY SHARE` (`:101`) and before `period_closing_vouchers FOR UPDATE` (`:113`) and
        `delete` (`:127`);
      - `src/app/api/accounting/accounts/[id]/route.ts:265` (`DELETE`), after `tenants FOR
        KEY SHARE` (`:238`), `accounting_settings FOR UPDATE` (`:252`), and referencing
        `bank_accounts FOR KEY SHARE` (`:259`), and before the delete of the account (`:267`),
        whose FKs may check `period_closing_vouchers`, `budgets`, or `modes_of_payment`;
      - `src/app/api/accounting/fiscal-years/[id]/route.ts:227` (`DELETE`), after `tenants
        FOR KEY SHARE` (`:213`) and `accounting_settings FOR KEY SHARE` (`:224`), and before
        the delete of the year (`:229`);
      - `src/app/api/accounting/bank-accounts/[id]/route.ts:241` (`DELETE`), after `tenants
        FOR KEY SHARE` (`:197`), `accounting_settings FOR UPDATE` (`:207`), and
        `bank_accounts FOR UPDATE` (`:219`), and before the delete of `bank_accounts`
        (`:244`) and `chart_of_accounts` (`:255`);
      - `src/app/api/accounting/bank-accounts/route.ts:150` (`POST`), after `tenants FOR
        KEY SHARE` (`:130`), `accounting_settings FOR UPDATE` (`:137`), and any
        default-clearing `UPDATE` on `bank_accounts` (`:143`), and before the inserts into
        `chart_of_accounts` (`:173`) and `bank_accounts` (`:201`);
      - `src/app/api/accounting/setup/route.ts:74` (`POST`), after `tenants FOR KEY SHARE`
        (`:65`) and `accounting_settings FOR UPDATE` (`:72`), and before the branch of the
        partial re-seed (`:77`): before its delete/re-seed (`:79`–`:81`) AND before the first
        insert of a fresh setup (`insertAccounts`, called at `:112`), so BOTH paths lock the
        chain;
      - `src/lib/appointments/deposits/collection.ts:250` (`collectDeposit`), after
        `accounting_settings FOR SHARE` (`:249`, `readCustomerAdvancesAccount`) and before
        `resolveDepositTender` (`:251`), which locks `modes_of_payment FOR SHARE` for a
        bank tender;
      - `src/lib/appointments/deposits/exceptions.ts:141` (`writeDepositException`, the
        money-in adjustment), after `accounting_settings FOR SHARE` (`:140`) and before
        `resolveDepositTender` (`:142`), the same read;
      - `src/app/api/accounting/settings/route.ts` (`PUT`), **when `!existing`,
        clearing/changing an existing `defaultCostCenterId`
        (`clearingDefaultCostCenter`), or applying an accepted
        `platformClearingAccountId` change (`clearingChanged`, 023 T023 — the
        change carries its own `activity_logs` audit insert and the mapped
        account is checked `chart_of_accounts FOR SHARE` AFTER this lock)**
        (`preserveNullFields` keeps explicit nulls for
        `deliveryRevenueAccountId`, `defaultCostCenterId` and
        `platformClearingAccountId` so omitted fields stay untouched; after
        `tenants FOR KEY SHARE` and `accounting_settings FOR UPDATE`, the
        referenced `cost_centers` / `tax_templates` rows are locked
        `FOR KEY SHARE` and then the row of the usage, BEFORE the clearing
        account of slot 13 is read; `!existing` inserts a tracked row, while
        `clearingDefaultCostCenter` takes the lock proactively against the
        3-transaction cycle with `DELETE cost-centers/[id]` and a GL writer
        holding `tenant_usage`; an ordinary existing-row `UPDATE` that leaves
        `defaultCostCenterId` intact AND carries no accepted clearing change
        does not fire `track_storage` and never locks `tenant_usage`, avoiding
        any cycle with `sales` / `layaway` `FOR SHARE` readers);
      - `src/app/api/accounting/period-closing/route.ts:146` (`POST`), after `tenants FOR
        KEY SHARE` (`:144`) and before the insert of the draft voucher (`:149`): the foreign
        keys of the voucher take a `KEY SHARE` on `fiscal_years` and on `chart_of_accounts`
        (slot 13) before the trigger of the storage updates the row of the usage. The proof
        of the order of a tracked insert and of the closing of the year is
        `src/lib/accounting/__tests__/lock-tenant-usage-for-gl.pg.test.ts`, which drives
        the real `POST /api/accounting/period-closing/[id]/submit`;
      - `src/app/api/accounting/budgets/route.ts:166` (`POST`), after `tenants FOR KEY
        SHARE` (`:137`) and `cost_centers FOR KEY SHARE` (`:148`), and before the inserts
        into `budgets` (`:169`) and `budget_items` (`:190`), which take a `KEY SHARE` on
        `fiscal_years` and on `chart_of_accounts` the same way;
      - `src/app/api/accounting/budgets/[id]/route.ts:110` (`PUT`, after `tenants FOR KEY
        SHARE` at `:95` and `cost_centers FOR KEY SHARE` at `:103` when `costCenterId` is
        set) and `:234` (`DELETE`, after `tenants FOR KEY SHARE` at `:229`), before
        `budgets FOR NO KEY UPDATE` (`:118`) / `FOR UPDATE` (`:240`) and before
        `budget_items` delete/insert (`:151` / `:165`) or cascade delete (`:256`);
      - `src/app/api/accounting/modes-of-payment/route.ts:136` (`POST`), after `tenants FOR
        KEY SHARE` (`:134`) and before `insert(modesOfPayment)` (`:138`);
      - `src/app/api/accounting/modes-of-payment/[id]/route.ts:183` (`DELETE`), after
        `tenants FOR KEY SHARE` (`:178`) and before `delete(modesOfPayment)` (`:185`);
      - `src/app/api/accounting/payment-requests/route.ts:114` (`POST`), after `tenants FOR
        KEY SHARE` (`:101`) and advisory lock (`:105`), and before `insert(paymentRequests)`
        (`:116`), whose `mode_of_payment_id` foreign key takes a `KEY SHARE` on
        `modes_of_payment` before `track_storage` updates the row of the usage;
      - `src/app/api/accounting/payment-entries/route.ts:307` (`POST`), after `tenants FOR
        KEY SHARE` (`:276`), `bank_accounts FOR KEY SHARE` (`:289`, when `bankAccountId` is
        set), and deduction `cost_centers FOR KEY SHARE` (`:305`, when deductions carry
        `costCenterId`), and before `insert(paymentEntries)` (`:309`) and
        `insert(paymentEntryDeductions)` (`:363`), whose foreign keys check `bank_accounts`,
        `cost_centers`, `modes_of_payment` and `chart_of_accounts` before the trigger of the
        storage updates the row of the usage;
      - `src/app/api/salary-components/route.ts:176` (`POST`), after `tenants FOR KEY SHARE`
        (`:174`) and before `insert(salaryComponents)` (`:178`), whose `expense_account_id`
        and `payable_account_id` foreign keys take a `KEY SHARE` on `chart_of_accounts`
        before the trigger of the storage updates the row of the usage;
      - `src/app/api/accounting/payment-entries/[id]/route.ts:309` (`PUT`, after `tenants
        FOR KEY SHARE` at `:148` and `payment_entries FOR NO KEY UPDATE` at `:156`, when
        `references` or `deductions` is set), after `bank_accounts FOR KEY SHARE` (`:292`,
        when `bankAccountId` is set) and deduction `cost_centers FOR KEY SHARE` (`:307`,
        when deductions carry `costCenterId`), and before the delete (`:337`) and re-insert
        (`:339`) of the references and the delete (`:370`) and re-insert (`:372`) of the
        deductions, whose `account_id` foreign key takes a `KEY SHARE` on
        `chart_of_accounts`;
      - `src/app/api/accounting/tax-templates/[id]/route.ts:133` (`PUT`, after `tenants FOR
        KEY SHARE` at `:119` and `update(taxTemplates)` at `:122` when `items` is set),
        before the delete of the items (`:134`) and their re-insert (`:140`), whose
        `account_id` foreign key takes a `KEY SHARE` on `chart_of_accounts`: a template that
        had no items and gains some is the case the lock is for; and `:402` (`DELETE`,
        atomic two-phase `ON DELETE SET NULL`): unlocked fast-fail `items` check (`:211`),
        `tenants FOR KEY SHARE` (`:229`), Phase 1 clearing the six `ON DELETE SET NULL`
        document tables in global lock order (`supplier_quotations :242/:245` →
        `insurance_estimates :257/:260` → `sales_orders :272/:275` → `layaways :287/:290` →
        `purchase_orders :302/:305` → `purchases :321/:324`, each `FOR NO KEY UPDATE` —
        `ORDER BY id` on the first five and `COALESCE(return_against, id), (return_against
        IS NOT NULL), id` at `:317` on `purchases` to match `unreconcile` — followed by
        batched `tax_template_id = NULL` updates of `5000` IDs per statement inside the
        same transaction to stay under PostgreSQL's 65,535 bind-parameter limit), then
        Phase 2 locking `accounting_settings FOR UPDATE` (`:340`) and `tax_templates FOR
        UPDATE` (`:345`), re-checking `items` (`:353`) and all six document tables (`:360`,
        `:367`, `:374`, `:381`, `:388`, `:395`) via unlocked MVCC reads (throwing typed
        errors on `404` / `400` / `409` so `withTenant` rolls back Phase 1 atomically), then
        `lockTenantUsageForGL` (`:402`) and `delete(taxTemplates)` (`:405`, cascading
        `tax_template_items`);
      - `src/app/api/accounting/journal-entries/[id]/route.ts:186` (`PUT`, after `tenants
        FOR KEY SHARE` at `:110` and `journal_entries FOR NO KEY UPDATE` at `:120`, when
        `items` is set), after line `cost_centers FOR KEY SHARE` (`:179`) and before the
        delete of the lines (`:187`) and their re-insert (`:190`), the same way: it protects
        a legacy draft that had no lines; and `:292` (`DELETE`, after `tenants FOR KEY SHARE`
        at `:263`), after `journal_entries FOR NO KEY UPDATE` (`:275`, before the draft check)
        and before `delete(journalEntries)` (`:294`, cascading `journal_entry_items`);
      - `src/lib/accounting/modes-of-payment.ts:395`, `:428` and `:479`
        (`ensureKnetModeOfPayment`, the three write branches), each right before
        its write into `modes_of_payment` (`:398`, `:431`, `:480`), whose
        `default_account_id` foreign key takes a `KEY SHARE` on
        `chart_of_accounts`. The read-only return (`:366`) and the branch that
        finds a row the owner switched off take no lock;
      - `src/app/api/accounting/payment-entries/[id]/cancel/route.ts:250` (`POST`, after
        `tenants FOR KEY SHARE` at `:57`), before `delete(paymentLedger)` (`:251`),
        protecting legacy cancellations where `reverseGLEntries` returns early with no GL rows;
      - `src/app/api/accounting/payment-reconciliation/unreconcile/route.ts:58` and
        `:104` (`POST`, after `tenants FOR KEY SHARE` at `:122`), before
        `delete(paymentLedger)` (`:59` / `:105`);
      - `src/app/api/pos-profiles/[id]/route.ts:380` (`PUT`, after `lockHierarchy` at `:113`,
        `tenants FOR KEY SHARE` at `:135`, `pos_profile_users FOR UPDATE` ordered by `id`
        at `:355` when user assignments are provided, and `pos_profile_item_groups FOR
        UPDATE` ordered by `id` at `:371` when `categoryIds` is provided), before
        `delete(posProfilePaymentMethods)` (`:381`), `delete(posProfileUsers)` (`:412`), and
        `delete(posProfileItemGroups)` (`:429`), matching `DELETE
        /api/pos-profiles/[id]/users` and `DELETE /api/pos-profiles/[id]/item-groups`; and
        `:603` (`DELETE`, after `tenants FOR KEY SHARE` at `:547`, `pos_profiles FOR UPDATE`
        at `:554`, `pos_profile_users FOR UPDATE` ordered by `id` at `:586`, and
        `pos_profile_item_groups FOR UPDATE` ordered by `id` at `:599`) before
        `delete(posProfiles)` (`:604`);
      - `src/app/api/pos-profiles/[id]/payment-methods/route.ts:136` (`POST`), after `tenants
        FOR KEY SHARE` (`:128`) and `pos_profiles FOR NO KEY UPDATE` (`:135`), and before
        `delete(posProfilePaymentMethods)` (`:137`);
      - `src/lib/pos/offline/settlement.ts:70` (`terminal`) and `:100` (`cash`),
        `src/lib/pos/offline/device.ts:106` (`profile`), and
        `src/lib/branches/operations.ts:345` (`resolveShiftBranch`), which all lock
        `warehouses FOR SHARE` before `pos_profiles FOR SHARE` (`settlement.ts:72` / `:102`
        with unlocked `pos_profile_payment_methods` reads at `:73` / `:103`;
        `device.ts:112`; `operations.ts:360`), matching
        `src/app/api/warehouses/[id]/route.ts:296-299` and
        `src/lib/branches/service.ts:562-569` ahead of `INSERT sales` (`tenant_usage`);
      - `src/app/api/warehouses/[id]/route.ts:399` (`DELETE`), after `tenants FOR KEY SHARE`
        (`:289`), `warehouses FOR UPDATE` (`:296`), `pos_profiles FOR UPDATE` ordered by `id`
        (`:299`, `:362`), `pos_profile_users FOR UPDATE` ordered by `id` (`:371`),
        `pos_profile_item_groups FOR UPDATE` ordered by `id` (`:378`), `user_warehouses FOR
        UPDATE` ordered by `id` (`:386`), and `warehouse_stock FOR UPDATE` ordered by
        `item_id, id` (`:393`, with zero-stock re-check), and before `delete(posProfiles)`
        (`:400`); sibling writers lock their parent before child rows and align multi-row
        `FOR UPDATE` ordering by `id`:
        `src/app/api/users/[id]/warehouses/route.ts:207-208` (`warehouses FOR KEY SHARE`) →
        `:228-231` (`user_warehouses FOR UPDATE`, `PUT`, existing rows),
        `src/app/api/pos-profiles/[id]/item-groups/route.ts:142` (`pos_profiles FOR NO KEY
        UPDATE`, serializing both existing rows and new unique-key inserts against
        `PUT`/`DELETE /api/pos-profiles/[id]` and `DELETE /api/warehouses/[id]`) → `:158-161`
        (`POST`) and `:251` → `:271` (`PUT`), and
        `src/app/api/pos-profiles/[id]/users/route.ts:136` (`pos_profiles FOR NO KEY UPDATE`)
        → `:154-157` (`POST`), `:249` → `:278-281` & `:310-312` (`PUT`), `:393-396`
        (`DELETE`);
      - `src/lib/accounting/auto-post.ts:2866` (`postCommissionPayoutToGL`), locking
        `accounting_settings FOR SHARE` (`:2866`) and `cost_centers FOR KEY SHARE` (`:2889`)
        before `resolveKnetBankAccount` (`:2899`), called by
        `src/app/api/commission-payouts/[id]/route.ts` (`PUT`, which locks `tenants FOR KEY
        SHARE` at `:280` when `status === 'paid'`).

    The header rows these writers serialise on are locked `FOR NO KEY UPDATE`
    (Station 0189, R9–R10): `payment_entries` in `PUT`
    (`src/app/api/accounting/payment-entries/[id]/route.ts:156`), `submit`
    (`src/app/api/accounting/payment-entries/[id]/submit/route.ts:63`),
    `cancel` (`src/app/api/accounting/payment-entries/[id]/cancel/route.ts:64`),
    `reconcile`
    (`src/app/api/accounting/payment-reconciliation/reconcile/route.ts:75`) and
    `unreconcile`
    (`src/app/api/accounting/payment-reconciliation/unreconcile/route.ts:131`);
    `journal_entries` in `PUT`
    (`src/app/api/accounting/journal-entries/[id]/route.ts:120`), `DELETE`
    (`src/app/api/accounting/journal-entries/[id]/route.ts:275`, locking the header
    `FOR NO KEY UPDATE` before the draft check and `tenant_usage`, then upgrading on
    `delete(journalEntries)` at `:294` only after `tenant_usage` is held), `submit`
    (`src/app/api/accounting/journal-entries/[id]/submit/route.ts:60`),
    `cancel` (`src/app/api/accounting/journal-entries/[id]/cancel/route.ts:63`) and
    `lockReconciliationJournals` (`src/lib/customers/credit-limit.ts:280`); and
    `budgets` in `PUT` (`src/app/api/accounting/budgets/[id]/route.ts:118`);
    `pos_profiles` in `POST /api/pos-profiles/[id]/payment-methods` (`:135`),
    `POST`/`PUT /api/pos-profiles/[id]/item-groups` (`:142`, `:251`), and
    `POST`/`PUT /api/pos-profiles/[id]/users` (`:136`, `:249`, serializing with offline
    settlement's `pos_profiles FOR SHARE` and concurrent `PUT`/`DELETE` profile edits
    before touching unique keys or `tenant_usage`, while staying compatible with FK
    `FOR KEY SHARE`); and
    `tenants` in the four non-deleting tenant-scoped writers that also write tracked
    tables (`src/app/api/c/[slug]/setup/complete/route.ts:94`,
    `src/app/api/pos/offline/settings/route.ts:41`,
    `src/app/api/tenant/route.ts:129`, and
    `src/app/api/tenant/service-charge/route.ts:121`: each writes non-key columns of
    `tenants` only, so `FOR NO KEY UPDATE` still serializes concurrent updates,
    `FOR SHARE` readers, and `delete-tenant` (`FOR UPDATE`), while staying compatible
    with `FOR KEY SHARE` taken on `tenants` by `tenant_id` foreign keys after
    `lockTenantUsageForGL` in `PUT /api/accounting/settings`,
    `POST /api/accounting/setup`, `gl.ts`, etc.).
    Each of them writes non-key columns only, so the lock still serializes
    `PUT` / `submit` / `cancel` / `reconcile` / `unreconcile` / `DELETE` with one
    another, and the `RI_FKey_noaction_del` check (`FOR KEY SHARE`) that a parent
    delete runs on the referencing rows (`DELETE bank-accounts/[id]`,
    `DELETE accounts/[id]`, `DELETE modes-of-payment/[id]`, `DELETE fiscal-years/[id]`,
    `DELETE cost-centers/[id]`) never blocks on them: a writer that waits for the row
    of the parent does not hold a lock the check of that delete waits for.

    `src/app/api/purchases/[id]/payments/route.ts` locks `accounting_settings FOR SHARE`
    at `:269` and `cost_centers FOR KEY SHARE` at `:281` before inserting the tracked
    `purchase_payments` row (`:285`), which happens before `postPaymentToGL` (PR #439,
    Finding #2), so `accounting_settings`, `cost_centers` and `tenant_usage` are held in
    order before the accounts of the ledger are taken.

    **Unified accounting lock order (Station 0189):**
    `accounting_settings` → `bank_accounts` → `cost_centers` → `tax_templates` →
    `tenant_usage` (slot 12) → `period_closing_vouchers` / `budgets` /
    `modes_of_payment` / `journal_entry_items` / `tax_template_items` /
    `pos_profile_payment_methods` / `payment_ledger` → `fiscal_years` /
    `chart_of_accounts` (slot 13).
    All **40** standalone accounting/POS/payout/direct-GL handlers modified by Station `0189`
    take `tenants FOR KEY SHARE` strictly first (before any row lock or
    `lockTenantUsageForGL`; after `lockHierarchy` in `pos-profiles/[id]` `PUT` and
    `pos-closing-entries/[id]` `PUT` cancel, after `payment_entry_` advisory lock in
    `payment-entries` `POST`, and after legacy cutover advisory lock in
    `commission-payouts/[id]` `PUT` when `status === 'paid'`), matching company deletion
    (`src/lib/billing/delete-tenant.ts:233`,
    `src/app/api/account/companies/route.ts:685`):
    `settings` `PUT` (`:104`), `setup` `POST` (`:65`), `period-closing` `POST` (`:144`),
    `period-closing/[id]` `DELETE` (`:101`), `period-closing/[id]/submit` `POST` (`:53`),
    `modes-of-payment` `POST` (`:134`), `modes-of-payment/[id]` `DELETE` (`:178`),
    `payment-requests` `POST` (`:101`), `salary-components` `POST` (`:174`), `budgets`
    `POST` (`:137`), `budgets/[id]` `PUT` (`:95`) & `DELETE` (`:229`), `payment-entries`
    `POST` (`:276`), `payment-entries/[id]` `PUT` (`:148`), `payment-entries/[id]/submit`
    `POST` (`:55`), `payment-entries/[id]/cancel` `POST` (`:57`), `reconcile` `POST`
    (`:65`), `unreconcile` `POST` (`:122`), `accounts/[id]` `DELETE` (`:238`),
    `bank-accounts` `POST` (`:130`), `bank-accounts/[id]` `DELETE` (`:197`),
    `fiscal-years/[id]` `DELETE` (`:213`), `cost-centers/[id]` `DELETE` (`:206`),
    `journal-entries` `POST` (`:184`), `journal-entries/[id]` `PUT` (`:110`) & `DELETE`
    (`:263`), `journal-entries/[id]/submit` `POST` (`:52`),
    `journal-entries/[id]/cancel` `POST` (`:52`), `tax-templates/[id]` `PUT` (`:119`) &
    `DELETE` (`:229`), `recurring-entries/[id]/generate` `POST` (`:85`),
    `pos-profiles/[id]/payment-methods` `POST` (`:128`), `pos-profiles/[id]` `PUT`
    (`:135`) & `DELETE` (`:547`), `warehouses/[id]` `DELETE` (`:289`),
    `commission-payouts/[id]` `PUT` (`:280`, when `status === 'paid'`),
    `opening-balances` `POST` (`:344` auto & `:438` manual, before `createGLEntries` at
    `:348` / `:442`), `employee-advances/[id]/disburse` `POST` (`:69`, before
    `createGLEntries` at `:96`), `employee-advances/[id]/cancel` `POST` (`:53`, before
    `employee_advances FOR UPDATE` at `:63` and `reverseGLEntries` at `:90`), and
    `pos-closing-entries/[id]` `PUT` cancel (`:196`, after `lockHierarchy` at `:141` and
    before `pos_opening_entries FOR UPDATE` at `:211` and `reverseGLEntries` at `:249`).
    `lock_tenant_usage_for_gl` itself takes no `tenants` lock (documented pre-existing
    company-erasure vs multi-slot business flows outside those 40 handlers remain under
    **Violations** below).
    Every path that locks two of the accounting rows above follows this order, the POS
    writers of a tracked table included (`POST /api/sales`, `POST /api/sales/[id]/payments`):
      - `accounting_settings` before `bank_accounts`, `cost_centers`, `tax_templates` and `tenant_usage`:
        `src/app/api/accounting/settings/route.ts:104` (`tenants FOR KEY SHARE`) → `:111` →
        `:134` / `:142` → `:144`
        (`!existing` or clearing/changing an existing `defaultCostCenterId`; ordinary
        existing `UPDATE` never locks `tenant_usage`),
        `src/app/api/accounting/setup/route.ts:65` (`tenants FOR KEY SHARE`) → `:72` → `:74`,
        `src/lib/setup/create-seed-data.ts:259` (`createSeedData`, before
        `seedWarehouses` at `:261`) and `:1052` (`createMinimalDefaults`, before
        `insert(warehouses)` at `:1055`, both `accounting_settings FOR UPDATE` so
        `delete(accountingSettings)` in `seedChartOfAccounts` at `:1150` stays in order),
        `src/app/api/accounting/bank-accounts/route.ts:130` (`tenants FOR KEY SHARE`) →
        `:137` → `:143` → `:150`,
        `src/app/api/accounting/bank-accounts/[id]/route.ts:197` → `:207` → `:219` → `:241`,
        `src/app/api/accounting/accounts/[id]/route.ts:238` → `:252` → `:259` → `:265`,
        `src/app/api/accounting/fiscal-years/[id]/route.ts:213` → `:224` → `:227`,
        `src/app/api/accounting/tax-templates/[id]/route.ts:229` → Phase 1 (`:242/:245` →
        `:257/:260` → `:272/:275` → `:287/:290` → `:302/:305` → `:321/:324`) → `:340` →
        `:345` → `:402` → `:405`,
        `src/app/api/accounting/cost-centers/[id]/route.ts:206` → `:216` → `:221` → `:354`
        (unlocked MVCC checks across the 11 FK referencing columns plus application-level
        `cost_centers.parent_id` at `:235`–`:344` under `cost_centers FOR UPDATE`, so
        `RI_FKey_noaction_del` takes 0 locks on `sales` / `purchases` / document tables),
        `src/lib/accounting/auto-post.ts:2866` (`postCommissionPayoutToGL`, `FOR SHARE`) →
        `:2889` (`cost_centers FOR KEY SHARE`) → `:2899` (`resolveKnetBankAccount`),
        `src/app/api/warehouses/[id]/stock/route.ts:243` (`FOR SHARE`) → `:248`
        (`cost_centers FOR KEY SHARE`) → `:253` (`items FOR KEY SHARE`) → `:266`
        (`warehouse_stock FOR UPDATE`) → `:310` / `:381` (non-metadata; metadata-only skips
        accounting and item locks on existing rows `:270` and locks `:295` → `:300` → `:305`
        before `:310` when inserting a new row),
        `src/app/api/stock-adjustments/bulk/route.ts:38` (`warehouses FOR SHARE`) → `:63`
        (`accounting_settings FOR SHARE`) → `:74-75` (`items ORDER BY id FOR KEY SHARE`) →
        `:85-86` (`warehouse_stock ORDER BY item_id, id FOR UPDATE`) → `:116`
        (`update(warehouseStock)` with `RETURNING`) → `:128` (`insert(stockMovements)` /
        `track_storage` → `tenant_usage`),
        `src/app/api/purchases/[id]/payments/route.ts:269` (`FOR SHARE`) → `:281`
        (`cost_centers FOR KEY SHARE`) → `:285`,
        `src/lib/accounting/commission-statement.ts:92` → `:330` (the call at `:264`
        takes nothing again; called at `src/lib/commissions/statements/pay.ts:195`),
        `src/lib/payroll/process.ts:624` (the payroll run, `FOR UPDATE` at `:628`, before
        Step 11 `applySalonAdvanceRecoveries` at `:632` writes `advance_recovery_records`
        → `tenant_usage`) → `src/lib/accounting/salon-payroll.ts:231` → `:535` (called at
        `:292`),
        `src/lib/appointments/deposits/refunds.ts:433` (`readCustomerAdvancesAccount`,
        `FOR SHARE`, unconditional: the cash branch already holds the row at `:403`, and a
        `bank_transfer` / `wamd` refund takes it there) → `lockGLAccounts` (`:434`),
        `src/lib/accounting/customer-advance.ts:45` (`FOR SHARE`, `readCustomerAdvancesAccount`),
        `src/lib/appointments/deposits/collection.ts:249` → `:250`, and
        `src/lib/appointments/deposits/exceptions.ts:140` → `:141`;
      - `accounting_settings` before the first tracked insert of the POS (the row of the
        usage, slot 12, through `track_storage`):
        `src/app/api/sales/route.ts:2685` (`POST`, `readCustomerAdvancesAccount` →
        `FOR SHARE`) → `:2687` (`cost_centers FOR KEY SHARE`, when `costCenterId` is set,
        after the shift, the branch-bills lock, the policy and the restaurant
        order, and before the first tracked insert of its savepoint. The deposit key and
        the row of a deposit (slot 3) are taken on different sides of it: a sale that
        checks out an appointment takes them BEFORE the work order and the settings
        (`prepareDepositCheckout`, `:2386` → `deposits/checkout.ts:44` → `:64`), while a
        return of an invoice a deposit funded takes them AFTER the settings, at `:3004` →
        `:3013`; both rows are in **Verified paths**) and
        `src/app/api/sales/[id]/payments/route.ts:907` (`POST`, `postingSettings` →
        `FOR SHARE` for cash/card or customer-credit payment, condition at `:902`) →
        `:920` (`cost_centers FOR KEY SHARE`, when `sale.costCenterId` is
        set) → `insert(payments)` (`:950`);
      - `bank_accounts` before `cost_centers` and `tenant_usage`:
        `src/app/api/accounting/bank-accounts/[id]/route.ts:219` → `:241`,
        `src/app/api/accounting/bank-accounts/route.ts:143` → `:150`,
        `src/app/api/accounting/accounts/[id]/route.ts:259` → `:265`, and
        `src/app/api/accounting/bank-accounts/[id]/import-statement/route.ts:77` (FK
        `KEY SHARE` on `bank_transactions` insert before `track_storage`), and
        `src/app/api/accounting/payment-entries/route.ts:276` (`tenants FOR KEY SHARE`) →
        `:289` → `:305` → `:307` (`POST`, when `bankAccountId` / deduction `costCenterId`
        are set), and
        `src/app/api/accounting/payment-entries/[id]/route.ts:148` (`tenants FOR KEY SHARE`)
        → `:156` → `:292` (`PUT`, when `bankAccountId` is set) → `:307` (deduction
        `costCenterId`) → `:309` (`PUT`, when `references` or `deductions` is set);
      - `cost_centers` before `tax_templates` and `tenant_usage`:
        `src/app/api/accounting/cost-centers/[id]/route.ts:206` → `:216` → `:221` → `:354` (`DELETE`),
        `src/app/api/accounting/settings/route.ts:134` → `:142` → `:144` (`PUT`,
        `!existing` or clearing/changing `defaultCostCenterId`),
        `src/app/api/accounting/budgets/route.ts:137` → `:148` → `:166` (`POST`),
        `src/app/api/accounting/budgets/[id]/route.ts:95` → `:103` → `:110` (`PUT`),
        `src/app/api/accounting/payment-entries/route.ts:305` → `:307` (`POST`),
        `src/app/api/accounting/payment-entries/[id]/route.ts:307` → `:309` (`PUT`),
        `src/app/api/accounting/journal-entries/route.ts:184` → `:210` → `:214` (`POST`),
        `src/app/api/accounting/journal-entries/[id]/route.ts:110` → `:179` → `:186` (`PUT`),
        `src/app/api/accounting/recurring-entries/[id]/generate/route.ts:85` → `:144` →
        `:148` (`POST`),
        `src/lib/accounting/gl.ts:573` → `:575` (`createGLEntries`),
        `src/app/api/sales/route.ts:2687` (`POST`, before tracked inserts),
        `src/app/api/warehouses/[id]/stock/route.ts:248` → `:253` (`items FOR KEY SHARE`) →
        `:266` → `:310` / `:381` (`POST`, with metadata-only creation `:300` → `:305` →
        `:310` and existing-row metadata returning at `:270` without accounting locks),
        `src/app/api/sales/[id]/payments/route.ts:920` → `:950` (`POST`), and
        `src/app/api/purchases/[id]/payments/route.ts:281` → `:285` (`POST`);
      - `tax_templates` before `tenant_usage`:
        `src/app/api/accounting/tax-templates/[id]/route.ts:119` → `:122` → `:133` (`PUT`)
        and `:229` → Phase 1 (`supplier_quotations :242` → `insurance_estimates :257` →
        `sales_orders :272` → `layaways :287` → `purchase_orders :302` → `purchases :321`,
        parent-before-return `ORDER BY` at `:317`, batched `5000`-ID updates) → `:340` →
        `:345` → `:402` → `:405` (`DELETE`, after unlocked MVCC re-checks on `items :353` and
        the six document tables `:360`–`:395`, throwing on `404`/`400`/`409` to roll back
        Phase 1 atomically),
        `src/app/api/accounting/settings/route.ts:142` → `:144` (`PUT`, `!existing` or
        clearing/changing `defaultCostCenterId`),
        `src/app/api/items/[id]/route.ts:376` (`PUT`, `tax_templates FOR KEY SHARE` before
        `lockItemUnits` `:379` / `applyItemBaseLabelChange` `:383`), and
        `src/app/api/items/route.ts` (`POST`, `tax_template_id` FK `KEY SHARE` before
        `track_storage`);
      - `tenant_usage` before `period_closing_vouchers` / `budgets` / `modes_of_payment` /
        `tax_template_items` / `journal_entry_items`:
        `src/app/api/accounting/period-closing/[id]/submit/route.ts:53` → `:55` → `:62`,
        `src/app/api/accounting/period-closing/[id]/route.ts:101` → `:107` → `:113` → `:127`,
        `src/app/api/accounting/budgets/[id]/route.ts:110` → `:118` (`PUT`) and `:229` →
        `:234` → `:240` → `:256` (`DELETE`),
        `src/app/api/accounting/modes-of-payment/route.ts:134` → `:136` → `:138`,
        `src/app/api/accounting/modes-of-payment/[id]/route.ts:178` → `:183` → `:185`,
        `src/app/api/accounting/accounts/[id]/route.ts:265` → `:267`,
        `src/lib/accounting/commission-statement.ts:330` → `modes_of_payment`
        (`:186`, `FOR SHARE` at `:190`), and
        `src/lib/appointments/deposits/collection.ts:250` → `:251` → `modes_of_payment
        FOR SHARE` (`src/lib/accounting/modes-of-payment.ts:80`) and
        `src/lib/appointments/deposits/exceptions.ts:141` → `:142` → the same read,
        `src/app/api/accounting/payment-requests/route.ts:101` → `:114` →
        `insert(paymentRequests)` (`:116`, `mode_of_payment_id` FK `KEY SHARE` on
        `modes_of_payment`), and
        `src/app/api/accounting/payment-entries/route.ts:307` → `insert(paymentEntries)`
        (`:309`, FKs `KEY SHARE` on `modes_of_payment` and `chart_of_accounts`);
        `src/lib/accounting/modes-of-payment.ts:395` → `:398`, `:428` → `:431` and
        `:479` → `:480` (`ensureKnetModeOfPayment`: the writes into
        `modes_of_payment`, whose `default_account_id` FK takes `KEY SHARE` on
        `chart_of_accounts`);
        `src/app/api/accounting/tax-templates/[id]/route.ts:133` → `:134` → `:140`
        (`PUT`, the delete and re-insert of the items, `account_id` FK `KEY SHARE` on
        `chart_of_accounts`) and `:402` → `:405` (`DELETE`, cascading `tax_template_items`);
        `src/app/api/accounting/journal-entries/[id]/route.ts:186` → `:187` → `:190`
        (`PUT`, the delete and re-insert of the lines, `account_id` FK `KEY SHARE` on
        `chart_of_accounts`) and `:263` → `:275` → `:292` → `:294` (`DELETE`, cascading
        `journal_entry_items`);
        `src/app/api/accounting/payment-entries/[id]/route.ts:309` → `:337` → `:339`
        (`PUT`, the delete and re-insert of the references) and → `:370` → `:372`
        (the deductions, `account_id` FK `KEY SHARE` on `chart_of_accounts`);
        `src/app/api/accounting/payment-entries/[id]/cancel/route.ts:250` → `:251`
        (`POST`, `delete(paymentLedger)`);
        `src/app/api/accounting/payment-reconciliation/unreconcile/route.ts:58` → `:59`
        and `:104` → `:105` (`POST`, `delete(paymentLedger)`);
        `src/app/api/pos-profiles/[id]/route.ts:135` → `:355` (`pos_profile_users FOR
        UPDATE`) → `:371` (`pos_profile_item_groups FOR UPDATE`) → `:380` → `:381` (`PUT`)
        and `:547` → `:554` → `:586` (`pos_profile_users FOR UPDATE`) → `:599`
        (`pos_profile_item_groups FOR UPDATE`) → `:603` → `:604` (`DELETE`);
        `src/app/api/pos-profiles/[id]/payment-methods/route.ts:128` → `:135` → `:136` →
        `:137` (`POST`);
        `src/lib/pos/offline/settlement.ts:70` / `:100` (`warehouses FOR SHARE`) → `:72` /
        `:102` (`pos_profiles FOR SHARE`) → unlocked `pos_profile_payment_methods` reads
        (`:73` / `:103`);
        `src/lib/pos/offline/device.ts:106` (`profile`, `warehouses FOR SHARE` → `:112`
        `pos_profiles FOR SHARE`);
        `src/lib/branches/operations.ts:345` (`resolveShiftBranch`, `warehouses FOR SHARE` →
        `:360` `pos_profiles FOR SHARE`);
        `src/app/api/warehouses/[id]/route.ts:289` → `:296` → `:299` → `:362` → `:371`
        (`pos_profile_users FOR UPDATE`) → `:378` (`pos_profile_item_groups FOR UPDATE`) →
        `:386` (`user_warehouses FOR UPDATE`) → `:393` (`warehouse_stock FOR UPDATE`) →
        `:399` → `:400` (`DELETE`);
        `src/app/api/salary-components/route.ts:174` → `:176` → `:178` (`POST`,
        `insert(salaryComponents)`, `expense_account_id` / `payable_account_id` FKs
        `KEY SHARE` on `chart_of_accounts`).
    The POS writers follow the order as well: `POST /api/sales` takes
    `accounting_settings FOR SHARE` after the rows of slots 1–5 and before every tracked
    insert (both unsplit and split restaurant `settleKitchen` now run after `counter`,
    `items`, and `warehouse_stock` locks and before `INSERT sales`), and
    `POST /api/sales/[id]/payments` takes it after the customer (slot 8) and before the
    insert of the receipts. The order they used to take is a closed entry under
    **Violations** below.

    **The trust boundary of the lock.** The function is SECURITY DEFINER, and it refuses with
    the code 42501: a `NULL` company, a session whose `app.tenant_id` is empty or malformed,
    and a company that is not the company of the session. It relies on the `app.tenant_id`
    that `withTenant` / `withTenantTransaction` set on the session, and that is the SAME
    trust boundary as the RLS of the tenant tables. `app_user` keeps `SELECT` on
    `tenant_usage` (`drizzle/0073_rls_app_role.sql:20`, unchanged by
    `drizzle/0138_tenant_login_and_app_user_grants.sql:13`) and has no `INSERT`, `UPDATE`
    nor `DELETE` on it (`drizzle/0138_tenant_login_and_app_user_grants.sql:24`–`:53`). The
    function reads no counter and writes none: it only locks the row, and a row lock needs
    the `UPDATE` privilege that `app_user` lacks, which is why it runs SECURITY DEFINER. A
    raw `app_user` caller therefore cannot change the counters of `tenant_usage` through
    `lock_tenant_usage_for_gl`; it could change `app.tenant_id` itself and lock the row of
    the usage of another company, which costs that company a wait and returns nothing of its
    row.

    **The privileged login without a company.** The function lets one session through
    without `app.tenant_id`
    (`drizzle/0189_lock_tenant_usage_for_gl.sql:63`, the test of
    `pospay_salon_rule_posted`, `drizzle/0158_salon_automatic_commission.sql:577`): the
    session role is not set (`current_setting('role', true)` is `'none'`) and it is a
    superuser or bypasses the RLS (`rolsuper` or `rolbypassrls`). That is the direct
    connection of a maintenance script or of a test, which names the company and runs
    without `withTenant`. Such a session must still name the company of its
    `app.tenant_id` when it has one. Under `app_user`, and under any other role that is
    neither a superuser nor one that bypasses the RLS, an unset, empty, malformed or
    mismatched `app.tenant_id` always raises `42501` (proof
    `src/lib/db/__tests__/app-user-grants.pglite.test.ts`).
13. `chart_of_accounts` — the accounts of the ledger, `FOR NO KEY UPDATE`
    (`src/lib/accounting/gl.ts:479` in `acquireGLLocks` and `src/lib/accounting/gl.ts:694`
    in the second pass of `createGLEntries`), and the `fiscal_years` rows `FOR KEY SHARE`
    (`src/lib/accounting/gl.ts:444`) that precede them inside the same plan. The exact writer
    takes the `fiscal_years` row `FOR SHARE` (`src/lib/accounting/gl.ts:1211`) and the accounts
    `FOR NO KEY UPDATE` (`src/lib/accounting/gl.ts:1245`), and the settlement of a commission
    (`src/lib/accounting/commission-statement.ts:278`) and the payroll
    (`src/lib/accounting/salon-payroll.ts:550`, `:933`) take the `fiscal_years` row
    `FOR SHARE` as well. Then the writes themselves.

Slot 2b is implemented by Station 020 and its paths are in **Verified paths** below. Slot 3a is implemented by Station 022. Slots 2c and 3b remain **Phase 5 planned/conditional subpositions** recorded ahead of the implementation merges for Stations 023 and 024. They do not move anchors 1–13. Add each remaining station's paths to **Verified paths** only after it lands on `main` and passes its PG18 contention tests.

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
- **The delivery policy row after slot 2 and before slots 3 and 4.** The delivery decision
  determines whether the entire order may be accepted, so acceptance takes the branch policy
  row `FOR SHARE` (or the parent `branches` row `FOR SHARE` while no policy row exists)
  before the salon deposit key (slot 3), `restaurant_orders` / `sales_orders` (slot 4), the
  customer, the document counter and the GL accounts. Configuration writers take the same
  target `FOR UPDATE`, and first creation takes the parent branch `FOR UPDATE` and re-reads
  the policy after the parent lock. A reverse dependency (policy then parent) is never taken.
- **The work order before the invoice, for a return too.** The row of a return
  carries a `workOrderId` (`src/app/api/sales/route.ts:4363`), so its insert takes a
  `FOR KEY SHARE` on `work_orders` through `sales_work_order_id_work_orders_id_fk`.
  The return therefore locks that work order (`src/app/api/sales/route.ts:3145`, key
  share) BEFORE the invoice (`:3157`): the work order of the invoice it answers, and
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
  (`src/app/api/sales/route.ts:3004`, then `:3013`). Both come AFTER the settings
  (`:2685`); the checkout of an appointment sale takes the same key and row BEFORE the
  work order and the settings (`prepareDepositCheckout`, `:2386`). The payout of a deposit takes the same key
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
| `POST /api/sales` (sale) | shift `:1358` (`findOpenShiftOfCashier`, FOR UPDATE) → branch bills `:1892`, `:1900` → policy (delivery, restaurant-bill.ts:376 lockDeliveryPolicy FOR SHARE) → restaurant_orders (restaurant-bill.ts:379 lockBill FOR UPDATE) → deposit key → the row of the deposit (FOR UPDATE; `prepareDepositCheckout` `:2386` → `deposits/checkout.ts:44` → `:64`, an appointment sale only) → work_order `:2656` (FOR UPDATE, the invoice of a work order) → settings `:2685` (`readCustomerAdvancesAccount`, FOR SHARE) → `cost_centers :2687` (FOR KEY SHARE, when `costCenterId` is set, before the first tracked insert) → customers `:2810` (`lockCustomerRow`, called at `:2819`) → gift_cards `:4167` → counter `:4289` (`INV`) → items `:4292` (`FOR UPDATE`) → stock `:4294` (`warehouse_stock FOR UPDATE`, ordered by `item_id`) → kitchen batch (`:4299-4300` unsplit `!part` or `:4301-4304` split first/last; inserts `kitchen_orders` at `src/lib/pos/restaurant-kitchen.ts:188` → first row of the usage via `track_storage` → restaurant_customer_display_readiness FOR UPDATE (readiness.ts:44 via settleKitchen restaurant-kitchen.ts:332, subordinate to slot 4 restaurant_orders FOR UPDATE, zero track_storage trigger)) / insert `:4307` (first row of the usage via `track_sales_usage` / `track_storage` otherwise) → stock `:4692` (`finaliseSaleLineStock` re-lock) → row of the usage `gl.ts:390` (re-asserted, already held) → accounts of the ledger `gl.ts:479`, `:694` (reached from `sales/route.ts:5716` `postSaleVoucherToGL`, `:5757` `postSaleToGL`) |
| `POST /api/sales` (return) | shift `:1358` (`findOpenShiftOfCashier`, FOR UPDATE) → shift `:1391` (FOR UPDATE, a return only) → branch bills `:1892`, `:1900` → policy (delivery, restaurant-bill.ts:376 lockDeliveryPolicy FOR SHARE) → restaurant_orders (restaurant-bill.ts:379 lockBill FOR UPDATE) → settings `:2685` (`readCustomerAdvancesAccount`, FOR SHARE) → `cost_centers :2687` (FOR KEY SHARE, when `costCenterId` is set) → deposit key (`lockAppointmentDeposit` `:3004`, only a return whose invoice a deposit funded) → the row of the deposit (FOR UPDATE, `:3013`) → work_order `:3145` (key share, the work order of the invoice the return answers) → sale `:3157` (return origin) → customers `:3345` (`lockCustomerRow`, after the sale) → gift_cards `:4167` → counter `:4289` (`RTN`) → items `:4292` (`FOR UPDATE`) → stock `:4294` (`warehouse_stock FOR UPDATE`, ordered by `item_id`) → kitchen batch (`:4299-4300` unsplit `!part` or `:4301-4304` split first/last; inserts `kitchen_orders` at `src/lib/pos/restaurant-kitchen.ts:188` → first row of the usage via `track_storage` → restaurant_customer_display_readiness FOR UPDATE (readiness.ts:44 via settleKitchen restaurant-kitchen.ts:332, subordinate to slot 4 restaurant_orders FOR UPDATE, zero track_storage trigger)) / insert `:4307` (first row of the usage via `track_sales_usage` / `track_storage` otherwise) → stock `:4692` (`finaliseSaleLineStock` re-lock) → row of the usage `gl.ts:390` (re-asserted, already held) → accounts of the ledger `gl.ts:479`, `:694` (reached from `sales/route.ts:5716` `postSaleVoucherToGL`, `:5757` `postSaleToGL`) |
| `PUT /api/sales/[id]` (void) | branch bills `sales/[id]/route.ts:922` → restaurant_orders and split parts FOR NO KEY UPDATE (part lines keep FOR UPDATE; slot 4) → sales_orders → sale FOR UPDATE → customers `:971` → gift_cards `:1056` → items `:821` → stock `:832` (both in `lockVoidStockRows`, called at `:1169`; the loops re-lock the stock at `:1313`) → row of the usage `gl.ts:390` → accounts of the ledger `gl.ts:479`, `:694` (reached from `sales/[id]/route.ts:1642` `planGLReversals`, `:1657` `postVoidToGL`) → restaurant_customer_display_readiness FOR UPDATE (readiness.ts:44, reached from sales/[id]/route.ts:1760 syncOrderReadiness after GL when voidLinkedOrder is present, subordinate to slot 4 restaurant_orders FOR NO KEY UPDATE, zero track_storage trigger) |
| `POST /api/sales/[id]/payments` | shift `branches/operations.ts:750` → branch bills → split parent when present (slot 4 above) → sale FOR UPDATE → customers `:891` → settings `:907` (`postingSettings`, FOR SHARE) → `cost_centers` `:920` (FOR KEY SHARE, when `sale.costCenterId` is set) → insert of the receipts `:950` (row of the usage through `track_storage`) |
| `lockInvoiceExposure` | sale `customers/credit-limit.ts:244` → customers `:247` |
| `PUT /api/work-orders/[id]` (cancel) | estimates `work-orders/[id]/route.ts:518` → work_order `:527` → sale `tenant-references.ts:567` → users `:578` → customers `:589` → sale again `commissions/cancellation.ts:64` → payments `:134` → customers again `accounting/void-sale-credit.ts:36` → stock `work-orders/[id]/route.ts:1050` → row of the usage `gl.ts:390` → accounts of the ledger `gl.ts:479`, `:694` (reached from `work-orders/[id]/route.ts:1179` `planGLReversals`, `:1183` `postVoidToGL`, `:1199` `reverseGLEntries`) |
| `POST /api/work-orders/[id]/invoice` | shift `invoice/route.ts:134` (`findOpenShiftOfCashier`, FOR UPDATE) → branch bills `:141` (`lockBranchTableBills`) → work_order `:163` → customers `:285` (`lockReferences`) → counter `:709` → items `:725` → `lockItems :752` (first `warehouse_stock` lock for tracked parts) → insert `:818` (first row of the usage via `track_sales_usage` / `track_storage`) → stock `:938` (`warehouse_stock` FOR UPDATE re-lock) → row of the usage `gl.ts:390` (re-asserted, already held) → accounts of the ledger `gl.ts:479`, `:694` (reached from `invoice/route.ts:1102` `postSaleToGL`, `:1121` `postWorkOrderInvoiceWipToGL`) |
| `loadSimpleKinds` | estimates `tenant-references.ts:522` → work_order `:547` → sale `:567` → users `:578` → customers `:589` → vehicle `:600` → costCenter `:611` → serviceType `:622` → item `:633` → insuranceCompany `:644` → estimateTemplate `:682` → warehouse `:700` → branch `:711` → appointment `:729` |
| `lockDeliveryPolicy` | policy `src/lib/pos/delivery/locks.ts:37` (query `:44`, `.for(lockMode)` `:54`; FOR SHARE acceptance/create/header / FOR UPDATE configuration) → missing row: parent branch `branches` same mode (`:61`, `.for(lockMode)` `:65`) → policy re-read and lock if it appeared (`src/lib/pos/delivery/locks.ts:70`) |
| `POST /api/restaurant-orders` (delivery classification) | policy `restaurant-orders/route.ts:465` (`lockDeliveryPolicy`, FOR SHARE, or parent branch) → insert of the order `:500` |
| `POST /api/restaurant-orders` (`dine_in`) | branch bills `restaurant-orders/route.ts:480` (`lockBranchTableBills`) → table `:487` (`restaurant_tables` FOR UPDATE) → insert of the order `:500` |
| `PUT /api/restaurant-orders/[id]` (header) | shift (FOR SHARE) → branch bills `restaurant-orders/[id]/route.ts:496` (`lockTableBillWrites`: the open shifts of the branch FOR SHARE, then the branch-bills lock) → policy `:501` (`lockDeliveryPolicy`, FOR SHARE) → restaurant_orders `:503` (`lockBill`, FOR UPDATE) |
| `POST /api/restaurant-orders/[id]/confirm-delivery` | scoped non-locking pre-read `acceptance.ts:399` → policy `acceptance.ts:416` (`lockDeliveryPolicy`, FOR SHARE) → restaurant_orders `:424` (`lockBill`, FOR UPDATE) → order update and transactional audit |
| `POST /api/restaurant-orders/[id]/resume` | `lockBill` FOR UPDATE `resume/route.ts:35` (no earlier row lock) → update of the draft |
| `GET /api/restaurant-orders/delivery-areas`, `POST /api/restaurant-orders/delivery-quote` | no row locks (read-only evaluation) |
| `publishDeliveryPolicy` | policy `src/lib/pos/delivery/policy.ts:337` (`lockDeliveryPolicy`, FOR UPDATE, or parent branch) → areas and hours persistence of the configuration (no later locks) |
| Booking create | booking/staff key `booking/transaction.ts:24` → deposit key `booking/transaction.ts:26` → users `:8` → customers `booking/create.ts:122` |
| Booking change | booking/staff key `booking/transaction.ts:24` → deposit key `booking/transaction.ts:26` → users `:8` (no customer lock) |
| Layaway complete | layaway `layaways/[id]/complete/route.ts:109` → customers `:426` → counter `:437` → warehouse_stock `:480` → row of the usage `gl.ts:390` → accounts of the ledger `gl.ts:479`, `:694` (`postSaleToGL` from `layaways/[id]/complete/route.ts:665`) |
| Gift card redeem | sale `gift-cards/[id]/redeem/route.ts:149` (key share) → gift_cards `:162` |
| Shift close | shift `pos-opening-entries/[id]/close/route.ts:147` → branch bills `:171` → users `:229` |
| Held sale | shift `held-sales/[id]/route.ts:227` (share) → branch bills `:297` → held_sales `:308` |
| Payment entry cancel | tenants `accounting/payment-entries/[id]/cancel/route.ts:57` (FOR KEY SHARE) → payment_entries `:64` (FOR NO KEY UPDATE) → branch bills `:116` → sale `credit-limit.ts:244` → customers `:247` → row of the usage `:250` (re-asserted before `payment_ledger` delete `:251`) |
| `POST /api/restaurant-orders/[id]/picked-up` | branch bills (`lockBranchTableBills`) → `restaurant_orders` `FOR UPDATE` → `kitchen_orders` sorted `ASC` → `kitchen_order_items` sorted `ASC` → `restaurant_customer_display_readiness` `FOR UPDATE` → collection insert and audit |
| `PUT /api/sales/[id]` (void readiness sync) | reuses already-locked slot 4 `restaurant_orders` (`:934`) then calls `syncOrderReadiness` (`sales/[id]/route.ts:1760`) after GL to take `restaurant_customer_display_readiness` `FOR UPDATE` (`readiness.ts:44`); always subordinate to `restaurant_orders`, zero `track_storage`/`tenant_usage` trigger |
| `POST /api/sales` (display readiness & evidence) | `src/app/api/sales/route.ts` untouched; commercial and return eligibility is read read-only through `evidence.ts`, while `settleKitchen` (`restaurant-kitchen.ts:332`) takes `restaurant_customer_display_readiness` `FOR UPDATE` (`readiness.ts:44`) after slot 4 `restaurant_orders` `FOR UPDATE` (zero `track_storage`/`tenant_usage` trigger) |
| `GET /api/customer-display/snapshot` | `REPEATABLE READ READ ONLY`; zero writer or advisory locks |

## Violations

**Two documented pre-existing open violations** (outside the 40 standalone accounting/POS/payout/direct-GL handlers guarded by `tenants FOR KEY SHARE` in Station `0189`; multi-slot business flows such as `POST /api/sales`, `PUT /api/sales/[id]`, `POST /api/work-orders/[id]/invoice`, `POST /api/layaways/[id]/complete`, and `POST /api/pos-profiles/[id]/item-groups` already took business-table locks or `DELETE` `track_storage` before `INSERT` `tenants FOR KEY SHARE` prior to Station `0189`):

| Path | Order it takes | Meets in the opposite order |
|---|---|---|
| `PUT /api/sales/[id]` (void) creating a missing `warehouse_stock` row (`sales/[id]/route.ts:1325`) after an earlier loop iteration inserted `stock_movements` (`:1335`) | holds `tenant_usage` (slot 12) from the first line's `stock_movements` insert (`track_storage`), then waits on the unique key of a missing `warehouse_stock` row (`:1325`) | a concurrent `POST /api/warehouses/[id]/stock` metadata-only missing-row insert (`warehouses/[id]/stock/route.ts:310`), which claims that unique key before `track_storage` requests `tenant_usage` |
| Company erasure (`src/lib/billing/delete-tenant.ts:233`, `src/app/api/account/companies/route.ts:685`) vs pre-existing tenant writers that lock a tenant row or delete a tracked row before inserting a tenant-scoped row (e.g. `src/app/api/pos-profiles/[id]/item-groups/route.ts:161-173`, `POST /api/sales`) | writer locks a tenant table or fires `track_storage` (`tenant_usage`) on `DELETE` before `INSERT` takes `tenants FOR KEY SHARE` via `tenant_id` FK | company erasure locks `tenants FOR UPDATE` first, then deletes every tenant table and `tenant_usage` |

**Closed by Station 0189:**

- `POST /api/sales` unsplit restaurant `settleKitchen` (`sales/route.ts:2753` →
  `src/lib/pos/restaurant-kitchen.ts:184`) used to insert into `kitchen_orders`
  (`track_storage` → `tenant_usage`, slot 12) before `nextCounterNumber('INV')`
  (`:4289`, slot 10) and before `items` (`:4292`) / `warehouse_stock` (`:4294`).
  It now runs right next to split `settleKitchen` (`sales/route.ts:4299-4300` and
  `:4301-4304`), after `counter`, `items`, and `warehouse_stock` locks and before
  `INSERT sales` (`:4307`).

- `POST /api/sales` (`sales/route.ts` → `sale-finalisation.ts:686` → `auto-post.ts:3044`)
  and `POST /api/sales/[id]/payments` took `tenant_usage` (slot 12) through
  `track_sales_usage` / the insert of the receipts BEFORE `accounting_settings FOR SHARE`,
  and met the accounting writers that lock `accounting_settings FOR UPDATE` before
  `tenant_usage` (`setup`, `bank-accounts` POST/DELETE, `accounts/[id]` DELETE,
  `commission-statement.ts`, `salon-payroll.ts`) in the opposite order. The sale now reads
  the settings `FOR SHARE` after the rows of slots 1–5 and before its first tracked insert
  (`src/app/api/sales/route.ts:2685`, → `:2687` `cost_centers`), and the collection of a payment reads them before
  the insert of the receipts (`src/app/api/sales/[id]/payments/route.ts:907` → `:920` → `:950`).
- `PUT /api/accounting/budgets/[id]` and `DELETE /api/accounting/budgets/[id]` now take
  `tenant_usage` before the rows of the budgets
  (`src/app/api/accounting/budgets/[id]/route.ts:95` → `:103` → `:110` → `:118`, `:229` → `:234` → `:240`).

The three violations that were previously listed here are closed:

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
