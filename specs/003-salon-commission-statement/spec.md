# Feature Specification: Salon 4.6 — Commission Statement

**Feature Branch**: `feat/salon-4-6`

**Created**: 2026-12-12

**Status**: Clarified — ready for implementation planning

**Input**: Salon 4.6 Commission statement — per-staff statements with DRAFT → APPROVED → PAID, reuse of `commission_payouts`, recorded approval and payment actors, and CSV export.

## Clarifications

### Session 2026-12-12

- Q: How should negative balances, exact-zero balances and positive amounts that round to zero be settled? → A: Q1 A, owner/PM. Carry negative balances and positive amounts below payable precision forward using the three-decimal money helpers. Close exact-zero statements without payment. Preserve traceable carry-forward and prevent double recovery.
- Q: When may a statement be approved, and how are late events handled? → A: Q2 A, owner/PM. Approve only after the month closes in every applicable earning-branch timezone. Put late events in a supplemental statement for their original attribution month.
- Q: Which payment methods must station 4.6 support? → A: Q3 A, owner/PM. Bank transfer only, with a required reference. Cash payout is a named follow-up after station 3.5 lands. It must reuse that station’s pay-out movement and approval rule.
- Q: Who may approve and pay a statement? → A: Q4 A, owner/PM. `manageCommissions` approves and `manageAccounting` pays. One person may perform both actions when holding both permissions.
- Q: Must accounting posting succeed before a statement becomes PAID? → A: Q5 B, owner/PM. When auto-post is ON, successful posting is mandatory. Missing accounts, a closed period or failed posting block payment. When OFF, bank settlement may become PAID without a voucher and records `posting skipped: auto-post off`. Use the shared posting decision defined in the layaway specification, R05.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Prepare and reconcile a monthly commission statement (Priority: P1)

As a salon commission manager, I want to select a staff member and a calendar month, review their earnings and deductions across the company’s salon branches, and prepare a statement explaining the commission due.

**Why this priority**: Approval, payment and export depend on accurate, traceable earnings.

**Independent Test**: Prepare a statement for an employee with earnings at two branches, a partial return and a void. Compare every included event, carried balance and signed total against recorded evidence.

**Acceptance Scenarios**:

1. **Given** earnings of KWD 12.500 and KWD 8.250 and a KWD 2.750 clawback, **When** the manager prepares the statement, **Then** it reports earnings of KWD 20.750, deductions of KWD 2.750 and net commission of KWD 18.000.
2. **Given** a service performed by two employees, **When** either employee’s statement is prepared, **Then** it includes only that employee’s recorded commission share.
3. **Given** an employee worked at multiple salon branches, **When** a company-wide manager prepares the statement, **Then** all qualifying events for that employee, month and currency are included exactly once.
4. **Given** a November earning in Dubai and a return recorded in Kuwait at `2026-11-30T20:30:00Z`, **When** the manager reviews both months, **Then** November contains the earning and December contains the clawback, including the original earning reference and date.
5. **Given** the earning branch’s timezone subsequently changed, **When** either statement is reopened, **Then** event attribution remains unchanged.
6. **Given** the first live month started midway through the month, **When** the statement is generated, **Then** it includes only recorded live earnings and reversals, with no reconstructed historical opening balance.
7. **Given** an existing draft, **When** preparation is repeated, **Then** the existing draft is returned or refreshed without duplicating entitlements.
8. **Given** the employee has no eligible new commission events for the selected month, **When** the manager requests preparation, **Then** the system displays an empty state and creates no payout. Outstanding carry remains visible and unconsumed.
9. **Given** a previous approved statement carried KWD −3.000 and the selected month earned KWD 10.000, **When** the manager prepares the new statement, **Then** it shows current net KWD 10.000, opening carry KWD −3.000 and exact amount due KWD 7.000.
10. **Given** recorded events sum to zero, **When** the statement is prepared, **Then** every event remains visible and the result is distinguishable from an empty month.

---

### User Story 2 - Approve a verified statement (Priority: P1)

As an authorized approver, I want to review the exact commission events and carried balances before approving the statement so that the company retains permanent evidence of the authorized amount.

