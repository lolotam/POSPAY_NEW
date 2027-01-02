# Feature Specification — Station 3.5 · Drawer cash movements

**Feature Branch** `drawer-cash-3-5`

**Created** 2026-12-12

**Status** Clarified · 2026-12-12

> Design record recovered from the station branch. It describes proposed behavior. The [implementation plan](plan.md) records the design. Implementation, migration allocation, verification and rollout follow the current [delivery policy](../../docs/delivery-pipeline.md).

**Input** Record pay-ins, pay-outs, petty cash and safe drops during an open POS shift. Reconcile the physical drawer, the final shift report (Z) and the general ledger (GL).

## Clarifications

### Session 2026-12-12

| ID | Decision | Recorded by |
| --- | --- | --- |
| Q1 A + approval | Separate drawer permission for cashier, POS user, manager and owner on their own open shift. Option A sets the tenant approval limit to 0.000 by default. Only a cashier or POS user recording an original pay-out or safe drop strictly above it needs a different manager or owner to approve at confirmation. A manager or owner can record alone, including in a one-person shop. Reject explicit self-approval. The audit row records the approver ID and server approval time when approved (FR-015). | PM (owner-delegated, 2026-12-12) |
| Q2 A | Ordinary pay-ins and pay-outs share one company transfer clearing asset. | PM (owner-delegated, 2026-12-12) |
| Q3 A | Petty cash pays a minor expense against one configured expense account. | PM (owner-delegated, 2026-12-12) |
| Q4 A | Safe drops transfer cash to one separate company safe asset. Keep branch detail on each movement. | PM (owner-delegated, 2026-12-12) |
| Q5 B | Every accepted movement counts in expected cash. Sample automatic sales posting for each original and reversal at confirmation. ON requires an immediate balanced journal in the same transaction or the entire operation fails. OFF permits drawer-only recording without a journal or later catch-up. Refusal would block tenants without accounting. Each movement completes in one step, with no later lifecycle stage to balance. | PM (owner-delegated, 2026-12-12) |
| Q6 A | An in-scope manager or owner may make one linked, full, reasoned reversal on the same open shift. | PM (owner-delegated, 2026-12-12) |
| Q7 A | Accept new movements on every open shift from rollout. Preserve prior history without importing handovers. | PM (owner-delegated, 2026-12-12) |

The roadmap note “حد للفرق يحتاج موافقة المدير” applies here to individual pay-outs and safe drops. Closing variance rules remain separate. The tenant stores one three-decimal limit in company currency across all branches. When required, the second person verifies their credentials at the till after reviewing the exact handover. No pending movement exists. Refusal code `DRAWER_APPROVAL_REQUIRED` displays “Manager approval is required for this movement.” / “تتطلب هذه الحركة موافقة المدير.”

## User Scenarios & Testing

### User Story 1 — Record cash outside a sale (Priority P1)

A cashier receives change float, hands cash to a runner, pays a minor business expense or transfers cash to the safe. The cashier needs to explain each movement without creating an invoice.

**Why this priority** Each handover changes what the cashier must count.

**Independent test** Set the approval limit to KWD 8.000 and automatic posting ON with valid accounts for stories 1–3 unless overridden. Open a shift with KWD 10.000 and no sales. Use the register's shift actions to record these four separate handovers with reasons.

| Action | Reason | Amount (KWD) | Expected cash (KWD) |
| --- | --- | ---: | ---: |
| Pay-in | Additional float | 5.000 | 15.000 |
| Pay-out | Float sent to runner | 1.250 | 13.750 |
| Petty cash | Cleaning supplies | 0.375 | 13.375 |
| Safe drop | Midday deposit | 8.000 | 5.375 |

**Acceptance scenarios**

