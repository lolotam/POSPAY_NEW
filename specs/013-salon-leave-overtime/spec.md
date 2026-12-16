# Feature Specification: Salon 4.9 — Leave and Overtime

## Decisions

These owner decisions are binding across the station, including the API, UI, data model and verification plan.

| Topic | Binding decision | Source |
|---|---|---|
| Approval | The owner grants `approveLeaveOvertime` to a role or an individual person. An effective explicit deny overrides a grant. Branch management confers no approval right. | owner card, 2026-12-14 |
| Balances | Each company defines its leave types. HR enters each employee's yearly balance for each type including carryover. One company balance per employee, type and year serves all branches. Requests belong to one branch. No automatic grants, borrowing or requests exceeding the remainder. | owner card, 2026-12-14 |
| Dates | Count every calendar day inclusively, including days off. A request may start today, in the future or up to seven branch-local calendar days ago. | owner card, 2026-12-14 |
| Overtime | Compare worked time excluding gaps with scheduled shift length. Only positive whole excess minutes are proposed. A day without a shift goes to review only, never automatic overtime. A separate approver may approve all, approve part with a mandatory reason or reject. | owner card, 2026-12-14 |
| Scope | All business types. The only feature gate is `isAttendanceEnabledFor`, as in 4.7 and 4.8. Identity, permissions and scope still apply. | owner card, 2026-12-15 |
| Prior-year cancellation (Q1) | Credit the original year's allowance only. Never recalculate the next year's entered carryover. HR makes any adjustment manually. Show the original-year balance change in audit and Arabic/English history. | owner card, 2026-12-16 |
| Pending transfer (Q2) | A transfer leaves the request pending until an authorised approver covering the employee’s current branch decides. Route the pending queue and decision by current branch. No automatic cancellation, original-branch veto or permission bypass. | owner card, 2026-12-16 |
| Original branch after transfer | Keep overtime with the branch where the employee worked. Only an approver covering that branch may decide or reverse it. Approved leave cancellation follows the recorded coverage branch. Only pending leave follows Q2. Include effective overtime in payroll facts with Q3 protection. | owner card, 2026-12-16 |
| Payroll protection (Q3) | Protect only employees with a slip linked to a processing or completed run for that month. Everyone else stays open for 4.9. Preserve the 4.8 attendance rules. | owner card, 2026-12-16 |
| Cancellation (Q4) | An authorised approver may cancel approved leave more than seven days back. Only Q3 limits how far back cancellation may go. | owner card, 2026-12-16 |
| Unscheduled work (Q5) | Show information only until a manager adds a qualifying retroactive shift through 4.8. Recompute the source revision and allow approval of eligible positive overtime. | owner card, 2026-12-16 |
| Corrections (Q6) | Retire leave types and never delete them. Reverse overtime by appending a superseding decision with a mandatory reason. Preserve history. | owner card, 2026-12-16 |

**Branch** `feat/salon-4-9` · Created 2026-12-14 · Updated 2026-12-16

Station 4.9 supplies leave, overtime and dated inputs for 4.12. Payroll calculations remain outside this station.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Check leave and submit a request (Priority: P1)

An eligible employee chooses a branch, leave type and dates. Before submitting, they see all included calendar dates, the days requested and their available balance. They can follow the request in My Requests or withdraw it while pending and still eligible at the submitted branch.

**Why this priority**: Staff need to know what they can request and how much leave an approval would use.

**Independent Test**: Give one employee an annual allowance and a published roster that crosses month end. Submit, reload and withdraw a request without an approver, attendance punch or payroll run.

**Acceptance Scenarios**:

1. **Given** three scheduled working dates and one rest day from 30 January through 2 February, **When** the employee requests the full range, **Then** the preview lists four chargeable dates, including the rest day.
2. **Given** five available days for a company-defined Annual type, **When** the employee submits that four-day request without a reason, **Then** My Requests shows “Pending”, five available and one projected after approval. No debit has occurred.
3. **Given** one available day, **When** the employee requests two days, **Then** the refusal states the available and required quantities. An unpaid type also requires its own sufficient balance.
4. **Given** a pending request, **When** the employee withdraws it twice, **Then** one withdrawal is recorded, the decision queue clears and the balance is unchanged.
5. **Given** a reversed date range, an impossible date or overlap with an approved request of another type, **When** the employee submits, **Then** a translated explanation appears and no new request is created.
6. **Given** a shift starting on 31 December and ending on 1 January, **When** the employee requests its working date, **Then** the full shift belongs to 31 December once, even when the phone already shows 1 January.

