# Feature Specification: Phase 6 Inventory & Customers end-to-end closure

**Feature Branch**: `docs/inventory-phase6-e2e-specs`  
**Created**: 2026-12-23  
**Status: Owner decisions recorded (2026-12-26); analysis refresh and external execution gates remain open.**
**Input**: Recover unit and customer work, complete stations 6.1–6.8, then reconcile shared operations, bilingual journeys and handoff in Track 9.

Walid approved all eight Phase 6 cards on 2026-12-26. The non-default choices are 031 D2 Option 2, 029 Q7 Shortage Option 2, and 029 Salon Interruption Option 3. Rerun `/speckit-analyze` before 031 T011–T034 for D2 Option 2. Refresh `/speckit-plan`, `/speckit-tasks`, and `/speckit-analyze` before implementing 029’s two non-default choices. 018 T067 remains frozen at owner gate G3; dependency, review and QA gates still apply.

The business needs one answer to three questions at every counter. What can I promise, what did it cost, and what does this customer owe? The eight existing specifications retain their detailed acceptance rules. This specification connects them and defines the evidence needed to claim closure.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - US1 Recover reliable units and finish 6.1-B (Priority: P1)

As a buyer and cashier, I want a carton to represent the same accepted quantity at receipt, sale and reversal even after a catalogue edit.

**Why this priority**: Every later quantity and cost depends on a reliable physical balance.

**Independent Test**: Receive and bill a purchase in parts, compete for the last units, then lay away, fulfil and reverse a separate sale. Compare the documents, stock and buyer statement independently.

**Acceptance Scenarios**:

1. **Given** one last carton, **When** two receivers claim it, **Then** exactly one receives 24 pcs worth 6.000 KWD and the other sees over-receipt. **Given** the last 144 pcs accepted, **When** two invoices compete, **Then** only one bills 36.000 KWD, leaving 240 pcs and 60.000 KWD billed overall.
2. **Given** 30 pcs with 24 held, **When** a different customer requests 7 pcs for 2.450 KWD, **Then** refuse without change. **When** they buy 6 pcs for 2.100 KWD, **Then** charge 1.500 KWD cost and leave 24 held and 24 on hand. Resuming the same hold must separately prove its own entitlement exactly once under the approved format.
3. **Given** 72 pcs, **When** two cartons of 24 enter layaway, **Then** record 48 pcs demand, 72 on hand, 0 reserved, 16.800 KWD total, 1.680 KWD deposit and 15.120 KWD remaining before completion.
4. **Given** that layaway and a factor change from 24 to 20, **When** completed, **Then** issue 48 pcs at 12.000 KWD cost and leave 24. With only 47 available refuse the whole completion. A separate legacy four-piece layaway retains its four base units.
5. **Given** an order reserving 72 pcs, **When** one invoiced carton is voided, **Then** restore 24 pcs and 7.800 KWD cost to the correct source. In the accounting-enabled case require receivables before void of 8.400 KWD debit, 0.000 credit, one entry, and after void 8.400 debit, 8.400 credit, two entries.
6. **Given** decision 181 stock, **When** an owner inspects on hand, reserved and available, **Then** show 30/26/4 and 40/27/13 by warehouse, 70/53/17 combined. The separate serialized example shows 15/14/1.

### User Story 2 - US2 Protect customer capacity and settle safely in 6.8 (Priority: P1)

As a credit manager, I need company-wide exposure, private reasons and reliable policy enforcement across counters, workshops, vehicles and offline devices.

**Why this priority**: A duplicate commitment or leaked reason harms a customer immediately. The standalone controls can be verified before combined stock acceptance.

**Independent Test**: Use two branches and an unrelated company. Confirm an order, invoice part, retry, block the buyer, collect and inspect both the cashier view and restricted history.

**Acceptance Scenarios**:

