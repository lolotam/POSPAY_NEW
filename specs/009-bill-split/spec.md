# Feature Specification: Restaurant bill split (station 5.1)

**Feature Branch**: `spec/5-1-bill-split`

**Created**: 2026-12-12

**Status**: Draft

**Input**: Let a dine-in restaurant divide one running table bill into several independently payable parts. Guests can pay for their own items or share the bill equally. Each settled part has its own invoice and receipt. The original bill retains every item, adjustment and kitchen instruction exactly once. The table stays occupied until all parts are settled and the order completes. Payments, returns, shift cash and reports must reconcile exactly. This is a heavy-tier station because it changes financial settlement.

## Clarifications

### Session 2026-12-12

- Q1: Which split modes in the pilot? → **Pending owner.** Working default A: by item and equal split only; split by seat is out of the pilot. A different answer adds or removes a mode without changing the part model.
- Q2: How are the header discount and tip apportioned in an item split? → A (PM, 2026-12-12): automatically, in proportion to each part's discounted subtotal, exact to the minor unit. A tip that already existed on the bill before the split is shared proportionally; a tip a guest adds while paying their own part belongs to that part only.
- Q3: Where do equal-split remainder minor units go? → A (PM, 2026-12-12): one extra minor unit to each of the first parts, in ascending part order.
- Q4: Can unpaid parts change after the first payment? → **Pending owner.** Working default A: unpaid parts may be merged back into one remaining balance and split again (needs `manageSales`); paid parts and their invoices never change; no items are added after the first payment.
- Q5: Which tenders per part? → **Pending owner.** Working default A: every existing tender (including on-account, gift card and loyalty points) with its existing rules, applied separately to each part.
- Permissions and offline defaults in Assumptions are accepted (PM, 2026-12-12).
- D1: On-account settlement of a part? → **Pending owner (with Q5).** Working default A: a part may be settled on account only when the customer has a positive configured credit limit; the limit check counts the customer's tenant-wide outstanding debt and is safe against concurrent sales.
- D2: Loyalty redemption and earning per part? → A (PM, 2026-12-12; correctness fix): keep the existing pre-tip redemption maximum and minimum; an excessive redemption is rejected, never silently trimmed; earning and reversal use exact integer arithmetic, and a reversal is computed on cumulative returns minus earlier reversals.
- Q4 detail (working default A): a single remaining unpaid part may also be redistributed directly, without a merge.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Split a table bill by item and pay separately (Priority: P1)

As a cashier, I want to move items and quantities between bill parts so each guest can pay for what they ordered and receive a separate invoice.

**Why this priority**: Today a cashier can accept several tenders against one invoice. Guests who need separate invoices cannot settle their own items independently.

**Independent Test**: Open a table with a burger, a salad and three teas. Divide the items between two parts. Pay each part separately. Compare the invoices, receipts, table state and kitchen work with the original bill.

**Acceptance Scenarios**:

1. **Given** table T7 has a burger worth KWD 3.000, a salad worth KWD 1.500 and three teas worth KWD 0.250 each, **When** the cashier moves the salad and two teas to a second part, **Then** part 1 contains the burger and one tea worth KWD 3.250, part 2 contains the salad and two teas worth KWD 2.000, and the bill remains KWD 5.250.
2. **Given** two burgers have different modifiers and preparation notes, **When** the cashier moves one burger to another part, **Then** each burger retains its original price, modifiers and notes.
3. **Given** the split is confirmed, **When** the cashier pays part 2 first by card, **Then** one invoice for KWD 2.000 is issued, part 1 remains outstanding for KWD 3.250 and T7 stays occupied.
4. **Given** only part 1 remains outstanding, **When** the cashier pays KWD 1.000 in cash and KWD 2.250 by card, **Then** part 1 receives one invoice with both tenders and the order completes against its two invoices.
5. **Given** the original items have already been sent to the kitchen, **When** the cashier splits the bill and settles its parts, **Then** no item is sent again and no preparation instruction is withdrawn.
6. **Given** the cashier chooses ordinary checkout without splitting, **When** the cashier accepts cash and card, **Then** the existing single-invoice checkout remains available.

---

### User Story 2 - Divide the bill equally (Priority: P1)

As a cashier, I want to divide a table bill equally among a chosen number of guests, including shared dishes that cannot be divided into whole units.

**Why this priority**: Guests often share a meal without assigning individual dishes. The cashier needs an exact division without calculating or entering the difference manually.

**Independent Test**: Divide a KWD 10.000 bill containing a shared dish into three parts. Settle them in reverse order. Verify the invoices, component amounts, item quantities and combined payment.

**Acceptance Scenarios**:

