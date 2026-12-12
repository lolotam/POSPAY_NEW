# Implementation Plan: Restaurant bill split (station 5.1)

**Branch**: `spec/5-1-bill-split` | **Date**: 2026-12-12 | **Spec**: [Feature specification](spec.md)

**Input**: Feature specification from `/specs/009-bill-split/spec.md`

**Status**: Revised after independent critique and final owner decisions.

## Summary

Divide a saved dine-in restaurant bill into independently payable parts. Preserve one restaurant order, one table assignment and one kitchen history.

Store confirmed allocations in two tenant-owned tables. Create one normal sale and invoice for each settled part. Reuse existing payment, customer credit, inventory, return and accounting responsibilities.

Extend station 5.0's planned restaurant bill and kitchen services. POS and Orders use the same allocation and settlement rules.

Calculate allocations in integer minor units. Preserve exact rational quantities and allocate finite inventory quantities separately.

Support item and equal division. Permit authorized redistribution of the unpaid balance after settlement starts, including direct redistribution of a single remaining part. Issued invoices remain immutable.

Apply every existing eligible tender under today's financial rules. An eligible customer with no configured credit limit is unlimited.

Protect standalone terminal collection before terminal use. Recover uncertain outcomes without another charge.

Submit outstanding kitchen work at the first successful settlement. Apply dine-in departure at final settlement. Complete the original order once.

Keep split operations online-only. Print browser receipts from saved invoice evidence.

**Delivery.** One integrated heavy PR, as decided by the owner on 2026-12-12.

**Implementation dependencies.** Start after station 5.0 merges and the shared `postIfEnabled` helper lands on `main`. Neither dependency is present in the inspected checkout.

## Technical Context

| Area | Design |
|---|---|
| Language/Version | TypeScript 5, Next.js 16 App Router, React 19, Node.js |
| Primary Dependencies | Drizzle ORM, Zod, NextAuth, `@/lib/money`, existing financial helpers, station 1.10 idempotency, next-intl, ui-sdk and existing realtime infrastructure |
| Storage | PostgreSQL 18. Two allocation tables and targeted extensions to restaurant orders, sales, sale items and payments. |
| Testing | Jest, migrated PGlite, React Testing Library, Playwright and dedicated K2 concurrency tests |
| Target Platform | Connected restaurant POS, Orders, kitchen display, shift detail and close, sales history, returns, reports and browser receipts |
| Project Type | Existing Next.js application and custom `server.ts` |
| Performance Goals | Preserve station 5.0's connected reconciliation targets. Load each accepted bill in bounded queries. Reject oversized expansions before allocation. |
| Constraints | Six GCC currencies, scale 3 storage, bigint minor-unit calculations, exact rational shares, one original invoice per settled part, online only |
| Scale/Scope | SC-001–014. Initial technical limits of 50 active parts and 2,000 expanded allocation lines per order, subject to measurement. One integrated heavy PR. |

## Constitution Check

Checked before research and after design against [constitution 1.1.0](../../.specify/memory/constitution.md) and the approved C2 clarification for 1.1.1.

The amendment PR is pending merge. The owner approved the clarification on 2026-12-12.

These are design assessments. Implementation and runtime verification remain outstanding.

| Principle | Before research | After design |
|---|---|---|
| I. Tenant isolation | PASS. Require tenant transactions, explicit qualification and two-tenant tests. | PASS by design. Composite financial ancestry, restrictive RLS, qualified statements, scoped recovery and concealed foreign references. |
| II. Money correctness | PASS. Apply K1 and approved C2. | PASS by design. Exact component conservation, cumulative refunds, existing balance protections, F3, Customer Advances and shared posting. |
| III. Test-backed delivery | PASS. PGlite by default. K2 only for genuine races. | PASS by design. Independent tests cover counter ordering, shared inventory, payment protection, concurrent settlement, refunds and opening closure. |
| IV. Migration discipline | PASS. One PM-numbered migration. | PASS by design. Transaction-compatible migration, advancing journal timestamp, no historical allocation backfill and unchanged tenant deletion service. |
| V. Arabic-first, responsive UI | PASS. Existing design system and ui-sdk. | PASS by design. Eight language and viewport combinations, complete scrolling phone tables and accessible controls. |
| VI. Production and secret safety | PASS. Local disposable verification only. | PASS. No production operation, deployment or secret handling. |
| VII. Spec-driven delivery | PASS. Product decisions are recorded. | PASS by design. One owner-approved integrated PR, independently tested internal packages, heavy review and no unused extension framework. |

