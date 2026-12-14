# Feature Specification: Kitchen output and browser printing (station 5.3)

> Owner decision 2026-12-14: opt-in browser auto-print

**Feature Branch**: `spec/5-3-kitchen-printing`

**Created**: 2026-12-12

**Status**: Revised draft. Owner decisions recorded.

**Input**: Let each restaurant branch choose its kitchen output. Support browser printing on cashier and kitchen PCs. Allow an optional KDS and optional device-local automatic kitchen printing. Support Arabic and English receipts and kitchen tickets on 58 mm and 80 mm paper.

## Clarifications

### Session 2026-12-12

The PM originally proposed a print bridge, raster output, a dedicated print station, automatic printing and drawer control. The owner's subsequent decisions replace that proposal for 5.3.

- **Q1 — How does printing work?** Everything runs through the browser for now. Installed programs move to the end-of-roadmap station "Native apps + print agent", after the product is finished and piloted. (Owner, via PM, 2026-12-12)
- **Q2 — How is Arabic printed?** Deferred to Native apps + print agent. Raster rendering belongs to native printing. Browser output uses HTML and the browser's Arabic text rendering.
- **Q3 — Which device owns physical printing?** Deferred to Native apps + print agent. The pilot uses the browser and printers installed in the operating system.
- **Q4 — When does the system automatically deliver print jobs?** Deferred to Native apps + print agent. The pilot supports only the device-local browser automation described below.
- **Q5 — Is the cash drawer kick in scope?** Deferred to Native apps + print agent. The application sends no drawer commands in 5.3.

### Session 2026-12-12 — Branch setups and device-local printing

These decisions supersede the earlier mandatory-KDS and manual-only assumptions.

- **Q6 — Which printing setups must a branch support?** A cashier PC or laptop can print the customer receipt and optional kitchen ticket on its OS-installed printer, one tap each. Alternatively, a kitchen PC can open the KDS in a browser and print kitchen tickets on its own OS-installed printer. The KDS is optional per branch. iPads remain supported for screens only. (Owner, via PM, 2026-12-12)
- **Q7 — Can browser printing run without a dialog?** Support an opt-in "Auto-print on this screen" setting stored locally in the browser. Use Chrome or Edge launched with `--kiosk-printing` on a verified pilot PC. The intended destination is the default printer. The page cannot detect the flag. Without it, the normal browser print dialog may appear. Verify current Chrome and Edge builds before relying on silent printing. (Owner, via PM, 2026-12-12)
- **Q8 — How are duplicate automatic tickets prevented?** The first manual or automatic claim sets the server print stamp. Automatic requests that receive COPY skip invocation. Each device remembers handled station 5.0 batch IDs in a bounded local set that survives reload. Existing batches are excluded when the screen first opens. Reconnects and repeated notifications must not repeat automatic printing. (Owner, via PM, 2026-12-12)

### Deferred to station Native apps + print agent

The following decisions retain their original wording. They belong to the later station and are not implemented in 5.3.

- Q: What happens to the drawer when the branch has no physical receipt printer? → A: The receipt prints through the browser and no drawer kick is attempted or queued. The cashier sees no warning at checkout. When the branch has no receipt printer assigned, printer settings show a one-line note that drawer opening needs an assigned receipt printer. The repository has no drawer setting, so the note depends only on the missing receipt printer. (PM, 2026-12-12, D1; predicate by the lead)
- Q: What happens when a drawer kick fails or its outcome is uncertain? → A: It is never retried automatically. It shows as failed or uncertain. A user with cash permission may send one manual "open drawer" for that sale; the action is audited with user, sale and time and creates no financial movement. Rate limit: one manual open per sale; a manual attempt counts once it is dispatched or uncertain, and only a manual attempt confirmed as never dispatched may be repeated. (PM, 2026-12-12, D2)
- Q: Which cash sales trigger the drawer kick? → A: Only POS checkout and Orders completion of a restaurant bill, when the committed sale has a cash tender. Layaway completion, later payments on an existing sale, work-order invoices and accounting summaries do not. Backlog: layaway instalment collections and later payments on an existing sale may be added as kick writers on request, because real cash moves at the counter there. (PM, 2026-12-12, D3)

The later station owns the iOS and Android web wrappers with native printing, the Windows print agent, managed automatic delivery, the server print-job queue, exactly-once physical print jobs, raster and ESC/POS rendering, the bridge, device pairing and tokens.

## User Scenarios & Testing

### User Story 1 - Choose the branch's kitchen output (Priority: P1)

As the company owner, I want each restaurant branch to choose the kitchen screen and printing setup that suits its equipment.

**Why this priority**: Branches must be able to operate with a screen, a cashier printer or a kitchen PC.

**Independent Test**: Configure four branches with the four supported output choices. Verify each choice from a separate browser session.

