# Feature Specification — Restaurant Phase 5 end-to-end closure

**Feature branch** `docs/restaurant-phase5-e2e-specs`
**Created** 2026-12-23
**Status** Design for review. Execution gates remain open.
**Input** Recover unfinished restaurant work, deliver manual platform and QR ordering, then demonstrate one safe integrated service from shift opening to reconciliation.

## Clarifications

### Session 2026-12-19 · Owner via PM

The six station specifications retain their full acceptance, refusal and permission rules. This closure adds integration and proof obligations. Sources are [019](../019-service-charge/spec.md), [020](../020-delivery-zones-hours/spec.md), [021](../021-customer-display/spec.md), [022](../022-kitchen-stations/spec.md), [023](../023-delivery-platforms-p1/spec.md) and [024](../024-qr-menu-table-ordering/spec.md).

019 Q1–Q6 and D1–D4 govern restaurant-wide service, removal and missing postings. 020 Q1–Q6 and A01–A03 govern direct delivery including automatic kitchen submission on reconnect. 021 Q1–Q8 govern publication and collection. 022 Q1–Q8 retain option 2 for independent station delivery receipts and original tickets.

**5.8 · Owner selected option 1 throughout.** English rendering of the approved answers in 023.

| ID | Decision |
|---|---|
| 5.8-Q1 | The owner configures platforms, branches and commissions. Owners, managers and cashiers record orders. The kitchen prepares them. Only owners and managers see commission reports. |
| 5.8-Q2 | Require the full external order number. Prevent reuse within the same platform and branch even after cancellation. Open the existing order for the cashier on a duplicate. |
| 5.8-Q3 | Record actual selling price with price-override authority. Deduct only restaurant-funded discounts. Exclude platform delivery fees and driver tips. |
| 5.8-Q4 | Support platform-collected orders only. The cashier confirms collection and issues an invoice due from the platform. No split or second collection. |
| 5.8-Q5 | Estimate commission by platform and branch on food after restaurant discount and before tax. Apply ordinary restaurant tax. Record the full receivable in the ledger. The estimate is report-only. |
| 5.8-Q6 | The platform driver delivers. Cashiers see details and prices. Kitchen screens and tickets show only platform name, order number and preparation items. The restaurant receipt identifies payment via platform without address, commission or payment QR. |
| 5.8-Q7 | Cashiers may cancel before send. After send require order management authority and a reason. After invoice an authorized manager records a platform-confirmed refund or voids an erroneous invoice. Reverse estimated commission proportionally and record spoiled food as waste. |
| 5.8-Q8 | Operate online only. Recover interrupted save results on reconnect. Ordinary offline orders remain available. |

**5.9 · Owner-approved decisions**

| ID | Decision |
|---|---|
| 5.9-Q1 | Owners and managers select published products per branch and control printing, disabling and replacing table QR codes. |
| 5.9-Q2 | Anyone possessing the table QR may submit while staff have opened the table. No per-seating code is required. Every request requires staff review. Staff may refuse a request, including a suspected outside order. |
| 5.9-Q3 | Waiters, cashiers, managers and owners review and approve requests. Approval adds the items to the bill and sends them to the kitchen immediately. |
| 5.9-Q4 | One running bill per table. Each guest sees only their own requests and preparation progress. Staff may split the bill at checkout. |
| 5.9-Q5 | Existing POS pricing, tax, service and GL rules apply. No QR surcharge. Any increase before acceptance requires fresh guest confirmation. |
| 5.9-Q6 | Guests order and follow progress by phone. Cashiers and waiters with effective collection authority collect payment through existing checkout. |
| 5.9-Q7 | Guests may cancel their own requests before approval only. After approval, existing staff permissions, recorded reasons, corrections, returns and void rules apply. |
| 5.9-Q8 | QR submission and approval require online service. Unapproved requests expire after ten minutes. Existing POS offline operation continues under its existing rules. |