1. **Given** the open drawer, **when** the cashier confirms each row, **then** history shows four references in sequence order, cash in 5.000, cash out 9.625 and net −4.625. Sales, returns and sales count remain zero.
2. **Given** a lost response on the last handover, **when** the cashier retries even after close, **then** the same authorised attempt returns its original reference and no second drop occurs.
3. **Given** a closed, cancelled, missing, other cashier's or wrong register shift, **when** a new movement is attempted, **then** no cash or ledger effect occurs. A new branch's first movement also requires an open shift.
4. **Given** a 5.000 limit and sufficient cash, **when** a cashier or POS user records either a pay-out or a safe drop, **then** 4.999 and 5.000 pass without approval. At 5.001 refusal leaves cash, history and GL unchanged. With a distinct authorised manager's confirmation the cashier records one movement showing both identities, approval time and applied limit.
5. **Given** a 0.000 default limit and 10.000 available on a fresh shift per trial, **when** recording a 0.001 pay-out or safe drop, **then** apply the following tests with posting both ON and OFF. Repeat cashier cases for a POS user.
   - **(a)** A cashier submits without approval. Refuse with `DRAWER_APPROVAL_REQUIRED` and keep 10.000.
   - **(b)** A cashier obtains approval from a different eligible manager or owner. Accept once, leave 9.999 and verify the audit row identifies the cashier and contains the approver ID and server approval time.
   - **(c)** A manager or owner records on their own shift without an approver. Accept once, leave 9.999 and verify the audit row identifies the recorder with both approval fields null.
   - **(d)** The submitted approver is the recording user, including a manager or owner explicitly submitting themselves. Refuse with `DRAWER_APPROVAL_REQUIRED` and keep 10.000. Neither refusal creates a movement, success audit row or voucher.
6. **Given** the same limit, **when** a cashier records a pay-in or petty expense of 0.001, **then** neither needs approval.

### User Story 2 — Count the drawer and print Z (Priority P1)

A cashier must see the same expected amount when checking refund capacity, counting cash and reviewing the shift. A manager needs to explain differences after close.

**Why this priority** A missing safe drop would appear as a shortage and could allow an unaffordable refund.

**Independent test** Start with the four recorded movements above, opening cash 10.000 and card 0.000. Add a 3.250 cash sale tendered at 5.000 with 1.750 returned, a 6.125 card sale and a 1.000 cash refund against eligible cash tender.

**Acceptance scenarios**

1. **Given** this shift, **when** the cashier opens close, **then** cash kept from trade is 2.250, expected cash is 7.625 and expected card is 6.125. With actual cash 7.600 and card 6.125 the cash difference and total difference are both −0.025.
2. **Given** a drawer holding 5.375 and sufficient original refundable cash, **when** the cashier attempts a cash refund or withdrawal of 5.376, **then** it fails. Exactly 5.375 succeeds in either independent trial.
3. **Given** a card-only opening and a pay-in followed by an equal drop, **when** closing with no sales, **then** cash must still be counted at expected 0.000. Omitting the count fails.
4. **Given** a submitted close, **when** someone later collects on an invoice or reopens the shift and moves more cash, **then** the original Z retains the figures and movement references of that close. A cancelled Z is labelled as such.

### User Story 3 — Trace and correct a handover (Priority P1)

An accountant can see whether each cash change generated a balanced voucher or was recorded with automatic posting off. A manager or owner can correct a mistake while preserving the original record.

**Why this priority** A transfer to a safe must preserve the business's assets. A petty expense must be recognised once.

**Independent test** Review the four vouchers in story 1, reverse the 0.375 expense with a reason on the open shift, then close exactly.

**Acceptance scenarios**

1. **Given** those four vouchers, **when** finance checks the accounts, **then** drawer cash decreased by 4.625, transfer clearing decreased by 3.750, the safe increased by 8.000 and expense increased by 0.375.
2. **Given** the supervisor's full correction, **when** the shift closes at 5.750, **then** the reversal restores the expense and drawer balances by 0.375. Five linked vouchers remain, with no variance or extra movement posting at close.
3. **Given** posting ON and an unavailable account, a failed posting or a missing journal, **when** a movement is confirmed, **then** nothing is recorded as successful and cash, account balances and history remain unchanged. This also applies to a failed reversal, leaving the original eligible for correction.
4. **Given** 10.000 opening cash and posting ON, **when** the cashier pays a 0.375 petty expense, **then** expected cash is 9.625 and one voucher debits expense and credits drawer. Reversing with posting ON restores 10.000 and adds exactly one opposite voucher.
5. **Given** 10.000 opening cash and posting OFF with no accounts configured, **when** recording the same expense, **then** expected cash is 9.625 with zero journals. Reversing while OFF restores 10.000 with two linked movements and zero journals. Both appear in Z.
6. **Given** a switch between those two operations, **when** the manager reverses, **then** cash returns to 10.000. ON then OFF leaves only the original voucher. OFF then ON creates only the opposite voucher using valid current mappings. Neither a retry nor close changes either result.

