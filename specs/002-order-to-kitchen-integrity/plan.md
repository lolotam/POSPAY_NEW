# Implementation Plan: Order-to-kitchen integrity (station 5.0)

**Branch**: `spec/5-0-order-to-kitchen` | **Date**: 2026-12-12 | **Spec**: [Feature specification](spec.md)

**Input**: Feature specification from `/specs/002-order-to-kitchen-integrity/spec.md`

## Summary

Make the persisted restaurant order authoritative for the restaurant POS and Orders drawer. Save confirmed items before sending them. Create one kitchen batch for each successful non-empty submission. Preserve earlier batches and their preparation progress.

Retain accepted prices, modifiers, notes and performer shares. Retract submitted quantities against their original kitchen allocations. Record the responsible user, confirmation time, reason, quantity, value and applicable opening. Keep withdrawal notices visible until acknowledged.

Calculate restaurant sale lines, header-discount allocations and taxes on the server using exact money. Send outstanding quantities inside both existing settlement transactions before recording payment.

Derive payment from the verified sale association. Preserve linked-sale recovery through `runPostSaleSteps`. Separate kitchen departure from preparation status. Release the table at completion, cancellation or final-item removal according to FR-035a.

Deliver checked individual and bulk kitchen actions together. Retained paid work leaves when bumped or fully served, whichever happens first.

Provide scoped recovery for every restaurant order type. Prevent generic Hold and Recall from detaching restaurant orders. Reconcile persisted kitchen batches during connected operation and after reconnect.

