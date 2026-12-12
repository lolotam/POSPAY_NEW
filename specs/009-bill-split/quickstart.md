# Validation guide: Restaurant bill split

Run after station 5.1 implementation on an isolated local checkout.

**Never use a shared or production database.** Use synthetic tenants, users, menu items, balances and payment references. Never operate a real payment terminal or live payment provider.

The [specification](spec.md), [data model](data-model.md), [split contract](contracts/bill-split.md) and [settlement contract](contracts/settlement-and-returns.md) define the expected results.

## 1. Prerequisites

1. Confirm the owner answers to Q1, Q4 and Q5 are recorded. The scenarios below use working default A.
2. Confirm station 5.0 has merged with B9, the stock and GL comparison, and linked-tip recovery.
3. Confirm the applicable B8 behaviour.
4. Confirm the shared `postIfEnabled` dependency and applicable posting decision.
5. Record the implementation revision, PM-assigned migration number and preceding journal entry.
6. Install dependencies with `npm ci` in the isolated checkout if needed.
7. Prepare disposable local PostgreSQL 18 for browser rehearsal.
8. Prepare a separate disposable local PostgreSQL target for K2 races.
9. Verify the effective database host, port and database name without displaying credentials or connection strings.
10. Verify every browser base URL and E2E target points to the local environment.
11. Use restricted `app_user` access through normal tenant and branch settings.

Stop if any effective target is shared, remote production or uncertain.

## 2. Local setup

Use the repository's normal local configuration.

Follow `CLAUDE.md` for the database login role and `app_user` membership. On a fresh disposable instance, provision `app_user` as a `NOLOGIN` role before applying migrations.

Use the journaled migration process.

```text
npm run validate:migrations
npm run db:migrate
npm run db:seed-system-defaults
```

Where a fresh local administrator is required, use the approved local-only administrator setup and `npm run db:seed-admin`. Keep its credentials outside the repository.

Do not hand-apply the station migration or use `db:push` as its substitute.

Start the custom development server:

```text
npm run dev
```

Use the local tenant subdomains. Verify the browser has an established WebSocket connection.

Prepare independent browser contexts for two cashiers, a manager, the kitchen display and users outside the permitted scope.

## 3. Fixtures

Create two synthetic restaurant tenants, A and B.

| Fixture | Required setup |
|---|---|
| Branches | A1, A2, B1 and B2. |
| Cashier 1 | A1, effective restaurant management and checkout permission, personal opening and register. |
| Cashier 2 | A1, same permissions, separate device and opening. |
| Manager | A1, restaurant, checkout, `manageSales`, return and report authority. |
| Restricted operator | A1, checkout permission without restaurant management. |
| Restaurant-only operator | A1, restaurant permission without checkout. |
| Other branch | A2-only operator. |
| Other tenant | B1-only operator. |
| Kitchen | Authorized A1 kitchen user and separate unauthorized branch context. |
| Tables | T7, an available second table and a table with an applicable reservation. |
| Currency | KWD primary. Prepare BHD, OMR, SAR, AED and QAR fixtures for automated coverage. |
| Payments | Cash, card, KNET and other eligible methods. Synthetic gift card, loyalty program, store credit and customer receivable. |
| Stock | One tracked product with known stock and cost. One recipe with known ingredient quantities. |
| Accounting | Valid local accounts and settings. Exercise enabled and disabled posting cases separately. |

Set the opening cash for Cashier 1 to KWD 20.000.

Prepare the following menu.

| Item | Price | Quantity |
|---|---:|---:|
| Burger | 3.000 | 1 |
| Salad | 1.500 | 1 |
| Tea | 0.250 | 3 |
| Shared dish | 10.000 | 1 |
| Free item | 0.000 | 1 |

Prepare two otherwise identical burgers with different modifiers and preparation notes.

Record initial customer balances, points, gift-card balances, stock, invoice counters, payment rows and accounting evidence.

## 4. Automated discovery

Verify the implementation's browser workflow is discovered.

```text
npx playwright test --list --project=ui-workflows
```

Use a filename matching the project's two-digit workflow convention under `e2e/tests/ui-workflows/`.

Confirm the inventory includes the bill-split scenarios. A missing workflow is a failed check.

Use the proposed test naming convention for focused runs after the files exist.