K1, K2 and K3 are approved constitutional rules.

C2 clarifies principle II as **posted at most once, exactly once when auto-post is on**. Use the shared `postIfEnabled` operation once available.

### Final decisions

| Decision | Authority | Rule |
|---|---|---|
| Q1 — A | Owner (card), 2026-12-12, relayed by PM | Item allocation, including shared items, and equal division. No seat splitting. |
| Q2 — A | PM, 2026-12-12 | Preserve accepted eligible discounts. Apportion the original tip proportionally. Additional tips belong only to the selected invoice. |
| Q3 — A | PM, 2026-12-12 | Assign equal-split remainder units to the first parts in ascending order. |
| Q4 — A | Owner (card), 2026-12-12, relayed by PM | `manageSales` may merge all unpaid parts and redistribute them. One remaining unpaid part may be redistributed directly. |
| Q5 | Owner (card), 2026-12-12, relayed by PM | Every existing eligible tender applies separately to each part under its existing rules. |
| D1 — B | Owner (card), 2026-12-12, relayed by PM | Reuse today's credit check unchanged. A customer with no configured limit is unlimited. |
| D2 — A | PM, 2026-12-12 | Preserve redemption minimum and pre-tip ceiling. Reject excess. Earn using exact scaled integers and reverse cumulatively. |
| Permissions and connectivity | PM, 2026-12-12 | Existing restaurant authority plus `createSales` for unpaid split operations. Require `manageSales` for Q4. Online only. |
| Standalone terminal protection | Technical design, 2026-12-12 | Protect the complete financial intent before terminal use. Require verified reconciliation after uncertainty. |
| Later noncash attribution | PM, 2026-12-12 | Stamp the applicable collecting opening. Explicitly identify genuinely unassigned collections. Limit the correction to split invoices. |
| C2 | Owner-approved, 2026-12-12 | Shared conditional posting rule. Constitution 1.1.1 amendment PR pending merge. |
| Delivery | Owner, 2026-12-12 | One integrated feature PR. |

Concurrency locking of the existing credit-limit check belongs to the general payments ticket.

The general correction for later noncash attribution outside split invoices also belongs to payments.

### Open questions

None.

## Project Structure

### Documentation (this feature)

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

### Source Code (repository root)

Planned paths belong to station 5.0. New paths are proposed for 5.1. Verify the actual merged dependency paths before implementation.