### Edge Cases

- Two withdrawals or a refund and a drop compete for the last cash. Only amounts affordable after all earlier accepted operations can leave.
- A close and a movement overlap. If the movement commits first, include it once and require a refreshed count for a stale preview. If close wins, refuse new movements.
- A failed refresh must show an unavailable balance. A zero balance is a valid result only after a successful read.
- A repeated reference with changed details is a conflict. Two intentional handovers of the same amount and reason have different references.
- A correction that would remove more cash than remains fails. When reversing a journalled original with posting ON, use its historical accounts even if mappings changed.

## Requirements

### Functional Requirements

- **FR-001** All new entries require one identified open shift in the current company, business, branch and register. Check current access at confirmation. Never infer another shift or disclose out-of-scope balances, references or reasons.
- **FR-002** A cashier, POS user, manager or owner with sales and dedicated drawer permissions records the four kinds on their own open shift. The shift holder with POS read access and in-scope managers or owners with POS management rights can inspect history. Only these supervisors can reverse movements. Existing close rights remain independent.
- **FR-003** Require one category, positive company-currency amount and a nonblank reason. Show direction, amount, currency, register and reason before confirmation. For originals, only pay-ins add cash. Pay-outs, petty expenses and safe drops remove cash. A reversal retains the original category and inverts the direction. Never count a subtype twice.
- **FR-004** Use exact three-decimal money, KWD by default. Accept 0.001 KWD. For movements, refuse zero, negative, unsupported precision, invalid or out-of-range amounts without rounding. The company determines currency and the system determines sign, actor, time and balances.
- **FR-005** Save one immutable movement including its posting decision and count its signed amount exactly once. Apply FR-010 atomically. A repeat of the same authorised attempt returns its original outcome. Distinguish unknown delivery from definitive failure. Preserve the attempt for retry without moving physical cash twice.
- **FR-006** Keep the existing F3 calculation for each method. Expected cash equals opening cash plus cash actually kept from trade plus movement inflows less movement outflows. For every other method, expected equals opening plus money kept from trade. Preserve change, credited overpayment, void and refund rules. Under the separate collector-shift decision B, later cash collections belong to the collecting shift. Legacy unassigned payments follow their sale. Neither is also a pay-in. No movement changes sales, tax, stock, tender totals, customer balances or transaction counts.
- **FR-007** Check each outflow against current expected cash immediately before acceptance. Cash refunds use that same balance and still obey original tender and return limits. No card or other method funds a cash outflow.
- **FR-008** Show opening, cash kept from trade, totals by kind, corrections, gross in, gross out, signed net and expected cash in the close preview and final Z. Include shift, branch, register, cashier, closing operator, times, currency, sales totals and count, actuals and differences by method, total difference and a traceable movement list with approvals and voucher references or drawer-only status. Allow authorised viewing and reprinting by closing reference.
- **FR-009** Reconcile the opening and active tender methods under existing rules. Include cash once whenever movement history exists, even at zero net. Require a fresh physical count if movement history changes. Store actual minus expected. Preserve existing over/short policy for the residual difference only.
- **FR-010** Finance users with accounting management rights configure the company accounts. Post each pay-in against transfer clearing, each ordinary pay-out against the same clearing account, petty cash against a designated expense and each drop against a distinct safe asset. Use the drawer cash account and the opposite side for the counter-account. Apply these entries only when automatic sales posting is ON at the time of that operation. Require one balanced voucher identifying movement and shift immediately in the same transaction. Missing or incomplete journals, unavailable posting, invalid required accounts or a closed period abort all effects. When OFF, skip account and period checks and all GL writes. Never backfill on enablement, replay or close.
- **FR-011** A full reversal is a new, reasoned opposite movement, once per original, on the same open shift. Apply FR-010 at reversal time. When ON, swap the original voucher legs or, only for a deliberately drawer-only original, invert the current mapping for its kind. An ON reversal fails if a required original voucher is missing. An OFF reversal needs no journal lookup. Show both records and count the reversal in its actual direction. Prevent edits, deletions, partial reversals and reversal chains.
- **FR-012** Refuse cancellation of an opening with any movement history. Cancelling a closing under existing rules reopens the shift and reverses only its closing variance. Reclosing includes all movements through the new close exactly once. Preserve previous closing records.
- **FR-013** Existing shifts start with no synthetic movements. Closed shifts retain their saved values. A shift already open at rollout may record new movements from rollout onward.
- **FR-014** Support Modern Standard Arabic RTL and English LTR, Latin digits, Gregorian dates and company time settings. At 390, 820, 1024 and 1440 px prevent horizontal page overflow. Keep all table columns with scroll inside tables and touch targets at least 44 px below 1024 px. Provide labelled controls, keyboard operation, loading, empty, refusal and retry states. Preserve the cart throughout.
- **FR-015** Company-wide accounting administrators can set the tenant approval limit (default 0.000, nonnegative, FR-004 precision). At confirmation in either posting mode, check the recorder's current role and snapshot the current limit for original pay-outs and safe drops. Only a cashier or POS user strictly above that limit needs approval by a different active manager or owner with POS management rights in the same tenant, business, branch and register scope. A manager or owner can record alone. Equality, lower amounts, pay-ins, petty expenses and reversals require no approval. Reject explicit self-approval even on an exempt recording. Missing required, declined, invalid, inactive or out-of-scope approval gives `DRAWER_APPROVAL_REQUIRED` with no movement or financial effect. Atomically audit the recorder, role, movement, applicable limit, approver ID and server approval time. The last two are both null without approval. Never retain credentials. Replays require current access and reuse the recorded result.

