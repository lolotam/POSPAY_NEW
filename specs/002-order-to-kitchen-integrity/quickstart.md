# Validation guide — Station 5.0

Run after implementation in an isolated checkout.

This guide defines expected outcomes. No implementation tests or browser checks have been run for this revision.

Use the [restaurant order](contracts/restaurant-orders.md), [kitchen](contracts/kitchen.md) and [settlement and reporting](contracts/settlement-and-reporting.md) contracts.

## Setup

1. Confirm the integration base contains the actual merged B9 writer. Record its revision and tender contract.
2. Record the PM-assigned migration number and preceding journal entry.
3. Before PR 2, confirm the payments-owned drawer product-stock and GL parity fix and its passing comparison test.
4. Install repository dependencies with `npm ci` in the isolated implementation checkout if necessary.
5. Use `createMigratedPglite` and `pgliteAsPool` from `src/lib/db/test-support/replay-migrations.ts` for automated persistence tests.
6. Prepare a disposable PostgreSQL 18 instance on the local machine for browser and concurrency rehearsal. Verify the host, port and database name without printing connection strings or secrets.
7. Use the repository's normal two-role configuration. Ensure the restricted `app_user` and tenant transaction settings exercise RLS.
8. Use the approved local startup migration and fixture process. Do not hand-apply station SQL.
9. Follow the setup and menu configuration in the [readiness walkthrough](../../docs/pospay/RESTAURANT_PILOT_READINESS.md).
10. Start the custom server with `npm run dev` after verifying the disposable target. `npm run dev:next` alone does not provide the custom WebSocket server.
11. Allow local WebSockets. Confirm an established connection in the browser network panel.
12. Open separate contexts for two cashiers, two kitchen displays and unauthorized users.

Never use a shared, staging or production database.

## Fixture

Create independent tenants A and B.

Tenant A has branches A1 and A2. Tenant B has its own restaurant and authorized branch.

| User | Effective access |
|---|---|
| Cashier A | Tenant A, company-level scope, restaurant management and POS settlement. Active register and personal opening in A1. |
| Cashier B | Tenant A, company-level scope, restaurant management and POS settlement. Separate identity, device, register and personal opening in A1. |
| Scoped cashier | Tenant A, A1 only, authorized restaurant management and applicable payment actions. |
| Cook | Tenant A, A1, `manageRestaurantOrders`. |
| Waiter | Tenant A, A1, restaurant management and no personal open shift. |
| Sales-only user | `createSales` without restaurant management. |
| Colleague | Tenant A, A1, permitted existing opening-detail read, no managerial close authority. |
| Summary manager | Existing `manageSales`, `createSales` and `managePOS` authority. |
| Other branch user | Tenant A, A2 only. |
| Other tenant user | Tenant B only. |

Use Cashier A and B for directory discovery, table assignment and the main dine-in rehearsal.

Use the scoped cashier for authorized order-based recovery.

Set KWD and Kuwait display time. Include a fixture where company display time differs from server time.

Open the two independent cashier shifts with known floats. Enable cash, card and KNET.

Configure tracked product stock, a recipe ingredient, a customer and the existing GL configuration. Record initial balances and stock quantities.

Create eight tables across two areas.

Include:

- Available T1 and T7.
- A reserved table without a remaining active reservation at release.
- A table with a pending reservation for the current business date.
- A table with a confirmed reservation for the current business date.
- An unavailable table.
- An inactive table.
- A table assigned to an existing eligible server.

Use a zero-tax menu for B3. Add separate mixed-tax and exempt-customer fixtures.

| Item | Accepted unit price |
|---|---:|
| Hummus | KWD 1.250 |
| Karak Tea | KWD 0.250 |
| Beef Burger | KWD 2.750 |
| Extra cheese modifier | KWD 0.250 |
| No onion modifier | KWD 0.000 |
| Grilled Chicken | KWD 3.500 |
| Kunafa | KWD 1.500 |
| Orange Juice | KWD 0.750 |

Link the burger modifiers through the existing modifier group and item association.

Configure the current restaurant cancellation reasons.

Include a service item with two eligible performers and an assigned server different from the settling cashier.

The principal dinner bill contains Hummus, two Karak Teas and one burger with Extra cheese. Its total is KWD 4.750.

## Delivery slice boundaries

Run each scenario only when its implementing slice exists.

| Slice | Executable checks |
|---|---|
| PR 1 | Setup, Fixture, Automated regression baseline, sections 1–7, 9–12, 14–15, 19 and applicable section 22 cases, migration and lifecycle rehearsal, and the PR 1 responsive surfaces. Apply the exclusions below. |
| PR 2 | Repeat PR 1. Add all picker and handover steps in sections 3–4, 7–10 and 15. Run sections 8, 13, 14, 17 and applicable section 22 cases. Run B14 with working WebSockets. |
| PR 3 | Run the complete guide, including sections 16, 18, 20 and 21, partial All Ready recovery and every SC-001–014 sample. |

### PR 1 exclusions

The following steps require later UI work.

- Section 3 steps 4–6. Keep the original bill attached and assign T1 directly after the missing-table assertions.
- Section 4 step 3 and the equivalent delivery reload. Settle the attached bills directly.
- Section 7 step 5 and performer restoration on another device. Verify the stored financial state through authorized detail and settlement.
- All of section 8.
- Section 9 steps 4–6. Test Hold, shortcuts and detached checkout on the attached bill. Test the saved order through existing detail.
- Section 10 step 3. Complete the existing closed order from Orders.
- Section 14 step 5, which requires PR 3 bulk actions. Defer the two-bill picker exercise in step 7 to PR 2.
- Section 15's cross-device picker recovery. Exercise recovery through the existing Orders drawer and confirmed sale link.
- Final receipt instruction rendering and reprint presentation in section 18. Verify stored snapshots directly in PR 1.
- The PR 2 reconciliation cursor and B14 browser assertions.
- The PR 3 report displays. Verify the underlying withdrawal records and values in PR 1.