---

### User Story 2 - Decide leave in the right branch (Priority: P1)

An authorised leave approver reviews requests for their branch and sees enough balance information to decide. Staff learn the outcome and can see why a request was rejected. An authorised approver can cancel another employee’s approved request in an eligible period without erasing the decision.

**Why this priority**: One decision must account for each day once, even when approvers act together or the employee works in several branches.

**Independent Test**: Verify a branch manager without approval permission cannot decide. Grant a non-manager access by role, then test an individual grant without a role grant and an effective role denial against that grant. Seed two pending requests in separate branches, an eligible approver per branch, a company-wide approver and a shared allowance. Exercise approval, rejection, cancellation and a lost response.

**Acceptance Scenarios**:

1. **Given** a five-day balance and a three-day pending request, **When** an authorised approver approves, **Then** the request becomes approved, the balance becomes two, and the employee sees the decision and one notice.
2. **Given** a pending request, **When** the approver rejects without an explanation, **Then** it stays pending. A reasoned rejection leaves the balance unchanged and shows the explanation to the employee.
3. **Given** an approver who is also the applicant, **When** they try to approve their own leave, **Then** no decision is made. A different authorised person must act.
4. **Given** an approver limited to A, **When** they list, open or attempt to decide B's request for a shared employee, **Then** B's request and history remain private.
5. **Given** three days left and two non-overlapping two-day requests, **When** A commits while B waits, **Then** A is approved, B stays pending with an insufficient-balance explanation and one day remains.
6. **Given** an approved three-day request still eligible for cancellation, **When** an authorised approver cancels with a reason and retries, **Then** three days return exactly once to their original allowance and the prior approval remains in history.
7. **Given** a roster change after submission, **When** approval runs, **Then** rebind the same dates to current shifts or days off at the requested branch. Only work at another branch causes a roster refusal. Leave the request pending and disclose no hidden schedule.
8. **Given** a pending A request and a transfer from A to B, **When** the queues refresh, **Then** B’s authorised approver sees it once and A-only access ends. The request stays pending without a debit or notice. B may approve or reject with the usual checks even without A scope.
9. **Given** an approved two-day 2025 request and a 2026 opening including carryover, **When** cancellation succeeds and is retried, **Then** only 2025 gains two days once. The audit and localised history show the 2025 balance before and after. The 2026 allowance stays unchanged until a separate HR adjustment.

---

### User Story 3 - Maintain and explain leave balances (Priority: P1)

Company HR sets the allowance for each type. The employee and company HR can reconcile remaining days to opening days, adjustments, approvals and cancellations. A branch approver sees the applicable quantity without other branches’ evidence.

**Why this priority**: An unexplained balance makes it impossible to distinguish an exhausted allowance from an employee whose allowance has never been entered.

**Independent Test**: Start with no leave records. Define Annual and Sick as paid examples, set their allowances, adjust one with a reason and compare the employee, branch approver and company HR views after a transfer.

**Acceptance Scenarios**:

1. **Given** an eligible new employee without an allowance, **When** they open balances, **Then** a missing balance shows “Not set” and an explicit zero shows zero. Neither allows a request.
2. **Given** ten annual days and three sick days, **When** HR records a justified increase of two annual days, **Then** the employee sees twelve annual and three sick days with the change explained.
3. **Given** four days already used, **When** HR tries to reduce the total allowance to three, **Then** the change is refused without altering the prior history.
4. **Given** an employee transferred from A to B, **When** the new authorised approver checks eligibility, **Then** the available company allowance follows the employee without exposing unrelated requests or reasons from A. FR-020 permits the transferred pending item.
5. **Given** 31 December off and 1 January scheduled, **When** either year's allowance is insufficient, **Then** neither year is debited. With both available, approval debits one day from each.
6. **Given** company-defined paid and unpaid types, **When** HR enters the latter’s days including carryover, **Then** the former remains unset until entered separately. A new year starts unset. No type can borrow from another.

---

### User Story 4 - Check and approve extra time (Priority: P1)

