# Feature Specification: Kitchen ticket printing and ESC/POS receipts (station 5.3)

**Feature Branch**: `spec/5-3-kitchen-printing`

**Created**: 2026-12-12

**Status**: Draft

**Input**: Add paper kitchen tickets, void tickets and ESC/POS thermal receipts for the restaurant pilot under PRD P2-T10. Print each confirmed station 5.0 kitchen batch and retraction exactly once. Let each branch assign its kitchen and receipt printers. Support Arabic and English on 58 mm and 80 mm paper. Make failed prints visible and recoverable without duplicating orders or charges. Preserve browser printing as a fallback. This station supplies the printing part of restaurant pilot exit gate G3.

## Clarifications

### Session 2026-12-12

- Q: How do print jobs reach the restaurant's printers? → A: Through a small print bridge of our own, running on one always-on device inside the restaurant. The bridge opens an outbound connection to the hosted application, receives only its own branch's print jobs and sends ESC/POS to network or USB printers. It has no inbound port. It authenticates with a per-branch device token that is stored hashed, scoped to tenant and branch, revocable and rotatable. Print jobs carry no customer personal data beyond what is printed. Browser printing stays as the fallback when no printer is assigned. (PM, owner-delegated, 2026-12-12, Q1; owner confirmation pending: nothing about the bridge is implemented until the owner confirms, and a different owner choice changes only the transport requirements.)
- Q: How is Arabic printed? → A: Tickets and receipts are rendered as a raster image and printed as an image, so Arabic letters join and read right to left on any ESC/POS printer, including mixed Arabic and English lines. (PM, owner-delegated, 2026-12-12, Q2)
- Q: Which device prints a kitchen ticket? → A: The branch's print station (the bridge). The system keeps one print job per batch and per retraction, and the bridge acknowledges each job, so each ticket prints once whichever device sent the work. (PM, owner-delegated, 2026-12-12, Q3)
- Q: When do kitchen tickets print? → A: Automatically, on every confirmed send (a batch ticket) and every confirmed retraction (a void ticket). Staff can reprint; a reprint is marked COPY. (PM, owner-delegated, 2026-12-12, Q4)
- Q: Is the cash drawer kick in scope? → A: Yes. One drawer kick goes through the receipt printer only after a sale with a cash tender is committed. A reprint never kicks the drawer. (PM, owner-delegated, 2026-12-12, Q5)
- Q: What happens to the drawer when the branch has no physical receipt printer? → A: The receipt prints through the browser and no drawer kick is attempted or queued. The cashier sees no warning at checkout. When a cash drawer is set up but the branch has no receipt printer, printer settings show a one-line note that drawer opening needs an assigned receipt printer. (PM, 2026-12-12, D1)
- Q: What happens when a drawer kick fails or its outcome is uncertain? → A: It is never retried automatically. It shows as failed or uncertain. A user with cash permission may send one manual "open drawer" for that sale; the action is audited and creates no financial movement. (PM, 2026-12-12, D2)
- Q: Which cash sales trigger the drawer kick? → A: Only POS checkout and Orders completion of a restaurant bill, when the committed sale has a cash tender. Layaway completion, later payments on an existing sale, work-order invoices and accounting summaries do not. Backlog: layaway instalment collections and later payments on an existing sale may be added as kick writers on request, because real cash moves at the counter there. (PM, 2026-12-12, D3)

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Receive a paper ticket for each kitchen batch (Priority: P1)

As a cook, I want a paper ticket for each batch sent to the kitchen. I need to know what to prepare, for whom and with which instructions.

**Why this priority**: A restaurant that runs its kitchen on paper cannot trade reliably with screen-only tickets.

**Independent Test**: Use a configured kitchen printer. Send two batches for one dine-in order, followed by a takeaway order and a delivery order. Compare the printed tickets with the confirmed batches.

**Acceptance Scenarios**:

1. **Given** a bill for T7 with two burgers carrying different modifiers and notes, **When** the cashier sends the batch, **Then** one ticket prints with the order number, dine-in label, T7, assigned server, send time, batch number and both distinct preparation instructions.
2. **Given** an order whose first batch has printed, **When** the cashier sends two additional items, **Then** one ticket prints for the second batch with only those additional items.
3. **Given** a takeaway or delivery order, **When** its batch is sent, **Then** the ticket identifies the order type and available customer or delivery label without an empty table field.
4. **Given** an order with unsent items, **When** settlement sends them under station 5.0 Q1, **Then** the resulting batch prints once, including when payment and order completion are retried.
5. **Given** an empty send, a rejected send or an edit to unsent items, **When** the action finishes, **Then** no kitchen ticket prints.
6. **Given** two devices submitting the same outstanding quantities, **When** station 5.0 confirms one batch, **Then** exactly one original paper ticket prints across both devices.

---

### User Story 2 - Receive a void ticket for withdrawn items (Priority: P1)

As a cook, I want a clear paper instruction to stop preparing withdrawn quantities. I need to distinguish it immediately from a new order.

**Why this priority**: A correction that reaches only the screen leaves the kitchen preparing unwanted food.

**Independent Test**: Start with confirmed batches containing sent items. Reduce one quantity, replace a modifier and cancel the remaining order. Compare the void tickets with the recorded retractions.

**Acceptance Scenarios**:

1. **Given** three sent portions of Karak Tea, **When** an authorized cashier reduces the quantity to one, **Then** one clearly marked void ticket identifies the original order, batch and two portions to stop preparing.
2. **Given** a sent burger with Extra cheese, **When** the cashier replaces its modifier with No onion, **Then** the void ticket identifies the original burger and Extra cheese. The replacement prints only when its own batch is sent.
3. **Given** a correction affecting quantities in two batches, **When** station 5.0 records the retractions, **Then** each retraction prints once against its original batch.
4. **Given** an unpaid order with existing retractions, **When** the cashier cancels the order, **Then** void tickets cover only the newly retracted quantities.
5. **Given** a confirmed retraction, **When** its notification is repeated or the correction is retried, **Then** no additional original void ticket prints.
6. **Given** an unsent quantity or a refused correction, **When** the cashier attempts to remove it, **Then** no void ticket prints for that action.

---

### User Story 3 - Print a thermal receipt after payment (Priority: P1)

As a cashier, I want to give the guest a readable thermal receipt in Arabic or English. The guest must be able to verify the items, service details, payments and change.

**Why this priority**: Every completed sale needs a reliable receipt. Incorrect amounts or unreadable Arabic would prevent pilot acceptance.

**Independent Test**: Use saved sales with known amounts, modifiers, notes, discounts, tax, cash and card tenders. Print each sale in both languages on 58 mm and 80 mm printers. Compare the paper with the saved sale and browser receipt.

**Acceptance Scenarios**:

1. **Given** a configured receipt printer and automatic receipt printing enabled, **When** payment succeeds, **Then** one original receipt prints without another cashier action.
2. **Given** automatic receipt printing disabled, **When** payment succeeds, **Then** no receipt prints until the cashier selects Print receipt.
3. **Given** a sale containing a burger priced at KWD 3.000 including Extra cheese, **When** its receipt prints, **Then** the receipt shows the modifier, preparation note and KWD 3.000 unit price without adding the modifier again.
4. **Given** a sale paid with cash and card with change due, **When** the receipt prints, **Then** both tender amounts, the total and the change match the saved sale exactly.
5. **Given** an Arabic session with mixed Arabic and English item names, **When** the receipt prints, **Then** Arabic reads right to left with joined letters, English remains readable and numbers retain their correct order.
6. **Given** a completed sale whose table has since been reused and whose menu prices have changed, **When** the cashier reprints its receipt, **Then** the receipt is marked COPY and retains the original sale details and amounts.
7. **Given** a rejected payment or a failed settlement send, **When** the action finishes without a sale, **Then** no sale receipt prints.

---

### User Story 4 - Recover a failed print without duplicating work (Priority: P1)

As a cashier or kitchen worker, I want to see which tickets failed to print and recover them safely. I need to know when the printer may already have produced the paper.

**Why this priority**: Silent failures lose kitchen work. Blind retries can cause the kitchen to prepare the same food twice.

**Independent Test**: Use confirmed batches, retractions and sales. Disconnect a printer, exhaust its paper, interrupt confirmation after printing and retry from two devices. Compare the physical output with the recorded print outcomes.

**Acceptance Scenarios**:

1. **Given** an offline kitchen printer, **When** a batch is confirmed, **Then** the batch remains available on the kitchen screen and the print failure becomes visible with a retry action.
2. **Given** a confirmed failure before any paper was produced, **When** staff restore the printer and retry, **Then** exactly one original ticket prints for the existing batch.
3. **Given** an outstanding failed ticket, **When** two authorized devices retry it together, **Then** only one retry can produce the original ticket.
4. **Given** a printer that produced a ticket before its confirmation was lost, **When** the printing device reconnects, **Then** the system does not automatically print it again. Staff can confirm the existing paper or explicitly request a marked copy.
5. **Given** a failed kitchen print whose order has since left the active kitchen screen, **When** staff open the branch's outstanding print failures, **Then** the ticket remains available for resolution.
6. **Given** a successful payment followed by a receipt print failure, **When** the cashier retries printing, **Then** the original sale supplies the receipt and no payment, cash movement or sale is repeated.

---

### User Story 5 - Assign printers to a branch (Priority: P2)

As a branch manager, I want to assign the kitchen and receipt printers and verify them before service.

**Why this priority**: Staff need predictable destinations across shifts and devices. A printer assignment must never send another branch's work to the kitchen.

**Independent Test**: Configure two branches with different printers and paper widths. Print a test document for each role. Change branches on one device and verify the available destinations and output.

**Acceptance Scenarios**:

1. **Given** an authorized manager and an unconfigured branch, **When** the manager assigns an 80 mm kitchen printer and a 58 mm receipt printer, **Then** each document type uses its assigned destination and width.
2. **Given** a saved printer assignment, **When** the manager requests a test print, **Then** the selected printer produces a clearly marked test document without creating an order, sale or kitchen batch.
3. **Given** an existing kitchen printer, **When** the manager replaces it, **Then** new kitchen documents use the replacement and the branch retains only one active kitchen destination.
4. **Given** a cashier without settings permission, **When** the cashier attempts to change a printer assignment, **Then** the change is refused.
5. **Given** a device previously signed into branch A, **When** it switches to branch B or another tenant, **Then** it cannot access or print branch A's jobs or use branch A's assignments.

---

### User Story 6 - Print through the browser without a thermal printer (Priority: P2)

As a cashier or kitchen worker, I want to print through the browser when my branch has no ESC/POS printer configured for the document.

**Why this priority**: Existing businesses must retain receipt printing. A restaurant must be able to use paper tickets before installing dedicated printing equipment.

**Independent Test**: Remove thermal printer assignments from a test branch. Print a receipt, a kitchen ticket and a void ticket through the browser. Repeat with only one printer role configured.

**Acceptance Scenarios**:

1. **Given** no configured receipt printer, **When** the cashier prints a receipt, **Then** the existing browser print flow opens with the applicable receipt format, language, header and footer.
2. **Given** no configured kitchen printer, **When** authorized staff select Print on a batch or retraction, **Then** the browser offers the corresponding kitchen or void ticket layout.
3. **Given** a configured kitchen printer and no receipt printer, **When** the cashier sends a batch and prints a receipt, **Then** the kitchen ticket uses its assigned printer and the receipt uses browser printing.
4. **Given** a blocked browser print request, **When** printing cannot start, **Then** staff see the failure and can retry.
5. **Given** a browser print dialog that has opened, **When** it closes, **Then** the system does not claim that physical printing succeeded without confirmation.

---

### Edge Cases

- **Printer offline or out of paper:** Preserve the confirmed kitchen work. Show the failure or uncertain outcome. Never require another kitchen send or payment.
- **Simultaneous sends:** Two devices observing the same confirmed batch must produce one original ticket. Two distinct confirmed batches must each produce their own ticket.
- **Network loss between send and print:** Recover the confirmed batch even if the sending device never receives its response. A lost print confirmation must not trigger a blind retry.
- **Printer stops halfway through a ticket:** Treat incomplete output as unresolved. A replacement after possible partial output must be marked as a copy.
- **Retraction before the original prints:** Preserve both documents and their order. Make the retraction visible immediately. Any delayed preparation ticket must identify quantities already withdrawn.
- **Reprinting a batch after a void:** Preserve the original submitted quantities and instructions. Clearly identify withdrawn quantities and the remaining quantities. A fully retracted batch must carry a prominent warning that nothing remains to prepare.
- **Settlement-generated batch:** Apply the same printing rules to batches created by POS settlement and completion from Orders. A failed settlement send generates no paper. A later printer failure does not reverse a confirmed settlement.
- **Long names and many modifiers:** Wrap all text and extend the paper length. Keep each instruction associated with its item. Never truncate preparation instructions or monetary amounts.
- **Mixed Arabic and English:** Preserve the reading order of item names, Latin digits, invoice numbers, currency codes and telephone numbers.
- **58 mm versus 80 mm:** Reflow the layout for the available width. Both widths must retain the same business information.
- **Tenant or branch switch:** Stop processing the previous scope's work. Outstanding jobs remain available only within their original scope.
- **Printer changed during service:** New jobs use the new assignment. An unresolved attempt at the old printer must be reconciled before printing the same document elsewhere.
- **Printing device restarts:** Recover outstanding jobs without replaying successful originals, including after a new sign-in or browser reload.
- **Missing optional details:** Omit absent customer, table, server, modifier and note fields without empty labels or invented values.
- **Kitchen ticket leaves the screen:** Departure, bumping and acknowledgement must not erase an outstanding print failure or trigger another original print.

