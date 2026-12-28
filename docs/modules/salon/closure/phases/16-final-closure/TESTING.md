# SAL-P16-GATE · TESTING

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 - Peer handoff

A peer independently reports a webpack build at fd93ba175a1d633478fc03a0caef1010cd160340, 481/481 static pages, postbuild server.js and deferred bundle result 90060 on PostgreSQL 18.7 with 193 migrations. No plan-load warning. This is topic-only evidence. A later combined rerun hit Docker 500/502 and low disk capacity. Do not credit combined verification or staging.

## 2026-12-28 · Isolated candidate

16.01–16.03 in the [field guide](../../SALON-TESTING-AND-FIXING.md). No schema drift on the tested copy. All three recorded input ci-gates passed. The one-line build repair is separate on fd93ba17. All 105 supplemental Jest files on 666ec242 passed (763 assertions, no skips). Independent R1 static reviews of fd93ba17 by GPT-6.2 Sol and Gemini 4 Neon both approved. CI is separate. See `executionEvidence.phases.SAL-P16-GATE` in the trace for matching receipts. File overlap does not prove manual cases.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

Path evidence 0/1 (0.0%) across earlier runs. Unmatched in the original 41 receipts — ‘e2e/tests/salon/phase4-closure.spec.ts’. This does not establish correctness on an integrated candidate. [Run boundaries](../../SALON-TESTING.md).

Recheck journal, snapshots, drift, reviews and CI on the integrated candidate. Record owners and any explicit scoped exceptions.

193 migrations numbered, clean generation and 68 linked snapshots. Historical timestamp warnings, open T116–118.

Use [controlled environments](../../SALON-TESTING.md). Seed separate disposable companies A and B with restricted staff, owner and revoked user. Exercise `specs/033-salon-phase4-e2e-closure/tasks.md`.

1. Match journal lineage and drift, required checks, independent reviews and accepted evidence to a common release candidate.
2. Missing proof, stale head, open mandatory failure or skipped required case holds acceptance. Never infer deployment from merge.
3. Compare read-back, persisted records and audit before and after. Attach sanitized input, expected and actual results with SHA. Repeat affected browser workflows in both directions. Never count a skipped suite.

## Related test leads

Use the applicable command in the testing index after checking each fixture guard. Full package associations live in TRACEABILITY.json.

- `e2e/tests/salon/phase4-closure.spec.ts`
