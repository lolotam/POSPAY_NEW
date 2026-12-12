# Validation guide — Station 5.0

Run after implementation on an isolated checkout. This guide defines expected outcomes. No implementation tests or browser checks have been run for this revision.

Use the [restaurant order](contracts/restaurant-orders.md), [kitchen](contracts/kitchen.md) and [settlement and reporting](contracts/settlement-and-reporting.md) contracts.

## Setup

1. Confirm the integration base contains the payments lead's actual B9 writer. Record the PM-assigned migration number and preceding journal entry.
2. Before PR 2, confirm the payments-owned drawer product-stock and GL parity fix and its comparison test.
3. Install repository dependencies with `npm ci` in the isolated implementation checkout if necessary.
4. Use PGlite for automated persistence tests. Use `createMigratedPglite` and `pgliteAsPool` from `src/lib/db/test-support/replay-migrations.ts`.
5. For the manual rehearsal, prepare a separate disposable PostgreSQL 18 instance on the local machine. Verify the host, port and database name before starting the application. Never target a shared, staging or production database. Do not print connection strings or secrets.
6. Use the repository's normal local two-role configuration. Ensure the restricted `app_user` role and tenant transaction settings exercise RLS. Use the approved local startup migration and fixture process. Do not hand-apply station SQL.
7. Use the existing system defaults, registration, restaurant setup and menu configuration described in the [readiness walkthrough](../../docs/pospay/RESTAURANT_PILOT_READINESS.md).
8. Start the custom development server with `npm run dev` only after verifying the disposable database target. Use the tenant subdomain and local sign-in flow. `npm run dev:next` alone does not provide the custom WebSocket server.
9. Allow local WebSockets. Confirm an established connection in the browser network panel and a live kitchen display.

Use separate browser contexts for two cashiers, the kitchen and unauthorized users.

## Fixture

Create independent tenants A and B. Give tenant A two operational branches, A1 and A2. Give tenant B its own restaurant and branch.

| User | Effective access |
| --- | --- |
| Cashier A | Tenant A, company-level scope, restaurant management and POS settlement. Active register in A1. |
| Cashier B | Tenant A, company-level scope, same service branch and authorized actions, separate identity and device. |
| Scoped cashier | Tenant A, A1 only, authorized restaurant management and applicable payment actions. |
| Cook | Tenant A, A1, `manageRestaurantOrders`. |
| Waiter | Tenant A, A1, restaurant management with no personal open shift for the unassigned withdrawal case. |
| Sales-only user | `createSales` without restaurant management. |
| Colleague | Tenant A, A1, permitted existing opening-detail read, no managerial close authority. |
| Summary manager | Authorized manager with existing `manageSales`, `createSales` and `managePOS` permissions. |
| Other branch user | Tenant A, A2 only. |
| Other tenant user | Tenant B only. |

Use Cashier A and Cashier B for available-table discovery, assignment and the principal dine-in rehearsal. The scoped cashier uses authorized order data for running-bill recovery.

Set KWD and Kuwait display time. Include a fixture where company display time differs from server time for Q9.

Open a shift with a known cash float. Enable cash, card and KNET. Configure the existing product stock, recipe ingredient, customer and GL fixtures. Record starting quantities and balances.

Create eight tables in two areas. Include available T1 and T7, a reserved table, an unavailable table and a table assigned to an existing server.

Use a zero-tax menu for B3. Add separate inclusive, exclusive and exempt tax fixtures.

| Item | Accepted unit price |
| --- | ---: |
| Hummus | KWD 1.250 |
| Karak Tea | KWD 0.250 |
| Beef Burger | KWD 2.750 |
| Extra cheese modifier | KWD 0.250 |
| No onion modifier | KWD 0.000 |
| Grilled Chicken | KWD 3.500 |
| Kunafa | KWD 1.500 |
| Orange Juice | KWD 0.750 |

Link the burger modifiers through the existing modifier group and item association. Configure the existing restaurant cancellation reasons.

Include a restaurant service item with two eligible performers and an assigned server different from the settling cashier.

The principal dinner bill contains Hummus, two Karak Teas and one burger with Extra cheese. Its total is KWD 4.750.

## Automated regression baseline

Write each regression before its corresponding fix. Record the original failing observation and the passing result.