1. **Given** a KWD 10.000 bill, **When** the cashier requests three equal parts, **Then** the preview shows KWD 3.334, KWD 3.333 and KWD 3.333 in part-number order.
2. **Given** the same confirmed split, **When** part 3 is paid first, **Then** its amount remains KWD 3.333 and the extra fils stays with part 1.
3. **Given** one shared dish and three equal parts, **When** all three invoices are issued, **Then** each identifies its share of the dish and the combined quantity sold is exactly one dish.
4. **Given** an AED 10.00 bill, **When** it is divided equally into three parts, **Then** the amounts are AED 3.34, AED 3.33 and AED 3.33.
5. **Given** a bill with discounts, tax and a tip, **When** the cashier divides it equally, **Then** the payable amounts differ by at most one minor unit and every component reconciles to the original bill.
6. **Given** a bill worth KWD 0.002, **When** the cashier requests three equal paying parts, **Then** the system refuses the split and explains that there are fewer payable minor units than parts.

---

### User Story 3 - Preserve discounts, tax and tips across invoices (Priority: P1)

As a restaurant owner, I want the same total revenue, discount, tax and tip whether the guests pay together or separately.

**Why this priority**: Independent calculations for each invoice can charge guests too much or too little and produce incorrect tax and sales reports.

**Independent Test**: Prepare a bill with two items, an order discount, exclusive tax and a tip. Record the accepted amounts. Split it by item and compare each component across the invoices.

**Acceptance Scenarios**:

1. **Given** items worth KWD 6.000 and KWD 4.000, a header discount of KWD 1.000, exclusive tax of 5% on both discounted items and a tip of KWD 0.500, **When** each item becomes a separate part, **Then** the discounts are KWD 0.600 and KWD 0.400, the taxes are KWD 0.270 and KWD 0.180, the tips are KWD 0.300 and KWD 0.200, and the parts total KWD 5.970 and KWD 3.980.
2. **Given** one taxable item and one exempt item, **When** they move to different parts, **Then** the exempt item carries no tax and the taxable item retains its applicable tax.
3. **Given** a tax-inclusive item, **When** its quantity is divided between parts, **Then** the combined included tax equals the original included tax and is never added to the payable amount again.
4. **Given** a discount worth KWD 0.001 shared by three equally eligible lines, **When** their display order changes, **Then** the same line retains the extra discount fils.
5. **Given** a part contains only fully discounted items and has no other payable amount, **When** the cashier confirms its settlement, **Then** it receives a zero-value invoice and receipt without a payment or drawer movement.

---

### User Story 4 - Correct an unpaid split and resume a partly paid bill (Priority: P1)

As a cashier, I want to correct a split before collection and resume the remaining parts safely after another guest has paid.

**Why this priority**: A table may stay open across devices, cashiers and shifts. An accidental change must never invalidate an issued invoice or collect the same amount twice.

**Independent Test**: Create a three-part bill. Undo it, confirm a new split, pay one part, reopen the table on another device and finish the outstanding parts.

**Acceptance Scenarios**:

1. **Given** a confirmed split with no settlement or unresolved payment attempt, **When** the cashier moves a quantity between parts, **Then** every affected amount is recalculated and the original bill total is unchanged.
2. **Given** no part has been settled, **When** the cashier undoes the split, **Then** the original running bill is restored with its accepted quantities, prices, adjustments and kitchen state. No invoice is issued.
3. **Given** one of three parts has been settled, **When** another authorized cashier opens the running bill, **Then** the cashier sees all three parts, the settled invoice, the two outstanding amounts and the remaining balance.
4. **Given** one part is settled, **When** the cashier tries to move an item, undo the split, cancel the order or collect the entire original bill, **Then** the action is refused and all confirmed amounts remain unchanged.
5. **Given** one of three equal parts is settled, **When** a user with `manageSales` merges the two unpaid parts and splits the remaining balance in two, **Then** the settled invoice is unchanged, the two new parts sum exactly to the remaining balance and the action is audited (Q4 working default).
5. **Given** two devices display the same unpaid part, **When** both attempt to settle it, **Then** only one settlement succeeds and both devices recover the same invoice.
6. **Given** the last payment succeeded but order completion was interrupted, **When** the cashier reopens the table, **Then** the bill is shown as paid and awaiting completion. Recovery uses the issued invoices without collecting money again.

---

### User Story 5 - Reconcile separate payments with the shift (Priority: P1)

As a shift supervisor, I want the drawer and payment summary to reflect exactly what each cashier collected from the table.

**Why this priority**: Several invoices and several tenders create more opportunities to count the same cash twice or assign it to the wrong shift.

**Independent Test**: Settle two parts with cash and card. Give change on one part. Compare the shift screen, closing figures and sales report. Repeat with an outstanding part carried into another shift.

**Acceptance Scenarios**:

1. **Given** an opening cash balance of KWD 20.000 and a part worth KWD 3.250, **When** the cashier receives KWD 5.000 in cash and gives KWD 1.750 change, **Then** expected cash becomes KWD 23.250.
2. **Given** a second part worth KWD 2.000, **When** the cashier accepts KWD 0.500 in cash and KWD 1.500 by card, **Then** expected cash becomes KWD 23.750 and the card collection is KWD 1.500.
3. **Given** one part remains unpaid at shift close, **When** the supervisor reviews the shift, **Then** the outstanding table and balance are visible and the unpaid amount contributes nothing to expected cash.
4. **Given** the existing shift-close policy permits closure with an outstanding part, **When** another cashier collects that part during a later shift, **Then** the collection belongs to the later shift and the earlier closing figures remain unchanged.
5. **Given** no applicable shift is open, **When** a cashier attempts a cash settlement or cash refund, **Then** the action is refused without changing the bill or drawer.

---

### User Story 6 - Print and return an individual part (Priority: P2)

As a cashier, I want to find, print and refund one guest's invoice without changing what the other guests paid.

**Why this priority**: Separate invoices must remain independently traceable after checkout, including when a guest returns before the other guests have paid.

**Independent Test**: Settle two parts using different tenders. Reprint one invoice after the table is reused. Process a partial return against it and inspect the remaining invoice, kitchen, stock and shift figures.

**Acceptance Scenarios**:

1. **Given** part 2 of 3 on T7 has been settled, **When** the cashier prints its receipt, **Then** it identifies T7, the original order, part 2 of 3 and its own invoice number. It shows only that part's sale details and tenders.
2. **Given** the menu price, tax settings or table assignment later change, **When** the cashier reprints the invoice, **Then** the receipt shows the original saved values and a translated COPY marking.
3. **Given** part 1 contains two teas and part 2 contains one tea, **When** the cashier returns one tea against part 1, **Then** only part 1's remaining returnable quantity and refundable amount decrease.
4. **Given** a guest paid KWD 1.000 in cash and KWD 2.250 by card, **When** the cashier requests a KWD 1.500 cash refund against that invoice, **Then** the system refuses the excess cash refund.
5. **Given** part 1 is refunded while part 2 is unpaid, **When** the cashier reopens the table, **Then** part 1 retains its invoice and refund history, part 2 retains its amount, and no kitchen work is repeated.
6. **Given** a completed table with three invoices, **When** the owner reviews sales and restaurant orders, **Then** the reports show one restaurant order, three sales and any linked returns without counting the original bill as another sale.

---

### Edge Cases

- **Remainder cents or fils.** Equal shares use stable part numbers. Payment order, display sorting and reopening cannot move the remainder.
- **A fully discounted part.** Retain its original lines and discount. Collect only any remaining permitted charges. A zero balance requires explicit settlement without a tender.
- **A zero-value part.** A genuine free item can belong to a part. An empty part cannot be confirmed. An entirely free bill can be split by item. Equal division requires a positive payable amount for each part.
- **One remaining minor unit.** Allocate it once. Never round it away or charge it to several parts.
- **A quantity exceeds the available quantity.** Refuse the move. Preserve the last confirmed allocation.
- **An item is partly sent to the kitchen.** Moving its billing quantity does not change its sent or unsent quantities, batch membership or preparation status.
- **A split contains unsent items.** The first successful part settlement submits all outstanding kitchen quantities under station 5.0. A failed submission prevents that settlement.
- **Another device edits the bill during payment.** Accept only an action based on the current confirmed bill and split. Refuse the conflicting action and show the latest state.
- **Payment succeeds but the response is lost.** Recover the existing invoice before allowing another attempt. Leave an unknown outcome visibly unresolved.
- **A refund follows a part payment.** Limit the return to that invoice. Preserve the allocations and settlement status of every other part.
- **The whole bill is cancelled after one part is paid.** Refuse cancellation, including after a refund. Use authorized sale returns for issued invoices.
- **The shift closes with unpaid parts.** Apply the existing open-bill shift-close policy. Preserve the outstanding parts and their table. Never create a payment to balance the shift.
- **The bill changes before the first payment.** Require the cashier to undo the split before changing the underlying order, customer or financial adjustments. Recalculate from the newly accepted bill.
- **An electronic payment is pending.** Prevent replacement payment, split changes and cancellation until the outcome is known.
- **A table is reused.** An old invoice, retry or refund cannot change the new running bill or release its table.
- **Connectivity is lost.** Preserve confirmed server results. Disable split changes and new split settlements until the current bill and any pending payment are verified online.

## Requirements *(mandatory)*

### Functional Requirements

#### Eligibility and split modes

