# SAL-P13-VIEW · README

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

UI, authorization, performance, localization and accessibility

Packages SALQA ATT. Start at `src/app/c/[slug]/service-appointments/page.tsx`. Contract anchors `033:T085`, `033:T093`, `013:FR-046`. Follow package paths and cross-module effects in [discovery](../../SALON-DISCOVERY.md). Use the original acceptance text where an excerpt is abbreviated.

Inputs — 01–12 affected pages, production build.

Measure each affected target, tab order, focus trap and error live region. Capture AR and EN layout, console, network and bundle delta.

Revoke permission mid-session, retry without sensitive data and reject stale submissions. Verify no overflow at small widths.