### Key Entities

- **Shift** identifies a cashier, company, branch, register, opening balances and the interval in which cash can move.
- **Movement** records the shift, unique reference, kind, amount, currency, actor, role at confirmation, time and reason. Its audit trail preserves the posting decision and any approval evidence. A correction also identifies its original.
- **Approval limit** is the tenant-wide amount above which a cashier or POS user needs a different manager or owner to approve an original pay-out or safe drop.
- **Voucher** records the equal debit and credit for a movement recorded with posting ON and its accounting date.
- **Closing and Z report** preserve the counted amounts, differences and the set of movements included at that close.

## Success Criteria

### Measurable Outcomes

- **SC-001** In the three worked shifts (S1–S3), every displayed, stored and printed expected amount agrees to 0.001 KWD. Trade totals by tender and sale counts stay unchanged. The reconciliation includes cash exactly once whenever movements exist.
- **SC-002** Across ten retries of one accepted handover there is exactly one movement and either one balanced voucher (ON) or zero vouchers (OFF), based on the first success. Every rejected or rolled-back attempt leaves zero financial changes.
- **SC-003** In both orderings of each competing operation, no accepted withdrawal exceeds available cash and every successful close includes exactly the committed movements in its count.
- **SC-004** A cashier can record all four kinds and a supervisor can trace a difference to its source without a manual journal or spreadsheet in all eight language and width combinations.
- **SC-005** Reprinting any closed example after reopening or reconfiguration changes none of its historical amounts. Out-of-scope users see zero movement details.
- **SC-006** For both controlled kinds in both posting modes, every above-limit cashier or POS-user movement requires a different eligible approver and retains their ID and approval time. Without an approval submission, every manager or owner recording and every at-or-below-limit recording passes the approval check with null approval fields. Every explicit self-approval fails.

## Scope boundaries

Existing shift, refund, accounting and access rules continue outside this feature. The cashier records a physical handover once, online, separately from checkout. The safe is an internal custody location. No safe management, bank reconciliation, foreign exchange, supplier settlement, payroll, customer collection, tax invoice, hardware trigger, offline posting or retrospective data reconstruction is included.
