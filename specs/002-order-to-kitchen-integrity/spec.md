# Feature Specification: Order-to-kitchen integrity (station 5.0)

**Feature Branch**: `spec/5-0-order-to-kitchen`

**Created**: 2026-12-12

**Status**: Draft

**Input**: Fix findings B1–B7 of the restaurant pilot readiness walkthrough. Keep restaurant orders, kitchen tickets, POS carts and sales consistent throughout service. Cashiers must be able to hold items, send them in batches, correct sent items, reopen running bills on another device and settle them exactly once. Kitchen staff must receive accurate preparation instructions and reliable status updates. This is the first station of stage 5. It is a heavy-tier change because it affects tenant data and the amounts charged to guests.

## Clarifications

### Session 2026-12-12

- Q: What happens to unsent items when a bill is settled, and when do paid tickets leave the kitchen screen? → A: Settlement sends every unsent item as part of the same action; if that send fails, no payment is taken and nothing is recorded. After settlement, takeaway and delivery tickets stay on the kitchen screen, marked paid, until the kitchen bumps them. Dine-in batches the kitchen already had leave the screen at settlement; a batch sent by the settlement itself stays until bumped. A test must cover the failed-send case. (PM, owner-delegated, 2026-12-12)
- Q: Who may void an item the kitchen has already received, and is a reason required? → A: Any user with the restaurant-order management permission (the one that cancels orders today). A reason from the existing cancellation-reason list is required, and every void is audited. Voids of sent items are shown per user, as count and value, in the shift-close summary and the daily summary, so the owner can spot abuse without a PIN. Voids after payment stay refused. (PM, owner-delegated, 2026-12-12)
- Q: On the dine-in tab, may the cashier ring items before picking a table? → A: Yes. The items are saved on the order and join the table when it is picked; a table is required only to send or settle. (PM, owner-delegated, 2026-12-12)
- Q: How is a sent-item void counted and valued in the shift-close and daily summaries? → A: One count per affected order line per correction (a correction spanning several kitchen batches counts once). The value is the removed quantity times the line's modifier-inclusive unit price, before header discount and tax, computed with the exact money helpers, rounded half-up per line to the currency's minor unit under constitution 1.1.0 K1 (3 decimals for KWD, BHD and OMR; 2 for SAR, AED and QAR) and stored at scale 3, never floating point. (PM, owner-delegated, 2026-12-12)
- Q: Which shift and day does a void belong to? → A: The shift that the voiding user has open at that moment, if any. The shift-close summary shows voids recorded against that shift, grouped by user. The daily summary shows every void by its day (day boundary: see the daily-summary answer below), grouped by user; a void made without an open shift appears only there. No new shift prerequisite for voiding. (PM, owner-delegated, 2026-12-12)
- Q: Does 5.0 fix the delivery fee that is stored but left out of the totals? → A: No. Today's behaviour stays; a separate ticket goes to the payments lead. (PM, owner-delegated, 2026-12-12)
- Q: If a menu price or modifier changes between ringing an item and settlement, which price does the guest pay? → A: The price at ring time, stored on the order line. Settlement does not re-price against the menu; price checks happen only when a line is added or changed. A test changes the menu price after ringing and checks that the guest pays the stored price. (PM, owner-delegated, 2026-12-12)
- Q: Who fixes the pre-existing money defects found in the sale paths 5.0 touches (drawer completion skips product stock and GL posting; linked-sale recovery rebuilds the tip wrongly; the POS spreads header discounts with floating point)? → A: The payments lead. The drawer-completion parity defect joins B9. 5.0 calls the shared send from both settlement writers without changing their financial effects. PR 2 waits for the parity fix and a test that compares POS checkout with drawer completion. Superseded later the same day (PM, G1): PR 1 waits for the merged B9 including the parity fix with that comparison test, and for the linked-sale tip-recovery fix; PR 2 has no separate gate. (PM, owner-delegated, 2026-12-12)
- Q: Which day boundary does the daily-summary void section use? → A: The same boundary as the existing daily summary, so one report agrees with itself. Voids move to tenant time together with station 2.7. This replaces "tenant-local day" in the Q5 answer. (PM, owner-delegated, 2026-12-12)
- Q: What happens to the POS's generic Hold and Recall for restaurant bills? → A: Hold is hidden while a restaurant order is attached. The saved bill and a running-bills picker replace Recall. The server refuses a restaurant-mode POS sale for a restaurant order type that carries no restaurant order. (PM, owner-delegated, 2026-12-12)
- Q: How are restaurant-order sale lines, per-line tax and the header-discount share computed? → A: On the server, from the persisted order, in exact fils: the header discount is split across lines by largest remainder through ONE shared money helper (`allocateDiscount` in `src/lib/money/money.ts`, exported from `@/lib/money`, built on the existing `allocate`), then tax is computed half-up per discounted line. Client per-line values are never saved; the client total is only compared. The retail POS path will reuse the same helper under the payments ticket. (PM, owner-delegated, 2026-12-12)
- Q: How is a void valued after an authorized price change on a sent line? → A: At the line's stored price at the moment of the void (the changed price). The price change itself is audited: who, old price, new price, when. The void report shows the changed price: its per-user value is computed at the stored (changed) price, and the individual price changes appear in the audit log, not as rows of the summary. (PM, owner-delegated, 2026-12-12; detail confirmed by the PM as R2)
- Q: When is the table released after payment? → A: When the order completes. If completion is interrupted after payment, the table stays with the bill, shown as paid and awaiting completion, until recovery completes it against the original sale. (PM, owner-delegated, 2026-12-12)
- Q: Which Q1 rule applies to kitchen tickets created before the migration? → A: Tickets settled after the migration follow Q1. Tickets whose orders were already completed or cancelled before the migration are hidden by the active query; no existing data is written. (PM, owner-delegated, 2026-12-12)
- Q: What does a line quantity of zero mean? → A: The same as removing the line: for sent units it is a void, with the void permission, a reason and the audit. (PM, owner-delegated, 2026-12-12)
- Q: When does a paid takeaway or delivery ticket kept on the kitchen screen leave it? → A: When the kitchen bumps it or when all its remaining lines are served, whichever comes first. (PM, owner-delegated, 2026-12-12, R1)
- Q: What state does a table return to when its bill ends? → A: A table is claimed by the first saved item, whether it was available or reserved. On release it returns to "reserved" if an active reservation for that table still exists (status pending or confirmed, for the current business date), otherwise to "available". One test for each case. (PM, owner-delegated, 2026-12-12)
- Q: Are the lead's defaults accepted (delivery details optional, send always sends every unsent item, order type and table fixed after the first send, reductions consume unsent units first, retraction notices stay until acknowledged, duplicate protection reuses station 1.10, once-per-batch notification instead of a named event)? → A: Yes, all accepted. (PM, owner-delegated, 2026-12-12)

