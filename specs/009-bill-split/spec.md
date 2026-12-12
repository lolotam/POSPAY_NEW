# Feature Specification: Restaurant bill split (station 5.1)

**Feature Branch**: `spec/5-1-bill-split`

**Created**: 2026-12-12

**Status**: Draft revised after analysis round 1.

**Input**: Divide one saved dine-in restaurant bill into independently payable parts. Preserve one restaurant order, table and kitchen history. Issue a separate invoice and receipt for each settled part. Reconcile payments, outstanding allocations, returns, stock, shifts and accounting exactly.

**Delivery**: One integrated heavy PR.

## Clarifications

### Session 2026-12-12

- Q1: Which split modes in the pilot? → A (owner (card), 2026-12-12, relayed by PM): split by item (including shared items) and equal split only; no split by seat.
- Q2: How are the header discount and tip apportioned in an item split? → A (PM, 2026-12-12): automatically, in proportion to each part's discounted subtotal, exact to the minor unit. A tip that already existed on the bill before the split is shared proportionally; a tip a guest adds while paying their own part belongs to that part only.
- Q3: Where do equal-split remainder minor units go? → A (PM, 2026-12-12): one extra minor unit to each of the first parts, in ascending part order.
- Q4: Can unpaid parts change after the first payment? → A (owner (card), 2026-12-12, relayed by PM): unpaid parts may be merged back and split again, and a single remaining unpaid part may be redistributed directly (needs `manageSales`); paid parts and their invoices never change; no items are added after the first payment.
- Q5: Which tenders per part? → (owner (card), 2026-12-12, relayed by PM): every existing tender (including on-account, gift card and loyalty points) with its existing rules, applied separately to each part.
- Permissions and offline defaults in Assumptions are accepted (PM, 2026-12-12).
- D1: On-account settlement of a part? → B (owner (card), 2026-12-12, relayed by PM): today's rules apply unchanged; a customer with no configured credit limit is unlimited. 5.1 reuses the existing credit check and adds no new rule. Concurrency locking of the limit check is a general payments fix, not part of 5.1.
- D2: Loyalty redemption and earning per part? → A (PM, 2026-12-12; correctness fix): keep the existing pre-tip redemption maximum and minimum; an excessive redemption is rejected, never silently trimmed; earning and reversal use exact integer arithmetic, and a reversal is computed on cumulative returns minus earlier reversals.

## User Scenarios & Testing

### User Story 1 - Split by item and pay separately (Priority P1)

A cashier assigns items and quantities to guests. Each guest receives an independent invoice.

**Independent test**: Split a burger, salad and three teas on T7. Pay separately through POS and Orders. Compare invoices, receipts, kitchen work and table state.

**Acceptance scenarios**

1. A KWD 3.000 burger, KWD 1.500 salad and three KWD 0.250 teas total KWD 5.250. Moving the salad and two teas to part 2 produces KWD 3.250 and KWD 2.000.
2. Burgers with different modifiers and notes retain their own accepted prices and instructions.
3. Paying part 2 first by card issues one KWD 2.000 invoice. T7 remains occupied with KWD 3.250 outstanding.
4. Paying part 1 with KWD 1.000 cash and KWD 2.250 card issues one invoice with both tenders. The original order completes against its two invoices.
5. Previously submitted kitchen quantities remain unchanged.
6. Ordinary checkout still accepts multiple tenders against one invoice.

### User Story 2 - Divide equally (Priority P1)

A cashier divides a shared meal without assigning individual dishes or entering rounding differences.

**Independent test**: Divide KWD 10.000 into three parts. Settle in reverse order. Compare quantities, components and payments.

**Acceptance scenarios**

1. The preview shows KWD 3.334, 3.333 and 3.333 in ascending part order.
2. Paying part 3 first leaves the extra fils with part 1.
3. Each invoice identifies its exact share of a shared dish. Combined quantity equals one dish.
4. AED 10.00 produces AED 3.34, 3.33 and 3.33.
5. Discounts, taxes and tips reconcile. Payable amounts differ by at most one minor unit.
6. KWD 0.002 cannot fund three equal paying parts. Explain the refusal.

### User Story 3 - Preserve financial components (Priority P1)