**Why this priority**: Approval establishes the amount eligible for settlement and protects reviewed evidence against later changes.

**Independent Test**: Approve a closed-month draft, reopen it after additional commission activity, and verify that its original evidence, amounts and approval identity remain unchanged. Prepare the resulting supplemental statement independently.

**Acceptance Scenarios**:

1. **Given** an eligible draft and a company-wide user holding `manageCommissions`, **When** approval succeeds, **Then** the statement becomes APPROVED and records the authenticated approver and server approval time.
2. **Given** an additional qualifying event arrived after review, **When** approval is attempted against the old draft, **Then** approval is refused until the refreshed evidence has been reviewed.
3. **Given** an approved statement, **When** a later-month return reverses an included earning, **Then** the approved evidence remains unchanged and the clawback belongs to its own statement month.
4. **Given** two concurrent approval attempts, **When** both finish, **Then** exactly one approval is recorded.
5. **Given** an approved statement, **When** someone attempts to change its amount, membership, carry or approval identity, **Then** the change is refused.
6. **Given** November has closed in Dubai and remains open in Kuwait, **When** both earning timezones apply to the employee’s November statement, **Then** approval remains unavailable until November has closed in Kuwait.
7. **Given** an event becomes visible after November’s statement was approved, **When** November is prepared again, **Then** a separately numbered November supplemental statement contains the previously unclaimed event.
8. **Given** an approved net amount due of KWD −3.000, **When** approval completes, **Then** the statement records a recoverable carry of KWD −3.000 without a payment or voucher.
9. **Given** an exact amount due of KWD 0.000, **When** approval completes, **Then** the statement is closed without payment, payer, voucher or outstanding carry.
10. **Given** an exact amount due of SAR 0.004, **When** approval completes, **Then** the full SAR 0.004 is carried forward without payment.
11. **Given** two drafts preview the same outstanding carry, **When** one draft consumes the carry through approval, **Then** approval of the other draft requires a fresh review and cannot consume the same carry again.
12. **Given** a previous negative carry and current earnings cancel exactly, **When** the new statement is approved, **Then** the previous carry is consumed once and the new result closes at zero.

---

### User Story 3 - Pay an approved commission statement (Priority: P1)

As an authorized payer, I want to record a completed bank transfer for an approved statement once, with its reference and accounting outcome.

**Why this priority**: Payment moves company money. Duplicate settlement, incorrect rounding or incomplete required accounting directly affects reconciliation.

**Independent Test**: Settle an approved statement, retry the payment and reconcile the recorded amount, bank reference and accounting evidence under both auto-post settings.

**Acceptance Scenarios**:

1. **Given** an approved payable statement of KWD 18.000 and a company-wide payer with `manageAccounting`, **When** a completed bank transfer is recorded with a valid reference, **Then** the statement becomes PAID with KWD 18.000 settled, payer identity, payment time, method and reference.
2. **Given** two SAR earnings of 1.005 each, **When** the statement is settled, **Then** the exact total is SAR 2.010 and the payment is SAR 2.01.
3. **Given** an exact total of SAR 10.005, **When** it is settled, **Then** the payment is SAR 10.01 and the original three-decimal evidence and rounding difference remain visible.
4. **Given** a DRAFT statement, **When** payment is attempted, **Then** payment is refused without financial effects.
5. **Given** concurrent payment attempts or a retry following a lost response, **When** processing finishes, **Then** exactly one successful settlement and one applicable set of financial effects exist.
6. **Given** auto-post is ON and the accounts and period are valid, **When** payment succeeds, **Then** exactly one balanced commission payout voucher records the expense and bank movement.
7. **Given** auto-post is ON and a required account is missing, inactive, invalid or belongs to another company, **When** payment is attempted, **Then** the statement remains APPROVED without a settlement or surviving accounting effect.
8. **Given** auto-post is ON and the financial period is closed, **When** payment is attempted, **Then** payment is refused and the statement remains APPROVED.
9. **Given** auto-post is OFF, **When** a valid bank transfer is confirmed, **Then** the statement becomes PAID without a voucher and records `posting skipped: auto-post off`.
10. **Given** a blank bank reference, cash, cheque or another unsupported method, **When** payment is submitted, **Then** the request is refused without any financial effect.
11. **Given** an approved zero or carried result, **When** payment is attempted, **Then** the action is refused.
12. **Given** the same person holds both required permissions, **When** they approve and subsequently pay an eligible statement, **Then** both actions succeed and identify that person independently.
13. **Given** a PAID statement, **When** a conflicting payment or another status change is attempted, **Then** the original settlement remains unchanged.
14. **Given** an auto-post OFF settlement and a later switch to ON, **When** the original request is replayed, **Then** the original OFF result is returned without creating a voucher.

