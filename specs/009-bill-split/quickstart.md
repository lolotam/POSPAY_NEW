# Validation guide: Restaurant bill split

Run after implementation in an isolated local checkout.

Never use production, a shared database, a live provider or a physical payment terminal.

Use synthetic tenants, customers, balances, terminal evidence and accounting configurations.

Follow [spec.md](spec.md), [data-model.md](data-model.md), [bill-split.md](contracts/bill-split.md) and [settlement-and-returns.md](contracts/settlement-and-returns.md).

## 1. Prerequisites

1. Confirm constitution 1.1.1 and all recorded decisions.
2. Confirm merged station 5.0 and its actual contracts.
3. Verify merged B9, tracked-product and GL parity, the passing comparison and linked-tip recovery.
4. Verify the payments credit-limit concurrency ticket and passing regression tests.
5. Verify the payments loyalty ticket and passing redemption, earning and cumulative reversal regressions.
6. Verify the payments later noncash attribution ticket and passing collecting-opening regressions.
7. Verify `postIfEnabled` on `main`, including enabled, disabled and missing-result behaviour.
8. Confirm B8, F3 and shared financial lock ordering.
9. Record actual ticket references, test names, merged revisions, implementation head and PM-assigned migration number.
10. Verify isolated local targets and browser origins without displaying credentials.

Stop implementation if required dependency evidence is missing.

## 2. Local setup

Install dependencies where necessary.

```text
npm ci
```

Use migrated PGlite for database tests through `createMigratedPglite` and `pgliteAsPool`.

Follow project instructions for restricted `app_user` access, branch scope and tenant context.

Use the project-approved isolated browser fixture. Run the custom development server against that fixture.

```text
npm run dev
```

Use a separate disposable local PostgreSQL target only for K2 concurrency races. Verify its effective host, port and database name before use.

Do not hand-apply SQL or use `db:push`. Keep credentials outside the repository.

Prepare separate browser contexts for two cashiers, a manager, kitchen staff and unauthorized users.

## 3. Fixtures

| Fixture | Setup |
|---|---|
| Tenants and branches | A1, A2, B1 and B2 |
| Cashier 1 | A1, `manageRestaurantOrders`, `createSales`, personal opening and register |
| Cashier 2 | A1, separate opening, register and device |
| Manager | Both ordinary permissions, `manageSales`, returns and report authority |
| Restricted operators | Checkout only, restaurant management only and manager permission without ordinary split authority |
| Other users | A2 only and B1 only |
| Tables | T7, another available table and an applicable reservation |
| Payments | Cash, card, KNET, bank transfer, gift cards, store credit, loyalty and receivables |
| Inventory | Regular tracked product, indivisible unit, serial product, free tracked product and recipe ingredients |
| Accounting | Enabled and disabled auto-post configurations |
| Customers | Eligible unlimited customer, configured-limit customer and customer with credit and loyalty |
| Currencies | KWD, BHD, OMR, SAR, AED and QAR |

Start Cashier 1 with KWD 20.000 cash.

| Item | Unit price KWD | Quantity |
|---|---:|---:|
| Burger | 3.000 | 1 |
| Salad | 1.500 | 1 |
| Tea | 0.250 | 3 |
| Shared dish | 10.000 | 1 |
| Free item | 0.000 | 1 |

Prepare otherwise identical burgers with distinct modifiers and notes.

Record initial balances, points, physical stock, reservations, serials, costs, payment counts, invoice counters and vouchers.

## 4. Test discovery and baseline

```text
npx playwright test --list --project=ui-workflows
```

Confirm the two-digit bill-split workflow and its titles are discovered.

Run focused tests and confirm the actual suites executed.

```text
npx jest --ci --runInBand restaurant-bill-split
npx jest --ci --runInBand restaurant-bill checkout-intent split-payment
npx jest --ci --runInBand return-amount shift-drawer-cash
npx jest --ci --runInBand sale-idempotency receipt-i18n
```

Record passing inherited payment regressions before implementing split integration.

Write failing split-specific tests against the merged baseline. For any remaining financial defect, capture the incorrect amount before fixing it.

Do not weaken ordinary checkout tests or require a corrected prerequisite to fail again.

## 5. Item split and confirmation

Ring the burger, salad and teas on T7. Mix submitted and held quantities.

Record original accepted amounts, source identities and kitchen allocations.

Move the salad and two teas to part 2.

