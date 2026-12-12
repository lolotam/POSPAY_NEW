# Feature Specification: Salon 4.6 — Commission Statement

**Feature Branch**: `feat/salon-4-6`

**Created**: 2026-12-12

**Status**: Draft

**Input**: User description: "Salon 4.6 Commission statement — per-staff statement with states DRAFT → APPROVED → PAID (reusing commission_payouts), approver and payer recorded, CSV export."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Prepare and reconcile a monthly commission statement (Priority: P1)

As a salon commission manager, I want to select a staff member and a calendar month, review their earnings and deductions across the company’s salon branches, and prepare a statement that explains exactly how much commission they earned.

**Why this priority**: The statement establishes the amount the company owes the employee. Approval, payment and export depend on accurate, traceable earnings.

**Independent Test**: Prepare a statement for an employee with earnings at two branches, a partial return and a void. Compare every included event and the signed total against the recorded commission ledger.

**Acceptance Scenarios**:

1. **Given** an employee earned KWD 12.500 and KWD 8.250 and incurred a KWD 2.750 clawback in the selected month, **When** the manager prepares the statement, **Then** it contains all three events and reports earnings of KWD 20.750, deductions of KWD 2.750 and net commission of KWD 18.000.
2. **Given** a service was performed by two employees, **When** either employee’s statement is prepared, **Then** it includes only that employee’s recorded commission share.
3. **Given** an employee worked at multiple salon branches, **When** a company-wide manager prepares the statement, **Then** all qualifying events for that employee, month and currency are included exactly once.
4. **Given** a November earning in Dubai and a return recorded in Kuwait at `2026-11-30T20:30:00Z`, **When** the manager reviews both months, **Then** November contains the earning and December contains the clawback, with the original November earning reference and date.
5. **Given** the earning branch’s timezone has subsequently changed, **When** either statement is reopened, **Then** its event attribution remains unchanged.
6. **Given** a first live month that started midway through the month, **When** the statement is generated, **Then** it includes only recorded live earnings and reversals, with no historical opening balance.
7. **Given** an existing draft, **When** its preparation is repeated, **Then** no duplicate statement or duplicate entitlement is created.
8. **Given** the selected employee has no commission events for the month, **When** the manager requests a statement, **Then** the system displays an empty state and creates no payout.

---

### User Story 2 - Approve a verified statement (Priority: P1)

As an authorized approver, I want to review the exact commission events and approve the statement so that the company has a permanent record of the amount authorized for settlement.

**Why this priority**: Approval establishes the company’s commitment to a specific amount and protects previously reviewed earnings from subsequent changes.

**Independent Test**: Open a prepared draft, approve it, reopen it after additional commission activity, and verify that the approved evidence, amount, approver and approval time remain unchanged.

**Acceptance Scenarios**:

1. **Given** an eligible draft, **When** an authorized approver confirms approval, **Then** its state becomes APPROVED and the system records the approver’s identity and approval time.
2. **Given** an additional qualifying event arrived after the draft was reviewed, **When** approval is attempted against the old totals, **Then** the system requires a fresh review before approval.
3. **Given** an approved statement, **When** a later-month return reverses one of its earnings, **Then** the approved statement remains unchanged and the clawback appears in its own statement month.
4. **Given** two approvers attempt to approve the same draft concurrently, **When** both requests finish, **Then** exactly one approval is recorded.
5. **Given** an approved statement, **When** someone attempts to change its amount, included events or approval identity, **Then** the change is refused.
6. **Given** approval is attempted before the agreed monthly cutoff, **When** the selected cutoff policy disallows approval, **Then** the statement remains DRAFT and the reason is displayed.

---

### User Story 3 - Pay an approved commission statement (Priority: P1)

As an authorized payer, I want to settle an approved statement once, record how it was paid and retain evidence of the payment so that the employee’s commission and company accounts reconcile.

**Why this priority**: Payment moves company money. Duplicate settlement, incorrect rounding or incomplete accounting directly affects the employee and the company.

**Independent Test**: Settle a prepared approved statement, retry the payment, and reconcile the recorded amount, payment evidence, accounting entries and any affected cash drawer.

**Acceptance Scenarios**:

1. **Given** an approved positive statement of KWD 18.000, **When** an authorized payer completes payment through an allowed method, **Then** the statement becomes PAID with KWD 18.000 settled, the payer’s identity, payment time, method and applicable reference.
2. **Given** two SAR earnings of 1.005 each, **When** the statement is settled, **Then** the exact statement total is 2.010 and the payment is SAR 2.01.
3. **Given** an exact statement total of SAR 10.005, **When** it is settled, **Then** the payment is SAR 10.01 and the original three-decimal evidence remains available.
4. **Given** a DRAFT statement, **When** payment is attempted, **Then** payment is refused without any accounting or drawer movement.
5. **Given** concurrent payment attempts or a retry following a lost response, **When** processing finishes, **Then** the statement has exactly one successful settlement and one set of financial effects.
6. **Given** a required accounting posting or cash movement fails, **When** payment is attempted, **Then** the statement remains APPROVED and no partial settlement survives.
7. **Given** cash payment is supported, **When** the payer has no eligible open shift, **Then** payment is refused and no cash movement occurs.
8. **Given** a PAID statement, **When** any further payment or status change is attempted, **Then** the original settlement remains unchanged.

---

### User Story 4 - Export a commission statement (Priority: P2)

As a commission manager, I want to export a staff member’s statement to CSV so that finance and the employee can reconcile the amount without re-entering the figures.

**Why this priority**: Export provides portable evidence for payroll preparation, reconciliation and employee enquiries.

**Independent Test**: Export a statement containing Arabic names, multiple branches, zero-value earnings and a reversal. Open the file in a spreadsheet and compare its contents with the displayed statement.

**Acceptance Scenarios**:

1. **Given** a statement in any supported state, **When** an authorized user exports it, **Then** the CSV identifies the employee, currency, period, statement number and state.
2. **Given** a statement containing earnings and reversals, **When** it is exported, **Then** every included event appears exactly once with the correct signed amount and source reference.
3. **Given** an approved or paid statement, **When** it is exported after subsequent commission activity, **Then** its exported financial evidence matches the frozen statement.
4. **Given** Arabic text, commas, quotation marks, line breaks or text that a spreadsheet could interpret as a formula, **When** the CSV is opened, **Then** text remains readable and correctly separated, and untrusted text is treated as text.
5. **Given** a statement spans several displayed pages, **When** it is exported, **Then** the file contains the complete authorized statement.

---

### User Story 5 - Protect commission information and preserve existing commissions (Priority: P2)

As a company owner, I want salary-related information restricted to authorized users and existing auto-service commissions preserved when salon statements become available.

**Why this priority**: The company may operate multiple activities. Sharing payout records must preserve confidentiality, calculation ownership and payment history.

**Independent Test**: Use two companies, multiple branches, an employee with both salon and auto-service activity, and users with different permission and branch grants. Verify visibility, available actions and historical records.

**Acceptance Scenarios**:

1. **Given** a user without the required commission permission, **When** they request another employee’s salon statement or export, **Then** access is refused.
2. **Given** a branch-limited commission manager, **When** they request a company-wide statement, **Then** access is refused before any statement details or totals are disclosed.
3. **Given** two companies, **When** a user submits another company’s employee, statement, branch or payment reference identifier, **Then** no foreign information is disclosed or changed.
4. **Given** a staff member has both salon earnings and approved auto-service commissions, **When** a salon statement is prepared or paid, **Then** the auto-service commissions remain unchanged.
5. **Given** a salon statement exists, **When** legacy payout actions are attempted against it, **Then** those actions cannot bypass the salon statement rules.
6. **Given** an employee was deactivated after earning commission, **When** an authorized manager prepares or settles the statement, **Then** the recorded earnings remain available.

### Edge Cases

- A staff member has only zero-value earnings.
- A month contains only reversals or has deductions exceeding earnings.
- A positive exact amount rounds to zero at payout precision.
- A subsequent return affects an already approved or paid earning.
- A qualifying event reaches the ledger after the statement for its attribution month has been approved.
- The event branch and original earning branch differ.
- Branch timezone settings change after the original earning.
- A company changes its currency between earning and payment.
- The selected month predates activation or contains only part of the first live month.
- An employee has been deactivated or reassigned to another branch.
- The same employee has salon and auto-service commissions in the same month.
- A payment request is repeated after the original request completed but its response was lost.
- The payer’s permission or branch access changes while the statement is open.
- The accounting period is closed, a required account is unavailable, or the payment method is invalid.
- A cash shift closes while payment is being confirmed.
- The exact total exceeds the supported monetary range.

