# Implementation Plan: Order-to-kitchen integrity (station 5.0)

**Branch**: `spec/5-0-order-to-kitchen` | **Date**: 2026-12-12 | **Spec**: [Feature specification](spec.md)

**Input**: Feature specification from `/specs/002-order-to-kitchen-integrity/spec.md`

## Summary

Make the persisted restaurant order the source of truth for the restaurant POS and Orders drawer. Save confirmed items before sending them. Create one kitchen batch for each successful submission. Preserve earlier batches and their preparation progress.

Retain accepted prices, modifiers, notes and performer shares. Retract submitted quantities against their original kitchen allocations. Record the responsible user, time, reason, quantity, value and applicable opening. Keep withdrawal notices visible until acknowledged.

Calculate restaurant sale lines, header-discount allocations and taxes on the server using exact money. Send outstanding quantities inside both existing settlement transactions before recording payment.

Derive payment from the verified sale association. Preserve linked-sale recovery through `runPostSaleSteps`. Separate kitchen departure from preparation status. Release the table when the order completes or is cancelled.

Provide a scoped running-bills picker for every restaurant order type. Prevent generic Hold and Recall from detaching restaurant orders. Reconcile persisted kitchen batches during connected operation and after reconnect.

The [dated clarifications](spec.md#clarifications) govern these decisions. This station addresses B1–B7 of the [restaurant readiness walkthrough](../../docs/pospay/RESTAURANT_PILOT_READINESS.md).

## Technical Context

| Area | Design |
|---|---|
| Language/Version | TypeScript 5, Next.js 16 App Router, React 19, Node.js |
| Primary Dependencies | Drizzle ORM, Zod, NextAuth, `@/lib/money`, existing POS profile and tax helpers, station 1.10 idempotency, next-intl, ui-sdk, WebSocket and SSE infrastructure |
| Storage | PostgreSQL 18. Extend restaurant orders and items, kitchen orders and items, sales and sale items. Add one tenant-scoped retraction table. Reuse the existing activity log for price changes. |
| Testing | Jest, PGlite with real migrations and restricted tenant roles, React Testing Library and browser verification against disposable local PostgreSQL |
| Target Platform | Existing online POS, Orders drawer, kitchen display, delivery operations, shift close and daily summary |
| Project Type | Existing Next.js application and custom `server.ts` |
| Performance Goals | Confirmed sends and corrections visible within 2 seconds of POS confirmation on the same connected local network. Recover a lost live notification within 20 seconds. Reconcile every 15 seconds while connected and immediately on reconnect. |
| Constraints | GCC currencies, KWD default, exact decimal text, bigint minor units, deterministic discount allocation and half-up tax per discounted line. Preserve payment authority, shift controls and financial accounting rules. |
| Scale/Scope | 60-order dinner service, at least 100 successful sends, 30 corrections, 20 handovers, 20 conflicting operations and all SC-001–014 acceptance runs. Three heavy PRs. |

## Constitution Check

Checked before research and again against the completed design. These results concern the design and its required implementation gates. Runtime evidence remains outstanding.

| Principle | Before research | After design |
|---|---|---|
| I. Tenant isolation | PASS for application operations. Identify the existing privileged tenant-deletion operation separately. | PASS for tenant operations. Use tenant context, explicit tenant predicates, validated references, branch scope and current delivery authorization. Qualify tax, modifier, opening and child reads. Require two-tenant PGlite coverage. The existing privileged `cascadeDeleteTenant` operation has one justified deviation recorded below. |
| II. Money correctness | PASS. Require server-derived amounts, exact arithmetic, existing shift controls and a failing B3 money regression. | PASS. Both restaurant settlement writers calculate from locked accepted lines. Use the shared `allocateDiscount(lineTotals, discount, currency)` over the existing `allocate`. Use bigint minor units and the existing tax helpers for half-up tax per discounted line. Reject a one-fils mismatch. Never persist client-calculated restaurant line discounts or taxes. Preserve existing financial permissions and posting ownership. |
| III. Test-backed delivery | PASS. Require B1–B7 regressions before fixes and real database tests. | PASS. The [quickstart](quickstart.md) and [tasks](tasks.md) require failing tests first, two tenants, rollback, concurrency, financial comparisons, browser evidence and all four mandatory gates. |
| IV. Migration discipline | PASS. The PM assigns migration numbers in merge order. | PASS. One coordinated migration, next free number, assigned by the PM. Journal it with a later `when`. Test transactional replay, bounded linkage changes and complete rollback. No historical visibility writes or production cleanup. |
| V. Arabic-first, responsive UI | PASS. Require ui-sdk, paired translations and tenant display settings. | PASS. Preserve existing props and exports. Test 390, 820, 1024 and 1440 px in both directions. Keep all phone table columns, use a smaller font and scroll inside the table container. Never replace tables with cards. Require 44 × 44 px targets below 1024 px. |
| VI. Production and secret safety | PASS. Planning is read-only. | PASS. Use disposable local fixtures. No production writes, deployment changes, secret handling or historical cleanup. Future pushes use `pospay` only. Ops retains post-merge verification. |
| VII. Spec-driven delivery | PASS. The approved specification and dated decisions define the station. | PASS. Incorporate the analysis findings and settled decisions. Keep three ordered heavy PRs. Reuse existing payment, retry, activity-log and realtime infrastructure. Every new field and operation has a current caller. |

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
├── quickstart.md
└── tasks.md
```

### Source Code (repository root)

| Area | Files and responsibilities |
|---|---|
| Schema and migration | `src/lib/db/schema.ts`, one new numbered migration under `drizzle/`, `drizzle/meta/_journal.json`. Add plural kitchen relationships, quantity storage, tenant-qualified constraints, withdrawal records and sale snapshots. |
| Migration and lifecycle | `src/lib/db/test-support/replay-migrations.ts`, `src/lib/db/__tests__/`, `src/lib/billing/delete-tenant.ts`, `src/lib/billing/__tests__/`. Add test-only cutoff and transactional replay. Clear dependent references in the protected deletion operation. |
| Tenant and branch access | `src/lib/db/{tenant-context,with-auth-tenant}.ts`, `src/lib/branches/{scope,operations,inserts,staff,report-filter,scope-coverage}.ts`. Reuse existing access rules and register new handlers and tables. |
| Validation | `src/lib/validation/helpers.ts`, `src/lib/validation/schemas/{restaurant,sales}.ts`. Validate exact restaurant monetary inputs, stable line identity, versions, instruction changes, performer shares, reasons, settlement and kitchen commands. |
| Exact money | `src/lib/money/money.ts` and `src/lib/money/index.ts`. Add one shared `allocateDiscount(lineTotals, discount, currency)` helper built on `allocate`. Export it from `@/lib/money`. It returns exact discount shares in input order. It contains no tax or restaurant logic. |
| Money tests | New `src/lib/money/__tests__/allocate-discount.test.ts`. Write the failing unit tests before the helper. Cover largest remainders, zero discount, full discount, all-zero lines, KWD at three decimals and AED at two decimals. |
| Bill calculation | New `src/lib/pos/restaurant-bill.ts`. Consolidate restaurant recalculation and produce the accepted financial projection for both settlement writers. Order eligible lines by stable identity, call `allocateDiscount`, then pass discounted line amounts to the existing tax helpers. Reuse `src/lib/pos/{cart-money,profile-rules}.ts` and `src/lib/utils/{money-values,tax-template,tax-recalculate,tax-template-resolver}.ts`. |
| Pricing and tax isolation | Pass tenant identity through shared tax resolvers and affected callers, including `src/app/api/work-orders/[id]/{parts,services}/route.ts`. Qualify modifier groups and associations. Preserve unrelated calculation policies. |
| Price audit | `src/lib/utils/activity-log.ts`. Use `logActivityTx` for an authorized price change on a submitted line. Store the actor, old price, new price and confirmation time in the existing `activity_logs` record. |
| Table ownership | `src/lib/pos/restaurant-bill.ts` and the restaurant order routes. Claim available or reserved tables on the first saved item. Use existing `reservations` records to restore the correct status on release. |
| Performer shares | `src/lib/sales/performers.ts`, `src/lib/branches/staff.ts`, `src/components/pos/{types.ts,PerformerPicker.tsx}`. Store validated existing shares on restaurant lines. |
| Submission and correction | New `src/lib/pos/restaurant-kitchen.ts`. Transaction-bound submission, withdrawal allocation, acknowledgement, preparation transitions, progress and departure. |
| Restaurant APIs | `src/app/api/restaurant-orders/route.ts`, `[id]/route.ts`, `[id]/items/route.ts`, `[id]/items/[itemId]/route.ts`. New `[id]/send/route.ts`. Extend list and detail for running bills. |
| Kitchen APIs | `src/app/api/kitchen-orders/route.ts`, `[id]/route.ts`, `[id]/items/[itemId]/route.ts`. New `retractions/route.ts` and `retractions/[id]/acknowledge/route.ts`. |
| Payment | `src/app/api/sales/route.ts`, `src/app/api/sales/[id]/route.ts`, `src/app/api/restaurant-orders/[id]/route.ts`, `src/lib/pos/open-shift.ts`. Integrate with both existing settlement writers after the B9 rebase. |
| Retry and effects | `src/lib/idempotency/server.ts`, `src/lib/pos/checkout-intent.ts`, `src/lib/effects/scope.ts`, `src/lib/websocket/{broadcast,events,server}.ts`, `src/hooks/useRealtimeData.ts`, `server.ts`. |
| POS | `src/app/c/[slug]/pos/page.tsx`, `src/components/pos/{CartPanel,TableSelector,OrderTypeSelector,ModifierPickerModal,POSPaymentModal,PendingAttemptDialog}.tsx`, `src/components/pos/types.ts`. New `src/components/pos/RunningBillsModal.tsx`. |
| Restaurant UI | `src/app/c/[slug]/restaurant/{orders,kitchen,waitstaff,deliveries,floor-plan,tables}/page.tsx`, `src/components/restaurant/OrderDetailDrawer.tsx`, `src/components/modals/CancellationReasonModal.tsx`. |
| Receipts | `printReceiptForSale` and its inline HTML in `src/app/c/[slug]/pos/page.tsx`. Read accepted snapshots from the sale detail endpoint. Preserve `quickPrint`. |
| Void reporting | New `src/lib/pos/restaurant-void-summary.ts`. Integrate with `src/app/api/pos-opening-entries/[id]/route.ts`, `[id]/close/route.ts`, `src/app/api/pos-daily-summary/route.ts`, `src/components/pos/ShiftCloseModal.tsx` and `src/app/c/[slug]/pos/daily-summary/page.tsx`. |
| Translations | Paired `messages/{ar,en}/{restaurant,pos,posCheckout,sales,common}.json` files using existing namespaces. |
| Tests | Existing route, migration, money, idempotency, component and page test directories. Browser scenarios under `e2e/tests/ui-workflows/`. |

**Structure Decision**: Keep the existing application and both financial writers. Reuse kitchen tables as submissions. Share the accepted-bill calculation, exact discount allocation, transaction-bound kitchen operations and void aggregate. The one new table supports withdrawal allocation, kitchen notices, acknowledgement and reporting.

The existing transactional activity log provides the required submitted-price audit. A price change does not create a withdrawal record.

## Integration sequence

1. **Establish the integration base.** Inspect the payments lead's actual merged B9 writer, tender contract, transaction boundaries, opening locks and financial effects. Coordinate shared files with B8 and B10/B11.
2. **Prove the failures.** Capture B1–B7 before replacing shared behaviour. Reproduce KWD 4.750 instead of 4.500. Reproduce the restaurant discount, tax and line-substitution failures.
3. **Prepare persistence and isolation.** Add the migration, tenant-qualified constraints and legacy baseline rules. Update lifecycle ordering, tax resolution, modifier joins and opening detail.
4. **Implement exact discount allocation.** Write and run the failing shared money unit tests. Implement `allocateDiscount` using `allocate`. Integrate the restaurant bill caller after the helper passes. Keep tax calculation in the existing tax helpers.
5. **Make the order authoritative.** Save the first item and order together. Persist confirmed header and line changes. Preserve accepted prices, instructions, shares and applicable adjustments.
6. **Separate submission from editing.** Insert batches only for outstanding quantities. Allocate reductions and instruction replacements deterministically. Record price-change evidence and withdrawal evidence transactionally.
7. **Secure delivery and retries before shipment.** Authorize new kitchen events on both transports. Preserve pre-deployment sale fingerprints and accepted replay. Validate command-specific outcomes.
8. **Protect both settlement writers in PR 1.** Calculate exact accepted amounts under lock. Submit held work inside the payment transaction. Save receipt snapshots. Apply Q1 visibility, paid guards, cancellation withdrawals, conditional table release and original-sale recovery.
9. **Restore running bills.** Add the all-type picker, occupied-table reopening, complete hydration, explicit switching, conflict recovery and paid-completion recovery.
10. **Complete kitchen and receipt presentation.** Implement checked preparation commands, quantity progress, instructions, original receipts and reprints.
11. **Report voids.** Group by actual actor and applicable opening. Use the current daily-summary interval. Preserve existing reporting permissions.
12. **Verify delivery.** Run the applicable [quickstart](quickstart.md) scenarios, gates and heavy review for each PR.

### PR slicing

All three PRs are heavy.

| PR | Scope | Required evidence |
|---|---|---|
| 1 — B1–B3, submission and settlement integrity | Schema and migration. First-item persistence for every service type. Pre-table entry, table claim and reservation-aware release. Header edits. Exact server calculation and shared discount allocation. Accepted prices, price audit and performer shares. Explicit send. Corrections, retractions and acknowledgement. Cancellation. Atomic submission in both settlement writers. Q1 visibility and bump. Paid guards and original-sale recovery. Q10 protection. Receipt snapshot schema and both writers. Legacy checkout replay and event authorization. | Red B1–B3 and applicable B4 tests. Two-tenant migration and lifecycle tests. B3 money test. Shared allocation unit tests in three- and two-decimal currencies. Exact restaurant allocation, tax and substitution tests. Submitted-price audit and changed-price withdrawal. Reserved and available release cases. Mixed-line replacement. Zero-versus-DELETE equivalence. Concurrent send. Both settlement rollback paths. Snapshot persistence. Legacy settlement visibility and replay. Authorization loss. Delivery progression and table-release races. |
| 2 — B4 and B7, handover and recovery | All-type running-bills picker. Occupied-table reopening. Complete hydration, switching, stale-action recovery and linked-sale recovery UI. Independent pending attempts. Connected reconciliation. Table-map convergence. | Red B7 and remaining B4 scenarios. Pre-table reload. Two-device and two-bill recovery. B14 with WebSockets. Reconciliation pagination, overlap and delayed commits. Both financial writers winning settlement races. Passing parity matrix. |
| 3 — B5 and B6, kitchen controls, receipts and void reports | Checked individual and bulk preparation commands. Quantity progress. Kitchen instructions and service details. Original receipt and reprint from PR 1 snapshots. Shift-close and daily void reporting. Final responsive and realtime integration. | Red B5 and B6 tests. Stale quantity conflict. Partial bulk outcomes. Escaping and reprint tests. Exact void counts and values. Independent openings and daily-only voids. Q9 boundaries. All eight responsive combinations and SC-001–014. |

PR 1 unconditionally includes both atomic settlement integrations, Q1 visibility, cancellation retractions, paid guards and failed-send rollback tests. No independently deployable slice may accept payment for held work without its submission.

PR 1 also includes the first release of the exact restaurant money path, event-delivery authorization, legacy sale replay compatibility and snapshot persistence tests.

PR 2 requires the payments lead's drawer product-stock and GL parity fix and a passing comparison of both settlement writers.

No release flag or temporary settlement mechanism is required.

### Dependencies

| Dependency | Ownership and boundary |
|---|---|
| Station 1.10, PR #104 (1.10) | Reuse server reservations, branch-aware replay, request hashing, pending attempt storage and sale association. |
| B9 | Payments lead. The inspected drawer writer still hard-codes cash. Its merged replacement is an external prerequisite for settlement integration. |
| Drawer stock and GL parity | Payments lead. Require the merged fix and passing POS-versus-drawer comparison before PR 2. |
| Linked-sale tip recovery | Payments lead. Preserve accepted inputs and existing recovery ownership. Add no competing tip reconstruction formula. Exercise inclusive-tax and loyalty cases before and after integration. |
| Generic retail discount allocation and sale-schema coercion | Payments lead. Station 5.0 supplies the shared `allocateDiscount(lineTotals, discount, currency)` helper and its restaurant caller. The retail POS adopts the same helper under its separate payments ticket. |
| Delivery fee arithmetic | Payments lead. Preserve the existing storage and exclusion from calculations under Q6. |
| B8 | Payments lead. Open-bill shift-close policy remains independent of void reporting. |
| B10 and B11 | UI lead. Coordinate changes to shared cart controls. Every touched screen still meets the responsive requirements. |
| Branch-scoped table directory | Separate platform ticket. Preserve station 1.9b company-screen access. Scoped recovery uses restaurant-order data. |
| Station 2.7 | Move daily report membership and its void section to tenant-time boundaries together. Until then, both use the existing server-time interval. |

### Delivery gates

Follow [PIPELINE.md](../../docs/pospay/PIPELINE.md) and Constitution VII.

- Repeat `/speckit-analyze` against the revised artifacts before `/speckit-implement`.
- The lead supplies focused briefs, reviews the diff, runs gates and commits.
- Implementers never commit or push.
- Follow current pipeline routing for implementation and independent test authorship. The reviewer must be outside the implementer's model family.
- Run `npx tsc --noEmit --incremental false -p .`, `npx eslint .` with zero errors, `npm run validate:migrations` and `npx jest --ci`.
- Review each heavy PR with Codex sol in read-only mode, followed by a debate by a model outside the implementer's family. If MiniMax implements, M4 never reviews or debates that code (PM rule, 2026-12-12). At most three local rounds; a fourth requires owner approval.
- The PM assigns migration numbers, requests GitHub Codex review and merges after findings and CI are resolved.
- Ops performs the read-only container, migration, log, `/api/health` and `/login` checks after merge.

## Functional traceability

| Requirement | Implementation and verification |
|---|---|
| FR-001 | POS first addition and restaurant-order POST persist one non-empty bill for every service type. |
| FR-002 | POS handlers, `OrderDetailDrawer` and item routes accept confirmed changes or show a visible failure. |
| FR-003 | `handleTableSelect` and order PUT attach the existing pre-table bill without copying lines. |
| FR-004 | Restaurant validation, close, send and both payment paths require a dine-in table. Delivery details remain optional. |
| FR-005 | `OrderTypeSelector` and order PUT preserve held lines and release an inapplicable table before first send. |
| FR-006 | First-line transaction, table locks, matching pointers and partial uniqueness prevent empty occupancy and duplicate ownership. |
| FR-007 | `CartPanel`, `OrderDetailDrawer` and the order projection expose sent and unsent quantities. |
| FR-008 | `handleSendToKitchen` calls the send route for every service type. |
| FR-009 | `restaurant-kitchen.ts` creates one batch containing all outstanding quantities. |
| FR-010 | Deferred `logAndBroadcast` publishes once per committed batch. Immediate identity consumption and persisted reconciliation deduplicate delivery. |
| FR-011 | Multiple `kitchen_orders` records preserve independent identity and preparation history. |
| FR-012 | The transaction rolls back the complete batch on failure. The client validates the response before reporting success. |
| FR-013 | `checkout-intent.ts`, `runIdempotentWrite` and parent locking prevent duplicate submissions. |
| FR-014 | Empty sends resolve without a kitchen row, creation event or false success. |
| FR-015 | Item PUT and DELETE change held units without a withdrawal. |
| FR-016 | Quantity increases preserve existing allocations and add held units. |
| FR-017 | Reductions consume held units first, then newest submitted allocations. |
| FR-018 | Withdrawal records identify the original order, batch, line, instructions and quantity. |
| FR-019 | Instruction changes carry affected and submitted quantities. Preserve the original identity and split out the replacement. |
| FR-020 | Kitchen reads and acknowledges independent outstanding notices. |
| FR-021 | Correction reservations, order locking and immutable allocation records prevent repeated withdrawals. |
| FR-022 | `manageRestaurantOrders`, active `sales_order` reasons, paid guards and transactional audit enforce Q2. |
| FR-022a | `restaurant-void-summary.ts`, opening detail, close and daily summary implement Q4, Q5 and Q9. |
| FR-023 | DELETE and PUT quantity zero share final-line termination and conditional release. |
| FR-024 | New kitchen lines start pending. The item route enforces the existing sequence. |
| FR-025 | `validItemTransitions` protects terminal states. Withdrawals preserve served history. |
| FR-026 | Server-side ticket PUT advances eligible lines through legal transitions. |
| FR-027 | Kitchen actions inspect HTTP status, response validity and per-line results. |
| FR-028 | Bulk responses contain confirmed statuses. Retry only remaining eligible work. |
| FR-029 | Kitchen list and detail calculate progress from remaining quantities and confirmed statuses. Individual changes compare both. |
| FR-030 | Active queries exclude empty, fully retracted, departed and fully served tickets. Apply the legacy settlement rules. |
| FR-031 | Both financial writers call the shared transaction-bound send. Mandatory rollback tests ship in PR 1. |
| FR-032 | Verified sale association, `left_screen_at` and automatic batch identity implement Q1 for new and subsequently settled legacy work. |
| FR-033 | Unpaid close preserves kitchen work and creates no payment. |
| FR-034 | Cancellation retracts remaining submitted quantities in the same transaction. |
| FR-035 | Completion releases only the matching tenant, table and current order pointer. Interrupted completion retains ownership. |
| FR-035a | `restaurant-bill.ts` checks tenant, table, `reservations.reservation_date` and `reservations.status` on release. A current pending or confirmed reservation restores `reserved`. Otherwise restore `available`. |
| FR-036 | Sale association, uniqueness, reservation, order lock and completion guards preserve one financial effect. |
| FR-037 | `runPostSaleSteps`, scoped order detail and linked completion recover an immutable paid bill. |
| FR-038 | Terminal and paid guards reject bill mutations. A separate validated delivery progression preserves operational updates. |
| FR-039 | Company-authorized table selection and scoped running-order lookup open occupied bills. |
| FR-040 | Order detail restores stable lines, performers, customer, server, prices, instructions, adjustments and totals. |
| FR-041 | Existing cart and payment modal operate on the restored order ID and version. |
| FR-041a | `RunningBillsModal`, `CartPanel`, guarded Hold handlers and sales POST implement all-type recovery and mandatory association. |
| FR-042 | Deliberate switching and preserved pending attempts prevent accidental merging or loss. |
| FR-043 | Exact `expectedUpdatedAt`, monotonic versions and conflict reload prevent silent overwrites. |
| FR-044 | Authorized deferred effects refresh order, kitchen, notice and table projections. |
| FR-045 | POS and kitchen reconcile persisted identities on reconnect and every 15 seconds while connected. |
| FR-046 | Kitchen card header shows order number, type, batch, optional table and assigned server. |
| FR-047 | Kitchen lines retain distinct modifiers, notes, remaining quantities and preparation status. |
| FR-048 | `printReceiptForSale` renders accepted sale lines and service information. |
| FR-049 | Both settlement writers capture immutable sale and line snapshots. Sale detail and reprint read those snapshots. |
| FR-050 | Receipt rendering preserves existing tenders, tax, discount, total and change. |
| FR-050a | Add and applicable edit validate prices. Both settlement paths use stored accepted prices. |
| FR-050b | Item PUT calls `logActivityTx` with the actual actor, old price, new price and time for an authorized submitted-line price change. A later withdrawal uses the changed stored price. |
| FR-051 | `restaurant-bill.ts` recalculates accepted lines, customer tax treatment, adjustments and totals after confirmed changes. |
| FR-052 | `restaurant-bill.ts` calls the shared `allocateDiscount(lineTotals, discount, currency)` before the existing tax helpers. Bigint minor units and half-up tax per discounted line establish the exact server amounts. |
| FR-053 | One confirmed bill projection feeds cart, order, settlement, recipe quantities and receipt. |
| FR-054 | Locked settlement compares complete line identities and monetary values, including equal-grand-total substitutions. |
| FR-055 | Existing payment, profile, open-shift, tender and merged B9 checks remain authoritative. |
| FR-056 | Tenant-qualified references, explicit predicates, RLS and migration tests establish ownership. |
| FR-057 | Scoped references, qualified pricing and report joins, and current authorization protect every operation. |
| FR-058 | List, detail, replay, receipt, report and transport isolation tests establish non-disclosure. |
| FR-059 | Paired Arabic and English messages cover controls, notices, recovery, reports and receipts. |
| FR-060 | Browser tests cover overflow and target dimensions at all four widths. |
| FR-061 | Phone tables keep every column, use smaller text and scroll inside their own container. No card conversion. |
| FR-062 | Tenant display formatting, Gregorian dates, Latin digits and directional isolation apply throughout. Daily membership follows Q9. |

## Risks

| Risk | Control |
|---|---|
| Payment commits without submitting held food | Both financial writers call the same submission function in PR 1. Inject submission and subsequent financial failures. |
| Generic Hold or Recall detaches a restaurant bill | Hide Hold, guard handlers, replace restaurant Recall and reject unassociated settlement server-side. |
| Current catalogue data changes an accepted bill | Store accepted prices. Revalidate only additions and applicable edits. Test menu changes and modifier deactivation. |
| Equal totals conceal different lines or taxes | Compare stable line identities. Recompute every financial component under lock. |
| Discount allocation loses a fils | Share one largest-remainder helper. Test sum preservation, deterministic ties, full discounts, zero lines and both supported currency scales. |
| A price change obscures a subsequent withdrawal | Commit the price-change activity with the update. Snapshot the accepted price again when withdrawing the quantity. |
| Financial writers produce different stock or GL effects | Require the payments-owned parity fix and comparison before PR 2. |
| Legacy rows manufacture submission history | Keep submitted quantities nullable. Label operational baselines explicitly. Reject ambiguous associations. |
| Legacy paid work disappears incorrectly | Distinguish pre-migration terminal work from work settled after migration. Apply Q1 to subsequent settlement. |
| An instruction change affects the wrong portion | Require explicit affected and submitted quantities. Split identities deterministically. |
| A retry overwrites another bill's attempt | Scope restaurant attempts by bill. Preserve the original method, endpoint, body and key. |
| An old checkout is charged again | Preserve the original request fingerprint and replay accepted reservations before new-write requirements. |
| A late completion releases a newer bill | Match `current_order_id` under lock. Restore reservation-aware status only on a matching release. |
| A delivery progresses after failure | Preserve the existing terminal `failed` behaviour. |
| A scoped user receives another branch's work | Check current tenant, branch and action authorization before delivery and subsequent reads. |
| A healthy socket misses a submission | Consume identities before debounce. Reconcile updated batches every 15 seconds with overlap and stable pagination. |
| Pagination misses a delayed transaction | Use a conservative server cursor, overlapping reads and independent authoritative active-state refreshes. Test delayed commits across page boundaries. |
| A void spans several batches | Group by correction and original order line. Use the accepted price at withdrawal. |
| Tenant deletion breaks references | Retain the protected privileged transaction. Clear scoped cycles and delete dependent records in foreign-key order. |

## Decisions after the draft

The following decisions were settled on 2026-12-12 and recorded in [spec.md](spec.md#clarifications).

1. **Void count and value.** Count one affected order line per correction. Multiply withdrawn submitted quantity by the modifier-inclusive unit price before header discount and tax. Use exact three-decimal KWD money.
2. **Shift and day.** Store the voiding user's open shift at confirmation on the retraction only. The reference is nullable. Shift close groups withdrawals recorded against that shift. Daily summary includes every qualifying withdrawal using its existing server-time boundary. Station 2.7 moves both daily sections to tenant time together.
3. **Delivery fee.** Preserve today's storage and arithmetic. Payments owns the separate correction.
4. **Accepted prices.** Keep prices accepted at ring time or the last authorized change. Settlement never re-prices accepted lines.
5. **Financial ownership.** Payments owns B9, drawer stock and GL parity, linked-sale tip recovery and the generic retail money defects. PR 2 requires the parity fix and comparison test.
6. **Restaurant Hold and Recall.** Hide Hold while attached. Recover saved orders through the scoped all-type picker. Reject applicable restaurant POS sales without their restaurant order.
7. **Exact restaurant sale calculation.** Both writers derive line amounts, discount allocations and tax from the persisted order. Use one shared `allocateDiscount(lineTotals, discount, currency)` helper. The restaurant bill module calls the existing tax helpers afterwards for half-up tax per discounted line. Retail integration belongs to payments.
8. **Price changes and withdrawals.** Audit authorized changes to submitted-line prices through `logActivityTx`. Value a subsequent withdrawal at the accepted price in force when it occurs.
9. **Table release.** Retain ownership while payment awaits restaurant completion. Release at completion, cancellation or final-item removal.
10. **Legacy visibility.** Apply Q1 to tickets settled after migration. Exclude already terminal legacy work through the active query.
11. **Zero quantity.** Normalize absolute quantity zero to removal with the same permission, reason, audit and termination rules.
12. **Reserved tables.** Claim available and reserved tables on the first saved item. Restore `reserved` when a pending or confirmed reservation for the current business date still exists. Otherwise restore `available`.

The settled submission, permission and pre-table decisions remain unchanged. No product question remains open.

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| Constitution I — existing `cascadeDeleteTenant` remains inside the privileged `db.transaction` instead of a tenant transaction. | This platform operation deletes an entire tenant under existing subscription, tenant and gateway-payment locks. It must clear cross-table dependencies and preserve the unsettled-payment safeguard in one transaction. The lead explicitly retains its privileged execution model. | Moving restaurant deletion into a separate tenant transaction would divide the protected lifecycle operation and its locks. Keep every tenant-owned statement explicitly filtered by `tenant_id`. Never load tenant-owned data by ID alone. Prove deletion of one tenant leaves the other unchanged. |

This is the only justified deviation. No money or responsive exception is requested.

This revision is read-only. It changes no files or Git state. Implementation gates and the repeated analysis have not been run.
