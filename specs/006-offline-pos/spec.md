# Feature Specification: Offline POS with a durable queue (stations 5.6/5.7)

**Feature Branch**: `spec/5-6-offline-pos`

**Created**: 2026-12-12

**Status**: Draft

**Input**: Let a restaurant POS continue taking orders, sending kitchen work, accepting eligible payments and printing receipts during an internet outage. Preserve every accepted action on the device until it is reconciled with the server. Restore normal service without losing or duplicating orders, payments or kitchen work. Make conflicts, expired access and outstanding money visible to authorized staff. This is a heavy-tier station because it affects money, tenant isolation and device security. It supplies the offline part of restaurant pilot exit gate G3.

## Clarifications

### Session 2026-12-12

- Q1: How does kitchen work reach the kitchen during an outage? → A: The POS shows each sent ticket and offers browser printing at the cashier during the outage. The kitchen screen catches up from the synced queue on reconnect and shows each batch once. Station 5.3 uses browser printing. (PM, 2026-12-12)
- Q2: Which tenders complete offline? → A (owner (card), 2026-12-12, relayed by PM): cash; card/KNET taken on the standalone terminal, recorded as "pending verification" and reconciled against the terminal report after sync; and on-account for known customers, capped per customer and per device. Conditions:
  - After sync, every pending-verification card/KNET sale stays in a reconciliation queue until it is matched to the terminal report.
  - A sale still unmatched after the terminal report is flagged to a manager. It is never cancelled automatically.
  - The per-customer and per-device on-account caps are tenant settings with conservative defaults (M2).
- M1: How is cash from an offline sale handled when it syncs after its shift closed? → A (PM, 2026-12-12): the closed shift, its submitted closure and variance are never changed. A manager approves an append-only late-sale reconciliation entry linked to that shift, the sale and the amount. The general ledger posts it only when auto-post is on, through the shared helper `postIfEnabled` (`src/lib/accounting/post-if-enabled.ts`, ratified 2026-12-12, created by whichever of layaway, 3.5 or 4.6 lands first; with auto-post on, a missing posting result raises `PostingRequiredError`). This station uses `postIfEnabled` once it has landed; the posting function itself lives in `src/lib/accounting/auto-post.ts`. No second posting rule. The shift's variance report shows it as a separate "late sales" line, not inside the counted variance. The same rule applies to on-account sales and to card/KNET verified after the close.
- M2: Default offline on-account caps? → A (PM, 2026-12-12; the owner may change the numbers): KWD/BHD/OMR 10.000 per customer and 50.000 per device; SAR/AED/QAR 100.00 per customer and 500.00 per device. The per-customer cap never exceeds the customer's remaining credit limit at the last sync. One balance per device, shared by all cashiers on it, across branches.
- M3: Who resolves the offline review queues and changes the settings? → A (PM, 2026-12-12): the card/KNET reconciliation queue, unmatched flags, quarantine and late-sale reviews need `manageSales`; the two caps need `manageCustomerCredit`; the idle-lock time needs `manageSettings`. Every decision is audited.
- Q3: Maximum offline age? → A: Fixed at 24 hours. Not a tenant setting. (PM, 2026-12-12)
- Q4: Offline receipt numbering? → A: A device-prefixed offline number, linked to the server invoice number on sync; searchable by either. (PM, 2026-12-12)
- Q5: May a signed-in cashier keep selling after the online session expires? → A: Yes, under a time-limited offline grant, with these conditions (PM, 2026-12-12):
  - The grant is issued only at an online sign-in on an enrolled device.
  - It is signed by the server and carries tenant, branch, device, user and an expiry no later than the Q3 limit.
  - It is kept in non-exportable storage where the platform allows it, and it is never refreshed offline.
  - On reconnect the server revokes it if the user or device was deactivated, and that device's sync goes to quarantine (owner decision AC5: deactivated accounts are blocked everywhere).
  - After a configurable idle time the screen locks; only the same signed-in user can unlock it, and user switching is impossible offline.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Keep selling for cash during an outage (Priority: P1)

As a cashier, I want to take orders and cash payments when the internet fails so that the restaurant can continue serving guests.

**Why this priority**: An outage during service must not stop cash trading or leave the cashier without a record of money received.

**Independent Test**: Prepare a signed-in POS with an open shift. Disconnect it from the internet. Create, park, reopen and settle restaurant bills. Restart the device before reconnecting.

**Acceptance Scenarios**:

1. **Given** a prepared POS with an open shift, **When** the internet fails, **Then** the cashier can ring available menu items, select modifiers, enter preparation notes and change unsent quantities.
2. **Given** an unpaid dine-in bill, **When** the cashier parks it and starts another order, **Then** the original bill remains available in the running-bills list on that device.
3. **Given** a parked bill, **When** the cashier restarts the device offline and remains authorized, **Then** the bill reopens with its original identity, items, prices, instructions and kitchen submission state.
4. **Given** a bill of KWD 4.750, **When** the cashier accepts KWD 5.000 in cash, **Then** the POS records KWD 0.250 change, retains KWD 4.750 against the original shift and offers an offline receipt.
5. **Given** a completed offline payment, **When** the cashier reprints the receipt or reloads the POS, **Then** the original payment remains recorded once and the bill cannot be paid again.
6. **Given** a device that cannot preserve another action, **When** the cashier attempts payment, **Then** the POS refuses completion before instructing the cashier to accept money.

---

### User Story 2 - Know whether the POS is connected and what is waiting (Priority: P1)

As a cashier, I want to see whether my work has reached the server and which actions still need attention.

**Why this priority**: A cashier must distinguish locally saved work from confirmed work before handing over a register or closing a shift.

**Independent Test**: Disconnect a prepared POS, perform several actions and reconnect it with one action deliberately rejected. Inspect the status throughout.

**Acceptance Scenarios**:

