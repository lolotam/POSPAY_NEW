# Feature Specification: Station 4.8 — Attendance Location, Shifts and Lateness

> **Decision (owner, 2026-12-16): all business types**
>
> Station 4.8 follows 4.7 for every business type, including mixed companies. Use `isAttendanceEnabledFor` as the sole attendance enablement gate for location, shifts, lateness, reports, corrections and configuration. Keep all tenant, employee, permission and branch checks.
>
> Every new QR Clock In and Clock Out at an enabled branch requires a passing location check. Show authorised screens under HR through the existing lazy `GET /api/my/attendance/navigation`. Never filter attendance by business type or set `salonOnly`.
>
> **Decision (owner, 2026-12-16): reading age -30 to +30 seconds; phone clock up to 30 s ahead tolerated.** The reading age window at authoritative recording time runs from -30 s to +30 s. A phone clock up to 30 s ahead of the server clock is tolerated, so the server refuses only a reading older than 30 s, a reading more than 30 s ahead of the server clock, or a non-finite age. Outside that window the server refuses with `LOCATION_TIME`.

**Feature Branch**: `feat/salon-4-8`

**Created**: 2026-12-14

**Status**: Scope confirmed by the owner on 2026-12-16. Q1–Q8 remain in force.

**Input**: User description: "Station 4.8, attendance location (geofence/branch check for the QR punch), shift definitions and staff assignment, lateness/early-leave calculation, and the older-day manager corrections deferred from 4.7."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Clock in and out at the right branch (Priority: P1)

An employee confirms the branch and scans its rotating QR. The system checks a single location reading and tells the employee whether attendance was recorded. The same check applies on departure. A nearby branch cannot accept the punch on the selected branch’s behalf.

**Why this priority**: Station 4.7 alone cannot distinguish a scan at the branch from a live copy shared elsewhere. The branch needs an additional check without tracking staff throughout the day.

**Independent Test**: Use a current 4.7 challenge, an eligible employee with no assigned shift and two nearby branches. Control the phone's reading and vary the branch, accuracy and time independently. Check personal status after every attempt.

**Acceptance Scenarios**:

1. **Given** a manager authorised for branch A, **When** they save its centre and permitted radius and reopen the settings, **Then** the same values appear for A and branch B is unchanged.
2. **Given** a 100 m radius and a fresh accurate reading exactly 100 m from A with accuracy 50 m and reading age within -30 to +30 seconds, **When** the employee confirms A and scans its valid QR, **Then** one interval opens at A and the employee sees the recorded branch and local time.
3. **Given** the same QR but a reading 101 m away inside B, **When** the employee tries again with no open interval, **Then** the refusal explains that they are outside A without exposing its coordinates, changing branches or consuming a punch.
4. **Given** overlapping areas, **When** the employee selects A but scans B's QR, **Then** the branch mismatch prevents attendance even if the employee may work at both.
5. **Given** denied, stale, unavailable or imprecise location, **When** the location check fails, **Then** the employee can retry or seek manager assistance. No code entry, upload or unverified employee punch is offered.
6. **Given** an open interval at A at closing time, **When** the employee scans a valid later QR at A to leave, **Then** only a fresh, accurate in-area reading closes it once. Outside A, a denied reading or a QR at B leaves it open.
7. **Given** a successful punch whose response was lost, **When** the still-authorised employee retries the same action after expiry, **Then** the original confirmation is recoverable without collecting a second reading or creating another action.

---

### User Story 2 - Publish a roster staff can rely on (Priority: P1)

A manager names a shift, chooses its branch and hours, and assigns staff for specified dates or weekdays. Each employee can see when and where to work, including a finish on the next date.

**Why this priority**: Employees need a schedule before a manager can distinguish a late arrival from an unscheduled visit.

**Independent Test**: With no attendance records, assign a night shift to a staff member with access to two branches. Open their schedule, try conflicting assignments and change a future occurrence.