## Requirements *(mandatory)*

### Functional Requirements

#### Printer setup and delivery

- **FR-001**: The system MUST allow authorized users to assign one kitchen printer and one receipt printer per branch. Either role MAY remain unconfigured. Both roles MAY use the same physical printer.
- **FR-002**: Each assignment MUST identify the printer, its role and its paper width. The system MUST support 58 mm and 80 mm thermal paper.
- **FR-003**: Authorized users MUST be able to save, replace, remove and test each assignment independently. A test print MUST identify the branch, printer role and paper width and contain sample Arabic and English text.
- **FR-004**: Printing MUST use a path available inside the restaurant. The hosted application has no direct access to the restaurant's local printers. Printing MUST go through the branch's print bridge (Q1): the bridge connects outbound to the hosted application, has no inbound port, authenticates with a per-branch device token that is stored hashed, scoped to tenant and branch, revocable and rotatable, and receives only its own branch's jobs. Jobs MUST carry no customer personal data beyond what is printed.
- **FR-005**: Exactly one eligible device MUST take responsibility for each original kitchen print, even when several devices receive the same kitchen update. The branch's print bridge is that device (Q3). The system MUST keep one print job per original batch and per retraction, and a job counts as printed only after the bridge acknowledges it.
- **FR-006**: The system MUST apply the agreed trigger consistently to new kitchen batches and retractions. Kitchen and void tickets MUST print automatically on every confirmed send and every confirmed retraction (Q4).
- **FR-007**: Changing an assignment MUST affect new print requests without silently repeating completed or unresolved attempts at the previous printer.

#### Kitchen tickets and void tickets

- **FR-008**: Every confirmed station 5.0 kitchen batch MUST have exactly one original kitchen ticket. The system MUST identify it by its original batch, independently of the number of devices, notifications or sessions.
- **FR-009**: The system MUST apply FR-008 to dine-in, takeaway and delivery batches, including batches sent during settlement under station 5.0 FR-031.
- **FR-010**: Each kitchen ticket MUST show the order number, order type, batch number, original send date and time, assigned server when present, and the table or available customer or delivery label.
- **FR-011**: Each kitchen ticket MUST show every submitted line's quantity, item name, selected modifiers and preparation notes. Identical items with different instructions MUST remain distinguishable.
- **FR-012**: Kitchen tickets MUST exclude prices, payment details, unsent items and quantities belonging to other batches.
- **FR-013**: Every confirmed station 5.0 retraction MUST have exactly one original void ticket. A correction spanning multiple recorded retractions MUST preserve each retraction's identity.
- **FR-014**: Each void ticket MUST carry a prominent translated VOID heading and an instruction to stop preparation. It MUST identify the order, original batch, affected item, withdrawn quantity, original instructions, correction time and recorded reason.
- **FR-015**: A void ticket MUST NOT present withdrawn quantities as new preparation work. A later replacement MUST print only with its own confirmed batch.
- **FR-016**: Empty or rejected sends, refused corrections, changes affecting only unsent quantities and preparation status changes MUST NOT generate kitchen or void tickets.
- **FR-017**: When a batch and its retractions await printing together, the system MUST preserve their sequence and indicate any quantities already withdrawn on the delayed batch ticket.
- **FR-018**: Printing, retrying and reprinting MUST NOT change preparation status, acknowledge a retraction, reopen an order or change station 5.0's paid and departure rules.

