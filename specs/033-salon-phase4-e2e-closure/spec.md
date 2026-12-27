# Feature Specification: Salon Phase 4 end-to-end closure

**Feature Branch**: docs/salon-phase4-e2e-specs\
**Created**: 2026-12-23\
**Status**: Owner Approved (2026-12-23, owner (card)) — execution gated on applicable PM operational releases.\
**Input**: Close the salon staff journey across 4.1–4.13, preserve accepted behaviour and separate outstanding work from missing proof.

## Verified Baseline Audit Summary

| Class | Finding | Treatment |
|---|---|---|
| A — DONE & MERGED | Mandatory return retry protection, separate cash and advance receivable credits, deposit records and locking checks, salon exclusion from workshop appointments and legacy commissions, corrected baseline language and void feedback | Preserve. Verify in context without rebuilding. |
| A — DONE & MERGED | Location permission and attendance feedback fixes, leave date format, booking lock wait and duplicate busy message, payroll decisions and access inventory | Verify on devices and after integration. Location is required for new punches. Payroll operation remains open. |
| B — LOCAL UNMERGED DRAFTS | Deposit examples and rehearsal plans, partial payroll foundation, excess-credit changes and assertions | Reconcile once with current behaviour. Drafts and previous isolated results cannot certify release. |
| C — CONFIRMED OPEN | Branch alerts, deposit reconciliation and controls, payroll completion, credit cap and mixed gift-card excess, five live usability defects, station checks and final walkthrough | Deliver and verify by story. Keep unobserved results open. |

## User Scenarios & Testing

### User Story 1 - Close the deposit day (US1, Track 1, Priority: P1)

Reception needs to see money awaiting a decision. The cashier needs to reconcile it after a booking moves branches.

**Why this priority**: A hidden liability or misattributed receipt can leave a customer unpaid.\
**Independent Test**: Transfer a funded booking from East to West, compare the two reception views and reconcile East's closing report.

**Acceptance Scenarios**

1. **Given** a held deposit past the start and no arrival, **when** an authorised branch receptionist opens the dashboard, **then** the prompt remains through confirmed absence until resolved. An unrelated branch sees nothing.
2. **Given** a payment link created in East, **when** the booking moves and payment succeeds twice for the same transfer, **then** East has one receipt and West earns only its eventual service income.
3. **Given** a partial return, **when** staff restore its deposit share, **then** that share awaits a single explicit disposition at the collecting branch.

### User Story 2 - Approve one defensible monthly payroll (US2, Track 2, Priority: P1)

A payroll officer reviews attendance, commissions and advances before submission. Employees retrieve their own submitted payslips.

**Why this priority**: A partial run or duplicate settlement changes take-home pay.\
**Independent Test**: Use a synthetic month with a paid statement, unpaid leave, overtime and an advance. Compare review, submission, payslip and eligible reversal.

**Acceptance Scenarios**

1. **Given** an existing live slip and an eligible colleague, **when** the officer creates and retries the month, **then** one draft includes only the colleague and explains the exclusion.
2. **Given** a commission paid separately after review, **when** the officer submits, **then** submission stops until refreshed and the paid amount disappears from payroll.
3. **Given** submitted pay, **when** an employee opens a payslip in either language, **then** it agrees with approved amounts and another employee's document is inaccessible.

### User Story 3 - Settle excess tender correctly (US3, Track 3, Priority: P1)

A cashier applies only needed customer credit. An accountant can trace surplus funds without a negative receivable.

**Why this priority**: Excess tender can consume existing credit or understate liabilities.\
**Independent Test**: Compare customer balances, drawer and journals for two standalone sales before and after retry.

**Acceptance Scenarios**

1. **Given** an eligible legacy single-tender sale with 10.000 due, **when** the cashier offers 15.000 credit with 1.000 cash, **then** 9.000 credit is used and 6.000 remains.
2. **Given** a 10.999 gift card and 2.000 item, **when** staff take 11.235 cash and 2.000 credit and the customer chooses to retain excess as credit, **then** receivables clear and 0.236 becomes a customer advance once.

### User Story 4 - Resolve staff and booking exceptions (US4, Track 4, Priority: P2)

Staff need specific recovery instructions for refused actions, dependable scope changes and reliable attendance, leave and appointment workflows.

