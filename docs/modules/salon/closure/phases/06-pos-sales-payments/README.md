# SAL-P06-GIFT · README

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

Checkout, services, retail lines, gift card, credit, returns and void

Packages SALQA COMM. Start at `src/app/api/sales/route.ts`. Contract anchors `033:T070`, `033:FR-012`, `033:FR-013`. Follow package paths and cross-module effects in [discovery](../../SALON-DISCOVERY.md). Use the original acceptance text where an excerpt is abbreviated.

Inputs — 01, 02, PAY, GL, customer credit, inventory.

Keep gift face 10.999 KWD separate from credited cash excess 0.236. Sum 11.235, no duplicate revenue, balance wallet and advances exactly once.

Replay, insufficient advance configuration, foreign customer, ordinary change, disabled auto-post and void. Test mixed sale separately.