- Q: How fast must kitchen work appear when a notification is lost, including work from a transaction that commits late? → A: Lost notifications for ordinary sends are recovered within 20 seconds. Work from a transaction that commits later than the reconciliation overlap appears within 60 seconds of its commit, through the periodic full active reload. Every full reload also reads batches that departed since the previous cursor, so a departed batch is still observed once. (PM, owner-delegated, 2026-12-12, I4)
- Q: Which cashiers can pick an occupied table in the table selector in this station? → A: Company-level cashiers pick occupied tables in the table selector. Branch-scoped cashiers open the same running bill through the Orders list and, from PR 2, the Running bills picker. Table picking for branch-scoped cashiers belongs to the branch-scoped tables ticket, because tables carry no branch today. (PM, owner-delegated, 2026-12-12, I5)
- Q: How long does a kitchen screen remember which batches it has already observed? → A: For one screen session, in memory. A reload, new sign-in, branch-scope change or full cursor reset starts a new session. Batches already active at the start of a session are shown from the full read without replaying the new-order alert or highlight, and cards are keyed by batch, so no duplicate card appears. Exactly-once observation is measured within one session. (PM, owner-delegated, 2026-12-12, A1)
- Q: What does a branch-scoped connection receive in a kitchen event? → A: The existing identity-only envelope, with one added key: restaurantOrderId. The event id stays the batch id and no line content is sent; screens read details through the scoped route. A scoped connection never receives an event for an order outside its branches, enforced by the existing delivery check and covered by a test. Company-level connections keep today's payload. (PM, owner-delegated, 2026-12-12, A2)

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Send a dine-in order in batches (Priority: P1)

As a cashier, I want to finish taking an order before sending it to the kitchen. I want to send additional items later without asking the kitchen to prepare earlier items again.

**Why this priority**: The kitchen currently starts preparing items while the cashier is still taking the order. The cashier cannot control when preparation starts.

**Independent Test**: Open a table bill, add four items, inspect the kitchen screen, send the order, add two more items and send again. Verify the contents of both tickets and the running bill.

**Acceptance Scenarios**:

1. **Given** an available table T7, **When** the cashier selects T7 and adds Hummus, two Karak Teas and a Beef Burger, **Then** one restaurant order contains all four units, all are unsent and the kitchen shows no ticket.
2. **Given** four unsent units on T7, **When** the cashier selects "Send to kitchen", **Then** the kitchen receives one ticket containing all four units and the POS marks them as sent.
3. **Given** a sent ticket for T7, **When** the cashier adds Kunafa and Orange Juice, **Then** the original ticket remains unchanged and the two new items remain unsent.
4. **Given** two additional unsent items, **When** the cashier sends again, **Then** the kitchen receives a second ticket for the same order containing only Kunafa and Orange Juice.
5. **Given** an order with no unsent items, **When** the cashier attempts another send, **Then** no ticket is created and the POS does not report a new submission.

---

### User Story 2 - Send takeaway, delivery and items entered before table selection (Priority: P1)

As a cashier, I want every restaurant order to reach the kitchen regardless of when I choose a table or which order type I use.

**Why this priority**: Guests can currently pay for food that the kitchen never receives.

**Independent Test**: Create a takeaway order, a delivery order and a dine-in order whose items are entered before table selection. Compare each saved order with its kitchen ticket.

**Acceptance Scenarios**:

1. **Given** the takeaway order type, **When** the cashier adds Grilled Chicken at KWD 3.500, **Then** a restaurant order contains the item and its total is KWD 3.500 without a table assignment.
2. **Given** the takeaway order, **When** the cashier sends it, **Then** the kitchen receives one ticket identified as takeaway.
3. **Given** the delivery order type, **When** the cashier adds items and sends them, **Then** the saved delivery order and its kitchen ticket contain the same items and quantities.
4. **Given** dine-in is selected without a table, **When** the cashier adds Kunafa and Orange Juice and then selects available table T1, **Then** both items belong to the same saved order for T1 with their original quantities, prices and preparation instructions.
5. **Given** a dine-in order without a table, **When** the cashier tries to send or pay, **Then** the POS identifies the missing information and preserves every entered item.
6. **Given** an order with unsent items and no assigned table, **When** the cashier changes its type to takeaway, **Then** the existing items remain on one order and can be sent without a table.

