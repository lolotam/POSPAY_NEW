# Station 5.0 research and decisions

The [specification](spec.md) and its dated clarifications define behaviour. The [restaurant walkthrough](../../docs/pospay/RESTAURANT_PILOT_READINESS.md) supplies the B1–B7 reproductions.

The inspected migration baseline ends at `0157_payment_shift.sql`. The inspected drawer completion still contains the cash-only B9 implementation. Integration must use the payments lead's merged writer.

## 1. Where does a restaurant bill start?

`src/app/c/[slug]/pos/page.tsx` holds `orderType`, `selectedTableId`, `restaurantOrderId` and cart state separately.

`handleTableSelect` creates a restaurant order on table selection. The order POST immediately creates a kitchen header and occupies the table.

`addToCartWithModifiers` adds a local line. It calls `sendItemToRestaurantOrder` only when an order already exists. The request does not check its response. `ensureRestaurantOrder` therefore cannot recover items already entered without a table.

`handleSendToKitchen` only displays a success message.

`createRestaurantOrderSchema` requires a dine-in table and a delivery address. Both validations conflict with the approved behaviour.

**Decision.** Create the order and initial items together on the first confirmed addition. Allow unassigned dine-in orders and optional delivery details. Require the dine-in table before sending, closing for settlement or paying.

Use the existing `restaurantOrderItemId` field in `CartItem` for stable server identity. Keep the rendering identity in `cartLineId`.

Save every confirmed quantity, price, modifier, note, performer and applicable adjustment change on the order. Preserve the last confirmed bill while a change is outstanding or rejected.

**Alternative considered.** Creating the order only at send loses held work on reload. Creating it on table selection reproduces B4.

## 2. How does a table belong to a bill?

`restaurant_tables` contains `status`, `current_order_id`, `occupied_at` and `server_id`. The restaurant order contains `table_id`, `server_id` and `branch_id`.

The current availability check occurs before the creation transaction. Cancellation and completion release a table using its ID and tenant without confirming the current owner.

`TableSelector` permits available and reserved tables. It disables occupied tables.

The table directory uses `requireCompanyScreen`. `src/lib/branches/scope-coverage.ts` identifies the family as company-only because restaurant tables carry no branch stamp.

**Decision.** Preserve station 1.9b. Company-authorized users browse and claim available tables. A scoped user recovers authorized occupied bills through `restaurant_orders.branch_id` and the running-bills projection.

Serialize table claims on the tenant table row. Set the current pointer, occupancy time and status together. Enforce one running dine-in bill per table. Release only the matching pointer.

Keep the order's assigned server. Copy an existing valid table assignment to an unassigned order at binding. Check the user against the tenant and branch. The reopening or settling cashier does not replace that person.

**Alternative considered.** A client-side disabled button cannot enforce concurrency. Expanding the table directory to branch scope would change the existing platform decision. That work has a separate platform ticket.

## 3. How do saved bills survive navigation?

The POS's generic Hold action stores a held sale and calls `clearCart`. That clears `restaurantOrderId`. The Recall path reconstructs generic lines and can lose restaurant item identity, instructions and submission state. The sale schema permits a missing restaurant order reference.

**Decision.** Apply Q10 in the presentation and server paths.

Hide Hold while a restaurant order is attached. Guard its handler and keyboard paths. Do not create a generic held sale from an attached restaurant bill.

Replace generic Recall for restaurant bills with a scoped running-bills picker. Use the existing restaurant order list and detail routes. Include open and unpaid closed bills across dine-in, pre-table dine-in, takeaway and delivery. Identify paid pending-completion orders separately.

Require the restaurant association at the server for applicable restaurant-mode POS sales. Resolve the business and sale context from authenticated and validated server data. A missing client order type cannot turn an ordinary restaurant POS checkout into an unlinked sale.

Preserve unrelated retail sales, returns and existing non-restaurant workflows.

**Alternative considered.** Extending `held_sales` with another copy of the bill would produce two mutable representations of the same order.

## 4. What represents a submission?

`restaurantOrdersRelations` currently uses `kitchenOrder: one(kitchenOrders)`. The existing `restaurant_order_id` supports multiple kitchen headers.

The item POST finds the first kitchen order and creates its kitchen item immediately. Item PUT can propagate a preparation status to every matching kitchen row. DELETE physically removes kitchen rows.

