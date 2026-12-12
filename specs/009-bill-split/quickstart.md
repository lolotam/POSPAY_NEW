# Validation guide: Restaurant bill split

Run after station 5.1 implementation in an isolated local checkout.

**Never use production or a shared database.** Use synthetic tenants, customers, balances, terminal evidence and accounting configurations.

Never operate a live payment provider or physical payment terminal during verification.

The [specification](spec.md), [data model](data-model.md), [split contract](contracts/bill-split.md) and [settlement contract](contracts/settlement-and-returns.md) define the expected results.

## 1. Prerequisites

1. Use the [final decisions](plan.md#final-decisions), including Q1-A, Q4-A, Q5, D1-B and D2.
2. Confirm station 5.0 is implemented and merged.
3. Verify B9, tracked-product and GL parity, linked-tip recovery and B8.
4. Verify the shared `postIfEnabled` implementation on `main`.
5. Apply approved C2. Record the constitution amendment PR status.
6. Confirm the shared financial counter and inventory lock hierarchy.
7. Record the implementation revision, PM-assigned migration number and preceding journal entry.
8. Prepare disposable local PostgreSQL 18.
9. Prepare a separate disposable PostgreSQL target for K2 races.
10. Verify effective database host, port, database name and browser targets without exposing credentials.

Stop if a target is production, shared or uncertain.

## 2. Local setup

Install dependencies where necessary:

```text
npm ci
```

Follow `CLAUDE.md` for the local login role, `app_user` membership and tenant context.

Provision `app_user` as a `NOLOGIN` role on a fresh disposable instance before applying migrations.

Use the journaled migration process:

```text
npm run validate:migrations
npm run db:migrate
npm run db:seed-system-defaults
```

Where necessary, use the approved local administrator setup and `npm run db:seed-admin`.

Keep credentials outside the repository.

Do not hand-apply station SQL or substitute `db:push`.

Start the custom development server:

```text
npm run dev
```

Open local tenant subdomains. Confirm working WebSocket connections.

Prepare separate browser contexts for the cashiers, manager, kitchen and unauthorized users.

## 3. Fixtures

Create two synthetic restaurant tenants.

| Fixture | Setup |
|---|---|
| Branches | A1, A2, B1 and B2. |
| Cashier 1 | A1, restaurant management and checkout authority, personal opening and register. |
| Cashier 2 | A1, separate opening, register and device. |
| Manager | Applicable restaurant, checkout, `manageSales`, returns and report permissions. |
| Restricted operator | A1, checkout permission without restaurant management. |
| Restaurant-only operator | Restaurant management without checkout. |
| Other branch user | A2 only. |
| Other tenant user | B1 only. |
| Tables | T7, a second available table and one with an applicable reservation. |
| Payments | Cash, card, KNET, bank transfer, gift cards, store credit, loyalty and receivables. |
| Inventory | Ordinary tracked product, serial product, free tracked product and recipe ingredients. |
| Accounting | Valid local enabled and disabled auto-post configurations. |
| Customers | Eligible customer without configured credit limit, customer using existing configured-limit rules, customer with spendable store credit and loyalty. |
| Currencies | KWD primary. Prepare BHD, OMR, SAR, AED and QAR cases. |

Open Cashier 1 with KWD 20.000 cash.

Prepare:

| Item | Price | Quantity |
|---|---:|---:|
| Burger | 3.000 | 1 |
| Salad | 1.500 | 1 |
| Tea | 0.250 | 3 |
| Shared dish | 10.000 | 1 |
| Free item | 0.000 | 1 |

Prepare otherwise identical burgers with distinct modifiers and notes.

Record initial customer balances, points, stock, costs, payment counts, invoice counters and vouchers.

## 4. Test discovery and baseline

Use migrated PGlite for ordinary database tests.

Verify workflow discovery:

```text
npx playwright test --list --project=ui-workflows
```

Confirm the two-digit workflow filename and bill-split titles are included.

Run focused tests after implementation:

```text
npx jest --ci --runInBand restaurant-bill-split
npx jest --ci --runInBand restaurant-bill checkout-intent split-payment
npx jest --ci --runInBand return-amount shift-drawer-cash
npx jest --ci --runInBand sale-idempotency receipt-i18n
```

Confirm actual test discovery.

Record regressions before fixing excessive loyalty redemption, repeated point reversal, unsupported later payment admission, missing cash refund opening, later noncash attribution and zero-price cost posting.

Preserve all existing ordinary checkout tests.

## 5. Item split and confirmation

Ring the burger, salad and three teas on T7.

Create a mixture of submitted and held quantities through station 5.0.

Record original source identities, accepted prices and kitchen allocations.

Move the salad and two teas to part 2.

| Part | Items | KWD |
|---|---|---:|
| 1 | Burger and one tea | 3.250 |
| 2 | Salad and two teas | 2.000 |
| Combined | Original items | 5.250 |

Confirm the preview.

Verify one restaurant order, two parts, preserved quantities and unchanged kitchen work.

Verify no payment, invoice, customer balance movement, stock deduction or voucher.

Reopen on the second device. Compare the complete allocation.

Repeat with distinct modifiers and instructions.

Attempt missing, duplicate, unrelated, excessive and voided allocations.

Verify the last confirmed split survives every rejection.

Verify the cashier offers item and equal allocation without a seat mode.

### Preview integrity

1. Obtain a valid preview.
2. Change a component in a controlled fixture while retaining the same payable total.
3. Submit the earlier digest.
4. Require `PREVIEW_CHANGED` or a stale-version refusal.
5. Verify no incomplete replacement.
6. Re-preview and confirm the reviewed result.

Test tax identity, discount assignment, currency, source identity and exact quantity.

### Expansion limits

With the initial technical limits:

- Fifty active parts and 2,000 allocation lines are the upper bounds.
- Fifty-one active parts must fail.
- Fifty equal parts across forty-one source lines must fail before expansion.
- KWD 100.000 divided into 100,000 parts must fail immediately.
- An oversized fraction must fail without changing the allocation.

Measure the largest accepted preview and confirmation. Record memory, query count and response time.

## 6. POS and Orders settlement

### POS first, Orders last

1. Confirm the two-part T7 split.
2. Pay part 2 by card in POS using synthetic protected terminal evidence.
3. Confirm one original invoice for KWD 2.000.
4. Verify KWD 3.250 remains outstanding and T7 stays occupied.
5. Attempt a new Orders collection before operational close. Expect `ORDER_CLOSE_REQUIRED`.
6. Close the restaurant order operationally.
7. Verify unchanged invoices, allocations, customer and kitchen history.
8. Settle part 1 from Orders using KWD 1.000 cash and KWD 2.250 card.

Expect one completed restaurant order and two original invoices.

### Orders first, POS last

1. Create a new saved split.
2. Close the unpaid original order.
3. Settle the first part through Orders.
4. Verify the original order remains closed and occupied.
5. Open it in POS.
6. Pay the last part.
7. Complete through verified linked recovery.

Compare financial effects, stock, points, accounting, kitchen history and completion in both directions.

Repeat ordinary unsplit checkout with mixed tenders. Expect one invoice.

## 7. Equal division and finite quantities

Split one KWD 10.000 shared dish among three guests.

Settle in order 3, 2, 1.

| Part | Exact share | Posting quantity | KWD |
|---|---|---:|---:|
| 1 | 1/3 | 0.333 | 3.334 |
| 2 | 1/3 | 0.333 | 3.333 |
| 3 | 1/3 | 0.334 | 3.333 |

Verify:

- Exact quantities sum to one.
- Posting quantities sum to one.
- Allocated costs sum to original cost.
- Reverse payment does not change the remainder.
- Financial reporting shows one sold dish.
- Each receipt identifies its exact share.

Change menu cost after the first settlement. Verify later COGS uses frozen allocation.

Repeat with a serial-tracked unit.

Verify zero, zero and one posting tick. All three financial lines remain visible in original invoices, receipts, returns and financial quantity reports.

Return an eligible zero-tick share. Verify its financial return without an inventory movement.

Ensure the serial is assigned and restored at most once.

Repeat AED 10.00 across three. Expect 3.34, 3.33 and 3.33.

Reject KWD 0.002 across three. Accept KWD 0.003 across three.

Verify three separate one-fils contributions produce one fils each.

## 8. Discounts, taxes and tips

Create items worth KWD 6.000 and KWD 4.000.

Apply KWD 1.000 header discount, exclusive 5% tax and KWD 0.500 original tip.

| Component | Part 1 | Part 2 |
|---|---:|---:|
| Gross | 6.000 | 4.000 |
| Discount | 0.600 | 0.400 |
| Tax | 0.270 | 0.180 |
| Original tip | 0.300 | 0.200 |
| Payable | 5.970 | 3.980 |

Add KWD 0.100 to part 2.

Confirm its invoice is KWD 4.080. Part 1 remains KWD 5.970.

```text
5.970 + 4.080 = 9.950 + 0.100
```

Repeat with fixed and percentage discounts, mixed exemptions, included tax, multiple tax components, one-fils ties and fully discounted lines.

Test original tip fallback with zero discounted weights and with zero gross weights.

Reorder the display. Verify stable source allocation.

Explicitly settle a non-empty zero-value part. Confirm its invoice without a fabricated payment, change or drawer movement.

## 9. Editing and manager redistribution

Confirm a three-part bill.

Move quantities, change part count, switch modes and undo.

Verify original items, accepted prices, adjustments, customer, server, table and kitchen history are restored without financial movements.

Confirm a KWD 10.000 three-way split. Settle part 1 at KWD 3.334.

Attempt new items, ordinary editing, undo, whole-bill settlement, cancellation, table merging and direct invoice void.

Expect refusal.

As an ordinary cashier without `manageSales`, attempt redistribution. Expect refusal.

As an authorized manager:

1. Merge all unpaid parts.
2. Verify the remaining amount is KWD 6.666.
3. Divide it equally into two.
4. Verify two KWD 3.333 allocations.
5. Verify the original paid invoice and receipt remain unchanged.

Repeat after paying the highest-numbered part first.

### Direct redistribution

Create two parts and settle one.

Redistribute the single unpaid part directly as an authorized manager.

Verify no preliminary merge is needed.

Preserve issued UUIDs, numbers and receipt evidence.

### Zero-basis residual

Create twelve original units worth one fils each, a two-fils discount, 5% exclusive tax and one fils original tip.

Confirm twelve payable fils.

Divide equally into twelve. Settle parts 1–10.

Verify two residual source units, zero discounted basis, one exclusive tax fils and one original tip fils.

Merge and redistribute by item.

Verify the original tax identity and two remaining payable fils survive.

No unrelated exempt line receives tax.

Repeat equal-to-item redistribution. Compare all monetary components, exact quantities, stock ticks and saved costs.

## 10. Terminal protection and recovery

Use synthetic physical terminal reports.

### Mixed payment

Prepare cash and KNET, an additional tip and an applicable reduction.

Verify the complete immutable financial intent, original key, terminal legs and protected version exist before terminal instructions.

Alter each of the following:

- Customer.
- Selected part.
- Cash amount.
- Terminal amount or method.
- Tender order.
- Loyalty redemption.
- Additional tip.
- Eligible gift-card reference.

Expect refusal and retained protection.

Verify finalization requires the protected version.

Submit the matching original intent and verified terminal evidence. Expect one accepted financial operation.

### Unknown terminal outcome

1. Prepare a card collection.
2. Interrupt the browser after simulated physical collection.
3. Reopen from another register.
4. Verify visible protection.
5. Attempt replacement payment, cancellation and redistribution.
6. Confirm each conflicting operation is refused.

Submit an absent, incomplete or contradictory report. Protection remains.

Resolve through an authorized manager with matching evidence.

Verify original reference, one financial operation and the manager's decision history.

Repeat the decision and original request. Recover the same invoice.

Test a verified decline with no retained physical money.

Test one approved and one uncertain terminal leg. Never repeat the approved charge.

### Closed-opening recovery

Prepare an interrupted operation whose original opening has since closed through a controlled fixture.

Verify ordinary finalization is refused.

Supply the original opening, submitted closure, decision ID, terminal report and applicable physical cash evidence.

Require zero physical cash fields for a noncash-only operation.

Complete the reviewed operation once.

Verify separate late activity and unchanged submitted expected amounts, actual amounts and variance.

## 11. Idempotency and genuine concurrency

### Replay after closing

Submit a part payment. Allow the server transaction to commit and suppress the response.

Close the original opening through the applicable permitted workflow.

Retry the identical request and key.

Expect the original invoice and `Idempotent-Replay: true`.

Change the body under the same key. Expect 422.

Revoke access before a further replay. Verify concealed evidence.

### Competing operations

Exercise:

- Different keys paying the same part.
- POS versus Orders on the same closed bill.
- Payment versus replacement, undo and cancellation.
- Payment versus permitted redistribution.
- Competing final settlements.
- Competing terminal preparation or resolution.
- Cash settlement versus opening closure.
- Simultaneous returns targeting the same remaining share.

Require one accepted outcome for each exclusive resource. The losing device recovers the current confirmed state.

### Counter and inventory ordering

Race a first split settlement containing unsent kitchen quantities against an ordinary checkout in the same tenant.

Repeat with shared tracked stock and an ordinary return.

Verify counter-before-usage-before-inventory ordering, no deadlock, unique committed invoice numbers, exact stock and cost, and transactional counter rollback on failure.

### K2 suite

Use the separately verified disposable local `TEST_PG_URL`.

```text
npx jest --ci --runInBand --runTestsByPath src/lib/pos/__tests__/restaurant-bill-split-concurrency.pg.test.ts
```

Confirm the suite actually executes.

Use independent connections, explicit transaction barriers and lock observations. Keep ordinary replay and validation on PGlite.

## 12. On-account settlement and later collections

### Existing credit policy

Use an eligible named customer without a configured credit limit.

1. Confirm the existing ordinary checkout accepts the applicable on-account operation.
2. Create a split bill for that customer.
3. Accept one part fully on account through POS.
4. Accept another eligible part on account through Orders.
5. Verify both invoices carry only their own receivables.
6. Verify no monetary payment or cash movement was invented.
7. Verify both parts count as settled.

A missing configured credit limit must never produce a split-specific refusal.

Repeat with a customer using the existing configured-limit behaviour. Compare ordinary, POS part and Orders part admission using equivalent financial inputs.

Preserve existing authorization and customer requirements.

Attempt on-account settlement without the applicable customer. Verify ordinary validation is preserved.

### Later collections

Collect an issued part receivable using eligible cash, card, KNET and bank transfer.

Try `method: "gift_card"` and `method: "credit"` through the current later-collection operation.

Expect refusal with unchanged invoice outstanding, gift-card and customer balances, payment count, drawer figures and accounting.

Use positive `creditAmount` against an eligible existing store-credit balance. Verify the corresponding balance movement occurs once.

Attempt excessive store-credit consumption. Expect the existing financial refusal.

Verify later collection affects only its original invoice. It never changes restaurant settlement or another part's balance.

## 13. Loyalty

Configure an active program with known exact rates and minimum redemption.

Verify:

- Below-minimum redemption fails.
- Redemption above available points fails.
- Redemption above the pre-tip total fails even when a tip would cover the difference.
- Redemption equal to the pre-tip amount leaves only applicable tips payable.
- Tier rates use the exact scaled calculation.
- An intervening tier or balance change is revalidated.
- An authorized replay creates no additional loyalty movements.

Use an eligible KWD 0.290 invoice with collection factor `100.0000` and earn rate `1.00`.

Expect exactly 29 points.

Create an invoice earning one point. Return it in two equal financial halves.

Expect zero reversed points on the first half and one on the second.

Repeat with more than two returns and an indivisible final remainder.

Verify:

```text
issued invoices + loyalty reductions
    = original allocated bill + additional tips
```

## 14. Kitchen failure and completion

Create a partly submitted bill.

Use a local test-only failure fixture to interrupt automatic submission after transactional numbering.

Verify no committed additional kitchen batch, sale, payment, balance movement, inventory movement, voucher or consumed invoice number.

Remove the failure and retry the valid operation.

Verify outstanding kitchen work is submitted exactly once.

Ensure intermediate settlement retains active preparation.

Accept the final POS invoice and interrupt linked completion.

Reopen the table.

Expect all original invoices, zero unpaid parts, paid-awaiting-completion status and retained table ownership.

Complete from Orders without another payment.

Verify recipe consumption once and original kitchen departure.

The first automatic batch follows station 5.0's retained visibility.

Repeat completion. Expect no additional effect.

Reuse T7 for another order. Retry old completion and return an old invoice. Verify the new table assignment is unchanged.

Repeat with an active reservation. Verify `reserved` restoration.

## 15. Shift reconciliation

Start with KWD 20.000 cash.

| Event | Expected cash | Card kept |
|---|---:|---:|
| Opening | 20.000 | 0.000 |
| KWD 3.250 paid with KWD 5.000 cash and KWD 1.750 change | 23.250 | 0.000 |
| KWD 2.000 paid with KWD 0.500 cash and KWD 1.500 card | 23.750 | 1.500 |

Compare shift detail, `ShiftCloseModal` and stored closing figures.

Repeat with advances, gift cards, store credit, receivables, loyalty and refunds.

### Different openings

1. Issue a split invoice on account during opening A.
2. Settle a separate part during opening B.
3. Collect part of the original receivable by card during B.
4. Collect another amount by KNET during B.
5. Compare the payment opening references and both drawer results.

Verify later collections belong to B.

Repeat after A closes. Its submitted figures remain unchanged.

Make an eligible noncash collection without an opening.

Verify a null opening and `split_collection_unassigned = true`. Include the collection in financial reporting and exclude it from drawers.

Verify a historical null payment without the marker retains existing fallback behaviour.

Attempt cash collection without an opening. Expect refusal.

Verify B8 shows one original order and its current unpaid allocation balance.

## 16. Returns

Create an invoice containing two teas and another containing one tea.

Return one tea against the first invoice.

Only that invoice's remaining returnable quantity changes.

Repeat with an equal-share invoice and exact fractional claims.

Attempt excessive quantities, an unrelated original sale item and an exhausted financial share.

Expect refusal.

### Nonnegative increments

Use a line with two gross fils, one discount fils and one net fils.

Return one third, another third and the final third.

Verify:

- Exact returned quantities advance.
- Every payable increment is nonnegative.
- Cumulative gross equals discounted contributions plus discount.
- Final gross is two fils.
- Final discount and payable are one fils each.

Repeat with included and exclusive taxes, loyalty, original tips and additional tips.

Verify intermediate merchandise refunds exclude the final tip residual. The last eligible return consumes the exact remaining entitlement.

### Cash guard

Use an invoice paid KWD 1.000 cash and KWD 2.250 card.

Request KWD 1.500 cash. Expect refusal.

Test with an absent or closed opening:

- Explicit cash refund.
- Mixed cash and card refund.
- Automatic cash allocation when `refundTenders` is omitted.
- Single-method cash fallback.

Every positive derived cash share must fail.

Repeat with an unreadable drawer and insufficient drawer cash. Verify complete rollback.

Repeat with a valid opening and sufficient cash. Verify the accepted refund is counted once.

A purely noncash refund follows existing financial rules.

### Repeated returns

Return an invoiced part while another remains unpaid.

Verify the original settlement, remaining bill, kitchen work and table state are unchanged.

Verify cumulative returned stock, cost, loyalty reversals and refundable tenders never exceed eligible original values.

## 17. Accounting

Exercise the merged shared `postIfEnabled` helper for:

- Monetary part sale.
- On-account invoice.
- Zero-price tracked product with positive cost.
- Return and cost reversal.
- Later monetary collection.
- Store-credit application.
- Applicable gift-card and advance paths.

| Configuration or result | Expected outcome |
|---|---|
| Enabled and valid | Exactly one applicable balanced posting. |
| Enabled with missing required result | Complete financial rollback. |
| Enabled with missing required component | Complete financial rollback. |
| Disabled | Shared disabled disposition. No duplicate posting. |
| Successful replay | Same result without another voucher. |

Compare COGS with saved allocated costs under reverse settlement, zero-tick shares and menu cost changes.

Verify a free tracked invoice posts applicable cost without fabricated revenue or drawer activity.

## 18. Receipts and reporting

Print a successful part receipt from both POS and Orders.

Verify original table, order, issue-time part number and count, invoice, exact shares, accepted instructions and financial components.

Verify additional tip, loyalty, authorized credit, ordered gross tenders and positive change.

A zero-tick financial item remains visible.

Change menu prices and reuse the table. Explicitly reprint the earlier invoice.

Verify unchanged saved amounts and translated COPY.

Exercise Arabic and English browser printing at 58 mm, 80 mm and A4.

Printing failure must preserve settlement. An uncertain or failed collection must not produce a sale receipt.

### Reporting rehearsal

Prepare twenty restaurant orders producing sixty original invoices.

Include returns, loyalty, receivables, different opening periods and later collections.

Verify:

- Twenty original orders.
- Sixty original sales.
- Separate linked returns.
- Exact sold and returned rational quantities.
- No duplicate guests, orders or payments.
- Reconciled discounts, taxes, tips, advances, collections and receivables.
- Authorized links in both directions.

Compare original order dates separately from financial transaction dates.

## 19. Isolation and migration

Use migrated PGlite with restricted roles, two tenants and two branches in each.

Attempt:

- Cross-tenant order, part and source references.
- Same-tenant cross-branch financial links.
- An unrelated original invoice in the same branch.
- A return linked to another invoice's source line.
- Foreign customer, gift card, opening and warehouse.
- Unauthorized receipt, refund count and refund list access.
- Replay after membership or permission loss.
- Unauthorized event delivery.

Require rejection without unrelated disclosure.

Exercise database constraints separately from route authorization.

Upgrade a populated unsplit fixture. Preserve historical invoices, quantities, opening attribution and original associations.

Verify transactional migration failure on contradictory ancestry.

Use the supported no-shift, no-profile deletion fixture.

Run unchanged `cascadeDeleteTenant` in the test transaction.

Verify complete allocation cleanup for the deleted tenant and unchanged operational and financial records for the other tenant.

## 20. Responsive and connectivity checks

Run every changed screen in eight combinations.

| Width | Arabic RTL | English LTR |
|---|---|---|
| 390 px | Required | Required |
| 820 px | Required | Required |
| 1024 px | Required | Required |
| 1440 px | Required | Required |

Check:

- Preview, confirmation, payment, direct redistribution and undo.
- POS and Orders transitions.
- Terminal protection and manager review.
- Running bills and linked completion.
- Receipts, return selection and exact financial shares.
- Shift detail, close and applicable reports.
- Keyboard navigation and focus restoration.
- Translated errors and financial states.
- Latin digits and tenant date and clock preferences.
- No horizontal page overflow.
- At least 44 × 44 px targets below 1024 px.
- Complete phone tables with internal scrolling, 12 px cells and 11 px headers.

Never replace phone tables with cards.

Disconnect before confirmation, after confirmation, during payment preparation, after terminal evidence and after a committed sale with a lost response.

Verify no offline split mutation, invoice, receipt or whole-bill fallback.

Reconnect and recover the original attempt and confirmed allocation before enabling another collection.

Submit a conflicting synthetic offline unsplit action. Verify the server allocation and offline evidence survive reconciliation.

Repeat ten interruption cases.

## 21. Acceptance record

| Criteria | Required sample |
|---|---|
| SC-001 | 60 bills across six currencies. Zero monetary difference. |
| SC-002 | 30 indivisible equal splits across two to ten parts. |
| SC-003 | 30 item splits with exact quantity conservation. |
| SC-004 | 20 editing and undo operations. |
| SC-005 | 30 settlement sequences. |
| SC-006 | 20 interrupted or competing actions. |
| SC-007 | 20 kitchen configurations and 10 failed submissions. |
| SC-008 | 20 shifts. |
| SC-009 | 20 returns. |
| SC-010 | 30 originals and 30 reprints. |
| SC-011 | 20 orders and 60 original invoices. |
| SC-012 | Two tenants with two branches each and differentiated authority. |
| SC-013 | Eight language and viewport combinations per changed screen. |
| SC-014 | 10 connectivity interruptions. |

Record actual financial components, rational quantities, stock ticks, costs, balances, payment identities, invoice counters and voucher counts.

Record K2 results independently.

## 22. Final gates

Run:

```text
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

Run applicable browser workflows:

```text
npx playwright test --project=ui-workflows --grep "bill split"
```

Confirm the intended tests executed.

Record package evidence, heavy review, debate, findings disposition, actual migration number and historical data effects.

Include all results in the single owner-approved feature PR.

This guide defines future verification. It does not claim that implementation, migrations or tests have run.