---

### User Story 3 - Correct quantities and retract sent items (Priority: P1)

As a cashier, I want to correct a guest's order before or after sending it. The kitchen must know exactly what to stop preparing, and the guest must pay for the corrected order.

**Why this priority**: Removing an item currently changes the cart while the kitchen and restaurant order retain the original quantity. This causes wasted food and inconsistent bills.

**Independent Test**: Prepare an order worth KWD 4.750 containing two Karak Teas at KWD 0.250 each. Send it, remove one tea and settle the corrected bill. Compare the kitchen, restaurant order, sale and receipt.

**Acceptance Scenarios**:

1. **Given** an unsent line, **When** the cashier changes its quantity or removes it, **Then** the saved order and cart reflect the change without a kitchen submission or retraction.
2. **Given** a sent order worth KWD 4.750, **When** an authorized cashier removes one Karak Tea worth KWD 0.250, **Then** the kitchen receives a retraction for one tea and the order and cart both total KWD 4.500.
3. **Given** three sent portions of one item, **When** the cashier reduces the quantity to one, **Then** the kitchen receives a retraction for two portions and retains one portion at its current preparation status.
4. **Given** two sent portions of one item, **When** the cashier increases the quantity to five, **Then** two portions remain sent and three are unsent. The next send contains only the three additional portions.
5. **Given** a sent burger with Extra cheese, **When** the cashier replaces Extra cheese with No onion, **Then** the kitchen receives a retraction for the original burger and the replacement remains unsent until the cashier sends it.
6. **Given** a corrected bill, **When** the cashier completes payment, **Then** the sale and receipt contain only the remaining billable quantities and agree with the restaurant order.

---

### User Story 4 - Clear kitchen work when a bill ends (Priority: P1)

As a cashier or kitchen worker, I want finished and cancelled bills to leave the active kitchen screen. Selecting a table without ordering must not block another guest from using it.

**Why this priority**: Old tickets and empty orders currently remain visible during service. Kitchen staff cannot reliably identify outstanding work.

**Independent Test**: Start separate orders for POS payment, completion from Orders, cancellation and abandoned table selection. Inspect the active kitchen screen and table availability after each action.

**Acceptance Scenarios**:

1. **Given** a table with no order, **When** the cashier selects it and leaves without adding an item, **Then** no active order or kitchen ticket remains and the table retains its previous availability.
2. **Given** an order with unsent items only, **When** the cashier removes its last item, **Then** the order stops occupying the table and no kitchen ticket appears.
3. **Given** a dine-in order with several sent batches, **When** POS payment succeeds and the order completes, **Then** every batch the kitchen already had leaves the active kitchen screen and the table is released (FR-035a: back to reserved if an active reservation exists, otherwise available). If completion is interrupted after payment, the table stays with the paid bill, shown as paid and awaiting completion, until recovery completes it against the original sale.
4. **Given** a closed, unpaid dine-in order with sent items, **When** an authorized user completes it from Orders, **Then** its kitchen work leaves the active screen and the table is released (FR-035a: back to reserved if an active reservation exists, otherwise available).
5. **Given** an unpaid order with sent items, **When** an authorized user cancels it with a reason, **Then** the kitchen receives the retractions, no active ticket remains, the table is released (FR-035a: back to reserved if an active reservation exists, otherwise available) and no sale is created.
6. **Given** a payment that has already produced a sale, **When** order completion must be retried, **Then** the original sale is reused and the guest is charged only once.
7. **Given** an order containing unsent items, **When** the cashier settles it, **Then** the unsent items are sent as one batch in the same action and the payment is recorded.
8. **Given** a takeaway order whose batch is pending in the kitchen, **When** the guest pays at the counter, **Then** the ticket stays on the kitchen screen marked paid until the kitchen bumps it or all its remaining lines are served, whichever comes first (R1).
9. **Given** an order containing unsent items, **When** the cashier settles it and the send fails, **Then** no payment, sale or tender is recorded, the items stay unsent and the cashier sees the failure.

---

### User Story 5 - Reopen a running table bill on another device (Priority: P1)

As a cashier taking over a table, I want to reopen its running bill from the POS on any authorized device. I need to know what the kitchen has already received before adding items or taking payment.

**Why this priority**: A reload or staff handover currently loses the POS cart. The cashier cannot resume an occupied table's bill through the normal checkout flow.

**Independent Test**: Use two signed-in devices with access to the same branch. Create a table bill with sent and unsent items on the first device. Resume, amend and settle it on the second.

**Acceptance Scenarios**:

1. **Given** T7 has a running bill, **When** another company-level cashier selects occupied table T7, **Then** the POS opens the existing bill with its original order number. A branch-scoped cashier opens the same bill from the Orders list or the Running bills picker; table picking for branch-scoped cashiers is part of the branch-scoped tables ticket, not this station.
2. **Given** a bill containing sent and unsent quantities, **When** it is reopened after a reload or on another device, **Then** the POS restores the quantities, prices, modifiers, notes, applicable adjustments, totals and sent state.
3. **Given** a reopened bill, **When** the second cashier adds an item and sends it, **Then** only the outstanding unsent quantities reach the kitchen and the first device receives the updated bill.
4. **Given** a reopened bill with all items sent, **When** the second cashier settles it using cash and card, **Then** one sale records both tenders, the table is released (FR-035a: back to reserved if an active reservation exists, otherwise available) and both devices show that the bill is complete.
5. **Given** two devices viewing the same bill, **When** one commits a change and the other submits a conflicting change based on the earlier bill, **Then** the later conflicting action is refused and the cashier sees the current bill.