**Acceptance Scenarios**:

1. **Given** an eligible employee, **When** the manager assigns Sunday and Tuesday from 20:00 to 02:00 for two complete weeks, **Then** four occurrences appear, each with its start date, next-day end, branch and local zone.
2. **Given** a 20:00–02:00 assignment, **When** another manager tries to start a second shift at 01:30 the next day in the same zone, **Then** the conflict prevents publication. A 02:00 start on a different working date has no overlap. A separate afternoon assignment on the original working date is refused even across branches.
3. **Given** an overlapping assignment at a branch the manager cannot read, **When** they try to publish a conflicting roster, **Then** they see a scheduling conflict without that branch's name, times or staff list.
4. **Given** a published shift already worked and another next week, **When** the manager changes future hours, **Then** the employee sees the new future hours and the completed shift keeps its original schedule.
5. **Given** two eligible colleagues, **When** one checks their schedule, **Then** only their own authorised assignments are visible and neither employee can change a roster through self-service.

---

### User Story 3 - Explain late arrivals and early departures (Priority: P1)

A branch manager reviews attendance by date. A staff member can see which scheduled and actual times explain their own result. A missing punch remains visibly unresolved.

**Why this priority**: Attendance exceptions must be understandable before anyone uses them for leave, overtime or payroll review.

**Independent Test**: Supply fixed assignments and 4.7 intervals with controlled instants, including manual endpoints, gaps, overnight work and missing records. Compare each result with the times on the roster.

**Acceptance Scenarios**:

1. **Given** a 09:00–17:00 shift published with company grace set to 5 minutes, **When** the first arrival is 09:07 and final departure 16:49, **Then** the report shows 2 late minutes and 6 early minutes alongside the actual times.
2. **Given** the same shift, **When** the employee works 08:55–12:00 and 13:00–17:05, **Then** both exceptions are zero. Worked time is 430 minutes and excludes the gap.
3. **Given** a 22:00–06:00 shift over month end with 5 minutes of configured grace, **When** the employee finishes at 05:52, **Then** the start date owns one result with 3 early minutes. Both endpoint dates remain visible.
4. **Given** a recorded start with no finish, **When** the shift ends, **Then** the report shows an incomplete interval, without a guessed departure, final worked total or absence.
5. **Given** no assigned shift, **When** a valid QR punch succeeds, **Then** the manager sees “Without shift” and no lateness. A finished shift with no attendance appears separately as missing attendance.
6. **Given** an employee and a manager with different branch access, **When** they open the same date range, **Then** each sees only authorised results and the employee cannot inspect a colleague's times.
7. **Given** a company manager sets grace to 2 minutes for a new shift, **When** arrival is 3 minutes 59 seconds late and departure 2 minutes early, **Then** the result shows one late minute and zero early minutes. Earlier published results retain their grace.

---

### User Story 4 - Recover missing attendance from an earlier date (Priority: P2)

A manager discovers yesterday's missing finish or a missed visit after subsequent work has already been recorded. They preview the impact, enter a reason and confirm the correction. Reviewers can distinguish the original evidence from what was added later.

**Why this priority**: The same-day assistance in 4.7 cannot resolve an earlier date. A late report must remain traceable even after later attendance or a payroll run.

**Independent Test**: Seed an open interval from yesterday, a separate employee with a gap in closed history and a protected pay period. Use a recorder without an employee profile who holds the dedicated permission. Compare the original endpoints, personal status, reports and audit evidence before and after each attempt.

**Acceptance Scenarios**:

1. **Given** yesterday's open Clock In at A, **When** a permitted manager records a missing Clock Out effective yesterday after that start, **Then** the expected interval closes once, preserving the original start and recording who supplied the finish, when and why.
2. **Given** a completely missing visit between two finished visits under Q6, **When** the manager confirms both times, **Then** the report includes that visit exactly once as a historical adjustment. The later visits and latest personal punch stay unchanged.
3. **Given** an existing endpoint, **When** a manager attempts to move it, reopen it, delete it or add overlapping work at another branch, **Then** the original evidence and totals remain unchanged.
4. **Given** an owner-configured lookback of seven earlier dates, **When** the branch date is 14 December, **Then** 7 December is eligible and 6 December is refused. A finish on 14 December for a start on 13 December follows 4.7.
5. **Given** an otherwise valid correction touching a protected period under Q8, **When** the manager submits, **Then** the change is blocked with a payroll review message and no salary amount or protected record details.
6. **Given** two managers competing to close the same interval, **When** both confirm, **Then** only one change and matching audit commit. An authorised retry recovers that result.
7. **Given** a failed audit or a revoked grant, **When** confirmation is attempted, **Then** neither a partial correction nor a changed attendance result is visible.
8. **Given** only employee management rights, **When** a manager opens past corrections, **Then** access is refused. An owner grant to their role or directly to them enables a reasoned correction for another eligible employee within scope. No grant permits self-correction.

### Edge Cases

| Case | Required outcome |
|---|---|
| Missing branch centre, zero or out-of-range radius | Refuse the QR punch and direct staff to a manager. Never use a nearby or default branch. |
| A location check fails while the manager has no QR display | Allow the independently authorised 4.7 assistance path with a mandatory reason. Mark the endpoint manual and never describe it as location-verified. |
| Q2 reading within 30 s and indoor accuracy margin (owner decision 2026-12-24) | Accept accuracy ≤50 m when centre distance ≤ radius, and 50 < accuracy ≤150 m only when centre distance + accuracy ≤ radius (never subtract accuracy). Reject readings older than 30 s, more than 30 s ahead of the server clock, accuracy >150 m, or invalid readings. |
| Branch settings changed during a scan | Use the authorised settings at commitment. Never extend the signed window while obtaining a reading. |
| Active QR shared remotely or phone reports a false location | Treat the reading as device evidence only. Make no guarantee of physical presence. |
| Overnight shift with a second clock-in after midnight | Associate by actual overlap with the shift. Do not create a second scheduled day. |
| Repeated or nonexistent local clock time | Require an unambiguous offset for a repeated time and refuse a nonexistent time. Compare actual instants. |
| Branch timezone missing or invalid | Use the tenant zone. If neither is valid, use the shared Kuwait fallback. Previously recorded local evidence stays unchanged. |
| Same employee in Kuwait and Dubai | Check overlaps by instant across branches. Preserve each branch's local dates and offsets. |
| Shift ends exactly as another starts | Touching intervals have no overlap. A punch spanning both requires review before allocation. |
| A visit spans several assignments or several days with no clear match | Keep the visit intact and flag for review. Never count its minutes twice. |
| No punches before a scheduled finish | Show “Upcoming” or “In progress” as applicable. Never infer absence in advance. |
| Manager waits across local midnight | Recheck the business date after waiting. Require a fresh preview if the correction path or permitted range changes. |
| Unconfigured grace or lookback | Require explicit configuration before publishing a shift or accepting a historical correction respectively. Zero is explicit. No fixed grace or seven-day fallback. |
| Earlier correction crosses a month boundary | Check every affected period including the shift's reporting date. A protected period blocks the whole change under Q8. |
| Concurrent historical insert and live scan | Check both against the final chronology. Never create overlapping work or a second open interval. |
| Employee deactivation or transfer | Retain historical evidence. Reject new assignments or corrections without current eligibility and scope. |
| No network or uncertain response | Do not queue a punch or correction. Offer a status refresh and recovery of a committed operation. |

## Requirements *(mandatory)*

### Functional Requirements

#### Identity, authority and branch selection