`kitchen_order_items` currently contains no submitted quantity. Kitchen reads obtain quantity and instructions from the mutable restaurant item. The list route counts rows when calculating progress.

**Decision.** Use `many(kitchenOrders)`. Create a header for each non-empty successful send. Store an immutable submitted quantity per kitchen line. Keep the kitchen order UUID as the batch identity. Allocate a per-order batch sequence under the order lock.

Keep the original restaurant line's preparation instructions when it has submitted history. An instruction change creates a separate replacement line when required.

The restaurant item routes may no longer update kitchen statuses directly or delete submitted history.

**Alternative considered.** A single ticket for the whole bill cannot preserve earlier progress, support multiple notifications or distinguish an automatic settlement submission under Q1.

## 5. How are sent, held and withdrawn quantities calculated?

An order line can contain two already submitted units and three held units. One preparation status cannot represent them.

**Decision.** Keep `restaurant_order_items.quantity` as the current billable quantity. Calculate effective sent quantity from submitted allocations less audited withdrawals. Calculate held quantity from billable quantity less effective sent quantity.

Quantity reductions consume held units first. A remaining reduction consumes the newest submitted units first.

An instruction replacement is a distinct operation. It carries `affectedQuantity` and `affectedSentQuantity`. The latter identifies the submitted portion of the replacement. The difference is the held portion. This allows one sent burger to be replaced without changing three held burgers on the same line.

Allocate the selected sent quantity against the newest batches first. Keep unaffected units and their statuses on the original line. Create an unsent replacement with its own ID and accepted price. A note-only replacement retains the original price.

Keep zero-quantity lines where history depends on them. Exclude them from the bill, sale, ingredients and item report calculations. The restaurant item aggregation in `src/lib/reports/business-specific.ts` must exclude retained historical lines from its distinct order count.

**Alternative considered.** An absolute new quantity and new modifiers alone cannot identify which portion of a mixed line is being replaced. Separate writable sent and held counters introduce additional synchronization work.

## 6. How are ring-time prices protected?

`addToCartWithModifiers` combines selling price and modifier prices. The existing sale writer calls `resolveSalePosProfileRules`, `resolveCartLinePrices` and `checkPosProfileRules` against current catalogue data.

`src/lib/pos/profile-rules.ts` resolves modifier prices and item links. It currently filters the modifier tenant without qualifying every joined group and item association.

The restaurant item routes duplicate `recalculateOrderTotals`. They use exact money helpers and tax template resolution. The existing sale path also contains numeric coercion, floating discount allocation and client tax comparison tolerances.

**Decision.** Q7 establishes the point of price acceptance.

Validate a new item, changed modifier selection or requested price override against the tenant's current catalogue and applicable profile rules. Preserve accepted modifier names, IDs and decimal-text prices. Persist the final modifier-inclusive unit price.

An unchanged line keeps its accepted price through reload, handover, send and settlement. A quantity-only change uses that price. A note-only replacement keeps it. A changed modifier selection receives its newly validated price on the replacement portion only.

At settlement, validate the request against stored order lines. Keep the existing profile checks for current financial authority and applicable adjustments. Do not compare an accepted restaurant line to today's menu or reject it because a modifier was later deactivated.

Use `parseMoneyInput`, `toMinor`, `fromMinor`, `mulMoney`, `sumMoney`, `addMoney`, `subMoney`, `percentOf`, `compareMoney` and `toDbAmount` from `@/lib/money` where appropriate. Preserve exact text through new calculations.

The shared sale-schema coercion and floating discount allocation remain payments-owned under Q8. Do not introduce another discount policy, tip reconstruction or loyalty allocation. Keep the exact restaurant comparison independent of the existing broad tax tolerance.

**Alternative considered.** Checking current menu prices at payment can change an accepted bill or prevent an authorized cashier from completing it.

## 7. Which shared reads need tenant work?

`resolveTaxTemplatesForItems` selects items and tax templates by ID. `resolveTransactionTaxTemplate` also loads a template by ID. The default-template readers use the tenant's settings but require an explicit tenant predicate on the referenced template and its children.

The modifier query joins `modifiers`, `modifier_groups` and `modifier_group_items`. All sides need explicit tenant qualification.

Opening detail initially loads `pos_opening_entries` by ID before checking `visibleRow`. Several nested relationships are loaded through unqualified associations.