---

### User Story 6 - Advance kitchen lines and mark a ticket ready (Priority: P1)

As a kitchen worker, I want to advance individual items or mark a whole ticket ready. I need the screen to tell me when an update fails.

**Why this priority**: "All Ready" currently reports success while every pending item remains unchanged. Staff cannot trust the preparation status.

**Independent Test**: Use a ticket containing pending, preparing, ready and cancelled lines. Advance one line, run "All Ready", then repeat with an update failure. Compare the displayed and saved statuses.

**Acceptance Scenarios**:

1. **Given** a pending kitchen line, **When** the cook advances it one step at a time, **Then** it progresses through preparing, ready and served in that order.
2. **Given** a ticket containing pending and preparing lines, **When** the cook selects "All Ready", **Then** every eligible line reaches ready through the permitted transitions.
3. **Given** a ticket containing ready, served or cancelled lines, **When** the cook selects "All Ready", **Then** those lines retain their previous statuses.
4. **Given** a bulk update in which one line fails, **When** the operation finishes, **Then** the screen reports the failure, shows the confirmed status of each line and allows the remaining eligible work to be retried.
5. **Given** a ticket whose final active line becomes served, **When** the update succeeds, **Then** the ticket leaves the active kitchen screen and the unpaid restaurant bill remains available for settlement.
6. **Given** two kitchen screens displaying the same ticket, **When** a cook advances an item on one screen, **Then** the other screen reflects the change without a manual reload.

---

### User Story 7 - Show preparation instructions and service details (Priority: P2)

As a kitchen worker, I want to see each item's modifiers and notes. As a guest, I want the receipt to identify my order and show the choices included in my bill.

**Why this priority**: Missing preparation instructions can lead to incorrect food. Missing receipt details make it harder to check a bill.

**Independent Test**: Create a dine-in order with an assigned server and two burgers with different modifiers and notes. Send the order, settle it and reprint the receipt. Repeat with a takeaway order.

**Acceptance Scenarios**:

1. **Given** a Beef Burger at KWD 2.750 with Extra cheese at KWD 0.250 and the note "Cut in half", **When** the cashier sends it, **Then** the kitchen card shows the burger, quantity, Extra cheese and the note together.
2. **Given** two burgers with different preparation instructions, **When** the kitchen ticket is displayed, **Then** each burger retains its own modifiers and notes.
3. **Given** a bill assigned to T7 and a named server, **When** the kitchen card and POS receipt are displayed, **Then** both identify T7 and the assigned server.
4. **Given** the burger with Extra cheese, **When** the guest receives the receipt, **Then** the receipt shows its modifiers, note and KWD 3.000 unit price. The modifier is charged once.
5. **Given** a takeaway order without a table or assigned server, **When** the kitchen card and receipt are displayed, **Then** they omit the missing details and retain the line instructions.
6. **Given** a completed sale, **When** the cashier reprints its receipt after the table has been reused, **Then** the receipt retains the original sale's order details and preparation instructions.

---

### Edge Cases

- **Concurrent edits:** Two cashiers change the same bill from different devices. A stale change must not overwrite a confirmed change. The affected cashier must see the current bill and be able to reapply the intended correction.
- **Concurrent table selection:** Two cashiers start orders for the same available table. Only one running bill may occupy it. The other cashier must be offered the existing bill without losing or silently combining entered items.
- **Concurrent sends:** Two devices send the same unsent quantities. Each quantity reaches the kitchen once.
- **Network failure during send:** The cashier loses the response before knowing whether the send succeeded. Retrying must recover the original result or submit the outstanding batch once. It must never duplicate a ticket or silently lose an item.
- **Failed send:** A rejected submission leaves all affected quantities unsent. The kitchen receives no partial batch.
- **Nothing new to send:** An empty order or a fully sent order creates no ticket and no submission event.
- **Mixed sent and unsent quantities:** Reducing a line removes its unsent quantities first. Only the reduction beyond those quantities produces a retraction.
- **Quantity increase after send:** Additional units remain unsent. The next batch contains only the increase.
- **Modifier or note change after send:** The original preparation instruction is retracted for the affected quantity. The corrected quantity waits for an explicit resend, or is sent by settlement under FR-031.
- **Voiding the last line:** Removing the final billable quantity retracts any sent work, removes the empty bill from active service and releases its table. No zero-value sale is created.
- **Sending again after a void:** A new send includes only new or corrected unsent quantities. It never restores a voided quantity or repeats the retraction.
- **Void during preparation:** A retraction remains visible to kitchen staff even if the item was already preparing or ready. The removed quantity no longer counts as active work.
- **Cancellation with sent items:** Every outstanding sent quantity is retracted. Previously retracted quantities are excluded. The cancellation remains distinguishable from successful service.
- **Payment with unsent items:** Settlement sends them as one batch in the same action. If the send fails, the settlement fails as a whole: no sale, tender, cash movement or kitchen batch is recorded.
- **Payment racing with an edit:** Settlement uses the latest confirmed bill. A conflicting edit prevents stale settlement. An edit submitted after successful settlement cannot reopen or change the sale.
- **Payment succeeds but completion fails:** The POS identifies the bill as already paid. Recovery finishes the original order without creating another sale, payment or kitchen submission.
- **Abandoned selection:** Leaving a table without adding an item creates no occupied table or active ticket. A non-empty unsent bill survives navigation and reload.
- **Missing service details:** A missing table or server produces no blank label or invented value.
- **Realtime interruption:** When a connected device regains its connection, it retrieves the latest confirmed state before presenting stale work as current. Offline order entry is outside this station.

