# Feature Specification: Salon 4.9 — Leave and Overtime

**Feature Branch**: `docs/salon-4-8-9-specs`

**Created**: 2026-12-14

**Status**: Clarified

**Input**: User description: "Station 4.9, leave types/requests/approval/balances, overtime calculation and approval. Outputs feed the 4.12 payroll later (state the interface, no payroll math here)."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Check leave and submit a request (Priority: P1)

A salon employee chooses a branch, leave type and dates. Before submitting, they see all included calendar dates, the days requested and their available balance. They can follow the request in My Requests or withdraw it while pending.

**Why this priority**: Staff need to know what they can request and how much leave an approval would use.

**Independent Test**: Give one employee an annual allowance and a published roster that crosses month end. Submit, reload and withdraw a request without an approver, attendance punch or payroll run.

**Acceptance Scenarios**:

1. **Given** three scheduled working dates and one rest day from 30 January through 2 February under Q3, **When** the employee requests the full range, **Then** the preview lists four chargeable dates, including the rest day.
2. **Given** five available days for a company-defined limited Annual type, **When** the employee submits that four-day request without a reason, **Then** My Requests shows “Pending”, five available and one projected after approval. No debit has occurred.
3. **Given** one available day, **When** the employee requests two limited days, **Then** the refusal states the available and required quantities. Choosing a configured unlimited unpaid type instead does not consume annual leave.
4. **Given** a pending request, **When** the employee withdraws it twice, **Then** one withdrawal is recorded, the decision queue clears and the balance is unchanged.
5. **Given** a reversed date range, an impossible date or overlap with an approved request of another type, **When** the employee submits, **Then** a translated explanation appears and no new request is created.
6. **Given** a shift starting on 31 December and ending on 1 January under Q3, **When** the employee requests its working date, **Then** the full shift belongs to 31 December once, even when the phone already shows 1 January.

---

### User Story 2 - Decide leave in the right branch (Priority: P1)

An authorised leave approver reviews requests for their branch and sees enough balance information to decide. Staff learn the outcome and can see why a request was rejected. An authorised approver can cancel another employee’s approved request in an eligible period without erasing the decision.

**Why this priority**: One decision must account for each day once, even when managers act together or the employee works in several branches.

**Independent Test**: Verify an employee manager without approval permission cannot decide. Seed two pending requests in separate branches, an eligible approver per branch, a company-wide approver and a shared allowance. Exercise approval, rejection, cancellation and a lost response.

**Acceptance Scenarios**:

1. **Given** a five-day balance and a three-day pending request, **When** an authorised manager approves, **Then** the request becomes approved, the balance becomes two, and the employee sees the decision and one notice.
2. **Given** a pending request, **When** the manager rejects without an explanation, **Then** it stays pending. A reasoned rejection leaves the balance unchanged and shows the explanation to the employee.
3. **Given** a manager who is also the applicant, **When** they try to approve their own leave, **Then** no decision is made. A different authorised person must act.
4. **Given** a manager limited to A, **When** they list, open or attempt to decide B's request for a shared employee, **Then** B's request and history remain private.
5. **Given** three days left and two non-overlapping two-day requests under Q6, **When** two branches approve concurrently, **Then** one approval succeeds, one remains pending with an insufficient-balance explanation and one day remains.
6. **Given** an approved three-day request still eligible for cancellation, **When** an authorised manager cancels with a reason and retries, **Then** three days return exactly once to their original allowance and the prior approval remains in history.
7. **Given** a roster changed after submission, **When** a manager reviews the request, **Then** the affected bindings are flagged for resubmission. The calendar count remains the same.

---

### User Story 3 - Maintain and explain leave balances (Priority: P1)

Company HR sets the allowance for each limited type. The employee and company HR can reconcile remaining days to opening days, adjustments, approvals and cancellations. A branch approver sees the applicable quantity without other branches’ evidence.