**Why this priority**: The controls must remain effective while staff can recover without guessing.\
**Independent Test**: Use a scoped employee and manager to exercise each refusal, correct it and repeat with a genuinely conflicting change.

**Acceptance Scenarios**

1. **Given** an invalid renewal, **when** staff submit, **then** they see the cause and retain the prior document and reminders.
2. **Given** a saved scope, **when** the same editor saves the profile, **then** it succeeds unless another change intervened.
3. **Given** a missing plan, unassigned technician or incomplete bank setup, **when** staff attempt the action, **then** they see the next permitted step without bypassing eligibility.
4. **Given** two simultaneous requests for one staff slot, **when** both finish, **then** only one wins and the other user can recover.

### User Story 5 - Demonstrate the whole salon day (US5, Track 5, Priority: P3)

The pilot lead needs a repeatable walkthrough and current evidence for every station.

**Why this priority**: Final acceptance follows the financial and staff fixes. It remains mandatory.\
**Independent Test**: A second operator follows the same script from fresh fixtures, comparing the station record against the resulting balances, access decisions and documents. A rehearsal may report gaps independently.

**Acceptance Scenarios**

1. **Given** two companies with two branches each, **when** four restricted roles complete one connected salon journey, **then** every station has observable evidence and the control company is unchanged.
2. **Given** a skipped or failed step, **when** the lead prepares handover, **then** it stays visible with its owner and prevents a complete verdict.

### Edge Cases

- Arrival after a prompt, stale queue offers and revoked refund authority invalidate stale actions. No automatic customer contact or payout follows.
- A late payment on a closed link goes to review. A negative daily cash movement is valid. Hidden destinations stay private.
- All employees excluded, a calculation failure, an unavailable warning count and an unavailable pay source are distinct outcomes.
- An explicit zero salary differs from missing salary. A changed posting preference cannot change how a prior posting is reversed.
- Branch-local midnight, overlapping leave, a first sale with zero commission, a failed replacement and an in-flight concurrent edit must preserve historical evidence.

## Requirements

### Functional Requirements

