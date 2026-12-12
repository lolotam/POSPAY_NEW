# Station 5.0 research and decisions

The [specification](spec.md) and its clarifications define the behaviour. The [restaurant walkthrough](../../docs/pospay/RESTAURANT_PILOT_READINESS.md) supplies the B1–B7 reproductions. The source baseline contains `0157_payment_shift.sql`. It still contains the B9 cash-only drawer implementation.

## 1. Where does an order start?

`src/app/c/[slug]/pos/page.tsx` stores `orderType`, `selectedTableId` and `restaurantOrderId` separately from the cart.

`handleTableSelect` creates an order as soon as a table is selected. The restaurant order POST creates an empty kitchen order and marks the table occupied. It sets the table status without establishing `currentOrderId`.

`addToCartWithModifiers` creates a local cart line first. It calls `sendItemToRestaurantOrder` only when `restaurantOrderId` already exists. That function posts an item and does not inspect the response. `ensureRestaurantOrder` therefore does not rescue additions made before table selection. Takeaway and delivery can remain entirely local.

`handleSendToKitchen` only shows a success toast.

`createRestaurantOrderSchema` currently requires a table for dine-in and an address for delivery. Both checks conflict with the approved behaviour.

**Decision.** Create the order and its first item in one transaction. Allow an unassigned dine-in order. Require its table only at submission or settlement. Keep delivery details optional. Persist each subsequent change before confirming the cart.

Use the existing `restaurantOrderItemId` field in `src/components/pos/types.ts` as the server identity. Keep `cartLineId` for rendering and component events.

**Alternative considered.** Creating the order only on send loses unsent work on reload and cannot support another cashier reopening the bill. Creating an empty order on table selection reproduces B4.

## 2. How does a table belong to a bill?

`restaurant_tables` already has `status`, `server_id`, `current_order_id` and `occupied_at`. `restaurant_orders` has `table_id`, `server_id` and `branch_id`.

The current availability check happens before the creation transaction. Two callers can both observe an available table. Cancellation and completion update the table by tenant and table ID alone.

`TableSelector` enables available and reserved tables. Occupied tables are disabled.

The `restaurant-tables` API uses `requireCompanyScreen`. This family has no branch stamp. `src/lib/branches/scope-coverage.ts` explicitly records that boundary. Restaurant orders have branch RLS and scoped list and detail handlers.

**Decision.** Serialize claims on the tenant's table row. Set `current_order_id`, `occupied_at` and `status` together. Check the current pointer before every release. Enforce one running dine-in bill per table in the database.

Preserve the company-wide table management boundary. A cashier authorized to see a running order can obtain its associated table identity through a scoped restaurant-order projection. Do not expose another branch's occupied table through a table-ID lookup or a conflict body. Preserve the existing restrictions on browsing unassigned tables.

Use `restaurant_orders.server_id` as the assigned server. When binding a table, carry its existing valid server assignment into an unassigned order. Check the user against the tenant and branch. Never substitute the current cashier or the person completing the sale.

**Alternative considered.** A client-only disabled button cannot enforce ownership. A new branch scheme for all restaurant tables would expand the station into a separate hierarchy migration.

## 3. What represents one submission?

`restaurantOrdersRelations` currently declares `kitchenOrder: one(kitchenOrders)`. The database already has a `restaurant_order_id` on `kitchen_orders`. There is no need for a separate batch header.

The item POST finds the first kitchen order for the restaurant order. It inserts both the restaurant and kitchen items. The item PUT can propagate a status to every kitchen row for the restaurant line. The DELETE physically deletes kitchen rows.

`kitchen_order_items` stores identifiers and status. Its displayed quantity, name, modifiers and notes currently come from the mutable restaurant order item. The list route counts rows for its status totals.

**Decision.** Change the restaurant relation to `many(kitchenOrders)`. A successful send inserts one kitchen order and one kitchen line per outstanding restaurant line. Store the submitted quantity on that kitchen line.

Keep preparation instructions immutable once a line has been sent. An instruction replacement withdraws the affected original quantity and creates a new unsent order line. This preserves the original instructions without copying the entire restaurant item into every kitchen row.

Use the existing kitchen order UUID for identity. Use a per-order sequence for the displayed batch number and deterministic newest-first correction order. Allocate it under the parent lock.

**Alternative considered.** Reusing one kitchen order for a whole dinner cannot preserve independent batch status, notification identity or the Q1 distinction between earlier and newly submitted work.