```text
npx jest --ci --runInBand restaurant-bill-split
npx jest --ci --runInBand restaurant-bill checkout-intent split-payment
npx jest --ci --runInBand return-amount shift-drawer-cash
npx jest --ci --runInBand sale-idempotency receipt-i18n
```

Confirm each command discovers the intended tests. Record any changes to final file names.

Use migrated PGlite for all ordinary persistence tests.

## 5. Item split

1. Open T7 and ring the burger, salad and three teas.
2. Confirm the saved original total is KWD 5.250.
3. Send the burger and one tea under station 5.0's applicable service workflow. Add the remaining items afterward if needed to create a partly submitted bill.
4. Record the original line IDs and kitchen allocations.
5. Open Split bill.
6. Move the salad and two teas to part 2.
7. Review the preview.

Expected:

| Part | Items | Amount |
|---|---|---:|
| 1 | Burger and one tea | 3.250 |
| 2 | Salad and two teas | 2.000 |
| Combined | Original items | 5.250 |

Confirm the split.

Verify one restaurant order, two parts, correct source references and unchanged kitchen allocations.

Verify no invoice, payment, loyalty movement, stock deduction or GL entry has been created.

Reopen the same table on Cashier 2. Verify both devices show identical amounts.

Repeat with different burger modifiers and notes. Verify each selected source retains its own instructions.

Attempt missing, duplicate, excessive, unrelated and voided quantities. Verify every invalid allocation is refused without replacing the last confirmed split.

## 6. Separate invoices and kitchen integrity

1. Pay part 2 first using KWD 2.000 card.
2. Confirm exactly one original invoice appears.
3. Verify part 1 remains KWD 3.250 and T7 stays occupied.
4. Inspect kitchen work.
5. Verify the first settlement submitted all outstanding quantities once.
6. Verify earlier batches remain visible according to their existing preparation state.
7. Pay part 1 using KWD 1.000 cash and KWD 2.250 card.
8. Confirm its independent invoice contains both tenders.
9. Verify final completion and table release.

Expected:

- One original restaurant order.
- Two original sales.
- No additional whole-bill sale.
- No duplicate kitchen submission.
- Earlier dine-in batches depart without being marked served.
- The automatic settlement batch retains its station 5.0 visibility until bump or full service.
- Original product stock and recipe effects occur once under their respective writers.
- No duplicate posting.

Repeat with Orders as the first settlement entry point. Repeat with POS as the last entry point.

Repeat with all items submitted before splitting. Expect no new kitchen batch.

Run an ordinary unsplit checkout with multiple tenders. Expect one invoice under station 5.0.

## 7. Equal division

1. Ring one KWD 10.000 shared dish.
2. Divide it into three equal parts.
3. Confirm the allocation.
4. Reopen on the second device.
5. Settle in the order 3, 2, 1.

Expected amounts:

| Part | Exact share | KWD |
|---|---|---:|
| 1 | 1/3 | 3.334 |
| 2 | 1/3 | 3.333 |
| 3 | 1/3 | 3.333 |

Verify:

- The combined exact quantity is one.
- The combined inventory posting quantity is one.
- The combined allocated cost equals the accepted source cost.
- Every invoice identifies its financial share.
- The first part keeps the extra fils regardless of payment order.

Repeat with AED 10.00. Expect 3.34, 3.33 and 3.33.

Divide KWD 0.002 among three guests. Expect a refusal explaining the insufficient minor units.

Divide KWD 0.003 among three guests. Expect KWD 0.001 each.

Use three separate one-minor-unit payable contributions. Expect one unit per part. This checks the continuous remainder cursor.

## 8. Discounts, tax and tips

Create two items worth KWD 6.000 and KWD 4.000.

Apply:

- Header discount KWD 1.000.
- Exclusive 5% tax on both discounted items.
- Original tip KWD 0.500.

Split by item.

| Component | Part 1 | Part 2 |
|---|---:|---:|
| Gross | 6.000 | 4.000 |
| Discount | 0.600 | 0.400 |
| Tax | 0.270 | 0.180 |
| Original tip | 0.300 | 0.200 |
| Total | 5.970 | 3.980 |

Add KWD 0.100 to part 2 during payment. Verify its invoice is KWD 4.080. Part 1 remains KWD 5.970.