- **FR-001** Reception MUST see eligible overdue held deposits within current scope, including unresolved absences. Recheck before action, remove stale alerts and count each absence once.
- **FR-002** Cashiers MUST see gross receipts by provider, collecting branch, business day and currency, actual payouts by method, signed net by method and total, and outstanding refunds independently of service income. For each collecting branch construct the requested business date's local `[00:00:00, 24:00:00)` window in its recorded IANA time zone. Convert start and next local midnight independently to instants. A single-branch report uses that window alone. A multi-branch report combines the authorised branches' separate windows, never one tenant-wide UTC day. Group by `(currency, method, provider, collectingBranch)` before rolling up within currency. Use collection and confirmed payout event timestamps for gross, payouts and signed net.
- **FR-003** Staff MUST see scoped pending and review counts with the latest 100 entries per category, masked references and a truncation notice when more exist. Pending and review are separate outstanding-at-cutoff subsets. Include items opened before the branch's exclusive end and unresolved at that cutoff, even from prior days. Merge authorised results before limiting. Sort newest-first by occurrence then descending stable ID. Return the latest 100 per subset with full count and truncation flag. The pending count (`depositProviderPending`) is a new API field.
- **FR-004** Staff MUST release funds once within remaining liability. Require manager disposition for absence, collecting-branch authority for payout and evidence for the chosen eligible method. Restore a returned deposit share without automatic cash or credit.
- **FR-005** Reception MUST respect the quoted ceiling, promote the first fitting consenting waitlist customer only after rechecking availability, and refuse stale or unauthorised retries. Only eligible Kuwait dinar companies in Kuwait may use Wamd.
- **FR-006** Payroll officers MUST create one monthly draft per request, exclude existing live slips per employee with an explanation, reject empty runs and abort the entire run on calculation failure.
- **FR-007** Officers MUST review complete monthly evidence across transfers, confirm absence dates, count unpaid dates once, pay approved overtime per shift and refresh changed facts before submission under decisions D1–D2.
- **FR-008** Payroll and bank settlement MUST have one owner per commission edition at submission. A valid cancellation releases the claim under D3.
- **FR-009** Payroll MUST apply advances, posting and submission together or leave all unchanged. Reject invalid settings, distinguish posting off from zero accrual, and reverse eligible unpaid runs once from recorded evidence under D4.
- **FR-010** Commission staff MUST use the first qualifying monthly Basic salary for salary thresholds, including explicit zero, and refuse a required missing Basic under D5.
- **FR-011** Authorised HR staff and employees MUST obtain legible downloadable payslips in Arabic or English for submitted pay only. Personal access is limited to one's own records.
- **FR-012** Only on eligible legacy single-tender sales, cashiers MUST cap applied customer credit at the unpaid balance after eligible tender and preserve unused credit, existing return limits and separate funding lines. Exclude returns, `tenderPlan`, `paymentAttempt`, new gift-card sales, `gift_card` tender and non-cash booking settlements.
- **FR-013** When the customer chooses credit, a mixed gift-card sale MUST credit retained cash excess to Customer Advances exactly once without changing gift-card value or leaving a negative receivable. For a 10.999 gift card and 2.000 item preserve 11.235 cash and 2.000 credit, 0.000 net AR and a 0.236 Customer Advances credit. Never apply FR-012 here.
- **FR-014** Staff MUST see a specific localised upload refusal, file units, unambiguous replace and remove prompts, and expiry notices in the account language. Transfers retain records. Failed renewal preserves the prior file, expiry, reminders and storage charge.
- **FR-015** Staff MUST see actionable missing-plan and branch eligibility guidance without broadening access. Show share errors before leaving the field and preserve correct reading order.
- **FR-016** Managers MUST be able to save scope then profile without reopening. Detect genuine concurrent edits and never overwrite them silently.
- **FR-017** Commission staff MUST clear corrected reference warnings immediately, see accounting setup guidance, readable actor and time, accurate unpaid labels and no unusable controls on denied screens.
- **FR-018** Employees MUST see correct leave plurals and date errors, matching preview and submission rules for starts over seven local days ago, one protection notice and accurate pending counts. Preserve decisions across transfer and roster changes.
- **FR-019** Staff MUST complete both attendance actions with location checks and clear recovery for permission, profile and lateness issues on supported phones.
- **FR-020** Reception MUST see consistent booking outcomes for contention, multiple services, branch time, leave, shift limits and busy retries, with all pages reachable.
- **FR-021** Every flow MUST enforce current company, branch and role rights on access, writes and retries. Workshop and legacy commission screens remain unavailable to salon staff.
- **FR-022** Changed screens MUST support keyboard use, Arabic and English, Latin digits, local Gregorian dates, consistent currency precision, complete scrollable tables and the following target sizes. For 4.11 deposit surfaces enforce 016 FR-015 targets >=44 x 44 px at 390, 820, 1024 and 1440 px in both `ar` and `en`. Elsewhere apply Constitution V (>=44 px below 1024 px) or the stronger originating contract.
- **FR-023** The lead MUST demonstrate stations 4.1–4.13 in one repeatable sequence including new customers, loyalty, gift cards, deposits, linked returns, commission settlement, payroll and payslips without real provider activity.
- **FR-024** The lead MUST publish a reconciled baseline, seven station accounts and a handover distinguishing verified results, outstanding gaps and recovery work on the same accepted product revision.

### Key Entities

- **Visit and deposit** connect a customer, waitlist offer, service branch, collection, liability, disposition and return.
- **Daily reconciliation** groups receipts, unsettled items and confirmed movements for an authorised branch day.
- **Payroll run and payslip** connect reviewed employment facts, approved earnings, recoveries, settlement ownership and a frozen statement of pay.
- **Sale and customer balance** distinguish cash retained, credit consumed, advances, gift-card value and receivables.
- **Staff record** connects scope, document revisions, expiry reminders, attendance, leave and bookings.
- **Closure record** ties a station, role, language, screen size and observed outcome to a tested revision.

## Success Criteria

### Measurable Outcomes