**Why this priority**: An unexplained balance makes it impossible to distinguish an exhausted allowance from an employee whose allowance has never been entered.

**Independent Test**: Start with no leave records. Define Annual and Sick as limited paid examples, set their allowances, adjust one with a reason and compare the employee, branch manager and company HR views after a transfer.

**Acceptance Scenarios**:

1. **Given** an eligible new employee without an allowance, **When** they open balances, **Then** a limited type shows “Not set”, a zero grant shows zero and an unlimited type shows “No limit”.
2. **Given** ten annual days and three sick days, **When** HR records a justified increase of two annual days, **Then** the employee sees twelve annual and three sick days with the change explained.
3. **Given** four days already used, **When** HR tries to reduce the total allowance to three, **Then** the change is refused without altering the prior history.
4. **Given** an employee transferred from A to B under Q6, **When** the new authorised manager checks eligibility, **Then** the available company allowance follows the employee without exposing A's requests or reasons.
5. **Given** 31 December off and 1 January scheduled under Q2–Q3, **When** either year's allowance is insufficient, **Then** neither year is debited. With both available, approval debits one day from each.
6. **Given** a company-defined paid unlimited type and an unpaid limited type, **When** HR enters the latter’s days including carryover, **Then** only that type has a balance. A new year stays unset until HR enters it.

---

### User Story 4 - Check and approve extra time (Priority: P1)

A holder of the leave/overtime approval permission sees which completed shifts ran beyond their scheduled duration within their branches. They can inspect actual visits, breaks and corrections before deciding. Staff see calculated time separately from approved time.

**Why this priority**: A late finish alone can be misleading. The salon needs an explicit decision supported by the underlying time records.

**Independent Test**: Seed completed, open and corrected 4.8 results and an approved leave date. Review an overtime proposal, reject another and change the evidence after an approval. No salary setup is needed.

**Acceptance Scenarios**:

1. **Given** a 09:00–17:00 shift and work from 09:10–12:00 and 12:30–18:00 under Q7, **When** the manager reviews that date, **Then** 500 worked minutes against 480 scheduled produce 20 proposed minutes. The 30-minute gap contributes nothing.
2. **Given** a 09:00–17:00 shift worked from 09:30–17:30 under Q7, **When** the day closes, **Then** no overtime is proposed. The late arrival remains separately visible.
3. **Given** 20 proposed minutes under Q8, **When** a different authorised manager approves the current result, **Then** exactly 20 minutes become approved. An identical retry adds nothing.
4. **Given** an open interval, an ambiguous match or an unscheduled visit under Q7, **When** the manager reviews exceptions, **Then** the evidence is visible for review with no approvable minutes.
5. **Given** approved leave covering the working date, **When** attendance is recorded, **Then** the conflict is flagged. Neither absence nor overtime is supplied for that date while the leave stands.
6. **Given** an approved 20 minutes, **When** an allowed 4.8 correction increases the excess to 35 minutes, **Then** the previous decision remains traceable and contributes nothing to the current result. The 35 minutes require a fresh decision.
7. **Given** a current proposal, **When** the authorised approver rejects with a reason, **Then** the employee sees the decision and the rejected time contributes no approved minutes.
8. **Given** 20 proposed minutes, **When** a permitted approver accepts 12 with a reason, **Then** the employee sees 20 proposed and 12 approved and only 12 reach the period. Blank reduction reason, 0, 12.5 or 21 approved minutes leave the proposal pending.

---

### User Story 5 - Reconcile the facts for a payroll period (Priority: P2)

An authorised reviewer can trace a period's leave, possible absences and approved overtime to individual working dates. The same facts will be available to station 4.12 when it calculates payroll.

**Why this priority**: Payroll needs to distinguish confirmed leave, unresolved evidence and missing attendance without charging a day twice.