A restaurant owner needs the accepted bill to reconcile exactly across separate invoices.

**Independent test**: Divide two discounted taxable items with an original tip. Compare every component.

**Acceptance scenarios**

1. Items worth KWD 6.000 and 4.000 with KWD 1.000 header discount, 5% exclusive tax and KWD 0.500 tip produce discounts of 0.600 and 0.400, taxes of 0.270 and 0.180, tips of 0.300 and 0.200, and totals of 5.970 and 3.980.
2. An exempt item receives none of another item's tax.
3. Included tax reconciles without increasing the payable amount again.
4. Display sorting cannot move a one-fils discount remainder.
5. Explicit settlement of a non-empty zero-value part produces an invoice and receipt without a payment or drawer movement.
6. Adding KWD 0.100 while paying part 2 changes its invoice to KWD 4.080. The original allocation remains KWD 3.980.

### User Story 4 - Correct and recover a split (Priority P1)

A cashier corrects an unpaid allocation and resumes a partly settled table safely across devices.

**Independent test**: Undo a three-part split, confirm another, settle one part and recover the remaining obligations on another device.

**Acceptance scenarios**

1. Before settlement and without payment protection, the cashier can move quantities and recalculate the allocation.
2. Undo restores the accepted running bill and kitchen history without financial effects.
3. Another authorized cashier sees all current parts, issued invoices and remaining obligations.
4. After settlement, ordinary editing, undo, new items, cancellation and whole-bill collection are refused.
5. A user with `manageRestaurantOrders`, `createSales` and `manageSales` can merge two unpaid parts and divide their balance again. Issued evidence remains unchanged.
6. The same authorized user can redistribute a single remaining unpaid part directly.
7. Two devices attempting the same settlement recover one invoice.
8. Interrupted completion after the last invoice leaves a paid bill awaiting recovery without another collection.
9. An uncertain physical collection remains protected until verified. A fully compensated partial approval can be released through authorized review.

### User Story 5 - Reconcile shifts (Priority P1)

A supervisor needs drawer and closing figures to reflect actual money kept by each shift.

**Independent test**: Compare mixed payments, change, later collections and refunds across two shifts.

**Acceptance scenarios**

1. KWD 20.000 opening cash plus KWD 5.000 received less KWD 1.750 change gives KWD 23.250.
2. Another KWD 0.500 cash and KWD 1.500 card gives KWD 23.750 expected cash and KWD 1.500 card.
3. An unpaid part appears in the outstanding table balance and contributes no drawer money.
4. A permitted shift close preserves unpaid parts. A later collection belongs to its collecting shift.
5. A cash collection or refund without an applicable open shift fails without financial effects.
6. A later collection against a completed order updates only the selected invoice's financial history.

### User Story 6 - Print and return a part (Priority P2)

A cashier finds, prints and refunds one guest's invoice independently.

**Independent test**: Reprint after table reuse. Return part of one invoice. Inspect the other invoice, kitchen, stock, drawer and reports.

**Acceptance scenarios**

1. A receipt identifies T7, the original order, issue-time part number and count, and invoice number. It contains only that part's details.
2. Reprinting after menu, tax or table changes uses saved values and translated COPY marking.
3. Returning one of two teas affects only its original invoice.
4. An invoice paid KWD 1.000 cash and KWD 2.250 card cannot refund KWD 1.500 cash.
5. Returning an issued part leaves other parts outstanding as before. No kitchen work repeats.
6. Three issued invoices produce three original sales and one restaurant order. Linked returns remain separate.

### Edge Cases

- Free items retain their quantities and adjustments. Empty parts are invalid.
- A completely free bill permits item division and explicit zero settlement.
- One remaining minor unit is allocated exactly once.
- Excessive, duplicate, withdrawn and unrelated quantities are refused.
- Billing changes preserve partly submitted kitchen quantities and batch membership.
- Failed automatic submission rolls back settlement.
- Lost payment responses require recovery before another collection.
- Unknown external outcomes block conflicting mutations.
- A refund never permits cancellation of an already issued bill.
- Table reuse cannot redirect old completion, payment or return actions.
- An inherited tax component with zero remaining taxable basis retains its source identity.
- A financial share may have zero physical posting quantity.
- First settlement of such a share protects its indivisible stock against competing issuance.
- A disconnected device preserves confirmed results and unresolved evidence.

