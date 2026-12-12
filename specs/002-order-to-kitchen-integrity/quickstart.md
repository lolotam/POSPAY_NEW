# Validation guide — Station 5.0

Run after implementation on an isolated checkout. This guide defines expected results. No implementation tests or browser checks have been run for the plan draft.

Use [restaurant-orders.md](contracts/restaurant-orders.md), [kitchen.md](contracts/kitchen.md) and [settlement-and-reporting.md](contracts/settlement-and-reporting.md) for request and response expectations.

## Setup

1. Confirm the integration head includes the payments lead's B9 work. Confirm the PM-assigned migration and its journal entry. Resolve the open product decisions in [plan.md](plan.md#open-questions).
2. Install the repository dependencies with `npm ci` in the isolated implementation checkout if absent.
3. Use PGlite for automated persistence tests. Use `createMigratedPglite` and `pgliteAsPool` from `src/lib/db/test-support/replay-migrations.ts`. Run actual Drizzle queries, tenant transactions, migrations and route handlers.
4. For manual browser service, use a separate disposable PostgreSQL 18 instance on the local machine. Verify the database host, port and database name before starting the application. Never target a shared, staging or production database. Do not print connection strings or secrets.
5. Prepare the local instance with the repository's normal two-role setup. The restricted application role is `app_user`. The tenant transaction must set the tenant and restricted role so that RLS is exercised. Use the approved local fixture and startup migration process. Do not hand-apply station SQL.
6. Use the existing system defaults, registration and restaurant setup flow. The readiness walkthrough is the baseline for the local fixture.
7. Start the custom development server with `npm run dev` only after verifying the disposable target. Use the tenant subdomain and the application's normal local sign-in flow. `npm run dev:next` alone does not supply the custom WebSocket server.
8. Allow local WebSockets in the test browser. Confirm the connection is established in the network panel and the kitchen shows its live state. Do not treat an HTTP-only browser run as B14 or realtime evidence.

Use isolated browser contexts for cashier A, cashier B and kitchen. Keep a fourth context for access-denial cases.

## Fixture

Create two independent tenants, A and B. Give tenant A two operational branches, A1 and A2. Give tenant B a separate restaurant and branch.

Use the following roles and effective permissions.

| User | Access |
| --- | --- |
| Cashier A | Tenant A, branch A1, authorized restaurant management and POS settlement |
| Cashier B | Same branch and authorized actions, separate identity and device |
| Cook | Tenant A, branch A1, kitchen access through `manageRestaurantOrders` |
| Sales-only user | `createSales` without restaurant management permission |
| Scoped user | Tenant A, branch A2 only |
| Other tenant user | Tenant B only |
| Summary manager | Authorized shift and daily summary access |

Use a company-wide authorized restaurant user for the existing company-only table directory. Include a branch-scoped authorized user for the scoped running-bill projection.

Set KWD as currency and Kuwait time for the main rehearsal. Use a second supported tenant time zone for day-boundary checks.

Open a shift with a known cash float and enable cash, card and KNET. Configure the existing accounting and inventory fixtures. Include a recipe ingredient with a known starting quantity so repeated completion can be audited.

Create eight tables in two areas. Include available T1 and T7, a reserved table, an unavailable table and a table with an assigned server.

Use a zero-tax menu for the principal B3 calculation. Add separate inclusive, exclusive and customer-exempt cases.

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

Link the burger modifiers through the existing modifier group and item association. Include the existing restaurant cancellation reasons. Use a valid assigned server different from the settling cashier.

The first dinner bill consists of Hummus, two teas and one burger with Extra cheese. Its total is KWD 4.750.

## Automated regression baseline

Write each regression before changing the corresponding implementation. Record the old failure and the fixed result in the PR.