These exclusions do not defer automatic submission, rollback, payment guards, legacy checkout replay, snapshot persistence, event authorization or Q1 visibility.

PR 2 also excludes section 14 step 5 and the PR 3 kitchen bulk-action assertions.

## Automated regression baseline

Write each regression before its corresponding fix. Record its original failing observation and subsequent passing result.

| Finding | Pre-fix failure | Expected result |
|---|---|---|
| B1 | Adding an item immediately starts kitchen work. Send produces only a toast. | Zero kitchen allocations before send. One complete batch afterwards. |
| B2 | Pre-table, takeaway and delivery additions can remain outside a restaurant order. | Every service type persists before submission. |
| B3 | Removing a tea leaves the saved bill at KWD 4.750. | Confirmed bill becomes KWD 4.500. One tea is withdrawn. |
| B4 | Selection occupies an empty table. Completion and cancellation can leave work active. | No empty occupancy. Q1 departure and cancellation are correct. |
| B5 | Pending-to-ready returns 400 while All Ready reports success. | Server performs permitted steps and reports failures. |
| B6 | Kitchen and receipt omit preparation and service details. | Accepted instructions and service snapshots survive reprint. |
| B7 | Occupied tables are disabled and a second POS cannot restore the bill. | Authorized devices resume the same order. |

Also capture the detached Hold/Recall path, catalogue repricing, mixed-line ambiguity, restaurant floating discount allocation and client tax persistence.

Use the existing test patterns.

- `src/app/api/__tests__/restaurant-order-sale-link.pglite.test.ts`
- `src/app/api/__tests__/qa-shift-restaurant-order.pglite.test.ts`
- `src/app/api/__tests__/branch-scope-child-writes.pglite.test.ts`
- `src/app/api/__tests__/branch-scope-round2-regressions.pglite.test.ts`
- `src/app/api/__tests__/branch-scope-strict-404.pglite.test.ts`
- `src/app/api/__tests__/money-jsonb.pglite.test.ts`
- `src/app/api/__tests__/money-sales.pglite.test.ts`
- `src/app/api/__tests__/sale-idempotency.pglite.test.ts`
- `src/app/api/__tests__/sale-idempotency-rollback.pglite.test.ts`
- `src/app/api/__tests__/split-payment.pglite.test.ts`
- `src/app/api/__tests__/qa-shift-close-serialize.pglite.test.ts`
- `src/lib/idempotency/__tests__/server.pglite.test.ts`
- `src/lib/pos/__tests__/checkout-intent.test.ts`
- `src/components/pos/__tests__/CartPanel.test.tsx`
- `src/components/pos/__tests__/ShiftCloseModal.test.tsx`
- `src/app/c/[slug]/pos/__tests__/receipt-i18n.test.tsx`

Use real migrated tables and actual route handlers.

Mock authentication and external effects only where necessary.

Every tenant-data change requires both tenants and separate branch authorization tests.

Update fixtures that currently create empty headers or assume one kitchen order. Preserve their original money, stock, scope and replay assertions.

## Dinner service walkthrough

### 1. Abandoned selection and initial order

1. Open the POS and kitchen in separate contexts.
2. Select T7 and leave without adding an item.
3. Verify T7 remains available and no restaurant order exists.
4. Repeat with a reserved table. Preserve its existing status and reservation.
5. Select T7 again. Add Hummus, two Karak Teas and one Beef Burger with Extra cheese.
6. Add the note `Cut in half`.
7. Inspect the POS and Orders drawer.

Expected results:

- One persisted bill with four accepted units.
- Total KWD 4.750.
- Four unsent units and zero sent units.
- T7 points to its current order and is occupied.
- No kitchen ticket or creation notification.
- Hold is hidden.
- A failed save is visible and does not add a confirmed line.

Repeat the first-item claim on a reserved table.

Verify the selection itself changes nothing. The first saved item claims the table.

Complete or cancel the bill. Verify `available` when no active reservation remains.

Repeat with a pending reservation for the current business date and then a confirmed reservation. Both releases restore `reserved`.

A reservation for another date, another table or another tenant cannot determine this release.

### 2. First and second submissions

1. Press Send to kitchen.
2. Record the order ID, batch ID, batch number and version.
3. Inspect both authorized kitchen displays.
4. Press Send again without adding another item.
5. Add Kunafa and Orange Juice.
6. Verify the first batch remains unchanged.
7. Send the additional items.

Expected results:

- Batch 1 contains the original four units.
- The burger retains Extra cheese and `Cut in half`.
- The empty send returns a null batch and zero quantity.
- No empty header, creation publication or false-success message appears.
- Batch 2 contains only Kunafa and Orange Juice.
- The restaurant order number is unchanged.
- Each confirmed submission meets the connected timing requirement.

Repeat with a third batch after an earlier kitchen item is ready.

### 3. Pre-table dine-in and recovery

1. Start a dine-in bill without a table.
2. Add Kunafa and Orange Juice.
3. Attempt Send, Close for settlement and Pay before assignment.
4. Reload the POS.
5. Open Running bills and select the unassigned bill.
6. Open the same bill on the second company-authorized device.
7. Assign T1 and send.

Expected results:

- The saved order totals KWD 2.250.
- All three premature actions identify the missing table.
- The order remains open and editable.
- No premature sale, payment or kitchen submission occurs.
- Both devices restore the same order and line identities.
- Assignment retains prices, quantities and instructions.
- The successful batch contains both items once.