- **FR-001**: The system MUST allow an authorized cashier to split a saved, unpaid dine-in restaurant bill with an assigned table and at least one billable line.
- **FR-002**: The system MUST support splitting by item and equal division into a chosen whole number of parts greater than one. Split by seat is out of the pilot (Clarifications Q1, working default pending owner).
- **FR-003**: The system MUST keep all parts on the original restaurant order and table. A split MUST NOT create another restaurant order, table assignment or kitchen order.
- **FR-004**: The cashier MUST be able to move a whole line or an available positive quantity to another part. The quantity MUST respect the original item's permitted quantity precision.
- **FR-005**: Each allocated quantity MUST retain its source line, accepted modifier-inclusive price, modifiers, notes and applicable financial treatment. Identical items with different instructions MUST remain distinguishable.
- **FR-006**: The confirmed allocation MUST contain every billable quantity exactly once. The system MUST refuse missing quantities, duplicate quantities, excessive quantities, voided quantities, empty parts and references to unrelated lines.
- **FR-007**: Equal division MUST support shared items regardless of whether their physical quantities divide evenly. Each invoice MUST identify its financial share of the original quantity. The combined shares MUST represent the exact original quantity without rounding physical quantities into extra or missing units.
- **FR-008**: Before confirmation, the cashier MUST see the table, original order number, split mode, numbered parts, allocated items or shares, adjustments, total of each part and combined total.
- **FR-009**: Confirming a split MUST save the complete allocation together. A failed confirmation MUST leave the last confirmed bill unchanged. Confirmation alone MUST create no sale, payment, stock movement or ledger posting.
- **FR-010**: Each confirmed part MUST have a stable identity and a visible number within the bill. Its number MUST remain unchanged after the first settlement.

#### Exact amounts and apportionment

- **FR-011**: The server MUST calculate the accepted original bill and every part from the confirmed restaurant order and its authorized adjustments. It MUST reject conflicting client totals, line contents, quantities, adjustments and payment amounts.
- **FR-012**: Money MUST follow constitution II and K1. Use exact integer minor units for calculations and scale 3 for stored money. KWD, BHD and OMR use three decimal places. SAR, AED and QAR use two. Floating-point money is prohibited.
- **FR-013**: The original bill MUST use station 5.0's accepted ring-time prices, discount allocation and tax calculation. Round half-up per original line to the currency's minor unit. Splitting MUST NOT reprice the order or independently round the same original charge several times.
- **FR-014**: For every confirmed split, the sum of the parts MUST equal the original bill for gross subtotal, each discount, each tax component, included tax, exclusive tax, tip, applicable service charge and total payable. No part may have a negative payable amount.
- **FR-015**: For proportional allocation, the system MUST calculate each exact share using the eligible weights. Assign whole minor units first by rounding down. Distribute the remaining units one at a time to the largest fractional remainders. Break ties by ascending part number, then stable source-line identity where needed. Never allocate to an ineligible recipient or exceed the amount available to discount.
- **FR-016**: An item split MUST preserve the accepted header-discount allocation to eligible original lines. When a line is divided, allocate its gross amount and discount across its assigned quantities proportionally. Keep each discount within its allocated gross amount. Allocate the accepted bill tip in proportion to each part's discounted subtotal. Allocation is automatic; the cashier cannot assign either amount manually. A tip added while paying a part belongs to that part only (Clarifications Q2).
- **FR-017**: A fixed or percentage header discount MUST be applied once to the original bill. Preserve its accepted amount, type and reason. No part may apply the original fixed amount again or recalculate a percentage independently.
- **FR-018**: Each original line's rounded tax components MUST follow that line. For a divided line, allocate each component proportionally to the corresponding discounted taxable shares using FR-015. Preserve exemptions and tax rates. Included tax remains inside the price. Only exclusive tax increases the payable amount.
- **FR-019**: A positive tip MUST be allocated once. If all discounted subtotal weights are zero, use the eligible original gross subtotals. If those are also zero, divide the tip equally among the non-empty parts.
- **FR-020**: When station 5.2 supplies an accepted service charge, its item-split shares MUST follow the eligible discounted subtotals used for that charge. Its tax MUST follow its accepted tax treatment. Equal splits MUST include it in the equal allocation. Station 5.1 MUST NOT introduce or calculate a new service charge.
- **FR-021**: Equal division MUST assign each part the whole-number quotient of the original payable minor units divided by the number of parts. Assign one additional minor unit to each of the first remaining parts in ascending number order. (Clarifications Q3.)
- **FR-022**: Equal division MUST preserve both the target payable amounts from FR-021 and the original component totals. Allocate the discounted amounts excluding included tax, included tax, exclusive tax, tip and applicable charge as separate non-negative contributions. Divide each contribution equally and distribute its remaining units to consecutive parts, continuing from the next part after the previous remainder. Use stable source-line and component order. Allocate discounts separately and restore each gross share from its discounted share and discount. Never add included tax twice.
- **FR-023**: Equal division MUST refuse a number of parts greater than the positive payable minor units. Item splitting MUST permit a non-empty zero-value part. An authorized cashier MUST explicitly settle it without a fabricated tender, change or drawer movement.
- **FR-024**: The confirmed allocation MUST remain reproducible after reopening, changing devices, changing payment order or changing the menu. Any permitted recalculation before settlement MUST use the same remainder rules.

