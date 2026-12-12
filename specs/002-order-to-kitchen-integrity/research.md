# Station 5.0 research and decisions

The [specification](spec.md) and dated clarifications define behaviour. The [restaurant walkthrough](../../docs/pospay/RESTAURANT_PILOT_READINESS.md) supplies the B1–B7 reproductions.

The inspected migration baseline ends at `0157_payment_shift.sql`. The inspected Orders completion writer still creates a cash sale and cash payment. The payments lead's merged B9 implementation is an external integration prerequisite.

## 1. Where does a restaurant bill start?

`src/app/c/[slug]/pos/page.tsx` holds `orderType`, `selectedTableId`, `restaurantOrderId` and cart state separately.

`handleTableSelect` creates an order on selection. The restaurant order POST creates a kitchen header and occupies the table.

`addToCartWithModifiers` adds a local line. It calls `sendItemToRestaurantOrder` only when a restaurant order ID exists. That request does not check its response. `ensureRestaurantOrder` cannot recover earlier local additions reliably.

`handleSendToKitchen` displays a success message without submitting a batch.

`createRestaurantOrderSchema` requires a dine-in table and a delivery address.

**Decision.** Create the order and first billable items together. Allow unassigned dine-in orders and optional delivery details. Require a dine-in table before sending, closing for settlement or paying.

Use the existing `restaurantOrderItemId` in `CartItem` as the stable server identity. Keep `cartLineId` for rendering.

Persist every confirmed quantity, price, modifier, note, performer, customer, discount, tip and applicable delivery-detail change. Preserve the last confirmed order while a request is outstanding or rejected.

The existing order route resolves the branch using an explicit validated opening, the actor's opening returned by `findOpenShiftOfCashier`, or `resolveBranch` with the existing default fallback. It obtains the branch ID and checks access before issuing the order number.

`restaurantOrderInsert` constructs the typed branch-stamped insert. It does not resolve the branch.

**Alternative considered.** Creating orders only at send loses held work on reload. Creating them on table selection reproduces B4.

## 2. How does a table belong to a bill?

`restaurant_tables` contains `status`, `current_order_id`, `occupied_at` and `server_id`. The restaurant order contains `table_id`, `server_id` and `branch_id`.

The current availability check occurs before the creation transaction. Completion and cancellation update the table without checking its current order pointer.

`TableSelector` permits available and reserved tables. It disables occupied tables.

The table directory uses `requireCompanyScreen`. Restaurant tables carry no branch stamp. Station 1.9b therefore keeps the directory company-only.

**Decision.** Preserve company access for discovery and assignment. A branch-scoped cashier recovers an existing authorized bill through the restaurant order projection.

Selecting an available or reserved table creates no persistent ownership. Claim it on the first saved item or when attaching an existing non-empty unsent order.

Lock the tenant table row. Recheck active status, availability and ownership. Set the order pointer, occupancy time and status together.

Preserve the assigned server. Copy an eligible table server to an unassigned order when binding it. Validate the user against the tenant and branch.

Release only the matching current order pointer. Payment alone does not release a table while linked completion is outstanding.

The existing `reservations` table supplies `tenant_id`, `table_id`, `reservation_date` and `status`.

At release, check for a reservation belonging to the same tenant and table with `reservation_date` equal to the current business date and `status` equal to `pending` or `confirmed`.

Restore `reserved` when such a reservation exists. Otherwise restore `available`.

Use the current business date in the tenant's configured time zone. Keep the existing daily-summary reporting boundary separate.

The release operation leaves reservation records unchanged.

Test both release outcomes. Include current pending and confirmed reservations, expired and cancelled reservations, reservations for other dates and foreign tenant references.

**Alternative considered.** Client-side availability cannot serialize claims. Restoring the table's original status blindly would ignore reservations that changed during service. Expanding the table directory to branch scope would change the platform's existing access decision.

## 3. How do saved bills survive navigation?

The generic POS Hold action stores a held sale and calls `clearCart`. That clears `restaurantOrderId`. Recall reconstructs generic cart lines without reliable restaurant identity, preparation instructions or submission state.

The sales schema permits an absent restaurant order reference.

**Decision.** Apply Q10 in the UI and server.

Hide Hold while a restaurant bill is attached. Guard its handler, keyboard path and pending first save.

Replace generic restaurant Recall with the running-bills picker. Include assigned and unassigned dine-in, takeaway, delivery, closed unpaid and paid pending-completion bills.