---

### User Story 4 - Export a commission statement (Priority: P2)

As a commission manager, I want to export an individual statement to CSV so that finance and the employee can reconcile it without re-entering figures.

**Why this priority**: Export provides portable evidence for payroll preparation, reconciliation and employee enquiries.

**Independent Test**: Export a statement containing Arabic names, multiple branches, zero-value earnings, a reversal and carried balances. Compare the complete file with the displayed statement.

**Acceptance Scenarios**:

1. **Given** a statement in any supported state, **When** an authorized user exports it, **Then** the CSV identifies the employee, currency, period, statement number, edition and state.
2. **Given** a statement containing earnings and reversals, **When** it is exported, **Then** every included event appears exactly once with the correct signed amount and source reference.
3. **Given** an approved or paid statement, **When** it is exported after subsequent commission activity, **Then** its financial evidence matches the frozen statement.
4. **Given** Arabic text, commas, quotation marks, line breaks or text resembling a spreadsheet formula, **When** the CSV is opened, **Then** text remains readable and correctly separated and untrusted text is treated as text.
5. **Given** a statement spans multiple displayed pages, **When** it is exported, **Then** the file contains the complete authorized statement.
6. **Given** carried balances, a closed-zero result, a supplemental statement or an OFF settlement, **When** it is exported, **Then** the CSV identifies the applicable disposition, carry sources, payment and posting outcome.

---

### User Story 5 - Protect commission information and preserve existing commissions (Priority: P2)

As a company owner, I want commission information restricted to authorized users and existing auto-service commissions preserved when salon statements become available.

**Why this priority**: Sharing payout records must preserve confidentiality, calculation ownership and payment history.

**Independent Test**: Use two companies, at least three branches, an employee with both salon and auto-service activity and users with different permission combinations. Verify visibility, actions and historical records.

**Acceptance Scenarios**:

1. **Given** a user without `manageCommissions`, **When** they request commission management, full statement detail or CSV, **Then** access is refused.
2. **Given** a branch- or business-limited manager or payer, **When** they request a company-wide statement operation, **Then** access is refused before statement details or totals are disclosed.
3. **Given** two companies, **When** a user submits another company’s employee, statement, event, branch or account identifier, **Then** no foreign information is disclosed or changed.
4. **Given** a staff member has both salon earnings and approved auto-service commissions, **When** a salon statement is prepared or paid, **Then** auto-service commissions remain unchanged.
5. **Given** a salon statement exists, **When** legacy payout actions or employee self-service reads are attempted against it, **Then** they cannot expose or modify it.
6. **Given** an employee was deactivated after earning commission, **When** an authorized manager prepares or settles the statement, **Then** recorded earnings remain available.
7. **Given** a company-wide user holds only `manageAccounting`, **When** they open the settlement queue, **Then** they can review the minimum approved payment evidence and pay eligible statements without gaining commission management or export access.
8. **Given** a user holds only `manageCommissions`, **When** they attempt payment, **Then** payment is refused.
9. **Given** a payer loses authorization after opening the statement, **When** they confirm or replay payment, **Then** the request is refused.

### Edge Cases

