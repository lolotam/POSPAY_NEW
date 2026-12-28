# SAL-P14-DAY · README

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

Connected salon day and integrated regression

Packages SALQA. Start at `e2e/tests/salon/phase4-closure.spec.ts`. Contract anchors `033:T106`, `033:T110`, `033:FR-021`. Follow package paths and cross-module effects in [discovery](../../SALON-DISCOVERY.md). Use the original acceptance text where an excerpt is abbreviated.

Inputs — 01–13, controlled PostgreSQL and local substitutes.

Trace a staff day from roster and booking to sale, tender, deposit, commission and payroll. Match every seeded balance and event count.

Disallow external network, real customer data, replay side effects, skipped cases and leaked fixture state.
