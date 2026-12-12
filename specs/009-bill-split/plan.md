# Implementation Plan: Restaurant bill split (station 5.1)

**Branch**: `spec/5-1-bill-split` | **Date**: 2026-12-12 | **Spec**: [Feature specification](spec.md)

**Input**: Feature specification from `/specs/009-bill-split/spec.md`

**Status**: Revised draft following independent critique. Product decisions remain outstanding.

## Summary

Divide a saved dine-in bill into independently payable parts. Preserve one restaurant order, one table assignment and one kitchen history.

Store confirmed allocations in two tenant-owned tables. Create one normal sale and invoice for each settled part. Retain existing payment, inventory, return and accounting responsibilities.

Extend station 5.0's planned restaurant bill and kitchen services. Both POS and Orders must use the same allocation, tender, credit, loyalty and settlement rules.

Use exact monetary components and rational quantities. Preserve the original bill through editing and authorized redistribution. Protect standalone terminal payments before collection.

Submit outstanding kitchen work at the first successful settlement. Apply dine-in departure at final settlement. Complete the original order once.

Keep split operations online-only. Print browser receipts from saved invoice evidence.

**Implementation starts after station 5.0 merges.** Its specification is merged. Its implementation and the shared accounting helper are absent from the inspected checkout.

## Technical Context

| Area | Design |
|---|---|
| Language/Version | TypeScript 5, Next.js 16 App Router, React 19, Node.js |
| Primary Dependencies | Drizzle ORM, Zod, NextAuth, `@/lib/money`, existing financial helpers, station 1.10 idempotency, next-intl, ui-sdk and existing realtime infrastructure |
| Storage | PostgreSQL 18. Two allocation tables and targeted extensions to restaurant orders, sales, sale items and payments. |
| Testing | Jest, migrated PGlite, React Testing Library, Playwright and dedicated K2 concurrency tests |
| Target Platform | Connected restaurant POS, Orders, kitchen display, shift detail and close, sales history, returns, reporting and browser receipts |
| Project Type | Existing Next.js application and custom `server.ts` |
| Performance Goals | Preserve station 5.0's connected reconciliation targets. Load each accepted bill in bounded queries. Reject oversized expansions before allocation. |
| Constraints | Six GCC currencies, scale 3 storage, integer minor units, rational shares, one original sale per settled part, no offline split settlement |
| Scale/Scope | SC-001–014. Proposed technical limits of 50 active parts and 2,000 expanded allocation lines per order, subject to measurement. One integrated heavy PR. |

## Constitution Check

Checked against [constitution 1.1.0](../../.specify/memory/constitution.md). These are design assessments. Implementation and runtime verification remain outstanding.

| Principle | Before research | After revised design |
|---|---|---|
| I. Tenant isolation | PASS. Require tenant transactions, explicit qualification and two-tenant tests. | PASS by design. Composite financial ancestry, tenant and branch RLS, bounded exposure reads, qualified financial statements and concealed recovery. |
| II. Money correctness | Conditional on the pending accounting clarification. | PASS by design against K1 and the requested posting interpretation. Require exact allocation, cumulative refunds, locked balances, F3 and the shared posting dependency before implementation sign-off. |
| III. Test-backed delivery | PASS. PGlite by default. K2 only for real races. | PASS by design. Independent tests cover counter ordering, shared stock, customer exposure, terminal recovery, refund and shift races. |
| IV. Migration discipline | PASS. PM assigns one migration number. | PASS by design. Transaction-compatible migration, later journal timestamp, no historical allocation backfill and unchanged tenant deletion service. |
| V. Arabic-first, responsive UI | PASS. Use existing translations and ui-sdk. | PASS by design. Eight viewport and language combinations, complete scrolling phone tables, accessible touch and keyboard controls. |
| VI. Production and secret safety | PASS. Read-only planning and local disposable verification. | PASS. No production operation, deployment or secret handling. |
| VII. Spec-driven delivery | HOLD. Owner decisions remain outstanding. | HOLD for approval. Record the decisions, reconcile the specification and repeat analysis before implementation. K3 applies to heavy review. |

K1, K2 and K3 are approved rules. The proposed 1.1.1 clarification of principle II remains with the owner.