| Finding | Red assertion on the old implementation | Passing assertion |
| --- | --- | --- |
| B1 | Selecting a table and adding items creates kitchen work before sending. The send button makes no submission. | Zero kitchen lines before send. Exactly one batch after explicit send. |
| B2 | Items entered before selecting a table and takeaway items have no corresponding saved restaurant lines. | All three order types persist before sending. Attaching a table retains all earlier items. |
| B3 | Removing a tea leaves `restaurant_orders.total` at 4.750, the saved line unchanged and both teas in preparation. | The confirmed order immediately totals 4.500. One tea is retracted. Sale and receipt contain only the accepted quantities. |
| B4 | Empty selection occupies a table. Completion or cancellation leaves active kitchen work. | No abandoned occupancy. Q1 settlement visibility and immediate cancellation notices are correct. |
| B5 | Pending-to-ready receives 400 while the page reports All Ready success. | The server applies both transitions. Failed lines are reported and remain retryable. |
| B6 | The kitchen card omits modifiers. The receipt omits instructions, table and server. | Both surfaces show the accepted service details. A reprint remains identical after reassignment. |
| B7 | Occupied T7 is disabled and a second POS cannot restore the cart. | The authorized second device opens the existing order with the correct quantities, instructions and financial state. |

Use the existing suites as starting points.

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

Use the existing restaurant sale-link fixtures for tenant identity, ledger, opening and stock. Mock authentication and outbound effects where necessary. Never mock the persistence behaviour being tested.

Add focused `*.pglite.test.ts` suites for order-to-kitchen submission, correction, settlement, kitchen actions, report isolation and the migration. Include both tenants in every tenant-data suite.

Update old test setup that deliberately creates a legacy kitchen header or an empty order. Retain its original isolation, money, stock and retry assertions. Keep legacy migration coverage separate from the new creation contract.

## Dinner service walkthrough

### 1. Abandoned selection and first order

1. Open the POS and kitchen in separate contexts.
2. Select T7. Navigate away before adding an item.
3. Confirm T7 remains available. Verify no restaurant order or ticket was created.
4. Repeat with a reserved table. Its reservation remains unchanged.
5. Select T7 again. Add Hummus, two Karak Teas and a Beef Burger with Extra cheese.
6. Enter the burger note `Cut in half`.
7. Compare the POS and Orders drawer.

Expected results:

- One running order with four billable units.
- Total KWD 4.750.
- Four unsent units and zero sent units.
- T7 points at this order and is occupied.
- No active kitchen ticket or submission event.
- A reload restores the saved unsent bill through the normal scoped order lookup.

### 2. First and second submissions

1. Press Send to kitchen.
2. Record the order ID, batch ID, batch number and confirmed version.
3. Inspect both kitchen and POS.
4. Press Send again without adding anything.
5. Add Kunafa and Orange Juice.
6. Verify the first batch and its statuses have not changed.
7. Send the additional items.

Expected results:

- Batch 1 contains the original four units.
- The burger shows Extra cheese and `Cut in half`.
- The empty send creates no batch, submission notification or false-success message.
- Batch 2 contains only Kunafa and Orange Juice.
- The displayed order number remains unchanged.
- A connected second device sees each accepted submission within 2 seconds.

Repeat with a third batch after the kitchen has already marked an earlier line ready.

### 3. Dine-in before choosing a table

1. Start an unassigned dine-in bill.
2. Add Kunafa and Orange Juice.
3. Attempt to send and pay before choosing a table.
4. Reload the bill.
5. Select available T1.
6. Send.

Expected results:

- The unassigned order exists with the two lines and total KWD 2.250.
- Both early actions explain the missing table and retain the bill.
- No sale, tender or kitchen ticket was created by either failed action.
- T1 receives the original order and line IDs.
- The successful submission contains both items once.

Repeat by switching the unassigned bill to takeaway before sending. Confirm the items remain on the same order. Switch an assigned unsent bill to delivery and verify conditional release of its previous table.

After the first send, attempts to change type or table must fail without changing the bill.

### 4. Takeaway and delivery

1. Select Takeaway.
2. Add Grilled Chicken.
3. Verify a persisted takeaway bill for KWD 3.500 without a table.
4. Send and pay at the counter.
5. Leave its ticket pending in the kitchen.
6. Repeat with a delivery order without address, phone or fee.
7. Repeat delivery with the optional fields populated under the approved fee rule.

Expected results:

- Both types save without a table.
- The correct service type appears on the kitchen card.
- The paid tickets remain visible and marked paid.
- Neither ticket uses an invented table or assigned server.
- Bumping removes the ticket without changing its preparation history.
- A second bump changes nothing.