## Requirements *(mandatory)*

### Functional Requirements

**Statement preparation and attribution**

- **FR-001**: The system MUST allow an authorized user to find and prepare a monthly salon commission statement for one company, one staff member, one currency and one Gregorian calendar month.
- **FR-002**: The system MUST provide statement history searchable by employee, statement month and state, with the statement number, currency, event count, net amount and current state.
- **FR-003**: The system MUST use the immutable salon commission events recorded by station 4.5 as the sole source of salon earnings and deductions.
- **FR-004**: The system MUST include all eligible recorded `earn`, `return` and `void` events, including zero-value events, exactly once in the applicable statement.
- **FR-005**: The system MUST use each event’s recorded `statement_month`. An earning belongs to its earning-branch business month. A reversal belongs to its event month in the original earning branch’s snapshotted timezone.
- **FR-006**: The system MUST preserve the distinction between statement attribution and pooled tier progress. Statement preparation and settlement MUST leave tier balances, session counts, pricing evidence and activation records unchanged.
- **FR-007**: The system MUST exclude historical activity that produced no live salon commission event. It MUST NOT reconstruct earnings from historical invoices, current plans or legacy commission records.
- **FR-008**: Each statement MUST show its employee, period, currency, statement number, state, event count, gross earnings, deductions and signed net commission.
- **FR-009**: Each statement event MUST identify its type, actual event time, business date, recorded timezone, earning and event branches, original sale and line, item, performer share and signed commission. A reversal MUST also identify the original earning and original earning date.
- **FR-010**: The system MUST prevent duplicate preparation from creating overlapping entitlements. Repeated preparation of the same draft MUST return or refresh that draft.
- **FR-011**: The system MUST distinguish a month with no events from a month whose recorded events sum to zero. A month with no events MUST NOT create a payout.

**Approval and settlement boundaries**

- **FR-012**: The salon statement lifecycle MUST follow `DRAFT → APPROVED → PAID`. The salon workflow MUST refuse skipped transitions, backward transitions and changes to a paid statement.
- **FR-013**: Drafts MUST be refreshable from the current eligible ledger events. Approval MUST verify that the event membership and amount still match the reviewed draft.
- **FR-014**: The system MUST establish an unambiguous monthly approval cutoff and preserve every event’s original attribution. [NEEDS CLARIFICATION: May managers approve an open month, and how must additional events attributed to an already approved month be settled?]
- **FR-015**: Approval MUST freeze the exact included events, signed amounts, currency, period, employee and approved total. Later commission events MUST NOT change these approved facts.
- **FR-016**: The system MUST record the authenticated creator, approver and payer, together with the corresponding action times. These identities and times MUST NOT be supplied or overridden by the person submitting the action.
- **FR-017**: The system MUST retain and display non-positive statement results without generating a negative payment. [NEEDS CLARIFICATION: How should negative balances, zero balances and positive amounts that round to zero be settled or carried forward?]

**Money and payment**