Repeat by changing an unassigned unsent order to takeaway.

Switch an assigned unsent bill to delivery. Verify conditional release of its previous table.

After first submission, reject changes to order type or table.

### 4. Takeaway and paid delivery

1. Select Takeaway and add Grilled Chicken.
2. Verify a saved KWD 3.500 order without a table.
3. Reload and reopen it through Running bills.
4. Send and pay at the counter.
5. Leave preparation pending.
6. Repeat with delivery without address, phone or fee.
7. Repeat with optional delivery details and a nonzero stored fee.

Verify:

- Both types persist without a table.
- The kitchen identifies the correct service type.
- Payment retains outstanding preparation with a paid marker.
- Optional labels are absent when their values are missing.
- The stored delivery fee retains its existing arithmetic treatment.
- Bump removes the paid ticket without changing preparation history.

On the paid delivery order:

1. Dispatch with a driver name, phone and estimated time.
2. Advance to `in_transit`.
3. Advance to `delivered`.
4. Repeat on a different delivery through `failed`.
5. Verify the existing failed state exposes no subsequent transition.
6. Attempt dispatch, transit and delivery after failure.
7. Attempt a mixed dispatch and fee edit, a table change, cancellation and quantity edit after payment.

Confirm permitted progression and unchanged sale, tender, order amounts and kitchen work.

Reject progression from `failed` and every prohibited mixed or financial mutation.

### 5. Correct a sent bill — B3

Use a fresh KWD 4.750 T7 dinner bill.

1. Submit all four units.
2. Remove one tea using a listed reason.
3. Inspect the confirmed cart, saved order, original allocation and outstanding notice.
4. Acknowledge the notice on the second kitchen display.
5. Collect cash KWD 2.000 and card KWD 2.500.
6. Complete and print the sale.
7. Retry restaurant completion against that sale.

Expected results:

- The confirmed amount immediately changes from KWD 4.750 to KWD 4.500.
- One tea remains billable.
- One tea is withdrawn from its original batch.
- One logical withdrawal has value KWD 0.250.
- Acknowledgement does not change the amount or report totals.
- One sale has the two accepted tenders.
- Cart, order, sale and receipt differ by KWD 0.000.
- Repeated completion creates no additional stock, cash or GL effect.

Record the incorrect pre-fix restaurant amount separately from B9's payments-owned inflated cash regression.

### 6. Mixed quantities and targeted preparation corrections

Use unpaid bills.

| Action | Expected result |
|---|---|
| Add three held teas and reduce to one | One held unit. No withdrawal. |
| Add two teas, send all and increase to five | Two submitted, three held. |
| Reduce five to three before another send | Two submitted, one held. |
| Add two, send all, add three, send all, add one and reduce six to one | Consume one held unit. Withdraw three from the latest batch and one from the earlier batch. Count one affected line. |
| Change Extra cheese to No onion on submitted work | Withdraw original instructions. Keep the replacement held. |
| Change a note on one submitted portion | Retain the accepted price. The replacement waits for submission. |
| Withdraw part of a preparing or ready allocation | Preserve the remaining status. |
| Withdraw a served portion before payment | Preserve served history. Remove its contribution to billing. |
| Remove the last held quantity | End the bill and release its table without a sale. |
| Remove the last submitted quantity | End the bill. Preserve the notice until acknowledged. |
| Send after a correction | Submit only outstanding new and corrected quantities. |

For the mixed-line regression:

1. Add two Extra cheese burgers at KWD 3.000 each.
2. Send all outstanding quantities.
3. Add three more portions to the same accepted line.
4. Verify two submitted and three held portions.
5. Replace one submitted portion with No onion using `affectedQuantity: 1` and `affectedSentQuantity: 1`.
6. Supply a valid withdrawal reason.
7. Read the original and replacement lines.

Expected results:

- Original identity retains four units, one submitted and three held.
- The replacement has a distinct identity and one held No onion burger.
- The original kitchen allocation retains one unit at its current status.
- Withdrawal count is one and value is KWD 3.000.
- Confirmed total is KWD 14.750.
- The next full send contains four outstanding portions.
- Replaying the correction creates no additional allocation or replacement.

Repeat with `affectedSentQuantity: 0`. Only a held portion changes.

Repeat across multiple complete batches. Verify newest-first withdrawal.

Reject impossible affected quantities without changing the bill.

### Removal equivalence

Create equivalent held-only, sent-only and mixed bills.

Use DELETE on one and PUT with absolute `quantity: 0` on the other.

Compare:

- Permission and listed-reason requirements.
- Confirmed quantities and totals.
- Original batch withdrawals.
- Price, value, actor and opening attribution.
- Notice visibility.
- Final-bill termination.
- Reservation-aware table release.
- Idempotent replay.

Require identical business results. Reject negative quantities.

### 7. Ring-time prices, header edits and performers

1. Add a burger at KWD 2.750 with Extra cheese at KWD 0.250.
2. Save and send the accepted KWD 3.000 line.
3. Change the catalogue item and modifier prices.
4. Disable the accepted modifier.
5. Reopen the bill on a second authorized device.
6. Settle through POS.
7. Repeat through Orders completion.

Both settlements use KWD 3.000 and the accepted instructions.

Add a new burger after the catalogue change. Verify current authorized pricing applies to the new addition.

#### Price audit

1. Submit a burger at KWD 3.000.
2. Change its price through an authorized override to KWD 3.250.
3. Inspect the transactional price-change activity.
4. Withdraw the submitted burger.
5. Repeat the accepted price-change and withdrawal requests.

Verify the activity contains the actual actor, line, original price, new price and confirmation time.

