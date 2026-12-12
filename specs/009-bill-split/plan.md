# Implementation Plan: Restaurant bill split (station 5.1)

**Branch**: `spec/5-1-bill-split`  
**Date**: 2026-12-12  
**Spec**: [Feature specification](spec.md)  
**Status**: Revised after analysis round 1.

## Summary

Divide a saved dine-in bill into independently payable item or equal parts.

Keep the original restaurant order, table, accepted components and kitchen history. Add two tenant-owned allocation tables. Extend the existing financial records.

Use the station 5.0 bill and kitchen services after their implementation merges. Both POS and Orders consume the same confirmed allocation.

Issue one original invoice per settled part. Preserve ordinary checkout. Allow authorized redistribution of unpaid allocations. Protect physical terminal collection before terminal use.

Use exact monetary and quantity calculations. Reserve indivisible inventory at first settlement of any share. Preserve financial and operational history independently.

Deliver one integrated heavy PR.

## Technical Context

| Area | Design |
|---|---|
| Language and platform | TypeScript 5, Next.js 16 App Router, React 19 and Node.js |
| Dependencies | Drizzle ORM, Zod, existing authentication, `@/lib/money`, financial helpers, station 1.10 idempotency, next-intl and ui-sdk |
| Storage | PostgreSQL 18. Two allocation tables and targeted existing-table extensions |
| Testing | Jest, migrated PGlite, React Testing Library, Playwright and K2 concurrency tests |
| Screens | POS, Orders, kitchen, running bills, shift detail and close, returns, sales history, reports and browser receipts |
| Precision | GCC currencies, integer minor units, scale 3 storage and reduced rational quantities |
| Scale | 50 current parts, 2,000 current allocation lines, 200 original sources, 200 invoice lines, 20 tenders and 128 digits per rational integer |
| Connectivity | Online split operations. Preserve eligible unsplit offline behaviour |
| Delivery | One integrated heavy PR with independent package evidence |

### Performance targets

These are proposed station acceptance limits. They are not measured results.