#### Receipts

- **FR-019**: The system MUST support ESC/POS receipt printing on both supported thermal widths, subject to the delivery decision in FR-004.
- **FR-020**: The POS MUST honor the existing automatic receipt setting. When enabled, a successful sale MUST request one original receipt. When disabled, an authorized cashier MUST be able to request it manually.
- **FR-021**: Repeated confirmation or recovery of the same successful payment MUST NOT produce another automatic original receipt.
- **FR-022**: Every receipt MUST use the saved sale and its recorded service details. The system MUST NOT construct receipt amounts from the current cart, current menu or a client-calculated total.
- **FR-023**: The thermal receipt MUST preserve the existing POS receipt content, including the business name, available address and phone, configured header and footer, receipt number, sale date and time, and customer name when present.
- **FR-024**: The receipt MUST show each billable item's name, quantity, unit price, applicable line discount and line total. It MUST retain existing serial numbers and line performer names and shares when present.
- **FR-025**: Restaurant receipts MUST include the table, assigned server, selected modifiers and line notes from the station 5.0 sale snapshot when present.
- **FR-026**: The receipt MUST preserve the saved subtotal, applicable discounts, tax and inclusive-tax distinction, currency, total, individual tender methods and amounts, and positive change due. Existing refund signs and labels MUST remain correct wherever return receipts are already available.
- **FR-027**: Every printed monetary amount MUST match the server-computed amount exactly at the sale currency's precision. KWD MUST display three decimal places. Formatting MUST NOT introduce floating-point differences or additional rounding.
- **FR-028**: A receipt reprint MUST carry a prominent translated COPY label and the original receipt number and sale time. Later changes to prices, table assignments, staff assignments or menu descriptions MUST NOT change the original sale information.
- **FR-029**: A print failure MUST NOT change a completed sale, repeat payment, change drawer accounting or create another financial posting.
- **FR-030**: Receipt printing and reprinting MUST follow the agreed drawer behaviour. The receipt printer MUST receive exactly one drawer kick after a sale with a cash tender is committed, and none on a reprint, on a failed or rolled-back sale, or on a sale without a cash tender (Q5).

#### Print outcomes, recovery and copies

- **FR-031**: Every confirmed kitchen batch and retraction MUST remain accountable for printing until its print outcome is resolved, including when the originating device disconnects or the kitchen work leaves the active screen.
- **FR-032**: The system MUST distinguish awaiting print, printing, printed, failed and unconfirmed outcomes. A reported success MUST require evidence of completed output or explicit staff confirmation.
- **FR-033**: The kitchen screen and Orders drawer MUST show the print outcome for each relevant batch and retraction. The POS MUST show receipt print failures against the original sale.
- **FR-034**: The branch MUST have a visible list of unresolved kitchen prints, including work belonging to completed and cancelled orders. Each entry MUST identify the document type, order, batch, original event time, destination, outcome and available recovery action.
- **FR-035**: A known print failure MUST identify the cause when available and offer a safe retry. An unavailable printer, missing paper or unavailable printing device MUST NOT be reported as successful output.
- **FR-036**: A retry after confirmed non-delivery MUST reuse the original document. Concurrent retries, double taps, repeated notifications, reconnects and restarts MUST NOT produce more than one original.
- **FR-037**: The system MUST NOT automatically repeat a print whose physical outcome is unknown. It MUST ask authorized staff to check the printer and either confirm the existing output or request a marked replacement.
- **FR-038**: An explicit reprint after successful or uncertain output MUST produce one clearly marked COPY per confirmed request. The system MUST warn staff that the original may already exist.
- **FR-039**: A kitchen ticket copy MUST retain its original batch number, send time and submitted instructions. It MUST separately identify subsequent withdrawals and remaining quantities. A fully withdrawn batch MUST be marked as having no remaining preparation.
- **FR-040**: A void ticket copy MUST retain the original retraction details and both the VOID and COPY markings.
- **FR-041**: The system MUST record the requesting user or automatic trigger, document identity, destination, attempt time and outcome for each attempt. Staff confirmation and explicit copies MUST identify the responsible user.
- **FR-042**: A failed print or outstanding confirmation MUST survive navigation, reload, reconnection, shift handover and a change of authorized device. It MUST NOT depend on the original kitchen screen session.
- **FR-043**: Authorized kitchen workers and order-management staff MUST be able to retry and reprint kitchen documents within their branch. Users authorized to print a sale receipt MUST be able to retry and reprint that receipt.

