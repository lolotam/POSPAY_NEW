# Implementation Plan: Restaurant bill split (station 5.1)

**Branch**: `spec/5-1-bill-split` | **Date**: 2026-12-12 | **Spec**: [Feature specification](spec.md)

**Input**: Feature specification from `/specs/009-bill-split/spec.md`

**Status**: Draft using the requested working defaults. Owner decisions Q1, Q4 and Q5 remain outstanding.

## Summary

Divide a saved dine-in restaurant bill into independently payable parts. Keep one restaurant order, one table assignment and one kitchen history.

Store confirmed allocations in two tenant-owned tables. Keep the accepted original lines on the restaurant order. Create a normal sale and invoice for each settled part. Reuse the existing payment, return, inventory and accounting writers.

Extend station 5.0's planned `restaurant-bill.ts` and `restaurant-kitchen.ts`. Both POS checkout and Orders settlement use the same confirmed allocation and settlement rules.

Calculate allocations in integer minor units. Preserve exact quantities as fractions where an equal division cannot be represented at the inventory scale. Allocate already accepted financial components without repricing or recalculating tax.

Submit outstanding kitchen work at the first successful settlement. Apply kitchen departure at the final settlement. Complete the original order once and release only its own table.

Allow the cashier to revise or undo an unpaid split. Under Q4 working default A, a manager can merge and redistribute the remaining unpaid balance after settlement starts. Issued invoices remain immutable.

Use browser receipts from saved sale values. Keep the entire split workflow online-only.

**Implementation dependency.** Station 5.0's specification is merged. Its implementation is absent from the inspected checkout. Implementation of 5.1 starts after 5.0 merges, including its payments prerequisites.

## Technical Context

| Area | Design |
|---|---|
| Language/Version | TypeScript 5, Next.js 16 App Router, React 19, Node.js |
| Primary Dependencies | Drizzle ORM, Zod, NextAuth, `@/lib/money`, existing sales and tender helpers, station 1.10 idempotency, next-intl, ui-sdk, WebSocket and SSE infrastructure |
| Storage | PostgreSQL 18. Add two allocation tables. Extend restaurant orders, sales and sale items. Reuse payments, refunds, stock movements and activity logs. |
| Testing | Jest, migrated PGlite with restricted tenant roles, React Testing Library, Playwright and dedicated K2 concurrency tests |
| Target Platform | Connected restaurant POS, Orders drawer, shift detail and close, sales history, returns, restaurant reporting and browser receipts |
| Project Type | Existing Next.js application and custom `server.ts` |
| Performance Goals | Preserve station 5.0's connected update and reconciliation behaviour. Load parts and lines in bounded queries per bill. Calculate allocations in memory after loading the accepted projection. Avoid one query per part or tender. |
| Constraints | Six GCC currencies, scale 3 storage, bigint minor-unit calculations, exact rational shares, one active split per bill, one original invoice per settled part, online only |
| Scale/Scope | SC-001–014. Include 60 financial allocation cases, 20-table reporting rehearsal, 60 original invoices and eight responsive combinations. One heavy implementation PR. |

## Constitution Check

Checked against [constitution 1.1.0](../../.specify/memory/constitution.md) before research and after design. These are design assessments. No implementation or runtime tests have been executed.