- **FR-001**: The system MUST require an active company, an authenticated active tenant-local user and active `account_tenants` membership for account-backed actors. Resolve the actor from the session and refuse ambiguous identities.
- **FR-002**: Support all business types, including mixed companies. Use `isAttendanceEnabledFor({ tenantId })` for company operations. For each branch verify tenant ownership, active branch and active same-tenant parent activity, then require `isAttendanceEnabledFor({ tenantId, activityId })` with the verified parent ID. Apply this gate to navigation, selections, reads, previews, writes and replay. Fail closed if disabled or unresolved. Never test a company or activity business type.
- **FR-003**: Apply current company, activity and direct branch scope to every selection, detail, aggregate, write and replay. An empty scope returns no branches. An unresolved scope MUST fail closed. A roster does not grant branch access. Show authorised attendance screens under HR via the existing lazy `GET /api/my/attendance/navigation`. Navigation flags never authorise an API operation.
- **FR-004**: A punch, assignment or correction subject MUST be an active local user with an active `employee_profiles` record, applicable active membership and current access to the selected branch. Personal operations use the authenticated subject exclusively.
- **FR-005**: Require fresh `manageEmployees` with HR module access and branch scope for branch areas, shifts and management reports. Apply company and custom-role overrides. The owner and company-scoped managers with employee management and HR access configure company grace. Only the owner sets the company lookback and grants or revokes `correctPastAttendance` (“correct past attendance”) by role or individual. Earlier-day access requires that distinct effective permission, HR and branch scope. `manageEmployees` alone is insufficient. No employee profile is required to manage others.
- **FR-006**: `displayAttendanceQr` from 011, `manageStaffDocuments`, `viewPayroll` and cashier rights MUST confer no independent location, schedule, report or correction authority. Never expose confidential staff documents, salary fields or unrelated branch details.

#### Branch location and QR attendance

- **FR-007**: An authorised manager MUST be able to save, review and replace one branch centre and radius in metres. Default the radius to 100 m on creation. Require finite latitude from −90 to 90, longitude from −180 to 180 and radius 25–500 m inclusive. Audit changes and preserve prior settings on failure.
- **FR-008**: Require an in-area reading for every new QR Clock In and Clock Out at every enabled branch. Require the selected branch, signed branch and, for Clock Out, expected open interval branch to agree independently of location.
- **FR-009**: Explain why location is needed before a deliberate QR punch. Obtain one current reading per attempt. Stop on success, refusal, cancellation or leaving the screen. Never request staff location for display, personal status, manager entry or replay.
- **FR-010**: The server MUST validate finite geographic coordinates, positive accuracy ≤150 m and reading age from -30 through +30 seconds at authoritative recording time, tolerating a phone clock up to 30 s ahead (owner decision 2026-12-16). For accuracy ≤50 m, accept unrounded surface distance ≤ the authorised radius; for 50 < accuracy ≤150 m, accept only when unrounded surface distance + accuracy ≤ the authorised radius (owner decision 2026-12-24, `012-Q2-AMEND`). Never expand the radius by subtracting accuracy. Refuse a client verdict, malformed evidence or missing settings.
- **FR-011**: Save the check outcome and applicable setting revision for every successful new QR action. Distinguish pre-4.8 QR evidence without a location check from manual corrections. Never retain staff coordinates, precise distances or location histories in attendance, audits, retries, logs, caches or analytics. Restrict stored branch coordinates to authorised configuration.
- **FR-012**: A failed check MUST leave the open state, personal window and successful retry evidence unchanged. Show translated guidance for permission denial, unavailable or inaccurate readings, outside area, missing settings and expiry. Permit a fresh attempt and direct staff to manager assistance.
- **FR-013**: Retain 011's online signed QR, deliberate action, current window, subject eligibility, one open interval per tenant and employee, same-branch expected closure, throttling and shared QR/manual window protections. Never extend a token for location acquisition or permit employee-entered attendance.
- **FR-014**: A retained, authorised, identical committed retry MUST recover its original result without rerunning location or time eligibility. Changing the actor, branch, action, signed challenge or expected interval cannot reuse that result. The transient location sample is never part of a stored retry fingerprint. Do not require a saved position to recover status.