## 4. Which quantities are authoritative?

A single restaurant quantity and a single preparation status cannot represent two submitted portions and three held portions of the same line.

**Decision.** Keep `restaurant_order_items.quantity` as the current billable quantity. Calculate sent quantity from the original kitchen allocations less their retractions. Calculate unsent quantity as the difference between billable and sent quantities.

A kitchen line's original submitted quantity never changes. Its retracted amount comes from the audit rows. Avoid separate writable sent and unsent counters.

Increase the billable quantity without changing kitchen rows. Reduce unsent units first. Walk the remaining submissions in descending batch order when a reduction exceeds the unsent amount.

A fully withdrawn restaurant line remains available for history with quantity zero. Exclude it from all billable readers, sales, recipe calculations and restaurant item reports. `src/lib/reports/business-specific.ts` currently counts distinct orders by restaurant line and must exclude retained zero-quantity lines.

**Alternative considered.** Physically deleting a submitted line destroys preparation and audit history. Maintaining independent writable counters adds another source of disagreement after a retry.

## 5. What is a sent-item void?

`OrderDetailDrawer` uses `CancellationReasonModal` with `documentType="sales_order"`. The modal loads `/api/cancellation-reasons?documentType=sales_order`. The restaurant seed in `src/lib/setup/seed-data.ts` includes Customer left, Kitchen issue, Ingredient unavailable, Long wait time and Wrong order.

`CancellationReasonModal` also supports a free-text choice. Q2 explicitly requires a reason from the existing list.

`manageRestaurantOrders` currently includes owner, manager, chef and waiter by default. `createSales` has a different role set. `voidSales` concerns completed sales.

**Decision.** Apply `requirePermission(session, 'manageRestaurantOrders')` to sent-item corrections. Use the existing reason source. Verify the submitted reason against the tenant's active list on the server. Keep the existing built-in fallback when the configured list is absent. For sent-item voids, do not accept arbitrary text as a replacement for a listed reason.

Record one immutable allocation per affected kitchen line. Include a shared correction ID, actor, time, quantity, value and reason. Keep acknowledgement metadata on that record. The kitchen reads unacknowledged allocations independently of active tickets.

An acknowledgement affects presentation only. A served line retains its served status after a financial correction. A partial withdrawal of an active line preserves the preparation status of its remaining units.

