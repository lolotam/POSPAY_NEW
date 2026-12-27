# Transfer decision register
> Dated decision evidence. Keep each choice within its recorded scope. Use [the independent workspace register](../../ISSUES.md) and [current policy](../../delivery-pipeline.md).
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

## Owner decisions · 2026-12-26 (Phase 6 — 031, 029, 030)

Owner: Walid.

| Card | Approved choice | Binding outcome |
| --- | --- | --- |
| 031 — D1 (Vehicle deposits) | **Option 1** | Accept verified cash/bank down payment inside the same vehicle sale invoice and leave the remaining balance on the buyer’s credit account; require verified cash with an open shift or confirmed bank collection. Financing terms alone never settle debt. |
| 031 — D2 (Interrupted online commitments after full block lift) | **Option 2 (NON-DEFAULT)** | Resume interrupted online commitments automatically after fresh credit/eligibility checks without separate manual review. Offline `6.8-Q7` review remains mandatory. |
| 031 — D3 (Public/display block reasons on cashier screen) | **Option 1** | Allow only `contact_management` and `payment_review`. Never reveal private notes or overdue amounts. |
| 029 — Q7 Shortage (Material shortage at appointment confirmation) | **Option 2 (NON-DEFAULT)** | Confirm the appointment, reserve only available stock, and record a pending shortage deficit alert for manager replenishment before execution (e.g., reserve 40 ml and alert for 60 ml missing). |
| 029 — Q8 Partial Refund (Unrecovered cost reclassification 5100 to 5500) | **Option 1** | Resolve the whole service occurrence’s material disposition once at the first accepted linked quantity refund; do not duplicate reclassification on subsequent refunds. |
| 029 — Salon Interruption (Service stopped after `arrived`) | **Option 3 (NON-DEFAULT)** | Allow direct cancellation after `arrived`, returning 100% of reserved materials to stock by default; log any wasted or consumed portion manually later via 027. |
| 030 — Finding C12 (Mapping edit while price list published) | **Option 1** | Allow unit/factor edits, automatically invalidate affected published price-list rows, and fall back to Q5 pricing for new sales until republication. Preserve already accepted invoices and offline snapshots. |
| 030 — Finding C14 (Exchange correction) | **Option 1** | Correct via a subsequent return or exchange on the replacement item. No atomic paired reversal. |

Rerun `/speckit-analyze` before 031 T011–T034 for D2 Option 2. Refresh `/speckit-plan`, `/speckit-tasks`, and `/speckit-analyze` before implementing 029’s two non-default choices. Confirm 030 with a final `/speckit-analyze` pass before implementation and retain 006 alignment.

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