Opening a bill is a read. Deliberate switching preserves unrelated carts and unresolved attempts. Handle disputed ownership and stale changes through a separate conflict-recovery path.

Determine restaurant checkout context from authenticated company and validated POS data. A missing client order type or generic held-sale ID cannot bypass the association requirement.

Keep retail sales, retail Hold and Recall, and supported returns unchanged.

**Alternative considered.** Copying restaurant state into `held_sales` introduces a second mutable bill.

## 4. What represents a submission?

`restaurantOrdersRelations` currently exposes `kitchenOrder: one(kitchenOrders)`. The database relationship supports multiple kitchen headers.

The restaurant item POST finds the first kitchen order and adds preparation work immediately. Item PUT can propagate a preparation status. DELETE physically removes kitchen rows.

`kitchen_order_items` has no submitted quantity. Kitchen reads obtain the quantity and instructions from mutable restaurant items.

**Decision.** Use `many(kitchenOrders)`. Create a header only for a successful non-empty send. Store a positive immutable submitted quantity per kitchen allocation.

Use the existing ticket UUID as the realtime identity. Allocate a per-order sequence under the parent lock.

The submission operation reads all outstanding quantities. A client cannot choose individual portions to submit.

Preserve submitted instructions on their original accepted line. Create a replacement line when changing a submitted instruction.

**Alternative considered.** A separate submission table duplicates the current kitchen header. Mutable order-line quantities cannot preserve earlier batch sizes.

## 5. How are mixed quantities corrected?

The current local cart can change independently of the persisted restaurant order. A removed tea can leave the saved amount at KWD 4.750 instead of KWD 4.500.

**Decision.** Calculate sent quantities from original allocations less audited withdrawals. Calculate held quantity from billable quantity less effective sent quantity.

Reductions consume held units first. Additional reductions withdraw newest submitted allocations first.

Instruction replacements carry `affectedQuantity` and `affectedSentQuantity`. The difference identifies the affected held portion.

Build a mixed line by adding two burgers, sending all two and adding three more to that line. Replacing one submitted portion leaves one submitted and three held on the original identity. The replacement obtains a new ID and remains held.

A note-only replacement retains its accepted price. A changed modifier selection receives its newly validated price.

Normalize PUT quantity zero to the same removal operation as DELETE. Apply identical authorization, withdrawal, reason, history and bill-termination rules.

Retain zero-quantity history when referenced. Exclude it from billable projections, sales, ingredient consumption and `getMenuPerformance` in `src/lib/reports/business-specific.ts`.

**Alternative considered.** An absolute quantity and new instructions alone cannot identify the intended portion of a mixed line.

## 6. How are accepted prices and restaurant amounts protected?

`addToCartWithModifiers` combines product and modifier prices. The current sales route calls `resolveSalePosProfileRules`, `resolveCartLinePrices` and `checkPosProfileRules` against current catalogue data.

The POS page distributes header discounts using a floating-point ratio. The generic sale schema coerces monetary fields to JavaScript numbers. The sale writer can accept client tax information.

`src/lib/money/money.ts` already implements `allocate` using bigint arithmetic and largest remainders. Equal remainders go to earlier input positions.

`src/lib/money/currencies.ts` defines three minor digits for KWD, BHD and OMR. AED, SAR and QAR use two.

`src/lib/utils/tax-template.ts` already uses `allocateInclusiveTaxes` and `percentOf`. Its public calculation result currently exposes monetary numbers. The restaurant calculation needs an exact text result through persistence.

**Decision.** Validate a new item, changed modifier selection or requested price override against the applicable current rules. Persist accepted modifier names, selections and prices. Store the modifier-inclusive unit price once.

Use the saved price for quantity edits, note-only replacements, handover, send and settlement. An inactive modifier or changed menu price cannot re-price an accepted line.

### Shared discount allocation

Add one shared helper to `src/lib/money/money.ts`.

```ts
export function allocateDiscount(
  lineTotals: readonly MoneyInput[],
  discount: MoneyInput,
  currency: string,
): string[]
```

Expose it through the existing `@/lib/money` entry point.

The helper accepts monetary line totals, an already calculated monetary discount and the supported currency.

Return one exact decimal-text discount share for each input line, in the same order.

Use the existing `allocate(discount, lineTotals, currency)` implementation for proportional largest-remainder distribution in minor units.

Validate nonnegative line totals and discount. Reject a discount exceeding their sum.