## Requirements *(mandatory)*

### Functional Requirements

#### Order creation and persistence

- **FR-001**: The system MUST maintain one persisted restaurant order for each non-empty restaurant bill, whether the order is dine-in, takeaway or delivery.
- **FR-002**: The system MUST save each confirmed addition, removal, quantity change, modifier change and line note against its restaurant order. A failed save MUST be visible to the cashier and MUST NOT be presented as confirmed.
- **FR-003**: The POS MUST allow a cashier to enter dine-in items before selecting a table. Selecting an available table MUST associate all existing items with that table without loss or duplication.
- **FR-004**: The POS MUST require a table before sending or settling a dine-in order. Takeaway and delivery MUST NOT require a table. Delivery keeps today's rules for its details (address, phone and fee stay optional).
- **FR-005**: The POS MUST preserve unsent items when the cashier changes the order type before the first send. It MUST remove any table assignment that no longer applies.
- **FR-006**: Selecting a table alone MUST NOT create an active kitchen ticket or leave the table occupied. A table MUST have at most one running bill.
- **FR-007**: The POS and Orders drawer MUST distinguish unsent quantities from sent quantities. Adding or editing an unsent item MUST NOT start kitchen preparation.

#### Kitchen submission

- **FR-008**: The cashier MUST be able to explicitly send unsent items for every supported restaurant order type.
- **FR-009**: One successful send that has unsent quantities MUST create exactly one kitchen batch containing every confirmed unsent quantity on that order at submission time.
- **FR-010**: For each batch created under FR-009, the server MUST publish at most one live notification per batch, carrying the order and batch identity. A branch-scoped connection receives the identity-only envelope plus restaurantOrderId and nothing else (A2). Each connected kitchen screen and device MUST observe each batch exactly once, with its submitted lines, quantities, modifiers and notes read from the recorded batch; a lost notification is recovered by reconciliation and a duplicate one is ignored. A batch counts as observed by a screen when that screen shows it as active work or, if the batch departed before the screen first showed it, when the screen's recovery read returns its identity; a departed batch is never shown again as active work. Observation is counted within one screen session (A1). (This is the PRD's "kitchen submission per batch"; no separate event store is added, because nothing consumes one today.)
- **FR-011**: Every new batch MUST have a distinct identity within its restaurant order. Later submissions MUST preserve earlier batches and their preparation progress.
- **FR-012**: A send MUST succeed for the whole batch or leave the batch unsent. The POS MUST report success only after the submission is confirmed.
- **FR-013**: Repeating the same send after a double tap, concurrent submission or lost response MUST NOT create duplicate batches, events or kitchen quantities.
- **FR-014**: Sending an order without unsent quantities MUST create no batch or event. The cashier MUST be able to tell that nothing remains to send.

#### Corrections and retractions

- **FR-015**: Authorized users MUST be able to change or remove unsent quantities on an open order without generating a kitchen retraction.
- **FR-016**: Increasing a previously sent quantity MUST leave the original quantity sent and the increase unsent.
- **FR-017**: Reducing a quantity MUST consume unsent units first. Any remaining reduction MUST retract exactly the affected sent quantity from its original kitchen batch or batches.
- **FR-018**: Removing a sent line MUST retract all its remaining sent quantities. A retraction MUST identify the original order, batch, item, preparation instructions and quantity to stop preparing.
- **FR-019**: Changing modifiers or preparation notes for a sent quantity MUST retract its original instructions and create an unsent replacement with the corrected instructions. The replacement is sent by an explicit send or, if still unsent at settlement, by the settlement send under FR-031.
- **FR-020**: A retraction MUST be visibly distinguishable from a new preparation request. It MUST reach the kitchen without another send and MUST NOT count as active preparation work.
- **FR-021**: Retrying a confirmed correction MUST NOT retract the same quantity twice. The order MUST retain a record of the affected quantity, original batch, responsible user and time.
- **FR-022**: Only a user with the restaurant-order management permission MAY void or reduce a sent quantity. Each such void MUST carry a reason chosen from the existing cancellation-reason list and MUST be audited (user, time, item, quantity, value, reason). Voids after payment MUST be refused.
- **FR-022a**: The shift-close summary and the daily summary MUST show sent-item voids per user, as a count and a total value.
- **FR-023**: Removing the final billable quantity MUST end the empty bill, release its table and retract any remaining sent work. It MUST NOT create a sale.

#### Kitchen status and visibility

- **FR-024**: New kitchen lines MUST start as pending. Individual preparation updates MUST follow pending → preparing → ready → served.
- **FR-025**: Pending, preparing and ready kitchen lines MUST support cancellation. Served and cancelled preparation statuses MUST remain terminal.
- **FR-026**: "All Ready" MUST advance each pending line through preparing to ready and each preparing line to ready. It MUST leave ready, served and cancelled lines unchanged.
- **FR-027**: Individual and bulk kitchen actions MUST report rejected or unconfirmed updates. A bulk action MUST NOT report full success if any requested update fails.
- **FR-028**: After a partial failure, the kitchen screen MUST show the confirmed status of each affected line. A retry MUST process only remaining eligible work.
- **FR-029**: The kitchen screen MUST derive each ticket's active work and progress from its remaining quantities and confirmed preparation statuses. Cancelled quantities MUST be excluded from outstanding work.
- **FR-030**: The active kitchen screen MUST exclude empty tickets, unsent items, fully served tickets and fully retracted tickets. A paid takeaway or delivery ticket kept under FR-032 leaves when the kitchen bumps it or when all its remaining lines are served, whichever comes first.

