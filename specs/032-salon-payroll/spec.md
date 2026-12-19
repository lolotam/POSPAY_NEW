# Feature Specification — Salon 4.12 · Payroll with attendance and commission

**Feature Branch** `spec/salon-4-12-payroll` · **Created** 2026-12-19 · **Status** Draft, pending D1–D5 · **Tier** HEAVY

**Input** [Salon roadmap](../../docs/pospay/specs/salon.md) §§4.4–4.9 and 4.12, [draft journey](../../docs/pospay/user-journeys/salon/stations/4.12-payroll-attendance-commission.md) checks 1–14 and the owner's request to unlock Q3.

## Clarifications

### Session 2026-12-19

Repository answers only. The following are inherited decisions and constraints.

- Payroll is company work. Branch is an optional filter. One company salary and one set of approved statement editions cover the employee across branches.
- [011](../011-salon-qr-attendance/spec.md) and [012](../012-salon-location-shifts-lateness/spec.md) own visits, shifts and corrections. Missing evidence alone cannot deduct pay (012 FR-025).
- [013](../013-salon-leave-overtime/contracts/period-facts.md) supplies dated facts. Approved leave wins, pending leave withholds overtime and the overnight start date governs. Advisory counts may be unavailable. Keep the two existing protection rules distinct (owner, 2026-12-16).
- [003](../003-salon-commission-statement/spec.md) owns approval, carry, supplements and bank settlement (owner/PM, 2026-12-12). Payroll cannot approve a statement or report an unmade transfer.
- Salon Q3 deferred salary multiples to 4.12 (owner via PM, 2026-12-10). Enable them here. Preserve marginal tiers, override precedence and explicit reapplication of edited plans.

### Open policy cards

**[NEEDS OWNER DECISION]** All five [owner questions](owner-questions.md) remain open. Each PROVISIONAL label identifies a recommendation for review only. It also covers the corresponding model, contract and quickstart examples. Keep implementation on **HOLD** until T001 is complete.