The withdrawal value is KWD 3.250.

Replays create no duplicate activity or withdrawal.

Reject an unauthorized price change. Inject an activity-log failure and verify the original price remains intact.

#### Header edits

On an open unpaid bill:

1. Assign a customer.
2. Replace that customer with an exempt customer.
3. Save a tip.
4. Apply an authorized fixed discount.
5. Replace it with an authorized percentage discount.
6. On delivery, edit the optional address, phone, notes and fee.
7. Clear permitted optional fields.
8. Reload the confirmed order.
9. Attempt a stale edit and an unauthorized adjustment.

Verify each successful response contains the new header, recalculated totals and advanced version.

Verify a failure preserves the last confirmed header and totals. The POS must not display rejected amounts as accepted.

#### Exact money

Run both settlement writers against equivalent fixtures.

| Case | Expected result |
|---|---|
| One-fils total mismatch | Reject. No sale or automatic submission. |
| KWD 0.001 discount over three equal KWD 1.000 lines | One stable line receives KWD 0.001. Total allocation equals KWD 0.001. |
| Reordered submitted lines | Stable allocation and identical tax. |
| Mixed inclusive and exclusive taxes | Exact discounted line bases, half-up taxes and exclusive-only addition to payable. |
| Exempt customer | Zero applicable tax. |
| Changed item with equal grand total | Reject the substituted bill. |
| Manipulated client tax or discount | Never store the manipulated value. |
| Unauthorized discount or excessive discount | Reject without changing the accepted bill. |

Inspect stored sale and tax breakdown values directly. Require exact equality in fils.

#### Performers

Add a service item with shares of 6000 and 4000 basis points.

Restore the original performer IDs and shares. Settle and compare the existing sale performer records.

Reject foreign users, duplicate users, unauthorized staff and totals other than 10000 basis points.

Preserve existing unassigned-line behaviour.

### 8. Reopen and race two devices

1. Cashier A opens T7, sends two items and adds a third without sending.
2. Record the order number, server, customer, instructions, prices, adjustments and version.
3. Cashier B selects occupied T7.
4. Compare the restored bill.
5. Let A change the bill while B holds an earlier version.
6. Submit a conflicting correction and stale payment from B.
7. Refresh B and review the current bill.
8. Submit outstanding work concurrently from both devices.
9. Settle from B.
10. Inspect A without reloading.

Expected results:

- Both devices use the same order and line IDs.
- The assigned server remains unchanged.
- No stale request overwrites an accepted change.
- Concurrent sends create one allocation per outstanding quantity.
- Both devices converge on the confirmed state.
- A second payment cannot create another invoice.

Repeat using the scoped A1 user's running-bills picker.

The scoped user cannot browse the company table directory or discover A2 bills.

Start a different cart before selecting an occupied table. Verify an explicit switch preserves unrelated input and unresolved attempts.

Have both company-level users attempt a first addition against the same available table. The losing device retains its input and offers only an authorized existing bill.

Use separate disposable local PostgreSQL connections for actual blocking behaviour. Keep corresponding persisted-state tests in PGlite.

### 9. Hold, Recall and detached sale protection

1. Save a dine-in bill.
2. Verify Hold is hidden.
3. Exercise its handler and keyboard shortcut.
4. Navigate to another bill.
5. Recover the original through Running bills.
6. Repeat after reload for unassigned dine-in, takeaway and delivery.
7. Attempt a restaurant POS sale without `restaurantOrderId`.
8. Repeat with omitted type and an unrelated generic held-sale identity.
9. Complete a valid payment through the original bill.
10. Attempt drawer completion afterwards.

Verify no generic hold detaches the restaurant bill.

A missing association creates no invoice, payment, stock deduction or kitchen submission.

Generic Recall cannot produce a second payable copy.

Drawer recovery uses the original sale.

Preserve supported retail Hold, Recall and returns.

### 10. Unpaid close, cancellation and table reuse

1. Close an unpaid table bill from Orders.
2. Verify its preparation remains active.
3. Reload and reopen the closed unpaid bill through Running bills.
4. Complete it through the merged B9 tender flow.
5. Repeat on a fresh order with several batches and one earlier withdrawal.
6. Cancel with a configured reason.
7. Start a new order on the released table.
8. Retry completion or cancellation of the former bill.

Expected results:

- Unpaid close creates no payment or departure.
- The closed bill remains available for settlement.
- Completion removes earlier dine-in work and releases ownership.
- Cancellation withdraws each remaining submitted quantity once.
- Earlier withdrawals are excluded from subsequent cancellation.
- Outstanding notices survive ticket departure.
- Cancellation creates no sale, tender or cash movement.
- Late recovery cannot change the newer owner.

Repeat the release assertions with current active reservations and without active reservations.

### 11. Settlement with outstanding quantities — Q1

Run through POS and the Orders drawer.

| Order | Before settlement | Required kitchen result |
|---|---|---|
| Dine-in | All items previously submitted | Earlier batches leave with preparation statuses intact. |
| Dine-in | All items held | One automatic paid batch remains until bumped or fully served. |
| Dine-in | Earlier batch plus held additions | Earlier work leaves. Only the automatic batch remains. |
| Takeaway | Earlier batch plus held additions | Both outstanding batches remain marked paid. |
| Delivery | Held work only | One automatic paid batch remains active. |
| Any | Previously served, no held work | No new batch or active preparation. |
| Legacy takeaway or delivery settled after migration | Existing active allocation | Existing work remains paid until bumped or fully served. |
| Legacy dine-in settled after migration | Existing preparation and a held addition | Earlier work leaves. The automatic batch remains paid. |

Check the batch and sale IDs before and after identical settlement replay.