**PM, 2026-12-19** · The per-branch pilot setting defaults to four hours without staff activity at that table. Apply 024 AC-096 and FR-027 (`specs/024-qr-menu-table-ordering/spec.md:323,393`). Any committed, authorized staff write targeting the table, its active QR opening, its QR requests or its open restaurant bill sets the server cutoff to `now() + inactivityMinutes`. This includes opening or explicitly extending QR, recording review, acceptance or rejection of a QR request, creating, editing, sending, voiding, splitting or resuming bill lines and recording staff table actions. Read-only views, failed or unauthorized staff operations and all guest traffic never reset it. Only a new opening starts a period. Reset an existing period strictly before expiry, never at or after the cutoff or after turnover. At expiry switch off QR ordering and expire unresolved requests only. Never alter the table, bill, lines, order or money. This does not extend the ten-minute deadline.

### Session 2026-12-20 · Delegated PM decisions 08–10

The delegated PM decisions of 2026-12-20 (021 O1–O3, decisions 08–10) survive in the uncommitted files `F:/Dev/Worktrees/POSPAY_NEW/resto-021-impl/specs/021-customer-display/spec.md:52-60` and `analyze.md:682-758` in that directory. Both `pospay/main` at `4cdfd341` and committed `9f380453` still show pending labels. Capture both Git blob hashes before transfer and verify them on receipt in T051. See [the ledger](audit-baseline.md).

- **O1** Effective cashiers and cashier-based custom roles with `takeRestaurantOrders`, plus owner and manager, may use Picked up subject to existing restrictions. Chef and waiter retain kitchen handover.
- **O2** Show authoritative outstanding balance and require explicit payment verification. Preserve existing credit and payment arrangements without a universal zero-balance block.
- **O3** Share one final handover record. Hide the guest number and show collected work to the kitchen. Preserve the handing actor and preparation history without forcing Served.

### Session 2026-12-23 · Closure baseline

[Constitution v1.1.1](../../.specify/memory/constitution.md), ratified 2026-12-12, governs all seven principles. Prior station decisions remain binding. The following recommendations confer no authorization.

**PM technical classification · 2026-12-23.** After 020, the 023 migration `0189_restaurant_delivery_platforms.sql` extends the `restaurant_orders.delivery_policy_state` CHECK with `'platform'`. Enforce in the database and application that `delivery_policy_state = 'platform'` iff `delivery_platform_id IS NOT NULL`, `order_type = 'delivery'`, `delivery_fee = 0` and all direct-delivery policy, area, address, phone, revision, acceptance, exception and draft-confirmation fields are `NULL`. Require the full shape for every platform ID. Reject transitions in either direction between `'platform'` and `draft`, `accepted`, `manual`, `historical` or `unclassified`. Protect legacy nulls and forbid direct evidence on platform updates. Refuse platform orders in 020 evaluation and dispatch and exclude them from 019 service. Test valid creation, malformed inserts, updates and both crossover directions without weakening direct guards or fabricating history.

## Out of Scope

Any composite uniqueness constraint or deduplication and conflict policy for `pos_profile_payment_methods` requires a separate future cross-business-type specification and its own owner ratification. PAYMENT-METHOD-DUPLICATES spans retail, salon, supermarket, auto_service, dealership and restaurant. Under Constitution VII this boundary is fixed for 034. Only read-only inventory, audit reporting and preservation of #349 (POS React keys) are in scope for this table, with zero schema or data mutation.

**Verified merged on `pospay/main` `3240a520`**

Retain 002 kitchen integrity, 004 printing, 006 offline register, 008 POS UI, 009 split billing and [the merged fix inventory](audit-baseline.md). Recheck real residuals and integration changes only. The six specifications on main do not establish implementation. Live platform connectors, payout settlement, guest phone payment, new tender types, historical repricing, production changes and unrelated cleanup are excluded.

## Pre-Execution Owner Decisions

| Gate | Recommended disposition | Alternative and hold |
|---|---|---|
| OD-1 | Approve UTC fixture read in `kitchen-settlement.ts:75–81` after confirming mismatch. Preserve `400 SERVICE_CHARGE_INELIGIBLE` and `409 CONFLICT`. | If the diagnosis fails, hold the fixture edit and investigate actual versions. Never weaken either refusal. |
| OD-2 | After Ops verifies supervision, authorize bounded disposable local Docker PG18 concurrency runs for 019 T070, 020 SC-010, 022 T034, 002's 14 cases and 021 handover races. | Defer runs and keep proof open. Other races require their own applicable authorization. |
| OD-3 | Sequence 023 then 024 after 019–022. | Permit isolated parallel authoring with separate worktrees and one writer per shared integration path. Retain serial merge and retest. |
| OD-4 | Land the baseline modifier-price privacy strip in `src/lib/pos/restaurant-kitchen.ts` as an early standalone PR before 019 and 022. | Alternatively assign it to 022. Record a single writer and landing point. Block closure while prices remain exposed. |

