# SAL-P16-GATE · TESTING

## 2026-12-29 - Main 6b789bd3

[PR #552 (SAL-P04-CLEAN / SAL-P10-RACE)](https://github.com/lolotam/POSPAY_NEW/pull/552) was squash-merged from cbb2e87d after Sol and Neon approved R9 and the owner authorized this revision only. The [main commit](https://github.com/lolotam/POSPAY_NEW/commit/6b789bd377d80794aaa8927023858b2922ab8f4c) has parent cf8ed59b and tree 7c8037282992569ccef135bf87883305a73d676a, identical to the pre-merge projection. The [main run](https://github.com/lolotam/POSPAY_NEW/actions/runs/52495700852) passed typecheck, lint, 16/16 Jest shards and ci-gate. Related selection was skipped on the full path. See the [test ledger](../../SALON-TESTING.md).

## 2026-12-28 - SAL-P16-GATE integrated and deployed

[PR #560 (SAL-P16-GATE)](https://github.com/lolotam/POSPAY_NEW/pull/560) merged into main at [340ab11a](https://github.com/lolotam/POSPAY_NEW/commit/340ab11a8a5635df28823e0a9534cee92e0c7e15). Only the GET handler signature changed. The tree `7c6783f295bcae336b26e692e0c0d0e3722d8365` equals reviewed `fd93ba175a1d633478fc03a0caef1010cd160340` (two approvals, 481/481 build routes). Scoped G8 consumed for this PR only. Read-only migration comparison before and after found 193/193 matching timestamps and hashes through 0192 with no pending entries. Normal Dokploy finished at 20:38:59 UTC, app health returned HTTP 200. No operator migration or settings change.

[Main CI](https://github.com/lolotam/POSPAY_NEW/actions/runs/52379384241) passed lint, typecheck, 16/16 full Jest shards and ci-gate. Related-only selection was skipped. Local merged archive passed 90/90 across six delivery suites, with a separate overlapping 28/28 settings run by the T077 team. Do not sum these. This closes the build-signature correction, not the full Salon day, package acceptance or T116.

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