#### Shift definitions and staffing

- **FR-015**: Managers MUST be able to name a branch shift, set local start and finish times, assign eligible staff on one date or selected weekdays within an inclusive date range, and preview each occurrence before publication.
- **FR-016**: Reject blank names, invalid dates, reversed ranges, empty selections and identical start and end times. An earlier finish time means the next local date. Show both dates, branch and zone for overnight shifts.
- **FR-017**: Use `resolveEffectiveTimeZone({ branchTimeZone, tenantTimeZone })` from `src/lib/utils/date-format.ts` for branch operations. Use the valid branch zone, then tenant zone, then the resolver's `Asia/Kuwait` fallback. Determine business dates at local Gregorian midnight independently of device time.
- **FR-018**: Preserve the resolved zone, local date and time, offsets and corresponding instants for each published occurrence. Use its start date as the working date. Changing a zone or shift definition MUST NOT silently reinterpret published work or 011 evidence.
- **FR-019**: Allow one continuous shift per tenant, employee and local start date across all branches. Reject a second even without time overlap. Also reject overlapping instants across dates, branches and concurrent publications. Compare start-inclusive, end-exclusive instants. Show conflict details only within scope. Publish atomically. Staff clock out and back in for breaks within the same shift.
- **FR-020**: Permit explicit replacement or cancellation of future unstarted assignments without recorded work. Recheck eligibility and conflicts and retain who changed what and when. Retiring a definition prevents new assignments and preserves published history.
- **FR-021**: Staff MUST see only their own authorised dated roster and exceptions. Managers MUST be able to filter by authorised branch, staff member and date range. No schedule or POS opening is required to punch.

#### Attendance results and reporting

- **FR-022**: Match a completed positive-duration visit to one occurrence for the same tenant, employee and branch by positive overlap. Include the entire matched visit, including early arrival and work past the finish. Never allocate the same instant twice. Flag ambiguous, zero-length or unmatched evidence separately.
- **FR-023**: Group all clearly matched visits by occurrence. Use the earliest effective arrival and latest effective departure. Sum elapsed time in completed visits, excluding gaps. Compare instants before converting to whole minutes. Manual and QR evidence have equal weight.
- **FR-024**: Measure lateness from scheduled start to first arrival and early departure from last finish to scheduled end. Subtract the configured company grace independently at each end, clamp at zero and discard any final fraction of a minute. Show the grace applied. Never offset one against the other or change worked time for grace. Preserve the applicable policy on published occurrences.
- **FR-025**: Keep a result provisional until the occurrence ends and relevant visits close. Distinguish an open visit, no attendance after finish, unscheduled work and ambiguous evidence from an on-time result. Missing evidence MUST NOT generate a full-shift lateness value or a payroll deduction.
- **FR-026**: Provide a date-ordered manager report with employee, branch, working date, scheduled and actual endpoints, worked minutes, late and early minutes, source, correction indicator and unresolved state. Personal results MUST omit recorder identities and reasons.
- **FR-027**: Use the shared aggregate tenant zone for a multi-branch report's presentation. Preserve branch working dates and zones on each row. Never recompute a shift against a company-wide midnight.
- **FR-028**: Make the same authorised facts available to 4.9 by tenant, user, branch, occurrence and working date, with source references, revision, scheduled and worked durations, exceptions and completeness. Preserve the exact elapsed durations before display rounding so 4.9 can take whole minutes once. Retain unscheduled evidence separately. Leave coverage, approved overtime and final absence treatment belong downstream.

#### Earlier business days

