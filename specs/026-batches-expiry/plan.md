# Implementation Plan: Station 6.3 — Batches and expiry tracking

**Branch** `inv/6.3-batches-spec` · **Date** 2026-12-19 · **Tier** Heavy · [Specification](spec.md) · [Tasks](tasks.md)

## Summary

Attach exact, signed lot allocations to the physical movement already prepared by 6.2. Receive into dated warehouse positions. Allocate known eligible stock by FEFO, honour permitted manual choices, then use legacy unknown for residual automatic demand with a cashier warning. Preserve the actual shares through fulfilment, compensation, audit and export. No FIFO costing, new waste workflow, automatic write-off or parallel ledger.

## Technical Context

| Area | Decision |
|---|---|
| Platform | Existing TypeScript 5 web application, Next.js 16 App Router, React 19, Zod 4, Drizzle ORM 0.45, PostgreSQL 18. No new runtime service. |
| Storage | Tenant RLS, exact base thousandths, numeric scale-three money, bigint arithmetic, Gregorian civil dates and tenant formatting clock. |
| Tests | Jest 30, PGlite in Node, real local PostgreSQL only for races, Playwright for bilingual workflows. |
| Scope | Eight stories, 55 FRs, B01–B09, W01–W20 and their callers. Repeat the inventory against integrated dependencies. |
| Performance | SC-013 under 60 seconds for a carton split, SC-014 zero extra automatic selections. Fetch candidate sets by affected keys and page scoped reads. No catalogue-wide scan per sale or per-lot GL writes. |

Read the paired `spec.md` and `plan.md` at these exact refs with `git show`. Integration is a prerequisite for implementation, not a claim about merge status.

| Contract | Reference | Responsibility |
|---|---|---|
| 6.1 | `pospay/inv/6.1-uom-spec:specs/018-units-of-measure/` at `51fc437c3078e8750fc9409739e5cecf36cfe59b` | Preserve original mapping, price, accepted quantities, serial counts and return caps. Reuse `src/lib/uom/consumption.ts` for ingredient demand. |
| 6.2 | `pospay/inv/6.2-ledger-spec:specs/025-stock-ledger/` at `f4b5cf0560640849ce71cccf063b2d61bc187d65` | Extend `prepareStockPosting` and `postStockMovement`. Retain immutable postings, stored balances, branch stamps, purchase deletion evidence and Q7. |

## Constitution Check

Design checks against v1.1.1 before Phase 0 and after Phase 1. Implementation evidence remains required.

| Principle | Before research | After design |
|---|---|---|
| I | Pass, reuse tenant context | Pass, `withAuthTenantTransaction` for route writes, scoped reads, explicit tenant joins, RLS, branch checks and two-tenant PGlite per persistence group. No privileged ID-only reads. |
| II | Pass, inherit both money contracts | Pass, server totals and tender caps, exact per-line half-up, unchanged shift and drawer semantics, one Q7 instruction per movement. |
| III | Pass, test first | Pass, failing tests per story, isolated races, UI checks and four gates before independent review. |
| IV | Pass, additive migration | Pass, PM number, later journal timestamp, transaction-safe restart, data-change disclosure. |
| V | Pass, existing translation and formatting infrastructure | Pass, ui-sdk migration for touched components preserving exports and props, Arabic RTL and English LTR across all four widths. |
| VI | Pass, local only | Pass, no credentials, production access, deploy, cleanup or remote changes required. |
| VII | Pass, dated Q1–Q3 settled | Pass, scoped design and traceability, analysis before implementation, separate heavy critique and review. |

## Project Structure

- `specs/026-batches-expiry/` contains [research](research.md), [data model](data-model.md), [API contracts](contracts/batches.md), [validation](quickstart.md), [analysis](analysis.md) and the core spec, plan and tasks.
- `src/lib/db/schema.ts`, `drizzle/meta/_journal.json` and one new numbered SQL file implement the model. `src/lib/storage/table-modules.ts` and `src/lib/billing/delete-tenant.ts` cover storage and teardown.
- `src/lib/inventory/` contains 6.2 posting, locks and history plus scoped batch policy, persistence, activation, source entitlement and inventory reads. `src/lib/auth/` and `src/lib/validation/schemas/` own authorisation and input contracts.
- Keep existing handlers under `src/app/api/` and shared logic under `src/lib/sales/` and `src/lib/pos/`. Add only the preview and reclassification endpoints documented in the contract. Extend existing report, import, export and audit paths.
- Tenant screens under `src/app/c/[slug]/`, shared forms under `src/components/` and existing `messages/ar/` and `messages/en/` dictionaries. Test in `src/lib/inventory/__tests__/`, `src/app/api/__tests__/` and `e2e/tests/ui-workflows/`. Exact changes by phase are in tasks.

