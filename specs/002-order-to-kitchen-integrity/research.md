# Station 5.0 research and decisions

The [specification](spec.md) and its dated clarifications govern these decisions.

The inspected migration baseline ends at `0157_payment_shift.sql`. The inspected Orders completion writer still creates a cash sale and cash payment. G1 supersedes Q8's original delivery sequence. The merged B9 implementation, drawer financial parity fix and passing comparison, and linked-tip recovery fix are external prerequisites for PR 1. PR 2 has no separate payments gate.

The implementation hold and the constitution 1.1.0 rules K1–K3 are recorded in [plan.md](plan.md#constitution-110-rules-used-by-this-plan).

## 1. Where does a restaurant bill start?

### Existing behaviour

`src/app/c/[slug]/pos/page.tsx` holds `orderType`, `selectedTableId`, `restaurantOrderId` and cart state separately.

`handleTableSelect` creates an order on selection. Restaurant order POST creates a kitchen header and occupies the table.

`addToCartWithModifiers` adds a local line. It calls `sendItemToRestaurantOrder` only when a restaurant order ID exists. That request does not check its response. `ensureRestaurantOrder` cannot reliably recover earlier local additions.

`handleSendToKitchen` displays success without submitting a batch.

`createRestaurantOrderSchema` requires a dine-in table and a delivery address.

These behaviours explain B1 and B2.

### Decision

Persist the order and initial billable lines in one transaction. Do this for dine-in, takeaway and delivery.

Allow dine-in without a table while the bill is unsent and open. Preserve optional delivery details.

Require a table for dine-in send, unpaid close and payment.

Use `restaurantOrderItemId` in `CartItem` as the stable server identity. Retain `cartLineId` for rendering.

Serialize bill mutations. Replace confirmed cart values only after an accepted response. Keep rejected input visible.

The creation route resolves the branch from the validated opening, the actor's applicable opening or the existing `resolveBranch` fallback. It checks access before issuing the order number.

`restaurantOrderInsert` constructs the typed branch-stamped insert. Branch resolution remains in the route.

**Alternative considered.** Creating an empty order at table selection leaves abandoned orders and makes exclusive ownership harder to enforce.

## 2. How does a table belong to a bill?

### Existing behaviour

`restaurant_tables` contains `status`, `current_order_id`, `occupied_at` and `server_id`. Restaurant orders contain `table_id`, `server_id` and `branch_id`.

`TableSelector` allows available and reserved tables. It currently disables occupied tables.

The table directory uses `requireCompanyScreen`. Restaurant tables carry no branch stamp. Station 1.9b keeps directory discovery company-only.

The existing `reservations` table supplies `tenant_id`, `table_id`, `reservation_date` and `status`.

### Decision

Select an available or reserved table locally. Claim it when saving the first billable item or attaching an existing non-empty unsent order.

Lock the table. Validate ownership, availability and activity. Save occupied status, the pointer and occupancy time together. Preserve the eligible assigned server.

Use a partial unique running-table index.

A company-authorized operator may select an occupied table to retrieve its visible running bill. Branch-scoped operators recover authorized bills through order data.

Release only a matching owner.

At release, check the current tenant business date and the existing reservation rows. Restore `reserved` for a matching pending or confirmed reservation. Otherwise restore `available`.

Apply this on completion, cancellation, final removal and permitted pre-send detachment. Payment awaiting completion retains ownership.

Keep administrative layout and descriptive edits. Refuse conflicting status changes and deactivation while a running owner exists.

Leave reservation policy and branch-scoped directory design outside this station.

## 3. How do saved bills survive navigation?

### Existing behaviour

Generic Hold saves a cart and clears the restaurant order association. Generic Recall restores a different cart representation.

Restaurant line identities, preparation history, accepted modifiers and notes cannot safely depend on that representation.

The existing Orders list and detail drawer already expose restaurant-order records.

### Decision

Hide Hold while a restaurant order is attached. Guard the underlying handlers and shortcuts. Block unresolved restaurant creation from entering generic Hold.

Refuse applicable new restaurant-mode POS sales without a valid restaurant order.

PR 1 adds an authorized Open in POS action to the existing Orders workflow. It uses the selected restaurant order ID and the scoped order detail response.

This provides a recovery path after navigation for assigned and unassigned dine-in bills, takeaway and delivery. An unassigned open bill can receive its first table after recovery. A closed unpaid bill can proceed to settlement. A linked paid bill permits completion recovery only.

Reuse this hydration path in PR 2 for `RunningBillsModal` and occupied-table selection.

Keep explicit switching separate from conflict recovery. Switching preserves unrelated operator input. Conflict recovery reloads the confirmed bill and requires review of the rejected action.

**Alternative considered.** Copying restaurant state into `held_sales` introduces a second mutable bill.

## 4. What represents a submission?

### Existing behaviour

The current schema exposes a singular kitchen relationship. Creation and item addition expect a kitchen header.

`kitchen_order_items` has no submitted quantity. Kitchen reads obtain quantity and instructions from mutable restaurant items.

A restaurant line's single `status` cannot represent several kitchen allocations.

### Decision

Reuse `kitchen_orders` as the batch. Create one row for each accepted non-empty send.

Use the header UUID as the durable batch identity and a positive per-order number for display.

Use `kitchen_order_items` for immutable submitted quantities. Link each allocation to the original restaurant line.

Keep original instructions on that line. Split later instruction changes into replacement lines.

Do not create a batch for order creation, editing, unpaid close or an empty send.

Use a shared transaction-bound submission operation. Both settlement writers call it directly.

FR-010 distinguishes four facts.

| Fact | Guarantee |
|---|---|
| Persistence | Exactly one complete batch per successful non-empty send. |
| Publication | At most one live creation notification per batch, carrying the order and batch IDs. |
| Transport | Delivery may repeat or fail. |
| Observation | Each authorized connected screen observes each batch once. It obtains submitted details from persisted data and reconciles missing notifications. |

No additional event store is required.

## 5. How are mixed quantities corrected?

### Existing behaviour

The restaurant item PUT can overwrite quantity, modifiers, notes and status. Existing restaurant item deletion can remove the record needed by the kitchen.

B3 leaves the bill at KWD 4.750 after the cashier removes a KWD 0.250 tea.

### Decision

Calculate sent quantity from submitted allocations less audited withdrawals. Calculate held quantity from accepted billable quantity less sent quantity.

Increases remain held. Reductions consume held quantities first. Further reductions withdraw the newest submitted allocations first.

Instruction changes require `affectedQuantity` and `affectedSentQuantity`.

Newest-first selection is mandatory for the submitted portion. Preparation status does not change the order. The client cannot select an older batch because it is preparing or served.

Preserve served history even when the quantity is withdrawn.

Split affected instructions into a distinct unsent line. Preserve unaffected quantities, original instructions, accepted prices and performer shares.

A fully held line edited in full may retain its identity.

Normalize absolute quantity zero to the same removal operation as DELETE.

Retain zero-quantity history when referenced. Exclude it from billable projections, sales, ingredient consumption and `getMenuPerformance` in `src/lib/reports/business-specific.ts`.

End the order when its last billable unit is removed.

**Alternative considered.** Updating a single sent flag cannot represent several submissions, partial withdrawals or mixed held quantities.

## 6. How are accepted prices and restaurant amounts protected?

### Existing behaviour

`src/lib/pos/profile-rules.ts` validates prices and applicable overrides. Its modifier pricing reads require complete tenant predicates.

The generic sales schema coerces monetary inputs to JavaScript numbers.

The POS uses a floating-point ratio in header-discount distribution. Existing sale creation can receive per-line financial information from the client.

`src/lib/utils/tax-template.ts` and `src/lib/utils/tax-recalculate.ts` expose numeric monetary results through their existing public interfaces.

The current menu price or a deactivated modifier can differ from the selection accepted earlier in service.

### Decision

Accept and validate prices when creating a line or applying a relevant authorized change.

Settlement uses the stored modifier-inclusive unit price and accepted instructions. Menu changes and modifier deactivation cannot re-price unchanged accepted lines.

Keep current financial permissions, profile authority, tender requirements, stock checks and credit controls.

Restaurant monetary inputs use exact decimal text before generic coercion. The server derives every sale-line amount, applicable discount and tax from the locked order.

Use bigint minor units under K1 (constitution 1.1.0).

### Shared discount allocation

Add one `allocateDiscount(lineTotals, discount, currency)` helper to `src/lib/money/money.ts`.

Export it from `@/lib/money`.

Use the existing `allocate(discount, lineTotals, currency)` implementation for proportional largest-remainder distribution.

The function receives exact line totals and the calculated monetary discount. It returns one exact share for each input line in the same order.

Validate nonnegative amounts and reject a discount exceeding the total.

All-zero lines accept only zero discount. Handle that case before calling `allocate`.

A full discount returns the original line amounts. Zero-valued lines receive zero.

The restaurant caller sorts eligible lines by stable identity before allocation. Equal remainders follow input order.

The helper contains no restaurant, exemption, tender or tax logic.

Write failing unit tests first in `src/lib/money/__tests__/allocate-discount.test.ts`.

Cover remainder distribution, ties, zero discount, full discount, all-zero lines, KWD three-decimal amounts and AED two-decimal amounts.

Retail adoption remains with payments.

### Exact-text tax results

Add an exact-text result path to the existing tax helpers.

Preserve line bases, component amounts, inclusive and exclusive amounts, aggregated breakdowns and document totals as decimal text.

Reuse the existing inclusive extraction and percentage operations. Keep half-up calculation per discounted line.

Maintain existing numeric public results for current callers.

Write failing exact-result and compatibility tests before adding the new path.

### Restaurant caller

Add `src/lib/pos/restaurant-bill.ts`.

1. Load positive accepted lines in tenant context.
2. Validate the stored customer and applicable adjustments.
3. Calculate exact modifier-inclusive line extensions.
4. Calculate the existing authorized header discount.
5. Sort applicable lines by stable restaurant line ID.
6. Call `allocateDiscount(lineTotals, discount, currency)`.
7. Subtract the returned shares.
8. Calculate exact taxes on discounted lines.
9. Add only exclusive tax to the payable amount.
10. Apply accepted tip and applicable loyalty value using existing policy.
11. Return exact order and sale projections.

Preserve Q6 delivery-fee treatment.

POS checkout supplies complete line and amount evidence. Compare identities, quantities, prices, instructions, performers, customer and adjustments against the locked order.

Drawer completion supplies a confirmed order version and the B9 tender contract. Reconstruct the complete invoice from the locked order. Reject unsupported client cart or financial overrides.

Both writers reject substituted contents, including equal-grand-total substitutions wherever contents are supplied.

Record regression evidence for one-fils mismatches, mixed taxation, exemptions, largest remainders and changed catalogue prices.

## 7. How are submitted price changes audited?

### Existing behaviour

`activity_logs` already stores the acting user, tenant, action, entity, metadata and timestamp.

`logActivityTx` writes through an existing transaction. Its current timestamp default can reflect transaction start.

### Decision

Reuse the transactional activity mechanism for authorized changes to a previously submitted line's accepted price.

Use action `update`, entity type `restaurant_order_item` and the stable line ID.

Save the order ID and exact old and new prices in metadata. Supply the database confirmation timestamp explicitly after locks and validation.

A delayed transaction must record the acceptance time of the change.

An activity failure aborts the price update. An authorized replay creates no second entry.

A price-only edit creates no withdrawal or kitchen notice.

A later withdrawal uses the changed accepted price. R2 confirms that individual price changes appear in the activity log. The shift and daily summaries show only per-user withdrawal counts and aggregate values.

**Alternative considered.** A price-change row in the withdrawal table would require an artificial quantity or nullable withdrawal fields.

## 8. Which shared reads need tenant work?

### Existing behaviour

The tax resolver selects items and tax templates by supplied IDs.

Modifier pricing qualifies only part of its joined data.

Opening detail initially loads an opening by ID before applying `visibleRow`. Its nested associations also require explicit predicates.

### Decision

Pass the tenant ID through `resolveTaxTemplatesForItems` and `resolveTransactionTaxTemplate`.

Update every existing caller in the same change.

- `src/lib/utils/tax-recalculate.ts`
- `src/app/api/restaurant-orders/[id]/items/route.ts`
- `src/app/api/restaurant-orders/[id]/items/[itemId]/route.ts`
- `src/app/api/work-orders/[id]/parts/route.ts`
- `src/app/api/work-orders/[id]/services/route.ts`

Propagate tenant identity through callers of the affected recalculation entry points.

Qualify relevant item, template, child tax, account, modifier group, association and modifier reads.

Qualify the opening and all nested tenant-owned reads before applying branch visibility.

Compile and verify the foundation at the signature-change boundary.

Use two tenants with foreign references under the restricted database role.

## 9. How are performer shares restored?

### Existing behaviour

Restaurant POS service items can carry performer assignments.

The existing performer persistence mechanism requires a sale item. A running restaurant order does not yet have a sale item.

### Decision

Add nullable `performers` JSONB to `restaurant_order_items`.

Use the current `{ userId, shareBps }` representation.

Reuse `validatePerformerShares`, `normalizePerformers`, `performersSignature` and branch staff validation.

Preserve assignments during hydration and instruction replacement. Validate authority when editing and applicable eligibility at settlement.

Pass accepted shares into the existing sale performer writer.

No additional performer subsystem is needed.

## 10. What constitutes a sent-item void?

### Existing behaviour

`OrderDetailDrawer` uses `CancellationReasonModal` with `documentType="sales_order"`. It loads cancellation reasons through `/api/cancellation-reasons`.

`manageRestaurantOrders` is the restaurant management permission. `voidSales` concerns completed sales.

### Decision

Require `manageRestaurantOrders`. Validate the active tenant-specific `sales_order` cancellation list on the server. Preserve the existing built-in fallback when no configured list exists.

Require a listed reason for each correction that withdraws submitted quantities.

Do not add a PIN or separate approval mechanism.

Create one retraction row per affected allocation. Give all rows from one correction the same correction ID.

Count one affected restaurant line per correction. A withdrawal spanning two batches counts once.

Value withdrawn submitted quantity at the stored accepted modifier-inclusive unit price at withdrawal, before header discount and tax.

Use `mulMoney` and exact decimal amounts.

Persist acknowledgement separately from valuation. Outstanding notices remain visible after departure, cancellation or a replacement submission.

## 11. How are shift and daily membership selected?

### Existing behaviour

`findOpenShiftOfCashier` in `src/lib/branches/operations.ts` accepts tenant, user and an optional branch. It selects an opening under `FOR UPDATE`, ordered by opening time and ID descending.

Opening detail uses authentication and branch visibility. Opening list uses effective `manageSales` to determine colleague visibility. Close requires `createSales`, a visible opening, matching register and ownership or the literal owner or manager role.

The daily summary requires `managePOS`. It constructs server-local `dayStart` and `dayEnd`. Its trade query selects closing entries by `closing_time` without a general active-closing filter.

### Decision

Read the scoped bill's branch before acquiring correction locks.

Call `findOpenShiftOfCashier(tx, tenantId, actorUserId, billBranchId)`.

Recheck the branch under the order lock.

Store the matching opening on the withdrawal only. An authorized user without an opening may still void submitted items.

Select opening membership from the stored reference. Select daily membership from `voided_at` using the existing inclusive server-local range.

Keep daily reporting independent of the eventual sale and closing entries. Preserve existing trade-report membership.

Use the withdrawal's immutable value. Group by correction and line before grouping by actor.

A user withdrawing a changed-price burger at KWD 3.250 and a tea at KWD 0.250 receives one summary row with count 2 and value KWD 3.500. The price-change activity remains separately visible in the audit log.

The new opening FK uses `ON DELETE SET NULL` for the opening reference only. Normal closing and re-closing do not alter recorded withdrawal membership.

Station 2.7 owns the later daily boundary change.

## 12. How does settlement become atomic?

### Existing behaviour

`POST /api/sales` uses `createSales`, station 1.10 reservations, branch and opening resolution, restaurant-order locking and sale association.

`runPostSaleSteps` calls restaurant order PUT with `status: "completed"`, `skipSaleCreation: true` and the original sale ID.

The inspected drawer completion writer still inserts cash directly.

Financial review identified missing tracked-product and GL parity and incorrect linked-tip reconstruction.

### Decision

G1 requires merged B9, drawer parity and its passing comparison, and corrected linked-tip recovery before PR 1.

Rebase on the actual payments implementation. Retain its transaction boundaries and financial authority.

Call the shared kitchen submission operation inside each financial transaction. Submit all outstanding units before financial writes.

Use the same exact accepted-bill calculator for both writers.

When submission fails, roll back every new batch, allocation, sale, tender, cash movement, balance mutation, stock effect, ledger effect and successful reservation.

Preserve station 1.10 replay and the locked sale association.

A POS payment may commit before restaurant completion. Keep the order paid and immutable until `runPostSaleSteps` or Orders completes it against the verified sale.

An interrupted completion retains table ownership.

A later delivery operation and linked completion serialize on the same order. Both advance its version. A stale versioned operation reloads and retries against current state without recollection.

Compare equivalent POS and drawer settlements. Verify both writers winning an independent-connection race under K2.

## 13. When does kitchen work leave the display?

### Decision

Derive `paid` from a verified sale link.

Use `kitchen_orders.left_screen_at` for departure.

| Case | Active display |
|---|---|
| Unpaid close | Keep outstanding preparation. |
| Cancellation | Withdraw remaining submitted quantities and remove active work. |
| Dine-in batch sent before payment | Leave at settlement. Preserve preparation history. |
| Dine-in batch created by settlement | Retain paid work until bump or full service, whichever occurs first. |
| Takeaway or delivery settled with outstanding work | Retain paid work until bump or full service, whichever occurs first. |
| All eligible quantities served | Leave immediately. |
| No eligible quantity remains | Leave immediately. |
| Outstanding withdrawal notice | Remain until acknowledged. |

Bump changes departure only. A final served transition records real preparation completion.

Neither operation releases the restaurant table.

All Ready and Mark Served share the allocation-aware transition function in PR 1.

## 14. How should legacy kitchen data be interpreted?

### Existing behaviour

A historic restaurant line may have been edited after submission. Its current quantity cannot prove its earlier submitted quantity.

Some historic completed dine-in orders retain pending kitchen rows. Some previously paid restaurant bills await completion.

### Decision

Keep historical `submitted_quantity`, `legacy_baseline_quantity` and `batch_no` null during migration.

Treat a single unambiguous valid kitchen association as an operational legacy baseline. Never represent it as verified historical submission.

Freeze the operational quantity under lock before a later change would destroy the baseline. Freeze the remaining applicable legacy allocations during payment or linked completion.

Previously terminal legacy work has no station settlement evidence. Exclude it through the active query.

A completed legacy parent qualifies for retained paid work only when the sale association is verified, the applicable legacy allocations have frozen baselines, and the ticket remains eligible under Q1.

This also covers a pre-deployment paid order recovered against an original sale without new snapshots.

Earlier dine-in work leaves during qualifying settlement or recovery. Subsequently settled takeaway and delivery work remains eligible until bump or full service.

Reject unresolved ancestry and contradictory associations. Duplicate legacy allocations for one line do not block the migration; [Legacy baseline selection](data-model.md#legacy-baseline-selection) picks one deterministic carrier.

Do not rewrite historical statuses or perform cleanup.

## 15. Why does All Ready fail?

### Existing behaviour

`validItemTransitions` currently permits pending → preparing → ready → served. It permits cancellation before service.

`handleMarkAllReady` sends an individual direct ready request even for pending work. `handleMarkAllServed` also uses individual requests. Both loops can ignore unsuccessful HTTP responses.

The individual writer accepts status-only input and propagates status to the restaurant line.

The Arabic kitchen regression currently expects the old per-item URLs and raw bulk status payloads.

### Decision

Ship individual protection and both checked bulk controls together in PR 1.

Require `expectedStatus` and `expectedRemainingQuantity` for individual actions.

Lock the parent, ticket and allocation. Reject departed and withdrawn work. Return fresh authorized state on a conflicting quantity.

Move the transition map into the shared restaurant kitchen module.

Make All Ready a server-side ticket command. Advance pending allocations through preparing to ready. Advance preparing allocations to ready. Preserve terminal allocations.

Make Mark Served a server-side command for ready allocations only.

Use a savepoint per eligible allocation for recoverable failures. Return confirmed statuses and per-line outcomes. Abort the outer transaction for fatal failures.

Resolve a readable partial response as a completed attempt. A deliberate retry uses a new key for remaining eligible work.

Update the Arabic regression to assert the ticket-level command shape while preserving labels, interaction coverage and individual-action checks.

## 16. How are retries and stale changes handled?

### Existing behaviour

Station 1.10 stores pending attempts and request fingerprints. Its existing response classifier expects a top-level ID.

The current storage scope does not distinguish every restaurant bill.

### Decision

Extend `checkout-intent.ts` for restaurant operations.

Preserve the original method, endpoint, exact request body and key. Existing pending sales without method metadata retain POST.

Scope restaurant attempts by tenant, actor and bill. Use the creation intent identity while the order has no ID.

Serialize conflicting commands for one bill. Allow independent bills to retain their own attempts.

Validate successful results by command.

A send returns `order`, `batch` and `sentQuantity`. A null batch with zero quantity completes an empty send.

A bulk command returns the confirmed ticket and consistent per-line outcomes. A readable partial result resolves the attempt.

Preserve old sale fingerprints. Replay previously accepted authorized checkouts before applying new-write validation.

Compare `expectedUpdatedAt` exactly under lock. Reject future and earlier versions.

Advance the order version monotonically at millisecond precision. Include accepted delivery operations.

## 17. How do connected devices observe every batch?

### Existing behaviour

`logAndBroadcast` defers effects until commit. The HTTP fallback is fire-and-forget.

Restaurant and kitchen events are branch-scoped. Table events are company-only. `useRealtimeData` coalesces successive updates and polls when disconnected.

A healthy socket can miss an individual publication. A rapid settlement can remove a batch before an ordinary active-list refresh sees it.

### Decision

Authorize each delivery against current membership, tenant, branch and action permission. Suppress access immediately after permission loss.

Publish at most one creation notification for a committed non-empty batch. Include its order and batch identities.

Capture identities before debouncing ordinary refreshes. Deduplicate creation observations per authorized screen and tenant.

Read confirmed quantities and instructions from persisted batch details. Apply later changes to already observed identities without counting another creation.

Recover missing submissions through the existing kitchen headers.

### Reconciliation algorithm

1. On mount, load all authorized active tickets. Mark these identities as the initial baseline.
2. Obtain the server time returned by that read. Set the cursor to `(serverTime - 30 seconds, '')`.
3. Run an incremental cycle every 15 seconds while connected. Run immediately after reconnect and visibility restoration.
4. Start each cycle with `(updated_at, id) > (cursor.updated_at - 30 seconds, '')`.
5. Sort by `updated_at`, then `id`, ascending.
6. Read 100 rows per page. Continue with strict tuple comparison against the last row of the previous page.
7. Apply authorized rows, including departed and retracted batches. Remove departed work. Retain surviving quantities after a partial withdrawal.
8. Deduplicate batch observations by ID. Apply newer state to existing observations.
9. Set the cursor to the last successfully applied row's `(updated_at, id)`. An empty cycle retains the previous cursor.
10. Stop after ten pages. If the page limit is reached or the server cannot supply the required boundary, show refreshing, reload all active tickets and reset the cursor from the returned server time.
11. Perform a full active reload at least every 60 seconds, including while connected. Run a due incremental cycle first.

The empty string is the lower-bound ordering sentinel. Implement the initial timestamp boundary without casting an empty string to UUID.

If a full active read lacks server time, retain the freshness warning and retry the full read. Never manufacture a client-clock boundary.

Refresh order details, running lists, outstanding notices and table availability independently during reconciliation.

### Acceptance examples

A transaction stamps an active ticket at 18:00:02. Another transaction advances the cursor to 18:00:45. The older transaction commits at 18:00:50. Its timestamp is outside the overlap. The next full active reload discovers it within 60 seconds of commit.

A connected screen misses a creation notification at 18:10:01. The dine-in batch departs at settlement at 18:10:03. The recovery read at 18:10:15 returns its identity. Record one observation. Do not recreate an active card.

### Timing

Use up to 50 concurrent batches on the same local network.

Measure active submission and correction visibility from confirmed POS response to kitchen display. Require 2 seconds under normal connected delivery and 20 seconds after lost notification.

When the send response is lost, measure from the server transaction commit. Require observation within 20 seconds.

For SC-005, measure kitchen visibility from settlement or cancellation. Measure table release from completion or cancellation. Require 2 seconds normally and 20 seconds after lost notification.

Exercise the exceptional delayed-commit case separately against the 60-second full-reload bound.

**Alternative considered.** An event store would add persistence and delivery machinery without another current caller.

## 18. Which receipt is printed?

### Existing behaviour

`printReceiptForSale` loads `/api/sales/[id]`, builds receipt HTML in the POS page and calls `quickPrint('receipt', ...)`.

The existing template omits some preparation and service details.

Restaurant item and table records can change after payment.

### Decision

Capture accepted order number, service type, optional table and assigned server on the sale.

Capture accepted restaurant line identity, modifiers and notes on each sale item.

Write snapshots in both settlement writers and verify persistence in PR 1.

Render those snapshots on the original receipt and reprint in PR 3.

Escape stored text. Preserve paper sizes, language, direction and existing tender, discount, tax and change information.

A modifier already included in the accepted unit price is descriptive.

Historical sales without snapshots retain existing financial values and omit missing service details.

## 19. How are migration and tenant lifecycle verified?

### Existing behaviour

`createMigratedPglite` replays the complete journal. The current helper cannot directly seed a predecessor schema and then exercise a single pending migration transaction.

Migration `0082_restaurant_enhancements.sql` introduced the table's current order reference without a deletion action.

The existing tenant-deletion operation removes restaurant records before financial records. It does not remove POS openings or profiles.

### Decision

Add a test-only migration cutoff and transactional pending replay.

Seed two tenants before applying the pending migration. Verify complete rollback, repeat-safe linkage changes and unchanged default replay.

Use ownership cascades for new owned restaurant and kitchen references.

Change `restaurant_tables.current_order_id` to `ON DELETE SET NULL`, preserving tenant identity.

Use `ON DELETE SET NULL` for the optional withdrawal opening reference. Preserve the withdrawal and its tenant.

Use deferred checks on reverse financial references. A restaurant deletion cannot independently remove a sale.

Keep `cascadeDeleteTenant` unchanged.

Test complete deletion using a dedicated company without POS shifts or POS profiles. Include an occupied table, separate completed sale with restaurant line references, performer records, price activity, submitted work and withdrawals with null opening references.

Test clearing an opening reference in a separate isolated fixture. Confirm daily withdrawal facts survive.

Company deletion with POS shifts remains a separate platform ticket.

**Data change.** Limit migration changes to provable ownership linkage and structural constraints. Historical visibility uses predicates. Historical financial or kitchen cleanup is outside the station.
