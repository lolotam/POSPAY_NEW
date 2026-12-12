# Validation guide — Station 5.0

Run after implementation in an isolated local environment.

Never use a shared or production database. Do not use production orders, credentials or customer data.

The [specification](spec.md), [data model](data-model.md) and [contracts](contracts/) define the expected results.

## Setup

1. Confirm constitution 1.1.0 (K1–K3, [plan.md](plan.md#constitution-110-rules-used-by-this-plan)) is on the integration base.
2. Confirm the integration base contains merged B9, drawer tracked-product stock and GL parity fix (a), its passing comparison and linked-tip recovery fix (b). Record the revision and accepted tender contract.
4. Record the PM-assigned migration number and preceding journal entry.
5. Install dependencies with `npm ci` in the isolated implementation checkout if necessary.
6. Use `createMigratedPglite` and `pgliteAsPool` from `src/lib/db/test-support/replay-migrations.ts` for automated persistence tests.
7. Prepare disposable PostgreSQL 18 locally for browser rehearsal. Verify host, port and database name without printing connection strings or secrets.
8. Under K2, use a separate disposable local target for `*.pg.test.ts` races. Follow `src/lib/pos/__tests__/shift-cash-concurrency.pg.test.ts`. Configure `TEST_PG_URL` through the approved local test environment.
9. Use the normal two-role configuration. Exercise restricted `app_user` and tenant transaction settings.
10. Use the approved startup migration and fixture process. Do not hand-apply station SQL.
11. Follow the menu configuration in the [readiness walkthrough](../../docs/pospay/RESTAURANT_PILOT_READINESS.md).
12. Start the custom server with `npm run dev` after verifying the disposable target. `npm run dev:next` alone does not provide the custom WebSocket server.
13. Allow local WebSockets. Confirm an established connection in the browser network panel.
14. Open separate contexts for two cashiers, two kitchen displays and unauthorized users.

### Browser workflow discovery

`playwright.config.ts` defines the `ui-workflows` project under `e2e/tests/ui-workflows/`.

Its filename pattern requires two digits and a hyphen before the descriptive name.

Use:

- `e2e/tests/ui-workflows/09-order-to-kitchen.spec.ts`
- `e2e/tests/ui-workflows/10-order-to-kitchen-handover.spec.ts`

Run:

```text
npx playwright test --list --project=ui-workflows
npx playwright test --list
```

Confirm the inventory includes `09-order-to-kitchen.spec.ts` in PR 1. Confirm both implementing workflows and their expected titles from PR 2 onward.

The independent baseline checkout also contains `11-order-to-kitchen-baseline.spec.ts`.

An empty inventory or missing workflow is a failed verification.

## Fixture

Create tenant A with branches A1 and A2. Create tenant B with separate users, branches, orders and menu records.

| User | Effective access |
|---|---|
| Cashier A | Tenant A, company-level scope, restaurant management and POS settlement. Personal opening in A1. |
| Cashier B | Tenant A, company-level scope, restaurant management and POS settlement. Separate device, register and personal opening in A1. |
| Scoped cashier | A1 only, authorized restaurant management and applicable payment actions. |
| Cook | A1, `manageRestaurantOrders`. |
| Waiter | A1, restaurant management and no personal opening. |
| Sales-only user | `createSales` without restaurant management. |
| Colleague | A1, permitted opening-detail access, no managerial close authority. |
| Summary manager | Existing `manageSales`, `createSales` and `managePOS` authority. |
| Other branch user | A2 only. |
| Other tenant user | Tenant B only. |

Use company-level Cashier A and B for directory discovery, table assignment and main dine-in tests.

Use the scoped cashier for order-based recovery.

Set KWD and Kuwait display time. Include a company whose display time differs from server time.

Open the two independent cashier shifts with known floats. Enable cash, card and KNET.

Configure tracked stock, recipe ingredients, customer and existing GL configuration. Record initial balances and stock.

Create eight tables across two areas.

Include available T1 and T7, a reserved table without a remaining active reservation, tables with current pending and confirmed reservations, an unavailable table, an inactive table and a table assigned to an eligible server.

Use a zero-tax menu for B3. Add mixed-tax and exempt-customer fixtures separately.

| Item | Accepted unit price |
|---|---:|
| Hummus | KWD 1.250 |
| Karak Tea | KWD 0.250 |
| Beef Burger | KWD 2.750 |
| Extra cheese | KWD 0.250 |
| No onion | KWD 0.000 |
| Grilled Chicken | KWD 3.500 |
| Kunafa | KWD 1.500 |
| Orange Juice | KWD 0.750 |

Link burger modifiers through the current group and item association.

Configure restaurant cancellation reasons.

Include a service item with two eligible performers and an assigned server different from the settling cashier.

The principal dinner bill contains Hummus, two Karak Teas and one Beef Burger with Extra cheese. Its total is KWD 4.750.

Use a separate no-shift company fixture for tenant deletion.

## Delivery slice boundaries

Capture every original regression before shared production changes.

| Slice | Executable checks |
|---|---|
| PR 1 | Setup, fixture, baseline, sections 1–7, 9–16, section 19 and applicable section 22 cases. Exercise existing Orders recovery for every type. Run migration, lifecycle, parity and PR 1 responsive checks. Verify both bulk commands and partial recovery. |
| PR 2 | Repeat applicable PR 1 checks. Add picker, occupied-table and two-device steps in sections 3–4, 7–10 and 14–15. Run sections 8 and 17, applicable section 22 and B14 with WebSockets. |
| PR 3 | Run the complete guide, including sections 18, 20 and 21. Repeat individual and bulk kitchen tests and complete SC-001–014. |

### PR 1 exclusions

Only the following later work is excluded.

- Section 3 steps 5–6 using the new picker and second-device picker. Use the existing Orders list and Open in POS after reload, then assign T1.
- Section 4 step 3 through Running bills and its delivery equivalent. Reopen both through Orders in PR 1.
- Section 7 step 5 through the picker and cross-device performer restoration. Verify the authorized detail and Orders recovery path.
- Section 8's new picker, occupied-table selection and cross-device conflict UI.
- Section 9 steps 4–6 through the picker. Exercise the same persisted order through Orders recovery.
- Section 10 step 3 through the picker. Open the closed unpaid order from Orders.
- Section 14 step 7 using two picker-selected bills.
- Section 15's cross-device picker recovery. Exercise actual linked recovery through Orders.
- Section 17's connected cursor, bounded reconciliation and B14 browser assertions.
- Section 18's final receipt rendering and reprint presentation. Verify snapshot persistence in PR 1.
- Sections 20–21 report displays. Verify underlying withdrawal records and values in PR 1.

All Ready, Mark Served, section 14 step 5 and the complete preparation workflow in section 16 are mandatory in PR 1.

PR 2 has no separate payments gate.

## Automated regression baseline

Capture every B1–B7 regression against the verified unchanged integration base during PR 1 Phase 1.

T003 records observations only.

Record the exact original revision, test path, case, failing assertion and later passing result.

Keep later-slice red evidence with its brief until the implementing PR incorporates the tests.

| Finding | Pre-fix failure | Expected result |
|---|---|---|
| B1 | Adding an item starts kitchen work. Send produces only a toast. | No allocations before send. One complete batch afterwards. |
| B2 | Pre-table, takeaway and delivery additions can remain outside an order. | Every service type persists before submission. |
| B3 | Removing a tea leaves KWD 4.750. | Confirmed bill becomes KWD 4.500. |
| B4 | Selection occupies an empty table. Terminal orders can leave active preparation. | No abandoned occupancy. Correct paid visibility, cancellation and FR-035a release. |
| B5 | Pending-to-ready fails while All Ready reports success. | Legal server transitions with checked outcomes. |
| B6 | Kitchen and receipt omit preparation and service details. | Accepted details survive reprint. |
| B7 | Occupied tables are disabled. Another POS cannot restore the bill. | Authorized devices resume the same order. |

Capture these additional failures against the same unchanged revision before shared implementation:

- Generic Hold and Recall detach the restaurant order.
- Current catalogue prices can replace an accepted price.
- Floating discount distribution and supplied tax data affect restaurant settlement.
- Existing tax-helper result shapes convert monetary values to numbers.
- A mixed-line instruction correction cannot identify one submitted portion.
- An individual status-only update can ignore a withdrawal.
- A kitchen allocation update can propagate incorrectly to a restaurant line.
- Existing bulk requests use unchecked individual actions.

Use browser, PGlite and focused unit tests as appropriate. Keep original revision evidence even when a later shared change removes the original failure.

Never weaken or skip existing regressions to make a delivery pass.

## Dinner service walkthrough

### 1. Abandoned selection and initial order

1. Select T7.
2. Leave without adding an item.
3. Verify T7 remains available and no order or kitchen header exists.
4. Repeat with a reserved table. Preserve its reservation and existing status.
5. Select T7 again. Add Hummus, two Karak Teas and one Beef Burger with Extra cheese.
6. Add the note `Cut in half`.
7. Inspect the POS and Orders drawer.

Require one order, four billable units, KWD 4.750 and four held units.

Require zero kitchen headers, allocations and creation notifications.

T7 becomes occupied only after the first successful item save.

Repeat with a reserved table. Verify identical claim timing.

Reject inactive and unavailable tables.

Attempt an administrative change away from occupied status and table deactivation. Require refusal. Verify permitted descriptive and layout edits preserve ownership.

### 2. First and second submissions

1. Press Send to kitchen.
2. Record order ID, batch ID, number and version.
3. Inspect both authorized kitchen screens.
4. Send again without adding anything.
5. Add Kunafa and Orange Juice.
6. Verify the first batch remains unchanged.
7. Send the additional items.

Require one four-unit batch followed by one two-unit batch.

Preserve earlier preparation progress.

The empty send returns a confirmed no-op. Require no extra batch or event.

Count exactly one persisted batch per non-empty submission. Count at most one creation publication per batch, including retries.

Verify each screen resolves original submitted quantities and instructions from recorded batch details.

### 3. Pre-table dine-in and recovery

1. Start dine-in without a table.
2. Add Kunafa and Orange Juice.
3. Attempt Send, Close for settlement and Pay.
4. Reload the POS.
5. Open Running bills and select the unassigned order.
6. Recover the same bill on the second company-authorized device.
7. Assign T1 and send.

Before PR 2, recover through Orders and Open in POS.

Require KWD 2.250 before and after assignment.

The unassigned bill remains open following refusal. Preserve every line ID, price, instruction and quantity.

Repeat with a permitted change to takeaway before sending.

Change away from assigned dine-in before submission. Verify FR-035a release.

Attempt type or table changes after submission. Require refusal.

### 4. Takeaway and paid delivery

1. Select Takeaway and add Grilled Chicken.
2. Verify a saved KWD 3.500 order without a table.
3. Reload and reopen through Running bills.
4. Send and pay at the counter.
5. Leave preparation pending.
6. Repeat with delivery without address, phone or fee.
7. Repeat with optional delivery details and a nonzero stored fee.

Use Orders recovery in PR 1.

Verify retained work remains paid and visible while eligible.

For takeaway and delivery, exercise two separate tickets each.

- Bump a ticket before full service. Preserve its preparation statuses.
- Fully serve a retained ticket without bumping it. Verify departure and actual served statuses.

Check repeated bump and concurrent bump versus final service. Preserve the first departure time.

Preserve today's delivery-fee arithmetic.

For a paid delivery, dispatch with driver, phone and estimated time. Advance to `in_transit`, then `delivered`.

Verify actual delivery time, increasing order version and unchanged financial state.

Repeat with `failed`. Verify there is no subsequent transition.

Reject mixed operational and financial updates after payment.

Race delivery progression against linked completion. Exercise both winners. Reload the stale operation and finish it without replacing accepted delivery fields or duplicating payment.

### 5. Correct a sent bill — B3

Create a fresh KWD 4.750 principal dinner bill.

Send all four units.

Remove one Karak Tea using a listed cancellation reason.

Require:

| Projection | Expected |
|---|---|
| POS and restaurant order | KWD 4.500 |
| Tea billable quantity | 1 |
| Tea kitchen quantity | 1 |
| Tea withdrawal | 1 unit, KWD 0.250 |
| Withdrawal actor | Actual authenticated operator |
| Kitchen notice | Original order, batch, tea and withdrawn quantity |

Retry the original correction. Verify unchanged amounts and exactly one withdrawal.

Pay KWD 2.000 cash and KWD 2.500 card.

Check the order, cart and sale against KWD 4.500. Verify receipt output in PR 3.

The B9 cash inflation regression remains payments-owned. Verify the integrated tender effects against the accepted B9 base.

### 6. Mixed quantities and targeted preparation corrections

Build the mixed bill using supported full sends.

1. Add two Beef Burgers with Extra cheese.
2. Send both.
3. Add three more to the same accepted line.
4. Confirm two sent and three held.
5. Replace one submitted portion using `affectedQuantity: 1`, `affectedSentQuantity: 1`, No onion and a listed reason.
6. Inspect both resulting line identities.

Require:

- Original line with one sent and three held at KWD 3.000.
- One new held replacement at KWD 2.750.
- One KWD 3.000 withdrawal against the original allocation.
- Confirmed total KWD 14.750.
- One notice with the original instructions.
- No submission of the replacement until the next send.

Send all outstanding quantities.

Verify the replacement and remaining held units appear once.

Repeat with a note-only edit. Preserve accepted prices and performers.

Repeat a held-only split. Require no withdrawal.

Construct multiple submitted batches through successive additions and full sends.

Reduce a mixed line. Verify held-first consumption followed by newest-first submitted withdrawal.

Use one older preparing allocation and a newer served allocation. Replace one submitted portion.

Require withdrawal from the newer served allocation. Preserve its served history. Keep the older preparing work unchanged.

Reverse the preparation statuses and repeat. The newest allocation remains first.

Reject a client-selected batch, impossible quantities and missing affected quantities.

Withdraw from an already served unpaid line. Preserve service history. Require a visible withdrawal notice and corrected bill.

Acknowledge the notice. Verify refresh and retry cannot produce a second acknowledgement.

### Removal equivalence

Use equivalent fresh bills for DELETE and absolute PUT quantity zero.

Repeat for held-only, completely sent and mixed quantities.

Compare order status, withdrawn quantity, actor, reason, stored value, remaining work, table release and replay.

Remove the final billed unit. Require a terminal bill without sale or payment.

For retained history, verify exclusion from sale, recipe consumption and menu-performance totals.

Reject missing reasons for sent quantities. Reject paid removal through both endpoints.

### 7. Ring-time prices, header edits and performers

1. Ring Beef Burger at KWD 2.750 with Extra cheese at KWD 0.250.
2. Confirm stored price KWD 3.000.
3. Change the menu and modifier prices. Disable the accepted modifier.
4. Send and inspect the stored order.
5. Reopen through Running bills.
6. Settle through POS.
7. Repeat with equivalent drawer completion.

Use Orders recovery before the picker exists.

Both writers must charge the accepted KWD 3.000.

A new addition uses the current valid menu and selection rules.

#### Price audit

Send a fresh KWD 3.000 burger.

Apply an authorized price change to KWD 3.250.

Verify a transactional `activity_logs` entry with the actual user, original line, original order, old price, new price and explicit confirmation time.

Delay the transaction before acceptance. Confirm the activity timestamp reflects the accepted update.

Verify no withdrawal, kitchen creation or summary increment for the price-only edit.

Replay the request. Require one activity entry.

Withdraw the burger. Require KWD 3.250 on the withdrawal.

Perform another withdrawal of a KWD 0.250 tea as the same actor. Retain this fixture for section 20.

Reject unauthorized price changes and roll back an injected activity failure.

#### Header edits

Exercise customer assignment and clearing, including an exempt customer.

Change authorized fixed and percentage discounts, applicable reasons, tip, delivery address, phone, notes and fee.

Verify confirmed recalculation, accepted version and persisted state after reload.

Reject invalid limits and foreign customers. Preserve the previous confirmed state after failed or stale edits.

#### Shared discount helper

Run `allocate-discount.test.ts`.

Verify:

- KWD 0.001 over three equal KWD 1.000 lines.
- AED 0.01 over three equal AED 1.00 lines.
- Deterministic ties and exact sums.
- Zero discount.
- Discount equal to the total.
- All-zero lines with zero discount.
- Rejection of positive discount against zero total.
- Rejection of excessive discount.

#### Exact tax results

Verify the restaurant path receives decimal-text amounts throughout the tax calculation.

Cover inclusive extraction, exclusive tax, mixed components, rounding boundaries, exemptions and zero-value lines.

Confirm existing numeric callers preserve their existing response shapes.

#### Exact money

Submit a one-fils mismatch. Require refusal.

Submit reordered lines with the same identities. Require unchanged allocation.

Submit duplicate, omitted or substituted lines that preserve the grand total. Require refusal.

Submit false tax or discount values. Verify they cannot be persisted.

For drawer completion, submit a stale reviewed version with an unchanged total and altered line contents. Require a conflict.

Try sending unexpected cart or price overrides through drawer completion. Require refusal.

Compare accepted server-derived sale-line values through both writers.

#### Performers

Assign two eligible performers using existing shares totaling 10000 basis points.

Save, reload and inspect accepted assignments.

Perform an instruction replacement. Verify inheritance.

Reopen on another authorized device and settle. Require unchanged accepted shares in the existing sale performer records.

Reject unauthorized staff and invalid totals.

### 8. Reopen and race two devices

1. Cashier A selects T7, adds items and sends.
2. Cashier B selects occupied T7.
3. Confirm the same order number and accepted identities.
4. Compare assigned server, customer, modifiers, notes, quantities, adjustments and totals.
5. Add a held item on B.
6. Attempt a stale correction on A.
7. Reload authorized state and review the intended change.
8. Reapply deliberately.
9. Settle once.

Repeat for the other service types with these steps:

- Unassigned dine-in: A rings items with no table. B opens the bill from Orders (or Running bills in PR 2), confirms step 3–4, assigns a table, then sends and settles once. Sending or settling before a table is assigned is refused.
- Takeaway and delivery: A adds items and sends. B opens the bill from Orders (or Running bills in PR 2), not from a table, then repeats steps 3–9. For a closed unpaid bill, repeat steps 2–4 and 9 only: B reopens the bill for settlement, additions and corrections are refused on both devices, and settlement succeeds once.

Open a running bill while another cart contains unrelated input. Require deliberate switching or cancellation. Preserve the original input.

Claim one available or reserved table concurrently. Require one owner and no abandoned competing order.

Use a branch-scoped operator. Recover an authorized order through Running bills. Verify company-only table discovery remains unavailable.

Complete 20 handovers and 20 conflicting actions.

### 9. Hold, Recall and detached sale protection

1. Attach a saved restaurant bill.
2. Verify Hold is hidden.
3. Attempt keyboard and guarded generic hold handlers.
4. Reload and open Running bills.
5. Recover the saved order without generic Recall.
6. Verify original allocation identities and instructions.
7. Attempt checkout without `restaurantOrderId`.
8. Repeat with omitted order type and a generic held-sale identity.
9. Complete the legitimate sale.
10. Attempt drawer completion again.

In PR 1, use Orders and Open in POS for recovery after reload.

Require no detached restaurant sale, duplicated order or second invoice.

Verify supported unrelated retail Hold, Recall, sales and returns remain functional.

### 10. Unpaid close, cancellation and table reuse

1. Send an assigned dine-in bill.
2. Close it for settlement without payment.
3. Reopen the closed bill through Running bills.
4. Inspect the kitchen.
5. Complete through an authorized financial writer.

Before PR 2, use the existing Orders workflow.

Unpaid close preserves active preparation and table ownership.

Repeat with a multi-batch cancellation. Include an earlier partial withdrawal.

Require a listed reason, remaining-quantity withdrawals, independent notices, terminal order, zero sales and no active preparation.

Verify table release in both cases.

| Reservation at release | Expected table status |
|---|---|
| Current pending | `reserved` |
| Current confirmed | `reserved` |
| No current reservation | `available` |
| Other date, inactive status or foreign tenant | `available` |

Repeat the release checks for cancellation, completion, final removal and pre-send detachment.

Reuse the released table for another bill. Replay the earlier completion or cancellation. Verify the new owner remains untouched.

### 11. Settlement with outstanding quantities — Q1

Use both POS payment and Orders completion.

For each type, prepare:

- A fully submitted bill.
- An entirely held bill.
- A bill with submitted and held quantities.
- A bill with an earlier withdrawal.
- A running legacy bill with an established association.

Require one automatic batch for all outstanding quantities when present.

An already submitted bill gains no additional batch.

For dine-in, earlier batches leave at payment. Preserve preparation statuses.

Keep the newly automatic dine-in batch paid and active while eligible.

For takeaway and delivery, retain qualifying previous and automatic work.

For every retained category, verify:

1. Bump before final service removes the ticket without marking items served.
2. Full service before bump removes the ticket without requiring a bump.
3. Later actions preserve the first departure timestamp.
4. No billable quantity appears twice.

Repeat on qualifying legacy takeaway and delivery tickets settled after migration.

Verify independent withdrawal notices remain until acknowledgement.

### 12. Failed automatic send — mandatory rollback test

Inject a deterministic test-only failure using the existing transaction test infrastructure.

Exercise failures:

- After automatic kitchen header insertion.
- After an allocation insertion.
- During a financial write after successful automatic submission.

Use both writers.

Record pre-attempt counts and values for:

- Restaurant order, lines and version.
- Kitchen headers and allocations.
- Sales and sale items.
- Payments and cash movements.
- Customer, loyalty and gift-card effects.
- Product and recipe stock.
- GL effects.
- Successful idempotency results.
- Creation publications.

Require unchanged totals and zero newly committed effects after failure.

A closed drawer order stays closed and unpaid.

Complete ten failed automatic submission attempts. Verify subsequent accepted recovery produces exactly one batch and one sale.

### 13. Financial parity and linked-tip recovery — PR 1 gate

Use the payments lead's merged B9 implementation and fixes (a) and (b).

Obtain its passing POS-versus-drawer comparison before station integration.

Prepare equivalent confirmed bills with tracked products, recipe ingredients, customer, authorized openings and enabled accounting.

Settle one through POS and the other through Orders using equivalent tenders.

Compare:

- Accepted lines, quantities and exact totals.
- Tender methods and amounts.
- Expected cash and collection opening.
- Tracked-product deductions.
- Recipe ingredient deductions.
- Customer balance changes.
- Applicable balanced GL entries.
- Accepted tip, loyalty redemption and linked completion.

Normalize generated document IDs.

Require each financial effect exactly once.

Run the comparison on PGlite before integration and repeat after both writers change.

Test KWD 1.050 including KWD 0.050 tax plus KWD 0.100 tip. The recovered tip remains KWD 0.100.

Repeat with exclusive tax, mixed tax and loyalty redemption.

Under K2, race both writers against the same closed order with independent local connections. Exercise each writer as winner. Require one invoice and one set of effects after recovery.

### 14. Lost responses, serialization and old attempts

1. Allow a send to commit and discard its HTTP response.
2. Recover the exact original intent after reload.
3. Repeat for a multi-batch withdrawal and instruction replacement.
4. Resolve a successful empty send.
5. Resolve a confirmed partial All Ready response.
6. Trigger rapid consecutive additions to one bill.
7. Open two different bills with pending commands.
8. Attempt payment while a conflicting edit remains unresolved.
9. Load a persisted pre-deployment sale attempt without method metadata.
10. Replay a previously confirmed legacy sale and its linked completion.

Check the original method, endpoint, exact body, key, actor and bill identity.

For a lost send response, capture the server commit time through the test harness. Require the batch to appear or qualify through the departed-identity rule within 20 seconds of that commit.

Do not start timing at retry, reload, notification arrival or recovery response.

Treat legacy records without a method as POST.

The authorized old fingerprint must recover an accepted sale before new-write requirements.

Refuse an incompatible uncommitted old restaurant checkout. Preserve unknown attempts for review.

Exercise 401, revoked authorization, stale versions, changed-key payloads, in-progress reservations, unreadable successful responses and connection loss.

Require no duplicate batches, financial effects or audit entries.

### 15. Paid completion recovery

1. Pay an assigned bill through POS.
2. Interrupt `runPostSaleSteps` after the sale commits.
3. Inspect the order and table.
4. Reload and recover through Orders.
5. Repeat through the running-bills picker when available.
6. Complete against the original sale.
7. Retry completion.

Require paid and awaiting completion, no further payment or financial editing, and the original table still occupied until completion.

Verify Q1 visibility already applies to the committed payment.

Completion uses the original sale and accepted tip. It releases the matching table through FR-035a.

Repeat with an open linked order, a closed linked order, a historical linked sale without snapshots and a paid delivery with intervening operational progression.

Reject an unrelated sale ID.

### 16. Kitchen transitions and partial failure

All steps belong to PR 1.

1. Submit pending work.
2. Attempt a direct pending-to-ready transition. Require refusal.
3. Progress pending → preparing → ready → served.
4. Send another individual action after service. Require refusal.
5. Test preparation cancellation from each eligible state.
6. Display two remaining portions. Withdraw one concurrently. Submit the stale action expecting two.
7. Require 409 with one remaining portion and unchanged preparation status.
8. Create a ticket with pending, preparing, ready, served and cancelled allocations.
9. Press All Ready.
10. Confirm pending work passes through preparing and preparing work reaches ready.
11. Inject a recoverable failure for one allocation. Require a partial result and visible failure.
12. Reload and retry only eligible remaining work.
13. Press Mark Served. Require only ready work to advance.
14. Inject bulk transport, malformed-response and fatal transaction failures.

Require no false success.

Verify status-only individual requests are rejected.

Inspect the individual request for `expectedStatus` and `expectedRemainingQuantity`.

Inspect the bulk requests for ticket-level `action: "all_ready"` and `action: "mark_served"`.

Verify preparation changes never overwrite the restaurant line or sibling allocation.

Check remaining-quantity progress with partial withdrawals and mixed terminal states.

Verify paid tickets leave on bump or final service and unpaid bills remain available for settlement after service.

Exercise 20 mixed All Ready actions.

Run the Arabic kitchen regression against both ticket-level actions. Preserve localized labels and independent individual-action assertions.

### 17. Realtime reconciliation

Use two authorized kitchen screens, two POS views and the table map. Keep WebSockets enabled. Repeat applicable cases with SSE fallback.

#### Producer and consumer evidence

Record independently:

1. Committed kitchen header count per successful non-empty send.
2. Server creation publication count per batch.
3. Transport deliveries received by each screen.
4. Distinct observed batch IDs per screen.
5. Submitted details read from the stored batch.

Require one committed batch and at most one creation publication, including retries.

On the ordinary successful path, require one creation notification carrying order and batch identities.

Deliver the notification twice. Require one observation and one active card.

Suppress one notification on a healthy connection. Require persisted recovery.

Simulate interruption after commit and before broadcast. Require the committed batch, zero creation publications and one recovered observation per screen.

Send several batches faster than the ordinary refresh debounce. Verify none is lost.

Change a previously observed batch. Require its update to apply without another submission observation.

#### Timing

Use up to 50 concurrent batches on the same local network.

| Scenario | Start | End | Maximum |
|---|---|---|---:|
| Normal send | POS receives confirmation | Active kitchen card appears | 2 s |
| Lost live notification | POS receives confirmation | Reconciliation displays the batch | 20 s |
| Lost send response | Server transaction commits | Active card or qualifying departed identity is observed | 20 s |
| Late commit older than the overlap, alone or with a lost notification or response | Server transaction commits | Active card or qualifying departed identity is observed | 60 s |
| Normal correction | POS receives confirmation | Kitchen reflects withdrawal and remaining work | 2 s |
| Lost correction notification | POS receives confirmation | Kitchen reflects withdrawal and remaining work | 20 s |
| Normal settlement or cancellation | Confirmed settlement or cancellation | Required paid state or departure is visible | 2 s |
| Lost settlement or cancellation notification | Confirmed settlement or cancellation | Required paid state or departure is visible | 20 s |
| Normal table release | Confirmed completion or cancellation | Correct FR-035a status is visible | 2 s |
| Lost table notification | Confirmed completion or cancellation | Correct FR-035a status is visible | 20 s |

Instrument server commit separately from application timestamps for lost-response tests.

Measure payment and restaurant completion separately when completion is interrupted.

#### Pagination and delayed commits

1. Mount the kitchen screen.
2. Load all authorized active tickets and record the returned database server time.
3. Confirm the initialized cursor is `(serverTime - 30 seconds, '')`.
4. Seed changes with equal timestamps and different UUIDs.
5. Seed more than 200 changes.
6. Run the next incremental cycle.
7. Verify the first query starts strictly after `(cursor.updated_at - 30 seconds, '')`.
8. Verify ascending `updated_at`, then ID, with pages of 100.
9. Verify subsequent pages start strictly after the preceding last tuple without another overlap subtraction.
10. Confirm the successful cursor is the last row read and applied.
11. Verify an empty cycle preserves the cursor.
12. Verify departed rows remove work, full retractions remove active work and partial retractions update surviving quantities.
13. Verify duplicate overlap rows produce no second observation.
14. Interrupt a page read. Require visible stale state and safe retry.
15. Reconnect and restore visibility. Require immediate reconciliation.

Use independent local connections under K2 for delayed commits.

**Delayed commit older than overlap**

Stamp an active batch at 18:00:02. Advance the observed cursor through other committed rows to 18:00:45. Commit the delayed transaction at 18:00:50.

Its timestamp is outside the next incremental overlap.

Verify the next full active reload discovers the surviving active batch by 18:01:50. Require one observation.

Record this separate 60-second delayed-transaction result.

**Departure before first display**

Suppress a creation notification at 18:10:01. Settle the previously sent dine-in batch at 18:10:03.

Allow a recovery read at 18:10:15.

Require the batch identity exactly once, with its confirmed departure state. Never recreate an active card.

#### Excessive backlog

Create sufficient changes to reach ten pages.

Verify 100 rows per page and no eleventh incremental request in the cycle.

Require a visible refreshing state, a complete authorized active reload and a cursor reset from the returned server time.

Repeat with a server response lacking a usable boundary.

If the full reload lacks server time, require a visible freshness warning and another full reload. Never advance using the browser clock.

Verify the normal 15-second connected cycle and a complete active refresh at least every 60 seconds.

Refresh selected bill data, outstanding withdrawal notices and authorized table availability even when no new batch is returned.

### 18. Original receipt and reprint

Settle a bill containing two burgers with different modifiers and notes.

Verify original receipt and reprint show accepted order number, type, optional original table and assigned server.

Check each line's name, quantity, accepted unit price, amount, modifiers and notes.

Require KWD 3.000 for the KWD 2.750 burger with KWD 0.250 cheese. No second modifier charge.

Verify KWD 4.500 for the corrected B3 dinner.

Check discount, tax, tender, total and change.

Change menu prices, deactivate a modifier, rename a server and reuse the table.

Reprint. Require unchanged accepted details.

Verify missing optional fields produce no empty labels.

Use stored text containing HTML-sensitive characters. Confirm escaping.

Check `58mm`, `80mm` and `A4` mappings and existing browser receipt behaviour.

Historical receipts without snapshots must preserve original financial records.

### 19. Void counting and valuation

1. Send two teas.
2. Increase the same line by three.
3. Send all three additions.
4. Add one held tea.
5. Reduce the total quantity from six to one.

Require one held removal, three withdrawn from batch 2 and one from batch 1.

Require four submitted units withdrawn, one affected restaurant line, one correction ID, two allocation rows and KWD 1.000 total withdrawal value.

Verify the surviving unit retains its preparation status.

Cancel a bill containing several submitted lines. Count each affected line once.

Exclude held-only removals.

Verify price-change evidence from section 7 and the KWD 3.250 withdrawal snapshot.

Acknowledgement, replacement submission and retry must leave quantities and financial evidence unchanged.

### 20. Shift-close and daily void reporting

Use independent fresh fixtures for the following cases.

**SC-013**

- Cashier A withdraws one KWD 0.250 tea during opening A.
- Cashier B withdraws one KWD 3.000 burger during opening B.
- The authorized waiter without an opening performs the KWD 1.000 multi-batch withdrawal from section 19.

Verify:

| Summary | Count | Value |
|---|---:|---:|
| Opening A, Cashier A | 1 | KWD 0.250 |
| Opening B, Cashier B | 1 | KWD 3.000 |
| Daily, Cashier A | 1 | KWD 0.250 |
| Daily, Cashier B | 1 | KWD 3.000 |
| Daily, Waiter | 1 | KWD 1.000 |
| Daily total | 3 | KWD 4.250 |

The waiter appears in neither shift-close summary.

Verify KWD 0.000 difference against the withdrawal evidence.

**Changed-price valuation**

Use the separate fixture from section 7.

The actor has one KWD 3.250 burger withdrawal and one KWD 0.250 tea withdrawal.

Verify one row for that actor in each applicable summary, count 2 and KWD 3.500.

Verify the price change from KWD 3.000 to KWD 3.250 appears in the activity log with actor and time.

Verify neither summary contains an individual price-change row or extra count.

**Opening selection**

Give an actor an eligible A1 opening and a more recent A2 opening.

Withdraw on an A1 bill. Require A1 attribution.

Repeat without the matching A1 opening. Require null attribution and daily-only membership.

Verify the original server, eventual payer and order creator cannot change attribution.

### 21. Report audience and day boundary

Verify opening preview and final close with:

- The shift owner.
- A same-branch colleague with opening-detail access.
- A manager or owner with `createSales`.
- A user with `manageSales` but no applicable close authority.
- A register mismatch.
- A user outside the branch.
- A user in another tenant.

The colleague receives the same withdrawal information as the existing visible cash detail. The colleague cannot close through detail access alone.

Verify the opening list's existing colleague restriction.

Verify daily-summary `managePOS` and `resolveBranchFilter`.

Test immediately before, at and after the existing server-local start and end timestamps.

Exercise an overnight shift, different tenant display time, cancelled closing entry and reclose.

Require daily membership by `voided_at`, including actors without openings.

Use the opening lock to race a withdrawal and final close. Verify both possible serial outcomes.

Preserve existing trade, cash, payment, variance and accounting totals.

Verify a failed aggregate read appears as unavailable. A successful empty aggregate displays zero.

Check the daily print presentation.

### 22. Tenant, branch and permission isolation

Use two tenants, restricted application roles and distinct branches.

Attempt foreign or mismatched references for:

- Orders, tables and restaurant lines.
- Kitchen batches, allocations and notices.
- Items, modifier groups, modifier associations and modifiers.
- Tax templates, components and accounts.
- Customers, openings, registers, warehouses and staff.
- Sales, sale items, performer shares and recovery IDs.
- Receipt, reporting and reconciliation reads.

Verify unauthorized users cannot discover records through counts, filters, running bills, error details or replay.

Test actions with `createSales` alone and restaurant management without unrelated financial authority.

Revoke a kitchen user's permission while WebSocket delivery is active. Repeat with branch loss and membership loss.

Repeat using SSE.

Require zero subsequent unauthorized event identities, detail responses, paid markers or service information.

Confirm authorized devices continue receiving updates.

## B14 — table map with WebSockets enabled

Open two company-authorized table views. Confirm live WebSocket connections.

1. Select T7 without adding anything. Verify no occupancy.
2. Save the first item. Verify both views show occupancy.
3. Send the bill.
4. Complete payment and restaurant completion.
5. Verify both maps show the FR-035a release status.
6. Repeat with Orders completion.
7. Repeat with cancellation and final-item removal.
8. Interrupt POS completion after payment. Verify both maps retain ownership.
9. Complete against the original sale.
10. Reuse the table and replay the earlier action.

Repeat with a current reservation and without one.

Suppress the table notification while the socket remains healthy.

Require the correct released status within 2 seconds normally and 20 seconds after notification loss.

Verify connected table reconciliation runs even when no kitchen batch changed.

Record remaining B14 failures separately.

## Migration and lifecycle rehearsal

### Migration from the preceding version

Use the test-only journal cutoff.

Seed both tenants before applying the pending migration.

Include:

- A valid historical kitchen association.
- A historical line edited after original submission.
- Empty kitchen headers.
- Empty unassigned historical orders.
- A valid occupied table with a provable running owner.
- Historical completed dine-in work with pending kitchen allocations.
- Historical cancelled work.
- Running legacy takeaway and delivery tickets.
- A legacy paid order awaiting completion against a sale without station snapshots.

Apply pending migration statements inside one outer transaction.

Verify historical submitted quantities, batch numbers and operational baselines remain null.

Verify no visibility backfill and no historical status rewrite.

Complete a valid post-migration send, correction and settlement using the relevant running fixtures.

Verify frozen baselines, retained paid work and both departure paths.

Recover the legacy paid order against its original sale. Verify the frozen allocation predicate preserves qualifying retained work without a new invoice or new sale snapshots.

Verify already completed or cancelled historical work remains hidden.

Repeat permitted linkage predicates and verify unchanged results.

Use separate invalid fixtures for ambiguous associations, conflicting owners, unsafe assigned empty orders and contradictory sale links. Use a valid fixture for duplicate legacy allocations on one line: the migration succeeds and the first use freezes one carrier.

Inject a late failure. Verify complete rollback of schema, indexes, linkage and both tenants' data.

### Tenant deletion

Use a separate two-tenant PGlite database.

The company selected for deletion must have no POS openings and no POS profiles.

Prepare:

- An occupied table linked to a running order.
- A separate completed historical restaurant sale without an opening.
- Linked sale items and performer records.
- Kitchen submissions and served history.
- Submitted-line price activity.
- Acknowledged and outstanding withdrawals with null opening references.
- Independent second-tenant records.

Exercise unchanged `cascadeDeleteTenant` through its supported lifecycle test path.

Verify existing billing locks and unsettled-payment safeguards.

Verify no foreign-key violation, orphaned station data or cross-tenant deletion.

Verify the table pointer clears when its referenced order is removed.

Verify standalone removal of an order with a surviving financial reference cannot commit.

Use a separate isolated FK fixture with an opening to verify `ON DELETE SET NULL` on `restaurant_order_item_voids.pos_opening_entry_id`.

Check the withdrawal's tenant, actor, time, value and daily membership survive.

Do not use that opening fixture for full tenant deletion. Company deletion with POS shifts and profiles belongs to the separate platform ticket.

## Responsive and language matrix

Run every changed screen and modal in both languages.

| Width | English LTR | Arabic RTL | Required checks |
|---:|---|---|---|
| 390 px | Required | Required | No page overflow. 44 × 44 px targets. Tables retain every column, use smaller font and scroll internally. No cards. |
| 820 px | Required | Required | No page overflow. 44 × 44 px targets. Usable dialogs, drawers and controls. |
| 1024 px | Required | Required | Complete cart, kitchen, tables and reporting controls. No clipped actions or page overflow. |
| 1440 px | Required | Required | Full desktop presentation, stable alignment and readable optional details. |

Include POS cart, service selector, table selector, running bills, performer controls, adjustment controls, payment, pending attempts, Orders, kitchen cards, withdrawal notices, delivery, table maps, shift close, daily summary and receipt preview.

Check keyboard navigation, focus return, scrolling, long Arabic text, missing optional fields, visible failures, pending states and touch targets.

Use tenant currency, configured display time and correct direction. Preserve the separate server-time daily membership policy.

## Acceptance record

| Criterion | Sample | Required result |
|---|---|---|
| SC-001 | 60 orders, 30 dine-in, 15 takeaway, 15 delivery | All confirmed sent quantities observed. Zero held quantities displayed. 2 seconds normally. 20 seconds after notification loss or from commit after response loss; 60 seconds from commit for a late commit older than the overlap. Qualifying departed identity counts once. |
| SC-002 | At least 100 non-empty sends, including later batches, plus separately counted empty sends | One persisted batch per non-empty send, zero for each empty send, at most one creation publication and one observation per authorized screen. |
| SC-003 | 30 corrections | Correct withdrawals within 2 seconds normally or 20 seconds after notification loss. No removed active quantities. |
| SC-004 | Every settled dinner bill | Order, cart, sale and receipt agree to KWD 0.000. |
| SC-005 | 20 completed or cancelled multi-batch orders and 20 abandoned selections | Correct departure, retained paid state and FR-035a table release within 2 seconds normally or 20 seconds after lost notification. No empty ticket. |
| SC-006 | 20 mixed All Ready actions | Every eligible success is confirmed. Every deliberate failure is reported. |
| SC-007 | 20 cross-device handovers | Restore accepted bills and settle once without re-entry. |
| SC-008 | 20 interrupted or repeated sends and 10 repeated settlements | Zero duplicate preparation, billable or financial effects. |
| SC-009 | 20 conflicting actions | Zero silent overwrites. Devices converge after reviewed recovery. |
| SC-010 | Every tested original receipt, reprint and kitchen card | Correct accepted instructions and optional service details. |
| SC-011 | Two tenants and separate branch access | Zero unauthorized reads, changes, calculations, replays or live updates. |
| SC-012 | Eight viewport and language combinations | No page overflow. Complete target compliance and smaller-font phone tables with internal scrolling. |
| SC-013 | Two independent cashier openings and one authorized actor without an opening | Each opening reproduces its own withdrawals. Daily summary includes all three. KWD 0.000 difference. |
| SC-014 | Ten failed automatic settlement sends | Zero additional sales, tenders, cash movements or batches. |

## Delivery gates

Run from the repository root containing `package.json`.

### Focused automated checks

Run the applicable suites for the delivery slice.

```text
npx jest --ci --runInBand order-to-kitchen restaurant-order-sale-link qa-shift-restaurant-order
npx jest --ci --runInBand restaurant-bill restaurant-void-summary restaurant-command-intent
npx jest --ci --runInBand allocate-discount tax-exact
npx jest --ci --runInBand sale-idempotency sale-idempotency-rollback checkout-intent split-payment
npx jest --ci --runInBand branch-scope-child-writes branch-scope-round2-regressions branch-scope-strict-404
npx jest --ci --runInBand money-jsonb money-sales qa-shift-close-serialize ShiftCloseModal CartPanel receipt-i18n
npx jest --ci --runInBand branch-delivery company-only-delivery ws-scope delete-tenant-restaurant kitchen-i18n
```

Run real-concurrency tests separately under K2 (constitution 1.1.0) after verifying the disposable local target.

```text
npx jest --ci --runInBand --runTestsByPath src/lib/pos/__tests__/order-to-kitchen-concurrency.pg.test.ts
```

Verify actual execution. A skipped suite supplies no race evidence.

### Browser checks

```text
npx playwright test --list
npx playwright test --list --project=ui-workflows
npx playwright test --project=ui-workflows 09-order-to-kitchen.spec.ts
npx playwright test --project=ui-workflows 10-order-to-kitchen-handover.spec.ts
```

Run the second workflow from PR 2 onward.

Confirm project and test titles match the intended inventory.

### Mandatory gates

```text
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

Require zero lint errors. Record full-suite results and actual test counts. Record an isolated passing rerun for a suite that fails only under load.

### Review evidence

Record findings and disposition from:

- `clean-code-guard`
- `test-guard`
- `docs-guard`
- `waleed-security-reviewer`

Apply K3 (constitution 1.1.0): Codex sol followed by debate by a model outside the implementer's family. Never use M4 when MiniMax implements.

Resolve accepted findings and repeat affected suites and gates.

Observe the three-round local limit. A fourth requires owner approval.

The lead commits. The PM requests GitHub Codex review and merges after findings and CI are resolved.

Ops performs the prescribed read-only post-merge checks.

Keep complete restaurant pilot G3 rehearsal separate from station 5.0 acceptance.