#### Editing, undo and concurrent actions

- **FR-025**: Before the first settlement, the cashier MUST be able to change item allocations, change the number of parts, switch split mode or undo the split, provided no payment outcome is unresolved.
- **FR-026**: Undo MUST restore the original unsplit bill with its confirmed lines, amounts, customer, table, assigned server and kitchen history. It MUST retain the split audit history and create no financial effect.
- **FR-027**: An underlying order change, customer change, price change, discount change or tip change MUST require undoing the unpaid split first. Existing authorization and kitchen correction rules apply to the subsequent order change.
- **FR-028**: After the first part is settled, the system MUST freeze that part, its invoice and the original bill's lines. It MUST refuse new items, whole-bill cancellation and changes to settled parts. Authorized staff (`manageSales`) MAY merge all unpaid parts back into one remaining balance and split that balance again by item or equally; the remaining balance MUST stay exact and every issued invoice unchanged (Clarifications Q4, working default pending owner).
- **FR-029**: A settled zero-value part or an authorized on-account invoice MUST count as a settlement for locking and completion.
- **FR-030**: Every split change and settlement MUST check the current confirmed bill, allocation and payment state. Conflicting actions MUST NOT silently overwrite an accepted change. The cashier MUST see the latest confirmed state before retrying.
- **FR-031**: Authorized devices MUST receive confirmed split changes, settlements and completion through the existing running-bill behaviour. Reopening MUST restore the same parts, invoice references, paid amounts and outstanding balance.
- **FR-032**: A declined or definitively failed payment MUST leave the affected part unpaid. An unresolved payment MUST remain visible and block conflicting settlement or editing until verified.

#### Part settlement and table completion

- **FR-033**: Each settled part MUST produce exactly one independent sale with its own invoice number and receipt. A split bill MUST NOT produce an additional whole-bill sale. Station 5.0's single-sale limit continues to apply to unsplit bills and applies separately to each confirmed part of a split bill.
- **FR-034**: The cashier MUST be able to select and settle any outstanding part first. Each part MUST support the existing eligible payment methods and multiple tenders within the same invoice.
- **FR-035**: The system MUST apply existing customer, profile, tender, balance, credit-limit and authorization rules separately to each part. On-account, gift-card and loyalty-point settlement are permitted per part under their existing rules (Clarifications Q5, working default pending owner).
- **FR-036**: When permitted, on-account settlement MUST identify the authorized customer and record only that part's receivable. It MUST NOT record uncollected money as cash. A later payment MUST remain linked to that invoice.
- **FR-037**: Gift-card and store-credit use MUST reduce the applicable balance only by the value accepted for that part. Loyalty redemption MUST reduce only that part's amount due. Existing earning and redemption rules MUST apply once to the eligible amounts of each invoice. The same balance or points MUST NOT be spent twice.
- **FR-038**: The system MUST keep the original allocated amounts distinguishable from subsequent part-specific loyalty redemption, credit use, payments and change. The sum of the invoice amounts plus any separately applied loyalty reductions MUST reconcile to the original allocated bill.
- **FR-039**: A part MUST settle only when its full amount is covered by valid tenders, permitted credit or authorized reductions. Tender change MUST follow existing rules. Credited overpayment MUST go to Customer Advances and MUST NOT reduce another part's balance automatically.
- **FR-040**: Repeating a successful settlement MUST return the original invoice. A different attempt against an already settled part MUST NOT create another sale, payment, balance change, drawer movement, inventory deduction or ledger posting.
- **FR-041**: POS checkout and settlement from Orders MUST recognize the same split and outstanding balance. Neither path may collect the original whole bill or automatically settle other parts.
- **FR-042**: The table MUST remain occupied while any part is outstanding. The running bill MUST show the original total, settled parts, outstanding parts and remaining amount to settle. A receivable already accepted on account MUST NOT appear as an unsettled table part.
- **FR-043**: The final successful part settlement MUST allow the original restaurant order to complete once. If completion is interrupted, the bill MUST remain paid and awaiting completion under station 5.0. Recovery MUST use the existing part invoices.
- **FR-044**: Sale posting, tracked stock consumption and recipe consumption MUST preserve their existing financial and completion responsibilities. Across all parts, the original billable quantities MUST affect stock and cost exactly once. Equal financial shares MUST NOT multiply physical stock consumption.

#### Kitchen integrity