#### Settlement and cancellation

- **FR-031**: Settling a bill (POS payment or completion from Orders) MUST send every remaining unsent quantity as one batch in the same action. If that send fails, the settlement MUST fail as a whole and record no sale, tender, cash movement or kitchen batch.
- **FR-032**: After settlement, takeaway and delivery kitchen work MUST stay on the active kitchen screen, marked paid, until the kitchen bumps it or all its remaining lines are served (FR-030). For dine-in, batches sent before settlement MUST leave the active screen at settlement; a batch sent by the settlement itself MUST stay until the kitchen bumps it or all its lines are served, because fully served tickets never stay on the active screen (FR-030). Leaving the screen this way MUST NOT record the work as served.
- **FR-033**: Closing an unpaid bill for settlement MUST NOT by itself mark the bill paid or clear outstanding kitchen work. Closing an unassigned dine-in bill is refused until a table is assigned, because a closed bill can only be settled and settlement requires a table (Q3).
- **FR-034**: Cancelling an unpaid restaurant order MUST require the existing cancellation reason. It MUST retract all remaining sent quantities, clear active kitchen work, release the table and create no sale.
- **FR-035**: Successful completion MUST release the associated table. Completing, cancelling or retrying an already settled action MUST NOT release a table belonging to a newer bill.
- **FR-035a**: When a bill ends, its table MUST return to "reserved" if an active reservation for that table still exists (status pending or confirmed, for the current business date), otherwise to "available".
- **FR-036**: A restaurant order MUST produce at most one completed sale. Repeating a successful payment or completion MUST reuse that sale and MUST NOT duplicate tenders, cash movements, ledger postings or inventory deductions.
- **FR-037**: If payment succeeds before order completion is confirmed, the system MUST identify the bill as paid, prevent further payment or editing and allow completion against the original sale.
- **FR-038**: Completed and cancelled orders MUST NOT accept new items, preparation submissions or changes to billable quantities.

#### Running bills and concurrent access

- **FR-039**: A company-level cashier MUST be able to select an occupied table in the POS and open its existing running bill from any authorized device. A branch-scoped cashier MUST be able to open the same running bill from the Orders list and, from PR 2, the Running bills picker. Occupied-table picking for branch-scoped cashiers is out of scope and belongs to the branch-scoped tables ticket.
- **FR-040**: Reopening a running bill MUST restore its order number, order type, table, assigned server, customer when present, billable lines, sent and unsent quantities, modifiers, notes, prices, applicable adjustments and totals.
- **FR-041**: The cashier MUST be able to add items, correct an open bill, send outstanding quantities and settle the reopened bill through the existing POS payment flow.
- **FR-041a**: The POS MUST offer a running-bills list covering every order type (dine-in with or without a table, takeaway, delivery) so that a saved bill can be reopened after a reload or on another device. While a restaurant bill is attached, the generic Hold action MUST be hidden, and the server MUST refuse a restaurant-mode POS sale for a restaurant order type that carries no restaurant order.
- **FR-042**: Opening a running bill MUST NOT silently discard an unrelated cart, merge separate orders or create a second bill for the same table.
- **FR-043**: The system MUST refuse conflicting changes based on an outdated bill. It MUST show the latest confirmed bill before the cashier retries the affected action.
- **FR-044**: Connected authorized devices MUST receive confirmed sends, retractions, preparation changes, bill changes, settlement, cancellation and table availability changes without manual reload.
- **FR-045**: A device that reconnects MUST recover the latest confirmed order and kitchen state without repeating previously confirmed actions.

#### Preparation instructions and receipts

- **FR-046**: Each kitchen card MUST identify the order number, order type and batch. It MUST show the table and assigned server when present.
- **FR-047**: Each kitchen line MUST show its item name, quantity, selected modifiers, preparation notes and current status. Different preparation instructions MUST remain distinguishable for identical menu items.
- **FR-048**: The POS receipt MUST show each billable line's item name, quantity, unit price, total, selected modifiers and line notes. It MUST show the table and assigned server when present.
- **FR-049**: The original receipt and any reprint MUST retain the service details and line instructions belonging to the completed sale. Later table assignments or menu changes MUST NOT alter them.
- **FR-050**: The receipt MUST preserve the existing tender, discount, tax, total and change information. A modifier included in the unit price MUST NOT be charged again.

#### Money and tenant isolation

- **FR-050a**: Each order line MUST keep the unit price and modifier prices accepted when it was rung or last changed. Settlement MUST charge those stored prices and MUST NOT re-price lines against the current menu.
- **FR-050b**: An authorized price change on a line that was already sent MUST be audited with the user, the old price, the new price and the time.
- **FR-051**: The server MUST compute the restaurant order's line amounts, subtotal, taxes, applicable adjustments and total after each confirmed bill change. It MUST reject submitted amounts that disagree with its calculation.
- **FR-052**: Monetary calculations MUST use exact amounts in the tenant's supported GCC currency. KWD MUST use three decimal places. Rounding MUST be half-up per line, with no floating-point money calculations.
- **FR-053**: The confirmed cart and restaurant order MUST agree on billable lines, quantities, prices, modifiers and totals. The resulting sale and receipt MUST agree with the final confirmed order. Voided quantities MUST contribute nothing to the sale.
- **FR-054**: Settlement MUST reject a bill whose submitted lines, quantities, prices or total differ from its current confirmed contents, even if the submitted grand total matches.
- **FR-055**: Existing payment permissions, open-shift requirements, tender rules and cash accounting rules MUST continue to apply to restaurant settlement.
- **FR-056**: Every restaurant order, order line, kitchen batch, kitchen line and retraction MUST belong to exactly one tenant. All related records MUST belong to that same tenant.
- **FR-057**: Every read, change, submission, retraction, receipt and live update MUST respect the user's tenant, company, business, branch and action permissions. The system MUST validate each supplied reference against that scope before using it.
- **FR-058**: Users MUST NOT discover, reopen, change, settle or receive live updates for orders or kitchen work outside their authorized scope.

