# Specification Quality Checklist — Drawer cash movements

**Purpose** Review requirements for station 3.5 against the clarified station plan.

**Created** 2026-12-12

**Feature** [Specification](../spec.md)

## Content Quality

- [x] CHK001 Business requirements exclude languages, frameworks and endpoints.
- [x] CHK002 Cashier, supervisor and accountant outcomes explain the value.
- [x] CHK003 The worked shifts are readable without engineering knowledge.
- [x] CHK004 Scenarios, requirements, entities, outcomes and boundaries are complete.

## Requirement Completeness

- [x] CHK005 No unresolved inline placeholders remain. Q1–Q7 have dated PM decisions, including the Q1 option A refinement.
- [x] CHK006 Each requirement has a testable result.
- [x] CHK007 Success criteria specify exact balances, counts, ordering or coverage.
- [x] CHK008 Outcomes can be assessed independently of the implementation.
- [x] CHK009 Acceptance scenarios include successful, denied and failed operations.
- [x] CHK010 Retry, concurrency, correction, cancellation and historical cases are covered.
- [x] CHK011 Scope separates physical cash movements from trading and back-office settlement.
- [x] CHK012 Dependencies and scope boundaries are explicit.

## Feature Readiness

- [x] CHK013 Stories 1–3, edge cases and SC-001 through SC-006 cover FR-001 through FR-015.
- [x] CHK014 Primary journeys include all four kinds, close, reprint and financial tracing.
- [x] CHK015 Examples reconcile 5.375, 7.625 and 5.750 independently.
- [x] CHK016 Storage, authentication and transaction details live in the model, contract and plan.

## Notes

The checks concern the documents only. Implementation, test execution and heavy review remain separate.

### Clarification review

The [decisions](../spec.md#clarifications) are recorded as PM (owner-delegated, 2026-12-12). The [validation guide](../quickstart.md#acceptance-tests-for-approval-and-posting) defines the acceptance tests.

| Coverage | Review |
| --- | --- |
| Functional scope, data and lifecycle | Q2–Q4 define account mappings. Q6 and Q7 cover one full reversal and prospective rollout. |
| Interaction, terminology, completion criteria | Clear through stories, FR-014 and measurable outcomes |
| Q1 A with approval | Default 0.000. Only above-limit original pay-outs and safe drops by cashiers or POS users need a different scoped manager or owner. Managers and owners can record alone. Cases (a)–(d) cover missing approval, valid approval, solo recording and explicit self-approval refusal with `DRAWER_APPROVAL_REQUIRED`. Check audit approver ID and server approval time together or both null. |
| Q5 B | Count every movement. Test ON atomic journal, OFF drawer only, both reversals, mode changes and missing-journal rollback. See [Principle II deviation](../plan.md#complexity-tracking). |
| Analysis scope | [Tasks](../tasks.md) cover FR-001 through FR-015 and SC-001 through SC-006. Each story starts with tests. Field citations resolve to [the model](../data-model.md). Migration order is after the layaway migration (provisional). |