**Acceptance Scenarios**:

1. **Given** an unconfigured branch, **When** staff send work, **Then** the KDS displays it and kitchen printing is disabled.
2. **Given** cashier printing with the KDS disabled, **When** staff send work, **Then** the cashier can print the ticket and the branch does not use the KDS as an active output.
3. **Given** cashier printing with the KDS enabled, **When** staff send work, **Then** the cashier can print the ticket and the KDS displays it.
4. **Given** kitchen PC printing, **When** staff send work, **Then** the KDS displays the batch and provides the kitchen print action.
5. **Given** any supported setup, **When** the cashier requests a receipt, **Then** the receipt uses the cashier's browser.
6. **Given** a user without branch administration access, **When** the user attempts to change the setting, **Then** the change is refused.

### User Story 2 - Print a kitchen ticket or withdrawal (Priority: P1)

As an authorized operator, I want to print a confirmed batch or withdrawal on the branch's selected screen.

**Why this priority**: Paper instructions must agree with confirmed kitchen work.

**Independent Test**: Send two batches. Reduce a sent quantity, replace an instruction and cancel the remaining unpaid items. Compare each requested document with its saved source.

**Acceptance Scenarios**:

1. **Given** two confirmed batches, **When** the operator prints the second, **Then** the document contains only the second batch's submitted lines and instructions.
2. **Given** three portions were sent and two withdrawn, **When** the operator prints the batch, **Then** the ticket distinguishes three submitted, two withdrawn and one remaining.
3. **Given** a confirmed withdrawal, **When** the operator requests its document, **Then** a prominent VOID ticket identifies the original batch, instructions and withdrawn quantity.
4. **Given** a settlement-generated batch, **When** the operator opens its recorded details, **Then** the batch remains printable through the selected setup.
5. **Given** a blocked print or cancelled dialog, **When** the operator returns to the application, **Then** the order and preparation state remain unchanged.

### User Story 3 - Automatically print new kitchen batches on this device (Priority: P1)

As a restaurant operator, I want a dedicated PC to request each new kitchen ticket once without an extra tap.

**Why this priority**: A busy kitchen can miss an optional manual action.

**Independent Test**: Open a screen containing existing work. Enable automatic printing. Send new batches, reconnect, reload and repeat notifications. Count browser print invocations by batch ID.

**Acceptance Scenarios**:

1. **Given** an eligible screen, **When** it opens for the first time, **Then** automatic printing is off.
2. **Given** existing active batches, **When** automatic printing is enabled, **Then** none of those batches is automatically printed.
3. **Given** automatic printing is active, **When** a new eligible batch arrives, **Then** the device makes one automatic browser print request for that batch.
4. **Given** an already handled batch, **When** the screen reloads, reconnects or receives repeated updates, **Then** no second automatic request is made.
5. **Given** two tabs of the same browser profile, **When** both observe the same new batch, **Then** only one tab invokes automatic printing.
6. **Given** a browser without the verified kiosk launch setting, **When** printing is requested, **Then** the normal print dialog may appear. The application never claims that silent printing is enabled in the browser.
7. **Given** unavailable or corrupt local storage, **When** the screen starts, **Then** automatic printing stays off and manual printing remains available.

### User Story 4 - Print an accurate receipt (Priority: P1)

As a cashier, I want to print a saved sale in Arabic or English and provide a clearly marked copy when requested.

**Why this priority**: The guest needs a readable record of the accepted sale.

**Independent Test**: Print a settled restaurant sale with modifiers, a discount, tax, multiple tenders and change. Reopen it after changing the menu and reusing the table.

**Acceptance Scenarios**:

1. **Given** successful POS checkout or Orders completion, **When** the cashier selects Print receipt, **Then** the browser receives the saved sale's receipt.
2. **Given** a burger with a modifier included in its KWD 3.000 unit price, **When** the receipt prints, **Then** the modifier appears and the price remains KWD 3.000.
3. **Given** a reopened completed sale, **When** the cashier selects Reprint, **Then** the receipt carries COPY and retains its saved service details and amounts.
4. **Given** a failed settlement with no sale, **When** the failure is displayed, **Then** no receipt or settlement-batch print action is offered.

### Edge Cases

- An empty send, rejected send or unsent edit creates no kitchen document.
- A correction across multiple batches can produce separate withdrawals.
- A fully withdrawn batch must clearly say that nothing remains to prepare.
- Acknowledgement and departure must not destroy authorized document access.
- Automatic printing skips batches that have already departed or have no remaining preparation.
- A correction or status update never starts another automatic batch print.
- A browser can close or fail after a print request without reporting physical output.
- A screen opened after an interruption does not automatically print its existing backlog.
- Switching tenant, branch or user stops pending work from the previous scope.
- Two independently enabled computers can each print the same batch once.

## Requirements