#### Language and responsive behaviour

- **FR-059**: Every changed screen and receipt MUST support Arabic RTL and English LTR. All new labels, confirmations, instructions and errors MUST be translated.
- **FR-060**: Every changed screen MUST work at 390, 820, 1024 and 1440 px in both languages without horizontal page scrolling. Touch targets MUST be at least 44 × 44 px below 1024 px.
- **FR-061**: On phones, tabular lists MUST retain every column, scroll horizontally within their own container when necessary, and use a smaller font than on larger screens. They MUST NOT be turned into cards.
- **FR-062**: Numbers MUST use Latin digits. Dates MUST use the Gregorian calendar. Dates and times MUST follow the tenant's display and time-zone settings.

### Key Entities *(include if feature involves data)*

- **Restaurant order**: The running bill for one dine-in, takeaway or delivery order. It belongs to one tenant and branch. It has an order number, order type, status, optional table, optional assigned server, customer when present, order lines, monetary totals and at most one completed sale.
- **Order line**: A billable menu item with its quantity, unit price, modifiers, preparation notes and amounts. Its quantities may be unsent, sent or voided. Different preparation instructions remain distinguishable.
- **Kitchen batch/ticket**: One confirmed submission of outstanding quantities from one restaurant order. It identifies the order, its submission time and its kitchen lines. An order can have several batches.
- **Kitchen line**: The quantity and preparation instructions submitted for an order line in a particular batch. It carries its preparation status and the quantity subsequently retracted.
- **Retraction**: A correction linked to an original kitchen line. It identifies the quantity withdrawn, the affected instructions, the responsible user, the time and the reason when required.
- **Table**: A dining location with a visible name or number, availability and an optional running bill. An occupied table provides access to its current bill.
- **Sale**: The financial record of a settled restaurant order. It contains the final billable lines, calculated amounts, tenders and service details needed to reproduce the receipt.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: In a scripted dinner service of 60 orders, including 30 dine-in, 15 takeaway and 15 delivery orders, 100% of confirmed sent quantities appear on the kitchen screen within 2 seconds, measured from the moment the POS receives the confirmed send to the moment the batch shows on a kitchen screen connected on the same local network with its live connection up. If a live notification is lost while the connection stays up, the batch still appears within 20 seconds. Work from a transaction that commits later than the reconciliation overlap appears within 60 seconds of its commit (I4). When a late commit combines with a lost notification or a lost response, the 60-second limit from commit applies; otherwise the 20-second limits apply. When the POS loses the response to a committed send, timing starts at the server's commit time and the batch must appear within 20 seconds. Observation follows FR-010. Zero unsent quantities appear.
- **SC-002**: Across at least 100 successful sends, including second and third batches for existing orders, the server records exactly one batch per non-empty send (an empty send records none and is counted separately) and publishes at most one submission notification per batch, and each kitchen screen observes each batch exactly once as defined in FR-010, whether the notification arrives twice or is lost and the batch is recovered by reconciliation. No previously sent quantity is duplicated.
- **SC-003**: Across 30 corrections covering removals, reductions, increases, modifier replacements and note changes, 100% of affected sent quantities are correctly retracted within 2 seconds, measured as in SC-001 (20 seconds if a live notification is lost). Zero removed quantities remain as active kitchen work.
- **SC-004**: For every settled order in the dinner service, the restaurant order, final cart, sale and receipt agree on billable quantities and amounts. The monetary difference is KWD 0.000. No voided quantity appears on a sale or receipt.
- **SC-005**: Across 20 completed or cancelled orders with multiple kitchen batches, the kitchen screen follows FR-032 within 2 seconds: cancelled work and dine-in batches sent before settlement disappear, while paid takeaway and delivery work and any batch sent by the settlement itself stay until bumped or fully served. Every associated table is released per FR-035a within 2 seconds of completion or cancellation. If a live notification is lost, each of these changes is visible within 20 seconds. No empty ticket remains after 20 abandoned table selections.
- **SC-006**: Across 20 "All Ready" actions on tickets with mixed preparation statuses, every eligible line reaches ready when updates succeed. Every deliberately failed update is reported. Zero failed bulk actions display full success.
- **SC-007**: Across 20 table handovers between devices, every reopened bill restores its correct quantities, sent state, preparation instructions and amounts. Each bill can be settled once through the POS without re-entering its items.
- **SC-008**: Across 20 interrupted or repeated sends and 10 repeated settlement attempts, zero kitchen batches, billable quantities, sales, tenders or cash movements are duplicated.
- **SC-009**: Across 20 conflicting actions from two devices, zero confirmed changes are silently overwritten. Both devices show the same confirmed bill after each conflict is resolved.
- **SC-010**: Every tested kitchen card, original receipt and reprinted receipt shows the correct modifiers, notes, table and assigned server when present. Missing optional details produce no blank or misleading labels.
- **SC-011**: Tests with two tenants and separate branch access confirm zero unauthorized reads, changes, submissions, retractions, receipts or live updates.
- **SC-012**: All changed screens pass the eight combinations of Arabic and English at 390, 820, 1024 and 1440 px. No page scrolls horizontally. Every touch target below 1024 px meets the 44 × 44 px minimum.
- **SC-013**: Two users each void sent items during their own open shifts, and a third user with the void permission voids without an open shift. Each shift-close summary shows its own user's void count and value. The daily summary shows all three users. All totals match the audited voids exactly (KWD 0.000 difference).
- **SC-014**: In 10 settlements where the automatic send of unsent items is made to fail, zero sales, tenders, cash movements or kitchen batches are recorded.