| Part | Items | KWD |
|---|---|---:|
| 1 | Burger and one tea | 3.250 |
| 2 | Salad and two teas | 2.000 |
| Combined | Original bill | 5.250 |

Confirm the preview.

Verify one order, two parts and unchanged kitchen work. Expect no invoice, payment, customer movement, inventory reservation, stock deduction or voucher.

Reopen on another device. Compare the complete allocation.

Repeat with different modifiers and notes. Reject missing, duplicate, unrelated, excessive and voided allocations.

Test both ordinary permissions individually and together. Only their combination permits preview, confirm, replace and undo.

### Preview integrity

Obtain a valid preview. Change one component while preserving the payable total in a controlled fixture.

Submit the old digest. Require `PREVIEW_CHANGED` or a stale-version error. Preserve the previous allocation.

Repeat for tax identity, discount assignment, currency, source identity and exact quantity.

### Expansion limits

Use the following synthetic maximum fixture.

- One saved KWD dine-in bill.
- Forty distinct positive source lines.
- Fifty units per line at KWD 0.050 each.
- No tax, discount, tip or service charge.
- Original total KWD 100.000.
- Fifty equal parts of KWD 2.000 each.
- Forty source shares per part and 2,000 expanded allocation lines.

Repeat in item mode with one unit from every source assigned to every part.

Test 200 original sources and 200 resulting invoice lines separately. Reject 201 sources or invoice lines even when the allocation matrix would otherwise fit.

Test every boundary.

| Case | Expected |
|---|---|
| 50 current parts | Accept within remaining limits |
| 51 current parts | Refuse |
| 2,000 expanded lines | Accept |
| 2,001 expanded lines | Refuse before construction |
| 50 equal parts and 41 sources | Refuse before construction |
| 100,000 requested parts on KWD 100.000 | Refuse immediately |
| 128-digit reduced rational integers | Accept when otherwise valid and representable |
| 129-digit integer | Refuse |
| 20 valid tenders covering the invoice | Accept |
| 21 tenders | Refuse before financial work |
| 20 valid refund tenders | Accept within entitlement |
| 21 refund tenders | Refuse |

Repeat applicable limits during replacement, merge and redistribution with retained issued rows.

### Performance acceptance

Use one isolated application process and local database fixture. Record hardware, runtime versions and revision.

Run five warm-up requests per operation. Then run 100 sequential measured requests per operation and mode.

Use separate identical prepared orders and fresh keys for confirmations. Exclude fixture construction and cleanup from measurement.

Measure server request start through serialized response completion. Include database work. Compute nearest-rank p95 from the 100 observations.

Count application-issued SQL statements per request, including authorization and transaction control. Count individual statements in batches.

Measure process RSS immediately before each request and sample through completion. Record the largest increase. Include a final sample after serialization.

| Operation | Maximum statements per request | Maximum p95 | Maximum RSS increase |
|---|---:|---:|---:|
| Preview | 32 | 750 ms | 128 MiB |
| Confirmation | 48 | 1,500 ms | 128 MiB |
| Oversized rejection | 16 | 250 ms | 32 MiB |

Run rejection measurements for excessive equal expansion and excessive submitted item assignments.

Instrument the allocation entry point in tests. Confirm oversized requests never construct the matrix or write allocations.

Fail on any exceeded bound. Record raw samples, p95, maximum query count, maximum RSS increase and zero partial writes.

## 6. POS and Orders settlement

### POS first

1. Confirm the T7 allocation.
2. Settle part 2 by card using synthetic protected evidence.
3. Verify one KWD 2.000 invoice and KWD 3.250 outstanding.
4. Try Orders collection before close. Expect `ORDER_CLOSE_REQUIRED`.
5. Close operationally. Preserve customer, allocation, invoices and kitchen history.
6. Settle part 1 through Orders with KWD 1.000 cash and KWD 2.250 card.

Verify one completed restaurant order and two original invoices.

### Orders first

Close a new unpaid split. Settle one part in Orders. Verify closed status and retained table ownership.

Open in POS, settle the remaining part and recover completion.

Compare financial effects, points, stock, GL, kitchen work and completion in both directions.

Repeat ordinary mixed-tender checkout. Expect one invoice.

## 7. Equal division and finite quantities

Split KWD 10.000 among three. Settle parts 3, 2 and 1.