## Requirements

### Functional Requirements

#### Eligibility and split modes

- **FR-001**: Allow authorized splitting of a saved unpaid dine-in bill with a valid assigned table and positive billable quantities.
- **FR-002**: Support item division, including shared items, and equal division into at least two parts. Exclude seats.
- **FR-003**: Preserve one original order, table assignment and kitchen history.
- **FR-004**: Allow whole lines and positive available quantities at the permitted source precision. Preserve inherited exact fractions.
- **FR-005**: Retain source identity, accepted modifier-inclusive price, modifiers, instructions, performers and financial treatment.
- **FR-006**: Cover every billable quantity exactly once. Reject omissions, duplicates, excessive quantities, voided quantities, empty parts and unrelated references.
- **FR-007**: Represent equal financial shares exactly. Combined quantities must equal the original billable quantities.
- **FR-008**: Preview the table, order number, mode, numbered parts, items, exact shares, adjustments, individual totals and combined total.
- **FR-009**: Save the complete confirmed allocation atomically. Failure preserves the last confirmed state. Confirmation creates no financial, inventory or kitchen effect.
- **FR-010**: Give every confirmed part a stable UUID and visible number. Preserve retained identities and numbers. Never renumber issued parts. Retire replaced unpaid identities. Assign fresh UUIDs and available numbers in ascending order to new parts. Preserve issue-time numbers and counts.

#### Exact amounts and apportionment

- **FR-011**: Calculate amounts on the server from accepted order evidence. Reject contradictory client amounts, quantities, contents and adjustments.
- **FR-012**: Follow constitution II. Use integer minor units and scale 3 storage. KWD, BHD and OMR use three decimals. SAR, AED and QAR use two. Prohibit floating-point money.
- **FR-013**: Reuse station 5.0's accepted ring-time prices, discount allocation and half-up original-line tax calculation. Never reprice a split.
- **FR-014**: Conserve gross, every discount, each included and exclusive tax component, original tip, applicable accepted charge and total payable. Keep every payable amount nonnegative.
- **FR-015**: For proportional division, use exact eligible weights. Allocate floors, then largest fractional remainders. Break ties by ascending part number and stable source identity. Respect eligibility and capacity.
- **FR-016**: Allocate item-split adjustments automatically under Q2. No manual assignment is permitted.

  The header discount follows the accepted allocation to original lines, a divided line's gross and discount are shared by assigned quantity within gross capacity, the pre-split tip is proportional to each part's discounted subtotal, and a tip added while paying a part belongs to that part.

- **FR-017**: Apply fixed and percentage header discounts once. Retain accepted amount, type and reason.
- **FR-018**: Preserve each tax component's source, exemption, rate, account and treatment. Item division uses eligible discounted taxable weights under FR-015. Cap included tax by remaining discounted capacity. Equal division uses FR-022. Redistribution uses only inherited components. For inherited item division, use exact remaining source quantities when positive exclusive tax has zero eligible discounted weight. If included-tax capacity fails, divide inherited net and included contributions by exact source quantities and reconstruct gross. Never add included tax twice.
- **FR-019**: For proportional original-tip allocation, use eligible gross subtotals when all discounted weights are zero. If gross weights are also zero, divide equally among non-empty parts. Equal division follows FR-022.
- **FR-020**: Preserve an accepted service charge when supplied. Item shares follow its eligible discounted subtotals and accepted tax treatment. Equal division includes its payable components. Introduce no charge calculation or setting.
- **FR-021**: For equal division, assign the quotient of payable minor units and award one extra unit to each of the first remainder parts in ascending order.
- **FR-022**: Process discounted net excluding included tax, included tax, exclusive tax, applicable accepted charge and original tip as nonnegative contributions in stable source and component order. Use one continuous remainder cursor. Divide discounts separately and reconstruct gross.
- **FR-023**: Refuse equal division when payable minor units are fewer than parts. Require explicit settlement of every non-empty zero-value item part without a fabricated payment, change or cash movement.
- **FR-024**: Preserve reproducible allocations across devices, reopening, display order, payment order and menu changes. Apply the same rules to every permitted recalculation.

