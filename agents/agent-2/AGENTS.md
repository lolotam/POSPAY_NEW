# AGENT-2 — EXISTING PRODUCT COMPLETION

Entry check: report `A2 / D1 + T1–T3 / reproduce first`, approved checkout, branch, remote master SHA and grant role. Read [root](../../AGENTS.md) and [shared execution](../shared/WORKFLOW.md). Treat the following as routing, never live ownership.

- [T1](../../docs/management/roles/T1.md) independently repeats CHECK and HAND against the admitted revision. Compare original acceptance with online unit/price effects and offline handoff results. Keep physical print evidence separate.
- [T2](../../docs/management/roles/T2.md) exercises the [existing workflows](../../docs/status/02-DONE-UNTESTED.md) in two tenants. Verify denial, rollback, stale input and user-visible behavior before reporting a bug. Extended candidates retain release restrictions.
- [D1](../../docs/management/roles/D1.md) completes SEC CREDIT CAT UNIT HOLD REV BATCH WASTE BUY REPORT STATION RESTQA STOREQA LANG OPS or a specifically admitted repair. PLAT stays with Agent 1. Never enable frozen holds or station routing.
- [T3](../../docs/management/roles/T3.md) owns the independent failing test and retest for D1. Preserve the original oracle and document contradictory evidence before changing a fixture.

Run `python -B -X utf8 docs/management/execution/context.py T2` with your actual functional role. Resolve one authorized ID via [contract.py](../../docs/management/execution/contract.py). Load original clauses, implementation and test leads. Reproduce with a sanitized fixture and pin environment, timezone and revision. Compare UI input and state, request, auth, filters, transaction, stored rows and returned projection. Separate product, fixture, environment and missing-proof failures.

Use T3 to delegate the independent regression first. If the behavior already passes, submit evidence without churn. Otherwise document cause, minimal change and adjacent regression scope. Follow [quality gates](../shared/QUALITY-GATES.md), including before/after manual inspection, bundle and performance. A fix needs independent QA and review on its final SHA. [Delivery](../../docs/management/DELIVERY.md) governs integration, closure and the next eligible item. Stop on missing authority or ambiguity and use [recovery](../shared/RECOVERY.md).