1. **Given** the restaurant network still works but the hosted service is unreachable, **When** the cashier uses the POS, **Then** a persistent offline indicator appears with the waiting action count and last successful sync time.
2. **Given** three waiting actions, **When** the cashier reloads the POS offline, **Then** the indicator still shows three waiting actions.
3. **Given** five waiting actions, **When** the server confirms four and rejects one, **Then** the POS shows one unresolved action, its affected bill, the reason and the next available action.
4. **Given** an offline POS, **When** the cashier opens payment or switches between Products and Cart on a phone, **Then** the offline status and waiting count remain visible.

---

### User Story 3 - Sync completed work exactly once (Priority: P1)

As a cashier, I want saved work to reach the server automatically when connectivity returns, even if the connection fails repeatedly.

**Why this priority**: Duplicate sales, drawer movements and kitchen instructions would make offline trading unsafe.

**Independent Test**: Queue orders with successive edits, kitchen submissions and payments. Interrupt synchronization before and after server confirmation. Repeat the same submissions several days later.

**Acceptance Scenarios**:

1. **Given** an offline order with several edits, two kitchen submissions and a cash payment, **When** connectivity returns, **Then** the server applies the actions in their original order and records one settled restaurant order.
2. **Given** a server that recorded a payment before the connection failed, **When** the device retries the unanswered payment, **Then** it recovers the original sale and invoice without another charge, cash movement or inventory deduction.
3. **Given** an order successfully synchronized three days earlier, **When** the device submits its original creation and payment actions again, **Then** the server returns the existing results and creates no additional order or sale.
4. **Given** an unanswered online checkout when the outage starts, **When** the cashier resumes recovery, **Then** the POS continues the original attempt without creating a second offline payment.
5. **Given** an unresolved action for one bill, **When** an independent bill is ready to sync, **Then** the independent bill can sync without applying later actions that depend on the unresolved action.

---

### User Story 4 - Get kitchen work through an outage (Priority: P1)

As a cashier and kitchen worker, I want to identify what needs preparation during an outage and avoid preparing it again when connectivity returns.

**Why this priority**: The kitchen screen also loses its connection to the hosted service. A saved order alone cannot tell the kitchen what to prepare.

**Independent Test**: Disconnect the POS and kitchen screen. Submit two batches for one bill, record their actual kitchen handoff and settle the bill. Reconnect both devices and inspect the recovered kitchen work.

**Acceptance Scenarios**:

1. **Given** an offline POS with unsent items, **When** the cashier selects Send to kitchen, **Then** the POS saves one identifiable batch and clearly states whether the kitchen has received it.
2. **Given** a batch handed to the kitchen locally, **When** the cashier adds another item and sends again, **Then** the second batch contains only the additional item.
3. **Given** a batch already handed to the kitchen during the outage, **When** the devices reconnect, **Then** the recovered batch retains its identity and handoff history without issuing a second preparation instruction.
4. **Given** a batch that never reached the kitchen, **When** connectivity returns, **Then** the outstanding work becomes visible for preparation or explicit resolution.
5. **Given** unsent items at checkout, **When** the POS cannot save the required kitchen submission with the settlement, **Then** it refuses payment and preserves the unpaid bill.
6. **Given** an uncertain kitchen handoff, **When** the cashier retries, **Then** the POS identifies the existing batch and requires confirmation of its disposition before issuing another original instruction.

---

### User Story 5 - Resolve conflicting bills and prices (Priority: P1)

As a cashier or branch manager, I want to see differences between offline work and confirmed restaurant records so that I can resolve them without losing money or overwriting another cashier's work.

**Why this priority**: Disconnected devices cannot see each other's changes. Silent replacement could lose a guest's order or produce a second sale.

**Independent Test**: Disconnect two prepared devices. Change the same table bill on both. Change menu prices and deactivate an item online. Reconnect each device in turn.

**Acceptance Scenarios**:

1. **Given** an item rung offline at KWD 2.500, **When** its confirmed menu price becomes KWD 2.750 before sync, **Then** the original bill retains KWD 2.500, the current menu retains KWD 2.750 and the difference is audited.
2. **Given** an item that was available when the device last synchronized, **When** the server finds it deactivated, **Then** the affected action is held for review and the original quantities and any money received remain visible.
3. **Given** two offline devices that independently open table T7, **When** both synchronize, **Then** only one running bill occupies T7 and the competing bill remains available for resolution.
4. **Given** a bill settled elsewhere during the outage, **When** another device submits a separate payment for that bill, **Then** the server refuses a second settlement and identifies the additional money for reconciliation.
5. **Given** a rejected action, **When** an authorized manager resolves it, **Then** the original action, decision, reason and resulting records remain traceable.

---

### User Story 6 - Stop selling when offline authority expires (Priority: P1)

As a restaurant owner, I want a limit on how long a device can trade without checking in so that outdated permissions and business data cannot be used indefinitely.

**Why this priority**: A disconnected device cannot discover changes to its permissions, shift or menu.

**Independent Test**: Prepare a device, disconnect it and advance the elapsed outage through the permitted limit. Restart it and change its clock before reconnecting.

**Acceptance Scenarios**:

1. **Given** a device approaching its offline limit, **When** the cashier views the POS, **Then** the remaining selling time and the need to reconnect are visible.
2. **Given** a device at its offline limit, **When** the cashier attempts to add an item, submit kitchen work or take payment, **Then** the POS refuses the action and preserves all outstanding work.
3. **Given** an outage longer than the limit, **When** the device restarts or its clock moves backward, **Then** it gains no additional selling time.
4. **Given** a stopped device, **When** it completes an authorized sync and refreshes its selling information, **Then** eligible trading resumes without losing earlier work.

---

### User Story 7 - Protect sales from expired or revoked devices (Priority: P1)

As a branch manager, I want outstanding sales from a device that has lost authorization to be preserved for review without allowing continued unauthorized trading.

**Why this priority**: Removing access must protect company data while preserving evidence of money already received.

