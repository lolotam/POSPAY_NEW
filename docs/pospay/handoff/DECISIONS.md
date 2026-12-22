# Transfer decision register

[Manager](00-PROJECT-MANAGER.md) · [Delivery process](DELIVERY-PIPELINE.md)

This is a portable summary of decisions needed to resume work, not a copy of the outgoing manager's private logs or blanket authorization. Dates use Kuwait time. Check the station contracts and any later owner decisions before changing behavior.

## Owner decisions · 2026-12-20

| Topic | Chosen behavior | Acceptance consequence |
| --- | --- | --- |
| Returns | Require an idempotency key immediately for every return through `POST /api/sales`, linked or manual, across business types | Repeating the same request must not repeat stock or financial effects. Ordinary sales are separate. Verify all callers |
| Existing customer credit | Use at most the amount still payable after cash and applicable deposit handling | On 10.000 due with 15.000 credit, requesting 12.000 uses 10.000, or 9.000 with 1.000 cash. Do not create negative receivables or recycle existing credit as a new advance |
| Payroll D1 | Calendar days; count a date once. Separate confirmed absence and approved unpaid leave, including eligible rest days | Never prorate twice or infer absence from an empty period |
| Payroll D2 | Effective approved minutes only, 1× on a 480-minute day, half-up once per shift | Do not round a combined period in place of each shift |
| Payroll D3 | Preview in draft, reserve commission on submission | Reject a stale draft when bank payment wins and require refresh; never pay twice |
| Payroll D4 | Follow explicit company auto-post configuration | ON requires successful balanced posting when due. Explicit OFF records a skip. Missing, null or invalid configuration aborts |
| Payroll D5 | Freeze monthly Basic at the first qualifying calculation, even with zero commission | Distinguish zero Basic from missing Basic; do not reprice earlier activity |

Use the [payroll owner record](../../../specs/032-salon-payroll/owner-questions.md) and [operations contract](../../../specs/032-salon-payroll/contracts/operations.md) for precise obligations. Decisions describe required behavior, not proof it shipped.

## Manager coordination · 2026-12-20 and 2026-12-21

- Restaurant: show pickup to authorized order-taking cashiers, including derived roles, as well as eligible managers and owners. Keep kitchen handoff distinct. Show actual due and preserve authorized credit terms. A final pickup removes the public number and records the actor without forcing a different kitchen state. Reconcile with [021](../../../specs/021-customer-display/spec.md) and the local edits before relying on a checkbox.
- Payroll: retain a minimal, immutable review receipt with the run ID, review version and necessary per-slip change flags, not wages, names or source details. Replay it only after fresh authorization and resource checks. The local helper still accepted only ID and version. Test the extension before T015. Register new scope entries with their real handlers, never as placeholders.
- Payroll cleanup: delete dependent allocations and recoveries before their parents, commission entries before periods and periods before employee profiles. Delete runs before branches. Preserve the other tenant. Do not widen any isolation exception to make tests pass.
- Inventory: creation records physical demand without deducting or reserving it. Reconcile later completion with shared availability. Preserve the separate layaway payment changes. Resolve missing original accounting independently of quantity fixes.
- Release: migration numbers are provisional until assigned in actual merge order. The PM coordinates shared files and makes a separate merge decision per candidate. Local-only experiments do not authorize deployment, production changes, deletion or a retry of a denied action.

## Continue recording decisions

For each new decision keep the following fields in the appropriate station record. Publish only project-safe content. Use a private record for operational details and sensitive evidence.

```text
Date and station:
Question and constraints:
Option 1 (recommended):
Option 2:
Option 3:
Actual choice and authority (owner / delegated PM):
Reason, impact and remaining verification:
Supersedes / evidence reference:
```