- **FR-018**: The system MUST calculate statement totals from the signed recorded amounts using exact integer thousandths. It MUST reject inconsistent submitted totals and amounts outside the supported range.
- **FR-019**: The system MUST preserve the existing three-decimal commission evidence for every supported GCC currency. It MUST perform no additional currency rounding on individual commission events.
- **FR-020**: The system MUST round the final payable amount once, half-up, at settlement. KWD, BHD and OMR use three decimals. SAR, AED and QAR use two decimals.
- **FR-021**: The statement MUST retain its exact net commission separately from the actual settled amount and expose any rounding difference for reconciliation.
- **FR-022**: The system MUST keep different currencies separate. It MUST refuse settlement when the recorded currency cannot be settled through the company’s current accounting configuration without conversion.
- **FR-023**: Payment MUST require an APPROVED statement, an authorized payer, a supported payment method and the applicable payment evidence. [NEEDS CLARIFICATION: Which payment methods must salon commission statements support in 4.6?]
- **FR-024**: A positive settlement MUST pay the entire authorized payable amount in a single operation. Partial payments, manual amount overrides and split settlements are outside this station.
- **FR-025**: A successful settlement MUST record the actual amount, currency, payment method, applicable reference, payer and payment time against the statement.
- **FR-026**: A successful settlement MUST follow the company’s applicable commission accounting rules. Its accounting entry MUST debit the commission expense or designated cost account and credit the actual payment account for the same amount, with the statement as the voucher reference.
- **FR-027**: Where accounting posting is required, missing configuration, a closed financial period, an invalid account or a failed posting MUST prevent settlement. A non-cash method MUST NOT silently become a cash payment.
- **FR-028**: If cash settlement is supported, it MUST require an eligible open shift, identify the paying branch and shift, respect available drawer cash and reduce expected cash exactly once.
- **FR-029**: A commission payment MUST NOT create a customer sale receipt, alter a customer invoice balance or affect sales revenue.
- **FR-030**: Settlement, required accounting entries and applicable drawer movements MUST succeed or fail together. A failed attempt MUST leave the statement APPROVED.
- **FR-031**: Repeated or concurrent preparation, approval and payment requests MUST NOT duplicate statements, approvals, settlements, accounting entries or drawer movements. A repeated action with conflicting facts MUST be refused.
- **FR-032**: A successful settlement MUST remain distinguishable from an approved unpaid amount for future payroll integration. Station 4.6 MUST NOT automatically add commission to salary slips.

**Authorization and compatibility**

- **FR-033**: The system MUST enforce the authenticated company and current effective permissions for every statement operation, including employee selection, list, detail, export, approval, payment and retries.
- **FR-034**: Company-wide salon statement management MUST require company-wide access and effective `manageCommissions` permission, subject to the payer authorization decision. Branch- or business-limited users MUST NOT receive incomplete company statements.
- **FR-035**: The system MUST verify that every referenced employee, event, statement, branch, payment account and shift belongs to the current company and falls within the relevant authorized scope.
- **FR-036**: The system MUST preserve ordinary event visibility rules for both the event branch and the earning branch. Statement preparation MUST NOT expose hidden commission events or pooled balances to restricted users.
- **FR-037**: The system MUST reuse `commission_payouts` for salon statement identity, lifecycle and settlement evidence while keeping salon and legacy auto-service entitlements independently identifiable.
- **FR-038**: The system MUST preserve existing auto-service commission calculation, payout creation, approval, payment, cancellation and historical reporting. Salon statements MUST NOT consume or modify legacy `commissions` records.
- **FR-039**: Existing payout history, employee self-service and legacy payout actions MUST NOT expose salon statements or permit actions beyond the salon authorization policy.
- **FR-040**: Staff deactivation MUST NOT remove previously earned commission or prevent an otherwise authorized settlement.

**Export and presentation**

- **FR-041**: Authorized users MUST be able to export a complete individual statement in DRAFT, APPROVED or PAID state as CSV.
- **FR-042**: The CSV MUST include statement identity, employee identity, attribution month, currency, state, event details, signed three-decimal amounts, source references, totals and applicable approval and payment evidence.
- **FR-043**: CSV exports MUST preserve Arabic and English text, use unambiguous dates and numeric values, escape special characters and prevent spreadsheet interpretation of untrusted text as formulas.
- **FR-044**: The CSV MUST reconcile exactly with the corresponding statement. Draft exports MUST identify their draft status. Approved and paid exports MUST use the frozen financial evidence.
- **FR-045**: The statement experience MUST support Arabic RTL and English LTR, Latin digits, Gregorian dates and the company’s display preferences while preserving recorded business-date attribution.
- **FR-046**: The experience MUST work at 390, 820, 1024 and 1440 px in both directions, without horizontal page scrolling. Tables MUST retain their columns with internal horizontal scrolling. Touch targets MUST be at least 44 px below 1024 px.
- **FR-047**: The system MUST distinguish loading, no activity, insufficient permission, stale draft, invalid transition, unavailable payment and failed settlement states. A failed action MUST explain what the user can correct without implying that payment succeeded.