Use the fixture and measurement procedure in [quickstart §5](quickstart.md#5-item-split-and-confirmation).

| Operation | Maximum SQL statements per request | Maximum p95 | Maximum additional process RSS |
|---|---:|---:|---:|
| Preview | 32 | 750 ms | 128 MiB |
| Confirmation | 48 | 1,500 ms | 128 MiB |
| Oversized rejection | 16 | 250 ms | 32 MiB |

Count all application-issued statements through the request database connection, including authorization, transaction control and validation. Count batched statements individually. Exclude internal PostgreSQL trigger execution from statement counting.

Reject excessive dimensions before constructing an allocation matrix. Use batched reads and writes. Avoid per-part and per-line queries.

Preserve station 5.0's 2-second normal visibility, 20-second recovery and applicable 60-second late-commit limits.

## Constitution Check

Governing document: [constitution 1.1.1](../../.specify/memory/constitution.md).

The following results are design assessments. Runtime evidence remains required.

| Principle | Before research | After design |
|---|---|---|
| I. Tenant isolation | Require tenant transactions and explicit qualification | Composite ancestry, restrictive RLS, scoped reads and two-tenant tests |
| II. Money correctness | Apply K1 and conditional posting | Exact components, cumulative returns, actual money kept, Customer Advances and shared posting |
| III. Test-backed delivery | Require independent failing tests and passing parity baselines | Migrated PGlite by default. Disposable PostgreSQL only for genuine K2 races |
| IV. Migration discipline | One PM-numbered migration | Transaction-compatible migration, advancing journal timestamp and preserved history |
| V. Arabic-first UI | Apply the existing design system | Eight responsive combinations, ui-sdk and complete scrolling phone tables |
| VI. Production and secret safety | Isolated verification | No implementation-time production access, deployment or secret handling |
| VII. Spec-driven delivery | Resolve product decisions before implementation | One integrated PR, six packages, independent review and no unused structures |

Count cash once. Post at most once and exactly once when `autoPostSales` is on. Use the shared `postIfEnabled` operation.

### Final decisions

All product decisions below were recorded on 2026-12-12.

| Decision | Authority | Rule |
|---|---|---|
| Q1-A | Owner | Item and equal division. No seats |
| Q2-A | PM | Apply the recorded decision through FR-016. Preserve accepted line discounts and proportional original tips |
| Q3-A | PM | Award equal remainder units to the first numbered parts |
| Q4-A | Owner | Merge all unpaid parts and divide again. Permit direct division of a single unpaid part |
| Q5 | Owner | Preserve all existing eligible settlement tenders |
| D1-B | Owner | Preserve ordinary credit eligibility. No configured limit means unlimited |
| D2-A | PM | Preserve redemption minimum and pre-tip maximum. Reject excess. Use exact earning and cumulative reversal |
| Permissions | PM | `manageRestaurantOrders` and `createSales`. Add `manageSales` for Q4 |
| Connectivity | PM | Online split operations |
| Later collections | PM | Use collecting-opening attribution and preserve genuinely unassigned noncash evidence |
| C2 | Owner | Constitution 1.1.1 conditional posting |
| Delivery | Owner | One integrated feature PR |

Terminal protection, reservation mechanics and performance budgets are technical design decisions.

### Open questions

None.

## Project Structure

### Documentation

```text
specs/009-bill-split/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── bill-split.md
│   └── settlement-and-returns.md
└── tasks.md
```

### Source code

Paths for station 5.0 and the shared posting helper are dependencies. Confirm their actual merged locations before implementation. New 5.1 files are proposed.

| Area | Files and responsibilities |
|---|---|
| Schema | `src/lib/db/schema.ts`, `drizzle/NNNN_restaurant_bill_split.sql`, `drizzle/meta/_journal.json`. Allocation ownership, exact shares, financial ancestry and terminal evidence |
| Tenancy | `src/lib/db/{tenant-context,with-auth-tenant}.ts`, `src/lib/branches/{scope,operations,inserts,scope-coverage}.ts` |
| Validation | `src/lib/validation/helpers.ts`, `src/lib/validation/schemas/{restaurant,sales}.ts`. Strict split inputs before generic coercion |
| Accepted bill | Planned `src/lib/pos/restaurant-bill.ts`. Frozen evidence, versions, current allocation and completion |
| Allocation | New `src/lib/pos/restaurant-bill-split.ts`. Exact arithmetic, bounded expansion, digest, ticks, cost and residuals |
| Money | `src/lib/money/{money,index,currencies}.ts` and accepted station 5.0 tax outputs |
| Split commands | New `src/app/api/restaurant-orders/[id]/split/route.ts` |
| Order guards | Restaurant header, item, send, table, grouping, held-sale and offline intake handlers |
| Kitchen | Planned `src/lib/pos/restaurant-kitchen.ts`. Transactional submission and departure |
| Settlement | `src/app/api/sales/route.ts`, `src/app/api/restaurant-orders/[id]/route.ts` |
| Invoice operations | `src/app/api/sales/[id]/route.ts`, `src/app/api/sales/[id]/payments/route.ts`, `src/app/api/refunds/route.ts` |
| Tender and returns | `src/lib/sales/{tenders,return-amount,refund-consumption,payment-order,outstanding,return-replay}.ts` |
| Inventory | Financial stock writers and `src/lib/inventory/serial-numbers.ts`. Locked reservation, issuance and eligible restoration |
| Accounting | `src/lib/accounting/auto-post.ts` and prerequisite `src/lib/accounting/post-if-enabled.ts` |
| Shift | `src/lib/pos/{open-shift,shift-drawer-cash}.ts`, `src/lib/utils/pos-calculations.ts`, opening and summary routes |
| Recovery | `src/lib/idempotency/server.ts`, `src/lib/pos/checkout-intent.ts`, `src/lib/utils/activity-log.ts` |
| Realtime | `src/lib/effects/scope.ts`, `src/lib/websocket/{broadcast,events,server}.ts`, `src/hooks/useRealtimeData.ts` |
| POS | `src/app/c/[slug]/pos/page.tsx`, `src/components/pos/{CartPanel,POSPaymentModal,PendingAttemptDialog,TableSelector}.tsx`, planned `RunningBillsModal.tsx`, new `BillSplitPanel.tsx` |
| Orders | `src/components/restaurant/OrderDetailDrawer.tsx`, `src/app/c/[slug]/restaurant/orders/page.tsx` |
| Receipts | `printReceiptForSale`, sale detail and station 5.3 browser output |
| Reports | `src/lib/reports/{sales,business-specific}.ts` and affected reporting routes |
| Translations | Paired `messages/{ar,en}/{restaurant,pos,posCheckout,sales,print,reports,errors}.json` |
| Tests | Existing database, billing, sales, POS and route test directories. Browser workflows under `e2e/tests/ui-workflows/` |

Keep the existing application and financial writers. Reuse transactional activity history. Add no workflow engine or additional settings.

## Dependencies

Implementation remains on HOLD until the following required baseline checks pass.

| Dependency | Required evidence |
|---|---|
| Station 5.0 | Merged bill and kitchen services, accepted amounts, versions, running bills, table ownership, submission, invoice snapshots and recovery |
| 5.0 G1 | Merged B9 tender parity, fix (a) for tracked stock and GL with passing POS-versus-drawer comparison, and fix (b) for linked-tip recovery |
| Payments ticket for credit-limit concurrency | Merged ordinary credit admission and concurrency regression evidence. Preserve D1-B |
| Payments ticket for loyalty correctness | Merged minimum, pre-tip maximum, excessive redemption refusal, exact earning and cumulative reversal evidence |
| Payments ticket for later noncash attribution | Merged collecting-opening correction and passing ordinary later-collection regression evidence |
| Shared posting helper | `postIfEnabled` available on `main`. Verify enabled, disabled and missing-result behaviour |
| Financial locks | Confirm the merged opening, parent, customer, gift-card, counter, usage and inventory ordering |
| B8 | Preserve the existing open-bill shift-close policy |

Record actual ticket identifiers and merged revisions from the integration base. Do not infer them from feature documentation.

Additional integration contracts:

- [Station 5.3](../004-kitchen-ticket-printing/contracts/documents.md) governs browser printing.
- [Stations 5.6/5.7](../006-offline-pos/contracts/settlement-and-kitchen.md) govern unsplit offline intake and conflict preservation.
- Station 5.2 supplies any accepted service charge. This station introduces no charge configuration or calculation.

## Internal work packages

| Package | Scope | Independent evidence |
|---|---|---|
| A | Schema and isolation | Upgrade, RLS, financial ancestry and tenant deletion |
| B | Allocation | Six currencies, conservation, digest, bounds, editing and Q4 |
| C | Financial admission | Existing credit parity, loyalty, tenders, protection, compensation and replay |
| D | Settlement | Counter ordering, kitchen, stock reservation, issuance, GL and completion |
| E | Returns and reconciliation | Exact returns, collecting openings, F3, B8 and reporting |
| F | User workflow | POS, Orders, receipts, recovery, translations and responsive layout |

Each package is an internal checkpoint. Integrate all six before release. Introduce no temporary writer, intermediate release or feature flag.

## Financial design

Follow [data-model.md](data-model.md).

1. Freeze the accepted original allocation at confirmation.
2. Use assigned quantities and eligible weights for item division.
3. Use one continuous payable-component cursor for equal division.
4. Redistribute only saved unpaid components and physical obligations.
5. Bind every preview to the complete reviewed allocation.
6. Apply existing customer, credit and tender admission separately per invoice.
7. Preserve inherited payment corrections. Add failing tests for missing split integration.
8. Resolve authorized replay before mutable admission.
9. Reserve the document counter before usage-triggering kitchen inserts and inventory locks.
10. Reserve indivisible inventory at first settlement of any share.
11. Freeze source cost once and preserve it through redistribution and returns.
12. Use cumulative nonnegative return contributions and exact residuals.
13. Use `postIfEnabled` for each applicable posting.
14. Preserve original allocations separately from loyalty, tips, collections and returns.

A protected terminal attempt uses an independent evidence revision. Later collections derive the part from the issued invoice. Both exceptions have explicit validation in the settlement contract.

## Cashier workflow

1. Open an eligible saved dine-in order.
2. Select item or equal division.
3. Move quantities or choose a count.
4. Review the server preview and confirm its digest.
5. Select any unpaid part.
6. Apply eligible reductions and additional tip.
7. Prepare physical terminal collection before terminal use.
8. Recover an uncertain attempt before another collection.
9. Print the accepted invoice and retain outstanding parts.
10. Permit replacement or undo before settlement.
11. Permit authorized Q4 operations after settlement.
12. Complete once every current part has an invoice.

Orders requires operational closure before a new collection. Closing an open partly settled order preserves all existing allocations and kitchen history.

## Responsive UI

Follow `AGENTS.md`, the installed `ui-sdk` skill and [DESIGN_SYSTEM.md](../../docs/pospay/DESIGN_SYSTEM.md).

Read `node_modules/@ui-sdk/react/docs/llms.txt`. Inspect `core.md` and `rendering.md` before creating components.

Use ui-sdk where supported. Preserve existing props and exports.

| Width | Layout |
|---|---|
| 390 px | Full-width sheet and complete internally scrolling table |
| 820 px | Inline-end overlay with accessible source and destination controls |
| 1024 px | Tablet comparison and payment summary |
| 1440 px | Side-by-side allocation and summary |

Require keyboard access, focus restoration, translated states and adequate touch targets. Below 768 px use 12 px table cells and 11 px headers. Preserve every column.

## Test strategy

Use migrated PGlite through `createMigratedPglite` and `pgliteAsPool`. Test restricted roles with two tenants and four branches.

Use disposable local PostgreSQL only for genuine independent-connection races under K2. Follow `src/lib/pos/__tests__/shift-cash-concurrency.pg.test.ts`.

Test inherited fixes on the merged baseline. Preserve their original regression evidence. New split integration must fail before implementation.

| Coverage | Acceptance |
|---|---|
| Allocation | SC-001–003 and SC-015 |
| Editing and Q4 | SC-004 |
| Settlement and recovery | SC-005–006 |
| Kitchen and live visibility | SC-007 |
| Shift and accounting | SC-008 |
| Returns | SC-009 |
| Receipts | SC-010 |
| Reporting | SC-011 |
| Isolation | SC-012 |
| UI and connectivity | SC-013–014 |

## Functional traceability

| Requirements | Implementation |
|---|---|
| FR-001–010 | Eligibility, exact source allocation, preview, digest, limits and identity lifecycle |
| FR-011–024 | Accepted money, capacity-aware apportionment, equal cursor and inherited components |
| FR-025–032 | Editing, undo, Q4, locking and protected terminal recovery |
| FR-033–041 | Settlement writers, tender admission, receivables, replay and invoice uniqueness |
| FR-042–049 | Running state, reservation, stock, recipe completion and kitchen integrity |
| FR-050–053 | Shift attribution, F3, B8 and conditional posting |
| FR-054–059 | Exact returns, refund limits, reports and financial history |
| FR-060–063 | Saved invoice evidence and browser printing |
| FR-064–068 | Effective permissions, tenant scope, financial ancestry and transactional audit |
| FR-069–074 | Online recovery, translations and responsive presentation |

## Risks

| Risk | Control |
|---|---|
| Counter and usage deadlock | Shared lock hierarchy and independent-connection races |
| Changed components with unchanged totals | Canonical preview digest |
| Oversized allocation | Preflight dimensions, writer limits and measured budgets |
| Lost residual tax | Source-preserving exact quantity fallback |
| Negative return increment | Cumulative nonnegative contributions |
| Competing indivisible issuance | First-share reservation and locked availability |
| Duplicate physical charge | Immutable preparation and revisioned evidence |
| Stranded partial approval | Verified complete compensation and audited release |
| Incorrect later collection | Invoice-derived admission and locked outstanding evidence |
| Missing cost on free invoice | Saved cost and applicable cost-only voucher |
| Changed historical closing | Separate reviewed late activity |
| Unrelated financial links | Composite ancestry and deferred checks |

## Delivery gates

1. Rerun `/speckit-analyze` against all revised artifacts.
2. Verify all implementation prerequisites.
3. Preserve independent test authorship across packages.
4. Run [quickstart.md](quickstart.md), workflow discovery, applicable browser tests and the K2 suite.
5. Run `npx tsc --noEmit --incremental false -p .`.
6. Run `npx eslint .` with zero errors.
7. Run `npm run validate:migrations`.
8. Run `npx jest --ci`.
9. Rerun load-sensitive failures independently. Disclose both results.
10. Apply the four guard lenses and [PIPELINE.md](../../docs/pospay/PIPELINE.md).
11. Apply K3. MiniMax implementation receives independent Codex sol read-only review and a non-MiniMax debate. Codex implementation receives M4 review.
12. Limit local review to three rounds without further owner authorization.
13. The lead commits and opens one integrated PR through `pospay`. Implementers never commit or push.
14. The PM assigns the migration number, requests GitHub Codex review and merges after CI and review disposition.
15. Ops performs the required read-only post-merge checks.

## Complexity Tracking

No constitutional deviations.

Two allocation tables support current financial callers. Inventory reservations, terminal evidence and receipt snapshots serve existing workflows. No speculative settings or separate release mechanism are required.
