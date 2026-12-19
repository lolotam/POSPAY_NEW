# Salon 4.11 — Owner questions

**17 December 2026 · All nine owner answers recorded**

The [2026-12-17 clarification session](spec.md#session-2026-12-17) governs 4.11. Recommendations, alternative options and estimates below are retained as historical proposals. The recorded answers supersede them, including examples within selected options.

The [18 journey checks](../../docs/pospay/user-journeys/salon/stations/4.11-waitlist-deposit-noshow.md) require an open register shift for cash and terminal collection. Wamd and gateway receipts settle off-shift. The 2026-12-17 correction supersedes the original-method wording of check 14. Retain full entitlement and audit the actual payout.

**Addendum, 2026-12-18** — The owner confirmed the sale-return rule of a deposit: a returned sale never pays the drawer for the deposit share. The share goes back to the deposit and waits there for an explicit staff choice of a refund or customer credit. See [Session 2026-12-18](spec.md#session-2026-12-18).

**How to read the effort estimates** — They compare options within each question. Even the simplest deposit needs new work. Today both payments and refunds require a sale in `src/lib/db/schema.ts`. The refund list in `src/app/api/refunds/route.ts` only reads records. The salon needs genuine receipts and payouts before a sale exists, without issuing an invoice for work nobody has done.

## Q1. Which bookings need a deposit, and how much?

**Answered C** — Reception agrees the amount per booking, including 0.000 KWD, capped at the quoted total of booked services.

**Why it matters** — Reception needs to quote one reliable amount, especially when a visit includes several services. A high fixed deposit can discourage customers booking a low-cost service.

**Recommendation — A.** One amount per visit is easy to explain. Booking lines record duration and cleanup, while the till looks up current prices later. A percentage would need a reliable price at booking too. See `src/lib/db/schema.ts` and `src/lib/pos/booking-import.ts`.

| Option | Salon example | Work and risk |
| --- | --- | --- |
| A · Fixed amount per visit, required to confirm, capped at the quoted price | A haircut costs 8.000 KWD and a blow-dry costs 4.000 KWD. One visit requires 2.000 KWD in total. A 1.500 KWD trim requires only 1.500 KWD. | Medium. One setting and a price cap. Keep the quote so later price changes do not alter the receipt. |
| B · Percentage of each booked service, required to confirm | At 25%, the 8.000 KWD haircut requires 2.000 KWD and the 4.000 KWD blow-dry requires 1.000 KWD. Together the deposit is 3.000 KWD. | Larger. Save agreed prices and round each line to the nearest fil. Quotes may differ from checkout prices. |
| C · Optional amount agreed at reception | For an 8.000 KWD haircut, reception can confirm with 0.000 KWD or agree on 1.500 KWD. | Smaller. Less protection against missed visits and more variation between desks. |

For A or B the proposed distinction is that an unpaid visit can remain scheduled, but confirmation requires payment or an approved waiver. There is no automatic cancellation in these examples.

## Q2. How and when can reception collect the deposit?

**Answered (owner correction, 2026-12-17)** — 4.11 includes cash and terminal KNET/card on an open shift, tenant gateway links and manual Wamd receipts without a drawer. The link creation branch owns link collection. Only KW/KWD tenants can configure a salon Wamd mobile and use Wamd. Reception confirms receipt and records the transfer reference.

**Why it matters** — A phone booking may be made before the customer arrives. Multiple payments make it harder to prove what to refund.

**Recommendation — A.** It covers a walk-in and a phone reservation with one receipt. The existing cash check skips non-cash payments, so 4.11 still needs to check the shift for cards. The current online payment link sends receipts without a sale for review. See `src/lib/pos/open-shift.ts` and `src/lib/payments/gateways/tenant-sale-payment.ts`.

| Option | Salon example | Work and risk |
| --- | --- | --- |
| A · One cash or card payment at booking or later before confirmation | Sara phones to schedule an 8.000 KWD haircut. She visits the desk that afternoon, pays 2.000 KWD by card on an open shift and confirms. | Medium. One receipt to trace. Staff need a clear list of unpaid visits. |
| B · One cash or card payment only while making the booking | Sara pays 2.000 KWD cash as reception books the 8.000 KWD haircut. A required deposit cannot be left for another day without a waiver. | Smaller collection window. A failed payment must leave no orphan receipt. Phone bookings become harder. |
| C · Allow a split at booking or later before confirmation | Sara pays the 2.000 KWD deposit for her haircut with 0.750 KWD cash and 1.250 KWD by card in one transaction. | Larger. Preserve both amounts for refund and handle a failed card payment after cash is offered. |

Only methods enabled on that till are eligible. None of these options introduces a new payment provider.

## Q3. When should the deposit count as income in the accounts?

**Answered A** — Customer Advances liability. Only application to a sale can recognise income.

**Why it matters** — A payment in December for a January appointment can inflate December income or be counted again in January. The general ledger (GL) is the business's accounting record.

**Recommendation — A.** Customer Advances already tracks money owed to customers. The existing layaway flow shows how to receive an advance, use it on a sale or move a forfeited amount to income. See `src/lib/accounting/customer-advance.ts`, `src/lib/accounting/auto-post.ts` and `src/lib/accounting/post-if-enabled.ts`. These are accounting examples, not an existing salon deposit feature.

| Option | Salon example | Work and risk |
| --- | --- | --- |
| A · Hold the deposit as a customer liability until earned | In December the salon receives 2.000 KWD for an 8.000 KWD January haircut. December cash rises by 2.000 KWD and income by 0.000 KWD. January service income is 8.000 KWD. If refunded instead, the liability clears without income. | Medium. Follow the original account through settlement. A fee becomes income only when earned. A credit stays owed to the customer. |
| B · Record income on receipt and adjust it later | Record 2.000 KWD income in December. On the 8.000 KWD January invoice, offset the earlier 2.000 KWD so January adds only 6.000 KWD net. A refund or credit must undo the early income. | Larger. Extra adjustments across reporting periods and greater risk of counting income twice. Confirm the treatment with the salon's accountant before choosing it. |

Both options respect the company's automatic posting setting. If a required accounting entry fails, staff must see the failure.

## Q4. How much notice earns a cancellation refund?

**Answered C (2026-12-17, PM scope applied)** — Refund every permitted cancellation in full. Reception selects manual cash, eligible Wamd or bank transfer with a reference regardless of original tender. No late fee or gateway payout.

**Why it matters** — Customers need a clear deadline. A customer who calls on time should keep that entitlement if a manager or cash drawer is unavailable.

**Recommendation — A.** A single cutoff lets reception quote a precise deadline and issue a full refund without splitting the deposit. The 24 hours are a suggested business rule. The existing booking path already checks the start time. The sale path limits refunds by method and available cash. See `src/lib/appointments/booking/change.ts`, `src/lib/sales/tenders.ts` and `src/app/api/sales/route.ts`.

| Option | Salon example | Work and risk |
| --- | --- | --- |
| A · Full refund with at least 24 hours' notice, otherwise keep the deposit as a fee | For Friday 16:00 hair colour, cancelling Thursday at 16:00 returns 2.000 KWD to the card. Cancelling Friday at 13:00 leaves a 2.000 KWD fee. | Medium. One boundary and a fee record. A late customer may dispute the charge. |
| B · Full refund with at least 2 hours' notice, otherwise keep the deposit as a fee | For the same Friday 16:00 colour, cancelling at 13:00 returns 2.000 KWD. At 14:01 the salon keeps 2.000 KWD. | Similar work. More flexibility for customers, less time to refill the chair. |
| C · Full refund for any permitted cancellation | A customer cancels a 16:00 haircut at 15:59 and receives the full 2.000 KWD cash deposit back. At 16:00 cancellation is closed. | Smaller. No late fee calculation. A last-minute empty chair earns nothing. |

**Timing choices included for review** — For these options, use the current booked start after a move, refund in full if the salon cancels, and record a refund due if payout cannot happen immediately. Release the slot on valid cancellation, show the outstanding amount until paid and preserve the original cancellation time. If moving a visit should preserve its earlier deadline, specify that with Q4.

## Q5. When is a visit a no-show, and what happens to the money?

**Answered** — After start without arrival, the dashboard prompts staff to refund or convert to customer credit. Q4 payout choices apply to a refund. The liability remains pending resolution. No automatic forfeiture or no-show income.

**Why it matters** — Marking someone absent releases the chair and affects their history. Keeping a fee and keeping money available for the next visit have different consequences.

**Recommendation — A.** A short grace period allows late arrivals. Limiting the fee to the deposit avoids creating customer debt. Current bookings can still register arrival after the start. The existing forfeiture example transfers an advance to income without taking cash again. See `src/lib/appointments/booking/read.ts`, `src/lib/accounting/auto-post.ts` and `src/lib/layaways/receipt-accounts.ts`.

| Option | Salon example | Work and risk |
| --- | --- | --- |
| A · Staff may mark absence from 15 minutes after start and retain the deposit as a fee | At 10:15 for a missed 10:00 haircut worth 8.000 KWD, the salon keeps 2.000 KWD. Nothing else is collected. At 10:14 the action is unavailable. | Medium. One fee entry and no second refund. The policy must be clear before payment. |
| B · After 15 minutes, carry the deposit forward as customer credit | At 10:15 the missed haircut adds one absence. The 2.000 KWD becomes credit, leaving 6.000 KWD to pay on a later 8.000 KWD visit. | Larger. Track spendable credit and prevent the original deposit from being reused or refunded. |
| C · After the booked service ends, return the deposit | A 10:00–10:30 haircut is missed. At 10:31 staff mark absence and refund 2.000 KWD to the original card. | Medium. Reuse the refund rules. The chair stays reserved longer and the salon bears the loss. |

Each proposal requires staff confirmation. With no deposit, each records the absence and charges 0.000 KWD. The grace period can be chosen separately from the money outcome.

## Q6. How should the till apply the deposit and calculate commission?

**Answered A with refinement** — Auto-apply at checkout with full service commission. Require cash or credit for counter and Wamd excess. Link excess offers manual cash, eligible Wamd, bank transfer or credit. No default.

**Why it matters** — A payment can be mistaken for a discount. That could lower the stylist's pay or make the register count yesterday's cash again.

**Recommendation — A.** The booking opens a draft for review. Commission currently comes from the invoiced service after applicable discounts and before tax, regardless of payment timing. The advance settlement pattern already exists. See `src/lib/appointments/booking/read.ts`, `src/lib/commissions/posting.ts` and `src/app/api/layaways/[id]/complete/route.ts`.

The examples use a 10% commission and no tax or discount. Every option shows the deposit when Sell opens and consumes it only when the sale succeeds.

| Option | Salon example | Work and risk |
| --- | --- | --- |
| A · Apply automatically at checkout, keep commission on the full eligible service | An 8.000 KWD haircut shows 2.000 KWD paid and 6.000 KWD due. The stylist earns 0.800 KWD. If the bill falls to 1.500 KWD, apply 1.500 KWD and leave 0.500 KWD in Customer Advances. | Medium. Link the receipt once and keep existing commission rules. Show any excess clearly. |
| B · Require cashier confirmation, keep full commission and refund excess | The cashier confirms 2.000 KWD against an 8.000 KWD haircut, collects 6.000 KWD and the stylist earns 0.800 KWD. On a 1.500 KWD bill, return 0.500 KWD by the original method. | Larger. Block checkout if the deposit is overlooked. Track the excess as owed until the refund succeeds. |
| C · Apply automatically and base commission only on the remaining service amount | With 2.000 KWD paid on the same 8.000 KWD haircut, collect 6.000 KWD and pay 0.600 KWD commission. Handle excess as in A. | Largest. Changes the existing commission rule. Multiple services, discounts, tiers and reversals need a new way to share the deduction. |

The confirmation step, treatment of excess and commission basis can be selected separately. Opening the draft never pays commission. A deposit fully covering the bill leaves zero to collect.

## Q7. Who may collect, refund or waive a deposit or fee?

**Answered B** — Reception handles routine deposit refunds and credit without manager approval. Managers approve exceptions including waiving a required amount and changing a collected amount.

**Why it matters** — A receptionist may need to book visits all day without having authority to give money back or excuse a late fee.

**Recommendation — A.** Keep routine collection at reception and reserve discretionary exceptions for managers. PosPay already separates booking, sale and return permissions, with custom roles and explicit denials. See `src/lib/auth/roles.ts` and `src/lib/appointments/booking/access.ts`. Booking access alone would confer no financial authority.

| Option | Salon example | Work and risk |
| --- | --- | --- |
| A · Designated reception staff collect, managers and owners refund, approve fees and waive | Reception takes 2.000 KWD for a haircut. A manager can return it or waive the 2.000 KWD late fee for a documented emergency. Reception alone cannot. | Medium. Separate financial rights and an approval trail. Staff may need to wait for a manager. |
| B · Trained reception staff also handle routine refunds and policy fees, managers and owners waive | Reception collects 2.000 KWD for a manicure and returns 2.000 KWD for an early cancellation. A manager must approve a late exception. | Medium. Faster at the desk. More people can move money, so the distinction between routine and exceptional cases matters. |
| C · Only managers and owners handle money and exceptions | Reception books an 8.000 KWD haircut. A manager with booking access collects the 2.000 KWD and must handle any refund, fee or waiver. | Smaller permission matrix. A busy branch may leave bookings unpaid or customers waiting. |

All options require current branch access. Schedulers may record the operational fact of a cancellation or absence. Any financial step outside their authority must remain visible for an authorised person. Waiving an unpaid requirement moves no cash. Waiving a fee on money already received requires a traceable refund or credit under the chosen policy.

## Q8. Which branch and shift handle a deposit, transfer or refund?

**Answered B** — The deposit can follow an authorised branch transfer. Track collected-by and earned-by branches. Only the collecting branch refunds.

**Why it matters** — A closed drawer must still balance tomorrow. Moving the visit to another branch can leave one branch holding the cash while another delivers the service.

**Recommendation — A.** Keep each payment or refund in the open shift that handles it and avoid transferring an outstanding balance between branches. The register close uses the drawer calculation and the daily report reads shift reconciliations. See `src/lib/pos/shift-drawer-cash.ts`, `src/app/api/pos-opening-entries/[id]/close/route.ts` and `src/app/api/pos-daily-summary/route.ts`. Booking receipts must be included in those totals.

| Option | Salon example | Work and risk |
| --- | --- | --- |
| A · Keep funds in the booking branch, refund before moving to another branch | Salmiya shift 1 takes 2.000 KWD cash for an 8.000 KWD haircut. Tomorrow Salmiya shift 2 refunds 2.000 KWD before transfer. Hawally collects a fresh 2.000 KWD if required. A same-branch visit simply uses the first receipt and collects 6.000 KWD. | Medium. Straightforward reconciliation. A branch change needs a refund and potentially a new payment. |
| B · Let the balance follow an authorised transfer and keep refunds at the collecting branch | Salmiya takes 2.000 KWD today. After transfer Hawally invoices 8.000 KWD tomorrow and receives only 6.000 KWD. If cancelled before service, Salmiya refunds 2.000 KWD on its current shift. | Larger. Track both branches and reconcile what each earned and collected. Require both scopes for the move and protect prior history. |
| C · Also allow the destination branch to refund | Salmiya collects 2.000 KWD cash for hair colour. After transfer, Hawally pays back 2.000 KWD from its own open shift. Salmiya's original drawer stays unchanged. | Largest. Requires cross-branch balancing, permission checks and proof the other branch has not already refunded. Card refunds must still use the original payment method. |

## Q9. Who turns a waitlist request into a booking, and how is the customer told?

**Answered A with manual messaging** — On-screen suggestions only. Reception may call, send SMS or email via tenant providers, or open WhatsApp via `wa.me` on the device. No WhatsApp API or automatic offer. Normal booking checks apply.

**Why it matters** — A freed slot can disappear while staff contact the customer. A message that promises the chair too soon risks two customers arriving for one stylist.

**Recommendation — A.** Staff can confirm interest and match a contact to a customer before using the existing booking checks. Those checks verify working hours, leave and overlap again when saving. See `src/lib/appointments/booking/create.ts` and `src/lib/appointments/booking/calendar.ts`. SMS sending exists in `src/lib/notifications/auto-trigger.ts`. Reliable delivery under [station 1.11](../../docs/pospay/specs/platform-foundation.md) needs verification before promising automatic messages.

| Option | Salon example | Work and risk |
| --- | --- | --- |
| A · Suggest the first match on screen, reception calls and books after acceptance | A 40-minute opening fits Mona's 8.000 KWD haircut including cleanup. Reception calls Mona, confirms she can come, then books. Her 2.000 KWD deposit follows the normal rule. | Smallest. No messaging integration. Staff must call promptly and recheck the slot. |
| B · Send an SMS offer automatically, reception books after a reply | Mona receives an offer for the 8.000 KWD haircut. She calls back within 10 minutes. Reception checks availability before booking or requesting 2.000 KWD. An expired offer can pass to the next customer. | Larger. Track consent, offer expiry and failed or uncertain delivery. The message must say the slot is still subject to availability. |
| C · Automatically schedule customers who opted in, then send confirmation by SMS | Mona agreed in advance to any suitable afternoon slot for her 8.000 KWD haircut. The system saves the visit and texts the time. A required 2.000 KWD deposit still awaits payment before confirmation. | Largest. Record advance consent, recheck eligibility and prevent duplicate bookings. Failed notices need staff follow-up. Contact-only requests still need a customer match. |

In every option, a suggestion or message alone keeps the request on the list. Only a successful booking removes it. Promotion never charges a customer automatically. If Q2 requires payment at the moment of booking, automatic scheduling in C cannot cover a visit with a required unpaid deposit. Reception would need to complete that booking.
