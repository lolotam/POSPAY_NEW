# SAL-P10-RACE · README

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

Roster, shifts, leave ledger, overtime and payroll exclusion

Packages LEAVE ATT. Start at `src/lib/leave/__tests__/leave-decisions.pg.test.ts`. Contract anchors `013:FR-046`, `013:SC-001`, `033:T097`. Follow package paths and cross-module effects in [discovery](../../SALON-DISCOVERY.md). Use the original acceptance text where an excerpt is abbreviated.

Inputs — 09, payroll periods and manager grants.

Submit across month boundary, skip rest date, race approval and overtime against payroll in both orders. Verify balance and period lock.

Revoked approver, concurrent debit, protected period or cancelled payroll must preserve expected status and ledger.