The PM records dated decisions and attribution here before affected execution. Escalate any change to product behavior before revising the plan.

## User Scenarios & Testing

### User Story 1 - Protect existing service (Priority: P1)

**US1 · Why this priority** A cashier needs reliable kitchen delivery, private tickets and trustworthy settlement before new features roll out.

**Independent Test** Send a priced modifier, recover a dropped notification, print twice and reconcile an ordinary split.

**Acceptance Scenarios**

1. **Given** a priced choice, **When** the kitchen reads or prints it, **Then** the preparation label survives and the price is absent.
2. **Given** two conflicting register settings, **When** a lead checks payment methods, **Then** the conflict is reported and no historical value is silently discarded.
3. **Given** two locale sessions, **When** each opens the landing page and register, **Then** language and direction stay independent.

### User Story 2 - Recover service charges (Priority: P1)

**US2 · Why this priority** A cashier must settle, remove or refund a charge without changing the food tax or paying it twice.

**Independent Test** Use a 10% policy on KWD 10.000 net food and compare accepted bill, receipt, return and accounts.

**Acceptance Scenarios**

1. **Given** an eligible unpaid unsplit bill, **When** an authorized cashier removes KWD 1.000 with a reason then adds food, **Then** service remains zero and one removal is attributable.
2. **Given** a takeaway order, **When** a fresh request tries to charge service, **Then** it is ineligible while a stale bill requires refresh.
3. **Given** a valid invoice missing the historical posting, **When** an eligible return completes, **Then** the stored entitlement is honored and the accountant sees one exception.

### User Story 3 - Preserve direct delivery terms (Priority: P1)

**US3 · Why this priority** Cashiers and dispatchers need one delivery promise despite closing time, exceptions and outages.

**Independent Test** Quote the same basket on both sales screens, reconnect twice and dispatch after cutoff.

**Acceptance Scenarios**

1. **Given** a 22:00 close, **When** staff attempt a new commitment at 21:30, **Then** it is refused absent an authorized exception.
2. **Given** a delivery accepted at 21:29, **When** the driver leaves after cutoff, **Then** the agreed fee survives and appears once.
3. **Given** an offline draft at a never-configured branch, **When** confirmation succeeds but the response is lost, **Then** recovery finds the single order and original kitchen send.

### User Story 4 - Hand over one confirmed order (Priority: P1)

**US4 · Why this priority** Guests need a private reliable signal. Cashiers and kitchen staff need one record of who handed over the order.

**Independent Test** Pair one browser, ready two batches, add an item, revoke a cashier grant and race two authorized handovers.

**Acceptance Scenarios**

1. **Given** a displayed Ready order, **When** a saved unsent item is added, **Then** the full number returns to Preparing until all remaining work qualifies.
2. **Given** an authorized pickup and final kitchen service, **When** both finish together, **Then** one actor and coverage survive and the number disappears.
3. **Given** a revoked cashier permission, **When** the same user retries pickup, **Then** access is denied even for the old request.

### User Story 5 - Enable kitchen stations safely (Priority: P1)

**US5 · Why this priority** Chefs need the right portions and corrections. The cashier must be able to pay without a second send.

**Independent Test** Route a mixed meal, serve one part, correct another and compare direct payment with payment after sending.

**Acceptance Scenarios**

1. **Given** active item, category and unmapped choices, **When** staff send them, **Then** each arrives at one destination and General fallback is visible to staff.
2. **Given** one station has departed, **When** another remains active, **Then** only the correct portions and progress remain on each board.
3. **Given** one confirmed delivery and one uncertain delivery, **When** the register reconnects, **Then** neither is resent until non-receipt is established for the latter.

### User Story 6 - Record platform orders (Priority: P2)

**US6 · Why this priority** A cashier needs to issue a platform-paid invoice while managers reconcile what the platform owes.