1. **Given** a 100.000 KWD limit, 60.000 debt and 10.000 reserved offline, **When** two branches each request 30.000 credit, **Then** one reaches equality and one is refused. Replacing the winning commitment with debt consumes no extra capacity.
2. **Given** a credit-only block, **When** a cashier collects full payment, **Then** allow eligible paid trade. A full block stops even a new cash sale or booking. Both preserve collections, eligible refunds and returns without lifting the block.
3. **Given** a manager changes policy with a private reason, **When** a cashier searches by tag, **Then** show status, limit, total debt, available credit and the approved public reason where applicable. Hide private reasons and other branches’ invoice details. **When** previewing payment on a 15.000 KWD basket with 3.000 available credit, show 12.000 required and 12.000 still to collect. After entering 5.000 cash, show 7.000 still to collect. Keep wallet funds and customer advances separate. Tag assignment leaves price, loyalty and access unchanged. Ordinary edits and imports cannot change policy.
4. **Given** a valid allowance and completed sale before block notice, **When** the device reconnects twice, **Then** honor once, alert once and hold unfinished affected work for review. Reject a changed request under the same identity.
5. **Given** an authorized vehicle collection under confirmed terms, **When** money received exceeds the applied share, **Then** send excess to advances and leave only unpaid price as debt. An unauthorized branch or unverified transfer leaves every balance unchanged.

### User Story 3 - US3 Explain every stock movement in 6.2 (Priority: P1)

As a stock controller, I need a running balance and an explanation for valuation differences.

**Why this priority**: Traceable movements are prerequisites for lot, waste and cost evidence.

**Independent Test**: Open a warehouse, receive a carton, investigate its cost and reverse the receipt under existing deletion rules.

**Acceptance Scenarios**:

1. **Given** 24 pcs bought for 10.000 KWD, **When** carrying value is 24 × 0.417 = 10.008 KWD, **Then** debit inventory and credit 5910 by 0.008 KWD, keeping the supplier amount 10.000 KWD. Reverse the pair once on full compensation.
2. **Given** earlier history and a new opening, **When** an eligible purchase is deleted, **Then** retain its number, original movement and compensation in order. Older running balances stay unavailable. A missing required rounding account refuses the entire posting.
3. **Given** 3 pcs available, **When** a user without negative-stock authority attempts to issue 5, **Then** refuse without a movement. With the applicable permission, record all 5 and show −2 on hand.

### User Story 4 - US4 Pick eligible lots in 6.3 (Priority: P2)

As a supermarket operator, I want the earliest eligible expiry first and a trace of overrides.

**Why this priority**: Reliable selection requires authoritative stock movements.

**Independent Test**: Receive two dated lots and sell across local midnight with legacy stock present.

**Acceptance Scenarios**:

1. **Given** a lot expiring today, **When** selected today, **Then** permit it. From the next local day refuse it even on override. Refuse any new identified lot without expiry.
2. **Given** two eligible lots, **When** an authorized cashier chooses the later one, **Then** retain the choice and restore that lot on eligible reversal. Otherwise pick earliest first. After eligible known lots run out, show an unknown-batch warning and permit legacy stock without acknowledgement.

### User Story 5 - US5 Record loss once in 6.4 (Priority: P2)

As a kitchen lead, I want actual loss separated from unprepared cancellations.

**Why this priority**: A lot and its movement must be identifiable before disposal.

**Independent Test**: Void one prepared and one unprepared portion, then correct a separate manual loss.

**Acceptance Scenarios**:

1. **Given** ingredients already consumed, **When** a prepared portion is discarded, **Then** classify its cost once under 5500 without a second issue. Never-prepared portions create no waste.
2. **Given** an erroneous standalone loss, **When** corrected, **Then** retain original, full reversal and replacement. Only authorized report viewers can read measured cost.

### User Story 6 - US6 Reconcile first-in, first-out costs in 6.5 (Priority: P2)

As an accountant, I want historical margins preserved while late costs become explainable.

**Why this priority**: Cost layers require settled movement, lot and waste rules.

**Independent Test**: Activate on opening stock, issue across two layers, receive late stock and return an eligible unit.

**Acceptance Scenarios**:

1. **Given** a provisional deficit cost, **When** actual cost arrives, **Then** post the signed difference against that sale in the current open period. Show monetary rounding separately as “rounding differences settlement” in cost of sales.
2. **Given** a saleable customer return, **When** restocked, **Then** restore original cost at the front and restore original lot while physical picking still follows expiry. Refuse supplier returns against consumed quantities.

### User Story 7 - US7 Produce and consume materials once in 6.6 (Priority: P2)

As a production manager or technician, I need actual use distinguished from reservations and charges.

**Why this priority**: Finished goods and services depend on traceable cost and loss.

**Independent Test**: Approve a run and separately confirm, complete and refund an appointment.