- **FR-029**: Keep the 4.7 current-day operation and its date bound intact. Provide a separate historical workflow with explicit employee, branch, missing action or visit, offset-bearing effective times, preview of affected results and a trimmed reason of 1–500 Unicode code points. Refuse self-correction, bulk edits and future times.
- **FR-030**: Apply the owner-configured nonnegative whole number of previous Gregorian branch dates inclusively to each new earlier endpoint after any wait. Show the earliest eligible date. Require a reason and a different authorised recorder even for the owner. An overnight interval ending today still uses the current-day Clock Out rules.
- **FR-031**: For a missing next endpoint, preserve 011 chronology, single-open protection, expected same-branch interval for closure and one consumption in the real submission window. A missing start MUST be no earlier than the latest effective endpoint, including complete adjustments. Record manual attribution and never invent a historical QR or signing key.
- **FR-032**: Accept a fully missing earlier visit only as one complete, separately attributed historical adjustment with a positive duration in a verified gap. Check adjacent and open work across all branches. Include it once in derived history without inserting simulated punches into 011, consuming two live windows or changing live status.
- **FR-033**: Never overwrite, delete or reopen an existing endpoint or change an employee or branch on recorded work. Refuse stale previews, duplicate visits, inverted times and overlaps. An inaccessible conflict MUST disclose no branch, person or time details.
- **FR-034**: Check all affected working and endpoint dates against same-tenant `salary_slips` for the subject and relevant `payroll_runs` by period. Block processing and completed periods until formally reopened by payroll. Submitted slips or payment evidence also protect the period. Fail closed on uncertain coverage. Draft, failed or cancelled runs alone do not establish closure. Apply this guard to manual corrections and roster changes affecting dated facts, recheck at confirmation and share it with 4.9. A new live QR punch remains subject to its own window and location checks.
- **FR-035**: On success, retain the original evidence, effective local and absolute times, actual recording time, subject, recorder, reason, branch, prior and revised results and affected source references. Make an adjustment visible by effective working date and separately traceable by recording date.
- **FR-036**: Recompute each affected report result once and change its revision. Signal affected 4.9 decisions for re-evaluation once that station consumes the facts. Never implicitly approve overtime, reverse leave, rewrite a salary slip or reopen payroll.

#### Reliability, isolation and presentation

- **FR-037**: Require a distinct station 1.10 retry key per deliberate management change. Reauthorise retained results and reject changed intent under a reused key. Preserve 011 QR retry semantics. Concurrency and expired retry retention MUST NOT defeat duplicate or chronology checks.
- **FR-038**: Commit each management change, updated facts, successful retry evidence and attributable `logActivityTx` audit together. On failure roll back all effects. Rejections and replays produce no duplicate success audit. Keep sensitive reasons out of general reports, diagnostics and retry payloads.
- **FR-039**: Use `withTenant` / `withTenantTransaction` or authenticated equivalents, explicit tenant predicates, tenant-qualified references and non-null `tenant_id` with enforced standard RLS for new tenant records. Validate all supplied identifiers. Include new operations in branch and tenant coverage without widening exemptions.
- **FR-040**: Preserve records through ordinary deactivation. Both authorised permanent tenant deletion paths MUST remove dependent settings, schedules, corrections, results, audits and retry evidence for that tenant alone with normal triggers enabled.
- **FR-041**: Translate every prompt, status, error, recovery and confirmation for Arabic RTL and English LTR. Use Latin digits, Gregorian dates and company date and clock preferences. Present exceptions in words as well as any colour.
- **FR-042**: Verify 390, 820, 1024 and 1440 px in both directions. Prevent page overflow, keep touch targets at least 44 × 44 px below 1024 px and preserve all phone table columns with smaller text and internal scrolling. Follow the project ui-sdk rules.

### Key Entities *(include if feature involves data)*