**Independent Test** Save one manual platform reference twice, send, confirm collection and record a partial platform refund.

**Acceptance Scenarios**

1. **Given** a cancelled external reference, **When** another register enters it in the same branch and platform, **Then** it opens the existing record without a new order.
2. **Given** KWD 10.000 eligible food and 20% commission, **When** the cashier confirms platform collection, **Then** gross entitlement is KWD 10.000 before any tax and estimated commission is KWD 2.000 only in authorized reporting.
3. **Given** a lost save response, **When** connectivity returns, **Then** the cashier recovers the outcome without recording a new offline trade.

### User Story 7 - Approve table requests (Priority: P2)

**US7 · Why this priority** Guests need private phone ordering. Staff retain control of the bill, preparation and collection.

**Independent Test** Use two guests and one held staff line at a single open table. Approve one request and withdraw the other.

**Acceptance Scenarios**

1. **Given** an increased quoted item price, **When** staff attempt approval, **Then** the guest must reconfirm before a fresh staff decision.
2. **Given** a confirmed request and unsent staff food, **When** an authorized reviewer approves, **Then** only the approved portions reach the kitchen and one shared bill remains.
3. **Given** a ten-minute-old unanswered request or an old seating, **When** staff attempt approval, **Then** the request cannot change a bill or send food.

### User Story 8 - Prove the integrated journey (Priority: P1)

**US8 · Why this priority** Restaurant leads need evidence that the entire shift works across channels before accepting Phase 5.

**Independent Test** Independently replay the six journeys against the integrated revision and balance the shift.

**Acceptance Scenarios**

1. **Given** two companies and scoped staff, **When** each role attempts permitted and denied actions, **Then** only authorized company and branch records change.
2. **Given** a completed shift with retries, returns and voids, **When** the manager compares receipts, stock, drawer and accounts, **Then** all differences are explained by approved commercial rules and unexplained differences are zero.
3. **Given** a missing device sample or skipped case, **When** QA prepares the decision, **Then** the gap remains visible and the affected result stays open.

### Edge Cases

- An absent historical charge remains absent. A positive header without valid commercial lines requires investigation. Missing ledger evidence alone cannot block a valid return.
- At midnight, breaks, adjoining hours and overnight openings use the effective continuous interval. An unknown previous fee requires review even when the new fee is zero.
- A lost response never grants authority. On stale permissions, uncertain preparation, expired access or failed mandatory audit, suppress protected results and show a safe recovery path.
- A cancelled external reference stays reserved. A copied QR may submit during an open period but cannot inspect another guest's history. Reopening cannot revive a prior request.
- A printer interruption leaves delivery uncertain. A new batch after pickup can qualify again. Concurrent withdrawal and approval have exactly one winner.

## Requirements

### Functional Requirements

#### US1 · Protect existing service

- **FR-001** Keep preparation content and allowed labels on kitchen lists, detail, correction, recovery and print surfaces. Exclude all prices, including modifier prices, private contacts and tender details.
- **FR-002** Preserve independent language selection and landing behavior across sessions, physical print and copy behavior, ordinary split settlement, manager resplit, offline recovery and actual shift close.
- **FR-003** Inventory and report duplicate payment methods by tenant and profile read-only. Retain #349 (POS React keys) UI protection and preserve all accounts, return eligibility, defaults and ordering without schema or data changes.

#### US2 · Recover service charges

- **FR-004** Allow eligible company settings administrators to configure one default-off restaurant rate across branches, greater than zero through 100% with at most two decimal places when enabled. Audit each change.
- **FR-005** Apply service only to dine-in merchandise and accepted modifiers after discount, excluding both tax forms, tips, fees, free value and gift-card issuance. Round once on the bill. Do not tax service.
- **FR-006** Allow permitted owners, managers and cashiers by default to remove service once on an entirely unpaid unsplit bill with a trimmed 1–500 character reason. Preserve removal across additions and audit the original actor and amount once.
- **FR-007** Save authorized offline removals durably or tell the cashier they were not saved. Recheck authority and version on reconnect. Preserve server state and show recovery when a conflict occurs.
- **FR-008** Distinguish an ineligible current order from a stale bill. Conserve service across splits and linked returns, releasing the exact residual on full return. Exclude service from commissions, stock and preparation.
- **FR-009** Classify service separately within existing sales revenue. Honor valid stored returns with missing posting evidence and expose one accountant exception. Refuse inconsistent commercial evidence.

