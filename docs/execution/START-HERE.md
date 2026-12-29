# POSPAY · Execution

[Salon closure and checks](../modules/salon/closure/README.md)

[README](../../README.md) · [Instructions](../../AGENTS.md) · [Agent 1](../../agents/agent-1/AGENTS.md) · [Agent 2](../../agents/agent-2/AGENTS.md) · [Requests](../../agents/shared/REQUEST-ROUTING.md) · [Models](../../agents/shared/MODEL-ROUTING.md) · [Quality](../../agents/shared/QUALITY-GATES.md) · [Recovery](../../agents/shared/RECOVERY.md)

[Interactive workflow](../../agents/shared/WORKFLOW.md) · Current T3 checkpoints
- `QR-COVER` · Agent 1 / T4 · REVIEW · T4 designed AC-001, AC-003 and AC-068. Menu endpoint and executable cases remain open. Next: Review the case design. Map remaining QR coverage before package closure. Keep B2 open.
- `X-LEAVE-013-T012a` · Agent 2 / T2 · REVIEW · T2 verified 48/48 preset measurements at 44 × 44 CSS px. Focused Jest 6/6. Five conflicting-size mutations detected. Next: Review the regression guard. T060 screen journeys and B7 remain open.
- `PLAT-023-T014` · Agent 1 / T4 · NEEDS FIX · T4 PGlite: 2 new red cases reproduce inactive branches in successful PUT payloads. 26 prior cases passed. Assertions after the initial failures still need a rerun. Next: Check B1 and current shared writers before the payload correction. Retest visibility, durability, reactivation and write denial.
- `CREDIT-031-T007` · Agent 2 / T3 · TESTING · T3 PGlite: 5 targeted checks passed including AC-01b. The new regression isolates four post-commit analytics calls. No real PG concurrency claim. Next: Review fixture isolation and AC-04a writer coverage. Preserve PM-B4 and T008. No full T007 acceptance.

[Interactive timeline](PROJECT-TIMELINE.html) · [Index](execution-index.json) · [Evidence](evidence/README.md) · [Registry](../management/PROJECT-STATUS.json) · [Agent entry](../PROJECT.md)

Planning snapshot `79e1156edabf22529011ac90d6edc89c2636fe99`. The embedded master is the historical comparison base. Verify the remote and approved SHA separately. The tables below show planning data only. No package-wide or production acceptance. Never change a generated checkbox to claim progress. Resolve exact role, ID and evidence in the registry before work.

## Portfolio and contract review

AGENT-1 276 · AGENT-2 1374 · PM 525. Resolve one ID with [contract.py](../management/execution/contract.py). Inspect missing source evidence separately from lifecycle status. [Supplemental intake](../management/SOURCES.md#supplemental-intake-at-238c0866).

## Phases

- [01 · Baseline](01-BASELINE-SYNC/README.md) · 25 units · 25 held
- [02 · Issue reconciliation](02-ISSUES-RECONCILIATION/README.md) · 27 units · 1 held
- [03 · Regression](03-DONE-TESTED/README.md) · 8 units · 1 held
- [04 · Existing workflows](04-DONE-UNTESTED/README.md) · 812 units · 12 held
- [05 · Complete existing work](05-PARTIALLY-IMPLEMENTED/README.md) · 791 units · 263 held
- [06 · New development](06-NOT-STARTED/README.md) · 280 units · 97 held
- [07 · Investigations](07-UNRESOLVED/README.md) · 3 units · 1 held
- [08 · Integration](08-INTEGRATION-TESTING/README.md) · 219 units · 125 held
- [09 · Acceptance](09-RELEASE-ACCEPTANCE/README.md) · 10 units · 10 held

## Queues

[PM](roles/PM.md) · [D1](roles/D1.md) · [D2](roles/D2.md) · [T1](roles/T1.md) · [T2](roles/T2.md) · [T3](roles/T3.md) · [T4](roles/T4.md)

## Refresh

Maintain unit and package facts only in the registry. Update the scoped receipts in [reconciliation](evidence/reconciliation.json) with sanitized hashes and dates. From repository root run `python -B -X utf8 docs/management/execution/timeline.py` and repeat with `--check`. Review the diff and check affected links and records. The standalone file embeds its snapshot. Keep the folder structure to open original files. No task-state synchronization or network calls.
