# Station 5.0 research and decisions

The [specification](spec.md) and its dated clarifications define the required behaviour.

The inspected migration baseline ends at `0157_payment_shift.sql`. The inspected Orders completion writer still creates a cash sale and cash payment. The payments lead's merged B9 implementation, drawer financial parity evidence and linked-tip recovery fix are external prerequisites for PR 1.

The implementation hold and interim constitutional interpretations are recorded in [plan.md](plan.md#complexity-tracking).

## 1. Where does a restaurant bill start?

### Existing behaviour

`src/app/c/[slug]/pos/page.tsx` holds `orderType`, `selectedTableId`, `restaurantOrderId` and cart state separately.

`handleTableSelect` creates an order on selection. Restaurant order POST creates a kitchen header and occupies the table.

`addToCartWithModifiers` adds a local line. It calls `sendItemToRestaurantOrder` only when a restaurant order ID exists. That request does not check its response. `ensureRestaurantOrder` cannot reliably recover earlier local additions.

`handleSendToKitchen` displays success without submitting a batch.

`createRestaurantOrderSchema` requires a dine-in table and a delivery address.

These paths explain B1, B2 and part of B4.

### Decision

Keep empty table selection local. Persist the restaurant order and its first accepted item in one transaction.

Use the existing `restaurantOrderItemId` in `CartItem` as the stable server identity. Retain `cartLineId` for rendering.

Create restaurant orders for dine-in, takeaway and delivery. Permit dine-in before table selection. Keep delivery details optional.

Do not create kitchen work during creation or ordinary editing.

The order route resolves the branch using an explicit validated opening, the actor's opening returned by `findOpenShiftOfCashier`, or `resolveBranch` with the existing default fallback. It obtains the branch ID and checks access before issuing the order number.

`restaurantOrderInsert` constructs the typed branch-stamped insert. Branch resolution remains in the route.

The Orders creation form and waitstaff flow must collect a first billable item before committing an order.

**Alternative considered.** Creating an empty order on selection requires abandonment cleanup and can block a table indefinitely.

## 2. How does a table belong to a bill?

### Existing behaviour

`restaurant_tables` contains `status`, `current_order_id`, `occupied_at` and `server_id`. Restaurant orders contain `table_id`, `server_id` and `branch_id`.

`TableSelector` allows available and reserved tables. It currently disables occupied tables.

The table directory uses `requireCompanyScreen`. Restaurant tables carry no branch stamp. Station 1.9b keeps directory discovery company-only.

The existing `reservations` table supplies `tenant_id`, `table_id`, `reservation_date` and `status`.

The table-management PUT can change status. DELETE deactivates the table. Neither operation can be allowed to displace a running order.

### Decision

Claim an eligible available or reserved table when saving its first billable item. Permit later assignment of an existing non-empty unsent dine-in bill.

Require company-level access for directory discovery and assignment.

Lock the table, validate its current ownership and save `occupied`, the current order pointer and occupancy time together. Preserve the eligible assigned server.

Add partial uniqueness for running dine-in assignments.

For a matching release, clear the pointer and occupancy time. Check for a reservation belonging to the same tenant and table, with the current business date and status `pending` or `confirmed`.

Restore `reserved` when such a reservation exists. Otherwise restore `available`.

Apply this rule to completion, cancellation, final-item removal and permitted pre-send detachment.

The current business date uses the tenant's time zone. Q9 independently preserves the daily report's existing server-time boundary.

A completed POS payment awaiting restaurant completion retains table ownership.

While a running owner exists, table administration may update permitted descriptive and layout fields. Refuse an ownership-changing status update or deactivation under the same table lock. Preserve the existing server-assignment policy.

Do not infer ownership from an empty legacy order. Validate existing table assignments before installing uniqueness. An assigned empty legacy order that would block safe ownership requires separate resolution. Abort migration without changing it.

A scoped cashier recovers existing bills through branch-qualified restaurant data. Branch-scoped directory discovery remains a separate platform ticket.

**Alternative considered.** A status-only claim permits competing orders. Restoring the table's former status can revive an expired reservation or lose a new one.

## 3. How do saved bills survive navigation?

### Existing behaviour

The generic POS Hold action stores a held sale and calls `clearCart`. That clears `restaurantOrderId`.

Recall reconstructs generic cart lines without reliable restaurant identity, preparation instructions or submission state.

The existing occupied-table selector does not hydrate a running order.

### Decision

Use restaurant orders as saved restaurant bills.

Hide Hold while a restaurant order is attached. Guard the handler, shortcut and unresolved first save. Replace restaurant Recall with a scoped running-bills picker.

Include assigned and unassigned dine-in, takeaway, delivery, unpaid closed bills and paid bills awaiting completion.

Restore stable IDs, accepted quantities, instructions, performer shares, prices, adjustments, customer, assigned server, delivery information, payment state and version.

Opening another bill requires an explicit switch when unrelated input exists. Preserve unresolved intents independently.

A disputed claim or stale mutation follows a separate conflict-recovery path. Refresh the authorized state and require deliberate reapplication.

Reject an applicable restaurant-mode POS sale without a restaurant order. Derive applicability from authenticated business and validated POS context. Omitting `orderType` or supplying a generic held-sale identity cannot bypass association.

Preserve supported retail sales and returns.

**Alternative considered.** Copying restaurant state into `held_sales` introduces a second mutable bill.

## 4. What represents a submission?

### Existing behaviour

`restaurantOrdersRelations` currently exposes `kitchenOrder: one(kitchenOrders)`. The database supports several kitchen headers per restaurant order.

`kitchen_order_items` has no submitted quantity. Kitchen reads obtain quantity and instructions from mutable restaurant items.

### Decision

Use `many(kitchenOrders)`. Create one kitchen header only for a successful non-empty send.

Store a positive immutable submitted quantity per new kitchen allocation.

Keep a monotonic batch number within the restaurant order. Use the existing UUID as the durable submission identity.

Calculate outstanding work from billable quantity, submitted allocations and recorded withdrawals.

Lock the restaurant parent before selecting outstanding work. Insert the header and every allocation in the same transaction.

Sending always includes all outstanding quantities. An empty send is a successful no-op.

Saving, increasing quantities and editing held instructions create no kitchen batch.

Keep submission in `src/lib/pos/restaurant-kitchen.ts` so explicit send and both financial writers use the same transaction-bound operation.

**Alternative considered.** One mutable kitchen header per restaurant order cannot preserve consecutive batches, earlier progress or reliable withdrawal attribution.

## 5. How are mixed quantities corrected?

### Existing behaviour

The restaurant line PUT overwrites quantity, modifiers and notes. The existing line deletion can remove the original kitchen link.

A restaurant line's single `status` cannot represent several kitchen allocations.

### Decision

Maintain the current billable quantity on the restaurant order line.

Keep each submitted allocation immutable. Calculate remaining submitted work after withdrawals.

Quantity increases add held units. Reductions consume held quantities first. Allocate additional reductions to newest submitted batches first.

Instruction replacements carry `affectedQuantity` and `affectedSentQuantity`. The difference identifies the affected held portion.

Withdraw the selected submitted quantities. Split the replacement into a new held line. Preserve unaffected original units, instructions and preparation status.

A full edit of a wholly held line may retain its identity.

Build the mixed regression through successive additions and complete submissions.

1. Add two burgers.
2. Send all two.
3. Add three more to the same accepted line.
4. Replace one submitted portion.

The resulting original line has one submitted and three held portions. The replacement has one held portion.

A note-only change preserves the accepted price. A changed modifier selection uses its validated replacement price. Inherit applicable performer shares.

An absolute quantity of zero calls the same removal operation as DELETE.

Retain zero-quantity history when referenced. Exclude it from billable projections, sales, ingredient consumption and `getMenuPerformance` in `src/lib/reports/business-specific.ts`.

The final billable unit ends the order without a sale. Release its matching table through FR-035a.

**Alternative considered.** Overwriting a submitted line destroys the instructions needed by the original kitchen ticket.

## 6. How are accepted prices and restaurant amounts protected?

### Existing behaviour

`addToCartWithModifiers` combines product and modifier prices.

The current sales route calls `resolveSalePosProfileRules`, `resolveCartLinePrices` and `checkPosProfileRules` against current catalogue data.

The POS distributes header discount using a floating-point ratio. The generic sale schema coerces monetary inputs into JavaScript numbers. Existing restaurant sale writes can consume client-supplied per-line tax information.

`src/lib/money/money.ts` already implements `allocate` using bigint arithmetic and largest remainders. Equal remainders go to earlier input positions.

`src/lib/money/currencies.ts` defines three minor digits for KWD, BHD and OMR. AED, SAR and QAR use two. K1 awaits owner amendment.

`src/lib/utils/tax-template.ts` already uses `allocateInclusiveTaxes` and `percentOf`. Its `calculateItemTaxForCurrency` and aggregation results expose monetary numbers.

`src/lib/utils/tax-recalculate.ts` returns numeric monetary fields through `DocumentTaxResult` and `PerItemTaxResult`. It also uses numeric conversion when testing amounts and building results.

Returning those numbers to a restaurant calculator would break the exact-money boundary.

### Decision

Store the modifier-inclusive unit price and accepted modifier prices at addition or authorized change.

Validate catalogue selection, applicable price authority and active modifiers at that point.

Preserve accepted prices for quantity-only changes, note-only corrections, reopening, sending and settlement.

Current financial authorization, staff eligibility, tender restrictions and stock checks continue to apply.

### Shared discount allocation

Add one shared helper to `src/lib/money/money.ts`.

```ts
allocateDiscount(
  lineTotals: readonly MoneyInput[],
  discount: MoneyInput,
  currency: string,
): string[]
```

Expose it through `@/lib/money`.

Use the existing `allocate(discount, lineTotals, currency)` implementation for proportional largest-remainder distribution in minor units.

Validate nonnegative line amounts and discount. Reject a discount greater than the eligible total.

Return a zero share for each line when the discount is zero. Return each line's complete amount when the discount equals the subtotal.

All-zero lines accept only zero discount. Handle that case before calling `allocate`.

Preserve input order. Return one correctly scaled exact share per line. The shares must sum to the supplied discount.

The helper contains no tax, restaurant, payment, eligibility or identity logic.

Write failing unit tests first in `src/lib/money/__tests__/allocate-discount.test.ts`.

Cover unequal remainders, deterministic ties, zero and full discounts, zero-valued lines, all-zero lines, excessive discounts, KWD and AED.

### Exact-text tax results

Extend the existing tax modules before introducing their restaurant caller.

Write failing tests for exact text at the line, component, aggregated account and document boundaries.

Use the existing tax calculation and template-resolution logic. Expose an exact-text result path for discounted line inputs, base amounts, gross amounts, total tax, exclusive tax, component amounts and document totals.

Keep monetary values as exact decimal text and bigint minor units throughout that path.

Use exact comparisons for zero amounts. Preserve exact text when aggregating breakdowns. Keep effective-rate derivation separate from monetary arithmetic and derive financial ratios without converting monetary operands through `Number`.

Preserve component identity, account identity and inclusion flags. Calculate exclusive tax from the exclusive components before any presentation grouping that could combine different inclusion flags.

Keep existing `calculateItemTaxForCurrency`, `aggregateTaxBreakdownForCurrency` and `recalculateDocumentTax` public result shapes for current callers. Existing callers may adapt the shared exact results at their established numeric boundary.

Test unchanged behaviour for their existing callers.

Avoid a second tax algorithm and a restaurant-specific copy of tax policy.

### Restaurant caller

`src/lib/pos/restaurant-bill.ts` performs the restaurant-specific calculation.

1. Load positive accepted restaurant lines.
2. Sort discount-eligible lines by stable restaurant line UUID.
3. Calculate each modifier-inclusive line amount using `mulMoney`.
4. Sum line amounts using `sumMoney`.
5. Calculate the authorized fixed or percentage discount.
6. Call `allocateDiscount(lineTotals, discount, currency)`.
7. Subtract each returned share from the corresponding line amount.
8. Resolve applicable tax templates and customer exemption in tenant context.
9. Call the exact-text tax path on each discounted line.
10. Preserve included and exclusive components separately.
11. Round half-up according to the existing per-line rules.
12. Add only exclusive tax to the payable amount.
13. Apply the accepted tip and existing loyalty treatment.
14. Preserve the current delivery-fee exclusion under Q6.

Calculate every restaurant sale line amount, header-discount share and per-line tax from this projection.

Validate decimal monetary inputs before generic coercion. Compare the submitted total against the exact server result.

Reject a one-fils difference. Reject changed contents even when the grand total matches.

Never persist client-calculated restaurant discounts, tax amounts, template references or breakdowns.

Keep the existing financial meaning of persisted sale-line amounts. Apply the header discount once.

The generic retail POS correction belongs to payments. Its later caller will reuse `allocateDiscount`.

**Alternative considered.** A restaurant-specific allocator duplicates shared money logic. Converting exact tax results to `Number` and then back to text loses the guaranteed monetary boundary.

## 7. How are submitted price changes audited?

### Existing behaviour

`logActivityTx` in `src/lib/utils/activity-log.ts` writes through an existing transaction. It propagates failures to its caller.

`activity_logs` already carries `tenant_id`, `user_id`, `action`, `entity_type`, `entity_id`, `metadata` and `created_at`.

The current helper relies on the database's default creation timestamp. A transaction can begin well before it obtains the restaurant lock.

### Decision

Use `logActivityTx` for an authorized price change on a line with submission history.

Record the tenant, actual actor, restaurant line ID, order identity, old price, new price and confirmation time.

Use the existing `update` action and `restaurant_order_item` entity type. Store exact old and new prices in `metadata`.

Supply the server confirmation time explicitly for this transactional activity. Obtain it from the database clock after authorization and locking at the accepted change. Preserve the default timestamp behaviour of unrelated activity writers.

Commit the activity and price change together. Roll back both on failure.

A price-only edit creates no withdrawal. A replay creates no duplicate activity.

A later withdrawal snapshots the changed accepted unit price in force at withdrawal.

Test a submitted KWD 3.000 burger changed to KWD 3.250. Verify the old price, new price, actor and confirmation time. Delay the transaction before accepting the edit and verify that the audit time reflects the accepted change.

**Alternative considered.** A price-history table duplicates the existing transactional activity log. A zero-quantity withdrawal would corrupt correction counts.

## 8. Which shared reads need tenant work?

`resolveTaxTemplatesForItems` selects items and templates by ID. `resolveTransactionTaxTemplate` also resolves a template by ID. Default-template reads need explicit tenant qualification on the referenced template and its children.

The modifier calculation joins `modifiers`, `modifier_groups` and `modifier_group_items`. Each side needs tenant qualification.

Opening detail initially loads an opening by ID before applying `visibleRow`. Its nested associations also require explicit predicates.

### Decision

Pass tenant identity through tax resolution and affected callers. Qualify item, template, template-child, account, default-template and customer references.

Qualify modifier group and item association joins. Validate staff and performer identities.

Filter opening detail and every tenant-owned child explicitly.

Preserve the existing scope of work-order and other shared callers. Do not change their calculation policies.

Run two-tenant PGlite tests using the restricted role and deliberate foreign references, including mismatched resources inside the same tenant.

**Alternative considered.** Depending on RLS alone leaves the explicit tenant predicate requirement unsatisfied.

## 9. How are performer shares restored?

Restaurant POS service lines already call `performersForNewLine` and `updatePerformers`. `CartPanel` renders `PerformerPicker`.

`sale_item_performers` requires a sale item. It cannot store shares before checkout.

### Decision

Add an optional performer JSONB field to `restaurant_order_items`. Use the existing `{ userId, shareBps }` representation.

Reuse `validatePerformerShares`, `normalizePerformers`, `performersSignature` and branch staff validation.

Persist accepted shares on addition and permitted edit. Restore them on reopening. Carry them through instruction replacements and compare them during settlement.

Use the existing sale performer persistence after invoice creation.

No separate performer subsystem is needed.

## 10. What constitutes a sent-item void?

`OrderDetailDrawer` uses `CancellationReasonModal` with `documentType="sales_order"`. It loads configured cancellation reasons through `/api/cancellation-reasons`.

`manageRestaurantOrders` is the restaurant management permission. `voidSales` concerns completed sales.

### Decision

Require `manageRestaurantOrders`. Validate the active `sales_order` cancellation list on the server. Preserve the existing built-in fallback when no configured list exists.

Require a listed reason for submitted quantities. Reject arbitrary free text for those withdrawals.

Store one retraction row per affected original kitchen allocation. Share a correction ID across one accepted correction or cancellation.

Capture actual actor, confirmation time, branch, original line, quantity, accepted modifier-inclusive price, exact value, reason and applicable opening.

Count one affected order line per correction. Sum its allocation quantities and values.

A submitted line spanning several kitchen batches therefore counts once.

Preserve served preparation history. Remove withdrawn quantities from current billing and active work.

Acknowledge each notice separately. Acknowledgement changes no financial fact.

**Alternative considered.** Activity messages alone cannot allocate partial withdrawals reliably. Adding a PIN or `voidSales` requirement would change Q2.

## 11. How are shift and daily membership selected?

`findOpenShiftOfCashier` in `src/lib/branches/operations.ts` accepts tenant, user and an optional branch. It selects an open shift under `FOR UPDATE`, ordered by opening time and ID descending.

Opening detail uses authentication and branch visibility. Opening list uses effective `manageSales` to determine colleague visibility. Close requires `createSales`, a visible opening, the applicable register and ownership or the literal owner or manager role.

The existing daily summary requires `managePOS`. It constructs server-local `dayStart` and `dayEnd`. Its trade query selects closing entries by `closing_time` without a general active-closing filter.

### Decision

Read the scoped bill's branch before acquiring the correction locks. Call `findOpenShiftOfCashier(tx, tenantId, actorUserId, billBranchId)`.

Recheck the bill and its branch under the order lock.

An actor's opening in another branch cannot receive the withdrawal. Where several matching openings exist, preserve the existing helper's deterministic ordering. Store null when none matches.

Record the applicable opening at confirmation on the retraction only.

A shift summary groups only withdrawals stamped with that opening. Two cashiers performing withdrawals during separate personal shifts produce separate opening results.

A third authorized user without an applicable opening produces a daily-only withdrawal.

Daily reporting queries withdrawal facts directly by `voided_at` using the same inclusive server-time bounds as the existing daily report.

Cancellation and reclose cannot duplicate or reassign withdrawal evidence. Historical opening detail respects its applicable active closing cutoff.

Preserve the current audience of each reporting surface.

**Alternative considered.** Stamping the original order's opening misattributes handover corrections. Joining through payments or closing entries can omit or multiply withdrawals.

## 12. How does settlement become atomic?

`POST /api/sales` uses `createSales`, the station 1.10 reservation, branch and opening resolution, restaurant-order locking and the sale association.

The sale transaction sets `restaurant_orders.sale_id`. Existing checks protect against invoicing the same restaurant order twice.

`runPostSaleSteps` calls restaurant order PUT with `status: "completed"`, `skipSaleCreation: true` and the original sale ID.

The Orders completion writer has its own transaction. The inspected version still records cash directly.

### Decision

PR 1 requires the payments lead's merged B9 writer, including fix (a) for tracked product stock and GL parity, its passing comparison test and fix (b) for linked-sale tip recovery.

Verify the actual merged writer before integration.

Compare equivalent POS and drawer bills for accepted sale lines, tenders, expected cash, product stock, recipe stock, customer balances and balanced GL postings.

Verify inclusive tax, mixed tax, loyalty redemption and accepted tips during linked recovery. Reuse the corrected payments-owned financial result.

A KWD 1.050 inclusive-tax amount containing KWD 0.050 tax and a KWD 0.100 tip must recover the full accepted KWD 0.100 tip. Include the applicable loyalty combinations.

Each writer calculates the accepted bill under lock. It calls the shared transaction-bound submission before financial writes. A failed submission aborts the entire transaction.

Both writers capture accepted sale and restaurant line snapshots in PR 1. Dedicated persistence tests ship with them.

Keep payment, stock, recipe, balance and GL operations under their current owners.

POS payment preserves linked completion. An interrupted completion leaves an immutable paid bill that still owns its table.

Recovery completes against the original sale. Apply FR-035a after confirmed completion.

Race both writers on the same closed bill. Exercise either writer winning. Verify one set of financial effects after recovery.

PR 2 has no additional payments prerequisite.

**Alternative considered.** An independent HTTP send can commit separately from payment. Retrying collection to finish restaurant completion risks duplicate financial effects.

## 13. When does kitchen work leave the display?

The current kitchen list filters aggregate preparation status. Restaurant completion can leave pending kitchen rows visible. Ticket PUT can overwrite child preparation statuses.

### Decision

Derive payment from the verified sale association. Store departure separately in `left_screen_at`.

- Unpaid close leaves active preparation unchanged.
- Earlier dine-in batches leave at settlement.
- A dine-in batch created by settlement remains visible and paid.
- Takeaway and delivery work remains visible and paid until bumped or fully served.
- Bump changes departure only.
- Final service removes completed preparation.
- Cancellation retracts remaining submitted units and clears active work.
- Unacknowledged withdrawal notices remain independent.

Use the automatic batch ID when excluding it from earlier dine-in departure updates.

A completed restaurant order can therefore retain eligible paid kitchen work.

The existing delivery screen supports pending, dispatched, in-transit, delivered and failed states. It exposes no subsequent transition after `failed`. Preserve that terminal behaviour.

After payment, permit only validated delivery progression and its operational fields.

## 14. How should legacy kitchen data be interpreted?

The existing kitchen relationship proves linkage. Earlier restaurant line edits may already have changed the submitted quantity, modifiers or notes.

### Decision

Keep historical `submitted_quantity`, `legacy_baseline_quantity` and `batch_no` null during migration.

Treat one unambiguous existing association as an operational legacy baseline. Freeze the currently linked quantity under lock before the first eligible quantity mutation, settlement or linked completion requires it.

Never label that baseline as verified historical submission.

An empty kitchen header supplies no submission evidence.

Exclude work belonging to restaurant orders already completed or cancelled before migration through the active query. Perform no historical visibility writes.

For legacy work settled after migration, use its frozen baseline and new settlement evidence. Apply the same Q1 rules as new work. Retain paid takeaway and delivery preparation until bump or completed preparation.

Recover a previously paid restaurant bill awaiting completion through its original sale.

Abort migration on conflicting ancestry or ambiguous assignments. Preserve historical data pending separate resolution.

**Alternative considered.** Backfilling verified quantities from mutable current restaurant rows would manufacture preparation history.

## 15. Why does All Ready fail?

`handleMarkAllReady` posts pending items directly to ready. It awaits `fetch` without checking the HTTP result. `handleMarkAllServed` has a similar unchecked loop.

`validItemTransitions` currently permits pending → preparing → ready → served. It permits cancellation before service.

The existing individual kitchen item PUT also copies its resulting status to the restaurant line. That becomes incorrect once a restaurant line has multiple allocations.

### Decision

Introduce the minimum allocation-aware individual update in PR 1.

Require `expectedStatus` and `expectedRemainingQuantity`. Lock the restaurant parent, kitchen header and allocation. Reject departed, exhausted, mismatched and stale work.

Stop propagating kitchen status to the restaurant order line. Update only the affected allocation and its aggregate ticket.

Derive aggregate state using the remaining non-cancelled quantities. Exclude zero-remaining allocations. All served means served. Ready and served together mean ready when active ready work remains. Mixed progress means preparing. All pending means pending. No eligible quantity means cancelled unless the surviving work was fully served.

Use the precise precedence in [data-model.md](data-model.md#preparation-transitions-and-visibility).

Add server-side All Ready and Mark Served in PR 3.

Use a savepoint per eligible allocation. Advance pending through preparing to ready. Report confirmed individual outcomes and failed counts. Preserve successful changes across recoverable per-line failures.

An unrecoverable database failure aborts the whole command.

A partial result completes its original intent. A fresh retry processes only remaining eligible work.

**Alternative considered.** Parallel browser requests cannot reliably report a consistent ticket result across partial failures.

## 16. How are retries and stale changes handled?

`src/lib/idempotency/server.ts` provides `parseIdempotencyKey`, `hashRequest`, `resolveMembership`, `runIdempotentWrite` and `AbortWrite`.

Completed reservations replay their recorded response. Request mismatch returns 422. An in-progress attempt returns 503. Replay checks membership and branch scope.

`src/lib/pos/checkout-intent.ts` currently scopes storage by tenant, user and `sale` or `return`. It submits POST requests. `classifyResponse` expects a top-level sale ID.

### Decision

Extend the existing mechanism for restaurant commands.

Retain operation, bill identity, HTTP method, endpoint, original body and original key. Preserve existing sale and return prefixes. Read old records without a method as POST.

Serialize conflicting commands per bill. Use a temporary creation identity before receiving the first order ID.

Validate each operation's successful response. A send returns `order`, `batch` and `sentQuantity`. A null batch and zero quantity complete an empty send.

Preserve the original normalized fingerprint for pre-deployment sale attempts in PR 1. Replay authorized recorded successes before applying new-write validation.

Refuse incompatible uncommitted legacy restaurant attempts. Preserve unresolved attempts for review.

For new order mutations, compare exact `expectedUpdatedAt` under lock. Advance the version monotonically at millisecond precision.

**Alternative considered.** A second retry framework duplicates station 1.10. A single restaurant storage slot loses independent pending attempts.

## 17. How do connected devices observe every batch?

`logAndBroadcast` can defer effects until the outer transaction commits. The sales route uses `withDeferredEffects` and `flushEffects`.

Restaurant and kitchen events are branch-scoped. Table events are company-only. `useRealtimeData` coalesces successive updates and polls when disconnected.

The HTTP broadcast fallback is fire-and-forget. The application can stop after the database commits and before the deferred broadcast runs.

### Decision

Persist exactly one batch per confirmed non-empty submission.

Schedule at most one kitchen creation notification for the committed batch. Empty sends, failed writes and recorded replays schedule none.

The ordinary successful path publishes one notification. A process interruption between commit and publication can produce zero. Reconciliation must recover that submission without issuing a second send or publication.

Check tenant, branch, current membership and applicable action permission on WebSocket and SSE delivery from PR 1.

Consume each authorized creation identity before the debounced refresh. Deduplicate by tenant and batch ID.

Reconcile persisted batches on reconnect, visibility restoration and every 15 seconds while connected.

Read `kitchen_orders.updated_at` from the last completely processed server cursor minus 30 seconds. Use pages of 100 ordered by `updated_at`, then `id`. Include departed batches.

Use the database clock for the read boundary. Keep a conservative completed cursor while an older application transaction could still commit affected rows.

Limit each reconciliation cycle to ten pages. If more rows remain, show the translated refreshing state and reload active tickets in full. Refresh notices and the selected bill independently.

Preserve the unfinished scan's upper boundary and continuation tuple. Resume it during the next cycle. Do not silently advance beyond unprocessed identities.

Advance the completed cursor only after the scan and its required reads succeed. A failed page retains the prior confirmed boundary.

A rapidly settled dine-in batch counts as delivered when the screen's recovery read returns its identity. Never restore departed work to active preparation.

Measure the connected acceptance workload at up to 50 concurrent batches.

- Producer evidence establishes exactly one committed batch and at most one creation publication, including retries.
- Consumer evidence establishes one observation per authorized screen under duplicate delivery.
- Suppress the notification while keeping the socket connected.
- Interrupt processing between commit and publication.
- Verify recovery within 20 seconds under the acceptance workload.
- Verify normal active display and corrections within 2 seconds of POS confirmation.
- Exercise the ten-page backlog fallback independently.

No event store or offline queue is required.

## 18. Which receipt is printed?

`printReceiptForSale` loads `/api/sales/[id]`, builds receipt HTML in the POS page and calls `quickPrint('receipt', ...)`.

`src/components/print/templates/ReceiptTemplate.tsx` is a separate template. The POS function uses its own inline HTML.

### Decision

Capture accepted service and preparation snapshots during sale creation in PR 1. Test both writers.

Extend the actual sale detail projection and inline POS receipt in PR 3.

Escape every stored label, modifier and note.

Preserve tender, discount, tax, change, locale and paper-size behaviour. Modifiers already included in unit prices remain informational.

**Alternative considered.** Reading current menu, table or server data during reprint would change the guest's original record.

## 19. How are migration and tenant lifecycle verified?

`createMigratedPglite` currently reads the complete journal and executes statements immediately.

`cascadeDeleteTenant` already performs protected deletion inside a platform transaction. It removes restaurant records before sales and sale items.

Migration `0082_restaurant_enhancements.sql` introduced the table's current order reference without a deletion action.

Migration `0018_add_restaurant_order_id_to_sales.sql` introduced the sales reference to restaurant orders. That reference currently uses an immediate check.

### Decision

Leave `src/lib/billing/delete-tenant.ts` unchanged.

Use tenant-qualified `ON DELETE CASCADE` for new ownership references to restaurant orders, restaurant items and kitchen rows.

Change `restaurant_tables.current_order_id` to `ON DELETE SET NULL`. Preserve `tenant_id` on any composite reference.

Keep financial references protected against orphaning. Make the existing reverse sale-to-order check deferrable until transaction completion. Apply the same transaction-safe treatment to the new sale-item association where a foreign key is used.

Deleting a restaurant parent alone must never cascade into a financial sale or remove an accepted invoice line. The existing tenant deletion removes both sides before its transaction commits.

Verify the actual constraints using the migrated schema.

Add a test-only predecessor cutoff to the migration replay helper. Seed both tenants. Apply the pending migration in one outer transaction. Inject failures and verify complete rollback. Repeat eligible linkage predicates and verify stable results.

Test deletion of an occupied table's tenant with linked sales, submitted work, performer records and withdrawal history. Preserve the second tenant and the existing billing safeguards.

Use PGlite for these persistence and lifecycle tests. Under K2, reserve dedicated local PostgreSQL suites for real connection races.

No production cleanup or manual production migration is included.