Repeat with:

- Fixed and percentage header discounts.
- One taxable and one exempt item.
- A tax-exempt customer.
- An included-tax line divided between parts.
- Multiple included and exclusive components.
- KWD 0.001 discount across three equally eligible lines.
- A shared line with a full discount.
- Zero discounted subtotals and positive original tip.
- Free items only.

Change display order. Verify stable source-line remainder assignment.

Compare gross, each discount, each tax component, original tip and total against the accepted bill.

Verify included tax is never added twice.

Explicitly settle a non-empty zero-value part. Verify one invoice and receipt, no tender and no drawer movement.

Verify an entirely free item split works. Equal division of an entirely free bill must fail.

## 9. Editing, undo and manager redistribution

1. Confirm a three-part bill.
2. Move an available quantity before settlement.
3. Change the part count and switch modes.
4. Undo the split.
5. Compare the restored order with its original state.

Verify identical accepted items, prices, discounts, customer, server, table and kitchen history.

Verify no financial movements and a complete audit history.

Confirm a new three-way split of KWD 10.000.

Settle part 1 at KWD 3.334.

Attempt:

- Ordinary item editing.
- Price, customer, original tip or discount editing.
- Undo.
- Whole-order cancellation.
- Whole-bill payment.
- Table or bill merging.
- Direct invoice void.

Expect refusal.

Under Q4 working default A:

1. Attempt unpaid merge as a cashier without `manageSales`. Expect refusal.
2. Merge as an authorized manager.
3. Verify the remaining amount is KWD 6.666.
4. Re-split the remainder equally.
5. Verify KWD 3.333 and KWD 3.333.
6. Verify the original paid invoice, quantity fractions and receipt remain unchanged.

Repeat after settling the last-numbered part first. Check historical number and count stability.

Repeat after a zero-value and an on-account settlement.

## 10. Lost responses and competing actions

Use local test interception and independent connections. Never use real payment credentials.

### Same payment key

1. Submit a part payment and allow the transaction to commit.
2. Suppress the client response.
3. Reopen the original pending attempt.
4. Retry the exact endpoint, body and key.

Expect the same sale ID and `Idempotent-Replay: true`.

Verify one invoice, one tender set, one balance effect, one stock effect and the applicable single posting.

Change the body under the same key. Expect 422.

### Different payment keys

Submit the same part from two authorized devices.

Expect one successful collection. The other device receives a conflict and recovers the original invoice.

Repeat with POS competing against Orders.

### Payment versus editing

Submit a payment and allocation replacement using the same original version.

Expect one winning change. The other action must reload the current accepted state.

Repeat with payment versus undo, cancellation and manager redistribution.

### Unresolved electronic payment

Protect an eligible test electronic attempt. Simulate interruption before the outcome is known.

Verify both devices show the unresolved state. Attempt another payment and a split change. Both must fail.

Verify a confirmed decline preserves the unpaid allocation. Verify an accepted outcome creates one invoice.

### Genuine PostgreSQL races

Use only the separate verified disposable local `TEST_PG_URL`.

Run the proposed concurrency suite after implementation:

```text
npx jest --ci --runInBand --runTestsByPath src/lib/pos/__tests__/restaurant-bill-split-concurrency.pg.test.ts
```

Confirm it actually executed.

Use independent transactions to prove:

- Same-part payments serialize.
- Payment and allocation replacement serialize.
- Competing final settlements complete once.
- Cash settlement versus shift close preserves the existing lock order.
- Concurrent refunds cannot consume the same remaining share or tender.
- Two invoices cannot spend the same remaining customer or gift-card balance.

Use PGlite for stale versions, ordinary replay and all other database behaviour.

## 11. Failed submission and interrupted completion

Use a local test-only failure fixture.

### Automatic submission failure

Create a split with outstanding kitchen quantities.

Cause the transaction-bound submission to fail during the first settlement.

Verify no additional invoice, payment, financial movement, posting or kitchen batch remains.

Remove the failure and retry the original valid operation.

### Interrupted completion

Accept the final POS invoice and interrupt the subsequent completion request.

Reopen T7.

Expect:

- Every part shows its original invoice.
- Remaining amount is zero.
- The order shows paid and awaiting completion.
- The table remains occupied.
- Only authorized completion recovery is available.

