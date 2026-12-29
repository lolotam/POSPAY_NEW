# SAL-P00-MAP · TESTING

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

00.01–00.03 in the [field guide](../../SALON-TESTING-AND-FIXING.md). Reconciled 96/96 normalized sources and 694 task identities. The 156 paths across the three deltas have disjoint ownership. See `executionEvidence.phases.SAL-P00-MAP` in the trace for matching receipts. File overlap does not prove manual cases.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

Path evidence 3/4 (75.0%) across earlier runs. Unmatched in the original 41 receipts — ‘e2e/tests/salon/phase4-closure.spec.ts’. This does not establish correctness on an integrated candidate. [Run boundaries](../../SALON-TESTING.md).

Cross-check the 96 source digests and retain the actual source evidence for each substitution.

Six source/registry differences. T006, T009, T013, T014, T032 and T068 carry historical disposition.

Use [controlled environments](../../SALON-TESTING.md). Seed separate disposable companies A and B with restricted staff, owner and revoked user. Exercise `docs/pospay/handoff/04-SALON.md`.

1. Match nine task files to registry units and original line numbers. Retain substituted proof with its stated limits.
2. A checked replacement receipt cannot prove a fresh provider run or a live device.
3. Compare read-back, persisted records and audit before and after. Attach sanitized input, expected and actual results with SHA. Repeat affected browser workflows in both directions. Never count a skipped suite.

## Related test leads

Use the applicable command in the testing index after checking each fixture guard. Full package associations live in TRACEABILITY.json.

- `e2e/tests/salon/phase4-closure.spec.ts`
- `src/app/api/__tests__/payroll-runs-money-guard.pglite.test.ts`
- `src/app/api/__tests__/salon-qa-guards.pglite.test.ts`
- `src/lib/commissions/__tests__/salon-4-5-rule-guard.pglite.test.ts`