A zero discount returns zero shares at the currency's scale. A discount equal to the total returns each line's full amount.

All-zero lines accept only zero discount. They return corresponding zero shares. Reject a positive discount on an all-zero subtotal before calling `allocate`.

A zero-valued line receives no share of a positive discount on a nonzero subtotal.

Keep the helper independent of restaurant orders, line IDs, tax templates, customer exemptions and payment rules. The caller determines eligibility and input order.

Write the failing unit tests first in `src/lib/money/__tests__/allocate-discount.test.ts`.

| Case | Expected result |
|---|---|
| Unequal remainder distribution | Largest remainders receive the remaining minor units. |
| Equal remainders | Earlier input positions receive the remaining minor units. |
| Zero discount | One correctly scaled zero per input line. |
| Discount equal to subtotal | Every line receives its full amount. |
| All-zero lines | Zero shares for zero discount. Reject a positive discount. |
| KWD | Three-decimal output and exact fils conservation. |
| AED | Two-decimal output and exact minor-unit conservation. |

Implement and verify the helper before integrating the restaurant bill caller.

### Restaurant caller

`src/lib/pos/restaurant-bill.ts` performs the restaurant-specific calculation.

1. Read positive accepted lines under the order lock.
2. Sort eligible lines by stable order-line UUID for deterministic remainder ties.
3. Calculate each line amount using `mulMoney`.
4. Sum the line amounts using `sumMoney`.
5. Compute the authorized fixed or percentage header discount exactly.
6. Call `allocateDiscount(lineTotals, discount, currency)`.
7. Subtract each returned share from its corresponding accepted line amount.
8. Resolve tenant-qualified tax templates and customer exemption.
9. Call the existing tax helpers for half-up tax per discounted line. Preserve inclusive and exclusive component treatment.
10. Sum the exact components and apply the existing tip, loyalty and tender rules.
11. Compare the submitted bill and total with the server calculation.
12. Persist server-derived sale amounts, discounts and tax fields.

An allocation must sum exactly to the discount.

Keep an exact decimal-text result through the restaurant tax calculation. Reuse the established tax rules and exact primitives. Preserve the public behaviour of unrelated tax callers.

Restaurant validation must obtain exact monetary text before the generic sale schema's numeric coercion. New restaurant clients send monetary values as decimal text. A submitted total is comparison evidence only.

Never persist a client-calculated per-line discount, tax amount, template choice or tax breakdown for a restaurant sale.

The submitted item set must still match the locked order. Reject substitutions even when the grand total is unchanged.

Add failing PR 1 integration tests for one-fils discrepancies, allocation remainders, deterministic ties, mixed inclusive and exclusive taxes, customer exemption and equal-grand-total substitutions.

The generic retail POS money correction belongs to payments. Its later caller will reuse the same `allocateDiscount` helper. Station 5.0 makes no retail POS integration change.

**Alternative considered.** Reusing the current floating ratio or converting authoritative restaurant values through `Number` would violate Constitution II. A restaurant-specific allocation implementation would duplicate the shared money operation needed by payments.

## 7. How are submitted price changes audited?

An authorized employee can change the accepted price of an unpaid line under the applicable POS profile.

The existing `logActivityTx` in `src/lib/utils/activity-log.ts` writes through an existing transaction. It propagates a failure to its caller.

The existing `activity_logs` table has `tenant_id`, `user_id`, `action`, `entity_type`, `entity_id`, `metadata` and `created_at`.

**Decision.** Use `logActivityTx` for an authorized price change on a line with submission history.

Record the tenant, actual actor, restaurant line ID, order identity, old price, new price and confirmation time. Store both prices as exact decimal text in `metadata`.

Use the existing `update` action. The activity entry identifies the restaurant order item.

The audit and accepted price change commit together. A failure rolls back both. Replaying an accepted change creates no additional activity entry.

A later sent-item withdrawal uses the stored accepted price at the moment of withdrawal. The submission-time price does not override an authorized later price change.

For example, an authorized change from KWD 3.000 to KWD 3.250 produces one price-change activity entry. Withdrawing one submitted unit afterwards records a withdrawal value of KWD 3.250.

A price edit alone creates no withdrawal, preparation request or void-report count.

Write the failing price-audit test before implementing the mutation. Cover the actual actor, old price, new price, time, subsequent withdrawal, unauthorized change, rollback and replay.

