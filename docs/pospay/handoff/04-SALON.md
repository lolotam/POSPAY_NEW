# 04 · Salon — stage 4

[Manager](00-PROJECT-MANAGER.md) · [Recovery ledger](BRANCHES-AND-MIGRATIONS.md) · [Decisions](DECISIONS.md)

**Own:** appointments, staff, attendance and leave integration, commissions, deposits and payroll. Coordinate changes to the common sale, accounting, access and tenant-cleanup paths. Never assume a feature is merged because its spec exists.

## Payroll 4.12 / 032

Start with the [spec](../../../specs/032-salon-payroll/spec.md), [plan](../../../specs/032-salon-payroll/plan.md), [tasks](../../../specs/032-salon-payroll/tasks.md), [calculations](../../../specs/032-salon-payroll/contracts/calculation.md) and [operations](../../../specs/032-salon-payroll/contracts/operations.md). [PR 394](https://github.com/lolotam/POSPAY_NEW/pull/394) merged the decisions and route inventory, **not the implementation**.

**Recover before writing:** `feat/032-payroll-foundation` was at `073217eb` with 15 changed or untracked files. Recover the schema, provisional migration and snapshot, journal, billing and account cleanup, FK coverage, test fixtures, API access tests, `src/lib/payroll/transaction.ts` and payroll tests together. Never regenerate over this work or treat the provisional `0185` as assigned.

| Local evidence before transfer | What remains open |
| --- | --- |
| T004: 84/84; route isolation inventory: 15/15; cleanup FK coverage: 3/3 | Recheck after integration and renumbering. One obsolete expected gap was removed, not the database constraint |
| Direct transaction suite: 22/22 on PGlite | This is `payroll.review` on an existing run, not the HTTP handlers, a lock race or full station completion |
| T005: existing POST contract still incomplete | Fresh roles, scope, membership, foreign references, mandatory key, creation status and retries must pass through the real routes |
| Five lock scenarios drafted; no verified live run | [Ops prerequisites](02-OPS.md); verify blocking, release and rollback. A seeded `in_progress` response is not a concurrent session |
| T009 and T010: local test drafts only | Review proposed period and monthly contracts. No behavioral failure or passing run is claimed |

**First action after recovery:** compare the two drafts against the calculation contract. T009 covers paging, replacement, unresolved rows, corrections, absences and effective overtime. T010 targets a proposed monthly export from `compute-salary-slip.ts`, not a new unplanned module. Verify all six currencies and specific rejection reasons. A missing import or generic runtime exception is not the intended failure. Obtain the manager's decision on isolated comparison before implementation.

**Dependency exception:** local test preparation for T009/T010 was allowed before all foundation checks were green. It does not release the rest of US1. T005 and T008 remain open. For T015, reconcile the minimal receipt with per-slip change flags, wire creation and review, and register the company-only review handler when it exists. For T039, register the HR PDF as company-only and the personal PDF as own-record only. Do not register absent routes or weaken the coverage tests. Rerun T004–T005 and scope checks; keep real races, PDF evidence and UI gates separate.

## Credit, returns and manual QA

The separate `test/credit-overpay-receivable` checkpoint has five uncommitted changes including `src/app/api/sales/route.ts`. The focused appointment checkout cases passed 9/9 locally; this does not close the mixed gift-card excess or split credit-line cases. Two prior author requests (`credit-lines`, `credit-gift`) timed out without a confirmed saved result. Confirm their disposition with the original operator before any retry. Do not presume cancellation or resubmit through another provider.

Verify the mandatory return key independently; a decision is not evidence that every caller complies. Coordinate sale-route ownership with Inventory and Restaurant. [QA 4.11](03-QA.md) remains a separate blocked manual journey, not part of the payroll database test.
