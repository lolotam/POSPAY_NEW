# Implementation Plan: Order-to-kitchen integrity (station 5.0)

**Branch**: `spec/5-0-order-to-kitchen` | **Date**: 2026-12-12 | **Spec**: [Feature specification](spec.md)

**Input**: Feature specification from `/specs/002-order-to-kitchen-integrity/spec.md`

## Summary

Make the persisted restaurant order authoritative for the restaurant POS and Orders drawer. Save confirmed items before sending them. Create one kitchen batch for each successful non-empty submission. Preserve earlier batches and their preparation progress.

Retain accepted prices, modifiers, notes and performer shares. Retract submitted quantities against their original kitchen allocations. Record the responsible user, confirmation time, reason, quantity, value and applicable opening. Keep withdrawal notices visible until acknowledged.

Calculate restaurant sale lines, header-discount allocations and taxes on the server using exact money. Send outstanding quantities inside both existing settlement transactions before recording payment.

Derive payment from the verified sale association. Preserve linked-sale recovery through `runPostSaleSteps`. Separate kitchen departure from preparation status. Release the table at completion, cancellation or final-item removal according to FR-035a.

Provide a scoped running-bills picker for every restaurant order type. Prevent generic Hold and Recall from detaching restaurant orders. Reconcile persisted kitchen batches during connected operation and after reconnect.