**Acceptance Scenarios**:

1. **Given** one warehouse and a ready-stock item, **When** a run is approved, **Then** issue all inputs and receive good output together. Allocate actual material cost over good yield. Selling it issues finished goods only. Refuse reversal after any output is unavailable.
2. **Given** an appointment with insufficient eligible materials, **When** confirmed, **Then** reserve only available stock and record a pending shortage deficit alert for manager replenishment before execution (Q7 Shortage Option 2). Authorised direct salon cancellation through `arrived` releases 100% of the hold by default; log actual waste later via 027 (Salon Interruption Option 3). Completion requires eligible physical supply and issues actual use once, with reasons for changes and no automatic extra charge. The first eligible linked quantity refund resolves disposition once: restore only recovered material and reclassify unrecovered cost from 5100 to 5500 (Q8 Partial Refund Option 1).

### User Story 8 - US8 Sell and exchange priced variants in 6.7 (Priority: P2)

As a retailer, I want each size to keep its own stock and accepted price.

**Why this priority**: Price evidence and exchange costs require stable unit and return rules.

**Independent Test**: Group existing goods, publish competing prices, scan and exchange.

**Acceptance Scenarios**:

1. **Given** equally specific channel, branch and delivery prices of 3.500, 3.000 and 3.250 KWD, **When** two eligible units are added, **Then** charge 7.000 KWD. A new publication affects new lines only.
2. **Given** a general scan, **When** choosing a member, **Then** show each price and availability. An exact scan selects that member. Exchanging M bought for 5.000 KWD for L now at 6.000 KWD collects 1.000 KWD with both tax and commission histories.
3. **Given** a proposed price below cost, **When** an unauthorized clerk attempts publication, **Then** keep the current list. An authorized publisher must see the loss warning and record a clearance reason before release.

### User Story 9 - US9 Verify integrated journeys and hand off Track 9 (Priority: P3)

As a branch trainer, I need to reproduce the same sale, balances and refusals in Arabic and English.

**Why this priority**: This is the final mandatory release check after all contributing stations.

**Independent Test**: Follow the Arabic instructions from purchase through sale and reversal and compare both languages, stock reports, statements and printed totals.

**Acceptance Scenarios**:

1. **Given** equivalent packaging, **When** the cashier completes the example in either direction at each width, **Then** show 29 pcs and 9.550 KWD consistently with accessible controls and all columns reachable.
2. **Given** a tagged buyer with sufficient credit, no debt and a separate 1.000 KWD refundable deposit, **When** staff receive a lot, invoice an order in two parts, accept a saleable return on account, collect and retry, **Then** both languages, the printed documents and the reports must match the balances below. The trainer must also be able to locate each release hold.

   Start with zero stock. Receive one untaxed carton of 24 pcs at 0.250 KWD each. Confirm four pieces of that variant at the accepted branch price of 2.000 KWD each before 5% sales tax. Each two-piece invoice adds 4.000 net plus 0.200 tax. The one-piece return reverses 2.000 net plus 0.100 tax and restores 0.250 of original cost. Round each line half-up to three decimals. All money columns show cumulative KWD balances for this purchase and sale. The deposit stays separate and unchanged throughout.

   | Completed step | Lot pcs | Stock value | Cost of sales | Sales tax | Credit held | Receivable | Cash collected |
   | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
   | Purchase | 24 | 6.000 | 0.000 | 0.000 | 0.000 | 0.000 | 0.000 |
   | Confirm order | 24 | 6.000 | 0.000 | 0.000 | 8.400 | 0.000 | 0.000 |
   | Invoice first two | 22 | 5.500 | 0.500 | 0.200 | 4.200 | 4.200 | 0.000 |
   | Invoice last two | 20 | 5.000 | 1.000 | 0.400 | 0.000 | 8.400 | 0.000 |
   | Return one to the original lot | 21 | 5.250 | 0.750 | 0.300 | 0.000 | 6.300 | 0.000 |
   | Collect in an open shift | 21 | 5.250 | 0.750 | 0.300 | 0.000 | 0.000 | 6.300 |
   | Retry the return and collection | 21 | 5.250 | 0.750 | 0.300 | 0.000 | 0.000 | 6.300 |

   Require one return, one payment and no additional stock, tax, cost or statement entry on retry.

### Edge Cases