### Key Entities *(include if feature involves data)*

- **Salon Commission Statement**: A numbered monthly record for one company, employee and currency. It contains the statement state, covered events, exact financial totals and lifecycle evidence.
- **Commission Event**: An immutable earning, return or void recorded by station 4.5. It supplies the signed commission, attribution month, source documents, employee, branches and original earning reference.
- **Statement Membership**: The relationship between a statement and its included commission events. It establishes which events were reviewed, approved and settled.
- **Approval**: The authenticated approver, approval time and exact authorized financial evidence.
- **Settlement**: The actual payment amount, currency, payment method, reference, payer, payment time and associated accounting and drawer evidence.
- **Staff Member**: The company employee whose recorded commission is being reconciled, including an employee who has subsequently been deactivated.
- **Outstanding Commission Balance**: Any amount that remains unsettled under the selected non-positive balance policy, with its original attribution preserved.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Every tested statement reconciles exactly to its eligible signed commission events, with zero missing or duplicated events.
- **SC-002**: All tested cross-month returns and voids appear in the correct statement month, including cases involving different branch timezones and subsequent timezone changes.
- **SC-003**: All six supported GCC currencies produce the expected payout amount, with zero discrepancies against independently calculated half-up settlement examples.
- **SC-004**: Every approved and paid statement retains the correct actor, action time and original approved financial evidence after subsequent commission activity.
- **SC-005**: Twenty simultaneous attempts to settle the same approved statement produce exactly one successful payment and one set of required financial effects.
- **SC-006**: Every tested failed settlement leaves the statement unpaid, with zero surviving partial accounting or drawer movements.
- **SC-007**: Across tests involving at least two companies and three branches, unauthorized users receive zero foreign or restricted statement records, totals, exports or successful actions.
- **SC-008**: Every exported statement matches its displayed financial evidence and includes 100% of its events, including statements containing at least 1,000 events.
- **SC-009**: At least 95% of statement views containing up to 1,000 events become usable within three seconds under representative operating conditions.
- **SC-010**: At least four out of five representative commission managers can prepare, verify and export a statement within two minutes without assistance.
- **SC-011**: All existing auto-service commission and payout acceptance scenarios retain their prior outcomes.
- **SC-012**: All eight required language and viewport combinations pass the statement preparation, review and export journeys without horizontal page overflow or inaccessible actions.

## Assumptions

### Product boundaries

- Station 4.6 covers monthly salon commission statements and direct settlement. Commission rule authoring belongs to 4.4. Earning and reversal computation belongs to 4.5. Salary-slip integration belongs to 4.12.
- The company-wide statement covers all of the employee’s qualifying salon branches in the same currency.
- The initial management experience uses existing commission permissions. Employee-facing salon statement self-service is outside this station unless separately authorized.
- Draft preparation is initiated by an authorized user. Scheduled generation and bulk approval or payment are outside scope.
- Manual earning adjustments, retroactive recalculation, payout cancellation, reopening approved statements, external bank-transfer initiation and foreign-exchange conversion are outside scope.
- Payment records a completed disbursement. It does not instruct an external payment provider to transfer money.
- The performance and usability targets are proposed acceptance targets for this station.
- The five decision cards accompanying this draft require resolution before planning. Recommendations are not recorded owner decisions.

### Existing product contracts and evidence

The following references establish the existing behavior on which this specification depends.

