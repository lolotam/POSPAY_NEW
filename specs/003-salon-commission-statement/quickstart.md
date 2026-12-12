# Quickstart: Validate Salon 4.6 Commission Statements

## Prerequisites

- Worktree on `feat/salon-4-6` or its approved integration successor.
- Repository-supported Node.js and npm.
- Existing package lock and application dependencies.
- PM-assigned journaled migration for implementation validation.
- PGlite test environment with the project’s migration replay helpers.
- Isolated local browser test fixture.
- No shared database, production database or production credentials.

The file names below refer to the implementation described in `tasks.md`.

## 1. Install local dependencies

From the repository root:

```powershell
npm ci
```

If the worktree already has the correct dependencies, reuse them.

Verify the UI documentation exists before implementing or testing new UI components.

```powershell
Get-Content .agents/skills/ui-sdk/SKILL.md
Get-Content node_modules/@ui-sdk/react/docs/llms.txt
Get-Content node_modules/@ui-sdk/react/docs/rendering.md
```

Read the relevant headings in `node_modules/@ui-sdk/react/docs/core.md`.

## 2. Check the feature and shared dependency

```powershell
git branch --show-current
Get-ChildItem specs/003-salon-commission-statement
Test-Path src/lib/accounting/post-if-enabled.ts
```

If the shared posting helper is present, verify its behavior against `research.md` R07 and reuse it.

If absent, implement the shared helper once under the designated accounting path.

Do not add a separate salon posting switch.

## 3. Run focused tests

```powershell
npx jest --runInBand --testPathPatterns="salon-4-6"
npx jest --runInBand --testPathPatterns="post-if-enabled"
npx jest --runInBand --testPathPatterns="money-commissions"
npx jest --runInBand --testPathPatterns="salon-4-5"
npx jest --runInBand --testPathPatterns="delete-tenant-salon-commissions"
```

Persistence suites must apply actual journaled SQL to fresh PGlite databases and exercise application-role isolation.

No database setup command may target an external shared or production instance.

## 4. Prepare the acceptance fixture

Use `src/lib/commissions/__tests__/salon-4-6-fixture.ts` and the existing migration replay support.

Create:

- Company A with Kuwait and Dubai earning branches.
- Company B with at least one branch.
- One deactivated employee with prior salon commission.
- One employee with salon and auto-service commission in the same month.
- A company-wide commission manager.
- A company-wide accounting payer.
- One actor holding both permissions.
- A branch-limited commission manager.
- An actor with neither permission.
- Valid cost and Bank accounts, open and closed fiscal years and controllable auto-post settings.

Generate station 4.5 evidence through its existing posting and reversal paths where practical.

Keep the test data local to the test harness.

## 5. Validate preparation

Use the API contract in `contracts/api.md`.

Prepare November 2026 for a KWD employee with:

| Event | Amount |
|---|---:|
| Earn | 12.500 |
| Earn | 8.250 |
| Return | −2.750 |

Expected result:

```text
Gross          20.750
Deductions      2.750
Net            18.000
Carry in        0.000
Exact due      18.000
Event count         3
State           DRAFT
Edition             1
```

Repeat preparation and verify the same draft identity.

Verify an empty month creates no payout.

Verify zero-value events create a reviewable draft.

Verify the tier-period balances remain unchanged.

## 6. Validate approval and cutoff

Use the existing test-only operation-clock seam.

For November 2026 with applicable zones `Asia/Dubai` and `Asia/Kuwait`:

| Clock instant | Expected |
|---|---|
| `2026-11-30T19:59:59Z` | Refused |
| `2026-11-30T20:30:00Z` | Refused |
| `2026-11-30T21:00:00Z` | Allowed |

Change the current branch timezone and verify that recorded timezone evidence still governs the cutoff.

After reading a draft, introduce an additional event with a net-zero change to the reviewed aggregate. Submit the old review digest.

Expected result: `409 STALE_REVIEW`.

Refresh and approve. Verify authenticated approver identity, server time, immutable event membership and exact totals.

Introduce a late event for the approved month.

Prepare again and verify edition 2, a different statement number and only the newly unclaimed event.

Repeat after edition 2 approval and verify edition 3 can be created when new events exist.

## 7. Validate carry-forward

Run each scenario independently.

| Earlier approved amount | New net | Expected destination |
|---:|---:|---|
| KWD −5.000 | KWD 8.000 | Payable KWD 3.000 |
| KWD −5.000 | KWD 3.000 | Carry KWD −2.000 |
| KWD −5.000 | KWD 5.000 | Closed zero |
| SAR 0.004 | SAR 0.003 | Exact SAR 0.007, payable SAR 0.01 |

Inspect the claimed membership between source and destination.

Attempt to consume the same source through another draft. Approval must require refresh or fail the claim without partial effects.

Verify a carried balance survives empty months and remains independently identifiable across currencies.

Verify a closed-zero statement has no payment, payer, accounting or outgoing carry.

## 8. Validate payment and accounting

Record payment with:

```json
{
  "paymentMethod": "bank_transfer",
  "paymentReference": "BANK-20261201-018"
}
```

| Scenario | Expected outcome |
|---|---|
| ON, valid accounts and open period | PAID, one balanced voucher |
| ON, missing cost account | APPROVED, no payment |
| ON, missing bank account | APPROVED, no payment |
| ON, Cash mapping | APPROVED, no payment |
| ON, inactive or foreign account | APPROVED, no payment |
| ON, closed fiscal year | APPROVED, no payment |
| ON, failed second journal leg | Full rollback |
| OFF | PAID, no voucher, exact skip note |
| Missing settings row | OFF outcome |
| Failed settings read | Full rollback |
| Blank reference | Refused |
| Cash or cheque | Refused |
| Company currency changed | Refused |