- **Employee and recorder**: Existing tenant `users` identities. The employee's unique tenant/user profile establishes eligibility. The authenticated recorder remains independently attributable.
- **Attendance branch**: Existing `branches` site with its parent `activities` record, timezone and current grants. Its proposed attendance area has a centre, radius and revision.
- **Shift definition and assignment**: Reusable branch hours and a specific employee's dated occurrence with preserved calendar evidence. Neither is a cash drawer shift.
- **Attendance interval and window consumption**: Station 011's `attendance_records` and `attendance_window_consumptions` pair effective instants with separate immutable source, recorder, recording time and submission evidence per endpoint.
- **Historical correction**: Evidence of a manager-supplied missing action or a separately recorded complete visit, with the effective dates and affected result revisions.
- **Attendance result**: One occurrence's scheduled and observed times, worked duration, exceptions and completeness, traceable to the source visits.
- **Period evidence**: Existing employee slips and company payroll runs used solely to determine whether changes are safe under Q8.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: At least 19 of 20 eligible trials per action (Clock In and Clock Out) with a valid QR, location permission and a usable in-area reading complete within 15 seconds of initiating the scan.
- **SC-002**: Across at least 30 boundary, stale, denied, inaccurate, expired and wrong-branch trials, every decision matches the selected rules. Every refusal leaves personal status and window consumption unchanged.
- **SC-003**: No tested display, personal report, audit, diagnostic or retained retry contains an employee's coordinates. No location collection continues after the attempted action ends.
- **SC-004**: In 20 roster exercises including overnight and cross-zone work, all genuine overlaps are blocked and every permitted assignment appears on the correct employee's schedule.
- **SC-005**: All reference shifts reconcile to the minute for grace boundaries, early departure, multiple visits, mixed sources, midnight, timezone changes and daylight-saving transitions. No incomplete result becomes a final absence.
- **SC-006**: At least 9 of 10 managers can identify the employee, affected working date and explanation of a late or incomplete result within one minute without inspecting raw records.
- **SC-007**: Across 50 competing, interrupted and replayed changes there are zero duplicate visits, overlapping assignments, overwritten endpoints or duplicate success audits. Every committed correction has exactly one corresponding audit.
- **SC-008**: All tests of self-correction, revoked access, earlier-date limits, protected periods and failed audits leave zero unauthorised effects. Every accepted correction reconciles to a revised report and preserves the original evidence.
- **SC-009**: Two-company tests demonstrate zero cross-company or out-of-scope disclosures or writes. Include a restaurant with enabled and disabled access, lazy HR navigation and a geofenced QR punch. Both permanent deletion flows preserve every surviving company's records.
- **SC-010**: Every changed screen passes all eight viewport and language combinations. No scenario changes POS shifts, cash, commissions, payroll or leave balances.

## Assumptions

### Baseline and inherited decisions

