# SAL-P02-CAT · README

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

Services, categories, duration, staff assignment and customers

Packages BOOK COMM. Start at `src/app/c/[slug]/items/page.tsx`. Contract anchors `015:FR-001`, `033:T110`. Follow package paths and cross-module effects in [discovery](../../SALON-DISCOVERY.md). Use the original acceptance text where an excerpt is abbreviated.

Inputs — 01, catalog, price and customer grants.

Create a timed service and customer in A. Check buffer, assigned staff, exact displayed price and repeated search before booking.

Inactive service, unavailable staff and B-only customer must not enter A. Reopen stale price before save.