The [dated clarifications](spec.md#clarifications) govern behaviour. This station addresses B1–B7 of the [restaurant readiness walkthrough](../../docs/pospay/RESTAURANT_PILOT_READINESS.md).

**Implementation hold.** Implementation starts only after the owner answers K1, K2 and K3 in [Complexity Tracking](#complexity-tracking). The payments prerequisites for PR 1 must also be satisfied.

## Technical Context

| Area | Design |
|---|---|
| Language/Version | TypeScript 5, Next.js 16 App Router, React 19, Node.js |
| Primary Dependencies | Drizzle ORM, Zod, NextAuth, `@/lib/money`, existing POS profile and tax helpers, station 1.10 idempotency, next-intl, ui-sdk, WebSocket and SSE infrastructure |
| Storage | PostgreSQL 18. Extend restaurant orders and items, kitchen orders and items, sales and sale items. Add one tenant-scoped retraction table. Reuse the activity log for price changes. |
| Testing | Jest, PGlite with migrated tables and restricted tenant roles, React Testing Library and Playwright. K2 covers real-concurrency tests against disposable local PostgreSQL only. |
| Target Platform | Existing online POS, Orders drawer, kitchen display, delivery operations, shift close and daily summary |
| Project Type | Existing Next.js application and custom `server.ts` |
| Performance Goals | Confirmed active submissions and corrections visible within 2 seconds of POS confirmation on the same connected local network. Lost notifications recover within 20 seconds. Reconcile every 15 seconds while connected and immediately on reconnect. Apply SC-001 to promptly departed batches. |
| Constraints | GCC currencies, KWD default, numeric storage at scale 3, bigint minor units, deterministic discount allocation and half-up tax per discounted line under K1. Preserve financial authority and accounting rules. |
| Scale/Scope | 60-order dinner service, at least 100 successful sends, 30 corrections, up to 50 concurrent batches, 20 handovers, 20 conflicting actions and SC-001–014. Three heavy PRs. |

## Constitution Check

Checked before research and again against the completed design. These are design assessments. Implementation and runtime verification remain outstanding.

| Principle | Before research | After design |
|---|---|---|
| I. Tenant isolation | PASS. Require tenant context, explicit tenant predicates and two-tenant tests. | PASS. Qualify all application operations, parent-child references, pricing, opening reads and delivery authorization. Use ownership cascades and nullable table pointers for lifecycle integrity. Leave `cascadeDeleteTenant` unchanged. Prove deletion isolation with two tenants. |
| II. Money correctness | PENDING K1. The constitution's GCC precision wording differs from the merged currency rules. | PENDING K1. Both restaurant settlement writers derive exact amounts from locked accepted lines. Use `allocateDiscount` over `allocate` and exact-text tax results. Reject one-fils mismatches. Require the payments-owned drawer stock and GL parity fix, passing comparison and linked-tip recovery fix before PR 1. |
| III. Test-backed delivery | PENDING K2 for real-concurrency testing. Require regression-first delivery. | PENDING K2. Use PGlite for database behaviour, including two-tenant isolation and migration replay. Reserve disposable local PostgreSQL for real blocking and concurrency tests. Capture all B1–B7 failures before shared production changes. Require the four gates. |
| IV. Migration discipline | PASS. The PM assigns migration numbers in merge order. | PASS. One coordinated migration, next free number, assigned by the PM. Use a later journal `when`. Test transactional replay, bounded linkage changes, constraints and complete rollback. No historical visibility writes or production cleanup. |
| V. Arabic-first, responsive UI | PASS. Require ui-sdk, paired translations and tenant display settings. | PASS in design. Preserve existing props and exports. Use discoverable Playwright workflows. Test 390, 820, 1024 and 1440 px in both directions. Retain all phone table columns, smaller text and internal scrolling. Never convert tables to cards. Require 44 × 44 px targets below 1024 px. |
| VI. Production and secret safety | PASS. Planning is read-only. | PASS. Use isolated disposable fixtures. No production writes, deployment changes, secret handling or historical cleanup. Future pushes use `pospay` only. Ops retains post-merge verification. |
| VII. Spec-driven delivery | PENDING K3 for heavy-review routing. Product decisions are recorded. | PENDING K3. Three ordered heavy PRs. Independent test authorship and review. Reuse existing payment, retry, activity-log and realtime infrastructure. Every new field and operation has a current caller. |

The interim interpretations do not amend the constitution. The owner must resolve them before implementation. Repeat `/speckit-analyze` after the decisions are incorporated.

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
| Schema and migration | `src/lib/db/schema.ts`, one new numbered migration under `drizzle/`, `drizzle/meta/_journal.json`. Add plural kitchen relationships, quantity storage, tenant-qualified constraints, withdrawal records, lifecycle-safe foreign keys and sale snapshots. |
| Migration and lifecycle verification | `src/lib/db/test-support/replay-migrations.ts`, `src/lib/db/__tests__/`, `src/lib/billing/__tests__/`. Add test-only cutoff and transactional replay. Exercise the unchanged `cascadeDeleteTenant` operation. |
| Tenant and branch access | `src/lib/db/{tenant-context,with-auth-tenant}.ts`, `src/lib/branches/{scope,operations,inserts,staff,report-filter,scope-coverage}.ts`. Reuse access rules and register new handlers and tables. |
| Validation | `src/lib/validation/helpers.ts`, `src/lib/validation/schemas/{restaurant,sales}.ts`. Validate exact restaurant monetary inputs, stable line identity, versions, instruction changes, performer shares, reasons, settlement and kitchen commands. |
| Exact money | `src/lib/money/money.ts`, `src/lib/money/index.ts`. Add one shared `allocateDiscount(lineTotals, discount, currency)` built on `allocate`. Export it from `@/lib/money`. Return exact shares in input order. Keep tax and restaurant logic outside it. |
| Money tests | New `src/lib/money/__tests__/allocate-discount.test.ts`. Cover largest remainders, zero and full discounts, all-zero lines, KWD and AED precision. |
| Exact tax results | `src/lib/utils/tax-template.ts`, `src/lib/utils/tax-recalculate.ts`. Expose exact-text line, component and document amounts. Preserve existing numeric callers' public behaviour. |
| Bill calculation | New `src/lib/pos/restaurant-bill.ts`. Consolidate restaurant recalculation and produce the accepted financial projection for both writers. Sort eligible lines by stable identity, call `allocateDiscount`, then use exact-text tax results. Reuse `src/lib/pos/{cart-money,profile-rules}.ts` and `src/lib/utils/money-values.ts`. |
| Pricing and tax isolation | `src/lib/utils/tax-template-resolver.ts`, `src/lib/pos/profile-rules.ts` and affected callers, including `src/app/api/work-orders/[id]/{parts,services}/route.ts`. Pass tenant identity and qualify all joined records. |
| Price audit | `src/lib/utils/activity-log.ts`. Use `logActivityTx` for an authorized submitted-line price change. Record the actor, old price, new price and server confirmation time. |
| Table ownership | `src/lib/pos/restaurant-bill.ts`, restaurant order routes and `src/app/api/restaurant-tables/[id]/route.ts`. Claim available or reserved tables with first saved work. Protect occupied tables from conflicting administration. Restore status through FR-035a. |
| Performer shares | `src/lib/sales/performers.ts`, `src/lib/branches/staff.ts`, `src/components/pos/{types.ts,PerformerPicker.tsx}`. Store validated existing shares on restaurant lines. |
| Submission and correction | New `src/lib/pos/restaurant-kitchen.ts`. Transaction-bound submission, withdrawal allocation, acknowledgement, preparation transitions, progress and departure. |
| Restaurant APIs | `src/app/api/restaurant-orders/route.ts`, `[id]/route.ts`, `[id]/items/route.ts`, `[id]/items/[itemId]/route.ts`. New `[id]/send/route.ts`. Extend list and detail for running bills. |
| Kitchen APIs | `src/app/api/kitchen-orders/route.ts`, `[id]/route.ts`, `[id]/items/[itemId]/route.ts`. New `retractions/route.ts` and `retractions/[id]/acknowledge/route.ts`. Protect individual transitions in PR 1. |
| Payment | `src/app/api/sales/route.ts`, `src/app/api/sales/[id]/route.ts`, `src/app/api/restaurant-orders/[id]/route.ts`, `src/lib/pos/open-shift.ts`. Integrate only after the payments prerequisites are verified. |
| Retry and effects | `src/lib/idempotency/server.ts`, `src/lib/pos/checkout-intent.ts`, `src/lib/effects/scope.ts`, `src/lib/websocket/{broadcast,events,server}.ts`, `src/hooks/useRealtimeData.ts`, `server.ts`. |
| POS | `src/app/c/[slug]/pos/page.tsx`, `src/components/pos/{CartPanel,TableSelector,OrderTypeSelector,ModifierPickerModal,POSPaymentModal,PendingAttemptDialog}.tsx`, `src/components/pos/types.ts`. New `src/components/pos/RunningBillsModal.tsx`. |
| Restaurant UI | `src/app/c/[slug]/restaurant/{orders,kitchen,waitstaff,deliveries,floor-plan,tables}/page.tsx`, `src/components/restaurant/OrderDetailDrawer.tsx`, `src/components/modals/CancellationReasonModal.tsx`. |
| Receipts | `printReceiptForSale` and its inline HTML in `src/app/c/[slug]/pos/page.tsx`. Read accepted snapshots from sale detail. Preserve `quickPrint`. |
| Void reporting | New `src/lib/pos/restaurant-void-summary.ts`. Integrate with `src/app/api/pos-opening-entries/[id]/route.ts`, `[id]/close/route.ts`, `src/app/api/pos-daily-summary/route.ts`, `src/components/pos/ShiftCloseModal.tsx` and `src/app/c/[slug]/pos/daily-summary/page.tsx`. |
| Translations | Paired `messages/{ar,en}/{restaurant,pos,posCheckout,sales,common}.json` files using existing namespaces. |
| Database tests | Existing route, migration, money and idempotency test directories. Use `*.pglite.test.ts` for database behaviour. K2 covers dedicated `*.pg.test.ts` concurrency suites. |
| Browser tests | `e2e/tests/ui-workflows/09-order-to-kitchen.spec.ts` and `e2e/tests/ui-workflows/10-order-to-kitchen-handover.spec.ts`. Verify discovery through the `ui-workflows` project. |

**Structure Decision**: Keep the existing application and both financial writers. Reuse kitchen tables as submissions. Share the accepted-bill calculation, discount allocation, transaction-bound kitchen operations and void aggregate.

The one new table supports withdrawal allocation, kitchen notices, acknowledgement and reporting.

The existing transactional activity log supplies the price-change audit.

## Integration sequence

1. **Resolve the implementation hold.** Obtain the owner's K1–K3 decisions. Confirm the applicable constitution and pipeline rules.
2. **Establish the integration base.** Rebase on the actual merged B9 implementation. Verify the payments-owned drawer stock and GL parity fix, comparison test and linked-tip recovery fix. Inspect transaction boundaries and tender authorization.
3. **Prove the failures.** Capture executable B1–B7 regression failures before any shared production change. Reproduce KWD 4.750 instead of 4.500. Record the existing incorrect restaurant discount, tax and substitution behaviour.
4. **Prepare persistence and isolation.** Add the migration, tenant-qualified constraints and legacy baseline rules. Make owned references cascade correctly. Preserve the existing tenant-deletion operation. Qualify tax resolution, modifier joins and opening detail.
5. **Implement exact calculations.** Write failing allocation and exact-text tax tests. Implement the shared helper and exact-text tax path. Integrate the restaurant caller after both pass.
6. **Make the order authoritative.** Save the first item and order together. Persist confirmed header and line changes. Preserve accepted prices, instructions, shares and applicable adjustments.
7. **Separate submission from editing.** Insert batches only for outstanding quantities. Allocate reductions and instruction replacements deterministically. Record price-change and withdrawal evidence transactionally.
8. **Protect the first allocation release.** Make the existing individual kitchen update path validate remaining quantities, departure and expected preparation state. Remove blind restaurant-line status propagation.
9. **Secure delivery and retries.** Authorize new kitchen events on both transports. Preserve pre-deployment sale fingerprints and accepted replay. Validate command-specific outcomes.
10. **Protect both settlement writers in PR 1.** Calculate exact accepted amounts under lock. Submit held work inside payment. Save receipt snapshots. Apply Q1 visibility, paid guards, cancellation withdrawals, FR-035a release and original-sale recovery. Repeat the financial comparison.
11. **Restore running bills.** Add the all-type picker, occupied-table reopening, complete hydration, deliberate switching, conflict recovery and paid-completion recovery.
12. **Complete kitchen and receipt presentation.** Implement checked bulk commands, quantity progress, instructions, original receipts and reprints.
13. **Report voids.** Group by actual actor and applicable opening. Use the current daily-summary interval and existing reporting permissions.
14. **Verify delivery.** Run the applicable [quickstart](quickstart.md) scenarios, gates and heavy review for each PR.

### PR slicing

All three PRs are heavy.

| PR | Scope | Required evidence |
|---|---|---|
| 1 — B1–B3, submission and settlement integrity | Migration and lifecycle-safe constraints. First-item persistence for every type. Pre-table entry. Table claim and reservation-aware release. Header edits. Shared discount allocation and exact-text tax results. Accepted prices, price audit and performer shares. Explicit send. Corrections, retractions and acknowledgement. Cancellation. Individual kitchen transition protection. Atomic submission in both settlement writers. Q1 visibility and bump. Paid guards and original-sale recovery. Q10 protection. Receipt snapshot schema and both writers. Legacy checkout replay and event authorization. | All B1–B7 baseline failures captured first. Payments prerequisites and passing parity matrix. Two-tenant migration and deletion. B3 money regression. Allocation and tax tests. Price audit and changed-price withdrawal. Both release statuses. Mixed replacement. Zero-versus-DELETE equivalence. Stale individual preparation refusal. Both settlement writers winning races. Rollback, snapshots, legacy visibility, replay, permission loss and paid delivery. |
| 2 — B4 and B7, handover and recovery | All-type picker. Occupied-table reopening. Complete hydration, switching, stale-action recovery and linked-sale recovery UI. Independent pending attempts. Connected reconciliation. Table-map convergence. | Previously captured B4 and B7 failures. Pre-table reload. Two-device and two-bill recovery. B14 with WebSockets. Duplicate and missing notifications. Commit-before-publication interruption. Bounded pagination, backlog fallback and delayed commits. |
| 3 — B5 and B6, kitchen controls, receipts and void reports | Checked bulk preparation commands and complete individual-action presentation. Quantity progress. Kitchen instructions and service details. Original receipt and reprint from PR 1 snapshots. Shift-close and daily void reporting. Final responsive and realtime integration. | Previously captured B5 and B6 failures. Mixed preparation statuses. Partial bulk outcomes. Escaping and reprint tests. Exact void counts and values. Independent openings and daily-only voids. Q9 boundaries. All eight responsive combinations and SC-001–014. |

PR 1 requires the payments lead's merged B9 work, including fix (a) for drawer product stock and GL parity, its passing POS-versus-drawer comparison, and fix (b) for linked-sale tip recovery.

Both atomic settlement integrations, Q1 visibility, cancellation retractions, paid guards and failed-send rollback tests are unconditional PR 1 requirements.

PR 2 follows the merged PR 1. It has no separate payments gate.

No release flag or temporary payment mechanism is required.

### Dependencies

| Dependency | Ownership and boundary |
|---|---|
| Owner decisions K1–K3 | Implementation hold. Record the answers through the PM before starting station implementation. |
| Station 1.10, PR #104 (1.10) | Reuse server reservations, branch-aware replay, request hashing, pending attempt storage and sale association. |
| B9 and fix (a) | Payments lead. The inspected drawer writer still hard-codes cash. Require the merged tender implementation, tracked-product stock and GL parity fix, and passing POS-versus-drawer comparison before PR 1. |
| Linked-sale tip recovery, fix (b) | Payments lead. Require the merged fix before PR 1. Verify inclusive-tax, mixed-tax, loyalty and tip combinations. Reuse its financial recovery result. |
| Generic retail discount allocation and sale-schema coercion | Payments lead. Station 5.0 supplies the shared `allocateDiscount` helper and the exact restaurant caller. Retail adoption remains separate. |
| Delivery fee arithmetic | Payments lead. Preserve existing storage and exclusion from calculations under Q6. |
| B8 | Payments lead. Open-bill shift-close policy remains independent of void reporting. |
| B10 and B11 | UI lead. Coordinate changes to shared cart controls. Every touched screen still meets responsive requirements. |
| Branch-scoped table directory | Separate platform ticket. Preserve station 1.9b company-screen access. Scoped recovery uses restaurant-order data. |
| Station 2.7 | Move daily report membership and its void section to tenant-time boundaries together. Until then, both use the existing server-time interval. |

The inspected checkout does not establish the required merged B9 integration base or its financial evidence. This remains an external prerequisite.

### Delivery gates

Follow [PIPELINE.md](../../docs/pospay/PIPELINE.md) and the owner's resolution of the constitutional interpretations.

- Repeat `/speckit-analyze` against the revised artifacts before `/speckit-implement`.
- The lead supplies focused briefs, reviews the diff, runs gates and commits.
- Implementers never commit or push.
- Follow current pipeline routing for implementation and independent test authorship.
- Record original regression failures before production changes.
- Verify Playwright discovery with `npx playwright test --list --project=ui-workflows`.
- Run `npx tsc --noEmit --incremental false -p .`, `npx eslint .` with zero errors, `npm run validate:migrations` and `npx jest --ci`.
- Run the dedicated K2 concurrency suites separately against verified disposable local PostgreSQL. Record executed cases and results.
- Record findings from `clean-code-guard`, `test-guard`, `docs-guard` and `waleed-security-reviewer`.
- Under K3, review each heavy PR with Codex sol in read-only mode, followed by debate by a model outside the implementer's family. Never use M4 when MiniMax implements.
- Allow at most three local review rounds. A fourth requires owner approval.
- The PM assigns migration numbers, requests GitHub Codex review and merges after findings and CI are resolved.
- Ops performs the read-only container, migration, log, `/api/health` and `/login` checks after merge.

## Functional traceability

| Requirement | Implementation and verification |
|---|---|
| FR-001 | POS first addition and restaurant-order POST persist one non-empty bill for every service type. |
| FR-002 | POS handlers, `OrderDetailDrawer` and item routes accept confirmed changes or show a visible failure. |
| FR-003 | `handleTableSelect` and order PUT attach the existing pre-table bill without copying lines. |
| FR-004 | Restaurant validation, close, send and both payment paths require a dine-in table. Delivery details remain optional. |
| FR-005 | `OrderTypeSelector` and order PUT preserve held lines and conditionally release an inapplicable table before first send. |
| FR-006 | First-line transaction, table locks, matching pointers, administrative guards and partial uniqueness prevent empty occupancy and duplicate ownership. |
| FR-007 | `CartPanel`, `OrderDetailDrawer` and the order projection expose sent and unsent quantities. |
| FR-008 | `handleSendToKitchen` calls the send route for every service type. |
| FR-009 | `restaurant-kitchen.ts` creates one batch containing all outstanding quantities. |
| FR-010 | One persisted batch per send. Deferred `logAndBroadcast` publishes at most one creation per batch. Each authorized kitchen screen consumes each identity once through live delivery or reconciliation. |
| FR-011 | Multiple `kitchen_orders` records preserve independent identity and preparation history. |
| FR-012 | Roll back the complete batch on failure. Validate the response before reporting success. |
| FR-013 | `checkout-intent.ts`, `runIdempotentWrite` and parent locking prevent duplicate submissions and broadcasts. |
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
| FR-023 | DELETE and PUT quantity zero share final-line termination and FR-035a release. |
| FR-024 | New kitchen lines start pending. The individual item route enforces the transition sequence from PR 1. |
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
| FR-035a | `restaurant-bill.ts` checks tenant, table, `reservations.reservation_date` and `reservations.status` at release. Restore `reserved` for a current pending or confirmed reservation. Otherwise restore `available`. |
| FR-036 | Sale association, uniqueness, reservation, order lock and completion guards preserve one financial effect. PR 1 verifies both writers. |
| FR-037 | `runPostSaleSteps`, scoped order detail and linked completion recover an immutable paid bill using the payments-owned accepted result. |
| FR-038 | Terminal and paid guards reject financial mutations. Validated delivery progression preserves operational updates. |
| FR-039 | Company-authorized table selection and scoped running-order lookup open occupied bills. |
| FR-040 | Order detail restores stable lines, performers, customer, server, prices, instructions, adjustments and totals. |
| FR-041 | Existing cart and payment modal operate on the restored order ID and version. |
| FR-041a | `RunningBillsModal`, `CartPanel`, guarded Hold handlers and sales POST implement all-type recovery and mandatory association. |
| FR-042 | Deliberate switching and preserved pending attempts prevent accidental merging or loss. |
| FR-043 | Exact `expectedUpdatedAt`, monotonic versions and conflict reload prevent silent overwrites. |
| FR-044 | Authorized deferred effects refresh order, kitchen, notice and table projections. |
| FR-045 | POS and kitchen reconcile persisted identities on reconnect and every 15 seconds while connected. Bound each scan and reload active tickets on excessive backlog. |
| FR-046 | Kitchen card header shows order number, type, batch, optional table and assigned server. |
| FR-047 | Kitchen lines retain distinct modifiers, notes, remaining quantities and preparation status. |
| FR-048 | `printReceiptForSale` renders accepted sale lines and service information. |
| FR-049 | Both settlement writers capture immutable sale and line snapshots. Sale detail and reprint read those snapshots. |
| FR-050 | Receipt rendering preserves existing tenders, tax, discount, total and change. |
| FR-050a | Addition and applicable edits validate prices. Both settlement paths use stored accepted prices. |
| FR-050b | Item PUT calls `logActivityTx` with the actual actor, old price, new price and confirmation time for an authorized submitted-line price change. |
| FR-051 | `restaurant-bill.ts` recalculates accepted lines, customer tax treatment, adjustments and totals after confirmed changes. |
| FR-052 | Shared `allocateDiscount` precedes exact-text tax calculation. Use bigint minor units and half-up tax per discounted line under K1. |
| FR-053 | One confirmed bill projection feeds cart, order, settlement, recipe quantities and receipt. |
| FR-054 | Locked settlement compares complete line identities and monetary values, including equal-grand-total substitutions. |
| FR-055 | Existing payment, profile, open-shift, tender and merged B9 checks remain authoritative. |
| FR-056 | Tenant-qualified references, explicit predicates, RLS and migration tests establish ownership. |
| FR-057 | Current action permissions and authorized references protect every operation, calculation and live delivery. |
| FR-058 | Conceal unauthorized list entries, counts, detail, reopening, replay, receipts and subscription identities. |
| FR-059 | Paired Arabic and English messages cover controls, notices, recovery, reports and receipts. |
| FR-060 | Discoverable browser tests cover overflow and target dimensions at all four widths. |
| FR-061 | Phone tables keep every column, use smaller text and scroll inside their own container. No card conversion. |
| FR-062 | Tenant display formatting, Gregorian dates, Latin digits and directional isolation apply throughout. Daily membership follows Q9. |

## Risks

| Risk | Control |
|---|---|
| Constitutional interpretations remain unresolved | Hold implementation until the owner answers K1–K3. |
| Payment commits without submitting held food | Both financial writers call the same submission function in PR 1. Inject submission and subsequent financial failures. |
| Generic Hold or Recall detaches a restaurant bill | Hide Hold, guard handlers, replace restaurant Recall and reject unassociated settlement server-side. |
| Current catalogue data changes an accepted bill | Store accepted prices. Revalidate only additions and applicable edits. Test menu changes and modifier deactivation. |
| Equal totals conceal different lines or taxes | Compare stable line identities. Recompute every financial component under lock. |
| Discount allocation loses a minor unit | Share one largest-remainder helper. Test sum preservation, deterministic ties, full discounts, zero lines and both currency scales. |
| Tax helpers return monetary numbers | Introduce an exact-text result path before integrating the restaurant calculator. Preserve existing callers. |
| A price change obscures a subsequent withdrawal | Commit the price-change activity with the update. Snapshot the accepted price again when withdrawing the quantity. |
| Writers produce different stock or GL effects | Require the payments-owned parity fix and passing comparison before PR 1. |
| Linked completion loses part of the accepted tip | Require the payments-owned recovery fix and inclusive-tax and loyalty evidence before PR 1. |
| Legacy rows manufacture submission history | Keep submitted quantities nullable. Label operational baselines explicitly. Reject ambiguous associations. |
| Empty legacy bills prevent safe ownership enforcement | Validate existing assignments before installing uniqueness. Refuse unresolved assigned empty orders without automatic cleanup. |
| A kitchen action advances withdrawn work | Compare displayed status and remaining quantity under lock from PR 1. Refuse departed work. |
| An instruction change affects the wrong portion | Require explicit affected and submitted quantities. Split identities deterministically. |
| A retry overwrites another bill's attempt | Scope restaurant attempts by bill. Preserve the original method, endpoint, body and key. |
| An old checkout is charged again | Preserve original request fingerprints. Replay authorized recorded reservations before new-write requirements. |
| A late completion releases a newer bill | Match `current_order_id` under lock. Apply FR-035a only on a matching release. |
| Table administration displaces a running bill | Refuse conflicting status changes and deactivation under the table lock. |
| A delivery progresses after failure | Preserve the existing terminal `failed` behaviour. |
| A scoped user receives another branch's work | Check current tenant, branch and action authorization before delivery and subsequent reads. |
| A process stops after commit and before broadcast | Recover persisted batches through reconciliation. Never resend the kitchen command. |
| Pagination misses a delayed transaction | Use database-clock boundaries, overlap and a conservative completed cursor. Bound each cycle and refresh active state independently. |
| A void spans several batches | Group by correction and original order line. Use the accepted price at withdrawal. |
| Tenant deletion breaks references | Use ownership cascades, a nullable table pointer and deferred checks for financial references. Exercise the unchanged protected deletion operation. |

## Decisions after the draft

The following product decisions were settled on 2026-12-12 and recorded in [spec.md](spec.md#clarifications).

1. **Void count and value.** Count one affected order line per correction. Multiply withdrawn submitted quantity by the modifier-inclusive unit price before header discount and tax. Use exact three-decimal KWD money.
2. **Shift and day.** Store the voiding user's applicable open shift at confirmation on the retraction only. The reference is nullable. Shift close groups withdrawals recorded against that shift. Daily summary includes every qualifying withdrawal using its existing server-time boundary. Station 2.7 moves both daily sections to tenant time together.
3. **Delivery fee.** Preserve today's storage and arithmetic. Payments owns the separate correction.
4. **Accepted prices.** Keep prices accepted at ring time or the last authorized change. Settlement never re-prices accepted lines.
5. **Financial ownership.** Payments owns B9, drawer stock and GL parity, linked-sale tip recovery and generic retail money defects. The PM's subsequent delivery decision moves fixes (a) and (b), including parity evidence, into the prerequisites for PR 1.
6. **Restaurant Hold and Recall.** Hide Hold while attached. Recover saved orders through the scoped all-type picker. Reject applicable restaurant POS sales without their restaurant order.
7. **Exact restaurant sale calculation.** Both writers derive line amounts, discount allocations and tax from the persisted order. Use one shared `allocateDiscount` helper. The restaurant bill module calls the exact-text tax path afterwards. Retail integration belongs to payments.
8. **Price changes and withdrawals.** Audit authorized changes to submitted-line prices through `logActivityTx`. Value a subsequent withdrawal at the accepted price in force when it occurs.
9. **Table release.** Retain ownership while payment awaits completion. Release at completion, cancellation or final-item removal according to FR-035a.
10. **Legacy visibility.** Apply Q1 to tickets settled after migration. Exclude already terminal legacy work through the active query.
11. **Zero quantity.** Normalize absolute quantity zero to removal with the same permission, reason, audit and termination rules.
12. **Reserved tables.** Claim available and reserved tables on the first saved item. Restore `reserved` when a pending or confirmed reservation for the current business date still exists. Otherwise restore `available`.

The PM's subsequent technical decisions on 2026-12-12 also establish ownership cascades, unchanged tenant deletion, at-most-once submission publication, bounded reconciliation, early individual kitchen protection and regression capture before shared changes.

No product question remains open. The three constitutional interpretations below require the owner's answer.

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| K1 — Constitution II, GCC precision. **Interim interpretation, pending owner amendment (PM, 2026-12-12)** | Store money at numeric scale 3. Round each amount to its currency's minor unit. KWD, BHD and OMR use 3 decimals. SAR, AED and QAR use 2. Follow `src/lib/money/currencies.ts` and the merged money-3dp decisions. | Applying three spendable decimal places to every GCC currency would conflict with the existing currency definitions and change accepted financial behaviour. |
| K2 — Constitution III, real-concurrency tests. **Interim interpretation, pending owner amendment (PM, 2026-12-12)** | Use `*.pg.test.ts` against local throwaway PostgreSQL only for independent connections, blocking, lock ordering and delayed commits. Follow `src/lib/pos/__tests__/shift-cash-concurrency.pg.test.ts`. Use PGlite for all other database behaviour. Never use a shared or production database. | A single PGlite instance cannot establish the independent PostgreSQL connection and blocking behaviour required by the settlement, ownership, close and reconciliation races. |
| K3 — Constitution VII, heavy review. **Interim interpretation, pending owner amendment (PM, 2026-12-12)** | Use Codex sol, then debate by a model outside the implementer's family. Never use M4 when MiniMax implements. Preserve independent review, four guard lenses, the three-round local limit and GitHub Codex review. | Requiring M4 for every debate would conflict with the existing requirement that reviewers come from a different model family when MiniMax implements. |

Implementation starts only after the owner answers these three points.

This revision is read-only. It changes no files or Git state. Implementation gates and repeated analysis have not been run.