A holder of the leave/overtime approval permission sees which completed shifts ran beyond their scheduled duration within their branches. They can inspect actual visits, breaks and corrections before deciding. Staff see calculated time separately from approved time.

**Why this priority**: A late finish alone can be misleading. The company needs an explicit decision supported by the underlying time records.

**Independent Test**: Seed completed, open and corrected 4.8 results and an approved leave date. Review an overtime proposal, reject another and change the evidence after an approval. No salary setup is needed.

**Acceptance Scenarios**:

1. **Given** a 09:00–17:00 shift and work from 09:10–12:00 and 12:30–18:00, **When** the approver reviews that date, **Then** 500 worked minutes against 480 scheduled produce 20 proposed minutes. The 30-minute gap contributes nothing.
2. **Given** a 09:00–17:00 shift worked from 09:30–17:30, **When** the day closes, **Then** no overtime is proposed. The late arrival remains separately visible.
3. **Given** 20 proposed minutes, **When** a different authorised approver approves the current result, **Then** exactly 20 minutes become approved. An identical retry adds nothing.
4. **Given** an open interval, an ambiguous match or an unscheduled visit, **When** the approver reviews exceptions, **Then** the evidence is visible for review with no approvable minutes.
5. **Given** approved leave covering the working date, **When** attendance is recorded, **Then** the conflict is flagged. Neither absence nor overtime is supplied for that date while the leave stands.
6. **Given** an approved 20 minutes, **When** an allowed 4.8 correction increases the excess to 35 minutes, **Then** the previous decision remains traceable and contributes nothing to the current result. The 35 minutes require a fresh decision.
7. **Given** a current proposal, **When** the authorised approver rejects with a reason, **Then** the employee sees the decision and the rejected time contributes no approved minutes.
8. **Given** 20 proposed minutes, **When** a permitted approver accepts 12 with a reason, **Then** the employee sees 20 proposed and 12 approved and only 12 reach the period. Blank reduction reason, 0, 12.5 or 21 approved minutes leave the proposal pending.
9. **Given** an informational unscheduled visit, **When** a manager publishes a matching past shift through 4.8, **Then** the source revision changes and eligible excess minutes can be approved only on the new revision.
10. **Given** a current approval in an open employee month, **When** an authorised approver reverses it with a reason, **Then** a superseding rejection contributes zero minutes. The earlier approval stays in history. Missing reasons and stale predecessors leave the chain unchanged.

---

### User Story 5 - Reconcile the facts for a payroll period (Priority: P2)

An authorised reviewer can trace a period's leave, possible absences and approved overtime to individual working dates. The same facts will be available to station 4.12 when it calculates payroll.

**Why this priority**: Payroll needs to distinguish confirmed leave, unresolved evidence and missing attendance without charging a day twice.

**Independent Test**: Prepare one approved paid date, one approved unpaid date, one missed shift, one incomplete visit and one shift with approved overtime. Review the same period twice, then cancel eligible leave and compare revisions.

**Acceptance Scenarios**:

1. **Given** the five working dates above, **When** the reviewer opens the period, **Then** only the missed shift is an absence candidate. The incomplete visit is unresolved and both leave dates are covered.
2. **Given** a shift ending in the next month, **When** the two adjacent months are reviewed, **Then** the shift and its approved minutes occur once in the start month.
3. **Given** the same finished dates queried twice, **When** the source records are unchanged, **Then** the same identities, revisions and quantities are returned without a second approval or debit.
4. **Given** a permitted cancellation, **When** the reviewer refreshes, **Then** the affected working date is reassessed from its original attendance and a new revision replaces the old result.
5. **Given** a protected period, **When** an approver attempts a change that would alter payroll inputs, **Then** no decision, balance, published fact, run or slip changes.
6. **Given** approved leave on a rest day, **When** the reviewer reconciles that date, **Then** it contributes one covered day, no scheduled minutes, no absence and no overtime.
7. **Given** a termination, transfer from A to B or branch closure mid-month, **When** an authorised company reviewer or payroll caller reads that month, **Then** prior facts remain under their original branch. A B-only reviewer gets no A rows or totals.
8. **Given** pending leave or overtime in the run month, **When** payroll opens processing confirmation, **Then** show counts and explain that pay effects arrive in 4.12. The warning is advisory.

### Edge Cases

