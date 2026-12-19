# Implementation Plan: Salon 4.11 — Waitlist, deposits and no-shows

**Branch** `feat/salon-4-11` · **Date** 2026-12-17 · **Tier** HEAVY (money) · **Migration** `0181` · [Specification](spec.md)

## Summary

Deliver 4.11 as one station with waitlist, missed visits, counter deposits, tenant payment links and manual Wamd collection in Kuwait (KW/KWD). Add the salon's registered Wamd mobile to tenant settings in 0181. Every confirmed deposit is a Customer Advances liability until applied, refunded or converted to customer credit. No cancellation or absence earns income.

**PM-approved scope, 2026-12-17** — All deposit refunds are manual, referenced and limited to the remaining liability at the collecting branch. Reception chooses cash, Wamd or bank transfer for cancellation and no-show. Link excess offers the same methods or credit. Ordinary payouts require no additional manager approval. Managers approve the no-show refund-or-credit decision, waivers and exceptions such as changing a collected amount. Provider refund status stays read-only. **DEPOSIT-GATEWAY-REFUND (later, owner card)** is excluded.

**Owner decision, 2026-12-18 — the return of a deposit-funded sale.** A returned sale never pays the drawer for the deposit share. The share goes back to the deposit through `unapply` events — Customer Advances for a posted receipt, the collection account for an unposted receipt — and the deposit waits in `refund_due` with a refund request of purpose `return`. Staff choose a refund by an allowed method or customer credit; never automatic. The share that no deposit funded refunds by the normal 3.4 path, with its caps and split validation.

## Technical context

| Area | Plan |
| --- | --- |
| Runtime | Existing Next.js 16.4 App Router and custom Node server, React 19.2, TypeScript 5, Zod 4, Drizzle ORM 0.45, PostgreSQL 18 and `pg` |
| Money | GCC currencies, KWD examples at scale three, exact bigint minor units using `src/lib/money`, per-line half-up rounding, no floating-point calculations |
| Storage | [0181 model](data-model.md), existing tenant RLS, payment connections, gateway transactions, customer credit, accounting, shift and activity records |
| Integration | Existing tenant Tap, MyFatoorah and UPayments adapters, SMS and email providers, device-only WhatsApp, 1.10 receipts and 1.11 delivery semantics |
| Scope and performance | Multi-tenant web POS and reception on phone, tablet and desktop. Index branch/day, customer, due work and active attempts. Page lists, bound worker batches, avoid provider calls in DB transactions and avoid global locks |
| Verification | Jest 30, Testing Library, PGlite for persistence, disposable local PostgreSQL for concurrent writers only, browser journeys in both directions |

## Constitution check

Design review against [constitution 1.1.1](../../.specify/memory/constitution.md). Pre-design and post-design results below assess the proposed design. Implementation gates remain unrun.

| Principle | Before research | After design and required proof |
| --- | --- | --- |
| I. Isolation | Tenant and branch scope required | Pass by design. Composite keys, tenant wrappers, explicit predicates, forced RLS on new tables, scoped replay, two-tenant PGlite tests |
| II. Money | Real advance, capped refunds | Pass by design. Keep the 3.4 cap per original sale tender for the money no deposit funded. A returned deposit share reverses its own advance account and never touches the drawer. For Q4/Q5 the refundable obligation is the unspent deposit. Enforce the aggregate cap, unique payout evidence, balanced GL, atomic reservations and independent shift reconciliation |
| III. Tests | Persistence and races require different evidence | Pass by design. [Validation matrix](quickstart.md), real interleaves and four gates before review |
| IV. Migrations | Assigned 0181 after 0179 | Pass by design. Check contiguous journal, transaction-safe checks, existing-row compatibility, grants only for new tables |
| V. UI | Arabic first with English parity | Pass by design. ui-sdk on touched surfaces, eight viewport/language combinations and accessible controls |
| VI. Production | No production or credential work | Pass by design. Synthetic fixtures and local tests, no live charge, message or deployment |
| VII. Workflow | One owner-defined money station | Pass by design. Spec, plan, then tasks, analysis and implementation. Independent first review, heavy debate and GitHub Codex review per [pipeline](../../docs/pospay/PIPELINE.md) |