- The roadmap is `docs/pospay/specs/salon.md` §§4.7–4.9 and 4.12. The draft walk-through in `docs/pospay/user-journeys/salon/stations/4.8-location-shifts-lateness.md` supplies examples. The owner answers below govern.
- In this checkout `src/lib/db/schema.ts` defines the branch, scope, employee, document, audit, retry and payroll records. `branches.address` is text. There is no branch fence or employee shift roster. `pos_opening_entries` and `pos_closing_entries` concern POS operations.
- Station 4.7 shipped `drizzle/0170_salon_qr_attendance.sql`, the [four attendance tables](data-model.md#shipped-47-tables), `displayAttendanceQr` and the [011 clock](../011-salon-qr-attendance/contracts/clock.md). Both QR actions MUST use the existing `validatePunch(ctx)` in `src/lib/attendance/punch-policy.ts`. The [context extension](contracts/clock.md#single-punch-policy) adds geofencing at QR write only. No second punch entry point. Preserve `authorizeAttendance`, `isAttendanceEnabledFor`, token purpose `'attendance'` and the [lock order](data-model.md#atomic-transitions-and-derived-results) through `lockBranchSettings`. This station adds the location check excluded by 011 FR-054 and a distinct earlier-day workflow beyond FR-064.
- `src/lib/branches/scope.ts`, `src/lib/auth/roles.ts` and `src/lib/auth/require-fresh-permission.ts` define scope, role defaults and fresh authority. `manageEmployees` defaults to `owner`, `manager` and `hr_manager`.
- Station 4.13 (`specs/010-salon-staff-file/spec.md`, `src/lib/staff-documents/access.ts`) uses `manageStaffDocuments`. Its user can have a staff file without an employee profile. Document existence or expiry never determines attendance eligibility.
- `src/i18n/formatting.ts` defines aggregate presentation. The branch calculation always uses preserved occurrence and endpoint evidence.

#### Session 2026-12-13 — inherited from 011

| Decision | Binding answer | Source |
|---|---|---|
| Attendance subject | Active company user, active employee profile and active membership when account-backed. | Owner decisions |
| Manager assistance | Another eligible employee only, fresh employee management permission, mandatory reason, immutable attribution and transactional audit. The 4.7 entry path is limited to today. | PM approval |
| Calendar | Use Gregorian local midnight and the existing branch-first resolver. Preserve each endpoint's evidence. | PM clarification |

## Clarifications

- Session 2026-12-14 — owner (card), relayed by PM: Q1 Which punches? → B. Both QR Clock In and Clock Out require a reading inside the selected branch area.
- Session 2026-12-14 — owner (card), relayed by PM: Q2 Which limits? → A. Default 100 m, adjustable 25–500 m inclusive. Reading age from -30 through +30 seconds (owner decision 2026-12-16: phone clock up to 30 s ahead tolerated), accuracy 50 m or better, reading centre inside or on the boundary.
- Session 2026-12-16 — owner (card), relayed by PM: clock skew → reading age -30 to +30 seconds; phone clock up to 30 s ahead tolerated.
- Session 2026-12-24 — owner (live OQ-10 `012-Q2-AMEND`): indoor accuracy gate raised from 50 m to 150 m with conservative margin — `accuracyM <= 50` accepts `distance <= radiusM`; `50 < accuracyM <= 150` accepts only when `distance + accuracyM <= radiusM` (proving physical presence inside the branch radius without expanding the radius by subtracting accuracy); `accuracyM > 150` returns `LOCATION_ACCURACY`.
- Session 2026-12-14 — owner (card), relayed by PM: Q3 Who manages areas, schedules and reports? → A. People who can manage employees, within their branch access.
- Session 2026-12-14 — owner (card), relayed by PM: Q4 Which roster? → A. One continuous shift per employee per working date across the company. Overnight shifts are allowed. Clock out and back in for breaks.
- Session 2026-12-14 — owner (card), relayed by PM: Q5 How much grace? → CUSTOM. The company owner or managers configure the company grace period. Count only whole minutes beyond it.
- Session 2026-12-14 — owner (card), relayed by PM: Q6 What may be added? → A. A missing punch in time order or a complete missing visit in a clear gap. Originals never change.
- Session 2026-12-14 — owner (card), relayed by PM: Q7 Who corrects past attendance? → CUSTOM. The owner grants “correct past attendance” to a role or specific person and configures the lookback in days. Require a reason. Nobody corrects their own record.
- Session 2026-12-14 — owner (card), relayed by PM: Q8 When is a period protected? → A. Block corrections, leave changes and overtime decisions during payroll processing and after completion until payroll formally reopens the period.

## Boundaries and constitution

- Scope ends at attendance facts and correction history. No continuous monitoring, biometrics, unattended kiosk, bulk history editing, leave decision, wage calculation, deduction, payroll posting or appointment scheduling.
- Apply the current `.specify/memory/constitution.md` **1.1.1**. This draft grants no implementation or production authority.
- Later delivery requires two-tenant PGlite persistence coverage, PM-numbered contiguous transactional migrations with increasing journal time, the four constitutional gates and independent full review for location and tenant access.