- **FR-045**: Creating, editing, confirming or undoing a split MUST NOT submit, retract, duplicate, serve, close or otherwise change kitchen work. Billing allocations MUST remain independent of kitchen batch allocations.
- **FR-046**: At the first part settlement, all remaining unsent quantities on the original order MUST follow station 5.0 FR-031. A failed automatic send MUST leave no new invoice, payment, cash movement or kitchen batch.
- **FR-047**: A partial settlement MUST NOT close the bill's kitchen lines or mark the entire order paid. Subsequent part settlements MUST NOT resend submitted quantities.
- **FR-048**: The final settlement MUST apply station 5.0's dine-in kitchen departure rules to the original bill. Preserve the existing visibility rule for a batch automatically submitted during settlement. A split MUST NOT create separate kitchen tickets for the financial parts.
- **FR-049**: Billing shares, receipt printing and financial returns MUST NOT change preparation history or generate new preparation instructions.

#### Shift cash, returns and reporting

- **FR-050**: Every cash collection and cash refund MUST require an applicable open shift. Each cash movement MUST be counted once in the drawer and posted once in the ledger.
- **FR-051**: Expected amounts by method MUST follow owner rule F3. Use the actual money kept by each shift, including applicable later collections and refunds. Deduct change from cash. Exclude unpaid amounts, voided movements and duplicate invoice-header amounts.
- **FR-052**: The shift screen and shift close MUST agree to the minor unit. A part collected in another shift MUST affect the collecting shift. Closing a shift MUST NOT settle outstanding parts, release their table or erase their confirmed allocation.
- **FR-053**: A partly settled table MUST appear as one outstanding restaurant bill under the existing open-bill shift-close policy. Its outstanding amount MUST equal the sum of unsettled parts.
- **FR-054**: Authorized staff MUST be able to initiate a return against a specific issued part invoice, including while other parts remain unpaid. The return MUST use the invoice's saved quantities, allocated prices, discounts, tax and remaining refundable amounts.
- **FR-055**: An item return MUST be limited to the original part's remaining returnable quantity. An equal-share return MUST be limited to that invoice's remaining financial share. Combined returns MUST NOT exceed the original quantities or restore physical stock more than once.
- **FR-056**: Refunds MUST preserve existing tender, receivable, store-credit and drawer limits. A refund to any method MUST NOT exceed the net amount received by that method on the selected invoice, less earlier refunds against it. Cash refunds MUST fit the available drawer cash.
- **FR-057**: A return MUST retain the original invoice and its settlement history. It MUST NOT reopen a settled part, move its balance to another guest, alter another invoice or permit cancellation of a partly settled bill.
- **FR-058**: Sales reports MUST count one sale per issued part invoice. Restaurant order and table reports MUST count one original order. Revenue, discounts, tax, tips, applicable charges, tender totals and returns MUST reconcile without an additional whole-bill sale.
- **FR-059**: Authorized staff MUST be able to trace a restaurant bill to all its invoices, payments and returns, and each invoice back to its original bill and table.

#### Receipts

- **FR-060**: Each settled part MUST have an independently printable receipt from its saved sale. The receipt MUST identify the original order, table, part number, total number of parts and unique invoice number.
- **FR-061**: An item-split receipt MUST show only that part's quantities, items, modifiers, notes and amounts. An equal-split receipt MUST identify the financial share of the original items without implying that the guest purchased the full original quantities.
- **FR-062**: Each receipt MUST show its saved adjustments, applicable tax breakdown, tip, applicable service charge, loyalty reduction, total, tenders, permitted credit and positive change. It MUST NOT show another guest's payment details.
- **FR-063**: Receipt printing and reprinting MUST follow station 5.3. Use saved sale values without recalculating amounts. Preserve Arabic and English browser printing, supported paper sizes and the translated COPY marking. A failed payment MUST NOT produce a sale receipt.

#### Permissions, isolation and audit

- **FR-064**: Creating, changing and undoing an unpaid split MUST require the user's existing restaurant-order management permission. Settlement and returns MUST additionally require their existing financial permissions. Splitting MUST NOT grant discount, price-change, cancellation, credit or refund authority.
- **FR-065**: Every bill, part, part line, payment, invoice and return MUST belong to the same tenant and branch as the original bill. Every supplied reference MUST be validated against the authenticated tenant, company, business, branch and user permissions.
- **FR-066**: Users MUST NOT discover, view, change, settle, print, refund or receive updates for a split outside their authorized scope. Cross-tenant and cross-branch references MUST be refused without disclosing unrelated records.
- **FR-067**: The audit history MUST record split creation, mode, allocations, changes, undo, settlement, payment recovery, completion and linked returns. Each entry MUST identify the responsible user, time, bill, affected parts, relevant amounts, shift when applicable and resulting invoice or return reference.
- **FR-068**: Allocation changes MUST retain the previous and new quantities and amounts. Undo MUST retain the original split history. A retry MUST NOT appear as a second successful financial action.

#### Connectivity, language and responsive behaviour