**Independent Test**: Prepare one approved paid date, one approved unpaid date, one missed shift, one incomplete visit and one shift with approved overtime. Review the same period twice, then cancel eligible leave and compare revisions.

**Acceptance Scenarios**:

1. **Given** the five working dates above, **When** the reviewer opens the period, **Then** only the missed shift is an absence candidate. The incomplete visit is unresolved and both leave dates are covered.
2. **Given** a shift ending in the next month, **When** the two adjacent months are reviewed, **Then** the shift and its approved minutes occur once in the start month.
3. **Given** the same period queried twice, **When** the source records are unchanged, **Then** the same identities, revisions and quantities are returned without a second approval or debit.
4. **Given** a permitted cancellation, **When** the reviewer refreshes, **Then** the affected working date is reassessed from its original attendance and a new revision replaces the old result.
5. **Given** a protected period under 4.8 Q8, **When** a manager attempts a change that would alter payroll inputs, **Then** no decision, balance, published fact, run or slip changes.
6. **Given** approved leave on a rest day, **When** the reviewer reconciles that date, **Then** it contributes one covered day, no scheduled minutes, no absence and no overtime.

### Edge Cases

| Case | Required outcome |
|---|---|
| Same start and end date | Count one calendar day even without a shift. |
| Weekend or holiday name alone | Include every date regardless of roster, weekend or holiday. |
| Leap day or year boundary | Validate Gregorian dates and allocate each covered calendar date to its own allowance year. |
| Branch and tenant disagree on today's date | Use the valid branch date for request and cancellation limits. Fall back to the tenant date only when the branch zone is missing or invalid. |
| Two requests of different types for the same date | Reject the overlap across types. A withdrawn, rejected or cancelled request no longer occupies the date. |
| On 14 December locally | Submission or manager cancellation from 7 December is in range. From 6 December it is refused. Payroll protection overrides the window. |
| Pending request still undecided after shift end | Surface the pending decision alongside missing evidence. Do not treat it as approved leave or a settled absence. |
| Manager revocation or branch transfer during review | Revalidate authority and subject eligibility. Do not disclose a prior result to a newly unauthorised caller. |
| Request spanning work at two branches under Q6 | Require separate requests and disclose only authorised dates. A single company allowance still applies. |
| Roster changed after approval | Protect the covered date including a day off until an authorised cancellation. Never silently move or debit leave again. |
| Employee has documents but no active profile | No new leave or overtime eligibility. Preserve the independent 4.13 staff file. |
| Profile status is `on_leave` | Do not infer dates, approval, allowance or a debit from that status. Preserve 011's active-profile rule. |
| Approval races withdrawal or cancellation races a retry | One valid transition wins. The losing operation observes the current state with no duplicate balance entry. |
| Work spans a daylight-saving transition | Compare actual elapsed instants against the resolved scheduled instants, even when wall-clock hours repeat. |
| Evidence changes while approval is on screen | Refuse stale approval and present a fresh comparison. |
| Overtime falls to zero after correction | Retain the superseded decision, remove its current contribution and show no new amount for approval. |
| Leave cancellation reveals possible overtime | Recompute and require a new decision. Never reinstate an old approval automatically. |
| No linked account for an eligible local user | Show the decision in the company's personal view. Never deliver a notice to a guessed account. |
| Network failure after confirmation | Show uncertain status until refreshed or an authorised identical retry returns the committed result. |

## Requirements *(mandatory)*

### Functional Requirements

#### Identity, access and calendar