#### US3 · Preserve direct delivery terms

- **FR-010** Restrict automatic delivery policy to opted-in direct delivery branches. Evaluate active named areas, minima and free thresholds after discount using catalogue amounts including included tax. Keep one final fee. Only governed acceptance requires nonblank `deliveryAddress` (maximum 500 characters) and `deliveryPhone` (`varchar(50)` storage, 20-character application limit). Keep both optional on opted-out and never-configured manual branches, validate supplied values and leave both absent on platform orders. Test absent manual details against governed refusals both online and on reconnect. See `020/spec.md:439,814-823`, `020/plan.md:167`, `acceptance.ts:49` and `decision.ts:470-488,535-537`.
- **FR-011** Apply branch-local calendars, dated replacements, continuous periods and a 30-minute cutoff. Preserve previously accepted and historical terms through dispatch, completion, splits and returns.
- **FR-012** Require effective exception authority and a reason for each approved deviation including a separate minimum waiver. Record all deviations together once or refuse without side effects.
- **FR-013** Keep all new offline direct deliveries as local drafts even without policy. Review unknown or changed terms, revalidate at confirmation and commit acceptance and one automatic kitchen send together. Recover the original result on retry.

#### US4 · Hand over one confirmed order

- **FR-014** Permit authorized branch display administration, default disabled with takeaway selected. Publish only eligible confirmed work on an authorized kitchen-screen branch, including unpaid work. Show only the strict full public number and preparation state.
- **FR-015** Require whole-order readiness across all remaining work. Blink throughout Ready and sound once per genuine transition per audio-enabled browser. Keep initial load, administrative changes and recovery silent.
- **FR-016** Warn during interruption, clear on confirmed denial or after 30 seconds without confirmation, and restore only current authorized evidence. Withhold uncertain work.
- **FR-017** Require current pickup authority on every attempt including replay. Show the authoritative outstanding amount and require payment verification while preserving authorized credit.
- **FR-018** Record one final cashier or kitchen handover with immutable actor, time and exact preparation coverage. Preserve preparation history and later legitimate batches. Roll back if required audit fails.
- **FR-019** Hide cancelled, voided and fully returned work. Restore only eligible replacements. Preserve attributable remaining goods on partial returns. Withhold ambiguous evidence.

#### US5 · Enable kitchen stations safely

- **FR-020** Prevent activation until board isolation and payment lifecycles pass. When enabled, route once by active item override, direct category then permanent General with warning. Prevent deactivation with outstanding work.
- **FR-021** Scope boards, history, actions and paging to authorized branch and station selections. Preserve legacy General, independent progress and departure, accurate combined status and staff warnings. Reject invalid selections.
- **FR-022** Return corrections to original stations for acknowledgment with reasons and effective authority. Require management for whole submitted cancellations. Preserve existing payment, split, return and void consequences.
- **FR-023** Direct payment, send then pay and linked completion must dispatch eligible new work once, retain existing destinations and roll back all effects on mismatch or failure.
- **FR-024** Keep independent delivery and original-print evidence per station. Recover only confirmed non-receipts once. Mark each subsequent print COPY and never infer delivery from a print attempt.

#### US6 · Record platform orders

- **FR-025** Restrict platform setup and branch rates to owners, entry to eligible owners, managers and cashiers and commercial reporting to authorized owners and managers. Retain the full unique external reference permanently.
- **FR-026** Require price-change authority for actual overrides. Apply only restaurant-funded discounts and ordinary tax. Exclude restaurant service, direct delivery policy, platform fee and rider tip. Protect platform identity from guest displays.
- **FR-027** Require an authorized seller to confirm platform collection explicitly, even for a zero-value order, before issuing one unsplit invoice. Recognize the full clearing receivable when posting applies. Never create local payment or cash movement. Report the captured rate estimate separately.
- **FR-028** Enforce cancellation by submission history and eligible owner or manager authority for a platform-confirmed refund or erroneous-invoice void after invoicing. Preserve actual waste, proportional estimate reversal, original entitlements and source accounting.
- **FR-029** Keep platform actions online, recover committed outcomes and leave ordinary offline trade available. Limit kitchen and receipt content to the approved views.

