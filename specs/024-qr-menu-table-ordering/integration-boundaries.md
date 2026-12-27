# QR ordering integration record

The [setup tasks](tasks.md#phase-1--setup-and-integration-boundaries) were checked against [7910d5f23](https://github.com/lolotam/POSPAY_NEW/commit/7910d5f23765814f459ce381d620bf0606d7ae82) on 2026-12-27. This record covers design and source inspection only. Public ordering stays disabled.

## T001 · Scope and dependencies

The [specification](spec.md) requires staff approval before kitchen dispatch. The [constitution](../../.specify/memory/constitution.md), [project pipeline](../../docs/pospay/PIPELINE.md) and [delivery policy](../../docs/delivery-pipeline.md) govern subsequent implementation and review. This documentation change grants no activation or migration authority.

The original 0189 placeholder is occupied by the GL usage lock. Customer display and kitchen stations use 0190 and 0191. The pending delivery platform change has priority for 0192. Confirm the journal and obtain a separate assignment at T005 before generating any QR artifacts. Neither the pending printing changes nor delivery platforms are prerequisites for this document.

## T002 · Interfaces to preserve

| Source | Existing contract | Check before activation |
| --- | --- | --- |
| [Service charge](../019-service-charge/plan.md) and [bill pricing](../../src/lib/pos/restaurant-bill.ts) | Accepted lines and bill totals use the restaurant pricing path. | Compare additions on bills with and without a service snapshot, including a previously removed charge. |
| [Delivery zones and hours](../020-delivery-zones-hours/plan.md) | Delivery policy has its own branch lock. | Confirm dine-in approval neither changes delivery fields nor depends on an open delivery window. |
| [Payment attempts](../../src/app/api/pos/payment-attempts/route.ts) | The order association and version checks are separate. | Race a protected payment against approval in both orders. A stale quote must never alter the protected bill. Cover legacy null associations, pending, review and approved but unsettled attempts. |

## T003 · Transaction boundaries

Apply [the proposed order](plan.md#9-transaction-design-and-lock-order) to each writing path. The existing [branch bill locks](../../src/lib/pos/open-table-bills.ts) and [global lock order](../../docs/pospay/LOCK_ORDER.md) remain authoritative.

- **Staff approval.** Discover the branch and physical table without locks. Take shift and branch locks before shared kitchen routing and table coordination. Revalidate under the order lock. Race first approval against ordinary bill creation and prove only one order and one kitchen dispatch survive replay.
- **Table changes.** Cover merges, reassignment and every table release. Take all affected physical table keys before order rows. A changed branch or table requires rollback and a fresh lookup.
- **Offline replay.** At T053 and T108, trace `applyOrder` and `writeOrder` in [offline orders](../../src/lib/pos/offline/orders.ts) and each caller. Where an order is already locked, move table key acquisition before the order lock for all table lifecycle changes. Preserve unresolved register evidence and test stale versions. Never enqueue QR decisions offline.
- **Guest operations.** Keep network admission separate. Submission and withdrawal cannot request a shift or branch lock after table coordination. Test concurrent expiry and withdrawal without a commercial write.

These are proposed checks. T004 still requires the UI guide review. T005 still requires a migration decision.