#### Editing, undo and concurrency

- **FR-025**: Before settlement, permit replacement, quantity changes, count changes, mode changes and undo when no payment is protected.
- **FR-026**: Undo restores accepted lines, customer, server, adjustments, table and kitchen history. Preserve allocation audit history.
- **FR-027**: Require undo before underlying order, customer, price, discount or tip changes. Preserve existing authorization and kitchen correction rules.
- **FR-028**: First settlement permanently freezes original bill contents and issued allocations and invoices. Refuse new items, cancellation and whole-bill settlement. With all three permissions in FR-064, allow merging all unpaid parts into one balance and dividing it again. Allow direct redistribution of a single remaining unpaid part. Preserve all unpaid quantities, components, inventory obligations and saved costs.
- **FR-029**: An explicit zero-value invoice and an authorized on-account invoice count as settlements.
- **FR-030**: Validate current state under lock. Require exact order versions for ordinary split mutations and part settlement. Apply the revision and invoice admission exceptions in the contracts. Reject conflicting actions without silently overwriting confirmed results.
- **FR-031**: Recover the same allocation, invoices, original obligations and outstanding amounts on authorized devices. Preserve station 5.0's live-update and reconciliation targets.
- **FR-032**: A definitive failure leaves the part unpaid. Protect uncertain or partly approved physical collections. Release only after verified completion, verified absence of retained money or authorized evidence of complete compensation. A compensated attempt creates no invoice, payment or financial reversal in PosPay.

#### Settlement and completion

- **FR-033**: Issue exactly one original sale, invoice and receipt per settled part. Never issue a whole-bill sale for a split order. Preserve unsplit uniqueness.
- **FR-034**: Allow settlement in any part order with eligible single or multiple tenders. Enforce the limits in the split contract.
- **FR-035**: Apply existing customer, profile, credit, gift-card, store-credit, balance, loyalty and authorization rules separately to each part.
- **FR-036**: Record only the selected invoice's authorized receivable. Accept an eligible customer without a configured limit under existing rules. Never invent cash. Permit later collections against the issued invoice, including after restaurant completion.
- **FR-037**: Debit accepted gift-card and store-credit amounts once. Apply loyalty to the selected invoice. Preserve minimum redemption and the pre-tip maximum. Reject excess. Use exact earning and cumulative reversal.
- **FR-038**: Keep original allocations, original tips, added tips, loyalty reductions, tender payments, store credit, receivables and change distinct. Let `P` be original payable, `A` allocated payable, `V` issued invoice amount, `L` accepted loyalty reduction and `H` added tip. Require all three equations.

  ```text
  sum(all current A) = P
  sum(issued V) + sum(issued L) + sum(unpaid A) = P + sum(issued H)
  sum(all V) + sum(all L) = P + sum(all H) after full settlement
  ```

  Linked returns affect net financial reporting separately. They never recreate an unpaid allocation.

- **FR-039**: Require full coverage by authorized tenders, credit or reductions. Preserve existing change rules. Send eligible credited excess to Customer Advances. Never apply it automatically to another part.
- **FR-040**: Recover a successful attempt's original result. Reject duplicate settlement without another invoice, payment, balance change, drawer movement, stock movement or posting.
- **FR-041**: POS and Orders share allocation and settlement rules. Both require explicit part selection. Neither collects the entire split automatically.
- **FR-042**: Keep the table occupied until completion. Show original total, issued parts and unpaid allocations, including zero-value parts. Accepted receivables count as issued obligations.
- **FR-043**: Complete the original order once after every current part has an invoice. Recover interrupted completion without another collection.
- **FR-044**: Preserve tracked-stock, cost and recipe responsibilities. Reserve an indivisible unit or serial at first settlement of any share, including a zero-tick share. Prevent competing issuance. Consume the reserved unit once through its assigned posting share. Preserve reservations through redistribution. Restore stock only through eligible physical returns.

#### Kitchen integrity