| Case | Required outcome |
|---|---|
| Same start and end date | Count one calendar day even without a shift. |
| Weekend or holiday name alone | Include every date regardless of roster, weekend or holiday. |
| Leap day or year boundary | Validate Gregorian dates and allocate each covered calendar date to its own allowance year. |
| Branch and tenant disagree on today's date | Use the valid branch date for the submission limit. Fall back to the tenant date only when the branch zone is missing or invalid. |
| Two requests of different types for the same date | Reject the overlap across types. A withdrawn, rejected or cancelled request no longer occupies the date. |
| On 14 December locally | Accept 7 December for submission and refuse 6 December. An approver may cancel either date if unprotected (Q4). |
| Filtered payroll run starts on the 25th | Refuse leave on the 26th–31st and late-month overtime decisions with `PERIOD_PROTECTED` for employees on the run’s slips. Allow the same dates for everyone else. Explain in both locales. Pending withdrawal and rejection remain available (Q3). |
| Pending request still undecided after shift end | Surface the pending decision alongside missing evidence. Do not treat it as approved leave or a settled absence. |
| Approver revocation or branch transfer during review | Resolve the current branch again after waits. Preserve pending state and route to the new branch's authorised queue. Do not disclose a prior result to a newly unauthorised caller. |
| Request spanning work at two branches | Require separate requests and disclose only authorised dates. A single company allowance still applies. |
| Roster changed after approval | Protect the covered date including a day off until an authorised cancellation. Never silently move or debit leave again. |
| Employee has documents but no active profile | No new leave or overtime eligibility. Preserve the independent 4.13 staff file. |
| Profile status is `on_leave` | Do not infer dates, approval, allowance or a debit from that status. Preserve 011's active-profile rule. |
| Approval races withdrawal or cancellation races a retry | Withdrawal committed first makes the approval stale. A cancellation committed before its identical retry returns a single credit and the original receipt. |
| Work spans a daylight-saving transition | Compare actual elapsed instants against the resolved scheduled instants, even when wall-clock hours repeat. |
| Attendance or approved coverage changes while approval is on screen | Refuse stale approval and present a fresh comparison. |
| Overtime falls to zero after correction | Retain the superseded decision, remove its current contribution and show no new amount for approval. |
| Leave cancellation reveals possible overtime | Recompute and require a new decision. Never reinstate an old approval automatically. |
| No linked account for an eligible local user | Show the decision in the company's personal view. Never deliver a notice to a guessed account. |
| Network failure after confirmation | Show uncertain status until refreshed or an authorised identical retry returns the committed result. |

## Requirements *(mandatory)*

### Functional Requirements

#### Identity, access and calendar

