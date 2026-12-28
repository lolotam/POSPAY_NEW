# SAL-P09-CLOCK · README

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

QR issuance, attendance, geofence and corrections

Packages ATT. Start at `src/app/c/[slug]/attendance/page.tsx`. Contract anchors `011:SC-001`, `012:SC-001`, `033:T100`. Follow package paths and cross-module effects in [discovery](../../SALON-DISCOVERY.md). Use the original acceptance text where an excerpt is abbreviated.

Inputs — 03, branch time zone and OQ-10.

Clock in and out with fresh QR and accurate coordinates at boundary. Compare server time, branch and rest-day rules.

Reject reused identity, stale code, wrong branch and location refusal. Two eligible employees may share a rotating code.