| Contract | Repository evidence |
|---|---|
| Station 4.6 requires per-staff statements, three states, existing payout reuse, recorded actors and CSV | `docs/pospay/specs/salon.md:166-167` |
| The 4.5 handoff defines signed events, event attribution, source evidence, immutable history and activation boundaries | `docs/pospay/specs/salon.md:143-164`, `docs/pospay/specs/salon-4-5-plan.md:158-160` |
| The owner requires scale-three commission storage and currency rounding only at payout | `docs/pospay/specs/salon.md:88`, `docs/pospay/specs/salon.md:246` |
| Existing earning records distinguish the statement month from the tier month | `src/lib/commissions/posting.ts:698-721`, `src/lib/commissions/posting.ts:917-932` |
| Reversals preserve the original earning’s timezone, source, parent and tier month while deriving their own statement month | `src/lib/commissions/reversals.ts:324-338` |
| The Dubai–Kuwait month-boundary example is covered by an existing test | `src/lib/commissions/__tests__/salon-4-5-reversals.pglite.test.ts:438-456` |
| Activation fixes the shared pool calendar. Accumulators track qualifying amount and sessions | `src/lib/db/schema.ts:3735-3776`, `src/lib/commissions/posting.ts:352-379` |
| The ledger stores event and earning branches, signed scale-three commission and attribution evidence. Its branch policy checks both branches and ordinary edits are prohibited | `drizzle/0158_salon_automatic_commission.sql:164-205`, `drizzle/0158_salon_automatic_commission.sql:379-395`, `drizzle/0158_salon_automatic_commission.sql:416-449` |
| Legacy commissions and payouts are separate records. Payouts already carry approval, payment and salary-slip references. The existing payout header has no currency or salon-origin field | `src/lib/db/schema.ts:3304-3342` |
| The shared payout lifecycle already includes draft, approved, paid and cancelled | `src/lib/db/schema.ts:33`, `src/app/api/commission-payouts/[id]/route.ts:142-176` |
| Legacy payout creation selects approved, unassigned commission records and generates a numbered draft | `src/app/api/commission-payouts/route.ts:200-243`, `src/lib/db/document-number.ts:67-74` |
| Legacy payment updates linked commissions and invokes commission accounting. Cancellation releases linked commission records | `src/app/api/commission-payouts/[id]/route.ts:199-226` |
| Existing payout eligibility includes deactivated employees who have unpaid approved commissions | `src/app/api/commission-payouts/options/route.ts:12-22` |
| Existing default `manageCommissions` roles are owner, manager and sales_manager. Accounting and own-commission permissions are distinct | `src/lib/auth/roles.ts:99-125`, `src/lib/auth/roles.ts:514-526` |
| Existing payout operations are company-wide. Restricted users are refused before company-screen reads | `src/lib/branches/scope.ts:149-169`, `src/lib/branches/scope-coverage.ts:379-381`, `src/lib/branches/scope-coverage.ts:891` |
| Employee self-service reads the authenticated employee’s existing payout records | `src/app/api/my/commissions/route.ts:18-37` |
| Legacy payment choices include cash, bank transfer and cheque | `src/app/c/[slug]/settings/commissions/page.tsx:1602-1609` |
| Existing commission accounting uses a commission payout voucher, a cost account and a payment account. It can skip posting or fall back to cash under certain configurations | `src/lib/accounting/auto-post.ts:2058-2139` |
| Existing accounting validates balanced entries, the fiscal period and active accounts | `src/lib/accounting/gl.ts:84-123` |
| Customer payment records belong to sales. The shift drawer calculation accounts for actual retained money | `src/lib/db/schema.ts:2766-2789`, `src/lib/pos/shift-drawer-cash.ts:1-18` |
| Existing payment handling associates cash with the collector’s open shift | `src/app/api/sales/[id]/payments/route.ts:420-483` |
| Existing retry protection distinguishes the original actor, request content and current scope | `src/lib/idempotency/server.ts:138-158`, `src/lib/idempotency/server.ts:203-226` |
| Supported currency precision is three decimals for KWD, BHD and OMR and two for SAR, AED and QAR | `src/lib/money/currencies.ts:37-48` |
| Payroll integration is a later station and existing salary computation can add commission to gross pay | `docs/pospay/specs/salon.md:184-185`, `src/lib/payroll/compute-salary-slip.ts:243-245` |

### Constitutional constraints

- Tenant isolation, explicit company filtering, verified ownership and two-company persistence tests are mandatory under `.specify/memory/constitution.md:18-27`.
- Exact money, server-calculated totals and single accounting and drawer effects are mandatory under `.specify/memory/constitution.md:29-39`.
- Persistence tests, delivery gates and migration discipline follow `.specify/memory/constitution.md:41-59`.
- Arabic-first responsive presentation and project component conventions follow `.specify/memory/constitution.md:61-70`.
- This station touches money and requires the corresponding heavy review and delivery gates under `.specify/memory/constitution.md:81-96` and `docs/pospay/specs/salon.md:27-28`.