**Alternative considered.** Extending the withdrawal table to store price changes would require rows without withdrawn quantities or kitchen allocations. It would complicate notice and reporting queries. A new history table would duplicate the existing transactional activity log.

## 8. Which shared reads need tenant work?

`resolveTaxTemplatesForItems` selects items and templates by ID. `resolveTransactionTaxTemplate` also resolves a template by ID. Default-template reads need explicit tenant qualification on the referenced template and its children.

The modifier calculation joins `modifiers`, `modifier_groups` and `modifier_group_items`. Every side needs tenant qualification.

Opening detail initially loads an opening by ID before applying `visibleRow`. Its nested associations also require explicit predicates.

**Decision.** Pass tenant identity through tax resolver signatures and callers. Qualify item, template, template-item, account and default-template reads.

Update affected work-order callers to pass the current tenant without changing their calculation policy.

Qualify modifier groups and linking records. Validate customer, staff, branch and item references independently of RLS.

Read opening headers by tenant and ID. Qualify register, warehouse, balances, user, sales, closing and reconciliation children.

Exercise deliberately foreign associations in restricted-role PGlite tests.

**Alternative considered.** Filtering only the top-level parent leaves reused calculation and reporting dependencies outside Constitution I's explicit predicate requirement.

## 9. How are performer shares restored?

Restaurant POS service lines already call `performersForNewLine` and `updatePerformers`. `CartPanel` renders `PerformerPicker`.

`sale_item_performers` requires an existing sale item. It cannot store shares before checkout.

**Decision.** Add an optional performer JSONB field to `restaurant_order_items`. Use the existing `{ userId, shareBps }` representation.

Reuse `validatePerformerShares`, `normalizePerformers`, `performersSignature` and branch staff validation.

Validate assignments at save and settlement. Restore the accepted shares on handover. A replacement inherits the existing shares unless changed through an authorized edit.

Write sale performer data through the existing settlement operation.

**Alternative considered.** A second performer subsystem would duplicate current sale functionality.

## 10. What constitutes a sent-item void?

`OrderDetailDrawer` uses `CancellationReasonModal` with `documentType="sales_order"`. It loads the configured cancellation reasons through `/api/cancellation-reasons`.

The existing modal supports free text. Q2 requires a listed reason for submitted withdrawals.

`manageRestaurantOrders` is the restaurant management permission. `voidSales` concerns completed sales.

**Decision.** Require `manageRestaurantOrders`. Validate the active `sales_order` cancellation list on the server. Preserve the existing built-in reason fallback when no configured list exists.

Create an immutable withdrawal allocation for each affected kitchen line. Share one correction UUID and confirmation time.

Count one affected restaurant line per correction. Value withdrawn submitted units at the modifier-inclusive accepted price in force at withdrawal, before header discount and tax.

Preserve served history. Keep the kitchen notice outstanding until acknowledged.

**Alternative considered.** Activity messages alone cannot allocate partial withdrawals reliably. A new PIN or `voidSales` requirement would change Q2.

## 11. How are shift and daily membership selected?

`findOpenShiftOfCashier` in `src/lib/branches/operations.ts` accepts tenant, user and an optional branch. It selects an applicable open shift under `FOR UPDATE`.

Opening detail uses authentication and branch visibility. Opening list uses effective `manageSales` to determine colleague visibility. Close requires `createSales`, a visible opening, the applicable register and ownership or the literal owner or manager role.

The existing daily summary requires `managePOS`. It constructs server-local `dayStart` and `dayEnd`. Its trade query selects closing entries by `closing_time` without a general active-closing filter.

**Decision.** Record the actual voiding user's applicable opening at confirmation. Store null when no applicable opening exists.

A shift summary groups only withdrawals stamped with that opening. Two different cashiers performing withdrawals during their own shifts produce separate opening groups.

A third authorized user without an opening produces a daily-only withdrawal.

Daily reporting queries withdrawal facts directly by `voided_at` using the same inclusive server-time bounds as the existing daily report.

Cancellation and reclose cannot duplicate or reassign withdrawal evidence. Historical opening detail respects its applicable active closing cutoff.

Preserve the current audience of each reporting surface.

**Alternative considered.** Stamping the original order's opening misattributes handover corrections. Joining through payments or closing entries can omit or multiply withdrawals.

## 12. How does settlement become atomic?

`POST /api/sales` uses `createSales`, the station 1.10 reservation, branch and opening resolution, restaurant-order locking and the sale association.