#### Browser fallback

- **FR-044**: When no receipt printer is assigned, the POS MUST retain its existing browser print flow, including automatic and manual initiation, the applicable profile paper format, header and footer.
- **FR-045**: When no kitchen printer is assigned, staff MUST be able to open a browser print layout for each kitchen ticket and void ticket.
- **FR-046**: The absence of a printer assignment for one role MUST NOT disable or redirect the other role.
- **FR-047**: A blocked browser print request MUST be visible as a failure. Opening or closing a browser print dialog alone MUST NOT count as confirmed physical output.
- **FR-048**: Failure at a configured printer MUST NOT automatically start browser printing. Authorized staff MUST be able to choose browser recovery subject to the same original, uncertainty and copy rules.

#### Tenant isolation and production safety

- **FR-049**: Every printer assignment, print job, attempt and document MUST belong to exactly one tenant and branch. Its original order, retraction or sale MUST belong to the same scope.
- **FR-050**: The system MUST validate every supplied printer, branch, document and job reference against the current tenant, company, business, branch and action permissions before use.
- **FR-051**: A device MUST NOT discover, receive, print, retry, confirm or reprint another tenant's or another branch's documents, including after a scope change or reconnection.
- **FR-052**: Signing out, changing tenant or changing branch MUST stop access to the previous scope's assignments and outstanding work. A new session MUST establish its current scope before accepting print work.
- **FR-053**: Printer setup, client-visible settings, print content, status messages, diagnostics and error messages MUST NOT expose credentials, private signing material or other secrets.
- **FR-054**: Automated tests MUST use isolated test data and test printing destinations. They MUST NOT write to production or send documents to production printers.

#### Language, paper layout and responsive behaviour

- **FR-055**: All changed screens, kitchen tickets, void tickets and receipts MUST support Arabic RTL and English LTR. All new labels, warnings, errors and copy markings MUST be translated.
- **FR-056**: Printed Arabic MUST preserve joined letters and readable direction, including mixed Arabic and English content. Tickets and receipts MUST be rendered as a raster image and printed as an image (Q2).
- **FR-057**: Both paper widths MUST preserve every required field. Long names, modifiers, notes and monetary values MUST wrap without clipping, overlap or loss of information.
- **FR-058**: Numbers MUST use Latin digits. Dates MUST use the Gregorian calendar. Dates and times MUST follow the tenant's date, clock and time-zone settings.
- **FR-059**: Every changed screen MUST work at 390, 820, 1024 and 1440 px in both languages without horizontal page scrolling. Touch targets MUST be at least 44 × 44 px below 1024 px.
- **FR-060**: On phones, tabular lists MUST retain every column, use a smaller font and scroll horizontally inside their own container. They MUST NOT become cards.

### Key Entities *(include if feature involves data)*