**Decision.** Pass the tenant ID through the shared tax resolver signatures and their callers. Qualify `items`, `tax_templates`, `tax_template_items` and the relevant default and transaction-level template reads. Update affected work-order callers to supply the existing tenant identity without changing their tax policy.

Qualify the modifier group and linking rows in addition to the modifier itself. Validate every foreign item, staff, account and customer reference inside the current scope.

Read opening headers with tenant and ID. Qualify balances, register, warehouse, user, related sales, active closing and reconciliation children. Apply the same discipline to restaurant, kitchen and sale detail projections.

Exercise deliberately foreign associations in restricted-role PGlite tests.

**Alternative considered.** RLS alone does not satisfy Constitution I. Filtering only the top-level entity leaves the shared dependencies outside the design guarantee.

## 8. How are performer shares restored?

Restaurant POS service lines already call `performersForNewLine` and `updatePerformers`. `CartPanel` renders `PerformerPicker` for service items.

The existing `sale_item_performers` table requires a sale item. It cannot hold a running restaurant order's shares.

**Decision.** Add an optional performer JSONB field to `restaurant_order_items`. Use the current `{ userId, shareBps }` representation. Reuse `validatePerformerShares`, `normalizePerformers`, `performersSignature` and the existing branch staff checks.

Validate assignments at save and settlement. Reopening uses persisted shares. A split replacement inherits the accepted shares unless changed through an authorized edit.

Write the existing sale performer records through the existing payment writer. Keep assigned server and performer allocation distinct.

**Alternative considered.** A second performer table or commission subsystem has no current caller.

## 9. What constitutes a sent-item void?

`OrderDetailDrawer` uses `CancellationReasonModal` with `documentType="sales_order"`. It loads `/api/cancellation-reasons?documentType=sales_order`. Restaurant-specific seeded reasons live in `src/lib/setup/seed-data.ts`.

The modal supports a free-text alternative. Q2 requires a listed reason for submitted-item withdrawal.

`manageRestaurantOrders` includes owner, manager, chef and waiter by default. `voidSales` concerns completed sales.

**Decision.** Use `requirePermission(session, 'manageRestaurantOrders')`. Check the active cancellation list server-side. Preserve the existing built-in fallback when the configured list is absent. Arbitrary free text cannot authorize a submitted-item withdrawal.

Create an immutable audit allocation for every affected kitchen line. Group allocations using a single correction UUID. Stamp the actual actor and one confirmation time.

Q4 counts one affected restaurant line per correction. The exact value is the withdrawn submitted quantity multiplied by the original modifier-inclusive unit price, before header discount and tax.

Preserve served history. Do not reopen preparation for a withdrawn served portion. A kitchen notice stays outstanding until acknowledged, even after cancellation or payment.

**Alternative considered.** Generic activity messages cannot allocate partial withdrawals reliably. A new PIN or `voidSales` requirement contradicts Q2.

## 10. How is the shift and report day selected?

`findOpenShiftOfCashier` in `src/lib/branches/operations.ts` accepts tenant, user and optional branch. It selects an open shift under `FOR UPDATE`.

Opening detail uses authentication and branch visibility. Opening list uses effective `manageSales` to determine whether the user may list colleagues' shifts. Close requires `createSales`, an accessible opening, matching register and ownership or the literal owner or manager role.

The existing daily summary requires `managePOS`. It builds `dayStart` and `dayEnd` using server-local `Date` construction. It reads closing rows by `closing_time`. Its current closing query does not exclude every cancelled closing.

**Decision.** Record the voiding user's applicable open shift at confirmation on the audit record only. Use the existing opening lock order. Store null when no applicable opening exists. Never infer a shift from the eventual sale.

Shift detail and close group the records attributed to that opening by `voided_by`. Preserve the existing access checks for each surface. A same-branch colleague who can read opening cash details through the existing detail route receives the same void section. The opening list and close retain their own stricter checks.

Q9 uses the existing server-time interval for `voided_at`. Query the audit records directly. Include unassigned voids and withdrawals on cancelled bills. Do not join through closing rows. Leave the current trade closing population alone.

Cancellation and reclose of a shift never duplicate or reassign an audit row. Historical opening results use the applicable active closing cutoff.

**Alternative considered.** Stamping the original order's opening would misattribute handover corrections. Joining closing or payment records would omit unassigned voids and could multiply a withdrawal.

## 11. How does settlement become atomic?