- **FR-001**: Require an authenticated active tenant `users` identity, active company and active `account_tenants` membership when account-backed. Derive personal identity from the verified session. Refuse ambiguous identities.
- **FR-002**: Require a current active `employee_profiles` record for employee self-service, new allocations and new decisions about that employee. Verify the employee's branch eligibility for branch work. A manager acting for others need not have an employee profile.
- **FR-003**: Require an active, same-tenant branch of an active `salon` activity for branch operations, including in mixed companies. Validate company, activity and direct branch grants independently for actors and subjects. Company policy administration requires company scope and an eligible salon activity.
- **FR-004**: Recheck current role, company and custom-role overrides, applicable module access and resource scope for every read, change, notification destination and replay. Empty scope yields no branch data. Unresolved authority MUST fail closed.
- **FR-005**: Require fresh `approveLeaveOvertime` with HR module access and current branch scope for queues, decisions, cancellations and management period review. The owner controls grants. Initially only `owner` and `hr_manager` hold it. Company HR administers types and allowances. Require company scope, fresh `manageEmployees`, HR module access and an owner or HR manager acting in that capacity. Reject self-allocation, self-approval, self-rejection and manager cancellation of one’s own approved leave.
- **FR-006**: `manageEmployees`, `approveAdvances`, `manageStaffDocuments`, `viewPayroll`, `processPayroll` and `displayAttendanceQr` MUST NOT independently grant leave or overtime approval. Limit ordinary staff to their own eligible records. Never expose documents, payroll amounts or colleagues’ leave.
- **FR-007**: Use `resolveEffectiveTimeZone({ branchTimeZone, tenantTimeZone })` in `src/lib/utils/date-format.ts`. Resolve valid branch, then tenant, then `Asia/Kuwait`. Determine today's date at branch-local Gregorian midnight. Use preserved 4.8 working dates, zones and offsets for assigned shifts.
- **FR-008**: Present multi-branch summaries in the shared tenant aggregate zone. Preserve the branch working date on every line. Use the shift start date through overnight work, month end and year end. A later zone change MUST NOT move a confirmed date or balance entry.

#### Leave types and balances

- **FR-009**: Company HR MUST be able to define named types with stable identities. Choose paid or unpaid and limited or unlimited independently. Require a nonblank name. Localise interface labels and display the company-entered name. Supply no mandatory catalogue. Preserve the applied name and classification on history.
- **FR-010**: Company HR MUST record each employee’s opening available whole days per limited type and Gregorian year, inclusive of agreed carryover. Require a non-negative integer. Distinguish missing, zero and unlimited. Never grant automatically, infer entitlement or borrow across types, years or employees.
- **FR-011**: Permit reasoned allowance adjustments with an identifiable actor, effective year, recorded time and signed change. Preserve the opening grant and prior entries. Reject duplicate openings, invalid units and adjustments that would leave a negative balance.
- **FR-012**: For limited types show available days as opening days plus signed adjustments minus approved days plus valid cancellation credits. Show pending days and the projection for the selected request separately. Pending, withdrawn and rejected requests MUST NOT consume days.
- **FR-013**: Maintain one balance per tenant, employee, limited type and year across branch transfers. A branch decision maker may see the eligible employee's applicable available quantity without access to other branches' requests, dates, adjustment details or reasons.
- **FR-014**: For unlimited types retain approved and cancelled quantities and coverage dates without inventing a remaining balance or debiting another type. Show employees each type's current status and their own authorised history.

#### Request and decision lifecycle