- **FR-069**: Split creation, editing, undo and settlement MUST require connectivity. A known split bill MUST NOT be converted into an offline unsplit sale or issued an offline part receipt.
- **FR-070**: On reconnection, the cashier MUST recover the current confirmed split and verify unresolved payments before collecting more money. A conflicting offline action MUST follow the existing reconciliation rules without overwriting a confirmed split.
- **FR-071**: Every changed screen, confirmation, error, receipt and report MUST support Arabic RTL and English LTR. All new text MUST be translated.
- **FR-072**: Every changed screen MUST work at 390, 820, 1024 and 1440 px in both languages without horizontal page scrolling. Touch targets MUST measure at least 44 × 44 px below 1024 px.
- **FR-073**: On phones, tabular lists MUST keep every column, use a smaller font and scroll horizontally inside their own container when necessary. They MUST never become cards.
- **FR-074**: Numbers MUST use Latin digits. Dates MUST be Gregorian. Dates and times MUST follow the tenant's display and time-zone settings.

### Key Entities *(include if feature involves data)*

- **Bill**: The original running dine-in restaurant order. It identifies the tenant, branch, table, order number, assigned server, customer when present, accepted lines, currency, adjustments, totals, kitchen work and settlement state. It owns one confirmed split at a time.
- **Bill part**: An independently payable allocation of the bill. It has a stable identity, visible part number, split mode, allocated amounts, outstanding or settled state and at most one issued sale invoice. Its invoice retains its own payment and return history.
- **Part line**: The share of an original bill line assigned to one part. It identifies the source line, allocated quantity or exact financial share, accepted price, modifiers, notes, discount, tax components and payable contribution. It does not create kitchen work.
- **Part payment**: An accepted tender or payment against one part invoice. It identifies the amount, currency, method, applicable customer or payment reference, collecting user, shift and time. Its net collected value accounts for change and linked refunds. An authorized receivable remains distinguishable from money received.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Across 60 table bills covering all six supported GCC currencies, including 30 item splits and 30 equal splits, the combined invoice allocations match the original accepted bill to the minor unit for every financial component. The difference is zero in every case.
- **SC-002**: Across 30 equal splits with indivisible amounts and two to ten parts, the largest and smallest payable shares differ by at most one minor unit. Reopening and reversing payment order change zero allocations.
- **SC-003**: Across 30 item splits containing partial quantities, shared lines, different modifiers and free items, 100% of the original billable quantities are accounted for exactly once. No voided quantity is invoiced.
- **SC-004**: Across 20 split changes and undo operations before collection, every restored bill matches its original accepted items, amounts and kitchen history. Zero financial movements are created.
- **SC-005**: Across 30 tables settled in different part orders, every settled part produces exactly one invoice. Every table remains occupied until completion. No table produces an additional whole-bill sale.
- **SC-006**: Across 20 interrupted payments, retries and competing actions from two devices, zero invoices, payments, balance changes, ledger postings, stock deductions or confirmed edits are duplicated or silently overwritten.
- **SC-007**: Across 20 bills containing sent, unsent and partly sent quantities, splitting produces zero kitchen submissions or withdrawals. Successful settlement submits each outstanding quantity once. In 10 failed automatic submissions, no new financial or kitchen effect remains.
- **SC-008**: Across 20 shifts covering change, mixed tenders, multiple invoices, unpaid parts, later collections and refunds, the shift screen and closing figures agree with actual money kept by method. The difference is zero minor units.
- **SC-009**: Across 20 returns, including partial returns, repeated returns and equal-share returns, no invoice exceeds its remaining quantity or refundable amount by tender. No unrelated invoice or outstanding part changes.
- **SC-010**: Across 30 original receipts and 30 reprints, every invoice number, order, table, part number and displayed monetary amount matches the saved sale. Every explicit reprint carries the translated COPY marking.
- **SC-011**: For a rehearsal of 20 tables producing 60 part invoices, restaurant reporting shows 20 orders and sales reporting shows 60 original sales. All financial totals reconcile after linked returns.
- **SC-012**: Tests with two tenants, two branches per tenant and different staff permissions demonstrate zero unauthorized reads, changes, payments, receipts, returns or live updates.
- **SC-013**: All changed screens pass the eight combinations of Arabic and English at 390, 820, 1024 and 1440 px. No page scrolls horizontally. Every applicable touch target meets the 44 × 44 px minimum.
- **SC-014**: In 10 connectivity interruptions involving confirmed splits or pending payments, zero offline split invoices or duplicate collections are created. Every confirmed allocation is recoverable after reconnection.

## Assumptions

- Splitting and undoing a split before any payment need the existing checkout permission (`createSales`). Merging or re-splitting unpaid parts after a payment (if Q4 allows it) needs `manageSales`. Every split, undo, merge and re-split is audited. (PM, 2026-12-12.)
- Bill split is online only. An offline device (stations 5.6/5.7) cannot split a bill; a bill split before the outage keeps its parts, and paying a part offline is out of scope for the pilot. (PM, 2026-12-12.)