- **FR-045**: Allocation operations never submit, retract, duplicate, serve or close kitchen work.
- **FR-046**: First successful settlement submits all remaining original quantities under station 5.0 FR-031. Failure rolls back the batch and financial transaction.
- **FR-047**: Intermediate settlement preserves kitchen visibility and unpaid status. Never resend submitted quantities.
- **FR-048**: Final settlement applies station 5.0's dine-in departure rules. Preserve the first automatic batch's visibility until eligible departure.
- **FR-049**: Receipts, billing shares and returns never generate preparation instructions or alter preparation history.

#### Shift cash, returns and reporting

- **FR-050**: Every cash collection and cash refund requires an applicable open shift. Count each cash movement once in the drawer. Post it at most once in the ledger and exactly once when `autoPostSales` is on. Use `postIfEnabled`. An enabled required posting failure aborts the financial operation.
- **FR-051**: Apply F3 to actual money kept by method. Include eligible later collections and refunds. Deduct change once. Exclude unpaid amounts, voids and duplicate headers.
- **FR-052**: Shift detail and close agree to the minor unit. Attribute collections to the collecting opening. Preserve outstanding allocations and table ownership across permitted closure.
- **FR-053**: Apply B8 to one outstanding restaurant bill. Its remaining amount equals unpaid original allocations.
- **FR-054**: Permit authorized invoice-specific returns while other parts remain unpaid. Use saved quantities, components, prices and entitlements.
- **FR-055**: Cap returns by the selected invoice's remaining exact quantity or financial share. Never restore more physical stock than issued.
- **FR-056**: Preserve receivable, store-credit and tender limits. Cap each method by eligible net receipts less prior consumption. Require sufficient drawer cash for every positive cash refund.
- **FR-057**: Preserve original invoices and settlement history after returns. Never reopen a part or alter another obligation.
- **FR-058**: Count one original sale per issued invoice and one restaurant order per bill. Reconcile components, collections, receivables and returns independently.
- **FR-059**: Provide authorized navigation between each order, its invoices, payments and returns, and back to the original order and table.

#### Receipts

- **FR-060**: Print each invoice independently. Show original order, table, issue-time part number and count, and unique invoice number.
- **FR-061**: Item receipts show their assigned quantities and instructions. Equal receipts show exact shares and original quantity context.
- **FR-062**: Use saved discounts, taxes, tips, applicable charges, loyalty reductions, totals, authorized tenders, credit and positive change. Exclude other guests' payment details.
- **FR-063**: Preserve station 5.3 browser printing, supported sizes, translations and explicit COPY marking. Failed settlement produces no sale receipt.

#### Permissions, isolation and audit

- **FR-064**: Require `manageRestaurantOrders` and `createSales` together for preview, confirmation, replacement, undo and part settlement. Require both plus `manageSales` for post-settlement merge and redistribution, including their previews. Apply existing financial controls. Require `processReturns` and applicable original invoice and restaurant authority for returns. Splitting grants no additional authority.
- **FR-065**: Validate every resource against its authenticated tenant, company, business, original branch, financial parent and effective user scope.
- **FR-066**: Conceal inaccessible records and prevent unauthorized operations, replay, printing, reports and live updates.
- **FR-067**: Audit creation, allocation changes, undo, protection, evidence, review, settlement, recovery, completion, later collections and returns. Record user, time, order, affected parts, amounts, applicable opening and financial references.
- **FR-068**: Preserve previous and new allocation evidence, retired identities and successful operation history. Replay creates no duplicate success.

#### Connectivity and presentation

- **FR-069**: Require connectivity for split operations and part receipts. Never convert a known split to an offline unsplit sale.
- **FR-070**: Recover confirmed state and unresolved payments on reconnection. Preserve conflicting offline evidence without overwriting the split.
- **FR-071**: Support translated Arabic RTL and English LTR on every changed screen, message, receipt and report.
- **FR-072**: Support 390, 820, 1024 and 1440 px without horizontal page overflow. Require 44 × 44 px targets below 1024 px.
- **FR-073**: Keep every phone-table column with smaller text and internal horizontal scrolling. Never replace tables with cards.
- **FR-074**: Use Latin digits, Gregorian dates and tenant display, clock and time-zone preferences.

### Key Entities