- **FR-015**: Accept a selected authorised branch, leave type, inclusive Gregorian start and end dates and optional private reason. Reject impossible or reversed dates. Show every chargeable date, units, affected years and projected remaining quantities before confirmation.
- **FR-016**: Count every calendar date once from start through end, including holidays and days off even with no roster. Cover a scheduled overnight occurrence in full on its start date. Its end adds no day unless separately in the requested range.
- **FR-017**: Require a separate request per branch. Refuse a range spanning scheduled work at more than one branch and give scoped guidance. Detect conflicting dates or overlapping covered shifts for the same employee across types and branches without disclosing hidden work.
- **FR-018**: At submission and manager cancellation the earliest requested date MUST be today, a future date or one of the previous seven dates in the branch zone. Recheck after waiting. Recheck payroll protection at each change. A timely pending request remains reviewable while the period permits. Its employee may withdraw it before decision subject to the period guard.
- **FR-019**: Reject conflicts with pending or approved leave and requests exceeding any required year's available limited balance. Display the applicant's relevant available and required quantities. A valid submission creates one pending request with a stable identity and reviewed dates.
- **FR-020**: Give employees My Requests with dates, type, quantity and status. Give authorised managers a queue by branch, date, employee and status with permitted details only. Never let employees edit an approved record or change a submitted request in place.
- **FR-021**: Allow exactly one transition from pending to approved, rejected or withdrawn. Rejection requires a nonblank reason. Revalidate request revision, dates, current authority, overlaps, period and balances before approval. A changed roster binding requires withdrawal or rejection and resubmission. The inclusive day count never changes with the roster.
- **FR-022**: Approval MUST record the approver, time, covered occurrences, quantities and classification and debit each applicable allowance once as one operation. If any year or branch check fails, keep the request pending with no debit. Prevent simultaneous approvals from overspending a shared allowance.
- **FR-023**: Only an authorised manager acting for another employee may cancel an approved request. Require a reason and restore the original debits exactly once to their original years and types. Preserve approval history. Cancelled, rejected and withdrawn requests are terminal.
- **FR-024**: Prevent a roster change from silently altering approved coverage. Require resolution of that leave before a conflicting schedule change. Reassess affected attendance results on approval or cancellation. Never generate a punch, change `employment_status` or erase evidence of work during leave.
- **FR-025**: Display the outcome and relevant rejection or cancellation explanation to the employee. For eligible linked accounts issue one private in-app notice per approval, rejection or manager cancellation. Use translated generic text and reauthorise the destination. Keep sensitive reasons, type, dates and balances out of notification previews and metadata.

#### Overtime calculation and approval

- **FR-026**: Read completed 4.8 attendance results with their occurrence, effective visits and revision. Consider eligible QR, manual and accepted historical adjustments once. Never use a correction's recording time as worked time. Keep unassigned, open, ambiguous or incomplete work in review under Q7.
- **FR-027**: Subtract the scheduled elapsed duration from the total elapsed time in distinct matched visits, excluding gaps. Clamp at zero and take whole minutes once at the end. Do not add grace, deduct late minutes a second time, assume an unpaid break or offset another day's shortfall.
- **FR-028**: Present proposed and approved durations separately in hours and minutes by employee, branch and working date. Show scheduled time, worked time, excluded gaps, evidence references and decision state. A zero difference MUST NOT create an approval task.
- **FR-029**: A positive eligible difference creates one pending proposal per occurrence and source revision. A distinct authorised approver may approve the full calculated amount, approve fewer positive whole minutes with a nonblank reason, or reject with a reason and zero approved minutes. Reject zero-minute approvals, fractions, increases, stale revisions and second conflicting decisions.
- **FR-030**: Preserve the decision maker, time, source revision, proposed minutes, approved minutes and applicable reason. Show the employee the outcome. Only current approved minutes may contribute to 4.12. Pending, rejected and superseded minutes contribute zero.
- **FR-031**: Approved paid or unpaid leave excludes both absence and overtime for covered work. Surface any conflicting attendance for authorised review without discarding it. A pending leave request flags the affected result for resolution before final use.
- **FR-032**: A correction, changed coverage or other change to relevant time evidence MUST invalidate dependent decisions for the old revision before they can be used again. Preserve earlier decisions for audit. Recompute from the new facts and require new approval for any remaining positive amount, even if the minute count is unchanged.
- **FR-033**: Serialise competing decisions against the same source result. If a correction and approval race, only an approval of the current evidence can remain effective. A failed correction MUST NOT invalidate a previously valid approval.

#### Time and leave facts for station 4.12