`POST /api/sales` uses `createSales`, the existing idempotency reservation, resolved branch and opening, restaurant-order locking and both directions of the sale association.

The sale transaction sets `restaurant_orders.sale_id`. A different payment key cannot invoice the order again.

`runPostSaleSteps` calls order PUT with `status: 'completed'`, `skipSaleCreation: true` and the original sale ID. The order route supports the linked-sale exception from `open`. It also handles ordinary `open`, `closed`, `completed` and `cancelled` transitions.

The drawer completion currently has independent financial code. The payments lead owns B9, product-stock and GL parity, and the existing tip recovery defect.

**Decision.** Rebase on B9. Both settlement writers call the same transaction-bound submission function after locking and validating the persisted order. Any failed submission aborts the enclosing financial transaction.

Reuse each writer's current sale, payment, cash, stock, recipe, customer balance and GL effects. Station 5.0 supplies the confirmed bill and kitchen operations. It introduces no second financial writer.

POS payment preserves the linked completion step. A failed completion leaves an immutable paid order. A later authorized completion reuses the linked sale without another submission.

PR 2 requires the payments parity fix and a PGlite comparison of both writers, including either writer winning a settlement race.

**Alternative considered.** Sending through an independent HTTP request allows submission and payment to commit separately. Retrying payment to complete a restaurant order risks repeated financial effects.

## 12. When does kitchen work leave the display?

The current kitchen list filters top-level preparation status. A restaurant completion can leave pending kitchen rows visible. The ticket PUT can overwrite the preparation status of all children.

**Decision.** Derive paid state from the verified sale association. Add `left_screen_at` to the ticket.

- Unpaid close keeps active preparation visible.
- Earlier dine-in batches leave at settlement.
- A batch created by the dine-in settlement stays visible and paid.
- Takeaway and delivery batches stay visible and paid until bumped or fully served.
- Explicit bump changes departure only.
- The final served update removes completed preparation.
- Cancellation retracts remaining submitted units and removes active work.
- Outstanding notices remain independently visible.

Use the automatic submission's returned ID to distinguish the new dine-in ticket. No settlement-origin flag is needed.

Paid orders remain financially immutable. The existing delivery screen must still support `pending`, `dispatched`, `in_transit`, `delivered` and `failed` progression. Permit only the operational fields used by that workflow.

**Alternative considered.** Marking work served at payment invents preparation history. Excluding every completed restaurant order would suppress the paid takeaway and delivery cases.

## 13. How should legacy kitchen data be interpreted?

Legacy kitchen allocations have no submitted quantity. The old restaurant item PUT can change the linked quantity, modifiers and notes after the kitchen first received the line.

A single surviving association establishes linkage. It cannot establish the original preparation request.

**Decision.** Preserve null submitted quantities on legacy allocations. Use their linked live line as a documented legacy baseline, with the rules in [data-model.md](data-model.md). Freeze that baseline before a subsequent financial change needs it. Never represent it as verified historical submission data.

Legacy ticket visibility is determined by the read query. Require an open or closed restaurant parent and remaining active work. Exclude completed and cancelled parents. Do not update historical preparation status or departure timestamps to clean the display.

Test edited legacy lines, pending paid dine-in tickets, empty headers and unresolved associations. Abort an ambiguous structural migration safely.

**Alternative considered.** Copying today's restaurant quantity into verified submission history manufactures a fact that the application never recorded.

## 14. Why does All Ready fail?

`handleMarkAllReady` currently posts pending items directly to ready. It awaits `fetch` without checking the returned status. `handleMarkAllServed` has a similar unchecked loop.

The item route's `validItemTransitions` requires pending, preparing, ready and served in order. It permits cancellation of pending, preparing and ready lines.

**Decision.** Use a single server-side ticket command. Apply the permitted steps explicitly. Use a savepoint per eligible line and return confirmed line outcomes. A recoverable failure can leave other lines successfully updated.

Skip ready, served and cancelled lines during All Ready. Use the same transition function for individual commands and Mark Served.

Persist a partial result as the command's confirmed outcome. A new intent retries only remaining eligible work.

**Alternative considered.** Adding a pending-to-ready shortcut weakens the established workflow. An unchecked client loop cannot report partial failure reliably.

## 15. How are retries and stale changes handled?

`src/lib/idempotency/server.ts` provides `parseIdempotencyKey`, `hashRequest`, `resolveMembership`, `runIdempotentWrite` and `AbortWrite`.

