# 06 · Inventory and customers — stage 6
> Transfer evidence only. Retain recovery restrictions. Do not dispatch from this historical queue. Use [the independent workspace register](../../management/COORDINATION.md) and [current policy](../../delivery-pipeline.md).
[Manager](00-PROJECT-MANAGER.md) · [Recovery ledger](BRANCHES-AND-MIGRATIONS.md) · [Units spec](../../../specs/018-units-of-measure/spec.md) · [Units tasks](../../../specs/018-units-of-measure/tasks.md)

**Own:** inventory quantities, units, reservations, physical stock movements, cost and customer policy. Keep a single active writer for this area. The old desktop handover and CLI lead are not two independent assignments.

## 6.1-B · Recover the implementation before continuing

[6.1-A](https://github.com/lolotam/POSPAY_NEW/pull/388) and the [legacy-line fix](https://github.com/lolotam/POSPAY_NEW/pull/389) landed. The later six local commits on `inv/6.1-uom-b` did not. Recover `f5305fc0`, the local edits to `src/app/api/layaways/route.ts` and `src/lib/validation/schemas/layaways.ts`, and the four untracked PGlite suites for holds, availability, layaways and sales orders under `src/lib/uom/__tests__/`. Preserve review notes separately for the authorized reviewer.

**First verification after release:** T072 has local lint and whitespace checks only. Run the targeted layaway cases `FR-046 AC-1` and `FR-091 AC-3` with one worker, then type-check. For two cartons of 24, creation records demand of 48, leaves 72 on hand and reserves zero. Keep the agreed commercial price and payment terms. Do not infer this creation snapshot from a query performed after completion. Coordinate the overlapping line insert with the separate `lay-cash` work; do not overwrite its totals, tax or payment changes.

| Open work | Evidence or dependency |
| --- | --- |
| FR-044 vs FR-045 | A separate sale competes with the hold; resuming the same hold is different. With 30 pieces and 24 held, seven at 2.450 KWD must be refused; six at 2.100 must leave 24. Before the local T072 change, both seven-piece paths were incorrectly accepted. Six-piece paths left 24 but lacked unit evidence. The hold itself remained |
| T067 and T068 | A prior tool action for T067 was denied. Do not retry or reroute it through a new session. Resolve the authorization boundary with the owner. Do not activate a new hold format until all readers agree on physical availability |
| T073 completion | Depends on shared availability. Check accepted factor after changes, 48-piece stock movement, 12.000 KWD cost and refusal with only 47 available. Not covered by creation alone |
| T066 and later fulfilment | Three cartons should reserve 72 pieces. Check partial invoicing, repeated source lines, cancellation and void. Missing original invoice accounting is a distinct blocker; no original posting is not proof of a reversal bug |

## 6.8 and other stations

[Customer policy](../../../specs/031-customer-credit-tags-block/spec.md) is a separate local branch at `7b025bd8`. Its review requested changes. The recorded schema comparison failed five of eight cases: 11 generated columns, 30 foreign keys and 21 indexes or uniqueness constraints were missing from the compared representation. Reconcile T001, schema, SQL and snapshot before requesting a number. Do not publish a second `0185`.

Consult the specs for [stock ledger](../../../specs/025-stock-ledger/spec.md), [batches](../../../specs/026-batches-expiry/spec.md), [waste](../../../specs/027-waste-stock/spec.md), [FIFO](../../../specs/028-fifo-cogs/spec.md), [materials](../../../specs/029-production-service-materials/spec.md) and [price lists](../../../specs/030-variants-price-lists/spec.md) before scheduling later work. Spec presence alone is not delivery evidence.