## Phase 0 — Research and integration checks

Use [research.md](research.md) for choices and rejected alternatives. At the integrated head confirm actual function names, every direct or aliased mutation, FK and trigger order, role resolution, translation loaders, original reversal provenance and the migration tail. Check B01–B09 and W01–W20 against imports, raw SQL and shared entry points. Record newly discovered callers and tests before coding. Repeat analysis if the design changes. Read installed Next guides and the applicable ui-sdk and responsive-design guidance before frontend work.

## Phase 1 — Transaction design

### Preparation and lock order

1. Resolve session, operation and picker permission, branch selection and scoped references. Reject protected fields before schema stripping. Retain existing replay and device guards before shared locks. Re-authorise reads of recorded outcomes. A matching supported replay returns the stored result before recalculating FEFO. For a missing or malformed v1 PO invoice key or changed payload under that key, apply HTTP `400 UOM_SNAPSHOT_INVALID` before document status. An unused valid key is a new command. A changed generic 6.2 posting fingerprint yields `409 IDEMPOTENCY_CONFLICT`. Never add replay to a transition that lacks it.
2. Follow `docs/pospay/LOCK_ORDER.md` and the [refined order](spec.md#lock-order). Discover the full document, FK parent and stock set including recipes, transfer legs, reservations, returns and missing keys. Preserve 6.1 source locks at stages 4–8 and sorted counters at 10, including GRN before stock. Acquire all 10a namespaces, 11a items, 11b units/mappings, 11c stock-key advisory locks then sorted existing warehouse rows. Acquire strongest needed mode first.
3. Under each protected stock key lock all operational candidates, state, batch reservations and links in the same canonical order across handlers, then 11d serials. The parent advisory key serialises absent rows. Recheck discovery and versions. Restart the whole transaction under existing retry rules if the set changed. Never take a late earlier lock. No FEFO-order locks or skipping locked rows.
4. Recheck ledger position and balance before batch reconciliation. For active keys require signed position sum equal to physical stock exactly. Derive today after waiting, using tenant zone. Check serial ownership, quarantine, other reservations and source entitlement. For multiple lines protect explicit and owned quantities once before distributing automatic demand in stable source order. Return exact signed plans per line. Never subtract the fulfilling line's reservation twice.
5. Only now enter stage 12. Preallocate new item IDs and defer missing stock, lot, evidence, replay and document inserts or deletes that fire `track_storage`, including nested triggers. Post in document order. Update transaction-local balances on every line, verify child sums and final positions. Pass the union of ordinary postings, reversals and Q7 pairs to the existing GL plan at stage 13, fiscal years before accounts. Abort the enclosing transaction on failure. Broadcast `item-batch` changes only after commit to authorised branches.
6. Preserve `55P03` as HTTP `503 STOCK_LOCK_TIMEOUT` and exhausted `40P01` or `40001` as `409 STOCK_CONCURRENCY_CONFLICT`. Exercise the actual order with two connections and barriers, including waits crossing midnight.

### Allocation, shortage and finance

Use the validated 6.1 base quantity once. Reject inexact converted amounts before posting. Keep direct stock precision errors distinct. Enforce positive magnitudes, exact divisibility, numeric bounds and immutable source snapshots. Keep the original entered unit and price. Sort eligible dated positions by expiry, first receipt and ID. Apply the [preview and result contract](contracts/batches.md) including permission rechecks and warning refresh. Only automatic residual demand can use unknown. Preserve system identity on a linked return. Never assign unknown to a new receipt.

If blocked stock explains any unmet demand, apply the specific expiry or quarantine refusal, or the mixed-class refusal. Otherwise apply the locked 6.2 available-stock policy. Only W06 POS has a potential baseline grant via an applicable server-resolved `pos_profiles.allowNegativeStock`. Verify actor, tenant, branch, active register and operation. No other path inherits it. Read automatic reservation shares as provisional and reallocate owned demand under lock. Keep manual and transfer shares bound to the source. Never consume another order's reservation, substitute a deficit for a named lot or manufacture a serial. A permitted genuine shortage posts the full decrement with a negative deficit share.

For a receipt of five against a deficit of three, allocate +5 to the dated lot, then record a linked zero-net event moving three from that lot to deficit. The lot and warehouse end at two. On reversal unwind the outstanding settlement first in stable link order, restoring the dated shares used to settle it. A void credits only the remaining unsettled deficit directly. Never make deficit positive or double-credit a receipt. Check each result against the immutable source and prior compensations.

Compute money once per commercial line in bigint minor units at the 6.1 currency scale (KWD, BHD, OMR three, SAR, AED, QAR two). Store at scale three. Preserve the scoped dealership exception. Use the existing weighted-average cost and 6.2 `stock-rounding.ts` basis. A 10.000 KWD carton of 24 split 10/14 retains one +0.008 KWD pair, even with document auto-post off. Reverse only cumulative outstanding difference on original accounts. Cash needs an open shift, counts once and posts once with auto-post on, otherwise no automatic sale voucher. Keep advances separate and refund within tender caps. Never add per-lot financial entries.

### Integration by story

| Story | Boundary and independent outcome |
|---|---|
| US1 | W01, W12, W13 and W15. Capture dated opening and accepted receipt quantities. W12 unposted lines retain explicit zero forever. W13 owns any eligible invoice-originated stock evidence. Respect PO eligibility and invoicing limits. |
| US2 | W06, W09–W11, W17. Share the planner across POS, holds, layaways, sales orders, work-order parts and offline reconciliation. W10 is reservation only. Revalidate saved picks at physical fulfilment. |
| US3 | B01–B07, dashboard and temperature zones. Use effective civil-date status for tracked items, legacy item expiry otherwise. Refresh on commit and local midnight. |
| US4 | W06–W07, W14–W16 and W18. Preserve original shares and source limits. Restore expired goods as unavailable. Cancel a proven zero receipt without stock. For eligible deletion protect immutable purchase ID and number, refuse ambiguous evidence and preserve the existing supplier reversal. |
| US5 | W02–W05. Respect per-line validation in bulk and whole-transaction rollback after persistence failures. Ship reserved shares, receive full then deduct named loss. Count against quantity, position and revision. Reclassify zero-net composition changes. |
| US6 | B06–B08 and item imports. Exercise repeatable cutover, conflict resolution, status and tracking transitions. Keep unknown sale available after any elapsed time. |
| US7 | W08 and both settlement callers. Reuse 6.1 yield, waste and grouping once per permitted posting. Honour the existing order-level guard including split, reopen and reversal. Waste logging remains non-physical. |
| US8 | B03–B05, B09, W19–W20 and history projections. Scope by posting branch, preserve deletion references and paginate distinct movement IDs. Audit against a consistent snapshot. |

### Migration, audit and recovery

Reserve the next contiguous migration only through the PM. The sole symbolic path `drizzle/NNNN_batches_expiry.sql` becomes the exact assigned filename before any implementation edit. Never change applied SQL. Journal with increasing `when`, no private transaction, no loose SQL or concurrent indexes. Register tenant policies, grants, FK indexes and storage triggers in that migration. Lock and classify existing keys in global order before tracked inserts. Coordinate the 6.2 cutover boundary first.

Use scoped warehouse quantity and 6.2 position as authority. Capture each key's activation boundary and composition atomically. Accept only verified matching location, identity, dates and quantities. Preserve unverified claims separately, never as operational supply. Put positive remainder into unknown, zero into no positive lot and negative into deficit. Do not duplicate the opening, alter stock or post money. Keep conflicting or excessive evidence visible with a durable conflict state, then refuse ordinary writes on that key until verified resolution. Never roll back the conflict record by throwing from its recording transaction. A migration error rolls back the whole pending transaction. Retry by key and boundary without regenerating events. Enablement at runtime uses the same locked classifier.

Audit starts at each activation snapshot, folds subsequent movements and events in order, compares position totals and ledger independently and excludes genuine pre-activation history from missing-allocation checks. Keep prior activation intervals after disablement. Distinguish ordinary unknown, deficit, conflict, missing children, duplicate links, orphans and exact discrepancies. No automatic repair. Correct a released migration only with a new PM-numbered migration. Disclose affected scopes and counts under **Data change**.

## Verification and handoff

Follow [quickstart](quickstart.md) and the [traceability table](tasks.md#ac-to-test-traceability). Use the pipeline's separate test writer and implementer, one heavy plan critique before implementation and all four gates before review. Run read-only independent review from a different model family and heavy debate, maximum three local rounds absent owner approval. Repeat gates after fixes. Lead owns commits, PM owns numbering, GitHub Codex review and merge. No production action authorised.

## Complexity Tracking

No constitutional deviation. Allocation children preserve one physical movement. Composition evidence and an activation boundary are needed for reclassification, deficit settlement and reliable auditing without inventing movements.