| Finding | Pre-fix failure | Expected result |
| --- | --- | --- |
| B1 | Adding a table item immediately creates kitchen work. Send produces only a toast. | Zero kitchen allocations before send. One submitted batch afterwards. |
| B2 | Pre-table, takeaway and delivery additions can remain outside the persisted restaurant order. | All three service types persist before submission. Later table assignment retains existing lines. |
| B3 | Removing one tea leaves the saved order at KWD 4.750 and the original kitchen quantity unchanged. | Confirmed bill immediately becomes KWD 4.500. One tea is withdrawn. |
| B4 | Abandoned table selection occupies the table. Completion or cancellation leaves stale preparation. | No empty occupancy. Q1 settlement visibility and cancellation notices behave correctly. |
| B5 | Pending-to-ready returns 400 while All Ready reports success. | Server applies both valid transitions and reports partial failures. |
| B6 | Kitchen and receipt omit preparation details and service information. | Both show accepted instructions. Reprints retain original sale details. |
| B7 | An occupied table is disabled and another POS cannot restore its bill. | An authorized device resumes the same order with its accepted quantities, adjustments and instructions. |

Also capture the original detached Hold/Recall path, menu re-pricing at checkout and mixed-line instruction ambiguity before their fixes.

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

Use the current restaurant sale-link fixtures for ledger, opening, stock and tenant setup. Mock authentication and external effects where necessary. Use real migrated tables and route handlers for persistence claims.

Add focused `*.pglite.test.ts` suites for submission, correction, settlement, kitchen actions, migration replay, tenant deletion and void reporting. Each tenant-data change requires coverage with both tenants.

Update old fixtures that intentionally create empty restaurant headers or a single legacy kitchen order. Preserve their original money, scope, stock and replay assertions. Keep legacy migration fixtures separate from current creation tests.

## Dinner service walkthrough

### 1. Abandoned selection and initial order

1. Open the POS and kitchen in separate contexts.
2. Select T7 and leave without adding an item.
3. Verify T7 remains available and no restaurant order exists.
4. Repeat with a reserved table. Preserve its reservation.
5. Select T7 again. Add Hummus, two Karak Teas and a Beef Burger with Extra cheese.
6. Add the note `Cut in half`.
7. Inspect the POS and Orders drawer.

Expected results:

- One persisted bill with four accepted units.
- Total KWD 4.750.
- Four unsent units and zero sent units.
- T7 points to the current order and is occupied.
- No active kitchen ticket or creation notification.
- Hold is hidden while the bill is attached.
- A failed save is visible and does not add a confirmed line.

### 2. First and second submissions

1. Press Send to kitchen.
2. Record the order ID, batch ID, batch number and version.
3. Inspect the kitchen and both POS devices.
4. Press Send again without entering another item.
5. Add Kunafa and Orange Juice.
6. Verify the first batch remains unchanged.
7. Send the additional items.

Expected results:

- Batch 1 contains the original four units.
- The burger retains Extra cheese and `Cut in half`.
- The empty send returns a null batch and zero quantity. Its intent is resolved.
- No empty ticket, creation event or false-success message appears.
- Batch 2 contains only Kunafa and Orange Juice.
- The original order number is unchanged.
- Each submission is visible within 2 seconds under normal online conditions.

Repeat with a third batch after the kitchen has marked an earlier item ready.

### 3. Pre-table dine-in and recovery

1. Start an unassigned dine-in bill.
2. Add Kunafa and Orange Juice.
3. Attempt Send, Close for settlement and Pay before choosing a table.
4. Reload the POS.
5. Open Running bills and select the unassigned bill.
6. Open the same bill on the second company-authorized device.
7. Assign available T1 and send.

Expected results:

- The original saved order totals KWD 2.250.
- All three premature actions explain the missing table.
- The order remains open and editable.
- No sale, tender or kitchen ticket is created by the refused actions.
- Both devices restore the same order and line IDs.
- Assignment retains the original quantities, prices and instructions.
- The successful batch contains both items once.

Repeat by changing the unassigned bill to takeaway before sending. Verify the same saved order survives.

Switch an assigned unsent bill to delivery. Verify conditional release of its previous table.

After the first submission, changes to order type or table are refused without losing the confirmed bill.

### 4. Takeaway and paid delivery

1. Select Takeaway and add Grilled Chicken.
2. Verify a persisted takeaway bill worth KWD 3.500 without a table.
3. Reload and reopen it through Running bills.
4. Send and pay at the counter.
5. Leave its preparation pending.
6. Repeat with delivery without address, phone or fee.
7. Repeat with optional delivery details and a nonzero stored fee.

Expected results:

- Both types persist and reopen without a table.
- The kitchen identifies the correct type.
- Payment leaves outstanding work visible and marked paid.
- Missing service details produce no invented label.
- The stored delivery fee retains its pre-station arithmetic treatment.
- Bump removes the ticket without changing preparation history.

On the paid delivery order:

1. Dispatch with a driver name, phone and estimated delivery time.
2. Advance to `in_transit`.
3. Advance to `delivered`.
4. Repeat on another delivery through `failed`.
5. Attempt a combined dispatch and fee edit, a table change, a cancellation and a quantity edit after payment.

Verify successful operational progression and unchanged sale, tender, kitchen and order financial values. Reject each prohibited mixed or financial mutation.

### 5. Correct a sent bill — B3

Use a fresh KWD 4.750 T7 dinner bill.

1. Submit the four units.
2. Remove one Karak Tea. Select Wrong order.
3. Inspect the accepted cart, saved order, kitchen allocation and outstanding notice before payment.
4. Acknowledge the notice on a second kitchen screen.
5. Collect cash KWD 2.000 and card KWD 2.500.
6. Complete and print the sale.
7. Retry restaurant completion against that sale.

Expected results:

- The confirmed amount changes immediately from KWD 4.750 to KWD 4.500.
- One tea remains billable.
- One tea is withdrawn from its original kitchen work.
- The void count is one and its value is KWD 0.250.
- The notice identifies the original batch, item and reason-bearing audit record.
- Acknowledgement changes neither the order amount nor report totals.
- One sale totals KWD 4.500 and has the two accepted tenders.
- Cart, order, sale and receipt differ by KWD 0.000.
- A repeated completion creates no additional stock, cash or GL effect.

The wrong pre-fix restaurant amount is the 5.0 money regression. B9's inflated cash regression belongs to payments.

### 6. Mixed quantities and targeted preparation corrections

Run each case on an unpaid order.

| Action | Expected result |
| --- | --- |
| Add three held teas and reduce to one | One held unit. No withdrawal. |
| Send two teas and increase to five | Two submitted, three held. |
| Reduce five to three before another send | Two submitted, one held. No withdrawal. |
| Send two, send three more, add one, reduce six to one | Consume one held unit. Withdraw three from the latest batch and one from the earlier batch. Count one affected line. |
| Change Extra cheese to No onion on a submitted burger | Retract the original instructions. Keep the replacement unsent at its newly accepted price. |
| Change a note on one submitted portion | Preserve original instructions and price. The corrected portion waits for submission. |
| Withdraw part of a preparing or ready line | The remaining quantity retains its confirmed status. |
| Withdraw a served unit before payment | Preserve served history and remove its contribution to the bill. |
| Remove the last held quantity | End the empty bill and release its table. No sale or ticket. |
| Remove the last submitted quantity | End the bill and release the table. Keep the notice until acknowledged. |
| Send after a correction | Submit only new and corrected outstanding units. |

For the targeted mixed-line regression:

1. Start with five Extra cheese burgers at KWD 3.000.
2. Submit two portions and leave three held.
3. Replace one submitted portion with No onion using `affectedQuantity: 1` and `affectedSentQuantity: 1`.
4. Select a valid withdrawal reason.
5. Read the original and replacement lines.

Expected results:

- Original line keeps its ID and four units, one submitted and three held.
- New line has a different ID and one held No onion burger.
- Previous allocation retains one unit at its current status.
- Withdrawal count is one and value is KWD 3.000.
- Confirmed total is KWD 14.750.
- The subsequent send contains only the four unsent portions.
- An identical correction retry creates no additional allocation or replacement.

Repeat with `affectedSentQuantity: 0`. Only a held portion changes. No withdrawal is generated.

Repeat against several batches. Check newest-first selection and reject impossible affected quantities before any data change.

### 7. Ring-time prices and performer shares

1. Add a burger at KWD 2.750 with Extra cheese at KWD 0.250.
2. Save and send the accepted KWD 3.000 line.
3. Change the catalogue item price and modifier price.
4. Disable the original modifier after acceptance.
5. Reopen the bill on a second authorized device.
6. Settle through POS.
7. Repeat with completion from Orders.

Both payments must use KWD 3.000. The accepted instructions remain intact. No current-menu re-pricing occurs on handover, send or settlement.

Add another burger after the catalogue change. Verify the new addition uses the currently permitted selection and price.

Check an authorized manual price change, a rejected unauthorized override and a note-only correction. A note-only correction preserves the accepted price.

Add a restaurant service line with performer shares of 6000 and 4000 basis points. Reopen the bill and verify the original performer IDs and shares. Settle and compare existing sale performer records.

Reject foreign users, duplicate users, unauthorized staff and totals other than 10000 basis points. Preserve the existing unassigned-line behaviour.

### 8. Reopen and race two devices