**Independent Test**: Record cash sales offline. Revoke the device or cashier from another connected device. Repeat with expired selling authority. Reconnect and review the outstanding sales.

**Acceptance Scenarios**:

1. **Given** a device whose selling authority expires offline, **When** expiry is detected, **Then** selling stops and unresolved actions enter quarantine.
2. **Given** a device revoked during an outage, **When** it reconnects, **Then** ordinary synchronization stops before any new sale is posted and outstanding work is submitted for authorized review.
3. **Given** a failed quarantine upload, **When** the device restarts, **Then** the protected queue remains available for recovery and the device cannot resume selling.
4. **Given** a manager reviewing quarantined sales, **When** the manager confirms a legitimate sale, **Then** the system reconciles it once against its original identity and records the manager's decision.
5. **Given** a device with outstanding quarantined money, **When** a user signs out or requests a device reset, **Then** the POS does not silently erase that money.
6. **Given** a device switched to another company, **When** the new company signs in, **Then** its users cannot see or synchronize the previous company's queue.

---

### User Story 8 - Handle payment methods that cannot be confirmed offline (Priority: P1)

As a cashier, I want to know which payment methods are available during an outage so that I never tell a guest that an unverified payment succeeded.

**Why this priority**: A pending electronic payment and a completed cash sale have different financial consequences.

**Independent Test**: Disconnect a prepared register. Attempt cash, on-account, card and KNET settlement. Reconnect with confirmed, declined and unknown electronic payment outcomes.

**Acceptance Scenarios**:

1. **Given** an eligible cash payment, **When** the cashier confirms the amount received, **Then** the POS completes the local settlement and records the correct change.
2. **Given** offline on-account sales are permitted and a customer has sufficient remaining allowance, **When** the cashier completes an eligible sale, **Then** the customer's outstanding amount increases once without increasing drawer cash.
3. **Given** either offline credit cap would be exceeded, **When** the cashier attempts another on-account sale, **Then** the POS refuses that payment and preserves the unpaid bill.
4. **Given** a card or KNET payment without confirmed approval, **When** the cashier attempts checkout, **Then** the POS never marks the bill paid or prints a paid receipt.
5. **Given** an electronic payment awaiting verification, **When** the server confirms its original approval, **Then** the POS settles the bill once without initiating another charge.
6. **Given** an offline register, **When** the cashier attempts a refund, a post-payment void, shift closure or a report, **Then** the POS explains the restriction and creates no deferred financial action.

---

### User Story 9 - Reconcile late sales and shift cash (Priority: P2)

As a manager, I want to trace late transactions to their original cashiers, devices and shifts so that I can reconcile the drawer and investigate exceptions.

**Why this priority**: The owner needs an accurate explanation of late sales and any difference between counted and expected cash.

**Independent Test**: Synchronize cash sales from two devices, including a price conflict, a repeated submission and a sale whose original shift has already closed. Compare the audit history with the drawer reconciliation.

**Acceptance Scenarios**:

1. **Given** an open shift with KWD 20.000 opening cash and KWD 35.750 retained offline cash, **When** all eligible sales synchronize, **Then** expected cash is KWD 55.750 in the absence of other movements.
2. **Given** a sale replayed several times, **When** the manager inspects its history, **Then** the original sale and its retries are distinguishable and its money appears once.
3. **Given** an offline cash sale whose original shift has closed, **When** it reaches the server, **Then** the manager sees a reconciliation exception and the system neither changes the submitted closure nor assigns the sale to another shift.
4. **Given** an offline receipt presented by a guest after sync, **When** an authorized user searches its original reference, **Then** the corresponding final invoice and settlement history are available.

### Edge Cases

- **Connection flapping**: Preserve unanswered actions and their identities. Resume from the earliest unresolved dependency. A brief connection must not reset the offline limit.
- **Reload or device restart**: Restore locally accepted work, outstanding attempts, receipt references and the remaining offline allowance. Require online recovery if authorization cannot be established.
- **Browser storage cleared externally**: The device loses its offline readiness. Require online preparation before selling again. Flag any detectable gap for manager reconciliation. Work destroyed before upload cannot be recovered from the server. Require a manager disposition before restoring readiness.
- **Storage full or unavailable**: Stop accepting actions that cannot be preserved. Never report an unsaved order, kitchen submission or payment as successful.
- **Two offline devices use the same table**: Preserve both bills separately. Keep the confirmed table assignment until an authorized resolution.
- **Sale arrives after shift closure**: Preserve the original shift and cash evidence. Require the approved late-cash reconciliation process.
- **Menu price changes**: Keep the verified ring-time price on the existing line. Use the current confirmed price for future additions after refresh.
- **Item or modifier deactivated**: Prevent new use after refresh. Retain affected offline work for review.
- **Server rejects an action**: Show the reason. Hold dependent actions. Continue independent work where safe.
- **Device clock skew**: Do not use a changed local clock to extend selling authority or establish the order of competing changes.
- **Very long outage**: Stop trading at the limit. Preserve outstanding work beyond the limit without automatic expiry.
- **Tenant, branch or user switch**: Lock the previous queue to its original scope. Never transfer its contents or permissions.
- **Unknown payment outcome**: Recover the original attempt before allowing another settlement of that bill.
- **Unknown kitchen handoff**: Preserve the batch and require an explicit disposition. Do not automatically issue another preparation instruction.
- **Receipt printing fails**: Preserve the completed payment. Allow a copy of the same receipt without repeating checkout.
- **Concurrent tabs on one device**: Prevent competing submissions from creating duplicate actions, receipts or payments.
- **Two devices sell the last available item**: Preserve both sales for reconciliation. Surface the stock discrepancy without silently removing either transaction.

## Requirements *(mandatory)*

### Functional Requirements

#### Offline readiness and authorization