| Principle | Before research | After design |
|---|---|---|
| I. Tenant isolation | PASS. Require scoped transactions, explicit tenant predicates and two-tenant tests. | PASS by design. Tenant and branch-qualified relationships, restrictive policies, authorized replay and recipients, lifecycle tests and concealed foreign references. |
| II. Money correctness | PASS for the required financial design. The posting clarification remains pending. | Conditional. K1 applies to every amount. Preserve exact shares, F3, tender caps and Customer Advances. Require the shared posting dependency and owner disposition of the proposed 1.1.1 wording before financial sign-off. |
| III. Test-backed delivery | PASS. Use PGlite for persistence and K2 only for genuine races. | PASS by design. Dedicated two-device and shift races. Original monetary regressions must fail before their fixes. Four delivery gates remain mandatory. |
| IV. Migration discipline | PASS. One PM-numbered migration. | PASS by design. Journal order, transaction compatibility, tenant cascades, validated financial relationships and no historical allocation backfill. |
| V. Arabic-first, responsive UI | PASS. Use the existing design system and ui-sdk. | PASS by design. Paired translations, eight viewport and language checks, touch sizing and complete scrolling phone tables. |
| VI. Production and secret safety | PASS. Local disposable databases only. | PASS. No deployment, production writes, secrets or manual production SQL. Ops retains post-merge checks. |
| VII. Spec-driven delivery | HOLD. Three product decisions await the owner. | HOLD for plan approval. This draft isolates the three defaults. Require dated owner decisions, plan critique, tasks and analysis before implementation. K3 applies to heavy review. |

K1, K2 and K3 are approved constitutional rules. The proposed 1.1.1 clarification is not treated as ratified.

### Open questions

| Question | Status | Working design | Change boundary |
|---|---|---|---|
| Q1. Pilot split modes | pending owner, working default A | Item and equal. Exclude seat assignment. | Supported mode list and associated selection controls. |
| Q4. Changes after first settlement | pending owner, working default A | `manageSales` may merge all unpaid parts and re-split the remainder. | One authorization and transition rule. |
| Q5. Eligible tenders | pending owner, working default A | All existing eligible tender and reduction paths under their existing restrictions. | Allowed-tender and reduction list shared by server and UI. |

Q2 and Q3 were settled by the PM on 2026-12-12. Apply proportional item adjustments and ascending equal-split remainder assignment.

The dated clarifications govern the working design where the earlier assumptions describe a stricter freeze. The accepted `createSales` requirement is additional to station 5.0 restaurant management access.

Record the owner answers in `spec.md`. Reconcile the affected assumptions and acceptance scenarios. Repeat both constitution checks before approving the plan.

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

Paths marked planned belong to station 5.0. Paths marked new are proposed for 5.1. Recheck the merged integration base before implementation.