1. Cashier A opens T7, submits two items and adds a third without sending.
2. Record its order number, server, customer, prices, instructions, adjustments and version.
3. Cashier B selects occupied T7.
4. Compare the restored bill.
5. Let A change the bill while B holds the previous version.
6. Submit a conflicting correction and a stale payment from B.
7. Refresh B and review the latest bill.
8. Submit the outstanding quantity from both devices at approximately the same time.
9. Settle from B.
10. Inspect A without reloading.

Expected results:

- Both devices use the same order and line IDs.
- The assigned server is unchanged.
- A stale edit never overwrites an accepted change.
- Concurrent submission creates one allocation per outstanding quantity.
- Both devices converge on the confirmed paid or completed state.
- A second collection cannot create another invoice.

Repeat through the scoped A1 user's running-bills picker. That user must not gain access to the company table directory. The user must not see A2 bills.

Start a different cart before selecting an occupied table. Verify an explicit switch preserves the unrelated cart and pending attempt.

Have both company-level users attempt the first addition against the same available table. Only one bill may occupy it. The losing device retains its entered item and offers only an authorized existing bill.

Use separate connections to the disposable local PostgreSQL instance for blocking and serialization behaviour that a single PGlite session cannot reproduce. Retain corresponding persisted-state tests in PGlite.

### 9. Hold, Recall and detached sale protection

1. Open and save a dine-in bill.
2. Check Hold is hidden.
3. Exercise the existing Hold handler and shortcut without relying on button visibility.
4. Navigate to another bill.
5. Recover the original bill through Running bills.
6. Repeat after a reload with an unassigned dine-in, takeaway and delivery bill.
7. Attempt an applicable restaurant POS sale without `restaurantOrderId`.
8. Repeat with a missing order type and with an unrelated generic held-sale reference.
9. Complete a valid payment through the original bill.
10. Attempt drawer completion afterwards.

Expected results:

- No generic hold detaches the saved restaurant bill.
- All service types remain discoverable through authorized order data.
- A missing association cannot create a sale, tender, inventory deduction or kitchen submission.
- Generic Recall cannot produce a second payable copy.
- Drawer recovery uses the original sale.
- Retail Hold, Recall and supported returns retain their existing behaviour.

### 10. Unpaid close, cancellation and table reuse

1. Close an unpaid table bill from Orders.
2. Verify its preparation remains active.
3. Reload and reopen the closed unpaid bill through Running bills.
4. Complete it through the merged B9 tender flow.
5. Repeat on a fresh order with several batches and one earlier withdrawal.
6. Cancel with Customer left.
7. Start a new order on the released table.
8. Retry completion or cancellation of the old order.

Expected results:

- Unpaid close creates no payment or departure.
- The closed bill remains available for settlement.
- Completion removes earlier dine-in batches and releases the table.
- Cancellation withdraws each remaining submitted quantity exactly once.
- Earlier withdrawals are excluded from the later cancellation.
- Unacknowledged notices survive the original ticket's departure.
- Cancellation creates no sale, tender or cash movement.
- Late recovery cannot change the current table owner.

### 11. Settlement with outstanding quantities — Q1

Run the applicable cases through both POS and the Orders drawer.

| Order | Before settlement | Required kitchen result |
| --- | --- | --- |
| Dine-in | All items previously submitted | Earlier batches leave with original preparation statuses intact. |
| Dine-in | All items held | One new paid batch remains until bumped. |
| Dine-in | Earlier batch and held additions | Earlier batch leaves. Only the automatic batch remains. |
| Takeaway | Earlier batch and held additions | Both active batches remain paid until bumped or fully served. |
| Delivery | Held items only | One paid batch remains until bumped or fully served. |
| Any | Previously served and no held work | No new submission or active preparation. |

Check batch and sale identities before and after the same payment retry. Check that departure alone never records served work.

This is required in PR 1.

### 12. Failed automatic send — mandatory rollback test

Use isolated PGlite fixtures with a test-only database failure at the kitchen insert. Exercise failure after header insertion and after at least one submitted line. A rejecting trigger in the isolated fixture is suitable. Do not add a production failure flag.

1. Save a non-empty order with unsent quantities.
2. Capture the confirmed version, table pointer, original batches and relevant financial row counts.
3. Attempt settlement.
4. Verify the visible failure.
5. Read affected records through tenant context.
6. Remove the isolated failure condition.
7. Retry the original confirmed intent.
8. Repeat with a financial writer failure after automatic submission has succeeded internally.

For every failed settlement, assert zero additional:

- Kitchen headers and allocations.
- Sales and sale items.
- Tender and cash records.
- Customer balance, loyalty or gift-card effects.
- Product and ingredient stock deductions.
- Ledger effects.
- Successful idempotency records and creation broadcasts.

The original unpaid state, confirmed bill version, outstanding quantities and table ownership remain unchanged. An already closed drawer order stays closed and unpaid.

Complete ten deliberately failed automatic-send attempts across both writers. Each valid recovery produces exactly one batch and one sale.

This test is mandatory in PR 1.

### 13. Financial parity — PR 2 gate

Use the payments lead's merged parity implementation. Create equivalent confirmed bills with tracked product stock, recipe ingredients, a customer, authorized openings and enabled accounting.

Settle one through POS and the other through Orders using equivalent accepted tender inputs.

Compare:

- Sale totals and accepted lines.
- Tender methods and amounts.
- Expected cash and collection opening.
- Product-stock deductions.
- Recipe inventory deductions.
- Applicable customer balance changes.
- Applicable balanced GL effects.

Normalize generated document IDs before comparing equivalent effects. Verify each effect occurs once.

Run the concurrent settlement race on a shared closed unpaid bill. Exercise POS winning and drawer completion winning. Recover the losing attempt against the original sale.

Reject PR 2 delivery if the payments-owned parity fix or comparison evidence is absent.

Exercise existing tip, inclusive-tax, loyalty, header discount and sale-schema regression coverage before and after integration. Record existing payments-owned failures separately. Station 5.0 must introduce no new discrepancy or weaken an assertion.

### 14. Lost responses, serialization and old attempts

1. Allow a send to commit and drop its HTTP response.
2. Recover the original intent after reload.
3. Repeat for a multi-batch withdrawal and an instruction replacement.
4. Resolve a successful empty send.
5. Resolve a confirmed partial All Ready response.
6. Trigger rapid consecutive additions to the same bill.
7. Open two different bills with pending commands.
8. Attempt payment while a conflicting edit remains unresolved.
9. Load a persisted pre-deployment `sale` attempt without method metadata.
10. Replay a previously confirmed legacy sale response and its linked completion.

Expected results:

- The recovered method, endpoint, body and idempotency key match the original request.
- An empty send resolves without a top-level sale ID.
- A partial kitchen result resolves the original command and permits a separate retry.
- Consecutive additions use successive confirmed versions.
- One bill never overwrites another bill's pending attempt.
- Payment cannot overtake an unknown change on the same bill.
- Existing sale and return records remain readable.
- A recorded pre-deployment sale replays without being re-priced or resubmitted.
- An uncommitted old attempt cannot bypass current restaurant association requirements.

Test an altered request using the same key, a 503 in-progress result, expired authentication and unreadable 2xx responses.

### 15. Paid completion recovery

1. Commit a POS sale and make the subsequent `runPostSaleSteps` completion fail.
2. Reload the POS and Orders drawer.
3. Attempt to edit, cancel or pay the order again.
4. Complete the order against the verified original sale.
5. Retry after the table has been reused.

Expected results:

- The original sale is visibly accepted.
- The restaurant bill is financially immutable.
- No further kitchen submission is made.
- Completion reuses the accepted sale and its snapshots.
- Stock, recipe, drawer and accounting effects remain single.
- A foreign or unrelated sale ID is refused.
- The newer table owner remains untouched.

### 16. Kitchen transitions and partial failure

Prepare a ticket with pending, preparing, ready, served and cancelled allocations.

1. Advance an individual pending line through preparing, ready and served.
2. Attempt pending directly to ready.
3. Attempt to advance served and cancelled lines.
4. Run All Ready on a mixed ticket.
5. Inject a recoverable failure on one eligible line.
6. Inspect the partial result and reload the confirmed statuses.
7. Retry remaining eligible work.
8. Run Mark Served.
9. Confirm the final served ticket leaves the display without settling its restaurant bill.
10. Repeat from two kitchen screens and exercise bump.

Expected results:

- Individual preparation uses the existing transitions.
- All Ready advances every eligible successful line.
- Terminal states remain unchanged.
- Partial failure never displays full success.
- Only remaining eligible work is retried.
- Progress excludes cancelled and withdrawn quantities.
- The second screen reflects accepted changes within 2 seconds under normal conditions.

### 17. Realtime reconciliation

Use connected browser contexts with a live WebSocket.

1. Submit two batches rapidly enough for ordinary list refreshes to be coalesced.
2. Deliver a repeated creation identity for one batch.
3. Verify both distinct identities are processed exactly once.
4. Suppress one broadcast in the local test harness while keeping the socket connected.
5. Wait for the 15-second reconciliation.
6. Submit and immediately settle a dine-in batch before the next active-list refresh.
7. Disconnect one authorized browser, send and withdraw work elsewhere, then reconnect.
8. Remove access to a branch and reauthenticate the affected connection.