Completed reservations replay the recorded response. Body or route-resource mismatch returns 422. An in-progress attempt returns 503. Replay checks membership and branch scope.

`src/lib/pos/checkout-intent.ts` currently scopes storage by tenant, user and `sale` or `return`. Its parser accepts those two kinds. `submitCheckout` uses POST. `classifyResponse` expects a top-level sale ID.

**Decision.** Extend the same intent mechanism for restaurant commands.

Retain operation, bill identity, HTTP method, endpoint, validated body and original key. Preserve existing sale and return storage keys and read old records with POST as their original method.

Use a per-bill restaurant storage scope. Serialize conflicting mutations and settlement on that bill. Use a temporary creation intent until the server returns the first order ID. A later addition to that bill uses the returned version. Do not overwrite another bill's attempt.

Validate the response appropriate to the command. A successful send contains `order`, `batch` and `sentQuantity`. An empty send is complete with a null batch and zero quantity. A confirmed partial kitchen result is complete as an attempt and partial as an operation.

Preserve supported pre-deployment sale retries and the existing request fingerprint for their original shape. Resolve a recorded replay before applying new-write requirements. An old unresolved attempt must never be silently converted into a new sale.

For a new mutation, require an exact confirmed `expectedUpdatedAt`. Advance the version monotonically at millisecond precision under the parent lock. Reapply an intended correction only after reviewing a conflict.

**Alternative considered.** A second retry store duplicates station 1.10. One storage slot for every restaurant action loses pending operations across bills.

## 16. How do connected devices observe every batch?

`logAndBroadcast` can defer effects until the outer transaction commits. The sales route uses `withDeferredEffects` and `flushEffects`.

`restaurant-order` and `kitchen-order` are branch-scoped events. `table` is company-only. Scoped connections receive change identity. The current realtime hook coalesces rapid updates and polls when disconnected.

The HTTP broadcast fallback is fire-and-forget. A healthy socket does not establish that every change reached the browser.

**Decision.** Publish one deferred kitchen creation per committed new batch. Consume the batch identity immediately before debouncing ordinary refreshes. Resolve the scoped batch detail for the submitted quantities and instructions.

Reconcile persisted batch identities at mount, immediately on reconnect and every 15 seconds while connected. Include newly submitted batches that have already left the active display. Deduplicate by tenant and batch ID. Retain the latest confirmed bill and notice reads alongside the batch reconciliation.

Keep authorization at delivery and read time for both WebSocket and SSE. A scope or permission loss clears disallowed cached information.

The 2-second target applies to normal connected delivery. The 15-second read is bounded recovery for missing notifications.

**Alternative considered.** Active-list refreshes alone miss rapidly departed tickets. A second event store or durable offline queue exceeds the station.

## 17. Which receipt is printed?

`printReceiptForSale` loads `/api/sales/[id]`, builds receipt HTML in the tenant POS page and calls `quickPrint('receipt', ...)`.

`src/components/print/templates/ReceiptTemplate.tsx` is a separate template. The POS function uses its own HTML.

**Decision.** Snapshot accepted service details on the sale and accepted preparation details on each sale item. Extend the actual inline POS receipt. Escape all stored text. Preserve tender, tax, discount, change, locale and paper-size behaviour.

Use the original stored unit price. Do not recalculate modifier charges during rendering or reprinting.

**Alternative considered.** Reading the current table assignment or menu during a reprint changes the guest's original purchase record.

## 18. How are migration and tenant lifecycle verified?

`createMigratedPglite` currently reads every journal entry and executes each separated statement immediately. It cannot populate a previous-version database before running the pending station migration.

`cascadeDeleteTenant` deletes restaurant items and orders before restaurant tables and before the sale records. Populating `current_order_id` and adding a sale-item order-line link introduces dependencies that require explicit ordering.

**Decision.** Add a test-only cutoff to the replay helper. Seed both tenants after the predecessor. Apply the remaining journal entries inside one outer transaction. Verify complete rollback on ambiguous fixtures and repeat-safe baseline updates.

Clear tenant-owned table pointers, order-to-sale links and other cyclic restaurant references before their targets are removed. Remove retraction children and handle the sale-item link before deleting restaurant lines. Test tenant deletion with an occupied table, completed sale and retraction history while retaining the second tenant.

No production cleanup or manual migration execution is included.