| Area | Files and responsibilities |
|---|---|
| Schema and migration | `src/lib/db/schema.ts`, `drizzle/NNNN_restaurant_bill_split.sql`, `drizzle/meta/_journal.json`. Allocation ownership, financial ancestry, terminal evidence, rational returns and collection attribution. |
| Tenancy | `src/lib/db/{tenant-context,with-auth-tenant}.ts`, `src/lib/branches/{scope,operations,inserts,scope-coverage}.ts`. Register scoped operations and relationships. |
| Validation | `src/lib/validation/helpers.ts`, `src/lib/validation/schemas/{restaurant,sales}.ts`. Strict split variants before generic monetary coercion. |
| Accepted bill | Planned `src/lib/pos/restaurant-bill.ts`. Frozen accepted projection, current allocation, version, operational close, invoice links and remaining obligations. |
| Allocation | New `src/lib/pos/restaurant-bill-split.ts`. Pure allocation, exact fractions, preview digest input, component conservation, redistribution and posting quantities. |
| Money and tax | `src/lib/money/{money,index,currencies}.ts`, `src/lib/utils/{tax-template,tax-recalculate}.ts`. Reuse station 5.0's accepted exact result. |
| Split commands | New `src/app/api/restaurant-orders/[id]/split/route.ts`. Preview, confirmation, changes, undo, redistribution and terminal protection. |
| Order protection | `src/app/api/restaurant-orders/route.ts`, `[id]/route.ts`, `[id]/items/route.ts`, `[id]/items/[itemId]/route.ts` and planned `[id]/send/route.ts`. |
| Table protection | `src/app/api/restaurant-tables/[id]/route.ts`, `merge/route.ts`, `merge/[id]/route.ts`. Prevent conflicting ownership and grouping changes. |
| Kitchen | Planned `src/lib/pos/restaurant-kitchen.ts`. Transaction-bound first submission and final departure. |
| Financial integration | `src/app/api/sales/route.ts`, `src/app/api/restaurant-orders/[id]/route.ts`, `src/app/api/sales/[id]/route.ts`, `src/app/api/sales/[id]/payments/route.ts`. Existing settlement, credit checks and replay. |
| Tender and return calculations | `src/lib/sales/{tenders,return-amount,refund-consumption,payment-order,outstanding}.ts`. Eligibility, existing invoice obligations, exact returns and refund limits. |
| Refund visibility | `src/app/api/refunds/route.ts`. Explicit tenant and branch predicates on rows, counts and original invoice lookups. |
| Accounting | `src/lib/accounting/auto-post.ts` and pending shared `src/lib/accounting/post-if-enabled.ts`. Existing posting functions and exact financial inputs. |
| Shift | `src/lib/pos/{open-shift,shift-drawer-cash}.ts`, `src/lib/utils/pos-calculations.ts`, opening detail and close routes, `src/components/pos/ShiftCloseModal.tsx`. |
| Recovery | `src/lib/idempotency/server.ts`, `src/lib/pos/checkout-intent.ts`, `src/lib/utils/activity-log.ts`, `src/lib/effects/scope.ts`, `src/lib/websocket/broadcast.ts`, `src/hooks/useRealtimeData.ts`. |
| POS | `src/app/c/[slug]/pos/page.tsx`, `src/components/pos/{CartPanel,POSPaymentModal,PendingAttemptDialog,TableSelector}.tsx`, planned `RunningBillsModal.tsx`, new `src/components/pos/BillSplitPanel.tsx`. |
| Orders | `src/components/restaurant/OrderDetailDrawer.tsx`, `src/app/c/[slug]/restaurant/orders/page.tsx`. Shared allocation and financial controls. |
| Receipts | `printReceiptForSale`, authorized sale detail and station 5.3's saved-sale browser receipt implementation. |
| Reports | `src/lib/reports/{sales,business-specific}.ts`, `src/app/api/reports/table-turnover/route.ts` and applicable sales and payment report routes. |
| Translations | Paired `messages/{ar,en}/{restaurant,pos,posCheckout,sales,print,reports,errors}.json`. |
| Tests | Existing POS, sales, migration, billing and route test directories. Browser workflows under `e2e/tests/ui-workflows/`. |

**Structure Decision**: Keep the existing application, restaurant parent and financial writers. Add two allocation tables. Extend existing payment evidence and transactional activity records. Preserve the existing credit policy.

### Dependencies