### Open questions

The following recommendations govern this draft. Each decision has one policy boundary. Remove unused pilot behaviour after the decision.

| Decision | Status | Recommended rule | Change boundary |
|---|---|---|---|
| Q1. Pilot modes | pending owner, working default A | Item and equal. | Supported pilot modes. Seat support requires a scope change and separate persistence review because no source seat identity exists today. |
| Q4. Changes after settlement | pending owner, working default A | `manageSales` may merge all unpaid parts and redistribute them. A single remaining unpaid part can be redistributed directly. | The post-settlement redistribution rule. A freeze removes the complete Q4 implementation described below. |
| Q5. Tenders and reductions | pending owner, working default A | Permit existing eligible methods through one shared rule for POS, Orders and later collections. | One operation-aware eligibility rule. Unsupported financial paths remain unavailable. |
| D1. On-account settlement | pending owner (with Q5), working default A | Require a positive configured credit limit and sufficient tenant-wide remaining capacity under an exclusive customer lock. | Customer debt admission rule. |
| D2. Loyalty | decided (PM, 2026-12-12) | Preserve minimum redemption and the pre-tip ceiling. Reject excess. Earn using exact scaled integers and reverse cumulatively. | Loyalty eligibility and calculation rule. |
| Standalone terminal recovery | technical design (lead, 2026-12-12) | Protect the complete financial intent before terminal use. Require verified reconciliation after uncertainty. | Terminal outcome and resolution rule. |
| Later noncash attribution | decided (PM, 2026-12-12): split paths only; general fix is a payments ticket | Stamp an applicable collecting opening. Explicitly mark genuinely unassigned collections. | Split-invoice collection attribution rule. |
| GL | decided: shared `postIfEnabled` (ratified 2026-12-12); 1.1.1 wording pending owner | Use the shared `postIfEnabled` rule. Post at most once and exactly once when applicable auto-post is enabled. | Shared accounting decision only. No local alternative. |


Q2 and Q3 were decided by the PM on 2026-12-12. Preserve proportional item adjustments and ascending equal-split remainder assignment.

Before approval, reconcile the following specification text:

- Q1 must identify seat assignment as a scope change.
- Q4 and the freeze assumption must agree on permitted redistribution.
- FR-038 must include additional part tips in its reconciliation equation.
- Q5 must distinguish original settlement capabilities from later-collection capabilities.
- Record the final D1, D2, terminal and shift decisions with their authority and date.

No change to `spec.md` is included in this planning revision.

### Q4 removal boundary

If the owner chooses a full freeze, remove:

- The `remaining` allocation mode.
- `merge_unpaid` and `resplit_unpaid`.
- Their idempotency scopes and request schemas.
- Residual redistribution and inherited-share reassignment.
- Replacement numbering and changed-count presentation after settlement.
- Manager redistribution controls, translations and positive redistribution tests.