- **FR-001**: Require an authenticated active tenant `users` identity, active company and active `account_tenants` membership when account-backed. Derive personal identity from the verified session. Refuse ambiguous identities.
- **FR-002**: Require a current active `employee_profiles` record for employee self-service, new allocations and new decisions about that employee. Verify the employee's current assignment for new branch work. Existing approved coverage and worked overtime retain their recorded branch after a transfer. Active employee eligibility still applies to new decisions. An approver acting for others need not have an employee profile.
- **FR-003**: Support every business type, including mixed companies. Use only `isAttendanceEnabledFor({ tenantId })` for company enablement and additionally `isAttendanceEnabledFor({ tenantId, activityId })` for each active, tenant-qualified branch and active parent activity. Check actor and employee scopes independently. Apply the same gate to navigation, lists, previews, facts, writes and replay. For historical review and payroll apply FR-034 to the recorded branch and subject instead of current subject eligibility.
- **FR-004**: Recheck current role, company and custom-role overrides, applicable module access and resource scope for every read, change, notification destination and replay. Empty scope yields no branch data. Unresolved authority MUST fail closed.
- **FR-005**: Require fresh `approveLeaveOvertime`, HR module access and current branch scope for queues, decisions, cancellations and management period review. Only the actual owner may change the role, custom-role or personal grant. Follow the [4.8 denial rules](contracts/leave.md#access). A branch manager or HR title alone grants no approval. Preserve the built-in owner invariant. For type and balance administration require company scope, HR module access and either a fresh effective role in {`owner`, `hr_manager`} or fresh `manageLeaveBalances` (company HR administration only, owner-controlled role/custom-role grant, default off, no personal grant). `manageEmployees` or approval alone is insufficient. Reject self-allocation and all decisions on one’s own requests or overtime.
- **FR-006**: `manageEmployees`, `approveAdvances`, `manageStaffDocuments`, `viewPayroll`, `processPayroll` and `displayAttendanceQr` MUST NOT independently grant leave or overtime approval. Limit ordinary staff to their own eligible records. Never expose documents, payroll amounts or colleagues’ leave.
- **FR-007**: Use `resolveEffectiveTimeZone({ branchTimeZone, tenantTimeZone })` in `src/lib/utils/date-format.ts`. Resolve valid branch, then tenant, then `Asia/Kuwait`. Determine today's date at branch-local Gregorian midnight. Use preserved 4.8 working dates, zones and offsets for assigned shifts.
- **FR-008**: Present multi-branch summaries in the shared tenant aggregate zone. Preserve the branch working date on every line. Use the shift start date through overnight work, month end and year end. A later zone change MUST NOT move a confirmed date or balance entry.

#### Leave types and balances

- **FR-009**: Company HR defines company-local named leave types with stable identities and a paid or unpaid classification. Require a nonblank name. Localise labels and preserve the entered name and classification in history. Start with an empty catalogue. Every type requires an HR-entered balance. Store trimmed, case-sensitive company-unique names. Retire a mistaken type and create a new definition. Never delete a type or rewrite its history (Q6).
- **FR-010**: Company HR MUST record each employee’s opening available whole days per type and Gregorian year, inclusive of agreed carryover. Require a non-negative integer. Distinguish missing from explicit zero. A missing or exhausted balance blocks submission and approval. Never grant automatically, infer entitlement or borrow across types, years or employees.
- **FR-011**: Permit reasoned allowance adjustments with an identifiable actor, effective year, recorded time and signed change. Preserve the opening grant and prior entries. Reject duplicate openings, invalid units and adjustments that would leave a negative balance.
- **FR-012**: For every type show available days as opening days plus signed adjustments minus approved days plus valid cancellation credits. Show pending days and the projection for the selected request separately. Pending, withdrawn and rejected requests MUST NOT consume days.
- **FR-013**: Maintain one balance per tenant, employee, type and year across branch transfers. A branch decision maker may see the eligible employee's applicable available quantity without access to unrelated requests, dates, adjustment details or reasons. Transferred pending access is limited to FR-020.
- **FR-014**: Show the employee each type’s annual status and authorised history, including opening days with carryover, adjustments, approvals and cancellations. Keep paid and unpaid balances independent. For each cancellation credit show the original allowance year, days returned and available balance before and after in authorised employee and HR history using typed `ar`/`en` keys.

#### Request and decision lifecycle

- **FR-015**: Accept a selected authorised branch, leave type, inclusive Gregorian start and end dates and optional private reason. Reject impossible or reversed dates and ranges longer than 366 inclusive days before expansion. Show every chargeable date, units, affected years and projected remaining quantities before confirmation.
- **FR-016**: Count every calendar date once from start through end, including holidays and days off even with no roster. Cover a scheduled overnight occurrence in full on its start date. Its end adds no day unless separately in the requested range.
- **FR-017**: Require a separate request per branch. Refuse a range spanning scheduled work at more than one branch and give scoped guidance. Detect conflicting dates or overlapping covered shifts for the same employee across types and branches without disclosing hidden work.
- **FR-018**: At submission recheck after waiting that the earliest date is no earlier than seven branch-local calendar days ago. No future start cutoff. Pending review, withdrawal and reasoned rejection have no lookback. An approver may cancel approved leave more than seven days back. Employee payroll protection is the only time limit on cancellation (Q4). Apply FR-038.
- **FR-019**: Reject conflicts with pending or approved leave and requests exceeding any required year's available balance. Display the applicant's relevant available and required quantities. A valid submission creates one pending request with a stable identity and reviewed dates.
- **FR-020**: Give employees My Requests with dates, type, quantity and status across transfers. Limit the branch picker, optional filter and withdrawal to current authorised branches. Give authorised approvers a queue by branch, date, employee and status with permitted details only. For pending requests use the employee’s current branch for queue visibility, filters, totals, detail and approve/reject authority. On transfer preserve pending state and claims until a currently scoped approver decides. Never auto-cancel or require restored access to the original branch. Never let employees edit an approved record or change a submitted request in place.
- **FR-021**: Allow exactly one transition from pending to approved, rejected or withdrawn. Rejection requires a nonblank reason. Recheck current employee branch and fresh approver scope after waits for approval and rejection. A transfer alone never changes the request version or coverage branch. Revalidate request revision, dates, current authority, overlaps, period and balances before approval. Rebind pending dates atomically at approval. Only new work at another branch warrants `ROSTER_CHANGED`. The inclusive day count never changes with the roster.
- **FR-022**: Approval MUST record the approver, time, covered occurrences, quantities and classification and debit each applicable allowance once as one operation. If any year or branch check fails, keep the request pending with no debit. Prevent simultaneous approvals from overspending a shared allowance.
- **FR-023**: An approver may cancel another eligible employee's approved leave only with current authority over the recorded coverage branch. A transfer does not change access to this history or require the employee to remain assigned to that branch. Require a reason and restore the original debits exactly once to their original years and types. When carryover is already entered, leave the new year's opening, balance and movements untouched by the prior-year credit. Only HR may adjust carryover manually through a separate reasoned movement. Preserve approval history. Cancelled, rejected and withdrawn requests are terminal.
- **FR-024**: Prevent a roster change from silently altering approved coverage. Require resolution of that leave before a conflicting schedule change. Reassess affected attendance results on approval or cancellation. Never generate a punch, change `employment_status` or erase evidence of work during leave. Return 409 `LEAVE_COVERED` with only scoped employee/date pairs. Overlay approved coverage on 4.8 personal and management results and flag worked-on-leave without exposing private details.
- **FR-025**: Display the outcome and relevant rejection or cancellation explanation to the employee. Skip inbox publication for a disabled account without blocking the decision. For eligible linked accounts issue one private in-app notice per approval, rejection or approver cancellation. Use translated generic text and reauthorise the destination. Keep sensitive reasons, type, dates and balances out of notification previews and metadata.

#### Overtime calculation and approval

- **FR-026**: Use `readAttendanceFacts` for a subject and `readAttendanceFactsBatch` for queues in `src/lib/attendance/results.ts` in the verified transaction. For management overtime and the pending-items count use the original occurrence branch, even when the employee has since moved. Accept only `complete` results with `occurrenceId`, `scheduledUs`, `workedUs` and current `revision`. The projection accounts for QR, manual and historical corrections once. `without_shift` is informational only. After a manager publishes a retroactive 4.8 shift, recompute `sourceRevision` and allow eligible overtime against the new occurrence (Q5). Open, ambiguous, cancelled and unfinished work cannot generate a proposal.
- **FR-027**: Compute `floor(max(0, workedUs − scheduledUs) / 60000000)` once using exact integers. The projection already excludes `gapsUs` from work. Preserve the full scheduled duration. Never subtract gaps twice, apply grace, round each visit, deduct lateness or offset another day.
- **FR-028**: Present proposed and approved durations separately in hours and minutes by employee, branch and working date. Show scheduled time, worked time, excluded gaps, evidence references and decision state. A zero difference MUST NOT create an approval task.
- **FR-029**: A positive whole-minute result yields one pending proposal per occurrence and source revision. For initial and superseding decisions require fresh approver scope on the branch where the work occurred. A new-branch-only approver has no access to the original occurrence. Preserve the original working date and effective approved minutes in FR-034 payroll facts and apply FR-038 per employee. A distinct authorised approver may approve the full calculated amount, approve fewer positive whole minutes with a nonblank reason, or reject with a reason and zero approved minutes. Reject zero-minute approvals, fractions, increases, stale revisions and second conflicting decisions outside the explicit supersession path. To reverse a decision append a successor to the current tip with a mandatory replacement reason. Preserve the entire chain (Q6).
- **FR-030**: Preserve the decision maker, time, source revision, proposed minutes, approved minutes and applicable reason. Show the employee the outcome. Only current approved minutes may contribute to 4.12. Pending, rejected and superseded minutes contribute zero.
- **FR-031**: Approved paid or unpaid leave excludes both absence and overtime for covered work. Surface any conflicting attendance for authorised review without discarding it. A pending leave request flags the affected result for resolution before final use.
- **FR-032**: In open periods a correction, approved leave, cancellation or other change to relevant time evidence MUST invalidate dependent decisions for the old revision before they can be used again. Preserve earlier decisions for audit. Recompute from the new facts and require new approval for any remaining positive amount, even if the minute count is unchanged. Only approved and cancelled events enter the [versioned overtime digest](contracts/overtime.md#source-revision). Pending claims suspend eligibility separately. Freeze decisions in protected periods.
- **FR-033**: Serialise competing decisions against the same source result. If a correction and approval race, only an approval of the current evidence can remain effective. A failed correction MUST NOT invalidate a previously valid approval.

#### Time and leave facts for station 4.12

- **FR-034**: Define a read-only business interface for a verified tenant, employee, inclusive Gregorian date range and optional authorised branch filter. The filter may only narrow access. The later payroll consumer must establish its own payroll authority. Reading facts neither grants approval authority nor performs a payroll action. Use `readHistoricalAttendanceFacts` with fresh caller authority over the original evidence, even for inactive employees, changed assignments and inactive branches. Never require a subject's current access to past work.
- **FR-035**: Return one current result per scheduled occurrence and one day record for each approved or pending leave date without a shift. Never invent a shift to carry a day. Identify separate unmatched evidence as unresolved. The period view and 4.12 input MUST reconcile. Preserve identities and replacement revisions for corrected or cancelled sources even at zero contribution. Sign the cursor including server `asOf`, read leave and decisions in one statement and guarantee repeatability only for unchanged finished dates.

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
- **FR-037**: Count covered day units and attendance evidence at most once per employee and calendar date. Deduplicate by stable identity and take the current revision on reread. Never add an entire multi-day request to each date.
- **FR-038**: Before any dated leave or overtime mutation acquire `lockAttendancePeriods` first, then follow [atomic transition order](data-model.md#atomic-transition-order). Pending withdrawal and rejection take the barrier and skip the `employeePeriodsProtected` refusal because they change no approved fact or balance. For submission, approval, cancellation and every overtime decision recheck `employeePeriodsProtected` after waits for every affected range including overnight endpoints. Return 409 `PERIOD_PROTECTED` on protection or uncertain coverage. Only a slip for this tenant and employee linked to a processing or completed run protects that run’s calendar month, including dates after the slip ends (Q3). Excluded employees, draft runs and unlinked slips remain open. Keep 4.8 `periodsProtected` unchanged. No reopening here.
- **FR-039**: Provide time, day quantities, classifications and references only. Exclude private reasons, coordinates, staff files and salary fields. Do not compute rates, premiums, wage deductions, payment days, commissions, taxes or net pay. Never write runs, slips, accounts, payouts or journal entries. Before processing show a read-only monthly pending-items warning under payroll authority, with typed Arabic and English copy explaining the 4.12 pay boundary.

#### Audit, isolation and usability

- **FR-040**: Record every successful grant, type, allowance, request, coverage and overtime change with tenant, actor, subject, applicable branch, prior and new states, quantity, source references and authoritative time. Use `logActivityTx` for transactional activity history. Keep sensitive free text in authorised decision history and out of broad logs. Record the original allowance year, credit and before/after balance for each reversal, and distinguish the decision branch from the submitted branch on transferred requests.
- **FR-041**: Commit the business change, balance movement, affected revision, audit, applicable notice obligation and successful retry result together. A failure leaves no partial debit, credit, approval or success notice. Repeated notice delivery MUST NOT create duplicate inbox items.
- **FR-042**: Use distinct station 1.10 retry keys for deliberate changes. Recover an identical retained result after current authorisation, refuse changed intent or a different actor and preserve single-decision and balance guarantees beyond retry retention. Never queue offline approvals.
- **FR-043**: Use `withTenant` / `withTenantTransaction` or authenticated equivalents, explicit tenant predicates, verified same-tenant references, non-null `tenant_id` and enforced standard RLS for new tenant records. Validate every supplied identifier and include all operations in the branch and tenant coverage inventories.
- **FR-044**: Retain historical decisions and balances through ordinary deactivation. Both authorised permanent tenant deletion paths MUST remove the target's feature records, linked notices, retry evidence and audits in dependency order with normal triggers enabled. Preserve unrelated account notices and other companies.
- **FR-045**: Localise labels, reasons for refusal, calendar previews, empty states, status changes, conflicts and recovery instructions through matching typed `ar`/`en` i18n keys for Arabic RTL and English LTR. Use Gregorian dates, Latin digits and company formatting preferences. Explain statuses independently of colour.
- **FR-046**: Verify every changed screen at 390, 820, 1024 and 1440 px in both directions with no page overflow. Preserve phone table columns with smaller text and internal scrolling. Use `touchTarget`/`button` from `src/components/attendance/presentation.ts` for ≥44 × 44 px controls at every width. Verify the existing `main` export and assert both minimum-size classes in foundation. Follow project ui-sdk rules.

- **FR-047**: Use one fresh permission reader for `correctPastAttendance` and `approveLeaveOvertime` with separate grant sources and the same identity, module, effective role and denial rules. Recheck stored resources for replays. T015a selects the grant source. 4.8 T018a covers resource access and replay, reused by T017.
- **FR-048**: Deliver one migration, provisionally `drizzle/0175_salon_leave_overtime.sql` with journal `idx: 175` and `prevId` from the 0174 snapshot on `main`. At merge-time rebase use the next free number and update all metadata together as for 0174. Mirror every CHECK and enum in `src/lib/db/schema.ts`. Require zero drift from `npm run db:generate`. Restrict new `app_user` privileges to new tables. Never grant UPDATE or any other privilege on existing or global tables. Use transaction advisory locks or rows the role can already update. Exercise every application write and lock path under `SET ROLE app_user`.

### Key Entities *(include if feature involves data)*

- **Employee and approver**: Separate tenant-local `users` identities, with the employee linked to `employee_profiles` and the approver acting within current permissions and scope.
- **Personal approval grant**: A versioned owner-controlled grant for one company user. An effective role denial overrides it.
- **Leave type**: A company-defined paid or unpaid category measured in calendar days.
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
- **SC-008**: Every unchanged finished period reconciles to its dated details on repeated reads and adjacent-month comparisons. No approved leave date appears as an absence. Every protected-period refusal leaves the affected facts unchanged.
- **SC-009**: Two-company, multi-branch checks show zero unauthorised disclosures, self-approvals, foreign references or out-of-scope decisions. Both deletion paths leave all surviving company records and unrelated notices intact.
- **SC-010**: All eight viewport and direction combinations pass for each changed screen. All scenarios leave payroll, commissions, POS cash, accounting and staff documents unchanged.

## Assumptions

### Baseline and inherited decisions

- `docs/pospay/specs/salon.md` §§4.8, 4.9 and 4.12 establish the station boundaries. `docs/pospay/user-journeys/salon/stations/4.9-leave-overtime.md` and `4.12-payroll-attendance-commission.md` are draft journeys. The Decisions table above governs.
- `src/lib/db/schema.ts` provides `users`, `account_tenants`, `employee_profiles`, `activities`, `branches`, `user_scopes`, `role_permission_overrides`, `module_access`, `activity_logs`, `idempotency_keys` and `account_notifications`. The account inbox is account-wide. Notices must identify their company safely and be reauthorised on opening.
- The schema includes `employment_status` value `on_leave` but no dated leave requests, entitlement history or overtime approvals. `salary_slips` already have `employee_profile_id`, `user_id`, period dates, `total_working_days` and `payment_days`. `payroll_runs` carry company month, year, filters and status. Neither record is an attendance source.
- `src/lib/payroll/compute-salary-slip.ts` already accepts working and payment days. Connecting the approved facts to that calculation, setting rates and handling monetary adjustments remain 4.12 work. No legal allowance, overtime rate or Kuwait labour rule is assumed.
- The merged 4.7/4.8 baseline is `0170_salon_qr_attendance` and `0174_salon_attendance_controls`. See [research](research.md) for the roster, results, grants, limits and period interfaces. Staff documents remain separate. Active employment and membership requirements are unchanged.
- The fixed seven-day submission window is independent of the attendance correction lookback. Only attendance can correct time evidence. An overtime decision cannot supply missing endpoints.

## Boundaries and constitution

- No automatic entitlements, medical attachments, appointment changes, employment status changes, external messaging, payroll calculation or production operation.
- Apply `.specify/memory/constitution.md` **1.1.1** and [release gates](tasks.md#phase-8--cross-cutting-verification-and-release). Two-tenant PGlite coverage and independent review are required. Every station `*.pg.test.ts` must meet the [deterministic race protocol](quickstart.md#concurrency-protocol).