- **FR-001**: The POS MUST support offline restaurant trading on a device prepared during an authorized online session.
- **FR-002**: Before declaring a device ready, the POS MUST confirm its tenant, company, branch, device identity, cashier, permissions, register, open shift, currency and required selling information.
- **FR-003**: The POS MUST make the current offline readiness visible while connected. Missing information or unavailable durable storage MUST prevent readiness.
- **FR-004**: The POS MUST retain the minimum information needed to reopen the prepared register, price available items, apply permitted adjustments, identify eligible customers, restore local bills and reproduce offline receipts.
- **FR-005**: The POS MUST require an existing authorized cashier and an open shift before accepting offline sales. Opening a shift offline MUST be refused.
- **FR-006**: A new cashier sign-in, account switch or grant of permissions MUST require connectivity. The POS MUST NOT introduce a cashier PIN or retain a password for offline sign-in.
- **FR-007**: An already signed-in cashier MAY continue selling after the online session expires, only under an offline grant (Clarifications Q5). The grant MUST be issued only at an online sign-in on an enrolled device; MUST be server-signed and bound to tenant, branch, device and user; MUST expire no later than the offline age limit (FR-009); MUST be kept in non-exportable storage where the platform allows it; and MUST NOT be renewed offline.
- **FR-007a**: On reconnect, the server MUST reject a grant whose user or device has been deactivated, and MUST place that device's unsynced work in quarantine (FR-092) rather than accepting it as normal sales.
- **FR-007b**: After an idle time the POS MUST lock the screen. Only the same signed-in user MAY unlock it; switching users offline MUST be impossible. The idle time is a tenant setting with a default of 5 minutes. The unlock mechanism is chosen in the plan and MUST NOT introduce a cashier PIN for sign-in or allow another user to sign in.
- **FR-008**: The POS MUST distinguish loss of connectivity from a confirmed loss of authorization. A failed connection alone MUST NOT erase work or count as confirmed revocation.
- **FR-009**: A device MUST stop accepting new sales when it has been offline for 24 hours (fixed, not configurable; Clarifications Q3).
- **FR-010**: Offline age MUST run from the last successful authorized synchronization of selling information. Restarting the application, changing the clock or briefly reaching the server MUST NOT renew it.
- **FR-011**: The POS MUST display the remaining offline selling time and warn the cashier during the final hour. If elapsed time cannot be established reliably, the POS MUST suspend selling until online verification.
- **FR-012**: Reaching the age limit MUST preserve all saved work. Synchronization and authorized recovery MUST remain possible regardless of the age of that work.

#### Restaurant orders and local durability

- **FR-013**: The POS MUST allow eligible cashiers to create dine-in, takeaway and delivery orders offline using the restaurant rules of station 5.0.
- **FR-014**: The cashier MUST be able to add items, choose available modifiers, enter preparation notes and correct unsent quantities using the last confirmed selling information.
- **FR-015**: The POS MUST support parking and reopening locally available restaurant bills through the running-bills flow. It MUST preserve their existing restaurant order identity.
- **FR-016**: The POS MUST identify locally available bills and last-known table availability as potentially outdated. It MUST NOT imply that another device can see offline changes.
- **FR-017**: A restaurant order created on a prepared register MUST receive a stable client order id on the device before its first saved action. That identity MUST survive parking, editing, settlement, reload and sync.
- **FR-018**: An existing restaurant order taken offline MUST retain its confirmed order identity and the last confirmed version known to the device.
- **FR-019**: The POS MUST durably save each accepted action before displaying local success, clearing the bill, instructing the cashier to accept payment or presenting a new kitchen instruction.
- **FR-020**: Each queued action MUST retain its original order identity, action identity, idempotency key, content, sequence, dependencies, capture time and authorization scope.
- **FR-021**: Locally accepted actions MUST survive application closure, reload, device restart and loss of connectivity while device storage remains intact.
- **FR-022**: Failure to save an action MUST leave the previous confirmed local state intact and show the cashier what failed.
- **FR-023**: The POS MUST NOT silently discard outstanding work because of queue age, a new cart, sign-out, session expiry, an application update or a failed sync.
- **FR-024**: The POS MUST refuse offline changes that require unavailable current information or permissions. Corrections to previously submitted kitchen quantities MUST require connectivity unless their safe handoff can be established under the approved outage procedure.

#### Connection status and recovery

- **FR-025**: The POS MUST determine whether it can reach the hosted service independently of whether the device remains connected to the restaurant network.
- **FR-026**: Every POS size MUST continuously show the current connection state and number of unresolved actions. The status MUST distinguish offline, syncing, synchronized and attention required.
- **FR-027**: The waiting count MUST include saved actions awaiting confirmation, unanswered attempts, rejected actions and quarantined actions available to the current authorized user. Retries MUST NOT increase the count.
- **FR-028**: The POS MUST show the last successful sync time, affected bills, unresolved payment amounts, reasons for failure and permitted recovery actions.
- **FR-029**: The POS MUST start synchronization automatically when authorized connectivity returns. It MUST resume when the POS reopens if the device suspended background activity.
- **FR-030**: The cashier MUST be able to retry synchronization without creating a new order, payment or kitchen instruction.
- **FR-031**: The POS MUST apply queued actions in their original sequence. An unresolved action MUST block actions that depend on it. Independent bills MAY continue synchronizing.
- **FR-032**: The POS MUST distinguish a temporary failure, an unknown outcome, a permanent rejection and a confirmed success. Only confirmed results or recorded resolutions MAY remove actions from the unresolved count.
- **FR-033**: A device MUST refresh its confirmed restaurant, kitchen, table, menu, permission and shift information after reconnecting. Refresh MUST NOT overwrite unresolved local changes.
- **FR-034**: A POS MUST NOT report that all work is synchronized while any action remains unanswered, rejected or awaiting review.

#### Durable duplicate protection

