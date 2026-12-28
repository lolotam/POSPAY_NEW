# SAL-P01-ACCESS · README

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

Company creation, salon defaults, setup, navigation, subscription and branches

Packages SALQA HR. Start at `src/app/c/[slug]/setup/page.tsx`. Contract anchors `033:T110`, `011:FR-001`. Follow package paths and cross-module effects in [discovery](../../SALON-DISCOVERY.md). Use the original acceptance text where an excerpt is abbreviated.

Inputs — 00, account and tenant fixtures.

Sign in via account, create a disposable salon, complete setup twice and compare defaults, roles and sidebar with a restricted second branch.

Inactive subscription, disabled branch, copied deep link or foreign slug must not grant access.