The sale transaction sets `restaurant_orders.sale_id`. The existing checks prevent invoicing a restaurant order twice.

`runPostSaleSteps` calls restaurant order PUT with `status: "completed"`, `skipSaleCreation: true` and the original sale ID.

The Orders completion writer has its own transaction. Payments owns B9 and the missing tracked product-stock and GL effects.

**Decision.** Rebase on B9 before integrating either writer.

Each writer calculates the accepted restaurant bill under lock and calls the shared transaction-bound submission before financial writes. A failed submission aborts the entire transaction.

Both writers capture the accepted sale and restaurant line snapshots in PR 1. Dedicated persistence tests ship with those writers.

Keep existing payment, stock, recipe, balance and GL operations under their current owners.

POS payment preserves the linked completion step. An interrupted completion leaves an immutable paid bill that still owns its table. Recovery completes against the original sale.

PR 2 requires the payments parity fix and a passing comparison that exercises either writer winning a settlement race.

**Alternative considered.** A separate HTTP send can commit independently of payment. Retrying collection to finish an order risks duplicate financial effects.

## 13. When does kitchen work leave the display?

The current kitchen list filters aggregate preparation status. Restaurant completion can leave pending kitchen rows visible. Ticket PUT can overwrite child preparation statuses.

**Decision.** Derive payment from the verified sale association. Store departure separately in `left_screen_at`.

- Unpaid close leaves active preparation unchanged.
- Earlier dine-in batches leave at settlement.
- A dine-in batch created by settlement remains visible and paid.
- Takeaway and delivery work remains visible and paid until bumped or fully served.
- Bump changes departure only.
- Final service removes completed preparation.
- Cancellation retracts remaining submitted units and clears active work.
- Outstanding withdrawal notices remain independently visible.

Use the exact automatic submission ID to distinguish a new dine-in batch.

The delivery screen supports pending, dispatched, in-transit, delivered and failed states. It exposes no subsequent transition after `failed`. Preserve that terminal behaviour.

**Alternative considered.** Setting every line to served at payment manufactures preparation history.

## 14. How should legacy kitchen data be interpreted?

Legacy allocations contain no verified submitted quantity. The previous restaurant item PUT can overwrite the linked quantity, modifiers and notes.

A surviving association establishes linkage. It cannot establish the original submission.

**Decision.** Preserve null submitted quantities. Use the currently linked restaurant line as a documented operational baseline. Freeze it before a subsequent operation changes its quantity or uses the allocation in settlement.

Keep legacy terminal work that was completed or cancelled before migration out of the active query. Do not update historical departure or preparation fields for visibility.

When an existing running legacy order is settled after migration, establish its baseline under lock and apply Q1. Its earlier dine-in work departs. Its active takeaway or delivery work remains paid until bumped or fully served.

The new settlement snapshots and frozen operational baselines provide evidence that a legacy order passed through the new transaction. Preserve this evidence during linked completion. No historical visibility backfill is needed.

Test edited legacy lines, completed pending dine-in work, post-migration paid off-premises work, empty headers and unresolved associations.

**Alternative considered.** Copying today's quantity into verified submission history manufactures a historical fact. Excluding every completed legacy parent forever would violate Q1.

## 15. Why does All Ready fail?

`handleMarkAllReady` posts pending items directly to ready. It awaits `fetch` without checking the HTTP result. `handleMarkAllServed` has a similar unchecked loop.

The existing `validItemTransitions` requires pending, preparing, ready and served in order. It permits preparation cancellation before service.

**Decision.** Use one server-side ticket command. Apply each legal step explicitly. Use a savepoint per eligible line and return confirmed outcomes.

Individual transitions carry `expectedStatus` and `expectedRemainingQuantity`. Recheck both under lock. A partial withdrawal that changes quantity invalidates an earlier displayed transition.

Skip ready, served, cancelled and exhausted work during All Ready. Mark Served processes ready lines only.

A confirmed partial result completes its original attempt. A new retry processes remaining eligible work.

**Alternative considered.** A pending-to-ready shortcut weakens the established workflow. An unchecked browser loop cannot describe partial failure reliably.

## 16. How are retries and stale changes handled?

`src/lib/idempotency/server.ts` provides `parseIdempotencyKey`, `hashRequest`, `resolveMembership`, `runIdempotentWrite` and `AbortWrite`.

Completed reservations replay their recorded response. Request mismatch returns 422. An in-progress attempt returns 503. Replay checks membership and branch scope.

