# Feature Specification — Restaurant delivery zones, fees and branch opening hours

**Station** 5.10  
**Feature branch** `spec/020-delivery-zones`  
**Created** 2026-12-19  
**Revised** 2026-12-19  
**Status** Owner clarifications Q1–Q6 and A01–A03 incorporated. PM technical decisions incorporated.  
**Delivery tier** Heavy — money, tenant isolation, authorization, offline operation and existing order compatibility.

## 1. Purpose

Allow each restaurant branch to define the named areas it serves, their delivery charges, minimum orders, free-delivery thresholds and opening hours.

Calculate eligibility and charges consistently in POS and Restaurant Orders. Stop accepting ordinary new governed deliveries 30 minutes before closing. Allow authorized staff to grant documented exceptions for individual orders.

Allow authorized staff at every restaurant branch to capture delivery drafts during connectivity loss. On reconnection, validate the applicable rules, accept eligible drafts and submit their kitchen quantities automatically in one idempotent operation.

Preserve accepted orders, financial evidence and existing permitted offline settlement.

## 2. Clarifications

### Session 2026-12-19

Owner decisions recorded through the PM on 2026-12-19.

| ID | Decision | Owner answer |
|---|---|---|
| Q1 | Coverage model | Named areas with a fee per area. |
| Q2 | Scope | Explicit opt-in per branch. Restrictions apply to delivery orders only. |
| Q3 | Pricing | Per-area fee, minimum order and free-delivery threshold. Evaluate merchandise after discount. |
| Q4 | Exceptions | A manager may grant an exception for a single order, including uncovered areas, orders after cutoff or closing, and fee changes. A dedicated permission and an audited reason are mandatory. |
| Q5 | Opening hours | Stop accepting new deliveries 30 minutes before closing. Previously accepted orders complete normally. No scheduled pre-orders. |
| Q6 | Offline | Save new deliveries as drafts on the register. Revalidate coverage, fee and hours on the server when connectivity returns. No kitchen submission before confirmation. |
| A01 | Minimum-order waiver | A manager may waive the per-area minimum order as its own exception type, with mandatory reason and audit. |
| A02 | Offline draft scope | Offline delivery drafts apply to ALL branches, including branches that never opted in to zones/hours. For those branches, confirmation revalidates only applicable rules. |
| A03 | Kitchen submission on reconnect | A draft confirmed on reconnect is sent to the kitchen AUTOMATICALLY. Confirmation and submission are atomic and idempotent. The same draft key never sends twice, and the cashier sees that it was sent. |

### Technical decisions — PM, 2026-12-19

| Decision | Disposition |
|---|---|
| Database migration | `0185` was assigned on 2026-12-19 and is provisional on this branch. The PM confirms the final number in merge order. |
| Offline confirmation identity | Generate the idempotency key when the draft is created. Reuse it on every confirmation attempt. A successful replay returns the same order. |
| Policy synchronization | Acceptance takes `FOR SHARE` on the branch delivery policy. Configuration takes `FOR UPDATE`. If the policy is absent, use the parent branch row with the corresponding lock mode. |
| Global lock order | Add slot **2b** to `docs/pospay/LOCK_ORDER.md`, after branch-bills advisory lock 2 and before salon deposit lock 3 and order lock 4. Include the rationale and a deadlock regression test. |

### Application of the decisions

- `overrideDeliveryRules` is the dedicated exception permission.
- Owners retain established owner semantics. Managers receive the permission by default. Other eligible roles require an explicit grant.
- `MINIMUM_NOT_MET` is an independently authorized exception.
- The cutoff applies to each effective continuous opening interval.
- Branch activation controls coverage, automatic tariffs, thresholds and delivery-hours enforcement.
- Register-local draft capture and atomic reconnect submission apply to every restaurant branch.
- The server's current policy determines the rules for a new commitment.
- A reconnect success proves both acceptance and kitchen submission.
- Commercial review remains necessary when a provisional quotation changes or the previous charge was unknown.

## 3. Scope

### Included

- Branch-specific coverage configuration and explicit activation.
- Named areas with Arabic and English labels.
- Per-area fees, optional minimums and optional free-delivery thresholds.
- Weekly hours, multiple periods, overnight service and dated exceptions.
- A fixed 30-minute preparation cutoff.
- Immediate delivery orders.
- Online, audited, single-order exceptions, including minimum-order waivers.
- Encrypted register-local delivery drafts at all restaurant branches.
- Server-side reconnect validation under current branch rules.
- Atomic acceptance and automatic kitchen submission on reconnect.
- Durable draft identity and recovery after lost acknowledgements.
- POS, Restaurant Orders, Deliveries, kitchen, split, settlement, receipts, returns and relevant reporting.
- Existing role, company, business, branch, tenant, payment and offline protections.

### Excluded

- Maps, geocoding, GPS tracking, polygons and distance pricing.
- Automatic selection or transfer to another branch.
- Future delivery reservations, scheduled kitchen release and preparation slots.
- Driver employment, commissions and route optimization.
- Automatic public-holiday imports.
- Opening-hour restrictions on dine-in, takeaway or drive-through.
- Changes to tax, loyalty, accounting or general refund policy.
- Customer address management redesign.
- QR ordering, external delivery platforms and their settlement.
- Historical order repricing or inferred historical area assignments.
- Automatic payment collection triggered by delivery reconnection.

## 4. Business definitions

| Term | Definition |
|---|---|
| Governed delivery | A delivery subject to an activated branch coverage, tariff and hours policy. |
| Manual-fee delivery | A delivery accepted under the established manual-fee workflow at a branch without active enforcement. |
| Legacy delivery | A genuine server-established delivery predating the applicable policy or migration boundary, whose existing terms must be preserved. |
| Area | A named destination with stable identity within a branch. |
| Active area | An area currently available for ordinary delivery quotations. |
| Eligible merchandise | Positive, non-void merchandise including priced modifiers, after authorized merchandise discounts and before separately added taxes, tips, delivery fees, loyalty redemption and tender allocation. |
| Effective opening interval | Continuous service after applying weekly hours, overnight carryover, dated replacements and adjoining periods. |
| Preparation cutoff | The instant 30 elapsed minutes before the end of an effective opening interval. |
| Draft | An unfinished delivery without accepted delivery terms. |
| Local draft | An encrypted, unconfirmed delivery saved on a prepared register at any restaurant branch. |
| Draft key | The immutable idempotency identity generated at local draft creation and reused throughout confirmation and recovery. |
| Quotation | A provisional availability and pricing decision that creates no commitment. |
| Acceptance | An authoritative server decision committing the restaurant to fulfil the delivery under recorded terms. |
| Accepted terms | Historical destination, applicable pricing, eligible merchandise, acceptance time and exception evidence. |
| Exception | An authorized deviation from an applicable rule for one specific order and decision. |
| Unknown fee | A charge without reliable monetary evidence. An unknown fee cannot establish free delivery. |
| Sent to kitchen | The server has committed the corresponding kitchen batch and submitted quantities. |
| Uncertain outcome | The register submitted confirmation and cannot yet establish whether the server committed it. |

All monetary examples use KWD with three decimals. Example local times use `Asia/Kuwait` unless otherwise stated. Examples exclude additional tax and tips unless expressly included.

## 5. User scenarios and acceptance criteria

Every criterion is mandatory. Existing identifiers remain stable. AC-101–110 extend the original acceptance inventory for the clarified decisions and concurrency requirements.

### US1 — Configure delivery coverage and hours

**Priority** P1

An owner or authorized manager prepares and activates branch-specific delivery settings.

**Independent test** Configure two branches with overlapping area names, different charges and different calendars. Activate only one branch.

| ID | Given | When | Then |
|---|---|---|---|
| AC-001 | An owner has restaurant branches A and B | The owner creates Salmiya at KWD 0.750 and Hawally at KWD 1.250 for A | Both areas belong to A only. |
| AC-002 | A manager has configuration authority for A | The manager saves Sunday–Thursday 10:00–23:00, Friday 14:00–23:00 and Saturday closed | Reopening the configuration reproduces all seven settings exactly. |
| AC-003 | B has Salmiya at KWD 1.000 | A's manager changes A's Salmiya fee to KWD 0.850 | New A quotations use KWD 0.850. B remains at KWD 1.000. |
| AC-004 | A branch has no activated policy | Its manager saves draft areas and hours | Online manual-fee ordering continues until explicit activation. Offline deliveries follow the universal draft workflow. |
| AC-005 | A policy lacks an active area or an explicit weekday setting | Its manager attempts activation | `DELIVERY_CONFIG_INCOMPLETE` is returned. The previous effective policy remains unchanged. |
| AC-006 | A manager enters a negative fee of KWD −0.001, excessive KWD precision, or a KWD 2.000 free threshold with a KWD 3.000 minimum | The manager saves | `DELIVERY_ZONE_INVALID` is returned without a partial change. |
| AC-007 | A branch already has active Salmiya coverage | A manager creates duplicate active coverage for the same area | `DELIVERY_ZONE_OVERLAP` is returned. |
| AC-008 | A manager enters overlapping periods, equal opening and closing times, or conflicting calendar entries | The manager saves | `DELIVERY_HOURS_INVALID` is returned and the previous valid calendar remains effective. |
| AC-009 | A cashier, waiter, chef or out-of-scope manager requests administrative settings | The actor reads or edits configuration | Access is refused without disclosure. In-scope unauthorized actions return `DELIVERY_SETTINGS_FORBIDDEN`. |
| AC-010 | A business is non-restaurant or a restaurant branch has opted out | Staff use ordering screens | Non-restaurant businesses receive no delivery controls. Opted-out restaurants retain manual online pricing and universal offline draft capture without governed restrictions. |

