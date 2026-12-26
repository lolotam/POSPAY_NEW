# Implementation Plan: Item variants and price lists (6.7)

**Branch**: `inv/6.7-variants-spec` | **Date**: 2026-12-19 | **Spec**: [030](spec.md)

**Input**: [Feature specification](spec.md), owner Q1–Q8, [constitution v1.1.1](../../.specify/memory/constitution.md) and [delivery pipeline](../../docs/pospay/PIPELINE.md).

## Summary

Group existing product rows under a non-sellable family. Use the existing item key everywhere stock or cost moves. Resolve an exact selling-unit price on each addition, persist server-owned evidence and carry it through settlement. Compose a return and a new sale in a single transaction for a swap. This package describes future implementation. Prior station designs are integration dependencies, not claims that those helpers already ship in this checkout.

## Technical Context

| Aspect | Decision |
| --- | --- |
| Language/Version and platform | TypeScript in the existing Next.js 16 App Router, React 19 web POS and dashboard. Read the installed Next.js guides before implementation. |
| Primary dependencies | Drizzle, existing validation, tenant, roles, money, offline, accounting and inventory modules. Follow the local ui-sdk skill and installed component guides. |
| Storage | PostgreSQL 18, additive numbered migration, exact decimal text at API boundaries. No new inventory balance or chart. |
| Testing | Jest, two-tenant PGlite for persistence and real handlers, pure ranking tests, UI tests and visual matrix. Only irreproducible lock races may use local disposable Postgres under constitution III. |
| Performance goals | Resolve a basket in set queries per context. For 1 and 100 rows assert equal price query counts, one candidate query and one batched general-price read, excluding existing scope and stock checks. No per-member list fetch. |
| Constraints | Existing GCC currency, branch, order-type, reservation, split, discount and tender policies. Default Kuwait time and KWD. |
| Scale/Scope | Five stories, existing product catalogue, POS, holds, orders, layaways, offline replay, returns, linked exchanges and receipts. No service or recipe configuration changes. |

## Constitution Check

C12 and C14 are owner-approved. Confirm cross-artifact consistency with a final `/speckit-analyze` pass before implementation; the evidence below remains required before delivery.

| Principle | Design status | Verification | Required evidence |
| --- | --- | --- | --- |
| I Tenant isolation | Specified | Pending | Tenant RLS, explicit predicates, composite ownership, company/business/branch checks, two-tenant PGlite on each persistence surface. |
| II Money correctness | Specified | Pending | Scale 3, bigint minor units, exact rational rates, per-line half-up, server validation, tender ceilings, advance handling, shift and posting matrix. |
| III Test-backed delivery | Specified | Pending | Failing tests first including old wrong-amount reproductions, AC mapping, four gates and no shared DB. |
| IV Migration discipline | Specified | Pending | PM assigns NNNN. Journal in order. No embedded transaction, no automatic conversion or historical rewrite. |
| V Arabic-first UI | Specified | Pending | Arabic/English messages, ui-sdk on touched controls with compatible exports, directions and four viewport widths. |
| VI Production safety | Specified | Pending | No production changes, credentials or deploy steps. Only lead may push to `pospay`. Ops owns read-only checks after merge. |
| VII Spec delivery | Owner decisions closed; analysis pending | C12 and C14: Owner-approved (Walid), 2026-12-26 — Option 1 | Preserve Q1–Q8. Confirm all affected artifacts with a final `/speckit-analyze` pass before implementation. Lead owns coordination and commits. PM owns numbering and merge. |

**Finding 12 — Owner-approved (Walid), 2026-12-26 — Option 1.** Allow a unit or factor edit, automatically invalidate affected published price-list rows, and apply Q5 pricing to new sales until republication. Preserve accepted invoices and offline snapshots.

**Finding 14 — Owner-approved (Walid), 2026-12-26 — Option 1.** Correct via a subsequent return or exchange on the replacement item. No atomic paired reversal; the original return stays closed.