Retain frozen invoice snapshots, ordinary unpaid editing, allocation conservation, audit, settlement recovery and refusal tests.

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
└── tasks.md                         # Later /speckit-tasks output
```

### Source Code (repository root)

Planned paths belong to station 5.0. New paths are proposed for 5.1.

| Area | Files and responsibilities |
|---|---|
| Schema and migration | `src/lib/db/schema.ts`, `drizzle/NNNN_restaurant_bill_split.sql`, `drizzle/meta/_journal.json`. Allocation ownership, financial ancestry, terminal evidence, rational returns and collection attribution. |
| Tenancy | `src/lib/db/{tenant-context,with-auth-tenant}.ts`, `src/lib/branches/{scope,operations,inserts,scope-coverage}.ts`. Register scoped financial operations and bounded aggregate reads. |
| Request validation | `src/lib/validation/helpers.ts`, `src/lib/validation/schemas/{restaurant,sales}.ts`. Strict split variants before generic monetary coercion. |
| Accepted bill | Planned `src/lib/pos/restaurant-bill.ts`. Frozen accepted projection, current allocation, version, operational close, invoice links and remaining obligations. |
| Allocation | New `src/lib/pos/restaurant-bill-split.ts`. Pure allocation, exact fractions, preview digest input, component conservation, redistribution and posting quantities. |
| Existing money and taxes | `src/lib/money/{money,index,currencies}.ts`, `src/lib/utils/{tax-template,tax-recalculate}.ts`. Reuse station 5.0's exact accepted result. |
| Split commands | New `src/app/api/restaurant-orders/[id]/split/route.ts`. Preview, confirmation, changes, undo, redistribution and terminal protection. |
| Order protection | `src/app/api/restaurant-orders/route.ts`, `[id]/route.ts`, `[id]/items/route.ts`, `[id]/items/[itemId]/route.ts` and planned `[id]/send/route.ts`. |
| Table protection | `src/app/api/restaurant-tables/[id]/route.ts`, `merge/route.ts`, `merge/[id]/route.ts`. Prevent conflicting ownership and grouping changes. |
| Kitchen | Planned `src/lib/pos/restaurant-kitchen.ts`. Transaction-bound first submission and final departure. |
| Financial integration | `src/app/api/sales/route.ts`, `src/app/api/restaurant-orders/[id]/route.ts`, `src/app/api/sales/[id]/route.ts`, `src/app/api/sales/[id]/payments/route.ts`. Shared locked settlement and replay. |
| Credit | `src/lib/sales/outstanding.ts`, `src/lib/branches/scope.ts` and the applicable connected debt writers. One customer exposure guard. |
| Tender and return calculations | `src/lib/sales/{tenders,return-amount,refund-consumption,payment-order}.ts`. Shared eligibility, cumulative exact returns and tender limits. |
| Refund visibility | `src/app/api/refunds/route.ts`. Explicit tenant and branch predicates on rows, counts and original invoice lookups. |
| Accounting | `src/lib/accounting/auto-post.ts` and pending shared `src/lib/accounting/post-if-enabled.ts`. Existing posting functions with exact financial inputs. |
| Shift | `src/lib/pos/{open-shift,shift-drawer-cash}.ts`, `src/lib/utils/pos-calculations.ts`, opening detail and close routes, `src/components/pos/ShiftCloseModal.tsx`. |
| Recovery | `src/lib/idempotency/server.ts`, `src/lib/pos/checkout-intent.ts`, `src/lib/utils/activity-log.ts`, `src/lib/effects/scope.ts`, `src/lib/websocket/broadcast.ts`, `src/hooks/useRealtimeData.ts`. |
| POS | `src/app/c/[slug]/pos/page.tsx`, `src/components/pos/{CartPanel,POSPaymentModal,PendingAttemptDialog,TableSelector}.tsx`, planned `RunningBillsModal.tsx`, new `src/components/pos/BillSplitPanel.tsx`. |
| Orders | `src/components/restaurant/OrderDetailDrawer.tsx`, `src/app/c/[slug]/restaurant/orders/page.tsx`. Shared allocation and financial controls. |
| Receipts | `printReceiptForSale`, authorized sale detail and station 5.3's browser receipt implementation. |
| Reports | `src/lib/reports/{sales,business-specific}.ts`, `src/app/api/reports/table-turnover/route.ts`. Exact financial quantities and separate order and invoice aggregates. |
| Translations | Paired `messages/{ar,en}/{restaurant,pos,posCheckout,sales,print,reports,errors}.json`. |
| Tests | Existing POS, sales, migration, billing and route test directories. Browser workflows under `e2e/tests/ui-workflows/`. |

**Structure Decision**: Keep the existing application, restaurant parent and financial writers. Add two allocation tables. Extend existing payment evidence and transactional activity records. Avoid a separate payment ledger, settlement engine, kitchen workflow or provider abstraction.

### Dependencies

| Dependency | Required result |
|---|---|
| [Station 5.0](../002-order-to-kitchen-integrity/plan.md) | Merged accepted bill calculation, versioned commands, running bills, table ownership, kitchen submission and financial recovery. |
| Payments B9 and fixes (a) and (b) | Merged POS and Orders payment parity, tracked-product and GL comparison, linked-tip recovery. Repeat the comparison with split invoices. |
| Financial lock hierarchy | Payments and restaurant leads confirm one ordering for ordinary sales, returns, both settlement writers and triggered kitchen writes. |
| Shared posting helper | Whichever of layaway, 3.5 or 4.6 lands first supplies `postIfEnabled`. Reuse it after merge. |
| B8 | Use the payments lead's open-bill shift-close policy. Preserve unresolved financial protection independently. |
| [Station 5.3](../004-kitchen-ticket-printing/contracts/documents.md) | Browser printing from authorized saved sale values and translated COPY behaviour. |
| [Stations 5.6/5.7](../006-offline-pos/contracts/settlement-and-kitchen.md) | Preserve unsplit offline intake. Integrate active credit reservations and existing reconciliation capabilities when present. |
| Station 5.2 | Preserve accepted service-charge components when supplied. Do not introduce a charge calculator or setting. |

The general correction for later noncash opening attribution outside split invoices remains a separate payments ticket.

### Internal work packages and delivery

Deliver **one integrated heavy PR**. Every package has independent tests and reviewable evidence.

| Package | Scope | Required evidence |
|---|---|---|
| A. Schema and isolation | Migration, relationships, RLS, new projections and lifecycle. | Two tenants, four branches, invalid ancestry, populated upgrade and deletion isolation. |
| B. Exact allocation | Item and equal shares, bounded preview, digest, rational quantities, cost and Q4. | Six currencies, component proofs, capacity limits, residual tax fallback and repeated redistribution. |
| C. Financial admission | Shared tender eligibility, D1, D2, payment protection and request recovery. | Locked credit exposure, exact loyalty, mixed terminal intents, declined and uncertain outcomes. |
| D. Settlement | Counter order, kitchen submission, sales, inventory, GL and completion. | POS and Orders parity, failure rollback, ordinary checkout races, shared-stock returns and completion recovery. |
| E. Returns and reconciliation | Exact return shares, tender limits, drawer checks, later collections and reporting. | Monotone partial refunds, zero-tick shares, collecting openings, closed snapshots and linked invoice reconciliation. |
| F. User workflow | POS, Orders, recovery, manager actions, receipts, translations and responsive behaviour. | Eight responsive combinations, receipt comparisons, reconnect and review workflows. |

Write failing regression tests before correcting existing financial behaviour. Integrate all packages before release. No intermediate release flag or provisional financial writer.

### Financial design

Use the [data model](data-model.md) as the authority for allocation and financial equations.

Both settlement writers consume the same accepted part. Both use the same tender rule and financial guards.

An accepted receivable settles its restaurant part. It remains an invoice receivable until collected or reduced through authorized accounting.

Use transactional document numbering before storage-triggering kitchen inserts and inventory locks. Roll back its reservation when the transaction fails.

Treat saved rational quantities, stock posting quantities and allocated cost as distinct facts.

Use cumulative nonnegative contribution calculations for partial returns. Preserve the exact final eligible residual.

Use `postIfEnabled` for applicable sales, returns, credit and later-payment posting. The underlying functions remain in `auto-post.ts`.

### Cashier workflow

1. Open a saved eligible dine-in order.
2. Choose Split bill and select item or equal mode.
3. Move available quantities or enter the equal part count.
4. Review the server preview, original order, table, numbered parts, exact shares, components and combined amount.
5. Confirm the preview digest. Re-preview after any change.
6. Select an unpaid part. Show eligible reductions, additional tip, tender controls and account availability.
7. Prepare standalone terminal collection before operating the terminal. Show the exact amount and method for each terminal leg.
8. After a successful settlement, offer its receipt and show the outstanding parts.
9. Provide unpaid editing and undo. Under Q4, expose manager redistribution only for the remaining balance.
10. Show protected, uncertain, stale and paid-awaiting-completion states separately.

Orders uses the same panel. Its new collections require a closed order. Allow a versioned operational close of an open partially settled bill without changing its financial allocation or kitchen history.

Unknown terminal outcomes show recovery instructions and manager review. Never offer a replacement terminal charge.

### Responsive UI

Follow `AGENTS.md`, `CLAUDE.md` and [DESIGN_SYSTEM.md](../../docs/pospay/DESIGN_SYSTEM.md#responsive).

Before UI implementation, read the installed `ui-sdk` skill and `node_modules/@ui-sdk/react/docs/llms.txt`. Consult the applicable headings in `core.md` and read `rendering.md` for new components.

Use ui-sdk where supported. Convert touched handwritten controls while keeping their props and exports. Avoid unrelated UI migration.

| Width | Layout |
|---|---|
| 390 px | Full-width sheet, single-column controls and complete internally scrolling allocation table. |
| 820 px | Inline-end overlay. Keep selected source and destination accessible. |
| 1024 px | Tablet layout with comparison and payment summary. |
| 1440 px | Side-by-side allocation and part summary with complete tables. |

Maintain 44 × 44 px minimum targets below 1024 px. Preserve the design system's tablet hit areas.

Below 768 px, table cells use 12 px text and headers use 11 px text. Preserve every column, prevent wrapping and contain horizontal scrolling within the table. Never replace tables with cards.

Provide keyboard-accessible move and quantity controls. Dragging is optional.

Check Arabic RTL and English LTR. Translate every new state, error, command, receipt and report label. Use Latin digits, Gregorian dates and tenant clock and time-zone preferences.

### Test strategy

| Coverage | Required verification |
|---|---|
| Allocation | SC-001–003. Sixty bills across six currencies. Preserve every component, exact quantity and payable remainder. Include residual-only tax and repeated redistribution. |
| Editing | SC-004. Twenty edits and undo operations. Include single remaining-part redistribution and immutable paid parts. |
| Settlement | SC-005. Thirty tables. Exercise both entry points in both orders, zero invoices, on-account obligations and interrupted completion. |
| Recovery and concurrency | SC-006. Twenty interruptions or conflicts. Include counter ordering, shared stock, two-order credit limits, terminal protection and replays after shift closure. |
| Kitchen | SC-007. Twenty mixed submission cases and ten failures. Verify transactional counter rollback and original batch identity. |
| Shift and GL | SC-008. Twenty shifts. Cover later cash, card, KNET, unassigned collections, change, advances, refunds and every posting disposition. |
| Returns | SC-009. Twenty returns. Include one-third increments, zero posting ticks, automatic cash shares, exact loyalty reversal and final residuals. |
| Receipts | SC-010. Thirty originals and thirty reprints from saved evidence. |
| Reporting | SC-011. Twenty orders, sixty original invoices, exact quantities and linked returns. |
| Isolation | SC-012. Two tenants with two branches each. Include same-branch unrelated invoices and branch-restricted aggregate reads. |
| UI and connectivity | SC-013–014. Eight responsive combinations and ten interruptions. |

Use `createMigratedPglite` and `pgliteAsPool` from `src/lib/db/test-support/replay-migrations.ts`. Exercise actual SQL under restricted roles.

Use K2 `*.pg.test.ts` only for genuine independent-connection races that PGlite cannot reproduce. Follow `src/lib/pos/__tests__/shift-cash-concurrency.pg.test.ts`.

Test replay and authorization separately from concurrency. A skipped PostgreSQL suite provides no race evidence.

### Functional traceability

| Requirement | Component |
|---|---|
| FR-001–003 | Restaurant eligibility, original order ownership and supported mode rule. |
| FR-004–007 | `restaurant-bill-split.ts`, source-line validation and exact rational shares. |
| FR-008–010 | `BillSplitPanel.tsx`, bounded server preview, digest and atomic allocation persistence. |
| FR-011–013 | Planned `restaurant-bill.ts`, accepted prices, exact monetary validation and station 5.0 taxes. |
| FR-014–018 | Capacity-aware item allocation and accepted discount and tax component evidence. |
| FR-019–020 | Original tip fallback and preservation of applicable accepted charges. |
| FR-021–024 | Equal remainder cursor, zero-value settlement and reproducible stored projections. |
| FR-025–029 | Versioned editing, undo, Q4 residual operations and issued-part freeze. |
| FR-030–032 | Parent locking, station 1.10 replay, durable terminal protection and running-bill recovery. |
| FR-033–035 | Both sale entry points, original-sale uniqueness, normal invoice numbering and shared tender eligibility. |
| FR-036–039 | D1 exposure, D2 loyalty, `planTenders`, customer credit, gift cards and Customer Advances. |
| FR-040–041 | Authorized replay before mutable checks, operational close and POS-versus-Orders comparisons. |
| FR-042–044 | Running state, `runPostSaleSteps`, completion, cost, stock and recipe ownership. |
| FR-045–049 | Planned `restaurant-kitchen.ts`, automatic batch identity and final departure. |
| FR-050–053 | `open-shift.ts`, `shift-drawer-cash.ts`, `computeShiftKeptByMethod`, collecting opening, B8 and shared posting. |
| FR-054–057 | `computeReturnAmount`, cumulative component calculations, original-line ancestry, refund channels and mandatory cash guard. |
| FR-058–059 | Sales reports, exact quantity aggregation, `getTableTurnover` and linked financial history. |
| FR-060–063 | Saved sale projections, `printReceiptForSale` and station 5.3 browser receipts. |
| FR-064–066 | Effective permissions, explicit tenant predicates, composite branch ancestry, RLS and protected event delivery. |
| FR-067–068 | `logActivityTx`, immutable payment preparation, allocation changes and linked financial actions. |
| FR-069–070 | Online-only commands, reconnect verification and offline conflict preservation. |
| FR-071–074 | Paired translations, ui-sdk, responsive verification and tenant date and clock formatting. |

### Risks

| Risk | Control |
|---|---|
| Counter and storage-trigger deadlock | One reviewed financial lock hierarchy. Real races against ordinary sale and return writers. |
| Equal totals conceal changed components | Bind the complete server projection with a canonical digest. |
| Excessive equal expansion | Validate both part count and expanded row count before allocating. |
| Zero-basis residual tax disappears | Preserve source identity and use exact residual quantity weights. |
| A return creates a negative increment | Calculate cumulative nonnegative contributions and reconstruct gross. |
| Credit is spent concurrently | Exclusive customer lock, tenant-wide outstanding exposure and applicable offline reservations. |
| A terminal outcome remains unknown | Immutable preparation, protected version, manager-confirmed evidence and no replacement collection. |
| Later payment bypasses balance rules | Operation-specific method eligibility. Reject unsupported gift-card and monetary credit inputs. |
| A cash refund bypasses the opening check | Check the final derived cash share against a locked readable drawer. |
| Positive cost disappears on a free invoice | Post saved cost independently of invoice price. |
| Quantity reports hide financial shares | Use rational original and returned quantities. |
| Closed shifts change after recovery | Preserve submitted snapshots and separate reconciled late activity. |
| Cross-branch financial ancestry passes a tenant-only foreign key | Composite sale, order, part, source-line and branch checks. |

### Delivery gates

Follow [PIPELINE.md](../../docs/pospay/PIPELINE.md) and constitution 1.1.0.

1. Record outstanding decisions and reconcile specification conflicts.
2. Confirm the revised plan against the critique.
3. Execute `/speckit-tasks` and `/speckit-analyze`.
4. Confirm the actual merged dependencies and financial lock ordering.
5. Preserve independent test authorship for each work package.
6. Run the [quickstart](quickstart.md), dedicated K2 races and applicable Playwright workflows.
7. Run `npx tsc --noEmit --incremental false -p .`.
8. Run `npx eslint .` with zero errors.
9. Run `npm run validate:migrations`.
10. Run `npx jest --ci`.
11. Rerun load-sensitive failures independently and disclose results.
12. Record code, test, documentation and security guard findings.
13. Apply K3. MiniMax implementation receives Codex sol read-only review followed by debate outside the MiniMax family. Codex implementation receives M4 review and independent debate.
14. Limit local review to three rounds without further owner authorization.
15. The lead commits. Implementers never commit or push. The PM assigns migration numbers, requests GitHub Codex review and merges after findings and CI are resolved.
16. Push only to `pospay`. Ops performs the required read-only post-merge checks.

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| Principle VII. Preparing a provisional plan before all product answers are recorded. | The planning brief requests a revised design against explicit recommendations. | Treating recommendations as approved would invent authority. Plan approval remains on hold until the decisions are recorded. |

No architectural constitutional exception is requested.