### US2 — Quote and accept a delivery

**Priority** P1

A cashier confirms the customer's destination and sees the charge and amount due before acceptance.

**Independent test** Quote and accept an equivalent eligible basket through POS and Restaurant Orders.

| ID | Given | When | Then |
|---|---|---|---|
| AC-011 | Salmiya costs KWD 0.750 and the branch accepts deliveries at 12:30 | A cashier confirms KWD 6.000 merchandise with a valid destination | Delivery is KWD 0.750 and the amount due is KWD 6.750. |
| AC-012 | The same unaccepted basket | The cashier changes the area to Hawally at KWD 1.250 | The amount due becomes KWD 7.250. The previous charge is replaced. |
| AC-013 | An accessible customer has primary address lines, city and phone, or a legacy address | The cashier selects the customer | Available details are offered for confirmation. The cashier explicitly confirms the governed area. |
| AC-014 | A customer normally receives deliveries in Salmiya | The cashier confirms Hawally for this order | The order retains Hawally and its confirmed address. The customer record remains unchanged. |
| AC-015 | An accepted Salmiya order totals KWD 6.750 | An authorized cashier resumes it on another register | The destination, accepted fee and amount remain identical. No second fee is added. |
| AC-016 | A cashier has a valid opening entry for A | The cashier quotes while B offers the same area more cheaply | A's tariff and hours apply. The same resolution applies through the actor's open shift or permitted default branch. |
| AC-017 | Branch, time, merchandise and destination are identical | A cashier obtains quotations through POS and Restaurant Orders | Eligibility, fee, totals and refusal codes match. Quotation creates no order, kitchen work or invoice. |

### US3 — Refuse unavailable deliveries and recover safely

**Priority** P1

A cashier receives a clear explanation before promising an unavailable delivery.

**Independent test** Submit missing, uncovered, ambiguous and eligible destinations through every commitment path.

| ID | Given | When | Then |
|---|---|---|---|
| AC-018 | A covers Salmiya and Hawally only | A cashier requests Jahra at 13:00 | `DELIVERY_OUT_OF_ZONE` identifies Jahra and offers destination correction or another authorized service type. |
| AC-019 | A governed request lacks a confirmed area, address or phone | A cashier attempts acceptance | `DELIVERY_AREA_REQUIRED`, `DELIVERY_ADDRESS_REQUIRED` or `DELIVERY_PHONE_REQUIRED` identifies the first missing field. |
| AC-020 | Configuration matches two active areas, or the address contains only “near Salmiya Road” | A cashier attempts acceptance | Two matches return `DELIVERY_ZONE_AMBIGUOUS`. Free text alone does not establish coverage. |
| AC-021 | A KWD 1.500 basket is being built toward a KWD 3.000 minimum | The cashier adds items or parks the draft | Incremental saving succeeds. Commitment remains blocked until eligible or independently authorized. |
| AC-022 | A delivery is ineligible | A cashier attempts checkout, completion, kitchen submission or confirmed split, or an authorized dispatcher attempts dispatch | Every path refuses the commitment. No submitted quantity, ticket, dispatch, invoice, tender, stock movement, drawer movement or ledger posting is created. |
| AC-023 | An unprotected unsent delivery draft exists | A cashier changes it to takeaway and later back to delivery | Takeaway clears active delivery terms and fee to KWD 0.000. Returning to delivery requires a fresh decision. Existing sent-order restrictions remain effective. |
| AC-024 | A cashier received a KWD 0.750 quote | The manager changes the tariff to KWD 1.000 before acceptance | `DELIVERY_QUOTE_CHANGED` displays both charges and requires explicit confirmation of the new quotation. |
| AC-025 | A cashier received a valid quote | The area is deactivated or the server cannot establish the authoritative policy | The first case returns `DELIVERY_OUT_OF_ZONE`. The second returns `DELIVERY_AVAILABILITY_UNAVAILABLE` with Retry. The basket remains recoverable. |
| AC-026 | A waiter attempts an uncovered delivery, or an order has unresolved payment evidence | The request reaches a delivery decision path | Existing authorization or payment protection takes precedence. The waiter receives no tariff information. |

### US4 — Calculate thresholds and charges exactly

**Priority** P1

The restaurant applies area-specific commercial terms after discounts.

**Independent test** Use Salmiya with KWD 0.750 delivery, KWD 3.000 minimum and KWD 10.000 free-delivery threshold.

| ID | Given | When | Then |
|---|---|---|---|
| AC-027 | A cashier has KWD 2.999 eligible merchandise | Delivery is requested | `DELIVERY_MINIMUM_NOT_MET` displays eligible KWD 2.999, required KWD 3.000 and remaining KWD 0.001. |
| AC-028 | Eligible merchandise is KWD 3.000 | The cashier accepts delivery | The fee is KWD 0.750 and KWD 3.750 is due. |
| AC-029 | Eligible merchandise is KWD 9.999 | The cashier requests a quotation | The fee is KWD 0.750 and KWD 10.749 is due. |
| AC-030 | Eligible merchandise is KWD 10.000 or KWD 10.001 | The cashier requests delivery | The fee is KWD 0.000. The respective totals are KWD 10.000 and KWD 10.001. |
| AC-031 | Merchandise is KWD 10.500 | An authorized KWD 1.000 discount is applied | Eligible merchandise is KWD 9.500, delivery is KWD 0.750 and KWD 10.250 is due. |
| AC-032 | Merchandise is KWD 8.500 with KWD 1.500 priced modifiers | The cashier removes a KWD 1.000 unsent item after initially qualifying for free delivery | Eligibility changes from KWD 10.000 to KWD 9.000 and the fee becomes KWD 0.750. |
| AC-033 | Merchandise is KWD 2.500 with KWD 1.000 tip, or KWD 9.500 with KWD 0.475 added tax and KWD 0.500 tip | The cashier requests delivery | The first basket fails the minimum. The second retains the KWD 0.750 fee. |
| AC-034 | Eligible merchandise is KWD 10.000 | A cashier redeems KWD 2.000 of permitted loyalty value | Delivery remains KWD 0.000. |
| AC-035 | An area has no minimum, no free threshold or a configured KWD 0.000 base fee | A cashier quotes eligible merchandise | Missing thresholds impose no additional rule. Configured zero is a confirmed monetary value. |
| AC-036 | An ordinary quotation requires KWD 0.750 | A cashier submits KWD 0.250, KWD 0.000 or an inconsistent total without an authorized exception | The server rejects inconsistent fees with `DELIVERY_FEE_MISMATCH` and inconsistent totals through existing financial validation. |
| AC-037 | A company uses a supported GCC currency | A cashier quotes the same basket 100 times | Results remain identical. KWD 6.125 plus KWD 0.750 equals KWD 6.875. Currency precision and per-line half-up rounding remain exact. |
| AC-038 | Merchandise is KWD 6.000, added tax KWD 0.300 and delivery KWD 0.750 | The cashier settles with KWD 10.000 cash | The header is KWD 6.300, settlement KWD 7.050, change KWD 2.950 and expected cash increases by KWD 7.050. A KWD 0.500 tip would make settlement KWD 7.550. |

### US5 — Enforce branch hours and the preparation cutoff

**Priority** P1

The restaurant reserves the final 30 minutes of each continuous service interval for preparation.

**Independent test** Evaluate opening, cutoff, closing, overnight intervals and dated closures against an authoritative clock.