- **FR-035**: A prepared register MUST send its device identity, client order ID, stable action ID and distinct idempotency key from the first online or offline submission of each order action. Ordinary connected clients keep their existing online path.
- **FR-036**: For prepared registers, the combination of tenant and client order id MUST identify at most one restaurant order permanently. Duplicate protection MUST remain effective after ordinary retry records expire.
- **FR-037**: A repeated prepared-register action with the same identity and original content MUST recover its existing result without repeating its business effects, including when submitted days later.
- **FR-038**: Reusing an action identity or idempotency key with different content MUST produce a visible conflict. It MUST NOT alter the original result.
- **FR-039**: An unanswered checkout MUST retain its original submission details. The POS MUST NOT rebuild it from an edited bill, issue a new payment identity or discard it because the usual pending-attempt period elapsed.
- **FR-040**: Duplicate protection MUST cover order creation, line changes, kitchen submissions, settlement, invoice creation, tenders, customer balances, drawer movements, ledger postings and inventory deductions.
- **FR-041**: Concurrent requests, double taps, repeated notifications and lost responses MUST produce the same financial and kitchen results as one successful submission.
- **FR-042**: Recovery of an existing result MUST recheck current authorization before disclosing it. A previous successful submission MUST NOT grant permanent access to its contents.

#### Payments, money and shifts

- **FR-043**: The POS MUST allow an authorized cashier to complete a cash sale offline against the original confirmed open shift. It MUST calculate the amount received, change and cash retained.
- **FR-044**: Offline, the POS MUST accept cash; card/KNET taken on the standalone terminal, recorded as "pending verification"; and on-account for known customers within the per-customer and per-device caps (Clarifications Q2, owner). Other tenders MUST be refused offline.
- **FR-044a**: After sync, each pending-verification card/KNET sale MUST appear in a reconciliation queue until it is matched to the terminal report. A sale still unmatched after the terminal report MUST be flagged to a manager and MUST NOT be cancelled automatically.
- **FR-044b**: The per-customer and per-device offline on-account caps MUST be tenant settings with conservative defaults.
- **FR-045**: Where offline on-account sales are allowed, the POS MUST require an eligible existing customer and enforce both a per-customer cap and an aggregate per-device cap.
- **FR-046**: Offline credit MUST NOT exceed the smaller of the customer's remaining authorized allowance and the device's remaining allowance. Missing or exhausted allowances MUST prevent further offline credit.
- **FR-047**: Outstanding offline credit MUST consume its allowance across bills, reloads and retries. Allowances MUST NOT reset until the server confirms the corresponding reconciliation. One installation balance MUST cover all cashiers and branches. An authorized branch transition MUST retain installation identity and require prior reconciliation of outstanding consumption.
- **FR-048**: Customer allowances assigned to different devices MUST collectively remain within the customer's authorized offline credit cap.
- **FR-049**: An on-account sale MUST record the receivable once and MUST NOT increase cash received or expected drawer cash.
- **FR-050**: A card or KNET payment without confirmed approval MUST NOT count as paid, increase received funds or produce a paid receipt. The POS MUST preserve the attempt before terminal use. Capture confirmation MUST retain the terminal reference, amount and approval code if shown. Incomplete evidence MUST remain protected.
- **FR-051**: Reconnection MUST verify a pending electronic payment before settlement. Unknown outcomes MUST remain pending. Declined payments MUST remain unpaid. The POS MUST NOT initiate another charge automatically.
- **FR-052**: Offline refunds, post-payment voids, shift opening, shift closing and reports MUST be refused. Refused operations MUST NOT be queued for automatic execution later.
- **FR-053**: The POS MUST prevent shift closure through the register while it holds unresolved financial actions belonging to that shift.
- **FR-054**: The server MUST recompute each synchronized order's line amounts, discounts, taxes, adjustments, total, tender allocation and change from validated order details. It MUST reject inconsistent submitted amounts.
- **FR-055**: Money MUST use exact values stored at scale 3. Each line MUST round half-up to the currency's minor unit. KWD, BHD and OMR use three decimal places. SAR, AED and QAR use two. Floating-point money calculations MUST NOT be used.
- **FR-056**: Offline settlement MUST preserve station 5.0's ring-time price and settlement rules. The server MUST validate the captured item and modifier prices against the selling information authorized for the device.
- **FR-057**: Count retained cash after change exactly once. An open shift MUST include it once in expected cash. A closed shift MUST show approved late cash only on its separate “late sales” line. Submitted expected cash, actual cash and variance MUST stay unchanged. GL posting MUST occur at most once. An approved late sale MUST use `postIfEnabled`. Auto-post off creates no GL entry. Auto-post on requires exactly one successful posting.
- **FR-058**: A cash sale received after its original shift closed MUST enter reconciliation review. The system MUST preserve the original shift, cashier and amount. It MUST NOT reopen a closed shift, change a submitted closure or move cash to another shift.
- **FR-059**: An authorized resolution of late cash MUST account for the money exactly once and show its relationship to the original shift's submitted and reconciled amounts. It MUST preserve the original closure and any recorded variance.
- **FR-060**: A bill with a locally completed or uncertain payment MUST remain protected against a second settlement until the original outcome is established. On receipt the server MUST register interrupted cash attempts and block competing collection through both settlement writers until verified resolution.

#### Offline receipts

- **FR-061**: A completed offline sale MUST produce a printable receipt without requiring access to the hosted service.
- **FR-062**: Each offline receipt MUST carry a unique device-prefixed number. Sync MUST link it permanently to the server invoice number. Authorized users MUST be able to find the sale by either reference (Q4).
- **FR-063**: The receipt MUST clearly identify its offline status and show the original transaction time, branch, cashier, bill details, amounts, tender and change. It MUST preserve the receipt details required by station 5.0.
- **FR-064**: An offline receipt reference MUST never be reused for another sale, including after a restart, retry or device replacement.
- **FR-066**: A reprint MUST identify itself as a copy and preserve the original sale details. Printing failure or reprinting MUST NOT repeat payment.
- **FR-067**: A pending electronic payment MAY produce a pending-payment acknowledgement. It MUST clearly state that payment remains unverified and MUST NOT appear to be a paid receipt.