- Only zero-value earnings exist.
- Deductions exceed earnings or a month contains only reversals.
- A positive exact amount rounds to zero at payout precision.
- A previous carry is consumed completely, partially offset or carried into another later statement.
- No new events exist while a previous carry remains outstanding.
- Multiple supplemental statements exist for the same month.
- Additional events arrive during approval or after settlement.
- The event branch differs from the original earning branch.
- Branch timezone settings change after the original earning.
- Company currency changes between earning and payment.
- The selected month predates activation or contains part of the first live month.
- An employee is deactivated or reassigned.
- The same employee earns salon and auto-service commissions.
- A payment response is lost and the request is repeated.
- Permissions or branch access change while an action is open.
- An accounting configuration read fails or the configuration is absent.
- Auto-post changes during payment or after settlement.
- A required bank account is unavailable, a fiscal period is closed or the transfer reference is invalid.
- The exact total or final rounded settlement exceeds the supported monetary range.

## Requirements *(mandatory)*

### Functional Requirements

**Statement preparation and attribution**

- **FR-001**: The system MUST allow an authorized user to find and prepare a monthly salon commission statement for one company, staff member, currency and Gregorian calendar month.
- **FR-002**: Statement history MUST support employee, statement month and state filters and show statement number, edition, currency, event count, net amount, opening carry, amount due and state.
- **FR-003**: The immutable salon commission events recorded by station 4.5 MUST be the sole source of current salon earnings and deductions.
- **FR-004**: All eligible recorded `earn`, `return` and `void` events, including zero-value events, MUST be included exactly once across approved statements.
- **FR-005**: Attribution MUST use each event’s recorded `statement_month`. A reversal belongs to its event month in the original earning branch’s snapshotted timezone.
- **FR-006**: Statement operations MUST leave pooled tier balances, session counts, pricing evidence and activation records unchanged.
- **FR-007**: The system MUST exclude historical activity without a live salon commission event. It MUST NOT reconstruct earnings from historical invoices, current plans or legacy commission records.
- **FR-008**: Each statement MUST show its employee, period, currency, number, edition, state, event count, gross earnings, deductions, signed current net, opening carry and exact amount due.
- **FR-009**: Each event MUST identify its type, actual event time, business date, recorded timezone, earning and event branches, original sale and line, item, performer share and signed commission. A reversal MUST identify the original earning and its business date.
- **FR-010**: Repeated preparation MUST return or refresh the existing draft for the same company, employee, currency and month. A new edition is permitted only after the previous edition is approved and new unclaimed events exist.
- **FR-011**: A month without eligible new events MUST NOT create a payout or consume carry. A month with recorded zero-value events MUST remain reviewable.

**Approval and settlement boundaries**

- **FR-012**: The salon lifecycle MUST use `DRAFT → APPROVED → PAID`. Only an approved payable result can become PAID. An approved closed-zero or carried result is terminal for direct payment. Skipped transitions, backward transitions, cancellation and changes to paid statements MUST be refused.
- **FR-013**: Drafts MUST be refreshable. Approval MUST verify the reviewed event identities, amounts, carry sources, exact totals and statement identity against the current eligible evidence. Changed evidence MUST require fresh review even when the total is unchanged.
- **FR-014**: Approval MUST wait until the first instant of the following calendar month in every applicable snapshotted earning-branch timezone. A qualifying event arriving after approval MUST remain attributable to its original month and become eligible for a separately numbered supplemental statement.
- **FR-015**: Approval MUST freeze the included events, carry sources, signed amounts, currency, period, employee, approved total and disposition. Later activity MUST NOT alter these facts.
- **FR-016**: The system MUST record the authenticated creator, approver and applicable payer together with server-controlled action times. Clients MUST NOT supply or override those identities or times.
- **FR-017**: On approval, an exact negative balance MUST carry forward. Exact zero MUST close without payment. A positive amount that rounds to zero MUST carry forward at its full three-decimal value. Each carry MUST retain its source and may be consumed by exactly one later approved statement for the same company, employee and currency. Draft previews MUST NOT consume it.

**Money and payment**