| Area | Files and responsibilities |
|---|---|
| Storage | `src/lib/db/schema.ts`, `drizzle/NNNN_restaurant_bill_split.sql`, `drizzle/meta/_journal.json`. Apply the [data model](data-model.md). |
| Tenant and branch access | `src/lib/db/{tenant-context,with-auth-tenant}.ts`, `src/lib/branches/{scope,operations,inserts,scope-coverage}.ts`. Register new scoped operations and relationships where required. |
| Validation | `src/lib/validation/schemas/{restaurant,sales}.ts`, `src/lib/validation/helpers.ts`. Validate commands, exact money, shares, versions and payment evidence. |
| Accepted bill | Planned `src/lib/pos/restaurant-bill.ts`. Extend the accepted projection with frozen split state, invoice links and remaining obligations. |
| Allocation | New `src/lib/pos/restaurant-bill-split.ts`. Pure item and equal allocation, exact quantities, component conservation and remaining-balance redistribution. |
| Money | `src/lib/money/{money,index,currencies}.ts`. Reuse K1 arithmetic, `allocate` and station 5.0's planned `allocateDiscount`. |
| Kitchen | Planned `src/lib/pos/restaurant-kitchen.ts`. First-settlement submission and final departure. Preserve the automatic batch identity. |
| Split API | New `src/app/api/restaurant-orders/[id]/split/route.ts`. Preview, confirm, replace, undo, merge and re-split. |
| Running bills and order guards | `src/app/api/restaurant-orders/route.ts`, `[id]/route.ts`, `[id]/items/route.ts`, `[id]/items/[itemId]/route.ts` and planned `[id]/send/route.ts`. |
| Table protection | `src/app/api/restaurant-tables/[id]/route.ts`, `merge/route.ts`, `merge/[id]/route.ts`. Protect active split ownership without changing general grouping policy. |
| Sale and recovery | `src/app/api/sales/route.ts`, `src/app/api/sales/[id]/route.ts`, `src/app/api/restaurant-orders/[id]/route.ts`, `src/lib/pos/checkout-intent.ts`, `src/lib/idempotency/server.ts`. |
| Tenders and returns | `src/lib/sales/{tenders,return-amount,refund-consumption,outstanding,payment-order}.ts`, `src/app/api/sales/[id]/payments/route.ts`. |
| Accounting | `src/lib/accounting/auto-post.ts` and the pending shared `src/lib/accounting/post-if-enabled.ts`. Preserve existing posting ownership. |
| Shift | `src/lib/pos/{open-shift,shift-drawer-cash}.ts`, `src/lib/utils/pos-calculations.ts`, `src/app/api/pos-opening-entries/[id]/route.ts`, `[id]/close/route.ts`, `src/components/pos/ShiftCloseModal.tsx`. |
| Audit and realtime | `src/lib/utils/activity-log.ts`, `src/lib/effects/scope.ts`, `src/lib/websocket/broadcast.ts`, `src/hooks/useRealtimeData.ts`. |
| POS | `src/app/c/[slug]/pos/page.tsx`, `src/components/pos/{CartPanel,POSPaymentModal,PendingAttemptDialog,TableSelector}.tsx`, planned `RunningBillsModal.tsx`, new `src/components/pos/BillSplitPanel.tsx`. |
| Orders | `src/components/restaurant/OrderDetailDrawer.tsx`, `src/app/c/[slug]/restaurant/orders/page.tsx`. Share the split panel and payment selection. |
| Receipts | `printReceiptForSale`, authorized sale detail and station 5.3's browser receipt implementation when available. |
| Reports | `src/lib/reports/{sales,business-specific}.ts`, `src/app/api/reports/table-turnover/route.ts`. Preserve order counts and reconcile issued sales separately. |
| Translations | Paired `messages/{ar,en}/{restaurant,pos,posCheckout,sales,print,reports,errors}.json` using existing namespaces. |
| Tests | `src/lib/pos/__tests__/`, `src/lib/db/__tests__/`, `src/lib/billing/__tests__/`, existing sales and route test directories, `e2e/tests/ui-workflows/`. |

**Structure Decision**: Keep the existing application, restaurant parent and financial writers. Add one pure allocation module and two owned tables. Persist payment evidence in the existing financial records. Use the activity log for allocation history.

### Integration sequence

1. Obtain the dated Q1, Q4 and Q5 decisions and complete plan critique.
2. Establish the merged 5.0 base. Verify B9, drawer product stock and GL parity, linked-tip recovery and the actual settlement contracts.
3. Verify the shared accounting helper and applicable posting decision. Confirm the payments lead's B8 integration.
4. Capture failing financial, quantity, settlement and recovery cases before production changes.
5. Implement migration, tenant policies, branch coverage, lifecycle tests and the revised sale uniqueness rules.
6. Implement and test the pure allocation algorithm and conservation assertions.
7. Add versioned split commands, audit, running-bill projections and order mutation guards.
8. Integrate both financial entry points, first submission, final kitchen departure and linked completion.
9. Integrate returns, stock, later collections, shift reconciliation, reporting and saved receipt evidence.
10. Add cashier and Orders workflows, translations, live recovery and offline exclusions.
11. Execute the [quickstart](quickstart.md), SC-001–014, gates and independent heavy review.

### PR slicing

Use **one heavy PR** for station 5.1.

Schema changes, settlement guards, returns, reporting, receipts and both checkout surfaces must ship together. A partial release could expose a second collection path or an invoice that cannot be returned accurately.

The implementation may use separate internal work packages for allocation, persistence, settlement and UI. Integrate them before requesting review.

A second PR is justified only if the PM isolates a separately safe prerequisite with its own present-day caller and complete tests. Do not ship a temporary payment mechanism, unused schema or release flag.

### Dependencies