Verify departure does not record service.

Verify a completed legacy order that was already terminal before migration remains excluded without a visibility write.

### 12. Failed automatic send — mandatory rollback test

Use isolated PGlite fixtures with test-only database failures.

Exercise failure after inserting a kitchen header and after inserting at least one allocation. A rejecting trigger in the isolated fixture is suitable.

Do not add a production failure flag.

1. Save a non-empty unpaid order with outstanding quantities.
2. Capture its version, table pointer, existing batches and financial row counts.
3. Attempt settlement.
4. Confirm a visible failure.
5. Read affected records in tenant context.
6. Remove the isolated failure condition.
7. Recover the original confirmed intent.
8. Repeat with a financial writer failure after internal submission.

For each failed attempt, assert zero additional:

- Kitchen headers or allocations.
- Sales or sale items.
- Tender or cash records.
- Customer balance, loyalty or gift-card effects.
- Product or recipe stock deductions.
- GL effects.
- Successful idempotency results.
- Kitchen creation publications.

The original unpaid state, version, outstanding quantities and table ownership remain unchanged.

A closed drawer order stays closed and unpaid.

Complete ten deliberately failed automatic submissions across both writers.

Each subsequent accepted recovery produces exactly one batch and one sale.

This is mandatory in PR 1.

### 13. Financial parity — PR 2 gate

Use the payments lead's merged parity implementation.

Prepare equivalent confirmed bills with tracked product stock, recipe ingredients, a customer, authorized openings and enabled accounting.

Settle one through POS and the other through Orders using equivalent accepted tenders.

Compare:

- Sale totals, accepted quantities and exact line calculations.
- Tender methods and amounts.
- Expected cash and collection opening.
- Tracked product deductions.
- Recipe ingredient deductions.
- Customer balance changes.
- Applicable balanced GL effects.

Normalize generated document IDs.

Require each financial effect exactly once.

Race the two writers on the same closed unpaid bill. Exercise both possible winners.

Recover the losing attempt against the original sale.

Reject PR 2 delivery if the payments-owned parity fix or passing comparison is absent.

Run existing inclusive-tax, loyalty and linked-tip recovery regressions before and after integration. Preserve their existing assertions and record payments-owned findings separately.

The restaurant exact-arithmetic regressions must pass in PR 1 independently of generic retail work.

### 14. Lost responses, serialization and old attempts

1. Allow a send to commit and discard its HTTP response.
2. Recover the exact original intent after reload.
3. Repeat for a multi-batch withdrawal and instruction replacement.
4. Resolve a successful empty send.
5. Resolve a confirmed partial All Ready response.
6. Trigger rapid consecutive additions to the same bill.
7. Open two different bills with pending commands.
8. Attempt payment while a conflicting edit remains unresolved.
9. Load a persisted pre-deployment `sale` attempt without method metadata.
10. Replay a previously confirmed legacy sale and its linked completion.

Expected results:

- Recovered method, endpoint, body and key match the original request.
- Empty send resolves without a top-level sale ID.
- A partial kitchen result resolves its original intent and permits a separate retry.
- Consecutive additions use successive confirmed versions.
- One bill cannot overwrite another bill's attempt.
- Payment cannot overtake an unknown change.
- Existing sale and return records remain readable.
- The legacy request retains its original normalized fingerprint.
- A recorded pre-deployment sale replays without repricing or resubmission.
- An uncommitted old attempt cannot bypass current restaurant requirements.

Test altered requests under the same key, 503 in-progress responses, expired authentication, removed membership and unreadable 2xx responses.

Legacy sale compatibility is mandatory in PR 1. Partial All Ready recovery belongs to PR 3.

### 15. Paid completion recovery

1. Commit a POS sale.
2. Make the subsequent `runPostSaleSteps` completion fail.
3. Inspect the accepted sale, restaurant order and table.
4. Attempt to edit, cancel or collect payment again.
5. Recover the paid bill through Orders. In PR 2, repeat through the picker on another device.
6. Complete against the verified original sale.
7. Reuse the table.
8. Retry the former completion.

Expected results:

- The original sale is visibly accepted.
- The bill is paid and awaiting completion.
- The table remains occupied by that bill until completion.
- Financial edits, cancellation and another payment are unavailable.
- Q1 kitchen departure already reflects payment.
- Recovery creates no new submission or payment.
- Completion releases only the matching table.
- Stock, recipe, drawer and accounting effects remain single.
- A foreign or unrelated sale ID is refused.
- The newer table owner remains untouched.

### 16. Kitchen transitions and partial failure

Prepare a ticket containing pending, preparing, ready, served and cancelled allocations.

1. Advance an individual pending allocation through preparing, ready and served.
2. Attempt pending directly to ready.
3. Attempt to advance served and cancelled work.
4. Display two remaining portions on the second kitchen screen.
5. Withdraw one portion through the restaurant order.
6. Submit an individual transition from the stale screen with the earlier status and remaining quantity of two.
7. Refresh and retry against the confirmed one remaining portion.
8. Run All Ready on a mixed ticket.
9. Inject a recoverable failure on one eligible line.
10. Inspect the partial result and confirmed statuses.
11. Retry remaining eligible work.
12. Run Mark Served.
13. Verify the last served allocation removes the ticket without settling an unpaid bill.
14. Repeat from two kitchen screens and exercise bump.

Expected results:

- Individual preparation follows the established transitions.
- A stale remaining quantity returns 409 with fresh authorized state.
- The conflicting operation changes no additional preparation status.
- All Ready performs both legal steps for a pending allocation.
- Terminal and exhausted allocations remain unchanged.
- A failed or partial operation never displays full success.
- A retry processes only remaining eligible work.
- Progress excludes cancelled and withdrawn quantities.
- An unrecoverable transaction failure leaves no partial committed command.

