# Validation guide — Station 5.0

Run after implementation in an isolated local environment.

Never use a shared or production database. Do not use production orders, credentials or customer data.

The [specification](spec.md), [data model](data-model.md) and [contracts](contracts/) define the expected results.

## Setup

1. Confirm the owner has resolved K1, K2 and K3 in [plan.md](plan.md#complexity-tracking).
2. Confirm the integration base contains the actual merged B9 writer, drawer tracked-product stock and GL parity fix, passing comparison test and linked-sale tip recovery fix. Record the revision and accepted tender contract.
3. Record the PM-assigned migration number and preceding journal entry.
4. Install repository dependencies with `npm ci` in the isolated implementation checkout if necessary.
5. Use `createMigratedPglite` and `pgliteAsPool` from `src/lib/db/test-support/replay-migrations.ts` for automated persistence tests.
6. Prepare isolated disposable PostgreSQL 18 on the local machine for browser rehearsal. Verify the host, port and database name without printing connection strings or secrets.
7. Under K2, use a separate disposable local PostgreSQL target for dedicated `*.pg.test.ts` real-concurrency suites. Follow `src/lib/pos/__tests__/shift-cash-concurrency.pg.test.ts`. Configure `TEST_PG_URL` through the approved local test environment. Confirm its target before use.
8. Use the repository's normal two-role configuration. Ensure the restricted `app_user` and tenant transaction settings exercise RLS.
9. Use the approved local startup migration and fixture process. Do not hand-apply station SQL.
10. Follow the setup and menu configuration in the [readiness walkthrough](../../docs/pospay/RESTAURANT_PILOT_READINESS.md).
11. Start the custom server with `npm run dev` after verifying the disposable target. `npm run dev:next` alone does not provide the custom WebSocket server.
12. Allow local WebSockets. Confirm an established connection in the browser network panel.
13. Open separate contexts for two cashiers, two kitchen displays and unauthorized users.

### Browser workflow discovery

`playwright.config.ts` defines the `ui-workflows` project under `e2e/tests/ui-workflows/`.

Its filename pattern requires two digits and a hyphen before the descriptive name.

Use:

- `e2e/tests/ui-workflows/09-order-to-kitchen.spec.ts`
- `e2e/tests/ui-workflows/10-order-to-kitchen-handover.spec.ts`

Run:

```text
npx playwright test --list --project=ui-workflows
```

Confirm the inventory includes `09-order-to-kitchen.spec.ts` in PR 1. Confirm both filenames and their expected test titles from PR 2 onward.

Also verify both appear under `ui-workflows` in the complete inventory:

```text
npx playwright test --list
```

An empty inventory or missing workflow is a failed verification.

Run the discovered workflows against the verified disposable application target.

## Fixture

Create tenant A with branches A1 and A2. Create tenant B with separate users, branches, orders and menu records.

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

Set KWD and Kuwait display time. Include a fixture where the company's display time differs from server time.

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

Run each scenario when its implementing slice exists. Capture all B1–B7 original failures before shared production changes.

| Slice | Executable checks |
|---|---|
| PR 1 | Setup, Fixture, Automated regression baseline, sections 1–7, 9–15, individual-action checks in section 16 steps 1–7, section 19 and applicable section 22 cases. Run migration, lifecycle, financial parity and PR 1 responsive checks. |
| PR 2 | Repeat applicable PR 1 checks. Add picker and handover steps in sections 3–4, 7–10 and 15. Run sections 8, 14, 17 and applicable section 22 cases. Run B14 with working WebSockets. |
| PR 3 | Run the complete guide, including sections 16, 18, 20 and 21, partial All Ready recovery and every SC-001–014 sample. |

### PR 1 exclusions

The following steps require later UI work.

- Section 3 steps 4–6. Keep the original bill attached and assign T1 directly after the missing-table assertions.
- Section 4 step 3 and the equivalent delivery reload. Settle attached bills directly.
- Section 7 step 5 and performer restoration on another device. Verify stored financial state through authorized detail and settlement.
- All of section 8.
- Section 9 steps 4–6. Test Hold, shortcuts and detached checkout on the attached bill. Test the saved order through existing detail.
- Section 10 step 3. Complete the existing closed order from Orders.
- Section 14 step 5, which requires PR 3 bulk actions. Defer the two-bill picker exercise in step 7 to PR 2.
- Section 15's cross-device picker recovery. Exercise recovery through the existing Orders drawer and confirmed sale link.
- Section 16 steps 8–14 for new bulk actions and final presentation. PR 1 still verifies individual transition protection, served departure and paid bump.
- Final receipt instruction rendering and reprint presentation in section 18. Verify stored snapshots directly in PR 1.
- The PR 2 reconciliation cursor and B14 browser assertions.
- The PR 3 report displays. Verify underlying withdrawal records and values in PR 1.

These exclusions do not defer financial parity, linked-tip recovery, exact tax calculation, automatic submission, rollback, paid guards, legacy checkout replay, snapshot persistence, event authorization, individual kitchen safety or Q1 visibility.

PR 2 excludes section 14 step 5 and the PR 3 kitchen bulk-action assertions. It has no separate payments gate.

## Automated regression baseline

Capture every B1–B7 executable regression against the verified unchanged integration base during PR 1 Phase 1.

T003 records observations only. It cannot establish a regression failure.

Record each test path, case, original failing assertion and later passing result. Keep later-slice red evidence with its brief until the implementing slice incorporates the tests.

Never weaken, skip or delete a regression to make an intermediate delivery pass.

| Finding | Pre-fix failure | Expected result |
|---|---|---|
| B1 | Adding an item immediately starts kitchen work. Send produces only a toast. | Zero kitchen allocations before send. One complete batch afterwards. |
| B2 | Pre-table, takeaway and delivery additions can remain outside a restaurant order. | Every service type persists before submission. |
| B3 | Removing a tea leaves the saved bill at KWD 4.750. | Confirmed bill becomes KWD 4.500. One tea is withdrawn. |
| B4 | Selection occupies an empty table. Completion and cancellation can leave work active. | No empty occupancy. Q1 departure, cancellation and FR-035a release are correct. |
| B5 | Pending-to-ready returns 400 while All Ready reports success. | Server performs permitted steps and reports failures. |
| B6 | Kitchen and receipt omit preparation and service details. | Accepted instructions and service snapshots survive reprint. |
| B7 | Occupied tables are disabled and a second POS cannot restore the bill. | Authorized devices resume the same order. |

Also reproduce:

- Generic Hold and Recall detaching a restaurant order.
- Catalogue repricing of accepted lines.
- Floating restaurant discount allocation and client-derived tax persistence.
- Monetary conversion through the existing tax-helper result shapes.
- Ambiguous instruction changes on mixed quantities.
- Status-only preparation updates against withdrawn work.
- Unchecked propagation from kitchen allocation status to the restaurant line.

Use PGlite for persistence, isolation, legacy data and rollback. Use independent local PostgreSQL connections only for real-concurrency verification under K2.

## Dinner service walkthrough

### 1. Abandoned selection and initial order

1. Open the POS and kitchen in separate contexts.
2. Select T7 and leave without adding an item.
3. Verify T7 remains available and no restaurant order exists.
4. Repeat with a reserved table. Preserve its existing status and reservation.
5. Select T7 again. Add Hummus, two Karak Teas and one Beef Burger with Extra cheese.
6. Add the note `Cut in half`.
7. Inspect the POS and Orders drawer.

Require one restaurant order, four billable units, KWD 4.750 and four held units.

Require zero kitchen headers, allocations and creation notifications.

Verify T7 becomes occupied only after the first successful item save.

Repeat with an eligible reserved table. Verify the same claim timing.

Reject an inactive or unavailable table. Preserve input when a claim fails.

While the bill is running, attempt an administrative change to available or reserved status and table deactivation. Require refusal and unchanged ownership.

Verify permitted descriptive and layout edits preserve the owner.

### 2. First and second submissions

1. Press Send to kitchen.
2. Record order ID, batch ID, batch number and version.
3. Inspect both authorized kitchen displays.
4. Press Send again without adding another item.
5. Add Kunafa and Orange Juice.
6. Verify the first batch remains unchanged.
7. Send the additional items.

Require one complete four-unit batch followed by one two-unit batch.

The first batch retains its preparation progress. The second contains Kunafa and Orange Juice only.

The empty send returns a confirmed no-op. Verify no additional batch, notification or misleading success message.

Record exactly one persisted batch per non-empty submission. Count no more than one creation publication per batch, including retries.

### 3. Pre-table dine-in and recovery

1. Start a dine-in bill without a table.
2. Add Kunafa and Orange Juice.
3. Attempt Send, Close for settlement and Pay before assignment.
4. Reload the POS.
5. Open Running bills and select the unassigned bill.
6. Open the same bill on the second company-authorized device.
7. Assign T1 and send.

Require KWD 2.250 before and after assignment.

The bill remains open after refused send, close or payment. Preserve its original order number, line IDs, quantities, prices and instructions.

Repeat with a permitted change to takeaway before submission. Verify one existing order remains and no table is required.

Change away from dine-in on an assigned unsent bill. Verify release through FR-035a.

Attempt to change type or table after submission. Require refusal without losing work.

### 4. Takeaway and paid delivery

1. Select Takeaway and add Grilled Chicken.
2. Verify a saved KWD 3.500 order without a table.
3. Reload and reopen it through Running bills.
4. Send and pay at the counter.
5. Leave preparation pending.
6. Repeat with delivery without address, phone or fee.
7. Repeat with optional delivery details and a nonzero stored fee.

The takeaway and delivery tickets remain visible and paid until bumped or fully served.

Preserve today's delivery-fee arithmetic.

For a paid delivery:

1. Dispatch with a driver name, phone and estimated time.
2. Advance to `in_transit`.
3. Advance to `delivered`.
4. Repeat on a different delivery through `failed`.
5. Verify the existing failed state exposes no subsequent transition.
6. Attempt dispatch, transit and delivery after failure.
7. Attempt a mixed dispatch and fee edit, a table change, cancellation and quantity edit after payment.

Require refusal of terminal progression and financial changes.

Verify the accepted sale, amounts and kitchen state remain unchanged by operational delivery progression.

### 5. Correct a sent bill — B3

Use a fresh KWD 4.750 principal dinner bill.

1. Submit all four units.
2. Remove one tea using a listed reason.
3. Inspect the confirmed cart, saved order, original allocation and outstanding notice.
4. Acknowledge the notice on the second kitchen display.
5. Collect cash KWD 2.000 and card KWD 2.500.
6. Complete and print the sale.
7. Retry restaurant completion against that sale.

Require:

- Original bill KWD 4.750.
- Corrected bill KWD 4.500.
- One withdrawn Karak Tea worth KWD 0.250.
- One remaining tea in the kitchen allocation.
- One sale with two tenders.
- Expected cash increased by KWD 2.000.
- One set of applicable stock and GL effects.
- No withdrawn quantity on the sale or receipt.

Verify the withdrawal notice remains across refresh until acknowledged.

### 6. Mixed quantities and targeted preparation corrections

Use separate fresh bills for each case.

| Action | Expected result |
|---|---|
| Add three held teas and reduce to one | One held unit. No withdrawal. |
| Add two teas, send all and increase to five | Two submitted, three held. |
| Reduce five to three before another send | Two submitted, one held. |
| Add two, send all, add three, send all, add one and reduce six to one | Consume one held unit. Withdraw three from the latest batch and one from the earlier batch. Count one affected line. |
| Change Extra cheese to No onion on submitted work | Withdraw original instructions. Keep replacement held. |
| Change a note on one submitted portion | Retain the accepted price. The replacement waits for submission. |
| Withdraw part of a preparing or ready allocation | Preserve the remaining status. |
| Withdraw a served portion before payment | Preserve served history. Remove its contribution to billing. |
| Remove the last held quantity | End the bill and release through FR-035a without a sale. |
| Remove the last submitted quantity | End the bill, release through FR-035a and preserve the notice until acknowledged. |
| Send after a correction | Submit only outstanding new and corrected quantities. |

For the mixed-line replacement:

1. Add two Extra cheese burgers at KWD 3.000 each.
2. Send all outstanding quantities.
3. Add three more portions to the same accepted line.
4. Verify two submitted and three held portions.
5. Replace one submitted portion with No onion using `affectedQuantity: 1` and `affectedSentQuantity: 1`.
6. Supply a valid withdrawal reason.
7. Read the original and replacement lines.

Require one submitted and three held portions on the original line. Require one held replacement at KWD 2.750.

The corrected total is KWD 14.750. The withdrawal is KWD 3.000.

Send again. Require four newly submitted portions and no duplicate original portion.

Repeat with held-only replacements, note-only changes and performer-bearing service lines.

Reject invalid affected quantities, unavailable selections, missing reasons and unauthorized actors.

### Removal equivalence

Prepare identical orders for DELETE and absolute PUT quantity zero.

Repeat for held-only, submitted and mixed quantities. Include final-line termination.

Compare:

- Billable quantities and totals.
- Original allocation identities.
- Withdrawn quantities and values.
- Reason, actor and opening attribution.
- Preparation statuses and notices.
- Terminal order state.
- Matching-pointer release and reservation-aware table status.
- Sale and financial row counts.
- Idempotent replay.

The two entry points must produce equivalent results.

Negative quantities remain invalid.

### 7. Ring-time prices, header edits and performers

1. Add a burger at KWD 2.750 with Extra cheese at KWD 0.250.
2. Save and send the accepted KWD 3.000 line.
3. Change the catalogue item and modifier prices.
4. Disable the accepted modifier.
5. Reopen the bill on a second authorized device.
6. Settle through POS.
7. Repeat through Orders completion.

The accepted unit price remains KWD 3.000. No duplicate modifier charge appears.

New additions use the current authorized price and active modifier rules.

#### Price audit

1. Submit a burger at KWD 3.000.
2. Change its price through an authorized override to KWD 3.250.
3. Inspect the transactional price-change activity.
4. Withdraw the submitted burger.
5. Repeat the accepted price-change and withdrawal requests.

Require one activity entry with the actual actor, order and line identities, old price KWD 3.000, new price KWD 3.250 and server confirmation time.

Delay a test transaction before the accepted change. Verify the timestamp reflects confirmation after locking.

The price edit alone has no withdrawal count. The subsequent withdrawal is KWD 3.250.

Force the activity insert to fail in an isolated test. Require rollback of the price change.

Reject an unauthorized override.

#### Header edits

1. Assign a customer.
2. Replace that customer with an exempt customer.
3. Save a tip.
4. Apply an authorized fixed discount.
5. Replace it with an authorized percentage discount.
6. On delivery, edit the optional address, phone, notes and fee.
7. Clear permitted optional fields.
8. Reload the confirmed order.
9. Attempt a stale edit and an unauthorized adjustment.

Verify the confirmed header, exact recalculation, version and POS projection after each operation.

Preserve the current delivery-fee treatment. Failed changes leave the previous confirmed state intact.

#### Shared discount helper

Run the dedicated unit suite.

Verify:

- Unequal largest remainders.
- Deterministic input-order ties.
- Zero discount.
- Discount equal to the subtotal.
- Zero-valued lines.
- All-zero lines with zero discount.
- Refusal of positive discount on an all-zero subtotal.
- Refusal of excessive discount.
- KWD at three decimals.
- AED at two decimals.
- Exact share sum and input-order preservation.

#### Exact tax results

Exercise the tax-helper exact-text result path directly.

Verify line bases, component amounts, total tax, exclusive tax, aggregated breakdowns and document totals remain decimal text.

Include mixed inclusive and exclusive components, exemption, no template, zero-valued lines, half-unit rounding and multiple components sharing an account.

Run the unchanged numeric caller regressions.

#### Exact money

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

Repeat through both settlement writers.

#### Performers

Create a service line with shares of 6000 and 4000 basis points.

Save, change an instruction, reopen and settle. Verify the accepted shares and final sale performer rows.

Reject foreign, duplicate and ineligible performers and share totals other than 10000.

### 8. Reopen and race two devices

1. Cashier A opens T7, sends two items and adds a third without sending.
2. Record order number, server, customer, instructions, prices, adjustments and version.
3. Cashier B selects occupied T7.
4. Compare the restored bill.
5. Let A change the bill while B holds an earlier version.
6. Submit a conflicting correction and stale payment from B.
7. Refresh B and review the current bill.
8. Submit outstanding work concurrently from both devices.
9. Settle from B.
10. Inspect A without reloading.

Require one order, one new batch and one sale.

A conflicting action returns current authorized state. Confirmed input is never silently overwritten.

A deliberate switch preserves an unrelated saved bill and its pending attempts.

Repeat with two different pending bills. Ensure exact requests remain associated with their own bill.

Repeat with the scoped cashier using the running-bills picker. Confirm company-only directory access remains unchanged.

Use the dedicated K2 race suite for independent database connection blocking.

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

Require no detached restaurant sale or second payment.

A failed first save cannot be converted into a generic held-sale checkout.

Preserve valid retail Hold, Recall and returns.

### 10. Unpaid close, cancellation and table reuse

1. Close an unpaid table bill from Orders.
2. Verify preparation remains active.
3. Reload and reopen the closed unpaid bill through Running bills.
4. Complete it through the merged B9 tender flow.
5. Repeat on a fresh order with several batches and one earlier withdrawal.
6. Cancel with a configured reason.
7. Start a new order on the released table.
8. Retry completion or cancellation of the former bill.

Require unpaid close to preserve kitchen work and table ownership.

Cancellation retracts only remaining submitted quantities. It creates no sale. Existing notices remain independently accessible.

The former bill's replay cannot affect the newer owner.

For completion, cancellation, final-item removal and pre-send detachment, repeat with:

- A pending reservation for the table and current business date.
- A confirmed reservation for that date.
- No qualifying reservation.
- An expired, cancelled, foreign or other-date reservation.

Require `reserved` in the first two cases and `available` otherwise.

Preserve reservation records.

### 11. Settlement with outstanding quantities — Q1

Run through POS and Orders completion.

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

Verify one automatic batch for every non-empty outstanding set.

Verify departure does not record service.

Verify a legacy order already terminal before migration remains excluded without a visibility write.

Verify bump changes departure once and leaves financial state unchanged.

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

### 13. Financial parity and linked-tip recovery — PR 1 gate

Use the payments lead's merged B9 implementation and fixes (a) and (b).

Obtain the passing payments-owned POS-versus-drawer comparison before station integration.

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
- Accepted tip, loyalty redemption and linked completion result.

Normalize generated document IDs.

Require each financial effect exactly once.

Run the comparison in PGlite before integration and repeat after the restaurant changes.

For linked-tip recovery, include:

- KWD 1.050 containing KWD 0.050 inclusive tax and KWD 0.100 accepted tip.
- Exclusive tax with the same accepted tip.
- Mixed inclusive and exclusive components.
- Loyalty redemption combined with each applicable tax case.
- Fixed and percentage discounts.
- Lost completion responses and repeated recovery.

The first example must preserve the full KWD 0.100 tip.

Under K2, race the two writers on the same closed unpaid bill using dedicated `*.pg.test.ts` cases. Exercise both possible winners.

Recover the losing attempt against the original sale.

Reject PR 1 delivery if either payments-owned fix or the passing comparison is absent.

The restaurant exact-arithmetic regressions must pass independently of generic retail work.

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

Check the original HTTP method, endpoint, exact body, key, actor and bill identity.

Treat legacy records without a method as POST.

The authorized old fingerprint must recover an accepted sale before new-write requirements.

An incompatible uncommitted old restaurant checkout is refused. Preserve the unresolved attempt for review.

Exercise:

- 401 and reauthentication.
- 403 and revoked authorization.
- 409 stale versions.
- 422 changed request under an existing key.
- 503 in-progress attempts.
- Unreadable successful responses.
- Lost outcomes after commit.

Verify zero repeated allocations, withdrawals, price activities, sales, tenders, cash movements or creation publications.

### 15. Paid completion recovery

1. Commit a POS sale.
2. Make the subsequent `runPostSaleSteps` completion fail.
3. Inspect the accepted sale, restaurant order and table.
4. Attempt to edit, cancel or collect payment again.
5. Recover the paid bill through Orders. In PR 2, repeat through the picker on another device.
6. Complete against the verified original sale.
7. Reuse the table.
8. Retry the former completion.

The paid bill remains identifiable and financially immutable.

The table stays occupied until restaurant completion succeeds. Kitchen work already follows Q1.

Require exactly one sale and one set of financial effects.

After completion, restore `reserved` for a qualifying current reservation. Otherwise restore `available`.

The old completion cannot release the new owner.

### 16. Kitchen transitions and partial failure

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

From PR 1, verify:

- A status-only request is refused.
- Missing `expectedStatus` or `expectedRemainingQuantity` is refused.
- A changed quantity returns 409 with fresh authorized state.
- Zero-remaining and departed allocations cannot advance.
- A transition affects only its own kitchen allocation.
- The restaurant line's legacy status is not overwritten.
- A terminal preparation status remains terminal.
- A bump preserves preparation statuses.

For the complete kitchen command implementation, verify pending work passes through preparing before ready.

Ready, served and cancelled allocations retain their existing statuses during All Ready.

A partial result shows confirmed statuses and a localized failed count. It cannot report full success.

A fresh retry targets remaining eligible work only.

Test aggregate precedence:

| Remaining allocations | Aggregate |
|---|---|
| Pending only | `pending` |
| Pending and served | `preparing` |
| Preparing and ready | `preparing` |
| Ready and served | `ready` |
| Served and cancelled | `served` |
| Fully withdrawn or cancelled | `cancelled` |

Verify quantity-weighted progress after partial withdrawals.

### 17. Realtime reconciliation

Use two authorized kitchen screens and two POS contexts.

Establish an active local WebSocket connection before measuring.

1. Submit two batches rapidly enough for ordinary refreshes to be coalesced.
2. Deliver a repeated creation identity for one batch.
3. Verify both distinct identities are consumed exactly once.
4. Suppress one live notification while keeping the socket connected.
5. Observe the scheduled 15-second reconciliation.
6. Submit and immediately settle a dine-in batch before the next active-list refresh.
7. Disconnect one authorized browser. Send and withdraw work elsewhere.
8. Reconnect the browser.
9. Remove branch access or the kitchen action permission while the connection remains active.
10. Repeat authorization checks through SSE fallback.

#### Producer and consumer evidence

Instrument the existing deferred-effects boundary in the isolated test harness.

Count persisted kitchen headers, logical creation publications and successful screen observations separately.

For every successful non-empty submission, require one persisted batch and at most one creation publication.

Require one publication during normal uninterrupted execution.

Suppress deferred effect execution after commit and before broadcast. Require one persisted batch, zero publications and successful recovery by reconciliation.

Replay the original send. Verify it neither creates another batch nor publishes a replacement submission.

Deliver a duplicate notification to both screens. Require one observation per identity on each authorized screen.

#### Timing

Use the supported acceptance workload of up to 50 concurrent batches.

Measure from POS receipt of the confirmed send response to the correct active ticket appearing on the connected kitchen screen on the same local network.

Require at most 2 seconds under normal delivery.

When a live notification is lost while the transport remains connected, require recovery within 20 seconds.

Apply the same measurement to confirmed corrections and the disappearance of affected active quantities.

A dine-in batch that leaves through settlement before the screen shows it counts as delivered when that screen's recovery read returns its identity. Record the identity and recovery time. Never show it again as active preparation.

Verify zero held quantities appear.

#### Pagination and delayed commits

1. Create more than 200 eligible batch changes.
2. Include several updates with the same timestamp.
3. Read pages of 100 ordered by `updated_at`, then `id`.
4. Fail the second page.
5. Restart from the previous completed cursor.
6. Commit a delayed transaction during pagination.
7. Repeat with a transaction held beyond the 30-second overlap.
8. Update a previously submitted ticket through withdrawal, payment and departure.
9. Reconcile again.

Verify the lower overlap, fixed upper boundary and strict keyset continuation.

A failed page cannot advance the completed cursor past unprocessed work.

Use the dedicated local PostgreSQL race suite under K2 for delayed independent transactions.

#### Excessive backlog

Prepare more than 1,000 eligible changes with PGlite fixtures and controlled browser responses.

Verify:

- No cycle requests more than ten incremental pages.
- Every page contains at most 100 rows.
- The screen displays its translated refreshing state.
- A full authorized active-ticket reload occurs.
- Notices and the current bill refresh independently.
- The unfinished scan retains its upper boundary and continuation tuple.
- Later cycles recover remaining identities, including departed batches.
- Duplicate observations and repeated submissions remain zero.

Exercise this fallback separately from the 50-concurrent-batch timing sample.

### 18. Original receipt and reprint

1. Assign a named server to T7.
2. Add two burgers with different modifiers and preparation notes.
3. Include `<`, `>`, `&` and quotation marks in a note.
4. Send, settle and print.
5. Reassign the table, rename the server and change menu data.
6. Reprint the original sale.
7. Repeat for takeaway without optional service details.

Verify the kitchen card shows the order number, service type, batch, optional table, assigned server and distinct instructions.

Verify both receipts preserve the accepted sale details.

The Extra cheese burger remains KWD 3.000 with its modifier displayed once as information.

Verify escaped content, quantities, unit prices, line totals, discount, tax, total, payment methods, change and invoice number.

Check 58mm, 80mm and A4 mappings in both languages.

A missing table or assigned server must produce no blank label.

A failed sale-detail read must display a localized failure without printing an unrelated cart.

### 19. Void counting and valuation

| Correction | Submitted quantity withdrawn | Count | Value |
|---|---:|---:|---:|
| One tea | 1 | 1 | KWD 0.250 |
| One burger with Extra cheese | 1 | 1 | KWD 3.000 |
| Four teas from two batches on the same line | 4 | 1 | KWD 1.000 |
| Remove two held teas | 0 | 0 | KWD 0.000 |

Require one count per original order line per correction.

A cancellation affecting several original lines counts each separately.

Apply a header discount and tax. Verify withdrawal valuation still uses the accepted modifier-inclusive unit price before those adjustments.

Repeat with the authorized KWD 3.000 to KWD 3.250 price change. Verify withdrawal value KWD 3.250.

Verify acknowledgements and retries do not change the count or value.

Check the original actor and bill-branch opening attribution.

### 20. Shift-close and daily void reporting

Use one reporting day and separate qualifying bills.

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

Verify KWD 0.000 difference.

Verify the waiter has no opening stamp and appears only in the daily report.

Repeat with a controlled fixture containing the same actor's openings in A1 and A2. Make the A2 opening newer. Withdraw against an A1 bill. Verify the A1 opening receives the withdrawal.

Remove the matching A1 opening in a separate fixture. Verify a remaining A2 opening cannot receive the withdrawal.

Check deterministic selection of the latest matching opening where applicable.

Verify identical display names remain separate user identities.

Verify no withdrawal changes expected cash, sales, tender totals, variance, stock or GL.

Exercise cancellation and reclose. Ensure no duplicate withdrawal membership.

Use a K2 concurrency case for withdrawal racing shift close. Verify that the final close either includes the already committed withdrawal or the later withdrawal observes the closed opening.

### 21. Report audience and day boundary

| Actor | Expected access |
|---|---|
| Opening holder with `createSales` | View and close an eligible own opening. |
| Same-branch colleague without `manageSales` | Cannot list colleagues' openings. Existing authorized direct opening detail includes the withdrawal section. Cannot close a colleague's opening. |
| User with `manageSales` only | May list authorized colleague openings. Does not automatically receive close authority. |
| Manager or owner with `createSales` | May close an eligible visible opening under current register and accounting rules. |
| User without `managePOS` | Daily summary remains forbidden. |
| Other branch or tenant | No hidden opening, actor or value. |

Reject a mismatched register and an already closed opening.

Use the daily endpoint's existing server-local inclusive day bounds.

Create withdrawals:

- One millisecond before the start.
- Exactly at the start.
- During the selected day.
- Exactly at the end.
- One millisecond after the end.

Verify inclusion at both endpoints and exclusion outside them.

Repeat with an overnight shift and a company time zone different from server time.

Verify the daily trade population is unchanged. The withdrawal section includes qualifying facts regardless of clearing, settlement or closing-row existence.

Verify an aggregate error is visible and never shown as zero.

Preserve user-entered cash counts while refreshing the preview.

### 22. Tenant, branch and permission isolation

Repeat every tenant-data mutation using restricted-role PGlite fixtures with tenants A and B and separate branches A1 and A2.

| Surface | Required checks |
|---|---|
| Creation | Reject foreign tables, customers, openings, staff, items and modifiers. |
| Reservations | A foreign reservation cannot change release status. |
| Table administration | Conceal foreign tables. Refuse conflicting changes to an occupied table. |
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
| Shift attribution | Never attach an A1 withdrawal to an A2 opening. |
| Settlement | Refuse foreign order, opening, performer and sale links. |
| Receipt | No foreign receipt or accepted service snapshot. |
| Reports | No foreign user, count, opening or value. |
| Realtime | No unauthorized WebSocket, SSE or reconciliation delivery. |
| Replay | Refuse recorded results after membership or applicable authority is revoked. |

Verify concealment for missing and inaccessible resources.

Check authorized delivery with the connection still open after membership, permission or branch access changes.

## B14 — table map with WebSockets enabled

Use company-level users with an established WebSocket connection.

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

Require both maps to show the matching released status within 2 seconds of completion or cancellation.

Verify `reserved` with a pending or confirmed reservation for the current business date. Verify `available` without one.

Repeat with a new owner installed before an old completion retry. Preserve the new owner.

Record WebSocket connection evidence separately from fallback polling.

## Migration and lifecycle rehearsal

### Migration from the preceding version

Use `src/lib/db/test-support/replay-migrations.ts` with the test-only migration cutoff.

1. Create the predecessor schema.
2. Seed tenants A and B.
3. Populate valid legacy restaurant and kitchen associations.
4. Apply pending journal statements inside one outer transaction.
5. Verify indexes, foreign keys, RLS and bounded linkage updates.
6. Repeat eligible linkage predicates.
7. Verify unchanged financial records and historical kitchen facts.

| Legacy fixture | Expected result |
|---|---|
| One valid kitchen association | Preserve linkage. Verified submitted quantity remains null. |
| Edited restaurant quantity | Use linked quantity as an operational baseline only. |
| Edited instructions | Preserve available data without inventing original instructions. |
| Later change to a running legacy line | Freeze the pre-change baseline. Submit only genuinely new work. |
| Pending legacy dine-in work on an already completed order | Exclude through the active query without a visibility write. |
| Legacy cancelled order | Exclude from active work. Preserve history. |
| Running legacy takeaway settled after migration | Remain paid and active until bump or completed preparation. |
| Running legacy delivery settled after migration | Apply the same paid retention rule. |
| Running legacy dine-in settled after migration | Depart earlier work. Keep any automatic settlement batch. |
| Empty legacy kitchen header | Exclude from active work and new-submission observations. |
| Empty unassigned legacy restaurant order | Exclude from running-bill recovery. Establish no ownership. |
| Assigned empty legacy restaurant order blocking ownership enforcement | Fail migration safely. Preserve all original records. |
| Occupied table with one provable non-empty running owner | Establish a missing pointer safely. |
| Ambiguous ownership, duplicate allocation or mismatched ancestry | Abort migration without changing business data. |
| Contradictory sale links | Abort without selecting a surviving financial record. |

Inject a later migration failure.

Verify rollback of new columns, indexes, policies, constraints, foreign-key changes and ownership linkage for both tenants.

Verify the ordinary full-journal helper remains usable.

No real production data cleanup is authorized.

### Tenant deletion

Use the two-tenant PGlite lifecycle fixture.

1. Create an occupied table and current order pointer.
2. Create a separate completed order with linked sale and sale items.
3. Include submitted work, performers, price-change activity, attributed withdrawals and acknowledged and outstanding notices.
4. Create equivalent independent records for tenant B.
5. Exercise the unchanged protected `cascadeDeleteTenant` operation for tenant A.
6. Verify its established subscription, tenant and gateway-payment protections.
7. Verify the table's `ON DELETE SET NULL` action and owned child cascades.
8. Verify deferred financial references pass at completion of the existing deletion transaction.
9. Verify no orphaned station records or foreign-key failures remain.
10. Verify tenant B's orders, reservations, tables, kitchen history, sales and reports remain unchanged.

Separately attempt deletion of a referenced restaurant parent without removing its financial sale. Require the deferred check to reject the orphan at transaction completion.

Do not modify the privileged deletion implementation.

## Responsive and language matrix

Run the discovered Playwright workflows and inspect every changed screen.

| Width | Arabic RTL | English LTR | Required table and target behaviour |
|---|---|---|---|
| 390 px | Required | Required | Every column retained. Smaller font than larger screens. Horizontal scrolling inside the table box only. No cards. Targets at least 44 × 44 px. |
| 820 px | Required | Required | No page overflow. Preserve semantic tables and internally contain overflow. Targets at least 44 × 44 px. |
| 1024 px | Required | Required | No page overflow. Check cart and payment controls at 1024 × 768. |
| 1440 px | Required | Required | Complete desktop layout and readable tables. |

Cover:

- Restaurant POS cart and payment.
- Table and order-type selection.
- Modifier, note and performer controls.
- Running bills and conflict recovery.
- Orders drawer and cancellation reason modal.
- Kitchen tickets, withdrawals, preparation and refreshing state.
- Delivery operations and both table maps.
- Shift Close and daily summary.
- Original receipt and reprint.

Measure target dimensions and page overflow.

Check phone table column count and computed font size against the larger-screen version. Verify horizontal overflow remains inside the table container.

Check long Arabic and English labels, quantities, errors, focus restoration, keyboard interaction, RTL order, Latin digits, Gregorian dates and tenant date, clock and time-zone settings.

## Acceptance record

Record the fixture revision, implementation revision, language, viewport, actors, order IDs, batch IDs, timestamps, expected result, actual result and any failure.

Keep publication evidence separate from consumer observation evidence.

| Criterion | Minimum run | Required result |
|---|---|---|
| SC-001 | 60 orders, 30 dine-in, 15 takeaway and 15 delivery. Up to 50 concurrent batches. | All active confirmed quantities appear within 2 seconds on the connected local network. Lost notifications recover within 20 seconds. A promptly settled dine-in batch counts when its recovery read returns its identity. Zero held quantities appear. |
| SC-002 | At least 100 successful sends including second and third batches | Exactly one persisted batch per send. At most one creation publication per batch. Each authorized kitchen screen observes each identity once under duplicate, missing and recovered delivery. |
| SC-003 | 30 corrections covering removals, reductions, increases, modifier replacements and note changes | Every affected submitted quantity withdrawn within 2 seconds, or 20 seconds with a deliberately lost notification. Zero removed active work remains. |
| SC-004 | Every settled dinner bill | Cart, order, sale and receipt differ by KWD 0.000. No voided quantities are charged. |
| SC-005 | 20 completed or cancelled multi-batch orders and 20 abandoned selections | Within 2 seconds, cancelled work and earlier dine-in work leave. Paid off-premises work and automatic settlement batches remain until bump or completed preparation. Tables release through FR-035a within 2 seconds of completion or cancellation. No abandoned ticket remains. |
| SC-006 | 20 mixed All Ready actions | Every eligible success is confirmed. Every deliberate failure is reported. |
| SC-007 | 20 cross-device handovers | Restore correct accepted bills and settle once without re-entry. |
| SC-008 | 20 interrupted or repeated sends and 10 repeated settlements | Zero duplicate preparation, billable or financial effects. |
| SC-009 | 20 conflicting actions | Zero silent overwrites. Devices converge after reviewed recovery. |
| SC-010 | Every tested original receipt, reprint and kitchen card | Correct accepted instructions and optional service details. |
| SC-011 | Two tenants and separate branch access | Zero unauthorized reads, changes, calculations, replays or live updates. |
| SC-012 | Eight viewport and language combinations | No page overflow. Full target compliance. Complete smaller-font phone tables with internal scrolling. |
| SC-013 | Two cashiers with independent personal openings and one authorized waiter without an opening | Each opening reproduces its own actor's records. Daily summary includes all three users. KWD 0.000 difference. |
| SC-014 | Ten failed automatic settlement submissions | Zero new sales, tenders, cash movements or kitchen batches. |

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
npx jest --ci --runInBand branch-delivery company-only-delivery ws-scope delete-tenant-restaurant
```

Run the K2 real-concurrency tests separately after verifying the disposable local database target.

```text
npx jest --ci --runInBand --runTestsByPath src/lib/pos/__tests__/order-to-kitchen-concurrency.pg.test.ts
```

Verify the concurrency cases executed. A skipped suite supplies no race evidence.

### Browser checks

```text
npx playwright test --list
npx playwright test --list --project=ui-workflows
npx playwright test --project=ui-workflows 09-order-to-kitchen.spec.ts
npx playwright test --project=ui-workflows 10-order-to-kitchen-handover.spec.ts
```

Run the second workflow from PR 2 onward.

Confirm the project and test titles match the intended inventory.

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

Apply the owner's K3 resolution for heavy review. The interim route is Codex sol followed by debate by a model outside the implementer's family. Never use M4 when MiniMax implements.

Resolve accepted findings and repeat affected suites and gates.

Observe the three-round local limit. A fourth round requires the owner's approval.

The lead commits. The PM requests GitHub Codex review and merges after findings and CI are resolved.

Ops performs the prescribed read-only post-merge checks.

Keep the complete restaurant pilot G3 rehearsal separate from station 5.0 acceptance.
