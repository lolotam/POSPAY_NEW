# Quickstart — Proposed validation

Run only after [owner decisions](spec.md#open-policy-cards) and implementation. Use synthetic fixtures, no real payroll or transfers. In an isolated checkout install the locked dependencies with `npm ci`. Use the repository PGlite harness to replay the journal and exercise handlers as `app_user`. Use `npm run dev:next` only with an isolated local application fixture.

## Journey matrix

| Checks | Fixture and action | Expected result |
|---|---|---|
| 1–2 | Company A, branches East and West, 50 monthly staff, one transferred, company B with colliding names. Create November 2026 filtered and unfiltered drafts in separate fixtures. | One eligible slip each. Preserve East facts after transfer. Company-wide totals reconcile. |
| 3–4 | Basic 300.000 KWD, one confirmed absence, one paid and one unpaid date, 60 approved of 90 proposed minutes. | 30 days, 28 payment days, reductions 10.000 each, overtime 1.250. Unconfirmed or pending work adds no deduction. |
| 5–8 | Add eligible 20.000 and 5.000 editions plus draft, paid, carried and foreign rows. | Only 25.000 added. Test bank first, payroll first and new supplement after close. |
| 9–10 | Submit, rename employee, download both locales, try direct edit, cancel and reissue. | Frozen labels and totals, valid multi-page PDF, immutable submitted slip, old personal link denied. |
| 11–12 | Add statutory 6.000, employer 3.000 and 15.000 instalment against 40.000. Process, retry, cancel. | Gross 306.250, deductions 21.000, net 285.250, balance 25.000. Debit 306.250 + 3.000 equals credit 285.250 + 15.000 + 9.000. Cancellation restores 40.000. |
| 13–14 | Owner, HR processor, payroll viewer, leave approver, accountant, branch-only and self. Revoke a grant between requests. | No cross-role or foreign details, totals, replay or PDF. Exercise RTL/LTR at 390/820/1024/1440 px, keyboard, target sizes, table scrolling and long Arabic labels. |

## Boundary and failure checks

- Page over 51 identities, including unresolved-only pages. Change page two, release a known claim and replace a standalone date. Expect restart, zero tombstone and one current contribution. Check overnight 31 December, leap day, open visits, corrected punches, null time, blocked overtime and warning failure.
- In each three-decimal currency verify 1.000 × 1 / 16 = 0.063. In each two-decimal currency two payable editions of 1.005 each give 2.02, with +0.005 difference each. Check storage overflow, client tampering, missing Basic and negative net. Refuse the whole operation.
- Reproduce US4 at the boundary and ±0.001, then use Basic 1.001 and 1.50× for an exact 1.5015 threshold. Exercise zero, missing salary, override, version changes, return, void and concurrent first use. Verify no salary reaches POS output.
- Exercise posting ON, OFF, missing mappings, closed year, empty posting result and failed reversal. Compare before/after rows, activity and ledger. Toggle the setting before cancellation. Verify historical and non-salon paths.

## Concurrency and gates

Use real sessions only on disposable local PostgreSQL for races PGlite cannot schedule. Hold the first transaction at a known lock, observe the waiter with `pg_blocking_pids`, release, assert a specified winner and repeat with order reversed. No sleeps. Cover at least 50 interleavings across process versus bank, approval, attendance correction, advance cancellation, duplicate process, cancellation and first salary use.
Run `npx jest --ci --runInBand src/lib/payroll` during development. Verify clean and upgrade replay and no drift from `npm run db:generate`. Before review run `npx tsc --noEmit --incremental false -p .`, `npx eslint .` (zero errors), `npm run validate:migrations` and `npx jest --ci`. Document isolated reruns of any load-only failure. Record actual browser, PDF and race results separately.