#### US7 · Approve table requests

- **FR-030** Let authorized owners and managers publish branch selections, issue, print, revoke and replace table references. Require an explicit staff opening for submission. Scanning grants no access to other requests.
- **FR-031** Allow an anonymous holder to submit within the published limits. Require human review of the whole request with a refusal option. Permit withdrawal only by its guest before approval.
- **FR-032** Use existing dine-in prices, tax and service including prior removal. Show the quote and require fresh guest confirmation of every increase even if other decreases offset it. Confirmation alone never approves.
- **FR-033** Require current authorized review, company scope for first assignment and one eligible open table bill. Append and send only approved portions together once. Protect split and payment attempts.
- **FR-034** Keep private progress guest-specific. Collect only through ordinary authorized staff checkout. Preserve split, correction, void and return rules. Charge no QR fee.
- **FR-035** Enforce online submission and approval, original ten-minute expiry, seating turnover and QR-only inactivity expiry. Preserve ordinary offline operation and all existing financial state on expiry. Apply the PM reset rule above to every committed, authorized staff write on the table, active QR opening, QR requests or open bill. Read-only, failed, unauthorized and guest operations never extend the cutoff. Test just before expiry and exactly at expiry, explicit extension, read-only views, failed and unauthorized staff operations and guest traffic. Preserve the original ten-minute request deadline.

#### US8 · Prove the integrated journey

- **FR-036** Revalidate effective roles, company, branch and related records for every operation and replay. Refuse unauthorized access without disclosure or mutation.
- **FR-037** Reconcile exact currency totals, refunds by original tender, shift cash, inventory, sales, reversals and posting across all channels. Count retained cash once and post at most once, exactly once when automatic posting applies.
- **FR-038** Support Arabic right-to-left and English left-to-right, Latin digits, Gregorian dates and tenant time preferences. Keep tables intact, controls accessible and page width contained.
- **FR-039** Require traceable evidence for each station and integrated journey. Keep failed, blocked, skipped and historical results distinct from verified acceptance.

### Key Entities

- **Company, branch, shift and actor** determine operating authority, policy and drawer ownership.
- **Order, table, item, portion and bill part** connect shared dining, kitchen progress, departures, correction and settlement without duplicating merchandise.
- **Service and delivery terms** preserve accepted calculations, removals, exceptions and original charge evidence through invoicing.
- **Display, readiness cycle and collection** bind a branch, confirmed work and the handing employee.
- **Platform, branch agreement and entitlement** connect a permanent external reference to its invoice, estimate, reversals and waste.
- **QR publication, seating period, guest, request and quote** separate public menu access from private history, human decisions and resulting kitchen work.
- **Invoice, return, tender and accounting evidence** explain every retained amount and reversal.

## Success Criteria

### Measurable Outcomes

These are closure minima. Every additional criterion in the six source specifications still applies. Count distinct qualifying cases within each measure and retain denominators separately.

#### US1 · Protect existing service

- **SC-001** All 14 baseline contention cases preserve one intended outcome. Connected kitchen delivery takes at most 2 seconds in every required language and width, with zero exposed prices. Add normal connected Arabic and English 820 px cases to `e2e/tests/ui-workflows/09-order-to-kitchen.spec.ts` for 8/8 connected cells at `KITCHEN_E2E_DELIVERY_MS=2000`. Run lost notification (20,000 ms) and late-commit recovery (60,000 ms) in separate suites with independent assertions and denominators. P3 applies only to the desktop 1440 px (`xl`) touch-target relaxation. Both Arabic and English 1440 px cells remain mandatory for layout, functionality and timing.
- **SC-002** All 12 thermal document combinations and physical iPad checks have outcomes. All 15 split criteria pass. Zero cross-session locale leakage or static landing regressions. Every payment-method conflict appears in the read-only audit with original values preserved.

#### US2 · Recover service charges

- **SC-003** At least 60 distinct bills, 30 split cases, 20 returns and 20 posting cases reconcile to zero minor-unit difference. All seven service races preserve one effect.
- **SC-004** At least 20 offline cash, 20 removal, 20 offline removal and 12 missing-posting scenarios meet the service rules. All 64 browser cases pass with zero skips.

