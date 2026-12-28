# SAL-P15-PHONE · README

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

Real iPhone and Android, operational equipment and operator sign-off

Packages ATT SALQA. Start at `src/app/c/[slug]/attendance/page.tsx`. Contract anchors `033:T100`, `033:T101`, `011:SC-001`, `012:SC-001`. Follow package paths and cross-module effects in [discovery](../../SALON-DISCOVERY.md). Use the original acceptance text where an excerpt is abbreviated.

Inputs — 09, OQ-10, operator and two physical phones.

Time armed in and out through visible confirmation separately per platform and action. 011 SC-001 starts at valid QR presentation (95% within 10s). 012 SC-001 starts at scan initiation (at least 19/20 within 15s). Keep denominators separate.

Reject camera and GPS, retry safely, test real receipt printer if used. Prior refusal evidence does not prove timing.