- **Printer**: A physical printing destination available to one branch. It has a recognizable name, a supported paper width and an available delivery path.
- **Printer assignment**: The branch's selected destination for kitchen documents or receipts. Each role has at most one active destination.
- **Print job**: The printing obligation associated with one original document or an explicitly requested copy. It identifies the tenant, branch, source document, destination, language and current outcome.
- **Print attempt**: One attempt to deliver a print job. It records the destination, time, requesting user or automatic trigger, outcome and available failure information.
- **Kitchen ticket**: The paper representation of one confirmed station 5.0 batch. It retains the order identity, service details, submission time and preparation instructions.
- **Void ticket**: The paper representation of one confirmed station 5.0 retraction. It identifies the original batch and the exact quantity and instructions withdrawn.
- **Receipt**: The guest's printed representation of a saved sale. It retains the original financial amounts, tenders, service details and billable lines.
- **Copy**: An explicitly authorized additional print of an existing document. It retains the original identity and carries a visible copy marking.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: In a scripted service of 60 orders, including 30 dine-in, 15 takeaway and 15 delivery orders and at least 100 confirmed batches, 100% of batches produce exactly one original kitchen ticket within 5 seconds of confirmed send under normal printing conditions. Zero unsent quantities print.
- **SC-002**: Across 30 confirmed retractions covering reductions, removals, instruction replacements, cancellations and corrections spanning multiple batches, 100% produce exactly one correctly identified void ticket within 5 seconds under normal printing conditions.
- **SC-003**: Across 20 concurrent submissions, 20 repeated notifications, 20 reconnects and 20 simultaneous retry attempts, zero duplicate original kitchen or void tickets print. Every confirmed batch and retraction remains accounted for.
- **SC-004**: Across 20 simulated printer failures, every failure or uncertain outcome is visible within 10 seconds of the attempted print. Every affected document remains recoverable after a reload and a device handover. No confirmed kitchen work is lost.
- **SC-005**: Across 10 interruptions after physical output but before confirmation, zero automatic duplicate tickets print. Staff can resolve every outcome. Every requested replacement carries a visible COPY marking.
- **SC-006**: Across 10 settlement-generated batches and 10 failed settlement sends, every confirmed batch prints once and every failed send produces zero kitchen tickets and zero sale receipts.
- **SC-007**: For all 60 settled orders in the service rehearsal, every original receipt and tested copy matches the saved sale. The monetary difference is KWD 0.000. Print failures and retries create zero additional sales, tenders, cash movements or financial postings.
- **SC-008**: Physical samples of kitchen tickets, void tickets and receipts pass all four combinations of Arabic and English on 58 mm and 80 mm paper. Every required field is readable. No instruction, monetary amount or mixed-language identifier is clipped, reversed or omitted.
- **SC-009**: Across 10 kitchen ticket reprints after partial or full withdrawal, every copy identifies the original quantities, withdrawn quantities and remaining work correctly. No withdrawn quantity appears as new preparation work.
- **SC-010**: Tests involving two tenants, two branches per tenant, restricted users and devices switching scope produce zero unauthorized printer assignments, document disclosures, print attempts or confirmations.
- **SC-011**: With either printer role unconfigured, 100% of tested documents for that role remain available through browser printing. The configured role continues to use its assigned destination.
- **SC-012**: Every changed screen passes all eight combinations of Arabic and English at 390, 820, 1024 and 1440 px. No page scrolls horizontally. All touch targets below 1024 px meet the 44 × 44 px minimum.
- **SC-013**: During one full simulated trading day, no cashier must repeat an order, payment or kitchen send because of printing. At close, every kitchen batch and retraction has a confirmed print outcome or a visible unresolved entry. There are zero unexplained missing or duplicate originals.

## Assumptions