| Part | Exact share | Posting quantity | KWD |
|---|---|---:|---:|
| 1 | 1/3 | 0.333 | 3.334 |
| 2 | 1/3 | 0.333 | 3.333 |
| 3 | 1/3 | 0.334 | 3.333 |

Verify exact and finite quantities both sum to one. Costs sum to source cost. Reverse settlement cannot move the extra fils.

Change menu cost after the first invoice. Verify later COGS uses frozen cost.

Repeat AED 10.00 across three. Expect 3.34, 3.33 and 3.33.

Reject KWD 0.002 across three. Accept KWD 0.003 across three.

Verify three separate one-fils contributions produce one fils each.

Run at least 30 indivisible acceptance cases across counts 2–10 and all six currencies.

Separately exercise every pair `(n,r)` with `n = 2…10` and `r = 1…n-1`. This yields 45 nonzero remainder cases. Include zero-remainder controls and repeated cursor wraps.

### Indivisible reservation

Use one available indivisible unit and repeat with one available serial.

1. Divide into three shares with posting assignments `0, 0, 1`.
2. Settle part 1 first.
3. Verify a durable reservation for the original source, warehouse and serial.
4. Verify no physical deduction for the zero-tick share.
5. Attempt ordinary checkout and another split checkout using the same reserved unit.
6. Both competing issuances must fail.
7. Return the eligible zero-tick share. Verify no stock movement or premature release.
8. Redistribute remaining allocations. Verify the reservation remains unique.
9. Settle the physical assignment. Verify exactly one deduction and consumption of the original reservation.
10. Return the eligible physical assignment. Verify restoration at most once.

Repeat with the physical assignment paid first, interrupted settlement, rollback and concurrent ordinary issuance.

## 8. Discounts, taxes and tips

Create KWD 6.000 and KWD 4.000 items with KWD 1.000 header discount, 5% exclusive tax and KWD 0.500 original tip.

| Component | Part 1 | Part 2 | Original |
|---|---:|---:|---:|
| Gross | 6.000 | 4.000 | 10.000 |
| Discount | 0.600 | 0.400 | 1.000 |
| Exclusive tax | 0.270 | 0.180 | 0.450 |
| Original tip | 0.300 | 0.200 | 0.500 |
| Allocated payable | 5.970 | 3.980 | 9.950 |

Settle part 2 first with an additional KWD 0.100.

```text
Original allocation
5.970 + 3.980 = 9.950

Partial settlement
4.080 issued + 0.000 loyalty + 5.970 outstanding
    = 9.950 original + 0.100 added tip
    = 10.050

Complete settlement
5.970 issued + 4.080 issued + 0.000 loyalty
    = 9.950 original + 0.100 added tip
    = 10.050
```

Repeat with KWD 0.200 eligible loyalty reduction on part 2.

```text
Partial settlement
3.880 + 0.200 + 5.970 = 9.950 + 0.100 = 10.050

Complete settlement
5.970 + 3.880 + 0.200 = 9.950 + 0.100 = 10.050
```

Verify invoice-specific store credit, receivables, payments and change independently.

Repeat with fixed and percentage discounts, mixed exemptions, included tax, multiple components, ties and fully discounted lines.

Test both original-tip fallbacks.

Where accepted charge evidence is available, inject an accepted charge and its tax into the allocation fixture. Verify component conservation in both modes without calculating a new charge.

Explicitly settle a non-empty zero part without fabricated money.

## 9. Editing and manager redistribution

Run twenty replacements and undo operations. Verify version admission, retained UUIDs, retired identities, fresh digest requirements and exact restoration.

Confirm a KWD 10.000 three-way split. Settle part 1 at KWD 3.334.

Refuse new items, ordinary editing, undo, whole-bill payment, cancellation, table merging and direct invoice void.

Reject Q4 when any of `manageRestaurantOrders`, `createSales` or `manageSales` is missing.

With all three permissions:

1. Merge both unpaid parts into KWD 6.666.
2. Verify one fresh `remaining` identity.
3. Divide the residual into two KWD 3.333 allocations.
4. Verify fresh UUIDs and deterministic available numbers.
5. Confirm the issued invoice and original receipt remain unchanged.

Repeat with the highest-numbered part settled first.

Settle one of two parts and redistribute the single remaining part directly. Require no preliminary merge.

### Zero-basis residual

Create twelve units worth one fils each, a two-fils discount, 5% exclusive tax and one original tip fils.

Divide twelve payable fils equally into twelve. Settle parts 1–10.