| Dependency | Required result |
|---|---|
| [Station 5.0](../002-order-to-kitchen-integrity/plan.md) | Merged implementation of persisted running bills, exact accepted projections, submission, recovery, ownership, audit and both settlement integrations. |
| Payments B9 and fixes (a) and (b) | Passing POS-versus-Orders comparison for tenders, tracked stock, GL and linked-sale tip recovery. Repeat it with split invoices. |
| B8 | Preserve the payments lead's open-bill shift-close decision. Supply one remaining balance per original order. |
| Station 1.10 | Reuse reservation, fingerprint, branch-aware replay and durable client attempt behaviour. |
| Shared GL helper | `postIfEnabled` in `src/lib/accounting/post-if-enabled.ts` is absent from the inspected checkout. Whichever of layaway, 3.5 or 4.6 lands first supplies it. Reuse it when integrating posting. Do not create another wrapper. |
| [Station 5.3](../004-kitchen-ticket-printing/contracts/documents.md) | Browser printing from saved sale data. Coordinate the receipt projection and translated COPY behaviour. |
| [Stations 5.6/5.7](../006-offline-pos/contracts/settlement-and-kitchen.md) | Keep split operations outside the offline queue. Preserve protected attempts, conflicting action review and unsplit recovery. |
| Station 5.2 | No new service-charge calculation or configuration. Consume accepted charge components when the station supplies them. |

### Financial implementation

The [data model](data-model.md) defines the allocation algorithm, equations and quantity rules.

The server constructs the original bill once using accepted ring-time prices, authorized adjustments and line tax. A confirmed split freezes that projection.

A settled part carries its own original sale. The original restaurant order remains the operational parent. An on-account obligation counts as accepted settlement. Its outstanding receivable belongs to the invoice.

Use the existing invoice counter. Keep the original sale classification for each invoice. Retain the original-sale return relationship and the existing customer balance, gift-card, loyalty and commission responsibilities.

Use exact decimal text through calculation and persistence. Audit every touched adapter that currently converts money to JavaScript numbers. Preserve unrelated callers while providing an exact path for split evidence.

The sale writer owns tracked-product consumption and its cost. Order completion owns recipe consumption. Splitting cannot introduce another inventory or posting writer.

### Cashier workflow

1. Open an eligible saved dine-in order. Display the table, order number, original amount, outstanding amount and Split bill action.
2. Choose item or equal allocation. Show a localized explanation of fractional financial shares.
3. Move available quantities or enter the equal part count. Provide keyboard-accessible move controls. Dragging is optional.
4. Show source items, modifiers, notes, quantities, adjustments, component totals, numbered parts and the combined total.
5. Confirm the server preview. Disable payment until confirmation succeeds.
6. Select any unpaid part. Show its fixed allocation and permitted part-specific tip, loyalty and tender controls.
7. After settlement, offer that invoice's receipt. Keep outstanding parts visible. Never automatically collect another part.
8. Show Undo or Update before settlement. Show the manager-only remaining-balance action under Q4 after settlement.
9. Show unresolved payment, stale bill and awaiting-completion states distinctly. Recovery must never invite another collection against an issued invoice.

Use the same panel from Orders. Preserve its existing financial permissions and closed-order settlement rules.

Follow `AGENTS.md` and `CLAUDE.md`. Before implementing UI, read the installed `ui-sdk` skill and `node_modules/@ui-sdk/react/docs/llms.txt`. For the new panel, inspect the relevant headings in `core.md` and read `rendering.md`.

Build new controls from ui-sdk where supported. Convert touched handwritten controls while preserving their props and exports. Leave unrelated screens unchanged.