The owner correction governs unapplied deposit liabilities. [Deposit refunds and sale returns](spec.md#deposit-refunds-and-sale-returns) governs the money of a deposit on a returned sale. Cash and terminal collection require an open POS shift. Wamd collection and gateway settlement are off-shift.

## Project structure and work sequence

Planning outputs are [research](research.md), [data model](data-model.md), [operations contract](contracts/operations.md), [gateway contract](contracts/gateway.md) and [quickstart](quickstart.md). Proposed changes stay in the existing application. Execution order and test gates are in [tasks.md](tasks.md).

1. Extend `src/lib/db/schema.ts`, `drizzle/`, tenant fixture setup and both company cleanup paths. Implement typed station writers under `src/lib/appointments/` beside `booking/`. Keep calculations, authorisation and persistence separate.
2. Reuse `booking/{access,transaction,create,change,calendar,read,http,write-scopes,cleanup}.ts`. Add explicit deposit capabilities to existing role resolution. Extend `src/app/api/service-appointments/` with the [route matrix](contracts/operations.md). Use the existing booking transaction for promotion, move, cancellation and attendance.
3. Build counter, manual Wamd and gateway receipt paths against the same deposit writer. Extend `src/lib/payments/gateways/{types,webhook,tap,myfatoorah,upayments}.ts`, add a deposit-specific settlement writer beside `tenant-sale-payment.ts` and reuse tenant connection resolution. Keep external calls outside locks.
4. Integrate `src/lib/pos/{booking-import,open-shift,shift-drawer-cash}.ts`, `src/app/api/sales/route.ts`, `src/lib/sales/tenders.ts`, shift close, daily summary, commission, accounting and return handling. Then wire staff surfaces, durable notifications and tests. These are implementation steps within one station.

### Manual transfers and settings

- Declare every 0181 change in `src/lib/db/schema.ts` per the [schema inventory](data-model.md#existing-tables-changed-by-0181). Extend `/api/tenant` for `tenants.salon_wamd_mobile`. Allow edits only by the owner or system_manager with `manageSettings`. Apply the KW and KWD predicate server-side and in settings, mode selection, collection and refund UI. A missing salon number blocks inbound Wamd. Outbound Wamd uses the customer's verified mobile.
- Follow `src/lib/accounting/{modes-of-payment,knet-method}.ts` for normalisation, tenant-scoped mode lookup, bank validation and concurrent insert/re-read. Align `src/lib/setup/create-seed-data.ts` and `src/app/api/accounting/setup/route.ts`. Resolve `wamd` and `bank_transfer` via enabled bank modes. Prevent mapping to a cash account, group, disabled or foreign account. Fail closed on an unresolved mapping. Keep Wamd out of generic sale tender lists.
- For inbound Wamd, display the salon mobile and agreed amount. Reception checks the actual incoming transfer, then confirms its reference once. Recheck mobile snapshot and branch against the displayed instructions. Route stale or ambiguous evidence to review. Never automatically post on displaying a number. No Wamd or bank API.
- For a manual refund, first claim the outstanding instruction and record the customer destination under lock. Commit before staff make the external transfer. Confirm with proof in a new transaction. Reconcile lost responses against that same instruction. Never instruct another transfer while the first might have executed. Audit the fields in FR-028 and mask private destination data.

## Deposit state machine

| From | Trigger and guard | Result |
| --- | --- | --- |
| No terms | Reception agrees zero or positive amount within saved quote | `zero` without a receipt or `awaiting` |
| `awaiting` or `link_pending` | Scoped manager waives a required unpaid amount with a reason | Close the pending attempt under lock, retain prior terms and set `zero` without a receipt or GL. A winning capture requires the funded adjustment path |
| `awaiting` | One confirmed cash or terminal payment on a valid shift | `held` with original branch, method, shift and accounts |
| `awaiting` | Staff confirm receipt to the registered Wamd mobile with unique proof | `held` at the booking branch, no shift. An unpaid current-version link can be closed atomically by cash or confirmed Wamd; funded deposits refuse counter collection with 409 DEPOSIT_ALREADY_COLLECTED |
| `awaiting` | Reserve one link, freeze branch and connection | `link_pending`, no funds |
| `link_pending` | Verified paid notification before expiry | `held` once, shift absent |
| `link_pending` | Close, replace, expire or definitively fail without payment | Invalidate attempt. Return to `awaiting` on an eligible booking. Use `unpaid_closed` for uncollected positive terms on closed appointments. The same rule closes unpaid `awaiting` terms. External funds needing review block replacement |
| `held` | Authorised move | Preserve funds and collecting branch. Record from/to branches and booking version |
| `held` | Start passes without arrival | Dashboard suggestion only. Staff confirmation records `no_show` and `decision_due` if money is held. Arrival winning first removes the prompt |
| `held` or `decision_due` | Permitted cancellation or no-show refund choice | `refund_due` for full residual. Release visit independently. Await reception's payout selection. No provider payout |
| `decision_due` | Explicit credit choice | `settled` with customer credit liability |
| `held` | Matching sale commits | Apply lesser of available deposit and bill. Require explicit excess disposition. End `settled` or `refund_due` for an outstanding manual refund. The checkout choice never grants drawer access at a different branch |
| `refund_due` | Verified payment back to customer | Reduce reservation exactly once. Settle if empty, otherwise return to held for an approved partial adjustment |
| `settled` | The sale the deposit funded is returned | Append one `unapply` event per funding receipt, open one request of purpose `return` for the share and move to `refund_due`. The share is owed to the customer and never paid from the drawer. Staff choose a payout method or customer credit |

Do not let an approval, pending work item, failed submission or draft consume funds. A source under review stays frozen until reconciled. A sale return or void reverses the original collection only for the money that no deposit funded, and it traces that reversal through sale tender allocations with the same cumulative limits. The share a deposit funded goes back to the deposit through `unapply` events, never to the drawer, and it never revives the booking balance. No-show without funds still records one absence. Derive dashboard entries using authoritative time strictly after the current start, excluding arrived, completed and cancelled visits. Keep unresolved no-shows visible separately from the attendance action.

## Ledger and reconciliation

Use `readCustomerAdvancesAccount` from `accounting/customer-advance.ts`, `postIfEnabled`, `postSaleToGL` and the source-account pattern in `layaways/receipt-accounts.ts`. Store original account allocations and event references. Use the configured cash account and existing noncash bank or clearing mapping for the actual method. Fail enabled posting on missing required accounts. With `autoPostSales` off preserve the full operational subledger, receipts, audit and shift effects without automatic GL. Never invent a historic posting when settings change. Require reconciled opening account evidence for an unposted advance before a later enabled application.

| Event | Debit | Credit | Operational effect |
| --- | --- | --- | --- |
| Cash collection | Cash | Customer Advances | Increase collecting drawer once |
| Terminal KNET/card | Terminal bank or clearing | Customer Advances | Increase terminal receipts on the open shift, zero expected cash change |
| Confirmed Wamd receipt | Bank mapped by `wamd` | Customer Advances | Manual evidence, original collecting branch, no drawer |
| Verified link capture | Gateway bank or clearing | Customer Advances | Gateway settlement activity only at original branch |
| Link creation, notification, expiry, failed payment or unpaid waiver | None | None | No receipt or income |
| Branch transfer | None | None | Carry liability reference. Keep original collector and attribute earning only at sale |
| Service invoice | Receivable | Full service revenue and applicable tax | Existing discounts, cost and commission rules remain |
| Deposit applied | Original Customer Advances | Receivable | Apply once within the same sale posting |
| Deposit share of a returned sale | Revenue of the returned sale, through the debit of the return voucher | Original Customer Advances of a posted receipt, or the collection account of an unposted receipt | Credit the account the money was booked on and never a drawer. Reverse the application only. The money goes back to the customer |
| Remaining tender | Actual tender asset | Receivable | Only newly collected money enters the current shift or settlement |
| Cash refund including excess or approved reduction | Original Customer Advances | Cash | Require payout reference and available funds in the collecting branch's open drawer |
| Wamd or bank refund including link excess | Original Customer Advances | Bank mapped by actual `wamd` or `bank_transfer` key | Customer destination and transfer reference, no drawer. Keep the liability until confirmed |
| Provider refund or dispute signal | None | None | Read-only status mapping and review only. No payout confirmation |
| Excess or no-show credit | No net GL change | Same liability retained | Add once to customer balance and credit history, remove from free deposit balance. If accounts differ, debit original advance and credit the active customer advance account for the same amount |
| Store credit of a returned deposit | No net GL change | Same liability retained | Only an explicit staff choice converts a returned share into customer credit. Never automatic, and no payout reference |
| Later credit redemption | Customer Advances | Receivable | Existing sale credit use consumes spendable balance once |

For an 8.000 KWD service and 2.000 KWD held, invoice 8.000 KWD, apply 2.000 KWD and take 6.000 KWD. At 10% with no tax or discounts commission is 0.800 KWD. Pass the applied amount with any existing store-credit allocation through the GL credit side exactly once. Pass only new tender value as `amountPaid` to the GL writer. Only real store credit enters the existing balance-decrement path. Do not subtract the advance from invoice price, use it as change, or write a second payment row for it. With 1.500 KWD due and 2.000 KWD held, apply 1.500 KWD and explicitly allocate 0.500 KWD to refund or credit. Reject a missing choice and re-prompt if totals change.

Extend shift summaries and close validation to aggregate cash and terminal receipts and actual cash payouts by their actual opening entry. Exclude the advance from any paid-total tender fallback when a sale has no new payments. Include it in paid/due and return allocation projections. Report gross gateway receipts separately from actual manual payouts, net deposit activity and pending/review as defined in [operations](contracts/operations.md). No branch transfer rewrites an earlier shift. Reconcile Wamd receipts and outgoing Wamd and bank transfers separately by bank account, branch, day and reference. A cash refund of a link receipt reduces drawer cash only. A Wamd refund of a cash receipt leaves the original drawer unchanged. A returned sale moves only the share that no deposit funded through the drawer; the deposit share stays with the deposit until staff choose a payout method or customer credit, and its reservation is the amount of the open `return` request.

## Concurrency and locking

- Use the global order in docs/pospay/LOCK_ORDER.md: shift row, branch-bills advisory, booking/staff advisory, waitlist queue lock when needed, service-deposit advisory, orders, work_orders, sales, users, customers, gift_cards, document counter, items/warehouse_stock. Skip resources an operation does not need. The deposit key applies even before a deposit row exists. Checkout and application writers acquire the sale key before users and customers.
- Resolve keys from scoped hints, then validate again under locks. On POS paths retain the 1.10 reservation and existing shift-first business row order. For every counter operation lock the eligible opening entry FOR UPDATE before the appointment money key, checking the register, assignment, operator, branch and current open state even for KNET/card. The existing cash-only guard alone skips noncash tenders. No writer holding that key may subsequently acquire a shift. If cash is chosen without an eligible drawer keep the reservation due. A later cash payout starts a fresh shift-first transaction. Manual transfer payouts never acquire a shift lock. No network wait while holding any lock.
- Follow docs/pospay/LOCK_ORDER.md: shift row when required, branch-bills advisory when required, sorted booking/staff advisory keys, waitlist queue lock when needed, service-deposit advisory key, orders, work_orders, sales, users, customers, gift_cards, document counter, items/warehouse_stock. lockBookingRows takes staff keys, then the deposit callback, then user rows. Retain version, employment, calendar, leave and service checks. Re-read with `bookingClock` after waits. Webhook workers use the booking/staff key then the deposit key and current appointment row without impersonating staff. Lock the deposit, exact gateway attempt and refund instruction in that order where needed, then downstream customer and accounting rows in the existing sale order. A callback never needs a till and acquires the staff key before the deposit key.
- Serialize competing payout routes on the same deposit. Under lock recompute available = collected − applied − credited − refunded − reserved. Reserve the residual once. Selecting a route claims the instruction and preserves the reservation. Only confirmed payout converts reserved to refunded. Reject excess, stale branch, reused transfer proof and conflicting intents. Lock and revalidate tenant eligibility and the mapped bank account before recording manual transfers. A changed mapping after selection requires reconciliation against the original bank account. A late provider refund for an already discharged obligation requires review and reconciliation, never a second debit. A payout with an uncertain outcome stays reserved. Reconcile it against external proof using the original claim. A verified nonpayment can return the same reservation to the queue without a second reservation.
- Preserve separate 1.10 operation scopes and existing booking receipt order. Never call one route inside another or reacquire a receipt already owned by the outer command. For a deposit-bearing sale, authorise replay before returning an existing receipt even if the idempotency reservation is found before the shift lock. For promotion revalidate and claim the waiting entry in the normal booking transaction after staff and availability locks. A stale promotion rolls back the whole booking. Keep 4.10's EXCLUDE as final protection.
- Checkout revalidates appointment identity, version, customer, performer, booked lines, source amounts, branch, active links and final price. Lock the customer before adjusting credit. Reserve refunds against unspent source value. Enforce unique facts independently of request keys. Commit sale, disposition, posting, activity, receipt and work intents atomically. Publish scoped updates after commit. Conflicts require a fresh preview, never a blind charge retry.

## Gateway and notifications

The [gateway contract](contracts/gateway.md) covers link creation, notification delivery, tenant signature verification, provider inquiry and durable payment ID deduplication. Only verified payment webhooks can credit link deposits. Dispatch work for link creation, SMS and email only. Preserve sale and platform processing. Recover a failed required posting by replaying the same verified evidence. Provider refund and dispute signals retain their existing review mapping and never complete a manual payout.

## UI touch points

- `src/app/c/[slug]/service-appointments/` and `src/components/appointments/` — Quote and deposit controls, receipt and link state, manual send, branch attribution, refund queue, exception approval, waitlist and first compatible suggestion.
- Tenant settings and accounting modes — Salon Wamd mobile, bank mapping and validation. Reception sees the salon number for incoming transfers and the customer destination for refunds. Display eligible methods independent of original tender, with reference fields and a clear confirmation step.
- Existing dashboard and customer pages — Actionable no-show notification and scoped count. Show liability, unresolved payout and credit separately.
- POS, invoice and sale detail — Keep the 4.10 preview read-only. Show applied, due and excess. Link excess requires manual cash, eligible Wamd, bank transfer or credit. Other excess retains cash or credit. Show payout branch, evidence and pending state. No preselection. A returned sale shows the deposit share as money owed to the customer in a pending `return` request, never as a drawer refund.
- Shift close and daily reporting — Distinguish drawer, terminal, Wamd, bank transfer and gateway amounts. Public payment return shows minimal processing or completion status only.
- Follow local ui-sdk rules for touched controls, preserving props and exports. Use labelled dialogs, buttons, radio choices, keyboard navigation and focus restoration. Translate errors and pending states, preserve Latin digits, Gregorian dates and tenant time conventions. Test RTL/LTR at 390, 820, 1024 and 1440 px, local table scrolling and 44 px targets.

## Risks and validation

The [test matrix](quickstart.md#real-postgresql-interleaves) requires controlled lock waits for callback replay, cancellation, expiry, branch move, shift close, no-show, credit and checkout. Cover deployed schema upgrades, both tenant deletion paths and existing sale-link, subscription, return and payroll regressions in PGlite.

| Risk | Control |
| --- | --- |
| External refund signal overlaps a manual payout | Preserve review evidence, block further disposition until reconciled and never apply a second liability debit |
| A return of a deposit-funded sale pays the drawer for the deposit share | Reverse the application per funding receipt, keep the share in the deposit as an open `return` request, and let staff choose the payout method or customer credit. The drawer moves only for the share that no deposit funded |
| Two desks attempt different refund methods or reuse proof | One locked liability reservation. Require method-specific evidence and unique transfer references. Hold uncertain outcomes for reconciliation |
| Late capture after local closure or callback loss | Keep review evidence and block duplicate financial actions. Reconcile with provider without crediting a closed link |
| New target affects existing gateway queries | Audit tenant readers, sale-only joins, public page, pending link scans, review and deletion guards. Preserve null-target exclusions and sale constraints |
| No shared dispatcher in this checkout | Use one durable implementation per [research](research.md), test lease recovery and redaction before enabling send |
| Out-of-order locks or stale authorisation | Exercise both winners with real connections and current rights. No external side effect before a durable intent |
| Existing shift fallback or credit logic counts money twice | Reconcile fully prepaid and partially paid invoices, returns, adjustments and cross-branch refunds to the fil |
