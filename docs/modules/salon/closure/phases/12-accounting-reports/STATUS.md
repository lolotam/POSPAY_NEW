# SAL-P12-BOOKS · STATUS

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

Two restaurant controls reproduced 409 at Asia/Kuwait. Raw PGlite parsed an unzoned version differently from the UTC adapter. The fixture now returns an explicitly zoned instant. See also the phase 11 combined payroll and ledger results. PG-C/s46 covers the GL interleaving and statement payment path. Fixture repair alone does not close the financial ledger.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

**Journal, close and reports** · PARTIAL at main 4a701e2c. No standalone product delta attributed to this phase. Its closure records are on the shared documentation branch with local edits. None of the three candidates has merged.

Primary source checkmarks shared. Historical I/P/U/B counts shared. I signal shared. [Measurement limits and delivery state](../../SALON-STATUS.md). Depends on the financial and payroll candidates. No combined receipt.

**PARTIAL** · Agent 2 / T2 · P1 · Heavy risk for implementation.

On 56d90481 gl12gift56 passed 15 native PG checks and staff03gl12 passed 17 report and GL checks. Migrated SALON46 is prior evidence.

Open — Reconcile drawer, branch and vouchers on the integrated candidate. Confirm statement, advance and void effects exactly once.

Primary allocation 0 original rows and 0 existing units. Zero means shared controls or a cross-reference, never zero work. The new checkpoint does not add a registry unit.

Blocker — Current-head independent evidence outstanding. No closure SHA, PR approval or deployment attributed.