Verify two residual source units, zero discounted basis, one exclusive tax fils and one tip fils.

Merge and redistribute by item. Preserve original tax identity and both payable fils.

Repeat equal-to-item redistribution. Compare exact quantities, components, posting ticks, reservations and saved costs.

## 10. Terminal protection and recovery

Use synthetic physical terminal reports.

Prepare mixed cash and KNET with an additional tip and eligible reduction.

Verify immutable preparation, separate command and financial keys, protected version and revision 1 before terminal instructions.

Alter customer, part, amount, method, tender order, loyalty, tip and gift-card evidence separately. Require refusal and preserved protection.

Append evidence with `expectedAttemptRevision` and no `expectedUpdatedAt`. Verify revision advancement and unchanged protected order version.

Reject stale revisions and mismatched stored protected versions.

Finalize exact verified evidence once.

### Unknown outcome

Interrupt after simulated collection. Reopen from another device.

Refuse replacement, cancellation and redistribution.

Reject absent, incomplete and contradictory reports. Resolve through an authorized manager.

Verify immutable original references, resolver identity, one financial result and successful replay.

Test complete decline and partially approved mixed collection. Never repeat an approved charge.

### Compensated approval

Prepare KWD 1.000 cash and KWD 2.500 KNET.

Record KNET approval `000042`. Leave cash unreceived. Prevent completion through a controlled financial refusal.

Verify protection remains.

Try compensation with missing manager authority, missing report, pending reversal, wrong original reference, wrong currency, partial amount and unresolved cash. Every attempt must retain protection.

Provide a confirmed linked KWD 2.500 external reversal `000043` and zero cash received and returned.

Approve `verified_compensated`.

Verify:

- Original and reversal references remain in audit.
- Protection clears atomically.
- Order version advances.
- The part remains unpaid.
- No invoice, payment, refund, drawer, stock, balance or voucher effect occurs.
- Duplicate decision replay returns the same disposition.
- The old financial key cannot charge again.
- A fresh authorized attempt can proceed.

Repeat with received cash fully returned, multiple terminal legs and a later invoice collection.

### Closed opening

Use a controlled closed-opening fixture.

Reject ordinary finalization. Require original opening and closure evidence, decision identity, report and physical cash fields.

Require zero physical cash fields for noncash-only activity.

Verify approved late activity remains separate and submitted figures remain unchanged.

## 11. Idempotency and genuine concurrency

Commit a payment and suppress its response. Close the opening through an eligible workflow.

Retry the identical request and key. Expect the original invoice and `Idempotent-Replay: true`.

Change the body under the same key. Expect 422.

Revoke access. Verify replay cannot disclose evidence.

### Competing operations

Use independent transactions and explicit barriers.

| Winning operation | Expected committed result |
|---|---|
| Part settlement | One original invoice and exactly its financial effects |
| Replacement or undo | One allocation transition and zero financial effects |
| Permitted cancellation | One cancellation and zero financial effects |
| Q4 merge or redistribution | One residual transition and zero financial effects |
| Terminal preparation | One protected attempt and zero financial effects |
| Evidence append or continued review | One evidence revision and zero financial effects |
| Verified compensation or decline | One audited release and zero financial effects |
| Verified approval | One original financial operation |
| Opening closure | One closure. Subsequent ordinary cash admission fails |
| Return against the last entitlement | One eligible reversal within remaining quantity and tender limits |

A cancellation against a confirmed split must satisfy its normal admission. Otherwise it cannot win. Exercise permitted cancellation against an eligible unsplit state and conflicting cancellation after settlement separately.

Race different keys, POS versus Orders, final settlement, terminal review, residual edits, opening closure, physical issuance and competing returns.

Require one accepted outcome per exclusive resource. Reject or recover the losing request. Verify no silent overwrite.

For unrelated transactions, allow both successful serial outcomes when financial limits permit.

### Counter and inventory ordering

Race first settlement with unsent work against ordinary checkout and a shared-stock return.

Verify counter-before-usage-before-inventory ordering, no deadlock, unique committed numbers and exact rollback.

Race zero-tick first settlement against ordinary issuance of the last indivisible unit or serial.

If first settlement wins, the competing writer cannot consume its reservation. If ordinary issuance wins, split settlement fails with no new invoice, batch, reservation or financial movement.

### K2 suite

```text
npx jest --ci --runInBand --runTestsByPath src/lib/pos/__tests__/restaurant-bill-split-concurrency.pg.test.ts
```