- **FR-034**: Define a read-only business interface for a verified tenant, employee, inclusive Gregorian date range and optional authorised branch filter. The filter may only narrow access. The later payroll consumer must establish its own payroll authority. Reading facts neither grants approval authority nor performs a payroll action.
- **FR-035**: Return one current result per scheduled occurrence and one day record for each approved or pending leave date without a shift. Never invent a shift to carry a day. Identify separate unmatched evidence as unresolved. The period view and 4.12 input MUST reconcile. Preserve identities and replacement revisions for corrected or cancelled sources even at zero contribution.

| Fact | Meaning for the receiving station |
|---|---|
| Company, employee and branch | Tenant, local user, matching employee profile and branch identifiers. Never join employees by name. |
| Work identity | Nullable assignment occurrence, Gregorian working or leave date, preserved zone, scheduled instants, source attendance references and revision. |
| Time | Scheduled, completed worked, late and early minutes with completeness indicators. Preserve unavailable values distinctly from zero. |
| Leave | Current approved request reference and revision, type, paid or unpaid classification, covered dates and day units. Supply only the units belonging to this date. |
| Attendance disposition | Worked, covered by leave, possible absence or unresolved. Flag pending decisions, missing endpoints, conflicts and corrections separately. |
| Overtime | Current decision reference and revision, status and approved whole minutes. Unapproved amounts never enter the approved quantity. |
| Change evidence | Current result revision and superseded reference when changed, sufficient to replace an earlier result without adding it again. |

- **FR-036**: Mark a finished scheduled occurrence with no work and no approved coverage as a possible absence only when the evidence is clear and there is no pending conflict. Keep upcoming work, open visits, pending leave, ambiguous matches and unscheduled time out of that count. A partial day with recorded work is not a whole missed day. Where an unmatched visit could belong to a missed shift, mark the shift unresolved until reviewed.
- **FR-037**: Count covered day units and attendance evidence at most once per employee and calendar date under 4.9 Q3 and 4.8 Q4. Deduplicate by stable identity and take the current revision on reread. Never add an entire multi-day request to each date.
- **FR-038**: Apply 4.8 Q8 before any mutation changing period facts. Block processing and completed payroll until formally reopened by payroll. Submitted slips or payment evidence also protect affected dates. If protection cannot be resolved, stop the change. A draft run alone does not freeze facts. Do not offer a payroll reopening action.
- **FR-039**: Provide time, day quantities, classifications and references only. Exclude private reasons, coordinates, staff files and salary fields. Do not compute rates, premiums, wage deductions, payment days, commissions, taxes or net pay. Never write runs, slips, accounts, payouts or journal entries.

#### Audit, isolation and usability

- **FR-040**: Record every successful allowance, request, coverage and overtime change with tenant, actor, subject, applicable branch, prior and new states, quantity, source references and authoritative time. Use `logActivityTx` for transactional activity history. Keep sensitive free text in authorised decision history and out of broad logs.
- **FR-041**: Commit the business change, balance movement, affected revision, audit, applicable notice obligation and successful retry result together. A failure leaves no partial debit, credit, approval or success notice. Repeated notice delivery MUST NOT create duplicate inbox items.
- **FR-042**: Use distinct station 1.10 retry keys for deliberate changes. Recover an identical retained result after current authorisation, refuse changed intent or a different actor and preserve single-decision and balance guarantees beyond retry retention. Never queue offline approvals.
- **FR-043**: Use `withTenant` / `withTenantTransaction` or authenticated equivalents, explicit tenant predicates, verified same-tenant references, non-null `tenant_id` and enforced standard RLS for new tenant records. Validate every supplied identifier and include all operations in the branch and tenant coverage inventories.
- **FR-044**: Retain historical decisions and balances through ordinary deactivation. Both authorised permanent tenant deletion paths MUST remove the target's feature records, linked notices, retry evidence and audits in dependency order with normal triggers enabled. Preserve unrelated account notices and other companies.
- **FR-045**: Localise labels, reasons for refusal, calendar previews, empty states, status changes, conflicts and recovery instructions through Arabic RTL and English LTR translations. Use Gregorian dates, Latin digits and company formatting preferences. Explain statuses independently of colour.
- **FR-046**: Verify every changed screen at 390, 820, 1024 and 1440 px in both directions with no page overflow. Preserve phone table columns with smaller text and internal scrolling. Use touch targets at least 44 × 44 px below 1024 px and follow project ui-sdk rules.

