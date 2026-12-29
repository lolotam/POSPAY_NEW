# SAL-P13-VIEW · STATUS

## 2026-12-29 - Main 3d4c1239

Dashboard refresh focus passed in both locales. Independent customer alerts passed 26/26. Production, physical devices and integrated acceptance remain separate. See [delivery evidence](../../WORK-LOG.md).

## 2026-12-29 - Dashboard read lifecycle

Main at capture was `cf8ed59b`. [PR #573 (SAL-P01-ACCESS / SAL-P13-VIEW)](https://github.com/lolotam/POSPAY_NEW/pull/573) at `ee7e109e` fixes obsolete widget reads and keeps keyboard focus visible during refresh. Independent focused tests passed. Local Windows build and [full CI](https://github.com/lolotam/POSPAY_NEW/actions/runs/52486933458) passed. Component browser evidence uses synthetic data. Dual independent review remains open. Integrated account journeys remain open. No release approval, main integration or phase acceptance is implied. [Test evidence](TESTING.md).

## 2026-12-29 - Delivery checkpoint

Tenant redirect 2ae29ee8 and consent localization cf8ed59b merged and deployed. Login smoke alone does not prove the signed-in workflow. [Queue](../../SALON-STATUS.md) and [evidence](../../SALON-TESTING.md).

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

14 suites, 138 passes on access and UI. Offline Next compilation exposed seven unrecognized account font URLs. Strict allowlist fixed in ddb3479c with five passing regression checks. Offline build, deferred jsqr bundle check (chunk 9173) and T089 warm openings passed on 666ec242. T096 and the commission matrix passed. Subscription 404s and console output remain under investigation. No real-font layout or performance certification from offline substitute faces.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

**UI, access and performance** · PARTIAL at main 4a701e2c. No standalone product delta attributed to this phase. Its closure records are on the shared documentation branch with local edits. None of the three candidates has merged.

Primary source checkmarks 22/22 (100.0%). Historical I/P/U/B counts 22 / 0 / 0 / 0. I signal 22/22 (100.0%). [Measurement limits and delivery state](../../SALON-STATUS.md). Build and isolated browser walkthrough still required.

**PARTIAL** · Agent 2 / T2 · P2 · Medium risk for implementation.

Navigation suite 245 and access 45 at 572c28de. No current device acceptance.

Open — clock09leave10ui13 covers navigation and component cases. Browser layouts, measured timing and device checks remain open.

Primary allocation 22 original rows and 5 existing units. Zero means shared controls or a cross-reference, never zero work. The new checkpoint does not add a registry unit.

Blocker — Current-head independent evidence outstanding. No closure SHA, PR approval or deployment attributed.