## Project Structure

### Documentation (this feature)

[spec.md](spec.md) defines acceptance. This plan includes design rationale and validation. [data-model.md](data-model.md) defines canonical constraints. [contracts/catalogue.md](contracts/catalogue.md) and [contracts/checkout.md](contracts/checkout.md) define API and UI behavior. [tasks.md](tasks.md) assigns test and implementation work. [analysis.md](analysis.md) records the final cross-check.

### Source Code (repository root)

| Owner or area | Integration points |
| --- | --- |
| Inventory | `src/lib/variants/` for grouping and scan resolution, `src/lib/pricing/` for context, revisions, resolution, evidence and exchange composition. Routes under `src/app/api/item-families/`, `price-lists/`, `sales-channels/`, `price-lines/` and `exchanges/` under the same API root. |
| Shared storage and permissions | Coordinate `src/lib/db/schema.ts`, `drizzle/meta/_journal.json`, `src/lib/auth/roles.ts`, `src/lib/branches/scope-coverage.ts`, shared validation, imports, cleanup and translations with their owners before editing. |
| Restaurant lead | **Owns `src/app/api/sales/route.ts`.** Supply `src/lib/pricing/sale.ts` and contract tests. Restaurant lead wires prepare, validate, post and response calls alongside `src/lib/uom/sale.ts`. Agree changes to restaurant orders, splits, offline sync, GL and POS components with that lead. No competing route rewrite or nested HTTP sales calls. |
| POS lead with restaurant lead | `src/app/c/[slug]/pos/page.tsx` owns addition identity through submission. `src/lib/pos/profile-rules.ts` and `src/lib/pos/restaurant-bill.ts` compare resolved baselines. `src/components/pos/OfflineBills.tsx` and `src/lib/pos/offline/sync.ts` handle snapshot selection and ordered acknowledgements. |
| Finance and inventory leads | `src/lib/sales/tenders.ts`, `src/lib/accounting/auto-post.ts`, `src/app/api/sales/[id]/route.ts`, payment cancellation and order invoicing share funding, allocation and void guards. |
| UI | `src/app/c/[slug]/items/page.tsx`, `src/app/c/[slug]/settings/pos-profiles/page.tsx`, `src/components/pos/ProductGrid.tsx`, `src/components/pos/CartPanel.tsx`, receipt and return surfaces. |

**Structure decision** — retain current route ownership. Keep calculations pure and pass the caller's tenant transaction into every persistence helper.

## Phase 0 — Prior decisions and design rationale

| Source | Reuse and trade-off |
| --- | --- |
| [018 units](../018-units-of-measure/plan.md) | `src/lib/uom/` supplies mapping, exact quantity, snapshot, barcode namespace, availability and alternative-unit returns. A second variant stock dimension would split existing history. |
| [025 ledger](../025-stock-ledger/plan.md) | Use `prepareStockPosting(tx, context, intents)` and `postStockMovement(prepared, intent)` in `src/lib/inventory/stock-posting.ts`. One movement per accepted effect, with immutable references, balance after and 5910 pair when needed. Verify upstream 5910 in the combined chart and settings before relying on it. |
| [026 batches](../026-batches-expiry/contracts/batches.md) | Batch helper enforces expiry through the printed local day, quarantine, authorized explicit selection, FEFO, unknown last with visible warning and original lot restitution. |
| [027 waste](../027-waste-stock/contracts/waste.md) | Keep disposition, waste reasons, serial and deficit-location rules. Ordinary waste uses `defaultStockAdjustmentAccountId` (5500). Keep measured waste cost behind `viewReports` and existing surface permission. |
| [028 FIFO](../028-fifo-cogs/spec.md) | Use `fifo-posting.ts` per tenant/item/warehouse independent of physical lot. Restore eligible customer returns to the front at original effective cost. Preserve true-ups, deficit ownership and supplier limits. Physical rounding alone uses 5910. Money-only settlement remains a separate COGS component. |
| [019 restaurant](../019-service-charge/plan.md) | Migration `0184` introduces nullable `lineKind` on sale and GL lines. Reuse `goods`, `service_charge` and 019 legacy interpretation. No duplicate column, enum, backfill or variant kind. Price only eligible product goods. |
| [006 offline](../006-offline-pos/spec.md) | Extend existing authorized snapshots and per-action reconciliation. A current catalogue lookup cannot prove a historical price. |