Expected results:

- Rapid submissions remain distinct despite debounce.
- A repeated transport message creates no duplicate kitchen notification.
- A missed broadcast is recovered by the bounded persisted read without another submission request.
- A rapidly departed batch remains identifiable and does not reappear as active work.
- Active tickets, outstanding notices and current bills converge after reconnect.
- A lost permission removes disallowed cached data and prevents further unauthorized delivery.
- The reconciliation read generates no kitchen creation event.

Test the same authorization behaviour through SSE fallback.

### 18. Original receipt and reprint

1. Assign a named server to T7.
2. Add two burgers with different modifiers and preparation notes.
3. Include a note containing `<`, `>`, `&` and quotation marks.
4. Send, settle and print.
5. Reassign the table and change the menu display name and price.
6. Reprint the original sale.
7. Repeat without a table or server on a takeaway bill.

Verify the original receipt and kitchen card display the correct separate instructions.

Extra cheese is charged once. The accepted burger unit price remains KWD 3.000. Table and server snapshots retain the original service information after reassignment.

Check escaping, browser print preview, supported paper sizes, direction, invoice number, tax, discount, tenders and change. Missing optional data produces no empty label.

### 19. Void counting and valuation

Create these accepted withdrawals using the zero-tax menu.

| Correction | Submitted quantity withdrawn | Count | Value |
| --- | ---: | ---: | ---: |
| One tea | 1 | 1 | KWD 0.250 |
| One burger with Extra cheese | 1 | 1 | KWD 3.000 |
| Four teas from two batches on one original line | 4 | 1 | KWD 1.000 |
| Remove two held teas | 0 | 0 | KWD 0.000 |

Verify three logical withdrawals and KWD 4.250 across these examples.

Add a discount and tax to another burger bill before withdrawing its submitted burger. The withdrawal still uses KWD 3.000 before header discount and tax.

Cancel an order with three affected submitted lines. Verify three counts under one correction ID. Exclude earlier withdrawals from the remaining quantities.

Repeat a correction and acknowledge its notices. Neither action changes the audit value.

### 20. Shift-close and daily void reporting

Use two authorized actors with independent opening fixtures and an additional waiter without an opening.

1. Have Cashier A withdraw one submitted tea.
2. Have Cashier B correct an order originally created by A.
3. Have the waiter withdraw a submitted item without an open shift.
4. Inspect each applicable opening detail and Shift Close dialog.
5. Inspect the grouped daily summary.
6. Close the relevant openings with actual amounts matching the payment records.
7. Compare the final close response, historical detail and daily report to the audit facts.

Expected results:

- Each withdrawal records the actual actor.
- B's withdrawal belongs to B's applicable opening.
- The waiter's withdrawal has a null opening and appears in the daily report only.
- Each opening includes precisely its attributed audit records.
- A shift fixture with two distinct audited actors attributed to the same opening verifies grouping by actor independently of ownership.
- No submitted-item withdrawal requires a new opening merely to be permitted.
- Every displayed group and total matches its audited value with KWD 0.000 difference.
- Expected cash and trade reconciliation are unchanged by the audit section.

Race withdrawal with close. Verify ordering under the opening lock. A completed close cannot receive a subsequent withdrawal.

Cancel an authorized closing and reclose the opening. Verify retained audit records are grouped once and the applicable historical cutoff is respected.

### 21. Report audience and day boundary

Check the existing access rules directly.

| Actor | Expected access |
| --- | --- |
| Opening holder with `createSales` | View own available detail and close an eligible own opening. |
| Same-branch colleague without `manageSales` | Opening list excludes colleagues. Existing authorized direct opening-detail access includes the same withdrawal section as cash figures. Cannot close another person's opening. |
| User with `manageSales` only for colleague discovery | May list authorized colleague openings. Does not automatically receive close authority. |
| Manager or owner with `createSales` | May close an authorized visible opening under current register and accounting constraints. |
| User without `managePOS` | Daily summary remains forbidden. |
| Other branch or tenant user | No hidden opening, actor or withdrawal totals. |

Create withdrawal facts immediately before, at and after the existing daily server-time boundaries. Include an overnight shift, an unassigned withdrawal and a tenant with a different display time zone.

Compare the daily audit interval to the existing `dayStart` and `dayEnd` construction. A void belongs to its server-time audit day. The existing trade report retains its original closing-time calculation.