- **Bill**. The original dine-in order owns one current allocation and its original financial and operational evidence.
- **Bill part**. An independently payable allocation with a stable identity, number, mode, financial components and at most one original invoice.
- **Part line**. An exact source share with accepted components, finite posting quantity, saved cost and applicable physical assignment.
- **Part payment**. An authorized collection against one invoice with method, amount, change, financial history and opening attribution.
- **Protected attempt**. One immutable financial preparation with revisioned physical evidence and a recorded disposition.

## Success Criteria

| ID | Measurable outcome |
|---|---|
| SC-001 | 60 bills across six GCC currencies, including 30 item and 30 equal splits. Zero component differences. |
| SC-002 | At least 30 indivisible equal splits across counts 2–10. Maximum difference one minor unit. Reopening and reverse payment change zero allocations. Separately test all 45 nonzero remainder classes. |
| SC-003 | 30 item splits with partial quantities, modifiers, shared and free items. Exact coverage and zero voided quantities. |
| SC-004 | 20 edits and undo operations. Exact restoration and zero financial movements. |
| SC-005 | 30 settlement sequences. One invoice per settled part. No additional bill sale or premature release. |
| SC-006 | 20 interrupted or competing operations. One accepted outcome per exclusive resource. Zero duplicate effects or lost confirmed edits. Nonfinancial winners create zero financial effects. |
| SC-007 | 20 kitchen configurations and 10 failed submissions. Exact submission and rollback. Meet station 5.0's 2-second normal, 20-second recovery and applicable 60-second late-commit targets. |
| SC-008 | 20 shifts. Zero difference between actual money kept, shift detail and closing figures. |
| SC-009 | 20 returns. No quantity, financial, stock, cost or tender overrun. |
| SC-010 | 30 original receipts and 30 reprints. Exact saved evidence and translated COPY on every explicit reprint. |
| SC-011 | 20 orders and 60 original invoices. Exact independent aggregates after returns. |
| SC-012 | Two tenants, two branches each and differentiated permissions. Zero unauthorized operations or disclosures. |
| SC-013 | Eight language and viewport combinations per changed screen. All responsive requirements pass. |
| SC-014 | 10 connectivity interruptions. Zero offline split invoices or duplicate collections. Every confirmed allocation recoverable. |
| SC-015 | Accept up to 50 current parts and 2,000 expanded lines within writer limits. Meet the query, memory and p95 thresholds in quickstart §5. Reject excess before expansion. |

## Assumptions

- The recorded decisions are final. No product question remains open.
- Ordinary split authority means `manageRestaurantOrders` and `createSales` together. Q4 also requires `manageSales`.
- All split operations are online. Existing eligible unsplit offline behaviour remains unchanged.
- Guests can group items manually. Seat assignment is excluded.
- The accepted customer and tax treatment apply to every part.
- The first settlement freezes original bill contents and issued allocations. Only authorized Q4 operations can repartition unpaid allocations.
- Further ordering requires a separate eligible order after completion.
- An authorized receivable settles the restaurant obligation. Collection may occur later.
- Existing invoice-linked return and shift-close policies remain in force.
- The acceptance samples supplement the restaurant pilot rehearsal.

### Dependencies

- Merged station 5.0 implementation, including B9, tracked-product and GL parity, passing comparison and linked-tip recovery.
- The three general payments fixes covering credit-limit concurrency, loyalty correctness and later noncash collection attribution. Verify their merged evidence separately.
- Shared `postIfEnabled` on `main`.
- Existing tender, balance, inventory, invoice, return, F3 and B8 behaviour.
- Station 5.3 saved-sale printing and stations 5.6/5.7 unsplit recovery contracts.
- Constitution 1.1.1 and the heavy delivery pipeline.

### Out of scope

- Seat allocation, service-charge creation, kitchen routing and scheduled preparation.
- Offline split operations or independent offline part reconciliation.
- Cross-table splits, separate-order combinations and post-settlement table merging.
- Floor maps, reservations and staff-transfer policy changes.
- Takeaway, delivery and non-restaurant splits.
- Arbitrary cashier-entered part totals.
- Different customers or tax policies per part.
- New tender, loyalty, refund, numbering or shift-close policies.
- General payments fixes owned by the payments lead.
- Historical cleanup, unused extension points and the complete pilot rehearsal.
