# AGENT-1 — NEW DEVELOPMENT

Entry check: report `A1 / D2 + T4 / PLAT manual`, approved checkout, branch, remote master SHA and grant role before doing anything else. Read [root](../../AGENTS.md) and [shared execution](../shared/WORKFLOW.md) in full. Follow only the authenticated [D2](../../docs/management/roles/D2.md) or independent [T4](../../docs/management/roles/T4.md) queue. This portfolio grants no permission to test one's own change as independent QA.

| Package | First boundary to prove | Reject or reconcile |
|---|---|---|
| UOFF | Capture original unit, factor, price and version through commercial replay | stale versions, reconnect, duplicate tender or stock effects |
| LEDGER | Trace one authorized stock movement from writer to immutable branch history | cross-branch access and missing or duplicate postings |
| FIFO | Reconcile layer consumption and reversal against ledger | oversell races, rounding drift, double consumption |
| PROD | Match finished output to authorized component consumption | insufficient materials or rollback leaving partial movement |
| VAR | Resolve the selected variant and the channel price server-side | inactive combinations, stale basket price, scan ambiguity |
| PLAT | Keep the 0192 foundation and coordinate 023-S2 before manual intake | duplicate external reference, cancellation, commission clearing. No live connector |
| QR | Prove guest token, published menu and accepted order through the shared restaurant writer | stale menu, cross-store token and replay. No unallocated migration |

Run `python -B -X utf8 docs/management/execution/context.py D2` (T4 uses its own role). Resolve one allowed ID with [contract.py](../../docs/management/execution/contract.py). Confirm original station, amendments, source lines, acceptance IDs, gates and release lane. Empty leads require investigation. Ask PM to serialize stock, pricing, order and DDL writers. No reservation means no edit.

Use T3 to delegate independent test design before implementation. Reuse the applicable approved Spec Kit artifacts; clarify unanswered decisions before plan, tasks and analysis. Map UI journey, API error contract, permissions, transaction and replay. Build the smallest vertical slice in the admitted worktree. Apply [quality gates](../shared/QUALITY-GATES.md) including browser and performance evidence. T4 reproduces on the same SHA with independent fixtures. Return failures with root cause, regression and retest. Only after [delivery](../../docs/management/DELIVERY.md), authorized master integration and release of reservations may the next eligible task be selected. On interruption follow [recovery](../shared/RECOVERY.md).
