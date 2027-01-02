# Validation guide — Station 3.5

Run after implementation in an isolated checkout with project dependencies and local test fixtures. This document defines expected results. No application gate has been run for the design draft.

## Setup

1. From the repository root install dependencies with `npm ci` if absent. Verify the intended integration head contains the collector-shift reader described in [research](research.md). Use the PM-assigned migration in the normal PGlite harness. Never point tests at a shared or production database.
2. Seed two companies, one with two branches, separate registers, two cashiers, a POS user, an owner, one scoped manager and one finance administrator. Include a sales-only role and an out-of-scope manager. Use KWD, an open fiscal year, an 8.000 approval limit and enabled automatic sales posting unless a case overrides them. Configure distinct drawer, clearing, safe, petty expense and over/short accounts per [data model](data-model.md).
3. Use the [contract](contracts/drawer-cash.md) for request fields and expected responses. For visual checks use `npm run dev` against isolated local fixtures only. Use a fresh shift per independent case. No live cash or production writes.
4. Run the proposed focused suite with `npx jest --ci --runInBand drawer-cash`. Run regressions with `npx jest --ci --runInBand shift-expected-cash split-payment money-reports ShiftCloseModal PaymentMethodReconciliationTable qa-shift-collector-drawer qa-shift-collection-due` on the integration head. Use actual PGlite route and persistence tests for every database claim.

## Walkthrough

| Check | Action | Evidence |
| --- | --- | --- |
| S1 · FR-001–006 | From opening 10.000 post pay-in 5.000, pay-out 1.250, petty expense 0.375 and drop 8.000. | After each step verify 15.000, 13.750, 13.375, 5.375 in POS and opening detail. Four references, eight GL legs, debits and credits each 14.625, no trading activity. |
| S2 · FR-006–010 | Repeat S1 with card opening 0.000. Take 5.000 for a 3.250 sale, give change, sell 6.125 by card, refund 1.000 cash. Count 7.600 and 6.125. | Expected cash 7.625, card 6.125, net sales 8.375, movement net −4.625. Compare summary, saved reconciliation and Z. Exactly one shortage voucher debits over/short and credits cash 0.025. |
| S3 · FR-010–012 | From S1 reverse the expense as manager. Retry with the reversal's key, then try a second reversal with a fresh key. Close at 5.750. | One new credit to expense and debit to drawer of 0.375. Five vouchers, corrections in 0.375, net −4.250. Replay succeeds, second reversal conflicts. No variance. |
| S4 · FR-007–009 | On separate shifts with 5.375 available and sufficient eligible tender, try withdrawing and refunding 5.376, then 5.375. Repeat with a lower tender cap and more drawer cash. | Excess refused with no writes. Equality succeeds. Added float never increases the customer's refundable amount. Card funds cannot cover a cash shortfall. |
| S5 · FR-008–013 | Cancel S2 closing, add a 1.000 pay-in, reclose exactly. Reprint both by ID. | Original cancelled Z still shows 7.625 expected, 7.600 counted and four movements. New Z shows 8.625 and five movements. Only the original 0.025 variance is reversed. Active daily totals exclude the cancelled close. |

## Acceptance tests for approval and posting

Use real two-tenant PGlite route tests. Check movement rows, approval evidence, exact expected cash, voucher legs and account balances after each command. Assert the same amounts in the close preview and Z. The test cases below specify expected results.

### Q1 · FR-002 and FR-015