- **FR-018**: The server MUST calculate all totals using exact integer thousandths and the existing three-decimal commission money helpers. It MUST reject inconsistent submitted totals, invalid precision and unsupported ranges.
- **FR-019**: Three-decimal evidence MUST be preserved for all supported GCC currencies without additional rounding of individual commission events or carried balances.
- **FR-020**: The final positive amount due MUST be rounded once, half-up, at currency precision for payment. KWD, BHD and OMR use three decimals. SAR, AED and QAR use two decimals.
- **FR-021**: The statement MUST retain exact current net, exact carry, exact approved amount due and actual settled amount separately. The signed settlement rounding difference MUST be available for reconciliation.
- **FR-022**: Currency streams MUST remain separate. Payment MUST be refused when the recorded currency differs from the company’s current settlement currency or would require conversion.
- **FR-023**: Payment MUST require an APPROVED payable statement, an authorized payer, `bank_transfer` and a nonblank bank-transfer reference.
- **FR-024**: A successful settlement MUST pay the entire authorized payable amount in one operation. Partial payments, manual amount overrides and split settlements are outside scope.
- **FR-025**: Successful settlement MUST record the actual amount, currency, method, bank reference, payer, payment time and posting outcome against the statement.
- **FR-026**: When auto-post is ON, payment MUST create one balanced `commission_payout` voucher debiting the designated commission cost account and crediting the actual bank account for the settled amount. The statement MUST be its voucher reference.
- **FR-027**: When auto-post is ON, missing or invalid accounts, a closed or unavailable financial period, a failed settings read or unsuccessful posting MUST prevent payment. A bank transfer MUST never fall back to Cash.
- **FR-028**: Station 4.6 MUST refuse cash and every other unsupported payment method and MUST NOT create drawer movements. Cash payout is a follow-up after station 3.5, reusing its pay-out movement and approval rule through the existing drawer path.
- **FR-029**: Commission payment MUST NOT create a customer receipt, alter customer invoice balances or affect sales revenue.
- **FR-030**: Payment and required accounting effects MUST succeed or fail in one transaction. When auto-post is OFF, payment MUST record `posting skipped: auto-post off` without a voucher. The shared `postIfEnabled` decision defined in the layaway specification R05 MUST govern both outcomes. A failed payment MUST leave the statement APPROVED.
- **FR-031**: Repeated or concurrent preparation, approval and payment MUST NOT duplicate statements, approvals, carry consumption, settlements or accounting entries. Conflicting retries MUST be refused. A valid replay MUST preserve the original posting outcome.
- **FR-032**: Paid, approved-payable, closed-zero and carried amounts MUST remain distinguishable for future payroll integration. Station 4.6 MUST NOT automatically add commission to salary slips.

**Authorization and compatibility**

- **FR-033**: Every operation, including employee selection, list, detail, export, approval, payment and replay, MUST enforce the authenticated company and current effective authorization.
- **FR-034**: Company-wide access and `manageCommissions` MUST be required for preparation, management history, full detail, approval and export. Company-wide access and `manageAccounting` MUST be required for the settlement queue and payment. A person holding both may approve and pay the same statement. Accounting-only users receive the minimum payment evidence required for settlement.
- **FR-035**: Every referenced employee, actor, event, statement, carry source, branch and accounting resource MUST belong to the current company and authorized scope.
- **FR-036**: Existing visibility rules covering both event and earning branches MUST remain effective. Restricted users MUST NOT receive incomplete company-wide results, hidden events or pooled balances.
- **FR-037**: The system MUST reuse `commission_payouts` for salon statement identity, lifecycle and settlement evidence, with an explicit distinction between salon and legacy auto-service payouts.
- **FR-038**: Existing auto-service commission calculation, creation, approval, payment, cancellation and historical reporting MUST retain their existing behavior. Salon statements MUST NOT consume or modify legacy `commissions`.
- **FR-039**: Legacy payout history, employee self-service, legacy payout mutations and related summaries MUST exclude salon statements.
- **FR-040**: Staff deactivation or reassignment MUST NOT remove previously earned commission or prevent otherwise authorized settlement.

**Export and presentation**