`src/lib/pos/checkout-intent.ts` currently scopes storage by tenant, user and `sale` or `return`. It submits POST requests. `classifyResponse` expects a top-level sale ID.

**Decision.** Extend the existing mechanism for restaurant commands.

Retain operation, bill identity, HTTP method, endpoint, original body and original key. Preserve existing sale and return prefixes. Read old records without a method as POST.

Serialize conflicting commands per bill. Use a temporary creation identity before receiving the first order ID.

Validate each operation's successful response. A send returns `order`, `batch` and `sentQuantity`. A null batch and zero quantity complete an empty send.

Preserve the original normalized fingerprint for pre-deployment sale attempts in PR 1. Replay authorized recorded successes before applying new-write validation.

Refuse incompatible uncommitted legacy restaurant attempts. Do not silently rebuild them into a new payment.

For new order mutations, compare exact `expectedUpdatedAt` under lock. Advance the version monotonically at millisecond precision.

**Alternative considered.** A second retry framework duplicates station 1.10. A single storage slot for all restaurant commands loses independent pending attempts.

## 17. How do connected devices observe every batch?

`logAndBroadcast` can defer effects until the outer transaction commits. The sales route uses `withDeferredEffects` and `flushEffects`.

Restaurant and kitchen events are branch-scoped. Table events are company-only. The existing `useRealtimeData` coalesces successive updates and polls when disconnected.

The HTTP broadcast fallback is fire-and-forget.

**Decision.** Publish one kitchen creation per committed batch. Check tenant, branch, current membership and applicable action permission on WebSocket and SSE delivery from PR 1.

Consume each authorized creation identity before the debounced refresh. Deduplicate by tenant and batch ID.

Reconcile persisted batches on reconnect, visibility restoration and every 15 seconds while connected.

Read `kitchen_orders.updated_at` from the last confirmed server cursor minus 30 seconds. Use pages of 100 ordered by `updated_at`, then `id`. Include departed batches.

Use the server's database clock for the read boundary. Keep a conservative cursor while an older application transaction could still commit rows outside the overlap. See the [kitchen contract](contracts/kitchen.md).

Advance the durable browser boundary only after every page succeeds. Refresh active tickets, notices and the current POS bill independently.

A rapidly departed batch retains its submission identity without returning to active preparation.

Measure producer and consumer behaviour separately.

- The server test counts one committed batch and one published creation.
- The consumer test delivers the same identity twice and observes one submission.
- The connected timing test measures POS confirmation to kitchen display on the same local network.
- The lost-notification test suppresses live delivery while keeping the connection up. Recovery must complete within 20 seconds.

**Alternative considered.** An active-list refresh can miss a promptly departed batch. A separate event store or offline queue has no current caller.

## 18. Which receipt is printed?

`printReceiptForSale` loads `/api/sales/[id]`, builds receipt HTML in the POS page and calls `quickPrint('receipt', ...)`.

`src/components/print/templates/ReceiptTemplate.tsx` is a separate template. The POS function uses its own inline HTML.

**Decision.** Capture accepted service and preparation snapshots during sale creation in PR 1. Test both writers.

Extend the actual sale detail projection and inline POS receipt in PR 3. Escape every stored label, modifier and note.

Preserve tender, discount, tax, change, locale and paper-size behaviour. Modifiers already included in unit prices are informational on the receipt.

**Alternative considered.** Reading current menu, table or server data during reprint would change the guest's original record.

## 19. How are migration and tenant lifecycle verified?

`createMigratedPglite` currently reads the complete journal and executes statements immediately.

`cascadeDeleteTenant` uses an existing privileged `db.transaction`. It protects tenant deletion with subscription, tenant and gateway-payment locks and unsettled-payment checks.

**Decision.** Add a test-only journal cutoff. Seed both tenants on the predecessor schema. Apply pending migration statements in one outer transaction. Verify complete rollback and repeat-safe linkage predicates.

Retain the existing privileged deletion operation. Its station changes must scope every tenant-owned statement with `tenant_id`. Never load tenant-owned resources by ID alone.

Clear tenant table pointers, order-to-sale links, sale-to-order links and dependent sale-item references before deleting their targets. Remove withdrawal records before kitchen allocations.

Record the privileged operation as a justified Constitution I deviation. Test it with an occupied table, linked sale, submitted work, performer records and withdrawal history. Preserve the second tenant.

No production cleanup or manual production migration is included.