## Phase 1 — Design and integration order

1. Resolve both owner decisions and rerun analysis. Agree shared interfaces and merge order with the PM and restaurant lead. Recheck landed names before wiring. Contracts and pure tests can proceed independently. Integration requires the relevant 018 and 025–028 contracts and 019 discriminator on the combined head.
2. Implement additive model, scoped permissions and collision checks. Apply the catalogue endpoint precedence table, company scope and strict sibling creation to all writers, including imports. Guard both recipe and product writes, exclude gift cards and preserve retained base barcodes independently of the sale default. Validate first conversion with existing history and an empty sibling. Do not publish UI until every affected writer honors the invariants.
3. Implement generation-checked scope transitions including empty states, mapping evidence and signed-off loss reasons. Simulate exact warehouse FIFO coverage and compare tax-exclusive revenue under the catalogue contract. Track unknown cost separately from proven zero and re-evaluate on actual issues and corrections. Resolve candidates in one set for all requested units and their base mappings. Join on tenant and item first, then unit. Use presence ranking in the catalogue contract. Cache only immutable revision data. Refresh previews after commit.
4. Integrate server additions and fulfillment across live carts, holds, sales orders, restaurant orders, layaways, split and offline paths. Carry accepted snapshots into invoices and reprints. Direct fresh sales resolve under lock. Validate authorized overrides against the scoped weighted and modified baseline before totals. Preserve separate addition IDs, durable command outcomes after cache expiry and cumulative component shares through cancellations and reissues. Consume mixed 409 envelopes in the actual sync client. Follow the checkout status matrix for HTTP 422, pending 503 and stock conflict 409.
5. Compose exchange under one tenant transaction and one idempotency claim. Verify both source and replacement before finalizing either. Apply the [journal matrix](contracts/checkout.md#journal-matrix) and funding grants atomically. Settle the replacement receivable, trace later refunds to original applied payments, protect linked voids and exercise both auto-post modes including suppressed return waste and independent 5910. Reconcile quantities, exact ledger effects and tenders before publishing notifications.

### Locking and failure boundaries

Extend [028 §9](../028-fifo-cogs/spec.md#9-lock-order), [global order](../../docs/pospay/LOCK_ORDER.md) and `src/lib/inventory/stock-locks.ts` with this single matrix for both exchange legs, all checkout paths, catalogue edits and competing writers. Discover the complete union before mutations. Within each resource class sort by tenant then stable identity, deduplicate and take the strongest needed mode first. Skip unused classes. Never restart the sequence per leg.

| Stage | Acquisition and protected evidence |
| --- | --- |
| Before 1 | After authorization, claim command keys in canonical order, including first-cart and embedded commands. No tracked inserts. |
| 1 | Lock all required `pos_opening_entries`, then profile rows, then cashier assignments using `src/lib/branches/operations.ts`. Reuse this early protection for channel binding and scope assertions. Rebinding locks the same profile exclusively and never seeks an earlier shift afterward. |
| 2–3 | Branch-bill advisory keys in branch order, then booking/staff, queue, appointment deposit advisory key including absent, appointment and deposit row in inherited order. |
| 4–5 | Restaurant orders, tables and split ancestry, sales orders and remaining 018/028 sources in inherited order including recipes and reservation owners. Include holds, layaways and carts in that order, then work orders and parts. |
| 6 | All sales including ancestors and replacement, original lines, active returns, purchases and commercial allocations. Then accepted lines and claim identities, exchange links, original payment rows, funding roots and descendants in stable ID order within each class. Protect absent rights by source and root keys. Include competing refund, cancellation and void writers. |
| 6a–9 | Waste sources and correction evidence, users, customers and other scoped parents in existing reference order, then gift cards. |
| 10 | Acquire complete sorted document counter union once, `INV` before `RTN` for the pair. Allocate numbers only under those keys. |
| 10a | Sorted inventory namespace keys including absent barcode, PLU, SKU, unit, item-match and serial identities, then family keys. |
| 11a–11b | All item anchors, then `units_of_measure`, then `item_units`. Include base mappings, affected vocabulary dependents and every item in a publication or edit. |
| After 11b, before 11c | Pricing advisory keys only. Lock tenant pricing context then sorted exact scope tuples including absent and wildcard candidates, shared for readers, exclusive for transitions and mapping edits. Protect scope generation and active revision under these keys. No late profile lock. |
| 11c | All stock advisory keys including absent, then existing `warehouse_stock` rows in (tenant, item, warehouse) order. Include sale, original, return, waste, deficit and every applicable publication-cost warehouse. |
| 11c.1 | Batch tracking, positions and evidence in 026 order, independent of FIFO. |
| 11c.2 | Under stock protection follow 028 §9.1 across the union. Read activation, supply, deficits, transfer ownership, issue shares and settlement links in order. No locking SELECT on immutable evidence. |
| 11d | Serials, serial movements, cost history. Recheck coverage, claim ownership, membership, mapping revision, authorized context, active generations and amounts after waits. |
| 12 | `tenant_usage` including implicit storage triggers. Delay tracked inserts and deletes until complete inventory protection. Defer account references. |
| 13 | Acquire the full accounting union once before GL writes. Tenant setup guard, scoped settings FOR SHARE (edits FOR UPDATE), fiscal years FOR KEY SHARE, sorted accounts and parents FOR NO KEY UPDATE. Include historical reversals, receivable, tenders, advances, revenue, tax, commission, Inventory, COGS, WIP, 5500, 5910 and monetary corrections as applicable. Recheck dates and mappings. |
| Commit | Commit both legs, commands and claims together. Publish notifications only after commit. |

Rediscover from the beginning on protected-set drift with inherited bounded retry and timeout rules. Never acquire an earlier lock late. Abort on missing required evidence or postings. No helper commits independently. Verify opposing exchanges across warehouses, publication versus add, mapping edit versus publish and checkout, profile rebind versus checkout and concurrent claims in both acquisition orders.

### Migration and validation

PM reserves `drizzle/NNNN_variants_price_lists.sql` in merge order after prerequisites. Include matching snapshot and strictly increasing journal timestamp. Use transaction-compatible DDL, tenant policies, grants, composite constraints, branch classification and storage accounting. Existing rows remain ungrouped with nullable new references. Preserve all historical terms. Declare data scope in the PR and label any actual data change. No manual migration or production cleanup. On rollback retain evidence and coordinate compatible readers with the PM.

Run the five independent story fixtures from [spec.md](spec.md), then the full [task suite](tasks.md). Compare opening and closing stock, allocations, cost, drawer, GL and event counts for both tenants. Test both publication race orders, last-unit contention and replay. Exercise all eight locale/viewport combinations. Run all four gates before review. The lead requests a money-station plan critique and heavy review with cross-family debate under the pipeline. PM controls merge after CI and bot review.

## Complexity Tracking

No exception requested. Constitution VII still requires final `/speckit-analyze` confirmation before implementation; Walid approved both options on 2026-12-26. Shared family metadata, named channels, immutable revisions, quantity-bound line evidence and an exchange link each have a direct caller. Existing unit, ledger, lot and cost structures remain authoritative.
