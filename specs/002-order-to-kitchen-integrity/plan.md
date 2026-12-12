# Implementation Plan: Order-to-kitchen integrity (station 5.0)

**Branch**: `spec/5-0-order-to-kitchen` | **Date**: 2026-12-12 | **Spec**: [Feature specification](spec.md)

**Input**: Feature specification from `/specs/002-order-to-kitchen-integrity/spec.md`

## Summary

Make the persisted restaurant order the source of truth for the restaurant POS and Orders drawer. Save confirmed items before sending them. Create one `kitchen_orders` row for each successful submission. Record the submitted quantity on each kitchen line. Preserve earlier batches and their preparation progress.

Retain ring-time prices and preparation instructions. Retract sent quantities against their original batches. Record the actual user, time, reason, quantity, value and applicable shift. Show outstanding retractions independently of active kitchen work.

Send outstanding quantities inside both existing settlement transactions before recording payment. Preserve linked-sale recovery through `runPostSaleSteps`. Derive payment from the sale association. Record kitchen departure separately from preparation status.

Provide a scoped running-bills picker for every restaurant order type. Prevent generic Hold and Recall from detaching restaurant orders. Reconcile kitchen submissions by persisted batch identity during normal operation and after reconnect.

The [dated clarifications](spec.md#clarifications) govern all ten decisions and the accepted defaults. This station covers B1–B7 of the [restaurant readiness walkthrough](../../docs/pospay/RESTAURANT_PILOT_READINESS.md).

## Technical Context

| Area | Design |
| --- | --- |
| Language/Version | TypeScript 5, Next.js 16 App Router, React 19, Node.js |
| Primary Dependencies | Drizzle ORM, Zod, NextAuth, `@/lib/money`, existing POS profile and tax helpers, station 1.10 idempotency, next-intl, ui-sdk, existing WebSocket and SSE infrastructure |
| Storage | PostgreSQL 18. Extend restaurant orders and items, kitchen orders and items, sales and sale items. Add one tenant-scoped retraction table. |
| Testing | Jest, PGlite with real migrations and tenant roles, React Testing Library and browser checks against a disposable local PostgreSQL instance |
| Target Platform | Existing online POS, Orders drawer, kitchen display, delivery operations, shift close and daily summary |
| Project Type | Existing Next.js application and custom `server.ts` |
| Performance Goals | Confirmed submissions and retractions visible within 2 seconds under normal connected conditions. One observable submission per batch. Reconcile outstanding changes every 15 seconds while connected and immediately on reconnect. |
| Constraints | GCC currencies, KWD default, bigint minor units for new arithmetic, exact monetary text, half-up rounding per line. Preserve payment permissions, branch scope, shift controls and financial effects. |
| Scale/Scope | 60-order dinner service, at least 100 successful sends, 30 corrections, 20 handovers, 20 conflicting operations and all SC-001–014 acceptance runs. Three heavy PRs. |

## Constitution Check

Checked before research and again against the Phase 1 design. PASS describes the design and its required gates. Runtime evidence belongs to implementation.

| Principle | Before research | After design |
| --- | --- | --- |
| I. Tenant isolation | PASS. Require tenant transactions, explicit predicates, validated references and branch enforcement. | PASS. Qualify order, kitchen, sale, opening and report reads. Pass tenant identity through tax resolution and modifier pricing joins. Preserve company-only table access. Validate replay and realtime access. Require two-tenant PGlite coverage for every persistence change. |
| II. Money correctness | PASS. Preserve exact money, shift controls, invoice integrity and one financial effect per operation. Reproduce B3's incorrect amount. | PASS. Use stored ring-time prices, exact quantity and void calculations, complete bill comparison and atomic submission. Preserve existing financial writers. Q8 assigns their pre-existing defects to payments. Require drawer parity and the comparison test before PR 2. |
| III. Test-backed delivery | PASS. Reproduce B1–B7 before their fixes. | PASS. [Quickstart](quickstart.md) covers persistence, isolation, migration rollback, money, concurrency, retries, UI and failure injection. All four gates precede review. |
| IV. Migration discipline | PASS. The PM assigns migration numbers in merge order. | PASS. One coordinated migration, next free number, assigned by the PM. Transaction-compatible and journalled. Test the legacy baseline and full rollback. No historical visibility writes or production cleanup. |
| V. Arabic-first, responsive UI | PASS. Use ui-sdk, Arabic and English translations, and tenant display settings. | PASS. Preserve existing component exports and props. Check 390, 820, 1024 and 1440 px in both directions. Keep phone tables intact and targets at least 44 × 44 px below 1024 px. Q9 retains the existing daily reporting interval. |
| VI. Production and secret safety | PASS. Read-only planning. | PASS. Disposable local fixtures only. No production write, deployment change, secret handling or cleanup. Future pushes use `pospay` only. Ops retains post-merge verification. |
| VII. Spec-driven delivery | PASS. The approved specification and dated Q1–Q10 decisions define the station. | PASS. All product decisions are settled. The independent critique is incorporated. Three ordered heavy PRs preserve the submission and payment invariants from PR 1. No second payment mechanism, event store or speculative workflow. |

No constitutional exception is proposed.

## Project Structure

### Documentation (this feature)

```text
specs/002-order-to-kitchen-integrity/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── contracts/
│   ├── restaurant-orders.md
│   ├── kitchen.md
│   └── settlement-and-reporting.md
└── quickstart.md
```

`tasks.md` belongs to the subsequent `/speckit-tasks` step.

### Source Code (repository root)

Existing files are listed by responsibility. New files are identified explicitly.

| Area | Files and responsibilities |
| --- | --- |
| Schema and migration | `src/lib/db/schema.ts`, one new numbered SQL migration under `drizzle/`, `drizzle/meta/_journal.json`. Change the restaurant-to-kitchen relation. Add tenant-qualified constraints, quantity storage, retraction records and sale snapshots. |
| Migration and lifecycle tests | `src/lib/db/test-support/replay-migrations.ts`, `src/lib/db/__tests__/`, `src/__tests__/`. Add a test-only migration cutoff and transactional pending migration replay. Update `src/lib/billing/delete-tenant.ts` for cyclic references and retraction history. |
| Tenant and branch access | `src/lib/db/{tenant-context,with-auth-tenant}.ts`, `src/lib/branches/{scope,operations,inserts,staff,report-filter,scope-coverage}.ts`. Reuse the existing access model. Register new handlers and tables in the coverage checks. |
| Validation | `src/lib/validation/helpers.ts`, `src/lib/validation/schemas/{restaurant,sales}.ts`. Validate stable line identity, order version, affected quantity, targeted preparation changes, performers, reasons, settlement association and kitchen actions. |
| Bill calculation | New `src/lib/pos/restaurant-bill.ts`. Consolidate the duplicated `recalculateOrderTotals` implementations. Reuse `src/lib/money/`, `src/lib/pos/{cart-money,profile-rules}.ts`, `src/lib/utils/{money-values,tax-template,tax-recalculate,tax-template-resolver}.ts`. |
| Pricing and tax isolation | `src/lib/utils/tax-template-resolver.ts`, `src/lib/utils/tax-recalculate.ts`, `src/lib/pos/profile-rules.ts` and affected resolver callers, including `src/app/api/work-orders/[id]/{parts,services}/route.ts`. Pass tenant identity through the shared signatures. Keep unrelated calculation policies unchanged. |
| Performer shares | `src/lib/sales/performers.ts`, `src/lib/branches/staff.ts`, `src/components/pos/{types.ts,PerformerPicker.tsx}`. Reuse the existing share representation and validation. Store accepted shares on restaurant order lines. |
| Submission and correction | New `src/lib/pos/restaurant-kitchen.ts`. Transaction-bound submission, quantity allocation, retractions, acknowledgement, confirmed ticket progress and departure. |
| Restaurant APIs | `src/app/api/restaurant-orders/route.ts`, `[id]/route.ts`, `[id]/items/route.ts`, `[id]/items/[itemId]/route.ts`. New `[id]/send/route.ts`. Extend existing list and detail reads for all running bills. |
| Kitchen APIs | `src/app/api/kitchen-orders/route.ts`, `[id]/route.ts`, `[id]/items/[itemId]/route.ts`. New `retractions/route.ts` and `retractions/[id]/acknowledge/route.ts`. Extend the ticket PUT for bulk actions and bump. |
| Payment | `src/app/api/sales/route.ts`, `src/app/api/sales/[id]/route.ts`, `src/app/api/restaurant-orders/[id]/route.ts`, `src/lib/pos/open-shift.ts`. Integrate the shared send into both existing writers after rebasing on B9. |
| Retry and effects | `src/lib/idempotency/server.ts`, `src/lib/pos/checkout-intent.ts`, `src/lib/effects/scope.ts`, `src/lib/websocket/{broadcast,events,server}.ts`, `src/hooks/useRealtimeData.ts`. Extend the current attempt and subscription contracts. |
| POS | `src/app/c/[slug]/pos/page.tsx`, `src/components/pos/{CartPanel,TableSelector,OrderTypeSelector,ModifierPickerModal,POSPaymentModal,PendingAttemptDialog}.tsx`, `src/components/pos/types.ts`. New `src/components/pos/RunningBillsModal.tsx`. Persist changes and restore authorized bills. |
| Restaurant UI | `src/app/c/[slug]/restaurant/{orders,kitchen,waitstaff,deliveries}/page.tsx`, `src/components/restaurant/OrderDetailDrawer.tsx`, `src/components/modals/CancellationReasonModal.tsx`. Update affected callers together. Preserve delivery operations after payment. |
| Receipts | `printReceiptForSale` and its inline receipt HTML in `src/app/c/[slug]/pos/page.tsx`. Use accepted snapshots from the sale detail API. Preserve `quickPrint`. |
| Void reporting | New `src/lib/pos/restaurant-void-summary.ts`. Integrate with `src/app/api/pos-opening-entries/[id]/route.ts`, `[id]/close/route.ts`, `src/app/api/pos-daily-summary/route.ts`, `src/components/pos/ShiftCloseModal.tsx` and `src/app/c/[slug]/pos/daily-summary/page.tsx`. |
| Translations | Paired `messages/{ar,en}/{restaurant,pos,posCheckout,sales,common}.json` files as required by the existing namespaces. |
| Tests | Existing route, migration, idempotency, POS, restaurant and page test directories. Add focused suites under `src/app/api/__tests__/`, `src/lib/db/__tests__/`, `src/lib/pos/__tests__/` and the corresponding component directories. |

**Structure Decision**: Keep the current application and its financial writers. Reuse the kitchen tables for submissions. Share only the bill calculation, transaction-bound kitchen operations and void aggregate used by several current callers. The single new table supports withdrawal allocation, kitchen notices, acknowledgement and reporting.

## Integration sequence

1. **Establish the integration base.** Rebase on the payments lead's merged B9 writer before integrating either settlement path. Inspect its actual tender contract, transaction boundaries, opening locks and financial effects. Coordinate shared files with B8 and B10/B11.
2. **Prove the failures.** Record the pre-fix B1–B7 failures. Capture the KWD 4.750 versus 4.500 discrepancy before repairing the cart. Establish the existing financial effects of each writer.
3. **Prepare persistence and isolation.** Add the migration, scoped constraints and legacy baseline. Update lifecycle ordering, shared tax resolution, modifier joins and opening detail predicates.
4. **Make the order authoritative.** Save the order and first item together. Require confirmed server results for all restaurant mutations. Preserve ring-time prices, modifiers, notes, performer shares and applicable adjustments.
5. **Separate submission from editing.** Insert batches only for outstanding quantities. Allocate reductions and instruction replacements deterministically. Commit audit evidence with the change. Provide persistent retraction notices.
6. **Protect every settlement in PR 1.** Call the shared send inside both payment transactions. Apply Q1 departure and paid-state rules. Retract on cancellation. Add terminal guards, conditional table release and recovery against the original sale. Prevent detached restaurant checkout and generic Hold.
7. **Restore running bills.** Introduce the all-type picker and occupied-table reopening. Hydrate complete confirmed bills. Handle conflicts, response loss and already-paid recovery. Verify financial parity against the merged payments fix.
8. **Finish kitchen and receipt presentation.** Use confirmed preparation transitions and quantity-based progress. Display instructions and original service details. Preserve reprint snapshots and paid delivery progression.
9. **Report voids.** Use the actual voiding user's opening when available. Use the current daily-summary interval for every daily void. Preserve existing financial report permissions.
10. **Validate the complete service.** Run the [verification script](quickstart.md), four gates and heavy review for each slice.

### PR slicing

All three PRs are heavy. Each changes tenant data, financial integrity or both.

| PR | Scope | Required evidence |
| --- | --- | --- |
| 1 — B1–B3, submission and settlement integrity | Schema and migration. All-type first-line persistence. Pre-table orders and table claim. Stored prices and performers. Explicit batch send, quantity and instruction corrections, Q2 withdrawals and acknowledgement. Cancellation retractions. Shared atomic send in POS sales POST and drawer completion. Q1 paid visibility, bump and departure. Paid guards, original-sale recovery, conditional table release and Q10 detached-sale refusal. Hide Hold and prevent generic Recall from detaching a bill. | Red B1–B3 and applicable B4 tests. Two-tenant migration, pricing and operation tests. B3 money regression. Mixed-quantity replacement. Duplicate and concurrent submission. Both settlement entry points with failed-send rollback. Paid visibility, cancellation, delivery progression, stale changes and release races. |
| 2 — B4 and B7, handover and recovery | Complete the running-bills picker for all order types, occupied-table reopening, hydration, switching, stale-action recovery and linked-sale recovery UI. Restore adjustments and performer shares. Integrate command-specific attempt recovery, connected reconciliation and service snapshots. Verify the B9 financial parity fix. | Red B7 and remaining B4 scenarios. Two-device and two-bill recovery, pre-table reload, Hold and Recall refusal, pre-deployment pending sale recovery, price changes after ringing, B14 with WebSockets, both financial writers winning settlement races and the parity matrix. |
| 3 — B5 and B6, kitchen controls, receipts and void reports | Server-side All Ready and checked Mark Served. Individual transition feedback, partial outcomes, quantity progress and final kitchen presentation. Original receipt and reprint. Shift-close and daily void summaries. Final responsive and realtime integration. | Red B5 and B6 tests. Transition and partial-failure matrix. Dropped broadcasts, rapid batches and disconnected recovery. Snapshot and escaping tests. Exact void counts and values, shift audience, unassigned voids and Q9 day boundaries. All eight UI combinations and SC-001–014. |

PR 1 unconditionally includes the shared automatic send in both existing settlement writers, Q1 kitchen visibility, cancellation retractions, paid guards and failed-send rollback tests. It cannot ship a held-item path that accepts payment without submitting outstanding quantities.

PR 2 is gated on the payments lead's drawer-completion parity fix and a passing comparison of both financial writers. Preserve the stock and GL changes delivered by payments. Do not reproduce them in station 5.0.

Keep each PR independently safe. Do not introduce a release flag or a temporary settlement mechanism.

### Dependencies

| Dependency | Ownership and boundary |
| --- | --- |
| Station 1.10, PR #104 (1.10) | Reuse its server reservation, branch-aware replay, request hashing, pending attempt storage and sale association. |
| B9 and the drawer stock/GL parity defect | Payments lead. Integrate the actual merged writer. PR 2 requires the parity fix and comparison test. |
| Linked-sale tip recovery | Payments lead. Existing recovery can derive the wrong tip with inclusive tax or loyalty redemption. Preserve the existing financial path and its accepted inputs. Add no competing reconstruction formula. |
| Floating-point header discount allocation and sale-schema `Number` coercion | Payments lead. Keep these existing defects out of station 5.0. Use exact money for new restaurant calculations and comparisons. Do not extend the current precision loss. |
| Delivery fee arithmetic | Payments lead, separate ticket under Q6. Preserve today's storage and calculation behaviour. |
| B8 | Payments lead. Keep open-bill shift-close policy independent of void reporting. |
| B10 and B11 | UI lead. Coordinate the shared cart and controls. Changed screens remain subject to responsive acceptance. |
| Branch-scoped table directory | Separate platform ticket. Preserve the station 1.9b company-screen decision. Scoped bill recovery uses restaurant-order data. |
| Station 2.7 | Move the daily summary and its void section to tenant-time day membership together. Q9 preserves the existing server-time boundary until then. |

### Delivery gates

Follow [PIPELINE.md](../../docs/pospay/PIPELINE.md) and Constitution VII.

- The independent plan critique has informed this revision. Follow with `/speckit-tasks`, `/speckit-analyze` and `/speckit-implement`.
- The lead supplies focused briefs, reviews the diff, runs gates and commits. Implementers never commit or push.
- Use the current pipeline routing for implementation and independent test authorship. The reviewer must be outside the implementation model family.
- Run `npx tsc --noEmit --incremental false -p .`, `npx eslint .` with zero errors, `npm run validate:migrations` and `npx jest --ci` before review.
- Review each heavy PR with Codex sol in read-only mode, followed by the constitutional M4 debate. Use at most three local rounds. A fourth needs owner approval.
- The PM requests GitHub Codex review, assigns migration numbers and merges after findings and CI are resolved.
- Ops retains the read-only container, migration, log, `/api/health` and `/login` checks after merge.

## Functional traceability

| Requirement | Implementation and verification |
| --- | --- |
| FR-001 | POS first addition and restaurant-order POST persist one non-empty order for each service type. |
| FR-002 | POS handlers, `OrderDetailDrawer` and item routes return confirmed state or a visible failure. |
| FR-003 | `handleTableSelect` and order PUT attach the existing pre-table bill without copying lines. |
| FR-004 | Restaurant validation, close, send and both payment paths require a dine-in table. Delivery details remain optional. |
| FR-005 | `OrderTypeSelector` and order PUT retain lines and release an inapplicable table before the first send. |
| FR-006 | First-line transaction, table pointer, parent locks and uniqueness prevent abandoned occupancy and duplicate running bills. |
| FR-007 | `CartPanel`, `OrderDetailDrawer` and the order projection expose sent and unsent quantities. |
| FR-008 | `handleSendToKitchen` calls the send route for all service types. |
| FR-009 | `restaurant-kitchen.ts` creates one batch containing all outstanding quantities. |
| FR-010 | Deferred `logAndBroadcast`, immediate identity consumption and persisted batch reconciliation identify each submission once. |
| FR-011 | Multiple `kitchen_orders` records preserve independent identity and preparation history. |
| FR-012 | The transaction rolls back the complete batch on failure. The client validates the response before reporting success. |
| FR-013 | `checkout-intent.ts`, `runIdempotentWrite` and parent locking prevent duplicate submissions. |
| FR-014 | The empty-send response completes the intent without a kitchen row or submission event. |
| FR-015 | Item PUT and DELETE change unsent units without an audit withdrawal. |
| FR-016 | Quantity increases preserve existing allocations and add unsent units. |
| FR-017 | Reduction consumes held units first, then the newest submitted allocations. |
| FR-018 | Withdrawal records identify the original order, batch, line, preparation instructions and quantity. |
| FR-019 | Instruction changes specify `affectedQuantity` and the affected sent quantity. Preserve the original line and split out the replacement. |
| FR-020 | Kitchen reads and acknowledges outstanding notices independently of active preparation. |
| FR-021 | Correction reservations, order locking and immutable allocation records prevent repeated withdrawals. |
| FR-022 | `manageRestaurantOrders`, the active `sales_order` reason list, paid guards and transaction audit enforce Q2. |
| FR-022a | `restaurant-void-summary.ts`, opening detail, close and daily summary implement Q4, Q5 and Q9. |
| FR-023 | Removing the final billable quantity ends the bill and conditionally releases the table without a sale. |
| FR-024 | New kitchen lines start pending. The item route enforces the existing preparation sequence. |
| FR-025 | `validItemTransitions` protects terminal states. Withdrawals preserve served history. |
| FR-026 | Server-side ticket PUT advances pending and preparing lines through permitted transitions. |
| FR-027 | Kitchen actions inspect HTTP status, response validity and per-line outcomes. |
| FR-028 | Bulk responses contain confirmed statuses. Retry only remaining eligible work. |
| FR-029 | Kitchen list and detail calculate progress from remaining quantities and confirmed statuses. |
| FR-030 | Active queries exclude empty, fully retracted, departed and fully served tickets. Legacy queries also check the parent state. |
| FR-031 | Both writers call the transaction-bound send before recording payment. Q1 rollback tests are mandatory in PR 1. |
| FR-032 | Sale association, `left_screen_at` and the automatic batch identity implement paid visibility. |
| FR-033 | An unpaid close preserves kitchen work and creates no payment. |
| FR-034 | Cancellation retracts all remaining sent quantities in the same transaction. |
| FR-035 | Table release requires matching tenant, table and current order pointer. |
| FR-036 | Existing sale association, reservation, order lock and completion guards preserve one financial and stock effect. |
| FR-037 | `runPostSaleSteps`, scoped order detail and linked completion recover an already paid bill. |
| FR-038 | Terminal and paid guards reject bill mutations. A separate validated delivery progression preserves operational updates. |
| FR-039 | Company-authorized table selection and scoped running-order lookup open existing bills. |
| FR-040 | Order detail restores stable lines, performers, customer, assigned server, prices, instructions, adjustments and totals. |
| FR-041 | Existing cart and payment modal operate on the restored order ID and version. |
| FR-041a | `RunningBillsModal`, `CartPanel`, POS hold handlers and sales POST implement all-type recovery, hidden Hold and mandatory restaurant association. |
| FR-042 | Explicit cart switching, pending-attempt checks and table ownership prevent accidental merging and loss. |
| FR-043 | Exact `expectedUpdatedAt`, monotonic versions and conflict reload prevent silent overwrites. |
| FR-044 | Authorized deferred effects refresh order, kitchen, notice and table projections. |
| FR-045 | POS and kitchen reconcile persisted identities on reconnect and every 15 seconds while connected. |
| FR-046 | Kitchen card header shows order number, type, batch, optional table and assigned server. |
| FR-047 | Kitchen lines retain distinct modifiers, notes, quantities and preparation status. |
| FR-048 | `printReceiptForSale` renders accepted line snapshots and service information. |
| FR-049 | Sale and sale-item snapshots preserve reprints after menu, table or server changes. |
| FR-050 | Existing receipt tender, tax, discount, total and change rendering remains intact. |
| FR-050a | Ring-time price validation happens only on add or an applicable change. Both settlement paths use stored prices. |
| FR-051 | `restaurant-bill.ts` recalculates the accepted bill after each financial change. |
| FR-052 | Existing exact money helpers calculate new amounts and void values using half-up rounding. Q8 governs pre-existing payment defects. |
| FR-053 | The confirmed bill projection feeds cart, order, financial validation, recipe quantities and receipt. |
| FR-054 | Both settlement paths check the complete accepted line set and applicable amounts under lock. |
| FR-055 | Existing payment, profile, open-shift, tender and B9 checks remain authoritative. |
| FR-056 | Tenant-qualified keys, parent joins, RLS and migration tests establish ownership. |
| FR-057 | Explicit tenant filters, scoped references, tax and modifier joins, opening detail and authorized event delivery protect each operation. |
| FR-058 | List, detail, replay, receipt, report and realtime isolation tests establish non-disclosure. |
| FR-059 | Paired Arabic and English messages cover new controls, notices, failures, report labels and receipts. |
| FR-060 | Browser tests cover page overflow and target dimensions at all four widths. |
| FR-061 | Orders and report tables retain all columns in internally scrolling phone containers. |
| FR-062 | Existing tenant display formatting, Gregorian dates, Latin digits and directional isolation apply throughout. Q9 preserves daily membership rules. |

## Risks

| Risk | Control |
| --- | --- |
| A held bill reaches payment without submission | Both existing writers call the shared send unconditionally in PR 1. Inject failure before any financial write. |
| Generic Hold or Recall detaches a restaurant cart | Hide Hold, guard handlers, replace Recall with scoped running bills and refuse unassociated restaurant POS sales on the server. |
| A changed menu silently changes the guest's price | Store validated ring-time prices. Compare against the locked bill on payment. Exercise changed prices and inactive modifiers. |
| Different financial effects between the two payment writers | Require the payments-owned parity fix and comparison matrix before PR 2. |
| Legacy kitchen rows give a false history | Retain nullable submitted quantities and a documented legacy baseline. Filter legacy visibility through order status. Reject ambiguous ancestry. |
| One portion of a mixed line cannot be identified | Require explicit affected and sent quantities for instruction changes. Split accepted identities deterministically. |
| A retry overwrites another bill's pending action | Scope restaurant attempts by bill and serialize conflicting commands. Validate each command's successful response shape. |
| A late completion frees a reused table | Update only when `current_order_id` still matches. |
| A scoped user discovers another branch's work | Preserve company-screen table access and qualify every scoped parent, child, report and realtime query. |
| A missed broadcast leaves a healthy connection stale | Consume creation identities before debounce. Reconcile persisted submissions every 15 seconds and on reconnect. |
| A withdrawal spans several batches or shifts | Group by correction and order line. Stamp the actual actor's opening once. Sum exact allocation values. |
| A paid-order guard blocks delivery dispatch | Permit only validated operational progression on delivery orders. Reject mixed financial updates. |
| A migration or tenant deletion breaks foreign keys | Replay pending migrations in one outer transaction. Clear tenant-owned cyclic pointers before deleting referenced rows. |

## Decisions after the draft

The following decisions were settled by the PM on 2026-12-12 and recorded in [spec.md](spec.md#clarifications).

1. **Void value and count (Q4).** One count per affected order line per correction. The value is the removed quantity times the modifier-inclusive unit price before header discount and tax. Use `@/lib/money`, three decimals and half-up rounding per line.
2. **Shift and day (Q5 and Q9).** Store the voiding user's open shift at void time on the retraction only. The reference is nullable. Shift close groups withdrawals recorded against that shift by user. The daily summary includes every withdrawal using the same server-time day boundary as the existing daily report. A withdrawal without an opening appears only in the daily report. Station 2.7 moves both sections to tenant time together.
3. **Delivery fee (Q6).** Preserve today's behaviour. The separate arithmetic ticket belongs to payments.
4. **Accepted prices (Q7).** Store unit and modifier prices when a line is rung or changed. Settlement charges those accepted prices. Menu and selection checks happen during entry or an applicable edit.
5. **Financial ownership (Q8).** Payments owns drawer product-stock and GL parity, linked-sale tip recovery and existing floating-point discount and sale-schema defects. The parity fix joins B9. PR 2 requires its comparison test.
6. **Restaurant Hold and Recall (Q10).** Hide Hold while an order is attached. Use the saved restaurant bill and all-type running-bills picker. Refuse an applicable restaurant POS sale without its restaurant order.

Q1–Q3 and the accepted defaults remain unchanged. No product question remains open.

## Complexity Tracking

No constitutional deviations are requested. No exception rows are required.

This read-only revision changes no files or Git state. Implementation gates have not been run.