| ID | Given | When | Then |
|---|---|---|---|
| AC-039 | Hours are 10:00–23:00 | A cashier submits at 09:59:59, 10:00:00 and 22:29:59 | The first returns `DELIVERY_BRANCH_CLOSED`. The other two are eligible. |
| AC-040 | Hours are 10:00–23:00 | A cashier submits at 22:30:00, 22:59:59 and 23:00:00 | The first two return `DELIVERY_PREP_CUTOFF`. The last returns `DELIVERY_BRANCH_CLOSED`. |
| AC-041 | A cashier started a basket or obtained a quotation at 22:20 | First acceptance occurs at 22:30 or 23:05 | The first attempt returns cutoff. The second returns closed. Draft creation grants no entitlement. |
| AC-042 | Sunday hours are 10:00–15:00 and 17:00–23:00 | A cashier submits at 14:29:59, 14:30, 15:00, 16:59 and 17:00 | Outcomes are eligible, cutoff, closed, closed and eligible respectively. |
| AC-043 | Friday opens 20:00–Saturday 02:00 and Saturday has no ordinary opening period | A cashier submits Friday 20:00 and Saturday 01:29:59, 01:30 and 02:00 | Outcomes are eligible, eligible, cutoff and closed. |
| AC-044 | Friday closes at Saturday 02:00 | A manager adds Saturday 01:00–04:00 or 02:00–04:00 | The overlapping period is refused. Adjoining periods create continuous service until 04:00 with cutoff at 03:30. |
| AC-045 | Saturday 2026-12-26 has a dated full closure overriding Friday overnight service | A cashier submits Friday 23:29:59, Friday 23:30 and Saturday 00:30 | The first is eligible. The second receives cutoff because effective closing is midnight. The third receives closed. |
| AC-046 | Special hours on 2026-12-27 are 16:00–21:00 | A cashier submits at 15:59, 16:00, 20:29:59, 20:30 and 21:00 | Outcomes are closed, eligible, eligible, cutoff and closed. Removing the exception restores weekly hours. |
| AC-047 | A branch has a closed weekday, a service interval of 30 minutes or less, or continuous 24-hour service | A cashier submits an ordinary delivery | A closed weekday adds no opening. A short interval has no ordinary acceptance window. Continuous service has no artificial midnight cutoff. |
| AC-048 | Branch time is `Asia/Kuwait` and the register clock is inaccurate | The server evaluates 07:00 UTC and 19:30 UTC against 10:00–23:00 | Local times are 10:00 and 22:30. The first is eligible and the second receives cutoff. A missing branch zone uses a valid tenant zone. No valid zone returns `DELIVERY_AVAILABILITY_UNAVAILABLE` for governed evaluation. |
| AC-049 | A cashier, manager or owner requests delivery tomorrow at 12:00 | The request is submitted during or outside ordinary hours, with or without an exception | `DELIVERY_SCHEDULING_UNSUPPORTED` is returned. No scheduled commitment is created. |
| AC-050 | A branch is closed to new governed deliveries | A cashier requests otherwise permitted dine-in, takeaway or drive-through service | No delivery-hours restriction applies. Existing branch and shift restrictions remain independently effective. |

### US6 — Preserve accepted orders and financial evidence

**Priority** P1

Previously accepted orders retain their commitments through preparation, settlement, returns and configuration changes.

**Independent test** Accept deliveries before cutoff, change policy, complete payment after closing and inspect split, reprint and return evidence.

| ID | Given | When | Then |
|---|---|---|---|
| AC-051 | A cashier accepted KWD 6.000 merchandise with KWD 0.750 delivery at 22:29 | Payment occurs at 23:10 | The order completes with KWD 6.750 due without another hours decision. |
| AC-052 | A KWD 0.750 delivery has been accepted | The manager renames or deactivates the area, changes its fee to KWD 1.250 or edits future hours | Resume, settlement and reprint retain the accepted area, destination, fee and acceptance evidence. |
| AC-053 | An accepted order remains editable under existing controls | The cashier proposes a new destination or additional merchandise after cutoff | Fresh eligibility is required for the increased obligation. Refusal preserves the previous accepted terms. Authorized corrections and withdrawals remain possible. |
| AC-054 | A cashier splits KWD 9.000 merchandise with KWD 0.751 delivery equally three ways | The split is confirmed | Invoice totals are KWD 3.251, KWD 3.250 and KWD 3.250. Delivery shares total KWD 0.751. |
| AC-055 | A cashier splits KWD 3.000 and KWD 6.000 merchandise with KWD 0.750 delivery | The item split is confirmed and a manager redistributes unpaid balances | Fee shares initially equal KWD 0.250 and KWD 0.500. Issued shares remain unchanged. |
| AC-056 | A delivery is settled for KWD 6.750 including KWD 0.750 delivery | The cashier replays settlement or an authorized user voids and replaces an eligible invoice | No duplicate invoice, fee, drawer movement or revenue posting occurs. Enabled automatic posting produces exactly one applicable posting. |
| AC-057 | KWD 0.750 delivery was collected | An authorized user makes a partial return and subsequently returns the final eligible quantity | The first return excludes delivery. The final return reverses KWD 0.750 exactly once. Split returns reverse only the relevant invoice's charged fee. |
| AC-058 | A genuine historical delivery has KWD 0.500 manual delivery and no area | Staff complete, split, dispatch, reprint or return it after activation | Its original financial terms remain intact. No area is invented. Client timestamps cannot establish legacy status. |
| AC-059 | A refused delivery is corrected to an eligible destination | A cashier submits its portions, retries and later settles | One kitchen batch contains the requested unsent quantities. No duplicate kitchen work occurs. |
| AC-060 | An order has issued invoices, a protected split or `PAYMENT_VERIFICATION_PENDING` | A manager changes an area, applies an exception or modifies charges | Existing financial protections prevent rewriting protected evidence. |
| AC-061 | A manager changes the fee while two cashiers attempt acceptance or edit the same version | Requests compete or an acknowledged request is replayed after closing | One consistent version wins. Stale edits return `CONFLICT`. Changed quotations require review. Successful replay returns the original outcome exactly once. |

### US7 — Save offline drafts and automatically submit confirmed deliveries

**Priority** P2, mandatory for station completion

A cashier can capture a delivery at every restaurant branch during connectivity loss without promising fulfilment prematurely.

**Independent test** Prepare registers at activated, inactive and never-configured branches. Disconnect, save drafts, restart, change server conditions and reconnect. Inspect the durable order, kitchen quantities and cashier-visible status for every outcome.

| ID | Given | When | Then |
|---|---|---|---|
| AC-062 | An authorized cashier is offline at an activated, opted-out or never-configured restaurant branch | The cashier saves a new KWD 6.000 delivery | An encrypted local draft and immutable draft key are durably saved on the register. The cashier sees “Delivery draft — waiting for connection” and “Not confirmed. Not sent to kitchen.” |
| AC-063 | A draft has KWD 6.000 merchandise and an estimated KWD 0.750 fee or an unknown fee | The cashier opens it | The first shows “Estimated delivery fee KWD 0.750” and “Estimated total KWD 6.750”. The second shows “Delivery fee pending” without a final amount due. |
| AC-064 | A local draft exists at any restaurant branch | The cashier attempts kitchen submission, dispatch, split, cash, credit, terminal or other collection | Commitment controls are unavailable. Direct prohibited commitments return `DELIVERY_REQUIRES_ONLINE`. No kitchen ticket, receipt, payment or dispatch is created. |
| AC-065 | A complete draft has KWD 6.000 merchandise and an estimated KWD 0.750 fee | Connectivity returns and the server confirms unchanged eligible terms | One accepted order and one kitchen batch for all eligible draft quantities commit together. The cashier sees “Delivery confirmed”, “Sent to kitchen”, the order number, KWD 0.750 delivery and KWD 6.750 due. |
| AC-066 | The draft estimated KWD 0.750 | Server revalidation calculates KWD 1.000 | The cashier sees “Delivery fee changed”, previous KWD 0.750, new KWD 1.000, previous total KWD 6.750 and new total KWD 7.000. No acceptance or kitchen submission occurs. Confirm new fee, Edit and Discard are available. |
| AC-067 | A changed fee awaits review | The cashier accepts the new price or declines it | Acceptance revalidates again using the original draft key and atomically creates one order and kitchen batch if still eligible. Declining retains the editable draft. A further change requires another review. |
| AC-068 | The original fee was unknown | Reconnection establishes KWD 0.750 delivery and a KWD 6.750 total | The cashier sees “Delivery fee available” and reviews the amounts. Confirmation revalidates and automatically submits eligible quantities with acceptance. No earlier submission occurs. |
| AC-069 | A draft was created while delivery appeared available | A governed branch now has an uncovered area, missed cutoff, closure or insufficient merchandise | The cashier sees “Delivery rejected”, the translated reason and recovery details. The draft remains editable. No order is accepted and no kitchen work is committed. |
| AC-070 | A rejected draft remains on the register | The cashier corrects it, obtains an authorized online exception, changes to permitted takeaway or discards it | Only the selected action occurs. Successful delivery retry reuses the draft key and automatically submits once. Discard requires confirmation. No retry is scheduled for a future opening. |
| AC-071 | A cashier saved a draft with a stable key | The register restarts, connectivity fails during confirmation or a second tab attempts synchronization | The draft identity survives. An unknown result displays “Confirmation pending — retry”. Reconciliation produces at most one accepted order and one submission of each draft quantity. |
| AC-072 | A cashier is offline with an unchanged accepted unsplit KWD 0.000 delivery and valid offline evidence | The cashier collects otherwise permitted cash | Existing offline settlement and synchronization apply exactly once. Positive, unknown, stale, disputed or unconfirmed fees return `DELIVERY_SETTLEMENT_REQUIRES_ONLINE` where the settlement guard applies. |
| AC-073 | A register contains a split delivery, existing payment evidence or eligible non-delivery work | Connectivity is lost or policy activation changes | Split restrictions remain. Collected evidence survives for reconciliation. Eligible unrelated work continues. |
| AC-074 | A snapshot is stale, activation information is absent or the active user changes | A delivery is opened or synchronization begins | No unrestricted or zero-fee assumption is made. Drafts remain isolated to the authorized register partition. Missing authorization requires reauthentication before access resumes. |
| AC-101 | A cashier at a never-configured branch saves KWD 6.000 merchandise with KWD 0.500 manual delivery and no named area | Connectivity returns at 23:30 with valid common ordering and kitchen authority | The server validates applicable manual and common rules. It accepts KWD 6.500 and automatically submits one kitchen batch. No area, tariff, minimum, free threshold, delivery calendar or cutoff is imposed. |
| AC-102 | A cashier has a draft at an opted-out branch | The server finds an invalid reference, revoked order authority, invalid manual fee, closed required shift or protected payment evidence | The applicable existing protection refuses the operation. The draft remains recoverable. No acceptance, kitchen batch or financial commitment occurs. |
| AC-103 | An offline draft was saved while enforcement was inactive or active | The manager activates or deactivates the policy before first confirmation | The server uses the current authoritative state. Activation applies all governed rules. Deactivation applies common and manual rules. Missing or changed commercial terms require review before acceptance and submission. |
| AC-104 | KWD 6.000 merchandise and KWD 0.750 delivery were confirmed and submitted, but the response was lost | The cashier retries the same draft after cutoff, restart or ordinary command-cache expiry | The same order number, accepted KWD 6.750 total and original kitchen batch are returned. The cashier sees “Sent to kitchen”. No second batch, submitted quantity, acceptance or exception audit is created. |
| AC-105 | Two tabs or duplicate network requests submit the same draft key concurrently | Both requests reach confirmation | At most one order and one initial kitchen batch commit. Matching authorized retries receive the same result. Conflicting use of an already committed key cannot create another order or add quantities. |
| AC-106 | A cashier reconnects with an eligible draft | Order persistence, mandatory audit, kitchen batch creation, kitchen item insertion or success-record persistence fails | The entire confirmation transaction rolls back. No committed acceptance, batch, submitted quantity or false sent indication remains. A safe retry uses the same key. |
| AC-107 | A draft estimated KWD 6.000 merchandise with KWD 0.750 delivery | The server calculates KWD 6.500 merchandise with the same KWD 0.750 delivery | The cashier reviews the change from KWD 6.750 to KWD 7.250. Confirmation and submission wait for explicit approval and fresh revalidation. |

