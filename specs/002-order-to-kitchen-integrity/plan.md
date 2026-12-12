# Implementation Plan: Order-to-kitchen integrity (station 5.0)

**Branch**: `spec/5-0-order-to-kitchen` | **Date**: 2026-12-12 | **Spec**: [Feature specification](spec.md)

**Input**: Feature specification from `/specs/002-order-to-kitchen-integrity/spec.md`

## Summary

Make the persisted restaurant order the source of truth for the restaurant POS and Orders drawer. Save items before sending them. Create one `kitchen_orders` row for each explicit or automatic submission. Record the submitted quantity against each kitchen line. Preserve earlier submissions when the bill changes.

Retract sent quantities in their original batches. Keep an immutable financial and operational record of each retraction. Show the kitchen an acknowledgement action independently of active preparation work.

Use the existing sale transaction to send outstanding quantities before recording payment. Preserve linked-sale recovery through `runPostSaleSteps`. Derive payment from the sale link. Give kitchen tickets a separate departure timestamp so that settlement never invents a preparation status.

The [dated clarifications](spec.md#clarifications) govern settlement, void authority, table selection and the accepted defaults. This station covers B1–B7 of the [restaurant readiness walkthrough](../../docs/pospay/RESTAURANT_PILOT_READINESS.md).

## Technical Context

| Area | Design |
| --- | --- |
| Language/Version | TypeScript 5, Next.js 16 App Router, React 19, Node.js |
| Primary Dependencies | Drizzle ORM, Zod, NextAuth, `@/lib/money`, existing POS profile and tax helpers, station 1.10 idempotency, next-intl, ui-sdk, existing WebSocket and SSE delivery |
| Storage | PostgreSQL 18. Extend restaurant orders, kitchen tickets, kitchen lines, sales and sale items. Add one tenant-scoped retraction table. |
| Testing | Jest, PGlite with migrations and tenant roles, React Testing Library, browser checks against a throwaway local PostgreSQL instance |
| Target Platform | Existing online POS, Orders drawer, kitchen display, shift close and daily summary in phone, tablet and desktop browsers |
| Project Type | Existing Next.js application and custom `server.ts` |
| Performance Goals | Confirmed kitchen submissions and retractions visible within 2 seconds on connected devices. One submission notification per accepted batch. Group ticket, quantity and report reads without a query per line. |
| Constraints | GCC currencies, KWD default, exact decimal text at boundaries, bigint minor units for calculation, half-up rounding per line. Existing permissions, branch access, shift controls and accounting rules. |
| Scale/Scope | 60-order dinner service, at least 100 submissions, 30 corrections, 20 handovers, 20 conflicting operations and the remaining SC-001–014 acceptance runs. Three heavy PRs. |

## Constitution Check

Checked before research and again against the proposed design. PASS describes the design obligation. Implementation evidence is still required.

| Principle | Before research | After design |
| --- | --- | --- |
| I. Tenant isolation | PASS. Require tenant transactions, explicit predicates, validated references and branch scope. | PASS. Lock the scoped parent order before child writes. Derive the branch of tickets and notices from it. Validate replay, sale, table, staff and report access. Add two-tenant PGlite coverage for every persistence change. |
| II. Money correctness | PASS. Preserve invoice, tender, shift, stock and GL behaviour. Reproduce B3's incorrect amount. | PASS. Compute billable totals once with exact money. Check the complete confirmed bill at settlement. Send and payment share a transaction. Retractions have no independent cash or GL effect. Resolve the reporting and delivery questions below before implementing the affected calculations. |
| III. Test-backed delivery | PASS. Reproduce B1–B7 before fixing them. | PASS. [Quickstart](quickstart.md) specifies route, migration, arithmetic, component, failure, race and browser checks. Run all four gates before review. |
| IV. Migration discipline | PASS. The PM owns migration numbering and merge order. | PASS. One coordinated migration, next free number, assigned by the PM. Transaction-compatible, journalled and replay-tested. Declare the bounded data change. No production cleanup. |
| V. Arabic-first, responsive UI | PASS. Use ui-sdk and paired translations. | PASS. Preserve component exports and existing props. Check Arabic and English at 390, 820, 1024 and 1440 px. Keep phone tables intact. Require 44 × 44 px targets below 1024 px. |
| VI. Production and secret safety | PASS. Read-only planning. | PASS. Local disposable fixtures only. No credentials, production writes, deployment changes or cleanup. Future pushes use `pospay` only. Ops retains the post-merge read-only check. |
| VII. Spec-driven delivery | PASS. The approved stories and dated PM answers define station 5.0. | PASS for the proposed architecture and slicing. Retain the clarification gate for the decisions below. Record answers in the spec before final plan approval and task generation. Use the heavy review pipeline on each PR. |

No constitutional exception is proposed. The unresolved product decisions are approval gates. They are not permission to implement an assumed policy.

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
| Schema | `src/lib/db/schema.ts`, one new numbered SQL migration under `drizzle/`, `drizzle/meta/_journal.json`. Update the Drizzle restaurant-to-kitchen relation, constraints, indexes and tenant lifecycle ordering in `src/lib/billing/delete-tenant.ts`. |
| Scope | `src/lib/db/{tenant-context,with-auth-tenant}.ts`, `src/lib/branches/{scope,operations,inserts,staff,report-filter,scope-coverage}.ts`. Reuse their contracts. Register new handlers and the new table in the relevant coverage checks. |
| Validation | `src/lib/validation/helpers.ts`, `src/lib/validation/schemas/{restaurant,sales}.ts`. Validate order versions, line identity, exact monetary inputs, reasons and kitchen actions. |
| Order calculations | New `src/lib/pos/restaurant-bill.ts`. Consolidate the duplicated `recalculateOrderTotals` implementations. Reuse `src/lib/pos/{cart-money,profile-rules}.ts`, `src/lib/money/`, `src/lib/utils/{money-values,tax-template,tax-recalculate}.ts`. |
| Submission and corrections | New `src/lib/pos/restaurant-kitchen.ts`. Transaction-bound batch creation, outstanding quantities, retraction allocation, terminal work and ticket visibility. Called by order, kitchen and settlement routes. |
| Restaurant APIs | `src/app/api/restaurant-orders/route.ts`, `[id]/route.ts`, `[id]/items/route.ts`, `[id]/items/[itemId]/route.ts`. New `[id]/send/route.ts`. |
| Kitchen APIs | `src/app/api/kitchen-orders/route.ts`, `[id]/route.ts`, `[id]/items/[itemId]/route.ts`. New `src/app/api/kitchen-orders/retractions/route.ts` and `retractions/[id]/acknowledge/route.ts`. Use the existing ticket PUT for bulk actions and bump. |
| Payment | `src/app/api/sales/route.ts`, `src/app/api/sales/[id]/route.ts`, `src/app/api/restaurant-orders/[id]/route.ts`, `src/lib/pos/open-shift.ts`. Preserve the payments lead's B9 integration. |
| Retry and effects | `src/lib/idempotency/server.ts`, `src/lib/pos/checkout-intent.ts`, `src/lib/effects/scope.ts`, `src/lib/websocket/{broadcast,events,server}.ts`, `src/hooks/useRealtimeData.ts`. Extend existing consumers and retry types where required. |
| POS | `src/app/c/[slug]/pos/page.tsx`, `src/components/pos/{CartPanel,TableSelector,OrderTypeSelector,ModifierPickerModal,POSPaymentModal,PendingAttemptDialog}.tsx`, `src/components/pos/types.ts`. Persist mutations, restore a bill and recover uncertain actions. |
| Orders and kitchen | `src/app/c/[slug]/restaurant/{orders,kitchen}/page.tsx`, `src/components/restaurant/OrderDetailDrawer.tsx`, `src/components/modals/CancellationReasonModal.tsx`. Update affected callers in `restaurant/waitstaff/page.tsx` and `restaurant/deliveries/page.tsx` to preserve their existing operations. |
| Receipts | `printReceiptForSale` and its inline receipt HTML in `src/app/c/[slug]/pos/page.tsx`. Read accepted snapshots through the sale detail API. Preserve `quickPrint`. |
| Void reporting | New `src/lib/pos/restaurant-void-summary.ts`. Integrate with `src/app/api/pos-opening-entries/[id]/route.ts`, `[id]/close/route.ts`, `src/app/api/pos-daily-summary/route.ts`, `src/components/pos/ShiftCloseModal.tsx` and `src/app/c/[slug]/pos/daily-summary/page.tsx`. |
| Translations | Paired `messages/{ar,en}/{restaurant,pos,posCheckout,sales,common}.json` files as required by the existing namespaces. |
| Tests | `src/app/api/__tests__/`, `src/lib/db/__tests__/`, `src/lib/pos/__tests__/`, `src/lib/idempotency/__tests__/`, `src/components/pos/__tests__/`, `src/components/restaurant/__tests__/`, tenant POS and kitchen page test directories. Reuse `src/lib/db/test-support/`. |

**Structure Decision**: Keep the existing application, restaurant routes, sale writer, shift summaries and realtime infrastructure. Share only calculations and transaction-bound operations with several present callers. Use the existing kitchen tables for batches. The new retraction table serves the kitchen notices, acknowledgement, audit and two reports.

## Integration sequence

1. **Establish the integration base.** Rebase the implementation on the payments lead's merged B9 change before integrating either settlement entry point. Inspect its tender request, branch checks, payment writer and existing tests. Preserve them. Coordinate shared files with B8 and the UI lead's B10/B11 work.
2. **Prove the failures.** Capture B1–B7 against the pre-fix source. Use PGlite for route and database failures. Use component tests for cart wiring, disabled occupied tables, missing instructions and false success. Keep exact records of the red assertions.
3. **Make the order authoritative.** Persist the first line and order atomically. Claim a table only for a non-empty bill. Move all restaurant mutations behind order locks, version checks, server pricing and station 1.10 retry protection.
4. **Separate sending from saving.** Create ticket rows only when outstanding quantities exist. Allocate retractions to the newest applicable submissions. Commit audit records with the correction. Publish after commit.
5. **Restore and settle.** Hydrate the POS from the scoped order. Validate every line and applicable adjustment. Send outstanding items inside the transaction that creates the sale. Preserve linked-sale recovery and terminal guards.
6. **Finish kitchen and receipt presentation.** Use confirmed kitchen quantities and transitions. Distinguish retractions from active work. Show the paid state, assigned server and line instructions. Read immutable receipt details.
7. **Reconcile void reports.** Group audit facts by actor using the approved value and attribution rules. Reconcile shift preview, final close and daily summary.
8. **Validate the full service.** Run the [verification script](quickstart.md), all four gates and heavy review. Record the findings and actual results by PR.

### PR slicing

All three PRs are heavy. Each touches tenant data, financial correctness or both.

| PR | Scope | Required evidence |
| --- | --- | --- |
| 1 — B1–B3, order persistence and submission | Schema and migration. First-line save for all three types. Pre-table entry, type changes and table claim. Server totals. Held quantities, batch send, corrections, retraction audit, kitchen notice and acknowledgement. POS and drawer mutation wiring. Protect existing payment entry points from inconsistent bills. | Red B1–B3 tests. Two-tenant migration, order, ticket and notice tests. KWD 4.750 to 4.500 regression. Lost responses, concurrent send, mixed quantities, newest-first allocation, modifier replacement, final removal and table races. |
| 2 — B4 and B7, settlement and handover | Reopen running orders. Restore confirmed adjustments and preparation details. Shared settlement send, linked-sale recovery, cancellation retractions, conditional table release and paid-ticket lifecycle. Rebase on B9. Write sale snapshots. | Red B4 and B7 tests. Both settlement paths, Q1 rollback, repeated payment and completion, post-payment refusal, mixed tenders, stock and GL assertions, two-device races, scoped recovery and B14. |
| 3 — B5 and B6, kitchen controls, receipts and reports | Server-side All Ready, checked individual and bulk results, explicit bump, progress, service details and modifiers. Original receipt and reprint. Shift-close and daily void summaries. Final responsive and realtime integration. | Red B5 and B6 tests. Transition matrix, partial failure, acknowledgement persistence, receipt snapshot and escaping tests, two-user report reconciliation, eight UI combinations, SC-001–014 rehearsal. |

Keep the slices dependent in that order. PR 1 must not introduce a live checkout path that charges a newly held order without sending it. Coordinate the deployment boundary with the PM. Where PR 1 must operate independently, include the minimum shared atomic send call in both existing settlement writers with its failed-send regression. PR 2 completes the lifecycle and recovery work. Do not introduce a release flag or a temporary second settlement implementation.

### Delivery gates

Follow [PIPELINE.md](../../docs/pospay/PIPELINE.md) and Constitution VII.

- Complete the independent plan critique and record the outstanding decisions before `/speckit-tasks`, `/speckit-analyze` and `/speckit-implement`.
- The lead supplies focused briefs, reviews the diff, runs gates and commits. Implementers do not commit or push.
- Use the current pipeline routing for implementation and independent test authorship. Keep the reviewer outside the implementation model family.
- Run `npx tsc --noEmit --incremental false -p .`, `npx eslint .` with zero errors, `npm run validate:migrations` and `npx jest --ci` before review.
- Review each heavy PR with Codex sol in read-only mode, then the constitutional M4 debate. Use at most three local rounds. A fourth needs owner approval. The PM requests GitHub Codex review and merges after findings and CI are resolved.
- The PM assigns migration numbers in merge order. Ops retains the read-only container, migration, log, `/api/health` and `/login` checks after merge.

## Functional traceability

| Requirement | Implementation and verification |
| --- | --- |
| FR-001 | POS first addition and restaurant order POST persist a non-empty bill for each type. |
| FR-002 | POS mutation handlers, `OrderDetailDrawer` and item routes return a confirmed bill or visible failure. |
| FR-003 | `handleTableSelect` and order PUT attach the existing pre-table bill without copying its lines. |
| FR-004 | Restaurant validation, send handler and both payment paths enforce the dine-in table requirement. Delivery details remain optional. |
| FR-005 | `OrderTypeSelector` and order PUT preserve line identity and release an inapplicable table before the first send. |
| FR-006 | `TableSelector`, first-line transaction and table ownership checks prevent abandoned occupancy and duplicate bills. |
| FR-007 | `CartPanel`, `OrderDetailDrawer` and the order read model expose sent and unsent quantities. |
| FR-008 | `handleSendToKitchen` calls the send route for all order types. |
| FR-009 | `restaurant-kitchen.ts` inserts one batch containing every outstanding quantity. |
| FR-010 | Deferred `logAndBroadcast` publishes one batch creation. Scoped batch detail supplies its submitted lines. |
| FR-011 | Multiple `kitchen_orders` rows retain independent identities and statuses. |
| FR-012 | The send transaction rolls back all lines together. The client validates the response before reporting success. |
| FR-013 | `checkout-intent.ts`, `runIdempotentWrite` and the order lock prevent duplicate submission. |
| FR-014 | The send operation returns an explicit empty result without ticket or event. |
| FR-015 | Item PUT and DELETE change unsent units without retraction. |
| FR-016 | Increasing the billable quantity leaves existing kitchen allocations intact. |
| FR-017 | `restaurant-kitchen.ts` consumes unsent units first and retracts remaining units newest first. |
| FR-018 | The retraction record identifies the original kitchen line, instructions, order and batch. |
| FR-019 | Instruction edits retain the original line history and create an unsent replacement. |
| FR-020 | The kitchen page reads outstanding notices separately and acknowledges them independently. |
| FR-021 | Correction reservations, the order lock and the immutable retraction record prevent repeated withdrawal. |
| FR-022 | `requirePermission`, the existing `sales_order` reason list, paid guard and transaction audit enforce Q2. |
| FR-022a | `restaurant-void-summary.ts`, opening detail, close response and daily summary group count and value by user. |
| FR-023 | Final-line removal ends the bill and conditionally releases its table. No sale writer runs. |
| FR-024 | New kitchen lines start pending. The kitchen item route enforces the transition sequence. |
| FR-025 | `validItemTransitions` protects terminal states. Retractions retain served history. |
| FR-026 | Ticket PUT advances pending and preparing lines through the permitted transitions. |
| FR-027 | Kitchen handlers inspect HTTP and per-line outcomes. |
| FR-028 | Ticket PUT returns confirmed statuses. The page reloads and retries only eligible lines. |
| FR-029 | Kitchen list and detail derive progress from remaining quantities and statuses. |
| FR-030 | Active kitchen queries exclude empty, fully retracted, departed and fully served tickets. |
| FR-031 | Sales POST and drawer completion call the same transaction-bound send operation before payment. |
| FR-032 | `kitchen_orders.left_screen_at`, sale linkage and the settlement-created batch identity implement Q1. |
| FR-033 | Order PUT keeps unpaid close independent of payment and kitchen departure. |
| FR-034 | Cancellation uses the same retraction operation for every outstanding sent unit. |
| FR-035 | Table release checks `current_order_id` against the ending order. |
| FR-036 | Existing sale linkage, order lock, idempotency and completion guards prevent repeated financial or stock effects. |
| FR-037 | `runPostSaleSteps`, order GET and linked-only completion recover an already paid bill. |
| FR-038 | Parent status and sale guards cover all order mutations and sends. |
| FR-039 | `TableSelector` and scoped running-order lookup open the existing bill. |
| FR-040 | Order detail and POS hydration restore the complete accepted bill. |
| FR-041 | Existing cart and payment modal work against the restored order ID and version. |
| FR-042 | POS switch confirmation preserves unrelated carts. The table lock prevents a second bill. |
| FR-043 | Required `expectedUpdatedAt`, monotonic updates and conflict reload prevent lost edits. |
| FR-044 | Deferred restaurant, kitchen and table events refresh subscribed authorized clients. |
| FR-045 | `useRealtimeData` consumers refetch authoritative state on reconnect before enabling stale work. |
| FR-046 | Kitchen card header shows order number, type, batch, optional table and assigned server. |
| FR-047 | Kitchen line rendering preserves distinct modifiers, notes, quantities and statuses. |
| FR-048 | `printReceiptForSale` renders sale line snapshots and optional service details. |
| FR-049 | Sale header and item snapshots survive menu, table and staff changes. |
| FR-050 | Existing receipt totals, tax, discount, tender and change rendering remain intact. |
| FR-051 | `restaurant-bill.ts` recomputes the bill after every confirmed financial change. |
| FR-052 | `@/lib/money` and exact tax calculations enforce precision and per-line rounding. |
| FR-053 | Shared bill projection feeds POS, order, sale, ingredients and receipt. |
| FR-054 | Both settlement paths validate stable line IDs, contents, quantities, prices, adjustments and totals under lock. |
| FR-055 | Existing sale, open-shift and B9 tender checks remain authoritative. |
| FR-056 | Schema tenant keys, parent joins, RLS and migration tests enforce ownership. |
| FR-057 | Route guards, branch helpers, reference validation and event authorization protect each action. |
| FR-058 | Scoped list, detail, replay, receipt and subscription tests prove non-disclosure. |
| FR-059 | Paired Arabic and English namespaces cover controls, reasons, failures, notices and receipts. |
| FR-060 | Browser matrix checks overflow and target dimensions on all changed screens. |
| FR-061 | Orders and report tables retain columns and scroll inside their containers on phones. |
| FR-062 | Existing tenant formatters, Gregorian dates, Latin digits and directional isolation apply throughout. |

## Risks

| Risk | Control |
| --- | --- |
| Old kitchen rows have no submitted quantity | Backfill only provable existing associations. Reject ambiguous migration fixtures. Require a separate owner decision for cleanup. |
| Old clients still create empty orders or update kitchen status through the restaurant item route | Update the known callers together. Refuse writes that bypass the new invariants. Preserve existing read shapes where practical. |
| A sale succeeds after a separate send request fails | Use one database transaction and the existing sale reservation. Never call the send HTTP route from a payment writer. |
| Two requests see the same outstanding quantity | Lock the parent order first. Compute outstanding quantities inside the lock. |
| A late completion releases a reused table | Compare tenant, table and `current_order_id` in the release update. |
| A kitchen preparation update overwrites a terminal line | Lock affected rows in stable order. Apply only allowed transitions. Recheck remaining quantity. |
| A scoped client receives another branch's order through an event or table lookup | Keep existing company-screen restrictions. Authorize the order-backed projection and subscriptions separately. |
| A response is lost after commit | Reuse the original station 1.10 key and body. Recover by confirmed order or sale ID. |
| A modifier is charged twice or a tax difference is hidden by tolerance | Use the accepted unit price and exact server calculations. Check every line and adjustment. |
| A void is counted twice because it spans batches | Group allocations by the logical correction and order line. Preserve the exact audited allocation sum. |
| WebSocket delivery fails after commit | Reconcile by batch ID and server state on reconnect. Do not repeat the write to repair a missed notification. |
| Partial delivery of dependent PRs leaves a payment gap | Coordinate PR 1 and PR 2 as described above. Require the failed-send test before exposing the new held-order payment path. |

## Open questions

The PM's Q1–Q3 and accepted defaults are settled. The following details need decisions before the affected behaviour is implemented.

1. **Void value and count.** The specification requires count and value per user. It does not define whether value means the removed quantity at its accepted modifier-inclusive unit price, or the guest's net charge after allocated discount and tax. It also does not define whether count means units or void actions. Recommend one count per affected order line per correction, with the modifier-inclusive value before header discount and tax. A cancellation can affect several lines. A correction spanning several batches still counts once for that line.
2. **Shift attribution and day boundary.** `restaurant_orders` currently has no shift stamp. An authorized waiter can correct another cashier's bill. An unpaid order can outlive its original shift. Recommend attributing the void to the bill's validated open service shift when available, preserving the actual actor separately. Define the rule for a closed original shift, overlapping shifts and a permitted void without an open shift. Confirm whether the daily audit follows the event's tenant-local day or the closing day used by the existing daily summary. No new payment or shift prerequisite for Q2 is assumed.
3. **Delivery fee arithmetic.** The order routes store `delivery_fee`, while the existing order recalculation and drawer completion paths omit it from their arithmetic. The POS has no corresponding fee input in its checkout body. Confirm the existing intended financial treatment of a nonzero fee, including tax and discount treatment. Preserve the observed behaviour until the decision is recorded. Do not introduce a new service-charge policy.

Record the answers in [spec.md](spec.md) with their date and decision authority. Route product and money choices through the PM's owner decision process. Technical implementation choices remain with the PM.

## Complexity Tracking

No constitutional deviations are requested. No exception rows are required.

This read-only plan draft creates no files, changes no Git state and runs no implementation gates.