### 17. Realtime reconciliation

Use connected browser contexts and an established WebSocket.

1. Submit two batches rapidly enough for ordinary refreshes to be coalesced.
2. Deliver a repeated creation identity for one batch.
3. Verify both distinct identities are consumed exactly once.
4. Suppress one live notification while keeping the socket connected.
5. Observe the scheduled 15-second reconciliation.
6. Submit and immediately settle a dine-in batch before the next active-list refresh.
7. Disconnect one authorized browser. Send and withdraw work elsewhere.
8. Reconnect the browser.
9. Remove branch access or the kitchen action permission while the connection remains active.
10. Repeat the authorization checks through SSE fallback.

Expected results:

- One server-side creation publication per committed new batch.
- One observed submission per batch on each authorized consumer, including duplicate delivery.
- A missing live notification is recovered within 20 seconds.
- A promptly departed batch remains identifiable without returning to preparation.
- Active work, notices and selected bills converge on reconnect.
- Permission or branch loss prevents further unauthorized delivery.
- Reconciliation publishes no creation.

#### Pagination and delayed commits

Use a disposable high-volume fixture independent of the dinner counts.

1. Create more than 200 eligible batch changes.
2. Include several updates with the same timestamp.
3. Read pages of 100 ordered by `updated_at`, then `id`.
4. Fail the second page.
5. Restart from the previous completed cursor.
6. Commit a delayed transaction during pagination.
7. Repeat with a transaction held beyond the 30-second overlap.
8. Update a previously submitted ticket through a withdrawal, paid marker and departure.
9. Reconcile again.

Verify the scan begins 30 seconds before the last confirmed cursor.

Verify no cursor advancement after incomplete pagination.

Verify every authorized committed identity is eventually recovered exactly once, including the delayed transaction. Verify changes to old tickets are discoverable through `updated_at`.

Record the separate active-work and notice refreshes.

### 18. Original receipt and reprint

1. Assign a named server to T7.
2. Add two burgers with different modifiers and preparation notes.
3. Include `<`, `>`, `&` and quotation marks in a note.
4. Send, settle and print.
5. Reassign the table, rename the server and change menu data.
6. Reprint the original sale.
7. Repeat for takeaway without optional service details.

Verify the original receipt and kitchen card retain distinct instructions.

Extra cheese is charged once. The accepted burger unit price remains KWD 3.000.

The receipt retains the original table and server after reassignment.

Check escaping, browser preview, `58mm`, `80mm`, `A4`, direction, invoice number, tax, discount, tenders and change.

Missing optional details produce no empty label.

A failed sale-detail read must not print the current cart.

Verify historical sales without snapshots retain their existing financial information.

### 19. Void counting and valuation

Create the following withdrawals using the zero-tax menu.

| Correction | Submitted quantity withdrawn | Count | Value |
|---|---:|---:|---:|
| One tea | 1 | 1 | KWD 0.250 |
| One burger with Extra cheese | 1 | 1 | KWD 3.000 |
| Four teas from two batches on the same line | 4 | 1 | KWD 1.000 |
| Remove two held teas | 0 | 0 | KWD 0.000 |

Verify three logical withdrawals and KWD 4.250.

Add header discount and tax to another burger bill before withdrawing the burger. Its withdrawal still uses the accepted KWD 3.000 price.

Repeat with the authorized KWD 3.250 price change from section 7. Verify the later withdrawal is KWD 3.250.

Cancel an order with three affected submitted lines. Verify three logical counts under one correction ID.

Repeat the correction and acknowledge its notices. Neither operation changes the accepted audit value.

### 20. Shift-close and daily void reporting

Use the two cashier identities with separate personal openings and the authorized waiter without an opening.

Keep this SC-013 fixture independent of other withdrawal examples.

1. Cashier A withdraws one submitted tea worth KWD 0.250.
2. Cashier B withdraws one submitted burger worth KWD 3.000 from a bill originally created by A.
3. The waiter withdraws four submitted teas spanning two batches on one line, worth KWD 1.000.
4. Inspect each opening detail and Shift Close dialog.
5. Inspect the daily summary.
6. Close the two independent openings using actual financial counts.
7. Compare final close, historical detail and daily report against the audit facts.

| Report | Required user results | Total |
|---|---|---:|
| Cashier A's opening | A — 1 withdrawal, KWD 0.250 | KWD 0.250 |
| Cashier B's opening | B — 1 withdrawal, KWD 3.000 | KWD 3.000 |
| Daily summary | A, B and waiter — one logical withdrawal each | KWD 4.250 |

The waiter's opening stamp is null. The waiter's withdrawal appears only in the daily result.

Never assign both cashiers' production withdrawals to the same opening.

Require KWD 0.000 difference against the qualifying audit facts.

Expected cash and existing trade reconciliation remain unchanged by the audit section.

Race a withdrawal with shift close. Verify the opening lock establishes the correct ordering.

Cancel an authorized closing and reclose the opening. Verify no duplicate withdrawal and the applicable historical cutoff.

### 21. Report audience and day boundary

| Actor | Expected access |
|---|---|
| Opening holder with `createSales` | View and close an eligible own opening. |
| Same-branch colleague without `manageSales` | Cannot list colleagues' openings. Existing authorized direct opening detail includes the withdrawal section. Cannot close a colleague's opening. |
| User with `manageSales` only | May list authorized colleague openings. Does not automatically receive close authority. |
| Manager or owner with `createSales` | May close an eligible visible opening under current register and accounting rules. |
| User without `managePOS` | Daily summary remains forbidden. |
| Other branch or tenant | No hidden opening, actor or value. |