- **PROVISIONAL (recommended default)** [D1](owner-questions.md#d1) — Require payroll confirmation for each final possible absence. Divide monthly Basic by calendar days. Deduct approved unpaid calendar units separately, including rest days, at most once per date.
- **PROVISIONAL (recommended default)** [D2](owner-questions.md#d2) — Use a 1× overtime rate. Pay `Basic × effective approved minutes / (calendar days × 480)` per occurrence. No statutory rate is assumed.
- **PROVISIONAL (recommended default)** [D3](owner-questions.md#d3) — Allocate every eligible edition to salary payable on submission. Block separate bank settlement until valid cancellation. Later approvals stay with 4.6.
- **PROVISIONAL (recommended default)** [D4](owner-questions.md#d4) — On the company processing day require balanced accrual when auto-post is on. Record a skip only for explicit OFF.
- **PROVISIONAL (recommended default)** [D5](owner-questions.md#d5) — Freeze monthly profile Basic at the first salary-priced earning per pool month, including explicit zero. Preserve posted earnings.

## User Scenarios & Testing

### User Story 1 - Review a monthly salary draft (Priority: P1)

Payroll staff need a dated explanation for each deduction. A missing scan can mean a correction is due.

**Independent Test** — Prepare a 30-day month for two active employees with Basic only, one transferred between branches. Review dates without any commission or posting.

**Acceptance Scenarios**

- **PROVISIONAL (recommended default)** [D1](owner-questions.md#d1) — Scenarios 2, 3 and 5 assume per-date confirmation and calendar-day reductions for Basic of 300.000 KWD in a 30-day month.
- **PROVISIONAL (recommended default)** [D2](owner-questions.md#d2) — Scenario 4 uses the same Basic and month at 1× with a 480-minute day.

1. **Given** staff in A and B, **When** payroll selects A or clears the filter, **Then** show the selected roster, prior slips and exclusions. Include all authorised original work for each selected employee once.
2. **Given** Basic 300.000 KWD and one finished scheduled absence candidate, **When** payroll confirms the date, **Then** show 10.000 less Basic and the calculation. Without confirmation deduct zero.
3. **Given** one paid and one unpaid approved date, **When** reviewing, **Then** show two covered dates, zero absences and a separate 10.000 unpaid reduction. A worked-on-leave conflict requires review.
4. **Given** 90 proposed minutes and 60 effectively approved on an overnight shift, **When** the month closes, **Then** credit 1.250 in the starting month only. Pending leave withholds that credit.
5. **Given** corrected time or cancelled leave, **When** refreshing, **Then** replace old quantities, show the change and invalidate affected confirmations.

### User Story 2 - Include approved commission once (Priority: P1)

Payroll staff need the same amount the statement would settle. Accounting needs to know which amounts remain eligible for bank payment.

**Independent Test** — Prepare a month with approved primary and supplemental statements, a draft and a bank-paid edition, with no attendance adjustments.

**Acceptance Scenarios**

**PROVISIONAL (recommended default)** [D3](owner-questions.md#d3) — Scenarios 1–3 assume the draft previews eligible editions and submission claims them.

1. **Given** payable approvals of 20.000 and 5.000 KWD, **When** calculating, **Then** add 25.000 exactly once, identify both editions and show why draft, carried, zero and paid amounts are excluded.
2. **Given** an open salary draft, **When** accounting records the transfer first, **Then** refuse the stale submission. Refresh removes that amount with a paid-by-bank explanation.
3. **Given** a submitted allocation, **When** accounting attempts bank settlement or another slip claims it, **Then** refuse both and show the payroll reference. A later supplement leaves the submitted slip unchanged.

### User Story 3 - Submit and correct payroll (Priority: P1)

A payroll processor needs a reliable liability and an accountant needs reversible evidence of each recovery.

**Independent Test** — Submit a salary-only run with a disbursed advance, retry after a lost response, cancel with a reason and reissue.

**Acceptance Scenarios**

- **PROVISIONAL (recommended default)** [D3](owner-questions.md#d3) — Scenario 4 releases commissions claimed at submission.
- **PROVISIONAL (recommended default)** [D4](owner-questions.md#d4) — Scenarios 3–4 assume processing-day posting when enabled, a recorded skip for explicit OFF and reversal only for posted entries.

1. **Given** pending items or unavailable warning counts, **When** opening confirmation, **Then** distinguish both counts from unavailable, allow confirmation and never convert uncertainty to a deduction.
2. **Given** 40.000 outstanding and a 15.000 instalment, **When** submitting twice, **Then** deduct 15.000 once, show 25.000 remaining, submit the slips and complete one run.
3. **Given** posting enabled, **When** a required account is missing or the fiscal period is closed, **Then** identify the problem and leave drafts, balances, allocations and books unchanged.
4. **Given** a completed unpaid run, **When** cancellation succeeds, **Then** retain the original, reverse its posted entries and recoveries once, release its commissions and permit a fresh issue. Refuse a failed reversal or paid cancellation atomically.

### User Story 4 - Set salary-based commission bands (Priority: P1)

A salon manager wants targets proportional to Basic without disclosing salaries to plan editors.

**PROVISIONAL (recommended default)** [D5](owner-questions.md#d5) — The independent test and scenarios 1–3 use profile Basic at the first salary-priced earning in the pool month.

**Independent Test** — Assign a 2.00× plan, post sales crossing its threshold, change Basic and reverse a sale without creating payroll.

**Acceptance Scenarios**

1. **Given** Basic 300.000 and a 10% marginal band from 2.00× with no base award, **When** qualifying sales move from 590.000 to 620.000, **Then** award 2.000 KWD.
2. **Given** missing salary evidence, **When** a sale requires that band, **Then** reject the operation without partial earnings. An explicit service price remains independent.
3. **Given** a salary change, **When** more sales post in the same pool month, **Then** retain that month's basis. Next month uses the new Basic. A return uses original evidence.

### User Story 5 - Download a private payslip (Priority: P2)

Staff need a readable record they can save. HR needs the same figures when answering questions.

**Independent Test** — Seed submitted slips for two users and a draft. Download in Arabic and English from HR and My Salary Slips.

**Acceptance Scenarios**

1. **Given** a submitted slip, **When** either authorised viewer downloads, **Then** an actual PDF opens offline with matching company, employee, period, components, adjustments, advance balance and net.
2. **Given** another employee, company, draft or cancellation, **When** a personal link is opened, **Then** reveal no slip or document. Revoke access on the next request.

### Edge Cases

Cover leap February, rest-day leave, midnight transfers, multiple visits per day, unavailable minutes, a page containing only unmatched visits, changed authority, mixed currencies, negative net, repeated cancellation and two concurrent processors.

## Requirements

### Functional Requirements

- **FR-001** Require fresh company payroll processing authority for mutations and evidence, payroll viewing authority for HR reads and own-slip authority for personal submitted slips. Isolate every company and validate every reference, including retries.
- **FR-002** Create one monthly draft per eligible active profile after optional branch, department and employment filters. Explain skips, prevent overlapping active slips and preserve historical branch and zone after transfer or termination.
- **FR-003** Replace the complete authorised period on refresh. Preserve dated evidence, corrections, unavailable values and unresolved items separately. Never count a repeated total or removed identity.
- **FR-004** Preserve paid leave. Never deduct from lateness, early departure, ambiguous, partial, pending, provisional or unscheduled work. **PROVISIONAL (recommended default)** [D1](owner-questions.md#d1) — Reduce Basic once per date for confirmed absence or approved unpaid leave.
- **FR-005** Exclude gaps, superseded decisions, leave, proposals and blocked minutes. Explain warnings before confirmation and retain existing payroll protections. **PROVISIONAL (recommended default)** [D2](owner-questions.md#d2) — Apply the 1× rate with a 480-minute day once per qualifying occurrence.
- **FR-006** Include only approved payable salon editions for the same employee, month and currency. Preserve exact due, rounded payable, difference, exclusions and attribution. Never recalculate sales or consume carry twice. **PROVISIONAL (recommended default)** [D3](owner-questions.md#d3) — Preview eligible editions without reserving them.
- **FR-007** Make payroll and bank mutually exclusive, including races and retries. **PROVISIONAL (recommended default)** [D3](owner-questions.md#d3) — Allocate at submission and reflect the claim in statement details and settlement availability without changing historical approval or bank evidence.
- **FR-008** Compute all components, gross, deductions, employer contributions, net and run totals on the server in integer minor units with half-up line rounding. Reject overrides, overflow, negative net and stale inputs.
- **FR-009** Recover disbursed salary instalments once on submission up to outstanding balance. Show before and after balances. Reverse only the cancelled recoveries.
- **FR-010** Process, cancel and retry atomically with attributable history. Freeze submitted evidence. Correction requires reasoned cancellation and reissue. Apply equivalent safeguards to individual creation and submission.
- **FR-011** Balance every voucher and reverse the original posting once. No drawer, bank initiation or salary disbursement. **PROVISIONAL (recommended default)** [D4](owner-questions.md#d4) — Post once per run on the company processing day unless explicitly OFF. Record the outcome.
- **FR-012** Enable positive salary multiples in hundredths in plan creation, editing, assignment and live pricing. Preserve frozen versions, pricing precision, scope, overrides, returns and salary privacy. **PROVISIONAL (recommended default)** [D5](owner-questions.md#d5) — Use the first salary-priced earning to fix the monthly basis.
- **FR-013** Provide real downloadable Arabic and English submitted payslips from the frozen breakdown. Exclude personal attendance evidence and other employees' data.
- **FR-014** Localise changed screens, warnings, explanations and errors. Use Latin digits, Gregorian dates, tenant settings, accessible controls and responsive tables in both directions.

### Key Entities

A run groups employee slips. A slip freezes component lines, advance recoveries and the evidence behind its net.

- **PROVISIONAL (recommended default)** [D1](owner-questions.md#d1), [D2](owner-questions.md#d2) — Freeze dated confirmations, reductions and overtime rates on the slip.
- **PROVISIONAL (recommended default)** [D3](owner-questions.md#d3), [D4](owner-questions.md#d4) — Link submission allocations and the run's posting or skip record.
- **PROVISIONAL (recommended default)** [D5](owner-questions.md#d5) — Keep the monthly salary basis in the commission pool independently of the slip.

## Success Criteria

Reconcile these fixture assumptions with the owner answers before testing.

- **PROVISIONAL (recommended default)** [D1](owner-questions.md#d1), [D2](owner-questions.md#d2) — SC-001 and SC-003 use the proposed day and overtime calculations.
- **PROVISIONAL (recommended default)** [D3](owner-questions.md#d3), [D4](owner-questions.md#d4) — SC-001 and SC-002 use submission-time claims and conditional posting.
- **PROVISIONAL (recommended default)** [D5](owner-questions.md#d5) — SC-003 uses the Basic frozen at first use for threshold fixtures.

- **SC-001** All 14 journey checks pass under signed policy. A 50-person fixture reconciles every employee and run to the smallest currency unit with zero duplicate days.
- **SC-002** In 50 competing or repeated submissions, settlements and cancellations, no double allocation, recovery or voucher survives. Every failed posting leaves zero partial effects.
- **SC-003** All six GCC currency fixtures, threshold boundary examples, cross-month reversals and corrected periods match independently calculated amounts.
- **SC-004** Two companies, three branches and revoked grants produce zero unauthorised records, amounts, retries or PDF bytes.
- **SC-005** Both languages at 390, 820, 1024 and 1440 px pass every changed screen. Both PDFs open offline and match every submitted amount, including multi-page slips.

## Assumptions

This station targets monthly salon payroll. Preserve other businesses and historical documents. No new attendance editor, legal entitlement, salary payment method, automatic transfer, package commission or reopening of a bank settlement. [Policy and readiness](checklists/analysis.md) govern implementation.