| Dependency | Required result |
|---|---|
| [Station 5.0](../002-order-to-kitchen-integrity/plan.md) | Merged accepted bill calculation, versioned commands, running bills, table ownership, submission and financial recovery. |
| Payments B9 and fixes (a) and (b) | Merged POS and Orders tender parity, tracked-product and GL comparison, linked-tip recovery. Repeat the comparison with split invoices. |
| Financial lock hierarchy | Payments and restaurant leads confirm consistent ordering for ordinary sales, returns, both settlement writers and triggered kitchen writes. |
| Shared posting helper | Whichever of layaway, 3.5 or 4.6 lands first supplies `postIfEnabled`. Verify its merged contract and reuse it. |
| C2 amendment | Approved 1.1.1 clarification. Amendment PR pending merge. |
| B8 | Preserve the existing open-bill shift-close policy. Supply one outstanding balance per original bill. |
| [Station 5.3](../004-kitchen-ticket-printing/contracts/documents.md) | Browser printing from authorized saved sale values and translated COPY behaviour. |
| [Stations 5.6/5.7](../006-offline-pos/contracts/settlement-and-kitchen.md) | Preserve unsplit offline intake, payment protection and conflicting action review. |
| Station 5.2 | Preserve accepted charge components when supplied. No new service-charge calculation or setting. |

### Internal work packages and delivery

Deliver **one integrated heavy PR**.

Each package has independent tests and review evidence. Package completion is an internal checkpoint.

| Package | Scope | Required evidence |
|---|---|---|
| A. Schema and isolation | Migration, relationships, RLS, lifecycle and projections. | Two tenants, four branches, invalid ancestry, populated upgrade and deletion isolation. |
| B. Exact allocation | Item and equal allocation, limits, digest, rational quantities, cost and Q4. | Six currencies, conservation, residual tax fallback and repeated redistribution. |
| C. Financial admission | Existing tender and credit eligibility, D2, terminal protection and recovery. | Ordinary checkout parity, unlimited unconfigured customer, exact loyalty and uncertain mixed terminal payments. |
| D. Settlement | Counter ordering, submission, financial writer integration, inventory, GL and completion. | POS and Orders parity, rollback, competing checkout, shared-stock returns and completion recovery. |
| E. Returns and reconciliation | Exact return shares, tender caps, drawer checks, later collections and reports. | Monotone refunds, zero-tick shares, collecting openings, closing snapshots and linked invoice totals. |
| F. User workflow | POS, Orders, manager actions, recovery, receipts, translations and responsive behaviour. | Eight responsive combinations, receipt comparisons, reconnect and manager review. |

Write failing financial regression tests before correcting production behaviour.

Integrate all six packages before release. Do not introduce an intermediate release, temporary writer or feature flag.

### Financial design

Use the [data model](data-model.md) as the authority for component allocation, quantity conservation and settlement equations.

Both settlement paths consume the same accepted allocation. Both preserve existing profile, customer, credit and tender admission.

An authorized receivable settles its restaurant part. Its remaining debt belongs to the invoice.

Reuse today's on-account eligibility. Preserve ordinary configured-limit behaviour and unlimited treatment when no limit is configured.

Preserve existing locks for actual balance changes, gift-card redemption, loyalty operations, stock and payment serialization.

Reserve the transactional invoice counter before storage-triggering kitchen inserts and inventory locks.

Persist exact financial quantities, finite stock quantities and allocated costs separately.

Use cumulative nonnegative component calculations for returns. Preserve the final eligible residual.

Use `postIfEnabled` for every applicable financial posting. The underlying posting functions remain in `auto-post.ts`.

### Cashier workflow

1. Open an eligible saved dine-in order.
2. Choose Split bill and select item or equal mode.
3. Move available quantities or enter the equal part count.
4. Review the server preview, table, order, numbered parts, quantities, adjustments and combined total.
5. Confirm the preview digest. Re-preview after any change.
6. Select any unpaid part. Show its permitted reductions, additional tip and payment controls.
7. Prepare standalone terminal collection before terminal use.
8. After settlement, offer the invoice receipt and retain the outstanding parts.
9. Before settlement, permit editing and undo.
10. After settlement, permit authorized merge and redistribution, including direct redistribution of a single remaining unpaid part.
11. Show uncertain, protected, stale and paid-awaiting-completion states separately.

Orders uses the same panel. New Orders collections require a closed order. Permit operational close of an open partially settled bill without changing its allocation or kitchen history.

An unresolved terminal outcome must expose recovery and manager review. Never offer a replacement charge.

### Responsive UI