Follow [DESIGN_SYSTEM.md](../../docs/pospay/DESIGN_SYSTEM.md#responsive).

| Viewport | Layout |
|---|---|
| 390 px | Full-width sheet, one-column controls, selected part visible, complete allocation table inside its own horizontal scroll container. |
| 820 px | Inline-end overlay with source and destination areas where space permits. |
| 1024 px | Tablet layout with visible comparison and payment summary. Preserve usable touch areas. |
| 1440 px | Side-by-side allocation and part summary with full tables. |

Below 1024 px, every applicable target measures at least 44 × 44 px. Preserve the design system's larger tablet hit areas. Below 768 px, use 12 px cells, 11 px headers, no wrapping and all columns. Never convert tables into cards.

Check Arabic RTL and English LTR. Use logical placement, Latin digits, Gregorian dates and tenant display settings. Translate confirmations, warnings, server error mappings, receipt labels and report headings.

### Test strategy

| Coverage | Tests and acceptance |
|---|---|
| Exact allocation | Pure Jest tests across six currencies. Run 30 item and 30 equal cases. Assert every component, quantity and payable sum. Include stable ties, zero weights, exemptions, mixed taxes and indivisible discounts. SC-001–003. |
| Editing | Twenty changes and undo operations. Confirm no movement, original-state recovery, immutable issued parts and manager-only redistribution. SC-004. |
| Settlement | Thirty tables in different payment orders. Exercise both writers, zero invoices, on-account acceptance and interrupted completion. SC-005. |
| Idempotency and races | Twenty interrupted or competing actions. PGlite covers stored replay and stale versions. K2 covers independent transactions contending for actual locks. SC-006. |
| Kitchen | Twenty sent, unsent and partly sent bills. Ten failed automatic sends. Verify original batch membership, first submission and final departure. SC-007. |
| Shift and accounting | Twenty shifts with mixed methods, change, advances, later receipts and refunds. Compare detail, close, balances, GL and stock. SC-008. |
| Returns | Twenty partial, repeated and shared-line returns. Assert source-line, invoice, tender, stock and drawer caps. SC-009. |
| Receipts | Thirty originals and thirty reprints. Compare saved evidence after menu and table changes. SC-010. |
| Reporting | Twenty original orders and sixty original sales. Include linked returns and unpaid parts. SC-011. |
| Isolation | Two migrated PGlite tenants with two branches each. Exercise permissions, foreign references, payment visibility, replay, audit, subscriptions and deletion. SC-012. |
| UI and connectivity | Eight responsive combinations and ten interruptions. Verify translations, focus, hit areas, reconnect, lost responses and offline exclusions. SC-013–014. |

Use `createMigratedPglite` and `pgliteAsPool` from `src/lib/db/test-support/replay-migrations.ts`. Exercise real SQL and restricted roles. Never mock persistence when testing database behaviour.

Use `*.pg.test.ts` only for a race requiring independent PostgreSQL connections. Follow `src/lib/pos/__tests__/shift-cash-concurrency.pg.test.ts`. Verify blocking and committed results, not elapsed sleeps.

Record failing monetary regressions before fixing them. Preserve existing ordinary checkout, unsplit restaurant, payment, refund, branch, receipt and kitchen tests.

### Delivery gates

Follow [PIPELINE.md](../../docs/pospay/PIPELINE.md) and constitution 1.1.0.

- Complete the independent plan critique, `/speckit-tasks` and `/speckit-analyze`.
- The lead supplies briefs, runs gates, reviews and commits. Implementers never commit or push.
- Follow the current pipeline for implementation and independent test authorship.
- Verify Playwright discovery and run the applicable browser workflows.
- Run the dedicated real-concurrency suite against disposable local PostgreSQL.
- Run `npx tsc --noEmit --incremental false -p .`.
- Run `npx eslint .` with zero errors.
- Run `npm run validate:migrations`.
- Run `npx jest --ci`.
- Rerun load-sensitive failures independently and disclose the result.
- Record the four guard reviews for code, tests, documentation and security.
- Apply K3. For MiniMax implementation, use Codex sol read-only review followed by debate outside the MiniMax family. For Codex implementation, use M4 review. Preserve independent debate.
- Allow at most three local review rounds without further owner approval.
- The PM assigns migration numbers, requests GitHub Codex review and merges after findings and CI are resolved.
- Push only to `pospay`. Ops performs the read-only post-merge checks.

### Functional traceability

| Requirement | Implementation |
|---|---|
| FR-001–003 | Restaurant eligibility, original order ownership, mode selection and split API. |
| FR-004–007 | `restaurant-bill-split.ts`, exact source quantities, rational shares and allocation constraints. |
| FR-008–010 | `BillSplitPanel.tsx`, server preview, atomic confirmation and stable part identities. |
| FR-011–013 | Planned `restaurant-bill.ts`, exact money validation, `allocateDiscount` and accepted tax projection. |
| FR-014–018 | Item allocation, capped largest remainders, original discount evidence and component-level tax allocation. |
| FR-019–020 | Tip fallback weights and preservation of future accepted charge components. |
| FR-021–024 | Equal allocation cursor, quotient and remainder proof, zero-value settlement and persisted allocation. |
| FR-025–029 | Versioned split commands, original-order guards, Q4 permission and immutable invoice links. |
| FR-030–032 | Parent locking, `checkout-intent.ts`, idempotent writes, protected payment attempts and running-bill events. |
| FR-033–035 | Both settlement entry points, sale uniqueness, invoice counter, profile rules and tender validation. |
| FR-036–039 | Customer receivable, `planTenders`, customer credit, gift-card and loyalty processing, Customer Advances. |
| FR-040–041 | Authorized replay, part uniqueness, POS and Orders settlement comparison. |
| FR-042–044 | Running projection, `runPostSaleSteps`, original-order completion, inventory and recipe ownership. |
| FR-045–049 | Planned `restaurant-kitchen.ts`, automatic batch identity, final visibility and immutable preparation history. |
| FR-050–053 | `open-shift.ts`, `shift-drawer-cash.ts`, `computeShiftKeptByMethod`, B8 and `ShiftCloseModal.tsx`. |
| FR-054–057 | `computeReturnAmount`, `computeTenderChannels`, refund plans, `validateRefundSplit` and invoice locking. |
| FR-058–059 | Sales reports, `getTableTurnover`, linked invoice and return projections. |
| FR-060–063 | Sale snapshots, authorized detail, `printReceiptForSale` and station 5.3 browser printing. |
| FR-064–066 | Effective permissions, tenant transactions, branch predicates, RLS and authorized event delivery. |
| FR-067–068 | `logActivityTx`, allocation snapshots, payment recovery and linked financial audit. |
| FR-069–070 | Online-only command guards, reconnect recovery and offline synchronization conflict handling. |
| FR-071–074 | Paired translations, ui-sdk, responsive tests and tenant locale formatting. |

### Risks

| Risk | Control |
|---|---|
| Station 5.0 still assumes one sale per order | Replace every applicable association check together. Preserve unsplit uniqueness and legacy replay. |
| Independently rounded components change equal amounts | Use the continuous remainder cursor and component conservation assertions. |
| A discount exceeds a tiny gross share | Apply capacity-aware remainder allocation and test one-minor-unit cases. |
| A third becomes `0.333` on every invoice | Preserve exact fractions. Allocate finite stock ticks and cost separately. |
| Two devices collect the same part | Lock the order and part. Enforce invoice uniqueness and replay the accepted result. |
| A lost electronic outcome permits another charge | Persist protection before external collection. Require verified resolution. |
| A partly paid bill releases its table | Derive completion from every active part. Keep guarded table ownership. |
| Generic returns reprice an allocated line | Use the exact saved source share and remaining component amounts. |
| Later collections alter a closed shift | Preserve collection identity and closing cutoff. Test later noncash attribution explicitly. |
| Reports multiply the original bill through joins | Aggregate invoice and payment facts before joining the restaurant parent. |
| New foreign keys block company deletion | Cascade tenant-owned allocations and defer financial references. Exercise the unchanged deletion service. |
| Pending owner decisions change pilot scope | Keep Q1, Q4 and Q5 isolated. Recheck acceptance before approval. |

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| Principle VII. A draft plan is prepared before Q1, Q4 and Q5 receive owner answers. | The planning brief explicitly requests a design using working default A. | Waiting would prevent the requested provisional design. Treating the defaults as final would invent owner approval. Keep plan approval on hold until the decisions are recorded. |

No architectural constitutional exception is requested.
