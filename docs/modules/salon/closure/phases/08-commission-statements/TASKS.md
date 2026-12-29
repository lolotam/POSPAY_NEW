# SAL-P08-NET · TASKS

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

Check the final approved accounting integration, negative bank and statement reversal evidence.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

Reconcile period totals, approval, settlement and payroll consumption once per event.

P — 003:T020, 003:T051

U — 003:T001, 003:T002, 003:T052, 003:T053, 003:T054, 003:T055, 003:T056, 003:T057

[Open work by phase](../../SALON-TASKS.md). P, U and B signal partial, unresolved and blocked registry evidence respectively. They do not determine the number of code changes needed.

## SAL-P08-NET · Employee statement, approval, paid settlement and reversal

P1 · Heavy · Agent 2 / T2 · PARTIAL · SALON COMM · existing implementation verification

Sources `003:SC-001`, `003:FR-001`. Start at `src/app/c/[slug]/settings/salon-statements/page.tsx`. Dependencies — 07, GL, 11 integration. Review, tests, proof and exit requirements are linked above. See the [candidate ledger](../../SALON-STATUS.md#2026-12-28-separate-candidates). No independent phase acceptance.

### A. Previously implemented and verified

SALON46 on migrated database · 10 pass / 0 fail / 0 skipped including authorization and GL. On 56d90481 the shared comm78 and commissionUI08 runs passed 415 and 179 cases respectively.

### B. Previously implemented but needs regression

Sum earnings 12.500 and 8.250 less 2.750 to net 18.000 KWD. Approve once, reconcile payment, cancellation and employee view.

### C. Previously implemented but not sufficiently tested

Different currency, branch-limited user, stale approval and closed year must not alter another period.

### D. Confirmed defects

No additional defect confirmed beyond the central register.

### E. Suspected defects

Investigate only where the negative scenario above fails. Reproduce before classifying.

### F. Partial implementation

Use comm78 and migrated SALON46 as scoped proof. Reconcile the statement PDF, payment and payroll consumption with period-close results on an integrated revision.

### G. Missing implementation

No further unsupported feature addition. Verify unresolved source obligations below before coding.

### H. Testing work

Follow [testing](TESTING.md) including controlled negative cases.

### I. Review work

Check [review](REVIEW.md) on the final patch and document dispositions.

### J. Acceptance and closure

Satisfy [acceptance](ACCEPTANCE.md) and link evidence to each original obligation.

## Primary original rows

Source checkbox and registry signal are distinct. I = implementation evidence, P = partial, U = unresolved, B = blocked. Read the whole line and linked unit before acting.

| Task | Source | Signal | Unit | Obligation lead |
| --- | --- | --- | --- | --- |
| [003:T001](../../../../../../specs/003-salon-commission-statement/tasks.md#L27) | open | U | X-SALON-003-T001 | `T001 Confirm the five decisions, complete one money-station plan critique through the designated` |
| [003:T002](../../../../../../specs/003-salon-commission-statement/tasks.md#L28) | open | U | X-SALON-003-T001 | `T002 Check the landing-time availability of src/lib/accounting/post-if-enabled.ts against R05 ` |
| [003:T003](../../../../../../specs/003-salon-commission-statement/tasks.md#L29) | open | I | SALON-003-T003 | `T003 Create src/lib/commissions/__tests__/salon-4-6-fixture.ts using src/lib/db/test-support/` |
| [003:T004](../../../../../../specs/003-salon-commission-statement/tasks.md#L39) | open | I | X-SALON-003-T004 | `T004 [P] Write failing migration and persistence tests in src/lib/commissions/__tests__/salon-4` |
| [003:T005](../../../../../../specs/003-salon-commission-statement/tasks.md#L40) | open | I | X-SALON-003-T004 | `T005 [P] Write failing access and replay tests in src/app/api/__tests__/salon-4-6-access.pglite` |
| [003:T006](../../../../../../specs/003-salon-commission-statement/tasks.md#L41) | open | I | X-SALON-003-T004 | `T006 [P] Extend src/app/api/__tests__/money-commissions.pglite.test.ts with mixed-origin payou` |
| [003:T007](../../../../../../specs/003-salon-commission-statement/tasks.md#L45) | open | I | X-SALON-003-T007 | `T007 Extend src/lib/db/schema.ts with the header definitions from data-model.md §2 for Stat` |
| [003:T008](../../../../../../specs/003-salon-commission-statement/tasks.md#L46) | open | I | X-SALON-003-T007 | `T008 Define the membership relationships and partial unique indexes in src/lib/db/schema.ts us` |
| [003:T009](../../../../../../specs/003-salon-commission-statement/tasks.md#L47) | open | I | X-SALON-003-T007 | `T009 Implement the reviewed schema, tenant-qualified reference keys, conditional constraints, li` |
| [003:T010](../../../../../../specs/003-salon-commission-statement/tasks.md#L48) | open | I | X-SALON-003-T007 | `T010 Update src/lib/billing/delete-tenant.ts to delete statement memberships before payout hea` |
| [003:T011](../../../../../../specs/003-salon-commission-statement/tasks.md#L49) | open | I | X-SALON-003-T011 | `T011 Implement tenant-scoped operation guards and replay integration in src/lib/commissions/sta` |
| [003:T012](../../../../../../specs/003-salon-commission-statement/tasks.md#L50) | open | I | X-SALON-003-T011 | `T012 Apply explicit tenant and legacy-origin predicates and compatible response projections in ` |
| [003:T013](../../../../../../specs/003-salon-commission-statement/tasks.md#L62) | open | I | X-SALON-003-T013 | `T013 [P] Write contract tests in src/app/api/__tests__/salon-4-6-prepare.pglite.test.ts for st` |
| [003:T014](../../../../../../specs/003-salon-commission-statement/tasks.md#L63) | open | I | X-SALON-003-T013 | `T014 [P] Write ledger and aggregate tests in src/lib/commissions/__tests__/salon-4-6-prepare.pg` |
| [003:T015](../../../../../../specs/003-salon-commission-statement/tasks.md#L64) | open | I | X-SALON-003-T013 | `T015 [P] Write Arabic and English preparation tests in src/app/c/[slug]/settings/salon-statemen` |
| [003:T016](../../../../../../specs/003-salon-commission-statement/tasks.md#L68) | open | I | X-SALON-003-T016 | `T016 Implement exact aggregation and approval-result classification in src/lib/commissions/stat` |
| [003:T017](../../../../../../specs/003-salon-commission-statement/tasks.md#L69) | open | I | X-SALON-003-T016 | `T017 Implement the tenant-qualified candidate query, outstanding carry selection, employee/curre` |
| [003:T018](../../../../../../specs/003-salon-commission-statement/tasks.md#L70) | open | I | X-SALON-003-T016 | `T018 Implement authorized evidence projection, employee selection, history, detail, original ear` |
| [003:T019](../../../../../../specs/003-salon-commission-statement/tasks.md#L71) | open | I | X-SALON-003-T016 | `T019 Implement strict preparation, list and detail validation in src/lib/validation/schemas/sal` |
| [003:T020](../../../../../../specs/003-salon-commission-statement/tasks.md#L72) | open | P | X-SALON-003-T020 | `T020 Read .agents/skills/ui-sdk/SKILL.md, the installed SDK llms.txt, applicable core.md h` |
| [003:T021](../../../../../../specs/003-salon-commission-statement/tasks.md#L84) | open | I | X-SALON-003-T021 | `T021 [P] Write approval contract tests in src/app/api/__tests__/salon-4-6-approve.pglite.test.t` |
| [003:T022](../../../../../../specs/003-salon-commission-statement/tasks.md#L85) | open | I | X-SALON-003-T021 | `T022 [P] Write cutoff and supplemental tests in src/lib/commissions/__tests__/salon-4-6-cutoff.` |
| [003:T023](../../../../../../specs/003-salon-commission-statement/tasks.md#L86) | open | I | X-SALON-003-T021 | `T023 [P] Write carry persistence tests in src/lib/commissions/__tests__/salon-4-6-carry.pglite.` |
| [003:T024](../../../../../../specs/003-salon-commission-statement/tasks.md#L87) | open | I | X-SALON-003-T021 | `T024 [P] Write approval interaction tests in src/components/commissions/__tests__/salon-4-6-app` |
| [003:T025](../../../../../../specs/003-salon-commission-statement/tasks.md#L91) | open | I | X-SALON-003-T025 | `T025 Implement approval in src/lib/commissions/statements/approve.ts using stream and header l` |
| [003:T026](../../../../../../specs/003-salon-commission-statement/tasks.md#L92) | open | I | X-SALON-003-T025 | `T026 Implement src/app/api/salon-statements/[id]/approve/route.ts and its strict request schem` |
| [003:T027](../../../../../../specs/003-salon-commission-statement/tasks.md#L93) | open | I | X-SALON-003-T025 | `T027 Implement src/components/commissions/StatementApproval.tsx and integrate it into src/app` |
| [003:T028](../../../../../../specs/003-salon-commission-statement/tasks.md#L105) | open | I | X-SALON-003-T028 | `T028 [P] Write settlement queue and payment contract tests in src/app/api/__tests__/salon-4-6-p` |
| [003:T029](../../../../../../specs/003-salon-commission-statement/tasks.md#L106) | open | I | X-SALON-003-T028 | `T029 [P] Write exact money and rounding tests in src/lib/commissions/__tests__/salon-4-6-money.` |
| [003:T030](../../../../../../specs/003-salon-commission-statement/tasks.md#L107) | open | I | X-SALON-003-T028 | `T030 [P] Write persistence tests in src/lib/accounting/__tests__/salon-4-6-posting.pglite.test.` |
| [003:T031](../../../../../../specs/003-salon-commission-statement/tasks.md#L108) | open | I | X-SALON-003-T028 | `T031 [P] Write concurrency and retry tests in src/lib/commissions/__tests__/salon-4-6-payment-c` |
| [003:T032](../../../../../../specs/003-salon-commission-statement/tasks.md#L109) | open | I | X-SALON-003-T032 | `T032 [P] Write payer UI tests in src/components/commissions/__tests__/salon-4-6-settlement.test` |
| [003:T033](../../../../../../specs/003-salon-commission-statement/tasks.md#L113) | open | I | X-SALON-003-T033 | `T033 Implement payable calculation and settlement reconciliation in src/lib/commissions/stateme` |
| [003:T034](../../../../../../specs/003-salon-commission-statement/tasks.md#L114) | open | I | X-SALON-003-T033 | `T034 Reuse or supply the single shared postIfEnabled implementation in src/lib/accounting/pos` |
| [003:T035](../../../../../../specs/003-salon-commission-statement/tasks.md#L115) | open | I | X-SALON-003-T033 | `T035 Implement strict transaction-bound voucher generation in src/lib/accounting/commission-sta` |
| [003:T036](../../../../../../specs/003-salon-commission-statement/tasks.md#L116) | open | I | X-SALON-003-T033 | `T036 Implement atomic settlement in src/lib/commissions/statements/pay.ts, including authorize` |
| [003:T037](../../../../../../specs/003-salon-commission-statement/tasks.md#L117) | open | I | X-SALON-003-T037 | `T037 Implement src/app/api/salon-statements/payable/route.ts and src/app/api/salon-statements` |
| [003:T038](../../../../../../specs/003-salon-commission-statement/tasks.md#L118) | open | I | X-SALON-003-T037 | `T038 Implement src/app/c/[slug]/accounting/commission-settlements/page.tsx and src/components` |
| [003:T039](../../../../../../specs/003-salon-commission-statement/tasks.md#L130) | open | I | X-SALON-003-T039 | `T039 [P] Write export contract and authorization tests in src/app/api/__tests__/salon-4-6-expor` |
| [003:T040](../../../../../../specs/003-salon-commission-statement/tasks.md#L131) | open | I | X-SALON-003-T039 | `T040 [P] Write serializer and reconciliation tests in src/lib/commissions/__tests__/salon-4-6-c` |
| [003:T041](../../../../../../specs/003-salon-commission-statement/tasks.md#L132) | open | I | X-SALON-003-T039 | `T041 [P] Write export interaction tests in src/app/c/[slug]/settings/salon-statements/__tests__` |
| [003:T042](../../../../../../specs/003-salon-commission-statement/tasks.md#L136) | open | I | X-SALON-003-T042 | `T042 Implement the deterministic record projection, trusted monetary formatting and protected te` |
| [003:T043](../../../../../../specs/003-salon-commission-statement/tasks.md#L137) | open | I | X-SALON-003-T042 | `T043 Implement src/app/api/salon-statements/[id]/export/route.ts using the complete authorized` |
| [003:T044](../../../../../../specs/003-salon-commission-statement/tasks.md#L138) | open | I | X-SALON-003-T042 | `T044 Integrate complete statement downloads into src/app/c/[slug]/settings/salon-statements/[id` |
| [003:T045](../../../../../../specs/003-salon-commission-statement/tasks.md#L150) | open | I | X-SALON-003-T045 | `T045 [P] Extend src/app/api/__tests__/salon-4-6-access.pglite.test.ts with the complete route ` |
| [003:T046](../../../../../../specs/003-salon-commission-statement/tasks.md#L151) | open | I | X-SALON-003-T045 | `T046 [P] Write end-to-end mixed-origin persistence regressions in src/app/api/__tests__/salon-4` |
| [003:T047](../../../../../../specs/003-salon-commission-statement/tasks.md#L152) | open | I | X-SALON-003-T045 | `T047 [P] Write navigation and permission tests in src/lib/navigation/__tests__/salon-4-6-naviga` |
| [003:T048](../../../../../../specs/003-salon-commission-statement/tasks.md#L156) | open | I | X-SALON-003-T048 | `T048 Integrate the management and settlement destinations into src/lib/navigation/module-sideba` |
| [003:T049](../../../../../../specs/003-salon-commission-statement/tasks.md#L157) | open | I | X-SALON-003-T048 | `T049 Complete the handler coverage inventory in src/lib/branches/scope-coverage.ts and enforce` |
| [003:T050](../../../../../../specs/003-salon-commission-statement/tasks.md#L165) | open | I | X-SALON-003-T050 | `T050 Implement and run e2e/tests/salon-commission-statements.spec.ts against the isolated loca` |
| [003:T051](../../../../../../specs/003-salon-commission-statement/tasks.md#L166) | open | P | X-SALON-003-T051 | `T051 Execute the 1,000-event performance measurements and five-manager usability protocol in sp` |
| [003:T052](../../../../../../specs/003-salon-commission-statement/tasks.md#L167) | open | U | X-SALON-003-T052 | `T052 Have the lead execute all four commands in specs/003-salon-commission-statement/quickstart` |
| [003:T053](../../../../../../specs/003-salon-commission-statement/tasks.md#L168) | open | U | X-SALON-003-T052 | `T053 Obtain independent Codex gpt-6.2-sol medium-effort read-only review of the station diff a` |
| [003:T054](../../../../../../specs/003-salon-commission-statement/tasks.md#L169) | open | U | X-SALON-003-T054 | `T054 Complete the heavy findings debate required by .specify/memory/constitution.md Principle ` |
| [003:T055](../../../../../../specs/003-salon-commission-statement/tasks.md#L170) | open | U | X-SALON-003-T054 | `T055 Route accepted fixes through the authorized implementation pipeline, add reproducing tests ` |
| [003:T056](../../../../../../specs/003-salon-commission-statement/tasks.md#L171) | open | U | X-SALON-003-T056 | `T056 Have the lead verify the final diff and commit the station artifacts under specs/003-salon` |
| [003:T057](../../../../../../specs/003-salon-commission-statement/tasks.md#L172) | open | U | X-SALON-003-T056 | `T057 After verified merge, hand the deployment verification to the operations session under .sp` |

## Primary unit IDs

`X-SALON-003-T001`, `SALON-003-T003`, `X-SALON-003-T004`, `X-SALON-003-T007`, `X-SALON-003-T011`, `X-SALON-003-T013`, `X-SALON-003-T016`, `X-SALON-003-T020`, `X-SALON-003-T021`, `X-SALON-003-T025`, `X-SALON-003-T028`, `X-SALON-003-T032`, `X-SALON-003-T033`, `X-SALON-003-T037`, `X-SALON-003-T039`, `X-SALON-003-T042`, `X-SALON-003-T045`, `X-SALON-003-T048`, `X-SALON-003-T050`, `X-SALON-003-T051`, `X-SALON-003-T052`, `X-SALON-003-T054`, `X-SALON-003-T056`, `REQ-SALON-003-FR-001`, `REQ-SALON-003-FR-007`, `REQ-SALON-003-FR-013`, `REQ-SALON-003-FR-019`, `REQ-SALON-003-FR-025`, `REQ-SALON-003-FR-031`, `REQ-SALON-003-FR-037`, `REQ-SALON-003-FR-043`, `REQ-SALON-003-SC-002`, `REQ-SALON-003-SC-008`