Use only a verified disposable local `TEST_PG_URL`.

Confirm independent connections and actual suite execution. A skipped suite supplies no evidence.

## 12. On-account settlement and later collections

Compare ordinary checkout, POS part settlement and Orders part settlement for identical eligible customer inputs.

Accept an eligible customer without a configured credit limit. Preserve configured-limit behaviour and authorized customer requirements.

Verify each accepted receivable settles only its restaurant part without creating cash.

### Later collection

Collect against an issued invoice before and after restaurant completion, including after table reuse.

Send the invoice route identity and `expectedOutstanding`. Omit client part identity and order version.

Verify server-derived part ancestry and exact invoice outstanding.

Reject mismatched outstanding, concealed invoice, wrong branch, return invoice, exhausted debt and conflicting protected financial work.

Exercise cash, protected card, protected KNET, bank transfer and store credit.

Reject unsupported gift cards, monetary `credit`, manual `online`, new loyalty, extra tips and excessive store credit.

Verify balances, payment rows, drawer, accounting and obligations remain unchanged after refusal.

Repeat lost-response replay after later collection. Preserve restaurant completion and other invoices.

## 13. Loyalty

Verify inherited minimum, available points, pre-tip ceiling, exact coefficient scales and cumulative reversal.

Reject excessive redemption even when tips would cover it.

Check intervening tier and balance changes and replay.

A KWD 0.290 eligible invoice with collection factor `100.0000` and earn rate `1.00` earns exactly 29 points.

An invoice earning one point and returned in two equal halves reverses zero and then one.

Repeat with more than two returns and an indivisible residual.

Verify FR-038 after every invoice and before subtracting linked returns.

## 14. Kitchen failure and completion

Create twenty configurations covering submitted, unsent and partly submitted quantities.

Inject ten automatic submission failures after transactional numbering.

Verify zero committed additional batches, sales, payments, movements, reservations, vouchers or consumed invoice numbers.

Retry and verify each outstanding quantity is submitted once.

Observe intermediate visibility and final departure. Preserve the automatic batch until bumped or fully served.

Interrupt linked completion. Reopen the paid bill and complete without another collection.

Verify one recipe deduction and matching table release. Retry completion after table reuse. Preserve the new assignment.

Repeat with a reservation and verify applicable `reserved` restoration.

### Realtime acceptance

On a connected local network measure from POS confirmation to kitchen visibility. Measure departure and table release from confirmed completion.

Require normal visibility, departure and release within 2 seconds. Drop live notifications and require recovery within 20 seconds.

For a lost send response, start at server commit. Require observation within 20 seconds.

For transactions committing beyond the reconciliation overlap, require observation within 60 seconds of commit, including combined notification or response loss.

Verify departed batches are observed through recovery without being shown again as active work.

## 15. Shift reconciliation

| Event | Expected cash KWD | Card kept KWD |
|---|---:|---:|
| Opening | 20.000 | 0.000 |
| Receive 5.000 and return 1.750 change | 23.250 | 0.000 |
| Receive 0.500 cash and 1.500 card | 23.750 | 1.500 |

Compare shift detail, `ShiftCloseModal` and stored closure.

Repeat with advances, gift cards, store credit, receivables, loyalty and refunds.

Issue on account in opening A. Collect later card and KNET payments during B. Verify B receives both collections and A remains unchanged.

Repeat after A closes.

Verify eligible noncash collection without an opening uses explicit unassigned evidence. Include it in financial reports and exclude it from drawers.

Preserve historical null fallback. Refuse cash without an opening.

Verify B8 shows one original order and its unpaid allocation balance.

## 16. Returns

Return one tea from an invoice containing two. Preserve the other guest's invoice.

Test ordinary `quantity: "-1"` and positive reduced `returnQuantityShare`.

Reject both representations together, missing values, positive ordinary quantities, negative rational values, zero, invalid precision, duplicate items, unrelated invoice items and excessive claims.

### Nonnegative increments

Use two gross fils, one discount fils and one net fils.

Return one third at a time. Verify payable increments of zero, one and zero fils. Verify final reconstructed gross of two fils.

Repeat with included and exclusive taxes, loyalty and both tips.

Preserve final eligible tip residuals. Verify cumulative financial quantities, stock, costs and loyalty reversals.

### Cash guard

Use KWD 1.000 cash and KWD 2.250 card. Refuse a KWD 1.500 cash refund.

