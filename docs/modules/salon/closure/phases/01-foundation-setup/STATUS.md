# SAL-P01-ACCESS · STATUS

## 2026-12-29 - Main 3d4c1239

Dashboard refresh held focus on ee7e109e in both locales. Both R1 reviews approved. Deployment requires G8. See [delivery evidence](../../WORK-LOG.md).

## 2026-12-29 - Main 6b789bd3

Request recovery correction published at 93dd8a3c. See the [current delivery status](../../SALON-STATUS.md).

## 2026-12-29 - Dashboard read lifecycle

Main at capture was `cf8ed59b`. [PR #573 (SAL-P01-ACCESS / SAL-P13-VIEW)](https://github.com/lolotam/POSPAY_NEW/pull/573) at `ee7e109e` fixes obsolete widget reads and keeps keyboard focus visible during refresh. Independent focused tests passed. Local Windows build and [full CI](https://github.com/lolotam/POSPAY_NEW/actions/runs/52486933458) passed. Component browser evidence uses synthetic data. Dual independent review remains open. Integrated account journeys remain open. No release approval, main integration or phase acceptance is implied. [Test evidence](TESTING.md).

## 2026-12-29 - Delivery checkpoint

The hosted login inspection was read-only. No hosted mutations or inferred authenticated journey. Request recovery R5 has open findings. [Queue](../../SALON-STATUS.md) and [evidence](../../SALON-TESTING.md).

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

19 suites, 197 passes for setup, entitlements and related access. A separate synthetic Salon registration ran 6/6 on 666ec242 (reg2). Fresh Arabic default, API registration and company creation and UI sign-in passed. Initial dashboard navigation redirected to setup, so a visible main area alone cannot certify dashboard readiness. SETUP-salon-000–002 passed. The database confirmed setup_completed_at for the one synthetic Salon. The settings test timed out on networkidle, leaving eight cases unexecuted in setup1. SETUP-salon-003 repeated the 30 s timeout. The independent 004–011 run passed all eight. The probe then failed on a glob treated as literal. The final slug and exact pathname assertions passed in 7.6 s with no console errors (setup5). This gives 12 distinct passing Salon checks across runs. Other business types were not rerun. Onboarding, branch persistence and entitlement decisions still need a signed journey.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

**Account, company, entitlements and setup** · PARTIAL at main 4a701e2c. No standalone product delta attributed to this phase. Its closure records are on the shared documentation branch with local edits. None of the three candidates has merged.

Primary source checkmarks shared. Historical I/P/U/B counts shared. I signal shared. [Measurement limits and delivery state](../../SALON-STATUS.md). Authenticated browser roles and setup fixtures. No confirmed product fix.

**PARTIAL** · Agent 2 / T2 · P2 · Heavy risk for implementation.

setup02 and setupServiceAccess on 56d90481 cover seed, navigation, revocation, access and setup contracts. Browser roles still open.

Open — Capture fresh owner, cashier, receptionist and branch-limited journeys through dashboard and setup. Confirm entitlement and direct URL denial separately.

Primary allocation 0 original rows and 0 existing units. Zero means shared controls or a cross-reference, never zero work. The new checkpoint does not add a registry unit.

Blocker — Current-head independent evidence outstanding. No closure SHA, PR approval or deployment attributed.