### US8 — Dispatch and monitor deliveries

**Priority** P2, mandatory for station completion

Authorized staff see the agreed destination and charge while tracking delivery.

**Independent test** Dispatch an accepted delivery across closing time and complete its existing lifecycle.

| ID | Given | When | Then |
|---|---|---|---|
| AC-075 | A chef or manager has effective dispatch authority | Deliveries is opened | Eligible accepted deliveries display confirmed destination, applicable area, contact, fee, driver information and status. A confirmed KWD 0.000 fee displays as free delivery. |
| AC-076 | A delivery was accepted at 22:29 | The manager dispatches at 22:58 with ETA 23:30 and completes after 23:00 | Dispatch and completion remain permitted. ETA does not establish scheduled ordering. |
| AC-077 | A cashier lacks dispatch permission, a waiter attempts dispatch or a delivery is an unconfirmed draft | Dispatch is requested | Existing role and permission restrictions apply. Drafts cannot be dispatched. |
| AC-078 | An authorized dispatcher updates the driver, phone, ETA or status | Delivery progresses through `pending`, `dispatched`, `in_transit`, then `delivered` or `failed` | Accepted charges remain unchanged. Configuration edits do not reopen terminal states. |

### US9 — Grant and audit a single-order delivery exception

**Priority** P1

An authorized manager makes a documented commercial decision for an individual delivery without changing branch policy.

**Independent test** Grant area, time, fee and minimum-order exceptions independently and in combination. Inspect audit evidence, refusal precedence and replay behaviour.

| ID | Given | When | Then |
|---|---|---|---|
| AC-079 | A manager has `overrideDeliveryRules` and underlying order authority | The manager opens an uncovered Jahra order with KWD 6.000 merchandise | An explicit KWD 1.500 fee and nonblank reason permit acceptance at KWD 7.500. Jahra remains uncovered for other orders. |
| AC-080 | The branch closes at 23:00 | An authorized manager grants a time exception at 22:45 or 23:10 for an otherwise qualifying KWD 6.000 Salmiya order | The immediate order is accepted with KWD 0.750 delivery and KWD 6.750 due. The branch calendar remains unchanged. |
| AC-081 | A Salmiya order ordinarily costs KWD 6.750 | An authorized manager changes delivery from KWD 0.750 to KWD 0.250 or KWD 0.000 with a reason | The respective totals are KWD 6.250 and KWD 6.000. Only the selected order receives the exception. |
| AC-082 | Eligible merchandise is KWD 2.500 against a KWD 3.000 minimum | An authorized manager explicitly grants `MINIMUM_NOT_MET` with a reason | The minimum is waived for this order. The KWD 0.750 ordinary fee remains, resulting in KWD 3.250 due. The waiver is audited. |
| AC-083 | An authorized manager requests any exception, including a minimum waiver | The reason is absent, empty or whitespace-only | `DELIVERY_OVERRIDE_REASON_REQUIRED` is returned. No exception, acceptance or kitchen submission is recorded. |
| AC-084 | A cashier or chef lacks the dedicated permission, or a manager's permission was revoked | The actor requests an exception | HTTP 403 and `DELIVERY_OVERRIDE_FORBIDDEN` are returned. The original refusal and branch configuration remain unchanged. |
| AC-085 | A waiter is granted `overrideDeliveryRules`, or an unknown effective role holds a grant | The actor attempts a delivery exception | The existing order-type allow-list refuses delivery. The dedicated grant cannot establish delivery eligibility. |
| AC-086 | A manager submits a negative, over-precision or missing required replacement fee | The exception is validated | `DELIVERY_OVERRIDE_INVALID` is returned. An uncovered destination never silently receives KWD 0.000 delivery. |
| AC-087 | A manager grants a fee change from KWD 0.750 to KWD 0.250 | Acceptance succeeds | Exactly one exception audit records actor, tenant, branch, order, type, previous fee, new fee, currency, reason and authoritative timestamp. |
| AC-088 | A manager grants uncovered-area delivery at KWD 1.500 or a time exception retaining KWD 0.750 | An authorized reader inspects the audit | The uncovered-area entry has no previous applicable fee and records KWD 1.500. The time entry records KWD 0.750 as both previous and new fee. |
| AC-089 | Both an area and time exception are required | A manager grants only one, then explicitly grants both | The first request remains refused by the outstanding rule. The complete authorization records both types and permits acceptance once. |
| AC-090 | An exception was granted for a specific order and quoted basket | The destination, relevant merchandise or decision changes, or another order reuses the request | The old exception cannot authorize a changed obligation or another order. A fresh authorization is required. |
| AC-091 | An authorized exception is submitted twice, mandatory audit persistence fails or the register is offline | The request is processed | Successful replay creates no duplicate audit. Audit failure rolls back the exception and acceptance, including reconnect kitchen submission. Offline authorization is unavailable. |
| AC-092 | A configuration-authorized manager lacks exception authority or an exception-authorized cashier lacks configuration authority | Either attempts the other action | The missing permission is enforced independently. Neither permission grants payment, return, cancellation or unrestricted dispatch authority. |
| AC-108 | An order has KWD 2.500 eligible merchandise, KWD 3.000 minimum and KWD 0.750 ordinary delivery | A manager authorizes only `FEE_CHANGE` to KWD 0.250, then explicitly authorizes both `FEE_CHANGE` and `MINIMUM_NOT_MET` | The first request returns `DELIVERY_MINIMUM_NOT_MET`. The second accepts KWD 2.750 and records both exception types. |
| AC-109 | A manager grants a minimum waiver for KWD 2.500 merchandise against KWD 3.000 | The manager retries the successful request and an authorized reader inspects the audit | One exception event records `MINIMUM_NOT_MET`, eligible KWD 2.500, minimum KWD 3.000, shortfall KWD 0.500, previous and final KWD 0.750 fees, actor, scope, order, reason, currency and decision time. |

### Cross-cutting acceptance criteria