### Functional Requirements

#### Branch configuration

- **FR-001**: Each restaurant branch MUST support KDS only, cashier printing without KDS, cashier printing with KDS, and kitchen PC printing with KDS. KDS only MUST be the default.
- **FR-002**: Only users authorized to edit the branch MUST be able to change the setup. Its saved choice MUST apply across the branch's devices.
- **FR-003**: The selected setup MUST determine where kitchen printing is offered. A disabled KDS MUST NOT display that branch's active kitchen feed. Output choices MUST NOT change station 5.0 submission, settlement or preparation records.
- **FR-004**: Receipt output MUST remain browser printing at the cashier in every setup. Restaurant receipts MUST require an explicit cashier action.

#### Kitchen documents

- **FR-005**: An authorized operator MUST be able to request a browser ticket with one tap for each confirmed batch and recorded withdrawal on the selected printing screen. Include settlement batches and withdrawals on cancelled orders.
- **FR-006**: A kitchen ticket MUST identify the order, service type, batch and send time. It MUST show available table and server details, submitted quantities, item names, modifiers and notes. Separate instructions MUST remain separate.
- **FR-007**: A batch ticket MUST distinguish submitted, withdrawn and remaining quantities after a correction. A fully withdrawn batch MUST carry a prominent warning. A VOID ticket MUST identify one recorded withdrawal, its original batch and instructions, withdrawn quantity and confirmation time.
- **FR-008**: Kitchen documents MUST exclude unsent items, unrelated batches, prices, payments and private contact details. Empty or rejected submissions MUST produce no print action.

#### Device-local automatic printing

- **FR-009**: The eligible cashier POS or kitchen PC KDS MUST offer a local "Auto-print on this screen" toggle. It MUST default to off and survive reload when explicitly enabled. It MUST NOT change another browser's preference.
- **FR-010**: Before enabling automatic printing, the screen MUST explain the kiosk launch requirement, default printer and normal-dialog fallback. It MUST NOT claim to detect the browser flag.
- **FR-011**: The screen MUST establish a confirmed initial baseline before automatic printing starts. Batches already present on first open, reload, scope change or fresh enablement MUST NOT be automatically printed.
- **FR-012**: Each new eligible batch MUST trigger exactly one automatic browser invocation across enabled devices under normal operation, unless staff already claimed that batch manually (then zero automatic invocations). A new eligible batch is one sent from any authorized screen in the branch, absent when the printing screen's baseline was taken, and submitted after that baseline's server time; a late-committing batch with an earlier submission time is not printed automatically and stays available for manual printing. The system MUST use the persisted 5.0 batch ID. Duplicate delivery, reconnects, repeated reconciliation and multiple tabs MUST NOT repeat the invocation.
- **FR-013**: Automatic printing MUST handle confirmed, active batches only. It MUST exclude receipts, VOID tickets, empty sends, departed batches, fully withdrawn work and changes to an already handled batch.
- **FR-014**: The local printed set MUST survive reload, remain bounded, separate tenants and branches, and support safe clearing. Unavailable storage, unsafe coordination or a full set that cannot be safely reduced MUST disable automatic printing visibly.
- **FR-015**: An uncertain automatic print MUST NOT be repeated automatically. Staff MUST retain an explicit manual action. A deliberate repeat MUST carry COPY when the batch is in the local printed set or was submitted before the screen's printing baseline. Every printing screen (cashier POS, Orders, KDS) takes this baseline from the server time of its initial snapshot at page load, whether automatic printing is on or off. If the baseline or the local set is unavailable, a manual print of a batch is marked COPY (marking an original as COPY is harmless; missing COPY is not). Because the local set can be pruned, reset or unavailable, this second condition marks historical repeats as COPY even without local evidence.

#### Receipts

- **FR-016**: The cashier MUST be able to print an accepted sale from POS and Orders using its saved sale identity. A reopened sale or explicit receipt reprint MUST carry a translated COPY marking.
- **FR-017**: Receipts MUST preserve available business details, configured header and footer, invoice number, sale time, customer, billable lines, serial numbers, performers and shares. They MUST include service details, modifiers and notes saved by 5.0.
- **FR-018**: Receipts MUST display saved quantities, unit prices, line totals, discounts, tax information, currency, total, visible tender methods and amounts, and positive change. They MUST preserve existing refund signs and labels. An included modifier MUST NOT be charged again.
- **FR-019**: Receipt amounts MUST retain their exact saved value at K1 currency precision. A required amount that is missing, not a valid decimal, or not exactly representable at its currency's precision MUST stop printing with a translated error. The receipt never recomputes or cross-checks totals; it prints the saved values.

#### Safety, language and layout