### 5. Correct a sent bill — B3

Use a fresh T7 dinner bill for KWD 4.750.

1. Send all four units.
2. Remove one Karak Tea. Choose Wrong order.
3. Inspect the confirmed cart, restaurant order, original kitchen work and outstanding notice before payment.
4. Acknowledge the notice on a second kitchen screen.
5. Add cash KWD 2.000 and card KWD 2.500.
6. Complete the sale and print its receipt.
7. Retry completion against the same sale.

Expected results:

- Confirmed order total changes from KWD 4.750 to KWD 4.500 immediately.
- One tea remains billable.
- Exactly one withdrawal of one tea is audited.
- The financial difference is KWD 0.250.
- The notice identifies the original batch and item.
- Acknowledgement changes neither the bill nor the report value.
- One sale totals KWD 4.500 with two tenders.
- POS, order, sale and receipt differ by KWD 0.000.
- The repeated completion creates no additional deductions, payments or postings.

The incorrect pre-fix order amount is the station's money regression. The B9 inflated cash regression stays with the payments lead.

### 6. Mixed quantities and preparation corrections

Run each case on an unpaid bill.

| Action | Expected result |
| --- | --- |
| Add three unsent teas, reduce to one | One billable unsent unit. No kitchen notice. |
| Send two teas, increase to five | Two sent and three unsent. |
| Reduce five to three before sending the increase | Two sent and one unsent. No withdrawal. |
| Send two units, send three more, add one, reduce six to one | Consume the held unit. Withdraw three from the latest batch and one from the earlier batch. |
| Change Extra cheese to No onion after sending | Original burger instructions withdrawn. Replacement is unsent. Unit price reflects the accepted replacement. |
| Change a note on a sent portion | Original instruction is retained in the notice. Corrected portion waits for a new send. |
| Withdraw part of a preparing or ready line | Remaining quantity keeps its confirmed status. |
| Withdraw a served unit before payment | Served history remains. The unit no longer contributes to the bill. |
| Remove the last unsent quantity | Empty bill ends. Table is available. No kitchen batch or sale. |
| Remove the last sent quantity | Empty bill ends. Table is available. Outstanding notice remains until acknowledged. |
| Send after a correction | Only the corrected or newly added outstanding units are submitted. |

Reject missing reasons, arbitrary non-list reasons and unauthorized withdrawals. Repeat an accepted correction using its original key. Verify identical audit IDs and amounts.

### 7. Reopen and race two devices

1. Cashier A opens T7, sends two items and adds one more without sending.
2. Record its server, customer, accepted prices, adjustments and version.
3. Cashier B selects occupied T7.
4. Compare the restored bill with A's view.
5. Have A save another item while B holds the previous version.
6. Have B attempt a conflicting correction and then a stale payment.
7. Refresh B. Reapply the desired change after reviewing the current order.
8. Send the outstanding quantity from both devices at approximately the same time.
9. Complete payment from B.
10. Inspect A without a manual reload.

Expected results:

- Both devices use the same order number and line IDs.
- The assigned server is unchanged.
- A stale change never overwrites an accepted change.
- A simultaneous send produces one submission of each outstanding quantity.
- Both devices converge on the confirmed paid or completed state.
- A second payment cannot create another invoice.

Start a different local cart before selecting an occupied table. Verify the switch requires an explicit choice and preserves the unrelated cart.

Have A and B attempt first additions against the same available table. Confirm one table owner and one running bill. The losing device must retain its entered item and offer only the authorized existing bill.

Use two real local PostgreSQL connections for blocking and serialization checks that a single PGlite connection cannot reproduce. Keep the equivalent persisted invariants covered in PGlite.

### 8. Unpaid close, cancellation and re-use

1. Close an unpaid bill from Orders.
2. Verify its work remains in the kitchen.
3. Complete it through the merged B9 tender flow.
4. Repeat on a new order. Cancel with Customer left after several submissions and one earlier withdrawal.
5. Start another order on the released table.
6. Retry completion or cancellation of the prior order.

Expected results:

- Closing alone does not mark a bill paid.
- Completing the dine-in bill removes earlier batches.
- Cancellation retracts every remaining submitted unit once.
- The original withdrawal is excluded from the later cancellation.
- Acknowledgement remains possible after the ticket disappears.
- The cancellation creates no sale, tender or cash movement.
- Late operations against the prior order leave the new table owner unchanged.

### 9. Settlement with outstanding quantities — Q1

Run all cases through POS and the appropriate cases through Orders completion.

| Order | Kitchen state before payment | Expected state after payment |
| --- | --- | --- |
| Dine-in | All work previously sent | Earlier batches leave. Their statuses are preserved. |
| Dine-in | No previous send | One new paid batch remains until bumped. |
| Dine-in | Earlier batch and held additions | Earlier batch leaves. Only the automatic batch remains. |
| Takeaway | Earlier batch and held additions | Both paid batches remain until bumped or fully served. |
| Delivery | Held items only | One paid batch remains until bumped or fully served. |
| Any | Fully served, no held units | No new submission or active work. |

Check the ticket and sale identities before and after an identical payment retry.

### 10. Failed automatic send — mandatory rollback test

Use isolated PGlite fixtures with a test-only database failure at the kitchen insert. Exercise failure after insertion of the ticket header and after at least one submitted line. A temporary rejecting database trigger in the isolated test database is suitable. Do not add a production failure flag.

1. Save a non-empty order with confirmed unsent quantities.
2. Capture the order version, original ticket IDs and counts of sales, sale items, payments, stock movements, relevant accounting rows, credit effects and idempotency outcomes.
3. Attempt settlement.
4. Verify the response reports failure.
5. Reread all affected tables through tenant context.
6. Remove the isolated failure condition.
7. Retry the original attempt.
8. Repeat with a failure in the financial writer after a successful internal kitchen insertion.

For each failed transaction, assert zero additional:

- Kitchen ticket headers and kitchen lines.
- Sales and sale items.
- Tender or cash records.
- Customer balance, loyalty or gift-card effects.
- Stock and recipe deductions.
- Ledger postings.
- Successful idempotency results and submission broadcasts.

The original unsent quantities, unpaid state, version and table ownership remain intact. A failed drawer completion retains its prior closed unpaid state.

Complete ten deliberately failed automatic-send attempts across the two entry points. Each successful recovery creates exactly one batch and one sale.

### 11. Lost responses and paid recovery

1. Allow a submission to commit, then drop its HTTP response in the local browser harness.
2. Reload and retry from the stored intent.
3. Repeat for a multi-batch correction.
4. Commit a POS sale and make its subsequent linked-completion request fail.
5. Reload the POS and Orders drawer.
6. Complete the original sale through recovery.
7. Retry after the table has been used again.

Expected results:

- Recovered submission and correction return their original identities.
- No duplicate notifications or withdrawals.
- Payment is visibly accepted even while restaurant completion is pending.
- Payment and bill editing remain disabled.
- Recovery creates no new submission, tender, invoice, inventory deduction or ledger effect.
- A different sale ID cannot complete the order.
- The newer table owner remains untouched.

Also test a changed request under an existing key, an in-progress response, expired authentication and an unreadable successful response. Preserve the established station 1.10 recovery behaviour.

### 12. Kitchen transitions and partial failure

Prepare a mixed ticket with pending, preparing, ready, served and cancelled allocations.

1. Advance an individual pending line through preparing, ready and served.
2. Attempt pending directly to ready and verify refusal.
3. Attempt to advance served and cancelled lines.
4. Run All Ready on the remaining mixed ticket.
5. Inject a recoverable line failure using an isolated database fixture.
6. Inspect the confirmed partial result and refresh the display.
7. Retry only eligible work.
8. Run Mark Served. Confirm the final served ticket leaves the display without settling its bill.
9. Repeat from two kitchen screens, including an explicit bump.

Expected results:

- Individual transitions follow the existing sequence.
- Every eligible line reaches ready through its allowed transitions.
- Terminal lines remain unchanged.
- A partial failure never shows full success.
- A server failure retains a recoverable view.
- Progress uses active quantities. Cancelled quantities are excluded.
- A second screen receives the confirmed state within 2 seconds.

### 13. Original receipt and reprint

