# Feature Specification: Salon 4.11 — Waitlist, deposit and no-show

**Feature Branch** `feat/salon-4-11`

**Created** 2026-12-17

**Status** Owner answers recorded on 2026-12-17 for all nine [policy questions](clarify-questions.md). The owner confirmed the sale-return rule of a deposit on 2026-12-18 — see [Session 2026-12-18](#session-2026-12-18).

**Tier** HEAVY (money) · **Migration slot** `0181`

**Input** Extend [4.10 staff bookings](../015-salon-appointments-booking/spec.md) with the [4.11 roadmap](../../docs/pospay/specs/salon.md) and all 18 [journey checks](../../docs/pospay/user-journeys/salon/stations/4.11-waitlist-deposit-noshow.md). A deposit is a real customer payment. The examples below use test amounts only.

## Clarifications

### Session 2026-12-17

- **Q1 (C) — Amount.** Reception agrees a deposit for each booking, from 0.000 KWD up to the quoted total of the booked services.
- **Q2 — Collection (owner correction, 2026-12-17).** One station. Reception chooses cash, terminal KNET/card, a tenant gateway link or manual Wamd for Kuwait/KWD tenants. Cash and terminal collections need an open shift. Wamd and gateway settlements have no drawer. The branch at link creation owns the gateway collection. A current-version cash or Wamd receipt may replace an unpaid link atomically, with later provider captures routed to review. Funded deposits refuse collection with 409 DEPOSIT_ALREADY_COLLECTED.
- **Q3 (A) — Accounting.** Hold the deposit in Customer Advances as a liability until applied to a sale or returned. Conversion to customer credit preserves the liability.
- **Q4 (C) — Cancellation.** Every permitted cancellation refunds the full outstanding deposit without a late fee. Reception chooses cash, Wamd to the customer's mobile or bank transfer to the customer's IBAN regardless of collection method. All three routes are manual and require a payout reference.
- **Q5 — No-show.** After the booked start passes without arrival, the dashboard prompts staff to refund the deposit or convert it to customer credit for a later visit. A refund uses the same free choice of payout method as Q4. A recorded absence moves held funds to decision_due. The deposit stays a liability pending that choice. No automatic forfeiture. **Under Q4 and Q5 the deposit NEVER becomes income except by being applied to a sale.**
- **Q6 (A, refined) — Checkout.** Apply the deposit automatically to the appointment's POS sale, with commission on the full eligible service. For every excess require an explicit refund or credit choice. A link-paid excess can be paid manually by cash, eligible Wamd or bank transfer. Keep the immediate cash or credit choice for counter and Wamd deposits. No default.
- **Q7 (B) — Authority.** Reception collects and handles routine deposit payouts and cashier excess credit choices without extra manager approval, including different-method payouts. No-show refund or credit disposition requires a manager-authorised decision after absence is recorded. Checkout still requires cashier rights. A manager must approve exceptions and waivers, including changing a collected amount or waiving an agreed required deposit. Setting zero initially under Q1 is no waiver.
- **Q8 (B) — Branches.** An authorised booking transfer can carry the deposit. Track the collected-by and earned-by branches separately. Only the collecting branch issues refunds.
- **Q9 (A, refined) — Waitlist.** Suggest matches on screen. Reception can call or manually initiate SMS, email or WhatsApp click-to-chat. No automatic offer or booking. Normal booking checks apply.

### Session 2026-12-18

- **Q10 (owner decision) — Return of a sale that a deposit funded.** A returned sale never pays the drawer for the deposit share. The share goes back to the deposit, never to the customer as cash, and the customer is owed it again. The share returns to the liability through `unapply` events: the share of a receipt that was posted reverses its Customer Advances account, and the share of a receipt that was never posted returns to the account it was collected in. The deposit moves to `refund_due` with one refund request of purpose `return`. Staff choose a refund by an allowed method or customer credit. Never automatic. The part of the return that no deposit funded refunds by the normal station 3.4 path.
- **Q10a (owner decision) — Excess method eligibility.** The eligible methods of an excess follow the receipts that fund the excess, not the deposit as a whole. The deposit pays a bill with its oldest receipts first, so only a receipt of a payment link among the leftovers offers bank transfer and eligible Wamd.

## Out of Scope

- **DEPOSIT-GATEWAY-REFUND (later, owner card)** — 4.11 does not initiate refunds through providers. Retain existing refund-status mapping for read-only review. Link collection remains in scope.
- Automated waitlist offers, automatic promotion and WhatsApp API integration are outside 4.11.
- Wamd and bank transfers are manual. No bank or Wamd API, automated verification, or new general POS sale tender is included.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Collect a booking deposit (Priority: P1)

An authorised receptionist quotes the booking terms and gives the customer a receipt. The cashier can explain the shift total.

**Why this priority** — A lost response must never cost a customer a second payment.

**Independent Test** — Start a shift with 20.000 KWD cash. Record a 2.000 KWD deposit on a future haircut, interrupt the response, retry and reconcile the shift.

**Acceptance Scenarios**

1. **Given** services quoted at 8.000 KWD and 4.000 KWD, **When** reception sets the deposit, **Then** allow confirmation at 0.000 KWD without a payment or waiver, accept amounts through 12.000 KWD inclusive and reject 12.001 KWD without charging.
2. **Given** the open shift above, **When** reception collects 2.000 KWD cash at booking, **Then** show the amount, method and receipt on the booking. Expected cash is 22.000 KWD and the daily summary shows one deposit. Customer Advances increases by 2.000 KWD and income by 0.000 KWD.
3. **Given** the same opening balance in a separate case, **When** reception collects 2.000 KWD by terminal KNET/card, **Then** terminal receipts and Customer Advances each rise by 2.000 KWD and expected cash stays 20.000 KWD.
4. **Given** no open shift, **When** cash or terminal KNET/card collection is attempted, **Then** explain that a shift must be opened and record no payment. **Given** a lost success response, **When** the same operation is retried, **Then** show the original receipt with no second charge, posting or activity entry.
5. **Given** a KW/KWD tenant with a registered salon Wamd mobile and enabled bank mapping, **When** a customer sends 2.000 KWD to that number, **Then** showing the number alone records 0.000 KWD. Once reception checks receipt and records the transfer reference, record 2.000 KWD in Customer Advances and Wamd receipts, with 0.000 KWD drawer impact and no shift required.
6. **Given** the same transfer, **When** another desk reuses its reference on another booking, **Then** refuse a second receipt. Reject an empty reference or an unconfirmed transfer. Preserve the original recipient snapshot after settings change.
7. **Given** a non-KW country or non-KWD currency, **When** staff open settings, collection or refund actions, **Then** hide Wamd and reject direct requests. For KW/KWD without a registered salon number, allow configuration but prevent Wamd collection.

---

### User Story 2 - Settle the visit at the till (Priority: P1)

The cashier opens Sell from a visit, checks the prepayment and collects only the remainder.

**Why this priority** — The customer needs credit for money already paid and the stylist needs a verifiable commission.

**Independent Test** — Start with an arrived booking, a confirmed 2.000 KWD receipt and an 8.000 KWD final bill. Open and abandon one draft, then settle from another.

**Acceptance Scenarios**

1. **Given** a current arrived or completed visit, **When** an authorised cashier opens Sell, **Then** the draft shows 8.000 KWD total, 2.000 KWD already paid and 6.000 KWD due. Opening, refreshing and abandoning it change no balances, status or commission.
2. **Given** two tills with that draft and a 10% commission with no tax or discounts, **When** both submit, **Then** one checkout automatically applies 2.000 KWD, invoices 8.000 KWD, collects 6.000 KWD and awards 0.800 KWD commission once. The other till must refresh before collecting anything.
3. **Given** a 2.000 KWD cash deposit at this branch and a final bill reduced to 1.500 KWD, **When** the cashier checks out, **Then** show 0.000 KWD due and require a fresh choice for the 0.500 KWD excess. Dismissing the prompt leaves the sale unsettled and the deposit intact.
4. **Given** that excess in two independent checkouts, **When** the cashier chooses cash, **Then** apply 1.500 KWD and return 0.500 KWD now from the open drawer. **When** the cashier chooses credit, **Then** apply 1.500 KWD and record 0.500 KWD in customer credit with no drawer movement. Both cases recognise 1.500 KWD in service income assuming no tax.
5. **Given** the same 0.500 KWD excess after a branch transfer, **When** cash is requested at the destination, **Then** explain that only the collecting branch can pay it, preserve the 0.500 KWD claim and never select credit for the cashier.

---

### User Story 3 - Cancel and return money (Priority: P1)

Reception records why a customer cancelled and can show what is refundable, what has been returned and by which method.

**Why this priority** — A cancellation can take place on a different day from collection. Both shifts must still balance.

**Independent Test** — Cancel separate bookings a day ahead, just before start and at start. Repeat a successful refund and attempt an excessive one.

**Acceptance Scenarios**

1. **Given** a 2.000 KWD card deposit in Kuwait, **When** reception cancels with a reason and confirms a 2.000 KWD Wamd transfer to the customer's mobile, **Then** record the mobile reference and transfer reference, clear the liability once and leave terminal receipts and cash unchanged. No manager approval is required.
2. **Given** a scheduled 16:00 visit with 2.000 KWD paid in cash, **When** reception cancels at 15:59 and chooses cash, **Then** return 2.000 KWD with a fee of 0.000 KWD. If the drawer cannot pay, release the slot and show 2.000 KWD due until paid. At or after 16:00 refuse cancellation under 4.10 Q10a.
3. **Given** 2.000 KWD collected, **When** staff request 2.001 KWD, a second payout or a competing payout while the first is uncertain, **Then** refuse without moving money. Show the actual outstanding amount.
4. **Given** a 2.000 KWD Wamd deposit, **When** reception cancels and chooses cash, **Then** require an open funded drawer at the collecting branch and decrease it by 2.000 KWD once. Keep the Wamd receipt intact. No manager approval is required.

---

### User Story 4 - Record a missed visit (Priority: P1)

Reception records an actual absence. The next receptionist can see the customer's missed-visit count and explain the deposit outcome.

**Why this priority** — A mistaken no-show can release a busy chair and take a customer's money.

**Independent Test** — Use separate scheduled and confirmed visits with and without deposits. Check the clock boundary, race arrival against absence and reload the customer profile.

**Acceptance Scenarios**

1. **Given** a 10:00 booking, **When** staff try to mark it missed before or exactly at 10:00, **Then** refuse. At 10:00:01, if still scheduled or confirmed with 2.000 KWD held, show the dashboard notification with refund and credit choices. Waiting changes neither status nor count and leaves 2.000 KWD in Customer Advances.
2. **Given** an eligible unserved visit after start, **When** staff confirm absence, **Then** close the visit, release remaining reserved time and increment the visible profile count once. If the financial decision is pending, keep the prompt and liability. With 0.000 KWD paid, record only the absence.
3. **Given** two missed visits with 2.000 KWD cash deposits, **When** reception chooses a bank refund on one and credit on the other, **Then** record a 2.000 KWD bank transfer with the customer's IBAN reference and transfer reference without a shift or manager approval. Add 2.000 KWD credit on the other. Each produces 0.000 KWD income and cannot be settled again. Using that credit on a later 8.000 KWD sale leaves 6.000 KWD due.
4. **Given** arrival already won, **When** staff act on a stale notification, **Then** reject the no-show and money action without changing the count. Arrived, completed and cancelled visits produce no absence prompt. If absence won, refuse arrival and Sell.

---

### User Story 5 - Fill a freed appointment (Priority: P2)

Reception keeps customers in joining order and offers freed time to the first person whose service fits.

**Why this priority** — This recovers unused time independently of whether a deposit was taken.

**Independent Test** — Queue a 60-minute colour service, then two haircuts needing 30 minutes plus 10 minutes of cleanup. Free a 40-minute slot on their requested day.

**Acceptance Scenarios**

1. **Given** a named customer or contact details, **When** reception adds the requested service and preferred date, **Then** show the entry in joining order. A repeat for the same customer, service and date leaves one active request even across concurrent submissions.
2. **Given** Mona is first in line for a haircut with an eligible stylist, **When** the 40-minute slot frees, **Then** show “The slot is free and suits Mona” and leave the earlier colour request in place. Send nothing, reserve no time and take no money.
3. **Given** that suggestion for an 8.000 KWD haircut, **When** reception initiates contact, **Then** allow a phone call, a staff-triggered SMS or email through the tenant's configured provider, or a `wa.me` link opening WhatsApp on the device for manual sending. Opening the link proves no delivery. The request stays active with 0.000 KWD collected.
4. **Given** Mona accepts and her customer record is verified, **When** the normal booking checks pass and the booking succeeds, **Then** remove just her request from the active list and show the linked booking. If another desk took the time or the roster changed, keep the request and its place. Never create two bookings from one request.

---

### User Story 6 - Control exceptions and reconcile the day (Priority: P1)

The branch manager can trace each payout to its receipt, operator and actual drawer or bank account, and see who authorised each exception.

**Why this priority** — A valid booking permission must never give someone unrestricted access to the drawer.

**Independent Test** — Compare a scheduler with view-only financial access, an authorised receptionist and a manager. Use separate shifts and a second branch outside the scheduler's scope.

**Acceptance Scenarios**

1. **Given** the scheduler can see the booking, **When** they try to collect, refund or waive without the corresponding right, **Then** show the existing balance and refuse the change. Revoking the right also prevents replay of a prior receipt.
2. **Given** a collected 2.000 KWD deposit, **When** reception requests a change to 1.500 KWD, **Then** require a manager's approval and reason before any adjustment. Record the actor, approver, booking and actual financial effect without rewriting the receipt. Initial zero terms need no waiver.
3. **Given** yesterday's closed shift received 2.000 KWD cash, **When** an authorised operator refunds it today from an eligible open drawer, **Then** yesterday's totals stay fixed, today's expected cash falls by 2.000 KWD and neither operator gains visibility into an unauthorised branch.
4. **Given** Salmiya collected 2.000 KWD for a future visit, **When** staff with access to both branches transfer it to Hawally, **Then** Hawally can invoice 8.000 KWD and collect 6.000 KWD. Show Salmiya as collected-by for the deposit and Hawally as earned-by for the sale. A failed or unauthorised move preserves both the visit and its deposit.
5. **Given** the same transfer in a separate case, **When** reception cancels before start, **Then** Hawally cannot pay the refund. Salmiya returns 2.000 KWD once on its current open shift.
6. **Given** an agreed but unpaid requirement of 2.000 KWD, **When** reception attempts to waive it, **Then** require a scoped manager decision and reason. Close any pending link, retain the previous terms and record 0.000 KWD of movement. A late capture cannot fund the waived deposit.

---

### User Story 7 - Take a deposit by payment link before a sale (Priority: P1)

Reception sends a customer a link for the agreed deposit. The booking and branch reports show what the gateway actually collected and what remains refundable.

**Why this priority** — A remote payment creates the same customer liability as a counter receipt. It must never change a cashier's drawer or require a sale in advance.

**Independent Test** — Use two tenants, distinct connections, a future 8.000 KWD booking and a 2.000 KWD deposit with no open shift. Exercise each provider with controlled signed events and independent provider status responses.

**Acceptance Scenarios**

1. **Given** Salmiya creates a link, **When** reception sends it by tenant SMS or email or opens a WhatsApp draft via the device's `wa.me` button, **Then** reuse the same active link. No sale, receipt, credit or cash shift is created. Neither sending nor a browser return proves payment.
2. **Given** a valid live link and a verified 2.000 KWD payment, **When** the signed webhook arrives and is replayed with the same provider transaction ID, even concurrently or with a new event ID, **Then** record one receipt, one 2.000 KWD liability and one posting when enabled. Report 2.000 KWD in Salmiya gateway receipts and 0.000 KWD drawer impact, even after a move to Hawally.
3. **Given** a link for 2.000 KWD, **When** the confirmed amount is 2.001 KWD or currency differs, **Then** hold the discrepancy for review with 0.000 KWD credited. An invalid signature creates no financial or booking change.
4. **Given** a webhook signed for tenant A's connection referencing tenant B's deposit, **When** processed, **Then** neither tenant receives a credit, booking change or information about the other tenant.
5. **Given** an expired link or an unpaid link cancelled by staff or booking cancellation, **When** a late paid webhook arrives, **Then** never reopen it or credit the deposit. Flag confirmed external funds for reconciliation once. A later failure cannot reverse an already accepted receipt.
6. **Given** a verified 2.000 KWD link payment, **When** reception cancels before start, **Then** release the slot and reserve 2.000 KWD once. On confirmation of a manual cash refund with a payout reference, reduce the collecting branch's open drawer by 2.000 KWD. Replay the webhook and cancellation. The online receipt stays intact and no second payment or payout occurs.
7. **Given** a separate link-paid cancellation, **When** reception selects bank transfer or eligible Wamd, **Then** keep 2.000 KWD owed until a manual transfer with the customer destination and transfer reference is confirmed. Require no manager or shift. A refund-status signal from the provider can flag review but cannot confirm this payout or change the liability.
8. **Given** 2.000 KWD paid by link and a 1.500 KWD final bill, **When** checkout applies 1.500 KWD, **Then** require a choice of cash, eligible Wamd, bank transfer or customer credit for 0.500 KWD. Repeat for each choice. Only a confirmed cash payout affects the drawer. Dismissing the prompt leaves the draft unsettled. No provider refund is offered or sent.

### Edge Cases

- Preserve a moved booking's customer, ordered services, cleanup and payment history. Show the new start and collecting branch before accepting the move. A failed move changes nothing.
- Recheck the actual clock, status, price, authority and funds after waiting on another action. A race with shift close must either reach that close exactly once or leave it unchanged.
- If the bill equals the deposit, collect 0.000 KWD without an excess prompt. After settlement, a return or void must trace the original methods. The share of a returned sale that a deposit funded goes back to the deposit and is never paid from the drawer; the rest follows the original methods.
- Preserve the collecting branch for every payout. If immediate payout is unavailable, show why and keep the amount owed. Never silently convert it to credit. A verified provider refund or dispute signal requires review before further disposition, with no automatic deposit adjustment.
- A closed shift, short cash drawer, unavailable required account or uncertain card outcome must show the unresolved action and safe recovery. Never silently change method, lose the customer's claim or retry an uncertain external charge.
- A contact-only request needs a verified customer before booking. Recheck duplicates when linking. A missing eligible employee, retired service, expired slot or incomplete agenda is never proof of availability.
- Show loading, empty, stale, offline, refused and uncertain states in both languages. Preserve input on conflict and discard stale results after scope changes. No offline money submission.

### Deposit refunds and sale returns

Station 3.4 D3/D4 still governs the money of a sale that no deposit funded. [`computeRefundableTenders`](../../src/lib/sales/tenders.ts#L444) and [`computeReturnRefundPlan`](../../src/lib/sales/tenders.ts#L754) determine the remaining money per original method. [`validateRefundSplit`](../../src/lib/sales/tenders.ts#L954) checks both [cashier-selected shares](../../src/app/api/sales/route.ts#L3924) and the [server's proportional split](../../src/app/api/sales/route.ts#L3954) against each remaining method cap and the exact refundable total.

**Owner correction, 2026-12-17** — Cancellation and no-show payouts discharge an unapplied Customer Advances liability. They do not reverse a sale. Reception can therefore choose an eligible payout method even when that method collected 0.000 KWD. This supersedes the original-method wording of journey check 14 for deposits. Keep checks 14–17 for full entitlement, amount, authority and traceability. Apply the remaining-liability cap, reservation, proof and audit controls below.

**Owner decision, 2026-12-18 — a returned sale never pays the drawer for the deposit share.** When a sale that a deposit funded is returned, the deposit share of the return leaves the sale and goes back to the liability of the customer. It is never paid out of the drawer, never refunded on the original tender and never credited without a choice.

- The share is the part of the return that the deposit funded, taken in the order the sale took the money from the receipts of the deposit, and never more than what the deposit applied on that sale.
- The share goes back through one `unapply` event per funding receipt, each naming the `apply` event it reverses. The share of a receipt that was posted reverses its Customer Advances account. The share of a receipt that was never posted returns to the account it was collected in. The mirror rule of the application applies.
- The deposit moves to `refund_due` with one refund request of purpose `return`, and the reservation equals the amount of that open request.
- Staff choose the disposition: a refund by an allowed method under FR-025, or customer credit. There is no automatic credit and no automatic payout. The money stays owed until staff decide.
- The part of the return that no deposit funded refunds by the normal 3.4 path, with the same caps, split validation and tender provenance.
- The appointment that the sale consumed stays consumed. A returned deposit never becomes spendable again: it is owed to the customer.

## Requirements *(mandatory)*

### Functional Requirements

Numbers in parentheses refer to the 18 acceptance conditions in the original journey.

- **FR-001** (1, 3) Reception MUST be able to queue a visible customer or contact with service, branch and preferred branch date. Preserve stable joining order and prevent duplicate active requests for the same identity, service and date without revealing hidden records.
- **FR-002** (2) When a slot frees, the system MUST suggest the earliest compatible request on screen. Reception may initiate an offer and proceed to booking after acceptance. Revalidate future time, active customer, service, named staff, full duration plus cleanup, one published working shift, leave and overlap before booking. Successful promotion and removal MUST succeed together.
- **FR-003** (4) Reception MUST be able to set any agreed nonnegative deposit per booking up to the quoted total of all booked service lines. Show terms before payment. Retain the quote and agreed amount through catalogue changes. Zero permits confirmation without a receipt, open payment shift or waiver.
- **FR-004** (4–6) At booking, reception MUST choose one enabled method per positive deposit from cash, terminal KNET/card, manual Wamd where eligible and tenant payment link. Require the operator's valid open POS shift for cash and terminal collection. Journey checks 5 and 6 apply to counter payments. FR-024 governs gateway settlement and FR-026 governs Wamd. Show amount, method, reference and payment state separately from visit status.
- **FR-005** (5, 11, 14) Record deposits as Customer Advances liabilities. Only application to a sale may recognise income. Refunds clear the corresponding liability and conversion to credit keeps it outstanding. Payment, refund, shift and daily records MUST reconcile by method. Only actual cash received or returned changes expected cash. Post each movement at most once, exactly once with automatic posting enabled. Required posting failure MUST prevent local financial success.
- **FR-006** (14, 15) Every permitted cancellation MUST release the slot and refund the full remaining deposit by a method reception selects under FR-025. No late fee or separate notice window applies. Require a reason and a scheduled or confirmed visit strictly before its current booked start using authoritative time. Preserve the cancellation time and full amount due until payout succeeds.
- **FR-007** (10–13) Only an authorised action on an unserved scheduled or confirmed visit strictly after start may record `no_show`. It MUST close and release the visit, retain one history event and count once on the scoped customer profile. Keep financial resolution separate from the absence count. Never forfeit the deposit or charge a no-show fee.
- **FR-008** (8, 9) Sell MUST show the available deposit as already paid. Successful checkout of that appointment's POS sale MUST automatically apply it up to the bill total for the matching customer and collect only the balance. Keep invoice pricing, tax, discounts and performer attribution visible. Compute commission once on the full eligible service after applicable discounts and before tax, without deducting the deposit.
- **FR-009** (16, 17) Authorised reception staff MUST be able to collect and handle routine refunds and credit decisions without manager approval regardless of original tender. Keep cashier authority for checkout. Exceptions, including waiving a required amount or changing terms after collection, require a manager and reason. Booking rights alone give no financial authority. Other scoped viewers have read-only access. Approval never bypasses balance, drawer or branch checks.
- **FR-010** (5, 6, 14, 16) All refunds MUST belong to the collecting branch. Cash requires its current eligible open shift and sufficient funds. Wamd and bank refunds have no cash shift or drawer effect. Preserve branch, operator, reference and applicable register and shift evidence for each movement. Never rewrite a closed shift.
- **FR-011** (4, 5, 15) The server MUST calculate exact amounts and reject mismatches, nonpositive receipts and excessive precision. Keep scale 3, round half-up per line to the tenant currency's minor unit and display KWD to three decimals. The lifetime refund cap is the amount collected minus the amounts applied to sales and converted to credit. Subtract prior refunds and active reservations before reserving a new payout. Never impose a per-payout-method collection cap on Q4/Q5. Record the source tender and actual payout method separately. Cash payouts MUST fit the available drawer. Overpayments belong to Customer Advances.
- **FR-012** (7, 8, 10, 15, 17) Every action MUST have one durable outcome. A retry of identical intent returns the authorised original result. Reject changed intent under the same key. Competing actions with different keys cannot spend the same funds or duplicate a promotion, count, sale or refund. Record each financial movement in the activity log with actor, time, booking, amount, method where applicable, branch, reference and outcome. Preserve the reason and approver for exceptions.
- **FR-013** (7, 17) Apply 1.10 idempotency and 1.11 outbox rules to deposit operations and provider-managed messages. Save the audit and required delivery requests with the successful operation. Rollback or replay creates no extra delivery. Send only after commit, track each recipient and channel, and surface unknown delivery for review. Delivery retries cannot repeat money movements.
- **FR-014** (16) Recheck tenant, membership, company, activity, branch, customer visibility and current rights on reads, writes and replay. Filter history by each recorded branch and counts by visible visits. Never reveal hidden customers, conflicts, HR details or receipts. Prove isolation with two tenants and revocation between attempts.
- **FR-015** (18) All journeys MUST work in Arabic RTL and English LTR at 390, 820, 1024 and 1440 px. Use translated feedback and accessible names, keyboard access, Gregorian dates, Latin digits and tenant clock settings. Keep all columns within locally scrolling tables, no horizontal page overflow and minimum 44 × 44 px targets.
- **FR-016** (8, 9, 15–17) For every excess, checkout MUST show the exact amount and require a fresh, explicit choice before settlement. For a link payment offer cash, Wamd where eligible, bank transfer or customer credit. For counter and Wamd deposits retain immediate cash or credit. A refund reserves only the excess at the collecting branch until confirmed under FR-025. The eligible methods follow the receipts that fund the excess: the deposit pays the bill with its oldest receipts first, so bank transfer and eligible Wamd are offered only when a receipt of a payment link is among the leftovers. No default, remembered choice or automatic fallback.
- **FR-017** (10–13, 16, 17) Once the booked start has passed without arrival, the existing dashboard MUST notify scoped staff of a scheduled or confirmed visit with a held deposit. Prompt for a manager-authorised full refund reservation or full conversion to credit for a later visit. Reception chooses an eligible payout method for a reserved refund. Apply FR-009, FR-010 and FR-025 to the payout. Recheck absence before acting. The notification alone cannot mark absence, move money or prevent late arrival. Keep the liability and pending action visible until resolved, including after staff record `no_show`. Dismiss stale prompts when the visit ceases to qualify.
- **FR-018** (5, 8, 14–17) An authorised pre-start branch transfer MUST allow the outstanding deposit to follow the booking atomically. Require both branch scopes and the normal move checks. Preserve the collected-by branch on the receipt, record the earned-by branch on sale and reconcile both without re-collection or duplicated income. Refunds remain with the collecting branch.
- **FR-019** (1, 2, 16) Reception MUST be able to phone the suggested contact or manually initiate a message via existing tenant SMS or email providers or a WhatsApp `wa.me` click-to-chat link opened on the device. Never send an automatic offer, call a WhatsApp API or infer delivery from opening a link. Contact alone cannot reserve a slot, promote a request or collect a deposit.
- **FR-020** (8, 10, 11, 15, 17) No-show and excess credit MUST reuse the existing `customer_credit_transactions` and Customer Advances. Link each credit to its source, make it available once for a later visit and prevent duplicate application or refund of the converted deposit. The plan determines the exact mechanism.

- **FR-021** (4–7, 16) The system MUST add a booking deposit target to tenant gateway transactions, exclusive of sale and platform targets. Reuse `payment_connections` and the Tap, MyFatoorah and UPayments connectors. Bind each attempt to the booking deposit, tenant, connection, mode, provider, collecting branch, agreed amount, currency and expiry. Permit one active link per deposit and prevent parallel collection. Never create a placeholder sale.
- **FR-022** (4, 7, 16, 17) Reception MUST be able to send an active link through existing tenant SMS and email providers or open WhatsApp click-to-chat via `wa.me` on the reception device. No WhatsApp API. Recheck scope and link validity for every send. Suppress duplicate delivery on replay and distinguish device handoff from confirmed delivery.
- **FR-023** (5, 7, 15, 17) Only a signature-verified webhook corroborated by a server-side paid status for the same tenant, connection, provider transaction, target, exact amount and currency may credit Customer Advances. Enforce durable idempotency by provider transaction ID within the issuing connection and mode, plus one collection per deposit. Commit receipt, liability, required ledger posting and audit atomically. Reject foreign targets and invalid signatures. Expired, cancelled or superseded links cannot credit. Keep late or mismatched external captures visible for review without mutating balances. Duplicate or out-of-order events cannot regress a settled result.
- **FR-024** (5, 6, 14, 17) The booking branch at link creation MUST remain the collecting branch after transfer. Gateway receipts require no register and enter no cash shift. Separate gross provider receipts, pending and review items by reference and branch day from manual payouts by actual method. Show outstanding refunds and net deposit movements without reducing gross gateway receipts. Attribute service income only to the sale branch.
  - Owner Q2: reception may collect an unpaid linked deposit by cash or confirmed Wamd using the current deposit version. Cancel the pending link and record the counter receipt in one transaction. A later verified capture of that link goes to payment review without a second advance credit. If payment has already been collected, refuse the counter collection with `409 DEPOSIT_ALREADY_COLLECTED`. Existing uncertain-provider and transfer-proof checks still apply.
- **FR-025** (8, 10, 14–17) Every deposit refund MUST be a staff-confirmed manual payout with a reference. For cancellation, no-show and link-paid excess choose only cash, eligible Wamd or bank transfer regardless of original tender. FR-016 governs other checkout excess. Require one reservation and one confirmed payout per obligation. Block competing action while selected or uncertain. Confirm a proven payout once or return a proven nonpayment to the same reserved obligation. Unknown outcomes remain owed. Reject provider payout requests. Existing gateway refund-status mapping is read-only for deposit settlement.
- **FR-026** (4–7, 16, 17) Wamd settings, collection and payout MUST be visible and accepted only when tenant country is `KW` and currency is `KWD`. Store the salon's registered Wamd mobile separately from its general phone. Show that number for collection. Reception must confirm actual receipt and record amount, mobile snapshot and transfer reference before recognising funds. No Wamd API. Bank transfer is a refund option here.
- **FR-027** (10, 14–17) Before a manual transfer reserve the unpaid amount once. Record the amount, customer's verified mobile reference for Wamd or IBAN reference for bank transfer, and a nonblank transfer reference on confirmation. Reject missing or reused evidence. Post against the selected method's tenant bank account. Show pending or uncertain payouts as outstanding. No automatic bank transfer.
- **FR-028** (7, 10, 14–17) Audit tenant, collecting and current booking branches, appointment, customer, deposit, source receipt and original method, purpose, actual payout method, amount, currency, before/after liability, initiator and confirmer, timestamps, operation ID, status, bank account or cash register and shift, masked destination, payout reference (cash receipt or transfer reference), original gateway reference where applicable, reason and any applicable exception approval. Restrict full destination evidence to authorised staff. Replays must not duplicate movements.
- **FR-029** (8, 14–17) A returned sale that a deposit funded MUST give the deposit share back to the deposit and never to the drawer. The share is the part of the return the deposit funded, taken in the order the receipts of the deposit funded the sale, and never more than the applied amount. The writer MUST append one `unapply` event per funding receipt, reverse the applied total of the deposit, and give the share back to the receipt that funded the sale. The share of a posted receipt reverses its Customer Advances account; the share of an unposted receipt returns to its collection account. The deposit MUST move to `refund_due` with one refund request of purpose `return` for the whole share, and the reservation MUST equal the amount of the open request. Staff MUST choose a refund by an allowed method under FR-025 or customer credit. Never credit automatically and never pay out without a choice. The share that no deposit funded MUST refund by the station 3.4 path with its caps and split validation. The consumed appointment MUST NOT become spendable again.

**Connector baseline (2026-12-17)** — No current connector initiates refunds. MyFatoorah reads refund status via `fetchRefundStatus` and handles refund events. Tap and UPayments implement `resolveRefundReference` for refund signals but their `fetchRefundStatus` methods throw. Current webhook handling flags refunds for review. Preserve those reads and review flags without posting a deposit payout. See [provider evidence](research.md).

### Key Entities

- **Waitlist request** — Customer or contact, branch, service, requested day, joining order and promotion outcome.
- **Service appointment** — Existing versioned visit and history, including the new absence action. The profile count comes from visible missed visits.
- **Deposit receipt and disposition** — Booking, customer, service quote, agreed terms, amount, method, collection evidence, branch history and linked applications, unapplications, refunds or credits. Every unit of currency has one current destination.
- **Gateway attempt** — A tenant connection and deposit target, provider identifiers, collecting branch, link validity and verified disposition. A payment request alone carries no balance.
- **Sale and shift records** — Final invoice, original receipt and subsequent movements linked for reconciliation. An application transfers value already collected; a return gives the deposit share back to the deposit and keeps the drawer free of it.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001** (1–3) In every queue fixture the first eligible request is suggested, zero duplicates survive, and exactly one entry leaves per successful promotion. Failed attempts remove none.
- **SC-002** (4–7, 14–15) For cash and terminal KNET/card separately, receipts less refunds match shift and daily totals to 0.001 KWD. Zero counter collections without an open shift and zero duplicate movements after retry or concurrent submission. Every permitted cancellation returns the full deposit or shows the outstanding refund until paid.
- **SC-003** (8–11, 14–15) For every deposit, collected equals still held as a deposit plus applied, refunded and converted to credit, with no double counting. Cancellation and no-show income is always 0.000 KWD. An 8.000 KWD service with 2.000 KWD paid requires 6.000 KWD more and retains the full service commission basis. Every excess has an explicit cashier choice before settlement.
- **SC-004** (10–13) Zero premature or repeated no-shows. Every eligible missed visit with a deposit prompts staff and preserves the liability pending resolution. Each accepted absence releases one visit and adds exactly one visible count, including visits without deposits.
- **SC-005** (16–17) Zero unauthorised reads, actions or replays in the role and scope matrix. Every successful movement can be traced to its operator and supporting receipt.
- **SC-006** (18) All 18 checks must pass across all eight language and width combinations. Staff can complete each journey and identify any outstanding balance without a manual calculation.

- **SC-007** (4–7, 14–17) Across all three connectors, each valid payment credits exactly once. Invalid, mismatched, foreign, expired or cancelled attempts credit 0.000 KWD. Gateway-only movements change expected cash by 0.000 KWD and reconcile to the collecting branch's daily provider totals to 0.001 KWD.
- **SC-008** (4–7, 10, 14–17) Every funded source supports each eligible manual cancellation and no-show payout method without a method-change approval. Link excess offers the same three manual methods plus credit. Missing proof, duplicate transfers, foreign scope and excessive or competing payouts produce zero additional movements. Manual transfers change expected cash by 0.000 KWD.
- **SC-009** (8, 14–17) For every return of a deposit-funded sale, the drawer pays only the share that no deposit funded. The deposit share returns to the deposit as `unapply` events, the deposit waits in `refund_due` with one open request of purpose `return`, and no customer credit exists until staff choose it. Each funding receipt keeps its own account: a posted receipt reverses its advance account and an unposted receipt returns to its collection account.

## Assumptions

- [4.10 access](../015-salon-appointments-booking/contracts/access.md) and its confirmed Q5 apply across all eligible service activities. `manageServiceAppointments` defaults to owner and manager and is delegable. Legacy vehicle appointments, restaurant queues and catalogue permissions remain separate. No new dashboard, self-booking, general reminders, payroll changes or new gift products.
- [4.10 calendar](../015-salon-appointments-booking/contracts/calendar.md) and [booking model](../015-salon-appointments-booking/data-model.md) remain binding. One performer covers the ordered, repeatable service lines. Tenant time input and branch-day display apply. Preserve tenant-wide staff EXCLUDE over `[starts_at, blocked_until)` across branches. Only cancelled and no-show visits release early. Completion keeps cleanup protected.
- Preserve sorted staff advisory locks before users, then the appointment, branches and activities, with fresh checks after waits. Respect the money path's shift-first order when combining operations. Keep version checks, immutable history, forced tenant isolation and both company deletion paths. The company's `autoPostSales` setting governs automatic ledger posting. A disabled setting never suppresses a receipt, audit entry or drawer movement.
- 4.10 Q7 keeps booking operational during payroll close. Q9 keeps the [POS draft](../015-salon-appointments-booking/contracts/pos.md) read-only, with separate `createSales`, matching branch, empty eligible till, current version and eligible performer. Q10a permits moves and reasoned cancellation only before start for scheduled or confirmed visits. No late exception for transfers. Q10b stops rollout on overlaps without automatic repair.
- Follow the [constitution](../../.specify/memory/constitution.md), [pipeline](../../docs/pospay/PIPELINE.md) and [1.10/1.11 dependencies](../../docs/pospay/specs/platform-foundation.md). Verify durable delivery support before relying on it. This money station requires full review and debate. The journey is an acceptance target, with no execution claimed.
- **Migration note** — Slot `0181` is assigned to 4.11. This specification includes no migration.