Verify no duplication from cancelled or repeated closing entries. Do not introduce a separate tenant-time interval in 5.0.

### 22. Tenant, branch and permission isolation

Repeat each operation using tenant B or branch A2 against tenant A1 references.

| Surface | Required checks |
| --- | --- |
| Creation | Reject foreign table, customer, opening, staff, item and modifier references. |
| Tax resolution | Reject or safely exclude foreign item templates, default templates, transaction templates, template items and account references. |
| Modifier pricing | Verify all modifier, group and item-association joins are tenant-qualified. |
| Opening detail | Verify the opening and its register, warehouse, balances, user, sales and reconciliation children cannot cross tenants. |
| Running bills | No hidden order count, unassigned bill, table identity or customer disclosure. |
| Line changes | Refuse another order's line, including mismatched children inside one tenant. |
| Submission | No foreign ticket, allocation, replay result or creation notification. |
| Kitchen | Refuse foreign ticket, item, bulk command and bump. |
| Withdrawal | Refuse foreign notice reads and acknowledgement. |
| Settlement | Refuse foreign order, opening, performer or sale link. |
| Receipt | No foreign receipt or service snapshot. |
| Reports | No foreign user, count, value or aggregate. |
| Realtime | No unauthorized WebSocket, SSE or reconciliation result. |
| Replay | Refuse a recorded action after its membership or applicable access is revoked. |

Run the database checks through the restricted PGlite role. Include deliberately foreign references in otherwise visible rows to prove parent and child validation.

Verify the sales-only user cannot withdraw submitted work. Verify the restaurant-management user gains no ungranted financial permission. A valid Q2 withdrawal requires neither `voidSales` nor a new PIN.

## B14 — table map with WebSockets enabled

Use two signed-in company-authorized users and an established live WebSocket connection.

1. Open the table map on both devices.
2. Claim T7 with the first saved item.
3. Verify the second map shows T7 occupied and opens the authorized bill.
4. Pay from the first device.
5. Observe the database status, current-order pointer and both maps.
6. Record elapsed time from committed release to the visible map update.
7. Repeat for drawer completion, cancellation and removal of the final item.
8. Disconnect one device, change the bill on the other and reconnect.

The connected maps must refresh without manual reload. A released table becomes available within 2 seconds under normal connected conditions.

The reconnecting device must read confirmed state before allowing a stale action.

Record the connection state separately from the application result. A blocked socket invalidates this particular realtime check.

## Migration and lifecycle rehearsal

### Migration from the preceding version

Extend `createMigratedPglite` with a test-only cutoff at the journal entry immediately before the PM-assigned migration. Preserve the default full replay for existing tests.

1. Create the predecessor schema.
2. Seed tenant A and tenant B.
3. Populate consistent legacy restaurant and kitchen associations.
4. Apply the pending migration statements inside one outer database transaction.
5. Verify indexes, foreign keys, tenant policies and the bounded linkage changes.
6. Run the repeat-safe backfill predicates again.
7. Confirm unchanged financial records, audit counts and legacy associations.

Use a separate fresh fixture for each invalid case.

| Legacy fixture | Expected result |
| --- | --- |
| One valid linked kitchen allocation | Preserve its linkage and null verified submitted quantity. |
| Restaurant quantity edited after the historic submission | Treat the linked current quantity as an operational baseline only. Do not claim the original submitted quantity. |
| Instructions edited after historic submission | Preserve available stored information without inventing missing historical instructions. |
| Later change to an active legacy line | Freeze the pre-change baseline when required. Only the new outstanding quantity becomes a verified submission. |
| Pending legacy dine-in ticket on a completed paid order | Exclude through the active query. No visibility data write. |
| Legacy cancelled bill | Exclude from active preparation. Preserve existing history. |
| Empty legacy kitchen header | Exclude from active preparation and submission reconciliation. |
| Valid occupied table with a missing pointer and one matching running bill | Establish the single provable ownership link. |
| Ambiguous table ownership, duplicate allocation or inconsistent ancestry | Abort the migration safely without modifying existing business data. |
| Contradictory order-to-sale links | Refuse the ambiguous migration fixture without selecting a surviving financial record. |

After a deliberately failed migration, verify that the predecessor schema and both tenants' fixture data are intact. No partial new columns, constraints, indexes or linkage updates may remain.

Repeat the full journal from an empty database.

### Tenant deletion

Use a disposable PGlite fixture only.