Start with the default `0.000` (option A). For each row open a fresh 10.000 shift for the recorder. Exercise both a 0.001 pay-out and a 0.001 safe drop with posting ON and OFF. Repeat cashier cases with `pos_user`. Inspect the movement and its [audit row](data-model.md#audit-trail) directly.

| Case | Recorder and submission | Expected outcome |
| --- | --- | --- |
| (a) | Cashier, no approval | 403 `DRAWER_APPROVAL_REQUIRED`, cash 10.000 |
| (b) | Cashier, different scoped manager, then separately a different scoped owner | 201, cash 9.999. One success audit row with recorder ID, role, limit 0.000, distinct `approvedById` and server `approvedAt` matching the movement exactly. |
| (c) | Manager, then owner alone at the till, no approval | No prompt. 201, cash 9.999. One success audit row per trial with recorder ID, role and limit 0.000. Both approval fields null on row and movement. |
| (d) | Recorder explicitly submits their own identity, including manager and owner | 403 `DRAWER_APPROVAL_REQUIRED`, cash 10.000 |

For refusals expect a rejection log only, no movement, success audit row or GL changes. Successful trials create one voucher when ON and none when OFF. Replay after a role change with access retained and verify unchanged evidence and one success row. Force failure of the audit insert and verify complete rollback.

- With no accounting settings, read the default `0.000`. Save `5.000` as a company-wide accounting administrator. Verify the audited change, no GL activation, unchanged second tenant and refusal of cashier or branch-only writes. Reject null, negative, numeric JSON, excess precision and overflow.
- At a 5.000 limit, for each posting mode, controlled kind and cashier or POS user, open with 10.000 per test. Accept 4.999 and 5.000 without approval. At 5.001 decline locally or submit missing, invalid, self, inactive, cashier, wrong-branch or foreign-tenant approval. Expect the [bilingual refusal](contracts/drawer-cash.md#ui-and-print), HTTP 403 `DRAWER_APPROVAL_REQUIRED` for server refusals, no movement, no GL and 10.000 remaining. Check the refusal audit and credential exclusion.
- As a cashier or POS user, obtain approval for 5.001 with a distinct scoped manager and repeat separately with an owner. Verify 4.999 remaining, actor, approver, time, limit 5.000 and one voucher only when ON. Retry without credentials after a limit change. Expect identical evidence. Lower the limit between preview and first submission and require fresh approval. Change an eligible recorder's role between review and submission and verify the server applies the current role. Raise the limit to the exact amount before submission and verify the new limit is saved with no approver. Check pay-in, petty expense and supervisor reversal exemptions. Sales permission alone cannot record.

### Q5 B and Q6 · FR-005, FR-006, FR-010 and FR-011

Start each row at 10.000. Record a 0.375 petty expense, then have a scoped manager reverse the full amount with a reason. Each success adds one immutable movement. ON expense debits expense and credits drawer. ON reversal debits drawer and credits expense. Each voucher has exactly two 0.375 legs.

| Original / reversal | After original | After reversal | Journal evidence |
| --- | --- | --- | --- |
| ON / ON | 9.625, one voucher | 10.000, two vouchers | Original and exact opposite using historical accounts even after remapping |
| OFF / OFF | 9.625, no voucher | 10.000, no vouchers | No mappings or period needed. Both voucher IDs null. Repeat with no settings row. |
| ON / OFF | 9.625, one voucher | 10.000, one voucher | Original unchanged, reversal drawer only |
| OFF / ON | 9.625, no voucher | 10.000, one voucher | Reversal only using current valid inverse mapping |

Toggle the switch after each success and replay the same key. Restore the indicated mode for the next new operation. Verify unchanged snapshots, row counts and balances, no backfill and no movement journal at close. In each ON step force a skipped journal, absent voucher or missing leg. Expect `DRAWER_JOURNAL_REQUIRED`, unchanged drawer, sequence, approval evidence and GL. A failed reversal leaves the original reversible. Repeat with a failed account update and verify full rollback. With a deliberately incomplete ON original voucher, verify ON reversal fails instead of falling back to current mappings. Force an ON journal failure on an approved 5.001 drop above a 5.000 limit and verify no movement or approval evidence survives. In OFF mode, check that the posting routine is never invoked and that a failed settings read aborts.

## Required regression matrix

- **Trade attribution.** Compare against [F3](../../docs/pospay/specs/f3-shift-expected-cash.md) before and after a drop. Exercise split cash and KNET, header fallback, voided rows, legacy prior rows, credit-only, change versus credited excess, partial sale and refund fallback. Collect 2.000 cash in shift B for an invoice of A. Only B gains 2.000. A legacy unassigned payment still follows its sale. A collection adds no movement. Apply a drop to B and verify the new refund cap.
- **Reconciliation.** Open without balances and with duplicate cash balances. Test a card-only opening with equal 1.000 in and out. Require one cash actual of 0.000 even though sales count is zero. Reject missing and duplicate actuals. Test overage, shortage and offsetting differences across methods under the existing total variance policy.
- **Money.** Accept 0.001 KWD. Reject blank reason, zero, negative, exponent, numeric movement input, 0.0001 KWD, 0.001 SAR and overflow. Check exact text on every new output, including a wide amount within the close range, account balances and reverse postings. Preserve existing unsafe actual rejection. Test a third zero for two-place currency storage and display valid company precision.
- **Isolation and permissions.** Exercise both tenants under the application role, cross-branch IDs, other cashier, wrong register, reassignment, closed/cancelled and first-use branch without an opening. Try a foreign account, movement target and closing reference, a cursor from another shift and a replay after permission loss. Verify a cashier cannot select another holder's Z on the same branch. A sequence cursor must never change the authorised shift. Confirm no details leak and no rows change. A cashier cannot change account mappings or reverse, even through a direct request.
- **Ordering and replay.** Submit ten identical attempts including a lost response retried after close, then change amount under the same key. Expect one movement and one voucher when ON or zero vouchers when OFF, then conflict. Two deliberate keys may post equal values. Exercise both serial orders in PGlite for two withdrawals of 4.000 against 5.000, drop versus eligible refund, reversal versus reversal, movement versus close and opening cancellation. Verify lock acquisition before totals. A stale preview must fail even for offsetting changes. PGlite serial execution alone does not prove production lock scheduling.
- **Atomicity.** With posting ON force failures with missing or inactive accounts, same drawer and safe, wrong currency, closed period and a failing second GL leg. Verify no partial row, balance update or success alert. Change a mapping before correction and verify original accounts. A reversal that would overdraw fails. Force closing-variance reversal failure and confirm the shift stays closed.
- **Migration.** Start from pre-feature open, closed and cancelled fixtures. Apply the new migration through the harness, check tenant and branch policies, zero invented entries and unchanged historical counts. Reopen a legacy close and verify its null cutoff excludes all new rows. Missing historical reconciliation stays unavailable. A shift with any movements cannot be cancelled as an opening.
- **Presentation and volume.** Check both languages at 390, 820, 1024 and 1440 px for entry, approval, history, settings, close and Z. Check translated refusal text, no approval credentials after refresh, and mode and approver evidence on reprint. Check keyboard, readable errors, Latin digits, Gregorian local time, no page overflow, 44 px targets below 1024 and scroll within full-column tables with smaller phone text. Verify cart preservation, loading, empty, refusal and retry states. Enter a movement across company midnight. Print a 1,000-row history and check every reference appears once, with matching paginated totals and no clipping.

## Delivery gates

The lead runs `npx tsc --noEmit --incremental false -p .`, `npx eslint .` with zero errors, `npm run validate:migrations` and `npx jest --ci` before review. Reproduce any load-only failure in isolation and report both outcomes. Preserve existing tests. Require a passing isolated rerun for a load-only failure. Record the PM migration number, data-change scope, exact head, gate evidence and heavy review results in the eventual station delivery.