### Key Entities *(include if feature involves data)*

- **Employee and approver**: Separate tenant-local `users` identities, with the employee linked to `employee_profiles` and the approver acting within current permissions and scope.
- **Leave type**: A named category with paid or unpaid classification and allowance treatment. The selected policy determines eligible units.
- **Leave allowance and movement**: An opening quantity and attributable adjustments, debits and reversals for an employee, type and allowance period. The available balance can be reconciled from these entries.
- **Leave request**: An employee's branch, date range, included calendar dates, optional reason, requested units and decision history.
- **Covered work**: Each approved calendar date, with its 4.8 occurrence when scheduled. Cancellation releases coverage while preserving evidence.
- **Overtime proposal and decision**: A comparison of scheduled and worked durations tied to one result revision, with an independently attributable decision.
- **Period result**: A dated, revision-specific view of time, leave, possible absence and approved overtime for authorised review and later 4.12 consumption.
- **Decision notice**: An account-targeted outcome linked to an employee's company context without revealing the leave details outside it.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: At least 18 of 20 representative employees submit a valid request and locate its pending status within 90 seconds. Exercise both languages and include requests spanning month end.
- **SC-002**: At least 9 of 10 authorised reviewers can explain the remaining days from the displayed allowance history and identify which pending request has no debit within one minute.
- **SC-003**: Every tested working-date, leap-day, rest-day, overnight, timezone and year-boundary example yields the expected covered dates and exact units in each year. No date is debited twice.
- **SC-004**: Across 100 concurrent or retried submissions, decisions, cancellations and adjustments there are zero negative balances, duplicate movements, duplicate decisions or duplicate notices.
- **SC-005**: Every eligible linked employee receives exactly one in-app notice per tested leave decision. All employees can see their authorised outcomes on the next successful refresh, including those without a linked account.
- **SC-006**: All worked-time examples reconcile to the whole minute. No gap, open visit, approved leave date, superseded approval or rejected proposal contributes unapproved overtime.
- **SC-007**: In 50 correction and approval races, every effective approval references the current evidence and no replaced result is counted again. Failed changes preserve the previous valid facts.
- **SC-008**: Every period reconciles to its dated details on repeated reads and adjacent-month comparisons. No approved leave date appears as an absence. Every protected-period refusal leaves the affected facts unchanged.
- **SC-009**: Two-company, multi-branch checks show zero unauthorised disclosures, self-approvals, foreign references or out-of-scope decisions. Both deletion paths leave all surviving company records and unrelated notices intact.
- **SC-010**: All eight viewport and direction combinations pass for each changed screen. All scenarios leave payroll, commissions, POS cash, accounting and staff documents unchanged.

## Assumptions

### Baseline and inherited decisions