- The pilot starts with item and equal splits. Guest or seat assignment remains an open product decision. Cashiers can group items for individual guests manually.
- Each part becomes a separate sale with its own invoice number. Multiple tenders on a single invoice remain available for both ordinary checkout and part checkout.
- Cashiers who can manage restaurant orders may create and undo unpaid splits. No additional manager approval is assumed. Existing financial permissions remain mandatory.
- Unless clarified otherwise, the first numbered parts receive equal-split remainder units. Part numbering is independent of payment order.
- Header discounts follow station 5.0's eligible line allocation. Tips use discounted subtotal weights. Cashiers do not manually redistribute these adjustments.
- The bill's accepted customer and tax treatment apply to every part. Assigning different customers or tax exemptions to individual parts is outside the pilot.
- All part allocations lock after the first settlement. A paid guest's invoice must remain reproducible. Further ordering requires a separate eligible restaurant order after the original bill completes.
- An unpaid split may be undone before changing the original order. An issued zero-value invoice also locks the split.
- Eligible on-account settlement, gift cards, store credit and loyalty redemption remain available per part under existing financial rules, pending clarification. Loyalty redemption is a part-specific reduction applied after allocation.
- A part is settled when its full obligation is accepted, including an authorized receivable. Settlement does not imply that every amount has been collected in cash.
- A fully discounted non-empty part receives a zero-value invoice. Equal division requires at least one payable minor unit per part.
- The first successful part settlement is the automatic submission point for outstanding kitchen work. The final part settlement is the point at which the bill's kitchen settlement rules apply.
- An item split assigns actual billable quantities. An equal split assigns exact financial shares. Equal division does not require physical portions or a change to kitchen quantities.
- Returns use the existing invoice-linked return policy, including its treatment of credit, loyalty, tips and refundable tenders. This station introduces no new entitlement to a refund.
- The existing shift-close policy determines whether a shift may close with outstanding restaurant bills. A split does not create a separate closing policy.
- Split operations are online-only. Existing offline support for eligible unsplit orders remains unchanged.
- The sample sizes in the success criteria are acceptance thresholds for this station. They do not replace the full restaurant pilot rehearsal.
- The behaviours attached to open questions are proposed defaults. Every open question must be resolved before planning.

### Dependencies / Out of scope

**Dependencies**

- **Station 5.0 — Order-to-kitchen integrity.** Its specification is merged. Its implementation must land before station 5.1. Reuse its planned restaurant bill service, accepted amounts, running bills, kitchen batches, settlement recovery and table completion rules. Extend the single-sale restriction only for confirmed split bills.
- **Station 5.3 — Kitchen ticket printing and receipt output.** Preserve browser receipt printing from saved sale values. The part identity and allocated amounts must remain available to receipt printing and reprinting.
- **Stations 5.6 and 5.7 — Offline POS.** Preserve their existing payment recovery, offline receipt and conflict rules for unsplit bills. Their single-sale assumption must remain confined to eligible unsplit offline orders.
- Existing exact money calculations, tax rules, tender validation, loyalty, gift-card balances, customer credit, invoice numbering, returns and inventory accounting.
- Existing shift controls, owner rule F3 and the payments lead's open-bill shift-close policy B8. Both settlement entry points depend on the payment parity required by station 5.0.
- Existing restaurant permissions, tenant and branch isolation, audit history, duplicate-payment protection and running-bill updates.
- Constitution 1.1.0 applies throughout. Financial regressions require tests that reproduce the incorrect amount before correction. Persistent tenant behaviour requires isolated two-tenant tests. Real concurrency testing follows constitution III.
- Heavy-tier validation, independent review and migration rules apply. Include only behaviour with a present-day restaurant caller under constitution VII.

**Out of scope**

- **Station 5.2** — Introducing service charges, configuring their rates or changing discount and tip policy.
- **Station 5.4** — Kitchen stations, routing, courses and scheduled preparation.
- Offline split creation, editing, settlement, part receipts and independent offline reconciliation of parts.
- Splitting a bill across different tables, transferring parts to another table or combining separate restaurant orders.
- Merging tables or bills after any part has been settled.
- Changes to floor maps, table grouping, reservations or staff-transfer policy.
- Splitting takeaway, delivery or non-restaurant sales.
- Arbitrary cashier-entered invoice amounts unrelated to item allocations or equal shares.
- Different customers, independent tax treatment or new loyalty programs for individual parts.
- New payment methods, refund policies, invoice numbering schemes or shift-close policies.
- A separate kitchen workflow, configurable allocation policies, unused extension points or settings without a current caller.
- Historical data cleanup and the complete restaurant pilot rehearsal.