Create withdrawal facts immediately before, at and after the current server-local daily boundaries.

Include a midnight crossing, overnight opening, unassigned withdrawal and tenant display zone different from server time.

Compare membership with the existing `dayStart` and `dayEnd`.

The trade report retains its closing-time population.

Verify no multiplication from cancelled or repeated closing records.

### 22. Tenant, branch and permission isolation

Repeat each delivered operation using tenant B or branch A2 against A1 resources.

| Surface | Required checks |
|---|---|
| Creation | Reject foreign tables, customers, openings, staff, items and modifiers. |
| Reservations | A foreign reservation cannot change release status. |
| Tax resolution | Exclude foreign items, templates, template children, defaults and accounts. |
| Modifier pricing | Qualify modifiers, groups and item associations. |
| Opening detail | Qualify header, register, warehouse, balances, user, sales and reconciliation children. |
| Running bills | No hidden count, unassigned bill, table identity or customer disclosure. |
| Header edits | Reject foreign customers and unauthorized adjustments. |
| Line changes | Refuse another bill's line and mismatched children. |
| Price audit | No foreign activity entry or unauthorized price change. |
| Submission | No foreign ticket, allocation, replay or creation publication. |
| Kitchen | Refuse foreign ticket, item, bulk action and bump. |
| Withdrawal | Refuse foreign notice reads and acknowledgement. |
| Settlement | Refuse foreign order, opening, performer and sale links. |
| Receipt | No foreign receipt or accepted service snapshot. |
| Reports | No foreign user, count, opening or value. |
| Realtime | No unauthorized WebSocket, SSE or reconciliation delivery. |
| Replay | Refuse recorded results after membership or applicable authority is revoked. |

Use the restricted PGlite role for database checks.

Include deliberately foreign references in otherwise visible rows to exercise parent and child validation.

Verify sales-only authority cannot withdraw submitted work.

Verify restaurant management alone cannot collect payment.

A valid Q2 withdrawal requires no `voidSales`, new PIN or mandatory personal opening.

## B14 — table map with WebSockets enabled

Use two company-authorized users with established live WebSocket connections.

1. Open both table maps.
2. Claim T7 with the first saved item.
3. Verify the second map shows occupancy and opens the authorized bill.
4. Commit POS payment and interrupt linked completion.
5. Verify T7 still belongs to the paid bill awaiting completion.
6. Finish completion against the original sale.
7. Observe the database status, current-order pointer and both maps.
8. Record elapsed time from confirmed release to visible map update.
9. Repeat for drawer completion, cancellation and final-item removal.
10. Disconnect one device, change ownership elsewhere and reconnect.

Connected maps must update without manual reload.

A table without an active reservation becomes available within 2 seconds of completion or cancellation.

Repeat with an active reservation. The released table returns to `reserved` within the same interval.

The reconnecting device must read confirmed state before allowing a stale action.

Record transport state separately. A blocked WebSocket invalidates this specific B14 verification.

## Migration and lifecycle rehearsal

### Migration from the preceding version

Use the test-only `createMigratedPglite` journal cutoff immediately before the PM-assigned migration.

1. Create the predecessor schema.
2. Seed tenants A and B.
3. Populate valid legacy restaurant and kitchen associations.
4. Apply pending journal statements inside one outer transaction.
5. Verify indexes, foreign keys, RLS and bounded linkage updates.
6. Repeat the eligible linkage predicates.
7. Verify unchanged financial records and historical kitchen facts.

Use separate fixtures for invalid cases.

| Legacy fixture | Expected result |
|---|---|
| One valid kitchen association | Preserve linkage. Verified submitted quantity remains null. |
| Edited restaurant quantity | Use the linked quantity as an operational baseline only. |
| Edited instructions | Preserve available data without inventing original instructions. |
| Later change to a running legacy line | Freeze the pre-change baseline. Submit only genuinely new work. |
| Pending legacy dine-in work on an already completed order | Exclude through the active query without a visibility write. |
| Legacy cancelled order | Exclude from active work. Preserve history. |
| Running legacy takeaway settled after migration | Remain paid and active until bump or completed preparation. |
| Running legacy delivery settled after migration | Apply the same paid retention rule. |
| Running legacy dine-in settled after migration | Depart earlier work. Keep any automatic settlement batch. |
| Empty legacy header | Exclude from active work and new-submission observations. |
| Occupied table with one provable running owner | Establish a missing pointer safely. |
| Ambiguous ownership, duplicate allocation or mismatched ancestry | Abort migration without changing business data. |
| Contradictory sale links | Abort without selecting a surviving financial record. |

After a deliberate failure, verify the predecessor schema and both tenants' data remain intact.

No partial columns, constraints, indexes or ownership changes may survive.

Repeat complete journal replay from an empty database.

### Tenant deletion

Use disposable PGlite fixtures only.

1. Create an occupied table and current order pointer.
2. Create a separate completed order with linked sale and sale items.
3. Include submitted work, performers, price-change activity, attributed withdrawals and both acknowledged and outstanding notices.
4. Create equivalent independent records for the second tenant.
5. Exercise the existing protected privileged `cascadeDeleteTenant` operation for the first tenant.
6. Verify its established subscription, tenant and gateway-payment protection.
7. Verify tenant-owned cycles are cleared before dependent targets are removed.
8. Verify no orphaned station records or foreign-key failures remain.
9. Verify the second tenant's orders, reservations, tables, kitchen history, sales and reports remain unchanged.

Inspect every added privileged statement for explicit tenant predicates.

Do not perform production deletion or historical cleanup.

## Responsive and language matrix