1. Create an occupied table with its current order pointer.
2. Create a separate completed restaurant order with a linked sale and sale items.
3. Include submitted work, performers, attributed withdrawals and both outstanding and acknowledged notices.
4. Create equivalent independent data for the second tenant.
5. Exercise the existing protected `cascadeDeleteTenant` path for the first fixture tenant.
6. Verify tenant-owned cyclic references are cleared before their targets are removed.
7. Verify no foreign-key failure or orphaned station records remain.
8. Verify the second tenant's orders, tables, kitchen history, sale and reports are unchanged.

Do not perform production deletion or historical cleanup.

## Responsive and language matrix

Run the dinner flow in every combination.

| Width | Arabic RTL | English LTR |
| --- | --- | --- |
| 390 px | Required | Required |
| 820 px | Required | Required |
| 1024 px | Required | Required |
| 1440 px | Required | Required |

Check products and cart, order type, table selection, Running bills, modifier and note editing, affected-quantity selection, cancellation reasons, send, payment recovery, Orders list and drawer, kitchen tickets, withdrawals, delivery progression, shift close, daily summary and receipt.

- No horizontal page overflow.
- Every touch target below 1024 px measures at least 44 × 44 px.
- The cart remains operable at 1024 × 768. Verify the UI lead's B10 integration.
- Phone tables retain all columns with internal horizontal scrolling.
- Long Arabic and English names, modifiers and notes wrap without hiding quantities or actions.
- Dialogs fit the viewport and restore focus.
- Keyboard controls and accessible names work in both directions.
- Latin digits and Gregorian dates use the tenant's display settings.
- Daily membership retains the Q9 server-time rule.
- New labels, errors and confirmations are translated.
- Receipt and reprint retain accepted service information and direction.

## Acceptance record

Capture the actual counts, timing evidence, failure outcomes and repeated object identities.

| Criterion | Minimum run | Required result |
| --- | --- | --- |
| SC-001 | 60 orders, 30 dine-in, 15 takeaway, 15 delivery | Every confirmed submission visible within 2 seconds under normal connected conditions. Zero held quantities visible. |
| SC-002 | 100 successful sends including later batches | One batch and one observable creation identity per accepted submission. |
| SC-003 | 30 corrections | Every affected submitted quantity withdrawn within 2 seconds. |
| SC-004 | Every settled rehearsal order | Cart, order, sale and receipt differ by KWD 0.000. |
| SC-005 | 20 completed or cancelled orders and 20 abandoned selections | All work required to leave under Q1 disappears within 2 seconds. Retained paid work leaves on bump. No abandoned ticket. |
| SC-006 | 20 mixed All Ready actions | All eligible successes confirmed. Every induced failure reported. |
| SC-007 | 20 cross-device handovers | Correct restored bill and one settlement per bill. |
| SC-008 | 20 interrupted or repeated sends and 10 repeated settlements | Zero duplicate preparation, billable or financial effects. |
| SC-009 | 20 conflicting actions | Zero silent overwrites. Devices converge after verified resolution. |
| SC-010 | Original and reprinted receipts and kitchen cards | Correct accepted instructions, prices and service details. |
| SC-011 | Two tenants and separate branches | Zero unauthorized reads, writes, calculation inputs, replays or live updates. |
| SC-012 | Eight viewport and language combinations | Zero page overflow and full target-size compliance. |
| SC-013 | Two-actor withdrawal reporting fixtures | Both summaries reproduce the qualifying audit rows by actor with KWD 0.000 difference. |
| SC-014 | 10 failed automatic settlement submissions | Zero new sales, tenders, cash movements or kitchen batches. |

Additionally record the connected 15-second reconciliation, pre-deployment retry recovery, mandatory restaurant association, ring-time price test and both payment-writer parity results.

## Delivery gates

Run the proposed focused suites after they exist.

```bash
npx jest --ci --runInBand order-to-kitchen restaurant-order-sale-link qa-shift-restaurant-order
npx jest --ci --runInBand sale-idempotency sale-idempotency-rollback checkout-intent split-payment
npx jest --ci --runInBand branch-scope-child-writes branch-scope-round2-regressions branch-scope-strict-404
npx jest --ci --runInBand money-jsonb money-sales qa-shift-close-serialize ShiftCloseModal CartPanel receipt-i18n
```

Run all four mandatory gates on each implementation PR.

```bash
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

Record zero lint errors, migration validation, actual test counts and any isolated rerun required by the constitution. Preserve the full-suite result.

Include the migration's **Data change** scope, legacy baseline, B9 integration base, financial parity evidence, red-to-green regressions, two-tenant isolation, failed-send rollback and responsive matrix in the relevant PR descriptions.

Complete heavy review and findings resolution before merge. Keep the full restaurant pilot G3 rehearsal separate from station 5.0 acceptance.