| ID | Given | When | Then |
|---|---|---|---|
| AC-093 | Two tenants each have two branches and identical area names | Staff attempt cross-tenant or inaccessible branch reads, writes, quotes, confirmations, replays and audit access | No inaccessible data is returned or changed. Existing concealment semantics apply. |
| AC-094 | An actor supplies another tenant's customer, order, area, branch or draft identity | A decision or mutation is requested | The reference is refused before use. No tariff, hours, contact details or prior confirmation result is disclosed. |
| AC-095 | Configuration or acceptance succeeds | An authorized audit reader examines the event, or diagnostics are examined after refusal | Audit evidence identifies the decision and responsible actor. General diagnostics contain stable codes without unnecessary address, phone or reason details. |
| AC-096 | Permissions are loading, unavailable, missing, stale or belong to another identity | Administrative or exception actions render | Protected controls remain disabled or hidden. No authorized-only request starts using role defaults. |
| AC-097 | A changed screen is opened in Arabic and English at 390, 820, 1024 and 1440 px | Staff operate the complete workflow | RTL/LTR, translations, Latin digits, Gregorian dates, amounts, internal table scrolling and touch targets pass. No page-level horizontal overflow occurs. |
| AC-098 | A branch has 100 active areas and 365 dated exceptions | Availability quotations are measured under the controlled workload | At least 95% finish within 500 ms. |
| AC-099 | Ten representative cashiers and an authorized manager use the feature | They perform the timed usability scenarios | At least nine cashiers complete eligible entry within 45 seconds and explain a refusal. The manager configures two areas, a week and a closure within five minutes. |
| AC-100 | Accepted, free, overridden, split, returned and legacy deliveries exist | Staff inspect original receipts, reprints, daily summaries and applicable reports | Charges reconcile with issued and reversed fee evidence. Current tariffs never replace historical charges. |
| AC-110 | A cashier accepts a delivery while a manager edits configuration and an existing order writer competes for the same branch or order | The transactions overlap with an existing policy and again during first policy creation | They finish without deadlock or mixed policy terms. Acceptance uses one coherent policy state. A winning configuration change is respected and a losing stale write is safely rejected or revalidated. |

## 6. Functional requirements

### A. Branch configuration and activation

**FR-001 — Branch ownership**

Every policy and area MUST belong to one tenant and one restaurant branch within the existing business hierarchy. Identical area names may exist at different branches.

**FR-002 — Explicit activation**

Enforcement MUST default to inactive. Saving an inactive configuration preserves manual online pricing until explicit activation.

Activation requires at least one active area and seven explicit weekday settings. Invalid publication preserves the last effective configuration.

Explicit deactivation requires configuration authority and an audit event. Existing accepted terms remain preserved.

A failed authoritative policy lookup cannot silently disable enforcement.

Offline draft capture remains available at every branch under FR-036 regardless of activation.

**FR-003 — Area management**

Authorized users MUST be able to create, inspect, edit and deactivate named areas.

Each area contains a stable identifier, Arabic and English labels, active state, base fee, optional minimum, optional free threshold and ownership scope.

One selected area provides one ordinary pricing rule.

**FR-004 — Configuration validity**

Reject negative amounts, unsupported currencies, excessive precision, invalid threshold relationships, duplicate active area identities, overlapping periods and invalid dates.

A missing threshold disables that threshold. The free threshold cannot be below the minimum.

Configuration updates MUST be atomic and version-checked.

**FR-005 — Configuration authority**

Configuration requires an effective owner or authorized manager with restaurant management authority and access to the branch.

Dispatch and exception permissions alone cannot authorize configuration.

### B. Branch calendar

**FR-006 — Weekly opening hours**

Support seven explicit weekdays with closed, open-24-hours or one or more non-overlapping local periods.

Opening is inclusive. Closing is exclusive. Equal opening and closing times are invalid. Explicit continuous daily service uses its own representation.

**FR-007 — Authoritative time**

Governed acceptance MUST use the authoritative decision instant and valid branch time zone. A missing or invalid branch zone falls back to the valid tenant time zone.

If neither is usable, refuse governed availability evaluation.

Client clocks, draft creation dates, quotations and client-provided timestamps cannot establish acceptance time.

**FR-008 — Overnight periods and preparation cutoff**

A closing time earlier than opening continues into the next local date.

Resolve the effective calendar before applying the cutoff.

For an effective interval beginning at `open` and ending at `close`:

- Accept ordinary new deliveries during `[open, close − 30 minutes)`.
- Return `DELIVERY_PREP_CUTOFF` during the final 30 minutes that fall inside the interval.
- Return `DELIVERY_BRANCH_CLOSED` outside effective opening intervals.
- Intervals of 30 minutes or less have no ordinary acceptance window.
- Merge adjoining periods before calculating the cutoff.
- Continuous service without a closing boundary has no artificial midnight cutoff.

The cutoff is fixed at 30 elapsed minutes.

**FR-009 — Calendar exceptions**

A branch may replace a local Gregorian date with special hours or a full closure.

A dated replacement suppresses ordinary periods and incoming carryover on that date. A full closure truncates an incoming overnight period at local midnight. Recalculate the cutoff from the resulting closing instant.

An ordinary closed weekday starts no new period and permits valid previous-day carryover.

Reject duplicate dated replacements for the same branch and date.

**FR-010 — Delivery-only operation**

Delivery hours and cutoff apply to governed delivery commitments.

Dine-in, takeaway, drive-through, ordinary branch-operation rules, shifts and payment policies retain their existing semantics.

### C. Destination and coverage

**FR-011 — Named-area coverage**

Ordinary governed acceptance requires one explicitly confirmed active area belonging to the resolved branch.

An explicitly named uncovered destination may be submitted for a documented exception.

Missing, uncovered and ambiguous coverage are distinct outcomes. Never select the first or cheapest matching area automatically.

Inactive branches do not require a named area.

**FR-012 — Destination fields**

Governed acceptance requires an area or explicit uncovered destination, a nonblank address and a nonblank contact phone.

Manual-fee acceptance retains established destination-field requirements. Validate supplied values without imposing governed area selection or newly mandatory governed fields.

| Field | Maximum characters |
|---|---:|
| Address | 500 |
| Phone | 20 |
| Delivery notes | 1,000 |

Notes are optional.

**FR-013 — Customer reuse**

Offer permitted customer address and phone information for confirmation, including primary address fields and legacy address data.

Order-specific changes must not overwrite the customer record. Later customer changes must not rewrite accepted destinations.

**FR-014 — Branch resolution**

Quotation, acceptance, editing, settlement and dispatch MUST consistently use the resolved order branch.

Preserve supplied-opening validation, actor open-shift resolution and permitted default-branch fallback. Resume existing orders using their stored branch.

Prepared-register drafts remain bound to the register's authorized branch.

### D. Exact delivery pricing

**FR-015 — Authoritative fee**

The server determines governed delivery fees. Ordinary manual fee entry is unavailable for governed orders.

At an inactive branch, preserve ordinary manual-fee authorization and validation. A legitimate explicit zero is distinguishable from missing or uncertain pricing.

Show the applicable fee and amount due before acceptance. Changed commercial terms require fresh confirmation.

**FR-016 — Eligible merchandise**

Calculate the eligible amount from positive, non-void merchandise, including priced modifiers exactly once after authorized merchandise discounts.

Exclude separately added tax, tips, delivery charges, loyalty redemption, tender allocation and change.

Preserve existing tax-inclusive catalogue treatment.

**FR-017 — Minimum order**

A configured minimum is inclusive. A shortfall identifies eligible merchandise, minimum and exact amount remaining.

`MINIMUM_NOT_MET` is a separate exception type authorized by A01.

A fee change, time exception or other exception cannot implicitly waive the minimum. An explicit minimum waiver requires FR-027 authorization and FR-035 audit evidence.

A minimum waiver alone leaves the ordinary applicable fee unchanged.

**FR-018 — Free-delivery threshold**

A configured free threshold is inclusive.

The ordinary fee is KWD 0.000 when eligible merchandise reaches the threshold. Otherwise the configured base fee applies.

Evaluate the minimum before the free threshold. Waiving a minimum does not establish free-delivery eligibility.

**FR-019 — Currency correctness**

Use the existing company currency and exact monetary model.

| Currency | Minor-unit precision |
|---|---:|
| KWD, BHD, OMR | 3 |
| SAR, AED, QAR | 2 |

Persist supported amounts at scale 3. Compute with bigint minor units and existing per-line half-up rounding.

Reject unsupported currencies, incompatible precision and amounts outside supported ranges.

Never use binary floating-point money for financial decisions.

**FR-020 — Financial separation**

Keep delivery charges separate from the restaurant order header total and merchandise tax calculation.

Settlement includes the applicable charge exactly once. Payment allocation, change, shift expected cash, revenue-account selection, loyalty and customer advances retain established behaviour.

Reconnect acceptance and kitchen submission do not collect payment.

### E. Order lifecycle

**FR-021 — Draft and acceptance**

An incomplete basket may be created and edited incrementally without committing delivery.

