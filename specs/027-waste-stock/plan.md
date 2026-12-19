# Implementation Plan — Station 6.4, Waste Reduces Stock

**Branch** `inv/6.4-waste-spec` · **Date** 2026-12-19 · [Specification](spec.md) · **Tier** Heavy

Working plan under the three PM choices in [Clarifications](spec.md#clarifications). Await owner confirmation before implementation. This document does not authorise migration, deployment or changes to production.

## Summary

Extend the existing waste log into immutable, costed events. A new standalone loss reduces the selected warehouse. A waste return restores the original shares and immediately consumes them in the same sale transaction. A sent kitchen withdrawal records a decision against each affected share. All physical effects use 025 with 018 conversions and 026 allocation evidence. Each ordinary expense and each movement rounding voucher has one owner.

## Technical context

| Area | Decision |
|---|---|
| Runtime | Existing TypeScript, Next.js 16 App Router, React 19, PostgreSQL 18, Drizzle, Zod, Jest, PGlite and Playwright. No new service or dependency. |
| Scope | Six business types, six stories, FR-001–060, SC-001–020. Online writes only. Preserve historical reads, offline restrictions and existing payment boundaries. |
| Performance and usability | Page history by tenant, scope, timestamp and ID. Aggregate before joining child sets. Fetch affected keys in ordered passes. Verify SC-019 and SC-020 with timed user trials. |
| Safety | Exact integer minor units and rational quantities. No floating point, speculative refund, background stock update or independent GL commit. |
| Binding inputs | 018 and 025 spec, plan and tasks at `pospay/main` `d9d59a3b`. 026 spec, plan, contracts and tasks at `pospay/inv/6.3-batches-spec` `76a80b4d` because 026 is absent from that main snapshot. Recheck the merged implementations before coding. |

## Constitution Check

| Principle | Before research | After design |
|---|---|---|
| I | Require scoped transactions and tenant references | Forced RLS, composite keys, explicit predicates, two-company route and persistence tests including replay. |
| II | Inherit exact GCC calculation and shift rules | 018 components, 025 cumulative allocation and sole ownership of 5910. No new cash path. |
| III | Test first | Red route and persistence tests before each implementation. Separate real races, browser evidence and four gates. |
| IV | PM allocates migration in merge order | Single journalled transaction-compatible addition, idempotent data movement, protected history and Data change disclosure. |
| V | Arabic-first | Preserve public interfaces on ui-sdk migration. Both directions at four widths, Latin digits, Gregorian local dates and keyboard operation. |
| VI | Local design only | No secrets, production mutations or remote operations. Preserve independent owner and operations gates. |
| VII | Three temporary PM answers supplied for planning | Draft only until owner confirms. Lead coordinates one heavy plan critique, independent test author and cross-family review. No implementer commits. |

## Project structure and handoff

Phase 0 findings are in [research.md](research.md). Phase 1 defines [persistence](data-model.md), [HTTP contracts](contracts/waste.md) and [validation](quickstart.md). [Tasks](tasks.md) assign exact paths and test IDs. [Analysis](analysis.md) records the final consistency pass.

- `src/lib/inventory/` owns waste orchestration, availability, locks, batch and movement integration. `src/lib/uom/` retains conversion and historical allocation. `src/lib/accounting/` owns vouchers and settings validation.
- `src/app/api/` handles tenant context, schemas, permission and parent transactions. `src/lib/sales/` and `src/lib/pos/` extend existing return and kitchen operations.
- `src/lib/reports/` and `src/lib/audit/` share scoped evidence. `src/app/c/[slug]/`, `src/app/(dashboard)/`, `src/components/` and `messages/` host the affected interfaces.
- Keep tests in the repository's existing Jest and `e2e/tests/ui-workflows/` trees. Before code, read the installed Next guides for routes and pages. For UI use the project ui-sdk and responsive-design instructions and installed component documentation.

## Implementation sequence

### 1. Verify handoffs and migrate once

Inventory every path in the spec's current-state tables against the integrated tree. Trace actual callers, shared writers, aliases, raw SQL, scopes and export consumers. Confirm 018 T104, 025 W06/W07/W08 and FR-077–082, 026 T018/T019/T031/T045 and consumption ownership exist. Do not duplicate missing dependencies. Only post-cutover waste supersedes the earlier log-only assumption.

After failing fixtures, extend `src/lib/db/schema.ts` and add one PM-numbered `drizzle/NNNN_waste_stock.sql` with `drizzle/meta/_journal.json`. NNNN is the next contiguous PM assignment, never a guessed slot. Use a newer journal timestamp, no transaction wrappers, no edits to applied SQL. Preserve all old quantities, units, nullable estimates and IDs. Mark only existing unclassified rows legacy before enforcing new-row constraints. No replay, opening, expense or inferred location. Extend indexes, forced RLS, grants, deferred consistency checks and storage tracking in that migration. Test cumulative migrations, rerun and failure rollback. Remove scoped dependent rows before movements and parents in both privileged erasure paths. Preserve other tenants and ordinary mutation guards.

Reuse the 025 setup lock and additive backfill. Validate one eligible 5200 group and company currency. On fresh charts seed restaurant 5280 or supermarket 5240 through their existing templates, and proposed 5295 Waste & Spoilage for the other four types. On populated charts only map a unique exact existing restaurant or supermarket template match. For the new leaf create at zero only if its slot is free, or reuse one exact match. Leave missing required existing leaves, collisions, wrong groups, custom or ambiguous charts and missing settings untouched and report them. Fill only null mappings during initial migration, guarded by the introduction of the setting. Never repopulate a later explicit null. Validate effective mapping changes, including changing Stock or rounding alone. Preserve other settings. No runtime lookup by number.

### 2. One preparation per command

1. Enter the existing `withAuthTenantTransaction` or parent transaction. Resolve authenticated actor, effective permissions, module, company, origin and destination scope. Parse strict inputs, canonicalise ordered intent and use the parent request guard. Recheck actor and access before replay, including after HTTP cache expiry. Store accepted IDs and warnings atomically. Never commit a reservation on failure.
2. Discover the complete row set and follow [the extended order](spec.md#lock-order) and `docs/pospay/LOCK_ORDER.md`. Include source reservations, FK parents, recipe versions, split claims and prior compensation. Lock shifts and sorted branch bills first where relevant, source documents at 4, work orders before sales, then waste originals at 6a, users, customers, gift cards, counters and namespaces. Use strongest locks first. Recheck identity and membership. Never take a late earlier lock.
3. Pass all ordered intents to `prepareStockPosting(tx, context, intents)`. Lock sorted items, units, mappings, missing-key advisory locks and warehouse rows. Across all keys lock batch states, positions then independent evidence at 11c.1, then serials, movements and cost history at 11d. Recompute local expiry, commitments, availability and allocation after waits. Rediscover in a fresh whole transaction on lock-set drift. No tracked inserts before the full stock pass.
4. Simulate each movement in stable source and line order. Protect other owners' commitments and actual lot shares on each decrement. No waste-specific negative grant. Use `postStockMovement(prepared, intent)` once per physical effect. Persist ordered balances, serial transitions, 026 children, cost evidence and waste/source rows. Defer tracked writes until stage 12 and protect `tenant_usage` before any GL lock, including when only a reclassification posts.
5. At 13 lock effective settings, fiscal years then the union of accounts and parents for all ordinary, reversal and rounding instructions. Revalidate before any GL write. Commit only after source, commercial, stock, audit and voucher checks. Broadcast scoped invalidations after commit only. Map exhausted `55P03` to `503 STOCK_LOCK_TIMEOUT` and exhausted `40P01` or `40001` to `409 STOCK_CONCURRENCY_CONFLICT`. Never retry an isolated leg.

### 3. Standalone loss, batch selection and correction

Preserve exact 018 structured consumption input and factor, step and divisibility. Require each manual line separately representable at physical scale three. Allocate current weighted cost by 025 cumulative differences under the item lock. Missing evidence fails closed. A proven zero generates no unnecessary ordinary GL. Positive manual or newly consumed kitchen loss posts Dr mapped waste / Cr Inventory independently of sales and purchase auto-posting.

Automatic selection uses locked eligible FEFO, then unknown with the 026 warning. Explicit known consumption requires `selectSaleBatch`. An identified expired or quarantined lot can be selected for authorised physical disposal only. Keep eligibility restrictions on remaining and restored quantities. Never pick a system ID or substitute another lot. Verify serial count, ownership, status, location and batch and append the transition to `scrapped`.

A full manual reversal locks its original and unique reversal link, restores actual allocations and original serial status only when still eligible, and compensates the original expense in an open correction period. Revalidate historical accounts. Refuse conflicting ownership or missing evidence. Keep original dates and source rows. A replacement is a separate current-cost command with a fresh key, scoped reversal reference and independent retry. Refuse a second replacement for the same reversal.

### 4. Customer return and money

Extend W06 and the existing read-only preview together. Validate repeated original-line claims across dispositions and prior returns, then cap selected allocations, serials and tender shares. Use the original factor for the original unit and an eligible current mapping for another unit. Allocate original commercial and cost components cumulatively, consuming the final residual once. Preserve shift, taxes, tips, credits, commissions, loyalty, invoice eligibility and split ownership. No disposal through supplier returns, payment callbacks or invoice voids.

For each waste share post the original linked receipt followed immediately by its exact inverse quantity as a waste adjustment. Use the same restored lot, expiry, quarantine, serial and historical cost interval. Preserve pre-activation unknown treatment. Unwind settled draws in 026 order. A released share already absorbed by another obligation cannot be substituted. Refuse an unmatched deficit or unavailable decrement with `400 INSUFFICIENT_STOCK` and undo the entire request. Never reset a cost cursor or charge another current issue. Restock-only lines retain normal behaviour.

With ordinary auto-posting on, the return restores Inventory against COGS and the disposal debits waste against Inventory at the same original amount. With it off, suppress both ordinary cost legs and retain measured loss. Keep commercial refund policy. For every movement independently let 025 compute `D = s × (V − A)`. Positive D debits Inventory and credits dedicated 5910, negative D reverses those sides, zero produces no pair. Require the mapped distinct Stock and system 5910 under 5000, with original identities on compensation. Missing required configuration gives `409 STOCK_ROUNDING_ACCOUNT_UNAVAILABLE` before ordinary mapping errors, even with auto-posting off. Never net pairs or fall back. Use scale-three storage, bigint minor units, half-up per line and company currency precision.

### 5. Kitchen and reconciliation

Compute the submitted sent portion set on the server for every withdrawal path. Validate exact coverage and permission before mutation. Unsent and “not made” add zero waste. For made shares subtract already accounted consumption per order line, ingredient, split and allocation. Resolve unconsumed demand through 018 recipe yield and waste exactly once. Group eligible exact contributions by tenant, operation, warehouse, item and direction, then check final physical precision. Preserve source shares. Reclassify previously expensed consumption by debiting waste and crediting the original consumption account without stock or rounding. Preserve suppression when proven unposted. Fail on ambiguous provenance. Reopen, void, reissue and acknowledgement must preserve discarded shares and still consume remaining demand once.

Aggregate signed events by scoped identity before joining lots, serials, GL, withdrawals and refunds. Use half-open tenant-local reporting periods and the existing tenant week convention. Separate legacy estimates, gross measured loss, reversals, net measured loss and recognised GL. In profit and loss split linked waste from the residual account amount exactly once, including shared 5240. Never sum unlike quantities. Audit missing, duplicate, orphan and mismatched links and any minor-unit discrepancy without repair. Keep the existing restaurant URLs and expose authorised waste navigation across types. Apply company-only waste tool restrictions and parent-specific branch filtering.

## Verification and complexity tracking

Follow [quickstart](quickstart.md) and the task checkpoints. Preserve all four gates and heavy review, debate, bot and migration disclosure. No implementation exception requested. PM answers permit provisional planning only. The additional contribution relation preserves many-to-many ingredient ownership without duplicating the stock ledger.