#### US3 · Preserve direct delivery terms

- **SC-005** Correct decisions in at least 60 coverage, 80 time-boundary, 60 six-currency money and 30 paired POS/Orders cases. At least 30 refusals have zero effects. Quotation p95 ≤500 ms for 100 areas and 365 exceptions.
- **SC-006** At least 20 post-cutoff dispatches or completions, 20 legacy orders, 30 financial cases, 20 competing operations, 25 reconnect cases and 20 exceptions reconcile. All five roles honor current access. Retain all six two-writer cases including first policy creation in `src/app/api/__tests__/restaurant-delivery-lock-order.pg.test.ts`. Add a PG18 regression for 020 SC-010 with three simultaneous business transactions on independent connections at a barrier, one policy configuration writer, one new delivery acceptance writer and one existing-order writer. Observe real lock waits, coherent winner state, bounded completion, zero deadlocks and no duplicate effects. Report executed two-writer and three-writer counts separately.
- **SC-007** At least 9 of 10 cashiers enter an eligible order within 45 seconds, explain refusal and identify sent status. A manager sets two areas, a week and one closure unaided within five minutes.

#### US4 · Hand over one confirmed order

- **SC-008** Across 100 multi-batch orders and 100 recovery observations, zero premature, duplicate or unauthorized numbers and zero extra handovers or sounds. All 15 type selections work.
- **SC-009** 95% of ordinary display changes appear within 3 seconds and 99% within 5. Clear within 30 seconds of lost confirmation and recover within 10 seconds of restored access. At least 9 of 10 viewers identify status within 5 seconds at 3 metres.

#### US5 · Enable kitchen stations safely

- **SC-010** 100 sends, 60 mixed orders, 30 routing, 30 preparation, 30 correction and 20 configuration cases have zero lost, duplicate, misdirected or leaked portions. All five board regressions pass before activation.
- **SC-011** 20 lifecycle, 60 financial parity, 20 return/void, 30 offline batches and 100 print observations across four modes yield zero discrepancies, duplicate originals or resends to confirmed recipients.

#### US6 · Record platform orders

- **SC-012** 60 orders across two platforms and two branches and 30 retry cases retain unique identity. At least 9 of 10 trained cashiers send three items unaided within 60 seconds.
- **SC-013** At least 40 monetary examples, 20 settlements/returns and 20 correction cases reconcile with zero cash change, over-reversal or unauthorized commission disclosure.

#### US7 · Approve table requests

- **SC-014** At least 19 of 20 first-time guests submit two items with a modifier within 90 seconds. With 100 simultaneous guests 95% of menus are usable within 3 seconds. At least 95% of submissions reach the inbox within 5 seconds and approved work reaches kitchen output within 5 seconds.
- **SC-015** 60 paired bills, 30 contention cases, 20 mixed kitchen cases, 20 financial lifecycle cases and 20 outages show zero unrelated sends, duplicate effects, expired approvals or money differences. Twenty guests on shared Wi-Fi can use their independent allowances.

#### US8 · Prove the integrated journey

- **SC-016** Across two companies with at least two branches each, all eight role perspectives and six journeys have documented allowed and denied outcomes. Zero unauthorized disclosures, unexplained balance differences or lost evidence.
- **SC-017** Every changed screen passes all eight language/width combinations with no horizontal page scroll, complete table columns and targets at least 44 × 44 px below 1024 px.
- **SC-018** All six station acceptance sets, 21 existing journey records, six new station records and three handoffs reconcile to the integrated revision. Zero unaccounted, skipped or failed mandatory cases at signoff.

## Assumptions

- Staff have effective restaurant and branch access for their assigned duties. Dispatcher denotes an authorized operational perspective. A display and a QR guest hold separate limited identities.
- Platform delivery is a delivery channel and QR table ordering is dine-in provenance. Neither creates an additional general service type.
- Six Gulf currencies use tenant settings and exact half-up minor-unit rounding. Examples use KWD. QA uses synthetic companies, approved isolated equipment and independent participants.
- The [plan](plan.md) sequences recovery and verification. The [ledger](audit-baseline.md) records evidence available at the cutoff. No production action follows from this specification.