1. Assign a named server to T7.
2. Add two burgers with different modifiers and preparation notes.
3. Use a note containing `<`, `>`, `&` and quotation marks.
4. Send, settle and print.
5. Reassign the table and change the menu display name.
6. Reprint the original sale.
7. Repeat without a table or server on a takeaway sale.

Verify the kitchen and receipt show separate instruction sets. The Extra cheese burger remains KWD 3.000. No modifier is charged twice. The original sale retains its order number, type, table and server after reassignment.

Check HTML escaping and the selected paper sizes. Preserve the existing receipt footer, invoice information, tax, discount, tenders and change. Missing optional details produce no empty label.

### 14. Void reporting and shift close

Use a shift with two different authorized voiding users.

1. Have the first user withdraw one sent tea.
2. Have the second user withdraw a sent burger.
3. Perform one correction that spans two batches.
4. Cancel another partially withdrawn order.
5. Retry one correction and acknowledge all notices.
6. Inspect the opening detail and Shift Close dialog.
7. Close the shift with actual amounts matching the payment records.
8. Read the accepted closing response and the daily summary.
9. Print the daily summary.
10. Compare all report rows to the original immutable retraction records.

Expected results:

- Each actor has the approved count and exact value.
- A repeated request and acknowledgement add nothing.
- Split-tender payment rows do not multiply withdrawals.
- Cancelled orders are included under the approved void policy.
- The sum of displayed values differs from the audit by KWD 0.000.
- Expected cash, trade totals and reconciliation are unchanged by the informational void aggregate.

Run the approved attribution cases for a different cashier, a waiter without a personal opening, an order carried across shift close, overlapping openings and the tenant-local midnight boundary.

Race a correction with close. Confirm it is assigned consistently under the approved rule. Verify a closed result is reproducible and an earlier summary does not silently change.

### 15. Tenant, branch and permission isolation

Repeat each data action with tenant B or branch A2 attempting to use tenant A1 identifiers.

| Surface | Required checks |
| --- | --- |
| Order creation | Reject foreign table, customer, opening, staff, menu item and modifier references. |
| Order list and detail | No hidden count, order number, running table or customer disclosure. |
| Item mutation | Reject a line belonging to a different parent or branch. |
| Submission | No foreign batch, idempotency result or notification. |
| Kitchen | Reject foreign ticket, item, bulk action and bump. |
| Retraction | Reject foreign notice read and acknowledgement. |
| Payment | Reject a foreign restaurant order, opening or sale link. |
| Receipt | No foreign receipt or service snapshot. |
| Reports | No foreign void actor, amount or aggregate. |
| Realtime | No unauthorized delivery through WebSocket, SSE or subscription refresh. |
| Replay | Reject a previously permitted user's replay after membership or branch access is removed. |

Verify the sales-only user cannot retract a sent line. Verify the restaurant-management user cannot obtain an ungranted financial action. Do not require `voidSales` or a new PIN for a valid Q2 correction.

Run the migration with both tenants. Verify RLS through the restricted role and direct tenant predicates through actual child queries.

### 16. Migration rehearsal

Test at least these isolated migration starting points.

1. Empty database with every journalled migration.
2. Existing order with one legacy kitchen header and known positive submitted lines.
3. Existing open, closed, completed and cancelled orders.
4. Empty legacy kitchen header.
5. Valid table ownership with and without a recorded current-order pointer.
6. Duplicate running table assignments, invalid ancestry or ambiguous historical quantities.

Verify the bounded backfill, indices, tenant-qualified references and preserved financial history. Reapply the backfill predicates in an isolated test and confirm no duplicate rows or changed accepted quantities.

An ambiguous fixture must fail safely. Record the required operational decision. Do not resolve it by deleting or rewriting production data.

## B14 — table map with WebSockets enabled

Use two signed-in devices with the custom server and a verified live WebSocket connection.

1. Open the table map on both devices.
2. Claim T7 with the first saved item.
3. Verify the second map shows the occupied table and can open its authorized bill.
4. Pay from the first device.
5. Observe the database table status, current-order pointer and both maps.
6. Record the time from committed release to the visible map change.
7. Repeat with Orders completion, cancellation and removal of the last item.
8. Disconnect one device, change the bill from the other device and reconnect.