A draft, quotation, park, resume or split preview establishes no acceptance.

An ordinary online first commitment may occur through explicit confirmation, kitchen submission, confirmed bill closure, confirmed split or checkout.

Dispatch requires a delivery eligible under the accepted or preserved legacy lifecycle.

A successful local-draft reconnect confirmation MUST atomically persist acceptance and automatic kitchen submission.

Every first commitment persists its required acceptance evidence and business effects in the same transaction.

**FR-022 — Uniform enforcement**

Every route and prepared-register path capable of creating, changing or committing a delivery MUST enforce applicable decisions.

Service-type changes, direct API requests, obsolete clients, alternative settlement paths and split operations cannot bypass the rules.

Every new local delivery follows FR-036 and FR-038 at every branch.

**FR-023 — Fresh decision and concurrency**

First acceptance requires current authoritative policy state, applicable time, valid scope, current merchandise and applicable destination evidence.

A quotation reserves no service availability.

A changed legitimate quotation requires review. A submitted inconsistent fee is independently rejected.

Acceptance and configuration publication MUST serialize so configuration cannot change between authoritative evaluation and the acceptance commit.

The same protection applies during first policy creation. A missing policy cannot be treated as a permanent authorization to accept manual terms.

**FR-024 — Accepted terms**

Persist sufficient evidence to reproduce:

- Order, branch and tenant.
- Acceptance instant and applicable effective time zone.
- Governed, manual or preserved historical status.
- Area identity and display labels, or explicit uncovered destination where applicable.
- Confirmed address, contact and notes.
- Policy revision and applicable opening interval.
- Eligible merchandise.
- Applicable base fee, minimum and free threshold.
- Ordinary and final authorized charges.
- Currency and applicable exception references.
- For confirmed local drafts, durable draft identity and original successful kitchen submission evidence.

Manual orders have no fabricated tariff, coverage or calendar evidence.

Accepted terms must remain reproducible without future configuration reads.

**FR-025 — Changes after acceptance**

An unchanged accepted order may complete after cutoff, closing or configuration changes.

Destination changes, service-type changes and increased delivery obligations require a fresh applicable decision when existing edit controls permit them.

A refused proposed change preserves the previous accepted order.

Legitimate corrections, withdrawals, reductions and voids remain subject to existing kitchen and financial authority. They cannot silently increase the accepted charge.

Issued or protected financial evidence cannot be rewritten.

A replay of a completed local confirmation cannot introduce subsequent order edits. Authorized later changes use the ordinary existing-order workflow.

**FR-026 — Immediate delivery only**

Reject future service requests with `DELIVERY_SCHEDULING_UNSUPPORTED`, including requests accompanied by exceptions.

A driver ETA remains dispatch information.

Offline drafts must not become scheduled orders or automatically wait for the next opening interval.

**FR-027 — Single-order exceptions**

Introduce `overrideDeliveryRules` through the established permission system.

| Exception type | Effect | Required additional evidence |
|---|---|---|
| `OUT_OF_ZONE` | Permit an explicitly named uncovered destination | Explicit nonnegative final fee |
| `AFTER_CUTOFF` | Permit acceptance during preparation cutoff | Effective interval and cutoff |
| `AFTER_CLOSING` | Permit immediate acceptance outside ordinary hours | Effective calendar decision |
| `FEE_CHANGE` | Replace an applicable ordinary fee | Previous calculated fee and explicit new fee |
| `MINIMUM_NOT_MET` | Waive the per-area minimum for this decision | Eligible amount, minimum and exact shortfall |

Every exception MUST:

1. Be granted online by an authenticated actor.
2. Require fresh `overrideDeliveryRules` and underlying order authority.
3. Apply to one tenant, branch, order or pending draft and current decision.
4. Include a trimmed reason of 1–500 characters.
5. Identify every rule being waived.
6. Require an explicit fee where ordinary coverage provides none.
7. Require explicit confirmation of the resulting charge.
8. Preserve ordinary pricing except where an applicable fee exception authorizes a change.
9. Commit the exception audit with acceptance and any required kitchen submission.
10. Become invalid when the relevant obligation or commercial decision changes.

A single authorization may identify several necessary exception types. Its reason and evidence must cover the complete decision.

Exceptions cannot bypass authentication, scope, order-type restrictions, required destination information, ambiguous configuration, unavailable authoritative decisions, currency rules, scheduling restrictions, financial protections or required kitchen, payment and dispatch authority.

No blanket override, reusable grant or persistent exception mode is permitted.

**FR-028 — Legacy compatibility**

Existing genuine manual-fee deliveries retain their established terms across activation.

Preserve open, sent, closed, split, dispatched, completed, returned and voided histories.

Do not fabricate area assignments, recalculate historical fees or accept client claims of historical status.

An unconfirmed register-local delivery has no historical acceptance entitlement.

### F. Kitchen, settlement and dispatch

**FR-029 — Delivery fee allocation**

Use the accepted order charge for existing split calculations.

Preserve exact minor-unit allocation, deterministic remainder handling, issued shares, unpaid redistribution, split protections and void replacement behaviour.

All live delivery fee shares must sum to the applicable order charge.

**FR-030 — Invoices, returns and accounting**

Continue recording the actual charged fee on each sale.

Use saved sale evidence for reprints, returns and fee reporting.

Preserve:

- Final-eligible-return delivery refund.
- Split-invoice-specific refund limits.
- Tender-specific refund limits.
- Shift cash and change calculations.
- Automatic posting behaviour.
- Customer advances and loyalty treatment.
- Void and replacement protections.

Historical missing charged-fee evidence retains its existing zero-fee interpretation. This interpretation does not apply to new unconfirmed drafts.

**FR-031 — Kitchen integrity**

A draft, rejected request, unresolved quotation or failed acceptance creates no committed kitchen work.

For successful reconnect confirmation, the server MUST automatically submit all eligible unsent quantities in the same transaction as acceptance.

One successful draft key produces one initial kitchen submission. Each draft quantity is submitted exactly once.

If submission cannot complete, acceptance must roll back. A response must never report a successful reconnect confirmation with unsubmitted draft quantities.

Resumption, retries, duplicate uploads, settlement and recovery must not submit those quantities again.

Independent authorized additions after acceptance may create new kitchen work through the existing quantity-based workflow.

Preserve existing cancellation, withdrawal, status and handoff controls.

**FR-032 — Dispatch**

Display accepted area or documented uncovered destination where applicable, final charge and existing dispatch information.

Exclude unconfirmed drafts from dispatchable work.

Preserve transitions:

`pending` → `dispatched` → `in_transit` → `delivered` or `failed`.

Driver, phone and ETA changes cannot alter accepted commercial terms.

### G. Permissions, isolation and audit

**FR-033 — Effective authorization**

Default capabilities before company overrides and operation-specific restrictions:

| Effective role | Take delivery | Configure | Grant exception | Dispatch | Collect delivery payment |
|---|---|---|---|---|---|
| Owner | Yes | Yes | Yes | Yes | Yes |
| Manager | Yes | Within scope | Yes | Yes | Yes |
| Cashier | Yes | No | No | No | Yes |
| Waiter | No | No | No | No | No |
| Chef | Yes | No | No | Yes | No |

Existing module availability, effective permission overrides, custom-role base roles and branch scope remain authoritative.

- Taking orders requires `takeRestaurantOrders` and the applicable order-type allow-list.
- Reconnect confirmation requires valid prepared-register authority and authority to perform the corresponding delivery and kitchen operation.
- Dispatch requires `manageRestaurantOrders` and the established delivery-handling rule.
- Collection requires existing sales and payment authority.
- Exceptions additionally require `overrideDeliveryRules`.
- Owner retains established unconditional permission semantics.
- Unknown roles, unresolved permissions and stale authorization states fail closed.

Automatic submission cannot bypass an applicable permission check.

**FR-034 — Tenant and branch isolation**

All configuration, quotation, destination, acceptance, replay, audit, dispatch, receipt, realtime and offline operations MUST enforce company, business, tenant and branch boundaries.

Validate every supplied reference before use.

Use explicit tenant filtering and PostgreSQL RLS.

A draft key alone grants no access to a stored order or successful result. Preserve register partition and resource concealment requirements.

**FR-035 — Audit and privacy**

Record policy publication, activation, deactivation, area and calendar changes, accepted decisions and successful exceptions.

Each successful exception audit contains:

| Field | Requirement |
|---|---|
| Actor | Authenticated tenant user identifier |
| Scope | Tenant and branch identifiers |
| Order | Restaurant order identifier and available number |
| Exception type | Explicit type or complete set of types |
| Previous fee | Ordinary applicable charge, nullable only where none exists |
| New fee | Final authorized charge |
| Currency | Company currency |
| Reason | Mandatory trimmed reason |
| Timestamp | Authoritative server timestamp |
| Decision reference | Stable order decision or revision |
| Context | Applicable area, policy revision and waived rule evidence |
| Minimum waiver | Eligible merchandise, configured minimum and exact shortfall when `MINIMUM_NOT_MET` is present |
| Reconnect correlation | Stable confirmation reference where acceptance originated from a register draft |