Follow `AGENTS.md`, `CLAUDE.md` and [DESIGN_SYSTEM.md](../../docs/pospay/DESIGN_SYSTEM.md#responsive).

Before implementing UI, read the installed `ui-sdk` skill and `node_modules/@ui-sdk/react/docs/llms.txt`. Inspect the applicable headings in `core.md` and read `rendering.md` for new components.

Use ui-sdk where supported. Convert touched handwritten controls while preserving their props and exports. Leave unrelated screens unchanged.

| Width | Layout |
|---|---|
| 390 px | Full-width sheet, one-column controls and complete internally scrolling allocation table. |
| 820 px | Inline-end overlay with accessible source and destination areas. |
| 1024 px | Tablet comparison and payment summary. |
| 1440 px | Side-by-side allocation and part summary with complete tables. |

Require at least 44 × 44 px targets below 1024 px. Preserve the larger tablet hit areas.

Below 768 px, use 12 px table cells and 11 px headers. Keep every column, prevent wrapping and contain horizontal scrolling inside the table. Never replace tables with cards.

Provide keyboard-accessible movement and quantity controls.

Check Arabic RTL and English LTR. Translate every new state, error, receipt and report label. Use Latin digits, Gregorian dates and tenant display preferences.

### Test strategy

| Coverage | Required verification |
|---|---|
| Allocation | SC-001–003. Sixty bills across six currencies. Exact component, quantity and payable conservation. |
| Editing | SC-004. Twenty edits and undo operations. Single remaining-part redistribution and immutable paid invoices. |
| Settlement | SC-005. Thirty tables. Both entry points in both orders, zero invoices, existing on-account rules and interrupted completion. |
| Recovery and concurrency | SC-006. Twenty interruptions or conflicts. Counter order, shared stock, competing settlement, terminal protection and replay after shift closure. |
| Kitchen | SC-007. Twenty submitted, unsent and partly submitted configurations. Ten automatic submission failures. |
| Shift and GL | SC-008. Twenty shifts. Later cash, card, KNET, unassigned collections, change, advances, refunds and posting dispositions. |
| Returns | SC-009. Twenty returns. One-third increments, zero posting ticks, automatic cash shares, loyalty reversal and final residuals. |
| Receipts | SC-010. Thirty originals and thirty reprints from saved evidence. |
| Reporting | SC-011. Twenty orders and sixty original invoices with exact quantities and linked returns. |
| Isolation | SC-012. Two tenants and two branches each. Include unrelated invoices in the same branch. |
| UI and connectivity | SC-013–014. Eight responsive combinations and ten interruptions. |

Use `createMigratedPglite` and `pgliteAsPool` from `src/lib/db/test-support/replay-migrations.ts`.

Exercise real SQL under restricted roles. Use K2 `*.pg.test.ts` only for genuine independent-connection races.

Follow `src/lib/pos/__tests__/shift-cash-concurrency.pg.test.ts`. Verify blocking and actual committed outcomes.

### Functional traceability

| Requirement | Component |
|---|---|
| FR-001–003 | Restaurant eligibility, original order ownership and item/equal mode selection. |
| FR-004–007 | `restaurant-bill-split.ts`, source validation and exact rational shares. |
| FR-008–010 | `BillSplitPanel.tsx`, bounded preview, digest and atomic allocation persistence. |
| FR-011–013 | Planned `restaurant-bill.ts`, accepted prices, exact money and station 5.0 tax projection. |
| FR-014–018 | Capacity-aware item allocation and accepted discount and tax evidence. |
| FR-019–020 | Original tip fallback and applicable accepted charge preservation. |
| FR-021–024 | Continuous equal remainder cursor, zero-value settlement and reproducible allocations. |
| FR-025–029 | Versioned editing, undo, Q4 operations and issued-part freeze. |
| FR-030–032 | Parent locking, station 1.10 replay, terminal protection and running-bill recovery. |
| FR-033–035 | Both settlement writers, original-sale uniqueness, normal invoice counter and existing tender eligibility. |
| FR-036–039 | Existing on-account check under D1-B, D2 loyalty, `planTenders`, store credit, gift cards and Customer Advances. |
| FR-040–041 | Authorized replay before mutable checks, operational close and settlement parity. |
| FR-042–044 | Running state, `runPostSaleSteps`, completion, allocated cost, stock and recipes. |
| FR-045–049 | Planned `restaurant-kitchen.ts`, automatic batch identity and final departure. |
| FR-050–053 | `open-shift.ts`, `shift-drawer-cash.ts`, `computeShiftKeptByMethod`, collecting opening, B8 and shared posting. |
| FR-054–057 | Cumulative returns, original-line ancestry, refund channels and mandatory cash guard. |
| FR-058–059 | Sales reporting, rational quantities, `getTableTurnover` and financial history. |
| FR-060–063 | Saved projections, `printReceiptForSale` and station 5.3 browser printing. |
| FR-064–066 | Effective permissions, tenant predicates, financial ancestry, RLS and authorized delivery. |
| FR-067–068 | `logActivityTx`, allocation changes, immutable terminal evidence and financial audit. |
| FR-069–070 | Online-only commands, reconnect verification and offline conflict preservation. |
| FR-071–074 | Translations, ui-sdk, responsive verification and tenant formatting. |

### Risks

| Risk | Control |
|---|---|
| Counter and storage-trigger deadlock | Shared counter-before-usage-before-inventory hierarchy and real races. |
| Equal totals conceal changed components | Canonical server digest over the complete reviewed allocation. |
| Oversized allocation | Check active part, expanded line and fraction limits before expansion. |
| Zero-basis residual tax disappears | Preserve source identity and use exact remaining source quantities. |
| Partial return produces a negative increment | Allocate cumulative nonnegative contributions and reconstruct gross. |
| On-account behaviour differs from ordinary checkout | Exercise the existing writer with equivalent customer and financial inputs. |
| Unknown terminal outcome permits another charge | Durable preparation, protected version and evidence-based resolution. |
| Later collection bypasses a balance operation | Shared capability checks and explicit rejection of unsupported later-payment methods. |
| Cash refund bypasses opening admission | Check the final server-derived cash amount against a locked readable drawer. |
| Positive cost disappears on a free invoice | Post saved allocated cost independently of invoice price. |
| Quantity reporting loses a financial share | Use rational original and returned quantities. |
| Recovery changes a closed shift | Preserve submitted snapshots and separate approved late activity. |
| Cross-branch financial links survive tenant-only checks | Composite financial ancestry and deferred validation. |

### Delivery gates

Follow [PIPELINE.md](../../docs/pospay/PIPELINE.md), constitution 1.1.0 and approved C2.

1. Run `/speckit-analyze` against the final decisions and revised artifacts.
2. Verify merged 5.0, payments prerequisites, shared posting helper and lock ordering.
3. Preserve independent test authorship across packages A–F.
4. Run the [quickstart](quickstart.md), applicable Playwright workflows and dedicated K2 suite.
5. Run `npx tsc --noEmit --incremental false -p .`.
6. Run `npx eslint .` with zero errors.
7. Run `npm run validate:migrations`.
8. Run `npx jest --ci`.
9. Rerun load-sensitive failures independently and disclose results.
10. Record code, test, documentation and security guard findings.
11. Apply K3. MiniMax implementation receives Codex sol read-only review and independent debate outside the MiniMax family. Codex implementation receives M4 review.
12. Limit local review to three rounds without further owner authorization.
13. The lead commits and opens the single feature PR. Implementers never commit or push.
14. The PM assigns the migration number, requests GitHub Codex review and merges after findings and CI are resolved.
15. Push only to `pospay`. Ops performs the required read-only post-merge checks.

## Complexity Tracking

No constitutional deviations.

The two allocation tables support current cashier, settlement and return requirements. The owner decisions are recorded. No provisional product rule remains.
