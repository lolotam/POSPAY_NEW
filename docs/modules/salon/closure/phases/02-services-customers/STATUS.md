# SAL-P02-CAT · STATUS

## 2026-12-29 - Main 3d4c1239

Customer recovery passed in both locales with synthetic data at tree d252a779. R8 concerned the prior head. The replacement a28b5de3 requires new review. See [delivery evidence](../../WORK-LOG.md).

## 2026-12-29 - Main 6b789bd3

Customer section recovery independently checked at 93dd8a3c. See the [current delivery status](../../SALON-STATUS.md).

## 2026-12-29 - Delivery checkpoint

The new SALON-CUST-002 regression passed with the guarded four-case run on 666ec242. The empty-list heading and zero rows are required before each positive query. The remaining request errors require separate verification on the corrected application. [Queue](../../SALON-STATUS.md) and [evidence](../../SALON-TESTING.md).

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

10 suites, 75 passes for service and customer boundaries. The generic customer run timed out waiting for dashboard before setup. After setup customers2 returned 2/3. CUST-001 could not find the English generic customer button. The other two allow conditional checks, so this is not evidence of persisted CRUD. The dedicated English client suite passed create, search and details. Edit initially missed the collapsed Contact tab. After reload, a new search and opening Contact, the stored phone matched. All four passed in 32.1 s and again with fixture guards in 40.2 s. Require a persisted visit against the selected branch and customer.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

**Service catalogue and clients** · PARTIAL at main 4a701e2c. No standalone product delta attributed to this phase. Its closure records are on the shared documentation branch with local edits. None of the three candidates has merged.

Primary source checkmarks shared. Historical I/P/U/B counts shared. I signal shared. [Measurement limits and delivery state](../../SALON-STATUS.md). Signed-in test data. No verified new defect.

**PARTIAL** · Agent 2 / T2 · P2 · Medium risk for implementation.

setup02 and setupServiceAccess on 56d90481 exercise catalog flags, authorization, request replay and customer policies. Browser privacy still open.

Open — Prove service vs stock item handling and customer privacy with fresh list, editor and POS journeys.

Primary allocation 0 original rows and 0 existing units. Zero means shared controls or a cross-reference, never zero work. The new checkpoint does not add a registry unit.

Blocker — Current-head independent evidence outstanding. No closure SHA, PR approval or deployment attributed.