- **SC-001** All 18 deposit journeys pass. Five deliberately broken controls are detected and all restored cases pass. Zero duplicate or out-of-scope payments occur.
- **SC-002** Reconcile all three providers. Require exact integer minor-unit equality (0 fils tolerance) for 7.615 East, 1.009 West and 8.624 combined KWD, plus -1.500 cash and 0.500 total net KWD in the separate payout fixture. A 101-entry list shows 100 masked details and the full count.
- **SC-003** A 50-employee run reconciles to the minor unit, with zero duplicate slips, payments or recoveries. All five payroll lock scenarios and competing settlement, submission and salary changes preserve one valid outcome.
- **SC-004** Every sampled submitted payslip matches review in both languages across page breaks. Zero draft, cancelled, foreign or unauthorised personal downloads succeed.
- **SC-005** Both US3 examples reconcile to 0.000 KWD net receivable on first completion and retry, with separate 1.000 and 9.000 credits in the first and exactly 0.236 advanced in the second.
- **SC-006** All five live usability defects have successful recovery in both languages, including nine distinct upload causes. All failed renewals preserve the prior record and every genuine stale edit is refused.
- **SC-007** Scope modal readiness MUST meet p95 <= 2.0 s over 30 warm openings per locale on the reference fixture (sorted observation 29 <= 2000 ms, down from ~14 s). Every eligible participant remains selectable.
- **SC-008** At least 95% of eligible participants complete each attendance action within 10 seconds of presenting a valid code to an authorised camera, measured separately per action and device family.
- **SC-009** Exactly one booking succeeds in each of 100 competing pairs. Every outstanding staff-file, attendance, leave and booking check has a passing observation before closure.
- **SC-010** All eight layouts (Arabic and English at 390, 820, 1024 and 1440 px) have zero page overflow, no lost columns or keyboard traps. For 4.11 deposit surfaces enforce 016 FR-015 targets >=44 x 44 px at 390, 820, 1024 and 1440 px in both `ar` and `en`. Elsewhere apply Constitution V (>=44 px below 1024 px) or the stronger originating contract.
- **SC-011** The connected journey passes all 13 stations in all eight layouts with zero changes to the second company and zero live provider calls.
- **SC-012** All eight journey documents and one handover agree with the tested revision. Four missing station image sets are supplied and no skipped check is counted as a pass.

## Explicit Out of Scope

Salon scope §7 excludes online booking, WhatsApp reminders, service packages and service gift cards (P4), laundry and per-branch service prices. The customer waiting-area display remains backlog pending owner visibility rules. Existing retail gift-card sales remain in scope.

## Assumptions & Governance Gates

Existing approved decisions stand. Amount examples are KWD. Use synthetic companies, separate scoped roles and simulated payments. SC-007 is a firm UX acceptance criterion. [GATED: OQ-12] PM & QA / Owner must release local provider simulation before the 4.11 matrix and final integrated walkthrough. Use only in-process or loopback mocks for MyFatoorah, Tap and UPayments, zero live credentials and zero outbound network. Record mock bindings, credential absence, blocked egress probe and sanitised traffic logs proving isolation. The decision register controls recovery, exclusive writers, isolated race sessions, payroll release, external requests, document fonts, booking limits and device access. These are pending execution gates. No recommendation authorises work. Final acceptance requires all four delivery tracks on one merged product revision.

## Session 2026-12-23

Owner (card) granted `Approve` on `specs/033-salon-phase4-e2e-closure/` and selected **Option A** on all 12 cards (`OQ-01`–`OQ-12`) against baseline `3240a520d1e4f49aa162dc0e0d44f7029d4f14a6`. `OQ-11` confirms reopening `016 T051` and `016 T065` and enforcing `010 SC-008` for `010 AC19`. `OQ-12` authorises isolated local provider simulation under zero-egress proof. `OQ-07` sets the font/OFL gate (`pdfkit` conditional on offline `033 T065` proof; `Inter` excluded). `OQ-08` sets the `15000ms` local `statement_timeout` default pending Ops read-only prod check. PM operational releases remain binding for `OQ-01`–`OQ-06`, `OQ-09` and `OQ-10`. Standing reporting rule (owner, 2026-12-23): show the 6-phase Arabic progress table after every merge and whenever asked.

## Session 2026-12-27

The owner deferred `OQ-10` phone-side timing to pre-launch. Keep `T100` open and retain the 85 functional trials. Their timings measure only server processing. The [decision register](owner-questions.md) records the measurement scope. `SC-008` remains unchanged.