- **FR-041**: Authorized commission managers MUST be able to export a complete individual statement in DRAFT, APPROVED or PAID state as CSV.
- **FR-042**: CSV MUST include statement and employee identity, edition, attribution month, currency, state, disposition, event details, signed three-decimal amounts, source references, carry sources, totals and applicable approval, payment and posting evidence.
- **FR-043**: CSV MUST preserve Arabic and English text, use unambiguous dates and numeric values, escape special characters and prevent spreadsheet interpretation of untrusted text as formulas.
- **FR-044**: CSV MUST reconcile exactly with the corresponding statement. Draft exports MUST identify their draft status. Approved and paid exports MUST use frozen financial evidence.
- **FR-045**: The experience MUST support Arabic RTL and English LTR, Latin digits, Gregorian dates and company display preferences while preserving recorded business-date attribution.
- **FR-046**: The experience MUST work at 390, 820, 1024 and 1440 px in both directions without horizontal page scrolling. Tables MUST retain every column with internal horizontal scrolling. Touch targets MUST be at least 44 px below 1024 px.
- **FR-047**: The system MUST distinguish loading, no activity, insufficient permission, stale review, open month, invalid transition, carried balance, closed-zero result, unavailable payment and failed settlement. Failed actions MUST explain the corrective action without claiming success.

### Key Entities *(include if feature involves data)*

- **Salon Commission Statement**: A numbered monthly payout record for one company, employee, currency and edition, containing exact financial totals, lifecycle evidence and settlement disposition.
- **Commission Event**: An immutable station 4.5 earning, return or void with signed commission, attribution month, employee, branches and source evidence.
- **Statement Membership**: A relationship between a statement and an event or an earlier carried statement, identifying the evidence reviewed and claimed.
- **Approval**: The authenticated approver, approval time and frozen financial evidence.
- **Settlement**: The bank-transfer amount, currency, reference, payer, payment time and applicable posting evidence.
- **Staff Member**: The employee whose recorded commission is reconciled, including deactivated employees.
- **Outstanding Commission Balance**: A signed, approved amount carried into a later eligible statement, retaining its source and unique consumption relationship.
- **Supplemental Statement**: A subsequent edition for the original attribution month containing previously unclaimed events.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Every tested statement reconciles exactly to eligible signed events plus uniquely consumed opening carry, with zero missing events, duplicate events or double-recovered balances.
- **SC-002**: All tested cross-month returns, voids, month-close boundaries and late events use the correct attribution month and snapshotted earning timezone.
- **SC-003**: All six supported GCC currencies produce the expected payable amount against independently calculated half-up examples, including zero, negative, sub-unit and range-boundary cases.
- **SC-004**: Every approved and paid statement retains its correct actors, action times, approved evidence, disposition and original posting outcome after subsequent activity.
- **SC-005**: Twenty simultaneous settlement requests for one approved statement produce exactly one payment and the applicable accounting effects.
- **SC-006**: Every failed payment leaves the statement unpaid and produces zero surviving partial accounting or drawer movements. ON-success produces one voucher, ON-missing-account blocks payment and OFF-success records the required reason without a voucher.
- **SC-007**: Across at least two companies and three branches, unauthorized users receive zero foreign or restricted records, totals, exports or successful actions.
- **SC-008**: Every exported statement matches its displayed financial evidence and contains 100% of its events, including statements containing at least 1,000 events.
- **SC-009**: At least 95% of statement views containing up to 1,000 events become usable within three seconds under the repeatable measurement procedure in `quickstart.md`.
- **SC-010**: At least four of five representative commission managers can prepare, verify and export a statement within two minutes without assistance.
- **SC-011**: All existing auto-service commission and payout acceptance scenarios retain their prior outcomes.
- **SC-012**: All eight required language and viewport combinations pass preparation, review and export journeys without horizontal page overflow or inaccessible actions.

## Assumptions

### Product boundaries

- Station 4.6 covers monthly salon commission statements and recording completed bank-transfer settlements. Commission rules belong to 4.4, earning and reversal computation to 4.5, and salary-slip integration to 4.12.
- A statement covers all qualifying salon branches for the employee within the same currency.
- Employee-facing salon statement self-service is outside this station.
- Draft preparation is user-initiated. Scheduled generation and bulk approval or settlement are outside scope.
- Manual adjustments, retroactive recalculation, payout cancellation, reopening approved statements, external bank-transfer initiation and foreign-exchange conversion are outside scope.
- A carried balance remains outstanding until a later eligible statement consumes it. An empty month does not generate a carry-only payout.
- Supplemental statements preserve the original month. They do not reopen previous statements.
- Carry is applied to the next eligible approval for the same employee and currency with a later statement month or a later edition of the same month. Earlier frozen statements remain unchanged.
- A successful OFF settlement is final. A subsequent setting change does not automatically backfill its accounting entry.
- The named follow-up is **Salon commission cash payout after station 3.5**. It reuses the drawer pay-out movement and applicable approval rule.