- Cross-company identifiers, revoked branch access and conflicting retries must disclose no protected information and leave no partial effect.
- A legacy line with no unit evidence keeps historical meaning. An incomplete new snapshot is refused. Duplicate item lines retain distinct return rights.
- Empty results explain that no match exists. Pending work prevents duplicate submission. A refusal preserves entered values and offers the permitted next action.
- A zero limit prevents new debt. An unset limit permits ordinary credit. Neither cancels a block. Late payment reversal can raise exposure without allowing additional credit.
- A simultaneous close, account change or expiry boundary must yield one consistent ordering or a complete refusal. Never rewrite a closed period.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001** Cashiers MUST see accepted units, conversion, quantity, charge and base demand through purchase, sale, print, offline replay and return.
- **FR-002** Receivers MUST reject excess receipt or billing and allocate exact accepted value once across partial invoices.
- **FR-003** Staff MUST see scoped physical availability net of competing holds, serials and commitments without counting the current entitlement twice.
- **FR-004** Layaways MUST preserve terms and original conversion through completion and refuse insufficient physical stock.
- **FR-005** Order invoicing and void MUST preserve separate source lines, released quantities, original cost and required receivable postings.
- **FR-006** Credit managers MUST see company debt, outstanding commitments and offline allowances counted once, separate from store credit.
- **FR-007** Changes to limits or blocks MUST require an authorized manager, a recorded reason and retained history. Cashier search MUST show the permitted company summary without private details. Payment preview MUST show the total required payment and remaining amount to collect after validated coverage, keep wallet and customer advances separate, and recheck amounts at submission.
- **FR-008** Customer blocks MUST distinguish paid trade from new debt and preserve authorized settlement and refund rights.
- **FR-009** Offline reconciliation MUST distinguish completed covered sales from unfinished orders at notice and prevent duplicate alerts or charges.
- **FR-010** Tags MUST support classification and search without changing commercial terms or privileges.
- **FR-011** Vehicle collections MUST distinguish received, applied and excess money and require authorized branch and verified tender.
- **FR-012** Controllers MUST be able to trace openings, transfers, counts, reversals and deleted purchases without fabricated earlier balances.
- **FR-013** Stock decrements MUST respect existing negative-stock authority and record the full authorized effect without clipping.
- **FR-014** Every nonzero physical valuation difference MUST balance inventory against 5910 exactly once regardless of ordinary posting preferences. Missing required accounts MUST stop the operation.
- **FR-015** Lot users MUST record expiry, observe the tenant-local boundary and retain authorized selection and restoration history.
- **FR-016** Cashiers MUST receive a visible warning for last-resort unknown legacy stock without a deadline or extra confirmation.
- **FR-017** Staff MUST distinguish loss from unprepared cancellation and charge ordinary waste to 5500 once.
- **FR-018** Standalone corrections MUST retain linked full reversals and replacements. Measured costs MUST stay restricted to report-authorized viewers.
- **FR-019** Accountants MUST trace warehouse and item costs from activation through issue, deficit, settlement and return without repricing history.
- **FR-020** Monetary corrections MUST remain separate from physical rounding. Supplier returns MUST respect remaining original layers.
- **FR-021** Production MUST use one consumption method per item and one atomic warehouse run with full eligible reversal only.
- **FR-022** Service teams MUST reserve only eligible available stock on confirmation, alert managers to any pending deficit before execution, release all held materials by default on direct salon cancellation through `arrived` (manual waste later via 027), consume once at completion subject to physical availability, and resolve recovery once without double deduction.
- **FR-023** Retailers MUST group existing products without pooling stock and resolve member and general scans unambiguously.
- **FR-024** Only authorized publishers MUST release scoped prices with recorded below-cost clearance. Existing accepted prices MUST survive publication.
- **FR-025** Exchanges MUST preserve original and replacement terms, tax and commission and settle only the difference.
- **FR-026** Each operation MUST enforce company, branch and role boundaries on initial use and replay. Conflicts MUST leave balances unchanged.
- **FR-027** All monetary outcomes MUST reconcile per line to currency precision, open-shift cash kept, advances, refundable tender and applicable posting policy.
- **FR-028** Every changed screen MUST work in Arabic and English with Latin digits, Gregorian dates, tenant clock and zone, and three decimals for KWD.
- **FR-029** Trainers MUST be able to follow Arabic journeys for all eight stations across applicable activities and distinguish draft, verified and blocked outcomes.
- **FR-030** Release owners MUST reconcile every upstream obligation, shared change and outstanding decision before declaring integrated closure.

