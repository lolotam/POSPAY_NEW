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
| Scope | Eight stories, 55 FRs, B01–B09, W01–W20, S01–S03, R01 and their callers. Repeat the inventory against integrated dependencies. |
| Performance | SC-013 under 60 seconds for a carton split, SC-014 zero extra automatic selections. Fetch candidate sets by affected keys and page scoped reads. No catalogue-wide scan per sale or per-lot GL writes. |

Use the [current 018 and 025 working contracts](spec.md#dependencies) directly. Integration is a prerequisite. Verify 018 conversion snapshots, `allocateReturnEntitlement`, `holds.ts`, `availability.ts` and `consumption.ts`, then 025 `prepareStockPosting`, `postStockMovement`, branch stamps, deletion evidence and Q7. Recheck any drift before implementation.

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
- Tenant screens under `src/app/c/[slug]/`, purchase, PO, sale and sales-order implementations under `src/app/(dashboard)/`, shared forms under `src/components/` and existing `messages/ar/` and `messages/en/` dictionaries. Test in `src/lib/inventory/__tests__/`, `src/app/api/__tests__/` and `e2e/tests/ui-workflows/`. Exact changes by phase are in tasks.

## Phase 0 — Research and integration checks

Use [research.md](research.md) for choices and rejected alternatives. At the integrated head confirm actual function names, every direct or aliased mutation, FK and trigger order, role resolution, translation loaders, original reversal provenance and the migration tail. Check B01–B09, W01–W20, S01–S03 and R01 against imports, raw SQL and shared entry points. Record newly discovered callers and tests before coding. Repeat analysis if the design changes. Read installed Next guides and the applicable ui-sdk and responsive-design guidance before frontend work.

## Phase 1 — Transaction design

### Preparation and lock order

1. Resolve session, operation and picker permission, branch selection and scoped references. Reject protected fields before schema stripping. Retain existing replay and device guards before shared locks. Re-authorise reads of recorded outcomes. A matching supported replay returns the stored result before recalculating FEFO. For a missing or malformed v1 PO invoice key or changed payload under that key, apply HTTP `400 UOM_SNAPSHOT_INVALID` before document status. An unused valid key is a new command. A changed generic 6.2 posting fingerprint yields `409 IDEMPOTENCY_CONFLICT`. Never add replay to a transition that lacks it.
2. Follow `docs/pospay/LOCK_ORDER.md` and the [refined order](spec.md#lock-order). Discover the full document, FK parent and stock set including recipes, transfer legs, reservations, returns and missing keys. Preserve 6.1 source locks at stages 4–8 and sorted counters at 10, including GRN before stock. Acquire all 10a namespaces, 11a items, 11b units/mappings, 11c stock-key advisory locks then sorted existing warehouse rows. Acquire strongest needed mode first.
3. Across all protected stock keys lock state, then all positions, then independent allocation and event evidence at 11c.1. Recheck shares on already locked source lines. At 11d lock existing serials, serial movements and cost history in ID order per table. Include both transfer locations and the 10a namespace for new serials. Metadata handlers and reservation writers use the same ordering. The parent advisory key serialises absent rows. Recheck discovery and versions. Restart the whole transaction under existing retry rules if the set changed. Never take a late earlier lock. No FEFO-order locks or skipping locked rows.
4. Recheck ledger position and balance before batch reconciliation. For active keys require signed position sum equal to physical stock exactly. Derive today after waiting, using tenant zone. Check serial ownership, quarantine, other reservations and source entitlement. For multiple lines protect explicit and owned quantities once before distributing automatic demand in stable source order. Return exact signed plans per line. Never subtract the fulfilling line's reservation twice.
5. Only now enter stage 12. Preallocate new item IDs and defer missing stock, lot, evidence, replay and document inserts or deletes that fire `track_storage`, including nested triggers. Post in document order. Update transaction-local balances on every line, verify child sums and final positions. Pass the union of ordinary postings, reversals and Q7 pairs to the existing GL plan at stage 13, scoped settings before fiscal years before accounts and their required parents. Abort the enclosing transaction on failure. Broadcast `item-batch` changes only after commit to authorised branches.
6. Preserve `55P03` as HTTP `503 STOCK_LOCK_TIMEOUT` and exhausted `40P01` or `40001` as `409 STOCK_CONCURRENCY_CONFLICT`. Exercise the actual order with two connections and barriers, including waits crossing midnight.

### Allocation, shortage and finance

Use the validated 6.1 base quantity once. Reject inexact converted amounts before posting. Keep direct stock precision errors distinct. Enforce positive magnitudes, exact divisibility, numeric bounds and immutable source snapshots. Keep the original entered unit and price. Sort eligible dated positions by expiry, first receipt and ID. Apply the [preview and result contract](contracts/batches.md) including permission rechecks and warning refresh. Only automatic residual demand can use unknown. Preserve system identity on a linked return. Never assign unknown to a new receipt.

If blocked stock explains any unmet demand, apply the specific expiry or quarantine refusal, or the mixed-class refusal. Otherwise apply the locked 6.2 available-stock policy. Only W06 POS has a potential baseline grant via an applicable server-resolved `pos_profiles.allowNegativeStock`. Verify actor, tenant, branch, active register and operation. No other path inherits it. Read automatic reservation shares as provisional and reallocate owned demand under lock. Keep manual and transfer shares bound to the source. Never consume another order's reservation, substitute a deficit for a named lot or manufacture a serial. A permitted genuine shortage posts the full decrement with a negative deficit share.

### Commitments

Use the same scoped 018 parser and availability resolver for lists, preview, save, conversion, checkout, adjustments and transfers. Follow `items/route.ts:149–235` for live holds (expiry strictly after the authoritative instant), draft parts and item lines of estimates with `holdStock` outside `cancelled` and `work_order_created`. Preserve 018 location and skip rules. Include materialised orders, approved transfers and split serial shares in `reservedStock` once. Deduplicate by tenant, key, source kind, document and line (stable payload identity for holds). Reconcile stored counters to their provenance. Stop on unexplained shares. No credit across locations.

1. Discover old and new keys and all contributing rows before locks. Every writer, including a first commitment, must serialize on the same item and stock keys. Lock sources at [4–6](spec.md#lock-order), refresh membership without new source locks after waiting, and restart on drift. Evaluate time-based expiry again. A logical release by expiry needs no stock write.
2. Bind competing explicit, shipment and serial shares to their positions first. Fit remaining competing automatic demand in stable source order (stage, document, line) into eligible FEFO then unknown. These are virtual shares, recomputed for each snapshot. Never persist them into competing documents. Keep an unplaceable claim against aggregate availability, never offer its blocked stock. Apply both aggregate and per-position bounds. Validate competing claims before new demand, even with negative authority.
3. Remove only the verified own share being replaced from this calculation. For a partial operation leave its residual protected. Fit own bound and new explicit shares before automatic lines. Validate a move or edit atomically across both keys. Refresh owned automatic picks on fulfilment. Roll back the source change with any refusal.
4. Transfer estimate ownership to work-order parts once on conversion. Preserve partial, skipped and service-only semantics. On release, cancellation, resume or invoice consume the source once under its version/status guard. A failed resume preserves its hold. Sales-order void restores only the appropriate outstanding line shares.

### Deficit settlement

Use immutable links in [replay order](data-model.md#replay-order), separately per key. This refines stable source order for quantity reconciliation only. It has no influence on FEFO or costing.

- Each deficit draw owns its original magnitude Q. An opening deficit uses the activation event as origin with no commercial return right. For each draw subtract effective customer compensations C and still-live settlement links S. Require `0 <= C + S <= Q`. The deficit balance is minus the sum of `Q − C − S`. Never infer which sale owns a deficit from the pooled balance.
- Apply incoming physical allocations in movement and ordinal order. After each parent, match each available incoming share against open draws in original posting order, oldest first, taking the lesser remaining amount each time. Append a zero-net event per match (incoming position −q, deficit +q). Store both origins. Never reuse a matched unit. Keep only the residual available. Apply this to eligible replenishments, including restored supply after satisfying its own source, once. Respect serial, reservation and named loss obligations.
- For customer compensation first cap by the original line and draw less C. Unwind its live links in settlement order, splitting the final link as needed. For each settled share post a direct positive child on the settling lot linked to the original draw plus a link-release event with zero position deltas. Only the unmatched part goes to deficit. Never credit a released share again to deficit. Increase C by the full compensated draw quantity and reduce S only by the released portion. Keep original expiry and quarantine. Replay the saved children and links without recalculation.
- A supplier return or receipt cancellation requires actual free units of that original receipt position. Cap by its unreversed quantity less live settlements and by locked free on-hand quantity. Reverse the free slice first. Settled units have already left physical supply. Refuse an attempt to remove them while linked, or units subsequently sold, transferred or reserved and unavailable, with `400 INSUFFICIENT_STOCK` after source entitlement checks. Never take from a different lot, silently reopen a deficit or move another sale's links. A customer compensation that releases the link restores eligibility for that quantity. Re-evaluate on a fresh request. A valid inverse of a compensation unwinds just its recorded shares and links, subject to the same physical checks. Preserve 025 ledger and financial compensation independently.

### Valuation and compensation

At baseline `default-coa.ts` has general 5900 only and `purchases/[id]/route.ts:344–368,783–803` uses floating-point cost loops. Require the integrated exact 018 grouped cost and 025 posting contracts first. Retain incoming value and base numerator/denominator, version and issue cursor, including the existing non-positive stock rule. Never update cost per batch or reconstruct from display price.

For Q7 use 025 FR-080–082 exclusively. With sign s compute `D = s × (V − A)` from authoritative and extended rounded magnitudes on one basis. Send A once to normal cost legs. For nonzero D, 025 alone resolves the mapped dedicated system 5910 under 5000 through `defaultStockRoundingDifferencesAccountId` and distinct mapped Inventory through `defaultStockAccountId`. Both must be active same-tenant postable leaves of the right type and currency. Never fall back to 5900, 5500, COGS or lookup by number. Fail required configuration before generic document checks with `409 STOCK_ROUNDING_ACCOUNT_UNAVAILABLE`. Zero bypasses only Q7. Preserve auto-post independence and same-transaction rollback.

For cumulative compensated base x of Q, allocate each of |D| and min(A,V) as half-up target at x/Q less the corresponding prior shares. Recover the larger side by adding the allocated difference. Reverse sign on the saved accounts after revalidating them, regardless of changed defaults. Exhaust the remainder exactly. Reverse a compensation by its saved share. After out-of-order release retain active shares and restart over only unallocated amounts and quantity. No historical pair means no invented Q7 entry. Do not round A and V independently as described in 018's handoff table. Keep 018 §3.8 commercial components separate.

Compute money once per commercial line in bigint minor units at the 6.1 currency scale (KWD, BHD, OMR three, SAR, AED, QAR two). Store at scale three. Preserve the scoped dealership exception. A 10.000 KWD carton of 24 split 10/14 retains one +0.008 KWD pair, even with document auto-post off. Reverse only cumulative outstanding difference on original accounts. Cash needs an open shift, counts once and posts once with auto-post on, otherwise no automatic sale voucher. Keep advances separate and refund within tender caps. Never add per-lot financial entries.

### Integration by story

| Story | Boundary and independent outcome |
|---|---|
| US1 | W01, W12, W13 and W15. Capture dated opening and accepted receipt quantities. W12 unposted lines retain explicit zero forever. W13 owns any eligible invoice-originated stock evidence. Respect PO eligibility and invoicing limits. |
| US2 | W06, W09–W11, W17. Share the planner across POS, holds, layaways, sales orders, work-order parts and offline reconciliation. W10 is reservation only. Revalidate saved picks at physical fulfilment. |
| US3 | B01–B07, dashboard and temperature zones. Use effective civil-date status for tracked items, legacy item expiry otherwise. Refresh on commit and local midnight. |
| US4 | W06–W07, W14–W16 and W18. Preserve original shares and source limits. Restore expired goods as unavailable. Cancel a proven zero receipt without stock. For eligible deletion protect immutable purchase ID and number, refuse ambiguous evidence and preserve the existing supplier reversal. |
| US5 | W02–W05. Respect per-line validation in bulk and whole-transaction rollback after persistence failures. Ship reserved shares, receive full then deduct named loss. Count against quantity, position and revision. Reclassify zero-net composition changes. |
| US6 | B06–B08 and item imports. Exercise repeatable cutover, conflict resolution, status and tracking transitions. Keep unknown sale available after any elapsed time. |
| US7 | W08 and both settlement callers. Reuse 6.1 yield, waste and grouping once per permitted posting. Evaluate effective order consumption across split, reopen and reversal. Waste logging remains non-physical. |
| US8 | B03–B05, B09, W19–W20 and history projections. Scope by posting branch, preserve deletion references and paginate distinct movement IDs. Audit against a consistent snapshot. |

### Recipe lifecycle

Replace the existence query at `split-issuance.ts:42–60`. At stage 4 lock the order, split ancestry and applicable lines before the invoice. Under the complete inventory locks fold only scoped order recipe issues and their effective linked compensations by original ingredient demand. Require complete, consistent evidence. A full outstanding set satisfies the once-only guard even after invoice reopen (`sales/[id]/route.ts:1431–1463`) or split replacement. Do not recalculate a live deduction from a changed recipe. Ambiguous or partially reversed sets fail closed with `409 STOCK_LEDGER_INCONSISTENT`. No prior issue or a fully compensated set allows exactly one fresh issue on a new eligible final settlement, with new movement keys bound to that settlement. A replay returns its original result first. Never infer a physical return from invoice status. Test full compensation through the existing linked posting helper only. Propagate ingredient failures through ordinary and split settlement before GL.

### Migration, audit and recovery

Reserve the next contiguous migration only through the PM. The sole symbolic path `drizzle/NNNN_batches_expiry.sql` becomes the exact assigned filename before any implementation edit. Never change applied SQL. Journal with increasing `when`, no private transaction, no loose SQL or concurrent indexes. Register tenant policies, grants, FK indexes and storage triggers in that migration. Coordinate the 6.2 cutover boundary first.

### Cutover and outstanding documents

Stop admission of incompatible web, job, import and offline-sync writers and drain or terminate their transactions and connection pools before startup migration. Require a single migrator and only compatible instances on reopening. Block rollout if this cannot be guaranteed. This is a release prerequisite, not deployment approval. Inside the single pending transaction take exclusive table protection in a fixed shared order before enumeration, covering item flags, affected source and reservation tables, warehouse stock, movements, batch and serial tables, including empty tables. Finish 025 openings first. Recheck committed rows after the barrier. Do not rely on the known key set. Prevent an obsolete process from reconnecting or resuming after commit.

Extend 025 deferred constraint checks to both sides of each affected transition. Check the active interval at the movement's posting position, never just the final item flag. Require contiguous parent effects and matching signed same-key children, position deltas explained by children and events, valid serial ownership and exact ending equality. For a tracked item an absent state is never an exemption. Create state at position zero before the first posting on a new key or reject the transaction. Check inserts including implicit-zero keys, deletes, flag/state transitions and direct updates even without a movement. Reject missing or duplicate evidence at commit (constraint violation `23514` for missing evidence, keep 025 uniqueness and permission errors). A legitimate reservation-only edit needs no movement. Deny application fabrication of activation exemptions, unrecorded disablement or historical rewrites. No session flag bypass. The baseline direct update or insert at `src/lib/sales/sale-finalisation.ts:224–243` must fail without 025 and 026 evidence even on a previously absent key. Failures roll back all pending DDL, journal entries, openings and data together. Never reopen an old writer on an upgraded schema.

Preflight 0079 references before activating or validating. Per tenant compare item, warehouse, receipt and supplier ownership plus receipt location, item lines and supplier consistency. Classify null locations, conflicting dates, invalid quantities and every member of a duplicate canonical group before unique indexes. Use [conditional references](data-model.md#legacy-constraints). Keep disputes visible only in authorised review. Never follow a foreign parent to display its data.

Use the same source inventory for migration and runtime, including all warehouses. Under the item lock rediscover and retry on drift. Runtime unresolved obligations refuse enablement atomically with `409 BATCH_TRACKING_IN_USE` while still untracked. At migration for already flagged items persist a conflict with source identity and reason, block ordinary posting with `409 BATCH_BACKFILL_CONFLICT` on affected keys (both legs for transit). Allow evidence-preserving nonphysical correction or release and locked reclassification with verified source proof. Recheck all dependencies before activation. Do not carry live transit, reservations or nonzero quantities across disablement. Retain inactive evidence and snapshot each subsequent interval separately. Never silently turn tracking off.

| Outstanding state | Required disposition |
|---|---|
| Approved transfer or binding serial/manual reservation | Retain verified same-key shares and exact counters. If missing or incompatible, defer or conflict. Allow cancellation before shipment to release exactly once. |
| In transit | Verify source deduction, shipment shares, serial IDs and both endpoints. Preserve a scoped immutable bridge to the original posting in activation evidence without retrofitting historical children. Serial rows already pointing to the destination at `stock-transfers/[id]/route.ts:686–701` are unavailable at both ends. Receipt adds the full shipment then named loss. Cancellation restores source only. Block both physical transitions until missing proof is resolved. |
| Dynamic commitments, orders, holds, layaways and pending sales | Retain source versions, commercial snapshots and explicit picks. Project verifiable automatic demand by FR-020. Keep unbound layaways unbound until normal location selection. Unresolvable live claims block activation. Pending drafts without a claim must revalidate before posting. |
| Draft purchases, unposted GRNs and pending invoices | Preserve zero evidence. Require verified dated intent before a new physical posting, including outstanding W13 shares. Accept correction through existing editable stages only. Defer activation if an immutable pending physical obligation cannot be resolved. Already posted shares never post again. Require proven origins for future reversals, preserving FR-025 historical customer returns. |
| Open counts or inconsistent serial ownership | Require a fresh count snapshot after activation. Verify each on-hand serial against a position (including proven legacy remainder) and exclude in-transit, sold and lost devices. A count mismatch or ambiguous device assignment blocks activation until verified. |

### Reconciliation

Use scoped warehouse quantity and 6.2 position as authority. Capture each key's activation boundary and composition atomically. Accept only verified matching location, identity, dates and quantities. Preserve unverified claims separately, never as operational supply. Put positive remainder into unknown, zero into no positive lot and negative into deficit. Do not duplicate the opening, alter stock or post money. Keep conflicting or excessive evidence visible with a durable conflict state, then refuse ordinary writes on that key until verified resolution. Never roll back the conflict record by throwing from its recording transaction. A migration error rolls back the whole pending transaction. Retry by key and boundary without regenerating events. Enablement at runtime uses the same locked classifier.

Audit starts at each activation snapshot, folds subsequent movements and events in order, compares position totals and ledger independently and excludes genuine pre-activation history from missing-allocation checks. Keep prior activation intervals after disablement. Distinguish ordinary unknown, deficit, conflict, missing children, duplicate links, orphans and exact discrepancies. No automatic repair. Correct a released migration only with a new PM-numbered migration. Disclose affected scopes and counts under **Data change**.

## Verification and handoff

Follow [quickstart](quickstart.md) and the [traceability table](tasks.md#ac-to-test-traceability). Use the pipeline's separate test writer and implementer, one heavy plan critique before implementation and all four gates before review. Run read-only independent review from a different model family and heavy debate, maximum three local rounds absent owner approval. Repeat gates after fixes. Lead owns commits, PM owns numbering, GitHub Codex review and merge. No production action authorised.

## Complexity Tracking

No constitutional deviation. Allocation children preserve one physical movement. Composition evidence and an activation boundary are needed for reclassification, deficit settlement and reliable auditing without inventing movements.