## Assumptions

- This station repairs the existing restaurant flow for online service. It introduces no separate kitchen product or configurable preparation workflow.
- A cashier means a signed-in user authorized to perform the relevant restaurant and payment actions. Existing permissions remain in force. This station does not grant restaurant management access to every user who can create a sale.
- A cashier may enter dine-in items before choosing a table. The order remains an incomplete, saved bill until a table is assigned. Sending and settlement require the table.
- Delivery details keep today's rules: none of them is required. Takeaway and delivery require no table.
- The cashier may change the order type before the first send. After the first send, the order type and table remain fixed for this station.
- Selecting an empty table does not reserve it. The first saved billable item occupies the table. An existing reservation remains unchanged if the cashier leaves without adding an item.
- A non-empty unsent order remains available until explicitly settled, cancelled or emptied. There is no automatic timeout or expiry.
- Removing the last billable quantity ends the empty bill. Any required retraction history is retained. A later order for the same table starts a new bill.
- Sending always includes all outstanding unsent quantities. Selective submission and scheduled preparation are outside this station.
- A reduction consumes unsent quantities first. If the remaining reduction spans several sent batches, it retracts the most recently sent quantities first.
- A change to preparation instructions follows the same correction rules as a modifier replacement. The replacement requires an explicit send, unless settlement sends it under FR-031.
- A sent-item retraction is communicated immediately. Its notice remains distinguishable from active work until kitchen staff acknowledge it. Acknowledgement does not change the bill.
- A correction to an already served quantity on an unpaid bill preserves its served history. The correction is communicated to the kitchen and excluded from billing without reopening preparation.
- The existing unpaid `closed` status is an intermediate settlement step. Cancellation ends active kitchen work; an unpaid close alone does not. Settlement follows FR-031 and FR-032.
- The assigned server is the person recorded as serving the order. Reopening or settling a bill on another device does not automatically replace that person. A missing assignment is omitted.
- The receipt uses the final accepted order details. Its existing browser printing and reprinting behaviour remains available.
- The 2-second realtime target applies to connected devices under normal online conditions. Recovery from a lost response is included. Continued operation without connectivity is deferred.
- Existing tax, discount, tip, delivery fee and tender rules remain unchanged. This station ensures consistent application of those rules.
- The dinner-service sample sizes and realtime targets are acceptance thresholds for this station. Passing them contributes to restaurant pilot gate G3. The complete G3 rehearsal also depends on the remaining pilot work.
- Only behaviour needed by the current POS, Orders drawer, kitchen screen and receipt is included. Future preparation or printing options are deferred.

### Dependencies / Out of scope

**Dependencies**

- Existing restaurant menu, modifiers, table selection, order management and kitchen preparation rules.
- Existing tenant isolation, branch access, staff permissions and shift controls.
- Existing exact money calculations, sale creation, payment recovery and receipt rendering.
- Existing realtime delivery of order, kitchen and table changes.
- PRD P2-T4.7 asks for one kitchen submission per batch and retractions for voided quantities. This station supplies that behaviour (FR-010, FR-018).
- Station 1.10 idempotency (merged, PR #104) and the existing stale-update check on restaurant orders. Repeated sends, corrections and settlements (FR-013, FR-021, FR-036, FR-043) build on them instead of adding a new mechanism.
- Regression coverage must reproduce B1–B7 before their fixes. Persistence and isolation tests must use an isolated database with two tenants. Money regressions must reproduce the incorrect amount before the fix.
- The existing heavy-tier review, validation and migration rules apply. Any cleanup of existing production orders requires separate owner authorization.

**Out of scope**

- **Station 5.1** — Splitting a bill by item, guest, seat or equal share. Existing multiple tenders on one sale remain supported.
- **Station 5.2** — Service charges and changes to tip or discount policy.
- **Station 5.3** — Kitchen ticket printing, ESC/POS receipt printing and printer configuration.
- **Station 5.4** — Kitchen stations, routing, courses, seats and scheduled firing.
- **Stations 5.6 and 5.7** — Offline order entry, durable offline queues and offline reconciliation.
- **B8** — Shift-close handling for open bills, owned by the payments lead.
- **B9** — Tender selection for settlement from the Orders drawer, owned by the payments lead. Existing drawer completion must still clear kitchen work correctly.
- **B10 and B11** — General cart layout repairs at 1024 px and existing undersized touch targets, owned by the i18n/UI lead. Changed screens remain subject to the responsive requirements above.
- Table transfers, table merges, reservation redesign and changes to staff assignment policy.
- Refunds, post-payment sale voids and changes to existing financial authorization rules.
- Historical production data cleanup and the complete full-day restaurant pilot rehearsal.