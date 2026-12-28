# SAL-P12-BOOKS · TESTING

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

12.01–12.03 in the [field guide](../../SALON-TESTING-AND-FIXING.md). Two restaurant controls reproduced 409 at Asia/Kuwait. Raw PGlite parsed an unzoned version differently from the UTC adapter. The fixture now returns an explicitly zoned instant. See also the phase 11 combined payroll and ledger results. PG-C/s46 covers the GL interleaving and statement payment path. See `executionEvidence.phases.SAL-P12-BOOKS` in the trace for matching receipts. File overlap does not prove manual cases.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

Path evidence 2/2 (100.0%) across earlier runs. Every phase path has at least one historical pass. This does not establish correctness on an integrated candidate. [Run boundaries](../../SALON-TESTING.md).

Check exact debit/credit, reversal once, missing configuration, closed year and reports on the integrated revision.

On 56d90481 gl12gift56 passed 15 native PG checks and staff03gl12 passed 17 report and GL checks. Migrated SALON46 is prior evidence.

Use [controlled environments](../../SALON-TESTING.md). Seed separate disposable companies A and B with restricted staff, owner and revoked user. Exercise `src/lib/accounting/auto-post.ts`.

1. Tie cash, card, deposit, wallet, commission, payroll and returns to reports. Check debit equals credit by voucher, currency and branch.
2. Closed year, missing account, competing cancel or unbalanced voucher must roll back the entire transaction.
3. Compare read-back, persisted records and audit before and after. Attach sanitized input, expected and actual results with SHA. Repeat affected browser workflows in both directions. Never count a skipped suite.

## Related test leads

Use the applicable command in the testing index after checking each fixture guard. Full package associations live in TRACEABILITY.json.

- `src/app/api/__tests__/gl-cash-change.pglite.test.ts`
- `src/lib/accounting/__tests__/salon-payroll.pglite.test.ts`

[Scoped receipt](../../SALON-TESTING.md#2026-12-28-scoped-rechecks) — gl12gift56, staff03gl12. Count only applicable cases. Browser and phase acceptance remain open.