- The pilot is an online Kuwaiti restaurant with one kitchen printing destination per branch. The kitchen screen remains available alongside paper tickets.
- Printer assignments belong to the branch. Devices use the current branch's assignments. A separate printer assignment per POS device is deferred because the pilot has one kitchen destination and one receipt destination.
- Both roles support 58 mm and 80 mm paper. The default is 80 mm. Each original request produces one copy of the document. Additional copies require an explicit action.
- The recommended pilot connection is a small local print bridge on one restaurant device. The production application runs on a remote cloud server and cannot reach private restaurant printers directly. A local bridge can serve existing LAN or USB thermal printers while allowing tablet cashiers to continue using the POS. The PM must choose between a product such as QZ Tray, with its licensing cost, and a small PosPay bridge.
- Direct Web Serial or WebUSB would require a compatible Chromium browser, device permissions and an attached printer. It would exclude iPad Safari from direct printing. Browser access to Epson ePOS-Print or Star WebPRNT would restrict the supported printer models. Browser printing alone remains useful as a fallback but would leave the ESC/POS part of P2-T10 unmet.
- The recommended kitchen printing device is one designated, signed-in branch print station with access to the kitchen printer. It receives confirmed work as it happens. This allows the sending tablet to operate without a direct printer connection. If the station becomes unavailable, outstanding work remains visible.
- The recommended trigger is automatic printing for every confirmed batch and retraction. The acceptance scenarios and five-second targets assume this choice. If the PM selects manual initiation, timing starts when authorized staff request printing.
- The recommended Arabic output is raster rendering of the complete document. It gives consistent Arabic shaping and mixed-language direction across printer models. The pilot must verify that its larger output and slower printing meet the timing targets.
- The recommended scope excludes the cash drawer kick. Printing must leave existing cash and drawer behaviour unchanged until the PM settles FR-030.
- The five open decisions above must be settled before planning. The recommendations describe the acceptance baseline pending those decisions.
- Normal printing conditions mean an online branch, an available printing device, a reachable printer with paper, and no earlier unresolved job blocking that document. The five-second target covers ordinary service tickets and receipts of up to 20 lines. Longer documents remain subject to complete and readable output.
- Exactly-once printing means one original physical document per confirmed batch or retraction under normal delivery and confirmed failures. A device can lose confirmation after producing paper. Where physical output cannot be established, the safe outcome is visible uncertainty and staff reconciliation. Automatic retries must never guess.
- A confirmed failure before output permits another attempt at the same original. A possible partial or complete output requires an explicitly marked copy. Copies do not count as duplicate originals.
- The kitchen screen and Orders drawer show outstanding print failures for their authorized branch. The Orders drawer retains access after the active kitchen card disappears. Receipt recovery remains accessible from the original sale.
- Existing restaurant-order management and kitchen work permissions govern kitchen document recovery. Existing receipt permissions govern sale receipt copies. Existing settings permissions govern printer setup. Printing grants no additional financial or order-management authority.
- The kitchen ticket uses the recorded customer name or delivery label when available. The order number and type are sufficient when customer details are absent. Kitchen documents omit private contact and payment information.
- Kitchen documents use the printing station's language. Receipts use the requesting cashier's language. An authorized user may reprint in the current session language without changing the original sale information.
- The current POS receipt is the content baseline. Its automatic receipt setting defaults to off. Its default profile format is 80 mm. Existing header and footer behaviour remains available. The stored logo and preview preferences do not introduce new receipt content or a new preview workflow in this station.
- The assigned thermal printer's width governs thermal output. The existing POS profile format governs browser receipt output. A profile explicitly requesting A4 continues through the existing browser flow.
- Browser printing requires staff interaction where the browser requires it. A print dialog cannot establish that paper was produced. The physical timing targets apply to the configured automatic thermal path.
- Existing orders and completed sales do not generate automatic prints when the feature is enabled. Existing authorized receipt reprinting remains available.
- This station starts at medium review depth. It consumes confirmed sale amounts without changing money calculations. Any implementation that changes tenant isolation boundaries, introduces privileged cross-tenant access or changes financial behaviour requires heavy review under the constitution.
- The service sample sizes and timing targets are acceptance thresholds for this station. Passing them contributes to G3. The full pilot exit decision also depends on shift reconciliation and offline recovery.

### Dependencies / Out of scope

**Dependencies**

- **Station 5.0 — Order-to-kitchen integrity.** Its specification is merged on main. Its implementation is on hold and must be completed before station 5.3 is implemented. This station depends on its confirmed batches, retractions, settlement behaviour, paid and departure rules, ring-time prices, receipt snapshots and dated clarifications.
- Station 5.0 Q1 and FR-031 govern batches generated by settlement. FR-032 governs kitchen departure. FR-048 through FR-050a govern receipt details and retained prices. Printing must preserve these decisions.
- Existing tenant isolation, branch access, action permissions, sale recovery, POS profiles, exact money handling and browser receipt printing.
- Existing duplicate protection and recovery of confirmed restaurant work. Print outcomes must survive beyond a single kitchen screen session.
- A pilot printer and local delivery path capable of producing the agreed thermal output. Physical acceptance requires representative 58 mm and 80 mm equipment outside production.
- Isolated PGlite persistence and tenant-isolation tests with two tenants. The constitution's validation, migration and review gates apply. No production test writes or production printer tests are permitted.
- PRD P2-T10 and the printing requirement of restaurant pilot exit gate G3.

**Out of scope**

- **Station 5.1** — Bill splitting by guest, item, seat or equal share. Existing multiple tenders on one sale remain supported.
- **Station 5.2** — Service charges and changes to tip, discount or tax policy.
- **Station 5.4** — Multiple kitchen stations, routing to several printers, courses, seats and scheduled preparation.
- **Stations 5.6 and 5.7** — Offline POS operation, offline print queues and reconciliation of orders entered offline. Recovery of already confirmed online work remains in scope.
- Label printing, barcode printing and new A4 document layouts.
- A printer driver marketplace, general printer discovery, printer fleet management and configurable routing rules.
- Changes to sale calculation, payment processing, cash accounting, inventory posting and existing order or kitchen preparation rules.
- Historical production data cleanup and the complete restaurant pilot exit rehearsal.