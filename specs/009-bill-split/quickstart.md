# Validation guide: Restaurant bill split

Run after implementation in an isolated local checkout.

**Never use production or a shared database.** Use synthetic customers, balances, orders, terminal evidence and accounting configurations.

Do not operate a real terminal or live payment provider.

The [specification](spec.md), [data model](data-model.md), [split contract](contracts/bill-split.md) and [settlement contract](contracts/settlement-and-returns.md) define the expected results.

## 1. Prerequisites

1. Record the final owner and PM decisions. This guide assumes the recommendations in [plan.md](plan.md#open-questions).
2. Verify station 5.0 is implemented and merged.
3. Confirm B9, tracked-product and GL parity, linked-tip recovery and B8.
4. Confirm the shared `postIfEnabled` helper and accounting decision.
5. Confirm the payment and restaurant leads have agreed the counter and inventory lock hierarchy.
6. Record the implementation revision, migration number and preceding journal entry.
7. Prepare disposable local PostgreSQL 18.
8. Prepare a separate disposable K2 PostgreSQL target.
9. Verify effective database host, port and database name without printing connection strings.
10. Verify all browser and E2E targets are local.

Stop if any target is shared, production or uncertain.

## 2. Local setup

Install dependencies if required:

```text
npm ci
```

Use the repository's local database role configuration. On a fresh disposable instance, provision `app_user` as a `NOLOGIN` role and configure the normal login membership.

Use the journaled migration path.

```text
npm run validate:migrations
npm run db:migrate
npm run db:seed-system-defaults
```

If required, use the approved local-only administrator setup and `npm run db:seed-admin`. Keep credentials outside the repository.

Do not hand-apply station SQL or substitute `db:push`.

Start the custom development server:

```text
npm run dev
```

Open the local tenant subdomains. Confirm established WebSocket connections.

Prepare independent browser contexts for two cashiers, a manager, kitchen staff and unauthorized users.

## 3. Fixtures

Create synthetic restaurant tenants A and B.

| Fixture | Setup |
|---|---|
| Branches | A1, A2, B1 and B2. |
| Cashier 1 | A1, effective restaurant and checkout permission, personal opening and register. |
| Cashier 2 | A1, separate opening, register and device. |
| Manager | Applicable restaurant, checkout, `manageSales`, return and reporting permissions. |
| Restricted operator | A1 with checkout permission only. |
| Restaurant-only operator | Restaurant management without checkout. |
| Other branch user | A2 only. |
| Other tenant user | B1 only. |
| Tables | T7, another available table and one with an applicable reservation. |
| Payments | Cash, card, KNET, bank transfer, synthetic gift cards, customer credit and loyalty. |
| Inventory | Tracked ordinary stock, serial-tracked stock, zero-price tracked product and recipe ingredients. |
| Accounting | Valid local configuration with enabled and disabled auto-post variants. |
| Customers | Positive, zero and missing credit limits. Include a customer with debt in A2. |
| Currency | KWD primary fixture. Prepare BHD, OMR, SAR, AED and QAR cases. |

Open Cashier 1 with KWD 20.000 cash.

Prepare the menu:

| Item | Price | Quantity |
|---|---:|---:|
| Burger | 3.000 | 1 |
| Salad | 1.500 | 1 |
| Tea | 0.250 | 3 |
| Shared dish | 10.000 | 1 |
| Free item | 0.000 | 1 |

Prepare two otherwise identical burgers with different instructions.

Record starting balances, points, stock, costs, payment counts, invoice counters and voucher counts.

## 4. Test discovery and baseline

Use migrated PGlite for ordinary persistence tests.

Verify the proposed browser workflow is discovered:

```text
npx playwright test --list --project=ui-workflows
```

Use the existing two-digit workflow filename convention under `e2e/tests/ui-workflows/`.

After implementation, run the focused tests using the final registered names.

```text
npx jest --ci --runInBand restaurant-bill-split
npx jest --ci --runInBand restaurant-bill checkout-intent split-payment
npx jest --ci --runInBand return-amount shift-drawer-cash
npx jest --ci --runInBand sale-idempotency receipt-i18n
```

Confirm that each run discovers the intended tests.

Before fixing existing financial behaviour, record reproductions for excessive loyalty, repeated point reversal, unsupported later payment, missing refund opening, noncash attribution and zero-price cost posting.

Do not weaken existing tests.

## 5. Item split and confirmation

Ring the burger, salad and three teas on T7.

Create a mix of submitted and held quantities through the station 5.0 workflow.

Record original source IDs, accepted prices and kitchen allocations.

Move the salad and two teas to part 2.

| Part | Items | KWD |
|---|---|---:|
| 1 | Burger and one tea | 3.250 |
| 2 | Salad and two teas | 2.000 |
| Combined | Original items | 5.250 |

Review and confirm the server preview.

Verify one restaurant order, two parts, preserved quantities and unchanged kitchen work.

Verify no financial movement, invoice, loyalty movement, stock deduction or voucher.

Reopen on the second device. Compare the complete accepted allocation.

Repeat with distinct burger modifiers and notes.

Attempt missing, excessive, duplicated, unrelated and voided quantities. Verify the previous confirmed allocation remains intact.

### Preview integrity

1. Obtain a valid preview.
2. Alter one authorized source component in a controlled test fixture while keeping the same total.
3. Submit the previous digest.
4. Expect `PREVIEW_CHANGED` or a stale-version refusal.
5. Verify no partial replacement.
6. Re-preview and confirm the new reviewed projection.

Test an altered tax identity, discount distribution, source-line identity, currency and exact quantity.

### Expansion limits

Verify the configured technical limits before running these cases.

With the proposed limits:

- Fifty active parts and 2,000 expanded rows are the upper boundaries.
- Fifty-one active parts must fail.
- Fifty equal parts across forty-one source lines must fail before expansion.
- KWD 100.000 divided into 100,000 parts must fail immediately.
- An oversized fraction must fail without changing the current split.

Measure the largest accepted preview and confirmation locally. Record memory, query count and response time for PM review.

## 6. POS and Orders settlement

### POS first, Orders last

1. Confirm the two-part T7 split.
2. Pay part 2 by card through POS using the protected terminal fixture.
3. Confirm one original invoice for KWD 2.000.
4. Verify the outstanding KWD 3.250 and occupied table.
5. Attempt a new Orders collection while the order is open. Expect `ORDER_CLOSE_REQUIRED`.
6. Close the order operationally.
7. Verify identical invoices, allocations, outstanding balance and kitchen history.
8. Settle part 1 from Orders with KWD 1.000 cash and KWD 2.250 card.

Expect two invoices and one completed original restaurant order.

### Orders first, POS last

1. Create another saved split bill.
2. Close the unpaid order before using Orders.
3. Settle the first part through Orders.
4. Confirm the original order remains closed and occupied.
5. Reopen the bill in POS.
6. Settle its last unpaid part.
7. Complete through verified linked recovery.

Compare both workflows for identical financial, stock, loyalty, accounting and kitchen outcomes.

Repeat ordinary unsplit multiple-tender checkout. Expect one invoice.

## 7. Equal division and finite quantities

Divide one KWD 10.000 shared dish into three parts.

Settle in order 3, 2, 1.

| Part | Exact share | Posting quantity | KWD |
|---|---|---:|---:|
| 1 | 1/3 | 0.333 | 3.334 |
| 2 | 1/3 | 0.333 | 3.333 |
| 3 | 1/3 | 0.334 | 3.333 |

Verify:

- Exact quantities sum to one.
- Inventory posting quantities sum to one.
- Allocated costs sum to the original source cost.
- Original invoice order does not change the remainder.
- Financial reports show one sold dish.
- Receipts distinguish each exact share.

Change item cost after the first settlement. Verify later part COGS uses the frozen allocations.

Repeat with one serial-tracked unit shared financially.

Verify zero, zero and one physical tick. Confirm all three financial lines remain visible in the sale detail, receipt, return picker and quantity report.

Return an eligible zero-tick share. Verify the financial return and exact returned quantity without an inventory movement.

Verify the serial is assigned and restored at most once.

Repeat with AED 10.00 divided into three. Expect 3.34, 3.33 and 3.33.

Reject KWD 0.002 divided into three. Accept KWD 0.003 divided into three.

Verify three independent one-fils contributions yield one fils per part.

## 8. Discounts, taxes and tips

Create KWD 6.000 and KWD 4.000 items.

Apply KWD 1.000 header discount, 5% exclusive tax and KWD 0.500 original tip.

| Component | Part 1 | Part 2 |
|---|---:|---:|
| Gross | 6.000 | 4.000 |
| Discount | 0.600 | 0.400 |
| Tax | 0.270 | 0.180 |
| Original tip | 0.300 | 0.200 |
| Total | 5.970 | 3.980 |

Add KWD 0.100 to part 2.

Expect its invoice to be KWD 4.080. Part 1 remains KWD 5.970.

Verify:

```text
5.970 + 4.080 = 9.950 + 0.100
```

Repeat with:

- Fixed and percentage discounts.
- One taxable and one exempt item.
- An exempt customer.
- Included tax split across quantities.
- Multiple tax components.
- One discount fils across three eligible source lines.
- A fully discounted line.
- Zero discounted weights and a positive original tip.
- Free items only.

Reorder the display. Verify stable source allocation.

Explicitly settle a non-empty zero-value part. Verify its original invoice without a fabricated payment or drawer movement.

## 9. Editing and Q4 redistribution

Confirm a three-part bill. Move quantities, change the count, switch modes and undo.

Verify the original accepted bill, customer, prices, server, table and kitchen history are restored.

Verify previous and new allocations remain audited. No financial record should exist.

Create a KWD 10.000 three-way split. Settle part 1 at KWD 3.334.

Attempt ordinary editing, undo, whole-bill checkout, cancellation, table merging and direct invoice void. Expect refusal.

Under Q4:

1. Attempt redistribution without `manageSales`. Expect refusal.
2. Merge both unpaid parts.
3. Verify a remaining KWD 6.666.
4. Re-split equally.
5. Expect KWD 3.333 and KWD 3.333.
6. Verify the original paid invoice and receipt are unchanged.

Repeat after paying the highest-numbered part first.

### Direct single-part redistribution

Create two parts and settle one.

As an authorized manager, divide the single remaining unpaid part directly.

Verify no preliminary merge command is required.

Verify paid UUIDs and numbers remain unchanged.

### Zero-basis residual

Create twelve units worth one fils each, a two-fils discount, 5% exclusive tax and one fils original tip.

Confirm the original payable is twelve fils.

Divide into twelve equal parts. Settle the first ten.

Verify the two unpaid source units retain one exclusive tax fils and one tip fils with zero discounted basis.

Merge and redistribute by item.

Require:

- The original tax identity survives.
- The residual tax uses exact remaining source quantities.
- Combined unpaid amount stays two fils.
- All original paid invoices remain unchanged.
- No unrelated exempt line receives tax.

Repeat equal-to-item redistribution several times. Compare every component, rational quantity, posting tick and saved cost.

If the owner selects a freeze, replace Q4 success cases with refusal and absence-of-controls checks.

## 10. Terminal protection and recovery

Use synthetic physical terminal reports and test evidence.

### Mixed payment preparation

Prepare a part using cash and KNET, an additional tip and applicable loyalty.

Verify the complete original intent, settlement key, terminal legs and protected version are persisted before terminal instructions appear.

Change each of the following after preparation:

- Customer.
- Selected part or source allocation.
- Cash amount.
- Terminal amount.
- Method or tender order.
- Loyalty redemption.
- Additional tip.
- Gift-card reference where applicable.

Expect a mismatch refusal and retained protection.

Verify the original version cannot be used as the protected settlement version.

Use the returned protected version and exact original intent. Verify successful settlement once.

### Unknown terminal outcome

1. Prepare a card payment.
2. Interrupt the browser after the simulated physical collection.
3. Reopen on the second register.
4. Verify visible protection and the original terminal leg.
5. Attempt a replacement payment, cancellation and redistribution.
6. Confirm every conflicting action is refused.

Provide an unmatched, incomplete or conflicting terminal report. Verify protection remains.

Resolve with an authorized manager and a matching approved report.

Verify one financial operation, original reference and audit decision. Preserve leading zeros in references.

Repeat the decision ID and the original cashier request. Recover the existing invoice.

Test a verified decline with no accepted money. Verify the unpaid allocation becomes available.

Test one approved and one unknown terminal leg. Verify the approved leg is never charged again and replacement collection remains blocked.

### Closed-opening recovery

Use a controlled fixture where an original protected attempt outlives its submitted opening.

Verify ordinary finalization is refused.

Require the manager's original opening, closing entry, decision ID, terminal report and applicable cash reconciliation.

Verify a noncash-only operation requires zero physical cash fields.

Complete the reviewed operation once. Confirm separate late activity. Compare the original expected cash, actual cash and variance before and after recovery.

Verify they are unchanged.

## 11. Idempotency and genuine concurrency

### Replay after closing

1. Submit a part payment.
2. Let the transaction commit.
3. Suppress the client response.
4. Close the original opening through the applicable permitted workflow.
5. Retry the original exact request and key.

Expect the same invoice with `Idempotent-Replay: true`.

A changed body under the same key returns 422.

Revoke access before another replay. Verify sensitive cached data is withheld.

### Competing requests

Exercise:

- Two different keys paying the same part.
- POS versus Orders on the same closed bill.
- Payment versus replacement, undo and cancellation.
- Payment versus authorized redistribution.
- Two competing final settlements.
- Cash payment versus opening closure.
- Simultaneous refunds against one remaining invoice share.

Expect one accepted operation for every exclusive resource. The losing device must recover the current state without making another collection.

### Counter and inventory ordering

Use separate real PostgreSQL connections.

Race a first split settlement containing unsent kitchen quantities against an ordinary checkout in the same tenant.

Repeat with shared tracked stock and an ordinary return.

Verify:

- The document counter is acquired before triggered kitchen storage and inventory locks.
- No circular lock wait or deadlock occurs.
- Successful invoice numbers are unique.
- Stock and costs reconcile to actual committed movements.
- A failed automatic submission rolls back its counter reservation.

### Dedicated K2 suite

Use only a verified disposable local `TEST_PG_URL`.

Run the proposed suite after implementation:

```text
npx jest --ci --runInBand --runTestsByPath src/lib/pos/__tests__/restaurant-bill-split-concurrency.pg.test.ts
```

Confirm the tests actually executed.

Use explicit transaction barriers and lock observations. Do not rely on arbitrary sleeps.

Use PGlite for ordinary persistence, validation, replay and stale-version cases.

## 12. Customer credit and later collections

### D1 exposure

Create a customer with:

```text
Configured limit                       KWD 10.000
Outstanding original sales in A1      KWD  3.000
Outstanding original sales in A2      KWD  4.000
Remaining headroom                     KWD  3.000
```

Verify a KWD 3.000 new receivable is permitted. Verify KWD 3.001 is refused.

Use original invoices with direct payment, payment-entry allocation, journal allocation and receivable-reducing returns.

Verify the result agrees with `saleOutstanding`. A stale sale header must not change admission.

Repeat with null, zero and negative configured limits. Expect refusal.

When station 5.6 reservations exist, reserve KWD 1.000. Confirm remaining capacity becomes KWD 2.000.

### Customer race

Use two different restaurant orders and independent connections.

Give the same customer KWD 3.000 remaining headroom. Submit KWD 2.000 on account from each order concurrently.

Expect at most one new KWD 2.000 obligation. Verify the second operation rereads committed exposure after acquiring the exclusive customer lock.

Repeat against an applicable ordinary connected credit writer.

Confirm the scoped cashier receives no unrelated branch invoice details.

### Later collections

Collect an authorized part receivable using eligible cash, card, KNET and bank transfer.

Try `method: "gift_card"` and `method: "credit"`.

Expect refusal with unchanged:

- Invoice outstanding amount.
- Customer and gift-card balances.
- Payment count.
- Drawer results.
- Accounting entries.

Use positive `creditAmount` against a valid locked customer balance. Verify one corresponding customer credit movement.

Attempt an excessive balance-backed collection. Expect refusal.

## 13. Loyalty

Configure an active loyalty program with known exact rates and minimum redemption.

Check:

- A redemption below the minimum fails.
- A redemption above available points fails.
- A redemption above the pre-tip total fails even when a tip would cover the difference.
- A redemption exactly equal to the pre-tip total leaves only applicable tips payable.
- Different customer tiers use their applicable scaled rates.
- An intervening tier or point balance change requires revalidation.
- Retrying the accepted invoice creates no additional point movement.

Use a KWD 0.290 eligible invoice with collection factor `100.0000` and earn rate `1.00`.

Expect exactly 29 earned points using integer arithmetic.

Configure an invoice earning one point. Return it in two equal monetary halves.

Expect zero reversed points after the first half and exactly one reversed point after the second.

Repeat with more than two returns and a final rounding remainder.

Verify:

```text
issued invoice totals + loyalty reductions
    = original allocated bill + additional tips
```

## 14. Kitchen failure and completion

Create a partly submitted bill.

Use a test-only fixture to fail the first automatic submission after transactional numbering.

Verify no committed additional batch, invoice, payment, balance change, stock movement, posting or consumed counter increment.

Remove the failure and retry the valid original operation.

Verify all outstanding original quantities are submitted once.

Settle an intermediate part and check that earlier kitchen work remains visible.

Accept the final POS invoice and interrupt operational completion.

Reopen the table. Expect:

- Every original invoice is present.
- No unpaid part remains.
- The order is paid and awaiting completion.
- The table remains occupied.
- Only authorized completion recovery is available.

Finish from Orders without another collection.

Verify original recipe usage once and final kitchen departure. The first automatic batch retains its applicable visibility until bump or full service.

Repeat completion. Verify no duplicate effect.

Reuse T7 for another order. Retry the old completion and refund an old invoice. Verify the new order and table remain unchanged.

Repeat with an active reservation and verify station 5.0 restores `reserved`.

## 15. Shift reconciliation

Start with KWD 20.000 cash.

| Event | Expected cash | Card kept |
|---|---:|---:|
| Opening | 20.000 | 0.000 |
| KWD 3.250 part with KWD 5.000 cash and KWD 1.750 change | 23.250 | 0.000 |
| KWD 2.000 part with KWD 0.500 cash and KWD 1.500 card | 23.750 | 1.500 |

Compare shift detail, `ShiftCloseModal` and stored closing figures.

Repeat with customer advances, gift cards, store credit, receivables, loyalty and refunds.

### Different openings

1. Issue a split invoice on account during opening A.
2. Settle another part during opening B.
3. Collect part of the original receivable by card during B.
4. Collect another amount by KNET during B.
5. Inspect payment opening references and both drawer projections.

Verify the later collections belong to B. Opening A must not include their amounts.

Repeat after A closes. Verify its submitted closing figures remain unchanged.

Create an eligible later noncash collection without an applicable opening.

Verify its payment has a null opening and `split_collection_unassigned = true`. It appears in authorized financial reporting and no drawer.

Load a historical payment with its original null pointer and no unassigned marker. Verify existing fallback behaviour is unchanged.

Attempt cash collection without an opening. Expect refusal.

Verify B8 shows one original outstanding order and the exact unpaid amount.

## 16. Returns

Create an invoice containing two teas and another containing one tea.

Return one tea against the first invoice.

Verify only the selected invoice's remaining entitlement changes.

Repeat with an equal-share invoice and exact fractional returns.

Attempt excess quantity, an unrelated original sale item and an earlier fully returned share. Expect refusal.

### Nonnegative component increments

Use an allocated line with two gross fils, one discount fils and one net fils.

Return one third, another third and the final third.

Verify:

- Each exact quantity advances correctly.
- Every payable increment is nonnegative.
- Cumulative gross equals cumulative net plus cumulative discount.
- Combined final gross is two fils.
- Combined final discount and payable are one fils each.

Repeat with included and exclusive tax, accepted loyalty reduction, allocated tip and additional tip.

Verify partial merchandise refunds exclude the final tip residual. Verify the final eligible return consumes the exact remaining invoice entitlement.

### Cash refund guard

Use an invoice originally paid KWD 1.000 cash and KWD 2.250 card.

Request KWD 1.500 cash. Expect refusal.

Run each case with an absent or closed opening:

- Explicit cash refund.
- Mixed cash and card refund.
- Omitted `refundTenders` causing automatic cash allocation.
- Single-method cash fallback.

Every positive derived cash share must fail.

Repeat with an unreadable drawer fixture and insufficient available cash. Verify complete rollback.

Repeat with a valid opening and sufficient drawer. Verify the actual refund is counted once.

Verify an eligible purely noncash refund follows its existing rules.

### Repeated returns

Return one paid part while another remains unpaid.

Verify original settlement, the outstanding allocation and kitchen history remain unchanged.

Verify cumulative stock, cost, point reversals and tender refunds never exceed their original assigned entitlements.

## 17. Accounting

Exercise the merged shared posting helper independently for:

- Monetary part sale.
- On-account original invoice.
- Zero-price tracked product with positive cost.
- Monetary return and corresponding cost reversal.
- Later monetary collection.
- Customer store-credit application.
- Applicable gift-card and advance paths.

For each applicable operation, test:

| Configuration or result | Expected outcome |
|---|---|
| Enabled and valid | Exactly one applicable balanced posting. |
| Enabled with missing required result | Complete financial rollback. |
| Enabled with missing required posting component | Complete financial rollback. |
| Disabled | Shared disabled disposition. No additional posting. |
| Successful replay | Same accepted result. No repeated voucher. |

Compare COGS with saved allocated cost, including reverse settlement, zero-tick shares and subsequent item cost changes.

Verify the zero-price tracked part posts applicable cost without a fabricated revenue or cash movement.

## 18. Receipts and reports

Print original receipts from POS and Orders.

Verify original table, order, part number, count, mode, invoice, exact shares, modifiers, notes and financial components.

Verify additional tip, loyalty, permitted credit, gross monetary tenders and saved change.

A zero-tick financial line must remain printable.

Change menu prices and reuse the table. Explicitly reprint the earlier invoice.

Verify saved values and translated COPY marking in Arabic and English.

Exercise 58 mm, 80 mm and A4 browser printing.

A printing failure must preserve the accepted sale. A protected or failed collection must not produce a sale receipt.

### Reporting rehearsal

Prepare twenty original restaurant orders producing sixty original invoices.

Include linked returns, loyalty, different closing periods and later collections.

Verify:

- Twenty original restaurant orders.
- Sixty original sales.
- Independently identifiable linked returns.
- Exact sold and returned rational quantities.
- No duplicated guest, order or payment counts.
- Reconciled financial components, actual collections, advances, additional tips and remaining receivables.
- Original order and invoice links in both directions.

Compare operational order dates and financial transaction dates separately.

## 19. Isolation and migration

Use two migrated PGlite tenants with two branches each.

Attempt:

- Cross-tenant order and line references.
- Same-tenant cross-branch sale-item references.
- A different original invoice in the same branch.
- A same-branch unrelated part line.
- A return linked to the wrong original sale item.
- A foreign customer, gift card, warehouse or opening.
- Unauthorized receipt, refund list and refund count reads.
- A replay after membership or branch permission loss.
- Unauthorized live update delivery.

Require rejection without unrelated record disclosure.

Exercise direct database constraint failures separately from route authorization.

Verify the customer exposure guard can consider debt across A1 and A2 without returning A2 invoice details to an A1-only cashier.

Upgrade an existing unsplit fixture. Verify historical invoices, quantities, opening attribution and original associations remain intact.

Test transactional migration failure on contradictory ancestry.

Use the supported company deletion fixture without POS openings or profiles.

Execute the unchanged `cascadeDeleteTenant` inside the test transaction.

Verify both allocation tables are cleared for the deleted tenant and no other tenant's operational or financial records change.

## 20. Responsive and connectivity checks

Run every changed screen in all eight combinations.

| Width | Arabic RTL | English LTR |
|---|---|---|
| 390 px | Required | Required |
| 820 px | Required | Required |
| 1024 px | Required | Required |
| 1440 px | Required | Required |

Check:

- Preview, confirmation, settlement, direct redistribution and undo.
- POS and Orders transitions.
- Terminal protection, manager review and uncertain states.
- Running bills and linked completion.
- Receipt, return picker, exact financial shares and remaining tender limits.
- Shift detail, close and applicable reports.
- Keyboard navigation, focus restoration and translated errors.
- Latin digits and tenant date and time settings.
- No horizontal page scrolling.
- Minimum 44 × 44 px targets below 1024 px.
- Complete internally scrolling phone tables with 12 px cells and 11 px headers.
- No conversion of tables into cards.

Disconnect before confirmation, after confirmation, during terminal preparation, after a terminal result and after a committed payment with a lost response.

Verify no offline split invoice, mutation, receipt or automatic whole-bill fallback.

Reconnect and recover the confirmed allocation and original financial attempt before enabling new collection.

Submit a conflicting synthetic offline unsplit action. Verify the reconciliation path preserves the confirmed server allocation.

Repeat ten interruption cases.

## 21. Acceptance record

Record actual results against the specification.

| Criteria | Required sample |
|---|---|
| SC-001 | 60 bills across six GCC currencies. Zero monetary difference. |
| SC-002 | 30 indivisible equal splits across two to ten parts. |
| SC-003 | 30 item splits with exact quantity conservation. |
| SC-004 | 20 edits and undo operations. |
| SC-005 | 30 settlement sequences. |
| SC-006 | 20 interrupted, replayed or competing operations. |
| SC-007 | 20 kitchen configurations and 10 failed automatic submissions. |
| SC-008 | 20 shift reconciliation cases. |
| SC-009 | 20 returns. |
| SC-010 | 30 original receipts and 30 reprints. |
| SC-011 | 20 original orders and 60 original invoices. |
| SC-012 | Two tenants, two branches each and differentiated authority. |
| SC-013 | Eight language and viewport combinations per changed screen. |
| SC-014 | 10 connectivity interruptions. |

Record expected and observed financial components, exact quantities, posting ticks, cost, balances, payment identities, counters and voucher counts.

Record dedicated K2 results separately.

## 22. Final gates

Run:

```text
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

Run the applicable local browser workflow:

```text
npx playwright test --project=ui-workflows --grep "bill split"
```

Confirm the intended tests executed. Adjust the filter to the final registered titles if necessary.

Record the independently tested internal work packages, heavy review, debate, findings disposition and applicable GitHub Codex review.

Document the actual PM-assigned migration number and historical data effects.

This guide specifies required future verification. No application tests, migrations, file changes or Git state changes were performed during the planning revision.