#### Kitchen operation during an outage

- **FR-068**: The POS MUST preserve each offline kitchen submission as a distinct station 5.0 batch with its order, quantities, modifiers, preparation notes and original submission time.
- **FR-069**: During an outage the POS MUST show each sent kitchen ticket and offer browser printing at the cashier. On reconnect the kitchen screen MUST receive the queued batches and show each batch exactly once (Clarifications Q1).
- **FR-070**: The POS MUST distinguish a locally saved submission, a confirmed local handoff, an uncertain handoff and server confirmation. It MUST NOT claim that a disconnected kitchen screen received an instruction.
- **FR-071**: Every local kitchen instruction MUST carry a stable batch reference recognizable during reconciliation. Additional submissions MUST exclude quantities already submitted.
- **FR-072**: A batch handed to the kitchen offline MUST synchronize under its original identity. Recovery MUST preserve its handoff record and MUST NOT trigger another original preparation instruction or automatic original print.
- **FR-073**: A batch without a confirmed handoff MUST remain visibly outstanding until delivered or explicitly resolved. Uncertain handoffs MUST require verification before another instruction is issued.
- **FR-074**: Recording a local handoff MUST NOT mark food prepared, served or acknowledged by the kitchen screen.
- **FR-075**: Offline settlement with unsent quantities MUST preserve the required batch and payment together. Failure to preserve the complete action MUST leave the bill unpaid and its quantities unsent.
- **FR-076**: On reconnect, kitchen recovery MUST follow station 5.0's confirmed preparation and departure rules. Previously handed-off work MUST remain distinguishable from new work. Departed or completed work MUST NOT be reopened automatically.
- **FR-077**: The POS MUST keep kitchen work associated with a rejected or quarantined order available for reconciliation. A financial conflict MUST NOT silently discard evidence of food already requested or prepared.

#### Conflict handling

- **FR-078**: The latest confirmed server menu MUST govern future additions after synchronization. A verified offline ring-time price MUST remain on the original line when the menu price has changed.
- **FR-079**: Every price difference MUST record the captured price, current price, affected quantity, cashier, device and time. An unverifiable price MUST require review.
- **FR-080**: A deactivated item or modifier MUST prevent automatic acceptance of the affected change. The system MUST preserve the original bill, kitchen history and payment evidence for review.
- **FR-081**: When another device has claimed a table, the system MUST preserve the confirmed assignment and present the competing offline bill separately. It MUST NOT merge the bills or replace the confirmed assignment automatically.
- **FR-082**: A conflicting change to an existing order MUST show the latest confirmed bill alongside the outstanding local change. An authorized user MUST be able to resolve the difference without overwriting unrelated confirmed work.
- **FR-083**: If the same settlement was already confirmed, the system MUST recover it. If a different settlement already exists, the system MUST prevent another sale and identify any additional money received for manager reconciliation.
- **FR-084**: The system MUST refuse automatic changes to completed or cancelled orders. It MUST retain the affected offline actions and explain the conflict.
- **FR-085**: A manager MUST be able to accept a valid outstanding action, correct its permitted association or record a rejection with a reason. Resolution MUST preserve the original evidence and follow existing financial permissions. From 5.6b a manager MUST be able to keep an unpaid closed-opening chain, approve transfer to the current open shift or cancel with audit. Preserve kitchen evidence. This decision MUST have no financial effect.
- **FR-086**: A rejected action involving received money MUST remain unresolved until the money has an explicit, auditable disposition. Rejecting an order alone MUST NOT clear its payment evidence.
- **FR-087**: The POS MUST explain that disconnected devices do not share live stock or table changes. A stock conflict discovered on sync MUST be visible for reconciliation without silently deleting a sale.

#### Tenant isolation, quarantine and device data

- **FR-088**: Every queued action and locally retained business record MUST belong to one tenant, company, business, branch, device and user. Financial actions MUST also identify their original register and shift.
- **FR-089**: The server MUST validate the original scope, current authorization and every referenced business record before accepting an action, returning a saved result or releasing data for review.
- **FR-090**: No queue, receipt, restaurant order, payment, kitchen work or audit entry MAY be read or written through another tenant or branch. Company-level access MUST respect the original branch of each action.
- **FR-091**: Switching company, branch or cashier MUST isolate the earlier queue. The new session MUST NOT submit, relabel, display or discard another scope's outstanding work.
- **FR-092**: Confirmed device revocation, loss of required access or expiry of permitted selling authority MUST stop ordinary trading and quarantine unresolved work.
- **FR-093**: A device that discovers revocation on reconnect MUST submit outstanding work for protected review in its original scope before any wipe. This recovery MUST NOT restore the revoked user's selling permissions or expose company records to that user.
- **FR-094**: Expired access MUST require online reauthorization before ordinary sync resumes. Work that cannot be reauthorized for its original user and scope MUST remain quarantined for manager review.
- **FR-095**: Only an authorized manager responsible for the original branch and permitted financial actions MAY resolve quarantined work. The original cashier and reviewing manager MUST remain separately identifiable.
- **FR-096**: Quarantine upload and review MUST use the original order and action identities. Repeated recovery MUST NOT create another order, payment or kitchen submission.
- **FR-097**: A failed or interrupted quarantine upload MUST preserve the local evidence. A device wipe MUST wait for confirmed receipt of all unresolved work and an authorized review decision.
- **FR-098**: The device MUST retain only data required for offline trading and recovery. It MUST NOT retain passwords, payment card details, payment provider secrets or additional reusable sign-in secrets.
- **FR-099**: The POS MUST protect locally retained business data against access from another signed-in scope. It MUST clear unneeded synchronized data safely when the device is deauthorized or its company context is removed.
- **FR-100**: The POS MUST warn users against clearing device storage while unresolved work remains. If local selling information is missing or damaged, it MUST require online preparation before further offline sales.

#### Late-sync audit and reconciliation