The connected maps must refresh without a manual reload. The released table must be available within 2 seconds under normal online conditions. The reconnecting device must reload confirmed state before allowing a stale mutation.

Record the browser connection state separately from the application result. A blocked socket is a harness failure for this check.

## Responsive and language matrix

Run the full dinner flow in every combination.

| Width | Arabic RTL | English LTR |
| --- | --- | --- |
| 390 px | Required | Required |
| 820 px | Required | Required |
| 1024 px | Required | Required |
| 1440 px | Required | Required |

Check POS products and cart, table selection, modifier and note editing, reason selection, send, payment recovery, Orders list and drawer, kitchen active work, retractions, shift close, daily summary and receipt.

- No horizontal page overflow.
- Every touch target below 1024 px measures at least 44 × 44 px.
- The cart remains usable at 1024 × 768. Confirm the general B10 integration with the UI lead.
- Phone tables keep all columns and scroll within their own boxes.
- Long names, Arabic notes and modifier text wrap without hiding quantities or actions.
- Dialogs fit the viewport. Keyboard navigation, focus restoration, accessible names and disabled states work.
- Numbers use Latin digits. Dates are Gregorian. Tenant date, clock and time-zone settings apply.
- No new raw error codes, untranslated messages or misleading blank labels appear.
- Automatic receipt and reprint preserve language, direction and accepted sale data.

## Acceptance record

Capture the actual counts, timing evidence, failures and repeated-object identifiers. Do not mark the station accepted from one successful dinner order.

| Criterion | Minimum run | Required result |
| --- | --- | --- |
| SC-001 | 60 orders, 30 dine-in, 15 takeaway, 15 delivery | All confirmed submissions visible within 2 seconds. Zero held quantities visible. |
| SC-002 | 100 successful submissions including later batches | Exactly one batch and one submission notification per accepted send. |
| SC-003 | 30 corrections | All affected sent quantities withdrawn within 2 seconds. |
| SC-004 | Every settled rehearsal order | Cart, order, sale and receipt differ by KWD 0.000. |
| SC-005 | 20 completed or cancelled orders and 20 abandoned selections | All work required to leave under Q1 disappears within 2 seconds. Retained paid work leaves on bump. No abandoned ticket. |
| SC-006 | 20 mixed All Ready actions | All eligible successes confirmed. Every induced failure reported. |
| SC-007 | 20 two-device handovers | Correct restored bill and one settlement per bill. |
| SC-008 | 20 repeated or interrupted sends and 10 repeated settlements | Zero duplicate financial or kitchen effects. |
| SC-009 | 20 conflicting actions | Zero silent overwrites. Devices converge after resolution. |
| SC-010 | Original and reprinted receipts and kitchen cards | Correct original instructions and service details. |
| SC-011 | Two tenants and separate branches | Zero unauthorized reads, writes, replays or live updates. |
| SC-012 | Eight viewport and language combinations | Zero page overflow and full target-size compliance. |
| SC-013 | Two voiding actors on one shift | Both reports match the audit by actor and KWD 0.000. |
| SC-014 | 10 failed settlement submissions | Zero new payments, sales, cash effects or kitchen batches. |

## Delivery gates

Run the proposed focused suites after they exist.

```bash
npx jest --ci --runInBand order-to-kitchen restaurant-order-sale-link qa-shift-restaurant-order
npx jest --ci --runInBand sale-idempotency sale-idempotency-rollback checkout-intent split-payment
npx jest --ci --runInBand branch-scope-child-writes branch-scope-round2-regressions branch-scope-strict-404
npx jest --ci --runInBand money-jsonb money-sales qa-shift-close-serialize ShiftCloseModal CartPanel receipt-i18n
```

Then run all four required gates on each implementation PR.

```bash
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

Record zero lint errors, migration validation, actual test counts and any isolated rerun required by the constitution. Keep the full run result visible.

Include the migration's **Data change** scope, B9 integration base, red-to-green regression evidence, two-tenant isolation, failed-send rollback evidence and responsive matrix in the relevant PR descriptions.

Complete heavy review and resolve findings before merge. Keep the complete restaurant pilot G3 rehearsal separate from station 5.0 acceptance.
