# Implementation Plan: Production orders and service materials

**Branch**: `inv/6.6-production-spec` | **Date**: 2026-12-19 | **Spec**: [029](spec.md)

**Input**: Station 6.6, [owner decisions](spec.md#clarifications) and baseline `781dd629f77562bde791fde38ce20ae0b02c9ac0`. This plan describes future implementation. The current delivery contains documentation only.

## Summary

Route each fulfilment to its saved source. Production exchanges raw inventory for finished inventory in one warehouse. Confirmed appointments compete for supplies through the existing availability calculation. Service completion issues actuals independently of price. Disposition after use partitions the original issue between physical recovery and waste. Preserve the original cost ownership even when several parent documents refer to one job.

## Technical Context

| Topic | Decision |
|---|---|
| Language and dependencies | Repository TypeScript, Next.js 16 App Router, React 19, ui-sdk, existing validation and Drizzle ORM |
| Storage and target | PostgreSQL 18, existing multi-tenant POS web application, GCC company currencies |
| Testing | Jest, two-tenant PGlite, isolated local Postgres only for actual races, existing browser checks |
| Performance and scope | One transaction per accepted command. Fetch keys and claims in sets, no query per gram or output unit. Traverse only affected source shares and indexed stock keys. Test 100 lines with repeated items for one aggregate availability decision per key. |
| Constraints | Six stories. No new valuation engine, parallel stock ledger, asynchronous accounting, new background process or booking state. Preserve parent lifecycle and response envelopes. |

## Constitution Check

[Constitution v1.1.1](../../.specify/memory/constitution.md). Pre-design check and post-design recheck below concern the design. Execution evidence belongs to implementation.

| Principle | Before research | After design |
|---|---|---|
| I. Tenant isolation | Require scoped sessions and references | Pass by design. Authenticated tenant transaction, explicit tenant predicates, forced RLS, scope rechecks and two-tenant tests for every touched path |
| II. Money | Exact values and server calculations | Pass by design. Scale 3, bigint minor units, half-up per line, GCC precision, saved compensations, parent shift and refund caps preserved |
| III. Tests | Require failing tests first | Pass by design. AC mapping, no mocked persistence, race exception only, four gates before review |
| IV. Migrations | PM assigns NNNN | Pass by design. Additive schema, monotonic journal, automatic transaction, no manual data work |
| V. UI | Arabic RTL and English LTR | Pass by design. Both languages, four widths, translation catalogues, ui-sdk and independent field grants |
| VI. Safety | No production access needed | Pass by design. No secrets, production operations or live database tests |
| VII. Delivery | Eight original owner answers preserved; Walid approved Q7 Shortage Option 2 (NON-DEFAULT), Q8 Partial Refund Option 1, and Salon Interruption Option 3 (NON-DEFAULT) on 2026-12-26 | Refresh `/speckit-plan`, `/speckit-tasks`, and `/speckit-analyze` for Q7 Shortage Option 2 and Salon Interruption Option 3 before implementation. Keep independent heavy review. |

## Project Structure

### Documentation (this feature)

[Specification](spec.md) · [Data model](data-model.md) · [Production contract](contracts/production.md) · [Service contract](contracts/services.md) · [Test and implementation tasks](tasks.md) · [Analysis](analysis.md). Phase 0 research and the verification walk-through live here.

### Source Code (repository root)

| Boundary | Target paths and ownership |
|---|---|
| Persistence | `src/lib/db/schema.ts`, `drizzle/NNNN_production_service_materials.sql`, `drizzle/meta/_journal.json`. Coordinate schema and journal with PM after upstream integration. |
| Stock | `src/lib/inventory/{material-commands,production,production-mode,production-reversal,service-materials,service-reservations,service-disposition}.ts` proposed beside the 025 helper. Reuse `src/lib/uom/{holds,availability}.ts`. |
| Routes | `src/app/api/production-orders/`, `items/[id]/production-mode/`, `service-materials/` under the same API root. Extend existing parent commands in the contracts. |
| Booking and workshop | `src/lib/appointments/booking/{read,transaction,change}.ts`, `src/lib/validation/schemas/service-appointments.ts`, `src/app/api/appointments/[id]/route.ts`, `work-orders/[id]/route.ts`, workshop creation and its services, parts and invoice routes. Coordinate booking/deposit receipt and status changes with the salon lead. |
| Sales | **Restaurant lead owns `src/app/api/sales/route.ts`**. Supply the typed input, handler seam and fixtures to that lead. Coordinate `src/lib/sales/sale-finalisation.ts`, `src/lib/pos/split-issuance.ts`, `split-terminal.ts`, kitchen withdrawal and restaurant completion in one integration order. No parallel route patch. |
| Finance | `src/lib/accounting/auto-post.ts`, `src/lib/accounting/reports.ts`, `src/lib/reports/inventory.ts`, `src/app/api/reports/{waste-analysis,job-card-profitability,parts-usage}/route.ts` and existing export paths |
| UI | `src/app/c/[slug]/` under stock, restaurant recipes, service appointments, work orders, selling and reporting. Follow existing screens for service defaults, sales and returns. |
| Tests | Route integration under `src/app/api/__tests__/`, domain tests under `src/lib/inventory/__tests__/`, UI checks under `src/components/__tests__/` |

**Structure Decision**: Keep domain rules inside the same transaction as existing parent writers. Share only the consumption decision, stock primitives and historical allocation evidence. Leave payment, commission, kitchen and workshop workflow ownership with their parents.

## Phase 0 — research and integration order

These are binding design contracts. Their presence on this branch does not prove their helpers are live. Before implementation compare the merged symbols, permissions, statuses, schemas, tests and migration journal against this table. Resolve drift with each owner before binding callers.

| Source | Required reuse and consequence |
|---|---|
| [018 units](../018-units-of-measure/spec.md) | Structured entered quantity, unit, exact factor, base identity and recipe yield snapshot. Convert once. Group compatible contributions before final 0.001 representability. Historical inverses use saved intervals. |
| [025 ledger](../025-stock-ledger/plan.md) | `prepareStockPosting(tx, context, intents)` and `postStockMovement(prepared, intent)` in `src/lib/inventory/stock-posting.ts` own signed movements, positions, balance_after, absent keys, compensation, replay and physical rounding. Holds never advance posting position. |
| [026 batches](../026-batches-expiry/plan.md#commitments) | Fit competing claims first. Eligible FEFO by expiry, first receipt and ID, residual legacy unknown last with warning. Block expiry and quarantine. Use serial ownership and original positions on returns. No new unknown receipt. |
| [027 waste](../027-waste-stock/contracts/waste.md) | Use linked waste reasons, scoped evidence, measured vs posted reporting and kitchen withdrawal ownership. Keep physical disposal separate from reclassification. |
| [028 FIFO](../028-fifo-cogs/spec.md) | Supersedes weighted issue costing. Use `fifo-allocation.ts` and `fifo-posting.ts` for independent warehouse layers, exact A/V intervals, deficits, original compensation and cost ownership. Retain separate monetary settlements. |
| [019 restaurant](../019-service-charge/spec.md) | Restaurant 019 introduces sale and GL `lineKind` in migration `0184`. **Reuse it.** No column, enum recreation or duplicate migration. Preserve `goods`, exclude `service_charge`, leave `cogs_rounding_settlement` to 028. Service supplies have no bill line. |
| [015 bookings](../015-salon-appointments-booking/contracts/bookings.md) and [016 deposits](../016-salon-waitlist-deposit-noshow/spec.md) | Appointment status POST already calls changeBooking. Preserve version, receipt replay, branch, deposit and performer checks. POS may start before completion. Link by occurrence ID, never by customer and time. |

Salon reads must project position from `service_appointment_lines`. Workshop conversion binds the booked service type to a specific `work_order_services` row. Carry occurrence IDs through POS, null-item labour, sale and return, independent of deposits. Use [the invoice matrix](contracts/services.md#completion-and-billing) for direct and POS invoices in draft, confirmed, in_progress and completed. Both paths converge on one locked completion. Include job creation, services and parts mutations, deletion, recurring children and restoration in the same reservation boundary.

Select the oldest active warehouse in the booking branch (ID breaks ties) without changing tenant-wide default uniqueness. Validate representability per occurrence before combining demand. Freeze each endpoint's historical site and branch. Extend forced RLS, tenant-qualified references and the privileged erasure path to all evidence. Preserve retired sources through ordinary deletion.

Guard recipe and item writes as well as method changes, pin demand revisions and support draft cancellation. Extend 027 with [typed parent-owned losses](data-model.md#waste-ownership). Post output deficit matches under [the production contract](contracts/production.md#output-settlement) and apply [original movement compensation](data-model.md#linked-compensation) on recovery. Keep settlement on 5100 separate from physical 5910.

## Phase 1 — transaction design

1. Authenticate and recheck scoped references and saved replay authority. Use `withAuthTenantTransaction` or the existing equivalent tenant transaction. Pass one handle through parent mutation, stock, command receipt and GL. No global tenant reads. Discover both old and new demand, related documents, competing claims and historical entitlements before writing.
2. Set the booking lock timeout before locking. Serialize the constant tenant/operationScope/key by transaction advisory lock (including absent outcomes), perform durable replay checks and use this single extension of [LOCK_ORDER](../../docs/pospay/LOCK_ORDER.md) and [028 §9](../028-fifo-cogs/spec.md#9-lock-order). Acquire only applicable stages in sequence, strongest mode first, sorting each class by tenant and ID. Discover all resources before locking, including old/new staff, all series members and linked appointments. Never acquire a second command lock in nested helpers.
   - 1 shift, 2 branch-bills keys by branch, 3 booking staff advisory keys by staff ID, tenant waitlist queue, then deposit advisory keys by appointment even for absent deposits.
   - 4 existing 018/028 source documents in their defined order (including estimates and recipes), then production orders. 5 work orders, services, parts. 6 sales, lines, returns and allocations. 6a waste sources. 7 users including actor, staff and performers.
   - 7a salon then automotive appointment rows by ID, then deposit rows immediately after appointments, then occurrences and hold generations. 8 customers and remaining scoped parents including old/new site references, 9 gift cards, 10 counters. Preallocate new IDs and prelock existing references, including implicit FK targets, before inserts. Keep 11a item locks out of early reference validation.
   - Update booking, waitlist promotion, deposit payout and funded returns, conversion, both invoices, completion, job edits, cancellation and deletion together. Separate deposit key acquisition from deposit row locking. Replace appointment-first conversion and late appointment lookup after GL with pre-discovery, ordered locks and revalidation. Move linked appointment updates before GL. No early deposit row on POS return. Reuse held rows throughout. On changed discovery roll back before retrying from stage one, with bounded 025 retries.
3. Lock sorted namespaces 10a, items 11a, units 11b, all stock keys including missing keys then warehouse rows at 11c by tenant/item/warehouse. Batch positions at 11c.1, FIFO boundary and immutable evidence reads at 11c.2, serials at 11d. Re-read after waits. Restart full discovery on membership drift. Never acquire a skipped parent late. Recheck status, eligibility, time, own-share exclusion, authority and allocations before mutation.
4. Build one evolving plan under those locks. Defer tracked inserts to tenant usage at 12. At 13 lock settings, fiscal years and the complete sorted account union including original accounts, waste, FIFO settlement and rounding. Use existing GL planning and reversal helpers. Defer account FKs as upstream. Commit receipt and evidence together. Roll back on any required failure. Publish scoped invalidations only after commit.
5. Respect [028 §3](../028-fifo-cogs/spec.md) throughout. Store scale-three money. Use bigint currency minor units per `src/lib/money/currencies.ts` (KWD/BHD/OMR three, SAR/AED/QAR two). Use exact ratios and cumulative half-up differences, no floating arithmetic. Check every supplied commercial total server-side. Keep mandatory physical rounding independent of ordinary auto-post flags. Keep money-only settlements on 028's own COGS classification.
6. Validate mapped accounts by scoped ID and purpose. Never infer identity from account number. Keep stock 1140, COGS 5100 and stock adjustment 5500 on their existing mappings and use 025's dedicated 5910. Prove saved suppression before omitting an ordinary inverse. Preserve active fiscal-period, open shift, cash once, Advances, deposit and per-tender refund rules.

### Cutover and verification walk-through

- After 0184 and inventory dependencies, PM assigns contiguous `NNNN` with a newer journal `when`. Use the existing automatic pending transaction and coordinated writer barrier. No internal transaction delimiters or edits to applied migrations. Test empty and populated upgrades, idempotent data steps, rollback and compatible restart. Record **Data change** for any existing-row changes. Preflight open sale demand for provable revisions, backfill only verified identities and block unresolved active ownership. Preserve explicit legacy booking exemptions. No historic stock, GL, inferred recipes or synthetic holds.
- In PGlite seed two tenants. Run AC-016, AC-002 on separate fixtures, then AC-024 against the AC-022 receipt. Inspect movement links, cost and net rounding. Confirm AC-030, cancel AC-035, then run AC-038 followed by AC-050. Reconcile physical 40 g, restored KWD 0.600 and waste KWD 1.800. Repeat failures with no partial writes. Verify both race orders on disposable local Postgres only where needed.
- Read applicable local Next.js guides before implementation and ui-sdk skill and installed docs before UI work. Keep translations, Latin digits, Gregorian dates, tenant clock/time zone, no page overflow, scrollable full-column phone tables and 44 px targets below 1024 px.
- Run [tasks](tasks.md) and the four constitution gates before heavy review. Follow [PIPELINE](../../docs/pospay/PIPELINE.md) for plan critique, separate code and test authors, independent reviewer, debate and bot review. Implementers never commit. Lead commits only to the pospay workflow. PM coordinates migration number and merge. No production writes or deployment authority. Ops owns the read-only post-merge check.

## Complexity Tracking

Walid’s [2026-12-26 decisions](spec.md#decision-boundary) approve partial reservation with shortage alerts (Q7 Shortage Option 2), one disposition at the first linked quantity refund (Q8 Partial Refund Option 1), and direct salon cancellation after arrival with full hold release and later manual waste logging (Salon Interruption Option 3). Refresh `/speckit-plan`, `/speckit-tasks`, and `/speckit-analyze` for Q7 Shortage Option 2 and Salon Interruption Option 3 before implementation.

No exception requested. The design remains a draft while Constitution VII is open.