- **FR-101**: Every action received late MUST have a traceable history containing its original identity, tenant, branch, device, cashier, shift where applicable, capture time, server receipt time and outcome.
- **FR-102**: The audit history MUST distinguish original acceptance, retries, recovered results, conflicts, quarantine, manager decisions and final reconciliation.
- **FR-103**: Financial audit entries MUST identify original and confirmed amounts, currency, tender, cash retained, receipt references and resulting sale or reconciliation records.
- **FR-104**: Kitchen audit entries MUST identify the original batch, local handoff disposition and confirmed recovery outcome.
- **FR-105**: Manager resolutions MUST record the reviewer, time, reason, original evidence and resulting business records. A correction MUST NOT remove earlier audit evidence.
- **FR-106**: Authorized managers MUST be able to find directly confirmed and reviewed late actions by branch, shift, cashier, device, order, either receipt number or terminal reference and distinguish unresolved amounts from posted amounts.
- **FR-107**: The audit history MUST preserve the device-reported capture time separately from the server-confirmed time. Clock discrepancies MUST NOT silently change financial attribution.

#### Language and responsive behaviour

- **FR-108**: All changed screens, receipts, warnings, recovery instructions and review actions MUST support Arabic RTL and English LTR. All new user-facing text MUST be translated.
- **FR-109**: Every changed screen MUST work at 390, 820, 1024 and 1440 px in both directions without horizontal page scrolling.
- **FR-110**: Touch targets below 1024 px MUST measure at least 44 × 44 px. The offline indicator and waiting count MUST remain visible at every required size.
- **FR-111**: Phone tables MUST retain every column and scroll within their own container when needed. They MUST use a smaller font and MUST NOT become cards.
- **FR-112**: Numbers MUST use Latin digits. Dates MUST use the Gregorian calendar. Dates and times MUST follow the tenant's display, clock and time-zone settings.

### Key Entities *(include if feature involves data)*

- **Device**: A restaurant POS installation with a stable identity across authorized branch enrollments. It has an identity, authorized business scope, current cashier, register, last successful sync and offline readiness.
- **Offline queue**: The durable collection of unresolved actions belonging to a device and its original business and user scope.
- **Queued action**: One saved restaurant or payment operation. It carries its identity, idempotency key, original content, sequence, dependencies, capture time, status and eventual outcome.
- **Client order id**: The permanent device-generated identity of a restaurant order. Together with its tenant, it identifies one order across all retries and synchronizations.
- **Offline selling authority**: The limited permission to continue an existing authorized register session while disconnected. It carries the applicable scope, permissions and expiry.
- **Offline credit allowance**: The amount of eligible on-account sales available to a customer and device before the next confirmed reconciliation.
- **Offline receipt**: The guest's record of a locally completed sale. Its original reference remains linked to the final invoice.
- **Kitchen handoff**: The recorded disposition of an offline station 5.0 batch. It identifies whether the instruction reached the kitchen and whether its outcome is uncertain.
- **Conflict**: An unresolved difference between an offline action and confirmed business records. It retains the original evidence and its eventual resolution.
- **Quarantine**: Protected outstanding work that cannot enter ordinary synchronization because authorization expired, was revoked or cannot be established.
- **Late-sync audit entry**: The history of an action received after capture, including its business effects, timing, exceptions and authorized decisions.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: In a scripted two-hour outage with 40 cash orders across two prepared devices, including dine-in, takeaway and delivery, 100% of eligible orders synchronize within five minutes of stable reconnection and required reauthorization. Zero orders, payments or kitchen batches are lost or duplicated.
- **SC-002**: Across 20 application reloads and 10 device restarts during an outage with intact storage, 100% of locally accepted actions, parked bills, receipt references and unresolved payment attempts remain recoverable.
- **SC-003**: Across 100 repeated order submissions, including retries after 24 hours, 72 hours and 30 days, each client order id produces exactly one restaurant order within its tenant. Each completed order produces at most one sale.
- **SC-004**: Across 50 interrupted payment attempts, including lost responses after server acceptance, zero duplicate charges, drawer movements, customer balance changes, ledger postings or inventory deductions occur.
- **SC-005**: Across 40 offline cash sales with change, expected shift cash agrees with independently counted cash after reconciliation. The difference is KWD 0.000 when no unrelated drawer differences exist.
- **SC-006**: Across all six supported GCC currencies, every eligible synchronized sale agrees with its validated order and receipt to the currency's minor unit. Every deliberately inconsistent submitted total is rejected.
- **SC-007**: Across 30 offline kitchen batches, including additional batches, settlement submissions and uncertain handoffs, every batch has one traceable disposition. Zero previously handed-off batches generate a second original preparation instruction.
- **SC-008**: Across 20 connection interruptions during synchronization, all eligible work resumes automatically after stable connectivity returns. Zero confirmed actions are repeated and zero dependent actions bypass an unresolved prerequisite.
- **SC-009**: In 20 conflict cases covering changed prices, deactivated items, competing table assignments, changed orders and prior settlements, 100% follow the specified conflict rules. Zero confirmed bills are silently overwritten.
- **SC-010**: In every tested offline credit scenario, accepted exposure stays within both the customer and device caps. No on-account sale increases expected drawer cash.
- **SC-011**: Across 20 unverified electronic payment attempts, zero payments are presented as successful before confirmation and zero automatic repeat charges occur.
- **SC-012**: In every offline age test, including restart and backward clock changes, zero new sales are accepted at or beyond the approved limit. All earlier saved actions remain recoverable.
- **SC-013**: Across 10 revoked-device and 10 expired-authority scenarios, zero unauthorized sales are posted. All outstanding financial actions remain protected until authorized reconciliation. No unresolved money is silently erased.
- **SC-014**: Tests with two tenants, two branches per tenant and different user permissions demonstrate zero unauthorized reads, uploads, replays, receipt access, kitchen deliveries or review decisions, including after a company switch.
- **SC-015**: Every synchronized offline receipt can be traced to its final invoice. Across 100 original receipts and 30 reprints, zero receipt references identify different sales.
- **SC-016**: Every tested late action has a complete audit history. Every late cash sale against a closed shift has an explicit disposition. Zero submitted closures are changed.
- **SC-017**: During a scripted outage, the POS displays loss of service within 10 seconds of an unsuccessful service check. The unresolved count matches the preserved outstanding actions after every local acceptance, confirmation and recovery.
- **SC-018**: All changed screens pass the eight combinations of Arabic and English at 390, 820, 1024 and 1440 px. The offline indicator remains visible throughout checkout. No page scrolls horizontally and every touch target below 1024 px meets the 44 × 44 px minimum.