The [dated clarifications](spec.md#clarifications) govern behaviour. This station addresses B1–B7 of the [restaurant readiness walkthrough](../../docs/pospay/RESTAURANT_PILOT_READINESS.md).

**Implementation hold.** Implementation starts only after the owner answers K1, K2 and K3 in [Complexity Tracking](#complexity-tracking). The payments prerequisites for PR 1 must also be satisfied.

After the owner answers, the lead will revalidate the plan and tasks and rerun `/speckit-analyze` before `/speckit-implement`.

## Technical Context

| Area | Design |
|---|---|
| Language/Version | TypeScript 5, Next.js 16 App Router, React 19, Node.js |
| Primary Dependencies | Drizzle ORM, Zod, NextAuth, `@/lib/money`, POS profile and tax helpers, station 1.10 idempotency, next-intl, ui-sdk, WebSocket and SSE infrastructure |
| Storage | PostgreSQL 18. Extend restaurant orders and items, kitchen orders and items, sales and sale items. Add one tenant-scoped retraction table. Reuse the activity log for price changes. |
| Testing | Jest, PGlite with migrated tables and restricted tenant roles, React Testing Library and Playwright. K2 covers dedicated real-concurrency tests against disposable local PostgreSQL. |
| Target Platform | Online restaurant POS, Orders drawer, kitchen display, delivery operations, shift close and daily summary |
| Project Type | Existing Next.js application and custom `server.ts` |
| Performance Goals | Connected same-network visibility within 2 seconds under SC-001, SC-003 and SC-005. Lost notifications recover within 20 seconds. A lost send response starts the 20-second measurement at server commit. Reconcile every 15 seconds and perform a full active reload at least every 60 seconds. |
| Constraints | GCC currencies, KWD default, numeric storage at scale 3, bigint minor units, deterministic discount allocation and half-up tax per discounted line under K1. Preserve financial authority and accounting rules. |
| Scale/Scope | 60-order dinner service, at least 100 successful sends, 30 corrections, up to 50 concurrent batches, 20 handovers, 20 conflicting actions and SC-001–014. Three heavy PRs. |

## Constitution Check

Checked before research and against the revised design. These are design assessments. Implementation and runtime verification remain outstanding.

| Principle | Before research | After design |
|---|---|---|
| I. Tenant isolation | PASS. Require tenant context, explicit tenant predicates and two-tenant tests. | PASS. Qualify application operations, references, pricing, opening reads and event delivery. Use ownership cascades and nullable pointers for lifecycle integrity. Leave `cascadeDeleteTenant` unchanged. Verify deletion isolation with a supported two-tenant fixture. |
| II. Money correctness | PENDING K1. The constitutional GCC precision wording differs from the merged currency rules. | PENDING K1. Both restaurant writers derive exact amounts from locked accepted lines. Use `allocateDiscount` over `allocate` and exact-text tax results. Reject one-fils mismatches. Require the payments-owned drawer stock and GL parity fix, passing comparison and linked-tip recovery fix before PR 1. |
| III. Test-backed delivery | PENDING K2 for real-concurrency testing. Require regression-first delivery. | PENDING K2. Use PGlite for database behaviour, isolation and migration replay. Reserve disposable local PostgreSQL for real connection races. Capture B1–B7 and related original failures before shared production changes. Require the four gates. |
| IV. Migration discipline | PASS. The PM assigns migration numbers in merge order. | PASS. One coordinated migration, next free number, assigned by the PM. Use a later journal `when`. Test transactional replay, linkage changes, constraints and complete rollback. No historical visibility writes or production cleanup. |
| V. Arabic-first, responsive UI | PASS. Require ui-sdk, paired translations and tenant display settings. | PASS in design. Preserve existing props and exports. Use discoverable Playwright workflows. Test 390, 820, 1024 and 1440 px in both directions. Retain every phone table column, smaller text and internal scrolling. Never convert tables to cards. Require 44 × 44 px targets below 1024 px. |
| VI. Production and secret safety | PASS. Planning is read-only. | PASS. Use isolated disposable fixtures. No production writes, deployment changes, secret handling or historical cleanup. Future pushes use `pospay` only. Ops retains post-merge verification. |
| VII. Spec-driven delivery | PENDING K3 and the owner's resolution of outstanding constitutional interpretations. | PENDING. Preserve the planning hold until the owner answers. Three ordered heavy PRs. Independent test authorship and review. Reuse existing payment, retry, activity-log and realtime infrastructure. Every new field and operation has a current caller. |

The interim interpretations do not amend the constitution. Planning approval and implementation remain pending the owner's answer and revalidation.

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
| Migration and lifecycle verification | `src/lib/db/test-support/replay-migrations.ts`, `src/lib/db/__tests__/`, `src/lib/billing/__tests__/`. Add test-only cutoff and transactional replay. Exercise unchanged `cascadeDeleteTenant` with a company without POS shifts or profiles. |
| Tenant and branch access | `src/lib/db/{tenant-context,with-auth-tenant}.ts`, `src/lib/branches/{scope,operations,inserts,staff,report-filter,scope-coverage}.ts`. Reuse access rules and register new handlers and tables. |
| Validation | `src/lib/validation/helpers.ts`, `src/lib/validation/schemas/{restaurant,sales}.ts`. Validate exact monetary inputs, stable identities, versions, instruction changes, shares, reasons, settlement and kitchen commands. |
| Exact money | `src/lib/money/money.ts`, `src/lib/money/index.ts`. Add one shared `allocateDiscount(lineTotals, discount, currency)` built on `allocate`. Export it from `@/lib/money`. Keep tax and restaurant logic outside it. |
| Money tests | New `src/lib/money/__tests__/allocate-discount.test.ts`. Cover largest remainders, zero and full discounts, all-zero lines, KWD and AED precision. |
| Exact tax results | `src/lib/utils/tax-template.ts`, `src/lib/utils/tax-recalculate.ts`. Expose exact-text line, component and document amounts. Preserve existing numeric callers' public behaviour. |
| Bill calculation | New `src/lib/pos/restaurant-bill.ts`. Consolidate restaurant recalculation and accepted financial projection. Sort eligible lines by stable identity, call `allocateDiscount`, then use exact-text tax results. Reuse `src/lib/pos/{cart-money,profile-rules}.ts` and `src/lib/utils/money-values.ts`. |
| Pricing and tax isolation | `src/lib/utils/tax-template-resolver.ts`, `src/lib/pos/profile-rules.ts`, `src/lib/utils/tax-recalculate.ts`, both restaurant item routes and `src/app/api/work-orders/[id]/{parts,services}/route.ts`. Change all existing resolver callers together. |
| Price audit | `src/lib/utils/activity-log.ts`. Use `logActivityTx` for authorized submitted-line price changes. Record the actor, old price, new price and explicit database confirmation time. |
| Table ownership | `src/lib/pos/restaurant-bill.ts`, restaurant order routes and `src/app/api/restaurant-tables/[id]/route.ts`. Claim available or reserved tables with first saved work. Protect occupied tables. Restore status through FR-035a. |
| Performer shares | `src/lib/sales/performers.ts`, `src/lib/branches/staff.ts`, `src/components/pos/{types.ts,PerformerPicker.tsx}`. Store validated existing shares on restaurant lines. |
| Submission and correction | New `src/lib/pos/restaurant-kitchen.ts`. Transaction-bound submission, withdrawal allocation, acknowledgement, individual and bulk transitions, progress and departure. |
| Restaurant APIs | `src/app/api/restaurant-orders/route.ts`, `[id]/route.ts`, `[id]/items/route.ts`, `[id]/items/[itemId]/route.ts`. New `[id]/send/route.ts`. Extend list and detail for running bills. |
| Kitchen APIs | `src/app/api/kitchen-orders/route.ts`, `[id]/route.ts`, `[id]/items/[itemId]/route.ts`. New `retractions/route.ts` and `retractions/[id]/acknowledge/route.ts`. Ship individual protection and both bulk commands in PR 1. |
| Payment | `src/app/api/sales/route.ts`, `src/app/api/sales/[id]/route.ts`, `src/app/api/restaurant-orders/[id]/route.ts`, `src/lib/pos/open-shift.ts`. Integrate after the payments prerequisites are verified. |
| Retry and effects | `src/lib/idempotency/server.ts`, `src/lib/pos/checkout-intent.ts`, `src/lib/effects/scope.ts`, `src/lib/websocket/{broadcast,events,server}.ts`, `src/hooks/useRealtimeData.ts`, `server.ts`. |
| POS | `src/app/c/[slug]/pos/page.tsx`, `src/components/pos/{CartPanel,TableSelector,OrderTypeSelector,ModifierPickerModal,POSPaymentModal,PendingAttemptDialog}.tsx`, `src/components/pos/types.ts`. New `src/components/pos/RunningBillsModal.tsx`. |
| Restaurant UI | `src/app/c/[slug]/restaurant/{orders,kitchen,waitstaff,deliveries,floor-plan,tables}/page.tsx`, `src/components/restaurant/OrderDetailDrawer.tsx`, `src/components/modals/CancellationReasonModal.tsx`. |
| Receipts | `printReceiptForSale` and its inline HTML in `src/app/c/[slug]/pos/page.tsx`. Read accepted snapshots from sale detail. Preserve `quickPrint`. |
| Void reporting | New `src/lib/pos/restaurant-void-summary.ts`. Integrate with `src/app/api/pos-opening-entries/[id]/route.ts`, `[id]/close/route.ts`, `src/app/api/pos-daily-summary/route.ts`, `src/components/pos/ShiftCloseModal.tsx` and `src/app/c/[slug]/pos/daily-summary/page.tsx`. |
| Translations | Paired `messages/{ar,en}/{restaurant,pos,posCheckout,sales,common}.json` files using existing namespaces. |
| Database tests | Existing route, migration, money and idempotency test directories. Use `*.pglite.test.ts` for database behaviour. K2 covers dedicated `*.pg.test.ts` concurrency suites. |
| Browser tests | `e2e/tests/ui-workflows/09-order-to-kitchen.spec.ts` and `e2e/tests/ui-workflows/10-order-to-kitchen-handover.spec.ts`. Verify discovery through `ui-workflows`. |

**Structure Decision**: Keep the existing application and both financial writers. Reuse kitchen tables as submissions. Share the accepted-bill calculation, discount allocation, transaction-bound kitchen operations and void aggregate.

The one new table supports withdrawal allocation, kitchen notices, acknowledgement and reporting. The existing activity log supplies the price-change audit.

## Integration sequence

1. Obtain the owner's K1–K3 decisions. Revalidate the artifacts and repeat analysis.
2. Establish the actual merged B9 integration base. Verify drawer product stock and GL parity, the passing comparison and corrected linked-tip recovery.
3. Capture executable B1–B7 failures and related original regressions before shared production changes. Reproduce KWD 4.750 instead of 4.500.
4. Implement migration, isolation, ownership constraints and legacy baseline rules. Qualify all current tax resolver callers at the same signature-change boundary.
5. Write failing allocation and exact-text tax tests. Implement both helpers before the restaurant calculator.
6. Save first items and orders together. Persist accepted header and line changes. Preserve instructions, prices, shares and applicable adjustments.
7. Insert batches only for outstanding quantities. Allocate reductions and replacements deterministically. Record price-change and withdrawal evidence transactionally.
8. Protect individual kitchen transitions. Replace both unchecked bulk loops with checked server-side commands in the same PR.
9. Authorize all new kitchen events before exposing payloads. Preserve pre-deployment checkout replay and command-specific recovery.
10. Integrate both settlement writers. Apply exact accepted amounts, automatic submission, receipt snapshots, paid visibility, cancellation, FR-035a release and linked recovery.
11. Provide recovery through the existing Orders list and drawer for every service type before PR 1 ships. Reuse that hydration path in the PR 2 picker.
12. Add occupied-table reopening, switching, stale-action recovery and bounded connected reconciliation.
13. Complete service-detail presentation, receipt reprint and per-user withdrawal reporting.
14. Run the applicable [quickstart](quickstart.md) scenarios, gates and heavy review for each PR.

### PR slicing

All three PRs are heavy.

| PR | Scope | Required evidence |
|---|---|---|
| 1 — B1–B3 and B5, submission, settlement and preparation integrity | Migration and lifecycle constraints. First-item persistence for every type. Pre-table entry. Table ownership. Header edits. Exact restaurant money. Accepted prices, price audit and performer shares. Explicit send. Corrections and notices. Cancellation. Individual kitchen protection, All Ready and Mark Served. Atomic submission in both settlement writers. Paid visibility and bump. Original-sale recovery. Q10 protection and existing Orders recovery. Snapshot persistence. Legacy checkout replay. Event authorization. | All B1–B7 and related baseline failures captured first. Payments prerequisites and passing parity matrix. Two-tenant migration and deletion. B3 money regression. Allocation and tax tests. Price audit. Both release statuses. Mixed replacement. Zero-versus-DELETE equivalence. Individual and bulk failures. Partial recovery. Both settlement writers winning races. Q1 rollback. Both retained-work departure paths. Snapshots, legacy visibility, replay, permission loss and paid delivery. |
| 2 — B4 and B7, handover and recovery | All-type picker. Occupied-table reopening. Complete hydration and deliberate switching. Disputed ownership and stale-action recovery. Paid-completion recovery UI. Independent attempts. Connected reconciliation. Table-map convergence. | B4 and B7 red evidence. Pre-table reload. Two-device recovery. B14 with WebSockets. Duplicate and lost notifications. Lost response measured from commit. Pagination, full reload, departed identities and delayed commits. |
| 3 — B6, presentation and void reporting | Kitchen instructions and service details. Original receipt and reprint from PR 1 snapshots. Shift-close and daily void reporting. Final responsive and realtime integration. | B6 red evidence. Preparation regression. Escaping and reprint tests. Exact void counts and values. Independent openings. Daily-only withdrawals. Separate price activity. Q9 boundaries. Eight responsive combinations and SC-001–014. |

**G1, PM, 2026-12-12.** This supersedes the original Q8 delivery sequence. PR 1 requires the payments lead's merged B9 work, including fix (a) for drawer product stock and GL parity, its passing POS-versus-drawer comparison, and fix (b) for linked-sale tip recovery.

PR 2 follows merged PR 1. It has no separate payments gate.

PR 1 must include both atomic settlement integrations, Q1 visibility, cancellation retractions, paid guards, failed-send rollback and compatible individual and bulk kitchen controls.

No release flag or temporary payment mechanism is required.

### Dependencies

| Dependency | Ownership and boundary |
|---|---|
| Owner decisions K1–K3 | Implementation hold. Record the answers through the PM and repeat planning validation. |
| Station 1.10, PR #104 (1.10) | Reuse server reservations, branch-aware replay, request hashing, pending attempt storage and sale association. |
| B9 and fix (a) | Payments lead. The inspected drawer writer still hard-codes cash. Require the merged tender implementation, tracked-product stock and GL parity fix, and passing POS-versus-drawer comparison before PR 1. |
| Linked-sale tip recovery, fix (b) | Payments lead. Require the merged fix before PR 1. Verify inclusive-tax, mixed-tax, loyalty and tip combinations. Reuse its accepted result. |
| Generic retail discount allocation and sale-schema coercion | Payments lead. Station 5.0 supplies the shared `allocateDiscount` helper and exact restaurant caller. Retail adoption remains separate. |
| Delivery fee arithmetic | Payments lead. Preserve existing storage and exclusion from calculations under Q6. |
| B8 | Payments lead. Open-bill shift-close policy remains independent of void reporting. |
| B10 and B11 | UI lead. Coordinate changes to shared cart controls. Every touched screen still meets responsive requirements. |
| Branch-scoped table directory | Separate platform ticket. Preserve station 1.9b company-screen access. Scoped recovery uses restaurant-order data. |
| Company deletion with POS shifts | Separate platform ticket. `cascadeDeleteTenant` does not remove `pos_opening_entries` or `pos_profiles`. Keep the station lifecycle fixture free of both. Verify opening-reference nulling separately. |
| Station 2.7 | Move daily report membership and its void section to tenant-time boundaries together. Until then, both use the existing server-time interval. |

The inspected checkout does not establish the merged B9 base or its financial evidence. This remains an external prerequisite.

### Delivery gates

Follow [PIPELINE.md](../../docs/pospay/PIPELINE.md) and the owner's resolution of the constitutional interpretations.

- Revalidate the specification, plan and tasks. Repeat `/speckit-analyze` before implementation.
- The lead supplies focused briefs, reviews the diff, runs gates and commits.
- Implementers never commit or push.
- Preserve independent test authorship.
- Record original regression failures before production changes.
- Verify Playwright discovery with `npx playwright test --list --project=ui-workflows`.
- Run `npx tsc --noEmit --incremental false -p .`, `npx eslint .` with zero errors, `npm run validate:migrations` and `npx jest --ci`.
- Run the dedicated K2 concurrency suites separately against verified disposable local PostgreSQL.
- Record findings from `clean-code-guard`, `test-guard`, `docs-guard` and `waleed-security-reviewer`.
- Under K3, review each heavy PR with Codex sol in read-only mode, followed by debate by a model outside the implementer's family. Never use M4 when MiniMax implements.
- Allow at most three local review rounds. A fourth requires owner approval.
- The PM assigns migration numbers, requests GitHub Codex review and merges after findings and CI are resolved.
- Ops performs the read-only container, migration, log, `/api/health` and `/login` checks after merge.

## Functional traceability

Paths below are relative to the repository root. Route suffixes refer to the corresponding `route.ts` files.

| Requirement | Implementation |
|---|---|
| FR-001 | `src/app/api/restaurant-orders/route.ts`, POS page and Orders creation. Persist the first billable item with its order. |
| FR-002 | Restaurant order and item routes, POS page, `CartPanel.tsx` and `OrderDetailDrawer.tsx`. Confirm each mutation. |
| FR-003 | POS page, `TableSelector.tsx`, restaurant creation and header PUT. Preserve pre-table work. |
| FR-004 | Restaurant validation, send route and both settlement writers. Require a dine-in table. |
| FR-005 | Order PUT, `OrderTypeSelector.tsx`, `restaurant-bill.ts`. Permit pre-send changes. |
| FR-006 | `schema.ts`, `restaurant-bill.ts`, order creation and table administration. Exclusive first-item ownership. |
| FR-007 | Order projections, `CartPanel.tsx` and `OrderDetailDrawer.tsx`. Display sent and held quantities. |
| FR-008 | POS `handleSendToKitchen` and new `[id]/send` route. |
| FR-009 | `restaurant-kitchen.ts`. Submit all outstanding quantities in one batch. |
| FR-010 | `restaurant-kitchen.ts`, `broadcast.ts`, kitchen list and detail, `useRealtimeData.ts` and kitchen page. Persist one batch per send. Publish at most one identity notification. Read submitted details from the batch. Deduplicate observations and recover lost notifications. |
| FR-011 | `kitchen_orders.id`, `batch_no` and plural order relationship. |
| FR-012 | Transaction-bound send and confirmed POS response handling. |
| FR-013 | `idempotency/server.ts`, `checkout-intent.ts`, locked outstanding quantities. |
| FR-014 | Send route and POS feedback. Successful empty result without an event. |
| FR-015 | Item PUT and DELETE. Held-only corrections create no withdrawal. |
| FR-016 | Item quantity PUT and quantity projection. Increases remain held. |
| FR-017 | `restaurant-kitchen.ts`. Held-first reductions, newest submitted allocations first. |
| FR-018 | Withdrawal records and kitchen retraction API. Preserve original instructions. |
| FR-019 | Item PUT and replacement projection. Split affected quantities and create held replacements. |
| FR-020 | Kitchen retraction list, acknowledgement and kitchen page. |
| FR-021 | Transactional correction ID, allocation uniqueness and station 1.10 replay. |
| FR-022 | Restaurant correction routes, cancellation reasons, `manageRestaurantOrders` and withdrawal audit. |
| FR-022a | `restaurant-void-summary.ts`, opening detail, close route, daily API, `ShiftCloseModal.tsx` and daily page. |
| FR-023 | Shared removal operation and conditional table release. Exclude retained history from billing. |
| FR-024 | `restaurant-kitchen.ts` and kitchen item PUT. Pending through served. |
| FR-025 | Shared transition validation and terminal guards. |
| FR-026 | Kitchen ticket PUT and `handleMarkAllReady`. Server-side legal transitions in PR 1. |
| FR-027 | Kitchen individual and bulk handlers, checked client results and localized errors in PR 1. |
| FR-028 | Per-allocation savepoints, confirmed partial responses and fresh eligible-only retries. |
| FR-029 | Remaining allocation quantities and server-derived aggregate progress. |
| FR-030 | Kitchen active query, final-service departure and bump. Retained paid work leaves on the first applicable departure. |
| FR-031 | POS sales POST and Orders completion PUT. Shared atomic automatic send. |
| FR-032 | Verified sale association, `left_screen_at`, paid marker and retained-work departure. |
| FR-033 | Restaurant order PUT. Unpaid close preserves outstanding work. |
| FR-034 | Restaurant cancellation, transactional withdrawals and conditional release. |
| FR-035 | Completion and cancellation routes. Release only matching ownership. |
| FR-035a | `restaurant-bill.ts` and `reservations`. Restore reserved or available at every release. |
| FR-036 | Restaurant parent lock, partial sale uniqueness, existing financial writers and payment replay. |
| FR-037 | POS `runPostSaleSteps`, linked completion and recovery-only controls. |
| FR-038 | Terminal and paid guards in order, item, send and settlement routes. Preserve operational delivery progression. |
| FR-039 | `TableSelector.tsx`, scoped restaurant list and POS hydration. |
| FR-040 | Order detail, POS page, cart and performer restoration. |
| FR-041 | Reuse normal confirmed mutations and settlement after hydration. |
| FR-041a | Orders recovery, `RunningBillsModal.tsx`, Hold and Recall guards, sales POST association enforcement. |
| FR-042 | Deliberate switching, preserved unrelated input and exclusive claims. |
| FR-043 | Order version checks, conflict recovery and per-bill attempts. |
| FR-044 | Deferred authorized broadcasts, kitchen and POS reconciliation, table-directory refresh. |
| FR-045 | Reconnect refresh, 15-second reconciliation and periodic full active reload. |
| FR-046 | Kitchen list and detail projections and kitchen cards. |
| FR-047 | Original allocation instructions and kitchen item presentation. |
| FR-048 | Sale snapshots, sale detail and `printReceiptForSale`. |
| FR-049 | Immutable receipt snapshots in both writers and escaped reprint rendering. |
| FR-050 | Existing receipt tender and financial template. Modifier-inclusive prices appear once. |
| FR-050a | Accepted restaurant item prices and settlement projection. No menu repricing. |
| FR-050b | Item PUT and transactional `activity_logs` price-change entries. |
| FR-051 | `restaurant-bill.ts`, exact tax helpers and confirmed mutation responses. |
| FR-052 | `@/lib/money`, shared `allocateDiscount` and half-up exact-text tax calculations. |
| FR-053 | Positive accepted lines, POS synchronization, both writers and receipt snapshots. |
| FR-054 | Complete POS comparison and drawer reconstruction from the locked version. Reject supplied substitutions. |
| FR-055 | Existing profile, shift, permission, tender and financial controls in both writers. |
| FR-056 | Tenant context, tenant-qualified relationships, RLS, migration and lifecycle verification. |
| FR-057 | Authenticated tenant, company, business, branch and action authorization. Validate all supplied references and live recipients. |
| FR-058 | Concealed lookups, filtered counts, recovery refusal and delivery suppression prevent unauthorized discovery. |
| FR-059 | Paired Arabic and English translations for every changed surface. |
| FR-060 | Responsive workflow tests at 390, 820, 1024 and 1440 px in both languages. |
| FR-061 | ui-sdk controls, 44 × 44 px targets below 1024 px, complete smaller-font phone tables with internal scrolling. |
| FR-062 | Existing tenant currency, time, language and direction settings. |

## Risks

| Risk | Control |
|---|---|
| A held bill becomes payable before submission | Both financial writers use the same transaction-bound send in PR 1. |
| A generic hold detaches an existing restaurant bill | Guard handlers and shortcuts. Require the association at checkout. Provide Orders recovery before the picker ships. |
| Writers produce different stock or GL effects | Require the payments-owned parity fix and passing comparison before PR 1. |
| Linked completion loses the accepted tip | Require the payments-owned recovery fix and combination tests before PR 1. |
| Legacy rows manufacture submission history | Preserve nullable submitted quantities. Freeze operational baselines only when required. Reject ambiguous associations. |
| A recovered legacy sale has no snapshots | Use verified sale linkage and frozen allocation baselines as operational settlement evidence. |
| Empty legacy bills prevent safe ownership enforcement | Validate assignments before uniqueness. Refuse unresolved assigned empty orders without automatic cleanup. |
| An allocation change breaks existing bulk controls | Deliver checked individual, All Ready and Mark Served commands together in PR 1. |
| An instruction change affects an unintended quantity | Require affected quantities. Apply mandatory newest-first selection regardless of preparation status. |
| A retry overwrites another bill's attempt | Scope attempts per bill. Retain method, endpoint, body and key. |
| A pre-deployment checkout is charged again | Preserve original fingerprints and authorized recorded replay. |
| A late completion releases a newer bill | Match the current-order pointer and apply FR-035a under lock. |
| Table administration displaces an owner | Refuse conflicting status changes and deactivation. |
| Delivery and completion overwrite one another | Lock the same order and advance its version for both operations. Reload after conflict. |
| A scoped user receives another branch's work | Verify current authority before delivery and resource reads. |
| Publication stops after commit | Recover recorded batch identities through reconciliation. |
| Pagination misses a delayed write | Use the defined overlap and ordered cursor. Reset on page limit or missing boundary. Perform a full active reload within 60 seconds. |
| A void spans several batches | Count the original line once per correction. Sum immutable withdrawal-time values. |
| Tenant deletion breaks references | Use ownership cascades, nullable table and opening pointers and deferred financial checks. Exercise the supported no-shift fixture. |

## Decisions after the draft

The following product decisions were settled on 2026-12-12 and recorded in [spec.md](spec.md#clarifications).

1. **Void count and value.** Count one affected order line per correction. Multiply withdrawn submitted quantity by the accepted modifier-inclusive unit price before header discount and tax.
2. **Shift and day.** Store the voiding user's matching opening at confirmation on the retraction only. Daily summary uses the existing server-time boundary. Station 2.7 moves both daily sections together.
3. **Delivery fee.** Preserve today's storage and arithmetic. Payments owns the separate correction.
4. **Accepted prices.** Use the ring-time price or last authorized change. Settlement never re-prices accepted lines.
5. **Financial ownership.** G1 supersedes Q8's original sequence. Require merged B9, fix (a), the passing comparison and fix (b) before PR 1. PR 2 has no separate payments gate.
6. **Restaurant Hold and Recall.** Hide Hold while attached. Recover saved orders through scoped restaurant data. Reject applicable unassociated restaurant sales.
7. **Exact restaurant sale calculation.** Both writers derive accepted amounts from persisted lines. Use one shared `allocateDiscount` helper followed by exact-text tax calculation.
8. **Price changes and withdrawals.** Audit submitted-line price changes through `logActivityTx`. R2 confirms that per-user summary values use the accepted price at withdrawal. Individual changes appear in the activity log only.
9. **Table release.** Retain ownership while payment awaits completion. Apply FR-035a at completion, cancellation, final removal or permitted pre-send detachment.
10. **Legacy visibility.** Apply Q1 to running legacy work settled or recovered after migration. Exclude previously terminal legacy work through the query.
11. **Zero quantity.** Normalize absolute quantity zero to removal with identical permission, reason, audit and termination rules.
12. **Reserved tables.** Claim available and reserved tables on the first saved item. Restore `reserved` for a current pending or confirmed reservation. Otherwise restore `available`.
13. **Paid departure.** R1 and FR-030 retain eligible paid preparation until bump or full service, whichever occurs first.
14. **Submission observation.** FR-010 requires one persisted batch, at most one live creation notification and one observation per authorized connected screen. Resolve details from stored allocations.
15. **Kitchen controls.** B5 ships in PR 1 with the individual transition protections.

No product question remains open. The constitutional interpretations below require the owner's answer.

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| K1 — Constitution II, GCC precision. **Interim interpretation, pending owner amendment (PM, 2026-12-12)** | Store money at numeric scale 3. Round each amount to its currency's minor unit. KWD, BHD and OMR use 3 decimals. SAR, AED and QAR use 2. Follow `src/lib/money/currencies.ts` and the merged money-3dp decisions. | Applying three spendable decimal places to every GCC currency would conflict with existing currency definitions and change accepted financial behaviour. |
| K2 — Constitution III, real-concurrency tests. **Interim interpretation, pending owner amendment (PM, 2026-12-12)** | Use `*.pg.test.ts` against local throwaway PostgreSQL only for independent connections, blocking, lock ordering and delayed commits. Follow `src/lib/pos/__tests__/shift-cash-concurrency.pg.test.ts`. Use PGlite for all other database behaviour. Never use a shared or production database. | A single PGlite instance cannot establish the independent PostgreSQL connection and blocking behaviour required by settlement, ownership, close and reconciliation races. |
| K3 — Constitution VII, heavy review. **Interim interpretation, pending owner amendment (PM, 2026-12-12)** | Use Codex sol, then debate by a model outside the implementer's family. Never use M4 when MiniMax implements. Preserve independent review, four guard lenses, the three-round local limit and GitHub Codex review. | Requiring M4 for every debate would conflict with the existing requirement that reviewers come from a different model family when MiniMax implements. |

Implementation starts only after the owner answers these three points.