For ON-success verify:

```text
Dr designated commission cost account     18.000
Cr actual Bank account                    18.000
Voucher type                              commission_payout
Voucher ID                                statement UUID
```

Verify no customer receipt, invoice balance, sales revenue or drawer movement changes in any successful or failed case.

Change auto-post after an OFF settlement. Replay its original request and verify the original outcome remains unchanged.

## 9. Validate money precision

Execute the independent fixtures in `research.md` R06.

Cover KWD, BHD, OMR, SAR, AED and QAR.

Verify:

- No additional rounding of source events.
- No premature rounding of incoming carry.
- Correct positive half-up settlement.
- Exact settlement difference.
- No negative payment.
- No sub-unit loss.
- Rejection of unsupported precision.
- Rejection of aggregate and post-rounding overflow.

## 10. Validate authorization and compatibility

| Actor | Management | Approval | Settlement | CSV |
|---|---|---|---|---|
| Company commission manager | Allowed | Allowed | Refused | Allowed |
| Company accounting payer | Refused | Refused | Allowed through minimal queue | Refused |
| Company dual-permission actor | Allowed | Allowed | Allowed | Allowed |
| Branch-limited manager or payer | Refused | Refused | Refused | Refused |
| Unauthorized actor | Refused | Refused | Refused | Refused |

Repeat the matrix against Company B identifiers while authenticated to Company A.

Test permission revocation between initial access and confirmation. Test replay after revocation.

Verify legacy creation, approval, payment, cancellation, list counts, detail and employee self-service remain unchanged and exclude salon payouts.

Verify deactivated employees retain their historical evidence.

## 11. Validate concurrency and idempotency

Submit twenty requests for the same payment through the PGlite-backed route harness.

Run two variants:

1. Repeated requests sharing one idempotency key and identical facts.
2. Requests with different keys targeting the same approved statement.

Verify the committed state contains:

- One PAID transition.
- One payer and original transfer reference.
- Exactly one applicable voucher.
- Two balanced voucher legs when ON.
- Zero voucher legs when OFF.
- No duplicated notifications or financial effects.

Test conflicting request bodies using the same key.

Exercise deterministic interleavings for stale review, competing carry consumption, concurrent preparation, settings changes, rollback and lost-response retry.

PGlite uses one embedded database session. Record concurrency submission and persisted invariant results separately from any claim of physical multi-session lock contention.

## 12. Validate CSV

Read `contracts/csv.md`.

Export DRAFT, approved payable, approved carried, approved closed-zero and both PAID posting outcomes.

Compare every source event, carry source, eligible financial value and applicable action identity with the detail response.

Use the 1,000-event fixture with a display page size of 25. Verify exactly 1,000 event rows.

Open the Arabic and formula-safety fixture in a spreadsheet and verify valid columns, readable text, preserved negative numeric amounts and protected untrusted values.

## 13. Validate responsive UI

Use the isolated local browser fixture prepared for this station.

```powershell
npx playwright test e2e/tests/salon-commission-statements.spec.ts --project=chromium --no-deps
```

Ensure browser test configuration and application data access are restricted to the isolated local fixture before running.

| Width | Arabic RTL | English LTR |
|---:|---|---|
| 390 px | Required | Required |
| 820 px | Required | Required |
| 1024 px | Required | Required |
| 1440 px | Required | Required |

At every combination:

- Prepare, open, review, approve, export and settle an eligible example.
- Verify no horizontal page overflow.
- Verify internal horizontal table scrolling.
- Verify every evidence column remains accessible.
- Verify touch targets of at least 44 px below 1024 px.
- Verify Latin digits, Gregorian dates and direction-safe references.
- Check keyboard access, focus and actionable error states.

## 14. Measure performance and usability

### Statement detail

Use the same local build, browser version, machine and 1,000-event dataset throughout the run.

1. Record browser and machine details.
2. Perform five warm-up navigations.
3. Perform fifty measured navigations with the normal authorized API response.
4. Measure navigation start to visible, actionable statement summary and first evidence page.
5. Sort durations and report the nearest-rank 95th percentile.
6. Confirm p95 is at most 3,000 ms.
7. Retain the raw durations with the acceptance evidence.

### Manager usability

Provide five representative managers with the same monthly preparation, verification and export task.

Start timing when the task begins. Stop when the correct complete CSV is downloaded.

Record success, elapsed time and whether assistance was required.

At least four managers must complete the task correctly within 120 seconds without assistance.

Report unperformed participant testing as pending evidence.

## 15. Run the four delivery gates

```powershell
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

Expected result:

- TypeScript passes.
- ESLint reports zero errors.
- Migration validation passes.
- Jest passes.

Run a load-only failing suite independently and report the original and isolated results. Never weaken or skip tests to obtain a green result.

## 16. Heavy review and handoff

- Obtain Codex `gpt-6.2-sol` medium-effort read-only review.
- Complete the heavy findings debate and record dispositions.
- Run the four gates again after fixes.
- Respect the three-round local review limit.
- Record migration classification under **Data change**.
- Hand the exact reviewed head, results and remaining evidence to the PM.
- The PM coordinates GitHub Codex bot review, migration numbering and merge.
- After merge, the operations session performs the required read-only deployment checks.