A mandatory audit failure rolls back the corresponding accepted decision and required submission.

Replaying a successful command cannot insert another success event.

Detailed reasons remain restricted to authorized audit access. Exclude unnecessary addresses, phones, reasons and sensitive register material from general diagnostics.

### H. Offline operation and recovery

**FR-036 — Register-local drafts for every branch**

Every new offline restaurant delivery MUST be saved as a local draft on a prepared register with valid offline ordering authority.

This applies to branches with:

- An activated policy.
- An inactive or explicitly deactivated policy.
- No policy record.
- Unknown or stale cached activation information.

Store the draft in the protected register partition with:

- Stable `clientOrderId` and immutable draft key generated at creation.
- Monotonic local revision.
- Tenant, business activity, branch, user, register and POS profile binding.
- Applicable opening and warehouse context.
- Authorized customer reference.
- Destination, area selection or uncovered destination where applicable.
- Merchandise, modifiers, discounts and notes.
- Currency and provisional commercial evidence.
- Manual or estimated fee, or an explicit unknown state.
- Last known policy state and revision when available.
- Synchronization status and durable recovery information.

A local draft cannot create an accepted order, invoice, payment, fiscal receipt, kitchen ticket, handoff, split commitment or dispatch while offline.

Draft operations must not interfere with the existing durable financial command sequence.

A storage failure must remain visible. Never represent an unsaved draft as durably saved.

**FR-037 — Previously accepted offline settlement**

Preserve otherwise eligible offline collection for unchanged, unsplit, confirmed zero-fee deliveries.

A positive, unknown, stale, disputed or unconfirmed fee prevents offline collection.

Existing split connectivity, prepared-register, cash, credit, terminal, device, authority and reconciliation protections remain effective.

Previously collected offline payment evidence survives activation, upgrades and synchronization failures.

**FR-038 — Reconnection, automatic kitchen submission and recovery**

When connectivity returns, submit a complete local draft under the correct authorized session.

Use the immutable key generated at draft creation for every attempt, commercial revalidation and uncertain-outcome recovery.

#### Applicable rules

| Validation | All branches | Additional active-policy requirement |
|---|---|---|
| Identity and authority | Current authenticated actor, membership, business, branch, device, profile, register and applicable shift authority | None |
| Order integrity | Delivery type eligibility, valid draft identity, revision, permitted operation, valid references and existing protected-state checks | None |
| Merchandise | Valid products, quantities, modifiers, authorized discounts, catalogue treatment, tax, tip, currency, exact pricing and totals | Calculate eligible merchandise for area thresholds |
| Destination | Existing destination-field validation and supplied reference checks | Confirmed area or authorized uncovered destination, required address and phone |
| Delivery charge | Valid currency, precision, amount, manual-fee authority where applicable and reviewed commercial evidence | Authoritative area fee, minimum and free threshold |
| Time | Immediate delivery only and applicable existing branch/shift restrictions | Effective opening interval, authoritative time zone and preparation cutoff |
| Kitchen | Current submission authority, valid eligible quantities and absence of conflicting committed work | None |
| Exceptions | Existing non-waivable protections remain effective | Fresh explicit authorization for each applicable deviation |

An inactive or absent policy imposes no named-area coverage, automatic area tariff, minimum order, free threshold, delivery-hours calendar or preparation cutoff.

The current authoritative policy determines which rules apply. A failed lookup does not establish inactivity.

When a transition to manual pricing leaves no reliable intended manual fee, request explicit commercial review. Never silently replace unavailable evidence with KWD 0.000.

#### Business outcomes

| Outcome | Server behaviour | Cashier behaviour |
|---|---|---|
| `CONFIRMED` | Commit one accepted order, complete required audits, automatically submit eligible kitchen quantities and persist the successful result atomically | Show confirmed order number, final amounts and “Sent to kitchen”. Permit authorized follow-up actions. |
| `FEE_CHANGED` | Return a proposed quotation without acceptance or submission | Display previous and proposed charges and totals. Require explicit review. |
| `REJECTED` | Return an actionable domain refusal without acceptance or submission | Preserve the draft and present permitted correction, alternatives, exception and discard actions. |

An unknown prior fee uses `FEE_CHANGED` with `previousFee = null`. A changed payable quotation requires review even when the delivery fee is unchanged.

A technical failure is a pending or retryable condition. An unknown outcome must be reconciled before editing, replacing or discarding the submitted draft.

#### Atomicity and idempotency

- The server shall commit acceptance, required audits, kitchen batch, submitted quantities and durable successful identity together.
- The register must never issue a second kitchen command as part of reconnect confirmation.
- A successful replay returns the original order and original submission result, including after closing or ordinary idempotency-cache expiry.
- Replays must not re-evaluate the original success as a new commercial decision.
- A completed key cannot authorize a changed basket, new order or additional quantities.
- A noncommitting review or rejection permits subsequent authorized correction and revalidation using the same draft key.
- Concurrent attempts must serialize by draft identity.
- A failed transaction leaves no partial commercial or kitchen commitment.
- A successful result must be mapped durably to the register draft before local pending content is retired.
- A rejected draft must not schedule a delivery for a future opening or prevent unrelated financial uploads.

### I. Interaction, presentation and reuse

**FR-039 — Cashier feedback and recovery**

All refusals retain recoverable work and provide translated, actionable guidance.

The following English text defines the required meaning. Arabic and English translations are mandatory.

| State | Required visible content | Available actions |
|---|---|---|
| Draft saved | “Delivery draft — waiting for connection.” “Not confirmed. Not sent to kitchen.” | Edit, Discard |
| Estimated amount | “Estimated delivery fee KWD 0.750.” “Estimated total KWD 6.750.” | Edit |
| Unknown fee | “Delivery fee pending.” | Edit |
| Revalidating | “Checking delivery details and price…” with applicable coverage and hours feedback | Prevent duplicate submission |
| Confirmed and sent | “Delivery confirmed.” “Sent to kitchen.” Order number, final fee and amount due | Open order and authorized subsequent operations |
| Fee changed | “Delivery fee changed.” Previous and proposed charges and totals | Confirm new fee, Edit, Discard |
| Other commercial change | “Order total changed.” Previous and proposed amounts with affected components | Confirm new total, Edit, Discard |
| Newly available fee | “Delivery fee available.” Proposed charge and total | Confirm fee, Edit, Discard |
| Rejected | “Delivery rejected.” Stable reason and relevant details | Edit, meaningful Retry, permitted alternative service, authorized exception, Discard |
| Unknown result | “Confirmation pending — retry.” | Reconcile or retry with the existing identity |
| Storage failure | “Draft could not be saved on this register.” | Retry saving |
| Authorization unavailable | “Delivery authorization unavailable.” | Reauthenticate or refresh |

Show sent status only from a committed server result or authorized reconciliation.

Preserve the successful sent indication across restart and ordinary navigation. Distinguish it from subsequent kitchen preparation status and driver dispatch.

A closing or cutoff refusal identifies the relevant local cutoff, closing time and next known acceptance window. Explicitly indicate when no opening is known.

A minimum refusal shows eligible merchandise, required amount and shortfall.

Only authorized actors see exception actions.

**FR-040 — Arabic-first responsive presentation**

All changed screens MUST support:

- Arabic RTL and English LTR.
- Latin digits and Gregorian dates.
- Existing tenant date, currency, clock and time-zone formatting.
- Widths of 390, 820, 1024 and 1440 px.
- Touch targets of at least 44 × 44 px below 1024 px.
- No page-level horizontal overflow.
- Complete table columns with internal horizontal scrolling and smaller phone text.
- Translated loading, empty, conflict, unavailable, rejected, pending, reviewing and confirmed-sent states.
- Required translations in the standalone offline register.

**FR-041 — Shared decision semantics**

POS, Restaurant Orders, approved exceptions, first commitments and reconnect confirmation MUST consume the same applicable delivery decision rules.

Read-only quotation creates no business side effect.

Keep calculation and validation reusable without introducing QR ordering or external platform integration.

## 7. Refusal codes and precedence

### Stable delivery refusal vocabulary