### Key Entities

- **Commercial line and reservation** carry accepted units, source, price, underlying demand, remaining entitlement and cost.
- **Customer, policy event, commitment and tag** connect company exposure, authorized changes, notice, open work and classification.
- **Stock movement, lot and cost layer** link warehouse quantity, sequence, eligibility, original value and corrections.
- **Waste event, production run and service occurrence** identify issued, recovered, discarded and saleable quantities.
- **Variant, price revision and exchange** bind a member, context, original sale, replacement and funding.
- **Journey and closure record** link role, prerequisites, expected result, observed evidence and unresolved gate.

### Preserved Approved Upstream Decisions

| Source | Binding outcome |
| --- | --- |
| 018 | 2026-12-19 Q1 explicit selling price including authorized zero before derived price, Q2 compatible returns at original entitlement, Q3 exact aggregated physical demand, Q4-A whole-piece split allocations, Q5-A prorated alternate receipts, Q6-A successive invoices capped by accepted balance, Q7-B exact inputs for 6.2. Retain barcode, measurement and decision 181 rules. |
| 025 | 2026-12-19 Q1 A opening, Q2 A negative authority, Q3 B compensation, Q7/I02 B dedicated 5910. |
| 026 | Q1 A earliest expiry with permissioned override, Q2 A mandatory date and next-day refusal, Q3 owner legacy fallback. |
| 027 | 2026-12-19 Q1–Q7 include 5500, full correction, kitchen choice and retained expense, shift then branch default warehouse, original warehouse for deficit returns and restricted cost. |
| 028 | 2026-12-19 Q1–Q4 preserve current-period true-up, front restock, remaining original supplier entitlement and separate monetary settlement. |
| 029 | 2026-12-19 6.6-Q1–Q8 preserve item method, one approval, actual yield, single warehouse, full recovery, reasoned defaults, confirmation hold and recovery-only returns. Follow-up cards approved by Walid on 2026-12-26 (Q7 Shortage Option 2, Q8 Partial Refund Option 1, Salon Interruption Option 3). |
| 030 | 2026-12-19 Q1–Q8 preserve independent products, existing identities, scan choice, specificity then channel/branch/order type, exact unit then general unit then base conversion, accepted price, publication authority and exchange difference. Findings C12 and C14 approved by Walid on 2026-12-26 (Option 1 for each). |
| 031 | Owner R3 on 2026-12-14 and 6.8-Q1–Q8 on 2026-12-19 govern exposure, changes, blocks, disclosure, settlement, offline and tags. Retain PM P1–P4 of 2026-12-19 for permissions, notice proof, full remaining commitments and online paid trade. D1/D3 Option 1 and D2 Option 2 (NON-DEFAULT) approved by Walid on 2026-12-26. |

### Session 2026-12-26 — Owner Decisions (8 Phase 6 Cards)

Owner: Walid.

| Card | Approved choice | Binding outcome |
| --- | --- | --- |
| 031 — D1 (Vehicle deposits) | **Option 1** | Accept verified cash/bank down payment inside the same vehicle sale invoice and leave the remaining balance on the buyer’s credit account; require verified cash with an open shift or confirmed bank collection. Financing terms alone never settle debt. |
| 031 — D2 (Interrupted online commitments after full block lift) | **Option 2 (NON-DEFAULT)** | Resume interrupted online commitments automatically after fresh credit/eligibility checks without separate manual review. Offline `6.8-Q7` review remains mandatory. |
| 031 — D3 (Public/display block reasons on cashier screen) | **Option 1** | Allow only `contact_management` and `payment_review`. Never reveal private notes or overdue amounts. |
| 029 — Q7 Shortage (Material shortage at appointment confirmation) | **Option 2 (NON-DEFAULT)** | Confirm the appointment, reserve only available stock, and record a pending shortage deficit alert for manager replenishment before execution (e.g., reserve 40 ml and alert for 60 ml missing). |
| 029 — Q8 Partial Refund (Unrecovered cost reclassification 5100 to 5500) | **Option 1** | Resolve the whole service occurrence’s material disposition once at the first accepted linked quantity refund; do not duplicate reclassification on subsequent refunds. |
| 029 — Salon Interruption (Service stopped after `arrived`) | **Option 3 (NON-DEFAULT)** | Allow direct cancellation after `arrived`, returning 100% of reserved materials to stock by default; log any wasted or consumed portion manually later via 027. |
| 030 — Finding C12 (Mapping edit while price list published) | **Option 1** | Allow unit/factor edits, automatically invalidate affected published price-list rows, and fall back to Q5 pricing for new sales until republication. Preserve already accepted invoices and offline snapshots. |
| 030 — Finding C14 (Exchange correction) | **Option 1** | Correct via a subsequent return or exchange on the replacement item. No atomic paired reversal. |