- **FR-020**: Printing MUST NOT submit work, acknowledge withdrawals, advance preparation, change departure, reopen a bill, repeat settlement or create a financial movement.
- **FR-021**: Detectable loading, rendering or browser invocation failures MUST be visible. Opening or closing a dialog MUST NOT be reported as successful physical printing.
- **FR-022**: Every setting and source read or write MUST respect the current tenant, business, branch and applicable permission. A scope change MUST invalidate pending print requests.
- **FR-023**: Kitchen tickets, VOID tickets and receipts MUST support Arabic RTL and English LTR on 58 mm and 80 mm paper. Long text MUST wrap without loss. Mixed-language identifiers and amounts MUST retain their reading order. Existing A4 receipt support MUST remain available.
- **FR-024**: New text MUST be translated. Screens and documents MUST use Latin digits, Gregorian dates and the tenant's date, clock and time-zone settings.
- **FR-025**: Every changed screen MUST work at 390, 820, 1024 and 1440 px in both directions without horizontal page scrolling. Touch targets MUST be at least 44 × 44 px below 1024 px. Phone tables MUST keep all columns, use smaller text and scroll sideways inside their container. They MUST NOT become cards.

### Key Entities

- **Branch output mode** — The branch's kitchen screen choice, kitchen printing location and fixed receipt output.
- **Device preference** — The local automatic printing choice for the eligible screen.
- **Printed batch set** — A bounded collection of locally handled batch IDs.
- **Kitchen ticket** — A printable view of a confirmed 5.0 batch.
- **VOID ticket** — A printable view of one recorded withdrawal.
- **Receipt** — A printable view of a saved sale and its authorized details.

## Success Criteria

### Measurable Outcomes

- **SC-001**: Two tenants with two branches each retain independent settings. All four supported setups behave as configured. Unauthorized setting changes and document reads are refused.
- **SC-002**: Across 12 batches covering all three service types and both settlement paths, every requested ticket matches its batch. Zero unsent quantities appear.
- **SC-003**: Across 10 withdrawals covering reductions, replacements, removals and cancellation, every requested VOID identifies the correct original work. All affected batch tickets show the correct remaining quantities.
- **SC-004**: Across 100 new eligible batches on each supported automatic printing screen, each batch produces one automatic browser invocation across enabled devices under normal operation (batches printed manually first, and late commits older than the baseline, are excluded as FR-012 defines). Repeated events, reconnects, reloads and competing tabs produce zero duplicate automatic invocations.
- **SC-005**: Across 20 batches present before opening or enabling the screen, zero are automatically printed. Disabled automation, failed storage, scope changes and safe clearing produce zero backlog prints.
- **SC-006**: Across 12 saved sales covering all six GCC currencies, every printed amount matches its saved value. Every explicit receipt copy carries COPY.
- **SC-007**: All 12 combinations of three document types, two languages and two thermal widths pass visual inspection without clipped or missing information.
- **SC-008**: Printing failures, cancelled dialogs, repeated notifications and payment recovery create zero extra business records or financial movements.
- **SC-009**: Every changed screen passes all eight language and viewport combinations in FR-025. Screen workflows remain usable on iPad.
- **SC-010**: The pilot records separate current Chrome and Edge results for ordinary browser printing and `--kiosk-printing`. Only verified configurations are approved for unattended browser printing.

## Assumptions

- Cashier and kitchen printing use PCs or laptops with OS-installed printers.
- iPads support application screens. Printing on iPad is outside the pilot commitment.
- A device means one browser profile and origin on a computer. Separate profiles and browsers have independent local storage.
- One tap means one application action. Browser and operating-system confirmation steps may still apply.
- Exactly once applies to the first server-authorized automatic browser invocation across devices under normal operation. Physical output cannot be confirmed by the browser.
- A crash between recording a local batch ID and invoking printing may require a manual copy.
- The cashier's applicable profile supplies receipt formatting. The default thermal width is 80 mm.
- Existing unrelated non-restaurant receipt behaviour remains compatible.
- No owner questions remain open.

## Dependencies and Out of Scope

Implementation starts after the complete station 5.0 implementation merges. Its specification is already merged.

Station 5.0 owns submission, withdrawals, reconciliation, settlement, departure and sale snapshots. Its FR-031, FR-032 and FR-048 through FR-050a apply.

Stations 5.6 and 5.7 depend on this browser path for cashier printing during an outage. Offline storage, synchronization and outage recovery remain outside 5.3.

Bill splitting, new charges, kitchen routing, printer discovery, new A4 layouts and changes to financial calculations remain outside this station.

## Known limitation (accepted 2026-12-14)

The first-print mark (`kitchen_orders.printed_at`) is claimed before the browser print dialog opens. A browser cannot tell a confirmed print from a cancelled one (`window.print` and `afterprint` behave the same either way), so if the first print is cancelled, the next print of that batch shows COPY. This is the safe direction: it cannot produce two originals.