### Existing product contracts and evidence

| Contract | Repository evidence |
|---|---|
| Station 4.6 scope | `docs/pospay/specs/salon.md:166-167` |
| 4.5 immutable event and attribution handoff | `docs/pospay/specs/salon.md:143-164`, `docs/pospay/specs/salon-4-5-plan.md:158-160` |
| Three-decimal storage and settlement rounding | `docs/pospay/specs/salon.md:88,246` |
| Earning and statement month distinction | `src/lib/commissions/posting.ts:698-721,917-932` |
| Reversal attribution and parent evidence | `src/lib/commissions/reversals.ts:324-338` |
| Dubai–Kuwait boundary test | `src/lib/commissions/__tests__/salon-4-5-reversals.pglite.test.ts:438-456` |
| Activation and pooled progress | `src/lib/db/schema.ts:3735-3776`, `src/lib/commissions/posting.ts:352-379` |
| Ledger schema, dual-branch scope and immutability | `drizzle/0158_salon_automatic_commission.sql:164-205,379-449` |
| Existing payout and commission records | `src/lib/db/schema.ts:3304-3342` |
| Shared payout lifecycle | `src/lib/db/schema.ts:33`, `src/app/api/commission-payouts/[id]/route.ts:142-176` |
| Existing payout creation and numbering | `src/app/api/commission-payouts/route.ts:200-243`, `src/lib/db/document-number.ts:67-74` |
| Legacy payment and cancellation | `src/app/api/commission-payouts/[id]/route.ts:199-226` |
| Deactivated employee eligibility | `src/app/api/commission-payouts/options/route.ts:12-22` |
| Effective commission and accounting permissions | `src/lib/auth/roles.ts:99-125,514-526` |
| Company-only screen rules | `src/lib/branches/scope.ts:149-169`, `src/lib/branches/scope-coverage.ts:379-381,891` |
| Employee self-service | `src/app/api/my/commissions/route.ts:18-37` |
| Legacy commission accounting | `src/lib/accounting/auto-post.ts:2058-2139` |
| Existing GL validation and persistence | `src/lib/accounting/gl.ts:84-201` |
| Shared conditional posting contract | `docs/pospay/specs/station-layaway-cash.md:122-129`, R05, local `lay-cash` worktree draft dated 2026-12-12 |
| Shared posting helper implementation location | `src/lib/accounting/post-if-enabled.ts`, absent from the inspected salon checkout, supplied once by the first landing station |
| Future drawer approval and pay-out path | `specs/001-drawer-cash-movements/spec.md`, Q1 and Q5, `drawer-cash-3-5` worktree |
| Retry ownership and replay checks | `src/lib/idempotency/server.ts:138-158,203-226,417-447` |
| Exact commission money helpers | `src/lib/commissions/engine/domain.ts:12-73`, `src/lib/commissions/rules.ts:175` |
| Currency precision | `src/lib/money/currencies.ts:37-48` |
| Payroll boundary | `docs/pospay/specs/salon.md:184-185`, `src/lib/payroll/compute-salary-slip.ts:243-245` |

### Constitutional constraints

- Tenant isolation, explicit company filtering, verified ownership and two-company persistence tests follow `.specify/memory/constitution.md` I.
- Exact money, server-calculated totals and single financial effects follow Principle II.
- PGlite persistence tests and delivery gates follow Principle III.
- Migration numbering and journal discipline follow Principle IV.
- Arabic-first responsive presentation and component conventions follow Principle V.
- Production access, secrets and repository safety follow Principle VI.
- Spec Kit delivery and heavy review follow Principle VII and `docs/pospay/PIPELINE.md`.