Run the complete dinner flow in every combination.

| Width | Arabic RTL | English LTR | Required table and target behaviour |
|---|---|---|---|
| 390 px | Required | Required | Every column retained. Smaller font than larger screens. Horizontal scrolling inside the table box only. No cards. Targets at least 44 × 44 px. |
| 820 px | Required | Required | No page overflow. Preserve semantic tables and internally contain overflow. Targets at least 44 × 44 px. |
| 1024 px | Required | Required | No page overflow. Check cart and payment controls at 1024 × 768. |
| 1440 px | Required | Required | Complete desktop layout and readable tables. |

Check products and cart, order type, table selection, Running bills, modifier and note changes, affected-quantity selection, cancellation reasons, header edits, send, payment recovery, orders and drawer, kitchen tickets, notices, delivery progression, table maps, shift close, daily summary and receipt.

- No horizontal page scrolling.
- Every target below 1024 px measures at least 44 × 44 px.
- Every phone table retains every column, uses smaller text and scrolls within its own container.
- No HTML table becomes a card list on phones.
- Compare computed phone and desktop table font sizes.
- Long Arabic and English names and notes wrap without hiding quantities or actions.
- Dialogs fit the viewport and restore focus.
- Keyboard controls and accessible names work in both directions.
- Latin digits and Gregorian dates follow tenant display settings.
- Daily membership retains Q9's server-time rule.
- New labels, instructions, failures and confirmations are translated.
- Receipt and reprint preserve accepted service details and direction.

## Acceptance record

Use a scripted dinner of 60 orders on the same local network. Keep the kitchen displays connected before starting each timing sample.

Record order ID, batch ID, actor, service type, confirmed quantities, confirmation timestamp, first visible result, transport condition and recovery outcome.

For SC-001 and SC-003, start timing when the POS receives the confirmed operation. Stop when the kitchen displays the batch or confirmed withdrawal and remaining quantity.

Record lost-notification samples separately while keeping the live connection established.

Count server publication and consumer observation independently.

| Criterion | Minimum run | Required result |
|---|---|---|
| SC-001 | 60 orders, 30 dine-in, 15 takeaway and 15 delivery | Every confirmed submission visible within 2 seconds. Lost-notification cases recover within 20 seconds. Zero held quantities visible. |
| SC-002 | At least 100 successful sends including subsequent batches | Exactly one persisted batch and server creation publication per successful send. Each kitchen screen observes each identity once under duplicate delivery. |
| SC-003 | 30 corrections covering removals, reductions, increases, modifier replacements and note changes | Every affected submitted quantity withdrawn within 2 seconds, or 20 seconds with a deliberately lost notification. Zero removed active work remains. |
| SC-004 | Every settled dinner bill | Cart, order, sale and receipt differ by KWD 0.000. No voided quantities are charged. |
| SC-005 | 20 completed or cancelled multi-batch orders and 20 abandoned selections | Within 2 seconds, cancelled work and earlier dine-in work leave. Paid off-premises work and automatic settlement batches remain until bump or completed preparation. Tables release within 2 seconds of completion or cancellation. No abandoned ticket remains. |
| SC-006 | 20 mixed All Ready actions | Every eligible success is confirmed. Every deliberate failure is reported. |
| SC-007 | 20 cross-device handovers | Restore correct accepted bills and settle once without re-entry. |
| SC-008 | 20 interrupted or repeated sends and 10 repeated settlements | Zero duplicate preparation, billable or financial effects. |
| SC-009 | 20 conflicting actions | Zero silent overwrites. Devices converge after reviewed recovery. |
| SC-010 | Every tested original receipt, reprint and kitchen card | Correct accepted instructions and optional service details. |
| SC-011 | Two tenants and separate branch access | Zero unauthorized reads, changes, calculations, replays or live updates. |
| SC-012 | Eight viewport and language combinations | No page overflow. Full target compliance. Complete smaller-font phone tables with internal scrolling. |
| SC-013 | Two cashiers with independent personal openings and one authorized waiter without an opening | Each opening reproduces its own actor's records. Daily summary includes all three users. KWD 0.000 difference. |
| SC-014 | Ten failed automatic settlement submissions | Zero new sales, tenders, cash movements or kitchen batches. |

For the SC-005 availability sample, use tables without active reservations. Record active-reservation release separately under FR-035a.

Record connected reconciliation timing, pagination evidence, legacy checkout recovery, mandatory restaurant association, ring-time prices and both financial writer comparisons.

## Delivery gates

Run the focused suites after their implementation.

```bash
npx jest --ci --runInBand order-to-kitchen restaurant-order-sale-link qa-shift-restaurant-order
npx jest --ci --runInBand restaurant-bill restaurant-void-summary restaurant-command-intent
npx jest --ci --runInBand sale-idempotency sale-idempotency-rollback checkout-intent split-payment
npx jest --ci --runInBand branch-scope-child-writes branch-scope-round2-regressions branch-scope-strict-404
npx jest --ci --runInBand money-jsonb money-sales qa-shift-close-serialize ShiftCloseModal CartPanel receipt-i18n
npx jest --ci --runInBand branch-delivery company-only-delivery ws-scope delete-tenant-restaurant
```

Run all four mandatory gates on each implementation PR.

```bash
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

Require zero lint errors.

Record migration validation, actual test counts, full-suite results and any isolated rerun required by the constitution.

Include the migration's **Data change** scope, legacy baseline, B9 integration base, financial comparison, original failing regressions, two-tenant isolation, failed-send rollback and responsive evidence in the relevant PR descriptions.

Complete heavy review and findings resolution before merge.

Keep the complete restaurant pilot G3 rehearsal separate from station 5.0 acceptance.