Test explicit, mixed, automatic and single-method cash allocation with missing, closed, foreign, unreadable and insufficient drawers.

Require complete rollback. Repeat with sufficient cash and count the refund once.

Pure noncash refunds follow existing policy.

Return an issued part while another remains unpaid. Preserve settlement, kitchen work, remaining obligations and table status.

## 17. Accounting

Exercise the shared helper for sales, receivables, free tracked products with positive cost, returns, later collections, store credit and applicable gift-card and advance paths.

| Configuration | Expected |
|---|---|
| Enabled and valid | Exactly one applicable balanced posting |
| Enabled with missing result | Complete rollback |
| Enabled with missing component | Complete rollback |
| Enabled with failed voucher | Complete rollback |
| Disabled | Preserve business effects without automatic GL entries |
| Successful replay | Same result without additional posting |

Verify saved COGS through reverse payment, zero-tick shares, cost changes and returns.

## 18. Receipts and reporting

Print from POS and Orders. Compare original table, order, part number and count, invoice, exact shares, accepted instructions, financial components, tips, loyalty, credit, ordered gross tenders and change.

Reprint after menu changes and table reuse. Verify saved evidence and translated COPY.

Exercise Arabic and English at 58 mm, 80 mm and A4. Verify escaping and captured locale.

Printing failure preserves settlement. Pending attempts produce no sale receipt.

Prepare twenty orders producing sixty original invoices. Include returns, loyalty, receivables, advances, later payments and different periods.

Verify independent counts, exact rational quantities, original and net financial values, authorized links and independent operational and collection dates.

## 19. Isolation and migration

Use migrated PGlite with restricted roles, two tenants and two branches each.

Attempt invalid tenant, branch, order, part, customer, gift card, warehouse, serial, payment, invoice, return, receipt, refund list, count, replay and live-event access.

Verify concealed resources and no financial effects.

Exercise database ancestry independently of route authorization.

Upgrade a populated unsplit fixture. Preserve historical invoices, quantities and opening attribution.

Verify rollback of contradictory ancestry.

Use the supported no-shift, no-profile fixture for unchanged `cascadeDeleteTenant`.

Verify complete cleanup for one tenant and unchanged evidence for the other.

## 20. Responsive and connectivity checks

Run every changed screen at 390, 820, 1024 and 1440 px in Arabic RTL and English LTR.

Verify allocation, preview, confirmation, payment, Q4, terminal review, compensation, running bills, linked completion, receipts, returns, shifts and reports.

Check keyboard access, focus restoration, translations, Latin digits, Gregorian dates and tenant settings.

Require no page overflow, 44 × 44 px targets below 1024 px and complete internally scrolling phone tables with 12 px cells and 11 px headers.

Disconnect before confirmation, after confirmation, during preparation, after evidence and after commit with a lost response.

Verify no offline mutation, invoice, receipt or whole-bill fallback.

Reconnect and recover the original attempt before enabling collection.

Preserve conflicting offline evidence. Run ten interruption cases.

## 21. Acceptance record

| Criterion | Required sample |
|---|---|
| SC-001 | 60 bills across six currencies |
| SC-002 | 30 indivisible acceptance cases plus all 45 nonzero remainder classes |
| SC-003 | 30 item splits |
| SC-004 | 20 editing and undo operations |
| SC-005 | 30 settlement sequences |
| SC-006 | 20 interrupted or competing actions |
| SC-007 | 20 kitchen configurations and 10 failures with timing evidence |
| SC-008 | 20 shifts |
| SC-009 | 20 returns |
| SC-010 | 30 originals and 30 reprints |
| SC-011 | 20 orders and 60 original invoices |
| SC-012 | Two tenants, four branches and differentiated authority |
| SC-013 | Eight combinations per changed screen |
| SC-014 | 10 interruptions |
| SC-015 | Maximum accepted and rejected fixtures with 100 measured requests per operation and mode |

Record actual amounts, quantities, reservations, costs, balances, identities, counters, voucher counts, timings, query counts and memory measurements.

Record K2 execution separately.

## 22. Final gates

```text
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
npx playwright test --project=ui-workflows --grep "bill split"
```

Confirm intended test discovery and execution.

Record package evidence, independent heavy review, debate, findings disposition, migration number and historical data effects.

Include the results in the single feature PR.

This guide defines future verification. It does not claim implementation, migration execution or passing tests.