The accounting definition of value, count and shift attribution requires the decisions listed in [plan.md](plan.md#open-questions).

**Alternative considered.** A generic activity message cannot reliably reconstruct a partial withdrawal, acknowledge it, or calculate exact grouped values. `voidSales` and a new PIN would contradict Q2.

## 6. How should settlement interact with submission?

The POS builds a sale request with `cartItems`, `payments`, adjustments, `restaurantOrderId` and `tipAmount`. `POST /api/sales` checks `createSales`. It resolves the shift and branch, reserves the idempotency key, locks the restaurant order and checks both directions of the sale association.

The sale transaction sets `restaurant_orders.sale_id`. A second payment key for the same order is refused. `runPostSaleSteps` later calls order PUT with `status: 'completed'`, `skipSaleCreation: true` and the sale ID.

The order route supports `open` to `closed`, then `completed` or `cancelled`. The existing linked-sale exception permits completion from `open`. It validates the provided sale, copies totals and handles recipe stock and table release. A repeat completion for the same sale returns the original order.

The drawer's current unlinked completion creates a cash sale. B9 belongs to the payments lead and lands first.

**Decision.** Extend both financial writers at the point where the order is locked and before the first financial effect. Validate the saved bill, then call the same transaction-bound submission operation. Write the sale and tenders using the accepted bill. Apply Q1 visibility changes in the payment transaction.

For POS payment, preserve the existing linked completion step. A failed completion leaves a discoverable paid order with editing and payment disabled. Complete it against its original sale. Never submit another batch during recovery.

For drawer completion, integrate with the payments lead's merged tender writer. Preserve its payment authorization, shift requirements and accounting behaviour.

**Alternative considered.** Sending through a separate HTTP call before or after payment creates a failure window. Retrying the sale to finish the restaurant order risks duplicate payment and stock deductions.

## 7. When does kitchen work leave the display?

The active kitchen list currently selects pending, preparing and ready kitchen orders. Cancellation changes the kitchen header, while completion leaves kitchen work visible. The ticket PUT can set all its child statuses directly.

**Decision.** Derive paid state from the associated sale. Add `left_screen_at` on the ticket. Keep payment, departure and preparation separate.

- Unpaid close changes neither payment nor kitchen visibility.
- Earlier dine-in batches leave at payment.
- A batch sent by the dine-in settlement remains until bumped or fully served.
- Paid takeaway and delivery batches remain until bumped or fully served.
- Explicit bump removes a ticket without claiming that its lines were served.
- The last actual served update removes the fully served ticket.
- Cancellation retracts outstanding units and removes active work. Its unacknowledged notices remain.

Use the identity returned by the settlement send operation to distinguish the new dine-in batch. No permanent settlement-origin flag is necessary.

**Alternative considered.** Marking everything served at payment corrupts preparation history. Hiding every completed restaurant order would lose the takeaway, delivery and automatic-send cases in Q1.

## 8. Why does All Ready fail?

`handleMarkAllReady` in `restaurant/kitchen/page.tsx` sends each pending or preparing item directly to ready. It awaits `fetch` without checking the response. `handleMarkAllServed` has the same unchecked-response pattern.

The item route defines `validItemTransitions`. A pending item can move to preparing or cancelled. Preparing can move to ready or cancelled. Ready can move to served or cancelled. Served and cancelled are terminal.

**Decision.** Use one server-side ticket action. Lock the order and ticket, then process eligible lines in stable order. Apply each permitted transition explicitly. Use a savepoint per eligible line so one rejected line can be reported without losing successful lines.

Return confirmed statuses and per-line outcomes. Treat a transaction-wide failure as a failed request. Refresh after an unknown response. A retry processes only the remaining eligible lines.

Use the same transition function for individual changes and the existing Mark Served action. Remove the ticket-level blind update that overwrites terminal items.

**Alternative considered.** Allowing pending directly to ready weakens the workflow. A browser loop cannot reliably communicate partial success or coordinate concurrent cooks.

## 9. How do retries and stale changes interact?

`src/lib/idempotency/server.ts` supplies `parseIdempotencyKey`, `hashRequest`, `resolveMembership`, `runIdempotentWrite` and `AbortWrite`. A completed reservation returns its stored response with `Idempotent-Replay: true`. Reusing a key with another request gives 422. An in-progress reservation gives 503.

The wrapper records the operation branch. It checks membership and branch access on replay. A non-2xx handler result aborts the write.

`src/lib/pos/checkout-intent.ts` persists the exact request before submission. Its existing kinds are `sale` and `return`. Its submission helper uses POST. `classifyResponse` recognizes a readable successful sale by ID. Unknown outcomes retain the original attempt.

The restaurant order PUT currently accepts optional `expectedUpdatedAt` and compares whether the server time is later than the submitted time.

**Decision.** Extend the existing client intent support to the restaurant write actions that need recovery. Preserve the original method, URL, body and key. Keep the existing sale and return storage contract readable.

Require an exact confirmed version for bill mutations, sends and new payments. Use a strictly increasing millisecond-compatible `updated_at` under the row lock. The server rejects an older or future version. A missed millisecond must not let two edits through.

Resolve an authorized replay before applying the stale-write check. A newly submitted action receives the current order on a scoped conflict. The client refreshes before offering to reapply it.

**Alternative considered.** A second token store or an additional event ledger would duplicate station 1.10. Disabling the button alone does not protect against another device.

## 10. Which money path should be used?

The two restaurant item routes duplicate `recalculateOrderTotals`. Their calculation uses `mulMoney`, `sumMoney`, per-item tax templates and exclusive tax amounts. Header changes in the order route use separate arithmetic.

`addToCartWithModifiers` combines the item selling price and modifier prices. `CartPanel` permits price and quantity changes. The POS uses numeric UI values and a proportional discount ratio before tax calculation.

The sale writer already uses `resolveSalePosProfileRules` and `resolveCartLinePrices` in `src/lib/pos/profile-rules.ts`. It validates modifier membership and catalogue prices. The sale path also has legacy client tax comparison tolerances.

`src/lib/money/money.ts` exposes `toMinor`, `fromMinor`, `parseMoneyInput`, `mulMoney`, `sumMoney`, `addMoney`, `subMoney`, `percentOf`, `allocate`, `allocateInclusiveTaxes`, `compareMoney` and `toDbAmount`.

**Decision.** Consolidate restaurant pricing and tax calculation with the existing profile and tax rules. Resolve modifier membership and accepted prices on the server. Preserve the original accepted price while reopening. Apply any authorized price change through a confirmed order mutation.

Use exact decimal text through the restaurant calculation, sale comparison and snapshots. Keep bigint fils for arithmetic. Extend the existing tax calculation at its exact-text boundary where its numeric result would otherwise become an input to another money operation.

Keep inclusive taxes inside the price. Add exclusive tax once. Preserve the existing discount, tip, customer exemption, loyalty and tender policies. Reject any restaurant mismatch at currency precision, including one fils. Compare the full line set even if the total matches.

The observed `delivery_fee` treatment is inconsistent. The PM kept it out of 5.0 (Q6); today's behaviour is preserved and a separate ticket went to the payments lead.

**Alternative considered.** Copying the browser total into the order allows B3 to remain hidden until checkout. Repricing all submitted items from the current menu loses the accepted bill after a handover.

## 11. Which receipt is actually printed?

`printReceiptForSale` fetches `/api/sales/[id]`. It constructs receipt HTML inside `src/app/c/[slug]/pos/page.tsx` and calls `quickPrint('receipt', ...)`. Both automatic and manual printing use it.

`src/components/print/templates/ReceiptTemplate.tsx` exists separately. It is not the renderer called by this POS function.

The current receipt includes item names, prices, totals, discounts, performers, serial numbers, payments and change. Sale items have no persisted restaurant modifiers or preparation notes.

**Decision.** Snapshot the accepted service details on the sale and instructions on each sale item. Read these fields from the sale detail API. Extend the actual inline receipt renderer. Escape all stored text. Keep the current paper size selection, direction, tender and change handling.

**Alternative considered.** Looking up the current table, user or modifier catalogue during a reprint produces a different receipt after reassignment or menu changes.

## 12. Where do void summaries belong?

`ShiftCloseModal` reads `GET /api/pos-opening-entries/[id]`. Its preview uses `calculatedTotals`. Closing calls `POST /api/pos-opening-entries/[id]/close`. The close route locks the opening, computes drawer totals and returns `summary`, reconciliation and the closing entry.

`GET /api/pos-daily-summary` checks `managePOS` and resolves report branch access. Its existing shift list is based on `pos_closing_entries.closing_time`. The page subscribes to `pos-shift` and `pos-closing`.

An opening belongs to a user. An order records `created_by` and `server_id`, but currently discards the `posOpeningEntryId` used to derive its branch.

**Decision.** Group immutable retraction facts by the actual voiding user. Read the same aggregate for preview and final close. Include it in the existing daily result. Keep the count and value outside trade sales, payment amounts, reconciliation and expected cash.

Store the applicable opening on the audit fact. Serialize attribution with shift close. The approved rule must cover a waiter correcting another cashier's bill and the remaining shift cases in the plan.

**Alternative considered.** Grouping by the eventual sale misses cancelled bills. Grouping by `created_by` reports the wrong employee. Joining retractions through payment rows multiplies the value of split-tender orders.

## 13. How should connected devices receive changes?

`logAndBroadcast` supports deferred effects. The sale route wraps the tenant operation in `withDeferredEffects` and calls `flushEffects` after commit.

`restaurant-order` and `kitchen-order` are branch-scoped entity types. The WebSocket server filters branch messages. Scoped connections receive change identity. The `table` entity is company-only.

`useRealtimeData` debounces refreshes. Its disconnected polling fallback defaults to 15 seconds.

**Decision.** Defer broadcasts for all related writes. Publish exactly one `kitchen-order` creation for each newly committed batch. Use the batch ID to retrieve the confirmed scoped details. A scoped notification and its detail read together identify the order, submitted quantities and instructions.

Use ordinary updates for status, retractions, payment and acknowledgement. Deduplicate deliveries by batch identity. A replay does not publish a new creation.

Check action permission as well as tenant and branch when delivering restaurant events. Protect both WebSocket and SSE paths. Revalidate scope after membership changes. Keep optional service data and financial audit details out of general invalidations.

Refetch the current bill, kitchen list, outstanding notices and table availability on reconnect. Do not present a cached disconnected view as confirmed.

**Alternative considered.** A new event store or durable offline queue exceeds the approved scope. Socket delivery alone cannot guarantee receipt during disconnection. The persisted batch and reconnect read provide recovery.

## 14. What is excluded?

The design adds no course, seat, kitchen station, scheduling, printer integration, configurable workflow, offline queue or bill splitting feature.

B8 and B9 remain with payments. B10 and B11 remain with the UI lead. B14 is a connected-browser recheck. The separate B15 cookie-domain issue is outside this station.