- `docs/pospay/specs/salon.md` §§4.8, 4.9 and 4.12 establish the station boundaries. `docs/pospay/user-journeys/salon/stations/4.9-leave-overtime.md` and `4.12-payroll-attendance-commission.md` are draft journeys. The recorded answers below govern.
- `src/lib/db/schema.ts` provides `users`, `account_tenants`, `employee_profiles`, `activities`, `branches`, `user_scopes`, `role_permission_overrides`, `module_access`, `activity_logs`, `idempotency_keys` and `account_notifications`. The account inbox is account-wide. Notices must identify their company safely and be reauthorised on opening.
- The schema includes `employment_status` value `on_leave` but no dated leave requests, entitlement history or overtime approvals. `salary_slips` already have `employee_profile_id`, `user_id`, period dates, `total_working_days` and `payment_days`. `payroll_runs` carry company month, year, filters and status. Neither record is an attendance source.
- `src/lib/payroll/compute-salary-slip.ts` already accepts working and payment days. Connecting the approved facts to that calculation, setting rates and handling monetary adjustments remain 4.12 work. No legal allowance, overtime rate or Kuwait labour rule is assumed.
- `src/lib/auth/roles.ts` assigns `manageEmployees` to `owner`, `manager` and `hr_manager` by default. `src/lib/auth/require-fresh-permission.ts` maps it to HR. `src/lib/branches/scope.ts` supplies company, activity and direct grants. No dedicated leave or overtime permission is assumed.
- Station 4.13 (`specs/010-salon-staff-file/spec.md`, `src/lib/staff-documents/access.ts`) protects company documents separately. Its tenant-level salon guard and `manageStaffDocuments` do not establish branch approval rights. A document expiry never allocates leave or alters eligibility.
- `specs/011-salon-qr-attendance/spec.md` and `data-model.md` describe the proposed `attendance_records` and `attendance_window_consumptions`. `specs/012-salon-location-shifts-lateness/spec.md` supplies the roster, matched visits, exceptions, corrections and period protection. These dependencies are specification contracts, absent from the current schema.

#### Session 2026-12-13 — inherited from 011

| Decision | Binding answer | Source |
|---|---|---|
| Attendance identity | Active tenant user with an active employee profile and applicable active membership. | Owner decisions |
| Business day | Use the authorised branch's local Gregorian date through the shared resolver. Preserve recorded evidence across later changes. | PM clarification |
| Corrections | 4.7 supplies missing same-day endpoints only. Earlier-day authority belongs to the later workflow and cannot be exercised through an overtime approval. | PM approval and handoff |

## Clarifications

- Session 2026-12-14 — owner (card), relayed by PM: Q1 Which leave types? → C. Each company defines names, paid or unpaid classification and limited or unlimited treatment independently.
- Session 2026-12-14 — owner (card), relayed by PM: Q2 How are days granted? → A. HR enters available days by employee, limited type and calendar year including carryover. No auto-grant or borrowing.
- Session 2026-12-14 — owner (card), relayed by PM: Q3 Which dates count? → B. Every calendar day from start through end inclusive, including days off.
- Session 2026-12-14 — owner (card), relayed by PM: Q4 Which dates are eligible? → A. Today, future dates and up to seven previous branch dates for submission and manager cancellation, subject to 4.8 Q8.
- Session 2026-12-14 — owner (card), relayed by PM: Q5 Who decides? → B. The owner grants a separate leave/overtime approval permission, initially owner and HR, within branch access. Company HR sets allowances. Nobody approves their own.
- Session 2026-12-14 — owner (card), relayed by PM: Q6 Which balance? → A. One company balance per type for the employee and year. Make a separate request for each branch’s dates.
- Session 2026-12-14 — owner (card), relayed by PM: Q7 Which extra time? → A. Whole minutes above scheduled shift length after excluding gaps. Without a shift the day goes to review only.
- Session 2026-12-14 — owner (card), relayed by PM: Q8 How much may be approved? → CUSTOM. Approve all, approve part in positive whole minutes up to the calculated amount with a reason when reducing, or reject.

## Boundaries and constitution

- Use 4.8’s single continuous shift per working date, historical correction authority, result revision and period guard. The fixed seven-date leave limit is independent of the configurable attendance lookback.
- No automatic legal entitlements, medical attachments, appointment changes, employee status changes, external messaging, payroll calculation or production operation is included.
- Apply the current `.specify/memory/constitution.md` **1.1.1**.
- Later delivery requires two-tenant PGlite persistence coverage, PM-numbered contiguous transactional migrations with increasing journal time, the four constitutional gates and independent full review of branch authority and tenancy.