Complete through Orders without another payment.

Verify one recipe deduction and one table release.

Repeat the completion. Verify no additional effect.

Reuse T7 for a new running bill. Replay an old completion or return against the former order. Verify the new table assignment remains unchanged.

Repeat with an applicable active reservation. Verify station 5.0 restores `reserved`.

## 12. Shift reconciliation

Start from KWD 20.000 cash.

| Event | Expected cash | Card kept |
|---|---:|---:|
| Opening | 20.000 | 0.000 |
| KWD 3.250 part paid with KWD 5.000 cash and KWD 1.750 change | 23.250 | 0.000 |
| KWD 2.000 part paid with KWD 0.500 cash and KWD 1.500 card | 23.750 | 1.500 |

Compare the shift detail, `ShiftCloseModal` and stored closing figures.

Verify the drawer uses actual payment rows and deducts change once.

Repeat with:

- Multiple parts on different shifts.
- An outstanding part at close under B8.
- A permitted later cash collection.
- A later card or KNET collection.
- An eligible credited overpayment to Customer Advances.
- Store credit and loyalty.
- Original and partial cash refunds.
- A sale with no collected cash.
- A closed shift viewed after a later collection.

Verify outstanding allocations do not increase expected cash.

Verify cash settlement and cash refund without an applicable open shift fail without changing balances.

Confirm each applicable later collection belongs to the collecting shift and preserves the historical closing snapshot.

## 13. Credit, loyalty and gift cards

Use an authorized customer.

1. Settle one part on account within the applicable limit.
2. Confirm its invoice identifies the accepted receivable.
3. Verify it no longer appears as an unsettled table part.
4. Collect later against that invoice.
5. Verify the table allocation remains unchanged.

Attempt excessive exposure. Confirm the limit is enforced under lock.

Redeem an eligible gift card on a second part. Verify its balance changes once.

Use store credit on another part. Verify the correct customer balance and payment representation.

Redeem loyalty on one part. Verify the reduction, eligible earning and remaining points exactly once.

Compare the combined invoice totals plus loyalty reductions with the original accepted bill plus guest-added tips.

Attempt to apply an excessive noncash tender, another customer's balance and an unauthorized credit. Expect refusal.

## 14. Returns

Create an invoice containing two teas and another containing one tea.

Return one tea against the first invoice.

Verify:

- Only that invoice's returnable quantity decreased.
- The second invoice remains unchanged.
- The original table balance and kitchen history remain unchanged.
- The refund uses the original allocated components.

Repeat against an equal-share invoice. Verify the exact remaining fraction and finite inventory restoration.

Attempt to return more than the remaining quantity or financial share. Expect refusal.

For an invoice paid KWD 1.000 cash and KWD 2.250 card:

1. Request a KWD 1.500 cash refund. Expect refusal.
2. Request an eligible refund within the remaining method limits.
3. Repeat the return with the original key. Expect the original return.
4. Attempt a further refund exceeding the remaining tender. Expect refusal.

Verify available drawer cash is enforced.

Return one paid part while another remains unpaid. Verify the settled part remains settled, the other part remains payable and cancellation is still forbidden.

Test authorized receivable and store-credit return treatment through the existing return policy.

## 15. Receipts

Print a successful part receipt from POS and Orders.

Verify:

- Correct original order, table, part number, issue-time part count and invoice.
- Only the selected guest's items or exact financial shares.
- Original modifiers and preparation notes.
- Accepted prices and discounts.
- Included and exclusive tax breakdown.
- Original and additional tip.
- Loyalty, credit, tenders and positive change.
- No unrelated payment details.

Change menu prices and reuse the table.

Reopen the original invoice and explicitly reprint it.

Verify unchanged saved financial facts and translated COPY marking.

Test Arabic and English on 58 mm, 80 mm and A4 browser formats.

Simulate print cancellation and a browser printing error. Verify the invoice remains settled without another collection.

Verify a failed settlement offers no sale receipt.

## 16. Reporting

Prepare twenty restaurant orders producing sixty original part invoices.

Include customer credit, different payment shifts and linked returns.

Verify:

- Restaurant reporting counts twenty original orders.
- Sales reporting counts sixty original invoices.
- Returns remain separately identifiable.
- Guest and table counts are not multiplied.
- Original gross, discounts, tax, tips, loyalty, accepted receivables, payment methods and returns reconcile.
- Each invoice links to its original order.
- Each order links to all authorized original invoices and returns.
- The original bill is never counted as another sale.

Test a partly settled order across reporting periods. Distinguish the operational order date from invoice, collection and return dates.

## 17. Isolation and migration

Use restricted PGlite tenant transactions.

Attempt access from A1 to:

- A2's order, part or invoice.
- B1's source line or allocation.
- A different tenant's customer, gift card, opening or warehouse.
- A foreign original sale item during a return.
- Another branch's saved receipt.
- An idempotent result after branch access is revoked.
- An unauthorized running-bill event.

Expect concealed reads, rejected writes and no unauthorized updates.

Exercise users with only restaurant management, only checkout and checkout without `manageSales`.

Verify the migrated schema rejects cross-tenant and cross-branch foreign-key mismatches even when the supplied IDs are valid UUIDs.

Upgrade a populated unsplit fixture. Confirm historical sales and unchanged invoice associations survive.

Use station 5.0's supported company deletion fixture without POS openings or profiles. Create allocation rows and an opening-free financial fixture where supported.

Execute the existing `cascadeDeleteTenant` in the test transaction.

Verify both new tables are cleared for the deleted tenant. Verify the other tenant remains intact. Confirm no new deletion statement is required.

## 18. Responsive and connectivity checks

Run every changed screen in all eight combinations.

| Width | Arabic RTL | English LTR |
|---|---|---|
| 390 px | Required | Required |
| 820 px | Required | Required |
| 1024 px | Required | Required |
| 1440 px | Required | Required |

Check:

- Split creation, preview, payment, manager correction and recovery.
- Running bills and Orders.
- Receipt preview and reprint.
- Return entry and remaining tender limits.
- Shift detail, close and applicable reports.
- Keyboard navigation, focus restoration and translated errors.
- Latin digits, Gregorian dates and tenant time settings.
- No horizontal page scrolling.
- At least 44 × 44 px targets below 1024 px.
- Complete internally scrolling phone tables with 12 px cells and 11 px headers.
- No replacement of tables with cards.

Disconnect before confirmation, after confirmation, during payment and after a committed payment with a lost response.

Verify no offline split command, invoice, receipt or automatic whole-bill fallback.

Reconnect. Verify the confirmed allocation and original payment outcome before enabling collection.

Submit a conflicting synthetic offline unsplit action. Confirm existing reconciliation preserves the confirmed split.

Repeat ten interruption cases.

## 19. Acceptance record

Record actual results against the specification.

| Criteria | Required sample |
|---|---|
| SC-001 | 60 bills across all six currencies. Zero financial difference. |
| SC-002 | 30 indivisible equal splits covering two to ten parts. |
| SC-003 | 30 item splits with exact quantity conservation. |
| SC-004 | 20 edit and undo operations. |
| SC-005 | 30 settlement sequences. |
| SC-006 | 20 interruptions, retries and competing actions. |
| SC-007 | 20 kitchen configurations and 10 failed automatic submissions. |
| SC-008 | 20 shift reconciliation cases. |
| SC-009 | 20 returns. |
| SC-010 | 30 originals and 30 reprints. |
| SC-011 | 20 restaurant orders and 60 original sales. |
| SC-012 | Two tenants, two branches each and differentiated authority. |
| SC-013 | Eight language and viewport combinations per changed screen. |
| SC-014 | 10 connectivity interruptions. |

Retain the exact expected and observed differences for money and stock. Every required monetary difference must be zero minor units.

Record the separate K2 results. A skipped concurrency suite does not establish race safety.

## 20. Final gates

Run the four mandatory gates:

```text
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

Run the local browser workflow with the verified local E2E configuration:

```text
npx playwright test --project=ui-workflows --grep "bill split"
```

Confirm the intended tests executed. Adjust the filter to the final registered workflow titles if necessary.

Record the independent review, debate, findings disposition and applicable GitHub Codex review.

Document the migration's exact PM-assigned number and state that historical restaurant allocations are not backfilled.

This guide describes required verification. It does not claim that implementation, migration, tests or deployment have already occurred.