| Code | Meaning | Recovery |
|---|---|---|
| `DELIVERY_SETTINGS_FORBIDDEN` | Missing configuration authority | Use an authorized manager or owner. |
| `DELIVERY_CONFIG_INCOMPLETE` | Activation requirements incomplete | Complete areas and weekly settings. |
| `DELIVERY_ZONE_INVALID` | Invalid area, fee or threshold | Correct configuration. |
| `DELIVERY_ZONE_OVERLAP` | Duplicate active coverage | Remove conflicting coverage. |
| `DELIVERY_HOURS_INVALID` | Invalid or conflicting periods | Correct calendar. |
| `DELIVERY_AREA_REQUIRED` | Missing governed area | Select or enter the destination area. |
| `DELIVERY_ADDRESS_REQUIRED` | Missing required address | Enter the address. |
| `DELIVERY_PHONE_REQUIRED` | Missing required contact | Enter the phone number. |
| `DELIVERY_OUT_OF_ZONE` | No active covered area | Correct destination, change service or obtain an authorized exception. |
| `DELIVERY_ZONE_AMBIGUOUS` | Multiple applicable areas | Resolve configuration. |
| `DELIVERY_PREP_CUTOFF` | Ordinary acceptance has stopped | Show cutoff and next service window or obtain an authorized exception. |
| `DELIVERY_BRANCH_CLOSED` | Outside opening hours | Show next service window or obtain an authorized exception. |
| `DELIVERY_MINIMUM_NOT_MET` | Merchandise below minimum | Add merchandise or obtain an explicit minimum waiver. |
| `DELIVERY_FEE_MISMATCH` | Submitted charge conflicts with authoritative terms | Refresh quotation. |
| `DELIVERY_QUOTE_CHANGED` | Previously valid quotation changed | Review and confirm current commercial terms. |
| `DELIVERY_OVERRIDE_FORBIDDEN` | Missing exception authority | Use authorized staff. |
| `DELIVERY_OVERRIDE_REASON_REQUIRED` | Missing meaningful reason | Enter a reason. |
| `DELIVERY_OVERRIDE_INVALID` | Invalid exception type, fee or decision context | Correct and revalidate. |
| `DELIVERY_SCHEDULING_UNSUPPORTED` | Future delivery requested | Use immediate delivery only. |
| `DELIVERY_REQUIRES_ONLINE` | Prohibited offline commitment | Keep the local draft and reconnect. |
| `DELIVERY_NOT_CONFIRMED` | Operation requires an accepted delivery | Complete applicable confirmation first. |
| `DELIVERY_AVAILABILITY_UNAVAILABLE` | Authoritative decision cannot be established | Retry without promising delivery or collecting payment. |

### Existing refusal codes retained

| Code | Meaning |
|---|---|
| `ORDER_TYPE_NOT_ALLOWED` | Effective order-type restriction |
| `DELIVERY_SETTLEMENT_REQUIRES_ONLINE` | Existing offline fee protection |
| `CONFLICT` | Version or incompatible identity conflict |
| `SPLIT_DELIVERY_FEE` | Existing split fee protection |
| `SPLIT_ONLINE_ONLY` | Existing connectivity restriction |
| `PAYMENT_VERIFICATION_PENDING` | Unresolved financial evidence |
| `SHIFT_NOT_OPEN` | Required shift unavailable |

### Decision precedence

1. Authenticate and establish membership, tenant, business, branch and resource visibility.
2. Establish authorization to access the operation or replay result.
3. Recognize an authorized successful replay by its protected identity before initiating another commitment.
4. For new commitments, enforce effective roles, service type, register authority, operation permissions and existing protected states.
5. Reject unsupported scheduling.
6. Distinguish permitted local draft saving from online-required commitments.
7. Validate exception authority and request structure where requested.
8. Establish the authoritative branch policy state and currency.
9. Validate common merchandise, reference and destination requirements.
10. For governed decisions, evaluate coverage, hours, cutoff and minimum in that order.
11. Apply only explicitly authorized exceptions to applicable failed rules.
12. Establish the final manual or calculated charge and amount due.
13. Check commercial review, submitted totals, settlement evidence and kitchen readiness.
14. Commit acceptance and required effects atomically.

For example, a covered KWD 2.000 basket submitted at 23:30 to a governed branch closing at 23:00 receives `DELIVERY_BRANCH_CLOSED` before a minimum-order explanation.

A refusal produces no new financial, kitchen, dispatch or stock commitment.

## 8. Key entities

| Entity | Essential information |
|---|---|
| Branch delivery policy | Scope, activation, revision and weekly calendar |
| Delivery area | Stable identity, bilingual labels, active state, charge and thresholds |
| Calendar exception | Local date and replacement periods or closure |
| Delivery destination | Applicable area, uncovered name, address, phone and notes |
| Delivery quotation | Eligibility, charge, merchandise, time decision and refusal details |
| Accepted delivery terms | Historical commercial and destination decision, final fee and acceptance time |
| Delivery exception | Order-bound deviations, authenticated actor, reason and commercial evidence |
| Offline delivery draft | Immutable key, local revision, partition, contents, provisional pricing and synchronization state |
| Reconnect confirmation result | Authorized durable mapping from draft key to order, original accepted amounts and kitchen submission |
| Restaurant order | Existing service, kitchen, payment and dispatch lifecycle |
| Kitchen batch | Submitted restaurant order quantities and durable batch identity |
| Bill part and sale | Allocated delivery fee and actual charged-fee evidence |
| Audit event | Configuration, acceptance or exception evidence |

## 9. Success criteria

| ID | Measurable outcome |
|---|---|
| SC-001 | Two tenants with two branches each. Zero unauthorized reads, writes, quotations, confirmation disclosures or replays. |
| SC-002 | At least 60 coverage decisions across covered, uncovered, missing, disabled and ambiguous areas. All correct. |
| SC-003 | At least 80 boundary decisions covering opening, cutoff, closing, breaks, overnight periods, dated replacements and continuous service. Zero incorrect acceptances. |
| SC-004 | At least 60 monetary cases across all six GCC currencies. Zero minor-unit discrepancies. |
| SC-005 | At least 30 paired POS and Restaurant Orders decisions. Identical eligibility, fee and refusal outcomes. |
| SC-006 | At least 30 refused commitments across submission, split, dispatch, reconnect and settlement. Zero unintended effects. |
| SC-007 | At least 20 deliveries accepted before cutoff and completed or dispatched afterward. All retain agreed terms. |
| SC-008 | At least 20 legacy orders across open, sent, split, dispatched, completed and returned states. Zero forced repricing or invented assignments. |
| SC-009 | At least 30 financial scenarios covering allocation, resplit, returns, voids, cash and mixed tenders. Exact reconciliation. |
| SC-010 | At least 20 concurrent edits, configuration races, retries and interrupted submissions, including three-way lock contention and missing-policy creation. Zero deadlocks, duplicate commitments, submitted quantities, charges or successful exception audits. |
| SC-011 | At least 25 offline and reconnect scenarios across activated, inactive, never-configured and stale-policy branches, including all outcomes, lost acknowledgement, restart, review and rollback. Every successful draft produces exactly one original kitchen submission. Zero unauthorized commitments or lost payment evidence. |
| SC-012 | All five restaurant roles tested with defaults, applicable overrides, custom base roles and unavailable permissions. All protected actions follow effective authority. |
| SC-013 | Eight language and viewport combinations per changed screen. All responsive and translated-state checks pass. |
| SC-014 | With 100 active areas and 365 dated exceptions, quotation p95 is no greater than 500 ms under a recorded controlled workload. |
| SC-015 | At least nine of ten representative cashiers complete eligible entry within 45 seconds, explain a refusal and identify the sent state correctly. |
| SC-016 | An authorized manager configures two areas, a seven-day schedule and one dated closure within five minutes without technical assistance. |
| SC-017 | At least 20 exception scenarios covering independent minimum waivers, combined deviations, authorization, revocation, replay and failed audit. Every successful exception has complete evidence exactly once. |

## 10. Dependencies and compatibility

- Existing tenant and branch resolution, RLS and staff scope.
- Existing restaurant order-type and effective permission policies.
- Restaurant order and kitchen integrity from spec 002.
- Offline register, synchronization and reconciliation from spec 006.
- Restaurant POS and Orders presentation from spec 008.
- Restaurant bill split from spec 009 and completed `DELIVERY-SPLIT-FEE` work.
- Existing delivery revenue, saved-receipt and refund implementation.
- Payment protections from specs 014 and 017.
- Existing branch time-zone and tenant formatting behaviour.
- `docs/pospay/LOCK_ORDER.md` with the PM-approved slot 2b.
- Constitution 1.1.1 and the heavy delivery pipeline.

`fetchBranchZones` and `/api/branches/options?includeInactive=true` continue to represent branch time zones. Delivery coverage remains a separate domain.

## 11. Verification obligations

- Jest unit and component tests.
- Two-tenant PGlite persistence, route and branch-isolation tests.
- Independent transaction concurrency tests on local throwaway PostgreSQL only where PGlite cannot reproduce the race.
- Deadlock regression covering acceptance, configuration change and an existing order writer.
- Atomic reconnect failure injection and duplicate-submission evidence.
- Lost-response recovery beyond ordinary command-cache lifetime.
- Regression verification for offline settlement, split allocation, payment protection, returns, receipts, dispatch and kitchen submission.
- Arabic and English responsive verification, including the standalone offline register.
- Migration validation and independent heavy review.
- No production data changes during specification or verification.