### Owner Decision Gates & External Blockers

The eight owner cards are closed. These are the remaining pre-execution conditions.

| Gate | Required release evidence |
| --- | --- |
| 018 T067 | Frozen at `Rejected("approval request failed")`. No retry, bypass or new hold format. Owner decision required. Keep dependent evidence open. |
| PM70 | Accounting and payments must prove original posting and reversal independently of physical void. |
| 018 T051 | Owner authorization to prove competing receipts and invoices are handled safely on an isolated throwaway local database before accepting the correction. |
| Layaway cash and outstanding supplier balances | Leads must reconcile outstanding changes with landed protections before altering shared behavior. |
| 031 T001 | Owner-approved by Walid on 2026-12-26. Rerun `/speckit-analyze` before 031 T011–T034 for D2 Option 2. |
| 029 | Owner-approved by Walid on 2026-12-26 (Q7 Shortage Option 2, Q8 Partial Refund Option 1, Salon Interruption Option 3). Refresh `/speckit-plan`, `/speckit-tasks`, and `/speckit-analyze` before implementing 029’s two non-default choices. |
| 030 | Owner-approved by Walid on 2026-12-26 (Findings C12 and C14 Option 1). Confirm with a final `/speckit-analyze` pass before implementation and align offline terms with 006. |
| 019 | Verify actual service-charge separation before affected 029, 030 and full 031 integration. |
| Change order | The PM assigns final sequential schema-change numbers in merge order. Retire the provisional customer number. Respect conditional priority for 019 then 032. |

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001** Both competing purchase cases yield one winner each and exactly 240 pcs and 60.000 KWD overall.
- **SC-002** All US1 availability, layaway, conversion, reversal and statement examples reconcile to the piece and fils with zero duplicate issues.
- **SC-003** Every tested over-limit, unauthorized, duplicate and blocked transaction leaves zero unintended charges, disclosures or stock changes.
- **SC-004** Each eligible offline completion posts once with one required alert. Interrupted online commitments resume automatically after fresh credit/eligibility checks once the full block lifts without separate manual review (D2 Option 2), while all unfinished disconnected offline 6.8-Q7 cases reach their authorized manual review outcome.
- **SC-005** Every authoritative movement reconciles in sequence with zero unexplained difference, including exactly 0.008 KWD on the carton example.
- **SC-006** No expired known lot is issued after its local cutoff. All unknown fallback picks show the warning.
- **SC-007** All tested waste, return, production and service cases reconcile to original quantities and costs with zero duplicate deductions.
- **SC-008** Every tested cost correction can be traced to the original share and period. No consumed supplier share is returned.
- **SC-009** All tested price choices and exchanges preserve original terms and collect or refund exactly the signed difference.
- **SC-010** Each changed screen passes all eight combinations of Arabic RTL and English LTR at 390, 820, 1024 and 1440 px with zero page overflow, targets at least 44 px below 1024 px and phone tables scrolling inside their container with every column. The 29 pcs example totals 9.550 KWD in all eight.
- **SC-011** Trainers can complete one documented journey for each station without undocumented steps. All six activities have applicable coverage.
- **SC-012** All 545 upstream obligations have an evidence reference or explicit blocker. Final closure requires zero open required checks or unauthorized exceptions.

## Assumptions

- Station priority describes delivery risk. Later stories are independently demonstrable on their stated prerequisites. Customer standalone acceptance does not imply integrated release.
- Existing company roles, currency and branch settings apply. Numeric credit examples are illustrative fixtures. Existing station decisions govern other cases.
- This package coordinates existing scope. It authorizes no deployment, purge, schema-change numbering, policy decision or implementation. Future handoff work is separate.