## Assumptions

- The restaurant uses a hosted service. POS devices and kitchen screens run on the restaurant's network. A working local network alone does not provide access to the hosted service.
- The pilot uses prepared iPads and PCs with storage available for the expected outage. The restaurant keeps each device under staff control.
- Q5 allows the same cashier to continue after online session expiry under a valid signed grant on an enrolled device. Issue it only at fresh online sign-in. Apply the five-minute default idle lock and same-user unlock.
- No new cashier signs in offline. No local cashier PIN is introduced.
- Q3 fixes the maximum at 24 hours after the last complete authorized selling sync. Earlier grant expiry still applies. Warn during the final hour.
- Q2 permits cash and capped on-account sales for known customers. Standalone card and KNET stay pending until report verification. Flag unmatched attempts. Never cancel them automatically. Apply M2 limits.
- Offline credit is available only when a positive allowance has been authorized for the customer and device. Missing allowances mean zero available offline credit. Allowances are assigned before the outage to prevent disconnected devices from spending the same customer allowance.
- The initial offline tender scope covers one eligible payment method per bill. Mixed offline tenders, customer advances, gift-card redemption and loyalty redemption require connectivity.
- Existing authorized menu prices, taxes, discounts and modifiers remain available offline. New discretionary price overrides and changes requiring an online approval are refused.
- Only bills already available on the device can be resumed offline. Other devices cannot discover those changes until synchronization.
- Parking uses the station 5.0 restaurant running-bills flow. It does not create a second generic held sale.
- Q1 requires cashier ticket display and browser printing on supported PCs. Record actual handoff. Recover each batch once. Handoff does not establish preparation or service.
- M3 requires `manageSales` in the original branch for reconciliation, flags, quarantine and late reviews. M1 preserves submitted figures and reports approved late sales separately. Existing financial permissions still apply.
- The first confirmed table assignment remains authoritative. A competing bill requires explicit resolution. No automatic transfer, merge or cancellation occurs.
- A verified captured price remains on its existing order line. The confirmed server price governs future additions. Unverifiable prices and deactivated items require review.
- Q4 requires a device-prefixed offline receipt number linked permanently to the final invoice. Authorized staff can search either number.
- Synchronization runs while the device permits background activity and resumes when the POS is active again. A closed or suspended browser is not assumed to remain capable of continuous synchronization.
- The recovery guarantee covers locally accepted work while device storage remains intact. Physical device destruction, external storage deletion and permanent loss of an unconnected device cannot be recovered without another surviving copy.
- The scripted sample sizes and timing targets are acceptance thresholds for these stations. Passing them contributes to G3. The full restaurant pilot rehearsal remains a separate gate.

### Dependencies / Out of scope

- The shared accounting helper `postIfEnabled` (`src/lib/accounting/post-if-enabled.ts`) must have landed before 5.7a, which posts late-sale reconciliation entries through it.

**Dependencies**

- **Station 5.0 — Order-to-kitchen integrity.** Its specification is merged. Its implementation must be completed before these stations are implemented. Offline work uses its restaurant orders, running bills, kitchen batches, settlement rules, ring-time prices, stale-change checks and recovery behaviour.
- **Station 1.10 — Idempotent checkout.** Existing checkout attempt recovery and authorized server replay provide the starting point. These stations extend duplicate protection to durable offline actions and permanent client order identity.
- **Stage 1 platform prerequisites.** Tenant and branch isolation, device and session authorization, and the required durable delivery capabilities must be available before dependent implementation. The wider platform outbox work remains subject to its roadmap schedule.
- **Payments prerequisites.** Exact money calculations, tender validation, payment verification, settlement recovery, posting parity, open-shift enforcement, shift reconciliation and the approved treatment of late cash must be available before dependent implementation.
- **Station 5.3 — Kitchen ticket printing and receipt output.** Use browser printing and shared copy rules. Preserve outage handoff without duplicate originals.
- Existing restaurant menu, register, customer, inventory and kitchen services must supply scoped selling information and confirmed recovery results.
- Persistence and isolation tests must use isolated data with two tenants. Real concurrency races require the constitution's approved isolated test environment. Money regressions must reproduce the incorrect result before their fixes.
- The existing heavy-tier validation, independent review, migration and production safety rules apply. Every open product decision must be settled before planning.

**Out of scope**

- **Station 5.1** — Bill splitting by item, guest, seat or equal share.
- **Station 5.2** — Service charges and changes to tip or discount policy.
- **Station 5.3** — Printer setup and transport are outside these stations. Native apps and print agents remain separate future work.
- **Station 5.4** — Kitchen stations, routing, courses and scheduled preparation.
- Offline inventory management, accounting, reporting, settings and other back-office screens.
- Dedicated offline workflows for non-restaurant business types.
- Live stock sharing, live table coordination or live running-bill handover between disconnected devices.
- A general-purpose local replica of the hosted service.
- New payment providers, offline card authorization or storage of payment credentials.
- Offline refunds, post-payment voids and changes to existing financial approval permissions.
- Automatic recovery of information destroyed before any surviving copy was synchronized.
- General-purpose queue features, configuration options or abstractions without a current restaurant POS caller.
- Historical production data cleanup and the complete full-day restaurant pilot rehearsal.
